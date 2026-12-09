import assert from 'node:assert/strict';
import { test } from 'node:test';
import { alignMove, alignOptions, nextAlignAngle, validateAlign } from '../src/align.js';
import { applyMove, rotationMatrix, transformVector } from '../src/move-math.js';

const close = (a, b, message, tolerance = 1e-9) => a.forEach((value, index) => assert.ok(Math.abs(value - b[index]) <= tolerance * Math.max(1, Math.abs(b[index])), `${message}: ${a} vs ${b}`));
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const sub = (a, b) => a.map((value, axis) => value - b[axis]);
const norm = (a) => Math.hypot(...a);
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (a) => a.map((value) => value / norm(a));
// The From geometry after the move.
function moved(move, geometry) {
  const turn = (v) => transformVector(rotationMatrix(move.r), v);
  if (geometry.kind === 'point') return { kind: 'point', point: applyMove(move, geometry.point) };
  if (geometry.kind === 'line') return { kind: 'line', point: applyMove(move, geometry.point), dir: turn(geometry.dir) };
  return { kind: 'plane', origin: applyMove(move, geometry.origin), normal: turn(geometry.normal) };
}
const point = (p) => ({ kind: 'point', point: p });
const line = (p, d) => ({ kind: 'line', point: p, dir: unit(d) });
const plane = (o, n) => ({ kind: 'plane', origin: o, normal: unit(n) });
const onLine = (p, l) => norm(cross(sub(p, l.point), l.dir));
const offPlane = (p, q) => dot(sub(p, q.origin), q.normal);

const FROMS = [point([1, 2, 3]), line([5, 0, 10], [1, 0, 0]), plane([5, 5, 10], [0, 0, 1])];
const TOS = [point([40, -3, 7]), line([30, 10, 0], [0, 1, 1]), plane([30, 0, 5], [1, 2, 2])];

test('every From → To pairing makes the From geometry coincide with the To geometry, for each flip and angle', () => {
  for (const from of FROMS) for (const to of TOS) for (const flip of [false, true]) for (const angle of [0, 90, 180, 270, 37]) {
    const label = `${from.kind}→${to.kind} flip=${flip} angle=${angle}`;
    const move = alignMove(from, to, { flip, angle });
    const after = moved(move, from);
    // Rotations are proper (det +1, orthonormal): the bodies are not mirrored or distorted.
    const m = rotationMatrix(move.r);
    assert.ok(Math.abs(dot(cross(m[0], m[1]), m[2]) - 1) < 1e-9, `${label}: proper rotation`);
    if (to.kind === 'point') {
      if (after.kind === 'point') close(after.point, to.point, label);
      else if (after.kind === 'line') assert.ok(onLine(to.point, after) < 1e-9, `${label}: the To point lies on the moved line`);
      else assert.ok(Math.abs(offPlane(to.point, after)) < 1e-9, `${label}: the To point lies in the moved plane`);
    } else if (to.kind === 'line') {
      if (after.kind === 'point') assert.ok(onLine(after.point, to) < 1e-9, `${label}: point on the line`);
      else if (after.kind === 'line') {
        close(after.point, to.point, `${label}: anchor on anchor`);
        close(after.dir, to.dir.map((value) => value * (flip ? -1 : 1)), `${label}: direction`);
      } else {
        assert.ok(Math.abs(dot(after.normal, to.dir)) < 1e-9, `${label}: the plane contains the line direction`);
        assert.ok(Math.abs(offPlane(to.point, after)) < 1e-9, `${label}: and its point`);
      }
    } else if (after.kind === 'point') assert.ok(Math.abs(offPlane(after.point, to)) < 1e-9, `${label}: point in the plane`);
    else if (after.kind === 'line') {
      assert.ok(Math.abs(dot(after.dir, to.normal)) < 1e-9, `${label}: the line lies in the plane`);
      assert.ok(Math.abs(offPlane(after.point, to)) < 1e-9, `${label}: through its point`);
    } else {
      close(after.origin, to.origin, `${label}: centre on centre`);
      close(after.normal, to.normal.map((value) => value * (flip ? 1 : -1)), `${label}: face to face (flip: same way)`);
    }
  }
});

