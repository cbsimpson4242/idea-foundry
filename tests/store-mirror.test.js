// deploy/store.py's mirror: every committed change is copied, checked against its hash, in the store's layout;
// renames and deletes follow; a missing or hung mirror never holds up a save; the journal survives a restart;
// reconcile repairs what is missing or different and reports, without touching, what the store did not write.
// The "mirror" here is always a temp folder; a hung mount is simulated by a test-only stall file.
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, unlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { call, delay, faults, markMirror, noPython, project, removeTempDirs, sha256, startStore, tempDir, tempFiles, tempMirror, tree, unmarkMirror } from './store-helpers.js';

const skip = noPython;
const running = [];
after(async () => {
  await Promise.all(running.splice(0).map((store) => store.kill()));
  removeTempDirs();
});

// A generous watchdog: a slow call on a loaded machine must not read as a hung mirror (only the hung-mirror test
// shortens it, and there a false alarm cannot change the outcome).
const timing = 'retry=0.1,retry_max=0.3,watchdog=5,supervise=0.2';
async function launch(options) {
  const store = await startStore({ ...options, env: { FOUNDRY_STORE_TEST_TIMING: timing, ...options.env } });
  running.push(store);
  return store;
}
const enc = encodeURIComponent;
async function create(store, name, body = project(name)) {
  const res = await call(store.port, 'POST', '/api/store/projects', { headers: { 'X-Foundry-Name': enc(name) }, body });
  assert.equal(res.status, 201, res.body.toString());
  return res.json();
}
const save = (store, id, base, body) => call(store.port, 'PUT', `/api/store/projects/${id}`, { headers: { 'X-Foundry-Base-Save': String(base) }, body });
const post = (store, path, value = {}) => call(store.port, 'POST', path, { body: JSON.stringify(value) });
const status = async (store) => (await call(store.port, 'GET', '/api/store/status')).json();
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

// The user-facing part of the store, as the mirror must hold it.
const userTree = (root) => Object.fromEntries(Object.entries({
  ...(existsSync(join(root, 'Projects')) ? prefixed(tree(join(root, 'Projects')), 'Projects') : {}),
  ...(existsSync(join(root, 'Deleted Projects')) ? prefixed(tree(join(root, 'Deleted Projects')), 'Deleted Projects') : {}),
}).sort());
const prefixed = (files, prefix) => Object.fromEntries(Object.entries(files).map(([name, hash]) => [`${prefix}/${name}`, hash]));

test('every committed change appears on the mirror with matching hashes, in the documented layout', { skip }, async () => {
  const data = tempDir();
  const mirror = tempMirror();
  const store = await launch({ data, mirror });
  const made = await create(store, 'Widget');
  await save(store, made.id, 1, project('widget 2', 100_000));
  await call(store.port, 'PUT', `/api/store/projects/${made.id}/exports/Widget.stl`, { body: 'solid widget' });
  await call(store.port, 'PUT', `/api/store/projects/${made.id}/drafts/session-mirror`, { body: project('draft') });
  const state = await settled(store);
  assert.ok(state.lastCopiedAt);
  assert.equal(state.configured, true);

  assert.deepEqual(userTree(mirror), userTree(data));
  assert.deepEqual(readFileSync(join(mirror, 'Projects', 'Widget', 'Widget.foundry.json')), project('widget 2', 100_000));
  assert.equal(readdirSync(join(mirror, 'Projects', 'Widget', 'Earlier Saves')).length, 2);
  assert.deepEqual(readFileSync(join(mirror, 'Projects', 'Widget', 'Exports', 'Widget.stl')), Buffer.from('solid widget'));
  assert.equal(JSON.parse(readFileSync(join(mirror, 'Projects', 'Widget', '.store', 'project.json'))).id, made.id);
  assert.deepEqual(readdirSync(mirror).sort(), ['.idea-foundry-mirror', '.store', 'Projects', 'READ ME - Idea Foundry store.txt']);
  // Drafts are copied as hidden state only, never into the project folders; no other service state is.
  assert.deepEqual(Object.keys(tree(join(mirror, '.store'))), [`drafts/${made.id}/session-mirror.foundry.json`]);
  assert.deepEqual(readFileSync(join(mirror, '.store', 'drafts', made.id, 'session-mirror.foundry.json')), project('draft'));
  assert.match(readFileSync(join(mirror, 'READ ME - Idea Foundry store.txt'), 'utf8'), /File > Open/);
  assert.equal((await listed(store))[0].mirrored, true);
  assert.deepEqual(tempFiles(mirror), [], 'no temp file is left on the mirror');
});

