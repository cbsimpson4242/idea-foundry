import assert from 'node:assert/strict';
import { expectTool, pointerTo } from './box-tool-browser.js';

// The modeling timeline: select / edit tiles, roll the marker back and forward (buttons, keyboard,
// drag), insert while rolled back, suppress, rename, delete with dependents, and the locks while a
// session runs. Real mouse and keyboard only; state is read from the data-* hooks on #status and
// #timeline. Navigation is not history: Undo/Redo availability must not change when the marker moves.
const status = (page) => page.locator('#status');
const timeline = (page) => page.locator('#timeline');
const tiles = (page) => page.locator('.timeline-feature');
const marker = (page) => page.locator('.timeline-marker');
const menu = (page) => page.locator('#timeline-menu');
const read = async (page, name, fallback = null) => { const text = await status(page).getAttribute(`data-${name}`); return text === null ? fallback : JSON.parse(text); };
const features = (page) => read(page, 'features', []);
const volume = async (page) => Number(await status(page).getAttribute('data-volume'));
const idle = (page) => page.waitForFunction(() => {
  const s = document.querySelector('#status');
  const t = document.querySelector('#timeline');
  return s.dataset.state === 'ready' && s.dataset.editing === 'false' && s.dataset.tool === 'idle' && t.dataset.busy === 'false';
}, null, { timeout: 15000 });
const waitFeatures = async (page, count) => {
  await page.waitForFunction((expected) => JSON.parse(document.querySelector('#status').dataset.features || '[]').length === expected, count, { timeout: 15000 });
  await idle(page);
};
const waitPosition = async (page, position) => {
  await page.waitForFunction((expected) => document.querySelector('#timeline').dataset.position === String(expected), position, { timeout: 15000 });
  await idle(page);
};
const waitVolume = (page, expected) => page.waitForFunction((want) => {
  const raw = document.querySelector('#status').dataset.volume;
  return (want === 0 ? raw === undefined : raw !== undefined && Math.abs(Number(raw) - want) < 0.5) && document.querySelector('#timeline').dataset.busy === 'false';
}, expected, { timeout: 15000 });
const historyButtons = async (page) => [await page.locator('#undo').isDisabled(), await page.locator('#redo').isDisabled()];
const close = (actual, expected, message) => assert.ok(Math.abs(actual - expected) < 0.5, `${message}: ${actual} vs ${expected}`);
const transport = (page) => ({ start: page.locator('#timeline-start'), back: page.locator('#timeline-back'), forward: page.locator('#timeline-forward'), end: page.locator('#timeline-end') });

// A box from two grid points on the XY plane, committed with Enter (default height 25).
async function makeBox(page, a, b) {
  await page.getByRole('button', { name: 'Create Box', exact: true }).click();
  await expectTool(page, 'plane');
  await page.locator('.plane-row[data-plane="XY"]').click();
  await expectTool(page, 'corner');
  const first = await pointerTo(page, 'XY', a);
  await page.mouse.move(first.x, first.y);
  await page.mouse.click(first.x, first.y);
  await expectTool(page, 'size');
  const second = await pointerTo(page, 'XY', b);
  await page.mouse.move((first.x + second.x) / 2, (first.y + second.y) / 2);
  await page.mouse.move(second.x, second.y, { steps: 3 });
  await page.mouse.click(second.x, second.y);
  await expectTool(page, 'edit');
  await page.mouse.move(8, 8);
  await page.keyboard.press('Enter');
}

async function openMenu(page, tile) {
  await tile.click({ button: 'right' });
  await menu(page).waitFor({ state: 'visible' });
}
const item = (page, name) => menu(page).getByRole('menuitem', { name, exact: true });

