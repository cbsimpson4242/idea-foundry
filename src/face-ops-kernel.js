// Exact OCCT work for the face-level Modify commands (see face-ops.js for the recipes): Offset Face, Delete Face, Draft,
// Split Face, Replace Face, Move Face (on one body or several), Scale and Remove. Nothing is changed unless the whole operation succeeds: the input bodies are returned
// untouched (and every intermediate shape freed) on any refusal.
//
// The replicad OCCT build has no BRepOffset_MakeOffset (per-face offsets) and no BRepAlgoAPI_Defeaturing, so Offset Face and
// Delete Face are built from exact pieces the build does have:
//   1. the neighbours of the chosen faces are extended (BRepLib::ExtendFace: analytic and B-spline surfaces alike),
//   2. for an offset, each chosen face is offset exactly (BRepOffsetAPI_MakeOffsetShape on the face: planes stay planes,
//      cylinders/cones/spheres/tori change radius) and extended too,
//   3. a box around the body is divided by those faces and by the chosen faces themselves (BRepAlgoAPI_Splitter), and the
//      bounded cells that lie against a chosen face are the region between the old and the new boundary,
//   4. those cells are fused into the body (material outside the face) or cut from it (material inside), and the faces
//      the cells split are merged again where they lie on one surface (ShapeUpgrade_UnifySameDomain), so an extended
//      neighbour is one face as before.
// Which side of a face a cell lies on is decided by exact point-in-solid queries (BRepExtrema_DistShapeShape InnerSolution)
// at points just off the face. The result is checked: one valid solid, and for an offset, a face on every offset surface.
//
// The faces of the result keep or get persistent names (docs/TOPOLOGY_NAMING.md, face-ops-names-kernel.js) when the body has names:
// through the history of the splitter and of each Boolean, and through the merge of one surface's faces by a point of each. A step
// names nothing, and computes nothing more, on a body without names.
import { cast, getOC, makeBox, makeCompound, measureVolume } from 'replicad';
import { PRIMITIVES } from './primitives.js';
import { frameOf, planeFromNormal, samePlane } from './frames.js';
import { moveFaceGroups, offsetCollapseReason } from './face-ops.js';
import { namedBoolean, namedRecord, namesOf } from './topology-names-kernel.js';
import { timelineRank } from './topology-names.js';
import { builderNames, COVER, coverNames, draftNames, faceEditNaming, faceSide, finishedNames, partNames, planeSide, solidNames as namesOfSolid, startFaceEditNaming, unifyNames, withNames } from './face-ops-names-kernel.js';

const free = (items) => items.forEach((item) => { try { item?.delete(); } catch { /* already freed */ } });
const tuple = (point) => { try { return point.toTuple(); } finally { point.delete(); } };
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const close = (a, b, t = 1e-5) => a.every((x, i) => Math.abs(x - b[i]) <= t * Math.max(1, Math.abs(x), Math.abs(b[i])));
const centreOf = (face) => tuple(face.center);
const SURFACE_WORDS = { PLANE: 'flat', CYLINDRE: 'cylindrical', CONE: 'conical', SPHERE: 'spherical', TORUS: 'toroidal', BSPLINE_SURFACE: 'spline', BEZIER_SURFACE: 'spline', REVOLUTION_SURFACE: 'revolved', EXTRUSION_SURFACE: 'extruded', OFFSET_SURFACE: 'offset', OTHER_SURFACE: 'curved' };
export const surfaceWord = (face) => SURFACE_WORDS[face.geomType] ?? 'curved';
export const failure = (feature, message) => Object.assign(new Error(`OCCT ${feature.type} failed: ${message}`), { featureId: feature.id });

export function isValidShape(shape) {
  const checker = new (getOC()).BRepCheck_Analyzer(shape.wrapped, true, false, true);
  try { return checker.IsValid(); } finally { checker.delete(); }
}
export function boundsOf(shape) {
  const box = shape.boundingBox;
  try { return box.bounds.map((corner) => [...corner]); } finally { box.delete?.(); }
}
// Exactly one valid solid of positive volume, or a refusal. Takes ownership of `shape`.
export const oneSolid = (shape, messages = {}) => oneNamedSolid(shape, null, messages).solid;
// oneSolid, with the names of the solid's faces from `names`, the names of `shape`'s faces. -> { solid, names }
function oneNamedSolid(shape, names, { split = 'The result would split the body into separate pieces.', empty = 'The result would remove the whole body.' } = {}) {
  const solids = shape.solids;
  try {
    if (!solids.length) throw new Error(empty);
    if (solids.length > 1) throw new Error(split);
    if (!(measureVolume(solids[0]) > 1e-7)) throw new Error(empty);
    if (!isValidShape(solids[0])) throw new Error('OCCT produced an invalid solid.');
    let solidNames = null;
    try { solidNames = names ? namesOfSolid(shape, names, solids[0]) : null; } catch { solidNames = null; }
    return { solid: solids.pop(), names: solidNames };
  } finally { free(solids); if (shape) shape.delete(); }
}

// ---- Face references -------------------------------------------------------------------------------
// The faces of `target` the stored references point at (shared with Shell). Primitive-owned planar faces follow upstream
// dimensions and placement when they resolve uniquely; everything else uses the guarded exact index and centre, never a
// nearest-face guess. Moved bodies carry no symbolic owner. Returns indices into `faces`.
export function resolveFaceIndices(faces, target, references, history, reselect = 'A selected face no longer exists. Select the faces again.') {
  const indices = references.map((reference) => {
    if (reference.source && !target.moved) {
      const owner = history.find((item) => item.id === reference.source.feature);
      const plane = owner && PRIMITIVES[owner.type]?.faces(owner).find((item) => item.normal === reference.source.normal)?.plane;
      if (plane) {
        const matches = faces.flatMap((face, index) => {
          if (face.geomType !== 'PLANE') return [];
          const normal = face.normalAt();
          try { return samePlane(planeFromNormal(normal.toTuple(), centreOf(face)), plane, 1e-5) ? [index] : []; } finally { normal.delete(); }
        });
        if (matches.length === 1) return matches[0];
      }
    }
    const face = faces[reference.index];
    if (!face || !close(centreOf(face), reference.center)) throw new Error(reselect);
    return reference.index;
  });
  if (new Set(indices).size !== indices.length) throw new Error('Selected faces have merged. Select the faces again.');
  return indices;
}

function targetOf(feature, bodies) {
  const target = bodies.find((body) => body.id === feature.body);
  if (!target) throw failure(feature, `Body ${feature.body} no longer exists.`);
  if (target.kind === 'mesh' || target.kind === 'surface' || !target.shape) throw failure(feature, 'This command needs an exact solid body; a mesh or an open surface cannot be changed.');
  return target;
}
// The body list with `target` replaced by `shape`. Changed geometry is no longer where a primitive built it: `moved`. `names`: the
// face names of `shape` (face-ops-names-kernel.js), or none (the body is unnamed from here on).
function replaced(bodies, target, shape, names = null) {
  const next = bodies.map((body) => (body === target ? withShape(body, shape, names) : body));
  target.shape.delete();
  return next;
}
const withShape = (body, shape, names) => {
  const { names: _stale, ...rest } = body;
  const record = names ? namedRecord(shape, finishedNames(names)) : undefined;
  return { ...rest, shape, display: undefined, moved: true, ...(record ? { names: record } : {}) };
};
// The naming of one face edit of `target` (face-ops-names-kernel.js), or null when the body has no names (nothing is named then).
function namingOf(target, featureId, history) {
  const sets = namesOf(target);
  if (!sets) return null;
  startFaceEditNaming();
  try { return faceEditNaming(target.shape, sets, featureId, timelineRank(history)); } catch { return null; }
}
// The merge of one surface's faces (unify) with its names. -> { shape, names }
function unifyNamed(shape, names, keepEdges) {
  const merged = unify(shape, keepEdges);
  let mergedNames = null;
  try { mergedNames = names ? unifyNames(shape, names, merged) : null; } catch { mergedNames = null; }
  return { shape: merged, names: mergedNames };
}

