import { textOfLine, withTextBaselines } from './sketch-text-model.js';
import { allocate, constraintRefs, coordinates, curveOf, entityOf, entityPointIds, isDimension, mapEntityPoints, pointOf } from './sketch-model.js';
import { patternOwnedIds } from './sketch-patterns.js';
import { settleTangentKinds, solveSketch, validateSketch } from './sketch-solver.js';
import { add, arcMiddle, arcSpan, cross2, distance, dot2, intersections, length2, pointOnCircle, scale, sub } from './sketch-geometry.js';
import { closestParameter, parametric } from './sketch-curves.js';

// Sketch Modify tools: Trim, Extend, Break, Fillet, Chamfer, Offset, Mirror and Move/Copy.
//
// Every operation takes a sketch and returns { ok: true, sketch, notes } or { ok: false, error }; the
// input is never changed and a refused edit leaves nothing half done. Geometry is exact (lines and
// circular arcs). Constraints that referred to changed geometry are dealt with deliberately:
// direction relations (horizontal, vertical, parallel, perpendicular) stay on, and are copied to,
// every remaining piece of a line; an arc split in two keeps one circle through Equal; a circle trimmed
// to an arc keeps its size as a radius; lengths, line equalities, and relations on points that were
// removed or moved are dropped, and `notes` says so. Nothing ever refers to a removed entity or point.
const TAU = Math.PI * 2;
const TINY = 1e-9;
const NEAR = 1e-6;
const mod = (value, base) => ((value % base) + base) % base;
const clone = (value) => structuredClone(value);
const unit = (v) => scale(v, 1 / length2(v));
const left = ([x, y]) => [-y, x];
const fmt = (value) => String(Math.round(value * 1000) / 1000);
const at = ([u, v]) => `(${fmt(u)}, ${fmt(v)})`;
const ok = (sketch, notes = []) => ({ ok: true, sketch, notes });
const no = (error) => ({ ok: false, error });
class Refusal extends Error {}
const refuse = (message) => { throw new Refusal(message); };
const refs = (c) => constraintRefs(c);
const CURVES = ['line', 'arc', 'circle'];
// Trim and Break also cut ellipses (into exact ellipse arcs) and splines (re-fitted through the fit
// points they keep, with the cut ends' tangents: the shape is kept to within a fraction of the span).
const CUTTABLE = [...CURVES, 'ellipse', 'ellipseArc', 'spline'];
const GENERIC = new Set(['ellipse', 'ellipseArc', 'spline']);
const isClosedCurve = (curve) => curve.kind === 'circle' || curve.kind === 'ellipse' || (curve.kind === 'spline' && curve.closed);

function run(sketch, edit) {
  try {
    validateSketch(sketch);
    const s = clone(sketch);
    // An edit can drop an On curve that holds a Tangent of two circles / arcs at its point (Extend and Fillet drop the
    // constraints on a moved or removed end, Trim and Break those on removed geometry); the Tangent then holds its stored
    // kind on its own, so take the kind from the geometry first (a sketch saved before the kind was kept may store a stale
    // one). Only those flags change.
    settleTangentKinds(s);
    const notes = [];
    edit(s, notes);
    pruneSketch(s, notes);
    validateSketch(s);
    return ok(s, [...new Set(notes)]);
  } catch (error) {
    if (error instanceof Refusal) return no(error.message);
    return no(`Refused: ${error.message}`);
  }
}
const guard = (s, ids) => {
  const owned = patternOwnedIds(s);
  if (ids.some((id) => owned.has(id))) refuse('Sketch pattern sources and copies cannot be modified; edit the source after removing the pattern.');
};
// A text's baseline (sketch-text.js) is its frame, not geometry to cut: Trim, Break, Extend, Fillet and Chamfer neither change it nor
// cut or extend other curves to it (it stays available to dimensions and constraints).
export const isTextBaseline = (s, id) => Boolean(textOfLine(s, id));
const noBaseline = (s, ids, tool) => {
  const id = ids.find((item) => isTextBaseline(s, item));
  if (id) refuse(`${id} is the baseline of text ${textOfLine(s, id).id}: it places the text and is not cut by ${tool}. Dimension or constrain it to move the text.`);
};
const curveEntity = (s, id, kinds = CURVES) => {
  const entity = entityOf(s, id);
  if (!entity) refuse('That sketch entity no longer exists.');
  if (!kinds.includes(entity.kind)) refuse(`This tool works on ${kinds.join(', ').replace(/, ([^,]*)$/, ' or $1')}s.`);
  return entity;
};

// Remove points no entity uses and constraints that refer to anything missing.
export function pruneSketch(s, notes = []) {
  const used = new Set(s.entities.flatMap(entityPointIds));
  s.points = s.points.filter((p) => used.has(p.id));
  const exists = new Set([...s.entities.map((e) => e.id), ...s.points.map((p) => p.id)]);
  const kept = s.constraints.filter((c) => refs(c).every((id) => exists.has(id)));
  if (kept.length < s.constraints.length) notes.push(dropped(s.constraints.length - kept.length));
  s.constraints = kept;
  return s;
}
const dropped = (count) => `${count} constraint${count === 1 ? '' : 's'} on removed geometry ${count === 1 ? 'was' : 'were'} removed`;
const dropConstraints = (s, notes, test, why) => {
  const before = s.constraints.length;
  s.constraints = s.constraints.filter((c) => !test(c));
  const count = before - s.constraints.length;
  if (count) notes.push(`${count} ${why} ${count === 1 ? 'was' : 'were'} removed`);
};

// ---- Positions along a curve ------------------------------------------------------------------------
// Lines: t in [0, 1] from a to b. Arcs: distance swept (radians) from s towards e. Circles: angle.
export function paramOf(curve, p) {
  if (GENERIC.has(curve.kind)) return closestParameter(curve, p).t;
  if (curve.kind === 'line') { const d = sub(curve.b, curve.a); return dot2(sub(p, curve.a), d) / dot2(d, d); }
  const angle = Math.atan2(p[1] - curve.c[1], p[0] - curve.c[0]);
  if (curve.kind === 'circle') return mod(angle, TAU);
  const span = arcSpan(curve.c, curve.s, curve.e, curve.ccw);
  return span.sweep >= 0 ? mod(angle - span.start, TAU) : mod(span.start - angle, TAU);
}
export function pointAtParam(curve, t) {
  if (GENERIC.has(curve.kind)) return parametric(curve).at(t);
  if (curve.kind === 'line') return add(curve.a, scale(sub(curve.b, curve.a), t));
  if (curve.kind === 'circle') return pointOnCircle(curve.c, curve.r, t);
  const span = arcSpan(curve.c, curve.s, curve.e, curve.ccw);
  return pointOnCircle(curve.c, span.radius, span.start + Math.sign(span.sweep) * t);
}
const extentOf = (curve) => (GENERIC.has(curve.kind) ? parametric(curve).t1 : curve.kind === 'line' ? 1 : curve.kind === 'circle' ? TAU : Math.abs(arcSpan(curve.c, curve.s, curve.e, curve.ccw).sweep));
const tolOf = (curve) => (GENERIC.has(curve.kind) ? (() => { const pc = parametric(curve); return NEAR * pc.t1 / Math.max(pc.size, 1e-9); })() : curve.kind === 'line' ? NEAR / length2(sub(curve.b, curve.a)) : NEAR / (curve.kind === 'circle' ? curve.r : distance(curve.c, curve.s)));