test('rename, delete and restore move the project on the mirror too; an existing README is kept', { skip }, async () => {
  const data = tempDir();
  const mirror = tempMirror();
  writeFileSync(join(mirror, 'READ ME - Idea Foundry store.txt'), 'written by a person\n');
  const store = await launch({ data, mirror });
  const made = await create(store, 'Old');
  await save(store, made.id, 1, project('old 2'));
  await settled(store);

  await post(store, `/api/store/projects/${made.id}/rename`, { name: 'New' });
  await settled(store);
  assert.deepEqual(readdirSync(join(mirror, 'Projects')), ['New']);
  assert.deepEqual(readdirSync(join(mirror, 'Projects', 'New')).filter((n) => n.endsWith('.json')), ['New.foundry.json']);
  assert.deepEqual(userTree(mirror), userTree(data));

  await call(store.port, 'DELETE', `/api/store/projects/${made.id}`);
  await settled(store);
  assert.deepEqual(readdirSync(join(mirror, 'Projects')), []);
  assert.equal(readdirSync(join(mirror, 'Deleted Projects')).length, 1);
  assert.deepEqual(userTree(mirror), userTree(data));

  await post(store, `/api/store/deleted/${made.id}/restore`);
  await save(store, made.id, 2, project('new 3'));
  await settled(store);
  assert.deepEqual(readdirSync(join(mirror, 'Projects')), ['New']);
  assert.deepEqual(readdirSync(join(mirror, 'Deleted Projects')), []);
  assert.deepEqual(userTree(mirror), userTree(data));
  assert.equal(readFileSync(join(mirror, 'READ ME - Idea Foundry store.txt'), 'utf8'), 'written by a person\n');
});

test('a missing mirror folder never holds up a save; the journal survives a restart and the copy catches up', { skip }, async () => {
  const data = tempDir();
  const parent = tempDir('store-mirror-');
  const mirror = join(parent, 'share');
  let store = await launch({ data, mirror });
  const started = Date.now();
  const made = await create(store, 'Offline');
  assert.equal((await save(store, made.id, 1, project('offline 2'))).status, 201);
  assert.ok(Date.now() - started < 2000);
  const down = await until(async () => {
    const { mirror: state } = await status(store);
    return state.state === 'unreachable' && state;
  }, 'unreachable');
  assert.equal(down.pending, 1);
  assert.match(down.lastError, /not there/);
  assert.equal((await listed(store))[0].mirrored, false);
  assert.ok(existsSync(join(data, '.store', 'mirror-pending', made.id)), 'the journal entry is on disk');

  // Restart while it is still missing; the journal entry is kept.
  await store.kill();
  store = await launch({ data, mirror });
  assert.equal((await status(store)).mirror.pending, 1);
  markMirror(mirror);
  await settled(store);
  assert.deepEqual(userTree(mirror), userTree(data));
  assert.deepEqual(readdirSync(join(data, '.store', 'mirror-pending')), []);
  assert.equal((await listed(store))[0].mirrored, true);
});

