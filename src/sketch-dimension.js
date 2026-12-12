// Fusion's single Sketch Dimension tool and the constraint tools, as pure functions of the picks.
//
// A pick is { id, at } where id is a sketch point or entity id (or '@origin', '@x', '@y') and `at`
// the plane position clicked. dimensionFor() turns one or two picks and the label position into a
// dimension: a line gives its length (horizontal or vertical instead when the label is dragged
// beside it, as in Fusion), a circle its diameter, an arc its radius, an ellipse the radius of the
// axis nearest the pick; two points a distance (aligned, horizontal or vertical by where the label
// is), a point and a line their distance, two parallel lines their distance and two other lines the
// angle between them in the sector the label is in; circles and arcs stand for their centres in
// distances. constraintFor() maps picks to each constraint kind. Pure maths, no DOM.
import { coordinates, curveOf, entityOf, entityPointIds, isDimension, ORIGIN, pointOf, X_AXIS, Y_AXIS } from './sketch-model.js';
import { arcMiddle, arcSpan, distance } from './sketch-geometry.js';
import { ellipseFrame } from './sketch-curves.js';
import { measureDimension } from './sketch-solver.js';

const sub = (a, b) => [a[0] - b[0], a[1] - b[1]];
const add = (a, b) => [a[0] + b[0], a[1] + b[1]];
const scale = (a, k) => [a[0] * k, a[1] * k];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1];
const cross = (a, b) => a[0] * b[1] - a[1] * b[0];
const unit = (a) => { const l = Math.hypot(...a) || 1; return [a[0] / l, a[1] / l]; };

export function kindOf(sketch, id) {
  if (id === ORIGIN) return 'point';
  if (id === X_AXIS || id === Y_AXIS) return 'line';
  if (pointOf(sketch, id)) return 'point';
  return entityOf(sketch, id)?.kind ?? null;
}
export const pointAt = (sketch, id) => (id === ORIGIN ? [0, 0] : coordinates(sketch, id));
export function lineEnds(sketch, id, reach = 50) {
  if (id === X_AXIS) return [[-reach, 0], [reach, 0]];
  if (id === Y_AXIS) return [[0, -reach], [0, reach]];
  const e = entityOf(sketch, id);
  return [coordinates(sketch, e.a), coordinates(sketch, e.b)];
}
const centreId = (sketch, id) => entityOf(sketch, id).c;
const ROUND = ['circle', 'arc'];

// The orientation of a two-point distance from where its label is (Fusion's behaviour).
export function orientFor(p, q, label) {
  const lo = [Math.min(p[0], q[0]), Math.min(p[1], q[1])], hi = [Math.max(p[0], q[0]), Math.max(p[1], q[1])];
  const insideU = label[0] >= lo[0] && label[0] <= hi[0], insideV = label[1] >= lo[1] && label[1] <= hi[1];
  if (Math.abs(p[1] - q[1]) < 1e-9 || Math.abs(p[0] - q[0]) < 1e-9) return 'aligned';
  if (insideU && !insideV) return 'horizontal';
  if (insideV && !insideU) return 'vertical';
  return 'aligned';
}

