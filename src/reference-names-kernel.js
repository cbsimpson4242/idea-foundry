// Persistent names on the references of Move / Align and on the fixed snapshots of construction planes, axes and points
// (docs/TOPOLOGY_NAMING.md, *Move, Align and construction references*), the OpenCascade part: finding the edge, the vertex or the
// face a stored name means on the reference's own body, and what the reference stores for it now.
//
// The rule is the one of every named reference: found by its name, the item is the reference's, wherever an earlier step has moved
// it; found but no longer giving what the reference needs (an edge no longer straight or circular, a face no longer flat or of its
// surface kind), the step is refused with the repairable error; not found, today's guard decides. A name is matched only by the
// names its mark says (topology-names.js viewOf, face-names.js faceCandidates) and only by name: an edge among several of its names
// that the stored order does not tell apart, or a face whose pieces the stored point does not tell apart, is not found (never the
// nearest). Today's guard for a reference that stores a name is stricter than for one that does not (which every earlier file holds):
// where the body has names in the view the stored name is read against, a name that is not found means the item is gone, so the
// reference is taken only where it is still exactly as stored (a Move's reference: the item at its stored index still at its stored
// geometry; a snapshot: never) and otherwise refused; it never takes whatever item the stored index now gives (the index guard's rule
// for an unchanged count). Where the body has no names in that view (a step not named yet made it last), today's guard is unchanged.
//
// What a found item gives is read from the body's edge table (kernel.js edgeTableOf: every edge's ends, midpoint, kind and circle,
// worked out once per body shape) and the face facts kept with the shape's name index (face-names-kernel.js faceFacts), computed as
// today's resolver computes them (move-kernel.js resolveRefGeometry), so the names add no walk over the body's edges or faces per
// reference: on a body of a thousand faces such a walk costs more than the Move itself.
import { namesOf } from './topology-names-kernel.js';
import { edgeNamesWithPrior, resolveEdge, viewOf } from './topology-names.js';
import { faceFacts, faceNamesInView, findNamedFace } from './face-names-kernel.js';
import { AXIS_SURFACES } from './move-kernel.js';
import { curveFromSamples } from './construction.js';
import { shapeEdges } from './edge-table-kernel.js';

const free = (items) => items.forEach((item) => { try { item?.delete(); } catch { /* already freed */ } });
const tuple = (vector) => { try { return vector.toTuple(); } finally { vector.delete?.(); } };
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const sub = (a, b) => a.map((value, axis) => value - b[axis]);
const isVector = (value) => Array.isArray(value) && value.length === 3 && value.every(Number.isFinite);
// The index guard's test of a point or a direction still where it was stored (move-kernel.js), also used for snapshots: within a
// millionth (relative, at least 1e-6 mm), which a picked snapshot's rounding to 1e-6 mm stays within.
const close = (p, q, tolerance = 1e-6) => isVector(p) && isVector(q) && p.every((value, axis) => Math.abs(value - q[axis]) <= tolerance * Math.max(1, Math.abs(value), Math.abs(q[axis])));
const unitOf = (v) => { const length = Math.hypot(...v); return length > 0 ? v.map((value) => value / length) : v; };
const gone = (what, body) => `The ${what} on ${body} that this step references no longer exists. Edit the step and select it again.`;

