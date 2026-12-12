// A circle or arc Tangent to a line, dragged by its centre handle (the `move` handle: sketch-handles.js editHandle with
// `drag`) keeps the side of the line it was on where the drag began, as a point dragged through dragPoint does: a free line is
// pushed ahead of it, a circle or arc of set size slides along a fixed line and never jumps across it, and one whose size is
// free crosses a fixed line as it did before (the move holds its size, so only where the pointer puts it one radius beyond).
// The side is kept where the pointer would put the centre on the other side of the line, and where the move without `drag`
// is refused (a circle moved towards or away from its line, not across it): the circle then slides along a line it cannot
// leave, or pushes a free line, from the start of the drag, not only once the pointer is across. A move that crosses nothing
// and is accepted without `drag` is exactly what it is without `drag`.
// The sketch UI starts every pointer move of a drag again from the sketch where the drag began (`drag.initial`), reads the
// side from the last move that was accepted (`previous`) and shows that move; `drag` below does the same.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { addConstraint, constraintResidual } from '../src/sketch-solver.js';
import { createSketchDraft } from '../src/sketch-draft.js';
import { editHandle } from '../src/sketch-handles.js';
import { coordinates, entityOf } from '../src/sketch-model.js';
import { rectParts, sketchOf } from './sketch-fixtures.js';

const ok = (r) => { assert.equal(r.ok, true, r.error); return r.sketch; };
const P = (s, id) => coordinates(s, id);
const sub = (u, v) => [u[0] - v[0], u[1] - v[1]];
const cross = (u, v) => u[0] * v[1] - u[1] * v[0];
const len = (v) => Math.hypot(...v);
const STORED = 5e-9;
const close = (a, b, t, what) => assert.ok(Math.abs(a - b) <= t, `${what}: ${a} vs ${b}`);
const radiusOf = (s, id) => { const e = entityOf(s, id); return e.kind === 'circle' ? e.r : len(sub(P(s, e.s), P(s, e.c))); };
const sideOf = (s, L, round) => { const e = entityOf(s, L); return Math.sign(cross(sub(P(s, e.b), P(s, e.a)), sub(P(s, entityOf(s, round).c), P(s, e.a)))); };
const touches = (s, L, round, what) => {
  const e = entityOf(s, L), a = P(s, e.a), d = sub(P(s, e.b), a);
  close(Math.abs(cross(d, sub(P(s, entityOf(s, round).c), a))) / len(d), radiusOf(s, round), STORED, `${what}: ${round} touches ${L}`);
};

// The sketch UI's pointer drag of a handle: every pointer move starts again from `initial` (the sketch where the drag began),
// through the draft as the UI calls it; a refused move leaves what the last accepted one showed. Returns what each move
// showed and whether it was accepted.
const drag = (initial, id, action, targets, options = { drag: true }) => {
  let shown = initial;
  return targets.map((target) => {
    const draft = createSketchDraft(initial), r = draft.handle(id, action, target, options.drag ? { ...options, previous: shown } : options);
    if (r.ok) shown = draft.sketch;
    return { target, ok: r.ok, sketch: shown };
  });
};
// One pointer move of a handle from `initial`, through the draft as the UI calls it.
const handle = (initial, id, action, target, options = { drag: true }) => createSketchDraft(initial).handle(id, action, target, options);
// The move handle keeps the side where the pointer would put the centre on the other side of the line in space (below v = 0
// here, where the line is), and where the move without `drag` is refused: elsewhere the move is exactly what it is without
// `drag`.
const crosses = (target) => target[1] < 0;
const asWithout = (s0, id, action, targets) => {
  for (const target of targets.filter((t) => !crosses(t))) {
    const was = handle(s0, id, action, target, {});
    if (was.ok) assert.deepEqual(handle(s0, id, action, target), was, `to (${target}): crosses nothing, as without drag`);
  }
};
// A pointer path from `from` to `to` in `n` moves, each on the grid (`grid`) or not.
const path = (from, to, n, grid = 0) => Array.from({ length: n }, (_, k) => {
  const p = [from[0] + (to[0] - from[0]) * (k + 1) / n, from[1] + (to[1] - from[1]) * (k + 1) / n];
  return grid ? p.map((v) => Math.round(v / grid) * grid + 0) : p;
});

