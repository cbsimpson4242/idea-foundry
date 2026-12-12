// Step reuse and shared geometry (geometry-share.js, docs/STEP_REUSE.md): kept shapes shared through the project store follow the
// same rules as this browser's own. An engine with step reuse off has its own engine key (`plain`, kernel.worker.js), so an entry
// uploaded with the other setting, or by another build, is never fetched; and the marks a kept shape carries (its reach box and
// sound mark, cache format 2) travel inside the shared entry, so a later Cut on fetched pieces decides exactly as a full replay does.
// With a real deploy/store.py (skipped without Python).
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { readFile } from 'node:fs/promises';
import * as kernel from '../src/kernel.js';
import { resolveFeatures } from '../src/document.js';
import { readExactBodies, writeExactBodies } from '../src/brep-transfer.js';
import { CACHE_FORMAT, createGeometryCache, createMemoryGeometryStore, engineKey } from '../src/geometry-cache.js';
import { createGeometryShare, remoteSummary } from '../src/geometry-share.js';
import { createStoreClient } from '../src/store-client.js';
import { call, noPython, project, removeTempDirs, startStore, tempDir } from './store-helpers.js';

before(async () => kernel.initializeKernel({ wasmBinary: await readFile(new URL(import.meta.resolve('replicad-opencascadejs/wasm'))) }));
const running = [];
after(async () => {
  await Promise.all(running.splice(0).map((store) => store.kill()));
  removeTempDirs();
});

const brep = { write: writeExactBodies, read: readExactBodies };
// The engine keys as kernel.worker.js makes them: this build, this build with step reuse off, and another build.
const key = (worker, extra = '') => engineKey({ workerUrl: `http://localhost/assets/kernel.worker-${worker}.js`, wasmUrl: '/assets/replicad_single-B_1cTsn_.wasm', extra });
const REUSE = key('AbCd1234');
const PLAIN = key('AbCd1234', 'plain');
const OTHER = key('EfGh5678');
const xy = { origin: 'XY' };
// A block severed by a slab (two pieces of 900 and 1000 mm³), then a hole in one piece.
const block = { id: 'a', type: 'box', operation: 'new', placement: xy, u: 0, v: 0, length: 20, width: 10, height: 10 };
const slab = { id: 's', type: 'box', operation: 'cut', placement: { origin: 'XY', offset: -1 }, u: 9, v: -1, length: 1, width: 12, height: 12 };
const hole = { id: 'k', type: 'cylinder', operation: 'cut', placement: xy, u: 15, v: 5, diameter: 5, height: 30 };
const SPLIT = [block, slab];

// One computer as kernel.worker.js wires it: its evaluator (with or without step reuse), its own cache store, the cache and the share
// under one engine key.
function computer({ client, project: id, engine, stepReuse = true }) {
  const evaluator = kernel.createDocumentEvaluator();
  const store = createMemoryGeometryStore();
  const notes = [];
  let due = null;
  const report = (note) => notes.push(note);
  const share = createGeometryShare({ client, store, evaluator, engine, report, locks: null });
  let config = { project: id, machine: 'Test PC', save: null, command: false };
  share.configure(config);
  const cache = createGeometryCache({ evaluator, store: share.wrap(store), engine, brep, worthMs: 0, idleMs: 1, report, timers: { set: (callback) => { due = callback; return 1; }, clear: () => { due = null; } } });
  const evaluate = (features) => {
    const mesh = evaluator.evaluate(resolveFeatures(features), { accepted: true, timing: true, stepReuse });
    const timing = mesh.timing;
    delete mesh.timing;
    return { mesh, cached: timing.cached, replayed: Object.keys(timing.steps).length };
  };
  return {
    store, notes, evaluate,
    // An accepted evaluation of the saved document as the worker runs it while the page opens it (the only time the store is asked
    // for shapes, geometry-share.js): shared shapes first, then the cache, then the replay; the cache writes its entry and the share
    // uploads it.
    async open(features) {
      const resolved = resolveFeatures(features);
      share.configure(config = { ...config, opening: true });
      share.accepted(resolved);
      const fetched = await share.fill(resolved);
      share.configure(config = { ...config, opening: false });
      let rejected = null;
      const found = await cache.restore(resolved, { onRejected: (what) => { rejected = what; } });
      await share.settle(fetched, found, rejected);
      await share.release(fetched);
      const result = evaluate(features);
      cache.noteResult(resolved);
      config = { ...config, save: 1 };
      share.configure(config);
      cache.idle();
      while (due) { const run = due; due = null; await run(); }
      await share.whenIdle();
      return { fetched, found, ...result };
    },
    dispose() { share.close(); evaluator.dispose(); },
  };
}
const fresh = (features) => kernel.evaluateDocument(resolveFeatures(features));

