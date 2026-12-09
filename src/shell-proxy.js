// The instant preview of a Shell (see instant-preview.js for the contract): roughly what the hollowed body will look like, worked
// out in the browser from the kernel mesh of the model before the shell, with no kernel. Pure maths; no three.js, no DOM.
//
// The removed faces are left out and the rest of the body's surface is offset along its normals: inwards by the inside thickness
// (drawn facing into the cavity) and outwards by the outside thickness. Where faces meet at an edge or a corner, every face's
// vertex there moves to the same point, the one that keeps each face's plane at the offset distance (the least-squares solution
// of n_i · m = 1 over the distinct normals there), so a box's inner walls meet in sharp corners as a Sharp shell's do, and the
// offset surfaces stay closed. Each opening gets a flat rim from the outer to the inner surface along the removed faces' edges.
// This is exact for a body of flat faces whose offset faces still meet the same neighbours (a box, a prism); curved faces are
// offset at their mesh vertices (a fine polygon of the exact offset); a Rounded shell's rounded outer corners and anything the
// offset turns inside out (a thickness the part cannot hold) are not modelled: the exact preview, or its refusal, replaces it.
//
// The proxy is a whole display mesh (`proxy.mesh`), the base with the shelled body's triangles replaced.
import { positionKey } from './face-proxy.js';

const DISTINCT = Math.cos((1 * Math.PI) / 180); // normals closer than 1° are one surface direction
const TANGENT = Math.cos((2 * Math.PI) / 180); // faces meeting this smoothly are one tangent chain
const MAX_STRETCH = 4; // an offset direction never longer than this (nearly parallel faces)

const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

// The removed faces' records: by exact face index (the shell's references), widened over smooth neighbours with Tangent Chain.
export function removedFaces(mesh, feature) {
  const bodyFaces = mesh.faces.filter((face) => face.body === feature.body && face.count);
  const picked = bodyFaces.filter((face) => feature.faces.some((reference) => reference.index === face.index));
  if (picked.length !== feature.faces.length) return null;
  if (!feature.tangentChain || !picked.length) return picked;
  // Tangent neighbours: faces sharing a vertex position where their normals agree.
  const { vertices, normals, triangles } = mesh;
  const at = new Map();
  for (const face of bodyFaces) for (let k = face.start * 3; k < (face.start + face.count) * 3; k++) {
    const index = triangles[k];
    const key = positionKey(vertices, index * 3);
    if (!at.has(key)) at.set(key, []);
    at.get(key).push({ face, normal: [normals[index * 3], normals[index * 3 + 1], normals[index * 3 + 2]] });
  }
  const chain = new Set(picked);
  for (let queue = [...picked]; queue.length;) {
    const face = queue.pop();
    for (let k = face.start * 3; k < (face.start + face.count) * 3; k++) {
      const index = triangles[k];
      const own = [normals[index * 3], normals[index * 3 + 1], normals[index * 3 + 2]];
      for (const other of at.get(positionKey(vertices, index * 3)) ?? []) {
        if (chain.has(other.face) || dot(own, other.normal) < TANGENT) continue;
        chain.add(other.face);
        queue.push(other.face);
      }
    }
  }
  return [...chain];
}

// The direction m a position moves along so that each of the planes through it with normals `list` moves by one unit: n_i · m = 1.
export function offsetDirection(list) {
  const distinct = [];
  for (const n of list) {
    const same = distinct.find((d) => dot(d.n, n) >= DISTINCT);
    if (same) { same.sum = same.sum.map((value, axis) => value + n[axis]); same.count++; } else distinct.push({ n, sum: [...n], count: 1 });
  }
  const normalsHere = distinct.map(({ sum }) => { const l = Math.hypot(...sum); return sum.map((value) => value / l); });
  let m;
  if (normalsHere.length === 1) m = normalsHere[0];
  else if (normalsHere.length === 2) {
    const [a, b] = normalsHere;
    m = a.map((value, axis) => (value + b[axis]) / (1 + dot(a, b)));
  } else {
    // Least squares: (NᵀN) m = Nᵀ 1.
    const A = [[0, 0, 0], [0, 0, 0], [0, 0, 0]], rhs = [0, 0, 0];
    for (const n of normalsHere) for (let i = 0; i < 3; i++) { rhs[i] += n[i]; for (let j = 0; j < 3; j++) A[i][j] += n[i] * n[j]; }
    m = solve3(A, rhs) ?? normalsHere.reduce((sum, n) => sum.map((value, axis) => value + n[axis] / normalsHere.length), [0, 0, 0]);
  }
  const length = Math.hypot(...m);
  return length > MAX_STRETCH ? m.map((value) => (value / length) * MAX_STRETCH) : m;
}
function solve3(A, b) {
  const det = (M) => M[0][0] * (M[1][1] * M[2][2] - M[1][2] * M[2][1]) - M[0][1] * (M[1][0] * M[2][2] - M[1][2] * M[2][0]) + M[0][2] * (M[1][0] * M[2][1] - M[1][1] * M[2][0]);
  const d = det(A);
  if (Math.abs(d) < 1e-9) return null;
  return [0, 1, 2].map((column) => det(A.map((row, i) => row.map((value, j) => (j === column ? b[i] : value)))) / d);
}