// A line along v = 0 from (-20, 0) to (20, 0) and a circle of radius 5 above it about (0, 5), Tangent.
const lineAndCircle = ({ fixLine = false, radius = false } = {}) => {
  let s = sketchOf({ points: { a: [-20, 0], b: [20, 0], c: [0, 5] }, lines: { L: ['a', 'b'] }, circles: { K: ['c', 5] } });
  if (fixLine) s = ok(addConstraint(s, { type: 'fix', entity: 'L' }));
  if (radius) s = ok(addConstraint(s, { type: 'radius', entity: 'K', value: 5 }));
  return ok(addConstraint(s, { type: 'tangent', entities: ['L', 'K'] }));
};
// The same with an arc over the upper half of that circle.
const lineAndArc = ({ fixLine = false, radius = false } = {}) => {
  let s = sketchOf({ points: { a: [-20, 0], b: [20, 0], c: [0, 5], s: [5, 5], e: [-5, 5] }, lines: { L: ['a', 'b'] }, arcs: { K: ['c', 's', 'e', true] } });
  if (fixLine) s = ok(addConstraint(s, { type: 'fix', entity: 'L' }));
  if (radius) s = ok(addConstraint(s, { type: 'radius', entity: 'K', value: 5 }));
  return ok(addConstraint(s, { type: 'tangent', entities: ['L', 'K'] }));
};

test('the move handle without `drag` (as before, and as typed edits call it) reads the side where the pointer puts the circle', () => {
  // A circle of set radius against a fixed line: refused off the line, and exactly one radius below it, it jumps across.
  const s0 = lineAndCircle({ fixLine: true, radius: true });
  const [refused, jumped] = drag(s0, 'K', 'move', [[3, -8], [3, -5]], {});
  assert.equal(refused.ok, false);
  assert.equal(jumped.ok, true);
  assert.deepEqual(P(jumped.sketch, 'c'), [3, -5]);
  assert.equal(sideOf(jumped.sketch, 'L', 'K'), -1, 'on the other side');
});

test('a circle of set radius moved by its centre against a fixed line slides along the line and never jumps across it', () => {
  const s0 = lineAndCircle({ fixLine: true, radius: true });
  // Down through the line and on below it, back and forth across the snapped row one radius below the line (v = -5), on
  // and off the grid.
  const targets = [...path([0, 5], [4, -12], 20, 1), ...path([4, -12], [-6, -5], 10, 0.5), [-6, -5], [-6, -5.3], [-2, -5], [-2, -4.7], [3, -5], ...path([3, -5], [7, 9], 9)];
  asWithout(s0, 'K', 'move', targets);
  // Where the pointer crosses nothing, the move without `drag` is refused unless the circle is exactly one radius above the
  // line; with `drag` it slides along the line there too.
  for (const { target, ok: accepted, sketch: s } of drag(s0, 'K', 'move', targets)) {
    const what = `to (${target})`;
    assert.equal(accepted, true, `${what}: accepted`);
    assert.deepEqual([P(s, 'a'), P(s, 'b')], [[-20, 0], [20, 0]], `${what}: the fixed line has not moved`);
    if (accepted) close(P(s, 'c')[0], target[0], STORED, `${what}: the centre follows the pointer along the line`);
    close(P(s, 'c')[1], 5, STORED, `${what}: and stays one radius above it`);
    assert.equal(entityOf(s, 'K').r, 5);
    assert.equal(sideOf(s, 'L', 'K'), 1, `${what}: above the line`);
    touches(s, 'L', 'K', what);
  }
});

