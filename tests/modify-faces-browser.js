// Offset Face, Draft, Scale, Split Face, Delete, Remove, Press Pull and the deeper Fillet/Chamfer options with real pointer and
// keyboard actions against the real CAD worker (development and production; see modify-faces-browser-runner.js).
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { startToEdit, field, expectTool, pointerTo } from './box-tool-browser.js';
import { createProjector } from './projection.js';

import { armFileChooser } from './file-chooser.js';
import { originPlane } from './origin-pick.js';
import { onlyIn } from './message-places.js';
const PI = Math.PI;
const status = (page) => page.locator('#status');
const read = async (page, key) => { const text = await status(page).getAttribute(`data-${key}`); if (text === null) return null; try { return JSON.parse(text); } catch { return text; } };
const features = async (page) => (await read(page, 'features')) ?? [];
const ready = (page) => page.waitForFunction(() => document.querySelector('#status').dataset.state === 'ready', null, { timeout: 30000 });
const accepted = (page, count) => page.waitForFunction((n) => {
  const s = document.querySelector('#status');
  return s.dataset.state === 'ready' && !s.dataset.modifying && !s.dataset.rounding && JSON.parse(s.dataset.features ?? '[]').length === n;
}, count, { timeout: 30000 });
const near = (page, key, want, tolerance = 0.05) => page.waitForFunction(([name, value, tol]) => {
  const s = document.querySelector('#status');
  return s.dataset.state === 'ready' && Math.abs(Number(s.dataset[name]) - value) <= tol;
}, [key, want, tolerance], { timeout: 30000 });
const modifying = (page, type) => page.waitForFunction((t) => document.querySelector('#status').dataset.modifying === t, type, { timeout: 15000 });
const notModifying = (page) => page.waitForFunction(() => !document.querySelector('#status').dataset.modifying, null, { timeout: 15000 });
const rounding = (page, on = true) => page.waitForFunction((want) => (document.querySelector('#status').dataset.rounding === 'true') === want, on, { timeout: 15000 });
const noted = (page, pattern) => page.waitForFunction((source) => new RegExp(source).test(document.querySelector('#modify-note').textContent) && !document.querySelector('#modify-note').hidden, pattern, { timeout: 30000 });
const draft = (page) => read(page, 'modify-draft');
const at = async (page, point) => (await createProjector(page))(point);
const clickWorld = async (page, point, modifiers = []) => {
  const p = await at(page, point);
  await page.mouse.move(p.x, p.y, { steps: 2 });
  for (const key of modifiers) await page.keyboard.down(key);
  await page.mouse.click(p.x, p.y);
  for (const key of modifiers.reverse()) await page.keyboard.up(key);
};
const fit = async (page) => { await page.getByRole('button', { name: 'Fit view', exact: true }).click(); await page.mouse.move(8, 8); };
const blur = (page) => page.getByRole('heading', { name: 'Idea Foundry 3.0', exact: true }).click();
const menu = async (page, id) => { await page.locator('#modify-menu-button').click(); await page.locator(id).click(); };
const tile = (page, index) => page.locator('.timeline-feature').nth(index);
// A box on XY from (a) to (b), height h: the default 40 x 30 x 20 is x -20..20, y -15..15, z 0..20.
async function makeBox(page, a = [-20, -15], b = [20, 15], height = 20) {
  const before = (await features(page)).length;
  if (before) {
    // With a body already in the way, the XY plane is picked in the Browser.
    await page.getByRole('button', { name: 'Create Box', exact: true }).click();
    await expectTool(page, 'plane');
    await originPlane(page, 'XY').click();
    await expectTool(page, 'corner');
    for (const [corner, phase] of [[a, 'size'], [b, 'edit']]) {
      const p = await pointerTo(page, 'XY', corner);
      await page.mouse.move(p.x, p.y, { steps: 3 });
      await page.mouse.click(p.x, p.y);
      await expectTool(page, phase);
    }
  } else await startToEdit(page, { a, b });
  await field(page, 'Height').fill(String(height));
  await page.keyboard.press('Enter');
  await accepted(page, before + 1);
  await page.mouse.move(8, 8);
}
async function handleOf(page) {
  return page.evaluate(() => {
    const host = document.querySelector('#modify-gizmo');
    if (host.hasAttribute('hidden')) return null;
    const disc = host.querySelector('.rg-handle.rg-d .rg-disc');
    if (!disc) return null;
    const box = document.querySelector('#viewport').getBoundingClientRect();
    const x = box.left + Number(disc.getAttribute('cx')), y = box.top + Number(disc.getAttribute('cy'));
    return { x, y, owner: document.elementFromPoint(x, y)?.closest('[data-handle]')?.dataset.handle };
  });
}

