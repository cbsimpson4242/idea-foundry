// A Bodies pattern draws each copy with its source's display record carried through the copy's rigid transform (kernel.js
// sourceDisplay / instanceDisplay, moved-display.js transformedDisplay) instead of tessellating every copy, and measures each shape's
// bounding box and volume once for its coincidence test (kernel.js coincidenceCheck). The exact bodies are unchanged; the drawn
// records must agree with a tessellation of the copy, and every evaluation (preview, Apply, a cached or a cold replay) must give
// the same model bit for bit.
import assert from 'node:assert/strict';
import { before, test } from 'node:test';
import { readFile } from 'node:fs/promises';
import { createDocumentEvaluator, evaluateDocument, initializeKernel } from '../src/kernel.js';
import { resolveFeatures } from '../src/document.js';
import { createEditor } from '../src/editor.js';
import { patternMaps } from '../src/moved-display.js';
import { patternInstanceId } from '../src/pattern.js';

before(async () => initializeKernel({ wasmBinary: await readFile(new URL(import.meta.resolve('replicad-opencascadejs/wasm'))) }));

const run = (features) => evaluateDocument(resolveFeatures(features));
const box = { id: 'f1', type: 'box', operation: 'new', placement: { origin: 'XY' }, u: 40, v: 0, length: 30, width: 20, height: 25 };
const hole = { id: 'f3', type: 'cylinder', operation: 'cut', placement: { origin: 'XY' }, u: 55, v: 10, diameter: 8, height: 40 };
const other = { id: 'f4', type: 'cylinder', operation: 'new', placement: { origin: 'XY' }, u: -80, v: 0, diameter: 30, height: 12 };
const ref = ({ a, m, b, d }) => ({ a, m, b, d });
// A filleted, drilled box (planes, cylinders, fillets) beside another body.
function source() {
  const vertical = run([box]).edges.filter((edge) => edge.a[2] !== edge.b[2]);
  return [box, { id: 'f2', type: 'round', body: 'f1', kind: 'fillet', size: 3, edges: vertical.map(ref) }, hole, other];
}
const tilted = [0.2, -0.3, 1].map((v, _, a) => v / Math.hypot(...a));
const circular = (count, rest = {}) => ({ id: 'p1', type: 'pattern', kind: 'circular', objectType: 'bodies', objects: ['f1'], axis: { vector: tilted, point: [5, -3, 0] }, count, angle: 360, ...rest });
const rectangular = { id: 'p1', type: 'pattern', kind: 'rectangular', objectType: 'bodies', objects: ['f1'], directions: [{ reference: { origin: 'Y' }, count: 3, spacing: 30 }, { reference: { origin: 'Z' }, count: 2, spacing: 40 }] };

const near = (a, b, tolerance, label) => {
  if (Array.isArray(a)) { assert.equal(a.length, b.length, label); a.forEach((value, i) => near(value, b[i], tolerance, `${label}[${i}]`)); return; }
  if (typeof a === 'number' && Number.isFinite(a)) { assert.ok(Math.abs(a - b) <= tolerance, `${label}: ${a} vs ${b}`); return; }
  if (a && typeof a === 'object') { assert.deepEqual(Object.keys(a).sort(), Object.keys(b).sort(), label); for (const key of Object.keys(a)) near(a[key], b[key], tolerance, `${label}.${key}`); return; }
  assert.equal(a, b, label);
};
const planeOf = (plane) => plane && ('axis' in plane ? plane : { origin: plane.origin, right: plane.right, up: plane.up });
// Edge records by key without the body id (the copy and the reference body have different ids).
const byKey = (list, body) => new Map(list.filter((edge) => edge.body === body).map((edge) => [edge.key.slice(body.length), edge]));

