import { patternRelations, inversePatternPoint, transformPatternPoint, synchronizeSketchPatterns, validateSketchPatterns } from './sketch-patterns.js';
import { allocate, DIMENSION_TYPES, entityOf, entityPointIds, isDimension, isReference, MIN_SIZE, ORIGIN, pointOf, validateSketchStructure, X_AXIS, Y_AXIS } from './sketch-model.js';
import { arcMiddle } from './sketch-geometry.js';
import { ellipseAngle, ellipseFrame, ellipseOff } from './sketch-curves.js';

// The sketch constraint solver.
//
// Variables are the coordinates of every free sketch point and the radius of every circle, ellipse
// and ellipse arc. Points of projected (linked reference) geometry, fixed points, the origin and the
// axes are constants. Each constraint and driving dimension contributes residual rows that are zero
// when it holds; each row depends on a handful of variables, so the Jacobian is sparse and is built
// row by row (central differences on the few variables of a row).
//
// Solving takes the smallest correction that satisfies every row (minimum-norm Gauss-Newton with
// Levenberg-Marquardt damping, solved in row space: dense Cholesky for small blocks, conjugate
// gradients for large ones), one independent block of connected variables at a time, so geometry
// that nothing pulls on stays exactly where it is and a drag only touches what is connected to the
// dragged point. A residual above SOLVED after the iteration is a conflict: nothing is changed.
//
// A new constraint is also checked for redundancy: its rows, at the solved geometry, must not be a
// linear combination of the rows already there (sparse elimination with the combination tracked),
// otherwise the sketch would be over-constrained and the constraints it depends on are named. The same
// elimination tells which variables are still free: an entity whose points and size are all
// determined is fully constrained (constraintStatus).
const SOLVED = 1e-7;
const TARGET = 1e-11;
const MAX_ITERATIONS = 100;
const RANK = 1e-8;

const clone = (value) => structuredClone(value);
const fail = (code, error, extra = {}) => ({ ok: false, code, error, ...extra });
const round9 = (value) => Math.round(value * 1e9) / 1e9 + 0;
const hypot = Math.hypot;
const TAU = Math.PI * 2;
const mod = (value, base) => ((value % base) + base) % base;

// ---- Validation of one constraint (before it is added) -------------------------------------------------
const GONE = 'A point or line this constraint uses no longer exists.';
const LINES = new Set(['line']);
const ROUND = new Set(['circle', 'arc']);
const CENTRED = new Set(['circle', 'arc', 'ellipse', 'ellipseArc']);
const ON_CURVE = new Set(['line', 'circle', 'arc', 'ellipse', 'ellipseArc']);
const isLine = (entity) => entity?.kind === 'line';
const isRound = (entity) => ROUND.has(entity?.kind);

export const NAMES = {
  coincident: 'Coincident', horizontal: 'Horizontal', vertical: 'Vertical', parallel: 'Parallel', perpendicular: 'Perpendicular', equal: 'Equal',
  collinear: 'Collinear', concentric: 'Concentric', midpoint: 'Midpoint', fix: 'Fix', tangent: 'Tangent', symmetric: 'Symmetry',
  length: 'Length', radius: 'Radius', diameter: 'Diameter', distance: 'Distance', angle: 'Angle', arcLength: 'Arc length', offset: 'Offset',
};

// What a reference id or entity id stands for: { kind: 'point' | 'line' | ..., entity? }.
function lookup(sketch, id) {
  if (id === ORIGIN) return { kind: 'point', reference: true };
  if (id === X_AXIS || id === Y_AXIS) return { kind: 'line', reference: true };
  const entity = entityOf(sketch, id);
  if (entity) return { kind: entity.kind, entity };
  if (pointOf(sketch, id)) return { kind: 'point' };
  return null;
}
const lineLike = (sketch, id) => lookup(sketch, id)?.kind === 'line';
const pointLike = (sketch, id) => id === ORIGIN || Boolean(pointOf(sketch, id));

export function checkConstraint(sketch, constraint) {
  const entity = (id) => entityOf(sketch, id);
  const twoPoints = (points, word) => {
    if (!Array.isArray(points) || points.length !== 2) return `${word} needs two points.`;
    if (points.some((id) => !pointLike(sketch, id))) return GONE;
    if (points[0] === points[1]) return `${word} needs two different points.`;
    if (points.every(isReference)) return `${word} needs at least one sketch point.`;
    return null;
  };
  const twoLines = (ids, word) => {
    if (!Array.isArray(ids) || ids.length !== 2 || ids[0] === ids[1]) return `${word} needs two lines.`;
    const found = ids.map((id) => lookup(sketch, id));
    if (found.some((item) => !item)) return GONE;
    if (!found.every((item) => item.kind === 'line')) return `${word} needs two lines.`;
    if (ids.every(isReference)) return `${word} needs at least one sketch line.`;
    return null;
  };
  const twoOf = (ids, word, kinds, what) => {
    if (!Array.isArray(ids) || ids.length !== 2 || ids[0] === ids[1]) return `${word} needs ${what}.`;
    const found = ids.map(entity);
    if (found.some((item) => !item)) return GONE;
    return found.every((item) => kinds.has(item.kind)) ? null : `${word} needs ${what}.`;
  };
  const value = () => (!constraint.driven && !(Number.isFinite(constraint.value) && constraint.value > 0) ? 'A dimension must be greater than zero.' : null);
  switch (constraint?.type) {
    case 'coincident': {
      if (constraint.entity !== undefined) {
        const points = constraint.points;
        if (!Array.isArray(points) || points.length !== 1) return 'Coincident on a curve needs one point and one curve.';
        if (!pointLike(sketch, points[0])) return GONE;
        const target = lookup(sketch, constraint.entity);
        if (!target) return GONE;
        if (!ON_CURVE.has(target.kind)) return target.kind === 'spline' ? 'A point cannot be made coincident with a spline: use one of its fit points.' : 'Coincident needs two points, or a point and a line, circle, arc or ellipse.';
        if (target.entity && entityPointIds(target.entity).includes(points[0]) && target.kind !== 'ellipse') return 'That point already defines this curve.';
        return null;
      }
      return twoPoints(constraint.points, 'Coincident');
    }
    case 'horizontal':
    case 'vertical': {
      const word = constraint.type === 'horizontal' ? 'Horizontal' : 'Vertical';
      if (constraint.points) return twoPoints(constraint.points, word);
      const line = entity(constraint.line);
      if (!line) return constraint.line ? GONE : `${word} needs a line (or two points).`;
      return isLine(line) ? null : `${word} needs a line (or two points).`;
    }
    case 'parallel': return twoLines(constraint.lines, 'Parallel');
    case 'perpendicular': return twoLines(constraint.lines, 'Perpendicular');
    case 'collinear': return twoLines(constraint.lines, 'Collinear');
    case 'equal': {
      const ids = constraint.entities;
      const found = Array.isArray(ids) && ids.length === 2 ? ids.map(entity) : null;
      if (!found || ids[0] === ids[1]) return 'Equal needs two lines, or two circles / arcs.';
      if (found.some((item) => !item)) return GONE;
      const elliptic = (e) => e.kind === 'ellipse' || e.kind === 'ellipseArc';
      return found.every(isLine) || found.every(isRound) || found.every(elliptic) ? null : 'Equal needs two lines, or two circles / arcs (a line cannot equal a circle).';
    }
    case 'concentric': return twoOf(constraint.entities, 'Concentric', CENTRED, 'two circles, arcs or ellipses');
    case 'midpoint': {
      if (!Array.isArray(constraint.points) || constraint.points.length !== 1) return 'Midpoint needs a point and a line or arc.';
      if (!pointLike(sketch, constraint.points[0])) return GONE;
      const target = entity(constraint.line ?? constraint.entity);
      if (!target) return GONE;
      if (!['line', 'arc'].includes(target.kind)) return 'Midpoint needs a point and a line or arc.';
      if (entityPointIds(target).includes(constraint.points[0])) return 'Midpoint needs a point that is not an end of the line or arc.';
      return null;
    }
    case 'fix': {
      if (constraint.entity !== undefined) return entity(constraint.entity) ? null : GONE;
      if (!Array.isArray(constraint.points) || !constraint.points.length) return 'Fix needs a point or an entity.';
      return constraint.points.every((id) => pointOf(sketch, id)) ? null : GONE;
    }
    case 'tangent': {
      const ids = constraint.entities;
      if (!Array.isArray(ids) || ids.length !== 2 || ids[0] === ids[1]) return 'Tangent needs two curves.';
      const found = ids.map((id) => lookup(sketch, id));
      if (found.some((item) => !item)) return GONE;
      const kinds = found.map((item) => item.kind);
      if (kinds.every((kind) => kind === 'line')) return 'Tangent needs a line and a circle or arc, or two circles / arcs (two lines cannot be tangent).';
      if (!kinds.every((kind) => kind === 'line' || ROUND.has(kind))) return 'Tangent works between lines, circles and arcs (not ellipses or splines).';
      return null;
    }
    case 'symmetric': {
      if (!lineLike(sketch, constraint.line)) return lookup(sketch, constraint.line) ? 'Symmetry needs a line to mirror about.' : GONE;
      if (constraint.points) {
        const problem = twoPoints(constraint.points, 'Symmetry');
        if (problem) return problem;
        return null;
      }
      const ids = constraint.entities;
      if (!Array.isArray(ids) || ids.length !== 2 || ids[0] === ids[1]) return 'Symmetry needs two points, or two curves of the same kind, and a line.';
      const found = ids.map(entity);
      if (found.some((item) => !item)) return GONE;
      if (found[0].kind !== found[1].kind || !['line', 'circle', 'arc', 'ellipse', 'point'].includes(found[0].kind)) return 'Symmetry needs two curves of the same kind (lines, circles, arcs or ellipses) and a line.';
      // `pairs` (which point mirrors which) is filled in when the constraint is added.
      if (constraint.pairs !== undefined && (!Array.isArray(constraint.pairs) || constraint.pairs.some((pair) => !Array.isArray(pair) || pair.length !== 2 || pair.some((id) => !pointOf(sketch, id))))) return GONE;
      return null;
    }
    case 'length': {
      const line = entity(constraint.line);
      if (!line) return GONE;
      return isLine(line) ? value() : 'A length dimension applies to a line.';
    }
    case 'radius': {
      const target = entity(constraint.entity);
      if (!target) return GONE;
      if (target.kind === 'ellipse' || target.kind === 'ellipseArc') return [1, 2].includes(constraint.axis) ? value() : 'An ellipse radius dimension names axis 1 or 2.';
      if (constraint.axis !== undefined) return 'Only an ellipse has two radii.';
      return isRound(target) ? value() : 'A radius dimension applies to a circle or an arc.';
    }
    case 'diameter': {
      const target = entity(constraint.entity);
      if (!target) return GONE;
      return isRound(target) ? value() : 'A diameter dimension applies to a circle or an arc.';
    }
    case 'distance': {
      if (constraint.lines) {
        const problem = twoLines(constraint.lines, 'A line-to-line distance');
        return problem ?? value();
      }
      if (constraint.line !== undefined) {
        if (!Array.isArray(constraint.points) || constraint.points.length !== 1) return 'A point-to-line distance needs one point and one line.';
        if (!pointLike(sketch, constraint.points[0]) || !lookup(sketch, constraint.line)) return GONE;
        if (!lineLike(sketch, constraint.line)) return 'A point-to-line distance needs one point and one line.';
        const line = entity(constraint.line);
        if (line && entityPointIds(line).includes(constraint.points[0])) return 'That point is on the line: its distance is zero.';
        return value();
      }
      const problem = twoPoints(constraint.points, 'A distance');
      if (problem) return problem;
      if (constraint.orient !== undefined && !['aligned', 'horizontal', 'vertical'].includes(constraint.orient)) return 'A distance is aligned, horizontal or vertical.';
      return value();
    }
    case 'angle': {
      const problem = twoLines(constraint.lines, 'An angle');
      if (problem) return problem;
      if (!constraint.driven && !(Number.isFinite(constraint.value) && constraint.value > 0 && constraint.value < 360)) return 'An angle must be between 0 and 360 degrees.';
      if (![1, -1].includes(constraint.sense)) return 'An angle dimension has no sense.';
      return null;
    }
    case 'arcLength': {
      const target = entity(constraint.entity);
      if (!target) return GONE;
      return target.kind === 'arc' ? value() : 'An arc length dimension applies to an arc.';
    }
    case 'offset': {
      const ids = constraint.entities;
      if (!Array.isArray(ids) || !ids.length || ids.length % 2 || !Array.isArray(constraint.signs) || constraint.signs.length !== ids.length / 2) return 'An offset dimension pairs each source curve with its copy.';
      for (let i = 0; i < ids.length; i += 2) {
        const [a, b] = [entity(ids[i]), entity(ids[i + 1])];
        if (!a || !b) return GONE;
        if (a.kind === 'line' ? b.kind !== 'line' : !(isRound(a) && isRound(b) && a.c === b.c)) return 'An offset pairs a line with a parallel line, or a circle or arc with a concentric one.';
      }
      return value();
    }
    default: return `Unsupported constraint${constraint?.type ? ` “${constraint.type}”` : ''}.`;
  }
}

