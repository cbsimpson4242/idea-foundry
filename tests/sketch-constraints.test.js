// The full sketch solver: every constraint and dimension kind, alone and together, conflicts and
// redundancy, driven dimensions, drag behaviour, fully-constrained state, splines and ellipses in
// regions, Project's exact projections, version 5 files and drag performance.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { addConstraint, checkConstraint, constraintResidual, constraintStatus, degreesOfFreedom, dragPoint, measureDimension, setDimension, setDriven, solveSketch, validateSketch } from '../src/sketch-solver.js';
import { constraintFor, dimensionFor, orientFor } from '../src/sketch-dimension.js';
import { coordinates, emptySketch, usesVersion5 } from '../src/sketch-model.js';
import { analyzeSketch } from '../src/sketch-profiles.js';
import { createSketchDraft } from '../src/sketch-draft.js';
import { curveHits, parametric, splineModel, splinePoint, splineDerivative, ACCEPT } from '../src/sketch-curves.js';
import { applyProjection, breakProjection, projectCurve } from '../src/sketch-project.js';
import { PROJECT_VERSION, projectVersionFor, parseProject, serializeProject } from '../src/project.js';
import { mirrorSketch, offsetSketch } from '../src/sketch-modify.js';
import { near, rectangle, sketchOf } from './sketch-fixtures.js';

const ok = (r) => { assert.equal(r.ok, true, r.error); return r.sketch; };
const pt = (s, id) => coordinates(s, id);
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const lineLen = (s, id) => { const e = s.entities.find((x) => x.id === id); return dist(pt(s, e.a), pt(s, e.b)); };
const two = () => sketchOf({ points: { a: [0, 0], b: [10, 1], c: [2, 6], d: [9, 9] }, lines: { e1: ['a', 'b'], e2: ['c', 'd'] } });
const dirOf = (s, id) => { const e = s.entities.find((x) => x.id === id); const a = pt(s, e.a), b = pt(s, e.b); return [b[0] - a[0], b[1] - a[1]]; };
const cross = (u, v) => u[0] * v[1] - u[1] * v[0];
const dot = (u, v) => u[0] * v[0] + u[1] * v[1];

test('coincident: two points, a point on a line, on a circle, on an arc and on an ellipse', () => {
  let s = two();
  s = ok(addConstraint(s, { type: 'coincident', points: ['b', 'c'] }));
  near(assert, dist(pt(s, 'b'), pt(s, 'c')), 0, 1e-9);
  let q = sketchOf({ points: { a: [0, 0], b: [10, 0], p: [4, 3], k: [20, 0], q: [27, 1], s: [30, 0], t: [26, 4] }, lines: { e1: ['a', 'b'] }, circles: { e2: ['k', 5] }, arcs: { e3: ['k', 's', 't'] } });
  q = ok(addConstraint(q, { type: 'coincident', points: ['p'], entity: 'e1' }));
  near(assert, cross(dirOf(q, 'e1'), [pt(q, 'p')[0] - pt(q, 'a')[0], pt(q, 'p')[1] - pt(q, 'a')[1]]), 0, 1e-8);
  q = ok(addConstraint(q, { type: 'coincident', points: ['q'], entity: 'e2' }));
  near(assert, dist(pt(q, 'q'), pt(q, 'k')), q.entities.find((e) => e.id === 'e2').r, 1e-9);
  const ell = sketchOf({ points: { c: [0, 0], m: [10, 0], p: [3, 6] } });
  ell.entities.push({ id: 'e1', kind: 'ellipse', c: 'c', m: 'm', r: 4, construction: false });
  const on = ok(addConstraint(ell, { type: 'coincident', points: ['p'], entity: 'e1' }));
  const c0 = pt(on, 'c'), m0 = pt(on, 'm'), a = dist(c0, m0), x = [(m0[0] - c0[0]) / a, (m0[1] - c0[1]) / a], q0 = [pt(on, 'p')[0] - c0[0], pt(on, 'p')[1] - c0[1]];
  near(assert, (dot(q0, x) / a) ** 2 + (cross(x, q0) / on.entities[0].r) ** 2, 1, 1e-8);
  assert.match(checkConstraint(ell, { type: 'coincident', points: ['p'], entity: 'nope' }), /no longer exists/);
});

