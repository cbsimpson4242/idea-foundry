import assert from 'node:assert/strict';
import { before, test } from 'node:test';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { initializeKernel, createDocumentEvaluator } from '../src/kernel.js';
import { createEditor } from '../src/editor.js';
import { deletionImpact, featureReferences } from '../src/timeline.js';

before(async () => initializeKernel({ wasmBinary: await readFile(fileURLToPath(import.meta.resolve('replicad-opencascadejs/wasm'))) }));
const box = (u = 0) => ({ type: 'box', operation: 'new', placement: { origin: 'XY' }, u, v: 0, length: 30, width: 20, height: 25 });
const move = (body, x = 5) => ({ type: 'move', bodies: [body], t: [x, 0, 0], r: [0, 0, 0], pivot: [0, 0, 0] });
const make = (t) => {
  const evaluator = createDocumentEvaluator();
  t.after(() => evaluator.dispose());
  return createEditor({ evaluate: async (...args) => evaluator.evaluate(...args), cancel() {} });
};
const add = async (editor, feature) => { assert.ok(editor.begin(feature)); assert.ok(await editor.apply(editor.state.draft), editor.state.error); };
const statuses = (editor) => editor.state.featureStates.map((entry) => entry.status);
const ids = (editor) => editor.state.features.map((feature) => feature.id);

test('the marker replays real geometry independently of history and inserts without losing future steps', async (t) => {
  const editor = make(t);
  await add(editor, box()); await add(editor, box(100)); await add(editor, box(200));
  const history = [editor.state.canUndo, editor.state.canRedo];
  assert.ok(await editor.setTimelinePosition(1));
  assert.equal(editor.state.mesh.volume, 15000);
  assert.deepEqual(ids(editor), ['f1', 'f2', 'f3']);
  assert.deepEqual(statuses(editor), ['active', 'future', 'future']);
  assert.deepEqual([editor.state.canUndo, editor.state.canRedo], history);
  assert.ok(await editor.setTimelinePosition(0)); assert.equal(editor.state.mesh, null);
  assert.ok(await editor.stepTimeline(2));
  await add(editor, box(300));
  assert.deepEqual(ids(editor), ['f1', 'f2', 'f4', 'f3']);
  assert.equal(editor.state.timelinePosition, 3);
  assert.equal(editor.state.mesh.volume, 45000);
  assert.ok(await editor.setTimelinePosition(4)); assert.equal(editor.state.mesh.volume, 60000);
  assert.ok(await editor.undo());
  assert.deepEqual(ids(editor), ['f1', 'f2', 'f3']); assert.equal(editor.state.timelinePosition, 2);
  assert.ok(await editor.redo()); assert.deepEqual(ids(editor), ['f1', 'f2', 'f4', 'f3']);
  assert.equal(editor.state.timelinePosition, 4);
});

test('preview and inputMesh use the insertion prefix, and Cancel keeps the marker and document', async (t) => {
  const editor = make(t);
  await add(editor, box()); await add(editor, box(100));
  await editor.setTimelinePosition(1);
  editor.begin(box(200));
  assert.equal((await editor.inputMesh()).volume, 15000);
  assert.ok(await editor.preview(editor.state.draft));
  assert.equal(editor.state.previewMesh.volume, 30000);
  editor.cancel();
  assert.equal(editor.state.timelinePosition, 1); assert.deepEqual(ids(editor), ['f1', 'f2']);
  assert.equal(editor.state.mesh.volume, 15000);
  assert.equal(editor.begin(null, 1), false, 'future steps must first be rolled over');
});