// { spec, value } for one or two picks and a label position, or { error }.
export function dimensionFor(sketch, picks, label) {
  const kinds = picks.map((pick) => kindOf(sketch, pick.id));
  if (!picks.length || kinds.some((kind) => !kind)) return { error: 'Pick a line, circle, arc, ellipse, point or two of them to dimension.' };
  const done = (spec) => { const value = measureDimension(sketch, { value: spec.type === 'angle' ? 90 : 1, ...spec }); return Number.isFinite(value) ? { spec, value: spec.type === 'angle' ? ((value % 360) + 360) % 360 : Math.abs(value) } : { error: 'That cannot be measured.' }; };
  if (picks.length === 1) {
    const [{ id, at }] = picks;
    const kind = kinds[0];
    if (kind === 'line' && !id.startsWith('@')) {
      const [a, b] = lineEnds(sketch, id);
      const orient = label ? orientFor(a, b, label) : 'aligned';
      const e = entityOf(sketch, id);
      return orient === 'aligned' ? done({ type: 'length', line: id }) : done({ type: 'distance', points: [e.a, e.b], orient });
    }
    if (kind === 'circle') return done({ type: 'diameter', entity: id });
    if (kind === 'arc') return done({ type: 'radius', entity: id });
    if (kind === 'ellipse' || kind === 'ellipseArc') {
      const f = ellipseFrame(curveOf(sketch, entityOf(sketch, id)));
      const d = at ? sub(at, f.c) : f.x;
      return done({ type: 'radius', entity: id, axis: Math.abs(dot(d, f.x)) / f.a >= Math.abs(dot(d, f.y)) / f.b ? 1 : 2 });
    }
    return { error: kind === 'point' ? 'Pick a second point or a line to measure from this point.' : 'A spline has no dimension of its own: dimension its fit points.' };
  }
  const [first, second] = picks;
  if (first.id === second.id) return { error: 'Pick two different items.' };
  // Circles and arcs stand for their centres; ellipses too.
  const asPoint = (pick, kind) => (kind === 'point' ? pick.id : [...ROUND, 'ellipse', 'ellipseArc'].includes(kind) ? centreId(sketch, pick.id) : null);
  const [k1, k2] = kinds;
  if (k1 === 'line' && k2 === 'line') {
    const [d1, d2] = [first, second].map((pick) => { const [a, b] = lineEnds(sketch, pick.id); return sub(b, a); });
    const sine = Math.abs(cross(unit(d1), unit(d2)));
    if (sine < 1e-6) return done({ type: 'distance', lines: [first.id, second.id] });
    // The sector of the label about the intersection chooses which angle is measured: of the four sectors the two lines (or
    // their extensions) make, the one between the half-lines ±d1 and ±d2 whose positive combination is the label's direction
    // (toward = a d1 + b d2: the signs of a and b), as the drawing dimension tool does (drawing-measure.js). The signs of the
    // dot products with d1 and d2 tell the sector only where the lines are square. A label on a line counts as in the sector
    // on the side of the other line's direction; one on the intersection (no direction) or none at all, the sector of d1 + d2.
    // Stored as before: `flip` where the signs differ, `sense` the turn from d1 to the other half-line.
    const [a1, b1] = lineEnds(sketch, first.id), [a2, b2] = lineEnds(sketch, second.id);
    const x = intersect(a1, b1, a2, b2) ?? a1;
    const toward = label ? sub(label, x) : add(unit(d1), unit(d2));
    const [s1, s2] = sectorSigns(toward, d1, d2);
    const v1 = scale(d1, s1), v2 = scale(d2, s2);
    const theta = Math.atan2(cross(v1, v2), dot(v1, v2));
    const spec = { type: 'angle', lines: [first.id, second.id], ...(s1 !== s2 ? { flip: true } : {}), sense: theta >= 0 ? 1 : -1 };
    return done(spec);
  }
  const lineIndex = k1 === 'line' ? 0 : k2 === 'line' ? 1 : -1;
  if (lineIndex >= 0) {
    const other = lineIndex ? first : second, otherKind = lineIndex ? k1 : k2;
    const point = asPoint(other, otherKind);
    if (!point) return { error: 'Measure a line to a point, a circle centre or another line.' };
    return done({ type: 'distance', points: [point], line: picks[lineIndex].id });
  }
  const p = asPoint(first, k1), q = asPoint(second, k2);
  if (!p || !q) return { error: 'A spline cannot be dimensioned to: dimension its fit points.' };
  if (p === q) return { error: 'These share a centre: their distance is zero.' };
  const orient = label ? orientFor(pointAt(sketch, p), pointAt(sketch, q), label) : 'aligned';
  return done({ type: 'distance', points: [p, q], ...(orient !== 'aligned' ? { orient } : {}) });
}
// The signs along d1 and d2 of the sector `toward` is in (toward = a d1 + b d2; a or b of 0 counts as positive).
function sectorSigns(toward, d1, d2) {
  const den = cross(d1, d2);
  return [cross(toward, d2) / den >= 0 ? 1 : -1, cross(d1, toward) / den >= 0 ? 1 : -1];
}
function intersect(a, b, c, d) {
  const r = sub(b, a), s = sub(d, c), den = cross(r, s);
  if (Math.abs(den) < 1e-12) return null;
  const t = cross(sub(c, a), s) / den;
  return add(a, scale(r, t));
}

