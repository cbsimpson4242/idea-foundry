// Change Parameters with the real kernel: a model driven by user parameters rebuilds to closed-form volumes, one Undo step per
// change, refusals leave the accepted model untouched, and projects saved before parameters existed open and rebuild identically.
import assert from 'node:assert/strict';
import { before, test } from 'node:test';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { evaluateDocument, initializeKernel } from '../src/kernel.js';
import { resolveFeatures } from '../src/document.js';
import { createEditor } from '../src/editor.js';
import { editUserParameters, modelNames, setModelInput } from '../src/parameters.js';
import { parseProject, projectVersionFor, serializeProject } from '../src/project.js';
import { rectangle } from './sketch-fixtures.js';

before(async () => initializeKernel({ wasmBinary: await readFile(fileURLToPath(import.meta.resolve('replicad-opencascadejs/wasm'))) }));
const real = { evaluate: async (resolved) => evaluateDocument(resolved), cancel() {} };
const near = (actual, expected, tolerance = 1e-6) => assert.ok(Math.abs(actual - expected) <= tolerance * Math.max(1, Math.abs(expected)), `${actual} vs ${expected}`);
const user = (name, expression, unit = 'mm') => ({ name, unit, expression });

// A 100 x 40 x 10 plate (f1) with a w x 10 x h boss joined on its top face (f2), patterned n times 30 mm apart along X (f3, features
// mode), and a separate sketch rectangle a x 10 (dimension driven by `a`) extruded by h (f4, f5) at u = 200.
function model() {
  const plate = { id: 'f1', type: 'box', operation: 'new', placement: { origin: 'XY' }, u: 0, v: 0, length: 100, width: 40, height: 10 };
  const boss = { id: 'f2', type: 'box', operation: 'join', placement: { face: { feature: 'f1', normal: '+z' } }, u: 0, v: 0, length: 10, width: 10, height: 5, expressions: { length: 'w', height: 'h' } };
  const pattern = { id: 'f3', type: 'pattern', kind: 'rectangular', objectType: 'features', objects: ['f2'], directions: [{ reference: { origin: 'X' }, count: 3, spacing: 30 }], expressions: { 'directions.0.count': 'n' } };
  const sketch = rectangle(20, 10, { id: 'f4', u: 200 });
  sketch.constraints.push({ id: 'c5', type: 'length', line: 'e1', value: 20 }, { id: 'c6', type: 'length', line: 'e2', value: 10 });
  sketch.expressions = { 'dim.c5': 'a' };
  const extrude = { id: 'f5', type: 'profile-extrude', sketch: 'f4', profiles: ['e1+e2+e3+e4'], operation: 'new', distance: 5, expressions: { distance: 'h' } };
  return { features: [plate, boss, pattern, sketch, extrude], metadata: { parameters: { user: [user('w', '10 mm'), user('h', '5 mm'), user('n', '3', ''), user('a', '2 * w')] } } };
}
// Plate + n bosses (w·10·h each) + the extruded rectangle a·10·h.
const expected = ({ w, h, n, a }) => 100 * 40 * 10 + n * w * 10 * h + a * 10 * h;
async function loaded() {
  const editor = createEditor(real);
  const result = await editor.load(model());
  assert.equal(result.ok, true, result.error);
  assert.deepEqual(result.failed, []);
  return editor;
}
const setUser = (editor, name, expression) => {
  const { features, metadata } = editor.state;
  return editor.changeParameters(editUserParameters(features, metadata, { type: 'update', name, changes: { expression } }));
};

test('a model driven by user parameters rebuilds to closed-form volumes, through a pattern and a sketch dimension', async () => {
  const editor = await loaded();
  near(editor.state.mesh.volume, expected({ w: 10, h: 5, n: 3, a: 20 }));
  assert.equal(editor.state.features[1].length, 10);
  assert.equal(await setUser(editor, 'w', '20 mm'), true, editor.state.error);
  near(editor.state.mesh.volume, expected({ w: 20, h: 5, n: 3, a: 40 }));
  assert.equal(editor.state.features[1].length, 20, 'the boss follows w');
  assert.equal(editor.state.features[3].constraints.find((c) => c.id === 'c5').value, 40, 'the sketch dimension follows a = 2 * w');
  assert.equal(await setUser(editor, 'h', '8 mm'), true, editor.state.error);
  near(editor.state.mesh.volume, expected({ w: 20, h: 8, n: 3, a: 40 }));
  assert.equal(await setUser(editor, 'n', '2'), true, editor.state.error);
  near(editor.state.mesh.volume, expected({ w: 20, h: 8, n: 2, a: 40 }));
  // One Undo step per change, undoing value and parameter together.
  assert.equal(await editor.undo(), true);
  near(editor.state.mesh.volume, expected({ w: 20, h: 8, n: 3, a: 40 }));
  assert.equal(editor.state.metadata.parameters.user.find((p) => p.name === 'n').expression, '3');
  assert.equal(await editor.undo(), true);
  assert.equal(await editor.undo(), true);
  near(editor.state.mesh.volume, expected({ w: 10, h: 5, n: 3, a: 20 }));
  assert.equal(editor.state.features[1].length, 10);
  assert.equal(editor.state.canUndo, false, 'loading is the first state');
  assert.equal(await editor.redo(), true);
  near(editor.state.mesh.volume, expected({ w: 20, h: 5, n: 3, a: 40 }));
});

