// deploy/store.py, the project store service: saves, conflicts, names, drafts, exports, the change feed,
// gzip, limits, the request rules that keep web pages out, path validation, concurrency, crash recovery
// (test hooks stop the service between the steps of a save or a move) and the data-folder lock.
// Every test uses its own temp folders; nothing outside them is touched.
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { request } from 'node:http';
import { connect } from 'node:net';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { createGzip, gunzipSync, gzipSync } from 'node:zlib';
import { call, delay, exists, noPython, project, removeTempDirs, sendUntilAnswered, sha256, startStore, tempDir, tree } from './store-helpers.js';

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
async function create(store, name, body = project(name), headers = {}) {
  const res = await call(store.port, 'POST', '/api/store/projects', { headers: { 'X-Foundry-Name': enc(name), ...headers }, body });
  assert.equal(res.status, 201, res.body.toString());
  return res.json();
}
function save(store, id, base, body, headers = {}) {
  return call(store.port, 'PUT', `/api/store/projects/${id}`, { headers: { 'X-Foundry-Base-Save': String(base), ...headers }, body });
}
const getJson = async (store, path) => {
  const res = await call(store.port, 'GET', path);
  assert.equal(res.status, 200, `${path}: ${res.body}`);
  return res.json();
};
const post = (store, path, value) => call(store.port, 'POST', path, {
  headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(value),
});
const saveFiles = (data, folder) => readdirSync(join(data, 'Projects', folder, 'Earlier Saves')).sort();

test('create, save, list and read back every save; the folders are laid out as documented', { skip }, async () => {
  const data = tempDir();
  const store = await launch({ data });
  const bodies = [project('one'), project('two', 1000), project('three', 2000)];
  const made = await create(store, 'Bracket', bodies[0], { 'X-Foundry-Machine': enc('Desk PC'), 'X-Foundry-Note': enc('first') });
  assert.match(made.id, /^[a-z0-9]{16,32}$/);
  assert.equal(made.name, 'Bracket');
  assert.equal(made.folder, 'Bracket');
  assert.equal(made.save, 1);

  const second = await save(store, made.id, 1, bodies[1], { 'X-Foundry-Machine': enc('Laptop') });
  assert.equal(second.status, 201);
  assert.equal(second.json().save, 2);
  const third = await save(store, made.id, 2, bodies[2]);
  assert.equal(third.json().save, 3);

  const latest = await call(store.port, 'GET', `/api/store/projects/${made.id}`);
  assert.equal(latest.status, 200);
  assert.deepEqual(latest.body, bodies[2]);
  assert.equal(latest.headers['x-foundry-save'], '3');
  assert.equal(latest.headers['x-foundry-name'], 'Bracket');
  assert.equal(latest.headers['x-foundry-sha256'], sha256(bodies[2]));
  assert.equal(latest.headers['cache-control'], 'no-store');
  assert.equal(latest.headers['access-control-allow-origin'], undefined);
  assert.equal(latest.headers.etag, `"${made.id}-3"`);
  const unchanged = await call(store.port, 'GET', `/api/store/projects/${made.id}`, { headers: { 'If-None-Match': latest.headers.etag } });
  assert.equal(unchanged.status, 304);
  assert.equal(unchanged.body.length, 0);

  for (const [index, body] of bodies.entries()) {
    const res = await call(store.port, 'GET', `/api/store/projects/${made.id}/saves/${index + 1}`);
    assert.deepEqual(res.body, body);
    assert.equal(res.headers['x-foundry-save'], String(index + 1));
  }
  assert.equal((await call(store.port, 'GET', `/api/store/projects/${made.id}/saves/4`)).status, 404);
  const saves = (await getJson(store, `/api/store/projects/${made.id}/saves`)).saves;
  assert.deepEqual(saves.map((entry) => entry.save), [1, 2, 3]);
  assert.deepEqual(saves.map((entry) => entry.sha256), bodies.map(sha256));
  assert.deepEqual(saves.map((entry) => entry.machine), ['Desk PC', 'Laptop', '']);
  assert.equal(saves[0].note, 'first');

  const { projects } = await getJson(store, '/api/store/projects');
  assert.equal(projects.length, 1);
  assert.deepEqual({ ...projects[0], savedAt: undefined }, {
    id: made.id, name: 'Bracket', folder: 'Bracket', save: 3, savedAt: undefined, bytes: bodies[2].length,
    machine: '', mirrored: false, exports: 0, draft: null, problem: null, uses: [], usedInCount: 0,
  });

  // On disk: the latest file is byte-identical, every save has its own numbered file, project.json lists them.
  const folder = join(data, 'Projects', 'Bracket');
  assert.deepEqual(readFileSync(join(folder, 'Bracket.foundry.json')), bodies[2]);
  const files = saveFiles(data, 'Bracket');
  assert.equal(files.length, 3);
  files.forEach((name, index) => {
    assert.match(name, new RegExp(`^Bracket - save 000${index + 1} - \\d{4}-\\d\\d-\\d\\d \\d\\d\\.\\d\\d\\.foundry\\.json$`));
    assert.deepEqual(readFileSync(join(folder, 'Earlier Saves', name)), bodies[index]);
  });
  const record = JSON.parse(readFileSync(join(folder, '.store', 'project.json')));
  assert.equal(record.id, made.id);
  assert.equal(record.format, 'idea-foundry-store-project');
  assert.deepEqual(record.saves.map((entry) => entry.file), files);

  // The same bytes again: 200 with the existing number, nothing written; even against an older base.
  for (const base of [3, 1]) {
    const again = await save(store, made.id, base, bodies[2]);
    assert.equal(again.status, 200);
    assert.deepEqual(again.json(), { id: made.id, save: 3, savedAt: saves[2].savedAt, unchanged: true });
  }
  assert.equal(saveFiles(data, 'Bracket').length, 3);

  // Only project bodies are accepted.
  for (const body of ['{"format":"something-else"}', 'not json', '', '{"version":1,"format":"idea-foundry-project"}',
    '{"format":"idea-foundry-project","version":1']) {
    const res = await save(store, made.id, 3, Buffer.from(body));
    assert.equal(res.status, 400, body);
  }
  const bom = Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), project('bom')]);
  assert.equal((await save(store, made.id, 3, bom)).status, 201);
  const missingName = await call(store.port, 'POST', '/api/store/projects', { body: project('x') });
  assert.equal(missingName.status, 400);
  assert.equal(readdirSync(join(data, '.store', 'tmp')).length, 0);
});

