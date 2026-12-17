// The editor hands out its own immutable state (editor.js, immutable.js): reading it copies nothing, a history entry shares every
// feature it did not change with the entry before it, and with freezing on any attempt to change what was read throws.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createEditor } from '../src/editor.js';
import { deepFreeze, jsonEqual, setStateFreezing, stateFreezing } from '../src/immutable.js';

const box = (u = 0) => ({ type: 'box', operation: 'new', placement: { origin: 'XY' }, u, v: 0, length: 30, width: 20, height: 25 });

// A stand-in kernel: every evaluation answers at once with a new mesh object and records the document it was given.
function setup(onChange) {
  const kernel = {
    received: [], hold: null,
    evaluate(features) {
      this.received.push(features);
      const mesh = { bodies: features.map((feature) => ({ id: feature.id, volume: 1 })), volume: features.length };
      if (!this.hold) return Promise.resolve(mesh);
      return new Promise((resolve, reject) => { this.hold = { resolve: () => resolve(mesh), reject }; });
    },
    stop() { this.hold?.reject?.(Object.assign(new Error('Evaluation cancelled.'), { cancelled: true })); this.hold = null; },
    cancel() {},
    endSession() {},
  };
  return { kernel, editor: createEditor(kernel, onChange) };
}
const add = async (editor, feature) => { assert.ok(editor.begin(feature)); assert.ok(await editor.apply(editor.state.draft), editor.state.error); };
async function threeBoxes() {
  const context = setup();
  for (const u of [0, 100, 200]) await add(context.editor, box(u));
  return context;
}
// Runs `body` with freezing on, and puts the setting back afterwards.
async function frozen(body) {
  const was = stateFreezing();
  setStateFreezing(true);
  try { await body(); } finally { setStateFreezing(was); }
}

test('reading the state twice returns the same object, and the same features, while nothing changes', async () => {
  const { editor } = await threeBoxes();
  const first = editor.state;
  assert.equal(editor.state, first, 'the same state object');
  assert.equal(editor.state.features, first.features);
  assert.equal(editor.state.activeFeatures, first.activeFeatures);
  assert.equal(editor.state.featureStates, first.featureStates);
  assert.equal(editor.state.metadata, first.metadata);
  assert.equal(editor.state.mesh, first.mesh);
  // The active features are the accepted features themselves, not copies.
  first.activeFeatures.forEach((feature, index) => assert.equal(feature, first.features[index]));
  // Changing something hands out a new state object; what did not change is still shared.
  assert.ok(editor.begin(null, 1));
  const editing = editor.state;
  assert.notEqual(editing, first);
  assert.equal(editing.features, first.features);
  assert.equal(editing.draft, first.features[1], 'editing a step starts from the accepted feature itself');
  editor.cancel();
});

test('a commit shares every unchanged feature with the entry before it, and Undo/Redo revisit the very same entries', async () => {
  const { editor } = await threeBoxes();
  const before = editor.state.features;
  const beforeId = editor.state.documentId;
  assert.ok(await editor.renameFeature(1, 'Middle'));
  const after = editor.state.features;
  assert.notEqual(after, before, 'a new entry');
  assert.equal(after[0], before[0], 'step 1 is shared');
  assert.equal(after[2], before[2], 'step 3 is shared');
  assert.notEqual(after[1], before[1], 'the renamed step is new');
  assert.equal(after[1].name, 'Middle');
  assert.equal(before[1].name, undefined, 'the earlier entry is untouched');
  assert.equal(after[1].placement, before[1].placement, 'even inside the changed step, what did not change is shared');
  assert.deepEqual(Object.keys(after[1]), [...Object.keys(before[1]), 'name'], 'a new name is added after the other inputs, as before');
  const afterId = editor.state.documentId;
  assert.notEqual(afterId, beforeId, 'one serial per entry');

  assert.ok(await editor.undo());
  assert.equal(editor.state.features, before, 'Undo returns to the same entry');
  assert.equal(editor.state.documentId, beforeId, 'with its own serial');
  assert.ok(await editor.redo());
  assert.equal(editor.state.features, after, 'Redo too');
  assert.equal(editor.state.documentId, afterId);

  // Suppress and Delete share the same way.
  assert.ok(await editor.setFeatureSuppressed(0, true));
  assert.equal(editor.state.features[1], after[1]);
  assert.equal(editor.state.features[0].timelineSuppressed, true);
  assert.equal(after[0].timelineSuppressed, undefined);
  assert.ok(await editor.deleteFeature(0, { dependents: 'keep' }));
  assert.deepEqual(editor.state.features.map((feature, index) => feature === after[index + 1]), [true, true]);
});

