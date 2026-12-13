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
// An error while the item is looked for takes the strict rule too (namedItem), never today's guard; it is reported
// (face-names-kernel.js reportLookupError), so a fault in a lookup does not pass for an item still where it was stored.
//
// What a found item gives is read from the body's edge table (kernel.js edgeTableOf: the edges' ends, midpoints, kinds and circles)
// and the face facts kept with the shape's name index (face-names-kernel.js faceFacts), computed as today's resolver computes them
// (move-kernel.js resolveRefGeometry). Of the edge table only the parts the stored names need are worked out (topology-names.js
// edgeByName: the edges between the faces of an edge name's two face sets, and only where that does not settle it every edge of
// those faces; a Move reference's stored edge alone for the strict rule), once per body shape: the body is walked by hash and
// identity (each edge's index and faces), and the exact records of its other edges, which on a body of a thousand faces cost more
// than the Move itself and on a shape a later step replaces would serve nothing else, are not made (docs/TOPOLOGY_NAMING.md, *Cost*).
import { namesOf } from './topology-names-kernel.js';
import { edgeByName, edgeNamesWithPrior } from './topology-names.js';
import { faceFacts, faceNamesInView, findNamedFace, reportLookupError } from './face-names-kernel.js';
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

// Parts of a body's edges with their names in the three views (topology-names.js edgeByName asks for them), kept per body shape and
// name record (a shape never changes under a body record) and per part, so a part's names are worked out once per shape rather than
// once per reference, and a stored name is matched through an index of the names (the edges sharing a face name with it:
// resolveEdge's `resolver`), not by a walk over every edge. A part is read from that part of the body's edge table (`edgeTable(body,
// only)`, kernel.js edgeTableOf: the whole table where the body's display record holds it, edge-table-kernel.js tablePart
// otherwise); `rows`: edge indices whose rows are read as well (a Move reference's stored edge).
const shapeEdgeNames = new WeakMap();
// (The same parts asked in another order are one part: a vertex's two edges are looked for in the part of both names.)
const keyOf = (only, rows) => {
  const list = (set) => [...set].sort((a, b) => a - b).join(',');
  const part = only.pairs ? `p${only.pairs.map(([first, second]) => `${list(first)}/${list(second)}`).sort().join(';')}` : `f${list(only.faces)}`;
  return `${part}|${list(new Set(rows))}`;
};
function partOf(body, edgeTable, sets, only, rows = []) {
  let held = shapeEdgeNames.get(body.shape);
  if (!held || held.sets !== sets) {
    held = { sets, whole: null, parts: new Map() };
    shapeEdgeNames.set(body.shape, held);
  }
  if (held.whole) return held.whole;
  const key = keyOf(only, rows);
  if (held.parts.has(key)) return held.parts.get(key);
  const table = edgeTable(body, { ...only, edges: new Set(rows) });
  const items = table.roundable.map((item) => ({ m: item.m, faces: item.faceIndices, edge: item.edge }));
  const { names, prior, main } = edgeNamesWithPrior(items, sets);
  const entry = { table, items, names, prior, main, resolver: { lookups: new Map() } };
  if (table.partial) held.parts.set(key, entry); else held.whole = entry;
  return entry;
}
// The edge a stored edge name means on `body` (edgeByName; `also`: the reference's other stored names; `exactly(row)`: whether an
// edge's row is exactly where the reference stored it, which alone decides among the edges of a name stored with an order that no
// longer tells them apart): -> { index (in the body's edge list), edge (its row), count }, null (not found), or { named: false } where
// the body's faces have no name in the view the stored name is read against.
function namedEdge(body, edgeTable, name, also = [], exactly = null) {
  const sets = namesOf(body);
  if (!sets) return { named: false };
  const rowExactly = exactly && ((part, at) => { const row = part.table.edges[part.items[at].edge]; return Boolean(row) && exactly(row); });
  const found = edgeByName(name, sets, (only) => partOf(body, edgeTable, sets, only), also, rowExactly);
  if (!found || found.named === false) return found;
  const { table } = found.part;
  const index = found.part.items[found.at].edge;
  return { index, edge: table.edges[index], count: table.edgeCount };
}
// An edge's ends as OpenCascade orients it (today's resolver reads `start` / `end`), from its table entry.
const endsOf = ({ a, b, sa }) => ({ start: sa ? a : b, end: sa ? b : a });
// The vertex a stored edge name and the name of another edge that ends there mean: the one end of the first edge that the other
// shares. -> { index, end, point, edge (the first edge's row), count }, null (either edge not found), { named: false }, or { refused }
// where both are found but no longer meet at exactly one end.
// `at`: the stored point (an edge of either name ending there is exactly as stored).
function namedVertex(body, edgeTable, name, meets, storedEnd, at) {
  const endsAt = (row) => close(row.a, at) || close(row.b, at);
  const first = namedEdge(body, edgeTable, name, [meets], endsAt);
  if (!first || first.named === false) return first;
  const other = namedEdge(body, edgeTable, meets, [name], endsAt);
  if (!other || other.named === false) return null;
  if (other.index === first.index) return { refused: true };
  const ends = endsOf(first.edge);
  const touches = (point) => close(point, other.edge.a) || close(point, other.edge.b);
  const closed = close(ends.start, ends.end);
  const shared = Object.entries(ends).filter(([, point]) => touches(point)).map(([end]) => end);
  if (closed ? !shared.length : shared.length !== 1) return { refused: true };
  const end = closed ? storedEnd : shared[0];
  return { index: first.index, end, point: ends[end], edge: first.edge, count: first.count };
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

// What item `index` of `body` gives a Move reference `stored` (`end`: a vertex's): { at, source?, count }, or null. On an edge or a
// vertex, `row` is the edge's row (its table entry) and `count` the body's edge count.
function itemGeometry(body, stored, index, end, row = null, count = 0) {
  if (FACE_KINDS.has(stored.kind)) { const info = faceFacts(body, index); return info ? { ...faceAt(stored.kind, info, stored), count: info.count } : null; }
  const found = row ? edgeAt(stored.kind, row, end) : null;
  return found ? { ...found, count } : null;
}
// The strict rule of a named Move reference whose name does not find its item on a body that has names: taken only where the item at
// its stored index is still exactly as stored, else the repairable error; never whatever the stored index now gives (the index
// guard's rule for an unchanged count). An item that lost its name (the body has names, the item none) is not found either.
function stillStored(body, ref, edgeTable) {
  const stored = ref.stored;
  const onFace = FACE_KINDS.has(stored.kind);
  try {
    let there;
    if (onFace) there = itemGeometry(body, stored, stored.face, stored.end);
    else {
      // The stored edge's row alone (edge-table-kernel.js tablePart: no other edge's record is made).
      const sets = namesOf(body);
      const table = sets ? partOf(body, edgeTable, sets, { faces: new Set() }, [stored.edge]).table : edgeTable(body, { faces: new Set(), edges: new Set([stored.edge]) });
      there = itemGeometry(body, stored, stored.edge, stored.end, table.edges[stored.edge] ?? null, table.edgeCount);
    }
    if (there?.at && sameAt(stored, there.at)) return { fields: {}, still: true };
  } catch (error) { reportLookupError('stored item', ref, error); /* the stored item cannot be read: taken as gone */ }
  return { refused: gone(WHAT[stored.kind], ref.body) };
}
const FACE_KINDS = new Set(['face-center', 'face-axis', 'face']);

// A Move's or an Align's named reference (face-names.js namedReferences, `form: 'move'`). -> { fields, still } (the reference's index,
// count, `at` and a vertex's end now; `still`: as stored), null (today's guard decides), or { refused: message }.
function namedMoveRef(bodies, ref, edgeTable) {
  const stored = ref.stored;
  const body = bodies.find((item) => item.id === ref.body && item.shape);
  if (!body) return null;
  const onFace = ref.entity === 'face';
  const key = onFace ? 'face' : 'edge';
  const what = WHAT[stored.kind];
  let found;
  if (onFace) {
    if (!faceNamesInView(body, ref.name)) found = { named: false };
    else {
      const center = Array.isArray(stored.at) ? stored.at : stored.at?.origin;
      const face = findNamedFace(bodies, ref.body, ref.name, 'face', { index: stored.face, ...(center ? { center } : {}) });
      found = face && face.body === ref.body ? { index: face.index } : null;
    }
  } else if (ref.entity === 'vertex') found = namedVertex(body, edgeTable, ref.name, ref.meets, stored.end, stored.at);
  else found = namedEdge(body, edgeTable, ref.name, [], (row) => { const there = edgeAt(stored.kind, row, stored.end); return Boolean(there?.at) && sameAt(stored, there.at); });
  if (found?.named === false) return null; // no names to tell by: today's guard, unchanged
  if (found?.refused) return { refused: gone(what, ref.body) };
  if (!found) return stillStored(body, ref, edgeTable); // not found on a body that has names: the item is gone, unless it is still exactly as stored
  const end = found.end ?? stored.end;
  const now = itemGeometry(body, stored, found.index, end, found.edge, found.count);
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
    const found = namedVertex(body, edgeTable, ref.name, ref.meets, 'start', stored.xyz);
    if (found?.named === false) return null;
    if (!found || found.refused) return { refused: gone('vertex', ref.body) };
    return { value: { xyz: [...found.point] }, still: close(found.point, stored.xyz) };
  }
  if (stored.segment || stored.curve) {
    const what = stored.segment ? 'straight edge' : 'circular edge';
    // Exactly as stored: a straight edge with the stored ends (either way round), a circular edge on the stored circle.
    const exactly = stored.segment
      ? (row) => (close(row.a, stored.segment.a) && close(row.b, stored.segment.b)) || (close(row.a, stored.segment.b) && close(row.b, stored.segment.a))
      : (row) => Boolean(row.circle) && close(row.circle.center, stored.curve.center) && Math.abs(row.circle.radius - stored.curve.radius) <= 1e-6 * Math.max(1, stored.curve.radius)
        && Math.abs(Math.abs(dot(unitOf(row.circle.axis), unitOf(stored.curve.normal))) - 1) <= 1e-9;
    const found = namedEdge(body, edgeTable, ref.name, [], exactly);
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
// face-names-kernel.js refreshStep. `edgeTable(body, only)`: the part `only` of the body's edge table (kernel.js edgeTableOf,
// edge-table-kernel.js computeEdgeTable; the whole table where its display record holds it).
// An error while the item is looked for tells nothing about it: the reference then takes the strict rule of a named reference that
// is not found (a Move's: only where the item at its stored index is still exactly as stored; a snapshot: not at all), else the
// repairable error; never today's guard, which takes whatever the stored index gives when the count is unchanged.
export function namedItem(bodies, ref, edgeTable) {
  try {
    return ref.form === 'move' ? namedMoveRef(bodies, ref, edgeTable) : namedSnapshot(bodies, ref, edgeTable);
  } catch (error) {
    reportLookupError('by name', ref, error);
    return strictly(bodies, ref, edgeTable);
  }
}
const SNAPSHOT_WHAT = { segment: 'straight edge', curve: 'circular edge', xyz: 'vertex' };
function strictly(bodies, ref, edgeTable) {
  const body = bodies.find((item) => item.id === ref.body && item.shape);
  if (ref.form === 'move' && body) return stillStored(body, ref, edgeTable);
  const stored = ref.stored ?? {};
  const what = ref.form === 'move' ? WHAT[stored.kind] : stored.surface ? 'face' : SNAPSHOT_WHAT[Object.keys(stored)[0]] ?? 'item';
  return { refused: gone(what ?? 'item', ref.body) };
}
