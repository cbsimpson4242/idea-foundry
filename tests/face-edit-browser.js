import assert from 'node:assert/strict';
import { createProjector } from './projection.js';
import { expectTool, pickPlane, pointerTo } from './box-tool-browser.js';

// Move with ONE flat face selected edits that face: a push/pull arrow along its normal (like
// Extrude) and two tilt arcs about its own axes. Driven only by real mouse and keyboard input;
// state is read from the data-* hooks on #status and #viewport.
const status = (page) => page.locator('#status');
const read = async (page, name, fallback = null) => { const text = await status(page).getAttribute(`data-${name}`); return text === null ? fallback : JSON.parse(text); };
const settled = (page) => page.waitForFunction(() => document.querySelector('#status').dataset.state === 'ready', null, { timeout: 15000 });
const close = (actual, expected, tolerance, message) => assert.ok(Math.abs(actual - expected) <= tolerance, `${message}: ${actual} vs ${expected}`);
const press = (page, key) => page.keyboard.press(key);
const waitSelection = (page, expected) => page.waitForFunction((value) => document.querySelector('#viewport').dataset.selection === value, JSON.stringify(expected), { timeout: 5000 });
const waitFeatures = (page, count) => page.waitForFunction((expected) => {
  const s = document.querySelector('#status');
  return s.dataset.state === 'ready' && s.dataset.editing === 'false' && !s.dataset.facing && !s.dataset.moving && JSON.parse(s.dataset.features || '[]').length === expected;
}, count, { timeout: 15000 });
const waitPreviewVolume = (page, expected) => page.waitForFunction((volume) => {
  const s = document.querySelector('#status');
  return s.dataset.state === 'ready' && Math.abs(Number(s.dataset.previewVolume) - volume) < 0.5;
}, expected, { timeout: 15000 });
const volume = async (page) => Number(await status(page).getAttribute('data-volume'));
const draft = (page) => read(page, 'face-draft');

// Centre of a gizmo part and whether the pointer there really lands on that handle.
async function partAt(page, handle, selector) {
  return page.evaluate(([id, part]) => {
    const element = document.querySelector(`#face-gizmo [data-handle="${id}"] ${part}`);
    const rect = element.getBoundingClientRect();
    const x = rect.x + rect.width / 2; const y = rect.y + rect.height / 2;
    return { x, y, owner: document.elementFromPoint(x, y)?.closest('[data-handle]')?.dataset.handle };
  }, [handle, selector]);
}
const arcPoint = (page, handle, index) => page.evaluate(([id, at]) => {
  const origin = document.querySelector('#face-gizmo').getBoundingClientRect();
  const list = document.querySelector(`#face-gizmo [data-handle="${id}"] .gz-arc`).getAttribute('d').slice(1).split('L').map((pair) => pair.split(',').map(Number));
  const owner = (x, y) => document.elementFromPoint(x, y)?.closest('[data-handle]')?.dataset.handle;
  return { x: origin.x + list[at][0], y: origin.y + list[at][1], owner: owner(origin.x + list[at][0], origin.y + list[at][1]) };
}, [handle, index]);
const shaft = (page) => page.evaluate(() => {
  const line = document.querySelector('#face-gizmo [data-handle="push"] .gz-line');
  const [x1, y1, x2, y2] = ['x1', 'y1', 'x2', 'y2'].map((name) => Number(line.getAttribute(name)));
  const length = Math.hypot(x2 - x1, y2 - y1);
  return { x: (x2 - x1) / length, y: (y2 - y1) / length };
});
async function drag(page, from, to, steps = 12) {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps });
  await page.mouse.up();
  await settled(page);
}