test('reconcile repairs a deleted and a corrupted mirror file and reports, without touching, files it did not write', { skip }, async () => {
  const data = tempDir();
  const mirror = tempMirror();
  const store = await launch({ data, mirror });
  const made = await create(store, 'Repair');
  await save(store, made.id, 1, project('repair 2', 5000));
  await settled(store);
  const folder = join(mirror, 'Projects', 'Repair');
  const [firstSave] = readdirSync(join(folder, 'Earlier Saves')).sort();
  unlinkSync(join(folder, 'Earlier Saves', firstSave));
  writeFileSync(join(folder, 'Repair.foundry.json'), project('tampered', 5000));
  // A hand edit happens later than the copy; on a coarse clock the write alone may keep the same mtime.
  utimesSync(join(folder, 'Repair.foundry.json'), new Date(Date.now() + 5000), new Date(Date.now() + 5000));
  writeFileSync(join(folder, 'notes by hand.txt'), 'mine');
  mkdirSync(join(mirror, 'Projects', 'Someone else'));
  writeFileSync(join(mirror, 'Projects', 'Someone else', 'x.foundry.json'), 'theirs');
  writeFileSync(join(mirror, 'loose file.txt'), 'loose');

  const before = (await status(store)).mirror.lastReconcile.at;
  const queued = await post(store, '/api/store/mirror/reconcile');
  assert.equal(queued.status, 202);
  const result = await until(async () => {
    const { mirror: state } = await status(store);
    return state.state === 'ok' && state.lastReconcile.at !== before && state.lastReconcile;
  }, 'the reconcile');
  assert.equal(result.copied, 2);
  assert.deepEqual(result.unknownOnMirror.sort(), ['Projects/Repair/notes by hand.txt', 'Projects/Someone else/', 'loose file.txt'].sort());
  assert.equal(result.unknownCount, 3);
  assert.deepEqual(readFileSync(join(folder, 'Repair.foundry.json')), project('repair 2', 5000));
  assert.deepEqual(readFileSync(join(folder, 'Earlier Saves', firstSave)), project('Repair'));
  assert.equal(readFileSync(join(folder, 'notes by hand.txt'), 'utf8'), 'mine');
  assert.equal(readFileSync(join(mirror, 'Projects', 'Someone else', 'x.foundry.json'), 'utf8'), 'theirs');
  assert.equal(readFileSync(join(mirror, 'loose file.txt'), 'utf8'), 'loose');

  // A same-size change with the copy records intact is found by a deep reconcile, which hashes every file.
  const latest = join(folder, 'Repair.foundry.json');
  const bytes = readFileSync(latest);
  bytes[bytes.length - 3] ^= 1;
  writeFileSync(latest, bytes);
  const deepBefore = (await status(store)).mirror.lastReconcile.at;
  await post(store, '/api/store/mirror/reconcile', { deep: true });
  const deep = await until(async () => {
    const { mirror: state } = await status(store);
    return state.state === 'ok' && state.lastReconcile.at !== deepBefore && state.lastReconcile;
  }, 'the deep reconcile');
  assert.equal(deep.deep, true);
  assert.equal(deep.copied, 1);
  assert.equal(sha256(readFileSync(latest)), sha256(project('repair 2', 5000)));
  // Neither changed file was destroyed: each was moved aside before the store wrote its own copy.
  const aside = tree(join(mirror, 'Replaced by store'));
  for (const name of Object.keys(aside)) assert.match(name, /^\d{4}-\d\d-\d\d \d\d\.\d\d\.\d\d\/Projects\/Repair\/Repair\.foundry\.json( \(2\))?$/);
  assert.deepEqual(Object.values(aside).sort(), [sha256(project('tampered', 5000)), sha256(bytes)].sort());
  const { problems } = await status(store);
  // Harmless kinds are grouped (per project, or here per mirror) with a count, so they never crowd out serious ones.
  const replaced = problems.filter((p) => p.kind === 'mirror-replaced');
  assert.equal(replaced.length, 1);
  assert.equal(replaced[0].count, 2);
  assert.equal((await status(store)).mirror.replaced.files, 2, 'status counts what was moved aside');
  assert.equal((await post(await launch({ data: tempDir() }), '/api/store/mirror/reconcile')).status, 409);
});

