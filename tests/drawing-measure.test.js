// Dimensions measured on a view result's model table (drawing-measure.js) and laid out on paper (drawing-dimensions.js), on tables
// made by hand (no kernel): the sector an angle is measured in, and that the arc drawn is in it; dimensions and notes of a view that
// draws no bodies; malformed annotations never stopping a sheet from being measured, drawn or exported.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { EMPTY_DRAWINGS, addAnnotation, addSheet, addView, validateDrawings } from '../src/drawing-sheet.js';
import { sheetFrames } from '../src/drawing-views.js';
import { NO_BODIES, VIEW_FAILED, measureSheet, refreshedRef, resolveRef } from '../src/drawing-measure.js';
import { annotationGraphics } from '../src/drawing-dimensions.js';
import { styleOf } from '../src/drawing-annotations.js';
import { plotSheet } from '../src/drawing-plot.js';
import { writePdf } from '../src/drawing-pdf.js';
import { writeSvg } from '../src/drawing-svg.js';
import { writeDxf } from '../src/drawing-dxf.js';

const now = new Date(2026, 0, 2);
const rad = (degrees) => degrees * Math.PI / 180;
const TAU = Math.PI * 2;
// A sheet with a top view (v1, x right and y up on the paper) at 1:1.
function sheetOf() {
  const { drawings, id } = addSheet(EMPTY_DRAWINGS, { size: 'A3', projection: 'first', now });
  return { drawings: addView(drawings, id, { kind: 'base', orientation: 'top', scale: 1, at: [200, 150], bodies: { mode: 'visible' } }).drawings, id };
}
const lineEdge = (a, b) => ({ a, m: a.map((value, i) => (value + b[i]) / 2), b, k: 'line' });
// Two straight edges from the origin, one along +x and one at `degrees`, as a view result with its model table (anchor at the origin).
function twoLines(degrees) {
  const edges = [lineEdge([0, 0, 0], [10, 0, 0]), lineEdge([0, 0, 0], [10 * Math.cos(rad(degrees)), 10 * Math.sin(rad(degrees)), 0])];
  return { curves: [], centres: [], model: { f1: { edges, faces: [] } }, anchor: [0, 0], extent: { min: [-10, -10], max: [10, 10] }, skipped: [], missing: [], stats: {} };
}
const refOf = (result, e) => ({ b: 'f1', e, g: structuredClone(result.model.f1.edges[e]) });
// Where on the arc (its angle from the arc's start) a direction is, in [0, 2π).
function arcAngle(arc, direction) {
  const u = arc.u.map((value) => value / Math.hypot(...arc.u)), v = arc.v.map((value) => value / Math.hypot(...arc.v));
  const t = Math.atan2(direction[0] * v[0] + direction[1] * v[1], direction[0] * u[0] + direction[1] * u[1]);
  return t < 0 ? t + TAU : t;
}