test('a metadata-only commit shares the whole feature list; marker moves change neither the list nor the entry', async () => {
  const { editor, kernel } = await threeBoxes();
  const features = editor.state.features;
  const id = editor.state.documentId;
  assert.ok(editor.setMetadata({ note: 'one' }));
  assert.equal(editor.state.features, features, 'the same feature list');
  assert.notEqual(editor.state.documentId, id, 'but a new entry');
  assert.deepEqual(editor.state.metadata, { note: 'one' });

  const metadataId = editor.state.documentId;
  const calls = kernel.received.length;
  assert.ok(await editor.setTimelinePosition(1));
  assert.equal(kernel.received.length, calls + 1, 'the marker rebuilds');
  assert.equal(editor.state.features, features);
  assert.equal(editor.state.documentId, metadataId, 'a marker move is not an entry');
  assert.deepEqual(editor.state.activeFeatures, [features[0]]);
  assert.equal(editor.state.activeFeatures[0], features[0]);

  // Undo of the metadata step rebuilds nothing at the same marker position (the two entries share their features)...
  assert.ok(await editor.setTimelinePosition(3));
  const afterMarker = kernel.received.length;
  assert.ok(await editor.undo());
  assert.equal(kernel.received.length, afterMarker, 'no rebuild between entries with the same features');
  assert.deepEqual(editor.state.metadata, {});
  assert.equal(editor.state.documentId, id);
  // ...and each entry keeps its own marker position.
  assert.ok(await editor.setTimelinePosition(2));
  assert.ok(await editor.redo());
  assert.equal(editor.state.timelinePosition, 3, 'Redo returns to the marker its entry had');
  assert.ok(await editor.undo());
  assert.equal(editor.state.timelinePosition, 2, 'Undo returns to the marker the earlier entry was left at');
});

test('entries with equal but separately made features skip the rebuild on Undo/Redo, as the old text comparison did', async () => {
  const { editor, kernel } = await threeBoxes();
  const original = editor.state.features;
  assert.ok(await editor.replaceDocument(structuredClone(original)));
  const copied = editor.state.features;
  assert.notEqual(copied[0], original[0], 'a new entry made of other objects');
  const calls = kernel.received.length;
  assert.ok(await editor.undo());
  assert.equal(editor.state.features, original);
  assert.ok(await editor.redo());
  assert.equal(editor.state.features, copied);
  assert.equal(kernel.received.length, calls, 'equal features at the same marker: nothing to rebuild');
  assert.ok(await editor.renameFeature(0, 'First'));
  assert.equal(kernel.received.length, calls, 'label only');
  assert.ok(await editor.undo());
  assert.equal(kernel.received.length, calls, 'Undo of a label also keeps the geometry');
});

test('the kernel receives the document without a copy: what the editor keeps and what it sends share their parts', async () => {
  const { editor, kernel } = await threeBoxes();
  const sent = kernel.received.at(-1);
  editor.state.features.forEach((feature, index) => assert.equal(sent[index].placement, feature.placement, 'shared, not cloned'));
  // A preview sends the accepted features (shared) and the previewed one, and shows the previewed one itself.
  assert.ok(editor.begin(null, 2));
  const changed = { ...editor.state.draft, length: 40 };
  assert.ok(await editor.preview(changed));
  const previewed = kernel.received.at(-1);
  assert.equal(previewed[0].placement, editor.state.features[0].placement);
  assert.equal(editor.state.draft, changed, 'the previewed feature is the one passed in');
  assert.equal(editor.state.previewFeature.length, 40);
  assert.equal(editor.state.previewFeature.placement, changed.placement);
  assert.ok(await editor.apply(changed));
  assert.equal(editor.state.features[2].placement, changed.placement, 'the applied feature joins the document as it is');
});

