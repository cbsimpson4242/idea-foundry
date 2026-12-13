// The drawing decisions of docs/DRAWINGS.md ("Drawing decisions"), against the real kernel where they depend on the model: sizes in
// the plane of a pictorial view marked PROJ (and true sizes not marked, a foreshortened length still TL) in first and third angle; the
// "Dimensions in millimetres" line kept clear of the sheet's content in the plot and every writer; deleting views with what depends on
// them as one Undo step; a lost dimension's last value kept for the session only; a diameter of a partial circle or cylinder drawn
// with a single arrow; the user's Ø / R choice stored as the dimension's kind and kept through the file; no centre line on a fillet's
// face seen from the side.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { readFile } from 'node:fs/promises';
import { resolveFeatures } from '../src/document.js';
import { createDocumentEvaluator, evaluateDocument, initializeKernel } from '../src/kernel.js';
import { orientationFrame, sheetFrames, viewRequest } from '../src/drawing-views.js';
import {
  EMPTY_DRAWINGS, addAnnotation, addSheet, addView, deleteViews, deleteViewsPlan, deleteViewsText, drawingsOf, updateAnnotation, withDrawings,
} from '../src/drawing-sheet.js';
import { DIM_STYLE, PROJECTED_MARK, switchedRadialKind, validateAnnotation, valueText } from '../src/drawing-annotations.js';
import { circleSpans, covers, isPrincipalView, measureAnnotation, measureSheet, refFromSource } from '../src/drawing-measure.js';
import { HALF_OVERSHOOT, annotationGraphics, singleArrowSide } from '../src/drawing-dimensions.js';
import { MARGIN, plotSheet, titleBlockCells, unitsOccupied, unitsPlaces, unitsText } from '../src/drawing-plot.js';
import { writePdf } from '../src/drawing-pdf.js';
import { writeSvg } from '../src/drawing-svg.js';
import { writeDxf } from '../src/drawing-dxf.js';
import { parseProject, serializeProject } from '../src/project.js';
import { createEditor } from '../src/editor.js';

before(async () => initializeKernel({ wasmBinary: await readFile(new URL(import.meta.resolve('replicad-opencascadejs/wasm'))) }));
let evaluator;
before(() => { evaluator = createDocumentEvaluator(); });
after(() => evaluator.dispose());

const now = new Date(2026, 0, 2);
const near = (actual, expected, tolerance = 1e-9, what = '') => assert.ok(Math.abs(actual - expected) <= tolerance, `${what} ${actual} vs ${expected}`);
const XY = { origin: 'XY' };
const boxStep = (rest = {}) => ({ id: 'f1', type: 'box', operation: 'new', placement: XY, u: 0, v: 0, length: 30, width: 20, height: 10, ...rest });
const hole = { id: 'f2', type: 'cylinder', operation: 'cut', placement: XY, u: 15, v: 10, diameter: 8, height: 40, lift: -10 };
const analyze = (features, frame) => evaluator.analyze(resolveFeatures(features), viewRequest(frame, null));
const at = (p, x, y, z) => Math.abs(p[0] - x) < 1e-7 && Math.abs(p[1] - y) < 1e-7 && Math.abs(p[2] - z) < 1e-7;
const lineFrom = (from, to) => (edge) => edge.k === 'line' && ((at(edge.a, ...from) && at(edge.b, ...to)) || (at(edge.a, ...to) && at(edge.b, ...from)));
function edgeWhere(result, test) {
  const found = result.model.f1.edges.map((edge, index) => ({ edge, index })).filter(({ edge }) => test(edge));
  assert.equal(found.length, 1, `one edge: ${found.length}`);
  return found[0].index;
}
const edgeRef = (result, test, options) => refFromSource(result, { b: 'f1', e: edgeWhere(result, test) }, options);
// A point reference at the model point (x, y, z): the end of the edge `test` finds that lies there.
function pointRef(result, test, x, y, z) {
  const reference = edgeRef(result, test);
  return { ...reference, p: at(reference.g.a, x, y, z) ? 'a' : 'b' };
}
// A sheet in `projection` with a front base view v1 and, where `step` is given, a view v2 projected from it towards `step`.
function sheetWith(projection, { orientation = 'front', step = null, size = 'A3' } = {}) {
  let { drawings, id } = addSheet(EMPTY_DRAWINGS, { size, projection, now });
  ({ drawings } = addView(drawings, id, { kind: 'base', orientation, scale: 1, at: [120, 180], bodies: { mode: 'visible' } }));
  if (step) ({ drawings } = addView(drawings, id, { kind: 'projected', parent: 'v1', step, at: [120 + 90 * step[0], 180 + 70 * step[1]] }));
  return { drawings, id };
}
const add = (drawings, id, annotations) => annotations.reduce((current, annotation) => addAnnotation(current, id, annotation).drawings, drawings);

