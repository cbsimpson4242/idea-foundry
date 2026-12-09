// Exact OCCT edges for the sketch curves that are not lines or circular arcs: ellipse arcs (gp_Elips
// trimmed between two angles) and spline pieces (one exact cubic Bezier edge per piece, the same
// control points the sketcher evaluates; see sketch-curves.js). Used by kernel.js for profile wires
// and for Inspect's sketch curves.
import { makeBezierCurve, makeEllipseArc } from 'replicad';
import { frameOf, planePoint } from './frames.js';
import { ellipseFrame, splineModel, splinePieces } from './sketch-curves.js';

const world = (plane, [u, v]) => planePoint(plane, u, v, 0);
const direction = (plane, d) => { const o = world(plane, [0, 0]); return world(plane, d).map((value, axis) => value - o[axis]); };

// An edge from angle a0 to a1 of the ellipse { c, m, r } (either way round), `normal` the plane normal.
export function ellipseArcEdge(segment, plane, normal) {
  const f = ellipseFrame(segment);
  const forward = segment.a1 > segment.a0;
  const n = forward ? normal : normal.map((value) => -value);
  // In the frame turned about n, the second axis is f.y (forward) or -f.y, and angles change sign.
  const y = forward ? f.y : [-f.y[0], -f.y[1]];
  let start = forward ? segment.a0 : -segment.a0, end = forward ? segment.a1 : -segment.a1;
  if (f.a >= f.b) return makeEllipseArc(f.a, f.b, start, end, world(plane, f.c), n, direction(plane, f.x));
  start -= Math.PI / 2; end -= Math.PI / 2;
  return makeEllipseArc(f.b, f.a, start, end, world(plane, f.c), n, direction(plane, y));
}

// The exact Bezier edges of a spline piece segment ({ beziers }), in order.
export const splineEdges = (segment, plane) => segment.beziers.map((b) => makeBezierCurve(b.map((p) => world(plane, p))));

// Edges of a whole sketch curve (Inspect): an ellipse arc or a spline.
export function sketchCurveEdges(curve, plane, normal) {
  if (curve.kind === 'spline') {
    const model = splineModel(curve);
    return splineEdges({ beziers: splinePieces(model, 0, model.T) }, plane);
  }
  if (curve.kind === 'ellipseArc') {
    const f = ellipseFrame(curve);
    const angle = (p) => Math.atan2(((p[0] - f.c[0]) * f.y[0] + (p[1] - f.c[1]) * f.y[1]) / f.b, ((p[0] - f.c[0]) * f.x[0] + (p[1] - f.c[1]) * f.x[1]) / f.a);
    const a0 = angle(curve.s);
    let a1 = angle(curve.e);
    if (curve.ccw) { while (a1 <= a0) a1 += Math.PI * 2; } else { while (a1 >= a0) a1 -= Math.PI * 2; }
    return [ellipseArcEdge({ c: curve.c, m: curve.m, r: curve.r, a0, a1 }, plane, normal)];
  }
  return null;
}

// ---- Project: find each source again in the bodies before the sketch and re-project it -------------
// Identity of a picked edge / face / vertex. The first time a projection is resolved its source is
// found by position; its signature (curve or surface type and the normals of the plane faces at it)
// is then kept, so when an earlier feature moves or resizes the body the same edge is found again by
// signature (the nearest one when several share it). Nothing found, or a tie, is an error.
const MATCH = 1e-4;
const r6 = (v) => Math.round(v * 1e6) / 1e6 + 0;
const key3 = (v) => v.map(r6).join(',');
const near3 = (a, b, t = MATCH) => a.every((value, axis) => Math.abs(value - b[axis]) <= t);
const dist3 = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const cross3 = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot3 = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const unit3 = (a) => { const l = Math.hypot(...a) || 1; return a.map((v) => v / l); };

