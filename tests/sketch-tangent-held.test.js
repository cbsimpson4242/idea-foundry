// Tangent where an end of one curve is held On curve on the other (a point-on-curve Coincident): the solver writes tangency
// at that held point, as it does at a shared end point (sketch-solver.js, the 'tangent' rows). These tests check that the
// pair takes away exactly the freedoms the geometry loses, in either order, that each constraint still behaves once the
// other is deleted, that arcs held on arcs and circles stay tangent on the side they start on while a centre is dragged,
// and that sketches the Slot, Fillet and Tangent Arc tools make solve to the coordinates they were saved with.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { addConstraint, constraintResidual, constraintStatus, degreesOfFreedom, dragPoint, solveSketch } from '../src/sketch-solver.js';
import { createSketchDraft } from '../src/sketch-draft.js';
import { extendSketch, filletSketch } from '../src/sketch-modify.js';
import { inferDirection, tangentSources } from '../src/sketch-infer.js';
import { coordinates, emptySketch, entityOf } from '../src/sketch-model.js';
import { sketchOf } from './sketch-fixtures.js';

const ok = (r) => { assert.equal(r.ok, true, r.error); return r.sketch; };
const P = (s, id) => coordinates(s, id);
const sub = (u, v) => [u[0] - v[0], u[1] - v[1]];
const dot = (u, v) => u[0] * v[0] + u[1] * v[1];
const cross = (u, v) => u[0] * v[1] - u[1] * v[0];
const len = (v) => Math.hypot(...v);
const dist = (a, b) => len(sub(a, b));
// Solved coordinates are stored to 1e-9 (sketch-solver.js write), so distances measured from them after a solve that moved
// them are good to a few 1e-9.
const STORED = 5e-9;
const close = (a, b, t, what) => assert.ok(Math.abs(a - b) <= t, `${what}: ${a} vs ${b}`);
const coords = (s) => s.points.map((p) => [p.u, p.v]);
const sameCoords = (s, t, tol, what) => s.points.forEach((p, i) => { close(p.u, t.points[i].u, tol, `${what} ${p.id}.u`); close(p.v, t.points[i].v, tol, `${what} ${p.id}.v`); });
const radiusOf = (s, id) => { const e = entityOf(s, id); return e.kind === 'circle' ? e.r : dist(P(s, e.s), P(s, e.c)); };
// Deleting a constraint the way the sketch UI does (Delete on its glyph): the draft drops it and validates what is left.
const without = (s, id) => { const draft = createSketchDraft(s); draft.remove([id]); return draft.sketch; };
const idOf = (s, type) => s.constraints.find((c) => c.type === type).id;
// A line a -> b touching the circle or arc `round` at b: b on it, and the line perpendicular to the radius there.
const lineTouches = (s, a, b, round, tol = 1e-9) => {
  const c = P(s, entityOf(s, round).c), q = P(s, b);
  close(dist(q, c), radiusOf(s, round), tol, 'b on the curve');
  close(dot(sub(q, P(s, a)), sub(q, c)) / (dist(q, P(s, a)) * dist(q, c)), 0, tol, 'the line perpendicular to the radius at b');
};
// Which side of the line a -> b the centre of `round` is on.
const sideOf = (s, a, b, round) => Math.sign(cross(sub(P(s, b), P(s, a)), sub(P(s, entityOf(s, round).c), P(s, a))));

// ---- 1. Freedom count: a line whose end is held On curve and is Tangent ------------------------------------------------
// A line from a = (20, 0) to its exact touch point b on a radius-5 circle (or a radius-5 arc) about the origin, as the
// drawing inference leaves it.
const R = 5, A = [20, 0], BETA = Math.acos(R / 20), TOUCH = [R * Math.cos(BETA), R * Math.sin(BETA)];
const lineAnd = (kind) => (kind === 'circle'
  ? sketchOf({ points: { c: [0, 0], a: A, b: TOUCH }, lines: { L: ['a', 'b'] }, circles: { K: ['c', R] } })
  : sketchOf({ points: { c: [0, 0], s: [R, 0], e: [-R, 0], a: A, b: TOUCH }, lines: { L: ['a', 'b'] }, arcs: { K: ['c', 's', 'e', true] } }));
const ON = { type: 'coincident', points: ['b'], entity: 'K' }, TANGENT = { type: 'tangent', entities: ['L', 'K'] };