// Where every other sketch curve (construction included) meets this one, as sorted parameters.
export function cutParams(s, id) {
  const entity = entityOf(s, id);
  const curve = curveOf(s, entity);
  const tol = tolOf(curve);
  const extent = extentOf(curve);
  const params = [];
  for (const other of s.entities) {
    if (other.id === id || !CUTTABLE.includes(other.kind) || isTextBaseline(s, other.id)) continue;
    const otherCurve = curveOf(s, other);
    for (const hit of intersections(curve, otherCurve)) {
      if (hit.overlap) continue;
      const t = paramOf(curve, hit.point);
      if (isClosedCurve(curve) || (t > tol && t < extent - tol)) params.push(t);
    }
  }
  params.sort((a, b) => a - b);
  return params.filter((t, i) => i === 0 || t - params[i - 1] > tol);
}

// The span of the curve around `pick` between its nearest cuts: { lower, upper, whole }.
function spanAround(curve, params, pick) {
  const tp = paramOf(curve, pick);
  if (isClosedCurve(curve)) {
    if (params.length < 2) return { whole: true };
    const period = extentOf(curve);
    const lower = [...params].reverse().find((t) => t <= tp) ?? params.at(-1);
    const upper = params.find((t) => t > tp) ?? params[0];
    return { lower, upper: upper <= lower ? upper + period : upper, whole: false, period };
  }
  const extent = extentOf(curve);
  const along = curve.kind === 'arc' && tp > extent ? (tp - extent < TAU - tp ? extent : 0) : Math.max(0, Math.min(extent, tp));
  const lower = [...params].reverse().find((t) => t <= along) ?? 0;
  const upper = params.find((t) => t > along) ?? extent;
  return { lower, upper, whole: lower === 0 && upper === extent, extent };
}

// Plain geometry of a piece of a curve between two parameters (for previews and new entities).
export function pieceCurve(curve, t0, t1) {
  if (GENERIC.has(curve.kind)) return genericPiece(curve, t0, t1);
  if (curve.kind === 'line') return { kind: 'line', a: pointAtParam(curve, t0), b: pointAtParam(curve, t1) };
  if (curve.kind === 'circle') return { kind: 'arc', c: curve.c, s: pointAtParam(curve, t0), e: pointAtParam(curve, t1), ccw: true };
  return { kind: 'arc', c: curve.c, s: pointAtParam(curve, t0), e: pointAtParam(curve, t1), ccw: curve.ccw };
}

// An exact ellipse arc, or a spline re-fitted through the fit points between t0 and t1 (with the
// curve's own tangents at a cut end), as plain geometry.
function genericPiece(curve, t0, t1) {
  const pc = parametric(curve);
  if (curve.kind === 'ellipse' || curve.kind === 'ellipseArc') return { kind: 'ellipseArc', c: curve.c, m: curve.m, r: curve.r, s: pc.at(t0), e: pc.at(t1), ccw: pc.sign > 0 };
  const { model } = pc;
  const inside = [];
  model.spans.forEach((span, i) => { for (const t of [span.t0, span.t0 + model.T]) if (t > t0 + 1e-9 && t < t1 - 1e-9) inside.push({ t, p: curve.points[i], index: i }); });
  inside.sort((a, b) => a.t - b.t);
  const atStart = !curve.closed && Math.abs(t0) < 1e-9, atEnd = !curve.closed && Math.abs(t1 - model.T) < 1e-9;
  const tangents = { start: atStart ? curve.tangents?.start ?? null : pc.d1(t0), end: atEnd ? curve.tangents?.end ?? null : pc.d1(t1) };
  return { kind: 'spline', points: [pc.at(t0), ...inside.map((q) => q.p), pc.at(t1)], closed: false, tangents, indices: inside.map((q) => q.index) };
}

// What Trim would remove: { curve (the piece), whole } for hover previews.
export function trimPreview(sketch, id, pick) {
  const entity = entityOf(sketch, id);
  if (!entity || !CUTTABLE.includes(entity.kind) || isTextBaseline(sketch, id)) return null;
  const curve = curveOf(sketch, entity);
  const span = spanAround(curve, cutParams(sketch, id), pick);
  return span.whole ? { curve, whole: true } : { curve: pieceCurve(curve, span.lower, span.upper), whole: false };
}

const reusablePoint = (s, p, avoid = new Set()) => {
  const owned = patternOwnedIds(s);
  return s.points.find((q) => !avoid.has(q.id) && !owned.has(q.id) && distance([q.u, q.v], p) < NEAR);
};
const newPoint = (s, p) => { const id = allocate(s, 'p'); s.points.push({ id, u: p[0], v: p[1] }); return id; };
const pointFor = (s, p, avoid) => reusablePoint(s, p, avoid)?.id ?? newPoint(s, p);

// Replace an entity by pieces [t0, t1] of it. The first piece keeps the entity's id. `joints` maps a
// parameter to a point id to share between pieces (Break); other new ends get their own point, or an
// existing point exactly there. Returns the ids of the pieces.
function replaceWithPieces(s, id, pieces, notes, joints = new Map()) {
  const entity = entityOf(s, id);
  const original = clone(entity);
  const curve = curveOf(s, entity);
  const extent = extentOf(curve);
  const ends = entity.kind === 'line' ? [entity.a, entity.b] : entity.kind === 'arc' || entity.kind === 'ellipseArc' ? [entity.s, entity.e]
    : entity.kind === 'spline' && !entity.closed ? [entity.points[0], entity.points.at(-1)] : [];
  const closed = isClosedCurve(curve);
  const own = new Set(entityPointIds(entity));
  const endId = (t) => {
    if (!closed && Math.abs(t) < TINY) return ends[0];
    if (!closed && Math.abs(t - extent) < TINY) return ends[1];
    const key = [...joints.keys()].find((k) => Math.abs(mod(k - t + extent / 2, extent) - extent / 2) < TINY || Math.abs(k - t) < TINY);
    if (key !== undefined) return joints.get(key);
    return pointFor(s, pointAtParam(curve, t), own);
  };
  const ids = pieces.map(([t0, t1], index) => {
    const pieceId = index === 0 ? id : allocate(s, 'e');
    let data;
    if (original.kind === 'spline') {
      const piece = genericPiece(curve, t0, t1);
      const inner = piece.indices.map((k) => original.points[k]);
      const tangents = Object.fromEntries(Object.entries(piece.tangents).filter(([, v]) => v));
      data = { kind: 'spline', points: [endId(t0), ...inner, endId(t1)], ...(Object.keys(tangents).length ? { tangents } : {}) };
    } else if (original.kind === 'ellipse' || original.kind === 'ellipseArc') {
      data = { kind: 'ellipseArc', c: original.c, m: original.m, r: original.r, s: endId(t0), e: endId(t1), ccw: original.kind === 'ellipse' ? true : original.ccw };
    } else data = original.kind === 'line' ? { kind: 'line', a: endId(t0), b: endId(t1) }
      : { kind: 'arc', c: original.c, s: endId(t0), e: endId(t1), ccw: original.kind === 'circle' ? true : original.ccw };
    const piece = { id: pieceId, ...data, construction: original.construction };
    if (index === 0) { for (const key of Object.keys(entity)) delete entity[key]; Object.assign(entity, piece); }
    else s.entities.push(piece);
    return pieceId;
  });
  retarget(s, id, curve, ids, notes);
  return ids;
}

