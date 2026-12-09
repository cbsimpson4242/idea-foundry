// Pure rules of the Extrude options: stored form, validation, panel state, arrows, timeline references and the project format.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFile } from 'node:fs/promises';
import {
  describeExtrudeOptions, extrudeOptionsEqual, extrusionArrows, extrusionSides, faceObject, hasExtrudeOptions, heightOnPlane,
  normalizeExtrudeOptions, optionTexts, optionsFromTexts, startHeight, validateExtrudeOptions, withOptions,
} from '../src/extrude-options.js';
import { describeFeature, featureEqual, resolveFeatures, validateFeature } from '../src/document.js';
import { deletionImpact, timelinePlan } from '../src/timeline.js';
import { PROJECT_VERSION, parseProject, projectVersionFor, serializeProject } from '../src/project.js';
import { rectangle } from './sketch-fixtures.js';

const base = { id: 'f2', type: 'profile-extrude', sketch: 'f1', profiles: ['e1+e2+e3+e4'], operation: 'new', distance: 10 };
const face = { id: 'f2', type: 'extrude', body: 'f1', plane: { axis: 'z', sign: 1, offset: 10 }, pivot: [5, 5, 10], operation: 'join', distance: 5 };
const planeObject = { kind: 'plane', ref: { origin: 'XY' } };

test('a feature without options is exactly the old recipe, and defaults are never stored', () => {
  assert.equal(hasExtrudeOptions(base), false);
  assert.deepEqual(normalizeExtrudeOptions({ ...base, direction: 'one', taper: 0, extent: { type: 'distance' }, start: { type: 'profile' }, measurement: 'half' }), base);
  assert.deepEqual(withOptions(base, optionsFromTexts(optionTexts(base))), base);
  assert.equal(describeFeature(base), 'Extrude · New Body · 10 mm · 1 profile');
  assert.equal(describeFeature(face), 'Extrude · Join · 5 mm');
});

test('validation refuses every inconsistent combination with a message', () => {
  const bad = [
    [{ direction: 'sideways' }, /Unknown extrude direction/],
    [{ measurement: 'whole' }, /only applies to a Symmetric/],
    [{ direction: 'symmetric', extent: { type: 'object', object: planeObject } }, /Symmetric extrudes by Distance or All/],
    [{ direction: 'two', extent: { type: 'all', flip: true }, side2: { distance: 3 } }, /Flip only applies/],
    [{ side2: { distance: 3 } }, /Side 2 only applies/],
    [{ direction: 'two', distance: -5, side2: { distance: 3 } }, /positive distance on side 1/],
    [{ direction: 'two', side2: { distance: -3 } }, /positive distance on side 2/],
    [{ direction: 'two' }, /extent of side 2/],
    [{ direction: 'symmetric', distance: -4 }, /Symmetric needs a positive distance/],
    [{ taper: 90 }, /limited to ±89°/],
    [{ taper: NaN }, /taper angle must be a number/],
    [{ start: { type: 'offset', offset: NaN } }, /start offset must be a number/],
    [{ start: { type: 'object', object: { kind: 'body', body: 'f1' } } }, /plane or a flat face, not a body/],
    [{ start: { type: 'object', object: { kind: 'face', body: 'f1', index: 2, center: [0, 0, 0], planar: false } } }, /curved face cannot be used/],
    [{ extent: { type: 'object', object: null } }, /Select the side 1 object/],
    [{ extent: { type: 'object', object: { kind: 'plane', ref: { origin: 'AB' } } } }, /origin plane, a construction plane or a flat face/],
  ];
  for (const [options, message] of bad) assert.throws(() => validateFeature({ ...base, ...options }), message, JSON.stringify(options));
  // Valid ones pass.
  for (const options of [{ direction: 'two', side2: { distance: 3, taper: 4 } }, { direction: 'symmetric', measurement: 'whole', taper: -5 }, { extent: { type: 'all', flip: true } },
    { start: { type: 'offset', offset: -2 } }, { start: { type: 'object', object: planeObject } }, { extent: { type: 'object', object: { kind: 'body', body: 'f9' } } }, { operation: 'intersect' }]) {
    assert.doesNotThrow(() => validateFeature({ ...base, ...options }), JSON.stringify(options));
  }
});