// Counting by hand (unknowns minus independent equations):
// - Circle: unknowns are the centre (2) and the radius (1); the line's ends a (2) and b (2): 7, no equations.
//   On curve: |b - c| = r (1 equation). Tangent, written at the held point b: (b - c) . (b - a) = 0 (1 equation). The two
//   are independent: only the second involves a. So 7 - 2 = 5, which is what the shape has: the circle (3), where on it the
//   line touches (1) and how long the line is along its tangent there (1). Either constraint alone leaves 6.
// - Arc: unknowns are its centre, start and end (6) with one equation of its own (both ends at one radius), so 5; the line
//   4: 9 free before either constraint, 8 with one, 7 with both: the arc (centre 2, radius 1, two end angles 2), where the
//   line touches (1) and its length (1).
// - Fix the circle or arc and the line's far end a: only b is left (2 unknowns), and the two equations hold it (the touch
//   point from a, one of two, chosen by where b is): 0 freedoms, fully constrained. With only one of the two, 1 is left
//   (b slides round the circle, or along the tangent line).
const EXPECTED = { circle: { bare: 7, one: 6, both: 5 }, arc: { bare: 9, one: 8, both: 7 } };

for (const kind of ['circle', 'arc']) {
  test(`freedom: a line held On curve on ${kind === 'circle' ? 'a circle' : 'an arc'} and Tangent to it, in either order, then each constraint deleted`, () => {
    const s0 = lineAnd(kind), n = EXPECTED[kind];
    assert.equal(degreesOfFreedom(s0), n.bare);
    const shapes = [];
    for (const order of [[ON, TANGENT], [TANGENT, ON]]) {
      let s = ok(addConstraint(s0, order[0]));
      assert.equal(degreesOfFreedom(s), n.one, `${order[0].type} alone`);
      s = ok(addConstraint(s, order[1]));
      assert.equal(degreesOfFreedom(s), n.both, `${order[0].type} then ${order[1].type}`);
      assert.equal(constraintStatus(s).fully, false);
      lineTouches(s, 'a', 'b', 'K');
      sameCoords(s, s0, 1e-9, 'nothing moves');
      shapes.push(s);
    }
    sameCoords(shapes[0], shapes[1], 1e-9, 'both orders give the same shape');

    // Fully constrained: fix the curve and the line's far end.
    const pinned = (s) => ok(addConstraint(ok(addConstraint(s, { type: 'fix', entity: 'K' })), { type: 'fix', points: ['a'] }));
    const full = pinned(shapes[0]);
    const status = constraintStatus(full);
    assert.equal(status.dof, 0);
    assert.equal(status.fully, true);
    assert.ok(status.entities.has('L') && status.entities.has('K') && status.points.has('b'));
    for (const type of ['tangent', 'coincident']) {
      const one = constraintStatus(without(full, idOf(full, type)));
      assert.equal(one.dof, 1, `without ${type}: one freedom (b)`);
      assert.equal(one.fully, false);
      assert.equal(one.points.has('b'), false);
      assert.equal(one.entities.has('L'), false);
    }

    // Delete Tangent: On curve alone stays, and keeps b on the curve when the centre is dragged.
    const onAlone = without(shapes[0], idOf(shapes[0], 'tangent'));
    assert.equal(degreesOfFreedom(onAlone), n.one);
    assert.ok(constraintResidual(onAlone) <= 1e-9);
    const dragged = ok(dragPoint(onAlone, 'c', [2, -3]));
    close(dist(P(dragged, 'b'), P(dragged, 'c')), radiusOf(dragged, 'K'), STORED, 'b still on the curve');

    // Delete On curve: Tangent alone is the distance rule again, already satisfied, and keeps the curve on its side of the
    // line while its centre is dragged towards the line and on past where the line was, in pointer-sized steps (each
    // shorter than the radius), pushing the line ahead of it.
    const tangentAlone = without(shapes[1], idOf(shapes[1], 'coincident'));
    assert.equal(degreesOfFreedom(tangentAlone), n.one);
    assert.ok(constraintResidual(tangentAlone) <= 1e-9);
    const side = sideOf(tangentAlone, 'a', 'b', 'K');
    let moved = tangentAlone;
    for (let k = 1; k <= 24; k++) {
      const target = [k * 0.5, k * 0.5];
      moved = ok(dragPoint(moved, 'c', target));
      const c = P(moved, 'c'), a = P(moved, 'a'), d = sub(P(moved, 'b'), a);
      close(Math.abs(cross(d, sub(c, a))) / len(d), radiusOf(moved, 'K'), STORED, `tangent with the centre dragged to ${target}`);
      assert.equal(sideOf(moved, 'a', 'b', 'K'), side, `same side with the centre dragged to ${target}`);
      assert.ok(moved.points.every((p) => Number.isFinite(p.u) && Number.isFinite(p.v)));
    }
    assert.ok(cross(sub(TOUCH, A), sub(P(moved, 'c'), A)) * side < 0, 'the centre is now beyond where the line started');
  });
}

