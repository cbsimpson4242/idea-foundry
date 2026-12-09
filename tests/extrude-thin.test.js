// Thin Extrude (extrude-options.js `thin`, extrude-kernel.js thinWalls / openThinWall): exact walls along closed profiles and open
// chains of sketch lines and arcs, checked against closed-form volumes; validation, the stored form and file version 10.
import assert from 'node:assert/strict';
import { before, test } from 'node:test';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { evaluateDocument, initializeKernel } from '../src/kernel.js';
import { resolveFeatures, validateFeature } from '../src/document.js';
import { analyzeSketch } from '../src/sketch-profiles.js';
import { describeExtrudeOptions, optionTexts, optionsFromTexts, withOptions } from '../src/extrude-options.js';
import { parseProject, projectVersionFor, serializeProject } from '../src/project.js';
import { circleSketch, extrudeOf, near, rectParts, rectangle, sketchOf } from './sketch-fixtures.js';

before(async () => initializeKernel({ wasmBinary: await readFile(fileURLToPath(import.meta.resolve('replicad-opencascadejs/wasm'))) }));

const PI = Math.PI;
const run = (features) => evaluateDocument(resolveFeatures(features));
const refused = (features, pattern) => assert.throws(() => run(features), pattern);
const keys = (sketch) => analyzeSketch(sketch).profiles.map((profile) => profile.key);
const thin = (sketch, thickness, location, rest = {}) => ({ ...extrudeOf(sketch, keys(sketch), 10, 'new', 'ex'), thin: { thickness, location }, ...rest });

test('a closed rectangle: Side 1 inside, Side 2 outside (sharp corners), Center half each way', () => {
  const r = rectangle(20, 10, { id: 'sk' });
  near(assert, run([r, thin(r, 1, 'side1')]).volume, (200 - 18 * 8) * 10);
  near(assert, run([r, thin(r, 1, 'side2')]).volume, (22 * 12 - 200) * 10);
  near(assert, run([r, thin(r, 1, 'center')]).volume, (21 * 11 - 19 * 9) * 10);
});

test('a circle, a profile with a hole and the other Extrude options', () => {
  const c = circleSketch(5, [0, 0], { id: 'sk' });
  near(assert, run([c, thin(c, 1, 'side1')]).volume, PI * (25 - 16) * 10);
  near(assert, run([c, thin(c, 1, 'center')]).volume, PI * (5.5 ** 2 - 4.5 ** 2) * 10);
  // A 20 x 20 square with a 10 x 10 hole: a wall along both loops, inside the material (Side 1).
  const ring = sketchOf({ id: 'sk', points: { ...rectParts(20, 20, 0, 0).points, ...rectParts(10, 10, 5, 5, 'h').points }, lines: { ...rectParts(20, 20, 0, 0).lines, ...rectParts(10, 10, 5, 5, 'h').lines } });
  const ringKey = analyzeSketch(ring).profiles.find((profile) => profile.holes.length).key;
  const walls = run([ring, { ...thin(ring, 1, 'side1'), profiles: [ringKey] }]);
  near(assert, walls.volume, ((400 - 18 * 18) + (12 * 12 - 100)) * 10);
  assert.equal(walls.bodies.length, 2, 'the outer and the hole wall are separate solids');
  // Symmetric and a taper apply to the wall like to any profile: Symmetric 5 each way is the same 10 mm.
  const r = rectangle(20, 10, { id: 'sk' });
  near(assert, run([r, thin(r, 1, 'side1', { direction: 'symmetric', distance: 5 })]).volume, 56 * 10);
});

