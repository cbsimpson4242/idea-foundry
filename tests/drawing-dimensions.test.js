// Dimensions measured on the exact model (docs/DRAWINGS.md, "Dimensions and notes"), against the real kernel: each kind's value on
// known solids (a box with a hole, a filleted plate, a cylinder, an angled cut), the measuring rules (projected distances, true length
// marked TL), the view's scale, following the model through edits (a resize, a step inserted upstream, a pattern's count), the lost
// state (kept, drawn where it was with its last value struck through) and re-attaching.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { readFile } from 'node:fs/promises';
import { resolveFeatures } from '../src/document.js';
import { createDocumentEvaluator, evaluateDocument, initializeKernel } from '../src/kernel.js';
import { orientationFrame, sheetFrames, viewRequest } from '../src/drawing-views.js';
import { EMPTY_DRAWINGS, addAnnotation, addSheet, addView, updateAnnotation, updateDimStyle } from '../src/drawing-sheet.js';
import { measureSheet, projector, refFromSource, refreshedRef, resolveRef } from '../src/drawing-measure.js';
import { plotSheet } from '../src/drawing-plot.js';

before(async () => initializeKernel({ wasmBinary: await readFile(new URL(import.meta.resolve('replicad-opencascadejs/wasm'))) }));
let evaluator;
before(() => { evaluator = createDocumentEvaluator(); });
after(() => evaluator.dispose());

const near = (actual, expected, tolerance = 1e-9, what = '') => assert.ok(Math.abs(actual - expected) <= tolerance, `${what} ${actual} vs ${expected}`);
const XY = { origin: 'XY' };
const boxStep = (rest = {}) => ({ id: 'f1', type: 'box', operation: 'new', placement: XY, u: 0, v: 0, length: 30, width: 20, height: 10, ...rest });
const hole = { id: 'f2', type: 'cylinder', operation: 'cut', placement: XY, u: 15, v: 10, diameter: 8, height: 40, lift: -10 };
const view = (features, orientation) => evaluator.analyze(resolveFeatures(features), viewRequest(orientationFrame(orientation), null));
// A sheet with one base view (v1) of `orientation` at `scale`.
function sheetOf(orientation, scale = 1) {
  const { drawings, id } = addSheet(EMPTY_DRAWINGS, { size: 'A3', projection: 'first', now: new Date(2026, 0, 2) });
  return { drawings: addView(drawings, id, { kind: 'base', orientation, scale, at: [200, 150], bodies: { mode: 'visible' } }).drawings, id };
}
// The edge of `body` in a result's model table whose ends satisfy `test`.
function edgeWhere(result, body, test) {
  const found = result.model[body].edges.map((edge, index) => ({ edge, index })).filter(({ edge }) => test(edge));
  assert.equal(found.length, 1, `one edge: ${found.length}`);
  return found[0].index;
}
const at = (p, x, y, z) => Math.abs(p[0] - x) < 1e-7 && Math.abs(p[1] - y) < 1e-7 && Math.abs(p[2] - z) < 1e-7;
const lineFrom = (from, to) => (edge) => edge.k === 'line' && ((at(edge.a, ...from) && at(edge.b, ...to)) || (at(edge.a, ...to) && at(edge.b, ...from)));
const ref = (result, body, index, options) => refFromSource(result, { b: body, e: index }, options);
// The measured annotations of a sheet whose only view has `result`.
const measure = (drawings, result) => measureSheet(drawings.sheets[0], new Map([['v1', { result, state: 'current' }]]));
function place(drawings, annotations) {
  let { drawings: current } = drawings;
  for (const annotation of annotations) current = addAnnotation(current, drawings.id, { view: 'v1', ...annotation }).drawings;
  return current;
}
// The end of a point reference (its start or end chosen by the stored chord) in model space.
const pointOf = (result, reference) => { const edge = result.model[reference.b].edges[reference.e]; return reference.p === 'a' ? edge.a : edge.b; };
const endAt = (result, reference, x, y, z) => ({ ...reference, p: at(pointOf(result, { ...reference, p: 'a' }), x, y, z) ? 'a' : 'b' });