// Where a dimension's numbers sit by default (plane coordinates), and what it measures, for drawing.
export function dimensionGeometry(sketch, c) {
  const reach = 30;
  try {
    if (c.type === 'length' || (c.type === 'distance' && c.points?.length === 2)) {
      const [p, q] = c.type === 'length' ? lineEnds(sketch, c.line) : c.points.map((id) => pointAt(sketch, id));
      const orient = c.type === 'length' ? 'aligned' : c.orient ?? 'aligned';
      const dir = orient === 'horizontal' ? [1, 0] : orient === 'vertical' ? [0, 1] : unit(sub(q, p));
      const normal = [-dir[1], dir[0]];
      const span = Math.max(distance(p, q), 1);
      const anchor = scale(add(p, q), 0.5);
      return { kind: 'linear', p, q, dir, anchor, offset: scale(normal, Math.min(10, span * 0.25) + 3) };
    }
    if (c.type === 'distance' && c.line !== undefined) {
      const p = pointAt(sketch, c.points[0]);
      const [a, b] = lineEnds(sketch, c.line, reach);
      const d = unit(sub(b, a));
      const foot = add(a, scale(d, dot(sub(p, a), d)));
      const dir = unit(sub(p, foot));
      return { kind: 'linear', p: foot, q: p, dir, anchor: scale(add(p, foot), 0.5), offset: scale(d, 6) };
    }
    if (c.type === 'distance' && c.lines) {
      const [a1, b1] = lineEnds(sketch, c.lines[0]), [a2, b2] = lineEnds(sketch, c.lines[1]);
      const d = unit(sub(b1, a1));
      const m2 = scale(add(a2, b2), 0.5);
      const foot = add(a1, scale(d, dot(sub(m2, a1), d)));
      return { kind: 'linear', p: foot, q: m2, dir: unit(sub(m2, foot)), anchor: scale(add(foot, m2), 0.5), offset: scale(d, 6) };
    }
    if (c.type === 'radius' || c.type === 'diameter') {
      const e = entityOf(sketch, c.entity), curve = curveOf(sketch, e);
      if (e.kind === 'ellipse' || e.kind === 'ellipseArc') {
        const f = ellipseFrame(curve);
        const axis = c.axis === 1 ? scale(f.x, f.a) : scale(f.y, f.b);
        return { kind: 'axis', centre: f.c, end: add(f.c, axis), anchor: add(f.c, scale(axis, 0.5)), offset: scale(unit([-axis[1], axis[0]]), 4) };
      }
      const centre = curve.c, r = e.kind === 'circle' ? e.r : distance(curve.c, curve.s);
      const mid = e.kind === 'arc' ? arcMiddle(curve.c, curve.s, curve.e, curve.ccw) : add(centre, scale([Math.SQRT1_2, Math.SQRT1_2], r));
      const out = unit(sub(mid, centre));
      return { kind: c.type, centre, r, anchor: add(centre, scale(out, r)), offset: scale(out, Math.max(4, r * 0.4)) };
    }
    if (c.type === 'angle') {
      const [a1, b1] = lineEnds(sketch, c.lines[0]), [a2, b2] = lineEnds(sketch, c.lines[1]);
      const x = intersect(a1, b1, a2, b2) ?? scale(add(a1, a2), 0.5);
      const d1 = unit(sub(b1, a1)), d2 = c.flip ? scale(unit(sub(b2, a2)), -1) : unit(sub(b2, a2));
      let bis = add(d1, d2);
      bis = Math.hypot(...bis) < 1e-9 ? [-d1[1], d1[0]] : unit(bis);
      const r0 = Math.max(5, Math.min(distance(a1, b1), distance(a2, b2)) * 0.4);
      const label = c.label ?? scale(bis, r0);
      const sigma = dot(label, bis) >= 0 ? 1 : -1;
      return { kind: 'angle', centre: x, r: Math.max(1e-6, Math.hypot(...label)), start: Math.atan2(sigma * d1[1], sigma * d1[0]), sweep: c.sense * c.value * Math.PI / 180, anchor: x, offset: scale(bis, r0) };
    }
    if (c.type === 'arcLength') {
      const e = entityOf(sketch, c.entity), curve = curveOf(sketch, e);
      const span = arcSpan(curve.c, curve.s, curve.e, curve.ccw);
      const mid = arcMiddle(curve.c, curve.s, curve.e, curve.ccw);
      const out = unit(sub(mid, curve.c));
      return { kind: 'arcLength', centre: curve.c, r: span.radius, start: span.start, sweep: span.sweep, anchor: mid, offset: scale(out, 5) };
    }
    if (c.type === 'offset') {
      const source = entityOf(sketch, c.entities[0]), copy = entityOf(sketch, c.entities[1]);
      if (source.kind === 'line') {
        const [a, b] = lineEnds(sketch, source.id), [p, q] = lineEnds(sketch, copy.id);
        const d = unit(sub(b, a)), m = scale(add(p, q), 0.5);
        const foot = add(a, scale(d, dot(sub(m, a), d)));
        return { kind: 'linear', p: foot, q: m, dir: unit(sub(m, foot)), anchor: scale(add(foot, m), 0.5), offset: scale(d, 6) };
      }
      const c0 = coordinates(sketch, source.c);
      const r1 = source.kind === 'circle' ? source.r : distance(c0, coordinates(sketch, source.s));
      const r2 = copy.kind === 'circle' ? copy.r : distance(c0, coordinates(sketch, copy.s));
      const dir = copy.kind === 'arc' ? unit(sub(arcMiddle(c0, coordinates(sketch, copy.s), coordinates(sketch, copy.e), copy.ccw !== false), c0)) : [Math.SQRT1_2, Math.SQRT1_2];
      const p = add(c0, scale(dir, r1)), q = add(c0, scale(dir, r2));
      return { kind: 'linear', p, q, dir: unit(sub(q, p)), anchor: scale(add(p, q), 0.5), offset: scale([-dir[1], dir[0]], 5) };
    }
  } catch { /* fall through */ }
  return null;
}
// A dimension with its label moved to `offset` (from its anchor, as stored in `label`). An angle then measures the sector the
// label is in, as when it was placed: dragged into a sector beside the one it measured, it measures the angle there instead
// (`flip` turned, `sense` and `value` as the Dimension tool would give there: 180° less the angle, so the geometry stays as it
// is and still satisfies it). Into the opposite sector the angle is the same and only the label moves. The angle is kept as
// it is (only the label moves) where the label has no direction (on the intersection), where it is set by an expression
// (sketch.expressions, which keeps its meaning), and where it measures more than 180° (typed so).
export function relabel(sketch, c, offset) {
  const next = { ...c, label: offset };
  if (c.type !== 'angle' || !(Math.hypot(...offset) > 1e-9)) return next;
  if (!c.driven && sketch.expressions?.[`dim.${c.id}`] !== undefined) return next;
  const g = dimensionGeometry(sketch, c);
  if (!g) return next;
  const r = dimensionFor(sketch, c.lines.map((id) => ({ id })), add(g.anchor, offset));
  if (r.spec?.type !== 'angle' || Boolean(r.spec.flip) === Boolean(c.flip)) return next;
  const value = c.driven ? r.value : Math.round((180 - c.value) * 1e9) / 1e9;
  if (!(c.value > 0 && c.value < 180 && value > 0 && value < 180)) return next;
  const { flip, ...rest } = next;
  void flip;
  return { ...rest, ...(r.spec.flip ? { flip: true } : {}), sense: r.spec.sense, value };
}
export function labelPoint(sketch, c) {
  const g = dimensionGeometry(sketch, c);
  if (!g) return null;
  return c.label ? add(g.anchor, c.label) : add(g.anchor, g.offset);
}
export function dimensionText(c) {
  const number = Number(c.value.toFixed(3)).toString();
  const prefix = c.type === 'diameter' ? 'Ø' : c.type === 'radius' ? 'R' : c.type === 'arcLength' ? '⌒' : '';
  const text = c.type === 'angle' ? `${number}°` : `${prefix}${number} mm`;
  return c.driven ? `(${text})` : text;
}

