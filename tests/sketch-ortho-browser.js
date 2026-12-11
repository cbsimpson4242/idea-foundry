import assert from 'node:assert/strict';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createProjector } from './projection.js';
import { armFileChooser } from './file-chooser.js';
import { decodePng } from './screenshot-assertions.js';

// A sketch that looks square at its plane is a true plan view (orthographic), as in Fusion: bodies of any depth stay
// lined up with the sketch grid and the sketch geometry, wherever the view is panned or zoomed to. Real pointer input,
// aimed through the published camera (`data-projection`, `data-view-height`, tests/projection.js).
//
// Two tall bodies on the XY plane: a cylinder (diameter 200, 400 high) whose top face takes the sketch, and a box far off
// to one side. Their far ends (z = 0) lie 400 mm behind the sketch plane (z = 400).
const HEIGHT = 400;
const CYL = { u: 300, v: 150, diameter: 200 };
const BOX = { u: -420, v: -260, size: 120 };
// A pole beside the cylinder that stands 500 mm out of the sketch plane towards the eye.
const POLE = { u: 470, v: 150, diameter: 60, height: 900 };
const FEATURES = [
  { id: 'f1', type: 'cylinder', operation: 'new', placement: { origin: 'XY' }, u: CYL.u, v: CYL.v, diameter: CYL.diameter, height: HEIGHT },
  { id: 'f2', type: 'box', operation: 'new', placement: { origin: 'XY' }, u: BOX.u, v: BOX.v, length: BOX.size, width: BOX.size, height: HEIGHT },
  { id: 'f3', type: 'cylinder', operation: 'new', placement: { origin: 'XY' }, u: POLE.u, v: POLE.v, diameter: POLE.diameter, height: POLE.height },
];
// Points on each body's near end (in the sketch plane) and the matching points on its far end.
const PAIRS = [
  { name: 'cylinder axis', near: [CYL.u, CYL.v, HEIGHT], far: [CYL.u, CYL.v, 0] },
  { name: 'cylinder rim', near: [CYL.u - CYL.diameter / 2, CYL.v, HEIGHT], far: [CYL.u - CYL.diameter / 2, CYL.v, 0] },
  { name: 'box corner', near: [BOX.u, BOX.v, HEIGHT], far: [BOX.u, BOX.v, 0] },
  { name: 'box far corner', near: [BOX.u + BOX.size, BOX.v + BOX.size, HEIGHT], far: [BOX.u + BOX.size, BOX.v + BOX.size, 0] },
];

const status = (page) => page.locator('#status');
const projection = (page) => page.locator('canvas').evaluate((c) => c.dataset.projection || 'perspective');
const sketchPhase = (page) => page.locator('#viewport').evaluate((v) => v.dataset.sketchPhase || '');
const draft = (page) => page.locator('#viewport').getAttribute('data-sketch-draft').then((text) => (text ? JSON.parse(text) : null));
const near = (actual, expected, tolerance, message) => assert.ok(Math.abs(actual - expected) <= tolerance, `${message}: ${actual} vs ${expected}`);
const gap = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const eyeDistance = (page) => page.locator('canvas').evaluate((c) => { const [p, t] = JSON.parse(c.dataset.camera); return Math.hypot(p[0] - t[0], p[1] - t[1], p[2] - t[2]); });
// Mean brightness of the 5 x 5 screenshot pixels around a page point.
function brightness(image, { x, y }) {
  let sum = 0;
  for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) {
    const at = ((Math.round(y) + dy) * image.width + Math.round(x) + dx) * image.channels;
    sum += (image.pixels[at] + image.pixels[at + 1] + image.pixels[at + 2]) / 3;
  }
  return sum / 25;
}
const settled = (page, count) => page.waitForFunction((n) => {
  const s = document.querySelector('#status');
  return s.dataset.state === 'ready' && s.dataset.editing !== 'true' && JSON.parse(s.dataset.features ?? '[]').length === n;
}, count, { timeout: 90000 });
const ready = (page) => page.waitForFunction(() => document.querySelector('#status').dataset.state === 'ready', null, { timeout: 30000 });

