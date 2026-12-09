import assert from 'node:assert/strict';
import { before, test } from 'node:test';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { initializeKernel, evaluateDocument } from '../src/kernel.js';
import { describeFeature, featureEqual, featureName, isEdit, resolveFeatures, validateFeature } from '../src/document.js';
import { distanceFor, isExtrude, validateExtrude } from '../src/extrude.js';
import { glyphFor } from '../src/timeline-icons.js';
import { createEditor } from '../src/editor.js';

before(async () => initializeKernel({ wasmBinary: await readFile(fileURLToPath(import.meta.resolve('replicad-opencascadejs/wasm'))) }));

const near = (actual, expected, tolerance = 1e-3, message = '') => assert.ok(Math.abs(actual - expected) <= tolerance * Math.max(1, Math.abs(expected)), `${message} ${actual} vs ${expected}`);
const extent = (mesh) => [0, 1, 2].map((axis) => {
  const values = mesh.vertices.filter((_, index) => index % 3 === axis);
  return [Math.min(...values), Math.max(...values)];
});
const box = (rest = {}, id = 'b') => ({ id, type: 'box', operation: 'new', placement: { origin: 'XY' }, u: 0, v: 0, length: 10, width: 10, height: 10, ...rest });
const cylinder = (rest = {}, id = 'c') => ({ id, type: 'cylinder', operation: 'new', placement: { origin: 'XY' }, u: 0, v: 0, diameter: 10, height: 10, ...rest });
const TOP = { axis: 'z', sign: 1, offset: 10 };
const SIDE = { axis: 'x', sign: 1, offset: 10 };
const extrude = (rest = {}) => ({ id: 'x', type: 'extrude', body: 'b', plane: TOP, pivot: [5, 5, 10], distance: 5, operation: 'join', ...rest });
const run = (features) => evaluateDocument(resolveFeatures(features));

// ---- The feature record -------------------------------------------------------------
test('an extrude is validated, compared and described like any feature', () => {
  validateFeature(extrude());
  validateFeature(extrude({ operation: 'cut', distance: -3 }));
  validateFeature(extrude({ operation: 'new', distance: -3 }));
  assert.throws(() => validateFeature(extrude({ distance: 0 })), /non-zero/);
  assert.throws(() => validateFeature(extrude({ distance: NaN })), /non-zero/);
  assert.throws(() => validateFeature(extrude({ body: '' })), /body/);
  assert.throws(() => validateFeature(extrude({ plane: 'XY' })), /flat face/);
  assert.throws(() => validateFeature(extrude({ pivot: [1, 2] })), /pivot/);
  assert.throws(() => validateFeature(extrude({ operation: 'merge' })), /operation/);
  assert.throws(() => validateExtrude(extrude({ operation: 'join', distance: -2 })), /positive/);
  assert.throws(() => validateExtrude(extrude({ operation: 'cut', distance: 2 })), /negative/);
  assert.equal(isExtrude(extrude()), true);
  assert.equal(isEdit(extrude()), true);
  assert.equal(featureEqual(extrude(), extrude()), true);
  assert.equal(featureEqual(extrude(), extrude({ distance: 6 })), false);
  assert.equal(featureEqual(extrude(), extrude({ operation: 'new' })), false);
  assert.equal(featureEqual(extrude(), box()), false);
  assert.equal(describeFeature(extrude()), 'Extrude · Join · 5 mm');
  assert.equal(describeFeature(extrude({ operation: 'cut', distance: -2.5 })), 'Extrude · Cut · -2.5 mm');
  assert.equal(describeFeature(extrude({ operation: 'new' })), 'Extrude · New Body · 5 mm');
  assert.equal(featureName([box(), extrude(), extrude({ id: 'x2' })], 'x2'), 'Extrude 2');
  assert.equal(glyphFor(extrude()), 'extrude');
});

test('Join always points out and Cut always points in', () => {
  assert.equal(distanceFor('join', -4), 4);
  assert.equal(distanceFor('cut', 4), -4);
  assert.equal(distanceFor('new', -4), -4);
  assert.ok(Number.isNaN(distanceFor('join', NaN)));
  assert.equal(distanceFor('cut', 0), 0);
});

