import test from 'node:test';
import assert from 'node:assert/strict';
import { computeText, createDrawingCompute, hashText, resultBytes } from '../src/drawing-compute.js';

// A fake drawing worker: each draw waits until the test resolves it.
function fakeWorker() {
  const calls = [];
  return {
    calls,
    draw: (features, request, { onProgress }) => new Promise((resolve, reject) => calls.push({ request, onProgress, resolve, reject })),
    finish(index, result = { curves: [], tag: calls[index].request.tag }) { calls[index].resolve(result); },
  };
}
const tick = () => new Promise((resolve) => setTimeout(resolve, 0));
const job = (slot, key) => ({ slot, key, features: [], request: { tag: key } });

test('views are computed one at a time, cached by key, and shown out of date until their new result arrives', async () => {
  const worker = fakeWorker();
  let changes = 0;
  const compute = createDrawingCompute({ draw: worker.draw, onChange: () => changes++ });
  compute.want([job('s1/v1', 'm1|a'), job('s1/v2', 'm1|b')]);
  await tick();
  assert.equal(worker.calls.length, 1, 'one view at a time');
  assert.equal(compute.entry('s1/v1', 'm1|a').state, 'computing');
  assert.equal(compute.entry('s1/v2', 'm1|b').state, 'waiting');
  assert.deepEqual(compute.status(), { busy: true, view: 1, views: 2, slot: 's1/v1', progress: { phase: 'preparing' } });
  worker.calls[0].onProgress({ phase: 'drawingHide' });
  assert.match(computeText(compute.status()), /view 1 of 2: removing hidden lines/);
  worker.finish(0);
  await tick();
  assert.equal(compute.entry('s1/v1', 'm1|a').state, 'current');
  assert.equal(worker.calls.length, 2);
  worker.finish(1);
  await tick();
  assert.equal(compute.entry('s1/v2', 'm1|b').state, 'current');
  assert.equal(compute.status().busy, false);
  assert.ok(changes > 3);

  // The model changes: the slot keeps its last result, marked out of date, until the new one arrives.
  compute.want([job('s1/v1', 'm2|a')]);
  await tick();
  const stale = compute.entry('s1/v1', 'm2|a');
  assert.equal(stale.state, 'computing');
  assert.equal(stale.result.tag, 'm1|a', 'the old line work is still shown');
  worker.finish(2);
  await tick();
  assert.equal(compute.entry('s1/v1', 'm2|a').result.tag, 'm2|a');
  // Undo: the earlier model's result is found again without computing.
  compute.want([job('s1/v1', 'm1|a')]);
  await tick();
  assert.equal(worker.calls.length, 3);
  assert.equal(compute.entry('s1/v1', 'm1|a').state, 'current');
});

test('waiting views no longer asked for are dropped, the same key is computed once, failures wait for a retry', async () => {
  const worker = fakeWorker();
  const compute = createDrawingCompute({ draw: worker.draw });
  compute.want([job('s1/v1', 'k1'), job('s1/v2', 'k2'), job('s1/v3', 'k2')]);
  await tick();
  compute.want([job('s1/v1', 'k1'), job('s1/v3', 'k2')]);
  worker.finish(0);
  await tick();
  assert.equal(worker.calls.length, 2);
  worker.finish(1);
  await tick();
  assert.equal(worker.calls.length, 2, 'two slots showing the same key share one computation');
  assert.equal(compute.entry('s1/v3', 'k2').state, 'current');

  compute.want([job('s1/v1', 'bad')]);
  await tick();
  worker.calls[2].reject(new Error('The model has no exact solid here.'));
  await tick();
  assert.deepEqual({ ...compute.entry('s1/v1', 'bad'), result: null }, { state: 'failed', result: null, error: 'The model has no exact solid here.' });
  compute.want([job('s1/v1', 'bad')]);
  await tick();
  assert.equal(worker.calls.length, 3, 'a failed view is not retried by itself');
  compute.retry(['bad']);
  compute.want([job('s1/v1', 'bad')]);
  await tick();
  assert.equal(worker.calls.length, 4);
});

test('stop abandons the running view and computes nothing more until asked again; settled waits for the queue', async () => {
  const worker = fakeWorker();
  let cancelled = 0;
  const compute = createDrawingCompute({ draw: worker.draw, cancel: () => cancelled++ });
  compute.want([job('s1/v1', 'a'), job('s1/v2', 'b')]);
  await tick();
  const waiting = compute.settled((resolve) => setTimeout(resolve, 1));
  compute.stop();
  assert.equal(cancelled, 1);
  assert.equal(await waiting, false);
  worker.finish(0);
  await tick();
  // (A result that still arrives is right for its key and kept; the cancelled worker normally rejects instead.)
  assert.equal(worker.calls.length, 1, 'nothing more is started');
  assert.equal(compute.entry('s1/v2', 'b').state, 'waiting');
  compute.want([job('s1/v1', 'a'), job('s1/v2', 'b')]);
  await tick();
  assert.equal(worker.calls.length, 2);
  assert.equal(compute.entry('s1/v1', 'a').state, 'current');
  const done = compute.settled((resolve) => setTimeout(resolve, 1));
  worker.finish(1);
  assert.equal(await done, true);
});

test('results are limited, least recently used first', async () => {
  const worker = fakeWorker();
  const compute = createDrawingCompute({ draw: worker.draw, limit: 2 });
  for (const [index, key] of ['a', 'b', 'c'].entries()) {
    compute.want([job(`s/v${key}`, key)]);
    await tick();
    worker.finish(index);
    await tick();
  }
  assert.equal(compute.has('a'), false);
  assert.equal(compute.has('b'), true);
  assert.equal(compute.has('c'), true);
});