test('a save against an older save is refused with 409 unless forced; earlier saves stay', { skip }, async () => {
  const data = tempDir();
  const store = await launch({ data });
  const made = await create(store, 'Clip');
  assert.equal((await save(store, made.id, 1, project('a'), { 'X-Foundry-Machine': enc('Workshop PC') })).status, 201);
  const stale = await save(store, made.id, 1, project('b'));
  assert.equal(stale.status, 409);
  assert.equal(stale.json().latest.save, 2);
  assert.equal(stale.json().latest.machine, 'Workshop PC');
  assert.equal(saveFiles(data, 'Clip').length, 2);
  assert.equal((await call(store.port, 'PUT', `/api/store/projects/${made.id}`, { body: project('c') })).status, 428);
  assert.equal((await save(store, made.id, 'two', project('c'))).status, 400);
  assert.equal((await save(store, made.id, 0, project('c'))).status, 400);
  const forced = await save(store, made.id, 'force', project('b'));
  assert.equal(forced.status, 201);
  assert.equal(forced.json().save, 3);
  assert.deepEqual((await call(store.port, 'GET', `/api/store/projects/${made.id}/saves/1`)).body, project('Clip'));
  assert.deepEqual((await call(store.port, 'GET', `/api/store/projects/${made.id}/saves/2`)).body, project('a'));
  assert.deepEqual((await call(store.port, 'GET', `/api/store/projects/${made.id}`)).body, project('b'));
  assert.equal((await save(store, 'a'.repeat(20), 1, project('x'))).status, 404);
});

test('a body equal to the latest save answers 200 unchanged whatever its base, and drops that session\'s draft', { skip }, async () => {
  // A client whose save was committed but whose answer was lost (a timeout, a reload mid-save) sends it again
  // against the base it had: that is its own save, not a conflict.
  const data = tempDir();
  const store = await launch({ data });
  const made = await create(store, 'Again');
  const first = await save(store, made.id, 1, project('again 2'));
  assert.equal(first.status, 201);
  assert.equal((await save(store, made.id, 2, project('again 3'))).status, 201);
  const draft = await call(store.port, 'PUT', `/api/store/projects/${made.id}/drafts/session-again`, { body: project('again 3') });
  assert.equal(draft.status, 200);
  for (const base of [1, 2, 3, 'force']) {
    const res = await save(store, made.id, base, project('again 3'), { 'X-Foundry-Session': 'session-again' });
    assert.equal(res.status, 200, `base ${base}: ${res.body}`);
    const body = res.json();
    assert.deepEqual(Object.keys(body).sort(), ['id', 'save', 'savedAt', 'unchanged']);
    assert.equal(body.save, 3);
    assert.equal(body.unchanged, true);
  }
  assert.deepEqual((await getJson(store, `/api/store/projects/${made.id}/drafts`)).drafts, []);
  assert.equal(saveFiles(data, 'Again').length, 3, 'nothing is written');
  // A body equal to an older save (not the latest) is a new save or a conflict as usual.
  assert.equal((await save(store, made.id, 2, project('again 2'))).status, 409);
  assert.equal((await save(store, made.id, 3, project('again 2'))).json().save, 4);
});

test('rename, duplicate, delete and restore keep ids, saves and folders apart', { skip }, async () => {
  const data = tempDir();
  const store = await launch({ data });
  const gear = await create(store, 'Gear');
  const other = await create(store, 'gear');
  assert.equal(other.folder, 'gear (2)');
  await save(store, gear.id, 1, project('gear 2'));

  const renamed = await post(store, `/api/store/projects/${gear.id}/rename`, { name: 'Gear Box' });
  assert.equal(renamed.status, 200);
  assert.deepEqual(renamed.json(), { id: gear.id, name: 'Gear Box', folder: 'Gear Box' });
  assert.ok(!exists(join(data, 'Projects', 'Gear')));
  assert.deepEqual(readFileSync(join(data, 'Projects', 'Gear Box', 'Gear Box.foundry.json')), project('gear 2'));
  assert.ok(!exists(join(data, 'Projects', 'Gear Box', 'Gear.foundry.json')));
  assert.ok(saveFiles(data, 'Gear Box').every((name) => name.startsWith('Gear - save ')), 'earlier saves keep their names');
  assert.equal((await call(store.port, 'GET', `/api/store/projects/${gear.id}`)).headers['x-foundry-name'], enc('Gear Box'));
  assert.equal((await post(store, `/api/store/projects/${gear.id}/rename`, { name: '  ' })).status, 400);
  assert.equal((await post(store, `/api/store/projects/${gear.id}/rename`, {})).status, 400);
  // A case-only rename keeps the folder its own.
  const cased = await post(store, `/api/store/projects/${other.id}/rename`, { name: 'GEAR' });
  assert.equal(cased.json().folder, 'GEAR');

  const copy = await post(store, `/api/store/projects/${gear.id}/duplicate`, { name: 'Gear Box' });
  assert.equal(copy.status, 201);
  const dup = copy.json();
  assert.notEqual(dup.id, gear.id);
  assert.equal(dup.folder, 'Gear Box (2)');
  assert.deepEqual(dup.source, { id: gear.id, save: 2 });
  assert.deepEqual((await call(store.port, 'GET', `/api/store/projects/${dup.id}/saves/1`)).body, project('gear 2'));
  assert.equal((await save(store, dup.id, 1, project('dup 2'))).status, 201);
  assert.deepEqual((await call(store.port, 'GET', `/api/store/projects/${gear.id}`)).body, project('gear 2'), 'the source is untouched');

  const removed = await call(store.port, 'DELETE', `/api/store/projects/${gear.id}`);
  assert.equal(removed.status, 200);
  assert.equal(removed.json().deleted, true);
  assert.match(removed.json().folder, /^Gear Box - deleted \d{4}-\d\d-\d\d \d\d\.\d\d$/);
  assert.ok(exists(join(data, 'Deleted Projects', removed.json().folder, 'Gear Box.foundry.json')));
  assert.ok(!exists(join(data, 'Projects', 'Gear Box')));
  const listed = (await getJson(store, '/api/store/projects')).projects.map((entry) => entry.id);
  assert.ok(!listed.includes(gear.id));
  const deleted = (await getJson(store, '/api/store/deleted')).projects;
  assert.deepEqual(deleted.map((entry) => entry.id), [gear.id]);
  const stillReadable = await call(store.port, 'GET', `/api/store/projects/${gear.id}`);
  assert.equal(stillReadable.status, 200);
  assert.equal(stillReadable.headers['x-foundry-deleted'], '1');
  assert.equal((await save(store, gear.id, 2, project('late'))).status, 410);
  assert.equal((await post(store, `/api/store/projects/${gear.id}/rename`, { name: 'x' })).status, 410);
  assert.equal((await call(store.port, 'DELETE', `/api/store/projects/${gear.id}`)).status, 410);
  assert.equal((await post(store, `/api/store/deleted/${dup.id}/restore`, {})).status, 409);

  // The name is taken meanwhile: the restored project gets its own folder.
  const taker = await create(store, 'Gear Box');
  assert.equal(taker.folder, 'Gear Box');
  const restored = await post(store, `/api/store/deleted/${gear.id}/restore`, {});
  assert.equal(restored.status, 200);
  assert.deepEqual(restored.json(), { id: gear.id, name: 'Gear Box', folder: 'Gear Box (3)' });
  assert.deepEqual(readFileSync(join(data, 'Projects', 'Gear Box (3)', 'Gear Box (3).foundry.json')), project('gear 2'));
  assert.equal(readdirSync(join(data, 'Deleted Projects')).length, 0);
  assert.equal((await save(store, gear.id, 2, project('gear 3'))).json().save, 3);
  assert.equal((await getJson(store, '/api/store/deleted')).projects.length, 0);
  assert.equal(readdirSync(join(data, '.store', 'intents')).length, 0);
});