test('a shared entry serves only engines of the same build and the same step reuse setting, and carries its shapes\' marks', { skip: noPython }, async () => {
  assert.ok(REUSE && PLAIN && OTHER && new Set([REUSE, PLAIN, OTHER]).size === 3, 'three engine keys');
  const record = { key: '0123456789abcdef.2', steps: 2, engine: REUSE, cacheFormat: CACHE_FORMAT, codec: 1, kind: 'result', size: 10, bytes: 10, seal: '0123456789abcdef', sha256: 'a'.repeat(64) };
  assert.ok(remoteSummary(record, { engine: REUSE }), 'the same build and setting');
  assert.equal(remoteSummary(record, { engine: PLAIN }), null, 'step reuse off: another engine');
  assert.equal(remoteSummary({ ...record, engine: PLAIN }, { engine: REUSE }), null, 'and the other way round');
  assert.equal(remoteSummary(record, { engine: OTHER }), null, 'another build');
  assert.equal(remoteSummary({ ...record, cacheFormat: 1 }, { engine: REUSE }), null, 'an entry of the cache format before marks');

  const server = await startStore({ data: tempDir() });
  running.push(server);
  const made = await call(server.port, 'POST', '/api/store/projects', { headers: { 'X-Foundry-Name': 'Shared' }, body: project('Shared') });
  const id = made.json().id;
  const client = createStoreClient({ base: `http://127.0.0.1:${server.port}/api/store/` });
  // A stricter soundness check (kernel.js setSoundnessCheck) that only the pieces' sound mark lets pass: a piece read back without
  // it would be checked again, and refused, where a full replay knows it as a Cut's piece.
  kernel.setSoundnessCheck((shape, volume) => volume >= 1500);
  const computers = [];
  const add = (options) => { const made = computer({ client, project: id, ...options }); computers.push(made); return made; };
  try {
    const built = await add({ engine: REUSE }).open(SPLIT);
    assert.equal(built.fetched, null, 'the store had nothing yet');
    assert.equal(built.replayed, SPLIT.length);
    assert.equal((await call(server.port, 'GET', `/api/store/projects/${id}/geometry-cache`)).json().entries.length, 1, 'uploaded');

    for (const [engine, what, stepReuse] of [[PLAIN, 'step reuse off', false], [OTHER, 'another build', true]]) {
      const other = await add({ engine, stepReuse }).open(SPLIT);
      assert.equal(other.fetched, null, `${what}: nothing fetched`);
      assert.equal(other.replayed, SPLIT.length, `${what}: every step replayed`);
      assert.deepStrictEqual(other.mesh, built.mesh);
    }
    // Engines of the same setting do share: another computer with step reuse off fetches what the first one uploaded.
    const plain = await add({ engine: PLAIN, stepReuse: false }).open(SPLIT);
    assert.equal(plain.fetched?.steps, SPLIT.length, 'a plain engine fetches a plain engine\'s entry');
    assert.equal(plain.replayed, 0);

    const reader = add({ engine: REUSE });
    const opened = await reader.open(SPLIT);
    assert.equal(opened.fetched?.steps, SPLIT.length);
    assert.deepEqual(opened.found, { kept: SPLIT.length });
    assert.equal(opened.replayed, 0);
    const entries = await Promise.all((await reader.store.list()).map((summary) => reader.store.get(summary.id)));
    const pieces = entries.flatMap((entry) => entry.bodies ?? []);
    assert.ok(pieces.length === 2 && pieces.every((item) => item.body.shapeMarks?.sound === ''), 'the fetched entry carries the pieces\' marks');
    // The hole in a fetched piece: exactly a full replay (which knows the pieces as a Cut's), not a refusal of a piece checked again.
    const holed = reader.evaluate([...SPLIT, hole]);
    assert.equal(holed.cached, SPLIT.length, 'resumed from the fetched shapes');
    assert.deepStrictEqual(holed.mesh, fresh([...SPLIT, hole]));
  } finally {
    kernel.setSoundnessCheck(null);
    computers.forEach((item) => item.dispose());
  }
});