test('a mirror folder that holds something the store did not write is left alone, never mixed', { skip }, async () => {
  const data = tempDir();
  const mirror = tempMirror();
  mkdirSync(join(mirror, 'Projects', 'Taken'), { recursive: true });
  writeFileSync(join(mirror, 'Projects', 'Taken', 'Taken.foundry.json'), 'a person put this here');
  const store = await launch({ data, mirror });
  const made = await create(store, 'Taken');
  const blocked = await until(async () => {
    const { mirror: state } = await status(store);
    return state.lastError?.includes('did not write') && state;
  }, 'the refusal');
  assert.equal(blocked.pending, 1);
  assert.equal((await listed(store))[0].mirrored, false);
  assert.deepEqual(readdirSync(join(mirror, 'Projects', 'Taken')), ['Taken.foundry.json']);
  assert.equal(readFileSync(join(mirror, 'Projects', 'Taken', 'Taken.foundry.json'), 'utf8'), 'a person put this here');
  // Other projects are still copied.
  await create(store, 'Free');
  await until(() => existsSync(join(mirror, 'Projects', 'Free', 'Free.foundry.json')), 'the other project');
  // Once the folder is out of the way the project is copied.
  rmSync(join(mirror, 'Projects', 'Taken'), { recursive: true });
  await settled(store);
  assert.equal((await listed(store)).find((p) => p.id === made.id).mirrored, true);
});

test('a hung mirror shows as unreachable; status and saves still answer at once, and shutdown does not wait', { skip }, async () => {
  const data = tempDir();
  const mirror = tempMirror();
  const stall = join(tempDir('store-stall-'), 'stall');
  writeFileSync(stall, '');
  const hung = { FOUNDRY_STORE_TEST_MIRROR_STALL: stall, FOUNDRY_STORE_TEST_TIMING: 'retry=0.1,retry_max=0.3,watchdog=0.5,supervise=0.2' };
  let store = await launch({ data, mirror, env: hung });
  await until(async () => (await status(store)).mirror.state === 'unreachable', 'the watchdog');
  const started = Date.now();
  const made = await create(store, 'Hung');
  for (let n = 1; n <= 3; n += 1) assert.equal((await save(store, made.id, n, project(`hung ${n + 1}`))).status, 201);
  const state = await status(store);
  // A save that waited for the hung mirror would never answer; the ceiling only has to tell that apart from slow.
  assert.ok(Date.now() - started < 20000, `answered in ${Date.now() - started} ms`);
  assert.equal(state.mirror.state, 'unreachable');
  assert.match(state.mirror.lastError, /has not returned/);
  assert.equal(state.mirror.pending, 1);
  assert.deepEqual(readdirSync(mirror), ['.idea-foundry-mirror']);

  unlinkSync(stall);
  await settled(store);
  assert.deepEqual(userTree(mirror), userTree(data));

  // Stuck again in a mirror call: SIGTERM still stops the service promptly.
  writeFileSync(stall, '');
  await save(store, made.id, 4, project('hung 5'));
  await until(async () => (await status(store)).mirror.state === 'unreachable', 'the watchdog again');
  const stopping = Date.now();
  store.child.kill('SIGTERM');
  const { code } = await store.exited;
  assert.equal(code, 0);
  assert.ok(Date.now() - stopping < 20000, `stopped in ${Date.now() - stopping} ms`); // Waiting for the mirror would be forever.
  unlinkSync(stall);
  store = await launch({ data, mirror });
  await settled(store);
  assert.deepEqual(userTree(mirror), userTree(data));
});

