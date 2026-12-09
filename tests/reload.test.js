import assert from 'node:assert/strict';
import { test } from 'node:test';
import { RELOAD_NOTE_MAX_AGE, asksBeforeLeaving, documentsNote, documentsReloadPlan, isReloadKey, notedCopy, notedDocuments, parseReloadNote, reloadNote, reloadPlan, updatedText } from '../src/reload.js';
import { createMemoryRecoveryStore, createRecoveryKeeper } from '../src/recovery.js';

const key = (init) => ({ key: '', code: '', ctrlKey: false, metaKey: false, shiftKey: false, altKey: false, ...init });

test('the reload keys are Ctrl+R, Ctrl+Shift+R, F5 and Ctrl+F5, with Cmd for Ctrl', () => {
  for (const event of [
    key({ key: 'r', code: 'KeyR', ctrlKey: true }),
    key({ key: 'R', code: 'KeyR', ctrlKey: true, shiftKey: true }),
    key({ key: 'r', code: 'KeyR', metaKey: true }),
    key({ key: 'R', code: 'KeyR', metaKey: true, shiftKey: true }),
    key({ key: 'F5', code: 'F5' }),
    key({ key: 'F5', code: 'F5', ctrlKey: true }),
    key({ key: 'F5', code: 'F5', shiftKey: true }),
    // A layout that types no Latin letters: the physical R key.
    key({ key: 'к', code: 'KeyR', ctrlKey: true }),
  ]) assert.equal(isReloadKey(event), true, JSON.stringify(event));
});

test('other keys are not reload keys', () => {
  for (const event of [
    key({ key: 'r', code: 'KeyR' }), // R alone is the sketch Rectangle
    key({ key: 'R', code: 'KeyR', shiftKey: true }),
    key({ key: 'r', code: 'KeyR', ctrlKey: true, altKey: true }),
    key({ key: 'F5', code: 'F5', altKey: true }),
    key({ key: 's', code: 'KeyS', ctrlKey: true }),
    key({ key: 'F6', code: 'F6' }),
    // On a layout with another Latin letter on the physical R key, the typed letter decides (as the browser does).
    key({ key: 'p', code: 'KeyR', ctrlKey: true }),
    key({ key: 'Control', code: 'ControlLeft', ctrlKey: true }),
  ]) assert.equal(isReloadKey(event), false, JSON.stringify(event));
  assert.equal(isReloadKey(null), false);
});

test('the question is skipped only when everything unsaved is in a copy', () => {
  assert.deepEqual(reloadPlan({ outcome: 'written', ownId: 'tab.a' }), { skipQuestion: true, note: 'tab.a' });
  assert.deepEqual(reloadPlan({ outcome: 'nothing', ownId: 'tab.a' }), { skipQuestion: true, note: null }, 'an empty workspace: an ordinary reload, no note');
  assert.deepEqual(reloadPlan({ outcome: 'failed', ownId: 'tab.a' }), { skipQuestion: false, note: null }, 'copies off or the write failed');
  assert.deepEqual(reloadPlan({ outcome: 'timeout', ownId: 'tab.a' }), { skipQuestion: false, note: null }, 'the write did not finish in time');
  // A copy still waiting to come back after an earlier key reload is named again.
  assert.deepEqual(reloadPlan({ outcome: 'nothing', ownId: 'tab.b', carried: 'tab.a' }), { skipQuestion: true, note: 'tab.a' });
  assert.deepEqual(reloadPlan({ outcome: 'written', ownId: 'tab.b', carried: 'tab.a' }), { skipQuestion: true, note: 'tab.a' });
  assert.deepEqual(reloadPlan({ outcome: 'failed', ownId: 'tab.b', carried: 'tab.a' }), { skipQuestion: false, note: 'tab.a' }, 'its copy still exists, but this page\'s unsaved work is asked about');
});

test('leaving asks with unsaved work or an open command, except after a key reload or in an automated browser', () => {
  assert.equal(asksBeforeLeaving({ dirty: true }), true);
  assert.equal(asksBeforeLeaving({ dirty: false, openWork: 'sketch' }), true);
  assert.equal(asksBeforeLeaving({ dirty: false, openWork: 'command' }), true);
  assert.equal(asksBeforeLeaving({ dirty: false, openWork: null }), false);
  assert.equal(asksBeforeLeaving({ dirty: true, keyReload: true }), false);
  assert.equal(asksBeforeLeaving({ dirty: true, openWork: 'command', webdriver: true }), false);
});