test('hostile names become safe, distinct folders; the display name is kept', { skip }, async () => {
  const data = tempDir();
  const store = await launch({ data });
  const names = ['../x', '..', 'CON', 'con.txt', 'Lpt1', 'Trailing dots...', '  spaced  out  ', 'a'.repeat(300),
    '\u{1F642} Smile \u{1F468}\u200d\u{1F469}\u200d\u{1F467}', 'Case', 'CASE', 'a/b\\c:d*e?f"g<h>i|j', '\u202eevil\u202c',
    '.hidden', 'tab\there', '\u{1F600}'.repeat(60), 'Earlier Saves', 'Untitled'];
  const folders = new Set();
  for (const name of names) {
    const made = await create(store, name);
    assert.equal(made.name, name.replace(/[\u202e\u202c]/g, '').replace(/\s+/g, ' ').trim(), name);
    const folder = made.folder;
    assert.ok(![...folder].some((char) => '<>:"/\\|?*\u007f\u202e'.includes(char) || char.charCodeAt(0) < 32), folder);
    assert.ok(!/^[ .]|[ .]$/.test(folder), folder);
    const stem = folder.replace(/ \(\d+\)$/, '');
    assert.ok([...stem].length <= 60 && Buffer.byteLength(stem) <= 120, folder);
    assert.ok(!/^(CON|PRN|AUX|NUL|COM\d|LPT\d)$/i.test(folder.split('.')[0].trim()), folder);
    assert.ok(!folders.has(folder.toLowerCase()), `${folder} is used twice`);
    folders.add(folder.toLowerCase());
    const record = JSON.parse(readFileSync(join(data, 'Projects', folder, '.store', 'project.json')));
    assert.equal(record.id, made.id);
    assert.ok(exists(join(data, 'Projects', folder, `${folder}.foundry.json`)));
  }
  assert.deepEqual(readdirSync(join(data, 'Projects')).length, names.length);
  assert.deepEqual(readdirSync(data).sort(), ['.store', 'Deleted Projects', 'Projects']);
  const byName = Object.fromEntries((await getJson(store, '/api/store/projects')).projects.map((entry) => [entry.name, entry.folder]));
  assert.equal(byName.CON, '_CON');
  assert.equal(byName['con.txt'], '_con.txt');
  assert.equal(byName['../x'], '-x');
  assert.equal(byName.Case, 'Case');
  assert.equal(byName.CASE, 'CASE (2)');
  assert.equal(byName['..'], 'Untitled');
  assert.equal(byName.Untitled, 'Untitled (2)');

  const tooLong = await call(store.port, 'POST', '/api/store/projects', { headers: { 'X-Foundry-Name': 'a'.repeat(401) }, body: project('x') });
  assert.equal(tooLong.status, 400);
  const controls = await call(store.port, 'POST', '/api/store/projects', { headers: { 'X-Foundry-Name': '%00%01%1f' }, body: project('x') });
  assert.equal(controls.status, 400);
  const raw = await call(store.port, 'POST', '/api/store/projects', { headers: { 'X-Foundry-Name': 'Café' }, body: project('x') });
  assert.equal(raw.status, 400);
  const badUtf8 = await call(store.port, 'POST', '/api/store/projects', { headers: { 'X-Foundry-Name': '%C3%28' }, body: project('x') });
  assert.equal(badUtf8.status, 400);
});