// Constraints of an entity that was cut into `pieces` (the first keeps its id).
function retarget(s, id, curve, pieces, notes) {
  const extra = pieces.slice(1);
  const copies = [];
  let lengths = 0;
  s.constraints = s.constraints.filter((c) => {
    if (!refs(c).includes(id)) return true;
    if (c.type === 'length') { lengths++; return false; }
    if (c.type === 'equal' && curve.kind === 'line') { lengths++; return false; }
    if (c.type === 'diameter') { c.type = 'radius'; c.value /= 2; }
    if (curve.kind === 'line' && ['horizontal', 'vertical', 'parallel', 'perpendicular'].includes(c.type) && !c.points) {
      for (const piece of extra) copies.push({ ...clone(c), line: c.line === id ? piece : c.line, ...(c.lines ? { lines: c.lines.map((x) => (x === id ? piece : x)) } : {}) });
    }
    return true;
  });
  if (lengths) notes.push(`${lengths} length dimension${lengths === 1 ? '' : 's'} or equal-length constraint${lengths === 1 ? '' : 's'} on the cut line ${lengths === 1 ? 'was' : 'were'} removed`);
  for (const c of copies) { if (!c.line) delete c.line; s.constraints.push({ ...c, id: allocate(s, 'c') }); }
  if (curve.kind === 'arc' || curve.kind === 'circle' || curve.kind === 'ellipse' || curve.kind === 'ellipseArc') for (const piece of extra) s.constraints.push({ id: allocate(s, 'c'), type: 'equal', entities: [id, piece] });
  else if (extra.length && !s.constraints.some((c) => c.line === id && ['horizontal', 'vertical'].includes(c.type))) {
    for (const piece of extra) s.constraints.push({ id: allocate(s, 'c'), type: 'parallel', lines: [id, piece] });
  }
}

export function removeEntities(s, ids) {
  const gone = new Set(ids);
  s.entities = s.entities.filter((e) => !gone.has(e.id));
  return s;
}

// ---- Trim / Break / Extend --------------------------------------------------------------------------
export function trimSketch(sketch, id, pick) {
  return run(sketch, (s, notes) => {
    guard(s, [id]);
    noBaseline(s, [id], 'Trim');
    const entity = curveEntity(s, id, CUTTABLE);
    const curve = curveOf(s, entity);
    const span = spanAround(curve, cutParams(s, id), pick);
    if (span.whole) { removeEntities(s, [id]); notes.push(`${id} had no intersection to trim to and was deleted`); return; }
    if (isClosedCurve(curve)) { const P = span.period; replaceWithPieces(s, id, [[span.upper, span.lower + P * (span.lower < span.upper - P + TINY ? 1 : 0)]].map(([a, b]) => [mod(a, P), b <= mod(a, P) ? b + P : b]), notes); return; }
    const pieces = [];
    if (span.lower > TINY) pieces.push([0, span.lower]);
    if (span.upper < span.extent - TINY) pieces.push([span.upper, span.extent]);
    replaceWithPieces(s, id, pieces, notes);
  });
}

export function breakSketch(sketch, id, pick) {
  return run(sketch, (s, notes) => {
    guard(s, [id]);
    noBaseline(s, [id], 'Break');
    const entity = curveEntity(s, id, CUTTABLE);
    const curve = curveOf(s, entity);
    const span = spanAround(curve, cutParams(s, id), pick);
    if (span.whole) refuse(`Break needs intersections on ${id}: nothing crosses it${isClosedCurve(curve) ? ' at two or more places' : ''}.`);
    const joints = new Map();
    const closed = isClosedCurve(curve), P = closed ? span.period : 0;
    for (const t of [span.lower, span.upper]) {
      const p = pointAtParam(curve, t);
      joints.set(closed ? mod(t, P) : t, pointFor(s, p, new Set(entityPointIds(entity))));
    }
    if (closed) {
      const lower = mod(span.lower, P), upper = mod(span.upper, P);
      replaceWithPieces(s, id, [[lower, upper > lower ? upper : upper + P], [upper, lower > upper ? lower : lower + P]], notes, joints);
      return;
    }
    const pieces = [[span.lower, span.upper]];
    if (span.lower > TINY) pieces.unshift([0, span.lower]);
    if (span.upper < span.extent - TINY) pieces.push([span.upper, span.extent]);
    replaceWithPieces(s, id, pieces, notes, joints);
  });
}

const usersOf = (s, pointId) => s.entities.filter((e) => entityPointIds(e).includes(pointId));

// Nearest place along the curve's continuation beyond its end where another curve meets it.
function extension(s, entity, curve, fromStart) {
  const end = fromStart ? (entity.kind === 'line' ? curve.a : curve.s) : (entity.kind === 'line' ? curve.b : curve.e);
  const others = s.entities.filter((e) => e.id !== entity.id && CURVES.includes(e.kind) && !isTextBaseline(s, e.id)).map((e) => curveOf(s, e));
  if (entity.kind === 'line') {
    const direction = unit(fromStart ? sub(curve.a, curve.b) : sub(curve.b, curve.a));
    const reach = 1e6;
    const ray = { kind: 'line', a: end, b: add(end, scale(direction, reach)) };
    const hits = others.flatMap((o) => intersections(ray, o)).filter((h) => !h.overlap).map((h) => ({ point: h.point, d: dot2(sub(h.point, end), direction) })).filter((h) => h.d > NEAR).sort((a, b) => a.d - b.d);
    return hits[0]?.point ?? null;
  }
  const span = arcSpan(curve.c, curve.s, curve.e, curve.ccw);
  const circle = { kind: 'circle', c: curve.c, r: span.radius };
  const sign = Math.sign(span.sweep) * (fromStart ? -1 : 1); // direction of travel beyond the end
  const angleEnd = Math.atan2(end[1] - curve.c[1], end[0] - curve.c[0]);
  const room = TAU - Math.abs(span.sweep);
  const hits = others.flatMap((o) => intersections(circle, o)).filter((h) => !h.overlap)
    .map((h) => ({ point: h.point, d: mod(sign * (Math.atan2(h.point[1] - curve.c[1], h.point[0] - curve.c[0]) - angleEnd), TAU) }))
    .filter((h) => h.d > NEAR / span.radius && h.d < room - NEAR / span.radius).sort((a, b) => a.d - b.d);
  return hits[0]?.point ?? null;
}

