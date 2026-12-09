// deploy/store.py for linked parts: a part's built solids kept per save (GET/PUT projects/<id>/saves/<n>/geometry, derived data
// that may be absent), and the store projects a save links to (X-Foundry-Uses) with what uses a project (used-in, usedInCount).
// Every test uses its own temp folders; nothing outside them is touched.
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, readdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { gunzipSync, gzipSync } from 'node:zlib';
import { call, faults, noPython, project, removeTempDirs, sha256, startStore, tempDir, tempMirror, tree } from './store-helpers.js';

const skip = noPython;
const running = [];
after(async () => {
  await Promise.all(running.splice(0).map((store) => store.kill()));
  removeTempDirs();
});
async function launch(options) {
  const store = await startStore(options);
  running.push(store);
  return store;
}
const enc = encodeURIComponent;
const usesHeader = (uses) => ({ 'X-Foundry-Uses': enc(JSON.stringify(uses)) });
async function create(store, name, headers = {}) {
  const res = await call(store.port, 'POST', '/api/store/projects', { headers: { 'X-Foundry-Name': enc(name), ...headers }, body: project(name) });
  assert.equal(res.status, 201, res.body.toString());
  return res.json();
}
const save = (store, id, base, label, headers = {}) => call(store.port, 'PUT', `/api/store/projects/${id}`, { headers: { 'X-Foundry-Base-Save': String(base), ...headers }, body: project(label) });
const getJson = async (store, path) => {
  const res = await call(store.port, 'GET', path);
  assert.equal(res.status, 200, `${path}: ${res.body}`);
  return res.json();
};
// A geometry document as the app writes it (format version 2): format, then project with its id and save first.
const geometry = (id, save, label, pad = 0) => Buffer.from(`{"format":"idea-foundry-part-geometry","project":{"id":"${id}","save":${save},"name":"P"},"version":2,"label":${JSON.stringify(label)},"pad":"${'x'.repeat(pad)}"}`);
const geometryV1 = (label) => Buffer.from(`{"format":"idea-foundry-part-geometry","version":1,"label":${JSON.stringify(label)}}`);
const geometryPath = (id, n) => `/api/store/projects/${id}/saves/${n}/geometry`;
const putGeometry = (store, id, n, body, headers = {}) => call(store.port, 'PUT', geometryPath(id, n), { headers: { 'Content-Type': 'application/json', ...headers }, body });