export async function exerciseTimeline(page, mode) {
  // 0. Three disjoint boxes; per-box volume is the change in total volume.
  const volumes = [];
  let total = 0;
  for (const [a, b] of [[[0, 0], [10, 10]], [[15, 0], [30, 10]], [[0, 15], [5, 30]]]) {
    await makeBox(page, a, b);
    await waitFeatures(page, volumes.length + 1);
    const now = await volume(page);
    volumes.push(now - total);
    total = now;
  }
  assert.ok(volumes.every((value) => value > 0), `three boxes each add volume: ${volumes}`);
  const buttons = transport(page);
  assert.equal(await timeline(page).getAttribute('data-position'), '3');
  assert.equal(await timeline(page).getAttribute('data-rolled-back'), 'false');
  assert.equal(await marker(page).getAttribute('aria-valuenow'), '3');
  assert.equal(await marker(page).getAttribute('aria-valuemax'), '3');
  assert.equal(await buttons.forward.isDisabled(), true, 'nothing to roll forward to');
  assert.equal(await buttons.end.isDisabled(), true);
  assert.equal(await buttons.back.isEnabled(), true);

  // 1. A click only selects: no editor opens, and the selected tile is marked apart from the marker.
  await tiles(page).nth(1).click();
  assert.equal(await tiles(page).nth(1).getAttribute('aria-pressed'), 'true');
  assert.equal(await page.locator('#box-panel').isVisible(), false, 'a click selects, it does not edit');
  assert.match(await page.locator('#timeline-detail').textContent(), /Box · 15 × 10 × 25 mm/);
  await tiles(page).nth(2).click();
  assert.equal(await tiles(page).nth(1).getAttribute('aria-pressed'), 'false');
  assert.equal(await tiles(page).nth(2).getAttribute('aria-pressed'), 'true');

  // 2. Rolling back hides later steps and their geometry. It is not history.
  const history = await historyButtons(page);
  await buttons.back.click();
  await waitPosition(page, 2);
  await waitVolume(page, volumes[0] + volumes[1]);
  assert.equal(await tiles(page).nth(2).getAttribute('data-status'), 'future', 'the step after the marker is dimmed');
  assert.equal(await tiles(page).nth(1).getAttribute('data-status'), 'active');
  assert.equal(await marker(page).getAttribute('aria-valuenow'), '2');
  assert.equal(await timeline(page).getAttribute('data-rolled-back'), 'true');
  assert.match(await page.locator('#timeline-detail').textContent(), /Rolled back · 2 of 3/);
  assert.match(await status(page).innerText(), /rolled back to step 2 of 3/);
  assert.equal((await features(page)).length, 3, 'the complete feature list is kept');
  assert.deepEqual(await historyButtons(page), history, 'moving the marker adds no Undo or Redo step');
  assert.equal(await page.locator('.body-row').count(), 2, 'a future body is not listed in the Browser');

  // 3. The marker is a slider: arrows step, Home/End jump, focus stays on it.
  await marker(page).focus();
  await page.keyboard.press('ArrowLeft');
  await waitPosition(page, 1);
  await waitVolume(page, volumes[0]);
  assert.equal(await marker(page).evaluate((element) => document.activeElement === element), true, 'keyboard focus stays on the marker');
  await page.keyboard.press('Home');
  await waitPosition(page, 0);
  await waitVolume(page, 0);
  assert.equal(await buttons.start.isDisabled(), true);
  assert.equal(await buttons.back.isDisabled(), true);
  await page.keyboard.press('End');
  await waitPosition(page, 3);
  await waitVolume(page, total);

  // 4. Dragging the marker past a tile rolls the model back to that gap.
  const grip = await marker(page).boundingBox();
  const second = await tiles(page).nth(1).boundingBox();
  await page.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2);
  await page.mouse.down();
  await page.mouse.move(second.x + second.width / 2 - 6, grip.y + grip.height / 2, { steps: 8 });
  await page.mouse.up();
  await waitPosition(page, 1);
  await waitVolume(page, volumes[0]);

  // 5. Creating while rolled back inserts at the marker and keeps the future step.
  await buttons.forward.click();
  await waitPosition(page, 2);
  await makeBox(page, [15, 15], [25, 20]);
  await waitFeatures(page, 4);
  const inserted = await features(page);
  assert.deepEqual(inserted.map((feature) => feature.id), ['f1', 'f2', 'f4', 'f3'], 'the new step sits at the marker, the old third step is preserved after it');
  assert.equal(await timeline(page).getAttribute('data-position'), '3', 'the marker follows the inserted step');
  assert.equal(await tiles(page).nth(3).getAttribute('data-status'), 'future');
  const insertedVolume = (await volume(page)) - volumes[0] - volumes[1];
  assert.ok(insertedVolume > 0, 'the inserted box is in the model');
  await buttons.end.click();
  await waitPosition(page, 4);
  await waitVolume(page, total + insertedVolume);

  // 6. Context menu: Suppress removes a step from the model; Unsuppress restores it.
  await openMenu(page, tiles(page).first());
  for (const name of ['Edit Feature', 'Rename…', 'Suppress', 'Roll Here', 'Delete…']) assert.equal(await item(page, name).isVisible(), true, name);
  await item(page, 'Suppress').click();
  await waitVolume(page, total + insertedVolume - volumes[0]);
  assert.equal(await tiles(page).first().getAttribute('data-status'), 'suppressed');
  assert.equal((await features(page))[0].timelineSuppressed, true);
  // Keyboard alternative: Shift+F10 on the focused tile opens the menu; a suppressed step cannot be edited.
  await tiles(page).first().focus();
  await page.keyboard.press('Shift+F10');
  await menu(page).waitFor({ state: 'visible' });
  assert.equal(await item(page, 'Edit Feature').isDisabled(), true, 'unsuppress to edit');
  await page.keyboard.press('Escape');
  await menu(page).waitFor({ state: 'hidden' });
  assert.equal(await tiles(page).first().evaluate((element) => document.activeElement === element), true, 'Esc returns focus to the tile');
  await tiles(page).first().focus();
  await page.keyboard.press('Shift+F10');
  await item(page, 'Unsuppress').click();
  await waitVolume(page, total + insertedVolume);
  assert.equal(await tiles(page).first().getAttribute('data-status'), 'active');
  assert.equal(Boolean((await features(page))[0].timelineSuppressed), false);

  // 7. Rename from the menu and with F2; a blank name restores the default.
  await openMenu(page, tiles(page).nth(1));
  await item(page, 'Rename…').click();
  await page.locator('#timeline-rename').waitFor({ state: 'visible' });
  assert.equal(await page.locator('#timeline-rename-input').inputValue(), 'Box 2');
  await page.locator('#timeline-rename-input').fill('Spacer');
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => JSON.parse(document.querySelector('#status').dataset.features)[1].name === 'Spacer');
  assert.match(await tiles(page).nth(1).getAttribute('title'), /^Spacer — Box · 15 × 10 × 25 mm$/);
  await tiles(page).nth(1).focus();
  await page.keyboard.press('F2');
  await page.locator('#timeline-rename').waitFor({ state: 'visible' });
  assert.equal(await page.locator('#timeline-rename-input').inputValue(), 'Spacer');
  await page.locator('#timeline-rename-input').fill('');
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => !JSON.parse(document.querySelector('#status').dataset.features)[1].name);
  assert.equal(await tiles(page).nth(1).getAttribute('title'), 'Box · 15 × 10 × 25 mm');

  // 8. Edit Feature (menu, double-click) opens the usual editor, and the timeline locks while it runs.
  await openMenu(page, tiles(page).nth(1));
  await item(page, 'Edit Feature').click();
  await page.locator('#box-panel').waitFor({ state: 'visible' });
  assert.equal(await buttons.back.isDisabled(), true, 'navigation waits for the edit');
  assert.equal(await buttons.end.isDisabled(), true);
  assert.equal(await marker(page).getAttribute('aria-disabled'), 'true');
  assert.equal(await tiles(page).first().isDisabled(), true);
  await page.keyboard.press('Home');
  assert.equal(await timeline(page).getAttribute('data-position'), '4', 'the marker cannot move during an edit');
  await page.keyboard.press('Escape');
  await page.locator('#box-panel').waitFor({ state: 'hidden' });
  await idle(page);

  // Selection must not squeeze the strip between the two clicks at compact widths.
  await page.setViewportSize({ width: 420, height: 700 });
  await tiles(page).nth(1).dblclick();
  await page.locator('#box-panel').waitFor({ state: 'visible' });
  await page.keyboard.press('Escape');
  await idle(page);
  await page.setViewportSize({ width: 1200, height: 800 });

  // 9. Editing a step after the marker rolls the marker over it first; Roll Here moves it back.
  await openMenu(page, tiles(page).nth(1));
  await item(page, 'Roll Here').click();
  await waitPosition(page, 2);
  await tiles(page).nth(3).dblclick();
  await page.locator('#box-panel').waitFor({ state: 'visible' });
  assert.equal(await timeline(page).getAttribute('data-position'), '4');
  await page.keyboard.press('Escape');
  await page.locator('#box-panel').waitFor({ state: 'hidden' });
  await idle(page);
  await buttons.start.click();
  await waitPosition(page, 0);
  await buttons.end.click();
  await waitPosition(page, 4);

  // 10. The step strip runs to the right end of the bar (no detail text or navigation hint beside it), and a mouse wheel
  // anywhere over the bar scrolls it sideways without moving the marker, the selection or the model.
  await exerciseTimelineWheel(page);
}

