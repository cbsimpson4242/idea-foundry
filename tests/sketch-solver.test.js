import assert from 'node:assert/strict';
import { test } from 'node:test';
import { addConstraint, checkConstraint, constraintResidual, degreesOfFreedom, dragPoint, setDimension, solveSketch } from '../src/sketch-solver.js';
import { circleSketch, near, rectangle, sketchOf } from './sketch-fixtures.js';

const pt = (sketch, id) => { const p = sketch.points.find((item) => item.id === id); return [p.u, p.v]; };
const len = (sketch, a, b) => Math.hypot(pt(sketch, a)[0] - pt(sketch, b)[0], pt(sketch, a)[1] - pt(sketch, b)[1]);
const lineLen = (sketch, id) => { const e = sketch.entities.find((item) => item.id === id); return len(sketch, e.a, e.b); };
const ok = (result) => { assert.equal(result.ok, true, result.error); return result.sketch; };

test('horizontal and vertical constraints straighten a skewed quadrilateral into a rectangle', () => {
  const skew = sketchOf({
    points: { p1: [0, 0], p2: [20, 1.5], p3: [21, 11], p4: [-0.5, 10] },
    lines: { e1: ['p1', 'p2'], e2: ['p2', 'p3'], e3: ['p3', 'p4'], e4: ['p4', 'p1'] },
  });
  let sketch = skew;
  for (const [type, line] of [['horizontal', 'e1'], ['vertical', 'e2'], ['horizontal', 'e3'], ['vertical', 'e4']]) sketch = ok(addConstraint(sketch, { type, line }));
  near(assert, pt(sketch, 'p1')[1], pt(sketch, 'p2')[1], 1e-9);
  near(assert, pt(sketch, 'p2')[0], pt(sketch, 'p3')[0], 1e-9);
  near(assert, pt(sketch, 'p3')[1], pt(sketch, 'p4')[1], 1e-9);
  near(assert, pt(sketch, 'p4')[0], pt(sketch, 'p1')[0], 1e-9);
  assert.ok(constraintResidual(sketch) < 1e-8);
  // The first draft is not mutated: solving returns a new sketch.
  assert.deepEqual(pt(skew, 'p2'), [20, 1.5]);
  assert.equal(skew.constraints.length, 0);
});

test('a length dimension drives a line and every later edit keeps it', () => {
  let sketch = sketchOf({ points: { a: [0, 0], b: [10, 0] }, lines: { e1: ['a', 'b'] } });
  sketch = ok(addConstraint(sketch, { type: 'horizontal', line: 'e1' }));
  sketch = ok(addConstraint(sketch, { type: 'length', line: 'e1', value: 25 }));
  near(assert, lineLen(sketch, 'e1'), 25, 1e-9);
  near(assert, pt(sketch, 'a')[1], pt(sketch, 'b')[1], 1e-9);
  const dimension = sketch.constraints.find((c) => c.type === 'length');
  sketch = ok(setDimension(sketch, dimension.id, 40));
  near(assert, lineLen(sketch, 'e1'), 40, 1e-9);
  assert.equal(sketch.constraints.find((c) => c.id === dimension.id).value, 40, 'the dimension persists with its new value');
  // Dragging one end elsewhere keeps the dimension and the horizontal constraint.
  sketch = ok(dragPoint(sketch, 'b', [3, 17]));
  near(assert, lineLen(sketch, 'e1'), 40, 1e-8);
  near(assert, pt(sketch, 'a')[1], pt(sketch, 'b')[1], 1e-8);
});

test('editing the width of a dimensioned rectangle keeps the height and the right angles', () => {
  let sketch = rectangle(20, 10);
  sketch = ok(addConstraint(sketch, { type: 'length', line: 'e1', value: 20 }));
  sketch = ok(addConstraint(sketch, { type: 'length', line: 'e2', value: 10 }));
  const width = sketch.constraints.find((c) => c.type === 'length' && c.line === 'e1');
  sketch = ok(setDimension(sketch, width.id, 35));
  near(assert, lineLen(sketch, 'e1'), 35, 1e-9);
  near(assert, lineLen(sketch, 'e2'), 10, 1e-9);
  near(assert, lineLen(sketch, 'e3'), 35, 1e-9);
  near(assert, lineLen(sketch, 'e4'), 10, 1e-9);
  assert.ok(constraintResidual(sketch) < 1e-8);
});