// Per base mesh and removed set: the kept faces, each vertex's offset direction, and the opening's rim edges (once per selection,
// not once per thickness).
const prepared = new WeakMap();
function prepare(mesh, feature) {
  const key = JSON.stringify([feature.body, feature.faces.map((face) => face.index), Boolean(feature.tangentChain)]);
  let byKey = prepared.get(mesh);
  if (!byKey) prepared.set(mesh, byKey = new Map());
  if (!byKey.has(key)) byKey.set(key, prepareShell(mesh, feature));
  return byKey.get(key);
}
function prepareShell(mesh, feature) {
  const removed = removedFaces(mesh, feature);
  if (!removed) return { reason: 'a removed face is not in the mesh' };
  const gone = new Set(removed);
  const { vertices, normals, triangles } = mesh;
  const bodyFaces = mesh.faces.filter((face) => face.body === feature.body && face.count);
  if (!bodyFaces.length) return { reason: 'the body is not in the mesh' };
  const kept = bodyFaces.filter((face) => !gone.has(face));
  if (!kept.length) return { reason: 'every face is removed' };
  const keys = new Map();
  const keyOf = (index) => { let key = keys.get(index); if (key === undefined) keys.set(index, key = positionKey(vertices, index * 3)); return key; };
  // Offset directions per position, from the kept faces' normals there, then per vertex index of the kept faces.
  const normalsAt = new Map();
  for (const face of kept) for (let k = face.start * 3; k < (face.start + face.count) * 3; k++) {
    const index = triangles[k];
    const key = keyOf(index);
    if (!normalsAt.has(key)) normalsAt.set(key, []);
    normalsAt.get(key).push([normals[index * 3], normals[index * 3 + 1], normals[index * 3 + 2]]);
  }
  const byPosition = new Map([...normalsAt].map(([key, list]) => [key, offsetDirection(list)]));
  const direction = new Float32Array(vertices.length);
  for (const [index, key] of keys) { const m = byPosition.get(key); if (m) direction.set(m, index * 3); }
  // The rims: every kept triangle edge a → b that a removed face runs along (b → a) is on an opening's boundary; it faces like the
  // removed face there.
  const removedEdges = new Map();
  for (const face of removed) for (let k = face.start * 3; k < (face.start + face.count) * 3; k += 3) {
    for (let j = 0; j < 3; j++) { const a = triangles[k + j], b = triangles[k + (j + 1) % 3]; removedEdges.set(`${keyOf(a)}|${keyOf(b)}`, a); }
  }
  const rims = [];
  for (const face of kept) for (let k = face.start * 3; k < (face.start + face.count) * 3; k += 3) {
    for (let j = 0; j < 3; j++) {
      const a = triangles[k + j], b = triangles[k + (j + 1) % 3];
      const across = removedEdges.get(`${keyOf(b)}|${keyOf(a)}`) ?? removedEdges.get(`${keyOf(a)}|${keyOf(b)}`);
      if (across !== undefined) rims.push([a, b, across]);
    }
  }
  return { gone, direction, rims };
}

