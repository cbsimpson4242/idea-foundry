// Project: body edges, faces and vertices brought onto a sketch plane as linked reference geometry.
//
// A sketch keeps `projections: [{ id, source, signature? }]`; each projected entity carries
// `projected: <projection id>` and its points are held fixed by the solver. `source` names what was
// picked: { kind: 'edge', body, a, m, b } | { kind: 'face', body, index, center, normal } |
// { kind: 'vertex', body, point } (world coordinates when it was picked). Whenever the model is
// rebuilt the kernel finds the source again in the bodies before the sketch (sketch-kernel.js) and
// re-projects it with projectCurves(); the sketch then re-solves, so geometry constrained to the
// projection follows it. A source that cannot be found is an error on the sketch, never stale data.
//
// Straight edges project to lines (or a point, seen end-on). Circles, circular arcs and full
// ellipses are conics P(t) = C + U cos t + V sin t; their projection is again one: a circle or arc
// when it stays round, an ellipse or ellipse arc otherwise, or a line seen edge-on, all exact (the
// principal axes come from the 2x2 singular value decomposition of the projected U, V). Any other
// curve is projected through 25 samples as a fit-point spline (approximate, within the sampling).
// Pure maths and sketch data.
import { allocate, entityOf, entityPointIds } from './sketch-model.js';
import { frameOf } from './frames.js';

const dot3 = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const sub3 = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const hyp = Math.hypot;
const TOL = 1e-7;

export const toPlane = (plane, p) => { const { right, up, origin } = frameOf(plane); const q = sub3(p, origin); return [dot3(q, right), dot3(q, up)]; };
const dirToPlane = (plane, d) => { const { right, up } = frameOf(plane); return [dot3(d, right), dot3(d, up)]; };

// 2D principal axes of the conic C + U cos t + V sin t: { s1, s2, x (major direction), det }.
function principal(U, V) {
  const a = U[0], b = V[0], c = U[1], d = V[1];
  // M = [[a, b], [c, d]]; singular values of M.
  const e = (a + d) / 2, f = (a - d) / 2, g = (c + b) / 2, h = (c - b) / 2;
  const q = hyp(e, h), r = hyp(f, g);
  const s1 = q + r, s2 = Math.abs(q - r);
  const a1 = Math.atan2(g, f), a2 = Math.atan2(h, e);
  const theta = (a2 + a1) / 2; // rotation of the left singular vectors
  return { s1, s2, x: [Math.cos(theta), Math.sin(theta)], det: a * d - b * c };
}

// Plain 2D sketch curves for one projected 3D curve description:
//   { type: 'line', a, b } | { type: 'conic', centre, U, V, sweep } (t from 0 to sweep; 2 pi = closed)
//   | { type: 'samples', points } | { type: 'point', p }
export function projectCurve(desc, plane) {
  if (desc.type === 'point') return [{ kind: 'point', p: toPlane(plane, desc.p) }];
  if (desc.type === 'line') {
    const a = toPlane(plane, desc.a), b = toPlane(plane, desc.b);
    return hyp(a[0] - b[0], a[1] - b[1]) <= TOL * Math.max(1, hyp(...a)) ? [{ kind: 'point', p: a }] : [{ kind: 'line', a, b }];
  }
  if (desc.type === 'samples') {
    const points = desc.points.map((p) => toPlane(plane, p)).filter((p, i, all) => i === 0 || hyp(p[0] - all[i - 1][0], p[1] - all[i - 1][1]) > 1e-6);
    if (points.length < 2) return points.length ? [{ kind: 'point', p: points[0] }] : [];
    const closed = desc.closed && points.length > 3 && hyp(points[0][0] - points.at(-1)[0], points[0][1] - points.at(-1)[1]) < 1e-6;
    return [{ kind: 'spline', points: closed ? points.slice(0, -1) : points, closed }];
  }
  const C = toPlane(plane, desc.centre), U = dirToPlane(plane, desc.U), V = dirToPlane(plane, desc.V);
  const at = (t) => [C[0] + U[0] * Math.cos(t) + V[0] * Math.sin(t), C[1] + U[1] * Math.cos(t) + V[1] * Math.sin(t)];
  const closed = Math.abs(desc.sweep - Math.PI * 2) < 1e-9;
  const { s1, s2, x, det } = principal(U, V);
  const size = Math.max(hyp(...desc.U), hyp(...desc.V));
  if (s2 <= 1e-9 * Math.max(1, size)) {
    // Seen edge-on: the extreme points along the major direction within the swept range.
    let lo = Infinity, hi = -Infinity, pl = null, ph = null;
    for (let i = 0; i <= 720; i++) { const p = at(desc.sweep * i / 720); const k = p[0] * x[0] + p[1] * x[1]; if (k < lo) { lo = k; pl = p; } if (k > hi) { hi = k; ph = p; } }
    return [{ kind: 'line', a: pl, b: ph }];
  }
  const ccw = det > 0;
  if (Math.abs(s1 - s2) <= 1e-9 * Math.max(1, s1)) {
    if (closed) return [{ kind: 'circle', c: C, r: s1 }];
    return [{ kind: 'arc', c: C, s: at(0), e: at(desc.sweep), ccw }];
  }
  const m = [C[0] + x[0] * s1, C[1] + x[1] * s1];
  if (closed) return [{ kind: 'ellipse', c: C, m, r: s2 }];
  return [{ kind: 'ellipseArc', c: C, m, r: s2, s: at(0), e: at(desc.sweep), ccw }];
}

