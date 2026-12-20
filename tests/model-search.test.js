import assert from 'node:assert/strict';
import { test } from 'node:test';
import { editAvailability, entryDetail, modelEntries, revealPlan, searchModel, typeLabelOf } from '../src/model-search.js';
import { editContext } from '../src/edit-context.js';
import { timelineModel } from '../src/timeline-view.js';

const box = (id, extra = {}) => ({ id, type: 'box', operation: 'new', placement: { origin: 'XY' }, u: 0, v: 0, length: 10, width: 10, height: 10, ...extra });
const move = (id, bodies, extra = {}) => ({ id, type: 'move', bodies, t: [5, 0, 0], r: [0, 0, 0], pivot: [0, 0, 0], ...extra });

// f1 "Bracket", f2 suppressed, f3 a move of f1 also named "Bracket", f4 failed, f5 after the marker; two bodies and a component.
const features = [box('f1', { name: 'Bracket' }), box('f2', { timelineSuppressed: true }), move('f3', ['f1'], { name: 'Bracket' }), move('f4', ['f1']), box('f5')];
const state = {
  features,
  timelinePosition: 4,
  activeFeatures: [features[0], features[2]],
  featureStates: [
    { status: 'active', error: '' }, { status: 'suppressed', error: '' }, { status: 'active', error: '' },
    { status: 'error', error: 'Move: unknown body' }, { status: 'future', error: '' },
  ],
};
const steps = timelineModel(state).steps;
const entries = modelEntries({
  steps,
  bodies: [
    { id: 'f1', label: 'Body1', hidden: false, component: { id: 'c1', name: 'Arm' }, step: 0 },
    { id: 'imp', label: 'Body2', name: 'Housing.step', hidden: true, component: null, step: -1 },
  ],
  components: [{ id: 'c1', name: 'Arm', hidden: false, bodies: 1 }, { id: 'c2', name: 'Empty', hidden: false, bodies: 0 }],
  stepBodies: (step) => (['f1', 'f3'].includes(step.id) ? ['f1'] : []),
});
const keys = (list) => list.map((entry) => entry.key);
const byKey = (key) => entries.find((entry) => entry.key === key);

test('every step, body and component is an entry, with its status', () => {
  assert.deepEqual(keys(entries), ['step:f1', 'step:f2', 'step:f3', 'step:f4', 'step:f5', 'body:f1', 'body:imp', 'component:c1', 'component:c2']);
  assert.deepEqual(entries.filter((entry) => entry.kind === 'step').map((entry) => entry.status), ['active', 'suppressed', 'active', 'error', 'future']);
  assert.equal(byKey('body:imp').status, 'hidden');
  assert.equal(typeLabelOf('Box 12'), 'Box');
  assert.equal(typeLabelOf('Convert Mesh to Solid'), 'Convert Mesh to Solid');
});

test('only steps on screen carry bodies to highlight', () => {
  assert.deepEqual(byKey('step:f1').bodies, ['f1']);
  assert.deepEqual(byKey('step:f2').bodies, []);
  assert.deepEqual(byKey('step:f5').bodies, []);
});

test('names, default names, types, step numbers and statuses are searchable', () => {
  assert.deepEqual(keys(searchModel(entries, 'bracket')), ['step:f1', 'step:f3']);
  assert.ok(keys(searchModel(entries, 'box 2')).includes('step:f2'), 'the default name finds a step');
  assert.deepEqual(keys(searchModel(entries, '3')), ['step:f3']);
  assert.deepEqual(keys(searchModel(entries, '#4')), ['step:f4']);
  assert.deepEqual(keys(searchModel(entries, 'step 5')), ['step:f5']);
  assert.deepEqual(keys(searchModel(entries, 'failed')), ['step:f4']);
  assert.deepEqual(keys(searchModel(entries, 'error')), ['step:f4']);
  assert.deepEqual(keys(searchModel(entries, 'suppressed')), ['step:f2']);
  assert.deepEqual(keys(searchModel(entries, 'future')), ['step:f5']);
  assert.deepEqual(keys(searchModel(entries, 'rolled back')), ['step:f5']);
  assert.deepEqual(keys(searchModel(entries, 'move failed')), ['step:f4']);
  assert.ok(keys(searchModel(entries, 'move')).every((key) => ['step:f3', 'step:f4'].includes(key)));
});

test('bodies are found by Browser name, own name and component; components by name', () => {
  assert.deepEqual(keys(searchModel(entries, 'body2')), ['body:imp']);
  assert.deepEqual(keys(searchModel(entries, 'housing')), ['body:imp']);
  assert.deepEqual(keys(searchModel(entries, 'arm')), ['component:c1', 'body:f1']);
  assert.equal(searchModel(entries, 'arm')[0].key, 'component:c1', 'the component itself ranks above a body it owns');
  assert.deepEqual(keys(searchModel(entries, 'hidden')), ['body:imp']);
});