test('geometry per save: absent, kept, read back (plain and gzip), idempotent, overwritten, listed; never a save', { skip }, async () => {
  const data = tempDir();
  const store = await launch({ data });
  const part = await create(store, 'Bracket');
  assert.equal((await save(store, part.id, 1, 'two')).status, 201);
  const missing = await call(store.port, 'GET', geometryPath(part.id, 1));
  assert.equal(missing.status, 404);
  assert.equal(missing.json().geometry, false, 'the store says there is no geometry, not that the project is gone');
  assert.equal((await call(store.port, 'HEAD', geometryPath(part.id, 1))).status, 404);
  assert.deepEqual((await getJson(store, `/api/store/projects/${part.id}/saves`)).saves.map((entry) => entry.geometry), [false, false]);

  const body = geometry(part.id, 1, 'save 1');
  const made = await putGeometry(store, part.id, 1, body);
  assert.equal(made.status, 201, made.body.toString());
  assert.deepEqual(made.json(), { id: part.id, save: 1, bytes: body.length, sha256: sha256(body) });
  const again = await putGeometry(store, part.id, 1, body);
  assert.equal(again.status, 200);
  assert.equal(again.json().unchanged, true, 'the same body again changes nothing');
  const read = await call(store.port, 'GET', geometryPath(part.id, 1));
  assert.equal(read.status, 200);
  assert.deepEqual(read.body, body);
  assert.equal(read.headers['x-foundry-save'], '1');
  assert.equal(read.headers['x-foundry-name'], 'Bracket');
  assert.equal(read.headers['cache-control'], 'no-store');
  assert.equal((await call(store.port, 'HEAD', geometryPath(part.id, 1))).status, 200, 'HEAD says it exists');
  const packed = await call(store.port, 'GET', geometryPath(part.id, 1), { headers: { 'Accept-Encoding': 'gzip' } });
  assert.equal(packed.headers['content-encoding'], 'gzip');
  assert.deepEqual(gunzipSync(packed.body), body);
  const unchanged = await call(store.port, 'GET', geometryPath(part.id, 1), { headers: { 'If-None-Match': read.headers.etag } });
  assert.equal(unchanged.status, 304);

  // The first geometry kept for a save wins: different bytes are refused (409, conflict) and change nothing...
  const other = geometry(part.id, 1, 'save 1, built again', 100);
  const refused = await putGeometry(store, part.id, 1, gzipSync(other), { 'Content-Encoding': 'gzip' });
  assert.equal(refused.status, 409);
  assert.equal(refused.json().conflict, true);
  assert.deepEqual((await call(store.port, 'GET', geometryPath(part.id, 1))).body, body, 'an attempted overwrite changes nothing');
  assert.equal((await putGeometry(store, part.id, 1, other, { 'X-Foundry-Replace-Geometry': 'yes' })).status, 400);
  // ... unless the app says it proved the kept copy bad.
  const replaced = await putGeometry(store, part.id, 1, gzipSync(other), { 'Content-Encoding': 'gzip', 'X-Foundry-Replace-Geometry': '1' });
  assert.equal(replaced.status, 200);
  assert.equal(replaced.json().unchanged, undefined);
  assert.deepEqual((await call(store.port, 'GET', geometryPath(part.id, 1))).body, other);
  assert.deepEqual((await getJson(store, `/api/store/projects/${part.id}/saves`)).saves.map((entry) => entry.geometry), [true, false]);

  // Hidden in the project's .store/ folder, not a save: the record and the save files are as they were.
  const folder = join(data, 'Projects', 'Bracket');
  assert.deepEqual(readdirSync(join(folder, '.store', 'geometry')), ['save-1.json']);
  assert.deepEqual(readFileSync(join(folder, '.store', 'geometry', 'save-1.json')), other);
  const record = JSON.parse(readFileSync(join(folder, '.store', 'project.json'), 'utf8'));
  assert.equal(JSON.stringify(record).includes('geometry'), false, 'the record does not know about it');
  assert.equal(readdirSync(join(folder, 'Earlier Saves')).length, 2);
  assert.equal((await getJson(store, '/api/store/projects')).projects[0].save, 2, 'no new save');
  assert.equal(readdirSync(join(data, '.store', 'tmp')).length, 0, 'no temp file left');

  // Survives a restart, a rename, a delete (still readable) and a restore; a deleted project's geometry cannot be written.
  await store.kill();
  const back = await launch({ data });
  assert.deepEqual((await call(back.port, 'GET', geometryPath(part.id, 1))).body, other);
  assert.equal((await call(back.port, 'POST', `/api/store/projects/${part.id}/rename`, { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'Bracket B' }) })).status, 200);
  assert.deepEqual((await call(back.port, 'GET', geometryPath(part.id, 1))).body, other);
  assert.equal((await call(back.port, 'DELETE', `/api/store/projects/${part.id}`)).status, 200);
  const deleted = await call(back.port, 'GET', geometryPath(part.id, 1));
  assert.equal(deleted.status, 200);
  assert.equal(deleted.headers['x-foundry-deleted'], '1');
  assert.equal((await putGeometry(back, part.id, 2, geometry(part.id, 2, 'late'))).status, 410);
  assert.equal((await call(back.port, 'POST', `/api/store/deleted/${part.id}/restore`)).status, 200);
  assert.equal((await putGeometry(back, part.id, 2, geometry(part.id, 2, 'save 2'))).status, 201);
});

