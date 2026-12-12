// The display record of a body (kernel.js displayBody: its tessellation, volume, face records and edge records) carried through a
// rigid Move instead of being rebuilt. Re-tessellating a moved body and re-reading every face and edge from OCCT costs the same as
// building it the first time (hundreds of milliseconds for a detailed part), yet a rigid motion changes none of it except where
// it is: points move, directions turn, and the few orientation-dependent choices (which end of an edge sorts first, which of an
// edge's two faces is "A") are made again. Pure maths; no OCCT.
import { isAxisPlane, planeFromNormal } from './frames.js';
import { applyMove, rotationMatrix } from './move-math.js';
import { edgeKey, orderedEnds } from './round.js';
import { orderFaces } from './round-section.js';

// Planar faces are recognised from the tessellation itself: one constant normal and every
// vertex on one plane, at any angle. Curved faces get `plane: null` and are not pickable.
// A face whose normal is a world axis is returned as `{ axis, sign, offset }`.
export function describeFace(vertices, normals, triangles, start, count) {
  const indices = new Set();
  for (let at = start; at < start + count; at++) indices.add(triangles[at]);
  const first = [...indices][0];
  const normal = [0, 1, 2].map((axis) => normals[first * 3 + axis]);
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  const sum = [0, 0, 0];
  let flat = true;
  for (const index of indices) {
    for (let axis = 0; axis < 3; axis++) {
      const value = vertices[index * 3 + axis];
      min[axis] = Math.min(min[axis], value);
      max[axis] = Math.max(max[axis], value);
      sum[axis] += value;
      if (Math.abs(normals[index * 3 + axis] - normal[axis]) > 1e-4) flat = false;
    }
  }
  const bounds = { min, max };
  if (!flat) return { plane: null, bounds };
  const centre = sum.map((value) => value / indices.size);
  const reach = Math.max(1, ...centre.map(Math.abs));
  for (const index of indices) {
    const distance = [0, 1, 2].reduce((total, axis) => total + (vertices[index * 3 + axis] - centre[axis]) * normal[axis], 0);
    if (Math.abs(distance) > 1e-5 * reach) return { plane: null, bounds };
  }
  const plane = planeFromNormal(normal, centre);
  return { plane, normal: isAxisPlane(plane) ? `${plane.sign > 0 ? '+' : '-'}${plane.axis}` : 'free', bounds };
}

// Point and direction maps of a rigid move ({ t, r, pivot }, move-math.js).
export function rigidMaps(move) {
  const m = rotationMatrix(move.r);
  const turn = (v) => [m[0][0] * v[0] + m[0][1] * v[1] + m[0][2] * v[2], m[1][0] * v[0] + m[1][1] * v[1] + m[1][2] * v[2], m[2][0] * v[0] + m[2][1] * v[1] + m[2][2] * v[2]];
  const place = (p) => applyMove(move, p);
  return { m, turn, place };
}

// A flat array of xyz triples mapped by `map`, in an array of the same kind. A plain array is filled from empty, in order, so it is a
// packed array like the one it maps: `new Array(n)` (and Array.from of it) is a holey one, which structuredClone (every merge of the
// model, meshBodies) copies several times slower.
function mapTriples(source, map) {
  const out = Array.isArray(source) ? [] : new source.constructor(source.length);
  for (let i = 0; i < source.length; i += 3) {
    const [x, y, z] = map([source[i], source[i + 1], source[i + 2]]);
    out[i] = x; out[i + 1] = y; out[i + 2] = z;
  }
  return out;
}

// An edge record (edgeRecords or selectionEdgeRecords) after the move: points and vectors carried, ends sorted again and the
// key re-made from them, the start-end flag (`sa`) following a swap, and the face order of a round frame (`u`) chosen again.
function movedEdge(edge, body, { turn, place }) {
  const next = { ...edge, body, moved: true };
  let a = place(edge.a), b = place(edge.b);
  const m = place(edge.m);
  const [first] = orderedEnds(a, b);
  const swapped = first !== a;
  if (swapped) [a, b] = [b, a];
  Object.assign(next, { a, m, b, key: edgeKey(body, a, m, b) });
  if (swapped && typeof edge.sa === 'boolean') next.sa = !edge.sa;
  if (edge.points) next.points = Array.isArray(edge.points) ? mapTriples(edge.points, place) : Array.from(mapTriples(edge.points, place));
  if (edge.d) next.d = turn(edge.d);
  if (Array.isArray(edge.u) && edge.u.length === 2) {
    const u = edge.u.map(turn);
    next.u = orderFaces(u[0], u[1]) ? u : [u[1], u[0]];
  }
  if (edge.circle) next.circle = { ...edge.circle, center: place(edge.circle.center), axis: turn(edge.circle.axis) };
  return next;
}

// Point and direction maps of a pattern instance's rigid transform ({ rotation: { degrees, axis, point }, translation }, pattern.js
// transformPatternPoint): rotate about the axis through `point`, then translate.
export function patternMaps(transform) {
  const { degrees, axis, point } = transform.rotation;
  const a = degrees * Math.PI / 180, c = Math.cos(a), s = Math.sin(a);
  const turn = (v) => {
    const k = axis[0] * v[0] + axis[1] * v[1] + axis[2] * v[2];
    const x = [axis[1] * v[2] - axis[2] * v[1], axis[2] * v[0] - axis[0] * v[2], axis[0] * v[1] - axis[1] * v[0]];
    return [0, 1, 2].map((i) => v[i] * c + x[i] * s + axis[i] * k * (1 - c));
  };
  const place = (p) => { const r = turn([p[0] - point[0], p[1] - point[1], p[2] - point[2]]); return [0, 1, 2].map((i) => point[i] + r[i] + transform.translation[i]); };
  return { turn, place };
}

// The display record of `body` (id) moved by `move`. Triangle order and face/edge indices are unchanged by a rigid motion, so
// every record keeps its place; the volume is unchanged. The record is marked `carried`: it agrees with a rebuild to rounding.
export function movedDisplay(display, move, body) {
  return { ...transformedDisplay(display, rigidMaps(move), body), carried: true };
}

// The display record of `body` (id) carried by any rigid motion given as point and direction maps ({ place, turn }), unmarked.
export function transformedDisplay(display, maps, body) {
  const { turn, place } = maps;
  const mesh = { ...display.mesh, vertices: mapTriples(display.mesh.vertices, place), normals: mapTriples(display.mesh.normals, turn) };
  const faces = display.faces.map((face) => {
    const described = describeFace(mesh.vertices, mesh.normals, mesh.triangles, face.start * 3, face.count * 3);
    const next = { ...face, plane: described.plane, bounds: described.bounds };
    if (described.normal) next.normal = described.normal; else delete next.normal;
    if (face.center) next.center = place(face.center);
    if (face.cylinder) next.cylinder = { ...face.cylinder, origin: place(face.cylinder.origin), axis: turn(face.cylinder.axis) };
    if (face.axis) next.axis = { ...face.axis, ...(face.axis.point ? { point: place(face.axis.point) } : {}), ...(face.axis.dir ? { dir: turn(face.axis.dir) } : {}), ...(face.axis.xdir ? { xdir: turn(face.axis.xdir) } : {}) };
    return next;
  });
  const edges = display.edges.map((edge) => movedEdge(edge, body, maps));
  const selectionEdges = display.selectionEdges ? display.selectionEdges.map((edge) => movedEdge(edge, body, maps)) : undefined;
  return { ...display, mesh, faces, edges, ...(selectionEdges ? { selectionEdges } : {}) };
}
