// Object snaps for sketch drawing: besides existing points and the grid, a new point can land on the midpoint of a
// line or arc, the centre of a circle, arc or ellipse, a circle's quadrant points, where two curves cross, and (when
// nothing else is near) anywhere on a line, circle or arc. Targets on a curve name it (`entity`, `entityKind`; an
// intersection names both curves in `entities`), so the point placed there can be constrained to it (sketch-infer.js).
// Pure geometry on the sketch's own plane coordinates; sketch-ui.js decides when to ask and shows the marker.
import { angleInArc, arcMiddle, arcSpan, distance, intersections, pointOnCircle, samePosition } from './sketch-geometry.js';
import { curveOf } from './sketch-model.js';

export const SNAP_LABELS = { point: 'Point', intersection: 'Intersection', midpoint: 'Midpoint', center: 'Center', quadrant: 'Quadrant', curve: 'On curve' };
// When two targets are within reach, the earlier kind here wins unless the later one is clearly closer.
const PRIORITY = ['point', 'intersection', 'midpoint', 'center', 'quadrant'];
// Crossing every curve with every other is quadratic; beyond this many curves intersections are left out.
const INTERSECTION_LIMIT = 90;
const finite = (p) => Array.isArray(p) && Number.isFinite(p[0]) && Number.isFinite(p[1]);

// Every snap target of a sketch. `excludePoints`: ids of points to leave out (the one being dragged) together with
// the curves that end on them, so a point never snaps to itself or to its own curve's midpoint.
export function snapTargets(sketch, { excludePoints = [] } = {}) {
  const skip = new Set(excludePoints);
  const targets = [];
  const add = (kind, p, on = null) => { if (finite(p)) targets.push({ kind, p: [p[0], p[1]], ...(on ?? {}) }); };
  for (const point of sketch?.points ?? []) if (!skip.has(point.id)) add('point', [point.u, point.v]);
  const touches = (entity) => ['a', 'b', 'c', 's', 'e', 'p', 'm'].some((field) => skip.has(entity[field])) || (entity.points ?? []).some((id) => skip.has(id));
  const curves = [];
  for (const entity of sketch?.entities ?? []) {
    if (entity.kind === 'point' || touches(entity)) continue;
    const curve = curveOf(sketch, entity);
    if (!curve) continue;
    curves.push({ curve, id: entity.id });
    const on = { entity: entity.id, entityKind: entity.kind };
    if (curve.kind === 'line') add('midpoint', [(curve.a[0] + curve.b[0]) / 2, (curve.a[1] + curve.b[1]) / 2], on);
    else if (curve.kind === 'arc') { add('midpoint', arcMiddle(curve.c, curve.s, curve.e, curve.ccw), on); add('center', curve.c); }
    else if (curve.kind === 'circle') { add('center', curve.c); for (let k = 0; k < 4; k += 1) add('quadrant', pointOnCircle(curve.c, curve.r, (k * Math.PI) / 2), on); }
    else if (curve.kind === 'ellipse' || curve.kind === 'ellipseArc') add('center', curve.c);
  }
  if (curves.length <= INTERSECTION_LIMIT) {
    for (let i = 0; i < curves.length; i += 1) for (let j = i + 1; j < curves.length; j += 1) {
      let hits = [];
      try { hits = intersections(curves[i].curve, curves[j].curve); } catch { hits = []; }
      for (const hit of hits) if (!hit.overlap) add('intersection', hit.point, { entities: [curves[i].id, curves[j].id] });
    }
  }
  // A target on top of a real point is that point; the same spot found twice counts once.
  const points = targets.filter((target) => target.kind === 'point');
  const kept = [];
  for (const target of targets) {
    if (target.kind !== 'point' && points.some((point) => samePosition(point.p, target.p, 1e-7))) continue;
    if (kept.some((other) => other.kind === target.kind && samePosition(other.p, target.p, 1e-7))) continue;
    kept.push(target);
  }
  return kept;
}

// The target to snap `p` to, or null when none lies within `reach` (in sketch units). The nearest wins, except that a
// higher-priority kind wins over a lower one that is less than a third of the reach closer: a point beats the
// midpoint next to it.
export function pickSnap(p, targets, reach) {
  if (!finite(p) || !(reach > 0)) return null;
  let best = null;
  for (const target of targets) {
    const d = distance(target.p, p);
    if (d > reach) continue;
    const rank = PRIORITY.indexOf(target.kind);
    if (!best) { best = { ...target, d, rank }; continue; }
    const closer = d < best.d;
    const outranks = rank < best.rank;
    if (outranks ? d <= best.d + reach / 3 : closer && !(best.rank < rank && best.d <= d + reach / 3)) best = { ...target, d, rank };
  }
  if (!best) return null;
  const { d, rank, ...snap } = best;
  void d; void rank;
  return { ...snap, label: SNAP_LABELS[best.kind] };
}

// The nearest point on a line segment, circle or arc of the sketch within `reach`, as an 'On curve' snap naming the curve,
// or null. Used only when no other snap is in reach. `excludePoints` as for snapTargets (curves ending on them are left out).
export function curveSnap(sketch, p, reach, { excludePoints = [] } = {}) {
  if (!finite(p) || !(reach > 0)) return null;
  const skip = new Set(excludePoints);
  let best = null;
  for (const entity of sketch?.entities ?? []) {
    if (!['line', 'circle', 'arc'].includes(entity.kind) || ['a', 'b', 'c', 's', 'e'].some((field) => skip.has(entity[field]))) continue;
    const curve = curveOf(sketch, entity);
    const q = curve ? nearestOn(curve, p) : null;
    if (!q) continue;
    const d = distance(q, p);
    if (d <= reach && (!best || d < best.d)) best = { d, p: q, entity: entity.id, entityKind: entity.kind };
  }
  return best ? { kind: 'curve', p: best.p, entity: best.entity, entityKind: best.entityKind, label: SNAP_LABELS.curve } : null;
}
// The foot of `p` on a line segment (strictly between its ends), a circle, or an arc (within its sweep); null otherwise.
export function nearestOn(curve, p) {
  if (curve.kind === 'line') {
    const d = [curve.b[0] - curve.a[0], curve.b[1] - curve.a[1]], l2 = d[0] * d[0] + d[1] * d[1];
    if (!(l2 > 0)) return null;
    const t = ((p[0] - curve.a[0]) * d[0] + (p[1] - curve.a[1]) * d[1]) / l2;
    return t > 0 && t < 1 ? [curve.a[0] + d[0] * t, curve.a[1] + d[1] * t] : null;
  }
  const r = curve.kind === 'circle' ? curve.r : distance(curve.c, curve.s);
  const off = [p[0] - curve.c[0], p[1] - curve.c[1]], l = Math.hypot(...off);
  if (!(l > 0) || !(r > 0)) return null;
  const q = [curve.c[0] + off[0] * r / l, curve.c[1] + off[1] * r / l];
  if (curve.kind === 'circle') return q;
  const span = arcSpan(curve.c, curve.s, curve.e, curve.ccw);
  return span && angleInArc(span, Math.atan2(off[1], off[0])) ? q : null;
}