// The drawn record of body `a` in `mesh` against body `b` in `fresh` (tessellated by OCCT).
function compare(mesh, a, fresh, b) {
  const volume = (m, id) => m.bodies.find((body) => body.id === id).volume;
  assert.ok(Math.abs(volume(mesh, a) - volume(fresh, b)) <= 1e-6 * volume(fresh, b), 'volume');
  const faces = (m, id) => m.faces.filter((face) => face.body === id).sort((p, q) => p.index - q.index);
  const [x, y] = [faces(mesh, a), faces(fresh, b)];
  assert.equal(x.length, y.length, 'face count');
  x.forEach((face, i) => {
    const twin = y[i], label = `face ${face.index}`;
    for (const field of ['index', 'surface', 'round', 'normal', 'faceCount', 'moved']) assert.equal(face[field], twin[field], `${label} ${field}`);
    // A flat face's plane is fitted to the display mesh, which is stored in single precision (about 1e-6 at 50 mm from the origin).
    near(planeOf(face.plane), planeOf(twin.plane), 1e-5, `${label} plane`);
    near(face.center, twin.center, 1e-7, `${label} center`);
    near(face.cylinder, twin.cylinder, 1e-7, `${label} cylinder`);
    near(face.axis ?? null, twin.axis ?? null, 1e-7, `${label} axis`);
    near(face.bounds.min, twin.bounds.min, 0.2, `${label} bounds`);
    near(face.bounds.max, twin.bounds.max, 0.2, `${label} bounds`);
  });
  for (const list of ['edges', 'selectionEdges']) {
    const [p, q] = [byKey(mesh[list], a), byKey(fresh[list], b)];
    assert.deepEqual([...p.keys()].sort(), [...q.keys()].sort(), `${list} keys`);
    for (const [key, edge] of p) {
      const twin = q.get(key);
      for (const field of ['a', 'm', 'b', 'd', 'u', 'circle', 'points']) near(edge[field] ?? null, twin[field] ?? null, 1e-7, `${list} ${key} ${field}`);
      for (const field of ['k', 'convex', 'faces', 'curve', 'index', 'n', 'sa', 'line', 'moved', 'roundable']) near(edge[field], twin[field], 1e-9, `${list} ${key} ${field}`);
    }
  }
}

test('every Bodies-pattern copy is drawn from its source record and agrees with an OCCT tessellation of the copy', () => {
  const features = source();
  const mesh = run([...features, circular(5)]);
  assert.equal(mesh.timing, undefined);
  for (let k = 1; k < 5; k++) {
    // The same rigid motion as a Move with Create Copy, whose copy OCCT tessellates: a rotation about the tilted axis through (5, -3, 0).
    const degrees = 72 * k;
    const fresh = run([...features, { id: 'm1', type: 'move', bodies: ['f1'], copy: true, t: [0, 0, 0], r: axisAngleEuler(tilted, degrees), pivot: [5, -3, 0] }]);
    compare(mesh, patternInstanceId('p1', String(k), 'f1'), fresh, 'm1:copy:f1');
  }
});

test('the copies of a rectangular pattern are the source mesh moved by exactly their translation', () => {
  const features = source();
  const mesh = run([...features, rectangular]);
  const range = (id) => { const faces = mesh.faces.filter((face) => face.body === id); const first = Math.min(...faces.map((f) => f.start)); const count = faces.reduce((n, f) => n + f.count, 0); return mesh.triangles.slice(first * 3, (first + count) * 3); };
  const seed = range('f1');
  for (const [key, shift] of [['1,0', [0, 30, 0]], ['2,1', [0, 60, 40]]]) {
    const copy = range(patternInstanceId('p1', key, 'f1'));
    assert.equal(copy.length, seed.length, 'same triangles');
    for (let i = 0; i < seed.length; i++) for (let axis = 0; axis < 3; axis++) {
      const s = mesh.vertices[seed[i] * 3 + axis], c = mesh.vertices[copy[i] * 3 + axis];
      assert.ok(Math.abs(c - (s + shift[axis])) < 1e-4, `vertex ${i} axis ${axis}`);
    }
  }
});

test('instanced copies of a circular pattern have the instance rotation (patternMaps)', () => {
  const features = source();
  const mesh = run([...features, circular(4)]);
  const layout = mesh.patterns.find((p) => p.id === 'p1').instances;
  const vertex = (id) => { const face = mesh.faces.find((f) => f.body === id && f.index === 0); const v = mesh.triangles[face.start * 3]; return [0, 1, 2].map((axis) => mesh.vertices[v * 3 + axis]); };
  for (const instance of layout.filter((item) => !item.seed)) {
    const expected = patternMaps(instance).place(vertex('f1'));
    near(vertex(patternInstanceId('p1', instance.key, 'f1')), expected, 1e-4, `instance ${instance.key}`);
  }
});

test('preview, Apply, a cached and a cold replay of a Bodies pattern give the same model bit for bit', () => {
  const features = source();
  const evaluator = createDocumentEvaluator();
  evaluator.evaluate(resolveFeatures(features));
  for (const count of [3, 12]) evaluator.evaluate(resolveFeatures([...features, circular(count)]), { preview: true, session: { id: 's1', before: 'p1' } });
  const applied = evaluator.evaluate(resolveFeatures([...features, circular(12)]), { accepted: true });
  const cold = run([...features, circular(12)]);
  assert.deepStrictEqual(applied, cold);
  // A later step resumed from the pattern's checkpoint draws the copies the same way.
  const later = [...features, circular(12), { id: 'f9', type: 'box', operation: 'new', placement: { origin: 'XY' }, u: 0, v: 200, length: 5, width: 5, height: 5 }];
  assert.deepStrictEqual(evaluator.evaluate(resolveFeatures(later)), run(later));
  evaluator.dispose();
});

