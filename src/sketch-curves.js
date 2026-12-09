// Exact parametric curves for the sketch kinds that are not lines or circular arcs: fit-point
// splines, ellipses and ellipse arcs, plus numeric intersections between any two sketch curves.
//
// A fit-point spline is the C2 cubic spline through its fit points with a chord-length parameter
// (t runs from 0 to the total chord length). Each span between two fit points is one exact cubic
// Bezier segment, so the same curve is drawn here, split here and built in OCCT (one Bezier edge per
// span piece, see kernel.js): nothing is approximated. End conditions are natural (no curvature at a
// free end) unless an end tangent is given; a closed spline is periodic. A tangent is the derivative
// with respect to that chord-length parameter, so a unit vector is the "natural" speed.
//
// Intersections with an ellipse or a spline are numeric: candidates come from fine polylines and are
// refined by Newton's method until the two curves are within ACCEPT (1e-9 x max(1 mm, curve size))
// of each other; a tangent touch is found by minimising their distance. Lines, circles and arcs
// against each other keep their closed-form intersections (sketch-geometry.js). Pure maths.
import { add, arcSpan, cross2, distance, dot2, length2, scale, sub } from './sketch-geometry.js';

const TAU = Math.PI * 2;
const mod = (value, base) => ((value % base) + base) % base;
export const ACCEPT = 1e-9;

// ---- Fit-point splines -------------------------------------------------------------------------
const cache = new Map();
function solveTridiagonal(a, b, c, d) {
  const n = b.length, cp = new Array(n), dp = new Array(n);
  cp[0] = c[0] / b[0]; dp[0] = d[0].map((v) => v / b[0]);
  for (let i = 1; i < n; i++) {
    const m = b[i] - a[i] * cp[i - 1];
    cp[i] = c[i] / m;
    dp[i] = d[i].map((v, k) => (v - a[i] * dp[i - 1][k]) / m);
  }
  const x = new Array(n);
  x[n - 1] = dp[n - 1];
  for (let i = n - 2; i >= 0; i--) x[i] = dp[i].map((v, k) => v - cp[i] * x[i + 1][k]);
  return x;
}
// Cyclic tridiagonal system (Sherman-Morrison), for closed splines.
function solveCyclic(a, b, c, d) {
  const n = b.length;
  const gamma = -b[0];
  const bb = b.slice(); bb[0] = b[0] - gamma; bb[n - 1] = b[n - 1] - c[n - 1] * a[0] / gamma;
  const x = solveTridiagonal(a, bb, c, d);
  const u = new Array(n).fill(null).map(() => [0, 0]); u[0] = [gamma, gamma]; u[n - 1] = [c[n - 1], c[n - 1]];
  const z = solveTridiagonal(a, bb, c, u);
  return x.map((row, i) => row.map((v, k) => {
    const factor = (x[0][k] + a[0] * x[n - 1][k] / gamma) / (1 + z[0][k] + a[0] * z[n - 1][k] / gamma);
    return v - factor * z[i][k];
  }));
}
// { spans: [{ t0, h, b: [4 points] }], T, closed, fit }. Cached by value (curves are plain data).
export function splineModel(curve) {
  const key = JSON.stringify([curve.points, curve.closed, curve.tangents]);
  const hit = cache.get(key);
  if (hit) return hit;
  const Q = curve.points;
  const closed = Boolean(curve.closed);
  const n = Q.length;
  const spans = closed ? n : n - 1;
  const h = Array.from({ length: spans }, (_, i) => Math.max(distance(Q[i], Q[(i + 1) % n]), 1e-12));
  const diff = (i) => sub(Q[(i + 1) % n], Q[i]);
  let m;
  if (closed) {
    const a = [], b = [], c = [], d = [];
    for (let i = 0; i < n; i++) {
      const hp = h[(i - 1 + n) % n], hn = h[i];
      a.push(1 / hp); b.push(2 * (1 / hp + 1 / hn)); c.push(1 / hn);
      d.push(add(scale(diff((i - 1 + n) % n), 3 / (hp * hp)), scale(diff(i), 3 / (hn * hn))));
    }
    m = solveCyclic(a, b, c, d);
  } else {
    const start = curve.tangents?.start ?? null, end = curve.tangents?.end ?? null;
    const a = [0], b = [], c = [], d = [];
    if (start) { b.push(1); c.push(0); d.push([...start]); } else { b.push(2 / h[0]); c.push(1 / h[0]); d.push(scale(diff(0), 3 / (h[0] * h[0]))); }
    for (let i = 1; i < n - 1; i++) {
      a.push(1 / h[i - 1]); b.push(2 * (1 / h[i - 1] + 1 / h[i])); c.push(1 / h[i]);
      d.push(add(scale(diff(i - 1), 3 / (h[i - 1] ** 2)), scale(diff(i), 3 / (h[i] ** 2))));
    }
    const last = n - 2;
    if (end) { a.push(0); b.push(1); d.push([...end]); } else { a.push(1 / h[last]); b.push(2 / h[last]); d.push(scale(diff(last), 3 / (h[last] ** 2))); }
    c.push(0);
    m = solveTridiagonal(a, b, c, d);
  }
  let t = 0;
  const list = [];
  for (let i = 0; i < spans; i++) {
    const p0 = Q[i], p3 = Q[(i + 1) % n];
    list.push({ t0: t, h: h[i], b: [p0, add(p0, scale(m[i], h[i] / 3)), sub(p3, scale(m[(i + 1) % n], h[i] / 3)), p3] });
    t += h[i];
  }
  const model = { spans: list, T: t, closed, fit: Q, derivatives: m };
  if (cache.size > 400) cache.clear();
  cache.set(key, model);
  return model;
}