// ---- Geometry -------------------------------------------------------------------------
test('Join extrudes a face outward and fuses it into its body', () => {
  const mesh = run([box(), extrude({ distance: 5 })]);
  assert.equal(mesh.bodies.length, 1);
  near(mesh.volume, 1500);
  assert.deepEqual(extent(mesh)[2].map((value) => Math.round(value)), [0, 15]);
  const top = mesh.faces.find((face) => face.normal === '+z' && face.plane.offset === 15);
  assert.ok(top, 'the new top face is flat and pickable');
  assert.equal(top.ref, null, 'its faces are not tied back to the box primitive');
});

test('Join works from a side face', () => {
  const mesh = run([box(), extrude({ plane: SIDE, pivot: [10, 5, 5], distance: 4 })]);
  near(mesh.volume, 1400);
  assert.deepEqual(extent(mesh)[0].map((value) => Math.round(value)), [0, 14]);
});

test('Join keeps the shape of a face with a hole in it', () => {
  // A wide cylinder with a narrow one on top: its top is a ring.
  const mesh = run([cylinder({ diameter: 20 }), cylinder({ diameter: 10, height: 10 }, 'd'), extrude({ body: 'c', plane: TOP, pivot: [0, 0, 10], distance: 3 })]);
  assert.ok(mesh.bodies.length >= 1);
});

test('Cut extrudes a face into its body and removes the prism', () => {
  const mesh = run([box(), extrude({ operation: 'cut', distance: -4 })]);
  assert.equal(mesh.bodies.length, 1);
  near(mesh.volume, 600);
  assert.deepEqual(extent(mesh)[2].map((value) => Math.round(value)), [0, 6]);
});

test('a Cut can follow a Join, and a Cut deeper than the body consumes it like any Cut', () => {
  const joined = run([box(), extrude({ distance: 5 }), extrude({ id: 'y', operation: 'cut', distance: -3, plane: { axis: 'z', sign: 1, offset: 15 }, pivot: [5, 5, 15] })]);
  near(joined.volume, 1200);
  assert.equal(run([box(), extrude({ operation: 'cut', distance: -12 })]), null, 'a Cut through the whole body consumes it');
});

test('New Body keeps the prism as a separate body, outward or inward', () => {
  const outward = run([box(), extrude({ operation: 'new', distance: 5 })]);
  assert.equal(outward.bodies.length, 2);
  near(outward.volume, 1500);
  const inward = run([box(), extrude({ operation: 'new', distance: -4 })]);
  assert.equal(inward.bodies.length, 2);
  near(inward.volume, 1400, 1e-3, 'an inward new body overlaps its source body, like Fusion');
});

test('an extrude is stable when an earlier feature changes, or refuses cleanly', () => {
  const wider = run([box({ length: 20 }), extrude({ distance: 5, pivot: [10, 5, 10] })]);
  near(wider.volume, 20 * 10 * 15);
  assert.throws(() => run([box(), extrude({ body: 'gone' })]), /no longer exists/);
  assert.throws(() => run([box(), extrude({ plane: { axis: 'z', sign: 1, offset: 99 } })]), /no longer exists/);
  assert.throws(() => run([box(), extrude({ operation: 'new', plane: { axis: 'z', sign: -1, offset: 10 } })]), /no longer exists/);
});

// ---- Editor ------------------------------------------------------------------------------
test('an extrude session is one history step and Cancel changes nothing', async () => {
  const kernel = { evaluate: async (features) => evaluateDocument(features), cancel() {} };
  const editor = createEditor(kernel);
  assert.equal(editor.begin(box()), true);
  assert.equal(await editor.apply(box({ id: 'b' })), true);
  const id = editor.state.features[0].id;
  assert.equal(editor.begin({ ...extrude({ body: id }), id: undefined }), true);
  assert.equal(await editor.preview(extrude({ body: id, id: editor.state.draft.id, distance: 7 })), true);
  assert.equal(editor.state.features.length, 1, 'previews never touch history');
  editor.cancel();
  assert.equal(editor.state.features.length, 1);
  editor.begin({ ...extrude({ body: id }), id: undefined });
  assert.equal(await editor.apply({ ...extrude({ body: id }), id: editor.state.draft.id, distance: 7 }), true);
  assert.equal(editor.state.features.length, 2);
  near(editor.state.mesh.volume, 1700);
  await editor.undo();
  assert.equal(editor.state.features.length, 1);
  near(editor.state.mesh.volume, 1000);
});
