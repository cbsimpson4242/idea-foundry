// A drawing reference's fallback (drawing-measure.js resolveRef) against the real kernel: a face whose name is gone, or a face of a body
// without names, is found again only on the same surface, never on another face whose box has the same centre (a tube's bore after its
// outer wall became flat, the disc of a face inside a ring in one plane). And the Ø / R choice of a cylinder or circle split into
// pieces (drawing-kernel.js modelTable `q`): the directions all of its pieces cover together (tests/drawing-turns.test.js has the rest).
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { readFile } from 'node:fs/promises';
import { drawPolysides, makeBox, makeCylinder } from 'replicad';
import { resolveFeatures } from '../src/document.js';
import { createDocumentEvaluator, evaluateDocument, initializeKernel } from '../src/kernel.js';
import { orientationFrame, sheetFrames, viewRequest } from '../src/drawing-views.js';
import { EMPTY_DRAWINGS, addAnnotation, addSheet, addView } from '../src/drawing-sheet.js';
import { measureSheet, refFromSource, resolveRef } from '../src/drawing-measure.js';
import { plotSheet } from '../src/drawing-plot.js';
import { analyzeSketch } from '../src/sketch-profiles.js';
import { sketchOf } from './sketch-fixtures.js';

before(async () => initializeKernel({ wasmBinary: await readFile(new URL(import.meta.resolve('replicad-opencascadejs/wasm'))) }));
let evaluator;
before(() => { evaluator = createDocumentEvaluator(); });
after(() => evaluator.dispose());

const XY = { origin: 'XY' };
const view = (features, orientation) => evaluator.analyze(resolveFeatures(features), viewRequest(orientationFrame(orientation), null));
function sheetWith(orientation, annotations) {
  const made = addSheet(EMPTY_DRAWINGS, { size: 'A3', projection: 'first', now: new Date(2026, 0, 2) });
  let { drawings } = addView(made.drawings, made.id, { kind: 'base', orientation, scale: 1, at: [200, 150], bodies: { mode: 'visible' } });
  for (const annotation of annotations) drawings = addAnnotation(drawings, made.id, { view: 'v1', ...annotation }).drawings;
  return drawings.sheets[0];
}
const measured = (sheet, result) => [...measureSheet(sheet, new Map([['v1', { result, state: 'current' }]])).values()];
const onlyBody = (result) => { const ids = Object.keys(result.model); assert.equal(ids.length, 1); return ids[0]; };
const cylinderOf = (result, r) => result.model[onlyBody(result)].faces.findIndex((face) => face.y && Math.abs(face.y.r - r) < 1e-9);

// A tube 12 long sketched on XY: its outer outline (a circle of radius 10, or a hexagon of the same corner radius) and a bore of
// radius `bore`, the ring between them extruded.
function tube({ hexagon = false, bore = 5, length = 12 } = {}) {
  const corners = Object.fromEntries(Array.from({ length: 6 }, (_, i) => [`h${i}`, [10 * Math.cos(i * Math.PI / 3), 10 * Math.sin(i * Math.PI / 3)]]));
  const sides = Object.fromEntries(Array.from({ length: 6 }, (_, i) => [`l${i}`, [`h${i}`, `h${(i + 1) % 6}`]]));
  const sketch = sketchOf({ id: 's1', points: { c: [0, 0], ...(hexagon ? corners : {}) }, circles: { ...(hexagon ? {} : { outer: ['c', 10] }), bore: ['c', bore] }, lines: hexagon ? sides : {} });
  const ring = analyzeSketch(sketch).profiles.find((profile) => profile.holes?.length);
  return [sketch, { id: 'f1', type: 'profile-extrude', sketch: 's1', profiles: [ring.key], operation: 'new', distance: length }];
}