test('face Extrude keeps its Join-out / Cut-in rule only as a plain one-sided distance extrude, and accepts Intersect', () => {
  assert.throws(() => validateFeature({ ...face, distance: -5 }), /Join extrudes outward/);
  assert.throws(() => validateFeature({ ...face, operation: 'cut' }), /Cut extrudes into the body/);
  assert.doesNotThrow(() => validateFeature({ ...face, operation: 'intersect', distance: -4 }));
  assert.doesNotThrow(() => validateFeature({ ...face, distance: -5, start: { type: 'offset', offset: 8 } }));
  assert.doesNotThrow(() => validateFeature({ ...face, operation: 'cut', direction: 'symmetric', distance: 3 }));
});

test('panel texts round-trip every option, and keep a typed problem for validation to refuse', () => {
  const configurations = [
    { direction: 'two', distance: 5, taper: -10, side2: { distance: 3, taper: 20, extent: { type: 'all' } } },
    { direction: 'symmetric', measurement: 'whole', distance: 8 },
    { start: { type: 'offset', offset: 2.5 }, extent: { type: 'all', flip: true } },
    { start: { type: 'object', object: { kind: 'plane', ref: { construction: 'f7' } } }, extent: { type: 'object', object: { kind: 'body', body: 'f3' } } },
  ];
  for (const options of configurations) {
    const feature = { ...base, ...options };
    assert.deepEqual(withOptions(feature, optionsFromTexts(optionTexts(feature))), normalizeExtrudeOptions(feature), JSON.stringify(options));
  }
  const texts = { ...optionTexts(base), taper: 'abc', direction: 'two', distance2: '' };
  const fields = optionsFromTexts(texts);
  assert.ok(Number.isNaN(fields.taper) && Number.isNaN(fields.side2.distance));
  assert.throws(() => validateFeature(withOptions(base, fields)));
  // A resolved plane added by the document does not make an otherwise equal recipe differ.
  const resolved = { ...base, extent: { type: 'object', object: { ...planeObject, plane: 'XY' } } };
  assert.ok(extrudeOptionsEqual(resolved, { ...base, extent: { type: 'object', object: planeObject } }));
  assert.equal(optionTexts(resolved).object.plane, undefined);
});

test('a changed option is a changed feature (so an edit is not a no-op), whatever the key order', () => {
  assert.equal(featureEqual(base, { ...base, taper: 3 }), false);
  assert.equal(featureEqual(base, { ...base, direction: 'symmetric' }), false);
  assert.equal(featureEqual({ ...base, side2: { taper: 1, distance: 2 }, direction: 'two' }, { ...base, direction: 'two', side2: { distance: 2, taper: 1 } }), true);
  assert.equal(featureEqual(face, { ...face, operation: 'intersect' }), false);
  assert.equal(featureEqual(face, { ...face, start: { type: 'offset', offset: 1 } }), false);
});

test('sides and arrows follow the direction, extent and measurement', () => {
  assert.deepEqual(extrusionSides({ ...base, distance: -4 }).map(({ sign, length }) => [sign, length]), [[-1, 4]]);
  assert.deepEqual(extrusionSides({ ...base, extent: { type: 'all', flip: true } }).map(({ sign }) => sign), [-1]);
  assert.deepEqual(extrusionSides({ ...base, extent: { type: 'object', object: planeObject }, distance: -2 }).map(({ sign, prefer }) => [sign, prefer]), [[null, -1]]);
  assert.deepEqual(extrusionSides({ ...base, direction: 'symmetric', measurement: 'whole', distance: 8 }).map(({ sign, length }) => [sign, length]), [[1, 4], [-1, 4]]);
  assert.deepEqual(extrusionSides({ ...base, direction: 'two', distance: 5, taper: 2, side2: { distance: 3, taper: -1 } }).map(({ sign, length, taper }) => [sign, length, taper]), [[1, 5, 2], [-1, 3, -1]]);
  assert.deepEqual(extrusionArrows({ ...base, distance: -4 }, 2).map(({ key, height, sign }) => [key, height, sign]), [['distance', -2, 1]]);
  assert.deepEqual(extrusionArrows({ ...base, direction: 'two', distance: 5, side2: { distance: 3 } }).map(({ key, height }) => [key, height]), [['distance', 5], ['distance2', -3]]);
  assert.deepEqual(extrusionArrows({ ...base, direction: 'symmetric', measurement: 'whole', distance: 8 }).map(({ height, scale }) => [height, scale]), [[4, 2], [-4, 2]]);
  assert.deepEqual(extrusionArrows({ ...base, extent: { type: 'all' } }), []);
  assert.deepEqual(extrusionArrows({ ...base, direction: 'two', distance: 5, side2: { distance: 3, extent: { type: 'all' } } }).map(({ key }) => key), ['distance']);
  assert.deepEqual(startHeight({ ...base, start: { type: 'object', object: planeObject } }, { axis: 'z', sign: 1, offset: 5 }, 'XY'), { height: -5 });
  assert.equal(heightOnPlane([0, 0, 0], [0, 0, 1], { axis: 'z', sign: 1, offset: 7 }), 7);
  assert.equal(describeExtrudeOptions({ ...base, direction: 'two', taper: -5, side2: { distance: 3 } }), ' · Two Sides · Taper -5° · Side 2 3 mm');
  assert.equal(describeFeature({ ...base, operation: 'intersect', extent: { type: 'all' } }), 'Extrude · Intersect · 10 mm · 1 profile · All');
});

