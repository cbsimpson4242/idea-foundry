import assert from 'node:assert/strict';
import { createProjector } from './projection.js';
import { expectTool, pickPlane, pointerTo } from './box-tool-browser.js';

// Extrude: select one flat face, then Extrude. Join pushes it out, Cut pushes it into the body,
// New Body keeps the prism. Driven only by real mouse and keyboard input; state is read from the
// data-* hooks on #status and #viewport.
const status = (page) => page.locator('#status');
const read = async (page, name, fallback = null) => { const text = await status(page).getAttribute(`data-${name}`); return text === null ? fallback : JSON.parse(text); };
const settled = (page) => page.waitForFunction(() => document.querySelector('#status').dataset.state === 'ready', null, { timeout: 15000 });
const close = (actual, expected, tolerance, message) => assert.ok(Math.abs(actual - expected) <= tolerance, `${message}: ${actual} vs ${expected}`);
const press = (page, key) => page.keyboard.press(key);
const waitSelection = (page, expected) => page.waitForFunction((value) => document.querySelector('#viewport').dataset.selection === value, JSON.stringify(expected), { timeout: 5000 });
const waitFeatures = (page, count) => page.waitForFunction((expected) => {
  const s = document.querySelector('#status');
  return s.dataset.state === 'ready' && s.dataset.editing === 'false' && !s.dataset.facing && !s.dataset.moving && !s.dataset.extruding && JSON.parse(s.dataset.features || '[]').length === expected;
}, count, { timeout: 15000 });
const waitPreviewVolume = (page, expected) => page.waitForFunction((volume) => {
  const s = document.querySelector('#status');
  return s.dataset.state === 'ready' && Math.abs(Number(s.dataset.previewVolume) - volume) < 0.5;
}, expected, { timeout: 15000 });
const waitVolume = (page, expected) => page.waitForFunction((volume) => {
  const s = document.querySelector('#status');
  return s.dataset.state === 'ready' && !s.dataset.extruding && Math.abs(Number(s.dataset.volume) - volume) < 0.5;
}, expected, { timeout: 15000 });
const draft = (page) => read(page, 'extrude-draft');

async function partAt(page, selector) {
  return page.evaluate((part) => {
    const element = document.querySelector(`#face-gizmo [data-handle="push"] ${part}`);
    const rect = element.getBoundingClientRect();
    const x = rect.x + rect.width / 2; const y = rect.y + rect.height / 2;
    return { x, y, owner: document.elementFromPoint(x, y)?.closest('[data-handle]')?.dataset.handle };
  }, selector);
}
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