test('an open chain: a line, an L of two lines and a quarter arc', () => {
  const line = sketchOf({ id: 'sk', points: { a: [0, 0], b: [20, 0] }, lines: { l1: ['a', 'b'] } });
  const open = (sketch, curves, thickness, location) => ({ ...extrudeOf(sketch, [], 10, 'new', 'ex'), curves, thin: { thickness, location } });
  near(assert, run([line, open(line, ['l1'], 2, 'center')]).volume, 20 * 2 * 10);
  near(assert, run([line, open(line, ['l1'], 2, 'side1')]).volume, 20 * 2 * 10);
  // Side 1 is left of the chain (from a to b along +X: +Y), Side 2 right.
  const side1 = run([line, open(line, ['l1'], 2, 'side1')]), side2 = run([line, open(line, ['l1'], 2, 'side2')]);
  const yRange = (mesh) => [Math.min(...mesh.faces.map((face) => face.bounds.min[1])), Math.max(...mesh.faces.map((face) => face.bounds.max[1]))];
  assert.deepEqual(yRange(side1).map((v) => Math.round(v * 1e6) / 1e6), [0, 2]);
  assert.deepEqual(yRange(side2).map((v) => Math.round(v * 1e6) / 1e6), [-2, 0]);
  // An L: 20 along X then 10 up Y, wall 2 on the outside (right of a -> b -> c): the outer corner is sharp, (22 x 2) + (2 x 10).
  const ell = sketchOf({ id: 'sk', points: { a: [0, 0], b: [20, 0], c: [20, 10] }, lines: { l1: ['a', 'b'], l2: ['b', 'c'] } });
  near(assert, run([ell, open(ell, ['l1', 'l2'], 2, 'side2')]).volume, (22 * 2 + 2 * 10) * 10);
  // The chain runs from the first selected curve's free end: picked the other way round it runs c -> b -> a, and Side 2 (its
  // right) is the inside of the L, (20 x 2) + (2 x 8).
  near(assert, run([ell, open(ell, ['l2', 'l1'], 2, 'side2')]).volume, (20 * 2 + 2 * 8) * 10);
  // A quarter arc of radius 10 about the origin, wall 2 centred on it: (π / 4) (11² - 9²) per mm.
  const arc = sketchOf({ id: 'sk', points: { o: [0, 0], s: [10, 0], e: [0, 10] }, arcs: { a1: ['o', 's', 'e', true] } });
  near(assert, run([arc, open(arc, ['a1'], 2, 'center')]).volume, PI / 4 * (121 - 81) * 10);
});

test('refusals: too thick, curves that are not one open chain, and solid open curves', () => {
  const r = rectangle(20, 10, { id: 'sk' });
  refused([r, thin(r, 6, 'side1')], /thicker than the profile is wide/);
  const square = rectangle(10, 10, { id: 'sk' });
  const open = (sketch, curves) => ({ ...extrudeOf(sketch, [], 10, 'new', 'ex'), curves, thin: { thickness: 1, location: 'center' } });
  refused([square, open(square, ['e1', 'e2', 'e3', 'e4'])], /close into a loop/);
  refused([square, open(square, ['e1', 'e3'])], /not one connected chain/);
  assert.throws(() => validateFeature({ ...extrudeOf(square, [], 10, 'new', 'ex'), curves: ['e1'] }), /only be extruded thin/);
  assert.throws(() => validateFeature({ ...thin(square, 0, 'side1') }), /greater than zero/);
  assert.throws(() => validateFeature({ ...thin(square, 1, 'middle') }), /wall location/);
});

test('the stored form, the panel texts, the tile text and file version 10', () => {
  const r = rectangle(20, 10, { id: 'f1' });
  const feature = { ...thin(r, 1.5, 'center'), id: 'f2' };
  const texts = optionTexts(feature);
  assert.deepEqual([texts.thin, texts.thickness, texts.location], [true, '1.5', 'center']);
  assert.deepEqual(withOptions({ ...feature, thin: undefined }, optionsFromTexts(texts)).thin, { thickness: 1.5, location: 'center' });
  assert.equal(optionsFromTexts({ ...texts, thin: false }).thin, undefined, 'unticked: no field, a solid extrude as before');
  assert.equal(describeExtrudeOptions(feature), ' · Thin 1.5 mm Center');
  assert.equal(projectVersionFor([r, extrudeOf(r, keys(r), 10)]), 1, 'a plain extrude stays version 1');
  const text = serializeProject({ name: 'Thin', features: [r, feature] });
  assert.equal(JSON.parse(text).version, 10);
  assert.deepEqual(parseProject(text).features, [r, feature]);
});

test('New Component builds exactly what New Body builds; its file is version 10', () => {
  const r = rectangle(20, 10, { id: 'f1' });
  const body = { ...extrudeOf(r, keys(r), 10, 'new', 'f2') };
  const component = { ...body, operation: 'new-component' };
  const a = run([r, body]), b = run([r, component]);
  near(assert, b.volume, a.volume);
  assert.deepEqual(b.bodies.map(({ id }) => id), a.bodies.map(({ id }) => id));
  assert.equal(projectVersionFor([r, component]), 10);
  assert.doesNotThrow(() => validateFeature(component));
  assert.throws(() => validateFeature({ ...component, operation: 'new-assembly' }), /Unknown operation/);
});