// ---- The model: variables and residual rows -------------------------------------------------------------
// A point reference is { i } (a variable pair at x[i], x[i + 1]), { p } (a constant) or { source, t }
// (a pattern copy of another reference).
function fixedSet(sketch) {
  const points = new Set();
  const radii = new Set();
  for (const entity of sketch.entities) if (entity.projected !== undefined) { entityPointIds(entity).forEach((id) => points.add(id)); radii.add(entity.id); }
  for (const c of sketch.constraints) {
    if (c.type !== 'fix') continue;
    if (c.entity !== undefined) { const e = entityOf(sketch, c.entity); if (e) { entityPointIds(e).forEach((id) => points.add(id)); radii.add(e.id); } }
    else (c.points ?? []).forEach((id) => points.add(id));
  }
  return { points, radii };
}
export const fixedPoints = (sketch) => fixedSet(sketch).points;

// Where a Tangent's two curves touch at a known point, the id of that point (else undefined): an end the two share (fillets,
// tangent arcs, slots), or an end of one curve held on the other by a point-on-curve Coincident. An end held that way is
// where they touch too, and is treated the same way: written as a distance, tangency there would have rows that vanish to
// first order exactly where the point already lies on the curve, and the pair (a line drawn to a circle, then made
// tangent) would be refused as redundant.
function tangentPoint(sketch, c) {
  const ents = c.entities.map((id) => entityOf(sketch, id));
  if (!ents.every(Boolean)) return undefined;
  const endsOf = (e) => (e.kind === 'line' ? [e.a, e.b] : e.kind === 'arc' ? [e.s, e.e] : []);
  const held = (e, other) => endsOf(e).find((id) => sketch.constraints.some((k) => k.type === 'coincident' && !k.driven && k.entity === other.id && k.points?.[0] === id));
  return endsOf(ents[0]).find((id) => endsOf(ents[1]).includes(id)) ?? held(ents[0], ents[1]) ?? held(ents[1], ents[0]);
}

