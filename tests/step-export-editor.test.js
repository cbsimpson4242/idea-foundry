// File > Export STEP through the editor, with the real kernel behind a stand-in for kernel-client.js (as in editor-abort.test.js):
// Stop during the write, and the body list with the timeline marker rolled back, which must not rebuild the model.
import assert from 'node:assert/strict';
import { before, test } from 'node:test';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { initializeKernel, createDocumentEvaluator } from '../src/kernel.js';
import { createEditor } from '../src/editor.js';
import { stepRequest } from '../src/step-export.js';
import { readStepStructure } from './step-structure.js';

before(async () => initializeKernel({ wasmBinary: await readFile(fileURLToPath(import.meta.resolve('replicad-opencascadejs/wasm'))) }));
const box = (u = 0) => ({ type: 'box', operation: 'new', placement: { origin: 'XY' }, u, v: 0, length: 30, width: 20, height: 25 });

// `hold` keeps the next evaluation in flight; stop() rejects what is held, as the client does when it replaces its worker (the
// worker, its memory and its virtual files go with it). Every request's options are recorded.
function setup(t) {
  const evaluator = createDocumentEvaluator();
  t.after(() => evaluator.dispose());
  const kernel = {
    hold: false, held: [], stops: 0, requests: [],
    evaluate(features, options) {
      this.requests.push(options ?? null);
      if (!this.hold) {
        try { return Promise.resolve(evaluator.evaluate(features, options)); } catch (error) { return Promise.reject(error); }
      }
      this.hold = false;
      return new Promise((resolve, reject) => this.held.push({ resolve: () => resolve(evaluator.evaluate(features, options)), reject }));
    },
    stop() { this.stops++; for (const entry of this.held.splice(0)) entry.reject(Object.assign(new Error('Evaluation cancelled.'), { cancelled: true })); },
    cancel() {},
    endSession() {},
  };
  return { kernel, editor: createEditor(kernel) };
}
const add = async (editor, feature) => { assert.ok(editor.begin(feature)); assert.ok(await editor.apply(editor.state.draft), editor.state.error); };

test('Stop during a STEP export rejects it cleanly and leaves the editor ready for the next one', async (t) => {
  const { kernel, editor } = setup(t);
  await add(editor, box()); await add(editor, box(100));
  const before = { features: editor.state.features, mesh: editor.state.mesh, canUndo: editor.state.canUndo };
  const listed = await editor.exportModel({ list: true, label: 'Exporting STEP' });
  assert.equal(listed.mesh, editor.state.mesh, 'at the end of the timeline the model on screen is the list');
  const { request } = stepRequest(listed.mesh, { title: 'Stopped' });
  kernel.hold = true;
  const writing = editor.exportModel({ step: request, label: 'Exporting STEP' });
  assert.equal(editor.state.pending, true);
  assert.equal(editor.state.exporting, 'Exporting STEP');
  assert.equal(editor.state.operation, 'export');
  assert.equal(editor.abort(), 'export');
  await assert.rejects(writing, /Export was cancelled\./);
  assert.equal(kernel.stops, 1, 'the worker is replaced');
  assert.equal(editor.state.pending, false);
  assert.equal(editor.state.exporting, null);
  assert.equal(editor.state.error, '');
  assert.deepEqual({ features: editor.state.features, mesh: editor.state.mesh, canUndo: editor.state.canUndo }, before, 'nothing changed');
  // A late answer of the stopped request is never delivered; the next export writes the file.
  const again = await editor.exportModel({ step: request, label: 'Exporting STEP' });
  assert.deepEqual(readStepStructure(again.mesh.step.bytes).tree, { name: 'Stopped', children: [{ name: 'Body1' }, { name: 'Body2' }] });
  assert.equal(editor.state.pending, false);
});

test('with the marker rolled back the body list is read from the retained complete model, and the write needs no rebuild', async (t) => {
  const { kernel, editor } = setup(t);
  await add(editor, box()); await add(editor, box(100)); await add(editor, box(200));
  assert.ok(await editor.setTimelinePosition(1));
  assert.equal(editor.state.mesh.bodies.length, 1, 'the model on screen stops at the marker');
  kernel.requests.length = 0;
  const listed = await editor.exportModel({ list: true, label: 'Exporting STEP' });
  assert.deepEqual(kernel.requests, [{ export: { format: 'step-bodies' } }], 'one request, for the list only');
  assert.deepEqual(listed.mesh.bodies.map((body) => body.id), editor.state.features.map((feature) => feature.id), 'every body of the complete model');
  assert.equal(listed.mesh.vertices, undefined, 'nothing meshed');
  assert.deepEqual(listed.failed, []);
  const { request } = stepRequest(listed.mesh, { title: 'Rolled back' });
  const written = await editor.exportModel({ step: request, label: 'Exporting STEP' });
  assert.equal(written.mesh.step.products, 3);
  assert.equal(editor.state.timelinePosition, 1, 'the marker stays where it was');
  assert.equal(editor.state.mesh.bodies.length, 1);
});

test('with the marker rolled back and no retained complete model, the list is null and one build answers instead', async (t) => {
  const { kernel, editor } = setup(t);
  // Opened with the marker rolled back: the complete model has never been built.
  const features = [{ ...box(), id: 'f1' }, { ...box(100), id: 'f2' }, { ...box(200), id: 'f3' }];
  const opened = await editor.load({ features, metadata: {}, timelinePosition: 1 });
  assert.equal(opened.ok, true, opened.error);
  assert.equal(editor.state.timelinePosition, 1);
  kernel.requests.length = 0;
  const listed = await editor.exportModel({ list: true, label: 'Exporting STEP' });
  assert.equal(listed.mesh, null, 'nothing to list from');
  // What step-export-ui.js does next: the model is built once (and retained), so the write after it replays nothing.
  const built = await editor.exportModel({ label: 'Exporting STEP' });
  assert.deepEqual(built.mesh.bodies.map((body) => body.id), ['f1', 'f2', 'f3']);
  assert.deepEqual(kernel.requests.map((options) => options?.export?.format ?? 'build'), ['step-bodies', 'build']);
  const again = await editor.exportModel({ list: true, label: 'Exporting STEP' });
  assert.deepEqual(again.mesh.bodies.map((body) => body.id), ['f1', 'f2', 'f3'], 'now listed from the retained build');
});
