// Measure over an open parameter edit (src/measure-overlay.js): which edits it opens over, when the preview may be measured, the
// model handed to the worker, and, against the real kernel, that the preview's exact geometry is measured without touching the
// edit or the history.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { createDocumentEvaluator, initializeKernel } from '../src/kernel.js';
import { resolveFeatures } from '../src/document.js';
import { createEditor } from '../src/editor.js';
import { geometryFeatures } from '../src/timeline-view.js';
import { bodyEntity } from '../src/inspect.js';
import { chooseSource, committedMeasurable, measuredState, overlayEligibility, previewFeatures, previewStatus, sourceText, topologyMismatch } from '../src/measure-overlay.js';

before(async () => initializeKernel({ wasmBinary: await readFile(fileURLToPath(import.meta.resolve('replicad-opencascadejs/wasm'))) }));
const sessions = [];
after(() => sessions.forEach((session) => session.dispose()));

const box = (rest = {}) => ({ type: 'box', operation: 'new', placement: { origin: 'XY' }, u: 0, v: 0, length: 10, width: 10, height: 10, ...rest });
const cylinder = (rest = {}) => ({ type: 'cylinder', operation: 'new', placement: { origin: 'XY' }, u: 40, v: 0, diameter: 10, height: 10, ...rest });
const near = (actual, expected, tolerance = 1e-6) => assert.ok(Math.abs(actual - expected) <= tolerance * Math.max(1, Math.abs(expected)), `${actual} vs ${expected}`);

test('Measure opens over a primitive edit with nothing else open, and says why not otherwise', () => {
  const state = { draft: { id: 'f2', type: 'cylinder' }, pending: false };
  assert.deepEqual(overlayEligibility({ state, phase: 'edit', running: ['tool'] }), { ok: true, reason: '' });
  assert.equal(overlayEligibility({ state: { ...state, draft: { id: 'f2', type: 'box' } }, phase: 'edit', running: ['tool'] }).ok, true);
  assert.equal(overlayEligibility({ state, phase: 'idle', running: [] }).ok, true, 'a step reopened from the timeline is edited with the tool idle');
  for (const type of ['sphere', 'torus', 'coil']) assert.equal(overlayEligibility({ state: { draft: { id: 'x', type } }, phase: 'edit', running: ['tool'] }).ok, true, type);
  assert.match(overlayEligibility({ state: { draft: { id: 'r', type: 'round' } }, phase: 'idle', running: ['round'] }).reason, /cannot run inside this command/);
  assert.match(overlayEligibility({ state, phase: 'size', running: ['tool'] }).reason, /cannot run inside/, 'a primitive still being sized is not an edit yet');
  assert.match(overlayEligibility({ state, phase: 'edit', running: ['tool', 'move'] }).reason, /other open command/);
  assert.match(overlayEligibility({ state, phase: 'edit', running: ['tool'], dragging: true }).reason, /drag/);
  assert.match(overlayEligibility({ state: { ...state, pending: true }, phase: 'edit' }).reason, /Wait/);
  assert.match(overlayEligibility({ state, phase: 'edit', ready: false }).reason, /engine/);
  assert.match(overlayEligibility({ state: { draft: null }, phase: 'idle' }).reason, /No edit/);
});

test('the preview is measured only while it is the exact result of the current draft', () => {
  const draft = { id: 'f2', type: 'cylinder', diameter: 20 };
  const resolved = { ...draft, plane: {} };
  const good = { draft, draftResolved: resolved, previewFeature: resolved, previewMesh: { bodies: [] }, previewPending: false, error: '' };
  assert.deepEqual(previewStatus(good), { valid: true, reason: '' });
  assert.match(previewStatus(good, { invalidField: true }).reason, /not valid/, 'a field holding invalid text has no preview of what it shows');
  assert.match(previewStatus({ ...good, error: 'Diameter must be positive' }).reason, /no valid preview/);
  assert.match(previewStatus({ ...good, previewPending: true }).reason, /still being built/);
  assert.match(previewStatus({ ...good, previewFeature: null }).reason, /no exact preview yet/);
  assert.match(previewStatus({ ...good, previewFeature: { ...resolved } }).reason, /not of the current values/, 'an older preview is never taken for the draft');
  assert.equal(previewStatus({ ...good, draft: null }).valid, false);

  assert.deepEqual(chooseSource('preview', { valid: true }), { source: 'preview', reason: '' });
  assert.deepEqual(chooseSource('committed', { valid: true }), { source: 'committed', reason: '' });
  assert.deepEqual(chooseSource('preview', { valid: false, reason: 'The preview is still being built.' }), { source: 'committed', reason: 'The preview is still being built.' });
  assert.deepEqual(chooseSource('committed', { valid: true }, { committed: false }), { source: 'preview', reason: '' }, 'an empty committed model leaves the preview');
  assert.match(sourceText({ source: 'preview', name: 'Cylinder 2' }), /preview of Cylinder 2 \(not applied yet\)/);
  assert.match(sourceText({ source: 'committed', name: 'Cylinder 2', reason: 'The preview is still being built.' }), /committed model: Cylinder 2 is not included\. The preview is still being built\./);
  assert.equal(committedMeasurable({ mesh: null }, []), false);
  assert.equal(committedMeasurable({ mesh: null }, [{ type: 'sketch' }]), true);
  assert.equal(committedMeasurable({ mesh: { bodies: [{ id: 'f1' }] } }, []), true);
});