// ---- PROJ: sizes in a pictorial view's plane ---------------------------------------------------------------------------------------
test('a view along a model axis is principal; isometric, diagonal and turned views are pictorial, in first and third angle alike', () => {
  for (const orientation of ['front', 'back', 'top', 'bottom', 'left', 'right']) assert.equal(isPrincipalView(orientationFrame(orientation)), true, orientation);
  for (const orientation of ['iso-top-right', 'iso-top-left', 'iso-bottom-right', 'iso-bottom-left']) assert.equal(isPrincipalView(orientationFrame(orientation)), false, orientation);
  assert.equal(isPrincipalView(orientationFrame('current', { normal: [0, -1, 0.3], up: [0, 0, 1] })), false, 'an inclined view of the current orientation');
  for (const projection of ['first', 'third']) {
    const side = sheetFrames(sheetWith(projection, { step: [1, 0] }).drawings.sheets[0]).get('v2');
    const above = sheetFrames(sheetWith(projection, { step: [0, 1] }).drawings.sheets[0]).get('v2');
    const corner = sheetFrames(sheetWith(projection, { step: [1, 1] }).drawings.sheets[0]).get('v2');
    assert.equal(isPrincipalView(side), true, `${projection}: a side view`);
    assert.equal(isPrincipalView(above), true, `${projection}: a view above`);
    assert.equal(isPrincipalView(corner), false, `${projection}: a diagonal (isometric) view`);
  }
  // First and third angle put the side view on opposite sides: the view to the right looks from the left in first angle.
  const first = sheetFrames(sheetWith('first', { step: [1, 0] }).drawings.sheets[0]).get('v2');
  const third = sheetFrames(sheetWith('third', { step: [1, 0] }).drawings.sheets[0]).get('v2');
  assert.deepEqual(first.normal.map((value) => 0 - value + 0), third.normal.map((value) => value + 0));
});

test('in an isometric view a distance between points at different depths is PROJ, one in a plane parallel to the view is a true size, a length stays TL', () => {
  const features = [boxStep()];
  const frame = orientationFrame('iso-top-right');
  const iso = analyze(features, frame);
  const top = lineFrom([0, 0, 10], [30, 0, 10]), back = lineFrom([0, 20, 0], [30, 20, 0]), side = lineFrom([0, 0, 0], [0, 0, 10]);
  // The iso-top-right view looks from (1, -1, 1): the corners (30, 20, 0) and (0, 0, 10) are at the same depth, x - y + z = 10.
  const sameDepth = [pointRef(iso, back, 30, 20, 0), pointRef(iso, top, 0, 0, 10)];
  const { drawings, id } = sheetWith('first', { orientation: 'iso-top-right' });
  const sheet = add(drawings, id, [
    { kind: 'length', view: 'v1', refs: [edgeRef(iso, top)], at: [0, -10] },
    { kind: 'distance', view: 'v1', orient: 'aligned', refs: [pointRef(iso, top, 0, 0, 10), pointRef(iso, top, 30, 0, 10)], at: [0, -16] },
    { kind: 'distance', view: 'v1', orient: 'aligned', refs: sameDepth, at: [5, 5] },
    { kind: 'parallel', view: 'v1', refs: [edgeRef(iso, top), edgeRef(iso, back)], at: [20, 0] },
    { kind: 'angle', view: 'v1', refs: [edgeRef(iso, top), edgeRef(iso, side)], at: [3, 3] },
  ]).sheets[0];
  const [length, along, trueSize, parallel, angle] = [...measureSheet(sheet, new Map([['v1', { result: iso, state: 'current' }]])).values()];
  assert.deepEqual([length, along, trueSize, parallel, angle].map((item) => item.state), Array(5).fill('ok'));
  assert.equal(length.text, '30 TL', 'a foreshortened length keeps its true length, marked TL, and is not marked PROJ');
  assert.equal(length.projected, false);
  assert.equal(along.projected, true);
  assert.equal(along.text, `24.49 ${PROJECTED_MARK}`);
  near(trueSize.value, Math.hypot(30, 20, 10), 1e-9, 'points at one depth: the paper shows the true distance');
  assert.equal(trueSize.projected, false, 'a true size is not labelled');
  assert.doesNotMatch(trueSize.text, /PROJ|TL/);
  assert.equal(parallel.projected, true, 'two parallel edges at different depths');
  assert.match(parallel.text, / PROJ$/);
  assert.equal(angle.projected, true, 'the right angle of a box corner seen in isometric is not 90° on paper');
  assert.match(angle.text, /° PROJ$/);
  assert.ok(Math.abs(angle.value - 90) > 1, `${angle.value}`);
});

