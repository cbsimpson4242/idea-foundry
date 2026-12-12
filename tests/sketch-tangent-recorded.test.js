// Drags that change no side of a Tangent line, with their results recorded as numbers: what the sketch solver gave for them
// before drags kept a Tangent circle's side (the commit before "Sketch drag: a circle Tangent to a line keeps its side through
// one big step"), written here rather than rebuilt by a helper, so that code the side-keeping shares with those drags cannot
// drift unnoticed. Each drag gives exactly these numbers as a pointer drag (`drag`, with or without the move shown before as
// `previous`) and without `drag`. The last two crossings cannot keep their side, so they are what they were too.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { addConstraint } from '../src/sketch-solver.js';
import { createSketchDraft } from '../src/sketch-draft.js';
import { sketchOf } from './sketch-fixtures.js';

const ok = (r) => { assert.equal(r.ok, true, r.error); return r.sketch; };
const build = (points, lines, circles, arcs, specs) => { let s = sketchOf({ points, lines, circles, arcs }); for (const c of specs) s = ok(addConstraint(s, c)); return s; };
// A line L from a (-20, 0) to b (20, 0), and a circle (or arc) K of radius 5 about c (0, 5) above it, Tangent.
const base = { a: [-20, 0], b: [20, 0], c: [0, 5] };
const tangent = { type: 'tangent', entities: ['L', 'K'] };
const sketches = {
  'free line, free circle': () => build(base, { L: ['a', 'b'] }, { K: ['c', 5] }, {}, [tangent]),
  'fixed line, free circle': () => build(base, { L: ['a', 'b'] }, { K: ['c', 5] }, {}, [{ type: 'fix', entity: 'L' }, tangent]),
  'fixed line, circle of set size': () => build(base, { L: ['a', 'b'] }, { K: ['c', 5] }, {}, [{ type: 'fix', entity: 'L' }, { type: 'radius', entity: 'K', value: 5 }, tangent]),
  'free line, circle of set size': () => build(base, { L: ['a', 'b'] }, { K: ['c', 5] }, {}, [{ type: 'radius', entity: 'K', value: 5 }, tangent]),
  'a fixed, length 40, free circle': () => build(base, { L: ['a', 'b'] }, { K: ['c', 5] }, {}, [{ type: 'fix', points: ['a'] }, { type: 'length', line: 'L', value: 40 }, tangent]),
  'Horizontal line, free circle': () => build(base, { L: ['a', 'b'] }, { K: ['c', 5] }, {}, [{ type: 'horizontal', line: 'L' }, tangent]),
  'free line, free arc': () => build({ ...base, s: [5, 5], e: [-5, 5] }, { L: ['a', 'b'] }, {}, { K: ['c', 's', 'e', true] }, [tangent]),
  'free line, fixed circle': () => build(base, { L: ['a', 'b'] }, { K: ['c', 5] }, {}, [{ type: 'fix', entity: 'K' }, tangent]),
};
// [sketch, how (a point dragged, or the move handle of K), what, target, the points afterwards, K's radius (a circle's), where
// an earlier move of the drag goes (by default half way)].
// Recorded by running these drags on the code of that commit.
const RECORDED = [
  ['a fixed, length 40, free circle', 'point', 'b', [60, 10], { a: [-20, 0], b: [19.691187196, 4.960812328], c: [-0.284039878, 7.272323409] }, 4.770999294],
  ['free line, free circle', 'point', 'c', [6, 9], { a: [-19.999850759, 2.167333922], b: [20.000285258, 4.024874742], c: [6, 9] }, 5.61921986],
  ['free line, free circle', 'point', 'c', [-2, 1.5], { a: [-19.999993936, -3.182237457], b: [20.000004994, -2.603651055], c: [-2, 1.5] }, 4.421411143],
  ['free line, free circle', 'point', 'a', [-20, -6], { a: [-20, -6], b: [19.834493344, 1.103519875], c: [0.312667861, 2.915280932] }, 5.210803522],
  ['fixed line, free circle', 'point', 'c', [1, 0.5], { a: [-20, 0], b: [20, 0], c: [1, 0.5] }, 0.5],
  ['fixed line, circle of set size', 'point', 'c', [2, 3], { a: [-20, 0], b: [20, 0], c: [2, 5] }, 5],
  ['Horizontal line, free circle', 'point', 'b', [-30, 0], { a: [-20, 0], b: [-30, 0], c: [0, 5] }, 5],
  ['free line, free arc', 'point', 'c', [2, 3], { a: [-20.000000213, -1.093839734], b: [19.999999741, -1.33691513], c: [2, 3], s: [5.517453636, 5.34496909], e: [-2.064797439, 4.161370697] }],
  ['free line, circle of set size', 'move', 'K', [2, 9], { a: [-19.999982823, 3.563489043], b: [20.000021206, 4.355364761], c: [2, 9] }, 5],
  ['fixed line, circle of set size', 'move', 'K', [4, 5], { a: [-20, 0], b: [20, 0], c: [4, 5] }, 5],
  // b dragged exactly above or below a: the target turns the line square to how it was, so it has no side to read there; the
  // drag is solved as before, and these results leave the circle on its side (or turn the line exactly square, which reads
  // as no change), so they are what they were. The earlier move of the drag (below) slides b along the line to (0, 0), which
  // does not turn it, so that the target is square to that move as well.
  ['free line, free circle', 'point', 'b', [-20, 8], { a: [-15.409243687, 0.47425216], b: [-20, 8], c: [-10.686313428, 4.408666206] }, 6.080869297, [0, 0]],
  ['free line, free circle', 'point', 'b', [-20, -40], { a: [-12.907479332, 0.00729404], b: [-20, -40], c: [-6.305232968, 4.99365374] }, 5.630467143, [0, 0]],
  ['free line, fixed circle', 'point', 'b', [-20, 8], { a: [-7.69644769, 2.816772944], b: [-20, 8], c: [0, 5] }, 5, [0, 0]],
  ['free line, free arc', 'point', 'b', [-20, 8], { a: [-14.956864408, 0.173927995], b: [-20, 8], c: [-4.307627025, 4.847773271], s: [7.174688172, 4.999985236], e: [-15.78994272, 4.999947629] }, undefined, [0, 0]],
  ['a fixed, length 40, free circle', 'point', 'b', [-20, 40], { a: [-20, 0], b: [-20, 40], c: [-13.636363654, 5] }, 6.363636346, [0, 0]],
  // Across a fixed line, the side cannot be kept: the circle crosses, as it did.
  ['fixed line, free circle', 'point', 'c', [0, -8], { a: [-20, 0], b: [20, 0], c: [0, -8] }, 8],
  ['fixed line, free circle', 'move', 'K', [3, -5], { a: [-20, 0], b: [20, 0], c: [3, -5] }, 5],
];

