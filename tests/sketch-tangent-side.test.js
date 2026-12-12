// Tangent between a line and a circle or arc (written as a distance): the circle stays on the side of the line it was on.
// A drag reads that side from the sketch as it was before the pointer's target was written, so one pointer step that
// carries the centre more than its radius across the line gives what many small steps give: the circle stays on its side,
// pressed against the line, or the line moves ahead of it when it is free to (sketch-solver.js, buildModel `before`).
// The same holds when the line is dragged: an end of a line Tangent to a fixed circle, dragged to where the line could
// only be on the other side of the circle, leaves the line on its side, the end sliding along it.
// Where it cannot stay on its side (its size is free and the line cannot move), the drag reads the side with the target
// written, as drags did before they read it from `before`, and the circle comes out on the other side (dragPoint). That
// is tried only after every side-keeping attempt (the hard path, the point moved alone, the fallback) has failed.
// Side-keeping is tried only where the target written, or the drag as it was before, would put a circle on the other side
// of its line in space (a line whose ends change order is the same line); any other drag is exactly what it was before.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { addConstraint, constraintResidual, dragPoint, fixedPoints, solveCount, solveSketch } from '../src/sketch-solver.js';
import { createSketchDraft } from '../src/sketch-draft.js';
import { moveSketch } from '../src/sketch-modify.js';
import { coordinates, entityOf } from '../src/sketch-model.js';
import { rectParts, sketchOf } from './sketch-fixtures.js';

// A pointer drag of a point (dragPoint `drag`, as the sketch UI's point handles make it through editHandle).
const pointer = (s, id, target) => dragPoint(s, id, target, { drag: true });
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
// With `kept`, every step is checked to be the side-keeping solve (no retry).
const steps = (s, id, target, n = 60, { kept = false } = {}) => {
  const from = P(s, id);
  let refused = 0;
  for (let k = 1; k <= n; k++) {
    const at = [from[0] + (target[0] - from[0]) * k / n, from[1] + (target[1] - from[1]) * k / n];
    if (kept) { s = sideKept(s, id, at, `step ${k}`); continue; }
    const r = pointer(s, id, at);
    if (r.ok) s = r.sketch; else refused++;
  }
  return { sketch: s, refused };
};
// What a drag's side-keeping solves give: dragPoint's hard solve, then the point moved alone with the rest of the sketch
// held, every other point and every size but that of a circle or ellipse centred on it ('r' in it, as dragPoint reads it;
// taken if that brings it nearer the target; an end of the line is then slid along it to the point nearest the target), then
// the fallback, all with the side read from before the target. A drag that returns exactly this (and this succeeded) did not need the retry that reads the
// side with the target written.
const keepingSide = (s, id, target) => {
  const hard = solveSketch(s, { fixed: { [id]: target }, before: s });
  if (hard.ok || hard.code !== 'conflict') return hard;
  const moved = structuredClone(s);
  Object.assign(moved.points.find((p) => p.id === id), { u: target[0], v: target[1] });
  const fixed = fixedPoints(s), hold = Object.fromEntries(s.points.filter((p) => p.id !== id && !fixed.has(p.id)).map((p) => [p.id, [p.u, p.v]]));
  const own = { except: new Set(s.entities.filter((e) => 'r' in e && e.c === id).map((e) => e.id)) };
  if (Object.keys(hold).length) {
    const alone = solveSketch(moved, { fixed: hold, mobility: { [id]: 1e-3 }, before: s, holdRadii: own });
    const gap = (t) => len(sub(P(t, id), target));
    if (alone.ok && gap(alone.sketch) < gap(s) - 1e-7) {
      // An end of the Tangent line L is then put at the point of the line (as it came to rest) nearest the target.
      const e = entityOf(s, 'L');
      if (e.a !== id && e.b !== id) return alone;
      const o = P(alone.sketch, e.a === id ? e.b : e.a), d = sub(P(alone.sketch, id), o), t = (sub(target, o)[0] * d[0] + sub(target, o)[1] * d[1]) / (d[0] * d[0] + d[1] * d[1]);
      const slid = solveSketch(alone.sketch, { fixed: { ...hold, [id]: [o[0] + d[0] * t, o[1] + d[1] * t] }, before: s, holdRadii: own });
      return slid.ok && gap(slid.sketch) < gap(alone.sketch) - 1e-7 ? slid : alone;
    }
  }
  return solveSketch(moved, { mobility: { [id]: 1e-3 }, before: s });
};
// dragPoint as it was before it read the side from before the target: the hard solve, then the fallback, with the side
// read where the target puts the geometry.
const asBefore = (s, id, target) => {
  const hard = solveSketch(s, { fixed: { [id]: target } });
  if (hard.ok || hard.code !== 'conflict') return hard;
  const moved = structuredClone(s);
  Object.assign(moved.points.find((p) => p.id === id), { u: target[0], v: target[1] });
  return solveSketch(moved, { mobility: { [id]: 1e-3 } });
};
const sideKept = (s, id, target, what) => {
  const kept = keepingSide(s, id, target);
  assert.equal(kept.ok, true, `${what}: the side can be kept`);
  const r = pointer(s, id, target);
  assert.deepEqual(r, kept, `${what}: the drag is the side-keeping solve, with no retry`);
  return r.sketch;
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
  const one = sideKept(s0, 'c', [0, -8], 'one step');
  assert.equal(sideOf(ok(solveSketch(s0, { fixed: { c: [0, -8] } })), 'L', 'K'), -1, 'a retry (the side read at the target) would cross');
  assert.deepEqual(P(one, 'c'), [0, -8], 'the centre goes where the pointer is');
  assert.equal(sideOf(one, 'L', 'K'), 1, 'the circle stays above the line');
  touches(one, 'L', 'K', 'one step');
  assert.ok(P(one, 'a')[1] < -8 && P(one, 'b')[1] < -8, 'the line was pushed down ahead of the circle');
  const many = steps(s0, 'c', [0, -8], 60, { kept: true });
  sameCoords(one, many.sketch, 1e-6, 'one step and many small steps');
  close(one.entities.find((e) => e.id === 'K').r, many.sketch.entities.find((e) => e.id === 'K').r, 1e-6, 'radius');
  // Off the vertical too: on its side, touching.
  const slant = sideKept(s0, 'c', [3, -12], 'slanted step');
  assert.equal(sideOf(slant, 'L', 'K'), 1);
  touches(slant, 'L', 'K', 'slanted step');
  assert.ok(constraintResidual(slant) <= STORED);
});