for (const projection of ['first', 'third']) {
  test(`${projection} angle: the side view's distances are not marked, the diagonal view's projected ones are, the same on paper and in every writer`, () => {
    const features = [boxStep(), hole];
    for (const step of [[1, 0], [1, 1]]) {
      const { drawings, id } = sheetWith(projection, { step });
      const frame = sheetFrames(drawings.sheets[0]).get('v2');
      const result = analyze(features, frame);
      // Two corners of the box at different depths in every view of it: (0, 0, 0) and (30, 20, 10).
      const a = pointRef(result, lineFrom([0, 0, 0], [30, 0, 0]), 0, 0, 0), b = pointRef(result, lineFrom([0, 20, 10], [30, 20, 10]), 30, 20, 10);
      const sheet = add(drawings, id, [{ kind: 'distance', view: 'v2', orient: 'horizontal', refs: [a, b], at: [0, 30] }]).sheets[0];
      const results = new Map([['v2', { result, state: 'current' }]]);
      const [item] = [...measureSheet(sheet, results).values()];
      assert.equal(item.state, 'ok');
      const pictorial = step[0] !== 0 && step[1] !== 0;
      assert.equal(item.projected, pictorial, `${projection} ${step}`);
      if (!pictorial) assert.equal(item.text, valueText('distance', item.value, DIM_STYLE), 'a principal view: plain number');
      // The plot and the three writers carry the same text.
      const plot = plotSheet(sheet, results, { index: 0, count: 1 });
      assert.deepEqual(plot.annotations.map((entry) => entry.text), [item.text]);
      const text = item.text.replace(/[()\\]/g, '\\$&');
      assert.match(writeSvg(plot), new RegExp(`>${text}</text>`));
      assert.match(new TextDecoder('latin1').decode(writePdf([plot], { now })), new RegExp(`\\(${text}\\) Tj`));
      assert.match(writeDxf(plot).text, new RegExp(`\\n1\\n${text}\\n`));
    }
  });
}

