// src/project-offload.js: project bodies for the store read and written off the page's thread, with the same rules as project.js.
// A fake worker stands in for the browser's; the inline path is the real project.js.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { gunzipSync } from 'node:zlib';
import { createProjectOffload } from '../src/project-offload.js';
import { parseProject, serializeProject } from '../src/project.js';

const box = (id) => ({ id, type: 'box', operation: 'new', placement: { origin: 'XY' }, u: 0, v: 0, length: 10, width: 10, height: 10 });
const text = serializeProject({ name: 'Bracket', features: [box('f1'), box('f2')] });
const unzip = async (blob) => gunzipSync(Buffer.from(await blob.arrayBuffer())).toString();

test('without a worker the same work runs inline: parse validates, prepare writes and compresses', async () => {
  const offload = createProjectOffload({ makeWorker: () => { throw new Error('no workers here'); } });
  const parsed = await offload.parse(new Blob([text]));
  assert.equal(parsed.project.name, 'Bracket');
  assert.equal(parsed.project.features.length, 2);
  assert.equal(parsed.bytes, text.length);
  await assert.rejects(offload.parse('{"format":"something else"}'), /not an Idea Foundry project file/);
  const written = await offload.prepare(parsed.project, 'Renamed');
  assert.equal(written.steps, 2);
  const back = parseProject(await unzip(written.blob));
  assert.equal(back.name, 'Renamed');
  assert.deepEqual(back.features, parsed.project.features);
  assert.equal(written.bytes, Buffer.byteLength(await unzip(written.blob)));
  await assert.rejects(offload.prepare({ features: [{ ...box('f1'), length: Number.NaN }], metadata: {}, timelinePosition: 1 }, 'x'), /not finite/);
});

// A worker that answers each message when told to, like a busy browser worker.
function fakeWorker(log) {
  const target = new EventTarget();
  const pending = [];
  return Object.assign(target, {
    pending, terminated: false,
    postMessage(message) { log.push(message.op); pending.push(message); },
    terminate() { this.terminated = true; },
    answer(result) { const message = pending.shift(); target.dispatchEvent(Object.assign(new Event('message'), { data: { id: message.id, ok: true, ...result } })); },
    fail() { target.dispatchEvent(Object.assign(new Event('error'), { preventDefault() {} })); },
  });
}

test('a save has a worker of its own: it never waits behind, and never stops, an open, a restore, an import or a draft', async () => {
  const workers = [];
  const log = [];
  const offload = createProjectOffload({ makeWorker: () => { const worker = fakeWorker(log); workers.push(worker); return worker; } });
  // A reload brings two tabs back (two parses), an import prepares a file, a draft is being prepared.
  const restoreA = offload.parse('a');
  const restoreB = offload.parse('b');
  const imported = offload.prepare({ features: [box('f1')], metadata: {}, timelinePosition: 1 }, 'Imported');
  const draft = offload.prepare({ features: [box('f1')], metadata: {}, timelinePosition: 1 }, 'Draft', { urgent: false });
  assert.equal(workers.length, 1);
  const save = offload.prepare({ features: [box('f1')], metadata: {}, timelinePosition: 1 }, 'Save', { urgent: true });
  assert.equal(workers.length, 2, 'the save goes to a worker of its own');
  assert.equal(workers[0].terminated, false, 'nothing else is stopped');
  assert.equal(workers[1].pending.length, 1);
  workers[1].answer({ blob: new Blob(['x']), bytes: 1, sha256: 'f'.repeat(64), steps: 1 });
  assert.equal((await save).steps, 1, 'the save is done while the others still run');
  workers[0].answer({ project: { name: 'a' }, bytes: 1 });
  workers[0].answer({ project: { name: 'b' }, bytes: 1 });
  workers[0].answer({ blob: new Blob(['i']), bytes: 1, steps: 1 });
  workers[0].answer({ blob: new Blob(['d']), bytes: 1, steps: 1 });
  assert.deepEqual([(await restoreA).project.name, (await restoreB).project.name], ['a', 'b'], 'both restores finish');
  assert.equal((await imported).steps, 1);
  assert.equal((await draft).steps, 1);
  // Two saves queue in the save worker.
  const one = offload.parse('one', { urgent: true });
  const two = offload.parse('two', { urgent: true });
  assert.equal(workers.length, 2);
  workers[1].answer({ project: { name: 'one' }, bytes: 1 });
  workers[1].answer({ project: { name: 'two' }, bytes: 1 });
  assert.deepEqual([(await one).project.name, (await two).project.name], ['one', 'two']);
});

