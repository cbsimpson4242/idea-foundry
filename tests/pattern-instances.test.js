// A Bodies pattern draws each copy with its source's display record carried through the copy's rigid transform (kernel.js
// sourceDisplay / instanceDisplay, moved-display.js transformedDisplay) instead of tessellating every copy, and measures each shape's
// bounding box and volume once for its coincidence test (kernel.js coincidenceCheck). The exact bodies are unchanged; the drawn
// records must agree with a tessellation of the copy, and every evaluation (preview, Apply, a cached or a cold replay) must give
// the same model bit for bit.
import assert from 'node:assert/strict';
import { before, test } from 'node:test';
import { readFile } from 'node:fs/promises';
import { isDeepStrictEqual } from 'node:util';
import { getOC, makeBox, makeCompound, measureArea, measureVolume } from 'replicad';
import { createDocumentEvaluator, evaluateDocument, initializeKernel, setPatternInstancing } from '../src/kernel.js';
import { resolveFeatures } from '../src/document.js';
import { createEditor } from '../src/editor.js';
import { patternMaps } from '../src/moved-display.js';
import { patternInstanceId } from '../src/pattern.js';
import { readSTEP } from '../src/imported-brep.js';
import { stepRequest } from '../src/step-export.js';
import { featureFromStl } from '../src/stl-transfer.js';
import { readExactBodies } from '../src/brep-transfer.js';
import { dividedTrayStl } from './asset-fixtures.js';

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
    // (A Move copy is drawn from its source's record too, unless instancing is off.)
    setPatternInstancing(false);
    let fresh;
    try { fresh = run([...features, { id: 'm1', type: 'move', bodies: ['f1'], copy: true, t: [0, 0, 0], r: axisAngleEuler(tilted, degrees), pivot: [5, -3, 0] }]); } finally { setPatternInstancing(true); }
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

// ---- Sources with a kind: `kind: 'solid'` bodies (imported STEP / BRep solids, converted meshes, fasteners) ----------------------
// They are exact solids drawn by the same displayBody path as any other, so their copies are drawn from the source's record too. The
// reference is the same document with every copy tessellated by OCCT (setPatternInstancing(false), what these copies were drawn
// with before): the whole drawn model must agree with it, every string and flag exactly (face and edge names, kinds, sources, face
// references, round marks) and every number to the rounding of the single-precision display mesh.

// The filleted, drilled box of source() written by File > Export STEP and read back by Insert > Import STEP (readSTEP and an import
// step), as an imported body `f1` (an exact solid with `kind: 'solid'` and a `source`).
function importedSource() {
  const features = source().filter((feature) => feature.id !== 'f4');
  const evaluator = createDocumentEvaluator();
  try {
    const resolved = resolveFeatures(features);
    const shown = evaluator.evaluate(resolved, { accepted: true });
    const bytes = evaluator.evaluate(resolved, { export: stepRequest(shown, { title: 'Source' }).request }).step.bytes;
    return { id: 'f1', type: 'import', name: 'Imported', geometry: [readSTEP(bytes).serialized], source: { format: 'STEP', file: 'source.step' } };
  } finally { evaluator.dispose(); }
}
const tessellated = (features) => { setPatternInstancing(false); try { return run(features); } finally { setPatternInstancing(true); } };
const timedRun = (features) => { const evaluator = createDocumentEvaluator(); try { return evaluator.evaluate(resolveFeatures(features), { timing: true }); } finally { evaluator.dispose(); } };

