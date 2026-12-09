import assert from 'node:assert/strict';
import { test } from 'node:test';
import { geometryFromMesh, originExtent, planePickExtent, tintRanges } from '../src/viewport.js';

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

test('while a command picks a plane the origin follows the zoom, never smaller than the compact origin', () => {
  assert.equal(planePickExtent(20), 6, 'zoomed in close it stays the compact origin');
  assert.equal(planePickExtent(200), 30);
  assert.equal(planePickExtent(2000), 300, 'zoomed far out it grows with the camera distance');
});

test('origin stays compact regardless of model size', () => {
  const input = { vertices: [-200, -50, 0, 200, -50, 0, 0, 50, 90], normals: [0, 0, 1, 0, 0, 1, 0, 0, 1], triangles: [0, 1, 2] };
  const geometry = geometryFromMesh(input);
  try {
    assert.equal(originExtent(null), 6);
    assert.equal(originExtent(geometry.boundingBox), 6, 'large models do not grow the origin');
    const small = geometryFromMesh({ ...input, vertices: [-1, -1, 0, 1, -1, 0, 0, 1, 1] });
    assert.equal(originExtent(small.boundingBox), 6, 'tiny models do not shrink it');
    small.dispose();
  } finally {
    geometry.dispose();
  }
});

test('tint ranges cover the face records once, ascending, with touching ranges merged', () => {
  const face = (start, count) => ({ start, count });
  assert.deepEqual(tintRanges([]), []);
  assert.deepEqual(tintRanges([face(10, 4), face(0, 2), face(2, 3), face(20, 1), face(14, 2)]), [[0, 5], [10, 6], [20, 1]]);
  assert.deepEqual(tintRanges([face(0, 10), face(3, 2)]), [[0, 10]], 'a range inside another adds nothing');
  assert.deepEqual(tintRanges([face(5, 0), face(7, 1)]), [[7, 1]], 'empty records draw nothing');
});