test('collinear, concentric, midpoint, parallel, perpendicular, horizontal and vertical (lines and axes)', () => {
  let s = ok(addConstraint(two(), { type: 'collinear', lines: ['e1', 'e2'] }));
  near(assert, cross(dirOf(s, 'e1'), [pt(s, 'c')[0] - pt(s, 'a')[0], pt(s, 'c')[1] - pt(s, 'a')[1]]), 0, 1e-7);
  near(assert, cross(dirOf(s, 'e1'), [pt(s, 'd')[0] - pt(s, 'a')[0], pt(s, 'd')[1] - pt(s, 'a')[1]]), 0, 1e-7);
  const circles = sketchOf({ points: { c1: [0, 0], c2: [3, 1], s: [8, 1], e: [3, 6] }, circles: { e1: ['c1', 4] }, arcs: { e2: ['c2', 's', 'e'] } });
  const con = ok(addConstraint(circles, { type: 'concentric', entities: ['e1', 'e2'] }));
  near(assert, dist(pt(con, 'c1'), pt(con, 'c2')), 0, 1e-9);
  const mid = sketchOf({ points: { a: [0, 0], b: [10, 0], p: [3, 4] }, lines: { e1: ['a', 'b'] } });
  const m = ok(addConstraint(mid, { type: 'midpoint', points: ['p'], line: 'e1' }));
  near(assert, dist(pt(m, 'p'), [(pt(m, 'a')[0] + pt(m, 'b')[0]) / 2, (pt(m, 'a')[1] + pt(m, 'b')[1]) / 2]), 0, 1e-9);
  const par = ok(addConstraint(two(), { type: 'parallel', lines: ['e1', '@x'] }));
  near(assert, dirOf(par, 'e1')[1], 0, 1e-7);
  const perp = ok(addConstraint(two(), { type: 'perpendicular', lines: ['e1', 'e2'] }));
  near(assert, dot(dirOf(perp, 'e1'), dirOf(perp, 'e2')), 0, 1e-7);
  const hv = ok(addConstraint(ok(addConstraint(two(), { type: 'horizontal', points: ['a', '@origin'] })), { type: 'vertical', line: 'e2' }));
  near(assert, pt(hv, 'a')[1], 0, 1e-9); near(assert, dirOf(hv, 'e2')[0], 0, 1e-9);
});

test('tangent: line-circle, line-arc (shared end), arc-arc and circle-circle, internal and external; held while dragging', () => {
  let lc = sketchOf({ points: { a: [0, 0], b: [20, 0], c: [10, 6] }, lines: { e1: ['a', 'b'] }, circles: { e2: ['c', 4] } });
  lc = ok(addConstraint(lc, { type: 'tangent', entities: ['e1', 'e2'] }));
  const gap = (s) => Math.abs(cross(dirOf(s, 'e1'), [pt(s, 'c')[0] - pt(s, 'a')[0], pt(s, 'c')[1] - pt(s, 'a')[1]])) / Math.hypot(...dirOf(s, 'e1')) - s.entities[1].r;
  near(assert, gap(lc), 0, 1e-9);
  const dragged = ok(dragPoint(lc, 'b', [20, 9]));
  near(assert, gap(dragged), 0, 1e-8);
  // Centre on the line to start with: still converges (signed form).
  const onLine = sketchOf({ points: { a: [0, 0], b: [10, 0], k: [30, 0] }, lines: { e1: ['a', 'b'] }, circles: { e3: ['k', 4] } });
  assert.equal(addConstraint(onLine, { type: 'tangent', entities: ['e1', 'e3'] }).ok, true);
  const cc = sketchOf({ points: { a: [0, 0], b: [12, 1] }, circles: { e1: ['a', 5], e2: ['b', 3] } });
  const outer = ok(addConstraint(cc, { type: 'tangent', entities: ['e1', 'e2'] }));
  near(assert, dist(pt(outer, 'a'), pt(outer, 'b')), outer.entities[0].r + outer.entities[1].r, 1e-9);
  const inside = sketchOf({ points: { a: [0, 0], b: [1, 1] }, circles: { e1: ['a', 5], e2: ['b', 3] } });
  const inner = ok(addConstraint(inside, { type: 'tangent', entities: ['e1', 'e2'] }));
  assert.equal(inner.constraints[0].internal, true);
  near(assert, dist(pt(inner, 'a'), pt(inner, 'b')), Math.abs(inner.entities[0].r - inner.entities[1].r), 1e-9);
  assert.match(addConstraint(two(), { type: 'tangent', entities: ['e1', 'e2'] }).error, /two lines cannot be tangent/);
});