test('geometry: a missing save, a body that is not geometry, the size cap, Content-Length and the request gate', { skip }, async () => {
  const data = tempDir();
  const store = await launch({ data });
  const part = await create(store, 'Plate');
  const before = tree(data);
  assert.equal((await putGeometry(store, part.id, 2, geometry(part.id, 2, 'no save 2'))).status, 404, 'save 2 does not exist');
  assert.equal((await call(store.port, 'GET', geometryPath(part.id, 2))).status, 404);
  assert.equal((await putGeometry(store, 'z'.repeat(20), 1, geometry('z'.repeat(20), 1, 'nobody'))).status, 404);
  // The document must say it is of its address: its project and save first, equal to the address's; an older format is refused.
  assert.equal((await putGeometry(store, part.id, 1, geometry('y'.repeat(20), 1, 'another project'))).status, 400);
  assert.equal((await putGeometry(store, part.id, 1, geometry(part.id, 2, 'another save'))).status, 400);
  assert.equal((await putGeometry(store, part.id, 1, geometryV1('format version 1'))).status, 400);
  assert.equal((await putGeometry(store, part.id, 1, Buffer.from(`{"format":"idea-foundry-part-geometry","version":2,"project":{"id":"${part.id}","save":1}}`))).status, 400, 'project must come right after format');
  assert.equal((await putGeometry(store, part.id, 1, project('a project is not geometry'))).status, 400);
  assert.equal((await putGeometry(store, part.id, 1, Buffer.from('{"format":"idea-foundry-part-geometry"'))).status, 400, 'must end with }');
  assert.equal((await putGeometry(store, part.id, 1, Buffer.from('[1]'))).status, 400);
  // The cap applies to the decompressed size: a small gzip body that inflates past 64 MB is refused.
  const huge = gzipSync(Buffer.concat([Buffer.from(`{"format":"idea-foundry-part-geometry","project":{"id":"${part.id}","save":1},"pad":"`), Buffer.alloc(65 * 1024 * 1024, 0x61), Buffer.from('"}')]));
  assert.equal((await putGeometry(store, part.id, 1, huge, { 'Content-Encoding': 'gzip' })).status, 413);
  assert.equal((await putGeometry(store, part.id, 1, geometry(part.id, 1, 'x'), { 'Content-Length': String(65 * 1024 * 1024) })).status, 413);
  assert.equal((await putGeometry(store, part.id, 1, geometry(part.id, 1, 'x'), { 'Content-Encoding': 'br' })).status, 415);
  // The request rules: the store header, the origin, the site, the host.
  const body = geometry(part.id, 1, 'gate');
  assert.equal((await call(store.port, 'PUT', geometryPath(part.id, 1), { body, store: false })).status, 403);
  assert.equal((await putGeometry(store, part.id, 1, body, { Origin: 'http://evil.example' })).status, 403);
  assert.equal((await putGeometry(store, part.id, 1, body, { 'Sec-Fetch-Site': 'cross-site' })).status, 403);
  assert.equal((await putGeometry(store, part.id, 1, body, { Host: `evil.example:${store.port}` })).status, 403);
  assert.equal((await call(store.port, 'GET', geometryPath(part.id, 1), { headers: { Origin: 'http://evil.example' } })).status, 403);
  assert.equal((await call(store.port, 'GET', `/api/store/projects/${part.id}/used-in`, { headers: { 'Sec-Fetch-Site': 'cross-site' } })).status, 403);
  assert.equal((await call(store.port, 'OPTIONS', geometryPath(part.id, 1), { headers: { Origin: 'http://evil.example' } })).status, 403);
  for (const bad of ['0', '01', '-1', 'x', '1e3']) assert.equal((await putGeometry(store, part.id, bad, body)).status, 400, bad);
  for (const bad of ['..', 'ABCDEFGHIJKLMNOPQRST', '%2e%2e']) assert.ok([400, 404].includes((await putGeometry(store, bad, 1, body)).status), bad);
  assert.equal((await call(store.port, 'DELETE', geometryPath(part.id, 1))).status, 405);
  assert.deepEqual(Object.keys(tree(data)).sort(), Object.keys(before).sort(), 'nothing was written');
  assert.equal((await call(store.port, 'GET', geometryPath(part.id, 1))).status, 404, 'nothing was kept');
  assert.equal(readdirSync(join(data, '.store', 'tmp')).length, 0, 'no temp file left');
});

