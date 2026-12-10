// Stage 0 benchmark workloads for the WebAssembly side, written against the raw OpenCascade.js bindings that
// replicad-opencascadejs ships (the same module the app loads), so they make exactly the OCCT calls that the native bench
// makes (native/crates/occt-core/src/workloads.rs) and that the app makes through replicad and its own kernel modules.
// The parameters come from workloads.json. No Node or DOM API is used here: the module runs in Node
// (wasm-bench.js) and in a Chromium worker (chromium-worker.js) alike.
//
// runCase(oc, definition, caseId, sizeName, { now }) builds one case from scratch and returns
//   { phases: { name: ms }, total: ms, metrics: { volume, area, solids, faces, edges, vertices, valid, mesh: {...} } }
// Phases named setup* are timed but not part of `total` (they only build the input of the measured operation).

const HASH_BOUND = 2147483647;

// Every embind object made during one case is registered here and deleted at the end.
function createScope() {
  const owned = [];
  const t = (value) => { if (value && typeof value.delete === 'function') owned.push(value); return value; };
  const dispose = () => { while (owned.length) { const value = owned.pop(); try { value.delete(); } catch { /* already freed */ } } };
  return { t, dispose };
}

function createOps(oc, t) {
  const pnt = (p) => t(new oc.gp_Pnt(p[0], p[1], p[2]));
  const dir = (d) => t(new oc.gp_Dir(d[0], d[1], d[2]));
  const range = () => t(new oc.Message_ProgressRange());
  const list = (shapes) => { const l = t(new oc.NCollection_List_TopoDS_Shape()); for (const s of shapes) l.Append(s); return l; };
  const ops = {
    box(origin, size) { return t(t(new oc.BRepPrimAPI_MakeBox(pnt(origin), size[0], size[1], size[2])).Shape()); },
    cylinder(radius, height, origin = [0, 0, 0], axis = [0, 0, 1]) {
      return t(t(new oc.BRepPrimAPI_MakeCylinder(t(new oc.gp_Ax2(pnt(origin), dir(axis))), radius, height)).Shape());
    },
    // kind: 'cut' | 'fuse' | 'common'. Options as the app sets them; nothing else is changed from OCCT's defaults.
    boolean(kind, args, tools, { nonDestructive = false, glue = null, fuzzy = 0, simplify = true } = {}) {
      const builder = t(kind === 'cut' ? new oc.BRepAlgoAPI_Cut() : kind === 'fuse' ? new oc.BRepAlgoAPI_Fuse() : new oc.BRepAlgoAPI_Common());
      builder.SetArguments(list(args));
      builder.SetTools(list(tools));
      if (nonDestructive) builder.SetNonDestructive(true);
      if (glue === 'full') builder.SetGlue(oc.BOPAlgo_GlueEnum.BOPAlgo_GlueFull);
      if (fuzzy > 0) builder.SetFuzzyValue(fuzzy);
      builder.Build(range());
      if (builder.HasErrors() || !builder.IsDone()) throw new Error(`OCCT ${kind} failed`);
      if (simplify) builder.SimplifyResult(true, true, 0.001);
      return t(builder.Shape());
    },
    translate(shape, v) {
      const trsf = t(new oc.gp_Trsf());
      trsf.SetTranslation(t(new oc.gp_Vec(v[0], v[1], v[2])));
      const transform = t(new oc.BRepBuilderAPI_Transform(shape, trsf, true, false));
      return t(transform.ModifiedShape(shape));
    },
    // Unique sub-shapes in first-occurrence order, as TopExp::MapShapes (and replicad iterTopo) give them.
    unique(shape, type) {
      const explorer = t(new oc.TopExp_Explorer(shape, type, oc.TopAbs_ShapeEnum.TopAbs_SHAPE));
      const buckets = new Map(), out = [];
      for (; explorer.More(); explorer.Next()) {
        const item = t(explorer.Current());
        const hash = oc.ReplicadShapeHasher.HashCode(item, HASH_BOUND);
        const bucket = buckets.get(hash);
        if (bucket?.some((other) => other.IsSame(item))) continue;
        if (bucket) bucket.push(item); else buckets.set(hash, [item]);
        out.push(item);
      }
      return out;
    },
    // Centre of the (non-optimal) bounding box, as the native side computes it with BRepBndLib::Add.
    centre(shape) {
      const box = t(new oc.Bnd_Box());
      oc.BRepBndLib.Add(shape, box, false);
      const lo = t(box.CornerMin()), hi = t(box.CornerMax());
      return [(lo.X() + hi.X()) / 2, (lo.Y() + hi.Y()) / 2, (lo.Z() + hi.Z()) / 2, hi.Z()];
    },
    fillet(shape, edges, radius) {
      const builder = t(new oc.BRepFilletAPI_MakeFillet(shape, oc.ChFi3d_FilletShape.ChFi3d_Rational));
      for (const edge of edges) builder.Add(radius, t(oc.TopoDS.Edge(edge)));
      builder.Build(range());
      if (!builder.IsDone()) throw new Error('OCCT fillet failed');
      return t(builder.Shape());
    },
    thickSolid(shape, faces, offset, tolerance) {
      const builder = t(new oc.BRepOffsetAPI_MakeThickSolid());
      builder.MakeThickSolidByJoin(shape, list(faces), offset, tolerance, oc.BRepOffset_Mode.BRepOffset_Skin, false, false, oc.GeomAbs_JoinType.GeomAbs_Arc, false, range());
      if (!builder.IsDone()) throw new Error('OCCT thick solid failed');
      return t(builder.Shape());
    },
    line(a, b) { return t(t(new oc.BRepBuilderAPI_MakeEdge(pnt(a), pnt(b))).Edge()); },
    arc(a, m, b) { return t(t(new oc.BRepBuilderAPI_MakeEdge(t(t(new oc.GC_MakeArcOfCircle(pnt(a), pnt(m), pnt(b))).Value()))).Edge()); },
    wire(edges) { const maker = t(new oc.BRepBuilderAPI_MakeWire()); for (const e of edges) maker.Add(e); return t(maker.Wire()); },
    // replicad makeHelix: a 2D line on a cylindrical surface, made into an edge and given its 3D curve.
    helix(pitch, height, radius, centre, axis, left = false) {
      const line = t(new oc.Geom2d_Line(t(new oc.gp_Pnt2d(0, 0)), t(new oc.gp_Dir2d(left ? -2 * Math.PI : 2 * Math.PI, pitch))));
      const turns = height / pitch;
      const start = t(line.Value(0)), stop = t(line.Value(turns * Math.sqrt((2 * Math.PI) ** 2 + pitch ** 2)));
      const segment = t(new oc.GC_MakeSegment2d(start, stop));
      const surface = t(new oc.Geom_CylindricalSurface(t(new oc.gp_Ax3(pnt(centre), dir(axis))), radius));
      const edge = t(t(new oc.BRepBuilderAPI_MakeEdge(t(segment.Value()), surface)).Edge());
      const wire = t(t(new oc.BRepBuilderAPI_MakeWire(edge)).Wire());
      oc.BRepLib.BuildCurves3d(wire);
      return wire;
    },
    // replicad genericSweep(profile, spine, { frenet: true }): right-corner transitions, no contact, no correction, MakeSolid.
    pipeSolid(profile, spine) {
      const builder = t(new oc.BRepOffsetAPI_MakePipeShell(spine));
      builder.SetTransitionMode(oc.BRepBuilderAPI_TransitionMode.BRepBuilderAPI_RightCorner);
      builder.SetMode(true);
      builder.Add(profile, false, false);
      builder.Build(range());
      if (!builder.IsDone()) throw new Error('OCCT pipe shell failed');
      builder.MakeSolid();
      return t(builder.Shape());
    },
    loft(wires) {
      const builder = t(new oc.BRepOffsetAPI_ThruSections(true, false, 1e-6));
      for (const w of wires) builder.AddWire(w);
      builder.Build(range());
      if (!builder.IsDone()) throw new Error('OCCT loft failed');
      return t(builder.Shape());
    },
    // The app's display tessellation (replicad mesh(): ReplicadMeshExtractor.extract, copied out of the heap).
    mesh(shape, tolerance, angular) {
      const raw = t(oc.ReplicadMeshExtractor.extract(shape, tolerance, angular, false));
      const memory = oc.wasmMemory.buffer;
      const vertices = Array.from(new Float32Array(memory, raw.getVerticesPtr() >>> 0, raw.getVerticesSize()));
      const normals = Array.from(new Float32Array(memory, raw.getNormalsPtr() >>> 0, raw.getNormalsSize()));
      const triangles = Array.from(new Uint32Array(memory, raw.getTrianglesPtr() >>> 0, raw.getTrianglesSize()));
      return { nodes: vertices.length / 3, triangles: triangles.length / 3, normals: normals.length / 3 };
    },
    stepWrite(shape) {
      oc.Interface_Static.SetIVal('write.step.schema', 5);
      const writer = t(new oc.STEPControl_Writer());
      writer.Transfer(shape, oc.STEPControl_StepModelType.STEPControl_AsIs, true, range());
      if (writer.Write('/bench.step') !== oc.IFSelect_ReturnStatus.IFSelect_RetDone) throw new Error('STEP write failed');
      const bytes = oc.FS.readFile('/bench.step');
      oc.FS.unlink('/bench.step');
      return bytes;
    },
    stepRead(bytes) {
      const reader = t(new oc.STEPControl_Reader());
      oc.FS.writeFile('/bench-in.step', bytes);
      try {
        if (reader.ReadFile('/bench-in.step') !== oc.IFSelect_ReturnStatus.IFSelect_RetDone) throw new Error('STEP read failed');
        reader.SetSystemLengthUnit(1);
        if (!reader.TransferRoots(range())) throw new Error('STEP transfer failed');
        return t(reader.OneShape());
      } finally { oc.FS.unlink('/bench-in.step'); }
    },
    metrics(shape) {
      const T = oc.TopAbs_ShapeEnum;
      const volumeProps = t(new oc.GProp_GProps()), areaProps = t(new oc.GProp_GProps());
      oc.BRepGProp.VolumeProperties(shape, volumeProps, false, false, false);
      oc.BRepGProp.SurfaceProperties(shape, areaProps, false, false);
      const analyzer = t(new oc.BRepCheck_Analyzer(shape, true, false));
      return {
        volume: volumeProps.Mass(), area: areaProps.Mass(),
        solids: ops.unique(shape, T.TopAbs_SOLID).length, faces: ops.unique(shape, T.TopAbs_FACE).length,
        edges: ops.unique(shape, T.TopAbs_EDGE).length, vertices: ops.unique(shape, T.TopAbs_VERTEX).length,
        valid: analyzer.IsValid(),
      };
    },
  };
  return ops;
}

