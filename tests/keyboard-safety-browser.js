import assert from 'node:assert/strict';
import { createProjector } from './projection.js';
import { planePoint } from '../src/frames.js';
import { startToEdit } from './box-tool-browser.js';
import { originPlane } from './origin-pick.js';

// Stray Esc and Enter presses must not discard or commit work: Esc never leaves a sketch, Cancel Sketch asks before it
// discards changes, an open dialog owns its keys, Enter on a Tab-reached panel button presses that button, focus goes to the
// viewport after a command ends, and the view keys work inside a sketch. Real keys and the real mouse only.
const status = (page) => page.locator('#status');
const features = (page) => status(page).getAttribute('data-features').then((v) => JSON.parse(v || '[]'));
const draft = (page) => page.locator('#viewport').getAttribute('data-sketch-draft').then((v) => (v ? JSON.parse(v) : null));
const phase = (page) => page.locator('#viewport').getAttribute('data-sketch-phase').then((v) => v || '');
const tool = (page) => page.locator('#viewport').getAttribute('data-sketch-tool');
const ready = (page) => page.waitForFunction(() => document.querySelector('#status').dataset.state === 'ready', null, { timeout: 30000 });
const focused = (page) => page.evaluate(() => document.activeElement?.id || document.activeElement?.tagName || '');
const discard = (page) => page.locator('#sketch-discard');
const left = (page) => page.waitForFunction(() => !document.querySelector('#viewport').dataset.sketchPhase, null, { timeout: 30000 });
async function click(page, plane, p) {
  const q = (await createProjector(page))(planePoint(plane, ...p));
  await page.keyboard.down('Alt'); await page.mouse.click(q.x, q.y); await page.keyboard.up('Alt');
}
async function create(page, plane = 'XY') {
  await page.getByRole('button', { name: 'Create Sketch', exact: true }).click();
  await originPlane(page, plane).click();
  await page.locator('#sketch-panel[data-phase="draw"]').waitFor();
}
async function rectangle(page, a, b) {
  await page.getByRole('button', { name: 'Rectangle', exact: true }).click();
  await click(page, 'XY', a); await click(page, 'XY', b);
}
async function finish(page) { await page.locator('#sketch-finish').click(); await left(page); await ready(page); }
const lookingAlong = (page, want) => page.waitForFunction((expected) => {
  const [position, target] = JSON.parse(document.querySelector('#viewport canvas').dataset.camera);
  const d = position.map((v, i) => v - target[i]);
  const n = Math.hypot(...d);
  return d.every((v, i) => Math.abs(v / n - expected[i]) < 1e-4);
}, want, { timeout: 10000 });

