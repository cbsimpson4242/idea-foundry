import { allocate } from './sketch-model.js';
import { add, arcSpan, circumcircle, cross2, distance, dot2, length2, scale, sub } from './sketch-geometry.js';

// Sketch Create tools: the exact geometry each tool makes from its clicked (or typed) positions, with
// the constraints Fusion adds, so the shape keeps its intent when it is edited later: rectangles stay
// rectangular (a centre rectangle keeps its centre at the midpoint of a construction diagonal), a
// polygon keeps its vertices on a construction circle with equal sides, a slot keeps its end arcs
// equal and tangent to its sides, and a tangent arc stays tangent to the curve it starts from.
//
// Tools and their positions:
//   line [a, b]; rectangle [a, b] (two corners); rectangle3 [a, b, c] (edge, then width);
//   centerRectangle [centre, corner]; circle [centre, rim]; circle2 [a, b] (diameter);
//   circle3 [a, b, c]; arc [start, through, end]; arcCenter [centre, start, end] (+ options.ccw);
//   arcTangent [start, end] (+ options.tangent: unit direction leaving the start, options.tangentTo:
//   the line or arc it continues); polygon [centre, vertex or edge midpoint] (+ options.sides,
//   options.polygonMode inscribed | circumscribed); polygonEdge [a, b, side]; slot [centre 1, centre 2,
//   width point]; slotOverall [end 1, end 2, width point]; slotCenter [centre, arc centre, width point];
//   point [p]; ellipse [centre, axis end, second-axis point]; spline [fit points...] (+ options.closed).
export const CLICKS = {
  line: 2, rectangle: 2, rectangle3: 3, centerRectangle: 2, circle: 2, circle2: 2, circle3: 3,
  arc: 3, arcCenter: 3, arcTangent: 2, polygon: 2, polygonEdge: 3, slot: 3, slotOverall: 3, slotCenter: 3, point: 1, ellipse: 3, spline: 2,
};
// Tools that take any number of clicks (at least CLICKS) and finish on Enter, double-click or closing.
export const OPEN_ENDED = new Set(['spline']);
export const CREATE_TOOLS = Object.keys(CLICKS);
const TAU = Math.PI * 2;
const refuse = (message) => { throw new Error(message); };
const unit = (v) => scale(v, 1 / length2(v));
const left = ([x, y]) => [-y, x];
const SMALL = 1e-6;

export const polygonSides = (value) => {
  const n = Number(value);
  if (!Number.isInteger(n) || n < 3 || n > 64) refuse('A polygon needs a whole number of sides from 3 to 64.');
  return n;
};

// Vertex positions of a regular polygon, for previews and for the tool itself.
export function polygonVertices(tool, positions, { sides = 6, polygonMode = 'inscribed' } = {}) {
  const n = polygonSides(sides);
  if (tool === 'polygonEdge') {
    const [a, b, side] = positions;
    const edge = sub(b, a);
    const length = length2(edge);
    if (!(length > SMALL)) refuse('Edge polygon refused: the edge has no length.');
    const sign = side && cross2(edge, sub(side, a)) < 0 ? -1 : 1;
    const centre = add(scale(add(a, b), 0.5), scale(left(unit(edge)), sign * length / 2 / Math.tan(Math.PI / n)));
    const radius = distance(centre, a);
    const start = Math.atan2(a[1] - centre[1], a[0] - centre[0]);
    return { centre, vertices: Array.from({ length: n }, (_, k) => [centre[0] + radius * Math.cos(start + sign * TAU * k / n), centre[1] + radius * Math.sin(start + sign * TAU * k / n)]) };
  }
  const [centre, p] = positions;
  const reach = distance(centre, p);
  if (!(reach > SMALL)) refuse('Polygon refused: the size is zero.');
  const angle = Math.atan2(p[1] - centre[1], p[0] - centre[0]);
  const circumscribed = polygonMode === 'circumscribed';
  const radius = circumscribed ? reach / Math.cos(Math.PI / n) : reach;
  const start = circumscribed ? angle + Math.PI / n : angle;
  return { centre, vertices: Array.from({ length: n }, (_, k) => [centre[0] + radius * Math.cos(start + TAU * k / n), centre[1] + radius * Math.sin(start + TAU * k / n)]) };
}

