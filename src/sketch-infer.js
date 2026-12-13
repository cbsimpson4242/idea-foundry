// Inferred constraints while drawing, as Fusion does: the constraint a click obviously means is added with the entity it
// places, so the drawing keeps its intent without a pass with the constraint tools afterwards.
//
//   inferDirection(a, p, { previous, tolerance })  a straight segment from `a` towards `p` that is within `tolerance` degrees
//                                                    of horizontal, vertical or (given the previous segment's direction)
//                                                    perpendicular to the segment before it: { type, p } with `p` moved
//                                                    exactly onto that direction, or null. Horizontal and vertical win over
//                                                    perpendicular; perpendicular is only offered when the previous segment
//                                                    is not itself horizontal or vertical (then it is one of those).
//   directionSpec(type, line, previousLine)        the constraint for an inferred direction of the line `line`
//   snapSpecs(snap, pointId)                       the constraints a point placed on an object snap gets: a midpoint snap a
//                                                    Midpoint constraint, an 'On curve' or quadrant snap a point-on-curve
//                                                    Coincident, an intersection one Coincident per crossing curve. A snap on
//                                                    an existing point or centre needs none: the new point is that point.
//
// Tangent (Fusion infers it too). The new geometry is snapped so that it is exactly tangent; the solver has nothing to move.
//   tangentSources(sketch, p, { snap, round })     what a curve starting or ending at `p` can be tangent to: each line or arc
//                                                    ending at `p`, and the curve an 'On curve' or quadrant snap at `p` names,
//                                                    each with its unit tangent there ([{ curve, kind, dir, geometry, out? }]).
//                                                    `out` (an end only): the direction leaving that end away from the curve.
// A cusp is not inferred: a new curve that leaves the end of a line or arc back along it (a line doubling back over the arc it
// starts on) touches it with the tangent direction reversed, which is a sharp point, not a smooth join; only a curve that carries
// on the way the other one left the end (its direction into the new curve within 90 degrees of `out`) is made Tangent there. On
// a curve's middle (an On curve snap) either way along it is smooth. A Tangent constraint added with the Tangent tool is not
// inference and is kept at a cusp too (the solver writes tangency at the shared point whichever way the curves run).
//   inferDirection(.., { tangents })               a line leaving `a` within `tolerance` of one of those directions (a line
//                                                    started on the end of an arc, or on a circle or arc) snaps onto it:
//                                                    { type: 'tangent', curve, p }.
//   inferLineTouch(a, q, target)                   a line from `a` ending On curve at `q` on a circle or arc, within
//                                                    `tolerance` of tangent there: its end moved to the exact touch point.
//   inferRoundTouch(c, q, target)                  a circle or arc about `c` (a 2-Point Circle: its first point) whose rim
//                                                    point lands On curve at `q` on a line, circle or arc, within `tolerance`
//                                                    of tangent there: the rim point moved to the exact touch point.
//   inferArcThrough(s, m, p, sources)              a 3-Point Arc from `s` through `m`, within `tolerance` of tangent at `s` to
//                                                    one of `sources`: its end `p` moved onto the circle through `m` that is
//                                                    tangent there.
//   exactTangents(dir, sources, { into })          the sources a curve with tangent `dir` at their point already touches
//                                                    exactly (a click that cannot move, such as one snapped to a point). With
//                                                    `into`, `dir` points from that point into the new curve and a source end it
//                                                    would double back over (a cusp) is left out.
//   exactInference(p, matches)                     one inference from a list of those (the first decides, the rest `also`).
//   inferredSpecs(infer, entity)                   every constraint an inference means for the new `entity`.
// An inference is { type, p, curve?, previousLine?, also? }: `type` the one that won (it decided `p`), `also` others that hold
// exactly at `p` as well ([{ type, curve? }]). Competing inferences: Horizontal / Vertical beat Perpendicular (as before);
// otherwise the one the pointer is closest to (in degrees) wins, a tie going to the one listed first (Horizontal, Vertical,
// Perpendicular, then Tangent); a loser is kept only when it holds exactly where the winner put the point.
//
// Every spec is only a proposal: sketch-draft.js adds each one through the solver and silently drops any that would
// over-constrain the sketch or conflict with a typed dimension. Pure maths, no DOM.

import { angleInArc, arcSpan, circumcircle, distance } from './sketch-geometry.js';
import { coordinates, curveOf, entityOf } from './sketch-model.js';

export const INFER_DEGREES = 3;
// Within this (degrees) an inference that lost still holds exactly, and a click that cannot move keeps a tangency.
export const EXACT_DEGREES = 1e-7;
const RADIANS = Math.PI / 180;

