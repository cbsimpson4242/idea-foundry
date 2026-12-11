// Real pointer and keyboard coverage of sketch text (sketch-text-ui.js): place a text with the Text tool, edit it (double-click
// and the context menu), engrave it into a block with a profile Extrude Cut picked in one click, then change its string through
// Edit Sketch and see the cut follow. Volumes are checked against the exact ink area the Node side works out for the same sketch.
import assert from 'node:assert/strict';
import { createProjector } from './projection.js';
import { planePoint } from '../src/frames.js';
import { originPlane } from './origin-pick.js';
import { analyzeSketch } from '../src/sketch-profiles.js';

const draft = (page) => page.locator('#viewport').getAttribute('data-sketch-draft').then(JSON.parse);
const ready = (page) => page.waitForFunction(() => document.querySelector('#status').dataset.state === 'ready', null, { timeout: 60000 });
const volume = (page, v, t = 0.01) => page.waitForFunction(([v, t]) => Math.abs(Number(document.querySelector('#status').dataset.volume) - v) < t, [v, t], { timeout: 60000 })
  .catch(async (error) => { throw new Error(`volume ${await page.locator('#status').getAttribute('data-volume')} is not ${v}: ${error.message}`); });
const at = async (page, p) => (await createProjector(page))(planePoint('XY', ...p));
async function click(page, p, { alt = true, button = 'left' } = {}) { const q = await at(page, p); if (alt) await page.keyboard.down('Alt'); await page.mouse.click(q.x, q.y, { button }); if (alt) await page.keyboard.up('Alt'); }
async function typedPoint(page, u, v) { await page.getByLabel('Sketch local X', { exact: true }).fill(String(u)); await page.getByLabel('Sketch local Y', { exact: true }).fill(String(v)); await page.getByLabel('Sketch local Y', { exact: true }).press('Enter'); }
async function typedSize(page, a, b) { await page.locator('#sketch-size').fill(String(a)); await page.locator('#sketch-second').fill(String(b)); await page.locator('#sketch-size').press('Enter'); }
const tool = (page, name) => page.locator('#sketch-ribbon').getByRole('button', { name, exact: true }).click();
async function create(page) { await page.getByRole('button', { name: 'Create Sketch', exact: true }).click(); await originPlane(page, 'XY').click(); await page.locator('#sketch-panel[data-phase="draw"]').waitFor(); }
async function finish(page) { await page.getByRole('button', { name: 'Finish Sketch', exact: true }).click(); await page.waitForFunction(() => !document.querySelector('#viewport').dataset.sketchPhase); await ready(page); }
const textPanel = (page) => page.locator('#sketch-text-panel');
// The text's preview state (sketch-text-ui.js publishes it while the panel is open).
const previewOk = (page) => page.waitForFunction(() => JSON.parse(document.querySelector('#viewport').dataset.sketchText || '{}').ok === true, null, { timeout: 10000 });
// The exact area of a text's letters (its ink regions) and a point inside one of them, from the sketch as the page holds it.
function ink(sketch, id) {
  const regions = analyzeSketch(sketch).profiles.filter((p) => p.text === id && p.ink);
  assert.ok(regions.length, `text ${id} has letters`);
  return { area: regions.reduce((sum, p) => sum + p.area, 0), inside: regions[0].centroid, count: regions.length };
}

