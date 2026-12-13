// Picking the geometry references of Move/Copy and Align (move-refs.js) under the pointer on the model being shown: vertices, edge
// midpoints, circle centres, sketch points and the origin as points; straight and circular edges and the origin axes as lines;
// flat faces, origin planes and construction planes as planes. Also what Set Pivot snaps to. Every reference is built from the
// kernel's exact topology records (edge and face indices), never from triangles.
import { frameOf, planePoint } from './frames.js';
import { constructionPickCandidates } from './move-construction-adapter.js';
import { pickMark, screenDistance } from './construction-picks.js';
import { storedFaceName } from './face-names.js';

const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const same = (a, b) => a.every((value, axis) => Math.abs(value - b[axis]) <= 1e-9 * Math.max(1, Math.abs(value)));
const closed = (edge) => same(edge.a, edge.b);
const edgesOf = (mesh) => (mesh?.selectionEdges?.length ? mesh.selectionEdges : mesh?.edges ?? []).filter((edge) => Number.isInteger(edge.index) && Number.isInteger(edge.n));
const faceCount = (mesh, face) => face.faceCount ?? Math.max(...(mesh?.faces ?? []).filter((item) => item.body === face.body).map((item) => (item.index ?? 0) + 1));

// ---- References from kernel records -----------------------------------------------------------------------------
export function vertexRef(edge, point) {
  const isA = same(point, edge.a);
  return { kind: 'vertex', body: edge.body, edge: edge.index, end: isA === Boolean(edge.sa) ? 'start' : 'end', n: edge.n, at: [...point] };
}
export const midpointRef = (edge) => ({ kind: 'midpoint', body: edge.body, edge: edge.index, n: edge.n, at: [...edge.m] });
export const centerRef = (edge) => ({ kind: 'center', body: edge.body, edge: edge.index, n: edge.n, at: [...edge.circle.center] });
export function edgeLineRef(edge) {
  if (edge.circle) return { kind: 'edge', body: edge.body, edge: edge.index, n: edge.n, at: { point: [...edge.circle.center], dir: [...edge.circle.axis] } };
  if (!edge.line) return null;
  const dir = edge.sa ? sub(edge.b, edge.a) : sub(edge.a, edge.b);
  return { kind: 'edge', body: edge.body, edge: edge.index, n: edge.n, at: { point: [...edge.m], dir } };
}
export function faceRefOf(mesh, face) {
  if (!Number.isInteger(face?.index) || !face.center) return null;
  const n = faceCount(mesh, face);
  return face.plane
    ? { kind: 'face', body: face.body, face: face.index, n, at: { origin: [...face.center], normal: [...frameOf(face.plane).normal] } }
    : null;
}
// The axis of a cylindrical, conical or toroidal face record (the kernel reports `axis: { kind, point, dir }`), through the point of
// the axis nearest the face centre, as a parametric face-axis LineRef; null for flat, spherical and free-form faces.
export const AXIS_FACE_KINDS = ['cylinder', 'cone', 'torus'];
export function faceAxisRef(mesh, face) {
  const axis = face?.axis;
  if (!Number.isInteger(face?.index) || !face.center || face.plane || !axis || !AXIS_FACE_KINDS.includes(axis.kind) || !axis.dir || !axis.point) return null;
  const length = Math.hypot(...axis.dir);
  if (!(length > 1e-12)) return null;
  const dir = axis.dir.map((value) => value / length);
  const along = dir.reduce((sum, value, i) => sum + value * (face.center[i] - axis.point[i]), 0);
  const point = axis.point.map((value, i) => value + dir[i] * along);
  return { kind: 'face-axis', body: face.body, face: face.index, n: faceCount(mesh, face), at: { point, dir } };
}
export const faceCenterRef = (mesh, face) => (Number.isInteger(face?.index) && face.center ? { kind: 'face-center', body: face.body, face: face.index, n: faceCount(mesh, face), at: [...face.center] } : null);

// Every point a click can take: { point, ref } (vertices, midpoints of open edges, circle centres, sketch points).
export function pointCandidates(mesh, sketches = []) {
  const found = [];
  const seen = new Set();
  const push = (point, ref) => { const key = `${ref.kind}|${ref.body ?? ref.sketch}|${point.map((value) => value.toFixed(6)).join(',')}`; if (!seen.has(key)) { seen.add(key); found.push({ point, ref }); } };
  for (const edge of edgesOf(mesh)) {
    for (const point of closed(edge) ? [edge.a] : [edge.a, edge.b]) push(point, vertexRef(edge, point));
    if (!closed(edge)) push(edge.m, midpointRef(edge));
    if (edge.circle) push(edge.circle.center, centerRef(edge));
  }
  for (const sketch of sketches) {
    for (const point of sketch.points ?? []) {
      const at = planePoint(sketch.plane, point.u, point.v);
      push(at, { kind: 'sketch-point', sketch: sketch.id, point: point.id, at });
    }
  }
  for (const item of constructionPickCandidates()) if (item.kind === 'point') push(item.point, { kind: 'construction-point', construction: item.id, at: item.point });
  return found;
}

