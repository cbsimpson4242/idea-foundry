import { frameOf, planePoint, toPlaneCoordinates } from './frames.js';
import { PRIMITIVES } from './primitives.js';
import { liftOf, withPosition } from './position.js';

// The centre of the face a primitive is being placed on, and snapping to it. Two points are kept
// apart on purpose:
//   - the SUPPORT centre: a property of the selected planar face (never of the primitive);
//   - the primitive's ANCHOR: the first click (a box's corner, a cylinder's centre) and, once
//     the footprint exists, its `sketch.centre` (what the Move gizmo drags).
// Everything here is pure maths on plane coordinates (u, v) and world points. No DOM.

// How near (in screen pixels) the pointer or a dragged footprint must come to snap.
export const CENTER_SNAP_PX = 10;
// Two plane positions closer than this (mm) count as aligned.
export const ALIGN_TOLERANCE = 1e-4;

const clean = (value) => { const rounded = Math.round(value * 1e6) / 1e6; return rounded === 0 ? 0 : rounded; };
const isPoint = (value) => Array.isArray(value) && value.length === 3 && value.every(Number.isFinite);

// World centre of a planar face record from the kernel (`{ plane, center, bounds }`). The kernel's
// exact face centre is preferred (it is the geometric centre for circular caps and rectangles);
// the bounds middle covers a record without one. The point is projected onto the face plane so
// it is exactly on it. Curved faces (no plane) have no usable centre -> null.
export function faceCenterWorld(face) {
  if (!face?.plane) return null;
  let frame;
  try { frame = frameOf(face.plane); } catch { return null; }
  let point = isPoint(face.center) ? face.center : null;
  if (!point && isPoint(face.bounds?.min) && isPoint(face.bounds?.max)) {
    point = face.bounds.min.map((value, axis) => (value + face.bounds.max[axis]) / 2);
  }
  if (!point) return null;
  const { normal, origin } = frame;
  const off = point.reduce((sum, value, axis) => sum + (value - origin[axis]) * normal[axis], 0);
  return point.map((value, axis) => clean(value - normal[axis] * off));
}

// { world, uv } for a tool support `{ plane, face? }` that came from a flat face, else null
// (origin and construction planes have no face centre to offer).
export function supportCenter(support) {
  if (!support?.face || !support.plane) return null;
  const world = faceCenterWorld(support.face);
  if (!world) return null;
  return { world, uv: toPlaneCoordinates(support.plane, world).map(clean) };
}

const distance = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
export const isAtCenter = (uv, centre, tolerance = ALIGN_TOLERANCE) => Boolean(uv && centre) && distance(uv, centre.uv) <= tolerance;

// The footprint centre a primitive feature drags by, in plane coordinates.
export const footprintCentre = (feature) => PRIMITIVES[feature.type].sketch.centre(feature);

// The feature moved in its plane so the footprint centre sits exactly on the support centre.
// `lift` is untouched: alignment is about the plane position, not the height.
export function alignFeatureToCenter(feature, centre) {
  const [u, v] = footprintCentre(feature);
  return withPosition(feature, { u: clean(feature.u + centre.uv[0] - u), v: clean(feature.v + centre.uv[1] - v), lift: liftOf(feature) });
}

// Screen-space test: is `uv` within `pixels` of the centre as seen through `project`
// ([x, y, z] -> { x, y })? `lift` heights both points the same so they compare like for like.
export function nearCenterOnScreen(plane, uv, centre, project, pixels = CENTER_SNAP_PX, lift = 0) {
  const a = project(planePoint(plane, uv[0], uv[1], lift));
  const b = project(planePoint(plane, centre.uv[0], centre.uv[1], lift));
  return Boolean(a && b) && Math.hypot(a.x - b.x, a.y - b.y) <= pixels;
}

// First-click snap: the plane point under the pointer, or the exact centre when it is close.
// -> { point, snapped }. `free` (Alt) turns snapping off and returns the point untouched.
export function snapAnchor(point, plane, centre, project, { free = false, pixels = CENTER_SNAP_PX } = {}) {
  if (free || !centre || !point || !nearCenterOnScreen(plane, point, centre, project, pixels)) return { point, snapped: false };
  return { point: [...centre.uv], snapped: true };
}

// Translation snap while dragging a provisional primitive. `start` is the feature when the
// drag began, `next` where the raw drag put it. In-plane motion only: a pure lift drag never
// jumps sideways onto the centre.
export function snapDraggedFeature(next, start, plane, centre, project, { pixels = CENTER_SNAP_PX, free = false } = {}) {
  if (free || !centre || (next.u === start.u && next.v === start.v)) return { feature: next, snapped: false };
  if (!nearCenterOnScreen(plane, footprintCentre(next), centre, project, pixels, liftOf(next))) return { feature: next, snapped: false };
  return { feature: alignFeatureToCenter(next, centre), snapped: true };
}
