// Tangent inference while drawing (sketch-infer.js): a line started on an arc's end or on a circle, a line ending On curve on a
// circle or arc, a circle or arc whose rim lands On curve, and a 3-Point Arc started on a curve's end. The snapped geometry is
// exactly tangent, so the solver has nothing to move; one Undo removes the entity and what it inferred.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  centerArcInference, curveTangent, EXACT_DEGREES, exactInference, exactTangents, INFER_DEGREES, inferArcThrough, inferDirection, inferLineTouch,
  inferredSpecs, inferRoundTouch, snapSpecs, tangentSources,
} from '../src/sketch-infer.js';
import { createSketchDraft } from '../src/sketch-draft.js';
import { addConstraint } from '../src/sketch-solver.js';
import { circumcircle, distance } from '../src/sketch-geometry.js';
import { coordinates, curveOf, emptySketch, entityOf, X_AXIS } from '../src/sketch-model.js';

const near = (a, b, t = 1e-9) => assert.ok(a.every((v, i) => Math.abs(v - b[i]) <= t), `${JSON.stringify(a)} != ${JSON.stringify(b)}`);
const RAD = Math.PI / 180;
const rot = (v, deg) => [v[0] * Math.cos(deg * RAD) - v[1] * Math.sin(deg * RAD), v[0] * Math.sin(deg * RAD) + v[1] * Math.cos(deg * RAD)];
const along = (a, dir, length, deg = 0) => { const d = rot(dir, deg); return [a[0] + d[0] * length, a[1] + d[1] * length]; };
const dot = (u, v) => u[0] * v[0] + u[1] * v[1];
const sub = (u, v) => [u[0] - v[0], u[1] - v[1]];
const unitOf = (v) => { const l = Math.hypot(...v); return [v[0] / l, v[1] / l]; };
// Is the straight line from `a` to `b` exactly tangent to the circle (centre, radius) at `b`?
const tangentAt = (a, b, centre, radius, t = 1e-9) => {
  assert.ok(Math.abs(distance(b, centre) - radius) <= t * Math.max(1, radius), `on the circle: ${distance(b, centre)} vs ${radius}`);
  assert.ok(Math.abs(dot(unitOf(sub(b, a)), unitOf(sub(b, centre)))) <= t, 'perpendicular to the radius');
};

const point = (id, u, v) => ({ id, u, v });
// A quarter arc about the origin from (10, 0) counter-clockwise to (0, 10); a reversed (clockwise) copy about (40, 0) from
// (40, 10) to (50, 0); a circle of radius 5 about (0, -30); a horizontal line from (20, -10) to (40, -10).
const base = () => ({
  ...emptySketch({ origin: 'XY' }),
  points: [point('p1', 0, 0), point('p2', 10, 0), point('p3', 0, 10), point('p4', 40, 0), point('p5', 40, 10), point('p6', 50, 0),
    point('p7', 0, -30), point('p8', 20, -10), point('p9', 40, -10)],
  entities: [
    { id: 'e1', kind: 'arc', c: 'p1', s: 'p2', e: 'p3', ccw: true, construction: false },
    { id: 'e2', kind: 'arc', c: 'p4', s: 'p5', e: 'p6', ccw: false, construction: false },
    { id: 'e3', kind: 'circle', c: 'p7', r: 5, construction: false },
    { id: 'e4', kind: 'line', a: 'p8', b: 'p9', construction: false },
  ],
  constraints: [],
  next: 20,
});
const geometry = (s, id) => ({ curve: id, geometry: curveOf(s, entityOf(s, id)) });

test('the tangent of a line, circle or arc at a point of it', () => {
  near(curveTangent({ kind: 'line', a: [0, 0], b: [3, 4] }, [1, 1]), [0.6, 0.8]);
  near(curveTangent({ kind: 'circle', c: [0, 0], r: 2 }, [2, 0]), [0, 1]);
  near(curveTangent({ kind: 'arc', c: [1, 1], s: [1, 3], e: [3, 1], ccw: false }, [1, 3]), [-1, 0]);
  assert.equal(curveTangent({ kind: 'circle', c: [0, 0], r: 2 }, [0, 0]), null, 'at the centre: no tangent');
  assert.equal(curveTangent({ kind: 'line', a: [1, 1], b: [1, 1] }, [1, 1]), null, 'zero-length line');
  assert.equal(curveTangent({ kind: 'ellipse', c: [0, 0], m: [2, 0], r: 1 }, [2, 0]), null, 'ellipses are not inferred');
});

