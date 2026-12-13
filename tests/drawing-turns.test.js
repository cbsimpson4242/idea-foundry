// Diameter or radius on turned parts with interruptions (docs/DRAWINGS.md, "Dimensions and notes": the Ø / R rule), against the real
// kernel: the turn a cylinder or circle covers is the union of the angular spans of its pieces about their common axis (never their
// sum), within one band along the axis for a cylinder, of one orientation (a hole wall and a boss are not one surface); a diameter for
// more than half a turn, a radius for half a turn or less (ISO 129-1, ASME Y14.5). And the grouping of the pieces of one cylinder or
// circle (drawing-kernel.js sameGroups), bucketed by radius and place, against the plain walk over every pair at any size of model.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { readFile } from 'node:fs/promises';
import { draw, makeBox, makeCylinder } from 'replicad';
import { resolveFeatures } from '../src/document.js';
import { createDocumentEvaluator, evaluateDocument, initializeKernel } from '../src/kernel.js';
import { orientationFrame, sheetFrames, viewRequest } from '../src/drawing-views.js';
import { EMPTY_DRAWINGS, addView, addSheet } from '../src/drawing-sheet.js';
import { measureSheet, refFromSource } from '../src/drawing-measure.js';
import { dimensionFor } from '../src/drawing-dimension-tool.js';
import { axisFoot, sameCircle, sameCylinder, sameGroups, turnUnion } from '../src/drawing-kernel.js';

before(async () => initializeKernel({ wasmBinary: await readFile(new URL(import.meta.resolve('replicad-opencascadejs/wasm'))) }));
let evaluator;
before(() => { evaluator = createDocumentEvaluator(); });
after(() => evaluator.dispose());

const XY = { origin: 'XY' };
const TAU = 2 * Math.PI;
const near = (actual, expected, tolerance = 1e-9, what = '') => assert.ok(Math.abs(actual - expected) <= tolerance, `${what} ${actual} vs ${expected}`);
const view = (features, orientation) => evaluator.analyze(resolveFeatures(features), viewRequest(orientationFrame(orientation), null));
const part = (solid) => { const geometry = solid.serialize(); solid.delete(); return [{ id: 'f1', type: 'import', name: 'Part', geometry: [geometry], source: { format: 'STEP' } }]; };
const onlyBody = (result) => { const ids = Object.keys(result.model); assert.equal(ids.length, 1); return ids[0]; };
function sheetWith(orientation) {
  const made = addSheet(EMPTY_DRAWINGS, { size: 'A3', projection: 'first', now: new Date(2026, 0, 2) });
  return addView(made.drawings, made.id, { kind: 'base', orientation, scale: 1, at: [200, 150], bodies: { mode: 'visible' } }).drawings.sheets[0];
}
// The dimension the Dimension tool makes from one pick of `source` in a view, and what the sheet shows for it.
function picked(orientation, result, source) {
  const sheet = sheetWith(orientation);
  const v1 = sheet.views[0];
  const made = dimensionFor(sheet, v1, result, sheetFrames(sheet).get('v1'), [{ kind: 'curve', view: 'v1', source }], [v1.at[0] + 30, v1.at[1] + 30]);
  assert.ok(made.annotation, JSON.stringify(made));
  const [item] = measureSheet({ ...sheet, annotations: [{ ...made.annotation, id: 'a1' }] }, new Map([['v1', { result, state: 'current' }]])).values();
  return `${item.state} ${item.text}`;
}
// The cylinder faces of radius r (index and table record).
const walls = (result, r) => {
  const body = onlyBody(result);
  return result.model[body].faces.map((face, index) => ({ face, index, body })).filter(({ face }) => face.y && Math.abs(face.y.r - r) < 1e-9);
};
const arcs = (result, r, z) => {
  const body = onlyBody(result);
  return result.model[body].edges.map((edge, index) => ({ edge, index, body })).filter(({ edge }) => edge.k === 'circle' && Math.abs(edge.r - r) < 1e-9 && Math.abs(edge.c[2] - z) < 1e-9);
};
// A prism on XY from z0 to z1 over the wedge of directions from angle a0 to a1 (degrees, a0 < a1, less than a full turn) about the
// origin, out to `reach`.
function wedge(a0, a1, z0, z1, reach = 60) {
  let pen = draw([0, 0]);
  for (let a = a0; a < a1; a += 30) pen = pen.lineTo([reach * Math.cos(a * Math.PI / 180), reach * Math.sin(a * Math.PI / 180)]);
  pen = pen.lineTo([reach * Math.cos(a1 * Math.PI / 180), reach * Math.sin(a1 * Math.PI / 180)]).close();
  return pen.sketchOnPlane('XY', z0).extrude(z1 - z0);
}

