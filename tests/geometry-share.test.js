// Shared geometry (geometry-share.js, geometry-share-codec.js): an entry of the geometry cache travels through the project store as
// bytes and comes back as exactly the value it was; with the real kernel and a real deploy/store.py, one "computer" (an evaluator,
// its own cache store in memory) builds and saves a document and uploads its entry, and another one opens the same document from the
// store without replaying a step, exactly as a rebuild gives it; only saved states are uploaded, never during a command; nothing a
// computer finds is told to the store: an entry found wrong here (whole bytes matching their sha256 whose content fails a check or
// that the cache refuses, or shapes an engine crashed reading) is skipped by this browser only, and the document rebuilt; an engine
// stopped, reloaded or out of memory while reading leaves the store's entry usable by every other computer; only Rebuild from
// scratch replaces an entry; a store that is not there, slow or silent is asked once per opening, never from an edit; shapes the
// store had that were not used are said once; marks of two engine builds live side by side.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { gzipSync } from 'node:zlib';
import * as kernel from '../src/kernel.js';
import { resolveFeatures } from '../src/document.js';
import { readExactBodies, writeExactBodies } from '../src/brep-transfer.js';
import { CACHE_FORMAT, approxBytes, checkpointOf, createGeometryCache, createMemoryGeometryStore, entryOf, entryProblem, entrySeal, prefixHashes } from '../src/geometry-cache.js';
import { ENTRY_CODEC, MAX_DEPTH, decodeEntry, encodeEntry, isDamaged, packEntry, unpackEntry } from '../src/geometry-share-codec.js';
import { createGeometryShare, dropLocalEntries, remoteSummary, tooSlow } from '../src/geometry-share.js';
import { createMemoryShareMarks } from '../src/geometry-share-marks.js';
import { createStoreClient } from '../src/store-client.js';
import { call, noPython, project, removeTempDirs, sha256, startStore, tempDir } from './store-helpers.js';

before(async () => kernel.initializeKernel({ wasmBinary: await readFile(new URL(import.meta.resolve('replicad-opencascadejs/wasm'))) }));
const running = [];
after(async () => {
  await Promise.all(running.splice(0).map((store) => store.kill()));
  removeTempDirs();
});

const brep = { write: writeExactBodies, read: readExactBodies };
const ENGINE = '/assets/kernel.worker-AbCd1234.js|/assets/replicad_single-B_1cTsn_.wasm';
const plate = (id = 'f1', u = 0) => ({ id, type: 'box', operation: 'new', placement: { origin: 'XY' }, u, v: 0, length: 60, width: 40, height: 8 });
const hole = (id, u, v = 10) => ({ id, type: 'cylinder', operation: 'cut', placement: { origin: 'XY' }, u, v, diameter: 4, height: 12 });
const pattern = (id, objects) => ({ id, type: 'pattern', kind: 'rectangular', objectType: 'features', objects, directions: [{ reference: { origin: 'X' }, count: 3, spacing: 8 }] });
const DOCUMENT = [plate('f1'), hole('f2', 10), hole('f3', 20), pattern('f4', ['f3']), plate('f5', 80), hole('f6', 90)];
const timed = (evaluator, features) => {
  const mesh = evaluator.evaluate(resolveFeatures(features), { accepted: true, timing: true });
  const timing = mesh.timing;
  delete mesh.timing;
  return { mesh, cached: timing.cached, replayed: Object.keys(timing.steps).length };
};
const keysOf = (features) => resolveFeatures(features).map(kernel.stepKey);
async function writtenEntry(features) {
  const evaluator = kernel.createDocumentEvaluator();
  evaluator.evaluate(resolveFeatures(features), { accepted: true });
  const source = evaluator.cacheSource(resolveFeatures(features));
  try { return structuredClone(await entryOf(source, { engine: ENGINE, brep, pause: async () => {} })); }
  finally { source.release(); evaluator.dispose(); }
}
const concat = ({ parts, size }) => { const out = new Uint8Array(size); let at = 0; for (const part of parts) { out.set(part, at); at += part.byteLength; } return out; };