// Centres and radius of a slot.
export function slotFrame(tool, [p, q, w]) {
  let c1 = p, c2 = q;
  const axis = sub(q, p);
  if (!(length2(axis) > SMALL)) refuse('Slot refused: its two points are the same.');
  const d = unit(axis);
  const radius = w ? Math.abs(cross2(d, sub(w, p))) : 0;
  if (!(radius > SMALL)) refuse('Slot refused: the width is zero.');
  if (tool === 'slotOverall') {
    if (!(length2(axis) > 2 * radius + SMALL)) refuse('Overall slot refused: the length must exceed the width.');
    c1 = add(p, scale(d, radius)); c2 = sub(q, scale(d, radius));
  } else if (tool === 'slotCenter') {
    c1 = sub(scale(p, 2), q); c2 = q;
  }
  return { c1, c2, radius, d: unit(sub(c2, c1)) };
}

// Arc tangent to `tangent` (unit) at `s`, ending at `e`.
export function tangentArc(s, e, tangent) {
  const chord = sub(e, s);
  const n = left(tangent);
  const along = dot2(n, chord);
  if (!(length2(chord) > SMALL)) refuse('Tangent arc refused: the end is the start.');
  if (Math.abs(along) <= 1e-9 * Math.max(1, length2(chord))) refuse('Tangent arc refused: the end lies straight ahead of the tangent, which is a line, not an arc.');
  const k = dot2(chord, chord) / (2 * along);
  return { center: add(s, scale(n, k)), ccw: k > 0 };
}