test('tangent sources: both ends of an arc, a reversed arc, a circle or line under a snap, lines only when asked', () => {
  const s = base();
  const [start] = tangentSources(s, [10, 0]);
  assert.equal(start.curve, 'e1');
  assert.ok(Math.abs(Math.abs(start.dir[1]) - 1) < 1e-12 && Math.abs(start.dir[0]) < 1e-12, 'vertical at the start (10, 0)');
  const [end] = tangentSources(s, [0, 10]);
  assert.equal(end.curve, 'e1');
  assert.ok(Math.abs(Math.abs(end.dir[0]) - 1) < 1e-12, 'horizontal at the end (0, 10)');
  const [rs] = tangentSources(s, [40, 10]);
  assert.equal(rs.curve, 'e2', 'a reversed arc');
  assert.ok(Math.abs(rs.dir[1]) < 1e-12);
  const [re] = tangentSources(s, [50, 0]);
  assert.ok(Math.abs(re.dir[0]) < 1e-12, 'and its other end');
  assert.deepEqual(tangentSources(s, [5, 5]), [], 'not an end');
  const rim = tangentSources(s, [5, -30], { snap: { kind: 'quadrant', entity: 'e3', p: [5, -30] } });
  assert.deepEqual(rim.map((t) => t.curve), ['e3'], 'the circle a quadrant snap names');
  near(rim[0].dir.map(Math.abs), [0, 1]);
  assert.deepEqual(tangentSources(s, [20, -10]).map((t) => t.curve), ['e4'], 'a line ending there');
  assert.deepEqual(tangentSources(s, [20, -10], { round: true }), [], 'round only: a line is never tangent to a line');
  assert.deepEqual(tangentSources(s, [30, -10], { snap: { kind: 'curve', entity: 'e4' }, round: true }), []);
  assert.deepEqual(tangentSources(s, [NaN, 0]), []);
  assert.deepEqual(tangentSources(null, [0, 0]), []);
});

test('a line started on the end of an arc snaps onto its tangent within 3 degrees, the way the arc left it (not back over it)', () => {
  // A slanted arc end (horizontal or vertical ones would infer H / V first): an arc about the origin ending at 30 degrees.
  const e = [10 * Math.cos(30 * RAD), 10 * Math.sin(30 * RAD)];
  const arc = { ...emptySketch({ origin: 'XY' }), points: [point('c', 0, 0), point('s', 10, 0), point('e', ...e)],
    entities: [{ id: 'a1', kind: 'arc', c: 'c', s: 's', e: 'e', ccw: true, construction: false }], constraints: [], next: 5 };
  const sources = tangentSources(arc, e, { round: true });
  const t = sources[0].dir;
  for (const [deg, inside] of [[0, true], [2.9, true], [-2.99, true], [3.01, false], [-3.2, false], [180 + 2.5, false], [180, false], [180 - 3.5, false]]) {
    const r = inferDirection(e, along(e, t, 20, deg), { tangents: sources });
    if (!inside) { assert.equal(r, null, `${deg}° is outside`); continue; }
    assert.equal(r.type, 'tangent', `${deg}°`);
    assert.equal(r.curve, 'a1');
    tangentAt(r.p, e, [0, 0], 10);
  }
  assert.equal(INFER_DEGREES, 3);
  // The tolerance is the same option as for H / V.
  assert.equal(inferDirection(e, along(e, t, 20, 4), { tangents: sources, tolerance: 5 }).type, 'tangent');
  // Its start (10, 0) is the other end: tangent there is vertical. The arc leaves it going up, so a line straight down carries
  // on from it (Vertical and Tangent), and one straight up runs back over it (a cusp: Vertical only).
  assert.deepEqual(inferDirection([10, 0], [10.2, -9], { tangents: tangentSources(arc, [10, 0], { round: true }) }).also, [{ type: 'tangent', curve: 'a1' }]);
  assert.equal(inferDirection([10, 0], [10.2, 9], { tangents: tangentSources(arc, [10, 0], { round: true }) }).also, undefined);
});