// The signed distance of a point from a line, by the stored coordinates (the sign buildModel's signedDistance gives).
function sideOfLine(sketch, lineId, pointId) {
  const [a, b] = lineCoords(sketch, lineId), q = pointOf(sketch, pointId), d = [b[0] - a[0], b[1] - a[1]];
  return ((q.u - a[0]) * d[1] - (q.v - a[1]) * d[0]) / -Math.max(hypot(...d), 1e-300);
}
// The side of a line that a Tangent circle or arc keeps through a drag, as `{ side, ref, read }`: `side` (±1, the sign of
// signedDistance) named against `ref`, the direction the line is measured in. `db` is the line's direction in `before` (where
// the drag began, or the step of it last accepted: dragReference) and `sb` the centre's signed distance from it there; `dw`
// the line's direction as the target turns it (turnedLine), `d0` its direction with the target written, where the solve
// starts. The side is the same half-plane of the infinite line, whichever way round its ends are: where the target turns the
// line by more than a right angle (an end taken past the other, along the line or not), the line is named the other way
// round, which is the same line turned by less, so the side is named the other way too. A line of no length where the drag
// began has no side to keep (null: the side is read at the target); one of no length at the target is named as it was, and
// so is one the target points square to how it was (an end of a Horizontal line dragged off it, straight above or below its
// other end), turned neither by less than a right angle nor by more: the solve decides which way round such a line ends up.
// Neither has a side to read at the target (`read` false; `square` true for the second). `ref` is `d0`, the direction the
// solve starts from, where the line is turned from where the drag began (`framed` false: `before` is where it began, and `dw`
// is `d0`) and not square to it; otherwise the direction half way between `d0` and the line as named, so that the row
// (buildModel) changes sign neither where the solve starts nor where it ends.
// Square is read to a cosine of SQUARE: coordinates are stored to 1e-9, so an end the step before left a hair off where it
// was (-19.999999999 for -20) turns a line meant square, its other end put 0.3 off it, by a cosine of some 3e-9, which must
// still read as square.
const SQUARE = 1e-6;
function keptSide(db, sb, dw, d0 = dw, framed = false) {
  const nb = hypot(...db), nw = hypot(...dw), n0 = hypot(...d0);
  if (!(nb > MIN_SIZE)) return null;
  const side = sb >= 0 ? 1 : -1;
  if (!(nw > MIN_SIZE)) return { side, ref: db, read: false, square: false };
  const dot = db[0] * dw[0] + db[1] * dw[1], square = Math.abs(dot) <= SQUARE * nb * nw, back = !square && dot < 0;
  if (!framed && !square) return { side: back ? -side : side, ref: d0, read: true, square };
  const named = back ? [-db[0] / nb, -db[1] / nb] : [db[0] / nb, db[1] / nb];
  const half = n0 > MIN_SIZE ? [named[0] + d0[0] / n0, named[1] + d0[1] / n0] : named;
  return { side: back ? -side : side, ref: hypot(...half) > 1e-6 ? half : named, read: !square, square };
}
// The direction of line `lineId` as a drag's target turns it, for keptSide: its direction in `written` (the sketch with the
// target written, or a solved step), unless `before` is a later step of the drag than where it began (dragReference): then each
// end the target moves is where the target puts it, and the other where it is in `before`. Every step is solved from where
// the drag began, so the end the pointer does not hold is written where it was there, not where the step before had moved it:
// measured from there, a line end turned slowly about its other end could seem turned square, or back, against the step
// before. An end the target moves is one the drag moves by its id (the dragged point, the points a handle places:
// dragReference `moving`), wherever the target puts it, even exactly where the drag began; or one that is elsewhere in
// `written` than where the drag began (a pattern copy of a dragged point; the only case left that is told by its
// coordinates: a copy whose source is put back exactly where the drag began counts as not moved).
function turnedLine(before, written, lineId, solved = false) {
  const frame = before ? dragStarts.get(before) : undefined, [a, b] = lineCoords(written, lineId);
  if (!frame || solved) return [b[0] - a[0], b[1] - a[1]];
  const line = entityOf(written, lineId), [s1, s2] = lineCoords(frame.start, lineId), [r1, r2] = lineCoords(before, lineId);
  const end = (w, s, r, id) => (frame.moving.has(id) || w[0] !== s[0] || w[1] !== s[1] ? w : r), p = end(a, s1, r1, line?.a), q = end(b, s2, r2, line?.b);
  return [q[0] - p[0], q[1] - p[1]];
}
// `before`: the sketch as it was before a drag wrote its target into `sketch` (same points); the side of a line that a Tangent
// circle or arc keeps is read from it, so one pointer step that carries the centre across the line does not choose the other
// side. Without it, the side is read from `sketch` itself. A pointer drag passes the last step it accepted here (dragReference),
// so which way round the line counts is decided against the step before, not against where the drag began.
// `holdRadii`: every radius is a constant, as a fixed one is (`true`), or every one but those of the entities in `except` (an
// object `{ except }`, a Set of entity ids).
function buildModel(sketch, held = new Map(), before = null, holdRadii = false) {
  const linked = patternRelations(sketch);
  const fixed = fixedSet(sketch);
  const values = [];
  const owner = []; // what each variable is: point id or radius entity id
  const refs = new Map();
  for (const point of sketch.points) {
    if (linked.points.has(point.id)) continue;
    if (held.has(point.id)) { refs.set(point.id, { p: held.get(point.id) }); continue; }
    if (fixed.points.has(point.id)) { refs.set(point.id, { p: [point.u, point.v] }); continue; }
    refs.set(point.id, { i: values.length });
    values.push(point.u, point.v); owner.push(point.id, point.id);
  }
  refs.set(ORIGIN, { p: [0, 0] });
  const pointRef = (id) => {
    if (refs.has(id)) return refs.get(id);
    const relation = linked.points.get(id);
    if (relation) { const ref = { source: pointRef(relation.source), t: relation }; refs.set(id, ref); return ref; }
    return null;
  };
  const radii = new Map(); // entity id -> { i } | { r }
  for (const entity of sketch.entities) {
    if (!['circle', 'ellipse', 'ellipseArc'].includes(entity.kind) || linked.entities.has(entity.id)) continue;
    if (fixed.radii.has(entity.id) || (holdRadii && !holdRadii.except?.has(entity.id))) radii.set(entity.id, { r: entity.r });
    else { radii.set(entity.id, { i: values.length }); values.push(entity.r); owner.push(entity.id); }
  }
  const radiusRef = (id) => { if (radii.has(id)) return radii.get(id); const relation = linked.entities.get(id); return relation ? radiusRef(relation.source) : null; };
  const P = (x, ref) => (ref.i !== undefined ? [x[ref.i], x[ref.i + 1]] : ref.p ? ref.p : transformPatternPoint(ref.t, P(x, ref.source)));
  const varsOfPoint = (ref) => (ref.i !== undefined ? [ref.i, ref.i + 1] : ref.source ? varsOfPoint(ref.source) : []);
  const R = (x, ref) => (ref.i !== undefined ? x[ref.i] : ref.r);

  // Geometry accessors in terms of x, plus the variables each depends on.
  const point = (id) => { const ref = pointRef(id); return { get: (x) => P(x, ref), vars: varsOfPoint(ref) }; };
  const line = (id) => {
    if (id === X_AXIS) return { a: () => [0, 0], b: () => [1, 0], vars: [] };
    if (id === Y_AXIS) return { a: () => [0, 0], b: () => [0, 1], vars: [] };
    const e = entityOf(sketch, id);
    const A = point(e.a), B = point(e.b);
    return { a: A.get, b: B.get, vars: [...A.vars, ...B.vars], A, B };
  };
  const round = (id) => {
    const e = entityOf(sketch, id);
    const C = point(e.c);
    if (e.kind === 'arc') { const S = point(e.s), E = point(e.e); return { c: C.get, r: (x) => { const c = C.get(x), s = S.get(x); return hypot(s[0] - c[0], s[1] - c[1]); }, vars: [...C.vars, ...S.vars], C, S, E, entity: e }; }
    const ref = radiusRef(id);
    return { c: C.get, r: (x) => R(x, ref), vars: [...C.vars, ...(ref.i !== undefined ? [ref.i] : [])], C, entity: e };
  };
  const ellipse = (id) => {
    const e = entityOf(sketch, id);
    const C = point(e.c), M = point(e.m), ref = radiusRef(id);
    return { frame: (x) => ellipseFrame({ c: C.get(x), m: M.get(x), r: R(x, ref) }), vars: [...C.vars, ...M.vars, ...(ref.i !== undefined ? [ref.i] : [])], C, M };
  };
  const centreOf = (id) => { const e = entityOf(sketch, id); return point(e.c); };

  const rows = [];
  const add = (owner, vars, f) => rows.push({ owner, vars: [...new Set(vars)], f });
  const signedDistance = (L, p) => { const a = L.a(p.x), b = L.b(p.x), q = p.q; const d = [b[0] - a[0], b[1] - a[1]]; return ((q[0] - a[0]) * d[1] - (q[1] - a[1]) * d[0]) / -Math.max(hypot(...d), 1e-300); };
  const onLine = (owner, Pt, L) => add(owner, [...Pt.vars, ...L.vars], (x) => signedDistance(L, { x, q: Pt.get(x) }));
  const coincide = (owner, A, B) => { add(owner, [...A.vars, ...B.vars], (x) => A.get(x)[0] - B.get(x)[0]); add(owner, [...A.vars, ...B.vars], (x) => A.get(x)[1] - B.get(x)[1]); };
  const direction = (L, x) => { const a = L.a(x), b = L.b(x); return [b[0] - a[0], b[1] - a[1]]; };
  const length = (L, x) => hypot(...direction(L, x));
  const mirrorPair = (owner, A, B, L) => {
    const vars = [...A.vars, ...B.vars, ...L.vars];
    add(owner, vars, (x) => { const p = A.get(x), q = B.get(x); return signedDistance(L, { x, q: [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2] }); });
    add(owner, vars, (x) => { const p = A.get(x), q = B.get(x), d = direction(L, x); return ((q[0] - p[0]) * d[0] + (q[1] - p[1]) * d[1]) / Math.max(hypot(...d), 1e-300); });
  };

  // Intrinsic rows: an arc's ends are on one circle; an ellipse arc's ends are on its ellipse.
  for (const entity of sketch.entities) {
    if (linked.entities.has(entity.id)) continue;
    if (entity.kind === 'arc') {
      const C = point(entity.c), S = point(entity.s), E = point(entity.e);
      add(null, [...C.vars, ...S.vars, ...E.vars], (x) => { const c = C.get(x), s = S.get(x), e = E.get(x); return hypot(c[0] - s[0], c[1] - s[1]) - hypot(c[0] - e[0], c[1] - e[1]); });
    }
    if (entity.kind === 'ellipseArc') {
      const El = ellipse(entity.id);
      for (const id of [entity.s, entity.e]) { const Q = point(id); add(null, [...El.vars, ...Q.vars], (x) => ellipseOff(El.frame(x), Q.get(x))); }
    }
  }

  for (const c of sketch.constraints) {
    if (c.driven) continue;
    const owner = c.id;
    switch (c.type) {
      case 'coincident': {
        if (c.entity !== undefined) {
          const Q = point(c.points[0]);
          const target = lookup(sketch, c.entity);
          if (target.kind === 'line') onLine(owner, Q, line(c.entity));
          else if (ROUND.has(target.kind)) { const Rd = round(c.entity); add(owner, [...Q.vars, ...Rd.vars], (x) => { const q = Q.get(x), ctr = Rd.c(x); return hypot(q[0] - ctr[0], q[1] - ctr[1]) - Rd.r(x); }); }
          else { const El = ellipse(c.entity); add(owner, [...El.vars, ...Q.vars], (x) => ellipseOff(El.frame(x), Q.get(x))); }
        } else coincide(owner, point(c.points[0]), point(c.points[1]));
        break;
      }
      case 'horizontal':
      case 'vertical': {
        const [first, second] = c.points ? c.points.map(point) : [line(c.line).A, line(c.line).B];
        const axis = c.type === 'horizontal' ? 1 : 0;
        add(owner, [...first.vars, ...second.vars], (x) => first.get(x)[axis] - second.get(x)[axis]);
        break;
      }
      case 'parallel':
      case 'perpendicular': {
        const [L1, L2] = c.lines.map(line);
        const parallel = c.type === 'parallel';
        add(owner, [...L1.vars, ...L2.vars], (x) => {
          const d1 = direction(L1, x), d2 = direction(L2, x);
          const norm = Math.max(hypot(...d1) * hypot(...d2), 1e-300);
          return (parallel ? d1[0] * d2[1] - d1[1] * d2[0] : d1[0] * d2[0] + d1[1] * d2[1]) / norm;
        });
        break;
      }
      case 'collinear': {
        const [L1, L2] = c.lines.map(line);
        for (const end of ['a', 'b']) add(owner, [...L1.vars, ...L2.vars], (x) => signedDistance(L1, { x, q: L2[end](x) }));
        break;
      }
      case 'equal': {
        const [first, second] = c.entities.map((id) => entityOf(sketch, id));
        if (isLine(first)) { const [L1, L2] = c.entities.map(line); add(owner, [...L1.vars, ...L2.vars], (x) => length(L1, x) - length(L2, x)); }
        else if (first.kind === 'ellipse' || first.kind === 'ellipseArc') {
          const [E1, E2] = c.entities.map(ellipse);
          add(owner, [...E1.vars, ...E2.vars], (x) => E1.frame(x).a - E2.frame(x).a);
          add(owner, [...E1.vars, ...E2.vars], (x) => E1.frame(x).b - E2.frame(x).b);
        }
        else { const [R1, R2] = c.entities.map(round); add(owner, [...R1.vars, ...R2.vars], (x) => R1.r(x) - R2.r(x)); void second; }
        break;
      }
      case 'concentric': coincide(owner, centreOf(c.entities[0]), centreOf(c.entities[1])); break;
      case 'midpoint': {
        const Q = point(c.points[0]);
        const target = entityOf(sketch, c.line ?? c.entity);
        if (target.kind === 'line') {
          const L = line(target.id);
          for (const axis of [0, 1]) add(owner, [...Q.vars, ...L.vars], (x) => Q.get(x)[axis] - (L.a(x)[axis] + L.b(x)[axis]) / 2);
        } else {
          const Rd = round(target.id);
          const vars = [...Q.vars, ...Rd.vars, ...Rd.E.vars];
          const mid = (x) => arcMiddle(Rd.c(x), Rd.S.get(x), Rd.E.get(x), target.ccw !== false) ?? Rd.S.get(x);
          for (const axis of [0, 1]) add(owner, vars, (x) => Q.get(x)[axis] - mid(x)[axis]);
        }
        break;
      }
      case 'fix': break;
      case 'tangent': {
        const kinds = c.entities.map((id) => lookup(sketch, id).kind);
        // When the two curves share an end point (fillets, tangent arcs, slots) tangency there is the
        // radius at that point being perpendicular to the line (or the point lying on the line of
        // centres): first order in any slide of the point, so it is held as precisely as everything else.
        const shared = tangentPoint(sketch, c);
        if (shared && kinds.includes('line')) {
          const L = line(c.entities[kinds.indexOf('line')]), Rd = round(c.entities[1 - kinds.indexOf('line')]), S = point(shared);
          add(owner, [...L.vars, ...Rd.vars, ...S.vars], (x) => { const d = direction(L, x), q = S.get(x), ctr = Rd.c(x); return ((q[0] - ctr[0]) * d[0] + (q[1] - ctr[1]) * d[1]) / Math.max(hypot(...d), 1e-300); });
        } else if (shared) {
          const [R1, R2] = c.entities.map(round), S = point(shared);
          add(owner, [...R1.vars, ...R2.vars, ...S.vars], (x) => { const a = R1.c(x), b = R2.c(x), q = S.get(x), d = [b[0] - a[0], b[1] - a[1]]; return ((q[0] - a[0]) * d[1] - (q[1] - a[1]) * d[0]) / Math.max(hypot(...d), 1e-300); });
        } else if (kinds.includes('line')) {
          const L = line(c.entities[kinds.indexOf('line')]), Rd = round(c.entities[1 - kinds.indexOf('line')]);
          // Signed: the circle stays on the side of the line it was on (or `side`), so a start with
          // the centre on the line still converges.
          const x0 = Float64Array.from(values), lineId = c.entities[kinds.indexOf('line')];
          // Kept from `before` (keptSide): the same half-plane of the line in space, whichever way round the target puts its ends.
          const [ba, bb] = before ? lineCoords(before, lineId) : [], d0 = direction(L, x0), framed = Boolean(before && dragStarts.has(before));
          const kept = before && c.side === undefined ? keptSide([bb[0] - ba[0], bb[1] - ba[1]], sideOfLine(before, lineId, Rd.entity.c), framed ? turnedLine(before, sketch, lineId) : d0, d0, framed) : null;
          const side = c.side ?? kept?.side ?? (signedDistance(L, { x: x0, q: Rd.c(x0) }) >= 0 ? 1 : -1);
          // Kept from `before`, the side is named against `ref`, and must not be met by the solve turning the line end for end
          // (an end jumping past the other: a Horizontal line, say, put on the far side of a circle with its ends swapped): that
          // is the circle on the other side, so the row is read against `ref`.
          const turned = kept ? (x) => (direction(L, x)[0] * kept.ref[0] + direction(L, x)[1] * kept.ref[1] < 0 ? -1 : 1) : () => 1;
          add(owner, [...L.vars, ...Rd.vars], (x) => side * turned(x) * signedDistance(L, { x, q: Rd.c(x) }) - Rd.r(x));
        } else {
          const [R1, R2] = c.entities.map(round);
          add(owner, [...R1.vars, ...R2.vars], (x) => {
            const c1 = R1.c(x), c2 = R2.c(x), d = hypot(c1[0] - c2[0], c1[1] - c2[1]);
            return c.internal ? d - Math.abs(R1.r(x) - R2.r(x)) : d - (R1.r(x) + R2.r(x));
          });
        }
        break;
      }
      case 'symmetric': {
        const L = line(c.line);
        if (c.points) mirrorPair(owner, point(c.points[0]), point(c.points[1]), L);
        else {
          for (const [p, q] of c.pairs ?? []) mirrorPair(owner, point(p), point(q), L);
          const [first, second] = c.entities.map((id) => entityOf(sketch, id));
          if (first.kind === 'circle' || first.kind === 'ellipse') {
            const [r1, r2] = [radiusRef(first.id), radiusRef(second.id)];
            add(owner, [...(r1.i !== undefined ? [r1.i] : []), ...(r2.i !== undefined ? [r2.i] : [])], (x) => R(x, r1) - R(x, r2));
          }
        }
        break;
      }
      case 'length': { const L = line(c.line); add(owner, L.vars, (x) => length(L, x) - c.value); break; }
      case 'radius':
      case 'diameter': {
        const target = entityOf(sketch, c.entity);
        const k = c.type === 'diameter' ? 2 : 1;
        if (target.kind === 'ellipse' || target.kind === 'ellipseArc') {
          const El = ellipse(c.entity);
          add(owner, El.vars, (x) => (c.axis === 1 ? El.frame(x).a : El.frame(x).b) - c.value);
        } else { const Rd = round(c.entity); add(owner, Rd.vars, (x) => k * Rd.r(x) - c.value); }
        break;
      }
      case 'distance': {
        if (c.lines) {
          const [L1, L2] = c.lines.map(line);
          add(owner, [...L1.vars, ...L2.vars], (x) => { const a = L2.a(x), b = L2.b(x); return Math.abs(signedDistance(L1, { x, q: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2] })) - c.value; });
        } else if (c.line !== undefined) {
          const Q = point(c.points[0]), L = line(c.line);
          add(owner, [...Q.vars, ...L.vars], (x) => Math.abs(signedDistance(L, { x, q: Q.get(x) })) - c.value);
        } else {
          const [A, B] = c.points.map(point);
          const orient = c.orient ?? 'aligned';
          add(owner, [...A.vars, ...B.vars], (x) => {
            const a = A.get(x), b = B.get(x);
            return (orient === 'horizontal' ? Math.abs(b[0] - a[0]) : orient === 'vertical' ? Math.abs(b[1] - a[1]) : hypot(b[0] - a[0], b[1] - a[1])) - c.value;
          });
        }
        break;
      }
      case 'angle': {
        const [L1, L2] = c.lines.map(line);
        const target = c.value * Math.PI / 180;
        add(owner, [...L1.vars, ...L2.vars], (x) => {
          const d1 = direction(L1, x), d2 = direction(L2, x).map((v) => (c.flip ? -v : v));
          const measured = mod(c.sense * Math.atan2(d1[0] * d2[1] - d1[1] * d2[0], d1[0] * d2[0] + d1[1] * d2[1]), TAU);
          return Math.atan2(Math.sin(measured - target), Math.cos(measured - target));
        });
        break;
      }
      case 'arcLength': {
        const Rd = round(c.entity);
        const ccw = Rd.entity.ccw !== false;
        add(owner, [...Rd.vars, ...Rd.E.vars], (x) => {
          const ctr = Rd.c(x), s = Rd.S.get(x), e = Rd.E.get(x);
          const a0 = Math.atan2(s[1] - ctr[1], s[0] - ctr[0]), a1 = Math.atan2(e[1] - ctr[1], e[0] - ctr[0]);
          const sweep = ccw ? mod(a1 - a0, TAU) : mod(a0 - a1, TAU);
          return Rd.r(x) * sweep - c.value;
        });
        break;
      }
      case 'offset': {
        for (let i = 0; i < c.entities.length; i += 2) {
          const sign = c.signs[i / 2];
          const source = entityOf(sketch, c.entities[i]);
          if (source.kind === 'line') {
            const [L1, L2] = [line(c.entities[i]), line(c.entities[i + 1])];
            add(owner, [...L1.vars, ...L2.vars], (x) => { const a = L2.a(x), b = L2.b(x); return sign * signedDistance(L1, { x, q: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2] }) - c.value; });
          } else {
            const [R1, R2] = [round(c.entities[i]), round(c.entities[i + 1])];
            add(owner, [...R1.vars, ...R2.vars], (x) => sign * (R2.r(x) - R1.r(x)) - c.value);
          }
        }
        break;
      }
      default: break;
    }
  }
  return { values, owner, rows, pointRef, radiusRef, P, R, linked, radiiRefs: () => [...radii.values()].filter((ref) => ref.i !== undefined).map((ref) => ref.i) };
}