test('a box with a hole, from the top: length, distances, parallel edges, diameter and radius are the model\'s', () => {
  const features = [boxStep(), hole];
  const top = view(features, 'top');
  const frontEdge = ref(top, 'f1', edgeWhere(top, 'f1', lineFrom([0, 0, 10], [30, 0, 10])));
  const backEdge = ref(top, 'f1', edgeWhere(top, 'f1', lineFrom([0, 20, 10], [30, 20, 10])));
  const rim = ref(top, 'f1', edgeWhere(top, 'f1', (edge) => edge.k === 'circle' && Math.abs(edge.c[2] - 10) < 1e-9));
  assert.ok(frontEdge.n && rim.n, 'the edges carry their persistent names');
  const corner = endAt(top, frontEdge, 0, 0, 10);
  const centre = { ...rim, p: 'c' };
  const drawings = place(sheetOf('top'), [
    { kind: 'length', refs: [frontEdge], at: [0, -12] },
    { kind: 'distance', refs: [corner, centre], at: [0, 25], orient: 'horizontal' },
    { kind: 'distance', refs: [corner, centre], at: [-25, 0], orient: 'vertical' },
    { kind: 'distance', refs: [corner, centre], at: [5, -5], orient: 'aligned' },
    { kind: 'parallel', refs: [frontEdge, backEdge], at: [40, 0] },
    { kind: 'diameter', refs: [rim], at: [20, 20] },
    { kind: 'radius', refs: [rim], at: [2, 1] },
  ]);
  const measured = [...measure(drawings, top).values()];
  assert.deepEqual(measured.map((item) => item.state), Array(7).fill('ok'));
  const values = measured.map((item) => item.value);
  near(values[0], 30); near(values[1], 15); near(values[2], 10); near(values[3], Math.hypot(15, 10)); near(values[4], 20); near(values[5], 8); near(values[6], 4);
  assert.deepEqual(measured.map((item) => item.text), ['30', '15', '10', '18.03', '20', 'Ø8', 'R4']);
  assert.equal(measured[0].trueLength, false, 'an edge in the view plane is not marked');
});

test('the hole from the front: its silhouettes give its diameter; an edge seen at a slant gives its true length, marked TL', () => {
  const features = [boxStep(), hole];
  const front = view(features, 'front');
  const outline = front.curves.find((curve) => curve.c === 'outline-hidden');
  assert.ok(outline && outline.s.f !== undefined, 'a hidden silhouette of the hole links its face');
  const iso = view(features, 'iso-top-right');
  const frontEdge = ref(iso, 'f1', edgeWhere(iso, 'f1', lineFrom([0, 0, 10], [30, 0, 10])));
  const corner = endAt(iso, frontEdge, 0, 0, 10), far = endAt(iso, frontEdge, 30, 0, 10);
  const drawings = place(sheetOf('front'), [{ kind: 'diameter', refs: [refFromSource(front, outline.s)], at: [0, 20] }]);
  const [silhouette] = measure(drawings, front).values();
  assert.equal(silhouette.state, 'ok');
  near(silhouette.value, 8);
  assert.equal(silhouette.text, 'Ø8');
  const isoSheet = place(sheetOf('iso-top-right'), [
    { kind: 'length', refs: [frontEdge], at: [0, -10] },
    { kind: 'distance', refs: [corner, far], at: [0, -16], orient: 'aligned' },
  ]);
  const [length, projected] = measure(isoSheet, iso).values();
  near(length.value, 30);
  assert.equal(length.trueLength, true);
  assert.equal(length.text, '30 TL');
  // The projected length of the same edge is what the paper shows: 30 cos(angle to the view plane).
  const frame = orientationFrame('iso-top-right');
  near(projected.value, 30 * Math.sqrt(1 - frame.normal[0] ** 2), 1e-9);
  assert.equal(projected.text, '24.49');
});

test('a filleted plate: the radius of the round seen along its axis', () => {
  const plate = boxStep({ length: 40, width: 30, height: 5 });
  const edges = evaluateDocument(resolveFeatures([plate])).edges;
  const corner = edges.find((edge) => edge.m[0] === 40 && edge.m[1] === 30 && edge.a[2] !== edge.b[2]);
  const features = [plate, { id: 'f2', type: 'round', body: 'f1', kind: 'fillet', size: 6, edges: [{ a: corner.a, m: corner.m, b: corner.b, d: corner.d }] }];
  const top = view(features, 'top');
  const arc = ref(top, 'f1', edgeWhere(top, 'f1', (edge) => edge.k === 'circle' && Math.abs(edge.c[2] - 5) < 1e-9));
  const [radius] = measure(place(sheetOf('top'), [{ kind: 'radius', refs: [arc], at: [10, 10] }]), top).values();
  near(radius.value, 6);
  assert.equal(radius.text, 'R6');
  // From the front the same arc is seen edge-on: a radius cannot be shown there, and the dimension says why instead of a number.
  const frontView = view(features, 'front');
  const [slanted] = measure(place(sheetOf('front'), [{ kind: 'radius', refs: [arc], at: [10, 10] }]), frontView).values();
  assert.equal(slanted.state, 'lost');
  assert.match(slanted.reason, /not seen along its axis/);
});