test('a note round-trips and anything else reads as no note', () => {
  const note = parseReloadNote(reloadNote({ id: 'tab.a', tab: 'tab', savedAt: 1000, now: 2000 }));
  assert.deepEqual(note, { v: 1, id: 'tab.a', tab: 'tab', savedAt: 1000, at: 2000 });
  // A copy of a document that was saved in a file says so, and comes back as saved.
  assert.deepEqual(parseReloadNote(reloadNote({ id: 'tab.a', tab: 'tab', savedAt: 1000, saved: true, now: 2000 })), { v: 1, id: 'tab.a', tab: 'tab', savedAt: 1000, at: 2000, saved: true });
  for (const text of [null, undefined, '', 'not json', '{}', '[]', 'null', JSON.stringify({ v: 2, id: 'a', tab: 't', savedAt: 1, at: 1 }),
    JSON.stringify({ v: 1, id: 3, tab: 't', savedAt: 1, at: 1 }), JSON.stringify({ v: 1, id: 'a', tab: 't', at: 1 }), JSON.stringify({ v: 1, id: 'a', tab: 't', savedAt: 1, at: 'x' })]) {
    assert.equal(parseReloadNote(text), null, String(text));
  }
});

test('a note is valid only for this tab, while recent, for a copy that is on offer with that write or a newer one', () => {
  const now = 1_000_000;
  const copy = { id: 'tab.a', tab: 'tab', savedAt: 900_000, steps: 3 };
  const other = { id: 'tab.b', tab: 'tab', savedAt: 950_000, steps: 1 };
  const note = { v: 1, id: 'tab.a', tab: 'tab', savedAt: 900_000, at: 990_000 };
  assert.equal(notedCopy(note, { tab: 'tab', offers: [other, copy], now }), copy);
  assert.equal(notedCopy({ ...note, savedAt: 899_000 }, { tab: 'tab', offers: [copy], now }), copy, 'a newer write of the same page');
  assert.equal(notedCopy({ ...note, savedAt: 901_000 }, { tab: 'tab', offers: [copy], now }), null, 'an older copy than the note recorded');
  assert.equal(notedCopy(note, { tab: 'other', offers: [copy], now }), null, 'another tab');
  assert.equal(notedCopy(note, { tab: 'tab', offers: [other], now }), null, 'the copy is not on offer (gone, or a live page holds it)');
  assert.equal(notedCopy(note, { tab: 'tab', offers: [{ ...copy, tab: 'other' }], now }), null, 'the copy belongs to another tab');
  assert.equal(notedCopy({ ...note, at: now - RELOAD_NOTE_MAX_AGE - 1 }, { tab: 'tab', offers: [copy], now }), null, 'too old');
  assert.equal(notedCopy({ ...note, at: now + 120_000 }, { tab: 'tab', offers: [copy], now }), null, 'from the future');
  assert.equal(notedCopy(null, { tab: 'tab', offers: [copy], now }), null);
});

test('the keeper reports when its stored copy was written, so a note can name that exact write', async () => {
  const store = createMemoryRecoveryStore();
  let time = 5000;
  let snapshot = { name: 'Bracket', named: true, features: [{ id: 'f1', type: 'box' }], metadata: {}, timelinePosition: 1, sketch: null };
  const keeper = createRecoveryKeeper({ store, key: 'tab.a', tab: 'tab', read: () => snapshot, now: () => time });
  assert.equal(keeper.savedAt, null);
  assert.equal(await keeper.flush(), true);
  assert.equal(keeper.stored, true);
  assert.equal(keeper.savedAt, 5000);
  const [summary] = await store.list();
  assert.equal(summary.savedAt, keeper.savedAt);
  time = 6000;
  await keeper.flush();
  assert.equal(keeper.savedAt, 6000);
  // Nothing left to keep: the copy is deleted and there is no write to name.
  snapshot = null;
  assert.equal(await keeper.flush(), true);
  assert.equal(keeper.stored, false);
  assert.equal(keeper.savedAt, null);
});

test('the update advice promises the work back only while copies are kept', () => {
  assert.match(updatedText({ copies: true }), /Ctrl\+R to reload: your unsaved work comes back/);
  assert.match(updatedText({ copies: false }), /Save your work, then press Ctrl\+R/);
  assert.doesNotMatch(updatedText({ copies: false }), /comes back with it/);
});