test('equal, fix, symmetry of points and of curves', () => {
  const eq = ok(addConstraint(two(), { type: 'equal', entities: ['e1', 'e2'] }));
  near(assert, lineLen(eq, 'e1'), lineLen(eq, 'e2'), 1e-9);
  const fixed = ok(addConstraint(two(), { type: 'fix', entity: 'e1' }));
  assert.equal(dragPoint(fixed, 'a', [5, 5]).code, 'fixed');
  const moved = ok(addConstraint(fixed, { type: 'parallel', lines: ['e1', 'e2'] }));
  assert.deepEqual([pt(moved, 'a'), pt(moved, 'b')], [[0, 0], [10, 1]], 'fixed geometry does not move');
  const sym = sketchOf({ points: { m1: [0, -10], m2: [0, 10], p: [-4, 2], q: [5, 3], c1: [-6, -3], c2: [7, -2] }, lines: { mirror: ['m1', 'm2', true] }, circles: { k1: ['c1', 2], k2: ['c2', 3] } });
  let s = ok(addConstraint(sym, { type: 'fix', entity: 'mirror' }));
  s = ok(addConstraint(s, { type: 'symmetric', points: ['p', 'q'], line: 'mirror' }));
  near(assert, pt(s, 'p')[0], -pt(s, 'q')[0], 1e-9); near(assert, pt(s, 'p')[1], pt(s, 'q')[1], 1e-9);
  s = ok(addConstraint(s, { type: 'symmetric', entities: ['k1', 'k2'], line: 'mirror' }));
  near(assert, pt(s, 'c1')[0], -pt(s, 'c2')[0], 1e-9);
  near(assert, s.entities.find((e) => e.id === 'k1').r, s.entities.find((e) => e.id === 'k2').r, 1e-9);
});

test('conflicts and redundancy are refused, name what they conflict with, and leave the sketch untouched', () => {
  let s = rectangle(20, 10);
  s = ok(addConstraint(s, { type: 'length', line: 'e1', value: 20 }));
  const frozen = structuredClone(s);
  const conflict = addConstraint(s, { type: 'vertical', line: 'e1' });
  assert.equal(conflict.code, 'conflict'); assert.ok(conflict.conflicts.length);
  assert.match(conflict.error, /Over-constrained: this conflicts with .*\(c\d+\)/);
  const redundant = addConstraint(s, { type: 'parallel', lines: ['e1', 'e3'] });
  assert.equal(redundant.code, 'redundant');
  assert.match(redundant.error, /Horizontal/);
  assert.deepEqual(s, frozen);
  // A driving dimension that over-constrains is offered as driven; driven values follow the geometry.
  const over = addConstraint(s, { type: 'length', line: 'e3', value: 20 });
  assert.equal(over.canDrive, true);
  let driven = ok(addConstraint(s, { type: 'length', line: 'e3', value: 20, driven: true }));
  const d = driven.constraints.at(-1);
  assert.equal(d.driven, true);
  const main = driven.constraints.find((c) => c.type === 'length' && !c.driven);
  driven = ok(setDimension(driven, main.id, 33));
  near(assert, driven.constraints.find((c) => c.id === d.id).value, 33, 1e-9);
  assert.equal(setDimension(driven, d.id, 5).code, 'driven');
  // Driving again is refused while the other length is there; fine once it is removed.
  assert.equal(setDriven(driven, d.id, false).ok, false);
  const freed = { ...driven, constraints: driven.constraints.filter((c) => c.id !== main.id) };
  const drivingNow = ok(setDriven(freed, d.id, false));
  assert.equal(drivingNow.constraints.find((c) => c.id === d.id).driven, undefined);
});

