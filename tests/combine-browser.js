import assert from 'node:assert/strict';
import { createProjector } from './projection.js';
import { expectTool, field, pickPlane, pointerTo } from './box-tool-browser.js';
import { originPlane } from './origin-pick.js';

// Modify > Combine, driven only by real mouse and keyboard input. State is read from the data-*
// hooks on #status and #viewport. Three boxes on the XY plane (25 tall):
//   f1 (Body1)  x 0..30   y 0..20   volume 15000
//   f2 (Body2)  x 20..50  y 0..20   volume 15000   overlaps f1 by x 20..30 (volume 5000)
//   f3 (Body3)  x 80..100 y 0..20   volume 10000   touches neither
const status = (page) => page.locator('#status');
const read = async (page, name, fallback = null) => { const text = await status(page).getAttribute(`data-${name}`); return text === null ? fallback : JSON.parse(text); };
const press = (page, key) => page.keyboard.press(key);
const settled = (page) => page.waitForFunction(() => document.querySelector('#status').dataset.state === 'ready', null, { timeout: 15000 });
const accepted = (page, count) => page.waitForFunction((expected) => {
  const s = document.querySelector('#status');
  return s.dataset.state === 'ready' && s.dataset.editing === 'false' && !s.dataset.combining && !s.dataset.moving && s.dataset.tool === 'idle' &&
    JSON.parse(s.dataset.features || '[]').length === expected;
}, count, { timeout: 15000 });
const volumeIs = (page, expected) => page.waitForFunction((volume) => {
  const s = document.querySelector('#status');
  return s.dataset.state === 'ready' && Math.abs(Number(s.dataset.volume) - volume) < 0.5;
}, expected, { timeout: 15000 });
const previewIs = (page, volume, bodies) => page.waitForFunction(([want, count]) => {
  const s = document.querySelector('#status');
  return s.dataset.state === 'ready' && s.dataset.combining === 'true' && Math.abs(Number(s.dataset.previewVolume) - want) < 0.5 && Number(s.dataset.previewBodies) === count;
}, [volume, bodies], { timeout: 15000 });
const triangles = (page) => page.locator('canvas').getAttribute('data-triangles');
const waitTriangles = (page, count) => page.waitForFunction((expected) => document.querySelector('canvas').dataset.triangles === String(expected), count, { timeout: 10000 });
const draft = (page) => read(page, 'combine-draft');
const createBox = (page) => page.getByRole('button', { name: 'Create Box', exact: true });
const combineButton = (page) => page.getByRole('button', { name: 'Combine', exact: true });
const TOP = { f1: [10, 10, 25], f2: [40, 10, 25], f3: [90, 10, 25] };