const unit = (v) => { const l = Math.hypot(v[0], v[1]); return l > 0 ? [v[0] / l, v[1] / l] : null; };
// The angle (0 to 90 degrees) between two directions, whichever way either one points.
const lineAngle = (d, e) => Math.acos(Math.min(1, Math.abs(d[0] * e[0] + d[1] * e[1]))) / RADIANS;
// Does a new curve leaving the point in the direction `into` join `source` there smoothly? Always on a curve's middle; at an end
// only when it carries on the way the source left that end (not a cusp, where it would double back over it).
export const smooth = (into, source) => !source?.out || !into || into[0] * source.out[0] + into[1] * source.out[1] > 0;

// Directions a segment from a point can be inferred onto: [{ type, dir, curve?, angle }] (angle in degrees from `d`).
// `d` points away from the start, into the new segment: a tangent source whose end it would double back over is no candidate.
function candidates(d, previous, tangents) {
  const out = [{ type: 'horizontal', dir: [1, 0] }, { type: 'vertical', dir: [0, 1] }];
  const before = previous ? unit(previous) : null;
  if (before && lineAngle(before, [1, 0]) > 1e-6 && lineAngle(before, [0, 1]) > 1e-6) out.push({ type: 'perpendicular', dir: [-before[1], before[0]] });
  for (const t of tangents ?? []) { const dir = unit(t.dir ?? []); if (dir && smooth(d, t)) out.push({ type: 'tangent', dir, curve: t.curve }); }
  return out.map((c) => ({ ...c, angle: lineAngle(d, c.dir) }));
}
const same = (x, y) => x.type === y.type && x.curve === y.curve;
const brief = ({ type, curve }) => (curve ? { type, curve } : { type });

export function inferDirection(a, p, { previous = null, tangents = [], tolerance = INFER_DEGREES } = {}) {
  if (!Array.isArray(a) || !Array.isArray(p) || ![...a, ...p].every(Number.isFinite)) return null;
  const d = unit([p[0] - a[0], p[1] - a[1]]);
  if (!d || Math.hypot(p[0] - a[0], p[1] - a[1]) < 1e-9) return null;
  let pool = candidates(d, previous, tangents).filter((c) => c.angle <= tolerance);
  if (pool.some((c) => c.type === 'horizontal' || c.type === 'vertical')) pool = pool.filter((c) => c.type !== 'perpendicular');
  if (!pool.length) return null;
  const best = pool.reduce((x, y) => (y.angle < x.angle ? y : x));
  let q;
  if (best.type === 'horizontal') q = [p[0], a[1]];
  else if (best.type === 'vertical') q = [a[0], p[1]];
  else { const t = (p[0] - a[0]) * best.dir[0] + (p[1] - a[1]) * best.dir[1]; q = [a[0] + best.dir[0] * t, a[1] + best.dir[1] * t]; }
  const dq = unit([q[0] - a[0], q[1] - a[1]]);
  const also = dq ? candidates(dq, previous, tangents).filter((c) => !same(c, best) && c.angle <= EXACT_DEGREES).map(brief) : [];
  return { ...brief(best), p: q, ...(also.length ? { also } : {}) };
}

export function directionSpec(type, line, previousLine = null) {
  if (type === 'horizontal' || type === 'vertical') return { type, line };
  if (type === 'perpendicular' && previousLine) return { type, lines: [previousLine, line] };
  return null;
}

export function snapSpecs(snap, pointId) {
  if (!snap || !pointId) return [];
  if (snap.kind === 'midpoint' && snap.entity) return [snap.entityKind === 'line' ? { type: 'midpoint', points: [pointId], line: snap.entity } : { type: 'midpoint', points: [pointId], entity: snap.entity }];
  if ((snap.kind === 'curve' || snap.kind === 'quadrant') && snap.entity) return [{ type: 'coincident', points: [pointId], entity: snap.entity }];
  if (snap.kind === 'intersection' && snap.entities?.length) return snap.entities.map((entity) => ({ type: 'coincident', points: [pointId], entity }));
  return [];
}

const ROUND = ['circle', 'arc'];
const finite = (p) => Array.isArray(p) && p.length >= 2 && Number.isFinite(p[0]) && Number.isFinite(p[1]);
const perp = (v) => [-v[1], v[0]];
const radiusOf = (g) => (g.kind === 'circle' ? g.r : distance(g.c, g.s));
// Is the point of a circle or arc at `q` on it (an arc: within its sweep)?
const onSweep = (g, q) => { if (g.kind !== 'arc') return true; const span = arcSpan(g.c, g.s, g.e, g.ccw); return Boolean(span) && angleInArc(span, Math.atan2(q[1] - g.c[1], q[0] - g.c[0])); };
const nearest = (list, q) => list.reduce((x, y) => (distance(y, q) < distance(x, q) ? y : x));

