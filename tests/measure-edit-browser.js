import assert from 'node:assert/strict';
import { createProjector } from './projection.js';
import { expectTool, pickPlane, pointerTo } from './box-tool-browser.js';

// Measure over an open parameter edit, and temporary Isolate, with the real mouse and keyboard (docs/FEATURES.md, Inspect > Measure
// and Isolate). Measure opens over a Cylinder re-edit and a new Box: the edit is paused, never applied or cancelled; the panel says
// which model is measured (the edit's valid preview or the committed model) and that model is drawn and picked; Enter does not
// apply the edit, Esc returns to it with its field focused and its typed text (valid or not) untouched, and nothing reaches the
// history. Isolate shows only some bodies without writing the document's visibility, ends by itself when its bodies go, and leaves
// the visibility exactly as it was before.
const status = (page) => page.locator('#status');
const features = async (page) => JSON.parse(await status(page).getAttribute('data-features') || '[]');
const measureState = (page) => page.locator('#viewport').evaluate((element) => JSON.parse(element.dataset.measure || 'null'));
const isMeasuring = (page) => page.evaluate(() => document.querySelector('#status').dataset.measuring === 'true');
const waitMeasuring = (page, expected) => page.waitForFunction((value) => (document.querySelector('#status').dataset.measuring === 'true') === value, expected, { timeout: 10000 });
const waitTopology = (page) => page.waitForFunction(() => JSON.parse(document.querySelector('#viewport').dataset.measure || 'null')?.topology === 'ready', null, { timeout: 30000 });
const waitRow = (page, id, text) => page.waitForFunction(([key, value]) => {
  const state = JSON.parse(document.querySelector('#viewport').dataset.measure || 'null');
  return state?.state === 'ready' && state.rows?.[key] === value;
}, [id, text], { timeout: 30000 });
const accepted = (page, count) => page.waitForFunction((expected) => {
  const s = document.querySelector('#status');
  return s.dataset.state === 'ready' && s.dataset.editing === 'false' && JSON.parse(s.dataset.features || '[]').length === expected;
}, count, { timeout: 30000 });
const editing = (page) => page.waitForFunction(() => document.querySelector('#status').dataset.editing === 'true' && document.querySelector('#status').dataset.state === 'ready', null, { timeout: 30000 });
const source = (page) => page.evaluate(() => ({
  shown: !document.querySelector('#measure-source').hidden,
  checked: document.querySelector('input[name="measure-source"]:checked')?.value ?? null,
  preview: !document.querySelector('input[name="measure-source"][value="preview"]').disabled,
  text: document.querySelector('#measure-source-text').textContent,
  overlay: document.querySelector('#viewport').dataset.measureOverlay ?? null,
  inert: document.querySelector('#box-panel').inert,
}));
const focus = (page) => page.evaluate(() => {
  const element = document.activeElement;
  let range = null;
  try { range = [element.selectionStart, element.selectionEnd]; } catch { /* not a text field */ }
  return { id: element?.id ?? '', value: element?.value ?? null, range };
});
const drawn = async (page) => ((await page.locator('#viewport').getAttribute('data-shown-bodies')) || '').split(',').filter(Boolean).sort();
const documentHidden = async (page) => (JSON.parse(await status(page).getAttribute('data-assembly') || '{}').hiddenBodies ?? []).sort();
async function clickAt(page, point) {
  const at = (await createProjector(page))(point);
  await page.mouse.move(at.x - 3, at.y - 2);
  await page.mouse.move(at.x, at.y);
  await page.mouse.click(at.x, at.y);
}
async function sketchPrimitive(page, name, a, b) {
  await page.getByRole('button', { name, exact: true }).click();
  await pickPlane(page, 'XY');
  const start = await pointerTo(page, 'XY', a);
  await page.mouse.move(start.x, start.y);
  await page.mouse.click(start.x, start.y);
  await expectTool(page, 'size');
  const end = await pointerTo(page, 'XY', b);
  await page.mouse.move((start.x + end.x) / 2, (start.y + end.y) / 2);
  await page.mouse.move(end.x, end.y, { steps: 3 });
  await page.mouse.click(end.x, end.y);
  await expectTool(page, 'edit');
}
async function editFeatureOf(page, row) {
  await page.locator('.body-row').nth(row).click({ button: 'right' });
  const menu = page.locator('#body-context');
  await menu.waitFor({ state: 'visible' });
  await menu.getByRole('menuitem', { name: 'Edit Feature', exact: true }).click();
  await page.locator('#box-panel').waitFor({ state: 'visible' });
  await editing(page);
}

