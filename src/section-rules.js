// Section Analysis rules shared by the panel, the viewport and the analysis worker. Pure: no DOM, no Three.js, no OCCT.
import { snapFrom } from './drag-snap.js';

const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const point = (p) => Array.isArray(p) && p.length === 3 && p.every(Number.isFinite);

// The planes a section request cuts with: unit normals, at most 32. Each keeps the half-space dot(point - origin, normal) <= 0.
export function normalizedSectionPlanes(planes) {
  if (!Array.isArray(planes) || !planes.length || planes.length > 32) throw new Error('Section Analysis needs between one and 32 visible section planes.');
  return planes.map((plane, index) => {
    if (!point(plane.origin) || !point(plane.normal)) throw new Error('Choose a valid section plane.');
    const length = Math.hypot(...plane.normal);
    if (length < 1e-12) throw new Error('A section plane needs a direction.');
    return { id: plane.id ?? String(index), origin: [...plane.origin], normal: plane.normal.map((value) => value / length) };
  });
}

// The eight corners of an axis-aligned box [[lo], [hi]].
export const boxCorners = ([lo, hi]) => Array.from({ length: 8 }, (_, mask) => [0, 1, 2].map((axis) => (mask & (1 << axis) ? hi[axis] : lo[axis])));

// Where a body's bounding box lies against a section plane (unit normal): 'removed' (wholly on the cut-away side: the body is not
// drawn and has no cap anywhere), 'kept' (wholly on the kept side: no cap on this plane) or 'crosses' (it may have a cap here).
// `margin` (mm) keeps a box that only touches the plane, or a plane on one of the body's faces, as 'crosses', so the exact test
// decides; a box can only make the answer more cautious, never skip a real cap.
export function boundsSide(bounds, plane, margin = 1e-4) {
  let min = Infinity, max = -Infinity;
  for (const corner of boxCorners(bounds)) {
    const distance = dot(corner, plane.normal) - dot(plane.origin, plane.normal);
    if (distance < min) min = distance;
    if (distance > max) max = distance;
  }
  return min > margin ? 'removed' : max < -margin ? 'kept' : 'crosses';
}

// The farthest a box corner is from `origin` (at least 1 mm): a square of twice this on the plane covers the body's whole cut.
export const boxReach = (bounds, origin) => Math.max(1, ...boxCorners(bounds).map((corner) => Math.hypot(corner[0] - origin[0], corner[1] - origin[1], corner[2] - origin[2])));

// Dragging a section handle: the Offset moves in whole millimetres and each Angle in whole degrees, the resulting VALUE snapped
// (a typed -81.317 dragged lands on -81, -82, ...), never the pointer's travel. Alt drags freely (three decimals), as every other
// handle drag in the app does (drag-snap.js). No travel gives the start back untouched, so a press alone never moves a typed value.
export const SECTION_LIMITS = Object.freeze({ offset: 1e9, tilt0: 180, tilt1: 180 });
export function sectionDragValue(key, start, delta, free = false) {
  const limit = SECTION_LIMITS[key] ?? 1e9;
  const value = snapFrom(start, delta, 1, free);
  return Math.max(-limit, Math.min(limit, value));
}

// The triangles of the shown solid bodies, as an index buffer over the displayed model's own positions: what the viewport fills
// a provisional cut from while the exact caps are computed. `faces` are the displayed mesh's face records (body, start, count in
// triangles; they tile the index buffer); a face of any other body (a surface body, say) is left out.
export function bodyTriangles(index, faces, bodies) {
  const wanted = bodies instanceof Set ? bodies : new Set(bodies);
  let total = 0;
  for (const face of faces) if (wanted.has(face.body)) total += face.count;
  const out = new Uint32Array(total * 3);
  let at = 0;
  for (const face of faces) {
    if (!wanted.has(face.body)) continue;
    out.set(index.subarray(face.start * 3, (face.start + face.count) * 3), at);
    at += face.count * 3;
  }
  return out;
}

// The Offset and Angle fields' arrow keys: the next whole millimetre or degree in that direction (-81.317 up is -81, down -82;
// a whole -81 goes to -80 or -82). The fields keep step="any", so a typed decimal is always a valid value and is never rounded.
export function sectionStep(key, value, direction) {
  const limit = SECTION_LIMITS[key] ?? 1e9;
  if (!Number.isFinite(value)) return 0;
  const next = direction > 0 ? Math.floor(value + 1e-9) + 1 : Math.ceil(value - 1e-9) - 1;
  return Math.max(-limit, Math.min(limit, next)) + 0;
}
