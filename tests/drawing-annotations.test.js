// Dimensions and notes on drawing sheets (docs/DRAWINGS.md, "Dimensions and notes"), the pure part: the data a sheet stores, its
// validation, the edits, Undo and Redo through the editor, the project file (version 24 only for sheets that use them; a sheet without
// them byte for byte as stage 1 wrote it), and the writers (the dimension's lines, arrowheads and text in the PDF, SVG and DXF).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { EMPTY_DRAWINGS, addAnnotation, addSheet, addView, deleteAnnotations, deleteViews, drawingsOf, duplicateSheet, updateAnnotation, updateDimStyle, validateDrawings, withDrawings } from '../src/drawing-sheet.js';
import { DIM_STYLE, formatNumber, styleOf, usesAnnotations, validateAnnotation, valueText } from '../src/drawing-annotations.js';
import { PROJECT_VERSION, parseProject, projectVersionFor, serializeProject } from '../src/project.js';
import { plotSheet } from '../src/drawing-plot.js';
import { writePdf } from '../src/drawing-pdf.js';
import { writeSvg } from '../src/drawing-svg.js';
import { writeDxf } from '../src/drawing-dxf.js';
import { parseDxf } from '../src/dxf-import.js';
import { uprightDirection } from '../src/drawing-dimensions.js';
import { createEditor } from '../src/editor.js';

const now = new Date(2026, 0, 2);
const box = { id: 'f1', type: 'box', operation: 'new', placement: { origin: 'XY' }, u: 0, v: 0, length: 30, width: 20, height: 10 };
// A line edge of the box, as a pick stores it (drawing-measure.js refFromSource): its name and its geometry.
const edge = (index, a, b, extra = {}) => ({ b: 'f1', e: index, n: { faces: [['f1:+n'], ['f1:-v']] }, g: { a, m: a.map((value, i) => (value + b[i]) / 2), b, k: 'line' }, ...extra });
const front = edge(6, [0, 0, 10], [30, 0, 10]);
function sheet() {
  let { drawings, id } = addSheet(EMPTY_DRAWINGS, { size: 'A3', projection: 'first', now });
  ({ drawings } = addView(drawings, id, { kind: 'base', orientation: 'top', scale: 2, at: [150, 150], bodies: { mode: 'visible' } }));
  return { drawings, id };
}
const length = { kind: 'length', view: 'v1', refs: [front], at: [0, -12] };

test('a dimension and a note are stored on their sheet; the key is left out when a sheet has none', () => {
  let { drawings, id } = sheet();
  assert.equal(drawings.sheets[0].annotations, undefined);
  let made;
  ({ drawings, id: made } = addAnnotation(drawings, id, length));
  assert.equal(made, 'a1');
  assert.equal(drawings.sheets[0].annotations.length, 1);
  ({ drawings } = addAnnotation(drawings, id, { kind: 'note', view: 'v1', refs: [], at: [10, 30], text: '  Break   all\tsharp edges ' }));
  assert.equal(drawings.sheets[0].annotations[1].text, 'Break all sharp edges', 'a note\'s text is cleaned');
  assert.equal(drawings.sheets[0].annotations[1].id, 'a2');
  drawings = updateAnnotation(drawings, id, 'a1', { at: [4, -20] });
  assert.deepEqual(drawings.sheets[0].annotations[0].at, [4, -20]);
  drawings = updateAnnotation(drawings, id, 'a2', { text: 'Deburr' });
  assert.equal(drawings.sheets[0].annotations[1].text, 'Deburr');
  assert.throws(() => updateAnnotation(drawings, id, 'a2', { text: '   ' }), /needs some text/);
  drawings = deleteAnnotations(drawings, id, ['a1', 'a2']);
  assert.equal(drawings.sheets[0].annotations, undefined, 'no list is kept for a sheet without any');
  assert.deepEqual(drawings, sheet().drawings);
});

