// A pointer drag that turns a line Tangent to a circle: the sketch UI solves every pointer move again from the sketch where the
// drag began, and reads which side of the line the circle keeps from the move it last accepted (the one shown: editHandle and
// dragPoint `previous`, sketch-solver.js dragReference). A line turned slowly round its end, past a right angle from where it
// began, carries the circle round with it: no move turns it by a right angle against the move before, so the circle never
// jumps to the line's other side. An end slid past the other end turns the line by more than a right angle against the move
// before, which counts as the same line (the same half-plane), as it does from where the drag began. One fast move (the first
// of a drag, or one more than a right angle) is what it was without `previous`.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { addConstraint, changesSide, dragPoint, dragReference, solveCount, solveSketch } from '../src/sketch-solver.js';
import { createSketchDraft } from '../src/sketch-draft.js';
import { coordinates, entityOf } from '../src/sketch-model.js';
import { sketchOf } from './sketch-fixtures.js';

const ok = (r) => { assert.equal(r.ok, true, r.error); return r.sketch; };
const P = (s, id) => coordinates(s, id);
const sub = (u, v) => [u[0] - v[0], u[1] - v[1]];
const cross = (u, v) => u[0] * v[1] - u[1] * v[0];
const len = (v) => Math.hypot(...v);
// Solved coordinates are stored to 1e-9; the solver holds a constraint to 1e-7.
const STORED = 5e-9, SOLVED = 1e-7;
const close = (a, b, t, what) => assert.ok(Math.abs(a - b) <= t, `${what}: ${a} vs ${b}`);
// Which side of line L, named against its direction from a to b, the centre of K is on.
const sideOf = (s) => { const e = entityOf(s, 'L'); return Math.sign(cross(sub(P(s, e.b), P(s, e.a)), sub(P(s, entityOf(s, 'K').c), P(s, e.a)))); };
const touches = (s, what) => {
  const e = entityOf(s, 'L'), a = P(s, e.a), d = sub(P(s, e.b), a);
  close(Math.abs(cross(d, sub(P(s, entityOf(s, 'K').c), a))) / len(d), entityOf(s, 'K').r, SOLVED, `${what}: K touches L`);
};
// dragPoint as it was before drags kept the side: the hard solve, then the fallback, the side read where the target puts it.
const asBefore = (s, id, target) => {
  const hard = solveSketch(s, { fixed: { [id]: target } });
  if (hard.ok || hard.code !== 'conflict') return hard;
  const moved = structuredClone(s);
  Object.assign(moved.points.find((p) => p.id === id), { u: target[0], v: target[1] });
  return solveSketch(moved, { mobility: { [id]: 1e-3 } });
};
const written = (s, id, target) => { const t = structuredClone(s); Object.assign(t.points.find((p) => p.id === id), { u: target[0], v: target[1] }); return t; };
// The sketch UI's pointer drag of a line end: every move from `initial`, through the draft and the line's end handle, with
// the move last accepted as `previous` (unless `previous` is false: the drag as it was before this). A refused move leaves
// what the last accepted one showed.
const frames = (initial, id, targets, { previous = true } = {}) => {
  let shown = initial;
  return targets.map((target) => {
    const draft = createSketchDraft(initial), r = draft.handle('L', `point:${id}`, target, previous ? { drag: true, previous: shown } : { drag: true });
    const before = shown;
    if (r.ok) shown = draft.sketch;
    return { target, ok: r.ok, sketch: shown, before };
  });
};
// b turned about a (-20, 0), 40 from it, counter-clockwise from 0 to `to` degrees in steps of `step` degrees.
const turn = (step, to = 360) => Array.from({ length: Math.round(to / step) }, (_, k) => { const t = (k + 1) * step * Math.PI / 180; return [-20 + 40 * Math.cos(t), 40 * Math.sin(t)]; });

// A free line from a (-20, 0) to b (20, 0) and a free circle of radius 5 Tangent to it: about (-15, -5), under the line near
// a, or about (0, 5), over the middle of it.
const lineAndCircle = (centre) => ok(addConstraint(sketchOf({ points: { a: [-20, 0], b: [20, 0], c: centre }, lines: { L: ['a', 'b'] }, circles: { K: ['c', 5] } }), { type: 'tangent', entities: ['L', 'K'] }));

