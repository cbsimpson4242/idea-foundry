// Fusion's centre snap: a circular or arc body edge near the pointer, a flat face bounded by circular edges, or a cylindrical /
// conical face shows a marker at each circle's centre; a click or a drag within a few pixels of a marker takes that centre exactly,
// projected onto the plane being worked on. Used by Create > Hole (Single Hole: Face / Point armed or its centre handle dragged,
// create-ui.js) and by the primitives' first click and in-plane move drag (Box corner, Cylinder / Sphere / Torus / Coil centre,
// main.js, primitive-ui.js).
// Pure: the edge and face records of the model (the kernel's selection records, with `circle`, `index` and `n` from
// move-kernel.js edgeReferenceData) and a `project(world) -> { x, y, visible }` in container pixels. No DOM, no kernel; the hole's
// stored reference is the Move `center` reference (move-refs.js), which the kernel resolves exactly (create-kernel.js holeAxes).
import { centerRef } from './move-pick.js';
import { projectToPlane } from './hole.js';
import { CENTER_SNAP_PX, alignFeatureToCenter, footprintCentre } from './face-center.js';
import { liftOf } from './position.js';
import { frameOf, planePoint, toPlaneCoordinates } from './frames.js';

// Pixels within which a click or a drag takes a centre.
export const CENTRE_SNAP_RADIUS = 8;
// Pixels within which a circular edge under the pointer shows its centre.
export const CENTRE_EDGE_RADIUS = 10;

const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const length = (a) => Math.hypot(a[0], a[1], a[2]);
const tolerance = (point) => 1e-6 * Math.max(1, length(point));
const parallel = (a, b) => { const la = length(a), lb = length(b); return la > 1e-12 && lb > 1e-12 && Math.abs(Math.abs(dot(a, b)) / (la * lb) - 1) <= 1e-9; };

// A circular or arc edge record of an exact body that can be referenced (move-refs.js), with a finite circle.
export const isCircleEdge = (edge) => Boolean(edge?.circle) && Number.isInteger(edge.index) && Number.isInteger(edge.n) && typeof edge.body === 'string'
  && [...(edge.circle.center ?? []), ...(edge.circle.axis ?? [])].length === 6 && [...edge.circle.center, ...edge.circle.axis].every(Number.isFinite);
export const circleEdges = (mesh) => (mesh?.selectionEdges?.length ? mesh.selectionEdges : mesh?.edges ?? []).filter(isCircleEdge);

// The centre an edge record offers: { key, point, axis, body, edge (the record), ref (the stored `center` reference) }.
export function centreOf(edge) {
  if (!isCircleEdge(edge)) return null;
  return { key: `${edge.body}|${edge.index}`, point: [...edge.circle.center], axis: [...edge.circle.axis], body: edge.body, edge, ref: centerRef(edge) };
}
// One centre per position (a counterbore's two circles, both rims of a ring face): the first edge offering it is kept.
export function uniqueCentres(centres) {
  const kept = [];
  for (const centre of centres) {
    if (!centre) continue;
    if (kept.some((other) => other.key === centre.key || length(sub(other.point, centre.point)) <= tolerance(centre.point))) continue;
    kept.push(centre);
  }
  return kept;
}

// Does this circular edge bound this face record? The kernel's adjacency (`faces`, face indices of the same body) when the record
// has it; otherwise its geometry: a flat face whose plane holds the circle, or a cylindrical / conical / toroidal face whose axis is
// the circle's axis.
export function edgeBoundsFace(edge, face) {
  if (!isCircleEdge(edge) || !face || face.body !== edge.body || face.kind === 'mesh' || !Number.isInteger(face.index)) return false;
  if (Array.isArray(edge.faces) && edge.faces.length) return edge.faces.includes(face.index);
  const { center, axis } = edge.circle;
  if (face.plane) {
    const frame = frameOf(face.plane);
    return parallel(axis, frame.normal) && Math.abs(dot(sub(center, frame.origin), frame.normal)) <= tolerance(center);
  }
  const faceAxis = face.axis;
  if (!faceAxis?.point || !faceAxis?.dir || !parallel(axis, faceAxis.dir)) return false;
  const offset = sub(center, faceAxis.point);
  const unit = faceAxis.dir.map((value) => value / length(faceAxis.dir));
  const along = dot(offset, unit);
  return length(offset.map((value, i) => value - unit[i] * along)) <= tolerance(center);
}

// The centres a face under the pointer offers: those of the circular edges that bound it (a flat face's round outline or holes, a
// cylinder's rims). Faces with no circular edge offer none.
export const centresOfFace = (mesh, face) => (face ? uniqueCentres(circleEdges(mesh).filter((edge) => edgeBoundsFace(edge, face)).map(centreOf)) : []);

// What the geometry under the pointer offers: a circular edge within CENTRE_EDGE_RADIUS (`edge`, picked by the caller) offers its
// own centre; otherwise the face under the pointer (`face`) offers those of the circles bounding it.
export const offeredCentres = (mesh, edge, face) => (isCircleEdge(edge) ? uniqueCentres([centreOf(edge)]) : centresOfFace(mesh, face));

// What the markers show after the pointer moved: what the edge and face under it offer, else what was shown (a centre floats over
// empty space or the far wall of a bore, so the marker must stay while the pointer travels to it). Markers already shown that the
// pointer is still close to are kept with the new ones, so the one about to be clicked never vanishes.
export function nextShownCentres(previous, offered, pointer, project, keepRadius = CENTRE_SNAP_RADIUS * 2) {
  if (!offered.length) return previous;
  const near = previous.filter((centre) => { const at = project(centre.point); return at.visible !== false && Math.hypot(at.x - pointer.x, at.y - pointer.y) <= keepRadius; });
  return uniqueCentres([...offered, ...near]);
}

