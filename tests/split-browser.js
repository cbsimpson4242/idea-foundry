import assert from 'node:assert/strict';
import { startToEdit, field, pointerTo, pickPlane, expectTool } from './box-tool-browser.js';
import { createProjector } from './projection.js';
import { originPlane } from './origin-pick.js';

// Real pointer and keyboard actions against the real CAD worker, as in the Shell suite.
const read = async (page, key) => JSON.parse(await page.locator('#status').getAttribute(`data-${key}`) ?? 'null');
const ready = (page) => page.waitForSelector('#status[data-state="ready"]', { timeout: 30000 });
const accepted = (page, count) => page.waitForFunction((n) => {
  const s = document.querySelector('#status');
  return s.dataset.state === 'ready' && !s.dataset.splitting && JSON.parse(s.dataset.features ?? '[]').length === n;
}, count, { timeout: 30000 });
const bodies = (page, count) => page.waitForFunction((n) => { const s = document.querySelector('#status'); return s.dataset.state === 'ready' && Number(s.dataset.bodies) === n; }, count, { timeout: 30000 });
const volume = (page, want) => page.waitForFunction((v) => Math.abs(Number(document.querySelector('#status').dataset.volume) - v) < 0.05, want, { timeout: 30000 });
// A valid split preview is on screen: the OCCT preview is shown and holds exactly these bodies (id, volume).
const preview = (page, expected) => page.waitForFunction((want) => {
  const s = document.querySelector('#status');
  if (s.dataset.state !== 'ready' || s.dataset.splitPreviewShown !== 'true') return false;
  const got = JSON.parse(s.dataset.previewBodyVolumes ?? '[]');
  return got.length === want.length && want.every(([id, volume], index) => got[index][0] === id && Math.abs(got[index][1] - volume) < 0.05);
}, expected, { timeout: 30000 });
const refused = (page, pattern) => page.waitForFunction((source) => {
  const s = document.querySelector('#status');
  return s.dataset.state === 'error' && new RegExp(source).test(document.querySelector('#split-note').textContent);
}, pattern, { timeout: 30000 });
const clickWorld = async (page, point) => { const at = (await createProjector(page))(point); await page.mouse.click(at.x, at.y); };
const moveWorld = async (page, point) => { const at = (await createProjector(page))(point); await page.mouse.move(at.x, at.y); };
const fit = async (page) => { await page.getByRole('button', { name: 'Fit view', exact: true }).click(); await page.mouse.move(8, 8); };
// The origin patches are sized with the camera distance while a plane is wanted (0.15 of it): far enough out they stand clear of the body.
const zoomOut = async (page) => {
  for (let step = 0; step < 20; step++) {
    const [position, target] = JSON.parse(await page.locator('canvas').getAttribute('data-camera'));
    if (Math.hypot(...position.map((value, axis) => value - target[axis])) > 320) return;
    await page.mouse.move(700, 450); await page.mouse.wheel(0, 400); await page.waitForTimeout(120);
  }
  throw new Error('could not zoom out');
};
const draft = (page) => read(page, 'split-draft');
const field_ = (page) => page.locator('#status').getAttribute('data-split-field');
const openSplit = async (page) => { await page.locator('#tool-split').click(); await page.locator('#split-panel').waitFor({ state: 'visible' }); };
const planeRow = (page, name) => originPlane(page, name).click();
const modifyMenu = async (page) => { await page.getByRole('button', { name: /^MODIFY/ }).click(); await page.locator('#modify-menu-split').click(); };
const makeBox = async (page, a, b, height) => {
  await startToEdit(page, { a, b });
  await field(page, 'Height').fill(String(height));
  await page.keyboard.press('Enter');
};
const blur = (page) => page.getByRole('heading', { name: 'Idea Foundry 3.0', exact: true }).click();

