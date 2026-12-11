// Survey of Fillet / Chamfer size limits (not part of any gate): for representative edges, sweeps the size in 0.1 mm steps and
// records for each size whether OpenCascade's blend builder succeeded, whether its result is sound, and what the app's Fillet /
// Chamfer step (evaluateDocument) does with it.
//   node tests/round-limit-survey.js [case-name ...]
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { Face, Vector, basicFaceExtrusion, cast, getOC, makeBox, makeCylinder, makePolygon, measureVolume } from 'replicad';
import { evaluateDocument, initializeKernel } from '../src/kernel.js';
import { resolveFeatures } from '../src/document.js';
import { ballPastAxis, blendOverlap, roundCheck } from '../src/round-check.js';
import { bindEdgeTable, computeEdgeTable } from '../src/edge-table-kernel.js';
import { sketchOf } from './sketch-fixtures.js';

await initializeKernel({ wasmBinary: await readFile(fileURLToPath(import.meta.resolve('replicad-opencascadejs/wasm'))) });
const oc = getOC();
const near = (a, b, t = 1e-4) => a.every((value, axis) => Math.abs(value - b[axis]) <= t);
const tuple = (point) => { try { return point.toTuple(); } finally { point.delete(); } };

// ---- Bodies, as features (for the app) and as the same exact shapes (for the raw builder) -----------------------------------
const box = (id, [x, y, z]) => ({ id, type: 'box', operation: 'new', placement: { origin: 'XY' }, u: 0, v: 0, length: x, width: y, height: z });
const cylinder = (id, diameter, height) => ({ id, type: 'cylinder', operation: 'new', placement: { origin: 'XY' }, u: 0, v: 0, diameter, height });
// The sketch of the polygon `points` ([x, z] pairs) in the XZ plane (a profile-extrude makes the prism).
function prism(points) {
  const sketch = sketchOf({ id: 'sk', placement: { origin: 'XZ' }, points: Object.fromEntries(points.map((p, i) => [`p${i}`, p])),
    lines: Object.fromEntries(points.map((_, i) => [`e${i}`, [`p${i}`, `p${(i + 1) % points.length}`]])) });
  return sketch;
}
const ref = ({ a, m, b, d }) => ({ a, m, b, d });
const run = (features) => evaluateDocument(resolveFeatures(features));

// The edges of a mesh whose midpoints satisfy `test`.
const edgesWhere = (mesh, test) => mesh.edges.filter((edge) => test(edge.m, edge));

// ---- The raw builder ----------------------------------------------------------------------------------------------------------
// OpenCascade's builder alone on the picked edges (found on the shape's edge table, so the checks have their frames).
function rawRound(shape, kind, items, size) {
  const builder = kind === 'chamfer' ? new oc.BRepFilletAPI_MakeChamfer(shape.wrapped) : new oc.BRepFilletAPI_MakeFillet(shape.wrapped, oc.ChFi3d_FilletShape.ChFi3d_Rational);
  const range = new oc.Message_ProgressRange();
  try {
    for (const item of items) builder.Add(size, item.edge.wrapped);
    try { builder.Build(range); } catch { /* IsDone */ }
    if (!builder.IsDone()) return { done: false };
    const result = cast(builder.Shape());
    const blends = items.map((item) => {
      const list = builder.Generated(item.edge.wrapped);
      const faces = [];
      while (list.Size() > 0) { const face = cast(list.First()); if (face instanceof Face) faces.push(face); list.RemoveFirst(); }
      list.delete();
      return faces;
    });
    return { done: true, shape: result, blends };
  } finally { range.delete(); builder.delete(); }
}
// The geometric limits round-check.js knows before building (fillets only).
function precheck(kind, items, size) {
  if (kind !== 'fillet') return null;
  const overlap = blendOverlap(items.map((item) => ({ item, setbacks: [size * item.frame.k, size * item.frame.k], per: [item.frame.k, item.frame.k] })));
  if (overlap) return `overlap (full round ${overlap.limit.toFixed(3)})`;
  for (const item of items) { const past = ballPastAxis(item, size); if (past) return `ball past axis (max ${past.limit.toFixed(3)})`; }
  return null;
}