test('a circle moved by its centre across a free line pushes the line ahead of it', () => {
  const s0 = lineAndCircle();
  const targets = [...path([0, 5], [0, -8], 13, 1), [3, -5], [0, -5], [2, 3]];
  asWithout(s0, 'K', 'move', targets);
  // Moved towards the line without crossing it, the circle (of free size) would be shrunk without `drag`, which a move
  // refuses; with `drag` the move holds its size and the line is pushed ahead, before the pointer is across as after.
  const moves = drag(s0, 'K', 'move', targets);
  for (const { target, ok: accepted, sketch: s } of moves) {
    const what = `to (${target})`;
    if (!crosses(target)) assert.equal(handle(s0, 'K', 'move', target, {}).ok, target[1] === 5, `${what}: without drag, refused unless the circle is where it was`);
    assert.equal(accepted, true, `${what}: accepted`);
    assert.deepEqual(P(s, 'c'), target, `${what}: the centre is at the pointer`);
    assert.equal(entityOf(s, 'K').r, 5, `${what}: the move keeps the size`);
    assert.equal(sideOf(s, 'L', 'K'), 1, `${what}: above the line`);
    touches(s, 'L', 'K', what);
    assert.ok(constraintResidual(s) <= STORED);
  }
  const last = moves.find((m) => m.target[0] === 0 && m.target[1] === -5).sketch;
  assert.deepEqual([P(last, 'a'), P(last, 'b')], [[-20, -10], [20, -10]], 'pushed straight down, one radius below the centre');
  // Without `drag`, the same move puts the circle on the other side of the line, which stays where it is.
  const before = drag(s0, 'K', 'move', [[0, -5]], {})[0];
  assert.equal(sideOf(before.sketch, 'L', 'K'), -1);
});

test('a circle of free size moved by its centre across a fixed line crosses it as before', () => {
  // A move keeps the size, and the circle cannot keep its side of the fixed line at its size with its centre beyond it: the
  // move is what it is without `drag`, refused except exactly one radius beyond the line, where the circle is on the far side.
  const s0 = lineAndCircle({ fixLine: true });
  const targets = [[0, 3], [0, -5], [3, -5], [0, -8], [2, -2], [4, 5], [4, 7]];
  const now = drag(s0, 'K', 'move', targets), was = drag(s0, 'K', 'move', targets, {});
  now.forEach((m, i) => assert.deepEqual(m, was[i], `to (${m.target}): as before`));
  assert.deepEqual(now.map((m) => m.ok), [false, true, true, false, false, true, false]);
  assert.equal(sideOf(now[2].sketch, 'L', 'K'), -1, 'one radius below the line: on the far side');
});

test('an arc moved by its centre keeps its side: a free line is pushed, a fixed line slides it along when its size is set', () => {
  // A free line.
  for (const { target, ok: accepted, sketch: s } of drag(lineAndArc(), 'K', 'move', [[1, -8], [3, -5], [0, -5]])) {
    const what = `free line, to (${target})`;
    assert.equal(accepted, true, what);
    assert.deepEqual([P(s, 'c'), P(s, 's'), P(s, 'e')], [target, [target[0] + 5, target[1]], [target[0] - 5, target[1]]], `${what}: moved whole to the pointer`);
    assert.equal(sideOf(s, 'L', 'K'), 1, `${what}: above the line`);
    touches(s, 'L', 'K', what);
  }
  // A fixed line, the arc's radius set: it slides along the line, moved whole (to where the solve brought its centre, within
  // the solver's tolerance).
  const SOLVED = 1e-7, fixedArc = lineAndArc({ fixLine: true, radius: true }), arcTargets = [[1, -8], [3, -5], [0, -5], [-2, 7], [2, 3]];
  asWithout(fixedArc, 'K', 'move', arcTargets);
  for (const { target, ok: accepted, sketch: s } of drag(fixedArc, 'K', 'move', arcTargets)) {
    const what = `fixed line, to (${target})`;
    assert.equal(accepted, true, what);
    const c = P(s, 'c');
    if (accepted) close(c[0], target[0], SOLVED, `${what}: the centre follows the pointer along the line`);
    close(c[1], 5, SOLVED, `${what}: one radius above it`);
    close(P(s, 's')[0], c[0] + 5, STORED, `${what}: start moved with it`); close(P(s, 's')[1], c[1], STORED, what);
    close(P(s, 'e')[0], c[0] - 5, STORED, `${what}: end moved with it`); close(P(s, 'e')[1], c[1], STORED, what);
    assert.equal(sideOf(s, 'L', 'K'), 1, `${what}: above the line`);
    touches(s, 'L', 'K', what);
  }
  // A fixed line, the arc's radius free: as before (like a circle of free size).
  const s0 = lineAndArc({ fixLine: true }), targets = [[1, -8], [3, -5], [2, 3]];
  assert.deepEqual(drag(s0, 'K', 'move', targets), drag(s0, 'K', 'move', targets, {}));
});

