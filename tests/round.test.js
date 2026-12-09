import assert from 'node:assert/strict';
import { before, test } from 'node:test';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { initializeKernel, evaluateDocument } from '../src/kernel.js';
import { describeFeature, featureEqual, resolveFeatures, validateFeature } from '../src/document.js';
import { edgeKey, edgeMatches, fromSigned, signedSize, validateRound } from '../src/round.js';

before(async () => {
  await initializeKernel({ wasmBinary: await readFile(fileURLToPath(import.meta.resolve('replicad-opencascadejs/wasm'))) });
});

const box = { id: 'f1', type: 'box', operation: 'new', placement: { origin: 'XY' }, u: 0, v: 0, length: 10, width: 10, height: 10 };
const cylinder = { id: 'f1', type: 'cylinder', operation: 'new', placement: { origin: 'XY' }, u: 0, v: 0, diameter: 10, height: 10 };
const run = (features) => evaluateDocument(resolveFeatures(features));
const reference = ({ a, m, b, d }) => ({ a, m, b, d });
const near = (actual, expected, tolerance = 1e-6) => assert.ok(Math.abs(actual - expected) <= tolerance * Math.max(1, Math.abs(expected)), `${actual} vs ${expected}`);
// The vertical edge of the box at x = 0, y = 0.
const cornerEdge = (mesh) => mesh.edges.find((edge) => edge.m[0] === 0 && edge.m[1] === 0 && edge.a[2] !== edge.b[2]);
const round = (mesh, kind, size, picks = [cornerEdge(mesh)], id = 'f2') => ({ id, type: 'round', body: 'f1', edges: picks.map(reference), kind, size });

test('a box exposes its twelve edges, each with a handle direction pointing into the material', () => {
  const mesh = run([box]);
  assert.equal(mesh.edges.length, 12);
  for (const edge of mesh.edges) {
    assert.equal(edge.body, 'f1');
    near(Math.hypot(...edge.d), 1);
    // From the edge toward the box centre is "inward".
    const towardCentre = edge.m.map((value) => 5 - value);
    assert.ok(edge.d.reduce((sum, value, axis) => sum + value * towardCentre[axis], 0) > 0, `edge ${edge.key} points outward`);
    assert.equal(edge.points.length, 6);
  }
  assert.equal(new Set(mesh.edges.map(({ key }) => key)).size, 12);
});

test('a cylinder exposes only its two circular rims; the seam is not roundable', () => {
  const mesh = run([cylinder]);
  assert.equal(mesh.edges.length, 2);
  assert.ok(mesh.edges.every((edge) => edge.points.length === 3 * 49));
});

test('a fillet removes the exact volume and records the cylindrical face it made', () => {
  const base = run([box]);
  const mesh = run([box, round(base, 'fillet', 2)]);
  near(mesh.volume, 1000 - (1 - Math.PI / 4) * 4 * 10, 1e-9);
  const made = mesh.faces.filter((face) => face.round === 'f2');
  assert.equal(made.length, 1);
  assert.equal(made[0].plane, null);
  assert.equal(mesh.faces.filter((face) => face.round && face.round !== 'f2').length, 0);
});

test('a chamfer removes the exact volume and its flat face belongs to the round', () => {
  const base = run([box]);
  const mesh = run([box, round(base, 'chamfer', 2)]);
  near(mesh.volume, 1000 - 0.5 * 4 * 10, 1e-9);
  const made = mesh.faces.filter((face) => face.round === 'f2');
  assert.equal(made.length, 1);
  assert.ok(made[0].plane);
});

test('several edges round together and each is credited to the same feature', () => {
  const base = run([box]);
  const vertical = base.edges.filter((edge) => edge.a[2] !== edge.b[2]);
  assert.equal(vertical.length, 4);
  const mesh = run([box, round(base, 'fillet', 1, vertical)]);
  near(mesh.volume, 1000 - 4 * (1 - Math.PI / 4) * 10, 1e-9);
  assert.equal(mesh.faces.filter((face) => face.round === 'f2').length, 4);
});

test('a cylinder rim can be filleted and the new rim edges are not offered again as tangent edges', () => {
  const base = run([cylinder]);
  const rim = base.edges.find((edge) => edge.m[2] === 10);
  const mesh = run([cylinder, round(base, 'fillet', 1, [rim])]);
  assert.ok(mesh.volume < Math.PI * 25 * 10);
  assert.equal(mesh.faces.filter((face) => face.round === 'f2').length, 1);
  // The blend is tangent to the top and to the wall, so both of its edges are not roundable
  // again; only the untouched bottom rim remains.
  assert.equal(mesh.edges.length, 1);
  assert.equal(mesh.edges[0].m[2], 0);
});

