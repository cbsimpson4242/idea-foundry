import assert from 'node:assert/strict';
import { createProjector } from './projection.js';
import { expectTool, pickPlane, pointerTo } from './box-tool-browser.js';

// Extrude of several flat faces: Ctrl+click faces, then Extrude; inside the command a click on a face adds or removes it.
// Driven only by real mouse and keyboard input; state is read from the data-* hooks on #status and #viewport.
const status = (page) => page.locator('#status');
const read = async (page, name) => { const text = await status(page).getAttribute(`data-${name}`); return text === null ? null : JSON.parse(text); };
const press = (page, key) => page.keyboard.press(key);
const waitSelection = (page, expected) => page.waitForFunction((value) => document.querySelector('#viewport').dataset.selection === value, JSON.stringify(expected), { timeout: 5000 });
const waitFeatures = (page, count) => page.waitForFunction((expected) => {
  const s = document.querySelector('#status');
  return s.dataset.state === 'ready' && s.dataset.editing === 'false' && !s.dataset.extruding && JSON.parse(s.dataset.features || '[]').length === expected;
}, count, { timeout: 15000 });
const waitPreviewVolume = (page, expected) => page.waitForFunction((volume) => {
  const s = document.querySelector('#status');
  return s.dataset.state === 'ready' && Math.abs(Number(s.dataset.previewVolume) - volume) < 0.5;
}, expected, { timeout: 15000 });
const waitVolume = (page, expected) => page.waitForFunction((volume) => {
  const s = document.querySelector('#status');
  return s.dataset.state === 'ready' && !s.dataset.extruding && Math.abs(Number(s.dataset.volume) - volume) < 0.5;
}, expected, { timeout: 15000 });
const waitChip = (page, text) => page.waitForFunction((value) => document.querySelector('#extrude-profile').textContent === value, text, { timeout: 5000 });
// The input mesh arrives asynchronously after the command opens; faces can be toggled once it is tinted.
const waitTinted = (page, count) => page.waitForFunction((value) => document.querySelector('#status').dataset.extrudeTint === value, String(count), { timeout: 15000 });

export async function exerciseMultiFaceExtrude(page) {
  const panel = page.locator('#extrude-panel');
  const extrudeButton = page.getByRole('button', { name: 'Extrude', exact: true });

  // 0. One 30 x 20 x 25 box on XY (volume 15000), made with the real Box command.
  await page.getByRole('button', { name: 'Create Box', exact: true }).click();
  await pickPlane(page, 'XY');
  const a = await pointerTo(page, 'XY', [0, 0]);
  await page.mouse.move(a.x, a.y);
  await page.mouse.click(a.x, a.y);
  await expectTool(page, 'size');
  const b = await pointerTo(page, 'XY', [30, 20]);
  await page.mouse.move(b.x, b.y, { steps: 3 });
  await page.mouse.click(b.x, b.y);
  await expectTool(page, 'edit');
  await press(page, 'Enter');
  await waitFeatures(page, 1);
  await page.getByRole('button', { name: 'Fit view' }).click();
  await page.mouse.move(8, 8);
  await waitVolume(page, 15000);
  const project = await createProjector(page);
  const top = project([15, 10, 25]);
  const front = project([15, 0, 12]);
  // Inside the command, click away from the face centres, where the gizmo sits.
  const topAside = project([5, 15, 25]);
  const frontAside = project([25, 0, 5]);

  // 1. The top and the front face selected together open one Extrude of both (each along its own normal).
  await page.mouse.move(top.x - 3, top.y);
  await page.mouse.click(top.x, top.y);
  await waitSelection(page, ['Body1 +z']);
  await page.keyboard.down('Control');
  await page.mouse.click(front.x, front.y);
  await page.keyboard.up('Control');
  await waitSelection(page, ['Body1 +z', 'Body1 -y']);
  await page.mouse.move(8, 8);
  await extrudeButton.click();
  await panel.waitFor({ state: 'visible' });
  await waitChip(page, '2 faces');
  // Top 30 x 20 and front 30 x 25, each pushed out 10 mm: 15000 + 6000 + 7500.
  await waitPreviewVolume(page, 28500);
  let draft = await read(page, 'extrude-draft');
  assert.deepEqual(draft.plane, { axis: 'z', sign: 1, offset: 25 }, 'the gizmo face is the first one selected');
  assert.equal(draft.extraFaces.length, 1);
  assert.deepEqual(draft.extraFaces[0].plane, { axis: 'y', sign: -1, offset: 0 });
  await waitTinted(page, 2);

  // 2. Inside the command a click on a face removes it, a second click adds it back (clicks reach the model before the extrude).
  await page.mouse.move(frontAside.x, frontAside.y);
  await page.mouse.click(frontAside.x, frontAside.y);
  await waitChip(page, '1 face');
  await waitTinted(page, 1);
  await waitPreviewVolume(page, 21000);
  assert.equal((await read(page, 'extrude-draft')).extraFaces, undefined, 'one face is the plain one-face extrude');
  await page.mouse.click(frontAside.x, frontAside.y);
  await waitChip(page, '2 faces');
  await waitPreviewVolume(page, 28500);

  // 3. Removing the first face moves the gizmo to the next; the last face cannot be removed.
  await page.mouse.move(topAside.x, topAside.y);
  await page.mouse.click(topAside.x, topAside.y);
  await waitChip(page, '1 face');
  await waitPreviewVolume(page, 22500);
  draft = await read(page, 'extrude-draft');
  assert.deepEqual(draft.plane, { axis: 'y', sign: -1, offset: 0 });
  await page.mouse.move(frontAside.x, frontAside.y);
  await page.mouse.click(frontAside.x, frontAside.y);
  await page.waitForFunction(() => /at least one face/.test(document.querySelector('#extrude-error').textContent), null, { timeout: 5000 });
  await waitChip(page, '1 face');
  await page.mouse.move(topAside.x, topAside.y);
  await page.mouse.click(topAside.x, topAside.y);
  await waitChip(page, '2 faces');
  await waitPreviewVolume(page, 28500);
  assert.equal(await page.locator('#extrude-error').textContent(), '', 'a successful pick clears the notice');

  // 4. OK commits one step with both faces; Undo removes it whole; the tile says how many faces.
  await press(page, 'Enter');
  await waitFeatures(page, 2);
  await waitVolume(page, 28500);
  const features = await read(page, 'features');
  assert.equal(features.length, 2);
  const tileTitle = await page.locator('.timeline-feature').nth(1).getAttribute('title');
  assert.match(tileTitle ?? '', /Extrude · Join · 10 mm · 2 faces/);
  await page.getByRole('button', { name: 'Undo' }).click();
  await waitFeatures(page, 1);
  await waitVolume(page, 15000);
  await page.getByRole('button', { name: 'Redo' }).click();
  await waitFeatures(page, 2);
  await waitVolume(page, 28500);

}
