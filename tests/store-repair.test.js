// deploy/store.py start-up repair and commit safety: start-up never deletes or overwrites project content it
// cannot account for (a whole unlisted save numbered after the record's latest is adopted, anything else is set
// aside into .store/displaced/), a save never replaces an existing file, an uncertain commit keeps everything,
// steps after a commit never fail the request, free space is checked while a gzip body grows, a file whose size
// is not its record's is not served, odd folders and records are skipped and reported, drafts of never-saved
// projects never expire, and too many long polls are told when to retry. Test-only faults simulate a disk that
// refuses hard links, fails an fsync, or is nearly full.
import assert from 'node:assert/strict';
import { appendFileSync, cpSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, truncateSync, unlinkSync, utimesSync, writeFileSync } from 'node:fs';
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
  const store = await startStore({ ...options, env: { FOUNDRY_STORE_TEST_TIMING: 'retry=0.1,retry_max=0.3,watchdog=5', ...options.env } });
  running.push(store);
  return store;
}
const enc = encodeURIComponent;
async function create(store, name, body = project(name), headers = {}) {
  const res = await call(store.port, 'POST', '/api/store/projects', { headers: { 'X-Foundry-Name': enc(name), ...headers }, body });
  assert.equal(res.status, 201, res.body.toString());
  return res.json();
}
const save = (store, id, base, body, headers = {}) => call(store.port, 'PUT', `/api/store/projects/${id}`, {
  headers: { 'X-Foundry-Base-Save': String(base), ...headers }, body,
});
async function getJson(store, path) {
  const res = await call(store.port, 'GET', path);
  assert.equal(res.status, 200, `${path}: ${res.body}`);
  return res.json();
}
const status = (store) => getJson(store, '/api/store/status');
const saves = async (store, id) => (await getJson(store, `/api/store/projects/${id}/saves`)).saves;
const recordOf = (data, folder) => JSON.parse(readFileSync(join(data, 'Projects', folder, '.store', 'project.json')));
const writeRecord = (data, folder, record) => writeFileSync(join(data, 'Projects', folder, '.store', 'project.json'), JSON.stringify(record));
// Project content only: the records (.store/project.json) are the store's own, rewritten by design.
const hashes = (dir) => new Set(Object.entries(tree(dir)).filter(([name]) => !name.endsWith('.store/project.json')
  && name !== '.store/lock' && !name.startsWith('.store/mirror')).map(([, hash]) => hash));
