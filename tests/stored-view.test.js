// A stored name says which names it was stored against (docs/TOPOLOGY_NAMING.md, "Which names a reference was stored against"):
// a reference picked here on an item whose names differ from those the release (the version before the face edits) gives it is
// stored marked (`full: true`) and matched against all of each item's names; an unmarked one against the names the release gives,
// by the release's own rules. Two models where a name stored here, read as the release's, landed on another item after an upstream
// edit: three blocks joined into one body, and a block joined into another later.
import assert from 'node:assert/strict';
import { before, test } from 'node:test';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { evaluateDocument, initializeKernel } from '../src/kernel.js';
import { resolveFeatures } from '../src/document.js';
import { exactFaceReference } from '../src/face-reference.js';
import { storedFaceName } from '../src/face-names.js';
import { canonicalPlane, frameOf } from '../src/frames.js';
import { circleSketch } from './sketch-fixtures.js';

before(async () => initializeKernel({ wasmBinary: await readFile(fileURLToPath(import.meta.resolve('replicad-opencascadejs/wasm'))) }));

const XY = { origin: 'XY' };
const run = (features) => evaluateDocument(resolveFeatures(features));
const round6 = (value) => Math.round(value * 1e6) / 1e6 + 0;
// What a pick on an edge record stores (main.js edgeReferenceOf).
const edgeReferenceOf = ({ a, m, b, d, name }) => ({ a, m, b, d, ...(name ? { name: structuredClone(name) } : {}) });
// Press Pull of one flat face, as the interface picks it (tests/pick-names.test.js).
function pressPull(id, face, mesh, distance) {
  const pieces = mesh.faces.filter((item) => item.body === face.body && item.index === face.index);
  const min = [0, 1, 2].map((axis) => Math.min(...pieces.map((item) => item.bounds.min[axis])));
  const max = [0, 1, 2].map((axis) => Math.max(...pieces.map((item) => item.bounds.max[axis])));
  const { normal, origin } = frameOf(face.plane);
  const centre = min.map((value, axis) => (value + max[axis]) / 2);
  const lift = normal.reduce((sum, component, axis) => sum + component * (centre[axis] - origin[axis]), 0);
  const pivot = centre.map((value, axis) => Math.round((value - normal[axis] * lift) * 1e4) / 1e4);
  const plane = face.plane.axis ? canonicalPlane({ ...face.plane, offset: Math.round(face.plane.offset * 1e4) / 1e4 }) : face.plane;
  return { id, type: 'face', body: face.body, plane, pivot, faceRef: exactFaceReference({ ...face, bounds: { min, max } }, { named: true }), distance, tilt: [0, 0] };
}
// The top face of the block over x (a point of x inside it) at height above 5.
const topOver = (mesh, x) => {
  const found = mesh.faces.filter((face) => face.normal === '+z' && face.center[2] > 5 && face.bounds.min[0] < x && face.bounds.max[0] > x);
  assert.equal(found.length, 1, `one top over x ${x}`);
  return found[0];
};
const topFrontEdge = (mesh, x) => {
  const found = mesh.edges.filter((edge) => Math.abs(edge.m[1]) < 1e-9 && edge.m[2] > 5 && Math.min(edge.a[0], edge.b[0]) < x && Math.max(edge.a[0], edge.b[0]) > x);
  assert.equal(found.length, 1, `one top-front edge over x ${x}`);
  return found[0];
};
const blendSpans = (mesh) => mesh.faces.filter((face) => face.name?.faces.some((name) => name.includes(':blend:'))).map((face) => [face.bounds.min, face.bounds.max].map((point) => point.map(round6)));

// ---- A: three blocks ------------------------------------------------------------------------------------------------------------
// A box 20 x 10 x 10 (f1) cut through at x 6 to 7 (f2) and x 13 to 14 (f3): blocks A (x 0 to 6), B (x 7 to 13) and C (x 14 to 20),
// each carrying `f1:+n` and `f1:-v`. B's top pushed up 5 (f4); a box joined under all three (f5, x 2 to 18) makes them one body.
// B's top-front edge is, as the names are, the second of three edges of `f1:+n` and `f1:-v`; the release names A's and C's alone so.
const threeBlocks = ({ length = 20 } = {}) => {
  const steps = [
    { id: 'f1', type: 'box', operation: 'new', placement: XY, u: 0, v: 0, length, width: 10, height: 10 },
    { id: 'f2', type: 'box', operation: 'cut', placement: { frame: { axis: 'z', sign: 1, offset: -1 } }, u: 6, v: -1, length: 1, width: 12, height: 12 },
    { id: 'f3', type: 'box', operation: 'cut', placement: { frame: { axis: 'z', sign: 1, offset: -1 } }, u: 13, v: -1, length: 1, width: 12, height: 12 },
  ];
  const cut = run(steps);
  steps.push(pressPull('f4', topOver(cut, 10), cut, 5));
  steps.push({ id: 'f5', type: 'box', operation: 'join', placement: { frame: { axis: 'z', sign: 1, offset: -2 } }, u: 2, v: 2, length: 16, width: 6, height: 2 });
  return steps;
};