for (const opening of [120, 150]) {
  test(`an angle of two lines ${opening}° apart is the angle of the sector its label is in, and its arc sweeps through the label`, () => {
    const result = twoLines(opening);
    const small = 180 - opening;
    // The four sectors, counter-clockwise from +x: [+d1, +d2], [+d2, -d1], [-d1, -d2], [-d2, +d1], with their angles.
    const sectors = [[0, opening, opening], [opening, 180, small], [180, 180 + opening, opening], [180 + opening, 360, small]];
    for (const [from, to, angle] of sectors) {
      // Near each edge of the sector (3° in) and on its bisector.
      for (const at of [from + 3, (from + to) / 2, to - 3]) {
        const label = [25 * Math.cos(rad(at)), 25 * Math.sin(rad(at))];
        const { drawings, id } = sheetOf();
        const sheet = addAnnotation(drawings, id, { kind: 'angle', view: 'v1', refs: [refOf(result, 0), refOf(result, 1)], at: label }).drawings.sheets[0];
        const measured = measureSheet(sheet, new Map([['v1', { result, state: 'current' }]])).get('a1');
        const what = `label at ${at}° between lines at 0° and ${opening}°`;
        assert.equal(measured.state, 'ok', what);
        assert.ok(Math.abs(measured.value - angle) < 1e-9, `${what}: ${measured.value} vs ${angle}`);
        assert.equal(measured.text, `${angle}°`, what);
        const graphics = annotationGraphics(measured, styleOf(sheet), sheet.views[0]);
        const arc = graphics.strokes.find((stroke) => stroke.curve.kind === 'conic').curve;
        assert.ok(Math.abs(arc.sweep - rad(angle)) < 1e-9, `${what}: the arc's sweep`);
        assert.ok(arcAngle(arc, label) <= arc.sweep + 1e-9, `${what}: the arc sweeps through the label's direction`);
        // The value is written on the label's side: its text's middle is in the same sector, seen from the vertex.
        const text = graphics.texts.find((item) => item.text === measured.text);
        const vertex = measured.place(measured.anchor);
        const middle = [text.at[0] + graphics.hit.boxes[0][1][0] / 2 - graphics.hit.boxes[0][0][0] / 2 - vertex[0], text.at[1] - vertex[1]];
        assert.ok(arcAngle(arc, middle) <= arc.sweep + rad(20), `${what}: the text is beside the arc`);
      }
    }
  });
}

// A 30 x 20 box seen from the top (anchor at its centre) with its model table: the front edge (0) and the right edge (1).
function boxResult() {
  const corners = [[0, 0], [30, 0], [30, 20], [0, 20]];
  const curves = corners.map((p, i) => ({ c: 'visible', g: { kind: 'line', a: p, b: corners[(i + 1) % 4] }, s: { b: 'f1', e: i } }));
  const edges = corners.map((p, i) => lineEdge([...p, 10], [...corners[(i + 1) % 4], 10]));
  return { curves, centres: [], model: { f1: { edges, faces: [] } }, anchor: [15, 10], extent: { min: [0, 0], max: [30, 20] }, skipped: [], missing: [], stats: {} };
}
// A sheet with a length on the box's front edge (a1), a note with a leader to its right edge (a2) and a note without one (a3).
function annotatedSheet() {
  const box = boxResult();
  let { drawings, id } = sheetOf();
  ({ drawings } = addAnnotation(drawings, id, { kind: 'length', view: 'v1', refs: [refOf(box, 0)], at: [0, -12] }));
  ({ drawings } = addAnnotation(drawings, id, { kind: 'note', view: 'v1', refs: [{ ...refOf(box, 1), u: 0.5 }], at: [40, 30], text: 'Ground face' }));
  ({ drawings } = addAnnotation(drawings, id, { kind: 'note', view: 'v1', refs: [], at: [-40, 40], text: 'General note' }));
  return drawings.sheets[0];
}
const writers = (plot) => ({ svg: writeSvg(plot), pdf: new TextDecoder('latin1').decode(writePdf([plot], { now })), dxf: writeDxf(plot).text });

