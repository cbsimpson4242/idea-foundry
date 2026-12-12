// deploy/store.py's shared geometry cache entries (EntryCache; the app's side is src/geometry-share.js): opaque bytes kept per
// project under their index key, listed by engine and format, read back as sent, the first one kept at an address winning unless
// replaced (Rebuild From Scratch: from the kept entry's save or a later one); bytes that do not match their sha256 refused on the way
// in and never served whole on the way out; no client can delete or refuse an entry; bounded per project and in all (least recently
// used out, which survives a restart); kept atomically in their own area, which start-up checks, the mirror never copies, and a
// full disk, a failing entry or a slow upload never turns into a failed or delayed save. Every test uses its own temp folders.
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, truncateSync, writeFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { connect } from 'node:net';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { gzipSync } from 'node:zlib';
import { call, delay, faults, noPython, project, removeTempDirs, sha256, startStore, tempDir, tempMirror, tree } from './store-helpers.js';

const skip = noPython;
const running = [];
after(async () => {
  await Promise.all(running.splice(0).map((store) => store.kill()));
  removeTempDirs();
});
async function launch(options) {
  const store = await startStore({ ...options, env: { FOUNDRY_STORE_TEST_TIMING: 'retry=0.1,retry_max=0.3,watchdog=5,supervise=0.2', ...options.env } });
  running.push(store);
  return store;
}
const enc = encodeURIComponent;
async function create(store, name) {
  const res = await call(store.port, 'POST', '/api/store/projects', { headers: { 'X-Foundry-Name': enc(name) }, body: project(name) });
  assert.equal(res.status, 201, res.body.toString());
  return res.json();
}
const ENGINE = '/assets/kernel.worker-AbCd1234.js|/assets/replicad_multi-B_1cTsn_.wasm';
const KEY = '0123456789abcdef.12';
const fields = (rest = {}) => ({ engine: ENGINE, cacheFormat: 1, codec: 1, kind: 'result', steps: 12, seal: 'fedcba9876543210', size: 5000, costMs: 61000, save: 1, ...rest });
const entryPath = (id, key = KEY) => `/api/store/projects/${id}/geometry-cache/${key}`;
// The record carries the sha256 of the body unless the test gives one (or a record that is not an object).
const withSha = (meta, body) => (meta && typeof meta === 'object' && !Array.isArray(meta) && !('sha256' in meta) ? { ...meta, sha256: sha256(body) } : meta);
const putEntry = (store, id, key, body, { meta = fields({ steps: Number(key.split('.')[1]) }), headers = {} } = {}) => call(store.port, 'PUT', entryPath(id, key), {
  headers: { 'Content-Type': 'application/octet-stream', 'X-Foundry-Entry': enc(JSON.stringify(withSha(meta, body))), 'X-Foundry-Machine': enc('Test PC'), ...headers }, body,
});
const list = async (store, id, query = '') => {
  const res = await call(store.port, 'GET', `/api/store/projects/${id}/geometry-cache${query}`);
  assert.equal(res.status, 200, res.body.toString());
  return res.json();
};
const bytes = (seed, size) => { const out = Buffer.alloc(size); for (let i = 0; i < size; i++) out[i] = (seed * 31 + i * 7) & 0xff; return out; };
const keyOf = (n, steps = 12) => `${n.toString(16).padStart(16, '0')}.${steps}`;