test('the codec carries any value the cache keeps exactly, and refuses what it cannot carry or bytes that are not its own', async () => {
  const sparse = [1, , 3]; // eslint-disable-line no-sparse-arrays
  const floats = new Float64Array([1.5, -0, NaN, 1e-300]);
  const value = {
    numbers: [0, -0, NaN, Infinity, -Infinity, 1 / 3, Number.MAX_VALUE], text: 'zwölf \ud800 "quoted"', flags: [true, false, null, undefined], sparse,
    map: new Map([[1, 'one'], ['two', new Map([[{ k: 1 }, new Set([1, 'a'])]])]]), date: new Date(1765400000000), big: -12345678901234567890n,
    arrays: { floats, ints: new Int32Array([1, -2, 3]), bytes: new Uint8Array([255, 0, 7]), view: new Uint16Array(new Uint16Array([9, 8, 7, 6]).buffer, 2, 2), empty: new Float32Array(0) },
    buffer: new Uint8Array([1, 2, 3]).buffer, $t: 'a dollar key', $$x: { $a: 1 }, nested: { $m: [[1, 2]] },
  };
  Object.defineProperty(value, '__proto__', { value: { own: true }, enumerable: true, configurable: true, writable: true });
  const back = decodeEntry(concat(encodeEntry(value)));
  assert.deepStrictEqual(back, value);
  assert.equal(Object.getPrototypeOf(back), Object.prototype, 'an own __proto__ member stays a member');
  assert.ok(!(1 in back.sparse), 'a hole stays a hole');
  assert.ok(Object.is(back.numbers[1], -0) && Object.is(back.arrays.floats[1], -0));
  assert.equal(back.arrays.view.length, 2);
  assert.notEqual(back.arrays.floats.buffer, back.arrays.ints.buffer, 'each array has its own buffer');
  assert.equal(back.arrays.view.buffer.byteLength, 4, 'a view carries only its own bytes');
  assert.ok(Number.isNaN(decodeEntry(concat(encodeEntry({ invalid: new Date(NaN) }))).invalid.getTime()), 'an invalid date stays one');

  assert.throws(() => encodeEntry({ when: new (class Thing {})() }), /cannot be shared/);
  assert.throws(() => encodeEntry({ run() {} }), /cannot be shared/);
  assert.throws(() => encodeEntry({ error: new Error('x') }), /cannot be shared/);
  const loop = { a: 1 }; loop.self = loop;
  assert.throws(() => encodeEntry(loop), /contains itself/);
  const shared = { x: 1 };
  assert.deepStrictEqual(decodeEntry(concat(encodeEntry([shared, shared]))), [shared, shared], 'a value met twice (not a cycle) is carried twice');

  const bytes = concat(encodeEntry(value));
  assert.throws(() => decodeEntry(new Uint8Array(4)), /not the bytes/);
  assert.throws(() => decodeEntry(Uint8Array.from(bytes, (b, i) => (i === 0 ? 0 : b))), /not the bytes/);
  const later = bytes.slice(); later[4] = 2;
  assert.throws(() => decodeEntry(later), /another version/);
  assert.throws(() => decodeEntry(bytes.slice(0, bytes.length - 8)), /out of range/);
  assert.throws(() => decodeEntry(bytes.slice(0, 40)), /cut short/);
  const forged = (tree) => { const json = new TextEncoder().encode(JSON.stringify(tree)); const out = new Uint8Array(Math.ceil((12 + json.length) / 8) * 8); out.set([0x49, 0x46, 0x47, 0x45]); new DataView(out.buffer).setUint32(4, 1, true); new DataView(out.buffer).setUint32(8, json.length, true); out.set(json, 12); return out; };
  assert.throws(() => decodeEntry(forged({ a: { $a: ['Float64Array', 0, 1] } })), /out of range/);
  assert.throws(() => decodeEntry(forged({ a: { $a: ['Function', 0, 0] } })), /damaged/);
  assert.throws(() => decodeEntry(forged({ a: 1, $b: 2 })), /damaged/);
  assert.throws(() => decodeEntry(forged({ a: { $n: 'one' } })), /damaged number/);

  // The transfer form: gzip; it must decode to exactly the size its record says.
  const { blob, size } = await packEntry(value);
  assert.equal(size, bytes.length);
  assert.ok(blob.size < size);
  assert.deepStrictEqual(await unpackEntry(blob, { size }), value);
  await assert.rejects(unpackEntry(blob, { size: size - 1 }), /larger than its record/);
  await assert.rejects(unpackEntry(blob, { size: size + 1 }), /smaller than its record/);
  await assert.rejects(unpackEntry(new Blob([gzipSync(Buffer.alloc(1 << 20))]), { size: 4096 }), /larger than its record/, 'a stream that grows is stopped at the size');
  await assert.rejects(unpackEntry(new Blob([bytes]), { size }), (error) => isDamaged(error), 'whole bytes that are not gzip are damaged');
  await assert.rejects(unpackEntry(new Blob([bytes]).stream(), { size }), (error) => !isDamaged(error), 'from a stream it may be the transfer');
  assert.throws(() => decodeEntry(new Uint8Array(4)), (error) => isDamaged(error), 'a refusal of what the bytes hold proves them bad');

  // Bounded by the bytes themselves: each range once, in increasing order, never overlapping; nesting and numbers bounded.
  const withData = (tree, binary) => { const head = forged(tree); const out = new Uint8Array(head.length + binary); out.set(head); return out; };
  assert.deepStrictEqual(decodeEntry(withData({ a: { $a: ['Uint8Array', 0, 8] }, b: { $a: ['Uint8Array', 8, 8] } }, 16)), { a: new Uint8Array(8), b: new Uint8Array(8) });
  for (const [tree, words] of [
    [{ a: { $a: ['Uint8Array', 0, 8] }, b: { $a: ['Uint8Array', 0, 8] } }, /uses its data twice/],
    [{ a: { $a: ['Uint8Array', 0, 16] }, b: { $a: ['Uint8Array', 8, 8] } }, /uses its data twice/],
    [{ a: { $a: ['Uint8Array', 8, 8] }, b: { $B: [0, 8] } }, /uses its data twice/],
    [{ a: { $b: '9'.repeat(5000) } }, /damaged number/],
    [JSON.parse('['.repeat(MAX_DEPTH + 2) + ']'.repeat(MAX_DEPTH + 2)), /nested too deeply/],
  ]) assert.throws(() => decodeEntry(withData(tree, 16)), (error) => isDamaged(error) && words.test(error.message), String(words));
  // A small upload that claims to expand without bound: 100000 references to one 1 MB range are refused at the second, before
  // anything near their sum is allocated.
  const bomb = withData({ many: Array.from({ length: 100000 }, () => ({ $a: ['Uint8Array', 0, 1 << 20] })) }, 1 << 20);
  const packedBomb = gzipSync(bomb);
  assert.ok(packedBomb.length < 200 * 1024, `${packedBomb.length} bytes sent`);
  await assert.rejects(unpackEntry(new Uint8Array(packedBomb), { size: bomb.length }), /uses its data twice/);
});

test('a real entry comes back from its bytes exactly: the same seal, the same checks, the same model without a rebuild', async () => {
  const entry = await writtenEntry(DOCUMENT);
  const { blob, size } = await packEntry(entry);
  const back = await unpackEntry(blob, { size });
  assert.deepStrictEqual(back, entry);
  assert.equal(entryProblem(back, { engine: ENGINE, keys: keysOf(DOCUMENT) }), '');
  assert.equal(entrySeal(back), entrySeal(entry));
  console.log(`entry of ${DOCUMENT.length} steps: ${approxBytes(entry)} bytes kept, ${size} encoded, ${blob.size} sent`);
  const evaluator = kernel.createDocumentEvaluator();
  try {
    evaluator.seedCheckpoint(checkpointOf(back, brep));
    const hit = timed(evaluator, DOCUMENT);
    assert.equal(hit.replayed, 0);
    const rebuilt = timed(kernel.createDocumentEvaluator(), DOCUMENT);
    assert.deepStrictEqual(hit.mesh, rebuilt.mesh);
  } finally { evaluator.dispose(); }
});

