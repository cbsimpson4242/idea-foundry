import test from 'node:test';
import assert from 'node:assert/strict';
import {
  deleteDialog, discardDialog, displayName, featuresAfter, featuresBefore, geometryFeatures, geometryToken, movedLater, positionText, previewDocument,
  selectionActions, stepActions, stepTitle, timelineModel, timelinePositionOf, touchedLater,
} from '../src/timeline-view.js';

const box = (id, extra = {}) => ({ id, type: 'box', operation: 'new', placement: { origin: 'XY' }, u: 0, v: 0, length: 10, width: 10, height: 10, ...extra });
const move = (id, bodies) => ({ id, type: 'move', bodies, t: [5, 0, 0], r: [0, 0, 0], pivot: [0, 0, 0] });

// f1 box, f2 suppressed box, f3 move of f1, f4 move of f1 (error: after f3 broke it), f5 future box.
const features = [box('f1'), box('f2', { timelineSuppressed: true }), move('f3', ['f1']), move('f4', ['f1']), box('f5')];
const rolled = {
  features,
  timelinePosition: 4,
  activeFeatures: [features[0], features[2]],
  featureStates: [
    { status: 'active', error: '' }, { status: 'suppressed', error: '' }, { status: 'active', error: '' },
    { status: 'error', error: 'Move: unknown body' }, { status: 'future', error: '' },
  ],
};

test('without timeline fields the marker is at the end and every step is active', () => {
  const plain = { features };
  assert.equal(timelinePositionOf(plain), 5);
  assert.equal(geometryFeatures(plain), features);
  assert.deepEqual(featuresBefore(plain, 2).map((feature) => feature.id), ['f1', 'f2']);
  assert.deepEqual(timelineModel(plain).steps.map((step) => step.status), Array(5).fill('active'));
  assert.equal(timelineModel(plain).rolledBack, false);
});

test('the position is clamped and only integers count', () => {
  assert.equal(timelinePositionOf({ features, timelinePosition: 99 }), 5);
  assert.equal(timelinePositionOf({ features, timelinePosition: -3 }), 0);
  assert.equal(timelinePositionOf({ features, timelinePosition: 1.5 }), 5);
});

test('geometry contexts exclude future, suppressed and broken steps but keep complete indices', () => {
  assert.deepEqual(geometryFeatures(rolled).map((feature) => feature.id), ['f1', 'f3']);
  assert.deepEqual(featuresBefore(rolled, Infinity).map((feature) => feature.id), ['f1', 'f3']);
  assert.deepEqual(featuresBefore(rolled, 2).map((feature) => feature.id), ['f1'], 'the suppressed f2 is not geometry for a step after it');
  assert.deepEqual(featuresBefore(rolled, 0), []);
  assert.deepEqual(featuresAfter(rolled, 0).map((feature) => feature.id), ['f3']);
  assert.deepEqual(featuresAfter(rolled, 2), [], 'f4 is broken and f5 is after the marker');
});

test('preview documents put the draft where it belongs', () => {
  const draftBox = box('f9', { length: 99 });
  assert.equal(previewDocument(rolled), rolled.activeFeatures, 'nothing previewed: the accepted geometry');
  // A new feature is inserted at the marker, after every active step.
  assert.deepEqual(previewDocument({ ...rolled, previewFeature: draftBox, draftIndex: null }).map((feature) => feature.id), ['f1', 'f3', 'f9']);
  // Editing f1 keeps later active steps after it.
  const edited = previewDocument({ ...rolled, previewFeature: { ...features[0], length: 50 }, draftIndex: 0 });
  assert.deepEqual(edited.map((feature) => feature.id), ['f1', 'f3']);
  assert.equal(edited[0].length, 50);
  // Repairing the broken f4 puts it back at its own place.
  const repaired = previewDocument({ ...rolled, previewFeature: features[3], draftIndex: 3 });
  assert.deepEqual(repaired.map((feature) => feature.id), ['f1', 'f3', 'f4']);
});

test('statuses, errors and titles per step', () => {
  const model = timelineModel(rolled);
  assert.deepEqual(model.steps.map((step) => step.status), ['active', 'suppressed', 'active', 'error', 'future']);
  assert.equal(model.position, 4);
  assert.equal(model.rolledBack, true);
  assert.equal(model.steps[1].suppressed, true);
  assert.equal(model.steps[0].title, model.steps[0].description, 'an unnamed active step is just its description');
  assert.match(model.steps[1].title, /\(suppressed\)$/);
  assert.match(model.steps[3].title, /— Error: Move: unknown body$/);
  assert.match(model.steps[4].title, /\(after the marker\)$/);
  assert.equal(positionText(model), 'After step 4 of 5: Move 2');
  assert.equal(positionText(timelineModel({ ...rolled, timelinePosition: 0 })), 'Before step 1 of 5');
  assert.equal(positionText(timelineModel({ features: [] })), 'No steps');
});