// ---- Numerics ---------------------------------------------------------------------------------------------
const maxAbs = (values) => values.reduce((top, value) => Math.max(top, Math.abs(value)), 0);

// Sparse Jacobian rows at x: { vars, vals } per row (central differences on each row's own variables).
function jacobian(rows, x) {
  return rows.map((row) => {
    const vals = new Float64Array(row.vars.length);
    row.vars.forEach((k, j) => {
      const keep = x[k];
      const step = 1e-7 * Math.max(1, Math.abs(keep));
      x[k] = keep + step; const high = row.f(x);
      x[k] = keep - step; const low = row.f(x);
      x[k] = keep;
      vals[j] = (high - low) / (2 * step);
    });
    return { vars: row.vars, vals };
  });
}

// Solves (J W J^T + lambda I) y = b. Dense Cholesky for small systems, Jacobi-preconditioned CG otherwise.
function rowSpaceSolve(J, weight, lambda, b) {
  const m = J.length;
  if (m <= 400) {
    const byVar = new Map();
    J.forEach((row, i) => row.vars.forEach((k, j) => { if (!byVar.has(k)) byVar.set(k, []); byVar.get(k).push([i, row.vals[j]]); }));
    const A = Array.from({ length: m }, () => new Float64Array(m));
    for (const [k, list] of byVar) {
      const w = weight(k);
      for (const [i, vi] of list) for (const [j, vj] of list) A[i][j] += w * vi * vj;
    }
    for (let i = 0; i < m; i++) A[i][i] += lambda;
    // Cholesky in place (lower triangle).
    for (let j = 0; j < m; j++) {
      let sum = A[j][j];
      for (let k = 0; k < j; k++) sum -= A[j][k] * A[j][k];
      if (!(sum > 0)) return null;
      const d = Math.sqrt(sum);
      A[j][j] = d;
      for (let i = j + 1; i < m; i++) {
        let s = A[i][j];
        for (let k = 0; k < j; k++) s -= A[i][k] * A[j][k];
        A[i][j] = s / d;
      }
    }
    const y = Float64Array.from(b);
    for (let i = 0; i < m; i++) { let s = y[i]; for (let k = 0; k < i; k++) s -= A[i][k] * y[k]; y[i] = s / A[i][i]; }
    for (let i = m - 1; i >= 0; i--) { let s = y[i]; for (let k = i + 1; k < m; k++) s -= A[k][i] * y[k]; y[i] = s / A[i][i]; }
    return y;
  }
  const apply = (v) => {
    const t = new Map();
    J.forEach((row, i) => row.vars.forEach((k, j) => t.set(k, (t.get(k) ?? 0) + row.vals[j] * v[i])));
    for (const [k, value] of t) t.set(k, value * weight(k));
    return J.map((row, i) => row.vars.reduce((sum, k, j) => sum + row.vals[j] * t.get(k), 0) + lambda * v[i]);
  };
  const diag = J.map((row) => row.vars.reduce((sum, k, j) => sum + weight(k) * row.vals[j] ** 2, 0) + lambda);
  let y = new Array(m).fill(0), r = Array.from(b), z = r.map((v, i) => v / diag[i]), p = z.slice();
  let rz = r.reduce((s, v, i) => s + v * z[i], 0);
  const target = 1e-26 * Math.max(1e-300, b.reduce((s, v) => s + v * v, 0));
  for (let it = 0; it < Math.max(100, 4 * m); it++) {
    const Ap = apply(p);
    const pAp = p.reduce((s, v, i) => s + v * Ap[i], 0);
    if (!(Math.abs(pAp) > 1e-300)) break;
    const alpha = rz / pAp;
    y = y.map((v, i) => v + alpha * p[i]);
    r = r.map((v, i) => v - alpha * Ap[i]);
    if (r.reduce((s, v) => s + v * v, 0) < target) break;
    z = r.map((v, i) => v / diag[i]);
    const next = r.reduce((s, v, i) => s + v * z[i], 0);
    p = z.map((v, i) => v + (next / rz) * p[i]);
    rz = next;
  }
  return y;
}