test('the rules: which store records serve this engine, and when a download is too slow', () => {
  const keys = keysOf(DOCUMENT);
  const hash = prefixHashes(ENGINE, keys, [6]).get(6);
  const record = { key: `${hash}.6`, engine: ENGINE, cacheFormat: CACHE_FORMAT, codec: ENTRY_CODEC, kind: 'result', steps: 6, seal: '0123456789abcdef', size: 100, bytes: 50 };
  record.sha256 = 'c'.repeat(64);
  assert.deepEqual(remoteSummary(record, { engine: ENGINE }), { id: `${hash}.6`, engine: ENGINE, hash, length: 6, kind: 'result', record });
  for (const change of [{ engine: 'another build' }, { cacheFormat: CACHE_FORMAT + 1 }, { codec: ENTRY_CODEC + 1 }, { steps: 5 }, { key: 'x.6' }, { kind: 'other' }, { seal: 'x' }, { size: '100' }, { sha256: 'x' }]) {
    assert.equal(remoteSummary({ ...record, ...change }, { engine: ENGINE }), null, JSON.stringify(change));
  }
  assert.equal(tooSlow({ done: 10, total: 100, elapsed: 1000, costMs: 2000 }), false, 'never judged in the first moments');
  assert.equal(tooSlow({ done: 10, total: 100, elapsed: 4000, costMs: 60000 }), false, '40 s to fetch what took 60 s to build: worth it');
  assert.equal(tooSlow({ done: 10, total: 100, elapsed: 8000, costMs: 60000 }), true, '80 s to fetch what took 60 s to build: not');
  assert.equal(tooSlow({ done: 10, total: 100, elapsed: 4000, costMs: 60000, readMs: 25000 }), true, 'reading the shapes counts too');
  assert.equal(tooSlow({ done: 90, total: 100, elapsed: 1600, costMs: 100 }), false, 'a quick fetch of a quick build is never refused under the floor');
  assert.equal(tooSlow({ done: 0, total: 100, elapsed: 9000, costMs: 1 }), false, 'nothing yet: the idle timeout decides');
  // Before it starts, from the link speed measured last (bytes per ms): 3 MB at 20 Mbit/s (2500 bytes/ms) is 1.2 s.
  assert.equal(tooSlow({ total: 3e6, rate: 2500, costMs: 11000, readMs: 1400 }), false);
  assert.equal(tooSlow({ total: 3e6, rate: 250, costMs: 11000, readMs: 1400 }), true, 'at 2 Mbit/s it would take 12 s: rebuilding is quicker');
  assert.equal(tooSlow({ total: 3e6, rate: 0, costMs: 11000 }), false, 'no measurement yet: tried');
});

// ---- Two computers and a real store --------------------------------------------------------------------------------------------
const skip = noPython;
async function storeWithProject() {
  const store = await startStore({ data: tempDir() });
  running.push(store);
  const made = await call(store.port, 'POST', '/api/store/projects', { headers: { 'X-Foundry-Name': 'Shared' }, body: project('Shared') });
  return { store, id: made.json().id, client: createStoreClient({ base: `http://127.0.0.1:${store.port}/api/store/` }) };
}
// One computer: its evaluator, its own cache store, the cache and the share as kernel.worker.js wires them, and the page's share
// configuration (`save`: the store save the document is unchanged from, or null; `command`).
function computer({ client, project, save = 1, share: options = {}, config: extra = {}, engine = ENGINE }) {
  const evaluator = kernel.createDocumentEvaluator();
  const store = createMemoryGeometryStore();
  const notes = [];
  let due = null;
  const report = (note) => notes.push(note);
  const share = createGeometryShare({ client, store, evaluator, engine, report, locks: null, ...options });
  let config = project ? { project, machine: 'Test PC', save: null, command: false, ...extra } : null;
  share.configure(config);
  const cache = createGeometryCache({ evaluator, store: share.wrap(store), engine: ENGINE, brep, worthMs: 0, idleMs: 1, report, timers: { set: (callback) => { due = callback; return 1; }, clear: () => { due = null; } } });
  const progress = [];
  let opened = false;
  const write = async () => { while (due) { const run = due; due = null; await run(); } };
  return {
    evaluator, store, cache, share, notes, progress,
    // An accepted evaluation as the worker runs it: shared shapes first, then the cache (the fetched shapes' mark comes down once
    // it has read them), then the evaluation; then the page says the document is the saved one (`saveAs`, null: it has unsaved changes), and the
    // cache writes its entry. `opening`: the page opens the project into the tab (the first call, unless it says otherwise: the
    // store is asked only then); a later call is an edit, unless `opening`.
    async open(features, { saveAs = save, release = true, opening = !opened } = {}) {
      opened = true;
      const resolved = resolveFeatures(features);
      if (opening) this.configure({ opening: true });
      share.accepted(resolved);
      const fetched = await share.fill(resolved, { onProgress: (update) => progress.push(update) });
      let rejected = null;
      const found = await cache.restore(resolved, { onRejected: (what) => { rejected = what; } });
      // A fetched entry the cache could not use is said with the opening, as the worker does.
      const unused = await share.settle(fetched, found, rejected);
      if (unused) progress.push({ phase: 'shared', unused: unused.why, suspect: unused.suspect });
      // The mark comes down as soon as the cache's read is over, before the evaluation (`release: false`: the engine went while
      // it read the shapes).
      if (release) await share.release(fetched);
      if (opening) this.configure({ opening: false });
      const result = timed(evaluator, features);
      cache.noteResult(resolved);
      this.configure({ save: saveAs });
      cache.idle();
      await write();
      await share.whenIdle();
      return { fetched, found, ...result };
    },
    configure(change) { if (config) { config = { ...config, ...change }; share.configure(config); } },
    write,
    dispose() { share.close(); evaluator.dispose(); },
  };
}
const shared = (notes, kind) => notes.filter((note) => note.shared?.[kind]).map((note) => note.shared[kind]);
// What the opening says about shapes the store had and that were not used ({ phase: 'shared' } progress).
const unusedOf = (computer) => computer.progress.filter((update) => update.phase === 'shared');