test('a cylinder: Ø from its end circle and from its silhouettes', () => {
  const features = [{ id: 'f1', type: 'cylinder', operation: 'new', placement: XY, u: 0, v: 0, diameter: 20, height: 12 }];
  const top = view(features, 'top');
  const rim = ref(top, 'f1', edgeWhere(top, 'f1', (edge) => edge.k === 'circle' && Math.abs(edge.c[2] - 12) < 1e-9));
  near([...measure(place(sheetOf('top'), [{ kind: 'diameter', refs: [rim], at: [15, 15] }]), top).values()][0].value, 20);
  const side = view(features, 'front');
  const outline = side.curves.find((curve) => curve.c === 'outline');
  const [diameter] = measure(place(sheetOf('front'), [{ kind: 'diameter', refs: [refFromSource(side, outline.s)], at: [0, 20] }]), side).values();
  near(diameter.value, 20);
  // The silhouettes are 20 mm apart on the paper at 1:1.
  near(Math.hypot(...[0, 1].map((i) => diameter.place(diameter.shape.p)[i] - diameter.place(diameter.shape.q)[i])), 20);
});

test('an angled cut: the angle between the chamfer and the top, in the quadrant the label is in', () => {
  const plain = boxStep();
  const edges = evaluateDocument(resolveFeatures([plain])).edges;
  const top = edges.find((edge) => edge.a[2] === 10 && edge.b[2] === 10 && edge.m[1] === 0);
  const features = [plain, { id: 'f2', type: 'round', body: 'f1', kind: 'chamfer', size: 2.5, size2: 5, edges: [{ a: top.a, m: top.m, b: top.b, d: top.d }] }];
  const right = view(features, 'right');
  const slanted = edgeWhere(right, 'f1', (edge) => edge.k === 'line' && Math.abs(edge.a[0] - 30) < 1e-9 && Math.abs(edge.b[0] - 30) < 1e-9 && Math.abs(edge.a[1] - edge.b[1]) > 1e-6 && Math.abs(edge.a[2] - edge.b[2]) > 1e-6);
  const chamfer = right.model.f1.edges[slanted];
  const high = chamfer.a[2] > chamfer.b[2] ? chamfer.a : chamfer.b, low = chamfer.a[2] > chamfer.b[2] ? chamfer.b : chamfer.a;
  const dy = high[1] - low[1], dz = high[2] - low[2];
  assert.deepEqual([Math.abs(dy), Math.abs(dz)].sort(), [2.5, 5]);
  const topEdge = edgeWhere(right, 'f1', lineFrom([30, high[1], 10], [30, 20, 10]));
  const P = projector(orientationFrame('right'));
  // The label inside the profile at the vertex: between the chamfer (down to the front) and the top (back).
  const v = P(high), toLow = P(low), toBack = P([30, 20, 10]);
  const unit = (a) => { const l = Math.hypot(...a); return [a[0] / l, a[1] / l]; };
  const d1 = unit([toLow[0] - v[0], toLow[1] - v[1]]), d2 = unit([toBack[0] - v[0], toBack[1] - v[1]]);
  const inside = [(d1[0] + d2[0]) * 8, (d1[1] + d2[1]) * 8];
  const drawings = place(sheetOf('right'), [
    { kind: 'angle', refs: [ref(right, 'f1', slanted), ref(right, 'f1', topEdge)], at: inside },
    { kind: 'angle', refs: [ref(right, 'f1', slanted), ref(right, 'f1', topEdge)], at: [-inside[0], -inside[1]] },
  ]);
  const [interior, opposite] = measure(drawings, right).values();
  const expected = 180 - Math.atan2(Math.abs(dz), Math.abs(dy)) * 180 / Math.PI;
  near(interior.value, expected, 1e-9, 'interior angle');
  near(opposite.value, expected, 1e-9, 'the vertically opposite quadrant has the same angle');
  // The other two quadrants give its supplement.
  const across = place(sheetOf('right'), [{ kind: 'angle', refs: [ref(right, 'f1', slanted), ref(right, 'f1', topEdge)], at: [(d1[0] - d2[0]) * 8, (d1[1] - d2[1]) * 8] }]);
  near([...measure(across, right).values()][0].value, 180 - expected, 1e-9);
});

test('the value is the model\'s at every scale; the dimension on paper scales with the view', () => {
  const features = [boxStep(), hole];
  const top = view(features, 'top');
  const frontEdge = ref(top, 'f1', edgeWhere(top, 'f1', lineFrom([0, 0, 10], [30, 0, 10])));
  const spans = [];
  for (const scale of [0.5, 1, 2, 5]) {
    const drawings = place(sheetOf('top', scale), [{ kind: 'length', refs: [frontEdge], at: [0, -12] }]);
    const [item] = measure(drawings, top).values();
    near(item.value, 30);
    assert.equal(item.text, '30');
    const plot = plotSheet(drawings.sheets[0], new Map([['v1', { result: top, state: 'current' }]]));
    const tips = plot.fills.map((fill) => fill.points[0]);
    spans.push(Math.abs(tips[1][0] - tips[0][0]));
  }
  spans.forEach((span, index) => near(span, 30 * [0.5, 1, 2, 5][index], 1e-9));
});

