// Move Face (face-ops-kernel.js moveFaceBodies): faces of a body moved rigidly, flat and curved, one or several at once, with
// the neighbours following exactly. Closed-form volumes on a 40 x 30 x 20 box.
import assert from 'node:assert/strict';
import { before, test } from 'node:test';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { evaluateDocument, initializeKernel } from '../src/kernel.js';
import { resolveFeatures, validateFeature } from '../src/document.js';
import { shellFaceReference } from '../src/shell.js';
import { projectVersionFor } from '../src/project.js';
import { describeFaceOp } from '../src/face-ops.js';
import { near } from './sketch-fixtures.js';

before(async () => initializeKernel({ wasmBinary: await readFile(fileURLToPath(import.meta.resolve('replicad-opencascadejs/wasm'))) }));

const PI = Math.PI;
const run = (features) => evaluateDocument(resolveFeatures(features));
const box = { id: 'f1', type: 'box', operation: 'new', placement: { origin: 'XY' }, u: 0, v: 0, length: 40, width: 30, height: 20 };
const facesOf = (features, pick) => run(features).faces.filter((face) => face.body === 'f1' && pick(face)).map(shellFaceReference);
const move = (faces, translation, rotation) => ({ id: 'f9', type: 'move-face', body: 'f1', faces, translation, ...(rotation ? { rotation } : {}) });
const top = (face) => face.normal === '+z' && face.bounds.max[2] > 19.9 && face.bounds.min[2] > 19.9;

test('a flat face moved out, in, and two faces at once', () => {
  const faces = facesOf([box], top);
  assert.equal(faces.length, 1);
  near(assert, run([box, move(faces, [0, 0, 5])]).volume, 40 * 30 * 25);
  near(assert, run([box, move(faces, [0, 0, -5])]).volume, 40 * 30 * 15);
  // A move with a sideways part: only the part along the normal changes the box.
  near(assert, run([box, move(faces, [7, -3, 5])]).volume, 40 * 30 * 25);
  const side = facesOf([box], (face) => face.normal === '+x');
  near(assert, run([box, move([...faces, ...side], [3, 0, 5])]).volume, 43 * 30 * 25);
});

test('a curved face: a hole and a boss moved sideways keep their size', () => {
  const hole = { id: 'f2', type: 'cylinder', operation: 'cut', placement: { origin: 'XY' }, u: 20, v: 15, diameter: 10, height: 20 };
  const drilled = 24000 - PI * 25 * 20;
  const wall = facesOf([box, hole], (face) => face.surface === 'CYLINDRE');
  assert.equal(wall.length, 1);
  const moved = run([box, hole, { ...move(wall, [5, 0, 0]), id: 'f3' }]);
  near(assert, moved.volume, drilled, 1e-7);
  const bore = moved.faces.find((face) => face.surface === 'CYLINDRE');
  // Face bounds come from the display mesh: the centre is exact to the tessellation.
  near(assert, (bore.bounds.min[0] + bore.bounds.max[0]) / 2, 25, 5e-4);
  // Moved so the new hole overlaps the old one by half: the old part fills, the overlap stays empty.
  near(assert, run([box, hole, { ...move(wall, [0, 2.5, 0]), id: 'f3' }]).volume, drilled, 1e-7);
  // A boss on top: moving its wall moves the boss.
  const boss = { id: 'f2', type: 'cylinder', operation: 'join', placement: { face: { feature: 'f1', normal: '+z' } }, u: 20, v: 15, diameter: 10, height: 10 };
  const post = facesOf([box, boss], (face) => face.surface === 'CYLINDRE');
  near(assert, run([box, boss, { ...move(post, [-6, 4, 0]), id: 'f3' }]).volume, 24000 + PI * 25 * 10, 1e-7);
});

test('a face turned about an axis through its centre: the box top tilts, the volume stays', () => {
  const faces = facesOf([box], top);
  const tilted = run([box, move(faces, [0, 0, 0], { axis: [0, 1, 0], point: [20, 15, 20], angle: 5 })]);
  near(assert, tilted.volume, 24000, 1e-7);
  const zMax = Math.max(...tilted.faces.map((face) => face.bounds.max[2]));
  near(assert, zMax, 20 + 20 * Math.tan(5 * PI / 180), 1e-6);
});

test('refusals, the stored form and file version 10', () => {
  const faces = facesOf([box], top);
  assert.throws(() => run([box, move(faces, [4, 0, 0])]), /cannot be extended to follow|changes nothing|follow/);
  assert.throws(() => validateFeature(move(faces, [0, 0, 0])), /enter a distance or an angle/);
  assert.throws(() => validateFeature(move(faces, [0, 0, 1], { axis: [0, 0, 0], point: [0, 0, 0], angle: 5 })), /rotation needs an axis/);
  const all = facesOf([box], () => true);
  assert.throws(() => run([box, move(all, [0, 0, 1])]), /Every face of the body is selected/);
  assert.equal(describeFaceOp(move(faces, [0, 0, 5])), 'Move Face · Δ 0, 0, 5 mm · 1 face');
  assert.equal(projectVersionFor([box, move(faces, [0, 0, 5])]), 10);
});