test('drafts: one per session, listed, read back, deleted by a save naming the session; unsaved drafts too', { skip }, async () => {
  const data = tempDir();
  let store = await launch({ data });
  const made = await create(store, 'Housing');
  const draftPath = (session) => `/api/store/projects/${made.id}/drafts/${session}`;
  const putDraft = (path, body, base = 1) => call(store.port, 'PUT', path, {
    headers: { 'X-Foundry-Base-Save': String(base), 'X-Foundry-Machine': enc('Laptop') }, body,
  });

  const first = await putDraft(draftPath('session-one'), project('draft 1'));
  assert.equal(first.status, 200);
  assert.equal(first.json().baseSave, 1);
  assert.equal((await putDraft(draftPath('session-one'), project('draft 1b'))).status, 200);
  await delay(5);
  assert.equal((await putDraft(draftPath('session_two'), project('draft 2'))).status, 200);
  const listed = (await getJson(store, `/api/store/projects/${made.id}/drafts`)).drafts;
  assert.deepEqual(listed.map((draft) => draft.session), ['session_two', 'session-one']);
  assert.equal(listed[0].machine, 'Laptop');
  const summary = (await getJson(store, '/api/store/projects')).projects[0];
  assert.equal(summary.draft.session, 'session_two');
  assert.equal(summary.draft.baseSave, 1);
  const body = await call(store.port, 'GET', draftPath('session-one'));
  assert.deepEqual(body.body, project('draft 1b'));
  assert.equal(body.headers['x-foundry-base-save'], '1');
  const draftFolder = join(data, '.store', 'drafts', made.id);
  assert.equal(readdirSync(draftFolder).length, 4, 'two metas and two bodies, the overwritten body removed');

  // A save that names the session removes that session's draft only.
  const saved = await save(store, made.id, 1, project('saved'), { 'X-Foundry-Session': 'session-one' });
  assert.equal(saved.status, 201);
  assert.deepEqual((await getJson(store, `/api/store/projects/${made.id}/drafts`)).drafts.map((d) => d.session), ['session_two']);
  assert.equal((await call(store.port, 'DELETE', draftPath('session_two'))).status, 200);
  assert.equal((await call(store.port, 'GET', draftPath('session_two'))).status, 404);
  assert.equal((await call(store.port, 'DELETE', draftPath('session_two'))).status, 404);
  assert.equal((await getJson(store, '/api/store/projects')).projects[0].draft, null);
  for (const bad of ['short', 'has.dot.in.it', '..', '%2e%2e', 'a'.repeat(65), 'sp%20ace-xxxx']) {
    assert.equal((await putDraft(`/api/store/projects/${made.id}/drafts/${bad}`, project('x'))).status, 400, bad);
  }
  assert.equal((await putDraft(draftPath('session-bad'), Buffer.from('{}'))).status, 400);
  assert.ok(!exists(join(data, 'Projects', 'Housing', 'drafts')));

  // A draft may name its project (percent-encoded, cleaned like a name); without the header the name is empty.
  const named = await call(store.port, 'PUT', draftPath('session-named'), { headers: { 'X-Foundry-Name': enc('Gehäuse\u0007 2') }, body: project('named') });
  assert.equal(named.status, 200);
  assert.equal(named.json().name, 'Gehäuse 2');
  assert.equal((await getJson(store, `/api/store/projects/${made.id}/drafts`)).drafts[0].name, 'Gehäuse 2');
  assert.equal((await getJson(store, '/api/store/projects')).projects[0].draft.name, 'Gehäuse 2');
  assert.equal((await call(store.port, 'PUT', draftPath('session-named'), { headers: { 'X-Foundry-Name': 'G\u00e4' }, body: project('named') })).status, 400);
  assert.equal((await call(store.port, 'DELETE', draftPath('session-named'))).status, 200);

  // Drafts of a project that was never saved; creating it with the session header removes the draft.
  assert.equal((await putDraft('/api/store/drafts/new-session-1', project('new'), '')).status, 200);
  assert.equal((await getJson(store, '/api/store/drafts')).drafts[0].name, '');
  assert.equal((await putDraft('/api/store/drafts/new-session-2', project('new 2'), '')).status, 200);
  assert.deepEqual((await getJson(store, '/api/store/drafts')).drafts.map((d) => d.session).sort(), ['new-session-1', 'new-session-2']);
  assert.deepEqual((await call(store.port, 'GET', '/api/store/drafts/new-session-1')).body, project('new'));
  await create(store, 'From draft', project('new'), { 'X-Foundry-Session': 'new-session-1' });
  assert.deepEqual((await getJson(store, '/api/store/drafts')).drafts.map((d) => d.session), ['new-session-2']);
  assert.equal((await call(store.port, 'DELETE', '/api/store/drafts/new-session-2')).status, 200);

  // At most 20 per project.
  for (let i = 0; i < 20; i += 1) assert.equal((await putDraft(draftPath(`cap-session-${i}`), project(`d${i}`))).status, 200);
  const full = await putDraft(draftPath('cap-session-20'), project('one too many'));
  assert.equal(full.status, 409);
  assert.equal(full.json().limit, 20);
  assert.equal((await putDraft(draftPath('cap-session-3'), project('overwrite is fine'))).status, 200);

  // Drafts older than 30 days are removed at start-up; leftovers of an interrupted write too.
  const old = Date.now() / 1000 - 31 * 86400;
  const meta = JSON.parse(readFileSync(join(draftFolder, 'cap-session-0.json')));
  utimesSync(join(draftFolder, meta.body), old, old);
  writeFileSync(join(draftFolder, 'cap-session-x-0123456789ab.body'), 'orphan');
  await store.kill();
  store = await launch({ data });
  const left = (await getJson(store, `/api/store/projects/${made.id}/drafts`)).drafts.map((d) => d.session);
  assert.equal(left.length, 19);
  assert.ok(!left.includes('cap-session-0'));
  assert.ok(!existsSync(join(draftFolder, 'cap-session-x-0123456789ab.body')));
  assert.equal(readdirSync(draftFolder).length, 38);
});

test('exports: .stl and .3mf only, safe names, same name overwrites, no way out of Exports/', { skip }, async () => {
  const data = tempDir();
  const store = await launch({ data });
  const made = await create(store, 'Bracket');
  const put = (name, body) => call(store.port, 'PUT', `/api/store/projects/${made.id}/exports/${name}`, { body });
  const stl = Buffer.from('solid part\nendsolid part\n');
  const first = await put('Part.stl', stl);
  assert.equal(first.status, 201);
  assert.deepEqual(first.json().name, 'Part.stl');
  assert.equal(first.json().sha256, sha256(stl));
  const again = await put('part.STL', Buffer.from('solid newer\n'));
  assert.equal(again.status, 200);
  assert.equal(again.json().name, 'Part.stl');
  assert.equal((await put(enc('Plate (rev 2).3mf'), Buffer.from('PK\u0003\u0004 fake 3mf'))).status, 201);
  assert.equal((await put('CON.stl', stl)).json().name, '_CON.stl');
  assert.equal((await put(enc('Café.stl'), stl)).json().name, 'Café.stl');

  for (const bad of ['notes.txt', 'model.STL.exe', 'noextension', '.stl', '..%2F..%2Fx.stl', '..%2Fx.stl', 'a%5Cb.stl', '..',
    '%2e%2e', 'x%00.stl', enc('/etc/passwd.stl')]) {
    const res = await put(bad, stl);
    assert.ok([400, 404].includes(res.status), `${bad}: ${res.status}`);
  }
  const listed = (await getJson(store, `/api/store/projects/${made.id}/exports`)).exports;
  assert.deepEqual(listed.map((entry) => entry.name), ['Café.stl', 'Part.stl', 'Plate (rev 2).3mf', '_CON.stl']);
  const download = await call(store.port, 'GET', `/api/store/projects/${made.id}/exports/PART.stl`);
  assert.equal(download.status, 200);
  assert.deepEqual(download.body, Buffer.from('solid newer\n'));
  assert.equal(download.headers['content-type'], 'model/stl');
  assert.equal(download.headers['content-encoding'], undefined);
  assert.equal((await call(store.port, 'GET', `/api/store/projects/${made.id}/exports/missing.stl`)).status, 404);
  assert.equal((await getJson(store, '/api/store/projects')).projects[0].exports, 4);
  assert.deepEqual(Object.keys(tree(join(data, 'Projects', 'Bracket', 'Exports'))).sort(), ['Café.stl', 'Part.stl', 'Plate (rev 2).3mf', '_CON.stl']);
  assert.deepEqual(readdirSync(data).sort(), ['.store', 'Deleted Projects', 'Projects']);
  assert.deepEqual(readdirSync(join(data, 'Projects')), ['Bracket']);
});

test('the change feed reports saves, renames, deletes and exports; wait holds the answer until a change', { skip }, async () => {
  const data = tempDir();
  const store = await launch({ data });
  const start = await getJson(store, '/api/store/changes');
  assert.deepEqual(start.changes, []);
  assert.equal(start.reset, false);
  const made = await create(store, 'Feed');
  await save(store, made.id, 1, project('2'));
  await post(store, `/api/store/projects/${made.id}/rename`, { name: 'Feed 2' });
  await call(store.port, 'PUT', `/api/store/projects/${made.id}/exports/a.stl`, { body: 'solid' });
  await call(store.port, 'DELETE', `/api/store/projects/${made.id}`);
  await post(store, `/api/store/deleted/${made.id}/restore`, {});
  const feed = await getJson(store, `/api/store/changes?since=${start.cursor}`);
  assert.deepEqual(feed.changes.map((change) => [change.kind, change.save]),
    [['created', 1], ['saved', 2], ['renamed', 2], ['export', 2], ['deleted', 2], ['restored', 2]]);
  assert.ok(feed.changes.every((change) => change.id === made.id));
  assert.deepEqual((await getJson(store, `/api/store/changes?since=${feed.cursor}`)).changes, []);
  for (const cursor of ['nonsense', 'abcd.5', `${feed.cursor}0`]) {
    const reset = await getJson(store, `/api/store/changes?since=${cursor}`);
    assert.equal(reset.reset, true, cursor);
  }
  assert.equal((await call(store.port, 'GET', `/api/store/changes?since=${feed.cursor}&wait=soon`)).status, 400);

  const started = Date.now();
  const waiting = getJson(store, `/api/store/changes?since=${feed.cursor}&wait=25`);
  await delay(300);
  await save(store, made.id, 2, project('3'));
  const woke = await waiting;
  assert.ok(Date.now() - started < 20000, 'woken by the change, not by its 25 s wait');
  assert.deepEqual(woke.changes.map((change) => [change.kind, change.save]), [['saved', 3]]);
});