// ---- Topology helpers --------------------------------------------------------------------------------
// For every face, the indices of the faces that share an edge with it (a seam on one face is not a neighbour).
export function faceNeighbours(faces) {
  const owners = new Map();
  const edges = [];
  try {
    faces.forEach((face, index) => {
      for (const edge of face.edges) {
        edges.push(edge);
        const list = owners.get(edge.hashCode) ?? [];
        list.push({ edge, index });
        owners.set(edge.hashCode, list);
      }
    });
    const neighbours = faces.map(() => new Set());
    for (const list of owners.values()) {
      for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) {
        if (list[i].index !== list[j].index && list[i].edge.isSame(list[j].edge)) {
          neighbours[list[i].index].add(list[j].index);
          neighbours[list[j].index].add(list[i].index);
        }
      }
    }
    return neighbours;
  } finally { free(edges); }
}

function extendFace(face, length) {
  const oc = getOC();
  const out = new oc.TopoDS_Face();
  try {
    oc.BRepLib.ExtendFace(face.wrapped, length, true, true, true, true, out);
    if (out.IsNull()) throw new Error('a neighbouring face could not be extended');
    return cast(out);
  } catch (error) { out.delete(); throw error; }
}

// Do two faces meet tangentially (parallel normals) along the edges they share?
function tangentAcross(a, b) {
  const shared = a.edges.filter((edge) => b.edges.some((other) => other.isSame(edge)));
  try {
    const oc = getOC();
    return shared.some((edge) => oc.BRepLib.ContinuityOfFaces(edge.wrapped, a.wrapped, b.wrapped, 1e-4) !== oc.GeomAbs_Shape.GeomAbs_C0);
  } finally { free(shared); }
}
// Planar walls through the edges two coplanar faces share, running along their normal both ways.
function edgeWalls(face, other, reach) {
  const oc = getOC();
  const n = tuple(face.normalAt());
  const shared = face.edges.filter((edge) => other.edges.some((item) => item.isSame(edge)));
  const walls = [];
  try {
    for (const edge of shared) {
      const start = edge.translate(...n.map((value) => -value * reach));
      const vector = new oc.gp_Vec(...n.map((value) => 2 * value * reach));
      const prism = new oc.BRepPrimAPI_MakePrism(start.wrapped, vector, false, true);
      try { walls.push(cast(prism.Shape())); } finally { prism.delete(); vector.delete(); start.delete(); }
    }
    return walls;
  } finally { free(shared); }
}

// The face offset exactly by `distance` along its outward normal (planes stay planes, cylinder/cone/sphere/torus radii change).
function offsetFace(face, distance) {
  const oc = getOC();
  const builder = new oc.BRepOffsetAPI_MakeOffsetShape();
  const range = new oc.Message_ProgressRange();
  try {
    builder.PerformByJoin(face.wrapped, distance, 1e-7, oc.BRepOffset_Mode.BRepOffset_Skin, false, false, oc.GeomAbs_JoinType.GeomAbs_Intersection, false, range);
    if (!builder.IsDone()) throw new Error('the face cannot be offset by this distance');
    const shape = cast(builder.Shape());
    const faces = shape.faces;
    shape.delete();
    if (faces.length !== 1) { free(faces); throw new Error('the face cannot be offset by this distance'); }
    return faces[0];
  } finally { range.delete(); builder.delete(); }
}

// How far a cylindrical, conical, spherical or toroidal face can be offset before it collapses (face-ops.js offsetLimits
// reads it): { surface, radius, shrinks, limit, hole? }. `shrinks` is the sign of the distance that makes the face smaller (+1
// for a concave face such as a bore wall, whose outward normal points at the axis; -1 for a boss or a ball), and an offset of
// `limit` or more that way collapses the face. OCCT's offset of a cylinder by more than its radius is the cylinder of radius
// |r - d| on the same axis (it wraps through the axis and grows again), so this bound is checked before anything is built.
//   cylinder, sphere: the radius.  torus: the tube (minor) radius.
//   cone: the new apex must not pass the face's narrow end. The offset moves the apex along the axis by |d| / sin(semi-angle),
//   and the narrow end, at radius rho, lies rho / tan(semi-angle) from the apex, so limit = rho * cos(semi-angle) (zero for a
//   cone face that ends at its apex: it cannot be shrunk). Past it the extended neighbour at the narrow end (a flat top, say)
//   meets the cone's other nappe. A narrow end held by a coaxial cylinder of the same radius (a countersink or a chamfer into a
//   bore) has no such bound: the cylinder trims the new cone before its apex, so the cone gets no record.
// `hole`: a concave cylinder, cone or sphere that goes at least half way round its axis, which Delete fills. Null for every other face. `neighbours()` lists the faces
// that share an edge with it (asked only for a cone).
export function offsetCollapse(face, neighbours = () => []) {
  const surface = { CYLINDRE: 'cylinder', CONE: 'cone', SPHERE: 'sphere', TORUS: 'torus' }[face.geomType];
  if (!surface) return null;
  // This OCCT build cannot hand out gp_Cone or gp_Torus, so the radii come from exact points of the surface (BRepAdaptor D0 at
  // raw parameters inside the face's UV bounds): on these four surfaces u turns about the axis, so a u-iso line is a circle round
  // the axis; a v-iso line of a torus is its tube's section and of a sphere a great circle.
  try {
    const at = (u, v) => tuple(face.pointOnSurface(u, v));
    const uCircle = (v) => uCircleOf(face, v);
    const vCircle = (u) => circleThrough(at(u, 0.1), at(u, 0.5), at(u, 0.9));
    const p = at(0.5, 0.5);
    const n = tuple(face.normalAt(p));
    let radius, limit, centre;
    if (surface === 'cone') {
      const [a, b] = [uCircle(0), uCircle(1)];
      const along = Math.hypot(...a.centre.map((value, i) => value - b.centre[i]));
      // cos(semi-angle) from the two end circles; a face that ends at its apex has a circle of radius zero there.
      const cos = along / (Math.hypot(along, a.radius - b.radius) || 1);
      const narrow = a.radius <= b.radius ? a : b;
      radius = narrow.radius;
      limit = radius * cos;
      centre = uCircle(0.5).centre;
      if (radius > 0 && along > 0 && heldByCylinder(narrow, a.centre, b.centre.map((value, i) => (value - a.centre[i]) / along), neighbours())) return null;
    } else {
      const circle = surface === 'cylinder' ? uCircle(0.5) : vCircle(0.5);
      ({ radius, centre } = circle);
      limit = radius;
    }
    if (!Number.isFinite(limit) || !centre.every(Number.isFinite)) return null;
    // From the axis, the centre or the tube's centre circle to the point: the direction in which the face grows.
    const radial = p.map((value, i) => value - centre[i]);
    const shrinks = dot(n, radial) < 0 ? 1 : -1;
    // A hole goes round its axis (at least half way: a bore may be two half faces); a concave fillet does not.
    const uv = face.UVBounds;
    const hole = shrinks > 0 && surface !== 'torus' && uv.uMax - uv.uMin >= Math.PI - 1e-9;
    return { surface, radius, shrinks, limit, ...(hole ? { hole: true } : {}) };
  } catch {
    return null;
  }
}
// The circle of a cylinder or cone face at the fraction `v` of its v range (u turns about the axis).
function uCircleOf(face, v) {
  const at = (u) => tuple(face.pointOnSurface(u, v));
  return circleThrough(at(0.1), at(0.5), at(0.9));
}
// Is the circle (a cone's narrow end) the end of a neighbouring cylinder on the same axis and of the same radius?
function heldByCylinder(circle, origin, axis, faces) {
  const tolerance = 1e-6 * Math.max(1, circle.radius);
  return faces.some((other) => {
    if (other.geomType !== 'CYLINDRE') return false;
    try {
      const { centre, radius } = uCircleOf(other, 0.5);
      const rel = centre.map((value, i) => value - origin[i]);
      const off = rel.map((value, i) => value - axis[i] * dot(rel, axis));
      return Math.abs(radius - circle.radius) <= tolerance && Math.hypot(...off) <= tolerance;
    } catch { return false; }
  });
}
// offsetCollapse for each face of a list (indices `only`, default all); the neighbours are found once, and only for a cone.
export function faceCollapses(faces, only = null) {
  let neighbours = null;
  const near = (index) => () => { neighbours ??= faceNeighbours(faces); return [...neighbours[index]].map((at) => faces[at]); };
  return (only ?? faces.map((_, index) => index)).map((index) => offsetCollapse(faces[index], near(index)));
}
// The circle through three points: { centre, radius } (radius 0 at the first point when they coincide).
function circleThrough(a, b, c) {
  const u = b.map((value, i) => value - a[i]), w = c.map((value, i) => value - a[i]);
  const cross = (x, y) => [x[1] * y[2] - x[2] * y[1], x[2] * y[0] - x[0] * y[2], x[0] * y[1] - x[1] * y[0]];
  const n = cross(u, w), nn = dot(n, n);
  const scale = Math.max(dot(u, u), dot(w, w));
  if (!(nn > 1e-24 * scale * scale)) return { centre: a, radius: 0 };
  const offset = cross(w, n).map((value, i) => (dot(u, u) * value + dot(w, w) * cross(n, u)[i]) / (2 * nn));
  return { centre: a.map((value, i) => value + offset[i]), radius: Math.hypot(...offset) };
}