export function buildShape(s, tool, positions, { construction = false, merge = true, sides, polygonMode, ccw, tangent, tangentTo, closed = false } = {}) {
  if (!CLICKS[tool]) refuse('Unknown drawing tool.');
  if (positions.length < CLICKS[tool] || positions.some((p) => !Array.isArray(p) || !p.every(Number.isFinite))) refuse('Enter finite local coordinates.');
  const made = [];
  const notes = [];
  const point = (p, share = true) => {
    const existing = merge && share ? s.points.find((q) => distance([q.u, q.v], p) < 1e-6) : null;
    if (existing) return existing.id;
    const id = allocate(s, 'p'); s.points.push({ id, u: p[0], v: p[1] }); return id;
  };
  // Ids are allocated in the same order as before these tools existed (entity before the points a
  // circle or arc creates; points before a line), so drawings made by the old tools keep their ids.
  const entity = (data, asConstruction = construction) => {
    const id = allocate(s, 'e');
    s.entities.push({ id, ...(typeof data === 'function' ? data() : data), construction: asConstruction });
    made.push(id); return id;
  };
  const line = (a, b, asConstruction) => entity({ kind: 'line', a, b }, asConstruction);
  const arc = (c, start, end, turn) => entity(() => ({ kind: 'arc', c: c(), s: start(), e: end(), ccw: turn }));
  const constrain = (data) => s.constraints.push({ id: allocate(s, 'k'), ...data });
  const closedLoop = (corners) => corners.map((p, i) => line(p, corners[(i + 1) % corners.length]));
  const nonzero = (value, message) => { if (!(value > SMALL)) refuse(message); };

  if (tool === 'line') {
    nonzero(distance(positions[0], positions[1]), 'Line refused: its ends are the same point.');
    line(point(positions[0]), point(positions[1]));
  } else if (tool === 'rectangle') {
    const [a, b] = positions;
    nonzero(Math.min(Math.abs(b[0] - a[0]), Math.abs(b[1] - a[1])), 'Rectangle refused: width and height must be non-zero.');
    const p = [a, [b[0], a[1]], b, [a[0], b[1]]].map((q) => point(q));
    for (let i = 0; i < 4; i++) { const id = allocate(s, 'k'); s.constraints.push({ id, type: i % 2 ? 'vertical' : 'horizontal', line: line(p[i], p[(i + 1) % 4]) }); }
  } else if (tool === 'centerRectangle') {
    const [c, corner] = positions;
    const h = [Math.abs(corner[0] - c[0]), Math.abs(corner[1] - c[1])];
    nonzero(Math.min(...h), 'Centre rectangle refused: width and height must be non-zero.');
    const centre = point(c, false);
    const p = [[c[0] - h[0], c[1] - h[1]], [c[0] + h[0], c[1] - h[1]], [c[0] + h[0], c[1] + h[1]], [c[0] - h[0], c[1] + h[1]]].map((q) => point(q));
    closedLoop(p).forEach((id, i) => constrain({ type: i % 2 ? 'vertical' : 'horizontal', line: id }));
    // Construction diagonals; the centre is held at the midpoint of one (with the H/V edges that is
    // the rectangle's centre, and the other diagonal passes through it).
    const diagonal = line(p[0], p[2], true);
    line(p[1], p[3], true);
    constrain({ type: 'midpoint', points: [centre], line: diagonal });
  } else if (tool === 'rectangle3') {
    const [a, b, c] = positions;
    const edge = sub(b, a);
    nonzero(length2(edge), 'Three-point rectangle refused: the first edge has no length.');
    const n = left(unit(edge));
    const height = dot2(sub(c, b), n);
    nonzero(Math.abs(height), 'Three-point rectangle refused: the width is zero.');
    const p = [a, b, add(b, scale(n, height)), add(a, scale(n, height))].map((q) => point(q));
    const edges = closedLoop(p);
    const axis = Math.abs(edge[1]) < 1e-9 ? 'horizontal' : Math.abs(edge[0]) < 1e-9 ? 'vertical' : null;
    if (axis) edges.forEach((id, i) => constrain({ type: (i % 2) === (axis === 'horizontal' ? 0 : 1) ? 'horizontal' : 'vertical', line: id }));
    else { constrain({ type: 'perpendicular', lines: [edges[0], edges[1]] }); constrain({ type: 'parallel', lines: [edges[0], edges[2]] }); constrain({ type: 'parallel', lines: [edges[1], edges[3]] }); }
  } else if (tool === 'circle' || tool === 'circle2' || tool === 'circle3') {
    let centre, radius;
    if (tool === 'circle') { centre = positions[0]; radius = distance(...positions); }
    else if (tool === 'circle2') { centre = scale(add(positions[0], positions[1]), 0.5); radius = distance(positions[0], positions[1]) / 2; }
    else { const c = circumcircle(...positions); if (!c) refuse('Three-point circle refused: the points are collinear.'); centre = c.center; radius = c.radius; }
    nonzero(radius, 'Circle refused: the radius is zero.');
    entity(() => ({ kind: 'circle', c: point(centre, false), r: radius }));
  } else if (tool === 'arc') {
    const circle = circumcircle(...positions);
    if (!circle) refuse('Three-point arc refused: the points are collinear.');
    arc(() => point(circle.center, false), () => point(positions[0]), () => point(positions[2]), circle.ccw);
  } else if (tool === 'arcCenter') {
    const [c, start, endHint] = positions;
    const radius = distance(c, start);
    nonzero(radius, 'Centre point arc refused: the radius is zero.');
    const towards = sub(endHint, c);
    nonzero(length2(towards), 'Centre point arc refused: the end is at the centre.');
    const end = add(c, scale(unit(towards), radius));
    const turn = ccw ?? cross2(sub(start, c), towards) >= 0;
    if (!arcSpan(c, start, end, turn)) refuse('Centre point arc refused: it has no extent.');
    arc(() => point(c, false), () => point(start), () => point(end), turn);
  } else if (tool === 'arcTangent') {
    const [start, end] = positions;
    if (!tangent) refuse('Tangent arc: start on the free end of a line or arc.');
    const { center, ccw: turn } = tangentArc(start, end, unit(tangent));
    const id = arc(() => point(center, false), () => point(start), () => point(end), turn);
    if (tangentTo && s.entities.some((e) => e.id === tangentTo)) {
      const other = s.entities.find((e) => e.id === tangentTo);
      const c2 = s.points.find((q) => q.id === other.c);
      const internal = other.kind === 'arc' ? (() => { const r2 = distance([c2.u, c2.v], [s.points.find((q) => q.id === other.s).u, s.points.find((q) => q.id === other.s).v]); const r1 = distance(center, start); const d = distance(center, [c2.u, c2.v]); return Math.abs(d - Math.abs(r1 - r2)) < Math.abs(d - (r1 + r2)); })() : false;
      constrain({ type: 'tangent', entities: [tangentTo, id], ...(internal ? { internal: true } : {}) });
    } else notes.push('it is not tangent-constrained: it does not start on the end of a line or arc');
  } else if (tool === 'polygon' || tool === 'polygonEdge') {
    const { centre, vertices } = polygonVertices(tool, positions, { sides, polygonMode });
    let c;
    const circle = entity(() => { c = point(centre, false); return { kind: 'circle', c, r: distance(centre, vertices[0]) }; }, true);
    const ids = vertices.map((q) => point(q));
    const edges = closedLoop(ids);
    // Fusion's scheme: every vertex on a construction circle and equal sides keep it regular.
    for (const id of ids) constrain({ type: 'coincident', points: [id], entity: circle });
    for (let i = 1; i < edges.length; i++) constrain({ type: 'equal', entities: [edges[0], edges[i]] });
  } else if (tool === 'slot' || tool === 'slotOverall' || tool === 'slotCenter') {
    const { c1, c2, radius, d } = slotFrame(tool, positions);
    const n = left(d);
    const a = point(c1, false), b = point(c2, false);
    const p1 = point(add(c1, scale(n, radius))), p2 = point(sub(c1, scale(n, radius)));
    const p3 = point(sub(c2, scale(n, radius))), p4 = point(add(c2, scale(n, radius)));
    const centreLine = line(a, b, true);
    const end1 = arc(() => a, () => p1, () => p2, true), side1 = line(p2, p3), end2 = arc(() => b, () => p3, () => p4, true), side2 = line(p4, p1);
    void centreLine;
    // Equal end arcs, each tangent to both sides.
    constrain({ type: 'equal', entities: [end1, end2] });
    for (const side of [side1, side2]) for (const end of [end1, end2]) constrain({ type: 'tangent', entities: [side, end] });
  } else if (tool === 'spline') {
    const fit = positions.filter((p, i) => i === 0 || distance(p, positions[i - 1]) > SMALL);
    if (closed && fit.length > 1 && distance(fit[0], fit.at(-1)) <= SMALL) fit.pop();
    if (fit.length < (closed ? 3 : 2)) refuse(closed ? 'A closed spline needs at least three fit points.' : 'A spline needs at least two different fit points.');
    if (fit.length > 200) refuse('A spline has at most 200 fit points.');
    const ids = fit.map((q) => point(q));
    if (new Set(ids).size !== ids.length) refuse('A spline cannot pass through the same point twice.');
    entity({ kind: 'spline', points: ids, ...(closed ? { closed: true } : {}) });
  } else if (tool === 'point') {
    entity(() => ({ kind: 'point', p: point(positions[0], false) }));
  } else if (tool === 'ellipse') {
    const [c, m, w] = positions;
    const axis = sub(m, c);
    nonzero(length2(axis), 'Ellipse refused: the first axis has no length.');
    const r = Math.abs(cross2(unit(axis), sub(w, c)));
    nonzero(r, 'Ellipse refused: the second axis has no length.');
    entity(() => ({ kind: 'ellipse', c: point(c, false), m: point(m, false), r }));
  }
  return { entities: made, notes };
}
