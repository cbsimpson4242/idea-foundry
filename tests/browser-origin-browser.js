// The Browser's Origin row and carets and the origin's size on screen, with real pointer input (npm run test:browser:browser-panel
// runs it after the panel checks):
//  - the tree starts with the document row, Origin and Analysis: no Document Settings node, no XY / XZ / YZ rows, no Analysis
//    hint, and neither Origin nor an empty Analysis has a caret;
//  - the Origin row's eye turns the origin off and on in the viewport (pixels and canvas[data-origin-drawn]);
//  - the origin keeps the same size on screen (measured from the pixels it draws) zoomed in close and zoomed far out;
//  - with the origin hidden, Create Sketch shows it for the pick, the XZ plane is picked in the viewport, and it hides again;
//  - the carets (Bodies, a component, Construction) are large, light on the dark panel, react to hover, and fold and unfold;
//  - a box on the origin corner covers the XY patch: a plain hover takes its face, Shift takes the plane through it, and a Shift
//    click puts a sketch on XY.
// Screenshots land in .cache/evidence/browser-panel/origin-<mode>-<name>.png.
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { planePoint } from '../src/frames.js';
import { armFileChooser } from './file-chooser.js';
import { createProjector } from './projection.js';
import { decodePng } from './screenshot-assertions.js';
import { pickOriginPlane, originPlanePoints } from './origin-pick.js';

const EVIDENCE = '.cache/evidence/browser-panel';
const ready = (page) => page.waitForFunction(() => document.querySelector('#status').dataset.state === 'ready', null, { timeout: 60000 });
const canvas = (page) => page.locator('canvas');
const features = async (page) => JSON.parse(await page.locator('#status').getAttribute('data-features') ?? '[]');
const originToggle = (page) => page.getByRole('button', { name: 'Origin', exact: true });
const drawn = (page, value) => page.waitForFunction((v) => document.querySelector('canvas').dataset.originDrawn === v, String(value), { timeout: 5000 });
const distance = (page) => canvas(page).evaluate((c) => { const [p, t] = JSON.parse(c.dataset.camera); return Math.hypot(...p.map((v, i) => v - t[i])); });

// The box (in page pixels) of the pixels that differ between two same-size screenshots of the canvas, or null.
function changedBox(a, b, threshold = 24) {
  const one = decodePng(a);
  const two = decodePng(b);
  assert.equal(one.width, two.width);
  let box = null;
  for (let y = 0; y < one.height; y++) {
    for (let x = 0; x < one.width; x++) {
      const i = (y * one.width + x) * one.channels;
      if (Math.max(...[0, 1, 2].map((c) => Math.abs(one.pixels[i + c] - two.pixels[i + c]))) <= threshold) continue;
      box = box ? { left: Math.min(box.left, x), top: Math.min(box.top, y), right: Math.max(box.right, x), bottom: Math.max(box.bottom, y) } : { left: x, top: y, right: x, bottom: y };
    }
  }
  return box && { ...box, width: box.right - box.left + 1, height: box.bottom - box.top + 1 };
}

// What the origin draws: the difference between the canvas with and without it (the eye of the Origin row), around world zero.
async function originFootprint(page, name) {
  const zero = (await createProjector(page))([0, 0, 0]);
  const area = await canvas(page).boundingBox();
  const half = 150;
  const clip = { x: Math.max(area.x, zero.x - half), y: Math.max(area.y, zero.y - half), width: 2 * half, height: 2 * half };
  await page.mouse.move(4, 4);
  const shown = await page.screenshot({ clip });
  await originToggle(page).click();
  await drawn(page, false);
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  const hidden = await page.screenshot({ clip });
  await originToggle(page).click();
  await drawn(page, true);
  await page.screenshot({ path: `${EVIDENCE}/${name}.png`, clip });
  const box = changedBox(shown, hidden);
  assert.ok(box, `${name}: the origin draws something`);
  return box;
}

