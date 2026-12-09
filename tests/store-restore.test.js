// deploy/store.py: restoring the store from its mirror loses no save that reached the mirror. The mirror copies a
// project's saves (oldest first), its exports, its record and only then its latest file, so a copy stopped part way
// (a test hook ends the service after N copied files) leaves an older consistent state plus whole save files,
// which start-up adopts. A store restored from that mirror and run against it again moves nothing on the mirror
// out of existence. A mirror copy that is newer than the store is left alone.
import assert from 'node:assert/strict';
import { cpSync, existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { call, delay, markMirror, noPython, project, removeTempDirs, sha256, startStore, tempDir, tempMirror, tree, unmarkMirror } from './store-helpers.js';

const skip = noPython;
const running = [];
after(async () => {
  await Promise.all(running.splice(0).map((store) => store.kill()));
  removeTempDirs();
});

const timing = 'retry=0.1,retry_max=0.3,watchdog=5';
async function launch(options) {
  const store = await startStore({ ...options, env: { FOUNDRY_STORE_TEST_TIMING: timing, ...options.env } });
  running.push(store);
  return store;
}
const save = (store, id, base, body) => call(store.port, 'PUT', `/api/store/projects/${id}`, { headers: { 'X-Foundry-Base-Save': String(base) }, body });
const status = async (store) => (await call(store.port, 'GET', '/api/store/status')).json();
// 'done' once the mirror has caught up, 'stopped' if the service exited first (the test hook).
async function settledOrStopped(store, timeout = 30000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    if (store.child.exitCode !== null) return 'stopped';
    try {
      const { mirror } = await status(store);
      if (mirror.state === 'ok' && mirror.pending === 0) return 'done';
    } catch { /* exiting */ }
    await delay(30);
  }
  throw new Error('the mirror neither caught up nor stopped');
}
const contentHashes = (dir) => new Set(Object.entries(tree(dir)).filter(([name]) => !name.endsWith('.store/project.json')
  && !name.startsWith('.store/')).map(([, hash]) => hash));
function assertNothingLost(before, dir, what) {
  const now = contentHashes(dir);
  for (const hash of before) assert.ok(now.has(hash), `${what}: a file's content disappeared`);
}
// { save number: sha256 } of the save files in a project folder.
function saveFiles(folder) {
  const out = {};
  for (const name of readdirSync(join(folder, 'Earlier Saves'))) {
    const number = Number(name.match(/ - save (\d{4,}) - /)?.[1]);
    if (number) out[number] = sha256(readFileSync(join(folder, 'Earlier Saves', name)));
  }
  return out;
}

// Restore --data from (a copy of) the mirror, start the store on it, and check every save the mirror held.
async function restoreFrom(mirror, id, what) {
  const restored = tempDir();
  cpSync(join(mirror, 'Projects'), join(restored, 'Projects'), { recursive: true });
  const onMirror = saveFiles(join(mirror, 'Projects', 'Restore'));
  const before = contentHashes(restored);
  let store = await launch({ data: restored });
  assertNothingLost(before, restored, `${what}: start-up`);
  const listed = (await (await call(store.port, 'GET', `/api/store/projects/${id}/saves`)).json()).saves;
  const newest = Math.max(...Object.keys(onMirror).map(Number));
  assert.equal(listed.at(-1).save, newest, `${what}: the newest save on the mirror is the latest`);
  for (const [number, hash] of Object.entries(onMirror)) {
    const res = await call(store.port, 'GET', `/api/store/projects/${id}/saves/${number}`);
    assert.equal(res.status, 200, `${what}: save ${number}`);
    assert.equal(sha256(res.body), hash, `${what}: save ${number}`);
  }
  assert.equal(sha256((await call(store.port, 'GET', `/api/store/projects/${id}`)).body), onMirror[newest]);
  await store.kill();

  // The restored store, run against the same mirror, makes the mirror equal to it without losing anything there.
  const mirrorBefore = contentHashes(mirror);
  store = await launch({ data: restored, mirror });
  assert.equal(await settledOrStopped(store), 'done', what);
  assertNothingLost(mirrorBefore, mirror, `${what}: the mirror`);
  assert.deepEqual(saveFiles(join(mirror, 'Projects', 'Restore')), saveFiles(join(restored, 'Projects', 'Restore')));
  await store.kill();
}

