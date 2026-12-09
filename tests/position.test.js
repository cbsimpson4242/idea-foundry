import assert from 'node:assert/strict';
import { before, test } from 'node:test';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { evaluateDocument, initializeKernel } from '../src/kernel.js';
import { featureEqual, resolveFeatures, validateFeature } from '../src/document.js';
import { createEditor } from '../src/editor.js';
import { frameOf, liftPlane, planeFromNormal, planePoint } from '../src/frames.js';
import { anchorWorld, liftOf, positionAt, shiftFeature, supportOf, withPosition } from '../src/position.js';

before(async () => initializeKernel({ wasmBinary: await readFile(fileURLToPath(import.meta.resolve('replicad-opencascadejs/wasm'))) }));

const near = (actual, expected, tolerance = 1e-5, message = '') => assert.ok(Math.abs(actual - expected) <= tolerance, `${message} ${actual} vs ${expected}`);
const box = (placement, rest = {}, id = 'b') => ({ id, type: 'box', operation: 'new', placement, u: 0, v: 0, length: 10, width: 10, height: 10, ...rest });
const cylinder = (placement, rest = {}, id = 'c') => ({ id, type: 'cylinder', operation: 'new', placement, u: 0, v: 0, diameter: 10, height: 10, ...rest });
const extent = (mesh) => [0, 1, 2].map((axis) => {
  const values = mesh.vertices.filter((_, index) => index % 3 === axis);
  return [Math.min(...values), Math.max(...values)];
});
const tilted = planeFromNormal([Math.sin(Math.PI / 6), 0, Math.cos(Math.PI / 6)], [3, 4, 5]);
const SUPPORTS = [['XY', 'XY'], ['XZ', 'XZ'], ['YZ', 'YZ'], ['a face facing -x', { axis: 'x', sign: -1, offset: 7 }], ['a tilted face', tilted]];

test('liftPlane moves a plane along its outward normal and leaves zero lift untouched', () => {
  assert.equal(liftPlane('XY', 0), 'XY');
  assert.equal(liftPlane('XY'), 'XY');
  assert.deepEqual(liftPlane('XY', 12), { axis: 'z', sign: 1, offset: 12 });
  assert.deepEqual(liftPlane('XZ', 5), { axis: 'y', sign: -1, offset: -5 }, 'the XZ normal is -Y');
  assert.deepEqual(liftPlane({ axis: 'x', sign: -1, offset: 7 }, 3), { axis: 'x', sign: -1, offset: 4 });
  const { normal, origin } = frameOf(tilted);
  const lifted = frameOf(liftPlane(tilted, 4));
  lifted.origin.forEach((value, axis) => near(value, origin[axis] + normal[axis] * 4, 1e-6));
  assert.deepEqual(lifted.right, frameOf(tilted).right, 'lifting never turns the plane');
});

for (const [name, support] of SUPPORTS) {
  test(`position maths on ${name}: world anchor <-> (u, v, lift) round trip and exact shifts`, () => {
    const feature = box({ frame: support }, { u: 2, v: -3, length: 4, width: 5 });
    const world = anchorWorld(feature, support);
    assert.deepEqual(positionAt(support, world), { u: 2, v: -3, lift: 0 });
    for (const delta of [[7, 0, 0], [0, -3, 0], [0, 0, 2.5], [1, 2, 3]]) {
      const moved = shiftFeature(feature, support, delta);
      anchorWorld(moved, support).forEach((value, axis) => near(value, world[axis] + delta[axis], 2e-6, `axis ${axis}`));
      assert.deepEqual([moved.length, moved.width, moved.height], [4, 5, 10], 'moving never resizes');
    }
    const back = shiftFeature(shiftFeature(feature, support, [0, 0, 6]), support, [0, 0, -6]);
    assert.equal(Object.hasOwn(back, 'lift'), false, 'back on the support the key is dropped');
    assert.equal(featureEqual(back, feature), true);
  });
}

test('lift is stored only when non-zero and takes part in equality and validation', () => {
  const plain = box({ origin: 'XY' });
  const lifted = withPosition(plain, { u: 0, v: 0, lift: 5 });
  assert.equal(lifted.lift, 5);
  assert.equal(liftOf(plain), 0);
  assert.equal(featureEqual(plain, lifted), false);
  assert.equal(featureEqual(plain, { ...plain, lift: 0 }), true);
  validateFeature(lifted);
  assert.throws(() => validateFeature({ ...plain, lift: NaN }), /finite/);
  assert.throws(() => validateFeature({ ...plain, lift: '2' }), /finite/);
  assert.equal(Object.is(withPosition(plain, { u: -0, v: 0, lift: 0 }).lift, undefined), true);
});

test('one half-typed coordinate only invalidates its own parameter on a world-aligned plane', () => {
  for (const support of ['XY', 'XZ', 'YZ', { axis: 'x', sign: -1, offset: 7 }]) {
    const next = positionAt(support, [NaN, 5, 6]);
    assert.equal([next.u, next.v, next.lift].filter(Number.isNaN).length, 1, `${JSON.stringify(support)}: exactly one parameter is invalid`);
  }
});