test('an entry is kept as sent, listed by engine and format, read back with its record, and the first one kept wins', { skip }, async () => {
  const data = tempDir();
  const store = await launch({ data });
  const { id } = await create(store, 'Gearbox');
  assert.deepEqual(await list(store, id), { id, entries: [] });
  const missing = await call(store.port, 'GET', entryPath(id));
  assert.equal(missing.status, 404);
  assert.equal(missing.json().entry, false, 'the store says no entry is kept, not that the project is gone');

  const body = gzipSync(bytes(1, 5000));
  const made = await putEntry(store, id, KEY, body);
  assert.equal(made.status, 201, made.body.toString());
  const record = made.json();
  assert.deepEqual({ ...record, savedAt: null, usedAt: null }, { key: KEY, ...fields(), bytes: body.length, sha256: sha256(body), machine: 'Test PC', savedAt: null, usedAt: null });
  assert.equal(record.save, 1, 'the save the entry was built from is kept with it');

  const read = await call(store.port, 'GET', entryPath(id));
  assert.equal(read.status, 200);
  assert.deepEqual(read.body, body, 'the bytes come back exactly as sent: the store keeps them compressed');
  assert.equal(read.headers['content-type'], 'application/octet-stream');
  assert.equal(read.headers['content-encoding'], undefined, 'never compressed again on the way out');
  assert.equal(read.headers['content-length'], String(body.length));
  assert.equal(read.headers.etag, `"${sha256(body)}"`);
  assert.equal(read.headers['cache-control'], 'no-store');
  assert.equal(JSON.parse(decodeURIComponent(read.headers['x-foundry-entry'])).seal, 'fedcba9876543210');
  const gz = await call(store.port, 'GET', entryPath(id), { headers: { 'Accept-Encoding': 'gzip' } });
  assert.deepEqual(gz.body, body, 'not even when the client accepts gzip');
  assert.equal((await call(store.port, 'HEAD', entryPath(id))).status, 200);
  assert.equal((await call(store.port, 'GET', entryPath(id), { headers: { 'If-None-Match': read.headers.etag } })).status, 304);

  // Filtered by engine, cache format and encoding: an entry of another release is never offered.
  assert.equal((await list(store, id, `?engine=${enc(ENGINE)}&cacheFormat=1&codec=1`)).entries.length, 1);
  assert.equal((await list(store, id, `?engine=${enc('/assets/kernel.worker-Other999.js|x.wasm')}`)).entries.length, 0);
  assert.equal((await list(store, id, '?cacheFormat=2')).entries.length, 0);
  assert.equal((await list(store, id, '?codec=2')).entries.length, 0);
  assert.equal((await call(store.port, 'GET', `/api/store/projects/${id}/geometry-cache?cacheFormat=x`)).status, 400);

  // The same bytes again: nothing written. Other bytes: refused, unless replaced (Rebuild From Scratch).
  const again = await putEntry(store, id, KEY, body);
  assert.equal(again.status, 200);
  assert.equal(again.json().unchanged, true);
  const other = gzipSync(bytes(2, 5000));
  const refused = await putEntry(store, id, KEY, other);
  assert.equal(refused.status, 409);
  assert.equal(refused.json().conflict, true);
  assert.deepEqual((await call(store.port, 'GET', entryPath(id))).body, body);
  assert.equal((await putEntry(store, id, KEY, other, { headers: { 'X-Foundry-Replace-Entry': 'yes' } })).status, 400);
  const replaced = await putEntry(store, id, KEY, other, { headers: { 'X-Foundry-Replace-Entry': '1' } });
  assert.equal(replaced.status, 200);
  assert.deepEqual((await call(store.port, 'GET', entryPath(id))).body, other);
  // An entry names a save the project has; a replacement is built from the kept entry's save or a later one.
  assert.equal((await putEntry(store, id, KEY, body, { meta: fields({ save: 2 }), headers: { 'X-Foundry-Replace-Entry': '1' } })).status, 404, 'no save 2 yet');
  assert.equal((await call(store.port, 'PUT', `/api/store/projects/${id}`, { headers: { 'X-Foundry-Base-Save': '1' }, body: project('Gearbox 2') })).status, 201);
  const third = gzipSync(bytes(3, 5000));
  assert.equal((await putEntry(store, id, KEY, third, { meta: fields({ save: 2 }), headers: { 'X-Foundry-Replace-Entry': '1' } })).status, 200);
  const older = await putEntry(store, id, KEY, body, { headers: { 'X-Foundry-Replace-Entry': '1' } });
  assert.equal(older.status, 409, 'an entry built from an earlier save never replaces one built from a later save');
  assert.equal(older.json().conflict, true);
  assert.deepEqual((await call(store.port, 'GET', entryPath(id))).body, third);

  // No client deletes an entry or has bytes refused: there is no such request.
  for (const headers of [{}, { 'If-Match': `"${sha256(third)}"` }]) assert.notEqual((await call(store.port, 'DELETE', entryPath(id), { headers })).status, 200);
  assert.deepEqual((await call(store.port, 'GET', entryPath(id))).body, third);
  assert.equal((await list(store, id)).entries.length, 1);
  assert.ok(!existsSync(join(data, '.store', 'geometry-cache', id, 'refused.json')));

  // Derived data: the project's record, saves and change feed know nothing of it.
  const saves = (await call(store.port, 'GET', `/api/store/projects/${id}/saves`)).json().saves;
  assert.equal(saves.length, 2);
  const status = (await call(store.port, 'GET', '/api/store/status')).json();
  assert.deepEqual(status.data.geometryCache, { entries: 1, bytes: third.length, limit: 4096 * 1024 * 1024 });
});

