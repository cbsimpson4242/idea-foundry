// The step reuse switch (step-reuse-setting.js): the stored setting, the URL flag that overrides it, the development-only self-check,
// the comparison the self-check reports with, and the evaluator's per-evaluation `stepReuse: false`.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { readFile } from 'node:fs/promises';
import * as kernel from '../src/kernel.js';
import { resolveFeatures } from '../src/document.js';
import { firstDifference, setStepReuse, stepReuseCheck, stepReuseEnabled, withStepReuse } from '../src/step-reuse-setting.js';
import { assemblyModel } from './assembly-model.js';

before(async () => kernel.initializeKernel({ wasmBinary: await readFile(new URL(import.meta.resolve('replicad-opencascadejs/wasm'))) }));
const saved = { location: globalThis.location, localStorage: globalThis.localStorage };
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