test('nothing typed finds nothing, unknown words find nothing, and results are limited', () => {
  assert.deepEqual(searchModel(entries, ''), []);
  assert.deepEqual(searchModel(entries, '   '), []);
  assert.deepEqual(searchModel(entries, 'zzz'), []);
  assert.deepEqual(searchModel(entries, '99'), []);
  const many = modelEntries({ steps: timelineModel({ features: Array.from({ length: 40 }, (_, i) => box(`b${i}`)) }).steps });
  assert.equal(searchModel(many, 'box').length, 12);
  assert.equal(searchModel(many, 'box', 50).length, 40);
});

test('duplicate names are counted and told apart by step number', () => {
  assert.equal(byKey('step:f1').duplicate, 2);
  assert.equal(byKey('step:f3').duplicate, 2);
  assert.equal(byKey('step:f2').duplicate, 0);
  assert.equal(entryDetail(byKey('step:f1')), 'Step 1 · Box · Box 1');
  assert.equal(entryDetail(byKey('step:f3')), 'Step 3 · Move · Move 1');
  assert.equal(entryDetail(byKey('step:f4')), 'Step 4 · Move · Failed');
  assert.equal(entryDetail(byKey('step:f5')), 'Step 5 · Box · After the marker');
  assert.equal(entryDetail(byKey('body:imp')), 'Body · Housing.step · Hidden');
  assert.equal(entryDetail(byKey('body:f1')), 'Body · in Arm');
  assert.equal(entryDetail(byKey('component:c1')), 'Component · 1 body');
});

test('revealing explains what cannot be shown and never plans a marker, visibility or camera change', () => {
  const active = revealPlan(byKey('step:f1'));
  assert.deepEqual(active, { tile: 'f1', row: null, highlight: ['f1'], note: '' });
  assert.match(revealPlan(byKey('step:f5')).note, /after the marker.*marker was not moved/);
  assert.match(revealPlan(byKey('step:f2')).note, /suppressed/);
  assert.match(revealPlan(byKey('step:f4')).note, /failed to rebuild/);
  assert.deepEqual(revealPlan(byKey('step:f5')).highlight, []);
  assert.match(revealPlan(byKey('body:imp')).note, /hidden.*never changes what is shown/);
  assert.deepEqual(revealPlan(byKey('body:imp')).highlight, []);
  assert.deepEqual(revealPlan(byKey('body:f1')), { tile: null, row: { kind: 'body', id: 'f1' }, highlight: ['f1'], note: '' });
  assert.equal(revealPlan(byKey('component:c1')).component, 'c1');
  assert.match(revealPlan(byKey('component:c2')).note, /no bodies/);
  for (const entry of entries) {
    const plan = revealPlan(entry);
    assert.deepEqual(Object.keys(plan).filter((key) => !['tile', 'row', 'highlight', 'note', 'component'].includes(key)), [], 'a reveal plans nothing but view marks');
  }
});

test('edit is separate: offered for steps and the step that made a body, refused with a reason otherwise', () => {
  const stepAt = (index) => entries.find((entry) => entry.kind === 'step' && entry.index === index) ?? null;
  assert.equal(editAvailability(byKey('step:f1'), { stepAt }).available, true);
  assert.equal(editAvailability(byKey('step:f4'), { stepAt }).available, true, 'a failed step opens to be repaired');
  assert.equal(editAvailability(byKey('step:f5'), { stepAt }).available, true);
  assert.match(editAvailability(byKey('step:f2'), { stepAt }).reason, /Unsuppress/);
  assert.equal(editAvailability(byKey('body:f1'), { stepAt }).step.key, 'step:f1');
  assert.match(editAvailability(byKey('body:imp'), { stepAt }).reason, /No timeline step/);
  assert.match(editAvailability(byKey('component:c1'), { stepAt }).reason, /no timeline step/);
  assert.match(editAvailability(byKey('step:f1'), { stepAt, locked: true }).reason, /Finish/);
});

test('the edit context names the open step by its custom name and step number', () => {
  assert.equal(editContext({ features }), null);
  assert.equal(editContext({ features, draft: box('new'), draftIndex: null }), null, 'a new feature has no step yet');
  const named = editContext({ features, draft: features[2], draftIndex: 2 });
  assert.deepEqual([named.title, named.detail, named.customName], ['Editing Bracket', 'Step 3 · Move 1', 'Bracket']);
  const plain = editContext({ features, draft: features[3], draftIndex: 3 });
  assert.deepEqual([plain.title, plain.detail, plain.customName], ['Editing Move 2', 'Step 4', '']);
  const renamed = editContext({ features: features.map((feature, index) => (index === 3 ? { ...feature, name: 'Offset' } : feature)), draft: features[3], draftIndex: 3 });
  assert.equal(renamed.title, 'Editing Offset', 'a rename (or its Undo) shows at the next render');
});
