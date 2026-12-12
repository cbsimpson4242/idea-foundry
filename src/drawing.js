import { allocate } from './sketch-model.js';

// Exact 2D drawing geometry shared by Insert SVG and Insert DXF, and its conversion to sketch entities.
//
// A drawing is a list of raw curves in millimetres, y up:
//   { kind: 'line', a, b }
//   { kind: 'conic', c, u, v, sweep }  the ellipse (or circle) arc  c + u cos t + v sin t,  t from 0 to sweep (> 0; 2 pi = whole)
//   { kind: 'bezier', p: [p0, p1, p2, p3] }   a cubic Bezier (quadratics are degree-elevated exactly)
//   { kind: 'point', p }
// each may carry `layer` (DXF). Affine maps send each kind to the same kind exactly (a circle under a non-uniform scale or a skew
// becomes an ellipse), so every SVG transform, DXF block insert and the placement controls are applied without approximation.
// `finishCurve` turns a conic into the sketcher's circle, arc, ellipse or ellipse arc (principal axes from the 2 x 2 singular value
// decomposition of [u v]); `drawingToSketch` makes sketch points and entities, sharing coincident end points so closed outlines
// become profiles, and a cubic Bezier becomes a two-point fit-point spline whose end tangents make it that exact Bezier (the
// sketcher's spline is built from cubic Bezier spans: with two fit points P0, P3 and end tangents T0, T1 its one span has control
// points P0 + T0 h / 3 and P3 - T1 h / 3, h = |P3 - P0|, so T0 = 3 (P1 - P0) / h and T1 = 3 (P3 - P2) / h reproduce it).
export const TAU = Math.PI * 2;
const sub = (a, b) => [a[0] - b[0], a[1] - b[1]];
const add = (a, b) => [a[0] + b[0], a[1] + b[1]];
const scale = (a, k) => [a[0] * k, a[1] * k];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1];
const cross = (a, b) => a[0] * b[1] - a[1] * b[0];
const length = (a) => Math.hypot(a[0], a[1]);

// ---- Affine maps [a, b, c, d, e, f]: x' = a x + c y + e, y' = b x + d y + f (SVG's matrix order) ------------------------
export const IDENTITY = [1, 0, 0, 1, 0, 0];
export const multiply = (m, n) => [m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1], m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3],
  m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5]];
export const translation = (x, y) => [1, 0, 0, 1, x, y];
export const scaling = (x, y = x) => [x, 0, 0, y, 0, 0];
export const rotation = (degrees, cx = 0, cy = 0) => {
  const r = degrees * Math.PI / 180, c = Math.cos(r), s = Math.sin(r);
  // Exact quarter turns stay exact.
  const snap = (value) => (Math.abs(value) < 1e-15 ? 0 : Math.abs(Math.abs(value) - 1) < 1e-15 ? Math.sign(value) : value);
  return multiply(translation(cx, cy), multiply([snap(c), snap(s), -snap(s), snap(c), 0, 0], translation(-cx, -cy)));
};
export const apply = (m, [x, y]) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
const applyLinear = (m, [x, y]) => [m[0] * x + m[2] * y, m[1] * x + m[3] * y];
export const determinant = (m) => m[0] * m[3] - m[1] * m[2];

export function transformCurve(curve, m) {
  const layer = curve.layer !== undefined ? { layer: curve.layer } : {};
  if (curve.kind === 'line') return { kind: 'line', a: apply(m, curve.a), b: apply(m, curve.b), ...layer };
  if (curve.kind === 'point') return { kind: 'point', p: apply(m, curve.p), ...layer };
  if (curve.kind === 'bezier') return { kind: 'bezier', p: curve.p.map((p) => apply(m, p)), ...layer };
  if (curve.kind === 'conic') {
    const u = applyLinear(m, curve.u), v = applyLinear(m, curve.v);
    // A mirror reverses the direction of travel; c + u cos t + v sin t keeps its points either way, so nothing else changes.
    const ends = curve.start ? { start: apply(m, curve.start), end: apply(m, curve.end) } : {};
    return { kind: 'conic', c: apply(m, curve.c), u, v, sweep: curve.sweep, ...ends, ...layer };
  }
  throw new Error(`Unknown drawing curve ${curve.kind}.`);
}

