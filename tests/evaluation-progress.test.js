// A long modeling operation says how far it is (evaluation-progress.js): the evaluator reports each replayed step as it starts and
// the meshing after the last one, counting only the steps it replays; the status line's words appear only after a moment, name a
// step only once it has run for a while, and the editor passes on the updates of the operation it is running, never a preview's.
import assert from 'node:assert/strict';
import { before, test } from 'node:test';
import { readFile } from 'node:fs/promises';
import * as kernel from '../src/kernel.js';
import { featureName, resolveFeatures } from '../src/document.js';
import { createEditor } from '../src/editor.js';
import { COUNT_DELAY_MS, NAME_AFTER_MS, keptWords, nextDetailChange, progressDetail } from '../src/evaluation-progress.js';

before(async () => kernel.initializeKernel({ wasmBinary: await readFile(new URL(import.meta.resolve('replicad-opencascadejs/wasm'))) }));

const plate = { id: 'f1', type: 'box', operation: 'new', placement: { origin: 'XY' }, u: 0, v: 0, length: 120, width: 60, height: 8 };
const hole = (i) => ({ id: `f${i + 2}`, type: 'cylinder', operation: 'cut', placement: { origin: 'XY' }, u: 8 + i * 10, v: 10, diameter: 4, height: 12 });
const document = (holes) => [plate, ...Array.from({ length: holes }, (_, i) => hole(i))];

test('the words: nothing at first, then the step count, the slow step by name, the display, the kept shapes', () => {
  const began = 1000;
  const step = { phase: 'step', done: 160, total: 309, from: 0, featureId: 'f9', at: began + 5000 };
  const name = (id) => (id === 'f9' ? 'Pattern 2' : '');
  assert.equal(progressDetail(step, { now: began + COUNT_DELAY_MS - 1, began, name }), '', 'a quick operation never shows a count');
  assert.equal(progressDetail(null, { now: began + 10000, began, name }), '');
  assert.equal(progressDetail(step, { now: step.at + 10, began, name }), 'step 161 of 309');
  assert.equal(progressDetail(step, { now: step.at + NAME_AFTER_MS, began, name }), 'step 161 of 309 (Pattern 2)', 'a step that runs a while is named');
  assert.equal(progressDetail({ ...step, from: 300, done: 2, total: 9 }, { now: step.at + 10, began, name }), 'step 3 of the last 9', 'steps from a checkpoint are not work to do');
  assert.equal(progressDetail({ ...step, done: 1200, total: 1500 }, { now: step.at, began, name }), 'step 1,201 of 1,500');
  assert.equal(progressDetail({ phase: 'display', at: began }, { now: began + 2000, began, name }), 'preparing the display');
  assert.equal(progressDetail({ phase: 'cache', at: began }, { now: began + 2000, began, name }), 'reading the shapes kept from last time');
  assert.equal(progressDetail({ ...step, featureId: 'gone' }, { now: step.at + NAME_AFTER_MS, began, name }), 'step 161 of 309', 'no name, no brackets');
  assert.equal(progressDetail({ phase: 'step', done: 0, total: 0, at: began }, { now: began + 2000, began, name }), '');
});

test('after the step count of an opened project: what came from the shapes kept on this computer', () => {
  assert.equal(keptWords({ ok: true, failed: [] }), '');
  assert.equal(keptWords({ kept: 0, of: 309 }), '');
  assert.equal(keptWords({ kept: 309, of: 309 }), ' · shapes kept from last time');
  assert.equal(keptWords({ kept: 300, of: 1309 }), ' · 300 of 1,309 steps kept from last time');
  // Fetched from the project store: the label of the computer that sent them, and the save they were built from.
  assert.equal(keptWords({ kept: 309, of: 309, from: { machine: 'Workshop PC', save: 12 } }), ' · shapes from Workshop PC (save 12)');
  assert.equal(keptWords({ kept: 300, of: 309, from: { machine: '', save: null } }), ' · 300 of 309 steps from another computer');
  // Shapes the project store had that were not used: said once with the open, with the way to replace them.
  assert.equal(keptWords({ unused: { why: 'reading shapes fetched from the store was stopped again', suspect: true } }),
    ' · this browser skips the project store\'s shapes as suspect (reading shapes fetched from the store was stopped again); Engine ▸ Rebuild From Scratch replaces them with this computer\'s build');
  assert.equal(keptWords({ kept: 4, of: 9, unused: { why: 'the link to the store is slower than building the steps here.', suspect: false } }),
    ' · 4 of 9 steps kept from last time · the project store\'s shapes were not used (the link to the store is slower than building the steps here); Engine ▸ Rebuild From Scratch replaces them with this computer\'s build');
  assert.equal(progressDetail({ phase: 'fetch', done: 1258291, total: 3250586, from: { machine: 'Workshop PC' }, at: 0 }, { now: 5000, began: 0 }), 'fetching the shapes built on Workshop PC (1.2 of 3.1 MB)');
  assert.equal(progressDetail({ phase: 'fetch', done: 0, total: 10, at: 0 }, { now: 5000, began: 0 }), 'fetching the shapes built on another computer (0 of 0 MB)');
});

