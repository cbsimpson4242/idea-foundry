// What the viewport shows while the Move gizmo is dragged: the mesh already on screen with the moving bodies carried rigidly from
// where that mesh shows them (`from`) to where the drag has them now (`to`). No kernel round trip per pointer event: the exact
// preview is built when the drag pauses or ends, and this view then continues from it. Pure maths over the kernel mesh; no
// three.js and no DOM.
import { creaseSegments } from './crease-edges.js';
import { roundOutlineSegments } from './round-outline.js';
import { applyMove, rotationMatrix, transpose } from './move-math.js';

const CREASE_ANGLE = 30; // the viewport's crease angle (viewport.js setMesh)

// The rigid map taking points placed by `from` to where `to` places them: p -> R p + d.
export function relativeMove(from, to) {
  const back = transpose(rotationMatrix(from.r));
  const forward = rotationMatrix(to.r);
  const R = forward.map((row) => [0, 1, 2].map((column) => row[0] * back[0][column] + row[1] * back[1][column] + row[2] * back[2][column]));
  // d = to(from^-1(0)).
  const origin = from.pivot.map((value, axis) => -value - from.t[axis]);
  const unmoved = [0, 1, 2].map((axis) => back[axis][0] * origin[0] + back[axis][1] * origin[1] + back[axis][2] * origin[2] + from.pivot[axis]);
  return { R, d: applyMove(to, unmoved) };
}
const isIdentity = ({ R, d }) => d.every((value) => Math.abs(value) < 1e-12) && R.every((row, i) => row.every((value, j) => Math.abs(value - (i === j ? 1 : 0)) < 1e-12));

// Per base mesh and moving set: the moving vertices, and the crease and round-outline lines split into the part that stays and
// the part that moves (computed once per drag, not once per pointer event).
const prepared = new WeakMap();
function prepare(mesh, ids) {
  const key = [...ids].sort().join('\u0001');
  let byKey = prepared.get(mesh);
  if (!byKey) prepared.set(mesh, byKey = new Map());
  if (byKey.has(key)) return byKey.get(key);
  const moving = new Set(ids);
  const vertexCount = mesh.vertices.length / 3;
  const marks = new Uint8Array(vertexCount);
  const parts = { still: [], moving: [] };
  for (const face of mesh.faces) {
    const range = mesh.triangles.subarray(face.start * 3, (face.start + face.count) * 3);
    if (moving.has(face.body)) for (const index of range) marks[index] = 1;
    parts[moving.has(face.body) ? 'moving' : 'still'].push(range);
  }
  const join = (list) => { let total = 0; for (const part of list) total += part.length; const out = new Uint32Array(total); let at = 0; for (const part of list) { out.set(part, at); at += part.length; } return out; };
  let count = 0;
  for (const mark of marks) count += mark;
  const vertices = new Uint32Array(count);
  for (let index = 0, at = 0; index < vertexCount; index++) if (marks[index]) vertices[at++] = index;
  const creases = (triangles) => triangles.length ? creaseSegments(mesh.vertices, triangles, CREASE_ANGLE) : new Float32Array(0);
  const still = creases(join(parts.still));
  const moved = creases(join(parts.moving));
  const outlines = (keep) => roundOutlineSegments({ ...mesh, faces: mesh.faces.filter((face) => moving.has(face.body) === keep) });
  const entry = {
    vertices,
    // A null crease list means the fast extractor declined this input: the viewport then extracts the lines itself.
    lines: still && moved ? { still, moving: moved } : null,
    outline: { still: outlines(false), moving: outlines(true) },
  };
  byKey.set(key, entry);
  return entry;
}

