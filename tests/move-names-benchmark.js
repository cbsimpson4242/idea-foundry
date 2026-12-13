// What names cost a Move and a construction axis picked on a body of about 1000 faces (docs/TOPOLOGY_NAMING.md, *Cost*): a plate with a
// 10 x 10 grid of ten-sided through holes and one round hole (a Combined Features pattern: one body, 1007 faces), a small block rotated about a named edge of the
// plate and moved from a named vertex onto a named face's centre, and a construction axis through a named hole's cylinder. Not part of
// any gate:
//
//   node tests/move-names-benchmark.js [runs] [source root] [cases]
//
// `source root` (default: this checkout) is the directory whose `src/` builds the models, so the same document can be timed on
// another version (a checkout of the version before names, with this checkout's node_modules beside it); the references are picked
// with this checkout's pickers, names included (a version that does not know them ignores them). `cases` (comma separated, default
// all):
//   reference     through one evaluator: the document with the steps appended to the plate's checkpoint (`appended`: the references
//                 found where they were stored), and the whole document rebuilt after the plate is made 0.1 mm longer (`edited`:
//                 every reference brought up to date), with the evaluator's `names` phase (finding named references);
//   plate-vertex  the plate itself moved (Point to Position) from its own named vertex;
//   plate-edge    the plate itself rotated about its own named edge;
//   axis-hole     a construction axis on a named edge of the plate, then a hole cut in the plate after it;
//   move-hole     the small block rotated about a named edge of the plate, then a hole cut in the plate after it.
// In the last four the named reference is on a shape a later step replaces (the plate before the Move or the hole), which is never
// displayed. Each run edits the plate's round hole (its diameter, far from the named item): the plate is a new shape, with the named
// item where it was stored, and the steps after it are replayed: `ms` (the evaluation) and `names` (its phase).
import { readFile } from 'node:fs/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { namedRef, snapshotName } from '../src/move-pick.js';
import { edgeLineRef, faceCenterRef, vertexRef } from '../src/move-pick.js';
import { edgeReference, surfaceReference } from '../src/construction.js';

const runs = Number(process.argv[2] ?? 3);
const only = process.argv[4] ? new Set(process.argv[4].split(',')) : null;
const root = process.argv[3] ? pathToFileURL(`${process.argv[3].replace(/\/$/, '')}/`) : new URL('../', import.meta.url);
const { createDocumentEvaluator, evaluateDocument, initializeKernel } = await import(new URL('src/kernel.js', root));
const { resolveFeatures } = await import(new URL('src/document.js', root));
await initializeKernel({ wasmBinary: await readFile(fileURLToPath(import.meta.resolve('replicad-opencascadejs/wasm'))) });

const XY = { origin: 'XY' };
// A 10-sided hole (a profile Extrude cut, Symmetric: ten named side faces), in a 10 x 10 Combined Features pattern, and one round hole.
const sides = 10, polygon = { points: {}, lines: {} };
for (let i = 0; i < sides; i++) {
  const a = (2 * Math.PI * i) / sides;
  polygon.points[`p${i}`] = { id: `p${i}`, u: 10 + 4 * Math.cos(a), v: 10 + 4 * Math.sin(a) };
  polygon.lines[`e${i}`] = { id: `e${i}`, kind: 'line', a: `p${i}`, b: `p${(i + 1) % sides}`, construction: false };
}
const sketch = { id: 's1', type: 'sketch', placement: XY, points: Object.values(polygon.points), entities: Object.values(polygon.lines), constraints: [], next: 100 };
const { analyzeSketch } = await import(new URL('src/sketch-profiles.js', root));
const profile = analyzeSketch(sketch).profiles[0].key;
const plate = (length = 200, round = 3) => [
  { id: 'f1', type: 'box', operation: 'new', placement: { frame: { axis: 'z', sign: 1, offset: -3 } }, u: 0, v: 0, length, width: 200, height: 6 },
  sketch,
  { id: 'f2', type: 'profile-extrude', sketch: 's1', profiles: [profile], operation: 'cut', distance: 5, direction: 'symmetric' },
  { id: 'f3', type: 'pattern', kind: 'rectangular', objectType: 'features', objects: ['f2'], booleans: 'combined', directions: [{ reference: { origin: 'X' }, count: 10, spacing: 18 }, { reference: { origin: 'Y' }, count: 10, spacing: 18 }] },
  { id: 'f8', type: 'cylinder', operation: 'cut', placement: { frame: { axis: 'z', sign: 1, offset: -4 } }, u: 192, v: 192, diameter: round, height: 8 },
  { id: 'f4', type: 'box', operation: 'new', placement: XY, u: 0, v: -30, length: 4, width: 4, height: 4 },
];
const near = (p, q) => p.every((value, axis) => Math.abs(value - q[axis]) < 1e-6);
const mesh = evaluateDocument(resolveFeatures(plate()));
const faces = mesh.faces.filter((face) => face.body === 'f1');
const edges = mesh.selectionEdges.filter((edge) => edge.body === 'f1');
const frontTop = edges.find((edge) => edge.line && near(edge.m, [100, 0, 3]));
const corner = edges.find((edge) => edge.line && near(edge.m, [0, 0, 0]));
const top = faces.find((face) => face.normal === '+z');
const hole = faces.find((face) => face.axis?.kind === 'cylinder');
const blockBottom = mesh.faces.find((face) => face.body === 'f4' && face.normal === '-z');
const move = (at) => ({ id: 'f5', type: 'move', bodies: ['f4'], t: [0, 0, 0], r: [0, 0, 0], pivot: [0, 0, 0], moveType: 'rotate', axis: namedRef(mesh, edgeLineRef(frontTop)), angle: 30 + at * 1e-3 });
const point = { id: 'f6', type: 'move', bodies: ['f4'], t: [0, 0, 0], r: [0, 0, 0], pivot: [0, 0, 0], moveType: 'point', from: namedRef(mesh, vertexRef(corner, [0, 0, -3])), to: namedRef(mesh, faceCenterRef(mesh, top)) };
const surface = surfaceReference(hole, []);
const axis = { id: 'f7', type: 'axis', method: 'axisCylinder', surface, refNames: { surface: snapshotName(mesh, surface, { face: hole }) } };
if (!faces.length || !frontTop || !corner || !top || !hole || !blockBottom || !move(0).axis.name || !point.from.meets || !axis.refNames.surface) throw new Error('the picks were not made');
const steps = (at) => [move(at), point, axis];

