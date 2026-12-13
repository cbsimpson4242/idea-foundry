// Rigid motions as OpenCascade locations (located-shape.js; docs/INSTANCES.md, C1): a moved body, a Move's copy, a Bodies pattern's
// copy and an import's placement share their source's geometry under a location instead of copying it. These tests hold the located
// shapes to the deep copies they replace (setLocatedMotions(false)): the same bodies, volumes, faces, face order and face names, the
// same results of later steps, a binary B-rep round trip that keeps them; distinct hashes; and a Move copy drawn from its source's
// record agreeing with a tessellation of the copy, the same in every evaluation.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { readFile } from 'node:fs/promises';
import { getOC, makeBox, makeCylinder, measureVolume } from 'replicad';
import { readExactBodies, writeExactBodies } from '../src/brep-transfer.js';
import { createDocumentEvaluator, evaluateDocument, initializeKernel, setPatternInstancing } from '../src/kernel.js';
import { resolveFeatures } from '../src/document.js';
import { motionTrsf, moveMotion, movedShape, patternMotion, setLocatedMotions } from '../src/located-shape.js';

before(async () => initializeKernel({ wasmBinary: await readFile(new URL(import.meta.resolve('replicad-opencascadejs/wasm'))) }));
after(() => { setLocatedMotions(true); setPatternInstancing(true); });

const run = (features) => evaluateDocument(resolveFeatures(features));
const box = { id: 'f1', type: 'box', operation: 'new', placement: { origin: 'XY' }, u: 40, v: 0, length: 30, width: 20, height: 25 };
const hole = { id: 'f3', type: 'cylinder', operation: 'cut', placement: { origin: 'XY' }, u: 55, v: 10, diameter: 8, height: 40 };
const other = { id: 'f4', type: 'cylinder', operation: 'new', placement: { origin: 'XY' }, u: -80, v: 0, diameter: 30, height: 12 };
const ref = ({ a, m, b, d }) => ({ a, m, b, d });
function source() {
  const vertical = run([box]).edges.filter((edge) => edge.a[2] !== edge.b[2]);
  return [box, { id: 'f2', type: 'round', body: 'f1', kind: 'fillet', size: 3, edges: vertical.map(ref) }, hole, other];
}
const move = (id, bodies, rest) => ({ id, type: 'move', bodies, t: [0, 0, 0], r: [0, 0, 0], pivot: [0, 0, 0], ...rest });
// A cut through a band of a body: x from `u` to u + 6, y from `v` across 120 mm, z from 0 up.
const slot = (id, u, v) => ({ id, type: 'box', operation: 'cut', placement: { origin: 'XY' }, u, v, length: 6, width: 120, height: 200 });

const near = (a, b, tolerance, label) => {
  if (Array.isArray(a)) { assert.equal(a.length, b.length, label); a.forEach((value, i) => near(value, b[i], tolerance, `${label}[${i}]`)); return; }
  if (typeof a === 'number' && Number.isFinite(a)) { assert.ok(Math.abs(a - b) <= tolerance * Math.max(1, Math.abs(b)), `${label}: ${a} vs ${b}`); return; }
  if (a && typeof a === 'object') { for (const key of Object.keys(a)) near(a[key], b[key], tolerance, `${label}.${key}`); return; }
  assert.equal(a, b, label);
};

// What the model means, compared between the located and the deep-copy evaluation: bodies, volumes, every face (index, surface,
// names, exact centre) and the edge count of each body.
function sameModel(located, copied, label) {
  assert.deepEqual(located.bodies.map((body) => body.id), copied.bodies.map((body) => body.id), `${label}: bodies`);
  located.bodies.forEach((body, i) => near(body.volume, copied.bodies[i].volume, 1e-9, `${label}: volume of ${body.id}`));
  const faces = (mesh) => [...mesh.faces].sort((p, q) => p.body.localeCompare(q.body) || p.index - q.index);
  const [x, y] = [faces(located), faces(copied)];
  assert.equal(x.length, y.length, `${label}: face count`);
  x.forEach((face, i) => {
    const twin = y[i], at = `${label}: ${face.body} face ${face.index}`;
    assert.equal(face.body, twin.body, at);
    assert.equal(face.index, twin.index, at);
    assert.equal(face.surface, twin.surface, `${at} surface`);
    for (const field of ['name', 'priorName', 'mainName']) assert.deepEqual(face[field], twin[field], `${at} ${field}`);
    near(face.center, twin.center, 1e-7, `${at} center`);
  });
  const edgeCount = (mesh) => Object.fromEntries(mesh.bodies.map((body) => [body.id, mesh.edges.filter((edge) => edge.body === body.id).length]));
  assert.deepEqual(edgeCount(located), edgeCount(copied), `${label}: edges`);
}
function bothWays(features) {
  setLocatedMotions(true);
  const located = run(features);
  setLocatedMotions(false);
  try { return { located, copied: run(features) }; } finally { setLocatedMotions(true); }
}