// Minimum-norm damped Gauss-Newton on one block of rows. `weight(k)` is how freely variable k moves.
function minimize(rows, x, weight, reach) {
  const residual = () => rows.map((row) => row.f(x));
  let r = residual();
  let cost = r.reduce((sum, value) => sum + value * value, 0);
  let lambda = 1e-12;
  const limit = Math.max(1, reach) * 0.5;
  for (let iteration = 0; iteration < MAX_ITERATIONS; iteration++) {
    if (maxAbs(r) < TARGET) break;
    const J = jacobian(rows, x);
    const scaleJ = Math.max(1e-300, J.reduce((s, row) => s + row.vals.reduce((t, v) => t + v * v, 0), 0) / Math.max(1, J.length));
    let improved = false;
    for (let attempt = 0; attempt < 16; attempt++) {
      const y = rowSpaceSolve(J, weight, lambda * scaleJ, r.map((v) => -v));
      lambda = Math.max(lambda * 8, 1e-10);
      if (!y || !y.every(Number.isFinite)) continue;
      const step = new Map();
      J.forEach((row, i) => row.vars.forEach((k, j) => step.set(k, (step.get(k) ?? 0) + row.vals[j] * y[i])));
      let size = 0;
      for (const [k, value] of step) { const v = value * weight(k); step.set(k, v); size += v * v; }
      size = Math.sqrt(size);
      const factor = size > limit ? limit / size : 1;
      const keep = new Map([...step.keys()].map((k) => [k, x[k]]));
      for (const [k, value] of step) x[k] += value * factor;
      const next = residual();
      const nextCost = next.reduce((sum, value) => sum + value * value, 0);
      if (Number.isFinite(nextCost) && nextCost < cost) {
        r = next; cost = nextCost;
        lambda = Math.max(lambda / 1000, 1e-14);
        improved = true;
        break;
      }
      for (const [k, value] of keep) x[k] = value;
    }
    if (!improved) break;
  }
  return r;
}

// Independent blocks: rows connected through shared variables.
function blocks(rows, count) {
  const parent = Array.from({ length: count }, (_, i) => i);
  const root = (i) => { while (parent[i] !== i) { parent[i] = parent[parent[i]]; i = parent[i]; } return i; };
  for (const row of rows) for (let k = 1; k < row.vars.length; k++) parent[root(row.vars[k])] = root(row.vars[0]);
  const groups = new Map();
  const constant = [];
  for (const row of rows) {
    if (!row.vars.length) { constant.push(row); continue; }
    const key = root(row.vars[0]);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(row);
  }
  return { groups: [...groups.values()], constant };
}

function extent(sketch) {
  const us = sketch.points.map((point) => point.u);
  const vs = sketch.points.map((point) => point.v);
  const spans = [us.length ? Math.max(...us) - Math.min(...us) : 0, vs.length ? Math.max(...vs) - Math.min(...vs) : 0, ...sketch.entities.filter((e) => e.kind === 'circle').map((e) => e.r * 2)];
  const dims = sketch.constraints.filter((c) => isDimension(c) && c.type !== 'angle').map((c) => Math.abs(c.value));
  return Math.max(1, ...spans, ...dims);
}

// ---- Measuring (driven dimensions) ---------------------------------------------------------------------
export function measureDimension(sketch, c) {
  const single = { ...c, driven: false };
  const pm = buildModel({ ...sketch, constraints: [...sketch.constraints.filter((item) => item.type === 'fix'), single] });
  const probe = pm.rows.filter((row) => row.owner === single.id);
  const x = Float64Array.from(pm.values);
  const offsets = probe.map((row) => row.f(x));
  if (!offsets.length) return NaN;
  if (c.type === 'angle') return c.value + offsets[0] * 180 / Math.PI;
  return c.value + offsets[0];
}
// Driven dimensions only measure; their stored value follows the geometry.
function refreshDriven(sketch) {
  for (const c of sketch.constraints) {
    if (!c.driven) continue;
    const base = { ...c, value: c.type === 'angle' ? 90 : 1 };
    const value = measureDimension(sketch, base);
    if (Number.isFinite(value)) c.value = round9(c.type === 'angle' ? mod(value, 360) : Math.abs(value));
  }
}

// The sketch a pointer drag reads the sides of its Tangent lines from (buildModel `before`, changesSide): `sketch`, where the
// drag began and from which every step is solved, with the coordinates of `previous`, the last step of the same drag that was
// accepted (the sketch UI shows it). Read against the step before, a line turned slowly round, past a right angle from where
// it began, carries its circle round with it (no step turns it by a right angle); an end slid past the other end turns the
// line by more than that against the step before (the step that puts the ends together is refused), so it counts as the same
// line, as from where the drag began. Without `previous` (the first step), `sketch` itself.
// A `previous` with every point where it was in `sketch` (the drag's first step) is `sketch`.
// A refused step is not shown, so the step after it is read against the last one accepted, as one move from there: turned by
// more than a right angle across refused steps, the line counts as the same line turned the other way by less, as after one
// fast move. The steps refused while a line turns are those that would put its ends together, or that a line which cannot
// turn (Horizontal, say) cannot follow; across them an end passes the other end, which is meant to count as the same line.
// `moving`: the ids of the points the drag moves (the dragged point, the points a handle places), for turnedLine.
// A sketch with no circle or arc Tangent to a line (sidedTangents) has no side to read, so `previous` can make no difference
// there and `sketch` itself is the reference, without copying it on every pointer move.
const dragStarts = new WeakMap();
export function dragReference(sketch, previous = null, moving = []) {
  if (!previous || !sidedTangents(sketch).length) return sketch;
  const ref = clone(sketch);
  let moved = false;
  for (const p of ref.points) { const q = pointOf(previous, p.id); if (q && (q.u !== p.u || q.v !== p.v)) { p.u = q.u; p.v = q.v; moved = true; } }
  if (!moved) return sketch;
  dragStarts.set(ref, { start: sketch, moving: new Set(moving) });
  return ref;
}

// How many times solveSketch has run (each call, including the ones it makes itself): for tests and profiling.
let solves = 0;
export const solveCount = () => solves;

// Whether a drag from `before` to `written` (the same sketch with the drag's target written: the dragged point, the points a
// handle moves) changes which side of its line, in space, a Tangent circle or arc is on (keptSide): only then can `before`
// make any difference to the drag. A Tangent held at a point (an end shared, or held On the other curve) never reads a side,
// nor one that stores its side; a line of no length where the drag began has none to keep, and one the target makes of no
// length has none to read, which counts as a change. One the target turns square to how it was (an end dragged straight
// above or below the other end of a line that was level) has no side to read either, but does not count as a change: which
// way round such a line ends up is up to the solve, so the drag is solved as before first and that result read (`solved`);
// the side is kept only if it is on the other side there, or if that is refused (`square`: a target square to how the line
// was counts as a change). A step solved square to how the line was is read as no change: the drag is what it was before.
// `solved`: `written` is a step as solved, not the target written (every point of it is where the step put it).
export function changesSide(before, written, { solved = false, square = false } = {}) {
  let at = written;
  if (written.patterns?.length) { at = clone(written); try { synchronizeSketchPatterns(at); } catch { return false; } }
  return sidedTangents(before).some(({ lineId, round }) => {
    const dir = (s) => { const [a, b] = lineCoords(s, lineId); return [b[0] - a[0], b[1] - a[1]]; };
    const d0 = dir(at), framed = dragStarts.has(before);
    const kept = keptSide(dir(before), sideOfLine(before, lineId, round.c), framed ? turnedLine(before, at, lineId, solved) : d0, d0, framed);
    if (!kept) return false;
    if (!kept.read) return square || !kept.square;
    // The side at the target, named against `ref` as the solve reads it there.
    const named = d0[0] * kept.ref[0] + d0[1] * kept.ref[1] < 0 ? -1 : 1;
    return (sideOfLine(at, lineId, round.c) >= 0 ? 1 : -1) * named !== kept.side;
  });
}
// The Tangent constraints of `sketch` that can keep a side of a line through a drag (changesSide), as `{ lineId, round }`
// (`round` the circle or arc entity): a circle or arc Tangent to a line, the Tangent not held at a point (an end shared, or
// held On the other curve) and not storing its side.
function sidedTangents(sketch) {
  const out = [];
  for (const c of sketch.constraints) {
    if (c.type !== 'tangent' || c.side !== undefined || tangentPoint(sketch, c) !== undefined) continue;
    const found = c.entities?.map((id) => lookup(sketch, id));
    if (!found?.every(Boolean)) continue;
    const kinds = found.map((f) => f.kind), round = found.find((f) => f.kind === 'circle' || f.kind === 'arc');
    if (kinds.includes('line') && round) out.push({ lineId: c.entities[kinds.indexOf('line')], round: round.entity });
  }
  return out;
}
// Whether the circle or arc `entityId` has a side of a line to keep through a pointer drag: it is Tangent to a line of some
// length (sidedTangents; one of no length has no side, keptSide). Anything else (an ellipse, a circle with no Tangent, one
// Tangent to another circle, Concentric) has none, and a drag of it is what it is without `drag`.
export function keepsLineSide(sketch, entityId) {
  return sidedTangents(sketch).some(({ lineId, round }) => {
    if (round.id !== entityId) return false;
    const [a, b] = lineCoords(sketch, lineId);
    return hypot(b[0] - a[0], b[1] - a[1]) > MIN_SIZE;
  });
}

