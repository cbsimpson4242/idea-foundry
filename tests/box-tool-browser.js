import assert from 'node:assert/strict';
import { planePoint } from '../src/box-params.js';
import { createProjector } from './projection.js';
import { originPlane } from './origin-pick.js';

// Real pointer/keyboard input. DOM reads observe provisional (data-preview-*) versus
// accepted (data-features / data-volume) state; no test hook changes application state.
const status = (page) => page.locator('#status');
const dataset = (page, name) => status(page).getAttribute(`data-${name}`);
export const field = (page, name) => page.getByLabel(name, { exact: true });
const heading = (page) => page.getByRole('heading', { name: 'Idea Foundry 3.0', exact: true });
const createButton = (page) => page.getByRole('button', { name: 'Create Box', exact: true });
const undoButton = (page) => page.getByRole('button', { name: 'Undo', exact: true });
const redoButton = (page) => page.getByRole('button', { name: 'Redo', exact: true });
const volumeOf = (box) => Math.abs(box.length * box.width * box.height);
const close = (actual, expected, tolerance, message) => assert.ok(Math.abs(actual - expected) <= tolerance, `${message}: ${actual} vs ${expected}`);

export const expectTool = (page, phase) => page.waitForFunction((expected) => document.querySelector('#status').dataset.tool === expected, phase);
export const previewVolume = (page, expected) => page.waitForFunction((volume) => {
  const s = document.querySelector('#status');
  return s.dataset.editing === 'true' && s.dataset.state === 'ready' &&
    Math.abs(Number(s.dataset.previewVolume) - volume) < Math.max(1e-6, volume * 1e-9);
}, expected, { timeout: 10000 });
// Stored features name their plane symbolically; boxes are compared by their drawn parameters.
export const boxOf = ({ placement, u, v, length, width, height }) => ({ plane: placement.origin, u, v, length, width, height });
export async function expectAccepted(page, box, index = 0) {
  await page.waitForFunction((volume) => {
    const s = document.querySelector('#status');
    return s.dataset.state === 'ready' && s.dataset.editing === 'false' && s.dataset.tool === 'idle' &&
      Math.abs(Number(s.dataset.volume) - volume) < Math.max(1e-6, volume * 1e-9);
  }, volumeOf(box));
  assert.deepEqual(boxOf(JSON.parse(await dataset(page, 'features'))[index]), box);
  assert.equal(JSON.parse(await dataset(page, 'features')).length, index + 1);
  assert.equal(await page.locator('canvas').getAttribute('data-triangles'), '12');
  assert.equal(await page.locator('#timeline .timeline-feature:visible').count(), 1, 'editing must not duplicate the feature');
  assert.equal(await page.locator('#box-panel').isVisible(), false, 'the Box panel closes after OK');
}
export async function expectEmpty(page) {
  await page.waitForSelector('canvas[data-triangles="0"]');
  assert.equal(await dataset(page, 'features'), null);
  assert.equal(await dataset(page, 'volume'), null);
  assert.equal(await page.locator('.timeline-feature').count(), 0);
}
const panelValues = (page) => Promise.all(['Length', 'Width', 'Height'].map((name) => field(page, name).inputValue()));
// Waits until the field labelled `name` has the focus. A number input reports no selection range: that its whole text was
// selected shows when the number typed next replaces it, which the callers check.
export const focusedLabel = (page, name) => page.waitForFunction((label) => document.activeElement?.getAttribute('aria-label') === label, name, { timeout: 10000 });