test('in a principal view nothing is PROJ, whatever the depths; an angle of edges parallel to an inclined view is its true angle', () => {
  const front = orientationFrame('front');
  const point = (x, y, z) => ({ b: 'f1', e: 0, p: 'a', g: { a: [x, y, z], m: [x + 1, y, z], b: [x + 2, y, z], k: 'line' } });
  const distance = { kind: 'distance', orient: 'aligned', refs: [point(0, 0, 0), point(10, 20, 5)], at: [0, 5] };
  const measured = measureAnnotation(distance, distance.refs.map((ref) => ref.g), front, distance.at);
  assert.equal(measured.projected, undefined);
  // An inclined frame, and two lines in a plane parallel to it (at different depths): their angle on paper is their true angle.
  const frame = orientationFrame('current', { normal: [0, -1, 1], up: [0, 1, 1] });
  assert.equal(isPrincipalView(frame), false);
  const lineAlong = (origin, d) => ({ b: 'f1', e: 0, g: { a: origin, m: origin.map((value, i) => value + d[i] / 2), b: origin.map((value, i) => value + d[i]), k: 'line' } });
  const inPlane = { kind: 'angle', refs: [lineAlong([0, 0, 0], [10, 0, 0]), lineAlong([0, 3, -3], [5, 5, 5])], at: [2, 2] };
  const true_ = measureAnnotation(inPlane, inPlane.refs.map((ref) => ref.g), frame, inPlane.at);
  assert.equal(true_.projected, undefined);
  near(true_.value, Math.acos(5 / Math.hypot(5, 5, 5)) * 180 / Math.PI, 1e-9);
  const tilted = { ...inPlane, refs: [lineAlong([0, 0, 0], [10, 0, 0]), lineAlong([0, 0, 0], [0, 0, 10])] };
  assert.equal(measureAnnotation(tilted, tilted.refs.map((ref) => ref.g), frame, tilted.at).projected, true);
  assert.equal(valueText('angle', 45, DIM_STYLE, { projected: true }), '45° PROJ');
  assert.equal(valueText('length', 30, DIM_STYLE, { trueLength: true, projected: true }), '30 TL', 'TL wins: a length states its true size');
});

// ---- Dimensions in millimetres -------------------------------------------------------------------------------------------------------
test('the units line sits above the title block when that is clear, and moves to the next clear place when a view or a note is there', () => {
  const { drawings, id } = sheetWith('first');
  const ref = { b: 'f1', e: 0, g: { a: [0, 0, 0], m: [15, 0, 0], b: [30, 0, 0], k: 'line' } };
  const sheet = add(drawings, id, [{ kind: 'length', view: 'v1', refs: [ref], at: [0, -10] }]).sheets[0];
  const paper = [420, 297];
  const [tx0, , , ty1] = titleBlockCells(paper).box;
  const plain = unitsText(sheet);
  assert.deepEqual(plain.at, [tx0 + 1.5, ty1 + 2]);
  assert.equal(plain.text, 'Dimensions in millimetres');
  assert.equal(unitsText({ ...sheet, annotations: [{ ...sheet.annotations[0], kind: 'note', refs: [], text: 'x' }] }), null, 'no line without a dimension');
  // A view whose line work covers that place: the line goes to the next place, clear of it and inside the border.
  const result = { curves: [], centres: [], model: {}, anchor: [0, 0], extent: { min: [-40, -20], max: [40, 20] } };
  const moved = { ...sheet, views: [{ ...sheet.views[0], at: [260, 60] }] };
  const plot = plotSheet(moved, new Map([['v1', { result, state: 'current', note: 'Not drawn (mesh bodies have no exact edges): Part' }]]), { index: 0, count: 1 });
  const units = plot.texts.find((text) => text.text === 'Dimensions in millimetres');
  assert.notDeepEqual(units.at, plain.at);
  const own = unitsOccupied({ texts: [units] })[0];
  const others = unitsOccupied({ views: plot.views.map((view) => view.box), texts: plot.texts.filter((text) => text !== units), strokes: plot.strokes, fills: plot.fills });
  for (const box of others) assert.ok(box[2] < own[0] || box[0] > own[2] || box[3] < own[1] || box[1] > own[3], `clear of ${box}`);
  assert.ok(own[0] >= MARGIN && own[1] >= MARGIN && own[2] <= paper[0] - MARGIN && own[3] <= paper[1] - MARGIN, 'inside the border');
  assert.ok(unitsPlaces(moved, own[2] - own[0]).some((place) => Math.abs(place[0] - units.at[0]) < 1e-9 && Math.abs(place[1] - units.at[1]) < 1e-9));
  // Every writer puts it where the plot does.
  assert.match(writeSvg(plot), />Dimensions in millimetres<\/text>/);
  assert.match(new TextDecoder('latin1').decode(writePdf([plot], { now })), /\(Dimensions in millimetres\) Tj/);
  const dxf = writeDxf(plot).text;
  const entity = dxf.match(/\n10\n([-0-9.]+)\n20\n([-0-9.]+)\n(?:30\n[-0-9.]+\n)?40\n[0-9.]+\n1\nDimensions in millimetres\n/);
  assert.ok(entity, 'a TEXT entity');
  near(Number(entity[1]), units.at[0], 1e-6); near(Number(entity[2]), units.at[1], 1e-6);
});

