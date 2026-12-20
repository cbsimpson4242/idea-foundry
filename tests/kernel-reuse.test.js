// The evaluator reuses what it has built (kernel.js createDocumentEvaluator): a ladder of prefix checkpoints, keys that ignore step
// names, the accepted result pinned for Inspect and Export, the failed step's input kept for the retry, and Features patterns that
// take their records from the replay instead of replaying the history again. Every resumed result must be exactly what a cold
// evaluation of the same features gives: meshes, faces, edges, volumes, body summaries, sketch projections, boundary and joint reports.
import assert from 'node:assert/strict';
import { before, test } from 'node:test';
import { readFile } from 'node:fs/promises';
import { makeBox } from 'replicad';
import * as kernel from '../src/kernel.js';
import { resolveFeatures } from '../src/document.js';
import { createDisplayExchange } from '../src/preview-display.js';
import { createEditor } from '../src/editor.js';
import { cubeTriangles } from './asset-fixtures.js';

before(async () => kernel.initializeKernel({ wasmBinary: await readFile(new URL(import.meta.resolve('replicad-opencascadejs/wasm'))) }));

const plate = { id: 'f1', type: 'box', operation: 'new', placement: { origin: 'XY' }, u: 0, v: 0, length: 120, width: 60, height: 8 };
const hole = (i, rest = {}) => ({ id: `f${i + 2}`, type: 'cylinder', operation: 'cut', placement: { origin: 'XY' }, u: 8 + (i % 10) * 10, v: 10 + Math.floor(i / 10) * 15, diameter: 4, height: 12, ...rest });
const holes = (count) => Array.from({ length: count }, (_, i) => hole(i));
// Rungs every three steps whatever the steps cost, so the tests do not depend on how fast the host is.
const LADDER = { rungMs: Infinity, rungSteps: 3, rungMinMs: 0 };
let paused = false;
const fresh = (features) => { paused = true; try { return kernel.evaluateDocument(resolveFeatures(features)); } finally { paused = false; } };
// One timed evaluation: the mesh without its timing, how many steps came from a checkpoint and how many replayed.
function timed(evaluator, features, options = {}) {
  const mesh = evaluator.evaluate(resolveFeatures(features), { ...options, timing: true });
  const timing = mesh?.timing;
  if (mesh) delete mesh.timing;
  return { mesh, cached: timing?.cached ?? null, replayed: timing ? Object.keys(timing.steps).length : null };
}
const same = (actual, features, what = '') => assert.deepEqual(actual, fresh(features), what);
// Counts each primitive builder call by feature id (the independent cold evaluations are not counted).
function counting() {
  const originals = { box: kernel.BUILDERS.box, cylinder: kernel.BUILDERS.cylinder };
  const builds = new Map();
  for (const type of Object.keys(originals)) kernel.BUILDERS[type] = (feature, ...rest) => { if (!paused) builds.set(feature.id, (builds.get(feature.id) ?? 0) + 1); return originals[type](feature, ...rest); };
  return { take() { const row = Object.fromEntries(builds); builds.clear(); return row; }, restore() { Object.assign(kernel.BUILDERS, originals); } };
}
const lengths = (evaluator, filter = () => true) => evaluator.retainedDetail().checkpoints.filter(filter).map((checkpoint) => checkpoint.length).sort((a, b) => a - b);

test('step keys leave out names and expressions, except an asset\'s name, which names its bodies', () => {
  const cylinder = hole(0);
  assert.equal(kernel.stepKey({ ...cylinder, name: 'Bolt hole' }), kernel.stepKey(cylinder));
  assert.equal(kernel.stepKey({ ...cylinder, expressions: { diameter: 'd' } }), kernel.stepKey(cylinder));
  assert.notEqual(kernel.stepKey({ ...cylinder, diameter: 5 }), kernel.stepKey(cylinder));
  const mesh = { id: 'f9', type: 'mesh', name: 'Scan', vertices: cubeTriangles(4).flat(2), triangles: Array.from({ length: 36 }, (_, i) => i), groupAngle: 30 };
  assert.notEqual(kernel.stepKey({ ...mesh, name: 'Scan 2' }), kernel.stepKey(mesh));
  // A moved sketch's earlier version (`before`) is keyed the same way.
  const sketch = { id: 's', type: 'sketch', name: 'A', before: { id: 's', type: 'sketch', name: 'B', expressions: {} } };
  assert.equal(kernel.stepKey(sketch), kernel.stepKey({ id: 's', type: 'sketch', before: { id: 's', type: 'sketch' } }));
});

