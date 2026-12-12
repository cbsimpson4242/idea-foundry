// Step reuse (step-reuse.js) and topology names (docs/TOPOLOGY_NAMING.md) with an Extrude of sketch profiles and flat faces together
// (extrude.js isMixedExtrude). A mixed step is an ordinary recorded step: an edit of a step it does not read reuses it; an edit of its
// sketch, of the body its face is on or of a body in its Objects list runs it again. Its faces are found by name like a face
// Extrude's, also on a shelled or threaded body after an upstream edit, and the faces it makes are named exactly as a face Extrude's
// and a profile Extrude's are. As in tests/step-reuse-naming.test.js, every result is compared exactly with a fresh full replay with
// step reuse off: the whole mesh, with the refresh patch the evaluation reports (`faceRefresh`), or the same error.
import assert from 'node:assert/strict';
import { before, test } from 'node:test';
import { readFile } from 'node:fs/promises';
import * as kernel from '../src/kernel.js';
import { resolveFeatures } from '../src/document.js';
import { analyzeSketch } from '../src/sketch-profiles.js';
import { exactFaceReference } from '../src/face-reference.js';
import { applyFaceRefresh } from '../src/face-names.js';
import { facePartOf, profilePartOf } from '../src/extrude.js';
import { shellFaceReference } from '../src/shell.js';
import { defaultThread, threadFaceReference } from '../src/thread.js';
import { stepReach } from '../src/step-reuse.js';
import { circleSketch, rectangle } from './sketch-fixtures.js';

before(async () => kernel.initializeKernel({ wasmBinary: await readFile(new URL(import.meta.resolve('replicad-opencascadejs/wasm'))) }));

const XY = { origin: 'XY' };
const profiles = (sketch) => analyzeSketch(sketch).profiles.map((profile) => profile.key);
const box = (id, u, v, length, width, height, rest = {}) => ({ id, type: 'box', operation: 'new', placement: XY, u, v, length, width, height, ...rest });

function run(evaluator, features, options = {}) {
  let mesh = null, error = null;
  try { mesh = evaluator.evaluate(resolveFeatures(features), { ...options, timing: true }); } catch (cause) { error = cause; }
  const timing = mesh?.timing;
  if (mesh) delete mesh.timing;
  return { mesh, error, ran: new Set(Object.keys(timing?.steps ?? {})), reused: timing?.reused ?? 0 };
}
function fresh(features) {
  const evaluator = kernel.createDocumentEvaluator({ stepReuse: false });
  try { return { mesh: evaluator.evaluate(resolveFeatures(features)) }; } catch (error) { return { error }; } finally { evaluator.dispose(); }
}
// The evaluator's result of `features` must be exactly a fresh rebuild's with step reuse off (or fail with the same message).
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
const replaced = (features, id, next) => features.map((feature) => (feature.id === id ? next : feature));
const faceNamed = (mesh, name) => {
  const found = mesh.faces.filter((face) => JSON.stringify(face.name?.faces) === JSON.stringify([name]));
  assert.equal(found.length, 1, `one face named ${name} (found ${found.length})`);
  return found[0];
};
const faceItem = (face) => ({ body: face.body, plane: face.plane, pivot: [...face.center], faceRef: exactFaceReference(face, { named: true }) });
// The names of the faces of the bodies step `id` made or changed (sorted, with how often each occurs).
const namesBy = (mesh, id) => mesh.faces.flatMap((face) => face.name?.faces ?? []).filter((name) => name.startsWith(`${id}:`)).sort();

// A block (f1, f2: 20 x 10 x 10, its faces named), a box apart (z1) that the mixed step never reads, a box f8 under XY beside the
// block (x 35..45), a circle sketch on XY over f8 (f3) and the mixed step f4: the block's top found by name and the circle, Join,
// Objects f2 and f8.
function mixedDocument() {
  const sketch = rectangle(20, 10, { id: 'f1' });
  const steps = [sketch, { id: 'f2', type: 'profile-extrude', sketch: 'f1', profiles: profiles(sketch), operation: 'new', distance: 10 },
    box('z1', 100, 0, 10, 10, 10), box('f8', 35, 0, 10, 10, 10, { lift: -10 })];
  const top = faceNamed(fresh(steps).mesh, 'f2:end');
  const circle = circleSketch(3, [40, 5], { id: 'f3' });
  steps.push(circle, { id: 'f4', type: 'extrude', ...faceItem(top), sketch: 'f3', profiles: profiles(circle), operation: 'join', distance: 5, targets: ['f2', 'f8'] });
  return steps;
}

test('a mixed Extrude declares the reads of a face Extrude: the bodies it names and reaches, its sketch, the timeline order', () => {
  const step = mixedDocument().at(-1);
  assert.deepEqual(stepReach(step), stepReach(facePartOf(step)));
  assert.equal(stepReach(step).scope, 'box');
  assert.equal(stepReach(step).order, true);
  // Up to All reads every body, as a face Extrude's does.
  assert.equal(stepReach({ ...step, extent: { type: 'all' } }).scope, 'all');
});