// ---- Persistent names --------------------------------------------------------------------------------------------
// A reference with the persistent name of the edge or face it was picked on (move-refs.js; docs/TOPOLOGY_NAMING.md), as Move and
// Align store it: an edge's (an edge's line, with whether it is straight; an edge's midpoint; a circle's centre) or a face's (a flat
// face, a face's centre or axis), copied from the kernel's record (its `name`, marked as every pick stores it). A vertex is the end of
// its edge that another edge ending there shares: it stores both edges' names (`name`, `meets`), the other edge being the first
// named edge of the same body that shares exactly that one end with it. A reference on an item without a name, or a vertex where no
// other named edge ends, stores none (today's guard then decides, as before names).
export function namedRef(mesh, ref) {
  if (!ref || typeof ref.body !== 'string') return ref;
  if (['vertex', 'midpoint', 'center', 'edge'].includes(ref.kind)) {
    const edges = edgesOf(mesh).filter((edge) => edge.body === ref.body);
    const edge = edges.find((item) => item.index === ref.edge);
    if (!edge?.name) return ref;
    if (ref.kind === 'vertex') {
      const meets = otherEdgeAt(edges, edge, ref.at);
      return meets ? { ...ref, name: structuredClone(edge.name), meets: structuredClone(meets.name) } : ref;
    }
    return { ...ref, name: structuredClone(edge.name), ...(ref.kind === 'edge' ? { straight: !edge.circle } : {}) };
  }
  if (['face', 'face-center', 'face-axis'].includes(ref.kind)) {
    const face = (mesh?.faces ?? []).find((item) => item.body === ref.body && item.index === ref.face);
    return face?.name ? { ...ref, name: storedFaceName(face.name) } : ref;
  }
  return ref;
}
// The first named edge of `edges` (one body's records) other than `edge` with an end at `point`, sharing exactly that end with `edge`.
export function otherEdgeAt(edges, edge, point) {
  const ends = (item) => (closed(item) ? [item.a] : [item.a, item.b]);
  const own = ends(edge);
  return edges.find((item) => item !== edge && (edge.index === undefined || item.index !== edge.index) && item.name && ends(item).some((end) => same(end, point))
    && own.filter((end) => ends(item).some((other) => same(other, end))).length === 1) ?? null;
}

// The name a construction pick stores beside a fixed snapshot of a body's item (construction.js; the step's `refNames`): { body,
// name, meets? } for a straight edge's `segment` or a circular edge's `curve` (the picked edge record `edge`), a vertex's `xyz` (the
// first named edge of `body` ending at the point, and another named edge sharing that end with it: as a Move's vertex) and a curved
// face's `surface` (the picked face record `face`); null for any other reference, or an item without a name.
export function snapshotName(mesh, ref, { edge = null, face = null, body = null } = {}) {
  if (!ref || typeof ref !== 'object') return null;
  if ((ref.segment || ref.curve) && edge?.name && edge.body) return { body: edge.body, name: structuredClone(edge.name) };
  if (ref.surface && face?.name && face.body) return { body: face.body, name: storedFaceName(face.name) };
  if (ref.xyz && body) {
    const edges = (mesh?.edges ?? []).filter((item) => item.body === body && item.name);
    for (const first of edges.filter((item) => same(item.a, ref.xyz) || same(item.b, ref.xyz))) {
      const meets = otherEdgeAt(edges, first, ref.xyz);
      if (meets) return { body, name: structuredClone(first.name), meets: structuredClone(meets.name) };
    }
  }
  return null;
}

