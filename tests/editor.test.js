import assert from 'node:assert/strict';
import { before, test } from 'node:test';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { initializeKernel, evaluateDocument } from '../src/kernel.js';
import { resolveFeatures } from '../src/document.js';
import { createEditor } from '../src/editor.js';
import { editUserParameters } from '../src/parameters.js';

before(async () => initializeKernel({ wasmBinary: await readFile(fileURLToPath(import.meta.resolve('replicad-opencascadejs/wasm'))) }));
// A box seed (no id yet); `dims` override its three sizes.
const seed = (length, width, height, extra = {}) => ({ type: 'box', operation: 'new', placement: { origin: 'XY' }, u: 0, v: 0, length, width, height, ...extra });
const real = { evaluate: async (resolved) => evaluateDocument(resolved), cancel() {} };
const editorWithRealKernel = () => createEditor(real);
const deferred = () => {
  let resolve, reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
};
const dims = (feature) => [feature.length, feature.width, feature.height];
// Starts a new session with `seedFeature` and confirms it unchanged.
const create = async (editor, seedFeature) => {
  assert.equal(editor.begin(seedFeature), true);
  return editor.apply(editor.state.draft);
};
// Starts an edit session on the accepted feature `index`, applying `changes`.
const edit = async (editor, index, changes) => {
  assert.equal(editor.begin(null, index), true);
  return editor.apply({ ...editor.state.draft, ...changes });
};
const volumeOf = (mesh) => Math.round(mesh.volume * 1e6) / 1e6;

test('empty → create → edit → undo → redo is one parameterized box', async () => {
  const editor = editorWithRealKernel();
  assert.deepEqual(editor.state.features, []);
  assert.equal(editor.state.mesh, null);
  assert.equal(editor.state.canUndo, false);
  assert.equal(await create(editor, seed(40, 30, 20)), true);
  assert.equal(volumeOf(editor.state.mesh), 24000);
  assert.equal(editor.state.features[0].id, 'f1');
  assert.equal(await edit(editor, 0, { length: 7.5, width: 12, height: 3 }), true);
  assert.deepEqual(dims(editor.state.features[0]), [7.5, 12, 3]);
  assert.equal(volumeOf(editor.state.mesh), 270);
  await editor.undo();
  assert.deepEqual(dims(editor.state.features[0]), [40, 30, 20]);
  await editor.undo();
  assert.deepEqual(editor.state.features, []);
  assert.equal(editor.state.mesh, null);
  assert.equal(await editor.undo(), false);
  await editor.redo();
  await editor.redo();
  assert.deepEqual(dims(editor.state.features[0]), [7.5, 12, 3]);
  assert.equal(await editor.redo(), false);
});

test('more bodies can be created after the first, one Undo step per feature', async () => {
  const editor = editorWithRealKernel();
  await create(editor, seed(40, 30, 20));
  assert.equal(editor.begin(seed(10, 10, 10, { u: 100 })), true, 'a second session may start once the first is confirmed');
  assert.equal(editor.state.draft.id, 'f2');
  await editor.apply(editor.state.draft);
  await create(editor, { type: 'cylinder', operation: 'new', placement: { face: { feature: 'f1', normal: '+z' } }, u: 20, v: 15, diameter: 10, height: 8 });
  assert.deepEqual(editor.state.features.map(({ id }) => id), ['f1', 'f2', 'f3']);
  assert.deepEqual(editor.state.mesh.bodies.map(({ id }) => id), ['f1', 'f2', 'f3']);
  assert.equal(Math.round(editor.state.mesh.volume), Math.round(24000 + 1000 + Math.PI * 25 * 8));
  await editor.undo();
  assert.deepEqual(editor.state.mesh.bodies.map(({ id }) => id), ['f1', 'f2']);
  await editor.undo();
  assert.deepEqual(editor.state.mesh.bodies.map(({ id }) => id), ['f1']);
  await editor.redo();
  assert.equal(editor.state.features.length, 2);
});

test('Cancel, invalid values, and unchanged Apply do not create history', async () => {
  const editor = editorWithRealKernel();
  editor.begin(seed(40, 30, 20)); editor.cancel();
  assert.equal(editor.state.canUndo, false);
  editor.begin(seed(0, 20, 30));
  assert.equal(await editor.apply(editor.state.draft), false);
  assert.equal(editor.state.mesh, null);
  assert.match(editor.state.error, /non-zero finite/);
  editor.cancel();
  await create(editor, seed(40, 30, 20));
  const mesh = editor.state.mesh;
  editor.begin(null, 0); editor.cancel();
  assert.equal(editor.state.mesh, mesh);
  await edit(editor, 0, {});
  assert.equal(editor.state.mesh, mesh, 'unchanged parameters keep the accepted mesh');
  await editor.undo();
  assert.deepEqual(editor.state.features, [], 'no extra undo step for unchanged parameters');
});

test('a new edit after Undo discards only the abandoned redo branch', async () => {
  const editor = editorWithRealKernel();
  await create(editor, seed(40, 30, 20));
  await edit(editor, 0, { length: 50 });
  await editor.undo();
  await edit(editor, 0, { length: 60 });
  assert.equal(editor.state.canRedo, false);
  await editor.undo();
  assert.deepEqual(dims(editor.state.features[0]), [40, 30, 20]);
});

