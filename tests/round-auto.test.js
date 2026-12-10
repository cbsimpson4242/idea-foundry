import assert from 'node:assert/strict';
import { test } from 'node:test';
import { autoFilletEdges, roundSessionKey, selectionKey, splitTypedSign } from '../src/round-auto.js';

// How Fillet starts by itself on an edge selection, which keys it takes, and what a typed minus means (src/round-auto.js).
const edge = (key, body = 'b1', extra = {}) => ({ key, body, ...extra });

test('an edge selection arms Fillet only when the preference is on and nothing else is going on', () => {
  const edges = [edge('e1'), edge('e2')];
  assert.equal(autoFilletEdges({ enabled: true, idle: true, edges }), edges);
  assert.equal(autoFilletEdges({ enabled: false, idle: true, edges }), null, 'preference off: as before');
  assert.equal(autoFilletEdges({ enabled: true, idle: false, edges }), null, 'a command or a sketch is open');
  assert.equal(autoFilletEdges({ enabled: true, idle: true, edges: [] }), null, 'no edges');
  assert.equal(autoFilletEdges({ enabled: true, idle: true, edges, others: 1 }), null, 'a face or body is selected too');
  assert.equal(autoFilletEdges({ enabled: true, idle: true, edges: [edge('e1'), edge('e2', 'b2')] }), null, 'two bodies');
  assert.equal(autoFilletEdges({ enabled: true, idle: true, edges: [edge('e1', 'b1', { roundable: false })] }), null, 'an edge that cannot be rounded');
});

test('Esc puts an armed Fillet away for that selection only', () => {
  const edges = [edge('e2'), edge('e1')];
  assert.equal(selectionKey(['e1', 'e2']), selectionKey(['e2', 'e1']), 'order does not matter');
  assert.equal(autoFilletEdges({ enabled: true, idle: true, edges, dismissed: selectionKey(['e1', 'e2']) }), null);
  assert.equal(autoFilletEdges({ enabled: true, idle: true, edges: [...edges, edge('e3')], dismissed: selectionKey(['e1', 'e2']) }).length, 3, 'a changed selection arms it again');
});

test('D, C, A and T are the Fillet keys; modifiers and repeats are not', () => {
  assert.equal(roundSessionKey({ key: 'd' }), 'fillet');
  assert.equal(roundSessionKey({ key: 'C' }), 'chamfer');
  assert.equal(roundSessionKey({ key: 'a' }), 'angle');
  assert.equal(roundSessionKey({ key: 't' }), 'chain');
  assert.equal(roundSessionKey({ key: 'f' }), null);
  assert.equal(roundSessionKey({ key: 'd', ctrlKey: true }), null);
  assert.equal(roundSessionKey({ key: 'd', metaKey: true }), null);
  assert.equal(roundSessionKey({ key: 'd', altKey: true }), null);
  assert.equal(roundSessionKey({ key: 'd', repeat: true }), null);
  assert.equal(roundSessionKey({}), null);
});

test('a typed minus means a chamfer; the size keeps its text without the sign', () => {
  const parse = (text) => { const value = Number(String(text).trim()); return String(text).trim() === '' ? NaN : value; };
  assert.deepEqual(splitTypedSign('-2', parse), { negative: true, text: '2' });
  assert.deepEqual(splitTypedSign(' -1.25 ', parse), { negative: true, text: '1.25' });
  assert.deepEqual(splitTypedSign('2', parse), { negative: false, text: '2' });
  assert.deepEqual(splitTypedSign('-', parse), { negative: false, text: '-' }, 'not a number yet: left as typed');
  assert.deepEqual(splitTypedSign('', parse), { negative: false, text: '' });
  assert.deepEqual(splitTypedSign('-0', parse), { negative: false, text: '-0' }, 'zero is no size either way');
  // An expression whose value is negative but that does not start with a plain minus: the magnitude as a number.
  const expression = (text) => (text === '1-3' ? -2 : parse(text));
  assert.deepEqual(splitTypedSign('1-3', expression, (value) => value.toFixed(1)), { negative: true, text: '2.0' });
});
