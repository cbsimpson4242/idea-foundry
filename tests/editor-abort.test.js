import assert from 'node:assert/strict';
import { before, test } from 'node:test';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { initializeKernel, createDocumentEvaluator } from '../src/kernel.js';
import { createEditor } from '../src/editor.js';

before(async () => initializeKernel({ wasmBinary: await readFile(fileURLToPath(import.meta.resolve('replicad-opencascadejs/wasm'))) }));
const box = (u = 0) => ({ type: 'box', operation: 'new', placement: { origin: 'XY' }, u, v: 0, length: 30, width: 20, height: 25 });

// A real kernel behind a stand-in for kernel-client.js: `hold` keeps the next evaluation in flight; stop() rejects what is held
// as the client does when it replaces its worker; the held result can still be delivered late.
function setup(t) {
  const evaluator = createDocumentEvaluator();
  t.after(() => evaluator.dispose());
  const kernel = {
    hold: false, held: [], stops: 0, cancels: 0, rejectOnStop: true,
    evaluate(features, options) {
      const result = evaluator.evaluate(features, options);
      if (!this.hold) return Promise.resolve(result);
      this.hold = false;
      return new Promise((resolve, reject) => this.held.push({ resolve: () => resolve(result), reject }));
    },
    stop() { this.stops++; if (this.rejectOnStop) for (const entry of this.held) entry.reject(Object.assign(new Error('Evaluation cancelled.'), { cancelled: true })); },
    cancel() { this.cancels++; },
    endSession() {},
  };
  return { kernel, editor: createEditor(kernel) };
}
const add = async (editor, feature) => { assert.ok(editor.begin(feature)); assert.ok(await editor.apply(editor.state.draft), editor.state.error); };
const view = (editor) => {
  const { features, metadata, documentId, timelinePosition, featureStates, mesh, canUndo, canRedo, error, pending } = editor.state;
  return { features, metadata, documentId, timelinePosition, featureStates, mesh, canUndo, canRedo, error, pending };
};
const flush = () => new Promise((resolve) => setImmediate(resolve));

test('abort leaves the document, the model, Undo/Redo and the marker untouched after stopping an Undo, a marker move and a Delete', async (t) => {
  const { kernel, editor } = setup(t);
  await add(editor, box()); await add(editor, box(100)); await add(editor, box(200));
  assert.equal(editor.abort(), '', 'nothing to stop');
  for (const [name, start] of [
    ['undo', () => editor.undo()],
    ['marker', () => editor.setTimelinePosition(1)],
    ['delete', () => editor.deleteFeature(1)],
  ]) {
    for (const late of ['rejected', 'delivered']) {
      const before = view(editor);
      kernel.hold = true;
      kernel.rejectOnStop = late === 'rejected';
      const running = start();
      assert.equal(editor.state.pending, true);
      assert.equal(editor.state.operation, name);
      assert.equal(editor.state.canUndo, false, 'history is locked while it runs');
      const stops = kernel.stops;
      assert.equal(editor.abort(), name, 'abort says what it stopped');
      assert.equal(kernel.stops, stops + 1, 'the kernel replaces its worker');
      assert.deepEqual(view(editor), before, `${name}: the editor is exactly as before`);
      assert.equal(editor.state.mesh, before.mesh, 'the model on screen is the same object');
      // The replaced worker's answer, refused or delivered late anyway, cannot publish.
      const [held] = kernel.held.splice(0);
      if (late === 'delivered') held.resolve();
      assert.equal(await running, false);
      await flush();
      assert.deepEqual(view(editor), before, `${name}: a late ${late} answer changes nothing`);
    }
  }
  // Everything still works as before.
  assert.ok(await editor.undo());
  assert.equal(editor.state.features.length, 2);
  assert.ok(await editor.redo());
  assert.ok(await editor.setTimelinePosition(1));
  assert.equal(editor.state.timelinePosition, 1);
  assert.ok(await editor.setTimelinePosition(3));
  assert.ok(await editor.deleteFeature(1));
  assert.deepEqual(editor.state.features.map(({ id }) => id), ['f1', 'f3']);
});

test('abort during Open Project leaves the current document and reports a stop, not an error of the project', async (t) => {
  const { kernel, editor } = setup(t);
  await add(editor, box());
  const before = view(editor);
  kernel.hold = true;
  const opening = editor.load({ features: [{ ...box(), id: 'f1', length: 5 }], metadata: {} });
  assert.equal(editor.state.operation, 'open');
  assert.equal(editor.abort(), 'open');
  const result = await opening;
  assert.equal(result.ok, false);
  assert.equal(result.cancelled, true);
  assert.match(result.error, /stopped\. Nothing was changed/);
  assert.deepEqual(view(editor), before);
});

test('abort during an Apply keeps the command open with its values; a stuck preview can be stopped too', async (t) => {
  const { kernel, editor } = setup(t);
  await add(editor, box());
  const before = view(editor);
  assert.ok(editor.begin(null, 0));
  kernel.hold = true;
  const previewing = editor.preview({ ...editor.state.draft, length: 40 });
  assert.equal(editor.state.previewPending, true);
  assert.equal(editor.abort(), 'preview');
  assert.equal(editor.state.previewPending, false);
  assert.ok(editor.state.draft, 'the command stays open');
  assert.equal(await previewing, false);
  kernel.held.splice(0);
  kernel.hold = true;
  const applying = editor.apply({ ...editor.state.draft, length: 45 });
  assert.equal(editor.abort(), 'apply');
  kernel.held.splice(0)[0].resolve();
  assert.equal(await applying, false);
  assert.ok(editor.state.draft, 'the command stays open for another try');
  assert.equal(editor.state.pending, false);
  assert.deepEqual(view(editor).features, before.features);
  assert.ok(await editor.apply({ ...editor.state.draft, length: 45 }));
  assert.equal(editor.state.features[0].length, 45);
});

test('Cancel keeps the kernel worker: it abandons the build in flight and still ends the edit session', async (t) => {
  const { kernel, editor } = setup(t);
  const ended = [];
  kernel.endSession = (session) => ended.push(session);
  await add(editor, box()); await add(editor, box(100));
  assert.ok(editor.begin(null, 0));
  kernel.hold = true;
  void editor.preview({ ...editor.state.draft, length: 10 });
  editor.cancel();
  assert.equal(kernel.cancels, 1, 'the build in flight is abandoned');
  assert.equal(kernel.stops, 0, 'the worker is not replaced');
  assert.equal(ended.length, 1, 'the session checkpoint is released behind it');
});

test('a crash during a commit (no step named) marks no step failed and leaves the model', async (t) => {
  const evaluator = createDocumentEvaluator();
  t.after(() => evaluator.dispose());
  let crash = false;
  const crashing = createEditor({
    evaluate: async (features, options) => {
      if (crash) throw Object.assign(new Error('The geometry engine stopped unexpectedly and is being restarted. The model on screen is unchanged; try again in a moment.'), { crashed: true });
      return evaluator.evaluate(features, options);
    },
    cancel() {},
  });
  await add(crashing, box()); await add(crashing, box(100));
  const before = view(crashing);
  crash = true;
  assert.equal(await crashing.deleteFeature(0), false);
  assert.match(crashing.state.error, /stopped unexpectedly/);
  assert.deepEqual(crashing.state.featureStates, before.featureStates, 'no step is blamed');
  assert.equal(crashing.state.mesh, before.mesh);
  crashing.dismissError();
  assert.equal(crashing.state.error, '');
  crash = false;
  assert.ok(await crashing.deleteFeature(0));
});
