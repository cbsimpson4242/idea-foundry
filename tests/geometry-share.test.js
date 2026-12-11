// Shared geometry (geometry-share.js, geometry-share-codec.js): an entry of the geometry cache travels through the project store as
// bytes and comes back as exactly the value it was; with the real kernel and a real deploy/store.py, one "computer" (an evaluator,
// its own cache store in memory) builds a document and uploads its entry, and another one opens the same document from the store
// without replaying a step, exactly as a rebuild gives it; a doubtful entry is refused, deleted from the store and the document
// rebuilt; a store that is not there, slow or silent, or a document of no store project, changes nothing.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { gzipSync } from 'node:zlib';
import * as kernel from '../src/kernel.js';
import { resolveFeatures } from '../src/document.js';
import { readExactBodies, writeExactBodies } from '../src/brep-transfer.js';
import { CACHE_FORMAT, approxBytes, checkpointOf, createGeometryCache, createMemoryGeometryStore, entryOf, entryProblem, entrySeal, prefixHashes } from '../src/geometry-cache.js';
import { ENTRY_CODEC, decodeEntry, encodeEntry, packEntry, unpackEntry } from '../src/geometry-share-codec.js';
import { createGeometryShare, remoteSummary, tooSlow } from '../src/geometry-share.js';
import { createStoreClient } from '../src/store-client.js';
import { call, noPython, project, removeTempDirs, startStore, tempDir } from './store-helpers.js';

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
  await assert.rejects(unpackEntry(new Blob([bytes]), { size }), 'bytes that are not gzip');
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
  assert.deepEqual(remoteSummary(record, { engine: ENGINE }), { id: `${hash}.6`, engine: ENGINE, hash, length: 6, kind: 'result', record });
  for (const change of [{ engine: 'another build' }, { cacheFormat: CACHE_FORMAT + 1 }, { codec: ENTRY_CODEC + 1 }, { steps: 5 }, { key: 'x.6' }, { kind: 'other' }, { seal: 'x' }, { size: '100' }]) {
    assert.equal(remoteSummary({ ...record, ...change }, { engine: ENGINE }), null, JSON.stringify(change));
  }
  assert.equal(tooSlow({ done: 10, total: 100, elapsed: 1000, costMs: 2000 }), false, 'never judged in the first seconds');
  assert.equal(tooSlow({ done: 10, total: 100, elapsed: 4000, costMs: 60000 }), false, '40 s to fetch what took 60 s to build: worth it');
  assert.equal(tooSlow({ done: 10, total: 100, elapsed: 8000, costMs: 60000 }), true, '80 s to fetch what took 60 s to build: not');
  assert.equal(tooSlow({ done: 90, total: 100, elapsed: 4000, costMs: 100 }), false, 'a quick fetch of a quick build is never refused under the floor');
  assert.equal(tooSlow({ done: 0, total: 100, elapsed: 9000, costMs: 1 }), false, 'nothing yet: the idle timeout decides');
});

// ---- Two computers and a real store --------------------------------------------------------------------------------------------
const skip = noPython;
async function storeWithProject() {
  const store = await startStore({ data: tempDir() });
  running.push(store);
  const made = await call(store.port, 'POST', '/api/store/projects', { headers: { 'X-Foundry-Name': 'Shared' }, body: project('Shared') });
  return { store, id: made.json().id, client: createStoreClient({ base: `http://127.0.0.1:${store.port}/api/store/` }) };
}
// One computer: its evaluator, its own cache store, the cache and the share as kernel.worker.js wires them.
function computer({ client, project, share: options = {} }) {
  const evaluator = kernel.createDocumentEvaluator();
  const store = createMemoryGeometryStore();
  const notes = [];
  let due = null;
  const report = (note) => notes.push(note);
  const share = createGeometryShare({ client, store, evaluator, engine: ENGINE, report, ...options });
  share.configure(project ? { project, machine: 'Test PC' } : null);
  const cache = createGeometryCache({ evaluator, store: share.wrap(store), engine: ENGINE, brep, worthMs: 0, idleMs: 1, report, timers: { set: (callback) => { due = callback; return 1; }, clear: () => { due = null; } } });
  const progress = [];
  return {
    evaluator, store, cache, share, notes, progress,
    // An accepted evaluation as the worker runs it: shared shapes first, then the cache, then the evaluation; then the write.
    async open(features) {
      const resolved = resolveFeatures(features);
      const fetched = await share.fill(resolved, { onProgress: (update) => progress.push(update) });
      const found = await cache.restore(resolved);
      await share.settle(fetched, found);
      const result = timed(evaluator, features);
      cache.noteResult(resolved);
      cache.idle();
      while (due) { const run = due; due = null; await run(); }
      await share.whenIdle();
      return { fetched, found, ...result };
    },
    dispose() { share.close(); evaluator.dispose(); },
  };
}
const shared = (notes, kind) => notes.filter((note) => note.shared?.[kind]).map((note) => note.shared[kind]);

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
  assert.equal(listed[0].bytes, uploaded.bytes);

  const second = computer({ client, project: id });
  const opened = await second.open(DOCUMENT);
  assert.equal(opened.fetched?.steps, DOCUMENT.length);
  assert.deepEqual(opened.found, { kept: DOCUMENT.length }, 'the cache read the fetched entry as one of its own');
  assert.equal(opened.replayed, 0, 'no step was replayed');
  assert.deepStrictEqual(opened.mesh, built.mesh, 'exactly the model the first computer built');
  const fetchedNote = shared(second.notes, 'fetched')[0];
  assert.equal(fetchedNote.bytes, uploaded.bytes);
  assert.ok(second.progress.some((update) => update.phase === 'fetch' && update.done === update.total && update.total === uploaded.bytes), JSON.stringify(second.progress));
  assert.deepEqual(shared(second.notes, 'uploaded'), [], 'nothing is sent back: the entry came from the store');

  // A third opens it with the entry in its own cache already: the store is not asked to send it again.
  const again = await second.open(DOCUMENT);
  assert.equal(again.fetched, null);

  // A later edit is written and uploaded as its own entry; the store then keeps both.
  const longer = [...DOCUMENT, hole('f7', 30)];
  await second.open(longer);
  assert.equal(shared(second.notes, 'uploaded').at(-1)?.steps, longer.length);
  assert.equal((await call(store.port, 'GET', `/api/store/projects/${id}/geometry-cache`)).json().entries.length, 2);
  // The first computer, holding the shorter entry locally, fetches the longer one for the longer document.
  const resumed = await first.open(longer);
  assert.equal(resumed.fetched?.steps, longer.length);
  assert.equal(resumed.replayed, 0);
  first.dispose(); second.dispose();
});

