// Pattern > Features face picks (kernel.js faceFeature) on documents that use the pattern speed-ups and the geometry cache:
// - a Cut whose tool cannot reach a body (reachBox / apart: no Boolean) leaves that body's faces with the steps that made them;
// - a Features pattern with combined Booleans before the asked step gives the same answers as the same pattern applied instance by
//   instance (its faces come out in another order, so they are compared by what each face resolves to, not by index);
// - an evaluator that resumed from shapes kept by the geometry cache (seedCheckpoint) answers exactly as one that rebuilt the
//   document: provenance replays the history itself and never relies on a checkpoint.
import assert from 'node:assert/strict';
import { before, test } from 'node:test';
import { readFile } from 'node:fs/promises';
import * as kernel from '../src/kernel.js';
import { resolveFeatures } from '../src/document.js';
import { readExactBodies, writeExactBodies } from '../src/brep-transfer.js';
import { checkpointOf, entryOf } from '../src/geometry-cache.js';

before(async () => kernel.initializeKernel({ wasmBinary: await readFile(new URL(import.meta.resolve('replicad-opencascadejs/wasm'))) }));

const brep = { write: writeExactBodies, read: readExactBodies };
const ENGINE = '/assets/kernel.worker-AbCd1234.js|/assets/replicad_single-B_1cTsn_.wasm';
const box = (id, u, rest = {}) => ({ id, type: 'box', operation: 'new', placement: { origin: 'XY' }, u, v: 0, length: 60, width: 30, height: 8, ...rest });
const drill = (id, u, v, rest = {}) => ({ id, type: 'cylinder', operation: 'cut', placement: { origin: 'XY' }, u, v, diameter: 4, height: 12, ...rest });
// Plate A at x 0..60 and plate B at x 200..260. Hole `h1` drills A only (B is apart from its tool: no Boolean); a Features pattern
// repeats it four times along X; then `h2` drills B, and `j` joins a boss onto A.
const doc = (booleans) => [
  box('A', 0), box('B', 200), drill('h1', 8, 15),
  { id: 'p', type: 'pattern', kind: 'rectangular', objectType: 'features', objects: ['h1'], directions: [{ reference: { origin: 'X' }, count: 4, spacing: 12 }], ...(booleans ? { booleans } : {}) },
  drill('h2', 230, 15),
  { id: 'j', type: 'box', operation: 'join', placement: { origin: 'XY' }, u: 50, v: 5, length: 6, width: 6, height: 16 },
];
const ask = (evaluator, features, face) => evaluator.faceFeature(resolveFeatures(features), { body: face.body, face: face.index, n: face.faceCount, center: face.center });
// What every face of the model resolves to: per body, the sorted list of the features (or reasons) its faces answer with.
function answers(evaluator, features) {
  const mesh = evaluator.evaluate(resolveFeatures(features), { accepted: true });
  const perBody = {};
  const byIndex = [];
  for (const face of mesh.faces) {
    const answer = ask(evaluator, features, face);
    const word = answer.feature ?? `(${answer.reason})`;
    (perBody[face.body] ??= []).push(word);
    byIndex.push({ body: face.body, index: face.index, word, faces: answer.faces?.length ?? 0 });
  }
  for (const list of Object.values(perBody)) list.sort();
  return { mesh, perBody, byIndex };
}
const count = (list, word) => list.filter((item) => item === word).length;

test('a body a Cut cannot reach keeps its faces\' steps; a combined pattern before the asked step answers as the instance-by-instance one', () => {
  const combined = kernel.createDocumentEvaluator(), single = kernel.createDocumentEvaluator();
  try {
    const one = answers(combined, doc('combined'));
    assert.deepEqual(kernel.patternBooleanReport(), { p: 'combined' }, 'the pattern really used its combined Booleans');
    const two = answers(single, doc());
    assert.deepEqual(Object.keys(one.perBody).sort(), ['A', 'B']);
    // Plate B: never reached by h1 or the pattern (skipped by its box): its six faces are B's, the hole wall h2's. Nothing is unknown.
    assert.equal(count(one.perBody.B, 'B'), 6);
    assert.equal(count(one.perBody.B, 'h2'), 1);
    assert.equal(one.perBody.B.length, 7);
    // Plate A: the seed hole's wall, four pattern-made walls, the boss.
    assert.equal(count(one.perBody.A, 'h1'), 1);
    assert.equal(count(one.perBody.A, 'p'), 3, 'the pattern made three more holes');
    assert.ok(count(one.perBody.A, 'j') >= 4, 'the boss walls and top are the join\'s');
    assert.ok(!one.perBody.A.some((word) => word.startsWith('(')) && !one.perBody.B.some((word) => word.startsWith('(')), 'every face resolves to a step');
    // The same answers either way, face for face (by what they resolve to; the order of faces differs).
    assert.deepEqual(one.perBody, two.perBody);
    // Asked by feature: the faces each step made, the same number either way.
    for (const id of ['A', 'B', 'h1', 'p', 'h2', 'j']) {
      const a = combined.faceFeature(resolveFeatures(doc('combined')), { feature: id }).faces.length;
      const b = single.faceFeature(resolveFeatures(doc()), { feature: id }).faces.length;
      assert.equal(a, b, `faces made by ${id}`);
    }
  } finally { combined.dispose(); single.dispose(); }
});

test('an evaluator resumed from kept shapes (seedCheckpoint) answers face picks exactly as one that rebuilt the document', async () => {
  const features = doc('combined');
  const resolved = resolveFeatures(features);
  const writer = kernel.createDocumentEvaluator();
  let entry;
  try {
    writer.evaluate(resolved, { accepted: true });
    const source = writer.cacheSource(resolved);
    try { entry = structuredClone(await entryOf(source, { engine: ENGINE, brep, pause: async () => {} })); } finally { source.release(); }
  } finally { writer.dispose(); }
  const cached = kernel.createDocumentEvaluator(), rebuilt = kernel.createDocumentEvaluator();
  try {
    cached.seedCheckpoint(checkpointOf(entry, brep));
    const timed = cached.evaluate(resolved, { accepted: true, timing: true });
    assert.equal(Object.keys(timed.timing.steps).length, 0, 'nothing replayed: the model came from the kept shapes');
    const fromCache = answers(cached, features), fromBuild = answers(rebuilt, features);
    assert.deepEqual(fromCache.mesh.faces.map((face) => [face.body, face.index, face.center]), fromBuild.mesh.faces.map((face) => [face.body, face.index, face.center]), 'the same faces in the same order');
    assert.deepEqual(fromCache.byIndex, fromBuild.byIndex);
  } finally { cached.dispose(); rebuilt.dispose(); kernel.patternBooleanReport(); }
});