// ---- 2. An arc end held On curve on another arc, or on a circle, and Tangent to it -------------------------------------
// The other curve: about the origin, radius 10; an arc runs counter-clockwise over the upper half, (10, 0) to (-10, 0).
// The held arc B: centre c2, starting at q (held on the other curve), sweeping 1.5 rad counter-clockwise.
const heldArc = (target, q, c2) => {
  const r2 = dist(q, c2), at = Math.atan2(q[1] - c2[1], q[0] - c2[0]) + 1.5;
  const points = { c1: [0, 0], c2, q, e2: [c2[0] + r2 * Math.cos(at), c2[1] + r2 * Math.sin(at)] };
  return target === 'arc'
    ? sketchOf({ points: { ...points, s1: [10, 0], e1: [-10, 0] }, arcs: { A: ['c1', 's1', 'e1', true], B: ['c2', 'q', 'e2', true] } })
    : sketchOf({ points, circles: { A: ['c1', 10] }, arcs: { B: ['c2', 'q', 'e2', true] } });
};
// Outside: the centre of B beyond q from the other centre. Inside: between them.
const outside = (s) => dot(sub(P(s, 'c2'), P(s, 'q')), sub(P(s, 'q'), P(s, 'c1'))) > 0;
const checkHeld = (s, wasOutside, what) => {
  const q = P(s, 'q'), c1 = P(s, 'c1'), c2 = P(s, 'c2'), r1 = radiusOf(s, 'A'), r2 = radiusOf(s, 'B');
  assert.ok(s.points.every((p) => Number.isFinite(p.u) && Number.isFinite(p.v)), `${what}: finite`);
  close(dist(q, c1), r1, STORED, `${what}: q held on the other curve`);
  close(dist(q, c2), r2, STORED, `${what}: q on its own arc`);
  // Tangent directions at q (perpendicular to each radius) parallel.
  close(cross(sub(q, c1), sub(q, c2)) / (r1 * r2), 0, 1e-9, `${what}: tangent directions at q parallel`);
  assert.equal(outside(s), wasOutside, `${what}: on the side it started on`);
  close(dist(c1, c2), wasOutside ? r1 + r2 : Math.abs(r1 - r2), STORED, `${what}: centre distance`);
};
// Counting by hand: B has 6 unknowns and one equation of its own (5). The other curve: a circle 3, an arc 5. On curve and
// Tangent (q on the line of centres) are one equation each, independent (only Tangent involves B's centre). So an arc on
// an arc has 10 - 2 = 8 freedoms and an arc on a circle 8 - 2 = 6: the other curve, where on it B starts (1), B's radius
// (1; its centre is then on the line of centres) and B's sweep (1).
const ARC_DOF = { arc: 8, circle: 6 };
const STARTS = [
  { name: 'outside', q: [6, 8], c2: [9, 11] },
  { name: 'inside', q: [6, 8], c2: [3, 4.5] },
];

for (const target of ['arc', 'circle']) {
  test(`an arc end held On curve on ${target === 'arc' ? 'an arc' : 'a circle'} and Tangent: tangent there, on its side, while centres are dragged`, () => {
    for (const start of STARTS) {
      const s0 = heldArc(target, start.q, start.c2);
      const wasOutside = outside(s0);
      assert.equal(wasOutside, start.name === 'outside');
      const on = { type: 'coincident', points: ['q'], entity: 'A' }, tangent = { type: 'tangent', entities: ['A', 'B'] };
      for (const order of [[on, tangent], [tangent, on]]) {
        const what = `${start.name}, ${order[0].type} first`;
        let s = s0;
        for (const spec of order) s = ok(addConstraint(s, spec));
        assert.equal(degreesOfFreedom(s), ARC_DOF[target], `${what}: freedoms`);
        checkHeld(s, wasOutside, what);
        // Drag B's centre, then the other curve's centre; each is a re-solve from the moved point.
        const c2 = P(s, 'c2'), c1 = P(s, 'c1');
        s = ok(dragPoint(s, 'c2', [c2[0] + 1.5, c2[1] - 1]));
        checkHeld(s, wasOutside, `${what}, B's centre dragged`);
        s = ok(dragPoint(s, 'c1', [c1[0] - 2, c1[1] + 1]));
        checkHeld(s, wasOutside, `${what}, the other centre dragged`);
        assert.ok(constraintResidual(s) <= STORED);
      }
    }
  });
}