test('a Ø of a tube\'s outer wall is lost when the wall becomes a hexagon, never taken as the bore at the same centre', () => {
  const front = view(tube(), 'front');
  const body = onlyBody(front);
  const outer = cylinderOf(front, 10), bore = cylinderOf(front, 5);
  // The table's centre of a face is its box's: the wall and the bore share it.
  assert.deepEqual(front.model[body].faces[outer].c, front.model[body].faces[bore].c);
  const reference = refFromSource(front, { b: body, f: outer });
  assert.ok(reference.n, 'picked by its name');
  const sheet = sheetWith('front', [{ kind: 'diameter', refs: [reference], at: [0, 20] }]);
  assert.deepEqual(measured(sheet, front).map((item) => [item.state, item.text]), [['ok', 'Ø20']]);

  // Edits that keep the outer cylinder: found by its name.
  for (const [what, changed] of [['a smaller bore', tube({ bore: 4 })], ['a longer tube', tube({ length: 20 })]]) {
    const [item] = measured(sheet, view(changed, 'front'));
    assert.deepEqual([item.state, item.text, item.found[0].by], ['ok', 'Ø20', 'name'], what);
  }

  // The outer circle sketched as a hexagon: the wall's name is gone, and the bore is the only face whose box has the stored centre.
  const hexagonal = view(tube({ hexagon: true }), 'front');
  const left = hexagonal.model[onlyBody(hexagonal)].faces;
  assert.deepEqual(left.filter((face) => face.c.every((value, axis) => Math.abs(value - reference.g.c[axis]) < 1e-9)).map((face) => face.y?.r), [5], 'only the bore is at the stored centre');
  const [item] = measured(sheet, hexagonal);
  assert.deepEqual([item.state, item.reason, item.text], ['lost', 'its face is gone from the model', 'Ø20']);
  // So on the sheet and in every export: drawn lost, with its last value.
  const plot = plotSheet(sheet, new Map([['v1', { result: hexagonal, state: 'current' }]]));
  assert.deepEqual(plot.annotations.map((entry) => entry.state), ['lost']);
  assert.deepEqual(plot.texts.filter((text) => text.annotation === 'a1').map((text) => text.text), ['Ø20']);
  // Its stored index now is another face, which is not taken either.
  assert.equal(resolveRef(hexagonal, reference).lost, 'its face is gone from the model');
});

test('an imported tube (no names): its outer wall is found by its surface where it was, and lost when it becomes flat', () => {
  const part = (solid) => { const geometry = solid.serialize(); solid.delete(); return [{ id: 'f1', type: 'import', name: 'Tube', geometry: [geometry], source: { format: 'STEP' } }]; };
  const round = (bore) => part(makeCylinder(10, 12).cut(makeCylinder(bore, 40, [0, 0, -10])));
  const front = view(round(5), 'front');
  const body = onlyBody(front);
  const outer = cylinderOf(front, 10);
  const reference = refFromSource(front, { b: body, f: outer });
  assert.equal(reference.n, undefined, 'no name to store');
  const sheet = sheetWith('front', [{ kind: 'diameter', refs: [reference], at: [0, 20] }]);
  assert.deepEqual(measured(sheet, front).map((item) => [item.state, item.text, item.found[0].by]), [['ok', 'Ø20', 'coordinates']]);
  // A smaller bore: the outer wall is where it was, on the same cylinder.
  assert.deepEqual(measured(sheet, view(round(4), 'front')).map((item) => [item.state, item.text]), [['ok', 'Ø20']]);
  // The same tube with a hexagonal outside: only the bore is at the stored centre, and it is not the stored cylinder.
  const hexagonal = view(part(drawPolysides(10, 6).sketchOnPlane('XY').extrude(12).cut(makeCylinder(5, 40, [0, 0, -10]))), 'front');
  const [item] = measured(sheet, hexagonal);
  assert.deepEqual([item.state, item.reason, item.text], ['lost', 'its face is gone from the model', 'Ø20']);
});

test('a note\'s leader to a flat face is lost when that face goes, never moved to a ring around it in the same plane', () => {
  // A 40 x 40 x 5 plate with a pocket 20 across and 2 deep, and a boss 16 across in it up to the plate's top: the boss's top (a disc)
  // and the plate's top (a square with a hole) lie in one plane and their boxes share a centre.
  const plate = { id: 'f1', type: 'box', operation: 'new', placement: XY, u: 0, v: 0, length: 40, width: 40, height: 5 };
  const pocket = { id: 'f2', type: 'cylinder', operation: 'cut', placement: XY, u: 20, v: 20, diameter: 20, height: 10, lift: 3 };
  const boss = { id: 'f3', type: 'cylinder', operation: 'join', placement: XY, u: 20, v: 20, diameter: 16, height: 2, lift: 3 };
  const top = view([plate, pocket, boss], 'top');
  const body = onlyBody(top);
  const faces = top.model[body].faces;
  const atTop = faces.map((face, index) => ({ face, index })).filter(({ face }) => face.k === 'plane' && Math.abs(face.c[2] - 5) < 1e-9);
  assert.equal(atTop.length, 2, 'two faces in the top plane');
  assert.deepEqual(atTop[0].face.c, atTop[1].face.c, 'about one centre');
  const disc = atTop.find(({ face }) => face.s[0] < 20).index;
  const reference = refFromSource(top, { b: body, f: disc });
  const named = sheetWith('top', [{ kind: 'note', refs: [reference], at: [30, 30], text: 'Lapped' }]);
  assert.deepEqual(measured(named, top).map((item) => item.state), ['ok']);
  // The boss deleted: the disc is gone; the plate's top is at the stored centre in the stored plane, but it is not the disc.
  const without = view([plate, pocket], 'top');
  assert.deepEqual(measured(named, without).map((item) => [item.state, item.reason, item.text]), [['lost', 'its face is gone from the model', 'Lapped']]);
  // The same without a name (a body that names nothing), at another index: still not the ring.
  const unnamed = { ...reference, f: reference.f + 1 };
  delete unnamed.n;
  assert.equal(resolveRef(without, unnamed).lost, 'its face is gone from the model');
  assert.equal(resolveRef(top, unnamed).index, disc, 'and while the disc is there it is found by its surface');
});