// A body's roundable edges with their names in the three views, kept per body shape and name record (a shape never changes under
// a body record), so the names are worked out once per shape rather than once per reference, and a stored name is matched through
// an index of the names (the edges sharing a face name with it: resolveEdge's `resolver`), not by a walk over every edge.
const shapeEdgeNames = new WeakMap();
function edgesOf(body, edgeTable) {
  const sets = namesOf(body);
  if (!sets) return null;
  let held = shapeEdgeNames.get(body.shape);
  if (!held || held.sets !== sets) {
    const table = edgeTable(body);
    const items = table.roundable;
    const { names, prior, main } = edgeNamesWithPrior(items.map((item) => ({ m: item.m, faces: item.faceIndices })), sets);
    held = { sets, table, items, names, prior, main, resolver: { lookups: new Map() } };
    shapeEdgeNames.set(body.shape, held);
  }
  return held;
}
// No coordinates: resolveEdge then decides by the name alone (its stored order, or one edge meeting the name), never by where the edge
// was (its exact coordinates, or the clearly nearest of several edges of the name). NaN compares false with everything.
const NOWHERE = [NaN, NaN, NaN];
const noMatch = () => false;
// The edge a stored edge name means on `body`: -> { index (in the body's edge list), edge (its table entry), count }, null (not
// found), or { named: false } where the body's edges have no name in the view the stored name is read against.
function namedEdge(body, name, edgeTable) {
  const edges = edgesOf(body, edgeTable);
  if (!edges) return { named: false };
  const list = viewOf(name, edges.names, edges.prior, edges.main);
  if (!list.some(Boolean)) return { named: false };
  const match = resolveEdge({ a: NOWHERE, m: NOWHERE, b: NOWHERE, name }, edges.items, edges.names, noMatch, { prior: edges.prior, main: edges.main, resolver: edges.resolver });
  if (!match || match.by !== 'name') return null;
  const index = edges.items[match.index].edge;
  return { index, edge: edges.table.edges[index], count: edges.table.edges.length };
}
// An edge's ends as OpenCascade orients it (today's resolver reads `start` / `end`), from its table entry.
const endsOf = ({ a, b, sa }) => ({ start: sa ? a : b, end: sa ? b : a });
// The vertex a stored edge name and the name of another edge that ends there mean: the one end of the first edge that the other
// shares. -> { index, end, point, count }, null (either edge not found), { named: false }, or { refused } where both are found but no
// longer meet at exactly one end.
function namedVertex(body, name, meets, edgeTable, storedEnd) {
  const first = namedEdge(body, name, edgeTable);
  if (!first || first.named === false) return first;
  const other = namedEdge(body, meets, edgeTable);
  if (!other || other.named === false) return null;
  if (other.index === first.index) return { refused: true };
  const ends = endsOf(first.edge);
  const touches = (point) => close(point, other.edge.a) || close(point, other.edge.b);
  const closed = close(ends.start, ends.end);
  const shared = Object.entries(ends).filter(([, point]) => touches(point)).map(([end]) => end);
  if (closed ? !shared.length : shared.length !== 1) return { refused: true };
  const end = closed ? storedEnd : shared[0];
  return { index: first.index, end, point: ends[end], count: first.count };
}

const WHAT = { vertex: 'vertex', midpoint: 'edge', center: 'circular edge', edge: 'edge', 'face-center': 'face', 'face-axis': 'cylindrical, conical or toroidal face', face: 'flat face' };
// The geometry today's resolver gives a Move reference on edge `entry` (a table entry), as the reference's `at` stores it, or null
// where the edge does not give it (move-kernel.js resolveTopology: a vertex's end, an edge's midpoint, a circle's centre, a straight
// edge's line through its midpoint from its start to its end, a circular edge's axis through its centre). `source`: 'line' | 'circle'.
function edgeAt(kind, entry, end) {
  if (kind === 'vertex') return { at: [...endsOf(entry)[end]] };
  if (kind === 'midpoint') return { at: [...entry.m] };
  if (kind === 'center') return entry.kind === 'CIRCLE' && entry.circle ? { at: [...entry.circle.center] } : null;
  if (entry.kind === 'LINE') { const { start, end: last } = endsOf(entry); return { at: { point: [...entry.m], dir: unitOf(sub(last, start)) }, source: 'line' }; }
  if (entry.kind === 'CIRCLE' && entry.circle) return { at: { point: [...entry.circle.center], dir: [...entry.circle.axis] }, source: 'circle' };
  return null;
}
// The same on face `info` (face-names-kernel.js faceFacts): a face's centre, a flat face's plane, a face's axis through the point of
// it nearest the face's centre with the picked sense (move-kernel.js faceAxisLine).
function faceAt(kind, info, stored) {
  if (kind === 'face-center') return { at: [...info.center] };
  if (kind === 'face') return info.planar ? { at: { origin: [...info.center], normal: [...info.normal] } } : null;
  const axis = info.axis;
  if (!axis || !AXIS_SURFACES.includes(axis.kind) || !axis.dir) return null;
  const dir = unitOf(axis.dir);
  const point = axis.point.map((value, i) => value + dir[i] * dot(sub(info.center, axis.point), dir));
  const sense = dot(dir, stored.at.dir) < 0 ? -1 : 1;
  return { at: { point, dir: dir.map((value) => value * sense) } };
}
// Is geometry `at` where the reference stored it (the index guard's own test)?
function sameAt(ref, at) {
  if (Array.isArray(ref.at)) return close(at, ref.at);
  if (ref.at?.dir) return close(at.point, ref.at.point) && close(unitOf(at.dir), unitOf(ref.at.dir));
  return close(at.origin, ref.at.origin) && close(unitOf(at.normal), unitOf(ref.at.normal));
}

