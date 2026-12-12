// Step reuse (step-reuse.js, kernel.js createDocumentEvaluator): after an edit only the steps whose own inputs changed run again,
// and every result is exactly what a fresh full rebuild gives: the same bodies in the same order, ids, volumes, faces and face names,
// edges and display records (the whole mesh, compared deeply). Documents: the project fixtures, generated multi-part assemblies and
// targeted cases for every step with cross-body effects. Edits: edit, suppress, unsuppress, delete, reorder, Undo and Redo.
import assert from 'node:assert/strict';
import { before, test } from 'node:test';
import { readFile, readdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import * as kernel from '../src/kernel.js';
import { resolveFeatures } from '../src/document.js';
import { parseProject } from '../src/project.js';
import { createEditor } from '../src/editor.js';
import { faceCenterRef, faceRefOf } from '../src/move-pick.js';
import { carryToken, stepReach, tokenOf } from '../src/step-reuse.js';
import { assemblyModel } from './assembly-model.js';
import { circleSketch, extrudeOf, rectangle } from './sketch-fixtures.js';
import { applyFaceRefresh, storedFaceName } from '../src/face-names.js';
import { makeBox } from 'replicad';
import { analyzeSketch } from '../src/sketch-profiles.js';
import { emptySketch } from '../src/sketch-model.js';
import { checkpointOf, entryOf } from '../src/geometry-cache.js';
import { readExactBodies, writeExactBodies } from '../src/brep-transfer.js';
import { shellFaceReference } from '../src/shell.js';
import { defaultThread } from '../src/thread.js';

before(async () => kernel.initializeKernel({ wasmBinary: await readFile(new URL(import.meta.resolve('replicad-opencascadejs/wasm'))) }));

const xy = { origin: 'XY' };
const BREP = { write: writeExactBodies, read: readExactBodies };
const box = (id, u, v, length, width, height, rest = {}) => ({ id, type: 'box', operation: 'new', placement: xy, u, v, length, width, height, ...rest });
const cylinder = (id, operation, u, v, diameter, height, rest = {}) => ({ id, type: 'cylinder', operation, placement: xy, u, v, diameter, height, ...rest });

// One evaluation: the mesh (without timing) or the error, the ids of the steps that ran, how many were reused or came from a checkpoint.
function run(evaluator, features, options = {}) {
  let mesh = null, error = null;
  try { mesh = evaluator.evaluate(resolveFeatures(features), { ...options, timing: true }); } catch (cause) { error = cause; }
  const timing = mesh?.timing;
  if (mesh) delete mesh.timing;
  return { mesh, error, ran: new Set(Object.keys(timing?.steps ?? {})), reused: timing?.reused ?? 0, cached: timing?.cached ?? 0 };
}
function fresh(features) {
  try { return { mesh: kernel.evaluateDocument(resolveFeatures(features)) }; } catch (error) { return { error }; }
}
// The evaluator's result of `features` must be exactly a fresh rebuild's (or fail with the same message).
function check(evaluator, features, what) {
  const got = run(evaluator, features);
  const want = fresh(features);
  if (want.error) {
    assert.ok(got.error, `${what}: a fresh rebuild fails (${want.error.message}), the evaluator did not`);
    assert.equal(got.error.message, want.error.message, what);
  } else {
    assert.ifError(got.error);
    assert.deepEqual(got.mesh, want.mesh, what);
  }
  return got;
}
const without = (features, id) => features.filter((feature) => feature.id !== id);
const changed = (features, id, changes) => features.map((feature) => (feature.id === id ? { ...feature, ...changes } : feature));

test('declarations: Booleans read what they reach, named steps what they name, anything else everything', () => {
  assert.equal(stepReach(cylinder('c', 'cut', 0, 0, 2, 2)).scope, 'box');
  assert.equal(stepReach(cylinder('c', 'new', 0, 0, 2, 2)).scope, 'ids');
  assert.equal(stepReach({ id: 'e', type: 'profile-extrude', operation: 'cut', distance: 2 }).scope, 'box');
  assert.equal(stepReach({ id: 'e', type: 'profile-extrude', operation: 'cut', extent: { type: 'all' } }).scope, 'all', 'All reads every body');
  assert.equal(stepReach({ id: 'e', type: 'extrude', operation: 'join', side2: { extent: { type: 'all' } } }).scope, 'all');
  assert.equal(stepReach({ id: 'h', type: 'hole', extent: 'distance', tap: 'simple' }).scope, 'box');
  assert.equal(stepReach({ id: 'h', type: 'hole', extent: 'all', tap: 'simple' }).scope, 'all', 'Through All measures every body');
  assert.equal(stepReach({ id: 'h', type: 'hole', extent: 'distance', tap: 'tapped' }).scope, 'all', 'a tapped hole looks in every body');
  assert.deepEqual(stepReach({ id: 'p', type: 'pattern', objectType: 'features', objects: ['c'] }), { scope: 'box', history: 'ids', moves: true, facts: true, decorate: 'pattern' });
  for (const type of ['round', 'combine', 'shell', 'thread', 'move']) assert.equal(stepReach({ id: 'x', type }).scope, 'ids', type);
  for (const type of ['mirror', 'joint', 'rigid-group', 'split', 'import', 'mesh', 'scale', 'rib', 'boundary-fill', 'sketch', 'delete-face', 'unknown']) {
    assert.deepEqual(stepReach({ id: 'x', type }), { scope: 'all', history: 'all', moves: false, facts: true, decorate: null }, type);
  }
  // A body record names one state; a copy that is the same state (a checkpoint's new handles) keeps the name, a new record does not.
  const body = { id: 'b' };
  const token = tokenOf(body);
  assert.equal(tokenOf(carryToken(body, { ...body })), token);
  assert.notEqual(tokenOf({ ...body }), tokenOf(body));
});

test('a Cut with no listed target: a body apart from the tool may change freely, one that reaches it replays the Cut', () => {
  const evaluator = kernel.createDocumentEvaluator();
  const A = box('a', 0, 0, 10, 10, 10), B = box('b', 50, 0, 10, 10, 10);
  // The cut reaches only B; a later cut only A.
  const document = [A, B, cylinder('c', 'cut', 55, 5, 4, 20), cylinder('d', 'cut', 5, 5, 2, 20), cylinder('e', 'cut', 58, 8, 1, 20)];
  try {
    check(evaluator, document, 'first');
    // A grows but stays apart from the tool of c: c and e are reused, d runs again (it cuts A).
    let result = check(evaluator, changed(document, 'a', { length: 30 }), 'A longer, still apart');
    assert.ok(!result.ran.has('c') && !result.ran.has('e') && result.ran.has('d'), `ran ${[...result.ran]}`);
    // A grows into the tool of c: c must cut A too, so it runs again; the result is a fresh rebuild's.
    result = check(evaluator, changed(document, 'a', { length: 56 }), 'A reaches the cut');
    assert.ok(result.ran.has('c'), 'the Cut that now reaches A runs again');
    assert.ok(fresh(changed(document, 'a', { length: 56 })).mesh.bodies.find((body) => body.id === 'a').volume < 56 * 100 - 2 * Math.PI, 'and cuts A');
    // Back: everything from the recordings, nothing runs.
    result = check(evaluator, document, 'back');
    assert.equal(result.ran.size, 0);
  } finally { evaluator.dispose(); }
});

// The pieces of a split body share their parent's reach box (kernel.js cut): every piece is tested, not only the first.
const slab = (id, u) => box(id, u, -1, 1, 12, 12, { operation: 'cut', placement: { origin: 'XY', offset: -1 } });
test('split pieces: a Move inserted before a later Cut carries the second piece into it, and the Cut cuts it', () => {
  const evaluator = kernel.createDocumentEvaluator();
  const A = box('a', 0, 0, 20, 10, 10), C = box('c', 100, 0, 10, 10, 10);
  const later = cylinder('k', 'cut', 105, 5, 4, 30);
  const document = [A, C, slab('s', 9), later];
  const move = (t) => ({ id: 'm', type: 'move', bodies: ['a.2'], t, r: [0, 0, 0], pivot: [0, 0, 0] });
  try {
    check(evaluator, document, 'first');
    assert.deepEqual(fresh(document).mesh.bodies.map((body) => body.id), ['a', 'a.2', 'c']);
    let result = check(evaluator, [A, C, slab('s', 9), move([90, 0, 0]), later], 'a Move inserted carries a.2 into the Cut');
    assert.ok(result.ran.has('k'), 'the Cut that now reaches a.2 runs again');
    result = check(evaluator, [A, C, slab('s', 9), move([30, 0, 0]), later], 'the Move edited: a.2 apart from the Cut again');
    assert.ok(!result.ran.has('k'), 'a.2 is apart from the tool box it was tested against: the Cut is reused');
    check(evaluator, [A, C, slab('s', 9), move([95, 0, 0]), later], 'the Move edited back into the Cut');
    check(evaluator, document, 'the Move deleted');
  } finally { evaluator.dispose(); }
});

test('split pieces: a step inserted before a Bodies pattern makes a piece coincident with a copy, and the pattern fails as cold', () => {
  const evaluator = kernel.createDocumentEvaluator();
  const C = box('c', 0, 0, 10, 10, 10), A = box('a', 110, 0, 20, 10, 10);
  const base = fresh([C, A, slab('s', 119)]).mesh;
  // The top edge at x of a body, along y.
  const edgeAt = (body, x) => {
    const edge = base.edges.find((item) => item.body === body && [item.a, item.b].every((point) => Math.abs(point[0] - x) < 1e-6 && Math.abs(point[2] - 10) < 1e-6));
    return { a: edge.a, m: edge.m, b: edge.b, d: edge.d };
  };
  const roundC = { id: 'rc', type: 'round', body: 'c', edges: [edgeAt('c', 0)], kind: 'fillet', size: 2 };
  const roundA = { id: 'ra', type: 'round', body: 'a.2', edges: [edgeAt('a.2', 130)], kind: 'fillet', size: 2 };
  // The one copy of C lands exactly where a.2 is; once a.2 has C's fillet the two are the same solid.
  const pattern = { id: 'q', type: 'pattern', kind: 'circular', objectType: 'bodies', objects: ['c'], compute: 'identical', suppressed: [], axis: { vector: [0, 0, 1], point: [65, 5, 0] }, count: 2, angle: 360 };
  try {
    check(evaluator, [C, roundC, A, slab('s', 119), pattern], 'first');
    const failed = check(evaluator, [C, roundC, A, slab('s', 119), roundA, pattern], 'a fillet inserted on a.2');
    assert.match(failed.error.message, /coincident/);
    check(evaluator, [C, roundC, A, slab('s', 119), pattern], 'the fillet deleted');
  } finally { evaluator.dispose(); }
});

// A Cut marks the pieces it leaves sound and gives them their parent's reach box (kernel.js cut). A reused step's bodies and a resumed
// checkpoint's are new handles on those shapes: they must keep both marks, or a later Cut checks them again and, with a checker that
// faults the piece, refuses what a full replay cuts. The test checker faults every solid under 1500 mm³ it is asked about.
test('reused, resumed and kept pieces keep their reach box and sound mark: a later Cut decides as a full replay does', async () => {
  const A = box('a', 0, 0, 20, 10, 10);
  const hole = (diameter) => cylinder('k', 'cut', 15, 5, diameter, 30);
  const document = [A, slab('s', 9), hole(4), box('z', 100, 0, 5, 5, 5)];
  kernel.setSoundnessCheck((shape, volume) => volume >= 1500);
  const reusing = kernel.createDocumentEvaluator();
  const resuming = kernel.createDocumentEvaluator({ stepReuse: false, rungSteps: 1, rungMinMs: 0 });
  try {
    assert.ifError(fresh(document).error);
    check(reusing, document, 'first');
    let result = check(reusing, changed(document, 'k', { diameter: 5 }), 'the hole in the piece edited');
    assert.ok(result.reused > 0 && !result.ran.has('s') && result.ran.has('k'), 'the split is reused, the hole runs on its pieces');
    check(reusing, changed(document, 'z', { height: 6 }), 'a later step edited');
    // Main's resume path: the hole runs on a checkpoint's clones of the pieces.
    run(resuming, document, { accepted: true });
    const got = run(resuming, changed(document, 'k', { diameter: 5 }), { accepted: true });
    assert.ok(got.cached >= 2 && got.ran.has('k') && !got.ran.has('s'), `resumed after the split: ${JSON.stringify({ cached: got.cached, ran: [...got.ran] })}`);
    assert.ifError(got.error);
    assert.deepEqual(got.mesh, fresh(changed(document, 'k', { diameter: 5 })).mesh);
    // Kept shapes (geometry-cache.js): the split document kept, read back into a fresh engine, the hole cut on the read-back pieces.
    const split = resolveFeatures([A, slab('s', 9)]);
    resuming.evaluate(structuredClone(split), { accepted: true });
    const source = resuming.cacheSource(split);
    let entry;
    try { entry = structuredClone(await entryOf(source, { engine: 'test-engine', brep: BREP, pause: async () => {} })); } finally { source.release(); }
    assert.ok(entry.bodies.every((item) => item.body.shapeMarks?.sound === ''), 'the pieces are kept with their marks');
    const opened = kernel.createDocumentEvaluator();
    try {
      opened.seedCheckpoint(checkpointOf(entry, BREP));
      const after = run(opened, changed(document, 'k', { diameter: 5 }), { accepted: true });
      assert.ok(after.cached === 2 && !after.ran.has('s'), 'resumed from the kept shapes');
      assert.ifError(after.error);
      assert.deepEqual(after.mesh, fresh(changed(document, 'k', { diameter: 5 })).mesh);
    } finally { opened.dispose(); }
  } finally { kernel.setSoundnessCheck(null); reusing.dispose(); resuming.dispose(); }
});

// A Fillet / Chamfer being edited (`edited`, editor.js) gets stricter checks than one rebuilt from the document (kernel.js
// roundAccepts): a recording made without them must not stand in for it. The fixture's variable fillet passes rebuilt, fails edited.
test('a round being edited always runs, so its stricter checks refuse what a recording of it kept', async () => {
  const project = parseProject(await readFile(new URL('./fixtures/rounds-each-kind-v7.foundry.json', import.meta.url), 'utf8'));
  const far = (height) => box('z', 300, 0, 10, 10, height);
  const document = (height) => [far(height), ...project.features.slice(0, 3)];
  const evaluator = kernel.createDocumentEvaluator();
  try {
    check(evaluator, document(10), 'rebuilt: the fillet is kept');
    const kept = run(evaluator, document(12));
    assert.ok(kept.reused >= 3 && !kept.ran.has('f3'), 'an unrelated earlier change reuses the fillet');
    const edited = run(evaluator, document(14), { preview: true, edited: 'f3' });
    assert.ok(edited.ran.has('f3') || edited.error, 'the edited fillet ran');
    assert.match(edited.error?.message ?? '', /an edge would be left without its blend/);
    assert.throws(() => kernel.createDocumentEvaluator({ stepReuse: false }).evaluate(resolveFeatures(document(14)), { preview: true, edited: 'f3' }), /an edge would be left without its blend/, 'as a full replay of it');
    check(evaluator, document(16), 'rebuilt again: kept');
  } finally { evaluator.dispose(); }
});

// Checkpoints too: one that holds a round being edited resumes past it only when it was built with the stricter checks (`strict`).
// A retained result or kept shapes of the rebuilt document hold the fillet unchecked: the edit runs it, and refuses.
test('a checkpoint or kept shapes holding a round being edited, built without the stricter checks, do not resume past it', async () => {
  const project = parseProject(await readFile(new URL('./fixtures/rounds-each-kind-v7.foundry.json', import.meta.url), 'utf8'));
  const document = [...project.features.slice(0, 3), box('z', 300, 0, 10, 10, 10)];
  const refused = /an edge would be left without its blend/;
  for (const stepReuse of [true, false]) {
    const evaluator = kernel.createDocumentEvaluator({ stepReuse, rungSteps: 1, rungMinMs: 0 });
    try {
      check(evaluator, document, 'rebuilt: the fillet is kept');
      const again = run(evaluator, document, { accepted: true });
      assert.ok(again.cached === document.length && again.ran.size === 0, 'the result is retained');
      for (const options of [{ preview: true, edited: 'f3' }, { accepted: true, edited: 'f3' }]) {
        const edited = run(evaluator, document, options);
        assert.match(edited.error?.message ?? '', refused, `stepReuse ${stepReuse}, ${JSON.stringify(options)}`);
        assert.ok(edited.cached <= 1, 'resumed from before the fillet at most');
      }
      check(evaluator, document, 'rebuilt again: kept');
    } finally { evaluator.dispose(); }
  }
  // Kept shapes (geometry-cache.js) of the rebuilt document, read back into a fresh engine.
  const kept = kernel.createDocumentEvaluator();
  const features = resolveFeatures(document);
  kept.evaluate(structuredClone(features), { accepted: true });
  const source = kept.cacheSource(features);
  let entry;
  try { entry = structuredClone(await entryOf(source, { engine: 'test-engine', brep: BREP, pause: async () => {} })); } finally { source.release(); kept.dispose(); }
  const opened = kernel.createDocumentEvaluator();
  try {
    opened.seedCheckpoint(checkpointOf(entry, BREP));
    assert.equal(run(opened, document).cached, document.length, 'the kept shapes cover the whole document');
    const edited = run(opened, document, { preview: true, edited: 'f3' });
    assert.match(edited.error?.message ?? '', refused);
  } finally { opened.dispose(); }
  // A checkpoint built with the stricter checks (the fixture's other fillet passes them) still resumes past the edited round.
  const passing = [...project.features.slice(3, 5), box('z', 300, 0, 10, 10, 10)];
  const strict = kernel.createDocumentEvaluator();
  try {
    const first = run(strict, passing, { preview: true, edited: 'f5' });
    assert.ifError(first.error);
    assert.ok(first.ran.has('f5'));
    const apply = run(strict, passing, { accepted: true, edited: 'f5' });
    assert.ok(apply.cached === passing.length && apply.ran.size === 0, `applying the previewed edit resumes: ${JSON.stringify({ cached: apply.cached, ran: [...apply.ran] })}`);
    assert.deepEqual(apply.mesh, fresh(passing).mesh);
  } finally { strict.dispose(); }
});

// The other direction: a round recorded while edited may stand in for it rebuilt. The stricter checks only refuse; a round they
// pass is built exactly as without them, so its recording is what a plain replay makes.
test('a round recorded while edited is reused once it is no longer edited, exactly as a plain replay', async () => {
  const project = parseProject(await readFile(new URL('./fixtures/rounds-each-kind-v7.foundry.json', import.meta.url), 'utf8'));
  const far = (height) => box('z', 300, 0, 10, 10, height);
  const document = (height, size = 2) => [far(height), ...changed(project.features.slice(3, 5), 'f5', { size })];
  for (const preview of [true, false]) {
    const evaluator = kernel.createDocumentEvaluator();
    try {
      const edited = run(evaluator, document(10, 1.5), { preview, edited: 'f5' });
      assert.ifError(edited.error);
      assert.ok(edited.ran.has('f5'), 'the edited fillet ran');
      assert.deepEqual(edited.mesh, fresh(document(10, 1.5)).mesh, 'and passed: as a plain replay');
      const rebuilt = check(evaluator, document(12, 1.5), `preview ${preview}: no longer edited`);
      assert.ok(!rebuilt.ran.has('f5') && rebuilt.reused >= 2, 'the recording made while edited is reused');
    } finally { evaluator.dispose(); }
  }
});

// A refused recording (the safety net: here two input bodies share an id, which the watcher cannot tell apart) leaves the step's
// result as it ran, and a body it made gets a token of its own: the evaluation succeeds and is exactly a full replay.
test('a refused recording of a step that makes a body: the evaluation succeeds, exactly as a full replay', () => {
  const twins = [box('a', 0, 0, 10, 10, 10), box('a', 30, 0, 10, 10, 10)];
  const document = (height) => [...twins, box('z', 60, 0, 10, 10, height), cylinder('k', 'cut', 65, 5, 2, 30)];
  const evaluator = kernel.createDocumentEvaluator();
  try {
    const first = check(evaluator, document(10), 'first');
    assert.ifError(first.error);
    assert.ok(evaluator.retainedDetail().steps.refused > 0, 'the steps after the twins were refused');
    check(evaluator, document(12), 'the made body edited');
    check(evaluator, document(10), 'and back');
  } finally { evaluator.dispose(); }
});

test('a body the Cut reached but left whole is read: changing it replays the Cut', () => {
  const evaluator = kernel.createDocumentEvaluator();
  // The cutter's reach box overlaps A's but the cutter misses A's material; it cuts the corner of B.
  const A = box('a', 0, 0, 10, 10, 5), B = box('b', 11, 11, 9, 9, 5);
  const document = [A, B, cylinder('c', 'cut', 11.5, 11.5, 4, 20), box('z', 100, 0, 5, 5, 5)];
  try {
    check(evaluator, document, 'first');
    const result = check(evaluator, changed(document, 'a', { height: 8 }), 'A taller');
    assert.ok(result.ran.has('c'), 'A was reached by the Cut (box test), so the Cut runs again');
    assert.ok(!result.ran.has('z'), 'a step that reads nothing of A is reused');
  } finally { evaluator.dispose(); }
});

// Named face references (face-names.js): the replay brings a step's reference up to date before the step, reused or not, so a step
// whose face moved is keyed (and run) as its brought-up-to-date self; what it reports (mesh.faceRefresh) is a full replay's.
test('a sketch on a named face that an earlier edit moved is brought up to date and runs; unrelated steps are reused', () => {
  const profiles = (sketch) => analyzeSketch(sketch).profiles.map((profile) => profile.key);
  const base = (distance) => { const sketch = rectangle(20, 10, { id: 'f1' }); return [sketch, { id: 'f2', type: 'profile-extrude', sketch: 'f1', profiles: profiles(sketch), operation: 'new', distance }]; };
  const top = fresh(base(10)).mesh.faces.find((face) => JSON.stringify(face.name?.faces) === '["f2:end"]');
  const boss = { ...circleSketch(3, [10, 5], { id: 'f3' }), placement: { frame: top.plane, name: storedFaceName(top.name, top.body) } };
  const rest = (height) => [boss, { id: 'f4', type: 'profile-extrude', sketch: 'f3', profiles: profiles(boss), operation: 'join', distance: 5 }, box('z', 100, 0, 10, 10, height), cylinder('zc', 'cut', 105, 5, 3, 30)];
  const evaluator = kernel.createDocumentEvaluator();
  try {
    check(evaluator, [...base(10), ...rest(10)], 'first');
    const moved = [...base(14), ...rest(10)];
    const result = check(evaluator, moved, 'the face under the sketch moved');
    assert.ok(result.mesh.faceRefresh?.f3, 'the sketch was brought up to date');
    assert.ok(result.ran.has('f3') && result.ran.has('f4') && !result.ran.has('zc') && result.reused >= 2, `ran ${[...result.ran]}, reused ${result.reused}`);
    const stored = applyFaceRefresh(moved, result.mesh.faceRefresh);
    const again = check(evaluator, stored, 'the brought-up-to-date recipe');
    assert.equal(again.mesh.faceRefresh, undefined);
    check(evaluator, [...stored.slice(0, 4), ...rest(12).slice(2)], 'a later step edited');
    check(evaluator, [...base(8), ...stored.slice(2, 4), ...rest(12).slice(2)], 'the face moved again');
  } finally { evaluator.dispose(); }
});

test('Combine, Move of several bodies, joints and Mirror follow exactly the bodies they read', () => {
  const evaluator = kernel.createDocumentEvaluator();
  const A = box('a', 0, 0, 10, 10, 10), B = box('b', 5, 5, 10, 10, 10), C = box('c', 50, 0, 10, 10, 10), D = box('d', 80, 0, 10, 10, 10);
  const combine = { id: 'k', type: 'combine', target: 'a', tools: ['b'], operation: 'join', keep: false };
  const move = { id: 'm', type: 'move', bodies: ['a', 'c'], t: [0, 30, 0], r: [0, 0, 15], pivot: [0, 0, 0] };
  const mirror = { id: 'r', type: 'mirror', objectType: 'bodies', objects: ['d'], plane: { kind: 'plane', ref: { origin: 'YZ' } }, operation: 'new' };
  const document = [A, B, C, D, combine, move, mirror, cylinder('h', 'cut', 85, 5, 2, 20)];
  try {
    check(evaluator, document, 'first');
    let result = check(evaluator, changed(document, 'b', { width: 12 }), 'B (a Combine tool) changes');
    assert.ok(result.ran.has('k') && result.ran.has('m'), 'the Combine and the Move of its result run again');
    assert.ok(result.ran.has('r'), 'Mirror declares no reach: it runs again after any change');
    result = check(evaluator, changed(document, 'd', { height: 12 }), 'D (mirrored) changes');
    assert.ok(!result.ran.has('k') && !result.ran.has('m') && result.ran.has('r') && result.ran.has('h'));
    result = check(evaluator, changed(document, 'c', { height: 14 }), 'C (moved) changes');
    assert.ok(!result.ran.has('k') && result.ran.has('m'));
    check(evaluator, without(document, 'k'), 'the Combine suppressed');
    check(evaluator, [A, B, C, D, move, combine, mirror], 'Combine and Move reordered');
  } finally { evaluator.dispose(); }
});

test('Features and Bodies patterns are reused when what they repeat and reach is unchanged, replayed otherwise', () => {
  const evaluator = kernel.createDocumentEvaluator();
  const disc = cylinder('d', 'new', 0, 0, 60, 8), source = cylinder('s', 'cut', 25, 0, 3, 10);
  const features = { id: 'p', type: 'pattern', kind: 'circular', objectType: 'features', objects: ['s'], compute: 'identical', suppressed: [], axis: { vector: [0, 0, 1], point: [0, 0, 0] }, count: 12, angle: 360 };
  const peg = box('g', 100, 0, 4, 4, 4);
  const bodies = { id: 'q', type: 'pattern', kind: 'circular', objectType: 'bodies', objects: ['g'], compute: 'identical', suppressed: [], axis: { vector: [0, 0, 1], point: [80, 0, 0] }, count: 4, angle: 360 };
  const far = box('f', -200, 0, 10, 10, 10);
  // A Move after the source carries its tools; a later hole cuts the far block.
  const document = [far, disc, source, peg, features, bodies, cylinder('h', 'cut', -195, 5, 2, 20)];
  try {
    check(evaluator, document, 'first');
    let result = check(evaluator, changed(document, 'f', { width: 12 }), 'the far block changes');
    assert.ok(!result.ran.has('p') && !result.ran.has('q') && result.ran.has('h'), `ran ${[...result.ran]}`);
    result = check(evaluator, changed(document, 's', { diameter: 3.5 }), 'the pattern source changes');
    assert.ok(result.ran.has('p') && !result.ran.has('q'));
    result = check(evaluator, changed(document, 'g', { height: 6 }), 'the patterned body changes');
    assert.ok(result.ran.has('q') && !result.ran.has('p'));
    // The far block moved into the reach of the Features pattern: it runs again (and cuts nothing more, exactly as cold).
    result = check(evaluator, changed(document, 'f', { u: -40 }), 'the far block inside the pattern reach');
    check(evaluator, [far, disc, source, { id: 'mv', type: 'move', bodies: ['d'], t: [0, 0, 5], r: [0, 0, 0], pivot: [0, 0, 0] }, peg, features, bodies], 'a Move carries the source tools');
    check(evaluator, without(document, 's'), 'the source deleted: the pattern fails as cold');
    check(evaluator, document, 'back');
    check(evaluator, [disc, source, peg, features, bodies, far, cylinder('h', 'cut', -195, 5, 2, 20)], 'reordered');
  } finally { evaluator.dispose(); }
});

test('a step that fails after an early edit fails exactly as cold; the steps after it are reused once it is fixed', () => {
  const evaluator = kernel.createDocumentEvaluator();
  const A = box('a', 0, 0, 10, 10, 10), B = box('b', 40, 0, 10, 10, 10);
  const joinA = cylinder('j', 'join', 12, 5, 6, 4);
  const document = [A, B, joinA, cylinder('c', 'cut', 45, 5, 2, 20), cylinder('e', 'cut', 3, 3, 1, 20)];
  try {
    check(evaluator, document, 'first');
    // A shorter: the join no longer touches any body; the steps after it never run.
    const broken = changed(document, 'a', { length: 5 });
    const failed = check(evaluator, broken, 'the join fails');
    assert.match(failed.error.message, /Join needs/);
    // The failed step moved back onto A: it runs, the cut of B after it is reused, the cut of A runs.
    const fixed = check(evaluator, changed(broken, 'j', { u: 7 }), 'the join fixed');
    assert.ok(fixed.ran.has('j') && !fixed.ran.has('c') && fixed.ran.has('e'), `ran ${[...fixed.ran]}`);
    // Without the failed step (A's record no longer carries the Join's lineage, which every later step reads): exact.
    check(evaluator, without(broken, 'j'), 'the retry without the failed step');
  } finally { evaluator.dispose(); }
});

test('joints read every body: they run again after any change, and stay exact', () => {
  const evaluator = kernel.createDocumentEvaluator();
  const A = box('f1', 0, 0, 30, 20, 10), B = box('f2', 50, 0, 20, 20, 10), C = box('f9', 200, 0, 5, 5, 5);
  const base = fresh([A, B]).mesh;
  const snap = (body, center) => {
    const face = base.faces.find((item) => item.body === body && item.center && item.center.every((value, axis) => Math.abs(value - center[axis]) < 1e-6));
    return { kind: 'snap', point: faceCenterRef(base, face), axis: faceRefOf(base, face) };
  };
  const joint = { id: 'f3', type: 'joint', motion: 'rigid', components: ['a', 'b'], bodies: ['f1', 'f2'], bodies1: ['f1'], origin1: snap('f1', [15, 10, 0]), origin2: snap('f2', [60, 10, 10]) };
  const document = [A, B, C, joint, cylinder('h', 'cut', 202, 2, 1, 20)];
  try {
    check(evaluator, document, 'first');
    const result = check(evaluator, changed(document, 'f9', { height: 7 }), 'an unrelated body changes');
    assert.ok(result.ran.has('f3') && result.ran.has('h'));
    check(evaluator, changed(document, 'f2', { height: 12 }), 'the body the joint lands on changes');
  } finally { evaluator.dispose(); }
});

test('inserting a step: a new body or a Move into a later Cut\'s reach makes the Cut run, anything else is reused', () => {
  const evaluator = kernel.createDocumentEvaluator();
  const A = box('a', 0, 0, 10, 10, 10), B = box('b', 50, 0, 10, 10, 10), C = box('c', 100, 0, 10, 10, 10);
  const cutB = cylinder('k', 'cut', 55, 5, 4, 30), cutC = cylinder('l', 'cut', 105, 5, 2, 30);
  const document = [A, B, C, cutB, cutC];
  try {
    check(evaluator, document, 'first');
    // A new body changes the body list every later step reads (ids, order): the steps after it run again, exactly.
    let result = check(evaluator, [A, B, C, box('n', 200, 0, 5, 5, 5), cutB, cutC], 'a body inserted far from every Cut');
    assert.ok(result.ran.has('k') && result.ran.has('l'), `ran ${[...result.ran]}`);
    check(evaluator, [A, B, C, box('n', 52, 2, 5, 5, 20), cutB, cutC], 'a body inserted inside the first Cut');
    // A Move of a body no Cut names, inserted before them: it now lies in the second Cut's reach.
    const move = { id: 'm', type: 'move', bodies: ['a'], t: [100, 0, 0], r: [0, 0, 0], pivot: [0, 0, 0] };
    result = check(evaluator, [A, B, C, move, cutB, cutC], 'a Move inserted into the second Cut');
    assert.ok(result.ran.has('l') && !result.ran.has('k'), `ran ${[...result.ran]}`);
    check(evaluator, [A, B, C, cutB, move, cutC], 'the Move between the Cuts');
    check(evaluator, [A, B, C, cutB, cutC, move], 'the Move after both');
    check(evaluator, document, 'back');
  } finally { evaluator.dispose(); }
});

test('Intersect: bodies it does not reach stay as they are; a body moved into it is intersected, as cold', () => {
  const evaluator = kernel.createDocumentEvaluator();
  const A = box('a', 0, 0, 10, 10, 10), B = box('b', 50, 0, 10, 10, 10);
  const meet = cylinder('i', 'intersect', 5, 5, 8, 6);
  const document = [A, B, meet, cylinder('k', 'cut', 55, 5, 2, 30)];
  try {
    check(evaluator, document, 'first');
    let result = check(evaluator, changed(document, 'b', { height: 12 }), 'B (apart from the tool) changes');
    assert.ok(!result.ran.has('i'), 'the Intersect is reused');
    result = check(evaluator, changed(document, 'a', { height: 4 }), 'A (intersected) changes');
    assert.ok(result.ran.has('i'));
    check(evaluator, [A, B, { id: 'm', type: 'move', bodies: ['b'], t: [-48, 0, 0], r: [0, 0, 0], pivot: [0, 0, 0] }, meet, cylinder('k', 'cut', 55, 5, 2, 30)], 'B moved into the Intersect');
  } finally { evaluator.dispose(); }
});

test('Join and Extrude limited to listed bodies (Objects): unlisted bodies are not read, lineage decides who takes part', () => {
  const evaluator = kernel.createDocumentEvaluator();
  const A = box('a', 0, 0, 10, 10, 20), B = box('b', 10, 0, 10, 10, 10), C = box('c', 60, 0, 10, 10, 10);
  // B's top face pushed up 5 mm, joining only B (A touches the prism's side).
  const joinB = { id: 'x', type: 'extrude', body: 'b', plane: { axis: 'z', sign: 1, offset: 10 }, pivot: [15, 5, 10], distance: 5, operation: 'join', targets: ['b'] };
  const document = [A, B, C, joinB, cylinder('k', 'cut', 65, 5, 2, 30)];
  try {
    check(evaluator, document, 'first');
    let result = check(evaluator, changed(document, 'a', { height: 25 }), 'A (touching, not listed) changes');
    assert.ok(!result.ran.has('x'), 'an unlisted body is not read: the Extrude is reused');
    result = check(evaluator, changed(document, 'b', { width: 12 }), 'B (listed) changes');
    assert.ok(result.ran.has('x'));
    check(evaluator, changed(document, 'x', { targets: ['b', 'a'] }), 'A added to Objects');
    // A split body: the piece keeps the parent's id in its lineage, so a Cut listing the parent cuts the piece too.
    const cutA = { id: 'y', type: 'extrude', body: 'a', plane: { axis: 'z', sign: 1, offset: 20 }, pivot: [5, 5, 20], distance: -5, operation: 'cut', targets: ['a'] };
    const split = [A, B, C, slab('s', 4), cutA];
    check(evaluator, split, 'a Cut listing a split body');
    check(evaluator, [A, B, C, slab('s', 4), { id: 'm', type: 'move', bodies: ['a.2'], t: [0, 0, 2], r: [0, 0, 0], pivot: [0, 0, 0] }, cutA], 'its piece moved');
    check(evaluator, changed(split, 'y', { targets: ['c'] }), 'Objects naming a body out of reach: refused as cold');
  } finally { evaluator.dispose(); }
});

test('tapped Holes look in every body: they run again after any change and keep their threads exactly', () => {
  const evaluator = kernel.createDocumentEvaluator();
  const B1 = box('b1', -20, -20, 40, 40, 20), far = box('z', 100, 0, 10, 10, 10);
  const topFace = { kind: 'face', body: 'b1', index: 5, center: [0, 0, 20], planar: true, source: { feature: 'b1', normal: '+z' } };
  const thread = { threadType: 'ISO Metric profile', size: '6 mm', designation: 'M6 × 1', modeled: false };
  const hole = { id: 'h1', type: 'hole', placement: 'point', face: topFace, point: [5, 5, 20], holeType: 'simple', tap: 'tapped', thread, extent: 'distance', depth: 10, drillPoint: 'flat' };
  const document = [B1, far, hole, cylinder('k', 'cut', 105, 5, 2, 30)];
  try {
    check(evaluator, document, 'first');
    assert.equal(fresh(document).mesh.cosmeticThreads.length, 1);
    const result = check(evaluator, changed(document, 'z', { height: 12 }), 'an unrelated body changes');
    assert.ok(result.ran.has('h1'), 'a tapped hole reads every body');
    check(evaluator, changed(document, 'b1', { height: 25 }), 'the drilled block changes');
    check(evaluator, changed(document, 'h1', { thread: { ...thread, modeled: true } }), 'a modeled thread');
    check(evaluator, changed(document, 'h1', { extent: 'all', depth: undefined, drillPoint: undefined }), 'Through All');
  } finally { evaluator.dispose(); }
});

test('imports and linked parts (with an update that replaces their bodies) read everything and stay exact', () => {
  const evaluator = kernel.createDocumentEvaluator();
  const brep = (corner, size) => { const solid = makeBox(corner, corner.map((value, axis) => value + size[axis])); try { return solid.serialize(); } finally { solid.delete(); } };
  const link = (version) => ({ kind: 'project', id: 'bracketpart0000000001', version, name: 'Bracket' });
  const plate = brep([0, 0, 0], [20, 10, 4]), rib = brep([0, 0, 4], [4, 10, 10]), longer = brep([0, 0, 0], [30, 10, 4]);
  const imported = { id: 'i1', type: 'import', name: 'Block', geometry: [brep([100, 0, 0], [10, 10, 10])], source: { format: 'STEP' } };
  const linked = { id: 'l1', type: 'import', name: 'Bracket', geometry: [plate, rib], bodyNames: ['Plate', 'Rib'], link: link(1), source: { format: 'Linked part' }, transform: { t: [0, 40, 0], r: [0, 0, 0], pivot: [0, 0, 0] } };
  const update = { id: 'l2', type: 'import', name: 'Bracket', geometry: [longer, rib], bodyNames: ['Plate', 'Rib'], link: link(2), source: { format: 'Linked part' }, targets: ['l1', 'l1.2'], transforms: [{ t: [0, 40, 0], r: [0, 0, 0], pivot: [0, 0, 0] }] };
  const A = box('a', -40, 0, 10, 10, 10);
  const document = [A, imported, linked, cylinder('k', 'cut', 105, 5, 2, 30), update, cylinder('q', 'cut', 25, 45, 2, 30)];
  try {
    const first = check(evaluator, document, 'first');
    assert.deepEqual(first.mesh.bodies.map((body) => body.id), ['a', 'i1', 'l1', 'l1.2']);
    check(evaluator, changed(document, 'a', { height: 12 }), 'a box before the imports changes');
    check(evaluator, without(document, 'l2'), 'the update suppressed');
    check(evaluator, changed(document, 'l1', { transform: { t: [0, 50, 0], r: [0, 0, 0], pivot: [0, 0, 0] } }), 'the insertion placed elsewhere');
    check(evaluator, document, 'back');
  } finally { evaluator.dispose(); }
});

test('a sketch that projects model edges follows the model: its Extrude reads the projection it names', () => {
  const evaluator = kernel.createDocumentEvaluator();
  const cyl = { id: 'f1', type: 'cylinder', operation: 'new', placement: xy, u: 10, v: 5, diameter: 8, height: 6 };
  const far = box('f5', 100, 0, 10, 10, 10);
  const rim = fresh([cyl]).mesh.selectionEdges.find((edge) => Math.abs(edge.m[2] - 6) < 1e-9 && edge.points.length > 6);
  const sketch = { ...emptySketch({ origin: 'XY' }), id: 'f2', projections: [{ id: 'j1', source: { kind: 'edge', body: 'f1', a: rim.a, m: rim.m, b: rim.b } }] };
  const adopted = { ...sketch, ...fresh([cyl, sketch]).mesh.sketchProjections.f2 };
  const [disc] = analyzeSketch(adopted).profiles;
  const document = [cyl, far, adopted, extrudeOf(adopted, [disc.key], 2, 'cut', 'f3'), cylinder('f4', 'cut', 105, 5, 2, 30)];
  try {
    check(evaluator, document, 'first');
    check(evaluator, changed(document, 'f5', { height: 12 }), 'an unrelated body changes');
    check(evaluator, changed(document, 'f1', { diameter: 7 }), 'the projected cylinder changes: the projection follows');
    check(evaluator, changed(document, 'f1', { u: 12 }), 'and moves');
    check(evaluator, document, 'back');
  } finally { evaluator.dispose(); }
});

test('the editor: a Move previewed and applied before a pattern; and an edit right after opening from kept shapes', async () => {
  const evaluator = kernel.createDocumentEvaluator();
  const editor = createEditor({
    evaluate(resolved, options) { try { return Promise.resolve(evaluator.evaluate(structuredClone(resolved), options)); } catch (error) { return Promise.reject(error); } },
    inspect: (resolved, request) => Promise.resolve(evaluator.inspect(structuredClone(resolved), request)),
    endSession(id) { evaluator.endSession(id); },
    cancel() {},
  });
  const exact = (what, state = editor.state) => {
    const shown = { ...(state.previewMesh ?? state.mesh) };
    delete shown.timing;
    assert.deepEqual(shown, fresh(state.previewMesh ? state.previewFeatures ?? state.activeFeatures : state.activeFeatures).mesh, what);
  };
  const features = assemblyModel({ parts: 3, count: 4, late: 1, patterns: 1, patternAfter: [2] });
  const at = features.findIndex((feature) => feature.id === 'd0');
  features.splice(at, 0, { id: 'mv', type: 'move', bodies: ['b1'], t: [0, 0, 0], r: [0, 0, 0], pivot: [0, 0, 0] });
  try {
    assert.ok((await editor.load({ features, metadata: {} })).ok);
    exact('open');
    const index = editor.state.features.findIndex((feature) => feature.id === 'mv');
    assert.ok(editor.begin(null, index));
    assert.ok(await editor.preview({ ...editor.state.draft, t: [0, 0, 7] }));
    const previewed = structuredClone(editor.state.previewMesh); delete previewed.timing;
    assert.ok(await editor.apply({ ...editor.state.draft, t: [0, 0, 7] }));
    exact('the Move applied');
    const applied = { ...editor.state.mesh }; delete applied.timing;
    assert.deepEqual(previewed, applied, 'the preview showed exactly what was applied');
    assert.ok(await editor.undo()); exact('undo');
    assert.ok(await editor.redo()); exact('redo');
  } finally { evaluator.dispose(); }

  // Opening from the geometry cache: the evaluator holds only the complete checkpoint, no recordings. An early edit replays from
  // there once (recording as it goes); a second edit reuses the other parts.
  const document = assemblyModel({ parts: 3, count: 4, late: 2, patternAfter: [1] });
  const resolved = resolveFeatures(document);
  const writer = kernel.createDocumentEvaluator();
  let entry;
  try {
    writer.evaluate(resolved, { accepted: true });
    const source = writer.cacheSource(resolved);
    try { entry = structuredClone(await entryOf(source, { engine: 'test-engine', brep: BREP, pause: async () => {} })); } finally { source.release(); }
  } finally { writer.dispose(); }
  const cached = kernel.createDocumentEvaluator();
  try {
    cached.seedCheckpoint(checkpointOf(entry, BREP));
    assert.equal(check(cached, document, 'opened from kept shapes').ran.size, 0, 'nothing replayed');
    check(cached, changed(document, 'c0a', { diameter: 7 }), 'an early edit');
    const second = check(cached, changed(document, 'c0a', { diameter: 7.5 }), 'a second early edit');
    assert.ok(second.reused > 0 && second.ran.size < 10, `ran ${[...second.ran]}`);
    check(cached, document, 'back');
  } finally { cached.dispose(); }
});

// Edits of one step: a dimension changed, suppressed (left out), deleted with what follows unchanged, moved one later.
function edits(features, index) {
  const feature = features[index];
  const list = [];
  for (const key of ['length', 'width', 'height', 'diameter', 'distance', 'depth', 'size']) {
    if (typeof feature[key] === 'number' && feature[key] !== 0) { list.push([`edit ${feature.id}.${key}`, changed(features, feature.id, { [key]: feature[key] * 1.1 })]); break; }
  }
  list.push([`suppress ${feature.id}`, without(features, feature.id)]);
  list.push([`unsuppress ${feature.id}`, features]);
  if (index + 1 < features.length) list.push([`move ${feature.id} one later`, [...features.slice(0, index), features[index + 1], feature, ...features.slice(index + 2)]]);
  list.push([`undo: back to the original`, features]);
  return list;
}
function equivalence(features, label, steps = 3) {
  const evaluator = kernel.createDocumentEvaluator();
  let reused = 0;
  try {
    check(evaluator, features, `${label}: first`);
    for (let index = 0; index < Math.min(steps, features.length); index++) {
      for (const [what, document] of edits(features, index)) {
        try { resolveFeatures(document); } catch { continue; } // a document the editor would not build
        reused += check(evaluator, document, `${label}: ${what}`).reused;
      }
    }
  } finally { evaluator.dispose(); }
  return reused;
}

test('every project fixture: edits, suppress, unsuppress, reorder and Undo of early steps equal a fresh rebuild', async () => {
  const directory = fileURLToPath(new URL('./fixtures/', import.meta.url));
  const names = (await readdir(directory)).filter((name) => name.endsWith('.foundry.json'));
  assert.ok(names.length >= 8);
  for (const name of names) {
    const { features } = parseProject(await readFile(directory + name, 'utf8'));
    equivalence(features, name);
  }
});

test('generated assemblies: early edits replay only the edited part, and equal a fresh rebuild', () => {
  for (const [parts, count] of [[3, 6], [5, 4]]) {
    const features = assemblyModel({ parts, count, late: 3, patternAfter: [0, parts - 1] });
    const reused = equivalence(features, `assembly ${parts}x${count}`, 4);
    assert.ok(reused > 0, 'the edits reuse steps');
  }
  // One early edit in a larger document: the steps of the other parts and the patterns are reused.
  const evaluator = kernel.createDocumentEvaluator();
  const features = assemblyModel({ parts: 8, count: 6, late: 4, patternAfter: [2, 6] });
  try {
    check(evaluator, features, 'first');
    const result = check(evaluator, changed(features, 'c0a', { diameter: 7 }), 'early hole edit');
    assert.ok(!result.ran.has('p0') && !result.ran.has('p1') && !result.ran.has('b5'), `ran ${[...result.ran]}`);
    assert.ok(result.ran.size <= 10, `only the first part's steps (and late steps on it) ran: ${[...result.ran]}`);
  } finally { evaluator.dispose(); }
});

test('the editor: edit, Undo, Redo, suppress, unsuppress, delete and parameters used by many steps stay exact', async () => {
  const evaluator = kernel.createDocumentEvaluator();
  let last = null;
  const editor = createEditor({
    evaluate(resolved, options) {
      try { const mesh = evaluator.evaluate(structuredClone(resolved), { ...options, timing: true }); last = mesh?.timing ?? mesh?.mesh?.timing ?? null; return Promise.resolve(mesh); } catch (error) { return Promise.reject(error); }
    },
    inspect: (resolved, request) => Promise.resolve(evaluator.inspect(structuredClone(resolved), request)),
    endSession(id) { evaluator.endSession(id); },
    cancel() {},
  });
  const features = assemblyModel({ parts: 4, count: 6, late: 2, patternAfter: [1] });
  // A parameter used by a step in every part.
  for (const feature of features) if (/^c\da$/.test(feature.id)) feature.expressions = { diameter: 'hole' };
  const exact = (what) => {
    const shown = { ...editor.state.mesh };
    delete shown.timing;
    assert.deepEqual(shown, fresh(editor.state.activeFeatures).mesh, what);
  };
  try {
    assert.ok((await editor.load({ features, metadata: { parameters: { user: [{ name: 'hole', unit: 'mm', expression: '6 mm' }] } } })).ok);
    exact('open');
    const index = (id) => editor.state.features.findIndex((feature) => feature.id === id);
    assert.ok(editor.begin(null, index('b0')));
    assert.ok(await editor.preview({ ...editor.state.draft, height: 11 }));
    assert.ok(last.reused > 0, 'the preview of an early edit reuses the other parts');
    exact('preview of an early edit');
    assert.ok(await editor.apply({ ...editor.state.draft, height: 11 }));
    exact('apply an early edit');
    assert.ok(await editor.undo()); exact('undo');
    assert.ok(await editor.redo()); exact('redo');
    assert.ok(await editor.setFeatureSuppressed(index('c0b'), true)); exact('suppress');
    assert.ok(await editor.setFeatureSuppressed(index('c0b'), false)); exact('unsuppress');
    assert.ok(await editor.deleteFeature(index('c1c'), { dependents: 'delete' })); exact('delete');
    assert.ok(await editor.undo()); exact('undo delete');
    assert.ok(await editor.changeParameters({ metadata: { parameters: { user: [{ name: 'hole', unit: 'mm', expression: '5 mm' }] } } }));
    exact('a parameter used by every part');
    assert.ok(editor.state.activeFeatures.filter((feature) => /^c\da$/.test(feature.id)).every((feature) => feature.diameter === 5), 'the parameter reached the steps');
    assert.ok(await editor.setTimelinePosition(10)); exact('marker back');
    assert.ok(await editor.setTimelinePosition(editor.state.features.length)); exact('marker to the end');
  } finally { evaluator.dispose(); }
});

test('recordings stay within the memory bound and release their shapes; evaluating again afterwards is exact', () => {
  // A tiny bound: recordings are evicted (stale first), the estimate stays within it whenever something can still be evicted.
  const evaluator = kernel.createDocumentEvaluator({ retainedBytes: 256 * 1024, stepCount: 20 });
  const features = assemblyModel({ parts: 4, count: 4, late: 2, patternAfter: [1] });
  try {
    check(evaluator, features, 'first');
    for (const diameter of [6.5, 7, 7.5]) check(evaluator, changed(features, 'c0a', { diameter }), `edit ${diameter}`);
    const detail = evaluator.retainedDetail();
    assert.ok(detail.steps.size <= 20, `at most stepCount recordings (${detail.steps.size})`);
    check(evaluator, features, 'back after eviction');
  } finally { evaluator.dispose(); }
  // Within one evaluation: a cold open under a bound the recordings alone would pass keeps them, with the checkpoints the
  // evaluation makes (a rung after every step here), within it after every step; the peak is measured before each trim, so it
  // can pass the bound by at most the one step just recorded.
  const bound = 64 * 6 * 1024;
  for (const limits of [{}, { rungSteps: 1, rungMinMs: 0, rungCount: 64 }]) {
    const tight = kernel.createDocumentEvaluator({ retainedBytes: bound, ...limits });
    try {
      check(tight, features, 'cold open under a tight bound');
      const { steps } = tight.retainedDetail();
      assert.ok(steps.recorded > 0 && steps.peak > 0, JSON.stringify(steps));
      assert.ok(steps.held > 0 || !limits.rungSteps, 'the checkpoints made during the evaluation count');
      assert.ok(steps.over <= steps.largest, `the recordings passed what the checkpoints left them by at most one recording (${steps.largest}): ${steps.over}`);
      assert.ok(steps.bytes <= bound);
      check(tight, changed(features, 'c0a', { diameter: 7 }), 'an edit after it');
    } finally { tight.dispose(); }
  }
  // Ending an edit session drops what its previews recorded (and nothing the model's evaluations recorded).
  const sessions = kernel.createDocumentEvaluator();
  try {
    check(sessions, features, 'the model');
    const before = sessions.retainedDetail().steps.size;
    const session = { id: 'e7', before: 'c0a' };
    for (const diameter of [6.5, 7, 7.5]) {
      const mesh = sessions.evaluate(resolveFeatures(changed(features, 'c0a', { diameter })), { preview: true, session });
      assert.deepEqual(mesh, fresh(changed(features, 'c0a', { diameter })).mesh);
    }
    assert.ok(sessions.retainedDetail().steps.size > before, 'the previews recorded the edited part');
    sessions.endSession('e7');
    assert.equal(sessions.retainedDetail().steps.size, before, 'only the model\'s recordings are left');
    check(sessions, changed(features, 'c0a', { diameter: 7 }), 'after the session');
  } finally { sessions.dispose(); }
  // Without step reuse the evaluator works as before.
  const plain = kernel.createDocumentEvaluator({ stepReuse: false });
  try {
    check(plain, features, 'no reuse: first');
    const result = check(plain, changed(features, 'c0a', { diameter: 7 }), 'no reuse: edit');
    assert.equal(result.reused, 0);
    assert.equal(plain.retainedDetail().steps, null);
  } finally { plain.dispose(); }
});

// The Booleans run on independent copies of the bodies they reach (kernel.js onCopies). Every copy is freed: one the step hands back
// unchanged (its body is handed back instead), one no result holds, and every copy of a step that is refused.
test('every copy a Boolean step works on is freed, whatever the step hands back or throws', () => {
  const alive = (shape) => { try { return Boolean(shape.wrapped); } catch { return false; } };
  const top = { axis: 'z', sign: 1, offset: 10 };
  const block = [box('b', 0, 0, 40, 40, 10), cylinder('c', 'cut', 11, 8, 6, 12)];
  // A block and a cylinder beside it: a tool at the cylinder's box corner reaches it (their boxes meet) without touching it.
  const pair = [box('a', 0, 0, 20, 20, 10), cylinder('r', 'new', 30, 10, 10, 10)];
  const cases = [
    [[...block, { id: 'e', type: 'extrude', body: 'b', plane: top, pivot: [20, 20, 10], distance: 6, operation: 'new' }], 'face Extrude new body'],
    [[...pair, box('t', 18, 2, 8, 4, 10, { operation: 'join' })], 'a Join that reaches a body it does not touch'],
    [[...pair, box('t', 15, 2, 11, 4, 10, { operation: 'cut' })], 'a Cut that takes nothing from a body it reaches'],
    [[...pair, box('t', 24, 2, 2, 4, 10, { operation: 'join' })], 'a Join that touches nothing (refused)', true],
  ];
  const left = [];
  for (const [features, what, refused = false] of cases) {
    const copies = [];
    kernel.watchCopies((copy) => copies.push(copy));
    const evaluator = kernel.createDocumentEvaluator();
    try {
      const result = check(evaluator, features, what);
      assert.equal(Boolean(result.error), refused, `${what}: ${result.error?.message ?? 'built'}`);
    } finally { evaluator.dispose(); kernel.watchCopies(null); }
    assert.ok(copies.length > 0, `${what}: the step worked on copies`);
    if (copies.some(alive)) left.push(`${what}: ${copies.filter(alive).length} of ${copies.length} copies left`);
  }
  assert.deepEqual(left, [], 'no copy is left once the evaluator is disposed');
});

// OpenCascade's Booleans may raise the tolerance of their arguments' edges in place: a face Extrude's tool shares its source face's
// edges, any Join, Cut or Intersect fuses or cuts the bodies it reaches, a Shell cuts its walls out of its body and a modeled Thread
// cuts the body's own shape. The bodies a checkpoint holds (and resumes the next evaluation from) must stay exactly as they were
// built: written losslessly before and after (tolerances included), whatever the step did, so a later document that resumes there
// (the step since edited or deleted) is still the fresh rebuild.
test('a Boolean step leaves the held bodies it starts from exactly as they were', () => {
  const top = { axis: 'z', sign: 1, offset: 10 };
  const block = [box('b', 0, 0, 40, 40, 10), cylinder('c', 'cut', 11, 8, 6, 12), box('d', 60, 0, 20, 20, 10)];
  const extrude = (rest) => ({ id: 'e', type: 'extrude', body: 'b', plane: top, pivot: [20, 20, 10], distance: 6, operation: 'join', ...rest });
  // A block with a hole and a pocket, a Move with Create Copy of it, and a face Extrude on the copy's pocket wall whose Join also
  // reaches the block the copy was made from.
  const copied = [
    box('b2', 140, 0, 40, 40, 10), cylinder('c2', 'cut', 148, 8, 6, 12),
    { id: 'x2', type: 'box', operation: 'cut', placement: { face: { feature: 'b2', normal: '+z' } }, u: 168, v: 28, length: 8, width: 8, height: -4, plane: top },
    { id: 'm', type: 'move', bodies: ['b2'], t: [11, -7, 0], r: [0, 0, 0], pivot: [0, 0, 0], copy: true },
  ];
  // A Shell (open at the top) of a block with a hole through it: its walls are cut out of the block.
  const shellable = [box('s', 0, 0, 30, 20, 15), cylinder('h', 'cut', 15, 10, 4, 40)];
  const opening = fresh(shellable).mesh.faces.find((face) => face.body === 's' && face.normal === '+z');
  const shell = { id: 'sh', type: 'shell', body: 's', faces: [shellFaceReference(opening)], direction: 'inside', insideThickness: 2, outsideThickness: 0, kind: 'sharp', tangentChain: false };
  const wall = { id: 'p', type: 'extrude', body: 'm:copy:b2', plane: { axis: 'y', sign: 1, offset: 21 }, pivot: [183, 21, 8], distance: 5, operation: 'join' };
  // A modeled Thread on a rod, and a primitive Cut and Intersect of the block.
  const rod = [cylinder('rod', 'new', 0, 0, 10, 24)];
  const outer = fresh(rod).mesh.faces.find((face) => face.body === 'rod' && face.cylinder && !face.cylinder.internal);
  const thread = { ...defaultThread(outer.cylinder), id: 'th', modeled: true, fullLength: true, reversed: false, direction: 'right', faces: [{ body: 'rod', center: [...outer.center] }] };
  const bore = cylinder('k', 'cut', 30, 30, 6, 12);
  const common = cylinder('i', 'intersect', 20, 20, 36, 6);
  const cases = [
    [block, extrude({}), 'face Extrude join'],
    [block, extrude({ distance: -3, operation: 'cut' }), 'face Extrude cut'],
    [block, extrude({ operation: 'new' }), 'face Extrude new body'],
    [block, extrude({ extraFaces: [{ body: 'd', plane: top, pivot: [70, 10, 10] }], distance: 4 }), 'face Extrude of two faces'],
    [copied, wall, 'a Join that reaches another body'],
    [shellable, shell, 'Shell of a block with a hole', { ...shell, insideThickness: 1.5 }],
    [rod, thread, 'modeled Thread', { ...thread, direction: 'left' }],
    [block, bore, 'primitive Cut', { ...bore, diameter: 7 }],
    [block, common, 'primitive Intersect', { ...common, diameter: 30 }],
  ];
  const changed = [];
  for (const [held, step, what, edited = { ...step, distance: step.distance + 1 }] of cases) {
    const evaluator = kernel.createDocumentEvaluator();
    try {
      check(evaluator, held, `${what}: before it`);
      const before = evaluator.exactBodies(resolveFeatures(held));
      assert.ok(before, `${what}: its input is held`);
      const after = check(evaluator, [...held, step], what);
      assert.equal(after.cached, held.length, `${what}: resumed from the held input`);
      // (Compared without a diff: one of these written bodies is too large for assert's.)
      if (!isDeepStrictEqual(evaluator.exactBodies(resolveFeatures(held)), before)) { changed.push(what); continue; }
      // Resuming there again (the step edited) is the fresh rebuild.
      check(evaluator, [...held, edited], `${what}, edited`);
    } finally { evaluator.dispose(); }
  }
  assert.deepEqual(changed, [], 'the held bodies are unchanged');
});

// An Extrude of sketch profiles and a face together (extrude.js isMixedExtrude): its faces' and its profiles' tools are both built
// inside one onCopies call, on the copies, so the face's tool shares no edge with the held body. Join (each tool in turn, the
// profile's reaching another body), Cut (the union of its tools), New Body and a Join refused half way (the face's tool fused, the
// profile's touching no body in Objects) each free every copy, and leave the bodies the checkpoint holds exactly as they were.
test('a mixed Extrude frees its copies and leaves the held bodies it starts from exactly as they were', () => {
  const alive = (shape) => { try { return Boolean(shape.wrapped); } catch { return false; } };
  const top = { axis: 'z', sign: 1, offset: 10 };
  // A block with a hole (its top face extruded), a second block beside it, and a sketch on XY with a rectangle across that block's edge.
  const sketch = rectangle(10, 10, { id: 'g', u: 55, v: 5 });
  const held = [box('b', 0, 0, 40, 40, 10), cylinder('c', 'cut', 11, 8, 6, 12), box('d', 60, 0, 20, 20, 10), sketch];
  const profiles = analyzeSketch(sketch).profiles.map((profile) => profile.key);
  const mixed = (rest) => ({ id: 'y', type: 'extrude', body: 'b', plane: top, pivot: [20, 20, 10], sketch: 'g', profiles, distance: 6, operation: 'join', ...rest });
  const cases = [
    [mixed({}), 'mixed Join'],
    [mixed({ operation: 'cut', distance: -3 }), 'mixed Cut'],
    [mixed({ operation: 'new' }), 'mixed New Body'],
    [mixed({ targets: ['b'] }), 'mixed Join refused (its profile touches no body in Objects)', true],
  ];
  const problems = [];
  for (const [step, what, refused = false] of cases) {
    const copies = [];
    const evaluator = kernel.createDocumentEvaluator();
    try {
      check(evaluator, held, `${what}: before it`);
      const before = evaluator.exactBodies(resolveFeatures(held));
      assert.ok(before, `${what}: its input is held`);
      kernel.watchCopies((copy) => copies.push(copy));
      let after;
      try { after = check(evaluator, [...held, step], what); } finally { kernel.watchCopies(null); }
      assert.equal(Boolean(after.error), refused, `${what}: ${after.error?.message ?? 'built'}`);
      if (refused) assert.match(after.error.message, /Join needs the new shape to touch or overlap one of the bodies in Objects/);
      else assert.equal(after.cached, held.length, `${what}: resumed from the held input`);
      assert.ok(copies.length > 0, `${what}: the step worked on copies`);
      if (copies.some(alive)) problems.push(`${what}: ${copies.filter(alive).length} of ${copies.length} copies left after the step`);
      if (!isDeepStrictEqual(evaluator.exactBodies(resolveFeatures(held)), before)) problems.push(`${what}: the held bodies changed`);
      // Resuming there again (the step edited) is the fresh rebuild.
      check(evaluator, [...held, { ...step, distance: step.distance + 1 }], `${what}, edited`);
    } finally { evaluator.dispose(); }
  }
  assert.deepEqual(problems, [], 'every copy is freed and the held bodies are unchanged');
});