test('other handles dragged by the pointer keep the side too: a rectangle edge dragged across a circle Tangent to it pushes the circle', () => {
  // A 20 x 30 rectangle from (-10, 0), a free circle of radius 5 about (0, 5) inside it, Tangent to the bottom edge e1. The
  // bottom edge's handle (edge:0) is dragged up past the circle's centre.
  const parts = rectParts(20, 30, -10, 0);
  const s0 = ok(addConstraint(sketchOf({ points: { ...parts.points, c: [0, 5] }, lines: parts.lines, circles: { K: ['c', 5] },
    constraints: [{ type: 'horizontal', line: 'e1' }, { type: 'horizontal', line: 'e3' }, { type: 'vertical', line: 'e2' }, { type: 'vertical', line: 'e4' }] }), { type: 'tangent', entities: ['e1', 'K'] }));
  for (const { target, ok: accepted, sketch: s } of drag(s0, 'e1', 'edge:0', [[0, 3], [0, 8], [0, 12]])) {
    const what = `edge to v = ${target[1]}`;
    assert.equal(accepted, true, what);
    close(P(s, 'p1')[1], target[1], STORED, `${what}: the edge is at the pointer`);
    assert.ok(P(s, 'c')[1] > target[1], `${what}: the circle is above the edge`);
    touches(s, 'e1', 'K', what);
  }
  // Without `drag`, past the centre the circle comes out below the edge.
  const was = drag(s0, 'e1', 'edge:0', [[0, 12]], {})[0];
  assert.ok(P(was.sketch, 'c')[1] < 12);
});

test('typed edits through the handles do not read the side from before the edit', () => {
  // A typed diameter (editDimension) goes through editHandle without `drag`; so does a move without it.
  const s0 = lineAndCircle({ fixLine: true, radius: true });
  assert.deepEqual(editHandle(s0, 'K', 'move', [3, -5], { editDimension: true }), editHandle(s0, 'K', 'move', [3, -5]));
  assert.equal(sideOf(ok(editHandle(s0, 'K', 'move', [3, -5])), 'L', 'K'), -1);
});