test('deletion requires an explicit choice, retains independent bodies, and restores dependents with one Undo', async (t) => {
  const editor = make(t);
  await add(editor, box()); await add(editor, box(100)); await add(editor, move('f1'));
  const impact = editor.deleteImpact(0);
  assert.deepEqual(impact.dependents.map((entry) => entry.feature.id), ['f3']);
  assert.equal(await editor.deleteFeature(0), false, 'no implicit cascade choice');
  assert.deepEqual(ids(editor), ['f1', 'f2', 'f3']);
  assert.ok(await editor.deleteFeature(0, { dependents: 'keep' }));
  assert.deepEqual(ids(editor), ['f2', 'f3']); assert.deepEqual(statuses(editor), ['active', 'error']);
  assert.equal(editor.state.mesh.volume, 15000);
  assert.match(editor.state.featureStates[1].error, /f1/);
  assert.ok(await editor.undo()); assert.deepEqual(statuses(editor), ['active', 'active', 'active']);
  assert.ok(await editor.deleteFeature(0, { dependents: 'delete' }));
  assert.deepEqual(ids(editor), ['f2']);
  assert.ok(await editor.undo()); assert.deepEqual(ids(editor), ['f1', 'f2', 'f3']);
});

test('suppression cascades as repair errors, unsuppression heals, and pattern instance suppression stays separate', async (t) => {
  const editor = make(t);
  await add(editor, box()); await add(editor, move('f1')); await add(editor, box(100));
  assert.ok(await editor.setFeatureSuppressed(0, true));
  assert.deepEqual(statuses(editor), ['suppressed', 'error', 'active']);
  assert.equal(editor.state.mesh.volume, 15000); assert.deepEqual(editor.state.activeFeatures.map((f) => f.id), ['f3']);
  assert.ok(await editor.setFeatureSuppressed(0, false));
  assert.deepEqual(statuses(editor), ['active', 'active', 'active']);
  assert.equal(editor.state.mesh.volume, 30000);
  await editor.undo(); assert.deepEqual(statuses(editor), ['suppressed', 'error', 'active']);
  const pattern = { type: 'pattern', kind: 'rectangular', objectType: 'bodies', objects: ['f3'], directions: [{ reference: { origin: 'X' }, count: 3, spacing: 50 }], suppressed: ['1,0'] };
  await add(editor, pattern);
  assert.ok(await editor.setFeatureSuppressed(3, true));
  assert.deepEqual(editor.state.features[3].suppressed, ['1,0']);
  assert.ok(await editor.setFeatureSuppressed(3, false));
  assert.deepEqual(editor.state.features[3].suppressed, ['1,0']);
});

test('an upstream edit can flag a failed downstream fillet while preserving independent geometry and can be undone', async (t) => {
  const editor = make(t);
  await add(editor, box());
  const edge = editor.state.mesh.edges.find((e) => e.m[0] === 0 && e.m[1] === 0 && e.a[2] !== e.b[2]);
  const { a, m, b, d } = edge;
  await add(editor, { type: 'round', body: 'f1', kind: 'fillet', size: 2, edges: [{ a, m, b, d }] });
  await add(editor, box(100));
  assert.ok(editor.begin(null, 0));
  assert.ok(await editor.apply({ ...editor.state.draft, height: 40 }), editor.state.error);
  assert.deepEqual(statuses(editor), ['active', 'error', 'active']);
  assert.equal(editor.state.mesh.volume, 39000);
  assert.match(editor.state.featureStates[1].error, /OCCT/);
  await editor.undo(); assert.deepEqual(statuses(editor), ['active', 'active', 'active']);
});

test('an invalid edited step is rejected instead of silently committed as a broken step', async (t) => {
  const editor = make(t);
  await add(editor, box()); await add(editor, box(100));
  editor.begin(null, 1);
  assert.equal(await editor.apply({ ...editor.state.draft, operation: 'join' }), false);
  assert.equal(editor.state.features[1].operation, 'new'); assert.ok(editor.state.draft);
  assert.equal(editor.state.mesh.volume, 30000);
  editor.cancel();
});

