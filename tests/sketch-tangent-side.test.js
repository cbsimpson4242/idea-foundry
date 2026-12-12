// Tangent between a line and a circle or arc (written as a distance): the circle stays on the side of the line it was on.
// A drag reads that side from the sketch as it was before the pointer's target was written, so one pointer step that
// carries the centre more than its radius across the line gives what many small steps give: the circle stays on its side,
// pressed against the line, or the line moves ahead of it when it is free to (sketch-solver.js, buildModel `before`).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { addConstraint, constraintResidual, dragPoint, solveSketch } from '../src/sketch-solver.js';
import { moveSketch } from '../src/sketch-modify.js';
import { coordinates, entityOf } from '../src/sketch-model.js';
import { sketchOf } from './sketch-fixtures.js';

const ok = (r) => { assert.equal(r.ok, true, r.error); return r.sketch; };
const P = (s, id) => coordinates(s, id);
const sub = (u, v) => [u[0] - v[0], u[1] - v[1]];
const cross = (u, v) => u[0] * v[1] - u[1] * v[0];
const len = (v) => Math.hypot(...v);
// Solved coordinates are stored to 1e-9.
const STORED = 5e-9;
const close = (a, b, t, what) => assert.ok(Math.abs(a - b) <= t, `${what}: ${a} vs ${b}`);
const radiusOf = (s, id) => { const e = entityOf(s, id); return e.kind === 'circle' ? e.r : len(sub(P(s, e.s), P(s, e.c))); };
// Which side of line L the centre of `round` is on, and whether it touches L there.
const sideOf = (s, L, round) => { const e = entityOf(s, L); return Math.sign(cross(sub(P(s, e.b), P(s, e.a)), sub(P(s, entityOf(s, round).c), P(s, e.a)))); };
const touches = (s, L, round, what) => {
  const e = entityOf(s, L), a = P(s, e.a), d = sub(P(s, e.b), a);
  close(Math.abs(cross(d, sub(P(s, entityOf(s, round).c), a))) / len(d), radiusOf(s, round), STORED, `${what}: ${round} touches ${L}`);
};
// Many pointer-sized steps (each much shorter than the radius) from where the point is to `target`; refused steps are left
// out, as the sketch UI does (the geometry stays where the last accepted step put it).
const steps = (s, id, target, n = 60) => {
  const from = P(s, id);
  let refused = 0;
  for (let k = 1; k <= n; k++) {
    const r = dragPoint(s, id, [from[0] + (target[0] - from[0]) * k / n, from[1] + (target[1] - from[1]) * k / n]);
    if (r.ok) s = r.sketch; else refused++;
  }
  return { sketch: s, refused };
};
const sameCoords = (s, t, tol, what) => s.points.forEach((p, i) => { close(p.u, t.points[i].u, tol, `${what} ${p.id}.u`); close(p.v, t.points[i].v, tol, `${what} ${p.id}.v`); });

// A horizontal line along v = 0 from (-20, 0) to (20, 0), and a radius-5 circle above it about (0, 5), Tangent.
const lineAndCircle = ({ fixLine = false, radius = false } = {}) => {
  let s = sketchOf({ points: { a: [-20, 0], b: [20, 0], c: [0, 5] }, lines: { L: ['a', 'b'] }, circles: { K: ['c', 5] } });
  if (fixLine) s = ok(addConstraint(s, { type: 'fix', entity: 'L' }));
  if (radius) s = ok(addConstraint(s, { type: 'radius', entity: 'K', value: 5 }));
  return ok(addConstraint(s, { type: 'tangent', entities: ['L', 'K'] }));
};
// The same with an arc over the upper half of that circle.
const lineAndArc = ({ fixLine = false } = {}) => {
  let s = sketchOf({ points: { a: [-20, 0], b: [20, 0], c: [0, 5], s: [5, 5], e: [-5, 5] }, lines: { L: ['a', 'b'] }, arcs: { K: ['c', 's', 'e', true] } });
  if (fixLine) s = ok(addConstraint(s, { type: 'fix', entity: 'L' }));
  return ok(addConstraint(s, { type: 'tangent', entities: ['L', 'K'] }));
};

