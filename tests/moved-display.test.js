// A Move carries its bodies' display records (moved-display.js) instead of re-tessellating them. The carried records must agree
// with a fresh rebuild of the moved body: the same faces and planes, the same edge keys, ends, frames and reference data. Only a
// preview carries them; every other evaluation (Apply, Undo, open) gives exactly what a fresh replay gives.
import assert from 'node:assert/strict';
import { before, test } from 'node:test';
import { readFile } from 'node:fs/promises';
import { createDocumentEvaluator, evaluateDocument, initializeKernel } from '../src/kernel.js';
import { resolveFeatures } from '../src/document.js';

before(async () => initializeKernel({ wasmBinary: await readFile(new URL(import.meta.resolve('replicad-opencascadejs/wasm'))) }));

const box = { id: 'f1', type: 'box', operation: 'new', placement: { origin: 'XY' }, u: 0, v: 0, length: 30, width: 20, height: 25 };
const hole = { id: 'f3', type: 'cylinder', operation: 'cut', placement: { origin: 'XY' }, u: 15, v: 10, diameter: 8, height: 40 };
const other = { id: 'f4', type: 'cylinder', operation: 'new', placement: { origin: 'XY' }, u: 80, v: 0, diameter: 10, height: 12 };
const ref = ({ a, m, b, d }) => ({ a, m, b, d });
const plain = () => evaluateDocument(resolveFeatures([box]));
const baseFeatures = () => {
  const vertical = plain().edges.filter((edge) => edge.a[2] !== edge.b[2]);
  return [box, { id: 'f2', type: 'round', body: 'f1', kind: 'fillet', size: 3, edges: vertical.map(ref) }, hole, other];
};
const move = (rest) => ({ id: 'm1', type: 'move', bodies: ['f1'], t: [12.5, -7, 3], r: [30, -45, 60], pivot: [15, 10, 12.5], ...rest });

const near = (a, b, tolerance, label) => {
  if (Array.isArray(a)) { assert.equal(a.length, b.length, label); a.forEach((value, i) => near(value, b[i], tolerance, `${label}[${i}]`)); return; }
  if (typeof a === 'number' && Number.isFinite(a)) { assert.ok(Math.abs(a - b) <= tolerance, `${label}: ${a} vs ${b}`); return; }
  if (a && typeof a === 'object') { assert.deepEqual(Object.keys(a).sort(), Object.keys(b).sort(), label); for (const key of Object.keys(a)) near(a[key], b[key], tolerance, `${label}.${key}`); return; }
  assert.equal(a, b, label);
};
const planeOf = (plane) => plane && ('axis' in plane ? plane : { origin: plane.origin, right: plane.right, up: plane.up });
const byKey = (list, body) => new Map(list.filter((edge) => edge.body === body).map((edge) => [edge.key, edge]));

function compare(carried, fresh, body) {
  assert.ok(Math.abs(carried.volume - fresh.volume) <= 1e-6 * fresh.volume, 'volume');
  const faces = (mesh) => mesh.faces.filter((face) => face.body === body).sort((p, q) => p.index - q.index);
  const [a, b] = [faces(carried), faces(fresh)];
  assert.equal(a.length, b.length, 'face count');
  a.forEach((face, i) => {
    const other = b[i];
    const label = `face ${face.index}`;
    assert.equal(face.index, other.index, label);
    assert.equal(face.surface, other.surface, label);
    assert.equal(face.round, other.round, label);
    assert.equal(face.normal, other.normal, `${label} normal`);
    near(planeOf(face.plane), planeOf(other.plane), 1e-6, `${label} plane`);
    near(face.center, other.center, 1e-7, `${label} center`);
    near(face.cylinder, other.cylinder, 1e-7, `${label} cylinder`);
    near(face.axis ?? null, other.axis ?? null, 1e-7, `${label} axis`);
    near(face.bounds.min, other.bounds.min, 0.2, `${label} bounds`);
    near(face.bounds.max, other.bounds.max, 0.2, `${label} bounds`);
    assert.equal(face.moved, other.moved, label);
  });
  for (const list of ['edges', 'selectionEdges']) {
    const [x, y] = [byKey(carried[list], body), byKey(fresh[list], body)];
    assert.deepEqual([...x.keys()].sort(), [...y.keys()].sort(), `${list} keys`);
    for (const [key, edge] of x) {
      const other = y.get(key);
      for (const field of ['a', 'm', 'b', 'd', 'u', 'circle']) near(edge[field] ?? null, other[field] ?? null, 1e-7, `${list} ${key} ${field}`);
      near(edge.points, other.points, 1e-7, `${list} ${key} points`);
      for (const field of ['k', 'convex', 'faces', 'curve', 'index', 'n', 'sa', 'line', 'moved', 'roundable', 'body']) near(edge[field], other[field], 1e-9, `${list} ${key} ${field}`);
    }
  }
}