test('validation refuses what the app could not have made', () => {
  const { drawings, id } = sheet();
  const bad = (annotation, pattern) => assert.throws(() => addAnnotation(drawings, id, annotation), pattern);
  bad({ ...length, view: 'v9' }, /view no longer exists/);
  bad({ ...length, kind: 'size' }, /unknown kind/);
  bad({ ...length, at: [0, NaN] }, /invalid position/);
  bad({ ...length, refs: [] }, /wrong number of references/);
  bad({ ...length, refs: [{ ...front, g: { ...front.g, k: 'circle' } }] }, /invalid circle/);
  bad({ ...length, refs: [{ ...front, n: { faces: [['f1:+n']] } }] }, /invalid name/);
  bad({ ...length, refs: [{ ...front, f: 2 }] }, /one edge or one face/);
  bad({ kind: 'distance', view: 'v1', refs: [front, front], at: [0, 0], orient: 'aligned' }, /between two points/);
  bad({ kind: 'distance', view: 'v1', refs: [{ ...front, p: 'a' }, { ...front, p: 'b' }], at: [0, 0], orient: 'diagonal' }, /orientation/);
  bad({ kind: 'radius', view: 'v1', refs: [front], at: [0, 0] }, /circular edge/);
  bad({ kind: 'note', view: 'v1', refs: [], at: [0, 0], text: '' }, /needs some text/);
  bad({ ...length, extra: true }, /unknown setting extra/);
  assert.throws(() => validateAnnotation({ ...length, id: 'x1' }, new Set(['v1'])), /invalid id/);
  // A whole sheet with two annotations of one id is refused.
  const twice = structuredClone(drawings);
  twice.sheets[0].annotations = [{ ...length, id: 'a1' }, { ...length, id: 'a1' }];
  assert.throws(() => validateDrawings(twice), /repeats the annotation id a1/);
  // A style setting out of range.
  assert.throws(() => updateDimStyle(drawings, id, { text: 0.2 }), /text height/);
  assert.throws(() => updateDimStyle(drawings, id, { units: 'furlong' }), /units/);
  assert.throws(() => updateDimStyle(drawings, id, { decimals: 9 }), /precision/);
});

test('deleting a view takes its dimensions with it; duplicating a sheet copies them', () => {
  let { drawings, id } = sheet();
  ({ drawings } = addView(drawings, id, { kind: 'projected', parent: 'v1', step: [0, -1], at: [150, 60] }));
  ({ drawings } = addAnnotation(drawings, id, length));
  ({ drawings } = addAnnotation(drawings, id, { ...length, view: 'v2' }));
  const copy = duplicateSheet(drawings, id);
  assert.deepEqual(copy.drawings.sheets[1].annotations, drawings.sheets[0].annotations);
  const gone = deleteViews(drawings, id, ['v2']);
  assert.deepEqual(gone.annotations, ['a2']);
  assert.deepEqual(gone.drawings.sheets[0].annotations.map((item) => item.id), ['a1']);
  const all = deleteViews(drawings, id, ['v1']);
  assert.equal(all.drawings.sheets[0].annotations, undefined);
});