export async function exerciseSplit(page) {
  assert.equal(await page.locator('#tool-split').isDisabled(), true, 'nothing to split in an empty document');
  assert.equal(await page.locator('#modify-menu-split').isDisabled(), true);
  await makeBox(page, [-20, -15], [20, 15], 20);
  await accepted(page, 1); await volume(page, 24000);
  await fit(page);
  assert.equal(await page.locator('#tool-split').isEnabled(), true);
  await zoomOut(page);

  // Two explicit pick stages: Body to Split, then Splitting Tool, each reachable by its field.
  await openSplit(page);
  assert.equal(await page.locator('#split-ok').isDisabled(), true);
  assert.equal(await field_(page), 'body');
  await page.locator('#split-tool').click(); assert.equal(await field_(page), 'tool');
  await page.locator('#split-body').click(); assert.equal(await field_(page), 'body');
  await clickWorld(page, [0, 0, 20]);
  assert.equal(await page.locator('#split-body').textContent(), 'Body1');
  assert.equal(await field_(page), 'tool', 'choosing the body advances to the splitting tool');
  assert.equal(await page.locator('#split-ok').isDisabled(), true, 'a tool is still needed');

  // An origin plane from the Browser: two equal exact solids, original id first, one provisional step.
  await planeRow(page, 'XZ');
  await preview(page, [['f1', 12000], ['f1.2', 12000]]);
  assert.deepEqual((await draft(page)).tool, { kind: 'plane', ref: { origin: 'XZ' } });
  assert.equal((await read(page, 'features')).length, 1, 'a preview is not a history step');
  assert.equal(await page.locator('#split-tool').textContent(), 'XZ plane');
  assert.equal(await page.locator('#split-extend').isDisabled(), true, 'a plane always extends');
  assert.equal(await page.locator('#split-angle-row').isHidden(), true);
  // An origin plane on the canvas replaces it (the pointer's nearest origin patch), and the Browser row of another plane too.
  await planeRow(page, 'YZ');
  await preview(page, [['f1', 12000], ['f1.2', 12000]]);
  assert.deepEqual((await draft(page)).tool.ref, { origin: 'YZ' });
  await moveWorld(page, [42, 0, 42]);
  await page.waitForFunction(() => document.querySelector('#status').dataset.splitHover === 'origin XZ');
  await clickWorld(page, [42, 0, 42]);
  await preview(page, [['f1', 12000], ['f1.2', 12000]]);
  assert.deepEqual((await draft(page)).tool.ref, { origin: 'XZ' }, 'a canvas click on the XZ origin patch');

  // An axis alone is ambiguous: the angle row appears, and the angle changes the plane.
  await moveWorld(page, [0, 0, 52]);
  await page.waitForFunction(() => document.querySelector('#status').dataset.splitHover === 'axis z');
  await clickWorld(page, [0, 0, 52]);
  await page.locator('#split-angle-row').waitFor({ state: 'visible' });
  assert.deepEqual((await draft(page)).tool.axis, { axis: 'z' });
  await preview(page, [['f1', 12000], ['f1.2', 12000]]);
  await page.locator('#split-angle').fill('45'); await preview(page, [['f1', 12000], ['f1.2', 12000]]);
  assert.equal((await draft(page)).tool.angle, 45);
  await page.locator('#split-angle').fill('');
  await page.waitForFunction(() => document.querySelector('#split-ok').disabled);
  assert.equal(await page.locator('#split-angle').getAttribute('aria-invalid'), 'true');
  await page.locator('#split-angle').fill('0'); await preview(page, [['f1', 12000], ['f1.2', 12000]]);

  // Keyboard commit is one Undo step and the pieces are independent bodies.
  await planeRow(page, 'XZ'); await preview(page, [['f1', 12000], ['f1.2', 12000]]);
  await blur(page); await page.keyboard.press('Enter');
  await accepted(page, 2); await bodies(page, 2); await volume(page, 24000);
  assert.equal((await read(page, 'features'))[1].type, 'split');
  assert.equal(await page.locator('.body-row').count(), 2);
  assert.match(await page.locator('.timeline-feature').nth(1).getAttribute('aria-label') ?? await page.locator('.timeline-feature').nth(1).textContent(), /Split/);
  await page.locator('#undo').click(); await accepted(page, 1); await bodies(page, 1);
  await page.locator('#redo').click(); await accepted(page, 2); await bodies(page, 2);

  // Re-edit rebuilds the model before the split; Cancel leaves the accepted split alone.
  await page.locator('.timeline-feature').nth(1).dblclick();
  await page.locator('#split-panel').waitFor({ state: 'visible' });
  assert.equal(await page.locator('#split-body').textContent(), 'Body1');
  assert.equal(await page.locator('#split-tool').textContent(), 'XZ plane');
  await planeRow(page, 'YZ'); await preview(page, [['f1', 12000], ['f1.2', 12000]]);
  await page.locator('#split-cancel').click(); await accepted(page, 2);
  assert.deepEqual((await read(page, 'features'))[1].tool.ref, { origin: 'XZ' });
  await page.locator('.timeline-feature').nth(1).dblclick();
  await planeRow(page, 'YZ'); await preview(page, [['f1', 12000], ['f1.2', 12000]]);
  await page.locator('#split-ok').click(); await accepted(page, 2);
  assert.deepEqual((await read(page, 'features'))[1].tool.ref, { origin: 'YZ' });
  // Rollback, suppression and deletion work like any other step.
  await page.locator('#timeline-back').click(); await bodies(page, 1);
  await page.locator('#timeline-end').click(); await bodies(page, 2);
  await page.locator('.timeline-feature').nth(1).click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Suppress', exact: true }).click(); await bodies(page, 1);
  await page.locator('.timeline-feature').nth(1).click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Unsuppress', exact: true }).click(); await bodies(page, 2);
  // Upstream edits regenerate the split: the pieces follow the new height.
  await page.locator('.timeline-feature').nth(0).dblclick(); await field(page, 'Height').fill('30'); await page.keyboard.press('Enter');
  await accepted(page, 2); await volume(page, 36000); await bodies(page, 2);
  await page.locator('#undo').click(); await volume(page, 24000);
  await page.locator('.timeline-feature').nth(1).click({ button: 'right' });
  await page.getByRole('menuitem', { name: /^Delete/ }).click(); await page.locator('#timeline-delete-choices button').click();
  await accepted(page, 1); await bodies(page, 1); await volume(page, 24000);
}