// ---- Constructors ------------------------------------------------------------------------------------
export const line = (a, b) => ({ kind: 'line', a, b });
export const cubic = (p0, p1, p2, p3) => ({ kind: 'bezier', p: [p0, p1, p2, p3] });
export const quadratic = (p0, q, p3) => cubic(p0, add(p0, scale(sub(q, p0), 2 / 3)), add(p3, scale(sub(q, p3), 2 / 3)), p3);
// An ellipse arc with semi-axes rx, ry, its x axis turned `phi` radians, from angle t0 through the signed sweep dt.
export function ellipseArc(c, rx, ry, phi, t0, dt) {
  const cp = Math.cos(phi), sp = Math.sin(phi);
  const U = [rx * cp, rx * sp], V = [-ry * sp, ry * cp];
  // Re-based so t runs from 0 at the start: c + u cos t + v sin t.
  let u = add(scale(U, Math.cos(t0)), scale(V, Math.sin(t0)));
  let v = add(scale(V, Math.cos(t0)), scale(U, -Math.sin(t0)));
  if (dt < 0) v = scale(v, -1);
  return { kind: 'conic', c, u, v, sweep: Math.min(Math.abs(dt), TAU) };
}
export const circle = (c, r) => ({ kind: 'conic', c, u: [r, 0], v: [0, r], sweep: TAU });

// SVG elliptical arc from p1 to p2 (SVG 1.1 appendix F.6.5, with the out-of-range radius correction of F.6.6). Returns a line
// when a radius is zero, null when the end points coincide.
export function svgArc(p1, p2, rxIn, ryIn, degrees, large, sweepFlag) {
  if (Math.hypot(p2[0] - p1[0], p2[1] - p1[1]) === 0) return null;
  let rx = Math.abs(rxIn), ry = Math.abs(ryIn);
  if (rx === 0 || ry === 0) return line(p1, p2);
  const phi = (degrees % 360) * Math.PI / 180, cp = Math.cos(phi), sp = Math.sin(phi);
  const dx = (p1[0] - p2[0]) / 2, dy = (p1[1] - p2[1]) / 2;
  const x1 = cp * dx + sp * dy, y1 = -sp * dx + cp * dy;
  const lambda = (x1 * x1) / (rx * rx) + (y1 * y1) / (ry * ry);
  if (lambda > 1) { const k = Math.sqrt(lambda); rx *= k; ry *= k; }
  const num = rx * rx * ry * ry - rx * rx * y1 * y1 - ry * ry * x1 * x1;
  const den = rx * rx * y1 * y1 + ry * ry * x1 * x1;
  let factor = Math.sqrt(Math.max(0, num / den));
  if (Boolean(large) === Boolean(sweepFlag)) factor = -factor;
  const cx1 = factor * rx * y1 / ry, cy1 = -factor * ry * x1 / rx;
  const c = [cp * cx1 - sp * cy1 + (p1[0] + p2[0]) / 2, sp * cx1 + cp * cy1 + (p1[1] + p2[1]) / 2];
  const angle = (u, v) => Math.atan2(u[0] * v[1] - u[1] * v[0], u[0] * v[0] + u[1] * v[1]);
  const t0 = angle([1, 0], [(x1 - cx1) / rx, (y1 - cy1) / ry]);
  let dt = angle([(x1 - cx1) / rx, (y1 - cy1) / ry], [(-x1 - cx1) / rx, (-y1 - cy1) / ry]);
  if (!sweepFlag && dt > 0) dt -= TAU;
  else if (sweepFlag && dt < 0) dt += TAU;
  const arc = ellipseArc(c, rx, ry, phi, t0, dt);
  // Pin the ends to the path's own points so neighbouring segments share them exactly.
  return { ...arc, start: p1, end: p2 };
}

