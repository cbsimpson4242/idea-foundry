// The project store as the user sees it, without a page or a network (src/store-model.js, src/store-drafts.js, and the store
// bindings in src/reload.js's notes): the machine name, times and sizes, the Projects panel's filter, sort and keyboard selection,
// the backup and store state lines, each document's one status line, the save conflict in words, which draft is offered, the
// draft schedule with a fake clock, and reload notes that carry a tab's store project and save.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  CONFLICT_CHOICES, LOW_SPACE, MACHINE_KEY, backupText, cleanMachineName, describeConflict, describeDraft, documentStatus, draftCopyName, draftLine, draftToOffer, exactTime, formatBytes, keptSelection,
  heldProject, LARGE_GEOMETRY, matchesQuery, panelRows, problemLines, projectSummary, readMachineName, relativeTime, stepSelection, storeBinding, storeFailure, storeStateLine, validSession, writeMachineName,
} from '../src/store-model.js';
import { DRAFT_TIMING, createDraftScheduler } from '../src/store-drafts.js';
import { documentsNote, documentsReloadPlan, notedDocuments, parseReloadNote } from '../src/reload.js';
import { StoreError } from '../src/store-client.js';

const memory = () => { const map = new Map(); return { getItem: (key) => map.get(key) ?? null, setItem: (key, value) => map.set(key, String(value)), map }; };
const ID = 'abcdefghij0123456789';
const NOW = new Date(2026, 11, 3, 15, 0, 0).getTime();
const ago = (ms) => new Date(NOW - ms).toISOString();

test('the machine name: cleaned, kept in this browser, and blocked storage is not an error', () => {
  assert.equal(cleanMachineName('  Workshop\u0007  PC \n '), 'Workshop PC');
  assert.equal(cleanMachineName('x'.repeat(150)).length, 100);
  const storage = memory();
  assert.equal(readMachineName(storage), '');
  assert.equal(writeMachineName(storage, ' Desk  PC '), true);
  assert.equal(storage.map.get(MACHINE_KEY), 'Desk PC');
  assert.equal(readMachineName(storage), 'Desk PC');
  const blocked = { getItem() { throw new Error('blocked'); }, setItem() { throw new Error('blocked'); } };
  assert.equal(readMachineName(blocked), '');
  assert.equal(writeMachineName(blocked, 'x'), false);
});

test('times and sizes in words', () => {
  assert.equal(relativeTime(ago(10000), NOW), 'just now');
  assert.equal(relativeTime(ago(60000), NOW), '1 minute ago');
  assert.equal(relativeTime(ago(5 * 60000), NOW), '5 minutes ago');
  assert.equal(relativeTime(ago(3 * 3600000), NOW), '3 hours ago');
  assert.equal(relativeTime(new Date(2026, 11, 2, 14, 32).toISOString(), NOW), 'yesterday at 14:32');
  assert.equal(relativeTime(new Date(2026, 10, 30, 9, 0).toISOString(), NOW), '3 days ago');
  assert.equal(relativeTime(new Date(2026, 9, 1, 9, 0).toISOString(), NOW), '1 Oct');
  assert.equal(relativeTime(new Date(2025, 9, 1, 9, 0).toISOString(), NOW), '1 Oct 2025');
  assert.equal(relativeTime('not a time', NOW), '');
  assert.equal(exactTime(new Date(2026, 11, 3, 9, 5)), '3 Dec 2026, 09:05');
  assert.equal(formatBytes(512), '512 B');
  assert.equal(formatBytes(850 * 1024), '850 KB');
  assert.equal(formatBytes(1.5 * 1048576), '1.5 MB');
  assert.equal(formatBytes(240 * 1048576), '240 MB');
  assert.equal(formatBytes(2.25 * 1073741824), '2.3 GB');
});