// ---- Offset Face and Press Pull ---------------------------------------------------------------------
export async function exerciseOffsetAndPressPull(page) {
  assert.equal(await page.locator('#tool-press-pull').isDisabled(), true, 'nothing to press or pull in an empty document');
  await makeBox(page);
  await fit(page);
  assert.equal(await page.locator('#tool-press-pull').isEnabled(), true);

  // Press Pull on a face (select first, then Q) is Offset Face with that face.
  await clickWorld(page, [0, 0, 20]);
  await page.keyboard.press('q');
  await modifying(page, 'offset-face');
  assert.equal(await page.locator('#modify-title').textContent(), 'OFFSET FACE');
  assert.equal(await page.locator('#modify-faces').textContent(), '1 face');
  await page.locator('#modify-distance').fill('5');
  await near(page, 'previewVolume', 30000);
  assert.equal((await features(page)).length, 1, 'a preview is not a history step');
  // The distance handle drags live; releasing it commits nothing.
  const grip = await handleOf(page);
  assert.ok(grip && grip.owner === 'round-d', `the distance handle owns its pixels (${JSON.stringify(grip)})`);
  await page.mouse.move(grip.x, grip.y);
  await page.mouse.down();
  await page.mouse.move(grip.x, grip.y - 40, { steps: 6 });
  await page.waitForFunction(() => JSON.parse(document.querySelector('#status').dataset.modifyDraft).distance > 5.5, null, { timeout: 15000 });
  await page.mouse.up();
  await ready(page);
  assert.equal((await features(page)).length, 1, 'releasing the drag commits nothing');
  assert.equal(await read(page, 'modifying'), 'offset-face');
  await page.locator('#modify-distance').fill('5');
  await near(page, 'previewVolume', 30000);
  await blur(page);
  await page.keyboard.press('Enter');
  await accepted(page, 2);
  await near(page, 'volume', 30000);
  assert.equal((await features(page))[1].type, 'offset-face');
  assert.match(await tile(page, 1).getAttribute('title') ?? '', /Offset Face · 5 mm · 1 face/);
  assert.equal(await tile(page, 1).locator('svg').count() > 0, true, 'the tile has its icon');
  await page.locator('#undo').click(); await accepted(page, 1); await near(page, 'volume', 24000);
  await page.locator('#redo').click(); await accepted(page, 2); await near(page, 'volume', 30000);

  // Re-edit restores the faces and distance; OK makes no new step.
  await tile(page, 1).dblclick();
  await modifying(page, 'offset-face');
  assert.equal(await page.locator('#modify-distance').inputValue(), '5');
  await page.waitForFunction(() => document.querySelector('#modify-faces').textContent === '1 face');
  await page.locator('#modify-distance').fill('-5');
  await near(page, 'previewVolume', 18000);
  await page.locator('#modify-ok').click();
  await accepted(page, 2);
  await near(page, 'volume', 18000);
  // A refused offset says why and keeps the accepted model; Cancel restores it.
  await tile(page, 1).dblclick();
  await modifying(page, 'offset-face');
  await page.locator('#modify-distance').fill('-25');
  await noted(page, 'collapses');
  assert.equal(await page.locator('#modify-ok').isDisabled(), false, 'the step stays retryable');
  await page.locator('#modify-cancel').click();
  await notModifying(page);
  await near(page, 'volume', 18000);
  assert.equal((await features(page))[1].distance, -5);

  // Press Pull on an edge is Fillet.
  await fit(page);
  await clickWorld(page, [0, -15, 15]);
  await page.waitForFunction(() => JSON.parse(document.querySelector('#viewport').dataset.edges ?? '[]').length === 1, null, { timeout: 10000 });
  await page.keyboard.press('q');
  await rounding(page);
  assert.equal(await page.locator('#round-title').textContent(), 'FILLET');
  await page.keyboard.press('Escape');
  await rounding(page, false);
  await page.keyboard.press('Escape');
  // With nothing selected Press Pull waits for the selection, then routes it.
  await page.keyboard.press('q');
  await page.waitForFunction(() => document.querySelector('#status').dataset.pressPull === 'armed');
  await clickWorld(page, [5, 3, 15]);
  await modifying(page, 'offset-face');
  await page.keyboard.press('Escape');
  await notModifying(page);
  assert.equal((await features(page)).length, 2, 'Esc adds nothing');
}