test('Angle turns the solution about the To line or the To plane normal; four 90° steps cycle back', () => {
  const from = plane([5, 5, 10], [0, 0, 1]);
  const to = plane([0, 0, 0], [0, 0, 1]);
  const at = (angle) => alignMove(from, to, { angle });
  const corner = [10, 10, 10];
  const base = applyMove(at(0), corner);
  const quarter = applyMove(at(90), corner);
  close([norm(sub(base, to.origin))], [norm(sub(quarter, to.origin))], 'the same distance from the axis');
  assert.ok(norm(sub(base, quarter)) > 1, 'a different orientation');
  close(applyMove(at(360), corner), base, 'a full turn is the start again');
  assert.deepEqual([0, 90, 180, 270].map(nextAlignAngle), [90, 180, 270, 0]);
  assert.equal(nextAlignAngle(45), 180, 'off-step angles snap to the next quarter');
});

test('face to face of two boxes: the moving top face meets the target side face', () => {
  // Box A [0,10]^3, top face +z at z = 10; box B [30,40]x[0,10]x[0,10], left face -x at x = 30.
  const move = alignMove(plane([5, 5, 10], [0, 0, 1]), plane([30, 5, 5], [-1, 0, 0]), {});
  close(applyMove(move, [5, 5, 10]), [30, 5, 5], 'centres meet');
  const corners = [0, 10].flatMap((x) => [0, 10].flatMap((y) => [0, 10].map((z) => applyMove(move, [x, y, z]))));
  const xs = corners.map((c) => c[0]);
  close([Math.max(...xs)], [30], 'A sits against B on its left, not inside it', 1e-9);
  close([Math.min(...xs)], [20], 'A is 10 wide in X now', 1e-9);
});

test('edge to edge: midpoints meet and directions agree (or oppose with Flip)', () => {
  const from = line([5, 0, 10], [1, 0, 0]);
  const to = line([30, 5, 10], [0, 1, 0]);
  const plain = alignMove(from, to, {});
  close(applyMove(plain, [5, 0, 10]), [30, 5, 10], 'midpoint on midpoint');
  close(transformVector(rotationMatrix(plain.r), [1, 0, 0]), [0, 1, 0], 'X turns onto Y');
  const flipped = alignMove(from, to, { flip: true });
  close(transformVector(rotationMatrix(flipped.r), [1, 0, 0]), [0, -1, 0], 'Flip reverses it');
});

test('undefined pairings are refused; options say what applies', () => {
  assert.throws(() => alignMove(line([0, 0, 0], [0, 0, 1]), plane([0, 0, 0], [0, 0, 1]), {}), /perpendicular to the To plane/);
  assert.throws(() => alignMove(plane([0, 0, 0], [0, 0, 1]), line([0, 0, 0], [0, 0, 1]), {}), /cannot contain it/);
  assert.deepEqual(alignOptions('point', 'plane'), { flip: false, angle: false });
  assert.deepEqual(alignOptions('plane', 'plane'), { flip: true, angle: true });
  assert.deepEqual(alignOptions('line', 'point'), { flip: false, angle: false });
  const face = (body) => ({ kind: 'face', body, face: 0, n: 6, at: { origin: [0, 0, 0], normal: [0, 0, 1] } });
  validateAlign({ from: face('f1'), to: face('f2'), flip: true, angle: 90 });
  assert.throws(() => validateAlign({ from: face('f1'), to: face('f2'), angle: 1000 }), /at most 360/);
  assert.throws(() => validateAlign({ from: face('f1') }), /Select the To geometry/);
  assert.throws(() => validateAlign({ from: face('f1'), to: face('f2'), flip: 'yes' }), /Flip/);
});