export async function exerciseSplitRefusals(page) {
  await makeBox(page, [-20, -15], [20, 15], 20);
  await accepted(page, 1); await fit(page);
  // A preselected body fills the first field (Modify menu entry too).
  await page.locator('.body-row').click();
  await modifyMenu(page);
  await page.locator('#split-panel').waitFor({ state: 'visible' });
  assert.equal(await page.locator('#split-body').textContent(), 'Body1');
  assert.equal(await field_(page), 'tool');
  // A plane that only touches the body is refused with a clear reason; the model and the open command are untouched.
  await planeRow(page, 'XY');
  await refused(page, 'does not divide the body');
  assert.equal((await read(page, 'features')).length, 1);
  await page.locator('#split-ok').click();
  await refused(page, 'does not divide the body');
  assert.equal(await page.locator('#split-panel').isVisible(), true, 'a refused split keeps the command open');
  assert.equal((await read(page, 'features')).length, 1);
  // The same command recovers by picking a plane that does cross the body.
  await planeRow(page, 'YZ'); await preview(page, [['f1', 12000], ['f1.2', 12000]]);
  // Escape discards everything: no step, no body, command closed.
  await page.keyboard.press('Escape');
  await accepted(page, 1); await bodies(page, 1); await volume(page, 24000);
  assert.equal(await page.locator('#split-panel').isHidden(), true);
  assert.equal(await page.locator('#status').getAttribute('data-split-draft'), null);
  // A pick made while a preview is still being computed, and a cancel straight after, never leaves a late split behind.
  await openSplit(page); await clickWorld(page, [0, 0, 20]);
  await planeRow(page, 'XZ'); await page.keyboard.press('Escape');
  await ready(page); await page.waitForTimeout(300);
  await accepted(page, 1); await bodies(page, 1);
  assert.equal(await page.locator('#split-panel').isHidden(), true);
  // OK straight after a pick commits exactly the last pick.
  await openSplit(page); await clickWorld(page, [0, 0, 20]);
  await planeRow(page, 'XZ'); await planeRow(page, 'YZ'); await page.locator('#split-ok').click();
  await accepted(page, 2); await bodies(page, 2);
  assert.deepEqual((await read(page, 'features'))[1].tool.ref, { origin: 'YZ' });
  assert.equal(await page.locator('#split-panel').isHidden(), true);
  // The first piece can be split again: ids keep counting without reuse.
  await openSplit(page);
  await page.locator('.body-row').first().click();
  await planeRow(page, 'XZ'); await page.locator('#split-ok').click();
  await accepted(page, 3); await bodies(page, 3);
  await page.waitForFunction(() => [...document.querySelectorAll('.body-row')].length === 3);
  assert.equal((await read(page, 'features'))[2].body, 'f1');
}