// Exact distance from a point to a shape; `inner` when the point lies inside a solid.
export function pointDistance(shape, point) {
  const oc = getOC();
  const gp = new oc.gp_Pnt(...point);
  const maker = new oc.BRepBuilderAPI_MakeVertex(gp);
  const vertex = maker.Vertex();
  const tool = new oc.BRepExtrema_DistShapeShape();
  try {
    tool.LoadS1(shape.wrapped);
    tool.LoadS2(vertex);
    if (!tool.Perform() || tool.NbSolution() < 1) return { value: Infinity, inner: false };
    return { value: tool.InnerSolution() ? 0 : tool.Value(), inner: tool.InnerSolution() };
  } finally { tool.delete(); vertex.delete(); maker.delete(); gp.delete(); }
}

// Points on a face (inside its trimmed boundary) with the outward normal there.
export function facePoints(face, count = 5) {
  const found = [];
  for (const steps of [count, 2 * count + 1]) {
    for (let i = 0; i < steps && found.length < count * count; i++) {
      for (let j = 0; j < steps; j++) {
        const point = face.pointOnSurface((i + 0.5) / steps, (j + 0.5) / steps);
        const p = point.toTuple();
        point.delete();
        if (pointDistance(face, p).value < 1e-7) found.push({ p, n: tuple(face.normalAt(p)) });
      }
    }
    if (found.length) break;
  }
  return found;
}

// Is the point strictly inside the solid?
const inside = (solid, point) => pointDistance(solid, point).inner;

function splitByTools(argument, tools) {
  const oc = getOC();
  const splitter = new oc.BRepAlgoAPI_Splitter();
  const parts = new oc.NCollection_List_TopoDS_Shape();
  const cutters = new oc.NCollection_List_TopoDS_Shape();
  const range = new oc.Message_ProgressRange();
  try {
    parts.Append(argument.wrapped);
    tools.forEach((tool) => cutters.Append(tool.wrapped));
    splitter.SetArguments(parts);
    splitter.SetTools(cutters);
    splitter.SetNonDestructive(true);
    splitter.Build(range);
    if (!splitter.IsDone() || splitter.HasErrors()) throw new Error('OCCT could not divide the space around the faces.');
    return { shape: cast(splitter.Shape()), splitter };
  } catch (error) { splitter.delete(); throw error; } finally { range.delete(); cutters.delete(); parts.delete(); }
}

// Merges faces that lie on one surface again (a neighbour and its extension), keeping every edge of the input body that
// already separated two faces of one surface (faces the user split with Split Face stay split).
export function unify(shape, keepEdges = []) {
  const oc = getOC();
  const unifier = new oc.ShapeUpgrade_UnifySameDomain(shape.wrapped, true, true, false);
  try {
    if (keepEdges.length) {
      const edges = shape.edges;
      try {
        for (const edge of edges) {
          const m = tuple(edge.pointAt(0.5));
          if (keepEdges.some((kept) => close(kept, m, 1e-6))) unifier.KeepShape(edge.wrapped);
        }
      } finally { free(edges); }
    }
    unifier.Build();
    return cast(unifier.Shape());
  } finally { unifier.delete(); }
}
// Midpoints of edges between two faces on the same surface (user split lines), which a later unify must keep.
export function splitLines(shape) {
  const faces = shape.faces;
  const lines = [];
  try {
    const neighbours = faceNeighbours(faces);
    const oc = getOC();
    faces.forEach((face, index) => {
      for (const other of neighbours[index]) {
        if (other <= index || face.geomType !== faces[other].geomType) continue;
        const a = oc.BRep_Tool.Surface(face.wrapped);
        const b = oc.BRep_Tool.Surface(faces[other].wrapped);
        try {
          const shared = face.edges.filter((edge) => faces[other].edges.some((e) => e.isSame(edge)));
          for (const edge of shared) {
            const m = tuple(edge.pointAt(0.5));
            const na = tuple(face.normalAt(m)), nb = tuple(faces[other].normalAt(m));
            if (dot(na, nb) > 1 - 1e-9) lines.push(m);
          }
          free(shared);
        } finally { a.delete?.(); b.delete?.(); }
      }
    });
    return lines;
  } finally { free(faces); }
}