test('a mixed Extrude is reused when an unrelated step changes and rebuilt when its sketch, its face\'s body or an Objects body does', () => {
  const document = mixedDocument();
  const warm = kernel.createDocumentEvaluator();
  try {
    check(warm, document, 'first');
    // The box apart: the mixed step is reused.
    let result = check(warm, changed(document, 'z1', { height: 14 }), 'the box apart edited');
    assert.ok(result.ran.has('z1') && !result.ran.has('f4') && result.reused > 0, `ran ${[...result.ran]}`);
    // Its sketch: a larger circle.
    result = check(warm, replaced(document, 'f3', circleSketch(4, [40, 5], { id: 'f3' })), 'its sketch edited');
    assert.ok(result.ran.has('f4') && !result.ran.has('z1'), `ran ${[...result.ran]}`);
    // A body in its Objects list (f8, which only the circle's tool reaches).
    result = check(warm, changed(document, 'f8', { u: 34 }), 'a listed body moved');
    assert.ok(result.ran.has('f4') && !result.ran.has('z1'), `ran ${[...result.ran]}`);
    // The body its face is on, taller upstream: the face is found by name and the step runs on it.
    const taller = changed(document, 'f2', { distance: 13 });
    result = check(warm, taller, 'the block taller');
    assert.ok(result.ran.has('f4') && result.mesh.faceRefresh?.f4, `ran ${[...result.ran]}, refresh ${JSON.stringify(result.mesh.faceRefresh)}`);
    const stored = applyFaceRefresh(taller, result.mesh.faceRefresh);
    assert.equal(stored.at(-1).plane.offset, 13);
    assert.equal(check(warm, stored, 'the brought-up-to-date recipe').mesh.faceRefresh, undefined);
    // Back to the document as it was: every step's result is the first one's.
    result = check(warm, document, 'back');
    assert.equal(result.mesh.faceRefresh, undefined);
    // Cold, the same edits give the same results.
    for (const [what, features] of [['the sketch', replaced(document, 'f3', circleSketch(4, [40, 5], { id: 'f3' }))], ['the block', taller]]) {
      const cold = kernel.createDocumentEvaluator();
      try { check(cold, features, `cold: ${what}`); } finally { cold.dispose(); }
    }
  } finally { warm.dispose(); }
});

// A block (f1, f2: 30 x 20 x 15) shelled from its top (f3, inside 2): the rim round the opening is `f3:rim:f2:end`. A circle sketch
// (f5) on XY over the block's front wall, and the mixed step f6: the rim (found by name) and the circle.
function shelledMix({ operation = 'join', id = 'f6' } = {}) {
  const sketch = rectangle(30, 20, { id: 'f1' });
  const steps = [sketch, { id: 'f2', type: 'profile-extrude', sketch: 'f1', profiles: profiles(sketch), operation: 'new', distance: 15 }];
  steps.push({ id: 'f3', type: 'shell', body: 'f2', faces: [shellFaceReference(faceNamed(fresh(steps).mesh, 'f2:end'))], direction: 'inside', insideThickness: 2, outsideThickness: 0, kind: 'sharp', tangentChain: false });
  steps.push(box('z1', 100, 0, 10, 10, 10));
  const rim = faceNamed(fresh(steps).mesh, 'f3:rim:f2:end');
  const circle = circleSketch(2, [15, 1], { id: 'f5' });
  steps.push(circle, { id, type: 'extrude', ...faceItem(rim), sketch: 'f5', profiles: profiles(circle), operation, distance: 3, ...(operation === 'new' ? {} : { targets: ['f2'] }) });
  return steps;
}
const resizedShell = (features, distance, width) => features.map((feature) => (feature.id === 'f1' ? rectangle(width, 20, { id: 'f1' }) : feature.id === 'f2' ? { ...feature, distance } : feature));