// ---- Offset Face on a hole wall stops at zero radius; Delete closes the hole ------------------------------------------
// A 40 x 30 x 20 block with a 10 mm through-hole at the origin (a project file, so the hole does not depend on the Cylinder tool).
export async function exerciseOffsetHoleLimit(page) {
  const path = fileURLToPath(new URL('./fixtures/offset-hole-v1.foundry.json', import.meta.url));
  await armFileChooser(page);
  const chooser = page.waitForEvent('filechooser');
  await page.locator('#file-menu-button').click();
  await page.locator('#file-open').click();
  await (await chooser).setFiles(path);
  await page.waitForFunction(() => JSON.parse(document.querySelector('#status').dataset.features ?? '[]').length === 2, null, { timeout: 30000 });
  await ready(page);
  const drilled = (radius) => 24000 - PI * radius * radius * 20;
  await near(page, 'volume', drilled(5));
  await fit(page);
  // The far side of the bore (from the front-right view) shows through the opening; Press Pull on it is Offset Face.
  const farWall = [-5 * Math.SQRT1_2, 5 * Math.SQRT1_2, 17];
  await clickWorld(page, farWall);
  await page.keyboard.press('q');
  await modifying(page, 'offset-face');
  assert.equal(await page.locator('#modify-faces').textContent(), '1 face');
  // A positive distance moves the wall out of the body, into the hole: the bore narrows exactly.
  await page.locator('#modify-distance').fill('1');
  await near(page, 'previewVolume', drilled(4));
  const first = await handleOf(page);
  await page.locator('#modify-distance').fill('2');
  await near(page, 'previewVolume', drilled(3));
  await page.waitForFunction(([x, y]) => {
    const disc = document.querySelector('#modify-gizmo .rg-handle.rg-d .rg-disc');
    const box = document.querySelector('#viewport').getBoundingClientRect();
    return Math.hypot(box.left + Number(disc.getAttribute('cx')) - x, box.top + Number(disc.getAttribute('cy')) - y) > 2;
  }, [first.x, first.y], { timeout: 10000 });
  const grip = await handleOf(page);
  assert.equal(grip.owner, 'round-d', 'the distance handle owns its pixels');
  // Dragging far past the radius: the handle stops just short of 5 mm instead of wrapping to a growing bore.
  const along = { x: grip.x - first.x, y: grip.y - first.y };
  const length = Math.hypot(along.x, along.y);
  await page.mouse.move(grip.x, grip.y);
  await page.mouse.down();
  await page.mouse.move(grip.x + along.x / length * 400, grip.y + along.y / length * 400, { steps: 20 });
  const step = Number(await page.locator('#modify-gizmo').getAttribute('data-snap-step'));
  await page.waitForFunction(() => JSON.parse(document.querySelector('#status').dataset.modifyDraft).distance > 3, null, { timeout: 15000 });
  const held = (await draft(page)).distance;
  assert.ok(held < 5 && held >= 5 - Math.max(step, 0.001) - 1e-9, `the drag stops at the last step below the radius (${held} mm, step ${step} mm)`);
  assert.equal(await page.locator('#modify-gizmo .rg-label.rg-d').textContent(), `${held} mm`, 'the label shows the held value');
  await page.mouse.up();
  await near(page, 'previewVolume', drilled(5 - held), 0.05);
  assert.equal(await page.locator('#modify-distance').inputValue(), String(held));
  // Typing past the radius is refused in the panel, with how to close the hole instead.
  await page.locator('#modify-distance').fill('115');
  await noted(page, 'collapses the cylindrical hole wall: its radius \\(5 mm\\) would shrink to zero');
  assert.match(await page.locator('#modify-note').textContent(), /select all of its faces and use Modify ▸ Delete/);
  assert.equal(await page.locator('#modify-ok').isDisabled(), true, 'a collapsing distance cannot be applied');
  assert.equal(await read(page, 'previewVolume'), null, 'no preview of a reopened hole');
  await page.keyboard.press('Escape');
  await notModifying(page);
  await near(page, 'volume', drilled(5));
  // Fusion closes a hole with Delete: the hole's one wall, deleted, leaves the solid block.
  await menu(page, '#modify-menu-delete-face');
  await modifying(page, 'delete-face');
  // (The wall may still be selected from Press Pull, which pre-fills the field.)
  if ((await draft(page)).faces.length === 0) await clickWorld(page, farWall);
  await page.waitForFunction(() => JSON.parse(document.querySelector('#status').dataset.modifyDraft).faces.length === 1, null, { timeout: 15000 });
  await near(page, 'previewVolume', 24000);
  await page.locator('#modify-ok').click();
  await accepted(page, 3);
  await near(page, 'volume', 24000);
}

// ---- Draft, Scale, Remove ------------------------------------------------------------------------------
export async function exerciseDraftScaleRemove(page) {
  await makeBox(page, [0, 0], [40, 30], 20);
  await fit(page);
  // Draft from the Modify menu: pull direction first (the XY row), then faces on the canvas.
  await menu(page, '#modify-menu-draft');
  await modifying(page, 'draft');
  assert.equal(await read(page, 'modify-field'), 'pull');
  await originPlane(page, 'XY').click();
  await page.waitForFunction(() => document.querySelector('#status').dataset.modifyField === 'faces');
  assert.equal(await page.locator('#modify-pull').textContent(), 'XY plane');
  // A face that faces the pull direction is refused by name.
  await clickWorld(page, [20, 15, 20]);
  await noted(page, 'faces the pull direction');
  await clickWorld(page, [20, 15, 20]);
  await clickWorld(page, [40, 15, 10]);
  await clickWorld(page, [20, 0, 10]);
  assert.equal((await draft(page)).faces.length, 2);
  await page.locator('#modify-angle').fill('5');
  const k = Math.tan(5 * PI / 180);
  const drafted = 24000 - 70 * k * 200 + k * k * 8000 / 3;
  await near(page, 'previewVolume', drafted, 0.5);
  await page.locator('#modify-sides').selectOption('symmetric');
  await page.locator('#modify-sides').selectOption('one');
  await near(page, 'previewVolume', drafted, 0.5);
  await blur(page); await page.keyboard.press('Enter');
  await accepted(page, 2);
  await near(page, 'volume', drafted, 0.5);
  assert.match(await tile(page, 1).getAttribute('title') ?? '', /Draft · 5° · 2 faces/);
  await tile(page, 1).dblclick();
  await modifying(page, 'draft');
  assert.equal(await page.locator('#modify-angle').inputValue(), '5');
  assert.equal(await page.locator('#modify-pull').textContent(), 'XY plane');
  await page.keyboard.press('Escape');
  await notModifying(page);
  await page.locator('#undo').click(); await accepted(page, 1);

  // Scale: the body, the origin, a factor; non-uniform scale is refused with the OCCT limit.
  await menu(page, '#modify-menu-scale');
  await modifying(page, 'scale');
  await clickWorld(page, [20, 15, 20]);
  await page.waitForFunction(() => JSON.parse(document.querySelector('#status').dataset.modifyDraft).bodies.length === 1);
  await page.locator('#modify-factor').fill('2');
  await near(page, 'previewVolume', 192000, 1);
  await page.locator('#modify-ok').click();
  await accepted(page, 2);
  await near(page, 'volume', 192000, 1);
  await tile(page, 1).dblclick();
  await modifying(page, 'scale');
  assert.equal(await page.locator('#modify-factor').inputValue(), '2');
  await page.locator('#modify-scale-kind').selectOption('non-uniform');
  await page.locator('#modify-fy').fill('2');
  await noted(page, 'GTransform');
  await page.keyboard.press('Escape');
  await notModifying(page);
  await near(page, 'volume', 192000, 1);
  await page.locator('#undo').click(); await accepted(page, 1);

  // Remove: a second body, picked in the Browser, leaves the model from this step on; Undo brings it back.
  await makeBox(page, [60, 0], [70, 10], 10);
  await menu(page, '#modify-menu-remove');
  await modifying(page, 'remove');
  await page.locator('.body-row').nth(1).click();
  await near(page, 'previewVolume', 24000);
  await page.locator('#modify-ok').click();
  await accepted(page, 3);
  await page.waitForFunction(() => document.querySelector('#status').dataset.bodies === '1');
  assert.match(await tile(page, 2).getAttribute('title') ?? '', /Remove · 1 body/);
  await page.locator('#undo').click(); await accepted(page, 2);
  await page.waitForFunction(() => document.querySelector('#status').dataset.bodies === '2');
}