test('hashText names long texts briefly and distinctly', () => {
  const token = JSON.stringify(Array.from({ length: 2000 }, (_, i) => ({ id: `f${i}`, length: i })));
  assert.equal(hashText(token), hashText(`${token}`));
  assert.notEqual(hashText(token), hashText(token.replace('"length":7}', '"length":8}')));
  assert.ok(hashText(token).length < 40);
});

test('results are bounded by size, released with their document, and slots forget what they showed', async () => {
  const worker = fakeWorker();
  const big = (n) => ({ curves: Array.from({ length: n }, (_, i) => ({ c: 'visible', g: [i, 0, i, 1], s: '' })) });
  const size = resultBytes(big(100));
  assert.ok(size > 100 * 4 * 8, 'every number counts');
  const compute = createDrawingCompute({ draw: worker.draw, bytes: size * 2.5 });
  compute.want([job('h1/s1/v1', 'h1|m|a'), job('h1/s1/v2', 'h1|m|b'), job('h2/s1/v1', 'h2|m|a')]);
  for (let i = 0; i < 3; i++) { await tick(); worker.finish(i, big(100)); await tick(); }
  // Three results of about `size` each do not fit in 2.5 × size: the least recently used went.
  assert.equal(compute.size().results, 2);
  assert.ok(compute.size().bytes <= size * 2.5);
  assert.equal(compute.entry('h1/s1/v1', 'h1|m|a').state, 'waiting', 'evicted, and its slot does not keep it either');
  assert.equal(compute.entry('h1/s1/v1', 'h1|m|a').result, null);
  assert.equal(compute.entry('h2/s1/v1', 'h2|m|a').state, 'current');
  // A document that closed takes its results with it; another document's stay.
  compute.release('h1');
  assert.equal(compute.has('h1|m|b'), false);
  assert.equal(compute.has('h2|m|a'), true);
  assert.equal(compute.size().results, 1);
  // A new key for a slot shows its last result out of date; after forget() it shows nothing until its own result arrives.
  assert.equal(compute.entry('h2/s1/v1', 'h2|m2|a').state, 'stale');
  compute.forget();
  assert.deepEqual(compute.entry('h2/s1/v1', 'h2|m2|a'), { state: 'waiting', result: null, error: '' });
  assert.equal(compute.entry('h2/s1/v1', 'h2|m|a').state, 'current', 'a result is still found by its key');
});

test('a job of a released document is dropped, even when its result arrives later', async () => {
  const worker = fakeWorker();
  const compute = createDrawingCompute({ draw: worker.draw });
  compute.want([job('h1/s1/v1', 'h1|m|a'), job('h1/s1/v2', 'h1|m|b')]);
  await tick();
  compute.release('h1');
  assert.deepEqual(compute.status(), { busy: false });
  worker.finish(0);
  await tick();
  assert.equal(compute.has('h1|m|a'), false);
  assert.equal(worker.calls.length, 1, 'the waiting job of that document was not started');
});

test('progress alone is reported as progress, so the sheet is not redrawn for it', async () => {
  const worker = fakeWorker();
  const kinds = [];
  const compute = createDrawingCompute({ draw: worker.draw, onChange: (kind) => kinds.push(kind ?? 'state') });
  compute.want([job('h1/s1/v1', 'h1|m|a')]);
  await tick();
  kinds.length = 0;
  worker.calls[0].onProgress({ phase: 'drawingHide' });
  worker.calls[0].onProgress({ phase: 'drawingLink', current: 0, total: 2 });
  assert.deepEqual(kinds, ['progress', 'progress']);
  worker.finish(0);
  await tick();
  assert.ok(kinds.includes('state'), 'the result is a change of state');
});

test('an export holds its views: with a bound of 2, all 5 results it waits for are kept until it lets go, then the bound applies', async () => {
  const worker = fakeWorker();
  const compute = createDrawingCompute({ draw: worker.draw, limit: 2 });
  const jobs = [1, 2, 3, 4, 5].map((n) => job(`h1/s${n}/v1`, `h1|m|${n}`));
  // Without a hold the bound evicts: only the last 2 of 5 stay, so an export of 5 views could never find them all.
  compute.want(jobs);
  for (let i = 0; i < 5; i++) { await tick(); worker.finish(i); await tick(); }
  assert.equal(jobs.filter((item) => compute.has(item.key)).length, 2);
  // With a hold (what an export does before it waits), every held result stays, past the bound.
  const unhold = compute.hold(jobs.map((item) => item.key));
  compute.want(jobs);
  for (let i = 5; i < 8; i++) { await tick(); worker.finish(i); await tick(); }
  assert.equal(worker.calls.length, 8, 'the 3 evicted views were computed again');
  assert.equal(await compute.settled(), true);
  assert.deepEqual(jobs.map((item) => compute.entry(item.slot, item.key).state), ['current', 'current', 'current', 'current', 'current']);
  assert.deepEqual(compute.size().held, 5);
  // A result that is not held still goes first when another arrives.
  compute.want([job('h1/s9/v1', 'h1|m|other')]);
  await tick(); worker.finish(8); await tick();
  assert.equal(jobs.filter((item) => compute.has(item.key)).length, 5);
  unhold();
  unhold();
  assert.equal(compute.size().held, 0);
  assert.equal(compute.size().results, 2, 'the bound applies again when the export lets go');
});