test('the dimension style: defaults follow the document\'s millimetres; only changed settings are stored', () => {
  let { drawings, id } = sheet();
  assert.deepEqual(styleOf(drawings.sheets[0]), DIM_STYLE);
  drawings = updateDimStyle(drawings, id, { decimals: 3, units: 'in' });
  assert.deepEqual(drawings.sheets[0].dimStyle, { decimals: 3, units: 'in' });
  drawings = updateDimStyle(drawings, id, { decimals: DIM_STYLE.decimals, units: 'mm' });
  assert.equal(drawings.sheets[0].dimStyle, undefined, 'back to the defaults: the key goes');
  assert.equal(formatNumber(30, 2), '30');
  assert.equal(formatNumber(12.5, 2), '12.5');
  assert.equal(formatNumber(1 / 3, 3), '0.333');
  assert.equal(formatNumber(-0.0001, 2), '0');
  // Ties found after a unit conversion or the kernel's arithmetic: rounded as the value they stand for is written.
  assert.equal(valueText('length', 0.35, { ...DIM_STYLE, units: 'cm' }), '0.04', '0.35 mm is 0.035 cm, not 0.034999999999999996');
  assert.equal(formatNumber(1.0049999999999997, 2), '1.01', 'a kernel value of 1.005 mm');
  assert.equal(formatNumber(-1.0049999999999997, 2), '-1.01');
  assert.equal(valueText('length', 0.2667, { ...DIM_STYLE, units: 'in', decimals: 3 }), '0.011', '0.2667 mm is 0.0105 in');
  assert.equal(valueText('length', 0.8763, { ...DIM_STYLE, units: 'in', decimals: 3 }), '0.035', '0.8763 mm is 0.0345 in');
  assert.equal(valueText('length', 1.27, { ...DIM_STYLE, units: 'in', decimals: 1 }), '0.1', '1.27 mm is 0.05 in');
  // Every tie at three places of a thousandth of an inch, typed in mm.
  for (let k = 1; k < 400; k += 2) assert.equal(valueText('length', Number((k * 0.0127).toFixed(6)), { ...DIM_STYLE, units: 'in', decimals: 3 }), formatNumber((k + 1) / 2000, 3), `${k} half thousandths`);
  // Not rounded at twelve figures where there is no tie: a value just under one stays under at six places.
  assert.equal(formatNumber(0.9999994, 6), '0.999999');
  assert.equal(valueText('diameter', 8, DIM_STYLE), 'Ø8');
  assert.equal(valueText('radius', 4.25, DIM_STYLE), 'R4.25');
  assert.equal(valueText('angle', 63.43494882, DIM_STYLE), '63.43°');
  assert.equal(valueText('length', 42.426, DIM_STYLE, { trueLength: true }), '42.43 TL');
  assert.equal(valueText('length', 25.4, { ...DIM_STYLE, units: 'in' }), '1');
  assert.deepEqual(uprightDirection([-1, 0]), [1, 0], 'text never reads upside down');
  assert.deepEqual(uprightDirection([0, -1]), [0, 1], 'vertical text reads from the right');
});

test('Undo and Redo take back every dimension step, one at a time', async () => {
  const kernel = { cancel() {}, async evaluate(features) { return { features: features.map((feature) => feature.id), volume: 1 }; } };
  const editor = createEditor(kernel);
  assert.equal(editor.begin(box), true);
  assert.equal(await editor.apply(editor.state.draft), true);
  const step = (change) => assert.equal(editor.setMetadata(withDrawings(editor.state.metadata, change(drawingsOf(editor.state.metadata)))), true);
  const { drawings, id } = sheet();
  step(() => drawings);
  step((current) => addAnnotation(current, id, length).drawings);
  step((current) => updateAnnotation(current, id, 'a1', { at: [6, -30] }));
  step((current) => addAnnotation(current, id, { kind: 'note', view: 'v1', refs: [], at: [0, 40], text: 'Deburr' }).drawings);
  step((current) => deleteAnnotations(current, id, ['a1']));
  const annotations = () => (drawingsOf(editor.state.metadata).sheets[0].annotations ?? []).map((item) => `${item.id}@${item.at.join(',')}`);
  assert.deepEqual(annotations(), ['a2@0,40']);
  await editor.undo();
  assert.deepEqual(annotations(), ['a1@6,-30', 'a2@0,40'], 'Undo brings back the deleted dimension');
  await editor.undo();
  assert.deepEqual(annotations(), ['a1@6,-30']);
  await editor.undo();
  assert.deepEqual(annotations(), ['a1@0,-12'], 'Undo moves it back');
  await editor.undo();
  assert.deepEqual(annotations(), []);
  await editor.redo();
  await editor.redo();
  assert.deepEqual(annotations(), ['a1@6,-30']);
});

