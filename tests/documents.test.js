import assert from 'node:assert/strict';
import { test } from 'node:test';
import { closeTarget, createDocumentList, dropIndex, findOpenFile, isUntouched, moveItem, stepFrom } from '../src/documents.js';

const doc = (id) => ({ id });
const ids = (list) => list.docs.map((item) => item.id);

test('a new document goes after the last tab and becomes active; the first one is active by itself', () => {
  const list = createDocumentList();
  const [a, b, c] = ['a', 'b', 'c'].map(doc);
  list.add(a, { activate: false });
  assert.equal(list.active, a, 'the only document is active');
  list.add(b);
  assert.equal(list.active, b);
  list.add(c, { activate: false });
  assert.deepEqual(ids(list), ['a', 'b', 'c']);
  assert.equal(list.active, b, 'a document added in the background leaves the active one');
  assert.equal(list.add(a), a, 'adding a document twice changes nothing');
  assert.deepEqual(ids(list), ['a', 'b', 'c']);
  assert.equal(list.byId('c'), c);
  assert.equal(list.byId('x'), null);
  assert.equal(list.size, 3);
});

test('closing the active tab shows its right-hand neighbour, or the left one when it was last; other closes keep the active tab', () => {
  const list = createDocumentList();
  const [a, b, c, d] = ['a', 'b', 'c', 'd'].map(doc);
  for (const item of [a, b, c, d]) list.add(item);
  list.setActive(b);
  assert.equal(list.remove(b), c, 'the right-hand neighbour');
  assert.deepEqual(ids(list), ['a', 'c', 'd']);
  list.setActive(d);
  assert.equal(list.remove(d), c, 'the last tab: its left neighbour');
  assert.equal(list.remove(a), c, 'closing another tab keeps the active one');
  assert.deepEqual(ids(list), ['c']);
  assert.equal(list.remove(c), null, 'no tab left');
  assert.equal(list.size, 0);
  // The rule on its own, for a caller that must decide before it removes anything.
  assert.equal(closeTarget([a, b, c], b, b), c);
  assert.equal(closeTarget([a, b, c], c, c), b);
  assert.equal(closeTarget([a, b, c], a, c), c);
  assert.equal(closeTarget([a], a, a), null);
  assert.equal(closeTarget([a, b], doc('x'), b), b, 'a document that is not in the list changes nothing');
});

test('reorder moves one tab and keeps the active one', () => {
  const list = createDocumentList();
  const [a, b, c] = ['a', 'b', 'c'].map(doc);
  for (const item of [a, b, c]) list.add(item);
  list.setActive(a);
  assert.equal(list.move(a, 2), true);
  assert.deepEqual(ids(list), ['b', 'c', 'a']);
  assert.equal(list.active, a);
  assert.equal(list.move(c, 0), true);
  assert.deepEqual(ids(list), ['c', 'b', 'a']);
  assert.equal(list.move(c, 0), false, 'no move');
  assert.equal(list.move(b, 99), true, 'clamped to the end');
  assert.deepEqual(ids(list), ['c', 'a', 'b']);
  assert.equal(list.move(doc('x'), 0), false);
  assert.deepEqual(moveItem(['p', 'q', 'r'], 0, -4), ['p', 'q', 'r'], 'clamped to the start: no move');
  assert.deepEqual(moveItem(['p', 'q', 'r'], 2, 0), ['r', 'p', 'q']);
  const same = ['p'];
  assert.equal(moveItem(same, 0, 3), same, 'the same array when nothing moves');
});

test('a dragged tab drops where its centre passes the other tabs\' centres', () => {
  assert.equal(dropIndex([50, 150, 250], 10), 0);
  assert.equal(dropIndex([50, 150, 250], 60), 1);
  assert.equal(dropIndex([50, 150, 250], 200), 2);
  assert.equal(dropIndex([50, 150, 250], 900), 3);
  assert.equal(dropIndex([], 900), 0);
});

test('Next and Previous wrap around; with one tab there is nowhere to go', () => {
  const [a, b, c] = ['a', 'b', 'c'].map(doc);
  assert.equal(stepFrom([a, b, c], a, 1), b);
  assert.equal(stepFrom([a, b, c], c, 1), a);
  assert.equal(stepFrom([a, b, c], a, -1), c);
  assert.equal(stepFrom([a], a, 1), null);
  assert.equal(stepFrom([a, b], a, 0), null);
  const list = createDocumentList();
  for (const item of [a, b, c]) list.add(item);
  assert.equal(list.step(1), a, 'from the last tab, the next one is the first');
  assert.equal(list.step(-1), b);
});

test('only an untouched empty Untitled document is reused by Open', () => {
  assert.equal(isUntouched({}), true);
  assert.equal(isUntouched({ named: true }), false, 'named');
  assert.equal(isUntouched({ handle: {} }), false, 'opened from or saved to a file');
  assert.equal(isUntouched({ dirty: true }), false, 'unsaved changes (a rename)');
  assert.equal(isUntouched({ steps: 1 }), false, 'has steps');
  assert.equal(isUntouched({ canUndo: true }), false, 'everything undone is still a history');
  assert.equal(isUntouched({ canRedo: true }), false);
  assert.equal(isUntouched({ busy: true }), false, 'an open command, a running operation or a project on its way in');
});

test('an open file is found only through handles that say they are the same entry', async () => {
  const handle = (name, { comparable = true, throws = false } = {}) => ({
    name,
    ...(comparable ? { async isSameEntry(other) { if (throws) throw new Error('gone'); return other?.name === name; } } : {}),
  });
  const [a, b, c] = ['a', 'b', 'c'].map(doc);
  const entries = [{ doc: a, handle: null }, { doc: b, handle: handle('part.json') }, { doc: c, handle: handle('other.json') }];
  assert.equal(await findOpenFile(entries, handle('part.json')), b);
  assert.equal(await findOpenFile(entries, handle('new.json')), null);
  assert.equal(await findOpenFile(entries, null), null, 'a file without a handle (a plain file chooser) is never taken for an open one');
  assert.equal(await findOpenFile(entries, handle('part.json', { comparable: false })), null, 'a handle that cannot compare itself');
  assert.equal(await findOpenFile(entries, handle('part.json', { throws: true })), null, 'a comparison that fails is not a match');
  const same = handle('x.json');
  assert.equal(await findOpenFile([{ doc: a, handle: same }], same), a, 'the very same handle');
});