test('with freezing on, any attempt to change the state, its document or a value handed in throws', async () => {
  await frozen(async () => {
    const { editor } = await threeBoxes();
    const state = editor.state;
    assert.ok(Object.isFrozen(state));
    assert.throws(() => { state.features = []; }, TypeError);
    assert.throws(() => { state.features.push(box()); }, TypeError);
    assert.throws(() => { state.features[0].length = 1; }, TypeError);
    assert.throws(() => { state.features[0].placement.origin = 'YZ'; }, TypeError);
    assert.throws(() => { delete state.features[1].u; }, TypeError);
    assert.throws(() => { state.activeFeatures.sort(() => -1); }, TypeError);
    assert.throws(() => { state.featureStates[0].status = 'error'; }, TypeError);
    assert.ok(editor.setMetadata({ list: [1, 2] }));
    assert.throws(() => { editor.state.metadata.list.push(3); }, TypeError);
    assert.throws(() => { editor.state.metadata.added = true; }, TypeError);
    // A previewed feature becomes the editor's own: the caller cannot change it afterwards either.
    assert.ok(editor.begin(null, 0));
    const feature = { ...editor.state.draft, length: 50, placement: { origin: 'XY' } };
    assert.ok(await editor.preview(feature));
    assert.throws(() => { feature.placement.origin = 'XZ'; }, TypeError);
    assert.throws(() => { editor.state.previewFeature.length = 2; }, TypeError);
    assert.throws(() => { editor.state.draftResolved.length = 2; }, TypeError);
    editor.cancel();
    // A new step's seed is copied: the tool keeps its own object.
    const seed = box(300);
    assert.ok(editor.begin(seed));
    seed.length = 10;
    assert.equal(editor.state.draft.length, 30);
    editor.cancel();
    // History is intact after all of it.
    assert.equal(editor.state.features[0].length, 30);
    assert.equal(editor.state.features[0].placement.origin, 'XY');
  });
});

test('with freezing off nothing is frozen (production pays nothing)', async () => {
  const was = stateFreezing();
  setStateFreezing(false);
  try {
    const { editor } = await threeBoxes();
    assert.equal(Object.isFrozen(editor.state), false);
    assert.equal(Object.isFrozen(editor.state.features), false);
    assert.equal(Object.isFrozen(editor.state.features[0]), false);
    const value = { a: [1] };
    assert.equal(deepFreeze(value), value);
    assert.equal(Object.isFrozen(value), false);
  } finally { setStateFreezing(was); }
});

test('aborting suppression keeps the state object and its document exactly as they were, and publishes the unchanged document', async () => {
  const published = [];
  const { editor, kernel } = setup((state) => published.push(state));
  for (const u of [0, 100]) await add(editor, box(u));
  const before = editor.state;
  kernel.hold = true;
  const running = editor.setFeatureSuppressed(0, true);
  assert.equal(editor.state.operation, 'suppress');
  assert.equal(editor.abort(), 'suppress');
  assert.equal(await running, false);
  const after = editor.state;
  for (const key of ['features', 'metadata', 'documentId', 'timelinePosition', 'activeFeatures', 'featureStates', 'mesh', 'canUndo', 'canRedo']) assert.equal(after[key], before[key], key);
  assert.equal(published.at(-1), after);
});

test('deepFreeze freezes nested data once and leaves typed arrays alone', async () => {
  await frozen(async () => {
    const shared = { points: [[0, 0], [1, 1]] };
    const value = { a: shared, b: [shared, { c: new Float32Array(3) }] };
    assert.equal(deepFreeze(value), value);
    assert.ok(Object.isFrozen(value) && Object.isFrozen(value.b) && Object.isFrozen(shared.points[1]));
    assert.equal(Object.isFrozen(value.b[1].c), false, 'a typed array cannot be frozen');
    value.b[1].c[0] = 2;
    assert.equal(value.b[1].c[0], 2);
  });
});