test('a free line and a circle: one drag step carrying the centre across the line pushes the line ahead, as small steps do', () => {
  const s0 = lineAndCircle();
  assert.equal(sideOf(s0, 'L', 'K'), 1);
  // The pointer goes 8 below the line in one step: 13 across, more than the radius.
  const one = ok(dragPoint(s0, 'c', [0, -8]));
  assert.deepEqual(P(one, 'c'), [0, -8], 'the centre goes where the pointer is');
  assert.equal(sideOf(one, 'L', 'K'), 1, 'the circle stays above the line');
  touches(one, 'L', 'K', 'one step');
  assert.ok(P(one, 'a')[1] < -8 && P(one, 'b')[1] < -8, 'the line was pushed down ahead of the circle');
  const many = steps(s0, 'c', [0, -8]);
  assert.equal(many.refused, 0);
  sameCoords(one, many.sketch, 1e-6, 'one step and many small steps');
  close(one.entities.find((e) => e.id === 'K').r, many.sketch.entities.find((e) => e.id === 'K').r, 1e-6, 'radius');
  // Off the vertical too: on its side, touching.
  const slant = ok(dragPoint(s0, 'c', [3, -12]));
  assert.equal(sideOf(slant, 'L', 'K'), 1);
  touches(slant, 'L', 'K', 'slanted step');
  assert.ok(constraintResidual(slant) <= STORED);
});

test('a fixed line and a free circle: one drag step across the line is refused and the circle stays on its side', () => {
  const s0 = lineAndCircle({ fixLine: true });
  // The circle could only stay on its side and touch the fixed line with its centre at the pointer by shrinking through
  // nothing, so the drag is refused (the hard solve and then the fallback, which goes as near as the constraints allow).
  const r = dragPoint(s0, 'c', [0, -8]);
  assert.equal(r.ok, false);
  assert.match(r.error, /shrink a line, circle or arc to nothing/);
  // Small steps shrink it against the line as the centre comes down, and never take it across.
  const many = steps(s0, 'c', [0, -8]);
  assert.ok(many.refused > 0);
  assert.equal(sideOf(many.sketch, 'L', 'K'), 1);
  touches(many.sketch, 'L', 'K', 'small steps');
  assert.deepEqual([P(many.sketch, 'a'), P(many.sketch, 'b')], [[-20, 0], [20, 0]], 'the fixed line has not moved');
});

test('the fallback path: a fixed line and a circle of fixed radius dragged across in one step stays pressed against the line on its side', () => {
  const s0 = lineAndCircle({ fixLine: true, radius: true });
  // The hard solve (centre at the pointer) cannot hold; the fallback brings the centre as near the pointer as it may.
  assert.equal(solveSketch(s0, { fixed: { c: [2, -8] }, before: s0 }).ok, false, 'the pointer is out of reach');
  const one = ok(dragPoint(s0, 'c', [2, -8]));
  assert.equal(sideOf(one, 'L', 'K'), 1, 'still above the line');
  close(P(one, 'c')[0], 2, STORED, 'the centre follows the pointer along the line');
  close(P(one, 'c')[1], 5, STORED, 'and is pressed against the line');
  touches(one, 'L', 'K', 'one step');
  sameCoords(one, steps(s0, 'c', [2, -8]).sketch, 1e-6, 'one step and many small steps');
  // The fallback by itself (the target already written, the side read from before it).
  const moved = structuredClone(s0);
  Object.assign(moved.points.find((p) => p.id === 'c'), { u: 2, v: -8 });
  const fallback = ok(solveSketch(moved, { mobility: { c: 1e-3 }, before: s0 }));
  assert.equal(sideOf(fallback, 'L', 'K'), 1);
  close(P(fallback, 'c')[1], 5, STORED, 'fallback: pressed against the line');
});

