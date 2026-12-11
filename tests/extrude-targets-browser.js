import assert from 'node:assert/strict';
import { createProjector } from './projection.js';
import { bodies, box, featureCount, features, ready } from './component-inspect-helpers.js';

// Extrude's participating bodies (Objects) in a real browser, with real pointer and keyboard input only. Body A is hidden; body B
// touches it. A face Extrude Join of B's top must keep B on screen (preview and result) and leave hidden A alone; adding A to
// Objects from the Browser merges A into B, which keeps its id. State is read from the data-* hooks on #status and #viewport.
const view = (page, name) => page.locator('#viewport').getAttribute(`data-${name}`);
const status = (page, name) => page.locator('#status').getAttribute(`data-${name}`);
const row = (page, id) => page.locator(`.body-row[data-body="${id}"]`);
const waitHook = (page, name, value) => page.waitForFunction(([key, want]) => document.querySelector('#viewport').dataset[key] === want, [name, value], { timeout: 30000 });
// An exact preview of `count` bodies with this volume is on screen, and these bodies are drawn.
const waitPreview = (page, { count, volume, shown }) => page.waitForFunction(([n, v, ids]) => {
  const s = document.querySelector('#status'), viewport = document.querySelector('#viewport');
  return s.dataset.state === 'ready' && s.dataset.previewBodies === String(n) && Math.abs(Number(s.dataset.previewVolume) - v) < 0.5 && viewport.dataset.shownBodies === ids;
}, [count, volume, shown], { timeout: 30000 });
const waitModel = (page, { volume, shown }) => page.waitForFunction(([v, ids]) => {
  const s = document.querySelector('#status'), viewport = document.querySelector('#viewport');
  return s.dataset.state === 'ready' && s.dataset.editing === 'false' && Math.abs(Number(s.dataset.volume) - v) < 0.5 && viewport.dataset.shownBodies === ids;
}, [volume, shown], { timeout: 30000 });
const hiddenBodies = async (page) => JSON.parse((await status(page, 'assembly')) || '{}').hiddenBodies ?? [];

export async function exerciseExtrudeTargets(page, mode) {
  await ready(page);
  // A: 10 x 20 x 20 at the origin (4000). B: 20 x 20 x 10 beside it, touching A's side at x = 10 (4000).
  await box(page, { x: 0, l: 10, w: 20, h: 20, count: 1 });
  await box(page, { x: 10, l: 20, w: 20, h: 10, count: 2 });
  assert.deepEqual(await bodies(page), ['f1', 'f2']);
  await waitModel(page, { volume: 8000, shown: 'f1,f2' });

  // Hide A with its Browser eye.
  await row(page, 'f1').locator('.eye-button').click();
  await waitHook(page, 'shownBodies', 'f2');
  assert.deepEqual(await hiddenBodies(page), ['f1']);

  // Select B's top face with the mouse and open Extrude: Join by default, Objects lists B alone.
  await page.getByRole('button', { name: 'Fit view' }).click();
  await page.mouse.move(8, 8);
  const top = (await createProjector(page))([22, 10, 10]);
  await page.mouse.move(top.x - 3, top.y);
  await page.mouse.click(top.x, top.y);
  await page.waitForFunction(() => JSON.parse(document.querySelector('#viewport').dataset.selection || '[]').length === 1, null, { timeout: 10000 });
  assert.match(await view(page, 'selection'), /Body2 \+z/);
  await page.getByRole('button', { name: 'Extrude', exact: true }).click();
  await page.locator('#extrude-panel').waitFor({ state: 'visible' });
  await waitHook(page, 'extrudeTargets', '["f2"]');
  assert.equal(await page.locator('#extrude-operation').inputValue(), 'join');
  assert.equal(await page.locator('#extrude-objects-row').isVisible(), true);
  assert.equal(await page.locator('#extrude-objects').innerText(), '1 body');

  // 5 mm: the preview keeps B (grown by 20 x 20 x 5) drawn and A apart (hidden). Before the fix B and the prism were merged into
  // hidden A: one preview body, nothing drawn.
  await page.locator('#extrude-distance').fill('5');
  await waitPreview(page, { count: 2, volume: 10000, shown: 'f2' });
  await page.screenshot({ path: `.cache/${mode}-extrude-targets-preview.png` });
  await page.keyboard.press('Enter');
  await featureCount(page, 3);
  await waitModel(page, { volume: 10000, shown: 'f2' });
  assert.deepEqual(await bodies(page), ['f1', 'f2']);
  assert.deepEqual(await hiddenBodies(page), ['f1'], 'A is still hidden');
  assert.deepEqual((await features(page))[2].targets, ['f2']);

  // Undo / Redo keep the list.
  await page.locator('#undo').click();
  await featureCount(page, 2);
  await waitModel(page, { volume: 8000, shown: 'f2' });
  await page.locator('#redo').click();
  await featureCount(page, 3);
  await waitModel(page, { volume: 10000, shown: 'f2' });
  assert.deepEqual((await features(page))[2].targets, ['f2']);

  // Re-edit from the timeline: the list comes back; Objects, then A's Browser row, adds hidden A. A merges into B, which keeps
  // its id, so the one result body stays drawn.
  await page.locator('.timeline-feature').last().dblclick();
  await page.locator('#extrude-panel').waitFor({ state: 'visible' });
  await waitHook(page, 'extrudeTargets', '["f2"]');
  await ready(page);
  await page.locator('#extrude-objects').click();
  await waitHook(page, 'extrudeObjects', 'picking');
  await row(page, 'f1').click();
  await waitHook(page, 'extrudeTargets', '["f2","f1"]');
  assert.equal(await page.locator('#extrude-objects').innerText(), '2 bodies');
  await waitPreview(page, { count: 1, volume: 10000, shown: 'f2' });
  // A second click on the row takes A out again.
  await row(page, 'f1').click();
  await waitHook(page, 'extrudeTargets', '["f2"]');
  await waitPreview(page, { count: 2, volume: 10000, shown: 'f2' });
  await row(page, 'f1').click();
  await waitHook(page, 'extrudeTargets', '["f2","f1"]');
  await waitPreview(page, { count: 1, volume: 10000, shown: 'f2' });
  await page.locator('#extrude-ok').click();
  await page.locator('#extrude-panel').waitFor({ state: 'hidden' });
  await waitModel(page, { volume: 10000, shown: 'f2' });
  assert.deepEqual(await bodies(page), ['f2']);
  assert.deepEqual((await features(page))[2].targets, ['f2', 'f1']);
  await page.screenshot({ path: `.cache/${mode}-extrude-targets-merged.png` });
  await page.locator('#undo').click();
  await waitModel(page, { volume: 10000, shown: 'f2' });
  assert.deepEqual(await bodies(page), ['f1', 'f2']);
  assert.deepEqual((await features(page))[2].targets, ['f2']);
}