test('dimensions follow the model: a resize, a step inserted upstream and a pattern\'s count', () => {
  const top = view([boxStep(), hole], 'top');
  const frontIndex = edgeWhere(top, 'f1', lineFrom([0, 0, 10], [30, 0, 10]));
  const frontEdge = ref(top, 'f1', frontIndex);
  const rim = ref(top, 'f1', edgeWhere(top, 'f1', (edge) => edge.k === 'circle' && Math.abs(edge.c[2] - 10) < 1e-9));
  const corner = endAt(top, frontEdge, 0, 0, 10);
  const drawings = place(sheetOf('top', 2), [
    { kind: 'length', refs: [frontEdge], at: [0, -12] },
    { kind: 'distance', refs: [corner, { ...rim, p: 'c' }], at: [0, 25], orient: 'horizontal' },
    { kind: 'diameter', refs: [rim], at: [20, 20] },
  ]);
  // Resized: 50 long, the hole moved to x 25 and made 10 across.
  const resized = view([boxStep({ length: 50 }), { ...hole, u: 25, diameter: 10 }], 'top');
  const after = [...measure(drawings, resized).values()];
  assert.deepEqual(after.map((item) => item.state), ['ok', 'ok', 'ok']);
  assert.deepEqual(after.map((item) => item.text), ['50', '25', 'Ø10']);
  assert.ok(after.every((item) => item.found.every((found) => found.by === 'name')), 'found by name');
  // The dimension line moved with the edge: its arrow tips are the new edge's ends on the sheet (2:1).
  const plot = plotSheet(drawings.sheets[0], new Map([['v1', { result: resized, state: 'current' }]]));
  const tips = plot.fills.filter((fill) => fill.annotation === 'a1').map((fill) => fill.points[0][0]).sort((a, b) => a - b);
  const frame = orientationFrame('top');
  const toSheet = (x) => 200 + 2 * (x - resized.anchor[0]) * frame.right[0];
  near(tips[0], toSheet(0)); near(tips[1], toSheet(50));
  // A step inserted upstream (a notch cut before the hole) renumbers the box's edges; the names still find them.
  const notch = { id: 'f3', type: 'box', operation: 'cut', placement: XY, u: -5, v: 15, length: 10, width: 10, height: 30, lift: -10 };
  const inserted = view([boxStep(), notch, hole], 'top');
  const found = resolveRef(inserted, frontEdge);
  assert.equal(found.by, 'name');
  assert.notEqual(found.index, frontIndex, 'the edge has another index now');
  assert.deepEqual([...measure(drawings, inserted).values()].map((item) => [item.state, item.text]), [['ok', '30'], ['ok', '15'], ['ok', 'Ø8']]);

  // A pattern's instances: a dimension on the second copy is lost when the count drops to 2 and found again when it is 3 again.
  const small = boxStep({ length: 10, width: 10, height: 5 });
  const pattern = (count) => ({ id: 'p1', type: 'pattern', kind: 'rectangular', objectType: 'bodies', objects: ['f1'], directions: [{ reference: { origin: 'X' }, count, spacing: 15 }] });
  const three = view([small, pattern(3)], 'top');
  const copyBody = Object.keys(three.model).find((id) => id !== 'f1' && three.model[id].edges.some((edge) => at(edge.a, 30, 0, 5) || at(edge.b, 30, 0, 5)));
  const firstBody = Object.keys(three.model).find((id) => id !== 'f1' && id !== copyBody);
  const copyEdge = ref(three, copyBody, edgeWhere(three, copyBody, lineFrom([30, 0, 5], [40, 0, 5])));
  const firstEdge = ref(three, firstBody, edgeWhere(three, firstBody, lineFrom([15, 0, 5], [25, 0, 5])));
  const original = ref(three, 'f1', edgeWhere(three, 'f1', lineFrom([0, 0, 5], [10, 0, 5])));
  const row = place(sheetOf('top'), [{ kind: 'length', refs: [original], at: [0, -8] }, { kind: 'length', refs: [firstEdge], at: [0, -8] }, { kind: 'length', refs: [copyEdge], at: [0, -8] }]);
  assert.deepEqual([...measure(row, three).values()].map((item) => item.state), ['ok', 'ok', 'ok']);
  const two = view([small, pattern(2)], 'top');
  const dropped = [...measure(row, two).values()];
  assert.deepEqual(dropped.map((item) => item.state), ['ok', 'ok', 'lost']);
  assert.match(dropped[2].reason, /body is not drawn/);
  assert.equal(dropped[2].text, '10', 'a lost dimension keeps its last value');
  const four = view([small, pattern(4)], 'top');
  assert.deepEqual([...measure(row, four).values()].map((item) => item.state), ['ok', 'ok', 'ok'], 'a larger count keeps every copy');
});

