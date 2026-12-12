// A pointer drag reads the side of a line its Tangent circles and arcs are on from the move shown before (sketch-solver.js
// dragReference). Only a circle or arc Tangent to a line, not held at a point and not storing its side, has such a side, so in
// a sketch with none the reference is the sketch itself: no copy of the whole sketch on every pointer move, and every move
// exactly what it was (the same results, byte for byte, and the same solves: pinned below from the build before this change).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createHash } from 'node:crypto';
import { addConstraint, dragPoint, dragReference, solveCount } from '../src/sketch-solver.js';
import { createSketchDraft } from '../src/sketch-draft.js';
import { sketchOf } from './sketch-fixtures.js';

const ok = (r) => { assert.equal(r.ok, true, r.error); return r.sketch; };
const build = (spec, constraints) => { let s = sketchOf(spec); for (const c of constraints) s = ok(addConstraint(s, c)); return s; };

// No circle or arc Tangent to a line with a side to keep: a rectangle, a circle Tangent to a circle, an arc whose end is a
// line's end and Tangent to it there (held at that point), and a circle with no Tangent.
const untangled = () => build({
  points: { p1: [0, 0], p2: [20, 0], p3: [20, 10], p4: [0, 10], c1: [40, 5], c2: [52, 5], k: [-20, 0], ks: [-15, 0], ke: [-20, 5], lb: [-5, 7], q: [10, -20] },
  lines: { e1: ['p1', 'p2'], e2: ['p2', 'p3'], e3: ['p3', 'p4'], e4: ['p4', 'p1'], L: ['ke', 'lb'] },
  circles: { K1: ['c1', 5], K2: ['c2', 7], Q: ['q', 3] },
  arcs: { A: ['k', 'ks', 'ke'] },
}, [
  { type: 'horizontal', line: 'e1' }, { type: 'horizontal', line: 'e3' }, { type: 'vertical', line: 'e2' }, { type: 'vertical', line: 'e4' },
  { type: 'tangent', entities: ['K1', 'K2'] },
  { type: 'tangent', entities: ['A', 'L'] },
]);
// The same with a circle Tangent to a line (a side to keep).
const tangled = () => build({ points: { a: [0, 0], b: [20, 0], c: [10, 5] }, lines: { T: ['a', 'b'] }, circles: { K: ['c', 5] } }, [{ type: 'tangent', entities: ['T', 'K'] }]);

const moved = (s, id, by) => { const t = structuredClone(s); const p = t.points.find((q) => q.id === id); p.u += by[0]; p.v += by[1]; return t; };

test('with no circle or arc Tangent to a line, the drag reference is the sketch itself: no copy', () => {
  const s = untangled();
  assert.equal(dragReference(s, moved(s, 'p3', [1, 1]), ['p3']), s, 'a point dragged');
  assert.equal(dragReference(s, moved(s, 'q', [2, 0]), ['q']), s, 'a circle moved');
  assert.equal(dragReference(s, null), s, 'the first move');
  // With one, the move shown before still makes the reference (a copy with its coordinates).
  const t = tangled(), shown = moved(t, 'b', [0, 2]), ref = dragReference(t, shown, ['b']);
  assert.notEqual(ref, t);
  assert.deepEqual(ref.points, shown.points);
});

test('drags in a sketch with no Tangent to keep a side of: every move as before, byte for byte, with the same solves', () => {
  const s0 = untangled();
  const frames = [];
  // As the sketch UI drags (each move from where the drag began, the move shown before as `previous`): a rectangle corner,
  // a circle's centre handle, the centre of a circle Tangent to a circle, the line the arc ends on, and a rectangle
  // corner through its other side (refused).
  const drags = [
    ['e2', 'corner:p3', (k) => [20 + k * 1.3, 10 + k * 0.7]],
    ['Q', 'move', (k) => [10 + k * 0.9, -20 - k * 0.4]],
    ['K1', 'point:c1', (k) => [40 - k * 0.8, 5 + k * 0.6]],
    ['L', 'point:lb', (k) => [-5 + k * 0.5, 5 + k * 0.8]],
    ['e1', 'point:p2', (k) => [20 + k * 2, -k * 1.5]],
  ];
  for (const [id, action, target] of drags) {
    let shown = s0;
    for (let k = 1; k <= 8; k++) {
      const before = solveCount(), draft = createSketchDraft(s0), r = draft.handle(id, action, target(k), { drag: true, previous: shown });
      if (r.ok) shown = draft.sketch;
      frames.push({ id, action, k, ok: r.ok, error: r.error ?? null, solves: solveCount() - before, points: shown.points, entities: shown.entities });
    }
  }
  // dragPoint directly, the move shown before given.
  let shown = s0;
  for (let k = 1; k <= 8; k++) {
    const before = solveCount(), r = dragPoint(s0, 'p4', [-k * 0.6, 10 + k], { drag: true, previous: shown });
    if (r.ok) shown = r.sketch;
    frames.push({ point: 'p4', k, ok: r.ok, error: r.error ?? null, solves: solveCount() - before, points: shown.points });
  }
  assert.equal(frames.filter((f) => f.ok).length, 40);
  assert.equal(frames.reduce((n, f) => n + f.solves, 0), 32);
  assert.equal(createHash('sha256').update(JSON.stringify(frames)).digest('hex'), '723dce509451c19168bb9b0a64c5ca9cf1d92739a7b7bf88a188daa7767dd5fe');
});
