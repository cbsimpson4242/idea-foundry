// Pure 2D geometry for planar sketches: arcs, sampling, distances, intersections and polygons.
// All coordinates are plane coordinates [u, v] (mm). No DOM, kernel or document knowledge.
// Splines, ellipses and ellipse arcs are evaluated in sketch-curves.js.
import { closestParameter, curveHits, ellipseArcParams, ellipseAt, splineSamplePoints } from './sketch-curves.js';
export const EPS = 1e-6;
const TAU = Math.PI * 2;

export const sub = (a, b) => [a[0] - b[0], a[1] - b[1]];
export const add = (a, b) => [a[0] + b[0], a[1] + b[1]];
export const scale = (a, k) => [a[0] * k, a[1] * k];
export const dot2 = (a, b) => a[0] * b[0] + a[1] * b[1];
export const cross2 = (a, b) => a[0] * b[1] - a[1] * b[0];
export const length2 = (a) => Math.hypot(a[0], a[1]);
export const distance = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
export const samePosition = (a, b, tolerance = EPS) => Math.abs(a[0] - b[0]) <= tolerance && Math.abs(a[1] - b[1]) <= tolerance;
const mod = (value, base) => ((value % base) + base) % base;

// An arc runs from `s` to `e` about `c`, counter-clockwise when `ccw`. Returns its radius, start
// angle and signed sweep (positive = counter-clockwise), or null when it has no extent.
export function arcSpan(c, s, e, ccw = true) {
  const radius = distance(c, s);
  const a0 = Math.atan2(s[1] - c[1], s[0] - c[0]);
  const a1 = Math.atan2(e[1] - c[1], e[0] - c[0]);
  const raw = ccw ? mod(a1 - a0, TAU) : -mod(a0 - a1, TAU);
  if (!(radius > EPS) || Math.abs(raw) < 1e-9) return null;
  return { radius, start: a0, sweep: raw };
}

export const pointOnCircle = (c, radius, angle) => [c[0] + Math.cos(angle) * radius, c[1] + Math.sin(angle) * radius];

// The point halfway along an arc (used for three-point arc construction in OCCT).
export function arcMiddle(c, s, e, ccw = true) {
  const span = arcSpan(c, s, e, ccw);
  return span ? pointOnCircle(c, span.radius, span.start + span.sweep / 2) : null;
}

// Does `angle` lie within the swept angular range (inclusive, with tolerance)?
export function angleInArc(span, angle, tolerance = 1e-9) {
  const along = span.sweep >= 0 ? mod(angle - span.start, TAU) : mod(span.start - angle, TAU);
  const total = Math.abs(span.sweep);
  return along <= total + tolerance || along >= TAU - tolerance;
}

// Circle through three points -> { center, radius, ccw } with ccw = whether going a -> b -> c
// turns counter-clockwise about the centre (so an arc from a to c passing b has that direction).
export function circumcircle(a, b, c) {
  const d = 2 * (a[0] * (b[1] - c[1]) + b[0] * (c[1] - a[1]) + c[0] * (a[1] - b[1]));
  const reach = Math.max(1, distance(a, b), distance(b, c), distance(a, c));
  if (Math.abs(d) <= 1e-9 * reach * reach) return null;
  const a2 = a[0] ** 2 + a[1] ** 2;
  const b2 = b[0] ** 2 + b[1] ** 2;
  const c2 = c[0] ** 2 + c[1] ** 2;
  const center = [
    (a2 * (b[1] - c[1]) + b2 * (c[1] - a[1]) + c2 * (a[1] - b[1])) / d,
    (a2 * (c[0] - b[0]) + b2 * (a[0] - c[0]) + c2 * (b[0] - a[0])) / d,
  ];
  return { center, radius: distance(center, a), ccw: cross2(sub(b, a), sub(c, b)) > 0 };
}

// Polyline approximating a circular range, always including both ends.
export function sampleArc(c, radius, start, sweep, segments = 48) {
  const count = Math.max(2, Math.ceil(Math.abs(sweep) / TAU * segments));
  return Array.from({ length: count + 1 }, (_, index) => pointOnCircle(c, radius, start + sweep * index / count));
}