test('a line turned slowly all the way round its end carries its Tangent circle round with it: the circle never jumps', () => {
  for (const centre of [[-15, -5], [0, 5]]) {
    const s0 = lineAndCircle(centre), start = sideOf(s0), what = `circle about (${centre})`;
    let last = P(s0, 'c'), most = 0;
    for (const { target, ok: accepted, sketch: s } of frames(s0, 'b', turn(5))) {
      const at = `${what}, b at ${(Math.atan2(target[1], target[0] + 20) * 180 / Math.PI).toFixed(0)} degrees`;
      assert.equal(accepted, true, at);
      assert.equal(sideOf(s), start, `${at}: on the same side of the line, named the way the line points`);
      touches(s, at);
      most = Math.max(most, len(sub(P(s, 'c'), last)));
      last = P(s, 'c');
    }
    // The radius is 5: a jump to the other side of the line is about two radii.
    assert.ok(most < 2, `${what}: the centre moves at most ${most} in one 5 degree step`);
    // A whole turn ends where it began, the circle on the side it began on.
    close(len(sub(last, centre)), 0, 1e-6, `${what}: back where it began`);
    // Read from where the drag began (as before `previous`), the same drag sends the circle across the line past a right angle.
    const was = frames(s0, 'b', turn(5), { previous: false });
    assert.notEqual(sideOf(was.find((f) => Math.abs(Math.atan2(f.target[1], f.target[0] + 20) * 180 / Math.PI - 95) < 1e-6).sketch), start, `${what}: from where the drag began, across at 95 degrees`);
  }
});

test('turned frame by frame, a move that changes no side against the move before is what it was before drags kept the side', () => {
  // The side-keeping solve is tried only where the move, against the move before, would put the circle on the other side; every
  // other move is solved exactly as before, solve for solve.
  let same = 0, changing = 0;
  for (const centre of [[-15, -5], [0, 5]]) {
    const s0 = lineAndCircle(centre);
    let shown = s0;
    for (const target of turn(5)) {
      // Read as dragPoint reads it: from the move before, b the point dragged; the result as before read as solved, and (where
      // that is refused) a target square to the line counted as a change.
      const ref = dragReference(s0, shown, ['b']), before = solveCount(), r = dragPoint(s0, 'b', target, { drag: true, previous: shown }), solves = solveCount() - before;
      const start = solveCount(), was = asBefore(s0, 'b', target), wasSolves = solveCount() - start;
      if (!changesSide(ref, written(s0, 'b', target)) && (was.ok ? !changesSide(ref, was.sketch, { solved: true }) : !changesSide(ref, written(s0, 'b', target), { square: true }))) {
        same++;
        assert.deepEqual(r, was, `(${target}): as before`);
        assert.equal(solves, wasSolves, `(${target}): as many solves`);
      } else changing++;
      if (r.ok) shown = r.sketch;
    }
  }
  assert.ok(same > 50 && changing > 50, `${same} moves change no side, ${changing} do`);
});

test('without `previous`, and with the drag\'s first move, a pointer move reads the side from where the drag began, as it did', () => {
  // One fast move of 120 degrees: the line counts as turned the other way by 60, so the circle keeps that half-plane.
  for (const centre of [[-15, -5], [0, 5]]) {
    const s0 = lineAndCircle(centre);
    for (const deg of [30, 91, 120, 200, 300]) {
      const t = deg * Math.PI / 180, target = [-20 + 40 * Math.cos(t), 40 * Math.sin(t)];
      assert.deepEqual(dragPoint(s0, 'b', target, { drag: true, previous: s0 }), dragPoint(s0, 'b', target, { drag: true }), `${deg} degrees from (${centre})`);
      assert.deepEqual(frames(s0, 'b', [target])[0].sketch, frames(s0, 'b', [target], { previous: false })[0].sketch, `${deg} degrees from (${centre}): the drag's first move`);
    }
    // After a first move of 5 degrees, one of 120 degrees more is still read as the line turned back by 60 from the move before.
    const [first, fast] = frames(s0, 'b', [turn(5)[0], turn(125, 125)[0]]);
    assert.equal(first.ok && fast.ok, true);
    assert.notEqual(sideOf(fast.sketch), sideOf(s0), `from (${centre}): named against the line turned back, the other way round`);
    assert.deepEqual(fast.sketch, ok(dragPoint(s0, 'b', fast.target, { drag: true, previous: first.sketch })));
  }
});

