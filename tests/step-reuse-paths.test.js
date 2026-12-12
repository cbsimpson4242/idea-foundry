// Step reuse (step-reuse.js): the paths an ordinary document never takes. With a stand-in for what the kernel lends (`access`,
// kernel.js stepReuseAccess) and plain objects for shapes: a recording whose analysis throws, a step that consumes an input it never
// read, a step that deletes a report, a reuse that fails half way (and cleans up after itself), and the reset after the interned-key
// bound. With the real kernel: the bound reset inside an evaluator, and a kept failure (geometry-cache.js) that does not answer an
// evaluation with a round being edited (kernel.worker.js keptFailure).
import assert from 'node:assert/strict';
import { before, test } from 'node:test';
import { readFile } from 'node:fs/promises';
import * as kernel from '../src/kernel.js';
import { resolveFeatures } from '../src/document.js';
import { parseProject } from '../src/project.js';
import { createStepReuse, tokenOf } from '../src/step-reuse.js';
import { createGeometryCache, createMemoryGeometryStore, keptFailure } from '../src/geometry-cache.js';
import { readExactBodies, writeExactBodies } from '../src/brep-transfer.js';

before(async () => kernel.initializeKernel({ wasmBinary: await readFile(new URL(import.meta.resolve('replicad-opencascadejs/wasm'))) }));

// What the kernel lends, with shapes as plain objects: `freed` lists every shape handed back to be deleted; `failClone(n)` makes the
// clone after the next `n` succeed throw; `failReports()` makes the next read of the reports throw.
function stand() {
  const reports = { projected: new Map(), boundary: new Map(), joints: new Map() };
  const log = new Map();
  const facts = new Map();
  const freed = [];
  let clones = Infinity, failing = false;
  return {
    freed, reportMaps: reports,
    failClone(after) { clones = after; },
    failReports() { failing = true; },
    stepKey: (feature) => JSON.stringify(feature), now: () => 0,
    free: (shapes) => freed.push(...shapes),
    copyFact: (fact) => ({ ...fact }), releaseFact() {},
    patternKept() { throw new Error('no pattern here'); },
    clone(shape) {
      if (clones-- <= 0) throw new Error('the clone failed');
      return { of: shape };
    },
    reachBox: () => null, apart: () => false, watch() {},
    projected: () => reports.projected,
    reports() { if (failing) { failing = false; throw new Error('the reports could not be read'); } return reports; },
    log: () => log, facts: () => facts, setFact(index, fact) { facts.set(index, fact); },
    wantsFact: () => false, wantsMove: () => false, booleans: () => null,
  };
}
const body = (id) => ({ id, shape: { id } });
// One step of `features` (the last) on `bodies` through `reuse`, with `run` as the step: { bodies, reused, ran } (ran: run was called).
function step(reuse, features, bodies, run) {
  let ran = false;
  reuse.begin();
  try {
    const result = reuse.step({ features, index: features.length - 1, bodies, history: features.slice(0, -1), historyIds: new Set(features.slice(0, -1).map((item) => item.id)), key: JSON.stringify(features.at(-1)), run: () => { ran = true; return run(bodies); } });
    return { ...result, ran };
  } finally { reuse.end(); }
}
// A Move of body `a` (it reads only what it names): it hands back a new `a` and the other bodies as they are.
const move = { id: 'm', type: 'move', bodies: ['a'], t: [1, 0, 0] };
const moved = (bodies) => bodies.map((item) => (item.id === 'a' ? { id: 'a', shape: { id: 'a', moved: true } } : item));
// A step of a kind step reuse knows nothing about: it reads, and may write, everything.
const other = { id: 'w', type: 'mystery' };

test('a recording whose analysis throws is refused: the step\'s own result stands, with tokens of its own, and it runs every time', () => {
  const access = stand();
  const reuse = createStepReuse(access);
  const inputs = [body('a'), body('b')];
  const first = step(reuse, [move], inputs, (bodies) => { access.failReports(); return moved(bodies); });
  assert.ok(first.ran && !first.reused);
  assert.equal(first.bodies[0].shape.moved, true, 'the step ran: its result is what it made');
  assert.equal(first.bodies[1], inputs[1], 'and what it handed back');
  assert.deepEqual([reuse.stats().refused, reuse.stats().size], [1, 0], 'refused, nothing kept');
  assert.notEqual(tokenOf(first.bodies[0]), tokenOf(inputs[0]), 'the made body has a token of its own');
  const again = step(reuse, [move], inputs, moved);
  assert.ok(again.ran && !again.reused, 'nothing was recorded to reuse');
  assert.deepEqual(access.freed, [], 'no shape was freed');
});

