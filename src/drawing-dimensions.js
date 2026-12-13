// How a measured dimension or note looks on paper (docs/DRAWINGS.md, "Dimensions and notes"), the pure part: dimension lines,
// extension lines with a small gap and overshoot, filled arrowheads (turned outside when there is no room between them), the value
// text kept upright and readable, leaders and notes, as strokes, fills and texts in sheet millimetres for the plot (drawing-plot.js),
// so the sheet on screen and the PDF, SVG and DXF draw the same lines. No DOM.
import { textWidth } from './drawing-plot.js';

export const DIMENSION_WEIGHT = 0.25; // ISO 128-20 line group 0.5: dimension, extension and leader lines are thin (0.25 mm)
export const EXTENSION_GAP = 1;       // mm between the feature and the start of an extension line
export const EXTENSION_OVERSHOOT = 2; // mm an extension line goes past the dimension line
export const TEXT_GAP = 1;            // mm between a dimension line and its text
export const UNITS_SIZE = 2.5;        // mm: the sheet's "Dimensions in mm" line
// A diameter of a partial circle or cylinder (only one side of it drawn) is a single arrow to the side drawn and a dimension line
// carried this far past the centre (ISO 129-1: shortened, the other arrow left out), at most half the radius on paper.
export const HALF_OVERSHOOT = 3;      // mm