test('failed Apply or Undo retains accepted features, mesh, and history; retry works', async () => {
  let fail = false;
  const editor = createEditor({ evaluate: async (resolved) => {
    if (fail) throw new Error('Synthetic worker failure');
    return evaluateDocument(resolved);
  }, cancel() {} });
  await create(editor, seed(40, 30, 20));
  const accepted = editor.state.mesh;
  editor.begin(null, 0); fail = true;
  assert.equal(await editor.apply({ ...editor.state.draft, length: 50 }), false);
  assert.deepEqual(dims(editor.state.features[0]), [40, 30, 20]);
  assert.equal(editor.state.mesh, accepted);
  assert.ok(editor.state.draft);
  assert.equal(editor.state.canUndo, false, 'history is locked during a draft');
  fail = false; await editor.apply({ ...editor.state.draft, length: 50 });
  const edited = editor.state.mesh;
  fail = true;
  assert.equal(await editor.undo(), false);
  assert.deepEqual(dims(editor.state.features[0]), [50, 30, 20]);
  assert.equal(editor.state.mesh, edited);
  fail = false; await editor.undo();
  assert.deepEqual(dims(editor.state.features[0]), [40, 30, 20]);
});

test('pending Apply cannot double-commit; Cancel fences late success and late failure', async () => {
  for (const outcome of ['resolve', 'reject']) {
    const held = deferred();
    let cancelled = 0;
    const editor = createEditor({ evaluate: () => held.promise, cancel() { cancelled++; } });
    editor.begin(seed(40, 30, 20));
    const draft = editor.state.draft;
    const pending = editor.apply(draft);
    assert.equal(editor.state.pending, true);
    assert.equal(await editor.apply({ ...draft, length: 50 }), false);
    editor.cancel();
    assert.equal(cancelled, 1);
    editor.begin(seed(40, 30, 20));
    if (outcome === 'resolve') held.resolve(evaluateDocument(resolveFeatures([draft])));
    else held.reject(new Error('Synthetic late failure'));
    assert.equal(await pending, false);
    assert.deepEqual(editor.state.features, []);
    assert.ok(editor.state.draft, 'old completion must not dismiss a newer draft');
    assert.equal(editor.state.error, '');
    assert.equal(editor.state.canUndo, false);
  }
});

test('live previews retain accepted geometry and commit the whole edit as one Undo step', async () => {
  const editor = editorWithRealKernel();
  await create(editor, seed(40, 30, 20));
  const accepted = editor.state.mesh;
  editor.begin(null, 0);
  const draft = editor.state.draft;
  await editor.preview({ ...draft, length: 55 });
  await editor.preview({ ...draft, length: 55, width: 12, height: 3 });
  assert.deepEqual(dims(editor.state.draft), [55, 12, 3]);
  assert.deepEqual(dims(editor.state.features[0]), [40, 30, 20]);
  assert.equal(editor.state.mesh, accepted);
  assert.equal(volumeOf(editor.state.previewMesh), 1980);
  assert.equal(editor.state.previewFeature.plane, 'XY', 'the preview carries its resolved plane');
  assert.equal(await editor.undo(), false, 'only Enter or Escape exits a draft');
  assert.equal(await editor.redo(), false);
  await editor.apply(editor.state.draft);
  assert.equal(editor.state.previewMesh, null);
  await editor.undo();
  assert.deepEqual(dims(editor.state.features[0]), [40, 30, 20]);
  await editor.redo();
  assert.deepEqual(dims(editor.state.features[0]), [55, 12, 3]);
});

test('invalid preview, kernel refusal and Escape preserve the accepted features and history', async () => {
  const editor = editorWithRealKernel();
  await create(editor, seed(40, 30, 20));
  const accepted = editor.state.mesh;
  editor.begin(null, 0);
  const draft = editor.state.draft;
  await editor.preview({ ...draft, length: 60 });
  const validPreview = editor.state.previewMesh;
  assert.equal(await editor.preview({ ...draft, length: NaN }), false);
  assert.match(editor.state.error, /non-zero finite/);
  assert.equal(editor.state.previewMesh, validPreview);
  assert.equal(await editor.apply(editor.state.draft), false);
  assert.equal(await editor.preview({ ...draft, length: 1e-12 }), false);
  assert.notEqual(editor.state.error, '', 'a real kernel refusal must be reported');
  assert.equal(editor.state.mesh, accepted);
  await editor.preview({ ...draft, length: 65 });
  assert.equal(editor.state.error, '');
  editor.cancel();
  assert.equal(editor.state.previewMesh, null);
  assert.equal(editor.state.draft, null);
  assert.equal(editor.state.mesh, accepted);
  await editor.undo();
  assert.deepEqual(editor.state.features, [], 'cancelled previews must not add history');
});