// Re-satisfies every constraint starting from the current geometry. `fixed` maps point ids to
// positions that are held. `mobility` maps point ids to how freely they move (default 1).
// Returns { ok, sketch } or { ok: false, code, error }.
// `before`: for a drag, the sketch as it was before the target was written (see buildModel); the circles and arcs Tangent to
// a line stay on the side of it they were on there.
// `holdRadii`: every circle's and ellipse's size is held as it is, as `fixed` holds points (`true`), or every one but those of
// the entities in `except` (`{ except }`, a Set of entity ids).
export function solveSketch(sketch, { fixed = {}, mobility = {}, focus = null, before = null, holdRadii = false } = {}) {
  solves++;
  try { validateSketchPatterns(sketch, { geometry: false }); } catch (e) { return fail('pattern', e.message); }
  const problem = sketch.constraints.map((constraint) => checkConstraint(sketch, constraint)).find(Boolean);
  if (problem) return fail('unsupported', problem);
  const next = clone(sketch);
  const linked = patternRelations(next);
  const held = new Map();
  const fixedIds = fixedSet(next).points;
  for (const [inputId, target] of Object.entries(fixed)) {
    if (!Array.isArray(target) || target.length !== 2 || !target.every(Number.isFinite)) return fail('unsupported', 'The point cannot move there.');
    const relation = linked.points.get(inputId);
    const id = relation ? relation.source : inputId;
    const [u, v] = relation ? inversePatternPoint(relation, target) : target;
    if (held.has(id) && hypot(held.get(id)[0] - u, held.get(id)[1] - v) > SOLVED) return fail('conflict', 'These linked point targets conflict.');
    const point = pointOf(next, id);
    if (!point) return fail('unsupported', GONE);
    if (fixedIds.has(id) && hypot(point.u - u, point.v - v) > SOLVED) return fail('fixed', 'That point is fixed (by Fix or as projected geometry), so it cannot move.');
    point.u = u; point.v = v;
    held.set(id, [u, v]);
  }
  const m = buildModel(next, held, before, holdRadii);
  const x = Float64Array.from(m.values);
  // Sizes are stiffer than positions: a drag moves geometry before it resizes it.
  const weights = new Float64Array(x.length).fill(1);
  for (const ref of m.radiiRefs()) weights[ref] = 0.1;
  // An edit moves the geometry it names first: everything else is held where it is if that is
  // possible, and otherwise moves only as far as it has to.
  if (focus) {
    const near = new Set();
    for (const id of focus) {
      const e = entityOf(next, id);
      if (e) { entityPointIds(e).forEach((p) => near.add(p)); near.add(id); } else near.add(id);
    }
    const hold = {};
    for (const point of sketch.points) if (!near.has(point.id) && !linked.points.has(point.id) && !fixedIds.has(point.id) && !held.has(point.id)) hold[point.id] = [point.u, point.v];
    if (Object.keys(hold).length) {
      const first = solveSketch(sketch, { fixed: { ...fixed, ...hold }, mobility, before, holdRadii });
      if (first.ok) return first;
    }
    for (let k = 0; k < x.length; k++) if (!near.has(m.owner[k])) weights[k] *= 0.001;
  }
  for (const [id, w] of Object.entries(mobility)) { const ref = m.pointRef(id); if (ref?.i !== undefined) { weights[ref.i] = w; weights[ref.i + 1] = w; } }
  const { groups, constant } = blocks(m.rows, x.length);
  const reach = extent(next);
  for (const row of constant) if (Math.abs(row.f(x)) > SOLVED) return fail('conflict', conflictMessage(next, [row.owner].filter(Boolean)), { conflicts: [row.owner].filter(Boolean) });
  for (const rows of groups) {
    if (maxAbs(rows.map((row) => row.f(x))) < TARGET) continue;
    const r = minimize(rows, x, (k) => weights[k], reach);
    if (maxAbs(r) > SOLVED) {
      const owners = [...new Set(rows.filter((row, i) => Math.abs(r[i]) > SOLVED * 0.1 && row.owner).map((row) => row.owner))];
      write(next, m, x);
      return fail('conflict', 'These constraints conflict with each other or with the dimensions already set, so nothing was changed.', { conflicts: owners, attempt: next });
    }
  }
  write(next, m, x);
  for (const entity of next.entities) {
    if (entity.kind === 'point' || entity.kind === 'spline' || entity.kind === 'text') continue;
    const at = (id) => pointOf(next, id);
    if (entity.kind === 'ellipse' || entity.kind === 'ellipseArc') {
      if (!(hypot(at(entity.c).u - at(entity.m).u, at(entity.c).v - at(entity.m).v) > MIN_SIZE) || !(entity.r > MIN_SIZE)) return fail('conflict', 'That would shrink an ellipse to nothing, so it was refused.');
      if (entity.kind === 'ellipseArc' && hypot(at(entity.s).u - at(entity.e).u, at(entity.s).v - at(entity.e).v) <= MIN_SIZE) return fail('conflict', 'That would close an ellipse arc up to nothing, so it was refused.');
      continue;
    }
    const tiny = entity.kind === 'line' ? hypot(at(entity.a).u - at(entity.b).u, at(entity.a).v - at(entity.b).v) :
      entity.kind === 'circle' ? entity.r : hypot(at(entity.c).u - at(entity.s).u, at(entity.c).v - at(entity.s).v);
    if (!(tiny > MIN_SIZE)) return fail('conflict', 'That would shrink a line, circle or arc to nothing, so it was refused.');
  }
  for (const entity of next.entities) {
    if (entity.kind !== 'spline') continue;
    const fit = entity.points.map((id) => pointOf(next, id));
    for (let i = 0; i + 1 < fit.length + (entity.closed ? 1 : 0); i++) {
      const a = fit[i], b = fit[(i + 1) % fit.length];
      if (hypot(a.u - b.u, a.v - b.v) <= MIN_SIZE) return fail('conflict', 'That would put two fit points of a spline in the same place, so it was refused.');
    }
  }
  try { synchronizeSketchPatterns(next); validateSketchPatterns(next); } catch (e) { return fail('pattern', e.message); }
  refreshDriven(next);
  settleTangentKinds(next);
  return { ok: true, sketch: next };
}
function write(next, m, x) {
  next.points.forEach((point) => {
    const ref = m.pointRef(point.id);
    if (!ref) return;
    const position = m.P(x, ref);
    point.u = round9(position[0]); point.v = round9(position[1]);
  });
  next.entities.forEach((entity) => {
    if (!['circle', 'ellipse', 'ellipseArc'].includes(entity.kind)) return;
    const ref = m.radiusRef(entity.id);
    if (ref) entity.r = round9(m.R(x, ref));
  });
}

// ---- Redundancy and freedom (sparse elimination with the row combination tracked) -----------------
function eliminate(J, owners) {
  const pivots = new Map(); // column -> { row: Map, comb: Map, order }
  const order = [];
  const dependent = [];
  J.forEach((jrow, index) => {
    const norm = Math.hypot(...jrow.vals);
    if (!(norm > 1e-12)) { dependent.push({ index, comb: new Map([[index, 1]]), zero: true }); return; }
    const row = new Map();
    jrow.vars.forEach((k, j) => { if (jrow.vals[j] !== 0) row.set(k, (row.get(k) ?? 0) + jrow.vals[j] / norm); });
    const comb = new Map([[index, 1 / norm]]);
    for (;;) {
      let best = null;
      for (const key of row.keys()) { const p = pivots.get(key); if (p && (!best || p.order < best.order)) best = p; }
      if (!best) break;
      const factor = row.get(best.col) / best.row.get(best.col);
      for (const [k, v] of best.row) { const value = (row.get(k) ?? 0) - factor * v; if (Math.abs(value) < 1e-15) row.delete(k); else row.set(k, value); }
      row.delete(best.col);
      for (const [k, v] of best.comb) comb.set(k, (comb.get(k) ?? 0) - factor * v);
    }
    let col = null, top = 0;
    for (const [k, v] of row) if (Math.abs(v) > top) { top = Math.abs(v); col = k; }
    if (top > RANK) { const entry = { col, row, comb, order: order.length }; pivots.set(col, entry); order.push(entry); }
    else dependent.push({ index, comb });
  });
  void owners;
  return { pivots, order, dependent };
}

// Constraint ids (other than `except`) a dependent combination is made of.
const involved = (comb, rows, except) => [...new Set([...comb].filter(([, v]) => Math.abs(v) > 1e-9).map(([i]) => rows[i].owner).filter((id) => id && id !== except))];

function describe(sketch, id) {
  const c = sketch.constraints.find((item) => item.id === id);
  if (!c) return id;
  const unit = c.type === 'angle' ? '°' : ' mm';
  return `${NAMES[c.type] ?? c.type}${isDimension(c) ? ` ${Number(c.value.toFixed(4))}${unit}` : ''} (${c.id})`;
}
function conflictMessage(sketch, ids) {
  if (!ids.length) return 'These constraints conflict with each other or with the dimensions already set, so nothing was changed.';
  const list = ids.slice(0, 4).map((id) => describe(sketch, id)).join(', ');
  return `Over-constrained: this conflicts with ${list}${ids.length > 4 ? ` and ${ids.length - 4} more` : ''}. Nothing was changed.`;
}

// Is constraint `id` redundant (its rows depend on the other rows) at this geometry? Returns the ids it depends on, or null.
function redundancy(sketch, id) {
  const m = buildModel(sketch);
  const x = Float64Array.from(m.values);
  const own = m.rows.filter((row) => row.owner === id);
  if (!own.length) return null;
  const vars = new Set(own.flatMap((row) => row.vars));
  // Only rows connected to the new constraint's variables matter.
  const { groups } = blocks(m.rows, x.length);
  const related = groups.filter((rows) => rows.some((row) => row.vars.some((k) => vars.has(k)))).flat();
  const others = related.filter((row) => row.owner !== id);
  const ordered = [...others, ...own];
  const J = jacobian(ordered, x);
  const { dependent } = eliminate(J, ordered.map((row) => row.owner));
  const mine = dependent.filter((d) => ordered[d.index].owner === id);
  if (!mine.length) return null;
  const ids = new Set();
  for (const d of mine) involved(d.comb, ordered, id).forEach((other) => ids.add(other));
  return [...ids];
}