test('competing inferences: the closer wins, a tie goes to H / V, and both are kept when both hold exactly', () => {
  // The arc ends where its tangent is 2 degrees off horizontal.
  const dir = [Math.cos(2 * RAD), Math.sin(2 * RAD)];
  const tangents = [{ curve: 'a1', dir }];
  const a = [0, 0];
  let r = inferDirection(a, along(a, [1, 0], 20, 0.5), { tangents });
  assert.equal(r.type, 'horizontal', '0.5° from H, 1.5° from T');
  assert.equal(r.also, undefined, 'T does not hold exactly: it is left out');
  r = inferDirection(a, along(a, [1, 0], 20, 1.5), { tangents });
  assert.equal(r.type, 'tangent', '1.5° from H, 0.5° from T');
  assert.equal(r.also, undefined);
  r = inferDirection(a, along(a, [1, 0], 20, 1), { tangents });
  assert.equal(r.type, 'horizontal', 'a tie goes to Horizontal');
  // An arc whose tangent there is exactly horizontal: Horizontal decides and Tangent holds too.
  r = inferDirection([0, 10], [20, 10.4], { tangents: [{ curve: 'e1', dir: [-1, 0] }] });
  assert.deepEqual([r.type, r.also], ['horizontal', [{ type: 'tangent', curve: 'e1' }]]);
  near(r.p, [20, 10]);
  // Tangent against Perpendicular (chained from a slanted line): closer wins too.
  const previous = [Math.cos(30 * RAD), Math.sin(30 * RAD)];
  const perpendicular = rot(previous, 90), tangent = rot(perpendicular, 2);
  r = inferDirection(a, along(a, perpendicular, 10, 0.5), { previous, tangents: [{ curve: 'a1', dir: tangent }] });
  assert.equal(r.type, 'perpendicular');
  r = inferDirection(a, along(a, perpendicular, 10, 1.6), { previous, tangents: [{ curve: 'a1', dir: tangent }] });
  assert.equal(r.type, 'tangent');
  r = inferDirection(a, along(a, perpendicular, 10, 0.2), { previous, tangents: [{ curve: 'a1', dir: perpendicular }] });
  assert.deepEqual([r.type, r.also], ['perpendicular', [{ type: 'tangent', curve: 'a1' }]], 'exactly both');
  // Horizontal still beats Perpendicular whatever is closer (as before); Tangent may still be kept when exact.
  assert.equal(inferDirection(a, [10, 0.2], { previous: [Math.cos(89 * RAD), Math.sin(89 * RAD)] }).type, 'horizontal');
});

test('a line ending On curve near the tangent point moves exactly onto it; beyond 3 degrees, or from inside, nothing', () => {
  const s = base();
  const circle = geometry(s, 'e3');
  const a = [20, -20], c = [0, -30], r = 5;
  // The exact touch points from `a`.
  const D = distance(a, c), beta = Math.acos(r / D), w = Math.atan2(a[1] - c[1], a[0] - c[0]);
  for (const k of [1, -1]) {
    const touch = [c[0] + r * Math.cos(w + k * beta), c[1] + r * Math.sin(w + k * beta)];
    // A point on the circle a little round from the touch point, as the On curve snap would give.
    for (const [shift, inside] of [[0, true], [0.03, true], [-0.03, true], [0.2, false]]) {
      const q = [c[0] + r * Math.cos(w + k * beta + shift), c[1] + r * Math.sin(w + k * beta + shift)];
      const got = inferLineTouch(a, q, circle);
      const off = Math.acos(Math.min(1, Math.abs(dot(unitOf(sub(q, a)), unitOf(sub(q, c)))))) / RAD;
      assert.equal(Boolean(got), inside && 90 - off <= 3, `shift ${shift}`);
      if (!got) continue;
      near(got.p, touch, 1e-12);
      tangentAt(a, got.p, c, r);
      assert.deepEqual([got.type, got.curve], ['tangent', 'e3']);
    }
  }
  // The tolerance boundary, measured as the angle between the line and the circle's tangent at the snapped point.
  const at = (deg) => {
    // Find the point of the circle where the line from `a` makes `deg` with the tangent (bisection along the near side).
    let lo = 0, hi = 0.5;
    const angle = (x) => { const q = [c[0] + r * Math.cos(w + beta - x), c[1] + r * Math.sin(w + beta - x)]; return { q, deg: 90 - Math.acos(Math.min(1, Math.abs(dot(unitOf(sub(q, a)), unitOf(sub(q, c)))))) / RAD }; };
    for (let i = 0; i < 80; i += 1) { const mid = (lo + hi) / 2; if (angle(mid).deg < deg) lo = mid; else hi = mid; }
    return angle(lo).q;
  };
  assert.ok(inferLineTouch(a, at(2.99), circle), 'just inside 3°');
  assert.equal(inferLineTouch(a, at(3.01), circle), null, 'just outside 3°');
  assert.equal(inferLineTouch([0, -32], [5, -30], circle), null, 'from inside the circle');
  assert.equal(inferLineTouch([5, -30], [5, -30], circle), null, 'zero length');
  assert.equal(inferLineTouch([0, -25], [0.0001, -25], circle), null, 'from a point on the circle');
  assert.equal(inferLineTouch(a, [5, -30], geometry(s, 'e4')), null, 'a line has no touch point');
});