test('one computer builds and uploads; another opens the same document from the store without replaying a step', { skip }, async () => {
  const { store, id, client } = await storeWithProject();
  const first = computer({ client, project: id });
  const built = await first.open(DOCUMENT);
  assert.equal(built.fetched, null, 'the store had nothing yet');
  assert.equal(built.replayed, DOCUMENT.length);
  const [uploaded] = shared(first.notes, 'uploaded');
  assert.ok(uploaded && uploaded.steps === DOCUMENT.length && uploaded.bytes > 0 && uploaded.size > uploaded.bytes, JSON.stringify(first.notes));
  const listed = (await call(store.port, 'GET', `/api/store/projects/${id}/geometry-cache`)).json().entries;
  assert.equal(listed.length, 1);
  assert.equal(listed[0].machine, 'Test PC');
  assert.equal(listed[0].save, 1, 'the save it was built from');
  assert.equal(listed[0].bytes, uploaded.bytes);

  const second = computer({ client, project: id });
  const opened = await second.open(DOCUMENT);
  assert.equal(opened.fetched?.steps, DOCUMENT.length);
  assert.deepEqual(opened.found, { kept: DOCUMENT.length }, 'the cache read the fetched entry as one of its own');
  assert.equal(opened.replayed, 0, 'no step was replayed');
  assert.deepStrictEqual(opened.mesh, built.mesh, 'exactly the model the first computer built');
  const fetchedNote = shared(second.notes, 'fetched')[0];
  assert.equal(fetchedNote.bytes, uploaded.bytes);
  assert.deepEqual([opened.fetched.machine, opened.fetched.save], ['Test PC', 1], 'where the shapes came from');
  assert.ok(second.progress.some((update) => update.phase === 'fetch' && update.done === update.total && update.total === uploaded.bytes && update.from?.machine === 'Test PC'), JSON.stringify(second.progress));
  assert.deepEqual(shared(second.notes, 'uploaded'), [], 'nothing is sent back: the entry came from the store');

  // A third opens it with the entry in its own cache already: the store is not asked to send it again.
  const again = await second.open(DOCUMENT);
  assert.equal(again.fetched, null);

  // A later edit, not saved: written to this computer's cache, never uploaded.
  const longer = [...DOCUMENT, hole('f7', 30)];
  await second.open(longer, { saveAs: null });
  assert.deepEqual(shared(second.notes, 'uploaded'), [], 'an unsaved state is not uploaded');
  // Saved while the user is in a command: the upload waits for the command to end. (The store keeps entries of saves it has.)
  assert.equal((await call(store.port, 'PUT', `/api/store/projects/${id}`, { headers: { 'X-Foundry-Base-Save': '1' }, body: project('Shared 2') })).status, 201);
  second.configure({ command: true });
  second.configure({ save: 2 });
  await new Promise((done) => setTimeout(done, 400));
  assert.deepEqual(shared(second.notes, 'uploaded'), [], 'never during a command');
  second.configure({ command: false });
  await second.share.whenIdle();
  assert.equal(shared(second.notes, 'uploaded').at(-1)?.steps, longer.length);
  assert.equal(shared(second.notes, 'uploaded').at(-1)?.save, 2);
  assert.equal((await call(store.port, 'GET', `/api/store/projects/${id}/geometry-cache`)).json().entries.length, 2);
  // The first computer, holding the shorter entry locally, fetches the longer one for the longer document.
  const resumed = await first.open(longer, { saveAs: 2, opening: true });
  assert.equal(resumed.fetched?.steps, longer.length);
  assert.equal(resumed.replayed, 0);
  first.dispose(); second.dispose();
});

