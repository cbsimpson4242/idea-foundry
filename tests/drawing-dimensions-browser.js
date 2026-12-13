import assert from 'node:assert/strict';
import { join } from 'node:path';
import { writeFile } from 'node:fs/promises';
import { armFileChooser } from './file-chooser.js';
import { download, palette } from './drawing-browser.js';

// Dimensions and notes in the sheet editor (docs/DRAWINGS.md, "Dimensions and notes") with real pointer events: each kind placed
// with the Dimension tool (hover, one or two picks, a click to place), a note with a leader and its text typed and edited, a
// dimension dragged, deleted and brought back by Undo, the model edited (the box made longer) and the values following it, the
// exports carrying them, a dimension whose edge is gone (the fillet suppressed) marked and re-attached; then a sheet of 200
// dimensions, whose redraw is timed (TIMING line) while one of them is dragged.

const settled = (page, count) => page.waitForFunction((expected) => {
  const s = document.querySelector('#status');
  return s.dataset.state === 'ready' && s.dataset.tool === 'idle' && JSON.parse(s.dataset.features || '[]').length === expected;
}, count, { timeout: 240000 });
const openFile = async (page, path, count) => {
  await page.locator('#viewport').focus();
  await armFileChooser(page);
  const chooser = page.waitForEvent('filechooser');
  await page.keyboard.press('Control+o');
  await (await chooser).setFiles(path);
  await settled(page, count);
};
const current = (page, count) => page.waitForFunction((expected) => {
  const values = Object.values(JSON.parse(document.querySelector('#drawing-canvas')?.dataset.states || '{}'));
  return values.length === expected && values.every((state) => state === 'current');
}, count, { timeout: 120000 });
const annotations = async (page) => JSON.parse(await page.locator('#drawing-canvas').getAttribute('data-annotations') || '[]');
const drawCount = async (page) => Number(await page.locator('#drawing-workspace').getAttribute('data-draw-count') || 0);
const XY = { origin: 'XY' };
// A 30 x 20 x 10 box with a hole of 8 at (15, 10) and its back right vertical edge filleted 5.
const features = [
  { id: 'f1', type: 'box', operation: 'new', placement: XY, u: 0, v: 0, length: 30, width: 20, height: 10 },
  { id: 'f2', type: 'cylinder', operation: 'cut', placement: XY, u: 15, v: 10, diameter: 8, height: 40, lift: -10 },
  { id: 'f3', type: 'round', body: 'f1', kind: 'fillet', size: 5, edges: [{ a: [30, 20, 0], m: [30, 20, 5], b: [30, 20, 10], name: { faces: [['f1:+u'], ['f1:+v']] } }] },
];
const title = { title: '', partNumber: '', material: '', scale: '', date: '2026-01-01', drawnBy: '' };
const viewOf = (id, orientation, at) => ({ id, kind: 'base', orientation, scale: 2, at, bodies: { mode: 'visible' }, hidden: 'dashed', tangent: 'off', centres: true });
function project(name, annotations = null) {
  const sheet = { id: 's1', name: 'Dims', size: 'A3', orientation: 'landscape', projection: 'first', title, views: [viewOf('v1', 'top', [140, 190]), viewOf('v2', 'front', [140, 90])], ...(annotations ? { annotations } : {}) };
  return JSON.stringify({ format: 'idea-foundry-project', version: annotations ? 24 : 20, name, document: { features, metadata: { drawings: { sheets: [sheet] } } } });
}
// The screen point of model point (x, y) in view `view` (top: x, y; front: x, z) at 2:1 about the bodies' centre `anchor`.
const screen = (page, view, model, anchor) => page.evaluate(([id, p, a]) => {
  const group = document.querySelector(`#drawing-canvas .dw-view[data-view="${id}"]`);
  const point = new DOMPoint(2 * (p[0] - a[0]), 2 * (p[1] - a[1])).matrixTransform(group.getScreenCTM());
  return { x: point.x, y: point.y };
}, [view, model, anchor]);
const TOP = [15, 10], FRONT = [15, 5];
async function hoverTo(page, point, pattern) {
  await page.mouse.move(point.x + 3, point.y + 3);
  await page.mouse.move(point.x, point.y, { steps: 2 });
  await page.waitForFunction((source) => new RegExp(source).test(document.querySelector('#drawing-canvas').dataset.hover || ''), pattern.source);
}
async function pick(page, view, model, anchor, pattern) {
  const point = await screen(page, view, model, anchor);
  await hoverTo(page, point, pattern);
  await page.mouse.click(point.x, point.y);
}
async function placeAt(page, view, model, anchor, preview, count) {
  const point = await screen(page, view, model, anchor);
  await page.mouse.move(point.x, point.y, { steps: 3 });
  if (preview) await page.waitForFunction((text) => document.querySelector('#drawing-canvas').dataset.preview === text, preview);
  await page.mouse.click(point.x, point.y);
  await page.waitForFunction((expected) => JSON.parse(document.querySelector('#drawing-canvas').dataset.annotations || '[]').length === expected, count);
}

