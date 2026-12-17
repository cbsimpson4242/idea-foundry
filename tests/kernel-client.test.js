import assert from 'node:assert/strict';
import { afterEach, beforeEach, test } from 'node:test';
import { createKernelClient } from '../src/kernel-client.js';
import { setFontSource } from '../src/sketch-text-font-provider.js';

// A scripted stand-in for the module worker: the test plays the worker's side of the protocol.
class FakeWorker {
  static all = [];
  constructor(url, options) {
    this.url = String(url);
    this.options = options;
    this.sent = [];
    this.terminated = false;
    FakeWorker.all.push(this);
  }
  postMessage(message) { this.sent.push(message); }
  terminate() { this.terminated = true; }
  reply(data) { this.onmessage?.({ data }); }
}

let realWorker;
beforeEach(() => { realWorker = globalThis.Worker; FakeWorker.all = []; globalThis.Worker = FakeWorker; });
afterEach(() => { globalThis.Worker = realWorker; });

function ready() {
  const states = [];
  const client = createKernelClient((state, error) => states.push([state, error]));
  const [worker] = FakeWorker.all;
  worker.reply({ type: 'ready' });
  return { client, worker, states };
}
const settle = (promise) => promise.then((value) => ({ value }), (error) => ({ error }));

test('inspect and evaluate share the worker but never each other\'s replies, whatever order they arrive in', async () => {
  const { client, worker } = ready();
  const mesh = client.evaluate([{ id: 'a' }], { preview: true });
  const measured = client.inspect([{ id: 'a' }], { op: 'measure', entities: [] });
  const [evaluateMessage, inspectMessage] = worker.sent;
  assert.deepEqual(Object.keys(evaluateMessage).sort(), ['features', 'id', 'options']);
  assert.deepEqual(inspectMessage, { id: inspectMessage.id, kind: 'inspect', features: [{ id: 'a' }], request: { op: 'measure', entities: [] } });
  assert.notEqual(evaluateMessage.id, inspectMessage.id);
  worker.reply({ id: inspectMessage.id, inspect: { details: [1] } });
  worker.reply({ id: evaluateMessage.id, mesh: { volume: 3 } });
  assert.deepEqual(await measured, { details: [1] });
  assert.deepEqual(await mesh, { volume: 3 });
});

test('an inspect refusal rejects only that request and carries the stale flag', async () => {
  const { client, worker } = ready();
  const evaluating = client.evaluate([]);
  const first = settle(client.inspect([], { op: 'measure' }));
  const second = settle(client.inspect([], { op: 'topology' }));
  const [evaluate, one, two] = worker.sent;
  worker.reply({ id: one.id, error: 'OCCT measure failed: The selected face no longer exists.', stale: true });
  worker.reply({ id: two.id, inspect: { edges: [] } });
  worker.reply({ id: evaluate.id, mesh: null });
  const refused = (await first).error;
  assert.equal(refused.stale, true);
  assert.match(refused.message, /no longer exists/);
  assert.deepEqual((await second).value, { edges: [] });
  assert.equal(await evaluating, null);
  const generic = settle(client.inspect([], { op: 'measure' }));
  worker.reply({ id: worker.sent.at(-1).id, error: 'OCCT measure failed: boom' });
  assert.equal((await generic).error.stale, undefined);
});

test('inspect before the worker is ready is refused without sending anything', async () => {
  const states = [];
  const client = createKernelClient((state) => states.push(state));
  const [worker] = FakeWorker.all;
  const refused = await settle(client.inspect([], { op: 'topology' }));
  assert.match(refused.error.message, /not ready/);
  assert.deepEqual(worker.sent, []);
  worker.reply({ type: 'ready' });
  assert.deepEqual(states, ['loading', 'ready']);
});

