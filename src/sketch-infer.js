// Inferred constraints while drawing, as Fusion does: the constraint a click obviously means is added with the entity it
// places, so the drawing keeps its intent without a pass with the constraint tools afterwards.
//
//   inferDirection(a, p, { previous, tolerance })  a straight segment from `a` towards `p` that is within `tolerance` degrees
//                                                    of horizontal, vertical or (given the previous segment's direction)
//                                                    perpendicular to the segment before it: { type, p } with `p` moved
//                                                    exactly onto that direction, or null. Horizontal and vertical win over
//                                                    perpendicular; perpendicular is only offered when the previous segment
//                                                    is not itself horizontal or vertical (then it is one of those).
//   directionSpec(type, line, previousLine)        the constraint for an inferred direction of the line `line`
//   snapSpecs(snap, pointId)                       the constraints a point placed on an object snap gets: a midpoint snap a
//                                                    Midpoint constraint, an 'On curve' or quadrant snap a point-on-curve
//                                                    Coincident, an intersection one Coincident per crossing curve. A snap on
//                                                    an existing point or centre needs none: the new point is that point.
//
// Every spec is only a proposal: sketch-draft.js adds each one through the solver and silently drops any that would
// over-constrain the sketch or conflict with a typed dimension. Pure maths, no DOM.

export const INFER_DEGREES = 3;
const RADIANS = Math.PI / 180;

const unit = (v) => { const l = Math.hypot(v[0], v[1]); return l > 0 ? [v[0] / l, v[1] / l] : null; };
// The angle (0 to 90 degrees) between two directions, whichever way either one points.
const lineAngle = (d, e) => Math.acos(Math.min(1, Math.abs(d[0] * e[0] + d[1] * e[1]))) / RADIANS;

export function inferDirection(a, p, { previous = null, tolerance = INFER_DEGREES } = {}) {
  if (!Array.isArray(a) || !Array.isArray(p) || ![...a, ...p].every(Number.isFinite)) return null;
  const d = unit([p[0] - a[0], p[1] - a[1]]);
  if (!d || Math.hypot(p[0] - a[0], p[1] - a[1]) < 1e-9) return null;
  if (lineAngle(d, [1, 0]) <= tolerance) return { type: 'horizontal', p: [p[0], a[1]] };
  if (lineAngle(d, [0, 1]) <= tolerance) return { type: 'vertical', p: [a[0], p[1]] };
  const before = previous ? unit(previous) : null;
  if (before && lineAngle(before, [1, 0]) > 1e-6 && lineAngle(before, [0, 1]) > 1e-6) {
    const n = [-before[1], before[0]];
    if (lineAngle(d, n) <= tolerance) {
      const t = (p[0] - a[0]) * n[0] + (p[1] - a[1]) * n[1];
      return { type: 'perpendicular', p: [a[0] + n[0] * t, a[1] + n[1] * t] };
    }
  }
  return null;
}

export function directionSpec(type, line, previousLine = null) {
  if (type === 'horizontal' || type === 'vertical') return { type, line };
  if (type === 'perpendicular' && previousLine) return { type, lines: [previousLine, line] };
  return null;
}

export function snapSpecs(snap, pointId) {
  if (!snap || !pointId) return [];
  if (snap.kind === 'midpoint' && snap.entity) return [snap.entityKind === 'line' ? { type: 'midpoint', points: [pointId], line: snap.entity } : { type: 'midpoint', points: [pointId], entity: snap.entity }];
  if ((snap.kind === 'curve' || snap.kind === 'quadrant') && snap.entity) return [{ type: 'coincident', points: [pointId], entity: snap.entity }];
  if (snap.kind === 'intersection' && snap.entities?.length) return snap.entities.map((entity) => ({ type: 'coincident', points: [pointId], entity }));
  return [];
}