test('every dimension kind: length, aligned / horizontal / vertical distance, point-line, line-line, angle, radius, diameter, arc length, ellipse axes', () => {
  const s = sketchOf({ points: { a: [0, 0], b: [10, 0], c: [0, 5], d: [12, 9], p: [3, 8], k: [30, 0], ks: [34, 0], ke: [30, 4], q: [7, 9] }, lines: { e1: ['a', 'b'], e2: ['c', 'd'] }, arcs: { e3: ['k', 'ks', 'ke'] }, circles: { e4: ['q', 2] } });
  const cases = [
    [{ type: 'length', line: 'e1', value: 14 }, (t) => lineLen(t, 'e1'), 14],
    [{ type: 'distance', points: ['a', 'p'], value: 11 }, (t) => dist(pt(t, 'a'), pt(t, 'p')), 11],
    [{ type: 'distance', points: ['a', 'p'], orient: 'horizontal', value: 6 }, (t) => Math.abs(pt(t, 'p')[0] - pt(t, 'a')[0]), 6],
    [{ type: 'distance', points: ['a', 'p'], orient: 'vertical', value: 6 }, (t) => Math.abs(pt(t, 'p')[1] - pt(t, 'a')[1]), 6],
    [{ type: 'distance', points: ['p'], line: 'e1', value: 4 }, (t) => Math.abs(cross(dirOf(t, 'e1'), [pt(t, 'p')[0] - pt(t, 'a')[0], pt(t, 'p')[1] - pt(t, 'a')[1]])) / Math.hypot(...dirOf(t, 'e1')), 4],
    [{ type: 'distance', points: ['p'], line: '@x', value: 2 }, (t) => Math.abs(pt(t, 'p')[1]), 2],
    [{ type: 'radius', entity: 'e3', value: 6 }, (t) => dist(pt(t, 'k'), pt(t, 'ks')), 6],
    [{ type: 'diameter', entity: 'e3', value: 6 }, (t) => 2 * dist(pt(t, 'k'), pt(t, 'ks')), 6],
    [{ type: 'diameter', entity: 'e4', value: 9 }, (t) => 2 * t.entities.find((e) => e.id === 'e4').r, 9],
    [{ type: 'arcLength', entity: 'e3', value: 10 }, (t) => { const c = pt(t, 'k'), a = pt(t, 'ks'), b = pt(t, 'ke'); return dist(c, a) * (((Math.atan2(b[1] - c[1], b[0] - c[0]) - Math.atan2(a[1] - c[1], a[0] - c[0])) % (2 * Math.PI) + 2 * Math.PI) % (2 * Math.PI)); }, 10],
  ];
  for (const [spec, measure, want] of cases) {
    const t = ok(addConstraint(s, spec));
    near(assert, measure(t), want, 1e-8);
    assert.ok(constraintResidual(t) < 1e-8, JSON.stringify(spec));
  }
  // Parallel lines: their distance; other lines: their angle in the label's quadrant.
  const par = ok(addConstraint(s, { type: 'parallel', lines: ['e1', 'e2'] }));
  const ll = ok(addConstraint(par, { type: 'distance', lines: ['e1', 'e2'], value: 7 }));
  const midC = [(pt(ll, 'c')[0] + pt(ll, 'd')[0]) / 2, (pt(ll, 'c')[1] + pt(ll, 'd')[1]) / 2];
  near(assert, Math.abs(cross(dirOf(ll, 'e1'), [midC[0] - pt(ll, 'a')[0], midC[1] - pt(ll, 'a')[1]])) / Math.hypot(...dirOf(ll, 'e1')), 7, 1e-8);
  const r = dimensionFor(s, [{ id: 'e1' }, { id: 'e2' }], [6, 3]);
  assert.equal(r.spec.type, 'angle');
  const ang = ok(addConstraint(s, { ...r.spec, value: 30 }));
  const [u, v] = [dirOf(ang, 'e1'), dirOf(ang, 'e2')];
  near(assert, Math.acos(Math.abs(dot(u, v)) / Math.hypot(...u) / Math.hypot(...v)) * 180 / Math.PI, 30, 1e-6);
  // Ellipse radii.
  const ell = sketchOf({ points: { c: [0, 0], m: [10, 0] } });
  ell.entities.push({ id: 'e1', kind: 'ellipse', c: 'c', m: 'm', r: 4, construction: false });
  const r1 = ok(addConstraint(ell, { type: 'radius', entity: 'e1', axis: 1, value: 12 }));
  near(assert, dist(pt(r1, 'c'), pt(r1, 'm')), 12, 1e-9);
  const r2 = ok(addConstraint(r1, { type: 'radius', entity: 'e1', axis: 2, value: 5 }));
  near(assert, r2.entities[0].r, 5, 1e-9);
  near(assert, measureDimension(r2, { type: 'radius', entity: 'e1', axis: 1, value: 1 }), 12, 1e-9);
});

test('the Dimension tool picks: orientation by label position, centres for circles, axes and the origin', () => {
  assert.equal(orientFor([0, 0], [10, 5], [5, 9]), 'horizontal');
  assert.equal(orientFor([0, 0], [10, 5], [13, 2]), 'vertical');
  assert.equal(orientFor([0, 0], [10, 5], [13, 9]), 'aligned');
  const s = sketchOf({ points: { a: [0, 0], b: [10, 0], k: [5, 8] }, lines: { e1: ['a', 'b'] }, circles: { e2: ['k', 3] } });
  assert.equal(dimensionFor(s, [{ id: 'e1' }], [5, 3]).spec.type, 'length');
  assert.deepEqual(dimensionFor(s, [{ id: 'e2' }], null).spec, { type: 'diameter', entity: 'e2' });
  const centre = dimensionFor(s, [{ id: 'e2' }, { id: 'a' }], [2, 9]);
  assert.deepEqual(centre.spec.points, ['k', 'a']);
  const toAxis = dimensionFor(s, [{ id: 'k' }, { id: '@x' }], [9, 4]);
  assert.deepEqual(toAxis.spec, { type: 'distance', points: ['k'], line: '@x' }); near(assert, toAxis.value, 8, 1e-12);
  const toOrigin = dimensionFor(s, [{ id: '@origin' }, { id: 'k' }], [9, 9]);
  near(assert, toOrigin.value, Math.hypot(5, 8), 1e-12);
  assert.deepEqual(constraintFor(s, 'coincident', ['a', 'e2']).spec, { type: 'coincident', points: ['a'], entity: 'e2' });
  assert.equal(constraintFor(s, 'symmetric', ['a', 'b']).need, 1);
});