test('Cancel rejects in-flight inspects together with the evaluate but keeps the worker; their late replies are dropped and the same worker serves fresh requests', async () => {
  const { client, worker } = ready();
  const evaluating = settle(client.evaluate([{ id: 'slow' }]));
  const measuring = settle(client.inspect([{ id: 'slow' }], { op: 'measure' }));
  const [slow, measure] = worker.sent;
  client.cancel();
  assert.equal(worker.terminated, false, 'cancelling keeps the worker and its checkpoints');
  assert.equal(FakeWorker.all.length, 1);
  const cancelled = (await evaluating).error;
  assert.match(cancelled.message, /cancelled/);
  assert.equal(cancelled.cancelled, true);
  assert.equal(cancelled.featureId, undefined);
  assert.match((await measuring).error.message, /cancelled/);

  // The worker still delivers the abandoned answers: nothing it says reaches a caller or a newer request.
  const topology = client.inspect([], { op: 'topology' });
  const message = worker.sent.at(-1);
  assert.notEqual(message.id, measure.id);
  worker.reply({ id: measure.id, inspect: { details: ['stale'] } });
  worker.reply({ id: slow.id, mesh: { volume: 999 } });
  worker.reply({ id: message.id, inspect: { edges: ['new'] } });
  assert.deepEqual(await topology, { edges: ['new'] });
  client.dispose();
});

test('a reply for an unknown or already answered request is ignored', async () => {
  const { client, worker } = ready();
  const measured = client.inspect([], { op: 'topology' });
  const [{ id }] = worker.sent;
  worker.reply({ id: id + 100, inspect: { wrong: true } });
  worker.reply({ id, inspect: { right: true } });
  worker.reply({ id, inspect: { duplicate: true } });
  assert.deepEqual(await measured, { right: true });
});

test('cancelling a read-only analysis leaves the modeling worker and its live evaluation untouched', async () => {
  const {client,worker,states}=ready();
  const modeling=client.evaluate([{id:'live'}]);
  const analysis=settle(client.analyze([{id:'live'}],{op:'centerOfMass'}));
  assert.equal(FakeWorker.all.length,2);
  const other=FakeWorker.all[1];
  other.reply({type:'ready'});
  // The modeling worker is asked for its exact bodies first; it has none here, so the analysis worker rebuilds.
  await new Promise(resolve=>setTimeout(resolve,0));
  const handover=worker.sent.find(message=>message.kind==='exact-bodies');
  assert.ok(handover,'the modeling engine is asked to hand its bodies over');
  worker.reply({id:handover.id,inspect:null});
  await new Promise(resolve=>setTimeout(resolve,0));
  assert.equal(other.sent[0].kind,'analysis');
  assert.equal(other.sent[0].bodies,undefined);
  client.cancelAnalysis();
  assert.equal(other.terminated,true);
  assert.equal(worker.terminated,false);
  assert.match((await analysis).error.message,/cancelled/);
  worker.reply({id:worker.sent[0].id,mesh:{volume:8}});
  assert.deepEqual(await modeling,{volume:8});
  assert.deepEqual(states.map(item=>item[0]),['loading','ready']);
  client.dispose();
});

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
function quick(graceMs = 30) {
  const states = [];
  const client = createKernelClient((state, error, detail) => states.push([state, error, detail]), { graceMs });
  FakeWorker.all.at(-1).reply({ type: 'ready', execution: 'parallel-cpu' });
  return { client, states, worker: FakeWorker.all.at(-1) };
}

test('within the grace period a request made after Cancel waits behind the abandoned one on the same worker, and is served', async () => {
  const { client, worker, states } = quick();
  const abandoned = settle(client.evaluate([{ id: 'slow' }]));
  client.cancel();
  assert.match((await abandoned).error.message, /cancelled/);
  const next = client.evaluate([{ id: 'next' }]);
  client.endSession('e1');
  assert.deepEqual(worker.sent.map((message) => message.kind ?? message.features[0].id), ['slow', 'next', 'end-session'], 'sent in order to the same worker');
  worker.reply({ id: worker.sent[0].id, mesh: { volume: 1 } });
  worker.reply({ id: worker.sent[1].id, mesh: { volume: 2 } });
  assert.deepEqual(await next, { volume: 2 });
  await wait(60);
  assert.equal(worker.terminated, false, 'the abandoned evaluation finished in time: the worker stays');
  assert.equal(FakeWorker.all.length, 1);
  assert.deepEqual(states.map(([state]) => state), ['loading', 'ready']);
  client.dispose();
});