export async function exerciseMeasureOverEdit(page) {
  await page.reload();
  await page.waitForSelector('#status[data-state="ready"]', { timeout: 60000 });
  const measureButton = page.locator('#tool-measure');
  // A 10 mm Cylinder at (10, 10), 25 mm high, and a 30 x 20 Box.
  await sketchPrimitive(page, 'Create Cylinder', [10, 10], [15, 10]);
  await page.keyboard.press('Enter');
  await accepted(page, 1);
  await sketchPrimitive(page, 'Create Box', [30, 0], [60, 20]);
  await page.keyboard.press('Enter');
  await accepted(page, 2);
  const committed = await features(page);
  near(committed[0].diameter, 10, 'the cylinder was drawn 10 mm across');
  const height = committed[0].height;
  await page.mouse.move(8, 8);

  // 1. Re-edit the Cylinder and type a 20 mm diameter; Measure is offered over the edit.
  await editFeatureOf(page, 0);
  const diameter = page.locator('#panel-length');
  await diameter.click();
  await diameter.fill('20');
  await diameter.evaluate((input) => input.setSelectionRange(1, 2));
  await page.waitForFunction(() => !document.querySelector('#tool-measure').disabled, null, { timeout: 30000 });
  assert.equal(await measureButton.isEnabled(), true, 'Measure is available during the Cylinder edit');
  const before = await focus(page);
  assert.equal(before.id, 'panel-length');
  assert.deepEqual(before.range, [1, 2]);

  // 2. The ribbon button opens Measure over the edit: the edit is paused (inert panel, no handles), the preview is measured.
  await measureButton.click();
  await waitMeasuring(page, true);
  await page.waitForFunction(() => document.querySelector('input[name="measure-source"]:checked')?.value === 'preview', null, { timeout: 30000 });
  assert.doesNotMatch(await status(page).innerText(), /Enter: OK|Esc: Cancel/, 'the underlying edit is paused');
  let shownSource = await source(page);
  assert.equal(shownSource.shown, true, 'the panel says which model is measured');
  assert.equal(shownSource.overlay, 'preview');
  assert.equal(shownSource.inert, true, 'the edit panel cannot be changed while measuring');
  assert.match(shownSource.text, /preview of Cylinder 1 \(not applied yet\)/);
  assert.equal(await page.locator('#dimensions').isVisible(), false, 'the edit handles and labels are put away');
  assert.equal(await status(page).getAttribute('data-editing'), 'true', 'the edit is still open');
  await waitTopology(page);
  // The top face of the previewed 20 mm cylinder: picked and measured exactly.
  await clickAt(page, [10, 10, height]);
  await waitRow(page, 's1.area', `${(Math.PI * 100).toFixed(3)} mm²`);
  assert.equal(await page.locator('#viewport').getAttribute('data-selection'), '[]', 'the editor selection is not touched');

  // 3. Committed: the same face of the model before the edit, the edit not included.
  await page.locator('input[name="measure-source"][value="committed"]').check();
  await page.waitForFunction(() => document.querySelector('#viewport').dataset.measureOverlay === 'committed', null, { timeout: 10000 });
  shownSource = await source(page);
  assert.match(shownSource.text, /committed model before edits to Cylinder 1/);
  await waitTopology(page);
  assert.deepEqual((await measureState(page)).selection, [], 'a measurement of the preview never carries over to the committed model');
  await clickAt(page, [10, 10, height]);
  await waitRow(page, 's1.area', `${(Math.PI * 25).toFixed(3)} mm²`);

  // 4. Enter does not apply the edit; Esc closes Measure and returns to the edit as it was.
  await page.keyboard.press('Enter');
  assert.equal(await isMeasuring(page), true, 'Enter leaves Measure open');
  assert.equal(await status(page).getAttribute('data-editing'), 'true', 'and does not apply the edit');
  assert.equal((await features(page)).length, 2);
  await page.keyboard.press('Escape');
  await waitMeasuring(page, false);
  assert.equal(await status(page).getAttribute('data-editing'), 'true', 'Esc closes only Measure');
  const back = await focus(page);
  assert.deepEqual(back, { id: 'panel-length', value: '20', range: [1, 2] }, 'the field, its text and its selection are as they were');
  shownSource = await source(page);
  assert.equal(shownSource.shown, false);
  assert.equal(shownSource.overlay, null);
  assert.equal(shownSource.inert, false, 'the edit panel is live again');
  assert.equal(await page.locator('#measure-layer').isVisible(), false, 'nothing of Measure is left on the canvas');

  // 5. Invalid typed text: no preview to measure, so the committed model is; the text stays as typed.
  await diameter.fill('abc');
  await page.waitForFunction(() => document.querySelector('#panel-length').getAttribute('aria-invalid') === 'true', null, { timeout: 10000 });
  await measureButton.click();
  await waitMeasuring(page, true);
  await page.waitForFunction(() => !document.querySelector('#measure-source').hidden, null, { timeout: 10000 });
  shownSource = await source(page);
  assert.equal(shownSource.checked, 'committed');
  assert.equal(shownSource.preview, false, 'the preview cannot be chosen');
  assert.match(shownSource.text, /not valid/);
  await page.keyboard.press('Escape');
  await waitMeasuring(page, false);
  assert.equal((await focus(page)).id, 'panel-length');
  assert.equal(await diameter.inputValue(), 'abc', 'invalid typed text is kept');
  assert.equal(await diameter.getAttribute('aria-invalid'), 'true');

  // 6. I opens Measure when no field has the focus (in a field it is typed), and Esc returns to the field last used.
  await diameter.fill('16');
  await page.waitForFunction(() => document.querySelector('#panel-length').getAttribute('aria-invalid') !== 'true', null, { timeout: 10000 });
  await page.locator('#viewport').focus();
  await page.keyboard.press('i');
  await waitMeasuring(page, true);
  await page.keyboard.press('Escape');
  await waitMeasuring(page, false);
  assert.equal((await focus(page)).id, 'panel-length', 'Esc returns to the field last used');
  await diameter.press('End');
  await diameter.press('i');
  assert.equal(await isMeasuring(page), false, 'I typed into a field is text, not Measure');
  assert.equal(await diameter.inputValue(), '16i');
  await diameter.fill('16');

  // 7. OK applies exactly the edit as one Undo step; Measure added none.
  await page.keyboard.press('Enter');
  await accepted(page, 2);
  near((await features(page))[0].diameter, 16, 'the edit applied with its own value');
  await page.locator('#undo').click();
  await page.waitForFunction(() => JSON.parse(document.querySelector('#status').dataset.features || '[]')[0]?.diameter === 10, null, { timeout: 30000 });
  assert.equal((await features(page)).length, 2, 'one Undo undoes the edit, not a Measure step');
  await accepted(page, 2);
  await page.mouse.move(8, 8);

  // 8. The first Box of a new document, still being created: Measure opens over it once its preview is built (the committed model
  // has nothing to measure), measures that preview, and Esc returns to it; Enter then creates it.
  await page.reload();
  await page.waitForSelector('#status[data-state="ready"]', { timeout: 60000 });
  await sketchPrimitive(page, 'Create Box', [0, 0], [30, 20]);
  await page.waitForFunction(() => !document.querySelector('#tool-measure').disabled, null, { timeout: 30000 });
  await measureButton.click();
  await waitMeasuring(page, true);
  await page.waitForFunction(() => /preview of Box 1/.test(document.querySelector('#measure-source-text').textContent), null, { timeout: 30000 });
  shownSource = await source(page);
  assert.equal(shownSource.checked, 'preview');
  assert.equal(await page.locator('input[name="measure-source"][value="committed"]').isDisabled(), true, 'the empty committed model cannot be chosen');
  await waitTopology(page);
  const boxHeight = Number(await page.locator('#panel-height').inputValue());
  await clickAt(page, [15, 10, boxHeight]);
  await waitRow(page, 's1.area', '600.000 mm²');
  assert.equal(await page.locator('#tool-extrude').isDisabled(), true, 'no other command starts over Measure');
  await page.keyboard.press('Escape');
  await waitMeasuring(page, false);
  assert.equal(await status(page).getAttribute('data-tool'), 'edit', 'the new Box is still being edited');
  await page.keyboard.press('Enter');
  await accepted(page, 1);
}