test('lost geometry: kept, drawn where it was with its last value struck through, never attached to another edge; re-attached by new picks', () => {
  const plain = boxStep();
  const top = view([plain], 'top');
  const frontIndex = edgeWhere(top, 'f1', lineFrom([0, 0, 10], [30, 0, 10]));
  const drawings = place(sheetOf('top'), [{ kind: 'length', refs: [ref(top, 'f1', frontIndex)], at: [0, -12] }, { kind: 'note', refs: [ref(top, 'f1', frontIndex, { u: 0.5 })], at: [10, -30], text: 'Sharp edge' }]);
  // The edge is rounded away: its name and its coordinates find nothing, and no other edge is taken in its place.
  const edges = evaluateDocument(resolveFeatures([plain])).edges;
  const edge = edges.find((item) => item.a[2] === 10 && item.b[2] === 10 && item.m[1] === 0);
  const rounded = view([plain, { id: 'f2', type: 'round', body: 'f1', kind: 'fillet', size: 2, edges: [{ a: edge.a, m: edge.m, b: edge.b, d: edge.d }] }], 'top');
  const [length, note] = measure(drawings, rounded).values();
  assert.equal(length.state, 'lost');
  assert.match(length.reason, /edge is gone/);
  assert.equal(length.text, '30', 'its last value');
  assert.equal(note.state, 'lost', 'a note whose leader lost its edge is marked too');
  assert.equal(note.text, 'Sharp edge');
  // The session's memory of what it showed last wins over the stored geometry.
  // (The memory holds the number it measured, so the text follows the sheet's style when it is drawn.)
  const remembered = measureSheet(drawings.sheets[0], new Map([['v1', { result: rounded, state: 'current' }]]), { last: new Map([['a1', { value: 31.5 }]]) });
  assert.equal(remembered.get('a1').text, '31.5');
  // After a change of precision and units, the remembered value is written in them, not as it was shown before.
  const restyled = updateDimStyle(drawings, drawings.sheets[0].id, { decimals: 0, units: 'cm' });
  const later = measureSheet(restyled.sheets[0], new Map([['v1', { result: rounded, state: 'current' }]]), { last: new Map([['a1', { value: 31.5 }]]) });
  assert.equal(later.get('a1').text, '3');
  const finer = measureSheet(updateDimStyle(drawings, drawings.sheets[0].id, { decimals: 3, units: 'in' }).sheets[0], new Map([['v1', { result: rounded, state: 'current' }]]), { last: new Map([['a1', { value: 31.5 }]]) });
  assert.equal(finer.get('a1').text, '1.24');
  const plot = plotSheet(drawings.sheets[0], new Map([['v1', { result: rounded, state: 'current' }]]));
  assert.deepEqual(plot.annotations.map((item) => item.state), ['lost', 'lost']);
  const struck = plot.strokes.filter((stroke) => stroke.annotation === 'a1' && stroke.lost);
  const text = plot.texts.find((item) => item.annotation === 'a1');
  assert.ok(struck.some((stroke) => stroke.curve.kind === 'line' && Math.abs(stroke.curve.a[1] - stroke.curve.b[1]) < 1e-9 && stroke.curve.a[1] > text.at[1] && stroke.curve.a[0] === text.at[0]), 'the value is struck through');
  // Re-attached to the round's straight edge that is still there (the back edge): ok again, the same id and position.
  const back = edgeWhere(rounded, 'f1', lineFrom([0, 20, 10], [30, 20, 10]));
  const reattached = updateAnnotation(drawings, drawings.sheets[0].id, 'a1', { refs: [ref(rounded, 'f1', back)] });
  const [fixed] = measure(reattached, rounded).values();
  assert.equal(fixed.state, 'ok');
  assert.equal(fixed.text, '30');
  assert.deepEqual(reattached.sheets[0].annotations[0].at, [0, -12]);
});

