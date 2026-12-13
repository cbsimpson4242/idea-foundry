// The Dimension and Note tools of the sheet editor (docs/DRAWINGS.md, "Dimensions and notes"), the pure part: what is under the
// pointer (a drawn curve, or an end or centre point of the model edge it came from), and the dimension one or two picks and the label
// position make, chosen as the sketch's Dimension tool chooses (sketch-dimension.js): a straight edge gives its length, or a
// Horizontal or Vertical distance between its ends when the label is dragged beside it; a circle or an arc its diameter where the
// body's arcs of that circle cover some direction and its opposite (a circle, an arc of more than half a turn, a double-D's two arcs),
// else its radius, a cylinder's silhouette the same by the cylinder's pieces (a fillet's face, a slot's half-round end: its radius);
// two points (ends, or the centres of
// circles and arcs) a distance, Horizontal, Vertical or Aligned by where the label is; two parallel edges their distance; two other
// straight edges the angle between them, in the sector of the label. No DOM.
import { orientFor } from './sketch-dimension.js';
import { ALONG_AXIS, PARALLEL, angleSector, measureAnnotation, refFromSource, sourceGeometry, vertexTooFar } from './drawing-measure.js';
import { conicAt } from './drawing.js';
import { viewScale } from './drawing-views.js';

const sub = (a, b) => [a[0] - b[0], a[1] - b[1]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1];
const cross = (a, b) => a[0] * b[1] - a[1] * b[0];
const length = (a) => Math.hypot(a[0], a[1]);
const dot3 = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const TAU = Math.PI * 2;
// Diameter or radius (docs/DRAWINGS.md, "Dimensions and notes": the Ø / R rule): a diameter where the directions a circle or cylinder
// covers about its axis include some direction together with its opposite, so it can be measured across; a radius otherwise. `q`
// (drawing-kernel.js modelTable, turnAcross) is how much of the covered directions has the opposite direction covered too, in radians;
// more than ACROSS is a diameter. ACROSS keeps a half round whose ends are off by up to 1e-6 rad each (q 4e-6 at most) a radius, and
// makes two lands facing each other over 1e-4 rad or more (q 2e-4) a diameter. An item without `q` (a table made by hand) counts its
// turn as one arc: q = 2 (turn - π) over half a turn.
export const ACROSS = 1e-5;
export const acrossOf = (item) => item.q ?? 2 * Math.max(0, Math.min(item.t ?? item.w, TAU) - Math.PI);
export const isDiameter = (item) => acrossOf(item) > ACROSS;

function segmentDistance(p, a, b) {
  const d = sub(b, a), l2 = dot(d, d);
  const s = l2 > 0 ? Math.max(0, Math.min(1, dot(sub(p, a), d) / l2)) : 0;
  return length(sub(p, [a[0] + d[0] * s, a[1] + d[1] * s]));
}
// The distance from p to a drawn curve (view-plane model mm), conics and Beziers by a fine polyline (picking only, never a value).
export function curveDistance(p, g) {
  if (g.kind === 'line') return segmentDistance(p, g.a, g.b);
  const points = [];
  if (g.kind === 'conic') for (let i = 0; i <= 96; i++) points.push(conicAt(g, g.sweep * i / 96));
  else if (g.kind === 'bezier') {
    for (let i = 0; i <= 32; i++) {
      const s = i / 32, r = 1 - s;
      points.push([0, 1].map((axis) => r * r * r * g.p[0][axis] + 3 * r * r * s * g.p[1][axis] + 3 * r * s * s * g.p[2][axis] + s * s * s * g.p[3][axis]));
    }
  } else return Infinity;
  let best = Infinity;
  for (let i = 0; i + 1 < points.length; i++) best = Math.min(best, segmentDistance(p, points[i], points[i + 1]));
  return best;
}

// Whether a line class is drawn with the view's settings (only what is drawn can be picked).
const drawn = (view, cls) => cls === 'visible' || cls === 'outline' || ((cls === 'hidden' || cls === 'outline-hidden') && view.hidden === 'dashed')
  || (cls === 'smooth' && view.tangent !== 'off') || (cls === 'smooth-hidden' && view.hidden === 'dashed' && view.tangent !== 'off');
const seenAlongAxis = (edge, frame) => edge.k === 'circle' && Math.abs(Math.abs(dot3(edge.x, frame.normal)) - 1) <= ALONG_AXIS;

