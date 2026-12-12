// deploy/store.py's mirror when single files fail, and how truthfully status reports it: a folder or file the OS
// refuses, or a copy that does not read back the same, fails that project alone (it waits, with its own backoff,
// behind the others) while the mirror stays reachable; names that are not UTF-8 on either side never break
// status; a mirror file whose time drifted, or whose copy records were lost, is still recognised as the
// service's own instead of being moved aside again and again; the hidden draft copies are overwritten, never
// moved aside, and orphaned ones are reported; files set aside in .store/displaced/ are copied too. No answer
// carries a host path.
import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, unlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { call, delay, faults, noPython, project, removeTempDirs, sha256, startStore, tempDir, tempMirror, tree } from './store-helpers.js';

const skip = noPython;
// Permission bits do not bind root, so a read-only folder cannot be made as root (some containers run tests so).
const readOnlySkip = noPython || (process.getuid?.() === 0 && 'permission bits do not apply to root');
const running = [];
const unlock = [];
after(async () => {
  await Promise.all(running.splice(0).map((store) => store.kill()));
  for (const dir of unlock.splice(0)) chmodSync(dir, 0o755);
  removeTempDirs();
});

const timing = 'retry=0.1,retry_max=0.4,watchdog=5,supervise=0.2';
async function launch(options) {
  const store = await startStore({ ...options, env: { FOUNDRY_STORE_TEST_TIMING: timing, ...options.env } });
  running.push(store);
  return store;
}
const create = async (store, name, body = project(name)) => {
  const res = await call(store.port, 'POST', '/api/store/projects', { headers: { 'X-Foundry-Name': encodeURIComponent(name) }, body });
  assert.equal(res.status, 201, res.body.toString());
  return res.json();
};
const save = (store, id, base, body) => call(store.port, 'PUT', `/api/store/projects/${id}`, { headers: { 'X-Foundry-Base-Save': String(base) }, body });
async function status(store) {
  const res = await call(store.port, 'GET', '/api/store/status');
  assert.equal(res.status, 200, res.body.toString());
  return res.json();
}
const listed = async (store) => (await call(store.port, 'GET', '/api/store/projects')).json().projects;
async function until(check, what, timeout = 30000) {
  const end = Date.now() + timeout;
  for (;;) {
    const value = await check();
    if (value) return value;
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await delay(50);
  }
}
const settled = (store) => until(async () => {
  const { mirror } = await status(store);
  return mirror.state === 'ok' && mirror.pending === 0 && mirror;
}, 'the mirror to catch up');
const latestOnMirror = (mirror, name) => join(mirror, 'Projects', name, `${name}.foundry.json`);
// Neither absolute root appears anywhere in an answer.
function assertNoRoots(value, ...roots) {
  const text = JSON.stringify(value);
  for (const root of roots) assert.ok(!text.includes(root), `a host path in ${text}`);
}