test('preview work coalesces to the latest dimensions and shows each finished build newer than the screen', async () => {
  const jobs = [];
  let cancelled = 0;
  const editor = createEditor({ evaluate(resolved) {
    const held = deferred(); jobs.push({ resolved, ...held }); return held.promise;
  }, cancel() { cancelled++; } });
  editor.begin(seed(40, 30, 20));
  const draft = editor.state.draft;
  const first = editor.preview({ ...draft, length: 41 });
  const skipped = editor.preview({ ...draft, length: 42 });
  const latest = editor.preview({ ...draft, length: 43 });
  assert.equal(jobs.length, 1, 'only one preview calculation in flight');
  assert.equal(await skipped, false);
  jobs[0].resolve(evaluateDocument(jobs[0].resolved));
  assert.equal(await first, false, 'a superseded request reports that it was superseded');
  // The finished build of an older request is shown while the newest one is built (a drag without an instant preview).
  assert.equal(editor.state.previewFeature.length, 41, 'the finished intermediate result is shown');
  assert.equal(volumeOf(editor.state.previewMesh), 41 * 30 * 20);
  assert.equal(editor.state.previewPending, true, 'the newest request still settles the preview');
  assert.deepEqual(dims(editor.state.draft), [43, 30, 20], 'the draft stays the newest candidate');
  assert.equal(jobs.length, 2);
  assert.equal(jobs[1].resolved[0].length, 43);
  jobs[1].resolve(evaluateDocument(jobs[1].resolved));
  assert.equal(await latest, true);
  assert.equal(editor.state.previewFeature.length, 43);
  assert.equal(editor.state.previewPending, false);
  const late = editor.preview({ ...draft, length: 44 });
  editor.cancel();
  assert.equal(cancelled, 1);
  editor.begin(seed(40, 30, 20));
  jobs[2].resolve(evaluateDocument(jobs[2].resolved));
  assert.equal(await late, false);
  assert.equal(editor.state.previewMesh, null);
  assert.deepEqual(dims(editor.state.draft), [40, 30, 20]);
  assert.equal(editor.state.previewPending, false);
});

test('an older build finishing after a newer one is on screen is not shown over it', async () => {
  const jobs = [];
  const editor = createEditor({ evaluate(resolved) {
    const held = deferred(); jobs.push({ resolved, ...held }); return held.promise;
  }, cancel() {} });
  editor.begin(seed(40, 30, 20));
  const feature = (length) => ({ ...editor.state.draft, length });
  const shownA = editor.preview(feature(41));
  jobs[0].resolve({ tag: 41 });
  assert.equal(await shownA, true);
  // 42 is built; going back to 41 (on screen) asks for nothing and the late 42 result does not replace it.
  const running = editor.preview(feature(42));
  assert.equal(jobs.length, 2);
  const back = editor.preview(feature(41));
  assert.equal(await back, true, 'the candidate on screen answers at once');
  assert.equal(jobs.length, 2, 'no build for the candidate already on screen');
  assert.equal(editor.state.previewPending, false);
  jobs[1].resolve({ tag: 42 });
  assert.equal(await running, false);
  assert.equal(editor.state.previewMesh.tag, 41, 'an older request never replaces a newer picture');
  assert.equal(editor.state.previewFeature.length, 41);
  assert.equal(jobs.length, 2);
});

test('a request identical to the newest one or to the one on screen asks the kernel for nothing', async () => {
  const jobs = [];
  const editor = createEditor({ evaluate(resolved) {
    const held = deferred(); jobs.push({ resolved, ...held }); return held.promise;
  }, cancel() {} });
  editor.begin(seed(40, 30, 20));
  const feature = (length) => ({ ...editor.state.draft, length });
  const lengths = () => jobs.map((job) => job.resolved[0].length);
  const a = editor.preview(feature(41));
  const again = editor.preview(feature(41));
  assert.deepEqual(lengths(), [41], 'the same candidate while it is being built starts nothing');
  const queued = editor.preview(feature(42));
  const queuedAgain = editor.preview(feature(42));
  assert.deepEqual(lengths(), [41]);
  // Back to the candidate in flight: the queued one is dropped unbuilt and the build in flight answers for the newest request.
  const backToFirst = editor.preview(feature(41));
  assert.equal(await queued, false);
  assert.equal(await queuedAgain, false, 'every caller of a dropped request hears it was superseded');
  jobs[0].resolve({ tag: 41 });
  assert.equal(await backToFirst, true);
  assert.equal(await again, true, 'callers of the same request share its answer');
  assert.equal(await a, true);
  assert.equal(editor.state.previewPending, false);
  assert.deepEqual(lengths(), [41], 'the dropped request was never built');
  assert.equal(await editor.preview(feature(41)), true, 'the candidate on screen answers at once');
  assert.deepEqual(lengths(), [41]);
  // Quiet requests share builds only with quiet requests (their answers have another shape).
  const quiet = editor.preview(feature(43), { quiet: true });
  const loud = editor.preview(feature(43));
  assert.deepEqual(lengths(), [41, 43]);
  jobs[1].resolve({ tag: 43 });
  assert.deepEqual(await quiet, { ok: true, stale: true, error: '' }, 'the superseded quiet build was shown and reports it was superseded');
  assert.equal(editor.state.previewMesh.tag, 43);
  assert.equal(editor.state.previewPending, true);
  assert.deepEqual(lengths(), [41, 43, 43]);
  jobs[2].resolve({ tag: 43 });
  assert.equal(await loud, true);
  assert.equal(editor.state.previewPending, false);
});

