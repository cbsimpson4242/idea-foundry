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

// What a retained section shows while a command's draft (or an evaluation) is open: its planes only, filled on the GPU from the
// model the viewport draws, so a body being moved or edited is cut where it is drawn. `planeOf(item)` resolves an item's plane;
// one that cannot be resolved now (its reference is part of what is being edited) is left out quietly, with its look, so every
// shown plane keeps its own colour. `bodies: null` cuts every solid body drawn, new and copied ones included. Null: nothing to show.
export function draftSectionDisplay(items, planeOf) {
  const planes = [], styles = [];
  for (const item of items) {
    let plane;
    try { plane = planeOf(item); } catch { continue; }
    if (!point(plane?.origin) || !point(plane?.normal) || Math.hypot(...plane.normal) < 1e-12) continue;
    planes.push(plane); styles.push({ color: item.params?.color, hatch: item.params?.hatch });
  }
  if (!planes.length) return null;
  return { draft: true, styles, section: { planes: normalizedSectionPlanes(planes.slice(0, 32)), caps: null, outlines: [], bodies: null } };
}

// Section caps of different owners are told apart by their hatch, as a drawing hatches each part of an assembly its own way: two
// parts that touch then read as two even where the line between them is thin. A style is an angle (degrees, in the plane) and a
// slight shade (a factor on the section colour, so the chosen colour stays recognisable); consecutive styles always differ in
// angle, and in shade too.
export const SECTION_CAP_STYLES = Object.freeze([
  [45, 1], [135, 0.88], [75, 0.94], [165, 0.82], [15, 1], [105, 0.88],
  [45, 0.82], [135, 1], [75, 0.88], [165, 0.94], [15, 0.82], [105, 0.94],
].map(([angle, shade]) => Object.freeze({ angle, shade })));
// Body id -> index into SECTION_CAP_STYLES. `bodies` in a stable order (the model's); `ownerOf(body)` names the body's owner (its
// component, else the body itself). Owners are numbered in order of first appearance, so the first owner keeps the plain 45°
// hatch the provisional fill also uses, and any two owners differ (up to twelve; then the styles repeat).
export function sectionCapStyles(bodies, ownerOf = (body) => body) {
  const owners = new Map(), styles = new Map();
  for (const body of bodies) {
    if (styles.has(body)) continue;
    const owner = ownerOf(body);
    if (!owners.has(owner)) owners.set(owner, owners.size % SECTION_CAP_STYLES.length);
    styles.set(body, owners.get(owner));
  }
  return styles;
}