test('three blocks: a Fillet on the pushed middle block\'s edge stays on it when the box is made longer', () => {
  const steps = threeBlocks();
  const mesh = run(steps);
  assert.equal(mesh.bodies.length, 1, 'one body');
  const edge = topFrontEdge(mesh, 10);
  assert.equal(edge.m[2], 15, 'B\'s top-front edge, at the top of the push');
  assert.deepEqual(edge.name, { faces: [['f1:+n'], ['f1:-v']], index: 1, of: 3, axis: 0, full: true }, 'stored against all of the names');
  const fillet = { id: 'f6', type: 'round', body: mesh.bodies[0].id, kind: 'fillet', size: 1, edges: [edgeReferenceOf(edge)] };
  assert.deepEqual(blendSpans(run([...steps, fillet])), [[[7, 0, 14], [13, 1, 15]]], 'B\'s edge');
  // The box 40 long: C's edge runs to x 40 now, A's is clearly the nearest to where B's was; B's is still found by its name.
  assert.deepEqual(blendSpans(run([...threeBlocks({ length: 40 }), fillet])), [[[7, 0, 14], [13, 1, 15]]], 'still B\'s edge');
});

// ---- B: a block joined into the other later ----------------------------------------------------------------------------------
// A box 20 x 10 x 10 (f1) cut through by a slot from x 9 to 11 (f2): A (x 0 to 9, body f1) and B (x 11 to 20, body f1.2). A's top
// pushed up 5 (f3). A box joined under A alone (f4, x 2 to `reach`): A and B stay apart until `reach` passes x 11, when they become
// one body (id f1). A's top-front edge and top carry `f1:+n` / `f1:-v` (this version's names alone); B's are the release's.
const laterJoin = ({ reach = 7 } = {}) => {
  const steps = [
    { id: 'f1', type: 'box', operation: 'new', placement: XY, u: 0, v: 0, length: 20, width: 10, height: 10 },
    { id: 'f2', type: 'box', operation: 'cut', placement: { frame: { axis: 'z', sign: 1, offset: -1 } }, u: 9, v: -1, length: 2, width: 12, height: 12 },
  ];
  const cut = run(steps);
  steps.push(pressPull('f3', topOver(cut, 4), cut, 5));
  steps.push({ id: 'f4', type: 'box', operation: 'join', placement: { frame: { axis: 'z', sign: 1, offset: -2 } }, u: 2, v: 2, length: reach - 2, width: 6, height: 2 });
  return steps;
};

test('a later join: a Fillet on A\'s top-front edge does not move to B\'s when the join reaches B', () => {
  const steps = laterJoin();
  const mesh = run(steps);
  assert.deepEqual(mesh.bodies.map((body) => body.id).sort(), ['f1', 'f1.2'], 'A and B apart');
  const edge = topFrontEdge(mesh, 4);
  assert.equal(edge.body, 'f1');
  assert.deepEqual(edge.name, { faces: [['f1:+n'], ['f1:-v']], full: true });
  const fillet = { id: 'f5', type: 'round', body: 'f1', kind: 'fillet', size: 1, edges: [edgeReferenceOf(edge)] };
  assert.deepEqual(blendSpans(run([...steps, fillet])), [[[0, 0, 14], [9, 1, 15]]], 'A\'s edge');
  const merged = laterJoin({ reach: 15 });
  assert.deepEqual(run(merged).bodies.map((body) => body.id), ['f1'], 'one body now');
  assert.deepEqual(blendSpans(run([...merged, fillet])), [[[0, 0, 14], [9, 1, 15]]], 'still A\'s edge');
});

test('a later join: a sketch on A\'s top is not patched onto B\'s top when the join reaches B', () => {
  const steps = laterJoin();
  const mesh = run(steps);
  const top = topOver(mesh, 4);
  assert.equal(top.center[2], 15);
  assert.deepEqual(top.name, { faces: ['f1:+n'], full: true });
  const sketch = { ...circleSketch(2, [4, 5], { id: 'f5' }), placement: { frame: top.plane, name: storedFaceName(top.name, top.body) } };
  assert.equal(run([...steps, sketch]).faceRefresh, undefined, 'nothing to bring up to date');
  const merged = run([...laterJoin({ reach: 15 }), sketch]);
  assert.equal(merged.faceRefresh?.f5, undefined, 'not moved onto B\'s top (z 10)');
});