test('the request rules: the address, the record, the encoding, the project', { skip }, async () => {
  const store = await launch({ data: tempDir() });
  const { id } = await create(store, 'Rules');
  const body = bytes(3, 100);
  for (const key of ['0123456789ABCDEF.12', '0123456789abcdef', '0123456789abcdef.0', '0123456789abcde.12', '0123456789abcdef.12.x']) {
    assert.equal((await putEntry(store, id, key, body, { meta: fields() })).status, 400, key);
  }
  assert.equal((await call(store.port, 'PUT', entryPath(id), { headers: { 'Content-Type': 'application/octet-stream' }, body })).status, 400, 'the record is required');
  for (const meta of [fields({ steps: 11 }), fields({ kind: 'other' }), fields({ seal: 'xyz' }), fields({ engine: '' }), fields({ engine: 'x'.repeat(513) }), fields({ engine: 'a\nb' }),
    fields({ cacheFormat: 0 }), fields({ codec: 1.5 }), fields({ size: '5' }), fields({ costMs: -1 }), fields({ costMs: null }), fields({ save: 0 }), fields({ save: null }),
    fields({ sha256: 'ab' }), fields({ sha256: null }), [1, 2]]) {
    assert.equal((await putEntry(store, id, KEY, body, { meta })).status, 400, JSON.stringify(meta));
  }
  assert.equal((await call(store.port, 'PUT', entryPath(id), { headers: { 'X-Foundry-Entry': '%zz' }, body })).status, 400);
  const coded = await putEntry(store, id, KEY, gzipSync(body), { headers: { 'Content-Encoding': 'gzip' } });
  assert.equal(coded.status, 415, 'kept exactly as sent: a Content-Encoding the store would have to undo is refused');
  assert.equal((await putEntry(store, id, KEY, body, { headers: { 'X-Foundry-Store': '0' } })).status, 403);
  assert.equal((await putEntry(store, id, KEY, body, { headers: { Origin: 'http://evil.example.com' } })).status, 403);
  assert.equal((await putEntry(store, 'aaaaaaaaaaaaaaaaaaaa', KEY, body)).status, 404);
  assert.equal((await call(store.port, 'GET', '/api/store/projects/aaaaaaaaaaaaaaaaaaaa/geometry-cache')).status, 404);
  assert.equal((await call(store.port, 'POST', entryPath(id), { body: '{}' })).status, 405);
  // A deleted project's entries can still be listed and read (its saves can), but nothing new is kept for it.
  assert.equal((await putEntry(store, id, KEY, body)).status, 201);
  assert.equal((await call(store.port, 'DELETE', `/api/store/projects/${id}`)).status, 200);
  assert.equal((await list(store, id)).entries.length, 1);
  assert.deepEqual((await call(store.port, 'GET', entryPath(id))).body, body);
  const gone = await putEntry(store, id, keyOf(9), body);
  assert.equal(gone.status, 410);
});