test('a restore from a mirror stopped at any point of its copy keeps every save that reached the mirror', { skip }, async () => {
  const data = tempDir();
  const mirror = tempMirror();
  let store = await launch({ data, mirror });
  const created = await call(store.port, 'POST', '/api/store/projects', { headers: { 'X-Foundry-Name': 'Restore' }, body: project('restore 1') });
  const { id } = created.json();
  assert.equal((await save(store, id, 1, project('restore 2', 2000))).status, 201);
  assert.equal(await settledOrStopped(store), 'done');
  const firstRecord = readFileSync(join(mirror, 'Projects', 'Restore', '.store', 'project.json'));
  // The mirror goes away for a while; two saves and an export wait for it.
  unmarkMirror(mirror);
  for (let i = 0; i < 100 && (await status(store)).mirror.state !== 'unreachable'; i += 1) await delay(30);
  assert.equal((await save(store, id, 2, project('restore 3', 3000))).status, 201);
  assert.equal((await save(store, id, 3, project('restore 4', 4000))).status, 201);
  assert.equal((await call(store.port, 'PUT', `/api/store/projects/${id}/exports/part.stl`, { body: 'solid part' })).status, 201);
  await store.kill();
  markMirror(mirror);

  // Catch up from copies of both folders, stopping after 1, 2, ... copied files, then lose the data disk.
  let stops = 0;
  for (let k = 1; k <= 12; k += 1) {
    const d = tempDir();
    const m = tempDir('store-mirror-');
    cpSync(data, d, { recursive: true });
    cpSync(mirror, m, { recursive: true });
    store = await launch({ data: d, mirror: m, env: { FOUNDRY_STORE_TEST_MIRROR_STOP_AFTER: String(k) } });
    const outcome = await settledOrStopped(store);
    await store.kill();
    // The mirror's record never lists a save file the mirror lacks.
    const folder = join(m, 'Projects', 'Restore');
    const record = JSON.parse(readFileSync(join(folder, '.store', 'project.json')));
    for (const entry of record.saves) assert.ok(existsSync(join(folder, 'Earlier Saves', entry.file)), `after ${k}: ${entry.file}`);
    await restoreFrom(m, id, `stopped after ${k} copies`);
    if (outcome === 'done') break;
    stops += 1;
  }
  assert.equal(stops, 5, 'saves 3 and 4, the export, the record and the latest file: five copies');

  // A mirror written in the old order (latest file and saves first, record last), stopped before the record:
  // its record lists two saves, its files hold four. Nothing of it is lost either.
  const old = tempDir('store-mirror-');
  cpSync(mirror, old, { recursive: true });
  const d = tempDir();
  cpSync(data, d, { recursive: true });
  store = await launch({ data: d, mirror: old });
  assert.equal(await settledOrStopped(store), 'done');
  await store.kill();
  writeFileSync(join(old, 'Projects', 'Restore', '.store', 'project.json'), firstRecord);
  await restoreFrom(old, id, 'old copy order');
});

test('a mirror copy with saves the store does not have is left alone, and status says why', { skip }, async () => {
  const data = tempDir();
  const mirror = tempMirror();
  let store = await launch({ data, mirror });
  const { id } = (await call(store.port, 'POST', '/api/store/projects', { headers: { 'X-Foundry-Name': 'Restore' }, body: project('one') })).json();
  assert.equal(await settledOrStopped(store), 'done');
  await store.kill();
  const older = tempDir();
  cpSync(data, older, { recursive: true }); // A backup of the data disk taken now ...
  store = await launch({ data, mirror });
  assert.equal((await save(store, id, 1, project('two'))).status, 201);
  assert.equal(await settledOrStopped(store), 'done');
  await store.kill();
  const before = tree(mirror);
  // ... restored later: the mirror is ahead of it.
  store = await launch({ data: older, mirror });
  let state;
  for (let i = 0; i < 1000; i += 1) {
    state = await status(store);
    if (state.problems.some((p) => p.kind === 'mirror' && p.project === id)) break;
    await delay(30);
  }
  const problem = state.problems.find((p) => p.kind === 'mirror' && p.project === id);
  assert.match(problem?.detail ?? '', /has a save 2 that the store does not have/);
  assert.notEqual(state.mirror.state, 'ok');
  const listed = (await (await call(store.port, 'GET', '/api/store/projects')).json()).projects;
  assert.equal(listed[0].mirrored, false);
  assert.match(listed[0].problem, /left alone/);
  assert.deepEqual(tree(mirror), before, 'the mirror is untouched');
});