test('uses: recorded with a save, listed with the latest save, used-in from every latest save, counted before a delete', { skip }, async () => {
  const data = tempDir();
  const store = await launch({ data });
  const bracket = await create(store, 'Bracket');
  const bolt = await create(store, 'Bolt');
  // A host made with links (POST), another one that links to Bracket only from its second save.
  const frame = await create(store, 'Frame', usesHeader([{ id: bracket.id, save: 1 }, { id: bolt.id, save: 1 }]));
  const stand = await create(store, 'Stand');
  assert.equal((await save(store, stand.id, 1, 'stand 2', usesHeader([{ id: bracket.id, save: 1 }]))).status, 201);
  const list = async () => Object.fromEntries((await getJson(store, '/api/store/projects')).projects.map((item) => [item.name, item]));
  let projects = await list();
  assert.deepEqual(projects.Frame.uses, [{ id: bracket.id, save: 1 }, { id: bolt.id, save: 1 }]);
  assert.deepEqual(projects.Bracket.uses, []);
  assert.equal(projects.Bracket.usedInCount, 2);
  assert.equal(projects.Bolt.usedInCount, 1);
  assert.equal(projects.Frame.usedInCount, 0);
  const usedIn = async (id) => (await getJson(store, `/api/store/projects/${id}/used-in`)).usedIn;
  assert.deepEqual(await usedIn(bracket.id), [{ id: frame.id, name: 'Frame', save: 1, pinned: 1 }, { id: stand.id, name: 'Stand', save: 2, pinned: 1 }]);
  const saves = (await getJson(store, `/api/store/projects/${stand.id}/saves`)).saves;
  assert.equal(saves[0].uses, undefined);
  assert.deepEqual(saves[1].uses, [{ id: bracket.id, save: 1 }]);

  // Only the latest save counts: Stand's next save links to nothing, Frame's moves to Bracket save 2.
  assert.equal((await save(store, bracket.id, 1, 'bracket 2')).status, 201);
  assert.equal((await save(store, stand.id, 2, 'stand 3')).status, 201);
  assert.equal((await save(store, frame.id, 1, 'frame 2', usesHeader([{ id: bracket.id, save: 2 }]))).status, 201);
  assert.deepEqual(await usedIn(bracket.id), [{ id: frame.id, name: 'Frame', save: 2, pinned: 2 }]);
  assert.deepEqual(await usedIn(bolt.id), []);
  // An unchanged body (200) keeps the latest save's uses.
  assert.equal((await save(store, frame.id, 2, 'frame 2', usesHeader([]))).json().unchanged, true);
  assert.deepEqual((await list()).Frame.uses, [{ id: bracket.id, save: 2 }]);
  // Duplicate keeps the uses of the save it copies.
  const copy = (await call(store.port, 'POST', `/api/store/projects/${frame.id}/duplicate`, { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'Frame copy' }) })).json();
  assert.equal((await list())['Frame copy'].uses.length, 1);
  assert.equal((await list()).Bracket.usedInCount, 2);

  // Deleting a used project is allowed; the answer carries the count, so the app can warn first. A deleted host stops counting.
  const removed = await call(store.port, 'DELETE', `/api/store/projects/${bracket.id}`);
  assert.equal(removed.status, 200);
  assert.equal(removed.json().usedInCount, 2);
  assert.equal((await getJson(store, '/api/store/deleted')).projects[0].usedInCount, 2);
  assert.equal((await call(store.port, 'DELETE', `/api/store/projects/${copy.id}`)).json().usedInCount, 0);
  assert.deepEqual((await usedIn(bracket.id)).map((row) => row.name), ['Frame'], 'used-in of a deleted project still answers');
  // Kept across a restart: the record holds them.
  await store.kill();
  const back = await launch({ data });
  const again = (await getJson(back, `/api/store/projects/${frame.id}/used-in`));
  assert.deepEqual(again.usedIn, []);
  assert.deepEqual((await getJson(back, `/api/store/projects/${bracket.id}/used-in`)).usedIn.map((row) => row.pinned), [2]);
});

