// Combined Booleans of a Features pattern (pattern.js `booleans: 'combined'`, kernel.js combinedPatternBodies): every instance that
// changes a body is applied in one Boolean. Each case is compared with the same pattern applied instance by instance (the default):
// the same bodies with the same ids, volumes, face and edge counts and faces (as a set: their numbering differs), or, where the
// combined Boolean cannot be proved to give that, the instance-by-instance result itself (bit for bit) or its error.
import assert from 'node:assert/strict';
import { before, test } from 'node:test';
import { readFile } from 'node:fs/promises';
import { createDocumentEvaluator, evaluateDocument, initializeKernel, patternBooleanReport, setPatternBooleans } from '../src/kernel.js';
import { resolveFeatures, validateFeature } from '../src/document.js';
import { parseProject, projectVersionFor, serializeProject } from '../src/project.js';

before(async () => initializeKernel({ wasmBinary: await readFile(new URL(import.meta.resolve('replicad-opencascadejs/wasm'))) }));

const box = (id, rest = {}) => ({ id, type: 'box', operation: 'new', placement: { origin: 'XY' }, u: 0, v: 0, length: 100, width: 60, height: 10, ...rest });
const cylinder = (id, rest = {}) => ({ id, type: 'cylinder', operation: 'new', placement: { origin: 'XY' }, u: 0, v: 0, diameter: 100, height: 10, ...rest });
const rect = (objects, rest = {}) => ({ id: 'p', type: 'pattern', kind: 'rectangular', objectType: 'features', objects, compute: 'identical', suppressed: [], directions: [{ reference: { origin: 'X' }, count: 6, spacing: 15 }, { reference: { origin: 'Y' }, count: 4, spacing: 14 }], ...rest });
const circular = (objects, count, rest = {}) => ({ id: 'p', type: 'pattern', kind: 'circular', objectType: 'features', objects, compute: 'identical', suppressed: [], axis: { origin: 'Z' }, count, angle: 360, ...rest });
const combined = (pattern) => ({ ...pattern, booleans: 'combined' });
const run = (features) => evaluateDocument(resolveFeatures(features));
const close = (a, b, tolerance = 1e-7) => Math.abs(a - b) <= tolerance * Math.max(1, Math.abs(a));
const key = (point) => point.map((value) => (Math.abs(value) < 5e-5 ? 0 : value).toFixed(4)).join(',');
// The model a document gives, per body: volume, face and edge counts, and its faces as a sorted set (type and centre).
function model(mesh) {
  return mesh.bodies.map(({ id, volume }) => {
    const faces = mesh.faces.filter((face) => face.body === id);
    const edges = mesh.edges.filter((edge) => edge.body === id);
    return { id, volume, faces: faces.length, edges: edges.length, set: faces.map((face) => `${face.surface ?? ''}@${key(face.center)}`).sort() };
  });
}
// The combined pattern gives the instance-by-instance model (faces renumbered) and reports that it combined.
function sameModel(prefix, pattern, rest = []) {
  const sequential = run([...prefix, pattern, ...rest]);
  patternBooleanReport();
  const fast = run([...prefix, combined(pattern), ...rest]);
  assert.equal(patternBooleanReport()[pattern.id], 'combined');
  const a = model(sequential), b = model(fast);
  assert.deepEqual(b.map((body) => body.id), a.map((body) => body.id), 'the same bodies, in the same order');
  for (const [index, body] of a.entries()) {
    assert.ok(close(b[index].volume, body.volume), `${body.id}: volume ${b[index].volume} != ${body.volume}`);
    assert.equal(b[index].faces, body.faces, `${body.id}: face count`);
    assert.equal(b[index].edges, body.edges, `${body.id}: edge count`);
    assert.deepEqual(b[index].set, body.set, `${body.id}: the same faces`);
  }
  return { sequential, fast };
}
// The combined pattern falls back for `why`: the result is exactly the instance-by-instance one.
function fallsBack(prefix, pattern, why) {
  const sequential = run([...prefix, pattern]);
  patternBooleanReport();
  const fast = run([...prefix, combined(pattern)]);
  assert.match(patternBooleanReport()[pattern.id], why);
  assert.deepEqual(fast, sequential);
  return fast;
}

// A disc of 100 mm with round grooves through its rim, like a belt pulley.
const disc = cylinder('disc');
const groove = cylinder('g', { operation: 'cut', u: 50, diameter: 3, height: 12, lift: -1 });
// A plate with a 10 x 10 x 5 pocket in its corner.
const plate = box('plate');
const pocket = box('k', { operation: 'cut', u: 5, v: 5, length: 10, width: 10, height: 6, lift: 5 });

