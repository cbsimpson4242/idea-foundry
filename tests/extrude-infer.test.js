import assert from 'node:assert/strict';
import { test } from 'node:test';
import { recordInference, settleInference } from '../src/extrude-infer.js';

// OK on a mixed Extrude whose Objects are still the default waits for the preview that works them out for the candidate it
// commits (src/extrude-infer.js). Promises stand in for the previews.
const deferred = () => { let resolve; const promise = new Promise((done) => { resolve = done; }); return { promise, resolve }; };
const tick = () => new Promise((done) => setImmediate(done));

test('a request that comes back false is dropped, so the next OK asks again', async () => {
  const session = {};
  const first = deferred();
  recordInference(session, 'k', first.promise);
  let asked = 0;
  const second = deferred();
  const request = () => { asked++; return recordInference(session, 'k', second.promise); };
  const waiting = settleInference(session, { key: () => 'k', request, alive: () => true });
  first.resolve(false); // superseded by nothing newer, or the engine restarted
  assert.equal(await waiting, false, 'that OK commits nothing');
  assert.equal(session.inferring, null, 'the false request is not kept');
  const again = settleInference(session, { key: () => 'k', request, alive: () => true });
  await tick();
  assert.equal(asked, 1, 'the next OK asks for the Objects again');
  second.resolve(true);
  assert.equal(await again, true);
  assert.equal(session.inferring.promise, second.promise, 'a request that came back true is kept');
});

test('a request superseded by a newer one for the same candidate: OK waits for the newer one', async () => {
  const session = {};
  const old = deferred();
  const newer = deferred();
  recordInference(session, 'k', old.promise);
  const request = () => assert.fail('nothing new is asked');
  const waiting = settleInference(session, { key: () => 'k', request, alive: () => true });
  recordInference(session, 'k', newer.promise);
  old.resolve(false);
  await tick();
  let settled = false;
  void waiting.then(() => { settled = true; });
  await tick();
  assert.equal(settled, false, 'still waiting for the newer request');
  newer.resolve(true);
  assert.equal(await waiting, true);
});

test('a candidate changed during the wait is asked for; nothing inferred, or the session gone, settles at once', async () => {
  const session = {};
  const old = deferred();
  recordInference(session, 'a', old.promise);
  let key = 'a';
  const asked = [];
  const request = () => { asked.push(key); const next = deferred(); next.resolve(true); return recordInference(session, key, next.promise); };
  const waiting = settleInference(session, { key: () => key, request, alive: () => true });
  key = 'b';
  old.resolve(true);
  assert.equal(await waiting, true);
  assert.deepEqual(asked, ['b'], 'the new candidate was asked for');
  assert.equal(await settleInference(session, { key: () => null, request: () => assert.fail(), alive: () => true }), true, 'Objects not inferred');
  const pending = deferred();
  recordInference(session, 'c', pending.promise);
  const gone = settleInference(session, { key: () => 'c', request: () => assert.fail(), alive: () => false });
  pending.resolve(true);
  assert.equal(await gone, false, 'the session ended');
});

test('a request that throws is dropped too', async () => {
  const session = {};
  const failing = deferred();
  const promise = failing.promise.then(() => { throw new Error('the engine stopped'); });
  recordInference(session, 'k', promise);
  failing.resolve();
  await assert.rejects(promise);
  await tick();
  assert.equal(session.inferring, null);
});