test('an end slid past the other end, frame by frame, still leaves the circle on the same side of the line in space', () => {
  // A line Tangent to a fixed circle of radius 5 about (0, 5) above it, Horizontal or not; b slid along v = 0 (or just off it)
  // past a in steps of 1. Against the move before, the line turns by more than a right angle where b passes a, which counts
  // as the same line: the circle stays above it, and the last move is what one move to the same place gives.
  for (const horizontal of [true, false]) {
    let s0 = sketchOf({ points: { a: [-20, 0], b: [20, 0], c: [0, 5] }, lines: { L: ['a', 'b'] }, circles: { K: ['c', 5] } });
    for (const spec of [{ type: 'fix', entity: 'K' }, ...(horizontal ? [{ type: 'horizontal', line: 'L' }] : []), { type: 'tangent', entities: ['L', 'K'] }]) s0 = ok(addConstraint(s0, spec));
    for (const v of [0, 0.3, -0.3]) {
      const what = `${horizontal ? 'Horizontal' : 'free'} line, b along v = ${v}`;
      const targets = Array.from({ length: 50 }, (_, k) => [19 - k, k < 5 ? 0 : v]);
      const moves = frames(s0, 'b', targets);
      for (const { target, ok: accepted, sketch: s } of moves) {
        // Above the line in space: named against the line turned, if need be, to point as it did where the drag began.
        const d = sub(P(s, 'b'), P(s, 'a'));
        assert.equal(sideOf(s) * (d[0] < 0 ? -1 : 1), 1, `${what}, (${target}): the circle above the line`);
        if (accepted) touches(s, `${what}, (${target})`);
        if (horizontal) for (const id of ['a', 'b']) close(P(s, id)[1], 0, STORED, `${what}, (${target}): ${id} on v = 0`);
      }
      const last = moves.at(-1);
      assert.equal(last.ok, true, what);
      assert.deepEqual(last.sketch, ok(dragPoint(s0, 'b', last.target, { drag: true })), `${what}: the last move as one move there`);
    }
  }
});

test('an end of a Horizontal line dragged straight above or below its other end does not turn the line over its circle', () => {
  // Square to how the line was, the target turns it neither by less than a right angle nor by more: the line stays under the
  // fixed circle, in one move and frame by frame. (Named against the target's direction, b at (-20, 0.3) put it on top.)
  let s0 = sketchOf({ points: { a: [-20, 0], b: [20, 0], c: [0, 5] }, lines: { L: ['a', 'b'] }, circles: { K: ['c', 5] } });
  for (const spec of [{ type: 'fix', entity: 'K' }, { type: 'horizontal', line: 'L' }, { type: 'tangent', entities: ['L', 'K'] }]) s0 = ok(addConstraint(s0, spec));
  for (const v of [0.3, -0.3, 3, -3]) {
    const one = ok(dragPoint(s0, 'b', [-20, v], { drag: true })), stepped = frames(s0, 'b', [[-18, v], [-19, v], [-20, v]]).at(-1);
    for (const [what, s] of [['one move', one], ['frame by frame', stepped.sketch]]) {
      for (const id of ['a', 'b']) close(P(s, id)[1], 0, STORED, `b to (-20, ${v}), ${what}: ${id} on v = 0`);
      touches(s, `b to (-20, ${v}), ${what}`);
    }
  }
});

test('a line end put square to the move before reads as square even where that move left the other end a hair off', () => {
  // Coordinates are stored to 1e-9: the move before may leave a at -19.999999999 for -20. b then put straight above or below
  // a, 0.3 off the line, turns it by a cosine of some 3e-9 against that move: still square, so the Horizontal line stays
  // under the fixed circle, exactly as where a was at -20.
  let s0 = sketchOf({ points: { a: [-20, 0], b: [20, 0], c: [0, 5] }, lines: { L: ['a', 'b'] }, circles: { K: ['c', 5] } });
  for (const spec of [{ type: 'fix', entity: 'K' }, { type: 'horizontal', line: 'L' }, { type: 'tangent', entities: ['L', 'K'] }]) s0 = ok(addConstraint(s0, spec));
  const [first] = frames(s0, 'b', [[-18, 0]]);
  assert.equal(first.ok, true);
  assert.deepEqual(P(first.sketch, 'a'), [-20, 0]);
  for (const v of [0.3, -0.3, 3]) {
    const exact = ok(dragPoint(s0, 'b', [-20, v], { drag: true, previous: first.sketch }));
    for (const off of [-19.999999999, -20.000000001]) {
      const hair = structuredClone(first.sketch);
      hair.points.find((p) => p.id === 'a').u = off;
      const s = ok(dragPoint(s0, 'b', [-20, v], { drag: true, previous: hair })), what = `b to (-20, ${v}), a left at ${off}`;
      assert.deepEqual(s, exact, `${what}: as with a at -20`);
      for (const id of ['a', 'b']) close(P(s, id)[1], 0, STORED, `${what}: ${id} on v = 0`);
      touches(s, what);
    }
  }
});

