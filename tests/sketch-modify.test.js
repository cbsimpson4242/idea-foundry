import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createSketchDraft } from '../src/sketch-draft.js';
import { coordinates, emptySketch, entityOf, entityPointIds } from '../src/sketch-model.js';
import { analyzeSketch } from '../src/sketch-profiles.js';
import { addConstraint, dragPoint, setDimension } from '../src/sketch-solver.js';
import { createSketchPattern } from '../src/sketch-patterns.js';
import { breakSketch, chamferSketch, extendSketch, filletGeometry, filletSketch, mirrorSketch, moveSketch, offsetSide, offsetSketch, trimPreview, trimSketch } from '../src/sketch-modify.js';
import { near, rectangle, sketchOf } from './sketch-fixtures.js';

const xy = (s, id) => coordinates(s, id).map((v) => Math.round(v * 1e9) / 1e9 + 0);
const ends = (s, id) => { const e = entityOf(s, id); return (e.kind === 'line' ? [e.a, e.b] : [e.s, e.e]).map((p) => xy(s, p)); };
const okay = (r) => { assert.equal(r.ok, true, r.error); consistent(r.sketch); return r.sketch; };
// Nothing may refer to removed geometry.
function consistent(s) {
  const ids = new Set([...s.points.map((p) => p.id), ...s.entities.map((e) => e.id)]);
  for (const e of s.entities) for (const p of entityPointIds(e)) assert.ok(ids.has(p), `${e.id} uses missing ${p}`);
  for (const c of s.constraints) for (const id of [c.line, c.entity, ...(c.lines ?? []), ...(c.entities ?? []), ...(c.points ?? [])].filter(Boolean)) assert.ok(ids.has(id), `${c.id} refers to missing ${id}`);
  const used = new Set(s.entities.flatMap(entityPointIds));
  assert.ok(s.points.every((p) => used.has(p.id)), 'no orphan points');
}
const area = (s) => { const a = analyzeSketch(s); assert.equal(a.error, null, a.error); return a.profiles.map((p) => p.area).sort((x, y) => x - y); };
const cross = () => sketchOf({ points: { a: [0, 0], b: [20, 0], c: [5, -5], d: [5, 5], e: [15, -5], f: [15, 5] }, lines: { e1: ['a', 'b'], e2: ['c', 'd'], e3: ['e', 'f'] } });

test('trim removes the picked span up to the nearest intersections, with exact new ends', () => {
  const s = cross();
  assert.deepEqual(ends(okay(trimSketch(s, 'e1', [2, 0])), 'e1'), [[5, 0], [20, 0]]);
  assert.deepEqual(ends(okay(trimSketch(s, 'e1', [18, 0])), 'e1'), [[0, 0], [15, 0]]);
  const middle = okay(trimSketch(s, 'e1', [10, 0]));
  const pieces = middle.entities.filter((e) => e.kind === 'line' && (e.id === 'e1' || !['e2', 'e3'].includes(e.id)));
  assert.deepEqual(pieces.map((e) => ends(middle, e.id)).sort(), [[[0, 0], [5, 0]], [[15, 0], [20, 0]]]);
  const preview = trimPreview(s, 'e1', [10, 0]);
  assert.deepEqual([preview.curve.a, preview.curve.b], [[5, 0], [15, 0]]);
  // Nothing crosses e2 except e1: trimming its end removes up to the crossing; a lone curve is deleted.
  const lone = sketchOf({ points: { a: [0, 0], b: [10, 0] }, lines: { e1: ['a', 'b'] } });
  const gone = trimSketch(lone, 'e1', [5, 0]);
  assert.equal(gone.ok, true); assert.equal(gone.sketch.entities.length, 0); assert.match(gone.notes.join(), /deleted/);
});

test('trim keeps direction constraints on every piece and drops lengths, with a note', () => {
  let s = cross();
  s = addConstraint(s, { type: 'horizontal', line: 'e1' }).sketch;
  s = addConstraint(s, { type: 'length', line: 'e1', value: 20 }).sketch;
  const r = trimSketch(s, 'e1', [10, 0]);
  const t = okay(r);
  assert.equal(t.constraints.filter((c) => c.type === 'horizontal').length, 2, 'both pieces stay horizontal');
  assert.equal(t.constraints.some((c) => c.type === 'length'), false);
  assert.match(r.notes.join(' '), /length dimension/);
});

