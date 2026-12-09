import assert from 'node:assert/strict';
import { before, test } from 'node:test';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { initializeKernel, evaluateDocument } from '../src/kernel.js';
import { describeFeature, featureEqual, featureName, resolveFeatures, validateFeature } from '../src/document.js';
import { faceEditNormal, isIdentityFaceEdit, validateFaceEdit } from '../src/face-edit.js';
import { createEditor } from '../src/editor.js';
import { frameOf } from '../src/frames.js';

before(async () => initializeKernel({ wasmBinary: await readFile(fileURLToPath(import.meta.resolve('replicad-opencascadejs/wasm'))) }));

const near = (actual, expected, tolerance = 1e-3, message = '') => assert.ok(Math.abs(actual - expected) <= tolerance * Math.max(1, Math.abs(expected)), `${message} ${actual} vs ${expected}`);
const extent = (mesh) => [0, 1, 2].map((axis) => {
  const values = mesh.vertices.filter((_, index) => index % 3 === axis);
  return [Math.min(...values), Math.max(...values)];
});
const box = (rest = {}, id = 'b') => ({ id, type: 'box', operation: 'new', placement: { origin: 'XY' }, u: 0, v: 0, length: 10, width: 10, height: 10, ...rest });
const cylinder = (rest = {}, id = 'c') => ({ id, type: 'cylinder', operation: 'new', placement: { origin: 'XY' }, u: 0, v: 0, diameter: 10, height: 10, ...rest });
const move = (bodies, t, r, pivot, id = 'm') => ({ id, type: 'move', bodies, t, r, pivot });
const TOP = { axis: 'z', sign: 1, offset: 10 };
const faceEdit = (rest = {}) => ({ id: 'e', type: 'face', body: 'b', plane: TOP, pivot: [5, 5, 10], distance: 0, tilt: [0, 0], ...rest });
const run = (features) => evaluateDocument(resolveFeatures(features));
const faceOf = (mesh, predicate) => mesh.faces.find(predicate);

// ---- The feature record -------------------------------------------------------------
test('a face edit is validated, compared and described like any feature', () => {
  validateFeature(faceEdit({ distance: 3, tilt: [10, -5] }));
  assert.throws(() => validateFeature(faceEdit({ distance: NaN })), /finite/);
  assert.throws(() => validateFeature(faceEdit({ tilt: [10] })), /finite/);
  assert.throws(() => validateFeature(faceEdit({ body: '' })), /body/);
  assert.throws(() => validateFeature(faceEdit({ plane: 'XY' })), /flat face/);
  assert.throws(() => validateFeature(faceEdit({ pivot: [1, 2] })), /pivot/);
  assert.throws(() => validateFaceEdit(faceEdit({ tilt: [86, 0] })), /85/);
  assert.throws(() => validateFaceEdit(faceEdit({ tilt: [-80, 80] })), /85/, 'the combined tilt is limited too');
  assert.equal(isIdentityFaceEdit(faceEdit()), true);
  assert.equal(isIdentityFaceEdit(faceEdit({ tilt: [0, 0.5] })), false);
  assert.equal(featureEqual(faceEdit({ distance: 2 }), faceEdit({ distance: 2 })), true);
  assert.equal(featureEqual(faceEdit({ distance: 2 }), faceEdit({ distance: 3 })), false);
  assert.equal(featureEqual(faceEdit(), box()), false);
  assert.match(describeFeature(faceEdit({ distance: 3, tilt: [10, 0] })), /^Face · 3 mm · 10°, 0°$/);
  assert.equal(featureName([box(), faceEdit(), faceEdit({ id: 'e2' })], 'e2'), 'Face edit 2');
});