// The region between the chosen faces and the extended surfaces around them (see the header). `tools` are extra splitting
// faces (offset surfaces). Returns { outside: [solids], inside: [solids] }: bounded cells against the outside (material-free)
// or inside (material) of a chosen face; `want` limits it to one side.
// `naming`: the step's naming (face-ops-names-kernel.js faceEditNaming) with `wallSets` (each wall's name), or null; then the cells'
// faces are named through the splitter's history (an extended neighbour is that neighbour, an `extra` face's piece takes the
// item's `set`, a wall's its name; the chosen faces' own pieces none), and `cellNames(cell)` gives a cell's face names. An `extra`
// item with `cover` (a Replace Face target) gives each of its pieces the names of the chosen faces its cell lies against instead
// (`setOf` of each chosen face; face-ops-names-kernel.js coverNames).
function cellsBesideFaces(shape, chosen, others, extra, { eps, want = 'both', kept = null, walls = [], requireOn = null, naming = null }) {
  const [min, max] = boundsOf(shape);
  const diagonal = Math.hypot(...max.map((value, axis) => value - min[axis]));
  const margin = Math.max(diagonal * 0.5, 10) + Math.max(0, ...extra.map(({ reach }) => reach ?? 0));
  const reach = diagonal + 4 * margin;
  const owned = [];
  try {
    const world = makeBox(min.map((value) => value - margin), max.map((value) => value + margin));
    owned.push(world);
    const tools = [...chosen, ...walls];
    const toolSets = [...chosen.map(() => null), ...walls.map((_, index) => naming?.wallSets?.[index] ?? null)];
    for (const face of others) { const extended = extendFace(face, reach); owned.push(extended); tools.push(extended); toolSets.push(naming ? naming.setOf(face) : null); }
    for (const item of extra) { const extended = extendFace(item.face, reach); owned.push(extended); tools.push(extended); toolSets.push(naming && item.cover ? [COVER] : item.set ?? null); if (item.keepExtended) item.extended = extended.clone(); }
    const { shape: divided, splitter } = splitByTools(world, tools);
    let dividedNames = null;
    try { if (naming) dividedNames = builderNames(splitter, tools.map((tool, index) => ({ shape: tool, set: toolSets[index] })), divided); } finally { splitter.delete(); }
    owned.push(divided);
    const cells = divided.solids;
    const worldMin = min.map((value) => value - margin), worldMax = max.map((value) => value + margin);
    const tight = 1e-6 * Math.max(1, diagonal);
    const samples = chosen.flatMap((face, at) => facePoints(face).map((sample) => ({ ...sample, at })));
    const outside = [], inside_ = [];
    const covered = new Map();
    for (const cell of cells) {
      const [lo, hi] = boundsOf(cell);
      const bounded = lo.every((value, axis) => value > worldMin[axis] + tight) && hi.every((value, axis) => value < worldMax[axis] - tight);
      if (!bounded) { cell.delete(); continue; }
      const within = (q) => q.every((value, axis) => value >= lo[axis] - tight && value <= hi[axis] + tight);
      let side = null;
      for (const { p, n } of samples) {
        if (want !== 'inside') { const q = p.map((value, axis) => value + n[axis] * eps); if (within(q) && inside(cell, q)) { side = 'outside'; break; } }
        if (want !== 'outside') { const q = p.map((value, axis) => value - n[axis] * eps); if (within(q) && inside(cell, q)) { side = 'inside'; break; } }
      }
      // Delete Face: a cell that lies against a face the body keeps would delete that face too (the inside of a box whose
      // rounded edges are deleted is bounded by the extended neighbours as well): only gaps the deleted faces leave count.
      if (side && kept && liesOnKept(cell, kept)) side = null;
      // Replace Face: only the region the target closes off (a cell with a face on the target surface).
      if (side && requireOn && !liesOnKept(cell, requireOn)) side = null;
      if (side === 'outside') outside.push(cell); else if (side === 'inside') inside_.push(cell); else cell.delete();
      if (side && naming && extra.some((item) => item.cover)) covered.set(cell, { side, within });
    }
    // The used cells' face names, read while the divided space is at hand.
    const named = partNames(divided, dividedNames, [...outside, ...inside_]);
    if (covered.size) {
      const sets = chosen.map((face) => naming.setOf(face));
      for (const [cell, { side, within }] of covered) named.set(cell, coverNames(named.get(cell) ?? null, cell, { samples, sets, side, eps, within }));
    }
    return { outside, inside: inside_, diagonal, cellNames: (cell) => named.get(cell) ?? null };
  } finally { free(owned); }
}

function liesOnKept(cell, kept) {
  const faces = cell.faces;
  try {
    return faces.some((face) => {
      const sample = facePoints(face, 2)[0];
      return sample && pointDistance(kept, sample.p).value < 1e-6;
    });
  } finally { free(faces); }
}

// fuseAll with the names of the faces through each Boolean's history (`names`: base's face names; `cellNames(cell)`: a cell's). The
// Booleans are those fuseAll makes (unsimplified), so the result is the same shape. -> { shape, names }
function fuseAllNamed(base, names, cells, operation, cellNames) {
  if (!names) return { shape: fuseAll(base, cells, operation), names: null };
  let current = base.clone(), currentNames = names;
  try {
    for (const cell of cells) {
      const next = namedBoolean(operation === 'fuse' ? 'fuse' : 'cut', current, currentNames, cell, cellNames(cell), { simplify: false, history: builderNames });
      current.delete();
      current = next.shape;
      currentNames = next.names;
    }
    return { shape: current, names: currentNames };
  } catch (error) { current.delete(); throw error; }
}
function fuseAll(base, cells, operation) {
  let current = base.clone();
  try {
    for (const cell of cells) {
      // replicad simplifies by default, which would merge faces split with Split Face; unify() merges only what it must.
      const next = operation === 'fuse' ? current.fuse(cell, { simplify: false }) : current.cut(cell, { simplify: false });
      current.delete();
      current = next;
    }
    return current;
  } catch (error) { current.delete(); throw error; }
}

// The faces that bound a change of the chosen faces: neighbours to extend, and walls for coplanar neighbours. A neighbour that
// continues a chosen face tangentially cannot bound it by its extension. A coplanar one (the other half of a split face) gets a
// wall along the face normal through the shared edges, so the changed part becomes a step; a tangent curved one (a fillet) is
// refused.
function boundaryOf(faces, chosenIndices, neighbours, reach, doing) {
  const others = [];
  const walls = [];
  // For each wall, the changed face and the coplanar neighbour it stands between (what it is named after).
  const pairs = [];
  for (const index of new Set(chosenIndices.flatMap((at) => [...neighbours[at]]))) {
    if (chosenIndices.includes(index)) continue;
    const tangentTo = chosenIndices.filter((at) => tangentAcross(faces[at], faces[index]));
    if (!tangentTo.length) { others.push(faces[index]); continue; }
    for (const at of tangentTo) {
      if (faces[at].geomType !== 'PLANE' || faces[index].geomType !== 'PLANE') {
        free(walls);
        throw new Error(`The ${surfaceWord(faces[at])} face blends tangentially into a ${surfaceWord(faces[index])} neighbour (a fillet or a smooth transition), so ${doing} it cannot keep the body closed. Select the blend too, or delete it first.`);
      }
      const made = edgeWalls(faces[at], faces[index], reach);
      walls.push(...made);
      pairs.push(...made.map(() => [faces[at], faces[index]]));
    }
  }
  return { others, walls, pairs };
}

// ---- Offset Face -------------------------------------------------------------------------------------
export function offsetFaceBodies(feature, bodies, history = []) {
  const target = targetOf(feature, bodies);
  const faces = target.shape.faces;
  const owned = [];
  let cells = { outside: [], inside: [] };
  // The offset face's new surface carries the face's names; the walls it builds beside a coplanar neighbour are new.
  const naming = namingOf(target, feature.id, history);
  try {
    const chosenIndices = resolveFaceIndices(faces, target, feature.faces, history, 'A face to offset no longer exists. Select the faces again.');
    const chosen = chosenIndices.map((index) => faces[index]);
    // A curved face offset to zero radius (or a cone past its apex) is refused, never wrapped through its axis.
    const collapsed = offsetCollapseReason(faceCollapses(faces, chosenIndices), feature.distance);
    if (collapsed) throw new Error(collapsed);
    const neighbours = faceNeighbours(faces);
    const [lo, hi] = boundsOf(target.shape);
    const reach = 2 * Math.hypot(...hi.map((value, axis) => value - lo[axis])) + 4 * Math.abs(feature.distance) + 20;
    const { others, walls, pairs } = boundaryOf(faces, chosenIndices, neighbours, reach, 'offsetting');
    owned.push(...walls);
    if (!others.length && !walls.length) throw new Error('A whole body cannot be offset face by face; use Shell or Scale.');
    const offsets = chosen.map((face) => {
      try { const made = offsetFace(face, feature.distance); owned.push(made); return { face: made, reach: Math.abs(feature.distance), set: naming?.setOf(face) ?? null }; }
      catch { throw new Error(`The ${surfaceWord(face)} face cannot be offset by ${feature.distance} mm.`); }
    });
    const keep = splitLines(target.shape);
    const eps = Math.min(Math.abs(feature.distance) / 4, 0.01);
    cells = cellsBesideFaces(target.shape, chosen, others, offsets, { eps, want: feature.distance > 0 ? 'outside' : 'inside', walls, naming: naming && { setOf: (face) => naming.setOf(face), wallSets: pairs.map(([face, other]) => naming.wallSet(face, other)) } });
    const used = feature.distance > 0 ? cells.outside : cells.inside;
    if (!used.length) throw new Error('The neighbouring faces cannot be extended to meet the offset face. Try a smaller distance.');
    const combined = fuseAllNamed(target.shape, naming?.sets ?? null, used, feature.distance > 0 ? 'fuse' : 'cut', cells.cellNames);
    owned.push(combined.shape);
    const merged = unifyNamed(combined.shape, combined.names, keep);
    const { solid, names } = oneNamedSolid(merged.shape, merged.names, { empty: 'The offset collapses the body.', split: 'The offset would split the body into separate pieces.' });
    owned.push(solid);
    // Every offset surface must be part of the new boundary, or the neighbours closed before reaching it.
    const resultFaces = solid.faces;
    try {
      for (const { face } of offsets) {
        const probe = facePoints(face, 3)[0];
        if (!probe) continue;
        const reached = resultFaces.some((candidate) => {
          if (candidate.geomType !== face.geomType) return false;
          const n = tuple(candidate.normalAt(probe.p));
          const p = tuple(candidate.pointOnSurface(0.5, 0.5));
          return Math.abs(dot(n, probe.n)) > 1 - 1e-6 && Math.abs(dot(probe.n, p.map((value, axis) => value - probe.p[axis]))) < 1e-5 * Math.max(1, cells.diagonal);
        });
        if (!reached && face.geomType === 'PLANE') throw new Error('The neighbouring faces meet before the offset distance: the offset collapses the face.');
      }
    } finally { free(resultFaces); }
    owned.splice(owned.indexOf(solid), 1);
    return replaced(bodies, target, solid, names);
  } catch (cause) {
    throw failure(feature, cause instanceof Error ? cause.message : String(cause));
  } finally { naming?.dispose(); free(owned); free(cells.outside); free(cells.inside); free(faces); }
}

