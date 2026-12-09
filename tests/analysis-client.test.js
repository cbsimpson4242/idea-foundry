import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createAnalysisClient, ENGINE_STALLED } from '../src/analysis-client.js';

function setup() {
  const workers = [];
  const client = createAnalysisClient({ createWorker: () => {
    const worker = { sent: [], stops: 0, postMessage(data) { this.sent.push(data); }, terminate() { this.stops++; }, emit(data) { this.onmessage({data}); } };
    workers.push(worker); return worker;
  } });
  return {client,workers};
}
test('the analysis worker is lazy and requests snapshot their inputs before ready',async()=>{
  const {client,workers}=setup();assert.equal(workers.length,0);
  const features=[{id:'a',width:10}], query={op:'centerOfMass',bodies:['a']};
  const pending=client.analyze(features,query);features[0].width=20;query.bodies.push('b');
  assert.equal(workers.length,1);assert.equal(workers[0].sent.length,0);
  workers[0].emit({type:'ready'});const request=workers[0].sent[0];
  assert.equal(request.kind,'analysis');assert.equal(request.features[0].width,10);assert.deepEqual(request.request.bodies,['a']);
  workers[0].emit({id:request.id,analysis:{center:[5,5,5]}});
  assert.deepEqual(await pending,{center:[5,5,5]});client.dispose();
});
test('only the latest request waits for an initializing worker',async()=>{
  const {client,workers}=setup();
  const first=client.analyze([],{op:'first'});const rejected=assert.rejects(first,/superseded/);
  const second=client.analyze([],{op:'second'});await rejected;
  workers[0].emit({type:'ready'});assert.equal(workers[0].sent.length,1);const request=workers[0].sent[0];
  assert.equal(request.request.op,'second');workers[0].emit({id:request.id,analysis:2});assert.equal(await second,2);client.dispose();
});
test('a running calculation finishes privately before the latest queued request starts',async()=>{
  const {client,workers}=setup();
  const first=client.analyze([],{op:'first'});const rejected=assert.rejects(first,/superseded/);
  workers[0].emit({type:'ready'});const old=workers[0].sent[0];
  const second=client.analyze([],{op:'second'});await rejected;
  assert.equal(workers[0].sent.length,1);
  workers[0].emit({id:old.id,analysis:'obsolete'});assert.equal(workers[0].sent.length,2);
  const next=workers[0].sent[1];workers[0].emit({id:next.id,analysis:'current'});assert.equal(await second,'current');client.dispose();
});
test('Cancel terminates only the analysis worker and fences messages from the previous generation',async()=>{
  const {client,workers}=setup();
  const first=client.analyze([],{op:'first'});const rejected=assert.rejects(first,/cancelled/);
  workers[0].emit({type:'ready'});const old=workers[0].sent[0];
  client.cancel();await rejected;assert.equal(workers[0].stops,1);
  const next=client.analyze([],{op:'next'});assert.equal(workers.length,2);
  workers[0].emit({id:old.id,analysis:'old'});assert.equal(workers[1].sent.length,0);
  workers[1].emit({type:'ready'});workers[1].emit({id:workers[1].sent[0].id,analysis:'new'});assert.equal(await next,'new');client.dispose();
});
test('progress belongs only to the live request',async()=>{
 const {client,workers}=setup();const progress=[];
 const pending=client.analyze([],{op:'work'},{onProgress:value=>progress.push(value)});
 workers[0].emit({type:'ready'});const id=workers[0].sent[0].id;
 workers[0].emit({id:id+1,progress:{current:7}});workers[0].emit({id,progress:{current:1}});
 assert.deepEqual(progress,[{phase:'engine'},{current:1}]);workers[0].emit({id,analysis:true});await pending;client.dispose();
});
test('kernel errors retain stale-reference information',async()=>{
 const {client,workers}=setup();const pending=client.analyze([],{op:'work'});
 const rejected=assert.rejects(pending,error=>error.message==='missing'&&error.stale===true);
 workers[0].emit({type:'ready'});workers[0].emit({id:workers[0].sent[0].id,error:'missing',stale:true});await rejected;client.dispose();
});
test('startup failures reject cleanly and disposal forbids new work',async()=>{
 const client=createAnalysisClient({createWorker:()=>{throw new Error('blocked worker');}});
 await assert.rejects(client.analyze([],{op:'work'}),/blocked worker/);
 client.dispose();await assert.rejects(client.analyze([],{op:'work'}),/disposed/);
});

