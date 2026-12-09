import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  createMemoryRecoveryStore, createRecoveryKeeper, describeRecovery, lockName, orphanedRecords, ownRecord, pageIdentity, recoveredProject, recoveryRecord,
  recoveryTime, storageProblem, RECOVERY_TAB_KEY,
} from '../src/recovery.js';
import { rectangle } from './sketch-fixtures.js';

const box = (id, rest = {}) => ({ id, type: 'box', operation: 'new', placement: { origin: 'XY' }, u: 0, v: 0, length: 20, width: 10, height: 5, ...rest });

// Hand-driven timers: `run()` fires every due timer and idle callback, as the browser would.
function fakeTimers(clock) {
  let next = 1;
  const timers = new Map(), idle = [];
  return {
    set: (callback, ms) => { const id = next++; timers.set(id, { callback, at: clock.now + ms }); return id; },
    clear: (id) => { timers.delete(id); },
    idle: (callback) => { idle.push(callback); },
    count: () => timers.size,
    async advance(ms) {
      clock.now += ms;
      for (const [id, timer] of [...timers]) if (timer.at <= clock.now) { timers.delete(id); timer.callback(); }
      while (idle.length) idle.shift()();
      await new Promise((resolve) => setTimeout(resolve, 0));
    },
  };
}

function harness({ store = createMemoryRecoveryStore(), snapshot } = {}) {
  const clock = { now: Date.UTC(2026, 10, 27, 14, 32) };
  const timers = fakeTimers(clock);
  const errors = [];
  let reads = 0;
  const document = snapshot ?? { name: 'Bracket', named: true, features: [box('f1')], metadata: {}, timelinePosition: 1, sketch: null };
  const view = { dirty: true, value: document };
  const keeper = createRecoveryKeeper({
    store, key: 'tab1.page1', tab: 'tab1', timers, now: () => clock.now, onError: (cause) => errors.push(cause),
    read: () => { reads++; return view.dirty || view.value.sketch ? view.value : null; },
  });
  return { store, clock, timers, errors, keeper, view, reads: () => reads };
}

test('a dirty document is copied once, after the delay, and read only when the write runs', async () => {
  const h = harness();
  h.keeper.observe({ documentId: 1, dirty: true, name: 'Bracket' });
  h.keeper.observe({ documentId: 1, dirty: true, name: 'Bracket' }); // a render with nothing new
  assert.equal(h.reads(), 0, 'observing never reads the document');
  await h.timers.advance(1000);
  assert.deepEqual(await h.store.list(), [], 'nothing is written before the delay');
  h.keeper.observe({ documentId: 2, dirty: true, name: 'Bracket' }); // a second change inside the window does not postpone the write
  await h.timers.advance(600);
  await h.keeper.idle();
  assert.equal(h.reads(), 1);
  const [summary] = await h.store.list();
  assert.deepEqual(summary, { id: 'tab1.page1', tab: 'tab1', name: 'Bracket', named: true, savedAt: h.clock.now, steps: 1, sketch: false });
  const stored = await h.store.get('tab1.page1');
  assert.deepEqual(stored.features, [box('f1')]);
  assert.equal(stored.timelinePosition, 1);
  assert.equal(h.keeper.stored, true);
});

test('the copy is deleted when the project becomes clean, and a pending write is dropped', async () => {
  const h = harness();
  h.keeper.observe({ documentId: 1, dirty: true, name: 'Bracket' });
  await h.timers.advance(2000); await h.keeper.idle();
  assert.equal((await h.store.list()).length, 1);
  h.view.dirty = false;
  h.keeper.observe({ documentId: 1, dirty: false, name: 'Bracket' }); // saved
  await h.keeper.idle();
  assert.deepEqual(await h.store.list(), []);
  assert.equal(h.keeper.stored, false);
  // Dirty again, then clean before the write fires: nothing is written.
  h.view.dirty = true;
  h.keeper.observe({ documentId: 2, dirty: true, name: 'Bracket' });
  h.view.dirty = false;
  h.keeper.observe({ documentId: 1, dirty: false, name: 'Bracket' }); // undo back to the saved state
  await h.timers.advance(5000); await h.keeper.idle();
  assert.deepEqual(await h.store.list(), []);
  assert.equal(h.timers.count(), 0);
});

