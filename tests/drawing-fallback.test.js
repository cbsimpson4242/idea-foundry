// A drawing reference's fallback (drawing-measure.js resolveRef) against the real kernel: a face whose name is gone, or a face of a body
// without names, is found again only on the same surface, never on another face whose box has the same centre (a tube's bore after its
// outer wall became flat, the disc of a face inside a ring in one plane). And the Ø / R choice of a cylinder or circle split into
// pieces (drawing-kernel.js modelTable `t`): the turn of all of its pieces together.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { readFile } from 'node:fs/promises';
import { drawPolysides, makeCylinder } from 'replicad';
import { resolveFeatures } from '../src/document.js';
import { createDocumentEvaluator, initializeKernel } from '../src/kernel.js';
import { orientationFrame, viewRequest } from '../src/drawing-views.js';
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