test('the mirror needs its marker file and, unless allowed, another disk: an unmounted mount point is unreachable', { skip }, async () => {
  const data = tempDir();
  const mirror = tempDir('store-mirror-'); // A mount point whose network drive is not mounted: an empty local folder.
  let store = await launch({ data, mirror });
  await create(store, 'Unmounted');
  const down = await until(async () => {
    const { mirror: state } = await status(store);
    return state.state === 'unreachable' && state;
  }, 'unreachable without the marker');
  assert.match(down.lastError, /\.idea-foundry-mirror/);
  assert.deepEqual(readdirSync(mirror), [], 'nothing is written into a folder without the marker');
  assert.equal((await listed(store))[0].mirrored, false);
  markMirror(mirror);
  await settled(store);
  assert.ok(existsSync(join(mirror, 'Projects', 'Unmounted', 'Unmounted.foundry.json')));
  await store.kill();

  // On the same disk as --data without --mirror-same-device: refused the same way.
  store = await launch({ data, mirror, sameDevice: false });
  const same = await until(async () => {
    const { mirror: state } = await status(store);
    return state.state === 'unreachable' && state;
  }, 'unreachable on the same disk');
  assert.match(same.lastError, /same disk as --data/);
});

test('a project folder moved or removed by hand while running fails that project only; status says which', { skip }, async () => {
  const data = tempDir();
  const mirror = tempMirror();
  const store = await launch({ data, mirror });
  const moved = await create(store, 'Moved');
  const removed = await create(store, 'Removed');
  const fine = await create(store, 'Fine');
  await settled(store);
  renameSync(join(data, 'Projects', 'Moved'), join(data, 'Projects', 'Moved by hand'));
  rmSync(join(data, 'Projects', 'Removed'), { recursive: true });
  await post(store, '/api/store/mirror/reconcile');
  assert.equal((await save(store, fine.id, 1, project('fine 2'))).status, 201);
  await until(() => existsSync(join(mirror, 'Projects', 'Fine', 'Fine.foundry.json'))
    && readFileSync(join(mirror, 'Projects', 'Fine', 'Fine.foundry.json')).equals(project('fine 2')), 'the other project to be copied');
  const state = await until(async () => {
    const value = await status(store);
    return value.problems.filter((p) => p.kind === 'mirror').length === 2 && value;
  }, 'both failures reported');
  assert.deepEqual(state.problems.filter((p) => p.kind === 'mirror').map((p) => p.project).sort(), [moved.id, removed.id].sort());
  assert.notEqual(state.mirror.state, 'ok');
  const projects = await listed(store);
  assert.equal(projects.find((p) => p.id === fine.id).mirrored, true);
  for (const id of [moved.id, removed.id]) {
    assert.equal(projects.find((p) => p.id === id).mirrored, false);
    assert.match(projects.find((p) => p.id === id).problem, /moved or removed by hand/);
  }
  // The mirror keeps what it had of both.
  assert.ok(existsSync(join(mirror, 'Projects', 'Moved', 'Moved.foundry.json')));
  assert.ok(existsSync(join(mirror, 'Projects', 'Removed', 'Removed.foundry.json')));
});

test('a missing or damaged store file does not stop the rest of its project from being copied', { skip }, async () => {
  const data = tempDir();
  const mirror = tempMirror();
  unmarkMirror(mirror);
  const store = await launch({ data, mirror });
  const made = await create(store, 'Partly');
  for (let n = 1; n <= 2; n += 1) assert.equal((await save(store, made.id, n, project(`partly ${n + 1}`))).status, 201);
  await call(store.port, 'PUT', `/api/store/projects/${made.id}/exports/a.stl`, { body: 'solid a' });
  await call(store.port, 'PUT', `/api/store/projects/${made.id}/exports/b.stl`, { body: 'solid b' });
  const other = await create(store, 'Whole');
  // Before the mirror is back: save 1's file is lost from the store, and export a.stl changes behind its record.
  const record = JSON.parse(readFileSync(join(data, 'Projects', 'Partly', '.store', 'project.json')));
  unlinkSync(join(data, 'Projects', 'Partly', 'Earlier Saves', record.saves[0].file));
  writeFileSync(join(data, 'Projects', 'Partly', 'Exports', 'a.stl'), 'solid A');
  markMirror(mirror);
  const folder = join(mirror, 'Projects', 'Partly');
  await until(() => existsSync(join(folder, 'Partly.foundry.json')), 'the latest file');
  const state = await until(async () => {
    const value = await status(store);
    return value.problems.some((p) => p.kind === 'damaged-export') && value;
  }, 'the damage reported');
  assert.deepEqual(readFileSync(join(folder, 'Partly.foundry.json')), project('partly 3'));
  assert.deepEqual(Object.keys(tree(join(folder, 'Earlier Saves'))).sort(), [record.saves[1].file, record.saves[2].file].sort());
  assert.deepEqual(readFileSync(join(folder, 'Exports', 'b.stl')), Buffer.from('solid b'));
  assert.ok(!existsSync(join(folder, 'Exports', 'a.stl')), 'a file that does not match its record is not copied');
  assert.equal(JSON.parse(readFileSync(join(folder, '.store', 'project.json'))).saves.length, 3, 'the record is copied');
  assert.ok(state.problems.some((p) => p.kind === 'damaged-save' && p.project === made.id), JSON.stringify(state.problems));
  assert.notEqual(state.mirror.state, 'ok');
  const projects = await listed(store);
  assert.equal(projects.find((p) => p.id === made.id).mirrored, false);
  await until(async () => (await listed(store)).find((p) => p.id === other.id).mirrored, 'the other project');
});