// ---- Delete Face ---------------------------------------------------------------------------------------
export function deleteFaceBodies(feature, bodies, history = []) {
  const target = targetOf(feature, bodies);
  const faces = target.shape.faces;
  // The neighbours that close the gap keep their names (their extensions carry them); the deleted faces' names are gone.
  const naming = namingOf(target, feature.id, history);
  try {
    const chosenIndices = resolveFaceIndices(faces, target, feature.faces, history, 'A face to delete no longer exists. Select the faces again.');
    const named = naming ? {} : null;
    const solid = deleteFacesOfShape(target.shape, chosenIndices, faces, naming, named);
    return replaced(bodies, target, solid, named?.names ?? null);
  } catch (cause) {
    throw failure(feature, cause instanceof Error ? cause.message : String(cause));
  } finally { naming?.dispose(); free(faces); }
}

// The defeaturing core of Delete Face: `shape` with the faces at `chosenIndices` (indices into `faces`, default
// `shape.faces`) removed and the gap healed by extending their neighbours. Returns a new valid solid; `shape` is not
// consumed. Shell uses it to take blends smaller than the wall thickness off before offsetting (see shell-kernel.js). `naming` (a
// face edit's naming of `shape`, face-ops-names-kernel.js) and `named` (an object): the result's face names are put in `named.names`.
export function deleteFacesOfShape(shape, chosenIndices, faces = null, naming = null, named = null) {
  const ownFaces = !faces;
  if (ownFaces) faces = shape.faces;
  const owned = [];
  let cells = { outside: [], inside: [] };
  try {
    if (chosenIndices.length >= faces.length) throw new Error('Deleting every face leaves nothing to heal.');
    const chosen = chosenIndices.map((index) => faces[index]);
    const neighbours = faceNeighbours(faces);
    const others = [...new Set(chosenIndices.flatMap((index) => [...neighbours[index]]))].filter((index) => !chosenIndices.includes(index)).map((index) => faces[index]);
    if (!others.length) throw new Error('The selected faces have no neighbours to extend.');
    const keep = splitLines(shape);
    const [min, max] = boundsOf(shape);
    const eps = Math.min(0.01, 1e-4 * Math.max(1, Math.hypot(...max.map((value, axis) => value - min[axis]))));
    const kept = makeCompound(faces.filter((_, index) => !chosenIndices.includes(index)).map((face) => face.clone()));
    owned.push(kept);
    cells = cellsBesideFaces(shape, chosen, others, [], { eps, kept, naming: naming && { setOf: (face) => naming.setOf(face), wallSets: [] } });
    if (!cells.outside.length && !cells.inside.length) throw new Error('The neighbouring faces cannot be extended to close the gap. Select more faces (a whole fillet, hole or boss) or fewer.');
    let combined = fuseAllNamed(shape, naming?.sets ?? null, cells.outside, 'fuse', cells.cellNames);
    owned.push(combined.shape);
    if (cells.inside.length) { const cut = fuseAllNamed(combined.shape, combined.names, cells.inside, 'cut', cells.cellNames); owned.push(cut.shape); combined = cut; }
    const merged = unifyNamed(combined.shape, combined.names, keep);
    const { solid, names } = oneNamedSolid(merged.shape, merged.names, { empty: 'Deleting these faces removes the whole body.', split: 'Deleting these faces would split the body.' });
    if (named) named.names = names;
    // The deleted faces must be gone: no face of the result may still pass through their interior.
    const remaining = solid.faces;
    try {
      const probes = chosen.flatMap((face) => facePoints(face, 3).slice(0, 2));
      const stillThere = probes.some(({ p }) => remaining.some((face) => pointDistance(face, p).value < 1e-6));
      if (stillThere) { solid.delete(); throw new Error('The neighbouring faces cannot close the gap left by the selected faces.'); }
    } finally { free(remaining); }
    return solid;
  } finally { free(owned); free(cells.outside); free(cells.inside); if (ownFaces) free(faces); }
}

// ---- Replace Face ----------------------------------------------------------------------------------------
// The chosen faces are replaced by a target (a plane, or an exact face of any body extended past its edges); their neighbours
// extend or trim to meet it. Material between the faces and the target is added where it lies outside the body and removed where
// it lies inside, exactly as Offset Face does with its offset surface.
export function replaceFaceBodies(feature, bodies, history = []) {
  const target = targetOf(feature, bodies);
  const faces = target.shape.faces;
  const owned = [];
  const extra = [];
  let cells = { outside: [], inside: [] };
  // Each piece of the target carries the names of the faces it replaces (those its cell lies against); the walls beside a coplanar
  // neighbour are new.
  const naming = namingOf(target, feature.id, history);
  try {
    const chosenIndices = resolveFaceIndices(faces, target, feature.faces, history, 'A face to replace no longer exists. Select the faces again.');
    const chosen = chosenIndices.map((index) => faces[index]);
    const [lo, hi] = boundsOf(target.shape);
    const diagonal = Math.hypot(...hi.map((value, axis) => value - lo[axis]));
    const { others, walls, pairs } = boundaryOf(faces, chosenIndices, faceNeighbours(faces), 2 * diagonal + 20, 'replacing');
    owned.push(...walls);
    if (!others.length && !walls.length) throw new Error('Every face of the body is selected: nothing is left to extend to the target.');
    const tool = splitFaceTool({ ...feature, extend: false }, target, bodies, history);
    owned.push(tool);
    extra.push({ face: tool, reach: diagonal, keepExtended: true, cover: true });
    const keep = splitLines(target.shape);
    const eps = Math.min(0.01, 1e-4 * Math.max(1, diagonal));
    // The target has been extended inside cellsBesideFaces; its extension decides which cells it closes off.
    cells = cellsBesideFaces(target.shape, chosen, others, extra, { eps, walls, requireOn: { get wrapped() { return extra[0].extended.wrapped; } }, naming: naming && { setOf: (face) => naming.setOf(face), wallSets: pairs.map(([face, other]) => naming.wallSet(face, other)) } });
    if (!cells.outside.length && !cells.inside.length) throw new Error('The neighbouring faces cannot be extended to meet the target. Pick a target that the faces around the selection reach.');
    let combined = fuseAllNamed(target.shape, naming?.sets ?? null, cells.outside, 'fuse', cells.cellNames);
    owned.push(combined.shape);
    if (cells.inside.length) { const cut = fuseAllNamed(combined.shape, combined.names, cells.inside, 'cut', cells.cellNames); owned.push(cut.shape); combined = cut; }
    const merged = unifyNamed(combined.shape, combined.names, keep);
    const { solid, names } = oneNamedSolid(merged.shape, merged.names, { empty: 'Replacing these faces removes the whole body.', split: 'Replacing these faces would split the body.' });
    return replaced(bodies, target, solid, names);
  } catch (cause) {
    throw failure(feature, cause instanceof Error ? cause.message : String(cause));
  } finally { naming?.dispose(); free(owned); free(extra.map((item) => item.extended)); free(cells.outside); free(cells.inside); free(faces); }
}

