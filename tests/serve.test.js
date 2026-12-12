// deploy/serve.py, the installed release's static server: conditional requests, caching policy,
// gzip, fixed headers and the start-up integrity check, against a tiny release it builds here;
// and its forwarding of /api/store/ to a real deploy/store.py (or a 404 / 502 without one).
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, request } from 'node:http';
import { createServer as createTcpServer } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { gunzipSync, gzipSync } from 'node:zlib';
import { call, project, removeTempDirs, sendUntilAnswered, startStore, tempDir } from './store-helpers.js';

const serve = fileURLToPath(new URL('../deploy/serve.py', import.meta.url));
const skip = spawnSync('python3', ['--version']).status !== 0 && 'python3 not available';
const sha256 = (data) => createHash('sha256').update(data).digest('hex');

const files = {
  'index.html': `<!doctype html><title>t</title>${'<p>repeated text</p>'.repeat(200)}`,
  'assets/index-B-x2_aQ9.js': `export const a = ${JSON.stringify('x'.repeat(5000))};`,
  'cad/replicad_multi-0123456789ab.wasm': Buffer.concat([Buffer.from([0, 0x61, 0x73, 0x6d, 1, 0, 0, 0]), Buffer.alloc(20000, 7)]),
  'assets/notes.txt': 'unhashed file under assets/ '.repeat(50),
  'icon.png': Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]),
  // A sketch-text font as Vite emits it (sketch-text-font-loader.js fetches it on demand): a TrueType header, then stand-in tables.
  'assets/Cantarell-Regular-BJ9z7FfV.ttf': Buffer.concat([Buffer.from([0, 1, 0, 0, 0, 12]), Buffer.alloc(8000, 3)]),
  // An optional pre-compressed variant; the server only selects it, so any bytes do.
  'assets/index-B-x2_aQ9.js.br': Buffer.from('stand-in brotli bytes'),
};

function makeRelease(overrides = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'serve-test-'));
  const assets = {};
  for (const [name, data] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, 'www', name)), { recursive: true });
    writeFileSync(join(dir, 'www', name), data);
    assets[name] = overrides[name] ?? sha256(Buffer.from(data));
  }
  writeFileSync(join(dir, 'manifest.json'), JSON.stringify({ release: 'test-release', assets }));
  return dir;
}

function start(dir, args = []) {
  const child = spawn('python3', ['-I', serve, dir, '--port', '0', ...args], { stdio: ['ignore', 'pipe', 'pipe'] });
  return new Promise((resolve, reject) => {
    let out = '';
    let err = '';
    child.stdout.on('data', (chunk) => {
      out += chunk;
      const port = out.match(/127\.0\.0\.1:(\d+)\//)?.[1];
      if (port) resolve({ child, port: Number(port) });
    });
    child.stderr.on('data', (chunk) => { err += chunk; });
    child.on('exit', (code) => reject(Object.assign(new Error(`serve.py exited ${code}: ${err}`), { code, err })));
  });
}

let release;
let server;
const get = (path, headers = {}, method = 'GET') => new Promise((resolve, reject) => {
  const req = request({ host: '127.0.0.1', port: server.port, path, method, headers }, (res) => {
    const chunks = [];
    res.on('data', (chunk) => chunks.push(chunk));
    res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }));
  });
  req.on('error', reject);
  req.end();
});

function assertFixedHeaders(res) {
  assert.equal(res.headers['cross-origin-opener-policy'], 'same-origin');
  assert.equal(res.headers['cross-origin-embedder-policy'], 'require-corp');
  assert.equal(res.headers['x-content-type-options'], 'nosniff');
  assert.equal(res.headers['x-idea-foundry-release'], 'test-release');
}

before(async () => {
  if (skip) return;
  release = makeRelease();
  server = await start(release);
});
const extra = [];
after(() => {
  server?.child.kill();
  for (const child of extra) child.kill('SIGKILL');
  if (release) rmSync(release, { recursive: true, force: true });
  removeTempDirs();
});