export function extendSketch(sketch, id, pick) {
  return run(sketch, (s, notes) => {
    guard(s, [id]);
    noBaseline(s, [id], 'Extend');
    const entity = curveEntity(s, id, ['line', 'arc']);
    const curve = curveOf(s, entity);
    const ends = entity.kind === 'line' ? [entity.a, entity.b] : [entity.s, entity.e];
    const nearStart = distance(pick, coordinates(s, ends[0])) <= distance(pick, coordinates(s, ends[1]));
    const order = nearStart ? [true, false] : [false, true];
    let fromStart = null, target = null;
    for (const start of order) {
      const endId = start ? ends[0] : ends[1];
      if (usersOf(s, endId).length > 1) continue;
      target = extension(s, entity, curve, start);
      if (target) { fromStart = start; break; }
    }
    if (!target) refuse(`Nothing to extend ${id} to: no curve lies beyond a free end of it (an end joined to other geometry cannot be extended).`);
    const endId = fromStart ? ends[0] : ends[1];
    const field = entity.kind === 'line' ? (fromStart ? 'a' : 'b') : (fromStart ? 's' : 'e');
    dropConstraints(s, notes, (c) => (c.type === 'length' && c.line === id) || (c.type === 'equal' && entity.kind === 'line' && c.entities.includes(id)), 'length dimension or equal-length constraint on the extended line');
    dropConstraints(s, notes, (c) => (c.points ?? []).includes(endId), 'constraint on the moved end point');
    const existing = reusablePoint(s, target, new Set([endId, ...entityPointIds(entity)]));
    if (existing) entity[field] = existing.id;
    else { const p = pointOf(s, endId); [p.u, p.v] = target; }
  });
}

// ---- Fillet and Chamfer -----------------------------------------------------------------------------
// An "arm" is the part of a curve kept beside a corner: from the corner X to its far end.
function armsAt(s, id1, id2, picks = [], tool = 'Fillet or Chamfer') {
  if (id1 === id2) refuse('Select two different curves.');
  noBaseline(s, [id1, id2], tool);
  const e1 = curveEntity(s, id1, ['line', 'arc']), e2 = curveEntity(s, id2, ['line', 'arc']);
  const ends = (e) => (e.kind === 'line' ? [e.a, e.b] : [e.s, e.e]);
  for (const p of ends(e1)) for (const q of ends(e2)) {
    if (p === q || distance(coordinates(s, p), coordinates(s, q)) < NEAR) {
      const corner = coordinates(s, p);
      // A text anchored at the corner stays where it is (its baseline keeps the corner point), so its baseline does not count.
      if (new Set([...usersOf(s, p), ...usersOf(s, q)].filter((e) => !isTextBaseline(s, e.id)).map((e) => e.id)).size > 2) refuse(`More than two curves meet at ${at(corner)}; fillet or chamfer needs exactly two.`);
      return { corner, cornerIds: [...new Set([p, q])], arms: [arm(s, e1, p === ends(e1)[0]), arm(s, e2, q === ends(e2)[0])] };
    }
  }
  if (e1.kind !== 'line' || e2.kind !== 'line') refuse('Fillet and chamfer join two curves at a shared end point, or two crossing lines.');
  const [hit] = intersections(curveOf(s, e1), curveOf(s, e2));
  if (!hit || hit.overlap) refuse(`${id1} and ${id2} neither share an end point nor cross.`);
  const arms = [e1, e2].map((e, i) => {
    const curve = curveOf(s, e);
    const t = paramOf(curve, hit.point);
    const pick = picks[i] ? paramOf(curve, picks[i]) : (t < 0.5 ? 1 : 0);
    return { ...arm(s, e, pick > t), crossing: true, corner: hit.point, cut: t };
  });
  return { corner: hit.point, cornerIds: [], arms };
}
// fromStart: the arm runs from the entity's start-side end... i.e. the corner is at its start (a / s).
function arm(s, entity, cornerAtStart) {
  const curve = curveOf(s, entity);
  return { entity, curve, cornerAtStart, field: entity.kind === 'line' ? (cornerAtStart ? 'a' : 'b') : (cornerAtStart ? 's' : 'e'),
    far: entity.kind === 'line' ? (cornerAtStart ? curve.b : curve.a) : (cornerAtStart ? curve.e : curve.s) };
}
// Unit direction leaving the corner along an arm, and the arm's length available from the corner.
function armFrom(armInfo, corner) {
  const { entity, curve } = armInfo;
  if (entity.kind === 'line') return { direction: unit(sub(armInfo.far, corner)), length: distance(armInfo.far, corner) };
  const span = arcSpan(curve.c, curve.s, curve.e, curve.ccw);
  const travel = armInfo.cornerAtStart ? Math.sign(span.sweep) : -Math.sign(span.sweep);
  const r = sub(corner, curve.c);
  return { direction: unit(travel > 0 ? left(r) : scale(left(r), -1)), length: Math.abs(span.sweep) * span.radius, travel, radius: span.radius };
}
const pointAlongArm = (armInfo, corner, distanceAlong) => {
  const { entity, curve } = armInfo;
  if (entity.kind === 'line') return add(corner, scale(unit(sub(armInfo.far, corner)), distanceAlong));
  const info = armFrom(armInfo, corner);
  const angle = Math.atan2(corner[1] - curve.c[1], corner[0] - curve.c[0]) + info.travel * distanceAlong / info.radius;
  return pointOnCircle(curve.c, info.radius, angle);
};
// How far along the arm (from the corner) a point on its curve lies, or -1 when not on the arm.
function alongArm(armInfo, corner, p) {
  const { entity, curve } = armInfo;
  const info = armFrom(armInfo, corner);
  if (entity.kind === 'line') { const d = dot2(sub(p, corner), info.direction); return d > NEAR && d < info.length - NEAR ? d : -1; }
  const a0 = Math.atan2(corner[1] - curve.c[1], corner[0] - curve.c[0]);
  const delta = mod(info.travel * (Math.atan2(p[1] - curve.c[1], p[0] - curve.c[0]) - a0), TAU) * info.radius;
  return delta > NEAR && delta < info.length - NEAR ? delta : -1;
}