test('parallel and perpendicular constraints bend lines without stretching them wildly', () => {
  let sketch = sketchOf({
    points: { a: [0, 0], b: [10, 0], c: [0, 5], d: [9, 7] },
    lines: { e1: ['a', 'b'], e2: ['c', 'd'] },
  });
  const before = [lineLen(sketch, 'e1'), lineLen(sketch, 'e2')];
  const parallel = ok(addConstraint(sketch, { type: 'parallel', lines: ['e1', 'e2'] }));
  const cross = (s) => { const [a, b, c, d] = ['a', 'b', 'c', 'd'].map((id) => pt(s, id)); return (b[0] - a[0]) * (d[1] - c[1]) - (b[1] - a[1]) * (d[0] - c[0]); };
  near(assert, cross(parallel), 0, 1e-7); // coordinates are stored to 1e-9 mm
  for (const [index, id] of ['e1', 'e2'].entries()) assert.ok(lineLen(parallel, id) > before[index] * 0.5 && lineLen(parallel, id) < before[index] * 2, `${id} keeps a sensible length: ${lineLen(parallel, id)}`);
  const perpendicular = ok(addConstraint(sketch, { type: 'perpendicular', lines: ['e1', 'e2'] }));
  const dotp = (s) => { const [a, b, c, d] = ['a', 'b', 'c', 'd'].map((id) => pt(s, id)); return (b[0] - a[0]) * (d[0] - c[0]) + (b[1] - a[1]) * (d[1] - c[1]); };
  near(assert, dotp(perpendicular), 0, 1e-8);
  for (const [index, id] of ['e1', 'e2'].entries()) assert.ok(lineLen(perpendicular, id) > before[index] * 0.5 && lineLen(perpendicular, id) < before[index] * 2);
});

test('equal makes two lines the same length and two circles the same radius', () => {
  let sketch = sketchOf({ points: { a: [0, 0], b: [10, 0], c: [0, 5], d: [4, 5] }, lines: { e1: ['a', 'b'], e2: ['c', 'd'] } });
  sketch = ok(addConstraint(sketch, { type: 'length', line: 'e1', value: 10 }));
  sketch = ok(addConstraint(sketch, { type: 'equal', entities: ['e1', 'e2'] }));
  near(assert, lineLen(sketch, 'e2'), 10, 1e-9);
  let circles = sketchOf({ points: { c1: [0, 0], c2: [30, 0] }, circles: { e1: ['c1', 4], e2: ['c2', 9] } });
  circles = ok(addConstraint(circles, { type: 'diameter', entity: 'e1', value: 12 }));
  circles = ok(addConstraint(circles, { type: 'equal', entities: ['e1', 'e2'] }));
  near(assert, circles.entities.find((e) => e.id === 'e2').r, 6, 1e-9);
});

test('coincident joins two points and later drags move them together', () => {
  let sketch = sketchOf({ points: { a: [0, 0], b: [10, 0], c: [10.4, 0.3], d: [10, 10] }, lines: { e1: ['a', 'b'], e2: ['c', 'd'] } });
  sketch = ok(addConstraint(sketch, { type: 'coincident', points: ['b', 'c'] }));
  assert.deepEqual(pt(sketch, 'b').map((x) => Math.round(x * 1e6)), pt(sketch, 'c').map((x) => Math.round(x * 1e6)));
  sketch = ok(dragPoint(sketch, 'b', [14, 3]));
  near(assert, pt(sketch, 'c')[0], 14, 1e-8);
  near(assert, pt(sketch, 'c')[1], 3, 1e-8);
});

test('circle radius and diameter dimensions are persistent and editable', () => {
  let sketch = circleSketch(4);
  sketch = ok(addConstraint(sketch, { type: 'radius', entity: 'e1', value: 7 }));
  near(assert, sketch.entities[0].r, 7, 1e-9);
  const radius = sketch.constraints[0];
  sketch = ok(setDimension(sketch, radius.id, 9));
  near(assert, sketch.entities[0].r, 9, 1e-9);
  let other = circleSketch(4);
  other = ok(addConstraint(other, { type: 'diameter', entity: 'e1', value: 30 }));
  near(assert, other.entities[0].r, 15, 1e-9);
  assert.equal(other.constraints[0].value, 30, 'the diameter dimension stores the diameter');
  other = ok(setDimension(other, other.constraints[0].id, 8));
  near(assert, other.entities[0].r, 4, 1e-9);
});