export async function exerciseDrawingDimensions(page, directory, { report = () => {} } = {}) {
  const file = join(directory, 'dimensions.foundry.json');
  await writeFile(file, project('Dimensions'));
  await openFile(page, file, 3);
  await page.locator('#browser-drawings .drawing-sheet-name', { hasText: 'Dims' }).first().click();
  await page.waitForFunction(() => document.body.classList.contains('drawing-mode'));
  await current(page, 2);
  const computedBefore = await drawCount(page);

  // The Dimension tool from the ribbon: hover highlights what a click picks.
  await page.locator('#drawing-tool-dimension').click();
  await page.waitForSelector('#drawing-panel[aria-label="Dimension"]');
  // Length: the front edge, then a click below it.
  await pick(page, 'v1', [10, 0], TOP, /^curve:f1\//);
  await page.waitForFunction(() => document.querySelector('#drawing-panel [data-picks]')?.dataset.picks === '1');
  await placeAt(page, 'v1', [10, -8], TOP, '30', 1);
  // Horizontal and vertical distances: the front left corner to the hole's centre, the label above, then beside.
  await pick(page, 'v1', [0, 0], TOP, /^point:f1\/\d+\/[ab]$/);
  await pick(page, 'v1', [15, 10], TOP, /^point:f1\/\d+\/c$/);
  await placeAt(page, 'v1', [7, 26], TOP, '15', 2);
  await pick(page, 'v1', [0, 0], TOP, /^point:/);
  await pick(page, 'v1', [15, 10], TOP, /\/c$/);
  await placeAt(page, 'v1', [-9, 5], TOP, '10', 3);
  // Two parallel edges: the front and the back.
  await pick(page, 'v1', [5, 0], TOP, /^curve:/);
  await pick(page, 'v1', [5, 20], TOP, /^curve:/);
  await placeAt(page, 'v1', [-14, 10], TOP, '20', 4);
  // The hole's diameter and the fillet's radius.
  await pick(page, 'v1', [19, 10], TOP, /^curve:/);
  await placeAt(page, 'v1', [36, 32], TOP, 'Ø8', 5);
  await pick(page, 'v1', [30 - 5 + 5 * Math.SQRT1_2, 20 - 5 + 5 * Math.SQRT1_2], TOP, /^curve:/);
  await placeAt(page, 'v1', [40, 26], TOP, 'R5', 6);
  // The angle between the front and the left edge, the label inside the corner.
  await pick(page, 'v1', [12, 0], TOP, /^curve:/);
  await pick(page, 'v1', [0, 6], TOP, /^curve:/);
  await placeAt(page, 'v1', [6, 4], TOP, '90°', 7);
  // The hole's silhouettes in the front view (hidden lines, dashed): its diameter.
  await pick(page, 'v2', [11, 5], FRONT, /^curve:f1\/f\d+$/);
  await placeAt(page, 'v2', [15, 14], FRONT, 'Ø8', 8);
  let shown = await annotations(page);
  assert.deepEqual(shown.map((item) => [item.kind, item.state, item.text]), [['length', 'ok', '30'], ['distance', 'ok', '15'], ['distance', 'ok', '10'], ['parallel', 'ok', '20'],
    ['diameter', 'ok', 'Ø8'], ['radius', 'ok', 'R5'], ['angle', 'ok', '90°'], ['diameter', 'ok', 'Ø8']]);
  // Undo with the tool open and no picks takes back the last dimension; Redo brings it back.
  await page.locator('#drawing-workspace').focus();
  await page.keyboard.press('Control+z');
  await page.waitForFunction(() => JSON.parse(document.querySelector('#drawing-canvas').dataset.annotations).length === 7);
  await page.keyboard.press('Control+y');
  await page.waitForFunction(() => JSON.parse(document.querySelector('#drawing-canvas').dataset.annotations).length === 8);
  // Esc with a pick drops the pick and keeps the tool; Esc again closes it.
  await pick(page, 'v1', [10, 0], TOP, /^curve:/);
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => document.querySelector('#drawing-panel [data-picks]')?.dataset.picks === '0');
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => document.querySelector('#drawing-panel').hidden);

  // A note with a leader to the back edge: the Note tool, the edge, where the text goes, its text typed.
  await page.locator('#drawing-tool-note').click();
  await page.waitForSelector('#drawing-panel[aria-label="Note"]');
  await pick(page, 'v1', [8, 20], TOP, /^curve:/);
  const noteAt = await screen(page, 'v1', [-10, 34], TOP);
  await page.mouse.click(noteAt.x, noteAt.y);
  await page.waitForSelector('#drawing-workspace .drawing-note-editor');
  await page.keyboard.type('Break sharp edges');
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => JSON.parse(document.querySelector('#drawing-canvas').dataset.annotations).some((item) => item.kind === 'note' && item.text === 'Break sharp edges'));
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => document.querySelector('#drawing-panel').hidden);
  // Edit its text: double-click it, type, Enter (one Undo step).
  const noteBox = await page.locator('#drawing-canvas .dw-annotation[data-kind="note"] .dw-ann-hit-box').boundingBox();
  await page.mouse.dblclick(noteBox.x + noteBox.width / 2, noteBox.y + noteBox.height / 2);
  await page.waitForSelector('#drawing-workspace .drawing-note-editor');
  await page.keyboard.press('Control+a');
  await page.keyboard.type('Deburr all edges');
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => document.querySelector('#drawing-canvas .dw-annotation[data-kind="note"]')?.dataset.text === 'Deburr all edges');
  assert.equal((await annotations(page)).find((item) => item.kind === 'note').state, 'ok');

  // Drag the length dimension's text 20 px down: it moves (one Undo step), its value stays; nothing is recomputed.
  const lengthText = page.locator('#drawing-canvas .dw-annotation[data-annotation="a1"] .dw-dim-text');
  const before = await lengthText.boundingBox();
  await page.mouse.move(before.x + before.width / 2, before.y + before.height / 2);
  await page.mouse.down();
  await page.mouse.move(before.x + before.width / 2 + 10, before.y + before.height / 2 + 10, { steps: 3 });
  await page.mouse.move(before.x + before.width / 2 + 10, before.y + before.height / 2 + 20, { steps: 3 });
  await page.mouse.up();
  const after = await lengthText.boundingBox();
  assert.ok(Math.abs(after.y - before.y - 20) < 2, `the text moved down: ${before.y} -> ${after.y}`);
  assert.equal(await page.locator('#drawing-canvas .dw-annotation[data-annotation="a1"]').getAttribute('data-text'), '30');
  assert.ok(await page.locator('#drawing-canvas .dw-annotation[data-annotation="a1"]').evaluate((node) => node.classList.contains('dw-marked')), 'the dragged dimension is selected');
  // Delete removes it; Undo brings it back where it was dragged; Undo again puts it back where it was placed.
  await page.keyboard.press('Delete');
  await page.waitForFunction(() => !JSON.parse(document.querySelector('#drawing-canvas').dataset.annotations).some((item) => item.id === 'a1'));
  await page.keyboard.press('Control+z');
  await page.waitForFunction(() => JSON.parse(document.querySelector('#drawing-canvas').dataset.annotations).some((item) => item.id === 'a1'));
  assert.ok(Math.abs((await lengthText.boundingBox()).y - after.y) < 1);
  await page.keyboard.press('Control+z');
  await page.waitForFunction((y) => Math.abs(document.querySelector('#drawing-canvas .dw-annotation[data-annotation="a1"] .dw-dim-text').getBoundingClientRect().y - y) < 1, before.y);
  assert.equal(await drawCount(page), computedBefore, 'placing, dragging and deleting dimensions computed no view');

  // The model changes: the box made 50 long. The views are computed again and every dimension follows by name.
  await palette(page, 'Finish Drawing');
  await page.waitForFunction(() => !document.body.classList.contains('drawing-mode'));
  await page.locator('.timeline-feature').first().dblclick();
  await page.locator('#box-panel').waitFor({ state: 'visible' });
  await page.locator('#panel-length').fill('50');
  await page.locator('#panel-length').press('Enter');
  await page.locator('#box-panel').waitFor({ state: 'hidden' });
  await settled(page, 3);
  await page.locator('#browser-drawings .drawing-sheet-name', { hasText: 'Dims' }).first().click();
  await current(page, 2);
  await page.waitForFunction(() => JSON.parse(document.querySelector('#drawing-canvas').dataset.annotations).find((item) => item.id === 'a1')?.text === '50');
  shown = await annotations(page);
  assert.deepEqual(shown.map((item) => [item.kind, item.state, item.text]).slice(0, 8), [['length', 'ok', '50'], ['distance', 'ok', '15'], ['distance', 'ok', '10'], ['parallel', 'ok', '20'],
    ['diameter', 'ok', 'Ø8'], ['radius', 'ok', 'R5'], ['angle', 'ok', '90°'], ['diameter', 'ok', 'Ø8']]);

  // The exports carry the dimensions and the note.
  const pdf = (await download(page, 'Export PDF (All Sheets)')).bytes.toString('latin1');
  const svg = (await download(page, 'Export SVG (Open Sheet)')).bytes.toString('utf8');
  const dxf = (await download(page, 'Export DXF (Open Sheet)')).bytes.toString('utf8');
  for (const text of ['50', '15', '10', '20', 'R5', 'Deburr all edges', 'Dimensions in millimetres']) {
    assert.ok(pdf.includes(`(${text}) Tj`), `PDF: ${text}`);
    assert.ok(svg.includes(`>${text}</text>`), `SVG: ${text}`);
    assert.ok(new RegExp(`\\n8\\nDIMENSIONS\\n[\\s\\S]*?\\n1\\n${text}\\n`).test(dxf), `DXF: ${text}`);
  }
  assert.ok(pdf.includes('(\\330') && pdf.includes('8) Tj'), 'PDF: Ø8 in WinAnsi');
  assert.ok(svg.includes('>Ø8</text>'));
  assert.ok(dxf.includes('\\U+00D88'), 'DXF: Ø8');
  assert.ok(svg.includes('90°'));

  assert.equal(await page.locator('#drawing-canvas .dw-units').textContent(), 'Dimensions in millimetres');

  // The fillet suppressed: its radius dimension has lost its edge. It stays where it was, in the warning colour with its value struck
  // through, and the canvas notice says so once; Re-attach Dimension picks its geometry again (the hole: a diameter now).
  await palette(page, 'Finish Drawing');
  await page.waitForFunction(() => !document.body.classList.contains('drawing-mode'));
  await page.locator('.timeline-feature').nth(2).click({ button: 'right' });
  await page.locator('#timeline-menu').waitFor({ state: 'visible' });
  await page.locator('#timeline-menu').getByRole('menuitem', { name: 'Suppress', exact: true }).click();
  await settled(page, 3);
  await page.locator('#browser-drawings .drawing-sheet-name', { hasText: 'Dims' }).first().click();
  await current(page, 2);
  await page.waitForFunction(() => JSON.parse(document.querySelector('#drawing-canvas').dataset.annotations).find((item) => item.id === 'a6')?.state === 'lost');
  const lost = (await annotations(page)).find((item) => item.id === 'a6');
  assert.equal(lost.text, 'R5', 'its last value');
  assert.match(lost.reason, /edge is gone/);
  assert.ok(await page.locator('#drawing-canvas .dw-annotation[data-annotation="a6"]').evaluate((node) => node.classList.contains('dw-lost')));
  await page.waitForFunction(() => { const notice = document.querySelector('#canvas-notice'); return notice && !notice.hidden && /1 dimension lost its geometry \(radius R5 on the top view: its edge is gone from the model\)/.test(notice.textContent); });
  assert.equal((await annotations(page)).filter((item) => item.state === 'lost').length, 1, 'only that one');
  const lostBox = await page.locator('#drawing-canvas .dw-annotation[data-annotation="a6"] .dw-ann-hit-box').boundingBox();
  await page.mouse.click(lostBox.x + lostBox.width / 2, lostBox.y + lostBox.height / 2);
  await palette(page, 'Re-attach Dimension');
  await page.waitForSelector('#drawing-panel[aria-label="Re-attach Dimension"]');
  // The box is 50 long now: the view's anchor (the bodies' centre) is at x 25.
  const longer = [25, 10];
  await pick(page, 'v1', [19, 10], longer, /^curve:/);
  const reattachAt = await screen(page, 'v1', [40, 26], longer);
  await page.mouse.move(reattachAt.x, reattachAt.y, { steps: 3 });
  await page.mouse.click(reattachAt.x, reattachAt.y);
  await page.waitForFunction(() => { const item = JSON.parse(document.querySelector('#drawing-canvas').dataset.annotations).find((other) => other.id === 'a6'); return item?.state === 'ok' && item.kind === 'diameter' && item.text === 'Ø8'; });
  await page.waitForFunction(() => document.querySelector('#drawing-panel').hidden, null, { timeout: 5000 });
  await page.waitForFunction(() => { const notice = document.querySelector('#canvas-notice'); return !notice || notice.hidden || !/lost its geometry/.test(notice.textContent); });

  // A sheet of 200 dimensions: its redraw while one of them is dragged.
  const many = Array.from({ length: 200 }, (_, index) => ({ id: `a${index + 1}`, kind: 'length', view: 'v1', at: [((index % 20) - 10) * 4, -8 - Math.floor(index / 20) * 6],
    refs: [{ b: 'f1', e: 6, n: { faces: [['f1:+n'], ['f1:-v']] }, g: { a: [0, 0, 10], m: [15, 0, 10], b: [30, 0, 10], k: 'line' } }] }));
  const crowded = join(directory, 'crowded.foundry.json');
  await writeFile(crowded, project('Crowded', many));
  await page.keyboard.press('Escape');
  await palette(page, 'Finish Drawing');
  await page.waitForFunction(() => !document.body.classList.contains('drawing-mode'));
  await openFile(page, crowded, 3);
  await page.locator('#browser-drawings .drawing-sheet-name', { hasText: 'Dims' }).first().click();
  await current(page, 2);
  await page.waitForFunction(() => JSON.parse(document.querySelector('#drawing-canvas').dataset.annotations || '[]').filter((item) => item.state === 'ok').length === 200);
  const computed = await drawCount(page);
  const handle = await page.locator('#drawing-canvas .dw-annotation[data-annotation="a1"] .dw-dim-text').boundingBox();
  const samples = [];
  await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2);
  await page.mouse.down();
  for (let step = 1; step <= 20; step++) {
    await page.mouse.move(handle.x + handle.width / 2 + step * 2, handle.y + handle.height / 2 + step);
    samples.push(Number(await page.locator('#drawing-canvas').getAttribute('data-redraw-ms')));
  }
  await page.mouse.up();
  samples.sort((a, b) => a - b);
  const timing = { dimensions: 200, redrawMedianMs: samples[Math.floor(samples.length / 2)], redrawMaxMs: samples.at(-1) };
  report(timing);
  assert.equal(await drawCount(page), computed, 'dragging a dimension computed no view');
  assert.ok(timing.redrawMedianMs < 200, `a redraw of 200 dimensions takes ${timing.redrawMedianMs} ms`);
  await palette(page, 'Finish Drawing');
  await page.waitForFunction(() => !document.body.classList.contains('drawing-mode'));
}

