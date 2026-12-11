// src/store-client.js against a real deploy/store.py (tests/store-helpers.js starts it on a free port with temp folders):
// detection, create / save / conflict / force / unchanged, reading the latest and any save, the saves list, rename, duplicate,
// delete and restore, drafts (of a project and never-saved ones), exports, the change feed with long polling, gzip uploads,
// percent-encoded headers, cancelling, timeouts and the error kinds the app reports in plain words.
import assert from 'node:assert/strict';
import { appendFileSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { gunzipSync } from 'node:zlib';
import { STORE_API, StoreError, createStoreClient, gzipBlob, newSessionId } from '../src/store-client.js';
import { faults, noPython, removeTempDirs, startStore, tempDir } from './store-helpers.js';

const skip = noPython;
const running = [];
after(async () => {
  await Promise.all(running.splice(0).map((store) => store.kill()));
  removeTempDirs();
});
async function launch(options = {}) {
  const store = await startStore({ data: tempDir('store-client-'), ...options });
  running.push(store);
  return { store, client: createStoreClient({ base: `http://127.0.0.1:${store.port}/api/store/` }) };
}
const body = (label, pad = 0) => `{"format":"idea-foundry-project","version":1,"name":${JSON.stringify(label)},"pad":"${'x'.repeat(pad)}"}`;
const rejects = async (promise, kind, what) => {
  const error = await promise.then(() => null, (cause) => cause);
  assert.ok(error instanceof StoreError, `${what}: a StoreError (got ${error})`);
  assert.equal(error.kind, kind, `${what}: ${error.message}`);
  return error;
};

test('gzipBlob compresses a string or a Blob and reports the bytes read', async () => {
  const text = body('gz', 200000);
  const seen = [];
  const packed = await gzipBlob(text, { onProgress: (done, total) => seen.push([done, total]) });
  assert.ok(packed.size < text.length / 20, 'repeated text compresses well');
  assert.equal(gunzipSync(Buffer.from(await packed.arrayBuffer())).toString(), text);
  assert.equal(seen.at(-1)[0], text.length);
  assert.equal(seen.at(-1)[1], text.length);
  assert.equal(gunzipSync(Buffer.from(await (await gzipBlob(new Blob(['abc']))).arrayBuffer())).toString(), 'abc');
  const ids = new Set(Array.from({ length: 50 }, () => newSessionId()));
  assert.equal(ids.size, 50);
  for (const id of ids) assert.match(id, /^[A-Za-z0-9_-]{22}$/);
});

test('detect: a store answers its status; no store, an old page, an error or silence mean none', { skip }, async () => {
  const { client } = await launch();
  const status = await client.detect();
  assert.equal(status.api, STORE_API);
  assert.equal(status.mirror.state, 'off');
  const fake = (answer) => createStoreClient({ fetch: async () => answer });
  assert.equal(await fake(new Response('{"store": false}', { status: 404 })).detect(), null, 'serve.py without --store');
  assert.equal(await fake(new Response('<!doctype html><title>app</title>', { status: 200, headers: { 'Content-Type': 'text/html' } })).detect(), null, 'a dev server answering the page');
  assert.equal(await fake(new Response('{"error":"the project store is not answering","store":true}', { status: 502 })).detect(), null, 'a store that is down');
  assert.equal(await fake(new Response('{"api": 2}', { status: 200 })).detect(), null, 'a newer API');
  assert.equal(await createStoreClient({ fetch: async () => { throw new TypeError('fetch failed'); } }).detect(), null, 'no answer at all');
  const silent = createStoreClient({ fetch: (url, { signal }) => new Promise((resolve, reject) => signal.addEventListener('abort', () => reject(signal.reason))) });
  const started = Date.now();
  assert.equal(await silent.detect({ ms: 200 }), null, 'silence');
  assert.ok(Date.now() - started < 2000);
});

test('probe: a store, a definite "no store here", or a store that did not answer (store-expected)', { skip }, async () => {
  const { client, store } = await launch();
  const found = await client.probe();
  assert.equal(found.state, 'store');
  assert.equal(found.status.api, STORE_API);
  const fake = (answer) => createStoreClient({ fetch: async () => (typeof answer === 'function' ? answer() : answer.clone()) });
  const none404 = new Response('{"store": false}', { status: 404 });
  const none200 = new Response('{"store": false}', { status: 200 });
  const page = new Response('<!doctype html><title>app</title>', { status: 200, headers: { 'Content-Type': 'text/html' } });
  const bare404 = new Response('Not Found', { status: 404 });
  for (const seen of [false, true]) {
    // serve.py without --store answers {"store": false}, today with 404 and soon with 200: no store, wherever it is asked.
    assert.equal((await fake(none404).probe({ seen })).state, 'none', `404 {"store": false}, seen ${seen}`);
    assert.equal((await fake(none200).probe({ seen })).state, 'none', `200 {"store": false}, seen ${seen}`);
    // The store did not answer: a proxy's 502, the Vite proxy's bare 500, no answer at all, silence.
    assert.equal((await fake(new Response('{"error":"the project store is not answering","store":true}', { status: 502 })).probe({ seen })).state, 'down');
    assert.equal((await fake(new Response('', { status: 500 })).probe({ seen })).state, 'down');
    assert.equal((await createStoreClient({ fetch: async () => { throw new TypeError('fetch failed'); } }).probe({ seen })).state, 'down');
    const silent = createStoreClient({ fetch: (url, { signal }) => new Promise((resolve, reject) => signal.addEventListener('abort', () => reject(signal.reason))) });
    const answer = await silent.probe({ ms: 100, seen });
    assert.equal(answer.state, 'down');
    assert.equal(answer.error.kind, 'timeout');
  }
  // A server that knows nothing of /api/store/ means no store, unless a store has answered at this address before: then it is
  // something in front of the store answering in its place, and the page keeps expecting the store.
  assert.equal((await fake(bare404).probe({ seen: false })).state, 'none');
  assert.equal((await fake(page).probe({ seen: false })).state, 'none');
  assert.equal((await fake(bare404).probe({ seen: true })).state, 'down');
  assert.equal((await fake(page).probe({ seen: true })).state, 'down');
  await store.kill();
  assert.equal((await client.probe()).state, 'down', 'the store stopped');
});

test('only the store\'s own JSON says a project is gone; arguments are refused through the promise, never thrown', async () => {
  const id = 'abcdefghij0123456789';
  const answering = (status, text) => createStoreClient({ fetch: async () => new Response(text, { status }) });
  await rejects(answering(404, '{"error":"no such project"}').saves(id), 'gone', 'the store\'s 404');
  await rejects(answering(410, '{"error":"deleted","deleted":true}').saves(id), 'deleted', 'the store\'s 410');
  // A reverse proxy's 404 page is not "this project is gone": a save must never unbind a tab on it.
  const proxy = await rejects(answering(404, '<html>Not Found</html>').saves(id), 'improper', 'a bare 404');
  assert.equal(proxy.status, 404);
  await rejects(answering(410, '').save(id, { body: 'x', base: 1 }), 'improper', 'a bare 410');
  // Bad arguments: a rejected promise (one .catch handles them), not a synchronous throw.
  const client = answering(200, '{}');
  const calls = [
    () => client.save('NOT AN ID', { body: 'x', base: 1 }), () => client.save(id, { body: 'x', base: 0 }), () => client.save(id, { body: 'x', base: 1, session: 'bad!' }),
    () => client.deleteDraft(id, 'bad!'), () => client.deleteDraft(id, null), () => client.putDraft(id, '../x', { body: 'x' }), () => client.getDraft(null, 7),
    () => client.open('../etc'), () => client.create({ body: 'x', session: 'no good' }), () => client.rename('x', 'y'),
  ];
  for (const call of calls) {
    let result;
    assert.doesNotThrow(() => { result = call(); });
    await rejects(result, 'refused', String(call));
  }
});

test('an upload stopped or timed out after its request started says the store may have it (`sent`); before that, it does not', async () => {
  const id = 'abcdefghij0123456789';
  const hanging = createStoreClient({ fetch: (url, { signal }) => new Promise((resolve, reject) => signal.addEventListener('abort', () => reject(signal.reason))) });
  const controller = new AbortController();
  const saving = hanging.save(id, { body: 'x', base: 1, signal: controller.signal });
  setTimeout(() => controller.abort(), 50);
  const stopped = await rejects(saving, 'aborted', 'stopped while sending');
  assert.equal(stopped.sent, true);
  // Stopped while still compressing: nothing went out.
  const before = new AbortController();
  before.abort();
  const early = await rejects(hanging.save(id, { body: 'x', base: 1, signal: before.signal }), 'aborted', 'stopped before sending');
  assert.notEqual(early.sent, true);
  // An answer that is cut off after its headers came: the store had the whole body.
  const cut = createStoreClient({ fetch: async () => new Response(new ReadableStream({ start(c) { c.error(new TypeError('network error')); } }), { status: 201 }) });
  const lost = await cut.save(id, { body: 'x', base: 1 }).then(() => null, (error) => error);
  assert.ok(lost instanceof StoreError);
});

test('create, save with a base, conflict, force, unchanged, and every save read back', { skip }, async () => {
  const { client } = await launch();
  const session = newSessionId();
  const progress = [];
  const made = await client.create({ body: body('one', 50000), name: 'Gehäuse / Deckel', machine: 'Werkstatt-PC ✓', note: 'first, 100%', session, onProgress: (step) => progress.push(step.phase) });
  assert.equal(made.save, 1);
  assert.equal(made.name, 'Gehäuse / Deckel');
  assert.ok(made.compressedBytes < 2000, 'the upload was compressed');
  assert.ok(progress.includes('compress') && progress.includes('upload'));

  const second = await client.save(made.id, { body: body('two'), base: 1, machine: 'Laptop', session });
  assert.equal(second.save, 2);
  const conflict = await client.save(made.id, { body: body('stale'), base: 1, machine: 'Desk' });
  assert.equal(conflict.conflict, true);
  assert.equal(conflict.latest.save, 2);
  assert.equal(conflict.latest.machine, 'Laptop');
  const forced = await client.save(made.id, { body: body('mine'), base: 'force', machine: 'Desk', note: 'made from save 1' });
  assert.equal(forced.save, 3);
  const same = await client.save(made.id, { body: body('mine'), base: 3 });
  assert.equal(same.unchanged, true);
  assert.equal(same.save, 3);
  await assert.rejects(client.save(made.id, { body: body('x'), base: 0 }), StoreError);

  const latest = await client.open(made.id);
  assert.equal(latest.text, body('mine'));
  assert.equal(latest.save, 3);
  assert.equal(latest.name, 'Gehäuse / Deckel');
  assert.equal(latest.machine, 'Desk');
  assert.equal(latest.deleted, false);
  const seen = [];
  const first = await client.open(made.id, { save: 1, onProgress: (step) => seen.push(step), expected: 50000 });
  assert.equal(first.text, body('one', 50000));
  assert.equal(first.save, 1);
  assert.equal(first.machine, 'Werkstatt-PC ✓');
  assert.ok(seen.length >= 1 && seen.at(-1).done > 1000 && seen.at(-1).total === 50000);
  const { saves } = await client.saves(made.id);
  assert.deepEqual(saves.map((entry) => [entry.save, entry.machine, entry.note]), [[1, 'Werkstatt-PC ✓', 'first, 100%'], [2, 'Laptop', ''], [3, 'Desk', 'made from save 1']]);
  const listed = await client.list();
  assert.equal(listed.length, 1);
  assert.equal(listed[0].save, 3);
  await rejects(client.open(made.id, { save: 9 }), 'gone', 'a save that does not exist');
  await rejects(client.open('0123456789abcdef'), 'gone', 'a project that does not exist');
  await assert.rejects(client.open('../etc'), StoreError, 'ids are checked before any request');
});

test('rename, duplicate, delete to Deleted Projects, writes refused while deleted, restore', { skip }, async () => {
  const { client } = await launch();
  const made = await client.create({ body: body('a'), name: 'Bracket' });
  assert.equal((await client.rename(made.id, 'Bracket v2')).name, 'Bracket v2');
  const copy = await client.duplicate(made.id, 'Bracket copy', { machine: 'Desk' });
  assert.equal(copy.save, 1);
  assert.deepEqual(copy.source, { id: made.id, save: 1 });
  assert.equal((await client.open(copy.id)).text, body('a'));
  const gone = await client.remove(made.id);
  assert.equal(gone.deleted, true);
  assert.deepEqual((await client.list()).map((item) => item.name), ['Bracket copy']);
  assert.deepEqual((await client.listDeleted()).map((item) => item.name), ['Bracket v2']);
  const stillReadable = await client.open(made.id);
  assert.equal(stillReadable.deleted, true);
  const refused = await rejects(client.save(made.id, { body: body('b'), base: 1 }), 'deleted', 'a save to a deleted project');
  assert.equal(refused.status, 410);
  await client.restore(made.id);
  assert.deepEqual((await client.list()).map((item) => item.name).sort(), ['Bracket copy', 'Bracket v2']);
});

test('drafts: a project\'s and never-saved ones, with name, machine and base save; a save or create removes its own', { skip }, async () => {
  const { client } = await launch();
  const mine = newSessionId(), other = newSessionId();
  const made = await client.create({ body: body('a'), name: 'Housing' });
  const put = await client.putDraft(made.id, other, { body: body('draft', 1000), base: 1, machine: 'Laptop', name: 'Housing' });
  assert.equal(put.baseSave, 1);
  assert.equal(put.name, 'Housing');
  await client.putDraft(made.id, mine, { body: body('mine'), base: 1, machine: 'Desk' });
  const drafts = await client.drafts(made.id);
  assert.deepEqual(drafts.map((item) => item.session), [mine, other]);
  const read = await client.getDraft(made.id, other);
  assert.equal(read.text, body('draft', 1000));
  assert.equal(read.baseSave, 1);
  assert.equal(read.machine, 'Laptop');
  await client.save(made.id, { body: body('b'), base: 1, session: mine });
  assert.deepEqual((await client.drafts(made.id)).map((item) => item.session), [other], 'the save removed this session\'s draft');
  assert.deepEqual(await client.deleteDraft(made.id, other), { deleted: true });
  await rejects(client.deleteDraft(made.id, other), 'gone', 'a draft deleted twice');

  await client.putDraft(null, mine, { body: body('new'), machine: 'Desk', name: 'Not saved yet' });
  const unsaved = await client.drafts(null);
  assert.deepEqual(unsaved.map((item) => [item.session, item.name, item.machine]), [[mine, 'Not saved yet', 'Desk']]);
  assert.equal((await client.getDraft(null, mine)).text, body('new'));
  await client.create({ body: body('new'), name: 'Now saved', session: mine });
  assert.deepEqual(await client.drafts(null), [], 'creating the project removed its never-saved draft');
  await assert.rejects(client.putDraft(null, 'bad id!', { body: body('x') }), StoreError);
});

test('exports: STL compressed on the way, 3MF as it is; the same name overwrites; listed and downloadable', { skip }, async () => {
  const { client } = await launch();
  const made = await client.create({ body: body('a'), name: 'Part' });
  const stl = new Uint8Array(84 + 50 * 200).fill(7);
  const first = await client.putExport(made.id, 'Part.stl', stl);
  assert.equal(first.created, true);
  assert.equal(first.bytes, stl.length);
  const again = await client.putExport(made.id, 'part.STL', stl.slice(0, 200));
  assert.equal(again.created, false);
  assert.equal(again.name, 'Part.stl');
  await client.putExport(made.id, 'Part plate.3mf', new Blob([new Uint8Array([80, 75, 3, 4, 1, 2, 3])]));
  const listed = await client.exports(made.id);
  assert.deepEqual(listed.map((item) => [item.name, item.bytes]), [['Part plate.3mf', 7], ['Part.stl', 200]]);
  const downloaded = await fetch(client.exportUrl(made.id, 'Part plate.3mf'));
  assert.equal(downloaded.status, 200);
  assert.deepEqual([...new Uint8Array(await downloaded.arrayBuffer())], [80, 75, 3, 4, 1, 2, 3]);
  await rejects(client.putExport(made.id, 'Part.obj', stl), 'refused', 'only .stl, .3mf and .step');
  // A STEP file (text) is sent compressed like an STL and comes back as it was, as model/step.
  const step = new TextEncoder().encode(`ISO-10303-21;\nHEADER;\n${'#1 = CARTESIAN_POINT(\'\',(0.,0.,0.));\n'.repeat(200)}END-ISO-10303-21;\n`);
  assert.equal((await client.putExport(made.id, 'Part.step', step)).bytes, step.length);
  const stepFile = await fetch(client.exportUrl(made.id, 'Part.step'));
  assert.equal(stepFile.headers.get('content-type'), 'model/step');
  assert.deepEqual(new Uint8Array(await stepFile.arrayBuffer()), step);
});

test('the change feed: a cursor, plain and long polls, a reset cursor, and a poll that is stopped', { skip }, async () => {
  const { client } = await launch();
  const start = await client.changes();
  assert.equal(start.reset, false);
  assert.deepEqual(start.changes, []);
  const made = await client.create({ body: body('a'), name: 'Feed' });
  const next = await client.changes(start.cursor);
  assert.deepEqual(next.changes.map((change) => [change.id, change.kind, change.save]), [[made.id, 'created', 1]]);
  const waiting = client.changes(next.cursor, { wait: 10 });
  const began = Date.now();
  setTimeout(() => { void client.save(made.id, { body: body('b'), base: 1 }); }, 150);
  const woke = await waiting;
  assert.ok(Date.now() - began < 5000, 'the long poll answered when the change arrived');
  assert.deepEqual(woke.changes.map((change) => [change.kind, change.save, change.name]), [['saved', 2, 'Feed']]);
  assert.equal((await client.changes('stale.1')).reset, true);
  const controller = new AbortController();
  const stopped = client.changes(woke.cursor, { wait: 20, signal: controller.signal });
  setTimeout(() => controller.abort(), 100);
  await rejects(stopped, 'aborted', 'a long poll stopped by its signal');
});

test('failures: no answer, a store that stopped, a full disk, a silent server, a stopped upload', { skip }, async () => {
  const { store, client } = await launch();
  const made = await client.create({ body: body('a'), name: 'Kept' });
  await store.kill();
  await rejects(client.list(), 'unreachable', 'the store stopped');
  await rejects(client.save(made.id, { body: body('b'), base: 1 }), 'unreachable', 'a save while the store is stopped');

  const fake = (status, answer) => createStoreClient({ fetch: async () => new Response(JSON.stringify(answer), { status, headers: { 'Content-Type': 'application/json' } }) });
  const full = await rejects(fake(507, { error: 'no space left on the store disk' }).save(made.id, { body: body('b'), base: 1 }), 'full', '507');
  assert.equal(full.message, 'no space left on the store disk');
  await rejects(fake(413, { error: 'the body is larger than 400 MB' }).create({ body: body('b'), name: 'x' }), 'too-large', '413');
  await rejects(fake(502, { error: 'the project store is not answering', store: true }).list(), 'unreachable', 'serve.py with a store that is down');
  await rejects(fake(500, { error: 'internal error in the store' }).list(), 'server', '500');
  const proxy = createStoreClient({ fetch: async () => new Response('', { status: 500 }) });
  await rejects(proxy.list(), 'unreachable', 'a proxy in front that cannot reach the store (500, no JSON)');

  // A server that takes the request and never answers: the timeout says so.
  const silent = createServer(() => {});
  await new Promise((resolve) => silent.listen(0, '127.0.0.1', resolve));
  try {
    const slow = createStoreClient({ base: `http://127.0.0.1:${silent.address().port}/api/store/`, timeout: 300 });
    await rejects(slow.list(), 'timeout', 'a silent server');
    const controller = new AbortController();
    const upload = slow.save(made.id, { body: body('big', 100000), base: 1, signal: controller.signal });
    setTimeout(() => controller.abort(), 50);
    await rejects(upload, 'aborted', 'an upload stopped by its signal');
  } finally {
    silent.closeAllConnections?.();
    await new Promise((resolve) => silent.close(resolve));
  }
});

test('the store\'s own failures: an unconfirmed save, a held project, a damaged save, a busy change feed', { skip }, async () => {
  const fault = faults();
  const data = tempDir('store-client-');
  const { client } = await launch({ data, env: fault.env });
  const made = await client.create({ body: body('a'), name: 'Unsure' });
  fault.on('record-dirsync');
  const unsure = await rejects(client.save(made.id, { body: body('b'), base: 1 }), 'uncertain', 'a commit the disk did not confirm');
  assert.equal(unsure.status, 500);
  fault.off('record-dirsync');
  await rejects(client.save(made.id, { body: body('c'), base: 1 }), 'held', 'the project is held until a restart');
  await rejects(client.open(made.id), 'held', 'reading it too');
  // A save file that is not the size its record says is not served.
  const other = await client.create({ body: body('x'), name: 'Damaged' });
  const record = JSON.parse(readFileSync(join(data, 'Projects', 'Damaged', '.store', 'project.json'), 'utf8'));
  appendFileSync(join(data, 'Projects', 'Damaged', 'Earlier Saves', record.saves[0].file), ' extra');
  await rejects(client.open(other.id), 'damaged', 'a damaged save');
  const status = await client.status();
  assert.ok(status.problemCount >= 2 && status.problems.some((item) => item.kind === 'damaged-save'));
  assert.ok((await client.list()).find((item) => item.id === other.id).problem);
  // retryAfter passes through.
  const busy = createStoreClient({ fetch: async () => new Response(JSON.stringify({ cursor: 'x.1', reset: false, changes: [], retryAfter: 2 }), { status: 200, headers: { 'Retry-After': '2' } }) });
  assert.equal((await busy.changes('x.1', { wait: 25 })).retryAfter, 2);
});

test('linked parts: a save carries the projects it links to; geometry per save is absent, kept, read back; used-in', { skip }, async () => {
  const { client } = await launch();
  const part = await client.create({ body: body('Bracket'), name: 'Bracket', machine: 'Workshop PC' });
  const host = await client.create({ body: body('Frame'), name: 'Frame', uses: [{ id: part.id, save: 1 }] });
  const plain = await client.create({ body: body('Plain'), name: 'Plain', uses: [] });
  const list = Object.fromEntries((await client.list()).map((item) => [item.name, item]));
  assert.deepEqual(list.Frame.uses, [{ id: part.id, save: 1 }]);
  assert.deepEqual(list.Plain.uses, [], 'an empty list sends nothing');
  assert.equal(list.Bracket.usedInCount, 1);
  assert.deepEqual(await client.usedIn(part.id), [{ id: host.id, name: 'Frame', save: 1, pinned: 1 }]);
  assert.equal((await client.save(host.id, { body: body('Frame 2'), base: 1, uses: [{ id: part.id, save: 1 }, { id: plain.id, save: 1 }] })).save, 2);
  assert.equal((await client.list()).find((item) => item.name === 'Plain').usedInCount, 1);
  await rejects(client.save(host.id, { body: body('x'), base: 2, uses: [{ id: 'BAD', save: 1 }] }), 'refused', 'a bad id is refused before sending');

  assert.equal(await client.geometry(part.id, 1), null, 'no geometry yet: null, not an error');
  const text = JSON.stringify({ format: 'idea-foundry-part-geometry', project: { id: part.id, save: 1 }, version: 2, bodies: [] });
  const kept = await client.putGeometry(part.id, 1, text);
  assert.equal(kept.save, 1);
  assert.equal((await client.putGeometry(part.id, 1, text)).unchanged, true);
  // Other bytes for a kept save: the first one wins (conflict, nothing changed) unless the app replaces a copy it proved bad.
  const other = JSON.stringify({ format: 'idea-foundry-part-geometry', project: { id: part.id, save: 1 }, version: 2, bodies: [1] });
  assert.equal((await client.putGeometry(part.id, 1, other)).conflict, true);
  assert.equal((await client.geometry(part.id, 1)).text, text);
  assert.equal((await client.putGeometry(part.id, 1, other, { replace: true })).save, 1);
  assert.equal((await client.geometry(part.id, 1)).text, other);
  assert.equal((await client.putGeometry(part.id, 1, text, { replace: true })).save, 1);
  const got = await client.geometry(part.id, 1);
  assert.equal(got.text, text);
  assert.equal(got.save, 1);
  assert.equal(got.name, 'Bracket');
  assert.deepEqual((await client.saves(part.id)).saves.map((entry) => entry.geometry), [true]);
  await rejects(client.geometry(part.id, 2), 'gone', 'a save that does not exist');
  await rejects(client.geometry('z'.repeat(20), 1), 'gone', 'a project that does not exist');
  await rejects(client.putGeometry(part.id, 1, '{"format":"idea-foundry-project"}'), 'refused', 'not geometry');
  await rejects(client.geometry(part.id, 0), 'refused', 'a bad save number');
});

test('the numbers of the store\'s lists are whole numbers before a page puts them into HTML', async () => {
  const answer = (value) => createStoreClient({ fetch: async () => new Response(JSON.stringify(value), { status: 200 }) });
  const id = 'a'.repeat(20);
  const list = await answer({ projects: [
    { id, name: 'Good', save: 3, usedInCount: 2, uses: [{ id, save: 1 }, { id, save: '<b>2</b>' }, { id: 7, save: 1 }] },
    { id, name: 'Bad save', save: '<img src=x onerror=alert(1)>', usedInCount: 0, uses: [] },
    { id, name: 'Bad count', save: 1, usedInCount: '<i>', uses: null },
  ] }).list();
  assert.deepEqual(list.map((item) => [item.name, item.save, item.usedInCount, item.uses]), [['Good', 3, 2, [{ id, save: 1 }]], ['Bad count', 1, 0, null]]);
  const saves = await answer({ id, name: 'P', saves: [{ save: 1, uses: [{ id, save: 1.5 }] }, { save: '2"><script>' }] }).saves(id);
  assert.deepEqual(saves.saves, [{ save: 1, uses: [] }]);
  const usedIn = await answer({ usedIn: [{ id, name: 'H', save: 2, pinned: 1 }, { id, name: 'X', save: 2, pinned: '1<b>' }] }).usedIn(id);
  assert.deepEqual(usedIn.map((item) => item.name), ['H']);
});