test('a line touching an arc: within its sweep only, for both senses of arc', () => {
  const s = base();
  // From (-10, 20) the quarter arc e1 (first quadrant) is touched at (0, 10)'s neighbourhood only on its upper side.
  const a = [20, 20];
  const arc = geometry(s, 'e1');
  const D = Math.hypot(20, 20), beta = Math.acos(10 / D), w = Math.PI / 4;
  const touches = [w + beta, w - beta].map((x) => [10 * Math.cos(x), 10 * Math.sin(x)]);
  // Both touch points lie outside the first quadrant? w ± beta = 45° ± 69.3°: 114.3° and -24.3°, both outside the sweep.
  for (const t of touches) assert.equal(inferLineTouch(a, t, arc), null, 'off the arc');
  // From (20, 2) the lower touch point is within the sweep.
  const b = [20, 2];
  const Db = Math.hypot(20, 2), bb = Math.acos(10 / Db), wb = Math.atan2(2, 20);
  const inside = [10 * Math.cos(wb + bb), 10 * Math.sin(wb + bb)];
  const got = inferLineTouch(b, inside, arc);
  tangentAt(b, got.p, [0, 0], 10);
  // The reversed arc e2 about (40, 0) from (40, 10) clockwise to (50, 0): from (60, 2) it is touched at about 66 degrees.
  const rev = geometry(s, 'e2');
  const from = [60, 2], Dr = Math.hypot(20, 2), br = Math.acos(10 / Dr), wr = Math.atan2(2, 20);
  const t2 = [40 + 10 * Math.cos(wr + br), 10 * Math.sin(wr + br)];
  const r2 = inferLineTouch(from, [40 + 10 * Math.cos(wr + br + 0.01), 10 * Math.sin(wr + br + 0.01)], rev);
  assert.ok(r2, 'on the reversed arc');
  near(r2.p, t2, 1e-12);
  tangentAt(from, r2.p, [40, 0], 10);
  // Its other touch point (about -54 degrees) is off its sweep.
  assert.equal(inferLineTouch(from, [40 + 10 * Math.cos(wr - br), 10 * Math.sin(wr - br)], rev), null);
});

test('a circle or arc whose rim lands On curve near tangent moves to the exact touch point', () => {
  const s = base();
  // Rim on the horizontal line e4 (y = -10, x 20..40) from a centre at (30, -2): the touch point is the foot (30, -10).
  const line = geometry(s, 'e4');
  const c = [30, -2];
  for (const [deg, inside] of [[0, true], [2.9, true], [-2.9, true], [3.1, false]]) {
    const q = [30 + 8 * Math.tan(deg * RAD), -10];
    const got = inferRoundTouch(c, q, line);
    assert.equal(Boolean(got), inside, `${deg}°`);
    if (got) { near(got.p, [30, -10], 1e-12); assert.equal(got.curve, 'e4'); }
  }
  assert.equal(inferRoundTouch([50, -2], [39.9, -10], line), null, 'the foot lies past the end of the line');
  assert.equal(inferRoundTouch([30, -10], [30.0001, -10], line), null, 'a centre on the line: zero radius');
  // Rim on the circle e3 (radius 5 about (0, -30)): outside (external) and inside (internal) touches.
  const circle = geometry(s, 'e3');
  let got = inferRoundTouch([0, -15], [0.1, -25], circle);
  near(got.p, [0, -25], 1e-12);
  got = inferRoundTouch([0, -31], [0.05, -25], circle);
  near(got.p, [0, -25], 1e-12, 'a circle inside touching from within');
  got = inferRoundTouch([0, -15], [0, -35], circle);
  near(got.p, [0, -35], 1e-12, 'the far side: a circle enclosing it');
  assert.equal(inferRoundTouch([0, -15], [5, -30], circle), null, '90° off');
  assert.equal(inferRoundTouch([0, -30], [5, -30], circle), null, 'concentric');
  // An arc: within its sweep only.
  const arc = geometry(s, 'e1');
  got = inferRoundTouch([20, 20], [7.08, 7.06], arc);
  near(got.p, [10 * Math.SQRT1_2, 10 * Math.SQRT1_2], 1e-12);
  assert.equal(inferRoundTouch([-20, -20], [-7.07, -7.07], arc), null, 'the touch point is not on the arc');
});

