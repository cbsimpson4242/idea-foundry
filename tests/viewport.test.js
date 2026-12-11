import assert from 'node:assert/strict';
import { test } from 'node:test';
import { geometryFromMesh, originExtent, planePickExtent, tintRanges } from '../src/viewport.js';
import { ORIGIN_PIXELS } from '../src/reference-geometry.js';

test('Three.js geometry preserves kernel vertices, normals, and triangle winding', () => {
  const input = { vertices: [0, 0, 0, 2, 0, 0, 0, 3, 0], normals: [0, 0, 1, 0, 0, 1, 0, 0, 1], triangles: [0, 1, 2] };
  const geometry = geometryFromMesh(input);
  try {
    assert.deepEqual([...geometry.getAttribute('position').array], input.vertices);
    assert.deepEqual([...geometry.getAttribute('normal').array], input.normals);
    assert.deepEqual([...geometry.index.array], input.triangles);
    assert.ok(geometry.boundingSphere.radius > 0);
  } finally {
    geometry.dispose();
  }
});

test('while a command picks a plane the origin follows the zoom, never smaller than 6 mm or the compact origin', () => {
  assert.equal(planePickExtent(20), 6, 'zoomed in close it stays at least 6 mm');
  assert.equal(planePickExtent(200), 30);
  assert.equal(planePickExtent(2000), 300, 'zoomed far out it grows with the camera distance');
  assert.equal(planePickExtent(200, 45), 45, 'never smaller than the compact origin drawn at that moment');
});

test('the compact origin is a constant size on screen: 64 px at the origin, whatever the zoom or model', () => {
  assert.equal(ORIGIN_PIXELS, 64);
  assert.equal(originExtent(0.5), 32, 'half a millimetre per pixel: a 32 mm patch');
  assert.equal(originExtent(0.01), 0.64, 'zoomed in on a detail: under a millimetre, still 64 px');
  assert.equal(originExtent(20), 1280, 'zoomed far out on a large assembly: over a metre, still 64 px');
  for (const bad of [0, -1, NaN, Infinity, undefined]) assert.equal(originExtent(bad), 0, `${bad} px scale draws nothing`);
});

test('tint ranges cover the face records once, ascending, with touching ranges merged', () => {
  const face = (start, count) => ({ start, count });
  assert.deepEqual(tintRanges([]), []);
  assert.deepEqual(tintRanges([face(10, 4), face(0, 2), face(2, 3), face(20, 1), face(14, 2)]), [[0, 5], [10, 6], [20, 1]]);
  assert.deepEqual(tintRanges([face(0, 10), face(3, 2)]), [[0, 10]], 'a range inside another adds nothing');
  assert.deepEqual(tintRanges([face(5, 0), face(7, 1)]), [[7, 1]], 'empty records draw nothing');
});
