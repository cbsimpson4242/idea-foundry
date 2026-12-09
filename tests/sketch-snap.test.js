import assert from 'node:assert/strict';
import { test } from 'node:test';
import { pickSnap, snapTargets } from '../src/sketch-snap.js';

const point = (id, u, v) => ({ id, u, v });
const near = (a, b) => assert.ok(Math.hypot(a[0] - b[0], a[1] - b[1]) < 1e-6, `${a} vs ${b}`);
const of = (targets, kind) => targets.filter((t) => t.kind === kind).map((t) => t.p);
const has = (list, p) => list.some((q) => Math.hypot(q[0] - p[0], q[1] - p[1]) < 1e-6);

// A horizontal line (midpoint (5, 0)) and a vertical line (midpoint (4, 1)) crossing at (4, 0), a circle of radius 4 about (20, 0), and a quarter arc about (0, 20).
const sketch = {
  type: 'sketch',
  points: [point('p1', 0, 0), point('p2', 10, 0), point('p3', 4, -6), point('p4', 4, 8), point('p5', 20, 0), point('p6', 0, 20), point('p7', 6, 20), point('p8', 0, 26)],
  entities: [
    { id: 'e1', kind: 'line', a: 'p1', b: 'p2' },
    { id: 'e2', kind: 'line', a: 'p3', b: 'p4' },
    { id: 'e3', kind: 'circle', c: 'p5', r: 4 },
    { id: 'e4', kind: 'arc', c: 'p6', s: 'p7', e: 'p8', ccw: true },
  ],
  constraints: [],
};

test('lines give midpoints, circles quadrants, arcs a midpoint, crossings an intersection', () => {
  const targets = snapTargets(sketch);
  assert.equal(of(targets, 'point').length, 8);
  const mids = of(targets, 'midpoint');
  assert.ok(has(mids, [5, 0]) && has(mids, [4, 1]), 'both line midpoints');
  assert.deepEqual(of(targets, 'intersection').length, 1);
  near(of(targets, 'intersection')[0], [4, 0]);
  const quadrants = of(targets, 'quadrant');
  for (const q of [[24, 0], [20, 4], [16, 0], [20, -4]]) assert.ok(has(quadrants, q), `quadrant ${q}`);
  // The circle's and the arc's centres are real points already, so they are offered as points, not twice.
  assert.equal(of(targets, 'center').length, 0);
  near(mids.find((p) => p[1] > 20), [6 * Math.SQRT1_2, 20 + 6 * Math.SQRT1_2]);
});

test('a centre is a sketch point, so it is offered as that point and not twice', () => {
  const arc = { points: [point('a', 0, 0), point('b', 3, 0), point('c', 0, 3)], entities: [{ id: 'e', kind: 'arc', c: 'a', s: 'b', e: 'c', ccw: true }] };
  const targets = snapTargets(arc);
  assert.equal(of(targets, 'center').length, 0);
  assert.equal(of(targets, 'point').length, 3);
  assert.equal(of(targets, 'midpoint').length, 1);
});

test('a dragged point and its own curves are left out', () => {
  const targets = snapTargets(sketch, { excludePoints: ['p2'] });
  assert.equal(has(of(targets, 'point'), [10, 0]), false);
  assert.equal(has(of(targets, 'midpoint'), [5, 0]), false, 'the midpoint of the line being dragged');
  assert.equal(of(targets, 'intersection').length, 0, 'and its crossing');
  assert.ok(has(of(targets, 'midpoint'), [4, 1]), 'other curves still offer theirs');
  assert.ok(has(of(targets, 'quadrant'), [24, 0]));
});

test('where two kinds are equally near, the stronger kind wins', () => {
  const targets = [{ kind: 'midpoint', p: [5, 0] }, { kind: 'intersection', p: [5, 0] }];
  assert.equal(pickSnap([5.2, 0.1], targets, 1).kind, 'intersection');
  assert.equal(pickSnap([5.2, 0.1], [...targets].reverse(), 1).kind, 'intersection');
});

test('the nearest target within reach wins, with points and intersections favoured when close', () => {
  const targets = [{ kind: 'point', p: [0, 0] }, { kind: 'midpoint', p: [1, 0] }, { kind: 'quadrant', p: [10, 0] }];
  assert.equal(pickSnap([50, 50], targets, 2), null);
  assert.equal(pickSnap([10.5, 0], targets, 2).kind, 'quadrant');
  assert.deepEqual(pickSnap([10.5, 0], targets, 2).p, [10, 0]);
  assert.equal(pickSnap([10.5, 0], targets, 2).label, 'Quadrant');
  // Slightly nearer the midpoint, but the point is within a third of the reach of that: the point wins.
  assert.equal(pickSnap([0.6, 0], targets, 2).kind, 'point');
  // Clearly nearer the midpoint: the midpoint wins.
  assert.equal(pickSnap([1.6, 0], targets, 2).kind, 'midpoint');
  assert.equal(pickSnap([NaN, 0], targets, 2), null);
  assert.equal(pickSnap([0, 0], targets, 0), null);
  assert.equal(pickSnap([0, 0], [], 2), null);
});

test('an empty or missing sketch has no targets, and a curve with a missing point is skipped', () => {
  assert.deepEqual(snapTargets(null), []);
  assert.deepEqual(snapTargets({ points: [], entities: [] }), []);
  const broken = { points: [point('p1', 0, 0)], entities: [{ id: 'e1', kind: 'line', a: 'p1', b: 'gone' }] };
  assert.deepEqual(snapTargets(broken).map((t) => t.kind), ['point']);
});