// What the editor and an export hand over for a view that draws no bodies: every body it draws deleted or hidden, or the timeline
// at its start (no body to ask for: state 'empty', no result), and a view of only mesh bodies (a current result without an anchor).
const NOTHING = {
  'every body deleted or hidden, or the timeline at its start': { result: null, state: 'empty' },
  'only mesh bodies': { result: { curves: [], centres: [], model: {}, anchor: null, extent: null, skipped: ['f9'], missing: [], stats: {} }, state: 'current' },
};
for (const [situation, entry] of Object.entries(NOTHING)) {
  test(`a view that draws no bodies (${situation}): its dimensions and leaders are lost and drawn from their stored geometry, its notes drawn`, () => {
    const sheet = annotatedSheet();
    const measured = measureSheet(sheet, new Map([['v1', entry]]));
    assert.deepEqual([...measured.values()].map((item) => [item.annotation.id, item.state, item.reason ?? '', item.text]),
      [['a1', 'lost', NO_BODIES, '30'], ['a2', 'lost', NO_BODIES, 'Ground face'], ['a3', 'ok', '', 'General note']]);
    // Drawn: the length from its stored geometry (two arrowheads and its value struck through), the note at its place from the view.
    const plot = plotSheet(sheet, new Map([['v1', entry]]), { index: 0, count: 1 });
    assert.deepEqual(plot.annotations.map((item) => item.state), ['lost', 'lost', 'ok']);
    const lengthText = plot.texts.find((text) => text.annotation === 'a1');
    assert.equal(lengthText.text, '30');
    assert.ok(plot.strokes.some((stroke) => stroke.annotation === 'a1' && stroke.lost), 'the length is drawn, struck through');
    assert.equal(plot.fills.filter((fill) => fill.annotation === 'a1').length, 2);
    assert.deepEqual(plot.texts.find((text) => text.annotation === 'a3').at, [200 - 40, 150 + 40], 'a note is placed from its view');
    assert.ok(plot.texts.some((text) => text.annotation === 'a2' && text.text === 'Ground face'));
    // In every export.
    const { svg, pdf, dxf } = writers(plot);
    for (const [format, text] of [['SVG', svg], ['PDF', pdf], ['DXF', dxf]]) {
      for (const value of ['30', 'Ground face', 'General note']) assert.ok(text.includes(value), `${format} carries ${value}`);
    }
    // When the bodies come back, they are found again: not lost.
    const back = measureSheet(sheet, new Map([['v1', { result: boxResult(), state: 'current' }]]));
    assert.deepEqual([...back.values()].map((item) => item.state), ['ok', 'ok', 'ok']);
  });
}

test('a view that failed and has no result: its dimensions and leaders are lost (its view could not be drawn), drawn and counted', () => {
  const sheet = annotatedSheet();
  const failed = { result: null, state: 'failed', error: 'A step failed.' };
  const measured = measureSheet(sheet, new Map([['v1', failed]]));
  assert.deepEqual([...measured.values()].map((item) => [item.annotation.id, item.state, item.reason ?? '', item.text]),
    [['a1', 'lost', VIEW_FAILED, '30'], ['a2', 'lost', VIEW_FAILED, 'Ground face'], ['a3', 'ok', '', 'General note']]);
  const plot = plotSheet(sheet, new Map([['v1', failed]]), { index: 0, count: 1 });
  assert.deepEqual(plot.annotations.map((item) => item.state), ['lost', 'lost', 'ok']);
  assert.ok(plot.strokes.some((stroke) => stroke.annotation === 'a1' && stroke.lost), 'the length is drawn, struck through');
  const { svg, pdf, dxf } = writers(plot);
  for (const [format, text] of [['SVG', svg], ['PDF', pdf], ['DXF', dxf]]) assert.ok(text.includes('30') && text.includes('Ground face'), format);
  // A failed view that still shows its last result measures on it, as a result out of date does.
  const shown = measureSheet(sheet, new Map([['v1', { result: boxResult(), state: 'failed', error: 'A step failed.' }]]));
  assert.deepEqual([...shown.values()].map((item) => item.state), ['ok', 'ok', 'ok']);
});

test('only a view whose result is still to come keeps its dimensions waiting; a note without a leader is drawn meanwhile', () => {
  const sheet = annotatedSheet();
  for (const entry of [{ result: null, state: 'computing' }, { result: null, state: 'waiting' }, undefined]) {
    const measured = measureSheet(sheet, new Map(entry ? [['v1', entry]] : []));
    assert.deepEqual([...measured.values()].map((item) => item.state), ['waiting', 'waiting', 'ok'], JSON.stringify(entry));
  }
  // A result out of date is used as it is (faded by the editor): found, not waiting.
  const stale = measureSheet(sheet, new Map([['v1', { result: boxResult(), state: 'stale' }]]));
  assert.deepEqual([...stale.values()].map((item) => item.state), ['ok', 'ok', 'ok']);
});