test('a move by the centre handle refused without `drag` is tried keeping the side: the circle follows the pointer from the start', () => {
  // Towards the line, back away from it and along it, never across: without `drag` every move but those that leave the circle
  // touching is refused, so the circle stood still until the pointer was across the line and then started to move.
  const targets = [...path([0, 5], [3, 1], 8), ...path([3, 1], [-4, 9], 8), ...path([-4, 9], [6, 0.5], 10)];
  for (const [name, s0] of [['circle', lineAndCircle({ fixLine: true, radius: true })], ['arc', lineAndArc({ fixLine: true, radius: true })]]) {
    const refusedBefore = targets.filter((t) => !handle(s0, 'K', 'move', t, {}).ok).length;
    assert.ok(refusedBefore >= targets.length - 1, `${name}: ${refusedBefore} of ${targets.length} refused without drag`);
    for (const { target, ok: accepted, sketch: s } of drag(s0, 'K', 'move', targets)) {
      const what = `${name} of set size, fixed line, to (${target})`;
      assert.equal(accepted, true, what);
      close(P(s, 'c')[0], target[0], 1e-7, `${what}: under the pointer along the line`);
      close(P(s, 'c')[1], 5, 1e-7, `${what}: one radius above it`);
      assert.deepEqual([P(s, 'a'), P(s, 'b')], [[-20, 0], [20, 0]], `${what}: the fixed line has not moved`);
      close(radiusOf(s, 'K'), 5, 1e-7, `${what}: its size`);
      touches(s, 'L', 'K', what);
    }
  }
  // A free line, the circle's size free or set: the centre at the pointer, its size kept, the line moved to touch it.
  for (const radius of [false, true]) {
    const s0 = lineAndCircle({ radius });
    for (const { target, ok: accepted, sketch: s } of drag(s0, 'K', 'move', targets)) {
      const what = `circle of ${radius ? 'set' : 'free'} size, free line, to (${target})`;
      assert.equal(accepted, true, what);
      P(s, 'c').forEach((v, i) => close(v, target[i], STORED, `${what}: the centre at the pointer`));
      assert.equal(entityOf(s, 'K').r, 5, `${what}: its size`);
      assert.equal(sideOf(s, 'L', 'K'), 1, `${what}: above the line`);
      touches(s, 'L', 'K', what);
    }
  }
  // A circle of free size against a fixed line: the move holds its size, and the circle can only touch the line where it is
  // (one radius above it) or one radius below it, where it crosses as before drags kept the side. Everything else is refused,
  // with or without `drag`: it does not slide, since nothing but the move holds its size.
  const s0 = lineAndCircle({ fixLine: true }), free = [...targets, [3, -5], [3, -8], [3, 5]];
  assert.deepEqual(drag(s0, 'K', 'move', free).map((m) => m.ok), drag(s0, 'K', 'move', free, {}).map((m) => m.ok));
  free.forEach((t) => assert.equal(handle(s0, 'K', 'move', t).ok, Math.abs(t[1]) === 5, `free size, fixed line, to (${t})`));
});

test('the move handle compared with how it was before drags kept the side: identical wherever that was accepted and crossed nothing', () => {
  const sketches = {
    'free line, circle': lineAndCircle(),
    'free line, circle of set size': lineAndCircle({ radius: true }),
    'fixed line, circle': lineAndCircle({ fixLine: true }),
    'fixed line, circle of set size': lineAndCircle({ fixLine: true, radius: true }),
    'free line, arc': lineAndArc(),
    'fixed line, arc': lineAndArc({ fixLine: true }),
    'fixed line, arc of set size': lineAndArc({ fixLine: true, radius: true }),
  };
  let same = 0, kept = 0, refused = 0, acrossAsBefore = 0;
  for (const [name, s0] of Object.entries(sketches)) {
    for (let u = -6; u <= 6; u += 3) {
      for (const v of [9, 5, 3.5, 1, 0.2, -0.2, -3, -5, -9]) {
        const what = `${name}: to (${u}, ${v})`, now = handle(s0, 'K', 'move', [u, v]), was = handle(s0, 'K', 'move', [u, v], {});
        if (was.ok && !crosses([u, v])) { same++; assert.deepEqual(now, was, `${what}: as before`); continue; }
        if (!now.ok) { refused++; assert.equal(was.ok, false, `${what}: refused only where it was refused`); continue; }
        if (sideOf(ok(now), 'L', 'K') === 1) {
          kept++;
          touches(ok(now), 'L', 'K', what);
          close(radiusOf(ok(now), 'K'), radiusOf(s0, 'K'), 1e-7, `${what}: the move keeps the size`);
        } else { acrossAsBefore++; assert.deepEqual(now, was, `${what}: the side cannot be kept: as before`); }
      }
    }
  }
  assert.equal(same + kept + refused + acrossAsBefore, 315);
  assert.ok(same > 10 && kept > 100 && refused > 10 && acrossAsBefore > 0, `${same} as before, ${kept} kept, ${refused} refused, ${acrossAsBefore} across as before`);
});