// ---- Split Face and Delete ---------------------------------------------------------------------------
export async function exerciseSplitFaceDelete(page) {
  await makeBox(page);
  await fit(page);
  // Select the top face, then Split Face: the face fills Faces and the tool field is next.
  await clickWorld(page, [5, 3, 20]);
  await menu(page, '#modify-menu-split-face');
  await modifying(page, 'split-face');
  assert.equal(await page.locator('#modify-faces').textContent(), '1 face', 'the selected face fills Faces');
  assert.equal(await read(page, 'modify-field'), 'tool');
  // A plane that misses the face is refused; a plane through it splits it without changing the volume.
  await originPlane(page, 'XY').click();
  await noted(page, 'does not cross');
  await originPlane(page, 'YZ').click();
  await page.waitForFunction(() => document.querySelector('#status').dataset.modifyPreviewShown === 'true', null, { timeout: 30000 });
  await near(page, 'previewVolume', 24000);
  assert.equal(await page.locator('#modify-tool').textContent(), 'YZ plane');
  await blur(page); await page.keyboard.press('Enter');
  await accepted(page, 2);
  await near(page, 'volume', 24000);
  assert.match(await tile(page, 1).getAttribute('title') ?? '', /Split Face · YZ plane · 1 face/);
  // Only one half of the split face moves (Fusion: offsetting part of a face makes a step).
  await clickWorld(page, [10, 3, 20]);
  await page.keyboard.press('q');
  await modifying(page, 'offset-face');
  await page.locator('#modify-distance').fill('5');
  await near(page, 'previewVolume', 24000 + 20 * 30 * 5, 0.5);
  await page.locator('#modify-ok').click();
  await accepted(page, 3);
  await near(page, 'volume', 27000, 0.5);
  await page.locator('#undo').click(); await accepted(page, 2);

  // Delete a fillet made with the Fillet command: the sharp edge comes back exactly.
  await fit(page);
  await clickWorld(page, [20, 5, 20]);
  await page.waitForFunction(() => JSON.parse(document.querySelector('#viewport').dataset.edges ?? '[]').length === 1, null, { timeout: 10000 });
  await page.keyboard.press('f');
  await rounding(page);
  await page.getByLabel('Radius A', { exact: true }).fill('4');
  await near(page, 'previewVolume', 24000 - (1 - PI / 4) * 16 * 30, 0.5);
  await blur(page); await page.keyboard.press('Enter');
  await accepted(page, 3);
  await page.keyboard.press('Escape');
  await menu(page, '#modify-menu-delete-face');
  await modifying(page, 'delete-face');
  const c = 16 + 4 * Math.SQRT1_2;
  await clickWorld(page, [c, 5, c]);
  await page.waitForFunction(() => JSON.parse(document.querySelector('#status').dataset.modifyDraft).faces.length === 1, null, { timeout: 15000 });
  await near(page, 'previewVolume', 24000, 0.5);
  await page.locator('#modify-ok').click();
  await accepted(page, 4);
  await near(page, 'volume', 24000, 0.5);
  await tile(page, 3).dblclick();
  await modifying(page, 'delete-face');
  await page.waitForFunction(() => document.querySelector('#modify-faces').textContent === '1 face');
  await page.keyboard.press('Escape');
  await notModifying(page);
  // Deleting a side face alone cannot be healed: refused, the accepted model untouched.
  await menu(page, '#modify-menu-delete-face');
  await modifying(page, 'delete-face');
  await clickWorld(page, [0, -15, 10]);
  await noted(page, 'cannot be extended to close the gap');
  await page.keyboard.press('Escape');
  await notModifying(page);
  await near(page, 'volume', 24000, 0.5);
  await page.locator('#undo').click(); await accepted(page, 3);
  await page.locator('#redo').click(); await accepted(page, 4);
  await near(page, 'volume', 24000, 0.5);

  // Replace Face: both halves of the split top go up to the top face of a taller box nearby; the walls extend to meet it.
  await makeBox(page, [30, -5], [40, 5], 30);
  await fit(page);
  await clickWorld(page, [5, 3, 20]);
  await menu(page, '#modify-menu-replace-face');
  await modifying(page, 'replace-face');
  assert.equal(await page.locator('#modify-tool-label').textContent(), 'Target');
  assert.equal(await read(page, 'modify-field'), 'tool');
  await page.locator('#modify-faces').click();
  await clickWorld(page, [-5, 3, 20]);
  await page.waitForFunction(() => JSON.parse(document.querySelector('#status').dataset.modifyDraft).faces.length === 2, null, { timeout: 15000 });
  await page.locator('#modify-tool').click();
  // A plane the walls never reach is refused.
  await originPlane(page, 'YZ').click();
  await noted(page, 'cannot be extended to meet the target');
  await clickWorld(page, [35, 0, 30]);
  await near(page, 'previewVolume', 40 * 30 * 30 + 10 * 10 * 30, 0.5);
  await page.locator('#modify-ok').click();
  await accepted(page, 6);
  await near(page, 'volume', 39000, 0.5);
  assert.match(await tile(page, 5).getAttribute('title') ?? '', /Replace Face · Face · 2 faces/);
  await tile(page, 5).dblclick();
  await modifying(page, 'replace-face');
  assert.equal(await page.locator('#modify-tool').textContent(), 'Body2 face');
  await page.keyboard.press('Escape');
  await notModifying(page);
}

