// Rigid body move as a feature: `{ t: [x, y, z], r: [rx, ry, rz], pivot: [x, y, z] }`.
// Angles are degrees. A point p lands at `pivot + R (p - pivot) + t`, where
// R = Rz · Ry · Rx (extrinsic: X first, then Y, then Z, about world axes through the
// pivot) — the same order the kernel applies them in. Pure maths, no DOM or kernel.
const RAD = Math.PI / 180;
const DEG = 180 / Math.PI;
const clean = (value) => (Object.is(value, -0) || Math.abs(value) < 1e-12 ? 0 : value);

export const identityMove = (pivot = [0, 0, 0]) => ({ t: [0, 0, 0], r: [0, 0, 0], pivot: [...pivot] });
export const copyMove = (move) => move ? { t: [...move.t], r: [...move.r], pivot: [...move.pivot] } : null;

const isVector = (value) => Array.isArray(value) && value.length === 3 && value.every(Number.isFinite);
export function validateMove(move) {
  if (!move || typeof move !== 'object' || !isVector(move.t) || !isVector(move.r) || !isVector(move.pivot)) {
    throw new Error('Move requires finite X/Y/Z distances, X/Y/Z angles and a pivot.');
  }
}
export const isMoveValid = (move) => { try { validateMove(move); return true; } catch { return false; } };

const same = (a, b) => a.every((value, index) => value === b[index]);
export const moveEqual = (a, b) => Boolean(a && b) && same(a.t, b.t) && same(a.r, b.r) && same(a.pivot, b.pivot);
export const isIdentityMove = (move) => move.t.every((value) => value === 0) && move.r.every((value) => value === 0);

export const axisMatrix = (axis, degrees) => {
  const c = Math.cos(degrees * RAD);
  const s = Math.sin(degrees * RAD);
  if (axis === 0) return [[1, 0, 0], [0, c, -s], [0, s, c]];
  if (axis === 1) return [[c, 0, s], [0, 1, 0], [-s, 0, c]];
  return [[c, -s, 0], [s, c, 0], [0, 0, 1]];
};
export const multiply = (a, b) => a.map((row) => [0, 1, 2].map((column) => row[0] * b[0][column] + row[1] * b[1][column] + row[2] * b[2][column]));
export const transformVector = (matrix, v) => matrix.map((row) => row[0] * v[0] + row[1] * v[1] + row[2] * v[2]);
export const transpose = (m) => [0, 1, 2].map((row) => [0, 1, 2].map((column) => m[column][row]));
export const rotationMatrix = ([rx, ry, rz]) => multiply(axisMatrix(2, rz), multiply(axisMatrix(1, ry), axisMatrix(0, rx)));

// Inverse of `rotationMatrix`. At gimbal lock (Y = ±90°) Z is folded into X.
export function eulerFromMatrix(m) {
  const sy = Math.max(-1, Math.min(1, -m[2][0]));
  const ry = Math.asin(sy);
  let rx;
  let rz;
  if (Math.abs(sy) < 1 - 1e-9) {
    rx = Math.atan2(m[2][1], m[2][2]);
    rz = Math.atan2(m[1][0], m[0][0]);
  } else {
    rx = Math.atan2(-m[1][2], m[1][1]);
    rz = 0;
  }
  return [rx, ry, rz].map((value) => clean(Math.round(value * DEG * 1e9) / 1e9));
}

export function applyMove(move, point) {
  const rotated = transformVector(rotationMatrix(move.r), point.map((value, axis) => value - move.pivot[axis]));
  return rotated.map((value, axis) => value + move.pivot[axis] + move.t[axis]);
}

// Where the gizmo sits: the pivot after the move.
export const gizmoCenter = (move) => move.pivot.map((value, axis) => value + move.t[axis]);

// Rotate by `degrees` about a world axis through the gizmo centre, on top of the current pose.
export function rotateAbout(move, axis, degrees) {
  const matrix = multiply(axisMatrix(axis, degrees), rotationMatrix(move.r));
  return { t: [...move.t], r: eulerFromMatrix(matrix), pivot: [...move.pivot] };
}

// Translate the whole pose by a world-space vector.
export const translateBy = (move, delta) => ({ ...copyMove(move), t: move.t.map((value, axis) => value + delta[axis]) });

// Relocate the pivot without disturbing the body: the transform stays identical.
export function withPivot(move, pivot) {
  const offset = move.pivot.map((value, axis) => value - pivot[axis]);
  const turned = transformVector(rotationMatrix(move.r), offset);
  return { t: move.t.map((value, axis) => value + offset[axis] - turned[axis]), r: [...move.r], pivot: [...pivot] };
}

// Drag the pivot by a world-space vector as seen on screen (the gizmo is drawn after the move).
export function dragPivot(move, delta) {
  const back = transformVector(transpose(rotationMatrix(move.r)), delta);
  return withPivot(move, move.pivot.map((value, axis) => value + back[axis]));
}

// ---- Pointer-ray helpers for the gizmo ------------------------------------------
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];

// Signed distance along the unit axis through `point` to the point nearest the ray.
export function closestOnAxis(ray, point, axis) {
  const b = dot(axis, ray.direction);
  const w = sub(point, ray.origin);
  const denominator = 1 - b * b;
  if (denominator < 1e-6) return null;
  return (b * dot(ray.direction, w) - dot(axis, w)) / denominator;
}

// Where the ray meets the plane through `point` with unit `normal`; null when edge-on or behind.
export function intersectPlane(ray, point, normal) {
  const denominator = dot(normal, ray.direction);
  if (Math.abs(denominator) < 1e-3) return null;
  const distance = dot(normal, sub(point, ray.origin)) / denominator;
  if (distance <= 0) return null;
  return ray.origin.map((value, axis) => value + ray.direction[axis] * distance);
}

// Basis of the plane perpendicular to `axis`, right-handed about it (u × v = axis).
export const PLANE_BASIS = [[[0, 1, 0], [0, 0, 1]], [[0, 0, 1], [1, 0, 0]], [[1, 0, 0], [0, 1, 0]]];
export function angleAround(axis, centre, point) {
  const [u, v] = PLANE_BASIS[axis];
  const offset = sub(point, centre);
  return Math.atan2(dot(offset, v), dot(offset, u)) * DEG;
}
// Smallest signed difference between two angles, in (-180, 180].
export const angleDelta = (from, to) => {
  let delta = (to - from) % 360;
  if (delta > 180) delta -= 360;
  if (delta <= -180) delta += 360;
  return delta;
};