// Every vertex of a face's triangles (world xyz) with its normal, and the face's mesh area.
function faceMesh(mesh, face) {
  const points = [];
  let area = 0;
  for (let t = face.start; t < face.start + face.count; t++) {
    const corners = [0, 1, 2].map((k) => mesh.triangles[t * 3 + k]);
    const p = corners.map((v) => [0, 1, 2].map((axis) => mesh.vertices[v * 3 + axis]));
    for (const [i, v] of corners.entries()) points.push({ p: p[i], n: [0, 1, 2].map((axis) => mesh.normals[v * 3 + axis]) });
    const u = p[1].map((x, i) => x - p[0][i]), w = p[2].map((x, i) => x - p[0][i]);
    area += Math.hypot(u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]) / 2;
  }
  return { points, area };
}
// Model `carried` (copies drawn from their source's record) against `fresh` (every copy tessellated), for the copies `ids`.
function sameDrawing(carried, fresh, ids) {
  // Everything but the merged mesh arrays: bodies (kind, source, name, volume), face records (names, surfaces, planes, centres,
  // cylinders, axes, bounds, round marks, face references), edge and selection-edge records (keys, names, ends, frames), patterns.
  const { vertices: _v, normals: _n, triangles: _t, ...rest } = carried;
  const { vertices: _fv, normals: _fn, triangles: _ft, ...freshRest } = fresh;
  // A converted mesh reports how long its conversion took, which differs between any two runs.
  for (const body of [...rest.bodies, ...freshRest.bodies]) if (body.conversion) body.conversion = { ...body.conversion, elapsedMs: 0 };
  near(rest, freshRest, 1e-5, 'model');
  assert.equal(carried.triangles.length, fresh.triangles.length, 'triangle count');
  assert.equal(carried.vertices.length, fresh.vertices.length, 'vertex count');
  for (const id of ids) {
    const faces = (m) => m.faces.filter((face) => face.body === id);
    const [x, y] = [faces(carried), faces(fresh)];
    assert.ok(x.length > 0, `${id} is drawn`);
    let checked = 0;
    x.forEach((face, i) => {
      const twin = y[i];
      assert.equal(face.count, twin.count, `${id} face ${face.index} triangle count`);
      // OCCT may order a face's triangles differently on the moved copy: the same mesh points and normals, the same mesh area.
      const [a, b] = [faceMesh(carried, face), faceMesh(fresh, twin)];
      assert.ok(Math.abs(a.area - b.area) <= 1e-5 * Math.max(1, b.area), `${id} face ${face.index} mesh area ${a.area} vs ${b.area}`);
      const grid = new Map();
      const cell = (p) => p.map((value) => Math.round(value * 100)).join();
      for (const other of b.points) { const key = cell(other.p); if (!grid.has(key)) grid.set(key, []); grid.get(key).push(other); }
      const close = (other, point) => other.p.every((value, axis) => Math.abs(value - point.p[axis]) <= 1e-4);
      for (const point of a.points) {
        const match = (grid.get(cell(point.p)) ?? []).find((other) => close(other, point)) ?? b.points.find((other) => close(other, point));
        assert.ok(match, `${id} face ${face.index}: mesh point ${point.p} is a point of the tessellated copy`);
        near(point.n, match.n, 1e-5, `${id} face ${face.index} normal`);
        checked++;
      }
    });
    assert.ok(checked > 0);
  }
}
// The exact copies are the same shapes either way (only how they are drawn changes): volume, area and optimal bounding box.
function exactMeasures(features, ids) {
  const evaluator = createDocumentEvaluator();
  const resolved = resolveFeatures(features);
  evaluator.evaluate(resolved, { accepted: true });
  const bodies = readExactBodies(evaluator.exactBodies(resolved).bodies);
  const oc = getOC();
  try {
    return ids.map((id) => {
      const shape = bodies.find((body) => body.id === id).shape;
      const box = new oc.Bnd_Box();
      try {
        oc.BRepBndLib.AddOptimal(shape.wrapped, box, false, false);
        const min = box.CornerMin(), max = box.CornerMax();
        try { return { volume: measureVolume(shape), area: measureArea(shape), box: [min.X(), min.Y(), min.Z(), max.X(), max.Y(), max.Z()] }; } finally { min.delete(); max.delete(); }
      } finally { box.delete(); }
    });
  } finally { bodies.forEach((body) => body.shape?.delete()); evaluator.dispose(); }
}
const copyIds = (mesh) => mesh.patterns.find((p) => p.id === 'p1').instances.filter((item) => !item.seed).map((item) => patternInstanceId('p1', item.key, 'f1'));