test('a shaft: Ø when whole, with a keyway along part or all of it, and on every band of a shaft with a keyway and a ring groove', () => {
  const shaft = () => makeCylinder(10, 60);
  const keyway = (z0) => makeBox([-2, 7, z0], [2, 12, 61]);
  const groove = () => makeCylinder(12, 3, [0, 0, 15]).cut(makeCylinder(8, 3, [0, 0, 15]));
  for (const [what, solid, bands] of [
    ['a plain shaft', shaft(), 1],
    ['a keyway along half of it', shaft().cut(keyway(30)), 1],
    ['a keyway along all of it', shaft().cut(keyway(-1)), 1],
    ['a keyway along half of it and a ring groove', shaft().cut(keyway(30)).cut(groove()), 2],
    ['a keyway along all of it and a ring groove', shaft().cut(keyway(-1)).cut(groove()), 2],
  ]) {
    const front = view(part(solid), 'front');
    const found = walls(front, 10);
    assert.equal(found.length, bands, `${what}: its bands`);
    for (const { face, index, body } of found) {
      assert.ok(face.y.t <= TAU + 1e-12, `${what}: a turn is never more than a whole turn (${face.y.t})`);
      assert.equal(picked('front', front, { b: body, f: index }), 'ok Ø20', `${what}: face ${index} (it covers ${(face.y.w * 180 / Math.PI).toFixed(1)}°)`);
    }
  }
});

test('a fillet and a half-round slot end are given R; a pocket wall of 200° Ø, by the more-than-half-a-turn rule', () => {
  // A fillet: a quarter turn.
  const plate = { id: 'f1', type: 'box', operation: 'new', placement: XY, u: 0, v: 0, length: 40, width: 30, height: 5 };
  const corner = evaluateDocument(resolveFeatures([plate])).edges.find((edge) => edge.m[0] === 40 && edge.m[1] === 30 && edge.a[2] !== edge.b[2]);
  const filleted = [plate, { id: 'f2', type: 'round', body: 'f1', kind: 'fillet', size: 6, edges: [{ a: corner.a, m: corner.m, b: corner.b, d: corner.d }] }];
  const front = view(filleted, 'front');
  const [fillet] = walls(front, 6);
  near(fillet.face.y.t, Math.PI / 2, 1e-9, 'the fillet covers a quarter turn');
  assert.equal(picked('front', front, { b: fillet.body, f: fillet.index }), 'ok R6');
  // A slot with half-round ends through a block: each end half a turn, R.
  const slot = makeCylinder(5, 12, [10, 20, -1]).fuse(makeCylinder(5, 12, [30, 20, -1])).fuse(makeBox([10, 15, -1], [30, 25, 11]));
  const slotted = view(part(makeBox([0, 0, 0], [40, 40, 10]).cut(slot)), 'front');
  const ends = walls(slotted, 5);
  assert.equal(ends.length, 2);
  for (const { face, index, body } of ends) {
    near(face.y.t, Math.PI, 1e-9, 'a slot end covers half a turn');
    assert.equal(picked('front', slotted, { b: body, f: index }), 'ok R5');
  }
  const slottedTop = view(part(makeBox([0, 0, 0], [40, 40, 10]).cut(makeCylinder(5, 12, [10, 20, -1]).fuse(makeCylinder(5, 12, [30, 20, -1])).fuse(makeBox([10, 15, -1], [30, 25, 11])))), 'top');
  for (const { index, body } of arcs(slottedTop, 5, 10)) assert.equal(picked('top', slottedTop, { b: body, e: index }), 'ok R5');
  // A pocket wall of 200°: a cylinder of radius 10 cut through a block whose edge is 1.74 from its axis (10 cos 80°).
  const offset = 10 * Math.cos(80 * Math.PI / 180);
  const pocket = () => part(makeBox([0, 0, 0], [40, 40, 10]).cut(makeCylinder(10, 12, [20, 40 - offset, -1])));
  const side = view(pocket(), 'front');
  const [wall] = walls(side, 10);
  near(wall.face.y.t, 200 * Math.PI / 180, 1e-9, 'the pocket wall covers 200°');
  assert.equal(picked('front', side, { b: wall.body, f: wall.index }), 'ok Ø20');
  const top = view(pocket(), 'top');
  const [rim] = arcs(top, 10, 10);
  near(rim.edge.t, 200 * Math.PI / 180, 1e-9, 'its arc covers 200°');
  assert.equal(picked('top', top, { b: rim.body, e: rim.index }), 'ok Ø20');
});