test('a 3-Point Arc started on a line end snaps its end onto the circle tangent there, through the middle click', () => {
  const s = base();
  const sources = tangentSources(s, [40, -10]);
  assert.deepEqual(sources.map((t) => t.curve), ['e4']);
  const start = [40, -10], m = [45, -8.5];
  // The exact tangent circle through `m`: centre (40, -10 + k) with k = |m - s|^2 / (2 (m - s).n).
  const k = (25 + 2.25) / (2 * 1.5), centre = [40, -10 + k];
  for (const deg of [0, 2.5, -2.5, 2.95, 3.05, 3.5, -3.5]) {
    // Choose the end so that the 3-point arc's tangent at the start is `deg` off the line.
    const c2 = [40 + k * Math.sin(deg * RAD), -10 + k * Math.cos(deg * RAD)];
    // The end: where the circle about c2 through the start (and so tangent `deg` off the line) passes through `m`'s
    // neighbourhood does not matter; the arc through start, m and p has its own tangent, measured here.
    const radius = distance(c2, start);
    const p = [c2[0] + radius * Math.cos(-10 * RAD), c2[1] + radius * Math.sin(-10 * RAD)];
    const real = circumcircle(start, m, p);
    const off = Math.acos(Math.min(1, Math.abs(unitOf(sub(start, real.center))[1]))) / RAD;
    const got = inferArcThrough(start, m, p, sources);
    assert.equal(Boolean(got), off <= 3, `${deg}° (${off.toFixed(2)}°)`);
    if (!got) continue;
    const c3 = circumcircle(start, m, got.p);
    near(c3.center, centre, 1e-9);
    assert.ok(Math.abs(c3.center[0] - start[0]) < 1e-9, 'exactly tangent: the centre is straight above the start');
    assert.deepEqual([got.type, got.curve], ['tangent', 'e4']);
  }
  assert.equal(inferArcThrough(start, [45, -10], [50, -5], sources), null, 'the middle click on the tangent line itself');
  assert.equal(inferArcThrough(start, m, m, sources), null, 'collinear: no circle');
  assert.equal(inferArcThrough(start, m, [50, -5], []), null, 'nothing to be tangent to');
});

test('exact tangencies of a click that cannot move, and the specs an inference makes', () => {
  const sources = [{ curve: 'e1', dir: [1, 0] }, { curve: 'e2', dir: [0, 1] }];
  assert.deepEqual(exactTangents([-3, 0], sources), [{ type: 'tangent', curve: 'e1' }]);
  assert.deepEqual(exactTangents([1, Math.tan(EXACT_DEGREES * 0.5 * RAD)], sources).length, 1);
  assert.deepEqual(exactTangents([1, Math.tan(1e-4 * RAD)], sources), [], 'a ten-thousandth of a degree is not exact');
  assert.deepEqual(exactTangents([0, 0], sources), []);
  assert.equal(exactInference([1, 2], []), null);
  assert.deepEqual(exactInference([1, 2], [{ type: 'tangent', curve: 'e1', p: [9, 9] }, { type: 'tangent', curve: 'e1' }, { type: 'horizontal' }]),
    { type: 'tangent', curve: 'e1', p: [1, 2], also: [{ type: 'horizontal' }] });
  assert.deepEqual(inferredSpecs({ type: 'tangent', curve: 'e1', also: [{ type: 'horizontal' }] }, 'e9'),
    [{ type: 'tangent', entities: ['e1', 'e9'] }, { type: 'horizontal', line: 'e9' }]);
  assert.deepEqual(inferredSpecs({ type: 'perpendicular', previousLine: 'e2', also: [{ type: 'tangent', curve: 'e1' }] }, 'e9'),
    [{ type: 'perpendicular', lines: ['e2', 'e9'] }, { type: 'tangent', entities: ['e1', 'e9'] }]);
  assert.deepEqual(inferredSpecs({ type: 'tangent', curve: 'e9' }, 'e9'), [], 'never to itself');
  assert.deepEqual(inferredSpecs(null, 'e9'), []);
  assert.deepEqual(inferredSpecs({ type: 'tangent', curve: 'e1' }, null), []);
});

// Draws through the draft as sketch-ui.js does: the entity with its inferred constraints (quiet), in one Undo step.
function drawWith(draft, tool, positions, infers, snaps = []) {
  return draft.draw(tool, positions, false, true, {}, (s, made) => {
    const target = made.find((id) => ['line', 'circle', 'arc'].includes(entityOf(s, id)?.kind));
    const list = infers.flatMap((inf) => inferredSpecs(inf, target)).map((spec) => ({ spec, quiet: true }));
    for (const [i, snap] of snaps) {
      const id = s.points.find((q) => made.some((e) => Object.values(entityOf(s, e)).includes(q.id)) && distance([q.u, q.v], positions[i]) < 1e-7)?.id;
      for (const spec of snapSpecs(snap, id)) list.push({ spec, quiet: true });
    }
    return list;
  });
}
const coords = (s) => s.points.map((p) => [p.id, p.u, p.v]);