test('a step that consumes an input it never read is refused (its declaration missed a way it reads)', () => {
  const access = stand();
  const reuse = createStepReuse(access);
  const inputs = [body('a'), body('b')];
  // The Move names only `a`, but `b` does not come back: it was consumed without being read.
  const run = (bodies) => moved(bodies).filter((item) => item.id !== 'b');
  const first = step(reuse, [move], inputs, run);
  assert.deepEqual(first.bodies.map((item) => item.id), ['a']);
  assert.deepEqual([reuse.stats().refused, reuse.stats().recorded, reuse.stats().size], [1, 0, 0]);
  assert.ok(step(reuse, [move], inputs, run).ran, 'it runs again');
  // The same Move handing `b` back is recorded and reused.
  const fair = createStepReuse(stand());
  step(fair, [move], inputs, moved);
  assert.equal(fair.stats().recorded, 1);
  assert.ok(step(fair, [move], inputs, moved).reused);
});

test('a step that deletes a report is refused; one that may write everything is recorded with its writes, one that may not is refused', () => {
  const inputs = [body('a')];
  // Deleting: even a step that reads everything.
  const access = stand();
  access.reportMaps.projected.set('s1', { points: [] });
  const reuse = createStepReuse(access);
  const deletes = step(reuse, [other], inputs, (bodies) => { access.reportMaps.projected.delete('s1'); return bodies; });
  assert.ok(deletes.ran);
  assert.deepEqual([reuse.stats().refused, reuse.stats().size], [1, 0], 'a deleted report: refused');
  // Writing: a step that reads everything may (its writes are replayed with the result) ...
  const writer = stand();
  const writing = createStepReuse(writer);
  const report = { points: [[0, 0]] };
  step(writing, [other], inputs, (bodies) => { writer.reportMaps.boundary.set('w', report); return bodies; });
  assert.equal(writing.stats().recorded, 1);
  writer.reportMaps.boundary.clear();
  assert.ok(step(writing, [other], inputs, () => assert.fail('reused, not run')).reused);
  assert.equal(writer.reportMaps.boundary.get('w'), report, 'the reused step wrote its report again');
  // ... a step that reads only what it names may not.
  const named = stand();
  const refusing = createStepReuse(named);
  step(refusing, [move], inputs, (bodies) => { named.reportMaps.joints.set('j', {}); return moved(bodies); });
  assert.deepEqual([refusing.stats().refused, refusing.stats().size], [1, 0]);
});

test('a reuse that fails half way frees what it made so far and leaves the inputs and the recording alone', () => {
  const access = stand();
  const reuse = createStepReuse(access);
  const inputs = [body('a')];
  // A step that makes two new bodies beside its input.
  const maker = { id: 'p', type: 'box', operation: 'new' };
  const make = (bodies) => [...bodies, { id: 'p', shape: { id: 'p' } }, { id: 'p.2', shape: { id: 'p.2' } }];
  step(reuse, [maker], inputs, make);
  assert.equal(reuse.stats().recorded, 1);
  access.failClone(1); // the first made body's clone succeeds, the second's throws
  assert.throws(() => step(reuse, [maker], inputs, () => assert.fail('a matching recording is reused')), /the clone failed/);
  assert.equal(access.freed.length, 1, 'the clone made before the failure is freed');
  assert.deepEqual(access.freed[0].of, { of: { id: 'p' } }, 'and it is that clone');
  assert.ok(!access.freed.some((shape) => inputs.some((item) => item.shape === shape)), 'the inputs are not consumed');
  assert.equal(reuse.stats().size, 1, 'the recording stays');
  access.failClone(Infinity);
  const later = step(reuse, [maker], inputs, () => assert.fail('reused'));
  assert.ok(later.reused);
  assert.deepEqual(later.bodies.map((item) => item.id), ['a', 'p', 'p.2']);
});

test('past the interned-key bound every recording goes and interning starts again: no token comes back', () => {
  const access = stand();
  const reuse = createStepReuse(access, { internedKeys: 12 });
  const inputs = [body('a'), body('b')];
  const first = step(reuse, [move], inputs, moved);
  assert.equal(reuse.stats().size, 1, 'below the bound: kept');
  const reused = step(reuse, [move], inputs, moved);
  assert.ok(reused.reused);
  assert.equal(tokenOf(reused.bodies[0]), tokenOf(first.bodies[0]), 'the same inputs give the same token');
  // Other steps intern more keys; the evaluation that passes the bound ends with nothing kept.
  for (let index = 0; index < 4 && reuse.stats().size; index++) step(reuse, [{ ...move, t: [index + 2, 0, 0] }], inputs, moved);
  assert.equal(reuse.stats().size, 0, 'the bound was passed: everything dropped');
  const after = step(reuse, [move], inputs, moved);
  assert.ok(after.ran && !after.reused, 'the step runs again');
  assert.notEqual(tokenOf(after.bodies[0]), tokenOf(first.bodies[0]), 'a new token, never one handed out before');
  assert.equal(reuse.stats().size, 1, 'and is recorded afresh');
});