// What is under sheet point `at` in one view: a point ({ kind: 'point', view, source, p: 'a' | 'b' | 'c', at }) within `pointReach`
// (sheet mm) of an end of a drawn edge or the centre of a circle seen along its axis, else the nearest drawn curve
// ({ kind: 'curve', view, source, g: the drawn curve in view-plane mm }) within `curveReach`. null when nothing is near.
export function pickAt(sheet, view, result, frame, at, { pointReach = 1.5, curveReach = 1.2 } = {}) {
  if (!result?.anchor || !result.curves) return null;
  const k = viewScale(sheet, view);
  const q = [result.anchor[0] + (at[0] - view.at[0]) / k, result.anchor[1] + (at[1] - view.at[1]) / k];
  const P = (p) => [dot3(p, frame.right), dot3(p, frame.up)];
  let point = null, pointDistance = pointReach / k;
  let curve = null, curveDistanceBest = curveReach / k;
  const seen = new Set();
  for (const item of result.curves) {
    if (!item.s || !drawn(view, item.c)) continue;
    const distance = curveDistance(q, item.g);
    if (distance < curveDistanceBest) { curveDistanceBest = distance; curve = { kind: 'curve', view: view.id, source: item.s, g: item.g, cls: item.c }; }
    if (item.s.e === undefined) continue;
    const key = `${item.s.b}/${item.s.e}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const edge = sourceGeometry(result, item.s);
    if (!edge) continue;
    const ends = [];
    if (edge.k === 'line' || (edge.k === 'circle' && edge.w < TAU - 1e-9) || edge.k === 'curve') ends.push(['a', edge.a], ['b', edge.b]);
    if (seenAlongAxis(edge, frame)) ends.push(['c', edge.c]);
    for (const [which, p3] of ends) {
      const distance = length(sub(P(p3), q));
      if (distance < pointDistance) { pointDistance = distance; point = { kind: 'point', view: view.id, source: { b: item.s.b, e: item.s.e }, p: which, at: P(p3) }; }
    }
  }
  return point ?? curve;
}

// The picks as stored references (drawing-measure.js refFromSource) with their table records.
const asRef = (result, pick, options = {}) => refFromSource(result, pick.source, { ...(pick.p ? { p: pick.p } : {}), ...options });

// The dimension the picks and the label (sheet point) make in `view`: { annotation } (without an id), { need: words } (one more pick
// is needed) or { error: words }. `results`: view id -> result; `frame`: the view's frame.
export function dimensionFor(sheet, view, result, frame, picks, label) {
  if (!picks.length) return { need: 'Pick an edge, a circle, an arc or a point to dimension.' };
  if (picks.some((pick) => pick.view !== view.id)) return { error: 'Pick things of one view: a dimension measures in one view.' };
  const k = viewScale(sheet, view);
  const toSheet = (p) => [view.at[0] + k * (p[0] - result.anchor[0]), view.at[1] + k * (p[1] - result.anchor[1])];
  const geometry = (pick) => sourceGeometry(result, pick.source);
  const finish = (annotation) => {
    const refs = annotation.refs;
    if (refs.some((ref) => !ref)) return { error: 'That cannot be measured.' };
    const measured = measureAnnotation({ ...annotation, at: [0, 0] }, refs.map((ref) => ref.g), frame, null);
    if (measured.problem) return { error: `This dimension cannot be shown here: ${measured.problem}.` };
    const anchor = toSheet(measured.anchor);
    if (annotation.kind === 'angle' && vertexTooFar(sheet, view, anchor)) return { error: 'These edges are so nearly parallel that they meet too far off the sheet to show their angle.' };
    const at = [label[0] - anchor[0], label[1] - anchor[1]];
    const made = { ...annotation, view: view.id, at };
    // An angle stores the sector its label is in, which decides it while the label is on the vertex.
    const sector = angleSector(sheet, made);
    return { annotation: sector ? { ...made, sector } : made };
  };
  // A circle or an arc stands for its centre when it is measured to something else.
  const asPoint = (pick) => {
    if (pick.kind === 'point') return asRef(result, pick);
    const g = geometry(pick);
    return pick.source.e !== undefined && g && seenAlongAxis(g, frame) ? asRef(result, { ...pick, p: 'c' }) : null;
  };
  const isLine = (pick) => pick.kind === 'curve' && pick.source.e !== undefined && geometry(pick)?.k === 'line';
  if (picks.length === 1) {
    const [pick] = picks;
    if (pick.kind === 'point') return { need: 'Pick a second point, or the centre of a circle, to measure to.' };
    const g = geometry(pick);
    if (!g) return { error: 'That line has no model edge to measure.' };
    if (pick.source.f !== undefined) {
      // A diameter where the cylinder covers some direction about its axis together with its opposite, a radius otherwise (ISO 129-1,
      // ASME Y14.5: a shaft with a keyway or two flats is a diameter; a fillet's face, a slot's half-round end a radius). The body's
      // pieces of the cylinder count together in each band along the axis the face is in (`q`, drawing-kernel.js modelTable: a hole
      // made of two half faces is whole; two half holes at different heights are half a turn each, nothing opposite).
      if (g.y) return finish({ kind: isDiameter(g.y) ? 'diameter' : 'radius', refs: [asRef(result, pick)] });
      return { error: 'Only a cylinder\'s silhouettes have a diameter or a radius.' };
    }
    if (g.k === 'line') {
      const P = (p) => toSheet([dot3(p, frame.right), dot3(p, frame.up)]);
      const orient = orientFor(P(g.a), P(g.b), label);
      if (orient === 'aligned') return finish({ kind: 'length', refs: [asRef(result, pick)] });
      return finish({ kind: 'distance', orient, refs: [asRef(result, { ...pick, p: 'a' }), asRef(result, { ...pick, p: 'b' })] });
    }
    if (g.k === 'circle') {
      if (!seenAlongAxis(g, frame)) return { error: 'This circle is seen at a slant here: dimension it in a view along its axis.' };
      // A diameter where the body's arcs of the circle together cover some direction and its opposite (a circle, an arc of more than
      // half a turn, two semicircles of a hole of two half faces, two arcs facing each other across a double-D), a radius otherwise.
      return finish({ kind: isDiameter(g) ? 'diameter' : 'radius', refs: [asRef(result, pick)] });
    }
    return { error: 'This curve has no dimension of its own: pick its end points.' };
  }
  const [first, second] = picks;
  if (first.source.b === second.source.b && first.source.e === second.source.e && first.source.f === second.source.f && first.p === second.p) return { error: 'Pick two different things.' };
  if (isLine(first) && isLine(second)) {
    const P = (p) => [dot3(p, frame.right), dot3(p, frame.up)];
    const [g1, g2] = [geometry(first), geometry(second)];
    const d1 = sub(P(g1.b), P(g1.a)), d2 = sub(P(g2.b), P(g2.a));
    const sine = Math.abs(cross(d1, d2)) / (length(d1) * length(d2) || 1);
    const refs = [asRef(result, first), asRef(result, second)];
    if (sine <= PARALLEL) return finish({ kind: 'parallel', refs });
    return finish({ kind: 'angle', refs });
  }
  const p = asPoint(first), q = asPoint(second);
  if (!p || !q) {
    if (isLine(first) || isLine(second)) return { error: 'Measure two points or two straight edges: a point to an edge is not measured yet.' };
    return { error: 'Measure between end points or the centres of circles and arcs.' };
  }
  const P = (ref) => {
    const g = ref.g;
    const point = ref.p === 'c' ? g.c : ref.p === 'a' ? g.a : g.b;
    return toSheet([dot3(point, frame.right), dot3(point, frame.up)]);
  };
  return finish({ kind: 'distance', orient: orientFor(P(p), P(q), label), refs: [p, q] });
}

// The target of a note's leader from a pick: a point, a straight edge at the picked place (`u` along it), a circle, a silhouette.
export function leaderFor(result, frame, pick, at3 = null) {
  if (pick.kind === 'point') return asRef(result, pick);
  const g = sourceGeometry(result, pick.source);
  if (!g) return null;
  if (pick.source.e !== undefined && g.k === 'line' && at3) {
    const P = (p) => [dot3(p, frame.right), dot3(p, frame.up)];
    const a = P(g.a), b = P(g.b), d = sub(b, a), l2 = dot(d, d);
    const u = l2 > 0 ? Math.max(0, Math.min(1, dot(sub(at3, a), d) / l2)) : 0.5;
    return asRef(result, pick, { u: Math.round(u * 1e6) / 1e6 });
  }
  return asRef(result, pick);
}
