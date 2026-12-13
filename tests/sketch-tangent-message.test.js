// The refusal message of a circle Tangent to a fixed line dragged by its centre handle is the same all through one drag: it is
// shown while the drag has moved nothing and the move cannot either (straight towards the line from rest), and once the drag
// has moved the circle, a move that would leave it where it is shown (straight towards the line again, back in the column the
// drag began in) is taken silently. What every move shows, and which moves are accepted, is as it was.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { addConstraint } from '../src/sketch-solver.js';
import { createSketchDraft } from '../src/sketch-draft.js';
import { dragMoved } from '../src/sketch-handles.js';
import { coordinates } from '../src/sketch-model.js';
import { sketchOf } from './sketch-fixtures.js';

const ok = (r) => { assert.equal(r.ok, true, r.error); return r.sketch; };
const LOCKED = 'Locked by sketch constraints or dimensions. Edit the driving dimension, or remove the conflicting constraint. Nothing was changed.';

// K (radius 5, set) Tangent to the fixed line L along v = 0, its centre at (0, 5).
const sketch = () => {
  let s = sketchOf({ points: { a: [-20, 0], b: [20, 0], c: [0, 5] }, lines: { L: ['a', 'b'] }, circles: { K: ['c', 5] } });
  for (const c of [{ type: 'fix', entity: 'L' }, { type: 'radius', entity: 'K', value: 5 }, { type: 'tangent', entities: ['L', 'K'] }]) s = ok(addConstraint(s, c));
  return s;
};
// The sketch UI's pointer drag of K's centre handle (sketch-ui.js): every move from where the drag began, the move shown before
// as `previous`, `shifted` once a move accepted has moved anything; a refused move leaves the move shown before, and its
// message is shown unless it is `still`. `ui: false`: the drag as before this change (no `shifted`, every refusal's message).
const drag = (s0, targets, ui = true) => {
  let shown = s0, shifted = false;
  return targets.map((target) => {
    const draft = createSketchDraft(s0), r = draft.handle('K', 'move', target, { drag: true, previous: shown, ...(ui ? { shifted } : {}) });
    if (r.ok) { shown = draft.sketch; shifted ||= dragMoved(s0, shown); }
    return { target, ok: r.ok, message: r.ok || (ui && r.still) ? '' : r.error, centre: coordinates(shown, 'c'), shown };
  });
};

test('a circle Tangent to a fixed line, dragged by its centre: the refusal message only while the drag has moved nothing', () => {
  const s0 = sketch();
  // Straight towards the line from rest (refused: nowhere to slide), sideways (slides along the line), back to the column the
  // drag began in (back where it began), straight towards the line again, sideways and back.
  const targets = [[0, 4], [0, 3], [3, 3], [1.5, 3], [0, 3], [0, 2], [0, 1.5], [2, 2], [0, 2], [0, 1]];
  const now = drag(s0, targets), was = drag(s0, targets, false);
  // What each move shows and which moves are accepted: as before.
  assert.deepEqual(now.map((f) => [f.ok, f.shown]), was.map((f) => [f.ok, f.shown]));
  assert.deepEqual(now.map((f) => f.ok), [false, false, true, true, true, false, false, true, true, false]);
  assert.deepEqual(now.map((f) => f.centre), [[0, 5], [0, 5], [3, 5], [1.5, 5], [0, 5], [0, 5], [0, 5], [2, 5], [0, 5], [0, 5]]);
  // Before, the message came back in the middle of the drag (moves 6, 7 and 10); now only the first two moves, before
  // anything moved, show it.
  assert.deepEqual(was.map((f) => f.message === LOCKED), [true, true, false, false, false, true, true, false, false, true]);
  assert.deepEqual(now.map((f) => f.message === LOCKED), [true, true, false, false, false, false, false, false, false, false]);
  assert.ok(now.every((f) => f.message === '' || f.message === LOCKED));
  // A drag that never moves anything shows the message on every move, as before.
  const stuck = drag(s0, [[0, 4], [0, 3], [0, 2], [0, 4.5]]);
  assert.ok(stuck.every((f) => !f.ok && f.message === LOCKED && f.shown === s0));
  // Without `shifted` (every caller but the sketch UI's pointer drag), a refusal is exactly what it was.
  const plain = createSketchDraft(s0).handle('K', 'move', [0, 2], { drag: true, previous: s0 });
  assert.deepEqual(plain, { ok: false, error: LOCKED });
  // A move refused for any other reason keeps its message after the drag has moved: a circle with no Tangent, its centre held
  // 10 across from a fixed point by a dimension, moved across.
  let held = sketchOf({ points: { o: [-10, 0], c: [0, 0] }, circles: { K: ['c', 5] } });
  held.entities.push({ id: 'O', kind: 'point', p: 'o', construction: false });
  for (const c of [{ type: 'fix', points: ['o'] }, { type: 'distance', points: ['o', 'c'], orient: 'horizontal', value: 10 }]) held = ok(addConstraint(held, c));
  const up = drag(held, [[0, 3]]).at(-1);
  assert.equal(up.ok, true);
  const across = createSketchDraft(held).handle('K', 'move', [4, 3], { drag: true, previous: up.shown, shifted: true });
  assert.deepEqual(across, { ok: false, error: LOCKED });
});

test('dragMoved: whether a step moved any point or size', () => {
  const s0 = sketch(), moved = structuredClone(s0), sized = structuredClone(s0);
  moved.points.find((p) => p.id === 'c').u = 1e-9;
  sized.entities.find((e) => e.id === 'K').r = 5.5;
  assert.equal(dragMoved(s0, structuredClone(s0)), false);
  assert.equal(dragMoved(s0, moved), true);
  assert.equal(dragMoved(s0, sized), true);
});