test('a doubtful entry is refused, deleted from the store, and the document rebuilt; a damaged shape is caught by the cache', { skip }, async () => {
  const { store, id, client } = await storeWithProject();
  const keys = keysOf(DOCUMENT);
  const hash = prefixHashes(ENGINE, keys, [keys.length]).get(keys.length);
  const key = `${hash}.${keys.length}`;
  const entry = await writtenEntry(DOCUMENT);
  const put = async (value, meta = {}) => {
    const { blob, size } = await packEntry(value);
    const record = { engine: ENGINE, cacheFormat: CACHE_FORMAT, codec: ENTRY_CODEC, kind: 'result', steps: keys.length, seal: entrySeal(value), size, costMs: 1000, ...meta };
    const res = await call(store.port, 'PUT', `/api/store/projects/${id}/geometry-cache/${key}`, { headers: { 'X-Foundry-Entry': encodeURIComponent(JSON.stringify(record)), 'X-Foundry-Replace-Entry': '1' }, body: Buffer.from(await blob.arrayBuffer()) });
    assert.ok(res.status === 201 || res.status === 200, res.body.toString());
  };
  const listed = async () => (await call(store.port, 'GET', `/api/store/projects/${id}/geometry-cache`)).json().entries;

  // A seal that is not the entry's: refused before it is kept here.
  await put(entry, { seal: '0123456789abcdef' });
  let other = computer({ client, project: id });
  let opened = await other.open(DOCUMENT);
  assert.equal(opened.fetched, null);
  assert.equal(opened.replayed, DOCUMENT.length, 'rebuilt');
  assert.match(shared(other.notes, 'rejected')[0], /does not match its record/);
  assert.ok(shared(other.notes, 'dropped').length === 1, 'deleted from the store');
  // The rebuild's own entry was uploaded in its place.
  assert.equal((await listed()).length, 1);
  assert.equal((await listed())[0].seal, entrySeal(entry));
  other.dispose();

  // Steps of another document under this document's address: refused by the cache's own key check.
  const foreign = await writtenEntry([plate('f1'), hole('f2', 12), hole('f3', 20), pattern('f4', ['f3']), plate('f5', 80), hole('f6', 90)]);
  await put(foreign);
  other = computer({ client, project: id });
  opened = await other.open(DOCUMENT);
  assert.equal(opened.replayed, DOCUMENT.length);
  assert.match(shared(other.notes, 'rejected')[0], /another document/);
  other.dispose();

  // Shape bytes that do not read back: passes every check before the shapes are read; the cache refuses it, deletes it, and
  // the store loses it too (settle).
  const garbage = structuredClone(entry);
  garbage.bodies[0].brep = new Uint8Array(garbage.bodies[0].brep.length).fill(7);
  await put(garbage);
  other = computer({ client, project: id });
  opened = await other.open(DOCUMENT);
  assert.equal(opened.fetched?.steps, DOCUMENT.length, 'fetched');
  assert.equal(opened.found, null, 'the cache could not use it');
  assert.equal(opened.replayed, DOCUMENT.length, 'rebuilt');
  assert.ok(other.notes.some((note) => note.rejected), 'the cache rejected it');
  assert.ok(shared(other.notes, 'dropped').length === 1, 'and the store lost it');
  assert.equal((await listed())[0].seal, entrySeal(entry), 'replaced by the rebuild\'s own entry');
  other.dispose();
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
    dropGeometryEntry: async () => { throw new Error('not expected'); },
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
    assert.deepEqual(shared(one.notes, 'dropped'), [], 'a slow store is not a bad entry');
    assert.ok(Date.now() - started < 10000);
    one.dispose();
  }

  // A transfer of a project the document no longer belongs to stops at once.
  const leaving = computer({ client: fake(silent), project: 'aaaaaaaaaaaaaaaaaaaa' });
  const pending = leaving.share.fill(resolveFeatures(DOCUMENT));
  await new Promise((done) => setTimeout(done, 50));
  leaving.share.configure(null);
  assert.equal(await pending, null);
  assert.ok(shared(leaving.notes, 'failed').some((text) => /no longer that project/.test(text)), JSON.stringify(leaving.notes));
  leaving.dispose();
});
