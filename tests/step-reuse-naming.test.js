// Step reuse (step-reuse.js) with the Shell and Thread names (docs/TOPOLOGY_NAMING.md): a Shell whose removed face is found by name,
// a Hole and a Fillet on faces a Shell made, a Thread on a moved cylinder, the same after opening from kept shapes, and a removed
// face that is really gone. As in tests/step-reuse.test.js, every result after every edit is compared exactly with a fresh full
// replay: the whole mesh, with the refresh patch the evaluation reports (`faceRefresh`), or the same error.
import assert from 'node:assert/strict';
import { before, test } from 'node:test';
import { readFile } from 'node:fs/promises';
import * as kernel from '../src/kernel.js';
import { resolveFeatures } from '../src/document.js';
import { analyzeSketch } from '../src/sketch-profiles.js';
import { shellFaceReference } from '../src/shell.js';
import { defaultThread, threadFaceReference } from '../src/thread.js';
import { faceObject } from '../src/extrude-options.js';
import { applyFaceRefresh } from '../src/face-names.js';
import { stepReach } from '../src/step-reuse.js';
import { checkpointOf, entryOf } from '../src/geometry-cache.js';
import { readExactBodies, writeExactBodies } from '../src/brep-transfer.js';
import { rectangle } from './sketch-fixtures.js';

before(async () => kernel.initializeKernel({ wasmBinary: await readFile(new URL(import.meta.resolve('replicad-opencascadejs/wasm'))) }));

const XY = { origin: 'XY' };
const BREP = { write: writeExactBodies, read: readExactBodies };
const profiles = (sketch) => analyzeSketch(sketch).profiles.map((profile) => profile.key);
const box = (id, u, v, length, width, height, rest = {}) => ({ id, type: 'box', operation: 'new', placement: XY, u, v, length, width, height, ...rest });

function run(evaluator, features, options = {}) {
  let mesh = null, error = null;
  try { mesh = evaluator.evaluate(resolveFeatures(features), { ...options, timing: true }); } catch (cause) { error = cause; }
  const timing = mesh?.timing;
  if (mesh) delete mesh.timing;
  return { mesh, error, ran: new Set(Object.keys(timing?.steps ?? {})), reused: timing?.reused ?? 0, cached: timing?.cached ?? 0 };
}
function fresh(features) {
  const evaluator = kernel.createDocumentEvaluator({ stepReuse: false });
  try { return { mesh: evaluator.evaluate(resolveFeatures(features)) }; } catch (error) { return { error }; } finally { evaluator.dispose(); }
}
// The evaluator's result of `features` must be exactly a fresh rebuild's (or fail with the same message).
function check(evaluator, features, what) {
  const got = run(evaluator, features);
  const want = fresh(features);
  if (want.error) {
    assert.ok(got.error, `${what}: a fresh rebuild fails (${want.error.message}), the evaluator did not`);
    assert.equal(got.error.message, want.error.message, what);
    assert.equal(got.error.featureId, want.error.featureId, what);
  } else {
    assert.ifError(got.error);
    assert.deepEqual(got.mesh, want.mesh, what);
  }
  return got;
}
const changed = (features, id, changes) => features.map((feature) => (feature.id === id ? { ...feature, ...changes } : feature));
const faceNamed = (mesh, name) => mesh.faces.find((face) => JSON.stringify(face.name?.faces) === JSON.stringify([name]));

// A block (f1, f2), a Shell of its top picked by name (f3), a Hole on the inner floor (f4) and a fillet on the rim's outer back edge
// (f5), each picked on the model it sees; a box apart (z1) that nothing reads.
function shelled() {
  const sketch = rectangle(30, 20, { id: 'f1' });
  const steps = [sketch, { id: 'f2', type: 'profile-extrude', sketch: 'f1', profiles: profiles(sketch), operation: 'new', distance: 15 }];
  steps.push({ id: 'f3', type: 'shell', body: 'f2', faces: [shellFaceReference(faceNamed(fresh(steps).mesh, 'f2:end'))], direction: 'inside', insideThickness: 2, outsideThickness: 0, kind: 'sharp', tangentChain: false });
  steps.push({ id: 'f4', type: 'hole', placement: 'point', face: faceObject(faceNamed(fresh(steps).mesh, 'f3:inner:f2:start')), point: [10, 8, 2], holeType: 'simple', tap: 'simple', diameter: 4, extent: 'distance', depth: 1, drillPoint: 'flat' });
  const edge = fresh(steps).mesh.edges.find((item) => JSON.stringify(item.name?.faces) === JSON.stringify([['f2:side:e3'], ['f3:rim:f2:end']]));
  steps.push({ id: 'f5', type: 'round', body: 'f2', kind: 'fillet', size: 0.5, edges: [{ a: edge.a, m: edge.m, b: edge.b, d: edge.d, name: edge.name }] });
  steps.push(box('z1', 100, 0, 10, 10, 10));
  return steps;
}
const resized = (features, distance, width = 30) => features.map((feature) => (feature.id === 'f1' ? rectangle(width, 20, { id: 'f1' }) : feature.id === 'f2' ? { ...feature, distance } : feature));