function gzipStream(chunks) {
  return new Promise((resolve, reject) => {
    const gzip = createGzip({ level: 9 });
    const out = [];
    gzip.on('data', (chunk) => out.push(chunk));
    gzip.on('end', () => resolve(Buffer.concat(out)));
    gzip.on('error', reject);
    (async () => {
      for (const chunk of chunks()) if (!gzip.write(chunk)) await new Promise((done) => gzip.once('drain', done));
      gzip.end();
    })();
  });
}

test('gzip bodies both ways, size caps, and Content-Length rules', { skip }, async () => {
  const data = tempDir();
  const store = await launch({ data });
  const big = project('big', 3_000_000);
  const zipped = gzipSync(big);
  const made = await create(store, 'Zipped', zipped, { 'Content-Encoding': 'gzip' });
  assert.deepEqual(readFileSync(join(data, 'Projects', 'Zipped', 'Zipped.foundry.json')), big, 'stored uncompressed');
  const plain = await call(store.port, 'GET', `/api/store/projects/${made.id}`);
  assert.deepEqual(plain.body, big);
  assert.equal(Number(plain.headers['content-length']), big.length);
  const gz = await call(store.port, 'GET', `/api/store/projects/${made.id}`, { headers: { 'Accept-Encoding': 'gzip, br' } });
  assert.equal(gz.headers['content-encoding'], 'gzip');
  assert.equal(gz.headers.vary, 'Accept-Encoding');
  assert.equal(gz.headers.etag, `"${made.id}-1-gz"`);
  assert.ok(gz.body.length < big.length / 20);
  assert.deepEqual(gunzipSync(gz.body), big);
  const notModified = await call(store.port, 'GET', `/api/store/projects/${made.id}`, { headers: { 'Accept-Encoding': 'gzip', 'If-None-Match': gz.headers.etag } });
  assert.equal(notModified.status, 304);
  const refused = await call(store.port, 'GET', `/api/store/projects/${made.id}`, { headers: { 'Accept-Encoding': 'gzip;q=0' } });
  assert.equal(refused.headers['content-encoding'], undefined);

  // A decompression bomb: 401 MB of zeros in well under 1 MB of gzip; refused once past 400 MB.
  const head = Buffer.from('{"format":"idea-foundry-project","pad":"');
  const zeros = Buffer.alloc(1024 * 1024, 0x30);
  const bomb = await gzipStream(function* chunks() { yield head; for (let i = 0; i < 401; i += 1) yield zeros; });
  assert.ok(bomb.length < 2 * 1024 * 1024);
  const exploded = await save(store, made.id, 1, bomb, { 'Content-Encoding': 'gzip' });
  assert.equal(exploded.status, 413);
  assert.equal(readdirSync(join(data, '.store', 'tmp')).length, 0);

  const truncated = await save(store, made.id, 1, zipped.subarray(0, zipped.length - 20), { 'Content-Encoding': 'gzip' });
  assert.equal(truncated.status, 400);
  const garbage = await save(store, made.id, 1, Buffer.from('not gzip at all'), { 'Content-Encoding': 'gzip' });
  assert.equal(garbage.status, 400);
  const twoMembers = await save(store, made.id, 1, Buffer.concat([gzipSync(project('a')), gzipSync(project('b'))]), { 'Content-Encoding': 'gzip' });
  assert.equal(twoMembers.status, 400);
  assert.equal((await save(store, made.id, 1, project('x'), { 'Content-Encoding': 'br' })).status, 415);

  // Declared larger than the cap: refused before any of it is read.
  const tooBig = await new Promise((resolve, reject) => {
    const req = request({ host: '127.0.0.1', port: store.port, method: 'PUT', path: `/api/store/projects/${made.id}`,
      headers: { 'X-Foundry-Store': '1', 'X-Foundry-Base-Save': '1', 'Content-Length': String(400 * 1024 * 1024 + 1) } }, (res) => {
      res.resume();
      resolve(res.statusCode);
      req.destroy();
    });
    req.on('error', reject);
    req.flushHeaders();
  });
  assert.equal(tooBig, 413);
  // Answered while the client is still sending: the client always receives the answer (no reset).
  for (let round = 0; round < 3; round += 1) {
    assert.equal((await sendUntilAnswered(store.port, `/api/store/projects/${made.id}/exports/a.stl`)).status, 413);
  }

  // No Content-Length (chunked): 411.
  const chunked = await new Promise((resolve, reject) => {
    const req = request({ host: '127.0.0.1', port: store.port, method: 'PUT', path: `/api/store/projects/${made.id}`,
      headers: { 'X-Foundry-Store': '1', 'X-Foundry-Base-Save': '1' } }, (res) => { res.resume(); resolve(res.statusCode); });
    req.on('error', reject);
    req.write(project('chunked'));
    req.end();
  });
  assert.equal(chunked, 411);
  assert.deepEqual((await getJson(store, `/api/store/projects/${made.id}/saves`)).saves.map((s) => s.save), [1]);
});