const bezier = (b, s) => {
  const u = 1 - s;
  return [0, 1].map((k) => u * u * u * b[0][k] + 3 * u * u * s * b[1][k] + 3 * u * s * s * b[2][k] + s * s * s * b[3][k]);
};
const bezierD1 = (b, s) => {
  const u = 1 - s;
  return [0, 1].map((k) => 3 * (u * u * (b[1][k] - b[0][k]) + 2 * u * s * (b[2][k] - b[1][k]) + s * s * (b[3][k] - b[2][k])));
};
const bezierD2 = (b, s) => [0, 1].map((k) => 6 * ((1 - s) * (b[2][k] - 2 * b[1][k] + b[0][k]) + s * (b[3][k] - 2 * b[2][k] + b[1][k])));
// de Casteljau split of a cubic at s: [left, right].
export function splitBezier(b, s) {
  const lerp = (p, q) => [p[0] + (q[0] - p[0]) * s, p[1] + (q[1] - p[1]) * s];
  const p01 = lerp(b[0], b[1]), p12 = lerp(b[1], b[2]), p23 = lerp(b[2], b[3]);
  const p012 = lerp(p01, p12), p123 = lerp(p12, p23), mid = lerp(p012, p123);
  return [[b[0], p01, p012, mid], [mid, p123, p23, b[3]]];
}
function locate(model, t) {
  const { spans, T, closed } = model;
  let x = closed ? mod(t, T) : Math.max(0, Math.min(T, t));
  if (closed && Math.abs(x - T) < 1e-15) x = 0;
  let lo = 0, hi = spans.length - 1;
  while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (spans[mid].t0 <= x) lo = mid; else hi = mid - 1; }
  const span = spans[lo];
  return { span, s: Math.max(0, Math.min(1, (x - span.t0) / span.h)) };
}
export const splinePoint = (model, t) => { const { span, s } = locate(model, t); return bezier(span.b, s); };
export const splineDerivative = (model, t) => { const { span, s } = locate(model, t); return scale(bezierD1(span.b, s), 1 / span.h); };
export const splineSecond = (model, t) => { const { span, s } = locate(model, t); return scale(bezierD2(span.b, s), 1 / (span.h * span.h)); };
export function splineSamplePoints(curve, perSpan = 24) {
  const model = splineModel(curve);
  const out = [];
  model.spans.forEach((span, index) => {
    for (let k = 0; k < perSpan; k++) out.push(bezier(span.b, k / perSpan));
    if (index === model.spans.length - 1 && !model.closed) out.push(span.b[3]);
  });
  return out;
}
// The exact cubic pieces of a spline between parameters t0 < t1 (t1 may pass the seam of a closed one).
export function splinePieces(model, t0, t1) {
  const out = [];
  const { spans, T, closed } = model;
  const ranges = closed && t1 > T + 1e-12 ? [[t0, T], [0, t1 - T]] : [[t0, t1]];
  for (const [a, b] of ranges) {
    for (const span of spans) {
      const lo = Math.max(a, span.t0), hi = Math.min(b, span.t0 + span.h);
      if (hi - lo <= 1e-12 * Math.max(1, T)) continue;
      let piece = span.b;
      const s0 = (lo - span.t0) / span.h, s1 = (hi - span.t0) / span.h;
      if (s1 < 1 - 1e-14) piece = splitBezier(piece, s1)[0];
      if (s0 > 1e-14) piece = splitBezier(piece, s0 / s1)[1];
      out.push(piece);
    }
  }
  return out;
}