export async function exerciseFaceEdit(page) {
  const panel = page.locator('#move-panel');
  const distance = page.getByLabel('Face Distance', { exact: true });
  const tilt0 = page.getByLabel('Face Tilt about horizontal axis', { exact: true });
  const tilt1 = page.getByLabel('Face Tilt about vertical axis', { exact: true });

  // 0. One 30 × 20 × 25 box on XY (volume 15000), made with the real Box command.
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
  close(await volume(page), 15000, 0.5, 'start volume');
  const top = (await createProjector(page))([15, 10, 25]);
  const side = (await createProjector(page))([30, 10, 12]);

  // 1. Two faces, or no face, do not start a face edit: two faces go to Move Face (rigid move, neighbours follow) instead.
  await page.mouse.move(top.x - 3, top.y);
  await page.mouse.click(top.x, top.y);
  await waitSelection(page, ['Body1 +z']);
  await page.keyboard.down('Control');
  await page.mouse.click(side.x, side.y);
  await page.keyboard.up('Control');
  await waitSelection(page, ['Body1 +z', 'Body1 +x']);
  await page.mouse.move(8, 8);
  await press(page, 'm');
  assert.equal(await panel.isHidden(), true, 'two faces do not open the push/pull and tilt panel');
  await page.waitForFunction(() => document.querySelector('#status').dataset.modifying === 'move-face', null, { timeout: 15000 });
  assert.equal(await page.locator('#modify-faces').textContent(), '2 faces');
  await press(page, 'Escape');
  await page.waitForFunction(() => !document.querySelector('#status').dataset.modifying, null, { timeout: 15000 });
  await press(page, 'Escape');
  await waitSelection(page, []);

  // 2. One face + M: the panel shows Distance and two tilts, with the face gizmo (not the body one).
  await page.mouse.move(top.x - 3, top.y);
  await page.mouse.click(top.x, top.y);
  await waitSelection(page, ['Body1 +z']);
  await page.mouse.move(8, 8);
  await press(page, 'm');
  await panel.waitFor({ state: 'visible' });
  assert.equal(await panel.getAttribute('data-mode'), 'face');
  assert.equal(await page.locator('#move-object').inputValue(), 'faces');
  assert.equal(await distance.isVisible() && await tilt0.isVisible() && await tilt1.isVisible(), true);
  assert.equal(await page.getByLabel('X Distance', { exact: true }).isVisible(), false, 'no sideways translation in face mode');
  assert.equal(await page.locator('#gizmo').isHidden(), true, 'the body gizmo stays hidden');
  assert.equal(await page.locator('#face-gizmo').isVisible(), true);
  assert.equal(await distance.inputValue(), '0');
  assert.match(await status(page).innerText(), /Move face/);
  const first = await draft(page);
  assert.equal(first.type, 'face');
  assert.deepEqual(first.plane, { axis: 'z', sign: 1, offset: 25 });
  assert.deepEqual(first.pivot, [15, 10, 25]);

  // 3. Typed distance previews the real geometry: out adds 600 mm³ per mm.
  await distance.fill('5');
  await waitPreviewVolume(page, 15000 + 600 * 5);
  await distance.fill('-4');
  await waitPreviewVolume(page, 15000 - 600 * 4);
  await distance.fill('0');
  await waitPreviewVolume(page, 15000);

  // 4. The push/pull arrow moves the face in and out only, by a real drag.
  const head = await partAt(page, 'push', '.gz-shape');
  assert.equal(head.owner, 'push', 'the arrow head is on top');
  const along = await shaft(page);
  await drag(page, head, { x: head.x + along.x * 45, y: head.y + along.y * 45 });
  let after = await draft(page);
  assert.ok(after.distance > 0, `dragging along the arrow pushes out: ${after.distance}`);
  assert.deepEqual(after.tilt, [0, 0], 'push never tilts');
  assert.deepEqual(after.pivot, first.pivot, 'the pivot stays on the original face');
  await waitPreviewVolume(page, 15000 + 600 * after.distance);
  const pushed = after.distance;
  const head2 = await partAt(page, 'push', '.gz-shape');
  await drag(page, head2, { x: head2.x - along.x * 90, y: head2.y - along.y * 90 });
  after = await draft(page);
  assert.ok(after.distance < pushed, 'dragging back pulls');
  await waitPreviewVolume(page, 15000 + 600 * after.distance);

  // 5. A tilt arc turns the face about its own axis, in 5° steps, through its centre.
  await distance.fill('0');
  await waitPreviewVolume(page, 15000);
  const from = await arcPoint(page, 'tilt-0', 4);
  const to = await arcPoint(page, 'tilt-0', 12);
  assert.equal(from.owner, 'tilt-0', 'the arc is under the pointer');
  await drag(page, from, to);
  after = await draft(page);
  assert.ok(Math.abs(after.tilt[0]) >= 10 && Math.abs(after.tilt[0]) <= 60 && after.tilt[0] % 5 === 0, `tilt snaps to 5°: ${after.tilt[0]}`);
  assert.equal(after.tilt[1], 0);
  assert.equal(after.distance, 0);
  await waitPreviewVolume(page, 15000);
  assert.equal(await tilt0.inputValue(), String(after.tilt[0]));

  // 6. Typing an angle, and the 85° limit.
  await tilt0.fill('30');
  await tilt1.fill('0');
  await waitPreviewVolume(page, 15000);
  await tilt0.fill('90');
  // The limit is the panel's to say, under its input, and nowhere else (docs/MESSAGES.md).
  await page.waitForFunction(() => [...document.querySelectorAll('[data-message="panel"]')].some((line) => !line.hidden && /85/.test(line.textContent)), null, { timeout: 5000 });
  assert.doesNotMatch(await page.locator('#status').innerText(), /85/);
  await tilt0.fill('30');
  await waitPreviewVolume(page, 15000);

  // 7. Enter commits one feature; the top is now a free (tilted) plane; Undo/Redo is one step.
  await press(page, 'Enter');
  await waitFeatures(page, 2);
  const [, edit] = await read(page, 'features');
  assert.equal(edit.type, 'face');
  assert.deepEqual(edit.tilt, [30, 0]);
  close(await volume(page), 15000, 0.5, 'a centred tilt keeps the volume');
  assert.equal(await panel.isHidden(), true);
  assert.equal(await page.locator('#face-gizmo').isHidden(), true);
  await page.keyboard.down('Control'); await press(page, 'z'); await page.keyboard.up('Control');
  await waitFeatures(page, 1);
  await page.keyboard.down('Control'); await press(page, 'y'); await page.keyboard.up('Control');
  await waitFeatures(page, 2);

  // 8. The tilted face is itself selectable as a flat face.
  const lean = (await createProjector(page))([15, 10, 25]);
  await page.mouse.move(lean.x - 2, lean.y - 2);
  await page.mouse.move(lean.x, lean.y);
  await page.mouse.click(lean.x, lean.y);
  await page.waitForFunction(() => /Body1 free/.test(document.querySelector('#viewport').dataset.selection), null, { timeout: 5000 });
  await press(page, 'Escape');

  // 9. Escape discards; the timeline re-opens the edit with its numbers.
  await page.locator('.timeline-feature').nth(1).dblclick();
  await panel.waitFor({ state: 'visible' });
  assert.equal(await panel.getAttribute('data-mode'), 'face');
  assert.equal(await tilt0.inputValue(), '30');
  await distance.fill('8');
  await waitPreviewVolume(page, 15000 + 600 * 8);
  await press(page, 'Escape');
  await waitFeatures(page, 2);
  assert.deepEqual((await read(page, 'features'))[1].distance, 0, 'Escape leaves the accepted edit unchanged');
  await page.locator('.timeline-feature').nth(1).dblclick();
  await panel.waitFor({ state: 'visible' });
  await distance.fill('8');
  await waitPreviewVolume(page, 15000 + 600 * 8);
  await press(page, 'Enter');
  await waitFeatures(page, 2);
  close(await volume(page), 15000 + 600 * 8, 0.5, 'edited distance replaces the old edit');
  await page.mouse.move(8, 8);
}