test('a fixed line and a circle of free size: it cannot keep its side, so a drag across the line takes it to the other side, as before', () => {
  // On its side, touching the fixed line, with its centre at the pointer beyond the line, the circle would need a radius
  // below nothing: impossible. The drag then reads the side at the target, as drags did before they kept the side, so the
  // centre goes to the pointer and the circle, tangent to the line, is on the far side with its radius the centre's
  // distance from the line. Worked out by hand: the line along v = 0 does not move; the centre is the target.
  for (const [u, v] of [[0, -8], [3, -12], [-6, -2], [0, -0.5]]) {
    const what = `to (${u}, ${v})`;
    const s0 = lineAndCircle({ fixLine: true });
    assert.equal(keepingSide(s0, 'c', [u, v]).ok, false, `${what}: keeping the side is refused`);
    const expected = (s) => {
      assert.deepEqual([P(s, 'a'), P(s, 'b')], [[-20, 0], [20, 0]], `${what}: the fixed line has not moved`);
      assert.deepEqual(P(s, 'c'), [u, v], `${what}: the centre is at the pointer`);
      close(radiusOf(s, 'K'), -v, 1e-9, `${what}: radius`);
      assert.equal(sideOf(s, 'L', 'K'), -1, `${what}: on the far side of the line`);
      touches(s, 'L', 'K', what);
    };
    // In one step,
    expected(ok(pointer(s0, 'c', [u, v])));
    // and in small steps: the circle shrinks against the line as the centre comes down to it, then grows on the other side.
    const many = steps(s0, 'c', [u, v]);
    assert.equal(many.refused, 0, `${what}: no step is refused`);
    expected(many.sketch);
  }
});

test('the fallback path: a fixed line and a circle of fixed radius dragged across in one step stays pressed against the line on its side', () => {
  const s0 = lineAndCircle({ fixLine: true, radius: true });
  // The hard solve (centre at the pointer) cannot hold; the fallback brings the centre as near the pointer as it may.
  assert.equal(solveSketch(s0, { fixed: { c: [2, -8] }, before: s0 }).ok, false, 'the pointer is out of reach');
  // Nor with the side read at the target (radius 5, centre 8 from the line), so that retry does not take the circle across.
  assert.equal(solveSketch(s0, { fixed: { c: [2, -8] } }).ok, false, 'nor on the other side');
  const one = sideKept(s0, 'c', [2, -8], 'one step');
  assert.equal(sideOf(one, 'L', 'K'), 1, 'still above the line');
  close(P(one, 'c')[0], 2, STORED, 'the centre follows the pointer along the line');
  close(P(one, 'c')[1], 5, STORED, 'and is pressed against the line');
  touches(one, 'L', 'K', 'one step');
  sameCoords(one, steps(s0, 'c', [2, -8], 60, { kept: true }).sketch, 1e-6, 'one step and many small steps');
  // The fallback by itself (the target already written, the side read from before it).
  const moved = structuredClone(s0);
  Object.assign(moved.points.find((p) => p.id === 'c'), { u: 2, v: -8 });
  const fallback = ok(solveSketch(moved, { mobility: { c: 1e-3 }, before: s0 }));
  assert.equal(sideOf(fallback, 'L', 'K'), 1);
  close(P(fallback, 'c')[1], 5, STORED, 'fallback: pressed against the line');
});

test('an arc Tangent to a line keeps its side through one drag step across the line, unless it cannot', () => {
  const free = lineAndArc();
  const one = sideKept(free, 'c', [1, -8], 'free line');
  assert.equal(sideOf(one, 'L', 'K'), 1, 'free line: the arc stays above it');
  touches(one, 'L', 'K', 'free line');
  assert.ok(P(one, 'a')[1] < -8 && P(one, 'b')[1] < -8, 'free line: pushed down ahead of the arc');
  assert.ok(constraintResidual(one) <= STORED);
  const many = steps(free, 'c', [1, -8], 60, { kept: true });
  assert.equal(sideOf(many.sketch, 'L', 'K'), 1);
  // A fixed line: as for a circle of free size, the arc cannot keep its side with its centre beyond the line, so it goes
  // to the other side: centre at the pointer, both ends 8 from it (the centre's distance from the line), touching the line.
  const fixed = lineAndArc({ fixLine: true });
  assert.equal(keepingSide(fixed, 'c', [1, -8]).ok, false);
  for (const [what, s] of [['fixed line, one step', ok(pointer(fixed, 'c', [1, -8]))], ['fixed line, small steps', steps(fixed, 'c', [1, -8]).sketch]]) {
    assert.deepEqual([P(s, 'a'), P(s, 'b')], [[-20, 0], [20, 0]], `${what}: the line has not moved`);
    assert.deepEqual(P(s, 'c'), [1, -8], `${what}: the centre is at the pointer`);
    close(len(sub(P(s, 's'), P(s, 'c'))), 8, STORED, `${what}: start radius`);
    close(len(sub(P(s, 'e'), P(s, 'c'))), 8, STORED, `${what}: end radius`);
    assert.equal(sideOf(s, 'L', 'K'), -1, `${what}: below the line`);
    touches(s, 'L', 'K', what);
  }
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
    const one = sideKept(s0, 'c2', [10, -9], what);
    assert.deepEqual(P(one, 'c2'), [10, -9], `${what}: K2's centre goes where the pointer is`);
    assert.equal(sideOf(one, 'L', 'K1'), 1, `${what}: K1 above the line`);
    assert.equal(sideOf(one, 'L', 'K2'), 1, `${what}: K2 above the line`);
    touches(one, 'L', 'K1', what);
    touches(one, 'L', 'K2', what);
    const many = steps(s0, 'c2', [10, -9], 60, { kept: true }).sketch;
    assert.equal(sideOf(many, 'L', 'K2'), 1, `${what}: small steps keep K2 above the line too`);
  }
});