test('a hole wall and a boss of one radius on one axis are different surfaces: a convex 80° piece is R beside a concave 260° one', () => {
  // A plate under two pieces of radius 10 about the z axis between z 0 and 10: a boss's piece over 80° (convex) and, opposite it, a
  // wall of the hole around which the plate stands over 260° (concave). Together they would cover 340°.
  const base = makeBox([-20, -20, -5], [20, 20, 0]);
  const boss = makeCylinder(10, 10).intersect(wedge(-40, 40, 0, 10));
  const around = makeBox([-20, -20, 0], [20, 20, 10]).cut(makeCylinder(10, 12, [0, 0, -1])).intersect(wedge(50, 310, 0, 10));
  const front = view(part(base.fuse(boss).fuse(around)), 'front');
  const found = walls(front, 10);
  assert.equal(found.length, 2, 'two faces of radius 10');
  const byTurn = found.sort((x, y) => x.face.y.w - y.face.y.w);
  near(byTurn[0].face.y.w, 80 * Math.PI / 180, 1e-9, 'the boss covers 80°');
  near(byTurn[1].face.y.w, 260 * Math.PI / 180, 1e-9, 'the wall covers 260°');
  assert.equal(byTurn[0].face.y.o, 1, 'the boss is convex');
  assert.equal(byTurn[1].face.y.o, -1, 'the wall is concave');
  near(byTurn[0].face.y.t, byTurn[0].face.y.w, 1e-12, 'the boss alone');
  near(byTurn[1].face.y.t, byTurn[1].face.y.w, 1e-12, 'the wall alone');
  assert.equal(picked('front', front, { b: byTurn[0].body, f: byTurn[0].index }), 'ok R10');
  assert.equal(picked('front', front, { b: byTurn[1].body, f: byTurn[1].index }), 'ok Ø20');
  // A whole boss on a plate and a whole blind hole under it, of one radius on one axis: each its own whole turn.
  const stacked = view(part(makeBox([-20, -20, 0], [20, 20, 10]).fuse(makeCylinder(5, 10, [0, 0, 10])).cut(makeCylinder(5, 6, [0, 0, -1]))), 'front');
  const pair = walls(stacked, 5);
  assert.equal(pair.length, 2);
  assert.deepEqual(pair.map(({ face }) => face.y.o).sort(), [-1, 1]);
  for (const { face, index, body } of pair) {
    near(face.y.t, TAU, 1e-12, 'a whole turn, not two');
    assert.equal(picked('front', stacked, { b: body, f: index }), 'ok Ø10');
  }
});

test('two half holes facing each other on one axis at different heights are not a whole hole: R each', () => {
  // A block 20 high; a half-round pocket of radius 5 on the far side of the axis from z 0 to 8 and one on the near side from 12 to 20.
  const half = (y0, y1, z0, z1) => makeCylinder(5, z1 - z0, [20, 20, z0]).intersect(makeBox([10, y0, z0], [30, y1, z1]));
  const solid = makeBox([0, 0, 0], [40, 40, 20]).cut(half(20, 30, -1, 8)).cut(half(10, 20, 12, 21));
  const front = view(part(solid), 'front');
  const found = walls(front, 5);
  assert.equal(found.length, 2);
  for (const { face, index, body } of found) {
    near(face.y.w, Math.PI, 1e-9, 'each covers half a turn');
    near(face.y.t, Math.PI, 1e-9, 'and no band of the two covers more');
    assert.equal(picked('front', front, { b: body, f: index }), 'ok R5');
  }
});

test('a filleted plate seen from the top: no centre mark on the round (its top and bottom quarter arcs are one quarter turn)', () => {
  const plate = { id: 'f1', type: 'box', operation: 'new', placement: XY, u: 0, v: 0, length: 40, width: 30, height: 5 };
  const corner = evaluateDocument(resolveFeatures([plate])).edges.find((edge) => edge.m[0] === 40 && edge.m[1] === 30 && edge.a[2] !== edge.b[2]);
  const hole = { id: 'f3', type: 'cylinder', operation: 'cut', placement: XY, u: 15, v: 15, diameter: 8, height: 20, lift: -5 };
  const top = view([plate, { id: 'f2', type: 'round', body: 'f1', kind: 'fillet', size: 6, edges: [{ a: corner.a, m: corner.m, b: corner.b, d: corner.d }] }, hole], 'top');
  const marks = top.centres.filter((item) => item.kind === 'mark');
  assert.deepEqual(marks.map((mark) => [mark.c.map((value) => Math.round(value * 1e6) / 1e6), mark.r]), [[[15, 15], 4]], 'the hole\'s mark only');
});