// Freedom of every variable: { dof, points: Map id -> determined?, radii: Map entity id -> determined? }.
function freedom(sketch) {
  const m = buildModel(sketch);
  const x = Float64Array.from(m.values);
  const J = jacobian(m.rows, x);
  const { pivots, order } = eliminate(J, m.rows.map((row) => row.owner));
  // Back-substitute so each pivot row mentions only its own pivot and free variables.
  for (let k = order.length - 1; k >= 0; k--) {
    const entry = order[k];
    for (let later = k + 1; later < order.length; later++) {
      const other = order[later];
      const value = entry.row.get(other.col);
      if (value === undefined) continue;
      const factor = value / other.row.get(other.col);
      for (const [c, v] of other.row) { const next = (entry.row.get(c) ?? 0) - factor * v; if (Math.abs(next) < 1e-13) entry.row.delete(c); else entry.row.set(c, next); }
      entry.row.delete(other.col);
    }
  }
  const determined = new Uint8Array(x.length);
  for (const entry of order) {
    const pivot = Math.abs(entry.row.get(entry.col));
    let free = false;
    for (const [c, v] of entry.row) if (c !== entry.col && !pivots.has(c) && Math.abs(v) > 1e-7 * pivot) { free = true; break; }
    if (!free) determined[entry.col] = 1;
  }
  return { dof: x.length - order.length, model: m, determined };
}

// Fully constrained state: { dof, fully, entities: Set of determined entity ids, points: Set of determined point ids }.
const statusCache = new Map();
export function constraintStatus(sketch) {
  const key = JSON.stringify([sketch.points, sketch.entities, sketch.constraints, sketch.patterns ?? null]);
  if (statusCache.has(key)) return statusCache.get(key);
  let result;
  try {
    const { dof, model, determined } = freedom(sketch);
    const pointDone = (id) => { const ref = model.pointRef(id); if (!ref) return false; if (ref.p) return true; const vars = ref.i !== undefined ? [ref.i, ref.i + 1] : varsOf(ref); return vars.every((k) => determined[k]); };
    const varsOf = (ref) => (ref.i !== undefined ? [ref.i, ref.i + 1] : ref.source ? varsOf(ref.source) : []);
    const points = new Set(sketch.points.filter((p) => pointDone(p.id)).map((p) => p.id));
    const radiusDone = (id) => { const ref = model.radiusRef(id); return !ref || ref.i === undefined || determined[ref.i] === 1; };
    const entities = new Set(sketch.entities.filter((e) => entityPointIds(e).every((id) => points.has(id)) && radiusDone(e.id)).map((e) => e.id));
    // A text is placed by its baseline: it is fully constrained when its baseline is.
    for (const e of sketch.entities) if (e.kind === 'text' && !entities.has(e.line)) entities.delete(e.id);
    result = { dof, fully: dof === 0 && sketch.entities.length > 0, entities, points };
  } catch { result = { dof: NaN, fully: false, entities: new Set(), points: new Set() }; }
  if (statusCache.size > 50) statusCache.clear();
  statusCache.set(key, result);
  return result;
}

const valueProblem = (value) => (Number.isFinite(value) && value > 0 ? null : 'A dimension must be greater than zero.');

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
function duplicate(sketch, constraint) {
  const key = (item) => {
    const { id, value, label, driven, sense, flip, internal, signs, ...rest } = item;
    void id; void value; void label; void driven; void sense; void flip; void internal; void signs;
    if (rest.points) rest.points = [...rest.points].sort();
    if (rest.lines) rest.lines = [...rest.lines].sort();
    if (rest.entities && rest.type !== 'offset') rest.entities = [...rest.entities].sort();
    if (rest.pairs) rest.pairs = rest.pairs.map((pair) => [...pair].sort()).sort();
    return rest;
  };
  const wanted = key(constraint);
  const sameTarget = (item) => {
    if (['length', 'radius', 'diameter', 'arcLength'].includes(constraint.type)) return same({ line: item.line, entity: item.entity, axis: item.axis }, { line: constraint.line, entity: constraint.entity, axis: constraint.axis });
    return same(key(item), wanted);
  };
  const family = (type) => (['radius', 'diameter'].includes(type) ? 'round' : type);
  return sketch.constraints.find((item) => family(item.type) === family(constraint.type) && sameTarget(item));
}

// Do two circles / arcs touch inside one another rather than outside, by their geometry (the nearer of the two)? null when
// they are not two circles / arcs.
function touchesInside(sketch, ids) {
  const [a, b] = ids.map((id) => entityOf(sketch, id));
  if (!ROUND.has(a?.kind) || !ROUND.has(b?.kind)) return null;
  const centre = (e) => { const p = pointOf(sketch, e.c); return [p.u, p.v]; };
  const radius = (e) => (e.kind === 'circle' ? e.r : hypot(pointOf(sketch, e.s).u - pointOf(sketch, e.c).u, pointOf(sketch, e.s).v - pointOf(sketch, e.c).v));
  const d = hypot(centre(a)[0] - centre(b)[0], centre(a)[1] - centre(b)[1]);
  return Math.abs(d - Math.abs(radius(a) - radius(b))) < Math.abs(d - (radius(a) + radius(b)));
}

// Two circles / arcs Tangent where they touch at a known point (tangentPoint): the rows are written at that point and never
// read the stored kind, so the geometry decides whether they touch inside or outside, and a drag can change that with every
// row still holding. Sets each such Tangent's kind (`internal`) to the one the geometry has, so that it is the kind the
// Tangent holds on its own if that point is let go (the On curve deleted). Changes the given sketch in place, only those
// flags and never its geometry; a Tangent written as a distance is left alone, as there the stored kind is the constraint.
// An older build reads a sketch either way the same: the rows at the point ignore the flag.
export function settleTangentKinds(sketch) {
  for (const c of sketch.constraints) {
    if (c.type !== 'tangent' || tangentPoint(sketch, c) === undefined) continue;
    const inside = touchesInside(sketch, c.entities);
    if (inside === true) c.internal = true;
    else if (inside === false) delete c.internal;
  }
  return sketch;
}

// Fills in what a new constraint needs from the current geometry (tangent side, angle sense, pairs).
function prepare(sketch, constraint) {
  const c = clone(constraint);
  if (c.type === 'tangent' && c.internal === undefined && touchesInside(sketch, c.entities)) c.internal = true;
  if (c.type === 'angle' && c.sense === undefined) {
    const [d1, d2] = c.lines.map((id) => {
      if (id === X_AXIS) return [1, 0];
      if (id === Y_AXIS) return [0, 1];
      const e = entityOf(sketch, id), a = pointOf(sketch, e.a), b = pointOf(sketch, e.b);
      return [b.u - a.u, b.v - a.v];
    });
    const v2 = c.flip ? d2.map((v) => -v) : d2;
    const theta = Math.atan2(d1[0] * v2[1] - d1[1] * v2[0], d1[0] * v2[0] + d1[1] * v2[1]);
    c.sense = theta >= 0 ? 1 : -1;
    if (c.value === undefined || c.driven) c.value = Math.abs(theta) * 180 / Math.PI;
  }
  if (c.type === 'symmetric' && c.entities && !c.pairs) {
    const [a, b] = c.entities.map((id) => entityOf(sketch, id));
    if (a && b && a.kind === b.kind) {
      if (a.kind === 'line') {
        const line = lineCoords(sketch, c.line);
        const mirrored = (id) => { const p = pointOf(sketch, id); return reflect(line, [p.u, p.v]); };
        const gap = (p, q) => { const m = mirrored(p), r = pointOf(sketch, q); return hypot(m[0] - r.u, m[1] - r.v); };
        c.pairs = gap(a.a, b.a) + gap(a.b, b.b) <= gap(a.a, b.b) + gap(a.b, b.a) ? [[a.a, b.a], [a.b, b.b]] : [[a.a, b.b], [a.b, b.a]];
      } else if (a.kind === 'arc') c.pairs = a.ccw === b.ccw ? [[a.c, b.c], [a.s, b.e], [a.e, b.s]] : [[a.c, b.c], [a.s, b.s], [a.e, b.e]];
      else if (a.kind === 'ellipse') c.pairs = [[a.c, b.c], [a.m, b.m]];
      else if (a.kind === 'point') c.pairs = [[a.p, b.p]];
      else c.pairs = [[a.c, b.c]];
      c.pairs = c.pairs.filter(([p, q]) => p !== q);
    }
  }
  if (isDimension(c) && c.driven) c.value = c.value ?? 1;
  return c;
}
function lineCoords(sketch, id) {
  if (id === X_AXIS) return [[0, 0], [1, 0]];
  if (id === Y_AXIS) return [[0, 0], [0, 1]];
  const e = entityOf(sketch, id);
  return [e.a, e.b].map((p) => { const q = pointOf(sketch, p); return [q.u, q.v]; });
}
function reflect([a, b], p) {
  const d = [b[0] - a[0], b[1] - a[1]], l = hypot(...d), u = [d[0] / l, d[1] / l];
  const t = (p[0] - a[0]) * u[0] + (p[1] - a[1]) * u[1];
  const foot = [a[0] + u[0] * t, a[1] + u[1] * t];
  return [2 * foot[0] - p[0], 2 * foot[1] - p[1]];
}

// Adds a constraint and re-solves. The input sketch is never changed. A driving dimension or
// constraint that would over-constrain the sketch is refused, naming what it conflicts with; a
// dimension refused that way can be added as a driven (reference) dimension instead (`canDrive`).
export function addConstraint(sketch, constraint) {
  const problem = checkConstraint(sketch, { value: 1, ...constraint, ...(constraint.type === 'angle' ? { sense: constraint.sense ?? 1, value: constraint.value ?? 90 } : {}) });
  if (problem) return fail('unsupported', problem);
  if (isDimension(constraint) && !constraint.driven && constraint.type !== 'angle') {
    const bad = valueProblem(constraint.value);
    if (bad) return fail('unsupported', bad);
  }
  const existing = duplicate(sketch, constraint);
  if (existing) return { ...fail('duplicate', isDimension(constraint) ? 'That is already dimensioned; edit its value instead.' : 'That constraint is already applied.'), existing: existing.id };
  const next = clone(sketch);
  const added = { ...prepare(next, constraint), id: allocate(next, 'c') };
  if (!added.driven) delete added.driven;
  next.constraints.push(added);
  if (added.driven) {
    refreshDriven(next);
    return { ok: true, sketch: next, constraint: added.id };
  }
  const canDrive = isDimension(added);
  const result = solveSketch(next, { focus: constraintTargets(added) });
  if (!result.ok) {
    if (result.code !== 'conflict') return result;
    // Name what it conflicts with: the rows it depends on at the least-squares geometry.
    const ids = (result.conflicts ?? []).filter((id) => id !== added.id);
    let named = ids;
    try { const deps = redundancy(result.attempt ?? next, added.id); if (deps?.length) named = [...new Set([...deps, ...ids])]; } catch { /* keep the residual owners */ }
    return fail('conflict', conflictMessage(next, named), { conflicts: named, ...(canDrive ? { canDrive } : {}) });
  }
  const deps = redundancy(result.sketch, added.id);
  if (deps) {
    const message = deps.length ? conflictMessage(result.sketch, deps).replace('this conflicts with', 'this is already determined by') : 'Over-constrained: what it relates is already fixed. Nothing was changed.';
    return fail('redundant', message, { conflicts: deps, ...(canDrive ? { canDrive } : {}) });
  }
  // Two circles / arcs touching at an end held On curve (or a shared end): tangency is written at that point, so the solve,
  // not the geometry before it, decides whether they touch inside or outside; solveSketch stored the kind it reached
  // (settleTangentKinds). Elsewhere the rows hold the stored kind already.
  return { ...result, constraint: added.id };
}

