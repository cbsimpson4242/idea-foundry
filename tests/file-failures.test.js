import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createFileFailures } from '../src/file-failures.js';

const failed = (text, extra = {}) => ({ text, failed: true, ...extra });

test('each document keeps its own failure: a second tab\'s failure does not erase the first\'s', () => {
  const store = createFileFailures();
  store.report('project', 'd1', failed('Could not save "A": the disk is full', { save: true }));
  store.report('project', 'd2', failed('Could not save "B": the disk is full', { save: true }));
  assert.equal(store.of('d1').save, 'Could not save "A": the disk is full');
  assert.equal(store.of('d2').save, 'Could not save "B": the disk is full');
  assert.equal(store.current('d1').text, 'Could not save "A": the disk is full', 'the shown document\'s own first');
  assert.equal(store.current('d2').text, 'Could not save "B": the disk is full');
  assert.equal(store.current('d3').docId, 'd2', 'over a third tab: the newest of the others');
});

test('a failed save lasts until a save of that document works, Dismiss or its tab closing', () => {
  const store = createFileFailures();
  store.report('project', 'd1', failed('The save of "A" timed out after it was sent: it may not have been saved.', { save: true }));
  store.report('project', 'd1', { text: 'Save cancelled.' });
  store.report('project', 'd1', { text: '' });
  store.report('parts', 'd1', { text: 'Inserted "Pin"' });
  assert.match(store.current('d1').text, /may not have been saved/, 'information and other sources leave it');
  store.report('project', 'd2', { text: 'Saved "B"', saved: true });
  assert.ok(store.of('d1'), 'another document\'s save leaves it');
  store.report('project', 'd1', { text: '', saved: true });
  assert.equal(store.of('d1'), null, 'a confirmed save clears it, whatever tab is shown (no text said)');
  assert.equal(store.current('d2'), null);

  store.report('project', 'd1', failed('Could not save "A": gone', { save: true }));
  store.dismiss(store.current('d1').key);
  assert.equal(store.current('d1'), null, 'Dismiss');
  store.report('project', 'd1', failed('Could not save "A": gone', { save: true }));
  store.release('d1');
  assert.equal(store.current('d2'), null, 'a closed tab\'s failure goes with it, onto no other tab');
});

test('another failure goes with the same source\'s next message about that document; a failed save stays under it', () => {
  const store = createFileFailures();
  store.report('project', 'd1', failed('Could not save "A": full', { save: true }));
  store.report('project', 'd1', failed('Could not rename "A": busy'));
  assert.equal(store.current('d1').text, 'Could not rename "A": busy', 'the newest shows');
  store.report('parts', 'd1', { text: '' });
  assert.equal(store.current('d1').text, 'Could not rename "A": busy', 'another source\'s clearing leaves it');
  store.report('project', 'd1', { text: 'Renamed to "A2" in the store' });
  assert.equal(store.current('d1').text, 'Could not save "A": full', 'the failed save is still there');
  store.report('parts', 'd1', failed('Could not update "Pin": gone'));
  store.report('parts', 'd1', { text: '' });
  assert.equal(store.of('d1').other, '');
  assert.equal(store.of('d1').save, 'Could not save "A": full');
});

test('a failure about no document (an open that failed) is said once, never as a tab\'s own', () => {
  const store = createFileFailures();
  store.report('project', null, failed('Could not open "Part.foundry.json": not a project'));
  assert.deepEqual(store.current('d1'), { key: { loose: true }, docId: null, text: 'Could not open "Part.foundry.json": not a project' });
  store.release('d9');
  assert.equal(store.current('d1').docId, null, 'closing the tab made for it does not attach it to another');
  store.report('recovery', 'd1', { text: 'Recovered' });
  assert.ok(store.current('d1'), 'another source leaves it');
  store.report('project', 'd1', { text: 'Opened "Other"' });
  assert.equal(store.current('d1'), null, 'the same source\'s next message ends it');
  store.report('project', null, failed('Could not open "X": gone'));
  store.dismiss(store.current('d1').key);
  assert.equal(store.current('d1'), null);
});

test('another document\'s failure is named over a tab only while it is news: a new or switched-to tab starts without it', () => {
  const store = createFileFailures();
  store.report('parts', 'd1', failed('Could not insert "Frame": it would make a loop', { shownId: 'd1' }));
  assert.equal(store.current('d2'), null, 'raised over its own tab: another tab does not inherit it');
  assert.equal(store.current('d1').text, 'Could not insert "Frame": it would make a loop', 'its own tab still says it');
  store.report('project', 'd1', failed('Could not save "A": full', { save: true, shownId: 'd2' }));
  assert.equal(store.current('d2').docId, 'd1', 'raised while d2 is shown: named over d2');
  store.seen();
  assert.equal(store.current('d2'), null, 'after a tab switch d2 starts without it');
  assert.equal(store.current('d3'), null, 'and so does a new tab');
  assert.equal(store.current('d1').text, 'Could not save "A": full', 'it stays with its own document');
});