test('copies of an imported STEP body are drawn from its record, exactly as tessellating each copy draws them', () => {
  const imported = importedSource();
  for (const pattern of [circular(5), rectangular]) {
    const features = [imported, pattern];
    const carried = timedRun(features);
    const fresh = tessellated(features);
    const ids = copyIds(carried);
    assert.equal(carried.bodies.find((body) => body.id === 'f1').kind, 'solid');
    assert.ok(ids.every((id) => carried.bodies.find((body) => body.id === id).kind === 'solid' && carried.bodies.find((body) => body.id === id).source?.format === 'STEP'));
    // Every copy is drawn from the source's record; the reference tessellates every copy.
    assert.equal(carried.timing.instanced, ids.length, `${pattern.kind}: instanced copies`);
    assert.deepEqual(carried.timing.rebuilt, ['f1'], `${pattern.kind}: only the source is tessellated`);
    delete carried.timing;
    sameDrawing(carried, fresh, ids);
    // And against a Move with Create Copy of the imported body by the same rigid motion, as the exact-solid copies above are.
    if (pattern.kind === 'circular') {
      for (let k = 1; k < 5; k++) {
        const moved = run([imported, { id: 'm1', type: 'move', bodies: ['f1'], copy: true, t: [0, 0, 0], r: axisAngleEuler(tilted, 72 * k), pivot: [5, -3, 0] }]);
        compare(carried, patternInstanceId('p1', String(k), 'f1'), moved, 'm1:copy:f1');
      }
    }
  }
  // The exact copies themselves do not change.
  const features = [imported, circular(5)];
  const ids = copyIds(run(features));
  const exact = exactMeasures(features, ids);
  setPatternInstancing(false);
  try { near(exact, exactMeasures(features, ids), 0, 'exact copies'); } finally { setPatternInstancing(true); }
});

test('a Fillet on an edge picked on a copy of an imported body is the same whether the copy was carried or tessellated', () => {
  const imported = importedSource();
  const copy = patternInstanceId('p1', '1,0', 'f1');
  const carried = run([imported, rectangular]);
  const fresh = tessellated([imported, rectangular]);
  // The edge a pick on the copy gives: a top edge of the copy, read from its carried record (the same in the tessellated one).
  const top = Math.max(...carried.edges.filter((edge) => edge.body === copy).map((edge) => edge.m[2]));
  const picked = carried.edges.filter((edge) => edge.body === copy && Math.abs(edge.a[2] - top) < 1e-6 && Math.abs(edge.b[2] - top) < 1e-6 && edge.curve === 'LINE');
  assert.ok(picked.length >= 4);
  for (const edge of picked) assert.ok(fresh.edges.some((other) => other.key === edge.key && other.name === edge.name), `edge ${edge.key} is in the tessellated record`);
  const round = { id: 'r1', type: 'round', body: copy, kind: 'fillet', size: 1, edges: picked.map(ref) };
  const features = [imported, rectangular, round];
  const rounded = run(features);
  const volume = (m, id) => m.bodies.find((body) => body.id === id).volume;
  assert.ok(volume(rounded, copy) < volume(carried, copy) - 1e-3, 'the copy is filleted');
  const ids = copyIds(rounded).filter((id) => id !== copy);
  sameDrawing(rounded, tessellated(features), ids);
});

test('copies of a converted mesh and of a fastener (solids with a kind) are drawn from their source record too', async () => {
  const { feature } = featureFromStl(await dividedTrayStl(), { name: 'Divided tray' });
  const tray = [{ ...feature, id: 'f1' }, { id: 'f2', type: 'mesh-convert', body: 'f1', tolerance: 1e-6 }];
  const bolt = [{ id: 'f1', type: 'fastener', name: 'Custom M4 bolt', spec: { kind: 'bolt', diameter: 4, pitch: 0.7, length: 12, threadLength: 10, headDiameter: 8, headHeight: 3, minimumEngagement: 3, minimumProtrusion: 1 } }];
  for (const [label, prefix] of [['converted mesh', tray], ['fastener', bolt]]) {
    const features = [...prefix, circular(4)];
    const carried = timedRun(features);
    const ids = copyIds(carried);
    assert.equal(carried.bodies.find((body) => body.id === 'f1').kind, 'solid', label);
    assert.equal(carried.timing.instanced, ids.length, `${label}: instanced copies`);
    delete carried.timing;
    sameDrawing(carried, tessellated(features), ids);
  }
});

test('surface and mesh bodies are still refused by a pattern, and a Mirror of an imported body still tessellates its copy', () => {
  const solid = makeBox([0, 0, 0], [10, 10, 10]), faces = solid.faces, quilt = makeCompound(faces.slice(0, 5).map((face) => face.clone()));
  let serialized;
  try { serialized = quilt.serialize(); } finally { quilt.delete(); faces.forEach((face) => face.delete()); solid.delete(); }
  const surface = { id: 'f1', type: 'import', name: 'Open quilt', geometry: [serialized], source: { format: 'STEP' } };
  assert.equal(run([surface]).bodies[0].kind, 'surface');
  assert.throws(() => run([surface, rectangular]), /exact solid/);
  const triangle = { id: 'f1', type: 'mesh', name: 'Triangle', vertices: [0, 0, 20, 10, 0, 20, 0, 10, 20], triangles: [0, 1, 2], groupAngle: 30 };
  assert.throws(() => run([triangle, rectangular]), /exact solid/);
  // Mirror is not a rigid motion: its copy is tessellated, as for any other solid.
  const mirrored = timedRun([importedSource(), { id: 'f4', type: 'mirror', objectType: 'bodies', objects: ['f1'], plane: { kind: 'plane', ref: { origin: 'YZ' } }, operation: 'new' }]);
  assert.equal(mirrored.bodies.length, 2);
  assert.equal(mirrored.timing.instanced ?? 0, 0);
  assert.equal(mirrored.timing.rebuilt.length, 2);
});