test('requests from other origins, without the store header, or for other host names are refused', { skip }, async () => {
  const data = tempDir();
  const store = await launch({ data, args: ['--allow-host', 'cad.proxy.example'] });
  const here = `http://127.0.0.1:${store.port}`;
  const body = project('x');
  const createWith = (headers, options = {}) => call(store.port, 'POST', '/api/store/projects', { headers: { 'X-Foundry-Name': 'x', ...headers }, body, ...options });

  assert.equal((await createWith({}, { store: false })).status, 403);
  assert.equal((await createWith({ 'X-Foundry-Store': '0' }, { store: false })).status, 403);
  assert.equal((await createWith({ Origin: 'http://evil.example' })).status, 403);
  assert.equal((await createWith({ Origin: 'null' })).status, 403);
  assert.equal((await createWith({ Origin: `http://127.0.0.1:${store.port + 1}` })).status, 403);
  assert.equal((await createWith({ Origin: `ftp://127.0.0.1:${store.port}` })).status, 403);
  assert.equal((await createWith({ 'Sec-Fetch-Site': 'cross-site' })).status, 403);
  assert.equal((await createWith({ Origin: here, 'Sec-Fetch-Site': 'same-origin' })).status, 201);
  assert.equal((await createWith({})).status, 201, 'no Origin (not a browser) with the header is allowed');

  for (const headers of [{ Origin: 'http://evil.example' }, { 'Sec-Fetch-Site': 'cross-site' }, { 'Sec-Fetch-Site': 'same-site' }]) {
    const res = await call(store.port, 'GET', '/api/store/projects', { headers });
    assert.equal(res.status, 403, JSON.stringify(headers));
    assert.equal(res.headers['access-control-allow-origin'], undefined);
  }
  // The linked-parts routes keep the same rules: geometry of a save, and what uses a project.
  const part = (await createWith({})).json();
  const geometryBody = Buffer.from(`{"format":"idea-foundry-part-geometry","project":{"id":"${part.id}","save":1},"version":2}`);
  const putGeometry = (headers, options = {}) => call(store.port, 'PUT', `/api/store/projects/${part.id}/saves/1/geometry`, { headers, body: geometryBody, ...options });
  assert.equal((await putGeometry({}, { store: false })).status, 403);
  assert.equal((await putGeometry({ Origin: 'http://evil.example' })).status, 403);
  assert.equal((await putGeometry({ 'Sec-Fetch-Site': 'cross-site' })).status, 403);
  assert.equal((await putGeometry({ Host: `evil.example:${store.port}` })).status, 403);
  assert.equal((await putGeometry({ 'X-Forwarded-Host': 'evil.example' })).status, 403);
  for (const path of [`/api/store/projects/${part.id}/saves/1/geometry`, `/api/store/projects/${part.id}/used-in`]) {
    for (const headers of [{ Origin: 'http://evil.example' }, { 'Sec-Fetch-Site': 'cross-site' }, { Host: `evil.example:${store.port}` }]) {
      assert.equal((await call(store.port, 'GET', path, { headers })).status, 403, `${path} ${JSON.stringify(headers)}`);
    }
  }
  assert.equal((await putGeometry({ Origin: here, 'Sec-Fetch-Site': 'same-origin' })).status, 201);
  assert.equal((await call(store.port, 'GET', `/api/store/projects/${part.id}/used-in`, { headers: { Origin: here } })).status, 200);
  assert.equal((await createWith({ 'X-Foundry-Uses': encodeURIComponent(JSON.stringify([{ id: part.id, save: 1 }])), Origin: 'http://evil.example' })).status, 403);
  assert.equal((await call(store.port, 'GET', '/api/store/projects', { headers: { 'Sec-Fetch-Site': 'none' } })).status, 200);
  assert.equal((await call(store.port, 'GET', '/api/store/projects', { headers: { 'Sec-Fetch-Site': 'same-origin', Origin: here } })).status, 200);

  const preflight = await call(store.port, 'OPTIONS', '/api/store/projects', {
    headers: { Origin: 'http://evil.example', 'Access-Control-Request-Method': 'PUT', 'Access-Control-Request-Headers': 'x-foundry-store' },
  });
  assert.equal(preflight.status, 403);
  assert.ok(!Object.keys(preflight.headers).some((name) => name.startsWith('access-control-')));

  // DNS rebinding: a page whose own name now points at 127.0.0.1 sends its own Host.
  assert.equal((await call(store.port, 'GET', '/api/store/projects', { headers: { Host: `evil.example:${store.port}` } })).status, 403);
  assert.equal((await call(store.port, 'GET', '/api/store/projects', { headers: { Host: `localhost:${store.port}` } })).status, 200);
  assert.equal((await call(store.port, 'GET', '/api/store/projects', { headers: { 'X-Forwarded-Host': 'evil.example' } })).status, 403);
  assert.equal((await call(store.port, 'GET', '/api/store/projects', { headers: { 'X-Forwarded-Host': '127.0.0.1:5497' } })).status, 200);
  assert.equal((await call(store.port, 'GET', '/api/store/projects', { headers: { Host: 'cad.proxy.example', 'X-Forwarded-Host': '127.0.0.1' } })).status, 403);
  // Through serve.py as the proxy's name, and with the proxy's origin.
  assert.equal((await createWith({ 'X-Forwarded-Host': 'cad.proxy.example', Origin: 'https://cad.proxy.example' })).status, 201);
  assert.equal((await createWith({ 'X-Forwarded-Host': '127.0.0.1:5497', Origin: 'https://cad.proxy.example' })).status, 201);
  assert.equal((await createWith({ 'X-Forwarded-Host': '127.0.0.1:5497', Origin: 'http://127.0.0.1:5497' })).status, 201);
  assert.equal((await createWith({ 'X-Forwarded-Host': '127.0.0.1:5497', Origin: 'http://127.0.0.1:5498' })).status, 403);
  assert.equal((await getJson(store, '/api/store/projects')).projects.length, 6);
});