test('picked faces become guarded exact references', () => {
  assert.deepEqual(faceObject({ body: 'f1', index: 4, center: [1, 2, 3], plane: { axis: 'z', sign: 1, offset: 3 }, ref: { feature: 'f1', normal: '+z' } }),
    { kind: 'face', body: 'f1', index: 4, center: [1, 2, 3], planar: true, source: { feature: 'f1', normal: '+z' } });
  assert.throws(() => faceObject({ body: 'f1' }), /exact face/);
});

test('object references are timeline dependencies: plane references resolve, deleting a referenced plane lists the extrude', () => {
  const plane = { id: 'f1', type: 'plane', method: 'offset', support: { origin: 'XY' }, distance: 7 };
  const sketch = rectangle(20, 10, { id: 'f2' });
  const extrude = { ...base, id: 'f3', sketch: 'f2', extent: { type: 'object', object: { kind: 'plane', ref: { construction: 'f1' } } } };
  const [, , resolved] = resolveFeatures([plane, sketch, extrude]);
  assert.deepEqual(resolved.extent.object.plane, { axis: 'z', sign: 1, offset: 7 });
  assert.deepEqual(deletionImpact([plane, sketch, extrude], 0).dependents.map(({ index }) => index), [2]);
  const suppressed = timelinePlan([{ ...plane, timelineSuppressed: true }, sketch, extrude], 3);
  assert.equal(suppressed.states[2].status, 'error');
  assert.match(suppressed.states[2].error, /f1/);
  const box = { id: 'f4', type: 'box', operation: 'new', placement: { origin: 'XY' }, u: 50, v: 0, length: 5, width: 5, height: 5 };
  const toBody = { ...base, id: 'f5', sketch: 'f2', extent: { type: 'object', object: { kind: 'body', body: 'f4' } } };
  assert.deepEqual(deletionImpact([sketch, box, toBody], 1).dependents.map(({ index }) => index), [2]);
});

test('project files: plain documents stay version 1; options or Intersect write version 2; both versions open', async () => {
  assert.ok(PROJECT_VERSION >= 2);
  const sketch = rectangle(20, 10, { id: 'f1' });
  const plain = [sketch, base];
  assert.equal(projectVersionFor(plain), 1);
  assert.equal(JSON.parse(serializeProject({ name: 'Plain', features: plain })).version, 1);
  for (const extra of [{ taper: 3 }, { direction: 'symmetric' }, { operation: 'intersect' }]) {
    const features = [sketch, { ...base, ...extra }];
    const text = serializeProject({ name: 'New', features });
    assert.equal(JSON.parse(text).version, 2, JSON.stringify(extra));
    assert.deepEqual(parseProject(text).features, features);
  }
  assert.equal(projectVersionFor([{ id: 'f1', type: 'box', operation: 'intersect', placement: { origin: 'XY' }, u: 0, v: 0, length: 1, width: 1, height: 1 }]), 2);
  const legacy = parseProject(await readFile(new URL('./fixtures/legacy-extrude-v1.foundry.json', import.meta.url), 'utf8'));
  assert.equal(legacy.features.length, 8);
  assert.ok(legacy.features.every((feature) => !hasExtrudeOptions(feature)));
  assert.throws(() => parseProject(JSON.stringify({ format: 'idea-foundry-project', version: PROJECT_VERSION + 1, document: { features: [] } })), /newer Idea Foundry/);
});