test('orphaned Move can be repaired, and a deleted feature id is never reused to retarget it', async (t) => {
  const editor = make(t);
  await add(editor, box()); await add(editor, move('f1'));
  await editor.deleteFeature(0, { dependents: 'keep' });
  await add(editor, box(100));
  assert.deepEqual(ids(editor), ['f2', 'f3']);
  assert.deepEqual(statuses(editor), ['error', 'active']);
  // Move must be after its repaired source: insert another source before the orphan.
  await editor.setTimelinePosition(0); await add(editor, box()); await editor.setTimelinePosition(3);
  editor.begin(null, 1);
  assert.ok(await editor.apply({ ...editor.state.draft, bodies: ['f4'] }));
  assert.deepEqual(statuses(editor), ['active', 'active', 'active']);
});

test('rename is undoable, survives parameter editing, and blank names restore defaults', async (t) => {
  const editor = make(t); await add(editor, box());
  assert.ok(await editor.renameFeature(0, 'Base'));
  editor.begin(null, 0);
  const { name, ...recipe } = editor.state.draft;
  assert.ok(await editor.apply({ ...recipe, height: 30 }));
  assert.equal(editor.state.features[0].name, 'Base');
  await editor.undo(); assert.equal(editor.state.features[0].name, 'Base');
  await editor.undo(); assert.equal(editor.state.features[0].name, undefined);
  await editor.redo(); assert.ok(await editor.renameFeature(0, '')); assert.equal(editor.state.features[0].name, undefined);
});

test('dependency discovery covers construction, sketches, pattern references and transitive body edits', () => {
  const fs = [
    { id: 'f1', ...box() },
    { id: 'f2', type: 'plane', support: { face: { feature: 'f1', normal: '+z' } } },
    { id: 'f3', type: 'sketch', placement: { construction: 'f2' } },
    { id: 'f4', type: 'profile-extrude', sketch: 'f3', operation: 'new' },
    { id: 'f5', type: 'pattern', objects: ['f4'], axis: { sketch: 'f3', entity: 'e1' } },
    { id: 'f6', ...move('f5:1,0:f4') },
    { id: 'f7', ...box(100) },
  ];
  assert.deepEqual(deletionImpact(fs, 0).dependents.map(({ feature }) => feature.id), ['f2', 'f3', 'f4', 'f5', 'f6']);
  assert.deepEqual([...featureReferences(fs[5])], ['f5']);
});

test('failed navigation is atomic, navigation and mutation reject while an edit is open', async (t) => {
  const editor = make(t); await add(editor, box());
  editor.begin(box(100));
  assert.equal(await editor.setTimelinePosition(0), false);
  assert.equal(await editor.deleteFeature(0), false);
  assert.equal(await editor.renameFeature(0, 'no'), false);
  assert.equal(await editor.setFeatureSuppressed(0, true), false);
  editor.cancel();
  assert.equal(await editor.setTimelinePosition(-1), false);
  assert.equal(await editor.setTimelinePosition(1.5), false);
  assert.equal(await editor.setTimelinePosition(2), false);
  assert.equal(editor.state.timelinePosition, 1);
});

test('suppressing or deleting an intermediate Move still rebuilds a valid later Move on that body', async (t) => {
  const editor = make(t); await add(editor, box()); await add(editor, move('f1', 5)); await add(editor, move('f1', 10));
  assert.equal(Math.min(...editor.state.mesh.faces.map((f) => f.bounds.min[0])), 15);
  await editor.setFeatureSuppressed(1, true);
  assert.deepEqual(statuses(editor), ['active', 'suppressed', 'active']);
  assert.equal(Math.min(...editor.state.mesh.faces.map((f) => f.bounds.min[0])), 10);
  await editor.setFeatureSuppressed(1, false);
  assert.equal(Math.min(...editor.state.mesh.faces.map((f) => f.bounds.min[0])), 15);
  await editor.deleteFeature(1, { dependents: 'keep' });
  assert.deepEqual(statuses(editor), ['active', 'active']);
  assert.equal(Math.min(...editor.state.mesh.faces.map((f) => f.bounds.min[0])), 10);
});

