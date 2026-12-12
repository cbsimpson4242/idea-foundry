// The step reuse switch (step-reuse-setting.js): the stored setting, the URL flag that overrides it, the development-only self-check,
// the comparison the self-check reports with, and the evaluator's per-evaluation `stepReuse: false`.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { readFile } from 'node:fs/promises';
import * as kernel from '../src/kernel.js';
import { resolveFeatures } from '../src/document.js';
import { checkAgainstReplay, firstDifference, replayDifference, restartEngines, setStepReuse, stepReuseCheck, stepReuseEnabled, withStepReuse } from '../src/step-reuse-setting.js';
import { createKernelClient } from '../src/kernel-client.js';
import { assemblyModel } from './assembly-model.js';

before(async () => kernel.initializeKernel({ wasmBinary: await readFile(new URL(import.meta.resolve('replicad-opencascadejs/wasm'))) }));
const saved = { location: globalThis.location, localStorage: globalThis.localStorage, Worker: globalThis.Worker };
const storage = () => { const map = new Map(); return { getItem: (key) => map.get(key) ?? null, setItem: (key, value) => map.set(key, String(value)), removeItem: (key) => map.delete(key) }; };
const page = (search) => {
  Object.defineProperty(globalThis, 'location', { value: { search }, configurable: true, writable: true });
  Object.defineProperty(globalThis, 'localStorage', { value: storage(), configurable: true, writable: true });
};
after(() => {
  for (const [key, value] of Object.entries(saved)) Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
});

test('the switch: on by default, a stored off, and the URL flag over both; the self-check only in development', () => {
  page('');
  assert.equal(stepReuseEnabled(), true);
  const options = { preview: true };
  assert.equal(withStepReuse(options, false), options, 'on: the options pass through untouched');
  setStepReuse(false);
  assert.equal(stepReuseEnabled(), false);
  assert.deepEqual(withStepReuse(options, true), { preview: true, stepReuse: false });
  assert.deepEqual(withStepReuse(undefined, false), { stepReuse: false });
  setStepReuse(true);
  assert.equal(stepReuseEnabled(), true);
  page('?stepReuse=off');
  assert.equal(stepReuseEnabled(), false, 'the URL flag turns it off');
  page('?stepReuse=on');
  localStorage.setItem('idea-foundry.step-reuse', 'off');
  assert.equal(stepReuseEnabled(), true, 'and on, over the stored setting');
  page('?stepReuseCheck');
  assert.equal(stepReuseCheck(false), false, 'never in a production build');
  assert.equal(stepReuseCheck(true), true);
  assert.deepEqual(withStepReuse({}, true), { stepReuseCheck: true });
  page('');
  localStorage.setItem('idea-foundry.step-reuse-check', 'on');
  assert.equal(stepReuseCheck(true), true, 'or stored');
});

test('the self-check names the first difference, through nested records and typed arrays', () => {
  const mesh = { bodies: [{ id: 'a', volume: 1 }, { id: 'b', volume: 2 }], vertices: new Float32Array([0, 1, 2]) };
  assert.equal(firstDifference(mesh, structuredClone(mesh)), null);
  assert.equal(firstDifference(mesh, { ...mesh, bodies: [mesh.bodies[0], { id: 'b', volume: 2.5 }] }), '.bodies[1].volume');
  assert.equal(firstDifference(mesh, { ...mesh, vertices: new Float32Array([0, 1, 3]) }), '.vertices[2]');
  assert.equal(firstDifference(mesh, { ...mesh, bodies: mesh.bodies.slice(1) }), '.bodies.length');
  assert.equal(firstDifference(mesh, { bodies: mesh.bodies }), '.vertices');
});

test('an evaluation with stepReuse: false replays every step plainly, records nothing, and gives the same result', () => {
  const evaluator = kernel.createDocumentEvaluator();
  const features = assemblyModel({ parts: 3, count: 4, late: 2, patternAfter: [1] });
  const edited = features.map((feature) => (feature.id === 'c0a' ? { ...feature, diameter: 7 } : feature));
  try {
    evaluator.evaluate(resolveFeatures(features));
    const recorded = evaluator.retainedDetail().steps.size;
    const plain = evaluator.evaluate(resolveFeatures(edited), { stepReuse: false, timing: true });
    assert.equal(plain.timing.reused, 0);
    assert.equal(Object.keys(plain.timing.steps).length, features.length, 'every step ran');
    assert.equal(evaluator.lastStepReuse(), 0);
    assert.equal(evaluator.retainedDetail().steps.size, recorded, 'nothing was recorded');
    delete plain.timing;
    assert.deepEqual(plain, kernel.evaluateDocument(resolveFeatures(edited)));
    const again = evaluator.evaluate(resolveFeatures(edited.map((feature) => (feature.id === 'c0a' ? { ...feature, diameter: 7.5 } : feature))), { timing: true });
    assert.ok(again.timing.reused > 0 && evaluator.lastStepReuse() === again.timing.reused, 'with the switch on again, steps are reused');
  } finally { evaluator.dispose(); }
});

// A scripted stand-in for the module worker (as in kernel-client.test.js): the test plays the worker's side.
class FakeWorker {
  static all = [];
  constructor(url, options) { this.options = options; this.sent = []; this.terminated = false; FakeWorker.all.push(this); }
  postMessage(message) { this.sent.push(message); }
  terminate() { this.terminated = true; }
  reply(data) { this.onmessage?.({ data }); }
}
const modelWorkers = () => FakeWorker.all.filter((worker) => worker.options?.name !== 'occt-analysis');