test('an arc end held On curve on another arc but outside its span: held on that arc\'s circle and tangent there (today)', () => {
  // q at -60 degrees is on the circle of the upper-half arc A but not on A itself. What the solver does today: On curve on an
  // arc holds the point on the arc's whole circle (as On curve on a line holds it on the whole line, beyond its ends), and
  // Tangent between two arcs is tangency of their circles, so the pair solves with B touching A's circle at q, outside A's
  // span. Whether that is intended: docs/FEATURES.md (Constraints) says only "Coincident (... a point on a line, circle,
  // arc or ellipse)" and "Tangent (... where an end of one is held on the other by a point-on-curve Coincident, tangent at
  // that point)"; it does not say whether a point On curve on an arc may lie beyond the arc's ends, so this pins today's
  // behaviour rather than a documented rule. (Tangent inference while drawing is limited to an arc's sweep; that is
  // documented, and is tested in sketch-infer-tangent.test.js.)
  const at = -Math.PI / 3, q = [10 * Math.cos(at), 10 * Math.sin(at)];
  const s0 = heldArc('arc', q, [q[0] + 3 * Math.cos(at) + 0.5, q[1] + 3 * Math.sin(at) - 0.4]);
  const on = { type: 'coincident', points: ['q'], entity: 'A' }, tangent = { type: 'tangent', entities: ['A', 'B'] };
  for (const order of [[on, tangent], [tangent, on]]) {
    let s = s0;
    for (const spec of order) s = ok(addConstraint(s, spec));
    checkHeld(s, true, `${order[0].type} first`);
    assert.ok(P(s, 'q')[1] < -1, 'q is still below the diameter: outside the span of A');
    assert.equal(degreesOfFreedom(s), ARC_DOF.arc);
    s = ok(dragPoint(s, 'c2', [P(s, 'c2')[0] + 1, P(s, 'c2')[1] - 1]));
    checkHeld(s, true, `${order[0].type} first, dragged`);
    assert.ok(P(s, 'q')[1] < -1);
  }
});

// ---- 3. Old files: what the Slot, Fillet and Tangent Arc tools make solves to where it was saved ------------------------
// Reading the tools (sketch-create.js slot and arcTangent, sketch-modify.js filletSketch): every Tangent they add is between
// two curves that share an end point, and none adds a point-on-curve Coincident of its own. A Tangent Arc whose end snaps On
// curve onto the arc it starts from (the snap adds a point-on-curve Coincident) is a Tangent plus On curve on the same pair;
// so are the line ending tangent on a circle and the Center Point Arc starting tangent on one that the drawing inference
// makes. Each is saved (a JSON round trip) and solved once: every point stays where it was to 1e-9.
const blank = () => ({ ...emptySketch({ origin: 'XY' }), points: [], entities: [], constraints: [], next: 1 });
const forwardAtEnd = (s, arc) => { const e = entityOf(s, arc), r = sub(P(s, e.e), P(s, e.c)), f = e.ccw ? [-r[1], r[0]] : [r[1], -r[0]]; return f.map((v) => v / len(f)); };
const toolSketches = () => {
  const out = {};
  let d = createSketchDraft(blank());
  d.draw('slot', [[0, 0], [30, 10], [32, 4]]);
  out.slot = d.sketch;

  d = createSketchDraft(blank());
  d.draw('rectangle', [[0, 0], [40, 20]]);
  let s = d.sketch;
  out['fillet, two lines'] = ok(filletSketch(s, s.entities[0].id, s.entities[1].id, 5));

  d = createSketchDraft(blank());
  d.draw('arc', [[0, 0], [10, 8], [20, 0]]);
  s = d.sketch;
  const end = P(s, s.entities[0].e);
  d.draw('line', [end, [end[0] + 5, end[1] - 20]]);
  s = d.sketch;
  out['fillet, line and arc'] = ok(filletSketch(s, s.entities[0].id, s.entities[1].id, 2));

  d = createSketchDraft(blank());
  d.draw('line', [[0, 0], [20, 5]]);
  const L = d.sketch.entities[0].id;
  d.draw('arcTangent', [[20, 5], [30, 20]], false, true, { tangent: [20 / Math.hypot(20, 5), 5 / Math.hypot(20, 5)], tangentTo: L });
  const T = d.sketch.entities.at(-1).id;
  d.draw('arcTangent', [P(d.sketch, entityOf(d.sketch, T).e), [20, 26]], false, true, { tangent: forwardAtEnd(d.sketch, T), tangentTo: T });
  out['tangent arcs off a line and off an arc'] = d.sketch;

  // A Tangent Arc off the end of the upper-half arc, its end snapped On curve on that arc's circle: it carries on round it.
  d = createSketchDraft(blank());
  d.draw('arc', [[10, 0], [0, 10], [-10, 0]]);
  const U = d.sketch.entities[0].id;
  d.draw('arcTangent', [[-10, 0], [10 * Math.cos(-2), 10 * Math.sin(-2)]], false, true, { tangent: forwardAtEnd(d.sketch, U), tangentTo: U },
    (sk, made) => [{ spec: { type: 'coincident', points: [entityOf(sk, made[0]).e], entity: U }, quiet: true }]);
  out['tangent arc ending On curve on its own arc'] = d.sketch;

  // What the drawing inference stores: a line ending at its touch point on a circle, and a Center Point Arc starting at its
  // touch point on a circle (Tangent first, then the point-on-curve of the snap, as sketch-ui.js adds them).
  d = createSketchDraft(blank());
  d.draw('circle', [[0, -30], [5, -30]]);
  const K = d.sketch.entities[0].id;
  const a = [20, -20], c = [0, -30], beta = Math.acos(5 / dist(a, c)), w = Math.atan2(10, 20), t = [5 * Math.cos(w + beta), -30 + 5 * Math.sin(w + beta)];
  d.draw('line', [a, t], false, true, {}, (sk, made) => [{ spec: { type: 'tangent', entities: [K, made[0]] }, quiet: true },
    { spec: { type: 'coincident', points: [entityOf(sk, made[0]).b], entity: K }, quiet: true }]);
  d.draw('arcCenter', [[0, -15], [0, -25], [-10, -15]], false, true, {}, (sk, made) => [{ spec: { type: 'tangent', entities: [K, made[0]] }, quiet: true },
    { spec: { type: 'coincident', points: [entityOf(sk, made[0]).s], entity: K }, quiet: true }]);
  out['inferred line and Center Point Arc on a circle'] = d.sketch;
  return out;
};