// ---- Move Face ----------------------------------------------------------------------------------------
// The chosen faces moved rigidly (a translation, then a turn about an axis through a point); the neighbours extend or trim to
// meet them, as Fusion's Move of faces does, for flat and curved faces alike. Space around the body is divided by the old
// faces, the extended neighbours (and coplanar walls) and the extended moved faces; every bounded cell that touches an old or a
// moved face is material afterwards exactly when it lies on the material side of the nearest moved surface (exact projection
// onto that surface and its outward normal there; with several moved faces, the one nearest by distance to the trimmed face),
// and cells whose state changes are fused or cut. Unlike Offset Face a moved
// face may cross its old place (a hole moved sideways), which this rule handles: the part both holes cover stays empty.
function movedCopy(face, feature) {
  let moved = face.clone();
  const rotation = feature.rotation;
  if (rotation && Math.abs(rotation.angle) > 1e-12) { const turned = moved.rotate(rotation.angle, rotation.point, rotation.axis); moved = turned; }
  const [x, y, z] = feature.translation ?? [0, 0, 0];
  if (Math.hypot(x, y, z) > 0) { const shifted = moved.translate(x, y, z); moved = shifted; }
  return moved;
}
// The signed distance from `point` to the surface of `face` (negative on its material side, the side its outward normal leaves).
function sideOf(face, point) {
  const oc = getOC();
  const surface = oc.BRep_Tool.Surface(face.wrapped);
  const gp = new oc.gp_Pnt(...point);
  const projector = new oc.GeomAPI_ProjectPointOnSurf(gp, surface, oc.Extrema_ExtAlgo.Extrema_ExtAlgo_Grad);
  try {
    if (!projector.NbPoints()) return null;
    const near = projector.NearestPoint();
    const q = [near.X(), near.Y(), near.Z()];
    near.delete?.();
    const n = tuple(face.normalAt(q));
    const d = point.map((value, axis) => value - q[axis]);
    return { distance: Math.hypot(...d), side: dot(d, n) };
  } finally { projector.delete(); gp.delete(); surface.delete?.(); }
}
// A point strictly inside a solid cell: its centre of mass when inside, else a point just inside one of its faces.
function interiorPoint(cell) {
  const oc = getOC(), props = new oc.GProp_GProps();
  try {
    oc.BRepGProp.VolumeProperties(cell.wrapped, props, false, false, false);
    const c = props.CentreOfMass(), p = [c.X(), c.Y(), c.Z()];
    c.delete?.();
    if (inside(cell, p)) return p;
  } finally { props.delete(); }
  const [min, max] = boundsOf(cell);
  const eps = 1e-4 * Math.max(1, Math.hypot(...max.map((value, axis) => value - min[axis])));
  const faces = cell.faces;
  try {
    for (const face of faces) for (const { p, n } of facePoints(face, 2)) { const q = p.map((value, axis) => value - n[axis] * eps); if (inside(cell, q)) return q; }
  } finally { free(faces); }
  return null;
}
// Every group's faces take the same transform; the bodies change together or not at all (each new solid is built before any
// body is replaced, and freed again when a later body fails). With several bodies a refusal names the body, and the face when
// one of its references no longer resolves, so the step can be repaired.
export function moveFaceBodies(feature, bodies, history = []) {
  return moveFaceGroupsOf(feature, moveFaceGroups(feature), feature, bodies, history);
}
// `groups`: [{ body, faces: [faceRef] }]; `transform`: { translation, rotation? }; refusals are reported as `feature`'s.
function moveFaceGroupsOf(feature, groups, transform, bodies, history) {
  const several = groups.length > 1;
  const made = [];
  try {
    for (const group of groups) {
      const target = targetOf({ ...feature, body: group.body }, bodies);
      try { made.push({ target, ...movedSolid(transform, target, group.faces, history, feature.id) }); } catch (cause) {
        const message = cause instanceof Error ? cause.message : String(cause);
        throw failure(feature, several || /no longer exists/.test(message) ? `${whichFace(group, target, history, several)}${message}` : message);
      }
    }
  } catch (error) { free(made.map((item) => item.solid)); throw error; }
  const next = bodies.map((body) => { const item = made.find((entry) => entry.target === body); return item ? withShape(body, item.solid, item.names) : body; });
  made.forEach((item) => item.target.shape.delete());
  return next;
}
// 'Body f2, face 2 of 3: ' for the first reference of the group that no longer resolves; 'Body f2: ' when they all do.
function whichFace(group, target, history, several) {
  const faces = target.shape.faces;
  try {
    const at = group.faces.findIndex((reference) => { try { resolveFaceIndices(faces, target, [reference], history); return false; } catch { return true; } });
    if (at < 0) return several ? `Body ${group.body}: ` : '';
    return `Body ${group.body}, face ${at + 1} of ${group.faces.length}: `;
  } finally { free(faces); }
}
// Several flat faces of a face edit (face-edit.js `extraFaces`) pushed along their shared normal: one rigid Move Face of all of
// them, grouped by body. No push changes nothing.
export function pushFaceEditBodies(edit, bodies, history = []) {
  if (edit.distance === 0) return bodies;
  const normal = frameOf(edit.plane).normal;
  const groups = [];
  for (const face of [{ body: edit.body, faceRef: edit.faceRef }, ...edit.extraFaces]) {
    let group = groups.find((item) => item.body === face.body);
    if (!group) groups.push(group = { body: face.body, faces: [] });
    group.faces.push({ index: face.faceRef.index, center: [...face.faceRef.center] });
  }
  return moveFaceGroupsOf(edit, groups, { translation: normal.map((value) => value * edit.distance) }, bodies, history);
}
// The moved solid of one body (the body itself is left as it is), with its face names: a moved face's new place carries the face's
// names, the extended neighbours theirs, the walls beside a coplanar neighbour are new (face-ops-names-kernel.js). -> { solid, names }
function movedSolid(feature, target, references, history, featureId) {
  const faces = target.shape.faces;
  const owned = [];
  let cells = [];
  const naming = namingOf(target, featureId, history);
  try {
    const chosenIndices = resolveFaceIndices(faces, target, references, history, 'A face to move no longer exists. Select the faces again.');
    const chosen = chosenIndices.map((index) => faces[index]);
    const [lo, hi] = boundsOf(target.shape);
    const diagonal = Math.hypot(...hi.map((value, axis) => value - lo[axis]));
    const travel = Math.hypot(...(feature.translation ?? [0, 0, 0])) + (feature.rotation ? diagonal * Math.min(1, Math.abs(feature.rotation.angle) * Math.PI / 180) : 0);
    const reach = 2 * diagonal + 4 * travel + 20;
    const { others, walls, pairs } = boundaryOf(faces, chosenIndices, faceNeighbours(faces), reach, 'moving');
    owned.push(...walls);
    if (!others.length && !walls.length) throw new Error('Every face of the body is selected: move the body instead.');
    const moved = chosen.map((face) => { const copy = movedCopy(face, feature); owned.push(copy); return copy; });
    const keep = splitLines(target.shape);
    const margin = Math.max(diagonal * 0.5, 10) + travel;
    const world = makeBox(lo.map((value) => value - margin - reach / 4), hi.map((value) => value + margin + reach / 4));
    owned.push(world);
    const [wMin, wMax] = boundsOf(world);
    const tools = [...chosen, ...walls];
    // What each splitting tool stands for: the chosen faces' own places nothing, a wall its name, an extended neighbour that neighbour,
    // an extended moved copy the face it moves.
    const toolSets = naming ? [...chosen.map(() => null), ...pairs.map(([face, other]) => naming.wallSet(face, other)), ...others.map((face) => naming.setOf(face)), ...chosen.map((face) => naming.setOf(face))] : null;
    for (const face of [...others, ...moved]) { const extended = extendFace(face, reach); owned.push(extended); tools.push(extended); }
    const { shape: divided, splitter } = splitByTools(world, tools);
    let dividedNames = null;
    try { if (naming) dividedNames = builderNames(splitter, tools.map((tool, index) => ({ shape: tool, set: toolSets[index] })), divided); } finally { splitter.delete(); }
    owned.push(divided);
    cells = divided.solids;
    const tight = 1e-6 * Math.max(1, diagonal);
    const near = makeCompound([...chosen, ...moved].map((face) => face.clone()));
    owned.push(near);
    const add = [], remove = [];
    for (const cell of cells) {
      const [a, b] = boundsOf(cell);
      const bounded = a.every((value, axis) => value > wMin[axis] + tight) && b.every((value, axis) => value < wMax[axis] - tight);
      if (!bounded || !liesOnKept(cell, near)) continue;
      const p = interiorPoint(cell);
      if (!p) continue;
      // With several moved faces the nearest is the nearest trimmed face (its surface alone would claim cells beside other
      // faces: parallel faces at different heights); the side is still read on its surface.
      const sides = moved.map((face) => { const side = sideOf(face, p); return side && moved.length > 1 ? { ...side, distance: pointDistance(face, p).value } : side; }).filter(Boolean);
      if (!sides.length) continue;
      const nearest = sides.reduce((best, item) => (item.distance < best.distance ? item : best));
      const material = nearest.side < 0, was = inside(target.shape, p);
      if (material && !was) add.push(cell); else if (!material && was) remove.push(cell);
    }
    if (!add.length && !remove.length) throw new Error('The neighbouring faces cannot be extended to follow the moved faces.');
    const named = partNames(divided, dividedNames, [...add, ...remove]);
    const cellNames = (cell) => named.get(cell) ?? null;
    let combined = fuseAllNamed(target.shape, naming?.sets ?? null, add, 'fuse', cellNames);
    owned.push(combined.shape);
    if (remove.length) { const cut = fuseAllNamed(combined.shape, combined.names, remove, 'cut', cellNames); owned.push(cut.shape); combined = cut; }
    const merged = unifyNamed(combined.shape, combined.names, keep);
    const { solid, names } = oneNamedSolid(merged.shape, merged.names, { empty: 'Moving these faces removes the whole body.', split: 'Moving these faces would split the body.' });
    // Every moved face must now bound the body, or the neighbours could not follow it.
    for (const face of moved) {
      const probe = facePoints(face, 3).find(Boolean);
      if (probe && pointDistance(solid, probe.p).value > 1e-6 * Math.max(1, diagonal)) { solid.delete(); throw new Error('The neighbouring faces cannot follow a moved face there: move it less, or select its neighbours too.'); }
    }
    return { solid, names };
  } finally { naming?.dispose(); free(owned); free(cells); free(faces); }
}