test('when the words change by themselves: the count appearing, then the step being named', () => {
  const began = 0;
  const step = { phase: 'step', done: 0, total: 3, from: 0, at: 1200 };
  assert.equal(nextDetailChange(null, { now: 10, began }), null);
  assert.equal(nextDetailChange(step, { now: 10, began }), COUNT_DELAY_MS);
  assert.equal(nextDetailChange(step, { now: 1300, began }), 1200 + NAME_AFTER_MS);
  assert.equal(nextDetailChange(step, { now: 1200 + NAME_AFTER_MS, began }), null, 'once named nothing changes until the next update');
  assert.equal(nextDetailChange({ phase: 'display', at: 1200 }, { now: 1300, began }), null);
});

test('the evaluator reports each replayed step as it starts and the meshing, counting only what it replays', () => {
  const evaluator = kernel.createDocumentEvaluator();
  const updates = [];
  evaluator.evaluate(resolveFeatures(document(4)), {}, (update) => updates.push(update));
  assert.deepEqual(updates, [
    ...[0, 1, 2, 3, 4].map((done) => ({ phase: 'step', done, total: 5, from: 0, featureId: done === 0 ? 'f1' : `f${done + 1}` })),
    { phase: 'display' },
  ]);
  // Two steps more: the first five come from the result just made.
  updates.length = 0;
  evaluator.evaluate(resolveFeatures(document(6)), {}, (update) => updates.push(update));
  assert.deepEqual(updates, [
    { phase: 'step', done: 0, total: 2, from: 5, featureId: 'f6' },
    { phase: 'step', done: 1, total: 2, from: 5, featureId: 'f7' },
    { phase: 'display' },
  ]);
  // The same document again replays nothing.
  updates.length = 0;
  evaluator.evaluate(resolveFeatures(document(6)), {}, (update) => updates.push(update));
  assert.deepEqual(updates, [{ phase: 'display' }]);
  evaluator.dispose();
});

test('the editor passes on the progress of its pending operation, not of a preview, and not of a superseded one', async () => {
  const evaluator = kernel.createDocumentEvaluator();
  const heard = [];
  const editor = createEditor({
    evaluate: async (resolved, options, progress) => evaluator.evaluate(structuredClone(resolved), options, progress?.onProgress ?? null),
    endSession() {}, cancel() {},
  }, () => {}, { onProgress: (update) => heard.push(update) });
  assert.equal((await editor.load({ features: document(3) })).ok, true);
  assert.deepEqual(heard.map((update) => update.phase), ['step', 'step', 'step', 'step', 'display']);
  heard.length = 0;
  assert.equal(editor.begin({ type: 'cylinder', operation: 'cut', placement: { origin: 'XY' }, u: 60, v: 40, diameter: 3, height: 12 }), true);
  assert.equal(await editor.preview({ ...editor.state.draft }), true);
  assert.deepEqual(heard, [], 'a preview reports nothing');
  assert.equal(await editor.apply({ ...editor.state.draft, diameter: 4 }), true);
  assert.deepEqual(heard.map((update) => update.phase), ['step', 'display'], 'Apply of another value replays only the new step');
  assert.deepEqual(heard[0], { phase: 'step', done: 0, total: 1, from: 4, featureId: editor.state.features[4].id, label: featureName(editor.state.features, editor.state.features[4].id) });
  heard.length = 0;
  assert.equal(await editor.undo(), true);
  assert.deepEqual(heard.map((update) => update.phase), ['display'], 'Undo to a document the engine holds replays nothing');
  // While a project opens, a step's name comes from the document being opened (the editor's own is still the one before it).
  heard.length = 0;
  const named = [{ ...plate, id: 'f21', name: 'Base plate' }, { ...hole(0), id: 'f22' }];
  const opened = await editor.load({ features: named });
  assert.equal(opened.ok, true, opened.error);
  assert.deepEqual(heard.filter((update) => update.phase === 'step').map((update) => update.label), ['Base plate', featureName(named, 'f22')]);
  assert.equal(opened.unused, undefined);
  evaluator.dispose();
});

test('the editor\'s load says the project store\'s shapes that were not used, kept from the first evaluation of the opening', async () => {
  const evaluator = kernel.createDocumentEvaluator();
  const heard = [];
  let fail = true;
  const editor = createEditor({
    evaluate: async (resolved, options, progress) => {
      // The opening's first evaluation hears the store (geometry-share.js), then a step fails and the editor evaluates again.
      if (fail) { progress?.onProgress({ phase: 'shared', unused: 'the entry does not match its record', suspect: true }); fail = false; throw Object.assign(new Error('refused'), { featureId: 'f3' }); }
      return evaluator.evaluate(structuredClone(resolved), options, progress?.onProgress ?? null);
    },
    endSession() {}, cancel() {},
  }, () => {}, { onProgress: (update) => heard.push(update) });
  const opened = await editor.load({ features: document(3) });
  assert.equal(opened.ok, true, opened.error);
  assert.deepEqual(opened.unused, { why: 'the entry does not match its record', suspect: true });
  assert.ok(!heard.some((update) => update.phase === 'shared'), 'not shown as progress');
  evaluator.dispose();
});