test('old files: sketches the Slot, Fillet and Tangent Arc tools make, with or without On curve on a Tangent pair, solve to where they were saved', () => {
  const sketches = toolSketches();
  const pairs = (s) => s.constraints.filter((c) => c.type === 'tangent' && s.constraints.some((k) => k.type === 'coincident' && k.entity !== undefined && c.entities.includes(k.entity)
    && c.entities.some((id) => id !== k.entity && [entityOf(s, id).a, entityOf(s, id).b, entityOf(s, id).s, entityOf(s, id).e].includes(k.points[0]))));
  assert.equal(sketches.slot.constraints.filter((c) => c.type === 'tangent').length, 4);
  assert.equal(pairs(sketches['tangent arc ending On curve on its own arc']).length, 1, 'the snap kept its point-on-curve on the Tangent pair');
  assert.equal(pairs(sketches['inferred line and Center Point Arc on a circle']).length, 2);
  for (const [name, made] of Object.entries(sketches)) {
    const saved = JSON.parse(JSON.stringify(made));
    assert.ok(constraintResidual(saved) <= 1e-9, `${name}: saved solved`);
    const solved = ok(solveSketch(saved));
    sameCoords(solved, saved, 1e-9, name);
    assert.deepEqual(solved.constraints, saved.constraints, `${name}: constraints unchanged`);
    assert.ok(coords(solved).flat().every(Number.isFinite));
  }
});

// ---- A cusp is not inferred ------------------------------------------------------------------------------------------------
// A line that doubles back along an arc from its end (within the 3 degree snap of the reverse of the arc's tangent there) meets it
// in a cusp, a sharp point: Tangent is not inferred for it (sketch-infer.js smooth). A line carrying on the way the arc left the end
// is a smooth join and is. A Tangent the user adds at the cusp with the Tangent tool is kept and solved.
test('a line doubling back along an arc from its end infers no Tangent; one carrying on does; an explicit Tangent at the cusp is kept', () => {
  const RAD = Math.PI / 180, e = [10 * Math.cos(30 * RAD), 10 * Math.sin(30 * RAD)];
  const s0 = { ...blank(), points: [{ id: 'c', u: 0, v: 0 }, { id: 's', u: 10, v: 0 }, { id: 'e', u: e[0], v: e[1] }],
    entities: [{ id: 'a1', kind: 'arc', c: 'c', s: 's', e: 'e', ccw: true, construction: false }], next: 5 };
  const forward = forwardAtEnd(s0, 'a1'), turn = 2 * RAD;
  const turned = (v) => [v[0] * Math.cos(turn) - v[1] * Math.sin(turn), v[0] * Math.sin(turn) + v[1] * Math.cos(turn)];
  const sources = tangentSources(s0, e, { round: true });
  // Back the way the arc came, 2 degrees off: a cusp, nothing inferred (the slanted end is far from H / V).
  const back = turned([-forward[0], -forward[1]]);
  assert.equal(inferDirection(e, [e[0] + 20 * back[0], e[1] + 20 * back[1]], { tangents: sources }), null, 'no Tangent at the cusp');
  // On the way the arc left the end, 2 degrees off: a smooth join, snapped onto the tangent.
  const on = turned(forward);
  const r = inferDirection(e, [e[0] + 20 * on[0], e[1] + 20 * on[1]], { tangents: sources });
  assert.equal(r?.type, 'tangent');
  assert.ok(dot(sub(r.p, e), forward) > 0, 'the line carries on the way the arc went');
  // The line drawn back along the arc exactly, then made Tangent with the Tangent tool: kept, solved, nothing moves.
  const p = [e[0] - 20 * forward[0], e[1] - 20 * forward[1]];
  const draft = createSketchDraft(s0);
  draft.draw('line', [e, p], false, true, {}, () => []);
  const drawn = draft.sketch, line = drawn.entities.at(-1);
  assert.ok(!drawn.constraints.some((c) => c.type === 'tangent'), 'nothing inferred');
  const s = ok(addConstraint(drawn, { type: 'tangent', entities: ['a1', line.id] }));
  assert.ok(s.constraints.some((c) => c.type === 'tangent'), 'the explicit Tangent is kept');
  assert.ok(constraintResidual(s) <= 1e-9);
  sameCoords(s, drawn, 1e-9, 'nothing moves');
  const solved = ok(solveSketch(JSON.parse(JSON.stringify(s))));
  sameCoords(solved, s, 1e-9, 'a saved cusp solves to where it was');
});

