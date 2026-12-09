// Geometry, colour and picking decisions of the face gizmo (face-gizmo.js: Press Pull's push arrow and tilt arcs, face
// Extrude's arrow and taper grip, the construction plane handle), pure: no DOM, no camera. Screen points are in pixels, the
// face frame and the view direction are unit world vectors. It follows the Move gizmo (move-gizmo-layout.js) and reuses its
// arrow, fading and nearest-handle picking: inside is move, outside is turn, so the arrow reaches as far as a Move arrow and
// the tilt arcs lie on a circle of the Move rings' radius, outside the arrow's reach.
import { GIZMO, arrowShowing, facing, pickHandle, usable } from './move-gizmo-layout.js';

export const FACE_GIZMO = {
  arrow: GIZMO.arrow, // push arrow tip (its head is the Move arrow's: GIZMO.head long, 2 × GIZMO.headHalf wide)
  tilt: GIZMO.ring, // tilt arc radius
  sweep: 50, // degrees each tilt arc spans
  samples: 16, // segments of a tilt arc
  // Where each tilt arc starts, in degrees from its basis `u`: one leans toward the face's bottom edge, the other toward its
  // right edge. Both lie in a plane through the arrow, at a larger radius, so neither crosses it.
  starts: [110, 20],
  dot: 8, // the grip dot on a tilt arc, in pixels (drawn in the arc's plane)
  core: 3,
  // Extrude's taper grip: this far to the side of the arrow tip and this far back along the shaft; a diamond this half size.
  taper: { side: 30, back: 6, half: 6, hit: 12 },
  // A direction within this many degrees of a world axis (either sense) takes that axis's colour.
  parallel: 1,
};
const RAD = Math.PI / 180;
const KIND = { push: 'axis', tilt: 'rotate', taper: 'plane' };

// The world axis (0 X, 1 Y, 2 Z) a direction is parallel to, either sense, within `degrees`; null when it is parallel to none.
export function worldAxisOf(direction, degrees = FACE_GIZMO.parallel) {
  const length = Math.hypot(...(direction ?? []));
  if (!(length > 1e-12)) return null;
  const limit = Math.cos(degrees * RAD);
  for (let axis = 0; axis < 3; axis++) if (Math.abs(direction[axis]) / length >= limit) return axis;
  return null;
}
// Axis and in-plane basis (u × v = axis) of each tilt arc of a face frame { right, up, normal }: the first turns about the face's
// horizontal axis (`right`), the second about its vertical one (`up`).
export const tiltBasis = ({ right, up, normal }) => [{ axis: right, u: up, v: normal }, { axis: up, u: normal, v: right }];
// The colour of each handle as the axis it is drawn in: the push arrow the axis its normal is parallel to, each tilt arc the axis
// it turns about; null (neutral white) when parallel to none. -> { push, tilt: [first, second] }
export function handleAxes(frame) {
  return { push: worldAxisOf(frame.normal), tilt: tiltBasis(frame).map(({ axis }) => worldAxisOf(axis)) };
}

// Whether the push arrow (screen origin and tip, drawn FACE_GIZMO.arrow long when square to the view) can be dragged from this
// view: not when it points at or away from the camera (the Move arrows' rule).
export const pushUsable = (origin, tip) => usable('axis', arrowShowing(origin, tip, FACE_GIZMO.arrow));
// Whether a tilt arc turning about `axis` can be dragged by a camera looking along `view`: not when its plane is edge-on.
export const tiltUsable = (axis, view) => usable('rotate', facing(axis, view));

// The angles (degrees in the arc's basis) a tilt arc is drawn through, first to last, and where its grip dot sits (the middle).
// `start` overrides the first angle (a construction plane's arc follows its angle).
export function tiltAngles(index, start = null) {
  const from = Number.isFinite(start) ? start : FACE_GIZMO.starts[index];
  return {
    angles: Array.from({ length: FACE_GIZMO.samples + 1 }, (_, step) => from + step * FACE_GIZMO.sweep / FACE_GIZMO.samples),
    grip: from + FACE_GIZMO.sweep / 2,
  };
}

// Extrude's taper grip beside the arrow tip, for the arrow's screen direction `dir` (unit): on the side of the shaft that faces
// left (or up when the shaft is horizontal), slightly back from the tip. -> { side, at, diamond }
export function taperGrip(tip, dir) {
  let side = { x: -dir.y, y: dir.x };
  if (side.x > 0 || (side.x === 0 && side.y > 0)) side = { x: -side.x, y: -side.y };
  const { side: out, back, half } = FACE_GIZMO.taper;
  side = { x: side.x + 0, y: side.y + 0 }; // no negative zero
  const at = { x: tip.x + side.x * out - dir.x * back, y: tip.y + side.y * out - dir.y * back };
  return { side, at, diamond: [{ x: at.x, y: at.y - half }, { x: at.x + half, y: at.y }, { x: at.x, y: at.y + half }, { x: at.x - half, y: at.y }] };
}

// Which handle a press at `p` takes, of the pickable `handles` ({ id, kind: 'push', grip: [a, b] }, { id, kind: 'tilt', runs }
// or { id, kind: 'taper', polygon }), or null: the nearest within its tolerance (the Move gizmo's, by the kind it is drawn
// like: an arrow, a ring, a small square). The arcs lie outside the arrow's reach, so no translate zone is kept around the centre.
export function pickFaceHandle(p, centre, handles) {
  return pickHandle(p, centre, handles.map((handle) => ({ ...handle, kind: KIND[handle.kind] })), 0);
}