// Zooms with the wheel over world zero (zoom follows the cursor, so the origin stays where it is) until `done(distance)`.
async function zoomAtOrigin(page, deltaY, done) {
  for (let step = 0; step < 60 && !done(await distance(page)); step++) {
    const zero = (await createProjector(page))([0, 0, 0]);
    await page.mouse.move(zero.x, zero.y);
    await page.mouse.wheel(0, deltaY);
    await page.waitForTimeout(60);
  }
  assert.ok(done(await distance(page)), `zoomed to ${await distance(page)}`);
  await page.waitForTimeout(250);
}

const luminance = (rgb) => {
  const [r, g, b] = rgb.match(/\d+(\.\d+)?/g).slice(0, 3).map(Number).map((v) => v / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a, b) => { const [x, y] = [luminance(a), luminance(b)].sort((m, n) => n - m); return (x + 0.05) / (y + 0.05); };

async function caretFacts(page, selector) {
  return page.locator(selector).evaluate((caret) => {
    const box = caret.getBoundingClientRect();
    const chevron = getComputedStyle(caret, '::before');
    let panel = caret.closest('#browser');
    return { width: box.width, height: box.height, color: getComputedStyle(caret).color, background: getComputedStyle(caret).backgroundColor,
      panel: getComputedStyle(panel).backgroundColor, transform: chevron.transform, content: chevron.content, expanded: caret.getAttribute('aria-expanded'),
      visible: getComputedStyle(caret).visibility !== 'hidden' && box.width > 0 };
  });
}

async function checkCaret(page, selector, rows, what) {
  const before = await caretFacts(page, selector);
  assert.equal(before.expanded, 'true', `${what}: starts open`);
  assert.ok(before.width >= 16 && before.height >= 16, `${what}: a click target of at least 16 px (${before.width} x ${before.height})`);
  assert.ok(contrast(before.color, before.panel) >= 7, `${what}: the chevron stands out on the dark panel (${before.color} on ${before.panel}: ${contrast(before.color, before.panel).toFixed(1)}:1)`);
  assert.notEqual(before.content, 'none', `${what}: a chevron is drawn`);
  const shownBefore = await rows.evaluateAll((list) => list.filter((row) => row.getClientRects().length).length);
  assert.ok(shownBefore > 0, `${what}: its rows show while open`);
  // Hover: a lighter chevron on a highlighted square.
  await page.locator(selector).hover();
  const hovered = await caretFacts(page, selector);
  assert.notEqual(hovered.background, before.background, `${what}: hover highlights the caret`);
  // Fold: the chevron turns to point right and the rows go away; unfold brings both back.
  await page.locator(selector).click();
  await page.waitForFunction((s) => document.querySelector(s).getAttribute('aria-expanded') === 'false', selector, { timeout: 5000 });
  await page.waitForFunction(([s, open]) => getComputedStyle(document.querySelector(s), '::before').transform !== open, [selector, before.transform], { timeout: 5000 });
  const folded = await caretFacts(page, selector);
  assert.notEqual(folded.transform, before.transform, `${what}: the chevron turns when folded`);
  assert.equal(await rows.evaluateAll((list) => list.filter((row) => row.getClientRects().length).length), 0, `${what}: folding hides its rows`);
  await page.locator(selector).click();
  await page.waitForFunction((s) => document.querySelector(s).getAttribute('aria-expanded') === 'true', selector, { timeout: 5000 });
  assert.equal(await rows.evaluateAll((list) => list.filter((row) => row.getClientRects().length).length), shownBefore, `${what}: unfolding shows them again`);
  await page.waitForFunction(([s, open]) => getComputedStyle(document.querySelector(s), '::before').transform === open, [selector, before.transform], { timeout: 5000 })
    .catch(async () => assert.fail(`${what}: the chevron points down again (${(await caretFacts(page, selector)).transform})`));
}

export async function exerciseBrowserOrigin(page, mode, { reload }) {
  await mkdir(EVIDENCE, { recursive: true });
  await reload();
  await page.mouse.move(4, 4);

  // ---- The tree's top: the document, Origin, Analysis ---------------------------------------------------------------------
  const top = await page.evaluate(() => [...document.querySelectorAll('#browser .tree > li')].filter((li) => li.getClientRects().length).slice(0, 3).map((li) => li.id));
  assert.deepEqual(top, ['browser-root', 'browser-origin', 'browser-analysis'], 'the Browser starts with the document row, Origin and Analysis');
  const text = await page.locator('#browser').innerText();
  for (const gone of ['Document Settings', 'Units: mm', 'Plastic Rules', 'XY plane', 'XZ plane', 'YZ plane', 'No saved analyses']) assert.ok(!text.includes(gone), `the Browser no longer shows "${gone}"`);
  assert.equal(await page.locator('#browser .plane-row[data-plane]').count(), 0, 'no origin plane rows');
  assert.equal((await caretFacts(page, '#browser-origin .tree-twist')).content, 'none', 'Origin has no expand arrow');
  assert.equal((await caretFacts(page, '#browser-analysis .tree-twist')).visible, false, 'an empty Analysis has no expand arrow');
  // The eye of every top-level folder lines up (the caret's place is kept where there is none).
  const iconLefts = await page.evaluate(() => ['#browser-origin .eye-button', '#browser-analysis .eye-static'].map((s) => Math.round(document.querySelector(s).getBoundingClientRect().left)));
  assert.equal(iconLefts[0], iconLefts[1], `Origin's eye and Analysis's icon line up: ${iconLefts}`);
  await page.locator('#browser').screenshot({ path: `${EVIDENCE}/origin-${mode}-tree-empty.png` });

  // ---- The Origin row's eye -------------------------------------------------------------------------------------------------
  assert.equal(await originToggle(page).getAttribute('aria-pressed'), 'true');
  assert.equal(await canvas(page).getAttribute('data-origin-drawn'), 'true');
  const home = await originFootprint(page, `origin-${mode}-home`);
  assert.equal(await originToggle(page).getAttribute('aria-pressed'), 'true', 'two clicks on the eye: shown again');

  // ---- Constant size on screen: zoomed in close and zoomed far out -------------------------------------------------------------
  // 64 px patches with 80 px axes, seen at the default isometric angle: the drawn footprint is about 60 to 100 px across.
  const inRange = (box, what) => assert.ok(box.width >= 50 && box.width <= 120 && box.height >= 50 && box.height <= 120, `${what}: the origin is ${box.width} x ${box.height} px`);
  inRange(home, 'home view');
  const start = await distance(page);
  await zoomAtOrigin(page, -400, (d) => d < start / 8);
  const near = { distance: await distance(page), extent: Number(await canvas(page).getAttribute('data-origin-extent')), box: await originFootprint(page, `origin-${mode}-zoomed-in`) };
  await zoomAtOrigin(page, 400, (d) => d > start * 8);
  const far = { distance: await distance(page), extent: Number(await canvas(page).getAttribute('data-origin-extent')), box: await originFootprint(page, `origin-${mode}-zoomed-out`) };
  assert.ok(far.distance / near.distance > 50, `two very different zoom levels (${near.distance.toFixed(1)} and ${far.distance.toFixed(1)})`);
  inRange(near.box, 'zoomed in');
  inRange(far.box, 'zoomed out');
  for (const key of ['width', 'height']) assert.ok(Math.abs(near.box[key] - far.box[key]) <= Math.max(near.box[key], far.box[key]) * 0.15, `the same size on screen: ${key} ${near.box[key]} vs ${far.box[key]}`);
  assert.ok(far.extent / near.extent > 50, `while its size in millimetres follows the zoom (${near.extent} → ${far.extent} mm, canvas[data-origin-extent])`);
  await page.getByRole('button', { name: 'Home view', exact: true }).click();
  await page.waitForTimeout(500);

  // ---- A hidden origin shows for a sketch's plane pick, and hides again ------------------------------------------------------
  await originToggle(page).click();
  await drawn(page, false);
  await page.getByRole('button', { name: 'Create Sketch', exact: true }).click();
  await drawn(page, true);
  assert.equal(await canvas(page).getAttribute('data-plane-picking'), 'true');
  assert.equal(await originToggle(page).getAttribute('aria-pressed'), 'false', 'the eye stays off while the origin shows for the pick');
  assert.ok((await originPlanePoints(page, 'XZ')).length > 0, 'the XZ patch is on screen');
  await page.screenshot({ path: `${EVIDENCE}/origin-${mode}-hidden-pick.png` });
  const picked = await pickOriginPlane(page, 'XZ');
  assert.equal(picked.verified, true, 'hovering the XZ patch pre-highlighted it before the click');
  await page.locator('#sketch-panel[data-phase="draw"]').waitFor();
  await drawn(page, false);
  // A line on the sketch shows which plane it lies on.
  await page.locator('button[data-sketch-tool="line"]').click();
  for (const [u, v] of [[4, 4], [14, 9]]) {
    const at = (await createProjector(page))(planePoint('XZ', u, v));
    await page.mouse.move(at.x, at.y);
    await page.mouse.click(at.x, at.y);
  }
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Finish Sketch', exact: true }).click();
  await page.waitForFunction(() => !document.querySelector('#viewport').dataset.sketchPhase);
  await ready(page);
  const sketch = (await features(page)).at(-1);
  assert.equal(sketch?.type, 'sketch');
  assert.deepEqual(sketch.placement, { origin: 'XZ' }, 'the sketch lies on the XZ plane picked while the origin was hidden');
  await drawn(page, false);
  await originToggle(page).click();
  await drawn(page, true);

  // ---- Carets fold and unfold ---------------------------------------------------------------------------------------------------
  // A body in the root, a component with a body, and a construction plane.
  const scene = [
    { id: 'f1', type: 'box', operation: 'new', placement: { origin: 'XY' }, u: 10, v: 10, length: 20, width: 20, height: 10 },
    { id: 'f2', type: 'box', operation: 'new', placement: { origin: 'XY' }, u: 40, v: 10, length: 10, width: 10, height: 10 },
    { id: 'f3', type: 'plane', method: 'offset', support: { origin: 'XY' }, distance: 30 },
  ];
  const assembly = { version: 1, components: [{ id: 'root', name: 'Root', parent: null, hidden: false, color: null }, { id: 'component-1', name: 'Lid', parent: 'root', hidden: false, color: null }], owners: [{ body: 'f2', component: 'component-1' }] };
  await openScene(page, 'carets', scene, { assembly });
  await page.locator('.cplane-row').first().waitFor();
  await page.mouse.move(4, 4);
  await page.locator('#browser').screenshot({ path: `${EVIDENCE}/origin-${mode}-tree-carets.png` });
  await checkCaret(page, '#browser-bodies .tree-twist', page.locator('.body-row[data-body="f1"]'), 'Bodies');
  await checkCaret(page, '.component-row[data-component="component-1"] .tree-twist', page.locator('.component-bodies[data-component="component-1"]'), 'the Lid component');
  await checkCaret(page, '#browser-construction .tree-twist', page.locator('.cplane-row'), 'Construction');
  await page.locator('#browser-construction .tree-twist').click();
  await page.mouse.move(4, 4);
  await page.locator('#browser').screenshot({ path: `${EVIDENCE}/origin-${mode}-tree-folded.png` });
  await page.locator('#browser-construction .tree-twist').click();

  // ---- A body covering an origin plane: Shift picks the plane through it ----------------------------------------------------
  // A 60 x 40 x 12 box on the origin corner covers the XY patch from above: a plain hover there takes its top face, Shift puts
  // the patches (drawn through bodies) first and takes the XY plane, releasing Shift gives the face back, and a Shift click puts
  // the sketch on XY.
  await openScene(page, 'covered', [{ id: 'f1', type: 'box', operation: 'new', placement: { origin: 'XY' }, u: 0, v: 0, length: 60, width: 40, height: 12 }]);
  await page.getByRole('button', { name: 'Home view', exact: true }).click();
  await page.waitForTimeout(500);
  await page.getByRole('button', { name: 'Create Sketch', exact: true }).click();
  await page.waitForFunction(() => document.querySelector('canvas').dataset.planePicking === 'true');
  const hover = () => canvas(page).evaluate((c) => ({ plane: c.dataset.planeHighlight || '', face: c.dataset.faceHighlight || '' }));
  const settle = (want) => page.waitForFunction((w) => { const c = document.querySelector('canvas'); return (c.dataset.planeHighlight || '') === w.plane && Boolean(c.dataset.faceHighlight) === w.face; }, want, { timeout: 2000 });
  // A point of the XY patch (where it is the nearest origin plane along the ray) that the box covers.
  let over = null;
  for (const point of await originPlanePoints(page, 'XY')) {
    await page.mouse.move(point.x, point.y);
    if (await settle({ plane: '', face: true }).then(() => true, () => false)) { over = point; break; }
  }
  assert.ok(over, `the box covers the XY patch: a plain hover there takes its face (${JSON.stringify(await hover())})`);
  await page.keyboard.down('Shift');
  await page.mouse.move(over.x + 1, over.y);
  await settle({ plane: 'XY', face: false }).catch(async () => assert.fail(`Shift takes the XY plane through the box: ${JSON.stringify(await hover())}`));
  await page.keyboard.up('Shift');
  await page.mouse.move(over.x, over.y);
  await settle({ plane: '', face: true }).catch(async () => assert.fail(`without Shift the face again: ${JSON.stringify(await hover())}`));
  await page.keyboard.down('Shift');
  await page.mouse.move(over.x + 1, over.y);
  await settle({ plane: 'XY', face: false });
  await page.screenshot({ path: `${EVIDENCE}/origin-${mode}-shift-pick.png` });
  await page.mouse.click(over.x + 1, over.y);
  await page.keyboard.up('Shift');
  await page.locator('#sketch-panel[data-phase="draw"]').waitFor();
  await page.locator('button[data-sketch-tool="line"]').click();
  for (const [u, v] of [[-20, -10], [-5, -15]]) {
    const at = (await createProjector(page))(planePoint('XY', u, v));
    await page.mouse.move(at.x, at.y);
    await page.mouse.click(at.x, at.y);
  }
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Finish Sketch', exact: true }).click();
  await page.waitForFunction(() => !document.querySelector('#viewport').dataset.sketchPhase);
  await ready(page);
  const onXY = (await features(page)).at(-1);
  assert.equal(onXY?.type, 'sketch');
  assert.deepEqual(onXY.placement, { origin: 'XY' }, 'the Shift click put the sketch on the XY plane, not on the box');
}

// Opens a project of `features` (and assembly metadata) from a file, as File > Open does.
async function openScene(page, name, scene, metadata = {}) {
  const directory = await mkdtemp(join(tmpdir(), 'foundry-browser-origin-'));
  const path = join(directory, `${name}.foundry.json`);
  await writeFile(path, JSON.stringify({ format: 'idea-foundry-project', version: 9, app: 'test', name, savedAt: new Date(0).toISOString(), summary: { steps: scene.length }, document: { features: scene, metadata, timelinePosition: scene.length } }));
  await armFileChooser(page);
  const chooser = page.waitForEvent('filechooser');
  await page.locator('#file-menu-button').click();
  await page.locator('#file-open').click();
  await (await chooser).setFiles(path);
  await page.waitForFunction((n) => JSON.parse(document.querySelector('#status').dataset.features || '[]').length === n && document.querySelector('#status').dataset.state === 'ready', scene.length, { timeout: 60000 });
}