test('a change that breaks a downstream feature is refused, naming it, and the model is untouched', async () => {
  const editor = await loaded();
  const before = structuredClone(editor.state.features);
  const beforeMeta = structuredClone(editor.state.metadata);
  const volume = editor.state.mesh.volume;
  const documentId = editor.state.documentId;
  // n = 0 is not a pattern quantity.
  assert.equal(await setUser(editor, 'n', '0'), false);
  assert.match(editor.state.error, /Pattern 1: Pattern: quantity must be 1–100\. Nothing was changed\./);
  // w = 40: the bosses 30 mm apart along a 100 mm plate now run past each other; still valid. w = -5 is not a box.
  assert.equal(await setUser(editor, 'w', '-5 mm + 5 mm'), false);
  assert.match(editor.state.error, /Box 2: .*non-zero/);
  // A circular reference is a parameter error.
  assert.equal(await setUser(editor, 'w', 'a / 2'), false);
  assert.match(editor.state.error, /Circular reference/);
  // An unsolvable sketch dimension (a negative length).
  assert.equal(await setUser(editor, 'a', '-w'), false);
  assert.match(editor.state.error, /Sketch 1/);
  assert.deepEqual(editor.state.features, before);
  assert.deepEqual(editor.state.metadata, beforeMeta);
  assert.equal(editor.state.mesh.volume, volume);
  assert.equal(editor.state.documentId, documentId, 'no Undo step was made');
});

test('model parameters: edited from the table as one Undo step, refused with the feature\'s own message, stable names', async () => {
  const editor = await loaded();
  const names = modelNames(editor.state.features, editor.state.metadata);
  assert.equal(names.f1.height, 'd3');
  const edit = async (id, path, text) => {
    const { features, metadata } = editor.state;
    const next = setModelInput(features, metadata, id, path, text);
    return editor.changeParameters({ features: features.map((f) => (f.id === id ? next : f)) }, { requiredId: id });
  };
  assert.equal(await edit('f1', 'width', '60'), true, editor.state.error);
  near(editor.state.mesh.volume, expected({ w: 10, h: 5, n: 3, a: 20 }) + 100 * 20 * 10);
  assert.equal(await edit('f1', 'length', '0'), false);
  assert.match(editor.state.error, /Box 1: Box requires a placement plane and three non-zero finite dimensions/);
  // A model parameter may drive another: the plate thickness follows the boss height (d of f2).
  await assert.rejects(() => edit('f1', 'height', `${names.f2.height} * 2`), /comes later in the timeline/, 'a forward reference (Box 2 comes later) is refused');
  assert.equal(await edit('f2', 'width', `${names.f1.width} / 6`), true, editor.state.error);
  assert.equal(editor.state.features[1].width, 10);
  assert.deepEqual(modelNames(editor.state.features, editor.state.metadata), names, 'no name changed');
  await editor.undo();
  assert.equal(editor.state.features[1].expressions.width, undefined);
});

test('deleting a feature whose parameter is used makes the user a visible, repairable error', async () => {
  const editor = createEditor(real);
  const plate = { id: 'f1', type: 'box', operation: 'new', placement: { origin: 'XY' }, u: 0, v: 0, length: 10, width: 10, height: 10 };
  const other = { id: 'f2', type: 'box', operation: 'new', placement: { origin: 'XY' }, u: 50, v: 0, length: 10, width: 10, height: 20, expressions: { height: 'd3 * 2' } };
  assert.equal((await editor.load({ features: [plate, other] })).ok, true);
  assert.equal(editor.state.featureStates[1].status, 'active');
  assert.equal(await editor.deleteFeature(0), true, editor.state.error);
  assert.equal(editor.state.featureStates[0].status, 'error');
  assert.match(editor.state.featureStates[0].error, /Height \(d6 = d3 \* 2\): "d3" does not exist \(its feature or input was deleted\)/);
  assert.equal(editor.state.mesh, null, 'the broken step builds nothing instead of a stale number');
  // Repair: give it a plain value again.
  assert.equal(editor.begin(null, 0), true);
  const { expressions, ...plain } = editor.state.draft;
  void expressions;
  assert.equal(await editor.apply({ ...plain, height: 30 }), true, editor.state.error);
  assert.equal(editor.state.featureStates[0].status, 'active');
  near(editor.state.mesh.volume, 3000);
});