test('the Projects panel list: filter as you type (every word, accents and case ignored), sort by last saved or name', () => {
  const projects = [
    { id: 'a', name: 'Gehäuse Deckel', machine: 'Laptop', savedAt: ago(5000) },
    { id: 'b', name: 'bracket 10', machine: 'Desk PC', savedAt: ago(90000) },
    { id: 'c', name: 'Bracket 9', machine: 'Laptop', savedAt: ago(1000) },
  ];
  assert.deepEqual(panelRows(projects).map((row) => row.id), ['c', 'a', 'b'], 'newest save first');
  assert.deepEqual(panelRows(projects, { sort: 'name' }).map((row) => row.id), ['c', 'b', 'a'], 'by name, numbers in order, case ignored');
  assert.deepEqual(panelRows(projects, { query: 'gehause' }).map((row) => row.id), ['a']);
  assert.deepEqual(panelRows(projects, { query: 'BRACKET laptop' }).map((row) => row.id), ['c'], 'every word in the name or the machine');
  assert.deepEqual(panelRows(projects, { query: 'nothing' }), []);
  assert.equal(matchesQuery(projects[0], '   '), true);
  assert.deepEqual(projects.map((row) => row.id), ['a', 'b', 'c'], 'the input is not reordered');
  const deleted = [{ id: 'x', name: 'Old', deletedAt: ago(1000), savedAt: ago(9e7) }, { id: 'y', name: 'Older', deletedAt: ago(9000), savedAt: ago(1) }];
  assert.deepEqual(panelRows(deleted, { time: 'deletedAt' }).map((row) => row.id), ['x', 'y'], 'deleted projects by when they were deleted');
  // Several hundred projects filter at once.
  const many = Array.from({ length: 800 }, (_, i) => ({ id: `p${i}`, name: `Part ${i}`, machine: i % 2 ? 'Laptop' : 'Desk', savedAt: ago(i * 1000) }));
  const started = performance.now();
  for (const query of ['p', 'pa', 'par', 'part', 'part 7', 'part 79']) panelRows(many, { query });
  assert.ok(performance.now() - started < 200, 'filtering 800 projects six times stays well under a frame budget each');
  assert.deepEqual(panelRows(many, { query: 'part 799' }).map((row) => row.id), ['p799']);
});

test('the panel selection: kept across refreshes, moved by arrows, Page keys, Home and End', () => {
  const rows = ['a', 'b', 'c', 'd'].map((id) => ({ id }));
  assert.equal(keptSelection(rows, 'c', 0), 'c');
  assert.equal(keptSelection(rows, 'gone', 2), 'c', 'the row at the same place');
  assert.equal(keptSelection(rows, 'gone', 9), 'd');
  assert.equal(keptSelection([], 'a'), null);
  assert.equal(stepSelection(rows, 'a', 'ArrowDown'), 'b');
  assert.equal(stepSelection(rows, 'd', 'ArrowDown'), 'd');
  assert.equal(stepSelection(rows, 'a', 'ArrowUp'), 'a');
  assert.equal(stepSelection(rows, null, 'ArrowDown'), 'a');
  assert.equal(stepSelection(rows, 'b', 'End'), 'd');
  assert.equal(stepSelection(rows, 'c', 'Home'), 'a');
  assert.equal(stepSelection(rows, 'a', 'PageDown'), 'd');
  assert.equal(stepSelection(rows, 'd', 'PageUp'), 'a');
  assert.equal(stepSelection([], 'a', 'ArrowDown'), null);
});

test('the backup copy, a project row and the store state in words', () => {
  assert.equal(backupText({ mirrored: true }, 'ok'), 'backup copy current');
  assert.equal(backupText({ mirrored: false }, 'pending'), 'backup copy pending');
  assert.match(backupText({ mirrored: false }, 'unreachable'), /cannot be reached/);
  assert.equal(backupText({ mirrored: false }, 'off'), 'no backup copy is set up');
  assert.equal(projectSummary({ machine: 'Laptop', savedAt: ago(5 * 60000), save: 7, bytes: 13e6, mirrored: true }, { mirror: 'ok', now: NOW }), 'Saved 5 minutes ago on Laptop · 7 saves · 12 MB · backup copy current');
  assert.equal(projectSummary({ machine: '', savedAt: ago(1000), save: 1, bytes: 300 }, { now: NOW }), 'Saved just now · 1 save · 300 B · no backup copy is set up');
  assert.match(storeStateLine(null, { reachable: false }), /cannot be reached right now/);
  assert.equal(storeStateLine({ mirror: { state: 'ok', pending: 0 }, data: { freeBytes: 1e12 } }), 'The project store is reachable · the backup copy is current');
  assert.equal(storeStateLine({ mirror: { state: 'pending', pending: 3 }, data: { freeBytes: 1e12 } }), 'The project store is reachable · the backup copy has 3 changes waiting');
  assert.match(storeStateLine({ mirror: { state: 'unreachable', pending: 1 }, data: { freeBytes: 1e12 } }), /backup copy cannot be reached; changes wait in the store/);
  assert.match(storeStateLine({ mirror: { state: 'off' }, data: { freeBytes: LOW_SPACE - 1 } }), /no backup copy is set up · only 2\.0 GB free on the store disk/);
  // Linked parts' kept solids are named once they are large (status data.geometry), not before.
  assert.equal(storeStateLine({ mirror: { state: 'ok' }, data: { freeBytes: 1e12, geometry: { files: 3, bytes: 5e8 } } }), 'The project store is reachable · the backup copy is current');
  assert.equal(storeStateLine({ mirror: { state: 'ok' }, data: { freeBytes: 1e12, geometry: { files: 40, bytes: LARGE_GEOMETRY * 1.5 } } }), 'The project store is reachable · the backup copy is current · linked parts\' kept solids use 1.5 GB (40 saves; re-created when needed)');
});

