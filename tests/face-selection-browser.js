import assert from 'node:assert/strict';
import { createProjector } from './projection.js';
import { expectTool, pickPlane, pointerTo } from './box-tool-browser.js';

// Idle face selection with the real mouse: pre-select on hover, click to select, Ctrl/Shift
// to add or remove, empty click / Esc to clear, drags are not clicks, and a selected flat
// face becomes the support of the next Create command. Reads the read-only hooks
// `#viewport[data-selection]` / `[data-preselect]`.
const selection = async (page) => JSON.parse(await page.locator('#viewport').getAttribute('data-selection') || '[]');
const waitSelection = (page, expected) => page.waitForFunction((value) => document.querySelector('#viewport').dataset.selection === value,
  JSON.stringify(expected), { timeout: 5000 });
const waitPreselect = (page, expected) => page.waitForFunction((value) => document.querySelector('#viewport').dataset.preselect === value,
  expected, { timeout: 5000 });

export async function exerciseFaceSelection(page) {
  // One 30 × 20 × 25 box on XY.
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
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => {
    const s = document.querySelector('#status');
    return s.dataset.state === 'ready' && s.dataset.tool === 'idle' && s.dataset.editing === 'false' && s.dataset.bodies === '1';
  }, null, { timeout: 10000 });
  assert.equal(await page.getByRole('button', { name: 'Select', exact: true }).getAttribute('aria-pressed'), 'true', 'idle is selection mode');

  const project = await createProjector(page);
  const top = project([15, 10, 25]);
  const front = project([15, 0, 12]);
  const status = page.locator('#status');

  // Hover pre-selects; clicking selects only that face.
  await page.mouse.move(top.x - 3, top.y);
  await page.mouse.move(top.x, top.y);
  await waitPreselect(page, 'Body1 +z');
  await page.mouse.click(top.x, top.y);
  await waitSelection(page, ['Body1 +z']);
  assert.match(await status.innerText(), /1 face selected · Top face of Box 1 · Body1/);

  // A plain click on another face replaces; Ctrl+click adds; Ctrl+click again removes.
  await page.mouse.move(front.x, front.y);
  await waitPreselect(page, 'Body1 -y');
  await page.mouse.click(front.x, front.y);
  await waitSelection(page, ['Body1 -y']);
  await page.keyboard.down('Control');
  await page.mouse.click(top.x, top.y);
  await page.keyboard.up('Control');
  await waitSelection(page, ['Body1 -y', 'Body1 +z']);
  assert.match(await status.innerText(), /2 faces selected/);
  await page.keyboard.down('Shift');
  await page.mouse.click(front.x, front.y);
  await page.keyboard.up('Shift');
  await waitSelection(page, ['Body1 +z']);

  // A left drag is not a click: it is a box selection (see select-browser.js), and a box that takes nothing leaves the selection alone.
  const canvasBox = await page.locator('canvas').boundingBox();
  await page.mouse.move(canvasBox.x + 60, canvasBox.y + 60);
  await page.mouse.down();
  await page.mouse.move(canvasBox.x + 100, canvasBox.y + 90, { steps: 4 });
  await page.mouse.up();
  assert.deepEqual(await selection(page), ['Body1 +z']);
  await page.mouse.move(front.x, front.y);
  await page.keyboard.down('Control');
  await page.mouse.click(front.x, front.y);
  await page.keyboard.up('Control');
  await waitSelection(page, ['Body1 +z', 'Body1 -y']);
  await page.mouse.move(top.x, top.y);
  await page.screenshot({ path: '.cache/face-selection.png' });

  // Empty space clears; so does Esc.
  const box = await page.locator('canvas').boundingBox();
  await page.mouse.click(box.x + 40, box.y + box.height - 40);
  await waitSelection(page, []);
  await page.mouse.click(top.x, top.y);
  await waitSelection(page, ['Body1 +z']);
  await page.keyboard.press('Escape');
  await waitSelection(page, []);

  // Select-then-command: a selected flat face is the new Box's support straight away.
  await page.mouse.click(top.x, top.y);
  await waitSelection(page, ['Body1 +z']);
  await page.getByRole('button', { name: 'Create Box', exact: true }).click();
  await expectTool(page, 'corner');
  assert.equal(await page.locator('#placement-chip').innerText(), 'top face · Box 1');
  assert.deepEqual(await selection(page), [], 'the selection is hidden and consumed while a command runs');
  assert.equal(await page.getByRole('button', { name: 'Select', exact: true }).getAttribute('aria-pressed'), 'false');
  // Select ends the command, like Escape.
  await page.getByRole('button', { name: 'Select', exact: true }).click();
  await expectTool(page, 'idle');
  await page.mouse.move(top.x, top.y);
  await waitPreselect(page, 'Body1 +z');
}