test('a line drawn off an arc end takes Tangent; nothing moves; one Undo removes both', () => {
  const draft = createSketchDraft(base());
  const before = draft.sketch;
  const a = [10, 0];
  // e1 leaves (10, 0) going up: a line down from there carries on from it.
  const r = inferDirection(a, [10.3, -15], { tangents: tangentSources(before, a, { round: true }) });
  assert.equal(r.type, 'vertical', 'the start tangent of e1 at (10, 0) is vertical: Vertical decides');
  assert.deepEqual(r.also, [{ type: 'tangent', curve: 'e1' }]);
  const placed = drawWith(draft, 'line', [a, r.p], [r]);
  assert.equal(placed.added.length, 2, 'Vertical and Tangent');
  const s = draft.sketch;
  const line = s.entities.at(-1);
  assert.equal(line.a, 'p2', 'the line starts on the arc end itself');
  assert.ok(s.constraints.some((c) => c.type === 'tangent' && c.entities.includes('e1') && c.entities.includes(line.id)));
  // Nothing moved: the existing points are where they were and the new end where it was snapped.
  assert.deepEqual(coords(s).slice(0, before.points.length), coords(before));
  near(coordinates(s, line.b), r.p, 1e-9);
  draft.undo();
  assert.deepEqual(draft.sketch, before, 'one Undo');
});

test('a line ending tangent on a circle takes Tangent and point-on-curve; a 3-Point Arc off a line end takes Tangent', () => {
  const draft = createSketchDraft(base());
  const before = draft.sketch;
  const a = [20, -20];
  const circle = geometry(before, 'e3');
  const D = distance(a, [0, -30]), beta = Math.acos(5 / D), w = Math.atan2(10, 20);
  const q = [5 * Math.cos(w + beta + 0.02), -30 + 5 * Math.sin(w + beta + 0.02)];
  const t = inferLineTouch(a, q, circle);
  const placed = drawWith(draft, 'line', [a, t.p], [t], [[1, { kind: 'curve', entity: 'e3' }]]);
  assert.equal(placed.added.length, 2);
  let s = draft.sketch;
  const line = s.entities.at(-1);
  assert.deepEqual(s.constraints.map((c) => c.type), ['tangent', 'coincident']);
  near(coordinates(s, line.b), t.p, 1e-9, 'stored to 1e-9');
  tangentAt(coordinates(s, line.a), coordinates(s, line.b), [0, -30], 5);
  draft.undo();
  assert.deepEqual(draft.sketch, before);
  // 3-Point Arc from the end (40, -10) of the line e4.
  const sources = tangentSources(before, [40, -10]);
  const arc = inferArcThrough([40, -10], [45, -8.5], [49, -3], sources);
  assert.ok(arc);
  drawWith(draft, 'arc', [[40, -10], [45, -8.5], arc.p], [arc]);
  s = draft.sketch;
  const made = s.entities.at(-1);
  assert.equal(made.s, 'p9', 'it starts on the line end');
  assert.ok(s.constraints.some((c) => c.type === 'tangent' && c.entities.join() === `e4,${made.id}`));
  assert.ok(Math.abs(coordinates(s, made.c)[0] - 40) < 1e-9, 'its centre straight above the start: tangent');
  assert.deepEqual(coords(s).slice(0, before.points.length), coords(before), 'nothing existing moved');
  draft.undo();
  assert.deepEqual(draft.sketch, before);
});

test('a circle touching a line and a Center Point Arc touching a circle take Tangent', () => {
  const draft = createSketchDraft(base());
  const before = draft.sketch;
  const t = inferRoundTouch([30, -2], [30.2, -10], geometry(before, 'e4'));
  drawWith(draft, 'circle', [[30, -2], t.p], [t]);
  let s = draft.sketch;
  const circle = s.entities.at(-1);
  assert.equal(circle.kind, 'circle');
  assert.ok(Math.abs(circle.r - 8) < 1e-12, 'radius to the foot of the perpendicular');
  assert.deepEqual(s.constraints.map((c) => c.type), ['tangent']);
  // A Center Point Arc about (0, -15) starting on top of the circle e3: external tangency, and the start held on the circle.
  const u = inferRoundTouch([0, -15], [0.1, -25], geometry(s, 'e3'));
  drawWith(draft, 'arcCenter', [[0, -15], u.p, [-10, -15]], [u], [[1, { kind: 'curve', entity: 'e3' }]]);
  s = draft.sketch;
  const arc = s.entities.at(-1);
  assert.equal(arc.kind, 'arc');
  const tangent = s.constraints.find((c) => c.type === 'tangent' && c.entities.includes(arc.id));
  assert.ok(tangent, 'Tangent to the circle');
  assert.equal(tangent.internal, undefined, 'outside it');
  assert.ok(s.constraints.some((c) => c.type === 'coincident' && c.entity === 'e3'));
  near(coordinates(s, arc.s), [0, -25], 1e-9);
  draft.undo(); draft.undo();
  assert.deepEqual(draft.sketch, before);
});