test('an arc Tangent to a line keeps its side through one drag step across the line', () => {
  const free = lineAndArc();
  const one = ok(dragPoint(free, 'c', [1, -8]));
  assert.equal(sideOf(one, 'L', 'K'), 1, 'free line: the arc stays above it');
  touches(one, 'L', 'K', 'free line');
  assert.ok(P(one, 'a')[1] < -8 && P(one, 'b')[1] < -8, 'free line: pushed down ahead of the arc');
  assert.ok(constraintResidual(one) <= STORED);
  const many = steps(free, 'c', [1, -8]);
  assert.equal(sideOf(many.sketch, 'L', 'K'), 1);
  // A fixed line: as for a circle of free size, the arc cannot keep its side with its centre beyond the line.
  const fixed = lineAndArc({ fixLine: true });
  assert.equal(dragPoint(fixed, 'c', [1, -8]).ok, false);
  const fixedSteps = steps(fixed, 'c', [1, -8]);
  assert.equal(sideOf(fixedSteps.sketch, 'L', 'K'), 1);
  touches(fixedSteps.sketch, 'L', 'K', 'fixed line, small steps');
});

test('a line Tangent to two circles: one drag step taking one centre across the line keeps both circles on their sides', () => {
  const base = () => {
    let s = sketchOf({ points: { a: [-20, 0], b: [20, 0], c1: [-10, 5], c2: [10, 3] }, lines: { L: ['a', 'b'] }, circles: { K1: ['c1', 5], K2: ['c2', 3] } });
    s = ok(addConstraint(s, { type: 'tangent', entities: ['L', 'K1'] }));
    return ok(addConstraint(s, { type: 'tangent', entities: ['L', 'K2'] }));
  };
  for (const fixK1 of [false, true]) {
    const s0 = fixK1 ? ok(addConstraint(base(), { type: 'fix', entity: 'K1' })) : base();
    const what = fixK1 ? 'K1 fixed' : 'both free';
    const one = ok(dragPoint(s0, 'c2', [10, -9]));
    assert.deepEqual(P(one, 'c2'), [10, -9], `${what}: K2's centre goes where the pointer is`);
    assert.equal(sideOf(one, 'L', 'K1'), 1, `${what}: K1 above the line`);
    assert.equal(sideOf(one, 'L', 'K2'), 1, `${what}: K2 above the line`);
    touches(one, 'L', 'K1', what);
    touches(one, 'L', 'K2', what);
    const many = steps(s0, 'c2', [10, -9]).sketch;
    assert.equal(sideOf(many, 'L', 'K2'), 1, `${what}: small steps keep K2 above the line too`);
  }
});

test('drags that do not cross the line are what they were: the side read before or after the target is the same', () => {
  // dragPoint (side read before the target) against solveSketch holding the target with the side read after it (as before).
  const cases = [
    ['free line, centre along and away', lineAndCircle(), 'c', [6, 9]],
    ['free line, centre towards the line', lineAndCircle(), 'c', [-2, 1.5]],
    ['fixed line, centre away', lineAndCircle({ fixLine: true }), 'c', [4, 11]],
    ['fixed line, centre towards the line', lineAndCircle({ fixLine: true }), 'c', [1, 0.5]],
    ['free line, a line end swung', lineAndCircle(), 'a', [-20, -6]],
    ['free line, an arc', lineAndArc(), 'c', [2, 3]],
  ];
  for (const [what, s0, id, target] of cases) {
    const dragged = ok(dragPoint(s0, id, target));
    assert.deepEqual(dragged, ok(solveSketch(s0, { fixed: { [id]: target } })), what);
    assert.equal(sideOf(dragged, 'L', 'K'), 1, what);
    touches(dragged, 'L', 'K', what);
  }
  // Pressed against a fixed line without crossing it (the fallback): as before.
  const s0 = lineAndCircle({ fixLine: true, radius: true });
  const pressed = ok(dragPoint(s0, 'c', [2, 3]));
  assert.deepEqual(P(pressed, 'c'), [2, 5]);
});

test('today: Sketch Move (a typed move) of a circle across a fixed line it is Tangent to puts it on the other side', () => {
  // The side rule is for drags. A typed Move holds the moved geometry where the transform puts it and reads the side
  // there, as it did before; whether Move should keep the side instead is a separate decision.
  const s0 = lineAndCircle({ fixLine: true, radius: true });
  const moved = ok(moveSketch(s0, ['K'], { dx: 0, dy: -10 }));
  assert.deepEqual(P(moved, 'c'), [0, -5]);
  assert.equal(sideOf(moved, 'L', 'K'), -1);
  touches(moved, 'L', 'K', 'moved');
});