test('one project whose mirror folder the OS refuses fails alone: later saves of others are copied, status says pending, not unreachable', { skip }, async () => {
  const data = tempDir();
  const mirror = tempMirror();
  const fault = faults();
  const store = await launch({ data, mirror, env: fault.env });
  await settled(store);
  fault.on('mirror-eacces', 'Projects/Blocked');
  const blocked = await create(store, 'Blocked');
  const first = await create(store, 'After one');
  assert.equal((await save(store, first.id, 1, project('after one 2'))).status, 201);
  await until(() => existsSync(latestOnMirror(mirror, 'After one'))
    && readFileSync(latestOnMirror(mirror, 'After one')).equals(project('after one 2')), 'a project saved after the failing one');
  const state = await until(async () => {
    const value = await status(store);
    return value.problems.some((p) => p.kind === 'mirror' && p.project === blocked.id) && value;
  }, 'the failure listed');
  assert.equal(state.mirror.state, 'pending', JSON.stringify(state.mirror));
  assert.match(state.mirror.lastError, /Permission denied/);
  assert.match(state.problems.find((p) => p.project === blocked.id).detail, /Permission denied/);
  assertNoRoots(state, data, mirror);
  // Saved later still, and a reconcile: neither waits behind the failing project.
  const second = await create(store, 'After two');
  await until(() => existsSync(latestOnMirror(mirror, 'After two')), 'a second later project');
  const before = state.mirror.lastReconcile.at;
  await call(store.port, 'POST', '/api/store/mirror/reconcile', { body: '{}' });
  const reconciled = await until(async () => {
    const value = await status(store);
    return value.mirror.lastReconcile.at !== before && value.mirror.lastReconcile;
  }, 'the reconcile');
  assert.ok(reconciled.errors.some((text) => text.startsWith(blocked.id)), JSON.stringify(reconciled));
  const projects = await listed(store);
  assert.equal(projects.find((p) => p.id === blocked.id).mirrored, false);
  assert.match(projects.find((p) => p.id === blocked.id).problem, /mirror cannot copy it/);
  for (const id of [first.id, second.id]) assert.equal(projects.find((p) => p.id === id).mirrored, true);
  assert.notEqual((await status(store)).mirror.state, 'ok');

  // Once the OS allows it, the project is copied and its problem is gone.
  fault.off('mirror-eacces');
  await settled(store);
  assert.ok(existsSync(latestOnMirror(mirror, 'Blocked')));
  assert.deepEqual((await status(store)).problems, []);
  assert.equal((await listed(store)).find((p) => p.id === blocked.id).mirrored, true);
});

test('a read-only folder on the real mirror, and a copy that does not read back the same, fail that file only', { skip: readOnlySkip }, async () => {
  const data = tempDir();
  const mirror = tempMirror();
  const fault = faults();
  const store = await launch({ data, mirror, env: fault.env });
  const locked = await create(store, 'Locked');
  const odd = await create(store, 'Odd');
  const fine = await create(store, 'Fine');
  await settled(store);
  const saves = join(mirror, 'Projects', 'Locked', 'Earlier Saves');
  chmodSync(saves, 0o555);
  unlock.push(saves);
  fault.on('mirror-readback', 'Projects/Odd/');
  assert.equal((await save(store, locked.id, 1, project('locked 2'))).status, 201);
  assert.equal((await save(store, odd.id, 1, project('odd 2'))).status, 201);
  assert.equal((await save(store, fine.id, 1, project('fine 2'))).status, 201);
  await until(() => readFileSync(latestOnMirror(mirror, 'Fine')).equals(project('fine 2')), 'the sound project');
  const state = await until(async () => {
    const value = await status(store);
    const kinds = value.problems.filter((p) => p.kind === 'mirror').map((p) => p.project).sort();
    return kinds.length === 2 && value;
  }, 'both failures listed');
  assert.equal(state.mirror.state, 'pending');
  assert.match(state.problems.find((p) => p.project === locked.id).detail, /Permission denied/);
  assert.match(state.problems.find((p) => p.project === odd.id).detail, /did not read back the same/);
  // The record is held back while a save is missing there, so the mirror's record never lists a save it lacks.
  for (const name of ['Locked', 'Odd']) {
    const record = JSON.parse(readFileSync(join(mirror, 'Projects', name, '.store', 'project.json')));
    assert.equal(record.saves.length, 1, name);
    assert.deepEqual(readFileSync(latestOnMirror(mirror, name)), project(name));
  }
  assert.ok(!readdirSync(join(mirror, 'Projects', 'Odd', 'Earlier Saves')).some((n) => n.startsWith('.~if-')), 'the bad copy is removed');
  chmodSync(saves, 0o755);
  fault.off('mirror-readback');
  await settled(store);
  assert.deepEqual(readFileSync(latestOnMirror(mirror, 'Locked')), project('locked 2'));
  assert.deepEqual(readFileSync(latestOnMirror(mirror, 'Odd')), project('odd 2'));
  assert.deepEqual((await status(store)).problems, []);
});