// Annotations a file could hold: each is refused by validation, or measured, drawn and exported without an error.
test('malformed annotations are refused by validation or measured without throwing, never stopping the sheet', () => {
  const box = boxResult();
  const good = refOf(box, 0);
  const circle = { b: 'f1', e: 0, g: { a: [10, 0, 0], m: [0, 10, 0], b: [10, 0, 0], k: 'circle', c: [0, 0, 0], x: [0, 0, 1], r: 10 } };
  const cylinder = { b: 'f1', f: 0, g: { c: [0, 0, 0], k: 'cylinder', s: [10, 10, 10], y: { x: [0, 0, 1], p: [0, 0, 0], r: 5 } } };
  const malformed = [
    { kind: 'diameter', refs: [{ ...cylinder, g: { ...cylinder.g, y: { ...cylinder.g.y, x: [0, 0, 0] } } }] },
    { kind: 'radius', refs: [{ ...circle, g: { ...circle.g, x: [0, 0, 0] } }] },
    { kind: 'radius', refs: [{ ...circle, g: { ...circle.g, r: 0 } }] },
    { kind: 'length', refs: [{ ...good, g: { ...good.g, b: [...good.g.a] } }] },
    { kind: 'length', refs: [{ ...good, g: { ...good.g, a: [NaN, 0, 0] } }] },
    { kind: 'length', refs: [{ ...good, g: { ...good.g, a: [1e300, 0, 0] } }] },
    { kind: 'length', refs: [{ ...good, g: { ...good.g, a: [Infinity, 0, 0] } }] },
    { kind: 'length', refs: [{ ...good, g: { ...good.g, a: [0, 0] } }] },
    { kind: 'length', refs: [{ ...good, g: undefined }] },
    { kind: 'length', refs: [{ b: 'f1', e: 0 }] },
    { kind: 'length', refs: undefined },
    { kind: 'length', refs: [good], at: undefined },
    { kind: 'length', refs: [good], at: [1e300, 0] },
    { kind: 'length', refs: [good], view: 'v9' },
    { kind: 'length', refs: [good], view: undefined },
    { kind: 'size', refs: [good] },
    { kind: undefined, refs: [good] },
    { kind: 'angle', refs: [good, good] },
    { kind: 'parallel', refs: [good, { ...good, g: { ...good.g, k: 'curve' } }] },
    { kind: 'note', refs: [{ ...cylinder, g: { ...cylinder.g, y: { ...cylinder.g.y, x: [0, 0, 0] } } }], text: 'Leader to nothing' },
    { kind: 'note', refs: [{ ...good, u: NaN }], text: 'Bad place' },
    { kind: 'note', refs: [], text: undefined },
    { kind: 'distance', refs: [{ ...good, p: 'c' }, { ...good, p: 'a' }], orient: 'aligned' },
    { kind: 'distance', refs: [{ ...good, p: 'a' }, { ...good, p: 'a' }], orient: 'aligned' },
    { kind: 'diameter', refs: [{ ...cylinder, g: { c: [0, 0, 0] } }] },
    null,
    'a1',
  ].map((item, index) => (item && typeof item === 'object' ? { id: `a${index + 10}`, view: 'v1', at: [5, 5], ...item } : item));
  const base = annotatedSheet();
  const results = new Map([['v1', { result: box, state: 'current' }]]);
  const check = (sheet, what) => {
    const measured = measureSheet(sheet, results);
    assert.equal(measured.get('a1').state, 'ok', `${what}: the good dimension is still measured`);
    const plot = plotSheet(sheet, results, { index: 0, count: 1 });
    const { svg, pdf, dxf } = writers(plot);
    for (const [format, text] of [['SVG', svg], ['PDF', pdf], ['DXF', dxf]]) assert.doesNotMatch(text, /NaN|Infinity/, `${what}: ${format}`);
    return measured;
  };
  // Each is refused by validation except these, which are valid data that cannot be measured: accepted, and measured as lost with why.
  const accepted = new Map([
    [17, 'its edges are parallel in this view'],               // an angle between an edge and itself
    [23, 'its two points lie on one another in this view'],    // a distance from a point to itself
  ]);
  malformed.forEach((annotation, index) => {
    const sheet = { ...base, annotations: [...base.annotations, annotation] };
    const what = `${index}: ${JSON.stringify(annotation)}`;
    let valid = true;
    try { validateDrawings({ sheets: [sheet] }); } catch { valid = false; }
    assert.equal(valid, accepted.has(index), `${what}: ${accepted.has(index) ? 'accepted' : 'refused'} by validation`);
    // Refused or not, measuring, drawing and exporting such a sheet does not throw (an editor bypassing validation, a bug elsewhere).
    const measured = check(sheet, what);
    if (valid) {
      assert.equal(measured.size, 4, what);
      assert.deepEqual([measured.get(annotation.id).state, measured.get(annotation.id).reason], ['lost', accepted.get(index)], what);
    }
  });
  // The zero axis, zero radius and a straight edge of no length are refused by validation.
  for (const index of [0, 1, 2, 3]) assert.throws(() => validateDrawings({ sheets: [{ ...base, annotations: [...base.annotations, malformed[index]] }] }), /invalid|no length/);
  // All of them on one sheet at once, and twice the same id: measured, drawn and written.
  const all = { ...base, annotations: [...base.annotations, ...malformed, malformed[4], { ...base.annotations[0] }] };
  const measured = check(all, 'every malformed annotation together');
  assert.equal(measured.get('a2').state, 'ok');
});