async function exerciseTimelineWheel(page) {
  const strip = page.locator('#timeline-features');
  const bar = await timeline(page).boundingBox();
  const lane = await strip.boundingBox();
  assert.ok(bar.x + bar.width - (lane.x + lane.width) <= 14, `the strip reaches the bar's right edge: strip ends at ${lane.x + lane.width}, bar at ${bar.x + bar.width}`);
  assert.equal(await page.locator('#dimension-hint').count(), 0, 'no navigation hint in the bar');
  const detail = await page.locator('#timeline-detail').boundingBox();
  assert.ok(!detail || detail.width <= 1, 'the step details are not drawn in the bar');

  // A width where the four steps overflow the strip.
  await page.setViewportSize({ width: 230, height: 700 });
  await page.waitForFunction(() => { const node = document.querySelector('#timeline-features'); return node.scrollWidth > node.clientWidth + 10; }, null, { timeout: 5000 });
  await tiles(page).nth(1).click();
  await strip.evaluate((node) => { node.scrollLeft = 0; });
  const state = async () => ({
    position: await timeline(page).getAttribute('data-position'),
    marker: await marker(page).getAttribute('aria-valuenow'),
    volume: await volume(page),
    selected: await tiles(page).evaluateAll((nodes) => nodes.map((node) => node.getAttribute('aria-pressed'))),
    history: await historyButtons(page),
    features: (await features(page)).length,
  });
  const before = await state();
  const scrollLeft = () => strip.evaluate((node) => node.scrollLeft);
  // Waits until the strip is scrolled away from its start (true) or back at it (false).
  const waitScroll = (away) => page.waitForFunction((want) => (document.querySelector('#timeline-features').scrollLeft > 0) === want, away, { timeout: 5000 });

  // Over a tile: a plain vertical wheel scrolls right, then back.
  const tile = await tiles(page).nth(0).boundingBox();
  await page.mouse.move(tile.x + tile.width / 2, tile.y + tile.height / 2);
  await page.mouse.wheel(0, 120);
  await waitScroll(true);
  const scrolled = await scrollLeft();
  await page.mouse.wheel(0, -120);
  await waitScroll(false);
  // Over the transport buttons (outside the strip itself) the wheel still scrolls the strip.
  const back = await page.locator('#timeline-back').boundingBox();
  await page.mouse.move(back.x + back.width / 2, back.y + back.height / 2);
  await page.mouse.wheel(0, 120);
  await waitScroll(true);
  // A native horizontal gesture (trackpad) still scrolls the strip by itself.
  await strip.evaluate((node) => { node.scrollLeft = 0; });
  await page.mouse.move(tile.x + tile.width / 2, tile.y + tile.height / 2);
  await page.mouse.wheel(60, 0);
  await waitScroll(true);
  await page.waitForTimeout(150);
  assert.ok(scrolled > 0, `the wheel scrolled the strip: ${scrolled}`);
  assert.deepEqual(await state(), before, 'the wheel only moves the view: marker, selection, model and history are unchanged');
  assert.equal(await menu(page).isVisible(), false);

  await page.setViewportSize({ width: 1200, height: 800 });
  await idle(page);
}

