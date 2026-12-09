import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  angleAround, angleDelta, applyMove, closestOnAxis, dragPivot, eulerFromMatrix, gizmoCenter, identityMove, intersectPlane,
  isIdentityMove, isMoveValid, moveEqual, rotateAbout, rotationMatrix, translateBy, validateMove, withPivot,
} from '../src/move-math.js';

const near = (actual, expected, message, tolerance = 1e-9) => {
  assert.equal(actual.length, expected.length, message);
  actual.forEach((value, index) => assert.ok(Math.abs(value - expected[index]) < tolerance, `${message}: ${actual} vs ${expected}`));
};

test('a move places a point at pivot + R (p − pivot) + t', () => {
  near(applyMove({ t: [1, 2, 3], r: [0, 0, 0], pivot: [5, 5, 5] }, [0, 0, 0]), [1, 2, 3], 'pure translation');
  near(applyMove({ t: [0, 0, 0], r: [0, 0, 90], pivot: [0, 0, 0] }, [1, 0, 0]), [0, 1, 0], 'Z quarter turn');
  near(applyMove({ t: [0, 0, 0], r: [90, 0, 0], pivot: [0, 0, 0] }, [0, 1, 0]), [0, 0, 1], 'X quarter turn');
  near(applyMove({ t: [0, 0, 0], r: [0, 90, 0], pivot: [0, 0, 0] }, [0, 0, 1]), [1, 0, 0], 'Y quarter turn');
  near(applyMove({ t: [0, 0, 0], r: [0, 0, 180], pivot: [10, 0, 0] }, [20, 0, 0]), [0, 0, 0], 'rotates about the pivot, not the origin');
  near(applyMove({ t: [0, 0, 5], r: [0, 0, 90], pivot: [1, 0, 0] }, [2, 0, 0]), [1, 1, 5], 'rotation then translation');
});

test('X, Y then Z extrinsic order is what the kernel applies', () => {
  // Rx(90) sends +Y to +Z, then Rz(90) leaves +Z alone: the order is observable.
  near(applyMove({ t: [0, 0, 0], r: [90, 0, 90], pivot: [0, 0, 0] }, [0, 1, 0]), [0, 0, 1], 'X before Z');
  near(applyMove({ t: [0, 0, 0], r: [90, 0, 90], pivot: [0, 0, 0] }, [1, 0, 0]), [0, 1, 0], 'X axis only sees Z');
});

test('euler angles round-trip through the rotation matrix, including near gimbal lock', () => {
  for (const r of [[0, 0, 0], [30, 20, 10], [-45, 60, 170], [10, -80, -120], [179, 0, -179], [0, 90, 0], [25, -90, 0]]) {
    const back = eulerFromMatrix(rotationMatrix(r));
    const a = rotationMatrix(r).flat();
    const b = rotationMatrix(back).flat();
    near(a, b, `rotation ${r} reproduced by ${back}`, 1e-7);
  }
});

test('rotating about a world axis keeps the gizmo centre and composes on top of the pose', () => {
  const start = { t: [5, 0, 0], r: [0, 0, 0], pivot: [1, 1, 1] };
  const turned = rotateAbout(start, 2, 90);
  near(turned.r, [0, 0, 90], 'plain Z turn');
  near(gizmoCenter(turned), gizmoCenter(start), 'centre fixed');
  // The X turn happens about the world X axis after the existing Z turn.
  const expected = applyMove({ t: [5, 0, 0], r: [0, 0, 90], pivot: [1, 1, 1] }, [1, 2, 1]);
  const viaMatrix = applyMove(rotateAbout({ t: [5, 0, 0], r: [0, 0, 90], pivot: [1, 1, 1] }, 0, 90), [1, 2, 1]);
  const centre = gizmoCenter(start);
  const offset = expected.map((v, i) => v - centre[i]);
  near(viaMatrix.map((v, i) => v - centre[i]), [offset[0], -offset[2], offset[1]], 'world-X quarter turn of the offset from the centre');
});

test('moving the pivot never moves the body', () => {
  const move = { t: [3, -2, 7], r: [20, 35, -50], pivot: [1, 2, 3] };
  for (const p of [[0, 0, 0], [10, 5, -4], [-3, 8, 2]]) {
    const before = applyMove(move, p);
    const after = applyMove(withPivot(move, [9, -4, 6]), p);
    near(after, before, `pose unchanged for ${p}`, 1e-9);
  }
});

test('dragging the pivot follows the pointer in the world as drawn', () => {
  const move = { t: [3, -2, 7], r: [20, 35, -50], pivot: [1, 2, 3] };
  const delta = [4, -1, 2];
  const dragged = dragPivot(move, delta);
  near(gizmoCenter(dragged), gizmoCenter(move).map((v, i) => v + delta[i]), 'gizmo centre moved by the drag');
  near(applyMove(dragged, [7, 7, 7]), applyMove(move, [7, 7, 7]), 'body stayed put');
});

test('translateBy, equality, identity and validation', () => {
  const move = translateBy(identityMove([1, 2, 3]), [4, 5, 6]);
  near(move.t, [4, 5, 6], 'translated');
  assert.equal(isIdentityMove(identityMove()), true);
  assert.equal(isIdentityMove(move), false);
  assert.equal(moveEqual(move, { ...move, t: [4, 5, 6] }), true);
  assert.equal(moveEqual(move, identityMove([1, 2, 3])), false);
  assert.equal(moveEqual(null, move), false);
  for (const bad of [null, {}, { ...move, t: [1, 2] }, { ...move, r: [NaN, 0, 0] }, { ...move, pivot: [0, 0, Infinity] }, { ...move, t: ['1', 0, 0] }]) {
    assert.equal(isMoveValid(bad), false);
    assert.throws(() => validateMove(bad), /finite X\/Y\/Z/);
  }
  assert.equal(isMoveValid(move), true);
});

test('pointer rays resolve to axis distances, plane points and angles', () => {
  // Looking straight down −Z at x = 3, y = 0: the nearest point on the X axis is x = 3.
  const down = { origin: [3, 0, 50], direction: [0, 0, -1] };
  assert.ok(Math.abs(closestOnAxis(down, [0, 0, 0], [1, 0, 0]) - 3) < 1e-9);
  assert.ok(Math.abs(closestOnAxis(down, [1, 0, 0], [1, 0, 0]) - 2) < 1e-9, 'relative to the axis origin');
  assert.equal(closestOnAxis(down, [0, 0, 0], [0, 0, 1]), null, 'a ray parallel to the axis has no answer');
  near(intersectPlane(down, [0, 0, 10], [0, 0, 1]), [3, 0, 10], 'plane hit');
  assert.equal(intersectPlane(down, [0, 0, 10], [1, 0, 0]), null, 'edge-on plane');
  assert.equal(intersectPlane({ origin: [0, 0, 0], direction: [0, 0, 1] }, [0, 0, -5], [0, 0, 1]), null, 'plane behind the eye');
  assert.ok(Math.abs(angleAround(2, [0, 0, 0], [0, 1, 0]) - 90) < 1e-9, 'Z: +Y is a positive quarter turn from +X');
  assert.ok(Math.abs(angleAround(0, [0, 0, 0], [0, 0, 1]) - 90) < 1e-9, 'X: +Z is a positive quarter turn from +Y');
  assert.ok(Math.abs(angleAround(1, [0, 0, 0], [1, 0, 0]) - 90) < 1e-9, 'Y: +X is a positive quarter turn from +Z');
  assert.equal(angleDelta(170, -170), 20);
  assert.equal(angleDelta(-170, 170), -20);
  assert.equal(angleDelta(0, 180), 180);
});