test('the previewed model is the active list with the draft in its place, and Measure follows only its own edit', () => {
  const a = { id: 'f1', type: 'box' }, b = { id: 'f2', type: 'cylinder', diameter: 10 }, c = { id: 'f3', type: 'box' };
  const edited = { ...b, diameter: 20 };
  assert.deepEqual(previewFeatures([a, b, c], edited, 1), [a, edited, c]);
  assert.deepEqual(previewFeatures([a, b], { id: 'f4', type: 'box' }, null), [a, b, { id: 'f4', type: 'box' }], 'a new step goes at the marker, after the active steps');
  assert.equal(previewFeatures([a, c], edited, 1), null, 'a step that is not active cannot be previewed from the active list');
  assert.equal(previewFeatures([a, b], b, null), null);
  assert.equal(previewFeatures([a], null, null), null);

  assert.equal(topologyMismatch(['f1', 'f2'], { bodies: [{ id: 'f2' }, { id: 'f1' }] }), '');
  assert.match(topologyMismatch(['f1'], { bodies: [{ id: 'f1' }, { id: 'f2' }] }), /could not be rebuilt exactly/);

  const session = { draftId: 'f2', historyId: 7 };
  const state = { draft: edited, draftIndex: 1, historyId: 7, pending: false, previewMesh: { bodies: [] }, previewFeature: edited, mesh: { bodies: [{ id: 'f1' }] }, error: '' };
  const view = measuredState(state, { session, source: 'preview', mesh: state.previewMesh, features: [a, edited] });
  assert.equal(view.draft, null, 'Measure sees no draft (it ends itself on one)');
  assert.equal(view.mesh, state.previewMesh);
  assert.deepEqual(view.activeFeatures, [a, edited]);
  assert.equal(view.measuredSource, 'preview');
  assert.equal(measuredState({ ...state, draft: null }, { session, source: 'committed', mesh: null, features: [] }), null, 'the edit ended');
  assert.equal(measuredState({ ...state, draft: { id: 'f9' } }, { session, source: 'committed', mesh: null, features: [] }), null, 'another edit');
  assert.equal(measuredState({ ...state, historyId: 8 }, { session, source: 'committed', mesh: null, features: [] }), null, 'another document');
  assert.equal(measuredState({ ...state, pending: true }, { session, source: 'committed', mesh: null, features: [] }), null);
});

// The editor previews a Cylinder edit; Measure's preview document, rebuilt from the active list, is the model on screen and
// measures the new size, the committed document the old one; the draft, the accepted document and the history do not move.
test('real kernel: the edit preview and the committed model are each measured exactly, and the edit is left as it was', async () => {
  const session = createDocumentEvaluator();
  sessions.push(session);
  const editor = createEditor({ evaluate: async (resolved, options) => session.evaluate(resolved, options), cancel() {}, endSession() {} });
  assert.equal(editor.begin(box()), true);
  assert.equal(await editor.apply(editor.state.draft), true);
  assert.equal(editor.begin(cylinder()), true);
  assert.equal(await editor.apply(editor.state.draft), true);
  const accepted = editor.state.features;
  const canUndo = editor.state.canUndo;

  // Re-edit the Cylinder (a session on step 2) and preview a 20 mm diameter.
  assert.equal(editor.begin(null, 1), true);
  const draft = { ...editor.state.draft, diameter: 20 };
  assert.equal(await editor.preview(draft), true);
  const state = editor.state;
  const status = previewStatus(state);
  assert.equal(status.valid, true, status.reason);

  const drafted = previewFeatures(geometryFeatures(state), state.draft, state.draftIndex);
  const previewDoc = resolveFeatures(drafted);
  const topology = session.inspect(previewDoc, { op: 'topology' });
  assert.equal(topologyMismatch(topology.bodies, state.previewMesh), '');
  const previewVolume = session.inspect(previewDoc, { op: 'measure', entities: [bodyEntity('f2')] }).details[0].volume;
  near(previewVolume, Math.PI * 10 * 10 * 10, 1e-6);
  const committedDoc = resolveFeatures(geometryFeatures(state));
  const committedVolume = session.inspect(committedDoc, { op: 'measure', entities: [bodyEntity('f2')] }).details[0].volume;
  near(committedVolume, Math.PI * 5 * 5 * 10, 1e-6);

  // Measuring changed nothing: the draft is the previewed one, the accepted document and the history are as they were.
  assert.equal(editor.state, state);
  assert.equal(editor.state.draft.diameter, 20);
  assert.equal(editor.state.features, accepted);
  assert.equal(editor.state.canUndo, false, 'Undo is unavailable while the edit is open');
  editor.cancel();
  assert.equal(editor.state.draft, null);
  assert.equal(editor.state.features, accepted);
  assert.equal(editor.state.canUndo, canUndo);

  // A new Box (no step yet): its preview is measured with the new step after the active ones.
  assert.equal(editor.begin(box({ u: 100, length: 4, width: 5, height: 6 })), true);
  assert.equal(await editor.preview(editor.state.draft), true);
  const fresh = editor.state;
  assert.equal(previewStatus(fresh).valid, true);
  const freshDoc = resolveFeatures(previewFeatures(geometryFeatures(fresh), fresh.draft, fresh.draftIndex));
  assert.equal(topologyMismatch(session.inspect(freshDoc, { op: 'topology' }).bodies, fresh.previewMesh), '');
  near(session.inspect(freshDoc, { op: 'measure', entities: [bodyEntity(fresh.draft.id)] }).details[0].volume, 120);
  editor.cancel();
});