// ---- Fillet and Chamfer options -------------------------------------------------------------------------
const roundInput = (page) => page.waitForFunction(() => document.querySelector('#status').dataset.roundInput === 'true', null, { timeout: 15000 });
export async function exerciseFilletChamferOptions(page) {
  await makeBox(page, [0, 0], [40, 30], 20);
  await fit(page);
  const roundDraft = () => read(page, 'round-draft');
  // A selected face gives Fillet all four of its edges.
  await clickWorld(page, [20, 15, 20]);
  await page.keyboard.press('f');
  await rounding(page);
  assert.equal((await roundDraft()).edges.length, 4);
  await page.keyboard.press('Escape');
  await rounding(page, false);
  await page.keyboard.press('Escape');
  // Variable radius from 2 to 4 along the front top edge.
  await clickWorld(page, [20, 0, 20]);
  await page.waitForFunction(() => JSON.parse(document.querySelector('#viewport').dataset.edges ?? '[]').length === 1, null, { timeout: 10000 });
  await page.keyboard.press('f');
  await rounding(page);
  await page.locator('#round-radius-type').selectOption('variable');
  await page.locator('#round-end-row').waitFor({ state: 'visible' });
  await page.getByLabel('Start Radius', { exact: true }).fill('2');
  await page.getByLabel('End Radius', { exact: true }).fill('4');
  const variable = 24000 - (1 - PI / 4) * 40 * (4 + 8 + 16) / 3;
  await near(page, 'previewVolume', variable, 2);
  assert.deepEqual(((d) => [d.radiusType, d.size, d.endSize])(await roundDraft()), ['variable', 2, 4]);
  await blur(page); await page.keyboard.press('Enter');
  await accepted(page, 2);
  await tile(page, 1).dblclick();
  await rounding(page);
  assert.equal(await page.locator('#round-radius-type').inputValue(), 'variable');
  assert.equal(await page.getByLabel('End Radius', { exact: true }).inputValue(), '4');
  // A second edge set with its own radius, picked on the canvas inside the session.
  await page.locator('#round-radius-type').selectOption('constant');
  await page.getByLabel('Radius A', { exact: true }).fill('2');
  await page.getByLabel('Radius B', { exact: true }).fill('2');
  await roundInput(page);
  await page.locator('#round-add-set').click();
  await clickWorld(page, [20, 30, 20]);
  await page.waitForFunction(() => JSON.parse(document.querySelector('#status').dataset.roundDraft).sets?.[0]?.edges.length === 1, null, { timeout: 15000 });
  await page.getByLabel('Radius A', { exact: true }).fill('4');
  await page.getByLabel('Radius B', { exact: true }).fill('4');
  await near(page, 'previewVolume', 24000 - (1 - PI / 4) * 40 * (4 + 16), 0.5);
  await page.locator('#round-ok').click();
  await accepted(page, 2);
  assert.equal((await features(page))[1].sets.length, 1);
  assert.match(await tile(page, 1).getAttribute('title') ?? '', /2 sets/);
  await page.locator('#undo').click(); await accepted(page, 2);
  assert.equal((await features(page))[1].radiusType, 'variable', 'one Undo restores the variable fillet');
  await near(page, 'volume', variable, 2);

  // Chamfer command: Equal Distance by default, then Distance and Angle; a chamfer past the face beside the edge carries on, one
  // that would leave nothing is refused and stays retryable.
  await clickWorld(page, [20, 30, 20]);
  await page.waitForFunction(() => JSON.parse(document.querySelector('#viewport').dataset.edges ?? '[]').length === 1, null, { timeout: 10000 });
  await page.locator('#tool-chamfer').click();
  await rounding(page);
  assert.equal(await page.locator('#round-title').textContent(), 'CHAMFER');
  assert.equal(await page.locator('#round-chamfer-type').inputValue(), 'equal');
  assert.equal(await page.locator('#round-size2-row').isHidden(), true, 'Equal Distance has one distance');
  await page.locator('#round-chamfer-type').selectOption('angle');
  await page.locator('#round-size').fill('3');
  await page.getByLabel('Chamfer Angle', { exact: true }).fill('30');
  const angled = variable - 0.5 * 3 * 3 * Math.tan(PI / 6) * 40;
  await near(page, 'previewVolume', angled, 2);
  // 50 mm at 30° runs on past the 30 mm top face: the chamfer plane cuts on through the body (and the front fillet) and leaves the
  // triangle under it, 20 − (50 − 30) tan 30° high at the front (round-sweep.js).
  await page.locator('#round-size').fill('50');
  const front = 20 - 20 * Math.tan(PI / 6);
  await near(page, 'previewVolume', 40 * front * front / (2 * Math.tan(PI / 6)), 0.5);
  // 70 mm would leave nothing of the body: refused, and the session stays open.
  await page.locator('#round-size').fill('70');
  await page.waitForFunction(() => document.querySelector('#status').dataset.state === 'error', null, { timeout: 30000 });
  // The Chamfer panel's line says it, and only it (docs/MESSAGES.md).
  await onlyIn(page, '#round-error', /nothing would be left of the body/, { timeout: 30000 });
  await page.locator('#round-size').fill('3');
  await near(page, 'previewVolume', angled, 2);
  await page.locator('#round-ok').click();
  await accepted(page, 3);
  assert.deepEqual(((f) => [f.kind, f.chamferType, f.size, f.angle])((await features(page))[2]), ['chamfer', 'angle', 3, 30]);
  await tile(page, 2).dblclick();
  await rounding(page);
  assert.equal(await page.locator('#round-chamfer-type').inputValue(), 'angle');
  assert.equal(await page.getByLabel('Chamfer Angle', { exact: true }).inputValue(), '30');
  await page.keyboard.press('Escape');
  await rounding(page, false);
  await page.locator('#undo').click(); await accepted(page, 2);
  await page.locator('#redo').click(); await accepted(page, 3);
  await near(page, 'volume', angled, 2);
}