// ---- Curves -----------------------------------------------------------------------------
// A curve is { kind: 'line', a, b } | { kind: 'circle', c, r } | { kind: 'arc', c, s, e, ccw }
// | { kind: 'ellipse', c, m, r } (centre, end of the first axis, length of the second semi-axis)
// | { kind: 'ellipseArc', c, m, r, s, e, ccw } | { kind: 'spline', points, closed, tangents }.
export function ellipseAxes(curve) {
  const major = sub(curve.m, curve.c);
  const a = length2(major);
  const x = scale(major, 1 / a);
  return { a, b: curve.r, x, y: [-x[1], x[0]] };
}
export const ellipsePoint = (curve, t) => {
  const { a, b, x, y } = ellipseAxes(curve);
  return add(curve.c, add(scale(x, a * Math.cos(t)), scale(y, b * Math.sin(t))));
};
export function curveSamples(curve, segments = 64) {
  if (curve.kind === 'line') return [curve.a, curve.b];
  if (curve.kind === 'spline') return splineSamplePoints(curve, Math.max(8, Math.ceil(segments / 4)));
  if (curve.kind === 'ellipseArc') {
    const arc = ellipseArcParams(curve);
    if (!arc) return [curve.s, curve.e];
    const count = Math.max(4, Math.ceil(Math.abs(arc.sweep) / TAU * segments * 2));
    return Array.from({ length: count + 1 }, (_, index) => ellipseAt(arc, arc.theta0 + arc.sweep * index / count));
  }
  if (curve.kind === 'ellipse') return Array.from({ length: segments * 2 }, (_, index) => ellipsePoint(curve, index / (segments * 2) * TAU));
  if (curve.kind === 'circle') return Array.from({ length: segments }, (_, index) => pointOnCircle(curve.c, curve.r, index / segments * TAU));
  const span = arcSpan(curve.c, curve.s, curve.e, curve.ccw);
  return span ? sampleArc(curve.c, span.radius, span.start, span.sweep, segments) : [curve.s, curve.e];
}

function distanceToSegment(p, a, b) {
  const ab = sub(b, a);
  const squared = dot2(ab, ab);
  const t = squared < 1e-18 ? 0 : Math.max(0, Math.min(1, dot2(sub(p, a), ab) / squared));
  return distance(p, add(a, scale(ab, t)));
}

// Shortest distance from a point to a curve.
export function distanceToCurve(p, curve) {
  if (curve.kind === 'line') return distanceToSegment(p, curve.a, curve.b);
  if (curve.kind === 'spline' || curve.kind === 'ellipseArc') return closestParameter(curve, p).distance;
  if (curve.kind === 'ellipse') {
    const samples = curveSamples(curve, 180);
    return Math.min(...samples.map((q, i) => distanceToSegment(p, q, samples[(i + 1) % samples.length])));
  }
  if (curve.kind === 'circle') return Math.abs(distance(p, curve.c) - curve.r);
  const span = arcSpan(curve.c, curve.s, curve.e, curve.ccw);
  if (!span) return Math.min(distance(p, curve.s), distance(p, curve.e));
  const angle = Math.atan2(p[1] - curve.c[1], p[0] - curve.c[0]);
  if (angleInArc(span, angle)) return Math.abs(distance(p, curve.c) - span.radius);
  return Math.min(distance(p, curve.s), distance(p, curve.e));
}

// ---- Intersections ------------------------------------------------------------------------
// Every place two curves meet, as { point, overlap? }. `overlap` is true where they share a
// stretch of boundary (collinear lines, coincident circles) rather than a single point.
function lineLine(p, q) {
  const r = sub(p.b, p.a);
  const s = sub(q.b, q.a);
  const denominator = cross2(r, s);
  const qp = sub(q.a, p.a);
  const lr = length2(r);
  const ls = length2(s);
  if (Math.abs(denominator) <= 1e-12 * lr * ls) {
    // Parallel: they only meet when collinear.
    if (Math.abs(cross2(qp, r)) > EPS * lr) return [];
    const unit = scale(r, 1 / lr);
    const t0 = dot2(sub(q.a, p.a), unit);
    const t1 = dot2(sub(q.b, p.a), unit);
    const low = Math.max(0, Math.min(t0, t1));
    const high = Math.min(lr, Math.max(t0, t1));
    if (high < low - EPS) return [];
    if (high - low > EPS) return [{ point: add(p.a, scale(unit, low)), overlap: true }];
    return [{ point: add(p.a, scale(unit, (low + high) / 2)) }];
  }
  const t = cross2(qp, s) / denominator;
  const u = cross2(qp, r) / denominator;
  const tolP = EPS / lr;
  const tolQ = EPS / ls;
  if (t < -tolP || t > 1 + tolP || u < -tolQ || u > 1 + tolQ) return [];
  return [{ point: add(p.a, scale(r, t)) }];
}

function lineCircle(line, c, radius, span = null) {
  const d = sub(line.b, line.a);
  const f = sub(line.a, c);
  const a = dot2(d, d);
  const b = 2 * dot2(f, d);
  const k = dot2(f, f) - radius * radius;
  const discriminant = b * b - 4 * a * k;
  const reach = Math.sqrt(a);
  // Near-zero discriminant (tangent) counts as a single touching point.
  if (discriminant < -EPS * 2 * reach * Math.max(radius, 1)) return [];
  const root = Math.sqrt(Math.max(0, discriminant));
  const ts = root < 1e-12 ? [-b / (2 * a)] : [(-b - root) / (2 * a), (-b + root) / (2 * a)];
  const tol = EPS / reach;
  const tangent = root / (2 * a) * reach < EPS;
  return ts.filter((t) => t >= -tol && t <= 1 + tol).map((t) => add(line.a, scale(d, t)))
    .filter((point) => !span || angleInArc(span, Math.atan2(point[1] - c[1], point[0] - c[0]), 1e-7))
    .map((point) => (tangent ? { point, tangent: true } : { point }));
}