// ---- Split Face ---------------------------------------------------------------------------------------
// A square planar face of side 2R on the plane, centred near the body: it reaches every part of the body.
export function bigPlaneFace(origin, normal, shape) {
  const oc = getOC();
  const [min, max] = boundsOf(shape);
  const reach = Math.hypot(...max.map((value, axis) => value - min[axis])) + 1;
  const centre = min.map((value, axis) => (value + max[axis]) / 2);
  const length = Math.hypot(...normal);
  const n = normal.map((component) => component / length);
  const offset = dot(n, origin.map((value, axis) => value - centre[axis]));
  const foot = centre.map((value, axis) => value + n[axis] * offset);
  const plane = new oc.gp_Pln(new oc.gp_Pnt(...foot), new oc.gp_Dir(...n));
  const builder = new oc.BRepBuilderAPI_MakeFace(plane, -reach, reach, -reach, reach);
  try {
    if (!builder.IsDone()) throw new Error('The splitting plane could not be built.');
    return cast(builder.Shape());
  } finally { builder.delete(); plane.delete(); }
}

function sectionEdges(face, tool) {
  const oc = getOC();
  const section = new oc.BRepAlgoAPI_Section(face.wrapped, tool.wrapped, false);
  try {
    section.ComputePCurveOn1(true);
    section.Approximation(true);
    section.Build(new oc.Message_ProgressRange());
    if (!section.IsDone()) return [];
    const shape = cast(section.Shape());
    const edges = shape.edges;
    shape.delete();
    return edges;
  } finally { section.delete(); }
}
const internalEdges = (face) => {
  const oc = getOC();
  const edges = face.edges;
  try { return edges.filter((edge) => edge.wrapped.Orientation() === oc.TopAbs_Orientation.TopAbs_INTERNAL || edge.wrapped.Orientation() === oc.TopAbs_Orientation.TopAbs_EXTERNAL).length; } finally { free(edges); }
};

// Splits the chosen faces of `shape` along `tool` (a face or shell). Returns { shape, pieces: [[faces of chosen i]], names } or throws.
// The faces are divided by the exact section edges of the tool with each chosen face, so no other face of the body changes. `names`:
// the names of `shape`'s faces; the result's then come through the splitter's history (each piece keeps its face's names), else null.
export function splitFacesOf(shape, chosen, tool, { describe = (i) => `face ${i + 1}`, names = null } = {}) {
  const edges = [];
  try {
    chosen.forEach((face, index) => {
      const found = sectionEdges(face, tool);
      if (!found.length) throw new Error(`The splitting tool does not cross the ${describe(index)}.`);
      edges.push(...found);
    });
    const before = shape.faces;
    const count = before.length;
    free(before);
    const { shape: result, splitter } = splitByTools(shape, edges);
    let solid;
    try {
      solid = oneSolid(result, { split: 'Splitting faces changed the body.', empty: 'Splitting faces changed the body.' });
      const pieces = chosen.map((face) => {
        const list = splitter.Modified(face.wrapped);
        const found = [];
        while (list.Size() > 0) { const item = cast(list.First()); if (item.geomType !== undefined) found.push(item); list.RemoveFirst(); }
        list.delete();
        return found;
      });
      const after = solid.faces;
      try {
        if (after.length <= count || pieces.every((list) => list.length < 2)) throw new Error('The splitting tool does not divide the selected faces: it only touches them or ends inside them.');
        if (after.some((face) => internalEdges(face) > 0)) throw new Error('The splitting tool only crosses part of a face: it must run from edge to edge.');
      } finally { free(after); }
      if (Math.abs(measureVolume(solid) - measureVolume(shape)) > 1e-6 * Math.max(1, Math.abs(measureVolume(shape)))) throw new Error('Splitting faces changed the volume of the body.');
      return { shape: solid, pieces, names: names ? builderNames(splitter, [{ shape, names }], solid) : null };
    } catch (error) { solid?.delete(); throw error; } finally { splitter.delete(); }
  } finally { free(edges); }
}

// The splitting tool of a Split Face feature: { shape } (owned by the caller).
function splitFaceTool(feature, target, bodies, history) {
  const { tool } = feature;
  if (tool.kind === 'plane') {
    if (!feature.plane) throw new Error('The splitting plane could not be resolved.');
    const { origin, normal } = frameOf(feature.plane);
    return bigPlaneFace(origin, normal, target.shape);
  }
  if (tool.kind === 'face') {
    const owner = bodies.find((body) => body.id === tool.body);
    if (!owner?.shape) throw new Error(`Body ${tool.body} no longer exists.`);
    const faces = owner.shape.faces;
    try {
      const [index] = resolveFaceIndices(faces, owner, [tool], history, 'The splitting face no longer exists. Select it again.');
      const face = faces[index];
      if (!feature.extend) return face.clone();
      const [min, max] = boundsOf(target.shape);
      return extendFace(face, 2 * Math.hypot(...max.map((value, axis) => value - min[axis])) + 10);
    } finally { free(faces); }
  }
  if (tool.kind === 'sketch') {
    if (!feature.sketchTool) throw new Error('The sketch curves could not be found.');
    return feature.sketchTool(target.shape);
  }
  throw new Error('Choose a splitting tool.');
}