test('results of a cancelled command, a discarded preview or an ended session are never shown', async () => {
  const jobs = [];
  const editor = createEditor({ evaluate(resolved) {
    const held = deferred(); jobs.push({ resolved, ...held }); return held.promise;
  }, cancel() {} });
  editor.begin(seed(40, 30, 20));
  const old = editor.preview({ ...editor.state.draft, length: 41 });
  editor.preview({ ...editor.state.draft, length: 42 });
  editor.cancel();
  editor.begin(seed(40, 30, 20));
  jobs[0].resolve({ tag: 41 });
  assert.equal(await old, false);
  assert.equal(editor.state.previewMesh, null, 'a build of the cancelled command is not shown in the next one');
  assert.equal(editor.state.previewFeature, null);
  assert.equal(jobs.length, 1, 'the request queued in the cancelled command is never built');
  const discarded = editor.preview({ ...editor.state.draft, length: 50 });
  editor.discardPreview();
  const next = editor.preview({ ...editor.state.draft, length: 51 });
  jobs[1].resolve({ tag: 50 });
  assert.equal(await discarded, false);
  assert.equal(editor.state.previewMesh, null, 'a build that started before a discard is not shown');
  jobs[2].resolve({ tag: 51 });
  assert.equal(await next, true);
  assert.equal(editor.state.previewMesh.tag, 51);
  // Apply evaluates the candidate it is given, not the preview on screen.
  const late = editor.preview({ ...editor.state.draft, length: 52 });
  const applied = editor.apply({ ...editor.state.draft, length: 53 });
  jobs[3].resolve({ tag: 52 });
  assert.equal(await late, false);
  assert.equal(jobs[4].resolved[0].length, 53);
  jobs[4].resolve({ volume: 1 });
  assert.equal(await applied, true);
  assert.equal(editor.state.features[0].length, 53);
  assert.equal(editor.state.previewMesh, null);
});

test('discardPreview keeps the in-flight build and coalesces rapid replacements', async () => {
  const jobs = [];
  const editor = createEditor({ evaluate(resolved) {
    const held = deferred(); jobs.push({ resolved, ...held }); return held.promise;
  }, cancel() {} });
  editor.begin(seed(40, 30, 20));
  const feature = (length) => ({ ...editor.state.draft, length });
  const lengths = () => jobs.map((job) => job.resolved[0].length);

  const first = editor.preview(feature(41));
  editor.discardPreview();
  assert.equal(editor.state.previewMesh, null);
  assert.equal(editor.state.previewFeature, null);
  assert.equal(editor.state.previewPending, false, 'discard clears the shown preview and leaves the panel idle');
  assert.equal(editor.state.error, '');
  assert.equal(editor.state.pending, false);
  assert.ok(editor.state.draft, 'the edit session stays open');
  const skippedA = editor.preview(feature(42));
  editor.discardPreview();
  const skippedB = editor.preview(feature(48));
  editor.discardPreview();
  const latest = editor.preview(feature(43));
  assert.deepEqual(lengths(), [41], 'rapid discardPreview()+preview() leaves the original evaluation running');
  assert.equal(editor.state.previewPending, true);
  assert.deepEqual(dims(editor.state.draft), [43, 30, 20], 'the newest candidate is remembered while it waits');
  assert.equal(await skippedA, false, 'an intermediate candidate is dropped');
  assert.equal(await skippedB, false, 'an intermediate candidate is dropped');

  jobs[0].resolve({ tag: 41 });
  assert.equal(await first, false);
  assert.equal(editor.state.previewMesh, null, 'stale success does not publish');
  assert.equal(editor.state.previewFeature, null);
  assert.equal(editor.state.error, '');
  assert.equal(editor.state.previewPending, true, 'stale success does not clear newer pending state');
  assert.deepEqual(lengths(), [41, 43], 'the newest candidate runs after the old build finishes');

  jobs[1].resolve({ tag: 43 });
  assert.equal(await latest, true);
  assert.equal(editor.state.previewMesh.tag, 43);
  assert.equal(editor.state.previewFeature.length, 43);
  assert.equal(editor.state.previewPending, false);

  const stale = editor.preview(feature(44));
  editor.discardPreview();
  const afterError = editor.preview(feature(45));
  assert.deepEqual(lengths(), [41, 43, 44]);
  jobs[2].reject(new Error('stale worker failure'));
  assert.equal(await stale, false);
  assert.equal(editor.state.error, '', 'stale failure does not surface');
  assert.equal(editor.state.previewMesh, null, 'stale failure does not publish');
  assert.equal(editor.state.previewPending, true, 'stale failure does not clear newer pending state');
  assert.deepEqual(lengths(), [41, 43, 44, 45], 'the newest candidate runs after a stale failure');
  jobs[3].resolve({ tag: 45 });
  assert.equal(await afterError, true);
  assert.equal(editor.state.previewMesh.tag, 45);
  assert.equal(editor.state.error, '');
});