// ---- Constraint tools -----------------------------------------------------------------------------
// How many picks each constraint tool takes, and the spec from them ({ spec } | { need } | { error }).
export const CONSTRAINT_PICKS = { coincident: 2, collinear: 2, concentric: 2, midpoint: 2, fix: 1, parallel: 2, perpendicular: 2, horizontal: 1, vertical: 1, tangent: 2, equal: 2, symmetric: 3 };
export function constraintFor(sketch, type, picks) {
  const kinds = picks.map((pick) => kindOf(sketch, pick.id ?? pick));
  const ids = picks.map((pick) => pick.id ?? pick);
  const curves = ['line', 'circle', 'arc', 'ellipse', 'ellipseArc'];
  const need = (n) => (ids.length < n ? { need: n - ids.length } : null);
  switch (type) {
    case 'coincident': {
      const wait = need(2); if (wait) return wait;
      if (kinds.every((k) => k === 'point')) return { spec: { type, points: ids.slice(0, 2) } };
      const p = kinds.indexOf('point');
      if (p < 0 || !curves.includes(kinds[1 - p])) return { error: 'Coincident needs two points, or a point and a curve.' };
      return { spec: { type, points: [ids[p]], entity: ids[1 - p] } };
    }
    case 'midpoint': {
      const wait = need(2); if (wait) return wait;
      const p = kinds.indexOf('point');
      if (p < 0 || !['line', 'arc'].includes(kinds[1 - p]) || ids[1 - p].startsWith('@')) return { error: 'Midpoint needs a point and a line or arc.' };
      const target = entityOf(sketch, ids[1 - p]);
      return { spec: target.kind === 'line' ? { type, points: [ids[p]], line: target.id } : { type, points: [ids[p]], entity: target.id } };
    }
    case 'horizontal':
    case 'vertical': {
      if (kinds[0] === 'line' && !ids[0].startsWith('@')) return { spec: { type, line: ids[0] } };
      if (kinds[0] === 'point') { const wait = need(2); if (wait) return wait; if (kinds[1] === 'point') return { spec: { type, points: ids.slice(0, 2) } }; }
      return need(1) ?? { error: `${type === 'horizontal' ? 'Horizontal' : 'Vertical'} needs a line or two points.` };
    }
    case 'parallel': case 'perpendicular': case 'collinear': {
      const wait = need(2); if (wait) return wait;
      return kinds.slice(0, 2).every((k) => k === 'line') ? { spec: { type, lines: ids.slice(0, 2) } } : { error: `${type[0].toUpperCase()}${type.slice(1)} needs two lines.` };
    }
    case 'equal': case 'concentric': case 'tangent': {
      const wait = need(2); if (wait) return wait;
      return { spec: { type, entities: ids.slice(0, 2) } };
    }
    case 'fix': {
      if (!ids.length) return { need: 1 };
      return { spec: kinds[0] === 'point' ? { type, points: [ids[0]] } : { type, entity: ids[0] } };
    }
    case 'symmetric': {
      const wait = need(3); if (wait) return wait;
      if (kinds[2] !== 'line') return { error: 'Symmetry: pick two points or curves, then the line of symmetry.' };
      if (kinds[0] === 'point' && kinds[1] === 'point') return { spec: { type, points: ids.slice(0, 2), line: ids[2] } };
      return { spec: { type, entities: ids.slice(0, 2), line: ids[2] } };
    }
    default: return { error: 'Unknown constraint.' };
  }
}

