// Curve forms the drawing writers need (docs/DRAWINGS.md), the pure part.
import { TAU, conicAt, principal } from './drawing.js';

// Numbers in a file: at most `digits` decimals, no trailing zeros, never '-0' or exponent notation.
export function fixed(value, digits = 4) {
  if (!Number.isFinite(value)) throw new Error('A drawing coordinate is not a finite number.');
  const text = value.toFixed(digits).replace(/\.?0+$/, '');
  return text === '-0' || text === '' ? '0' : text;
}

// Cubic Bezier pieces of a conic arc: each piece at most `step` radians of its parameter, its inner control points along the exact
// end tangents at 4/3 tan(step / 4) (the standard construction; affine maps keep it, so it serves ellipses as well as circles). The
// distance from the true arc is at most about 4.6e-6 of the radius for 45-degree pieces (0.002 mm on a 500 mm circle).
export function conicBeziers(curve, step = Math.PI / 4) {
  const count = Math.max(1, Math.ceil(curve.sweep / step - 1e-12));
  const delta = curve.sweep / count, k = 4 / 3 * Math.tan(delta / 4);
  const tangent = (t) => [-curve.u[0] * Math.sin(t) + curve.v[0] * Math.cos(t), -curve.u[1] * Math.sin(t) + curve.v[1] * Math.cos(t)];
  const out = [];
  for (let i = 0; i < count; i++) {
    const t0 = delta * i, t1 = delta * (i + 1);
    const p0 = i === 0 && curve.start ? curve.start : conicAt(curve, t0);
    const p3 = i === count - 1 && curve.end ? curve.end : conicAt(curve, t1);
    const d0 = tangent(t0), d1 = tangent(t1);
    out.push([p0, [p0[0] + d0[0] * k, p0[1] + d0[1] * k], [p3[0] - d1[0] * k, p3[1] - d1[1] * k], p3]);
  }
  return out;
}

// A conic in the principal form CAD formats store: c + a cos s X + b sin s Y with a >= b, X the unit major axis and Y = X turned a
// quarter counter-clockwise, swept counter-clockwise from s0 to s1 (s1 > s0, at most s0 + 2 pi). -> { c, a, b, X, s0, s1, whole }
export function principalConic(curve) {
  const { s1: a, s2: b, x: X } = principal(curve.u, curve.v);
  const Y = [-X[1], X[0]];
  const whole = Math.abs(curve.sweep - TAU) <= 1e-12;
  const param = (p) => {
    const d = [p[0] - curve.c[0], p[1] - curve.c[1]];
    let s = Math.atan2((d[0] * Y[0] + d[1] * Y[1]) / (b || 1), (d[0] * X[0] + d[1] * X[1]) / a);
    if (s < 0) s += TAU;
    return s;
  };
  if (whole) return { c: curve.c, a, b, X, s0: 0, s1: TAU, whole: true };
  const ccw = curve.u[0] * curve.v[1] - curve.u[1] * curve.v[0] > 0;
  const start = curve.start ?? conicAt(curve, 0), end = curve.end ?? conicAt(curve, curve.sweep);
  let s0 = param(ccw ? start : end), s1 = param(ccw ? end : start);
  while (s1 <= s0) s1 += TAU;
  return { c: curve.c, a, b, X, s0, s1, whole: false };
}
export const isRound = (form) => Math.abs(form.a - form.b) <= 1e-9 * Math.max(1, form.a);