test('a reference brought up to date keeps the end it was picked on, also when the edge comes back the other way round', () => {
  const top = view([boxStep()], 'top');
  const index = edgeWhere(top, 'f1', lineFrom([0, 0, 10], [30, 0, 10]));
  const picked = endAt(top, ref(top, 'f1', index), 0, 0, 10);
  // The same edge stored reversed (as a rebuilt edge may be): its start is now the far end, and the point is still x = 0.
  const reversed = { ...picked, g: { ...picked.g, a: picked.g.b, b: picked.g.a }, p: picked.p === 'a' ? 'b' : 'a' };
  const found = resolveRef(top, reversed);
  const refreshed = refreshedRef(reversed, found);
  const edge = top.model.f1.edges[found.index];
  const point = refreshed.p === 'a' ? edge.a : edge.b;
  assert.ok(at(point, 0, 0, 10), JSON.stringify(point));
  const frames = sheetFrames(sheetOf('top').drawings.sheets[0]);
  assert.ok(frames.get('v1'));
});

test('the Dimension tool: what is under the pointer, and the dimension one or two picks and the label make', async () => {
  const { dimensionFor, pickAt } = await import('../src/drawing-dimension-tool.js');
  const features = [boxStep(), hole];
  const top = view(features, 'top');
  const { drawings } = sheetOf('top', 2);
  const sheet = drawings.sheets[0], v1 = sheet.views[0], frame = sheetFrames(sheet).get('v1');
  // Sheet point of a model point (x, y) of the top view at 2:1 about the bodies' centre.
  const S = (x, y) => [v1.at[0] + 2 * (x - top.anchor[0]), v1.at[1] + 2 * (y - top.anchor[1])];
  const pickOf = (x, y) => pickAt(sheet, v1, top, frame, S(x, y), { pointReach: 1.5, curveReach: 1.2 });
  const corner = pickOf(0, 0), centre = pickOf(15, 10), front = pickOf(10, 0), back = pickOf(10, 20), left = pickOf(0, 6), rim = pickOf(19, 10);
  assert.equal(corner.kind, 'point');
  assert.deepEqual([centre.kind, centre.p], ['point', 'c']);
  assert.deepEqual([front.kind, rim.kind], ['curve', 'curve']);
  assert.equal(pickOf(8, 8), null, 'nothing inside the face');
  const kind = (picks, label) => { const made = dimensionFor(sheet, v1, top, frame, picks, S(...label)); return made.annotation ? [made.annotation.kind, made.annotation.orient ?? ''] : made.need ? ['need'] : ['error', made.error]; };
  assert.deepEqual(kind([front], [10, -6]), ['length', '']);
  assert.deepEqual(kind([front], [-6, -3]), ['length', ''], 'a horizontal line beside itself is still its length');
  assert.deepEqual(kind([left], [-6, 6]), ['length', '']);
  assert.deepEqual(kind([corner], [5, 5]), ['need']);
  assert.deepEqual(kind([corner, centre], [7, 26]), ['distance', 'horizontal']);
  assert.deepEqual(kind([corner, centre], [-9, 5]), ['distance', 'vertical']);
  assert.deepEqual(kind([corner, centre], [30, 30]), ['distance', 'aligned']);
  assert.deepEqual(kind([corner, rim], [7, 26]), ['distance', 'horizontal'], 'a circle stands for its centre');
  assert.deepEqual(kind([front, back], [40, 10]), ['parallel', '']);
  assert.deepEqual(kind([front, left], [5, 5]), ['angle', '']);
  assert.deepEqual(kind([rim], [30, 30]), ['diameter', '']);
  assert.equal(kind([front, corner], [5, 5])[0], 'error', 'a point to an edge is not measured');
  // The label is where the click was: the anchor plus `at` is the click.
  const made = dimensionFor(sheet, v1, top, frame, [front], S(10, -6)).annotation;
  const [measured] = measureSheet({ ...sheet, annotations: [{ ...made, id: 'a1' }] }, new Map([['v1', { result: top, state: 'current' }]])).values();
  const label = measured.place(measured.anchor).map((value, i) => value + made.at[i]);
  near(label[0], S(10, -6)[0]); near(label[1], S(10, -6)[1]);
  // Resolving is done once per result for references that did not change (a dimension dragged keeps its refs).
  const memo = new WeakMap();
  const sheetWith = { ...sheet, annotations: [{ ...made, id: 'a1' }] };
  const first = measureSheet(sheetWith, new Map([['v1', { result: top, state: 'current' }]]), { memo }).get('a1').found;
  const moved = { ...sheetWith, annotations: [{ ...sheetWith.annotations[0], at: [3, -20] }] };
  assert.equal(measureSheet(moved, new Map([['v1', { result: top, state: 'current' }]]), { memo }).get('a1').found, first, 'not resolved again');
});