// Dimensions and notes of views that draw no bodies (docs/DRAWINGS.md, "A view that draws no bodies"), on screen and in the exports;
// a note typed while another document tab is shown is kept in its own document; a click away from a note being typed in the Note tool
// keeps the note and starts no other.
const frontEdge = { b: 'f1', e: 6, n: { faces: [['f1:+n'], ['f1:-v']] }, g: { a: [0, 0, 10], m: [15, 0, 10], b: [30, 0, 10], k: 'line' } };
export function emptyViewsProject() {
  const box = { id: 'f1', type: 'box', operation: 'new', placement: XY, u: 0, v: 0, length: 30, width: 20, height: 10 };
  const mesh = { id: 'f7', type: 'mesh', name: 'Triangle', vertices: [100, 0, 0, 110, 0, 0, 100, 10, 0], triangles: [0, 1, 2], groupAngle: 30 };
  const views = [
    viewOf('v1', 'top', [120, 190]),
    { ...viewOf('v2', 'top', [300, 190]), bodies: { mode: 'bodies', ids: ['f9'] } }, // its only body is not in the model
    { ...viewOf('v3', 'top', [300, 90]), bodies: { mode: 'bodies', ids: ['f7'] } }, // only a mesh body
  ];
  const annotations = [
    { id: 'a1', kind: 'length', view: 'v1', refs: [frontEdge], at: [0, -12] },
    { id: 'a2', kind: 'length', view: 'v2', refs: [frontEdge], at: [0, -12] },
    { id: 'a3', kind: 'note', view: 'v3', refs: [{ ...frontEdge, u: 0.5 }], at: [20, 20], text: 'Leader to the box' },
    { id: 'a4', kind: 'note', view: 'v2', refs: [], at: [-20, 30], text: 'General note' },
  ];
  const sheet = { id: 's1', name: 'Empty', size: 'A3', orientation: 'landscape', projection: 'first', title, views, annotations };
  return JSON.stringify({ format: 'idea-foundry-project', version: 24, name: 'Empty views', document: { features: [box, mesh], metadata: { drawings: { sheets: [sheet] } } } });
}
const settledViews = (page, count) => page.waitForFunction((expected) => {
  const values = Object.values(JSON.parse(document.querySelector('#drawing-canvas')?.dataset.states || '{}'));
  return values.length === expected && values.every((state) => state === 'current' || state === 'empty');
}, count, { timeout: 120000 });
const states = async (page) => (await annotations(page)).map((item) => [item.id, item.state, item.reason ?? '', item.text]);
const NONE = 'its view draws no bodies now';
const openEmpty = async (page) => {
  await page.locator('#browser-drawings .drawing-sheet-name', { hasText: 'Empty' }).first().click();
  await page.waitForFunction(() => document.body.classList.contains('drawing-mode'));
  await settledViews(page, 3);
};
const finishDrawing = async (page) => {
  await palette(page, 'Finish Drawing');
  await page.waitForFunction(() => !document.body.classList.contains('drawing-mode'));
};
const noteEditors = (page) => page.locator('#drawing-workspace .drawing-note-editor').count();