// Timers the tests fire by hand.
function clock() {
  const timers = new Map(); let next = 0;
  return { setTimer: (fn, ms) => { timers.set(++next, { fn, ms }); return next; }, clearTimer: (id) => timers.delete(id), fire() { for (const [id, t] of [...timers]) { timers.delete(id); t.fn(); } }, get size() { return timers.size; } };
}
function setupWith(options = {}) {
  const workers = [];
  const client = createAnalysisClient({ ...options, createWorker: () => {
    const worker = { sent: [], transfers: [], stops: 0, postMessage(data, transfer) { this.sent.push(data); this.transfers.push(transfer); }, terminate() { this.stops++; }, emit(data) { this.onmessage({ data }); } };
    workers.push(worker); return worker;
  } });
  return { client, workers };
}
const tick = () => new Promise((resolve) => setTimeout(resolve, 0));
const brep = () => new Uint8Array([1, 2, 3]);

test('the modeling engine hands its exact bodies over once; later requests for the same document need none', async () => {
  const { client, workers } = setupWith(); const progress = []; let asked = 0;
  const handover = async (features) => { asked++; assert.equal(features[0].id, 'a'); return { bodies: [{ body: { id: 'a' }, brep: brep() }] }; };
  const first = client.analyze([{ id: 'a' }], { op: 'section' }, { onProgress: (update) => progress.push(update.phase), handover });
  assert.deepEqual(progress, ['engine'], 'the engine is starting');
  workers[0].emit({ type: 'progress', loaded: 1, total: 2 }); workers[0].emit({ type: 'compiled' });
  await tick();
  workers[0].emit({ type: 'ready' });
  const sent = workers[0].sent[0];
  assert.equal(sent.bodies[0].body.id, 'a', 'the bodies go with the request');
  assert.equal(workers[0].transfers[0].length, 1, 'their buffers are transferred, not copied');
  workers[0].emit({ id: sent.id, progress: { phase: 'handover' } }); workers[0].emit({ id: sent.id, progress: { phase: 'section', current: 1, total: 2 } });
  workers[0].emit({ id: sent.id, analysis: 'cut' });
  assert.equal(await first, 'cut');
  assert.deepEqual(progress, ['engine', 'handover', 'section'], 'each stage once, counted stages as they go');
  const second = client.analyze([{ id: 'a' }], { op: 'section', offset: 1 }, { handover });
  await tick();
  assert.equal(asked, 1, 'the worker already holds the document');
  assert.equal(workers[0].sent[1].bodies, undefined);
  workers[0].emit({ id: workers[0].sent[1].id, analysis: 'again' }); assert.equal(await second, 'again');
  const third = client.analyze([{ id: 'b' }], { op: 'section' }, { handover: async () => null });
  await tick();
  assert.equal(workers[0].sent[2].bodies, undefined, 'no hand-over available: the worker rebuilds');
  workers[0].emit({ id: workers[0].sent[2].id, analysis: 'rebuilt' }); assert.equal(await third, 'rebuilt');
  client.dispose();
});

