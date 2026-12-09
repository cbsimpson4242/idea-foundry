// Which timeline step made a face (Pattern > Features picks), decided on exact OCCT geometry only.
//
// A step "supplies" a face's surface when the face lies on the boundary of what the step itself made: its exact operation tool
// (a New, Join or Intersect primitive, extrude, revolve, sweep, loft or pipe) or its exact material delta (what it removed from or
// added to the bodies before it: a Cut, a Hole, a fillet, a face edit, a Features pattern...). kernel.js replays the history once,
// records those shapes per body (carried by later Moves and joints) and asks this module whether a face lies on them.
//
// "Lies on" is tested with exact points of the face: points of its own surface, each checked to be inside the face's trimmed
// boundary by an exact distance query, never a tessellation vertex. Every sample must lie on the step's shapes (within
// PROVENANCE_TOLERANCE), so a face that only touches a tool along a curve, or was merged from the faces of two steps, does not match.
import { boundsOf, pointDistance } from './face-ops-kernel.js';

export const PROVENANCE_TOLERANCE = 1e-4;
const SAMPLES = 5;
const ON_FACE = 1e-7;
const free = (shapes) => shapes.forEach((shape) => { try { shape.delete(); } catch { /* already freed */ } });

// Up to `want` exact points inside the face, spread over its parameter range. Off-centre grid positions, so the middle of a symmetric
// face (a seam, the centre of a hole in an annulus) is never the only candidate; a finer grid is tried when a coarse one finds too few.
export function faceSamples(face, want = SAMPLES) {
  let inside = [];
  for (const steps of [3, 6, 12]) {
    inside = [];
    for (let i = 0; i < steps; i++) {
      for (let j = 0; j < steps; j++) {
        const vector = face.pointOnSurface((i + 0.382) / steps, (j + 0.618) / steps);
        let point;
        try { point = vector.toTuple(); } finally { vector.delete(); }
        if (pointDistance(face, point).value <= ON_FACE) inside.push(point);
      }
    }
    if (inside.length >= want) break;
  }
  if (inside.length <= want) return inside;
  // Evenly through the grid order: spread in both directions.
  return Array.from({ length: want }, (_, k) => inside[Math.floor((k * inside.length) / want)]);
}

// The boundary of a step's shapes, for "does this point lie on it?". Face by face with their bounding boxes (a face list is not a solid,
// so a point inside the shape is not at distance zero from it). The faces are owned here; `dispose` frees them.
export function createSupport(shapes) {
  const faces = [];
  try {
    for (const shape of shapes) for (const face of shape.faces) faces.push({ face, box: boundsOf(face) });
  } catch (error) { free(faces.map((item) => item.face)); throw error; }
  const near = (box, point, tolerance) => point.every((value, axis) => value >= box[0][axis] - tolerance && value <= box[1][axis] + tolerance);
  return {
    touches(point, tolerance = PROVENANCE_TOLERANCE) {
      return faces.some(({ face, box }) => near(box, point, tolerance) && pointDistance(face, point).value <= tolerance);
    },
    dispose() { free(faces.map((item) => item.face)); faces.length = 0; },
  };
}

// The step whose shapes hold every sample, latest first. `entries` are `{ step, feature, support }` (support: createSupport).
// -> { feature, step } | { reason: 'none' | 'several', features: [ids that hold some of the samples] }
export function matchSamples(samples, entries, tolerance = PROVENANCE_TOLERANCE) {
  if (!samples.length) return { reason: 'none', features: [] };
  const partial = [];
  for (const entry of [...entries].sort((a, b) => b.step - a.step)) {
    const held = samples.filter((point) => entry.support().touches(point, tolerance)).length;
    if (held === samples.length) return { feature: entry.feature, step: entry.step };
    if (held && !partial.includes(entry.feature)) partial.push(entry.feature);
  }
  return { reason: partial.length ? 'several' : 'none', features: partial };
}

// The exact centre of mass of a face (the same value the display face records carry as `center`).
export function faceCentre(face) {
  const vector = face.center;
  try { return vector.toTuple(); } finally { vector.delete(); }
}