test('Cancel still cancels a preview discardPreview left in flight', async () => {
  const jobs = [];
  let cancelled = 0;
  const editor = createEditor({ evaluate(resolved) {
    const held = deferred(); jobs.push({ resolved, ...held }); return held.promise;
  }, cancel() { cancelled++; } });
  editor.begin(seed(40, 30, 20));
  const alone = editor.preview({ ...editor.state.draft, length: 46 });
  editor.discardPreview();
  editor.cancel();
  assert.equal(cancelled, 1, 'Cancel still cancels the evaluation discardPreview left in flight');
  assert.equal(editor.state.draft, null);
  assert.equal(editor.state.previewPending, false);
  assert.equal(editor.state.previewMesh, null);
  jobs[0].resolve({ tag: 46 });
  assert.equal(await alone, false);
  assert.equal(jobs.length, 1, 'a late result after Cancel does not start another build');
  assert.equal(editor.state.error, '');
  assert.equal(editor.state.previewMesh, null);

  editor.begin(seed(10, 10, 10));
  const running = editor.preview({ ...editor.state.draft, length: 70 });
  editor.discardPreview();
  const queued = editor.preview({ ...editor.state.draft, length: 71 });
  assert.equal(jobs.length, 2, 'the replacement stays queued behind the in-flight preview');
  editor.cancel();
  assert.equal(cancelled, 2);
  assert.equal(editor.state.draft, null);
  assert.equal(editor.state.previewPending, false);
  jobs[1].resolve({ tag: 70 });
  assert.equal(await running, false);
  assert.equal(await queued, false);
  assert.equal(jobs.length, 2, 'Cancel does not dispatch the candidate queued after discardPreview');
  assert.equal(editor.state.previewMesh, null);
  assert.equal(editor.state.error, '');
});

test('Enter still supersedes a preview left in flight by discardPreview', async () => {
  for (const unchanged of [false, true]) {
    const jobs = [];
    const editor = createEditor({ evaluate(resolved) {
      const held = deferred(); jobs.push({ resolved, ...held }); return held.promise;
    }, cancel() {} });
    editor.begin(seed(40, 30, 20));
    const created = editor.apply(editor.state.draft);
    jobs[0].resolve({ volume: 24000 });
    assert.equal(await created, true);

    editor.begin(null, 0);
    const stale = editor.preview({ ...editor.state.draft, length: 45 });
    editor.discardPreview();
    const queued = editor.preview({ ...editor.state.draft, length: 46 });
    assert.equal(jobs.length, 2, 'the replacement waits for the in-flight preview');
    const applied = editor.apply({ ...editor.state.draft, length: unchanged ? 40 : 50 });
    assert.equal(jobs.length, unchanged ? 2 : 3, 'Enter dispatches without waiting for the discarded preview');
    assert.equal(jobs.some((job) => job.resolved[0].length === 46), false, 'the queued candidate is not evaluated');
    assert.equal(await queued, false);
    if (!unchanged) {
      assert.equal(editor.state.pending, true);
      jobs[1].reject(new Error('obsolete preview failure'));
      assert.equal(await stale, false);
      assert.equal(editor.state.error, '', 'a superseded preview failure stays fenced during Enter');
      assert.equal(editor.state.pending, true, 'the commit stays pending until its own evaluation finishes');
      jobs[2].resolve({ volume: 30000 });
    }
    assert.equal(await applied, true);
    assert.equal(editor.state.features[0].length, unchanged ? 40 : 50);
    assert.equal(editor.state.previewMesh, null);
    assert.equal(editor.state.draft, null);
    assert.equal(editor.state.error, '');

    editor.begin(null, 0);
    const before = jobs.length;
    const next = editor.preview({ ...editor.state.draft, length: 60 });
    assert.equal(jobs.length, before + 1, 'the next edit is not blocked by the superseded preview');
    jobs[jobs.length - 1].resolve({ tag: 60 });
    assert.equal(await next, true);
    const current = editor.state.previewMesh;
    if (unchanged) {
      jobs[1].reject(new Error('obsolete preview failure'));
      assert.equal(await stale, false);
    }
    assert.equal(editor.state.error, '');
    assert.equal(editor.state.previewMesh, current, 'a late superseded failure does not clear the newer preview');
    assert.equal(current.tag, 60);
    editor.cancel();
  }
});

test('Enter supersedes a delayed preview without blocking the next edit session', async () => {
  for (const unchanged of [false, true]) {
    const held = deferred();
    let hold = false;
    let calls = 0;
    const editor = createEditor({ evaluate(resolved) {
      calls++;
      if (hold) { hold = false; return held.promise; }
      return Promise.resolve(evaluateDocument(resolved));
    }, cancel() {} });
    await create(editor, seed(40, 30, 20));
    editor.begin(null, 0); hold = true;
    const draft = editor.state.draft;
    const oldPreview = editor.preview({ ...draft, length: 45 });
    await editor.apply({ ...draft, length: unchanged ? 40 : 50 });
    editor.begin(null, 0);
    const before = calls;
    const nextPreview = editor.preview({ ...editor.state.draft, length: 60 });
    assert.equal(calls, before + 1, 'a superseded preview must not block the next transaction');
    await nextPreview;
    const current = editor.state.previewMesh;
    held.reject(new Error('Synthetic obsolete preview failure'));
    assert.equal(await oldPreview, false);
    assert.equal(editor.state.error, '');
    assert.equal(editor.state.previewMesh, current);
    editor.cancel();
    assert.equal(editor.state.features[0].length, unchanged ? 40 : 50);
  }
});