test('an arc radius dimension keeps both ends on the circle', () => {
  let sketch = sketchOf({ points: { c: [0, 0], s: [5, 0], e: [0, 5] }, arcs: { e1: ['c', 's', 'e', true] } });
  sketch = ok(addConstraint(sketch, { type: 'radius', entity: 'e1', value: 8 }));
  const dist = (a, b) => len(sketch, a, b);
  near(assert, dist('c', 's'), 8, 1e-8);
  near(assert, dist('c', 'e'), 8, 1e-8);
});

test('contradictory constraints are refused and the sketch is left exactly as it was', () => {
  let sketch = rectangle(20, 10);
  sketch = ok(addConstraint(sketch, { type: 'length', line: 'e1', value: 20 }));
  const frozen = structuredClone(sketch);
  // e1 is horizontal and 20 long: a vertical constraint on it contradicts that.
  let refused = addConstraint(sketch, { type: 'vertical', line: 'e1' });
  assert.equal(refused.ok, false);
  assert.equal(refused.code, 'conflict');
  assert.match(refused.error, /conflict|contradict/i);
  assert.deepEqual(sketch, frozen, 'the input sketch is untouched');
  // A second length on the same line is not stacked: edit the existing dimension instead.
  refused = addConstraint(sketch, { type: 'length', line: 'e1', value: 30 });
  assert.equal(refused.ok, false);
  assert.equal(refused.code, 'duplicate');
  assert.match(refused.error, /already dimensioned/i);
  // Equal on the opposite side is already implied by the rectangle: over-constrained, and named.
  refused = addConstraint(sketch, { type: 'equal', entities: ['e1', 'e3'] });
  assert.equal(refused.code, 'redundant');
  assert.match(refused.error, /Over-constrained/);
  // A different line forced equal to e1 cannot also be given another length; the dimension can be driven instead.
  const free = structuredClone(sketch);
  free.points.push({ id: 'q1', u: 0, v: 30 }, { id: 'q2', u: 12, v: 31 });
  free.entities.push({ id: 'e9', kind: 'line', a: 'q1', b: 'q2', construction: false });
  const half = ok(addConstraint(free, { type: 'equal', entities: ['e1', 'e9'] }));
  refused = addConstraint(half, { type: 'length', line: 'e9', value: 30 });
  assert.equal(refused.ok, false);
  assert.equal(refused.code, 'conflict');
  assert.equal(refused.canDrive, true);
  assert.ok(refused.conflicts.length >= 1);
  const dimension = half.constraints.find((c) => c.type === 'length');
  refused = setDimension(half, dimension.id, -3);
  assert.equal(refused.ok, false);
  assert.match(refused.error, /greater than zero|positive|non-zero/i);
});

test('dragging a corner of a fully dimensioned rectangle carries the rest of it along', () => {
  let sketch = rectangle(20, 10);
  sketch = ok(addConstraint(sketch, { type: 'length', line: 'e1', value: 20 }));
  sketch = ok(addConstraint(sketch, { type: 'length', line: 'e2', value: 10 }));
  // A redundant third length over-constrains (Fusion offers a driven dimension instead).
  const third = addConstraint(sketch, { type: 'length', line: 'e3', value: 20 });
  assert.equal(third.code, 'redundant'); assert.equal(third.canDrive, true);
  sketch = ok(addConstraint(sketch, { type: 'length', line: 'e3', value: 20, driven: true }));
  const dragged = ok(dragPoint(sketch, 'p3', [40, 40]));
  near(assert, pt(dragged, 'p3')[0], 40, 1e-7);
  near(assert, pt(dragged, 'p3')[1], 40, 1e-7);
  near(assert, lineLen(dragged, 'e1'), 20, 1e-7);
  near(assert, lineLen(dragged, 'e2'), 10, 1e-7);
  assert.ok(constraintResidual(dragged) < 1e-8);
  // An unconstrained corner just follows the pointer.
  const free = ok(dragPoint(rectangle(20, 10), 'p3', [33, 18]));
  near(assert, pt(free, 'p3')[0], 33, 1e-8);
  near(assert, pt(free, 'p2')[0], 33, 1e-8, 'the right edge stays vertical');
  near(assert, pt(free, 'p4')[1], 18, 1e-8, 'the top edge stays horizontal');
  assert.equal(dragPoint(sketch, 'nope', [1, 1]).ok, false);
});