test('uses: the header is bounded and strict; a bad one is refused before anything is written', { skip }, async () => {
  const data = tempDir();
  const store = await launch({ data });
  const host = await create(store, 'Host');
  const id = 'a'.repeat(20);
  const bad = [
    'not json', enc('{}'), enc('[{"id":"x","save":1}]'), enc(`[{"id":"${id}","save":0}]`), enc(`[{"id":"${id}","save":"1"}]`),
    enc(`[{"id":"${id}","save":1,"extra":true}]`), enc(`[{"id":"${id.toUpperCase()}","save":1}]`), enc(`[{"id":"${id}\\n","save":1}]`),
    enc(`[{"id":"${id}","save":true}]`), enc(JSON.stringify(Array.from({ length: 501 }, (_, i) => ({ id, save: i + 1 })))), '%E0%A4%A',
  ];
  const before = tree(data);
  for (const value of bad) {
    assert.equal((await save(store, host.id, 1, 'host 2', { 'X-Foundry-Uses': value })).status, 400, value.slice(0, 60));
    assert.equal((await call(store.port, 'POST', '/api/store/projects', { headers: { 'X-Foundry-Name': 'x', 'X-Foundry-Uses': value }, body: project('x') })).status, 400);
  }
  assert.deepEqual(Object.keys(tree(data)).sort(), Object.keys(before).sort(), 'nothing was written');
  // 500 is the bound; repeated pairs are kept once.
  const many = Array.from({ length: 500 }, (_, i) => ({ id, save: i + 1 }));
  assert.equal((await save(store, host.id, 1, 'host 2', usesHeader([...many.slice(0, 2), many[0]]))).status, 201);
  assert.deepEqual((await getJson(store, '/api/store/projects')).projects[0].uses, many.slice(0, 2));
  assert.equal((await save(store, host.id, 2, 'host 3', usesHeader(many))).status, 201);
  assert.equal((await getJson(store, '/api/store/projects')).projects[0].uses.length, 500);
  // A record whose uses are not what the store writes is not served (reported instead), like any other bad field.
  const recordPath = join(data, 'Projects', 'Host', '.store', 'project.json');
  const record = JSON.parse(readFileSync(recordPath, 'utf8'));
  assert.equal(record.saves[2].uses.length, 500);
  await store.kill();
  const { writeFileSync } = await import('node:fs');
  writeFileSync(recordPath, JSON.stringify({ ...record, saves: record.saves.map((entry, i) => (i === 2 ? { ...entry, uses: [{ id: 'bad', save: 1 }] } : entry)) }));
  const back = await launch({ data });
  assert.equal((await getJson(back, '/api/store/projects')).projects.length, 0);
  assert.match(JSON.stringify((await getJson(back, '/api/store/status')).problems), /bad project id/);
});

test('geometry is not copied to the mirror; the mirror copy of a project is unchanged by it', { skip }, async () => {
  const data = tempDir();
  const mirror = tempMirror();
  const store = await launch({ data, mirror });
  const part = await create(store, 'Hinge');
  assert.equal((await putGeometry(store, part.id, 1, geometry(part.id, 1, 'hinge'))).status, 201);
  const deadline = Date.now() + 60000;
  for (;;) {
    const projects = (await getJson(store, '/api/store/projects')).projects;
    if (projects[0]?.mirrored) break;
    if (Date.now() > deadline) throw new Error('the mirror never copied the project');
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  const copied = Object.keys(tree(mirror));
  assert.ok(copied.some((path) => path.endsWith('Hinge/.store/project.json')));
  assert.equal(copied.some((path) => path.includes('geometry')), false);
});

test('geometry: a kept copy of an older format counts as absent; the head is checked on read too', { skip }, async () => {
  const data = tempDir();
  const store = await launch({ data });
  const part = await create(store, 'Old');
  const folder = join(data, 'Projects', 'Old', '.store', 'geometry');
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, 'save-1.json'), geometryV1('kept by an older app'));
  const read = await call(store.port, 'GET', geometryPath(part.id, 1));
  assert.equal(read.status, 404);
  assert.equal(read.json().geometry, false);
  assert.deepEqual((await getJson(store, `/api/store/projects/${part.id}/saves`)).saves.map((entry) => entry.geometry), [false]);
  // A copy that names another save is not served either.
  writeFileSync(join(folder, 'save-1.json'), geometry(part.id, 7, 'wrong save'));
  assert.equal((await call(store.port, 'GET', geometryPath(part.id, 1))).status, 404);
  // Writing over an absent (older) copy needs no replace header.
  const body = geometry(part.id, 1, 'new format');
  assert.equal((await putGeometry(store, part.id, 1, body)).status, 201);
  assert.deepEqual((await call(store.port, 'GET', geometryPath(part.id, 1))).body, body);
});