// Where a constraint's glyph goes (plane coordinates), near the geometry it relates.
export function glyphAnchors(sketch, c) {
  const mid = (id) => {
    if (id === X_AXIS) return [8, 0];
    if (id === Y_AXIS) return [0, 8];
    if (id === ORIGIN || pointOf(sketch, id)) return pointAt(sketch, id);
    const e = entityOf(sketch, id);
    if (!e) return null;
    const curve = curveOf(sketch, e);
    if (e.kind === 'line') return scale(add(curve.a, curve.b), 0.5);
    if (e.kind === 'circle') return add(curve.c, [0, curve.r]);
    if (e.kind === 'arc') return arcMiddle(curve.c, curve.s, curve.e, curve.ccw);
    if (e.kind === 'point') return coordinates(sketch, e.p);
    if (e.kind === 'spline') return curve.points[Math.floor(curve.points.length / 2)];
    return coordinates(sketch, entityPointIds(e)[0]);
  };
  if (isDimension(c)) return [];
  const ids = c.type === 'coincident' || c.type === 'midpoint' ? [c.points[0]]
    : c.type === 'fix' ? [c.entity ?? c.points[0]]
    : c.line && !c.points && !c.entities ? [c.line]
    : c.lines ?? c.entities ?? c.points ?? [];
  return ids.map(mid).filter(Boolean);
}
export const GLYPHS = { coincident: '•', horizontal: 'H', vertical: 'V', parallel: '∥', perpendicular: '⊥', equal: '=', collinear: '≡', concentric: '◎', midpoint: '△', fix: '⊠', tangent: 'T', symmetric: '⇔' };
