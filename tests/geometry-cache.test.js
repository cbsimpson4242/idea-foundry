// The geometry cache (geometry-cache.js): the key (engine build and the document's step keys), what is checked before an entry is
// trusted, which entries go when room is needed, and, with the real kernel, that an entry read back gives exactly what a rebuild
// gives (the mesh, faces, edges, volumes, reports) and lets the next edit resume from it; a damaged entry is deleted and the document
// rebuilt; a write gives way to a request; a failing document is answered from its failure entry.
import assert from 'node:assert/strict';
import { before, test } from 'node:test';
import { readFile } from 'node:fs/promises';
import * as kernel from '../src/kernel.js';
import { resolveFeatures } from '../src/document.js';
import { readExactBodies, writeExactBodies } from '../src/brep-transfer.js';
import {
  CACHE_FORMAT, approxBytes, checkpointOf, chooseEntry, createGeometryCache, createMemoryGeometryStore, engineKey, entryId, entryOf, entryProblem, entrySeal,
  evictionPlan, failureEntry, prefixHashes,
} from '../src/geometry-cache.js';

before(async () => kernel.initializeKernel({ wasmBinary: await readFile(new URL(import.meta.resolve('replicad-opencascadejs/wasm'))) }));

const brep = { write: writeExactBodies, read: readExactBodies };
const ENGINE = '/assets/kernel.worker-AbCd1234.js|/assets/replicad_single-B_1cTsn_.wasm';
const plate = (id = 'f1', u = 0) => ({ id, type: 'box', operation: 'new', placement: { origin: 'XY' }, u, v: 0, length: 60, width: 40, height: 8 });
const hole = (id, u, v = 10, rest = {}) => ({ id, type: 'cylinder', operation: 'cut', placement: { origin: 'XY' }, u, v, diameter: 4, height: 12, ...rest });
const blocks = () => [plate('f1'), hole('f2', 10), hole('f3', 20), plate('f4', 80), hole('f5', 90), hole('f6', 100, 20)];
const pattern = (id, objects) => ({ id, type: 'pattern', kind: 'rectangular', objectType: 'features', objects, directions: [{ reference: { origin: 'X' }, count: 3, spacing: 8 }] });
const cold = (features) => kernel.evaluateDocument(resolveFeatures(features));
const timed = (evaluator, features, options = {}) => {
  const mesh = evaluator.evaluate(resolveFeatures(features), { ...options, timing: true });
  const timing = mesh?.timing;
  if (mesh) delete mesh.timing;
  return { mesh, cached: timing?.cached ?? null, replayed: timing ? Object.keys(timing.steps).length : null };
};
// An entry as IndexedDB would give it back: structured-cloned.
async function written(features, { evaluator = kernel.createDocumentEvaluator() } = {}) {
  evaluator.evaluate(resolveFeatures(features), { accepted: true });
  const source = evaluator.cacheSource(resolveFeatures(features));
  try { return structuredClone(await entryOf(source, { engine: ENGINE, brep, pause: async () => {} })); }
  finally { source.release(); evaluator.dispose(); }
}
const keysOf = (features) => resolveFeatures(features).map(kernel.stepKey);

test('the engine key comes from the production worker\'s hashed file name, and a development build has none', () => {
  assert.equal(engineKey({ workerUrl: 'https://x.test/assets/kernel.worker-CBnxvUZJ.js', wasmUrl: '/assets/replicad_single-B_1cTsn_.wasm' }), '/assets/kernel.worker-CBnxvUZJ.js|/assets/replicad_single-B_1cTsn_.wasm');
  assert.equal(engineKey({ workerUrl: 'https://x.test/assets/kernel.worker-CBnxvUZJ.js', wasmUrl: '/cad/replicad_multi-5b8c6a25a0ee.wasm', extra: 'test' }), '/assets/kernel.worker-CBnxvUZJ.js|/cad/replicad_multi-5b8c6a25a0ee.wasm|test');
  assert.equal(engineKey({ workerUrl: 'http://127.0.0.1:5173/src/kernel.worker.js?worker_file&type=module', wasmUrl: '/node_modules/x.wasm' }), null, 'the development server: no cache');
  assert.equal(engineKey({ workerUrl: 'not a url', wasmUrl: 'x' }), null);
});