test('a later reply proves an abandoned request finished (the worker answers in order), even if its own reply never arrives', async () => {
  const { client, worker } = quick();
  void settle(client.evaluate([{ id: 'slow' }]));
  client.cancel();
  const next = client.evaluate([{ id: 'next' }]);
  worker.reply({ id: worker.sent[1].id, mesh: { volume: 2 } });
  assert.deepEqual(await next, { volume: 2 });
  await wait(60);
  assert.equal(worker.terminated, false);
  client.dispose();
});

test('an abandoned request still running after the grace period gets the worker replaced; the request waiting behind it moves to the new worker', async () => {
  const { client, worker, states } = quick();
  void settle(client.evaluate([{ id: 'stuck' }]));
  client.cancel();
  await wait(10);
  assert.equal(worker.terminated, false, 'not within the grace period');
  const waiting = client.evaluate([{ id: 'next' }]);
  await wait(50);
  assert.equal(worker.terminated, true, 'replaced once the grace period is over');
  assert.equal(FakeWorker.all.length, 2);
  const fresh = FakeWorker.all[1];
  assert.deepEqual(fresh.sent, [], 'nothing is sent before the new worker is ready');
  const later = client.inspect([], { op: 'topology' });
  fresh.reply({ type: 'ready', execution: 'parallel-cpu' });
  assert.deepEqual(fresh.sent.map((message) => message.kind ?? message.features[0].id), ['next', 'inspect'], 'the waiting requests follow, in order');
  worker.reply({ id: worker.sent[1].id, mesh: { volume: 'old' } });
  fresh.reply({ id: fresh.sent[0].id, mesh: { volume: 3 } });
  fresh.reply({ id: fresh.sent[1].id, inspect: { edges: [] } });
  assert.deepEqual(await waiting, { volume: 3 });
  assert.deepEqual(await later, { edges: [] });
  assert.deepEqual(states.map(([state]) => state), ['loading', 'ready', 'ready'], 'a deliberate replacement never shows the engine as loading');
  client.dispose();
});

test('an abandoned request that outlives the grace period keeps the worker while nothing is waiting for it', async () => {
  const { client, worker, states } = quick();
  void settle(client.evaluate([{ id: 'slow' }]));
  client.cancel();
  await wait(60);
  assert.equal(worker.terminated, false, 'nobody is waiting: the worker is left to finish and keep its checkpoints');
  worker.reply({ id: worker.sent[0].id, mesh: { volume: 'late' } });
  const next = client.evaluate([{ id: 'next' }]);
  assert.equal(worker.terminated, false, 'the abandoned request has finished: the same worker serves the next one');
  worker.reply({ id: worker.sent[1].id, mesh: { volume: 2 } });
  assert.deepEqual(await next, { volume: 2 });
  assert.equal(FakeWorker.all.length, 1);
  assert.deepEqual(states.map(([state]) => state), ['loading', 'ready']);
  client.dispose();
});

test('a request made after the grace period, while the abandoned one is still running, gets a new worker at once', async () => {
  const { client, worker } = quick();
  void settle(client.evaluate([{ id: 'stuck' }]));
  client.cancel();
  await wait(60);
  assert.equal(worker.terminated, false);
  const next = client.evaluate([{ id: 'next' }]);
  assert.equal(worker.terminated, true, 'the request does not wait behind work abandoned long ago');
  assert.equal(FakeWorker.all.length, 2);
  const fresh = FakeWorker.all[1];
  fresh.reply({ type: 'ready', execution: 'parallel-cpu' });
  assert.deepEqual(fresh.sent.map((message) => message.features[0].id), ['next']);
  fresh.reply({ id: fresh.sent[0].id, mesh: { volume: 4 } });
  assert.deepEqual(await next, { volume: 4 });
  client.dispose();
});