// ---- Deleting views ------------------------------------------------------------------------------------------------------------------
test('deleting a view takes the views projected from it and every dimension and note on them in one step; the words say so; one Undo brings all back', async () => {
  let { drawings, id } = sheetWith('third', { step: [1, 0] });
  ({ drawings } = addView(drawings, id, { kind: 'projected', parent: 'v1', step: [0, 1], at: [120, 260] }));
  const ref = { b: 'f1', e: 0, g: { a: [0, 0, 0], m: [15, 0, 0], b: [30, 0, 0], k: 'line' } };
  drawings = add(drawings, id, [
    { kind: 'length', view: 'v1', refs: [ref], at: [0, -10] },
    { kind: 'length', view: 'v2', refs: [ref], at: [0, -10] },
    { kind: 'note', view: 'v3', refs: [], at: [0, 20], text: 'Deburr' },
  ]);
  const sheet = drawings.sheets[0];
  const plan = deleteViewsPlan(sheet, ['v1']);
  assert.deepEqual(plan, { views: 1, projected: 2, dimensions: 2, notes: 1 });
  assert.equal(deleteViewsText(plan), '1 view and 2 views projected from them with 2 dimensions and 1 note on them (one Undo brings them all back)');
  assert.equal(deleteViewsText(deleteViewsPlan(sheet, ['v3'])), '1 view with 1 note on it (one Undo brings them all back)');
  assert.equal(deleteViewsText({ views: 1, projected: 0, dimensions: 0, notes: 0 }, { done: true }), '1 view deleted · Undo brings it back');
  const removed = deleteViews(drawings, id, ['v1']);
  assert.deepEqual(removed.plan, plan);
  assert.equal(removed.drawings.sheets[0].views.length, 0);
  assert.equal(removed.drawings.sheets[0].annotations, undefined);

  const kernel = { cancel() {}, async evaluate(features) { return { features: features.map((feature) => feature.id), volume: 1 }; } };
  const editor = createEditor(kernel);
  assert.equal(editor.begin(boxStep()), true);
  assert.equal(await editor.apply(editor.state.draft), true);
  assert.equal(editor.setMetadata(withDrawings(editor.state.metadata, drawings)), true);
  assert.equal(editor.setMetadata(withDrawings(editor.state.metadata, removed.drawings)), true);
  assert.equal(drawingsOf(editor.state.metadata).sheets[0].views.length, 0);
  await editor.undo();
  assert.deepEqual(drawingsOf(editor.state.metadata), drawings, 'one Undo brings back the views and their dimensions and notes');
});

