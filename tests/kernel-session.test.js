import assert from 'node:assert/strict';
import { before, test } from 'node:test';
import { readFile } from 'node:fs/promises';
import * as kernel from '../src/kernel.js';
import { resolveFeatures } from '../src/document.js';
import { createEditor } from '../src/editor.js';

before(async () => kernel.initializeKernel({ wasmBinary: await readFile(new URL(import.meta.resolve('replicad-opencascadejs/wasm'))) }));

// f1 (the prefix) and f2 (the edited step) are separate bodies; f3 cuts through f2 and f4 is a later body: both must replay.
const prefix = { id: 'f1', type: 'box', operation: 'new', placement: { origin: 'XY' }, u: 0, v: 0, length: 30, width: 20, height: 25 };
const edited = { id: 'f2', type: 'cylinder', operation: 'new', placement: { origin: 'XY' }, u: 60, v: 0, diameter: 16, height: 10 };
const cut = { id: 'f3', type: 'cylinder', operation: 'cut', placement: { origin: 'XY' }, u: 60, v: 0, diameter: 4, height: 60 };
const later = { id: 'f4', type: 'box', operation: 'new', placement: { origin: 'XY' }, u: -40, v: 0, length: 5, width: 5, height: 5 };
const documentWith = (height) => [prefix, { ...edited, height }, cut, later];
// The independent reference replay is not counted.
let paused = false;
const fresh = (features) => { paused = true; try { return kernel.evaluateDocument(resolveFeatures(features)); } finally { paused = false; } };

// Counts each primitive builder call by feature id: a prefix rebuild shows up as another f1 build.
function counting() {
  const originals = { box: kernel.BUILDERS.box, cylinder: kernel.BUILDERS.cylinder };
  const builds = new Map();
  for (const type of Object.keys(originals)) kernel.BUILDERS[type] = (feature, ...rest) => { if (!paused) builds.set(feature.id, (builds.get(feature.id) ?? 0) + 1); return originals[type](feature, ...rest); };
  return { builds, take() { const row = Object.fromEntries(builds); builds.clear(); return row; }, restore() { Object.assign(kernel.BUILDERS, originals); } };
}

// Checkpoints and sessions alone (stepReuse: false), except the second test, which shows step reuse (step-reuse.js).
test('without a session every preview of an earlier step rebuilds the whole prefix (the behaviour the session replaces)', () => {
  const count = counting();
  const evaluator = kernel.createDocumentEvaluator({ stepReuse: false });
  try {
    evaluator.evaluate(resolveFeatures(documentWith(10)));
    count.take();
    for (const height of [11, 12, 13]) {
      evaluator.evaluate(resolveFeatures(documentWith(height)));
      assert.equal(count.take().f1, 1, 'the end-prefix lies after the edited step, so f1 is built again');
    }
  } finally { count.restore(); evaluator.dispose(); }
});

test('with step reuse, with or without a session, only the edited step and the cut through it build again', () => {
  const count = counting();
  const evaluator = kernel.createDocumentEvaluator();
  try {
    evaluator.evaluate(resolveFeatures(documentWith(10)));
    count.take();
    for (const [height, options] of [[11, {}], [12, {}], [13, { session: { id: 'e1', before: 'f2' } }], [14, { session: { id: 'e1', before: 'f2' } }]]) {
      assert.deepEqual(evaluator.evaluate(resolveFeatures(documentWith(height)), options), fresh(documentWith(height)));
      assert.deepEqual(count.take(), { f2: 1, f3: 1 }, 'f1 and the later block f4 are reused');
    }
  } finally { count.restore(); evaluator.dispose(); }
});

test('a session keeps the edited step\'s exact input and replays the step and everything after it', () => {
  const count = counting();
  const evaluator = kernel.createDocumentEvaluator({ stepReuse: false });
  const session = { id: 'e1', before: 'f2' };
  try {
    evaluator.evaluate(resolveFeatures(documentWith(10)));
    count.take();
    const first = evaluator.evaluate(resolveFeatures(documentWith(11)), { session });
    assert.deepEqual(count.take(), { f1: 1, f2: 1, f3: 1, f4: 1 }, 'the first session preview still has nothing to reuse');
    assert.deepEqual(evaluator.retained().session, { id: 'e1', length: 1 });
    assert.deepEqual(first, fresh(documentWith(11)));
    for (const height of [12, 13, 14, 12.5]) {
      const mesh = evaluator.evaluate(resolveFeatures(documentWith(height)), { session });
      assert.deepEqual(count.take(), { f2: 1, f3: 1, f4: 1 }, 'f1 is reused; the edited step and both later steps replay');
      assert.deepEqual(mesh, fresh(documentWith(height)));
    }
    // Returned picking records are the caller's: changing them cannot reach the retained input.
    const mesh = evaluator.evaluate(resolveFeatures(documentWith(15)), { session });
    mesh.faces[0].bounds.min[0] = 999; mesh.edges[0].points[0] = 999; mesh.vertices[0] = 999;
    assert.deepEqual(evaluator.evaluate(resolveFeatures(documentWith(16)), { session }), fresh(documentWith(16)));
    assert.deepEqual(evaluator.evaluate(resolveFeatures(documentWith(15)), { session }), fresh(documentWith(15)));
  } finally { count.restore(); evaluator.dispose(); }
});