// ---- Document tabs: one reload brings every open tab back -------------------------------------------------------------------
test('with several tabs the question is skipped only when every tab\'s work is kept, and the note lists the tabs in order', () => {
  const written = (id, savedAt, saved = false) => ({ outcome: 'written', ownId: id, savedAt, saved, carried: null });
  const empty = { outcome: 'nothing', ownId: 'p.9', savedAt: null, saved: false, carried: null };
  assert.deepEqual(documentsReloadPlan([written('p.1', 10), empty, written('p.3', 30, true)], 2), {
    skipQuestion: true, note: { docs: [{ id: 'p.1', savedAt: 10, saved: false }, { empty: true }, { id: 'p.3', savedAt: 30, saved: true }], active: 2 },
  });
  // A tab whose write failed is not in the note, and the browser asks first; the active tab moves to its neighbour.
  assert.deepEqual(documentsReloadPlan([written('p.1', 10), { outcome: 'failed', ownId: 'p.2', carried: null }], 1), {
    skipQuestion: false, note: { docs: [{ id: 'p.1', savedAt: 10, saved: false }], active: 0 },
  });
  assert.equal(documentsReloadPlan([written('p.1', 10), { outcome: 'timeout', ownId: 'p.2', carried: null }], 0).skipQuestion, false);
  // A tab still waiting for the copy an earlier key reload noted names that copy again.
  assert.deepEqual(documentsReloadPlan([{ outcome: 'nothing', ownId: 'p.1', carried: { id: 'old.1', savedAt: 5, saved: true } }, written('p.2', 20)], 0), {
    skipQuestion: true, note: { docs: [{ id: 'old.1', savedAt: 5, saved: true }, { id: 'p.2', savedAt: 20, saved: false }], active: 0 },
  });
  // Only empty tabs: nothing to bring back, an ordinary reload with no note.
  assert.deepEqual(documentsReloadPlan([empty, empty], 1), { skipQuestion: true, note: null });
  assert.deepEqual(documentsReloadPlan([{ outcome: 'failed', ownId: 'p.1', carried: null }], 0), { skipQuestion: false, note: null });
});

test('a several-tab note round-trips; a broken one reads as no note', () => {
  const text = documentsNote({ tab: 't', docs: [{ id: 't.a.1', savedAt: 10, saved: true }, { empty: true }], active: 1, now: 50 });
  assert.deepEqual(parseReloadNote(text), { v: 2, tab: 't', at: 50, active: 1, docs: [{ id: 't.a.1', savedAt: 10, saved: true }, { empty: true }] });
  for (const note of [{ v: 2, tab: 't', at: 1, active: 0, docs: [] }, { v: 2, tab: 't', at: 1, active: 0, docs: [{ id: 3, savedAt: 1 }] }, { v: 2, tab: 't', at: 1, docs: [{ empty: true }] },
    { v: 2, tab: 't', at: 1, active: 0, docs: [{ id: 'a' }] }, { v: 2, at: 1, active: 0, docs: [{ empty: true }] }]) {
    assert.equal(parseReloadNote(JSON.stringify(note)), null, JSON.stringify(note));
  }
});

test('the tabs a note brings back: in order, the active one kept, a copy that is gone left out', () => {
  const now = 1_000_000;
  const a = { id: 't.p.1', tab: 't', savedAt: 900_000, steps: 3 };
  const b = { id: 't.p.2', tab: 't', savedAt: 910_000, steps: 1 };
  const note = { v: 2, tab: 't', at: 990_000, active: 2, docs: [{ id: a.id, savedAt: a.savedAt }, { empty: true }, { id: b.id, savedAt: b.savedAt, saved: true }] };
  assert.deepEqual(notedDocuments(note, { tab: 't', offers: [b, a], now }), { docs: [{ summary: a, saved: false }, { empty: true }, { summary: b, saved: true }], active: 2 });
  // The active tab's copy is gone: its left neighbour is shown instead.
  assert.deepEqual(notedDocuments(note, { tab: 't', offers: [a], now }), { docs: [{ summary: a, saved: false }, { empty: true }], active: 1 });
  // An older copy than the note recorded does not count.
  assert.deepEqual(notedDocuments(note, { tab: 't', offers: [{ ...a, savedAt: 1 }, b], now }), { docs: [{ empty: true }, { summary: b, saved: true }], active: 1 });
  assert.equal(notedDocuments(note, { tab: 't', offers: [], now }), null, 'no copy left: nothing comes back by itself');
  assert.equal(notedDocuments(note, { tab: 'other', offers: [a, b], now }), null, 'another tab');
  assert.equal(notedDocuments({ ...note, at: now - RELOAD_NOTE_MAX_AGE - 1 }, { tab: 't', offers: [a, b], now }), null, 'too old');
  assert.equal(notedDocuments({ ...note, at: now + 120_000 }, { tab: 't', offers: [a, b], now }), null, 'from the future');
  assert.equal(notedDocuments(null, { tab: 't', offers: [a], now }), null);
  // A note of the one-document format (left by an older page) is one tab.
  const old = { v: 1, id: a.id, tab: 't', savedAt: a.savedAt, at: 990_000, saved: true };
  assert.deepEqual(notedDocuments(old, { tab: 't', offers: [a], now }), { docs: [{ summary: a, saved: true }], active: 0 });
});
