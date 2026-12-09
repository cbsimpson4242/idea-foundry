// Support planes. A plane is one of
//   - an origin-plane name: 'XY' | 'XZ' | 'YZ';
//   - an axis-aligned plane `{ axis, sign, offset }`: it sits at coordinate `offset` on
//     `axis` and its outward normal points along `sign` (+1 / -1) of that axis;
//   - a free plane `{ origin, right, up }` for a flat face at any angle (for instance a
//     face of a rotated body). `right` and `up` are orthonormal, the outward normal is
//     right × up, and `origin` is the world origin projected onto the plane.
// Every plane has the same frame (origin, right, up, normal), so every primitive can be
// placed on an origin plane or on any flat face, whatever its orientation. Faces whose
// normal is a world axis are always kept in the axis-aligned form, so models that were
// never rotated behave exactly as before.
const INDEX = { x: 0, y: 1, z: 2 };
export const AXIS_NAMES = Object.keys(INDEX);

// In-plane directions for each outward normal. right × up = normal in every case, and
// side faces keep +Z as "up" so a face reads upright whichever way it points.
const BASES = {
  '+z': { right: [1, 0, 0], up: [0, 1, 0] },
  '-z': { right: [1, 0, 0], up: [0, -1, 0] },
  '+x': { right: [0, 1, 0], up: [0, 0, 1] },
  '-x': { right: [0, -1, 0], up: [0, 0, 1] },
  '+y': { right: [-1, 0, 0], up: [0, 0, 1] },
  '-y': { right: [1, 0, 0], up: [0, 0, 1] },
};

export const NAMED_PLANES = Object.freeze({
  XY: Object.freeze({ axis: 'z', sign: 1, offset: 0 }),
  XZ: Object.freeze({ axis: 'y', sign: -1, offset: 0 }),
  YZ: Object.freeze({ axis: 'x', sign: 1, offset: 0 }),
});
export const PLANE_NAMES = Object.keys(NAMED_PLANES);

export const normalKey = (axis, sign) => `${sign > 0 ? '+' : '-'}${axis}`;
export const unitVector = (axis, sign = 1) => [0, 1, 2].map((index) => (index === INDEX[axis] ? sign : 0));
const round = (value) => Math.round(value * 1e9) / 1e9 + 0; // + 0 turns -0 into 0
const roundAll = (vector) => vector.map((value) => round(value) + 0);
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const isVector = (value) => Array.isArray(value) && value.length === 3 && value.every(Number.isFinite);

// How close a unit normal must be to a world axis for its face to be an axis-aligned plane.
const AXIS_SNAP = 1e-5;
const FRAME_TOLERANCE = 1e-6;

const isFreePlane = (plane) => Boolean(plane) && typeof plane === 'object' && Object.hasOwn(plane, 'right');
// Origin planes and `{ axis, sign, offset }` planes (the world-axis-aligned kind).
export const isAxisPlane = (plane) => !isFreePlane(plane);

export function isValidPlane(plane) {
  if (typeof plane === 'string') return Object.hasOwn(NAMED_PLANES, plane);
  if (isFreePlane(plane)) {
    const { origin, right, up } = plane;
    if (![origin, right, up].every(isVector)) return false;
    const reach = Math.max(1, Math.hypot(...origin));
    return Math.abs(Math.hypot(...right) - 1) <= FRAME_TOLERANCE && Math.abs(Math.hypot(...up) - 1) <= FRAME_TOLERANCE &&
      Math.abs(dot(right, up)) <= FRAME_TOLERANCE && Math.abs(dot(origin, right)) <= FRAME_TOLERANCE * reach &&
      Math.abs(dot(origin, up)) <= FRAME_TOLERANCE * reach;
  }
  return Boolean(plane) && typeof plane === 'object' && Object.hasOwn(INDEX, plane.axis) &&
    (plane.sign === 1 || plane.sign === -1) && Number.isFinite(plane.offset);
}

// Canonical `{ axis, sign, offset }` for a named or explicit axis-aligned plane.
export function planeParts(plane) {
  if (!isValidPlane(plane) || isFreePlane(plane)) throw new Error('Unknown support plane.');
  const { axis, sign, offset } = typeof plane === 'string' ? NAMED_PLANES[plane] : plane;
  return { axis, sign, offset: round(offset) };
}