test('a hole made of two half faces gives Ø from either half and either semicircle; two opposite quarters give Ø too (measured across)', async () => {
  const { dimensionFor } = await import('../src/drawing-dimension-tool.js');
  const part = (solid) => { const geometry = solid.serialize(); solid.delete(); return [{ id: 'f1', type: 'import', name: 'Part', geometry: [geometry], source: { format: 'STEP' } }]; };
  // A 30 x 20 x 10 block with a hole of diameter 10 through it, made of its two halves joined without merging faces (as some STEP
  // files and Booleans give a hole): two half cylinders, and two semicircles at each end.
  const left = makeBox([0, 0, 0], [15, 20, 10]).cut(makeCylinder(5, 40, [15, 10, -10]));
  const right = makeBox([15, 0, 0], [30, 20, 10]).cut(makeCylinder(5, 40, [15, 10, -10]));
  const halves = part(left.fuse(right, { simplify: false }));
  // A cylinder of diameter 10 with two opposite quarters cut away (a core 2 across keeps it one body): two quarter faces of one axis
  // and radius, half a turn together, facing each other across the axis, so it can be measured across: Ø (the Ø / R rule, docs/
  // DRAWINGS.md; under the rule of more than half a turn these were R5).
  const quarters = part(makeCylinder(5, 10).cut(makeBox([0, 0, -1], [6, 6, 11])).cut(makeBox([-6, -6, -1], [0, 0, 11])).fuse(makeBox([-1, -1, 0], [1, 1, 10])));
  const kindOf = (orientation, result, source) => {
    const sheet = sheetWith(orientation, []);
    const v1 = sheet.views[0];
    const made = dimensionFor(sheet, v1, result, sheetFrames(sheet).get('v1'), [{ kind: 'curve', view: 'v1', source }], [v1.at[0] + 30, v1.at[1] + 30]).annotation;
    const [item] = measured({ ...sheet, annotations: [{ ...made, id: 'a1' }] }, result);
    return [made.kind, item.state, item.text];
  };
  for (const [what, features, expected] of [['the halves', halves, ['diameter', 'ok', 'Ø10']], ['the quarters', quarters, ['diameter', 'ok', 'Ø10']]]) {
    const front = view(features, 'front');
    const body = onlyBody(front);
    const walls = front.model[body].faces.map((face, index) => ({ face, index })).filter(({ face }) => face.y && Math.abs(face.y.r - 5) < 1e-9);
    assert.equal(walls.length, 2, `${what}: two faces`);
    for (const { face, index } of walls) {
      assert.ok(face.y.w < Math.PI + 1e-9, `${what}: each covers half a turn or less`);
      assert.deepEqual(kindOf('front', front, { b: body, f: index }), expected, `${what}: face ${index}`);
    }
    const top = view(features, 'top');
    const arcs = top.model[body].edges.map((edge, index) => ({ edge, index })).filter(({ edge }) => edge.k === 'circle' && Math.abs(edge.r - 5) < 1e-9 && Math.abs(edge.c[2] - 10) < 1e-9);
    assert.equal(arcs.length, 2, `${what}: two arcs at the top`);
    for (const { index } of arcs) assert.deepEqual(kindOf('top', top, { b: body, e: index }), expected, `${what}: edge ${index}`);
  }
  // A fillet's face alone (a quarter turn) still gives R.
  const plate = { id: 'f1', type: 'box', operation: 'new', placement: XY, u: 0, v: 0, length: 40, width: 30, height: 5 };
  const corner = evaluateDocument(resolveFeatures([plate])).edges.find((edge) => edge.m[0] === 40 && edge.m[1] === 30 && edge.a[2] !== edge.b[2]);
  const filleted = [plate, { id: 'f2', type: 'round', body: 'f1', kind: 'fillet', size: 6, edges: [{ a: corner.a, m: corner.m, b: corner.b, d: corner.d }] }];
  const front = view(filleted, 'front');
  const fillet = front.model.f1.faces.findIndex((face) => face.y);
  assert.deepEqual(kindOf('front', front, { b: 'f1', f: fillet }), ['radius', 'ok', 'R6']);
});