test('a rename reuses everything; a renamed imported mesh or solid still reports its new body name', () => {
  const evaluator = kernel.createDocumentEvaluator({ rungMs: Infinity, rungSteps: 4, rungMinMs: 0 });
  const solid = makeBox([200, 0, 0], [210, 10, 10]);
  const imported = { id: 'f6', type: 'import', name: 'Bracket', geometry: [solid.serialize()], source: { format: 'STEP' } };
  solid.delete();
  const scan = { id: 'f7', type: 'mesh', name: 'Scan', vertices: cubeTriangles(6, [-30, 0, 0]).flat(2), triangles: Array.from({ length: 36 }, (_, i) => i), groupAngle: 30 };
  const document = [plate, ...holes(3), imported, scan];
  try {
    same(timed(evaluator, document).mesh, document);
    const renamed = document.with(1, { ...document[1], name: 'First hole' });
    const again = timed(evaluator, renamed);
    assert.deepEqual([again.cached, again.replayed], [document.length, 0], 'renaming a modeling step replays nothing');
    same(again.mesh, renamed);
    for (const [index, name] of [[4, 'Bracket v2'], [5, 'Scan v2']]) {
      const asset = renamed.with(index, { ...renamed[index], name });
      const result = timed(evaluator, asset);
      assert.equal(result.cached, index, 'an asset\'s name is part of what it builds');
      same(result.mesh, asset);
      assert.equal(result.mesh.bodies.find((body) => body.id === renamed[index].id).name, name);
    }
  } finally { evaluator.dispose(); }
});

test('marker moves in both directions resume from the nearest rung and equal a cold evaluation', () => {
  const evaluator = kernel.createDocumentEvaluator(LADDER);
  const document = [plate, ...holes(13)];
  try {
    const open = timed(evaluator, document);
    same(open.mesh, document);
    assert.deepEqual(lengths(evaluator, (checkpoint) => checkpoint.rung), [3, 6, 9, 12]);
    for (let n = document.length - 1; n >= 1; n--) {
      const result = timed(evaluator, document.slice(0, n));
      same(result.mesh, document.slice(0, n), `marker at ${n}`);
      assert.ok(result.replayed <= 2, `marker back to ${n} replays ${result.replayed} steps`);
    }
    for (let n = 2; n <= document.length; n++) {
      const result = timed(evaluator, document.slice(0, n));
      same(result.mesh, document.slice(0, n), `marker at ${n}`);
      assert.ok(result.replayed <= 1, `marker forward to ${n} replays ${result.replayed} steps`);
    }
  } finally { evaluator.dispose(); }
});

test('suppress, unsuppress, delete, an early edit and Undo/Redo resume from a rung or a retained result', () => {
  const evaluator = kernel.createDocumentEvaluator(LADDER);
  const document = [plate, ...holes(13)];
  const without = (index) => document.filter((_, i) => i !== index);
  const edited = document.with(8, { ...document[8], diameter: 6 });
  try {
    same(timed(evaluator, document).mesh, document);
    const steps = [
      [without(10), 9], // suppress step 11: resumes from the rung at 9
      [document, 14], // unsuppress: the result before is retained
      [without(4), 3], // delete step 5
      [document, 14], // Undo
      [edited, 6], // an edit of step 9
      [document, 14], // Undo
      [edited, 14], // Redo
      [without(1), 0], // suppress step 2: only the first step is shared, and no checkpoint holds it alone
      [document, 14],
    ];
    for (const [features, cached] of steps) {
      const result = timed(evaluator, features);
      same(result.mesh, features);
      assert.equal(result.cached, cached, `${features.length} steps resume after ${cached}`);
    }
  } finally { evaluator.dispose(); }
});