test('a write already queued for idle time re-reads the state and deletes instead when the project is clean by then', async () => {
  const h = harness();
  h.keeper.observe({ documentId: 1, dirty: true, name: 'Bracket' });
  await h.timers.advance(2000); await h.keeper.idle();
  h.keeper.observe({ documentId: 2, dirty: true, name: 'Bracket' });
  h.view.dirty = false; // the page became clean, but no render reported it yet
  await h.timers.advance(2000); await h.keeper.idle();
  assert.deepEqual(await h.store.list(), []);
});

test('an open sketch keeps a copy of a clean document and refreshes it on the slower sketch cadence', async () => {
  const sketch = rectangle(10, 8, { id: 'f2' });
  const h = harness();
  h.view.dirty = false;
  h.view.value = { ...h.view.value, sketch: { index: null, feature: sketch } };
  const head1 = {}, head2 = {};
  h.keeper.observe({ documentId: 1, dirty: false, name: 'Bracket', sketch: head1 });
  await h.timers.advance(1600); await h.keeper.idle();
  assert.equal((await h.store.list())[0].sketch, true, 'the first copy follows the document delay');
  h.keeper.observe({ documentId: 1, dirty: false, name: 'Bracket', sketch: head2 });
  await h.timers.advance(2000); await h.keeper.idle();
  assert.equal(h.keeper.writes, 1, 'a sketch-only change waits for the sketch delay');
  await h.timers.advance(2100); await h.keeper.idle();
  assert.equal(h.keeper.writes, 2);
  const stored = await h.store.get('tab1.page1');
  assert.deepEqual(stored.sketch, { index: null, feature: sketch });
  // Cancelling the sketch of a clean document deletes the copy.
  h.view.value = { ...h.view.value, sketch: null };
  h.keeper.observe({ documentId: 1, dirty: false, name: 'Bracket', sketch: null });
  await h.keeper.idle();
  assert.deepEqual(await h.store.list(), []);
});

test('a storage failure turns copies off, is reported once, and never throws into the app', async () => {
  const failing = { ...createMemoryRecoveryStore(), put: async () => { throw Object.assign(new Error('The quota has been exceeded.'), { name: 'QuotaExceededError' }); } };
  const h = harness({ store: failing });
  h.keeper.observe({ documentId: 1, dirty: true, name: 'Bracket' });
  await h.timers.advance(2000); await h.keeper.idle();
  assert.equal(h.errors.length, 1);
  assert.equal(h.keeper.off, true);
  h.keeper.observe({ documentId: 2, dirty: true, name: 'Bracket' });
  await h.timers.advance(2000); await h.keeper.idle();
  assert.equal(await h.keeper.flush(), false);
  assert.equal(h.errors.length, 1, 'told once');
  assert.match(storageProblem(h.errors[0]), /no room/);
  assert.match(storageProblem(Object.assign(new Error('denied'), { name: 'SecurityError' })), /private window|blocked/);
  assert.match(storageProblem(null), /IndexedDB/);
});

test('a keeper without a store (IndexedDB unavailable) does nothing', async () => {
  const keeper = createRecoveryKeeper({ store: null, key: 'k', tab: 't', read: () => { throw new Error('never read'); } });
  keeper.observe({ documentId: 1, dirty: true, name: 'A' });
  assert.equal(keeper.off, true);
  assert.equal(await keeper.flush(), false);
});

test('a forced flush copies a saved document for the reload that follows, and a clean render does not remove it', async () => {
  const store = createMemoryRecoveryStore();
  const document = { name: 'Bracket', named: true, features: [box('f1')], metadata: {}, timelinePosition: 1, sketch: null };
  const forces = [];
  let dirty = false;
  const keeper = createRecoveryKeeper({ store, key: 'tab1.page1', tab: 'tab1', read: (force) => { forces.push(force); return dirty || force ? document : null; } });
  assert.equal(await keeper.flush(), true, 'nothing unsaved: nothing to keep');
  assert.equal(keeper.stored, false);
  assert.equal(await keeper.flush({ force: true }), true);
  assert.equal(keeper.stored, true);
  assert.equal((await store.list()).length, 1, 'the saved document is copied for the reload');
  keeper.observe({ documentId: 1, dirty: false, name: 'Bracket' }); // a render before the page is gone
  await keeper.idle();
  assert.equal((await store.list()).length, 1, 'a clean document does not remove the forced copy');
  // If the page stays after all, the copy follows the document again from its next change.
  dirty = true;
  keeper.observe({ documentId: 2, dirty: true, name: 'Bracket' });
  assert.equal(await keeper.flush(), true);
  dirty = false;
  keeper.observe({ documentId: 1, dirty: false, name: 'Bracket' });
  await keeper.idle();
  assert.equal((await store.list()).length, 0, 'saved again: the copy is removed as usual');
  assert.deepEqual(forces, [false, true, false]);
});