// ---- Conics -> sketch curves ---------------------------------------------------------------------------
// Principal semi-axes of c + u cos t + v sin t: s1 >= s2 and the unit major direction x.
export function principal(u, v) {
  const a = u[0], b = v[0], c = u[1], d = v[1];
  const e = (a + d) / 2, f = (a - d) / 2, g = (c + b) / 2, h = (c - b) / 2;
  const q = Math.hypot(e, h), r = Math.hypot(f, g);
  const theta = (Math.atan2(h, e) + Math.atan2(g, f)) / 2;
  return { s1: q + r, s2: Math.abs(q - r), x: [Math.cos(theta), Math.sin(theta)] };
}
export const conicAt = (curve, t) => add(curve.c, add(scale(curve.u, Math.cos(t)), scale(curve.v, Math.sin(t))));
// The sketcher's curve for a raw conic: { kind: 'circle', c, r } | { kind: 'arc', c, s, e, ccw } | { kind: 'ellipse', c, m, r }
// | { kind: 'ellipseArc', c, m, r, s, e, ccw } (sketch-model.js); null for a conic with no extent.
export function finishConic(curve) {
  const { c, u, v, sweep } = curve;
  const size = Math.max(length(u), length(v));
  if (!(size > 1e-9)) return null;
  const whole = Math.abs(sweep - TAU) <= 1e-9;
  const det = cross(u, v);
  if (Math.abs(det) <= 1e-12 * size * size) return null; // seen edge-on: a degenerate (flattened) ellipse
  const s = curve.start ?? conicAt(curve, 0), e = curve.end ?? conicAt(curve, sweep);
  const ccw = det > 0;
  const round = Math.abs(length(u) - length(v)) <= 1e-9 * size && Math.abs(dot(u, v)) <= 1e-9 * size * size;
  if (round) {
    const r = (length(u) + length(v)) / 2;
    return whole ? { kind: 'circle', c, r } : { kind: 'arc', c, s, e, ccw };
  }
  const { s1, s2, x } = principal(u, v);
  const m = add(c, scale(x, s1));
  return whole ? { kind: 'ellipse', c, m, r: s2 } : { kind: 'ellipseArc', c, m, r: s2, s, e, ccw };
}

// ---- Bounds --------------------------------------------------------------------------------------------
export function drawingBounds(curves) {
  const xs = [], ys = [];
  const take = ([x, y]) => { xs.push(x); ys.push(y); };
  for (const curve of curves) {
    if (curve.kind === 'line') { take(curve.a); take(curve.b); } else if (curve.kind === 'point') take(curve.p);
    else if (curve.kind === 'bezier') curve.p.forEach(take); // the control polygon contains the curve
    else for (let i = 0; i <= 64; i++) take(conicAt(curve, curve.sweep * i / 64));
  }
  return xs.length ? { min: [Math.min(...xs), Math.min(...ys)], max: [Math.max(...xs), Math.max(...ys)] } : null;
}

// ---- Placement (Fusion's Insert SVG / DXF controls) -----------------------------------------------------
// { x, y (mm, where the drawing's origin goes on the sketch), angle (degrees), scale, flipH, flipV } -> one affine map.
export function placementMatrix({ x = 0, y = 0, angle = 0, scale: factor = 1, flipH = false, flipV = false } = {}) {
  return multiply(translation(x, y), multiply(rotation(angle), scaling(factor * (flipH ? -1 : 1), factor * (flipV ? -1 : 1))));
}