test('stop replaces the worker at once; a request made while the new one starts waits for it', async () => {
  const { client, worker } = quick();
  const running = settle(client.evaluate([{ id: 'long undo' }]));
  client.stop();
  assert.equal(worker.terminated, true);
  assert.equal((await running).error.cancelled, true);
  const next = client.evaluate([{ id: 'next' }]);
  const fresh = FakeWorker.all[1];
  fresh.reply({ type: 'ready', execution: 'parallel-cpu' });
  fresh.reply({ id: fresh.sent[0].id, mesh: { volume: 5 } });
  assert.deepEqual(await next, { volume: 5 });
  client.dispose();
});

test('a crash after start-up rejects what was waiting with a clear message, names no step, and restarts the worker once by itself', async () => {
  const { client, worker, states } = quick();
  const evaluating = settle(client.evaluate([{ id: 'a' }]));
  worker.onerror({ message: 'boom' });
  const crash = (await evaluating).error;
  assert.match(crash.message, /stopped unexpectedly/);
  assert.match(crash.message, /model on screen is unchanged/);
  assert.equal(crash.featureId, undefined, 'no step is blamed');
  assert.equal(crash.crashed, true);
  assert.equal(worker.terminated, true);
  assert.deepEqual(states.at(-1).slice(0, 2), ['loading', '']);
  const fresh = FakeWorker.all[1];
  fresh.reply({ type: 'ready', execution: 'parallel-cpu' });
  assert.deepEqual(states.at(-1), ['ready', '', { execution: 'parallel-cpu', single: '', restarted: 'crash' }]);
  const next = client.evaluate([{ id: 'b' }]);
  fresh.reply({ id: fresh.sent[0].id, mesh: { volume: 7 } });
  assert.deepEqual(await next, { volume: 7 });
  client.dispose();
});

test('fatal during an evaluation (an unusable instance) is not attributed to the step being built', async () => {
  const { client, worker } = quick();
  const evaluating = settle(client.evaluate([{ id: 'f1' }, { id: 'f2' }]));
  worker.reply({ type: 'fatal', error: 'The geometry engine failed: memory access out of bounds' });
  const failure = (await evaluating).error;
  assert.equal(failure.featureId, undefined);
  assert.equal(failure.crashed, true);
  assert.equal(FakeWorker.all.length, 2, 'the worker is restarted');
  client.dispose();
});

test('a second failure ends in the error state with Restart, and restart() brings the engine back', async () => {
  const { client, states } = quick();
  FakeWorker.all[0].onerror({ message: 'first' });
  FakeWorker.all[1].reply({ type: 'fatal', error: 'OCCT initialization failed: second' });
  await wait(10);
  const [state, error, detail] = states.at(-1);
  assert.equal(state, 'error');
  assert.match(error, /could not be restarted/);
  assert.match(error, /Restart geometry engine/);
  assert.equal(detail.restartable, true);
  assert.match((await settle(client.evaluate([]))).error.message, /not ready/, 'no request is accepted in the error state');
  client.restart();
  assert.equal(FakeWorker.all.length, 3);
  FakeWorker.all[2].reply({ type: 'ready', execution: 'parallel-cpu' });
  assert.deepEqual(states.at(-1), ['ready', '', { execution: 'parallel-cpu', single: '', restarted: 'manual' }]);
  client.dispose();
});

test('a restarted worker that crashes again before it answers anything ends in the error state instead of a restart loop', async () => {
  const { client, states } = quick();
  FakeWorker.all[0].onerror({ message: 'first' });
  FakeWorker.all[1].reply({ type: 'ready', execution: 'parallel-cpu' });
  FakeWorker.all[1].onerror({ message: 'again' });
  assert.equal(FakeWorker.all.length, 2, 'no second automatic restart');
  assert.equal(states.at(-1)[0], 'error');
  assert.match(states.at(-1)[1], /stopped unexpectedly again/);
  // Once a restarted engine has answered, a later crash is restarted again.
  client.restart();
  FakeWorker.all[2].reply({ type: 'ready', execution: 'parallel-cpu' });
  const answered = client.evaluate([]);
  FakeWorker.all[2].reply({ id: FakeWorker.all[2].sent[0].id, mesh: null });
  await answered;
  FakeWorker.all[2].onerror({ message: 'much later' });
  assert.equal(FakeWorker.all.length, 4);
  client.dispose();
});