test('a copy a later step consumes is never drawn, and the joined result is exact', () => {
  // Three overlapping copies 15 mm apart, joined into the source.
  const row = { id: 'p1', type: 'pattern', kind: 'rectangular', objectType: 'bodies', objects: ['f1'], directions: [{ reference: { origin: 'Y' }, count: 3, spacing: 15 }] };
  const features = [...source(), row];
  const join = { id: 'c1', type: 'combine', target: 'f1', tools: [patternInstanceId('p1', '1,0', 'f1'), patternInstanceId('p1', '2,0', 'f1')], operation: 'join', keep: false };
  const timed = createDocumentEvaluator();
  const mesh = timed.evaluate(resolveFeatures([...features, join]), { timing: true });
  assert.deepEqual(mesh.bodies.map((body) => body.id), ['f1', 'f4']);
  assert.equal(mesh.timing.instanced ?? 0, 0, 'no record was made for the consumed copies');
  const apart = run(features);
  const one = apart.bodies.find((body) => body.id === 'f1').volume;
  const joined = mesh.bodies.find((body) => body.id === 'f1').volume;
  assert.ok(joined > one * 1.5 && joined < one * 3, 'overlapping copies join into one larger body');
  // Drawn when not consumed: every copy's record comes from the source's.
  const drawn = timed.evaluate(resolveFeatures(features), { timing: true });
  assert.equal(drawn.bodies.length, 4);
  assert.equal(drawn.timing.instanced, 2);
  timed.dispose();
});

test('the coincidence test measures each body once and still refuses a copy that lands on a body', () => {
  // A second box exactly where the first copy of f1 lands.
  const twin = { ...box, id: 'f5', u: box.u, v: box.v + 30 };
  const pattern = { id: 'p1', type: 'pattern', kind: 'rectangular', objectType: 'bodies', objects: ['f1'], directions: [{ reference: { origin: 'Y' }, count: 3, spacing: 30 }] };
  assert.throws(() => run([box, twin, pattern]), /coincident/i);
  // Off by a little: no longer coincident.
  assert.equal(run([box, { ...twin, v: twin.v + 0.5 }, { ...pattern, directions: [{ ...pattern.directions[0], spacing: 40 }] }]).bodies.length, 4);
});

test('typed quantities coalesce: a quantity typed while one builds runs once, and only the last value is shown', async () => {
  const features = source();
  const evaluator = createDocumentEvaluator();
  const asked = [];
  let release = null;
  const editor = createEditor({
    evaluate(resolved, options) {
      const pattern = resolved.find((feature) => feature.type === 'pattern');
      asked.push(pattern?.count ?? null);
      const result = () => evaluator.evaluate(structuredClone(resolved), options);
      // Previews wait until released, so later keystrokes arrive while one builds.
      if (!options?.preview) return Promise.resolve(result());
      return new Promise((resolve, reject) => { release = () => { try { resolve(result()); } catch (error) { reject(error); } }; });
    },
    endSession(id) { evaluator.endSession(id); },
    cancel() {},
  });
  assert.equal((await editor.load({ features })).ok, true);
  asked.length = 0;
  assert.equal(editor.begin({ type: 'pattern', kind: 'circular', objectType: 'bodies', objects: ['f1'], axis: { origin: 'Z' }, count: 2, angle: 360 }), true);
  const id = editor.state.draft.id;
  const make = (count) => ({ id, type: 'pattern', kind: 'circular', objectType: 'bodies', objects: ['f1'], axis: { origin: 'Z' }, count, angle: 360 });
  const first = editor.preview(make(3));
  const second = editor.preview(make(35));
  const third = editor.preview(make(36));
  assert.equal(await second, false, 'a value replaced before it was built is never built');
  release();
  assert.equal(await first, false, 'a superseded build is fenced: its result is never shown');
  await new Promise((resolve) => setImmediate(resolve));
  release();
  assert.equal(await third, true);
  assert.deepEqual(asked, [3, 36]);
  assert.equal(editor.state.previewFeature.count, 36);
  assert.equal(editor.state.previewMesh.bodies.length, 37);
  evaluator.dispose();
});

// Euler angles (move-math.js: R = Rz · Ry · Rx, degrees) of a rotation by `degrees` about the unit `axis`.
function axisAngleEuler(axis, degrees) {
  const a = degrees * Math.PI / 180, c = Math.cos(a), s = Math.sin(a), t = 1 - c, [x, y, z] = axis;
  const m = [[t * x * x + c, t * x * y - s * z, t * x * z + s * y], [t * x * y + s * z, t * y * y + c, t * y * z - s * x], [t * x * z - s * y, t * y * z + s * x, t * z * z + c]];
  const ry = Math.asin(Math.max(-1, Math.min(1, -m[2][0])));
  return [Math.atan2(m[2][1], m[2][2]), ry, Math.atan2(m[1][0], m[0][0])].map((v) => v * 180 / Math.PI);
}
