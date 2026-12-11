// The instant preview of a Press Pull (face edit, face-edit.js; see instant-preview.js for the contract): the model before the
// edit with the pushed (and tilted) face moved there at once, worked out in the browser from the kernel mesh with no kernel.
// Pure maths over the mesh; no three.js, no DOM.
//
// A face edit needs the walls beside the face to run parallel to its normal n (the kernel refuses anything else, kernel.js
// wallsRunAlong). The result is then the body with the face's column cut off at, or filled up to, the new plane through the pushed
// pivot c = pivot + distance·n with the tilted normal t (face-edit.js faceEditNormal): the walls are lengthened or shortened along n
// until they meet that plane, and the face becomes the column's section by it. So every vertex p of the face, and every vertex of a
// wall on the face's boundary, moves along n onto the new plane: p' = p + s·n with s = t·(c − p) / t·n. That is exact (the walls
// keep their surfaces; the face lies in the new plane with the walls' own boundary points) as long as no wall is pushed past its
// far end and the face meets no other geometry on the way. A wall vertex that would pass the nearest of its wall's other vertices
// would fold the wall's triangles: the provider then gives null and the exact preview shows, as before.
//
// The proxy is a whole display mesh (`proxy.mesh`): the viewport shows it in place of the base, as the Move drag view does
// (move-drag-view.js), with its crease lines and round outlines carried along (dragLines, dragOutline) so nothing is extracted again
// per pointer event.
import { creaseSegments } from './crease-edges.js';
import { roundOutlineSegments } from './round-outline.js';
import { faceEditFaces, faceEditNormal } from './face-edit.js';
import { frameOf, samePlane } from './frames.js';

const CREASE_ANGLE = 30; // the viewport's crease angle (viewport.js setMesh)
const QUANTUM = 1e4; // positions are matched to 0.1 µm: faces that share an edge share its points exactly
const WALL_TOLERANCE = 1e-3; // |wall normal · n| of a wall parallel to n
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const positionKey = (array, at) => `${Math.round(array[at] * QUANTUM)},${Math.round(array[at + 1] * QUANTUM)},${Math.round(array[at + 2] * QUANTUM)}`;

// The face record(s) of the mesh the edit sits on: by its exact face index when it has one, else by its plane.
export function editedFaces(mesh, feature) {
  return (mesh?.faces ?? []).filter((face) => face.body === feature.body && face.plane && face.count &&
    (feature.faceRef ? face.index === feature.faceRef.index : samePlane(face.plane, feature.plane, 1e-3)));
}

// The base's crease lines and round outlines as the viewport draws them, once per mesh.
const lineCache = new WeakMap();
function baseLines(mesh) {
  if (!lineCache.has(mesh)) lineCache.set(mesh, {
    creases: mesh.dragLines instanceof Float32Array ? mesh.dragLines : creaseSegments(mesh.vertices, mesh.triangles, CREASE_ANGLE),
    outline: mesh.dragOutline instanceof Float32Array ? mesh.dragOutline : roundOutlineSegments(mesh),
  });
  return lineCache.get(mesh);
}

// Per base mesh and face: which vertices move, how far each may move before a wall folds, and which line ends follow them.
const prepared = new WeakMap();
function prepare(mesh, feature) {
  const key = JSON.stringify([feature.body, feature.plane, feature.faceRef ?? null]);
  let byKey = prepared.get(mesh);
  if (!byKey) prepared.set(mesh, byKey = new Map());
  if (byKey.has(key)) return byKey.get(key);
  const entry = prepareFace(mesh, feature);
  byKey.set(key, entry);
  return entry;
}