// ---- A lost dimension's last value ---------------------------------------------------------------------------------------------------
test('a lost dimension shows its last value of this session, else its saved geometry\'s; the session\'s value is never stored', () => {
  const features = [boxStep(), hole];
  const top = analyze(features, orientationFrame('top'));
  const rim = edgeRef(top, (edge) => edge.k === 'circle' && Math.abs(edge.c[2] - 10) < 1e-9);
  const { drawings, id } = sheetWith('first', { orientation: 'top' });
  const sheet = add(drawings, id, [{ kind: 'diameter', view: 'v1', refs: [rim], at: [20, 20] }]).sheets[0];
  const before = structuredClone(sheet);
  const [found] = [...measureSheet(sheet, new Map([['v1', { result: top, state: 'current' }]])).values()];
  assert.equal(found.state, 'ok');
  assert.equal(found.valueFrom, undefined);
  // The hole gone: lost, with the saved geometry's value; with the session's memory, its last measured value.
  const plain = analyze([boxStep()], orientationFrame('top'));
  const results = new Map([['v1', { result: plain, state: 'current' }]]);
  const [stored] = [...measureSheet(sheet, results).values()];
  assert.equal(stored.state, 'lost');
  assert.equal(stored.valueFrom, 'stored');
  assert.equal(stored.text, 'Ø8');
  const [session] = [...measureSheet(sheet, results, { last: new Map([[found.annotation.id, { value: 9.5 }]]) }).values()];
  assert.equal(session.valueFrom, 'session');
  assert.equal(session.text, 'Ø9.5');
  // Switching a lost dimension must convert the cached size, even without any live geometry.
  for (const [oldKind, kind, value, expected] of [['diameter', 'radius', 9.5, 'R4.75'], ['radius', 'diameter', 4.75, 'Ø9.5']]) {
    const changed = { ...sheet, annotations: [{ ...sheet.annotations[0], kind }] };
    const last = new Map([[found.annotation.id, { value, kind: oldKind }]]);
    const [lost] = [...measureSheet(changed, results, { last }).values()];
    assert.equal(lost.text, expected);
  }
  const plot = plotSheet(sheet, results, { index: 0, count: 1, last: new Map([[found.annotation.id, { value: 9.5 }]]) });
  assert.ok(plot.strokes.some((stroke) => stroke.lost && stroke.annotation === found.annotation.id), 'struck through, in the lost style');
  assert.deepEqual(sheet, before, 'measuring never writes the value into the sheet');
  assert.throws(() => validateAnnotation({ ...sheet.annotations[0], value: 9.5 }, new Set(['v1'])), /unknown setting value/, 'and a file cannot carry one');
});

// ---- Partial arcs ---------------------------------------------------------------------------------------------------------------------
test('the spans of a circle\'s pieces on paper, and which side a diameter\'s single arrow goes to', () => {
  const front = orientationFrame('top'); // looks down -Z: x right, y up
  const arc = (a, m, b, x = [0, 0, 1]) => ({ k: 'circle', a, m, b, c: [0, 0, 0], x, r: 1 });
  const s = Math.SQRT1_2;
  // A quarter from +x to +y, right-handed about +Z (towards the viewer): counter-clockwise on paper.
  const quarter = circleSpans([arc([1, 0, 0], [s, s, 0], [0, 1, 0])], front);
  assert.equal(quarter.length, 1);
  near(quarter[0][0], 0); near(quarter[0][1], Math.PI / 2);
  // The same quarter described about -Z from its other end.
  const reversed = circleSpans([arc([0, 1, 0], [s, s, 0], [1, 0, 0], [0, 0, -1])], front);
  assert.ok(covers(reversed, Math.PI / 4) && !covers(reversed, Math.PI), JSON.stringify(reversed));
  assert.equal(circleSpans([arc([1, 0, 0], [-1, 0, 0], [1, 0, 0])], front), null, 'a whole circle');
  assert.equal(circleSpans([arc([1, 0, 0], [0, 1, 0], [-1, 0, 0]), arc([-1, 0, 0], [0, -1, 0], [1, 0, 0])], front), null, 'two halves are whole');
  assert.equal(singleArrowSide(quarter, [s, s]), 'near');
  assert.equal(singleArrowSide(quarter, [-s, -s]), 'far');
  assert.equal(singleArrowSide(null, [1, 0]), null);
  assert.equal(singleArrowSide([[0, 1.2 * Math.PI]], [1, 0]), null, 'both sides drawn: two arrows');
});