// The geometry a constraint names (what its solve should move first).
const constraintTargets = (c) => c.type === 'offset' ? c.entities.filter((_, i) => i % 2) : [c.line, c.entity, ...(c.lines ?? []), ...(c.entities ?? []), ...(c.points ?? []), ...(c.pairs ?? []).flat()].filter((id) => typeof id === 'string' && !isReference(id));

// Changes a dimension's value and re-solves.
export function setDimension(sketch, id, value) {
  const constraint = sketch.constraints.find((item) => item.id === id);
  if (!constraint || !DIMENSION_TYPES.includes(constraint.type)) return fail('unsupported', 'That dimension no longer exists.');
  if (constraint.driven) return fail('driven', 'That is a driven (reference) dimension: it only measures. Make it driving to set its value.');
  const bad = constraint.type === 'angle' ? (Number.isFinite(value) && value > 0 && value < 360 ? null : 'An angle must be between 0 and 360 degrees.') : valueProblem(value);
  if (bad) return fail('unsupported', bad);
  const next = clone(sketch);
  next.constraints.find((item) => item.id === id).value = value;
  const result = solveSketch(next, { focus: constraintTargets(constraint) });
  return result.ok ? result : { ...result, error: result.code === 'conflict' ? 'That value conflicts with the other constraints or dimensions, so nothing was changed.' : result.error };
}

// Driving <-> driven. Making a dimension driving re-checks it like a new one.
export function setDriven(sketch, id, driven) {
  const constraint = sketch.constraints.find((item) => item.id === id);
  if (!constraint || !isDimension(constraint)) return fail('unsupported', 'That dimension no longer exists.');
  const next = clone(sketch);
  const target = next.constraints.find((item) => item.id === id);
  if (driven) { target.driven = true; refreshDriven(next); return { ok: true, sketch: next }; }
  const without = clone(next);
  without.constraints = without.constraints.filter((item) => item.id !== id);
  const { id: _, driven: __, ...spec } = target;
  void _; void __;
  const added = addConstraint(without, spec);
  if (!added.ok) return added;
  // Keep the id and position of the dimension.
  const made = added.sketch.constraints.find((item) => item.id === added.constraint);
  made.id = id;
  added.sketch.constraints = added.sketch.constraints.filter((item) => item !== made);
  const index = sketch.constraints.findIndex((item) => item.id === id);
  added.sketch.constraints.splice(index, 0, made);
  return { ok: true, sketch: added.sketch };
}

// Moves a point to `target` and lets everything constrained to it follow. When constraints do not
// let it reach the target, it goes as near as they allow (the rest of the sketch still keeps every
// constraint); fixed and projected points do not move.
// `drag`: the drag is a pointer drag (the sketch UI, through editHandle), `sketch` being where it began: a circle or arc
// Tangent to a line then keeps its side of the line (below). Without it (a typed or programmatic move) the side is read with
// the target written, as it always was.
// `previous`: with `drag`, the last step of the same drag that was accepted; the sides are read from it (dragReference).
export function dragPoint(sketch, pointId, target, { drag = false, previous = null } = {}) {
  if (!pointOf(sketch, pointId)) return fail('unsupported', GONE);
  if (!target.every(Number.isFinite)) return fail('unsupported', 'The point cannot move there.');
  if (fixedSet(sketch).points.has(pointId)) return fail('fixed', 'That point is fixed (by Fix or as projected geometry), so it cannot be dragged.');
  const linked = patternRelations(sketch).points.get(pointId);
  const id = linked ? linked.source : pointId;
  const [u, v] = linked ? inversePatternPoint(linked, target) : target;
  const moved = () => { const next = clone(sketch); Object.assign(pointOf(next, id), { u, v }); return next; };
  const gap = (s) => hypot(pointOf(s, pointId).u - target[0], pointOf(s, pointId).v - target[1]);
  // The hard path holds the point at the target. Where that cannot be solved, the fallback writes the target and lets the
  // point give way (it moves a thousand times less freely than the rest).
  // With `before` (keeping the side, below) the fallback is preceded by the point moved alone, the rest of the sketch held
  // where it is (every other point and every size), taken if that brings the point nearer the target: from a target far
  // from anywhere the point can be on its side, the fallback has the rest of the sketch give way instead and can collapse it
  // (a Horizontal line Tangent to a fixed circle, its end dragged to the far side of the circle, has its other end slide
  // into or past the dragged end). The size of a circle whose centre the point is, is its own and is not held, as the
  // fallback does not hold it: held, a circle of free size would slide along a line it cannot cross from some targets and
  // cross it from others, by whether sliding happened to bring its centre nearer the target, and only where the sketch had
  // some other point to hold.
  const own = { except: new Set(sketch.entities.filter((e) => 'r' in e && e.c === id).map((e) => e.id)) };
  const attempt = (before) => {
    const hard = solveSketch(sketch, { fixed: { [pointId]: target }, before });
    if (hard.ok || hard.code !== 'conflict') return hard;
    if (before) {
      const hold = {}, fixedIds = fixedSet(sketch).points, copies = patternRelations(sketch).points;
      for (const p of sketch.points) if (p.id !== id && !fixedIds.has(p.id) && !copies.has(p.id)) hold[p.id] = [p.u, p.v];
      const alone = Object.keys(hold).length ? solveSketch(moved(), { fixed: hold, mobility: { [id]: 1e-3 }, before, holdRadii: own }) : null;
      if (alone?.ok && gap(alone.sketch) < gap(sketch) - SOLVED) return nearest(alone, hold, before);
    }
    return solveSketch(moved(), { mobility: { [id]: 1e-3 }, before });
  };
  // The point moved alone comes to rest on what it can reach, but not at the point of it nearest the target. Where it is an
  // end of a line Tangent to a circle or arc, the rest held, that line can only turn about its other end, and with the line
  // where it came to rest its end can slide along it: the end is put at the point of that line nearest the target, which
  // is taken if every constraint holds there (one more solve, with everything held).
  const nearest = (alone, hold, before) => {
    for (const c of sketch.constraints) {
      if (c.type !== 'tangent' || tangentPoint(sketch, c) !== undefined) continue;
      const e = c.entities.map((eid) => entityOf(sketch, eid)).find((f) => f?.kind === 'line' && (f.a === id || f.b === id));
      if (!e) continue;
      const o = pointOf(alone.sketch, e.a === id ? e.b : e.a), q = pointOf(alone.sketch, id), d = [q.u - o.u, q.v - o.v], dd = d[0] * d[0] + d[1] * d[1];
      if (!(dd > MIN_SIZE * MIN_SIZE)) continue;
      const t = ((u - o.u) * d[0] + (v - o.v) * d[1]) / dd, at = [o.u + d[0] * t, o.v + d[1] * t];
      const slid = solveSketch(alone.sketch, { fixed: { ...hold, [id]: at }, before, holdRadii: own });
      return slid.ok && gap(slid.sketch) < gap(alone.sketch) - SOLVED ? slid : alone;
    }
    return alone;
  };
  // A circle or arc Tangent to a line keeps the side of it, in space, that it was on before this step (see buildModel
  // `before`). Where the target written would put one on its other side, the drag is tried that way first; where the side
  // cannot be kept (a circle of free size against a line that cannot move, its centre taken across the line), the drag is
  // what it was before drags kept the side: the side is read with the target written, and the circle comes out on the other
  // side rather than the drag being refused.
  if (!drag) return attempt(null);
  const ref = dragReference(sketch, previous, [pointId, id]);
  if (changesSide(ref, moved())) {
    const kept = attempt(ref);
    return kept.ok ? kept : attempt(null);
  }
  // Elsewhere the drag is what it always was, solve for solve, unless that drag itself puts one on its other side (a line
  // turned end for end by the solve: a Horizontal line under a fixed circle, its end dragged past the other end and up, put
  // above the circle), or is refused where the target turns a line square to how it was: then the side is kept if it can be.
  const plain = attempt(null);
  if (plain.ok ? !changesSide(ref, plain.sketch, { solved: true }) : !changesSide(ref, moved(), { square: true })) return plain;
  const kept = attempt(ref);
  return kept.ok ? kept : plain;
}

// `before`: as for solveSketch, the circles and arcs Tangent to a line are measured on the side of it they were on there.
export function constraintResidual(sketch, { before = null } = {}) {
  const m = buildModel(sketch, new Map(), before);
  const x = Float64Array.from(m.values);
  return maxAbs(m.rows.map((row) => row.f(x)));
}

// Variables minus the rank of the constraints: what can still move, rigid motion included.
export function degreesOfFreedom(sketch) {
  return freedom(sketch).dof;
}

// Full validation of a stored sketch: its structure, every constraint's pairing and (so that a
// stale or hand-edited sketch can never be presented as solved) that all constraints still hold.
export function validateSketch(sketch) {
  validateSketchStructure(sketch);
  for (const constraint of sketch.constraints) {
    const problem = checkConstraint(sketch, constraint);
    if (problem) throw new Error(problem);
  }
  const residual = constraintResidual(sketch);
  if (!(residual <= 1e-5)) throw new Error('The sketch constraints are not satisfied by its geometry.');
}