// The shown centre nearest the pointer on screen within `radius` pixels: { centre, distance } or null.
export function nearestCentre(centres, pointer, project, radius = CENTRE_SNAP_RADIUS) {
  let best = null;
  for (const centre of centres) {
    const at = project(centre.point);
    if (at.visible === false || !Number.isFinite(at.x + at.y)) continue;
    const distance = Math.hypot(at.x - pointer.x, at.y - pointer.y);
    if (distance <= radius && (!best || distance < best.distance)) best = { centre, distance };
  }
  return best;
}

// The flat face a centre places a hole on when none is chosen yet: a flat face its circular edge bounds (whose plane holds the
// circle), preferring `preferred` (the face under the pointer) when it qualifies; null when the circle bounds no flat face.
export function faceForCentre(mesh, centre, preferred = null) {
  const flat = (face) => Boolean(face?.plane) && face.kind !== 'mesh' && Number.isInteger(face.index);
  const holds = (face) => {
    if (!flat(face) || !edgeBoundsFace(centre.edge, face)) return false;
    const frame = frameOf(face.plane);
    return Math.abs(dot(sub(centre.point, frame.origin), frame.normal)) <= tolerance(centre.point);
  };
  if (holds(preferred)) return preferred;
  return (mesh?.faces ?? []).find(holds) ?? null;
}

// The hole centre a snapped centre gives on a face frame { origin, normal }: the circle centre projected onto the face plane.
export const snappedCentre = (centre, frame) => projectToPlane(centre.point, frame.origin, frame.normal);

// ---- Primitives: the anchor click and the in-plane move drag ----------------------------------------------------------------
const clean = (value) => { const rounded = Math.round(value * 1e6) / 1e6; return rounded === 0 ? 0 : rounded; };
// A circle centre in plane coordinates (u, v) of a support plane: the centre projected onto the plane along its normal (a hole on
// another body or a parallel face gives the point on its axis), rounded like face-center.js so typed values read back exactly.
export const centreOnPlane = (centre, plane) => toPlaneCoordinates(plane, centre.point).map(clean);

// The first click of a primitive (a Cylinder's centre, a Box's corner) on its support plane: the nearer, on screen, of the shown
// circle centre whose marker is within CENTRE_SNAP_RADIUS of the pointer and the support face's centre (face-center.js
// supportCenter, `{ world, uv }`) within CENTER_SNAP_PX of it. `pointer` is in the same container pixels as `project`.
// -> { kind: 'circle', uv, centre, distance } | { kind: 'face', uv, distance } | null (nothing near, or `free`: Alt).
export function anchorSnap({ pointer, plane, centres = [], faceCentre = null, project, free = false }) {
  if (free || !pointer || !plane) return null;
  const near = nearestCentre(centres, pointer, project);
  const circle = near ? { kind: 'circle', uv: centreOnPlane(near.centre, plane), centre: near.centre, distance: near.distance } : null;
  let face = null;
  if (faceCentre) {
    const at = project(faceCentre.world);
    const distance = at && at.visible !== false ? Math.hypot(at.x - pointer.x, at.y - pointer.y) : Infinity;
    if (distance <= CENTER_SNAP_PX) face = { kind: 'face', uv: [...faceCentre.uv], distance };
  }
  if (circle && face) return circle.distance <= face.distance ? circle : face;
  return circle ?? face;
}

// The circle centres a placed primitive's move drag snaps to: one per circular edge of the model whose axis is the support
// plane's normal (a hole, a boss or a round outline the primitive can be made concentric with), wherever it lies along it.
export function concentricCentres(mesh, plane) {
  const { normal } = frameOf(plane);
  return uniqueCentres(circleEdges(mesh).filter((edge) => parallel(edge.circle.axis, normal)).map(centreOf));
}

// Move drag of a placed primitive: its footprint centre (face-center.js footprintCentre) snaps exactly onto the nearest target
// within that target's pixels on screen, both judged at the feature's lift. Targets are `{ uv, pixels?, ...extra }` in plane
// coordinates (the support face centre, circle centres from centreOnPlane). `start` is the feature when the drag began, `next`
// where the raw drag put it; a pure lift drag (u and v unchanged) never jumps sideways, and `free` (Alt) never snaps.
// -> { feature, snapped: false } | { feature, snapped: true, target }
export function snapDraggedToTargets(next, start, plane, targets, project, { free = false } = {}) {
  if (free || !targets?.length || (next.u === start.u && next.v === start.v)) return { feature: next, snapped: false };
  const lift = liftOf(next);
  const [u, v] = footprintCentre(next);
  const at = project(planePoint(plane, u, v, lift));
  if (!at || !Number.isFinite(at.x + at.y)) return { feature: next, snapped: false };
  let best = null;
  for (const target of targets) {
    const q = project(planePoint(plane, target.uv[0], target.uv[1], lift));
    if (!q || q.visible === false || !Number.isFinite(q.x + q.y)) continue;
    const distance = Math.hypot(q.x - at.x, q.y - at.y);
    if (distance <= (target.pixels ?? CENTRE_SNAP_RADIUS) && (!best || distance < best.distance)) best = { target, distance };
  }
  return best ? { feature: alignFeatureToCenter(next, best.target), snapped: true, target: best.target } : { feature: next, snapped: false };
}