test('a stopped job rejects at once; its worker is replaced and the jobs behind it are sent again and finish', async () => {
  const workers = [];
  const log = [];
  const offload = createProjectOffload({ makeWorker: () => { const worker = fakeWorker(log); workers.push(worker); return worker; } });
  const controller = new AbortController();
  const draft = offload.prepare({ features: [box('f1')], metadata: {}, timelinePosition: 1 }, 'Draft', { urgent: false, signal: controller.signal });
  const open = offload.parse('opened');
  controller.abort();
  await assert.rejects(draft, (error) => error.name === 'AbortError');
  assert.equal(workers[0].terminated, true, 'the worker busy with it is let go');
  assert.equal(workers.length, 2);
  assert.deepEqual(workers[1].pending.map((message) => message.op), ['parse'], 'the open is sent again');
  workers[1].answer({ project: { name: 'opened' }, bytes: 6 });
  assert.equal((await open).project.name, 'opened');
  // A job whose signal fired before it started is refused at once, and a save's Cancel works while it is being prepared.
  await assert.rejects(offload.parse('x', { signal: AbortSignal.abort() }), (error) => error.name === 'AbortError');
  const saving = new AbortController();
  const save = offload.prepare({ features: [box('f1')], metadata: {}, timelinePosition: 1 }, 'Save', { urgent: true, signal: saving.signal });
  saving.abort();
  await assert.rejects(save, (error) => error.name === 'AbortError' && error.kind === 'aborted');
});

test('a worker that never answers: the job is done on the page after its timeout, and the worker is replaced', async () => {
  const workers = [];
  const log = [];
  const offload = createProjectOffload({ makeWorker: () => { const worker = fakeWorker(log); workers.push(worker); return worker; }, timeoutFor: () => 30 });
  const started = Date.now();
  const written = await offload.prepare({ features: [box('f1'), box('f2')], metadata: {}, timelinePosition: 2 }, 'Silent', { urgent: true });
  assert.ok(Date.now() - started >= 25, 'after the timeout');
  assert.equal(written.steps, 2, 'prepared on the page instead');
  assert.match(written.sha256, /^[0-9a-f]{64}$/);
  assert.equal(parseProject(await unzip(written.blob)).name, 'Silent');
  assert.equal(workers[0].terminated, true, 'the silent worker is let go');
  // The next job gets a fresh worker.
  const next = offload.parse(text, { urgent: true });
  assert.equal(workers.length, 2);
  workers[1].answer({ project: { name: 'fresh' }, bytes: 1 });
  assert.equal((await next).project.name, 'fresh');
  // The timeout grows with the size: the default allows two minutes and 4 s per MB.
  let seen = null;
  const sized = createProjectOffload({ makeWorker: () => fakeWorker([]), timeoutFor: (bytes) => { seen = bytes; return 60000; } });
  sized.parse(new Blob(['x'.repeat(2048)])).catch(() => {});
  assert.equal(seen, 2048);
  sized.dispose();
});

test('a message that cannot be read (messageerror) hands the jobs back to the page', async () => {
  let worker;
  const offload = createProjectOffload({ makeWorker: () => (worker = fakeWorker([])) });
  const parsed = offload.parse(text);
  worker.dispatchEvent(Object.assign(new Event('messageerror'), { preventDefault() {} }));
  assert.equal((await parsed).project.name, 'Bracket');
});

test('the sha256 of a prepared body is that of its uncompressed text, as the store records it', async () => {
  const { createHash } = await import('node:crypto');
  const offload = createProjectOffload({ makeWorker: () => { throw new Error('no workers here'); } });
  const written = await offload.prepare({ features: [box('f1')], metadata: {}, timelinePosition: 1 }, 'Hash');
  assert.equal(written.sha256, createHash('sha256').update(await unzip(written.blob)).digest('hex'));
});

test('a worker that cannot load hands its jobs back to the page', async () => {
  const log = [];
  let worker;
  const offload = createProjectOffload({ makeWorker: () => (worker = fakeWorker(log)) });
  const parsed = offload.parse(text);
  worker.fail();
  assert.equal((await parsed).project.name, 'Bracket', 'parsed inline after the worker failed');
  assert.equal((await offload.parse(text)).project.features.length, 2, 'and inline from then on');
});
