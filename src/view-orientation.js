// Pure view-orientation math shared by the viewport, the ViewCube, and their tests.
// World space is Z-up: the model sits on the XY floor, "Front" looks along +Y from -Y.

// Camera-direction offset (target -> camera) used by the Home view and Fit view.
export const HOME_DIRECTION = [1, -1.4, 1];
// A view straight down/up the Z axis would have no defined screen "up" with a Z-up
// camera, so nudge it toward the Front side. This also pins Top/Bottom orientation.
const POLE_EPSILON = 1e-4;

// Face frames: `normal` points out of the cube; `right`/`up` are the on-screen directions
// when that face is viewed head-on from outside. right x up === normal for every face.
export const VIEW_FACES = [
  { name: 'Front', normal: [0, -1, 0], right: [1, 0, 0], up: [0, 0, 1] },
  { name: 'Back', normal: [0, 1, 0], right: [-1, 0, 0], up: [0, 0, 1] },
  { name: 'Right', normal: [1, 0, 0], right: [0, 1, 0], up: [0, 0, 1] },
  { name: 'Left', normal: [-1, 0, 0], right: [0, -1, 0], up: [0, 0, 1] },
  { name: 'Top', normal: [0, 0, 1], right: [1, 0, 0], up: [0, 1, 0] },
  { name: 'Bottom', normal: [0, 0, -1], right: [1, 0, 0], up: [0, -1, 0] },
];

const add = (a, b, scale = 1) => a.map((value, index) => value + b[index] * scale);

// Name a cube direction like "Top Front Right" from its non-zero components.
export function describeDirection(direction) {
  const [x, y, z] = direction;
  const parts = [z > 0 ? 'Top' : z < 0 ? 'Bottom' : '', y < 0 ? 'Front' : y > 0 ? 'Back' : '',
    x > 0 ? 'Right' : x < 0 ? 'Left' : ''].filter(Boolean);
  const count = parts.length;
  return { name: parts.join(' '), kind: count === 1 ? 'face' : count === 2 ? 'edge' : 'corner' };
}

// The 3 x 3 clickable regions of a face: centre = face, sides = edges, corners = corners.
// Regions on neighbouring faces that share an edge or corner get the same `key`.
export function faceRegions(face) {
  const regions = [];
  for (const row of [1, 0, -1]) {
    for (const column of [-1, 0, 1]) {
      const direction = add(add(face.normal, face.right, column), face.up, row);
      regions.push({ column, row, direction, key: direction.join(','), ...describeDirection(direction) });
    }
  }
  return regions;
}

// matrix3d() values (column-major) placing a size x size face div, drawn about its own
// centre, into view space. `rotation` is the 3x3 world->view rotation, row-major. CSS has
// y down and is left-handed relative to three.js view space, hence the y flip below.
export function cssFaceMatrix(face, rotation, size) {
  const down = face.up.map((value) => -value);
  const apply = (vector) => {
    const view = rotation.map((row) => row[0] * vector[0] + row[1] * vector[1] + row[2] * vector[2]);
    return [view[0], -view[1], view[2]];
  };
  const [ux, uy, uz] = apply(face.right);
  const [dx, dy, dz] = apply(down);
  const [nx, ny, nz] = apply(face.normal);
  const [tx, ty, tz] = apply(face.normal.map((value) => value * size / 2));
  return [ux, uy, uz, 0, dx, dy, dz, 0, nx, ny, nz, 0, tx, ty, tz, 1];
}

// True for the six straight-on face directions (ViewCube face centres, including the
// pole-nudged Top/Bottom). Those are the views drawn orthographically; edges, corners,
// Home and free orbiting stay in perspective.
export function isFaceDirection(direction) {
  const length = Math.hypot(...direction);
  if (!(length > 0) || !Number.isFinite(length)) return false;
  return Math.max(...direction.map(Math.abs)) / length > 1 - 1e-6;
}

// Unit camera offset for a requested view, avoiding the exact-pole degeneracy.
export function normalizeViewDirection(direction) {
  let [x, y, z] = direction;
  const length = Math.hypot(x, y, z);
  if (!(length > 0) || !Number.isFinite(length)) throw new RangeError('View direction must be a finite non-zero vector');
  [x, y, z] = [x / length, y / length, z / length];
  if (Math.hypot(x, y) < POLE_EPSILON) {
    y = -POLE_EPSILON;
    const nudged = Math.hypot(x, y, z);
    [x, y, z] = [x / nudged, y / nudged, z / nudged];
  }
  return [x, y, z];
}

const toSpherical = ([x, y, z]) => ({ theta: Math.atan2(y, x), phi: Math.acos(Math.max(-1, Math.min(1, z))) });
const fromSpherical = ({ theta, phi }) => [Math.sin(phi) * Math.cos(theta), Math.sin(phi) * Math.sin(theta), Math.cos(phi)];

// Orbit-style interpolation between two unit directions: azimuth takes the short way
// round and the path never crosses a pole, unlike a straight-line slerp for Back <-> Front.
export function interpolateDirection(from, to, t) {
  if (t >= 1) return [...to];
  const a = toSpherical(from);
  const b = toSpherical(to);
  let delta = b.theta - a.theta;
  delta -= Math.round(delta / (2 * Math.PI)) * 2 * Math.PI;
  return fromSpherical({ theta: a.theta + delta * t, phi: a.phi + (b.phi - a.phi) * t });
}

// The view a sketch is edited in (viewport squareOn): from `distance` out along the plane's normal (`frame` from frames.js),
// looking at `target` with the plane's local +v up on screen, and orthographic: a true plan view, as a ViewCube face view is,
// so bodies at any depth stay lined up with the plane's grid and geometry wherever the view is panned or zoomed.
export function sketchViewPose(frame, target, distance) {
  return { position: target.map((value, axis) => value + frame.normal[axis] * distance), target: [...target], up: [...frame.up], projection: 'orthographic' };
}

// Floor-grid level of detail. `scale` is the finest visible spacing (a power of ten);
// `fade` runs 0 -> 1 as the camera moves out to the next decade so lines blend, not pop.
export function gridLevel(distance) {
  const exponent = Math.log10(Math.max(distance, 1e-6) / 6);
  const decade = Math.floor(exponent);
  return { scale: 10 ** decade, fade: exponent - decade };
}