function placeTriples(source, out, { R, d }, translate) {
  for (let i = 0; i < source.length; i += 3) {
    const x = source[i], y = source[i + 1], z = source[i + 2];
    out[i] = R[0][0] * x + R[0][1] * y + R[0][2] * z + (translate ? d[0] : 0);
    out[i + 1] = R[1][0] * x + R[1][1] * y + R[1][2] * z + (translate ? d[1] : 0);
    out[i + 2] = R[2][0] * x + R[2][1] * y + R[2][2] * z + (translate ? d[2] : 0);
  }
  return out;
}
const joined = (still, moving, map) => {
  const out = new Float32Array(still.length + moving.length);
  out.set(still, 0);
  placeTriples(moving, out.subarray(still.length), map, true);
  return out;
};

// The mesh to show: `mesh` (the kernel mesh on screen, which places the bodies `ids` by the move `from`) with those bodies carried
// to where the move `to` places them. Returns `mesh` itself when nothing moves. The result carries `dragLines` (its crease
// lines) and `dragOutline` (its round outlines) so the viewport need not extract them again for every pointer event.
let last = null;
export function draggedMesh(mesh, ids, from, to) {
  if (!mesh || !ids?.length) return mesh;
  const map = relativeMove(from, to);
  if (isIdentity(map)) return mesh;
  const signature = [...map.R.flat(), ...map.d].join(',');
  if (last && last.mesh === mesh && last.signature === signature && last.ids === ids.join('\u0001')) return last.result;
  const { vertices: moving, lines, outline } = prepare(mesh, ids);
  const vertices = Float32Array.from(mesh.vertices);
  const normals = Float32Array.from(mesh.normals);
  const { R, d } = map;
  for (const index of moving) {
    const at = index * 3;
    const x = vertices[at], y = vertices[at + 1], z = vertices[at + 2];
    vertices[at] = R[0][0] * x + R[0][1] * y + R[0][2] * z + d[0];
    vertices[at + 1] = R[1][0] * x + R[1][1] * y + R[1][2] * z + d[1];
    vertices[at + 2] = R[2][0] * x + R[2][1] * y + R[2][2] * z + d[2];
    const u = normals[at], v = normals[at + 1], w = normals[at + 2];
    normals[at] = R[0][0] * u + R[0][1] * v + R[0][2] * w;
    normals[at + 1] = R[1][0] * u + R[1][1] * v + R[1][2] * w;
    normals[at + 2] = R[2][0] * u + R[2][1] * v + R[2][2] * w;
  }
  const set = new Set(ids);
  // The carried faces' bounds and centres (flat-face planes are re-made by the exact preview that follows the drag).
  const faces = mesh.faces.map((face) => {
    if (!set.has(face.body)) return face;
    const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
    for (let at = face.start * 3; at < (face.start + face.count) * 3; at++) {
      const index = mesh.triangles[at] * 3;
      for (let axis = 0; axis < 3; axis++) { const value = vertices[index + axis]; if (value < min[axis]) min[axis] = value; if (value > max[axis]) max[axis] = value; }
    }
    return { ...face, bounds: { min, max }, ...(face.center ? { center: [0, 1, 2].map((axis) => R[axis][0] * face.center[0] + R[axis][1] * face.center[1] + R[axis][2] * face.center[2] + d[axis]) } : {}) };
  });
  const carryEdge = (edge) => (set.has(edge.body) && edge.points ? { ...edge, points: Array.from(placeTriples(edge.points, new Array(edge.points.length), map, true)) } : edge);
  const result = {
    ...mesh, vertices, normals, faces,
    edges: mesh.edges?.map(carryEdge),
    ...(mesh.selectionEdges ? { selectionEdges: mesh.selectionEdges.map(carryEdge) } : {}),
    ...(mesh.cosmeticThreads ? { cosmeticThreads: mesh.cosmeticThreads.map((thread) => (set.has(thread.body) ? { ...thread, segments: Array.from(placeTriples(thread.segments, new Array(thread.segments.length), map, true)) } : thread)) } : {}),
    ...(lines ? { dragLines: joined(lines.still, lines.moving, map) } : {}),
    dragOutline: joined(outline.still, outline.moving, map),
  };
  last = { mesh, signature, ids: ids.join('\u0001'), result };
  return result;
}