test('one truthful status line per document', () => {
  const line = (input) => documentStatus(input).text;
  assert.equal(line({ bound: true }), 'Saved');
  assert.equal(line({ bound: true, backup: 'pending' }), 'Saved · backup copy pending');
  assert.equal(line({ bound: true, backup: 'current' }), 'Saved');
  assert.equal(line({ bound: true, dirty: true }), 'Unsaved changes');
  assert.equal(line({ bound: true, dirty: true, saving: true }), 'Saving…');
  assert.equal(line({ bound: true, dirty: true, reachable: false }), 'Store unreachable · changes are kept in this browser');
  assert.equal(line({ bound: true, dirty: true, failed: true }), 'Store unreachable · changes are kept in this browser', 'a save that failed');
  assert.equal(line({ bound: true, reachable: false }), 'Saved · the store is unreachable right now', 'nothing unsaved: nothing is lost, and the line still says the store is away');
  assert.equal(documentStatus({ reachable: false }).state, 'offline');
  assert.equal(line({ dirty: true }), 'Not in the store yet · unsaved changes');
  assert.equal(line({}), 'Not in the store yet');
  assert.equal(line({ bound: true, newer: 8 }), 'Saved · a newer save 8 exists');
  assert.equal(documentStatus({ opening: true, dirty: true }).state, 'opening');
  // A save stopped or timed out after it was sent is not called "not saved": the store is being asked.
  assert.deepEqual(documentStatus({ bound: true, dirty: true, doubt: true }), { state: 'doubt', text: 'The save may not have been kept · checking with the store; changes are kept in this browser' });
  // A tab back from a reload whose save could not be fetched: it says so, also while it is marked as opening.
  assert.equal(documentStatus({ bound: true, waiting: true, opening: true }).state, 'waiting');
  assert.match(documentStatus({ bound: true, waiting: true }).text, /^Not loaded yet · the store is unreachable/);
});

test('a save conflict in plain words, with its four choices', () => {
  const words = describeConflict({ name: 'Bracket', base: 5, latest: { save: 7, machine: 'Laptop', savedAt: ago(2 * 60000) }, now: NOW });
  assert.equal(words.title, 'A newer save of "Bracket" exists', 'the dialog names its project');
  assert.match(words.text, /^"Bracket" was saved again on Laptop 2 minutes ago \(\d+ Dec 2026, \d\d:\d\d\), as save 7\. You were editing save 5\. Your changes are not saved yet\.$/);
  assert.deepEqual(Object.keys(words.choices), CONFLICT_CHOICES);
  assert.match(words.choices.force.note, /becomes save 8\. Save 7 and every earlier save are kept/);
  assert.equal(words.choices.open.label, 'Open save 7 in another tab');
  assert.equal(describeConflict({ name: '', base: 1, latest: { save: 2 } }).text, '"Untitled" was saved again, as save 2. You were editing save 1. Your changes are not saved yet.');
});