test('bounded: entries per project and bytes in all, least recently used out, also after a restart; too large is refused', { skip }, async () => {
  const data = tempDir();
  let store = await launch({ data, args: ['--geometry-cache-mb', '1'] });
  const one = await create(store, 'One'), two = await create(store, 'Two');
  const size = 200 * 1024;
  for (let n = 1; n <= 4; n++) assert.equal((await putEntry(store, one.id, keyOf(n), bytes(n, size))).status, 201);
  await delay(20);
  // Reading entry 1 makes it the most recently used: the fifth entry of the project pushes out entry 2.
  assert.equal((await call(store.port, 'GET', entryPath(one.id, keyOf(1)))).status, 200);
  assert.equal((await putEntry(store, one.id, keyOf(5), bytes(5, size))).status, 201);
  const kept = async (id) => (await list(store, id)).entries.map((entry) => entry.key).sort();
  assert.deepEqual(await kept(one.id), [1, 3, 4, 5].map((n) => keyOf(n)), `at most ${4} per project, least recently used out`);
  // 1 MB in all: a 300 KB entry of another project pushes out the least recently used of the first (entry 3).
  assert.equal((await putEntry(store, two.id, keyOf(6), bytes(6, 300 * 1024))).status, 201);
  assert.deepEqual(await kept(one.id), [1, 4, 5].map((n) => keyOf(n)));
  const status = (await call(store.port, 'GET', '/api/store/status')).json().data.geometryCache;
  assert.deepEqual(status, { entries: 4, bytes: 3 * size + 300 * 1024, limit: 1024 * 1024 });
  const files = readdirSync(join(data, '.store', 'geometry-cache', one.id)).sort();
  assert.deepEqual(files, [1, 4, 5].map((n) => `${keyOf(n)}.entry`), 'evicted entries are removed from disk');
  const tooLarge = await putEntry(store, two.id, keyOf(7), bytes(7, 1024 * 1024 + 1));
  assert.equal(tooLarge.status, 413);

  // After a restart the order of use is the same (file times): entry 1 was read last of the first project's.
  await delay(20);
  assert.equal((await call(store.port, 'GET', entryPath(one.id, keyOf(4)))).status, 200);
  await store.kill();
  store = await launch({ data, args: ['--geometry-cache-mb', '1'] });
  assert.deepEqual(await kept(one.id), [1, 4, 5].map((n) => keyOf(n)), 'the index is rebuilt from the files');
  assert.equal((await putEntry(store, two.id, keyOf(8), bytes(8, 300 * 1024))).status, 201);
  assert.deepEqual(await kept(one.id), [4, 5].map((n) => keyOf(n)), 'entry 1, used before entry 4 and after none of the rest, went');
  assert.deepEqual((await call(store.port, 'GET', entryPath(one.id, keyOf(4)))).body, bytes(4, size));
});

test('start-up keeps whole entries, removes its own damaged ones and temp files, and leaves anything else alone', { skip }, async () => {
  const data = tempDir();
  let store = await launch({ data });
  const { id } = await create(store, 'Startup');
  for (let n = 1; n <= 3; n++) assert.equal((await putEntry(store, id, keyOf(n), bytes(n, 9000))).status, 201);
  await store.kill();
  const folder = join(data, '.store', 'geometry-cache', id);
  truncateSync(join(folder, `${keyOf(2)}.entry`), 4096 + 100); // cut short
  const third = join(folder, `${keyOf(3)}.entry`);
  writeFileSync(third, readFileSync(third).toString('latin1').replace(`"key": "${keyOf(3)}"`, `"key": "${keyOf(4)}"`), 'latin1'); // another address
  writeFileSync(join(folder, '.~if-0123456789abcdef.tmp'), 'half written');
  writeFileSync(join(folder, 'notes.txt'), 'mine');
  mkdirSync(join(data, '.store', 'geometry-cache', 'not-a-project'), { recursive: true });
  store = await launch({ data });
  assert.deepEqual((await list(store, id)).entries.map((entry) => entry.key), [keyOf(1)]);
  assert.deepEqual(readdirSync(folder).sort(), [`${keyOf(1)}.entry`, 'notes.txt']);
  assert.ok(existsSync(join(data, '.store', 'geometry-cache', 'not-a-project')));
  assert.deepEqual((await call(store.port, 'GET', entryPath(id, keyOf(1)))).body, bytes(1, 9000));
  // A file damaged while the service runs is not served, and leaves the listing: a new upload to its address is kept.
  truncateSync(join(folder, `${keyOf(1)}.entry`), 4096 + 10);
  assert.equal((await call(store.port, 'GET', entryPath(id, keyOf(1)))).status, 404);
  assert.deepEqual((await list(store, id)).entries, []);
  assert.ok(!existsSync(join(folder, `${keyOf(1)}.entry`)));
  assert.equal((await putEntry(store, id, keyOf(1), bytes(1, 9000))).status, 201);
  // Bytes changed on disk with the size unchanged: never served whole (the last chunk is held back until the sha256 matches).
  const path = join(folder, `${keyOf(1)}.entry`), file = readFileSync(path);
  file[4096 + 4500] ^= 0xff;
  writeFileSync(path, file);
  const damaged = await call(store.port, 'GET', entryPath(id, keyOf(1))).catch((error) => ({ error }));
  assert.ok(damaged.error || damaged.body.length < 9000, 'the client sees a transfer that failed, not a whole body');
  assert.deepEqual((await list(store, id)).entries, [], 'and the entry is gone');
  assert.equal((await call(store.port, 'GET', entryPath(id, keyOf(1)))).status, 404);
});