const tilted = [0.2, -0.3, 1].map((v, _, a) => v / Math.hypot(...a));
const documents = () => {
  const base = source();
  const serialized = (() => { const part = makeBox([0, 0, 0], [12, 8, 6]); const cut = part.cut(makeCylinder(2, 10, [6, 4, -2])); try { return cut.serialize(); } finally { cut.delete(); } })();
  return {
    'a moved body, then a cut through it': [...base, move('m1', ['f1'], { r: [15, -20, 30], t: [5, 7, -3], pivot: [55, 10, 12] }), slot('f9', 42, -30)],
    'a Move copy, then a cut through the copy': [...base, move('m1', ['f1'], { copy: true, r: [0, 0, 40], t: [0, 60, 0], pivot: [55, 10, 0] }), slot('f9', 39, 30)],
    'a circular Bodies pattern, then a cut through one copy': [...base, { id: 'p1', type: 'pattern', kind: 'circular', objectType: 'bodies', objects: ['f1'], axis: { vector: tilted, point: [5, -3, 0] }, count: 4, angle: 360 }, slot('f9', -56, -80)],
    'a body translated by a Move, then cut': [...base, move('m1', ['f1'], { t: [5, 7.5, -3] }), slot('f9', 42, -30)],
    'a translated Move copy, translated again, then cut': [...base, move('m1', ['f1'], { copy: true, t: [0, 60, 0] }), move('m2', ['m1:copy:f1'], { t: [3.25, 0, 0] }), slot('f9', 44, 0)],
    'a rectangular Bodies pattern, then a cut through the copies': [...base, { id: 'p1', type: 'pattern', kind: 'rectangular', objectType: 'bodies', objects: ['f1'], directions: [{ reference: { origin: 'Y' }, count: 3, spacing: 30 }] }, slot('f9', 44, -10)],
    'an import placed by a translation, moved again, then cut': [...base, { id: 'f5', type: 'import', name: 'Plate', geometry: [serialized], source: { format: 'STEP' }, transform: { t: [0, -60, 0], r: [0, 0, 0], pivot: [0, 0, 0] } },
      move('m2', ['f5'], { t: [-2, 0, 20] }), slot('f9', -3, -120)],
    'an import placed by a transform, moved again, then cut': [...base, { id: 'f5', type: 'import', name: 'Plate', geometry: [serialized], source: { format: 'STEP' }, transform: { t: [0, -60, 0], r: [0, 0, 30], pivot: [0, 0, 0] } },
      move('m2', ['f5'], { r: [90, 0, 0], t: [0, 0, 20], pivot: [0, -60, 0] }), slot('f9', -3, -120)],
  };
};

test('located shapes and deep copies give the same model, the same names and the same results of later steps', () => {
  for (const [label, features] of Object.entries(documents())) {
    const { located, copied } = bothWays(features);
    sameModel(located, copied, label);
  }
});