test('a re-edited feature carries its dependents: an expression of its parameter follows the new value', async () => {
  const editor = createEditor(real);
  const a = { id: 'f1', type: 'box', operation: 'new', placement: { origin: 'XY' }, u: 0, v: 0, length: 10, width: 10, height: 10 };
  const b = { id: 'f2', type: 'box', operation: 'new', placement: { origin: 'XY' }, u: 50, v: 0, length: 10, width: 10, height: 10, expressions: { height: 'd1' } };
  assert.equal((await editor.load({ features: [a, b] })).ok, true);
  assert.equal(editor.begin(null, 0), true);
  assert.equal(await editor.apply({ ...editor.state.draft, length: 25 }), true);
  assert.equal(editor.state.features[1].height, 25);
  near(editor.state.mesh.volume, 25 * 10 * 10 + 10 * 10 * 25);
  await editor.undo();
  assert.equal(editor.state.features[1].height, 10);
});

test('user parameters, expressions and names survive a project round trip and rebuild identically', async () => {
  const editor = await loaded();
  await setUser(editor, 'w', '15 mm');
  const { features, metadata, mesh } = editor.state;
  const text = serializeProject({ name: 'Driven', features, metadata });
  assert.equal(JSON.parse(text).version, 11);
  const reopened = createEditor(real);
  assert.equal((await reopened.load(parseProject(text))).ok, true);
  assert.deepEqual(reopened.state.features, features);
  assert.deepEqual(reopened.state.metadata, metadata);
  near(reopened.state.mesh.volume, mesh.volume, 1e-12);
});

test('projects saved before parameters existed open unchanged, rebuild identically and keep their version', async () => {
  for (const name of ['legacy-extrude-v1', 'legacy-move-v1', 'legacy-round-face-v1', 'legacy-sketch-v1', 'pre-axes-v6']) {
    const text = await readFile(fileURLToPath(new URL(`./fixtures/${name}.foundry.json`, import.meta.url)), 'utf8');
    const project = parseProject(text);
    const editor = createEditor(real);
    const result = await editor.load(project);
    assert.equal(result.ok, true, `${name}: ${result.error}`);
    assert.deepEqual(editor.state.features, project.features, `${name}: every step as written`);
    assert.deepEqual(editor.state.metadata, project.metadata, `${name}: no parameters were added`);
    const direct = evaluateDocument(resolveFeatures(project.features.slice(0, project.timelinePosition)));
    if (direct) near(editor.state.mesh.volume, direct.volume, 1e-12); else assert.equal(editor.state.mesh, null, `${name}: the same model`);
    assert.equal(projectVersionFor(editor.state.features, editor.state.metadata), JSON.parse(text).version, `${name}: saved again with its own version`);
  }
});

test('a few hundred features and a few dozen parameters: evaluating parameters stays fast', async () => {
  const { evaluateParameters, prepareParameters } = await import('../src/parameters.js');
  const { readField, updateParameterContext } = await import('../src/expression-field.js');
  const features = Array.from({ length: 300 }, (_, i) => ({ id: `f${i + 1}`, type: 'box', operation: 'new', placement: { origin: 'XY' }, u: i * 20, v: 0, length: 10, width: 10, height: 10,
    ...(i % 3 === 0 ? { expressions: { height: `p${i % 40} + ${i % 7} mm` } } : {}) }));
  const metadata = { parameters: { user: Array.from({ length: 40 }, (_, i) => user(`p${i}`, i ? `p${i - 1} + 1 mm` : '10 mm')) } };
  let started = performance.now();
  const evaluation = evaluateParameters(features, metadata);
  const evaluateMs = performance.now() - started;
  assert.equal(evaluation.errors.size, 0);
  started = performance.now();
  prepareParameters(features, metadata);
  const prepareMs = performance.now() - started;
  const { settleNames } = await import('../src/parameters.js');
  const grown = [...features, { id: 'f301', type: 'box', operation: 'new', placement: { origin: 'XY' }, u: 0, v: 50, length: 1, width: 1, height: 1 }];
  started = performance.now();
  settleNames(features, metadata, grown, metadata);
  const settleMs = performance.now() - started;
  updateParameterContext({ documentId: 'perf', features, metadata });
  started = performance.now();
  for (let i = 0; i < 1000; i++) readField(`p${i % 40} * 2 + d${(i % 900) + 1} / 3`, 'mm');
  const keystrokeMs = (performance.now() - started) / 1000;
  console.log(`perf: evaluate ${evaluateMs.toFixed(2)} ms, prepare ${prepareMs.toFixed(2)} ms, settle names ${settleMs.toFixed(2)} ms, one field read ${(keystrokeMs * 1000).toFixed(1)} µs (300 features, 40 parameters)`);
  assert.ok(evaluateMs < 200 && prepareMs < 400 && settleMs < 200 && keystrokeMs < 1, 'well inside one frame per keystroke');
});