// Centre and tangent points of a fillet of radius r between two arms.
export function filletGeometry(sketch, id1, id2, radius, picks = []) {
  try { return { ok: true, ...filletParts(sketch, id1, id2, radius, picks) }; } catch (error) { return no(error.message); }
}
function filletParts(s, id1, id2, radius, picks) {
  if (!(Number.isFinite(radius) && radius > NEAR)) refuse('Fillet radius must be greater than zero.');
  const { corner, cornerIds, arms } = armsAt(s, id1, id2, picks, 'Fillet');
  const info = arms.map((a) => armFrom(a, corner));
  if (Math.abs(cross2(info[0].direction, info[1].direction)) < 1e-9) refuse(`${id1} and ${id2} are tangent or collinear at ${at(corner)}; there is no corner to fillet.`);
  // Which side of each arm the other lies on, from a point a little way along it.
  const probeOther = (i) => pointAlongArm(arms[1 - i], corner, Math.min(info[1 - i].length, radius) * 1e-3);
  const offsets = arms.map((a, i) => {
    const q = probeOther(i);
    if (a.entity.kind === 'line') {
      const n = unit(left(info[i].direction));
      return { kind: 'line', n: cross2(info[i].direction, sub(q, corner)) > 0 ? n : scale(n, -1) };
    }
    const inside = distance(q, a.curve.c) < info[i].radius;
    const r = info[i].radius + (inside ? -radius : radius);
    if (!(r > NEAR)) refuse(`Fillet radius ${fmt(radius)} is too large for arc ${a.entity.id}.`);
    return { kind: 'circle', r, inside };
  });
  const reach = 4 * (Math.max(info[0].length, info[1].length) + radius);
  const offsetCurve = (i) => (offsets[i].kind === 'line'
    ? { kind: 'line', a: add(sub(corner, scale(info[i].direction, reach)), scale(offsets[i].n, radius)), b: add(add(corner, scale(info[i].direction, reach)), scale(offsets[i].n, radius)) }
    : { kind: 'circle', c: arms[i].curve.c, r: offsets[i].r });
  const centres = intersections(offsetCurve(0), offsetCurve(1)).filter((h) => !h.overlap).map((h) => h.point);
  const tangentPoint = (i, c) => (arms[i].entity.kind === 'line' ? sub(c, scale(offsets[i].n, radius)) : add(arms[i].curve.c, scale(unit(sub(c, arms[i].curve.c)), info[i].radius)));
  const options = centres.map((c) => ({ c, t: [tangentPoint(0, c), tangentPoint(1, c)] }))
    .filter((o) => o.t.every((p, i) => alongArm(arms[i], corner, p) > 0))
    .sort((a, b) => distance(a.c, corner) - distance(b.c, corner));
  if (!options.length) refuse(`Fillet radius ${fmt(radius)} is too large for ${id1} and ${id2}: the rounded corner would run past the end of a curve.`);
  const { c, t } = options[0];
  // The short way round: the arc whose middle is nearer the corner.
  const choices = [true, false].map((ccw) => ({ ccw, mid: arcMiddle(c, t[0], t[1], ccw) })).filter((o) => o.mid);
  const turn = choices.sort((a, b) => distance(a.mid, corner) - distance(b.mid, corner))[0].ccw;
  return { corner, cornerIds, arms, offsets, center: c, tangents: t, ccw: turn, curve: { kind: 'arc', c, s: t[0], e: t[1], ccw: turn } };
}

// Move each arm's corner end to its new end point (a new point), dropping relations that no longer hold.
function cutArms(s, parts, newEnds, notes) {
  const ids = parts.arms.map((a) => a.entity.id);
  dropConstraints(s, notes, (c) => (c.type === 'length' && ids.includes(c.line)) || (c.type === 'equal' && c.entities.some((id) => ids.includes(id) && entityOf(s, id).kind === 'line')), 'length dimension or equal-length constraint on a shortened line');
  dropConstraints(s, notes, (c) => (c.points ?? []).some((id) => parts.cornerIds.includes(id)), 'constraint on the removed corner point');
  return parts.arms.map((a, i) => {
    const entity = entityOf(s, a.entity.id);
    const id = newPoint(s, newEnds[i]);
    entity[a.field] = id;
    return id;
  });
}

export function filletSketch(sketch, id1, id2, radius, picks = []) {
  return run(sketch, (s, notes) => {
    guard(s, [id1, id2]);
    const parts = filletParts(s, id1, id2, radius, picks);
    const [t1, t2] = cutArms(s, parts, parts.tangents, notes);
    const c = newPoint(s, parts.center);
    const construction = parts.arms.every((a) => a.entity.construction);
    const arcId = allocate(s, 'e');
    s.entities.push({ id: arcId, kind: 'arc', c, s: t1, e: t2, ccw: parts.ccw, construction });
    // Fusion's fillet: tangent to both curves, with a driving radius dimension.
    parts.arms.forEach((a, i) => s.constraints.push({ id: allocate(s, 'c'), type: 'tangent', entities: [a.entity.id, arcId], ...(parts.offsets[i].inside ? { internal: true } : {}) }));
    s.constraints.push({ id: allocate(s, 'c'), type: 'radius', entity: arcId, value: radius });
    notes.push('tangency is held by two Tangent constraints and the radius by a dimension');
  });
}

export function chamferGeometry(sketch, id1, id2, d1, d2 = d1, picks = []) {
  try { return { ok: true, ...chamferParts(sketch, id1, id2, d1, d2, picks) }; } catch (error) { return no(error.message); }
}
function chamferParts(s, id1, id2, d1, d2, picks) {
  for (const d of [d1, d2]) if (!(Number.isFinite(d) && d > NEAR)) refuse('Chamfer distances must be greater than zero.');
  const parts = armsAt(s, id1, id2, picks, 'Chamfer');
  if (parts.arms.some((a) => a.entity.kind !== 'line')) refuse('Chamfer joins two lines; use Fillet for arcs.');
  const info = parts.arms.map((a) => armFrom(a, parts.corner));
  if (Math.abs(cross2(info[0].direction, info[1].direction)) < 1e-9) refuse(`${id1} and ${id2} are collinear; there is no corner to chamfer.`);
  const ends = [d1, d2].map((d, i) => {
    if (!(d < info[i].length - NEAR)) refuse(`Chamfer distance ${fmt(d)} is longer than ${parts.arms[i].entity.id} beside the corner.`);
    return add(parts.corner, scale(info[i].direction, d));
  });
  return { ...parts, ends, curve: { kind: 'line', a: ends[0], b: ends[1] } };
}
export function chamferSketch(sketch, id1, id2, d1, d2 = d1, picks = []) {
  return run(sketch, (s, notes) => {
    guard(s, [id1, id2]);
    const parts = chamferParts(s, id1, id2, d1, d2, picks);
    const [a, b] = cutArms(s, parts, parts.ends, notes);
    s.entities.push({ id: allocate(s, 'e'), kind: 'line', a, b, construction: parts.arms.every((arm) => arm.entity.construction) });
  });
}