test('a view that draws no bodies keeps its dimensions as lost (deleted body, only meshes, timeline at its start) until they come back', () => {
  const top = view([boxStep()], 'top');
  const front = ref(top, 'f1', edgeWhere(top, 'f1', lineFrom([0, 0, 10], [30, 0, 10])));
  const drawings = place(sheetOf('top'), [{ kind: 'length', refs: [front], at: [0, -12] }, { kind: 'note', refs: [{ ...front, u: 0.5 }], at: [10, -30], text: 'Sharp edge' }]);
  const triangle = { id: 'f7', type: 'mesh', name: 'Triangle', vertices: [0, 0, 20, 10, 0, 20, 0, 10, 20], triangles: [0, 1, 2], groupAngle: 30 };
  const frame = orientationFrame('top');
  const nothing = {
    'its body deleted': evaluator.analyze(resolveFeatures([triangle]), viewRequest(frame, ['f1'])),
    'only a mesh body': evaluator.analyze(resolveFeatures([triangle]), viewRequest(frame, null)),
    'the timeline at its start': evaluator.analyze(resolveFeatures([]), viewRequest(frame, null)),
  };
  for (const [what, result] of Object.entries(nothing)) {
    assert.equal(result.anchor, null, `${what}: the kernel draws no body`);
    const measured = measure(drawings, result);
    assert.deepEqual([...measured.values()].map((item) => [item.state, item.reason, item.text]), [['lost', 'its view draws no bodies now', '30'], ['lost', 'its view draws no bodies now', 'Sharp edge']], what);
    const plot = plotSheet(drawings.sheets[0], new Map([['v1', { result, state: 'current' }]]));
    assert.ok(plot.texts.some((text) => text.annotation === 'a1' && text.text === '30'), `${what}: the length is drawn`);
  }
  // The body back: found again by its name.
  assert.deepEqual([...measure(drawings, view([boxStep()], 'top')).values()].map((item) => item.state), ['ok', 'ok']);
});

test('a part of a cylinder (a fillet\'s face) gives its radius R; a full cylinder and a full circle their diameter Ø', async () => {
  const { dimensionFor } = await import('../src/drawing-dimension-tool.js');
  const plate = boxStep({ length: 40, width: 30, height: 5 });
  const edges = evaluateDocument(resolveFeatures([plate])).edges;
  const corner = edges.find((edge) => edge.m[0] === 40 && edge.m[1] === 30 && edge.a[2] !== edge.b[2]);
  const features = [plate, { id: 'f2', type: 'round', body: 'f1', kind: 'fillet', size: 6, edges: [{ a: corner.a, m: corner.m, b: corner.b, d: corner.d }] }];
  const made = (orientation, result, pick) => {
    const { drawings } = sheetOf(orientation);
    const sheet = drawings.sheets[0];
    const v1 = sheet.views[0];
    const annotation = dimensionFor(sheet, v1, result, sheetFrames(sheet).get('v1'), [{ kind: 'curve', view: 'v1', ...pick }], [v1.at[0] + 30, v1.at[1] + 30]).annotation;
    const [measured] = measureSheet({ ...sheet, annotations: [{ ...annotation, id: 'a1' }] }, new Map([['v1', { result, state: 'current' }]])).values();
    return { kind: annotation.kind, state: measured.state, text: measured.text };
  };
  // The fillet's face is a quarter of a cylinder: seen from the front (its axis upright, in the view's plane) its silhouette gives R6.
  const front = view(features, 'front');
  const filletFace = front.model.f1.faces.findIndex((face) => face.y);
  near(front.model.f1.faces[filletFace].y.w, Math.PI / 2, 1e-9, 'the face covers a quarter turn');
  assert.deepEqual(made('front', front, { source: { b: 'f1', f: filletFace } }), { kind: 'radius', state: 'ok', text: 'R6' });
  // Its arc, seen along its axis from the top, gives R6 too.
  const top = view(features, 'top');
  const arc = edgeWhere(top, 'f1', (edge) => edge.k === 'circle' && Math.abs(edge.c[2] - 5) < 1e-9);
  assert.deepEqual(made('top', top, { source: { b: 'f1', e: arc } }), { kind: 'radius', state: 'ok', text: 'R6' });
  // A full cylinder: Ø20 from its silhouettes and from its end circle.
  const cylinder = [{ id: 'f1', type: 'cylinder', operation: 'new', placement: XY, u: 0, v: 0, diameter: 20, height: 12 }];
  const side = view(cylinder, 'front');
  const wall = side.model.f1.faces.findIndex((face) => face.y);
  near(side.model.f1.faces[wall].y.w, 2 * Math.PI, 1e-9, 'a full turn');
  assert.deepEqual(made('front', side, { source: { b: 'f1', f: wall } }), { kind: 'diameter', state: 'ok', text: 'Ø20' });
  const above = view(cylinder, 'top');
  const rim = edgeWhere(above, 'f1', (edge) => edge.k === 'circle' && Math.abs(edge.c[2] - 12) < 1e-9);
  assert.deepEqual(made('top', above, { source: { b: 'f1', e: rim } }), { kind: 'diameter', state: 'ok', text: 'Ø20' });
});