test('an imported body\'s copies: preview, Apply, a cached and a cold replay agree bit for bit, and a Move preview\'s carried record is rebuilt', () => {
  const imported = importedSource();
  // isDeepStrictEqual: on a mismatch assert.deepStrictEqual spends minutes describing two whole models.
  const same = (a, b, label) => assert.ok(isDeepStrictEqual(a, b), label);
  const evaluator = createDocumentEvaluator();
  evaluator.evaluate(resolveFeatures([imported]));
  for (const count of [3, 6]) evaluator.evaluate(resolveFeatures([imported, circular(count)]), { preview: true, session: { id: 's1', before: 'p1' } });
  same(evaluator.evaluate(resolveFeatures([imported, circular(6)]), { accepted: true }), run([imported, circular(6)]), 'Apply is a cold replay');
  // A later step that consumes a copy (Combine joins it into the source), resumed from the pattern's checkpoint.
  // Three overlapping copies 15 mm apart; the first joined into the source.
  const row = { id: 'p1', type: 'pattern', kind: 'rectangular', objectType: 'bodies', objects: ['f1'], directions: [{ reference: { origin: 'Y' }, count: 4, spacing: 15 }] };
  const join = { id: 'c1', type: 'combine', target: 'f1', tools: [patternInstanceId('p1', '1,0', 'f1')], operation: 'join', keep: false };
  const later = [imported, row, join];
  const joined = evaluator.evaluate(resolveFeatures(later), { accepted: true, timing: true });
  assert.deepEqual(joined.bodies.map((body) => body.id), ['f1', patternInstanceId('p1', '2,0', 'f1'), patternInstanceId('p1', '3,0', 'f1')]);
  assert.equal(joined.timing.instanced, 2, 'the consumed copy is never drawn');
  delete joined.timing;
  same(joined, run(later), 'a later step is a cold replay');
  sameDrawing(run(later), tessellated(later), [patternInstanceId('p1', '2,0', 'f1'), patternInstanceId('p1', '3,0', 'f1')]);
  // A Move of the imported source before the pattern, previewed: the Move carries the source's record (provisional, `carried`), and
  // the copies are drawn from it.
  const move = { id: 'm1', type: 'move', bodies: ['f1'], t: [4, -2, 1], r: [10, 0, 25], pivot: [0, 0, 0] };
  const features = [imported, move, circular(6)];
  const preview = evaluator.evaluate(resolveFeatures(features), { preview: true, session: { id: 's2', before: 'm1' }, timing: true });
  assert.equal(preview.timing.instanced, 5);
  // Apply rebuilds every carried record. The copies of that provisional record are tessellated (instanceDisplay), where a cold replay
  // draws them from the tessellated source, as for any exact solid: the two agree to the rounding of the display mesh.
  const after = evaluator.evaluate(resolveFeatures(features), { accepted: true });
  const ids = copyIds(after);
  sameDrawing(after, run(features), ids);
  sameDrawing(after, tessellated(features), ids);
  evaluator.dispose();
});

// Euler angles (move-math.js: R = Rz · Ry · Rx, degrees) of a rotation by `degrees` about the unit `axis`.
function axisAngleEuler(axis, degrees) {
  const a = degrees * Math.PI / 180, c = Math.cos(a), s = Math.sin(a), t = 1 - c, [x, y, z] = axis;
  const m = [[t * x * x + c, t * x * y - s * z, t * x * z + s * y], [t * x * y + s * z, t * y * y + c, t * y * z - s * x], [t * x * z - s * y, t * y * z + s * x, t * z * z + c]];
  const ry = Math.asin(Math.max(-1, Math.min(1, -m[2][0])));
  return [Math.atan2(m[2][1], m[2][2]), ry, Math.atan2(m[1][0], m[0][0])].map((v) => v * 180 / Math.PI);
}