// Each piece keeps the names of the face it was cut from (the splitter's history), and where the side of the tool it lies on can be
// told exactly (a plane: its centre; a face: a point inside it, straight along the face's normal; not for sketch curves) it also gets
// `<step id>:front:<root>` or `<step id>:back:<root>`, so the pieces are told apart by name.
export function splitFaceBodies(feature, bodies, history = [], context = {}) {
  const target = targetOf(feature, bodies);
  const faces = target.shape.faces;
  let tool, split = null;
  const naming = namingOf(target, feature.id, history);
  try {
    const chosenIndices = resolveFaceIndices(faces, target, feature.faces, history, 'A face to split no longer exists. Select the faces again.');
    tool = splitFaceTool({ ...feature, sketchTool: context.sketchTool }, target, bodies, history);
    const chosen = chosenIndices.map((index) => faces[index]);
    split = splitFacesOf(target.shape, chosen, tool, { describe: (i) => `${surfaceWord(faces[chosenIndices[i]])} face`, names: naming?.sets ?? null });
    let names = split.names;
    if (naming) {
      const plane = feature.tool.kind === 'plane' && feature.plane ? frameOf(feature.plane) : null;
      const sideOf = plane ? (piece) => planeSide(piece, plane.origin, plane.normal) : feature.tool.kind === 'face' ? (piece) => faceSide(piece, tool) : () => null;
      names = withNames(split.shape, names, split.pieces.flatMap((pieces, at) => pieces.map((piece) => {
        const role = sideOf(piece);
        return { face: piece, name: role ? naming.pieceName(naming.setOf(chosen[at]), role) : null };
      })));
    }
    const shape = split.shape;
    split.shape = null;
    return replaced(bodies, target, shape, names);
  } catch (cause) {
    throw failure(feature, cause instanceof Error ? cause.message : String(cause));
  } finally { naming?.dispose(); if (split) { free(split.pieces.flat()); split.shape?.delete(); } tool?.delete(); free(faces); }
}

// ---- Draft -----------------------------------------------------------------------------------------------
// The drafted solid, with its face names through the draft builder's history when `names` (of `shape`'s faces) are given: a drafted
// face keeps its names, its neighbours theirs. -> { solid, names }
function draftOnce(shape, items, origin, names = null) {
  const oc = getOC();
  const drafter = new oc.BRepOffsetAPI_DraftAngle(shape.wrapped);
  const kept = [];
  try {
    for (const { face, direction, angle, name } of items) {
      const dir = new oc.gp_Dir(...direction);
      const neutral = new oc.gp_Pln(new oc.gp_Pnt(...origin), new oc.gp_Dir(...direction));
      kept.push(dir, neutral);
      drafter.Add(face.wrapped, dir, angle * Math.PI / 180, neutral, true);
      if (!drafter.AddDone()) {
        drafter.Remove(face.wrapped);
        throw new Error(`The ${name} cannot be drafted at this angle about this plane (OCCT refused it).`);
      }
    }
    const range = new oc.Message_ProgressRange();
    drafter.Build(range);
    range.delete();
    if (!drafter.IsDone()) throw new Error('OCCT cannot draft these faces together: a neighbouring face cannot be extended to meet them.');
    const solid = oneSolid(cast(drafter.Shape()), { split: 'The draft would split the body.', empty: 'The draft collapses the body.' });
    return { solid, names: names ? draftNames(drafter, shape, names, solid) : null };
  } finally { free(kept); drafter.delete(); }
}

// A Two Sides or Symmetric draft cuts each face at the neutral plane first: each half keeps the face's names and gets
// `<step id>:front:<root>` (the half on the side the neutral plane's own normal points to, whether or not Flip turns the pull) or
// `<step id>:back:<root>`; a half whose side its outline does not tell gets only the face's names.
export function draftBodies(feature, bodies, history = []) {
  const target = targetOf(feature, bodies);
  const faces = target.shape.faces;
  let split = null;
  const naming = namingOf(target, feature.id, history);
  try {
    if (!feature.plane) throw new Error('The pull direction plane could not be resolved.');
    const chosenIndices = resolveFaceIndices(faces, target, feature.faces, history, 'A face to draft no longer exists. Select the faces again.');
    const { origin, normal } = frameOf(feature.plane);
    const pull = feature.flip ? normal.map((value) => -value) : normal;
    const name = (index) => `${surfaceWord(faces[index])} face ${index + 1}`;
    for (const index of chosenIndices) {
      const n = tuple(faces[index].normalAt());
      if (faces[index].geomType === 'PLANE' && Math.abs(dot(n, pull)) > 1 - 1e-9) throw new Error(`The ${name(index)} faces the pull direction, so it cannot be drafted; pick faces that run along it.`);
    }
    let result;
    if (feature.sides === 'one') {
      result = draftOnce(target.shape, chosenIndices.map((index) => ({ face: faces[index], direction: pull, angle: feature.angle, name: name(index) })), origin, naming?.sets ?? null);
    } else {
      // Two Sides / Symmetric: the faces are split at the neutral plane, then each half leans away from it.
      const plane = bigPlaneFace(origin, pull, target.shape);
      try { split = splitFacesOf(target.shape, chosenIndices.map((index) => faces[index]), plane, { describe: (i) => name(chosenIndices[i]), names: naming?.sets ?? null }); } finally { plane.delete(); }
      const second = feature.sides === 'symmetric' ? feature.angle : feature.angle2;
      const items = [], roles = [];
      split.pieces.forEach((pieces, at) => {
        for (const piece of pieces) {
          const c = centreOf(piece);
          const above = dot(pull, c.map((value, axis) => value - origin[axis])) >= 0;
          items.push(above ? { face: piece, direction: pull, angle: feature.angle, name: name(chosenIndices[at]) } : { face: piece, direction: pull.map((value) => -value), angle: second, name: name(chosenIndices[at]) });
          // The role is the piece's side of the neutral plane by the plane's own normal, as a Split Face by a plane reads it, never
          // the pull: Flip leaves a Symmetric draft as it is and must not swap its halves' names.
          if (naming) roles.push({ face: piece, name: naming.pieceName(naming.setOf(faces[chosenIndices[at]]), planeSide(piece, origin, normal)) });
        }
      });
      result = draftOnce(split.shape, items, origin, naming ? withNames(split.shape, split.names, roles) : null);
    }
    return replaced(bodies, target, result.solid, result.names);
  } catch (cause) {
    throw failure(feature, cause instanceof Error ? cause.message : String(cause));
  } finally { naming?.dispose(); if (split) { free(split.pieces.flat()); split.shape.delete(); } free(faces); }
}

// ---- Scale -----------------------------------------------------------------------------------------------
// Uniform: one exact similarity (gp_Trsf::SetScale), analytic surfaces stay analytic. Non-uniform: see scale-kernel.js.
export function scaleShape(shape, point, factor) {
  const result = shape.scale(factor, point);
  if (!isValidShape(result)) { result.delete(); throw new Error('The scaled body is not a valid solid.'); }
  return result;
}

// ---- Remove ----------------------------------------------------------------------------------------------
export function removeBodies(feature, bodies) {
  const missing = feature.bodies.filter((id) => !bodies.some((body) => body.id === id));
  if (missing.length) throw failure(feature, `Body ${missing.join(', ')} no longer exists.`);
  const next = bodies.filter((body) => !feature.bodies.includes(body.id));
  bodies.filter((body) => feature.bodies.includes(body.id)).forEach((body) => { try { body.shape?.delete(); } catch { /* already freed */ } });
  return next;
}
