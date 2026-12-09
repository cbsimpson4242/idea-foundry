// Real-pointer coverage of Fusion's Extrude options: every direction, every extent type, taper, start offset and From Object,
// Intersect (profile, face and primitive), the second arrow, timeline re-edit, Undo/Redo, refusals and a pre-options project.
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { createProjector } from './projection.js';
import { planePoint } from '../src/frames.js';

import { armFileChooser } from './file-chooser.js';
const status = (page, name) => page.locator('#status').getAttribute(`data-${name}`);
const features = async (page) => JSON.parse(await status(page, 'features') || '[]');
const ready = (page) => page.waitForFunction(() => document.querySelector('#status').dataset.state === 'ready', null, { timeout: 60000 });
const close = (a, b, t = 0.01) => assert.ok(Math.abs(a - b) <= t, `${a} vs ${b}`);
const RAD = Math.PI / 180;
async function screen(page, p) { return (await createProjector(page))(p); }
async function click(page, p, alt = true) { const q = await screen(page, p); if (alt) await page.keyboard.down('Alt'); await page.mouse.click(q.x, q.y); if (alt) await page.keyboard.up('Alt'); }
// The preview settles on the expected exact volume (and the panel has no refusal showing).
async function preview(page, volume, t = 0.05) {
  await page.waitForFunction(({ volume, t }) => {
    const s = document.querySelector('#status');
    return s.dataset.state === 'ready' && s.dataset.previewFeature && Math.abs(Number(s.dataset.previewVolume) - volume) <= t;
  }, { volume, t }, { timeout: 30000 }).catch(async (error) => {
    throw new Error(`${error.message}: preview ${await status(page, 'preview-volume')} (expected ${volume}), status "${await page.locator('#status').innerText()}"`);
  });
}
async function refused(page, pattern, panelError = '#extrude-error') {
  await page.waitForFunction(() => document.querySelector('#status').dataset.state === 'error', null, { timeout: 30000 });
  assert.match(await page.locator(panelError).innerText(), pattern, 'the refusal is visible in the panel');
}
async function sketchRectangle(page, a, b) {
  await page.getByRole('button', { name: 'Create Sketch', exact: true }).click();
  await page.locator('.plane-row[data-plane="XY"]').click();
  await page.locator('#sketch-panel[data-phase="draw"]').waitFor();
  await page.getByRole('button', { name: 'Rectangle', exact: true }).click();
  await click(page, planePoint('XY', ...a)); await click(page, planePoint('XY', ...b));
  await page.getByRole('button', { name: 'Finish Sketch', exact: true }).click();
  await page.waitForFunction(() => !document.querySelector('#viewport').dataset.sketchPhase); await ready(page);
}
async function sketchCircle(page, centre, radius) {
  await page.getByRole('button', { name: 'Create Sketch', exact: true }).click();
  await page.locator('.plane-row[data-plane="XY"]').click();
  await page.locator('#sketch-panel[data-phase="draw"]').waitFor();
  await page.locator('button[data-sketch-tool="circle"]').click();
  await click(page, planePoint('XY', ...centre)); await click(page, planePoint('XY', centre[0] + radius, centre[1]));
  await page.getByRole('button', { name: 'Finish Sketch', exact: true }).click();
  await page.waitForFunction(() => !document.querySelector('#viewport').dataset.sketchPhase); await ready(page);
}
// Finished sketches draw over the model; hide them so a later click reaches the intended profile or face.
async function hideSketches(page) {
  for (const box of await page.locator('#browser-sketches input[type="checkbox"]').all()) if (await box.isChecked()) await box.uncheck();
}
async function startProfileExtrude(page, inside) {
  await click(page, planePoint('XY', ...inside));
  await page.keyboard.press('e');
  await page.locator('#extrude-panel').waitFor({ state: 'visible' }); await ready(page);
}
// Drags an extrusion arrow (`gizmo` id) so its value in `field` becomes `target`; the canvas field follows and nothing commits.
async function dragTo(page, gizmo, label, field, target, factor = 1) {
  const data = await page.locator(`#${gizmo}`).evaluate((e) => {
    const r = e.getBoundingClientRect(), head = e.querySelector('.profile-extrude-head').getPointAtLength(0), axis = JSON.parse(e.dataset.axis);
    const q = { x: r.left + head.x - axis.x * 5, y: r.top + head.y - axis.y * 5 };
    return { q, axis, hit: document.elementFromPoint(q.x, q.y)?.closest('svg')?.id };
  });
  assert.equal(data.hit, gizmo, 'the real arrow owns the pressed pixel');
  const start = Number(await page.locator(field).inputValue());
  const count = (await features(page)).length;
  await page.keyboard.down('Alt'); await page.mouse.move(data.q.x, data.q.y); await page.mouse.down();
  // `factor` is how much value one millimetre of arrow travel is worth (2 for a Symmetric whole length).
  const delta = (target - start) / factor * data.axis.scale;
  await page.mouse.move(data.q.x + delta * data.axis.x, data.q.y + delta * data.axis.y, { steps: 5 });
  await page.mouse.up(); await page.keyboard.up('Alt');
  close(Number(await page.locator(field).inputValue()), target, 0.03);
  close(Number(await page.locator(`#${label} input`).inputValue()), target, 0.03);
  assert.equal((await features(page)).length, count, 'releasing a drag commits nothing');
}
// Drags a taper grip (in the gizmo `host`) `mm` model millimetres away from its arrow's shaft, Alt held for fine steps.
async function dragTaper(page, host, mm) {
  const data = await page.locator(host).evaluate((e) => {
    const grip = e.querySelector('[data-handle="taper"]'), r = grip.getBoundingClientRect(), side = JSON.parse(e.dataset.taperSide);
    const q = { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    return { q, side, scale: Number(e.dataset.taperScale), owner: document.elementFromPoint(q.x, q.y)?.closest('[data-handle]')?.dataset.handle };
  });
  assert.equal(data.owner, 'taper', 'the taper grip owns its pixel');
  const count = (await features(page)).length, px = mm / data.scale;
  await page.keyboard.down('Alt'); await page.mouse.move(data.q.x, data.q.y); await page.mouse.down();
  await page.mouse.move(data.q.x + data.side.x * px, data.q.y + data.side.y * px, { steps: 6 });
  await page.mouse.up(); await page.keyboard.up('Alt');
  assert.equal((await features(page)).length, count, 'releasing the taper grip commits nothing');
}
const exactRect = (w, h, z, deg) => { const t = Math.tan(deg * RAD); return w * h * z + (w + h) * t * z * z + 4 * t * t * z * z * z / 3; };

export async function exerciseExtrudeOptions(page, mode) {
  await page.reload(); await ready(page);
  // ---- Directions, taper, offset and a refusal, on a 20 × 10 profile with no body yet -----------------------------
  await sketchRectangle(page, [0, 0], [20, 10]);
  await startProfileExtrude(page, [10, 5]);
  await preview(page, 2000);
  assert.equal(await page.locator('#extrude-operation').inputValue(), 'new', 'a detached profile defaults to New Body');
  assert.equal(await page.locator('#profile-extrude-gizmo-2').isHidden(), true, 'One Side has one arrow');
  await page.locator('#extrude-direction').selectOption('two');
  assert.equal(await page.locator('#profile-extrude-gizmo-2 [data-handle="distance"]').count(), 1, 'Two Sides shows a second arrow');
  await preview(page, 4000);
  await page.locator('#extrude-distance2').fill('3'); await preview(page, 2600);
  await dragTo(page, 'profile-extrude-gizmo-2', 'profile-extrude-label-2', '#extrude-distance2', 6); await preview(page, 3200);
  await dragTo(page, 'profile-extrude-gizmo', 'profile-extrude-label', '#extrude-distance', 8); await preview(page, 2800);
  await page.locator('#extrude-taper').fill('-10'); await preview(page, exactRect(20, 10, 8, -10) + 1200, 0.05);
  await page.locator('#extrude-taper2').fill('5'); await preview(page, exactRect(20, 10, 8, -10) + exactRect(20, 10, 6, 5), 0.05);
  // The taper grip beside the side-1 arrow: moving it 8 tan 10° mm away from the shaft takes the side wall from -10° to 0°.
  await dragTaper(page, '#profile-extrude-gizmo', 8 * Math.tan(10 * RAD));
  close(Number(await page.locator('#extrude-taper').inputValue()), 0, 0.05);
  await preview(page, 1600 + exactRect(20, 10, 6, 5), 0.5);
  // ...and the side-2 grip edits side 2's own taper: 6 (tan 8° - tan 5°) mm further out makes it 8°.
  await dragTaper(page, '#profile-extrude-gizmo-2', 6 * (Math.tan(8 * RAD) - Math.tan(5 * RAD)));
  close(Number(await page.locator('#extrude-taper2').inputValue()), 8, 0.05);
  await page.locator('#extrude-taper').fill('-10'); await page.locator('#extrude-taper2').fill('5');
  await preview(page, exactRect(20, 10, 8, -10) + exactRect(20, 10, 6, 5), 0.05);
  await page.screenshot({ path: `.cache/${mode}-extrude-options-two-sides.png` });
  // A taper that closes the profile before the end is refused, visibly; correcting it recovers the preview.
  await page.locator('#extrude-taper').fill('-60'); await refused(page, /taper/i);
  await page.keyboard.press('Enter'); assert.equal(await page.locator('#extrude-panel').isVisible(), true, 'a refused candidate cannot be committed');
  await page.locator('#extrude-taper').fill('0'); await preview(page, 1600 + exactRect(20, 10, 6, 5), 0.05);
  await page.locator('#extrude-direction').selectOption('symmetric');
  assert.equal(await page.locator('#extrude-measurement').isVisible(), true);
  await page.locator('#extrude-distance').fill('4'); await preview(page, 1600);
  await page.locator('#extrude-measurement').selectOption('whole'); await preview(page, 800);
  await dragTo(page, 'profile-extrude-gizmo-2', 'profile-extrude-label-2', '#extrude-distance', 10, 2); await preview(page, 2000);
  await page.locator('#extrude-direction').selectOption('one');
  await page.locator('#extrude-start').selectOption('offset'); await page.locator('#extrude-offset').fill('2'); await page.locator('#extrude-distance').fill('5'); await preview(page, 1000);
  assert.deepEqual(JSON.parse(await status(page, 'preview-feature')).start, { type: 'offset', offset: 2 });
  await page.locator('#extrude-extent').selectOption('all'); await refused(page, /All finds no body/);
  await page.locator('#extrude-extent').selectOption('distance'); await preview(page, 1000);
  await page.locator('#extrude-start').selectOption('profile');
  await page.locator('#extrude-distance').fill('10'); await preview(page, 2000);
  await page.keyboard.press('Enter'); await page.locator('#extrude-panel').waitFor({ state: 'hidden' }); await ready(page);
  assert.equal((await features(page)).length, 2); close(Number(await status(page, 'volume')), 2000);
  await hideSketches(page);

  // ---- Intersect and All on an overlapping circle ----------------------------------------------------------------
  await sketchCircle(page, [10, 5], 3);
  await startProfileExtrude(page, [10, 5]);
  assert.equal(await page.locator('#extrude-operation').inputValue(), 'cut', 'an overlapping profile defaults to Cut');
  await page.locator('#extrude-operation').selectOption('intersect'); await preview(page, Math.PI * 9 * 10);
  assert.equal(await page.locator('#extrude-operation').inputValue(), 'intersect', 'a chosen operation sticks');
  await page.locator('#extrude-operation').selectOption('cut');
  await page.locator('#extrude-extent').selectOption('all'); await preview(page, 2000 - Math.PI * 9 * 10);
  await page.locator('#extrude-flip').check(); await refused(page, /All finds no body/);
  await page.locator('#extrude-flip').uncheck(); await preview(page, 2000 - Math.PI * 9 * 10);
  await page.keyboard.press('Enter'); await page.locator('#extrude-panel').waitFor({ state: 'hidden' }); await ready(page);
  const afterCut = 2000 - Math.PI * 9 * 10;
  close(Number(await status(page, 'volume')), afterCut);
  await hideSketches(page);
  // Timeline re-edit restores every option; Escape restores the accepted model.
  await page.locator('.timeline-feature').last().dblclick(); await page.locator('#extrude-panel').waitFor({ state: 'visible' });
  assert.equal(await page.locator('#extrude-extent').inputValue(), 'all');
  assert.equal(await page.locator('#extrude-operation').inputValue(), 'cut');
  await page.locator('#extrude-extent').selectOption('distance'); await page.locator('#extrude-distance').fill('4'); await preview(page, 2000 - Math.PI * 9 * 4);
  await page.keyboard.press('Escape'); await ready(page);
  close(Number(await status(page, 'volume')), afterCut);
  assert.deepEqual((await features(page)).at(-1).extent, { type: 'all' });

  // ---- To Object: a flat face (its plane), then the whole body (refused: it does not cover the profile) ------------
  await sketchRectangle(page, [30, 0], [40, 10]);
  await startProfileExtrude(page, [35, 5]);
  await page.locator('#extrude-extent').selectOption('object');
  assert.equal(await page.locator('#extrude-object').getAttribute('data-active'), 'true', 'choosing To Object starts picking');
  await click(page, [5, 2, 10], false);
  await page.waitForFunction(() => document.querySelector('#extrude-object').textContent === 'Face');
  await preview(page, afterCut + 1000);
  await page.locator('#extrude-object-body').check(); await refused(page, /does not cover|cannot reach/);
  await page.locator('#extrude-object-body').uncheck(); await preview(page, afterCut + 1000);
  await page.keyboard.press('Enter'); await page.locator('#extrude-panel').waitFor({ state: 'hidden' }); await ready(page);
  assert.equal((await features(page)).at(-1).extent.object.kind, 'face');
  await page.locator('#undo').click(); await ready(page); close(Number(await status(page, 'volume')), afterCut);
  await page.locator('#redo').click(); await ready(page); close(Number(await status(page, 'volume')), afterCut + 1000);
  await page.locator('.timeline-feature').last().dblclick(); await page.locator('#extrude-panel').waitFor({ state: 'visible' });
  assert.equal(await page.locator('#extrude-object').innerText(), 'Face', 'the picked object is restored on re-edit');
  // From Object: start on the XY origin plane picked in the canvas is the profile plane itself → same result.
  await page.locator('#extrude-start').selectOption('object');
  assert.equal(await page.locator('#extrude-start-object').getAttribute('data-active'), 'true');
  await page.keyboard.press('Escape'); await ready(page);
  close(Number(await status(page, 'volume')), afterCut + 1000);
  await hideSketches(page);

  // ---- Face Extrude with options and Intersect -------------------------------------------------------------------
  await click(page, [35, 5, 10], false); // the top face of the To Object body
  await page.keyboard.press('e'); await page.locator('#extrude-panel').waitFor({ state: 'visible' }); await ready(page);
  await page.locator('#extrude-direction').selectOption('symmetric');
  await page.locator('#extrude-distance').fill('2');
  await preview(page, afterCut + 1000 + 200);
  assert.equal(await page.locator('#extrude-gizmo-2 [data-handle="distance"]').count(), 1, 'face Extrude Symmetric shows the second arrow');
  // Face Extrude has the taper grip too: 2 tan 5° mm out makes the shared Symmetric taper 5°; back to 0 by typing.
  await dragTaper(page, '#face-gizmo', 2 * Math.tan(5 * RAD));
  close(Number(await page.locator('#extrude-taper').inputValue()), 5, 0.05);
  await page.waitForFunction((v) => Number(document.querySelector('#status').dataset.previewVolume) > v, afterCut + 1000 + 200, { timeout: 30000 });
  await page.locator('#extrude-taper').fill('0'); await preview(page, afterCut + 1000 + 200);
  await page.screenshot({ path: `.cache/${mode}-extrude-options-face.png` });
  await page.locator('#extrude-operation').selectOption('intersect'); await preview(page, afterCut + 200);
  await page.keyboard.press('Enter'); await page.locator('#extrude-panel').waitFor({ state: 'hidden' }); await ready(page);
  close(Number(await status(page, 'volume')), afterCut + 200);
  await page.locator('#undo').click(); await ready(page); close(Number(await status(page, 'volume')), afterCut + 1000);
  await page.screenshot({ path: `.cache/${mode}-extrude-options.png` });

  // ---- A project saved before the options existed opens and rebuilds identically -------------------------------
  page.once('dialog', (dialog) => dialog.accept());
  await armFileChooser(page);
  const chooser = page.waitForEvent('filechooser');
  await page.keyboard.press('Control+o');
  await (await chooser).setFiles(fileURLToPath(new URL('./fixtures/legacy-extrude-v1.foundry.json', import.meta.url)));
  await page.waitForFunction(() => JSON.parse(document.querySelector('#status').dataset.features || '[]').length === 8, null, { timeout: 60000 });
  await ready(page);
  close(Number(await status(page, 'volume')), 9900 - 336 * Math.PI, 1e-6);
  const legacy = await features(page);
  assert.ok(legacy.every((feature) => feature.taper === undefined && feature.direction === undefined && feature.extent === undefined));
  // Box Intersect (no longer a disabled option): a 10 × 10 box keeps only that part of the 40 × 30 × 7 plate; the other body stays.
  await page.locator('#create-box').click();
  await page.locator('.plane-row[data-plane="XY"]').click();
  await click(page, [0, 0, 0]); await click(page, [10, 10, 0]);
  await page.waitForFunction(() => document.querySelector('#status').dataset.editing === 'true');
  assert.equal(await page.locator('#panel-operation option[value="intersect"]').isDisabled(), false);
  await page.locator('#panel-operation').selectOption('intersect');
  await preview(page, 700 + 1500);
  await page.keyboard.press('Enter'); await page.waitForFunction(() => document.querySelector('#status').dataset.editing === 'false'); await ready(page);
  close(Number(await status(page, 'volume')), 2200);
  assert.equal((await features(page)).at(-1).operation, 'intersect');
  console.log(`PASS ${mode}: extrude options (two sides, symmetric half/whole, taper, offset, All, To Object face/body, Intersect, face Extrude, re-edit, undo/redo, refusals, legacy project)`);
}

// ---- Thin Extrude: a closed profile at each wall location, then an open sketch line picked on the canvas ----------------------
export async function exerciseThinExtrude(page, mode) {
  await page.reload(); await ready(page);
  await sketchRectangle(page, [0, 0], [20, 10]);
  await startProfileExtrude(page, [10, 5]);
  await preview(page, 2000);
  assert.equal(await page.locator('#extrude-thickness').isVisible(), false, 'the wall rows appear only with Thin');
  await page.locator('#extrude-thin').check();
  // Side 1 (inside) 1 mm: (200 - 18 x 8) x 10; Center: (21 x 11 - 19 x 9) x 10; Side 2 (outside, sharp corners): (22 x 12 - 200) x 10.
  await preview(page, 560);
  await page.locator('#extrude-location').selectOption('center'); await preview(page, 600);
  await page.locator('#extrude-location').selectOption('side2'); await preview(page, 640);
  await page.locator('#extrude-location').selectOption('side1');
  await page.locator('#extrude-thickness').fill('2'); await preview(page, (200 - 16 * 6) * 10);
  // Too thick for a 10 mm wide profile: refused in the panel, then recovered.
  await page.locator('#extrude-thickness').fill('6'); await refused(page, /thicker than the profile is wide/);
  await page.locator('#extrude-thickness').fill('2'); await preview(page, 1040);
  await page.keyboard.press('Enter'); await page.locator('#extrude-panel').waitFor({ state: 'hidden' }); await ready(page);
  close(Number(await status(page, 'volume')), 1040);
  assert.deepEqual((await features(page)).at(-1).thin, { thickness: 2, location: 'side1' });
  assert.match(await page.locator('.timeline-feature').last().getAttribute('title'), /Thin 2 mm Side 1/);
  await page.locator('#undo').click(); await ready(page); assert.equal((await features(page)).length, 1, 'Undo removes the thin extrude in one step');
  await page.locator('#redo').click(); await ready(page); close(Number(await status(page, 'volume')), 1040);
  await page.locator('.timeline-feature').last().dblclick(); await page.locator('#extrude-panel').waitFor({ state: 'visible' });
  assert.equal(await page.locator('#extrude-thin').isChecked(), true, 're-edit restores Thin');
  assert.equal(await page.locator('#extrude-thickness').inputValue(), '2');
  await page.keyboard.press('Escape'); await ready(page);
  await hideSketches(page);

  // An open line drawn from (30, 0) to (50, 0), picked as a sketch curve: E starts a Thin Extrude of it (Center, 1 mm by default).
  await page.getByRole('button', { name: 'Create Sketch', exact: true }).click();
  await page.locator('.plane-row[data-plane="XY"]').click();
  await page.locator('#sketch-panel[data-phase="draw"]').waitFor();
  await page.getByRole('button', { name: 'Line', exact: true }).click();
  await click(page, planePoint('XY', 30, 0)); await click(page, planePoint('XY', 50, 0));
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Finish Sketch', exact: true }).click();
  await page.waitForFunction(() => !document.querySelector('#viewport').dataset.sketchPhase); await ready(page);
  const onLine = await screen(page, planePoint('XY', 40, 0));
  await page.mouse.move(onLine.x, onLine.y);
  await page.waitForFunction(() => /^sketch:/.test(document.querySelector('#viewport').dataset.preselectEntity || ''), null, { timeout: 5000 });
  await page.mouse.click(onLine.x, onLine.y);
  await page.waitForFunction(() => JSON.parse(document.querySelector('#viewport').dataset.selectState || '{}').sketch?.length === 1, null, { timeout: 5000 });
  await page.keyboard.press('e');
  await page.locator('#extrude-panel').waitFor({ state: 'visible' }); await ready(page);
  assert.match(await page.locator('#extrude-profile').innerText(), /^1 sketch curve \(thin\)$/);
  assert.equal(await page.locator('#extrude-thin').isChecked(), true);
  assert.equal(await page.locator('#extrude-thin').isDisabled(), true, 'open curves are always extruded thin');
  await page.locator('#extrude-operation').selectOption('new');
  await preview(page, 1040 + 20 * 1 * 10);
  await page.locator('#extrude-thickness').fill('3'); await preview(page, 1040 + 20 * 3 * 10);
  await page.locator('#extrude-location').selectOption('side1'); await preview(page, 1040 + 600);
  await page.keyboard.press('Enter'); await page.locator('#extrude-panel').waitFor({ state: 'hidden' }); await ready(page);
  close(Number(await status(page, 'volume')), 1640);
  const stored = (await features(page)).at(-1);
  assert.deepEqual([stored.profiles, stored.curves.length, stored.thin], [[], 1, { thickness: 3, location: 'side1' }]);
  assert.match(await page.locator('.timeline-feature').last().getAttribute('title'), /1 curve · Thin 3 mm Side 1/);
  await page.screenshot({ path: `.cache/${mode}-extrude-thin.png` });

  // New Component: the extruded body goes into a new component of its own, in the same Undo step.
  const assembly = async () => JSON.parse(await status(page, 'assembly'));
  const componentsBefore = (await assembly()).components.length;
  await hideSketches(page);
  // Inside the hollow of the first thin wall (its inside runs x 2..18, y 2..8): 10 x 4 x 10, touching nothing.
  await sketchRectangle(page, [5, 3], [15, 7]);
  await startProfileExtrude(page, [10, 5]);
  await page.locator('#extrude-operation').selectOption('new-component');
  await preview(page, 1640 + 400);
  await page.keyboard.press('Enter'); await page.locator('#extrude-panel').waitFor({ state: 'hidden' }); await ready(page);
  const made = (await features(page)).at(-1);
  assert.equal(made.operation, 'new-component');
  const after = await assembly();
  assert.equal(after.components.length, componentsBefore + 1, 'a new component');
  const owner = after.owners.find((item) => item.body === made.id) ?? after.owners.find((item) => (item.bodies ?? []).includes(made.id));
  assert.ok(owner && owner.component !== 'root', `the new body belongs to the new component (${JSON.stringify(after.owners)})`);
  assert.match(await page.locator('.timeline-feature').last().getAttribute('title'), /New Component/);
  await page.locator('#undo').click(); await ready(page);
  assert.equal((await assembly()).components.length, componentsBefore, 'one Undo removes the step and its component');
  await page.locator('#redo').click(); await ready(page);
  assert.equal((await assembly()).components.length, componentsBefore + 1);
  console.log(`PASS ${mode}: thin extrude (closed profile Side 1 / Center / Side 2, too-thick refusal, undo/redo, re-edit; open sketch line picked on the canvas, locked Thin, Side 1; New Component with one Undo step)`);
}