test('the draft offered on open: the newest from another session edited from the latest save; an older one is listed, never offered', () => {
  const drafts = [
    { session: 'mine-0000', savedAt: ago(1000), machine: 'Desk', baseSave: 4 },
    { session: 'other-old', savedAt: ago(9e6), machine: 'Laptop', baseSave: 4 },
    { session: 'other-new', savedAt: ago(60000), machine: 'Laptop', baseSave: 4 },
    { session: 'crashed-1', savedAt: ago(30000), machine: 'Workshop PC', baseSave: 3 },
  ];
  assert.equal(draftToOffer(drafts, { latestSave: 4, own: new Set(['mine-0000']) }).session, 'other-new', 'the newest edited from the latest save');
  // A computer edited save 3 and its draft went up; another saved 4 later: that draft is not newer work, and is never offered.
  assert.equal(draftToOffer(drafts, { latestSave: 5, own: new Set(['mine-0000']) }), null, 'a save made later elsewhere');
  assert.equal(draftToOffer([drafts[3]], { latestSave: 4 }), null, 'edited from an older save, even if it is newer in time');
  assert.equal(draftToOffer(drafts, { latestSave: null }), null, 'the latest save unknown: nothing is offered');
  assert.equal(draftToOffer([], {}), null);
  assert.equal(draftToOffer(drafts, { latestSave: 4 }).session, 'mine-0000', 'with no own sessions, the newest of all');
  const text = describeDraft(drafts[2], { name: 'Bracket', now: NOW });
  assert.match(text, /^"Bracket" has unsaved work on Laptop from 1 minute ago \(.*\), edited from save 4, the latest save\. It is newer than that save\.$/);
  assert.match(describeDraft({ savedAt: ago(1000) }, { name: 'X', now: NOW }), /in another browser from just now/);
  // The panel's line says exactly which is offered and which is not.
  assert.match(draftLine(drafts[3], { latestSave: 4, now: NOW }), /^Unsaved work from Workshop PC, just now \(.*\), based on save 3 · save 4 is newer, so it is not offered: open it as a copy to look at it$/);
  assert.match(draftLine(drafts[2], { latestSave: 4, now: NOW }), /based on save 4 · offered when you open the project$/);
  assert.equal(draftCopyName('Bracket', drafts[3]), 'Bracket (unsaved work, Workshop PC, save 3)');
  assert.ok(draftCopyName('x'.repeat(100), drafts[3]).length <= 80);
});

test('store failures in plain words', () => {
  assert.equal(storeFailure(new StoreError('x', { kind: 'unreachable' })), 'the project store cannot be reached');
  assert.match(storeFailure(new StoreError('x', { kind: 'improper' })), /^the project store did not answer properly/);
  assert.equal(storeFailure(new StoreError('x', { kind: 'full' })), 'the store\'s disk is full');
  assert.match(storeFailure(new StoreError('x', { kind: 'too-large' })), /400 MB/);
  assert.equal(storeFailure(new StoreError('the store answered 500.', { kind: 'server' })), 'the store answered 500');
  assert.equal(storeFailure(null), 'unknown error');
});

test('the draft schedule: quiet after changes, one in flight, never while busy or saving, backing off with time and size', () => {
  let clock = 0;
  const scheduler = createDraftScheduler({ now: () => clock });
  assert.equal(scheduler.dueAt(), null, 'nothing to keep');
  scheduler.change('r1');
  assert.equal(scheduler.dueAt(), DRAFT_TIMING.quiet, 'no sooner than the quiet time after the change');
  clock = 3000;
  scheduler.change('r2');
  assert.equal(scheduler.dueAt(), 3000 + DRAFT_TIMING.quiet, 'every change restarts the quiet time');
  scheduler.setBusy(true);
  assert.equal(scheduler.dueAt(), null, 'not while a command is open or dragged');
  scheduler.setBusy(false);
  scheduler.setSaving(true);
  assert.equal(scheduler.dueAt(), null, 'not while the document is saved');
  scheduler.setSaving(false);
  clock = 9000;
  assert.equal(scheduler.due(), true);
  assert.equal(scheduler.started(), 'r2');
  assert.equal(scheduler.dueAt(), null, 'one upload in flight');
  clock = 9500;
  scheduler.finished({ ok: true, size: 1048576 });
  assert.equal(scheduler.sent, 'r2');
  assert.equal(scheduler.dueAt(), null, 'nothing changed since the last draft');
  clock = 10000;
  scheduler.change('r3');
  assert.equal(scheduler.dueAt(), Math.max(10000 + DRAFT_TIMING.quiet, 9500 + DRAFT_TIMING.minGap), 'the gap after the last upload');
  // A slow upload of a large project spaces drafts out in proportion.
  clock = 30000;
  scheduler.started();
  clock = 34000;
  scheduler.finished({ ok: true, size: 100 * 1048576 });
  scheduler.change('r4');
  assert.equal(scheduler.gap, Math.max(DRAFT_TIMING.minGap, 4000 * DRAFT_TIMING.factor, 100 * DRAFT_TIMING.perMegabyte));
  assert.equal(scheduler.dueAt(), 34000 + 40000);
  // Failures double the gap, up to the cap; a success resets it.
  clock = 80000;
  scheduler.started();
  scheduler.finished({ ok: false });
  assert.equal(scheduler.gap, 80000);
  for (let i = 0; i < 10; i++) { scheduler.started(); scheduler.finished({ ok: false }); }
  assert.equal(scheduler.gap, DRAFT_TIMING.maxGap);
  assert.equal(scheduler.sent, 'r3', 'a failed upload does not count as sent');
  scheduler.started();
  scheduler.stopped();
  assert.equal(scheduler.inFlight, false, 'a stopped upload is neither sent nor failed');
  scheduler.started();
  scheduler.finished({ ok: true });
  assert.equal(scheduler.sent, 'r4');
  // A save: the saved state needs no draft; a clean document has nothing to keep.
  scheduler.change(null);
  scheduler.savedAs(null);
  assert.equal(scheduler.dueAt(), null);
});