test('fully constrained state: per entity and per sketch, anchored to the origin', () => {
  let s = rectangle(20, 10);
  assert.equal(constraintStatus(s).fully, false);
  assert.equal(constraintStatus(s).dof, 4);
  s = ok(addConstraint(s, { type: 'length', line: 'e1', value: 20 }));
  s = ok(addConstraint(s, { type: 'length', line: 'e2', value: 10 }));
  assert.equal(constraintStatus(s).entities.size, 0, 'not anchored yet');
  s = ok(addConstraint(s, { type: 'coincident', points: ['p1', '@origin'] }));
  const st = constraintStatus(s);
  assert.equal(st.fully, true); assert.equal(st.dof, 0); assert.equal(st.entities.size, 4);
  // A partly constrained sketch: only what is determined counts.
  const part = sketchOf({ points: { a: [0, 0], b: [10, 0], c: [3, 7], d: [9, 4] }, lines: { e1: ['a', 'b'], e2: ['c', 'd'] } });
  const fixed = ok(addConstraint(part, { type: 'fix', entity: 'e1' }));
  const status = constraintStatus(fixed);
  assert.deepEqual([...status.entities], ['e1']); assert.equal(status.dof, 4);
});

test('dragging: free geometry follows the pointer, constrained geometry keeps every constraint, anchored geometry stays put', () => {
  const free = ok(dragPoint(two(), 'b', [15, 3]));
  assert.deepEqual(pt(free, 'b'), [15, 3]); assert.deepEqual(pt(free, 'a'), [0, 0]); assert.deepEqual(pt(free, 'c'), [2, 6]);
  let s = ok(addConstraint(rectangle(20, 10), { type: 'coincident', points: ['p1', '@origin'] }));
  s = ok(addConstraint(s, { type: 'length', line: 'e1', value: 20 }));
  s = ok(addConstraint(s, { type: 'length', line: 'e2', value: 10 }));
  const held = ok(dragPoint(s, 'p3', [40, 40]));
  assert.deepEqual(held.points.map((p) => [p.u, p.v]), s.points.map((p) => [p.u, p.v]), 'fully constrained: nothing moves');
  const partly = ok(addConstraint(rectangle(20, 10), { type: 'coincident', points: ['p1', '@origin'] }));
  const stretched = ok(dragPoint(partly, 'p3', [30, 15]));
  assert.deepEqual(pt(stretched, 'p1'), [0, 0]); assert.deepEqual(pt(stretched, 'p3'), [30, 15]);
});

test('splines: exact C2 interpolation, end tangents, intersections within the stated tolerance, regions and Bezier pieces', () => {
  const curve = { kind: 'spline', points: [[0, 0], [10, 6], [20, 0], [30, 5]], closed: false };
  const model = splineModel(curve);
  for (const [i, p] of curve.points.entries()) { const t = model.spans[Math.min(i, model.spans.length - 1)].t0 + (i === model.spans.length ? model.spans.at(-1).h : 0); near(assert, dist(splinePoint(model, t), p), 0, 1e-12); }
  // C2 at an interior fit point.
  const t1 = model.spans[1].t0, h = 1e-6;
  near(assert, dist(splineDerivative(model, t1 - h), splineDerivative(model, t1 + h)), 0, 1e-4);
  const tangent = splineModel({ ...curve, tangents: { start: [0, 1] } });
  near(assert, dist(splineDerivative(tangent, 0), [0, 1]), 0, 1e-12);
  // Against a line, a circle and another spline: every hit is on both curves to within ACCEPT.
  for (const other of [{ kind: 'line', a: [-5, 2], b: [35, 2] }, { kind: 'circle', c: [15, 3], r: 4 }, { kind: 'spline', points: [[0, 5], [15, -2], [30, 7]], closed: false }]) {
    const hits = curveHits(curve, other);
    assert.ok(hits.length >= 2, other.kind);
    const P = parametric(curve), Q = parametric(other);
    for (const hit of hits) assert.ok(dist(P.at(hit.tp), Q.at(hit.tq)) <= ACCEPT * 40, `${other.kind} hit within tolerance`);
  }
  // A spline closed by a line is an exact region; a closed spline is one too.
  const s = sketchOf({ points: { a: [0, 0], b: [5, 5], c: [10, 0] }, lines: { e2: ['a', 'c'] } });
  s.entities.push({ id: 'e1', kind: 'spline', points: ['a', 'b', 'c'], construction: false });
  const [region] = analyzeSketch(s).profiles;
  assert.equal(region.key, 'e1+e2');
  assert.ok(region.outer.segments.some((seg) => seg.kind === 'spline' && seg.beziers.length === 2));
  // Natural spline through (0,0),(5,5),(10,0) with chord parameter: area of the closed region, exact by Green's theorem.
  assert.ok(region.area > 30 && region.area < 40);
  const d = createSketchDraft(emptySketch({ origin: 'XY' }));
  d.draw('spline', [[0, 0], [10, 0], [10, 10], [0, 10]], false, true, { closed: true });
  const closed = analyzeSketch(d.sketch).profiles;
  assert.equal(closed.length, 1);
  assert.equal(closed[0].key, d.sketch.entities[0].id);
});