export async function exerciseSketchText(page, mode) {
  await page.reload(); await ready(page);
  // ---- A block to engrave: a 60 x 20 rectangle extruded 10 mm ----------------------------------------------------------------------
  await create(page);
  await tool(page, 'Rectangle'); await typedPoint(page, 0, 0); await typedSize(page, 60, 20);
  await finish(page);
  await click(page, [55, 15]);
  await page.getByRole('button', { name: 'Extrude', exact: true }).click();
  await page.locator('#extrude-panel').waitFor({ state: 'visible' });
  await page.getByLabel('Extrude Distance', { exact: true }).fill('10'); await ready(page);
  await page.locator('#extrude-ok').click(); await page.locator('#extrude-panel').waitFor({ state: 'hidden' }); await ready(page);
  await volume(page, 12000, 1e-6);

  // ---- Place a text: Text tool, click, type in the panel (live preview), OK -------------------------------------------------------
  await create(page);
  await tool(page, 'Text');
  // The anchor typed as Local X / Y (Enter point), as any first click can be.
  await typedPoint(page, 6, 6);
  await textPanel(page).waitFor({ state: 'visible' });
  assert.equal(await page.locator('#sketch-panel').isHidden(), true, 'the Text panel stands in for the sketch palette');
  assert.equal(await page.evaluate(() => document.activeElement?.id), 'sketch-text-string', 'the text box has the focus');
  await page.keyboard.type('AB8');
  await page.getByLabel('Text height', { exact: true }).fill('12 / 2');
  await previewOk(page);
  // A character the bundled font lacks is refused by name, and OK waits.
  await page.getByLabel('Text string', { exact: true }).fill('AB8\u0915');
  await page.waitForFunction(() => /has no "\u0915"/.test(document.querySelector('#sketch-text-error').textContent));
  assert.equal(await page.locator('#sketch-text-ok').isDisabled(), true, 'a missing character disables OK');
  // B612 Mono has no bold: the box is not offered.
  await page.getByLabel('Font', { exact: true }).selectOption('B612 Mono');
  assert.equal(await page.locator('#sketch-text-bold').isDisabled(), true, 'no bold for a family without it');
  await page.getByLabel('Font', { exact: true }).selectOption('Cantarell');
  await page.getByLabel('Text string', { exact: true }).fill('AB8');
  await previewOk(page);
  await page.locator('#sketch-text-ok').click();
  await textPanel(page).waitFor({ state: 'hidden' });
  let s = await draft(page);
  let text = s.entities.find((e) => e.kind === 'text');
  assert.ok(text, 'the sketch holds a text entity');
  assert.deepEqual({ text: text.text, font: text.font, height: text.height }, { text: 'AB8', font: 'Cantarell', height: 6 });
  assert.equal(s.expressions?.[`text.${text.id}.height`], '12 / 2', 'the height keeps its expression');
  const baseline = s.entities.find((e) => e.id === text.line);
  assert.ok(baseline?.construction, 'the text has a construction baseline');
  const anchor = s.points.find((p) => p.id === baseline.a);
  assert.deepEqual([anchor.u, anchor.v], [6, 6], 'the anchor is the point entered');
  // A, B and 8 have five ink regions less their holes: A (1 hole), B (2), 8 (2) -> 3 ink regions and 5 counters.
  const placed = ink(s, text.id);
  assert.equal(placed.count, 3, 'one ink region per letter');
  console.log(`PASS ${mode}: text placed with the Text tool, height from an expression, missing characters refused`);

  // ---- Edit it: a double-click on the text reopens the panel; the string changes in one draft step -----------------------------------
  await tool(page, 'Select');
  const letter = await at(page, placed.inside);
  await page.mouse.click(letter.x, letter.y); await page.mouse.click(letter.x, letter.y);
  await textPanel(page).waitFor({ state: 'visible' });
  assert.equal(await page.getByLabel('Text string', { exact: true }).inputValue(), 'AB8', 'the panel shows the text');
  assert.equal(await page.getByLabel('Text height', { exact: true }).inputValue(), '12 / 2', 'and its height expression');
  await page.getByLabel('Text string', { exact: true }).fill('AB8 Q');
  await previewOk(page);
  await page.getByLabel('Text string', { exact: true }).press('Control+Enter');
  await textPanel(page).waitFor({ state: 'hidden' });
  s = await draft(page); text = s.entities.find((e) => e.kind === 'text');
  assert.equal(text.text, 'AB8 Q', 'Ctrl+Enter applied the edit');
  // Esc in the panel leaves the text as it was.
  await click(page, placed.inside, { button: 'right', alt: false });
  await page.locator('#sketch-text-menu').getByRole('menuitem', { name: 'Edit Text', exact: true }).click();
  await textPanel(page).waitFor({ state: 'visible' });
  await page.getByLabel('Text string', { exact: true }).fill('nothing kept');
  await page.getByLabel('Text string', { exact: true }).press('Escape');
  await textPanel(page).waitFor({ state: 'hidden' });
  s = await draft(page);
  assert.equal(s.entities.find((e) => e.kind === 'text').text, 'AB8 Q', 'Esc cancels the edit');
  // Draft Undo takes back the edit in one step.
  await page.getByRole('button', { name: 'Draft Undo', exact: true }).click();
  s = await draft(page);
  assert.equal(s.entities.find((e) => e.kind === 'text').text, 'AB8', 'one draft step per edit');
  // Constraint tools take a selected text as its baseline: Fix holds its anchor and direction.
  await page.mouse.click(letter.x, letter.y);
  assert.equal(await page.locator('#sketch-selection').innerText(), `Selected: ${text.id}`, 'a click selects the text');
  await page.locator('#sketch-ribbon button.sk-icon[data-constraint="fix"]').click();
  s = await draft(page);
  assert.ok(s.constraints.some((c) => c.type === 'fix' && c.entity === text.line), 'Fix on the text fixes its baseline');
  await finish(page);
  console.log(`PASS ${mode}: text edited by double-click and by its context menu; Esc and Draft Undo`);

  // ---- Engrave: one click on a letter picks the whole text; Extrude Cut 2 mm --------------------------------------------------------
  const sketches = JSON.parse(await page.locator('#status').getAttribute('data-features')).length;
  assert.ok(sketches >= 3);
  await click(page, placed.inside, { alt: false });
  const picked = JSON.parse(await page.locator('#viewport').getAttribute('data-profile-selection'));
  assert.deepEqual(picked.keys, [`text:${text.id}`], 'a click on a letter picks the whole text');
  await page.getByRole('button', { name: 'Extrude', exact: true }).click();
  await page.locator('#extrude-panel').waitFor({ state: 'visible' });
  await page.getByLabel('Extrude Distance', { exact: true }).fill('2');
  await page.getByLabel('Extrude Operation', { exact: true }).selectOption('cut'); await ready(page);
  await page.locator('#extrude-ok').click(); await page.locator('#extrude-panel').waitFor({ state: 'hidden' }); await ready(page);
  await volume(page, 12000 - 2 * placed.area, 1e-4);
  console.log(`PASS ${mode}: "AB8" engraved 2 mm: volume ${12000 - 2 * placed.area}`);

  // ---- Change the string through Edit Sketch: the cut follows -------------------------------------------------------------------------
  await page.getByRole('button', { name: 'Edit Sketch 2', exact: true }).click();
  await page.locator('#sketch-panel[data-phase="draw"]').waitFor();
  await tool(page, 'Select');
  // The view squares onto the sketch again: aim at the letter where it is now.
  const again = await at(page, placed.inside);
  await page.mouse.click(again.x, again.y); await page.mouse.click(again.x, again.y);
  await textPanel(page).waitFor({ state: 'visible' });
  await page.getByLabel('Text string', { exact: true }).fill('HOLA');
  await previewOk(page);
  await page.locator('#sketch-text-ok').click();
  await textPanel(page).waitFor({ state: 'hidden' });
  s = await draft(page);
  const changed = ink(s, text.id);
  await finish(page);
  await volume(page, 12000 - 2 * changed.area, 1e-4);
  assert.ok(Math.abs(changed.area - placed.area) > 1, 'the new string has another ink area');
  await page.screenshot({ path: `.cache/${mode}-sketch-text.png` });
  // A double-click on a letter of the finished sketch opens it with the Text panel on that text; Esc, then Cancel Sketch.
  const finished = await at(page, changed.inside);
  await page.mouse.click(finished.x, finished.y); await page.mouse.click(finished.x, finished.y);
  await textPanel(page).waitFor({ state: 'visible' });
  assert.equal(await page.getByLabel('Text string', { exact: true }).inputValue(), 'HOLA');
  await page.getByLabel('Text string', { exact: true }).press('Escape');
  await textPanel(page).waitFor({ state: 'hidden' });
  await page.getByRole('button', { name: 'Cancel Sketch', exact: true }).click();
  await page.waitForFunction(() => !document.querySelector('#viewport').dataset.sketchPhase); await ready(page);
  await volume(page, 12000 - 2 * changed.area, 1e-4);
  console.log(`PASS ${mode}: string changed to "HOLA" through Edit Sketch; the engraving follows (volume ${12000 - 2 * changed.area}); a double-click reopens it`);
}