test('the project file: version 24 only for sheets with dimensions or notes; every other file as before, byte for byte', async () => {
  const fixtureText = await readFile(fileURLToPath(new URL('./fixtures/drawing-sheets-v20.foundry.json', import.meta.url)), 'utf8');
  const fixture = parseProject(fixtureText);
  // A file stage 1 wrote is written again exactly as it was.
  const again = serializeProject({ name: fixture.name, features: fixture.features, metadata: fixture.metadata, timelinePosition: fixture.timelinePosition }, { now: new Date(Date.UTC(2026, 0, 2)), app: 'Idea Foundry 3.0' });
  assert.equal(again, fixtureText);
  assert.equal(projectVersionFor(fixture.features, fixture.metadata), 20);
  // With a dimension: 24, and it reopens with it.
  const sheetId = drawingsOf(fixture.metadata).sheets[0].id;
  const annotated = addAnnotation(drawingsOf(fixture.metadata), sheetId, length).drawings;
  const metadata = withDrawings(fixture.metadata, annotated);
  assert.equal(usesAnnotations(metadata), true);
  assert.equal(projectVersionFor(fixture.features, metadata), 24);
  const text = serializeProject({ name: 'Dimensioned', features: fixture.features, metadata, timelinePosition: 1 }, { now });
  assert.equal(JSON.parse(text).version, 24);
  assert.deepEqual(parseProject(text).metadata.drawings, annotated);
  // A dimension style alone also needs 24 (version 22 refuses the key); taking every dimension and the style away goes back to 20.
  const styled = withDrawings(fixture.metadata, updateDimStyle(drawingsOf(fixture.metadata), sheetId, { decimals: 1 }));
  assert.equal(projectVersionFor(fixture.features, styled), 24);
  const cleared = withDrawings(fixture.metadata, deleteAnnotations(annotated, sheetId, ['a1']));
  assert.equal(serializeProject({ name: fixture.name, features: fixture.features, metadata: cleared, timelinePosition: 1 }, { now: new Date(Date.UTC(2026, 0, 2)), app: 'Idea Foundry 3.0' }), fixtureText);
  // This build reads 24 (and 25, 26) and refuses 27 with the newer-version message.
  assert.equal(PROJECT_VERSION, 26);
  assert.throws(() => parseProject(text.replace('"version":24,', '"version":27,')), /newer Idea Foundry \(file version 27; this one reads up to 26\)/);
  for (const version of [22, 23]) assert.equal(parseProject(fixtureText.replace('"version":20,', `"version":${version},`)).metadata.drawings.sheets.length, 1, `version ${version} is read`);
  // A file that claims an older version but carries annotations is refused by this build's own validation of that data only if the
  // data is wrong; the version is the writer's promise, so the release (which reads up to 22) refuses the 24 by its version check.
  assert.throws(() => parseProject(text.replace('"at":[0,-12]', '"at":[0,"x"]')), /The drawings are invalid/);
});

// A plot of a view result made by hand: a 30 x 20 box seen from the top at 2:1 (anchor at its centre) with its model table.
function boxResult() {
  const corners = [[0, 0], [30, 0], [30, 20], [0, 20]];
  const curves = corners.map((p, i) => ({ c: 'visible', g: { kind: 'line', a: p, b: corners[(i + 1) % 4] }, s: { b: 'f1', e: i } }));
  const edges = corners.map((p, i) => { const q = corners[(i + 1) % 4]; return { a: [...p, 10], m: [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2, 10], b: [...q, 10], k: 'line' }; });
  edges[0].name = front.n;
  return { curves, centres: [], model: { f1: { edges, faces: [] } }, anchor: [15, 10], extent: { min: [0, 0], max: [30, 20] }, skipped: [], missing: [], stats: {} };
}

