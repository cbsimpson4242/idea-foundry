import assert from 'node:assert/strict';
import { test } from 'node:test';
import { commitOnce, recordInference, settleInference } from '../src/extrude-infer.js';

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

// OK commits a face or mixed Extrude once at a time (commitOnce): a second OK waits for the first; whatever the first does, a throw
// included, a session still open takes OK again afterwards.
test('a commit that throws leaves the session able to take OK again', async () => {
  const session = {};
  let settled = 0;
  const options = { open: () => true, settled: () => { settled++; } };
  const failing = commitOnce(session, async () => { await tick(); throw new Error('the candidate could not be read'); }, options);
  assert.equal(session.confirming, true, 'confirming while the commit runs');
  await assert.rejects(failing, /could not be read/, 'the error still reaches the caller');
  assert.equal(session.confirming, false, 'confirming is cleared after a throw');
  assert.equal(settled, 1, 'the panel is drawn again');
  let ran = 0;
  await commitOnce(session, async () => { ran++; }, options);
  assert.equal(ran, 1, 'the next OK commits instead of waiting on the failed one');
  assert.equal(session.confirming, false);
});

test('a commit that throws before its first await clears confirming too', async () => {
  const session = {};
  await assert.rejects(commitOnce(session, () => { throw new Error('at once'); }, { open: () => true, settled: () => {} }), /at once/);
  assert.equal(session.confirming, false);
});

test('a second OK while the first commits waits for it and starts no other commit', async () => {
  const session = {};
  const gate = deferred();
  let ran = 0;
  const options = { open: () => true, settled: () => {} };
  const first = commitOnce(session, async () => { ran++; await gate.promise; throw new Error('refused'); }, options);
  const second = commitOnce(session, async () => { ran++; }, options);
  await tick();
  assert.equal(ran, 1, 'one commit runs');
  gate.resolve();
  await assert.rejects(first, /refused/);
  await second; // (the waiting OK does not report the first one's error again)
  assert.equal(ran, 1);
  assert.equal(session.confirming, false);
});

test('a session that closed with its commit is left as it is', async () => {
  const session = {};
  let settled = 0;
  await commitOnce(session, async () => {}, { open: () => false, settled: () => { settled++; } });
  assert.equal(settled, 0, 'nothing is drawn for a session that is gone');
});

// An OK that arrives while the first commit is still in its first synchronous stretch (before its first await) waits for that
// commit like any other second OK: the commit's promise is on the session before `run()` starts.
test('an OK re-entered before the first commit awaits waits for it', async () => {
  const session = {};
  let ran = 0;
  let inner;
  const options = { open: () => true, settled: () => {} };
  const first = commitOnce(session, () => {
    ran++;
    inner = commitOnce(session, async () => { ran++; }, options);
    return tick();
  }, options);
  assert.ok(inner instanceof Promise, 'the re-entered OK returns a promise');
  await first;
  await inner;
  assert.equal(ran, 1, 'the re-entered OK starts no second commit');
  assert.equal(session.confirming, false);
});