test('a request waits for its hand-over, and a failed hand-over falls back to a rebuild', async () => {
  const { client, workers } = setupWith(); let answer; const progress = [];
  const pending = client.analyze([{ id: 'a' }], { op: 'x' }, { onProgress: (update) => progress.push(update.phase), handover: () => new Promise((resolve) => { answer = resolve; }) });
  await tick(); workers[0].emit({ type: 'ready' });
  assert.equal(workers[0].sent.length, 0, 'not sent before the bodies arrive');
  assert.deepEqual(progress, ['engine', 'handover']);
  answer(null); await tick();
  assert.equal(workers[0].sent.length, 1); assert.equal(workers[0].sent[0].bodies, undefined);
  workers[0].emit({ id: workers[0].sent[0].id, analysis: 1 }); await pending;
  const failing = client.analyze([{ id: 'c' }], { op: 'x' }, { handover: async () => { throw new Error('engine busy'); } });
  await tick();
  assert.equal(workers[0].sent.length, 2, 'a failed hand-over is a rebuild, not a failure');
  workers[0].emit({ id: workers[0].sent[1].id, analysis: 2 }); assert.equal(await failing, 2);
  client.dispose();
});

test('Cancel keeps an idle worker and its prepared document; Cancel during work and reset replace it', async () => {
  const { client, workers } = setupWith();
  const done = client.analyze([{ id: 'a' }], { op: 'x' }); workers[0].emit({ type: 'ready' });
  workers[0].emit({ id: workers[0].sent[0].id, analysis: 1 }); await done;
  client.cancel();
  assert.equal(workers[0].stops, 0, 'nothing was running: the worker stays');
  let asked = 0;
  const again = client.analyze([{ id: 'a' }], { op: 'y' }, { handover: async () => { asked++; return null; } }); await tick();
  assert.equal(asked, 0, 'its document is still held'); assert.equal(workers.length, 1);
  const rejected = assert.rejects(again, /cancelled/);
  client.cancel(); await rejected;
  assert.equal(workers[0].stops, 1, 'running work is stopped by replacing the worker');
  const after = client.analyze([{ id: 'a' }], { op: 'z' }, { handover: async () => { asked++; return null; } }); await tick();
  assert.equal(asked, 1, 'a new worker holds nothing'); assert.equal(workers.length, 2);
  client.reset(); await assert.rejects(after, /cancelled/);
  assert.equal(workers[1].stops, 1); client.dispose();
});

test('an engine that never starts is given up on with a plain message', async () => {
  const timers = clock(); const { client, workers } = setupWith({ setTimer: timers.setTimer, clearTimer: timers.clearTimer, stallMs: 1000 });
  const pending = client.analyze([], { op: 'x' });
  workers[0].emit({ type: 'progress', loaded: 1, total: 9 });
  assert.equal(timers.size, 1, 'each word from the starting engine restarts the clock');
  timers.fire();
  await assert.rejects(pending, (error) => error.message === ENGINE_STALLED);
  assert.equal(workers[0].stops, 1);
  const next = client.analyze([], { op: 'y' }); assert.equal(workers.length, 2);
  workers[1].emit({ type: 'ready' }); assert.equal(timers.size, 0, 'a ready engine has no start-up clock');
  workers[1].emit({ id: workers[1].sent[0].id, analysis: 'ok' }); assert.equal(await next, 'ok'); client.dispose();
});

test('prepare warms the worker without displacing real work, and the request after it shares its hand-over', async () => {
  const { client, workers } = setupWith(); let asked = 0; const progress = [];
  const handover = async () => { asked++; return { bodies: [{ body: { id: 'a' }, brep: brep() }] }; };
  client.prepare([{ id: 'a' }], { handover });
  assert.equal(workers.length, 1, 'opening a panel starts the engine');
  const real = client.analyze([{ id: 'a' }], { op: 'section' }, { onProgress: (update) => progress.push(update.phase), handover });
  await tick(); workers[0].emit({ type: 'ready' });
  assert.equal(asked, 1, 'one hand-over for both'); assert.equal(workers[0].sent.length, 1);
  assert.equal(workers[0].sent[0].request.op, 'section', 'the real request took the prepare\'s place');
  assert.ok(workers[0].sent[0].bodies);
  workers[0].emit({ id: workers[0].sent[0].id, analysis: 'cut' }); await real;
  client.prepare([{ id: 'a' }], { handover }); assert.equal(workers[0].sent.length, 1, 'already held: nothing to prepare');
  // A prepare that is running: the request for the same document waits for it and hears its progress.
  client.prepare([{ id: 'b' }], { handover }); await tick();
  const prepare = workers[0].sent[1]; assert.equal(prepare.request.op, 'prepare');
  const heard = [];
  const next = client.analyze([{ id: 'b' }], { op: 'section' }, { onProgress: (update) => heard.push(update.phase), handover });
  await tick();
  assert.deepEqual(heard, ['preparing']);
  workers[0].emit({ id: prepare.id, progress: { phase: 'handover' } });
  assert.deepEqual(heard, ['preparing', 'handover']);
  workers[0].emit({ id: prepare.id, analysis: { prepared: true } });
  assert.equal(workers[0].sent[2].bodies, undefined, 'the prepared document is used');
  workers[0].emit({ id: workers[0].sent[2].id, analysis: 'done' }); assert.equal(await next, 'done');
  client.dispose();
});