test('tilt turns the normal about the face\'s own horizontal then vertical axis', () => {
  const { right, up, normal } = frameOf(TOP);
  assert.deepEqual(normal, [0, 0, 1]);
  assert.deepEqual(faceEditNormal(TOP, [0, 0]).map((v) => Math.round(v * 1e9) / 1e9 + 0), [0, 0, 1]);
  // Positive tilt about `right` (+X) leans the normal toward -up (-Y): n × ... = right × n.
  const a = faceEditNormal(TOP, [30, 0]);
  near(a[0], 0, 1e-9); near(a[1], -0.5, 1e-9); near(a[2], Math.sqrt(3) / 2, 1e-9);
  // Positive tilt about `up` (+Y) leans the normal toward up × n = +X.
  const b = faceEditNormal(TOP, [0, 30]);
  near(b[0], 0.5, 1e-9); near(b[1], 0, 1e-9); near(b[2], Math.sqrt(3) / 2, 1e-9);
  assert.deepEqual([right, up], [[1, 0, 0], [0, 1, 0]]);
});

// ---- Geometry: push and pull --------------------------------------------------------
test('pushing a box face out adds material up to the new plane', () => {
  const mesh = run([box(), faceEdit({ distance: 5 })]);
  near(mesh.volume, 1500);
  near(extent(mesh)[2][1], 15);
  assert.equal(mesh.bodies.length, 1);
  const top = faceOf(mesh, (face) => face.normal === '+z');
  near(top.plane.offset, 15);
  assert.equal(mesh.faces.length, 6, 'the walls extend; no seam faces are left behind');
});

test('pulling a face in removes material', () => {
  const mesh = run([box(), faceEdit({ distance: -4 })]);
  near(mesh.volume, 600);
  near(extent(mesh)[2][1], 6);
  assert.equal(mesh.faces.length, 6);
});

test('a side face of a box can be pushed along its own normal', () => {
  const mesh = run([box(), faceEdit({ plane: { axis: 'x', sign: 1, offset: 10 }, pivot: [10, 5, 5], distance: 7 })]);
  near(mesh.volume, 1700);
  near(extent(mesh)[0][1], 17);
});

test('a cylinder end cap pushes and pulls', () => {
  const area = Math.PI * 25;
  near(run([cylinder(), faceEdit({ body: 'c', pivot: [0, 0, 10], distance: 5 })]).volume, area * 15, 2e-3);
  near(run([cylinder(), faceEdit({ body: 'c', pivot: [0, 0, 10], distance: -3 })]).volume, area * 7, 2e-3);
});

// ---- Geometry: tilt -----------------------------------------------------------------
test('tilting about the face centre keeps the volume and leans the face', () => {
  const mesh = run([box(), faceEdit({ tilt: [30, 0] })]);
  near(mesh.volume, 1000);
  const [, , [low, high]] = extent(mesh);
  near(high, 10 + 5 * Math.tan(Math.PI / 6), 1e-3);
  near(low, 0, 1e-6);
  const lean = faceOf(mesh, (face) => face.normal === 'free');
  assert.ok(lean, 'the tilted top is a free plane');
  const { normal } = frameOf(lean.plane);
  near(normal[1], -0.5, 1e-3); near(normal[2], Math.sqrt(3) / 2, 1e-3);
  assert.equal(mesh.faces.length, 6);
});

test('tilting about the vertical axis leans toward +X', () => {
  const mesh = run([box(), faceEdit({ tilt: [0, 20] })]);
  near(mesh.volume, 1000);
  const lean = faceOf(mesh, (face) => face.normal === 'free');
  assert.ok(frameOf(lean.plane).normal[0] > 0.3);
});

test('push and tilt combine: the tilt pivots at the pushed centre', () => {
  const mesh = run([box(), faceEdit({ distance: 3, tilt: [20, 10] })]);
  near(mesh.volume, 1300);
  const lean = faceOf(mesh, (face) => face.normal === 'free');
  const { normal, origin } = frameOf(lean.plane);
  const through = [5, 5, 13].reduce((sum, value, axis) => sum + value * normal[axis], 0);
  near(origin.reduce((sum, value, axis) => sum + value * normal[axis], 0), through, 1e-4);
});

test('a steep tilt makes a ramp: material is added on the high side and removed on the low side', () => {
  const mesh = run([box(), faceEdit({ distance: -9, tilt: [80, 0] })]);
  assert.equal(mesh.bodies.length, 1);
  assert.ok(mesh.volume > 0);
  near(extent(mesh)[2][0], 0, 1e-6);
});