// ---- Cases ------------------------------------------------------------------------------------------------------------------
// Each: { name, features, shape(), picks(mesh) -> edge records, kind, sizes: [from, to] }
const RODLEN = 45;
const rodShape = () => {
  const cyl = makeCylinder(2.5, RODLEN, [0, 0, 0], [0, 0, 1]);
  const edges = cyl.edges;
  const top = edges.find((edge) => Math.abs(tuple(edge.pointAt(0.5))[2] - RODLEN) < 1e-6);
  const faces = cyl.faces;
  const cap = faces.find((face) => face.geomType === 'PLANE' && Math.abs(tuple(face.center)[2] - RODLEN) < 1e-6);
  const builder = new oc.BRepFilletAPI_MakeChamfer(cyl.wrapped);
  builder.Add(2.4, 6, top.wrapped, cap.wrapped);
  builder.Build(new oc.Message_ProgressRange());
  return cast(builder.Shape());
};
const FIN = [[0, 0], [120, 0], [120, 14], [60, 24], [0, 30]];
const finShape = (thickness) => {
  const face = makePolygon(FIN.map(([x, z]) => [x, 0, z]));
  return basicFaceExtrusion(face, new Vector([0, thickness, 0]));
};
const L = [[0, 0], [40, 0], [40, 10], [10, 10], [10, 40], [0, 40]];