// ---- Case builders: each returns the final shape; `phase(name, fn)` times one step. -------------------------------------------

// Section points are snapped to a 1e-9 mm grid (floor(x * 1e9 + 0.5) / 1e9, the same rule natively): JavaScript engines and
// glibc may round sin and cos differently in the last bit, and the smooth loft turns such 1-ulp input differences into
// visibly different surfaces (docs/NATIVE.md, caveats). Snapping makes both sides loft bit-identical points.
const snap = (x) => Math.floor(x * 1e9 + 0.5) / 1e9;

const gridCentres = (plate, grid) => {
  const pitch = plate[0] / grid, out = [];
  for (let i = 0; i < grid; i++) for (let j = 0; j < grid; j++) out.push([(i + 0.5) * pitch, (j + 0.5) * plate[1] / grid]);
  return { pitch, centres: out };
};

function holeTools(ops, c, grid) {
  const { pitch, centres } = gridCentres(c.plate, grid);
  return centres.map(([x, y]) => ops.cylinder(c.hole_radius_of_pitch * pitch, c.plate[2] + 2, [x, y, -1]));
}

// Plate + n x n square bosses joined in one fuse, then every boss edge filleted (see fillet-bosses in workloads.json).
function filletedBossPlate(ops, oc, c, grid, phase, joinPhase, filletPhase) {
  const { pitch, centres } = gridCentres(c.plate, grid);
  const side = c.boss_side_of_pitch * pitch, top = c.plate[2], eps = 1e-4;
  const plate = ops.box([0, 0, 0], c.plate);
  const bosses = centres.map(([x, y]) => ops.box([x - side / 2, y - side / 2, top], [side, side, c.boss_height]));
  const joined = phase(joinPhase, () => ops.boolean('fuse', [plate], bosses));
  const picked = ops.unique(joined, oc.TopAbs_ShapeEnum.TopAbs_EDGE).filter((edge) => {
    const [x, y, z] = ops.centre(edge);
    return z >= top - eps && x > eps && x < c.plate[0] - eps && y > eps && y < c.plate[1] - eps;
  });
  return phase(filletPhase, () => ops.fillet(joined, picked, c.radius));
}