test('the editor: Undo of an early edit, suppress and re-opening an early step reuse the ladder, with exact results', async () => {
  const evaluator = kernel.createDocumentEvaluator(LADDER);
  const log = [];
  const editor = createEditor({
    evaluate(features, options) {
      try {
        const mesh = evaluator.evaluate(structuredClone(features), { ...options, timing: true });
        if (mesh?.timing) { log.push({ cached: mesh.timing.cached, replayed: Object.keys(mesh.timing.steps).length, preview: Boolean(options?.preview) }); delete mesh.timing; }
        return Promise.resolve(mesh);
      } catch (error) { return Promise.reject(error); }
    },
    endSession(id) { evaluator.endSession(id); },
    cancel() {},
  });
  const document = [plate, ...holes(11)];
  try {
    assert.equal((await editor.load({ features: document })).ok, true);
    same(editor.state.mesh, document);
    log.length = 0;
    // Edit step 8 (index 7): the first preview starts from the rung at 6.
    assert.ok(editor.begin(null, 7));
    assert.ok(await editor.preview({ ...editor.state.draft, diameter: 5 }));
    assert.equal(log.at(-1).cached, 6);
    assert.ok(await editor.preview({ ...editor.state.draft, diameter: 5.5 }));
    assert.equal(log.at(-1).cached, 7, 'later previews start from the session input');
    assert.ok(await editor.apply({ ...editor.state.draft, diameter: 5.5 }));
    const changed = document.with(7, { ...document[7], diameter: 5.5 });
    same(editor.state.mesh, changed);
    assert.ok(await editor.undo());
    same(editor.state.mesh, document);
    assert.equal(log.at(-1).cached, document.length, 'Undo of the edit finds the result before it');
    assert.ok(await editor.redo());
    same(editor.state.mesh, changed);
    assert.ok(await editor.setFeatureSuppressed(10, true));
    same(editor.state.mesh, changed.filter((_, i) => i !== 10));
    // The edited document was built by previews (they take no rungs), so the rung at 6, before the edit, is the nearest.
    assert.equal(log.at(-1).cached, 6);
    assert.ok(await editor.setFeatureSuppressed(10, false));
    same(editor.state.mesh, changed);
    assert.equal(log.at(-1).cached, document.length);
    assert.ok(await editor.renameFeature(0, 'Plate'));
    assert.deepEqual([log.at(-1).cached, log.at(-1).replayed], [document.length, 0]);
    same(editor.state.mesh, changed);
  } finally { evaluator.dispose(); }
});

test('the accepted result stays pinned through any number of previews; Inspect and Export of it replay nothing', async () => {
  const evaluator = kernel.createDocumentEvaluator({ retainedCount: 0 });
  const count = counting();
  const document = [plate, ...holes(4)];
  try {
    evaluator.evaluate(resolveFeatures(document), { accepted: true });
    for (let i = 0; i < 6; i++) evaluator.evaluate(resolveFeatures(document.with(2, { ...document[2], diameter: 3 + i / 4 })), { preview: true, session: { id: 'e1', before: 'f3' } });
    count.take();
    const measured = evaluator.inspect(resolveFeatures(document), { op: 'topology' });
    assert.ok(measured);
    const exported = evaluator.evaluate(resolveFeatures(document), { export: { tolerance: 0.1, angularTolerance: 0.3 } });
    assert.ok(exported.triangles.length > 0);
    assert.deepEqual(count.take(), {}, 'nothing was built again');
    // The next accepted document takes over the pin; the old one is then only one of the retained results.
    evaluator.endSession('e1');
    const next = document.with(2, { ...document[2], diameter: 3.5 });
    evaluator.evaluate(resolveFeatures(next), { accepted: true });
    assert.deepEqual(evaluator.retainedDetail().checkpoints.filter((checkpoint) => checkpoint.roles.includes('accepted')).map((checkpoint) => checkpoint.length), [next.length]);
    // Inspect of a document that is not cached replays from the longest retained prefix, keeping nothing.
    const retained = evaluator.retained();
    const other = [...next, hole(4)];
    const reference = kernel.createDocumentEvaluator();
    paused = true;
    let expected;
    try { expected = reference.inspect(resolveFeatures(other), { op: 'topology' }); } finally { paused = false; reference.dispose(); }
    count.take();
    assert.deepEqual(evaluator.inspect(resolveFeatures(other), { op: 'topology' }), expected);
    assert.deepEqual(count.take(), { f6: 1 }, 'only the step after the accepted document was built');
    assert.deepEqual(evaluator.retained(), retained);
  } finally { count.restore(); evaluator.dispose(); }
});