test('trimming a circle leaves the exact complementary arc; a diameter becomes a radius', () => {
  let s = sketchOf({ points: { c: [0, 0], a: [-20, 0], b: [20, 0] }, circles: { k: ['c', 10] }, lines: { l: ['a', 'b'] } });
  s = addConstraint(s, { type: 'diameter', entity: 'k', value: 20 }).sketch;
  const t = okay(trimSketch(s, 'k', [0, 10]));
  const arc = entityOf(t, 'k');
  assert.equal(arc.kind, 'arc');
  assert.deepEqual([xy(t, arc.s), xy(t, arc.e), arc.ccw], [[-10, 0], [10, 0], true]);
  assert.deepEqual(t.constraints.map((c) => [c.type, c.value]), [['radius', 10]]);
  assert.equal(area(t).length, 1, 'the lower half disc is the only region');
  near(assert, area(t)[0], 50 * Math.PI, 1e-12);
});

test('trim on a T junction connects to the existing end point', () => {
  const s = rectangle(20, 10);
  s.points.push({ id: 'x', u: 10, v: 0 }, { id: 'y', u: 10, v: 10 });
  s.entities.push({ id: 'm', kind: 'line', a: 'x', b: 'y', construction: false });
  const t = okay(trimSketch(s, 'e1', [15, 0]));
  assert.deepEqual(ends(t, 'e1'), [[0, 0], [10, 0]]);
  assert.equal(entityOf(t, 'e1').b, 'x', 'reuses the T point');
  assert.deepEqual(area(t), [100]);
});

test('break splits at the nearest intersections; the pieces share their end points', () => {
  const t = okay(breakSketch(cross(), 'e1', [10, 0]));
  const pieces = t.entities.filter((e) => !['e2', 'e3'].includes(e.id));
  assert.deepEqual(pieces.map((e) => ends(t, e.id)), [[[0, 0], [5, 0]], [[5, 0], [15, 0]], [[15, 0], [20, 0]]]);
  assert.equal(pieces[0].b, pieces[1].a); assert.equal(pieces[1].b, pieces[2].a);
  assert.match(breakSketch(sketchOf({ points: { a: [0, 0], b: [1, 0] }, lines: { e1: ['a', 'b'] } }), 'e1', [0.5, 0]).error, /nothing crosses/);
  const circle = okay(breakSketch(sketchOf({ points: { c: [0, 0], a: [-20, 0], b: [20, 0] }, circles: { k: ['c', 10] }, lines: { l: ['a', 'b'] } }), 'k', [0, 10]));
  assert.equal(circle.entities.filter((e) => e.kind === 'arc').length, 2);
  assert.equal(circle.constraints.filter((c) => c.type === 'equal').length, 1, 'the two arcs stay one circle');
});

test('extend a free end to the nearest curve; joined ends are refused', () => {
  const s = sketchOf({ points: { a: [0, 0], b: [5, 0], c: [10, -5], d: [10, 5], e: [20, -5], f: [20, 5] }, lines: { e1: ['a', 'b'], e2: ['c', 'd'], e3: ['e', 'f'] } });
  assert.deepEqual(ends(okay(extendSketch(s, 'e1', [4, 0])), 'e1'), [[0, 0], [10, 0]]);
  // An arc extends along its circle to the line.
  const arc = sketchOf({ points: { c: [0, 0], s: [5, 0], e: [0, 5], a: [-10, -2], b: [10, -2] }, arcs: { k: ['c', 's', 'e', true] }, lines: { l: ['a', 'b'] } });
  const t = okay(extendSketch(arc, 'k', [4, 3]));
  const k = entityOf(t, 'k');
  near(assert, coordinates(t, k.s)[1], -2, 1e-9); near(assert, coordinates(t, k.s)[0], Math.sqrt(21), 1e-9);
  assert.match(extendSketch(rectangle(10, 10), 'e1', [9, 0]).error, /free end/);
});

