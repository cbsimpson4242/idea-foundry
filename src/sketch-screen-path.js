// Screen paths of finished sketches, re-projected on every camera frame (sketch-ui.js): the SVG path data of world polylines.
//
// The polylines are the sketch's sampled curves and profile loops, so many of their points fall on a nearly straight run once
// on screen (a small circle drawn with 96 samples). A point whose removal moves the drawn line by at most `tolerance` pixels is
// left out (Douglas-Peucker in screen space); the first and last points always stay. Numbers are written with two decimals,
// as Number#toFixed(2) writes them, by a faster formatter.

export const SCREEN_TOLERANCE = 0.2;

// `value.toFixed(2)` for the values a screen path holds (toFixed itself beyond 1e9, for NaN or infinities and near a tie).
export function fixed2(value) {
  const size = value < 0 ? -value : value;
  if (!(size < 1e9)) return value.toFixed(2);
  const hundredths = size * 100, below = Math.floor(hundredths);
  // Near a tie the product's own rounding decides; toFixed rounds the exact value.
  if (Math.abs(hundredths - below - 0.5) < 1e-6) return value.toFixed(2);
  const n = Math.round(hundredths), whole = Math.floor(n / 100), fraction = n - whole * 100;
  return (value < 0 ? '-' : '') + whole + (fraction < 10 ? '.0' : '.') + fraction;
}

// Marks in `keep` the points of xy[from..to] (inclusive, point indices) to draw so that no left-out point is further than
// `tolerance` from the segment between the kept points around it.
function simplify(xy, from, to, tolerance, keep) {
  const stack = [from, to];
  const limit = tolerance * tolerance;
  while (stack.length) {
    const b = stack.pop(), a = stack.pop();
    if (b - a < 2) continue;
    const ax = xy[a * 2], ay = xy[a * 2 + 1], dx = xy[b * 2] - ax, dy = xy[b * 2 + 1] - ay, length2 = dx * dx + dy * dy;
    let worst = -1, at = -1;
    for (let i = a + 1; i < b; i++) {
      const px = xy[i * 2] - ax, py = xy[i * 2 + 1] - ay;
      let d2;
      if (length2 === 0) d2 = px * px + py * py;
      else {
        const t = Math.max(0, Math.min(1, (px * dx + py * dy) / length2));
        const ex = px - t * dx, ey = py - t * dy;
        d2 = ex * ex + ey * ey;
      }
      if (d2 > worst) { worst = d2; at = i; }
    }
    if (worst > limit) { keep[at] = 1; stack.push(a, at, at, b); }
  }
}

// The path data of one polyline: `points` world x, y, z (flat), `project([x, y, z])` -> { x, y } on screen, `close` ends it with
// Z. The same text svgPath (sketch-ui.js) writes, less the points within `tolerance` of the line drawn.
export function screenPath(points, close, project, tolerance = SCREEN_TOLERANCE) {
  const count = points.length / 3;
  if (!count) return close ? ' Z' : '';
  const xy = new Float64Array(count * 2);
  let finite = true;
  for (let i = 0; i < count; i++) {
    const q = project([points[i * 3], points[i * 3 + 1], points[i * 3 + 2]]);
    xy[i * 2] = q.x; xy[i * 2 + 1] = q.y;
    if (!Number.isFinite(q.x) || !Number.isFinite(q.y)) finite = false;
  }
  const keep = new Uint8Array(count);
  keep[0] = 1; keep[count - 1] = 1;
  if (finite && tolerance > 0) simplify(xy, 0, count - 1, tolerance, keep);
  else keep.fill(1);
  let d = '';
  for (let i = 0; i < count; i++) {
    if (!keep[i]) continue;
    d += (i ? ' L' : 'M') + fixed2(xy[i * 2]) + ',' + fixed2(xy[i * 2 + 1]);
  }
  return close ? d + ' Z' : d;
}
