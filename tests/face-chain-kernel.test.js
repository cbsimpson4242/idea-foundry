import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { createDocumentEvaluator, initializeKernel } from '../src/kernel.js';
import { resolveFeatures } from '../src/document.js';
import { faceKey } from '../src/face-selection.js';
import { faceChainKeys } from '../src/face-chain.js';

// The face double-click chain as the page asks for it: an inspect request about the displayed document, answered with face indices
// of one body, which the page maps back to the keys of its mesh face records.
before(async () => initializeKernel({ wasmBinary: await readFile(fileURLToPath(import.meta.resolve('replicad-opencascadejs/wasm'))) }));
const sessions = [];
after(() => sessions.forEach((session) => session.dispose()));

const box = (id, rest = {}) => ({ id, type: 'box', operation: 'new', placement: { origin: 'XY' }, u: 0, v: 0, length: 30, width: 20, height: 25, ...rest });
const cylinder = (id, rest = {}) => ({ id, type: 'cylinder', operation: 'new', placement: { origin: 'XY' }, u: 0, v: 0, diameter: 10, height: 10, ...rest });
const ref = ({ a, m, b, d }) => ({ a, m, b, d });
const vertical = (edge) => Math.abs(edge.a[0] - edge.b[0]) < 1e-6 && Math.abs(edge.a[1] - edge.b[1]) < 1e-6;
// A Fillet of `size` on the edges of body `id` that `which` picks, from the plain body's edge records.
const fillet = (features, id, which, size = 3, roundId = 'r') => {
  const plain = createDocumentEvaluator();
  try {
    const edges = plain.evaluate(resolveFeatures(features)).edges.filter((edge) => edge.body === id && which(edge));
    return { id: roundId, type: 'round', body: id, kind: 'fillet', size, edges: edges.map(ref) };
  } finally { plain.dispose(); }
};
function scene(features, session = createDocumentEvaluator()) {
  sessions.push(session);
  const resolved = resolveFeatures(features);
  const mesh = session.evaluate(resolved);
  // The request exactly as canvas-selection.js sends it (through structured clone).
  const ask = (face) => session.inspect(resolved, JSON.parse(JSON.stringify({ op: 'face-chain', face: { body: face.body, index: face.index, center: face.center } })));
  return { session, resolved, mesh, ask, keys: (face) => faceChainKeys(mesh.faces, face.body, ask(face).faces) };
}
const sideOf = (mesh, body, normal) => {
  const found = mesh.faces.find((face) => face.body === body && face.normal === normal);
  assert.ok(found, `${body} has a ${normal} face`);
  return found;
};
const describe = (mesh, keys) => keys.map((key) => mesh.faces.find((face) => faceKey(face) === key)).map((face) => face.normal ?? face.surface).toSorted();

test('a box with filleted vertical edges: a side or a fillet gives the band of four sides and four fillets, the top only itself', () => {
  const s = scene([box('f1'), fillet([box('f1')], 'f1', vertical)]);
  assert.equal(s.mesh.faces.filter((face) => face.body === 'f1').length, 10, 'six flat faces and four fillets');
  const front = sideOf(s.mesh, 'f1', '-y');
  const band = s.keys(front);
  assert.equal(band.length, 8);
  assert.equal(band[0], faceKey(front), 'the double-clicked face first, keyed as a click keys it');
  assert.deepEqual(describe(s.mesh, band), ['+x', '+y', '-x', '-y', 'CYLINDRE', 'CYLINDRE', 'CYLINDRE', 'CYLINDRE']);
  const round = s.mesh.faces.find((face) => face.body === 'f1' && face.surface === 'CYLINDRE');
  assert.deepEqual(s.keys(round).toSorted(), band.toSorted(), 'the same band from a fillet');
  for (const normal of ['+z', '-z']) {
    const cap = sideOf(s.mesh, 'f1', normal);
    assert.deepEqual(s.keys(cap), [faceKey(cap)], `${normal} meets every face round it at a sharp edge`);
  }
});

test('the chain runs on transitively: a box with every edge filleted is one chain of 26 faces', () => {
  const s = scene([box('f1'), fillet([box('f1')], 'f1', () => true, 2)]);
  const all = s.mesh.faces.filter((face) => face.body === 'f1');
  assert.equal(all.length, 26, 'six flat faces, twelve edge fillets and eight corner patches');
  for (const face of [sideOf(s.mesh, 'f1', '+z'), all.find((face) => face.surface === 'SPHERE') ?? all.at(-1)]) {
    assert.deepEqual(s.keys(face).toSorted(), [...new Set(all.map(faceKey))].toSorted());
  }
});

test('a plain box, a cylinder and its seam: nothing chains across sharp edges or along a seam', () => {
  const s = scene([box('f1'), cylinder('c', { u: 60 })]);
  for (const face of s.mesh.faces) assert.deepEqual(s.keys(face), [faceKey(face)], `${face.body} ${face.normal ?? face.surface}`);
});

test('the chain never leaves its body, and follows a moved body', () => {
  const features = [box('f1'), box('f2', { u: 40 }), fillet([box('f1'), box('f2', { u: 40 })], 'f1', vertical, 3, 'r1'),
    { id: 'm', type: 'move', bodies: ['f1'], t: [0, 0, 12], r: [0, 0, 30], pivot: [0, 0, 0] }];
  const s = scene(features);
  const moved = s.mesh.faces.find((face) => face.body === 'f1' && face.surface === 'CYLINDRE');
  assert.ok(moved.moved, 'the filleted body was moved');
  const band = s.keys(moved);
  assert.equal(band.length, 8);
  assert.ok(band.every((key) => key.startsWith('f1|')));
  const neighbour = s.mesh.faces.find((face) => face.body === 'f2' && face.normal === '-x');
  assert.deepEqual(s.keys(neighbour), [faceKey(neighbour)], 'the plain box beside it chains nothing');
});

test('a cold worker replays the document and gives the same chain; a face that does not match is refused as stale', () => {
  const features = [box('f1'), fillet([box('f1')], 'f1', vertical)];
  const warm = scene(features);
  const front = sideOf(warm.mesh, 'f1', '-y');
  const cold = createDocumentEvaluator();
  sessions.push(cold);
  const replayed = cold.inspect(warm.resolved, { op: 'face-chain', face: { body: 'f1', index: front.index, center: front.center } });
  assert.deepEqual(replayed, warm.ask(front));
  assert.deepEqual(warm.session.evaluate(warm.resolved), warm.mesh, 'asking leaves the cached evaluation as it was');
  const stale = (pattern) => (error) => error.stale === true && pattern.test(error.message);
  assert.throws(() => warm.ask({ ...front, center: front.center.map((value) => value + 1) }), stale(/face no longer exists/));
  assert.throws(() => warm.ask({ ...front, index: 99 }), stale(/face no longer exists/));
  assert.throws(() => warm.ask({ ...front, index: null }), stale(/cannot be verified/));
  assert.throws(() => warm.ask({ ...front, body: 'gone' }), stale(/no longer exists/));
});
