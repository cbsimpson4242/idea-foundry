import assert from 'node:assert/strict';
import { join } from 'node:path';
import { writeFile } from 'node:fs/promises';
import { armFileChooser } from './file-chooser.js';
import { download, palette } from './drawing-browser.js';
import { orientationFrame } from '../src/drawing-views.js';

// The drawing decisions (docs/DRAWINGS.md, "Drawing decisions") in the sheet editor with real pointer events: a distance picked in an
// isometric view marked PROJ on screen and in the SVG; the "Dimensions in millimetres" line on screen where the export writes it;
// a diameter switched to a radius and back (one Undo step each); Delete View saying what it takes with it (the dimensions on the view)
// and one Undo bringing it all back.

const settled = (page, count) => page.waitForFunction((expected) => {
  const s = document.querySelector('#status');
  return s.dataset.state === 'ready' && s.dataset.tool === 'idle' && JSON.parse(s.dataset.features || '[]').length === expected;
}, count, { timeout: 240000 });
const current = (page, count) => page.waitForFunction((expected) => {
  const values = Object.values(JSON.parse(document.querySelector('#drawing-canvas')?.dataset.states || '{}'));
  return values.length === expected && values.every((state) => state === 'current');
}, count, { timeout: 120000 });
const annotations = async (page) => JSON.parse(await page.locator('#drawing-canvas').getAttribute('data-annotations') || '[]');
const countIs = (page, expected) => page.waitForFunction((n) => JSON.parse(document.querySelector('#drawing-canvas').dataset.annotations || '[]').length === n, expected);
const XY = { origin: 'XY' };
const features = [
  { id: 'f1', type: 'box', operation: 'new', placement: XY, u: 0, v: 0, length: 30, width: 20, height: 10 },
  { id: 'f2', type: 'cylinder', operation: 'cut', placement: XY, u: 15, v: 10, diameter: 8, height: 40, lift: -10 },
];
const title = { title: '', partNumber: '', material: '', scale: '', date: '2026-01-01', drawnBy: '' };
const viewOf = (id, orientation, at) => ({ id, kind: 'base', orientation, scale: 2, at, bodies: { mode: 'visible' }, hidden: 'dashed', tangent: 'off', centres: true });
const project = (projection) => JSON.stringify({ format: 'idea-foundry-project', version: 20, name: 'Choices', document: { features, metadata: { drawings: { sheets: [
  { id: 's1', name: 'Choices', size: 'A3', orientation: 'landscape', projection, title, views: [viewOf('v1', 'top', [120, 190]), viewOf('v2', 'iso-top-right', [290, 170])] },
] } } } });
// A model point in a view's plane (x right, y up).
const inPlane = (frame, p) => [0, 1].map((axis) => { const d = axis ? frame.up : frame.right; return p[0] * d[0] + p[1] * d[1] + p[2] * d[2]; });
// The screen point of model point `p` in view `view` at 2:1 about the bodies' centre (the box's middle).
const screen = (page, view, frame, p) => page.evaluate(([id, q, a]) => {
  const group = document.querySelector(`#drawing-canvas .dw-view[data-view="${id}"]`);
  const point = new DOMPoint(2 * (q[0] - a[0]), 2 * (q[1] - a[1])).matrixTransform(group.getScreenCTM());
  return { x: point.x, y: point.y };
}, [view, inPlane(frame, p), inPlane(frame, [15, 10, 5])]);
async function pick(page, view, frame, p, pattern) {
  const point = await screen(page, view, frame, p);
  await page.mouse.move(point.x + 3, point.y + 3);
  await page.mouse.move(point.x, point.y, { steps: 2 });
  await page.waitForFunction((source) => new RegExp(source).test(document.querySelector('#drawing-canvas').dataset.hover || ''), pattern.source);
  await page.mouse.click(point.x, point.y);
}
async function placeAt(page, view, frame, p, count) {
  const point = await screen(page, view, frame, p);
  await page.mouse.move(point.x, point.y, { steps: 3 });
  await page.mouse.click(point.x, point.y);
  await countIs(page, count);
}
async function selectAnnotation(page, id) {
  const box = await page.locator(`#drawing-canvas .dw-annotation[data-annotation="${id}"] .dw-ann-hit-box`).boundingBox();
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await page.waitForFunction((which) => document.querySelector(`#drawing-canvas .dw-annotation[data-annotation="${which}"]`)?.classList.contains('dw-marked'), id);
}