test('Join and Cut preview the combined result and are refused cleanly when they cannot apply', async () => {
  const editor = editorWithRealKernel();
  await create(editor, seed(20, 20, 10));
  editor.begin(seed(10, 10, 10, { operation: 'join', placement: { face: { feature: 'f1', normal: '+z' } } }));
  const draft = editor.state.draft;
  await editor.preview(draft);
  assert.equal(volumeOf(editor.state.previewMesh), 5000, 'a joined box adds to the body');
  assert.equal(editor.state.previewMesh.bodies.length, 1);
  await editor.preview({ ...draft, operation: 'new' });
  assert.equal(editor.state.previewMesh.bodies.length, 2, 'switching to New Body keeps it separate');
  await editor.preview({ ...draft, operation: 'cut', placement: { face: { feature: 'f1', normal: '+z' } }, height: -4 });
  assert.equal(volumeOf(editor.state.previewMesh), 4000 - 400);
  assert.equal(await editor.preview({ ...draft, operation: 'join', u: 500 }), false);
  assert.match(editor.state.error, /Join needs the new shape to touch/);
  assert.equal(await editor.apply({ ...draft, operation: 'join', u: 500 }), false, 'apply re-checks through the kernel');
  assert.deepEqual(editor.state.features.map(({ id }) => id), ['f1'], 'a refused Join adds no history');
});

test('editing an earlier feature carries dependents and retains broken later features for repair', async () => {
  const editor = editorWithRealKernel();
  await create(editor, seed(20, 20, 10));
  await create(editor, seed(10, 10, 4, { operation: 'join', placement: { face: { feature: 'f1', normal: '+z' } } }));
  assert.equal(editor.state.mesh.vertices.filter((_, i) => i % 3 === 2).reduce((m, z) => Math.max(m, z), 0), 14);
  assert.equal(await edit(editor, 0, { height: 30 }), true);
  assert.equal(editor.state.mesh.vertices.filter((_, i) => i % 3 === 2).reduce((m, z) => Math.max(m, z), 0), 34, 'the joined box rides up with the face it sits on');
  assert.equal(editor.state.features.length, 2);
  // A stranded downstream Join stays in the timeline as a repairable error.
  const before = structuredClone(editor.state.features);
  editor.begin(null, 0);
  assert.equal(await editor.apply({ ...editor.state.draft, u: 500 }), true);
  assert.equal(editor.state.features[0].u, 500);
  assert.equal(editor.state.featureStates[1].status, 'error');
  assert.match(editor.state.featureStates[1].error, /Join needs the new shape to touch/);
  assert.equal(editor.state.mesh.volume, 12000, 'the valid edited base remains visible');
  await editor.undo();
  assert.deepEqual(editor.state.features, before, 'Undo restores both recipes and heals the Join');
  assert.equal(editor.state.featureStates[1].status, 'active');
  editor.begin(null, 1);
  assert.equal(await editor.apply({ ...editor.state.draft, u: 900 }), false, 'the edited step itself must be valid');
  editor.cancel();
  assert.deepEqual(editor.state.features, before);
  await editor.undo();
  assert.equal(editor.state.features[0].height, 10, 'Undo returns to the state before the height edit');
});

test('a quiet preview: a refusal sets no error, keeps the last good preview and draft, and says so to its caller', async () => {
  const editor = editorWithRealKernel();
  assert.equal(await create(editor, seed(40, 30, 20)), true);
  const edge = editor.state.mesh.edges.find((item) => item.curve === 'LINE' && item.a[2] === 20 && item.b[2] === 20);
  const round = (size) => ({ type: 'round', body: 'f1', edges: [{ a: edge.a, m: edge.m, b: edge.b }], kind: 'fillet', size });
  assert.equal(editor.begin(round(2)), true);
  const id = editor.state.draft.id;
  assert.deepEqual(await editor.preview({ ...round(2), id }, { quiet: true }), { ok: true, stale: false, error: '' });
  const good = editor.state.previewMesh;
  assert.ok(good.volume < 24000);
  // 50 mm does not fit a 30 × 20 face: refused by the kernel, quietly.
  const refused = await editor.preview({ ...round(50), id }, { quiet: true });
  assert.equal(refused.ok, false);
  assert.equal(refused.stale, false);
  assert.match(refused.error, /round|fillet|radius|large/i);
  assert.equal(editor.state.error, '', 'no error is shown');
  assert.equal(editor.state.previewMesh, good, 'the last good preview stays');
  assert.equal(editor.state.previewFeature.size, 2);
  assert.equal(editor.state.draft.size, 2, 'the draft stays the feature on screen');
  // A recipe that does not validate is refused quietly too.
  assert.deepEqual(await editor.preview({ ...round(Number.NaN), id }, { quiet: true }).then((r) => [r.ok, r.stale, Boolean(r.error)]), [false, false, true]);
  assert.equal(editor.state.error, '');
  // A request superseded by a newer one is stale, not refused.
  const first = editor.preview({ ...round(3), id }, { quiet: true });
  const second = editor.preview({ ...round(4), id }, { quiet: true });
  const third = editor.preview({ ...round(5), id }, { quiet: true });
  assert.deepEqual(await second, { ok: false, stale: true, error: '' }, 'dropped before it was built: nothing to say');
  assert.equal((await third).ok, true);
  assert.deepEqual(await first, { ok: true, stale: true, error: '' }, 'superseded but built: it fitted');
  assert.equal(editor.state.previewFeature.size, 5);
  // A superseded request the kernel refused says so (with no error on screen): a drag faster than the kernel still learns it.
  const tooLarge = editor.preview({ ...round(50), id }, { quiet: true });
  const fits = editor.preview({ ...round(2.5), id }, { quiet: true });
  const outrun = await tooLarge;
  assert.equal(outrun.ok, false);
  assert.equal(outrun.stale, true);
  assert.ok(outrun.error, 'the kernel\'s reason');
  assert.equal(editor.state.error, '');
  assert.equal((await fits).ok, true);
  assert.equal(editor.state.previewFeature.size, 2.5);
  // The same refusal asked out loud shows the kernel's reason, as a typed size does.
  assert.equal(await editor.preview({ ...round(50), id }), false);
  assert.notEqual(editor.state.error, '');
});