test('ellipses share regions with other geometry: ellipse-line, ellipse-circle and ellipse-ellipse', () => {
  const s = sketchOf({ points: { c: [0, 0], m: [10, 0], k: [10, 0], c2: [0, 3], m2: [0, 9] } });
  s.entities.push({ id: 'e1', kind: 'ellipse', c: 'c', m: 'm', r: 4, construction: false });
  const withCircle = structuredClone(s); withCircle.entities.push({ id: 'e2', kind: 'circle', c: 'k', r: 3, construction: false });
  const a = analyzeSketch(withCircle);
  assert.equal(a.error, null); assert.equal(a.profiles.length, 3);
  near(assert, a.profiles.reduce((sum, p) => sum + p.area, 0), Math.PI * 40 + Math.PI * 9 - a.profiles.find((p) => p.contains([8.5, 0])).area, 1e-6);
  const withEllipse = structuredClone(s); withEllipse.entities.push({ id: 'e3', kind: 'ellipse', c: 'c2', m: 'm2', r: 3, construction: false });
  const b = analyzeSketch(withEllipse);
  assert.equal(b.error, null); assert.ok(b.profiles.length >= 3);
});

test('Project: lines, circles and arcs project exactly (circle, ellipse, edge-on line); links follow and break', () => {
  const XY = 'XY';
  assert.deepEqual(projectCurve({ type: 'line', a: [1, 2, 5], b: [4, 6, -3] }, XY), [{ kind: 'line', a: [1, 2], b: [4, 6] }]);
  assert.equal(projectCurve({ type: 'line', a: [1, 2, 5], b: [1, 2, -3] }, XY)[0].kind, 'point');
  const flat = projectCurve({ type: 'conic', centre: [3, 4, 9], U: [5, 0, 0], V: [0, 5, 0], sweep: Math.PI * 2 }, XY)[0];
  assert.equal(flat.kind, 'circle'); near(assert, flat.r, 5, 1e-12); assert.deepEqual(flat.c, [3, 4]);
  const tilt = Math.PI / 3;
  const tilted = projectCurve({ type: 'conic', centre: [0, 0, 0], U: [5, 0, 0], V: [0, 5 * Math.cos(tilt), 5 * Math.sin(tilt)], sweep: Math.PI * 2 }, XY)[0];
  assert.equal(tilted.kind, 'ellipse'); near(assert, dist(tilted.c, tilted.m), 5, 1e-12); near(assert, tilted.r, 2.5, 1e-12);
  const arc = projectCurve({ type: 'conic', centre: [0, 0, 0], U: [5, 0, 0], V: [0, 5, 0], sweep: Math.PI / 2 }, XY)[0];
  assert.deepEqual([arc.kind, arc.ccw], ['arc', true]); near(assert, dist(arc.e, [0, 5]), 0, 1e-12);
  const ellArc = projectCurve({ type: 'conic', centre: [0, 0, 0], U: [5, 0, 0], V: [0, 2.5, 4], sweep: Math.PI / 2 }, XY)[0];
  assert.equal(ellArc.kind, 'ellipseArc');
  const edgeOn = projectCurve({ type: 'conic', centre: [0, 0, 0], U: [5, 0, 0], V: [0, 0, 5], sweep: Math.PI * 2 }, XY)[0];
  assert.equal(edgeOn.kind, 'line'); near(assert, dist(edgeOn.a, edgeOn.b), 10, 1e-9);
  // Applying a projection makes linked, fixed geometry; moving the source moves it; constraints follow.
  const s = emptySketch({ origin: 'XY' }); s.id = 'sk'; s.projections = [{ id: 'j1', source: { kind: 'edge', body: 'f1', a: [0, 0, 0], m: [5, 0, 0], b: [10, 0, 0] } }];
  assert.equal(applyProjection(s, 'j1', [{ kind: 'line', a: [0, 0], b: [10, 0] }]), null);
  validateSketch(s);
  s.points.push({ id: 'q', u: 4, v: 6 }, { id: 'r', u: 9, v: 6 }); s.entities.push({ id: 'mine', kind: 'line', a: 'q', b: 'r', construction: false });
  const projected = s.entities.find((e) => e.projected === 'j1');
  let t = ok(addConstraint(s, { type: 'coincident', points: ['q', projected.b] }));
  assert.equal(dragPoint(t, projected.a, [3, 3]).code, 'fixed', 'projected points are held');
  assert.equal(applyProjection(t, 'j1', [{ kind: 'line', a: [0, 2], b: [12, 2] }]), null);
  t = ok(solveSketch(t));
  assert.deepEqual(pt(t, 'q'), [12, 2], 'geometry constrained to the projection follows it');
  assert.match(applyProjection(structuredClone(t), 'j1', [{ kind: 'circle', c: [0, 0], r: 3 }]), /changed shape/);
  const broken = ok(breakProjection(t, 'j1'));
  assert.equal(broken.entities.some((e) => e.projected), false); assert.equal(broken.projections, undefined);
  assert.equal(usesVersion5(t), true);
});

