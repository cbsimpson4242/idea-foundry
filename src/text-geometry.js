// Exact 2D pieces of text outlines (sketch-text.js, sketch-text-fonts.js): a piece is given by its control points, [a, b] a line,
// [a, q, b] a quadratic and [a, b, c, d] a cubic Bezier. Pure maths, no DOM, no kernel.
//
// segmentsMeet tells whether two pieces cross or touch: the pieces are split in halves (de Casteljau, exact) until each is flat
// within the tolerance or their control-point boxes (which contain them) are apart, and two flat pieces meet when their chords
// come within the tolerance plus how far each piece is from its chord. It never misses a meeting (a box always contains its
// piece) and errs only towards "meet" for pieces closer than about three tolerances.

const lerp = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];

// The cubic Bezier of a piece (a quadratic is degree-elevated exactly; a line has its thirds as inner control points).
export function toCubic(p) {
  if (p.length === 4) return p;
  if (p.length === 3) return [p[0], lerp(p[0], p[1], 2 / 3), lerp(p[2], p[1], 2 / 3), p[2]];
  return [p[0], lerp(p[0], p[1], 1 / 3), lerp(p[0], p[1], 2 / 3), p[1]];
}

// The point at parameter t (de Casteljau, any degree).
export function pointAt(p, t) {
  let points = p;
  while (points.length > 1) { const next = []; for (let i = 0; i + 1 < points.length; i++) next.push(lerp(points[i], points[i + 1], t)); points = next; }
  return points[0];
}
// The two halves of a piece at t, each of the same degree.
export function split(p, t = 0.5) {
  const left = [p[0]], right = [p.at(-1)];
  let points = p;
  while (points.length > 1) {
    const next = [];
    for (let i = 0; i + 1 < points.length; i++) next.push(lerp(points[i], points[i + 1], t));
    left.push(next[0]); right.push(next.at(-1));
    points = next;
  }
  return [left, right.reverse()];
}

export function boxOf(p) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const [x, y] of p) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  return [x0, y0, x1, y1];
}
export const boxesApart = (a, b, pad = 0) => a[0] > b[2] + pad || b[0] > a[2] + pad || a[1] > b[3] + pad || b[1] > a[3] + pad;

// How far the inner control points are from the chord (0 for a line): the piece lies within that distance of its chord.
function flatness(p) {
  if (p.length === 2) return 0;
  const a = p[0], b = p.at(-1);
  const dx = b[0] - a[0], dy = b[1] - a[1], length = Math.hypot(dx, dy);
  let far = 0;
  for (let i = 1; i + 1 < p.length; i++) {
    const rx = p[i][0] - a[0], ry = p[i][1] - a[1];
    const d = length > 0 ? Math.abs(dx * ry - dy * rx) / length : Math.hypot(rx, ry);
    if (d > far) far = d;
  }
  return far;
}

// The shortest distance between the segments ab and cd.
export function segmentDistance(a, b, c, d) {
  const cross = (o, p, q) => (p[0] - o[0]) * (q[1] - o[1]) - (p[1] - o[1]) * (q[0] - o[0]);
  const d1 = cross(c, d, a), d2 = cross(c, d, b), d3 = cross(a, b, c), d4 = cross(a, b, d);
  if (((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0))) return 0;
  const toSegment = (p, s, e) => {
    const vx = e[0] - s[0], vy = e[1] - s[1], ll = vx * vx + vy * vy;
    const t = ll > 0 ? Math.max(0, Math.min(1, ((p[0] - s[0]) * vx + (p[1] - s[1]) * vy) / ll)) : 0;
    return Math.hypot(p[0] - s[0] - vx * t, p[1] - s[1] - vy * t);
  };
  return Math.min(toSegment(a, c, d), toSegment(b, c, d), toSegment(c, a, b), toSegment(d, a, b));
}

// Whether two pieces cross or touch (see the header).
export function segmentsMeet(a, b, tolerance, depth = 0) {
  if (boxesApart(boxOf(a), boxOf(b), tolerance)) return false;
  const fa = flatness(a), fb = flatness(b);
  if ((fa <= tolerance && fb <= tolerance) || depth > 48) return segmentDistance(a[0], a.at(-1), b[0], b.at(-1)) <= tolerance + fa + fb;
  const ba = boxOf(a), bb = boxOf(b);
  const splitFirst = fa > tolerance && (fb <= tolerance || Math.hypot(ba[2] - ba[0], ba[3] - ba[1]) >= Math.hypot(bb[2] - bb[0], bb[3] - bb[1]));
  if (splitFirst) { const [l, r] = split(a); return segmentsMeet(l, b, tolerance, depth + 1) || segmentsMeet(r, b, tolerance, depth + 1); }
  const [l, r] = split(b);
  return segmentsMeet(a, l, tolerance, depth + 1) || segmentsMeet(a, r, tolerance, depth + 1);
}

// Signed area contribution of a piece, ∮ (x dy - y dx) / 2 along it (exact for lines and Beziers).
export function pieceArea(p) {
  if (p.length === 2) return (p[0][0] * p[1][1] - p[1][0] * p[0][1]) / 2;
  const [p0, p1, p2, p3] = toCubic(p);
  const c = (a, b) => a[0] * b[1] - a[1] * b[0];
  return (6 * c(p0, p1) + 3 * c(p0, p2) + c(p0, p3) + 3 * c(p1, p2) + 3 * c(p1, p3) + 6 * c(p2, p3)) / 20;
}

// Sample points of a piece for display and containment only, from its start (included) to its end (excluded): enough that the
// polyline stays within `tolerance` of the curve.
export function samplePiece(p, tolerance, out = []) {
  if (p.length === 2) { out.push(p[0]); return out; }
  const n = Math.max(2, Math.min(24, Math.ceil(Math.sqrt(flatness(p) / Math.max(tolerance, 1e-12)))));
  for (let i = 0; i < n; i++) out.push(pointAt(p, i / n));
  return out;
}