// Real pointer helpers: aim at projected plane points through the published camera.
export async function pointerTo(page, plane, [u, v], offset = 0) {
  return (await createProjector(page))(planePoint(plane, u, v, offset));
}
export async function pickPlane(page, plane, uv = [27, 27]) {
  const at = await pointerTo(page, 'XY', uv);
  if (plane !== 'XY') throw new Error('Pointer plane picking is exercised on XY here; use originPlane (origin-pick.js) for the others.');
  await page.mouse.move(at.x, at.y);
  assert.equal(await page.locator('canvas').getAttribute('data-plane-highlight'), plane, 'hover highlights the plane under the pointer');
  await page.mouse.click(at.x, at.y);
  await expectTool(page, 'corner');
}
// Starts the Box command and drives it, with the real mouse, to the edit session.
export async function startToEdit(page, { a = [0, 0], b = [30, 20], plane = 'XY' } = {}) {
  await createButton(page).click();
  await expectTool(page, 'plane');
  if (plane === 'XY') await pickPlane(page, 'XY');
  else { await originPlane(page, plane).click(); await expectTool(page, 'corner'); }
  const first = await pointerTo(page, plane, a);
  await page.mouse.move(first.x, first.y);
  await page.mouse.click(first.x, first.y);
  await expectTool(page, 'size');
  const second = await pointerTo(page, plane, b);
  await page.mouse.move((first.x + second.x) / 2, (first.y + second.y) / 2);
  await page.mouse.move(second.x, second.y, { steps: 3 });
  await page.mouse.click(second.x, second.y);
  await expectTool(page, 'edit');
  await page.mouse.move(8, 8);
}
export async function assertOverlayLayout(page) {
  const rects = await page.evaluate(() => {
    const area = document.querySelector('#viewport').getBoundingClientRect();
    const rect = (element) => { const b = element.getBoundingClientRect(); return { x: b.x - area.x, y: b.y - area.y, width: b.width, height: b.height }; };
    const visible = (element) => element && !element.hidden && element.getClientRects().length > 0;
    return { area: { width: area.width, height: area.height },
      labels: [...document.querySelectorAll('.dim-label')].filter(visible).map(rect),
      avoid: ['#view-controls', '#box-panel'].map((s) => document.querySelector(s)).filter(visible).map(rect) };
  });
  const apart = (a, b) => a.x + a.width <= b.x || b.x + b.width <= a.x || a.y + a.height <= b.y || b.y + b.height <= a.y;
  rects.labels.forEach((label, index) => {
    assert.ok(label.x >= 0 && label.y >= 0 && label.x + label.width <= rects.area.width && label.y + label.height <= rects.area.height, 'labels stay inside the canvas');
    for (const other of rects.avoid) assert.ok(apart(label, other), 'labels must not cover the ViewCube or Box panel');
    for (const other of rects.labels.slice(index + 1)) assert.ok(apart(label, other), 'labels must not overlap each other');
  });
}

export async function dragHandle(page, handle, delta) {
  const box = await handle.boundingBox();
  const start = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(start.x, start.y);
  return { start, finish: async () => {
    await page.mouse.move(start.x + delta.x / 2, start.y + delta.y / 2, { steps: 4 });
    await page.mouse.move(start.x + delta.x, start.y + delta.y, { steps: 4 });
  } };
}