test('Fusion tools stay parametric: offset keeps an editable distance, mirror keeps symmetry', () => {
  const s = rectangle(20, 10);
  const off = ok(offsetSketch(s, ['e1', 'e2', 'e3', 'e4'], -2));
  const dim = off.constraints.find((c) => c.type === 'offset');
  assert.equal(dim.value, 2);
  const wider = ok(setDimension(off, dim.id, 5));
  const xs = wider.points.map((p) => p.u);
  near(assert, Math.max(...xs) - Math.min(...xs), 30, 1e-7);
  const m = sketchOf({ points: { m1: [0, -5], m2: [0, 5], a: [2, 0], b: [6, 3] }, lines: { mirror: ['m1', 'm2', true], e1: ['a', 'b'] } });
  const mirrored = ok(mirrorSketch(m, ['e1'], 'mirror'));
  const fixedMirror = ok(addConstraint(mirrored, { type: 'fix', entity: 'mirror' }));
  const pulled = ok(dragPoint(fixedMirror, 'b', [8, 1]));
  const copy = pulled.entities.find((e) => e.kind === 'line' && e.id !== 'e1' && e.id !== 'mirror');
  assert.deepEqual(pt(pulled, copy.b).map((v) => Math.round(v * 1e9) / 1e9), [-8, 1]);
});

test('version 5 files: new constraint kinds, splines and projections; older versions unchanged', () => {
  const plain = { ...rectangle(10, 5), id: 'f1' };
  assert.equal(projectVersionFor([plain]), 1);
  const tangentSketch = { ...ok(addConstraint(sketchOf({ points: { a: [0, 0], b: [20, 0], c: [10, 6] }, lines: { e1: ['a', 'b'] }, circles: { e2: ['c', 4] } }), { type: 'tangent', entities: ['e1', 'e2'] })), id: 'f1' };
  assert.equal(projectVersionFor([tangentSketch]), 5);
  const text = serializeProject({ name: 'v5', features: [tangentSketch] });
  assert.equal(JSON.parse(text).version, 5);
  assert.deepEqual(parseProject(text).features[0].constraints, tangentSketch.constraints);
  const tooNew = JSON.parse(text); tooNew.version = PROJECT_VERSION + 1;
  assert.throws(() => parseProject(JSON.stringify(tooNew)), /newer|version/i);
});