// A Move's or an Align's named reference (face-names.js namedReferences, `form: 'move'`). -> { fields, still } (the reference's index,
// count, `at` and a vertex's end now; `still`: as stored), null (today's guard decides), or { refused: message }.
function namedMoveRef(bodies, ref, edgeTable) {
  const stored = ref.stored;
  const body = bodies.find((item) => item.id === ref.body && item.shape);
  if (!body) return null;
  const onFace = ref.entity === 'face';
  const key = onFace ? 'face' : 'edge';
  const what = WHAT[stored.kind];
  // What the item at `index` gives the reference (`end`: a vertex's), or null.
  const geometryAt = (index, end) => {
    if (onFace) { const info = faceFacts(body, index); return info ? { ...faceAt(stored.kind, info, stored), count: info.count } : null; }
    const table = edgeTable(body), entry = table.edges[index];
    const found = entry ? edgeAt(stored.kind, entry, end) : null;
    return found ? { ...found, count: table.edges.length } : null;
  };
  let found;
  if (onFace) {
    if (!faceNamesInView(body, ref.name)) found = { named: false };
    else {
      const center = Array.isArray(stored.at) ? stored.at : stored.at?.origin;
      const face = findNamedFace(bodies, ref.body, ref.name, 'face', { index: stored.face, ...(center ? { center } : {}) });
      found = face && face.body === ref.body ? { index: face.index } : null;
    }
  } else if (ref.entity === 'vertex') found = namedVertex(body, ref.name, ref.meets, edgeTable, stored.end);
  else found = namedEdge(body, ref.name, edgeTable);
  if (found?.named === false) return null; // no names to tell by: today's guard, unchanged
  if (found?.refused) return { refused: gone(what, ref.body) };
  if (!found) {
    // Not found on a body that has names: the item is gone, unless it is still exactly where it was stored.
    const there = geometryAt(stored[key], stored.end);
    return there?.at && sameAt(stored, there.at) ? { fields: {}, still: true } : { refused: gone(what, ref.body) };
  }
  const end = found.end ?? stored.end;
  const now = geometryAt(found.index, end);
  if (!now?.at) return { refused: gone(what, ref.body) };
  // An edge picked straight (its line) or circular (its axis) must still be so.
  if (stored.kind === 'edge' && (now.source === 'line') !== stored.straight) return { refused: gone(stored.straight ? 'straight edge' : 'circular edge', ref.body) };
  const still = found.index === stored[key] && end === stored.end && sameAt(stored, now.at);
  return { fields: { [key]: found.index, n: now.count, at: now.at, ...(found.end ? { end: found.end } : {}) }, still };
}