// ---- Picking ----------------------------------------------------------------------------------------------------
// `want`: 'point' | 'line' | 'plane' | 'any'. Returns { ref, hover: { point } | { edge } | { face } | { origin } } or null.
// For 'line', a cylindrical, conical or toroidal face under the pointer gives its axis when no edge or axis is nearer; `pickFace`
// (default: the face shown under the pointer) lets a command pick faces on the model before its own step. For 'any' with
// `curvedFaces` (Align), such a face in front gives its axis too, after points and edges near the pointer.
// `named` (Move, Align): the reference carries the persistent name of the edge or face it is on (namedRef).
export function pickReference(viewport, mesh, event, want = 'any', { named = false, ...options } = {}) {
  const found = pickRaw(viewport, mesh, event, want, options);
  return named && found ? { ...found, ref: namedRef(mesh, found.ref) } : found;
}
function pickRaw(viewport, mesh, event, want, { sketches = [], allowOrigin = true, pickFace = null, curvedFaces = false } = {}) {
  const { clientX: x, clientY: y } = event;
  if (want === 'point' || want === 'any') {
    const candidates = pointCandidates(mesh, sketches);
    const found = viewport.pickInspectPoint(candidates, x, y, 10);
    if (found?.origin) { if (allowOrigin) return { ref: { kind: 'origin' }, hover: { point: [0, 0, 0] } }; }
    else if (found && !(curvedFaces && want === 'any' && centreOnFaceAxis(viewport, mesh, x, y, found))) return { ref: found.ref, hover: { point: found.point } };
    if (want === 'point') return null;
  }
  if (want === 'line' || want === 'any') {
    // A construction axis (drawn over the model) wins when it is nearer on screen than any edge.
    const mark = pickMark(x, y, { kinds: ['axis'] });
    const axisMark = mark && constructionPickCandidates().find((item) => item.id === mark.id);
    const edgeHit = viewport.pickInspectEdge(edgesOf(mesh), x, y, 7);
    if (axisMark && !(edgeHit && screenDistance(x, y, edgeHit.points) < mark.distance)) {
      const dir = axisMark.b.map((value, axis) => value - axisMark.a[axis]);
      const length = Math.hypot(...dir);
      return { ref: { kind: 'construction-axis', construction: axisMark.id, at: { point: [...axisMark.a], dir: dir.map((value) => value / length) } }, hover: { construction: axisMark.id } };
    }
    const edge = edgeHit;
    const line = edge && edgeLineRef(edge);
    if (line) return { ref: line, hover: { edge } };
    if (allowOrigin) { const axis = viewport.pickAxis(x, y); if (axis) return { ref: { kind: 'axis', axis }, hover: { origin: axis } }; }
    if (want === 'line') {
      const face = pickFace ? pickFace(x, y) : viewport.pickFace(x, y);
      const axisRef = faceAxisRef(mesh, face);
      return axisRef ? { ref: axisRef, hover: { face } } : null;
    }
  }
  if (want === 'plane' || want === 'any') {
    const support = viewport.pickSupport(x, y);
    if (support?.kind === 'face') { const ref = faceRefOf(mesh, support.face); return ref ? { ref, hover: { face: support.face } } : null; }
    // `curvedFaces` (Align): pickSupport finds no support when the front-most face under the pointer is curved; a cylindrical,
    // conical or toroidal one then gives its axis (never a flat face behind it). The model face under the pointer also wins over
    // an origin plane's pick patch in front of it (an undrawn area: a part sitting at the origin would otherwise lose clicks to
    // it); off the model the origin planes are picked as before.
    if (want === 'any' && curvedFaces && (!support || support.kind === 'origin')) {
      const face = viewport.pickFace(x, y);
      if (face) { const ref = face.plane ? faceRefOf(mesh, face) : faceAxisRef(mesh, face); return ref ? { ref, hover: { face } } : null; }
    }
    if (support?.kind === 'construction' && support.plane) {
      const frame = frameOf(support.plane);
      return { ref: { kind: 'construction-plane', construction: support.id, at: { origin: frame.origin, normal: frame.normal } }, hover: { construction: support.id } };
    }
    if (support?.kind === 'origin' && allowOrigin) return { ref: { kind: 'origin-plane', plane: support.name }, hover: { origin: support.name } };
  }
  return null;
}

// A circle centre floats in the middle of a hole or rod end, so on screen it lies over the hole's far wall. With `curvedFaces`
// (Align) the curved face under the pointer wins over a centre on its own axis: the face is what is pointed at, and its axis
// contains the centre. Vertices and edges, which lie on the model, keep their priority; the rim edge still gives the circle's axis.
function centreOnFaceAxis(viewport, mesh, x, y, found) {
  if (found.ref?.kind !== 'center') return false;
  const face = viewport.pickFace(x, y);
  const axis = face && !face.plane ? faceAxisRef(mesh, face) : null;
  if (!axis) return false;
  const offset = sub(found.point, axis.at.point);
  const along = offset.reduce((sum, value, i) => sum + value * axis.at.dir[i], 0);
  const off = Math.hypot(...offset.map((value, i) => value - axis.at.dir[i] * along));
  return off <= 1e-6 * Math.max(1, Math.hypot(...found.point));
}

// What Set Pivot snaps to under the pointer: a point (vertex, midpoint, centre, sketch point, origin), else an edge (its midpoint,
// or a circle's centre, with the pivot Z along it), else a face (its centre; a flat face's normal as Z).
// -> { kind: 'point', point } | { kind: 'edge', a, b, m, circle? } | { kind: 'face', center, normal? } | null
export function pickPivotEntity(viewport, mesh, event, { sketches = [] } = {}) {
  const { clientX: x, clientY: y } = event;
  const found = viewport.pickInspectPoint(pointCandidates(mesh, sketches), x, y, 10);
  if (found) return { kind: 'point', point: [...found.point] };
  const edge = viewport.pickInspectEdge(edgesOf(mesh), x, y, 7);
  if (edge) return { kind: 'edge', a: edge.a, b: edge.b, m: edge.m, ...(edge.circle ? { circle: edge.circle } : {}) };
  const face = viewport.pickFace(x, y);
  if (face?.center) return { kind: 'face', center: [...face.center], ...(face.plane ? { normal: [...frameOf(face.plane).normal] } : {}) };
  return null;
}