test('a fast move back to exactly where the dragged end began reads as the moves one grid step beside it do', () => {
  // The dragged end is told by its id, not by being elsewhere than where the drag began: after a slow turn of more than a
  // right angle, one move straight back to b's start (20, 0) turns the line back by more than a right angle against the move
  // before, as one to (20, 1) or (19, 0) does, and keeps the circle on the same side of the line in space as they do.
  // Which side of line L, in space, K's centre is on (the line named to point right, or up if it is upright).
  const inSpace = (s) => { const e = entityOf(s, 'L'); let d = sub(P(s, e.b), P(s, e.a)); if (d[0] < 0 || (d[0] === 0 && d[1] < 0)) d = [-d[0], -d[1]]; return Math.sign(cross(d, sub(P(s, 'c'), P(s, e.a)))); };
  for (const centre of [[-15, -5], [0, 5]]) {
    const s0 = lineAndCircle(centre);
    for (const deg of [100, 120, 150]) {
      const shown = frames(s0, 'b', turn(5, deg)).at(-1).sketch, what = `circle about (${centre}), turned ${deg} degrees`;
      const sides = [[20, 0], [20, 1], [20, -1], [21, 0], [19, 0]].map((target) => {
        const r = ok(dragPoint(s0, 'b', target, { drag: true, previous: shown })), draft = createSketchDraft(s0);
        assert.equal(draft.handle('L', 'point:b', target, { drag: true, previous: shown }).ok, true, `${what}, to (${target})`);
        assert.deepEqual(draft.sketch, r, `${what}, to (${target}): through the handle the same`);
        touches(r, `${what}, to (${target})`);
        return inSpace(r);
      });
      assert.deepEqual(sides, sides.map(() => inSpace(shown)), `${what}: every move on the side it was on`);
    }
  }
});

test('an end dragged past the other end off the line, slowly or in one move, leaves the line under the circle', () => {
  // A free line under a fixed circle of radius 5 about (0, 5); b dragged from (20, 0) in steps of 1 along v = -3 to (-30, -3),
  // past a, or there in one move. Each step turns the line by less than a right angle against the move before, but the line
  // is never carried round over the circle: it touches it from below at every step, and the last step is the one move.
  let s0 = sketchOf({ points: { a: [-20, 0], b: [20, 0], c: [0, 5] }, lines: { L: ['a', 'b'] }, circles: { K: ['c', 5] } });
  for (const spec of [{ type: 'fix', entity: 'K' }, { type: 'tangent', entities: ['L', 'K'] }]) s0 = ok(addConstraint(s0, spec));
  // Which side of line L, in space, K's centre is on (the line named to point right): 1, above it.
  const inSpace = (s) => { const e = entityOf(s, 'L'); let d = sub(P(s, e.b), P(s, e.a)); if (d[0] < 0) d = [-d[0], -d[1]]; return Math.sign(cross(d, sub(P(s, 'c'), P(s, e.a)))); };
  // Where L touches K: the foot of K's centre on it.
  const foot = (s) => { const e = entityOf(s, 'L'), a = P(s, e.a), d = sub(P(s, e.b), a), t = (sub(P(s, 'c'), a)[0] * d[0] + sub(P(s, 'c'), a)[1] * d[1]) / (d[0] * d[0] + d[1] * d[1]); return [a[0] + d[0] * t, a[1] + d[1] * t]; };
  const targets = Array.from({ length: 50 }, (_, k) => [19 - k, -3]), moves = frames(s0, 'b', targets);
  let last = s0;
  const jumps = [];
  for (const { target, ok: accepted, sketch: s } of moves) {
    const what = `b to (${target})`;
    assert.equal(accepted, true, what);
    assert.equal(inSpace(s), 1, `${what}: the line under the circle`);
    touches(s, what);
    // The line in space moves little from one step to the next, but for one step (below).
    if (len(sub(foot(s), foot(last))) > 1) jumps.push({ target, s });
    last = s;
  }
  // That step is where b passes under the circle: solved again from where the drag began, the line goes to the circle's other
  // tangent through b. It changes no side and is exactly what the move gave before drags kept the side (every step is solved
  // from where the drag began, not from the step before).
  assert.deepEqual(jumps.map((j) => j.target), [[-2, -3]]);
  assert.deepEqual(jumps[0].s, ok(asBefore(s0, 'b', [-2, -3])), 'that step as before');
  const one = ok(dragPoint(s0, 'b', [-30, -3], { drag: true }));
  assert.deepEqual(last, one, 'the last step is the one move');
  assert.deepEqual([P(one, 'a'), P(one, 'b')], [[-19.420899704, -1.950741069], [-30, -3]]);
  // Read from where the drag began (as before `previous`), the same steps put the circle under the line on the way.
  assert.ok(frames(s0, 'b', targets, { previous: false }).some((m) => inSpace(m.sketch) === -1), 'from where the drag began, over the circle on the way');
  // Taken to the same place the long way, slowly round a in a wide arc (40 from it, 60 steps), then straight in, b carries the
  // circle round with it: the line ends over the circle. Where a drag ends depends on the way the pointer went.
  const end = Math.atan2(-3, -10) + 2 * Math.PI, far = Math.hypot(10, 3);
  const round = [...Array.from({ length: 60 }, (_, k) => end * (k + 1) / 60).map((t) => [-20 + 40 * Math.cos(t), 40 * Math.sin(t)]), ...Array.from({ length: 10 }, (_, k) => 40 + (far - 40) * (k + 1) / 10).map((r) => [-20 + r * Math.cos(end), r * Math.sin(end)])];
  const arc = frames(s0, 'b', round);
  assert.ok(arc.every((m) => m.ok), 'round the arc, every move accepted');
  arc.forEach((m) => touches(m.sketch, `round the arc, b to (${m.target})`));
  P(arc.at(-1).sketch, 'b').forEach((v, i) => close(v, [-30, -3][i], 1e-9, 'round the arc, b at (-30, -3)'));
  assert.equal(inSpace(arc.at(-1).sketch), -1, 'round the arc, the line over the circle');
});