// ---- The kind of touch a Tangent stores follows the solve ---------------------------------------------------------------
// A Tangent between two circles or arcs stores whether they touch inside (`internal`), chosen from the geometry when it is
// added. Where an end of one is held On curve on the other, tangency is written at that point and the solve decides inside
// or outside; the stored kind must be what it reached, or deleting the On curve leaves a Tangent the geometry does not
// satisfy (the sketch draft refuses it: "The sketch constraints are not satisfied by its geometry").
test('an arc held On curve and then made Tangent stores the kind of touch it was solved to; deleting the On curve keeps it', () => {
  // B starts at the top of A, (0, 10), with its centre (-3, 8) inside A's circle: nearer an inside touch by the distances,
  // but the solve moves it out to touch A from outside at the held point.
  for (const target of ['arc', 'circle']) {
    const s0 = heldArc(target, [0, 10], [-3, 8]);
    const on = { type: 'coincident', points: ['q'], entity: 'A' }, tangent = { type: 'tangent', entities: ['A', 'B'] };
    const s = ok(addConstraint(ok(addConstraint(s0, on)), tangent));
    checkHeld(s, true, `${target}: held and tangent`);
    assert.equal(s.constraints.find((c) => c.type === 'tangent').internal, undefined, `${target}: stored as touching outside`);
    const alone = without(s, idOf(s, 'coincident'));
    assert.ok(constraintResidual(alone) <= STORED, `${target}: Tangent alone holds as it is`);
    sameCoords(alone, s, 0, `${target}: deleting the On curve moves nothing`);
    const moved = ok(dragPoint(alone, 'c2', [P(alone, 'c2')[0] - 0.5, P(alone, 'c2')[1] + 0.5]));
    close(dist(P(moved, 'c1'), P(moved, 'c2')), radiusOf(moved, 'A') + radiusOf(moved, 'B'), STORED, `${target}: still touching outside after a drag`);
    // The other order, and an inside start, are unchanged: the kind stored is the one the geometry has.
    const inside = ok(addConstraint(ok(addConstraint(heldArc(target, [6, 8], [3, 4.5]), on)), tangent));
    assert.equal(inside.constraints.find((c) => c.type === 'tangent').internal, true, `${target}: inside stays inside`);
    assert.ok(constraintResidual(without(inside, idOf(inside, 'coincident'))) <= STORED);
  }
});