// ---- A project saved before this change still rebuilds ----------------------------------------------------
export async function exerciseLegacyProject(page) {
  const path = fileURLToPath(new URL('./fixtures/legacy-round-face-v1.foundry.json', import.meta.url));
  await armFileChooser(page);
  const chooser = page.waitForEvent('filechooser');
  await page.locator('#file-menu-button').click();
  await page.locator('#file-open').click();
  await (await chooser).setFiles(path);
  await page.waitForFunction(() => JSON.parse(document.querySelector('#status').dataset.features ?? '[]').length === 5, null, { timeout: 30000 });
  await ready(page);
  const states = await read(page, 'feature-states');
  assert.deepEqual(states.map(({ status: state }) => state), ['active', 'active', 'active', 'active', 'active'], 'every old step rebuilds');
  await near(page, 'volume', 27000 - (1 - PI / 4) * 4 * 45 - 0.5 * 2 * 3 * 45, 0.05);
  // The old round re-edits with both its sizes; the face edit and its timeline tile are intact.
  await tile(page, 3).dblclick();
  await rounding(page);
  assert.equal(await page.locator('#round-title').textContent(), 'CHAMFER');
  assert.equal(await page.getByLabel('Distance A', { exact: true }).inputValue(), '2');
  assert.equal(await page.getByLabel('Distance B', { exact: true }).inputValue(), '3');
  await page.keyboard.press('Escape');
  await rounding(page, false);
  // Press Pull on the old sketch's profile is Extrude.
  await fit(page);
  await clickWorld(page, [70, 10, 0]);
  await page.waitForFunction(() => document.querySelectorAll('.sk-profile.selected').length === 1, null, { timeout: 10000 });
  await page.keyboard.press('q');
  await page.locator('#extrude-panel').waitFor({ state: 'visible' });
  await page.keyboard.press('Escape');
  await page.locator('#extrude-panel').waitFor({ state: 'hidden' });
  assert.equal((await features(page)).length, 5);
}