test('the writers carry a dimension: its lines and arrowheads, and its value as text, in the PDF, SVG and DXF', () => {
  let { drawings, id } = sheet();
  const ref = { ...edge(0, [0, 0, 10], [30, 0, 10]) };
  ({ drawings } = addAnnotation(drawings, id, { kind: 'length', view: 'v1', refs: [ref], at: [0, -15] }));
  ({ drawings } = addAnnotation(drawings, id, { kind: 'note', view: 'v1', refs: [{ ...ref, u: 0.25 }], at: [40, 30], text: 'Polish this face' }));
  const results = new Map([['v1', { result: boxResult(), state: 'current' }]]);
  const plot = plotSheet(drawings.sheets[0], results, { index: 0, count: 1 });
  const dims = plot.strokes.filter((stroke) => stroke.layer === 'dimension');
  assert.ok(dims.length >= 4, 'extension lines, the dimension line and the leader');
  assert.equal(plot.fills.length, 3, 'two arrowheads on the dimension and one on the leader');
  assert.deepEqual(plot.annotations.map((item) => [item.id, item.state, item.text]), [['a1', 'ok', '30'], ['a2', 'ok', 'Polish this face']]);
  const texts = plot.texts.filter((text) => text.layer === 'dimension').map((text) => text.text);
  assert.deepEqual(texts, ['30', 'Polish this face', 'Dimensions in millimetres']);
  // The arrow tips are the ends of the 30 mm edge at 2:1, 15 mm below it on the sheet: x 120 and 180, y 150 - 20 - 15.
  const tips = plot.fills.slice(0, 2).map((fill) => fill.points[0]).sort((a, b) => a[0] - b[0]);
  for (const [tip, x] of [[tips[0], 120], [tips[1], 180]]) { assert.ok(Math.abs(tip[0] - x) < 1e-9 && Math.abs(tip[1] - 115) < 1e-9, JSON.stringify(tip)); }

  const svg = writeSvg(plot);
  assert.match(svg, /<g id="dimension">/);
  assert.match(svg, /<path fill="#000" stroke="none" d="M120 115L/);
  assert.match(svg, /<g id="dimensions"[^>]*>\n<text [^>]*>30<\/text>/);
  assert.match(svg, />Polish this face<\/text>/);
  const pdf = new TextDecoder('latin1').decode(writePdf([plot], { now }));
  assert.match(pdf, /\(30\) Tj/);
  assert.match(pdf, /\(Polish this face\) Tj/);
  assert.match(pdf, / h f\n/, 'filled arrowheads');
  const { text: dxf, counts } = writeDxf(plot);
  assert.match(dxf, /\n2\nDIMENSIONS\n70\n0\n62\n/, 'a DIMENSIONS layer');
  assert.equal(counts.SOLID, 3);
  const dimensionTexts = [...dxf.matchAll(/\n0\nTEXT\n(?:[\s\S]*?)\n8\n([A-Z]+)\n[\s\S]*?\n1\n([^\n]*)\n/g)].filter((match) => match[1] === 'DIMENSIONS').map((match) => match[2]);
  assert.deepEqual(dimensionTexts, ['30', 'Polish this face', 'Dimensions in millimetres']);
  const back = parseDxf(dxf);
  assert.ok(back.layers.includes('DIMENSIONS'));
  assert.equal(back.skipped.SOLID, 3, 'the app\'s reader skips the arrowheads and says so');

  // A sheet without annotations draws exactly as before: no DIMENSIONS layer, no fills, no dimension text.
  const plain = plotSheet(sheet().drawings.sheets[0], results, { index: 0, count: 1 });
  assert.equal(plain.fills, undefined);
  assert.equal(plain.annotations, undefined);
  assert.doesNotMatch(writeDxf(plain).text, /DIMENSIONS/);
  assert.doesNotMatch(writeSvg(plain), /dimension/);
});

test('a vertical dimension\'s text is turned to read from the right, in every writer', () => {
  let { drawings, id } = sheet();
  const side = { ...edge(1, [30, 0, 10], [30, 20, 10]), n: undefined };
  delete side.n;
  ({ drawings } = addAnnotation(drawings, id, { kind: 'length', view: 'v1', refs: [side], at: [15, 0] }));
  const plot = plotSheet(drawings.sheets[0], new Map([['v1', { result: boxResult(), state: 'current' }]]), {});
  const text = plot.texts.find((item) => item.text === '20');
  assert.equal(text.angle, 90);
  assert.match(writeSvg(plot), /transform="rotate\(-90 /);
  assert.match(new TextDecoder('latin1').decode(writePdf([plot], { now })), /0 1 -1 0 [0-9.]+ [0-9.]+ Tm \(20\) Tj/);
  assert.match(writeDxf(plot).text, /\n1\n20\n50\n90\n/);
});

test('precision 0 keeps a whole number\'s own zeros; only zeros after the decimal point are dropped', () => {
  for (const [value, decimals, text] of [[10, 0, '10'], [100, 0, '100'], [250, 0, '250'], [0, 0, '0'], [-0, 0, '0'], [0.5, 0, '1'], [-0.5, 0, '-1'],
    [1.005, 2, '1.01'], [10.10, 2, '10.1'], [10, 2, '10'], [100.004, 2, '100'], [-0.004, 2, '0'], [120, 3, '120'], [1e-7, 2, '0']]) {
    assert.equal(formatNumber(value, decimals), text, `${value} at ${decimals} decimals`);
  }
  const at = (decimals, units = 'mm') => ({ ...DIM_STYLE, decimals, units });
  assert.equal(valueText('diameter', 20, at(0)), 'Ø20');
  assert.equal(valueText('radius', 50, at(0)), 'R50');
  assert.equal(valueText('angle', 90, at(0)), '90°');
  assert.equal(valueText('length', 250, at(0)), '250');
  assert.equal(valueText('length', 250, at(0, 'cm')), '25');
  // Inches: 254 mm is 10 in at every precision; 10 mm is 0.3937... in.
  for (const decimals of [0, 1, 2, 3]) assert.equal(valueText('length', 254, at(decimals, 'in')), '10');
  assert.deepEqual([0, 1, 2, 3, 4].map((decimals) => valueText('length', 10, at(decimals, 'in'))), ['0', '0.4', '0.39', '0.394', '0.3937']);
  assert.equal(valueText('length', 508, at(0, 'in')), '20');
});

test('a 30 mm length at precision 0 is written 30 on the sheet and in the PDF, SVG and DXF', () => {
  let { drawings, id } = sheet();
  ({ drawings } = addAnnotation(drawings, id, { kind: 'length', view: 'v1', refs: [edge(0, [0, 0, 10], [30, 0, 10])], at: [0, -15] }));
  drawings = updateDimStyle(drawings, id, { decimals: 0 });
  const plot = plotSheet(drawings.sheets[0], new Map([['v1', { result: boxResult(), state: 'current' }]]), { index: 0, count: 1 });
  assert.deepEqual(plot.annotations.map((item) => item.text), ['30']);
  assert.match(writeSvg(plot), />30<\/text>/);
  assert.match(new TextDecoder('latin1').decode(writePdf([plot], { now })), /\(30\) Tj/);
  assert.match(writeDxf(plot).text, /\n1\n30\n/);
});

test('a note is written into the DXF as typed: % ^ \\ and characters beyond ASCII are escaped, never read as codes', () => {
  let { drawings, id } = sheet();
  const text = '100% of %%c10 a^Jb C:\\U+0041 Ø10 ±0.1° € é';
  ({ drawings } = addAnnotation(drawings, id, { kind: 'note', view: 'v1', refs: [], at: [40, 30], text }));
  const plot = plotSheet(drawings.sheets[0], new Map([['v1', { result: boxResult(), state: 'current' }]]), {});
  const dxf = writeDxf(plot).text;
  const written = [...dxf.matchAll(/\n0\nTEXT\n[\s\S]*?\n1\n([^\n]*)\n/g)].map((match) => match[1]).find((value) => value.startsWith('100'));
  assert.equal(written, '100%%% of %%%%%%c10 a^ Jb C:\\U+005CU+0041 \\U+00D810 \\U+00B10.1\\U+00B0 \\U+20AC \\U+00E9');
  // Read back as AutoCAD reads TEXT: %%% is %, "^ " is ^, \U+XXXX the character.
  const decoded = written.replace(/%%%/g, '%').replace(/\^ /g, '^').replace(/\\U\+([0-9A-F]{4})/g, (_, hex) => String.fromCodePoint(parseInt(hex, 16)));
  assert.equal(decoded, text);
  assert.doesNotMatch(written.replace(/%%%/g, ''), /%%/, 'no control code is left');
});

test('large values keep every decimal the precision asks for: no digits lost to twelve figures, no exponent, no -0', () => {
  // Written as a person types them; each expected text is the value rounded half away from zero at that many places.
  const cases = [
    [1e3, ['1000', '1000', '1000', '1000', '1000']],
    [1e6, ['1000000', '1000000', '1000000', '1000000', '1000000']],
    [1e7, ['10000000', '10000000', '10000000', '10000000', '10000000']],
    [123456789.123, ['123456789', '123456789.1', '123456789.12', '123456789.123', '123456789.123']],
    [123456789.12345, ['123456789', '123456789.1', '123456789.12', '123456789.123', '123456789.1235']],
    [12345678.98765, ['12345679', '12345679', '12345678.99', '12345678.988', '12345678.9877']],
    [1234567.00005, ['1234567', '1234567', '1234567', '1234567', '1234567.0001']],
    [1000000.0000001, ['1000000', '1000000', '1000000', '1000000', '1000000']],
    [999999.99995, ['1000000', '1000000', '1000000', '1000000', '1000000']],
    [9.9996, ['10', '10', '10', '10', '9.9996']],
    [179.99996, ['180', '180', '180', '180', '180']],
    [359.99995, ['360', '360', '360', '360', '360']],
  ];
  for (const [value, texts] of cases) {
    texts.forEach((text, decimals) => {
      assert.equal(formatNumber(value, decimals), text, `${value} at ${decimals} decimals`);
      assert.equal(formatNumber(-value, decimals), `-${text}`, `${-value} at ${decimals} decimals`);
    });
  }
  // Six places on a value of nine figures: the fifteen figures a double holds.
  assert.equal(formatNumber(123456789.123456, 6), '123456789.123456');
  assert.equal(formatNumber(9.9996, 3), '10', 'rounded up across a power of ten (10.000, its zeros after the point dropped)');
  // Never an exponent, at any size; never -0.
  assert.equal(formatNumber(1e21, 2), '1000000000000000000000');
  assert.equal(formatNumber(1.5e22, 0), '15000000000000000000000');
  assert.equal(formatNumber(-4e-7, 6), '0');
  assert.equal(formatNumber(-0.00049, 3), '0');
  // Through the sheet's units: a 1e6 mm length in metres and centimetres, an angle near a half turn.
  assert.equal(valueText('length', 123456789.12345, { ...DIM_STYLE, decimals: 4, units: 'mm' }), '123456789.1235');
  assert.equal(valueText('length', 1234567.5, { ...DIM_STYLE, decimals: 4, units: 'm' }), '1234.5675');
  assert.equal(valueText('length', 1e6, { ...DIM_STYLE, decimals: 4, units: 'cm' }), '100000');
  assert.equal(valueText('angle', 179.999999999, { ...DIM_STYLE, decimals: 4 }), '180°');
});

test('rounding twice keeps three guard figures: a dropped part just under a half is not rounded up', () => {
  // With one guard figure the first rounding took a dropped part in [0.45, 0.5) of the last place to 0.5 and the second rounded it up.
  assert.equal(formatNumber(341535.74803149607, 6), '341535.748031');
  // 100000.0000004999 at six places: its dropped part, 0.4999 of the last place, takes sixteen significant figures to write, one past
  // the fifteen a double holds; at fifteen figures (three past the last place) it is 0.500, within 1e-3 of a half, where the first
  // rounding treats it as a tie (as it does 1.0049999999999997 at two places). Values of fifteen figures just under the half round down.
  assert.equal(formatNumber(100000.0000004999, 6), '100000.000001');
  assert.equal(formatNumber(100000.000000499, 6), '100000');
  assert.equal(formatNumber(100000.00000049, 6), '100000');
  assert.equal(formatNumber(100000.0000004, 6), '100000');
  // A shown value that changes on sheets made before (a value of 10 000 or more at five or six places, its dropped part just under a
  // half): it was 19157.48032.
  assert.equal(formatNumber(19157.48031496063, 5), '19157.48031');
  for (const [value, decimals, text] of [[341535.74803149607, 6, '341535.748031'], [19157.48031496063, 5, '19157.48031']]) {
    assert.equal(formatNumber(-value, decimals), `-${text}`);
  }
  // The first rounding still absorbs noise just below a tie.
  assert.equal(formatNumber(1.005, 2), '1.01');
  assert.equal(formatNumber(1.0049999999999997, 2), '1.01');
});

test('values up to 1e9 at 0 to 6 places round as their digits do, wherever the dropped part is not at a half', () => {
  // The value is the double's first 17 significant figures (toPrecision(17)); the reference rounds those digits half away from zero
  // with BigInt arithmetic. The formatter keeps three figures past the last place shown, so it agrees wherever the dropped part is
  // further than 1e-3 of a last-place unit from a half. Past 15 significant figures a double has no more digits, so where the whole
  // figures and the places come to 13 or 14 (two or one guard figures) it agrees further than 5e-3 or 5e-2 of a unit from a half; at
  // 15 it rounds once, from the binary value, and agrees again outside 1e-3.
  const reference = (value, decimals) => {
    const [mantissa, exponent = '0'] = Math.abs(value).toPrecision(17).split('e');
    const [head, tail = ''] = mantissa.split('.');
    const digits = head + tail, point = head.length + Number(exponent), keep = point + decimals;
    let scaled = keep <= 0 ? 0n : BigInt(digits.slice(0, keep).padEnd(keep, '0'));
    const dropped = keep >= digits.length ? '' : digits.slice(Math.max(0, keep));
    const lead = keep < 0 ? '0'.repeat(-keep) : '';
    if (dropped && `${lead}${dropped}`[0] >= '5') scaled += 1n;
    const fraction = dropped ? Number(`0.${lead}${dropped}`) : 0;
    let text = scaled === 0n ? '0' : scaled.toString().padStart(decimals + 1, '0');
    if (decimals > 0 && text !== '0') text = `${text.slice(0, -decimals)}.${text.slice(-decimals)}`.replace(/0+$/, '').replace(/\.$/, '');
    return { text: text === '0' || value >= 0 ? text : `-${text}`, fraction };
  };
  let seed = 4242;
  const random = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  let checked = 0, nearHalf = 0;
  for (let n = 0; n < 40000; n++) {
    const decimals = n % 7;
    const whole = Math.floor(random() * 10); // 0 to 9 figures before the point
    const unit = 10 ** -decimals;
    // A whole number of last-place units and a dropped part, half of them within 0.1 of a half.
    const units = Math.floor(random() * 10 ** whole / unit);
    const part = random() < 0.5 ? 0.4 + random() * 0.2 : random();
    let value = (units + part) * unit;
    if (!(value < 1e9)) continue;
    if (random() < 0.5) value = -value;
    const { text, fraction } = reference(value, decimals);
    const magnitude = Math.abs(value);
    const figures = (magnitude < 1 ? 1 : Math.floor(magnitude).toFixed(0).length) + decimals;
    const guard = Math.min(15, Math.max(12, figures + 3)) - figures;
    const margin = guard >= 3 || guard <= 0 ? 1e-3 : 0.5 * 10 ** -guard + 1e-3;
    if (Math.abs(fraction - 0.5) <= margin) continue;
    if (Math.abs(fraction - 0.5) < 0.1) nearHalf++;
    checked++;
    assert.equal(formatNumber(value, decimals), text, `${value} at ${decimals} places`);
  }
  assert.ok(checked > 30000 && nearHalf > 10000, `${checked} values checked, ${nearHalf} within 0.1 of a half`);
});