test('a reference brought up to date keeps its stored name when the item it found has none', () => {
  const result = boxResult();
  const named = { ...refOf(result, 0), n: { faces: [['f1:+n'], ['f1:-v']] } };
  // The table's edge has no name (a body without names now): found by its exact coordinates.
  const found = resolveRef(result, named);
  assert.equal(found.by, 'coordinates');
  assert.deepEqual(refreshedRef(named, found).n, named.n, 'the stored name is kept');
  // An edge that has a name now gives it (marked as the table marks it).
  const marked = structuredClone(result);
  marked.model.f1.edges[0].name = { faces: [['f1:+n'], ['f1:-v']], full: true };
  assert.deepEqual(refreshedRef({ ...refOf(result, 0) }, resolveRef(marked, refOf(result, 0))).n, { faces: [['f1:+n'], ['f1:-v']], full: true });
  // A face found without a name keeps its name too.
  const faced = boxResult();
  const top = { c: [15, 10, 10], k: 'plane', s: [30, 20, 0], pl: { x: [0, 0, 1], p: [0, 0, 10] } };
  faced.model.f1.faces = [top];
  const face = { b: 'f1', f: 0, n: { faces: ['f1:+n'] }, g: structuredClone(top) };
  assert.equal(resolveRef(faced, face).by, 'coordinates');
  assert.deepEqual(refreshedRef(face, resolveRef(faced, face)).n, face.n);
});

test('the fallback takes an edge only on the same curve: not a full circle of that diameter in another plane, nor a curve through its points', () => {
  const circle = (x) => ({ a: [5, 0, 0], m: [-5, 0, 0], b: [5, 0, 0], k: 'circle', c: [0, 0, 0], x, r: 5 });
  const table = (edges) => ({ curves: [], centres: [], model: { f1: { edges, faces: [] } }, anchor: [0, 0], extent: { min: [-5, -5], max: [5, 5] }, skipped: [], missing: [], stats: {} });
  const flat = table([circle([0, 0, 1])]);
  const stored = { b: 'f1', e: 0, g: structuredClone(flat.model.f1.edges[0]) };
  assert.equal(resolveRef(flat, stored).by, 'coordinates', 'the same circle is found');
  // The same two points (a full circle's ends are one point, its middle the opposite one) on a circle about another axis.
  assert.equal(resolveRef(table([circle([0, 1, 0])]), stored).lost, 'its edge is gone from the model');
  // A curve through a straight edge's three points.
  const line = lineEdge([0, 0, 0], [10, 0, 0]);
  const curve = { ...line, k: 'curve' };
  assert.equal(resolveRef(table([curve]), { b: 'f1', e: 0, g: structuredClone(line) }).lost, 'its edge is gone from the model');
  // A circle of another radius through the same three points cannot exist; one with another centre is not taken (stored data off).
  assert.equal(resolveRef(table([{ ...circle([0, 0, 1]), c: [0, 0.01, 0] }]), stored).lost, 'its edge is gone from the model');
});