export async function exerciseTemporaryIsolate(page) {
  await page.reload();
  await page.waitForSelector('#status[data-state="ready"]', { timeout: 60000 });
  // Three boxes in a row along Y, clear of the line of sight to where the XY plane is picked.
  for (const [index, y] of [0, 30, 60].entries()) {
    await sketchPrimitive(page, 'Create Box', [0, y], [20, y + 20]);
    await page.keyboard.press('Enter');
    await accepted(page, index + 1);
  }
  await page.mouse.move(8, 8);
  const ids = (await page.locator('.body-row').evaluateAll((rows) => rows.map((row) => row.dataset.body)));
  assert.equal(ids.length, 3);
  const [a, b, c] = ids;
  // The document hides C (V).
  await page.locator(`.body-row[data-body="${c}"]`).click();
  await page.keyboard.press('v');
  await page.waitForFunction(() => (JSON.parse(document.querySelector('#status').dataset.assembly || '{}').hiddenBodies ?? []).length === 1, null, { timeout: 30000 });
  const shownBefore = await drawn(page);
  assert.deepEqual(shownBefore, [a, b].sort());
  const undoBefore = await page.locator('#undo').isEnabled();

  // 1. Shift+I isolates the selected body: only it is drawn, the banner says how to leave, the document is unchanged.
  await page.locator(`.body-row[data-body="${a}"]`).click();
  await page.keyboard.press('Shift+I');
  await page.waitForFunction(() => document.querySelector('#viewport').dataset.isolated, null, { timeout: 10000 });
  assert.deepEqual(await drawn(page), [a]);
  assert.deepEqual(await documentHidden(page), [c], 'Isolate writes no visibility');
  assert.equal(await page.locator('#undo').isEnabled(), undoBefore, 'and no Undo step');
  assert.match(await page.locator('#isolate-banner').innerText(), /Isolated: .* 1 other body hidden for now/);
  assert.equal(await page.locator(`.body-row[data-body="${b}"]`).getAttribute('data-isolation-hidden'), 'true', 'the Browser marks the body Isolate hides');
  // 2. Esc clears the selection first, then ends Isolate: the bodies shown before are shown again, C stays hidden.
  await page.locator('#viewport').focus();
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('#isolate-banner').isVisible(), true, 'the first Esc clears the selection');
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => !document.querySelector('#viewport').dataset.isolated, null, { timeout: 10000 });
  assert.deepEqual(await drawn(page), shownBefore, 'exactly the bodies shown before Isolate');
  assert.deepEqual(await documentHidden(page), [c]);
  assert.equal(await page.locator('.body-row[data-isolation-hidden]').count(), 0);

  // 3. The banner's Exit Isolate, by keyboard.
  await page.locator(`.body-row[data-body="${b}"]`).click();
  await page.keyboard.press('Shift+I');
  await page.waitForFunction(() => document.querySelector('#viewport').dataset.isolated, null, { timeout: 10000 });
  await page.locator('#isolate-exit').focus();
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => !document.querySelector('#viewport').dataset.isolated, null, { timeout: 10000 });
  assert.deepEqual(await drawn(page), shownBefore);

  // 4. Hiding the isolated body ends Isolate by itself; its own visibility change is the only document change.
  await page.locator(`.body-row[data-body="${b}"]`).click();
  await page.keyboard.press('Shift+I');
  await page.waitForFunction(() => document.querySelector("#viewport").dataset.isolated, null, { timeout: 10000 });
  await page.locator(`.body-row[data-body="${b}"] .eye-button`).click();
  await page.waitForFunction(() => !document.querySelector('#viewport').dataset.isolated, null, { timeout: 30000 });
  assert.match(await status(page).innerText(), /Isolate ended: the isolated bodies are hidden/);
  assert.deepEqual(await documentHidden(page), [b, c].sort());
  assert.deepEqual(await drawn(page), [a], 'A, hidden only by Isolate, is back');
  await page.locator('#undo').click();
  await page.waitForFunction(() => (JSON.parse(document.querySelector('#status').dataset.assembly || '{}').hiddenBodies ?? []).length === 1, null, { timeout: 30000 });
  assert.deepEqual(await drawn(page), shownBefore, 'Undo undoes the hide; Isolate does not come back');

  // 5. Removing the isolated body ends Isolate; Undo brings the body back with the visibility of before.
  await page.locator(`.body-row[data-body="${a}"]`).click();
  await page.keyboard.press('Shift+I');
  await page.waitForFunction(() => document.querySelector('#viewport').dataset.isolated, null, { timeout: 10000 });
  const steps = (await features(page)).length;
  await page.locator(`.body-row[data-body="${a}"]`).click({ button: 'right' });
  await page.locator('#body-context').getByRole('menuitem', { name: 'Remove', exact: true }).click();
  await accepted(page, steps + 1);
  await page.waitForFunction(() => !document.querySelector('#viewport').dataset.isolated, null, { timeout: 30000 });
  assert.deepEqual(await drawn(page), [b], 'B, hidden only by Isolate, is back');
  await page.locator('#undo').click();
  await accepted(page, steps);
  assert.deepEqual(await drawn(page), shownBefore);

  // 6. Show All Bodies ends Isolate and, as before, shows what the document hides (one Undo step).
  await page.locator(`.body-row[data-body="${a}"]`).click();
  await page.keyboard.press('Shift+I');
  await page.waitForFunction(() => document.querySelector('#viewport').dataset.isolated, null, { timeout: 10000 });
  await page.locator(`.body-row[data-body="${a}"]`).click({ button: 'right' });
  await page.locator('#body-context').getByRole('menuitem', { name: 'Show All Bodies', exact: true }).click();
  await page.waitForFunction(() => !document.querySelector('#viewport').dataset.isolated && !(JSON.parse(document.querySelector('#status').dataset.assembly || '{}').hiddenBodies ?? []).length, null, { timeout: 30000 });
  assert.deepEqual(await drawn(page), [a, b, c].sort());
  await page.locator('#undo').click();
  await page.waitForFunction(() => (JSON.parse(document.querySelector('#status').dataset.assembly || '{}').hiddenBodies ?? []).length === 1, null, { timeout: 30000 });
  assert.deepEqual(await drawn(page), shownBefore, 'Undo hides C again and does not bring Isolate back');
  assert.equal(await page.locator('#isolate-banner').isVisible(), false);
}

function near(actual, expected, message) {
  assert.ok(Math.abs(actual - expected) <= 1e-9, `${message}: ${actual} vs ${expected}`);
}