test('reload notes carry a tab\'s store binding: a copy with its binding, a bound tab without a copy, both read back', () => {
  const store = { id: ID, save: 3, savedAt: '2026-12-03T10:00:00Z', name: 'Bracket', session: 'session-0001' };
  assert.deepEqual(storeBinding(store), store);
  assert.equal(storeBinding({ ...store, id: 'NOT VALID' }), null);
  assert.equal(storeBinding({ ...store, save: 0 }), null);
  assert.equal(storeBinding({ ...store, session: 'bad!' }), null);
  assert.equal(storeBinding({ ...store, name: '' }).name, 'Untitled');
  // A save on its way when the page went: its sha256 travels with the binding; anything else in its place is dropped.
  const sha = 'a'.repeat(64);
  assert.deepEqual(storeBinding({ ...store, pending: { sha256: sha, same: true } }).pending, { sha256: sha, same: true });
  assert.deepEqual(storeBinding({ ...store, pending: { sha256: sha } }).pending, { sha256: sha, same: false });
  assert.equal(storeBinding({ ...store, pending: { sha256: 'not hex' } }).pending, undefined);
  assert.equal(storeBinding({ ...store, pending: 'x' }).pending, undefined);
  assert.equal(validSession('session-0001'), 'session-0001');
  for (const bad of ['bad!', 7, null, '', 'x'.repeat(65), { toString: () => 'session-0001' }]) assert.equal(validSession(bad), null);

  const plan = documentsReloadPlan([
    { outcome: 'written', ownId: 'tab.p.1', savedAt: 10, saved: false, store },
    { outcome: 'bound', ownId: 'tab.p.2', savedAt: null, saved: false, store: { ...store, id: 'zyxwvutsrq9876543210', save: 1 } },
    { outcome: 'nothing', ownId: 'tab.p.3' },
    { outcome: 'written', ownId: 'tab.p.4', savedAt: 12, saved: true, store: null },
    { outcome: 'nothing', ownId: 'tab.p.5', carried: { id: null, savedAt: undefined, saved: true, store } },
  ], 1);
  assert.equal(plan.skipQuestion, true, 'a bound tab without unsaved work is kept by the store');
  assert.deepEqual(plan.note.docs, [
    { id: 'tab.p.1', savedAt: 10, saved: false, store },
    { store: { ...store, id: 'zyxwvutsrq9876543210', save: 1 }, saved: true },
    { empty: true },
    { id: 'tab.p.4', savedAt: 12, saved: true },
    { store, saved: true },
  ]);
  assert.equal(plan.note.active, 1);
  assert.equal(documentsReloadPlan([{ outcome: 'bound', store: null }]).note, null, 'no binding, no copy: nothing comes back');

  const text = documentsNote({ tab: 'tab', docs: plan.note.docs, active: plan.note.active, now: 1000 });
  const note = parseReloadNote(text);
  assert.ok(note, 'the note parses');
  const offers = [{ id: 'tab.p.1', tab: 'tab', savedAt: 10 }, { id: 'tab.p.4', tab: 'tab', savedAt: 12 }];
  const back = notedDocuments(note, { tab: 'tab', offers, now: 2000 });
  assert.deepEqual(back.docs.map((item) => (item.empty ? 'empty' : item.summary ? `${item.summary.id}${item.store ? `@${item.store.save}` : ''}` : `store@${item.store.save}`)), ['tab.p.1@3', 'store@1', 'empty', 'tab.p.4', 'store@3']);
  assert.equal(back.active, 1);
  // The copy of a bound dirty tab is gone: that tab is left out, as any copy that is gone; a bound tab alone still comes back.
  const without = notedDocuments(note, { tab: 'tab', offers: [], now: 2000 });
  assert.deepEqual(without.docs.map((item) => (item.empty ? 'empty' : item.summary ? 'copy' : 'store')), ['store', 'empty', 'store']);
  // A damaged binding makes the whole note unreadable rather than binding a tab to the wrong project.
  const broken = JSON.parse(text);
  broken.docs[1].store.id = '../x';
  assert.equal(parseReloadNote(JSON.stringify(broken)), null);
});

