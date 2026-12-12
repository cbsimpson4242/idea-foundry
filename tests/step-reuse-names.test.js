// Step reuse with face references by name (face-names.js, docs/TOPOLOGY_NAMING.md): a step's named face reference is brought up to
// date before the step runs or is reused, so the step is keyed as its brought-up-to-date self. Each result here is compared with a
// fresh full rebuild (the whole mesh, the refresh patch it reports included, or the same error), while a part elsewhere shows what
// was reused: a reference brought up to date and then reused on the next evaluation (with and without the patch stored), a Hole, a
// face Extrude and a construction plane on a face under resizes, Moves and a quarter turn, references on a copy (copy-prefixed
// names), and a face that is gone (the repairable error, the same with step reuse on and off).
import assert from 'node:assert/strict';
import { before, test } from 'node:test';
import { readFile } from 'node:fs/promises';
import * as kernel from '../src/kernel.js';
import { resolveFeatures } from '../src/document.js';
import { analyzeSketch } from '../src/sketch-profiles.js';
import { faceObject } from '../src/extrude-options.js';
import { exactFaceReference } from '../src/face-reference.js';
import { applyFaceRefresh, storedFaceName } from '../src/face-names.js';
import { circleSketch, rectangle } from './sketch-fixtures.js';

before(async () => kernel.initializeKernel({ wasmBinary: await readFile(new URL(import.meta.resolve('replicad-opencascadejs/wasm'))) }));

const profiles = (sketch) => analyzeSketch(sketch).profiles.map((profile) => profile.key);
const extrude = (sketch, id, distance, operation = 'join', rest = {}) => ({ id, type: 'profile-extrude', sketch: sketch.id, profiles: profiles(sketch), operation, distance, ...rest });
// The part: a 20 x 10 rectangle (f1) extruded `distance` (f2); its top is f2:end. Elsewhere, a block with a hole (z, zc).
const base = ({ distance = 10, width = 20 } = {}) => {
  const sketch = rectangle(width, 10, { id: 'f1' });
  return [sketch, extrude(sketch, 'f2', distance, 'new')];
};
const elsewhere = (height = 10) => [
  { id: 'z', type: 'box', operation: 'new', placement: { origin: 'XY' }, u: 200, v: 0, length: 10, width: 10, height },
  { id: 'zc', type: 'cylinder', operation: 'cut', placement: { origin: 'XY' }, u: 205, v: 5, diameter: 3, height: 40 },
];
const fresh = (features) => { try { return { mesh: kernel.evaluateDocument(resolveFeatures(features)) }; } catch (error) { return { error }; } };
const faceNamed = (mesh, name, body = null) => {
  const found = mesh.faces.filter((face) => JSON.stringify(face.name?.faces) === JSON.stringify([name]) && (!body || face.body === body));
  assert.equal(found.length, 1, `one face named ${name}`);
  return found[0];
};
const placementOn = (face) => ({ frame: face.plane, name: storedFaceName(face.name, face.body) });
// One evaluation, exactly a fresh rebuild's (or the same error): { mesh, error, ran, reused }.
function check(evaluator, features, what) {
  let mesh = null, error = null;
  try { mesh = evaluator.evaluate(resolveFeatures(features), { timing: true }); } catch (cause) { error = cause; }
  const timing = mesh?.timing;
  if (mesh) delete mesh.timing;
  const want = fresh(features);
  if (want.error) {
    assert.ok(error, `${what}: a fresh rebuild fails (${want.error.message}), the evaluator did not`);
    assert.equal(error.message, want.error.message, what);
    assert.equal(error.featureId, want.error.featureId, what);
  } else {
    assert.ifError(error);
    assert.deepEqual(mesh, want.mesh, what);
  }
  return { mesh, error, ran: new Set(Object.keys(timing?.steps ?? {})), reused: timing?.reused ?? 0 };
}
const top = () => faceNamed(fresh(base()).mesh, 'f2:end');

