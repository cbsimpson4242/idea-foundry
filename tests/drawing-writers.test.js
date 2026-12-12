// The drawing writers (PDF, SVG, DXF) and the plot they share: structure, coordinates, layers; the DXF and the SVG read back through
// the app's own Insert DXF / Insert SVG readers.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { EMPTY_DRAWINGS, addSheet, addView, updateSheet } from '../src/drawing-sheet.js';
import { MARGIN, NOTE_SIZE, SHEET_NOTE_SIZE, TITLE_SIZE, WEIGHTS, fitText, plotSheet, projectionSymbol, textWidth, titleBlockCells, wrapText } from '../src/drawing-plot.js';
import { conicBeziers, principalConic } from '../src/drawing-paths.js';
import { writePdf, pdfString, PT_PER_MM } from '../src/drawing-pdf.js';
import { writeSvg } from '../src/drawing-svg.js';
import { writeDxf } from '../src/drawing-dxf.js';
import { parseDxf } from '../src/dxf-import.js';
import { parseSvg } from '../src/svg-import.js';
import { conicAt, drawingBounds } from '../src/drawing.js';

const near = (actual, expected, tolerance = 1e-6) => assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} vs ${expected}`);
const now = new Date(Date.UTC(2026, 0, 2, 3, 4, 5));

// A front view of a 30 x 10 plate with a hole seen from the top would need the kernel; these results stand in for it with every
// curve kind: lines, a whole circle, an arc, an ellipse arc, a Bezier, hidden lines and a centre mark.
const result = {
  anchor: [15, 5],
  extent: { min: [0, 0], max: [30, 10] },
  curves: [
    { c: 'visible', g: { kind: 'line', a: [0, 0], b: [30, 0] }, s: { b: 'b1', e: 0 } },
    { c: 'visible', g: { kind: 'line', a: [30, 0], b: [30, 10] }, s: { b: 'b1', e: 1 } },
    { c: 'visible', g: { kind: 'conic', c: [15, 5], u: [3, 0], v: [0, 3], sweep: Math.PI * 2 }, s: { b: 'b1', e: 2 } },
    { c: 'visible', g: { kind: 'conic', c: [5, 5], u: [2, 0], v: [0, 2], sweep: Math.PI / 2, start: [7, 5], end: [5, 7] }, s: { b: 'b1', e: 3 } },
    { c: 'outline', g: { kind: 'conic', c: [25, 5], u: [0, -2], v: [-1, 0], sweep: Math.PI, start: [25, 3], end: [25, 7] }, s: { b: 'b1', f: 4 } },
    { c: 'visible', g: { kind: 'bezier', p: [[0, 10], [5, 12], [10, 12], [15, 10]] }, s: { b: 'b1', e: 5 } },
    { c: 'hidden', g: { kind: 'line', a: [12, 0], b: [12, 10] }, s: { b: 'b1', e: 6 } },
    { c: 'smooth', g: { kind: 'line', a: [1, 1], b: [2, 2] }, s: { b: 'b1', e: 7 } },
  ],
  centres: [{ kind: 'mark', c: [15, 5], r: 3, s: { b: 'b1', e: 2 } }],
};
function sheetPlot({ hidden = 'dashed', tangent = 'off', projection = 'first' } = {}) {
  let { drawings, id } = addSheet(EMPTY_DRAWINGS, { size: 'A4', projection, now });
  ({ drawings } = addView(drawings, id, { kind: 'base', orientation: 'front', scale: 2, at: [100, 120], bodies: { mode: 'visible' }, hidden, tangent }));
  drawings = updateSheet(drawings, id, { title: { partNumber: 'P-100', drawnBy: 'Drafter', title: 'Plate (rev. A)' } });
  const sheet = drawings.sheets[0];
  return { sheet, plot: plotSheet(sheet, new Map([['v1', { result, state: 'current' }]]), { index: 0, count: 2, auto: { material: 'Steel' } }) };
}

test('the plot places view curves at the view position and scale, with ISO weights and dashes', () => {
  const { plot } = sheetPlot();
  assert.deepEqual(plot.size, [297, 210]);
  const visible = plot.strokes.filter((stroke) => stroke.layer === 'visible');
  assert.equal(visible.length, 6, 'the thin tangent edge is off');
  const bottom = visible.find((stroke) => stroke.source?.e === 0).curve;
  assert.deepEqual(bottom.a, [100 - 30, 120 - 10]);
  assert.deepEqual(bottom.b, [100 + 30, 120 - 10]);
  assert.ok(visible.every((stroke) => stroke.weight === WEIGHTS.visible && stroke.dash === null));
  const hidden = plot.strokes.filter((stroke) => stroke.layer === 'hidden');
  assert.equal(hidden.length, 1);
  assert.deepEqual(hidden[0].dash, [3, 0.75]);
  const centre = plot.strokes.filter((stroke) => stroke.layer === 'centre');
  assert.equal(centre.length, 2);
  // The centre mark's arms reach 2 mm beyond the circle (radius 3 x scale 2).
  assert.deepEqual(centre[0].curve.a, [100 - 8, 120]);
  assert.deepEqual(centre[0].curve.b, [100 + 8, 120]);
  assert.deepEqual(plot.views, [{ id: 'v1', box: { min: [70, 110], max: [130, 130] }, state: 'current' }]);
  // Settings change what is drawn, never the computed result.
  assert.equal(sheetPlot({ hidden: 'off' }).plot.strokes.filter((stroke) => stroke.layer === 'hidden').length, 0);
  assert.equal(sheetPlot({ tangent: 'thin' }).plot.strokes.filter((stroke) => stroke.layer === 'tangent').length, 1);
  assert.equal(sheetPlot({ tangent: 'full' }).plot.strokes.filter((stroke) => stroke.layer === 'visible').length, 7);
});

test('the border and the title block sit inside the margins with their fields', () => {
  const { plot } = sheetPlot();
  const border = plot.strokes.filter((stroke) => stroke.layer === 'border');
  assert.equal(border.length, 4);
  const box = drawingBounds(border.map((stroke) => stroke.curve));
  assert.deepEqual(box, { min: [MARGIN, MARGIN], max: [297 - MARGIN, 210 - MARGIN] });
  const cells = titleBlockCells(plot.size);
  assert.deepEqual(cells.box, [297 - MARGIN - TITLE_SIZE[0], MARGIN, 297 - MARGIN, MARGIN + TITLE_SIZE[1]]);
  const texts = plot.texts.map((text) => text.text);
  for (const expected of ['Plate (rev. A)', 'P-100', 'Steel', '1:2'.replace('1:2', '2:1'), '2026-01-02', 'Drafter', '1 of 2', 'First angle']) assert.ok(texts.includes(expected), expected);
  const title = plot.texts.find((text) => text.text === 'Plate (rev. A)');
  assert.ok(title.bold);
  // Every text fits in its cell.
  for (const cell of cells.cells) {
    for (const text of plot.texts.filter((item) => item.at[0] >= cell.box[0] && item.at[0] < cell.box[2] && item.at[1] > cell.box[1] && item.at[1] < cell.box[3])) {
      assert.ok(text.at[0] + textWidth(text.text, text.size) <= cell.box[2], `${text.text} fits`);
    }
  }
  assert.equal(fitText('A very long title that cannot possibly fit into this tiny cell', 5, 30).text.endsWith('...'), true);
});

test('the projection symbol puts the end view left of the cone in third angle and right of it in first', () => {
  const circleX = (projection) => projectionSymbol(projection, [0, 0]).find((stroke) => stroke.curve.kind === 'conic').curve.c[0];
  const coneX = (projection) => projectionSymbol(projection, [0, 0]).find((stroke) => stroke.curve.kind === 'line').curve.a[0];
  assert.ok(circleX('third') < coneX('third'));
  assert.ok(circleX('first') > coneX('first'));
});

test('conic arcs become Bezier pieces within a few millionths of the radius and keep their exact ends', () => {
  const arc = { kind: 'conic', c: [1, 2], u: [500, 0], v: [0, 300], sweep: 2.5 };
  const pieces = conicBeziers(arc);
  assert.equal(pieces.length, 4);
  let worst = 0;
  pieces.forEach((p) => {
    for (let s = 0; s <= 1; s += 0.05) {
      const r = 1 - s;
      const q = [0, 1].map((i) => r * r * r * p[0][i] + 3 * r * r * s * p[1][i] + 3 * r * s * s * p[2][i] + s * s * s * p[3][i]);
      // Off the ellipse (x / 500)^2 + (y / 300)^2 = 1 by at most this much, measured along the major radius.
      worst = Math.max(worst, Math.abs(Math.hypot((q[0] - 1) / 500, (q[1] - 2) / 300) - 1) * 500);
    }
  });
  assert.ok(worst < 500 * 5e-6, `${worst}`);
  assert.deepEqual(pieces[0][0], conicAt(arc, 0));
  const form = principalConic({ kind: 'conic', c: [0, 0], u: [0, -2], v: [-1, 0], sweep: Math.PI, start: [0, -2], end: [0, 2] });
  near(form.a, 2); near(form.b, 1);
});

test('the PDF is well formed: exact page size, a valid cross-reference table, strokes in millimetres and Helvetica text', () => {
  const { plot } = sheetPlot();
  const bytes = writePdf([plot, plot], { title: 'Plate', now });
  const text = Buffer.from(bytes).toString('latin1');
  assert.ok(text.startsWith('%PDF-1.4\n'));
  assert.ok(text.endsWith('%%EOF\n'));
  assert.match(text, /\/Count 2/);
  assert.equal((text.match(/\/MediaBox \[0 0 841\.8898 595\.2756\]/g) ?? []).length, 2, 'A4 landscape in points');
  assert.match(text, /\/BaseFont \/Helvetica /);
  assert.match(text, /\/CreationDate \(D:20260102030405Z\)/);
  // The cross-reference table points at each object.
  const xref = Number(/startxref\n(\d+)\n/.exec(text)[1]);
  assert.ok(text.slice(xref).startsWith('xref\n'));
  const entries = text.slice(xref).split('\n').slice(3).filter((line) => / 00000 n $/.test(line)).map((line) => Number(line.slice(0, 10)));
  entries.forEach((offset, index) => assert.ok(text.slice(offset).startsWith(`${index + 1} 0 obj`), `object ${index + 1}`));
  // Each stream's /Length is its byte length.
  for (const match of text.matchAll(/<< \/Length (\d+) >>\nstream\n/g)) {
    const start = match.index + match[0].length;
    assert.equal(text.slice(start + Number(match[1]), start + Number(match[1]) + 9), 'endstream');
  }
  assert.match(text, /2\.834645669 0 0 2\.834645669 0 0 cm/);
  assert.match(text, /0\.5 w \[\] 0 d/);
  assert.match(text, /0\.25 w \[3 0\.75\] 0 d/);
  assert.match(text, /70 110 m 130 110 l S/, 'the bottom edge in sheet millimetres');
  assert.match(text, /\(Plate \\\(rev. A\\\)\) Tj/);
  assert.match(text, /\/F2 5 Tf/);
  near(PT_PER_MM, 2.834645669, 1e-9);
  assert.equal(pdfString('Größe – 5€ ✓'), '(Gr\\366\\337e \\226 5\\200 ?)');
});

test('the SVG has the paper size in millimetres, a group per layer and reads back at sheet coordinates', () => {
  const { plot } = sheetPlot();
  const svg = writeSvg(plot, { title: 'Plate & co' });
  assert.match(svg, /<svg xmlns="http:\/\/www.w3.org\/2000\/svg" width="297mm" height="210mm" viewBox="0 0 297 210">/);
  assert.match(svg, /<title>Plate &amp; co<\/title>/);
  for (const layer of ['visible', 'hidden', 'centre', 'border', 'title']) assert.match(svg, new RegExp(`<g id="${layer}">`));
  assert.match(svg, /stroke-dasharray="3 0.75"/);
  assert.match(svg, />Plate \(rev\. A\)<\/text>/);
  const back = parseSvg(svg);
  assert.deepEqual(back.size, [297, 210]);
  // Read back y up from the top edge: the file's coordinates are the sheet's, shifted by the paper height.
  const shifted = back.curves.map((curve) => curve);
  const line = shifted.find((curve) => curve.kind === 'line' && Math.abs(curve.a[0] - 70) < 1e-9 && Math.abs(curve.b[0] - 130) < 1e-9 && Math.abs(curve.a[1] - curve.b[1]) < 1e-9);
  assert.ok(line, 'the bottom edge of the view');
  near(line.a[1] + 210, 110, 1e-9);
  // Coordinates are written to 0.0001 mm.
  // The whole circle (radius 6 on paper) comes back as an exact conic of radius 6 at the view centre.
  const circles = back.curves.filter((curve) => curve.kind === 'conic' && Math.abs(Math.hypot(...curve.u) - 6) < 2e-4 && Math.abs(curve.c[0] - 100) < 2e-4);
  assert.ok(circles.length >= 1);
  near(circles[0].c[1] + 210, 120, 2e-4);
});

test('the DXF is AutoCAD 2000 in millimetres with layers, and the app\'s own DXF reader gets the sheet back exactly', () => {
  const { plot } = sheetPlot();
  const { text, counts } = writeDxf(plot);
  assert.match(text, /\$ACADVER\n1\nAC1015/);
  assert.match(text, /\$INSUNITS\n70\n4\n/);
  for (const layer of ['VISIBLE', 'HIDDEN', 'CENTER', 'BORDER', 'TITLE']) assert.match(text, new RegExp(`\n2\n${layer}\n70\n0\n62\n`));
  assert.match(text, /\nDASHED\n70\n0\n3\nDashed/);
  assert.ok(text.endsWith('0\nEOF\n'));
  // Handles are unique.
  const handles = [...text.matchAll(/\n0\n[A-Z_]+\n(?:2\n[A-Z_]+\n)?(?:5|105)\n([0-9A-F]+)\n/g)].map((match) => match[1]);
  assert.ok(handles.length > 50, `${handles.length} handles`);
  assert.equal(new Set(handles).size, handles.length);
  assert.ok(counts.CIRCLE >= 3 && counts.ARC === 1 && counts.ELLIPSE === 1 && counts.SPLINE === 1 && counts.TEXT > 10);
  const back = parseDxf(text);
  assert.equal(back.units.name, 'mm');
  assert.deepEqual(back.layers, ['BORDER', 'CENTER', 'HIDDEN', 'TITLE', 'VISIBLE']);
  assert.equal(back.skipped.TEXT, counts.TEXT, 'text is the only thing the reader skips');
  const visible = back.curves.filter((curve) => curve.layer === 'VISIBLE');
  assert.equal(visible.length, plot.strokes.filter((stroke) => stroke.layer === 'visible').length);
  // Every visible stroke comes back at the same place: compare bounding boxes curve by curve.
  const mine = plot.strokes.filter((stroke) => stroke.layer === 'visible').map((stroke) => drawingBounds([stroke.curve]));
  const theirs = visible.map((curve) => drawingBounds([curve]));
  for (const box of mine) assert.ok(theirs.some((other) => [0, 1].every((i) => Math.abs(other.min[i] - box.min[i]) < 1e-5 && Math.abs(other.max[i] - box.max[i]) < 1e-5)), JSON.stringify(box));
  // The half ellipse (outline) comes back as an ellipse arc over the same ends.
  const ellipse = visible.find((curve) => curve.kind === 'conic' && Math.abs(Math.hypot(...curve.u) - Math.hypot(...curve.v)) > 1e-3);
  assert.ok(ellipse);
  const ends = [conicAt(ellipse, 0), conicAt(ellipse, ellipse.sweep)].sort((a, b) => a[1] - b[1]);
  near(ends[0][0], 120, 1e-6); near(ends[0][1], 116, 1e-6);
  near(ends[1][0], 120, 1e-6); near(ends[1][1], 124, 1e-6);
});

// ---- Notes: what a sheet leaves out is on the sheet, so every export carries it ------------------------------------------------------
const VIEW_NOTE = 'Not in the model any more: Bracket · Not drawn (mesh bodies have no exact edges): Scan (1), Scan (2) · 3 curves fitted within 0.0001 mm';
const SHEET_NOTE = 'Drawn with the timeline rolled back to Extrude2: the 3 steps after it are not shown.';
function notedPlot() {
  let { drawings, id } = addSheet(EMPTY_DRAWINGS, { size: 'A4', projection: 'third', now });
  ({ drawings } = addView(drawings, id, { kind: 'base', orientation: 'front', scale: 2, at: [100, 120], bodies: { mode: 'visible' } }));
  const sheet = drawings.sheets[0];
  return plotSheet(sheet, new Map([['v1', { result, state: 'current', note: VIEW_NOTE }]]), { index: 0, count: 1, notes: [SHEET_NOTE, 'Fillet3 failed and is not shown.'] });
}
const noteLines = (plot) => plot.texts.filter((text) => text.layer === 'note');

test('a view\'s note is written under the view, wrapped to its width; the sheet\'s notes at its top left', () => {
  const plot = notedPlot();
  const notes = noteLines(plot);
  const under = notes.filter((text) => text.view === 'v1');
  // The view's box is x 70..130, y 110..130: its note starts at its left edge, below it, at least 70 mm wide.
  assert.ok(under.length >= 2, 'a long note is wrapped, not cut short');
  assert.equal(under.map((text) => text.text).join(' '), VIEW_NOTE.split(/\s+/).join(' '), 'every word of the note is on the sheet');
  assert.ok(under.every((text) => text.at[0] === 70 && text.at[1] < 110 && text.size === NOTE_SIZE));
  assert.ok(under.every((text) => textWidth(text.text, NOTE_SIZE) <= 70 + 1e-9));
  for (let i = 1; i < under.length; i++) assert.ok(under[i].at[1] < under[i - 1].at[1], 'lines go down the sheet');
  const sheetNotes = notes.filter((text) => !text.view);
  assert.deepEqual(sheetNotes.map((text) => text.text), [SHEET_NOTE, 'Fillet3 failed and is not shown.']);
  assert.ok(sheetNotes.every((text) => text.at[0] === MARGIN + 3 && text.at[1] > 210 - MARGIN - 10 && text.size === SHEET_NOTE_SIZE));
  assert.deepEqual(plot.views[0].note, VIEW_NOTE);
  // Nothing left out: no note lines.
  assert.equal(noteLines(sheetPlot().plot).length, 0);
  assert.deepEqual(wrapText('a b c', 2, 1000), ['a b c']);
  assert.deepEqual(wrapText('', 2, 10), []);
});

test('the notes are in the PDF, the SVG and the DXF', () => {
  const plot = notedPlot();
  const lines = noteLines(plot);
  const pdf = Buffer.from(writePdf([plot], { title: 'Plate', now })).toString('latin1');
  for (const text of lines) assert.ok(pdf.includes(`${pdfString(text.text)} Tj`), `PDF: ${text.text}`);
  const svg = writeSvg(plot, { title: 'Plate' });
  const group = /<g id="notes"[^>]*>([\s\S]*?)<\/g>/.exec(svg);
  assert.ok(group, 'the SVG has a notes group');
  const svgTexts = [...group[1].matchAll(/<text [^>]*>([^<]*)<\/text>/g)].map((match) => match[1].replace(/&apos;/g, "'").replace(/&amp;/g, '&'));
  assert.deepEqual(svgTexts, lines.map((text) => text.text));
  const { text: dxf, counts } = writeDxf(plot);
  assert.match(dxf, /\n2\nNOTES\n70\n0\n62\n/, 'a NOTES layer');
  const notesInDxf = [...dxf.matchAll(/\n0\nTEXT\n(?:[\s\S]*?)\n8\n([A-Z]+)\n[\s\S]*?\n1\n([^\n]*)\n/g)].filter((match) => match[1] === 'NOTES').map((match) => match[2]);
  assert.equal(notesInDxf.length, lines.length);
  assert.ok(notesInDxf.some((text) => text.startsWith('Drawn with the timeline rolled back to Extrude2')));
  assert.ok(notesInDxf.some((text) => text.includes('Not in the model any more')));
  assert.equal(counts.TEXT, plot.texts.length);
});

test('a view note stays inside the frame and off the title block; a name without spaces is cut short with an ellipsis', () => {
  // A4 landscape: the title block is x 107..287, y 10..46. A view low on the sheet, over the title block, and one low at the left.
  let { drawings, id } = addSheet(EMPTY_DRAWINGS, { size: 'A4', projection: 'third', now });
  ({ drawings } = addView(drawings, id, { kind: 'base', orientation: 'front', scale: 1, at: [200, 60], bodies: { mode: 'visible' } }));
  ({ drawings } = addView(drawings, id, { kind: 'base', orientation: 'top', scale: 1, at: [40, 14], bodies: { mode: 'visible' } }));
  const sheet = drawings.sheets[0];
  const low = { anchor: [0, 0], extent: { min: [-15, -5], max: [15, 5] }, curves: [], centres: [] };
  const long = `Not in the model any more: ${'Housing_Left_Half_'.repeat(8)}Rev7`;
  const plot = plotSheet(sheet, new Map([['v1', { result: low, state: 'current', note: VIEW_NOTE }], ['v2', { result: low, state: 'current', note: long }]]), {});
  const block = titleBlockCells([297, 210]).box;
  for (const text of noteLines(plot)) {
    const right = text.at[0] + textWidth(text.text, text.size);
    assert.ok(text.at[0] >= MARGIN && right <= 297 - MARGIN, `inside the border: ${JSON.stringify(text)}`);
    assert.ok(text.at[1] - 0.3 * text.size >= MARGIN && text.at[1] + text.size <= 210 - MARGIN, `inside the border: ${JSON.stringify(text)}`);
    const overBlock = text.at[0] < block[2] && right > block[0];
    assert.ok(!overBlock || text.at[1] - 0.3 * text.size > block[3], `off the title block: ${JSON.stringify(text)}`);
  }
  // v1 (box y 55..65) has no room under it above the title block: its note is above the view.
  assert.ok(noteLines(plot).filter((text) => text.view === 'v1').every((text) => text.at[1] > 65));
  // v2's long name is one line of its own, cut short with an ellipsis, no wider than the note.
  const cut = noteLines(plot).filter((text) => text.view === 'v2');
  assert.deepEqual(cut.slice(0, -1).map((text) => text.text).join(' '), 'Not in the model any more:');
  assert.match(cut.at(-1).text, /^Housing_Left_Half_.*\.\.\.$/);
  assert.ok(textWidth(cut.at(-1).text, NOTE_SIZE) <= 70 + 1e-9);
  assert.deepEqual(wrapText('Supercalifragilistic', 2.5, 10).map((line) => textWidth(line, 2.5) <= 10), [true]);
});

test('a view with nothing to draw still gets its note on the sheet, under its position', () => {
  let { drawings, id } = addSheet(EMPTY_DRAWINGS, { size: 'A3', projection: 'third', now });
  ({ drawings } = addView(drawings, id, { kind: 'base', orientation: 'front', scale: 1, at: [150, 150], bodies: { mode: 'bodies', ids: ['f8'] } }));
  const plot = plotSheet(drawings.sheets[0], new Map([['v1', { result: null, state: 'empty', note: 'Not in the model any more: f8' }]]), {});
  assert.deepEqual(noteLines(plot).map((text) => [text.text, text.at[0], text.at[1] < 150]), [['Not in the model any more: f8', 150, true]]);
  assert.equal(plot.strokes.filter((stroke) => stroke.view === 'v1').length, 0);
  assert.deepEqual(plot.views, [{ id: 'v1', box: null, state: 'empty', note: 'Not in the model any more: f8' }]);
  for (const text of [Buffer.from(writePdf([plot], { now })).toString('latin1'), writeSvg(plot, {}), writeDxf(plot).text]) assert.ok(text.includes('Not in the model any more: f8'));
});
