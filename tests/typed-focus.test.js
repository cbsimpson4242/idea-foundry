import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ringOrder, takesTyping } from '../src/typed-focus.js';

test('Tab goes round the values on the canvas: after the last the first, Shift+Tab the other way, one value stays itself', () => {
  // A Cylinder's Diameter (0) and Height (1): Height, Tab, Diameter, Tab, Height.
  assert.deepEqual(ringOrder(2, 1), [0, 1]);
  assert.deepEqual(ringOrder(2, 0), [1, 0]);
  assert.deepEqual(ringOrder(2, 0, true), [1, 0]);
  // A Box's Length, Width, Height; Press Pull's push, tilt, tilt.
  assert.deepEqual(ringOrder(3, 0), [1, 2, 0]);
  assert.deepEqual(ringOrder(3, 2), [0, 1, 2], 'past the last, the first');
  assert.deepEqual(ringOrder(3, 0, true), [2, 1, 0], 'before the first, the last');
  assert.deepEqual(ringOrder(6, 5).slice(0, 2), [0, 1], 'Move: from the Z ring back to the X arrow');
  assert.deepEqual(ringOrder(1, 0), [0], 'a single value: Tab stays on it');
  assert.deepEqual(ringOrder(1, 0, true), [0]);
  // Nothing to go round, or a place outside the ring.
  assert.deepEqual(ringOrder(0, 0), []);
  assert.deepEqual(ringOrder(3, -1), []);
  assert.deepEqual(ringOrder(3, 3), []);
  assert.deepEqual(ringOrder(2.5, 0), []);
});

test('typing elsewhere: text-like inputs, text areas, selects and editable regions take typing; buttons and boxes do not', () => {
  for (const type of ['text', 'number', 'search', '', 'TEXT']) assert.equal(takesTyping({ tagName: 'INPUT', type }), true, `input ${type || '(no type)'}`);
  for (const type of ['checkbox', 'radio', 'range', 'button', 'submit', 'color', 'file']) assert.equal(takesTyping({ tagName: 'INPUT', type }), false, `input ${type}`);
  assert.equal(takesTyping({ tagName: 'TEXTAREA' }), true);
  assert.equal(takesTyping({ tagName: 'select' }), true, 'a select takes type-ahead keys');
  assert.equal(takesTyping({ tagName: 'DIV', isContentEditable: true }), true);
  assert.equal(takesTyping({ tagName: 'DIV', isContentEditable: false }), false);
  assert.equal(takesTyping({ tagName: 'BUTTON' }), false, 'the ribbon button that started the command');
  assert.equal(takesTyping({ tagName: 'BODY' }), false, 'focus given to the page by a canvas press');
  assert.equal(takesTyping(null), false);
  assert.equal(takesTyping(undefined), false);
  assert.equal(takesTyping({}), false);
});