test('a missing status falls back to the marker; an error without text still reads as an error', () => {
  const partial = timelineModel({ features: [box('a'), box('b')], timelinePosition: 1 });
  assert.deepEqual(partial.steps.map((step) => step.status), ['active', 'future']);
  assert.match(stepTitle({ name: '', description: 'Box', status: 'error', error: '', suppressed: false }), /Error: this step could not be rebuilt/);
  // The live detail line says only that the step failed: the failure's own words have one place (docs/MESSAGES.md).
  assert.equal(stepTitle({ name: '', description: 'Box', status: 'error', error: 'Body f1 no longer exists.', suppressed: false, brief: true }), 'Box — Error');
});

test('custom names win; default names are ordinals of the complete list', () => {
  const named = [box('f1', { name: '  Base plate ' }), box('f2')];
  assert.equal(displayName(named, 'f1'), 'Base plate');
  assert.equal(displayName(named, 'f2'), 'Box 2');
  assert.equal(displayName(named, 'missing'), 'Feature');
  const model = timelineModel({ features: named });
  assert.match(model.steps[0].title, /^Base plate — Box/);
  assert.equal(model.steps[0].defaultName, 'Box 1');
  assert.equal(positionText(model), 'After step 2 of 2: Box 2');
});

test('a Move, face edit or Extrude is panel-only when later active steps touch its body again', () => {
  assert.equal(touchedLater(rolled, 2), false, 'f4 also moves f1 but is broken, so it is not part of the model');
  const both = { ...rolled, activeFeatures: [features[0], features[2], features[3]] };
  assert.equal(touchedLater(both, 2), true);
  assert.equal(touchedLater(both, 0), false, 'a primitive has no touched bodies');
  assert.equal(movedLater(both, 0), true);
  assert.equal(movedLater(both, 3), false);
  const other = { features: [move('a', ['x']), move('b', ['y'])] };
  assert.equal(touchedLater(other, 0), false, 'a later Move of another body does not lock it');
});

test('step actions: locked blocks everything, roll is pointless at the marker, suppress toggles its label', () => {
  const model = timelineModel(rolled);
  const open = stepActions(model, 0);
  assert.deepEqual([open.edit, open.rename, open.suppress, open.delete, open.roll], [true, true, true, true, true]);
  assert.equal(open.suppressLabel, 'Suppress');
  const suppressed = stepActions(model, 1);
  assert.equal(suppressed.suppressLabel, 'Unsuppress');
  assert.equal(suppressed.edit, false);
  assert.match(suppressed.reasons.edit, /Unsuppress/);
  assert.equal(stepActions(model, 3).roll, false, 'the marker already sits after step 4');
  const locked = stepActions(model, 0, { locked: true });
  assert.deepEqual([locked.edit, locked.rename, locked.suppress, locked.delete, locked.roll], [false, false, false, false, false]);
  assert.deepEqual(stepActions(model, 99), {});
});

test('the delete dialog lists dependents and offers both ways forward, never a silent cascade', () => {
  const model = timelineModel(rolled);
  const impact = { feature: features[0], dependents: [{ index: 2, feature: features[2] }, { index: 3, feature: features[3] }] };
  const view = deleteDialog(model.steps[0], impact, features);
  assert.equal(view.title, 'Delete Box 1?');
  assert.match(view.message, /2 later steps depend on Box 1/);
  assert.deepEqual(view.dependents.map((item) => item.index), [2, 3]);
  assert.deepEqual(view.choices.map((choice) => choice.dependents), ['delete', 'keep']);
  assert.equal(view.choices[0].label, 'Delete with 2 dependents');
  assert.match(view.keepNote, /marked as errors/);
  const lone = deleteDialog(model.steps[0], { dependents: [{ index: 2, feature: features[2] }] }, features);
  assert.equal(lone.choices[0].label, 'Delete with 1 dependent');
  const free = deleteDialog(model.steps[4], { feature: features[4], dependents: [] }, features);
  assert.deepEqual(free.choices, [{ dependents: 'keep', label: 'Delete' }]);
  assert.equal(free.keepNote, '');
  assert.match(free.message, /Undo brings it back/);
});

test('several selected steps: Edit and Rename are off, Suppress acts on all, Roll Here goes after the last, Delete is one dialog', () => {
  const model = timelineModel(rolled);
  const many = selectionActions(model, [2, 0]);
  assert.deepEqual([many.edit, many.rename, many.suppress, many.delete, many.roll], [false, false, true, true, true]);
  assert.match(many.reasons.edit, /one step/);
  assert.equal(many.suppressLabel, 'Suppress 2 Steps');
  assert.equal(many.suppressed, true);
  assert.equal(many.deleteLabel, 'Delete 2 Steps…');
  assert.equal(many.rollTo, 3, 'after the last selected step');
  const mixed = selectionActions(model, [0, 1]);
  assert.equal(mixed.suppressLabel, 'Suppress 2 Steps', 'a mix suppresses them all');
  const allOff = selectionActions(timelineModel({ features: [box('f1', { timelineSuppressed: true }), box('f2', { timelineSuppressed: true })] }), [0, 1]);
  assert.deepEqual([allOff.suppressLabel, allOff.suppressed], ['Unsuppress 2 Steps', false]);
  assert.equal(selectionActions(model, [1, 3]).roll, false, 'the marker already sits after the last of them');
  assert.equal(stepActions(model, 0).deleteLabel, 'Delete…');
});