test('a recovery copy keeps the document\'s draft session, so recovered work comes back under the same draft', async () => {
  const { recoveryRecord } = await import('../src/recovery.js');
  const base = { key: 'k', tab: 't', name: 'A', features: [], timelinePosition: 0 };
  assert.equal(recoveryRecord({ ...base, session: 'session-0001' }).summary.session, 'session-0001');
  assert.equal('session' in recoveryRecord(base).summary, false, 'no session without a store');
  assert.equal('session' in recoveryRecord({ ...base, session: 'bad id!' }).summary, false);
});

test('a recovery copy keeps the store binding, and both it and the session are checked again when read back', async () => {
  const { createMemoryRecoveryStore, createRecoveryKeeper, recoveredBinding, recoveryRecord } = await import('../src/recovery.js');
  const base = { key: 'k', tab: 't', name: 'Bracket', features: [], timelinePosition: 0 };
  const store = { id: ID, save: 5, savedAt: '2026-12-03T10:00:00Z', name: 'Bracket', session: 'session-0001' };
  const { summary } = recoveryRecord({ ...base, session: 'session-0001', store });
  assert.deepEqual(summary.store, store, 'the project, the save it was edited from, its name and the draft session');
  assert.deepEqual(recoveredBinding(summary), { session: 'session-0001', store });
  assert.equal('store' in recoveryRecord({ ...base, store: { ...store, id: 'NOT VALID' } }).summary, false, 'a binding that is not valid is not kept');
  // A record damaged on disk (or written by another version) never hands a bad value on: a fresh session, no binding.
  assert.deepEqual(recoveredBinding({ ...summary, session: 'bad id!' }), { session: null, store: { ...store, session: null } });
  assert.deepEqual(recoveredBinding({ ...summary, store: { ...store, save: -1 } }), { session: 'session-0001', store: null });
  assert.deepEqual(recoveredBinding({ session: { evil: true }, store: 'x' }), { session: null, store: null });
  assert.deepEqual(recoveredBinding(null), { session: null, store: null });
  // A change of binding alone (a save on its way, the save number) is written again.
  const memory = createMemoryRecoveryStore();
  let binding = 'a|5|';
  const keeper = createRecoveryKeeper({ store: memory, key: 'k', tab: 't', read: () => ({ ...base, binding }), delay: 0, timers: { set: (fn) => { fn(); return 1; }, clear() {}, idle: (fn) => fn() } });
  keeper.observe({ documentId: 1, dirty: true, name: 'Bracket', binding });
  await keeper.idle();
  assert.equal(keeper.writes, 1);
  keeper.observe({ documentId: 1, dirty: true, name: 'Bracket', binding });
  await keeper.idle();
  assert.equal(keeper.writes, 1, 'nothing changed');
  binding = 'a|6|';
  keeper.observe({ documentId: 1, dirty: true, name: 'Bracket', binding });
  await keeper.idle();
  assert.equal(keeper.writes, 2, 'the binding changed');
});