export async function exerciseDrawingEmptyViews(page, directory) {
  const file = join(directory, 'empty-views.foundry.json');
  await writeFile(file, emptyViewsProject());
  await openFile(page, file, 2);
  await openEmpty(page);
  // A view whose body is gone (v2) and a view of only a mesh (v3): their dimension and leader are lost, drawn and listed; the note
  // without a leader is drawn as always; the view with its body is measured.
  await page.waitForFunction(() => JSON.parse(document.querySelector('#drawing-canvas').dataset.annotations || '[]').length === 4);
  assert.deepEqual(await states(page), [['a1', 'ok', '', '30'], ['a2', 'lost', NONE, '30'], ['a3', 'lost', NONE, 'Leader to the box'], ['a4', 'ok', '', 'General note']]);
  for (const id of ['a2', 'a3', 'a4']) {
    const group = page.locator(`#drawing-canvas .dw-annotation[data-annotation="${id}"]`);
    assert.ok((await group.locator('text').count()) > 0, `${id} is drawn`);
  }
  assert.ok(await page.locator('#drawing-canvas .dw-annotation[data-annotation="a2"]').evaluate((node) => node.classList.contains('dw-lost')));
  await page.waitForFunction(() => { const notice = document.querySelector('#canvas-notice'); return notice && !notice.hidden && /Empty: 2 dimensions and notes lost their geometry \(length 30 on the .*: its view draws no bodies now\)/.test(notice.textContent); });
  // In every export, and counted in the message after it.
  const pdf = (await download(page, 'Export PDF (All Sheets)')).bytes.toString('latin1');
  await page.waitForFunction(() => /1 dimension whose geometry is gone is struck through · 1 note points to geometry that is gone/.test(document.querySelector('#status').textContent), null, { timeout: 30000 });
  const svg = (await download(page, 'Export SVG (Open Sheet)')).bytes.toString('utf8');
  const dxf = (await download(page, 'Export DXF (Open Sheet)')).bytes.toString('utf8');
  for (const text of ['Leader to the box', 'General note']) {
    assert.ok(pdf.includes(`(${text}) Tj`), `PDF: ${text}`);
    assert.ok(svg.includes(`>${text}</text>`), `SVG: ${text}`);
    assert.ok(dxf.includes(`\n1\n${text}\n`), `DXF: ${text}`);
  }
  assert.equal((pdf.match(/\(30\) Tj/g) ?? []).length, 2, 'PDF: both lengths');
  assert.equal((svg.match(/>30<\/text>/g) ?? []).length, 2, 'SVG: both lengths');
  assert.equal((dxf.match(/\n1\n30\n/g) ?? []).length, 2, 'DXF: both lengths');

  // The timeline at its start: no view draws a body; every dimension and leader is lost; back at the end they are found again.
  await finishDrawing(page);
  await page.locator('#timeline-start').click();
  await page.waitForFunction(() => document.querySelector('#status').dataset.state === 'ready');
  await openEmpty(page);
  await page.waitForFunction((none) => JSON.parse(document.querySelector('#drawing-canvas').dataset.annotations || '[]').find((item) => item.id === 'a1')?.reason === none, NONE);
  assert.deepEqual(await states(page), [['a1', 'lost', NONE, '30'], ['a2', 'lost', NONE, '30'], ['a3', 'lost', NONE, 'Leader to the box'], ['a4', 'ok', '', 'General note']]);
  const rolled = (await download(page, 'Export SVG (Open Sheet)')).bytes.toString('utf8');
  assert.equal((rolled.match(/>30<\/text>/g) ?? []).length, 2, 'SVG at the timeline\'s start: both lengths, struck through');
  await finishDrawing(page);
  await page.locator('#timeline-end').click();
  await page.waitForFunction(() => document.querySelector('#status').dataset.state === 'ready');
  await openEmpty(page);
  await page.waitForFunction(() => JSON.parse(document.querySelector('#drawing-canvas').dataset.annotations || '[]').find((item) => item.id === 'a1')?.state === 'ok');
  assert.deepEqual((await states(page)).map((item) => item[1]), ['ok', 'lost', 'lost', 'ok']);

  // ---- The Note tool: a click away from a note being typed keeps it and starts no other ---------------------------------------------
  const anchor = [15, 10];
  await page.locator('#drawing-tool-note').click();
  await page.waitForSelector('#drawing-panel[aria-label="Note"]');
  const first = await screen(page, 'v1', [-30, 40], anchor);
  await page.mouse.click(first.x, first.y);
  await page.waitForSelector('#drawing-workspace .drawing-note-editor');
  await page.keyboard.type('Clicked away');
  const away = await screen(page, 'v1', [50, 40], anchor);
  await page.mouse.click(away.x, away.y);
  await page.waitForFunction(() => JSON.parse(document.querySelector('#drawing-canvas').dataset.annotations).some((item) => item.text === 'Clicked away'));
  await page.waitForTimeout(300);
  assert.equal(await noteEditors(page), 0, 'no new note field was opened by the click that kept the note');
  assert.equal(await page.locator('#drawing-panel').isVisible(), true, 'the tool stays open');
  // The next click is the tool's: a new note's field where it was clicked; Esc drops it, Esc closes the tool.
  await page.mouse.click(away.x, away.y);
  await page.waitForSelector('#drawing-workspace .drawing-note-editor');
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => !document.querySelector('#drawing-workspace .drawing-note-editor'));
  assert.equal((await annotations(page)).filter((item) => item.kind === 'note').length, 3, 'only the note typed was added');
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => document.querySelector('#drawing-panel').hidden);

  // ---- A note being typed when another document tab is shown is kept in its own document ----------------------------------------------
  const tabs = await page.evaluate(() => [...document.querySelectorAll('#doc-tabs .doc-tab')].map((tab) => tab.dataset.doc));
  const own = await page.evaluate(() => document.querySelector('#status').dataset.document);
  await page.locator('#drawing-tool-note').click();
  await page.waitForSelector('#drawing-panel[aria-label="Note"]');
  const typed = await screen(page, 'v1', [-30, 50], anchor);
  await page.mouse.click(typed.x, typed.y);
  await page.waitForSelector('#drawing-workspace .drawing-note-editor');
  await page.keyboard.type('Typed before the switch');
  // A new tab, shown without the field losing focus first (as a shortcut or a programmatic switch does).
  await page.evaluate(() => document.querySelector('#doc-new').click());
  await page.waitForFunction((count) => document.querySelectorAll('#doc-tabs .doc-tab').length === count + 1, tabs.length);
  await settled(page, 0);
  const fresh = await page.evaluate(() => document.querySelector('#status').dataset.document);
  assert.notEqual(fresh, own);
  assert.equal(await page.locator('#browser-drawings').isVisible(), false, 'the new design has no sheets: the note did not go there');
  await page.locator(`#doc-tabs .doc-tab[data-doc="${own}"]`).click();
  await page.waitForFunction((doc) => document.querySelector('#status').dataset.document === doc, own, { timeout: 30000 });
  await openEmpty(page);
  await page.waitForFunction(() => JSON.parse(document.querySelector('#drawing-canvas').dataset.annotations || '[]').some((item) => item.kind === 'note' && item.text === 'Typed before the switch'));
  // The new tab (unchanged) closes at once.
  await page.locator(`#doc-tabs .doc-tab[data-doc="${fresh}"]`).click({ button: 'middle' });
  await page.waitForFunction((count) => document.querySelectorAll('#doc-tabs .doc-tab').length === count, tabs.length);
  await finishDrawing(page);
}