test('a translated copy shares its source geometry but is a different shape (hash and IsSame); a rotated one is still a deep copy', () => {
  const solid = makeBox([0, 0, 0], [10, 20, 30]);
  const drilled = solid.cut(makeCylinder(3, 40, [5, 10, -5]));
  solid.delete();
  const steps = moveMotion({ t: [4, -5.25, 6.1], r: [0, 0, 0], pivot: [1, 2, 3] });
  const copy = movedShape(drilled, steps);
  setLocatedMotions(false);
  const deep = movedShape(drilled, steps);
  setLocatedMotions(true);
  const turned = movedShape(drilled, moveMotion({ t: [4, 5, 6], r: [10, 20, 30], pivot: [1, 2, 3] }));
  try {
    assert.notEqual(copy.hashCode, drilled.hashCode, 'the hash includes the location');
    assert.equal(copy.wrapped.IsSame(drilled.wrapped), false);
    assert.equal(copy.wrapped.IsPartner(drilled.wrapped), true, 'the same geometry');
    assert.equal(deep.wrapped.IsPartner(drilled.wrapped), false, 'a deep copy has its own geometry');
    assert.equal(turned.wrapped.IsPartner(drilled.wrapped), false, 'a rotation still copies');
    assert.equal(turned.wrapped.Location().IsIdentity(), true);
    assert.equal(copy.wrapped.Location().IsIdentity(), false);
    assert.equal(copy.faces.length, deep.faces.length);
    near(measureVolume(copy), measureVolume(deep), 1e-12, 'volume');
    near(copy.boundingBox.bounds, deep.boundingBox.bounds, 1e-12, 'bounds');
    copy.faces.forEach((face, i) => near(face.center.toTuple(), deep.faces[i].center.toTuple(), 1e-12, `face ${i} centre (face order kept)`));
    // A second translation sums into the one location; it never chains.
    const again = movedShape(copy, patternMotion({ rotation: { degrees: 0, point: [0, 0, 0], axis: [0, 0, 1] }, translation: [1, 0, 0] }));
    const location = again.wrapped.Location();
    assert.equal(location.FirstPower(), 1);
    assert.equal(location.NextLocation().IsIdentity(), true, 'one datum');
    assert.deepEqual(translationOf(location.Transformation()), [5, -5.25, 6.1]);
    again.delete();
    // Booleans agree.
    const tool = makeBox([0, 0, 0], [30, 30, 12]);
    const [a, b] = [copy.cut(tool), deep.cut(tool)];
    near(measureVolume(a), measureVolume(b), 1e-9, 'Boolean volume');
    assert.equal(a.faces.length, b.faces.length, 'Boolean faces');
    a.delete(); b.delete(); tool.delete();
    // A zero motion is a new handle on the same shape.
    const same = movedShape(drilled, []);
    assert.equal(same.wrapped.IsSame(drilled.wrapped), true);
    same.delete();
  } finally { copy.delete(); deep.delete(); turned.delete(); drilled.delete(); }
});

// Every number of a gp_Trsf, sign of zero included.
const valuesOf = (trsf) => [trsf.ScaleFactor(), ...[1, 2, 3].flatMap((row) => [1, 2, 3, 4].map((column) => trsf.Value(row, column)))];
const translationOf = (trsf) => [trsf.Value(1, 4), trsf.Value(2, 4), trsf.Value(3, 4)];
const bitsEqual = (a, b) => a.length === b.length && a.every((value, i) => Object.is(value, b[i]));

test('a located body comes back from the binary B-rep of the geometry cache bit for bit; a rotation would not', () => {
  const solid = makeBox([0, 0, 0], [10, 20, 30]);
  const tool = makeCylinder(3, 40, [5, 10, -5]);
  for (const t of [[4, -5.25, 6.1], [-0.1, 1e-7, 123456.789], [0, 0, -3]]) {
    const placed = movedShape(tool, [{ translation: t }]);
    const cut = solid.cut(placed);
    for (const shape of [placed, cut]) {
      const [back] = readExactBodies(writeExactBodies([{ id: 'b', shape }]));
      try {
        assert.equal(back.shape.faces.length, shape.faces.length);
        shape.faces.forEach((face, i) => {
          const [p, q] = [face.wrapped.Location().Transformation(), back.shape.faces[i].wrapped.Location().Transformation()];
          assert.ok(bitsEqual(valuesOf(p), valuesOf(q)), `face ${i} location`);
        });
        assert.ok(bitsEqual(valuesOf(shape.wrapped.Location().Transformation()), valuesOf(back.shape.wrapped.Location().Transformation())), 'location');
        near(measureVolume(back.shape), measureVolume(shape), 0, 'volume');
      } finally { back.shape.delete(); }
    }
    placed.delete(); cut.delete();
  }
  // Why rotations are not located: OCCT reads a stored location through gp_Trsf::SetValues, which changes a rotation's last bits.
  const oc = getOC();
  let changed = 0;
  for (let k = 0; k < 24; k++) {
    const trsf = motionTrsf([{ degrees: 7.3 * k + 0.37, point: [1, 2, 3], axis: [0.6, 0, 0.8] }, { degrees: 11 * k + 5, point: [0, 0, 0], axis: [1, 0, 0] }]);
    const read = new oc.gp_Trsf();
    read.SetValues(...valuesOf(trsf).slice(1).map((value, i) => value * (i % 4 === 3 ? 1 : trsf.ScaleFactor())));
    if (!bitsEqual(valuesOf(trsf), valuesOf(read))) changed++;
    trsf.delete(); read.delete();
  }
  assert.ok(changed > 0, 'some rotation changes when read back');
  solid.delete(); tool.delete();
});