test('fillet a rectangle corner: exact tangent points and area, constraints kept consistent', () => {
  let s = rectangle(20, 10);
  s = addConstraint(s, { type: 'length', line: 'e1', value: 20 }).sketch;
  const r = filletSketch(s, 'e1', 'e2', 2);
  const t = okay(r);
  const arc = t.entities.find((e) => e.kind === 'arc');
  assert.deepEqual([xy(t, arc.c), xy(t, arc.s), xy(t, arc.e), arc.ccw], [[18, 2], [18, 0], [20, 2], true]);
  assert.deepEqual(ends(t, 'e1'), [[0, 0], [18, 0]]);
  assert.deepEqual(ends(t, 'e2'), [[20, 2], [20, 10]]);
  near(assert, area(t)[0], 196 + Math.PI, 1e-12);
  assert.equal(t.constraints.filter((c) => ['horizontal', 'vertical'].includes(c.type)).length, 4);
  assert.equal(t.constraints.some((c) => c.type === 'length'), false);
  // Fusion's fillet: tangent to both lines and a driving radius dimension; tangency holds when edited.
  assert.equal(t.constraints.filter((c) => c.type === 'tangent').length, 2);
  assert.match(r.notes.join(' '), /tangency is held/);
  const radiusDim = t.constraints.find((c) => c.type === 'radius');
  assert.equal(radiusDim.value, 2);
  const bigger = setDimension(t, radiusDim.id, 3);
  assert.equal(bigger.ok, true, bigger.error);
  const b2 = bigger.sketch, arc2 = b2.entities.find((e) => e.kind === 'arc');
  const [c2, s2, e2] = [arc2.c, arc2.s, arc2.e].map((id) => coordinates(b2, id));
  near(assert, Math.hypot(s2[0] - c2[0], s2[1] - c2[1]), 3, 1e-9);
  // Tangent: the radius at each tangent point is perpendicular to the (horizontal / vertical) arm.
  near(assert, s2[0] - c2[0], 0, 1e-9); near(assert, e2[1] - c2[1], 0, 1e-9);
  near(assert, area(b2)[0], 200 - (9 - 2.25 * Math.PI), 1e-6);
  // Same result picking either order, and a radius too large is refused.
  assert.deepEqual(xy(okay(filletSketch(s, 'e2', 'e1', 2)), okay(filletSketch(s, 'e2', 'e1', 2)).entities.find((e) => e.kind === 'arc').c), [18, 2]);
  assert.match(filletSketch(s, 'e1', 'e2', 11).error, /too large/);
  assert.match(filletSketch(s, 'e1', 'e3', 2).error, /neither share|share an end point/);
});

test('fillet a line and an arc: tangent to both', () => {
  const half = sketchOf({ points: { c: [0, 0], l: [-10, 0], r: [10, 0] }, lines: { e1: ['l', 'r'] }, arcs: { e2: ['c', 'r', 'l', true] } });
  const g = filletGeometry(half, 'e1', 'e2', 2);
  assert.equal(g.ok, true, g.error);
  near(assert, g.center[1], 2, 1e-12); near(assert, Math.hypot(...g.center), 8, 1e-12);
  near(assert, g.tangents[0][1], 0, 1e-12); near(assert, Math.hypot(...g.tangents[1]), 10, 1e-12);
  const t = okay(filletSketch(half, 'e1', 'e2', 2));
  assert.ok(area(t)[0] < 50 * Math.PI && area(t)[0] > 50 * Math.PI - 4);
});

test('fillet two crossing lines keeps the picked sides', () => {
  const s = sketchOf({ points: { a: [-10, 0], b: [10, 0], c: [0, -10], d: [0, 10] }, lines: { h: ['a', 'b'], v: ['c', 'd'] } });
  const t = okay(filletSketch(s, 'h', 'v', 2, [[8, 0], [0, 8]]));
  assert.deepEqual(ends(t, 'h'), [[2, 0], [10, 0]]);
  assert.deepEqual(ends(t, 'v'), [[0, 2], [0, 10]]);
});

test('chamfer a rectangle corner with equal and unequal distances', () => {
  const t = okay(chamferSketch(rectangle(20, 10), 'e1', 'e2', 3));
  near(assert, area(t)[0], 200 - 4.5, 1e-12);
  const u = okay(chamferSketch(rectangle(20, 10), 'e1', 'e2', 4, 2));
  near(assert, area(u)[0], 200 - 4, 1e-12);
  assert.match(chamferSketch(rectangle(20, 10), 'e1', 'e2', 12).error, /longer than/);
});