test('unsupported pairings are refused with a reason instead of being "solved"', () => {
  const sketch = sketchOf({
    points: { a: [0, 0], b: [10, 0], c: [0, 20], d: [5, 20], k: [30, 0] },
    lines: { e1: ['a', 'b'], e2: ['c', 'd'] }, circles: { e3: ['k', 4] },
  });
  const cases = [
    [{ type: 'parallel', lines: ['e1', 'e3'] }, /two lines/i],
    [{ type: 'perpendicular', lines: ['e1', 'e3'] }, /two lines/i],
    [{ type: 'equal', entities: ['e1', 'e3'] }, /line.*line|circle|arc/i],
    [{ type: 'coincident', points: ['a'] }, /two points/i],
    [{ type: 'coincident', points: ['a', 'a'] }, /two different points/i],
    [{ type: 'horizontal', line: 'e3' }, /line/i],
    [{ type: 'length', line: 'e3', value: 4 }, /line/i],
    [{ type: 'radius', entity: 'e1', value: 4 }, /circle|arc/i],
    [{ type: 'diameter', entity: 'e2', value: 4 }, /circle/i],
    [{ type: 'tangent', entities: ['e1', 'e2'] }, /two lines cannot be tangent/i],
    [{ type: 'bogus', entities: ['e1', 'e3'] }, /unsupported|unknown/i],
    [{ type: 'parallel', lines: ['e1', 'missing'] }, /no longer|missing|exist/i],
  ];
  for (const [constraint, pattern] of cases) {
    const result = addConstraint(sketch, constraint);
    assert.equal(result.ok, false, JSON.stringify(constraint));
    assert.equal(result.code, 'unsupported', JSON.stringify(constraint));
    assert.match(result.error, pattern, JSON.stringify(constraint));
    assert.equal(typeof checkConstraint(sketch, constraint), 'string');
  }
});

test('a constraint that would collapse geometry is refused', () => {
  const sketch = sketchOf({ points: { a: [0, 0], b: [10, 0.1] }, lines: { e1: ['a', 'b'] } });
  const result = addConstraint(addConstraint(sketch, { type: 'horizontal', line: 'e1' }).sketch, { type: 'length', line: 'e1', value: 0 });
  assert.equal(result.ok, false);
});

test('degrees of freedom are reported honestly, rigid motion included', () => {
  let sketch = sketchOf({ points: { a: [0, 0], b: [10, 5] }, lines: { e1: ['a', 'b'] } });
  assert.equal(degreesOfFreedom(sketch), 4);
  sketch = ok(addConstraint(sketch, { type: 'horizontal', line: 'e1' }));
  assert.equal(degreesOfFreedom(sketch), 3);
  sketch = ok(addConstraint(sketch, { type: 'length', line: 'e1', value: 12 }));
  assert.equal(degreesOfFreedom(sketch), 2);
  assert.equal(degreesOfFreedom(rectangle(20, 10)), 4);
  assert.equal(degreesOfFreedom(circleSketch(5)), 3);
});

test('solveSketch re-satisfies stored constraints after a point is moved by hand', () => {
  let sketch = rectangle(20, 10);
  sketch = ok(addConstraint(sketch, { type: 'length', line: 'e1', value: 20 }));
  const moved = structuredClone(sketch);
  moved.points.find((p) => p.id === 'p2').u = 27;
  assert.ok(constraintResidual(moved) > 1);
  const solved = ok(solveSketch(moved));
  assert.ok(constraintResidual(solved) < 1e-8);
  near(assert, lineLen(solved, 'e1'), 20, 1e-8);
});
