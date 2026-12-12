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
  store.report('project', 'd2', { text: '', saved: true, shownId: 'd1' });
  assert.ok(store.current('d1'), 'a tab that finishes loading behind the shown one leaves it');
  store.report('project', 'd2', { text: 'Opened "Behind"', shownId: 'd1' });
  assert.ok(store.current('d1'), 'a message about another document leaves it');
  store.report('project', 'd1', { text: 'Opened "Other"', shownId: 'd1' });
  assert.equal(store.current('d1'), null, 'the same source\'s next message about the shown document ends it');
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
  store.announce(store.current('d2').key);
  store.seen();
  assert.equal(store.current('d2'), null, 'after a tab switch d2 starts without it');
  assert.equal(store.current('d3'), null, 'and so does a new tab');
  assert.equal(store.current('d1').text, 'Could not save "A": full', 'it stays with its own document');
});

test('another document\'s failure raised while the shown tab has its own is said once, named, after it', () => {
  const store = createFileFailures();
  store.report('project', 'dA', failed('Could not save "A": full', { save: true, shownId: 'dA' }));
  store.report('project', 'dB', failed('Could not save "B": gone', { save: true, shownId: 'dA' }));
  assert.equal(store.current('dA').text, 'Could not save "A": full', 'the shown tab\'s own first');
  store.announce(store.current('dA').key);
  store.dismiss(store.current('dA').key);
  const named = store.current('dA');
  assert.equal(named.docId, 'dB', 'then the other document\'s, named');
  assert.equal(named.key.named, true);
  store.announce(named.key);
  store.seen();
  assert.equal(store.current('dA'), null, 'said once: after the next tab switch it is not named again');
  assert.equal(store.current('dB').text, 'Could not save "B": gone', 'its own tab keeps it');

  // News not said yet (the user switched away while the own failure showed) is said over the next tab, after that tab's own.
  store.report('project', 'dC', failed('Could not save "C": gone', { save: true, shownId: 'dB' }));
  store.announce(store.current('dB').key);
  store.seen();
  assert.equal(store.current('dD').docId, 'dC', 'not said over dB: said over the next tab');
});

test('Dismiss on another document\'s named failure ends the announcement; that document keeps its own', () => {
  const store = createFileFailures();
  store.report('project', 'd1', failed('Could not save "A": full', { save: true, shownId: 'd2' }));
  const named = store.current('d2');
  assert.equal(named.key.named, true);
  store.dismiss(named.key);
  assert.equal(store.current('d2'), null, 'no longer named over d2');
  assert.equal(store.current('d1').text, 'Could not save "A": full', 'still shown, plainly, over its own tab');
  store.dismiss(store.current('d1').key);
  assert.equal(store.of('d1'), null, 'Dismiss over its own tab removes it');
});