function planeNormal(face) {
  if (face.geomType !== 'PLANE') return null;
  const n = face.normalAt(face.center);
  const value = unit3(n.toTuple());
  return value;
}
function edgeTable(shape) {
  const buckets = new Map();
  const list = [];
  for (const face of shape.faces) {
    const normal = planeNormal(face);
    for (const edge of face.edges) {
      const bucket = buckets.get(edge.hashCode) ?? [];
      let entry = bucket.find((item) => item.edge.isSame(edge));
      if (!entry) {
        entry = { edge, normals: [], type: edge.geomType, a: edge.startPoint.toTuple(), b: edge.endPoint.toTuple(), m: edge.pointAt(0.5).toTuple() };
        bucket.push(entry); buckets.set(edge.hashCode, bucket); list.push(entry);
      }
      entry.normals.push(normal ? key3(normal) : face.geomType);
    }
  }
  for (const entry of list) entry.normals.sort();
  return list;
}
const sameEnds = (e, src) => near3(e.m, src.m) && ((near3(e.a, src.a) && near3(e.b, src.b)) || (near3(e.a, src.b) && near3(e.b, src.a)));
function choose(candidates, at, what) {
  if (!candidates.length) return { error: `The projected ${what} is no longer in the model before this sketch: break the link or delete it, then project again.` };
  if (candidates.length === 1) return { found: candidates[0] };
  const ranked = candidates.map((c) => ({ c, d: dist3(c.at, at) })).sort((x, y) => x.d - y.d);
  if (ranked[0].d < 0.5 * ranked[1].d || ranked[0].d < MATCH) return { found: ranked[0].c };
  return { error: `The projected ${what} cannot be told apart from another one after the model changed: break the link and project it again.` };
}

// Exact 3D description of an edge (see projectCurve in sketch-project.js).
export function describeEdge(edge) {
  const type = edge.geomType;
  const a = edge.startPoint.toTuple(), b = edge.endPoint.toTuple();
  if (type === 'LINE') return { type: 'line', a, b };
  const closed = dist3(a, b) <= 1e-7 * Math.max(1, Math.hypot(...a));
  if (type === 'CIRCLE') {
    const [p, q, r] = [0, 1 / 3, 2 / 3].map((t) => edge.pointAt(t).toTuple());
    const ab = q.map((v, i) => v - p[i]), ac = r.map((v, i) => v - p[i]);
    const n = cross3(ab, ac), nn = dot3(n, n);
    const toCentre = cross3(n, ab).map((v, i) => (v * dot3(ac, ac) + cross3(ac, n)[i] * dot3(ab, ab)) / (2 * nn));
    const centre = p.map((v, i) => v + toCentre[i]);
    const U = a.map((v, i) => v - centre[i]);
    let V = cross3(unit3(n), U);
    const pm = edge.pointAt(0.5).toTuple().map((v, i) => v - centre[i]);
    if (dot3(pm, V) < 0 && !closed) V = V.map((v) => -v);
    if (closed && dot3(q.map((v, i) => v - centre[i]), V) < 0) V = V.map((v) => -v);
    const e = b.map((v, i) => v - centre[i]);
    let sweep = closed ? Math.PI * 2 : Math.atan2(dot3(e, V), dot3(e, U));
    if (!closed && sweep <= 1e-12) sweep += Math.PI * 2;
    return { type: 'conic', centre, U, V, sweep };
  }
  if (type === 'ELLIPSE' && closed) {
    const [p0, p1, p2] = [0, 0.25, 0.5].map((t) => edge.pointAt(t).toTuple());
    const centre = p0.map((v, i) => (v + p2[i]) / 2);
    return { type: 'conic', centre, U: p0.map((v, i) => v - centre[i]), V: p1.map((v, i) => v - centre[i]), sweep: Math.PI * 2 };
  }
  return { type: 'samples', points: Array.from({ length: 25 }, (_, i) => edge.pointAt(i / 24).toTuple()), closed };
}

// A construction axis (a line along its drawn extent, or 100 mm about the point nearest the plane origin) or point, as resolved by
// the document before the kernel runs: it is found by id among the features before the sketch, so it follows its own references.
function resolveConstructionSource(source, history, plane) {
  const owner = history.find((feature) => feature.id === source.construction);
  if (!owner || !['axis', 'point'].includes(owner.type)) return { error: 'The construction axis or point this projection came from is no longer in the model before this sketch: break the link or delete it.' };
  if (owner.type === 'point') return { descs: [{ type: 'point', p: owner.xyz }], signature: { type: 'POINT' } };
  const { point, dir } = owner.line;
  let a, b;
  if (owner.extent) ({ a, b } = owner.extent);
  else {
    const { origin } = frameOf(plane);
    const s = dot3(origin.map((v, i) => v - point[i]), dir);
    const centre = point.map((v, i) => v + dir[i] * s);
    a = centre.map((v, i) => v - dir[i] * 50); b = centre.map((v, i) => v + dir[i] * 50);
  }
  return { descs: [{ type: 'line', a, b }], signature: { type: 'AXIS' } };
}