test('an older calculation still running is reported as such to the request waiting behind it', async () => {
  const { client, workers } = setupWith(); const heard = [];
  const first = client.analyze([{ id: 'a' }], { op: 'one' }); const rejected = assert.rejects(first, /superseded/);
  workers[0].emit({ type: 'ready' }); const old = workers[0].sent[0];
  const second = client.analyze([{ id: 'a' }], { op: 'two' }, { onProgress: (update) => heard.push(update.phase) }); await rejected;
  workers[0].emit({ id: old.id, progress: { phase: 'section', current: 1, total: 4 } });
  assert.deepEqual(heard, ['previous']);
  workers[0].emit({ id: old.id, analysis: 'old' });
  workers[0].emit({ id: workers[0].sent[1].id, analysis: 'new' }); assert.equal(await second, 'new'); client.dispose();
});
test('a burst of section planes runs at most one stale calculation, then exactly the last plane, on the same worker', async () => {
  const {client,workers}=setup();
  const features=[{id:'f1'}];
  const first=client.analyze(features,{op:'section',offset:0});workers[0].emit({type:'ready'});
  const running=workers[0].sent[0];const settled=[assert.rejects(first,/superseded/)];
  // Thirty more planes while the first is still being cut: each supersedes the one waiting, none is queued behind another.
  let last;
  for(let offset=1;offset<=30;offset++){last=client.analyze(features,{op:'section',offset});if(offset<30)settled.push(assert.rejects(last,/superseded/));}
  await Promise.all(settled);
  assert.equal(workers[0].sent.length,1,'nothing more is sent while one calculation runs');
  workers[0].emit({id:running.id,analysis:'stale'});
  assert.equal(workers[0].sent.length,2);assert.equal(workers[0].sent[1].request.offset,30,'the next calculation is the latest plane');
  workers[0].emit({id:workers[0].sent[1].id,analysis:'plane 30'});
  assert.equal(await last,'plane 30');
  assert.equal(workers.length,1,'the worker and the exact bodies it holds are kept');assert.equal(workers[0].stops,0);
  client.dispose();
});
test('drop forgets only its own caller\'s waiting request and keeps the worker', async () => {
  const {client,workers}=setup();
  const first=client.analyze([],{op:'first'},{tag:'inspect'});workers[0].emit({type:'ready'});const running=workers[0].sent[0];
  const waiting=client.analyze([],{op:'second'},{tag:'inspect'});const dropped=assert.rejects(waiting,/superseded/),superseded=assert.rejects(first,/superseded/);
  client.drop('other');client.drop('inspect');await dropped;await superseded;
  workers[0].emit({id:running.id,analysis:'done'});
  assert.equal(workers[0].sent.length,1,'the dropped request never reaches the worker');assert.equal(workers[0].stops,0);
  const other=client.analyze([],{op:'library'},{tag:'library'});client.drop('inspect');
  workers[0].emit({id:workers[0].sent[1].id,analysis:'kept'});assert.equal(await other,'kept','another caller\'s request is not dropped');
  client.dispose();
});