test('a worker script that is gone after a release replaced the app says so', async () => {
  const realFetch = globalThis.fetch;
  globalThis.fetch = async () => ({ status: 404 });
  try {
    const { states } = quick();
    FakeWorker.all[0].onerror({ message: 'boom' });
    FakeWorker.all[1].onerror({});
    await wait(10);
    assert.deepEqual(states.at(-1), ['error', 'The app was updated. Save your work, then press Ctrl+R to reload.', { restartable: false, updated: true }]);
  } finally { globalThis.fetch = realFetch; }
});

test('start-up fails only when it stalls: download progress keeps it alive', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const states = [];
  const client = createKernelClient((state, error, detail) => states.push([state, error, detail]));
  const [worker] = FakeWorker.all;
  for (let i = 1; i <= 5; i++) {
    t.mock.timers.tick(25000);
    worker.reply({ type: 'progress', loaded: i * 4e6, total: 22.5e6 });
  }
  assert.deepEqual(states.at(-1), ['loading', '', { progress: { loaded: 20e6, total: 22.5e6 }, restarting: false }]);
  worker.reply({ type: 'compiled' });
  t.mock.timers.tick(15000);
  worker.reply({ type: 'ready', execution: 'single-cpu' });
  assert.deepEqual(states.at(-1), ['ready', '', { execution: 'single-cpu', single: 'isolation', restarted: '' }], 'a page without cross-origin isolation runs single-threaded, and says why');
  assert.equal(worker.terminated, false);
  const stalled = createKernelClient((state, error, detail) => states.push([state, error, detail]));
  FakeWorker.all[1].reply({ type: 'progress', loaded: 1, total: 10 });
  t.mock.timers.tick(31000);
  assert.equal(FakeWorker.all[1].terminated, true, 'no progress for 30 s ends the start-up');
  t.mock.timers.reset();
  await Promise.resolve();
  client.dispose();
  stalled.dispose();
});

test('a hidden document\'s engine gets a read-only geometry cache before any request; a tab\'s engine keeps the default (or the test settings)', () => {
  const hidden = createKernelClient(() => {}, { cacheWrites: false });
  const [worker] = FakeWorker.all;
  worker.reply({ type: 'ready' });
  void hidden.evaluate([{ id: 'a' }]).catch(() => {});
  assert.deepEqual(worker.sent[0], { kind: 'cache-config', config: { readOnly: true } }, 'the setting comes first');
  assert.equal(worker.sent[1].features[0].id, 'a');
  const tab = createKernelClient(() => {});
  const second = FakeWorker.all[1];
  second.reply({ type: 'ready' });
  assert.deepEqual(second.sent, [], 'a tab\'s engine is told nothing');
  globalThis.__geometryCacheOptions = { worthMs: 0 };
  try {
    const both = createKernelClient(() => {}, { cacheWrites: false });
    const third = FakeWorker.all[2];
    third.reply({ type: 'ready' });
    assert.deepEqual(third.sent[0], { kind: 'cache-config', config: { worthMs: 0, readOnly: true } });
    both.dispose();
  } finally { delete globalThis.__geometryCacheOptions; }
  hidden.dispose(); tab.dispose();
});