// The shelled base: { kind: 'shell', count: 0, mesh }, or { reason } when this shell cannot be drawn so.
export function buildShellProxy(mesh, feature) {
  if (!mesh?.faces || !Array.isArray(feature?.faces)) return { reason: 'no model' };
  const inside = feature.direction === 'outside' ? 0 : feature.insideThickness;
  const outside = feature.direction === 'inside' ? 0 : feature.outsideThickness;
  if (!(inside >= 0) || !(outside >= 0) || inside + outside <= 0) return { reason: 'no thickness' };
  const prep = prepare(mesh, feature);
  if (prep.reason) return prep;
  const { gone, direction, rims } = prep;
  const { vertices, normals, triangles } = mesh;
  let total = 0;
  for (const face of mesh.faces) total += face.body === feature.body ? (gone.has(face) ? 0 : 2 * face.count) : face.count;
  total += rims.length * 2;
  const outVertices = new Float32Array(total * 9), outNormals = new Float32Array(total * 9);
  let at = 0; // floats written
  const put = (index, distance, flip) => {
    const i = index * 3;
    outVertices[at] = vertices[i] + direction[i] * distance; outVertices[at + 1] = vertices[i + 1] + direction[i + 1] * distance; outVertices[at + 2] = vertices[i + 2] + direction[i + 2] * distance;
    outNormals[at] = flip * normals[i]; outNormals[at + 1] = flip * normals[i + 1]; outNormals[at + 2] = flip * normals[i + 2];
    at += 3;
  };
  const faces = [];
  // Each face record keeps its triangles' bounds (the interface reads every face's bounds).
  const record = (face, write) => {
    const start = at / 9;
    write();
    const count = at / 9 - start;
    if (!count) return;
    const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
    for (let k = start * 9; k < at; k += 3) for (let axis = 0; axis < 3; axis++) { const value = outVertices[k + axis]; if (value < min[axis]) min[axis] = value; if (value > max[axis]) max[axis] = value; }
    faces.push({ ...face, start, count, bounds: { min, max } });
  };
  for (const face of mesh.faces) {
    if (!face.count) continue;
    const range = [face.start * 3, (face.start + face.count) * 3];
    if (face.body !== feature.body) { record(face, () => { for (let k = range[0]; k < range[1]; k++) put(triangles[k], 0, 1); }); continue; }
    if (gone.has(face)) continue;
    // The outer surface: the face itself, or its outward offset.
    record(face, () => { for (let k = range[0]; k < range[1]; k++) put(triangles[k], outside, 1); });
  }
  // The inner surface, facing into the cavity: each kept face itself or its inward offset, wound the other way. Drawn after every
  // outer face, so a draft-transparent body does not show its inner walls through its outer ones.
  for (const face of mesh.faces) {
    if (face.body !== feature.body || gone.has(face) || !face.count) continue;
    record({ body: face.body, index: null, center: null, plane: null, surface: null, round: null, inner: true }, () => {
      for (let k = face.start * 3; k < (face.start + face.count) * 3; k += 3) { put(triangles[k], -inside, -1); put(triangles[k + 2], -inside, -1); put(triangles[k + 1], -inside, -1); }
    });
  }
  // The rims, from the outer to the inner surface along the opening, facing like the removed face.
  record({ body: feature.body, index: null, center: null, plane: null, surface: null, round: null, rim: true }, () => {
    const corner = (index, distance) => [0, 1, 2].map((axis) => vertices[index * 3 + axis] + direction[index * 3 + axis] * distance);
    const tri = (points, facing) => {
      const e1 = points[1].map((value, axis) => value - points[0][axis]), e2 = points[2].map((value, axis) => value - points[0][axis]);
      const n = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]];
      const order = dot(n, facing) < 0 ? [0, 2, 1] : [0, 1, 2];
      for (const k of order) { outVertices.set(points[k], at); outNormals.set(facing, at); at += 3; }
    };
    for (const [a, b, across] of rims) {
      const facing = [normals[across * 3], normals[across * 3 + 1], normals[across * 3 + 2]];
      const quad = [corner(a, outside), corner(b, outside), corner(b, -inside), corner(a, -inside)];
      tri([quad[0], quad[1], quad[2]], facing);
      tri([quad[0], quad[2], quad[3]], facing);
    }
  });
  const count = at / 3;
  return {
    kind: 'shell', count: 0,
    mesh: { ...mesh, vertices: outVertices.subarray(0, at), normals: outNormals.subarray(0, at), triangles: Uint32Array.from({ length: count }, (_, i) => i), faces, dragLines: undefined, dragOutline: undefined },
  };
}