// ---- Move Face: several faces, or a curved one, moved rigidly ---------------------------------------------------------------
export async function exerciseMoveFace(page) {
  await makeBox(page);
  await fit(page);
  // The top and the +x side, picked with Ctrl, then Move/Copy: two faces go to Move Face (one flat face alone is push/pull and tilt).
  const faceCount = () => page.evaluate(() => JSON.parse(document.querySelector('#viewport').dataset.selectState || '{}').face?.length ?? 0);
  await clickWorld(page, [5, 3, 20]);
  await page.waitForFunction(() => JSON.parse(document.querySelector('#viewport').dataset.selectState || '{}').face?.length === 1, null, { timeout: 10000 });
  await clickWorld(page, [20, 0, 10], ['Control']);
  await page.waitForFunction(() => JSON.parse(document.querySelector('#viewport').dataset.selectState || '{}').face?.length === 2, null, { timeout: 10000 })
    .catch(async (error) => { throw new Error(`${error.message}: ${await faceCount()} faces selected, ${await page.locator('#viewport').getAttribute('data-select-state')}`); });
  const before = await page.locator('#viewport').getAttribute('data-select-state');
  await page.getByRole('button', { name: 'Move/Copy', exact: true }).click();
  await modifying(page, 'move-face').catch(async (error) => { throw new Error(`${error.message}: selection before ${before}, status "${await page.locator('#status').innerText()}", modifying ${await read(page, 'modifying')}`); });
  assert.equal(await page.locator('#modify-title').textContent(), 'MOVE FACE');
  assert.equal(await page.locator('#modify-faces').textContent(), '2 faces');
  await page.locator('#modify-dz').fill('5');
  await page.locator('#modify-dx').fill('3');
  await near(page, 'previewVolume', 43 * 30 * 25);
  assert.equal((await features(page)).length, 1, 'a preview is not a history step');
  await page.locator('#modify-ok').click();
  await accepted(page, 2);
  await near(page, 'volume', 43 * 30 * 25);
  const stored = (await features(page))[1];
  assert.deepEqual([stored.type, stored.faces.length, stored.translation], ['move-face', 2, [3, 0, 5]]);
  assert.match(await tile(page, 1).getAttribute('title') ?? '', /Move Face · Δ 3, 0, 5 mm · 2 faces/);
  await page.locator('#undo').click(); await accepted(page, 1); await near(page, 'volume', 24000);
  await page.locator('#redo').click(); await accepted(page, 2); await near(page, 'volume', 43 * 30 * 25);
  // Re-edit restores the values; a turn about Y through the faces' centre previews, Esc keeps the accepted step.
  await tile(page, 1).dblclick();
  await modifying(page, 'move-face');
  assert.equal(await page.locator('#modify-dz').inputValue(), '5');
  await page.locator('#modify-turn-axis').selectOption('y');
  await page.locator('#modify-turn').fill('2');
  await page.waitForFunction(() => JSON.parse(document.querySelector('#status').dataset.modifyDraft).rotation?.angle === 2, null, { timeout: 15000 });
  await ready(page);
  await page.keyboard.press('Escape');
  await notModifying(page);
  await near(page, 'volume', 43 * 30 * 25);

  // A curved face: a hole through the box, its wall picked with the Move/Copy Faces object, moved 4 mm along X.
  await page.getByRole('button', { name: 'Create Cylinder', exact: true }).click();
  await expectTool(page, 'plane');
  await originPlane(page, 'XY').click();
  await expectTool(page, 'corner');
  for (const [point, phase] of [[[0, 0], 'size'], [[5, 0], 'edit']]) {
    const p = await pointerTo(page, 'XY', point);
    await page.mouse.move(p.x, p.y, { steps: 3 });
    await page.mouse.click(p.x, p.y);
    await expectTool(page, phase);
  }
  await field(page, 'Height').fill('25');
  await page.locator('#panel-operation').selectOption('cut');
  await page.keyboard.press('Enter');
  await accepted(page, 3);
  const drilled = 43 * 30 * 25 - PI * 25 * 25;
  await near(page, 'volume', drilled, 0.1);
  await page.getByRole('button', { name: 'Move/Copy', exact: true }).click();
  await page.locator('#move-panel').waitFor({ state: 'visible' });
  await page.locator('#move-object').selectOption('faces');
  // The far side of the bore (from the front-right view) shows through the opening.
  await clickWorld(page, [-5 * Math.SQRT1_2, 5 * Math.SQRT1_2, 22]);
  await modifying(page, 'move-face');
  assert.equal(await page.locator('#modify-faces').textContent(), '1 face', 'the curved wall goes to Move Face');
  await page.locator('#modify-dx').fill('4');
  await near(page, 'previewVolume', drilled, 0.1);
  await page.keyboard.press('Enter');
  await accepted(page, 4);
  await near(page, 'volume', drilled, 0.1);
  assert.equal((await features(page))[3].type, 'move-face');
}