function circleCircle(c1, r1, span1, c2, r2, span2) {
  const d = distance(c1, c2);
  if (d <= EPS) return Math.abs(r1 - r2) <= EPS ? [{ point: pointOnCircle(c1, r1, 0), overlap: true }] : [];
  if (d > r1 + r2 + EPS || d < Math.abs(r1 - r2) - EPS) return [];
  const along = (d * d + r1 * r1 - r2 * r2) / (2 * d);
  const height = Math.sqrt(Math.max(0, r1 * r1 - along * along));
  const base = add(c1, scale(sub(c2, c1), along / d));
  const normal = [-(c2[1] - c1[1]) / d, (c2[0] - c1[0]) / d];
  const points = height < EPS ? [base] : [add(base, scale(normal, height)), add(base, scale(normal, -height))];
  return points
    .filter((point) => (!span1 || angleInArc(span1, Math.atan2(point[1] - c1[1], point[0] - c1[0]), 1e-7)) &&
      (!span2 || angleInArc(span2, Math.atan2(point[1] - c2[1], point[0] - c2[0]), 1e-7)))
    .map((point) => (height < EPS ? { point, tangent: true } : { point }));
}

const circleOf = (curve) => {
  if (curve.kind === 'circle') return { c: curve.c, r: curve.r, span: null };
  const span = arcSpan(curve.c, curve.s, curve.e, curve.ccw);
  return { c: curve.c, r: span?.radius ?? 0, span };
};

const EXACT = ['line', 'arc', 'circle'];
export function intersections(p, q) {
  // Ellipses and splines: numeric (sketch-curves.js states the tolerance).
  if (!EXACT.includes(p.kind) || !EXACT.includes(q.kind)) return curveHits(p, q).map(({ point, overlap, tangent }) => ({ point, ...(overlap ? { overlap } : {}), ...(tangent ? { tangent } : {}) }));
  if (p.kind === 'line' && q.kind === 'line') return lineLine(p, q);
  if (p.kind === 'line') {
    const { c, r, span } = circleOf(q);
    return lineCircle(p, c, r, span);
  }
  if (q.kind === 'line') return intersections(q, p);
  const a = circleOf(p);
  const b = circleOf(q);
  const hits = circleCircle(a.c, a.r, a.span, b.c, b.r, b.span);
  // Coincident full circles / overlapping arcs of the same circle are boundary overlaps.
  if (hits.length && hits[0].overlap && (a.span || b.span)) {
    const probe = (curve, span, other) => curveSamples(curve, 16).some((point) => !other.span || angleInArc(other.span, Math.atan2(point[1] - other.c[1], point[0] - other.c[0]), 1e-7));
    const shares = probe(p, a.span, b) || probe(q, b.span, a);
    return shares ? hits : [];
  }
  return hits;
}

// ---- Polygons ---------------------------------------------------------------------------------
export function polygonArea(points) {
  let total = 0;
  for (let index = 0; index < points.length; index++) total += cross2(points[index], points[(index + 1) % points.length]);
  return total / 2;
}

export function pointInPolygon(point, polygon) {
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const [xi, yi] = polygon[i];
    const [xj, yj] = polygon[j];
    if ((yi > point[1]) !== (yj > point[1]) && point[0] < (xj - xi) * (point[1] - yi) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

// The middle of the widest stretch inside the loops (even-odd) along a few horizontal lines, or null.
export function widestStretch(loops) {
  let v0 = Infinity, v1 = -Infinity;
  for (const loop of loops) for (const p of loop) { if (p[1] < v0) v0 = p[1]; if (p[1] > v1) v1 = p[1]; }
  if (!(v1 > v0)) return null;
  let best = null;
  for (const f of [0.5, 0.37, 0.63, 0.25, 0.75, 0.13, 0.87]) {
    const v = v0 + (v1 - v0) * f;
    const xs = [];
    for (const loop of loops) {
      for (let i = 0, j = loop.length - 1; i < loop.length; j = i++) {
        const [xi, yi] = loop[i], [xj, yj] = loop[j];
        if ((yi > v) !== (yj > v)) xs.push(xi + (xj - xi) * (v - yi) / (yj - yi));
      }
    }
    xs.sort((a, b) => a - b);
    for (let k = 0; k + 1 < xs.length; k += 2) if (!best || xs[k + 1] - xs[k] > best.width) best = { width: xs[k + 1] - xs[k], point: [(xs[k] + xs[k + 1]) / 2, v] };
  }
  return best && best.width > 0 ? best.point : null;
}

export const polygonCentroid = (points) => {
  const area = polygonArea(points);
  if (Math.abs(area) < 1e-12) return [points.reduce((s, p) => s + p[0], 0) / points.length, points.reduce((s, p) => s + p[1], 0) / points.length];
  let x = 0;
  let y = 0;
  for (let index = 0; index < points.length; index++) {
    const p = points[index];
    const q = points[(index + 1) % points.length];
    const f = cross2(p, q);
    x += (p[0] + q[0]) * f;
    y += (p[1] + q[1]) * f;
  }
  return [x / (6 * area), y / (6 * area)];
};