test('a diameter of a quarter arc or of a fillet\'s face is one arrow and a line shortened just past the centre; a whole hole keeps two', () => {
  const plate = boxStep({ length: 40, width: 30, height: 5 });
  const edges = evaluateDocument(resolveFeatures([plate])).edges;
  const corner = edges.find((edge) => edge.m[0] === 40 && edge.m[1] === 30 && edge.a[2] !== edge.b[2]);
  const features = [plate, { id: 'f2', type: 'round', body: 'f1', kind: 'fillet', size: 6, edges: [{ a: corner.a, m: corner.m, b: corner.b, d: corner.d }] }, { ...hole, id: 'f3', u: 12, v: 12 }];
  const top = analyze(features, orientationFrame('top'));
  const arc = edgeRef(top, (edge) => edge.k === 'circle' && Math.abs(edge.c[2] - 5) < 1e-9 && Math.abs(edge.r - 6) < 1e-9);
  const rim = edgeRef(top, (edge) => edge.k === 'circle' && Math.abs(edge.c[2] - 5) < 1e-9 && Math.abs(edge.r - 4) < 1e-9);
  const { drawings, id } = sheetWith('first', { orientation: 'top' });
  // The fillet's arc as a diameter (the user's choice), its label outside towards the arc, and inside; the whole hole.
  const sheet = add(drawings, id, [
    { kind: 'diameter', view: 'v1', refs: [arc], at: [12, 12] },
    { kind: 'diameter', view: 'v1', refs: [arc], at: [2, 2] },
    { kind: 'diameter', view: 'v1', refs: [rim], at: [12, 12] },
  ]).sheets[0];
  const view = sheet.views[0];
  const measured = [...measureSheet(sheet, new Map([['v1', { result: top, state: 'current' }]])).values()];
  assert.deepEqual(measured.map((item) => item.text), ['Ø12', 'Ø12', 'Ø8']);
  assert.ok(measured[0].shape.arcs?.length === 1, 'the quarter arc is not whole');
  assert.equal(measured[2].shape.arcs, undefined, 'the hole is whole');
  for (const item of measured.slice(0, 2)) {
    const graphics = annotationGraphics(item, DIM_STYLE, view);
    assert.equal(graphics.fills.length, 1, 'a single arrow');
    // No line reaches the far side of the circle: the dimension line stops at most HALF_OVERSHOOT past the centre.
    const c = item.place(item.shape.c), u = (() => { const l = Math.hypot(...item.annotation.at); return [item.annotation.at[0] / l, item.annotation.at[1] / l]; })();
    const back = Math.max(...graphics.strokes.flatMap((stroke) => [stroke.curve.a, stroke.curve.b]).map((p) => -((p[0] - c[0]) * u[0] + (p[1] - c[1]) * u[1])));
    assert.ok(back <= HALF_OVERSHOOT + 1e-9, `${back}`);
  }
  assert.equal(annotationGraphics(measured[2], DIM_STYLE, view).fills.length, 2, 'a whole circle: two arrows');

  // The fillet's face from the front as a diameter: its silhouette on one side only.
  const front = analyze(features, orientationFrame('front'));
  const faceIndex = front.model.f1.faces.findIndex((face) => face.y && Math.abs(face.y.r - 6) < 1e-9);
  assert.ok(faceIndex >= 0);
  const faceRef = refFromSource(front, { b: 'f1', f: faceIndex });
  const frontSheet = add(sheetWith('first').drawings, sheetWith('first').id, [{ kind: 'diameter', view: 'v1', refs: [faceRef], at: [0, 15] }]).sheets[0];
  const [band] = [...measureSheet(frontSheet, new Map([['v1', { result: front, state: 'current' }]])).values()];
  assert.equal(band.state, 'ok');
  assert.ok(['p', 'q'].includes(band.shape.half), JSON.stringify(band.shape));
  assert.equal(annotationGraphics(band, DIM_STYLE, frontSheet.views[0]).fills.length, 1);
  // Another full cylinder on the same axis, beyond this fillet, cannot supply the missing silhouette at the arrow.
  const separate = structuredClone(front);
  const extra = structuredClone(separate.model.f1.faces[faceIndex]);
  delete extra.n;
  extra.y.w = extra.y.t = 2 * Math.PI;
  extra.y.v = [100, 110];
  extra.c = extra.y.p.map((v, i) => v + 105 * extra.y.x[i]);
  separate.model.f1.faces.push(extra);
  const [isolated] = [...measureSheet(frontSheet, new Map([['v1', { result: separate, state: 'current' }]])).values()];
  assert.equal(isolated.shape.half, band.shape.half);
  // The hole's wall from the front is whole: two arrows.
  const wallIndex = front.model.f1.faces.findIndex((face) => face.y && Math.abs(face.y.r - 4) < 1e-9);
  const wallSheet = add(sheetWith('first').drawings, sheetWith('first').id, [{ kind: 'diameter', view: 'v1', refs: [refFromSource(front, { b: 'f1', f: wallIndex })], at: [0, 15] }]).sheets[0];
  const [wall] = [...measureSheet(wallSheet, new Map([['v1', { result: front, state: 'current' }]])).values()];
  assert.equal(wall.shape.half, undefined);
  assert.equal(annotationGraphics(wall, DIM_STYLE, wallSheet.views[0]).fills.length, 2);
});