test('the motion steps are the ones replicad built: X, Y, Z rotations about the pivot, then the translation', () => {
  const steps = moveMotion({ t: [1, 0, 0], r: [0, 90, 0], pivot: [0, 0, 5] });
  assert.deepEqual(steps, [{ degrees: 90, point: [0, 0, 5], axis: [0, 1, 0] }, { translation: [1, 0, 0] }]);
  const trsf = motionTrsf(steps);
  try { near([trsf.Value(1, 4), trsf.Value(2, 4), trsf.Value(3, 4)], [-5 + 1, 0, 5], 1e-12, 'origin carried'); } finally { trsf.delete(); }
  assert.deepEqual(patternMotion({ rotation: { degrees: 1e-12, point: [0, 0, 0], axis: [0, 0, 1] }, translation: [0, 0, 1e-12] }), []);
});

test('a Move copy is drawn from its source record and agrees with a tessellation of the copy; every evaluation agrees bit for bit', () => {
  const features = [...source(), move('m1', ['f1'], { copy: true, r: [0, 0, 72], t: [3, 40, 0], pivot: [55, 10, 0] })];
  const timedEvaluator = createDocumentEvaluator();
  const carried = timedEvaluator.evaluate(resolveFeatures(features), { timing: true });
  timedEvaluator.dispose();
  assert.ok((carried.timing.instanced ?? 0) >= 1, 'the copy was drawn from its source record');
  setPatternInstancing(false);
  let fresh;
  try { fresh = run(features); } finally { setPatternInstancing(true); }
  const faces = (mesh) => mesh.faces.filter((face) => face.body === 'm1:copy:f1').sort((p, q) => p.index - q.index);
  const [x, y] = [faces(carried), faces(fresh)];
  assert.equal(x.length, y.length);
  x.forEach((face, i) => {
    for (const field of ['index', 'surface', 'normal', 'faceCount', 'moved']) assert.equal(face[field], y[i][field], `face ${face.index} ${field}`);
    assert.deepEqual(face.name, y[i].name, `face ${face.index} name`);
    near(face.center, y[i].center, 1e-7, `face ${face.index} centre`);
  });
  near(carried.bodies.find((b) => b.id === 'm1:copy:f1').volume, fresh.bodies.find((b) => b.id === 'm1:copy:f1').volume, 1e-9, 'volume');
  // Preview, Apply, a resumed and a cold evaluation give the same model.
  const evaluator = createDocumentEvaluator();
  evaluator.evaluate(resolveFeatures(source()));
  evaluator.evaluate(resolveFeatures(features), { preview: true, session: { id: 's1', before: 'm1' } });
  const applied = evaluator.evaluate(resolveFeatures(features), { accepted: true });
  assert.deepStrictEqual(applied, run(features));
  const later = [...features, { id: 'f9', type: 'box', operation: 'new', placement: { origin: 'XY' }, u: 0, v: 200, length: 5, width: 5, height: 5 }];
  assert.deepStrictEqual(evaluator.evaluate(resolveFeatures(later)), run(later));
  evaluator.dispose();
});