test('a Shell found by name after an upstream resize, with a Hole and a fillet on its faces: warm and cold, as a full replay', () => {
  const document = shelled();
  assert.deepEqual(document[2].faces[0].name, { faces: ['f2:end'] });
  const warm = kernel.createDocumentEvaluator();
  try {
    check(warm, document, 'first');
    // An edit after the Shell only: the Shell is reused.
    let result = check(warm, changed(document, 'f4', { diameter: 5 }), 'the Hole edited');
    assert.ok(!result.ran.has('f3') && result.ran.has('f4'), `ran ${[...result.ran]}`);
    // The block resized upstream: the Shell finds its face by name and is brought up to date, the Hole and the fillet follow;
    // the box apart is reused.
    for (const [distance, width] of [[18, 30], [18, 36], [12, 24]]) {
      const edited = resized(document, distance, width);
      result = check(warm, edited, `warm: resized ${width} x ${distance}`);
      // (The inner floor moves only when the block is wider or narrower.)
      assert.ok(result.mesh.faceRefresh?.f3 && Boolean(result.mesh.faceRefresh?.f4) === (width !== 30), 'the Shell and the Hole are brought up to date');
      assert.ok(result.ran.has('f3') && !result.ran.has('z1'), `ran ${[...result.ran]}`);
      // The recipe brought up to date (as the editor stores it) evaluates to the same model, with nothing more to bring up to date.
      const stored = applyFaceRefresh(edited, result.mesh.faceRefresh);
      const again = check(warm, stored, `warm: the brought-up-to-date recipe, ${width} x ${distance}`);
      assert.equal(again.mesh.faceRefresh, undefined);
      // Cold: a new evaluator given the edited document.
      const cold = kernel.createDocumentEvaluator();
      try { check(cold, edited, `cold: resized ${width} x ${distance}`); } finally { cold.dispose(); }
    }
    result = check(warm, document, 'back');
    assert.equal(result.mesh.faceRefresh, undefined);
  } finally { warm.dispose(); }
});

test('a removed face that is really gone gives the same repairable error warm and cold', () => {
  const document = shelled();
  // A Cut inserted before the Shell takes the whole top slab off: the top the Shell removes is gone.
  const slab = box('f9', -5, -5, 40, 30, 0.5, { operation: 'cut', lift: 14.5 });
  const gone = [...document.slice(0, 2), slab, ...document.slice(2)];
  const warm = kernel.createDocumentEvaluator();
  try {
    check(warm, document, 'first');
    const result = check(warm, gone, 'warm: the top cut away');
    assert.equal(result.error?.featureId, 'f3');
    assert.match(result.error.message, /selected face no longer exists/);
    check(warm, document, 'the Cut deleted again');
    check(warm, gone, 'warm again');
  } finally { warm.dispose(); }
  const cold = kernel.createDocumentEvaluator();
  try { assert.match(check(cold, gone, 'cold: the top cut away').error.message, /selected face no longer exists/); } finally { cold.dispose(); }
});

test('a Thread on a moved cylinder follows the Move warm and cold, as a full replay', () => {
  const steps = [{ id: 'f1', type: 'cylinder', operation: 'new', placement: XY, u: 0, v: 0, diameter: 10, height: 20 },
    { id: 'f2', type: 'move', bodies: ['f1'], t: [5, 0, 0], r: [0, 0, 0], pivot: [0, 0, 0] }];
  const wall = fresh(steps).mesh.faces.find((face) => face.cylinder && !face.cylinder.internal);
  const thread = (modeled) => ({ ...defaultThread(wall.cylinder), id: 'f3', faces: [threadFaceReference(wall)], fullLength: false, offset: 2, length: 8, modeled });
  for (const modeled of [false, true]) {
    const document = [...steps, thread(modeled), box('z1', 100, 0, 10, 10, 10)];
    const moved = (t, r = [0, 0, 0]) => changed(document, 'f2', { t, r });
    const warm = kernel.createDocumentEvaluator();
    try {
      check(warm, document, 'first');
      for (const [t, r] of modeled ? [[[12, -4, 3], [0, 0, 0]]] : [[[12, -4, 3], [0, 0, 0]], [[0, 8, 3], [90, 0, 0]], [[5, 0, 0], [30, 0, 0]]]) {
        const result = check(warm, moved(t, r), `${modeled ? 'modeled' : 'cosmetic'}: moved ${JSON.stringify([t, r])}`);
        assert.ok(result.mesh.faceRefresh?.f3?.faces, 'the thread face is brought up to date');
        assert.ok(result.ran.has('f3') && !result.ran.has('z1'), `ran ${[...result.ran]}`);
        const cold = kernel.createDocumentEvaluator();
        try { check(cold, moved(t, r), `cold: moved ${JSON.stringify([t, r])}`); } finally { cold.dispose(); }
      }
      check(warm, document, 'back');
    } finally { warm.dispose(); }
  }
});