test('a Speed Up Pattern check is cancelled by its own signal only: cancel() leaves it running, and an edit waiting behind it goes first once it is abandoned', async () => {
  const { client, worker } = quick();
  const controller = new AbortController();
  const check = settle(client.patternSpeedup([{ id: 'base' }], [{ id: 'cand' }], { patterns: ['p'] }, { signal: controller.signal }));
  const preview = settle(client.evaluate([{ id: 'preview' }], { preview: true }));
  client.cancel();
  assert.equal((await preview).error.cancelled, true, 'the editor\'s cancel abandons its own preview');
  const edit = client.evaluate([{ id: 'edit' }]);
  await wait(60);
  assert.equal(worker.terminated, false, 'the worker is busy with the check, which is still wanted: no replacement');
  controller.abort();
  const cancelled = (await check).error;
  assert.equal(cancelled.cancelled, true);
  assert.equal(cancelled.replaced, undefined);
  await wait(10);
  assert.equal(worker.terminated, false, 'within the grace period the check may still finish');
  await wait(60);
  assert.equal(worker.terminated, true, 'the abandoned check outlived the grace period while an edit waited: the worker is replaced');
  const fresh = FakeWorker.all[1];
  fresh.reply({ type: 'ready', execution: 'parallel-cpu' });
  assert.deepEqual(fresh.sent.map((message) => message.kind ?? message.features[0].id), ['edit'], 'only the edit moves to the new worker; the check is not started again');
  fresh.reply({ id: fresh.sent[0].id, mesh: { volume: 6 } });
  assert.deepEqual(await edit, { volume: 6 });
  client.dispose();
});

test('a check that finishes within the grace period after its Cancel keeps the worker, and its late answer is dropped', async () => {
  const { client, worker } = quick();
  const controller = new AbortController();
  const check = settle(client.patternSpeedup([], [], {}, { signal: controller.signal }));
  const edit = client.evaluate([{ id: 'edit' }]);
  controller.abort();
  assert.equal((await check).error.cancelled, true);
  worker.reply({ id: worker.sent[0].id, inspect: { ok: true } });
  worker.reply({ id: worker.sent[1].id, mesh: { volume: 7 } });
  assert.deepEqual(await edit, { volume: 7 });
  await wait(60);
  assert.equal(worker.terminated, false);
  const refused = await settle(client.patternSpeedup([], [], {}, { signal: controller.signal }));
  assert.equal(refused.error.cancelled, true, 'an already aborted signal sends nothing');
  assert.equal(worker.sent.length, 2);
  client.dispose();
});

test('a worker replaced while it runs a check rejects the check as replaced instead of starting it over on the new worker', async () => {
  const { client, worker } = quick();
  const before = client.engine;
  void settle(client.evaluate([{ id: 'stuck' }]));
  client.cancel();
  const check = settle(client.patternSpeedup([], [], {}, { signal: new AbortController().signal }));
  const edit = client.evaluate([{ id: 'edit' }]);
  await wait(60);
  assert.equal(worker.terminated, true, 'the abandoned evaluation ahead of both outlived the grace period');
  const replaced = (await check).error;
  assert.equal(replaced.replaced, true);
  assert.notEqual(client.engine, before, 'the engine identity changed');
  const fresh = FakeWorker.all[1];
  fresh.reply({ type: 'ready', execution: 'parallel-cpu' });
  assert.deepEqual(fresh.sent.map((message) => message.kind ?? message.features[0].id), ['edit']);
  fresh.reply({ id: fresh.sent[0].id, mesh: { volume: 8 } });
  assert.deepEqual(await edit, { volume: 8 });
  // A check sent while a replacement starts has not run anywhere yet: it waits for the new worker like any request.
  client.stop();
  const queued = client.patternSpeedup([], [], {}, { signal: new AbortController().signal });
  const third = FakeWorker.all[2];
  third.reply({ type: 'ready', execution: 'parallel-cpu' });
  third.reply({ id: third.sent[0].id, inspect: { ok: true } });
  assert.deepEqual(await queued, { ok: true });
  client.dispose();
});