function prepareFace(mesh, feature) {
  const records = editedFaces(mesh, feature);
  if (records.length !== 1) return { reason: records.length ? 'several faces lie in this plane' : 'the face is not in the mesh' };
  const [record] = records;
  const { vertices, normals, triangles } = mesh;
  const { normal: n } = frameOf(feature.plane);
  // The face's own height along n (its stored plane and pivot are rounded to 0.1 µm).
  const first = triangles[record.start * 3] * 3;
  const offset = vertices[first] * n[0] + vertices[first + 1] * n[1] + vertices[first + 2] * n[2];
  const reach = Math.max(1, Math.abs(offset), ...feature.pivot.map(Math.abs));
  const onPlane = (index) => Math.abs(vertices[index * 3] * n[0] + vertices[index * 3 + 1] * n[1] + vertices[index * 3 + 2] * n[2] - offset) <= 1e-4 * reach;
  // The face's own vertices, and the set of their positions (its boundary is among them).
  const own = new Set();
  for (let at = record.start * 3; at < (record.start + record.count) * 3; at++) own.add(triangles[at]);
  const keys = new Set([...own].map((index) => positionKey(vertices, index * 3)));
  // Every other face of the body with vertices on those positions is a wall beside the face.
  const moving = new Map(); // vertex index -> { low, high }: the range the shift s along n must stay inside
  for (const index of own) moving.set(index, { low: -Infinity, high: Infinity, face: true });
  for (const face of mesh.faces) {
    if (face === record || face.body !== feature.body || !face.count) continue;
    const range = triangles.subarray(face.start * 3, (face.start + face.count) * 3);
    const touching = new Set(), rest = new Set();
    for (const index of range) {
      if (touching.has(index) || rest.has(index)) continue;
      if (onPlane(index) && keys.has(positionKey(vertices, index * 3))) touching.add(index);
      else rest.add(index);
    }
    if (!touching.size) continue;
    for (const index of touching) {
      const along = normals[index * 3] * n[0] + normals[index * 3 + 1] * n[1] + normals[index * 3 + 2] * n[2];
      if (Math.abs(along) > WALL_TOLERANCE) return { reason: 'a face beside it is not parallel to its normal' };
    }
    // How far the wall's boundary may move: up to (not past) the nearest of its other vertices on the side the wall runs to.
    let below = -Infinity, above = Infinity, under = false, over = false;
    for (const index of rest) {
      const h = vertices[index * 3] * n[0] + vertices[index * 3 + 1] * n[1] + vertices[index * 3 + 2] * n[2] - offset;
      if (h < -1e-6 * reach) { under = true; below = Math.max(below, h); } else if (h > 1e-6 * reach) { over = true; above = Math.min(above, h); }
    }
    if (under === over) return { reason: 'a wall beside the face runs both ways (or nowhere) from it' };
    const limit = under ? { low: below, high: Infinity } : { low: -Infinity, high: above };
    for (const index of touching) moving.set(index, limit);
  }
  const indices = Uint32Array.from(moving.keys());
  const low = Float64Array.from(indices, (index) => moving.get(index).low);
  const high = Float64Array.from(indices, (index) => moving.get(index).high);
  const faceVertices = Uint32Array.from(own);
  // Line ends on the moving positions (crease lines and round outlines of the base, as the viewport draws them).
  const follow = (segments) => {
    if (!segments) return null;
    const ends = [];
    for (let at = 0; at < segments.length; at += 3) if (Math.abs(segments[at] * n[0] + segments[at + 1] * n[1] + segments[at + 2] * n[2] - offset) <= 1e-4 * reach && keys.has(positionKey(segments, at))) ends.push(at);
    return { segments, ends: Uint32Array.from(ends) };
  };
  const base = baseLines(mesh);
  const creases = follow(base.creases);
  const outline = follow(base.outline);
  return { record, n, keys, indices, low, high, faceVertices, creases, outline };
}