export const CASES = [
  {
    name: 'end-chamfers', note: 'Box 12 x 12 x 375, equal chamfer of the two 12 mm edges at the ends of the face x = 12',
    features: [box('b', [12, 12, 375])], shape: () => makeBox([0, 0, 0], [12, 12, 375]),
    picks: (mesh) => edgesWhere(mesh, (m) => Math.abs(m[0] - 12) < 1e-6 && (Math.abs(m[2]) < 1e-6 || Math.abs(m[2] - 375) < 1e-6)),
    kind: 'chamfer', sizes: [11, 13.5], convex: true,
  },
  {
    name: 'full-round-2', note: 'Box 12 x 12 x 375, fillet both long edges of the face x = 12',
    features: [box('b', [12, 12, 375])], shape: () => makeBox([0, 0, 0], [12, 12, 375]),
    picks: (mesh) => edgesWhere(mesh, (m) => Math.abs(m[0] - 12) < 1e-6 && Math.abs(m[2] - 187.5) < 1e-6),
    kind: 'fillet', sizes: [5, 6.5], convex: true,
  },
  {
    name: 'full-round-4', note: 'Box 12 x 12 x 375, fillet the four edges round the face x = 12',
    features: [box('b', [12, 12, 375])], shape: () => makeBox([0, 0, 0], [12, 12, 375]),
    picks: (mesh) => edgesWhere(mesh, (m) => Math.abs(m[0] - 12) < 1e-6),
    kind: 'fillet', sizes: [5, 6.5], convex: true,
  },
  {
    name: 'plate-chamfer', note: 'Plate 100 x 60 x 7, equal chamfer of the 7 mm edge at x = 0, y = 0 (the end face is 60 wide)',
    features: [box('b', [100, 60, 7])], shape: () => makeBox([0, 0, 0], [100, 60, 7]),
    picks: (mesh) => edgesWhere(mesh, (m) => Math.abs(m[0]) < 1e-6 && Math.abs(m[1]) < 1e-6),
    kind: 'chamfer', sizes: [59, 62], convex: true,
  },
  {
    name: 'rod-fillet', note: 'Rod d 5 x 45, top chamfered 2.4 (radial) x 6 (axial); fillet the circle where cylinder meets cone',
    features: [cylinder('b', 5, RODLEN), { id: 'c', type: 'round', body: 'b', kind: 'chamfer', chamferType: 'two', size: 2.4, size2: 6, edges: 'TOP' }],
    shape: rodShape,
    picks: (mesh) => edgesWhere(mesh, (m) => Math.abs(m[2] - (RODLEN - 6)) < 1e-6),
    kind: 'fillet', sizes: [0.5, 4], convex: true,
  },
  {
    name: 'fin-12', note: 'Fin 12 thick (profile with two slanted faces meeting at a shallow knee), fillet the four long side edges of the slanted faces',
    features: [prism(FIN), { id: 'b', type: 'profile-extrude', sketch: 'sk', profiles: ['e0+e1+e2+e3+e4'], operation: 'new', distance: -12 }],
    shape: () => finShape(12), thick: 12,
    picks: (mesh) => edgesWhere(mesh, (m, edge) => (Math.abs(m[1]) < 1e-6 || Math.abs(Math.abs(m[1]) - 12) < 1e-6) && Math.abs(edge.a[2] - edge.b[2]) > 1),
    kind: 'fillet', sizes: [5, 9], convex: true,
  },
  {
    name: 'fin-7', note: 'Fin 7 thick, same',
    features: [prism(FIN), { id: 'b', type: 'profile-extrude', sketch: 'sk', profiles: ['e0+e1+e2+e3+e4'], operation: 'new', distance: -7 }],
    shape: () => finShape(7), thick: 7,
    picks: (mesh) => edgesWhere(mesh, (m, edge) => (Math.abs(m[1]) < 1e-6 || Math.abs(Math.abs(m[1]) - 7) < 1e-6) && Math.abs(edge.a[2] - edge.b[2]) > 1),
    kind: 'fillet', sizes: [2.5, 6], convex: true,
  },
  {
    name: 'single-fillet', note: 'Box 20 x 10 x 30, fillet one 30 mm edge (faces 20 and 10 wide)',
    features: [box('b', [20, 10, 30])], shape: () => makeBox([0, 0, 0], [20, 10, 30]),
    picks: (mesh) => edgesWhere(mesh, (m) => Math.abs(m[0]) < 1e-6 && Math.abs(m[1]) < 1e-6),
    kind: 'fillet', sizes: [9, 21], convex: true,
  },
  {
    name: 'single-chamfer', note: 'Box 20 x 10 x 30, chamfer one 30 mm edge',
    features: [box('b', [20, 10, 30])], shape: () => makeBox([0, 0, 0], [20, 10, 30]),
    picks: (mesh) => edgesWhere(mesh, (m) => Math.abs(m[0]) < 1e-6 && Math.abs(m[1]) < 1e-6),
    kind: 'chamfer', sizes: [9, 31], convex: true,
  },
  {
    name: 'corner-fillet', note: 'Box 20 x 20 x 20, fillet the three edges meeting at the corner (0, 0, 0)',
    features: [box('b', [20, 20, 20])], shape: () => makeBox([0, 0, 0], [20, 20, 20]),
    picks: (mesh) => edgesWhere(mesh, (m) => [0, 1, 2].filter((axis) => Math.abs(m[axis]) < 1e-6).length === 2),
    kind: 'fillet', sizes: [9, 11], convex: true,
  },
  {
    name: 'rim-fillet', note: 'Cylinder d 10 x 4, fillet the top rim',
    features: [cylinder('b', 10, 4)], shape: () => makeCylinder(5, 4, [0, 0, 0], [0, 0, 1]),
    picks: (mesh) => edgesWhere(mesh, (m) => Math.abs(m[2] - 4) < 1e-6),
    kind: 'fillet', sizes: [3, 5.5], convex: true,
  },
  {
    name: 'rim-chamfer', note: 'Cylinder d 10 x 4, chamfer the top rim',
    features: [cylinder('b', 10, 4)], shape: () => makeCylinder(5, 4, [0, 0, 0], [0, 0, 1]),
    picks: (mesh) => edgesWhere(mesh, (m) => Math.abs(m[2] - 4) < 1e-6),
    kind: 'chamfer', sizes: [3, 5.5], convex: true,
  },
  {
    name: 'inside-fillet', note: 'L block 40 x 40, 10 thick legs, 20 deep: fillet the inside edge',
    features: [prism(L), { id: 'b', type: 'profile-extrude', sketch: 'sk', profiles: ['e0+e1+e2+e3+e4+e5'], operation: 'new', distance: -20 }],
    shape: () => basicFaceExtrusion(makePolygon(L.map(([x, z]) => [x, 0, z])), new Vector([0, 20, 0])),
    picks: (mesh) => edgesWhere(mesh, (m) => Math.abs(m[0] - 10) < 1e-6 && Math.abs(m[2] - 10) < 1e-6),
    kind: 'fillet', sizes: [28, 32], convex: false,
  },
];