// ---- Refusals -----------------------------------------------------------------------
test('pulling a face through the whole body is refused', () => {
  assert.throws(() => run([box(), faceEdit({ distance: -10 })]), /OCCT face failed/);
  assert.throws(() => run([box(), faceEdit({ distance: -12 })]), /OCCT face failed/);
});

test('a face that no longer exists, or a missing body, is refused with a plain message', () => {
  assert.throws(() => run([box(), faceEdit({ plane: { axis: 'z', sign: 1, offset: 11 } })]), /face .* no longer exists/i);
  assert.throws(() => run([box(), faceEdit({ body: 'gone' })]), /Body gone no longer exists/);
});

test('a face between slanted walls is refused rather than guessed', () => {
  const lean = run([box(), faceEdit({ tilt: [30, 0] })]).faces.find((face) => face.normal === 'free');
  const { origin } = frameOf(lean.plane);
  assert.ok(origin);
  assert.throws(() => run([box(), faceEdit({ tilt: [30, 0] }),
    faceEdit({ id: 'e2', plane: lean.plane, pivot: [5, 5, 10], distance: 2 })]), /walls/);
});

// ---- Interaction with the rest of the document -------------------------------------
test('a moved body\'s tilted face can be edited and its faces become fixed planes', () => {
  const rotated = [box(), move(['b'], [0, 0, 0], [0, 30, 0], [5, 5, 5])];
  const mesh = run(rotated);
  const top = faceOf(mesh, (face) => face.normal === 'free' && frameOf(face.plane).normal[2] > 0.8);
  const { normal } = frameOf(top.plane);
  const centre = [(top.bounds.min[0] + top.bounds.max[0]) / 2, (top.bounds.min[1] + top.bounds.max[1]) / 2, (top.bounds.min[2] + top.bounds.max[2]) / 2];
  const edited = run([...rotated, faceEdit({ plane: top.plane, pivot: centre, distance: 4 })]);
  near(edited.volume, 1400, 2e-3);
  const pushed = edited.faces.find((face) => face.normal === 'free' && frameOf(face.plane).normal[2] > 0.8);
  const shift = normal.map((value, axis) => value * 4);
  near(pushed.bounds.max[0], top.bounds.max[0] + shift[0], 2e-3);
  assert.equal(pushed.ref, null, 'edited geometry is not tied back to a primitive');
});

test('a later Move still carries a body whose face was pushed', () => {
  const features = [box(), faceEdit({ distance: 5 }), move(['b'], [20, 0, 0], [0, 0, 0], [5, 5, 15])];
  const mesh = run(features);
  near(mesh.volume, 1500);
  near(extent(mesh)[0][0], 20);
});

test('Undo and Redo step over a face edit as one history step', async () => {
  const kernel = { evaluate: async (resolved) => evaluateDocument(resolved), cancel() {} };
  const editor = createEditor(kernel);
  assert.equal(editor.begin(box()), true);
  assert.equal(await editor.apply({ ...box(), id: 'b' }), true);
  assert.equal(editor.begin(faceEdit({ distance: 5 })), true);
  assert.equal(await editor.apply(faceEdit({ id: 'f2', distance: 5 })), true);
  near(editor.state.mesh.volume, 1500);
  assert.equal(editor.state.features.length, 2);
  await editor.undo();
  near(editor.state.mesh.volume, 1000);
  await editor.redo();
  near(editor.state.mesh.volume, 1500);
  // A face edit that changes nothing is not a history step.
  assert.equal(editor.begin(faceEdit({ plane: { axis: 'z', sign: 1, offset: 15 }, pivot: [5, 5, 15] })), true);
  assert.equal(await editor.apply(faceEdit({ id: 'f3', plane: { axis: 'z', sign: 1, offset: 15 }, pivot: [5, 5, 15] })), true);
  assert.equal(editor.state.features.length, 2);
});
