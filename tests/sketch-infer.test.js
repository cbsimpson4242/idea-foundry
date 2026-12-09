// Inferred constraints while drawing (sketch-infer.js), the 'On curve' snap they use (sketch-snap.js), and how a placed entity
// takes them (sketch-draft.js: through the solver, one Undo step, anything that over-constrains left out).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { directionSpec, INFER_DEGREES, inferDirection, snapSpecs } from '../src/sketch-infer.js';
import { curveSnap, nearestOn, pickSnap, snapTargets } from '../src/sketch-snap.js';
import { createSketchDraft } from '../src/sketch-draft.js';
import { emptySketch } from '../src/sketch-model.js';

const near = (a, b, t = 1e-9) => assert.ok(a.every((v, i) => Math.abs(v - b[i]) <= t), `${JSON.stringify(a)} != ${JSON.stringify(b)}`);
const deg = (d) => [Math.cos(d * Math.PI / 180), Math.sin(d * Math.PI / 180)];

test('a segment within a few degrees of horizontal or vertical snaps onto it', () => {
  assert.equal(INFER_DEGREES, 3);
  const h = inferDirection([0, 0], [20 * deg(2)[0], 20 * deg(2)[1]]);
  assert.equal(h.type, 'horizontal');
  near(h.p, [20 * deg(2)[0], 0]);
  assert.equal(inferDirection([1, 1], [1 + 20 * deg(178)[0], 1 + 20 * deg(178)[1]]).type, 'horizontal', 'pointing left too');
  const v = inferDirection([5, 5], [5.4, -15]);
  assert.equal(v.type, 'vertical');
  near(v.p, [5, -15]);
  assert.equal(inferDirection([0, 0], [20 * deg(4)[0], 20 * deg(4)[1]]), null, 'beyond the tolerance: nothing');
  assert.equal(inferDirection([0, 0], [10, 3]), null);
  assert.equal(inferDirection([0, 0], [0, 0]), null, 'no direction yet');
  assert.equal(inferDirection([0, 0], [NaN, 1]), null);
  assert.equal(inferDirection([0, 0], [20 * deg(4)[0], 20 * deg(4)[1]], { tolerance: 5 }).type, 'horizontal');
});

test('a chained segment nearly perpendicular to a slanted previous one snaps perpendicular to it', () => {
  const previous = deg(30);
  const r = inferDirection([0, 0], [10 * deg(121)[0], 10 * deg(121)[1]], { previous });
  assert.equal(r.type, 'perpendicular');
  const d = [r.p[0], r.p[1]];
  assert.ok(Math.abs(d[0] * previous[0] + d[1] * previous[1]) < 1e-9, 'exactly perpendicular');
  // After a horizontal segment, perpendicular is vertical, which wins.
  assert.equal(inferDirection([0, 0], [0.3, 10], { previous: [1, 0] }).type, 'vertical');
  // Horizontal wins over perpendicular when both are in reach.
  assert.equal(inferDirection([0, 0], [10, 0.2], { previous: deg(89) }).type, 'horizontal');
  assert.equal(inferDirection([0, 0], [10 * deg(60)[0], 10 * deg(60)[1]], { previous }), null);
});

test('inferred directions and snaps become constraint specs', () => {
  assert.deepEqual(directionSpec('horizontal', 'e1'), { type: 'horizontal', line: 'e1' });
  assert.deepEqual(directionSpec('vertical', 'e1'), { type: 'vertical', line: 'e1' });
  assert.deepEqual(directionSpec('perpendicular', 'e2', 'e1'), { type: 'perpendicular', lines: ['e1', 'e2'] });
  assert.equal(directionSpec('perpendicular', 'e2', null), null);
  assert.deepEqual(snapSpecs({ kind: 'midpoint', entity: 'e1', entityKind: 'line' }, 'p9'), [{ type: 'midpoint', points: ['p9'], line: 'e1' }]);
  assert.deepEqual(snapSpecs({ kind: 'midpoint', entity: 'e4', entityKind: 'arc' }, 'p9'), [{ type: 'midpoint', points: ['p9'], entity: 'e4' }]);
  assert.deepEqual(snapSpecs({ kind: 'curve', entity: 'e3' }, 'p9'), [{ type: 'coincident', points: ['p9'], entity: 'e3' }]);
  assert.deepEqual(snapSpecs({ kind: 'quadrant', entity: 'e3' }, 'p9'), [{ type: 'coincident', points: ['p9'], entity: 'e3' }]);
  assert.deepEqual(snapSpecs({ kind: 'intersection', entities: ['e1', 'e2'] }, 'p9').map((c) => c.entity), ['e1', 'e2']);
  assert.deepEqual(snapSpecs({ kind: 'point' }, 'p9'), [], 'a point snap is the same point: nothing to add');
  assert.deepEqual(snapSpecs({ kind: 'center' }, 'p9'), []);
  assert.deepEqual(snapSpecs({ kind: 'midpoint', entity: 'e1', entityKind: 'line' }, null), [], 'a click that made no point');
});