// ---- The stored kind follows the geometry while the pair is held ---------------------------------------------------------
// While an end is held On curve the Tangent's rows are written at that point and never read the stored kind, so a drag can
// carry the pair from touching outside to touching inside (or back) with every row still satisfied. The stored kind must
// follow, or deleting the On curve leaves the distance rule with the wrong kind and the draft refuses it. A Tangent that uses
// the distance rule keeps its stored kind: there the kind is the constraint.
// Arc A about the origin, radius 10; B starts at q = (6, 8) on A with its centre at (9, 12): touching A from outside.
// With B's centre at (3, 4) every row holds with q where it is, and B touches A from inside.
const ON_A = { type: 'coincident', points: ['q'], entity: 'A' }, TANGENT_AB = { type: 'tangent', entities: ['A', 'B'] };
const kindOf = (s) => s.constraints.find((c) => c.type === 'tangent').internal === true;
const heldPair = (target, order) => order.reduce((s, spec) => ok(addConstraint(s, spec)), heldArc(target, [6, 8], [9, 12]));
// Deleting the On curve in the draft must succeed and leave the Tangent satisfied, on the side the geometry has.
const letGo = (s, what) => {
  const draft = createSketchDraft(s);
  assert.doesNotThrow(() => draft.remove([idOf(s, 'coincident')]), `${what}: the On curve can be deleted`);
  const alone = draft.sketch;
  assert.equal(alone.constraints.some((c) => c.type === 'coincident'), false);
  assert.ok(constraintResidual(alone) <= STORED, `${what}: Tangent alone holds`);
  assert.equal(kindOf(alone), !outside(alone), `${what}: Tangent alone has the kind the geometry has`);
  return alone;
};

for (const target of ['arc', 'circle']) {
  for (const order of [[ON_A, TANGENT_AB], [TANGENT_AB, ON_A]]) {
    const name = `${target === 'arc' ? 'an arc' : 'a circle'}, ${order[0].type} first`;
    test(`held Tangent, ${name}: one drag from outside to inside stores inside; the On curve can then be deleted`, () => {
      const s0 = heldPair(target, order);
      assert.equal(kindOf(s0), false, 'starts touching outside');
      const s = ok(dragPoint(s0, 'c2', [3, 4]));
      checkHeld(s, false, 'dragged inside');
      assert.equal(kindOf(s), true, 'the Tangent now stores inside');
      assert.equal(kindOf(s0), false, 'the input sketch is not changed');
      const alone = letGo(s, 'inside');
      const moved = ok(dragPoint(alone, 'c2', [2.5, 3.5]));
      close(dist(P(moved, 'c1'), P(moved, 'c2')), Math.abs(radiusOf(moved, 'A') - radiusOf(moved, 'B')), STORED, 'still touching inside after a drag');
      // And back out again.
      const back = ok(dragPoint(s, 'c2', [9, 12]));
      checkHeld(back, true, 'dragged back outside');
      assert.equal(kindOf(back), false, 'the Tangent stores outside again');
      letGo(back, 'back outside');
    });

    test(`held Tangent, ${name}: small drag steps from outside to inside keep the stored kind with the geometry`, () => {
      // A fixed, so that B cannot back away from it (left free, A follows B's centre and the pair stays outside): q slides
      // round A with B's centre, and the touch turns from outside to inside where B's centre crosses A.
      let s = ok(addConstraint(heldPair(target, order), { type: 'fix', entity: 'A' }));
      // Thirteen steps from (9, 12) to (3, 4), none landing on A itself (where B would shrink to nothing).
      for (let k = 1; k <= 13; k++) {
        const t = k / 13;
        s = ok(dragPoint(s, 'c2', [9 - 6 * t, 12 - 8 * t]));
        assert.equal(kindOf(s), !outside(s), `step ${k}: stored kind follows the geometry`);
        letGo(s, `step ${k}`);
      }
      assert.equal(kindOf(s), true);
      assert.equal(outside(s), false);
    });
  }
}

test('held Tangent: a stale stored kind (a sketch saved before the kind was kept) is healed when the On curve is deleted', () => {
  for (const target of ['arc', 'circle']) {
    for (const inside of [true, false]) {
      // Solve the pair to the wanted kind, then write the opposite kind into a saved copy by hand, as an older build left it.
      let s = heldPair(target, [ON_A, TANGENT_AB]);
      if (inside) s = ok(dragPoint(s, 'c2', [3, 4]));
      const saved = JSON.parse(JSON.stringify(s));
      const t = saved.constraints.find((c) => c.type === 'tangent');
      if (inside) delete t.internal; else t.internal = true;
      assert.ok(constraintResidual(saved) <= STORED, `${target}: the held rows do not read the kind, so the stale file still opens solved`);
      const copy = JSON.parse(JSON.stringify(saved));
      const alone = letGo(saved, `${target}, stale ${inside ? 'outside' : 'inside'}`);
      assert.equal(kindOf(alone), inside);
      sameCoords(alone, saved, 0, `${target}: deleting the On curve moves nothing`);
      assert.deepEqual(saved, copy, `${target}: the sketch handed to the draft is not changed`);
      // A solve of the stale file stores the kind it has too.
      assert.equal(kindOf(ok(solveSketch(copy))), inside, `${target}: solveSketch heals the kind`);
      assert.deepEqual(saved, copy);
    }
  }
});