test('a disc with 24 grooves: one combined Cut gives the instance-by-instance body', () => {
  const pattern = circular(['g'], 24);
  const { fast } = sameModel([disc, groove], pattern);
  assert.ok(close(fast.volume, Math.PI * 50 ** 2 * 10 - 24 * 10 * (overlap(50, 1.5))), 'every groove removes its share');
});
// The area of a circle of radius r centred on the rim of a circle of radius R that lies inside it.
function overlap(R, r) {
  const d = R;
  const a = r * r * Math.acos((d * d + r * r - R * R) / (2 * d * r)), b = R * R * Math.acos((d * d + R * R - r * r) / (2 * d * R));
  return a + b - 0.5 * Math.sqrt((-d + r + R) * (d + r - R) * (d - r + R) * (d + r + R));
}

test('a rectangular Features pattern of pockets, in one or two directions', () => {
  const { fast } = sameModel([plate, pocket], rect(['k']));
  assert.ok(close(fast.volume, 100 * 60 * 10 - 24 * 500));
  sameModel([plate, pocket], rect(['k'], { directions: [{ reference: { origin: 'X' }, count: 6, spacing: 15 }] }));
});

test('suppressed instances are left out of the combined Cut', () => {
  const { fast } = sameModel([plate, pocket], rect(['k'], { suppressed: ['2,1', '5,3'] }));
  assert.ok(close(fast.volume, 100 * 60 * 10 - 22 * 500));
});

test('a Join pattern fuses every boss in one Boolean', () => {
  const boss = cylinder('b', { operation: 'join', u: 10, v: 10, diameter: 6, height: 8, lift: 10 });
  const { fast } = sameModel([plate, boss], rect(['b']));
  assert.ok(close(fast.volume, 100 * 60 * 10 + 24 * Math.PI * 9 * 8));
});

test('a pattern of several selected features and chained patterns combine, and reuse their checkpoints', () => {
  const small = box('k2', { operation: 'cut', u: 7, v: 50, length: 4, width: 4, height: 6, lift: 5 });
  sameModel([plate, pocket, small], rect(['k', 'k2'], { directions: [{ reference: { origin: 'X' }, count: 5, spacing: 18 }] }));
  // A second pattern of a step after the first, as tests/kernel-reuse-benchmark.js chainedPatterns does.
  const first = combined(rect(['k'], { id: 'p1', directions: [{ reference: { origin: 'X' }, count: 4, spacing: 20 }] }));
  const hole = cylinder('h', { operation: 'cut', u: 10, v: 30, diameter: 3, height: 12, lift: -1 });
  const second = rect(['h'], { id: 'p2', directions: [{ reference: { origin: 'X' }, count: 6, spacing: 15 }] });
  sameModel([plate, pocket, first, hole], second);
  // Resuming from a checkpoint after the source steps gives what a cold replay gives.
  const features = resolveFeatures([plate, pocket, first, hole, combined(second)]);
  const cold = evaluateDocument(features);
  const cache = createDocumentEvaluator();
  try {
    cache.evaluate(features.slice(0, 4));
    assert.deepEqual(cache.evaluate(features), cold);
    assert.deepEqual(cache.evaluate(features), cold);
  } finally { cache.dispose(); }
});

test('an instance that splits the body is applied instance by instance, with the same piece ids', () => {
  const strip = box('s', { length: 40, width: 10, height: 5 });
  const slot = box('t', { operation: 'cut', u: 8, v: -1, length: 2, width: 12, height: 7, lift: -1 });
  const mesh = fallsBack([strip, slot], rect(['t'], { directions: [{ reference: { origin: 'X' }, count: 3, spacing: 10 }] }), /split or vanish/);
  assert.equal(mesh.bodies.length, 4);
});

test('an instance that misses every body fails the step as before; one that misses one of two bodies does not', () => {
  const pattern = rect(['k'], { directions: [{ reference: { origin: 'X' }, count: 3, spacing: 60 }] });
  assert.throws(() => run([plate, pocket, pattern]), /Cut does not remove material from any body/);
  patternBooleanReport();
  assert.throws(() => run([plate, pocket, combined(pattern)]), /Cut does not remove material from any body/);
  assert.match(patternBooleanReport().p, /removes no material/);
  // Two plates side by side: the instances over the second plate miss the first, and the reverse.
  const other = box('plate2', { u: 110 });
  const across = rect(['k'], { directions: [{ reference: { origin: 'X' }, count: 4, spacing: 60 }] });
  const { fast } = sameModel([plate, other, pocket], across);
  assert.ok(close(fast.volume, 2 * 100 * 60 * 10 - 4 * 500));
});