test('an engine keeps the switch it started with until it restarts; off keeps its kept shapes apart (cache-config plain)', async () => {
  page('');
  Object.defineProperty(globalThis, 'Worker', { value: FakeWorker, configurable: true, writable: true });
  FakeWorker.all = [];
  setStepReuse(false);
  const client = createKernelClient(() => {});
  const [first] = modelWorkers();
  first.reply({ type: 'ready' });
  assert.equal(client.stepReuse, false);
  assert.deepEqual(first.sent.find((message) => message.kind === 'cache-config')?.config, { plain: true }, 'kept shapes of its own setting only');
  void client.evaluate([], { accepted: true }).catch(() => {});
  assert.equal(first.sent.at(-1).options.stepReuse, false);
  setStepReuse(true);
  void client.evaluate([], { accepted: true }).catch(() => {});
  assert.equal(first.sent.at(-1).options.stepReuse, false, 'the stored switch changed, this engine did not');
  client.restart({ keepCache: true });
  assert.ok(first.terminated);
  const second = modelWorkers().at(-1);
  second.reply({ type: 'ready' });
  assert.equal(client.stepReuse, true);
  assert.equal(second.sent.find((message) => message.kind === 'cache-config'), undefined, 'reuse on: the usual cache');
  void client.evaluate([], { accepted: true }).catch(() => {});
  assert.equal(second.sent.at(-1).options.stepReuse, undefined);
  client.dispose();
});

test('the switch restarts every engine of the page it is given, keeping the kept shapes, and stops what they were doing', () => {
  page('');
  const calls = [];
  const engine = (name) => ({ kernel: { restart: (options) => calls.push([name, 'restart', options, stepReuseEnabled()]) }, abort: () => calls.push([name, 'abort']) });
  restartEngines(false, [engine('shown tab'), engine('other tab'), engine('hidden part')]);
  assert.equal(stepReuseEnabled(), false);
  assert.deepEqual(calls, ['shown tab', 'other tab', 'hidden part'].flatMap((name) => [[name, 'restart', { keepCache: true }, false], [name, 'abort']]), 'stored before any engine restarts');
  restartEngines(true, [engine('shown tab')]);
  assert.equal(stepReuseEnabled(), true);
});

test('the self-check compares the Features pattern verdicts a preview has with the full replay\'s, and the rest as it is', () => {
  const full = { bodies: [{ id: 'a' }] };
  assert.equal(replayDifference({ ...full, patternBooleans: { p: 'combined' } }, full, { p: 'combined', q: 'combined' }), null);
  assert.equal(replayDifference({ ...full, patternBooleans: { p: 'combined' } }, full, { p: 'instances touch' }), '.patternBooleans.p');
  assert.equal(replayDifference({ ...full, patternBooleans: { p: 'combined' } }, full, {}), '.patternBooleans.p');
  assert.equal(replayDifference({ bodies: [{ id: 'b' }] }, full, {}), '.bodies[0].id');
  assert.equal(replayDifference(null, full), '(value)');
});

// The preview must pass through the pattern (step 9) to carry its verdict: it reuses the pattern's recording from a checkpoint before
// it. Rungs are taken by elapsed step time (200 ms, or 8 steps and 30 ms), so on a loaded machine one fell after the pattern and the
// preview of c1a (step 11) resumed past it, with no verdict to compare. Without rungs it resumes from the start on any machine.
test('the self-check of a preview with a combined Features pattern finds no difference (the full replay logs its verdicts too)', () => {
  const evaluator = kernel.createDocumentEvaluator({ rungMs: Infinity, rungMinMs: Infinity });
  const features = assemblyModel({ parts: 2, count: 4, late: 1, patternAfter: [0] }).map((feature) => (feature.type === 'pattern' ? { ...feature, booleans: 'combined' } : feature));
  const edited = (diameter) => features.map((feature) => (feature.id === 'c1a' ? { ...feature, diameter } : feature));
  try {
    evaluator.evaluate(resolveFeatures(features), { accepted: true });
    const preview = evaluator.evaluate(resolveFeatures(edited(7)), { preview: true });
    assert.ok(evaluator.lastStepReuse() > 0, 'the preview reused steps');
    assert.ok(Object.values(preview.patternBooleans ?? {}).includes('combined'), `the preview has its patterns' verdicts: ${JSON.stringify(preview.patternBooleans)}`);
    const resolved = resolveFeatures(edited(7));
    assert.ok(firstDifference(preview, kernel.evaluateDocument(resolved)), 'a plain comparison would report the verdicts');
    assert.equal(checkAgainstReplay(resolved, preview, kernel), null);
  } finally { evaluator.dispose(); }
});

test('a preview that resumes past the combined Features pattern carries no verdict, and the self-check still finds no difference', () => {
  // A rung after every step: the preview of c1a resumes from the checkpoint just before it, after the pattern (as on a slow machine).
  const evaluator = kernel.createDocumentEvaluator({ rungMs: 0 });
  const features = assemblyModel({ parts: 2, count: 4, late: 1, patternAfter: [0] }).map((feature) => (feature.type === 'pattern' ? { ...feature, booleans: 'combined' } : feature));
  const edited = features.map((feature) => (feature.id === 'c1a' ? { ...feature, diameter: 7 } : feature));
  try {
    evaluator.evaluate(resolveFeatures(features), { accepted: true });
    const preview = evaluator.evaluate(resolveFeatures(edited), { preview: true, timing: true });
    assert.equal(preview.timing.cached, features.findIndex((feature) => feature.id === 'c1a'), 'resumed just before the edited step');
    assert.equal(preview.patternBooleans, undefined);
    delete preview.timing;
    assert.equal(checkAgainstReplay(resolveFeatures(edited), preview, kernel), null);
  } finally { evaluator.dispose(); }
});