test('a lifted feature resolves to a lifted plane and features on its faces follow it', () => {
  const features = [
    box({ origin: 'XY' }, { lift: 12, height: 10 }, 'b'),
    cylinder({ face: { feature: 'b', normal: '+z' } }, { diameter: 4, height: 3 }, 'c'),
  ];
  const resolved = resolveFeatures(features);
  assert.deepEqual(resolved[0].plane, { axis: 'z', sign: 1, offset: 12 });
  assert.deepEqual(supportOf(resolved[0]), { axis: 'z', sign: 1, offset: 0 }, 'the support is recovered without the lift');
  assert.deepEqual(resolved[1].plane, { axis: 'z', sign: 1, offset: 22 }, 'the cylinder sits on the lifted top face');
  const lowered = resolveFeatures([{ ...features[0], lift: 2 }, features[1]]);
  assert.deepEqual(lowered[1].plane, { axis: 'z', sign: 1, offset: 12 }, 'editing the lift carries dependents along');
  assert.equal(resolveFeatures([box({ origin: 'XY' })])[0].plane, 'XY', 'unlifted models are untouched');
});

for (const [name, placement, axis, expected] of [
  ['XY', { origin: 'XY' }, 2, [12, 22]],
  ['XZ (normal -Y)', { origin: 'XZ' }, 1, [-22, -12]],
  ['YZ', { origin: 'YZ' }, 0, [12, 22]],
]) {
  test(`OCCT builds a lifted box and cylinder exactly at their lift on ${name}`, () => {
    for (const make of [box, cylinder]) {
      const mesh = evaluateDocument(resolveFeatures([make(placement, { lift: 12 })]));
      const [low, high] = extent(mesh)[axis];
      near(low, expected[0], 1e-4, `${make === box ? 'box' : 'cylinder'} low`);
      near(high, expected[1], 1e-4, `${make === box ? 'box' : 'cylinder'} high`);
    }
  });
}

const editorWithRealKernel = () => createEditor({ evaluate: async (resolved) => evaluateDocument(resolved), cancel() {} });

test('repositioning during creation previews the lifted feature and commits one Undo step with no Move', async () => {
  const editor = editorWithRealKernel();
  const placed = { type: 'box', operation: 'new', placement: { origin: 'XY' }, u: 0, v: 0, length: 40, width: 30, height: 20 };
  assert.equal(editor.begin(placed), true);
  const moved = { ...editor.state.draft, u: 15, v: -5, lift: 12 };
  assert.equal(await editor.preview(moved), true);
  assert.equal(editor.state.previewFeature.lift, 12);
  assert.deepEqual(editor.state.previewFeature.plane, { axis: 'z', sign: 1, offset: 12 });
  assert.deepEqual(extent(editor.state.previewMesh)[2].map((v) => Math.round(v * 1e4) / 1e4), [12, 32]);
  assert.deepEqual(editor.state.features, [], 'nothing is accepted yet');
  assert.equal(editor.state.canUndo, false);
  assert.equal(await editor.apply(moved), true);
  assert.equal(editor.state.features.length, 1, 'position is part of the feature, not a Move');
  assert.equal(editor.state.features[0].type, 'box');
  assert.equal(editor.state.features[0].lift, 12);
  assert.ok(Math.abs(editor.state.mesh.volume - 24000) < 1e-6);
  await editor.undo();
  assert.deepEqual(editor.state.features, [], 'creation and position were one history step');
  await editor.redo();
  assert.equal(editor.state.features[0].lift, 12);
});

test('Cancel after repositioning leaves nothing behind; returning to the original position is an unchanged edit', async () => {
  const editor = editorWithRealKernel();
  const seed = { type: 'box', operation: 'new', placement: { origin: 'XY' }, u: 0, v: 0, length: 40, width: 30, height: 20 };
  editor.begin(seed);
  await editor.preview({ ...editor.state.draft, u: 9, lift: 4 });
  editor.cancel();
  assert.deepEqual(editor.state.features, []);
  assert.equal(editor.state.canUndo, false);
  editor.begin(seed);
  await editor.apply(editor.state.draft);
  editor.begin(null, 0);
  await editor.preview({ ...editor.state.draft, lift: 4 });
  assert.equal(await editor.apply({ ...editor.state.draft, lift: undefined, u: 0 }), true, 'back at the original position closes without history');
  await editor.undo();
  assert.deepEqual(editor.state.features, [], 'no extra Undo step was added');
});

test('planePoint of a lifted resolved plane equals the support point lifted along its normal', () => {
  for (const [, support] of SUPPORTS) {
    const { normal } = frameOf(support);
    const lifted = planePoint(liftPlane(support, 3), 2, -1, 0);
    const base = planePoint(support, 2, -1, 3);
    lifted.forEach((value, axis) => near(value, base[axis], 1e-6));
    near(normal.reduce((sum, c, axis) => sum + c * (lifted[axis] - planePoint(support, 2, -1, 0)[axis]), 0), 3, 1e-6);
  }
});