// ---- Ellipses ---------------------------------------------------------------------------------
export function ellipseFrame(curve) {
  const major = sub(curve.m, curve.c);
  const a = length2(major);
  const x = scale(major, 1 / a);
  return { c: curve.c, a, b: curve.r, x, y: [-x[1], x[0]] };
}
export const ellipseAt = (f, theta) => add(f.c, add(scale(f.x, f.a * Math.cos(theta)), scale(f.y, f.b * Math.sin(theta))));
const ellipseD1 = (f, theta) => add(scale(f.x, -f.a * Math.sin(theta)), scale(f.y, f.b * Math.cos(theta)));
const ellipseD2 = (f, theta) => add(scale(f.x, -f.a * Math.cos(theta)), scale(f.y, -f.b * Math.sin(theta)));
export function ellipseAngle(f, p) {
  const q = sub(p, f.c);
  return Math.atan2(dot2(q, f.y) / f.b, dot2(q, f.x) / f.a);
}
// Algebraic distance of a point from an ellipse, scaled to length: zero exactly on it.
export function ellipseOff(f, p) {
  const q = sub(p, f.c);
  const rho = Math.hypot(dot2(q, f.x) / f.a, dot2(q, f.y) / f.b);
  return (rho - 1) * Math.min(f.a, f.b);
}
// { a, b, theta0, sweep (signed), off } of an ellipse arc, or null when it has no extent.
export function ellipseArcParams(curve) {
  const f = ellipseFrame(curve);
  if (!(f.a > 0) || !(f.b > 0)) return null;
  const t0 = ellipseAngle(f, curve.s), t1 = ellipseAngle(f, curve.e);
  const raw = curve.ccw ? mod(t1 - t0, TAU) : -mod(t0 - t1, TAU);
  if (Math.abs(raw) < 1e-9) return null;
  return { ...f, theta0: t0, sweep: raw, off: Math.max(Math.abs(ellipseOff(f, curve.s)), Math.abs(ellipseOff(f, curve.e))) };
}