export async function exerciseBoxTool(page, emptyCanvas, screenshots) {
  const press = (key) => page.keyboard.press(key);

  // 1. Starting and cancelling leaves no trace.
  assert.equal(await page.locator('#box-panel').isVisible(), false);
  await createButton(page).click();
  await expectTool(page, 'plane');
  assert.equal(await page.locator('#box-panel').isVisible(), true);
  assert.equal(await page.locator('#placement-chip').innerText(), 'Select');
  assert.equal(await page.locator('#box-ok').isDisabled(), true, 'OK waits for a rectangle');
  assert.equal(await page.locator('canvas').getAttribute('data-plane-picking'), 'true', 'origin planes are pickable in the viewport');
  assert.equal(await page.locator('.plane-row[data-plane]').count(), 0, 'the Browser has no XY / XZ / YZ rows');
  await press('Escape');
  await expectTool(page, 'idle');
  await expectEmpty(page);
  assert.equal(await undoButton(page).isDisabled(), true);

  // 2. Browser-tree placement, and the Placement × returning to plane selection.
  await createButton(page).click();
  await originPlane(page, 'XZ').click();
  await expectTool(page, 'corner');
  assert.equal(await page.locator('#placement-chip').innerText(), 'XZ plane');
  await page.getByRole('button', { name: 'Clear placement' }).click();
  await expectTool(page, 'plane');
  assert.equal(await page.locator('#placement-chip').innerText(), 'Select');
  await press('Escape');

  // 3. Real canvas pick of the plane under the pointer, then typed size (Fusion: just type).
  await createButton(page).click();
  await pickPlane(page, 'XY');
  assert.equal(await page.locator('#placement-chip').innerText(), 'XY plane');
  const origin = await pointerTo(page, 'XY', [0, 0]);
  await page.mouse.move(origin.x, origin.y);
  await page.mouse.click(origin.x, origin.y);
  await expectTool(page, 'size');
  // The first size label holds the cursor, its text selected, as soon as the corner is down: typing replaces the size.
  await focusedLabel(page, 'Length dimension');
  await page.keyboard.type('40');
  await press('Tab');
  await focusedLabel(page, 'Width dimension');
  await page.keyboard.type('45');
  assert.deepEqual((await panelValues(page)).slice(0, 2), ['40', '45'], 'typing sizes the rectangle live');
  assert.equal(await dataset(page, 'tool'), 'size');
  await press('Enter');
  await expectTool(page, 'edit');
  await previewVolume(page, 40 * 45 * 25);
  assert.deepEqual(await panelValues(page), ['40', '45', '25']);
  assert.equal(await page.evaluate(() => document.activeElement?.getAttribute('aria-label')), 'Height dimension', 'height is ready to type, as in Fusion');
  // Tab and Shift+Tab go round the three labels on the canvas, never on to the panel, each with its text selected.
  assert.equal(await page.locator('.dim-label:visible').count(), 3, 'Length, Width and Height are all on the canvas');
  for (const name of ['Length', 'Width', 'Height', 'Length']) { await press('Tab'); await focusedLabel(page, `${name} dimension`); }
  await press('Shift+Tab');
  await focusedLabel(page, 'Height dimension');
  await press('Shift+Tab');
  await focusedLabel(page, 'Width dimension');
  await page.keyboard.type('35');
  assert.equal(await field(page, 'Width').inputValue(), '35', 'the canvas Width is the panel Width');
  await previewVolume(page, 40 * 35 * 25);
  assert.equal(await dataset(page, 'features'), null, 'nothing is accepted before OK');
  assert.equal(await undoButton(page).isDisabled(), true);
  await press('Escape');
  await expectEmpty(page);

  // 4. Pointer sizing in the negative direction, and press-drag-release sizing.
  await startToEdit(page, { a: [10, 10], b: [-30, -20] });
  await previewVolume(page, 40 * 30 * 25);
  assert.deepEqual((await panelValues(page)).slice(0, 2), ['-40', '-30'], 'a rectangle may be sized in any direction');
  await press('Escape');
  await createButton(page).click();
  await pickPlane(page, 'XY');
  const from = await pointerTo(page, 'XY', [0, 0]);
  const to = await pointerTo(page, 'XY', [30, 20]);
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps: 8 });
  await expectTool(page, 'size');
  await page.mouse.up();
  await expectTool(page, 'edit');
  await previewVolume(page, 30 * 20 * 25);
  assert.deepEqual(await panelValues(page), ['30', '20', '25']);
  await press('Escape');
  await expectEmpty(page);

  // 5. Edit session: panel fields, canvas height label, click-away, no history while previewing.
  await startToEdit(page);
  await previewVolume(page, 30 * 20 * 25);
  // The click that finished the rectangle leaves the Height label ready to type (the press does not take the focus away).
  await focusedLabel(page, 'Height dimension');
  await page.screenshot({ path: '.cache/box-edit-session.png' });
  await field(page, 'Length').fill('55.403');
  await field(page, 'Width').fill('47.422');
  await previewVolume(page, 55.403 * 47.422 * 25);
  await heading(page).click();
  assert.equal(await field(page, 'Length').inputValue(), '55.403', 'click-away keeps the session and its typing');
  await field(page, 'Height dimension').fill('30');
  assert.equal(await field(page, 'Height').inputValue(), '30', 'canvas label and panel stay synchronized');
  await previewVolume(page, 55.403 * 47.422 * 30);
  await press('Tab');
  assert.equal(await dataset(page, 'tool'), 'edit');
  assert.equal(await dataset(page, 'volume'), null);
  assert.equal(await undoButton(page).isDisabled(), true, 'history is locked during editing');
  assert.equal(await page.locator('.timeline-feature').count(), 0);
  await assertOverlayLayout(page);

  // 6. Blue height arrow and white corner arrows resize live, press-relative, camera fixed.
  const camera = await page.locator('canvas').getAttribute('data-camera');
  const heightArrow = page.getByRole('button', { name: 'Drag Height', exact: true });
  const vector = await heightArrow.evaluate((el) => ({ x: Number(el.dataset.dragX), y: Number(el.dataset.dragY) }));
  assert.ok(Math.hypot(vector.x, vector.y) > 0.05, 'height arrow has a usable screen direction');
  let drag = await dragHandle(page, heightArrow, { x: vector.x * 10, y: vector.y * 10 });
  assert.equal(await field(page, 'Height').inputValue(), '30', 'press offset must not cause a jump');
  await drag.finish();
  // The arrow snaps to the zoom-adaptive step chosen at the press (src/drag-snap.js), so the value is within half a step.
  const heightStep = Number(await heightArrow.getAttribute('data-snap-step'));
  assert.ok(heightStep > 0 && heightStep <= 5, `the height arrow has a snap step (${heightStep})`);
  close(Number(await field(page, 'Height').inputValue()), 40, heightStep / 2 + 0.6, 'height arrow grows by the dragged amount');
  assert.equal(await heightArrow.getAttribute('data-dragging'), 'true', 'live geometry updates before release');
  await page.mouse.up();
  assert.equal(await dataset(page, 'tool'), 'edit', 'releasing a drag keeps the session open');
  const grown = Number(await field(page, 'Height').inputValue());
  await previewVolume(page, 55.403 * 47.422 * grown);
  assert.equal(await page.locator('canvas').getAttribute('data-camera'), camera, 'handle drags never move the camera');

  const [length, width] = (await panelValues(page)).map(Number);
  const heightNow = Number(await field(page, 'Height').inputValue());
  const project = await createProjector(page);
  const corner = (u, v) => project(planePoint('XY', u, v, heightNow));
  // Corner 1 is the first-clicked corner; dragging it past the origin flips the signs while
  // the opposite (far) corner stays exactly where it was.
  const cornerArrow = page.getByRole('button', { name: 'Drag corner 1', exact: true });
  const before = corner(0, 0), after = corner(-10, -5);
  drag = await dragHandle(page, cornerArrow, { x: after.x - before.x, y: after.y - before.y });
  await drag.finish();
  await page.mouse.up();
  const [newLength, newWidth] = (await panelValues(page)).map(Number);
  // Length and Width land on the arrow's snap step (the far corner stays put), within half a step of the dragged amount.
  const cornerStep = Number(await cornerArrow.getAttribute('data-snap-step'));
  assert.ok(cornerStep > 0 && cornerStep <= 5, `the corner arrow has a snap step (${cornerStep})`);
  for (const value of [newLength, newWidth]) assert.ok(Math.abs(value / cornerStep - Math.round(value / cornerStep)) < 1e-9, `${value} is on the ${cornerStep} mm step`);
  close(Math.abs(newLength), length + 10, cornerStep / 2 + 0.6, 'corner arrow grows Length');
  close(Math.abs(newWidth), width + 5, cornerStep / 2 + 0.6, 'corner arrow grows Width');
  await previewVolume(page, Math.abs(newLength * newWidth) * heightNow);
  const moved = JSON.parse(await dataset(page, 'preview-feature'));
  close(moved.u, length, 0.01, 'the far corner stays fixed (u)');
  close(moved.v, width, 0.01, 'the far corner stays fixed (v)');
  assert.equal(await page.locator('canvas').getAttribute('data-camera'), camera);

  // 7. Escape discards the whole session; the next session starts clean.
  await press('Escape');
  await expectEmpty(page);
  assert.equal(await undoButton(page).isDisabled(), true);
  await startToEdit(page);
  await field(page, 'Length').fill('40');
  await field(page, 'Width').fill('30');
  await field(page, 'Height').fill('20');
  await previewVolume(page, 24000);
  await heading(page).click();
  await press('Enter');
  const accepted = { plane: 'XY', u: 0, v: 0, length: 40, width: 30, height: 20 };
  await expectAccepted(page, accepted);
  assert.equal(await page.locator('.timeline-feature').first().innerText(), 'Box · 40 × 30 × 20 mm');
  assert.equal(await page.locator('.body-row').count(), 1, 'the body appears in the Browser');
  assert.equal(await createButton(page).isDisabled(), false, 'more bodies can be created after the first');
  await undoButton(page).click();
  await expectEmpty(page);
  await redoButton(page).click();
  await expectAccepted(page, accepted);

  // 8. Timeline edit: placement is fixed, Escape restores, Enter is one Undo step.
  await page.locator('.timeline-feature').first().dblclick();
  await page.waitForSelector('#box-panel:not([hidden])');
  assert.equal(await page.locator('#placement-chip').innerText(), 'XY plane');
  assert.equal(await page.locator('#placement-clear').isVisible(), false);
  await field(page, 'Height').fill('10');
  await previewVolume(page, 40 * 30 * 10);
  await press('Escape');
  await expectAccepted(page, accepted);
  await page.locator('.timeline-feature').first().dblclick();
  await field(page, 'Length').fill('65');
  await field(page, 'Width').fill('30');
  await previewVolume(page, 65 * 30 * 20);
  await field(page, 'Width').press('Enter');
  const edited = { ...accepted, length: 65 };
  await expectAccepted(page, edited);
  await undoButton(page).click();
  await expectAccepted(page, accepted);
  await redoButton(page).click();
  await expectAccepted(page, edited);

  // 9. Refusal and recovery stay in the same session; OK button commits too.
  await page.locator('.timeline-feature').first().dblclick();
  await field(page, 'Length').fill('');
  await page.waitForSelector('#status[data-state="error"]');
  await heading(page).click();
  await press('Enter');
  assert.equal(await dataset(page, 'editing'), 'true', 'invalid input is refused without leaving the session');
  assert.equal(await field(page, 'Length').inputValue(), '');
  await field(page, 'Length').fill('1e-12');
  // The kernel's refusal in plain words (kernel-failure.js plainFailure); the raw "OCCT …" text stays in data-raw-error.
  await page.waitForFunction(() => /OCCT/.test(document.querySelector('#box-error').dataset.rawError ?? ''));
  assert.doesNotMatch(await page.locator('#box-error').textContent(), /OCCT/);
  assert.match(await page.locator('#box-error').textContent(), /\S/, 'the Box panel shows it');
  assert.equal(await page.locator('#canvas-notice').isVisible(), false, 'and only the Box panel (docs/MESSAGES.md)');
  assert.equal(await dataset(page, 'editing'), 'true');
  await field(page, 'Length').fill('7.5');
  await previewVolume(page, 7.5 * 30 * 20);
  await page.getByRole('button', { name: 'OK', exact: true }).click();
  const small = { ...accepted, length: 7.5 };
  await expectAccepted(page, small);
  await page.locator('.timeline-feature').first().dblclick();
  await field(page, 'Length').fill('40');
  await previewVolume(page, 24000);
  await page.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expectAccepted(page, small);

  // 10. A cancelled held preview keeps the worker and its cached steps (kernel-client.js: the next reply proves the abandoned
  // build finished); a stale reply cannot publish.
  await page.locator('.timeline-feature').first().dblclick();
  await page.evaluate(() => { window.__holdNext = true; });
  await field(page, 'Length').fill('80');
  await page.waitForFunction(() => Boolean(window.__held));
  const workers = await page.evaluate(() => window.__workerCount);
  await heading(page).click();
  await press('Escape');
  await expectAccepted(page, small);
  assert.equal(await page.evaluate(() => window.__workerCount), workers, 'Escape keeps the worker');
  await page.locator('.timeline-feature').first().dblclick();
  await field(page, 'Length').fill('60');
  await previewVolume(page, 60 * 30 * 20);
  await press('Enter');
  const sixty = { ...accepted, length: 60 };
  await expectAccepted(page, sixty);
  await page.evaluate(() => {
    window.__held.worker.dispatchEvent(new MessageEvent('message', { data: window.__held.data }));
    window.__held = null;
  });
  await expectAccepted(page, sixty);
  // Escape while OK is still evaluating.
  await page.locator('.timeline-feature').first().dblclick();
  await field(page, 'Length').fill('80');
  await previewVolume(page, 80 * 30 * 20);
  await page.evaluate(() => { window.__holdNext = true; });
  await field(page, 'Length').press('Enter');
  await page.waitForFunction(() => Boolean(window.__held));
  await field(page, 'Length').press('Escape');
  await expectAccepted(page, sixty);
  await page.evaluate(() => {
    window.__held.worker.dispatchEvent(new MessageEvent('message', { data: window.__held.data }));
    window.__held = null;
  });
  await expectAccepted(page, sixty);
  await heading(page).click();
  await press('Control+z');
  await expectAccepted(page, small);
  await press('Control+Shift+z');
  await expectAccepted(page, sixty);

  // 11. A very large valid box still renders after Fit (far plane follows the model).
  await page.locator('.timeline-feature').first().dblclick();
  await field(page, 'Length').fill('100000');
  await previewVolume(page, 100000 * 30 * 20);
  await press('Enter');
  await expectAccepted(page, { ...accepted, length: 100000 });
  await page.getByRole('button', { name: 'Fit view' }).click();
  screenshots.notEqual(await page.locator('canvas').screenshot(), emptyCanvas, 'Fit must not clip a large valid box');
  await page.locator('.timeline-feature').first().dblclick();
  await field(page, 'Length').fill('65');
  await press('Enter');
  await expectAccepted(page, edited);
  await page.getByRole('button', { name: 'Fit view' }).click();
  await page.mouse.move(8, 8);
  await page.screenshot({ path: '.cache/box-accepted.png' });
  return { accepted: edited };
}