// A shaft of 20 with a keyway along all of its length (its one cylinder face covers 337° about the axis): the Dimension tool on its
// silhouette in the front view gives its diameter, Ø20, as a drawing dimensions a shaft with a keyway (docs/DRAWINGS.md, the Ø / R
// rule: a diameter where the directions covered include some direction and its opposite, as more than half a turn does).
export async function exerciseDrawingKeyway(page, directory) {
  const shaft = [
    { id: 'f1', type: 'cylinder', operation: 'new', placement: XY, u: 0, v: 0, diameter: 20, height: 60 },
    { id: 'f2', type: 'box', operation: 'cut', placement: XY, u: -2, v: 7, length: 4, width: 5, height: 62, lift: -1 },
  ];
  const sheet = { id: 's1', name: 'Shaft', size: 'A3', orientation: 'landscape', projection: 'first', title, views: [viewOf('v1', 'front', [200, 150])] };
  const file = join(directory, 'keyway.foundry.json');
  await writeFile(file, JSON.stringify({ format: 'idea-foundry-project', version: 20, name: 'Keyway', document: { features: shaft, metadata: { drawings: { sheets: [sheet] } } } }));
  await openFile(page, file, 2);
  await page.locator('#browser-drawings .drawing-sheet-name', { hasText: 'Shaft' }).first().click();
  await page.waitForFunction(() => document.body.classList.contains('drawing-mode'));
  await current(page, 1);
  // The front view's bodies' centre: x 0, z 30.
  const ANCHOR = [0, 30];
  await page.locator('#drawing-tool-dimension').click();
  await page.waitForSelector('#drawing-panel[aria-label="Dimension"]');
  await pick(page, 'v1', [10, 40], ANCHOR, /^curve:f1\/f\d+$/);
  await placeAt(page, 'v1', [25, 45], ANCHOR, 'Ø20', 1);
  assert.deepEqual((await annotations(page)).map((item) => [item.kind, item.state, item.text]), [['diameter', 'ok', 'Ø20']]);
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => document.querySelector('#drawing-panel').hidden);
  await palette(page, 'Finish Drawing');
  await page.waitForFunction(() => !document.body.classList.contains('drawing-mode'));
}
