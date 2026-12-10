// Extrude opens with nothing picked and lets the user pick what to extrude (Fusion's way), in one panel for sketch profiles and
// faces: E with nothing selected opens it empty (OK unavailable, a prompt), hovering highlights what a click would take, a click
// on a closed profile or a flat face continues the command, × clears the pick, Esc or another command closes it with nothing
// changed, and E in a sketch with several closed profiles lands in it. Real pointer and keyboard input only; state is read from
// the data-* hooks on #status, #viewport and #extrude-panel. Screenshots land in .cache/extrude-empty-<mode>-<name>.png.
import assert from 'node:assert/strict';
import { createProjector } from './projection.js';
import { planePoint } from '../src/frames.js';
import { expectTool, pickPlane, pointerTo } from './box-tool-browser.js';
import { originPlane } from './origin-pick.js';

const status = (page) => page.locator('#status');
const panel = (page) => page.locator('#extrude-panel');
const ready = (page) => page.waitForFunction(() => document.querySelector('#status').dataset.state === 'ready', null, { timeout: 60000 });
const features = async (page) => JSON.parse(await status(page).getAttribute('data-features') || '[]');
const dataset = (page, name) => page.locator('#viewport').evaluate((node, key) => node.dataset[key] ?? '', name);
const pickIs = (page, pick) => page.locator(`#extrude-panel[data-pick="${pick}"]`).waitFor({ state: 'visible', timeout: 15000 });
const chip = (page) => page.locator('#extrude-profile').innerText();
const waitChip = (page, text) => page.waitForFunction((value) => document.querySelector('#extrude-profile').textContent === value, text, { timeout: 10000 });
const waitVolume = (page, expected, tolerance) => page.waitForFunction(({ volume, tolerance: within }) => {
  const s = document.querySelector('#status');
  return s.dataset.state === 'ready' && Math.abs(Number(s.dataset.volume) - volume) <= within;
}, { volume: expected, tolerance }, { timeout: 30000 });
const at = async (page, p) => (await createProjector(page))(p);
const focusedId = (page) => page.evaluate(() => document.activeElement?.id ?? '');
async function sketchClick(page, uv) {
  const q = await at(page, planePoint('XY', ...uv));
  await page.keyboard.down('Alt');
  await page.mouse.move(q.x, q.y, { steps: 2 });
  await page.mouse.click(q.x, q.y);
  await page.keyboard.up('Alt');
}
async function rectangle(page, a, b) {
  await page.getByRole('button', { name: 'Rectangle', exact: true }).click();
  await sketchClick(page, a);
  await sketchClick(page, b);
}
// The profile under the 3D point, as the pointer finds it: its key and how strongly it is filled (0.34 = highlighted).
async function profileAt(page, p) {
  const q = await at(page, p);
  await page.mouse.move(q.x, q.y, { steps: 3 });
  const hit = await page.evaluate(({ x, y }) => { const e = document.elementFromPoint(x, y); return { key: e?.dataset?.profile ?? null, opacity: e ? getComputedStyle(e).fillOpacity : null }; }, q);
  return { ...hit, q };
}
async function emptyExtrude(page, open) {
  await open();
  await pickIs(page, 'none');
  assert.equal(await page.locator('#extrude-ok').isDisabled(), true, 'OK is unavailable until something is picked');
  assert.match(await page.locator('#extrude-prompt').innerText(), /closed sketch profile or a flat face/);
  assert.equal(await chip(page), 'Select');
  assert.equal(await page.locator('#extrude-distance').isVisible(), false, 'the fields appear with the pick');
  assert.match(await status(page).innerText(), /^Extrude · select a closed sketch profile or a flat face/);
}