test('a face reference stores its surface: its kind, its box size and a cylinder\'s or plane\'s geometry, each checked', () => {
  const { drawings, id } = sheetOf();
  const face = (g) => ({ kind: 'note', view: 'v1', refs: [{ b: 'f1', f: 0, g }], at: [5, 5], text: 'Face' });
  const plane = { c: [0, 0, 5], k: 'plane', s: [10, 10, 0], pl: { x: [0, 0, 1], p: [0, 0, 5] } };
  const cylinder = { c: [0, 0, 5], k: 'cylinder', s: [20, 20, 10], y: { x: [0, 0, 1], p: [0, 0, 0], r: 10 } };
  for (const g of [plane, cylinder, { c: [0, 0, 5], k: 'other', s: [1, 2, 3] }]) {
    assert.doesNotThrow(() => addAnnotation(drawings, id, face(g)), JSON.stringify(g));
  }
  const refused = [
    [{ ...plane, pl: undefined }, /no plane/], [{ ...plane, k: 'other' }, /a plane on a face that is not flat/], [{ ...cylinder, y: undefined }, /no cylinder/],
    [{ ...plane, y: cylinder.y }, /a cylinder on a face that is not one/], [{ ...plane, s: undefined }, /face size/], [{ ...plane, s: [1, -1, 0] }, /face size/],
    [{ ...plane, k: 'cone' }, /face kind/], [{ c: [0, 0, 5], s: [1, 1, 1] }, /no face kind/], [{ c: [0, 0, 5] }, /no face kind/], [{ c: [0, 0, 5], y: cylinder.y }, /no face kind/], [{ ...plane, pl: { x: [0, 0, 0], p: [0, 0, 5] } }, /invalid plane/],
    [{ ...plane, pl: { ...plane.pl, q: 1 } }, /unknown setting/],
  ];
  for (const [g, message] of refused) assert.throws(() => addAnnotation(drawings, id, face(JSON.parse(JSON.stringify(g)))), message, JSON.stringify(g));
});

test('a face reference stores its kind and size: without them it is refused by validation, and (bypassing it) is on no face', () => {
  const result = boxResult();
  result.model.f1.faces = [{ c: [0, 0, 5], k: 'cylinder', s: [10, 10, 10], y: { x: [0, 0, 1], p: [0, 0, 0], r: 5, w: 2 * Math.PI } }, { c: [0, 0, 5], k: 'cylinder', s: [20, 20, 10], y: { x: [0, 0, 1], p: [0, 0, 0], r: 10, w: 2 * Math.PI } }];
  assert.equal(resolveRef(result, { b: 'f1', f: 0, g: { c: [0, 0, 5], k: 'cylinder', s: [20, 20, 10], y: { x: [0, 0, -1], p: [0, 0, 7], r: 10 } } }).index, 1, 'the cylinder of its radius and axis');
  const base = annotatedSheet();
  for (const g of [{ c: [0, 0, 5], y: { x: [0, 0, -1], p: [0, 0, 7], r: 10 } }, { c: [0, 0, 5] }, { c: [0, 0, 5], k: 'cylinder', y: { x: [0, 0, 1], p: [0, 0, 0], r: 10 } }]) {
    const annotation = { id: 'a9', kind: 'diameter', view: 'v1', at: [5, 5], refs: [{ b: 'f1', f: 0, g }] };
    assert.throws(() => validateDrawings({ sheets: [{ ...base, annotations: [...base.annotations, annotation] }] }), /no face kind|invalid face size/, JSON.stringify(g));
    if (g.k === undefined) assert.equal(resolveRef(result, { b: 'f1', f: 0, g }).lost, 'its face is gone from the model', `${JSON.stringify(g)}: on no face`);
  }
});

