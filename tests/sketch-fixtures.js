// Hand-written sketch features for the sketch tests: explicit ids, points and entities, so the
// expectations do not depend on the interactive tools.
let counter = 0;
export const freshId = () => `s${++counter}`;

const empty = (id, placement) => ({ id, type: 'sketch', placement, points: [], entities: [], constraints: [], next: 1 });

// Builder: add points / lines / circles / arcs and constraints by explicit id.
export function sketchOf({ id = freshId(), placement = { origin: 'XY' }, points = {}, lines = {}, circles = {}, arcs = {}, constraints = [] } = {}) {
  const sketch = empty(id, placement);
  for (const [pid, [u, v]] of Object.entries(points)) sketch.points.push({ id: pid, u, v });
  for (const [eid, spec] of Object.entries(lines)) {
    const [a, b, construction = false] = spec;
    sketch.entities.push({ id: eid, kind: 'line', a, b, construction });
  }
  for (const [eid, [c, r, construction = false]] of Object.entries(circles)) sketch.entities.push({ id: eid, kind: 'circle', c, r, construction });
  for (const [eid, [c, s, e, ccw = true, construction = false]] of Object.entries(arcs)) sketch.entities.push({ id: eid, kind: 'arc', c, s, e, ccw, construction });
  constraints.forEach((constraint, index) => sketch.constraints.push({ id: `c${index + 1}`, ...constraint }));
  sketch.next = 100;
  return sketch;
}

// A w x h rectangle with its lower-left corner at (u, v); e1 bottom, e2 right, e3 top, e4 left.
// `prefix` lets several rectangles share one sketch.
export function rectParts(w, h, u = 0, v = 0, prefix = '') {
  const p = (n) => `${prefix}p${n}`;
  const e = (n) => `${prefix}e${n}`;
  return {
    points: { [p(1)]: [u, v], [p(2)]: [u + w, v], [p(3)]: [u + w, v + h], [p(4)]: [u, v + h] },
    lines: { [e(1)]: [p(1), p(2)], [e(2)]: [p(2), p(3)], [e(3)]: [p(3), p(4)], [e(4)]: [p(4), p(1)] },
  };
}
export const rectangle = (w, h, options = {}) => {
  const { u = 0, v = 0, ...rest } = options;
  const parts = rectParts(w, h, u, v);
  return sketchOf({
    ...rest, ...parts,
    constraints: [{ type: 'horizontal', line: 'e1' }, { type: 'horizontal', line: 'e3' }, { type: 'vertical', line: 'e2' }, { type: 'vertical', line: 'e4' }],
  });
};
export const circleSketch = (r, [u, v] = [0, 0], options = {}) => sketchOf({ ...options, points: { c1: [u, v] }, circles: { e1: ['c1', r] } });

// A sketch holding several rectangles / circles at once (ids are prefixed per shape).
export function multi(shapes, options = {}) {
  const merged = { points: {}, lines: {}, circles: {}, constraints: [] };
  shapes.forEach((shape, index) => {
    const prefix = `s${index}`;
    if (shape.rect) {
      const [w, h, u, v] = shape.rect;
      const parts = rectParts(w, h, u, v, prefix);
      Object.assign(merged.points, parts.points);
      Object.assign(merged.lines, parts.lines);
    } else if (shape.circle) {
      const [r, u, v] = shape.circle;
      merged.points[`${prefix}c`] = [u, v];
      merged.circles[`${prefix}e`] = [`${prefix}c`, r];
    }
  });
  return sketchOf({ ...options, ...merged });
}

// Profile extrude feature referencing a sketch by id.
export const extrudeOf = (sketch, profiles, distance, operation = 'new', id = freshId()) => ({
  id, type: 'profile-extrude', sketch: sketch.id, profiles, operation, distance,
});

export const boxFeature = (rest = {}) => ({ id: freshId(), type: 'box', operation: 'new', placement: { origin: 'XY' }, u: 0, v: 0, length: 10, width: 10, height: 10, ...rest });

export const near = (assert, actual, expected, tolerance = 1e-6) =>
  assert.ok(Math.abs(actual - expected) <= tolerance * Math.max(1, Math.abs(expected)), `${actual} vs ${expected}`);