test('a failed step keeps the bodies before it: the retry and the next attempt start there, and no result is published', () => {
  const evaluator = kernel.createDocumentEvaluator();
  const count = counting();
  const document = [plate, ...holes(5)];
  const broken = document.with(4, { ...document[4], operation: 'join', u: 400 });
  try {
    same(evaluator.evaluate(resolveFeatures(document)), document);
    count.take();
    const results = () => evaluator.retainedDetail().checkpoints.filter((checkpoint) => checkpoint.result).length;
    const before = results();
    assert.throws(() => evaluator.evaluate(resolveFeatures(broken)), /Join needs/);
    assert.ok(lengths(evaluator).includes(4), 'the failed step\'s input is retained');
    assert.equal(results(), before, 'no result is published');
    count.take();
    // The editor's retry leaves the failed step out.
    const retry = broken.filter((_, i) => i !== 4);
    same(evaluator.evaluate(resolveFeatures(retry)), retry);
    assert.deepEqual(count.take(), { f6: 1 }, 'only the step after the failed one replays');
    // The user's next value for that step starts from its input too.
    const fixed = document.with(4, { ...document[4], u: 50 });
    same(evaluator.evaluate(resolveFeatures(fixed)), fixed);
    assert.deepEqual(count.take(), { f5: 1, f6: 1 });
    // A failure never replaces the complete result: the original document is still retained.
    same(evaluator.evaluate(resolveFeatures(document)), document);
    assert.deepEqual(count.take(), {});
    // A failure at the first step keeps nothing.
    assert.throws(() => evaluator.evaluate(resolveFeatures([{ ...plate, length: 0 }, ...holes(2)])), /non-zero|OCCT/);
    assert.ok(!lengths(evaluator).includes(0) || lengths(evaluator).filter((n) => n === 0).length <= 1);
  } finally { count.restore(); evaluator.dispose(); }
});

test('eviction keeps the bounds and releases the shapes; evaluating again afterwards is exact', () => {
  const evaluator = kernel.createDocumentEvaluator({ ...LADDER, retainedCount: 2, rungCount: 3 });
  const document = [plate, ...holes(13)];
  try {
    for (let n = document.length; n >= 1; n -= 2) {
      same(evaluator.evaluate(resolveFeatures(document.slice(0, n))), document.slice(0, n));
      const detail = evaluator.retainedDetail();
      const unpinned = detail.checkpoints.filter((checkpoint) => !checkpoint.roles.length);
      assert.ok(unpinned.filter((checkpoint) => checkpoint.rung).length <= 3, JSON.stringify(detail));
      assert.ok(unpinned.filter((checkpoint) => !checkpoint.rung).length <= 2, JSON.stringify(detail));
    }
    for (let n = 1; n <= document.length; n += 3) same(evaluator.evaluate(resolveFeatures(document.slice(0, n))), document.slice(0, n));
    // A memory bound below what one result holds keeps only the pinned checkpoints.
    const tight = kernel.createDocumentEvaluator({ ...LADDER, retainedBytes: 1 });
    try {
      for (const n of [14, 10, 6, 12]) same(tight.evaluate(resolveFeatures(document.slice(0, n))), document.slice(0, n));
      assert.ok(tight.retainedDetail().checkpoints.every((checkpoint) => checkpoint.roles.length), 'only pinned checkpoints remain');
      assert.ok(tight.retainedDetail().bytes > 0);
    } finally { tight.dispose(); }
  } finally { evaluator.dispose(); }
  // After dispose nothing is retained and the evaluator still works.
  assert.deepEqual(evaluator.retained(), { checkpoints: [], session: null });
  same(evaluator.evaluate(resolveFeatures(document)), document);
  evaluator.dispose();
});

// ---- Patterns ----------------------------------------------------------------------------------------------------------------------
const block = { id: 'b1', type: 'box', operation: 'new', placement: { origin: 'XY' }, u: 0, v: 0, length: 80, width: 40, height: 10 };
const pocket = (id, u, v, rest = {}) => ({ id, type: 'cylinder', operation: 'cut', placement: { origin: 'XY' }, u, v, diameter: 3, height: 20, ...rest });
const rectangular = (id, objectType, objects, spacing, count = 3, origin = 'X') => ({ id, type: 'pattern', kind: 'rectangular', objectType, objects, directions: [{ reference: { origin }, count, spacing }] });
// Two Features patterns, the second of a step after the first (each in turn would have replayed every step before it), with other
// steps between and after them; a body pattern and a later Move that carries a source's body.
function patternDocument(count = 30) {
  const features = [block, pocket('c1', 5, 5)];
  for (let i = 0; features.length < count - 6; i++) features.push(pocket(`h${i}`, 10 + (i % 8) * 8, 26 + Math.floor(i / 8) * 5));
  features.push(rectangular('p1', 'features', ['c1'], 10));
  features.push(pocket('c2', 5, 18, { diameter: 2 }));
  features.push(rectangular('p2', 'features', ['c2'], 12, 4));
  features.push({ id: 'k1', type: 'box', operation: 'new', placement: { origin: 'XY' }, u: 0, v: 50, length: 4, width: 4, height: 4 });
  features.push(rectangular('p3', 'bodies', ['k1'], 10));
  features.push({ id: 'm1', type: 'move', bodies: ['k1'], t: [0, 5, 0], r: [0, 0, 0], pivot: [0, 0, 0] });
  return features;
}