for (const [name, rest] of [['translate', { r: [0, 0, 0] }], ['rotate and translate', {}], ['quarter turn about Z', { t: [0, 0, 0], r: [0, 0, 90] }]]) {
  test(`Move carries the display records of its body: ${name}`, () => {
    const features = baseFeatures();
    const evaluator = createDocumentEvaluator();
    evaluator.evaluate(resolveFeatures(features)); // the unmoved bodies are meshed and cached
    const carried = evaluator.evaluate(resolveFeatures([...features, move(rest)]), { preview: true });
    const fresh = evaluateDocument(resolveFeatures([...features, move(rest)]));
    compare(carried, fresh, 'f1');
  });
}

test('Move with Create Copy carries the display records onto the copy, under its own id', () => {
  const features = baseFeatures();
  const evaluator = createDocumentEvaluator();
  evaluator.evaluate(resolveFeatures(features));
  const carried = evaluator.evaluate(resolveFeatures([...features, move({ copy: true })]), { preview: true });
  const fresh = evaluateDocument(resolveFeatures([...features, move({ copy: true })]));
  assert.deepEqual(carried.bodies.map((body) => body.id), fresh.bodies.map((body) => body.id));
  const copy = carried.bodies.at(-1).id;
  assert.notEqual(copy, 'f1');
  compare(carried, fresh, copy);
  compare(carried, fresh, 'f1');
});

test('a repeated Move preview does not re-tessellate the moved body', () => {
  const features = baseFeatures();
  const evaluator = createDocumentEvaluator();
  const first = evaluator.evaluate(resolveFeatures(features));
  const bodyTriangles = (mesh, id) => mesh.faces.filter((face) => face.body === id).reduce((sum, face) => sum + face.count, 0);
  for (const x of [5, 10, 15]) {
    const moved = evaluator.evaluate(resolveFeatures([...features, move({ t: [x, 0, 0], r: [0, 0, 0] })]), { preview: true });
    // The carried tessellation is the cached one, triangle for triangle, shifted by exactly the move.
    assert.equal(bodyTriangles(moved, 'f1'), bodyTriangles(first, 'f1'));
    const face = first.faces.find((item) => item.body === 'f1');
    const same = moved.faces.find((item) => item.body === 'f1' && item.index === face.index);
    const at = (mesh, f) => mesh.triangles[f.start * 3];
    near([...moved.vertices.slice(at(moved, same) * 3, at(moved, same) * 3 + 3)], [...first.vertices.slice(at(first, face) * 3, at(first, face) * 3 + 3)].map((value, axis) => value + (axis === 0 ? x : 0)), 1e-3, 'vertex');
  }
});

test('only a preview carries display records: the exact evaluation after it is bit for bit a fresh replay', () => {
  const features = baseFeatures();
  const document = resolveFeatures([...features, move({})]);
  const evaluator = createDocumentEvaluator();
  evaluator.evaluate(resolveFeatures(features));
  evaluator.evaluate(document, { preview: true });
  const exact = evaluator.evaluate(document);
  assert.deepStrictEqual(exact, evaluateDocument(resolveFeatures([...features, move({})])));
  // A plain evaluation never carries one, even straight after a cached prefix.
  const plain = createDocumentEvaluator();
  plain.evaluate(resolveFeatures(features));
  assert.deepStrictEqual(plain.evaluate(document), evaluateDocument(resolveFeatures([...features, move({})])));
});
