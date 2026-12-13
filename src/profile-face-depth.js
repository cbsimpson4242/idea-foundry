// Whether a closed sketch profile lies on or behind the flat face under the pointer, as seen along the pointer's ray (extrude-ui.js
// extrudeFaceFirst: a face Extrude's plain click then takes the face, not the profile). Pure, in double precision.
//
// The display mesh says only roughly how far along the ray the face is: its vertex positions are 32-bit, so on a large model (a face
// some metres from the origin, seen steeply) their rounding, stretched along a slanting ray, passes any useful tolerance, and an
// orthographic view's ray starts far behind the camera. So a face with a plane is compared by planes, perpendicular to them, where
// that rounding stays small: the face's plane is taken through its exact centre (the OCCT face's, from the face record) with the
// record's normal; the profile's sketch plane coplanar with it (parallel, either orientation, and through the point where the ray
// meets the face within PLANE_TOLERANCE) is "on the face"; otherwise the depths at which the ray meets the two planes are worked out
// analytically and compared, the sketch plane in front only when it is more than that tolerance off the face's point. Only a face
// with no plane falls back to the mesh's hit distance.
import { frameOf, isValidPlane } from './frames.js';

// mm: how far off a plane a point may be and still lie on it. A face record's plane, and a sketch plane picked from one, are fitted
// to the 32-bit mesh (moved-display.js describeFace), half a unit in the last place (2^-24 of a coordinate) off the exact plane:
// 0.001 mm (as face records are matched with planes: face-proxy.js, extrude-proxy.js) or four times that rounding at the point,
// whichever is larger.
export const PLANE_TOLERANCE = 1e-3;
const ROUNDING = 2 ** -22;
// Mesh fallback (a face with no plane): mm, and relative to the distance.
const MESH_TOLERANCE = 1e-3;
// How parallel two unit normals must be (1 - |cos|) for their planes to be one plane.
const PARALLEL = 1e-9;

const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const unit = (v) => { const length = Math.hypot(...v); return length > 0 ? v.map((c) => c / length) : null; };
const isPoint = (p) => Array.isArray(p) && p.length === 3 && p.every(Number.isFinite);

// The plane as a unit normal and its offset (n . x = offset), through `through` when given, or null.
function planeOf(plane, through = null) {
  if (!isValidPlane(plane)) return null;
  const frame = frameOf(plane);
  const normal = unit(frame.normal);
  return normal ? { normal, offset: dot(isPoint(through) ? through : frame.origin, normal) } : null;
}
// The tolerance at a point (PLANE_TOLERANCE).
export const toleranceAt = (point) => Math.max(PLANE_TOLERANCE, Math.max(...point.map(Math.abs)) * ROUNDING);

// How far along the ray ({ origin, direction }, world arrays) it meets the plane ({ normal, offset }), or null when it runs
// parallel to it or meets it behind its origin.
function depthOf(ray, plane) {
  const direction = unit(ray?.direction ?? [0, 0, 0]);
  if (!plane || !direction) return null;
  const facing = dot(plane.normal, direction);
  if (Math.abs(facing) < 1e-12) return null;
  const depth = (plane.offset - dot(plane.normal, ray.origin)) / facing;
  return depth >= 0 ? depth : null;
}
export const rayPlaneDepth = (ray, plane) => depthOf(ray, planeOf(plane));

// Whether two planes are one plane at `point` (a point of `a`; default its origin), whichever way their normals point.
export function coplanar(a, b, point = null) {
  const p = planeOf(a), q = planeOf(b);
  if (!p || !q || 1 - Math.abs(dot(p.normal, q.normal)) > PARALLEL) return false;
  const at = isPoint(point) ? point : frameOf(a).origin;
  return Math.abs(dot(q.normal, at) - q.offset) <= toleranceAt(at);
}

// `ray`: the pointer's ray; `facePlane`: the hit face's plane (null for a curved face) and `faceCenter` its exact centre (null: the
// plane as it is); `faceDistance`: the mesh's hit distance along the ray (used only without a face plane); `sketchPlane`: the
// profile's sketch plane (null: unknown).
// -> true when the profile lies on the face or behind it (or the ray does not meet its plane in front), false when it lies in front.
export function profileBehindFace({ ray, facePlane = null, faceCenter = null, faceDistance = null, sketchPlane = null }) {
  const sketch = planeOf(sketchPlane);
  if (!sketch) return true;
  const sketchDepth = depthOf(ray, sketch);
  if (sketchDepth === null) return true;
  const face = planeOf(facePlane, faceCenter);
  const faceDepth = depthOf(ray, face);
  if (faceDepth !== null) {
    const direction = unit(ray.direction);
    const point = ray.origin.map((c, axis) => c + direction[axis] * faceDepth);
    // How far the face's point under the pointer lies off the sketch plane.
    const off = Math.abs(dot(sketch.normal, point) - sketch.offset);
    // Within the tolerance the profile is on the face: its plane is the face's (coplanar) or crosses it at the pointer. Otherwise the
    // nearer plane along the ray wins (the depths differ by more than the tolerance then, as the planes are apart there).
    return off <= toleranceAt(point) || sketchDepth >= faceDepth;
  }
  if (!Number.isFinite(faceDistance)) return true;
  return faceDistance <= sketchDepth + Math.max(MESH_TOLERANCE, sketchDepth * 1e-6);
}