test('a deep reconcile checks the store\'s own saves against their hashes and reports, changing nothing', { skip }, async () => {
  const data = tempDir();
  const mirror = tempMirror();
  const store = await launch({ data, mirror });
  const made = await create(store, 'Verify');
  assert.equal((await save(store, made.id, 1, project('verify 2'))).status, 201);
  await settled(store);
  const record = JSON.parse(readFileSync(join(data, 'Projects', 'Verify', '.store', 'project.json')));
  const first = join(data, 'Projects', 'Verify', 'Earlier Saves', record.saves[0].file);
  const bytes = readFileSync(first);
  bytes[bytes.length - 4] ^= 1; // Same size: only a hash shows it.
  writeFileSync(first, bytes);
  const dataBefore = tree(join(data, 'Projects'));
  const mirrorBefore = tree(mirror);
  const before = (await status(store)).mirror.lastReconcile.at;
  await post(store, '/api/store/mirror/reconcile', { deep: true });
  const state = await until(async () => {
    const value = await status(store);
    return value.mirror.lastReconcile.at !== before && value;
  }, 'the deep reconcile');
  assert.ok(state.problems.some((p) => p.kind === 'damaged-save' && p.project === made.id && /recorded sha256/.test(p.detail)),
    JSON.stringify(state.problems));
  assert.deepEqual(tree(join(data, 'Projects')), dataBefore, 'the store is not changed');
  assert.deepEqual(tree(mirror), mirrorBefore, 'the mirror keeps its good copy');
});

test('a mirror thread that stops is restarted and a failing copy-record write shows as error; both recover', { skip }, async () => {
  const data = tempDir();
  const mirror = tempMirror();
  const fault = faults();
  fault.on('mirror-die');
  const store = await launch({ data, mirror, env: fault.env });
  const dead = await until(async () => {
    const { mirror: state } = await status(store);
    return state.state === 'error' && state;
  }, 'the error state');
  assert.match(dead.lastError, /copy thread/);
  assert.ok((await status(store)).problems.some((p) => p.kind === 'mirror-worker'));
  fault.off('mirror-die');
  const made = await create(store, 'Revived');
  await settled(store);
  assert.ok(existsSync(join(mirror, 'Projects', 'Revived', 'Revived.foundry.json')));

  fault.on('mirror-state');
  assert.equal((await save(store, made.id, 1, project('revived 2'))).status, 201);
  const failing = await until(async () => {
    const { mirror: state } = await status(store);
    return state.state === 'error' && state;
  }, 'the error state');
  assert.match(failing.lastError, /copy records/);
  await until(() => readFileSync(join(mirror, 'Projects', 'Revived', 'Revived.foundry.json')).equals(project('revived 2')), 'the copy');
  fault.off('mirror-state');
  await settled(store);
  assert.deepEqual((await status(store)).problems, []);
});