// The cases where the named reference is on a shape a later step replaces.
const ownVertex = { id: 'f5', type: 'move', bodies: ['f1'], t: [0, 0, 0], r: [0, 0, 0], pivot: [0, 0, 0], moveType: 'position', from: namedRef(mesh, vertexRef(corner, [0, 0, -3])), position: [0, 0, 10] };
const ownEdge = { id: 'f5', type: 'move', bodies: ['f1'], t: [0, 0, 0], r: [0, 0, 0], pivot: [0, 0, 0], moveType: 'rotate', axis: namedRef(mesh, edgeLineRef(frontTop)), angle: 30 };
const edgeAxis = (() => {
  const edge = edgeReference(frontTop.a, frontTop.b, [], { moved: true });
  return { id: 'f5', type: 'axis', method: 'axisEdge', edge, refNames: { edge: snapshotName(mesh, edge, { edge: frontTop }) } };
})();
const laterHole = { id: 'f9', type: 'cylinder', operation: 'cut', placement: { frame: { axis: 'z', sign: 1, offset: -4 } }, u: 5, v: 192, diameter: 3, height: 8 };
if (!ownVertex.from.meets || !ownEdge.axis.name || !edgeAxis.refNames.edge) throw new Error('the picks were not made');
const CASES = {
  'plate-vertex': [ownVertex],
  'plate-edge': [ownEdge],
  'axis-hole': [edgeAxis, laterHole],
  'move-hole': [move(0), laterHole],
};

const ms = (value) => Math.round(value * 10) / 10;
const median = (values) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];
const out = { faces: faces.length };
if (!only || only.has('reference')) {
  const evaluator = createDocumentEvaluator();
  try {
    evaluator.evaluate(resolveFeatures(plate()));
    const rows = [];
    for (let at = 1; at <= runs; at++) {
      let started = performance.now();
      const appended = evaluator.evaluate(resolveFeatures([...plate(), ...steps(at)]), { timing: true });
      const appendedMs = performance.now() - started;
      if (appended.error) throw new Error(appended.error);
      started = performance.now();
      const edited = evaluator.evaluate(resolveFeatures([...plate(200 + 0.1 * at), ...steps(at)]), { timing: true });
      const editedMs = performance.now() - started;
      if (edited.error) throw new Error(edited.error);
      rows.push({ appendedMs: ms(appendedMs), appendedNames: ms(appended.timing?.phases?.names ?? NaN), editedMs: ms(editedMs), editedNames: ms(edited.timing?.phases?.names ?? NaN),
        refreshed: Object.keys(edited.faceRefresh ?? {}) });
    }
    out.reference = rows;
  } finally { evaluator.dispose(); }
}
for (const [label, extra] of Object.entries(CASES)) {
  if (only && !only.has(label)) continue;
  const evaluator = createDocumentEvaluator();
  try {
    const first = evaluator.evaluate(resolveFeatures([...plate(), ...extra]));
    if (first.error) throw new Error(`${label}: ${first.error}`);
    const rows = [];
    for (let at = 1; at <= runs; at++) {
      const started = performance.now();
      const result = evaluator.evaluate(resolveFeatures([...plate(200, 3 + 0.01 * at), ...extra]), { timing: true });
      const took = performance.now() - started;
      if (result.error) throw new Error(`${label}: ${result.error}`);
      rows.push({ ms: ms(took), names: ms(result.timing?.phases?.names ?? NaN), refreshed: Object.keys(result.faceRefresh ?? {}) });
    }
    out[label] = { rows, medianMs: median(rows.map((row) => row.ms)), medianNames: median(rows.map((row) => row.names)) };
  } finally { evaluator.dispose(); }
}
console.log(JSON.stringify(out));