test('flush writes at once and cancels the scheduled write', async () => {
  const h = harness();
  h.keeper.observe({ documentId: 1, dirty: true, name: 'Bracket' });
  assert.equal(h.keeper.pending, true);
  assert.equal(await h.keeper.flush(), true);
  assert.equal(h.keeper.pending, false);
  assert.equal((await h.store.list()).length, 1);
});

test('only records that no live page owns are offered, newest first', () => {
  const summaries = [
    { id: 'a.1', tab: 'a', savedAt: 10 }, { id: 'a.2', tab: 'a', savedAt: 30 }, { id: 'b.1', tab: 'b', savedAt: 20 }, { id: 'c.1', tab: 'c', savedAt: 40 },
  ];
  const live = new Set([lockName('a.2'), lockName('c.1')]);
  assert.deepEqual(orphanedRecords(summaries, { key: 'a.2', live }).map((s) => s.id), ['b.1', 'a.1']);
  // Without Web Locks every record except this page's own is offered.
  assert.deepEqual(orphanedRecords(summaries, { key: 'a.2', live: null }).map((s) => s.id), ['c.1', 'b.1', 'a.1']);
  // The copies of this page's documents (document tabs, `<key>.<n>`) are its own too.
  const tabs = [...summaries, { id: 'a.2.1', tab: 'a', savedAt: 50 }, { id: 'a.2.2', tab: 'a', savedAt: 60 }, { id: 'a.20', tab: 'a', savedAt: 70 }];
  assert.deepEqual(orphanedRecords(tabs, { key: 'a.2', live: null }).map((s) => s.id), ['a.20', 'c.1', 'b.1', 'a.1'], 'a.20 is another page');
  assert.equal(ownRecord('a.2.1', 'a.2'), true);
  assert.equal(ownRecord('a.2', 'a.2'), true);
  assert.equal(ownRecord('a.21', 'a.2'), false);
});

test('a closed document\'s keeper deletes its copy and writes nothing after that', async () => {
  const h = harness();
  h.keeper.observe({ documentId: 1, dirty: true, name: 'Bracket' });
  assert.equal(await h.keeper.flush(), true);
  assert.equal((await h.store.list()).length, 1);
  h.keeper.observe({ documentId: 2, dirty: true, name: 'Bracket' });
  assert.equal(await h.keeper.discard(), true);
  assert.equal(h.keeper.stored, false);
  assert.deepEqual(await h.store.list(), []);
  h.keeper.observe({ documentId: 3, dirty: true, name: 'Bracket' });
  assert.equal(h.keeper.pending, false, 'nothing is scheduled after a discard');
  assert.equal(await h.keeper.flush(), false);
  await h.timers.advance(10_000);
  assert.deepEqual(await h.store.list(), [], 'no copy comes back');
});

test('the tab id survives a reload; every page load gets its own key', () => {
  const storage = new Map();
  const sessionStorage = { getItem: (k) => storage.get(k) ?? null, setItem: (k, v) => storage.set(k, v) };
  const first = pageIdentity({ sessionStorage });
  const second = pageIdentity({ sessionStorage });
  assert.equal(storage.get(RECOVERY_TAB_KEY), first.tab);
  assert.equal(second.tab, first.tab);
  assert.notEqual(second.key, first.key);
  assert.ok(second.key.startsWith(`${first.tab}.`));
  const blocked = { getItem: () => { throw new Error('blocked'); }, setItem: () => { throw new Error('blocked'); } };
  assert.match(pageIdentity({ sessionStorage: blocked }).key, /^[\w-]+\.[\w-]+$/);
});