export async function exerciseExtrudeEmpty(page, mode) {
  const shot = (name) => page.screenshot({ path: `.cache/extrude-empty-${mode}-${name}.png` });

  // ---- 1. E in a sketch with two closed profiles finishes it and lands in the open, empty Extrude ----------------------------
  await page.getByRole('button', { name: 'Create Sketch', exact: true }).click();
  await originPlane(page, 'XY').click();
  await page.locator('#sketch-panel[data-phase="draw"]').waitFor();
  await rectangle(page, [0, 0], [20, 10]);
  await rectangle(page, [30, 0], [50, 10]);
  await emptyExtrude(page, () => page.keyboard.press('e'));
  assert.equal(await dataset(page, 'sketchPhase'), '', 'the sketch was finished');
  assert.deepEqual((await features(page)).map((f) => f.type), ['sketch']);
  await page.mouse.move(8, 8);
  await shot('1-empty');
  console.log(`PASS ${mode}: E in a sketch with two closed profiles lands in the open, empty Extrude (OK unavailable, a prompt)`);

  // ---- 2. Hover highlights the profile a click would pick; the click continues as a profile Extrude ------------------------
  const first = await profileAt(page, [10, 5, 0]);
  assert.ok(first.key, 'a closed profile is under the pointer');
  assert.equal(first.opacity, '0.34', 'the profile under the pointer is highlighted');
  assert.equal(await dataset(page, 'preselect'), '', 'nothing behind the profile is pre-selected');
  await shot('2-hover-profile');
  await page.mouse.click(first.q.x, first.q.y);
  await pickIs(page, 'profiles');
  assert.equal(await dataset(page, 'sketchPhase'), 'extrude');
  await waitChip(page, '1 sketch profile');
  assert.equal(await page.locator('#extrude-ok').isDisabled(), false);
  assert.equal(await page.locator('#extrude-distance').isVisible(), true, 'the Distance row appears with the pick');
  assert.equal(await page.locator('#extrude-direction').isVisible(), true, 'and the option rows');
  assert.equal(await page.locator('#extrude-profile-clear').isVisible(), true, '× clears the pick');
  await ready(page);
  console.log(`PASS ${mode}: hover highlights a closed profile; a click on it continues as the profile Extrude`);

  // ---- 3. A click adds another profile of the sketch, a second click removes it; × clears the pick -------------------------
  const second = await profileAt(page, [40, 5, 0]);
  assert.ok(second.key && second.key !== first.key, 'the second rectangle is its own profile');
  await page.mouse.click(second.q.x, second.q.y);
  await waitChip(page, '2 sketch profiles');
  await ready(page);
  await page.mouse.click(second.q.x, second.q.y);
  await waitChip(page, '1 sketch profile');
  await ready(page);
  await page.locator('#extrude-profile-clear').click();
  await pickIs(page, 'none');
  assert.equal(await dataset(page, 'sketchPhase'), '', 'the profile Extrude was cancelled');
  assert.equal(await page.locator('#extrude-ok').isDisabled(), true);
  assert.equal((await features(page)).length, 1, 'clearing the pick changes nothing');
  console.log(`PASS ${mode}: inside the profile Extrude a click adds or removes a profile; × clears the pick and waits again`);

  // ---- 4. A typed distance and Enter add the extrusion to the timeline ----------------------------------------------------
  const again = await profileAt(page, [10, 5, 0]);
  await page.mouse.click(again.q.x, again.q.y);
  await pickIs(page, 'profiles');
  await ready(page);
  assert.equal(await focusedId(page), 'extrude-distance', 'the Distance is ready to type');
  await page.keyboard.type('15');
  await ready(page);
  await page.mouse.move(8, 8);
  await shot('3-profile-picked');
  await page.keyboard.press('Enter');
  await panel(page).waitFor({ state: 'hidden' });
  await ready(page);
  const made = (await features(page)).at(-1);
  assert.equal(made.type, 'profile-extrude');
  assert.equal(made.distance, 15);
  assert.deepEqual(made.profiles, [first.key]);
  await waitVolume(page, 20 * 10 * 15, 60);
  console.log(`PASS ${mode}: a click on a profile, a typed distance and Enter add the profile Extrude to the timeline`);

  // ---- 5. Esc with nothing picked closes it and changes nothing ---------------------------------------------------------------
  const count = (await features(page)).length;
  await emptyExtrude(page, () => page.keyboard.press('e'));
  await page.keyboard.press('Escape');
  await panel(page).waitFor({ state: 'hidden' });
  assert.equal((await features(page)).length, count, 'Esc leaves the timeline unchanged');
  assert.doesNotMatch(await status(page).innerText(), /^Extrude ·/, 'the prompt went with it');
  console.log(`PASS ${mode}: Esc with nothing picked closes Extrude and leaves the timeline unchanged`);

  // ---- 6. Starting another command while the empty Extrude is open cancels it quietly -----------------------------------------
  await emptyExtrude(page, () => page.getByRole('button', { name: 'Extrude', exact: true }).click());
  await page.locator('#tool-round').click();
  await page.locator('#round-panel').waitFor({ state: 'visible' });
  assert.equal(await panel(page).isHidden(), true, 'Extrude closed');
  assert.equal(await status(page).getAttribute('data-blocked'), null, 'nothing blocked the switch');
  assert.equal((await features(page)).length, count, 'nothing was committed');
  await page.keyboard.press('Escape');
  await page.locator('#round-panel').waitFor({ state: 'hidden' });
  console.log(`PASS ${mode}: starting another command while the empty Extrude is open cancels it quietly`);

  // ---- 7. A profile selected beforehand starts Extrude as before ----------------------------------------------------------------
  const other = await profileAt(page, [40, 5, 0]);
  await page.mouse.click(other.q.x, other.q.y);
  await page.waitForFunction(() => JSON.parse(document.querySelector('#viewport').dataset.profileSelection || 'null')?.keys?.length === 1);
  await page.keyboard.press('e');
  await pickIs(page, 'profiles');
  await waitChip(page, '1 sketch profile');
  await ready(page);
  await page.keyboard.press('Escape');
  await panel(page).waitFor({ state: 'hidden' });
  assert.equal((await features(page)).length, count);
  console.log(`PASS ${mode}: a profile selected beforehand starts the profile Extrude as before`);

  // ---- 8. From an empty Extrude, a click on a flat face continues as a face Extrude ----------------------------------------------
  await page.reload();
  await page.waitForSelector('#status[data-state="ready"]', { timeout: 120000 });
  // The reload offers the first part's work back (recovery copies); this part starts afresh.
  const discard = page.locator('#doc-banner').getByRole('button', { name: 'Discard', exact: true });
  await discard.waitFor({ state: 'visible', timeout: 10000 }).then(() => discard.click(), () => {});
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
  await waitVolume(page, 15000, 0.5);
  await page.getByRole('button', { name: 'Fit view' }).click();
  await page.mouse.move(8, 8);
  await ready(page);
  await emptyExtrude(page, () => page.keyboard.press('e'));
  const top = await at(page, [15, 10, 25]);
  await page.mouse.move(top.x - 3, top.y);
  await page.mouse.move(top.x, top.y);
  await page.waitForFunction(() => document.querySelector('#viewport').dataset.preselect === 'Body1 +z', null, { timeout: 10000 });
  await shot('4-hover-face');
  await page.mouse.click(top.x, top.y);
  await pickIs(page, 'faces');
  await waitChip(page, '1 face');
  assert.equal(JSON.parse(await status(page).getAttribute('data-extrude-draft')).type, 'extrude');
  await ready(page);
  await page.locator('#extrude-distance').fill('5');
  await ready(page);
  await page.mouse.move(8, 8);
  await shot('5-face-picked');
  await page.locator('#extrude-distance').press('Enter');
  await panel(page).waitFor({ state: 'hidden' });
  await waitVolume(page, 15000 + 600 * 5, 0.5);
  assert.equal((await features(page)).at(-1).type, 'extrude');
  console.log(`PASS ${mode}: from the empty Extrude a click on a flat face, a typed distance and Enter add a face Extrude`);

  // ---- 9. A face selected beforehand starts the face Extrude as before -----------------------------------------------------------
  const newTop = await at(page, [15, 10, 30]);
  await page.mouse.move(newTop.x - 3, newTop.y);
  await page.mouse.click(newTop.x, newTop.y);
  await page.waitForFunction(() => JSON.parse(document.querySelector('#viewport').dataset.selection || '[]').length === 1, null, { timeout: 10000 });
  await page.mouse.move(8, 8);
  await page.keyboard.press('e');
  await pickIs(page, 'faces');
  await waitChip(page, '1 face');
  // The distance is the one last committed (5 mm, step 8): remembered.js.
  assert.equal(await page.locator('#extrude-distance').inputValue(), '5');
  await page.keyboard.press('Escape');
  await panel(page).waitFor({ state: 'hidden' });
  assert.equal((await features(page)).length, 2);
  console.log(`PASS ${mode}: a face selected beforehand starts the face Extrude as before`);
}