export async function exerciseSplitConstruction(page) {
  await makeBox(page, [-20, -15], [20, 15], 20);
  await accepted(page, 1); await fit(page);
  // A construction plane: Offset Plane 8 mm from XY, then used as the splitting tool from the Browser.
  await page.locator('#tool-plane').click();
  await planeRow(page, 'XY');
  await page.locator('#plane-value').fill('8');
  await page.locator('#plane-ok').click(); await accepted(page, 2);
  await page.locator('.body-row').click();
  await openSplit(page);
  await page.locator('.cplane-row .plane-row').click();
  await preview(page, [['f1', 9600], ['f1.2', 14400]]);
  assert.deepEqual((await draft(page)).tool, { kind: 'plane', ref: { construction: 'f2' } });
  assert.equal(await page.locator('#split-tool').textContent(), 'Plane 1');
  await page.locator('#split-ok').click(); await accepted(page, 3); await bodies(page, 2);
  // Editing the plane regenerates the split.
  await page.locator('.timeline-feature').nth(1).dblclick();
  await page.locator('#plane-value').fill('15'); await page.keyboard.press('Enter'); await accepted(page, 3);
  await bodies(page, 2);
  const [first] = (await read(page, 'preview-bodies')) ?? [];
  assert.equal(first, undefined);
  // Deleting the plane offers the dependent split.
  await page.locator('.timeline-feature').nth(1).click({ button: 'right' });
  await page.getByRole('menuitem', { name: /^Delete/ }).click();
  assert.equal(await page.locator('#timeline-delete-choices button').count() > 0, true);
}

export async function exerciseSplitFaces(page) {
  await makeBox(page, [-20, -15], [20, 15], 20);
  await accepted(page, 1);
  // A small box beside the first one: its flat top face lies at z = 10, so its extension crosses the first body.
  await startToEdit(page, { a: [25, -5], b: [35, 5] });
  await field(page, 'Height').fill('10'); await page.keyboard.press('Enter');
  await accepted(page, 2); await fit(page);
  await openSplit(page);
  await clickWorld(page, [0, 0, 20]);
  await clickWorld(page, [30, 0, 10]);
  // Extended by default: the face's true world plane splits the first body; the tool body stays.
  await preview(page, [['f1', 12000], ['f1.2', 12000], ['f2', 1000]]);
  const tool = (await draft(page)).tool;
  assert.equal(tool.kind, 'face'); assert.equal(tool.planar, true); assert.equal((await draft(page)).extend, true);
  assert.equal(await page.locator('#split-extend').isEnabled(), true);
  assert.equal(await page.locator('#split-extend').isChecked(), true);
  // Extend off: only the exact finite face is the tool, and it never reaches the first body.
  await page.locator('#split-extend').uncheck();
  await refused(page, 'does not divide the body');
  assert.equal((await read(page, 'features')).length, 2);
  await page.locator('#split-extend').check(); await preview(page, [['f1', 12000], ['f1.2', 12000], ['f2', 1000]]);
  await page.locator('#split-ok').click(); await accepted(page, 3); await bodies(page, 3);
  assert.equal((await read(page, 'features'))[2].tool.kind, 'face');
  // Moving the tool body upstream regenerates the split along the new face.
  await page.locator('.timeline-feature').nth(1).dblclick(); await field(page, 'Height').fill('6'); await page.keyboard.press('Enter');
  await accepted(page, 3); await bodies(page, 3);
  await page.locator('#undo').click(); await accepted(page, 3);
}