test('an angle whose label is on its vertex keeps the sector stored when it was placed, also when an edge comes back reversed', async () => {
  const { dimensionFor } = await import('../src/drawing-dimension-tool.js');
  const { angleSector } = await import('../src/drawing-measure.js');
  const { updateAnnotation } = await import('../src/drawing-sheet.js');
  const result = twoLines(120);
  const { drawings, id } = sheetOf();
  const sheet = drawings.sheets[0], v1 = sheet.views[0];
  const picks = [0, 1].map((e) => ({ kind: 'curve', view: 'v1', source: { b: 'f1', e } }));
  // Placed with its label in the sector between +d1 and -d2 (the 60° one): the sector is stored with it.
  const label = [v1.at[0] + 20 * Math.cos(rad(-30)), v1.at[1] + 20 * Math.sin(rad(-30))];
  const made = dimensionFor(sheet, v1, result, sheetFrames(sheet).get('v1'), picks, label).annotation;
  assert.deepEqual([made.kind, made.sector], ['angle', [1, -1]]);
  // Its label dragged onto the vertex: the stored sector decides (60°), where d1 + d2 alone would give the 120° one.
  let placed = addAnnotation(drawings, id, { ...made, at: [0, 0] }).drawings;
  const value = (drawn, table) => measureSheet(drawn.sheets[0], new Map([['v1', { result: table, state: 'current' }]])).get('a1');
  assert.deepEqual([value(placed, result).state, value(placed, result).text], ['ok', '60°']);
  assert.deepEqual(angleSector(placed.sheets[0], placed.sheets[0].annotations[0]), [1, -1], 'kept while the label is on the vertex');
  // The model rebuilt with the second edge the other way round: the same sector, the same 60°.
  const reversed = structuredClone(result);
  const edge = reversed.model.f1.edges[1];
  [edge.a, edge.b] = [edge.b, edge.a];
  assert.deepEqual([value(placed, reversed).state, value(placed, reversed).text], ['ok', '60°']);
  // A drag that leaves the label on the vertex and brings the references up to date with the reversed edge (its stored direction
  // turned): the sector stored with them is turned too, so it is still the 60° one, measured on the new references and on the model.
  const refreshed = [placed.sheets[0].annotations[0].refs[0], { ...placed.sheets[0].annotations[0].refs[1], g: { ...structuredClone(edge), a: edge.a, b: edge.b } }];
  const turnedSector = angleSector(placed.sheets[0], { ...placed.sheets[0].annotations[0], at: [0, 0], refs: refreshed }, placed.sheets[0].annotations[0].refs);
  assert.deepEqual(turnedSector, [1, 1], 'the second sign turned with its edge');
  const moved = updateAnnotation(placed, id, 'a1', { at: [0, 0], refs: refreshed, sector: turnedSector });
  assert.deepEqual([value(moved, reversed).text, value(moved, result).text], ['60°', '60°'], 'the same sector on either model');
  // (Kept unturned along the new references, it would have meant the other sector: 120°.)
  assert.equal(value(updateAnnotation(placed, id, 'a1', { at: [0, 0], refs: refreshed, sector: [1, -1] }), reversed).text, '120°');
  assert.deepEqual(angleSector(placed.sheets[0], { ...placed.sheets[0].annotations[0], at: [0, 0], refs: refreshed }), [1, -1], 'without the references it was stored along, the sign is read as stored');
  // Without a stored sector the same label gives the sector d1 + d2 points into: 120° before the edge turned, 60° after.
  const bare = structuredClone(placed);
  delete bare.sheets[0].annotations[0].sector;
  assert.deepEqual([value(bare, result).text, value(bare, reversed).text], ['120°', '60°']);
  // Dragged off the vertex into another sector (between -d1 and -d2): that sector is stored; new references without one drop it.
  const dragged = { at: [0, -20] };
  const sector = angleSector(placed.sheets[0], { ...placed.sheets[0].annotations[0], ...dragged });
  placed = updateAnnotation(placed, id, 'a1', { ...dragged, sector });
  assert.deepEqual(placed.sheets[0].annotations[0].sector, [-1, -1]);
  assert.equal(value(placed, result).text, '120°');
  assert.equal(updateAnnotation(placed, id, 'a1', { refs: placed.sheets[0].annotations[0].refs }).sheets[0].annotations[0].sector, undefined);
  assert.equal(updateAnnotation(placed, id, 'a1', { at: [3, 3] }).sheets[0].annotations[0].sector.length, 2, 'a move alone keeps it');
  // Only an angle stores one, and only signs.
  assert.throws(() => addAnnotation(drawings, id, { ...made, sector: [1, 0] }), /invalid sector/);
  assert.throws(() => addAnnotation(drawings, id, { kind: 'length', view: 'v1', refs: [refOf(result, 0)], at: [0, -5], sector: [1, 1] }), /unknown setting sector/);
});