test('names that are not UTF-8, on the data disk or the mirror, never break status', { skip }, async () => {
  const data = tempDir();
  const mirror = tempMirror();
  const fault = faults();
  let store = await launch({ data });
  const made = await create(store, 'Odd names');
  await store.kill();
  const odd = (...parts) => Buffer.concat([Buffer.from(join(...parts.slice(0, -1)) + '/'), Buffer.from(parts.at(-1), 'latin1')]);
  const folder = join(data, 'Projects', 'Odd names');
  writeFileSync(odd(folder, 'Earlier Saves', 'Odd \xff - save 0002 - 2026-01-01 10.00.foundry.json'), project('odd'));
  writeFileSync(odd(folder, 'Earlier Saves', 'notes \xfe.txt'), 'mine');
  mkdirSync(join(folder, 'Exports'));
  writeFileSync(odd(folder, 'Exports', 'part \xff.stl'), 'solid');
  writeFileSync(join(folder, 'Exports', 'part.stl'), 'solid part');
  writeFileSync(odd(mirror, 'loose \xff.txt'), 'x');
  writeFileSync(join(mirror, 'back\\slash.txt'), 'x');
  mkdirSync(join(mirror, '.store', 'drafts', made.id), { recursive: true });
  writeFileSync(odd(mirror, '.store', 'drafts', made.id, 'orphan \xff.foundry.json'), project('orphan'));

  store = await launch({ data, mirror, env: fault.env });
  await settled(store);
  writeFileSync(odd(mirror, 'Projects', 'Odd names', 'by hand \xff.txt'), 'x');
  const at = (await status(store)).mirror.lastReconcile.at;
  await call(store.port, 'POST', '/api/store/mirror/reconcile', { body: '{}' });
  const state = await until(async () => {
    const value = await status(store);
    return value.mirror.lastReconcile.at !== at && value.mirror.state === 'ok' && value;
  }, 'the reconcile');
  assert.deepEqual(state.mirror.lastReconcile.unknownOnMirror.sort(), [
    `.store/drafts/${made.id}/orphan \\xff.foundry.json`, 'Projects/Odd names/by hand \\xff.txt', 'back\\slash.txt', 'loose \\xff.txt'].sort());
  // One group for the project's harmless problems, with a count; the service log lists each.
  const unknown = state.problems.filter((p) => p.kind === 'unknown-file' && p.project === made.id);
  assert.equal(unknown.length, 1);
  assert.equal(unknown[0].count, 3);
  assert.match(unknown[0].detail, /Odd \\xff - save 0002 - 2026-01-01 10\.00\.foundry\.json is named like a save, but that name cannot be recorded/);
  assert.match(store.output.err, /notes \\xfe\.txt/);
  assert.match(store.output.err, /part \\xff\.stl/);
  assert.deepEqual((await call(store.port, 'GET', `/api/store/projects/${made.id}/exports`)).json().exports.map((e) => e.name), ['part.stl']);
  assert.ok(existsSync(odd(folder, 'Earlier Saves', 'Odd \xff - save 0002 - 2026-01-01 10.00.foundry.json')), 'left where it is');
  assertNoRoots(state, data, mirror);

  // The last resort: an answer that cannot be encoded is sent with every string made printable.
  fault.on('status-encode');
  const guarded = await status(store);
  assert.match(guarded.statusError, /could not be encoded/);
  assert.ok(guarded.problems.some((p) => p.kind === 'test' && p.folder === '\\udcff\\ud800'));
  assert.equal(guarded.mirror.state, 'ok');
});