test('a face on a shelled body (a name the Shell made) follows upstream edits, warm and cold, as a full replay', () => {
  const document = shelledMix();
  assert.deepEqual(document.at(-1).faceRef.name, { faces: ['f3:rim:f2:end'] });
  const warm = kernel.createDocumentEvaluator();
  try {
    const first = check(warm, document, 'first');
    assert.ok(first.mesh.faces.some((face) => face.body === 'f2' && face.name?.faces?.includes('f6:end')), 'the rim pushed up on the shelled body');
    for (const [distance, width] of [[18, 30], [18, 36], [12, 24]]) {
      const edited = resizedShell(document, distance, width);
      const result = check(warm, edited, `warm: resized ${width} x ${distance}`);
      assert.ok(result.mesh.faceRefresh?.f3 && result.mesh.faceRefresh?.f6, `the Shell and the mixed step are brought up to date (${JSON.stringify(Object.keys(result.mesh.faceRefresh ?? {}))})`);
      assert.ok(result.ran.has('f6') && !result.ran.has('z1'), `ran ${[...result.ran]}`);
      const stored = applyFaceRefresh(edited, result.mesh.faceRefresh);
      const step = stored.at(-1);
      assert.equal(step.plane.offset, distance, 'the stored rim is at the new top');
      assert.deepEqual(step.faceRef.name, { faces: ['f3:rim:f2:end'] }, 'the name stays');
      assert.equal(check(warm, stored, `warm: the brought-up-to-date recipe, ${width} x ${distance}`).mesh.faceRefresh, undefined);
      // The rim pushed up 3: the block's top now stands at distance + 3.
      const top = Math.max(...result.mesh.faces.filter((face) => face.body === 'f2').map((face) => face.bounds.max[2]));
      assert.ok(Math.abs(top - (distance + 3)) < 1e-6, `top at ${top}`);
      const cold = kernel.createDocumentEvaluator();
      try { check(cold, edited, `cold: resized ${width} x ${distance}`); } finally { cold.dispose(); }
    }
    // A Cut inserted before the mixed step that takes the rim away: the repairable error, warm and cold alike.
    const gone = [...document.slice(0, 4), box('f9', -5, -5, 40, 30, 1, { operation: 'cut', lift: 14.5 }), ...document.slice(4)];
    const failed = check(warm, gone, 'warm: the rim cut away');
    assert.equal(failed.error?.featureId, 'f6');
    assert.match(failed.error.message, /face/);
    check(warm, document, 'the Cut deleted again');
  } finally { warm.dispose(); }
});

test('the faces a mixed step makes are named as a face Extrude\'s and a profile Extrude\'s, also on a shelled body', () => {
  // New Body keeps each tool as it is, so every name the step gives is on a face of its own: the mixed step's names are exactly the
  // face Extrude's of its faces and the profile Extrude's of its profiles (the same step id).
  const mixed = shelledMix({ operation: 'new' });
  const step = mixed.at(-1);
  const all = namesBy(fresh(mixed).mesh, 'f6');
  const faces = namesBy(fresh([...mixed.slice(0, -1), facePartOf(step)]).mesh, 'f6');
  const sketched = namesBy(fresh([...mixed.slice(0, -1), profilePartOf(step)]).mesh, 'f6');
  assert.ok(faces.some((name) => name.startsWith('f6:beside:')), `the face's sides are named after its neighbours (${faces})`);
  assert.ok(sketched.some((name) => name.startsWith('f6:side:')), `the profile's side is named after its sketch curve (${sketched})`);
  assert.deepEqual(all, [...faces, ...sketched].sort());
  // The rim's sides are named after the root of the faces beside it (Shell prefixes taken off: topology-names.js stableRoot).
  assert.ok(faces.every((name) => !name.includes(':inner:') && !name.includes(':outer:')), `no Shell prefix in a beside name (${faces})`);
});

test('a face on a threaded body (the cylinder\'s top) follows an upstream Move, warm and cold, as a full replay', () => {
  const steps = [{ id: 'f1', type: 'cylinder', operation: 'new', placement: XY, u: 0, v: 0, diameter: 10, height: 20 },
    { id: 'f2', type: 'move', bodies: ['f1'], t: [5, 0, 0], r: [0, 0, 0], pivot: [0, 0, 0] }];
  const wall = fresh(steps).mesh.faces.find((face) => face.cylinder && !face.cylinder.internal);
  for (const modeled of [false, true]) {
    const threaded = [...steps, { ...defaultThread(wall.cylinder), id: 'f3', faces: [threadFaceReference(wall)], fullLength: false, offset: 2, length: 8, modeled }, box('z1', 100, 0, 10, 10, 10)];
    const top = faceNamed(fresh(threaded).mesh, 'f1:top');
    const circle = circleSketch(2, [40, 5], { id: 'f4' });
    const document = [...threaded, circle, { id: 'f5', type: 'extrude', ...faceItem(top), sketch: 'f4', profiles: profiles(circle), operation: 'new', distance: 4 }];
    const warm = kernel.createDocumentEvaluator();
    try {
      check(warm, document, `${modeled ? 'modeled' : 'cosmetic'}: first`);
      const moved = changed(document, 'f2', { t: [12, -4, 3] });
      const result = check(warm, moved, `${modeled ? 'modeled' : 'cosmetic'}: moved`);
      assert.ok(result.mesh.faceRefresh?.f3 && result.mesh.faceRefresh?.f5, `the Thread and the mixed step are brought up to date (${JSON.stringify(Object.keys(result.mesh.faceRefresh ?? {}))})`);
      assert.ok(result.ran.has('f5') && !result.ran.has('z1'), `ran ${[...result.ran]}`);
      const stored = applyFaceRefresh(moved, result.mesh.faceRefresh).at(-1);
      assert.equal(stored.plane.offset, 23, 'the stored top is where the Move put it');
      // (A modelled thread is slow to build: the cold and the way back are checked with the cosmetic one.)
      if (modeled) continue;
      const cold = kernel.createDocumentEvaluator();
      try { check(cold, moved, 'cold: cosmetic moved'); } finally { cold.dispose(); }
      check(warm, document, 'back');
    } finally { warm.dispose(); }
  }
});