test('identity and gzip responses carry the right bodies and headers', { skip }, async () => {
  const wasm = files['cad/replicad_multi-0123456789ab.wasm'];
  const plain = await get('/cad/replicad_multi-0123456789ab.wasm');
  assert.equal(plain.status, 200);
  assertFixedHeaders(plain);
  assert.equal(plain.headers['content-type'], 'application/wasm');
  assert.equal(plain.headers['content-encoding'], undefined);
  assert.equal(plain.headers.vary, 'Accept-Encoding');
  assert.equal(plain.headers.etag, `"${sha256(wasm)}"`);
  assert.equal(Number(plain.headers['content-length']), wasm.length);
  assert.deepEqual(plain.body, wasm);

  const zipped = await get('/cad/replicad_multi-0123456789ab.wasm', { 'Accept-Encoding': 'gzip, deflate, br;q=0' });
  assert.equal(zipped.status, 200);
  assertFixedHeaders(zipped);
  assert.equal(zipped.headers['content-type'], 'application/wasm');
  assert.equal(zipped.headers['content-encoding'], 'gzip');
  assert.equal(zipped.headers.vary, 'Accept-Encoding');
  assert.notEqual(zipped.headers.etag, plain.headers.etag);
  assert.equal(Number(zipped.headers['content-length']), zipped.body.length);
  assert.ok(zipped.body.length < wasm.length / 10);
  assert.deepEqual(gunzipSync(zipped.body), wasm);

  const refused = await get('/cad/replicad_multi-0123456789ab.wasm', { 'Accept-Encoding': 'gzip;q=0, identity' });
  assert.equal(refused.headers['content-encoding'], undefined);
  const star = await get('/index.html', { 'Accept-Encoding': '*' });
  assert.equal(star.headers['content-encoding'], 'gzip');
  assert.equal(gunzipSync(star.body).toString(), files['index.html']);

  const br = await get('/assets/index-B-x2_aQ9.js', { 'Accept-Encoding': 'gzip, br' });
  assert.equal(br.headers['content-encoding'], 'br');
  assert.deepEqual(br.body, files['assets/index-B-x2_aQ9.js.br']);
  assert.equal(br.headers.etag, `"${sha256(Buffer.from(files['assets/index-B-x2_aQ9.js']))}-br"`);
  assert.equal((await get('/index.html', { 'Accept-Encoding': 'br' })).headers['content-encoding'], undefined);

  const png = await get('/icon.png', { 'Accept-Encoding': 'gzip' });
  assert.equal(png.headers['content-encoding'], undefined);
  assert.equal(png.headers.vary, undefined);
  assert.equal(png.headers['content-type'], 'image/png');
  assert.equal((await get('/assets/index-B-x2_aQ9.js')).headers['content-type'], 'text/javascript');
});

test('a bundled font is served as font/ttf, immutable, and gzipped when asked for', { skip }, async () => {
  const font = files['assets/Cantarell-Regular-BJ9z7FfV.ttf'];
  const plain = await get('/assets/Cantarell-Regular-BJ9z7FfV.ttf');
  assert.equal(plain.status, 200);
  assertFixedHeaders(plain);
  assert.equal(plain.headers['content-type'], 'font/ttf');
  assert.equal(plain.headers['cache-control'], 'public, max-age=31536000, immutable');
  assert.deepEqual(plain.body, font);
  const zipped = await get('/assets/Cantarell-Regular-BJ9z7FfV.ttf', { 'Accept-Encoding': 'gzip' });
  assert.equal(zipped.headers['content-encoding'], 'gzip');
  assert.equal(zipped.headers['content-type'], 'font/ttf');
  assert.deepEqual(gunzipSync(zipped.body), font);
});

