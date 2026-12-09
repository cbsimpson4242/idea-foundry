import assert from 'node:assert/strict';
import { test } from 'node:test';
import { FACE_NAMES, frameOf, isValidPlane, planePoint, samePlane, toPlaneCoordinates } from '../src/frames.js';
import { featureEqual, featureName, matchFaceRef, nextFeatureId, resolveFeatures, describeFeature } from '../src/document.js';
import { PRIMITIVES } from '../src/primitives.js';

const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]].map((value) => value + 0);

test('every support plane has a right-handed frame, so a face reads the same from any side', () => {
  for (const axis of ['x', 'y', 'z']) {
    for (const sign of [1, -1]) {
      const { right, up, normal } = frameOf({ axis, sign, offset: 7 });
      assert.deepEqual(cross(right, up), normal, `${sign > 0 ? '+' : '-'}${axis}`);
      if (axis !== 'z') assert.deepEqual(up, [0, 0, 1], 'side faces keep +Z up');
    }
  }
  assert.deepEqual(['XY', 'XZ', 'YZ'].map((name) => frameOf(name).normal), [[0, 0, 1], [0, -1, 0], [1, 0, 0]]);
  assert.equal(Object.keys(FACE_NAMES).length, 12, 'six world-axis keys and six local keys');
});

test('plane coordinates round-trip and stay on the world grid for any face', () => {
  const plane = { axis: 'x', sign: -1, offset: 12 };
  const point = planePoint(plane, 3, 4, 5);
  assert.deepEqual(point, [7, -3, 4]);
  assert.deepEqual(toPlaneCoordinates(plane, point), [3, 4]);
  assert.equal(frameOf(plane).origin[0], 12);
  assert.equal(samePlane('XY', { axis: 'z', sign: 1, offset: 0 }), true);
  assert.equal(samePlane('XY', { axis: 'z', sign: -1, offset: 0 }), false);
  assert.equal(isValidPlane({ axis: 'q', sign: 1, offset: 0 }), false);
  assert.equal(isValidPlane({ axis: 'x', sign: 2, offset: 0 }), false);
  assert.equal(isValidPlane('AB'), false);
});

test('placements resolve through the earlier features they name', () => {
  const base = { id: 'f1', type: 'box', operation: 'new', placement: { origin: 'XY' }, u: 0, v: 0, length: 10, width: 10, height: 10 };
  const top = { id: 'f2', type: 'cylinder', operation: 'join', placement: { face: { feature: 'f1', normal: '+z' } }, u: 5, v: 5, diameter: 4, height: 6 };
  const side = { id: 'f3', type: 'box', operation: 'new', placement: { frame: { axis: 'x', sign: 1, offset: 10 } }, u: 0, v: 0, length: 2, width: 2, height: 2 };
  const [a, b, c, d] = resolveFeatures([base, top, side, { ...top, id: 'f4', placement: { face: { feature: 'f2', normal: '+z' } } }]);
  assert.equal(a.plane, 'XY');
  assert.deepEqual(b.plane, { axis: 'z', sign: 1, offset: 10 });
  assert.deepEqual(c.plane, { axis: 'x', sign: 1, offset: 10 });
  assert.deepEqual(d.plane, { axis: 'z', sign: 1, offset: 16 }, 'a cylinder cap carries the next feature up by its height');
  assert.deepEqual(resolveFeatures([{ ...base, height: -4 }, top])[1].plane, { axis: 'z', sign: 1, offset: 0 }, 'the +z face of a downward box is at z = 0');
  assert.throws(() => resolveFeatures([top, base]), /no longer exists/);
  assert.throws(() => resolveFeatures([{ ...base, placement: null }]), /placement/);
  assert.throws(() => resolveFeatures([{ ...base, placement: { origin: 'AB' } }]), /Unknown origin plane/);
});

test('flat faces are matched to the latest feature whose own face they lie in', () => {
  const base = { id: 'f1', type: 'box', operation: 'new', placement: { origin: 'XY' }, u: 0, v: 0, length: 10, width: 10, height: 10 };
  const cap = { id: 'f2', type: 'box', operation: 'join', placement: { face: { feature: 'f1', normal: '+z' } }, u: 0, v: 0, length: 4, width: 4, height: 2 };
  const resolved = resolveFeatures([base, cap]);
  const face = (plane, min, max) => ({ plane, bounds: { min, max } });
  assert.deepEqual(matchFaceRef(face({ axis: 'z', sign: 1, offset: 12 }, [0, 0, 12], [4, 4, 12]), resolved), { feature: 'f2', normal: '+z' });
  assert.deepEqual(matchFaceRef(face({ axis: 'z', sign: 1, offset: 10 }, [4, 0, 10], [10, 10, 10]), resolved), { feature: 'f1', normal: '+z' });
  assert.equal(matchFaceRef(face({ axis: 'z', sign: -1, offset: 10 }, [0, 0, 10], [10, 10, 10]), resolved), null, 'wrong way round');
  const cutter = { ...cap, id: 'f3', operation: 'cut', height: -3 };
  assert.equal(matchFaceRef(face({ axis: 'z', sign: 1, offset: 9 }, [0, 0, 9], [4, 4, 9]), resolveFeatures([base, cutter])), null, 'cut faces are not features to follow');
});

test('feature helpers: ids, names, equality and text', () => {
  const features = [{ id: 'f1', type: 'box' }, { id: 'f2', type: 'cylinder' }, { id: 'f5', type: 'box' }];
  assert.equal(nextFeatureId(features), 'f6');
  assert.equal(nextFeatureId([]), 'f1');
  assert.equal(featureName(features, 'f5'), 'Box 2');
  assert.equal(featureName(features, 'f2'), 'Cylinder 1');
  assert.equal(featureName(features, 'zz'), 'Feature');
  const a = { id: 'f1', type: 'cylinder', operation: 'cut', placement: { origin: 'XY' }, u: 0, v: 0, diameter: 8, height: -3 };
  assert.equal(featureEqual(a, { ...a }), true);
  assert.equal(featureEqual(a, { ...a, diameter: 9 }), false);
  assert.equal(featureEqual(a, { ...a, operation: 'join' }), false);
  assert.equal(featureEqual(a, { ...a, placement: { origin: 'XZ' } }), false);
  assert.equal(describeFeature(a), 'Cut Cylinder · Ø8 × -3 mm');
  assert.equal(describeFeature({ ...a, operation: 'new', type: 'box', length: 1, width: 2, height: 3 }), 'Box · 1 × 2 × 3 mm');
  assert.deepEqual(Object.keys(PRIMITIVES), ['box', 'cylinder', 'sphere', 'torus', 'coil']);
});