const close = (p, q) => hyp(p[0] - q[0], p[1] - q[1]) <= 1e-7 * Math.max(1, hyp(...p));
const shape = (curve) => curve.kind;

// Writes the projected curves of one projection into the sketch (in place). New entities get new
// ids; when the projection already has entities of the same kinds in the same order, they keep their
// ids and only move. Returns null, or an error when the projection changed shape under constraints.
export function applyProjection(sketch, projectionId, curves) {
  const existing = sketch.entities.filter((e) => e.projected === projectionId);
  const sameShape = existing.length === curves.length && existing.every((e, i) => e.kind === shape(curves[i]));
  if (existing.length && sameShape) {
    const move = (id, p) => { const q = sketch.points.find((item) => item.id === id); q.u = p[0]; q.v = p[1]; };
    existing.forEach((e, i) => {
      const c = curves[i];
      if (e.kind === 'point') move(e.p, c.p);
      else if (e.kind === 'line') { move(e.a, c.a); move(e.b, c.b); }
      else if (e.kind === 'circle') { move(e.c, c.c); e.r = c.r; }
      else if (e.kind === 'arc') { move(e.c, c.c); move(e.s, c.s); move(e.e, c.e); e.ccw = c.ccw; }
      else if (e.kind === 'ellipse') { move(e.c, c.c); move(e.m, c.m); e.r = c.r; }
      else if (e.kind === 'ellipseArc') { move(e.c, c.c); move(e.m, c.m); move(e.s, c.s); move(e.e, c.e); e.r = c.r; e.ccw = c.ccw; }
      else if (e.kind === 'spline') {
        if (e.points.length !== c.points.length) return;
        e.points.forEach((id, k) => move(id, c.points[k]));
      }
    });
    // Splines whose sample count changed, and nothing else, can simply be rebuilt below.
    if (existing.every((e, i) => e.kind !== 'spline' || e.points.length === curves[i].points.length)) return null;
  }
  if (existing.length) {
    const ids = new Set(existing.flatMap((e) => [e.id, ...entityPointIds(e)]));
    const used = sketch.constraints.some((c) => [c.line, c.entity, ...(c.lines ?? []), ...(c.entities ?? []), ...(c.points ?? []), ...(c.pairs ?? []).flat()].some((id) => ids.has(id)));
    if (used) return 'The projected geometry changed shape (its source has a different number or kind of edges now), and constraints use it: delete those constraints or break the link, then project again.';
    const gone = new Set(existing.map((e) => e.id));
    sketch.entities = sketch.entities.filter((e) => !gone.has(e.id));
    const left = new Set(sketch.entities.flatMap(entityPointIds));
    sketch.points = sketch.points.filter((p) => left.has(p.id));
  }
  // New entities; consecutive curves of one projection share their coincident end points.
  const made = [];
  const pointFor = (p) => {
    const found = made.find((q) => close([q.u, q.v], p));
    if (found) return found.id;
    const id = allocate(sketch, 'p');
    const point = { id, u: p[0], v: p[1] };
    sketch.points.push(point); made.push(point);
    return id;
  };
  for (const c of curves) {
    const id = allocate(sketch, 'e');
    const base = { id, construction: false, projected: projectionId };
    if (c.kind === 'point') sketch.entities.push({ ...base, kind: 'point', p: pointFor(c.p) });
    else if (c.kind === 'line') sketch.entities.push({ ...base, kind: 'line', a: pointFor(c.a), b: pointFor(c.b) });
    else if (c.kind === 'circle') sketch.entities.push({ ...base, kind: 'circle', c: pointFor(c.c), r: c.r });
    else if (c.kind === 'arc') sketch.entities.push({ ...base, kind: 'arc', c: pointFor(c.c), s: pointFor(c.s), e: pointFor(c.e), ccw: c.ccw });
    else if (c.kind === 'ellipse') sketch.entities.push({ ...base, kind: 'ellipse', c: pointFor(c.c), m: pointFor(c.m), r: c.r });
    else if (c.kind === 'ellipseArc') sketch.entities.push({ ...base, kind: 'ellipseArc', c: pointFor(c.c), m: pointFor(c.m), s: pointFor(c.s), e: pointFor(c.e), r: c.r, ccw: c.ccw });
    else if (c.kind === 'spline') sketch.entities.push({ ...base, kind: 'spline', points: c.points.map(pointFor), ...(c.closed ? { closed: true } : {}) });
  }
  return null;
}

// Break Link: the projected entities become ordinary sketch geometry and the projection is removed.
export function breakProjection(sketch, projectionId) {
  const s = structuredClone(sketch);
  if (!(s.projections ?? []).some((p) => p.id === projectionId)) return { ok: false, error: 'That projection no longer exists.' };
  for (const e of s.entities) if (e.projected === projectionId) delete e.projected;
  s.projections = s.projections.filter((p) => p.id !== projectionId);
  if (!s.projections.length) delete s.projections;
  return { ok: true, sketch: s };
}

// The projection an entity belongs to, if any.
export const projectionOf = (sketch, entityId) => { const e = entityOf(sketch, entityId); return e?.projected ? sketch.projections?.find((p) => p.id === e.projected) ?? null : null; };