// The base with each face of `moves` pushed onto its new plane: [{ face: { body, plane, faceRef?, pivot }, normal, point }] moves the
// face's column to the plane through `point` with unit normal `normal` (the face's own normal for a plain push). Faces of one body
// must not share a vertex position; faces of different bodies may (touching coplanar faces) when they move onto the same plane, and
// a line end they share then moves once. A display mesh, or { reason } when the push cannot be drawn so.
const samePlaneMove = (a, b) => dot(a.normal, b.normal) >= 1 - 1e-9 && Math.abs(dot(a.normal, a.point) - dot(a.normal, b.point)) <= 1e-9 * Math.max(1, Math.abs(dot(a.normal, a.point)));
export function pushFaces(mesh, moves) {
  const preps = [];
  for (const move of moves) {
    const prep = prepare(mesh, move.face);
    if (prep.reason) return prep;
    for (const [index, other] of preps.entries()) {
      if (moves[index].face.body !== move.face.body && samePlaneMove(moves[index], move)) continue;
      for (const key of prep.keys) if (other.keys.has(key)) return { reason: 'the faces share an edge or a corner' };
    }
    preps.push(prep);
  }
  const vertices = Float32Array.from(mesh.vertices);
  const normals = Float32Array.from(mesh.normals);
  const lines = { creases: preps[0]?.creases ? Float32Array.from(preps[0].creases.segments) : null, outline: preps[0]?.outline ? Float32Array.from(preps[0].outline.segments) : null };
  const shifted = { creases: new Set(), outline: new Set() };
  for (const [index, prep] of preps.entries()) {
    const { n, indices, low, high, faceVertices } = prep;
    const { normal: tilted, point } = moves[index];
    const along = dot(tilted, n);
    if (!(along > 1e-3)) return { reason: 'the tilt is too steep' };
    const target = dot(tilted, point);
    // The shift along n that takes the point at `at` of `array` onto the new plane.
    const shift = (array, at) => (target - (array[at] * tilted[0] + array[at + 1] * tilted[1] + array[at + 2] * tilted[2])) / along;
    for (let i = 0; i < indices.length; i++) {
      const at = indices[i] * 3;
      const s = shift(mesh.vertices, at);
      if (!(s > low[i] + 1e-6) || !(s < high[i] - 1e-6)) return { reason: 'the face would pass the far end of a wall beside it' };
      vertices[at] += s * n[0]; vertices[at + 1] += s * n[1]; vertices[at + 2] += s * n[2];
    }
    for (const vertex of faceVertices) normals.set(tilted, vertex * 3);
    for (const [name, out] of Object.entries(lines)) {
      const source = prep[name === 'creases' ? 'creases' : 'outline'];
      if (!out || !source) continue;
      for (const at of source.ends) {
        if (shifted[name].has(at)) continue;
        shifted[name].add(at);
        const s = shift(source.segments, at);
        out[at] += s * n[0]; out[at + 1] += s * n[1]; out[at + 2] += s * n[2];
      }
    }
  }
  // The pushed bodies' face bounds follow their moved vertices (the interface reads them: bounds, gizmo placement).
  const bodies = new Set(moves.map((move) => move.face.body));
  const faces = mesh.faces.map((face) => {
    if (!bodies.has(face.body) || !face.count) return face;
    const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
    for (let k = face.start * 3; k < (face.start + face.count) * 3; k++) {
      const at = mesh.triangles[k] * 3;
      for (let axis = 0; axis < 3; axis++) { const value = vertices[at + axis]; if (value < min[axis]) min[axis] = value; if (value > max[axis]) max[axis] = value; }
    }
    return { ...face, bounds: { min, max } };
  });
  return { ...mesh, vertices, normals, faces, ...(lines.creases ? { dragLines: lines.creases } : {}), dragOutline: lines.outline ?? new Float32Array(0) };
}

// The pushed and tilted base for a face edit: { kind: 'face', count: 0, mesh }, or { reason } when this edit cannot be drawn so.
// Several faces (face-edit.js `extraFaces`) are each pushed along the shared normal onto their own plane moved by the distance.
export function buildFaceProxy(mesh, feature) {
  const { normal } = frameOf(feature.plane);
  if (feature.extraFaces?.length) {
    const moves = faceEditFaces(feature).map((face) => {
      const { origin } = frameOf(face.plane);
      return { face: { ...face, pivot: origin }, normal, point: origin.map((value, axis) => value + normal[axis] * feature.distance) };
    });
    const pushed = pushFaces(mesh, moves);
    return pushed.reason ? pushed : { kind: 'face', count: 0, mesh: pushed };
  }
  const point = feature.pivot.map((value, axis) => value + normal[axis] * feature.distance);
  const pushed = pushFaces(mesh, [{ face: feature, normal: faceEditNormal(feature.plane, feature.tilt), point }]);
  return pushed.reason ? pushed : { kind: 'face', count: 0, mesh: pushed };
}