test('Features patterns build their tools once from the replay, chained ones too, and resumed evaluations stay exact', () => {
  const count = counting();
  const document = patternDocument();
  try {
    const cold = fresh(document);
    count.take();
    const evaluator = kernel.createDocumentEvaluator(LADDER);
    try {
      same(evaluator.evaluate(resolveFeatures(document)), document);
      const builds = count.take();
      assert.equal(builds.b1, 1, 'the first step is built once, not again for each pattern');
      assert.equal(builds.h0, 1);
      assert.equal(builds.c1, 2, 'the source step: its own cut and its tool for the pattern');
      assert.equal(builds.c2, 2);
      assert.ok(cold.volume < 80 * 40 * 10);
      const p1 = document.findIndex((feature) => feature.id === 'p1');
      // Marker moves around and between the patterns, both ways, resume from rungs past the sources.
      for (const n of [document.length - 1, p1 + 2, p1 + 1, p1, p1 - 1, p1 + 3, document.length]) {
        const result = timed(evaluator, document.slice(0, n));
        same(result.mesh, document.slice(0, n), `marker at ${n}`);
      }
      // An edit after the source step, before the pattern: the pattern resumes from a checkpoint after the source.
      const edited = document.with(p1 - 1, { ...document[p1 - 1], diameter: 2.5 });
      const result = timed(evaluator, edited);
      assert.ok(result.cached > 2, `resumed after the source step (${result.cached})`);
      same(result.mesh, edited);
      // A pattern added later, of a step already inside a checkpoint made without it, is still exact.
      const added = [...document, rectangular('p4', 'features', ['h0'], 2, 2, 'Y')];
      same(timed(evaluator, added).mesh, added);
      same(timed(evaluator, added.with(5, { ...added[5], name: 'renamed' })).mesh, added);
    } finally { evaluator.dispose(); }
    // Mirror of features (through YZ: the block spans both sides), as a source of a Features pattern too, through checkpoints.
    const centred = [{ ...block, u: -40 }, pocket('c2', 5, 18), pocket('d1', 20, 30), pocket('d2', 30, 30), pocket('d3', -20, 30),
      { id: 'mi', type: 'mirror', objectType: 'features', objects: ['c2'], plane: { kind: 'plane', ref: { origin: 'YZ' } } }, pocket('d4', -30, 30),
      rectangular('p5', 'features', ['mi'], 6, 2, 'Y'), pocket('d5', 0, 5)];
    const mirrors = kernel.createDocumentEvaluator(LADDER);
    try {
      same(mirrors.evaluate(resolveFeatures(centred)), centred);
      for (const features of [centred.slice(0, 7), centred.with(6, { ...centred[6], diameter: 2 }), centred.with(4, { ...centred[4], u: -25 }), centred]) {
        const result = timed(mirrors, features);
        same(result.mesh, features);
      }
    } finally { mirrors.dispose(); }
  } finally { count.restore(); }
});

test('a Move between a source and its Features pattern carries the recorded tools, also when resumed past both', () => {
  const lone = { id: 'n1', type: 'box', operation: 'new', placement: { origin: 'XY' }, u: 0, v: 0, length: 6, width: 6, height: 6 };
  const join = { id: 'n2', type: 'box', operation: 'join', placement: { origin: 'XY' }, u: 2, v: 2, length: 2, width: 2, height: 9 };
  const move = { id: 'n3', type: 'move', bodies: ['n1'], t: [10, 0, 0], r: [0, 0, 15], pivot: [0, 0, 0] };
  const pattern = rectangular('n5', 'features', ['n2'], 0.5, 2, 'Z');
  const document = [lone, join, move, { id: 'n4', type: 'box', operation: 'new', placement: { origin: 'XY' }, u: 40, v: 0, length: 3, width: 3, height: 3 }, pattern];
  const evaluator = kernel.createDocumentEvaluator({ ...LADDER, rungSteps: 1 });
  try {
    same(evaluator.evaluate(resolveFeatures(document)), document);
    same(evaluator.evaluate(resolveFeatures(document.slice(0, 4))), document.slice(0, 4));
    const wider = document.with(4, { ...pattern, directions: [{ ...pattern.directions[0], count: 3 }] });
    const again = timed(evaluator, wider);
    assert.equal(again.cached, 4, 'the pattern resumes after the Move');
    same(again.mesh, wider);
  } finally { evaluator.dispose(); }
});