// ---- Run ----------------------------------------------------------------------------------------------------------------
function appFeatures(c, base, size) {
  const picks = c.picks(base).map(ref);
  return [...c.base, { id: 'r', type: 'round', body: c.body, kind: c.kind, size, edges: picks }];
}
function prepare(c) {
  let features = c.features;
  // The rod: its chamfer edge is the top rim of the cylinder, found on the mesh.
  if (features.some((f) => f.edges === 'TOP')) {
    const mesh = run([features[0]]);
    const top = edgesWhere(mesh, (m) => Math.abs(m[2] - RODLEN) < 1e-6).map(ref);
    const faces = top;
    features = [features[0], { ...features[1], edges: faces }];
    // Face A of the rim is the cap (it leaves the edge horizontally): size along it is radial.
  }
  const body = features.at(-1).type === 'round' ? features.at(-1).body : features.at(-1).id;
  return { ...c, base: features, body };
}

export function survey(c, { app = true } = {}) {
  c = prepare(c);
  const base = run(c.base);
  const shape = c.shape();
  const mids = c.picks(base).map((edge) => edge.m);
  const bound = bindEdgeTable(computeEdgeTable(shape), shape);
  const items = mids.map((m) => bound.found.find((item) => near(item.m, m, 1e-4)));
  if (items.some((item) => !item)) throw new Error(`${c.name}: an edge was not found`);
  const rows = [];
  let previous = null;
  const [from, to] = c.sizes;
  for (let tenth = Math.round(from * 10); tenth <= Math.round(to * 10) + 1e-9; tenth++) {
    const size = tenth / 10;
    const row = { size };
    const raw = rawRound(shape, c.kind, items, size);
    row.built = raw.done;
    if (raw.done) {
      const why = precheck(c.kind, items, size) ?? roundCheck(shape, raw.shape, { items, blends: raw.blends, full: true });
      const solids = raw.shape.solids;
      row.volume = solids.length ? measureVolume(solids[0]) : 0;
      solids.forEach((solid) => solid.delete());
      // Monotonic in the size: an outside round removes more as it grows.
      const turned = previous && (c.convex ? row.volume > previous + 1e-6 : row.volume < previous - 1e-6);
      row.sound = !why && !turned;
      row.why = why ?? (turned ? 'volume turns back' : '');
      if (row.sound) previous = row.volume;
      raw.shape.delete();
      raw.blends.flat().forEach((face) => face.delete());
    }
    if (app) {
      try { const mesh = run(appFeatures(c, base, size)); row.app = 'ok'; row.appVolume = mesh.volume; } catch (error) { row.app = 'refused'; row.appWhy = error.message.replace(/^OCCT round failed: /, '').slice(0, 90); }
    }
    rows.push(row);
  }
  bound.release();
  shape.delete();
  return rows;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const only = process.argv.slice(2);
  for (const c of CASES.filter((item) => !only.length || only.includes(item.name))) {
    console.log(`\n## ${c.name}: ${c.note}`);
    console.log('| size | OCCT builder | sound | volume | why unsound | app |');
    console.log('| --- | --- | --- | --- | --- | --- |');
    for (const row of survey(c)) {
      console.log(`| ${row.size.toFixed(1)} | ${row.built ? 'done' : 'refused'} | ${row.built ? (row.sound ? 'yes' : 'NO') : ''} | ${row.volume !== undefined ? row.volume.toFixed(3) : ''} | ${row.why ?? ''} | ${row.app}${row.app === 'ok' ? ` ${row.appVolume.toFixed(3)}` : `: ${row.appWhy}`} |`);
    }
  }
}