// Delete: the dialog names the dependents and never cascades silently; kept dependents stay as
// repairable errors; every choice is one Undo step.
export async function exerciseTimelineDelete(page, mode) {
  await makeBox(page, [0, 0], [10, 10]);
  await waitFeatures(page, 1);
  await makeBox(page, [15, 0], [30, 10]);
  await waitFeatures(page, 2);
  const both = await volume(page);
  // A Move of the first body depends on it.
  await page.locator('.body-row').nth(0).click();
  await page.keyboard.press('m');
  await page.locator('#gizmo').waitFor({ state: 'visible' });
  await page.getByLabel('X Distance', { exact: true }).fill('5');
  await page.keyboard.press('Enter');
  await waitFeatures(page, 3);
  close(await volume(page), both, 'a Move keeps the volume');
  assert.equal((await features(page))[2].type, 'move');

  const dialog = page.locator('#timeline-delete');
  // Cancel changes nothing.
  await openMenu(page, tiles(page).first());
  await item(page, 'Delete…').click();
  await dialog.waitFor({ state: 'visible' });
  assert.equal(await dialog.locator('#timeline-delete-dependents li').count(), 1, 'the dependent Move is listed');
  assert.match(await dialog.locator('#timeline-delete-dependents li').first().innerText(), /Move/);
  const choices = await dialog.locator('#timeline-delete-choices button').allInnerTexts();
  assert.deepEqual(choices, ['Delete with 1 dependent', 'Keep dependents']);
  await dialog.locator('#timeline-delete-cancel').click();
  await dialog.waitFor({ state: 'hidden' });
  assert.equal((await features(page)).length, 3);

  // Keep dependents: the Move stays, marked as an error, and can be opened to repair it.
  await tiles(page).first().focus();
  await page.keyboard.press('Delete');
  await dialog.waitFor({ state: 'visible' });
  await dialog.getByRole('button', { name: 'Keep dependents', exact: true }).click();
  await waitFeatures(page, 2);
  assert.equal(await tiles(page).nth(1).getAttribute('data-status'), 'error', 'the orphaned Move is a broken step');
  await tiles(page).nth(1).click();
  assert.match(await page.locator('#timeline-detail').textContent(), /Error/);
  assert.match(await tiles(page).nth(1).getAttribute('title'), /Error/);
  await tiles(page).nth(1).dblclick();
  await page.locator('#move-panel').waitFor({ state: 'visible' });
  // Repair the missing source by selecting the surviving body, then Undo the repair.
  await page.locator('.body-row').first().click();
  await page.waitForFunction(() => { const s = document.querySelector('#status'); return JSON.parse(s.dataset.moveDraft || '{}').bodies?.[0] === 'f2' && s.dataset.state === 'ready'; });
  await page.keyboard.press('Enter');
  await page.locator('#move-panel').waitFor({ state: 'hidden' });
  await idle(page);
  assert.equal(await tiles(page).nth(1).getAttribute('data-status'), 'active', 'selecting a new source repairs the orphaned Move');
  await page.locator('#undo').click();
  await waitFeatures(page, 2);
  assert.equal(await tiles(page).nth(1).getAttribute('data-status'), 'error', 'Undo restores the orphaned recipe');
  await page.locator('#undo').click();
  await waitFeatures(page, 3);
  assert.equal(await tiles(page).nth(1).getAttribute('data-status'), 'active', 'Undo restores the deleted step and heals the Move');
  close(await volume(page), both, 'Undo restores the model');

  // Delete with dependents removes both in one step.
  await openMenu(page, tiles(page).first());
  await item(page, 'Delete…').click();
  await dialog.getByRole('button', { name: 'Delete with 1 dependent', exact: true }).click();
  await waitFeatures(page, 1);
  assert.equal((await features(page))[0].id, 'f2');
  // Creating after deletion uses a fresh id and still commits through the primitive panel.
  await makeBox(page, [0, 15], [10, 25]);
  await waitFeatures(page, 2);
  assert.equal((await features(page))[1].id, 'f4');
  await page.locator('#undo').click();
  await waitFeatures(page, 1);
  await page.locator('#undo').click();
  await waitFeatures(page, 3);
  close(await volume(page), both, 'one Undo brings back the step and its dependent');
}