export async function exerciseSketchEscape(page, mode) {
  await page.reload(); await ready(page);
  await create(page);
  await rectangle(page, [0, 0], [20, 10]);
  const drawn = await draft(page);
  assert.equal(drawn.entities.length, 4);
  assert.ok(await page.locator('.sk-entity.selected').count() > 0, 'the rectangle just drawn is selected');
  // Esc ends the tool, then clears the selection; after that it only says how to leave.
  await page.keyboard.press('Escape');
  assert.equal(await tool(page), 'select', 'the first Esc ends the Rectangle tool');
  assert.ok(await page.locator('.sk-entity.selected').count() > 0, 'switching to Select keeps the selection');
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('.sk-entity.selected').count(), 0, 'the next Esc clears the selection');
  for (let i = 0; i < 4; i++) await page.keyboard.press('Escape');
  assert.equal(await phase(page), 'draw', 'repeated Esc never leaves the sketch');
  assert.deepEqual(await draft(page), drawn, 'the geometry is intact');
  assert.match(await status(page).innerText(), /Finish Sketch or Cancel Sketch/);
  assert.equal((await features(page)).length, 0, 'nothing was committed either');

  // Solid shortcuts do not start a second command from a sketch; the view keys and the radial menu key work. (E is the
  // exception, as in Fusion: it finishes the sketch into Extrude, which sketch-typed-browser.js covers.)
  await page.keyboard.press('q');
  assert.equal(await page.locator('#modify-panel').isVisible(), false, 'Q does not start Press Pull inside a sketch');
  await page.keyboard.press('f');
  assert.equal(await page.locator('#round-panel').isVisible(), false, 'F does not start Fillet inside a sketch');
  assert.equal(await page.locator('#extrude-panel').isVisible(), false, 'nor Extrude');
  assert.equal(await phase(page), 'draw');
  await page.keyboard.press('Numpad1');
  await lookingAlong(page, [0, -1, 0]);
  assert.equal(await phase(page), 'draw', 'a numpad view key changes the view and keeps the sketch');
  await page.keyboard.press('Numpad7');
  await lookingAlong(page, [0, 0, 1]);
  // The radial root has no box of its own (its items are placed absolutely): read `hidden`, as command-access does.
  const radialOpen = () => page.evaluate(() => !document.querySelector('#radial-menu').hidden);
  await page.keyboard.press('Backquote');
  assert.equal(await radialOpen(), true, 'the radial menu key works in a sketch');
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => document.querySelector('#radial-menu').hidden, null, { timeout: 10000 });
  assert.deepEqual(await draft(page), drawn, 'closing the radial menu leaves the sketch as it was');

  // Cancel Sketch on a changed sketch asks; Esc and Enter keep sketching, Discard discards.
  await page.locator('#sketch-cancel').click();
  await discard(page).waitFor({ state: 'visible' });
  assert.equal(await focused(page), 'sketch-discard-keep', 'Keep Sketching has the focus');
  assert.match(await discard(page).innerText(), /Discard the changes to this sketch\?/);
  await page.keyboard.press('Escape');
  await discard(page).waitFor({ state: 'hidden' });
  assert.equal(await phase(page), 'draw', 'Esc in the question keeps sketching');
  assert.deepEqual(await draft(page), drawn);
  await page.locator('#sketch-cancel').click();
  await discard(page).waitFor({ state: 'visible' });
  await page.keyboard.press('Enter');
  await discard(page).waitFor({ state: 'hidden' });
  assert.equal(await phase(page), 'draw', 'Enter in the question keeps sketching, not Discard');
  assert.deepEqual(await draft(page), drawn);
  await page.locator('#sketch-cancel').click();
  await page.getByRole('button', { name: 'Keep Sketching', exact: true }).click();
  await discard(page).waitFor({ state: 'hidden' });
  assert.equal(await phase(page), 'draw', 'Keep Sketching keeps sketching');
  await page.locator('#sketch-cancel').click();
  await page.getByRole('button', { name: 'Discard', exact: true }).click();
  await left(page); await ready(page);
  assert.equal((await features(page)).length, 0, 'Discard discards the sketch');
  assert.equal(await focused(page), 'viewport', 'the keys go back to the viewport');

  // An unchanged sketch cancels at once: a new one, and a finished one reopened and left as it was.
  await create(page);
  await page.locator('#sketch-cancel').click();
  await left(page);
  assert.equal(await discard(page).isVisible(), false, 'an empty sketch cancels without asking');
  await create(page);
  await rectangle(page, [0, 0], [20, 10]);
  await finish(page);
  const finished = (await features(page))[0];
  await page.locator('.timeline-feature').first().dblclick();
  await page.locator('#sketch-panel[data-phase="draw"]').waitFor();
  await page.locator('#sketch-cancel').click();
  await left(page);
  assert.equal(await discard(page).isVisible(), false, 'a reopened sketch left as it was cancels without asking');
  // A reopened sketch that was edited asks, also through the sketch panel's own Cancel when the ribbon is hidden.
  await page.locator('.timeline-feature').first().dblclick();
  await page.locator('#sketch-panel[data-phase="draw"]').waitFor();
  await rectangle(page, [30, 0], [40, 10]);
  await page.keyboard.press('Control+F1');
  await page.locator('#sketch-panel-cancel').waitFor({ state: 'visible' });
  await page.locator('#sketch-panel-cancel').click();
  await discard(page).waitFor({ state: 'visible' });
  await page.locator('#sketch-discard-ok').click();
  await left(page); await ready(page);
  assert.deepEqual((await features(page))[0], finished, 'discarding the edit keeps the sketch as it was');
  await page.keyboard.press('Control+F1');
  await page.locator('#ribbon').waitFor({ state: 'visible' });
  console.log(`PASS ${mode}: Esc never leaves a sketch, Cancel Sketch asks before discarding changes, view and radial keys work in a sketch`);
}