// The unit tangent of a line, circle or arc (plain geometry, sketch-model.js curveOf) at its point `q`, or null.
export function curveTangent(curve, q) {
  if (curve?.kind === 'line') return unit([curve.b[0] - curve.a[0], curve.b[1] - curve.a[1]]);
  if ((curve?.kind === 'circle' || curve?.kind === 'arc') && finite(q)) { const r = unit([q[0] - curve.c[0], q[1] - curve.c[1]]); return r && perp(r); }
  return null;
}

// The direction leaving the end `end` ('a' / 'b' of a line, 's' / 'e' of an arc) away from the curve, given its unit tangent `dir`
// there, or null. An arc runs from s to e, counter-clockwise unless `ccw` is false.
function leaving(geometry, end, dir) {
  if (geometry.kind === 'line') return unit(end === 'b' ? [geometry.b[0] - geometry.a[0], geometry.b[1] - geometry.a[1]] : [geometry.a[0] - geometry.b[0], geometry.a[1] - geometry.b[1]]);
  if (geometry.kind !== 'arc') return null;
  // `dir` is the counter-clockwise direction at the point (curveTangent); the arc travels it when ccw, leaving through e.
  const sense = (geometry.ccw === false ? -1 : 1) * (end === 'e' ? 1 : -1);
  return [dir[0] * sense, dir[1] * sense];
}

export function tangentSources(sketch, p, { snap = null, round = false } = {}) {
  const out = [];
  if (!sketch || !finite(p)) return out;
  const take = (entity, q, end = null) => {
    if (round && !ROUND.includes(entity.kind)) return;
    if (out.some((o) => o.curve === entity.id)) return;
    const geometry = curveOf(sketch, entity), dir = geometry && curveTangent(geometry, q);
    if (!dir) return;
    const away = end && leaving(geometry, end, dir);
    out.push({ curve: entity.id, kind: entity.kind, dir, geometry, ...(away ? { out: away } : {}) });
  };
  for (const entity of sketch.entities ?? []) {
    if (entity.kind !== 'line' && entity.kind !== 'arc') continue;
    for (const end of entity.kind === 'line' ? ['a', 'b'] : ['s', 'e']) {
      const q = coordinates(sketch, entity[end]);
      if (q && distance(q, p) < 1e-6) { take(entity, q, end); break; }
    }
  }
  if (snap && (snap.kind === 'curve' || snap.kind === 'quadrant') && snap.entity) {
    const entity = entityOf(sketch, snap.entity);
    if (entity && (entity.kind === 'line' || ROUND.includes(entity.kind))) take(entity, p);
  }
  return out;
}

export function inferLineTouch(a, q, target, { tolerance = INFER_DEGREES } = {}) {
  const g = target?.geometry;
  if (!g || !ROUND.includes(g.kind) || !finite(a) || !finite(q)) return null;
  const r = radiusOf(g), off = [a[0] - g.c[0], a[1] - g.c[1]], D = Math.hypot(off[0], off[1]);
  // From a point on or inside the curve no line touches it anywhere else.
  if (!(r > 0) || !(D > r * (1 + 1e-9))) return null;
  const d = unit([q[0] - a[0], q[1] - a[1]]), t = curveTangent(g, q);
  if (!d || !t || lineAngle(d, t) > tolerance) return null;
  const beta = Math.acos(r / D), base = Math.atan2(off[1], off[0]);
  const touch = nearest([base + beta, base - beta].map((w) => [g.c[0] + r * Math.cos(w), g.c[1] + r * Math.sin(w)]), q);
  return onSweep(g, touch) ? { type: 'tangent', p: touch, curve: target.curve } : null;
}

export function inferRoundTouch(c, q, target, { tolerance = INFER_DEGREES } = {}) {
  const g = target?.geometry;
  if (!g || !finite(c) || !finite(q)) return null;
  const radial = unit([q[0] - c[0], q[1] - c[1]]);
  if (!radial) return null;
  const size = Math.max(1, Math.hypot(c[0], c[1]));
  if (g.kind === 'line') {
    const dir = curveTangent(g, q);
    if (!dir || lineAngle(radial, perp(dir)) > tolerance) return null;
    const e = [g.b[0] - g.a[0], g.b[1] - g.a[1]], t = ((c[0] - g.a[0]) * e[0] + (c[1] - g.a[1]) * e[1]) / (e[0] * e[0] + e[1] * e[1]);
    if (!(t > 0 && t < 1)) return null;
    const foot = [g.a[0] + e[0] * t, g.a[1] + e[1] * t];
    return distance(foot, c) > 1e-9 * size ? { type: 'tangent', p: foot, curve: target.curve } : null;
  }
  if (!ROUND.includes(g.kind)) return null;
  const r = radiusOf(g), off = [c[0] - g.c[0], c[1] - g.c[1]], D = Math.hypot(off[0], off[1]);
  const theirs = unit([q[0] - g.c[0], q[1] - g.c[1]]);
  // Concentric: every rim point is "parallel", and the circles never touch unless they are the same circle.
  if (!(r > 0) || !(D > 1e-9 * size) || !theirs || lineAngle(radial, theirs) > tolerance) return null;
  const touches = [1, -1].map((k) => [g.c[0] + k * off[0] * r / D, g.c[1] + k * off[1] * r / D]).filter((p) => distance(p, c) > 1e-9 * size);
  if (!touches.length) return null;
  const touch = nearest(touches, q);
  return onSweep(g, touch) ? { type: 'tangent', p: touch, curve: target.curve } : null;
}