// ---- Ø or R, the user's choice --------------------------------------------------------------------------------------------------------
test('Ø or R switched by the user is the dimension\'s stored kind: one edit, kept through the file, measured as stored', () => {
  assert.equal(switchedRadialKind({ kind: 'diameter' }), 'radius');
  assert.equal(switchedRadialKind({ kind: 'radius' }), 'diameter');
  assert.equal(switchedRadialKind({ kind: 'length' }), null);
  const features = [boxStep(), hole];
  const top = analyze(features, orientationFrame('top'));
  const rim = edgeRef(top, (edge) => edge.k === 'circle' && Math.abs(edge.c[2] - 10) < 1e-9);
  const { drawings, id } = sheetWith('first', { orientation: 'top' });
  const placed = add(drawings, id, [{ kind: 'diameter', view: 'v1', refs: [rim], at: [20, 20] }]);
  const switched = updateAnnotation(placed, id, 'a1', { kind: switchedRadialKind(placed.sheets[0].annotations[0]) });
  assert.equal(switched.sheets[0].annotations[0].kind, 'radius');
  assert.deepEqual(switched.sheets[0].annotations[0].refs, placed.sheets[0].annotations[0].refs, 'nothing else changes');
  const text = serializeProject({ name: 'Choice', features, metadata: withDrawings({}, switched), timelinePosition: features.length }, { now });
  const reopened = drawingsOf(parseProject(text).metadata);
  assert.equal(reopened.sheets[0].annotations[0].kind, 'radius', 'the saved R is kept on reopen');
  const [item] = [...measureSheet(reopened.sheets[0], new Map([['v1', { result: top, state: 'current' }]])).values()];
  assert.equal(item.text, 'R4', 'measured as stored, not by the rule (which gives a whole hole Ø)');
});

// ---- Centre lines ---------------------------------------------------------------------------------------------------------------------
test('no centre line on a fillet\'s face seen from the side; a hole and a shaft keep theirs', () => {
  const plate = boxStep({ length: 40, width: 30, height: 5 });
  const edges = evaluateDocument(resolveFeatures([plate])).edges;
  const corner = edges.find((edge) => edge.m[0] === 40 && edge.m[1] === 30 && edge.a[2] !== edge.b[2]);
  const features = [plate, { id: 'f2', type: 'round', body: 'f1', kind: 'fillet', size: 6, edges: [{ a: corner.a, m: corner.m, b: corner.b, d: corner.d }] }, { ...hole, id: 'f3', u: 12, v: 12 }];
  for (const orientation of ['front', 'right']) {
    const result = analyze(features, orientationFrame(orientation));
    const faceOf = (item) => result.model[item.s.b]?.faces[item.s.f];
    const lines = result.centres.filter((item) => item.kind === 'line');
    assert.ok(lines.some((item) => Math.abs(faceOf(item)?.y?.r - 4) < 1e-9), `${orientation}: the hole has its centre line`);
    assert.ok(!lines.some((item) => Math.abs(faceOf(item)?.y?.r - 6) < 1e-9), `${orientation}: the fillet has none`);
  }
  const shaft = { id: 'f1', type: 'cylinder', operation: 'new', placement: XY, u: 0, v: 0, diameter: 10, height: 30 };
  const side = analyze([shaft], orientationFrame('front'));
  assert.equal(side.centres.filter((item) => item.kind === 'line').length, 1, 'a shaft from the side');
});