test('an evaluator past its interned-key bound drops its recordings and stays exactly a full replay', () => {
  const box = (id, u, height = 10) => ({ id, type: 'box', operation: 'new', placement: { origin: 'XY' }, u, v: 0, length: 10, width: 10, height });
  const hole = (id, u) => ({ id, type: 'cylinder', operation: 'cut', placement: { origin: 'XY' }, u, v: 5, diameter: 3, height: 30 });
  const document = (height) => [box('a', 0, height), hole('h', 5), box('b', 30), hole('k', 35), box('c', 60), hole('l', 65)];
  const timed = (evaluator, features) => {
    const mesh = evaluator.evaluate(resolveFeatures(features), { timing: true });
    const { reused } = mesh.timing;
    delete mesh.timing;
    return { mesh, reused };
  };
  const roomy = kernel.createDocumentEvaluator({ rungMs: Infinity, rungSteps: Infinity });
  // The first evaluation interns 20 keys, each later one 3 more: the bound is passed at the end of the second.
  const tight = kernel.createDocumentEvaluator({ rungMs: Infinity, rungSteps: Infinity, internedKeys: 21 });
  try {
    const seen = [];
    for (const height of [10, 11, 12, 13]) {
      const want = kernel.evaluateDocument(resolveFeatures(document(height)));
      const a = timed(roomy, document(height)), b = timed(tight, document(height));
      assert.deepEqual(a.mesh, want);
      assert.deepEqual(b.mesh, want, `height ${height}: exactly a full replay`);
      if (height > 10) assert.ok(a.reused >= 4, `the roomy evaluator reuses the unrelated steps (${a.reused})`);
      const { size, interned } = tight.retainedDetail().steps;
      seen.push({ reused: b.reused, size, interned });
    }
    assert.ok(seen[0].size > 0 && seen[1].reused >= 4, `below the bound: recorded, then reused ${JSON.stringify(seen)}`);
    assert.deepEqual([seen[1].size, seen[1].interned], [0, 0], 'past it: every recording and interned key dropped');
    assert.equal(seen[2].reused, 0, 'the next evaluation replays every step');
    assert.ok(seen[3].reused >= 4, 'and the one after reuses again');
  } finally { roomy.dispose(); tight.dispose(); }
});

// The fixture's variable fillet (f3) passes rebuilt from the document and is refused when edited (stricter round checks). A plain
// rebuild of the document fails later, at a Cut that reaches nothing: that failure is kept. Answered from it, the edited evaluation
// would be told about the Cut; evaluated, it is told about the fillet, as a full replay of it is.
test('a kept failure answers the rebuilt document, never an evaluation with a round being edited', async () => {
  const project = parseProject(await readFile(new URL('./fixtures/rounds-each-kind-v7.foundry.json', import.meta.url), 'utf8'));
  const missing = { id: 'x', type: 'cylinder', operation: 'cut', placement: { origin: 'XY' }, u: 900, v: 900, diameter: 3, height: 30 };
  const resolved = resolveFeatures([...project.features.slice(0, 3), missing]);
  const brep = { write: writeExactBodies, read: readExactBodies };
  const store = createMemoryGeometryStore();
  const engine = '/assets/kernel.worker-AbCd1234.js|/assets/replicad_single-B_1cTsn_.wasm';
  const harness = () => {
    let due = null;
    const evaluator = kernel.createDocumentEvaluator();
    const cache = createGeometryCache({ evaluator, store, engine, brep, worthMs: 0, idleMs: 1, report: () => {}, timers: { set: (callback) => { due = callback; return 1; }, clear: () => { due = null; } } });
    return { evaluator, cache, settle: async () => { while (due) { const run = due; due = null; await run(); } } };
  };
  const first = harness();
  let plain;
  try { first.evaluator.evaluate(resolved, { accepted: true }); } catch (error) { plain = error; }
  assert.match(plain?.message ?? '', /Cut does not remove material/);
  first.cache.noteFailure(resolved, { featureId: 'x', error: plain.message }, 5);
  first.cache.idle();
  await first.settle();
  const opened = harness();
  try {
    const found = await opened.cache.restore(resolved);
    assert.deepEqual(found, { failure: { featureId: 'x', error: plain.message } });
    assert.deepEqual(keptFailure(found, { accepted: true }), found.failure, 'the rebuilt document is answered from it');
    assert.equal(keptFailure(found, { accepted: true, edited: ['f3'] }), null, 'an edit of the fillet is evaluated');
    assert.equal(keptFailure(found, { preview: true, edited: 'f3' }), null);
    assert.equal(keptFailure(null, {}), null);
    assert.throws(() => opened.evaluator.evaluate(resolved, { preview: true, edited: 'f3' }), /an edge would be left without its blend/, 'what the edit is told instead');
    assert.match(await readFile(new URL('../src/kernel.worker.js', import.meta.url), 'utf8'), /const failure = keptFailure\(found, options\);/, 'the worker answers through it');
  } finally { first.evaluator.dispose(); opened.evaluator.dispose(); }
});