export async function exerciseDialogKeys(page, mode) {
  await page.reload(); await ready(page);
  await create(page);
  await rectangle(page, [0, 0], [20, 10]);
  await page.keyboard.press('Escape');
  const drawn = await draft(page);
  // Esc in the project-name dialog closes the dialog only.
  await page.locator('.doc-tab').dblclick();
  await page.locator('#project-dialog').waitFor({ state: 'visible' });
  await page.keyboard.press('Escape');
  await page.locator('#project-dialog').waitFor({ state: 'hidden' });
  assert.equal(await phase(page), 'draw', 'Esc in the dialog does not touch the sketch');
  assert.deepEqual(await draft(page), drawn);
  // Enter in it renames the project and does not finish the sketch.
  await page.locator('.doc-tab').dblclick();
  await page.locator('#project-dialog').waitFor({ state: 'visible' });
  await page.locator('#project-dialog-name').fill('Keyboard Safety');
  await page.keyboard.press('Enter');
  await page.locator('#project-dialog').waitFor({ state: 'hidden' });
  await page.waitForFunction(() => document.querySelector('.doc-tab').textContent.includes('Keyboard Safety'), null, { timeout: 10000 });
  assert.equal(await phase(page), 'draw', 'Enter in the dialog does not finish the sketch');
  assert.deepEqual(await draft(page), drawn);
  assert.equal((await features(page)).length, 0);
  // Keys typed in the Cancel Sketch question reach only it: Delete there removes nothing from the sketch.
  await page.locator('#sketch-cancel').click();
  await discard(page).waitFor({ state: 'visible' });
  await page.keyboard.press('Delete');
  await page.keyboard.press('l');
  await page.keyboard.press('Escape');
  await discard(page).waitFor({ state: 'hidden' });
  assert.deepEqual(await draft(page), drawn, 'keys in the question did not reach the sketch');
  assert.equal(await tool(page), 'select');
  console.log(`PASS ${mode}: Enter and Esc in the project-name dialog and the Cancel Sketch question change only the dialog`);
}

export async function exerciseCommandEndKeys(page, mode) {
  await page.reload(); await ready(page);
  // A finished sketch gives the timeline a tile that must not take the keys after the next command ends.
  await create(page);
  await rectangle(page, [-40, -40], [-30, -30]);
  await finish(page);
  assert.equal(await focused(page), 'viewport', 'after Finish Sketch the keys go to the viewport');
  const idle = () => page.waitForFunction(() => document.querySelector('#status').dataset.editing === 'false' && document.querySelector('#status').dataset.tool === 'idle' && document.querySelector('#status').dataset.state === 'ready', null, { timeout: 30000 });
  // OK by Enter commits a Box and hands the keys to the viewport.
  await startToEdit(page);
  await page.keyboard.press('Enter');
  await idle();
  assert.equal((await features(page)).length, 2);
  assert.equal(await focused(page), 'viewport', 'after OK the keys go to the viewport');

  // Enter on the panel's Cancel button, reached with Tab, cancels rather than commits.
  await startToEdit(page, { a: [40, 0], b: [60, 20] });
  await page.locator('#box-ok').focus();
  await page.keyboard.press('Tab');
  assert.equal(await focused(page), 'box-cancel', 'Tab from OK reaches Cancel');
  await page.keyboard.press('Enter');
  await page.locator('#box-panel').waitFor({ state: 'hidden' });
  await idle();
  assert.equal((await features(page)).length, 2, 'Enter on Cancel cancelled the Box');
  assert.equal(await focused(page), 'viewport');

  // After Esc cancels a Solid command, Space opens the command palette (focus is not on a timeline tile).
  await startToEdit(page, { a: [40, 0], b: [60, 20] });
  await page.keyboard.press('Escape');
  await page.locator('#box-panel').waitFor({ state: 'hidden' });
  await idle();
  assert.equal((await features(page)).length, 2, 'Esc cancelled the Box');
  assert.equal(await focused(page), 'viewport', 'the keys go back to the viewport, not to the timeline');
  await page.keyboard.press(' ');
  await page.locator('#command-palette').waitFor({ state: 'visible' });
  await page.keyboard.press('Escape');
  await page.locator('#command-palette').waitFor({ state: 'hidden' });
  assert.equal((await features(page)).length, 2, 'no key acted on a timeline step');
  console.log(`PASS ${mode}: Enter on a Tab-reached Cancel cancels, focus goes to the viewport after OK and Esc, Space then opens the palette`);
}

export async function exerciseKeyboardSafety(page, mode) {
  await exerciseSketchEscape(page, mode);
  await exerciseDialogKeys(page, mode);
  await exerciseCommandEndKeys(page, mode);
}