test('held Tangent: a stale stored kind is healed before a Modify tool drops the On curve (Extend)', () => {
  // A circle N of radius 10 about the origin; an arc A of radius 5 about (15, 0) from (15, 5) round to its end e = (10, 0),
  // held On N there and Tangent to N (they touch outside), with the kind stored as inside, as an older build left it; a line
  // M at u = 15 below A's centre. Extend from e carries A on round its circle to M and drops the On curve on the moved end,
  // so the Tangent then holds the stored kind on its own.
  const s0 = sketchOf({
    points: { o: [0, 0], ac: [15, 0], as: [15, 5], ae: [10, 0], m1: [15, -10], m2: [15, 2] },
    lines: { M: ['m1', 'm2'] }, circles: { N: ['o', 10] }, arcs: { A: ['ac', 'as', 'ae', true] },
    constraints: [{ type: 'coincident', points: ['ae'], entity: 'N' }, { type: 'tangent', entities: ['A', 'N'], internal: true }],
  });
  assert.ok(constraintResidual(s0) <= STORED, 'the held rows do not read the kind, so the stale sketch is solved');
  const copy = JSON.parse(JSON.stringify(s0));
  const r = extendSketch(s0, 'A', [10.5, -1]);
  assert.deepEqual(s0, copy, 'the sketch handed in is not changed');
  const s = ok(r);
  assert.deepEqual(P(s, 'ae'), [15, -5], 'extended round to M');
  assert.ok(!s.constraints.some((c) => c.type === 'coincident'), 'the On curve on the moved end is dropped');
  const t = s.constraints.find((c) => c.type === 'tangent');
  assert.equal(t.internal, undefined, 'the Tangent holds the kind the two touch with: outside');
  close(dist(P(s, 'ac'), P(s, 'o')), 15, STORED, 'still touching outside');
  assert.ok(constraintResidual(s) <= STORED);
});

test('held Tangent: Undo and Redo around a drag that flips the kind restore the kind with the geometry', () => {
  const draft = createSketchDraft(heldArc('arc', [6, 8], [9, 12]));
  assert.equal(draft.constrain(ON_A).ok, true);
  assert.equal(draft.constrain(TANGENT_AB).ok, true);
  assert.equal(kindOf(draft.sketch), false);
  assert.equal(draft.drag('c2', [3, 4]).ok, true);
  assert.equal(kindOf(draft.sketch), true);
  draft.undo();
  assert.equal(kindOf(draft.sketch), false, 'Undo: outside again');
  assert.equal(outside(draft.sketch), true);
  letGo(draft.sketch, 'after Undo');
  draft.redo();
  assert.equal(kindOf(draft.sketch), true, 'Redo: inside again');
  assert.equal(outside(draft.sketch), false);
  // Deleting the On curve in the draft itself, then Undo and Redo of the delete.
  draft.remove([idOf(draft.sketch, 'coincident')]);
  assert.equal(kindOf(draft.sketch), true);
  assert.ok(constraintResidual(draft.sketch) <= STORED);
  draft.undo();
  assert.equal(draft.sketch.constraints.some((c) => c.type === 'coincident'), true);
  draft.redo();
  assert.equal(draft.sketch.constraints.some((c) => c.type === 'coincident'), false);
  assert.ok(constraintResidual(draft.sketch) <= STORED);
});

test('a plain Tangent of two circles (the distance rule) keeps its stored kind through drags that bring them close', () => {
  // Outside: K1 about the origin, radius 10; K2 about (15, 0), radius 5. Inside: K2 about (5, 0), radius 5.
  for (const [name, c2, internal] of [['outside', [15, 0], false], ['inside', [5, 0], true]]) {
    let s = ok(addConstraint(sketchOf({ points: { c1: [0, 0], c2 }, circles: { K1: ['c1', 10], K2: ['c2', 5] } }), { type: 'tangent', entities: ['K1', 'K2'] }));
    assert.equal(s.constraints[0].internal === true, internal, `${name}: stored kind`);
    let dragged = 0;
    for (const target of [[8, 1], [4, 0.5], [1, 0.2], [-3, 2], [0.5, 0]]) {
      const r = dragPoint(s, 'c2', target);
      if (!r.ok) continue;
      s = r.sketch; dragged++;
      assert.equal(s.constraints[0].internal === true, internal, `${name}: kind kept with K2's centre dragged to ${target}`);
      const d = dist(P(s, 'c1'), P(s, 'c2')), r1 = entityOf(s, 'K1').r, r2 = entityOf(s, 'K2').r;
      close(d, internal ? Math.abs(r1 - r2) : r1 + r2, STORED, `${name}: the distance rule holds at ${target}`);
    }
    assert.ok(dragged >= 3, `${name}: the drags were made (${dragged})`);
  }
});