test('mirror files whose times drifted, with the copy records lost, are still the store\'s own: nothing piles up in Replaced by store', { skip }, async () => {
  const data = tempDir();
  const mirror = tempMirror();
  let store = await launch({ data, mirror });
  const made = await create(store, 'Drift');
  assert.equal((await save(store, made.id, 1, project('drift 2', 3000))).status, 201);
  await call(store.port, 'PUT', `/api/store/projects/${made.id}/exports/part.stl`, { body: 'solid part' });
  await call(store.port, 'PUT', `/api/store/projects/${made.id}/drafts/session-drift`, { body: project('draft one') });
  await settled(store);
  await store.kill();
  // A NAS tool rewrote every time on the mirror, and the store's copy records are gone.
  const old = new Date('2001-01-01T00:00:00Z');
  const touchAll = (dir) => { for (const name of Object.keys(tree(dir))) utimesSync(join(dir, name), old, old); };
  touchAll(mirror);
  unlinkSync(join(data, '.store', 'mirror-state.json'));
  // A draft copy changed on the mirror: the service's own hidden file, overwritten, never moved aside.
  writeFileSync(join(mirror, '.store', 'drafts', made.id, 'session-drift.foundry.json'), project('changed on the mirror'));

  store = await launch({ data, mirror });
  assert.equal((await save(store, made.id, 2, project('drift 3', 5000))).status, 201);
  await call(store.port, 'PUT', `/api/store/projects/${made.id}/exports/part.stl`, { body: 'solid part 2' });
  await call(store.port, 'PUT', `/api/store/projects/${made.id}/drafts/session-drift`, { body: project('draft two') });
  const state = await settled(store);
  assert.ok(!existsSync(join(mirror, 'Replaced by store')), `nothing moved aside: ${existsSync(join(mirror, 'Replaced by store')) && Object.keys(tree(join(mirror, 'Replaced by store')))}`);
  assert.deepEqual(state.replaced, { files: 0, bytes: 0 });
  assert.deepEqual(readFileSync(latestOnMirror(mirror, 'Drift')), project('drift 3', 5000));
  assert.deepEqual(readFileSync(join(mirror, 'Projects', 'Drift', 'Exports', 'part.stl')), Buffer.from('solid part 2'));
  assert.deepEqual(readFileSync(join(mirror, '.store', 'drafts', made.id, 'session-drift.foundry.json')), project('draft two'));
  assert.equal(JSON.parse(readFileSync(join(mirror, 'Projects', 'Drift', '.store', 'project.json'))).saves.length, 3);
  assert.deepEqual((await status(store)).problems, []);

  // A file really changed by hand is still moved aside, once, and status counts it.
  const latest = latestOnMirror(mirror, 'Drift');
  unlinkSync(latest);
  writeFileSync(latest, project('by hand'));
  assert.equal((await save(store, made.id, 3, project('drift 4'))).status, 201);
  const after = await settled(store);
  assert.equal(after.replaced.files, 1);
  assert.equal(after.replaced.bytes, project('by hand').length);
  assert.deepEqual(Object.values(tree(join(mirror, 'Replaced by store'))), [sha256(project('by hand'))]);
});

test('files start-up set aside are copied to the mirror\'s hidden .store/displaced/, add-only; status counts them', { skip }, async () => {
  const data = tempDir();
  const mirror = tempMirror();
  let store = await launch({ data });
  await create(store, 'Aside');
  await store.kill();
  const stray = 'Aside - save 0001 - 2020-01-01 00.00.foundry.json';
  writeFileSync(join(data, 'Projects', 'Aside', 'Earlier Saves', stray), project('a hand edit that could not be adopted'));

  store = await launch({ data, mirror });
  const state = await settled(store);
  const displaced = Object.keys(tree(join(data, '.store', 'displaced')));
  assert.equal(displaced.length, 1);
  assert.ok(displaced[0].endsWith(`/Projects/Aside/Earlier Saves/${stray}`), displaced[0]);
  const copy = join(mirror, '.store', 'displaced', displaced[0]);
  assert.deepEqual(readFileSync(copy), project('a hand edit that could not be adopted'));
  const { data: disk } = await status(store);
  assert.deepEqual(disk.displaced, { files: 1, bytes: project('a hand edit that could not be adopted').length });
  assert.equal(state.lastReconcile.unknownCount, 0, JSON.stringify(state.lastReconcile));
  await store.kill();

  // Removed from the store by hand later: the mirror keeps its copy (nothing is pruned there).
  rmSync(join(data, '.store', 'displaced'), { recursive: true });
  store = await launch({ data, mirror });
  await settled(store);
  assert.ok(existsSync(copy));
});