// ---- Uniform parametric view of every curve kind ------------------------------------------------
// { t1, closed, at(t), d1(t), d2(t) } with t from 0 to t1. Lines: 0..1; arcs and ellipse arcs: the
// angle travelled from the start; circles and ellipses: the angle; splines: the chord-length parameter.
export function parametric(curve) {
  if (curve.kind === 'line') {
    const d = sub(curve.b, curve.a);
    return { t1: 1, closed: false, at: (t) => add(curve.a, scale(d, t)), d1: () => d, d2: () => [0, 0], size: length2(d) };
  }
  if (curve.kind === 'circle' || curve.kind === 'arc') {
    const span = curve.kind === 'arc' ? arcSpan(curve.c, curve.s, curve.e, curve.ccw) : { radius: curve.r, start: 0, sweep: TAU };
    const sign = Math.sign(span.sweep), r = span.radius;
    const angle = (t) => span.start + sign * t;
    return { t1: Math.abs(span.sweep), closed: curve.kind === 'circle', size: 2 * r,
      at: (t) => [curve.c[0] + r * Math.cos(angle(t)), curve.c[1] + r * Math.sin(angle(t))],
      d1: (t) => [-sign * r * Math.sin(angle(t)), sign * r * Math.cos(angle(t))],
      d2: (t) => [-r * Math.cos(angle(t)), -r * Math.sin(angle(t))] };
  }
  if (curve.kind === 'ellipse' || curve.kind === 'ellipseArc') {
    const f = ellipseFrame(curve);
    const arc = curve.kind === 'ellipseArc' ? ellipseArcParams(curve) : null;
    const start = arc ? arc.theta0 : 0, sign = arc ? Math.sign(arc.sweep) : 1;
    const angle = (t) => start + sign * t;
    return { t1: arc ? Math.abs(arc.sweep) : TAU, closed: !arc, size: 2 * Math.max(f.a, f.b), frame: f, start, sign,
      at: (t) => ellipseAt(f, angle(t)), d1: (t) => scale(ellipseD1(f, angle(t)), sign), d2: (t) => ellipseD2(f, angle(t)) };
  }
  if (curve.kind === 'spline') {
    const model = splineModel(curve);
    const xs = model.fit.map((p) => p[0]), ys = model.fit.map((p) => p[1]);
    return { t1: model.T, closed: model.closed, model, size: Math.max(1e-9, Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)),
      at: (t) => splinePoint(model, t), d1: (t) => splineDerivative(model, t), d2: (t) => splineSecond(model, t) };
  }
  throw new Error(`No parametric form for ${curve.kind}.`);
}
// Parameter of the point of the curve closest to p (with that point and distance).
export function closestParameter(curve, p, pc = parametric(curve)) {
  const n = sampleCount(curve, pc);
  let best = { t: 0, d: Infinity };
  for (let i = 0; i <= n; i++) { const t = pc.t1 * i / n; const d = distance(pc.at(t), p); if (d < best.d) best = { t, d }; }
  let t = best.t;
  for (let k = 0; k < 30; k++) {
    const q = pc.at(t), d1 = pc.d1(t), d2 = pc.d2(t), r = sub(q, p);
    const f = dot2(r, d1), g = dot2(d1, d1) + dot2(r, d2);
    if (!(Math.abs(g) > 1e-300)) break;
    let next = t - f / g;
    next = pc.closed ? mod(next, pc.t1) : Math.max(0, Math.min(pc.t1, next));
    if (Math.abs(next - t) < 1e-15 * Math.max(1, pc.t1)) { t = next; break; }
    t = next;
  }
  const point = pc.at(t);
  return { t, point, distance: distance(point, p) };
}

function sampleCount(curve, pc) {
  if (curve.kind === 'line') return 1;
  if (curve.kind === 'spline') return pc.model.spans.length * 24;
  if (curve.kind === 'circle' || curve.kind === 'ellipse') return 192;
  return Math.max(8, Math.ceil(pc.t1 / TAU * 192));
}