// ---- Faces of several bodies moved together ---------------------------------------------------------------------------------
// Two boxes side by side (separate bodies, coplanar tops at z 20): both tops selected (Ctrl click) open Move's push/pull gizmo with
// both faces; typed and dragged distances push both bodies, one timeline step, Undo/Redo and re-edit keep both. Faces facing
// different ways on two bodies go to Move Face, stored as body groups.
export async function exerciseMultiBodyFaces(page) {
  await makeBox(page);
  await makeBox(page, [30, -15], [50, 15], 20);
  await fit(page);
  const START = 24000 + 12000, TOPS = 1200 + 600;
  await near(page, 'volume', START);
  const panel = page.locator('#move-panel');
  const distance = page.getByLabel('Face Distance', { exact: true });
  const faceDraft = () => read(page, 'face-draft');
  const selected = (n) => page.waitForFunction((count) => JSON.parse(document.querySelector('#viewport').dataset.selectState || '{}').face?.length === count, n, { timeout: 10000 });
  await clickWorld(page, [0, 0, 20]);
  await selected(1);
  await clickWorld(page, [40, 0, 20], ['Control']);
  await selected(2);
  await page.getByRole('button', { name: 'Move/Copy', exact: true }).click();
  await panel.waitFor({ state: 'visible' });
  assert.equal(await panel.getAttribute('data-mode'), 'face', 'two coplanar flat faces open the push/pull gizmo, not Move Face');
  assert.equal(await panel.getAttribute('data-faces'), 'several');
  assert.equal(await page.locator('#move-selection').textContent(), '2 faces');
  assert.deepEqual(await page.locator('#move-face-groups li').allTextContents(), ['Body1 · 1 face', 'Body2 · 1 face']);
  assert.equal(await page.getByLabel('Face Tilt about horizontal axis', { exact: true }).isVisible(), false, 'several faces have no tilt');
  assert.equal(await page.locator('#face-gizmo [data-handle="push"]').isVisible(), true);
  assert.equal(await page.locator('#face-gizmo [data-handle="tilt-0"]').isVisible().catch(() => false), false, 'the gizmo is the arrow alone');
  let stored = await faceDraft();
  assert.equal(stored.type, 'face');
  assert.deepEqual([stored.body, stored.extraFaces.map((face) => face.body)], ['f1', ['f2']]);
  assert.deepEqual(stored.pivot, [15, 0, 20], 'the gizmo sits at the combined centre of the faces');
  // Typed: push 2 mm and pull 2 mm, both bodies previewed exactly.
  await distance.fill('2');
  await near(page, 'previewVolume', START + TOPS * 2);
  await distance.fill('-2');
  await near(page, 'previewVolume', START - TOPS * 2);
  // Dragged along the arrow: both faces follow, live.
  await distance.fill('0');
  await ready(page);
  const head = await page.evaluate(() => {
    const rect = document.querySelector('#face-gizmo [data-handle="push"] .gz-shape').getBoundingClientRect();
    const line = document.querySelector('#face-gizmo [data-handle="push"] .gz-line');
    const [x1, y1, x2, y2] = ['x1', 'y1', 'x2', 'y2'].map((name) => Number(line.getAttribute(name)));
    const length = Math.hypot(x2 - x1, y2 - y1);
    return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2, dx: (x2 - x1) / length, dy: (y2 - y1) / length };
  });
  await page.mouse.move(head.x, head.y);
  await page.mouse.down();
  await page.mouse.move(head.x + head.dx * 40, head.y + head.dy * 40, { steps: 10 });
  await page.mouse.up();
  await ready(page);
  stored = await faceDraft();
  assert.ok(stored.distance > 0, `dragging along the arrow pushes both faces out: ${stored.distance}`);
  await near(page, 'previewVolume', START + TOPS * stored.distance);
  await distance.fill('2');
  await near(page, 'previewVolume', START + TOPS * 2);
  await page.locator('#move-ok').click();
  await accepted(page, 3);
  await panel.waitFor({ state: 'hidden' });
  await near(page, 'volume', START + TOPS * 2);
  const step = (await features(page))[2];
  assert.deepEqual([step.type, step.distance, step.extraFaces.length], ['face', 2, 1], 'one timeline step for both bodies');
  assert.match(await tile(page, 2).getAttribute('title') ?? '', /Face · 2 mm · 2 faces · 2 bodies/);
  await page.locator('#undo').click(); await accepted(page, 2); await near(page, 'volume', START);
  await page.locator('#redo').click(); await accepted(page, 3); await near(page, 'volume', START + TOPS * 2);
  // Re-edit from the timeline: the gizmo again with both faces; pull 2 mm instead.
  await tile(page, 2).dblclick();
  await panel.waitFor({ state: 'visible' });
  assert.equal(await page.locator('#move-selection').textContent(), '2 faces');
  assert.equal(await distance.inputValue(), '2');
  await distance.fill('-2');
  await near(page, 'previewVolume', START - TOPS * 2);
  await page.keyboard.press('Enter');
  await accepted(page, 3);
  await near(page, 'volume', START - TOPS * 2);
  assert.equal((await features(page))[2].distance, -2);

  // Faces facing different ways on two bodies: Body1's top and Body2's +x side go to Move Face, stored as body groups.
  await clickWorld(page, [0, 0, 18]);
  await selected(1);
  await clickWorld(page, [50, 0, 9], ['Control']);
  await selected(2);
  await page.getByRole('button', { name: 'Move/Copy', exact: true }).click();
  await modifying(page, 'move-face');
  assert.equal(await page.locator('#modify-faces').textContent(), '2 faces', 'no face is dropped');
  assert.deepEqual(await page.locator('#modify-face-groups li').allTextContents(), ['Body1 · 1 face', 'Body2 · 1 face']);
  await page.locator('#modify-dx').fill('3');
  await page.locator('#modify-dz').fill('5');
  const AFTER = 1200 * 23 + 23 * 30 * 18;
  await near(page, 'previewVolume', AFTER);
  await page.locator('#modify-ok').click();
  await accepted(page, 4);
  await near(page, 'volume', AFTER);
  const rigid = (await features(page))[3];
  assert.deepEqual([rigid.type, rigid.body, rigid.bodyFaces?.map((group) => [group.body, group.faces.length])], ['move-face', undefined, [['f1', 1], ['f2', 1]]]);
  assert.match(await tile(page, 3).getAttribute('title') ?? '', /Move Face · Δ 3, 0, 5 mm · 2 faces · 2 bodies/);
  await page.locator('#undo').click(); await accepted(page, 3); await near(page, 'volume', START - TOPS * 2);

  // Inside the push/pull, a Ctrl click on a face facing another way turns the new step into Move Face with all three faces.
  await clickWorld(page, [0, 0, 18]);
  await selected(1);
  await clickWorld(page, [40, 0, 18], ['Control']);
  await selected(2);
  await page.getByRole('button', { name: 'Move/Copy', exact: true }).click();
  await panel.waitFor({ state: 'visible' });
  assert.equal(await page.locator('#move-selection').textContent(), '2 faces');
  await page.mouse.move(8, 8);
  await clickWorld(page, [50, 0, 9], ['Shift']);
  await modifying(page, 'move-face');
  assert.equal(await page.locator('#modify-faces').textContent(), '3 faces');
  await page.keyboard.press('Escape');
  await notModifying(page);
  await near(page, 'volume', START - TOPS * 2);
}