test('geometry is pruned to the saves still wanted, and pruning touches nothing but the project\'s own save-<n>.json files', { skip }, async () => {
  const data = tempDir();
  const outside = tempDir('store-outside-');
  const store = await launch({ data });
  const part = await create(store, 'Part');
  const other = await create(store, 'Other');
  const host = await create(store, 'Host', usesHeader([{ id: part.id, save: 1 }]));
  const folder = join(data, 'Projects', 'Part', '.store', 'geometry');
  const kept = () => readdirSync(folder).sort();
  assert.equal((await putGeometry(store, part.id, 1, geometry(part.id, 1, 'one'))).status, 201);
  assert.equal((await putGeometry(store, other.id, 1, geometry(other.id, 1, 'other'))).status, 201);
  // Things in the geometry folder the service did not write, a symlink named like its own file, and a folder named like one.
  const target = join(outside, 'precious.json');
  writeFileSync(target, 'not the store\'s');
  const strays = ['save-1.json.bak', 'notes.txt', 'save-02.json', 'Save-3.json', 'save-3.json~', '.~if-x.tmp', 'save-.json'];
  for (const name of strays) writeFileSync(join(folder, name), 'x');
  symlinkSync(target, join(folder, 'save-8.json'));
  mkdirSync(join(folder, 'save-9.json'));
  writeFileSync(join(folder, 'save-9.json', 'inside'), 'x');
  const before = tree(data);

  assert.equal((await save(store, part.id, 1, 'part 2')).status, 201);
  assert.equal((await putGeometry(store, part.id, 2, geometry(part.id, 2, 'two'))).status, 201);
  assert.ok(kept().includes('save-1.json'), 'save 1 is pinned by Host');
  // Host moves to save 2: nobody wants save 1 any more once Part's geometry is written again.
  assert.equal((await save(store, host.id, 1, 'host 2', usesHeader([{ id: part.id, save: 2 }]))).status, 201);
  assert.equal((await save(store, part.id, 2, 'part 3')).status, 201);
  assert.equal((await putGeometry(store, part.id, 3, geometry(part.id, 3, 'three'))).status, 201);
  assert.deepEqual(kept().filter((name) => /^save-[1-9]\d*\.json$/.test(name)), ['save-2.json', 'save-3.json', 'save-8.json', 'save-9.json']);
  // A deleted host pins nothing; an old save written on purpose (Use Save) is kept with the latest.
  assert.equal((await call(store.port, 'DELETE', `/api/store/projects/${host.id}`)).status, 200);
  assert.equal((await save(store, part.id, 3, 'part 4')).status, 201);
  assert.equal((await putGeometry(store, part.id, 1, geometry(part.id, 1, 'one again'))).status, 201);
  assert.deepEqual(kept().filter((name) => /^save-[1-9]\d*\.json$/.test(name)), ['save-1.json', 'save-8.json', 'save-9.json']);
  // Everything else is exactly as it was: the strays, the symlink and its target, the folder, the other project's geometry.
  for (const name of strays) assert.equal(readFileSync(join(folder, name), 'utf8'), 'x', name);
  assert.equal(readFileSync(target, 'utf8'), 'not the store\'s');
  assert.equal(readFileSync(join(folder, 'save-9.json', 'inside'), 'utf8'), 'x');
  assert.ok(readdirSync(join(data, 'Projects', 'Other', '.store', 'geometry')).includes('save-1.json'));
  const now = tree(data);
  const gone = Object.keys(before).filter((path) => /^Projects\/(Part|Other)\//.test(path) && !(path in now));
  assert.deepEqual(gone, [], 'nothing that was there before the saves 2 and 3 (removed again) is gone');

  // status counts the kept geometry (the service's own files only).
  const status = await getJson(store, '/api/store/status');
  const files = readdirSync(folder).filter((name) => /^save-[1-9]\d*\.json$/.test(name) && name !== 'save-8.json' && name !== 'save-9.json');
  assert.equal(status.data.geometry.files, files.length + 1, 'Part\'s kept geometry and Other\'s');
  assert.equal(status.data.geometry.bytes, geometry(part.id, 1, 'one again').length + geometry(other.id, 1, 'other').length);
});

test('geometry is refused (507) with more free space left than a save needs: a cache never makes a save fail', { skip }, async () => {
  const data = tempDir();
  const fault = faults();
  const store = await launch({ data, env: fault.env });
  const part = await create(store, 'Full');
  // 300 MB free: above the 256 MB a save leaves, below what geometry leaves (room for one more save of the largest size).
  fault.on('free', String(300 * 1024 * 1024));
  const refused = await putGeometry(store, part.id, 1, geometry(part.id, 1, 'cache'));
  assert.equal(refused.status, 507);
  assert.equal((await save(store, part.id, 1, 'a real save')).status, 201, 'a save is still accepted');
  fault.off('free');
  assert.equal((await putGeometry(store, part.id, 1, geometry(part.id, 1, 'cache'))).status, 201);
});

test('JSON a client sends that is nested too deeply is refused (400), never a 500', { skip }, async () => {
  const data = tempDir();
  const store = await launch({ data });
  const host = await create(store, 'Deep');
  const nested = (depth) => `${'['.repeat(depth)}${']'.repeat(depth)}`;
  const objects = (depth) => `${'{"a":'.repeat(depth)}1${'}'.repeat(depth)}`;
  for (const value of [enc(nested(5000)), enc(`[${objects(2000)}]`), enc(`[{"id":${nested(3000)},"save":1}]`), enc(nested(2)), 'x'.repeat(50 * 1024)]) {
    const res = await save(store, host.id, 1, 'deep 2', { 'X-Foundry-Uses': value });
    assert.equal(res.status, 400, `${value.slice(0, 40)}: ${res.body}`);
  }
  for (const body of [nested(30000), objects(10000)]) {
    for (const path of [`/api/store/projects/${host.id}/rename`, `/api/store/projects/${host.id}/duplicate`]) {
      const res = await call(store.port, 'POST', path, { headers: { 'Content-Type': 'application/json' }, body });
      assert.equal(res.status, 400, `${path}: ${res.body}`);
    }
  }
  assert.equal((await getJson(store, '/api/store/projects')).projects.length, 1);
});

test('a save adopted at start-up has uses null (not known); a later save records them again', { skip }, async () => {
  const data = tempDir();
  const store = await launch({ data });
  const part = await create(store, 'Piece');
  const made = await create(store, 'Adopted', usesHeader([{ id: part.id, save: 1 }]));
  assert.equal((await save(store, made.id, 1, 'adopted 2', usesHeader([{ id: part.id, save: 1 }]))).status, 201);
  await store.kill();
  // The record forgets save 2 (an interrupted save): start-up adopts its file, without knowing what it links to.
  const recordPath = join(data, 'Projects', 'Adopted', '.store', 'project.json');
  const record = JSON.parse(readFileSync(recordPath, 'utf8'));
  writeFileSync(recordPath, JSON.stringify({ ...record, saves: record.saves.slice(0, 1) }));
  const back = await launch({ data });
  const saves = (await getJson(back, `/api/store/projects/${made.id}/saves`)).saves;
  assert.deepEqual(saves.map((entry) => [entry.save, entry.recovered ?? false, entry.uses]), [[1, false, [{ id: part.id, save: 1 }]], [2, true, null]]);
  const listed = (await getJson(back, '/api/store/projects')).projects.find((item) => item.id === made.id);
  assert.equal(listed.uses, null);
  assert.equal((await getJson(back, '/api/store/projects')).projects.find((item) => item.id === part.id).usedInCount, 0, 'unknown pins nothing in the store');
  // It survives a restart (the record says null) and a duplicate.
  await back.kill();
  const again = await launch({ data });
  assert.equal((await getJson(again, `/api/store/projects/${made.id}/saves`)).saves[1].uses, null);
  const copy = (await call(again.port, 'POST', `/api/store/projects/${made.id}/duplicate`, { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'Adopted copy' }) })).json();
  assert.equal((await getJson(again, `/api/store/projects/${copy.id}/saves`)).saves[0].uses, null);
  // The next save says what it uses.
  assert.equal((await save(again, made.id, 2, 'adopted 3', usesHeader([{ id: part.id, save: 1 }]))).status, 201);
  assert.deepEqual((await getJson(again, '/api/store/projects')).projects.find((item) => item.id === made.id).uses, [{ id: part.id, save: 1 }]);
});