test('a sketch brought up to date is reused on the next evaluation, whether or not the patch was stored', () => {
  const boss = { ...circleSketch(3, [10, 5], { id: 'f3' }), placement: placementOn(top()) };
  const document = (distance, height) => [...base({ distance }), boss, extrude(boss, 'f4', 5), ...elsewhere(height)];
  for (const limits of [{}, { rungSteps: 1, rungMinMs: 0 }]) {
    const evaluator = kernel.createDocumentEvaluator(limits);
    try {
      check(evaluator, document(10, 10), 'first');
      const raised = check(evaluator, document(14, 10), 'the top raised');
      assert.ok(raised.mesh.faceRefresh?.f3 && raised.ran.has('f3') && raised.ran.has('f4'), 'the sketch was brought up to date and ran');
      // The patch not stored (the same document again, a later step edited): brought up to date again, and reused as it is.
      const again = check(evaluator, document(14, 12), 'the patch not stored, a later step edited');
      assert.deepEqual(again.mesh.faceRefresh, raised.mesh.faceRefresh, 'the same patch is reported');
      assert.ok(!again.ran.has('f3') && !again.ran.has('f4') && again.ran.has('z'), `the sketch and its Extrude reused: ran ${[...again.ran]}`);
      // The patch stored, as the editor stores it: nothing to bring up to date, the same steps reused.
      const stored = applyFaceRefresh(document(14, 14), raised.mesh.faceRefresh);
      const patched = check(evaluator, stored, 'the patch stored');
      assert.equal(patched.mesh.faceRefresh, undefined);
      assert.ok(!patched.ran.has('f3') && !patched.ran.has('f4'), `reused: ran ${[...patched.ran]}`);
      // An earlier edit after it: brought up to date once more.
      const lowered = check(evaluator, [...base({ distance: 8 }), ...stored.slice(2)], 'the top lowered under the stored recipe');
      assert.ok(lowered.mesh.faceRefresh?.f3 && lowered.ran.has('f3'));
    } finally { evaluator.dispose(); }
  }
});

test('a Hole, a face Extrude and a construction plane on a named face, under resizes, Moves and a quarter turn, are exactly a full rebuild', () => {
  const face = top();
  const hole = { id: 'f4', type: 'hole', placement: 'point', face: faceObject(face), point: [10, 5, 10], holeType: 'simple', tap: 'simple', diameter: 4, extent: 'distance', depth: 4, drillPoint: 'flat' };
  const push = { id: 'f4', type: 'extrude', body: 'f2', plane: face.plane, pivot: [10, 5, 10], faceRef: exactFaceReference(face, { named: true }), distance: 5, operation: 'join' };
  const plane = { id: 'f4', type: 'plane', method: 'offset', support: { frame: face.plane }, faceNames: { support: storedFaceName(face.name, face.body) }, distance: 5 };
  const lid = { ...rectangle(4, 4, { id: 'f5' }), placement: { construction: 'f4' } };
  const references = { hole: [hole], push: [push], plane: [plane, lid, extrude(lid, 'f6', 1, 'new')] };
  const moves = [
    null,
    { id: 'f3', type: 'move', bodies: ['f2'], t: [0, 0, 7], r: [0, 0, 0], pivot: [0, 0, 0] },
    { id: 'f3', type: 'move', bodies: ['f2'], t: [5, 0, -3], r: [0, 0, 0], pivot: [0, 0, 0] },
    { id: 'f3', type: 'move', bodies: ['f2'], t: [0, 0, 0], r: [90, 0, 0], pivot: [10, 5, 10] },
  ];
  for (const [kind, steps] of Object.entries(references)) {
    const evaluator = kernel.createDocumentEvaluator();
    try {
      const document = (distance, move, height = 10) => [...base({ distance }), ...(move ? [move] : []), ...steps, ...elsewhere(height)];
      check(evaluator, document(10, null), `${kind}: first`);
      let refreshed = 0;
      for (const [distance, move] of [[14, null], [14, moves[1]], [10, moves[2]], [12, moves[3]], [12, null], [10, moves[1]]]) {
        const what = `${kind}: distance ${distance}, ${JSON.stringify(move?.t ?? null)} ${JSON.stringify(move?.r ?? null)}`;
        const changed = check(evaluator, document(distance, move), what);
        if (changed.mesh?.faceRefresh) refreshed++;
        // Elsewhere edited: the reference steps are reused (brought up to date first, as the replay reaches them).
        const later = check(evaluator, document(distance, move, 12), `${what}, then elsewhere`);
        assert.ok(steps.every((step) => !later.ran.has(step.id)), `${what}: the reference steps reused (ran ${[...later.ran]})`);
        assert.deepEqual(later.mesh?.faceRefresh, changed.mesh?.faceRefresh, `${what}: the same patch`);
      }
      assert.ok(refreshed >= 3, `${kind}: references were brought up to date (${refreshed})`);
    } finally { evaluator.dispose(); }
  }
});