// Every place two curves meet: [{ point, tp, tq, tangent?, overlap? }]. Numeric (see the header).
export function curveHits(p, q) {
  const P = parametric(p), Q = parametric(q);
  const scaleOf = Math.max(1, P.size, Q.size);
  const accept = ACCEPT * scaleOf;
  const sampled = (curve, pc) => { const n = sampleCount(curve, pc); return Array.from({ length: n + 1 }, (_, i) => ({ t: pc.t1 * i / n, p: pc.at(pc.t1 * i / n) })); };
  const sp = sampled(p, P), sq = sampled(q, Q);
  const box = (a, b, pad) => [Math.min(a[0], b[0]) - pad, Math.min(a[1], b[1]) - pad, Math.max(a[0], b[0]) + pad, Math.max(a[1], b[1]) + pad];
  const seeds = [];
  for (let i = 0; i + 1 < sp.length; i++) {
    const a = sp[i], b = sp[i + 1];
    const la = distance(a.p, b.p);
    const ba = box(a.p, b.p, la * 0.25 + accept);
    for (let j = 0; j + 1 < sq.length; j++) {
      const c = sq[j], d = sq[j + 1];
      const lc = distance(c.p, d.p);
      const bc = box(c.p, d.p, lc * 0.25 + accept);
      if (ba[0] > bc[2] || bc[0] > ba[2] || ba[1] > bc[3] || bc[1] > ba[3]) continue;
      const near = segmentApproach(a.p, b.p, c.p, d.p);
      if (near.distance > 0.3 * Math.max(la, lc) + accept) continue;
      seeds.push([a.t + (b.t - a.t) * near.s, c.t + (d.t - c.t) * near.u]);
    }
  }
  const hits = [];
  for (const seed of seeds) {
    const refined = refine(P, Q, seed);
    if (!refined || refined.distance > accept) continue;
    const point = P.at(refined.tp);
    if (hits.some((h) => distance(h.point, point) <= 1e-7 * scaleOf)) continue;
    const d1 = P.d1(refined.tp), d2 = Q.d1(refined.tq);
    const sine = Math.abs(cross2(d1, d2)) / Math.max(1e-300, length2(d1) * length2(d2));
    hits.push({ point, tp: refined.tp, tq: refined.tq, ...(sine < 1e-6 ? { tangent: true } : {}) });
  }
  // Coincident stretches: a midpoint between two neighbouring hits also lies on the other curve.
  const sorted = [...hits].sort((x, y) => x.tp - y.tp);
  for (let k = 0; k + 1 < sorted.length; k++) {
    const mid = P.at((sorted[k].tp + sorted[k + 1].tp) / 2);
    if (closestParameter(q, mid, Q).distance <= accept * 10) return [{ point: sorted[k].point, tp: sorted[k].tp, tq: sorted[k].tq, overlap: true }];
  }
  if (hits.length > 64) return [{ point: hits[0].point, tp: hits[0].tp, tq: hits[0].tq, overlap: true }];
  return hits;
}

function clampParam(pc, t) { return pc.closed ? mod(t, pc.t1) : Math.max(0, Math.min(pc.t1, t)); }
// Newton on P(tp) - Q(tq) = 0, falling back to minimising the distance (tangent touches).
function refine(P, Q, [tp, tq]) {
  for (let k = 0; k < 40; k++) {
    const f = sub(P.at(tp), Q.at(tq));
    const a = P.d1(tp), b = scale(Q.d1(tq), -1);
    const det = a[0] * b[1] - a[1] * b[0];
    const scaleJ = Math.max(1e-300, length2(a) * length2(b));
    let dp, dq;
    if (Math.abs(det) > 1e-9 * scaleJ) {
      dp = -(f[0] * b[1] - f[1] * b[0]) / det;
      dq = -(a[0] * f[1] - a[1] * f[0]) / det;
    } else {
      // Gauss-Newton on |f|^2 with a little damping (near tangency the Jacobian is singular).
      const jtj = [dot2(a, a), dot2(a, b), dot2(b, b)], jtf = [dot2(a, f), dot2(b, f)];
      const lambda = 1e-12 * (jtj[0] + jtj[2]);
      const m00 = jtj[0] + lambda, m11 = jtj[2] + lambda, m01 = jtj[1];
      const dd = m00 * m11 - m01 * m01;
      if (!(Math.abs(dd) > 1e-300)) break;
      dp = -(m11 * jtf[0] - m01 * jtf[1]) / dd;
      dq = -(m00 * jtf[1] - m01 * jtf[0]) / dd;
    }
    const limit = 0.25 * Math.max(P.t1, Q.t1);
    const size = Math.hypot(dp, dq);
    if (size > limit) { dp *= limit / size; dq *= limit / size; }
    const np = clampParam(P, tp + dp), nq = clampParam(Q, tq + dq);
    const moved = Math.abs(np - tp) + Math.abs(nq - tq);
    tp = np; tq = nq;
    if (moved < 1e-15 * Math.max(1, P.t1, Q.t1)) break;
  }
  return { tp, tq, distance: distance(P.at(tp), Q.at(tq)) };
}