test('a size too large for the edge is refused with a message that names the size', () => {
  const base = run([box]);
  assert.throws(() => run([box, round(base, 'fillet', 40)]), /OCCT round failed: The radius is too large/);
  assert.throws(() => run([box, round(base, 'chamfer', 40)]), /OCCT round failed: The distance is too large/);
});

test('an edge that no longer exists refuses the whole document', () => {
  const base = run([box]);
  const feature = round(base, 'fillet', 1);
  assert.throws(() => run([{ ...box, height: 20 }, feature]), /edge this rounding sits on no longer exists/);
});

test('a later Move carries the rounded face marks with its body', () => {
  const base = run([box]);
  const move = { id: 'f3', type: 'move', bodies: ['f1'], t: [5, 6, 7], r: [0, 0, 90], pivot: [0, 0, 0] };
  const mesh = run([box, round(base, 'fillet', 2), move]);
  assert.equal(mesh.faces.filter((face) => face.round === 'f2').length, 1);
  near(mesh.volume, 1000 - (1 - Math.PI / 4) * 4 * 10, 1e-9);
});

test('rounding one body leaves the other bodies alone and edges of both are offered', () => {
  const second = { ...box, id: 'f2', u: 30 };
  const base = run([box, second]);
  assert.equal(base.edges.length, 24);
  const mesh = run([box, second, round(base, 'chamfer', 1, [cornerEdge(base)], 'f3')]);
  near(mesh.volume, 2000 - 0.5 * 10, 1e-9);
  assert.equal(mesh.bodies.length, 2);
});

test('an edge made by a Cut can be rounded too', () => {
  const notch = { id: 'f2', type: 'box', operation: 'cut', placement: { origin: 'XY' }, u: 4, v: -1, length: 2, width: 12, height: 20 };
  const base = run([box, notch]);
  const inner = base.edges.find((edge) => edge.m[0] === 4 && edge.m[1] === 0 && edge.a[2] !== edge.b[2]);
  assert.ok(inner, 'the notch has a vertical edge at x = 4');
  const mesh = run([box, notch, round(base, 'fillet', 0.5, [inner], 'f3')]);
  assert.ok(mesh.volume < base.volume);
  assert.equal(mesh.faces.filter((face) => face.round === 'f3').length, 1);
});

test('document helpers validate, describe and compare rounds', () => {
  const base = run([box]);
  const feature = round(base, 'chamfer', 1.5);
  validateFeature(feature);
  assert.equal(describeFeature(feature), 'Chamfer · 1.5 mm · 1 edge');
  assert.equal(describeFeature({ ...feature, kind: 'fillet', edges: [feature.edges[0], feature.edges[0]] }), 'Fillet · 1.5 mm · 2 edges');
  assert.ok(featureEqual(feature, structuredClone(feature)));
  assert.ok(!featureEqual(feature, { ...feature, size: 2 }));
  assert.ok(!featureEqual(feature, { ...feature, kind: 'fillet' }));
  assert.throws(() => validateRound({ ...feature, size: 0 }), /at least/);
  assert.throws(() => validateRound({ ...feature, edges: [] }), /at least one edge/);
  assert.throws(() => validateRound({ ...feature, kind: 'bevel' }), /fillet or chamfer/);
  assert.throws(() => validateRound({ ...feature, edges: [{ a: [0, 0], m: [0, 0, 0], b: [0, 0, 0] }] }), /not valid/);
  assert.throws(() => validateRound({ ...feature, body: '' }), /needs a body/);
});

test('edge identity ignores direction and tiny noise; the sign of a drag chooses fillet or chamfer', () => {
  const a = [0, 0, 0];
  const b = [0, 0, 10];
  const m = [0, 0, 5];
  assert.equal(edgeKey('f1', a, m, b), edgeKey('f1', b, m, a));
  assert.notEqual(edgeKey('f1', a, m, b), edgeKey('f2', a, m, b));
  assert.ok(edgeMatches({ a, m, b }, { a: b, m: m.map((v) => v + 1e-6), b: a }));
  assert.ok(!edgeMatches({ a, m, b }, { a, m: [0, 0, 6], b }));
  assert.deepEqual(fromSigned(2.5), { kind: 'fillet', size: 2.5 });
  assert.deepEqual(fromSigned(-2.5), { kind: 'chamfer', size: 2.5 });
  assert.equal(signedSize({ kind: 'chamfer', size: 3 }), -3);
  assert.equal(signedSize({ kind: 'fillet', size: 3 }), 3);
});