test('a worker waiting for a font the page is still fetching is not hung: the grace period starts again until the page answers', async () => {
  // The page's font loader, held: the fetch has not finished yet.
  let answer = null;
  const asked = [];
  setFontSource((target, files) => { asked.push(files); return new Promise((resolve) => { answer = () => { for (const file of files) target.postMessage({ kind: 'font', file, error: 'stand-in' }); resolve(); }; }); });
  try {
    const { client, worker } = quick();
    void settle(client.evaluate([{ id: 'text' }]));
    worker.reply({ type: 'font-request', files: ['Cantarell-Regular.ttf'] });
    assert.deepEqual(asked, [['Cantarell-Regular.ttf']]);
    client.cancel();
    const waiting = client.evaluate([{ id: 'next' }]);
    await wait(120);
    assert.equal(worker.terminated, false, 'four grace periods: still the same worker, which waits for its font');
    assert.equal(FakeWorker.all.length, 1);
    // The page answers (here with a failure): the worker is no longer waiting for the page, and the usual rule applies again.
    answer();
    await wait(0);
    assert.deepEqual(worker.sent.at(-1), { kind: 'font', file: 'Cantarell-Regular.ttf', error: 'stand-in' });
    await wait(80);
    assert.equal(worker.terminated, true, 'still busy with the abandoned request a grace period after the font came: replaced');
    const fresh = FakeWorker.all[1];
    fresh.reply({ type: 'ready', execution: 'parallel-cpu' });
    fresh.reply({ id: fresh.sent[0].id, mesh: { volume: 1 } });
    assert.deepEqual(await waiting, { volume: 1 });
    client.dispose();
  } finally { setFontSource(null); }
});

test('a fetched entry whose engine the user stopped, the page closed, or the page saw crash, while reading it is named to every later engine; nothing else is', async () => {
  const project = 'kcreadkcreadkcread01';
  const client = createKernelClient(() => {}, { share: () => ({ project, machine: 'Test PC', save: 1, command: false }) });
  const configs = (worker) => worker.sent.filter((message) => message.kind === 'geometry-share').map((message) => message.config);
  const [a, b, c] = ['a', 'b', 'c'].map((letter) => letter.repeat(64));
  FakeWorker.all[0].reply({ type: 'ready', execution: 'parallel-cpu' });
  assert.deepEqual(configs(FakeWorker.all[0]).at(-1), { project, machine: 'Test PC', save: 1, command: false });
  // A read that finished is nothing to report.
  FakeWorker.all[0].reply({ type: 'cache', note: { shared: { reading: { sha256: c, project } } } });
  FakeWorker.all[0].reply({ type: 'cache', note: { shared: { read: { sha256: c } } } });
  FakeWorker.all[0].reply({ type: 'cache', note: { shared: { reading: { sha256: a, project } } } });
  client.stop();
  FakeWorker.all[1].reply({ type: 'ready', execution: 'parallel-cpu' });
  assert.deepEqual(configs(FakeWorker.all[1]).at(-1), { project, machine: 'Test PC', save: 1, command: false, fetch: false, stopped: [a] }, 'stopped on purpose, and not fetched again in this page');
  FakeWorker.all[1].reply({ type: 'cache', note: { shared: { reading: { sha256: b, project } } } });
  FakeWorker.all[1].onerror({ message: 'out of memory' });
  FakeWorker.all[2].reply({ type: 'ready', execution: 'parallel-cpu' });
  assert.deepEqual(configs(FakeWorker.all[2]).at(-1), { project, machine: 'Test PC', save: 1, command: false, fetch: false, stopped: [a], crashed: [b] });
  // Rebuild from scratch closes the engine on the page's own account: not a stop by the user (a stop counts towards skipping the
  // entry, geometry-share.js).
  const d = 'd'.repeat(64);
  FakeWorker.all[2].reply({ type: 'cache', note: { shared: { reading: { sha256: d, project } } } });
  client.rebuild();
  FakeWorker.all[3].reply({ type: 'ready', execution: 'parallel-cpu' });
  assert.deepEqual(configs(FakeWorker.all[3]).at(-1), { project, machine: 'Test PC', save: 1, command: false, fetch: false, stopped: [a], closed: [d], crashed: [b] });
  client.dispose();
});