test('a refused quiet preview leaves the draft at the preview on screen, not at a request that was never shown', async () => {
  const editor = editorWithRealKernel();
  assert.equal(await create(editor, seed(40, 30, 20)), true);
  const edge = editor.state.mesh.edges.find((item) => item.curve === 'LINE' && item.a[2] === 20 && item.b[2] === 20);
  const round = (size) => ({ type: 'round', body: 'f1', edges: [{ a: edge.a, m: edge.m, b: edge.b }], kind: 'fillet', size });
  assert.equal(editor.begin(round(2)), true);
  const id = editor.state.draft.id;
  assert.equal((await editor.preview({ ...round(2), id }, { quiet: true })).ok, true);
  // A drag outruns the kernel: 50 mm is being built when 60 mm is asked for, so 60 waits. Both are refused (neither fits the 30 x 20
  // face); 60 is the newest request, so its refusal settles the preview. Asked while 50 was the draft, it used to put the draft back
  // to 50, a size never shown, while the screen still showed 2 mm (Fillet's hold at the largest size that fits then left the draft
  // at the dragged size: the draft, the preview and the panel disagreed).
  const first = editor.preview({ ...round(50), id }, { quiet: true });
  const second = editor.preview({ ...round(60), id }, { quiet: true });
  assert.deepEqual([(await first).ok, (await first).stale], [false, true]);
  assert.deepEqual([(await second).ok, (await second).stale], [false, false]);
  assert.equal(editor.state.previewPending, false);
  assert.equal(editor.state.error, '');
  assert.equal(editor.state.previewFeature.size, 2);
  assert.equal(editor.state.draft.size, 2, 'the draft is the feature on screen');
  // Nothing on screen yet (a refused first request): the draft goes back to what it was before the refused request.
  editor.discardPreview();
  const third = editor.preview({ ...round(50), id }, { quiet: true });
  const fourth = editor.preview({ ...round(60), id }, { quiet: true });
  await Promise.all([third, fourth]);
  assert.equal(editor.state.previewFeature, null);
  assert.equal(editor.state.draft.size, 2, 'with nothing on screen, the draft before the refused requests');
});

test('a quiet request refused before any build settles the preview: an older build still running is not shown over it', async () => {
  const editor = editorWithRealKernel();
  assert.equal(await create(editor, seed(40, 30, 20)), true);
  const edge = editor.state.mesh.edges.find((item) => item.curve === 'LINE' && item.a[2] === 20 && item.b[2] === 20);
  const round = (size) => ({ type: 'round', body: 'f1', edges: [{ a: edge.a, m: edge.m, b: edge.b }], kind: 'fillet', size });
  assert.equal(editor.begin(round(2)), true);
  const id = editor.state.draft.id;
  assert.equal((await editor.preview({ ...round(2), id }, { quiet: true })).ok, true);
  // 2 mm on screen; 3 mm is being built when a size that does not validate is asked for: refused at once, the draft goes back to
  // 2 mm. The 3 mm build that finishes afterwards is older than that settled request and is not shown (it used to be, newer than the
  // screen, leaving the draft at 2 mm while the screen showed 3 mm).
  const building = editor.preview({ ...round(3), id }, { quiet: true });
  const refused = await editor.preview({ ...round(Number.NaN), id }, { quiet: true });
  assert.deepEqual([refused.ok, refused.stale, Boolean(refused.error)], [false, false, true]);
  assert.equal(editor.state.draft.size, 2);
  assert.deepEqual(await building, { ok: false, stale: true, error: '' }, 'superseded, and not shown');
  assert.equal(editor.state.previewPending, false);
  assert.equal(editor.state.previewFeature.size, 2, 'the screen stays at the settled preview');
  assert.equal(editor.state.draft.size, 2, 'the draft is the feature on screen');
});

