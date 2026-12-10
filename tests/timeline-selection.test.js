import test from 'node:test';
import assert from 'node:assert/strict';
import { clickSelection, EMPTY_SELECTION, extendSelection, pruneSelection, targetsFor } from '../src/timeline-selection.js';

const order = ['f1', 'f2', 'f3', 'f4', 'f5', 'f6'];
const click = (selection, id, modifiers) => clickSelection(selection, id, order, modifiers);

test('a plain click selects only that step and moves the anchor there', () => {
  const one = click(EMPTY_SELECTION, 'f3');
  assert.deepEqual(one, { ids: ['f3'], anchor: 'f3', primary: 'f3' });
  const two = click({ ids: ['f1', 'f2', 'f5'], anchor: 'f5', primary: 'f5' }, 'f4');
  assert.deepEqual(two, { ids: ['f4'], anchor: 'f4', primary: 'f4' });
  assert.equal(click(one, 'nope'), one, 'an unknown step changes nothing');
});

test('Shift+click selects the contiguous range from the anchor, in either direction, and keeps the anchor', () => {
  const start = click(EMPTY_SELECTION, 'f2');
  const forward = click(start, 'f5', { range: true });
  assert.deepEqual(forward, { ids: ['f2', 'f3', 'f4', 'f5'], anchor: 'f2', primary: 'f5' });
  const backward = click(click(EMPTY_SELECTION, 'f5'), 'f2', { range: true });
  assert.deepEqual(backward.ids, ['f2', 'f3', 'f4', 'f5'], 'a range upward lists the steps in timeline order');
  assert.equal(backward.anchor, 'f5');
  // A second Shift+click re-spans from the same anchor: the range shrinks or flips, it does not grow.
  assert.deepEqual(click(forward, 'f3', { range: true }).ids, ['f2', 'f3']);
  assert.deepEqual(click(forward, 'f1', { range: true }).ids, ['f1', 'f2']);
  // Without an anchor a Shift+click selects just the step and anchors there.
  assert.deepEqual(click(EMPTY_SELECTION, 'f4', { range: true }), { ids: ['f4'], anchor: 'f4', primary: 'f4' });
});

test('Ctrl/Cmd+click toggles one step in or out and always moves the anchor there', () => {
  const a = click(click(EMPTY_SELECTION, 'f1'), 'f4', { toggle: true });
  assert.deepEqual(a, { ids: ['f1', 'f4'], anchor: 'f4', primary: 'f4' });
  const b = click(a, 'f2', { toggle: true });
  assert.deepEqual(b.ids, ['f1', 'f2', 'f4'], 'kept in timeline order');
  const c = click(b, 'f4', { toggle: true });
  assert.deepEqual(c.ids, ['f1', 'f2']);
  assert.equal(c.anchor, 'f4', 'toggling out moves the anchor too');
  assert.equal(c.primary, 'f2', 'the primary falls back to a step still selected');
  const none = click(click(EMPTY_SELECTION, 'f3'), 'f3', { toggle: true });
  assert.deepEqual(none, { ids: [], anchor: 'f3', primary: null });
});

test('Shift after Ctrl: the range starts at the Ctrl-clicked step and replaces the selection; Shift+Ctrl adds it', () => {
  const picked = click(click(EMPTY_SELECTION, 'f1'), 'f4', { toggle: true });
  assert.deepEqual(click(picked, 'f6', { range: true }).ids, ['f4', 'f5', 'f6'], 'a plain Shift range replaces the earlier picks');
  const added = click(picked, 'f6', { range: true, toggle: true });
  assert.deepEqual(added.ids, ['f1', 'f4', 'f5', 'f6'], 'Shift+Ctrl adds the range to the selection');
  assert.equal(added.anchor, 'f4');
  // A Ctrl toggle-out still anchors there: the next Shift range runs from it.
  const out = click(click(click(EMPTY_SELECTION, 'f2'), 'f5', { toggle: true }), 'f5', { toggle: true });
  assert.deepEqual(click(out, 'f3', { range: true }).ids, ['f3', 'f4', 'f5']);
});

test('Shift+Arrow extends and shrinks from the anchor; at an end nothing changes', () => {
  const start = click(EMPTY_SELECTION, 'f3');
  const right = extendSelection(start, 'f3', 1, order);
  assert.deepEqual([right.selection.ids, right.focus], [['f3', 'f4'], 'f4']);
  const further = extendSelection(right.selection, 'f4', 1, order);
  assert.deepEqual(further.selection.ids, ['f3', 'f4', 'f5']);
  const back = extendSelection(further.selection, 'f5', -1, order);
  assert.deepEqual(back.selection.ids, ['f3', 'f4'], 'moving back toward the anchor shrinks the range');
  const past = extendSelection(click(EMPTY_SELECTION, 'f3'), 'f3', -1, order);
  assert.deepEqual(past.selection.ids, ['f2', 'f3']);
  const end = extendSelection(click(EMPTY_SELECTION, 'f6'), 'f6', 1, order);
  assert.deepEqual([end.selection.ids, end.focus], [['f6'], 'f6']);
  const fresh = extendSelection(EMPTY_SELECTION, 'f2', 1, order);
  assert.deepEqual([fresh.selection.ids, fresh.selection.anchor], [['f2', 'f3'], 'f2'], 'with no anchor the focused step becomes it');
});

test('pruning drops deleted steps; menu targets are the selection only when the step is part of it', () => {
  const selection = { ids: ['f2', 'f3', 'f5'], anchor: 'f3', primary: 'f5' };
  assert.equal(pruneSelection(selection, order), selection, 'nothing gone: the same object');
  assert.deepEqual(pruneSelection(selection, ['f1', 'f2', 'f4']), { ids: ['f2'], anchor: null, primary: 'f2' });
  assert.deepEqual(targetsFor(selection, 'f3'), ['f2', 'f3', 'f5']);
  assert.deepEqual(targetsFor(selection, 'f4'), ['f4']);
});