test('only the user\'s Stop counts against a fetched entry it interrupts: the page\'s own replacement after a cancel is a close, and a read that finished is nothing', async () => {
  const project = 'kcgracekcgracekcgr01';
  const client = createKernelClient(() => {}, { graceMs: 30, share: () => ({ project, machine: 'Test PC', save: 1, command: false }) });
  const told = () => configs(FakeWorker.all.at(-1)).at(-1);
  const configs = (worker) => worker.sent.filter((message) => message.kind === 'geometry-share').map((message) => message.config);
  const has = (list, sha) => (list ?? []).includes(sha);
  const [during, after, overdue, stopped] = ['1', '2', '3', '4'].map((digit) => digit.repeat(64));
  FakeWorker.all[0].reply({ type: 'ready', execution: 'parallel-cpu' });
  // A cancel the engine does not answer within the grace period, while it reads fetched shapes: replaced by the page, not stopped.
  void settle(client.evaluate([{ id: 'stuck' }]));
  FakeWorker.all[0].reply({ type: 'cache', note: { shared: { reading: { sha256: during, project } } } });
  client.cancel();
  void settle(client.evaluate([{ id: 'next' }]));
  await wait(60);
  assert.equal(FakeWorker.all.length, 2, 'replaced after the grace period');
  FakeWorker.all[1].reply({ type: 'ready', execution: 'parallel-cpu' });
  assert.ok(has(told().closed, during) && !has(told().stopped, during), `the grace replacement is the page's own: ${JSON.stringify(told())}`);
  // The read finished; the engine then replays the remaining steps or waits for fonts, and the user stops it: nothing to report.
  FakeWorker.all[1].reply({ type: 'cache', note: { shared: { reading: { sha256: after, project } } } });
  FakeWorker.all[1].reply({ type: 'cache', note: { shared: { read: { sha256: after } } } });
  client.stop();
  FakeWorker.all[2].reply({ type: 'ready', execution: 'parallel-cpu' });
  assert.ok(![told().stopped, told().closed, told().crashed].some((list) => has(list, after)), 'a read that finished is not held against the entry');
  // An abandoned request that outlives the grace period with nothing waiting; the next request replaces the engine: not a stop.
  void settle(client.evaluate([{ id: 'stuck again' }]));
  FakeWorker.all[2].reply({ type: 'cache', note: { shared: { reading: { sha256: overdue, project } } } });
  client.cancel();
  await wait(60);
  assert.equal(FakeWorker.all.length, 3, 'kept while nothing waits');
  void settle(client.evaluate([{ id: 'newer' }]));
  assert.equal(FakeWorker.all.length, 4, 'replaced for the newer request');
  FakeWorker.all[3].reply({ type: 'ready', execution: 'parallel-cpu' });
  assert.ok(has(told().closed, overdue) && !has(told().stopped, overdue));
  // Stop while the shapes themselves are being read: a stop.
  FakeWorker.all[3].reply({ type: 'cache', note: { shared: { reading: { sha256: stopped, project } } } });
  client.stop();
  FakeWorker.all[4].reply({ type: 'ready', execution: 'parallel-cpu' });
  assert.ok(has(told().stopped, stopped) && !has(told().closed, stopped));
  client.dispose();
});

test('preview buffers stay on the client on an exact Apply and an ordinary full reply takes precedence', async () => {
  const { client, worker } = ready();
  const preview = client.evaluate([], { preview: true });
  const ask = worker.sent.at(-1);
  const vertices = new Float32Array([5, 0, 0]);
  worker.reply({ id: ask.id, mesh: { vertices, timing: { stale: true }, patternBooleans: {} } });
  const shown = await preview;
  const accepted = client.evaluate([], { accepted: true }, { shown });
  const apply = worker.sent.at(-1);
  assert.ok(ask.options.displayId);
  assert.equal(apply.options.reuseDisplay, ask.options.displayId);
  assert.equal('shown' in apply, false);
  worker.reply({ id: apply.id, mesh: { reusedDisplay: ask.options.displayId, timing: { totalMs: 1 } } });
  const result = await accepted;
  assert.equal(result.vertices, vertices);
  assert.deepEqual(result.timing, { totalMs: 1 });
  assert.equal(result.patternBooleans, undefined);
  assert.ok(shown.patternBooleans);
  const fallback = client.evaluate([], { accepted: true }, { shown });
  worker.reply({ id: worker.sent.at(-1).id, mesh: { volume: 6 } });
  assert.deepEqual(await fallback, { volume: 6 });
});