test('historical input geometry survives concurrent previews and is fenced by edit-session identity', async (t) => {
  const evaluator = createDocumentEvaluator(); t.after(() => evaluator.dispose());
  let hold = false, release;
  const editor = createEditor({ evaluate: async (doc) => {
    const result = evaluator.evaluate(doc);
    if (hold) { hold = false; return new Promise((resolve) => { release = () => resolve(result); }); }
    return result;
  }, cancel() {} });
  await add(editor, box()); await add(editor, box(10));
  await add(editor, { type: 'combine', target: 'f1', tools: ['f2'], operation: 'join', keep: false });
  editor.begin(null, 2); hold = true;
  const input = editor.inputMesh();
  assert.ok(await editor.preview(editor.state.draft));
  release();
  assert.deepEqual((await input).bodies.map((body) => body.id), ['f1', 'f2'], 'preview revisions cannot discard the historical picking model');
  hold = true;
  const obsolete = editor.inputMesh();
  editor.cancel(); editor.begin(null, 2);
  release();
  assert.equal(await obsolete, null, 'a response from a cancelled session cannot update a new session');
  editor.cancel();
});

test('several steps delete and suppress together as ONE Undo step, with one dependents choice', async (t) => {
  const editor = make(t);
  await add(editor, box()); await add(editor, box(100)); await add(editor, move('f1')); await add(editor, box(200));
  // Deleting f2 and f4 together: nothing depends on them, one rebuild, one Undo.
  assert.deepEqual(editor.deleteImpact([1, 3]).dependents, []);
  const undoDepth = async () => { let n = 0; while (editor.state.canUndo) { await editor.undo(); n++; } for (let i = 0; i < n; i++) await editor.redo(); return n; };
  const before = await undoDepth();
  assert.ok(await editor.deleteFeatures([3, 1]));
  assert.deepEqual(ids(editor), ['f1', 'f3']);
  assert.equal(await undoDepth(), before + 1, 'one Undo step for the whole selection');
  assert.ok(await editor.undo());
  assert.deepEqual(ids(editor), ['f1', 'f2', 'f3', 'f4'], 'one Undo brings both back');
  // f1 with f2: the Move of f1 depends on them, so the choice is required once.
  assert.deepEqual(editor.deleteImpact([0, 1]).dependents.map((entry) => entry.feature.id), ['f3']);
  assert.equal(await editor.deleteFeatures([0, 1]), false, 'no implicit cascade choice');
  assert.ok(await editor.deleteFeatures([0, 1], { dependents: 'delete' }));
  assert.deepEqual(ids(editor), ['f4']);
  assert.ok(await editor.undo());
  assert.deepEqual(ids(editor), ['f1', 'f2', 'f3', 'f4']);
  // Suppress two, then unsuppress both: one Undo step each.
  const depth = await undoDepth();
  assert.ok(await editor.setFeaturesSuppressed([1, 3], true));
  assert.deepEqual(statuses(editor), ['active', 'suppressed', 'active', 'suppressed']);
  assert.equal(editor.state.mesh.volume, 15000);
  assert.equal(await undoDepth(), depth + 1);
  assert.ok(await editor.setFeaturesSuppressed([1, 2, 3], false), 'already-active steps in the list are left alone');
  assert.deepEqual(statuses(editor), ['active', 'active', 'active', 'active']);
  assert.ok(await editor.undo());
  assert.deepEqual(statuses(editor), ['active', 'suppressed', 'active', 'suppressed']);
  assert.equal(await editor.setFeaturesSuppressed([], true), false);
  assert.equal(await editor.deleteFeatures([9]), false);
});

test('while a step is open for editing its index is the draft index; batch commands wait until the edit ends', async (t) => {
  const editor = make(t);
  await add(editor, box()); await add(editor, box(100));
  assert.ok(editor.begin(null, 1));
  assert.equal(editor.state.draftIndex, 1);
  assert.equal(await editor.deleteFeatures([0]), false, 'the editor is not idle during an edit session');
  assert.equal(await editor.setFeaturesSuppressed([0], true), false);
  editor.cancel();
  assert.equal(editor.state.draft, null);
  assert.ok(await editor.deleteFeatures([1]));
  assert.deepEqual(ids(editor), ['f1']);
});