// ---- Offset -----------------------------------------------------------------------------------------
// Orders the selected curves into one chain of oriented segments.
export function offsetChain(s, ids) {
  if (!ids.length) refuse('Select a curve or a connected chain of curves to offset.');
  const entities = ids.map((id) => curveEntity(s, id));
  if (entities.some((e) => e.kind === 'circle')) {
    if (entities.length > 1) refuse('Offset a circle on its own, not as part of a chain.');
    return { closed: true, circle: entities[0], steps: [] };
  }
  const endsOf = (e) => (e.kind === 'line' ? [e.a, e.b] : [e.s, e.e]);
  const key = (id) => { const p = coordinates(s, id); return entities.flatMap(endsOf).find((q) => distance(coordinates(s, q), p) < NEAR); };
  const degree = new Map();
  for (const e of entities) for (const p of endsOf(e).map(key)) degree.set(p, (degree.get(p) ?? 0) + 1);
  if ([...degree.values()].some((d) => d > 2)) refuse('The selection branches: offset one chain of connected curves at a time.');
  const open = [...degree].filter(([, d]) => d === 1).map(([p]) => p);
  const closed = open.length === 0;
  let vertex = closed ? key(endsOf(entities[0])[0]) : open[0];
  const left = new Set(entities);
  const steps = [];
  while (left.size) {
    const next = [...left].find((e) => endsOf(e).map(key).includes(vertex));
    if (!next) refuse('The selected curves are not one connected chain.');
    left.delete(next);
    const [a, b] = endsOf(next).map(key);
    const forward = a === vertex;
    steps.push({ entity: next, forward, from: forward ? endsOf(next)[0] : endsOf(next)[1], to: forward ? endsOf(next)[1] : endsOf(next)[0] });
    vertex = forward ? b : a;
  }
  return { closed, steps };
}
// Signed area of a closed chain (positive counter-clockwise).
function chainArea(s, chain) {
  return chain.steps.reduce((area, step) => {
    const p = coordinates(s, step.from), q = coordinates(s, step.to);
    let value = cross2(p, q) / 2;
    if (step.entity.kind === 'arc') {
      const curve = curveOf(s, step.entity);
      const span = arcSpan(curve.c, p, q, step.forward ? curve.ccw : !curve.ccw);
      value += span.radius * span.radius * (span.sweep - Math.sin(span.sweep)) / 2;
    }
    return area + value;
  }, 0);
}
// Which side of the chain a point is: +1 to the left of its direction, -1 to the right; and for closed
// chains whether that side is outside. Used to turn a pointer position into a signed offset.
export function offsetSide(sketch, ids, p) {
  try {
    const chain = offsetChain(sketch, ids);
    if (chain.circle) { const c = curveOf(sketch, chain.circle); return { ok: true, left: 1, outward: distance(p, c.c) > c.r ? 1 : -1, distance: Math.abs(distance(p, c.c) - c.r) }; }
    let best = null;
    for (const step of chain.steps) {
      const segments = offsetSegments(sketch, [step], 1e-9);
      void segments;
      const curve = curveOf(sketch, step.entity);
      const q = closestOn(curve, p);
      const d = distance(p, q);
      if (!best || d < best.d) best = { d, q, step, curve };
    }
    const tangent = stepTangent(sketch, best.step, best.q);
    const side = cross2(tangent, sub(p, best.q)) >= 0 ? 1 : -1;
    const area = chain.closed ? chainArea(sketch, chain) : 0;
    return { ok: true, left: side, outward: chain.closed ? (area > 0 ? -side : side) : side, distance: best.d };
  } catch (error) { return no(error.message); }
}
function closestOn(curve, p) {
  if (curve.kind === 'line') {
    const d = sub(curve.b, curve.a);
    const t = Math.max(0, Math.min(1, dot2(sub(p, curve.a), d) / dot2(d, d)));
    return add(curve.a, scale(d, t));
  }
  const r = curve.kind === 'circle' ? curve.r : distance(curve.c, curve.s);
  const onCircle = add(curve.c, scale(unit(sub(p, curve.c)), r));
  if (curve.kind === 'circle') return onCircle;
  const span = arcSpan(curve.c, curve.s, curve.e, curve.ccw);
  return paramOf(curve, onCircle) <= Math.abs(span.sweep) ? onCircle : distance(p, curve.s) < distance(p, curve.e) ? curve.s : curve.e;
}
function stepTangent(s, step, q) {
  const curve = curveOf(s, step.entity);
  if (step.entity.kind === 'line') return unit(sub(coordinates(s, step.to), coordinates(s, step.from)));
  const ccw = step.forward ? curve.ccw : !curve.ccw;
  const r = left(sub(q, curve.c));
  return unit(ccw ? r : scale(r, -1));
}
// Each step offset to its left by `L`, before joints are resolved.
function offsetSegments(s, steps, L) {
  return steps.map((step) => {
    const from = coordinates(s, step.from), to = coordinates(s, step.to);
    if (step.entity.kind === 'line') {
      const n = scale(unit(left(sub(to, from))), L);
      return { step, kind: 'line', from: add(from, n), to: add(to, n), direction: unit(sub(to, from)) };
    }
    const curve = curveOf(s, step.entity);
    const ccw = step.forward ? curve.ccw : !curve.ccw;
    const R = distance(curve.c, from);
    const radius = R + (ccw ? -L : L);
    if (!(radius > NEAR)) refuse(`Offset ${fmt(Math.abs(L))} collapses arc ${step.entity.id} (radius ${fmt(R)}).`);
    const span = arcSpan(curve.c, from, to, ccw);
    return { step, kind: 'arc', c: curve.c, radius, ccw, sweep: Math.abs(span.sweep), from: add(curve.c, scale(unit(sub(from, curve.c)), radius)), to: add(curve.c, scale(unit(sub(to, curve.c)), radius)) };
  });
}
const extended = (segment) => (segment.kind === 'line'
  ? { kind: 'line', a: sub(segment.from, scale(segment.direction, 1e6)), b: add(segment.to, scale(segment.direction, 1e6)) }
  : { kind: 'circle', c: segment.c, r: segment.radius });

// The offset curves as plain geometry: { curves: [{ kind, ... }], closed }, for previews and the tool.
export function offsetGeometry(sketch, ids, L) {
  try { return { ok: true, ...offsetParts(sketch, ids, L) }; } catch (error) { return no(error.message); }
}
function offsetParts(s, ids, L) {
  if (!(Number.isFinite(L) && Math.abs(L) > NEAR)) refuse('Offset distance must be non-zero.');
  const chain = offsetChain(s, ids);
  if (chain.circle) {
    const c = curveOf(s, chain.circle);
    if (!(c.r + L > NEAR)) refuse(`Offset ${fmt(Math.abs(L))} collapses circle ${chain.circle.id}.`);
    return { chain, segments: [], joints: [], curves: [{ kind: 'circle', c: c.c, r: c.r + L }] };
  }
  // For a circle, L > 0 is outward; for chains, L > 0 is to the left of the chain direction.
  const segments = offsetSegments(s, chain.steps, L);
  const joints = [];
  const count = segments.length;
  for (let i = 0; i < (chain.closed ? count : count - 1); i++) {
    const a = segments[i], b = segments[(i + 1) % count];
    if (distance(a.to, b.from) < NEAR) { b.from = a.to; joints.push({ after: i, point: a.to }); continue; }
    const corner = coordinates(s, a.step.to);
    const hits = intersections(extended(a), extended(b)).filter((h) => !h.overlap).map((h) => h.point)
      .filter((p) => distance(p, corner) < Math.abs(L) * 50 + 1)
      .sort((p, q) => distance(p, scale(add(a.to, b.from), 0.5)) - distance(q, scale(add(a.to, b.from), 0.5)));
    if (hits.length) { a.to = hits[0]; b.from = hits[0]; joints.push({ after: i, point: hits[0] }); continue; }
    // No intersection (an arc pulled away from a line): bridge the gap with a round of radius |L|.
    joints.push({ after: i, round: { kind: 'arc', c: corner, s: a.to, e: b.from, ccw: cross2(sub(a.to, corner), sub(b.from, corner)) > 0 }, centreId: a.step.to });
  }
  for (const segment of segments) {
    if (segment.kind === 'line') {
      const d = sub(segment.to, segment.from);
      if (!(length2(d) > NEAR) || dot2(d, segment.direction) <= 0) refuse(`Offset ${fmt(Math.abs(L))} is too large: ${segment.step.entity.id} would vanish or turn back.`);
    } else {
      const span = arcSpan(segment.c, segment.from, segment.to, segment.ccw);
      if (!span || Math.abs(span.sweep) > segment.sweep + Math.PI * 0.99 || Math.abs(span.sweep) < NEAR / segment.radius) refuse(`Offset ${fmt(Math.abs(L))} is too large: arc ${segment.step.entity.id} would vanish or turn back.`);
    }
  }
  const curves = [];
  segments.forEach((segment, i) => {
    curves.push(segment.kind === 'line' ? { kind: 'line', a: segment.from, b: segment.to } : { kind: 'arc', c: segment.c, s: segment.from, e: segment.to, ccw: segment.ccw });
    const joint = joints.find((j) => j.after === i && j.round);
    if (joint) curves.push(joint.round);
  });
  return { chain, segments, joints, curves };
}