test('moves refused on the way are not read: the next accepted move is read against the last one shown', () => {
  // A Horizontal line under a fixed circle, b taken round a close by (3 from it): the line cannot turn, so the moves that
  // would put b over or under a are refused, and b passes a across them (a turn of half a turn against the last move shown,
  // the same line). The line stays under the circle at every accepted move, and each is what one move from the last one
  // shown gives. (A line that can turn, turned by more than a right angle across refused moves, reads as after one fast
  // move: see the drag's fast move of 120 degrees above.)
  let s0 = sketchOf({ points: { a: [-20, 0], b: [20, 0], c: [0, 5] }, lines: { L: ['a', 'b'] }, circles: { K: ['c', 5] } });
  for (const spec of [{ type: 'fix', entity: 'K' }, { type: 'horizontal', line: 'L' }, { type: 'tangent', entities: ['L', 'K'] }]) s0 = ok(addConstraint(s0, spec));
  const targets = Array.from({ length: 72 }, (_, k) => { const t = (k + 1) * 5 * Math.PI / 180; return [-20 + 3 * Math.cos(t), 3 * Math.sin(t)]; });
  const moves = frames(s0, 'b', targets);
  const refused = moves.filter((m) => !m.ok);
  assert.ok(refused.length >= 2, `${refused.length} moves refused`);
  for (const { target, ok: accepted, sketch: s, before } of moves) {
    if (!accepted) { assert.equal(s, before, `(${target}): refused, the last accepted move still shown`); continue; }
    const what = `b to (${target.map((v) => v.toFixed(3))})`;
    for (const id of ['a', 'b']) close(P(s, id)[1], 0, STORED, `${what}: ${id} on v = 0, under the circle`);
    touches(s, what);
    assert.deepEqual(s, ok(dragPoint(s0, 'b', target, { drag: true, previous: before })), `${what}: one move from the last shown`);
  }
  // Over a, b passes the other end across refused moves.
  const passes = moves.filter((m, k) => k && m.ok && moves[k - 1].ok === false && Math.sign(P(m.sketch, 'b')[0] - P(m.sketch, 'a')[0]) !== Math.sign(P(m.before, 'b')[0] - P(m.before, 'a')[0]));
  assert.ok(passes.length >= 1, `${passes.length} passes across refused moves`);
});