async function sketchOn(page, plane, a, b) {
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
const clickWorld = async (page, point) => {
  const at = (await createProjector(page))(point);
  await page.mouse.move(at.x, at.y);
  await page.mouse.click(at.x, at.y);
};
const row = (page, index) => page.locator('.body-row').nth(index);

export async function exerciseCombine(page, screenshots = null, mode = 'development') {
  const panel = page.locator('#combine-panel');
  const target = page.locator('#combine-target');
  const tools = page.locator('#combine-tools');
  const operation = page.getByLabel('Combine Operation', { exact: true });
  const keep = page.getByLabel('Keep Tools', { exact: true });
  const ok = page.locator('#combine-ok');
  const heading = page.getByRole('heading', { name: 'Idea Foundry 3.0', exact: true });
  const toolChips = page.locator('#combine-tool-list li');
  const chipName = (index = 0) => toolChips.nth(index).locator('span').innerText();

  // 0. Bodies made with the real Box command. Combine needs two.
  assert.equal(await combineButton(page).isDisabled(), true, 'no bodies: Combine is unavailable');
  await createBox(page).click();
  await pickPlane(page, 'XY');
  await sketchOn(page, 'XY', [0, 0], [30, 20]);
  await press(page, 'Enter');
  await accepted(page, 1);
  assert.equal(await combineButton(page).isDisabled(), true, 'one body: Combine is unavailable');
  await createBox(page).click();
  await pickPlane(page, 'XY');
  await sketchOn(page, 'XY', [20, 0], [50, 20]);
  await press(page, 'Enter');
  await accepted(page, 2);
  await page.getByRole('button', { name: 'Fit view' }).click();
  await page.mouse.move(8, 8);
  assert.equal(await combineButton(page).isEnabled(), true, 'two bodies: Combine is available');
  await createBox(page).click();
  // Fit can place the origin patch behind the existing bodies. Pick the named plane
  // in the Browser rather than mistaking a face for the origin while seeding the fixture.
  await originPlane(page, 'XY').click();
  await sketchOn(page, 'XY', [0, 0], [20, 20]);
  await field(page, 'Position X').fill('80');
  await press(page, 'Enter');
  await accepted(page, 3);
  await page.getByRole('button', { name: 'Fit view' }).click();
  await page.mouse.move(8, 8);
  await volumeIs(page, 40000);
  const baseTriangles = await triangles(page);
  assert.equal(baseTriangles, '36');

  // 1. Entry from the Modify menu. Unavailable neighbours are listed but disabled; Esc leaves no session.
  assert.equal(await page.locator('#modify-menu').isHidden(), true);
  await page.getByRole('button', { name: /^MODIFY/ }).click();
  assert.equal(await page.getByRole('menuitem', { name: 'Combine', exact: true }).isEnabled(), true);
  assert.equal(await page.getByRole('menuitem', { name: 'Shell', exact: true }).isEnabled(), true);
  await press(page, 'Escape');
  assert.equal(await page.locator('#modify-menu').isHidden(), true, 'Esc closes the menu');
  assert.equal(await panel.isHidden(), true);
  await page.getByRole('button', { name: /^MODIFY/ }).click();
  await page.getByRole('menuitem', { name: 'Combine', exact: true }).click();
  await panel.waitFor({ state: 'visible' });
  assert.equal(await page.locator('#modify-menu').isHidden(), true, 'choosing an item closes the menu');
  assert.equal(await status(page).getAttribute('data-combining'), 'true');

  // 2. A fresh session with three bodies and nothing selected: nothing preselected, Target active.
  assert.equal(await target.innerText(), 'Select');
  assert.equal(await target.getAttribute('data-active'), 'true');
  assert.equal(await tools.innerText(), 'Select');
  assert.equal(await operation.inputValue(), 'join', 'Join is the default');
  assert.equal(await keep.isChecked(), false, 'Keep Tools is off by default');
  const component = page.getByLabel('New Component', { exact: true });
  assert.equal(await component.isDisabled(), true, 'New Component is visibly unavailable');
  assert.equal(await component.isChecked(), false);
  assert.match(await panel.innerText(), /stays in the target body's component/i);
  assert.equal(await ok.isDisabled(), true);
  assert.equal(await page.locator('#undo').isDisabled(), true, 'history is locked during the command');
  // Command flow: another command stays available (starting it would cancel this Combine, which has nothing picked yet).
  assert.equal(await combineButton(page).getAttribute('aria-pressed'), 'true', 'Combine shows as the open command');
  assert.equal(await createBox(page).isEnabled(), true);
  assert.equal(await page.locator('#tool-move').isEnabled(), true);
  assert.deepEqual(await read(page, 'combine-input'), ['f1', 'f2', 'f3']);
  assert.equal(await page.locator('.body-row').count(), 3);
  assert.match(await status(page).innerText(), /Combine · select a target body and tool bodies/);

  // 3. Canvas selection: the first pick is the target and the field moves on to Tools.
  await clickWorld(page, TOP.f1);
  await page.waitForFunction(() => document.querySelector('#combine-target').textContent === 'Body1');
  assert.equal(await tools.getAttribute('data-active'), 'true');
  assert.equal(await target.getAttribute('data-active'), 'false');
  assert.equal(await page.locator('.body-row[data-role="target"]').count(), 1);
  assert.equal(await page.locator('.body-row[data-role="tool"]').count(), 0);
  assert.equal(await ok.isDisabled(), true, 'a target alone is not a combine');
  await clickWorld(page, TOP.f2);
  await page.waitForFunction(() => document.querySelector('#combine-tools').textContent === '1 selected');
  assert.deepEqual({ target: (await draft(page)).target, tools: (await draft(page)).tools }, { target: 'f1', tools: ['f2'] }, 'the draft carries the selection');
  await previewIs(page, 25000 + 10000, 2);
  await waitTriangles(page, 24);
  assert.equal(await ok.isEnabled(), true);
  assert.match(await status(page).innerText(), /^Combine · Join · 1 tool · Enter: OK · Esc: Cancel$/);
  assert.equal(await toolChips.count(), 1);
  assert.equal(await chipName(), 'Body2', 'the tool shows as a removable chip');
  assert.equal(await page.locator('.body-row[data-role="tool"]').count(), 1);
  assert.equal(await volumeText(page), '40000', 'the accepted model is untouched by the preview');
  assert.equal((await read(page, 'features')).length, 3);

  // 4. The target cannot also be a tool; a click on empty space changes nothing and commits nothing.
  await clickWorld(page, TOP.f1);
  await page.waitForFunction(() => /target cannot also be a tool/i.test(document.querySelector('#combine-note').textContent));
  assert.equal(await tools.innerText(), '1 selected');
  const canvasBox = await page.locator('canvas').boundingBox();
  await page.mouse.click(canvasBox.x + 12, canvasBox.y + canvasBox.height - 12);
  assert.equal(await panel.isVisible(), true, 'click-away never commits or cancels');
  assert.equal(await target.innerText(), 'Body1');
  assert.equal((await read(page, 'features')).length, 3);

  // 5. Browser rows pick into the active field. A tool that cannot join is refused visibly, and retryable.
  await row(page, 2).click();
  await page.waitForFunction(() => document.querySelector('#combine-tools').textContent === '2 selected');
  await page.waitForFunction(() => /connected/.test(document.querySelector('#combine-note').textContent));
  assert.equal(await page.locator('#combine-note').isVisible(), true, 'the refusal is on screen');
  await waitTriangles(page, 36);
  await press(page, 'Enter');
  await page.waitForTimeout(1000);
  assert.match(await page.locator('#combine-note').innerText(), /connected/, 'the refusal stays in the Combine panel');
  assert.doesNotMatch(await status(page).innerText(), /connected/, 'and only there');
  assert.equal(await panel.isVisible(), true, 'a refused OK keeps the session open');
  assert.equal((await read(page, 'features')).length, 3, 'a refused combine leaves the accepted history unchanged');
  assert.equal(await status(page).getAttribute('data-volume'), '40000');
  await page.getByRole('button', { name: 'Remove Body3 from the tools' }).click();
  await previewIs(page, 25000 + 10000, 2);
  assert.equal(await page.locator('#combine-note').isVisible(), false, 'the retry clears the refusal');
  assert.equal(await toolChips.count(), 1);

  // 6. Field switching: Target takes the next pick; a body already used as a tool moves over.
  await target.click();
  assert.equal(await target.getAttribute('data-active'), 'true');
  await row(page, 1).click();
  await page.waitForFunction(() => document.querySelector('#combine-target').textContent === 'Body2');
  assert.equal(await tools.innerText(), 'Select', 'the new target is no longer a tool');
  assert.equal(await tools.getAttribute('data-active'), 'true');
  await row(page, 0).click();
  await page.waitForFunction(() => document.querySelector('#combine-tools').textContent === '1 selected');
  await previewIs(page, 25000 + 10000, 2);
  assert.equal((await draft(page)).type, 'combine');
  await page.locator('#combine-target-clear').click();
  assert.equal(await target.innerText(), 'Select');
  assert.equal(await ok.isDisabled(), true);
  assert.equal(await tools.innerText(), '1 selected', 'clearing one field keeps the other');
  await waitTriangles(page, 36);
  assert.equal(await status(page).getAttribute('data-preview-volume'), null, 'an incomplete selection shows no preview');
  await row(page, 1).click();
  await page.waitForFunction(() => document.querySelector('#combine-target').textContent === 'Body2');
  await previewIs(page, 25000 + 10000, 2);
  await page.locator('#combine-tools-clear').click();
  assert.equal(await tools.innerText(), 'Select');
  assert.equal(await toolChips.count(), 0);
  assert.equal(await ok.isDisabled(), true);
  await row(page, 0).click();
  await row(page, 0).click();
  assert.equal(await tools.innerText(), 'Select', 'picking a chosen tool again removes it');
  // Back to Body1 as target and Body2 as the tool.
  await target.click();
  await row(page, 0).click();
  await page.waitForFunction(() => document.querySelector('#combine-target').textContent === 'Body1');
  await row(page, 1).click();
  await previewIs(page, 25000 + 10000, 2);
  assert.equal(await chipName(), 'Body2');

  // 7. Operations and Keep Tools preview real OCCT geometry; nothing is accepted.
  await keep.check();
  await previewIs(page, 25000 + 15000 + 10000, 3);
  await operation.selectOption('cut');
  await previewIs(page, 10000 + 15000 + 10000, 3);
  await keep.uncheck();
  await previewIs(page, 10000 + 10000, 2);
  await operation.selectOption('intersect');
  await previewIs(page, 5000 + 10000, 2);
  await keep.check();
  await previewIs(page, 5000 + 15000 + 10000, 3);
  await keep.uncheck();
  await operation.selectOption('join');
  await previewIs(page, 25000 + 10000, 2);
  // Two tools: Cut removes B and C from A (C reaches nothing); both are consumed.
  await tools.click();
  await row(page, 2).click();
  await operation.selectOption('cut');
  await previewIs(page, 10000, 1);
  await operation.selectOption('intersect');
  await previewIs(page, 5000, 1);
  await operation.selectOption('join');
  await page.waitForFunction(() => /connected/.test(document.querySelector('#combine-note').textContent));
  await page.getByRole('button', { name: 'Remove Body3 from the tools' }).click();
  await previewIs(page, 25000 + 10000, 2);
  assert.equal((await read(page, 'features')).length, 3);

  // 8. Camera navigation, Fit and the ViewCube never commit or cancel.
  await page.getByRole('button', { name: 'Fit view' }).click();
  const centre = { x: canvasBox.x + canvasBox.width / 2, y: canvasBox.y + canvasBox.height / 2 };
  await page.mouse.move(centre.x, centre.y);
  await page.mouse.wheel(0, -240);
  await page.mouse.down({ button: 'middle' });
  await page.mouse.move(centre.x + 40, centre.y + 20, { steps: 4 });
  await page.mouse.up({ button: 'middle' });
  await settled(page);
  assert.equal(await panel.isVisible(), true);
  assert.equal((await read(page, 'features')).length, 3);
  assert.equal(await tools.innerText(), '1 selected');
  await page.getByRole('button', { name: 'Fit view' }).click();
  await previewIs(page, 25000 + 10000, 2);
  if (screenshots) await page.screenshot({ path: `.cache/${mode}-combine.png` });

  // 9. Escape discards the whole session.
  await press(page, 'Escape');
  await panel.waitFor({ state: 'hidden' });
  await accepted(page, 3);
  await volumeIs(page, 40000);
  await waitTriangles(page, 36);
  assert.equal(await page.locator('.body-row[data-role]').count(), 0);

  // 10. Preselection: Browser-selected bodies fill the fields, in the order they were selected.
  await row(page, 1).click();
  await row(page, 0).click({ modifiers: ['Control'] });
  await combineButton(page).click();
  await panel.waitFor({ state: 'visible' });
  assert.equal(await target.innerText(), 'Body2', 'the first selected body is the target');
  assert.equal(await chipName(), 'Body1');
  await previewIs(page, 25000 + 10000, 2);
  assert.equal((await read(page, 'combine-draft')).target, 'f2');
  await page.locator('#combine-cancel').click();
  await panel.waitFor({ state: 'hidden' });
  await accepted(page, 3);
  await press(page, 'Escape');

  // 11. Cancel with the button, then Enter: one Join is one Undo step and one icon tile.
  await combineButton(page).click();
  await panel.waitFor({ state: 'visible' });
  await clickWorld(page, TOP.f1);
  await clickWorld(page, TOP.f2);
  await previewIs(page, 35000, 2);
  await heading.click();
  await press(page, 'Enter');
  await panel.waitFor({ state: 'hidden' });
  await accepted(page, 4);
  await volumeIs(page, 35000);
  assert.equal(await page.locator('.body-row').count(), 2);
  const features = await read(page, 'features');
  assert.deepEqual({ ...features[3], id: undefined }, { id: undefined, type: 'combine', target: 'f1', tools: ['f2'], operation: 'join', keep: false });
  const tile = page.locator('.timeline-feature').nth(3);
  assert.equal(await tile.getAttribute('title'), 'Combine · Join · 1 tool');
  assert.equal(await tile.locator('svg').count(), 1, 'the tile is an icon');
  assert.equal(await tile.locator('.sr-only').innerText(), 'Combine · Join · 1 tool');
  assert.match(await tile.innerHTML(), /rect/);
  await page.mouse.move(8, 8);
  await press(page, 'Control+z');
  await accepted(page, 3);
  await volumeIs(page, 40000);
  assert.equal(await page.locator('.body-row').count(), 3);
  await press(page, 'Control+y');
  await accepted(page, 4);
  await volumeIs(page, 35000);

  // 12. With exactly two bodies the first is preselected as target and the second as tool; the join
  //     of two distant bodies is refused and the accepted history is unchanged.
  await combineButton(page).click();
  await panel.waitFor({ state: 'visible' });
  assert.equal(await target.innerText(), 'Body1');
  assert.equal(await chipName(), 'Body2');
  await page.waitForFunction(() => /connected/.test(document.querySelector('#combine-note').textContent));
  assert.equal(await ok.isEnabled(), true);
  await operation.selectOption('cut');
  await page.waitForFunction(() => /does not remove material/.test(document.querySelector('#combine-note').textContent));
  await operation.selectOption('intersect');
  await page.waitForFunction(() => /no overlap/.test(document.querySelector('#combine-note').textContent));
  assert.equal((await read(page, 'features')).length, 4);
  await press(page, 'Escape');
  await accepted(page, 4);
  await volumeIs(page, 35000);

  // 13. A downstream Move of the combined body, then re-edit the Combine from its timeline tile.
  await row(page, 0).click();
  await press(page, 'm');
  await page.locator('#move-panel').waitFor({ state: 'visible' });
  await field(page, 'Y Distance').fill('30');
  await settled(page);
  await heading.click();
  await press(page, 'Enter');
  await accepted(page, 5);
  assert.deepEqual((await read(page, 'features'))[4].bodies, ['f1']);
  await volumeIs(page, 35000);

  await tile.dblclick();
  await panel.waitFor({ state: 'visible' });
  await page.waitForFunction(() => JSON.parse(document.querySelector('#status').dataset.combineInput).length === 3);
  assert.equal(await page.locator('.body-row').count(), 3, 'a re-edit restores the bodies that existed before the combine');
  assert.deepEqual(await read(page, 'combine-input'), ['f1', 'f2', 'f3']);
  assert.equal(await target.innerText(), 'Body1');
  assert.equal(await chipName(), 'Body2');
  assert.equal(await operation.inputValue(), 'join');
  assert.equal(await keep.isChecked(), false);
  assert.equal(await page.locator('#undo').isDisabled(), true);
  assert.equal(await page.locator('#timeline-back').isDisabled(), true, 'the timeline marker waits while editing');
  assert.equal(await tile.getAttribute('aria-current'), 'step', 'the step being edited is marked on the timeline');
  // Safe downstream change: Cut instead of Join; the Move of f1 still applies.
  await operation.selectOption('cut');
  await previewIs(page, 10000 + 10000, 2);
  // Broken downstream reference: making f2 the target consumes f1, which the Move needs.
  await target.click();
  await row(page, 1).click();
  await tools.click();
  await row(page, 0).click();
  await operation.selectOption('join');
  await previewIs(page, 35000, 2);
  await press(page, 'Enter');
  await panel.waitFor({ state: 'hidden' });
  await accepted(page, 5);
  assert.equal((await read(page, 'features'))[3].target, 'f2');
  assert.equal((await read(page, 'feature-states'))[4].status, 'error', 'the missing Move source is retained for repair');
  assert.match((await read(page, 'feature-states'))[4].error, /Body f1 no longer exists/);
  await press(page, 'Control+z');
  await accepted(page, 5);
  assert.equal((await read(page, 'feature-states'))[4].status, 'active', 'Undo heals the Move');
  await tile.dblclick();
  await panel.waitFor({ state: 'visible' });
  await page.waitForFunction(() => JSON.parse(document.querySelector('#status').dataset.combineInput).length === 3);
  await target.click();
  await row(page, 1).click();
  await tools.click();
  await row(page, 0).click();
  // Keep Tools retains f1 for the Move, so the re-edit succeeds in one step.
  await keep.check();
  await previewIs(page, 25000 + 15000 + 10000, 3);
  await page.waitForFunction(() => document.querySelector('#combine-note').hidden);
  await heading.click();
  await press(page, 'Enter');
  await panel.waitFor({ state: 'hidden' });
  await accepted(page, 5);
  const edited = (await read(page, 'features'))[3];
  assert.deepEqual({ ...edited, id: undefined }, { id: undefined, type: 'combine', target: 'f2', tools: ['f1'], operation: 'join', keep: true });
  await volumeIs(page, 25000 + 15000 + 10000);
  assert.deepEqual(await read(page, 'bodies'), 3);
  await press(page, 'Control+z');
  await accepted(page, 5);
  assert.equal((await read(page, 'features'))[3].target, 'f1', 'the whole re-edit was one Undo step');
  await volumeIs(page, 35000);
  await press(page, 'Control+y');
  await accepted(page, 5);
  assert.equal((await read(page, 'features'))[3].target, 'f2');

  // 14. Re-edit then Escape restores the accepted state; an unchanged OK adds no history step.
  await page.locator('.timeline-feature').nth(3).dblclick();
  await panel.waitFor({ state: 'visible' });
  await operation.selectOption('cut');
  await previewIs(page, 10000 + 15000 + 10000, 3);
  await press(page, 'Escape');
  await panel.waitFor({ state: 'hidden' });
  await accepted(page, 5);
  assert.equal((await read(page, 'features'))[3].operation, 'join');
  await page.locator('.timeline-feature').nth(3).dblclick();
  await panel.waitFor({ state: 'visible' });
  await ok.click();
  await panel.waitFor({ state: 'hidden' });
  await accepted(page, 5);
  await press(page, 'Control+z');
  await accepted(page, 5);
  assert.equal((await read(page, 'features'))[3].target, 'f1', 'the unchanged OK was not a history step: Undo reverts the previous edit');
  await press(page, 'Control+y');
  await accepted(page, 5);

  // 15. Compact layout: the docked panel stays inside the viewport.
  await page.setViewportSize({ width: 420, height: 700 });
  await page.waitForFunction(() => document.querySelector('canvas').clientWidth === window.innerWidth);
  await page.locator('.timeline-feature').nth(3).dblclick();
  await panel.waitFor({ state: 'visible' });
  const box = await panel.boundingBox();
  assert.ok(box.x >= 0 && box.x + box.width <= 420 && box.y >= 0 && box.y + box.height <= 700, `the panel fits the compact viewport: ${JSON.stringify(box)}`);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true);
  if (screenshots) await page.screenshot({ path: `.cache/${mode}-combine-compact.png` });
  await press(page, 'Escape');
  await panel.waitFor({ state: 'hidden' });
  await page.setViewportSize({ width: 1200, height: 800 });
  await page.waitForFunction(() => document.querySelector('canvas').clientWidth > 900);
  await accepted(page, 5);
}
const volumeText = (page) => status(page).getAttribute('data-volume');