test('a doubtful entry is skipped here and the document rebuilt; the store keeps it, and only Rebuild from scratch replaces it', { skip }, async () => {
  const { store, id, client } = await storeWithProject();
  const keys = keysOf(DOCUMENT);
  const hash = prefixHashes(ENGINE, keys, [keys.length]).get(keys.length);
  const key = `${hash}.${keys.length}`;
  const entry = await writtenEntry(DOCUMENT);
  const put = async (value, meta = {}) => {
    const { blob, size } = await packEntry(value);
    const body = Buffer.from(await blob.arrayBuffer());
    const record = { engine: ENGINE, cacheFormat: CACHE_FORMAT, codec: ENTRY_CODEC, kind: 'result', steps: keys.length, seal: entrySeal(value), size, costMs: 1000, save: 1, sha256: sha256(body), ...meta };
    const res = await call(store.port, 'PUT', `/api/store/projects/${id}/geometry-cache/${key}`, { headers: { 'X-Foundry-Entry': encodeURIComponent(JSON.stringify(record)), 'X-Foundry-Replace-Entry': '1' }, body });
    assert.ok(res.status === 201 || res.status === 200, res.body.toString());
    return body;
  };
  const listed = async () => (await call(store.port, 'GET', `/api/store/projects/${id}/geometry-cache`)).json().entries;
  let downloads = 0;
  const counting = { ...client, openGeometryEntry: (...args) => { downloads++; return client.openGeometryEntry(...args); } };

  // A seal that is not the entry's: refused before it is kept here; the store is not told, and its entry stays (the first one kept
  // wins over this computer's rebuild).
  const sealed = await put(entry, { seal: '0123456789abcdef' });
  const marks = createMemoryShareMarks();
  let other = computer({ client: counting, project: id, share: { marks } });
  let opened = await other.open(DOCUMENT);
  assert.equal(opened.fetched, null);
  assert.equal(opened.replayed, DOCUMENT.length, 'rebuilt');
  assert.match(shared(other.notes, 'rejected')[0], /does not match its record/);
  assert.deepEqual((await listed()).map((record) => record.sha256), [sha256(sealed)], 'the store keeps its entry');
  assert.ok(shared(other.notes, 'skipped').includes('the store keeps this entry already'), JSON.stringify(other.notes));
  assert.deepEqual((await marks.list()).map((mark) => [mark.sha256, mark.state, mark.engine]), [[sha256(sealed), 'bad', ENGINE]]);
  assert.deepEqual(unusedOf(other).map((update) => [update.suspect, /does not match its record/.test(update.unused)]), [[true, true]], 'the opening says so once');
  // Opened again here: its own build, kept by this computer, serves it, and nothing is said.
  const before = downloads;
  await other.open(DOCUMENT, { saveAs: null, opening: true });
  assert.equal(unusedOf(other).length, 1);
  other.dispose();
  // Opened in a fresh engine with none kept (after Restart geometry engine, say): skipped without downloading it again, and the
  // opening says so; an edit says nothing more.
  other = computer({ client: counting, project: id, share: { marks } });
  await other.open(DOCUMENT, { saveAs: null });
  assert.equal(downloads, before, 'not downloaded again by this browser');
  assert.equal(unusedOf(other).length, 1);
  assert.match(unusedOf(other)[0].unused, /^this browser skips the store's entry: the entry does not match its record/);
  assert.equal(unusedOf(other)[0].suspect, true);
  await other.open([...DOCUMENT, hole('f7', 30)], { saveAs: null });
  assert.equal(unusedOf(other).length, 1, 'not said again by an edit');
  other.dispose();

  // Steps of another document under this document's address: refused by the cache's own key check.
  const foreign = await writtenEntry([plate('f1'), hole('f2', 12), hole('f3', 20), pattern('f4', ['f3']), plate('f5', 80), hole('f6', 90)]);
  await put(foreign);
  other = computer({ client, project: id });
  opened = await other.open(DOCUMENT);
  assert.equal(opened.replayed, DOCUMENT.length);
  assert.match(shared(other.notes, 'rejected')[0], /another document/);
  other.dispose();

  // Shape bytes that do not read back: passes every check before the shapes are read; the cache refuses it (settle): skipped here.
  const garbage = structuredClone(entry);
  garbage.bodies[0].brep = new Uint8Array(garbage.bodies[0].brep.length).fill(7);
  const bad = await put(garbage);
  const marked = createMemoryShareMarks();
  other = computer({ client, project: id, share: { marks: marked } });
  opened = await other.open(DOCUMENT);
  assert.equal(opened.fetched?.steps, DOCUMENT.length, 'fetched');
  assert.equal(opened.found, null, 'the cache could not use it');
  assert.equal(opened.replayed, DOCUMENT.length, 'rebuilt');
  assert.ok(shared(other.notes, 'rejected').some((text) => /could not use the fetched entry/.test(text)), JSON.stringify(other.notes));
  assert.deepEqual(unusedOf(other).map((update) => [update.suspect, /could not use the fetched entry/.test(update.unused)]), [[true, true]]);
  assert.deepEqual((await marked.list()).map((mark) => [mark.sha256, mark.state]), [[sha256(bad), 'bad']]);
  assert.deepEqual((await listed()).map((record) => record.sha256), [sha256(bad)], 'the store keeps it: one computer\'s failed read is no evidence');
  other.dispose();

  // Rebuild from scratch: this browser's entries of the document go, and its own build (a fresh engine) replaces the store's entry;
  // every computer opens it again.
  const local = computer({ client, project: null });
  await local.open(DOCUMENT);
  assert.equal(await dropLocalEntries({ store: local.store, evaluator: local.evaluator, engine: ENGINE, features: resolveFeatures(DOCUMENT) }), 1);
  assert.deepEqual(await local.store.list(), []);
  local.dispose();
  const scratch = computer({ client, project: id });
  scratch.share.distrust();
  const rebuilt = await scratch.open(DOCUMENT);
  assert.equal(rebuilt.fetched, null, 'nothing is fetched for the project any more');
  assert.equal(shared(scratch.notes, 'uploaded').length, 1);
  assert.notEqual((await listed())[0].sha256, sha256(bad), 'replaced');
  scratch.dispose();
  const fresh = computer({ client, project: id });
  assert.equal((await fresh.open(DOCUMENT, { saveAs: null })).replayed, 0);
  fresh.dispose();
});

test('no project, no store, a silent or a slow store: nothing is shared and the document is rebuilt, without an error', { skip }, async () => {
  // No project configured: the store is never asked.
  let asked = 0;
  const counting = createStoreClient({ base: 'http://127.0.0.1:9/api/store/', fetch: async () => { asked++; throw new TypeError('no'); } });
  const alone = computer({ client: counting, project: null });
  assert.equal((await alone.open(DOCUMENT)).replayed, DOCUMENT.length);
  assert.equal(asked, 0, 'nothing was sent');
  alone.dispose();

  // A store that cannot be reached: a quiet failure note, then the rebuild.
  const away = computer({ client: counting, project: 'aaaaaaaaaaaaaaaaaaaa' });
  const result = await away.open(DOCUMENT);
  assert.equal(result.replayed, DOCUMENT.length);
  assert.ok(shared(away.notes, 'failed').some((text) => /could not be reached/.test(text)), JSON.stringify(away.notes));
  away.dispose();

  // A store that lists an entry and then sends nothing: stopped after the idle time; one too slow: stopped as too slow.
  const keys = keysOf(DOCUMENT);
  const hash = prefixHashes(ENGINE, keys, [keys.length]).get(keys.length);
  // Real gzip bytes (of bytes that do not compress), so only the pace can stop the slow one.
  const packed = gzipSync(randomBytes(4096));
  const record = { key: `${hash}.${keys.length}`, engine: ENGINE, cacheFormat: CACHE_FORMAT, codec: ENTRY_CODEC, kind: 'result', steps: keys.length, seal: '0123456789abcdef', size: 4096, bytes: packed.length, costMs: 10, sha256: 'a'.repeat(64) };
  const fake = (body) => ({
    geometryEntries: async () => ({ entries: [record] }),
    openGeometryEntry: async (project, key, { signal }) => ({ body: body(signal), bytes: record.bytes, sha256: record.sha256, record }),
    putGeometryEntry: async () => ({}),
  });
  const silent = (signal) => new ReadableStream({ start(controller) { signal.addEventListener('abort', () => controller.error(signal.reason)); } });
  const slow = () => { let timer, at = 0; return new ReadableStream({ pull(controller) { return new Promise((done) => { timer = setTimeout(() => { controller.enqueue(packed.subarray(at, at + 10)); at += 10; if (at >= packed.length) controller.close(); done(); }, 20); }); }, cancel() { clearTimeout(timer); } }); };
  for (const [body, words, options] of [[silent, /stopped sending/, { idleMs: 100 }], [slow, /more slowly/, { graceMs: 100, floorMs: 200 }]]) {
    const started = Date.now();
    const one = computer({ client: fake(body), project: 'aaaaaaaaaaaaaaaaaaaa', share: options });
    const opened = await one.open(DOCUMENT);
    assert.equal(opened.replayed, DOCUMENT.length);
    assert.ok(shared(one.notes, 'failed').some((text) => words.test(text)), JSON.stringify(one.notes));
    assert.deepEqual(shared(one.notes, 'rejected'), [], 'a slow store is not a bad entry');
    assert.deepEqual(unusedOf(one).map((update) => [update.suspect, words.test(update.unused) && /next opened/.test(update.unused)]), [[false, true]], 'shapes listed and not sent are said, not as suspect');
    assert.ok(Date.now() - started < 10000);
    one.dispose();
  }

  // A transfer of a project the document no longer belongs to stops at once.
  const leaving = computer({ client: fake(silent), project: 'aaaaaaaaaaaaaaaaaaaa', config: { opening: true } });
  const pending = leaving.share.fill(resolveFeatures(DOCUMENT));
  await new Promise((done) => setTimeout(done, 50));
  leaving.share.configure(null);
  assert.equal(await pending, null);
  assert.ok(shared(leaving.notes, 'failed').some((text) => /no longer that project/.test(text)), JSON.stringify(leaving.notes));
  leaving.dispose();
});

test('only whole bytes that match the store\'s sha256 say anything about an entry, and only to this browser: a failed transfer says nothing', { skip }, async () => {
  const keys = keysOf(DOCUMENT);
  const hash = prefixHashes(ENGINE, keys, [keys.length]).get(keys.length);
  const entry = await writtenEntry(DOCUMENT);
  const { blob, size } = await packEntry(entry);
  const good = new Uint8Array(await blob.arrayBuffer());
  const record = { key: `${hash}.${keys.length}`, engine: ENGINE, cacheFormat: CACHE_FORMAT, codec: ENTRY_CODEC, kind: 'result', steps: keys.length, seal: entrySeal(entry), size, bytes: good.length, costMs: 60000, save: 3, machine: 'Workshop PC', sha256: sha256(good) };
  // The store client has no way to delete or refuse an entry: there is none to call.
  const fake = (body, { sent = record } = {}) => ({
    geometryEntries: async () => ({ entries: [sent] }),
    openGeometryEntry: async () => ({ body: body(), bytes: sent.bytes, sha256: sent.sha256, record: sent }),
    putGeometryEntry: async () => ({}),
  });
  const stream = (bytes, { failAt = Infinity } = {}) => () => new ReadableStream({
    start(controller) {
      for (let at = 0; at < bytes.length; at += 1024) {
        if (at >= failAt) { controller.error(new TypeError('network error')); return; }
        controller.enqueue(bytes.slice(at, at + 1024));
      }
      controller.close();
    },
  });
  const flipped = good.slice(); flipped[Math.floor(flipped.length / 2)] ^= 0xff;
  for (const [label, body, words] of [
    ['the connection drops', stream(good, { failAt: good.length / 2 }), /transfer failed/],
    ['the body is cut short', stream(good.subarray(0, good.length - 100)), /less than the entry holds/],
    ['a byte is damaged on the way', stream(flipped), /arrived damaged/],
  ]) {
    const marks = createMemoryShareMarks();
    const one = computer({ client: fake(body), project: 'aaaaaaaaaaaaaaaaaaaa', share: { marks } });
    const opened = await one.open(DOCUMENT, { saveAs: null });
    assert.equal(opened.replayed, DOCUMENT.length, `${label}: rebuilt`);
    assert.ok(shared(one.notes, 'failed').some((text) => words.test(text)), `${label}: ${JSON.stringify(one.notes)}`);
    assert.deepEqual(await marks.list(), [], `${label}: nothing is held against the entry, even here`);
    one.dispose();
  }
  // Whole bytes matching their sha256 whose content is not an entry: skipped by this browser (this engine build).
  const garbage = gzipSync(randomBytes(5000));
  const marks = createMemoryShareMarks();
  const bad = { ...record, bytes: garbage.length, sha256: sha256(garbage), size: 6000 };
  const one = computer({ client: fake(stream(new Uint8Array(garbage)), { sent: bad }), project: 'aaaaaaaaaaaaaaaaaaaa', share: { marks } });
  await one.open(DOCUMENT, { saveAs: null });
  assert.deepEqual((await marks.list()).map((mark) => [mark.sha256, mark.state, mark.engine]), [[bad.sha256, 'bad', ENGINE]]);
  one.dispose();
  let asked = 0;
  const again = computer({ client: { ...fake(stream(new Uint8Array(garbage)), { sent: bad }), openGeometryEntry: async () => { asked++; return null; } }, project: 'aaaaaaaaaaaaaaaaaaaa', share: { marks } });
  await again.open(DOCUMENT, { saveAs: null });
  assert.equal(asked, 0, 'this browser does not download it again');
  again.dispose();
  // The good bytes from the fake store: fetched, and the shapes say where they came from.
  const fine = computer({ client: fake(stream(good)), project: 'aaaaaaaaaaaaaaaaaaaa' });
  const opened = await fine.open(DOCUMENT, { saveAs: null });
  assert.equal(opened.replayed, 0);
  assert.deepEqual([opened.fetched.machine, opened.fetched.save], ['Workshop PC', 3]);
  fine.dispose();
});

test('an engine that goes while it reads fetched shapes is no evidence for the store: Stop, closing, a reload, running out of memory', { skip }, async () => {
  const { store, id, client } = await storeWithProject();
  const first = computer({ client, project: id });
  await first.open(DOCUMENT);
  first.dispose();
  const listed = async () => (await call(store.port, 'GET', `/api/store/projects/${id}/geometry-cache`)).json().entries;
  const [kept] = await listed();
  // After each case: the store still holds the same entry, and another computer opens the document from it without a rebuild.
  const usable = async (label) => {
    assert.deepEqual((await listed()).map((record) => record.sha256), [kept.sha256], `${label}: the store keeps the entry`);
    const other = computer({ client, project: id });
    const opened = await other.open(DOCUMENT, { saveAs: null });
    assert.equal(opened.replayed, 0, `${label}: another computer opens the document from it`);
    other.dispose();
  };
  const states = async (marks) => (await marks.list()).map((mark) => [mark.state, mark.count ?? 0, ...(mark.stops ? [mark.stops] : [])]);
  // An engine of this browser fetches the entry and goes while its mark is up (no release: the worker was terminated).
  const interrupted = async (marks, config = {}) => {
    const reader = computer({ client, project: id, share: { marks }, config });
    const opened = await reader.open(DOCUMENT, { saveAs: null, release: false });
    reader.dispose();
    return { opened, notes: reader.notes };
  };

  // Closed by the page (Rebuild from scratch, the document closed: it says so to the next one): no evidence at all. The next
  // engine fetches and uses it.
  let marks = createMemoryShareMarks();
  assert.equal((await interrupted(marks)).opened.fetched?.steps, DOCUMENT.length);
  assert.deepEqual(await states(marks), [['reading', 0]]);
  let next = computer({ client, project: id, share: { marks }, config: { closed: [kept.sha256] } });
  let opened = await next.open(DOCUMENT, { saveAs: null });
  assert.equal(opened.replayed, 0, 'fetched again and used');
  assert.deepEqual(await states(marks), [], 'its read finished: no mark is left');
  assert.deepEqual(shared(next.notes, 'crashed'), []);
  next.dispose();
  await usable('closed');

  // Stopped after the read was over (while it replayed the remaining steps, meshed, or waited for its fonts; the page names no
  // read then, kernel-client.js): nothing is held against the entry, even said twice.
  marks = createMemoryShareMarks();
  for (let round = 0; round < 2; round++) {
    const done = computer({ client, project: id, share: { marks }, config: { stopped: [kept.sha256] } });
    const read = await done.open(DOCUMENT, { saveAs: null });
    assert.equal(read.replayed, 0, `round ${round}: fetched and used`);
    assert.deepEqual(await states(marks), [], `round ${round}: no mark is left once the shapes are read`);
    assert.deepEqual([...shared(done.notes, 'interrupted'), ...shared(done.notes, 'crashed')], []);
    done.dispose();
  }

  // Stop by the user while the shapes are being read (the page says so): once is no evidence, and the entry is fetched again; a read of the same entry stopped
  // twice in a row (one that hangs every time) makes this browser skip it, and the opening says so. A close in between does not
  // count either way.
  marks = createMemoryShareMarks();
  await interrupted(marks);
  const stoppedOnce = await interrupted(marks, { stopped: [kept.sha256] });
  assert.equal(stoppedOnce.opened.fetched?.steps, DOCUMENT.length, 'fetched again after one stop');
  assert.deepEqual(shared(stoppedOnce.notes, 'interrupted'), [{ project: id, key: kept.key, count: 0, stops: 1 }]);
  assert.deepEqual(await states(marks), [['reading', 0, 1]], 'the new read carries the stop');
  const closedBetween = await interrupted(marks, { closed: [kept.sha256] });
  assert.equal(closedBetween.opened.fetched?.steps, DOCUMENT.length);
  assert.deepEqual(await states(marks), [['reading', 0, 1]], 'a close neither counts nor clears the stop');
  next = computer({ client, project: id, share: { marks }, config: { stopped: [kept.sha256] } });
  opened = await next.open(DOCUMENT, { saveAs: null });
  assert.equal(opened.fetched, null);
  assert.equal(opened.replayed, DOCUMENT.length, 'rebuilt here');
  assert.deepEqual(shared(next.notes, 'crashed'), [{ project: id, key: kept.key }]);
  assert.match(shared(next.notes, 'rejected')[0], /stopped again/);
  assert.deepEqual(await states(marks), [['bad', 0]]);
  assert.deepEqual(next.progress.filter((update) => update.phase === 'shared'), [{ phase: 'shared', unused: 'reading shapes fetched from the store was stopped again', suspect: true }], 'said once, with the opening');
  next.dispose();
  await usable('Stop twice');
  // One good read after a stop starts the count again.
  marks = createMemoryShareMarks();
  await interrupted(marks, {});
  next = computer({ client, project: id, share: { marks }, config: { stopped: [kept.sha256] } });
  assert.equal((await next.open(DOCUMENT, { saveAs: null })).replayed, 0);
  next.dispose();
  assert.deepEqual(await states(marks), []);

  // A reload or a closed tab (nobody knew why the engine went): counted, and the entry is fetched again; a second interruption in
  // a row makes this browser skip it. The store keeps it all along.
  marks = createMemoryShareMarks();
  await interrupted(marks);
  const second = await interrupted(marks);
  assert.equal(second.opened.fetched?.steps, DOCUMENT.length, 'fetched again after one interruption');
  assert.deepEqual(shared(second.notes, 'interrupted'), [{ project: id, key: kept.key, count: 1 }]);
  assert.deepEqual(await states(marks), [['reading', 1]]);
  next = computer({ client, project: id, share: { marks } });
  opened = await next.open(DOCUMENT, { saveAs: null });
  assert.equal(opened.fetched, null);
  assert.equal(opened.replayed, DOCUMENT.length, 'rebuilt here');
  assert.deepEqual(shared(next.notes, 'crashed'), [{ project: id, key: kept.key }], 'the page is told: no more fetching in this page');
  assert.deepEqual(await states(marks), [['bad', 0]]);
  next.dispose();
  await usable('reload');
  // One good read between two interruptions starts the count again.
  marks = createMemoryShareMarks();
  await interrupted(marks);
  next = computer({ client, project: id, share: { marks } });
  assert.equal((await next.open(DOCUMENT, { saveAs: null })).replayed, 0);
  next.dispose();
  assert.deepEqual(await states(marks), []);
  await interrupted(marks);
  assert.deepEqual(await states(marks), [['reading', 0]]);

  // Out of memory (the engine became unusable or crashed: the page saw it and says so): this browser skips the entry at once.
  marks = createMemoryShareMarks();
  await interrupted(marks);
  next = computer({ client, project: id, share: { marks }, config: { crashed: [kept.sha256] } });
  opened = await next.open(DOCUMENT, { saveAs: null });
  assert.equal(opened.replayed, DOCUMENT.length);
  assert.deepEqual(shared(next.notes, 'crashed'), [{ project: id, key: kept.key }]);
  assert.deepEqual(await states(marks), [['bad', 0]]);
  next.dispose();
  await usable('out of memory');

  // Another engine build open in the same browser (an older and a newer release side by side) keeps its own marks: this build
  // never judges or deletes them (a read of the other build's that looks abandoned is not an interruption here), nor they this
  // build's. A mark another build has not touched for MARK_DAYS is dropped.
  const other = `${ENGINE}|fonts:0123456789abcdef`;
  await marks.put({ engine: other, sha256: kept.sha256, project: id, key: kept.key, state: 'reading', at: Date.now() });
  await marks.put({ engine: other, sha256: 'e'.repeat(64), project: id, key: kept.key, state: 'bad', at: Date.now() });
  const byBuild = async () => (await marks.list()).map((mark) => `${mark.engine === ENGINE ? 'this' : 'other'}:${mark.sha256.slice(0, 1)}:${mark.state}`).sort();
  const own = computer({ client, project: id, share: { marks }, config: { opening: true } });
  await own.share.fill(resolveFeatures(DOCUMENT));
  assert.deepEqual(await byBuild(), [`other:${kept.sha256[0]}:reading`, 'other:e:bad', `this:${kept.sha256[0]}:bad`].sort(), 'side by side');
  assert.deepEqual(shared(own.notes, 'interrupted'), [], 'the other build\'s read is not judged here');
  own.dispose();
  const month = 31 * 86400000;
  const aged = computer({ client, project: id, share: { marks, clock: () => Date.now() + month }, config: { opening: true } });
  await aged.share.fill(resolveFeatures(DOCUMENT));
  assert.deepEqual(await byBuild(), [`this:${kept.sha256[0]}:bad`], 'dropped once untouched for MARK_DAYS');
  aged.dispose();

  // The fetched entry evicted by another tab's cache before this engine read it: a plain miss, nothing is held against it.
  marks = createMemoryShareMarks();
  const evicted = computer({ client, project: id, share: { marks }, config: { opening: true } });
  const resolved = resolveFeatures(DOCUMENT);
  evicted.share.accepted(resolved);
  const got = await evicted.share.fill(resolved);
  assert.equal(got?.steps, DOCUMENT.length);
  await evicted.store.delete(got.id);
  let rejected = null;
  const found = await evicted.cache.restore(resolved, { onRejected: (what) => { rejected = what; } });
  assert.equal(found, null);
  assert.equal(rejected, null, 'the cache refused nothing: it had nothing to read');
  await evicted.share.settle(got, found, rejected);
  await evicted.share.release(got);
  assert.deepEqual(await marks.list(), []);
  assert.deepEqual(shared(evicted.notes, 'rejected'), []);
  evicted.dispose();
  await usable('evicted');
});

test('a store that never answers is asked once per opening and never from an edit: editing stays as fast as without one, long after', async () => {
  let asked = 0;
  const silent = {
    geometryEntries: (project, { signal, ms }) => {
      asked++;
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('the store did not answer in time')), ms);
        signal?.addEventListener('abort', () => { clearTimeout(timer); reject(signal.reason); }, { once: true });
      });
    },
    openGeometryEntry: async () => { throw new Error('not expected'); },
    putGeometryEntry: async () => ({}),
  };
  // The share's clocks run `skew` ms ahead of real time: the test jumps them past the 30 s and 10 min waits after which the store
  // used to be asked again.
  let skew = 0;
  const clocks = { now: () => performance.now() + skew, clock: () => Date.now() + skew };
  const one = computer({ client: silent, project: 'aaaaaaaaaaaaaaaaaaaa', share: { lookupMs: 300, ...clocks }, config: { opening: true } });
  const none = computer({ client: silent, project: null });
  // Edits of a long document: each one's accepted evaluation would read the cache (the worker asks `fill` first).
  const edits = Array.from({ length: 20 }, (_, n) => resolveFeatures([...DOCUMENT, hole('f7', 30 + n)]));
  const filling = async (computer) => { let slowest = 0; for (const features of edits) { const started = performance.now(); await computer.share.fill(features); slowest = Math.max(slowest, performance.now() - started); } return slowest; };
  const opened = performance.now();
  assert.equal(await one.share.fill(resolveFeatures(DOCUMENT)), null);
  assert.ok(performance.now() - opened >= 250, 'the opening waits for the store, at most LOOKUP_MS');
  assert.equal(asked, 1);
  one.configure({ opening: false });
  const fast = async (label) => {
    const before = asked;
    const withStore = await filling(one), without = await filling(none);
    assert.equal(asked, before, `${label}: not asked again while editing`);
    assert.ok(withStore < without + 50, `${label}: the slowest of 20 edits took ${withStore.toFixed(1)} ms with a silent store, ${without.toFixed(1)} ms with none`);
  };
  await fast('at once');
  // Past the lookup time in real time, and past the old first retry time (30 s) and its longest wait (10 min) on the share's clocks.
  await new Promise((done) => setTimeout(done, 450));
  await fast('after the lookup time');
  skew += 31000;
  await fast('31 s later');
  skew += 11 * 60000;
  await fast('11 min later');
  // The next opening of the document asks once more (and waits at most LOOKUP_MS); editing after it does not.
  one.configure({ opening: true });
  await one.share.fill(edits[3]);
  await one.share.fill(edits[4]);
  assert.equal(asked, 2, 'asked once in the new opening');
  one.configure({ opening: false });
  await fast('after the next opening');
  one.dispose(); none.dispose();
});