export async function exerciseExtrude(page) {
  const panel = page.locator('#extrude-panel');
  const distance = page.getByLabel('Extrude Distance', { exact: true });
  const operation = page.getByLabel('Extrude Operation', { exact: true });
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

  // 1. With nothing selected Extrude opens empty, waiting for a profile or a flat face (OK unavailable); Esc closes it, nothing changed.
  assert.equal(await extrudeButton.isEnabled(), true, 'Extrude is available once there is a body');
  await extrudeButton.click();
  await panel.waitFor({ state: 'visible' });
  assert.equal(await panel.getAttribute('data-pick'), 'none');
  assert.equal(await page.locator('#extrude-ok').isDisabled(), true);
  assert.match(await status(page).innerText(), /select a closed sketch profile or a flat face/);
  await press(page, 'Escape');
  await panel.waitFor({ state: 'hidden' });
  await waitFeatures(page, 1);

  // 2. One face + Extrude opens the panel with a Join preview and a push-only gizmo.
  await page.mouse.move(top.x - 3, top.y);
  await page.mouse.click(top.x, top.y);
  await waitSelection(page, ['Body1 +z']);
  await page.mouse.move(8, 8);
  await extrudeButton.click();
  await panel.waitFor({ state: 'visible' });
  assert.equal(await operation.inputValue(), 'join');
  assert.equal(await distance.inputValue(), '10');
  assert.equal(await page.locator('#move-panel').isHidden(), true, 'it is not the Move panel');
  assert.equal(await page.locator('#face-gizmo').isVisible(), true);
  assert.equal(await page.locator('#face-gizmo [data-handle="tilt-0"]').evaluate((element) => element.hasAttribute('hidden')), true, 'no tilt arcs');
  assert.equal(await page.locator('#face-gizmo [data-handle="push"]').evaluate((element) => element.hasAttribute('hidden')), false);
  await waitPreviewVolume(page, 15000 + 600 * 10);
  assert.match(await status(page).innerText(), /^Extrude · Join · 10 mm · Enter: OK · Esc: Cancel$/);
  const first = await draft(page);
  assert.equal(first.type, 'extrude');
  assert.equal(first.operation, 'join');
  assert.deepEqual(first.plane, { axis: 'z', sign: 1, offset: 25 });
  await waitPreviewVolume(page, 15000 + 600 * 10);

  // 3. Typed distance previews real geometry; a negative distance turns Join into Cut.
  await distance.fill('5');
  await waitPreviewVolume(page, 15000 + 600 * 5);
  await distance.fill('-4');
  await waitPreviewVolume(page, 15000 - 600 * 4);
  assert.equal(await operation.inputValue(), 'cut', 'a negative distance switches to Cut');
  await distance.fill('6');
  await waitPreviewVolume(page, 15000 + 600 * 6);
  assert.equal(await operation.inputValue(), 'join', 'a positive distance switches back to Join');

  // 4. Choosing an operation re-signs the distance; New Body keeps the prism separate.
  await operation.selectOption('cut');
  assert.equal(await distance.inputValue(), '-6');
  await waitPreviewVolume(page, 15000 - 600 * 6);
  await operation.selectOption('new');
  await waitPreviewVolume(page, 15000 + 600 * 6 - 0);
  assert.equal(await page.evaluate(() => document.querySelector('#status').dataset.previewBodies), '2');
  await operation.selectOption('join');
  assert.equal(await distance.inputValue(), '6');
  await waitPreviewVolume(page, 15000 + 600 * 6);

  // 5. Dragging the arrow pushes the face; dragging back past zero flips to Cut.
  await distance.fill('0.001');
  const head = await partAt(page, '.gz-shape');
  assert.equal(head.owner, 'push', 'the arrow head is on top');
  const along = await shaft(page);
  await drag(page, head, { x: head.x + along.x * 45, y: head.y + along.y * 45 });
  let after = await draft(page);
  assert.ok(after.distance > 1, `dragging along the arrow pushes out: ${after.distance}`);
  assert.equal(after.operation, 'join');
  await waitPreviewVolume(page, 15000 + 600 * after.distance);
  const head2 = await partAt(page, '.gz-shape');
  await drag(page, head2, { x: head2.x - along.x * 140, y: head2.y - along.y * 140 });
  after = await draft(page);
  assert.ok(after.distance < 0, `dragging far back goes into the body: ${after.distance}`);
  assert.equal(after.operation, 'cut');
  await waitPreviewVolume(page, 15000 + 600 * after.distance);

  // 6. Esc discards the whole session.
  await press(page, 'Escape');
  await panel.waitFor({ state: 'hidden' });
  await waitFeatures(page, 1);
  await waitVolume(page, 15000);

  // 7. E + Enter commits one Join as one history step and one timeline tile.
  await page.mouse.move(top.x - 3, top.y);
  await page.mouse.click(top.x, top.y);
  await waitSelection(page, ['Body1 +z']);
  await page.mouse.move(8, 8);
  await press(page, 'e');
  await panel.waitFor({ state: 'visible' });
  await distance.fill('8');
  await waitPreviewVolume(page, 15000 + 600 * 8);
  await press(page, 'Enter');
  await waitFeatures(page, 2);
  await waitVolume(page, 15000 + 600 * 8);
  assert.equal(await panel.isHidden(), true);
  assert.equal(await page.locator('.timeline-feature').count(), 2);
  assert.match(await page.locator('.timeline-feature').nth(1).getAttribute('title'), /^Extrude · Join · 8 mm$/);
  assert.equal(await page.locator('.timeline-feature').nth(1).locator('svg').count(), 1, 'the tile is an icon');
  const features = await read(page, 'features');
  assert.equal(features[1].type, 'extrude');
  assert.equal(features[1].operation, 'join');

  // 8. The timeline tile re-edits it; OK on an unchanged edit adds no step.
  await page.locator('.timeline-feature').nth(1).dblclick();
  await panel.waitFor({ state: 'visible' });
  assert.equal(await distance.inputValue(), '8');
  await page.getByRole('button', { name: 'OK', exact: true }).and(page.locator('#extrude-ok')).click();
  await waitFeatures(page, 2);
  await page.locator('.timeline-feature').nth(1).dblclick();
  await panel.waitFor({ state: 'visible' });
  await distance.fill('3');
  await waitPreviewVolume(page, 15000 + 600 * 3);
  await page.locator('#extrude-ok').click();
  await waitFeatures(page, 2);
  await waitVolume(page, 15000 + 600 * 3);

  // 9. Undo is one step; Redo brings it back.
  await page.mouse.move(8, 8);
  await press(page, 'Control+z');
  await waitVolume(page, 15000 + 600 * 8);
  await press(page, 'Control+z');
  await waitVolume(page, 15000);
  await press(page, 'Control+y');
  await waitVolume(page, 15000 + 600 * 8);

  // 10. Cut from the new top face of the pushed prism removes material again (a real second feature).
  const newTop = (await createProjector(page))([15, 10, 33]);
  await page.mouse.move(newTop.x - 3, newTop.y);
  await page.mouse.click(newTop.x, newTop.y);
  await waitSelection(page, ['Body1 +z']);
  await page.mouse.move(8, 8);
  await page.locator('#tool-extrude').click();
  await panel.waitFor({ state: 'visible' });
  await operation.selectOption('cut');
  await distance.fill('-10');
  await waitPreviewVolume(page, 15000 + 600 * 8 - 600 * 10);
  await page.locator('#extrude-ok').click();
  await waitFeatures(page, 3);
  await waitVolume(page, 15000 - 600 * 2);
}