test('drags that change no side give the numbers recorded before drags kept the side', () => {
  for (const [name, how, id, target, points, radius, earlier] of RECORDED) {
    const s0 = sketches[name](), what = `${name}: ${how === 'move' ? 'K moved by its centre' : id} to (${target})`;
    // `refused`: what a refused move gives (by default it fails the test).
    const run = (options, to = target, refused = null) => {
      const draft = createSketchDraft(s0), r = how === 'point' ? draft.drag(id, to, options) : draft.handle(id, 'move', to, options);
      if (!r.ok && refused) return refused;
      assert.equal(r.ok, true, `${what}: ${r.error}`);
      return draft.sketch;
    };
    const plain = run({}), drag = run({ drag: true });
    assert.deepEqual(run({ drag: true, previous: s0 }), drag, `${what}: the drag's first move, given where it began as the move before`);
    // After an earlier move of the same drag, half way there (the point, or K's centre) or to `earlier`, shown as the move before
    // (where the drag began, if that move is refused).
    const start = s0.points.find((p) => p.id === (how === 'point' ? id : 'c')), halfway = run({ drag: true }, earlier ?? [(start.u + target[0]) / 2, (start.v + target[1]) / 2], s0);
    for (const [mode, s] of [['without drag', plain], ['a pointer drag', drag], ['a pointer drag after a move half way', run({ drag: true, previous: halfway })]]) {
      assert.deepEqual(Object.fromEntries(s.points.map((p) => [p.id, [p.u, p.v]])), points, `${what}, ${mode}: the points`);
      if (radius !== undefined) assert.equal(s.entities.find((e) => e.id === 'K').r, radius, `${what}, ${mode}: the radius`);
    }
  }
});