async function openProject(page, name, features) {
  const directory = await mkdtemp(join(tmpdir(), 'foundry-sketch-ortho-'));
  const path = join(directory, `${name}.foundry.json`);
  await writeFile(path, JSON.stringify({ format: 'idea-foundry-project', version: 1, app: 'test', name, savedAt: new Date().toISOString(), summary: { steps: features.length }, document: { features } }));
  // The <input type="file"> fallback, which Playwright can answer (not the File System Access picker).
  await page.evaluate(() => { delete window.showSaveFilePicker; delete window.showOpenFilePicker; });
  await armFileChooser(page);
  const chooser = page.waitForEvent('filechooser');
  const accept = (dialog) => { void dialog.accept().catch(() => {}); };
  page.once('dialog', accept);
  await page.locator('#file-menu-button').click();
  await page.locator('#file-open').click();
  await (await chooser).setFiles(path);
  await page.waitForFunction((n) => document.querySelector('#status').dataset.project === n, name, { timeout: 60000 });
  await settled(page, features.length);
  page.off('dialog', accept);
}

// Screen offset between each body's far end and its near end (in the sketch plane): zero in a true plan view.
async function leans(page) {
  const project = await createProjector(page);
  return PAIRS.map(({ name, near: a, far: b }) => ({ name, near: project(a), far: project(b) }))
    .map(({ name, near: a, far: b }) => ({ name, dx: b.x - a.x, dy: b.y - a.y, gap: gap(a, b) }));
}
async function assertNoLean(page, label) {
  for (const { name, dx, dy, gap: offset } of await leans(page)) {
    assert.ok(offset <= 0.5, `${label}: the ${name} far end lies under its near end (lean ${dx.toFixed(1)}, ${dy.toFixed(1)} px)`);
  }
}
async function emptyCanvasPoint(page, fx = 0.5, fy = 0.82) {
  const rect = await page.locator('canvas').boundingBox();
  return { x: Math.round(rect.x + rect.width * fx), y: Math.round(rect.y + rect.height * fy) };
}
async function middleDrag(page, from, dx, dy, keys = []) {
  await page.mouse.move(from.x, from.y);
  for (const key of keys) await page.keyboard.down(key);
  await page.mouse.down({ button: 'middle' });
  await page.mouse.move(from.x + dx, from.y + dy, { steps: 10 });
  await page.mouse.up({ button: 'middle' });
  for (const key of [...keys].reverse()) await page.keyboard.up(key);
  await page.mouse.move(8, 8);
}
// Alt-click (no snapping) at a world point's screen position; the sketch tool takes the click on the sketch plane.
async function altClickAt(page, point) {
  const at = (await createProjector(page))(point);
  await page.mouse.move(at.x, at.y);
  await page.keyboard.down('Alt');
  await page.mouse.click(at.x, at.y);
  await page.keyboard.up('Alt');
}
async function enterFaceSketch(page) {
  await page.getByRole('button', { name: 'Create Sketch', exact: true }).click();
  await page.locator('#sketch-panel[data-phase="plane"]').waitFor();
  const top = (await createProjector(page))([CYL.u + 30, CYL.v + 30, HEIGHT]);
  await page.mouse.move(top.x - 3, top.y - 3);
  await page.mouse.move(top.x, top.y);
  await page.mouse.click(top.x, top.y);
  await page.locator('#sketch-panel[data-phase="draw"]').waitFor();
  await page.mouse.move(8, 8);
}