const BUILDERS = {
  'holes-sequential'(ops, oc, c, size, phase) {
    const tools = holeTools(ops, c, size.grid);
    return phase('cut', () => {
      let shape = ops.box([0, 0, 0], c.plate);
      for (const tool of tools) shape = ops.boolean('cut', [shape], [tool]);
      return shape;
    });
  },
  'holes-combined'(ops, oc, c, size, phase) {
    const tools = holeTools(ops, c, size.grid);
    const plate = ops.box([0, 0, 0], c.plate);
    return phase('cut', () => ops.boolean('cut', [plate], tools, { nonDestructive: true }));
  },
  'fillet-bosses'(ops, oc, c, size, phase) {
    return filletedBossPlate(ops, oc, c, size.grid, phase, 'join', 'fillet');
  },
  'shell-filleted'(ops, oc, c, size, phase) {
    const body = filletedBossPlate(ops, oc, c, size.grid, phase, 'setup-join', 'setup-fillet');
    const bottom = ops.unique(body, oc.TopAbs_ShapeEnum.TopAbs_FACE).filter((face) => ops.centre(face)[3] < 1e-4);
    if (bottom.length !== 1) throw new Error(`expected one bottom face, found ${bottom.length}`);
    return phase('shell', () => ops.thickSolid(body, bottom, -c.thickness, c.offset_tolerance));
  },
  'thread-external'(ops, oc, c, size, phase) {
    const d = c.thread, p = d.pitch, length = size.turns * p, z0 = -p;
    const lo = d.minor / 2, hi = d.major / 2 + 0.04 * p;
    const half = (r) => p / 4 + (r - d.pitch_diameter / 2) / Math.sqrt(3);
    const R = d.root_radius, tangentR = lo + R / 2, tangentZ = R * Math.sqrt(3) / 2;
    const tool = phase('sweep', () => {
      const a = [tangentR, 0, z0 - tangentZ], b = [hi, 0, z0 - half(hi)], cc = [hi, 0, z0 + half(hi)], e = [tangentR, 0, z0 + tangentZ];
      const profile = ops.wire([ops.line(a, b), ops.line(b, cc), ops.line(cc, e), ops.arc(e, [lo, 0, z0], a)]);
      const spine = ops.helix(p, p, d.pitch_diameter / 2, [0, 0, z0], [0, 0, 1], false);
      return ops.pipeSolid(profile, spine);
    });
    const compound = phase('fuse-turns', () => {
      const turns = [];
      for (let turn = 0; turn < Math.ceil(length / p) + 2; turn++) turns.push(ops.translate(tool, [0, 0, turn * p]));
      return ops.boolean('fuse', [turns[0]], turns.slice(1), { nonDestructive: true, glue: 'full', fuzzy: p * 1e-5, simplify: false });
    });
    const clipped = phase('clip', () => ops.boolean('common', [compound], [ops.cylinder(d.major / 2 + 0.1 * p, length)], { simplify: false }));
    const blank = ops.cylinder(d.major / 2, length + c.blank_extra_length);
    const result = phase('cut', () => ops.boolean('cut', [blank], [clipped], { simplify: false }));
    phase('check', () => { if (!t_valid(oc, result)) throw new Error('thread result is not valid'); });
    return result;
  },
  'loft-twisted'(ops, oc, c, size, phase) {
    return phase('loft', () => {
      const wires = [];
      for (let i = 0; i < size.sections; i++) {
        const r = c.base_radius + c.amplitude * Math.sin(i), turn = c.twist_degrees * Math.PI / 180 * i, z = c.spacing * i;
        const pts = [];
        for (let k = 0; k < c.polygon_sides; k++) { const a = turn + 2 * Math.PI * k / c.polygon_sides; pts.push([snap(r * Math.cos(a)), snap(r * Math.sin(a)), z]); }
        wires.push(ops.wire(pts.map((pt, k) => ops.line(pt, pts[(k + 1) % pts.length]))));
      }
      return ops.loft(wires);
    });
  },
  'step-roundtrip'(ops, oc, c, size, phase) {
    const body = filletedBossPlate(ops, oc, c, size.grid, phase, 'setup-join', 'setup-fillet');
    const bytes = phase('write', () => ops.stepWrite(body));
    return phase('read', () => ops.stepRead(bytes));
  },
};