test('an angle of nearly parallel lines meeting far off the sheet is refused when placed, and lost, not drawn far away, after an edit', async () => {
  const { dimensionFor } = await import('../src/drawing-dimension-tool.js');
  const { VERTEX_FAR } = await import('../src/drawing-measure.js');
  // Two edges 10 apart, the second tilted by 1e-6 rad: they meet about 1e7 mm away (the A3 sheet is 420 wide: 100 widths are 42000).
  const nearly = (tilt) => {
    // (Named, so they are found again after the edit moves the second one.)
    const edges = [{ ...lineEdge([0, 0, 0], [10, 0, 0]), name: { faces: [['f1:-v'], ['f1:+n']] } }, { ...lineEdge([0, 10, 0], [10, 10 + 10 * Math.tan(tilt), 0]), name: { faces: [['f1:+n'], ['f1:+v']] } }];
    return { curves: [], centres: [], model: { f1: { edges, faces: [] } }, anchor: [5, 5], extent: { min: [0, 0], max: [10, 10] }, skipped: [], missing: [], stats: {} };
  };
  const { drawings, id } = sheetOf();
  const sheet = drawings.sheets[0], v1 = sheet.views[0];
  const picks = [0, 1].map((e) => ({ kind: 'curve', view: 'v1', source: { b: 'f1', e } }));
  const far = nearly(1e-6);
  assert.match(dimensionFor(sheet, v1, far, sheetFrames(sheet).get('v1'), picks, [v1.at[0] + 5, v1.at[1] + 5]).error, /meet too far off the sheet/);
  // 0.2 rad: the vertex is about 50 mm away, placed as usual.
  const open = nearly(0.2);
  const made = dimensionFor(sheet, v1, open, sheetFrames(sheet).get('v1'), picks, [v1.at[0] + 20, v1.at[1] + 5]).annotation;
  assert.equal(made.kind, 'angle');
  const placed = addAnnotation(drawings, id, made).drawings.sheets[0];
  assert.equal(measureSheet(placed, new Map([['v1', { result: open, state: 'current' }]])).get('a1').state, 'ok');
  // The model edited to nearly parallel: lost for that reason, drawn where it was from its stored geometry, nothing far off in a file.
  const results = new Map([['v1', { result: far, state: 'current' }]]);
  const item = measureSheet(placed, results).get('a1');
  assert.deepEqual([item.state, item.reason], ['lost', VERTEX_FAR]);
  assert.ok(item.shape && Math.hypot(...item.place(item.anchor).map((value, i) => value - v1.at[i])) < 200, 'drawn from its stored geometry, near its view');
  const plot = plotSheet(placed, results, { index: 0, count: 1 });
  const { svg, pdf, dxf } = writers(plot);
  for (const [format, text] of [['SVG', svg], ['PDF', pdf], ['DXF', dxf]]) assert.doesNotMatch(text, /NaN|Infinity|e\+/, format);
  // Stored itself on nearly parallel edges (as a file could hold it): lost and listed, not drawn.
  const stored = { ...placed, annotations: [{ ...placed.annotations[0], refs: [refOf(far, 0), refOf(far, 1)] }] };
  const kept = measureSheet(stored, results).get('a1');
  assert.deepEqual([kept.state, kept.reason, kept.shape], ['lost', VERTEX_FAR, null]);
  assert.deepEqual(plotSheet(stored, results, { index: 0, count: 1 }).annotations.map((entry) => entry.state), ['lost']);
});