test('bad ids, save numbers, sessions and traversal attempts are refused on every route', { skip }, async () => {
  const data = tempDir();
  const store = await launch({ data });
  const made = await create(store, 'Target');
  const before = tree(data);
  const badIds = ['ABCDEFGHIJKLMNOPQRST', 'a'.repeat(15), 'a'.repeat(33), '..', '%2e%2e', '..%2F..%2Fetc', 'x%00', '%2F',
    `${made.id}%2F..`, `${'a'.repeat(19)}-`, `${made.id}.`, '%C3%28', `${made.id}%0A`, `${made.id}%0D%0A`];
  const routes = [
    ['GET', (id) => `/api/store/projects/${id}`], ['PUT', (id) => `/api/store/projects/${id}`],
    ['DELETE', (id) => `/api/store/projects/${id}`], ['GET', (id) => `/api/store/projects/${id}/saves`],
    ['GET', (id) => `/api/store/projects/${id}/saves/1`], ['POST', (id) => `/api/store/projects/${id}/rename`],
    ['POST', (id) => `/api/store/projects/${id}/duplicate`], ['GET', (id) => `/api/store/projects/${id}/drafts`],
    ['PUT', (id) => `/api/store/projects/${id}/drafts/session-abc`], ['GET', (id) => `/api/store/projects/${id}/exports`],
    ['PUT', (id) => `/api/store/projects/${id}/exports/a.stl`], ['POST', (id) => `/api/store/deleted/${id}/restore`],
    ['GET', (id) => `/api/store/projects/${id}/saves/1/geometry`], ['PUT', (id) => `/api/store/projects/${id}/saves/1/geometry`],
    ['GET', (id) => `/api/store/projects/${id}/used-in`],
  ];
  const headers = { 'X-Foundry-Base-Save': '1', 'Content-Type': 'application/json' };
  for (const [method, path] of routes) {
    for (const id of badIds) {
      const res = await call(store.port, method, path(id), { headers, body: JSON.stringify({ name: 'x' }) });
      assert.ok([400, 404].includes(res.status), `${method} ${path(id)}: ${res.status}`);
    }
    const unknown = await call(store.port, method, path('z'.repeat(20)), { headers, body: project('x') });
    assert.ok([404, 400].includes(unknown.status), `${method} unknown id: ${unknown.status}`);
  }
  const base = `/api/store/projects/${made.id}`;
  for (const path of [`${base}/saves/0`, `${base}/saves/01`, `${base}/saves/-1`, `${base}/saves/1e3`, `${base}/saves/..`,
    `${base}/saves/1/x`, `${base}/drafts/..`, `${base}/drafts/%2e%2e%2f%2e%2e%2fx`, `${base}/exports/..`, `${base}/`, `${base}//saves`,
    '/api/store/../../etc/passwd', '/api/store/projects/../status', '/api/store/', '/api/store', '/api/storex', '/api/store/nothing',
    `/api/store/drafts/..%2F${made.id}`, '/api/store/deleted/x/restore/y', '/api/store/%2e%2e/projects',
    `${base}/saves/0/geometry`, `${base}/saves/01/geometry`, `${base}/saves/1/geometry/x`, `${base}/saves/../geometry`, `${base}/used-in/x`]) {
    const res = await call(store.port, 'GET', path);
    assert.ok([400, 404, 405].includes(res.status), `GET ${path}: ${res.status}`);
  }
  assert.equal((await call(store.port, 'PATCH', base, { body: '{}' })).status, 405);
  assert.equal((await call(store.port, 'GET', `/api/store/changes?${'a=1&'.repeat(20)}`)).status, 400);
  assert.equal((await call(store.port, 'GET', `${base}/drafts/session-ok%0A`)).status, 400);
  assert.equal((await call(store.port, 'POST', '/api/store/status', { body: '{}' })).status, 405);
  assert.deepEqual(tree(data), before, 'nothing changed on disk');
});

test('two saves against the same base at once: exactly one wins', { skip }, async () => {
  const data = tempDir();
  const store = await launch({ data });
  const made = await create(store, 'Race');
  for (let round = 1; round <= 4; round += 1) {
    const results = await Promise.all([0, 1, 2, 3].map((n) => save(store, made.id, round, project(`round ${round} writer ${n}`, 2_000_000))));
    assert.deepEqual(results.map((res) => res.status).sort(), [201, 409, 409, 409], `round ${round}`);
    const winner = results.find((res) => res.status === 201).json();
    assert.equal(winner.save, round + 1);
  }
  const { saves } = await getJson(store, `/api/store/projects/${made.id}/saves`);
  assert.deepEqual(saves.map((entry) => entry.save), [1, 2, 3, 4, 5]);
  assert.equal(saveFiles(data, 'Race').length, 5);
});

// A crash at a named point: the service exits (or is killed while paused) there, and a restart must find the
// old state or the new one and nothing in between.
async function crash(data, point, act, { pause = false } = {}) {
  const store = await launch({ data, env: { FOUNDRY_STORE_TEST_HOOK: `${point}:${pause ? 'pause' : 'exit'}` } });
  const pending = act(store).catch((error) => error);
  if (pause) {
    await store.waitForOutput(`TEST-HOOK ${point}`);
    await store.kill();
  }
  const { code, signal } = await store.exited;
  assert.ok(pause ? signal === 'SIGKILL' : code === 99, `stopped at ${point}: ${code} ${signal}`);
  const result = await pending;
  assert.ok(result instanceof Error, `the request at ${point} cannot have been answered`);
  return launch({ data });
}

function assertConsistent(data) {
  assert.deepEqual(readdirSync(join(data, '.store', 'tmp')), []);
  assert.deepEqual(readdirSync(join(data, '.store', 'intents')), []);
  for (const top of ['Projects', 'Deleted Projects']) {
    for (const folder of readdirSync(join(data, top))) {
      const files = Object.keys(tree(join(data, top, folder)));
      assert.ok(!files.some((name) => name.includes('.~if-')), `temp files left in ${folder}`);
      const record = JSON.parse(readFileSync(join(data, top, folder, '.store', 'project.json')));
      const saved = readdirSync(join(data, top, folder, 'Earlier Saves')).sort();
      assert.deepEqual(saved, record.saves.map((entry) => entry.file).sort(), `${folder}: save files match the record`);
      for (const entry of record.saves) assert.equal(sha256(readFileSync(join(data, top, folder, 'Earlier Saves', entry.file))), entry.sha256);
      const latest = record.saves.at(-1);
      assert.equal(sha256(readFileSync(join(data, top, folder, `${record.folder}.foundry.json`))), latest.sha256, `${folder}: latest file`);
      if (top === 'Projects') assert.equal(record.folder, folder);
    }
  }
}

test('a crash while a large body is arriving, or between the steps of a save, leaves a consistent store', { skip }, async () => {
  const data = tempDir();
  let store = await launch({ data });
  const made = await create(store, 'Crash');
  await store.kill();

  // Killed mid-upload: the temp file is removed at start-up and nothing changes.
  store = await crash(data, 'upload:receiving', (s) => save(s, made.id, 1, project('huge', 30_000_000)), { pause: true });
  assertConsistent(data);
  assert.deepEqual((await getJson(store, `/api/store/projects/${made.id}/saves`)).saves.map((s) => s.save), [1]);
  await store.kill();

  // Save file written, record not yet: the whole body is on disk, so start-up adopts it as save 2 (marked as
  // recovered) rather than throwing it away. The client was never told; sending the same body again is a 200.
  store = await crash(data, 'save:file-written', (s) => save(s, made.id, 1, project('two')));
  assertConsistent(data);
  const adopted = (await getJson(store, `/api/store/projects/${made.id}/saves`)).saves;
  assert.deepEqual(adopted.map((s) => [s.save, s.recovered ?? false]), [[1, false], [2, true]]);
  assert.deepEqual((await call(store.port, 'GET', `/api/store/projects/${made.id}`)).body, project('two'));
  const again = await save(store, made.id, 1, project('two'));
  assert.equal(again.status, 200);
  assert.equal(again.json().save, 2);
  const status = await getJson(store, '/api/store/status');
  assert.ok(status.problems.some((p) => p.kind === 'recovered' && p.project === made.id), JSON.stringify(status.problems));
  await store.kill();

  // Record written, latest file not yet re-pointed: the save stands and start-up fixes the latest file.
  store = await crash(data, 'save:committed', (s) => save(s, made.id, 2, project('three')));
  assertConsistent(data);
  assert.deepEqual((await getJson(store, `/api/store/projects/${made.id}/saves`)).saves.map((s) => s.save), [1, 2, 3]);
  assert.deepEqual(readFileSync(join(data, 'Projects', 'Crash', 'Crash.foundry.json')), project('three'));
  await store.kill();

  // A new project staged in .store/tmp but not yet moved into Projects/: it does not exist.
  store = await crash(data, 'create:staged', (s) => create(s, 'Never'));
  assertConsistent(data);
  assert.deepEqual((await getJson(store, '/api/store/projects')).projects.map((p) => p.name), ['Crash']);
  await store.kill();

  // An export renamed into place but not yet recorded: start-up records it.
  store = await crash(data, 'export:file-written', (s) => call(s.port, 'PUT', `/api/store/projects/${made.id}/exports/part.stl`, { body: 'solid x' }));
  assertConsistent(data);
  const exported = (await getJson(store, `/api/store/projects/${made.id}/exports`)).exports;
  assert.deepEqual(exported.map((e) => [e.name, e.sha256]), [['part.stl', sha256('solid x')]]);
  await store.kill();

  // A draft body written, its record not: no draft, no stray body.
  store = await crash(data, 'draft:body-written', (s) => call(s.port, 'PUT', `/api/store/projects/${made.id}/drafts/session-crash`, { body: project('d') }));
  assert.deepEqual((await getJson(store, `/api/store/projects/${made.id}/drafts`)).drafts, []);
  assert.deepEqual(readdirSync(join(data, '.store', 'drafts', made.id)), []);
});