test('If-None-Match answers 304 per representation and 200 on a mismatch', { skip }, async () => {
  for (const encoding of [undefined, 'gzip']) {
    const headers = encoding ? { 'Accept-Encoding': encoding } : {};
    const first = await get('/assets/index-B-x2_aQ9.js', headers);
    const { etag } = first.headers;
    for (const inm of [etag, `W/${etag}`, `"other", ${etag}`, '*']) {
      const again = await get('/assets/index-B-x2_aQ9.js', { ...headers, 'If-None-Match': inm });
      assert.equal(again.status, 304, inm);
      assert.equal(again.body.length, 0);
      assert.equal(again.headers.etag, etag);
      assert.equal(again.headers['cache-control'], 'public, max-age=31536000, immutable');
      assert.equal(again.headers.vary, 'Accept-Encoding');
      assertFixedHeaders(again);
    }
    const stale = await get('/assets/index-B-x2_aQ9.js', { ...headers, 'If-None-Match': '"stale"' });
    assert.equal(stale.status, 200);
    assert.deepEqual(encoding ? gunzipSync(stale.body) : stale.body, Buffer.from(files['assets/index-B-x2_aQ9.js']));
  }
  // The other variant's tag does not validate this one.
  const plain = await get('/index.html');
  const zipped = await get('/index.html', { 'Accept-Encoding': 'gzip', 'If-None-Match': plain.headers.etag });
  assert.equal(zipped.status, 200);
  const revalidated = await get('/', { 'If-None-Match': plain.headers.etag });
  assert.equal(revalidated.status, 304);
  assert.equal(revalidated.headers['cache-control'], 'no-cache');
});

test('content-hashed files are immutable; index.html and unhashed files are revalidated', { skip }, async () => {
  const immutable = 'public, max-age=31536000, immutable';
  assert.equal((await get('/assets/index-B-x2_aQ9.js')).headers['cache-control'], immutable);
  assert.equal((await get('/cad/replicad_multi-0123456789ab.wasm')).headers['cache-control'], immutable);
  assert.equal((await get('/assets/notes.txt')).headers['cache-control'], 'no-cache');
  assert.equal((await get('/index.html')).headers['cache-control'], 'no-cache');
  assert.equal((await get('/?v=1')).headers['cache-control'], 'no-cache');
  assert.equal((await get('/icon.png')).headers['cache-control'], 'no-cache');
});

test('HEAD, 404 and 405 keep the fixed headers', { skip }, async () => {
  const head = await get('/index.html', { 'Accept-Encoding': 'gzip' }, 'HEAD');
  const full = await get('/index.html', { 'Accept-Encoding': 'gzip' });
  assert.equal(head.status, 200);
  assert.equal(head.body.length, 0);
  assert.equal(head.headers['content-length'], full.headers['content-length']);
  assert.equal(head.headers.etag, full.headers.etag);
  assertFixedHeaders(head);

  const missing = await get('/missing.js');
  assert.equal(missing.status, 404);
  assertFixedHeaders(missing);
  const listing = await get('/assets/');
  assert.equal(listing.status, 404);

  const post = await get('/index.html', {}, 'POST');
  assert.equal(post.status, 405);
  assertFixedHeaders(post);
});