export function inferArcThrough(s, m, p, sources, { tolerance = INFER_DEGREES } = {}) {
  if (!finite(s) || !finite(m) || !finite(p) || !sources?.length) return null;
  const circle = circumcircle(s, m, p);
  const at = circle && curveTangent({ kind: 'circle', c: circle.center }, s);
  if (!at) return null;
  // A middle click can be more than half a turn from the start. Use the winding of all three points.
  const into = circle.ccw ? at : [-at[0], -at[1]];
  const matches = sources.filter((src) => smooth(into, src)).map((src) => ({ src, angle: lineAngle(at, src.dir) })).filter((x) => x.angle <= tolerance);
  if (!matches.length) return null;
  const best = matches.reduce((x, y) => (y.angle < x.angle ? y : x)).src;
  // The circle tangent to `best` at `s` through `m`: its centre is on the normal at `s`, as far from `m` as from `s`.
  const n = perp(best.dir), sm = [m[0] - s[0], m[1] - s[1]], h = n[0] * sm[0] + n[1] * sm[1], l2 = sm[0] * sm[0] + sm[1] * sm[1];
  if (!(Math.abs(h) > 1e-9 * Math.sqrt(l2))) return null;
  const k = l2 / (2 * h), centre = [s[0] + n[0] * k, s[1] + n[1] * k], r = Math.abs(k);
  const toward = [p[0] - centre[0], p[1] - centre[1]], L = Math.hypot(toward[0], toward[1]);
  if (!(L > 0)) return null;
  const end = [centre[0] + toward[0] * r / L, centre[1] + toward[1] * r / L];
  if (distance(end, s) < 1e-6 || distance(end, m) < 1e-6) return null;
  const snapped = circumcircle(s, m, end);
  if (!snapped || snapped.ccw !== circle.ccw) return null;
  const tangent = curveTangent({ kind: 'circle', c: centre }, s);
  if (!tangent) return null;
  const also = exactTangents(snapped.ccw ? tangent : [-tangent[0], -tangent[1]], sources.filter((src) => src !== best), { into: true });
  return { type: 'tangent', p: end, curve: best.curve, ...(also.length ? { also } : {}) };
}

export function exactTangents(dir, sources, { into = false } = {}) {
  const d = unit(dir ?? []);
  return d ? (sources ?? []).filter((src) => lineAngle(d, src.dir) <= EXACT_DEGREES && (!into || smooth(d, src))).map((src) => ({ type: 'tangent', curve: src.curve })) : [];
}

// At a Center Point Arc's second click the sweep is still unknown. Recheck its provisional tangencies on completion.
export function centerArcInference(sketch, arc, infer) {
  if (!infer || arc?.kind !== 'arc') return infer;
  const tangent = curveTangent(arc, arc.s);
  if (!tangent) return null;
  const into = arc.ccw === false ? [-tangent[0], -tangent[1]] : tangent;
  const sources = tangentSources(sketch, arc.s);
  const matches = [infer, ...(infer.also ?? [])].filter((item) =>
    item.type !== 'tangent' || smooth(into, sources.find((source) => source.curve === item.curve)));
  return exactInference(arc.s, matches.map(brief));
}

export function inferredSpecs(infer, entity) {
  if (!infer || !entity) return [];
  return [infer, ...(infer.also ?? [])]
    .map((item) => (item.type === 'tangent' ? (item.curve && item.curve !== entity ? { type: 'tangent', entities: [item.curve, entity] } : null) : directionSpec(item.type, entity, infer.previousLine)))
    .filter(Boolean);
}

// An inference for a click from what holds there: the first of `matches` ([{ type, curve?, p? }]) decides, the rest (each once)
// come `also`. Null when there is nothing.
export function exactInference(p, matches) {
  const list = [];
  for (const m of matches ?? []) if (m && !list.some((x) => same(x, m))) list.push(m);
  if (!list.length) return null;
  const [head, ...rest] = list;
  const also = [...(head.also ?? []), ...rest.map(brief)].filter((x, i, all) => all.findIndex((y) => same(x, y)) === i && !same(x, head));
  return { ...brief(head), p, ...(also.length ? { also } : {}) };
}