test('the pieces of a body\'s circles and cylinders, bucketed by radius and place, are grouped as comparing them all groups them', async () => {
  const { sameGroups } = await import('../src/drawing-kernel.js');
  // The walk over every pair (each piece not yet grouped, in order, takes every piece not yet grouped that is one with it).
  const walked = (items, same) => {
    const left = new Set(items), groups = [];
    for (const item of items) {
      if (!left.has(item)) continue;
      const group = items.filter((other) => left.has(other) && (other === item || same(item, other)));
      for (const other of group) left.delete(other);
      groups.push(group);
    }
    return groups;
  };
  const indices = (items, groups) => groups.map((group) => group.map((item) => items.indexOf(item)));
  let seed = 7;
  const random = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  const close = (p, q) => Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]) <= 1e-9 * Math.max(1, ...p.map(Math.abs), ...q.map(Math.abs));
  const parallel = (u, v) => Math.hypot(u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]) <= 1e-9;
  const onLine = (q, p, x) => { const d = [q[0] - p[0], q[1] - p[1], q[2] - p[2]]; return Math.hypot(d[1] * x[2] - d[2] * x[1], d[2] * x[0] - d[0] * x[2], d[0] * x[1] - d[1] * x[0]) <= 1e-9 * Math.max(1, ...q.map(Math.abs), ...p.map(Math.abs)); };
  const sameRadius = (r, s) => Math.abs(r - s) <= 1e-9 * Math.max(1, r, s);
  // A plate of holes (pieces of circles on a grid, some sharing a centre, some a hair apart, radii 2 and 3, a few axes turned) and the
  // cylinders through them (pieces along a line, the same line given by points far apart along it, and lines a hair off).
  const circles = [], cylinders = [];
  for (let n = 0; n < 600; n++) {
    const c = [Math.floor(random() * 6) * 10 + (random() < 0.1 ? 1e-12 : 0), Math.floor(random() * 6) * 10, random() < 0.2 ? 5 : 0];
    const x = random() < 0.1 ? [1, 0, 0] : [0, 0, random() < 0.5 ? 1 : -1];
    const r = random() < 0.5 ? 2 : 3 + (random() < 0.05 ? 1e-6 : 0);
    circles.push({ c, x, r, w: Math.PI * (0.25 + random()) });
    const along = random() * 400 - 200;
    cylinders.push({ x, p: [c[0] + x[0] * along, c[1] + x[1] * along, c[2] + x[2] * along + (random() < 0.05 ? 1e-3 : 0)], r, w: Math.PI * (0.25 + random()) });
  }
  const sameCircle = (u, v) => sameRadius(u.r, v.r) && parallel(u.x, v.x) && close(u.c, v.c);
  const sameCylinder = (u, v) => sameRadius(u.r, v.r) && parallel(u.x, v.x) && onLine(v.p, u.p, u.x);
  const foot = (y) => { const along = y.p[0] * y.x[0] + y.p[1] * y.x[1] + y.p[2] * y.x[2]; return y.p.map((value, axis) => value - along * y.x[axis]); };
  for (const [what, items, same, pointOf, reachOf] of [['circles', circles, sameCircle, (edge) => edge.c, (edge) => [edge.c]], ['cylinders', cylinders, sameCylinder, foot, (y) => [y.p, foot(y)]]]) {
    const expected = indices(items, walked(items, same)), actual = indices(items, sameGroups(items, same, pointOf, reachOf));
    assert.deepEqual(actual, expected, what);
    assert.ok(expected.length > 20 && expected.some((group) => group.length > 2), `${what}: groups of several pieces`);
  }
});