test('a file that does not match the manifest stops the server from starting', { skip }, async () => {
  const dir = makeRelease({ 'assets/notes.txt': sha256(Buffer.from('something else')) });
  try {
    const failure = await start(dir).then(({ child }) => { child.kill(); return null; }, (error) => error);
    assert.ok(failure, 'serve.py must not start');
    assert.notEqual(failure.code, 0);
    assert.match(failure.err, /Asset checksum mismatch: assets\/notes\.txt/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

// A port nothing listens on: bound, read and closed again.
async function freePort() {
  const probe = createServer();
  await new Promise((resolve) => probe.listen(0, '127.0.0.1', resolve));
  const { port } = probe.address();
  await new Promise((resolve) => probe.close(resolve));
  return port;
}

async function startWithStore(target, args = []) {
  const started = await start(release, ['--store', target, ...args]);
  extra.push(started.child);
  return started;
}

test('without --store, GET /api/store/status answers 200 {"store": false}, everything else there 404; other paths are unchanged', { skip }, async () => {
  // The app asks for status on every start: a plain 200, so no browser logs an error for it.
  const asked = await get('/api/store/status');
  assert.equal(asked.status, 200);
  assert.deepEqual(JSON.parse(asked.body), { store: false });
  assert.equal(asked.headers['content-type'], 'application/json');
  assert.equal(asked.headers['cache-control'], 'no-store');
  assertFixedHeaders(asked);
  for (const method of ['POST', 'PUT', 'DELETE', 'PATCH', 'OPTIONS']) {
    const res = await get('/api/store/status', {}, method);
    assert.equal(res.status, 404, method);
    assert.deepEqual(JSON.parse(res.body), { store: false });
    assert.equal(res.headers['content-type'], 'application/json');
    assertFixedHeaders(res);
  }
  for (const path of ['/api/store/projects', '/api/store/status/x', '/api/store/statuses', '/api/store/']) {
    const res = await get(path);
    assert.equal(res.status, 404, path);
    assert.deepEqual(JSON.parse(res.body), { store: false });
  }
  const head = await get('/api/store/projects', {}, 'HEAD');
  assert.equal(head.status, 404);
  assert.equal(head.body.length, 0);
  assert.equal((await get('/api/storefront', {}, 'POST')).status, 405);
  assert.equal((await get('/index.html', {}, 'PUT')).status, 405);
  assert.equal((await get('/index.html', {}, 'OPTIONS')).status, 501);
  assert.equal((await get('/api/store')).status, 404);
});

test('with --store, store requests stream through both ways with their headers; static files are unchanged', { skip }, async () => {
  const data = tempDir();
  const store = await startStore({ data });
  extra.push(store.child);
  const proxy = await startWithStore(`http://127.0.0.1:${store.port}`);
  const here = `127.0.0.1:${proxy.port}`;
  const fixed = (res) => {
    assert.equal(res.headers['cross-origin-opener-policy'], 'same-origin');
    assert.equal(res.headers['cross-origin-embedder-policy'], 'require-corp');
    assert.equal(res.headers['x-content-type-options'], 'nosniff');
    assert.equal(res.headers['x-idea-foundry-release'], 'test-release');
  };

  // A large body, sent the way the app sends it (same origin) and stored byte for byte.
  const body = project('through the proxy', 40 * 1024 * 1024);
  const created = await call(proxy.port, 'POST', '/api/store/projects', {
    headers: { 'X-Foundry-Name': encodeURIComponent('Über Teil'), Origin: `http://${here}`, 'Sec-Fetch-Site': 'same-origin' }, body,
  });
  assert.equal(created.status, 201, created.body.toString());
  fixed(created);
  assert.equal(created.headers['cache-control'], 'no-store');
  const { id, folder } = created.json();
  assert.equal(folder, 'Über Teil');
  assert.equal(sha256(readFileSync(join(data, 'Projects', folder, `${folder}.foundry.json`))), sha256(body));

  const plain = await call(proxy.port, 'GET', `/api/store/projects/${id}`);
  assert.equal(plain.status, 200);
  fixed(plain);
  assert.equal(Number(plain.headers['content-length']), body.length);
  assert.equal(sha256(plain.body), sha256(body));
  assert.equal(plain.headers['x-foundry-save'], '1');
  assert.equal(plain.headers['x-foundry-name'], encodeURIComponent('Über Teil'));
  assert.equal(plain.headers.etag, `"${id}-1"`);
  const zipped = await call(proxy.port, 'GET', `/api/store/projects/${id}`, { headers: { 'Accept-Encoding': 'gzip' } });
  assert.equal(zipped.headers['content-encoding'], 'gzip');
  assert.equal(zipped.headers.vary, 'Accept-Encoding');
  assert.equal(sha256(gunzipSync(zipped.body)), sha256(body));
  const notModified = await call(proxy.port, 'GET', `/api/store/projects/${id}`, { headers: { 'If-None-Match': plain.headers.etag } });
  assert.equal(notModified.status, 304);
  fixed(notModified);
  const head = await call(proxy.port, 'HEAD', `/api/store/projects/${id}`);
  assert.equal(head.status, 200);
  assert.equal(head.body.length, 0);

  // gzip uploads, conflicts and the request rules pass through unchanged.
  const second = await call(proxy.port, 'PUT', `/api/store/projects/${id}`, {
    headers: { 'X-Foundry-Base-Save': '1', 'Content-Encoding': 'gzip' }, body: gzipSync(project('second')),
  });
  assert.equal(second.status, 201);
  const conflict = await call(proxy.port, 'PUT', `/api/store/projects/${id}`, { headers: { 'X-Foundry-Base-Save': '1' }, body: project('third') });
  assert.equal(conflict.status, 409);
  assert.equal(conflict.json().latest.save, 2);
  fixed(conflict);
  const foreign = await call(proxy.port, 'PUT', `/api/store/projects/${id}`, {
    headers: { 'X-Foundry-Base-Save': '2', Origin: 'http://evil.example' }, body: project('evil'),
  });
  assert.equal(foreign.status, 403);
  const rebound = await call(proxy.port, 'GET', '/api/store/projects', { headers: { Host: `evil.example:${proxy.port}` } });
  assert.equal(rebound.status, 403, 'the Host serve.py received is what the store checks');
  const spoofed = await call(proxy.port, 'GET', '/api/store/projects', { headers: { Host: `evil.example:${proxy.port}`, 'X-Forwarded-Host': here } });
  assert.equal(spoofed.status, 403, 'a client cannot supply its own X-Forwarded-Host');
  const preflight = await call(proxy.port, 'OPTIONS', '/api/store/projects', { headers: { Origin: 'http://evil.example' } });
  assert.equal(preflight.status, 403);
  assert.ok(!Object.keys(preflight.headers).some((name) => name.startsWith('access-control-')));
  const missing = await call(proxy.port, 'GET', '/api/store/nothing');
  assert.equal(missing.status, 404);
  fixed(missing);
  // An early answer while the client is still sending reaches it every time, through serve.py and directly.
  for (const port of [proxy.port, store.port]) {
    for (let round = 0; round < 3; round += 1) {
      const tooBig = await sendUntilAnswered(port, `/api/store/projects/${id}/exports/a.stl`);
      assert.equal(tooBig.status, 413, `round ${round}`);
      assert.match(tooBig.json().error, /larger than 400 MB/);
      const refused = await sendUntilAnswered(port, `/api/store/projects/${id}`, { headers: { 'X-Foundry-Store': '0' }, length: 200 * 1024 * 1024 });
      assert.equal(refused.status, 403, `round ${round}`);
    }
  }
  assert.equal((await call(proxy.port, 'GET', `/api/store/projects/${id}`)).status, 200, 'both still answer afterwards');

  const page = await call(proxy.port, 'GET', '/index.html');
  assert.equal(page.status, 200);
  assert.equal((await call(proxy.port, 'POST', '/index.html', { body: 'x' })).status, 405);
});

test('a store that is down or hangs gets a prompt 502; a non-loopback --store is refused', { skip }, async () => {
  const down = await startWithStore(`http://127.0.0.1:${await freePort()}`);
  let started = Date.now();
  const refused = await call(down.port, 'GET', '/api/store/status');
  assert.equal(refused.status, 502);
  assert.equal(JSON.parse(refused.body).store, true);
  assert.ok(Date.now() - started < 10000, 'a refused connection answers at once, not after --store-timeout (60 s)');
  assertFixedHeaders(refused);
  assert.equal((await call(down.port, 'PUT', '/api/store/projects/aaaaaaaaaaaaaaaaaaaa', { body: project('x') })).status, 502);

  const sockets = [];
  const silent = createTcpServer((socket) => { sockets.push(socket); });
  await new Promise((resolve) => silent.listen(0, '127.0.0.1', resolve));
  try {
    const hung = await startWithStore(`http://localhost:${silent.address().port}/`, ['--store-timeout', '1']);
    started = Date.now();
    const timedOut = await call(hung.port, 'GET', '/api/store/status');
    assert.equal(timedOut.status, 502);
    assert.ok(Date.now() - started < 20000, `502 after ${Date.now() - started} ms`); // --store-timeout 1, not the default 60 s.
  } finally {
    for (const socket of sockets) socket.destroy();
    silent.close();
  }

  for (const target of ['http://example.com:80', 'http://10.0.0.1:5498', 'https://127.0.0.1:5498', 'http://127.0.0.1',
    'http://127.0.0.1:0', 'http://127.0.0.1:5498/api', 'http://user@127.0.0.1:5498', '127.0.0.1:5498']) {
    const failure = await start(release, ['--store', target]).then(({ child }) => { child.kill(); return null; }, (error) => error);
    assert.ok(failure, `${target} must be refused`);
    assert.notEqual(failure.code, 0);
    assert.match(failure.err, /--store must be/);
  }
});