function segmentApproach(a, b, c, d) {
  const r = sub(b, a), s = sub(d, c), w = sub(a, c);
  const A = dot2(r, r), B = dot2(r, s), C = dot2(s, s), D = dot2(r, w), E = dot2(s, w);
  const den = A * C - B * B;
  let sN, sD = den, uN, uD = den;
  if (den < 1e-18 * Math.max(1, A * C)) { sN = 0; sD = 1; uN = E; uD = C || 1; }
  else { sN = B * E - C * D; uN = A * E - B * D; if (sN < 0) { sN = 0; uN = E; uD = C; } else if (sN > sD) { sN = sD; uN = E + B; uD = C; } }
  if (uN < 0) { uN = 0; if (-D < 0) sN = 0; else if (-D > A) sN = sD; else { sN = -D; sD = A; } }
  else if (uN > uD) { uN = uD; if (-D + B < 0) sN = 0; else if (-D + B > A) sN = sD; else { sN = -D + B; sD = A; } }
  const sc = Math.abs(sN) < 1e-300 ? 0 : sN / sD, uc = Math.abs(uN) < 1e-300 ? 0 : uN / uD;
  const p = add(a, scale(r, sc)), q = add(c, scale(s, uc));
  return { s: Math.max(0, Math.min(1, sc)), u: Math.max(0, Math.min(1, uc)), distance: distance(p, q) };
}

// Signed area swept by a piece of a parametric curve from t0 to t1 (Green: integral of x dy - y dx, halved).
// Gauss-Legendre on short sub-intervals: exact for cubic spans, to rounding for ellipse arcs.
const GL = [[-0.9602898564975363, 0.1012285362903763], [-0.7966664774136267, 0.2223810344533745], [-0.5255324099163290, 0.3137066458778873], [-0.1834346424956498, 0.3626837833783620],
  [0.1834346424956498, 0.3626837833783620], [0.5255324099163290, 0.3137066458778873], [0.7966664774136267, 0.2223810344533745], [0.9602898564975363, 0.1012285362903763]];
export function pieceArea(pc, t0, t1) {
  const breaks = pc.model ? pc.model.spans.flatMap((span) => [span.t0, span.t0 + pc.model.T]) : [];
  const cuts = [t0, ...breaks.filter((t) => t > Math.min(t0, t1) && t < Math.max(t0, t1)).sort((a, b) => (t1 > t0 ? a - b : b - a)), t1];
  let area = 0;
  for (let k = 0; k + 1 < cuts.length; k++) {
    const a = cuts[k], b = cuts[k + 1];
    const pieces = Math.max(1, (pc.model ? 1 : Math.ceil(Math.abs(b - a) / (Math.PI / 8))));
    for (let i = 0; i < pieces; i++) {
      const lo = a + (b - a) * i / pieces, hi = a + (b - a) * (i + 1) / pieces, half = (hi - lo) / 2, mid = (hi + lo) / 2;
      for (const [x, w] of GL) { const t = mid + half * x; const p = pc.at(t), d = pc.d1(t); area += w * half * (p[0] * d[1] - p[1] * d[0]) / 2; }
    }
  }
  return area;
}

// ---- Exact pieces of profile boundaries ---------------------------------------------------------
// A Bezier piece's signed area contribution (exact: Gauss-Legendre is exact for these polynomials).
export function bezierArea(b) {
  let area = 0;
  for (const [x, w] of GL) { const s = (x + 1) / 2; const p = bezier(b, s), d = bezierD1(b, s); area += w / 2 * (p[0] * d[1] - p[1] * d[0]) / 2; }
  return area;
}
export const bezierSamples = (b, count = 16) => Array.from({ length: count + 1 }, (_, i) => bezier(b, i / count));
export const bezierPoint = bezier;
// An ellipse arc segment { c, m, r, a0, a1 } runs from angle a0 to a1 (either way round).
export function ellipseArcArea(segment) {
  const f = ellipseFrame(segment);
  const pc = { at: (t) => ellipseAt(f, t), d1: (t) => ellipseD1(f, t) };
  return pieceArea(pc, segment.a0, segment.a1);
}
export function ellipseArcSamples(segment, perTurn = 192) {
  const f = ellipseFrame(segment);
  const count = Math.max(2, Math.ceil(Math.abs(segment.a1 - segment.a0) / TAU * perTurn));
  return Array.from({ length: count + 1 }, (_, i) => ellipseAt(f, segment.a0 + (segment.a1 - segment.a0) * i / count));
}
