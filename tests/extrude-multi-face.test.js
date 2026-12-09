import assert from 'node:assert/strict';
import { before, test } from 'node:test';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { initializeKernel, evaluateDocument } from '../src/kernel.js';
import { describeFeature, featureEqual, resolveFeatures, validateFeature } from '../src/document.js';
import { extrudeBodies, extrudeFaceList, sameExtrudeFace } from '../src/extrude.js';
import { dependencyGraph } from '../src/timeline.js';
import { featureBodyIds } from '../src/component-model.js';
import { touchedLater } from '../src/timeline-view.js';
import { parseProject, projectVersionFor, serializeProject } from '../src/project.js';

// Extrude of several selected flat faces at once: one step, every face along its own normal.
before(async () => initializeKernel({ wasmBinary: await readFile(fileURLToPath(import.meta.resolve('replicad-opencascadejs/wasm'))) }));

const near = (actual, expected, tolerance = 1e-3, message = '') => assert.ok(Math.abs(actual - expected) <= tolerance * Math.max(1, Math.abs(expected)), `${message} ${actual} vs ${expected}`);
const box = (rest = {}, id = 'b') => ({ id, type: 'box', operation: 'new', placement: { origin: 'XY' }, u: 0, v: 0, length: 10, width: 10, height: 10, ...rest });
const TOP = { axis: 'z', sign: 1, offset: 10 };
const SIDE = { axis: 'x', sign: 1, offset: 10 };
// Body `b` at x 0..10 and body `b2` at x 20..30, both 10 high, unless the test says otherwise.
const second = (rest = {}) => box({ u: 20, ...rest }, 'b2');
const topOf = (body, x, height = 10) => ({ body, plane: { axis: 'z', sign: 1, offset: height }, pivot: [x, 5, height] });
const extrude = (rest = {}) => ({ id: 'x', type: 'extrude', body: 'b', plane: TOP, pivot: [5, 5, 10], extraFaces: [topOf('b2', 25)], distance: 5, operation: 'join', ...rest });
const run = (features) => evaluateDocument(resolveFeatures(features));

test('a several-face extrude is validated, compared and described', () => {
  validateFeature(extrude());
  validateFeature(extrude({ extraFaces: [topOf('b2', 25), { body: 'b', plane: SIDE, pivot: [10, 5, 5] }] }));
  assert.throws(() => validateFeature(extrude({ extraFaces: [] })), /non-empty/);
  assert.throws(() => validateFeature(extrude({ extraFaces: {} })), /non-empty/);
  assert.throws(() => validateFeature(extrude({ extraFaces: [{ body: '', plane: TOP, pivot: [0, 0, 0] }] })), /body/);
  assert.throws(() => validateFeature(extrude({ extraFaces: [{ body: 'b2', plane: 'XY', pivot: [0, 0, 0] }] })), /flat face/);
  assert.throws(() => validateFeature(extrude({ extraFaces: [{ body: 'b2', plane: TOP, pivot: [0, 0] }] })), /pivot/);
  assert.throws(() => validateFeature(extrude({ extraFaces: [{ body: 'b2', plane: TOP, pivot: [0, 0, 0], faceRef: { index: -1, center: [0, 0, 0] } }] })), /face reference/);
  assert.throws(() => validateFeature(extrude({ extraFaces: [topOf('b', 5)] })), /same face twice/);
  assert.throws(() => validateFeature(extrude({ extraFaces: [topOf('b2', 25), topOf('b2', 26)] })), /same face twice/);
  assert.equal(featureEqual(extrude(), extrude()), true);
  assert.equal(featureEqual(extrude(), extrude({ extraFaces: undefined })), false);
  assert.equal(featureEqual(extrude(), extrude({ extraFaces: [topOf('b2', 26)] })), false);
  assert.equal(describeFeature(extrude()), 'Extrude · Join · 5 mm · 2 faces');
  assert.equal(describeFeature(extrude({ extraFaces: undefined })), 'Extrude · Join · 5 mm', 'a one-face extrude reads as before');
  assert.deepEqual(extrudeBodies(extrude({ extraFaces: [topOf('b2', 25), { body: 'b', plane: SIDE, pivot: [10, 5, 5] }] })), ['b', 'b2']);
  assert.deepEqual(extrudeFaceList(extrude()).map((face) => face.body), ['b', 'b2']);
  // Faces with exact references are told apart by index, plain planes by plane.
  const ref = (index) => ({ index, center: [0, 0, 0] });
  assert.equal(sameExtrudeFace({ body: 'b', plane: TOP, faceRef: ref(3) }, { body: 'b', plane: SIDE, faceRef: ref(3) }), true);
  assert.equal(sameExtrudeFace({ body: 'b', plane: TOP, faceRef: ref(3) }, { body: 'b', plane: TOP, faceRef: ref(4) }), false);
  assert.equal(sameExtrudeFace({ body: 'b', plane: TOP }, { body: 'b2', plane: TOP }), false);
});

