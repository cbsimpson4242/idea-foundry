import assert from 'node:assert/strict';
import { test } from 'node:test';
import { bodyTriangles, boundsSide, boxReach, normalizedSectionPlanes, sectionDragValue, sectionStep } from '../src/section-rules.js';

const box = [[0, 0, 0], [10, 10, 10]];
const z = (height, normal = [0, 0, 1]) => ({ origin: [3, 4, height], normal });

test('a body whose bounding box misses a plane is not cut there', () => {
  assert.equal(boundsSide(box, z(5)), 'crosses');
  assert.equal(boundsSide(box, z(12)), 'kept', 'wholly on the kept side: no cap on this plane');
  assert.equal(boundsSide(box, z(-2)), 'removed', 'wholly cut away: no cap anywhere');
  assert.equal(boundsSide(box, z(-2, [0, 0, -1])), 'kept', 'the kept side follows the normal');
  assert.equal(boundsSide(box, z(12, [0, 0, -1])), 'removed');
});

test('a plane that only touches the box, or lies on one of its faces, is left to the exact test', () => {
  assert.equal(boundsSide(box, z(10)), 'crosses');
  assert.equal(boundsSide(box, z(0)), 'crosses');
  assert.equal(boundsSide(box, z(10.00001)), 'crosses', 'within the margin');
  assert.equal(boundsSide(box, z(10.01)), 'kept');
  // An oblique plane through one corner only.
  const n = [1, 1, 1].map((x) => x / Math.sqrt(3));
  assert.equal(boundsSide(box, { origin: [10, 10, 10], normal: n }), 'crosses');
  assert.equal(boundsSide(box, { origin: [10.1, 10.1, 10.1], normal: n }), 'kept');
  assert.equal(boundsSide(box, { origin: [-0.1, -0.1, -0.1], normal: n }), 'removed');
});

test('the cutting face reaches every corner of the box', () => {
  assert.equal(boxReach(box, [0, 0, 0]), Math.hypot(10, 10, 10));
  assert.equal(boxReach([[0, 0, 0], [0.1, 0.1, 0.1]], [0, 0, 0]), 1, 'at least one millimetre');
});

test('section planes are normalised and limited', () => {
  const [plane] = normalizedSectionPlanes([{ origin: [0, 0, 1], normal: [0, 0, 2] }]);
  assert.deepEqual(plane, { id: '0', origin: [0, 0, 1], normal: [0, 0, 1] });
  assert.throws(() => normalizedSectionPlanes([]), /between one and 32/);
  assert.throws(() => normalizedSectionPlanes([{ origin: [0, 0, 0], normal: [0, 0, 0] }]), /direction/);
});

test('dragging the offset snaps the resulting value to whole millimetres, from a fractional start', () => {
  const start = -81.31717202;
  assert.equal(sectionDragValue('offset', start, 0), start, 'a press alone keeps the typed value');
  assert.equal(sectionDragValue('offset', start, 0.2), -81);
  assert.equal(sectionDragValue('offset', start, -0.4), -82);
  assert.equal(sectionDragValue('offset', start, -1.3), -83);
  assert.equal(sectionDragValue('offset', start, 81.31717202), 0);
  assert.ok(Object.is(sectionDragValue('offset', -0.4, 0.1), 0), 'no negative zero');
  for (let delta = -5; delta <= 5; delta += 0.137) assert.ok(Number.isInteger(sectionDragValue('offset', start, delta)), String(delta));
  assert.equal(sectionDragValue('offset', start, 0.2, true), -81.117, 'Alt drags freely, to three decimals');
  assert.equal(sectionDragValue('offset', 0, 5e9), 1e9, 'within the supported range');
});

test('dragging an angle snaps to whole degrees within ±180°', () => {
  assert.equal(sectionDragValue('tilt0', 10.4, 0.3), 11);
  assert.equal(sectionDragValue('tilt1', -3.2, -0.5), -4);
  assert.equal(sectionDragValue('tilt0', 170, 30), 180);
  assert.equal(sectionDragValue('tilt1', -170, -30), -180);
});

test('arrow keys move Offset and Angle to the next whole millimetre or degree', () => {
  assert.equal(sectionStep('offset', -81.31717202, 1), -81);
  assert.equal(sectionStep('offset', -81.31717202, -1), -82);
  assert.equal(sectionStep('offset', -81, 1), -80);
  assert.equal(sectionStep('offset', -81, -1), -82);
  assert.equal(sectionStep('offset', 2.9999999999, 1), 4, 'float noise counts as the whole number it is');
  assert.ok(Object.is(sectionStep('offset', -1, 1), 0));
  assert.equal(sectionStep('tilt0', 180, 1), 180);
  assert.equal(sectionStep('tilt1', -179.5, -1), -180);
});

test('the provisional fill takes the shown solid bodies\' triangles from the model index', () => {
  const index = new Uint32Array([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
  const faces = [{ body: 'a', start: 0, count: 1 }, { body: 'b', start: 1, count: 2 }, { body: 'a', start: 3, count: 1 }];
  assert.deepEqual([...bodyTriangles(index, faces, ['a'])], [0, 1, 2, 9, 10, 11]);
  assert.deepEqual([...bodyTriangles(index, faces, new Set(['b']))], [3, 4, 5, 6, 7, 8]);
  assert.equal(bodyTriangles(index, faces, []).length, 0);
});