test('a pattern whose source cannot be repeated fails the same way resumed as cold', () => {
  const evaluator = kernel.createDocumentEvaluator(LADDER);
  const scale = { id: 'sc', type: 'scale', bodies: ['b1'], point: [0, 0, 0], kind: 'uniform', factor: 1.5 };
  const document = [block, scale, pocket('c1', 5, 5), pocket('c2', 15, 5), rectangular('p1', 'features', ['sc'], 10)];
  try {
    let coldError;
    try { fresh(document); } catch (error) { coldError = error; }
    assert.ok(coldError, 'the cold evaluation fails');
    const sameError = (error) => error.message === coldError.message && error.featureId === coldError.featureId;
    assert.throws(() => evaluator.evaluate(resolveFeatures(document)), sameError);
    // The second attempt resumes from the failed pattern's input, whose recorded facts hold the source's error.
    assert.ok(lengths(evaluator).includes(4));
    const count = counting();
    try {
      assert.throws(() => evaluator.evaluate(resolveFeatures(document)), sameError);
      assert.deepEqual(count.take(), {}, 'nothing before the pattern was built again');
    } finally { count.restore(); }
    same(evaluator.evaluate(resolveFeatures(document.slice(0, 4))), document.slice(0, 4));
  } finally { evaluator.dispose(); }
});

test('only the checked exact preview may supply display buffers and the accepted shape stays pinned', () => {
  const evaluator = kernel.createDocumentEvaluator({ retainedCount: 0 });
  const exchange = createDisplayExchange();
  const doc = [plate, hole(0)];
  const show = (steps, options = {}) => {
    const io = exchange({ ...options, preview: true });
    return io.finish(evaluator.evaluate(resolveFeatures(steps), io.options));
  };
  const accept = (steps, shown, options = {}) => {
    const io = exchange({ ...options, accepted: true }, shown);
    const reply = evaluator.evaluate(resolveFeatures(steps), io.options);
    const mesh = io.finish(reply);
    same(mesh, steps);
    return { mesh, reply };
  };
  try {
    const preview = show(doc);
    const { mesh, reply } = accept(doc, preview);
    assert.ok(reply.reusedDisplay);
    assert.equal(reply.vertices, undefined, 'no arrays transferred twice');
    assert.equal(mesh.vertices, preview.vertices);
    const count = counting();
    try {
      show([plate, hole(0, { diameter: 6 })]);
      count.take();
      evaluator.inspect(resolveFeatures(doc), { op: 'topology' });
      assert.deepEqual(count.take(), {}, 'accepted geometry is pinned');
    } finally { count.restore(); }
    assert.equal(accept([plate, hole(0, { diameter: 8 })], show(doc)).reply.reusedDisplay, undefined);
    const prior = show(doc);
    show(doc);
    assert.equal(accept(doc, prior).reply.reusedDisplay, undefined, 'superseded preview');
    const cancelled = { session: { id: 'old', before: 'f2' } };
    const discarded = show(doc, cancelled);
    evaluator.endSession('old');
    assert.equal(accept(doc, discarded, cancelled).reply.reusedDisplay, undefined, 'ended session');
    const editing = show(doc, { session: { id: 'e1', before: 'f2' } });
    assert.equal(accept(doc, editing, { session: { id: 'e2', before: 'f2' } }).reply.reusedDisplay, undefined);
    const moved = [...doc, { id: 'f3', type: 'move', bodies: ['f1'], t: [5, 10, 0], r: [0, 0, 25], pivot: [0, 0, 0] }];
    assert.equal(accept(moved, show(moved)).reply.reusedDisplay, undefined, 'provisional Move');
  } finally { evaluator.dispose(); }
});