// The plane in canonical, rounded form (for storing in a document).
export function canonicalPlane(plane) {
  if (!isValidPlane(plane)) throw new Error('Unknown support plane.');
  if (!isFreePlane(plane)) return planeParts(plane);
  return { origin: roundAll(plane.origin), right: roundAll(plane.right), up: roundAll(plane.up) };
}

// Origin and in-plane axes. The origin is the world origin projected onto the plane, so
// plane coordinates stay on the world grid whichever face is chosen.
export function frameOf(plane) {
  if (isFreePlane(plane)) {
    if (!isValidPlane(plane)) throw new Error('Unknown support plane.');
    const { right, up, origin } = plane;
    const normal = cross(right, up);
    return { right, up, normal, origin, axis: null, sign: null, offset: dot(origin, normal) };
  }
  const { axis, sign, offset } = planeParts(plane);
  const { right, up } = BASES[normalKey(axis, sign)];
  const normal = unitVector(axis, sign);
  return { right, up, normal, origin: unitVector(axis, offset), axis, sign, offset };
}

// The plane through `point` with outward unit `normal`: axis-aligned when the normal is a
// world axis, otherwise a free plane whose "up" is world +Z projected into the plane.
export function planeFromNormal(normal, point, snap = AXIS_SNAP) {
  const length = Math.hypot(...normal);
  const n = normal.map((component) => component / length);
  for (const axis of AXIS_NAMES) {
    const component = n[INDEX[axis]];
    // Compare the off-axis components, not 1 - cos(theta): the latter is quadratic
    // and silently flattens small intentional angles, breaking their face/edge references.
    if (Math.hypot(...n.filter((_, index) => index !== INDEX[axis])) <= snap) {
      return { axis, sign: component > 0 ? 1 : -1, offset: round(point[INDEX[axis]]) };
    }
  }
  const lift = dot([0, 0, 1], n);
  const rawUp = [0, 0, 1].map((component, axis) => component - lift * n[axis]);
  const upLength = Math.hypot(...rawUp);
  const up = rawUp.map((component) => component / upLength);
  const right = cross(up, n);
  const distance = dot(point, n);
  return canonicalPlane({ origin: n.map((component) => component * distance), right, up });
}

export const samePlane = (a, b, tolerance = 1e-6) => {
  if (!isValidPlane(a) || !isValidPlane(b)) return false;
  const p = frameOf(a);
  const q = frameOf(b);
  return dot(p.normal, q.normal) >= 1 - 1e-9 && Math.abs(dot(p.origin, p.normal) - dot(q.origin, q.normal)) <= tolerance;
};

// World position of plane coordinates (u, v) lifted `height` along the plane normal.
export function planePoint(plane, u, v, height = 0) {
  const { right, up, normal, origin } = frameOf(plane);
  return [0, 1, 2].map((axis) => origin[axis] + right[axis] * u + up[axis] * v + normal[axis] * height);
}

// The same plane moved `lift` along its outward normal (a feature lifted off its support).
// Zero (or absent) returns the plane unchanged, so unlifted models are untouched.
export function liftPlane(plane, lift = 0) {
  if (!lift) return plane;
  if (!isValidPlane(plane)) throw new Error('Unknown support plane.');
  if (isFreePlane(plane)) {
    const { normal, origin } = frameOf(plane);
    return canonicalPlane({ ...plane, origin: origin.map((component, axis) => component + normal[axis] * lift) });
  }
  const { axis, sign, offset } = planeParts(plane);
  return { axis, sign, offset: round(offset + sign * lift) };
}

// World point -> plane coordinates (u, v).
export function toPlaneCoordinates(plane, point) {
  const { right, up } = frameOf(plane);
  return [0, 1, 2].reduce((sum, axis) => [sum[0] + right[axis] * point[axis], sum[1] + up[axis] * point[axis]], [0, 0]);
}

// Names for the faces of a feature: world-axis keys (`+z`) for features on axis-aligned
// planes, and local keys (`+n` along the extrusion, `+r` / `+u` along the sketch axes) for
// features on a free plane, whose faces have no world-axis normal.
export const FACE_NAMES = {
  '+z': 'top', '-z': 'bottom', '+x': 'right', '-x': 'left', '+y': 'back', '-y': 'front',
  '+n': 'top', '-n': 'bottom', '+r': 'right', '-r': 'left', '+u': 'back', '-u': 'front',
};