export async function exerciseSketchOrthographic(page, { artifacts = '.cache', mode = 'development' } = {}) {
  await openProject(page, 'tall-bodies', FEATURES);
  await page.getByRole('button', { name: 'Fit view' }).click();
  assert.equal(await projection(page), 'perspective', 'the model view is perspective before the sketch');

  // 1. Entering a sketch on the cylinder's top face looks straight down on it, orthographically.
  await enterFaceSketch(page);
  const cube = await page.locator('#view-cube').evaluate((c) => c.dataset.direction.split(',').map(Number));
  assert.ok(cube[2] > 0.999, `the sketch looks square at the face (ViewCube direction ${cube})`);
  const entered = await leans(page);
  console.log(`${mode}: entering the sketch: projection ${await projection(page)}, leans ${entered.map(({ name, dx, dy }) => `${name} (${dx.toFixed(1)}, ${dy.toFixed(1)})`).join(', ')}`);
  await page.screenshot({ path: `${artifacts}/${mode}-sketch-ortho-entered.png` });
  assert.equal(await projection(page), 'orthographic', 'a sketch square to its plane is drawn orthographically');
  await assertNoLean(page, 'entering the sketch');

  // 2. Panning moves the picture by exactly the cursor travel and never changes the bodies' shape.
  const start = await emptyCanvasPoint(page);
  const before = (await createProjector(page))(PAIRS[0].far);
  await middleDrag(page, start, 330, -240);
  assert.equal(await projection(page), 'orthographic', 'panning keeps the plan view');
  const after = (await createProjector(page))(PAIRS[0].far);
  near(after.x - before.x, 330, 1, 'pan follows the cursor (x)');
  near(after.y - before.y, -240, 1, 'pan follows the cursor (y)');
  await assertNoLean(page, 'panned up and right');
  await page.screenshot({ path: `${artifacts}/${mode}-sketch-ortho-panned.png` });
  await middleDrag(page, start, -380, 120);
  await assertNoLean(page, 'panned left');

  // 3. Zooming about the cursor keeps the plan view.
  const anchor = (await createProjector(page))(PAIRS[0].far);
  await page.mouse.move(anchor.x, anchor.y);
  const height = await page.locator('canvas').evaluate((c) => Number(c.dataset.viewHeight));
  await page.mouse.wheel(0, 300);
  await page.waitForFunction((h) => Number(document.querySelector('canvas').dataset.viewHeight) > h, height);
  await page.mouse.move(8, 8);
  assert.equal(await projection(page), 'orthographic', 'zooming keeps the plan view');
  near(gap(anchor, (await createProjector(page))(PAIRS[0].far)), 0, 1.5, 'wheel zoom is anchored at the cursor');
  await assertNoLean(page, 'zoomed out');

  // Fit frames every body along the sketch's view and keeps the plan view.
  await page.getByRole('button', { name: 'Fit view' }).click();
  await page.mouse.move(8, 8);
  assert.equal(await projection(page), 'orthographic', 'Fit in a sketch keeps the plan view');
  const fitted = await page.locator('#view-cube').evaluate((c) => c.dataset.direction.split(',').map(Number));
  assert.ok(fitted[2] > 0.999, `Fit in a sketch keeps looking square at it (ViewCube direction ${fitted})`);
  await assertNoLean(page, 'after Fit');
  const rect = await page.locator('canvas').boundingBox();
  const fitProject = await createProjector(page);
  for (const { name, near: a, far: b } of PAIRS) {
    for (const point of [a, b].map(fitProject)) {
      assert.ok(point.x > rect.x && point.x < rect.x + rect.width && point.y > rect.y && point.y < rect.y + rect.height, `Fit shows the ${name} (${point.x}, ${point.y})`);
    }
  }

  // A body standing out of the plane towards the eye stays whole when the view is zoomed in on the plane beside it, closer than
  // the body's top: the plan view is not cut off at the eye. Measured on the rendered picture.
  const canvas = await page.locator('canvas').boundingBox();
  const middle = { x: Math.round(canvas.x + canvas.width / 2), y: Math.round(canvas.y + canvas.height / 2) };
  const beside = (await createProjector(page))([POLE.u - 90, POLE.v, HEIGHT]);
  await page.mouse.move(beside.x, beside.y);
  await page.mouse.down({ button: 'middle' });
  await page.mouse.move(middle.x, middle.y, { steps: 8 });
  await page.mouse.up({ button: 'middle' });
  for (let step = 0; step < 30 && await eyeDistance(page) > 300; step++) {
    await page.mouse.move(middle.x, middle.y);
    await page.mouse.wheel(0, -200);
    await page.waitForTimeout(30);
  }
  await page.mouse.move(8, 8);
  const eye = await eyeDistance(page);
  assert.ok(eye < POLE.height - HEIGHT - 100, `zoomed in until the eye (${eye.toFixed(0)} mm out) is below the pole's top`);
  assert.equal(await projection(page), 'orthographic');
  await assertNoLean(page, 'zoomed in');
  // Pan the pole to the middle of the canvas, clear of the panels (panning keeps the zoom).
  const poleAt = (await createProjector(page))([POLE.u, POLE.v, POLE.height]);
  await middleDrag(page, { x: Math.min(poleAt.x, canvas.x + canvas.width - 300), y: poleAt.y }, middle.x - Math.min(poleAt.x, canvas.x + canvas.width - 300), middle.y - poleAt.y);
  assert.ok(await eyeDistance(page) < POLE.height - HEIGHT - 100, 'panning keeps the zoom');
  const project = await createProjector(page);
  const pole = project([POLE.u, POLE.v, POLE.height]);
  const outside = project([POLE.u + POLE.diameter * 1.5, POLE.v, HEIGHT]);
  assert.ok(pole.x > canvas.x + 20 && pole.x < canvas.x + canvas.width - 20, 'the pole is on screen');
  await page.screenshot({ path: `${artifacts}/${mode}-sketch-ortho-close.png` });
  const image = decodePng(await page.screenshot());
  const [body, background] = [brightness(image, pole), brightness(image, outside)];
  assert.ok(body > background + 40, `the pole is drawn whole in the zoomed plan view (brightness ${body.toFixed(0)} on it, ${background.toFixed(0)} beside it)`);
  await page.getByRole('button', { name: 'Fit view' }).click();
  await page.mouse.move(8, 8);

  // 4. Model edges at any depth line up with sketch geometry: a line Alt-clicked from the far end of the cylinder's axis to the
  // far corner of the box lands exactly on their plan positions, so its length is their true distance in the plane.
  await altClickAt(page, PAIRS[0].far);
  await altClickAt(page, PAIRS[3].far);
  await page.keyboard.press('Escape');
  const drawn = await draft(page);
  assert.equal(drawn.points.length, 2, 'one line was drawn');
  const [a, b] = drawn.points;
  const drawnLength = Math.hypot(b.u - a.u, b.v - a.v);
  const planLength = Math.hypot(PAIRS[3].far[0] - PAIRS[0].far[0], PAIRS[3].far[1] - PAIRS[0].far[1]);
  const perPixel = await page.locator('canvas').evaluate((c) => Number(c.dataset.viewHeight) / c.clientHeight);
  near(drawnLength, planLength, 2 * perPixel, 'a line clicked between far body edges has their plan distance');

  // 5. Orbiting away returns to perspective; the ViewCube face square to the sketch brings the plan view back.
  await middleDrag(page, start, 80, 50, ['Shift']);
  assert.equal(await projection(page), 'perspective', 'orbiting out of the sketch plane is perspective');
  assert.equal(await sketchPhase(page), 'draw', 'orbiting keeps the sketch open');
  await page.locator('.viewcube-face[data-face="Top"] [data-key="0,0,1"]').click();
  await page.waitForFunction(() => document.querySelector('canvas').dataset.projection === 'orthographic');
  await page.waitForTimeout(450);
  await page.mouse.move(8, 8);
  await assertNoLean(page, 'back to the Top view in the sketch');

  // 6. Finish restores the view from before the sketch; re-entering the sketch is a plan view again; Cancel restores it again.
  const finishedView = await page.locator('canvas').evaluate((c) => c.dataset.camera);
  await page.getByRole('button', { name: 'Finish Sketch', exact: true }).click();
  await page.waitForFunction(() => !document.querySelector('#viewport').dataset.sketchPhase);
  await settled(page, FEATURES.length + 1);
  assert.equal(await projection(page), 'perspective', 'Finish Sketch restores the perspective view from before');
  assert.notEqual(await page.locator('canvas').evaluate((c) => c.dataset.camera), finishedView);
  await middleDrag(page, start, 40, 30, ['Shift']);
  const orbited = await page.locator('canvas').evaluate((c) => c.dataset.camera);
  await page.locator('.timeline-feature').nth(FEATURES.length).dblclick();
  await page.locator('#sketch-panel[data-phase="draw"]').waitFor();
  await ready(page);
  await page.mouse.move(8, 8);
  assert.equal(await projection(page), 'orthographic', 're-entering the sketch is a plan view');
  await assertNoLean(page, 're-entered sketch');
  await middleDrag(page, start, -250, -200);
  await assertNoLean(page, 're-entered sketch, panned');
  await page.getByRole('button', { name: 'Cancel Sketch', exact: true }).click();
  await page.waitForFunction(() => !document.querySelector('#viewport').dataset.sketchPhase);
  assert.equal(await projection(page), 'perspective', 'Cancel restores the perspective view from before');
  assert.equal(await page.locator('canvas').evaluate((c) => c.dataset.camera), orbited, 'Cancel restores the orbited view from before re-entering');
  await ready(page);
  assert.equal(JSON.parse(await status(page).getAttribute('data-features')).length, FEATURES.length + 1);
}