test('a crash between the steps of a rename, delete or restore is finished at start-up', { skip }, async () => {
  for (const point of ['move:intent-written', 'move:folder-moved', 'move:record-written']) {
    const data = tempDir();
    let store = await launch({ data });
    const made = await create(store, 'Old Name');
    await save(store, made.id, 1, project('second'));
    await store.kill();

    store = await crash(data, point, (s) => post(s, `/api/store/projects/${made.id}/rename`, { name: 'New Name' }));
    assertConsistent(data);
    assert.deepEqual(readdirSync(join(data, 'Projects')), ['New Name'], point);
    assert.deepEqual(readdirSync(join(data, 'Projects', 'New Name')).filter((n) => n.endsWith('.foundry.json')), ['New Name.foundry.json']);
    const listed = (await getJson(store, '/api/store/projects')).projects;
    assert.deepEqual(listed.map((p) => [p.id, p.name, p.folder, p.save]), [[made.id, 'New Name', 'New Name', 2]], point);
    await store.kill();

    store = await crash(data, point, (s) => call(s.port, 'DELETE', `/api/store/projects/${made.id}`));
    assertConsistent(data);
    assert.deepEqual(readdirSync(join(data, 'Projects')), [], point);
    assert.equal(readdirSync(join(data, 'Deleted Projects')).length, 1);
    assert.deepEqual((await getJson(store, '/api/store/deleted')).projects.map((p) => p.id), [made.id]);
    await store.kill();

    store = await crash(data, point, (s) => post(s, `/api/store/deleted/${made.id}/restore`, {}));
    assertConsistent(data);
    assert.deepEqual(readdirSync(join(data, 'Projects')), ['New Name'], point);
    assert.deepEqual(readdirSync(join(data, 'Deleted Projects')), []);
    assert.deepEqual((await call(store.port, 'GET', `/api/store/projects/${made.id}`)).body, project('second'));
    assert.equal((await save(store, made.id, 2, project('third'))).json().save, 3);
    await store.kill();
  }
});

test('a second service on the same data folder refuses to start', { skip }, async () => {
  const data = tempDir();
  await launch({ data });
  const second = await startStore({ data }).then((store) => { store.kill(); return null; }, (error) => error);
  assert.ok(second, 'the second service must not start');
  assert.notEqual(second.code, 0);
  assert.match(second.err, /another store service is already using this data folder/);
  const missing = await startStore({ data: join(data, 'missing') }).then((store) => { store.kill(); return null; }, (error) => error);
  assert.match(missing.err, /data folder does not exist/);
  const nested = await startStore({ data, mirror: join(data, 'Projects') }).then((store) => { store.kill(); return null; }, (error) => error);
  assert.match(nested.err, /must be separate folders/);
});

test('a stalled upload is dropped and its temp file removed', { skip }, async () => {
  const data = tempDir();
  const store = await launch({ data, env: { FOUNDRY_STORE_TEST_TIMING: 'socket=1' } });
  const made = await create(store, 'Slow');
  const closed = await new Promise((resolve, reject) => {
    const started = Date.now();
    const socket = connect(store.port, '127.0.0.1', () => {
      socket.write(`PUT /api/store/projects/${made.id} HTTP/1.1\r\nHost: 127.0.0.1\r\nX-Foundry-Store: 1\r\n`
        + 'X-Foundry-Base-Save: 1\r\nContent-Length: 100000\r\n\r\n{"format":"idea-foundry-project"');
    });
    socket.on('data', () => {});
    socket.on('close', () => resolve(Date.now() - started));
    socket.on('error', reject);
  });
  assert.ok(closed < 30000, `closed after ${closed} ms`); // Never dropped would be never closed.
  assert.deepEqual(readdirSync(join(data, '.store', 'tmp')), []);
  assert.deepEqual((await getJson(store, `/api/store/projects/${made.id}/saves`)).saves.map((s) => s.save), [1]);
});

test('symlinks inside the store are refused, never followed', { skip }, async () => {
  const data = tempDir();
  const outside = tempDir('store-outside-');
  let store = await launch({ data });
  const made = await create(store, 'Linked');
  mkdirSync(join(outside, 'Exports'));
  symlinkSync(join(outside, 'Exports'), join(data, 'Projects', 'Linked', 'Exports'));
  const res = await call(store.port, 'PUT', `/api/store/projects/${made.id}/exports/a.stl`, { body: 'solid' });
  assert.equal(res.status, 500);
  assert.deepEqual(readdirSync(join(outside, 'Exports')), []);
  assert.equal((await call(store.port, 'GET', `/api/store/projects/${made.id}/exports/a.stl`)).status, 404);

  renameSync(join(data, 'Projects', 'Linked', 'Earlier Saves'), join(outside, 'saves'));
  symlinkSync(join(outside, 'saves'), join(data, 'Projects', 'Linked', 'Earlier Saves'));
  assert.equal((await call(store.port, 'GET', `/api/store/projects/${made.id}`)).status, 500);
  assert.equal((await save(store, made.id, 1, project('x'))).status, 500);
  assert.equal(readdirSync(join(outside, 'saves')).length, 1);

  // A project folder that is itself a symlink is not served after a restart.
  await store.kill();
  mkdirSync(join(outside, 'Fake'));
  symlinkSync(join(outside, 'Fake'), join(data, 'Projects', 'Fake'));
  store = await launch({ data });
  assert.deepEqual((await getJson(store, '/api/store/projects')).projects.map((p) => p.name), ['Linked']);
  assert.match(store.output.err, /ignoring the symlink Projects\/Fake/);
});
