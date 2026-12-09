import assert from 'node:assert/strict';
import { test } from 'node:test';
import { describeFeature, featureEqual, featureName, isEdit, matchFaceRef, resolveFeatures, resolvePlacement, validateFeature } from '../src/document.js';
import { glyphFor } from '../src/timeline-icons.js';
import { boxFeature, circleSketch, extrudeOf, rectangle } from './sketch-fixtures.js';

test('sketch features validate their structure, shared points and stored constraints', () => {
  assert.doesNotThrow(() => validateFeature(rectangle(20, 10, { id: 'f1' })));
  assert.doesNotThrow(() => validateFeature(circleSketch(5)));
  const mutate = (change) => { const sketch = rectangle(20, 10, { id: 'f1' }); change(sketch); return sketch; };
  const bad = [
    [mutate((s) => { s.placement = null; }), /placement/i],
    [mutate((s) => { s.entities[0].a = 'ghost'; }), /does not exist/i],
    [mutate((s) => { s.points.push({ id: 'p1', u: 0, v: 0 }); }), /twice/i],
    [mutate((s) => { s.points[1].u = 0; }), /no length|constraint/i],
    [mutate((s) => { s.entities[0].construction = 'no'; }), /construction/i],
    [mutate((s) => { s.constraints.push({ id: 'c9', type: 'parallel', lines: ['e1', 'zz'] }); }), /no longer exists|exist/i],
    [mutate((s) => { s.constraints.push({ id: 'c9', type: 'length', line: 'e1', value: 20 }); s.points[1].u = 25; }), /not satisfied|constraint/i],
    [mutate((s) => { s.entities.push({ id: 'e9', kind: 'nurbs', construction: false }); }), /unsupported/i],
    [mutate((s) => { s.entities.push({ id: 'e9', kind: 'spline', points: ['p1'], construction: false }); }), /fit points/i],
  ];
  for (const [sketch, pattern] of bad) assert.throws(() => validateFeature(sketch), pattern);
  const circle = circleSketch(5);
  circle.entities[0].r = -1;
  assert.throws(() => validateFeature(circle), /positive radius/i);
});

test('profile extrude validation: keys, operation and a signed non-zero distance', () => {
  const sketch = rectangle(10, 10, { id: 'f1' });
  assert.doesNotThrow(() => validateFeature(extrudeOf(sketch, ['e1+e2+e3+e4'], -5, 'join', 'f2')));
  for (const [change, pattern] of [
    [{ profiles: [] }, /profile/i], [{ profiles: ['a', 'a'] }, /profile/i], [{ operation: 'subtract' }, /operation/i],
    [{ distance: 0 }, /distance/i], [{ distance: NaN }, /distance/i], [{ sketch: '' }, /sketch/i],
  ]) assert.throws(() => validateFeature({ ...extrudeOf(sketch, ['k'], 5, 'new', 'f2'), ...change }), pattern);
  // Unlike a face Extrude, Join and Cut are not tied to the sign of the distance.
  assert.doesNotThrow(() => validateFeature(extrudeOf(sketch, ['k'], 5, 'cut', 'f2')));
  assert.doesNotThrow(() => validateFeature(extrudeOf(sketch, ['k'], -5, 'join', 'f2')));
});

test('resolveFeatures gives a sketch its plane at its own position, and extrudes the sketch geometry', () => {
  const host = boxFeature({ id: 'f1', length: 20, width: 20, height: 10 });
  const sketch = rectangle(5, 5, { id: 'f2', placement: { face: { feature: 'f1', normal: '+z' } } });
  const extrude = extrudeOf(sketch, ['e1+e2+e3+e4'], 3, 'join', 'f3');
  const resolved = resolveFeatures([host, sketch, extrude]);
  assert.deepEqual(resolved[1].plane, { axis: 'z', sign: 1, offset: 10 });
  assert.equal(resolved[2].source.id, 'f2');
  assert.deepEqual(resolved[2].source.plane, { axis: 'z', sign: 1, offset: 10 });
  assert.throws(() => resolveFeatures([extrude]), /sketch.*no longer exists/i);
  assert.throws(() => resolveFeatures([sketch]), /face this feature sits on no longer exists/i);
  // Placement through a sketch or an extrude never treats them as primitives.
  assert.throws(() => resolvePlacement({ face: { feature: 'f2', normal: '+z' } }, resolveFeatures([host, sketch])), /no longer exists/i);
  assert.equal(isEdit(sketch), false);
});

test('equality, names and descriptions', () => {
  const a = rectangle(20, 10, { id: 'f1' });
  const b = structuredClone(a);
  assert.equal(featureEqual(a, b), true);
  b.points[1].u = 21;
  assert.equal(featureEqual(a, b), false);
  const c = structuredClone(a);
  c.constraints.pop();
  assert.equal(featureEqual(a, c), false);
  const d = structuredClone(a);
  d.placement = { origin: 'XZ' };
  assert.equal(featureEqual(a, d), false);
  const features = [a, boxFeature({ id: 'f2' }), rectangle(5, 5, { id: 'f3' })];
  assert.equal(featureName(features, 'f1'), 'Sketch 1');
  assert.equal(featureName(features, 'f3'), 'Sketch 2');
  assert.match(describeFeature(a), /^Sketch · 4 lines · 4 constraints$/);
  assert.match(describeFeature(circleSketch(5)), /^Sketch · 1 circle$/);
  assert.match(describeFeature(extrudeOf(a, ['k'], 8, 'join', 'f4')), /^Extrude · Join · 8 mm · 1 profile$/);
  assert.match(describeFeature(extrudeOf(a, ['k', 'j'], -2.5, 'new', 'f4')), /^Extrude · New Body · -2.5 mm · 2 profiles$/);
});

test('sketches and their extrudes are never matched as faces of a primitive', () => {
  const host = boxFeature({ id: 'f1', length: 20, width: 20, height: 10 });
  const sketch = rectangle(5, 5, { id: 'f2' });
  const resolved = resolveFeatures([host, sketch, extrudeOf(sketch, ['e1+e2+e3+e4'], 3, 'new', 'f3')]);
  const top = { plane: { axis: 'z', sign: 1, offset: 10 }, bounds: { min: [0, 0, 10], max: [20, 20, 10] } };
  assert.deepEqual(matchFaceRef(top, resolved), { feature: 'f1', normal: '+z' });
});

test('timeline glyphs: a sketch has its own icon and a profile extrude reuses the extrude one', () => {
  assert.equal(glyphFor({ type: 'sketch' }), 'sketch');
  assert.equal(glyphFor({ type: 'profile-extrude' }), 'extrude');
  assert.equal(glyphFor({ type: 'box' }), 'box');
});
