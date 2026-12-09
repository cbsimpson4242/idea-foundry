import test from 'node:test';
import assert from 'node:assert/strict';
import { MODES, MODE_LABELS, UNAVAILABLE_MODES, choosePick, componentEntity, entityKey, entityLabel, measurementModel, ownerKey, requestEntity, rowTexts, selectEntity } from '../src/inspect.js';

test('Components are a real selection filter, not an unavailable placeholder', () => {
  assert.deepEqual(MODES, ['geometry', 'body', 'component']);
  assert.equal(MODE_LABELS.component, 'Components');
  assert.deepEqual(UNAVAILABLE_MODES, []);
});

test('a component entity is keyed, labelled, owned and requested by its stable id and resolved bodies', () => {
  const frame = componentEntity('frame', ['f1', 'f2'], 'Frame');
  assert.equal(entityKey(frame), 'component|frame');
  assert.equal(entityLabel(frame, { body: (id) => id }), 'Frame');
  assert.equal(ownerKey(frame), 'component:frame');
  assert.deepEqual(requestEntity(frame), { type: 'component', component: 'frame', bodies: ['f1', 'f2'] });
  assert.notEqual(requestEntity(frame).bodies, frame.bodies, 'the request owns a copy of the body list');
  assert.deepEqual(choosePick({ component: frame, body: { type: 'body', body: 'f1' } }, 'component'), frame);
  assert.equal(choosePick({ body: { type: 'body', body: 'f1' } }, 'component'), null, 'component mode never falls back to a body');
});

test('picking a selected component removes it, and a third item starts a new measurement', () => {
  const a = componentEntity('a', ['f1'], 'A'), b = componentEntity('b', ['f2'], 'B'), c = componentEntity('c', ['f3'], 'C');
  assert.deepEqual(selectEntity(selectEntity([], a), a), []);
  assert.deepEqual(selectEntity(selectEntity([], a), b).map((e) => e.component), ['a', 'b']);
  assert.deepEqual(selectEntity([a, b], c).map((e) => e.component), ['c']);
});

test('component rows report the exact aggregate with a body count and no invented mass', () => {
  const frame = componentEntity('frame', ['f1', 'f2'], 'Frame');
  const detail = { kind: 'component', volume: 8000, area: 3200, centroid: [20, 10, 5], faces: 12, bodies: ['f1', 'f2'], component: 'frame' };
  const model = measurementModel([frame], { details: [detail] });
  const texts = rowTexts(model);
  assert.equal(texts['s1.bodies'], '2');
  assert.equal(texts['s1.faces'], '12');
  assert.match(texts['s1.volume'], /^8,?000/);
  assert.match(texts['s1.mass'], /Not available/);
  assert.match(model.sections[0].note, /compound of 2 solid bodies/);
});