export function offsetSketch(sketch, ids, L) {
  return run(sketch, (s, notes) => {
    const parts = offsetParts(s, ids, L);
    const { chain } = parts;
    if (chain.circle) {
      const c = curveOf(s, chain.circle);
      const copy = allocate(s, 'e');
      s.entities.push({ id: copy, kind: 'circle', c: chain.circle.c, r: c.r + L, construction: chain.circle.construction });
      s.constraints.push({ id: allocate(s, 'c'), type: 'offset', entities: [chain.circle.id, copy], signs: [Math.sign(L)], value: Math.abs(L) });
      return;
    }
    const { segments, joints } = parts;
    const count = segments.length;
    const shared = new Map();
    const jointPoint = (i) => { if (!shared.has(i)) shared.set(i, newPoint(s, joints.find((j) => j.after === i).point)); return shared.get(i); };
    const startOf = (i) => { const j = joints.find((x) => x.after === (i - 1 + count) % count && (chain.closed || i > 0)); return j && !j.round ? jointPoint(j.after) : newPoint(s, segments[i].from); };
    const ends = segments.map((segment, i) => ({ from: startOf(i) }));
    segments.forEach((segment, i) => {
      const j = joints.find((x) => x.after === i);
      ends[i].to = j && !j.round ? jointPoint(i) : newPoint(s, segment.to);
    });
    // One offset dimension holds the distance of every piece from its source: offset lines stay
    // parallel at that distance, offset arcs share their centres and differ in radius by it, and a
    // round joint stays tangent to the pieces either side of it.
    const pairs = [], signs = [], made = [];
    segments.forEach((segment, i) => {
      const source = segment.step.entity;
      const id = allocate(s, 'e');
      if (segment.kind === 'line') {
        s.entities.push({ id, kind: 'line', a: ends[i].from, b: ends[i].to, construction: source.construction });
        s.constraints.push({ id: allocate(s, 'c'), type: 'parallel', lines: [source.id, id] });
        // Positive when the copy is on the left of the source line's own direction.
        const a = coordinates(s, source.a), b = coordinates(s, source.b), mid = scale(add(segment.from, segment.to), 0.5);
        signs.push(Math.sign(cross2(sub(b, a), sub(mid, a))) || 1);
      } else {
        s.entities.push({ id, kind: 'arc', c: source.c, s: ends[i].from, e: ends[i].to, ccw: segment.ccw, construction: source.construction });
        signs.push(Math.sign(segment.radius - distance(coordinates(s, source.c), coordinates(s, source.s))) || 1);
      }
      pairs.push(source.id, id);
      made.push(id);
      const joint = joints.find((x) => x.after === i && x.round);
      if (joint) { const round = allocate(s, 'e'); s.entities.push({ id: round, kind: 'arc', c: joint.centreId, s: ends[i].to, e: ends[(i + 1) % count].from, ccw: joint.round.ccw, construction: source.construction }); made.push({ round, after: i }); }
    });
    s.constraints.push({ id: allocate(s, 'c'), type: 'offset', entities: pairs, signs, value: Math.abs(L) });
    made.forEach((item, k) => {
      if (typeof item === 'string') return;
      const before = made[k - 1], after = made[(k + 1) % made.length];
      for (const neighbour of [before, after]) if (typeof neighbour === 'string') {
        const kind = entityOf(s, neighbour).kind;
        const internal = kind === 'arc' && distance(coordinates(s, entityOf(s, neighbour).c), coordinates(s, entityOf(s, item.round).c)) < distance(coordinates(s, entityOf(s, neighbour).c), coordinates(s, entityOf(s, neighbour).s));
        s.constraints.push({ id: allocate(s, 'c'), type: 'tangent', entities: [neighbour, item.round], ...(internal ? { internal: true } : {}) });
      }
    });
  });
}

// ---- Mirror -----------------------------------------------------------------------------------------
export function mirrorPoint(a, b, p) {
  const d = unit(sub(b, a));
  const foot = add(a, scale(d, dot2(sub(p, a), d)));
  return sub(scale(foot, 2), p);
}
const sameCurve = (a, b) => {
  if (!a || !b || a.kind !== b.kind) return false;
  const close = (p, q) => distance(p, q) < NEAR;
  if (a.kind === 'line') return (close(a.a, b.a) && close(a.b, b.b)) || (close(a.a, b.b) && close(a.b, b.a));
  if (a.kind === 'circle') return close(a.c, b.c) && Math.abs(a.r - b.r) < NEAR;
  if (a.kind === 'arc') return close(a.c, b.c) && ((close(a.s, b.s) && close(a.e, b.e) && a.ccw === b.ccw) || (close(a.s, b.e) && close(a.e, b.s) && a.ccw !== b.ccw));
  if (a.kind === 'ellipse') return close(a.c, b.c) && Math.abs(a.r - b.r) < NEAR && (close(a.m, b.m) || close(sub(scale(a.c, 2), a.m), b.m));
  return false;
};

