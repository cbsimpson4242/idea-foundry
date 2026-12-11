import assert from 'node:assert/strict';
import { expectTool } from './box-tool-browser.js';
import { createProjector } from './projection.js';
import { decodePng } from './screenshot-assertions.js';
import { originPlane } from './origin-pick.js';

// Real pointer, keyboard, menu and file-chooser input only. Reads observe published data-* attributes; nothing here mutates app state.
export const ready = (page) => page.waitForSelector('#status[data-state=ready]', { timeout: 90000 });
export const features = (page) => page.locator('#status').evaluate((e) => JSON.parse(e.dataset.features || '[]'));
export const featureCount = (page, n) => page.waitForFunction((count) => {
  const s = document.querySelector('#status');
  return s.dataset.state === 'ready' && s.dataset.editing === 'false' && JSON.parse(s.dataset.features || '[]').length === count;
}, n, { timeout: 90000 });
export const statusData = (page, name) => page.locator('#status').getAttribute('data-' + name);
export const viewportData = (page, name) => page.locator('#viewport').getAttribute('data-' + name);
export const assembly = (page) => page.locator('#status').evaluate((e) => JSON.parse(e.dataset.assembly || '{"components":[],"owners":[]}'));
// Body ids in model order (data-index), not tree order: bodies inside a component are listed under it in the Browser.
export const bodies = (page) => page.locator('.body-row').evaluateAll((rows) => rows.sort((a, b) => Number(a.dataset.index) - Number(b.dataset.index)).map((row) => row.dataset.body));
export const triangles = (page) => page.locator('canvas').getAttribute('data-triangles');
export const volume = async (page) => Number(await statusData(page, 'volume'));
export const waitVolume = (page, expected) => page.waitForFunction((v) => { const s = document.querySelector('#status'); return s.dataset.state === 'ready' && Math.abs(Number(s.dataset.volume) - v) < Math.max(1e-6, Math.abs(v) * 1e-9); }, expected, { timeout: 90000 });
export const openMenu = async (page, menu, item) => { await page.locator('#' + menu + '-menu-button').click(); await page.locator('#' + menu + '-menu-' + item).click(); };

// Create a box through the real tool: plane, two clicks, typed dimensions, OK.
export async function box(page, { x = 0, y = 0, z = 0, l = 20, w = 20, h = 10, op = 'new', count }) {
  await page.getByRole('button', { name: 'Create Box', exact: true }).click();
  await expectTool(page, 'plane');
  await originPlane(page, 'XY').click();
  await expectTool(page, 'corner');
  const rect = await page.locator('canvas').boundingBox();
  let seed = null;
  for (const fx of [.35, .45, .55, .3]) for (const fy of [.7, .6, .8, .5]) {
    const a = { x: rect.x + rect.width * fx, y: rect.y + rect.height * fy };
    const clear = await page.evaluate((at) => { const el = document.elementFromPoint(at.x, at.y); return Boolean(el?.closest('#viewport')) && !el.closest('section,button,input,select,textarea,dialog,#box-panel,#view-cube'); }, a);
    if (clear) { seed = a; break; }
  }
  assert.ok(seed, 'a clear canvas point remains for the first click');
  await page.mouse.click(seed.x, seed.y);
  await expectTool(page, 'size');
  await page.getByLabel('Length dimension', { exact: true }).fill('20');
  await page.getByLabel('Width dimension', { exact: true }).fill('20');
  await page.keyboard.press('Enter');
  await expectTool(page, 'edit');
  for (const [id, value] of [['panel-x', x], ['panel-y', y], ['panel-z', z], ['panel-length', l], ['panel-width', w], ['panel-height', h]]) {
    await page.locator('#' + id).fill(String(value));
    await page.locator('#' + id).blur();
    await ready(page);
  }
  await page.locator('#panel-operation').selectOption(op);
  await ready(page);
  await page.locator('#box-ok').click();
  await featureCount(page, count);
  await page.mouse.move(8, 8);
}
export async function cylinder(page, { x = 0, y = 0, z = 0, d = 4, h = 15, op = 'new', count }) {
  await page.getByRole('button', { name: 'Create Cylinder', exact: true }).click();
  await expectTool(page, 'plane');
  await originPlane(page, 'XY').click();
  await expectTool(page, 'corner');
  const project = await createProjector(page);
  const a = project([-15, 0, 0]), b = project([-10, 0, 0]);
  await page.mouse.click(a.x, a.y);
  await expectTool(page, 'size');
  await page.mouse.move(b.x, b.y, { steps: 3 });
  await page.mouse.click(b.x, b.y);
  await expectTool(page, 'edit');
  for (const [id, value] of [['panel-x', x], ['panel-y', y], ['panel-z', z], ['panel-length', d], ['panel-height', h]]) {
    await page.locator('#' + id).fill(String(value));
    await page.locator('#' + id).blur();
    await ready(page);
  }
  await page.locator('#panel-operation').selectOption(op);
  await ready(page);
  await page.locator('#box-ok').click();
  await featureCount(page, count);
  await page.mouse.move(8, 8);
}
// Pixel colours of the rendered page at page-space points (a real screenshot, decoded).
export async function sampleScreen(page, points) {
  const image = decodePng(await page.screenshot());
  return points.map(([x, y]) => { const at = (Math.round(y) * image.width + Math.round(x)) * image.channels; return Array.from(image.pixels.subarray(at, at + 3)); });
}
export async function projectBody(page, world) {
  const project = await createProjector(page);
  const at = project(world);
  return [at.x, at.y];
}