test('the store\'s newer answers in words: a backup copy that is not working, problems, an unconfirmed or held save, a damaged save', () => {
  assert.equal(backupText({ mirrored: false }, 'error'), 'backup copy not working');
  assert.equal(backupText({ mirrored: true }, 'error'), 'backup copy current', 'a project already copied is still current');
  assert.match(storeStateLine({ mirror: { state: 'error', lastError: 'the copy thread stopped.' }, data: { freeBytes: 1e12 } }), /the backup copy is not working \(the copy thread stopped\); changes wait in the store/);
  assert.match(storeStateLine({ mirror: { state: 'ok', pending: 0 }, data: { freeBytes: 1e12 }, problemCount: 3 }), / · 3 problems reported$/);
  assert.match(storeStateLine({ mirror: { state: 'ok', pending: 0 }, data: { freeBytes: 1e12 }, problemCount: 1 }), / · 1 problem reported$/);
  const { lines, more } = problemLines({ problems: [
    { kind: 'damaged-save', project: 'abc', folder: 'Bracket', detail: 'save 3 is not the size its record says' },
    { kind: 'mirror-worker', project: null, folder: null, detail: 'the mirror copy thread is not running' },
    { kind: 'something-new', project: 'p1', folder: null, detail: '' },
  ], problemCount: 5 });
  assert.deepEqual(lines, ['Bracket: a damaged save · save 3 is not the size its record says', 'the store: the backup copy · the mirror copy thread is not running', 'p1: something new']);
  assert.equal(more, 2);
  assert.deepEqual(problemLines(null), { lines: [], more: 0 });
  // The service's grouped problems, a cancelled move, a status it could not put together, a held project.
  assert.deepEqual(problemLines({ problems: [
    { kind: 'recovered', project: 'p1', folder: 'Bracket', detail: 'save 4', count: 3 },
    { kind: 'unknown-file', project: 'p1', folder: 'Bracket', detail: 'notes.txt', count: 1 },
    { kind: 'intent-cancelled', project: 'p2', folder: 'Lid', detail: 'save 6 was committed after it' },
  ], problemCount: 3 }).lines, [
    'Bracket: a recovered save (3 of them; the store\'s log lists each) · save 4',
    'Bracket: a file the store did not write · notes.txt',
    'Lid: an interrupted move or rename was cancelled (the project stayed where it was) · save 6 was committed after it',
  ]);
  assert.match(storeStateLine({ mirror: { state: 'ok', pending: 0 }, data: { freeBytes: 1e12 }, statusError: 'part of the status could not be encoded (x).' }), / · part of the status could not be encoded \(x\)$/);
  const held = { problems: [{ kind: 'stuck', project: ID, folder: 'Bracket', detail: '' }] };
  assert.equal(heldProject(held, ID), true);
  assert.equal(heldProject(held, 'zyxwvutsrq9876543210'), false);
  assert.equal(heldProject(null, ID), false);
  assert.equal(documentStatus({ bound: true, backup: 'failing' }).text, 'Saved · backup copy not working');
  assert.equal(documentStatus({ bound: true, dirty: true, unconfirmed: true }).text, 'Save not confirmed · changes are kept in this browser');
  assert.equal(documentStatus({ bound: true, unconfirmed: true }).state, 'saved', 'once saved, nothing is unconfirmed');
  assert.match(storeFailure(new StoreError('x', { kind: 'uncertain' })), /could not confirm/);
  assert.match(storeFailure(new StoreError('x', { kind: 'held' })), /holding this project until its service is restarted/);
  assert.equal(storeFailure(new StoreError('x', { kind: 'damaged' })), 'the stored save is damaged');
});

test('a list row says when, where and which save in a short line; the backup copy is a mark with its words', async () => {
  const { projectLine, backupMark } = await import('../src/store-model.js');
  const NOW = Date.parse('2026-12-02T12:00:00Z');
  const row = { machine: 'Laptop', savedAt: new Date(NOW - 5 * 60000).toISOString(), save: 7, bytes: 13e6, mirrored: false };
  assert.equal(projectLine(row, { now: NOW }), '5 minutes ago · Laptop · save 7');
  assert.equal(projectLine({ ...row, machine: '' }, { now: NOW }), '5 minutes ago · save 7');
  assert.deepEqual(backupMark(row, 'off'), { mark: '', state: 'off', text: 'no backup copy is set up' });
  assert.deepEqual(backupMark({ ...row, mirrored: true }, 'ok'), { mark: '✓', state: 'current', text: 'backup copy current' });
  assert.deepEqual(backupMark(row, 'pending'), { mark: '◷', state: 'pending', text: 'backup copy pending' });
  assert.deepEqual(backupMark(row, 'unreachable'), { mark: '⚠', state: 'waiting', text: 'backup copy waiting (the backup folder cannot be reached)' });
  assert.equal(backupMark(row, 'error').state, 'waiting');
});