test('opened from kept shapes, then an early step edited: the Shell, its Hole and fillet, and a Thread as a full replay', async () => {
  const document = [...shelled(), { id: 'f20', type: 'cylinder', operation: 'new', placement: XY, u: 60, v: 0, diameter: 10, height: 20 }];
  const wall = fresh(document).mesh.faces.find((face) => face.body === 'f20' && face.cylinder && !face.cylinder.internal);
  document.push({ ...defaultThread(wall.cylinder), id: 'f21', faces: [threadFaceReference(wall)], fullLength: false, offset: 2, length: 8, modeled: false });
  // Kept shapes (geometry-cache.js) of the whole document, read back into a new engine.
  const writer = kernel.createDocumentEvaluator();
  let entry;
  try {
    const resolved = resolveFeatures(document);
    writer.evaluate(resolved, { accepted: true });
    const source = writer.cacheSource(resolved);
    try { entry = structuredClone(await entryOf(source, { engine: 'test-engine', brep: BREP, pause: async () => {} })); } finally { source.release(); }
  } finally { writer.dispose(); }
  const opened = kernel.createDocumentEvaluator();
  try {
    opened.seedCheckpoint(checkpointOf(entry, BREP));
    assert.equal(check(opened, document, 'opened from kept shapes').ran.size, 0, 'nothing replayed');
    let result = check(opened, resized(document, 18, 34), 'the block resized');
    assert.ok(result.mesh.faceRefresh?.f3 && result.ran.has('f3'), 'the Shell found its face by name');
    result = check(opened, changed(resized(document, 18, 34), 'f20', { u: 70 }), 'the cylinder moved too');
    assert.ok(result.mesh.faceRefresh?.f21 && !result.ran.has('f3'), `the Thread is brought up to date, the Shell reused: ran ${[...result.ran]}`);
    check(opened, document, 'back');
  } finally { opened.dispose(); }
});

test('the timeline order a Shell and a face Extrude name faces by is a declared read: a change of it replays them', () => {
  assert.equal(stepReach({ id: 's', type: 'shell' }).order, true);
  assert.equal(stepReach({ id: 'x', type: 'extrude', operation: 'join' }).order, true);
  assert.equal(stepReach({ id: 'p', type: 'profile-extrude', operation: 'join' }).order, undefined);
  // A block (f1, f2) with two boxes Joined flush with its right wall (f5 front, f6 back), so the right wall carries three steps'
  // names; the Shell (f3, after them) names the inner right wall after the earliest. Swapping the two boxes changes the order.
  const sketch = rectangle(30, 20, { id: 'f1' });
  const base = [sketch, { id: 'f2', type: 'profile-extrude', sketch: 'f1', profiles: profiles(sketch), operation: 'new', distance: 15 }];
  const front = box('f5', 20, 0, 10, 4, 5, { operation: 'join' }), back = box('f6', 20, 16, 10, 4, 5, { operation: 'join' });
  const top = faceNamed(fresh(base).mesh, 'f2:end');
  const shell = { id: 'f3', type: 'shell', body: 'f2', faces: [shellFaceReference(top)], direction: 'inside', insideThickness: 2, outsideThickness: 0, kind: 'sharp', tangentChain: false };
  const evaluator = kernel.createDocumentEvaluator();
  try {
    check(evaluator, [...base, front, back, shell, box('z1', 100, 0, 10, 10, 10)], 'first');
    const swapped = check(evaluator, [...base, back, front, shell, box('z1', 100, 0, 10, 10, 10)], 'the boxes swapped');
    assert.ok(swapped.ran.has('f3'), 'the Shell runs again');
    check(evaluator, [...base, front, back, shell, box('z1', 100, 0, 10, 10, 10)], 'swapped back');
  } finally { evaluator.dispose(); }
});