test('offset a closed rectangle outward and inward; parallel copies with exact corners', () => {
  const s = rectangle(20, 10);
  const out = okay(offsetSketch(s, ['e1', 'e2', 'e3', 'e4'], -2));
  const copies = out.entities.filter((e) => !['e1', 'e2', 'e3', 'e4'].includes(e.id));
  assert.deepEqual(copies.map((e) => ends(out, e.id)[0]).sort(), [[-2, -2], [-2, 12], [22, -2], [22, 12]]);
  assert.equal(out.constraints.filter((c) => c.type === 'parallel').length, 4);
  assert.equal(area(out).length, 2);
  near(assert, area(out)[0], 136, 1e-9); near(assert, area(out)[1], 200, 1e-9);
  const inward = okay(offsetSketch(s, ['e1', 'e2', 'e3', 'e4'], 2));
  near(assert, area(inward)[0], 96, 1e-9); near(assert, area(inward)[1], 104, 1e-9);
  assert.match(offsetSketch(s, ['e1', 'e2', 'e3', 'e4'], 6).error, /too large/);
  // The side helper turns a pointer position into outward/inward.
  const side = offsetSide(s, ['e1', 'e2', 'e3', 'e4'], [10, -3]);
  assert.equal(side.outward, 1); near(assert, side.distance, 3, 1e-12);
});

test('offset a slot: arcs stay concentric (shared centres), area exact', () => {
  const d = createSketchDraft(emptySketch({ origin: 'XY' }));
  d.draw('slot', [[0, 0], [20, 0], [5, 3]]);
  const s = d.sketch;
  const chain = s.entities.filter((e) => !e.construction).map((e) => e.id);
  const sign = offsetSide(s, chain, [10, 10]);
  const out = okay(offsetSketch(s, chain, sign.left * 1));
  const arcs = out.entities.filter((e) => e.kind === 'arc');
  assert.equal(arcs.length, 4);
  assert.deepEqual([...new Set(arcs.map((e) => e.c))].length, 2, 'offset arcs share the source centres');
  near(assert, area(out)[0], 20 * 8 + 16 * Math.PI - (20 * 6 + 9 * Math.PI), 1e-9);
  near(assert, area(out)[1], 20 * 6 + 9 * Math.PI, 1e-9);
});

test('offset an open L chain to the inside corner, and a circle', () => {
  const s = sketchOf({ points: { a: [0, 0], b: [10, 0], c: [10, 10] }, lines: { e1: ['a', 'b'], e2: ['b', 'c'] } });
  const t = okay(offsetSketch(s, ['e1', 'e2'], 1));
  const copies = t.entities.filter((e) => !['e1', 'e2'].includes(e.id));
  assert.deepEqual(copies.map((e) => ends(t, e.id)), [[[0, 1], [9, 1]], [[9, 1], [9, 10]]]);
  const c = okay(offsetSketch(sketchOf({ points: { c: [0, 0] }, circles: { k: ['c', 5] } }), ['k'], 2));
  assert.deepEqual(c.entities.map((e) => [e.c, e.r]), [['c', 5], ['c', 7]]);
  assert.match(offsetSketch(sketchOf({ points: { c: [0, 0] }, circles: { k: ['c', 5] } }), ['k'], -5).error, /collapses/);
});