test('other circles that cannot keep their side of a fixed line go across it, as before drags kept the side', () => {
  const distanceTo = (s, L, q) => { const e = entityOf(s, L), a = P(s, e.a), d = sub(P(s, e.b), a); return Math.abs(cross(d, sub(q, a))) / len(d); };
  const across = (s0, target, what, more = () => {}) => {
    assert.equal(keepingSide(s0, 'c', target).ok, false, `${what}: the side cannot be kept`);
    const r = pointer(s0, 'c', target);
    assert.deepEqual(r, asBefore(s0, 'c', target), `${what}: as before`);
    const s = ok(r);
    assert.deepEqual([P(s, 'a'), P(s, 'b')], [[-20, 0], [20, 0]], `${what}: the fixed line has not moved`);
    assert.equal(sideOf(s, 'L', 'K'), -1, `${what}: below the line`);
    touches(s, 'L', 'K', what);
    more(s);
    assert.ok(constraintResidual(s) <= STORED, what);
  };
  // A line through a fixed end, held Horizontal (so it cannot move): the centre at the pointer, radius 8.
  let s0 = sketchOf({ points: { a: [-20, 0], b: [20, 0], c: [0, 5] }, lines: { L: ['a', 'b'] }, circles: { K: ['c', 5] } });
  for (const spec of [{ type: 'fix', points: ['a'] }, { type: 'horizontal', line: 'L' }, { type: 'tangent', entities: ['L', 'K'] }]) s0 = ok(addConstraint(s0, spec));
  across(s0, [0, -8], 'horizontal line with a fixed end', (s) => { assert.deepEqual(P(s, 'c'), [0, -8]); close(radiusOf(s, 'K'), 8, 1e-9, 'radius'); });
  // The centre On a fixed circle of radius 5 about the origin: the pointer at (3, -4) is on that circle, so the centre is
  // there and the radius is its distance from the line, 4.
  s0 = sketchOf({ points: { a: [-20, 0], b: [20, 0], c: [0, 5], d: [0, 0] }, lines: { L: ['a', 'b'] }, circles: { K: ['c', 5], N: ['d', 5] } });
  for (const spec of [{ type: 'fix', entity: 'L' }, { type: 'fix', entity: 'N' }, { type: 'tangent', entities: ['L', 'K'] }, { type: 'coincident', points: ['c'], entity: 'N' }]) s0 = ok(addConstraint(s0, spec));
  across(s0, [3, -4], 'centre On a fixed circle', (s) => { assert.deepEqual(P(s, 'c'), [3, -4]); close(radiusOf(s, 'K'), 4, 1e-9, 'radius'); });
  // The centre On a fixed vertical line u = 5, the pointer off it (the fallback): the centre on that line below the fixed line.
  s0 = sketchOf({ points: { a: [-20, 0], b: [20, 0], c: [5, 5], m1: [5, -20], m2: [5, 20] }, lines: { L: ['a', 'b'], M: ['m1', 'm2'] }, circles: { K: ['c', 5] } });
  for (const spec of [{ type: 'fix', entity: 'L' }, { type: 'fix', entity: 'M' }, { type: 'tangent', entities: ['L', 'K'] }, { type: 'coincident', points: ['c'], entity: 'M' }]) s0 = ok(addConstraint(s0, spec));
  across(s0, [0, -8], 'centre On a fixed vertical line', (s) => close(P(s, 'c')[0], 5, STORED, 'the centre stays on u = 5'));
  // Tangent to two fixed lines, v = 0 and v = u + 10, from inside the wedge between them (below v = u + 10, above v = 0),
  // dragged far below v = 0: it goes into the wedge below v = 0, still on its side of v = u + 10, touching both.
  s0 = sketchOf({ points: { a: [-20, 0], b: [20, 0], p: [-20, -10], q: [20, 30], c: [5, 3] }, lines: { L: ['a', 'b'], M: ['p', 'q'] }, circles: { K: ['c', 3] } });
  for (const spec of [{ type: 'fix', entity: 'L' }, { type: 'fix', entity: 'M' }, { type: 'tangent', entities: ['L', 'K'] }, { type: 'tangent', entities: ['M', 'K'] }]) s0 = ok(addConstraint(s0, spec));
  assert.equal(sideOf(s0, 'M', 'K'), -1);
  across(s0, [-12, -30], 'Tangent to two fixed lines', (s) => {
    assert.equal(sideOf(s, 'M', 'K'), -1, 'still on its side of the other line');
    close(distanceTo(s, 'M', P(s, 'c')), radiusOf(s, 'K'), STORED, 'touches the other line');
  });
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
    const dragged = ok(pointer(s0, id, target));
    assert.deepEqual(dragged, ok(solveSketch(s0, { fixed: { [id]: target } })), what);
    assert.equal(sideOf(dragged, 'L', 'K'), 1, what);
    touches(dragged, 'L', 'K', what);
  }
  // Pressed against a fixed line without crossing it (the fallback): as before.
  const s0 = lineAndCircle({ fixLine: true, radius: true });
  const pressed = ok(pointer(s0, 'c', [2, 3]));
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

// A Horizontal line along v = 0 from (-20, 0) to (20, 0), Tangent to a fixed circle of radius 5 about (0, 5) above it.
const horizontalUnderFixedCircle = () => {
  let s = sketchOf({ points: { a: [-20, 0], b: [20, 0], c: [0, 5] }, lines: { L: ['a', 'b'] }, circles: { K: ['c', 5] } });
  for (const spec of [{ type: 'fix', entity: 'K' }, { type: 'horizontal', line: 'L' }, { type: 'tangent', entities: ['L', 'K'] }]) s = ok(addConstraint(s, spec));
  return s;
};
// Which side of its line a circle's centre is on in space: the half-plane of the infinite line it is in, named against the
// line's direction turned, if need be, to point the way the line pointed in `s0` (where the drag began). A line whose end is
// slid past its other end, or that is turned round, does not by that count as having the circle on its other side.
const written = (s, id, target) => { const t = structuredClone(s); Object.assign(t.points.find((p) => p.id === id), { u: target[0], v: target[1] }); return t; };
const geometricSide = (s, s0, L, round) => {
  const e = entityOf(s, L), r = entityOf(s0, L), d = sub(P(s, e.b), P(s, e.a)), d0 = sub(P(s0, r.b), P(s0, r.a));
  return sideOf(s, L, round) * (d[0] * d0[0] + d[1] * d0[1] < 0 ? -1 : 1);
};
// Whether writing a drag's target changes which side of its line in space a Tangent circle is on: only then does the drag
// try keeping the side.
const sideChanges = (s0, id, target, pairs = [['L', 'K']]) => pairs.some(([L, round]) => geometricSide(written(s0, id, target), s0, L, round) !== sideOf(s0, L, round));
// Point a fixed at (-20, 0), the line L from a to b 40 long, Tangent to a free circle of radius 5 about (0, 5) above it.
const fixedEndWithLength = () => {
  let s = sketchOf({ points: { a: [-20, 0], b: [20, 0], c: [0, 5] }, lines: { L: ['a', 'b'] }, circles: { K: ['c', 5] } });
  for (const spec of [{ type: 'fix', points: ['a'] }, { type: 'length', line: 'L', value: 40 }, { type: 'tangent', entities: ['L', 'K'] }]) s = ok(addConstraint(s, spec));
  return s;
};

test('a Horizontal line Tangent to a fixed circle: its end dragged above the circle leaves the line where it is, below it', () => {
  const s0 = horizontalUnderFixedCircle();
  // The line can only be at v = 0 (below the circle) or at v = 10 (above it). Dragged to (15, 10), the end could be held there
  // with the line above the circle, its ends swapped or not: both put the circle on the other side of the line. Every pointer
  // move of a drag starts again from the sketch where the drag began (as in the sketch UI), so a drag that went back and forth
  // between snapped rows would have the line jump across the circle with them.
  const below = (target, what) => {
    const r = ok(pointer(s0, 'b', target));
    return check(r, what);
  };
  const check = (r, what) => {
    close(P(r, 'a')[1], 0, STORED, `${what}: a stays on v = 0`);
    close(P(r, 'b')[1], 0, STORED, `${what}: b stays on v = 0`);
    assert.equal(geometricSide(r, s0, 'L', 'K'), 1, `${what}: the circle is above the line`);
    touches(r, 'L', 'K', what);
    assert.deepEqual(P(r, 'c'), [0, 5]);
    return r;
  };
  // A retry reading the side at (15, 10) would put the line above the circle there.
  const crossed = ok(solveSketch(s0, { fixed: { b: [15, 10] } }));
  close(P(crossed, 'b')[1], 10, STORED, 'the side read at the target: the line above the circle');
  below([15, 10], 'snapped row (15, 10)');
  below([15, 10.5], 'unsnapped (15, 10.5)');
  // A sweep of targets, on snapped rows and between them, through and beyond the far side of the circle.
  // Past a and up (u < -20, v near 10) the drag as it was before turned the line end for end and put it above the circle,
  // though the target itself crossed nothing.
  let refused = 0, refusedBefore = 0, crossings = 0;
  // Past a (u < -20) the line's ends change order: it stays where it is all the same.
  for (const u of [-35, -25, -5, 5, 15, 25]) {
    for (let k = -12; k <= 32; k++) {
      for (const v of [k / 2, k / 2 + 0.37]) {
        const what = `(${u}, ${v})`, r = pointer(s0, 'b', [u, v]);
        // Where the target crosses nothing the drag is as it was before, refused where it was (the line stays where the last
        // accepted step left it); far above the circle nothing near the target can be reached on either side.
        if (!asBefore(s0, 'b', [u, v]).ok) refusedBefore++;
        if (!r.ok) { assert.equal(asBefore(s0, 'b', [u, v]).ok, false, `${what}: refused, as before`); refused++; continue; }
        check(r.sketch, what);
        // Where the target, or the drag as it was before, would put the circle on the other side of the line, the side-keeping
        // solve; elsewhere as before.
        const was = asBefore(s0, 'b', [u, v]), crossedBefore = was.ok && geometricSide(was.sketch, s0, 'L', 'K') !== 1;
        if (crossedBefore) crossings++;
        assert.deepEqual(r, sideChanges(s0, 'b', [u, v]) || crossedBefore ? keepingSide(s0, 'b', [u, v]) : was, `${what}: the side-keeping solve, or as before`);
      }
    }
  }
  assert.ok(refused < refusedBefore, `${refused} of 540 refused, ${refusedBefore} before`);
  assert.ok(crossings > 0, 'the drag as before crossed the circle somewhere');
  // The other end is held where it was: the dragged end slides along v = 0.
  assert.deepEqual(P(ok(pointer(s0, 'b', [15, 10])), 'a'), [-20, 0]);
});

test('drags compared with how they were before drags kept the side: everything that was allowed still is, and the side is kept wherever it can be', () => {
  const sketches = {
    'free line, circle': lineAndCircle(),
    'fixed line, circle': lineAndCircle({ fixLine: true }),
    'fixed line, circle of set radius': lineAndCircle({ fixLine: true, radius: true }),
    'free line, arc': lineAndArc(),
    'fixed line, arc': lineAndArc({ fixLine: true }),
    'Horizontal line, fixed circle': horizontalUnderFixedCircle(),
    'Horizontal line, free circle': lineUnderCircle({ horizontal: true }),
    'free line, fixed circle': lineUnderCircle({ fixCircle: true }),
    'fixed end, length 40, free circle': fixedEndWithLength(),
  };
  // The last ones take b past a (and a past b), along the line or off it, and b far beyond its reach.
  const targets = [[0, -8], [3, -12], [2, 3], [6, 9], [-6, -2], [15, 10], [15, 10.5], [25, -4], [-30, 0], [-30, 0.3], [-30, -3], [30, 2], [60, 10]];
  let count = 0, allowedBefore = 0, keptSide = 0, crossedAsBefore = 0, same = 0;
  for (const [name, s0] of Object.entries(sketches)) {
    for (const id of ['c', 'b', 'a']) {
      if (fixedPoints(s0).has(id)) continue;
      for (const target of targets) {
        const what = `${name}: ${id} to (${target})`;
        const r = pointer(s0, id, target), was = asBefore(s0, id, target), kept = keepingSide(s0, id, target);
        count++;
        if (was.ok) { allowedBefore++; assert.equal(r.ok, true, `${what}: allowed before, allowed now`); }
        // A target that changes no side, dragged as before without changing one either: the drag is exactly what it was.
        if (!sideChanges(s0, id, target) && !(was.ok && geometricSide(was.sketch, s0, 'L', 'K') !== sideOf(s0, 'L', 'K'))) { same++; assert.deepEqual(r, was, `${what}: no side changes, so exactly as before`); continue; }
        if (kept.ok) {
          keptSide++;
          assert.deepEqual(r, kept, `${what}: the side-keeping solve`);
          assert.equal(geometricSide(r.sketch, s0, 'L', 'K'), sideOf(s0, 'L', 'K'), `${what}: the side is kept`);
          touches(r.sketch, 'L', 'K', what);
        } else {
          crossedAsBefore++;
          assert.deepEqual(r, was, `${what}: as before`);
        }
      }
    }
  }
  assert.equal(count, 234);
  // Every kind occurs.
  assert.ok(keptSide > 40 && crossedAsBefore > 5 && same > 40, `${keptSide} kept, ${crossedAsBefore} as before, ${same} changing no side`);
  assert.ok(allowedBefore > 80);
});

// The sketch UI's drag: every pointer move starts again from the sketch where the drag began (`initial`), and a refused move
// leaves what the last accepted one showed. (`steps` above chains each step from the last result instead.)
const fromStart = (initial, id, targets) => {
  let shown = initial;
  return targets.map((target) => { const r = pointer(initial, id, target); if (r.ok) shown = r.sketch; return { target, ok: r.ok, sketch: shown }; });
};
const pointerPath = (from, to, n, grid) => Array.from({ length: n }, (_, k) => [from[0] + (to[0] - from[0]) * (k + 1) / n, from[1] + (to[1] - from[1]) * (k + 1) / n].map((v) => Math.round(v / grid) * grid + 0));

test('pointer drags as the sketch UI makes them, each move from where the drag began, keep the side all the way', () => {
  // A free line: the centre dragged down through it and back up, on a 0.5 grid. The line is pushed ahead of the circle.
  const free = lineAndCircle();
  for (const { target, ok: accepted, sketch: s } of fromStart(free, 'c', [...pointerPath([0, 5], [3, -12], 17, 0.5), ...pointerPath([3, -12], [-4, 6], 18, 0.5)])) {
    assert.equal(accepted, true, `(${target})`);
    assert.deepEqual(P(s, 'c'), target, `(${target}): the centre is at the pointer`);
    assert.equal(sideOf(s, 'L', 'K'), 1, `(${target}): above the line`);
    touches(s, 'L', 'K', `(${target})`);
  }
  // A fixed line, the circle's radius set: pressed against the line, never across it.
  for (const { target, sketch: s } of fromStart(lineAndCircle({ fixLine: true, radius: true }), 'c', [...pointerPath([0, 5], [4, -10], 15, 1), [4, -5], [-3, -5]])) {
    assert.equal(sideOf(s, 'L', 'K'), 1, `(${target}): above the line`);
    close(P(s, 'c')[1], 5, STORED, `(${target}): one radius above the line`);
  }
  // The Horizontal line under a fixed circle, its end dragged up past the circle and back, between snapped rows and off them.
  for (const { target, sketch: s } of fromStart(horizontalUnderFixedCircle(), 'b', [...pointerPath([20, 0], [15, 12], 24, 0.5), [15, 10], [15, 10.5], [15, 10], [15, 9.7]])) {
    close(P(s, 'a')[1], 0, STORED, `(${target}): the line stays on v = 0`);
    close(P(s, 'b')[1], 0, STORED, `(${target}): the line stays on v = 0`);
    assert.equal(sideOf(s, 'L', 'K'), 1, `(${target}): below the circle`);
  }
});

test('a drag that cannot change which side of a line a Tangent circle is read on solves no more often than before', () => {
  // A rectangle (its corner p1 fixed, its bottom edge 20 long), a line N held Tangent to an arc A at their shared end n2, and
  // apart from them a line L with a circle K Tangent to it. Nothing dragged below is an end of L or the centre of K, and the
  // Tangent of N and A is held at n2 (it never reads a side), so keeping the side cannot change any of these drags.
  const parts = rectParts(20, 10, 40, 0);
  let s0 = sketchOf({
    points: { ...parts.points, a: [-20, 0], b: [20, 0], c: [0, 5], n1: [30, -20], n2: [40, -20], ac: [40, -15], ae: [45, -15] },
    lines: { ...parts.lines, L: ['a', 'b'], N: ['n1', 'n2'] }, circles: { K: ['c', 5] }, arcs: { A: ['ac', 'n2', 'ae', true] },
    constraints: [{ type: 'horizontal', line: 'e1' }, { type: 'horizontal', line: 'e3' }, { type: 'vertical', line: 'e2' }, { type: 'vertical', line: 'e4' }],
  });
  for (const spec of [{ type: 'fix', points: ['p1'] }, { type: 'length', line: 'e1', value: 20 }, { type: 'tangent', entities: ['L', 'K'] }, { type: 'tangent', entities: ['N', 'A'] }]) s0 = ok(addConstraint(s0, spec));
  const counted = (run) => { const start = solveCount(); const result = run(); return { result, solves: solveCount() - start }; };
  // The hard path (a corner moved freely), the fallback (a corner the bottom edge's length will not let go there), a free
  // point of the held pair, its shared end, and the arc's centre.
  const drags = [['p3', [66, 18]], ['p2', [75, 4]], ['p4', [38, 14]], ['n1', [28, -26]], ['n2', [41, -22]], ['ac', [43, -12]]];
  let fallbacks = 0;
  for (const [id, target] of drags) {
    const now = counted(() => pointer(s0, id, target)), was = counted(() => asBefore(s0, id, target));
    assert.equal(now.result.ok, true, `${id}: ${now.result.error}`);
    assert.deepEqual(now.result, was.result, `${id}: the same drag as before`);
    assert.ok(now.solves <= was.solves, `${id}: ${now.solves} solves now, ${was.solves} before`);
    if (was.solves > 1) fallbacks++;
  }
  assert.ok(fallbacks >= 1, 'a fallback drag is among them');
  // A pointer drag of the arc's radius handle (which moves its ends, n2 among them), as the sketch UI makes it, solves as
  // often as without `drag`.
  const handle = (options) => counted(() => createSketchDraft(s0).handle('A', 'radius', 6, options));
  const withDrag = handle({ drag: true }), without = handle({});
  assert.equal(withDrag.result.ok, true);
  assert.deepEqual(withDrag.result, without.result);
  assert.ok(withDrag.solves <= without.solves, `${withDrag.solves} solves with drag, ${without.solves} without`);
  // The counter counts: a drag that can change the side read (K's centre across a fixed line) tries keeping it first.
  const fixedLine = lineAndCircle({ fixLine: true });
  const crossing = counted(() => pointer(fixedLine, 'c', [0, -8])), before = counted(() => asBefore(fixedLine, 'c', [0, -8]));
  assert.deepEqual(crossing.result, before.result);
  assert.ok(crossing.solves > before.solves, `${crossing.solves} solves keeping the side first, ${before.solves} before`);
});

// A line Tangent to a circle of radius 5 about (0, 5), from (-20, 0) to (20, 0) below it: Horizontal or not, the circle free or
// fixed.
const lineUnderCircle = ({ horizontal = false, fixCircle = false } = {}) => {
  let s = sketchOf({ points: { a: [-20, 0], b: [20, 0], c: [0, 5] }, lines: { L: ['a', 'b'] }, circles: { K: ['c', 5] } });
  const specs = [...(fixCircle ? [{ type: 'fix', entity: 'K' }] : []), ...(horizontal ? [{ type: 'horizontal', line: 'L' }] : []), { type: 'tangent', entities: ['L', 'K'] }];
  for (const spec of specs) s = ok(addConstraint(s, spec));
  return s;
};

test('an end of a Tangent line dragged past its other end, along the line, leaves the circle on the same side of the line in space', () => {
  // The line's ends change order, the line does not move: the circle is above it before and after. On main such a drag held
  // the end at the target and moved nothing else (or, off the line, let the line give way along it).
  const above = (s, what) => assert.equal(geometricSide(s, lineUnderCircle(), 'L', 'K'), 1, `${what}: the circle is above the line`);
  // A free circle, a Horizontal line: nothing else moves.
  const free = lineUnderCircle({ horizontal: true });
  const slid = pointer(free, 'b', [-30, 0]);
  assert.deepEqual(slid, asBefore(free, 'b', [-30, 0]), 'free circle: as on main');
  assert.deepEqual([P(slid.sketch, 'a'), P(slid.sketch, 'b'), P(slid.sketch, 'c'), radiusOf(slid.sketch, 'K')], [[-20, 0], [-30, 0], [0, 5], 5], 'free circle: only b moves');
  above(slid.sketch, 'free circle');
  // A fixed circle: the line stays along v = 0, under it.
  for (const horizontal of [true, false]) {
    const s0 = lineUnderCircle({ horizontal, fixCircle: true });
    for (const target of [[-30, 0], [-30, 0.3], [-30, -0.3], [-60, 0.2]]) {
      const what = `${horizontal ? 'Horizontal' : 'free'} line, fixed circle, b to (${target})`;
      const r = ok(pointer(s0, 'b', target));
      assert.deepEqual(P(r, 'b'), horizontal ? [P(r, 'b')[0], 0] : target, `${what}: b at the pointer, or on v = 0 nearest it`);
      if (horizontal) for (const id of ['a', 'b']) close(P(r, id)[1], 0, STORED, `${what}: ${id} on v = 0`);
      assert.ok(Math.abs(P(r, 'a')[1]) < 0.5, `${what}: a stays near v = 0, not on the upper tangent`);
      above(r, what);
      touches(r, 'L', 'K', what);
    }
  }
  // A free line: from (-30, -3) the line, held through b, could only be the circle's lower or upper tangent from there; the
  // circle was above it, so it is the lower one.
  const s0 = lineUnderCircle({ fixCircle: true });
  const r = ok(pointer(s0, 'b', [-30, -3]));
  assert.deepEqual(P(r, 'b'), [-30, -3]);
  above(r, 'free line, fixed circle, b to (-30, -3)');
  touches(r, 'L', 'K', 'free line, fixed circle, b to (-30, -3)');
});

test('a Tangent line turned round its end in one step, by any angle, keeps the circle on its side in space', () => {
  // The line is named the way it points nearer to how it pointed before (an unoriented line turned by more than a right angle
  // is the same line turned the other way by less), and the circle is kept on the side it was on, named that way.
  for (const [name, s0] of [['free circle', lineUnderCircle()], ['fixed circle', lineUnderCircle({ fixCircle: true })]]) {
    let accepted = 0;
    for (let deg = 0; deg < 360; deg += 10) {
      if (deg % 90 === 0 && deg % 180 !== 0) continue;
      const t = deg * Math.PI / 180, target = [-20 + 40 * Math.cos(t), 40 * Math.sin(t)], what = `${name}: b turned ${deg} degrees`;
      const r = pointer(s0, 'b', target);
      if (!r.ok) { assert.equal(asBefore(s0, 'b', target).ok, false, `${what}: refused, as on main`); continue; }
      accepted++;
      const e = sub(P(r.sketch, 'b'), P(r.sketch, 'a')), w = sub(target, [-20, 0]);
      // Checked against how the line was before only where the line ended up pointing within a right angle of the target.
      if (e[0] * w[0] + e[1] * w[1] <= 0) continue;
      const named = (w[0] * 40 < 0 ? -1 : 1) * (e[0] * w[0] + e[1] * w[1] < 0 ? -1 : 1);
      assert.equal(sideOf(r.sketch, 'L', 'K') * named, 1, `${what}: the circle on its side`);
      touches(r.sketch, 'L', 'K', what);
    }
    assert.ok(accepted > 20, `${name}: ${accepted} accepted`);
  }
});

test('a Tangent line of no length where the drag begins, or made of no length by it, has no side to keep', () => {
  // No length at the target: b dragged onto a. The side is named against how the line pointed before.
  const s0 = lineUnderCircle();
  const r = pointer(s0, 'b', [-20, 0]);
  if (r.ok) { assert.equal(geometricSide(r.sketch, s0, 'L', 'K'), 1, 'onto the other end: the circle on its side'); touches(r.sketch, 'L', 'K', 'onto the other end'); }
  // No length where the drag begins (a sketch that was never solved): nothing to keep, the side is read at the target, as on
  // main.
  const flat = sketchOf({ points: { a: [0, 0], b: [0, 0], c: [0, 5] }, lines: { L: ['a', 'b'] }, circles: { K: ['c', 5] }, constraints: [{ type: 'tangent', entities: ['L', 'K'] }] });
  for (const target of [[10, 0], [10, 8], [-10, 3]]) assert.deepEqual(pointer(flat, 'b', target), asBefore(flat, 'b', target), `from no length, b to (${target})`);
});

test('a drag whose target changes no side is exactly what it was: free sizes do not absorb it', () => {
  // b dragged far beyond the 40 it may be from the fixed a, to (60, 10): the line through a and (60, 10) still has the circle
  // above it, so nothing is kept and the drag is as before: the hard solve conflicts and the fallback moves the circle up
  // with its radius near 5, rather than the circle held and shrunk to let b come nearer.
  const s0 = fixedEndWithLength();
  assert.equal(sideChanges(s0, 'b', [60, 10]), false);
  const r = pointer(s0, 'b', [60, 10]);
  assert.deepEqual(r, asBefore(s0, 'b', [60, 10]), 'as before');
  const s = ok(r);
  assert.ok(P(s, 'c')[1] > 7, `the circle moved up: ${P(s, 'c')}`);
  assert.ok(radiusOf(s, 'K') > 4.5, `its radius stays near 5: ${radiusOf(s, 'K')}`);
  // Taken where it would change the side, (60, 25), the point moved alone holds the circle's size too, so it cannot bring b
  // nearer by shrinking the circle; the fallback keeps the circle above the line.
  assert.equal(sideChanges(s0, 'b', [60, 25]), true);
  const crossing = ok(pointer(s0, 'b', [60, 25]));
  assert.deepEqual(crossing, ok(keepingSide(s0, 'b', [60, 25])), 'the side-keeping solve');
  assert.equal(geometricSide(crossing, s0, 'L', 'K'), 1, 'the circle above the line');
  touches(crossing, 'L', 'K', '(60, 25)');
});

test('an end of a Horizontal line under a fixed circle, dragged where the line cannot follow, comes to the point of the line nearest the pointer', () => {
  // The line can only stay along v = 0 (the circle above it): b goes to the point of v = 0 under the pointer, so it does not
  // slide sideways as the pointer moves up and down.
  const s0 = horizontalUnderFixedCircle();
  for (const u of [-10, 0, 5, 15, 25]) {
    for (const v of [7, 9.7, 10, 10.5, 12]) {
      const what = `(${u}, ${v})`, r = pointer(s0, 'b', [u, v]);
      if (!sideChanges(s0, 'b', [u, v])) continue;
      const s = ok(r);
      close(P(s, 'b')[0], u, STORED, `${what}: b under the pointer`);
      close(P(s, 'b')[1], 0, STORED, `${what}: on v = 0`);
      assert.deepEqual(P(s, 'a'), [-20, 0], `${what}: a held`);
      assert.equal(geometricSide(s, s0, 'L', 'K'), 1, `${what}: below the circle`);
      touches(s, 'L', 'K', what);
    }
  }
});

test('solves per pointer move: as many as before where no side changes, at most 5 (a point) or 4 (the move handle) where one does', () => {
  const counted = (run) => { const start = solveCount(); const result = run(); return { result, solves: solveCount() - start }; };
  // Before drags kept the side, a point dragged solved at most twice (the hard path, the fallback) and the move handle once.
  const sketches = [lineAndCircle(), lineAndCircle({ fixLine: true }), lineAndCircle({ fixLine: true, radius: true }), lineAndArc(), horizontalUnderFixedCircle(), lineUnderCircle({ horizontal: true }), lineUnderCircle({ fixCircle: true }), fixedEndWithLength()];
  const targets = [[0, -8], [3, -12], [2, 3], [6, 9], [15, 10], [25, -4], [-30, 0], [-30, 0.3], [-30, -3], [-35, 10], [60, 10]];
  let most = 0, changing = 0, plain = 0;
  for (const s0 of sketches) {
    for (const id of ['c', 'b', 'a']) {
      if (fixedPoints(s0).has(id)) continue;
      for (const target of targets) {
        const now = counted(() => pointer(s0, id, target)), was = counted(() => asBefore(s0, id, target));
        const crossedBefore = was.result.ok && geometricSide(was.result.sketch, s0, 'L', 'K') !== sideOf(s0, 'L', 'K');
        if (!sideChanges(s0, id, target) && !crossedBefore) { plain++; assert.equal(now.solves, was.solves, `(${target}): as many solves as before`); continue; }
        changing++;
        most = Math.max(most, now.solves);
        assert.ok(now.solves <= 5, `${id} to (${target}): ${now.solves} solves`);
      }
    }
  }
  assert.ok(plain > 50 && changing > 50, `${plain} plain, ${changing} changing a side`);
  // The worst case for a point: the hard path, the point moved alone (not nearer), the fallback all fail keeping the side,
  // and the drag as before takes the hard path and the fallback. A circle with its centre On a fixed vertical line u = 5,
  // Tangent to a Horizontal line with a fixed end (its other end free), dragged by its centre across the line and off u = 5.
  let s0 = sketchOf({ points: { a: [-20, 0], b: [20, 0], c: [5, 5], m1: [5, -20], m2: [5, 20] }, lines: { L: ['a', 'b'], M: ['m1', 'm2'] }, circles: { K: ['c', 5] } });
  for (const spec of [{ type: 'fix', points: ['a'] }, { type: 'horizontal', line: 'L' }, { type: 'fix', entity: 'M' }, { type: 'tangent', entities: ['L', 'K'] }, { type: 'coincident', points: ['c'], entity: 'M' }]) s0 = ok(addConstraint(s0, spec));
  const worst = counted(() => pointer(s0, 'c', [0, -8]));
  assert.deepEqual(worst.result, asBefore(s0, 'c', [0, -8]), 'the side cannot be kept: as before');
  assert.equal(worst.solves, 5);
  assert.ok(most <= 5);
  // The move handle: keeping the side, the handle's geometry (1), the shape slid (2) and moved there (3), then, that failing,
  // the edit as it is without `drag` (4); before drags kept the side, at most 1. A move that crosses nothing (the centre
  // put above the line, v >= 0) and is accepted without `drag` solves as often as without `drag`; one refused without it is
  // tried keeping the side after that (at most 4).
  const handle = (s, target, options) => counted(() => createSketchDraft(s).handle('K', 'move', target, options));
  let handleMost = 0;
  for (const s of [lineAndCircle(), lineAndCircle({ fixLine: true }), lineAndCircle({ fixLine: true, radius: true }), lineAndArc(), lineAndArc({ fixLine: true }), lineAndArc({ fixLine: true, radius: true })]) {
    for (const target of [[0, 4], [2, 9], [-3, 5], [0, -5], [3, -8], [-2, -1], [6, -12]]) {
      const now = handle(s, target, { drag: true }), was = handle(s, target, {});
      assert.ok(was.solves <= 1);
      if (target[1] >= 0 && was.result.ok) { assert.deepEqual(now.result, was.result); assert.equal(now.solves, was.solves, `move to (${target})`); continue; }
      handleMost = Math.max(handleMost, now.solves);
      assert.ok(now.solves <= 4, `move to (${target}): ${now.solves} solves`);
    }
  }
  assert.equal(handleMost, 4, "the worst case is reached");
});

test('only a pointer drag keeps the side: dragPoint without `drag` is what it always was, and the point handles pass it', () => {
  // The circle's centre taken across a free line, and a Tangent line's end turned past where the circle is.
  for (const [s0, id, target] of [[lineAndCircle(), 'c', [0, -8]], [lineUnderCircle({ fixCircle: true }), 'b', [-30, -3]], [horizontalUnderFixedCircle(), 'b', [15, 10]]]) {
    const what = `${id} to (${target})`;
    assert.equal(sideChanges(s0, id, target), true, what);
    assert.deepEqual(dragPoint(s0, id, target), asBefore(s0, id, target), `${what}: without drag, as before`);
    const kept = ok(pointer(s0, id, target));
    assert.equal(geometricSide(kept, s0, 'L', 'K'), 1, `${what}: a pointer drag keeps the side`);
    // The sketch UI's path: the point handle of the line or circle, through the draft, with `drag`.
    const owner = id === 'c' ? 'K' : 'L';
    assert.deepEqual(ok(createSketchDraft(s0).handle(owner, `point:${id}`, target, { drag: true })), kept, `${what}: the point handle with drag`);
    assert.deepEqual(ok(createSketchDraft(s0).handle(owner, `point:${id}`, target)), ok(asBefore(s0, id, target)), `${what}: the point handle without drag`);
    const draft = createSketchDraft(s0);
    assert.equal(draft.drag(id, target, { drag: true }).ok, true);
    assert.deepEqual(draft.sketch, kept, `${what}: the draft's drag with drag`);
  }
});

test('a circle dragged by its centre point across a fixed line does the same from every column, whatever else the sketch holds', () => {
  // The point moved alone (tried before the fallback where the sketch has other points to hold) leaves the size of the circle
  // centred on the dragged point free, as the fallback does. Held, a circle of free size slid along the line from some
  // targets (where sliding brought its centre nearer the pointer) and crossed it from others (straight below where it was).
  // With another free point, a free line apart from it, or a line drawn from the centre (whose end handle drags the centre
  // through dragPoint, as the sketch UI does where the line was drawn before the circle):
  const extras = {
    'nothing else': {},
    'a free point': { points: { q: [30, 30] }, entities: [{ id: 'Q', kind: 'point', p: 'q', construction: false }] },
    'a free line apart': { points: { m1: [30, 30], m2: [40, 35] }, lines: { M: ['m1', 'm2'] } },
    'a line from the centre': { points: { m: [10, 15] }, lines: { M: ['c', 'm'] } },
  };
  const make = (extra, radius) => {
    let s = sketchOf({ points: { a: [-20, 0], b: [20, 0], c: [0, 5], ...(extra.points ?? {}) }, lines: { L: ['a', 'b'], ...(extra.lines ?? {}) }, circles: { K: ['c', 5] } });
    s.entities.push(...structuredClone(extra.entities ?? []));
    for (const spec of [{ type: 'fix', entity: 'L' }, ...(radius ? [{ type: 'radius', entity: 'K', value: 5 }] : []), { type: 'tangent', entities: ['L', 'K'] }]) s = ok(addConstraint(s, spec));
    return s;
  };
  const targets = [[0, -8], [3, -8], [-6, -2], [3, -12], [-4, -8], [0, -0.5]];
  for (const [name, extra] of Object.entries(extras)) {
    // Of free size: it cannot keep its side, so it crosses, its centre at the pointer, its radius the centre's distance from
    // the line (as before drags kept the side).
    const free = make(extra, false);
    for (const target of targets) {
      const what = `${name}, free size, to (${target})`, s = ok(pointer(free, 'c', target));
      assert.deepEqual(P(s, 'c'), target, `${what}: the centre at the pointer`);
      close(radiusOf(s, 'K'), -target[1], 1e-9, `${what}: radius`);
      assert.equal(sideOf(s, 'L', 'K'), -1, `${what}: across the line`);
      assert.deepEqual([P(s, 'a'), P(s, 'b')], [[-20, 0], [20, 0]], `${what}: the fixed line has not moved`);
      touches(s, 'L', 'K', what);
    }
    // Of set size: it keeps its side and slides along the line under the pointer.
    const set = make(extra, true);
    for (const target of targets) {
      const what = `${name}, set size, to (${target})`, s = ok(pointer(set, 'c', target));
      close(P(s, 'c')[0], target[0], 1e-7, `${what}: the centre follows the pointer along the line`);
      close(P(s, 'c')[1], 5, 1e-7, `${what}: one radius above it`);
      assert.equal(sideOf(s, 'L', 'K'), 1, `${what}: above the line`);
    }
  }
  // Frame by frame through the line's end handle, as the sketch UI drags it (each move from where the drag began, the side read
  // from the move shown before): once across, the circle stays across and never flickers back while the pointer is across.
  // Dragged back over the line, it cannot keep that side either (its size is free, the line fixed): it crosses back, its
  // centre at the pointer, and again on the next crossing.
  const s0 = make(extras['a line from the centre'], false);
  let shown = s0;
  for (const target of [[0, 3], [0, 1], [1, -1], [2, -4], [3, -8], [0, -8], [-2, -6], [3, -12], [0, -8], [0, -3], [0, -1], [0, 0.5], [1, 2], [0, 6], [-1, 4], [0, -0.5], [0, -6]]) {
    const draft = createSketchDraft(s0), r = draft.handle('M', 'point:c', target, { drag: true, previous: shown });
    assert.equal(r.ok, true, `(${target}): ${r.error}`);
    shown = draft.sketch;
    assert.deepEqual(P(shown, 'c'), target, `(${target}): the centre at the pointer`);
    close(radiusOf(shown, 'K'), Math.abs(target[1]), 1e-9, `(${target}): radius`);
    const across = target[1] < 0;
    assert.equal(sideOf(shown, 'L', 'K'), across ? -1 : 1, `(${target}): ${across ? 'across' : 'above'} the line`);
  }
});