// The analyzer the thread kernel runs (BRepCheck_Analyzer(shape, true, false)); timed as the thread's own check phase.
function t_valid(oc, shape) {
  const analyzer = new oc.BRepCheck_Analyzer(shape, true, false);
  try { return analyzer.IsValid(); } finally { analyzer.delete(); }
}

export function meshOptions(definition, caseDef) {
  if (caseDef.id === 'thread-external') return { tolerance: Math.min(0.05, caseDef.thread.pitch / 64), angular: definition.display_mesh.angular_tolerance };
  return { tolerance: definition.display_mesh.tolerance, angular: definition.display_mesh.angular_tolerance };
}

export function runCase(oc, definition, caseId, sizeName, { now = () => performance.now(), measure = true } = {}) {
  const caseDef = definition.cases.find((c) => c.id === caseId);
  if (!caseDef) throw new Error(`unknown case ${caseId}`);
  const size = caseDef.sizes[sizeName];
  if (!size) throw new Error(`unknown size ${sizeName} for ${caseId}`);
  const { t, dispose } = createScope();
  const ops = createOps(oc, t);
  const phases = {};
  const phase = (name, fn) => { const start = now(); try { return fn(); } finally { phases[name] = (phases[name] ?? 0) + now() - start; } };
  try {
    const shape = BUILDERS[caseId](ops, oc, caseDef, size, phase);
    const { tolerance, angular } = meshOptions(definition, caseDef);
    const mesh = phase('mesh', () => ops.mesh(shape, tolerance, angular));
    const total = Object.entries(phases).filter(([name]) => !name.startsWith('setup')).reduce((sum, [, ms]) => sum + ms, 0);
    const metrics = measure ? { ...ops.metrics(shape), mesh: { nodes: mesh.nodes, triangles: mesh.triangles } } : null;
    return { phases, total, metrics };
  } finally {
    dispose();
  }
}

// Repeat a case: warm-up runs (discarded), then timed repetitions. Metrics come from the first timed run.
export function benchCase(oc, definition, caseId, sizeName, { warmup = 1, repetitions = 5, now, onRun } = {}) {
  for (let i = 0; i < warmup; i++) runCase(oc, definition, caseId, sizeName, { now, measure: false });
  const runs = [];
  let metrics = null;
  for (let i = 0; i < repetitions; i++) {
    const run = runCase(oc, definition, caseId, sizeName, { now, measure: i === 0 });
    if (i === 0) metrics = run.metrics;
    runs.push({ total: run.total, phases: run.phases });
    onRun?.(i, run);
  }
  return { runs, metrics };
}