test('the offer describes the copy plainly', () => {
  const now = new Date(2026, 10, 27, 15, 0).getTime();
  const summary = { name: 'Bracket', steps: 12, savedAt: new Date(2026, 10, 27, 14, 32).getTime(), sketch: false };
  assert.equal(describeRecovery(summary, now), 'Unsaved work from 14:32 found: "Bracket", 12 steps.');
  assert.equal(describeRecovery({ ...summary, steps: 1, sketch: true }, now), 'Unsaved work from 14:32 found: "Bracket", 1 step and an open sketch.');
  assert.equal(recoveryTime(new Date(2026, 10, 26, 9, 5).getTime(), now), '26 Nov 09:05');
  assert.equal(recoveryTime(new Date(2025, 0, 2, 9, 5).getTime(), now), '2 Jan 2025 09:05');
});

test('a recovered record is validated like a project file; an open new sketch becomes a finished step at the marker', () => {
  const features = [box('f1'), box('f2')];
  const sketch = rectangle(10, 8, { id: 'f3' });
  const { summary, document } = recoveryRecord({ key: 'k', tab: 't', name: ' Bracket ', features, metadata: {}, timelinePosition: 1, sketch: { index: null, feature: sketch }, now: 5 });
  assert.equal(summary.name, 'Bracket');
  const result = recoveredProject(summary, structuredClone(document));
  assert.equal(result.sketch, 'restored');
  assert.deepEqual(result.project.features.map((f) => f.id), ['f1', 'f3', 'f2']);
  assert.equal(result.project.timelinePosition, 2);
  assert.equal(result.project.name, 'Bracket');
  assert.deepEqual(result.accepted.features.map((f) => f.id), ['f1', 'f2']);
  assert.equal(result.accepted.timelinePosition, 1);
});

test('an edited sketch replaces its own step', () => {
  const original = rectangle(10, 8, { id: 'f2' });
  const edited = rectangle(30, 8, { id: 'f2' });
  const { summary, document } = recoveryRecord({ key: 'k', tab: 't', name: 'A', features: [box('f1'), original], timelinePosition: 2, sketch: { index: 1, feature: edited } });
  const result = recoveredProject(summary, document);
  assert.equal(result.sketch, 'restored');
  assert.deepEqual(result.project.features[1], edited);
  assert.equal(result.project.timelinePosition, 2);
});

test('a sketch that fails validation is dropped with its reason, and the accepted document is still recovered', () => {
  const bad = { ...rectangle(10, 8, { id: 'f1' }) }; // repeats the id of an accepted step
  const { summary, document } = recoveryRecord({ key: 'k', tab: 't', name: 'A', features: [box('f1')], timelinePosition: 1, sketch: { index: null, feature: bad } });
  const result = recoveredProject(summary, document);
  assert.equal(result.sketch, 'dropped');
  assert.match(result.sketchError, /repeats the id/);
  assert.deepEqual(result.project.features, [box('f1')]);
  const wrongStep = recoveredProject(summary, { ...document, sketch: { index: 0, feature: rectangle(1, 1, { id: 'f1' }) } });
  assert.equal(wrongStep.sketch, 'dropped');
  assert.match(wrongStep.sketchError, /no longer in the project/);
  const notSketch = recoveredProject(summary, { ...document, sketch: { index: null, feature: box('f9') } });
  assert.equal(notSketch.sketch, 'dropped');
});

test('a damaged copy is refused with a message, not loaded', () => {
  assert.match(recoveredProject({ name: 'A' }, null).error, /damaged/);
  assert.match(recoveredProject({ name: 'A' }, { features: [{ id: 'bad id', type: 'box' }], metadata: {} }).error, /damaged: Step 1/);
  assert.match(recoveredProject({ name: 'A' }, { features: 'x' }).error, /damaged/);
});

test('the memory store keeps structured copies (typed arrays survive, callers cannot mutate stored data)', async () => {
  const store = createMemoryRecoveryStore();
  const mesh = { id: 'f1', type: 'mesh', vertices: new Float32Array([0, 1, 2]) };
  const record = recoveryRecord({ key: 'k', tab: 't', name: 'A', features: [mesh], timelinePosition: 1 });
  await store.put(record);
  mesh.vertices[0] = 9;
  const stored = await store.get('k');
  assert.ok(stored.features[0].vertices instanceof Float32Array);
  assert.equal(stored.features[0].vertices[0], 0);
  await store.delete('k');
  assert.equal(await store.get('k'), null);
});