test('the timeline and components see every body a several-face extrude touches', () => {
  const features = [box(), second(), extrude(), { id: 'm', type: 'move', bodies: ['b2'], pivot: [0, 0, 0], translate: [0, 0, 1], rotate: [0, 0, 0] }];
  assert.ok(dependencyGraph(features).get('x').has('b2'), 'the extrude depends on its second body');
  assert.ok(dependencyGraph(features).get('m').has('x'), 'a later edit of the second body depends on the extrude');
  assert.deepEqual(featureBodyIds(extrude(), ['b', 'b2', 'z']), ['b', 'b2']);
  const later = { features: [box(), second(), extrude(), { ...extrude({ id: 'y', body: 'b2', plane: { axis: 'z', sign: 1, offset: 15 }, pivot: [25, 5, 15], extraFaces: undefined }) }], marker: null };
  assert.equal(touchedLater(later, 2), true, 'a later extrude of the second body makes the first one panel-only');
});

test('Join pushes the top faces of two bodies out together, each staying its own body', () => {
  const mesh = run([box(), second(), extrude()]);
  assert.equal(mesh.bodies.length, 2);
  near(mesh.volume, 3000);
});

test('faces at different heights and on one body each go along their own normal', () => {
  // Like the fins of a heat sink: two bodies of different height pushed by the same distance.
  const fins = run([box(), second({ height: 6 }), extrude({ extraFaces: [topOf('b2', 25, 6)] })]);
  near(fins.volume, 1500 + 600 + 500);
  const tops = fins.faces.filter((face) => face.normal === '+z').map((face) => face.plane.offset).sort((a, b) => a - b);
  assert.deepEqual([...new Set(tops)], [11, 15]);
  // The top and the +x side of one box: two prisms that do not overlap.
  const corner = run([box(), extrude({ extraFaces: [{ body: 'b', plane: SIDE, pivot: [10, 5, 5] }] })]);
  assert.equal(corner.bodies.length, 1);
  near(corner.volume, 2000);
});

test('Cut removes every face prism in one step', () => {
  const mesh = run([box(), second(), extrude({ operation: 'cut', distance: -4 })]);
  assert.equal(mesh.bodies.length, 2);
  near(mesh.volume, 1200);
});

test('New Body keeps one new body per face', () => {
  const mesh = run([box(), second(), extrude({ operation: 'new', distance: 5 })]);
  assert.equal(mesh.bodies.length, 4);
  near(mesh.volume, 3000);
  assert.deepEqual(mesh.bodies.map(({ id }) => id).sort(), ['b', 'b2', 'x', 'x.2']);
});

test('Intersect keeps only what the face prisms overlap', () => {
  // Inward prisms 4 deep inside each box: Intersect keeps those 4 mm slabs.
  const mesh = run([box(), second(), extrude({ operation: 'intersect', distance: -4 })]);
  near(mesh.volume, 800);
});

test('Extrude options apply to every face', () => {
  const mesh = run([box(), second(), extrude({ direction: 'symmetric', distance: 2 })]);
  near(mesh.volume, 2000 + 2 * 10 * 10 * 2, 1e-3, 'each top grows by 2 mm (the inner half is already material)');
});

test('a several-face extrude refuses cleanly when one of its faces is gone', () => {
  assert.throws(() => run([box(), extrude({ extraFaces: [topOf('gone', 25)] })]), /no longer exists/);
  assert.throws(() => run([box(), second(), extrude({ extraFaces: [topOf('b2', 25, 99)] })]), /no longer exists/);
});

test('a project with a several-face extrude is version 13 and reopens exactly; one face stays version 1', () => {
  // Saved files name steps f1, f2, ...
  const features = [box({}, 'f1'), box({ u: 20 }, 'f2'), extrude({ id: 'f3', body: 'f1', extraFaces: [topOf('f2', 25)] })];
  assert.equal(projectVersionFor([box(), extrude({ extraFaces: undefined })]), 1);
  assert.equal(projectVersionFor(features), 13);
  const text = serializeProject({ name: 'Fins', features });
  assert.equal(JSON.parse(text).version, 13);
  const opened = parseProject(text);
  assert.deepEqual(opened.features[2].extraFaces, [topOf('f2', 25)]);
  near(run(opened.features).volume, 3000);
});