// Every file's content that was under dir before is still somewhere under it (moved aside at most).
function assertNothingLost(before, dir, what) {
  const after = hashes(dir);
  const files = tree(dir);
  for (const hash of before) assert.ok(after.has(hash), `${what}: a file's content disappeared: ${hash} ${Object.keys(files)}`);
}
// The local time the store puts in file names.
const stampOf = (date) => {
  const pad = (n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}.${pad(date.getMinutes())}`;
};

test('start-up adopts whole unlisted saves and an unrecorded latest file, sets aside the rest, and deletes nothing', { skip }, async () => {
  const data = tempDir();
  let store = await launch({ data });
  const stale = await create(store, 'Stale');
  for (let n = 1; n <= 3; n += 1) assert.equal((await save(store, stale.id, n, project(`stale ${n + 1}`, 500))).status, 201);
  const stray = await create(store, 'Stray');
  assert.equal((await save(store, stray.id, 1, project('stray 2'))).status, 201);
  const edited = await create(store, 'Edited');
  const garbage = await create(store, 'Garbage');
  assert.equal((await save(store, garbage.id, 1, project('garbage 2'))).status, 201);
  await store.kill();

  // A restored or hand-fixed project.json that lists only the first two of four saves.
  const record = recordOf(data, 'Stale');
  writeRecord(data, 'Stale', { ...record, saves: record.saves.slice(0, 2) });
  // A file put in Earlier Saves by hand with a save's name, a truncated "next save", and a file of one's own.
  const strayDir = join(data, 'Projects', 'Stray', 'Earlier Saves');
  writeFileSync(join(strayDir, 'Stray - save 0001 - 2020-01-01 00.00.foundry.json'), project('an old copy'));
  writeFileSync(join(strayDir, 'Stray - save 0003 - 2020-01-01 00.00.foundry.json'), project('cut off').subarray(0, 30));
  writeFileSync(join(strayDir, 'notes.txt'), 'my notes');
  // The latest file replaced by hand (as an editor saves: a new file under the name, not a write into the hard
  // link, which would change the save as well): once with a whole project body, once with something else.
  const replace = (path, body) => { unlinkSync(path); writeFileSync(path, body); };
  replace(join(data, 'Projects', 'Edited', 'Edited.foundry.json'), project('edited by hand'));
  replace(join(data, 'Projects', 'Garbage', 'Garbage.foundry.json'), 'not a project');
  const before = hashes(join(data, 'Projects'));

  store = await launch({ data });
  assertNothingLost(before, data, 'start-up');

  // The stale record: saves 3 and 4 were on disk, whole, and numbered right after it: adopted.
  const staleSaves = await saves(store, stale.id);
  assert.deepEqual(staleSaves.map((s) => [s.save, s.recovered ?? false]), [[1, false], [2, false], [3, true], [4, true]]);
  for (let n = 2; n <= 4; n += 1) {
    assert.deepEqual((await call(store.port, 'GET', `/api/store/projects/${stale.id}/saves/${n}`)).body, project(`stale ${n}`, 500));
  }
  assert.deepEqual(readFileSync(join(data, 'Projects', 'Stale', 'Stale.foundry.json')), project('stale 4', 500));
  assert.equal((await save(store, stale.id, 4, project('stale 5'))).json().save, 5, 'saving goes on from the adopted save');

  // The stray files: set aside (not deleted) and reported; the file of one's own is left where it is.
  assert.deepEqual((await saves(store, stray.id)).map((s) => s.save), [1, 2]);
  assert.deepEqual(readdirSync(strayDir).filter((name) => name.includes('2020')), []);
  assert.equal(readFileSync(join(strayDir, 'notes.txt'), 'utf8'), 'my notes');
  const displacedRoot = join(data, '.store', 'displaced');
  const displaced = Object.keys(tree(displacedRoot));
  for (const name of ['Stray - save 0001 - 2020-01-01 00.00.foundry.json', 'Stray - save 0003 - 2020-01-01 00.00.foundry.json']) {
    assert.ok(displaced.some((path) => path.endsWith(`/Projects/Stray/Earlier Saves/${name}`)), `${name} set aside: ${displaced}`);
  }

  // The latest file edited by hand into another project body: adopted as the next save. Anything else: set aside.
  assert.deepEqual((await saves(store, edited.id)).map((s) => [s.save, s.recovered ?? false]), [[1, false], [2, true]]);
  assert.deepEqual((await call(store.port, 'GET', `/api/store/projects/${edited.id}`)).body, project('edited by hand'));
  assert.deepEqual((await call(store.port, 'GET', `/api/store/projects/${edited.id}/saves/1`)).body, project('Edited'));
  assert.deepEqual((await saves(store, garbage.id)).map((s) => s.save), [1, 2]);
  assert.deepEqual(readFileSync(join(data, 'Projects', 'Garbage', 'Garbage.foundry.json')), project('garbage 2'));
  assert.ok(displaced.some((path) => path.endsWith('/Projects/Garbage/Garbage.foundry.json')));

  const { problems } = await status(store);
  const kinds = (id) => problems.filter((p) => p.project === id).map((p) => p.kind).sort();
  assert.deepEqual(kinds(stale.id), ['recovered']);
  assert.deepEqual(kinds(stray.id), ['displaced', 'unknown-file']);
  assert.equal(problems.find((p) => p.project === stray.id && p.kind === 'displaced').count, 2, 'grouped, with a count');
  assert.deepEqual(kinds(edited.id), ['recovered']);
  assert.deepEqual(kinds(garbage.id), ['displaced']);
  const listed = (await getJson(store, '/api/store/projects')).projects;
  assert.match(listed.find((p) => p.id === stray.id).problem, /moved to \.store\/displaced\//);
  assert.equal(listed.find((p) => p.id === stale.id).problem, null, 'a recovered save is not a problem of the project');

  // A second start finds nothing more to do, and still deletes nothing.
  await store.kill();
  const again = hashes(data);
  store = await launch({ data });
  assertNothingLost(again, data, 'second start-up');
  assert.deepEqual((await status(store)).problems.filter((p) => p.kind !== 'unknown-file'), []);
});

test('a save file lost by hand is put back from the latest file that still holds it', { skip }, async () => {
  const data = tempDir();
  let store = await launch({ data });
  const made = await create(store, 'Lost');
  assert.equal((await save(store, made.id, 1, project('lost 2'))).status, 201);
  await store.kill();
  const record = recordOf(data, 'Lost');
  unlinkSync(join(data, 'Projects', 'Lost', 'Earlier Saves', record.saves[1].file));
  store = await launch({ data });
  assert.deepEqual((await saves(store, made.id)).map((s) => [s.save, s.recovered ?? false]), [[1, false], [2, false]]);
  assert.deepEqual((await call(store.port, 'GET', `/api/store/projects/${made.id}/saves/2`)).body, project('lost 2'));
  assert.deepEqual(readFileSync(join(data, 'Projects', 'Lost', 'Earlier Saves', record.saves[1].file)), project('lost 2'));
  assert.ok((await status(store)).problems.some((p) => p.kind === 'recovered' && /restored from the latest file/.test(p.detail)));
});

test('a save never replaces a file that is already at its name', { skip }, async () => {
  const data = tempDir();
  const store = await launch({ data });
  const made = await create(store, 'Clash');
  const folder = join(data, 'Projects', 'Clash', 'Earlier Saves');
  // The names save 2 can get now and a minute from now, taken by files a person put there.
  const now = new Date();
  const taken = [now, new Date(now.getTime() + 60000)].map((date) => `Clash - save 0002 - ${stampOf(date)}.foundry.json`);
  for (const name of taken) writeFileSync(join(folder, name), 'a person put this here');
  const res = await save(store, made.id, 1, project('clash 2'));
  assert.equal(res.status, 201);
  for (const name of taken) assert.equal(readFileSync(join(folder, name), 'utf8'), 'a person put this here');
  const record = recordOf(data, 'Clash');
  assert.match(record.saves[1].file, /^Clash - save 0002 - .* \(2\)\.foundry\.json$/);
  assert.deepEqual((await call(store.port, 'GET', `/api/store/projects/${made.id}/saves/2`)).body, project('clash 2'));
  assert.deepEqual(readFileSync(join(data, 'Projects', 'Clash', 'Clash.foundry.json')), project('clash 2'));
});

test('where hard links are refused, creates, saves, duplicates, renames and restarts still work with copies', { skip }, async () => {
  const data = tempDir();
  const fault = faults();
  fault.on('link');
  let store = await launch({ data, env: fault.env });
  const made = await create(store, 'Copies');
  assert.equal((await save(store, made.id, 1, project('copies 2'))).status, 201);
  const dup = (await call(store.port, 'POST', `/api/store/projects/${made.id}/duplicate`, { body: JSON.stringify({ name: 'Copy' }) })).json();
  assert.equal((await call(store.port, 'POST', `/api/store/projects/${made.id}/rename`, { body: JSON.stringify({ name: 'Copied' }) })).status, 200);
  const folder = join(data, 'Projects', 'Copied');
  const record = recordOf(data, 'Copied');
  const latest = statSync(join(folder, 'Copied.foundry.json'));
  const saveFile = statSync(join(folder, 'Earlier Saves', record.saves[1].file));
  assert.notEqual(latest.ino, saveFile.ino, 'the latest file is a copy, not a hard link');
  assert.deepEqual(readFileSync(join(folder, 'Copied.foundry.json')), project('copies 2'));
  assert.ok(!existsSync(join(folder, 'Copies.foundry.json')));
  assert.deepEqual((await call(store.port, 'GET', `/api/store/projects/${dup.id}`)).body, project('copies 2'));
  await store.kill();
  const before = tree(join(data, 'Projects'));
  store = await launch({ data, env: fault.env });
  assert.deepEqual((await saves(store, made.id)).map((s) => s.save), [1, 2]);
  assert.deepEqual(tree(join(data, 'Projects')), before, 'a copy that holds the latest save is accounted for: nothing moves');
  assert.deepEqual((await status(store)).problems, []);
});

test('507 when an upload would leave under 256 MB free, also for a gzip body that grows past its Content-Length', { skip }, async () => {
  const data = tempDir();
  const fault = faults();
  const store = await launch({ data, env: fault.env });
  const made = await create(store, 'Full');
  fault.on('free', String(256 * 1024 * 1024 + 4 * 1024 * 1024));
  assert.equal((await status(store)).data.freeBytes, 260 * 1024 * 1024);
  const plain = await save(store, made.id, 1, project('too big', 5 * 1024 * 1024));
  assert.equal(plain.status, 507);
  const bomb = gzipSync(project('grows', 20 * 1024 * 1024));
  assert.ok(bomb.length < 1024 * 1024);
  const zipped = await save(store, made.id, 1, bomb, { 'Content-Encoding': 'gzip' });
  assert.equal(zipped.status, 507, zipped.body.toString());
  assert.match(zipped.json().error, /disk is full/);
  assert.deepEqual(readdirSync(join(data, '.store', 'tmp')), [], 'the partial upload is removed');
  assert.equal((await save(store, made.id, 1, project('fits'))).status, 201);
  fault.off('free');
  assert.deepEqual((await saves(store, made.id)).map((s) => s.save), [1, 2]);
});

test('a commit the disk does not confirm keeps the save, marks the project stuck, and start-up settles it', { skip }, async () => {
  const data = tempDir();
  const fault = faults();
  let store = await launch({ data, env: fault.env });
  const made = await create(store, 'Unsure');
  const other = await create(store, 'Other');
  fault.on('record-dirsync');
  const res = await save(store, made.id, 1, project('unsure 2'));
  assert.equal(res.status, 500);
  assert.equal(res.json().uncertain, true);
  fault.off('record-dirsync');
  const record = recordOf(data, 'Unsure');
  assert.equal(record.saves.length, 2, 'project.json listing the save is in place');
  assert.ok(existsSync(join(data, 'Projects', 'Unsure', 'Earlier Saves', record.saves[1].file)), 'the save file is kept');
  assert.equal((await call(store.port, 'GET', `/api/store/projects/${made.id}`)).status, 503);
  assert.equal((await save(store, made.id, 1, project('unsure 3'))).status, 503);
  assert.equal((await save(store, other.id, 1, project('other 2'))).status, 201, 'other projects are unaffected');
  const { problems } = await status(store);
  assert.ok(problems.some((p) => p.kind === 'stuck' && p.project === made.id));
  assert.match((await getJson(store, '/api/store/projects')).projects.find((p) => p.id === made.id).problem, /restart/);
  await store.kill();
  store = await launch({ data, env: fault.env });
  assert.deepEqual((await call(store.port, 'GET', `/api/store/projects/${made.id}`)).body, project('unsure 2'));
  assert.deepEqual((await saves(store, made.id)).map((s) => s.save), [1, 2]);
});

test('steps after a commit that fail (the draft, the mirror journal) never fail the save or skip the feed and the copy', { skip }, async () => {
  const data = tempDir();
  const mirror = tempMirror();
  const fault = faults();
  const store = await launch({ data, mirror, env: fault.env });
  const made = await create(store, 'After');
  const draft = await call(store.port, 'PUT', `/api/store/projects/${made.id}/drafts/session-after`, { body: project('draft') });
  assert.equal(draft.status, 200);
  const { cursor } = await getJson(store, '/api/store/changes');
  // Let the mirror empty its queue first, so this save writes a fresh journal entry.
  for (let i = 0; i < 600 && (await status(store)).mirror.pending; i += 1) await delay(50);
  fault.on('drop-draft');
  fault.on('mirror-journal');
  const res = await save(store, made.id, 1, project('after 2'), { 'X-Foundry-Session': 'session-after' });
  assert.equal(res.status, 201, res.body.toString());
  fault.off('drop-draft');
  fault.off('mirror-journal');
  const feed = await getJson(store, `/api/store/changes?since=${cursor}`);
  assert.deepEqual(feed.changes.map((c) => [c.kind, c.save]), [['saved', 2]]);
  const copied = join(mirror, 'Projects', 'After', 'After.foundry.json');
  for (let i = 0; i < 600 && !(existsSync(copied) && readFileSync(copied).equals(project('after 2'))); i += 1) await delay(50);
  assert.deepEqual(readFileSync(copied), project('after 2'), 'the copy still happens');
  const kinds = (await status(store)).problems.map((p) => p.kind);
  assert.ok(kinds.includes('after-commit'), kinds.join());
  assert.ok(kinds.includes('mirror-journal'), kinds.join());
});

test('a corrupt or hand-edited record, a duplicate id and a folder name that is not UTF-8 are skipped and reported', { skip }, async () => {
  const data = tempDir();
  let store = await launch({ data });
  const good = await create(store, 'Good');
  await create(store, 'Corrupt');
  await create(store, 'Edited');
  await store.kill();
  writeFileSync(join(data, 'Projects', 'Corrupt', '.store', 'project.json'), '{"format": "idea-foundry-store-project", "ver');
  const edited = recordOf(data, 'Edited');
  edited.saves[0].savedAt = 'yesterday';
  writeRecord(data, 'Edited', edited);
  cpSync(join(data, 'Projects', 'Good'), join(data, 'Projects', 'Good copy'), { recursive: true });
  const projectsDir = Buffer.from(join(data, 'Projects'));
  const oddName = Buffer.concat([projectsDir, Buffer.from('/Odd \xff name', 'latin1')]);
  mkdirSync(oddName);
  writeFileSync(Buffer.concat([oddName, Buffer.from('/inside.txt')]), 'kept');
  const folders = ['Corrupt', 'Edited', 'Good copy'];
  const before = folders.map((name) => tree(join(data, 'Projects', name)));

  store = await launch({ data });
  const listed = await call(store.port, 'GET', '/api/store/projects');
  assert.equal(listed.status, 200);
  assert.deepEqual(listed.json().projects.map((p) => p.id), [good.id]);
  const skipped = (await status(store)).problems.filter((p) => p.kind === 'skipped');
  assert.deepEqual(skipped.map((p) => p.folder).sort(), ['Projects/Corrupt', 'Projects/Edited', 'Projects/Good copy', 'Projects/Odd \\xff name']);
  assert.match(skipped.find((p) => p.folder === 'Projects/Edited').detail, /savedAt/);
  assert.match(skipped.find((p) => p.folder === 'Projects/Good copy').detail, /already at Projects\/Good/);
  assert.deepEqual(folders.map((name) => tree(join(data, 'Projects', name))), before, 'skipped folders are left untouched');
  assert.equal(readFileSync(Buffer.concat([oddName, Buffer.from('/inside.txt')]), 'utf8'), 'kept');
});

test('a body whose size on disk is not its record\'s is not served; the damage is reported', { skip }, async () => {
  const data = tempDir();
  const store = await launch({ data });
  const made = await create(store, 'Damaged');
  assert.equal((await save(store, made.id, 1, project('damaged 2'))).status, 201);
  const record = recordOf(data, 'Damaged');
  appendFileSync(join(data, 'Projects', 'Damaged', 'Earlier Saves', record.saves[0].file), ' extra');
  const res = await call(store.port, 'GET', `/api/store/projects/${made.id}/saves/1`);
  assert.equal(res.status, 500);
  assert.match(res.json().error, /record says/);
  assert.equal((await call(store.port, 'GET', `/api/store/projects/${made.id}`)).status, 200, 'the latest save is fine');
  const { problems } = await status(store);
  assert.ok(problems.some((p) => p.kind === 'damaged-save' && p.project === made.id));
  assert.match((await getJson(store, '/api/store/projects')).projects[0].problem, /save 1/);
  // A truncated export is refused the same way.
  await call(store.port, 'PUT', `/api/store/projects/${made.id}/exports/part.stl`, { body: 'solid part endsolid' });
  truncateSync(join(data, 'Projects', 'Damaged', 'Exports', 'part.stl'), 5);
  assert.equal((await call(store.port, 'GET', `/api/store/projects/${made.id}/exports/part.stl`)).status, 500);
});

test('drafts of never-saved projects never expire; expired drafts of saved projects are set aside; an identical save drops the draft', { skip }, async () => {
  const data = tempDir();
  let store = await launch({ data });
  const made = await create(store, 'Drafty');
  const put = (path, body) => call(store.port, 'PUT', path, { body });
  assert.equal((await put('/api/store/drafts/unsaved-old', project('only copy'))).status, 200);
  assert.equal((await put(`/api/store/projects/${made.id}/drafts/session-old`, project('old draft'))).status, 200);
  const old = Date.now() / 1000 - 90 * 86400;
  for (const key of ['unsaved', made.id]) {
    const folder = join(data, '.store', 'drafts', key);
    for (const name of readdirSync(folder)) utimesSync(join(folder, name), old, old);
  }
  await store.kill();
  store = await launch({ data });
  assert.deepEqual((await getJson(store, '/api/store/drafts')).drafts.map((d) => d.session), ['unsaved-old']);
  assert.deepEqual((await call(store.port, 'GET', '/api/store/drafts/unsaved-old')).body, project('only copy'));
  assert.deepEqual((await getJson(store, `/api/store/projects/${made.id}/drafts`)).drafts, []);
  const aside = tree(join(data, '.store', 'displaced'));
  assert.ok(Object.values(aside).includes(sha256(project('old draft'))), 'the expired draft is set aside, not deleted');

  // A save whose body equals the latest save is a successful save: it drops that session's draft too.
  assert.equal((await put(`/api/store/projects/${made.id}/drafts/session-same`, project('Drafty'))).status, 200);
  const same = await save(store, made.id, 1, project('Drafty'), { 'X-Foundry-Session': 'session-same' });
  assert.equal(same.status, 200);
  assert.equal(same.json().unchanged, true);
  assert.deepEqual((await getJson(store, `/api/store/projects/${made.id}/drafts`)).drafts, []);
});

test('past 32 waiting long polls, a long poll answers at once with retryAfter and Retry-After', { skip }, async () => {
  const data = tempDir();
  const store = await launch({ data });
  const { cursor } = await getJson(store, '/api/store/changes');
  // 40 long polls at once, in any order: 32 wait, and the other 8 answer at once (no fixed sleep to guess when
  // the 32 are in, and no probe that could take one of their places).
  const started = Date.now();
  const answered = [];
  const polls = Array.from({ length: 40 }, () => call(store.port, 'GET', `/api/store/changes?since=${cursor}&wait=20`)
    .then((res) => { answered.push({ res, ms: Date.now() - started }); return res; }));
  const end = Date.now() + 15000;
  while (answered.length < 8 && Date.now() < end) await delay(20);
  assert.equal(answered.length, 8, 'exactly the 8 past the limit answer before any change');
  for (const { res, ms } of answered) {
    assert.ok(ms < 15000, `answered at once (${ms} ms), not after its 20 s wait`);
    assert.equal(res.status, 200);
    assert.equal(res.json().retryAfter, 2);
    assert.equal(res.headers['retry-after'], '2');
    assert.deepEqual(res.json().changes, []);
  }
  await create(store, 'Wake');
  const woke = (await Promise.all(polls)).filter((res) => res.json().retryAfter === undefined);
  assert.equal(woke.length, 32);
  assert.ok(woke.every((res) => res.json().changes.length === 1), 'the 32 that waited are woken by the change');
});
