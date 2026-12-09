// Rib and Web (rib.js, rib-kernel.js): exact walls grown from open sketch curves to the bodies, against closed-form volumes.
import assert from 'node:assert/strict';
import { before, test } from 'node:test';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { evaluateDocument, initializeKernel } from '../src/kernel.js';
import { describeFeature, resolveFeatures, validateFeature } from '../src/document.js';
import { projectVersionFor } from '../src/project.js';
import { boxFeature, near, sketchOf } from './sketch-fixtures.js';

before(async () => initializeKernel({ wasmBinary: await readFile(fileURLToPath(import.meta.resolve('replicad-opencascadejs/wasm'))) }));

const run = (features) => evaluateDocument(resolveFeatures(features));
const refused = (features, pattern) => assert.throws(() => run(features), pattern);
// An L-bracket: a base plate (x 0..40, y -15..15, z 0..5) and a wall (x 0..5, z 0..40), one body: 6000 + 6000 - 750.
const base = boxFeature({ id: 'f1', u: 0, v: -15, length: 40, width: 30, height: 5 });
const wall = boxFeature({ id: 'f2', operation: 'join', u: 0, v: -15, length: 5, width: 30, height: 40 });
const BRACKET = 11250;
// On XZ, (u, v) is world (x, z): a gusset line from the base top (15, 5) to the wall face (5, 15).
const gusset = sketchOf({ id: 'f3', placement: { origin: 'XZ' }, points: { a: [15, 5], b: [5, 15] }, lines: { l1: ['a', 'b'] } });
const rib = (rest = {}) => ({ id: 'f4', type: 'rib', sketch: 'f3', curves: ['l1'], thickness: 2, thicknessSide: 'symmetric', extent: 'next', ...rest });

test('a Rib grows from its line to the bracket: the gusset triangle times the thickness', () => {
  // Left of a -> b is towards the corner: the triangle (5, 5), (15, 5), (5, 15), area 50.
  near(assert, run([base, wall, gusset, rib()]).volume, BRACKET + 50 * 2);
  near(assert, run([base, wall, gusset, rib({ thicknessSide: 'one' })]).volume, BRACKET + 50 * 2);
  near(assert, run([base, wall, gusset, rib({ thicknessSide: 'one', flip: true, thickness: 3 })]).volume, BRACKET + 50 * 3);
  // Depth 3 from the line: the triangle less the similar one 3 mm closer to the corner (the corner is 10/√2 from the line).
  const h = 10 / Math.SQRT2;
  near(assert, run([base, wall, gusset, rib({ extent: 'depth', depth: 3 })]).volume, BRACKET + 2 * 50 * (1 - ((h - 3) / h) ** 2));
  const mesh = run([base, wall, gusset, rib()]);
  assert.equal(mesh.bodies.length, 1, 'the rib joins the bracket');
});

test('a Rib the body does not stop is refused; a flipped Depth rib fills the outer strip', () => {
  refused([base, wall, gusset, rib({ depthFlip: true })], /does not reach the body/);
  // Between the line and 3 mm beyond it, bounded by the base top and the wall: chords √2 (10 + d√2), d in 0..3.
  near(assert, run([base, wall, gusset, rib({ depthFlip: true, extent: 'depth', depth: 3 })]).volume, BRACKET + 2 * (30 * Math.SQRT2 + 9));
});

// A 40 x 30 x 20 box with a pocket x 5..35, y 5..25, z 5..20 (open at the top).
const block = boxFeature({ id: 'f1', u: 0, v: 0, length: 40, width: 30, height: 20 });
const pocket = boxFeature({ id: 'f2', operation: 'cut', u: 5, v: 5, length: 30, width: 20, height: 15, lift: 5 });
const POCKETED = 24000 - 30 * 20 * 15;

test('a Web: walls centred on each curve, grown along the sketch normal', () => {
  // On the pocket floor (a frame plane at z = 5, (u, v) = (x, y)): a line across the pocket and one along it; each is extended to
  // the pocket walls. The sketch normal is +z, up into the pocket; flipped, the wall would start inside the block.
  const floor = sketchOf({ id: 'f3', placement: { frame: { axis: 'z', sign: 1, offset: 5 } }, points: { a: [10, 15], b: [30, 15], c: [20, 8], d: [20, 22] }, lines: { l1: ['a', 'b'], l2: ['c', 'd'] } });
  const web = (rest = {}) => ({ id: 'f4', type: 'web', sketch: 'f3', curves: ['l1'], thickness: 2, extent: 'depth', depth: 10, ...rest });
  near(assert, run([block, pocket, floor, web()]).volume, POCKETED + 30 * 2 * 10);
  refused([block, pocket, floor, web({ flip: true })], /lies inside the body/);
  const flip = {};
  // Two crossing walls: 30 x 2 and 20 x 2, less the 2 x 2 they share, 10 high.
  near(assert, run([block, pocket, floor, web({ curves: ['l1', 'l2'], ...flip })]).volume, POCKETED + (60 + 40 - 4) * 10);
  // To Next upwards meets nothing (the pocket is open): refused.
  refused([block, pocket, floor, web({ extent: 'next', depth: undefined, ...flip })], /does not reach the body/);
});

test('validation, the tile text and file version 10', () => {
  assert.throws(() => validateFeature(rib({ thickness: 0 })), /thickness must be greater than zero/);
  assert.throws(() => validateFeature(rib({ extent: 'depth' })), /depth must be greater than zero/);
  assert.throws(() => validateFeature(rib({ flip: true })), /Flip only applies/);
  assert.throws(() => validateFeature({ ...rib(), type: 'web' }), /centred on its curves/);
  assert.equal(describeFeature(rib()), 'Rib · 2 mm · Symmetric · To Next · 1 curve');
  assert.equal(projectVersionFor([base, wall, gusset, rib()]), 10);
});