test('the engine key names the bundled font files: a font replaced in a release misses the entries built with the old one', async () => {
  const worker = 'https://x.test/assets/kernel.worker-CBnxvUZJ.js', wasm = '/assets/replicad_single-B_1cTsn_.wasm';
  const fonts = ['/assets/Cantarell-Regular-BJ9z7FfV.ttf', '/assets/B612Mono-Regular-Du9S7AAe.ttf'];
  const key = engineKey({ workerUrl: worker, wasmUrl: wasm, fonts });
  assert.match(key, /^\/assets\/kernel\.worker-CBnxvUZJ\.js\|\/assets\/replicad_single-B_1cTsn_\.wasm\|fonts:[0-9a-f]{16}$/);
  assert.equal(engineKey({ workerUrl: worker, wasmUrl: wasm, fonts: fonts.slice().reverse() }), key, 'in any order');
  const replaced = engineKey({ workerUrl: worker, wasmUrl: wasm, fonts: ['/assets/Cantarell-Regular-Xy12Ab34.ttf', fonts[1]] });
  assert.notEqual(replaced, key, 'another build of a font file is another engine');
  assert.notEqual(engineKey({ workerUrl: worker, wasmUrl: wasm, fonts: fonts.slice(0, 1) }), key, 'and so is a font more or less');
  assert.equal(engineKey({ workerUrl: worker, wasmUrl: wasm, fonts: ['/src/fonts/Cantarell-Regular.ttf'] }), null, 'a font without a content hash (development): no cache');
  // An entry written with the old fonts is not offered to the new build.
  const keys = ['a', 'b'];
  const old = { id: 's2', engine: key, length: 2, kind: 'result', hash: prefixHashes(key, keys, [2]).get(2) };
  assert.equal(chooseEntry([old], { engine: key, keys })?.id, 's2');
  assert.equal(chooseEntry([old], { engine: replaced, keys }), null);
  // The modeling worker passes every font of the catalogue (sketch-text-font-urls.js is imported through Vite, so it is read here).
  const { readFile } = await import('node:fs/promises');
  const { FONT_FILES } = await import('../src/sketch-text-model.js');
  const urls = await readFile(new URL('../src/sketch-text-font-urls.js', import.meta.url), 'utf8');
  for (const file of FONT_FILES) assert.match(urls, new RegExp(`'${file.replace('.', '\\.')}': \\w+,`), `${file} is listed with its URL`);
  assert.match(await readFile(new URL('../src/kernel.worker.js', import.meta.url), 'utf8'), /engineKey\(\{[^)]*fonts: Object\.values\(FONT_URLS\)/);
});

test('an entry is found by the longest matching prefix of the document on the same engine; a failure entry only for its document', () => {
  const keys = ['a', 'b', 'c', 'd'];
  const summary = (length, rest = {}) => ({ id: `s${length}`, engine: ENGINE, length, kind: 'result', hash: prefixHashes(ENGINE, keys, [length]).get(length), ...rest });
  const all = [summary(2), summary(3), summary(3, { id: 'other', engine: 'other engine', hash: prefixHashes('other engine', keys, [3]).get(3) })];
  assert.equal(chooseEntry(all, { engine: ENGINE, keys }).id, 's3');
  assert.equal(chooseEntry(all, { engine: ENGINE, keys, from: 3 }), null, 'nothing longer than what the evaluator holds');
  assert.equal(chooseEntry(all, { engine: ENGINE, keys: ['a', 'b', 'x', 'd'] }).id, 's2', 'a change at step 3 leaves the two-step entry');
  assert.equal(chooseEntry(all, { engine: ENGINE, keys: ['x', 'b', 'c', 'd'] }), null);
  assert.equal(chooseEntry([summary(3, { kind: 'failure' })], { engine: ENGINE, keys }), null, 'a failure entry of a shorter document does not apply');
  assert.equal(chooseEntry([summary(4, { kind: 'failure' }), summary(4, { id: 'r4' })], { engine: ENGINE, keys }).kind, 'failure', 'the failure of the very document answers first');
  // The index hash depends on the engine and on every key, in order, and on where one key ends.
  const one = prefixHashes(ENGINE, ['ab', 'c'], [2]).get(2), two = prefixHashes(ENGINE, ['a', 'bc'], [2]).get(2);
  assert.notEqual(one, two);
  assert.notEqual(prefixHashes(ENGINE, keys, [4]).get(4), prefixHashes('x', keys, [4]).get(4));
  assert.equal(entryId('abc', 4), 'abc.4');
});

test('room: other engines\' entries go first, then the least recently used, by count and by bytes', () => {
  const summaries = [
    { id: 'a', engine: ENGINE, usedAt: 5, bytes: 100 }, { id: 'b', engine: ENGINE, usedAt: 1, bytes: 100 },
    { id: 'c', engine: 'old', usedAt: 9, bytes: 100 }, { id: 'd', engine: ENGINE, usedAt: 7, bytes: 100 },
  ];
  assert.deepEqual(evictionPlan(summaries, { incoming: 100, engine: ENGINE, maxEntries: 4, maxBytes: 1e9 }), ['c']);
  assert.deepEqual(evictionPlan(summaries, { incoming: 100, engine: ENGINE, maxEntries: 3, maxBytes: 1e9 }), ['c', 'b']);
  assert.deepEqual(evictionPlan(summaries, { incoming: 250, engine: ENGINE, maxEntries: 10, maxBytes: 450 }), ['c', 'b'], 'exactly at the limit is room enough');
  assert.deepEqual(evictionPlan(summaries, { incoming: 250, engine: ENGINE, maxEntries: 10, maxBytes: 400 }), ['c', 'b', 'a']);
  assert.deepEqual(evictionPlan(summaries, { incoming: 100, engine: ENGINE, maxEntries: 4, maxBytes: 1e9, keep: 'd' }), [], 'an entry replaced by itself makes no room');
  assert.equal(approxBytes({ a: new Uint8Array(10), b: [1, 2], c: 'xy' }), 2 + 10 + 2 + 24 + 2 + 4);
});

test('an entry read back is exactly the rebuilt model, and the next edit resumes from it', async () => {
  const features = blocks();
  const entry = await written(features);
  assert.equal(entryProblem(entry, { engine: ENGINE, keys: keysOf(features) }), '');
  assert.equal(entry.bodies.length, 2);
  const evaluator = kernel.createDocumentEvaluator();
  const checkpoint = checkpointOf(entry, brep);
  evaluator.seedCheckpoint(checkpoint);
  const again = timed(evaluator, features, { accepted: true });
  assert.equal(again.cached, features.length, 'every step came from the entry');
  assert.equal(again.replayed, 0);
  assert.deepEqual(again.mesh, cold(features), 'the same mesh, faces, edges, volumes and bodies as a rebuild');
  // An edit appended at the end costs that step alone, and gives what a rebuild gives.
  const longer = [...features, hole('f7', 30, 30)];
  const next = timed(evaluator, longer, { accepted: true });
  assert.equal(next.cached, features.length);
  assert.equal(next.replayed, 1);
  assert.deepEqual(next.mesh, cold(longer));
  // Inspect's hand-over finds the read bodies as the engine's own.
  assert.equal(evaluator.exactBodies(resolveFeatures(features)).bodies.length, 2);
  evaluator.dispose();
});

test('a Features pattern added after a read entry still finds the pattern records it needs', async () => {
  const features = [...blocks(), pattern('p1', ['f2'])];
  const entry = await written(features);
  assert.ok(entry.facts.length >= 1, 'the pattern\'s source records are kept');
  const evaluator = kernel.createDocumentEvaluator();
  evaluator.seedCheckpoint(checkpointOf(entry, brep));
  const longer = [...features, { ...pattern('p2', ['f2']), directions: [{ reference: { origin: 'Y' }, count: 2, spacing: 6 }] }];
  const next = timed(evaluator, longer, { accepted: true });
  assert.equal(next.cached, features.length, 'resumed from the entry');
  assert.deepEqual(next.mesh, cold(longer));
  evaluator.dispose();
});

test('bodies a translation located (a Move, its copy, a rectangular Bodies pattern) read back from an entry are exactly the rebuilt model', async () => {
  const move = (id, bodies, t, copy = false) => ({ id, type: 'move', bodies, t, r: [0, 0, 0], pivot: [0, 0, 0], ...(copy ? { copy } : {}) });
  const features = [...blocks(), move('m1', ['f1'], [0, 0, 20.125], true), move('m2', ['f4'], [-0.3, 1e-3, 5]),
    { id: 'p1', type: 'pattern', kind: 'rectangular', objectType: 'bodies', objects: ['m1:copy:f1'], directions: [{ reference: { origin: 'Z' }, count: 2, spacing: 30 }] }];
  const entry = await written(features);
  const evaluator = kernel.createDocumentEvaluator();
  evaluator.seedCheckpoint(checkpointOf(entry, brep));
  const again = timed(evaluator, features, { accepted: true });
  assert.equal(again.cached, features.length, 'every step came from the entry');
  assert.deepEqual(again.mesh, cold(features));
  // A cut through the located bodies, resumed from the entry, gives what a rebuild gives.
  const longer = [...features, hole('f9', 30, 30, { height: 120 })];
  const next = timed(evaluator, longer, { accepted: true });
  assert.equal(next.replayed, 1);
  assert.deepEqual(next.mesh, cold(longer));
  evaluator.dispose();
});

test('anything doubtful is refused before it is trusted', async () => {
  const features = blocks();
  const keys = keysOf(features);
  const entry = await written(features);
  const problem = (change) => { const copy = structuredClone(entry); change(copy); return entryProblem(copy, { engine: ENGINE, keys }); };
  assert.match(problem((e) => { e.format = CACHE_FORMAT + 1; }), /format/);
  assert.match(problem((e) => { e.engine = 'another'; }), /engine/);
  assert.match(problem((e) => { e.keys[2] = 'x'; }), /another document/);
  assert.match(problem((e) => { e.keys.push('extra', 'more', 'still', 'and', 'more', 'too'); }), /no steps that fit/);
  assert.match(problem((e) => { e.bodies[1].body.id = e.bodies[0].body.id; }), /repeated/);
  assert.match(problem((e) => { e.bodies[0].brep = null; }), /no shape/);
  assert.match(problem((e) => { e.bodies[0].brep = 'text'; }), /damaged/);
  assert.match(problem((e) => { e.stepMs.pop(); }), /step times/);
  assert.match(problem((e) => { e.projected = 'x'; }), /reports/);
  assert.equal(entryProblem(null, { engine: ENGINE, keys }), 'the entry is empty');
  // An entry that lost a part, or had one changed in size, no longer matches the seal its index holds.
  const seal = entrySeal(entry);
  assert.equal(entrySeal(structuredClone(entry)), seal);
  for (const change of [(e) => { e.bodies.length = 1; }, (e) => { e.bodies[0].brep = e.bodies[0].brep.slice(1); }, (e) => { e.facts.push([0, { id: 'x' }]); }, (e) => { e.joints.push(['j1', {}]); }, (e) => { e.bodies[1].body.id = 'other'; }]) {
    const copy = structuredClone(entry); change(copy);
    assert.notEqual(entrySeal(copy), seal);
  }
  // Damage the reading notices: shape bytes that are not a shape, a shape cut short, a display that does not fit its shape.
  const unreadable = structuredClone(entry); unreadable.bodies[0].brep = new Uint8Array(500).fill(7);
  assert.throws(() => checkpointOf(unreadable, brep));
  const truncated = structuredClone(entry); truncated.bodies[1].brep = truncated.bodies[1].brep.slice(0, Math.floor(truncated.bodies[1].brep.length / 2));
  assert.throws(() => checkpointOf(truncated, brep));
  const swapped = structuredClone(entry); [swapped.bodies[0].display, swapped.bodies[1].display] = [swapped.bodies[1].display, swapped.bodies[0].display];
  swapped.bodies[1].display.faces[0].faceCount += 1;
  assert.throws(() => checkpointOf(swapped, brep), /does not read back/);
  const stray = structuredClone(entry); stray.bodies[0].display.mesh.triangles.data[0] = 1e9;
  assert.throws(() => checkpointOf(stray, brep), /stray triangle/);
});

// The worker's cache, with a store in memory and timers the test fires.
function harness({ worthMs = 0, store = createMemoryGeometryStore(), maxEntries, locks, readOnly } = {}) {
  const evaluator = kernel.createDocumentEvaluator();
  let due = null, queued = false;
  const notes = [];
  const cache = createGeometryCache({
    evaluator, store, engine: ENGINE, brep, worthMs, idleMs: 10, busy: () => queued, report: (note) => notes.push(note),
    ...(maxEntries ? { maxEntries } : {}), ...(locks !== undefined ? { locks } : {}), ...(readOnly ? { readOnly } : {}),
    timers: { set: (callback) => { due = callback; return 1; }, clear: () => { due = null; } },
  });
  const tick = async () => { const run = due; due = null; await run?.(); };
  const settle = async () => { while (due) await tick(); };
  return { evaluator, store, cache, notes, settle, tick, pending: () => due !== null, setQueued: (value) => { queued = value; } };
}

test('the worker\'s cache: written when idle, read on a fresh engine, a damaged entry deleted, a write gives way to a request', async () => {
  const features = blocks();
  const resolved = resolveFeatures(features);
  const first = harness();
  assert.equal(first.cache.wanted(resolved, { accepted: true }), true, 'a fresh engine looks first');
  assert.equal(first.cache.wanted(resolved, { preview: true }), false, 'a preview never does');
  assert.equal(await first.cache.restore(resolved), null, 'nothing kept yet');
  first.evaluator.evaluate(resolved, { accepted: true });
  assert.equal(first.cache.wanted(resolved, { accepted: true }), false, 'nothing to replay');
  // A request arrives as the write starts: it gives up and tries again at the next idle.
  first.cache.noteResult(resolved);
  first.setQueued(true);
  first.cache.idle();
  await first.tick();
  assert.equal(first.store.entries.size, 0);
  assert.equal(first.pending(), true, 'the write waits for the next quiet moment');
  first.setQueued(false);
  first.cache.idle();
  await first.settle();
  assert.equal(first.store.entries.size, 1, 'written once the engine was idle');
  assert.ok(first.notes.some((note) => note.written?.steps === features.length));
  // A fresh engine with the same store reads it back.
  const second = harness({ store: first.store });
  assert.deepEqual(await second.cache.restore(resolved), { kept: features.length });
  const answer = timed(second.evaluator, features, { accepted: true });
  assert.equal(answer.replayed, 0);
  assert.deepEqual(answer.mesh, cold(features));
  // An entry that lost bodies (it still looks like an entry) does not match its index: deleted, rebuilt.
  const [id] = first.store.entries.keys();
  const whole = structuredClone(first.store.entries.get(id));
  first.store.entries.get(id).bodies.length = 1;
  const cut = harness({ store: first.store });
  assert.equal(await cut.cache.restore(resolved), null);
  assert.equal(first.store.entries.size, 0);
  assert.ok(cut.notes.some((note) => /does not match its index/.test(note.rejected ?? '')));
  await first.store.put([...first.store.summaries.values()][0] ?? { id, engine: ENGINE, length: features.length, kind: 'result', hash: prefixHashes(ENGINE, keysOf(features), [features.length]).get(features.length), seal: entrySeal(whole) }, whole);
  assert.deepEqual(await harness({ store: first.store }).cache.restore(resolved), { kept: features.length }, 'the whole entry put back serves again');
  // A damaged entry is deleted and the document rebuilt.
  first.store.entries.get(id).bodies[0].brep = new Uint8Array(64).fill(3);
  const third = harness({ store: first.store });
  assert.equal(await third.cache.restore(resolved), null);
  assert.equal(first.store.entries.size, 0, 'the damaged entry is gone');
  assert.ok(third.notes.some((note) => note.rejected));
  // Not worth keeping: nothing is written.
  const quick = harness({ worthMs: 1e9 });
  quick.evaluator.evaluate(resolved, { accepted: true });
  quick.cache.noteResult(resolved);
  quick.cache.idle();
  await quick.settle();
  assert.equal(quick.store.entries.size, 0);
  [first, second, third, quick].forEach((item) => item.evaluator.dispose());
});

test('a document that fails at a step is answered from its failure entry, and its retry from its result', async () => {
  const failing = [...blocks(), hole('f7', 1000, 1000)];
  const run = harness();
  const resolved = resolveFeatures(failing);
  assert.throws(() => run.evaluator.evaluate(resolved, { accepted: true }), /Cut does not remove material/);
  run.cache.noteFailure(resolved, { featureId: 'f7', error: 'OCCT cylinder failed: Cut does not remove material from any body.' }, 5);
  run.cache.idle();
  await run.settle();
  const retry = resolveFeatures(blocks());
  run.evaluator.evaluate(retry, { accepted: true });
  run.cache.noteResult(retry);
  run.cache.idle();
  await run.settle();
  assert.equal(run.store.entries.size, 2);
  const fresh = harness({ store: run.store });
  assert.deepEqual(await fresh.cache.restore(resolved), { failure: { featureId: 'f7', error: 'OCCT cylinder failed: Cut does not remove material from any body.' } });
  assert.deepEqual(await fresh.cache.restore(retry), { kept: retry.length });
  assert.deepEqual(failureEntry({ engine: ENGINE, keys: ['a'], failure: { featureId: 'f1', error: 'x' } }).failure, { featureId: 'f1', error: 'x' });
  run.evaluator.dispose(); fresh.evaluator.dispose();
});

test('several engines share one store (one per open document): each sees the others\' entries, the bounds hold for all, and a mark being read is not taken for a crash', async () => {
  const keep = async (run, features) => { const resolved = resolveFeatures(features); run.evaluator.evaluate(resolved, { accepted: true }); run.cache.noteResult(resolved); run.cache.idle(); await run.settle(); };
  const store = createMemoryGeometryStore();
  const one = harness({ store, maxEntries: 2 }), two = harness({ store, maxEntries: 2 });
  const docA = blocks(), docB = [plate('f1'), hole('f2', 30)], docC = [plate('f1', 200), hole('f2', 210)];
  // Both engines have read the (empty) index before either writes.
  assert.equal(await one.cache.restore(resolveFeatures(docB)), null);
  assert.equal(await two.cache.restore(resolveFeatures(docA)), null);
  await keep(one, docA);
  // The other engine finds what the first one wrote since it last looked.
  assert.deepEqual(await two.cache.restore(resolveFeatures(docA)), { kept: docA.length }, 'an engine that looked before sees a later entry');
  await keep(two, docB);
  await keep(one, docC);
  assert.equal(store.entries.size, 2, 'at most two entries in all, whichever engine wrote them');
  assert.equal(store.summaries.size, 2);
  // A summary touched after its entry was evicted by another engine does not come back without it.
  const [evicted] = [...store.summaries.values()];
  await store.delete(evicted.id);
  await store.touch({ ...evicted, usedAt: Date.now() });
  assert.equal(store.summaries.has(evicted.id), false);

  // An entry marked as being read: while its reader holds the lock, another engine leaves it alone (and reads it once it is free);
  // once nobody holds it, the mark is a reader that stopped, and the entry goes.
  if (globalThis.navigator?.locks?.request) {
    const shared = createMemoryGeometryStore();
    const writer = harness({ store: shared });
    await keep(writer, docA);
    const [summary] = [...shared.summaries.values()];
    await shared.touch({ ...summary, trying: Date.now() });
    let free;
    const held = navigator.locks.request(`idea-foundry-geometry:reading:${summary.id}`, () => new Promise((resolve) => { free = resolve; }));
    const waiting = harness({ store: shared });
    const restoring = waiting.cache.restore(resolveFeatures(docA));
    await new Promise((resolve) => setTimeout(resolve, 50));
    assert.equal(shared.entries.size, 1, 'a mark whose lock is held is another engine reading, not a crash');
    await shared.touch(summary); // that reader finishes: unmarked
    free(); await held;
    assert.deepEqual(await restoring, { kept: docA.length }, 'and the entry serves this engine once the reader is done');
    await shared.touch({ ...summary, trying: Date.now() }); // a reader that stopped while reading it
    assert.equal(await harness({ store: shared }).cache.restore(resolveFeatures(docA)), null);
    assert.equal(shared.entries.size, 0, 'a mark nobody holds is deleted');
    [writer, waiting].forEach((item) => item.evaluator.dispose());
  }
  // Without Web Locks, marks are judged at an engine's first look only, as before.
  const plain = createMemoryGeometryStore();
  const first = harness({ store: plain, locks: null });
  await keep(first, docA);
  const [marked] = [...plain.summaries.values()];
  await plain.touch({ ...marked, trying: Date.now() });
  assert.equal(await first.cache.restore(resolveFeatures(docB)), null);
  assert.equal(plain.entries.size, 1, 'an engine that has looked before leaves another engine\'s mark alone');
  assert.equal(await harness({ store: plain, locks: null }).cache.restore(resolveFeatures(docA)), null);
  assert.equal(plain.entries.size, 0, 'a fresh engine deletes it');
  [one, two, first].forEach((item) => item.evaluator.dispose());
});

test('a read-only engine (a hidden document building a linked part) reads kept shapes but never writes or evicts any; a replaced cache lets go of its store', async () => {
  const keep = async (run, features) => { const resolved = resolveFeatures(features); run.evaluator.evaluate(resolved, { accepted: true }); run.cache.noteResult(resolved); run.cache.idle(); await run.settle(); };
  const docA = blocks(), docB = [plate('f1'), hole('f2', 30)], part = [plate('f1', 200), hole('f2', 210), hole('f3', 220)];
  let closed = 0;
  const memory = createMemoryGeometryStore();
  const store = Object.assign(Object.create(memory), { close: async () => { closed++; } });
  // The user's two open documents fill the cache (two entries at most).
  const user = harness({ store, maxEntries: 2 });
  await keep(user, docA);
  await keep(user, docB);
  const before = [...memory.summaries.keys()].sort();
  assert.equal(before.length, 2);
  // A part built in a hidden document: its result and its failures are never written, so nothing of the user's is pushed out.
  const hidden = harness({ store, maxEntries: 2, readOnly: true });
  assert.equal(hidden.cache.wanted(resolveFeatures(part), { accepted: true }), true, 'it still looks first');
  assert.equal(await hidden.cache.restore(resolveFeatures(part)), null);
  await keep(hidden, part);
  hidden.cache.noteFailure(resolveFeatures(part), { featureId: 'f3', error: 'x' }, 1e9);
  hidden.cache.idle();
  await hidden.settle();
  assert.equal(hidden.pending(), false, 'nothing is waiting to be written');
  assert.deepEqual([...memory.summaries.keys()].sort(), before, 'the open documents\' entries are all still there');
  assert.ok(!hidden.notes.some((note) => note.written), 'nothing written');
  // It does read: a part kept by a tab that had it open comes back without a rebuild.
  const reader = harness({ store, readOnly: true });
  assert.deepEqual(await reader.cache.restore(resolveFeatures(docB)), { kept: docB.length });
  const answer = timed(reader.evaluator, docB, { accepted: true });
  assert.equal(answer.replayed, 0);
  assert.deepEqual(answer.mesh, cold(docB));
  // close(): the store connection goes and nothing more is written (kernel.worker.js replaces its cache this way).
  await user.cache.close();
  assert.equal(closed, 1);
  assert.equal(user.cache.off, true);
  await keep(user, part);
  assert.deepEqual([...memory.summaries.keys()].sort(), before);
  [user, hidden, reader].forEach((item) => item.evaluator.dispose());
});