// Which side of a partial circle a diameter's single arrow goes to, by the label's direction `u` from the centre: 'near' (u's side is
// drawn, the far side is not), 'far' (the opposite), or null (both or neither are drawn: two arrows across, as for a whole circle).
// `arcs`: drawing-measure.js circleSpans, paper angles counter-clockwise; null for a whole circle.
export function singleArrowSide(arcs, u) {
  if (!Array.isArray(arcs) || !arcs.length) return null;
  const angle = Math.atan2(u[1], u[0]);
  const on = (t) => arcs.some(([start, sweep]) => {
    const along = (((t - start) % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
    return along <= sweep + 1e-6 || along >= 2 * Math.PI - 1e-6;
  });
  const near = on(angle), far = on(angle + Math.PI);
  return near === far ? null : near ? 'near' : 'far';
}

const sub = (a, b) => [a[0] - b[0], a[1] - b[1]];
const add = (a, b) => [a[0] + b[0], a[1] + b[1]];
const scale = (a, k) => [a[0] * k, a[1] * k];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1];
const cross = (a, b) => a[0] * b[1] - a[1] * b[0];
const length = (a) => Math.hypot(a[0], a[1]);
const unit = (a, fallback = [1, 0]) => { const l = length(a); return l > 1e-12 ? [a[0] / l, a[1] / l] : fallback; };
const perp = (a) => [-a[1], a[0]];
const line = (a, b) => ({ kind: 'line', a, b });

// Helvetica's widths of the few characters a dimension adds beyond ASCII (1/1000 em): Ø, °, ±.
const EXTRA = { 'Ø': 778, '°': 400, '±': 584 };
export function dimensionTextWidth(text, size) {
  let extra = 0, rest = '';
  for (const char of String(text)) { if (EXTRA[char] !== undefined) extra += EXTRA[char]; else rest += char; }
  return textWidth(rest, size) + extra * size / 1000;
}
// The direction text runs along a line in `dir`, turned so it reads from the bottom or from the right (never upside down).
export function uprightDirection(dir) {
  const angle = Math.atan2(dir[1], dir[0]);
  if (angle > Math.PI / 2 + 1e-9 || angle <= -Math.PI / 2 + 1e-9) return [0 - dir[0], 0 - dir[1]];
  return [dir[0], dir[1]];
}

// The graphics of one measured annotation (drawing-measure.js measureSheet entry) with the sheet's style. `view`: its view (a note
// is placed from view.at). -> { strokes, fills, texts, hit: { curves, boxes }, label: sheet point of its label }
export function annotationGraphics(measured, style, view) {
  const { annotation, shape } = measured;
  const lost = measured.state === 'lost';
  const strokes = [], fills = [], texts = [], boxes = [];
  const tag = { view: annotation.view, annotation: annotation.id, ...(lost ? { lost: true } : {}) };
  const stroke = (curve) => strokes.push({ layer: 'dimension', weight: DIMENSION_WEIGHT, dash: null, curve, ...tag });
  const A = style.arrow, size = style.text;
  const arrow = (tip, toward) => {
    const d = unit(toward), n = perp(d);
    const back = sub(tip, scale(d, A));
    fills.push({ layer: 'dimension', points: [tip, add(back, scale(n, A / 6)), sub(back, scale(n, A / 6))], ...tag });
  };
  // Text centred on `centre` (a point on the line it belongs to), running along `along` (made upright), `gap` above that line.
  const text = (value, centre, along = [1, 0], gap = TEXT_GAP, strike = lost) => {
    const t = uprightDirection(unit(along)), u = perp(t);
    const width = dimensionTextWidth(value, size);
    const start = add(sub(centre, scale(t, width / 2)), scale(u, gap));
    const angle = Math.atan2(t[1], t[0]) * 180 / Math.PI;
    texts.push({ layer: 'dimension', at: start, size, text: value, ...(Math.abs(angle) > 1e-9 ? { angle } : {}), ...tag });
    const top = scale(u, size * 0.9), right = scale(t, width), low = scale(u, -size * 0.25);
    boxes.push([add(start, low), add(add(start, right), low), add(add(start, right), top), add(start, top)]);
    // A lost dimension's value is struck through (on paper too, where there is no warning colour).
    if (strike) stroke(line(add(start, scale(u, size * 0.33)), add(add(start, right), scale(u, size * 0.33))));
    return { start, width, t, u };
  };
  if (annotation.kind === 'note') {
    const at = [view.at[0] + annotation.at[0], view.at[1] + annotation.at[1]];
    const width = dimensionTextWidth(measured.text, size);
    texts.push({ layer: 'dimension', at, size, text: measured.text, ...tag });
    boxes.push([add(at, [-0.5, -size * 0.3]), add(at, [width + 0.5, -size * 0.3]), add(at, [width + 0.5, size * 0.95]), add(at, [-0.5, size * 0.95])]);
    const target = shape?.target && measured.place ? shape.target : null;
    if (target) {
      const middle = add(at, [width / 2, size * 0.35]);
      const place = measured.place, k = measured.k;
      let end;
      if (target.kind === 'point') end = place(target.p);
      else if (target.kind === 'circle') { const c = place(target.c); end = add(c, scale(unit(sub(middle, c)), target.r * k)); }
      else { const a = place(target.a), n = perp(target.axis); end = add(a, scale(n, (dot(sub(middle, a), n) >= 0 ? 1 : -1) * target.r * k)); }
      const start = end[0] < middle[0] ? add(at, [-1, size * 0.35]) : add(at, [width + 1, size * 0.35]);
      if (length(sub(end, start)) > A) { stroke(line(start, end)); arrow(end, sub(end, start)); }
    }
    return { strokes, fills, texts, hit: { curves: strokes.map((item) => item.curve), boxes }, label: at };
  }
  if (!shape || !measured.place) return { strokes, fills, texts, hit: { curves: [], boxes }, label: null };
  const place = measured.place, k = measured.k;
  const anchor = place(measured.anchor);
  const label = add(anchor, annotation.at);
  if (shape.type === 'linear' && (shape.half === 'p' || shape.half === 'q')) {
    // A diameter of a part of a cylinder that reaches one silhouette only: an extension line from that silhouette, a single arrow on
    // it, and the dimension line carried just past the axis (and on under the text).
    const here = place(shape.half === 'p' ? shape.p : shape.q), there = place(shape.half === 'p' ? shape.q : shape.p);
    const axisPoint = scale(add(here, there), 0.5);
    const dir = unit(sub(axisPoint, here)), n = perp(dir);
    const H1 = add(here, scale(n, dot(sub(label, here), n)));
    const reach = length(sub(H1, here));
    if (reach > EXTENSION_GAP) {
      const d = scale(sub(H1, here), 1 / reach);
      stroke(line(add(here, scale(d, EXTENSION_GAP)), add(H1, scale(d, EXTENSION_OVERSHOOT))));
    }
    const half = length(sub(axisPoint, here));
    const along = dot(sub(label, H1), dir);
    const width = dimensionTextWidth(measured.text, size);
    const past = half + Math.min(HALF_OVERSHOOT, half / 2);
    const lo = Math.min(0, along - width / 2 - 0.5), hi = Math.max(past, along + width / 2 + 0.5);
    stroke(line(add(H1, scale(dir, lo)), add(H1, scale(dir, hi))));
    arrow(H1, scale(dir, -1));
    text(measured.text, add(H1, scale(dir, along)), dir);
    return { strokes, fills, texts, hit: { curves: strokes.map((item) => item.curve), boxes }, label };
  }
  if (shape.type === 'linear') {
    const p = place(shape.p), q = place(shape.q), dir = unit(shape.dir), n = perp(dir);
    const P1 = add(p, scale(n, dot(sub(label, p), n))), Q1 = add(q, scale(n, dot(sub(label, q), n)));
    for (const [from, to] of [[p, P1], [q, Q1]]) {
      const reach = length(sub(to, from));
      if (reach <= EXTENSION_GAP) continue;
      const d = scale(sub(to, from), 1 / reach);
      stroke(line(add(from, scale(d, EXTENSION_GAP)), add(to, scale(d, EXTENSION_OVERSHOOT))));
    }
    const span = length(sub(Q1, P1));
    const t = span > 1e-9 ? scale(sub(Q1, P1), 1 / span) : dir;
    const along = dot(sub(label, P1), t);
    const width = dimensionTextWidth(measured.text, size);
    const inside = span >= 2 * A + 1;
    // The dimension line, carried on under its text where the text is outside the extension lines, and past the arrows put outside.
    let lo = Math.min(0, along - width / 2 - 0.5), hi = Math.max(span, along + width / 2 + 0.5);
    if (!inside) { lo = Math.min(lo, -A - 2); hi = Math.max(hi, span + A + 2); }
    stroke(line(add(P1, scale(t, lo)), add(P1, scale(t, hi))));
    arrow(P1, scale(t, inside ? -1 : 1));
    arrow(Q1, scale(t, inside ? 1 : -1));
    text(measured.text, add(P1, scale(t, along)), t);
    return { strokes, fills, texts, hit: { curves: strokes.map((item) => item.curve), boxes }, label };
  }
  if (shape.type === 'radial') {
    const c = place(shape.c), R = shape.r * k;
    const u = unit(annotation.at, [Math.SQRT1_2, Math.SQRT1_2]);
    const reach = length(annotation.at);
    const near = add(c, scale(u, R)), far = sub(c, scale(u, R));
    const width = dimensionTextWidth(measured.text, size);
    // A diameter of a circle not drawn whole, with only one of the two sides the leader meets drawn: a single arrow to that side and
    // the line shortened just past the centre (ISO 129-1), instead of an arrow to nothing.
    const single = shape.diameter ? singleArrowSide(shape.arcs, u) : null;
    const past = Math.min(HALF_OVERSHOOT, R / 2);
    if (single === 'near') {
      // The arrow on the drawn side, at the label's side; the line from the label (or the arrow) through the centre and a little past.
      stroke(line(sub(c, scale(u, past)), reach > R + 0.5 ? label : near));
      arrow(near, u);
      if (reach > R + 0.5) {
        const side = u[0] >= 0 ? 1 : -1;
        stroke(line(label, add(label, [side * (width + 1), 0])));
        text(measured.text, add(label, [side * (width / 2 + 0.5), 0]), [1, 0]);
      } else text(measured.text, add(c, scale(u, dot(annotation.at, u))), u);
      return { strokes, fills, texts, hit: { curves: strokes.map((item) => item.curve), boxes }, label };
    }
    if (single === 'far') {
      // The drawn side is opposite the label: the arrow there, the line through the centre towards the label, shortened past the centre
      // when the label is inside the circle.
      stroke(line(far, reach > R + 0.5 ? label : add(c, scale(u, Math.max(past, Math.min(reach, R))))));
      arrow(far, scale(u, -1));
      if (reach > R + 0.5) {
        const side = u[0] >= 0 ? 1 : -1;
        stroke(line(label, add(label, [side * (width + 1), 0])));
        text(measured.text, add(label, [side * (width / 2 + 0.5), 0]), [1, 0]);
      } else text(measured.text, add(c, scale(u, dot(annotation.at, u))), u);
      return { strokes, fills, texts, hit: { curves: strokes.map((item) => item.curve), boxes }, label };
    }
    if (reach > R + 0.5) {
      // Outside: a leader through the centre (a diameter from the far side), a shoulder, and the text on it.
      stroke(line(shape.diameter ? far : c, label));
      if (shape.diameter) arrow(far, scale(u, -1));
      arrow(near, u);
      const side = u[0] >= 0 ? 1 : -1;
      const shoulder = add(label, [side * (width + 1), 0]);
      stroke(line(label, shoulder));
      text(measured.text, add(label, [side * (width / 2 + 0.5), 0]), [1, 0]);
    } else {
      stroke(line(shape.diameter ? far : c, near));
      if (shape.diameter) arrow(far, scale(u, -1));
      arrow(near, u);
      text(measured.text, add(c, scale(u, dot(annotation.at, u))), u);
    }
    return { strokes, fills, texts, hit: { curves: strokes.map((item) => item.curve), boxes }, label };
  }
  if (shape.type === 'angle') {
    const v = place(shape.v);
    const [v1, v2] = shape.d;
    const rho = Math.max(2, length(annotation.at));
    const sweep = Math.atan2(cross(v1, v2), dot(v1, v2));
    const sign = sweep >= 0 ? 1 : -1;
    const arc = { kind: 'conic', c: v, u: scale(v1, rho), v: scale(perp(v1), rho * sign), sweep: Math.abs(sweep) };
    if (Math.abs(sweep) > 1e-9) stroke(arc);
    // Extension lines where the arc is past the drawn edge.
    shape.segments.forEach((segment, i) => {
      const d = shape.d[i];
      const ends = segment.map((point) => dot(sub(place(point), v), d));
      const reach = Math.max(0, ...ends);
      if (rho > reach + EXTENSION_GAP) stroke(line(add(v, scale(d, reach + EXTENSION_GAP)), add(v, scale(d, rho + EXTENSION_OVERSHOOT))));
    });
    const inside = rho * Math.abs(sweep) >= 2 * A + 1;
    const startTangent = scale(perp(v1), sign), endTangent = scale(perp(v2), sign);
    arrow(add(v, scale(v1, rho)), scale(startTangent, inside ? -1 : 1));
    arrow(add(v, scale(v2, rho)), scale(endTangent, inside ? 1 : -1));
    // Upright text, outside the arc on the label's side.
    const width = dimensionTextWidth(measured.text, size);
    const out = unit(annotation.at, unit(add(v1, v2)));
    const centre = add(v, scale(out, rho + size * 0.5 + Math.abs(out[0]) * width / 2));
    text(measured.text, add(centre, [0, -size * 0.35 - TEXT_GAP]), [1, 0]);
    return { strokes, fills, texts, hit: { curves: strokes.map((item) => item.curve), boxes }, label };
  }
  return { strokes, fills, texts, hit: { curves: [], boxes }, label };
}

// annotationGraphics, or null where an annotation cannot be laid out (data that no validation lets in): one such annotation never
// stops a sheet from being drawn or exported.
export function graphicsOf(measured, style, view) {
  try { return annotationGraphics(measured, style, view); } catch { return null; }
}

// Where a new dimension's label goes by default (sheet mm from its anchor, drawing-measure.js), given its shape and the sheet point
// the user clicked: the click itself. Kept as a function so the editor and the tests place labels the same way.
export const labelOffset = (anchor, click) => [click[0] - anchor[0], click[1] - anchor[1]];