test('during a re-edit every command stays available except opening the step already open', () => {
  const model = timelineModel(rolled);
  const self = stepActions(model, 2, { editing: 2 });
  assert.deepEqual([self.edit, self.rename, self.suppress, self.delete, self.roll], [false, true, true, true, true]);
  assert.match(self.reasons.edit, /open for editing/);
  const other = stepActions(model, 0, { editing: 2 });
  assert.equal(other.edit, true, 'opening another step ends the open edit first (timeline-ui.js)');
});

test('the delete dialog for several steps asks once, and says what happens to an open edit', () => {
  const model = timelineModel(rolled);
  const two = deleteDialog([model.steps[0], model.steps[4]], { dependents: [] }, features);
  assert.equal(two.title, 'Delete 2 steps?');
  assert.match(two.message, /Box 1 and Box 3 will be removed from the timeline\. One Undo brings them back\./);
  assert.deepEqual(two.choices, [{ dependents: 'keep', label: 'Delete' }]);
  assert.equal(two.editNote, '');
  const deps = deleteDialog([model.steps[0], model.steps[1]], { dependents: [{ index: 2, feature: features[2] }] }, features);
  assert.match(deps.message, /1 later step depends on them/);
  const self = deleteDialog(model.steps[2], { dependents: [] }, features, { editing: { step: model.steps[2], dirty: true } });
  assert.match(self.editNote, /Move 1 is open for editing: the edit is cancelled, then the step is deleted/);
  const other = deleteDialog(model.steps[0], { dependents: [] }, features, { editing: { step: model.steps[2], dirty: true } });
  assert.match(other.editNote, /open edit of Move 1 is cancelled first and its unapplied changes are discarded/);
  const clean = deleteDialog(model.steps[0], { dependents: [] }, features, { editing: { step: model.steps[2], dirty: false } });
  assert.equal(clean.editNote, 'The open edit of Move 1 is cancelled first.');
  assert.match(discardDialog(model.steps[2]).title, /Unapplied changes to Move 1/);
});

// Inspect queries, picks and retained analyses are valid for exactly one geometry token: the model on screen, not the complete list.
test('geometryToken follows the active geometry: marker, suppression and failure change it, a rename and the future do not', () => {
  const full = { features, timelinePosition: 5, activeFeatures: [features[0], features[2], features[3], features[4]], featureStates: [] };
  const back = { ...full, timelinePosition: 3, activeFeatures: [features[0], features[2]] };
  assert.notEqual(geometryToken(full), geometryToken(back), 'rolling back changes the geometry although the complete list is the same');
  assert.deepEqual(back.features, full.features);
  assert.equal(geometryToken(back), geometryToken({ ...back, timelinePosition: 4, features: features.map((f) => (f.id === 'f5' ? { ...f, length: 99 } : f)) }), 'a future step is not part of the geometry');
  const renamed = { ...back, activeFeatures: back.activeFeatures.map((f) => (f.id === 'f1' ? { ...f, name: 'Base' } : f)) };
  assert.equal(geometryToken(back), geometryToken(renamed), 'a label is not geometry');
  const edited = { ...back, activeFeatures: back.activeFeatures.map((f) => (f.id === 'f1' ? { ...f, length: 12 } : f)) };
  assert.notEqual(geometryToken(back), geometryToken(edited));
  assert.equal(geometryToken({ features }), geometryToken({ features, activeFeatures: features }), 'without timeline fields everything is active');
  assert.equal(geometryToken({ features: [], activeFeatures: [] }), '[]');
});

test('an imported asset keeps its own name as its identity: the step is not custom-named and a blank rename is meaningless', () => {
  const fastener = { id: 'f1', type: 'fastener', name: 'Custom washer', spec: { kind: 'washer', diameter: 6, height: 1, outerDiameter: 12, boreDiameter: 6.4 } };
  const groups = { id: 'f2', type: 'mesh-groups', body: 'f1', angle: 30, connectivityTolerance: 0 };
  const model = timelineModel({ features: [fastener, groups] });
  assert.deepEqual(model.steps.map((step) => [step.name, step.defaultName, step.nameRequired]), [['', 'Custom washer', true], ['', 'Mesh Face Groups', false]]);
  assert.equal(model.steps[0].title, 'Custom washer · Custom washer', 'the title is the description');
  const named = timelineModel({ features: [{ ...groups, name: 'Groups 30' }] });
  assert.deepEqual([named.steps[0].name, named.steps[0].nameRequired], ['Groups 30', false], 'optional names stay custom labels');
});
