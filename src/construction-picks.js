import { planePoint } from './frames.js';
import { curveOf, coordinates } from './sketch-model.js';
import { curveSamples } from './sketch-geometry.js';

// Screen-space picking of the reference geometry the viewport draws without model triangles: construction axes and points
// (and, for the Construct command, finished sketch points, lines and curves). render.js publishes what is on screen after every
// render (`publishMarks`) together with the viewport's projection; every command's field picker asks `pickMark` first, so a
// construction axis or point is accepted wherever the command takes an axis or a point (Revolve, Pattern, Split, Hole, Measure,
// sketch Project, the Construct command itself).
let shown = { marks: [], sketches: [], project: null, rect: null, hidden: () => false };

// marks: [{ id, kind: 'axis', a, b } | { id, kind: 'point', point }]; sketches: resolved, visible sketch features.
// `project(world)` -> { x, y, visible } in container pixels; `rect()` the container's client rectangle.
export function publishMarks({ marks = [], sketches = [], project = null, rect = null, hidden = () => false }) {
  shown = { marks, sketches, project, rect, hidden };
}
export const publishedMarks = () => shown.marks;

const segmentDistance = (p, a, b) => {
  const dx = b.x - a.x, dy = b.y - a.y, length = dx * dx + dy * dy;
  const t = length < 1e-9 ? 0 : Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / length));
  return Math.hypot(p.x - (a.x + dx * t), p.y - (a.y + dy * t));
};
const local = (clientX, clientY) => {
  const rect = shown.rect?.() ?? { left: 0, top: 0 };
  return { x: clientX - rect.left, y: clientY - rect.top };
};

// The construction axis or point nearest the pointer within `radius` pixels: { kind: 'axis' | 'point', id, distance } or null.
// `kinds` restricts it ('axis', 'point'); `exclude` leaves out ids (the feature being edited).
export function pickMark(clientX, clientY, { kinds = ['axis', 'point'], radius = 8, exclude = [] } = {}) {
  if (!shown.project) return null;
  const p = local(clientX, clientY);
  let best = null;
  for (const mark of shown.marks) {
    if (!kinds.includes(mark.kind) || exclude.includes(mark.id) || mark.state === 'live') continue;
    let distance;
    if (mark.kind === 'point') {
      const at = shown.project(mark.point);
      if (!at.visible) continue;
      // Points win over the axis they lie on: they are the smaller target.
      distance = Math.hypot(p.x - at.x, p.y - at.y) - 3;
    } else {
      const a = shown.project(mark.a), b = shown.project(mark.b);
      if (!a.visible && !b.visible) continue;
      distance = segmentDistance(p, a, b);
    }
    if (distance <= radius && (!best || distance < best.distance)) best = { kind: mark.kind, id: mark.id, distance };
  }
  return best;
}

// Screen distance (pixels) from the pointer to a world polyline [x, y, z, ...], or Infinity when it is not on screen.
export function screenDistance(clientX, clientY, points) {
  if (!shown.project) return Infinity;
  const p = local(clientX, clientY);
  let best = Infinity;
  for (let i = 3; i < points.length; i += 3) {
    const a = shown.project(points.slice(i - 3, i)), b = shown.project(points.slice(i, i + 3));
    if (a.visible || b.visible) best = Math.min(best, segmentDistance(p, a, b));
  }
  return best;
}

// Finished sketch geometry under the pointer, nearest first: points, then lines, then other curves.
//   kinds: 'point' (any sketch point) | 'line' (straight lines) | 'curve' (any curve) | 'center' (circles, arcs, ellipses)
// -> { kind: 'point', sketch, point } | { kind: 'line' | 'curve' | 'center', sketch, entity } with a world `samples` polyline, or null.
export function pickSketch(clientX, clientY, { kinds = ['point', 'line', 'curve'], radius = 7 } = {}) {
  if (!shown.project) return null;
  const p = local(clientX, clientY);
  let best = null;
  const offer = (candidate, distance, rank) => {
    if (distance > radius) return;
    const score = distance + rank * 2;
    if (!best || score < best.score) best = { ...candidate, distance, score };
  };
  for (const sketch of shown.sketches) {
    if (!sketch.plane || shown.hidden(sketch.id)) continue;
    const world = ([u, v]) => planePoint(sketch.plane, u, v, 0);
    if (kinds.includes('point')) {
      for (const point of sketch.points) {
        const at = shown.project(world([point.u, point.v]));
        if (at.visible) offer({ kind: 'point', sketch: sketch.id, point: point.id, world: world([point.u, point.v]) }, Math.hypot(p.x - at.x, p.y - at.y), 0);
      }
    }
    for (const entity of sketch.entities) {
      if (entity.kind === 'point') continue;
      const curve = curveOf(sketch, entity);
      if (!curve) continue;
      const kind = kinds.includes('line') && curve.kind === 'line' ? 'line'
        : kinds.includes('center') && ['circle', 'arc', 'ellipse', 'ellipseArc'].includes(curve.kind) ? 'center'
          : kinds.includes('curve') ? 'curve' : null;
      if (!kind) continue;
      const samples = (curve.kind === 'line' ? [curve.a, curve.b] : curveSamples(curve, 64)).map(world);
      let distance = Infinity;
      for (let i = 1; i < samples.length; i++) {
        const a = shown.project(samples[i - 1]), b = shown.project(samples[i]);
        if (a.visible || b.visible) distance = Math.min(distance, segmentDistance(p, a, b));
      }
      offer({ kind, sketch: sketch.id, entity: entity.id, samples: samples.flat() }, distance, 1);
    }
  }
  if (best && best.kind === 'point') {
    const sketch = shown.sketches.find((item) => item.id === best.sketch);
    best.uv = coordinates(sketch, best.point);
  }
  return best;
}