test('bytes that do not match their sha256 are refused; a body shorter than its length keeps nothing; concurrent uploads of one address', { skip }, async () => {
  const data = tempDir();
  const store = await launch({ data });
  const { id } = await create(store, 'Uploads');
  const body = randomBytes(20000);
  const wrong = await putEntry(store, id, KEY, body, { meta: fields({ sha256: sha256(Buffer.from('other bytes')) }) });
  assert.equal(wrong.status, 400);
  assert.equal(wrong.json().damaged, true);
  assert.deepEqual((await list(store, id)).entries, []);

  // A body that ends before its Content-Length: nothing is kept, and nothing is left in the temp folder.
  const meta = enc(JSON.stringify(fields({ sha256: sha256(body) })));
  const answer = await new Promise((resolve) => {
    const socket = connect(store.port, '127.0.0.1', () => {
      socket.write(`PUT ${entryPath(id)} HTTP/1.1\r\nHost: 127.0.0.1\r\nX-Foundry-Store: 1\r\nContent-Type: application/octet-stream\r\n`
        + `X-Foundry-Entry: ${meta}\r\nContent-Length: ${body.length}\r\n\r\n`);
      socket.end(body.subarray(0, 1000));
    });
    let text = '';
    socket.on('data', (chunk) => { text += chunk; });
    socket.on('close', () => resolve(text));
    socket.on('error', () => resolve(text));
  });
  assert.ok(answer === '' || /^HTTP\/1\.[01] 400/.test(answer), answer);
  await delay(100);
  assert.deepEqual((await list(store, id)).entries, []);
  assert.deepEqual(readdirSync(join(data, '.store', 'tmp')), []);

  // The same bytes from several computers at once: one is kept (201), the others are told it is unchanged.
  const same = await Promise.all([1, 2, 3, 4].map(() => putEntry(store, id, KEY, body)));
  assert.deepEqual(same.map((res) => res.status).sort(), [200, 200, 200, 201]);
  // Different bytes for one address at once: exactly one is kept, the others are conflicts, and it is the one served.
  const key = keyOf(77);
  const bodies = [6, 7, 8].map(() => randomBytes(200000));
  const raced = await Promise.all(bodies.map((item) => putEntry(store, id, key, item)));
  assert.deepEqual(raced.map((res) => res.status).sort(), [201, 409, 409]);
  const winner = bodies[raced.findIndex((res) => res.status === 201)];
  assert.deepEqual((await call(store.port, 'GET', entryPath(id, key))).body, winner);
  assert.deepEqual((await list(store, id)).entries.map((entry) => entry.key).sort(), [KEY, key].sort());
  assert.deepEqual(readdirSync(join(data, '.store', 'tmp')), []);
});