test('every hit is an exact key-prefix match: a changed earlier step is rebuilt, not served from the session', () => {
  const count = counting();
  const evaluator = kernel.createDocumentEvaluator();
  const session = { id: 'e1', before: 'f2' };
  try {
    evaluator.evaluate(resolveFeatures(documentWith(11)), { session });
    evaluator.evaluate(resolveFeatures(documentWith(12)), { session });
    count.take();
    const changed = [{ ...prefix, length: 33 }, { ...edited, height: 13 }, cut, later];
    assert.deepEqual(evaluator.evaluate(resolveFeatures(changed), { session }), fresh(changed));
    assert.equal(count.take().f1, 1, 'a different f1 cannot match the retained input');
    assert.deepEqual(evaluator.evaluate(resolveFeatures(documentWith(14)), { session }), fresh(documentWith(14)));
  } finally { count.restore(); evaluator.dispose(); }
});

test('a failed evaluation keeps the session input and the failed step\'s input, never a result, and retries reuse them', () => {
  const count = counting();
  const evaluator = kernel.createDocumentEvaluator();
  const session = { id: 'e1', before: 'f2' };
  const broken = (height) => [prefix, { ...edited, height }, { ...cut, operation: 'join', u: 400 }, later];
  try {
    assert.throws(() => evaluator.evaluate(resolveFeatures(broken(11)), { session }), /Join needs/);
    assert.deepEqual(evaluator.retained().session, { id: 'e1', length: 1 }, 'the session input is exact even though a later step failed');
    assert.deepEqual(evaluator.retained().checkpoints, [2], 'so is the failed step\'s input; no result is published');
    // The editor's retry omits the failing step; it resumes from the failed step's input.
    count.take();
    assert.deepEqual(evaluator.evaluate(resolveFeatures([prefix, { ...edited, height: 11 }, later]), { session }), fresh([prefix, { ...edited, height: 11 }, later]));
    assert.deepEqual(count.take(), { f4: 1 }, 'only the step after the failed one replays');
    assert.deepEqual(evaluator.retained().session, { id: 'e1', length: 1 });
    count.take();
    assert.throws(() => evaluator.evaluate(resolveFeatures(broken(12)), { session }), /Join needs/);
    assert.equal(count.take().f1, undefined, 'the failing attempt replays from the retained input');
    assert.deepEqual(evaluator.retained().session, { id: 'e1', length: 1 }, 'and does not discard it');
    assert.throws(() => evaluator.evaluate(resolveFeatures([prefix, { ...edited, height: 0 }, later]), { session }), /non-zero|OCCT/);
    assert.deepEqual(evaluator.evaluate(resolveFeatures([prefix, { ...edited, height: 12 }, later]), { session }), fresh([prefix, { ...edited, height: 12 }, later]));
    assert.equal(count.take().f1, undefined);
  } finally { count.restore(); evaluator.dispose(); }
});

test('endSession, a new session, dispose and the last step bound what a session retains', () => {
  const evaluator = kernel.createDocumentEvaluator();
  try {
    evaluator.evaluate(resolveFeatures(documentWith(11)), { session: { id: 'e1', before: 'f2' } });
    evaluator.endSession('e0');
    assert.deepEqual(evaluator.retained().session, { id: 'e1', length: 1 }, 'another session id is ignored');
    evaluator.endSession('e1');
    assert.equal(evaluator.retained().session, null);
    evaluator.evaluate(resolveFeatures(documentWith(12)), { session: { id: 'e2', before: 'f2' } });
    evaluator.evaluate(resolveFeatures(documentWith(13)), { session: { id: 'e3', before: 'f3' } });
    assert.deepEqual(evaluator.retained().session, { id: 'e3', length: 2 }, 'a new session replaces the old one');
    evaluator.evaluate(resolveFeatures(documentWith(13)));
    assert.deepEqual(evaluator.retained().session, { id: 'e3', length: 2 }, 'evaluations outside the session may use it but do not end it');
    // The last step and the first step need no session checkpoint (the end-prefix / nothing to keep).
    evaluator.evaluate(resolveFeatures(documentWith(14)), { session: { id: 'e4', before: 'f4' } });
    assert.equal(evaluator.retained().session, null);
    evaluator.evaluate(resolveFeatures(documentWith(14)), { session: { id: 'e5', before: 'f1' } });
    assert.equal(evaluator.retained().session, null);
    evaluator.evaluate(resolveFeatures(documentWith(15)), { session: { id: 'e6', before: 'f2' } });
    evaluator.dispose();
    assert.deepEqual(evaluator.retained(), { checkpoints: [], session: null });
    assert.deepEqual(evaluator.evaluate(resolveFeatures(documentWith(15))), fresh(documentWith(15)));
  } finally { evaluator.dispose(); }
});