test('references on a copy (copy-prefixed names) follow the copy and its source, exactly as a full rebuild', () => {
  const copy = (t) => ({ id: 'f3', type: 'move', bodies: ['f2'], t, r: [0, 0, 0], pivot: [0, 0, 0], copy: true });
  const mesh = fresh([...base(), copy([0, 30, 0])]).mesh;
  const copyTop = faceNamed(mesh, 'f3:copy#f2:end', 'f3:copy:f2');
  const hole = { id: 'f4', type: 'hole', placement: 'point', face: faceObject(copyTop), point: [10, 35, 10], holeType: 'simple', tap: 'simple', diameter: 2, extent: 'distance', depth: 3, drillPoint: 'flat' };
  const boss = { ...circleSketch(2, [10, 35], { id: 'f5' }), placement: placementOn(copyTop) };
  const document = (distance, t, height = 10) => [...base({ distance }), copy(t), hole, boss, extrude(boss, 'f6', 2), ...elsewhere(height)];
  const evaluator = kernel.createDocumentEvaluator();
  try {
    check(evaluator, document(10, [0, 30, 0]), 'first');
    let refreshed = 0;
    // (The Hole's point is kept in place: the copy moves within reach of it.)
    for (const [distance, t] of [[13, [0, 30, 0]], [13, [3, 28, 2]], [9, [3, 28, 2]], [9, [-4, 32, 0]]]) {
      const changed = check(evaluator, document(distance, t), `distance ${distance}, copy at ${t}`);
      assert.ifError(changed.error);
      if (changed.mesh.faceRefresh) {
        refreshed++;
        assert.ok(JSON.stringify(changed.mesh.faceRefresh).includes('f3:copy:f2'), 'the references stay on the copy');
      }
      const later = check(evaluator, document(distance, t, 12), `distance ${distance}, copy at ${t}, then elsewhere`);
      assert.ok(!later.ran.has('f4') && !later.ran.has('f5') && !later.ran.has('f6'), `reused (ran ${[...later.ran]})`);
    }
    assert.ok(refreshed >= 3, `brought up to date (${refreshed})`);
  } finally { evaluator.dispose(); }
});

test('a face that is gone gives the same repairable error with step reuse on and off, and the steps come back when it returns', () => {
  const face = top();
  const push = { id: 'f3', type: 'extrude', body: 'f2', plane: face.plane, pivot: [10, 5, 10], faceRef: exactFaceReference(face, { named: true }), distance: 5, operation: 'join' };
  const hole = { id: 'f4', type: 'hole', placement: 'point', face: faceObject(face), point: [4, 4, 10], holeType: 'simple', tap: 'simple', diameter: 2, extent: 'distance', depth: 3, drillPoint: 'flat' };
  const boss = { ...circleSketch(2, [15, 5], { id: 'f5' }), placement: placementOn(face) };
  // A Cut that takes the whole top slab off: the top face is gone, the cut's floor is the new top.
  const slab = { id: 'f9', type: 'box', operation: 'cut', placement: { origin: 'XY' }, u: -5, v: -5, length: 30, width: 20, height: 0.5, lift: 9.5 };
  const reference = { push: [push], hole: [hole], sketch: [boss, extrude(boss, 'f6', 2)] };
  for (const [kind, steps] of Object.entries(reference)) {
    const on = kernel.createDocumentEvaluator();
    const off = kernel.createDocumentEvaluator({ stepReuse: false });
    try {
      const document = (cut, height = 10) => [...base(), ...(cut ? [slab] : []), ...steps, ...elsewhere(height)];
      for (const evaluator of [on, off]) check(evaluator, document(false), `${kind}: first`);
      const errors = [on, off].map((evaluator) => check(evaluator, document(true), `${kind}: the face cut away`).error);
      const want = fresh(document(true)).error;
      if (want) {
        assert.deepEqual(errors.map((error) => [error?.featureId, error?.message]), [[want.featureId, want.message], [want.featureId, want.message]], `${kind}: the same error`);
        // The Hole and the face Extrude: the repairable error. The sketch stays on its stored plane (today's guard), above the part,
        // and its Extrude cannot join.
        assert.match(want.message, kind === 'sketch' ? /Join needs the new shape to touch/ : /no longer|exists|select/i, `${kind}: ${want.message}`);
      } else {
        // A sketch whose face is gone stays on its stored plane (today's guard): the same model either way.
        assert.ok(errors.every((error) => !error), `${kind}: built as a full rebuild`);
      }
      check(on, document(true, 12), `${kind}: the face still gone, elsewhere edited`);
      const back = check(on, document(false, 12), `${kind}: the cut taken out again`);
      assert.equal(back.error, null);
      const reused = check(on, document(false, 14), `${kind}: elsewhere edited`);
      assert.ok(steps.every((step) => !reused.ran.has(step.id)), `${kind}: the reference steps reused (ran ${[...reused.ran]})`);
    } finally { on.dispose(); off.dispose(); }
  }
});