export async function exerciseDrawingChoices(page, directory, { projection = 'first' } = {}) {
  const file = join(directory, `choices-${projection}.foundry.json`);
  await writeFile(file, project(projection));
  await page.locator('#viewport').focus();
  await armFileChooser(page);
  const chooser = page.waitForEvent('filechooser');
  await page.keyboard.press('Control+o');
  await (await chooser).setFiles(file);
  await settled(page, 2);
  await page.locator('#browser-drawings .drawing-sheet-name', { hasText: 'Choices' }).first().click();
  await page.waitForFunction(() => document.body.classList.contains('drawing-mode'));
  await current(page, 2);
  const top = orientationFrame('top'), iso = orientationFrame('iso-top-right');

  // A distance between two corners in the isometric view: at different depths, so the paper shows a projected size, marked PROJ.
  await page.locator('#drawing-tool-dimension').click();
  await page.waitForSelector('#drawing-panel[aria-label="Dimension"]');
  await pick(page, 'v2', iso, [0, 0, 10], /^point:f1\/\d+\/[ab]$/);
  await pick(page, 'v2', iso, [30, 0, 10], /^point:f1\/\d+\/[ab]$/);
  await placeAt(page, 'v2', iso, [15, -12, 10], 1);
  // The hole's rim in the top view: Ø8 by the rule.
  await pick(page, 'v1', top, [19, 10, 10], /^curve:/);
  await placeAt(page, 'v1', top, [36, 30, 10], 2);
  await page.locator('#drawing-workspace').focus();
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => document.querySelector('#drawing-panel').hidden);
  let shown = await annotations(page);
  assert.match(shown[0].text, /^\d+(\.\d+)? PROJ$/, JSON.stringify(shown[0]));
  assert.equal(shown[0].projected, true);
  assert.equal(shown[1].text, 'Ø8');
  assert.match(await page.locator('#drawing-canvas .dw-annotation[data-annotation="a1"] title').textContent(), /^PROJ: measured in this view's plane/);

  // The units line on screen is where the export writes it.
  const units = JSON.parse(await page.locator('#drawing-canvas').getAttribute('data-units'));
  assert.equal(units.text, 'Dimensions in millimetres');
  const svg = (await download(page, 'Export SVG (Open Sheet)')).bytes.toString('utf8');
  const written = svg.match(/<text x="([-0-9.]+)" y="([-0-9.]+)"[^>]*>Dimensions in millimetres<\/text>/);
  assert.ok(written, 'the SVG has the units line');
  assert.ok(Math.abs(Number(written[1]) - units.at[0]) < 1e-3 && Math.abs(297 - Number(written[2]) - units.at[1]) < 1e-3, `${written[1]},${written[2]} vs ${units.at}`);
  assert.match(svg, new RegExp(`>${shown[0].text}</text>`), 'the SVG carries the PROJ mark');

  // Ø switched to R and back by the user: one Undo step each; the status line says it is saved with the dimension.
  await selectAnnotation(page, 'a2');
  await palette(page, 'Diameter / Radius');
  await page.waitForFunction(() => JSON.parse(document.querySelector('#drawing-canvas').dataset.annotations)[1]?.text === 'R4');
  await page.waitForFunction(() => /Shown as a radius \(R\)/.test(document.querySelector('#status')?.textContent || ''));
  await page.locator('#drawing-workspace').focus();
  await page.keyboard.press('Control+z');
  await page.waitForFunction(() => JSON.parse(document.querySelector('#drawing-canvas').dataset.annotations)[1]?.text === 'Ø8');
  await page.keyboard.press('Control+y');
  await page.waitForFunction(() => JSON.parse(document.querySelector('#drawing-canvas').dataset.annotations)[1]?.text === 'R4');

  // Delete View on the isometric view says it takes its dimension with it; Delete does it in one step; one Undo brings both back.
  await page.keyboard.press('Escape');
  const isoBox = await page.locator('#drawing-canvas .dw-view[data-view="v2"] .dw-hit').boundingBox();
  await page.mouse.click(isoBox.x + 4, isoBox.y + 4);
  await page.waitForFunction(() => document.querySelector('#drawing-canvas .dw-view[data-view="v2"]')?.classList.contains('dw-selected'));
  const titleText = await page.locator('#drawing-delete-view').getAttribute('title');
  assert.equal(titleText, 'Delete 1 view with 1 dimension on it (one Undo brings them all back)');
  await page.locator('#drawing-workspace').focus();
  await page.keyboard.press('Delete');
  await countIs(page, 1);
  await page.waitForFunction(() => /1 view deleted with 1 dimension on it · Undo brings them all back/.test(document.querySelector('#status')?.textContent || ''));
  await page.keyboard.press('Control+z');
  await countIs(page, 2);
  shown = await annotations(page);
  assert.deepEqual(shown.map((item) => item.view), ['v2', 'v1'], 'the view and its dimension are back');
  await page.locator('#drawing-workspace').focus();
  await palette(page, 'Finish Drawing');
  await page.waitForFunction(() => !document.body.classList.contains('drawing-mode'));
}