test('mirror copies about a line, shares points on it, flips arcs, links sizes by Equal', () => {
  let s = sketchOf({ points: { m1: [0, -10], m2: [0, 10], a: [0, 0], b: [5, 0], c: [5, 3], k: [8, 0], ks: [9, 0], ke: [8, 1] },
    lines: { mirror: ['m1', 'm2', true], e1: ['a', 'b'], e2: ['b', 'c'], e3: ['c', 'a'] }, arcs: { r: ['k', 'ks', 'ke', true] } });
  s = addConstraint(s, { type: 'horizontal', line: 'e1' }).sketch;
  s = addConstraint(s, { type: 'length', line: 'e2', value: 3 }).sketch;
  const r = mirrorSketch(s, ['e1', 'e2', 'e3', 'r'], 'mirror');
  const t = okay(r);
  const copies = t.entities.filter((e) => !s.entities.some((x) => x.id === e.id));
  assert.equal(copies.length, 4);
  const copyLines = copies.filter((e) => e.kind === 'line').map((e) => ends(t, e.id));
  assert.deepEqual(copyLines, [[[0, 0], [-5, 0]], [[-5, 0], [-5, 3]], [[-5, 3], [0, 0]]]);
  assert.equal(copies[0].a, 'a', 'the point on the mirror line is shared');
  const arc = copies.find((e) => e.kind === 'arc');
  assert.equal(arc.ccw, false); assert.deepEqual(xy(t, arc.c), [-8, 0]);
  // Each copy is held symmetric to its source about the mirror line (Fusion), no constraints copied.
  assert.equal(t.constraints.filter((c) => c.type === 'symmetric' && c.line === 'mirror').length, 4);
  assert.ok(!t.constraints.some((c) => c.type === 'horizontal' && c.line === copies[0].id));
  assert.equal(r.notes.length, 0);
  // Symmetry holds when the source is dragged.
  const pulled = dragPoint(t, 'c', [6, 4]);
  assert.equal(pulled.ok, true, pulled.error);
  // (The mirror line is free geometry too, so compare with where it is now.)
  const [m1, m2] = ['m1', 'm2'].map((id) => coordinates(pulled.sketch, id));
  const c = coordinates(pulled.sketch, 'c'), u = [m2[0] - m1[0], m2[1] - m1[1]].map((v, i, a) => v / Math.hypot(...a));
  const foot = [m1[0] + u[0] * ((c[0] - m1[0]) * u[0] + (c[1] - m1[1]) * u[1]), m1[1] + u[1] * ((c[0] - m1[0]) * u[0] + (c[1] - m1[1]) * u[1])];
  const mirrored = coordinates(pulled.sketch, copies[2].a);
  near(assert, mirrored[0], 2 * foot[0] - c[0], 1e-7); near(assert, mirrored[1], 2 * foot[1] - c[1], 1e-7);
  // Driving the original's dimension drives the copy.
  const dim = t.constraints.find((c) => c.type === 'length');
  const resized = setDimension(t, dim.id, 4);
  assert.equal(resized.ok, true, resized.error);
  const copyLen = (() => { const e = entityOf(resized.sketch, copies[1].id); const [p, q] = [e.a, e.b].map((id) => coordinates(resized.sketch, id)); return Math.hypot(p[0] - q[0], p[1] - q[1]); })();
  near(assert, copyLen, 4, 1e-6);
});

test('move and copy selected entities; rotation by 90 swaps H and V on copies', () => {
  const s = rectangle(10, 5);
  const moved = okay(moveSketch(s, ['e1', 'e2', 'e3', 'e4'], { dx: 5, dy: 5 }));
  assert.deepEqual(moved.points.map((p) => [p.u, p.v]), [[5, 5], [15, 5], [15, 10], [5, 10]]);
  const copied = okay(moveSketch(s, ['e1', 'e2', 'e3', 'e4'], { dx: 20, dy: 0, angle: 90, about: [0, 0] }, { copy: true }));
  assert.equal(copied.entities.length, 8);
  const copy = copied.entities.slice(4);
  assert.deepEqual(ends(copied, copy[0].id), [[20, 0], [20, 10]]);
  assert.equal(copied.constraints.find((c) => c.line === copy[0].id).type, 'vertical');
  assert.deepEqual(area(copied), [50, 50]);
});

test('pattern geometry is protected from modify tools', () => {
  const base = sketchOf({ points: { c: [0, 0], a: [-20, 0], b: [20, 0] }, circles: { k: ['c', 5] }, lines: { l: ['a', 'b'] } });
  const p = createSketchPattern(base, { kind: 'rectangular', entities: ['k'], directions: [{ vector: [0, 1], count: 2, distance: 20 }] });
  assert.equal(p.ok, true, p.error);
  assert.match(trimSketch(p.sketch, 'k', [0, 5]).error, /pattern/i);
});