// A construction step's named snapshot (face-names.js namedReferences, `form: 'snapshot'`). -> { value, still } (the snapshot now),
// null (today's guard: the stored snapshot), or { refused: message }.
function namedSnapshot(bodies, ref, edgeTable) {
  const stored = ref.stored;
  const body = bodies.find((item) => item.id === ref.body && item.shape);
  if (!body) return null;
  if (stored.xyz) {
    const found = namedVertex(body, ref.name, ref.meets, edgeTable, 'start');
    if (found?.named === false) return null;
    if (!found || found.refused) return { refused: gone('vertex', ref.body) };
    return { value: { xyz: [...found.point] }, still: close(found.point, stored.xyz) };
  }
  if (stored.segment || stored.curve) {
    const what = stored.segment ? 'straight edge' : 'circular edge';
    const found = namedEdge(body, ref.name, edgeTable);
    if (found?.named === false) return null;
    if (!found) return { refused: gone(what, ref.body) };
    if (stored.segment) {
      if (found.edge.kind !== 'LINE') return { refused: gone(what, ref.body) };
      // Its ends in the stored order (the sense of the stored segment kept: a plane through it faces the same way).
      const { a, b } = found.edge;
      const [first, second] = dot(sub(b, a), sub(stored.segment.b, stored.segment.a)) >= 0 ? [a, b] : [b, a];
      return { value: { segment: { a: [...first], b: [...second] } }, still: close(first, stored.segment.a) && close(second, stored.segment.b) };
    }
    if (found.edge.kind !== 'CIRCLE') return { refused: gone(what, ref.body) };
    const curve = circleSnapshot(body, found.index, stored.curve);
    if (!curve) return { refused: gone(what, ref.body) };
    const same = curve.kind === stored.curve.kind && close(curve.center, stored.curve.center) && close(curve.normal, stored.curve.normal) && Math.abs(curve.radius - stored.curve.radius) <= 1e-6 * Math.max(1, curve.radius)
      && close(curve.start, stored.curve.start) && (curve.kind === 'circle' || Math.abs(curve.sweep - stored.curve.sweep) <= 1e-6);
    return { value: { curve }, still: same };
  }
  if (stored.surface) {
    const what = { cylinder: 'cylindrical face', cone: 'conical face', torus: 'toroidal face', sphere: 'spherical face' }[stored.surface.kind] ?? 'face';
    if (!faceNamesInView(body, ref.name)) return null;
    const face = findNamedFace(bodies, ref.body, ref.name, 'face', {});
    if (!face || face.body !== ref.body) return { refused: gone(what, ref.body) };
    const axis = faceFacts(body, face.index)?.axis;
    if (!axis || axis.kind !== stored.surface.kind) return { refused: gone(what, ref.body) };
    // The picked sense of the axis kept (OpenCascade may report either), as a face's axis is (move-kernel.js faceAxisLine).
    const flip = stored.surface.dir && axis.dir && dot(axis.dir, stored.surface.dir) < 0;
    const surface = { kind: axis.kind, point: [...axis.point], ...(axis.dir ? { dir: flip ? axis.dir.map((value) => -value) : [...axis.dir] } : {}),
      ...(axis.xdir ? { xdir: [...axis.xdir] } : {}), ...(axis.radius ? { radius: axis.radius } : {}), ...(stored.surface.body !== undefined ? { body: stored.surface.body } : {}) };
    const still = close(surface.point, stored.surface.point) && (!surface.dir || close(surface.dir, stored.surface.dir)) && (!surface.xdir || !stored.surface.xdir || close(surface.xdir, stored.surface.xdir))
      && Math.abs((surface.radius ?? 0) - (stored.surface.radius ?? 0)) <= 1e-6 * Math.max(1, surface.radius ?? 0);
    return { value: { surface }, still };
  }
  return null;
}
// The `curve` snapshot of circular edge `index` of `body`, as a pick makes it (construction.js curveFromSamples, from points along the
// edge from its start to its end), here from exact points of the edge; run the way the stored curve runs (its sense about its axis).
function circleSnapshot(body, index, stored) {
  const edges = shapeEdges(body.shape);
  try {
    const edge = edges[index];
    if (!edge) return null;
    const points = [];
    for (let i = 0; i <= 32; i++) points.push(...tuple(edge.pointAt(i / 32)));
    const sense = (curve) => (curve.kind === 'circle' ? curve.normal : curve.normal.map((value) => value * Math.sign(curve.sweep)));
    let curve = curveFromSamples(points, null)?.curve ?? null;
    if (curve && dot(sense(curve), sense(stored)) < 0) {
      const reversed = [];
      for (let i = points.length / 3 - 1; i >= 0; i--) reversed.push(points[i * 3], points[i * 3 + 1], points[i * 3 + 2]);
      curve = curveFromSamples(reversed, null)?.curve ?? null;
    }
    return curve ? { ...curve, ...(stored.body !== undefined ? { body: stored.body } : {}) } : null;
  } finally { free(edges); }
}

// The kernel's finding of a named Move, Align or construction reference (face-names.js namedReferences, `kind: 'item'`), for
// face-names-kernel.js refreshStep. `edgeTable(body)`: the body's edge table (kernel.js edgeTableOf, kept with its display record).
export function namedItem(bodies, ref, edgeTable) {
  return ref.form === 'move' ? namedMoveRef(bodies, ref, edgeTable) : namedSnapshot(bodies, ref, edgeTable);
}