test('an inferred Tangent that over-constrains or conflicts with a typed dimension is left out silently', () => {
  // Over-constrained: the arc is fixed and the line's far end lies on a fixed point of the sketch already tangent.
  const s0 = base();
  const fixed = addConstraint(s0, { type: 'fix', entity: 'e1' }).sketch;
  fixed.points.push(point('p15', -20, 10));
  fixed.entities.push({ id: 'e15', kind: 'point', p: 'p15', construction: false });
  const draft = createSketchDraft(addConstraint(fixed, { type: 'fix', points: ['p15'] }).sketch);
  const r = drawWith(draft, 'line', [[0, 10], [-20, 10]], [{ type: 'tangent', curve: 'e1', also: [{ type: 'horizontal' }] }]);
  assert.equal(r.added.length, 0, 'both are implied by the fixed geometry: left out');
  assert.deepEqual(r.notes, []);
  // A typed angle dimension (added first, as sketch-ui.js does) that the tangent would contradict: the tangent goes.
  const d2 = createSketchDraft(addConstraint(base(), { type: 'fix', entity: 'e1' }).sketch);
  const e = [0, 10], end = along(e, [-1, 0], 20, 10);
  const typed = d2.draw('line', [e, end], false, true, {}, (s, made) => [
    { spec: { type: 'angle', lines: [X_AXIS, made[0]], value: 170 }, quiet: false, key: 'angle' },
    ...inferredSpecs({ type: 'tangent', curve: 'e1' }, made[0]).map((spec) => ({ spec, quiet: true })),
  ]);
  const kinds = d2.sketch.constraints.map((c) => c.type);
  assert.ok(kinds.includes('angle'), 'the typed dimension stays');
  assert.equal(kinds.includes('tangent'), false, 'the conflicting tangent is left out');
  assert.deepEqual(typed.notes, [], 'quietly');
});

test('solver: a curve end held On curve can be made tangent there, in either order, and nothing moves', () => {
  // A line from (20, -20) to its exact touch point on the circle e3, and an arc ending on the line e4 where it touches it.
  const s0 = base();
  const a = [20, -20], c = [0, -30], D = distance(a, c), beta = Math.acos(5 / D), w = Math.atan2(10, 20);
  const t = [c[0] + 5 * Math.cos(w + beta), c[1] + 5 * Math.sin(w + beta)].map((v) => Math.round(v * 1e9) / 1e9);
  s0.points.push(point('p20', ...a), point('p21', ...t), point('p22', 30, -4), point('p23', 30, -10), point('p24', 24, -4));
  s0.entities.push({ id: 'e20', kind: 'line', a: 'p20', b: 'p21', construction: false });
  s0.entities.push({ id: 'e21', kind: 'arc', c: 'p22', s: 'p23', e: 'p24', ccw: false, construction: false });
  s0.next = 30;
  for (const [curve, other, end] of [['e3', 'e20', 'p21'], ['e4', 'e21', 'p23']]) {
    const on = { type: 'coincident', points: [end], entity: curve }, tangent = { type: 'tangent', entities: [curve, other] };
    for (const order of [[on, tangent], [tangent, on]]) {
      let s = s0;
      for (const spec of order) { const r = addConstraint(s, spec); assert.ok(r.ok, `${spec.type} after ${order[0].type}: ${r.error}`); s = r.sketch; }
      for (const p of s0.points) near(coordinates(s, p.id), [p.u, p.v], 1e-8);
    }
  }
  // Where the touch cannot happen (everything fixed, the arc's centre not over its end on the line), it is still a conflict.
  let fixed = structuredClone(s0);
  fixed.points.find((p) => p.id === 'p22').u = 31;
  fixed.points.find((p) => p.id === 'p24').u = 31 - Math.sqrt(36 + 1);
  for (const spec of [{ type: 'fix', entity: 'e21' }, { type: 'fix', entity: 'e4' }, { type: 'coincident', points: ['p23'], entity: 'e4' }]) {
    const r = addConstraint(fixed, spec);
    if (r.ok) fixed = r.sketch;
  }
  const refused = addConstraint(fixed, { type: 'tangent', entities: ['e4', 'e21'] });
  assert.equal(refused.ok, false);
  assert.equal(refused.code, 'conflict');
});