function resolveSource(projection, bodies, history = [], plane = null) {
  const { source } = projection;
  if (source.kind === 'construction') return resolveConstructionSource(source, history, plane);
  const body = bodies.find((item) => item.id === source.body && item.shape);
  const what = source.kind;
  if (!body) return { error: `The body ${source.body} that a projected ${what} came from is no longer in the model before this sketch: break the link or delete it.` };
  const sig = projection.signature;
  if (source.kind === 'edge') {
    const table = edgeTable(body.shape).map((e) => ({ ...e, at: e.m }));
    const exact = table.find((e) => sameEnds(e, source));
    const pick = exact ? { found: exact } : sig ? choose(table.filter((e) => e.type === sig.type && JSON.stringify(e.normals) === JSON.stringify(sig.normals)), source.m, 'edge') : { error: `The projected edge is no longer in the model before this sketch: break the link or delete it, then project again.` };
    if (pick.error) return pick;
    const e = pick.found;
    return { descs: [describeEdge(e.edge)], signature: { type: e.type, normals: e.normals } };
  }
  if (source.kind === 'face') {
    const faces = body.shape.faces.map((face, index) => ({ face, index, type: face.geomType, at: face.center.toTuple(), normal: planeNormal(face) }));
    const exact = faces.find((f) => f.index === source.index && near3(f.at, source.center, 1e-3));
    const pick = exact ? { found: exact } : sig ? choose(faces.filter((f) => f.type === sig.type && (!sig.normal || (f.normal && key3(f.normal) === sig.normal))), source.center, 'face') : { error: 'The projected face is no longer in the model before this sketch: break the link or delete it, then project again.' };
    if (pick.error) return pick;
    const f = pick.found;
    return { descs: f.face.edges.map(describeEdge), signature: { type: f.type, normal: f.normal ? key3(f.normal) : null } };
  }
  // A vertex: an end of the body's edges, identified by the plane faces around it.
  const ends = new Map();
  for (const e of edgeTable(body.shape)) for (const p of [e.a, e.b]) {
    const k = key3(p.map((v) => Math.round(v * 1e4) / 1e4));
    const item = ends.get(k) ?? { at: p, normals: new Set() };
    e.normals.forEach((n) => item.normals.add(n));
    ends.set(k, item);
  }
  const list = [...ends.values()].map((v) => ({ ...v, normals: [...v.normals].sort() }));
  const exact = list.find((v) => near3(v.at, source.point));
  const pick = exact ? { found: exact } : sig ? choose(list.filter((v) => JSON.stringify(v.normals) === JSON.stringify(sig.normals)), source.point, 'vertex') : { error: 'The projected vertex is no longer in the model before this sketch: break the link or delete it, then project again.' };
  if (pick.error) return pick;
  return { descs: [{ type: 'point', p: pick.found.at }], signature: { type: 'VERTEX', normals: pick.found.normals } };
}

// The sketch with every projection re-found and re-projected and its constraints re-solved, or { error }.
export function resolveSketchProjections(sketch, bodies, { solve, project, apply, history = [] }) {
  const next = structuredClone(sketch);
  for (const projection of next.projections ?? []) {
    const result = resolveSource(projection, bodies, history, sketch.plane);
    if (result.error) return { error: result.error };
    projection.signature = result.signature;
    const curves = result.descs.flatMap((desc) => project(desc, sketch.plane));
    if (!curves.length) return { error: 'The projected geometry has no extent on this sketch plane.' };
    const problem = apply(next, projection.id, curves);
    if (problem) return { error: problem };
  }
  const solved = solve(next);
  if (!solved.ok) return { error: `After its projected geometry moved, the sketch cannot keep its constraints: ${solved.error}` };
  return { sketch: solved.sketch };
}