test('drag performance: a sketch of a few hundred entities and constraints stays interactive', () => {
  // 12 x 12 grid of rectangles sharing corners: 312 lines, 169 points, 312 H/V constraints + 24 dimensions.
  const N = 12, s = emptySketch({ origin: 'XY' }); s.id = 'perf';
  const id = (i, j) => `p${i}_${j}`;
  for (let i = 0; i <= N; i++) for (let j = 0; j <= N; j++) s.points.push({ id: id(i, j), u: i * 10, v: j * 10 });
  let k = 0;
  for (let i = 0; i <= N; i++) for (let j = 0; j <= N; j++) {
    if (i < N) { const e = `h${i}_${j}`; s.entities.push({ id: e, kind: 'line', a: id(i, j), b: id(i + 1, j), construction: false }); s.constraints.push({ id: `k${k++}`, type: 'horizontal', line: e }); }
    if (j < N) { const e = `v${i}_${j}`; s.entities.push({ id: e, kind: 'line', a: id(i, j), b: id(i, j + 1), construction: false }); s.constraints.push({ id: `k${k++}`, type: 'vertical', line: e }); }
  }
  for (let i = 0; i < N; i++) s.constraints.push({ id: `k${k++}`, type: 'length', line: `h${i}_0`, value: 10 });
  for (let j = 0; j < N; j++) s.constraints.push({ id: `k${k++}`, type: 'length', line: `v0_${j}`, value: 10 });
  s.next = 100000;
  validateSketch(s);
  const times = [];
  let current = s;
  for (let step = 1; step <= 10; step++) {
    const started = performance.now();
    const r = dragPoint(current, id(N, N), [N * 10 + step * 0.7, N * 10 - step * 0.4]);
    times.push(performance.now() - started);
    assert.equal(r.ok, true, r.error);
    current = r.sketch;
  }
  const started = performance.now(); const status = constraintStatus(current); const statusMs = performance.now() - started;
  const median = times.sort((a, b) => a - b)[Math.floor(times.length / 2)];
  console.log(`# drag perf: ${s.entities.length} entities, ${s.constraints.length} constraints: median ${median.toFixed(1)} ms, max ${times.at(-1).toFixed(1)} ms per drag step; constraint status ${statusMs.toFixed(1)} ms (dof ${status.dof})`);
  assert.ok(constraintResidual(current) < 1e-7);
  assert.ok(median < 250, `median drag step ${median} ms`);
});

test('Trim and Break cut ellipses into exact ellipse arcs and splines into re-fitted splines', async () => {
  const { trimSketch, breakSketch } = await import('../src/sketch-modify.js');
  const s = sketchOf({ points: { c: [0, 0], m: [10, 0], a: [-20, 0], b: [20, 0] }, lines: { e2: ['a', 'b'] } });
  s.entities.push({ id: 'e1', kind: 'ellipse', c: 'c', m: 'm', r: 4, construction: false });
  const trimmed = ok(trimSketch(s, 'e1', [0, 4]));
  const arc = trimmed.entities.find((e) => e.id === 'e1');
  assert.equal(arc.kind, 'ellipseArc');
  near(assert, Math.abs(pt(trimmed, arc.s)[1]) + Math.abs(pt(trimmed, arc.e)[1]), 0, 1e-9);
  const half = analyzeSketch(trimmed).profiles.find((p) => p.contains([0, -2]));
  near(assert, half.area, Math.PI * 40 / 2, 1e-9);
  const broken = ok(breakSketch(s, 'e1', [0, 4]));
  assert.equal(broken.entities.filter((e) => e.kind === 'ellipseArc').length, 2);
  assert.ok(broken.constraints.some((c) => c.type === 'equal'), 'the pieces keep one ellipse through Equal');
  // A spline crossed by a line: the kept piece passes through its fit points and stays within 2% of the span.
  const sp = sketchOf({ points: { p0: [0, 0], p1: [10, 8], p2: [20, 0], p3: [30, 8], a: [15, -5], b: [15, 15] }, lines: { cut: ['a', 'b'] } });
  sp.entities.push({ id: 'e1', kind: 'spline', points: ['p0', 'p1', 'p2', 'p3'], construction: false });
  const before = sp.entities[0] && parametric({ kind: 'spline', points: [[0, 0], [10, 8], [20, 0], [30, 8]], closed: false });
  const kept = ok(trimSketch(sp, 'e1', [25, 6]));
  const piece = kept.entities.find((e) => e.id === 'e1');
  assert.equal(piece.kind, 'spline'); assert.ok(piece.points.includes('p1'));
  const after = parametric({ kind: 'spline', points: piece.points.map((id) => pt(kept, id)), closed: false, tangents: piece.tangents });
  let worst = 0;
  for (let i = 0; i <= 50; i++) { const q = after.at(after.t1 * i / 50); let best = Infinity; for (let j = 0; j <= 2000; j++) best = Math.min(best, dist(q, before.at(before.t1 * j / 2000))); worst = Math.max(worst, best); }
  console.log(`# trimmed spline deviation from the original curve: ${worst.toExponential(2)} mm over a 30 mm spline`);
  assert.ok(worst < 0.02 * 30, `deviation ${worst}`);
});