test('deepFreeze leaves a long array of numbers unfrozen (an imported mesh) and still freezes its owner and short arrays', async () => {
  await frozen(async () => {
    const mesh = { type: 'mesh', name: 'Scan', vertices: Array.from({ length: 3000 }, (_, i) => i / 7), triangles: Array.from({ length: 3000 }, (_, i) => i % 1000), size: [1, 2, 3] };
    assert.equal(deepFreeze(mesh), mesh);
    assert.ok(Object.isFrozen(mesh) && Object.isFrozen(mesh.size), 'the feature and its short arrays are frozen');
    assert.equal(Object.isFrozen(mesh.vertices), false, 'freezing a long number array would box every number');
    assert.equal(Object.isFrozen(mesh.triangles), false);
    assert.throws(() => { mesh.name = 'Other'; }, TypeError);
    assert.throws(() => { mesh.vertices = []; }, TypeError, 'the array cannot be swapped for another');
  });
});

test('jsonEqual agrees with comparing JSON texts', () => {
  const shared = { x: [1, 2, { y: 'z' }] };
  const cases = [
    [1, 1], [1, 2], ['a', 'a'], [null, null], [undefined, undefined], [NaN, null], [Infinity, null], [0, -0], [true, false],
    [[1, undefined], [1, null]], [[() => 1], [null]], [{ a: 1, b: undefined }, { a: 1 }], [{ a: 1, b: 2 }, { b: 2, a: 1 }],
    [{ a: [1, 2] }, { a: [1, 2] }], [{ a: [1, 2] }, { a: [1, 2, 3] }], [{ a: shared }, { a: shared }], [{ a: shared }, { a: structuredClone(shared) }],
    [{ a: shared }, { a: { x: [1, 2, { y: 'w' }] } }], [[], {}], [{}, []], [{ a: null }, { a: undefined }], [{ d: new Date(0) }, { d: new Date(0) }],
    [{ d: new Date(0) }, { d: new Date(1) }], [[{ a: 1 }], [{ a: 1 }]], ['1', 1], [{ a: { b: { c: 1 } } }, { a: { b: { c: 1 } } }],
  ];
  for (const [a, b] of cases) assert.equal(jsonEqual(a, b), JSON.stringify(a) === JSON.stringify(b), `${JSON.stringify(a)} vs ${JSON.stringify(b)}`);
});

test('renaming changes only the label, also across Undo, Redo and later marker moves', async () => {
  const { editor, kernel } = await threeBoxes();
  const before = editor.state;
  const calls = kernel.received.length;
  const check = (name) => {
    assert.equal(kernel.received.length, calls);
    assert.equal(editor.state.mesh, before.mesh);
    assert.equal(editor.state.activeFeatures[1], editor.state.features[1]);
    assert.equal(editor.state.activeFeatures[1].name, name);
    assert.equal(editor.state.featureStates, before.featureStates);
  };
  assert.ok(await editor.renameFeature(1, ' Middle ')); check('Middle');
  assert.ok(await editor.undo()); check(undefined);
  assert.ok(await editor.redo()); check('Middle');
  assert.ok(await editor.setTimelinePosition(1));
  assert.ok(await editor.undo());
  assert.equal(editor.state.timelinePosition, 3);
  assert.equal(editor.state.mesh.bodies.length, 3);
  assert.ok(await editor.redo());
  assert.equal(editor.state.timelinePosition, 1);
  assert.equal(editor.state.mesh.bodies.length, 1);
  const rolled = editor.state;
  assert.ok(await editor.renameFeature(1, 'Future'));
  assert.equal(editor.state.activeFeatures, rolled.activeFeatures);
  assert.equal(editor.state.mesh, rolled.mesh);
  assert.ok(await editor.setTimelinePosition(3));
  assert.equal(editor.state.activeFeatures[1].name, 'Future');
  assert.ok(await editor.setFeatureSuppressed(1, true));
  const suppressed = editor.state;
  assert.ok(await editor.renameFeature(1, 'Hidden'));
  assert.equal(editor.state.activeFeatures, suppressed.activeFeatures);
  assert.equal(editor.state.featureStates[1].status, 'suppressed');
});