// Copies entities with `map` applied to their points; internal constraints are copied when `keep`
// allows them. Returns the map from source entity id to copy id.
function copyEntities(s, entities, mapPoint, { flip = false, share = () => false, keepConstraint = () => true, link = false, notes, pointMap = new Map() }) {
  const pointCopy = (id) => {
    if (!pointMap.has(id)) {
      const p = coordinates(s, id);
      pointMap.set(id, share(id, p) ? id : newPoint(s, mapPoint(p)));
    }
    return pointMap.get(id);
  };
  const entityMap = new Map();
  const existing = s.entities.map((e) => curveOf(s, e));
  // A text follows its baseline: baselines are copied first and a text's copy takes its baseline's copy (or is left out).
  for (const source of [...entities.filter((e) => e.kind !== 'text'), ...entities.filter((e) => e.kind === 'text')]) {
    const copy = clone(source);
    copy.id = allocate(s, 'e');
    mapEntityPoints(copy, pointCopy);
    if (flip && (copy.kind === 'arc' || copy.kind === 'ellipseArc')) copy.ccw = !copy.ccw;
    delete copy.projected;
    if (copy.kind === 'ellipse' || copy.kind === 'ellipseArc') { /* the second radius is a length: unchanged by a rigid map */ }
    if (copy.tangents) {
      const o = mapPoint([0, 0]);
      const turn = (v) => v && sub(mapPoint(v), o);
      copy.tangents = Object.fromEntries(Object.entries(copy.tangents).map(([k, v]) => [k, turn(v)]));
    }
    if (copy.kind === 'line' && copy.a === copy.b) continue;
    if (copy.kind === 'text') { copy.line = entityMap.get(source.line); if (!copy.line) continue; }
    const shape = curveOf({ points: s.points }, copy);
    if (shape && existing.some((e) => sameCurve(e, shape))) { notes?.push(`the copy of ${source.id} would lie on existing geometry and was skipped`); continue; }
    if (copy.kind === 'point' && s.entities.some((e) => e.kind === 'point' && e.p === copy.p)) continue;
    s.entities.push(copy);
    entityMap.set(source.id, copy.id);
  }
  const mapped = (id) => entityMap.get(id) ?? (pointMap.has(id) ? pointMap.get(id) : null);
  for (const c of clone(s.constraints)) {
    const ids = refs(c);
    if (!ids.length || !ids.every((id) => mapped(id) !== null) || !keepConstraint(c)) continue;
    if (ids.every((id) => mapped(id) === id)) continue;
    if (link && isDimension(c)) continue;
    const copy = { ...c, id: allocate(s, 'c') };
    for (const field of ['line', 'entity']) if (copy[field]) copy[field] = mapped(copy[field]);
    for (const field of ['lines', 'entities', 'points']) if (copy[field]) copy[field] = copy[field].map(mapped);
    if (copy.type === 'horizontal' || copy.type === 'vertical') { const swap = keepConstraint(c, 'swap'); if (swap) copy.type = copy.type === 'horizontal' ? 'vertical' : 'horizontal'; }
    if (copy.type === 'coincident' && copy.points[0] === copy.points[1]) continue;
    s.constraints.push(copy);
  }
  if (link) {
    for (const c of s.constraints.filter((x) => isDimension(x))) {
      const source = c.line ?? c.entity;
      const copy = entityMap.get(source);
      if (copy) s.constraints.push({ id: allocate(s, 'c'), type: 'equal', entities: [source, copy] });
    }
  }
  return entityMap;
}

export function mirrorSketch(sketch, ids, lineId) {
  return run(sketch, (s, notes) => {
    const axis = curveEntity(s, lineId, ['line']);
    const a = coordinates(s, axis.a), b = coordinates(s, axis.b);
    const entities = ids.filter((id) => id !== lineId).map((id) => entityOf(s, id)).filter(Boolean);
    if (!entities.length) refuse('Select the entities to mirror, then the mirror line.');
    if (entities.some((e) => e.kind === 'text' || textOfLine(s, e.id))) refuse('Mirror does not take sketch text: copy the text with Move/Copy and tick Mirror in its panel.');
    const d = unit(sub(b, a));
    const onAxis = (p) => Math.abs(cross2(d, sub(p, a))) < NEAR;
    const axisHV = Math.abs(d[0]) < 1e-12 || Math.abs(d[1]) < 1e-12;
    void axisHV;
    // Fusion's mirror: each copy is held symmetric to its source about the mirror line (no
    // constraints are copied: symmetry carries them over), and points on the line are kept on it.
    const pointMap = new Map();
    const copies = copyEntities(s, entities, (p) => mirrorPoint(a, b, p), {
      flip: true, notes, pointMap,
      share: (_, p) => onAxis(p),
      keepConstraint: () => false,
    });
    for (const [sourceId, copyId] of copies) {
      const source = entityOf(s, sourceId), copy = entityOf(s, copyId);
      if (source.projected !== undefined) continue;
      const pairs = entityPointIds(source).map((id, i) => [id, entityPointIds(copy)[i]]).filter(([p, q]) => p !== q);
      if (source.kind === 'spline' || source.kind === 'ellipseArc') {
        for (const [p, q] of pairs) s.constraints.push({ id: allocate(s, 'c'), type: 'symmetric', points: [p, q], line: lineId });
        continue;
      }
      s.constraints.push({ id: allocate(s, 'c'), type: 'symmetric', entities: [sourceId, copyId], line: lineId, pairs });
    }
    const axisEnds = new Set([axis.a, axis.b]);
    const onLine = new Set(s.constraints.filter((c) => c.type === 'coincident' && c.entity === lineId).map((c) => c.points[0]));
    for (const [id, mapped] of pointMap) if (id === mapped && !axisEnds.has(id) && !onLine.has(id)) { s.constraints.push({ id: allocate(s, 'c'), type: 'coincident', points: [id], entity: lineId }); onLine.add(id); }
  });
}

// ---- Move / Copy ------------------------------------------------------------------------------------
export const transformPoint = ({ dx = 0, dy = 0, angle = 0, about = [0, 0] }, p) => {
  const r = angle * Math.PI / 180, cos = Math.cos(r), sin = Math.sin(r);
  const q = sub(p, about);
  return [about[0] + cos * q[0] - sin * q[1] + dx, about[1] + sin * q[0] + cos * q[1] + dy];
};
export function selectionCentre(sketch, ids) {
  const points = [...new Set(ids.flatMap((id) => { const e = entityOf(sketch, id); return e ? entityPointIds(e) : pointOf(sketch, id) ? [id] : []; }))];
  if (!points.length) return null;
  return points.map((id) => coordinates(sketch, id)).reduce((sum, p) => add(sum, scale(p, 1 / points.length)), [0, 0]);
}
export function moveSketch(sketch, ids, transform, { copy = false } = {}) {
  return run(sketch, (s, notes) => {
    // A text moves (and is copied) with its baseline, which holds its anchor and direction.
    const entities = withTextBaselines(s, ids).map((id) => entityOf(s, id)).filter(Boolean);
    const loosePoints = ids.filter((id) => pointOf(s, id) && !entityOf(s, id));
    if (!entities.length && !loosePoints.length) refuse('Select the sketch entities or points to move.');
    const angle = mod(transform.angle ?? 0, 360);
    if (copy) {
      if (!entities.length) refuse('Select the sketch entities to copy.');
      copyEntities(s, entities, (p) => transformPoint(transform, p), {
        notes,
        keepConstraint: (c, ask) => {
          if (ask === 'swap') return Math.abs(angle - 90) < 1e-9 || Math.abs(angle - 270) < 1e-9;
          if (c.type === 'horizontal' || c.type === 'vertical') return [0, 90, 180, 270].some((k) => Math.abs(angle - k) < 1e-9);
          return true;
        },
      });
      return;
    }
    guard(s, [...entities.map((e) => e.id), ...loosePoints]);
    const moving = [...new Set([...entities.flatMap(entityPointIds), ...loosePoints])];
    const fixed = Object.fromEntries(moving.map((id) => [id, transformPoint(transform, coordinates(s, id))]));
    const solved = solveSketch(s, { fixed });
    if (!solved.ok) refuse(`Move refused: ${solved.error}`);
    Object.assign(s, solved.sketch);
    // Spline end tangents turn with a rotation.
    const r = angle * Math.PI / 180, cos = Math.cos(r), sin = Math.sin(r);
    for (const e of s.entities) if (e.kind === 'spline' && e.tangents && entities.some((m) => m.id === e.id)) e.tangents = Object.fromEntries(Object.entries(e.tangents).map(([k, v]) => [k, v && [cos * v[0] - sin * v[1], sin * v[0] + cos * v[1]]]));
  });
}