test('degenerate clicks infer nothing', () => {
  const s = base();
  assert.equal(inferRoundTouch([30, -2], [30, -2], geometry(s, 'e4')), null, 'rim on the centre');
  assert.equal(inferRoundTouch([NaN, 0], [30, -10], geometry(s, 'e4')), null);
  assert.equal(inferLineTouch([20, -20], [5, -30], { curve: 'e3', geometry: { kind: 'circle', c: [0, -30], r: 0 } }), null, 'zero radius');
  assert.equal(inferDirection([10, 0], [10, 0], { tangents: tangentSources(s, [10, 0], { round: true }) }), null, 'no direction yet');
  assert.equal(inferArcThrough([0, 0], [0, 0], [1, 1], [{ curve: 'e4', dir: [1, 0] }]), null, 'the middle click on the start');
});

test('a cusp is never inferred: clockwise arcs, line ends, a line ending on an arc end, a 3-Point Arc and exact clicks', () => {
  const s = base();
  // e2 runs clockwise from (40, 10) to (50, 0): it leaves (50, 0) going down and (40, 10) going left (its start, travelled right).
  const [end] = tangentSources(s, [50, 0], { round: true });
  near(end.out, [0, -1]);
  assert.equal(inferDirection([50, 0], [50.3, -12], { tangents: [end] }).also?.[0]?.type, 'tangent', 'down carries on');
  assert.equal(inferDirection([50, 0], [50.3, 12], { tangents: [end] }).also, undefined, 'up runs back over it');
  const [start] = tangentSources(s, [40, 10], { round: true });
  near(start.out, [-1, 0]);
  // A line's end (lines are tangent sources for arcs, not for lines): e4 leaves (40, -10) going right (+x).
  const [lineEnd] = tangentSources(s, [40, -10]);
  near(lineEnd.out, [1, 0]);
  assert.deepEqual(exactTangents([1, 0], [lineEnd], { into: true }), [{ type: 'tangent', curve: 'e4' }]);
  assert.deepEqual(exactTangents([-1, 0], [lineEnd], { into: true }), [], 'back over the line');
  assert.deepEqual(exactTangents([-1, 0], [lineEnd]), [{ type: 'tangent', curve: 'e4' }], 'unoriented (a circle rim): either way');
  // A line ending on the start (10, 0) of e1, which leaves it going up: arriving from below carries on into the arc (its direction
  // into the line, from the joint, is down); arriving from above doubles back.
  const ends = tangentSources(s, [10, 0], { round: true });
  assert.deepEqual(exactTangents([0, -1], ends, { into: true }), [{ type: 'tangent', curve: 'e1' }]);
  assert.deepEqual(exactTangents([0, 1], ends, { into: true }), []);
  // A 3-Point Arc from e1's end (0, 10), which e1 leaves going left (-x), near the radius-50 circle tangent there (centre (0, -40)):
  // one carrying on to the left is Tangent, its mirror image turning back over e1 (to the right) is not.
  const R50 = (x) => -40 + Math.sqrt(2500 - x * x);
  const from = tangentSources(s, [0, 10]);
  near(from[0].out, [-1, 0]);
  const on = inferArcThrough([0, 10], [-5, R50(5)], [-10, R50(10) + 0.3], from);
  assert.equal(on?.type, 'tangent');
  assert.ok(Math.abs(circumcircle([0, 10], [-5, R50(5)], on.p).center[0]) < 1e-9, 'its centre on the normal at the start');
  assert.equal(inferArcThrough([0, 10], [5, R50(5)], [10, R50(10) + 0.3], from), null, 'back over e1: a cusp');
  // On a curve's middle (an On curve snap) either way is smooth.
  const middle = tangentSources(s, [5, -30], { snap: { kind: 'quadrant', entity: 'e3' } });
  assert.equal(middle[0].out, undefined);
  for (const p of [[5, -10], [5, -50]]) assert.equal(inferDirection([5, -30], [p[0] + 0.1, p[1]], { tangents: middle }).also?.[0]?.curve, 'e3');
});

test('arc tangency uses the final winding, including a middle click beyond a half turn', () => {
  const sketch = base(), start = [0, 10], sources = tangentSources(sketch, start);
  // Starting at the top of a circle and going left, the rightmost point comes after 270 degrees.
  assert.equal(inferArcThrough(start, [50, -40], [30, 0], sources)?.type, 'tangent');
  assert.equal(inferArcThrough(start, [-50, -40], [-30, 0], sources), null);
  const arc = { kind: 'arc', c: [0, -40], s: start, e: [30, 0], ccw: true };
  const proposal = { type: 'tangent', p: start, curve: 'e1' };
  assert.equal(centerArcInference(sketch, arc, proposal)?.curve, 'e1');
  assert.equal(centerArcInference(sketch, { ...arc, ccw: false }, proposal), null);
});