// ---- Drawing -> sketch entities --------------------------------------------------------------------------
// Adds the curves to `sketch` in place (as new points and non-construction entities with fresh ids) and returns a report
// { entities: { line, arc, circle, ellipse, ellipseArc, spline, point }, joined, flattened, skipped }. Points closer than
// `tolerance` (relative to the drawing size, at least 1e-9 mm) are shared.
export function drawingToSketch(sketch, curves, { construction = false } = {}) {
  const bounds = drawingBounds(curves);
  const size = bounds ? Math.max(1, bounds.max[0] - bounds.min[0], bounds.max[1] - bounds.min[1]) : 1;
  const tolerance = Math.max(1e-9, size * 1e-10);
  const made = [];
  const counts = { line: 0, arc: 0, circle: 0, ellipse: 0, ellipseArc: 0, spline: 0, point: 0 };
  let skipped = 0;
  let nudged = 0;
  // A hash on rounded coordinates keeps point sharing linear in the drawing size.
  const grid = new Map();
  const cell = (value) => Math.round(value / (tolerance * 4));
  const pointFor = (p) => {
    const key = `${cell(p[0])},${cell(p[1])}`;
    for (const dx of [-1, 0, 1]) for (const dy of [-1, 0, 1]) {
      const near = grid.get(`${cell(p[0]) + dx},${cell(p[1]) + dy}`);
      const found = near?.find((point) => Math.hypot(point.u - p[0], point.v - p[1]) <= tolerance);
      if (found) return found.id;
    }
    const id = allocate(sketch, 'p');
    const point = { id, u: p[0], v: p[1] };
    sketch.points.push(point);
    made.push(point);
    if (!grid.has(key)) grid.set(key, []);
    grid.get(key).push(point);
    return id;
  };
  const entity = (fields) => { sketch.entities.push({ id: allocate(sketch, 'e'), ...fields, construction }); counts[fields.kind] += 1; };
  for (const raw of curves) {
    if (raw.kind === 'point') { entity({ kind: 'point', p: pointFor(raw.p) }); continue; }
    if (raw.kind === 'line') {
      if (Math.hypot(raw.b[0] - raw.a[0], raw.b[1] - raw.a[1]) <= tolerance * 10) { skipped += 1; continue; }
      const a = pointFor(raw.a), b = pointFor(raw.b);
      if (a === b) { skipped += 1; continue; }
      entity({ kind: 'line', a, b });
      continue;
    }
    if (raw.kind === 'bezier') {
      const [p0, p1, p2, p3] = raw.p;
      const h = Math.hypot(p3[0] - p0[0], p3[1] - p0[1]);
      if (!(h > tolerance * 10)) {
        // A closed Bezier loop (both ends together) is split in two halves, each an ordinary span.
        if (Math.hypot(...sub(p1, p0)) + Math.hypot(...sub(p2, p0)) <= tolerance * 10) { skipped += 1; continue; }
        const mid = (a, b) => scale(add(a, b), 0.5);
        const q01 = mid(p0, p1), q12 = mid(p1, p2), q23 = mid(p2, p3), q012 = mid(q01, q12), q123 = mid(q12, q23), m = mid(q012, q123);
        curves.push(cubic(p0, q01, q012, m), cubic(m, q123, q23, p3));
        continue;
      }
      // A handle of zero length has no tangent: it is given a 1e-6 handle toward the other control points (the curve moves by
      // less than 1e-6 x the span), since the sketcher's tangent must not vanish.
      const handle = (from, toward, fallback) => {
        let d = sub(toward, from);
        if (Math.hypot(...d) <= 1e-12 * h) { d = sub(fallback, from); nudged += 1; if (Math.hypot(...d) <= 1e-12 * h) return null; return scale(d, 1e-6 * h / Math.hypot(...d)); }
        return d;
      };
      const d0 = handle(p0, p1, p2) ?? sub(p3, p0);
      const d1 = handle(p3, p2, p1) ?? sub(p0, p3);
      const start = scale(d0, 3 / h);
      const end = scale(d1, -3 / h);
      entity({ kind: 'spline', points: [pointFor(p0), pointFor(p3)], tangents: { start, end } });
      continue;
    }
    const finished = finishConic(raw);
    if (!finished) { skipped += 1; continue; }
    if (finished.kind === 'circle') entity({ kind: 'circle', c: pointFor(finished.c), r: finished.r });
    else if (finished.kind === 'arc') entity({ kind: 'arc', c: pointFor(finished.c), s: pointFor(finished.s), e: pointFor(finished.e), ccw: finished.ccw });
    else if (finished.kind === 'ellipse') entity({ kind: 'ellipse', c: pointFor(finished.c), m: pointFor(finished.m), r: finished.r });
    else entity({ kind: 'ellipseArc', c: pointFor(finished.c), m: pointFor(finished.m), r: finished.r, s: pointFor(finished.s), e: pointFor(finished.e), ccw: finished.ccw });
  }
  return { entities: counts, points: made.length, skipped, nudged };
}

export function describeCounts(counts) {
  const words = [['line', 'line', 'lines'], ['arc', 'arc', 'arcs'], ['circle', 'circle', 'circles'], ['ellipse', 'ellipse', 'ellipses'],
    ['ellipseArc', 'ellipse arc', 'ellipse arcs'], ['spline', 'Bezier spline', 'Bezier splines'], ['point', 'point', 'points']];
  const parts = words.filter(([key]) => counts[key]).map(([key, one, many]) => `${counts[key]} ${counts[key] === 1 ? one : many}`);
  return parts.length ? parts.join(', ') : 'nothing';
}