test('a quiet request refused while a normal request is unsettled and nothing is on screen puts the draft back to before both', async () => {
  const editor = editorWithRealKernel();
  assert.equal(await create(editor, seed(40, 30, 20)), true);
  const edge = editor.state.mesh.edges.find((item) => item.curve === 'LINE' && item.a[2] === 20 && item.b[2] === 20);
  const round = (size) => ({ type: 'round', body: 'f1', edges: [{ a: edge.a, m: edge.m, b: edge.b }], kind: 'fillet', size });
  assert.equal(editor.begin(round(2)), true);
  const id = editor.state.draft.id;
  assert.equal(editor.state.previewFeature, null, 'nothing on screen yet');
  // A typed 3 mm (a normal request) is being built when a drag asks quietly for a size that does not validate. Neither is ever
  // shown: the draft goes back to 2 mm, not to the 3 mm that was only asked for.
  const typed = editor.preview({ ...round(3), id });
  const refused = await editor.preview({ ...round(Number.NaN), id }, { quiet: true });
  assert.equal(refused.ok, false);
  assert.equal(await typed, false, 'superseded');
  assert.equal(editor.state.previewFeature, null);
  assert.equal(editor.state.draft.size, 2, 'the draft before the unsettled requests');
});

test('only a new or changed round is evaluated as edited (the stricter Fillet / Chamfer checks); other steps\' options are unchanged', async () => {
  const asked = [];
  const editor = createEditor({ evaluate: async (resolved, options) => { asked.push(options ?? {}); return evaluateDocument(resolved); }, cancel() {} });
  const edited = () => asked.splice(0).map((options) => options.edited ?? null);
  assert.equal(editor.begin(seed(40, 30, 20)), true);
  await editor.preview({ ...editor.state.draft, length: 50 });
  assert.equal(await editor.apply({ ...editor.state.draft, length: 50 }), true);
  assert.deepEqual(asked.splice(0).at(-1), { accepted: true }, 'a box\'s commit is asked as before');
  // A fillet on the box's top front edge, stored with its name.
  const edge = editor.state.mesh.edges.find((item) => item.m[1] === 0 && item.m[2] === 20);
  const reference = { a: edge.a, m: edge.m, b: edge.b, d: edge.d, name: edge.name };
  assert.ok(reference.name, 'the edge has a name');
  assert.equal(editor.begin({ type: 'round', body: 'f1', kind: 'fillet', size: 1, edges: [reference] }), true);
  await editor.preview({ ...editor.state.draft, size: 2 });
  assert.deepEqual(edited(), [['f2']], 'a new round');
  assert.equal(await editor.apply({ ...editor.state.draft, size: 2 }), true);
  assert.deepEqual(edited(), [['f2']], 'Apply of a new round');
  // Re-edited unchanged, or with its edge only found again where an earlier step moved it: rebuilt, not edited.
  assert.equal(editor.begin(null, 1), true);
  const round = editor.state.draft;
  await editor.preview({ ...round });
  assert.deepEqual(edited(), [null]);
  editor.cancel();
  assert.equal(await editor.changeParameters({ features: [{ ...editor.state.features[0], height: 25 }, editor.state.features[1]] }), true);
  assert.deepEqual(edited(), [null], 'a box resized through Change Parameters');
  // As the panel's reference refresh does: the same named edge, found again 5 higher.
  assert.equal(editor.begin(null, 1), true);
  const up = (point) => [point[0], point[1], point[2] + 5];
  const refreshed = { ...editor.state.draft, edges: editor.state.draft.edges.map((item) => ({ ...item, a: up(item.a), m: up(item.m), b: up(item.b) })) };
  assert.notDeepEqual(refreshed.edges[0].m, editor.state.draft.edges[0].m);
  await editor.preview(refreshed);
  assert.deepEqual(edited(), [null], 'only the references refreshed');
  assert.equal(await editor.apply(refreshed), true);
  assert.deepEqual(edited(), [null], 'Apply of the refreshed references');
  assert.equal(editor.begin(null, 1), true);
  await editor.preview({ ...editor.state.draft, size: 3 });
  assert.deepEqual(edited(), [['f2']], 'a re-edit with a new size');
  editor.cancel();
  // Change Parameters resizing the round: an edited round.
  assert.equal(await editor.changeParameters({ features: [editor.state.features[0], { ...editor.state.features[1], size: 1.5 }] }), true);
  assert.deepEqual(edited(), [['f2']]);
  assert.equal(await editor.undo(), true);
  assert.deepEqual(edited(), [null], 'Undo rebuilds');
  // A round whose size is a user parameter: changing the parameter resizes it, which is an edit; another parameter's is not.
  const metadata = { parameters: { user: [{ name: 'r', unit: 'mm', expression: '2 mm' }, { name: 'h', unit: 'mm', expression: '25 mm' }] } };
  const [box, fillet] = editor.state.features;
  assert.equal((await editor.load({ features: [{ ...box, expressions: { height: 'h' } }, { ...fillet, expressions: { size: 'r' } }], metadata })).ok, true);
  asked.splice(0);
  const setUser = (name, expression) => editor.changeParameters(editUserParameters(editor.state.features, editor.state.metadata, { type: 'update', name, changes: { expression } }));
  assert.equal(await setUser('r', '2.5 mm'), true, editor.state.error);
  assert.equal(editor.state.features[1].size, 2.5);
  assert.deepEqual(edited(), [['f2']], 'a round resized by its parameter');
  assert.equal(await setUser('h', '24 mm'), true, editor.state.error);
  assert.deepEqual(edited(), [null], 'a parameter only the box uses');
});