const point = (id, u, v) => ({ id, u, v });
const sketch = {
  ...emptySketch({ origin: 'XY' }),
  points: [point('p1', 0, 0), point('p2', 10, 0), point('p3', 20, 0), point('p4', 30, 0), point('p5', 30, 10)],
  entities: [{ id: 'e1', kind: 'line', a: 'p1', b: 'p2', construction: false }, { id: 'e2', kind: 'circle', c: 'p3', r: 4, construction: false }, { id: 'e3', kind: 'arc', c: 'p4', s: 'p5', e: 'p5b', ccw: true, construction: false }],
  constraints: [],
  next: 10,
};
sketch.points.push(point('p5b', 20, 0));

test('snap targets on curves name the curve, so the point placed there can be held to it', () => {
  const targets = snapTargets(sketch);
  const mid = targets.find((t) => t.kind === 'midpoint' && Math.abs(t.p[0] - 5) < 1e-9);
  assert.deepEqual([mid.entity, mid.entityKind], ['e1', 'line']);
  const quadrant = pickSnap([24.2, 0.1], targets, 1);
  assert.deepEqual([quadrant.kind, quadrant.entity], ['quadrant', 'e2']);
});

test('nothing else near: the pointer lands on the nearest line, circle or arc', () => {
  const on = curveSnap(sketch, [3, 0.4], 1);
  assert.deepEqual([on.kind, on.entity, on.label], ['curve', 'e1', 'On curve']);
  near(on.p, [3, 0]);
  const rim = curveSnap(sketch, [20, 4.5], 1);
  assert.equal(rim.entity, 'e2');
  near(rim.p, [20, 4]);
  assert.equal(curveSnap(sketch, [3, 2], 1), null, 'out of reach');
  assert.equal(curveSnap(sketch, [-0.5, 0.2], 1), null, 'past the end of the line');
  // The arc runs counter-clockwise from (30, 10) to (20, 0) about (30, 0): its upper-left quarter only.
  const l = Math.hypot(7, 8);
  near(nearestOn({ kind: 'arc', c: [30, 0], s: [30, 10], e: [20, 0], ccw: true }, [23, 8]), [30 - 70 / l, 80 / l]);
  assert.equal(nearestOn({ kind: 'arc', c: [30, 0], s: [30, 10], e: [20, 0], ccw: true }, [36, 6]), null);
  assert.equal(curveSnap(sketch, [3, 0.4], 1, { excludePoints: ['p1'] }), null, 'a dragged point never lands on its own curve');
});

test('a placed line takes its inferred constraints in the same Undo step; one that over-constrains is left out', () => {
  const draft = createSketchDraft(sketch);
  const before = draft.sketch;
  // A vertical line up from the midpoint of e1.
  const r = draft.draw('line', [[5, 0], [5, 8]], false, true, {}, (s, made) => {
    const end = s.points.find((p) => p.u === 5 && p.v === 0 && s.entities.find((e) => e.id === made[0]).a === p.id);
    return [
      { spec: { type: 'vertical', line: made[0] }, quiet: true },
      ...snapSpecs({ kind: 'midpoint', entity: 'e1', entityKind: 'line' }, end.id).map((spec) => ({ spec, quiet: true })),
      // Horizontal on a line that is now vertical: refused by the solver, silently.
      { spec: { type: 'horizontal', line: made[0] }, quiet: true },
    ];
  });
  assert.equal(r.added.length, 2);
  assert.deepEqual(r.notes, []);
  const s = draft.sketch;
  assert.ok(s.constraints.some((c) => c.type === 'vertical'));
  assert.ok(s.constraints.some((c) => c.type === 'midpoint' && c.line === 'e1'));
  assert.equal(s.constraints.some((c) => c.type === 'horizontal'), false);
  draft.undo();
  assert.deepEqual(draft.sketch, before, 'one Undo removes the line and everything it brought');
});