test('overlapping instances, mixed operations and New Body fall back to the instance-by-instance result', () => {
  fallsBack([plate, pocket], rect(['k'], { directions: [{ reference: { origin: 'X' }, count: 4, spacing: 6 }] }), /touch or overlap/);
  fallsBack([plate, pocket], rect(['k'], { directions: [{ reference: { origin: 'X' }, count: 4, spacing: 10 }] }), /touch or overlap/);
  const boss = cylinder('b', { operation: 'join', u: 30, v: 30, diameter: 6, height: 8, lift: 10 });
  fallsBack([plate, pocket, boss], rect(['k', 'b'], { directions: [{ reference: { origin: 'X' }, count: 3, spacing: 15 }] }), /not all Cut or all Join/);
  const lone = box('n', { u: 0, v: 100, length: 5, width: 5, height: 5 });
  fallsBack([plate, lone], rect(['n'], { directions: [{ reference: { origin: 'X' }, count: 3, spacing: 10 }] }), /not all Cut or all Join/);
});

test('a later step that refers to a face of the combined body finds that face, and the numbering is stable', () => {
  const pattern = combined(rect(['k']));
  const first = run([plate, pocket, pattern]);
  // The floor of the pocket centred at (40, 24): the third along X, the second along Y.
  const floor = first.faces.find((face) => face.body === 'plate' && Math.abs(face.center[2] - 5) < 1e-6 && Math.abs(face.center[0] - 40) < 1e-6 && Math.abs(face.center[1] - 24) < 1e-6);
  assert.ok(floor, 'the pocket floor is a face of the plate');
  const fill = { id: 'x', type: 'extrude', body: 'plate', plane: floor.plane, pivot: floor.center, faceRef: { index: floor.index, center: floor.center }, distance: 2, operation: 'join' };
  const after = run([plate, pocket, pattern, fill]);
  assert.ok(close(after.volume, first.volume + 10 * 10 * 2), 'the extrude raised that pocket floor');
  // A fresh evaluation numbers the faces the same way, so the reference keeps meaning that face.
  const again = createDocumentEvaluator();
  try { assert.deepEqual(again.evaluate(resolveFeatures([plate, pocket, pattern])).faces, first.faces); } finally { again.dispose(); }
  // The per-instance pattern of an existing document keeps its own numbering: a reference made on it still finds its face.
  const legacy = run([plate, pocket, rect(['k'])]);
  const old = legacy.faces.find((face) => face.body === 'plate' && Math.abs(face.center[2] - 5) < 1e-6 && Math.abs(face.center[0] - 40) < 1e-6 && Math.abs(face.center[1] - 24) < 1e-6);
  const oldFill = { ...fill, faceRef: { index: old.index, center: old.center } };
  assert.ok(close(run([plate, pocket, rect(['k']), oldFill]).volume, legacy.volume + 200));
});

test('the choice is part of the step: validated, saved as version 15, and overridable for tests', () => {
  validateFeature(combined(rect(['k'])));
  assert.throws(() => validateFeature({ ...rect(['k']), booleans: 'fast' }), /unsupported Boolean mode/);
  assert.throws(() => validateFeature({ ...rect(['k']), objectType: 'bodies', booleans: 'combined' }), /Features pattern only/);
  assert.ok(projectVersionFor([plate, pocket, rect(['k'])]) < 15, 'a pattern without the choice is written as before');
  // Saved files number their steps f1, f2, ...
  const features = [box('f1'), box('f2', { operation: 'cut', u: 5, v: 5, length: 10, width: 10, height: 6, lift: 5 }), combined(rect(['f2'], { id: 'f3' }))];
  assert.equal(projectVersionFor(features), 15);
  const text = serializeProject({ name: 'Grooves', features, timelinePosition: 3 });
  assert.equal(JSON.parse(text).version, 15);
  assert.deepEqual(parseProject(text).features, features);
  // The override applies every Features pattern either way, whatever the step says.
  try {
    setPatternBooleans('combined');
    patternBooleanReport();
    run([plate, pocket, rect(['k'])]);
    assert.equal(patternBooleanReport().p, 'combined');
    setPatternBooleans('per-instance');
    run([plate, pocket, combined(rect(['k']))]);
    assert.equal(patternBooleanReport().p, undefined);
  } finally { setPatternBooleans(null); }
  assert.throws(() => setPatternBooleans('fast'), /Unknown pattern Boolean mode/);
});