test('a dimension already on a sheet keeps the Ø or R it was placed with: the kind is stored, only a new pick takes the rule', () => {
  // As the earlier rule placed them: R on a 200° pocket wall and on a shaft with a keyway along all of it, Ø on two half holes at
  // different heights. A file saved with them opens, measures and draws them the same.
  const offset = 10 * Math.cos(80 * Math.PI / 180);
  const half = (y0, y1, z0, z1) => makeCylinder(5, z1 - z0, [20, 20, z0]).intersect(makeBox([10, y0, z0], [30, y1, z1]));
  for (const [what, solid, r, kind, text] of [
    ['a 200° pocket wall', makeBox([0, 0, 0], [40, 40, 10]).cut(makeCylinder(10, 12, [20, 40 - offset, -1])), 10, 'radius', 'R10'],
    ['a shaft with a keyway along all of it', makeCylinder(10, 60).cut(makeBox([-2, 7, -1], [2, 12, 61])), 10, 'radius', 'R10'],
    ['two half holes at different heights', makeBox([0, 0, 0], [40, 40, 20]).cut(half(20, 30, -1, 8)).cut(half(10, 20, 12, 21)), 5, 'diameter', 'Ø10'],
  ]) {
    const front = view(part(solid), 'front');
    const [wall] = walls(front, r);
    const sheet = sheetWith('front');
    const stored = { id: 'a1', kind, view: 'v1', refs: [refFromSource(front, { b: wall.body, f: wall.index })], at: [30, 30] };
    const [item] = measureSheet({ ...sheet, annotations: [stored] }, new Map([['v1', { result: front, state: 'current' }]])).values();
    assert.deepEqual([item.state, item.text], ['ok', text], what);
  }
});

test('the union of angular spans: pieces meeting end to end close a turn; two pieces over the same half do not; seams', () => {
  near(turnUnion([[0, Math.PI], [Math.PI, Math.PI]]), TAU, 0, 'two halves end to end');
  near(turnUnion([[0, Math.PI], [0, Math.PI]]), Math.PI, 1e-15, 'two pieces over the same half');
  near(turnUnion([[1, Math.PI], [1 + Math.PI * (1 + 1e-12), Math.PI]]), TAU, 0, 'a gap within the tolerance');
  near(turnUnion([[1, Math.PI], [1 + Math.PI * (1 + 1e-6), Math.PI * (1 - 2e-6)]]), TAU - Math.PI * 2e-6, 1e-12, 'a real gap stays (two of π 1e-6)');
  near(turnUnion([[0, TAU]]), TAU, 0, 'a closed cylinder, 0 to 2π in one face');
  near(turnUnion([[-3, TAU * (1 - 1e-12)]]), TAU, 0, 'a closed face whose span is a hair short');
  near(turnUnion([[5.5, 1.5], [0.5, 0.2]]), 1.5, 1e-12, 'a span over the seam holds the one after it');
  near(turnUnion([[3 * Math.PI / 2, Math.PI / 2], [0, Math.PI / 2], [Math.PI / 2, Math.PI]]), TAU, 0, 'quarters and a half around the seam');
  near(turnUnion([[100 * TAU + 1, 1], [-50 * TAU + 2, 1]]), 2, 1e-9, 'starts any number of turns away');
  assert.equal(turnUnion([]), 0);
});

// ---- Grouping the pieces of one cylinder or circle ---------------------------------------------------------------------------------
// The plain walk: each piece not yet grouped, in order, takes every piece not yet grouped that `same` says is one with it.
function walked(items, same) {
  const left = new Set(items), groups = [];
  for (const item of items) {
    if (!left.has(item)) continue;
    const group = items.filter((other) => left.has(other) && (other === item || same(item, other)));
    for (const other of group) left.delete(other);
    groups.push(group);
  }
  return groups;
}
const indicesOf = (items, groups) => { const at = new Map(items.map((item, index) => [item, index])); return groups.map((group) => group.map((item) => at.get(item))); };
const unit3 = (v) => { const l = Math.hypot(...v); return v.map((value) => value / l); };
const cylinderPoint = (y) => axisFoot(y.p, y.x);
const cylinderReach = (y) => [y.p, axisFoot(y.p, y.x)];