test('an upload in progress never delays a save, a listing or a download of the same project', { skip }, async () => {
  const data = tempDir();
  const store = await launch({ data });
  const { id } = await create(store, 'Busy');
  const kept = gzipSync(bytes(5, 4000));
  assert.equal((await putEntry(store, id, keyOf(5), kept)).status, 201);
  // An upload whose body arrives slowly (a slow link): its headers and part of its body, then nothing for a while.
  const body = randomBytes(4 * 1024 * 1024);
  const meta = enc(JSON.stringify(fields({ sha256: sha256(body) })));
  const socket = connect(store.port, '127.0.0.1');
  await new Promise((resolve) => socket.once('connect', resolve));
  socket.write(`PUT ${entryPath(id)} HTTP/1.1\r\nHost: 127.0.0.1\r\nX-Foundry-Store: 1\r\nContent-Type: application/octet-stream\r\n`
    + `X-Foundry-Entry: ${meta}\r\nContent-Length: ${body.length}\r\n\r\n`);
  socket.write(body.subarray(0, 256 * 1024));
  await delay(200);
  try {
    for (let save = 2; save <= 4; save++) {
      const started = Date.now();
      const saved = await call(store.port, 'PUT', `/api/store/projects/${id}`, { headers: { 'X-Foundry-Base-Save': String(save - 1) }, body: project(`Busy ${save}`) });
      assert.equal(saved.status, 201, saved.body.toString());
      assert.equal((await list(store, id)).entries.length, 1);
      assert.deepEqual((await call(store.port, 'GET', entryPath(id, keyOf(5)))).body, kept);
      assert.ok(Date.now() - started < 2000, `save ${save} took ${Date.now() - started} ms while an upload was running`);
    }
  } finally { socket.destroy(); }
  await delay(200);
  assert.equal((await list(store, id)).entries.length, 1, 'the upload that never finished keeps nothing');
  assert.deepEqual(readdirSync(join(data, '.store', 'tmp')), []);
});

test('never mirrored, never in the way of a save: a full disk refuses entries first, and the store can turn them off', { skip }, async () => {
  const data = tempDir(), mirror = tempMirror(), fault = faults();
  const store = await launch({ data, mirror, env: fault.env });
  const { id } = await create(store, 'Mirrored');
  assert.equal((await putEntry(store, id, KEY, bytes(1, 7000))).status, 201);
  const post = await call(store.port, 'POST', '/api/store/mirror/reconcile', { body: '{}' });
  assert.equal(post.status, 202);
  for (const end = Date.now() + 30000; ;) {
    const { mirror: state } = (await call(store.port, 'GET', '/api/store/status')).json();
    if (state.state === 'ok' && state.lastReconcile) break;
    if (Date.now() > end) throw new Error(`the mirror never settled: ${JSON.stringify(state)}`);
    await delay(100);
  }
  const copied = Object.keys(tree(mirror));
  assert.ok(copied.some((path) => path.endsWith('Mirrored.foundry.json')), 'the project was mirrored');
  assert.ok(!copied.some((path) => path.includes('geometry-cache') || path.endsWith('.entry')), `no entry is mirrored: ${copied}`);

  // 600 MB free: a save fits (256 MB reserve), an entry does not (656 MB): it is refused first, and the save still goes through.
  fault.on('free', String(600 * 1024 * 1024));
  assert.equal((await putEntry(store, id, keyOf(2), bytes(2, 7000))).status, 507);
  const saved = await call(store.port, 'PUT', `/api/store/projects/${id}`, { headers: { 'X-Foundry-Base-Save': '1' }, body: project('after') });
  assert.equal(saved.status, 201);
  fault.off('free');
  assert.ok(!readdirSync(join(data, '.store', 'tmp')).length, 'the refused upload left nothing behind');
  assert.ok(statSync(join(data, '.store', 'geometry-cache', id)).isDirectory());

  const off = await launch({ data: tempDir(), args: ['--geometry-cache-mb', '0'] });
  const other = await create(off, 'Off');
  assert.deepEqual(await list(off, other.id), { id: other.id, entries: [], off: true });
  const refused = await putEntry(off, other.id, KEY, bytes(1, 10));
  assert.equal(refused.status, 507);
  assert.equal(refused.json().off, true);
});
