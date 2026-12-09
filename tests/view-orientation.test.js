import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  VIEW_FACES, faceRegions, cssFaceMatrix, normalizeViewDirection, interpolateDirection, gridLevel, describeDirection,
} from '../src/view-orientation.js';

const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const close = (actual, expected, epsilon = 1e-9) => actual.forEach((value, index) =>
  assert.ok(Math.abs(value - expected[index]) < epsilon, `${actual} != ${expected}`));

// World -> view rotation of a camera at -Y looking along +Y with Z up (the Front view).
const FRONT_CAMERA = [[1, 0, 0], [0, 0, 1], [0, -1, 0]];

test('every cube face frame is right-handed and outward-facing', () => {
  assert.equal(VIEW_FACES.length, 6);
  for (const face of VIEW_FACES) close(cross(face.right, face.up), face.normal);
});

test('the cube exposes 6 faces, 12 edges and 8 corners, each shared region keyed once', () => {
  const regions = VIEW_FACES.flatMap(faceRegions);
  const byKey = new Map();
  for (const region of regions) byKey.set(region.key, region);
  assert.equal(regions.length, 54);
  assert.equal(byKey.size, 26);
  const kinds = [...byKey.values()].map((region) => region.kind);
  assert.equal(kinds.filter((kind) => kind === 'face').length, 6);
  assert.equal(kinds.filter((kind) => kind === 'edge').length, 12);
  assert.equal(kinds.filter((kind) => kind === 'corner').length, 8);
  assert.deepEqual(describeDirection([1, -1, 1]), { name: 'Top Front Right', kind: 'corner' });
  assert.deepEqual(describeDirection([0, -1, 0]), { name: 'Front', kind: 'face' });
});

test('Front view draws the Front face flat and facing the viewer, others edge-on or away', () => {
  const matrixOf = (name) => cssFaceMatrix(VIEW_FACES.find((face) => face.name === name), FRONT_CAMERA, 60);
  close(matrixOf('Front'), [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 30, 1]);
  assert.equal(matrixOf('Back')[10], -1, 'Back faces away from the viewer');
  assert.ok(matrixOf('Back')[14] < 0);
  // Top face lies on the cube's upper edge: its normal points up the screen (CSS -y).
  close(matrixOf('Top').slice(8, 11), [0, -1, 0]);
  assert.equal(matrixOf('Right')[8], 1, 'Right face normal points to screen right');
  assert.ok(matrixOf('Right').slice(0, 12).every(Number.isFinite));
});

test('view directions are normalised, poles are nudged toward Front, and zero is refused', () => {
  close(normalizeViewDirection([0, -5, 0]), [0, -1, 0]);
  const top = normalizeViewDirection([0, 0, 1]);
  assert.ok(top[1] < 0 && top[1] > -1e-3 && top[2] > 0.999999);
  const bottom = normalizeViewDirection([0, 0, -1]);
  assert.ok(bottom[1] < 0 && bottom[2] < -0.999999);
  assert.ok(Math.abs(Math.hypot(...top) - 1) < 1e-12);
  assert.throws(() => normalizeViewDirection([0, 0, 0]), RangeError);
});

test('direction interpolation takes the short way round and never crosses a pole', () => {
  const from = normalizeViewDirection([1, -1, 1]);
  const to = normalizeViewDirection([-1, -1, 1]);
  const middle = interpolateDirection(from, to, 0.5);
  assert.ok(middle[1] < -0.5, 'passes through the Front side, not the Back');
  const back = normalizeViewDirection([0, 1, 0]);
  const front = normalizeViewDirection([0, -1, 0]);
  for (const t of [0.25, 0.5, 0.75]) {
    const step = interpolateDirection(back, front, t);
    assert.ok(Math.abs(Math.hypot(...step) - 1) < 1e-12);
    assert.ok(Math.abs(step[2]) < 1e-9, 'stays on the horizon instead of going over the top');
  }
  close(interpolateDirection(from, to, 1), to);
  close(interpolateDirection(from, to, 0), from);
});

test('grid detail steps by decades and fades continuously between them', () => {
  assert.deepEqual(Object.keys(gridLevel(100)), ['scale', 'fade']);
  const near = gridLevel(60);
  assert.equal(near.scale, 10);
  assert.ok(Math.abs(near.fade) < 1e-9);
  const later = gridLevel(599.99);
  assert.equal(later.scale, 10);
  assert.ok(later.fade > 0.99 && later.fade < 1);
  assert.equal(gridLevel(600.01).scale, 100);
  assert.ok(gridLevel(600.01).fade < 0.01);
  assert.ok(Number.isFinite(gridLevel(0).scale));
});

test("only the six exact face directions count as orthographic CAD views", async () => {
  const { isFaceDirection } = await import("../src/view-orientation.js");
  for (const face of VIEW_FACES) assert.equal(isFaceDirection(face.normal), true, face.name);
  assert.equal(isFaceDirection([0, -1e-4, 1]), true, "the pole-nudged Top direction is still a face view");
  assert.equal(isFaceDirection([0, 0, -3]), true);
  for (const edgeOrCorner of [[0, -1, 1], [1, -1, 1], [1, -1.4, 1], [1, 1, 0], [0.5, -0.7, 0.5]]) assert.equal(isFaceDirection(edgeOrCorner), false, String(edgeOrCorner));
  assert.equal(isFaceDirection([0, 0, 0]), false);
});