test('pieces of one cylinder or circle are grouped as the walk over every pair groups them, at 1e3, 1e6 and 1e8 mm', () => {
  let seed = 11;
  const random = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  for (const size of [1e3, 1e6, 1e8]) {
    const cylinders = [], circles = [];
    // Axes far from the origin and nearly through it: pieces of one cylinder given by points at either end of a long axis, the
    // second piece's direction turned by up to the tolerance `same` allows and its point moved off the first's line by up to it,
    // so the feet of their axes from the origin land up to about 1e-9 of the size apart: on either side of a grid cell's boundary.
    for (let n = 0; n < 300; n++) {
      const x = unit3([random() - 0.5, random() - 0.5, random() - 0.5]);
      const perp = unit3([x[1], -x[0], 0]);
      const offset = [0, 1, 2].map(() => (random() - 0.5) * (random() < 0.5 ? 1e-3 : size * 1e-6) * 2);
      const r = [2, 3, 9.999999949999, 9.999999950001][Math.floor(random() * 4)];
      const along = (random() - 0.5) * 2 * size;
      const p = [0, 1, 2].map((axis) => offset[axis] + x[axis] * along);
      const o = random() < 0.5 ? 1 : -1;
      cylinders.push({ x, p, r, o, w: 1 });
      const tilt = (random() < 0.5 ? 0.45e-9 : 0) * (random() < 0.5 ? 1 : -1);
      const x2 = unit3(x.map((value, axis) => value + tilt * perp[axis]));
      const along2 = -along * (0.5 + random() * 0.5);
      const off = (random() < 0.5 ? 0.3e-9 : 2e-9) * Math.max(1, size);
      const p2 = [0, 1, 2].map((axis) => offset[axis] + x[axis] * along2 + perp[axis] * off * (random() < 0.5 ? 1 : -1));
      cylinders.push({ x: random() < 0.5 ? x2 : x2.map((value) => -value), p: p2, r: random() < 0.9 ? r : r + 1e-6, o: random() < 0.9 ? o : -o, w: 1 });
      // Circles: centres on a lattice of the cell size about negative and positive coordinates, a second piece a hair away.
      const c = [0, 1, 2].map(() => (Math.floor(random() * 41) - 20) * Math.max(1e-3, size * 1e-6) * (1 + 1e-12) - (random() < 0.5 ? size : 0));
      circles.push({ c, x, r, a: c, b: c, w: 1 });
      const hair = (random() < 0.7 ? 0.9e-9 : 3e-9) * Math.max(1, ...c.map(Math.abs));
      circles.push({ c: c.map((value, axis) => value + (axis === 0 ? hair : 0)), x: x.map((value) => -value), r: random() < 0.9 ? r : r * (1 + 3e-9), a: c, b: c, w: 1 });
    }
    for (const [what, items, same, pointOf, reachOf] of [['cylinders', cylinders, sameCylinder, cylinderPoint, cylinderReach], ['circles', circles, sameCircle, (edge) => edge.c, (edge) => [edge.c]]]) {
      const expected = indicesOf(items, walked(items, same));
      const actual = indicesOf(items, sameGroups(items, same, pointOf, reachOf));
      assert.deepEqual(actual, expected, `${what} at ${size} mm`);
      assert.ok(expected.filter((group) => group.length > 1).length > 50, `${what} at ${size} mm: many groups of several pieces`);
      assert.ok(expected.filter((group) => group.length === 1).length > 20, `${what} at ${size} mm: and pieces alone`);
    }
  }
});

test('radii within the tolerance on either side of a bucket boundary are one cylinder', () => {
  for (const [r, s] of [[9.999999949999, 9.999999950001], [99999.99949999, 99999.99950001], [0.99999999499, 0.99999999501], [1 - 4e-10, 1 + 4e-10]]) {
    const items = [{ x: [0, 0, 1], p: [5, 5, 0], r, o: 1, w: 1 }, { x: [0, 0, 1], p: [5, 5, 30], r: s, o: 1, w: 1 }];
    assert.ok(sameCylinder(items[0], items[1]), `${r} and ${s} are one radius`);
    assert.deepEqual(indicesOf(items, sameGroups(items, sameCylinder, cylinderPoint, cylinderReach)), [[0, 1]], `${r} and ${s}`);
  }
});