export async function exerciseSplitCurved(page) {
  await makeBox(page, [-20, -15], [20, 15], 20);
  await accepted(page, 1);
  await page.getByRole('button', { name: 'Create Cylinder', exact: true }).click(); await pickPlane(page, 'XY');
  const first = await pointerTo(page, 'XY', [0, 0]); await page.mouse.click(first.x, first.y); await expectTool(page, 'size');
  const rim = await pointerTo(page, 'XY', [10, 0]); await page.mouse.move(rim.x, rim.y, { steps: 3 }); await page.mouse.click(rim.x, rim.y); await expectTool(page, 'edit');
  await field(page, 'Diameter').fill('20'); await field(page, 'Height').fill('40'); await page.keyboard.press('Enter');
  await accepted(page, 2); await fit(page);
  await openSplit(page);
  // The box top centre is inside the pin, so a canvas click there selects the cylinder. The Browser row selects the box.
  await page.locator('.body-row').first().click();
  assert.equal(await page.locator('#split-body').textContent(), 'Body1');
  assert.equal(await field_(page), 'tool');
  // A curved wall of the other body is a finite face tool, used exactly: the inner piece is the true cylinder.
  const wall = [10 / Math.sqrt(2), -10 / Math.sqrt(2), 30];
  await moveWorld(page, wall);
  await clickWorld(page, wall);
  await preview(page, [['f1', 24000 - Math.PI * 100 * 20], ['f1.2', Math.PI * 100 * 20], ['f2', Math.PI * 100 * 40]]);
  assert.equal((await draft(page)).tool.planar, false);
  assert.equal((await draft(page)).extend, false, 'a curved face is never extended');
  assert.equal(await page.locator('#split-extend').isDisabled(), true);
  assert.equal(await page.locator('#split-extend').isChecked(), false);
  assert.match(await page.locator('#split-extend-hint').textContent(), /curved face is used exactly/);
  await page.locator('#split-ok').click(); await accepted(page, 3); await bodies(page, 3);
  assert.equal(await page.locator('.body-row').count(), 3);
  // Redo/Undo keep exact pieces; the whole body as the tool works through the Browser too.
  await page.locator('#undo').click(); await bodies(page, 2);
  await openSplit(page);
  await page.locator('.body-row').first().click();
  await page.locator('.body-row').nth(1).click();
  await preview(page, [['f1', 24000 - Math.PI * 100 * 20], ['f1.2', Math.PI * 100 * 20], ['f2', Math.PI * 100 * 40]]);
  assert.deepEqual((await draft(page)).tool, { kind: 'body', body: 'f2' });
  await page.locator('#split-cancel').click(); await accepted(page, 2); await bodies(page, 2);
  // A body cannot split itself.
  await openSplit(page);
  await page.locator('.body-row').first().click();
  await page.locator('.body-row').first().click();
  assert.equal(await page.locator('#split-body').textContent(), 'Body1', 'the body to split stays selected');
  assert.match(await page.locator('#split-note').textContent(), /cannot split itself/);
  assert.equal((await draft(page)).tool ?? null, null);
  await page.keyboard.press('Escape'); await accepted(page, 2);
}
