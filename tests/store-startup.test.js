// deploy/store.py start-up, second round: a failure part way through repair never leaves the service serving a
// record older than the one on disk (it reads it again, or holds the project); Mac and Windows droppings are
// never adopted, displaced or counted, and a save-like name that cannot be recorded is left alone; only real
// export names are recorded; an interrupted move that cannot be finished holds its project, and one older than
// the project's newest save is cancelled, not replayed; bytes of a listed save are never adopted as a newer save
// and put a missing or damaged save back instead; a large body is checked whole before it is adopted; of two
// folders with one id the newer is served; a file changed in place is reported; serious problems are never
// crowded out. Test-only faults (FOUNDRY_STORE_TEST_FAULTS) make single steps of repair fail.
import assert from 'node:assert/strict';
import { appendFileSync, cpSync, existsSync, mkdirSync, readFileSync, unlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { call, faults, noPython, project, removeTempDirs, sha256, startStore, tempDir, tree } from './store-helpers.js';

const skip = noPython;
const running = [];
after(async () => {
  await Promise.all(running.splice(0).map((store) => store.kill()));
  removeTempDirs();
});

async function launch(options) {
  const store = await startStore({ ...options, env: { FOUNDRY_STORE_TEST_TIMING: `retry=0.1,retry_max=0.3,watchdog=5${options.timing ?? ''}`, ...options.env } });
  running.push(store);
  return store;
}
async function create(store, name, body = project(name)) {
  const res = await call(store.port, 'POST', '/api/store/projects', { headers: { 'X-Foundry-Name': encodeURIComponent(name) }, body });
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
const folderOf = (data, name) => join(data, 'Projects', name);
const recordOf = (data, name) => JSON.parse(readFileSync(join(folderOf(data, name), '.store', 'project.json')));
const writeRecord = (data, name, record) => writeFileSync(join(folderOf(data, name), '.store', 'project.json'), JSON.stringify(record));
const savePath = (data, name, entry) => join(folderOf(data, name), 'Earlier Saves', entry.file);
const displacedFiles = (data) => (existsSync(join(data, '.store', 'displaced')) ? Object.keys(tree(join(data, '.store', 'displaced'))) : []);
// Each file content under dir.
const contents = (dir) => new Set(Object.values(tree(dir)));
function assertNoRoots(value, ...roots) {
  const text = JSON.stringify(value);
  for (const root of roots) assert.ok(!text.includes(root), `a host path in ${text}`);
}

// A project whose record lists save 1 while the file of save 2 is in Earlier Saves: start-up adopts save 2.
async function withUnlistedSave(name, extra = () => {}) {
  const data = tempDir();
  const store = await launch({ data });
  const made = await create(store, name);
  assert.equal((await save(store, made.id, 1, project(`${name} 2`))).status, 201);
  await store.kill();
  const record = recordOf(data, name);
  writeRecord(data, name, { ...record, saves: record.saves.slice(0, 1) });
  extra(data, record);
  return { data, id: made.id };
}

test('a failure at any step of start-up repair after an adoption serves the record on disk, never the one before repair', { skip }, async () => {
  const steps = {
    'repair-latest': () => {},
    'repair-exports': (data) => {
      mkdirSync(join(folderOf(data, 'Step'), 'Exports'), { recursive: true });
      writeFileSync(join(folderOf(data, 'Step'), 'Exports', 'new.stl'), 'solid new');
    },
    'repair-ensure-latest': () => {},
    'repair-displace': (data) => { // A latest file that is not a project body: set aside after the adoption.
      const latest = join(folderOf(data, 'Step'), 'Step.foundry.json');
      unlinkSync(latest);
      writeFileSync(latest, 'not a project');
    },
  };
  for (const [step, prepare] of Object.entries(steps)) {
    const { data, id } = await withUnlistedSave('Step');
    prepare(data);
    const fault = faults();
    fault.on(step);
    let store = await launch({ data, env: fault.env });
    assert.deepEqual((await saves(store, id)).map((s) => [s.save, s.recovered ?? false]), [[1, false], [2, true]], step);
    const { problems } = await status(store);
    const unchecked = problems.find((p) => p.kind === 'unchecked' && p.project === id);
    assert.ok(unchecked, `${step}: ${JSON.stringify(problems)}`);
    assert.match(unchecked.detail, /test fault/);
    assertNoRoots(problems, data);
    const next = await save(store, id, 2, project('Step 3'));
    assert.equal(next.status, 201, `${step}: ${next.body}`);
    assert.deepEqual(recordOf(data, 'Step').saves.map((s) => s.save), [1, 2, 3], step);
    await store.kill();
    store = await launch({ data });
    assert.deepEqual((await saves(store, id)).map((s) => s.save), [1, 2, 3], `${step}: the adopted save is kept`);
    assert.ok(!displacedFiles(data).some((path) => path.includes('Earlier Saves')), `${step}: no save was set aside: ${displacedFiles(data)}`);
    await store.kill();
  }
});

test('when the record cannot even be read again, the project is held: writes 503, its saves readable, listed in problems', { skip }, async () => {
  const { data, id } = await withUnlistedSave('Held');
  const fault = faults();
  fault.on('repair-latest');
  fault.on('repair-reload');
  let store = await launch({ data, env: fault.env });
  assert.equal((await call(store.port, 'GET', `/api/store/projects/${id}`)).status, 503);
  assert.equal((await call(store.port, 'GET', `/api/store/projects/${id}/saves`)).status, 503);
  assert.deepEqual((await call(store.port, 'GET', `/api/store/projects/${id}/saves/1`)).body, project('Held'));
  assert.equal((await save(store, id, 2, project('Held 3'))).status, 503);
  const { problems } = await status(store);
  const stuck = problems.find((p) => p.kind === 'stuck' && p.project === id);
  assert.match(stuck?.detail ?? '', /nor read its record again/);
  assertNoRoots(problems, data);
  assert.match((await getJson(store, '/api/store/projects')).projects.find((p) => p.id === id).problem, /restart/);
  await store.kill();
  store = await launch({ data });
  assert.deepEqual((await saves(store, id)).map((s) => s.save), [1, 2]);
});

test('an uncertain commit whose record did not land is adopted at the next start', { skip }, async () => {
  const data = tempDir();
  const fault = faults();
  let store = await launch({ data, env: fault.env });
  const made = await create(store, 'Unsure');
  const before = readFileSync(join(folderOf(data, 'Unsure'), '.store', 'project.json'));
  fault.on('record-dirsync');
  const res = await save(store, made.id, 1, project('unsure 2'));
  assert.equal(res.status, 500);
  assert.equal(res.json().uncertain, true);
  await store.kill();
  // The folder was never fsynced: after the crash the old project.json is back, the save file is there.
  writeFileSync(join(folderOf(data, 'Unsure'), '.store', 'project.json'), before);
  fault.off('record-dirsync');
  store = await launch({ data });
  assert.deepEqual((await saves(store, made.id)).map((s) => [s.save, s.recovered ?? false]), [[1, false], [2, true]]);
  assert.deepEqual((await call(store.port, 'GET', `/api/store/projects/${made.id}`)).body, project('unsure 2'));
  assert.equal((await save(store, made.id, 2, project('unsure 3'))).status, 201);
});

test('droppings from a Mac or Windows are never adopted, displaced or counted; save-like names that cannot be recorded are left', { skip }, async () => {
  const { data, id } = await withUnlistedSave('Mac', (dir, record) => {
    const saves = join(folderOf(dir, 'Mac'), 'Earlier Saves');
    // A Mac's AppleDouble twin of save 2 (same number), its folder file, and Windows' thumbnails.
    writeFileSync(join(saves, `._${record.saves[1].file}`), 'Mac resource fork');
    writeFileSync(join(saves, '.DS_Store'), 'finder');
    writeFileSync(join(saves, 'Thumbs.db'), 'thumbs');
    writeFileSync(join(saves, 'Back\\slash - save 0003 - 2026-01-01 10.00.foundry.json'), project('backslash'));
    writeFileSync(join(saves, 'Bell\x07 - save 0003 - 2026-01-01 10.00.foundry.json'), project('bell'));
  });
  const before = tree(folderOf(data, 'Mac'));
  let store = await launch({ data });
  assert.deepEqual((await saves(store, id)).map((s) => [s.save, s.recovered ?? false]), [[1, false], [2, true]], 'save 2 is adopted beside its ._ twin');
  assert.deepEqual(displacedFiles(data), [], 'nothing is set aside');
  for (const name of Object.keys(before).filter((n) => !n.endsWith('project.json'))) assert.ok(existsSync(join(folderOf(data, 'Mac'), name)), name);
  const { problems } = await status(store);
  const unknown = problems.filter((p) => p.kind === 'unknown-file');
  assert.equal(unknown.length, 1);
  assert.equal(unknown[0].count, 2, 'the two names that cannot be recorded; the droppings are not counted');
  await store.kill();
  // The next start loads the project (an adopted name that parse_record refuses would skip it).
  store = await launch({ data });
  assert.deepEqual((await saves(store, id)).map((s) => s.save), [1, 2]);
  assert.deepEqual((await status(store)).problems.filter((p) => p.kind !== 'unknown-file'), []);
});

test('only names the export rules produce are recorded as exports; droppings are ignored, the rest reported once', { skip }, async () => {
  const data = tempDir();
  let store = await launch({ data });
  const made = await create(store, 'Exp');
  assert.equal((await call(store.port, 'PUT', `/api/store/projects/${made.id}/exports/part.stl`, { body: 'solid part' })).status, 201);
  await store.kill();
  const exports = join(folderOf(data, 'Exp'), 'Exports');
  for (const name of ['.DS_Store', 'Thumbs.db', 'desktop.ini', '._part.stl', 'Part.STL', 'notes.txt', 'a:b.stl']) writeFileSync(join(exports, name), 'x');
  writeFileSync(join(exports, 'new.3mf'), 'new mesh');
  store = await launch({ data });
  assert.deepEqual((await getJson(store, `/api/store/projects/${made.id}/exports`)).exports.map((e) => e.name), ['new.3mf', 'part.stl']);
  const unknown = (await status(store)).problems.filter((p) => p.kind === 'unknown-file' && p.project === made.id);
  assert.equal(unknown.length, 1);
  assert.equal(unknown[0].count, undefined, 'one problem for the folder');
  assert.match(unknown[0].detail, /Exports\/ holds 3 file\(s\) that are not exports the store wrote \(Part\.STL, a:b\.stl, notes\.txt\)/);
  await store.kill();
  store = await launch({ data });
  assert.equal((await call(store.port, 'GET', `/api/store/projects/${made.id}`)).status, 200);
});

test('an interrupted move that cannot be finished holds its project; one older than the newest save is cancelled, not replayed', { skip }, async () => {
  const data = tempDir();
  let store = await launch({ data });
  const stale = await create(store, 'Stale');
  assert.equal((await save(store, stale.id, 1, project('stale 2'))).status, 201);
  const legacy = await create(store, 'Legacy');
  assert.equal((await save(store, legacy.id, 1, project('legacy 2'))).status, 201);
  const fresh = await create(store, 'Fresh');
  const failing = await create(store, 'Failing');
  await store.kill();
  const intents = join(data, '.store', 'intents');
  const intent = (id, name, extra) => writeFileSync(join(intents, `${id}.json`), JSON.stringify({
    kind: 'delete', id, from: `Projects/${name}`, to: `Deleted Projects/${name} - deleted 2026-01-01 10.00`, name, folder: name,
    deletedAt: '2026-01-01T10:00:00.000Z', oldLatest: `${name}.foundry.json`, ...extra,
  }));
  intent(stale.id, 'Stale', { save: 1 }); // Written when save 1 was the latest; save 2 came after.
  intent(legacy.id, 'Legacy', {}); // An intent of an earlier version, without "save": its file time decides.
  utimesSync(join(intents, `${legacy.id}.json`), new Date('2020-01-01'), new Date('2020-01-01'));
  intent(fresh.id, 'Fresh', { save: 1 });
  intent(failing.id, 'Failing', { save: 1, from: 'Projects/Nowhere' }); // Neither folder exists: it cannot be finished.

  store = await launch({ data });
  const listed = (await getJson(store, '/api/store/projects')).projects;
  assert.deepEqual(listed.map((p) => p.name).sort(), ['Failing', 'Legacy', 'Stale']);
  assert.deepEqual((await getJson(store, '/api/store/deleted')).projects.map((p) => p.name), ['Fresh'], 'a current intent is finished');
  const { problems } = await status(store);
  for (const id of [stale.id, legacy.id]) {
    const cancelled = problems.find((p) => p.kind === 'intent-cancelled' && p.project === id);
    assert.match(cancelled?.detail ?? '', /save 2 was committed after it was asked for/);
  }
  assert.ok(displacedFiles(data).some((path) => path.endsWith(`.store/intents/${stale.id}.json`)), 'the cancelled intent is kept');
  assert.ok(problems.some((p) => p.kind === 'stuck' && p.project === failing.id && /could not be finished/.test(p.detail)));
  assert.equal((await call(store.port, 'GET', `/api/store/projects/${failing.id}`)).status, 503);
  assert.equal((await save(store, failing.id, 1, project('failing 2'))).status, 503);
  assert.equal((await save(store, stale.id, 2, project('stale 3'))).status, 201, 'a cancelled intent leaves the project in use');
  assertNoRoots(problems, data);
  await store.kill();
  store = await launch({ data });
  assert.deepEqual((await getJson(store, '/api/store/deleted')).projects.map((p) => p.name), ['Fresh'], 'nothing is replayed later');
  assert.equal((await call(store.port, 'GET', `/api/store/projects/${stale.id}`)).status, 200);
});

test('bytes of a listed save are never adopted as a newer save; they put a missing or damaged save back', { skip }, async () => {
  const data = tempDir();
  let store = await launch({ data });
  const older = await create(store, 'Older', project('older 1', 300));
  assert.equal((await save(store, older.id, 1, project('older 2', 300))).status, 201);
  const gone = await create(store, 'Gone');
  for (let n = 1; n <= 2; n += 1) assert.equal((await save(store, gone.id, n, project(`gone ${n + 1}`))).status, 201);
  const again = await create(store, 'Again');
  assert.equal((await save(store, again.id, 1, project('again 2'))).status, 201);
  await store.kill();

  // Older: the latest file now holds save 1's bytes (a separate file), and save 1's own file is damaged.
  const olderRecord = recordOf(data, 'Older');
  const latest = join(folderOf(data, 'Older'), 'Older.foundry.json');
  unlinkSync(latest);
  writeFileSync(latest, project('older 1', 300));
  const damaged = Buffer.from(project('older 1', 300));
  damaged[damaged.length - 5] ^= 1;
  writeFileSync(savePath(data, 'Older', olderRecord.saves[0]), damaged);
  // Gone: save 2's file is lost, and an unlisted save-named file holds exactly its bytes.
  const goneRecord = recordOf(data, 'Gone');
  unlinkSync(savePath(data, 'Gone', goneRecord.saves[1]));
  writeFileSync(join(folderOf(data, 'Gone'), 'Earlier Saves', 'Gone - save 0009 - 2026-01-01 10.00.foundry.json'), project('gone 2'));
  // Again: an unlisted "save 3" that holds save 1's bytes.
  writeFileSync(join(folderOf(data, 'Again'), 'Earlier Saves', 'Again - save 0003 - 2026-01-01 10.00.foundry.json'), project('Again'));
  const before = contents(join(data, 'Projects'));

  store = await launch({ data });
  assert.deepEqual((await saves(store, older.id)).map((s) => s.save), [1, 2], 'not adopted as save 3');
  assert.deepEqual((await call(store.port, 'GET', `/api/store/projects/${older.id}/saves/1`)).body, project('older 1', 300));
  assert.deepEqual((await call(store.port, 'GET', `/api/store/projects/${older.id}`)).body, project('older 2', 300));
  assert.deepEqual((await saves(store, gone.id)).map((s) => s.save), [1, 2, 3]);
  assert.deepEqual((await call(store.port, 'GET', `/api/store/projects/${gone.id}/saves/2`)).body, project('gone 2'));
  assert.deepEqual((await saves(store, again.id)).map((s) => s.save), [1, 2], 'the bytes of save 1 are not adopted as save 3');
  const after = new Set([...contents(join(data, 'Projects')), ...contents(join(data, '.store', 'displaced'))]);
  for (const hash of before) assert.ok(after.has(hash), 'no content is lost (the damaged file is set aside)');
  assert.ok(after.has(sha256(damaged)));
  const { problems } = await status(store);
  const details = problems.map((p) => p.detail).join('\n');
  assert.match(details, /the file of save 1 was missing or damaged; it was restored from the latest file/);
  assert.match(details, /holds the same bytes as save 1/);
  await store.kill();
  const settledTree = tree(join(data, 'Projects'));
  store = await launch({ data });
  assert.deepEqual(tree(join(data, 'Projects')), settledTree, 'a second start changes nothing');
});

test('above the full-parse size, a body is scanned whole before it is adopted: one cut off where it ends in } is set aside', { skip }, async () => {
  const data = tempDir();
  let store = await launch({ data });
  const made = await create(store, 'Large');
  assert.equal((await save(store, made.id, 1, project('Large 2', 3000))).status, 201);
  await store.kill();
  const record = recordOf(data, 'Large');
  writeRecord(data, 'Large', { ...record, saves: record.saves.slice(0, 1) });
  // Save 2's file is over the (lowered) full-parse size and whole: adopted. Save 3 ends in "}" but is cut off.
  const cut = `{"format":"idea-foundry-project","parts":[{"a":"${'x'.repeat(3000)}"}`;
  writeFileSync(join(folderOf(data, 'Large'), 'Earlier Saves', 'Large - save 0003 - 2026-01-01 10.00.foundry.json'), cut);
  store = await launch({ data, timing: ',full_check=1000' });
  assert.deepEqual((await saves(store, made.id)).map((s) => [s.save, s.recovered ?? false]), [[1, false], [2, true]]);
  assert.deepEqual((await call(store.port, 'GET', `/api/store/projects/${made.id}`)).body, project('Large 2', 3000));
  assert.ok(displacedFiles(data).some((path) => path.endsWith('Large - save 0003 - 2026-01-01 10.00.foundry.json')), displacedFiles(data).join());
});

test('two folders with one project id: the one with the newer latest save is served, the other reported; neither is touched', { skip }, async () => {
  const data = tempDir();
  let store = await launch({ data });
  const made = await create(store, 'Zed');
  for (let n = 1; n <= 2; n += 1) assert.equal((await save(store, made.id, n, project(`zed ${n + 1}`))).status, 201);
  await store.kill();
  // A stale copy (from an old backup), whose folder name sorts first.
  cpSync(folderOf(data, 'Zed'), folderOf(data, 'A stale copy'), { recursive: true });
  const record = recordOf(data, 'A stale copy');
  writeRecord(data, 'A stale copy', { ...record, saves: record.saves.slice(0, 1) });
  const latest = join(folderOf(data, 'A stale copy'), 'Zed.foundry.json');
  unlinkSync(latest);
  writeFileSync(latest, project('Zed'));
  for (const entry of record.saves.slice(1)) unlinkSync(savePath(data, 'A stale copy', entry));
  const staleBefore = tree(folderOf(data, 'A stale copy'));
  const zedBefore = tree(folderOf(data, 'Zed'));
  store = await launch({ data });
  const listed = (await getJson(store, '/api/store/projects')).projects;
  assert.deepEqual(listed.map((p) => [p.folder, p.save]), [['Zed', 3]]);
  const skipped = (await status(store)).problems.find((p) => p.kind === 'skipped');
  assert.equal(skipped.folder, 'Projects/A stale copy');
  assert.match(skipped.detail, /already at Projects\/Zed.*latest save is 3, this copy's is 1/);
  assert.deepEqual(tree(folderOf(data, 'A stale copy')), staleBefore);
  assert.deepEqual(tree(folderOf(data, 'Zed')), zedBefore);
});

test('a latest file edited in place (so its save too) is reported as damaged at start-up, and nothing is changed', { skip }, async () => {
  const data = tempDir();
  let store = await launch({ data });
  const made = await create(store, 'Inplace');
  assert.equal((await save(store, made.id, 1, project('inplace 2'))).status, 201);
  await store.kill();
  appendFileSync(join(folderOf(data, 'Inplace'), 'Inplace.foundry.json'), ' ');
  const before = tree(data);
  store = await launch({ data });
  const damaged = (await status(store)).problems.filter((p) => p.kind === 'damaged-save' && p.project === made.id);
  assert.ok(damaged.some((p) => /save 2 .* has \d+ bytes on disk/.test(p.detail)), JSON.stringify(damaged));
  assert.ok(damaged.some((p) => /latest file Inplace\.foundry\.json has \d+ bytes.*changed in place/.test(p.detail)));
  const now = tree(data);
  for (const name of Object.keys(before).filter((n) => !n.startsWith('.store/'))) assert.equal(now[name], before[name], name);
});

test('serious problems keep their own space: hundreds of harmless ones never hide a damaged save', { skip }, async () => {
  const data = tempDir();
  let store = await launch({ data });
  const made = await create(store, 'Template');
  await store.kill();
  const template = recordOf(data, 'Template');
  for (let n = 0; n < 230; n += 1) {
    const name = `P${String(n).padStart(3, '0')}`;
    cpSync(folderOf(data, 'Template'), folderOf(data, name), { recursive: true });
    unlinkSync(join(folderOf(data, name), 'Template.foundry.json'));
    writeRecord(data, name, { ...template, id: `${made.id.slice(0, 16)}${String(n).padStart(4, '0')}`, name, folder: name });
    writeFileSync(join(folderOf(data, name), 'Earlier Saves', 'my notes.txt'), 'notes');
  }
  // The damaged one sorts last.
  appendFileSync(join(folderOf(data, 'Template'), 'Earlier Saves', template.saves[0].file), 'x');
  writeFileSync(join(folderOf(data, 'Template'), 'Earlier Saves', 'my notes.txt'), 'notes');
  store = await launch({ data });
  const state = await status(store);
  assert.equal(state.problems.length, 100, 'at most 100 shown');
  assert.equal(state.problems[0].kind, 'damaged-save', 'serious problems first');
  assert.equal(state.problems[0].project, made.id);
  assert.ok(state.problemCount >= 231, `problemCount counts all: ${state.problemCount}`);
});