// The editor drives the session: previews and Apply of an accepted step carry it, Apply and Cancel end it.
function recordingKernel() {
  const evaluator = kernel.createDocumentEvaluator();
  const log = [];
  return {
    log, evaluator,
    evaluate(features, options) { log.push({ evaluate: features.map((f) => f.id), session: options?.session ?? null }); try { return Promise.resolve(structuredClone(evaluator.evaluate(structuredClone(features), options))); } catch (error) { return Promise.reject(error); } },
    endSession(id) { log.push({ endSession: id }); evaluator.endSession(id); },
    cancel() { log.push({ cancel: true }); },
  };
}

test('editor: an edit session spans previews and Apply, ends on Apply/Cancel, and Undo/Redo stay exact', async () => {
  const k = recordingKernel();
  const count = counting();
  const editor = createEditor(k);
  try {
    for (const feature of documentWith(10)) { assert.ok(editor.begin(feature)); assert.ok(await editor.apply(editor.state.draft)); }
    assert.ok(k.log.every((row) => !row.session), 'creating a step is not an edit session');
    k.log.length = 0; count.take();
    assert.ok(editor.begin(null, 1));
    for (const height of [11, 12, 13]) assert.ok(await editor.preview({ ...editor.state.draft, height }));
    const previews = k.log.filter((row) => row.evaluate);
    assert.equal(new Set(previews.map((row) => row.session.id)).size, 1);
    assert.deepEqual(previews.map((row) => row.session.before), ['f2', 'f2', 'f2']);
    assert.deepEqual(editor.state.previewMesh, fresh(documentWith(13)));
    const id = previews[0].session.id;
    assert.ok(await editor.apply({ ...editor.state.draft, height: 13 }));
    assert.equal(k.log.filter((row) => row.evaluate).at(-1).session.id, id, 'Apply evaluates inside the session');
    assert.deepEqual(k.log.at(-1), { endSession: id });
    assert.equal(k.evaluator.retained().session, null);
    assert.equal(count.take().f1, undefined, 'no preview built the prefix: it is retained from building the document');
    assert.deepEqual(editor.state.mesh, fresh(documentWith(13)));
    assert.ok(await editor.undo()); assert.deepEqual(editor.state.mesh, fresh(documentWith(10)));
    assert.ok(await editor.redo()); assert.deepEqual(editor.state.mesh, fresh(documentWith(13)));
    // Cancel of an idle command ends its session; the next edit is a new session.
    k.log.length = 0;
    assert.ok(editor.begin(null, 1));
    assert.ok(await editor.preview({ ...editor.state.draft, height: 9 }));
    const second = k.log.find((row) => row.evaluate).session.id;
    assert.notEqual(second, id);
    editor.cancel();
    assert.deepEqual(k.log.at(-1), { endSession: second });
    assert.deepEqual(editor.state.mesh, fresh(documentWith(13)), 'Cancel leaves the accepted model');
    // An unchanged Apply also ends the session.
    k.log.length = 0;
    assert.ok(editor.begin(null, 1));
    assert.ok(await editor.preview({ ...editor.state.draft, height: 8 }));
    const third = k.log.find((row) => row.evaluate).session.id;
    assert.ok(third !== second && third !== id);
    assert.ok(await editor.apply({ ...editor.state.draft, height: 13 }));
    assert.deepEqual(k.log.at(-1), { endSession: third });
    assert.equal(k.evaluator.retained().session, null);
  } finally { count.restore(); k.evaluator.dispose(); }
});

test('editor: a refused Apply keeps the session; Cancel of a busy preview abandons it and still ends the session', async () => {
  const k = recordingKernel();
  const editor = createEditor(k);
  try {
    for (const feature of documentWith(10)) { assert.ok(editor.begin(feature)); assert.ok(await editor.apply(editor.state.draft)); }
    assert.ok(editor.begin(null, 1));
    assert.ok(await editor.preview({ ...editor.state.draft, height: 12 }));
    k.log.length = 0;
    assert.equal(await editor.apply({ ...editor.state.draft, height: 0 }), false);
    assert.ok(!k.log.some((row) => row.endSession), 'the command stays open');
    assert.ok(k.evaluator.retained().session);
    assert.ok(await editor.preview({ ...editor.state.draft, height: 14 }));
    assert.deepEqual(editor.state.previewMesh, fresh(documentWith(14)));
    // A preview still in flight: Cancel abandons it (the worker and its checkpoints stay, kernel-client.js) and still releases the
    // session's checkpoint behind it.
    let release;
    const slow = { ...k, evaluate: (features, options) => new Promise((resolve) => { release = () => resolve(k.evaluate(features, options)); }) };
    const busy = createEditor(slow);
    for (const feature of documentWith(10)) { assert.ok(busy.begin(feature)); const done = busy.apply(busy.state.draft); release(); assert.ok(await done); }
    assert.ok(busy.begin(null, 1));
    k.log.length = 0;
    const pending = busy.preview({ ...busy.state.draft, height: 12 });
    busy.cancel();
    release();
    assert.equal(await pending, false);
    assert.ok(k.log.some((row) => row.cancel) && k.log.some((row) => row.endSession));
  } finally { k.evaluator.dispose(); }
});