test('an edge split in two since it was dimensioned is lost, not taken as its nearer piece', () => {
  const long = boxStep({ length: 40 });
  const front = view([long], 'front');
  const topFront = ref(front, 'f1', edgeWhere(front, 'f1', lineFrom([0, 0, 10], [40, 0, 10])));
  assert.ok(topFront.n, 'picked by its name');
  const drawings = place(sheetOf('front'), [{ kind: 'length', refs: [topFront], at: [0, 12] }]);
  assert.equal([...measure(drawings, front).values()][0].text, '40');
  // A notch cut through the front at x 28 to 32 splits the edge into 0..28 and 32..40: both pieces carry its name, and the first is
  // clearly the nearer to where it was (what a Fillet takes). A dimension would silently measure 28 instead of 40: it is lost.
  const notched = view([long, { id: 'f2', type: 'box', operation: 'cut', placement: XY, u: 28, v: -1, length: 4, width: 6, height: 20 }], 'front');
  const pieces = notched.model.f1.edges.filter((edge) => edge.k === 'line' && Math.abs(edge.a[1]) < 1e-9 && Math.abs(edge.b[1]) < 1e-9 && Math.abs(edge.a[2] - 10) < 1e-9 && Math.abs(edge.b[2] - 10) < 1e-9);
  assert.equal(pieces.length, 2, 'two pieces');
  const [measured] = measure(drawings, notched).values();
  assert.equal(measured.state, 'lost');
  assert.equal(measured.reason, 'its edge was split or changed');
  assert.equal(measured.text, '40', 'its last value, struck through');
});

test('drawing references store and resolve names as every other picker does (the `full` mark included)', async () => {
  const { threeBlocks, laterJoin, run } = await import('./naming-models.js');
  const { storedFaceName } = await import('../src/face-names.js');
  const close = (p, q) => p.every((value, axis) => Math.abs(value - q[axis]) < 1e-7);
  for (const [what, steps, longer, x] of [['three blocks', threeBlocks(), threeBlocks({ length: 40 }), 10], ['a later join', laterJoin(), laterJoin({ reach: 15 }), 4]]) {
    const mesh = run(steps);
    const drawn = view(steps, 'front');
    // Every edge and face of the drawn bodies stores the name a pick on the mesh stores (main.js edgeReferenceOf, storedFaceName).
    let marked = 0;
    for (const body of mesh.bodies) {
      drawn.model[body.id].edges.forEach((edge, e) => {
        const record = mesh.edges.find((item) => item.body === body.id && close(item.m, edge.m));
        if (!record) return;
        assert.deepEqual(refFromSource(drawn, { b: body.id, e }).n, record.name, `${what}: edge ${e} of ${body.id}`);
        assert.deepEqual(edge.priorName, record.priorName, `${what}: the release's name of edge ${e}`);
        if (record.name?.full) marked++;
      });
      for (const face of mesh.faces.filter((item) => item.body === body.id)) {
        assert.deepEqual(refFromSource(drawn, { b: body.id, f: face.index }).n, storedFaceName(face.name), `${what}: face ${face.index} of ${body.id}`);
      }
    }
    assert.ok(marked > 0, `${what}: some names are stored marked full`);
    // The top-front edge over x (the pushed block's), dimensioned, is still that edge after the upstream change (as a Fillet's is).
    const index = drawn.model[mesh.edges.find((edge) => Math.abs(edge.m[1]) < 1e-9 && edge.m[2] > 5 && Math.min(edge.a[0], edge.b[0]) < x && Math.max(edge.a[0], edge.b[0]) > x).body].edges
      .findIndex((edge) => Math.abs(edge.m[1]) < 1e-9 && edge.m[2] > 5 && Math.min(edge.a[0], edge.b[0]) < x && Math.max(edge.a[0], edge.b[0]) > x);
    const body = Object.keys(drawn.model).find((id) => drawn.model[id].edges[index] && Math.abs(drawn.model[id].edges[index].m[1]) < 1e-9 && drawn.model[id].edges[index].m[2] > 5);
    const picked = ref(drawn, body, index);
    assert.ok(picked.n?.full, `${what}: stored marked`);
    const after = view(longer, 'front');
    const found = resolveRef(after, { ...picked, b: Object.keys(after.model).find((id) => id === body) ?? Object.keys(after.model)[0] });
    assert.ok(found.geometry, `${what}: found`);
    const span = [Math.min(found.geometry.a[0], found.geometry.b[0]), Math.max(found.geometry.a[0], found.geometry.b[0])];
    assert.ok(span[0] < x && span[1] > x && found.geometry.m[2] > 5, `${what}: the same edge (${JSON.stringify(found.geometry.m)})`);
  }
});
