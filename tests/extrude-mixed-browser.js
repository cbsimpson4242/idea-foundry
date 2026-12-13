// Sketch profiles and flat faces in one Extrude (Fusion's mixed Extrude), by real pointer and keyboard input only: a profile Extrude
// takes a face clicked on the model (the chip and data-pick say so), the exact preview shows both prisms, the arrow drags them
// together, OK makes one timeline step and one Undo step; reopening the tile restores the mix, and clicks take items of either kind
// off and on again (the last face off leaves a profile Extrude, the last profile off a face Extrude); an upstream edit that moves the
// face is followed; a step inserted before it that takes the face away turns it into the repairable error, never into an Extrude of
// the profile alone. State is read from the data-* hooks on #status, #viewport and #extrude-panel. Screenshots land in
// .cache/extrude-mixed-<mode>-<name>.png.
import assert from 'node:assert/strict';
import { createProjector } from './projection.js';
import { planePoint } from '../src/frames.js';
import { originPlane } from './origin-pick.js';
import { nowhere, onlyIn } from './message-places.js';
import { startToEdit } from './box-tool-browser.js';
import { armFileChooser } from './file-chooser.js';

// The page's kernel workers hold their evaluation replies (meshes) while `window.__holdMeshes` is set, in arrival order, until the
// test lets them through (releaseMeshes): an Extrude then waits for the model before its step. Install with page.addInitScript.
// It also notes every real press and key press before the page's own handlers see it (`window.__presses`: whether the sketch layer's
// targets were off then, data-view-moving, and when; `window.__lastKey`: when the last key went down).
export function extrudeMixedInitScript() {
  window.__presses = [];
  window.addEventListener('pointerdown', (event) => {
    if (!event.isTrusted) return;
    window.__presses.push({ at: performance.now(), type: event.pointerType, moving: Boolean(document.querySelector('#sketch-layer')?.hasAttribute('data-view-moving')), target: event.target?.id || event.target?.nodeName });
  }, true);
  window.addEventListener('keydown', (event) => { if (event.isTrusted) window.__lastKey = performance.now(); }, true);
  const Native = window.Worker;
  window.__heldMeshes = [];
  window.Worker = class extends Native {
    constructor(url, options) {
      super(url, options);
      if (!/^occt-(model|single)$/.test(options?.name ?? '')) return;
      this.addEventListener('message', (event) => {
        if (window.__holdMeshes && event.data && 'mesh' in event.data) { event.stopImmediatePropagation(); window.__heldMeshes.push({ worker: this, data: event.data }); }
      });
    }
  };
}
const releaseMeshes = (page) => page.evaluate(() => { window.__holdMeshes = false; const held = window.__heldMeshes.splice(0); for (const { worker, data } of held) worker.dispatchEvent(new MessageEvent('message', { data })); return held.length; });
const status = (page) => page.locator('#status');
const panel = (page) => page.locator('#extrude-panel');
const read = async (page, name, fallback = null) => { const text = await status(page).getAttribute(`data-${name}`); return text === null ? fallback : JSON.parse(text); };
const ready = (page) => page.waitForFunction(() => document.querySelector('#status').dataset.state === 'ready', null, { timeout: 60000 });
const features = (page) => read(page, 'features', []);
const states = (page) => read(page, 'feature-states', []);
const draft = (page) => read(page, 'extrude-draft');
const pickIs = (page, pick) => page.locator(`#extrude-panel[data-pick="${pick}"]`).waitFor({ state: 'visible', timeout: 15000 });
const waitChip = (page, text) => page.waitForFunction((value) => document.querySelector('#extrude-profile').textContent === value, text, { timeout: 15000 });
const frames = (page, count = 3) => page.evaluate((n) => new Promise((done) => { const tick = (left) => (left ? requestAnimationFrame(() => tick(left - 1)) : done()); tick(n); }), count);
const waitVolume = (page, expected, what) => page.waitForFunction((volume) => {
  const s = document.querySelector('#status');
  return s.dataset.state === 'ready' && !s.dataset.extruding && s.dataset.editing === 'false' && Math.abs(Number(s.dataset.volume) - volume) < 0.5;
}, expected, { timeout: 30000 }).catch(async (error) => { throw new Error(`${what}: volume ${await status(page).getAttribute('data-volume')} (expected ${expected}) ${error.message}`); });
const waitPreview = (page, expected, what) => page.waitForFunction((volume) => {
  const s = document.querySelector('#status');
  return s.dataset.state === 'ready' && Math.abs(Number(s.dataset.previewVolume) - volume) < 0.5;
}, expected, { timeout: 30000 }).catch(async (error) => { throw new Error(`${what}: preview volume ${await status(page).getAttribute('data-preview-volume')} (expected ${expected}) ${error.message}`); });
const at = async (page, p) => (await createProjector(page))(p);
async function sketchClick(page, uv) {
  const q = await at(page, planePoint('XY', ...uv));
  await page.keyboard.down('Alt');
  await page.mouse.move(q.x, q.y, { steps: 2 });
  await page.mouse.click(q.x, q.y);
  await page.keyboard.up('Alt');
}
async function sketchRectangle(page, a, b) {
  await page.getByRole('button', { name: 'Create Sketch', exact: true }).click();
  await originPlane(page, 'XY').click();
  await page.locator('#sketch-panel[data-phase="draw"]').waitFor();
  await page.getByRole('button', { name: 'Rectangle', exact: true }).click();
  await sketchClick(page, a);
  await sketchClick(page, b);
}
// A click on the model at a 3D point (a face), the pointer arriving the way a person's does.
async function clickAt(page, p, modifiers = []) {
  const q = await at(page, p);
  await page.mouse.move(q.x - 4, q.y - 2);
  await page.mouse.move(q.x, q.y, { steps: 2 });
  for (const key of modifiers) await page.keyboard.down(key);
  await page.mouse.click(q.x, q.y);
  for (const key of modifiers.slice().reverse()) await page.keyboard.up(key);
}
// The closed profile drawn under a 3D point of its sketch plane, and a click on it.
// (The pointer is moved there until the profile is under it: after a view change the sketch layer's targets take no pointer until
// the view has been still for a frame or the pointer moves, sketch-ui.js data-view-moving.)
async function clickProfile(page, p) {
  let q, key = null;
  for (const end = Date.now() + 10000; !key && Date.now() <= end;) {
    if (q) await frames(page, 2);
    q = await at(page, p);
    await page.mouse.move(q.x, q.y, { steps: 3 });
    key = await page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.dataset?.profile ?? null, q);
  }
  assert.ok(key, `a closed profile is under the pointer at ${p}`);
  await page.mouse.click(q.x, q.y);
  return key;
}
async function arrowHead(page) {
  return page.evaluate(() => {
    const element = document.querySelector('#face-gizmo [data-handle="push"] .gz-shape');
    const rect = element.getBoundingClientRect();
    const x = rect.x + rect.width / 2; const y = rect.y + rect.height / 2;
    return { x, y, owner: document.elementFromPoint(x, y)?.closest('[data-handle]')?.dataset.handle };
  });
}

export async function exerciseExtrudeMixed(page, mode) {
  const shot = (name) => page.screenshot({ path: `.cache/extrude-mixed-${mode}-${name}.png` });

  // ---- 1. The part: a 30 x 20 rectangle extruded 10 (the base, its top face named), and a 10 x 10 rectangle beside it -------
  await sketchRectangle(page, [0, 0], [30, 20]);
  await page.keyboard.press('e');
  await pickIs(page, 'profiles');
  await ready(page);
  await page.locator('#extrude-distance').fill('10');
  await ready(page);
  await page.locator('#extrude-distance').press('Enter');
  await panel(page).waitFor({ state: 'hidden' });
  await waitVolume(page, 6000, 'the base');
  await sketchRectangle(page, [40, 0], [50, 10]);
  await page.getByRole('button', { name: 'Fit view' }).click().catch(() => {});

  // ---- 2. E lands in the profile Extrude of the new sketch; a click on the base's top face adds the face -----------------------
  await page.keyboard.press('e');
  await pickIs(page, 'profiles');
  await waitChip(page, '1 sketch profile');
  await ready(page);
  await page.mouse.move(8, 8);
  await frames(page);
  await clickAt(page, [15, 10, 10]);
  await pickIs(page, 'mixed');
  await waitChip(page, '1 sketch profile, 1 face');
  assert.equal(await panel(page).getAttribute('data-pick'), 'mixed');
  let candidate = await draft(page);
  assert.equal(candidate.type, 'extrude');
  assert.equal(candidate.sketch, (await features(page))[2].id, 'the profiles of the second sketch');
  assert.equal(candidate.profiles.length, 1);
  assert.equal(candidate.operation, 'new', 'the operation shown in the profile Extrude stays (apart from the model: New Body)');
  // The exact preview: the base, the face's prism (30 x 20 x 10) and the profile's (10 x 10 x 10) as new bodies.
  await waitPreview(page, 6000 + 6000 + 1000, 'the exact preview of both items');
  // The arrow stays on the profile, picked first: its head over the profile's centre, 10 mm up.
  const head = await arrowHead(page);
  assert.equal(head.owner, 'push', 'the arrow is the face gizmo\'s push arrow');
  // (The head's shape reaches past its tip, so it is compared with where it would stand on the face.)
  const onProfile = await at(page, [45, 5, 10]), onFace = await at(page, [15, 10, 20]);
  const gap = (q) => Math.hypot(head.x - q.x, head.y - q.y);
  assert.ok(gap(onProfile) < 100 && gap(onProfile) < gap(onFace) / 2, `the arrow stands on the profile (${JSON.stringify(head)} vs ${JSON.stringify(onProfile)}, the face ${JSON.stringify(onFace)})`);
  await page.mouse.move(8, 8);
  await shot('1-mixed-preview');
  console.log(`PASS ${mode}: a face clicked in a profile Extrude joins it; chip and data-pick say so; the exact preview shows both`);

  // ---- 3. A typed distance and a drag of the arrow move both items together ------------------------------------------------------
  await page.locator('#extrude-distance').fill('5');
  await waitPreview(page, 6000 + 3000 + 500, 'typed 5 mm');
  const grip = await arrowHead(page);
  const project = await createProjector(page);
  const a = project([45, 5, 5]), b = project([45, 5, 6]);
  const perMm = { x: b.x - a.x, y: b.y - a.y };
  await page.mouse.move(grip.x, grip.y);
  await page.mouse.down();
  await page.mouse.move(grip.x + perMm.x * 3, grip.y + perMm.y * 3, { steps: 6 });
  await frames(page, 2);
  await page.mouse.up();
  await ready(page);
  candidate = await draft(page);
  assert.ok(candidate.distance > 5.5, `the drag lengthened both (${candidate.distance} mm)`);
  await waitPreview(page, 6000 + 700 * candidate.distance, 'both prisms follow the drag');
  await page.locator('#extrude-distance').fill('5');
  await waitPreview(page, 6000 + 3500, 'typed back to 5 mm');
  console.log(`PASS ${mode}: the typed Distance and the dragged arrow move the profile and the face together`);

  // ---- 4. OK: one timeline step, one Undo step ----------------------------------------------------------------------------------
  const before = (await features(page)).length;
  await page.locator('#extrude-ok').click();
  await panel(page).waitFor({ state: 'hidden' });
  await waitVolume(page, 9500, 'committed');
  let list = await features(page);
  assert.equal(list.length, before + 1, 'one step');
  const made = list.at(-1);
  assert.equal(made.type, 'extrude');
  assert.equal(made.profiles.length, 1);
  assert.equal(made.body, list[1].id, 'the face of the base');
  assert.equal(await page.locator('.timeline-feature').count(), list.length, 'one tile');
  await page.locator('#undo').click();
  await waitVolume(page, 6000, 'undone');
  assert.equal((await features(page)).length, before);
  await page.locator('#redo').click();
  await waitVolume(page, 9500, 'redone');
  assert.deepEqual((await features(page)).at(-1), made);
  console.log(`PASS ${mode}: OK makes one timeline step; one Undo takes it away and Redo brings it back`);

  // ---- 5. Reopen: the mix is restored; the last face off leaves a profile Extrude, the last profile off a face Extrude -----------
  await page.locator('.timeline-feature').last().dblclick();
  await pickIs(page, 'mixed');
  await waitChip(page, '1 sketch profile, 1 face');
  await ready(page);
  await page.mouse.move(8, 8);
  await frames(page);
  await clickAt(page, [15, 10, 10]);
  await pickIs(page, 'profiles');
  await waitChip(page, '1 sketch profile');
  await waitPreview(page, 6000 + 500, 'the profile alone');
  assert.equal(await page.locator('#viewport').evaluate((node) => node.dataset.sketchPhase), 'extrude', 'a sketch-profile Extrude again');
  assert.equal(await draft(page), null, 'no face Extrude draft');
  await clickAt(page, [15, 10, 10]);
  await pickIs(page, 'mixed');
  await ready(page);
  const key = await clickProfile(page, [45, 5, 0]);
  await pickIs(page, 'faces');
  await waitChip(page, '1 face');
  await waitPreview(page, 6000 + 3000, 'the face alone');
  assert.equal((await draft(page)).sketch, undefined, 'a face Extrude again');
  await clickProfile(page, [45, 5, 0]);
  await pickIs(page, 'mixed');
  await waitChip(page, '1 sketch profile, 1 face');
  assert.deepEqual((await draft(page)).profiles, [key]);
  await page.locator('#extrude-distance').fill('4');
  await waitPreview(page, 6000 + 700 * 4, 'edited to 4 mm');
  await page.locator('#extrude-distance').press('Enter');
  await panel(page).waitFor({ state: 'hidden' });
  await waitVolume(page, 6000 + 2800, 'the edit');
  list = await features(page);
  assert.equal(list.length, before + 1, 'the edit replaced the step');
  assert.equal(list.at(-1).distance, 4);
  assert.equal(list.at(-1).sketch, made.sketch);
  await shot('2-edited');
  console.log(`PASS ${mode}: reopening restores the mix; items of either kind come off and on again; the edit is the same step`);

  // ---- 6. An upstream edit that moves the face: the step follows it --------------------------------------------------------------
  await page.locator('.timeline-feature').nth(1).dblclick();
  await pickIs(page, 'profiles');
  await ready(page);
  await page.locator('#extrude-distance').fill('15');
  await ready(page);
  await page.locator('#extrude-distance').press('Enter');
  await panel(page).waitFor({ state: 'hidden' });
  // The base 15 high, the face's prism 4 mm on its top (new body), the profile's 4 mm on XY.
  await waitVolume(page, 9000 + 2400 + 400, 'the face followed the taller base');
  assert.ok((await states(page)).every((item) => item.status === 'active'), 'every step builds');
  list = await features(page);
  assert.equal(list.at(-1).plane.offset, 15, 'the stored face is brought up to date');
  console.log(`PASS ${mode}: an upstream edit moves the face and the mixed step follows it`);

  // ---- 7. A step inserted before it takes the face away: the repairable error, never the profile alone -------------------------
  const marker = page.locator('.timeline-marker');
  await marker.focus();
  await page.keyboard.press('ArrowLeft');
  await waitVolume(page, 9000, 'rolled back before the mixed step');
  // Push the base's top in by 3 mm (a face Extrude Cut): its top face is now the cut's floor.
  await page.mouse.move(8, 8);
  await clickAt(page, [15, 10, 15]);
  await page.waitForFunction(() => JSON.parse(document.querySelector('#viewport').dataset.selection || '[]').length === 1, null, { timeout: 10000 });
  await page.mouse.move(8, 8);
  await page.keyboard.press('e');
  await pickIs(page, 'faces');
  await ready(page);
  await page.locator('#extrude-distance').fill('-3');
  await ready(page);
  await page.locator('#extrude-distance').press('Enter');
  await panel(page).waitFor({ state: 'hidden' });
  await waitVolume(page, 9000 - 1800, 'the base cut down');
  await marker.focus();
  await page.keyboard.press('End');
  await page.waitForFunction(() => JSON.parse(document.querySelector('#status').dataset.featureStates || '[]').at(-1)?.status === 'error', null, { timeout: 60000 });
  const failed = (await states(page)).at(-1);
  assert.match(failed.error, /face/i, `the error names the face (${failed.error})`);
  console.log(`  the error: ${failed.error}`);
  // A rebuild failure (docs/MESSAGES.md rule 2): said once, by the canvas notice (the timeline marks the step).
  await onlyIn(page, '#canvas-notice', /no longer/i, { timeout: 15000 });
  await waitVolume(page, 7200, 'the mixed step is not built from its profile alone');
  await shot('3-repairable');
  // Undo the inserted cut: the step builds again.
  await page.locator('#undo').click();
  await page.waitForFunction(() => JSON.parse(document.querySelector('#status').dataset.featureStates || '[]').every((item) => item.status === 'active' || item.status === 'future'), null, { timeout: 60000 });
  console.log(`PASS ${mode}: a face taken away upstream makes the mixed step a repairable error that names the face`);

  // ---- 8. Open sketch curves extrude thin on their own: a face clicked in that Extrude is refused, and the panel says why --------
  await page.mouse.move(8, 8);
  await ready(page);
  const onLine = await at(page, planePoint('XY', 45, 0));
  await page.mouse.move(onLine.x, onLine.y, { steps: 2 });
  await page.waitForFunction(() => /^sketch:/.test(document.querySelector('#viewport').dataset.preselectEntity || ''), null, { timeout: 5000 });
  await page.mouse.click(onLine.x, onLine.y);
  await page.waitForFunction(() => JSON.parse(document.querySelector('#viewport').dataset.selectState || '{}').sketch?.length === 1, null, { timeout: 5000 });
  await page.mouse.move(8, 8);
  await page.keyboard.press('e');
  await pickIs(page, 'curves');
  await ready(page);
  const count = (await features(page)).length;
  await clickAt(page, [15, 10, 19]);
  await page.waitForFunction(() => /a face cannot be added/.test(document.querySelector('#extrude-error').textContent), null, { timeout: 10000 });
  // An input problem (docs/MESSAGES.md rule 1): in the Extrude panel's line only, never also the status line or the canvas notice.
  await onlyIn(page, '#extrude-error', /a face cannot be added/, { timeout: 10000 });
  assert.equal(await panel(page).getAttribute('data-pick'), 'curves', 'still the Thin Extrude of the curve');
  assert.equal(await page.locator('#extrude-thin').isDisabled(), true);
  await shot('4-curves-refuse-face');
  await page.keyboard.press('Escape');
  await panel(page).waitFor({ state: 'hidden' });
  assert.equal((await features(page)).length, count);
  console.log(`PASS ${mode}: a Thin Extrude of open sketch curves refuses a face and says why`);
}

// A new mix's Objects (inferred: the faces' own bodies first, then the shown bodies its tools reach), shown in the panel; a tool that
// then reaches no listed body is refused in the panel's line only; and × beside the Profile chip clears the whole mix (faces and
// profiles) back to the empty Extrude. Runs on a fresh page.
export async function exerciseExtrudeMixedPanel(page, mode) {
  const shot = (name) => page.screenshot({ path: `.cache/extrude-mixed-${mode}-${name}.png` });
  const targets = () => page.locator('#viewport').evaluate((node) => node.dataset.extrudeTargets ?? null).catch(() => null);
  const waitTargets = (value) => page.waitForFunction((want) => document.querySelector('[data-extrude-targets]')?.dataset.extrudeTargets === want, value, { timeout: 30000 })
    .catch(async (error) => { throw new Error(`Objects ${await targets()} (expected ${value}): ${error.message}`); });

  // ---- 1. A base (30 x 20 x 10), a block apart (x 40..50, 10 high) and a rectangle touching the block's right wall ------------
  await sketchRectangle(page, [0, 0], [30, 20]);
  await page.keyboard.press('e');
  await pickIs(page, 'profiles');
  await ready(page);
  await page.locator('#extrude-distance').fill('10');
  await ready(page);
  await page.locator('#extrude-distance').press('Enter');
  await panel(page).waitFor({ state: 'hidden' });
  await waitVolume(page, 6000, 'the base');
  await sketchRectangle(page, [40, 0], [50, 10]);
  await page.keyboard.press('e');
  await pickIs(page, 'profiles');
  await ready(page);
  await page.locator('#extrude-distance').fill('10');
  await ready(page);
  await page.locator('#extrude-distance').press('Enter');
  await panel(page).waitFor({ state: 'hidden' });
  await waitVolume(page, 7000, 'the block apart');
  const list = await features(page);
  const [base, block] = [list[1].id, list[3].id];
  await sketchRectangle(page, [50, 0], [55, 10]);
  await page.getByRole('button', { name: 'Fit view' }).click().catch(() => {});

  // ---- 2. Its profile Extrude touches the block: Join, Objects the block. A click on the base's top makes the mix ------------------
  await page.keyboard.press('e');
  await pickIs(page, 'profiles');
  await ready(page);
  await page.locator('#extrude-distance').fill('10');
  await waitTargets(JSON.stringify([block]));
  assert.equal(await page.locator('#extrude-operation').inputValue(), 'join', 'touching the block: Join');
  await page.mouse.move(8, 8);
  await frames(page);
  const count = (await features(page)).length;
  await clickAt(page, [15, 10, 10]);
  await pickIs(page, 'mixed');
  await waitChip(page, '1 sketch profile, 1 face');
  await ready(page);
  // The face's own body first, then the shown body the profile's tool reaches; the panel's Objects says so.
  await waitTargets(JSON.stringify([base, block]));
  await page.locator('#extrude-objects-row').waitFor({ state: 'visible', timeout: 10000 });
  assert.equal(await page.locator('#extrude-objects').textContent(), '2 bodies');
  assert.deepEqual((await draft(page)).targets, [base, block], 'the candidate lists them');
  // The exact preview: the base 20 high (its top pushed 10), the block with the 5 x 10 x 10 tab joined on.
  await waitPreview(page, 6000 + 6000 + 1000 + 500, 'the exact preview of the mix');
  await shot('5-objects');
  console.log(`PASS ${mode}: a new mix's Objects are inferred (the face's body, then the body its profile reaches) and shown in the panel`);

  // ---- 3. The block taken out of Objects: the profile's tool reaches no listed body. Refused in the panel's line only ------------
  await page.locator('#extrude-objects').click();
  await page.waitForFunction(() => document.querySelector('[data-extrude-objects="picking"]'), null, { timeout: 10000 });
  await clickAt(page, [45, 5, 10]);
  await waitTargets(JSON.stringify([base]));
  const refusal = /touch or overlap one of the bodies in Objects/;
  await onlyIn(page, '#extrude-error', refusal, { timeout: 30000 });
  await shot('6-no-listed-body');
  // Listed again: the refusal goes from every place.
  await clickAt(page, [45, 5, 10]);
  await waitTargets(JSON.stringify([base, block]));
  await nowhere(page, refusal, { timeout: 30000 });
  await page.locator('#extrude-objects').click();
  await page.waitForFunction(() => !document.querySelector('[data-extrude-objects="picking"]'), null, { timeout: 10000 });
  console.log(`PASS ${mode}: a tool that reaches no listed body is refused once, in the Extrude panel's line, and the refusal clears`);

  // ---- 4. × beside the chip clears the mix: the empty Extrude, nothing picked, no draft, no step ---------------------------------
  const clear = page.locator('#extrude-profile-clear');
  assert.equal(await clear.isVisible(), true, 'a new mix offers ×');
  await clear.click();
  await pickIs(page, 'none');
  await waitChip(page, 'Select');
  assert.equal(await draft(page), null, 'no face Extrude draft');
  assert.notEqual(await page.locator('#viewport').evaluate((node) => node.dataset.sketchPhase), 'extrude', 'no sketch-profile Extrude either');
  assert.equal(await page.locator('#extrude-profile-clear').isVisible(), false);
  assert.equal(await page.locator('svg [data-profile].selected').count(), 0, 'no profile drawn picked');
  // A profile picked now starts a fresh sketch-profile Extrude: neither the face nor the old profile comes back.
  await clickProfile(page, [52.5, 5, 0]);
  await pickIs(page, 'profiles');
  await waitChip(page, '1 sketch profile');
  await page.keyboard.press('Escape');
  await panel(page).waitFor({ state: 'hidden' });
  assert.equal((await features(page)).length, count, 'no step was made');
  await waitVolume(page, 7000, 'the model as it was');
  console.log(`PASS ${mode}: × beside the Profile chip clears a mix to the empty Extrude`);
}

// A stored step of one kind reopened and given an item of the other: a sketch-profile Extrude gaining a face hands its draft over to
// the face Extrude (the draft is still the stored profile step until the first preview replaces it), and a face Extrude gaining a
// profile stays the same session. Either way the panel is the mix, OK replaces the step (one Undo step), Undo and Redo bring back
// each kind, reopening restores the mix, and Esc half way leaves the stored step exactly as it was. Runs on a fresh page.
export async function exerciseExtrudeMixedHandover(page, mode) {
  const shot = (name) => page.screenshot({ path: `.cache/extrude-mixed-${mode}-${name}.png` });
  const sketchPhase = () => page.locator('#viewport').evaluate((node) => node.dataset.sketchPhase ?? null);
  // No draft left behind without a panel: either the Extrude panel is open on a draft one of the two Extrudes owns, or there is none.
  const settled = async (what) => {
    await page.waitForFunction(() => {
      const s = document.querySelector('#status');
      return !s.dataset.extruding && !s.dataset.openCommand && s.dataset.editing === 'false' && document.querySelector('#viewport').dataset.sketchPhase !== 'extrude';
    }, null, { timeout: 30000 }).catch(async (error) => { throw new Error(`${what}: a command is left open (${await status(page).getAttribute('data-open-command')}): ${error.message}`); });
  };

  // ---- 1. A base (30 x 20 x 10) and a block apart (x 40..50, 10 high), each the sketch-profile Extrude of its rectangle --------------
  await sketchRectangle(page, [0, 0], [30, 20]);
  await page.keyboard.press('e');
  await pickIs(page, 'profiles');
  await ready(page);
  await page.locator('#extrude-distance').fill('10');
  await ready(page);
  await page.locator('#extrude-distance').press('Enter');
  await panel(page).waitFor({ state: 'hidden' });
  await waitVolume(page, 6000, 'the base');
  await sketchRectangle(page, [40, 0], [50, 10]);
  await page.keyboard.press('e');
  await pickIs(page, 'profiles');
  await ready(page);
  await page.locator('#extrude-distance').fill('10');
  await ready(page);
  await page.locator('#extrude-operation').selectOption('new');
  await ready(page);
  await page.locator('#extrude-distance').press('Enter');
  await panel(page).waitFor({ state: 'hidden' });
  await waitVolume(page, 7000, 'the block');
  await page.getByRole('button', { name: 'Fit view' }).click().catch(() => {});
  const stored = await features(page);
  assert.equal(stored[3].type, 'profile-extrude', 'the block is a stored sketch-profile Extrude');

  // ---- 2. The block's step reopened, the base's top clicked: the mix, with the stored step's draft handed over --------------------
  const reopenProfile = async () => {
    await page.locator('.timeline-feature').nth(3).dblclick();
    await pickIs(page, 'profiles');
    await waitChip(page, '1 sketch profile');
    await ready(page);
    await page.mouse.move(8, 8);
    await frames(page);
    await clickAt(page, [15, 10, 10]);
    await pickIs(page, 'mixed');
    await waitChip(page, '1 sketch profile, 1 face');
    const candidate = await draft(page);
    assert.ok(candidate, 'the face Extrude owns the draft');
    assert.equal(candidate.type, 'extrude');
    assert.equal(candidate.id, stored[3].id, 'the same step');
    assert.deepEqual(candidate.profiles, stored[3].profiles);
    assert.equal(candidate.operation, 'new', 'its operation stays');
    assert.notEqual(await sketchPhase(), 'extrude', 'the sketch-profile Extrude has handed it over');
    // The base, the face's prism (30 x 20 x 10) and the block, each a body.
    await waitPreview(page, 6000 + 6000 + 1000, 'the reopened profile step with the face');
  };
  await reopenProfile();
  await shot('7-profile-step-gains-face');
  // Esc half way: the stored step is untouched.
  await page.keyboard.press('Escape');
  await panel(page).waitFor({ state: 'hidden' });
  await settled('Esc on a profile step that gained a face');
  assert.deepEqual(await features(page), stored, 'Esc leaves the stored step as it was');
  await waitVolume(page, 7000, 'the model as it was');
  // Again, then OK: the step is replaced by the mix, one Undo step.
  await reopenProfile();
  await page.locator('#extrude-ok').click();
  await panel(page).waitFor({ state: 'hidden' });
  await settled('OK on a profile step that gained a face');
  await waitVolume(page, 13000, 'the mix committed');
  let list = await features(page);
  assert.equal(list.length, stored.length, 'the step was replaced, not added');
  assert.equal(list[3].type, 'extrude');
  assert.equal(list[3].id, stored[3].id);
  assert.equal(list[3].body, stored[1].id, 'the face of the base');
  const mixedStep = list[3];
  await page.locator('#undo').click();
  await waitVolume(page, 7000, 'undone');
  assert.deepEqual(await features(page), stored, 'Undo restores the sketch-profile step');
  await page.locator('#redo').click();
  await waitVolume(page, 13000, 'redone');
  assert.deepEqual((await features(page))[3], mixedStep);
  await page.locator('.timeline-feature').nth(3).dblclick();
  await pickIs(page, 'mixed');
  await waitChip(page, '1 sketch profile, 1 face');
  await page.keyboard.press('Escape');
  await panel(page).waitFor({ state: 'hidden' });
  await settled('Esc on the reopened mix');
  console.log(`PASS ${mode}: a stored sketch-profile Extrude gains a face: Esc leaves it, OK replaces it, Undo, Redo and reopening follow`);

  // ---- 3. A stored face Extrude gaining a profile -----------------------------------------------------------------------------------
  await page.locator('#undo').click();
  await waitVolume(page, 7000, 'back to the two sketch-profile steps');
  // A rectangle across the base's right wall (x 25..35, y 2..8: clicked corners are not exact, so it overlaps rather than meets the
  // wall), finished as a sketch; the base's top pushed up 5 (a face Extrude, Join).
  await sketchRectangle(page, [25, 2], [35, 8]);
  await page.getByRole('button', { name: 'Finish Sketch', exact: true }).click();
  await page.locator('#sketch-panel').waitFor({ state: 'hidden' });
  await ready(page);
  await page.mouse.move(8, 8);
  await clickAt(page, [15, 10, 10]);
  await page.waitForFunction(() => JSON.parse(document.querySelector('#viewport').dataset.selection || '[]').length === 1, null, { timeout: 10000 });
  await page.mouse.move(8, 8);
  await page.keyboard.press('e');
  await pickIs(page, 'faces');
  await ready(page);
  await page.locator('#extrude-distance').fill('5');
  await ready(page);
  await page.locator('#extrude-distance').press('Enter');
  await panel(page).waitFor({ state: 'hidden' });
  await waitVolume(page, 10000, 'the base pushed up 5');
  const faced = await features(page);
  const at5 = faced.length - 1;
  assert.equal(faced[at5].type, 'extrude');
  assert.equal(faced[at5].sketch, undefined, 'a face Extrude');
  const reopenFace = async () => {
    await page.locator('.timeline-feature').nth(at5).dblclick();
    await pickIs(page, 'faces');
    await waitChip(page, '1 face');
    await ready(page);
    await clickProfile(page, [32.5, 5, 0]);
    await pickIs(page, 'mixed');
    await waitChip(page, '1 sketch profile, 1 face');
    const candidate = await draft(page);
    assert.equal(candidate.id, faced[at5].id);
    assert.equal(candidate.sketch, faced[4].id, 'the profile of the new sketch');
    // The base 15 high and the 5 x 6 x 5 tab out of its wall, joined; the block.
    await waitPreview(page, 9000 + 150 + 1000, 'the reopened face step with the profile');
  };
  await reopenFace();
  await page.keyboard.press('Escape');
  await panel(page).waitFor({ state: 'hidden' });
  await settled('Esc on a face step that gained a profile');
  assert.deepEqual(await features(page), faced, 'Esc leaves the stored face step as it was');
  await waitVolume(page, 10000, 'the model as it was');
  await reopenFace();
  await page.keyboard.press('Enter');
  await panel(page).waitFor({ state: 'hidden' });
  await settled('Enter on a face step that gained a profile');
  await waitVolume(page, 10150, 'the mix committed');
  list = await features(page);
  assert.equal(list.length, faced.length, 'the step was replaced');
  assert.equal(list[at5].sketch, faced[4].id);
  const mixedFace = list[at5];
  await page.locator('#undo').click();
  await waitVolume(page, 10000, 'undone');
  assert.deepEqual(await features(page), faced, 'Undo restores the face step');
  await page.locator('#redo').click();
  await waitVolume(page, 10150, 'redone');
  assert.deepEqual((await features(page))[at5], mixedFace);
  await page.locator('.timeline-feature').nth(at5).dblclick();
  await pickIs(page, 'mixed');
  await waitChip(page, '1 sketch profile, 1 face');
  await shot('8-face-step-gains-profile');
  await page.keyboard.press('Escape');
  await panel(page).waitFor({ state: 'hidden' });
  await settled('Esc on the reopened mix');
  console.log(`PASS ${mode}: a stored face Extrude gains a profile: Esc leaves it, Enter replaces it, Undo, Redo and reopening follow`);
}

// Two checks on a mix whose profile was picked first, so that its arrow stands on the profile (sketch plane XY, normal Z) while its
// first face is a side wall (normal -Y): the Distance typed in the field at the arrow is the arrow's (its axis letter is Z), and
// Enter pressed at once after a click on another profile (before that pick's preview has come back), twice, commits once, with the
// Objects worked out for the candidate with that profile, not the list from before it. Runs on a fresh page.
export async function exerciseExtrudeMixedConfirm(page, mode) {
  const shot = (name) => page.screenshot({ path: `.cache/extrude-mixed-${mode}-${name}.png` });
  const waitTargets = (value) => page.waitForFunction((want) => document.querySelector('[data-extrude-targets]')?.dataset.extrudeTargets === want, value, { timeout: 30000 })
    .catch(async (error) => { throw new Error(`Objects ${await page.locator('#viewport').evaluate((node) => node.dataset.extrudeTargets ?? null).catch(() => null)} (expected ${value}): ${error.message}`); });
  const block = async (a, b, operation) => {
    await sketchRectangle(page, a, b);
    await page.keyboard.press('e');
    await pickIs(page, 'profiles');
    await ready(page);
    await page.locator('#extrude-distance').fill('10');
    await ready(page);
    if (operation) { await page.locator('#extrude-operation').selectOption(operation); await ready(page); }
    await page.locator('#extrude-distance').press('Enter');
    await panel(page).waitFor({ state: 'hidden' });
  };

  // ---- 1. A base A (30 x 20 x 10) and blocks B (x 40..50, y 0..10) and C (x 40..50, y 20..30), 10 high; a sketch on XY with two
  // rectangles across their right walls (x 48..55), y 2..8 (B) and y 22..28 (C) --------------------------------------------------
  await block([0, 0], [30, 20]);
  await waitVolume(page, 6000, 'A');
  await block([40, 0], [50, 10], 'new');
  await waitVolume(page, 7000, 'B');
  await block([40, 20], [50, 30], 'new');
  await waitVolume(page, 8000, 'C');
  const [a, b, c] = (await features(page)).filter((feature) => feature.type === 'profile-extrude').map((feature) => feature.id);
  await sketchRectangle(page, [48, 2], [55, 8]);
  await page.getByRole('button', { name: 'Rectangle', exact: true }).click();
  await sketchClick(page, [48, 22]);
  await sketchClick(page, [55, 28]);
  await page.waitForFunction(() => /2 closed profiles/.test(document.querySelector('#sketch-panel')?.textContent ?? ''), null, { timeout: 10000 });
  await page.getByRole('button', { name: 'Finish Sketch', exact: true }).click();
  await page.locator('#sketch-panel').waitFor({ state: 'hidden' });
  await ready(page);
  await page.getByRole('button', { name: 'Fit view' }).click().catch(() => {});

  // ---- 2. The profile across B first (Join, 10), then A's front wall: the mix, Objects A then B, the arrow on the profile -----------
  await page.mouse.move(8, 8);
  await page.keyboard.press('e');
  await pickIs(page, 'none');
  await clickProfile(page, [52, 5, 0]);
  await pickIs(page, 'profiles');
  await ready(page);
  await page.locator('#extrude-operation').selectOption('join');
  await ready(page);
  await page.locator('#extrude-distance').fill('10');
  await waitTargets(JSON.stringify([b]));
  await page.mouse.move(8, 8);
  await frames(page);
  await clickAt(page, [15, 0, 5]);
  await pickIs(page, 'mixed');
  await waitChip(page, '1 sketch profile, 1 face');
  await waitTargets(JSON.stringify([a, b]));
  assert.equal((await draft(page)).plane.axis, 'y', 'the first face is A\'s front wall');
  // A 10 longer towards -Y (3000), the 5 x 6 x 10 tab out of B (300).
  await waitPreview(page, 8000 + 3000 + 300, 'the mix');

  // ---- 3. The Distance typed at the arrow: the field is the arrow's (axis Z, the profile's normal), and the value lands -------------
  const field = page.locator('.gizmo-field .gf-slot:not([hidden]) input').first();
  await field.waitFor({ state: 'visible', timeout: 15000 });
  assert.equal(await page.locator('.gizmo-field .gf-slot:not([hidden]) .gf-axis').first().getAttribute('data-axis'), '2', 'the field at the arrow takes the arrow\'s plane (Z), not the first face\'s (Y)');
  await field.fill('8');
  await page.waitForFunction(() => JSON.parse(document.querySelector('#status').dataset.extrudeDraft || 'null')?.distance === 8, null, { timeout: 15000 });
  assert.equal(await page.locator('#extrude-distance').inputValue(), '8', 'the panel shows the typed value');
  await waitPreview(page, 8000 + 2400 + 240, 'typed 8 at the arrow');
  await shot('9-field-at-arrow');
  console.log(`PASS ${mode}: the Distance typed at a mix's arrow on a profile is the arrow's (its axis), and both items follow it`);

  // ---- 4. The profile across C clicked and Enter pressed at once: committed with C in Objects -----------------------------------
  const before = (await features(page)).length;
  const q = await at(page, [52, 25, 0]);
  await page.mouse.move(q.x, q.y, { steps: 3 });
  assert.ok(await page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.dataset?.profile ?? null, q), 'the profile across C is under the pointer');
  await page.mouse.click(q.x, q.y);
  // (A second Enter while the first waits for those Objects waits for it: still one step.)
  await page.keyboard.press('Enter');
  await page.keyboard.press('Enter');
  await panel(page).waitFor({ state: 'hidden', timeout: 30000 }).catch(async (error) => {
    throw new Error(`Enter did not commit (${await page.locator('#extrude-error').textContent()}): ${error.message}`);
  });
  // A, B and C each with its tab (240 each at 8 mm): every tool fused, nothing refused.
  await waitVolume(page, 8000 + 2400 + 240 + 240, 'committed with both profiles');
  const list = await features(page);
  assert.equal(list.length, before + 1, 'one step');
  const made = list.at(-1);
  assert.equal(made.profiles.length, 2, 'both profiles');
  assert.deepEqual(made.targets, [a, b, c], 'the Objects worked out with the second profile: A, B and C');
  assert.ok((await states(page)).every((item) => item.status === 'active'), 'every step builds');
  console.log(`PASS ${mode}: Enter at once after a pick commits the Objects worked out for that pick`);

  // ---- 5. A mix that Joins with a negative distance, taken down to one kind: the faces alone follow a face Extrude's rule (Join
  // points out: the distance turns positive), the profiles alone keep it (a profile Extrude Joins either way) ---------------------
  const reopenNegative = async () => {
    await page.locator('.timeline-feature').last().dblclick();
    await pickIs(page, 'mixed');
    await waitChip(page, '2 sketch profiles, 1 face');
    await ready(page);
    await page.locator('#extrude-distance').fill('-3');
    await page.waitForFunction(() => JSON.parse(document.querySelector('#status').dataset.extrudeDraft || 'null')?.distance === -3, null, { timeout: 15000 });
    assert.equal(await page.locator('#extrude-operation').inputValue(), 'join', 'a mix keeps Join with a negative distance');
  };
  await reopenNegative();
  await clickProfile(page, [52, 5, 0]);
  await waitChip(page, '1 sketch profile, 1 face');
  await clickProfile(page, [52, 25, 0]);
  await pickIs(page, 'faces');
  await waitChip(page, '1 face');
  await page.waitForFunction(() => JSON.parse(document.querySelector('#status').dataset.extrudeDraft || 'null')?.distance === 3, null, { timeout: 15000 })
    .catch(async (error) => { throw new Error(`the faces alone: distance ${(await draft(page))?.distance} (expected 3): ${error.message}`); });
  assert.equal(await page.locator('#extrude-distance').inputValue(), '3');
  assert.equal(await page.locator('#extrude-operation').inputValue(), 'join');
  // A pushed out 3 towards -Y: a valid face Join, no message.
  await waitPreview(page, 8000 + 900, 'the faces alone, Join 3');
  await nowhere(page, /Join extrudes outward/, { timeout: 5000 });
  await page.keyboard.press('Escape');
  await panel(page).waitFor({ state: 'hidden' });
  assert.deepEqual((await features(page)).at(-1), made, 'Esc leaves the stored mix');
  await reopenNegative();
  await page.mouse.move(8, 8);
  await frames(page);
  // (Away from the arrow, which a reopened step has at the face's centre.)
  await clickAt(page, [26, 0, 2]);
  await pickIs(page, 'profiles');
  await waitChip(page, '2 sketch profiles');
  assert.equal(await page.locator('#extrude-distance').inputValue(), '-3', 'the profiles alone keep the negative distance');
  assert.equal(await page.locator('#extrude-operation').inputValue(), 'join');
  // Both 7 x 6 x 3 tabs under B and C, joined to them.
  await waitPreview(page, 8000 + 126 + 126, 'the profiles alone, Join -3');
  await page.keyboard.press('Escape');
  await panel(page).waitFor({ state: 'hidden' });
  assert.deepEqual((await features(page)).at(-1), made, 'Esc leaves the stored mix');
  await waitVolume(page, 8000 + 2400 + 240 + 240, 'the model as it was');
  console.log(`PASS ${mode}: a mix with Join and a negative distance taken down to its faces turns the distance positive, to its profiles keeps it`);
}

// Which sketches an open Extrude offers profiles of: only those before its step. A box; a sketch on XY beside it (it depends on
// nothing after it) extruded as a block; the box's top pushed up by a face Extrude; a sketch drawn on that new top. Reopening the
// face Extrude: the later sketch's profile takes neither hover nor clicks (a click there reaches the face under it, here taking the
// top face off), the earlier sketch's profile is still offered. Reopening the block's profile Extrude: its own sketch is offered, the
// later one is not. Runs on a fresh page.
export async function exerciseExtrudeMixedOrder(page, mode) {
  const shot = (name) => page.screenshot({ path: `.cache/extrude-mixed-${mode}-${name}.png` });
  // The sketches whose profiles are the elements under 3D points, read in one frame (null: none takes the pointer there).
  const profileSketchesAt = async (...points) => {
    const project = await createProjector(page);
    return page.evaluate((qs) => qs.map(({ x, y }) => { const node = document.elementFromPoint(x, y); return node?.dataset?.profile ? node.closest('[data-sketch]')?.dataset.sketch ?? null : null; }), points.map(project));
  };
  // Waits until the profile of sketch `expected` takes the pointer at `p`, then returns the sketches under `others` read in the same
  // frame. After Finish Sketch (the camera restored, the canvas grown as the sketch panel closes) or a step reopened, the sketch
  // layer's targets take no pointer until a frame has passed with the view still (sketch-ui.js, data-view-moving), so a read at
  // once can find nothing there; a positive read first also makes a read of a sketch that must take no pointer mean something.
  const profileSketchIs = async (p, expected, what, others = []) => {
    let shown;
    for (const end = Date.now() + 15000; ;) {
      shown = await profileSketchesAt(p, ...others);
      if (shown[0] === expected || Date.now() > end) break;
      await frames(page, 2);
    }
    assert.equal(shown[0], expected, what);
    return shown.slice(1);
  };
  const worldClick = async (p) => {
    const q = await at(page, p);
    await page.keyboard.down('Alt');
    await page.mouse.move(q.x, q.y, { steps: 2 });
    await page.mouse.click(q.x, q.y);
    await page.keyboard.up('Alt');
  };

  // ---- 1. The box (30 x 20 x 25), the block's sketch on XY (x 40..50, y 0..10) and its profile Extrude (10 high, New Body) ---------
  await startToEdit(page, { a: [0, 0], b: [30, 20] });
  await page.keyboard.press('Enter');
  await waitVolume(page, 15000, 'the box');
  await sketchRectangle(page, [40, 0], [50, 10]);
  await page.keyboard.press('e');
  await pickIs(page, 'profiles');
  await ready(page);
  await page.locator('#extrude-distance').fill('10');
  await ready(page);
  await page.locator('#extrude-operation').selectOption('new');
  await ready(page);
  await page.locator('#extrude-distance').press('Enter');
  await panel(page).waitFor({ state: 'hidden' });
  await waitVolume(page, 16000, 'the block');
  await page.getByRole('button', { name: 'Fit view' }).click().catch(() => {});

  // ---- 2. Extrude1: the box's top pushed up 5. Then a sketch on the new top (z 30) with a rectangle x 5..12, y 5..12 ---------------
  await page.mouse.move(8, 8);
  await clickAt(page, [15, 10, 25]);
  await page.waitForFunction(() => JSON.parse(document.querySelector('#viewport').dataset.selection || '[]').length === 1, null, { timeout: 10000 });
  await page.mouse.move(8, 8);
  await page.keyboard.press('e');
  await pickIs(page, 'faces');
  await ready(page);
  await page.locator('#extrude-distance').fill('5');
  await ready(page);
  await page.locator('#extrude-distance').press('Enter');
  await panel(page).waitFor({ state: 'hidden' });
  await waitVolume(page, 19000, 'the top pushed up');
  await page.getByRole('button', { name: 'Create Sketch', exact: true }).click();
  await clickAt(page, [20, 15, 30]);
  await page.locator('#sketch-panel[data-phase="draw"]').waitFor();
  await page.getByRole('button', { name: 'Rectangle', exact: true }).click();
  await worldClick([5, 5, 30]);
  await worldClick([12, 12, 30]);
  await page.waitForFunction(() => /1 closed profile/.test(document.querySelector('#sketch-panel')?.textContent ?? ''), null, { timeout: 10000 });
  await page.getByRole('button', { name: 'Finish Sketch', exact: true }).click();
  await page.locator('#sketch-panel').waitFor({ state: 'hidden' });
  await ready(page);
  const stored = await features(page);
  assert.deepEqual(stored.map((feature) => feature.type), ['box', 'sketch', 'profile-extrude', 'extrude', 'sketch']);
  const [, early, , , late] = stored.map((feature) => feature.id);
  const onLate = [8.5, 8.5, 30];
  const onEarly = [45, 5, 0];
  await profileSketchIs(onLate, late, 'idle: the new sketch\'s profile takes the pointer');

  // ---- 3. Extrude1 reopened: the later sketch is not offered, the earlier one is; a click on the later profile reaches the face ----
  await page.locator('.timeline-feature').nth(3).dblclick();
  await pickIs(page, 'faces');
  await waitChip(page, '1 face');
  await ready(page);
  await page.mouse.move(8, 8);
  await frames(page);
  const [lateInFace] = await profileSketchIs(onEarly, early, 'the sketch before the step (on XY, on nothing the step makes) is offered', [onLate]);
  assert.notEqual(lateInFace, late, 'the sketch made after the step takes no pointer');
  // The box's front wall added; then a click where the later profile lies over the top face takes the top face off.
  await clickAt(page, [15, 0, 10]);
  await waitChip(page, '2 faces');
  await ready(page);
  await clickAt(page, onLate);
  await waitChip(page, '1 face');
  const candidate = await draft(page);
  assert.equal(candidate.sketch, undefined, 'no profile was picked');
  assert.equal(candidate.plane.axis, 'y', 'the front wall is left');
  await ready(page);
  await nowhere(page, /no longer exists/, { timeout: 5000 });
  await shot('10-later-sketch-not-offered');
  await page.keyboard.press('Escape');
  await panel(page).waitFor({ state: 'hidden' });
  assert.deepEqual(await features(page), stored, 'Esc leaves the step as it was');
  console.log(`PASS ${mode}: a reopened face Extrude offers only the sketches before it; a later profile over a face lets the click through`);

  // ---- 4. The block's profile Extrude reopened: its own sketch is offered, the later one is not --------------------------------
  await page.locator('.timeline-feature').nth(2).dblclick();
  await pickIs(page, 'profiles');
  await waitChip(page, '1 sketch profile');
  await ready(page);
  await page.mouse.move(8, 8);
  await frames(page);
  const [lateInProfile] = await profileSketchIs(onEarly, early, 'its own sketch', [onLate]);
  assert.notEqual(lateInProfile, late, 'not the sketch made after it');
  await page.keyboard.press('Escape');
  await panel(page).waitFor({ state: 'hidden' });
  assert.deepEqual(await features(page), stored);
  console.log(`PASS ${mode}: a reopened profile Extrude offers its own sketch and not a later one`);

  // ---- 5. A profile over a flat face in a face Extrude with faces and no profiles: a plain click takes the face, Shift the profile;
  // once a profile is picked, a plain click takes profiles. The hover says the same. (The block's sketch lies under the block.) ----
  const hovered = () => page.evaluate(() => ({ face: document.querySelector('#viewport').dataset.extrudeHover ?? '', profile: document.querySelector('#sketch-layer').dataset.hoverProfile ?? '' }));
  const hoverIs = (want, what) => page.waitForFunction(({ face, profile }) => {
    const shown = { face: document.querySelector('#viewport').dataset.extrudeHover ?? '', profile: document.querySelector('#sketch-layer').dataset.hoverProfile ?? '' };
    return Boolean(shown.face) === face && Boolean(shown.profile) === profile;
  }, want, { timeout: 10000 }).catch(async (error) => { throw new Error(`${what}: ${JSON.stringify(await hovered())}: ${error.message}`); });
  await page.locator('.timeline-feature').nth(3).dblclick();
  await pickIs(page, 'faces');
  await waitChip(page, '1 face');
  await ready(page);
  await page.mouse.move(8, 8);
  await frames(page);
  await profileSketchIs(onEarly, early, 'the earlier sketch\'s profile lies under the pointer');
  const q = await at(page, onEarly);
  await page.mouse.move(q.x - 3, q.y - 3);
  await page.mouse.move(q.x, q.y, { steps: 2 });
  await hoverIs({ face: true, profile: false }, 'a plain hover shows the face under the profile');
  await page.keyboard.down('Shift');
  await hoverIs({ face: false, profile: true }, 'Shift shows the profile');
  await page.keyboard.up('Shift');
  await hoverIs({ face: true, profile: false }, 'Shift let go: the face again');
  await page.mouse.click(q.x, q.y);
  await waitChip(page, '2 faces');
  assert.equal((await draft(page)).sketch, undefined, 'the face, not the profile');
  await ready(page);
  await page.mouse.click(q.x, q.y);
  await waitChip(page, '1 face');
  await ready(page);
  await page.keyboard.down('Shift');
  await page.mouse.click(q.x, q.y);
  await page.keyboard.up('Shift');
  await pickIs(page, 'mixed');
  await waitChip(page, '1 sketch profile, 1 face');
  assert.equal((await draft(page)).sketch, early, 'Shift took the profile');
  await ready(page);
  await page.mouse.move(q.x + 1, q.y + 1);
  await hoverIs({ face: false, profile: true }, 'with a profile picked a plain hover shows the profile');
  await page.mouse.click(q.x + 1, q.y + 1);
  await pickIs(page, 'faces');
  await waitChip(page, '1 face');
  assert.equal((await draft(page)).sketch, undefined, 'with a profile picked a plain click took the profile off');
  // (The click was where the pointer rested: no pointer move since.)
  await hoverIs({ face: true, profile: false }, 'the last profile off with no pointer move: the face is hovered, as the next click takes it');
  await shot('11-face-under-profile');
  await page.keyboard.press('Escape');
  await panel(page).waitFor({ state: 'hidden' });
  assert.deepEqual(await features(page), stored);
  console.log(`PASS ${mode}: a face under a profile: a plain click takes the face in a face Extrude, Shift the profile; with profiles picked, the profile`);

  // ---- 5b. The same face Extrude reopened while the model before it has not come, the pointer resting over the profile: nothing is
  // hovered (nothing can be picked yet); when the model arrives, with no pointer move, the face is ----------------------------------
  await page.evaluate(() => { window.__holdMeshes = true; });
  await page.locator('.timeline-feature').nth(3).dblclick();
  await pickIs(page, 'faces');
  await page.waitForFunction(() => window.__heldMeshes.length > 0, null, { timeout: 30000 });
  await page.mouse.move(q.x - 3, q.y - 3);
  await page.mouse.move(q.x, q.y, { steps: 2 });
  // Read in the frame in which the earlier sketch's profile takes the pointer there (the targets on, its hover worked out), so that
  // "nothing" cannot come from the targets being off after the step was reopened.
  const unloaded = await page.waitForFunction(({ x, y, sketch }) => {
    const node = document.elementFromPoint(x, y);
    if (!node?.dataset?.profile || node.closest('[data-sketch]')?.dataset.sketch !== sketch) return false;
    return { face: document.querySelector('#viewport').dataset.extrudeHover ?? '', profile: document.querySelector('#sketch-layer').dataset.hoverProfile ?? '', held: window.__heldMeshes.length };
  }, { x: q.x, y: q.y, sketch: early }, { timeout: 15000 }).then((handle) => handle.jsonValue());
  assert.ok(unloaded.held > 0, 'read while the model before the step is still held');
  assert.deepEqual({ face: unloaded.face, profile: unloaded.profile }, { face: '', profile: '' }, 'the model before the step not come: nothing hovered, with the profile under the pointer');
  assert.ok(await releaseMeshes(page) > 0, 'the model was held');
  await hoverIs({ face: true, profile: false }, 'the model come, the pointer resting: the face is hovered');
  await ready(page);
  await page.keyboard.press('Escape');
  await panel(page).waitFor({ state: 'hidden' });
  assert.deepEqual(await features(page), stored);
  console.log(`PASS ${mode}: the hover over a face under a profile follows a toggle and the model's arrival without a pointer move`);

  // ---- 6. A face clicked in the block's profile Extrude before the model before it has come: the panel says to click again, and
  // the note goes when the model arrives -------------------------------------------------------------------------------------------
  const loading = /still loading: click the face again/;
  await page.evaluate(() => { window.__holdMeshes = true; });
  await page.locator('.timeline-feature').nth(2).dblclick();
  await pickIs(page, 'profiles');
  await page.waitForFunction(() => window.__heldMeshes.length > 0, null, { timeout: 30000 });
  await clickAt(page, [15, 10, 30]);
  await onlyIn(page, '#extrude-error', loading, { timeout: 10000 });
  assert.equal(await panel(page).getAttribute('data-pick'), 'profiles', 'the face was not picked');
  assert.ok(await releaseMeshes(page) > 0, 'the model was held');
  await nowhere(page, loading, { timeout: 15000 });
  await ready(page);
  await page.keyboard.press('Escape');
  await panel(page).waitFor({ state: 'hidden' });
  assert.deepEqual(await features(page), stored);
  console.log(`PASS ${mode}: a face clicked before the model has come says to click again, and the note clears when it comes`);

  // ---- 7. A profile floating in front of a face (a sketch on a plane 40 above XY, over the box whose top is at 30) in a new face
  // Extrude of the block's top: a plain click takes the profile, Shift the face behind it; a profile drawn on a face still lets the
  // face take the plain click. The hover says the same. -----------------------------------------------------------------------------
  await page.getByRole('button', { name: 'Offset Plane', exact: true }).click();
  await page.locator('#plane-panel').waitFor({ state: 'visible' });
  await originPlane(page, 'XY').click();
  await page.locator('#plane-value').fill('40');
  await page.waitForFunction(() => JSON.parse(document.querySelector('#status').dataset.previewFeature || 'null')?.distance === 40, null, { timeout: 15000 });
  await page.locator('#plane-value').press('Enter');
  await page.locator('#plane-panel').waitFor({ state: 'hidden' });
  await ready(page);
  // The point of that plane seen in front of the top's centre (the camera is back where it is now after Finish Sketch).
  const [eye] = JSON.parse(await page.locator('canvas').getAttribute('data-camera'));
  const centre = [15, 10, 30];
  const along = (40 - eye[2]) / (centre[2] - eye[2]);
  const inFront = eye.map((value, axis) => value + (centre[axis] - value) * along);
  await page.getByRole('button', { name: 'Create Sketch', exact: true }).click();
  await page.locator('.cplane-row .plane-row').first().click();
  await page.locator('#sketch-panel[data-phase="draw"]').waitFor();
  await page.getByRole('button', { name: 'Rectangle', exact: true }).click();
  await worldClick([inFront[0] - 4, inFront[1] - 4, 40]);
  await worldClick([inFront[0] + 4, inFront[1] + 4, 40]);
  await page.waitForFunction(() => /1 closed profile/.test(document.querySelector('#sketch-panel')?.textContent ?? ''), null, { timeout: 10000 });
  await page.getByRole('button', { name: 'Finish Sketch', exact: true }).click();
  await page.locator('#sketch-panel').waitFor({ state: 'hidden' });
  await ready(page);
  const floated = await features(page);
  assert.deepEqual(floated.map((feature) => feature.type).slice(-2), ['plane', 'sketch']);
  const front = floated.at(-1).id;
  await page.mouse.move(8, 8);
  await clickAt(page, [45, 5, 10]);
  await page.waitForFunction(() => JSON.parse(document.querySelector('#viewport').dataset.selection || '[]').length === 1, null, { timeout: 10000 });
  await page.mouse.move(8, 8);
  await page.keyboard.press('e');
  await pickIs(page, 'faces');
  await waitChip(page, '1 face');
  await ready(page);
  await profileSketchIs(inFront, front, 'the floating profile takes the pointer');
  const f = await at(page, inFront);
  await page.mouse.move(f.x - 3, f.y - 3);
  await page.mouse.move(f.x, f.y, { steps: 2 });
  await hoverIs({ face: false, profile: true }, 'a profile in front of the face shows on a plain hover');
  await page.keyboard.down('Shift');
  await hoverIs({ face: true, profile: false }, 'Shift shows the face behind it');
  await page.keyboard.up('Shift');
  await hoverIs({ face: false, profile: true }, 'Shift let go: the profile again');
  await page.mouse.click(f.x, f.y);
  await pickIs(page, 'mixed');
  await waitChip(page, '1 sketch profile, 1 face');
  assert.equal((await draft(page)).sketch, front, 'a plain click took the profile in front of the face');
  // (Its prism, Joined, touches no body: the preview says so, and the next click still picks.)
  await page.waitForFunction(() => !document.querySelector('#status').dataset.previewPending, null, { timeout: 30000 });
  await page.mouse.click(f.x, f.y);
  await pickIs(page, 'faces');
  await waitChip(page, '1 face');
  await ready(page);
  await hoverIs({ face: false, profile: true }, 'the profile off again: still the profile in front');
  await page.keyboard.down('Shift');
  await page.mouse.click(f.x, f.y);
  await page.keyboard.up('Shift');
  await waitChip(page, '2 faces');
  assert.equal((await draft(page)).sketch, undefined, 'Shift took the face behind the profile');
  await ready(page);
  // The later sketch's profile is drawn on the box's top: the face takes the plain hover (and click) there.
  await profileSketchIs(onLate, late, 'the profile drawn on the top takes the pointer');
  const o = await at(page, onLate);
  await page.mouse.move(o.x - 3, o.y - 3);
  await page.mouse.move(o.x, o.y, { steps: 2 });
  await hoverIs({ face: true, profile: false }, 'a profile drawn on a face: the face on a plain hover');
  await shot('12-profile-in-front-of-face');
  await page.keyboard.press('Escape');
  await panel(page).waitFor({ state: 'hidden' });
  assert.deepEqual(await features(page), floated, 'Esc leaves the model as it was');
  console.log(`PASS ${mode}: a profile in front of a face takes the plain click in a face Extrude, Shift the face; one drawn on a face lets the face take it`);
}

// What a sketch-profile Extrude costs on the page (opened with ?timing, frame-counters.js): the model before the step is made
// pickable for faces (the body pick mesh) only when the canvas is clicked, so pointer moves, the arrow and an Extrude of profiles
// alone do no face picking at all, as before faces could join it. Then a face clicked (hovered first or not) builds it exactly once
// and joins (the hand-over to the face Extrude does not build it again). Runs on a fresh page.
export async function exerciseExtrudeMixedCost(page, mode) {
  const PICK_WORK = ['bodyPickBuilds', 'pickIndexBuilds', 'raycasts'];
  const work = () => page.evaluate((names) => Object.fromEntries(names.map((name) => [name, globalThis.__frameCounters[name]])), PICK_WORK);
  const builds = async () => (await work()).bodyPickBuilds;
  const zero = () => page.evaluate((names) => { for (const name of names) globalThis.__frameCounters[name] = 0; }, PICK_WORK);
  // ---- 1. A base (30 x 20 x 10) and a rectangle beside it (x 40..50, y 0..10) ----------------------------------------------------
  await sketchRectangle(page, [0, 0], [30, 20]);
  await page.keyboard.press('e');
  await pickIs(page, 'profiles');
  await ready(page);
  await page.locator('#extrude-distance').fill('10');
  await ready(page);
  await page.locator('#extrude-distance').press('Enter');
  await panel(page).waitFor({ state: 'hidden' });
  await waitVolume(page, 6000, 'the base');
  await sketchRectangle(page, [40, 0], [50, 10]);
  await page.getByRole('button', { name: 'Finish Sketch', exact: true }).click();
  await page.locator('#sketch-panel').waitFor({ state: 'hidden' });
  await ready(page);
  await page.getByRole('button', { name: 'Fit view' }).click().catch(() => {});
  await page.mouse.move(8, 8);

  // ---- 2. Its profile Extrude from E to OK, the pointer over the profile, the model's faces and the preview, the arrow dragged: no
  // pick work at all. (Main before faces could join a profile Extrude, measured with these steps: 0 screen pick index builds and 0
  // raycasts, and it had no body pick mesh to build.) -------------------------------------------------------------------------------
  await clickProfile(page, [45, 5, 0]);
  await zero();
  await page.keyboard.press('e');
  await pickIs(page, 'profiles');
  await ready(page);
  const q = await at(page, [44, 4, 0]);
  await page.mouse.move(q.x, q.y, { steps: 4 });
  await page.locator('#extrude-distance').fill('10');
  await ready(page);
  await page.locator('#extrude-operation').selectOption('new');
  await ready(page);
  await waitPreview(page, 7000, 'the block\'s preview');
  // The base's top and front, then the preview's top and front.
  for (const p of [[15, 10, 10], [15, 0, 5], [5, 15, 10], [45, 5, 10], [45, 0, 5], [48, 8, 10]]) {
    const r = await at(page, p);
    await page.mouse.move(r.x, r.y, { steps: 4 });
    await frames(page, 2);
  }
  assert.deepEqual(await work(), { bodyPickBuilds: 0, pickIndexBuilds: 0, raycasts: 0 }, 'pointer moves over the model and the preview pick nothing');
  // The arrow dragged 4 mm up (profile-extrude-handle-browser.js dragDistance's grip).
  const arrow = await page.locator('#profile-extrude-gizmo').evaluate((e) => {
    const r = e.getBoundingClientRect(), p = e.querySelector('.profile-extrude-head').getPointAtLength(0), axis = JSON.parse(e.dataset.axis);
    const at = { x: r.left + p.x - axis.x * 5, y: r.top + p.y - axis.y * 5 };
    return { at, axis, owner: document.elementFromPoint(at.x, at.y)?.closest('[data-handle]')?.dataset.handle };
  });
  assert.equal(arrow.owner, 'distance', 'the arrow is under the grip');
  await page.mouse.move(arrow.at.x - 5, arrow.at.y - 5);
  await page.mouse.move(arrow.at.x, arrow.at.y, { steps: 2 });
  await page.mouse.down();
  const pull = 4 * arrow.axis.scale;
  await page.mouse.move(arrow.at.x + pull * arrow.axis.x, arrow.at.y + pull * arrow.axis.y, { steps: 6 });
  await frames(page, 2);
  await page.mouse.up();
  await ready(page);
  const dragged = Number(await page.locator('#extrude-distance').inputValue());
  assert.ok(dragged > 12, `the arrow was dragged (${dragged} mm)`);
  await waitPreview(page, 6000 + 100 * dragged, 'the dragged preview');
  await page.locator('#extrude-ok').click();
  await panel(page).waitFor({ state: 'hidden' });
  await waitVolume(page, 6000 + 100 * dragged, 'the block');
  assert.deepEqual(await work(), { bodyPickBuilds: 0, pickIndexBuilds: 0, raycasts: 0 }, 'a profile Extrude from E to OK, the pointer over the model and the preview and the arrow dragged, does no pick work');
  await page.locator('#undo').click();
  await waitVolume(page, 6000, 'undone');
  console.log(`PASS ${mode}: a sketch-profile Extrude with pointer moves over the model and the preview and an arrow drag does no pick work`);

  // ---- 3. A face hovered builds nothing; the click builds the body pick mesh and joins the face ---------------------------------
  await page.mouse.move(8, 8);
  await clickProfile(page, [45, 5, 0]);
  await page.keyboard.press('e');
  await pickIs(page, 'profiles');
  await ready(page);
  await zero();
  const top = await at(page, [15, 10, 10]);
  await page.mouse.move(top.x - 6, top.y - 3);
  await page.mouse.move(top.x, top.y, { steps: 3 });
  await frames(page, 2);
  assert.equal(await builds(), 0, 'a face hovered builds no body pick mesh');
  // The click builds it once: the profile Extrude needs it to pick the face, and hands the Extrude over to the face Extrude, which
  // picks on the same model and keeps it (extrude-ui.js extrudeHandoverPick), so nothing in between drops and rebuilds it.
  await page.mouse.click(top.x, top.y);
  await pickIs(page, 'mixed');
  await waitChip(page, '1 sketch profile, 1 face');
  await ready(page);
  assert.equal(await builds(), 1, 'the click built it once, kept through the hand-over to the face Extrude');
  await page.keyboard.press('Escape');
  await panel(page).waitFor({ state: 'hidden' });

  // ---- 4. The pointer already resting on the face when the Extrude opens: a click without a move first still joins it -----------
  await page.mouse.move(8, 8);
  await clickProfile(page, [45, 5, 0]);
  const face = await at(page, [15, 10, 10]);
  await page.mouse.move(face.x, face.y, { steps: 2 });
  await page.keyboard.press('e');
  await pickIs(page, 'profiles');
  await ready(page);
  await zero();
  await page.mouse.down();
  await page.mouse.up();
  await pickIs(page, 'mixed');
  await waitChip(page, '1 sketch profile, 1 face');
  await ready(page);
  assert.equal(await builds(), 1, 'built once here too');
  await page.keyboard.press('Escape');
  await panel(page).waitFor({ state: 'hidden' });
  await waitVolume(page, 6000, 'the model as it was');
  console.log(`PASS ${mode}: a face clicked in a sketch-profile Extrude, hovered first or not, builds the body pick mesh then, and joins`);

  // ---- 5. To Object and Objects each opened and closed twice in one profile Extrude: the body pick mesh is built once and kept ----
  await page.mouse.move(8, 8);
  await clickProfile(page, [45, 5, 0]);
  await page.keyboard.press('e');
  await pickIs(page, 'profiles');
  await ready(page);
  await zero();
  const objectActive = (active) => page.waitForFunction((want) => (document.querySelector('#extrude-object')?.dataset.active === 'true') === want, active, { timeout: 10000 });
  const objectsPicking = (picking) => page.waitForFunction((want) => (document.querySelector('#viewport').dataset.extrudeObjects === 'picking') === want, picking, { timeout: 10000 });
  for (let round = 0; round < 2; round++) {
    await page.locator('#extrude-extent').selectOption('object');
    await objectActive(true);
    await frames(page, 2);
    await page.locator('#extrude-extent').selectOption('distance');
    await objectActive(false);
    await frames(page, 2);
  }
  // (Objects shows for Join; this Join touches nothing, which the preview says, and the field still opens.)
  await page.locator('#extrude-operation').selectOption('join');
  for (let round = 0; round < 2; round++) {
    await page.locator('#extrude-objects').click();
    await objectsPicking(true);
    await frames(page, 2);
    await page.locator('#extrude-objects').click();
    await objectsPicking(false);
    await frames(page, 2);
  }
  assert.equal(await builds(), 1, 'the fields opened again reuse the body pick mesh');
  await page.keyboard.press('Escape');
  await panel(page).waitFor({ state: 'hidden' });
  await waitVolume(page, 6000, 'the model as it was');
  console.log(`PASS ${mode}: To Object and Objects opened again in a sketch-profile Extrude reuse its body pick mesh`);
}

// A profile drawn on a face of a model about 10 m from the origin, seen steeply: in a face Extrude with faces and no profiles a plain
// hover and click there take the face, as they do near the origin (exerciseExtrudeMixedOrder 7). The display mesh's 32-bit vertices
// put that face's surface about 0.0004 mm off its exact plane, which seen at this angle is more than the old depth tolerance: the
// decision compares the exact planes (src/profile-face-depth.js). Runs on a fresh page.
export async function exerciseExtrudeMixedFar(page, mode) {
  const shot = (name) => page.screenshot({ path: `.cache/extrude-mixed-${mode}-${name}.png` });
  // A box whose +X face lies at x = 10000.0004 (its 32-bit vertices at x = 10000), and a sketch on that face with one rectangle.
  const X = 10000.0004;
  const doc = { features: [
    { id: 'f1', type: 'box', operation: 'new', placement: { origin: 'XY' }, u: X - 40, v: 5000, length: 40, width: 30, height: 20 },
    { id: 'f2', type: 'sketch', placement: { face: { feature: 'f1', normal: '+x' } },
      points: [{ id: 'p1', u: 5008, v: 5 }, { id: 'p2', u: 5022, v: 5 }, { id: 'p3', u: 5022, v: 15 }, { id: 'p4', u: 5008, v: 15 }],
      entities: [{ id: 'e1', kind: 'line', a: 'p1', b: 'p2', construction: false }, { id: 'e2', kind: 'line', a: 'p2', b: 'p3', construction: false },
        { id: 'e3', kind: 'line', a: 'p3', b: 'p4', construction: false }, { id: 'e4', kind: 'line', a: 'p4', b: 'p1', construction: false }],
      constraints: [], next: 100 },
  ], metadata: {}, timelinePosition: 2 };
  const project = { format: 'idea-foundry-project', version: 18, app: 'test', name: 'Far', savedAt: new Date(0).toISOString(), summary: { steps: 2 }, document: doc };
  // (Through the plain file input, as in browsers without the File System Access pickers.)
  await page.evaluate(() => { delete window.showSaveFilePicker; delete window.showOpenFilePicker; });
  await armFileChooser(page);
  const chooser = page.waitForEvent('filechooser');
  await page.locator('#file-menu-button').click();
  await page.locator('#file-open').click();
  await (await chooser).setFiles({ name: 'far.foundry.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(project)) });
  await page.waitForFunction(() => JSON.parse(document.querySelector('#status').dataset.features || '[]').length === 2, null, { timeout: 60000 });
  await waitVolume(page, 40 * 30 * 20, 'the far box');
  await page.getByRole('button', { name: 'Fit view' }).click().catch(() => {});
  await page.mouse.move(8, 8);

  // ---- 1. A face Extrude of the box's top, then the view turned so the +X face is seen about 78 degrees off square-on ----------------
  await clickAt(page, [X - 20, 5015, 20]);
  await page.waitForFunction(() => JSON.parse(document.querySelector('#viewport').dataset.selection || '[]').length === 1, null, { timeout: 10000 });
  await page.mouse.move(8, 8);
  await page.keyboard.press('e');
  await pickIs(page, 'faces');
  await waitChip(page, '1 face');
  await ready(page);
  const onFace = [X, 5015, 10];
  // Degrees between the +X face's normal and the line from the profile's centre to the eye.
  const offSquare = async () => {
    const [eye] = JSON.parse(await page.locator('canvas').getAttribute('data-camera'));
    const d = eye.map((value, axis) => value - onFace[axis]);
    return Math.acos(d[0] / Math.hypot(...d)) * 180 / Math.PI;
  };
  const orbit = async (dx) => {
    const rect = await page.locator('canvas').boundingBox();
    const from = { x: Math.round(rect.x + rect.width * 0.15), y: Math.round(rect.y + rect.height * 0.86) };
    await page.mouse.move(from.x, from.y);
    await page.keyboard.down('Shift');
    await page.mouse.down({ button: 'middle' });
    await page.mouse.move(from.x + dx, from.y - 6, { steps: 6 });
    await page.mouse.up({ button: 'middle' });
    await page.keyboard.up('Shift');
    await page.mouse.move(8, 8);
    await frames(page, 3);
  };
  // From the Front view (seen from -Y, the +X face edge-on), orbit towards +X until the face is seen 72 to 84 degrees off square-on.
  await page.locator('.viewcube-face[data-face="Front"] [data-key="0,-1,0"]').click();
  await page.waitForFunction(() => document.querySelector('#view-cube').dataset.direction === '0.00,-1.00,0.00', null, { timeout: 10000 });
  await page.waitForTimeout(450);
  let angle = await offSquare();
  await orbit(20);
  let next = await offSquare();
  const perPixel = (next - angle) / 20;
  assert.ok(Math.abs(perPixel) > 0.05, `the orbit turned the view (${angle} -> ${next} degrees)`);
  for (let tries = 0; tries < 4 && (next < 72 || next > 84); tries++) {
    await orbit(Math.max(-200, Math.min(200, Math.round((78 - next) / perPixel))));
    next = await offSquare();
  }
  angle = next;
  assert.ok(angle >= 72 && angle <= 84, `the +X face is seen steeply (${angle.toFixed(1)} degrees off square-on)`);
  assert.equal(await page.locator('canvas').getAttribute('data-projection') ?? 'perspective', 'perspective');

  // ---- 2. The profile on the face takes the pointer; a plain hover shows the face, a plain click takes it --------------------------
  const project3 = await createProjector(page);
  let q, under;
  for (const end = Date.now() + 15000; ;) {
    q = project3(onFace);
    await page.mouse.move(q.x - 3, q.y - 3);
    await page.mouse.move(q.x, q.y, { steps: 2 });
    under = await page.evaluate(({ x, y }) => { const node = document.elementFromPoint(x, y); return node?.dataset?.profile ? node.closest('[data-sketch]')?.dataset.sketch ?? null : null; }, q);
    if (under === 'f2' || Date.now() > end) break;
    await frames(page, 2);
  }
  assert.equal(under, 'f2', 'the profile drawn on the far face takes the pointer');
  await page.waitForFunction(() => Boolean(document.querySelector('#viewport').dataset.extrudeHover) && !document.querySelector('#sketch-layer').dataset.hoverProfile, null, { timeout: 10000 })
    .catch(async (error) => { throw new Error(`a profile drawn on a far face seen steeply: the face on a plain hover (${await page.evaluate(() => JSON.stringify({ face: document.querySelector('#viewport').dataset.extrudeHover ?? '', profile: document.querySelector('#sketch-layer').dataset.hoverProfile ?? '' }))}): ${error.message}`); });
  await page.mouse.click(q.x, q.y);
  await waitChip(page, '2 faces');
  assert.equal((await draft(page)).sketch, undefined, 'the plain click took the face, not the profile');
  await ready(page);
  await shot('13-far-profile-on-face');
  // Shift still takes the profile.
  await page.mouse.click(q.x, q.y);
  await waitChip(page, '1 face');
  await ready(page);
  await page.keyboard.down('Shift');
  await page.mouse.click(q.x, q.y);
  await page.keyboard.up('Shift');
  await pickIs(page, 'mixed');
  assert.equal((await draft(page)).sketch, 'f2', 'Shift took the profile');
  await ready(page);
  await page.keyboard.press('Escape');
  await panel(page).waitFor({ state: 'hidden' });
  console.log(`PASS ${mode}: a profile drawn on a face 10 m from the origin, seen ${angle.toFixed(0)} degrees off square-on, lets the face take the plain click`);
}

// A press with no pointer move before it, just after the view changed or while the camera animates: the sketch layer's targets are
// off then (sketch-ui.js data-view-moving) and the browser has already chosen the canvas for the press, yet the press goes to the
// profile under the pointer, as it does once the view is still. In a sketch-profile Extrude it toggles that profile (the face under
// it is not added: no mixed Extrude); with nothing open it selects the profile, not the face. A touch tap does the same. A middle
// button orbit or pan that starts over the profile then still orbits or pans. Runs on a fresh page.
export async function exerciseExtrudeMixedPressAfterView(page, mode) {
  const shot = (name) => page.screenshot({ path: `.cache/extrude-mixed-${mode}-${name}.png` });
  const worldClick = async (p) => {
    const q = await at(page, p);
    await page.keyboard.down('Alt');
    await page.mouse.move(q.x, q.y, { steps: 2 });
    await page.mouse.click(q.x, q.y);
    await page.keyboard.up('Alt');
  };
  // ---- 1. A plate (60 x 40 x 4); on its top a sketch with a small profile A and a large one B around the plate's centre ----------
  await sketchRectangle(page, [0, 0], [60, 40]);
  await page.keyboard.press('e');
  await pickIs(page, 'profiles');
  await ready(page);
  await page.locator('#extrude-distance').fill('4');
  await ready(page);
  await page.locator('#extrude-distance').press('Enter');
  await panel(page).waitFor({ state: 'hidden' });
  await waitVolume(page, 9600, 'the plate');
  await page.getByRole('button', { name: 'Create Sketch', exact: true }).click();
  await clickAt(page, [30, 20, 4]);
  await page.locator('#sketch-panel[data-phase="draw"]').waitFor();
  await page.getByRole('button', { name: 'Rectangle', exact: true }).click();
  await worldClick([3, 3, 4]);
  await worldClick([11, 11, 4]);
  await worldClick([16, 8, 4]);
  await worldClick([44, 32, 4]);
  await page.waitForFunction(() => /2 closed profiles/.test(document.querySelector('#sketch-panel')?.textContent ?? ''), null, { timeout: 10000 });
  await page.getByRole('button', { name: 'Finish Sketch', exact: true }).click();
  await page.locator('#sketch-panel').waitFor({ state: 'hidden' });
  await ready(page);
  await page.getByRole('button', { name: 'Fit view' }).click().catch(() => {});
  await page.mouse.move(8, 8);
  const sketch = (await features(page)).at(-1).id;

  // The camera's target (the plate's centre, which a view-cube turn keeps in place on the screen) and the profile under it.
  const target = async () => { const [, aim] = JSON.parse(await page.locator('canvas').getAttribute('data-camera')); return at(page, aim); };
  const profileAt = (q) => page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.dataset?.profile ?? null, q);
  // The pointer brought to rest at `q` with profile B under it (the targets settled).
  const restAt = async (q) => {
    let key = null;
    for (const end = Date.now() + 10000; !key && Date.now() <= end;) { await page.mouse.move(q.x + 2, q.y + 1); await page.mouse.move(q.x, q.y); await frames(page, 3); key = await profileAt(q); }
    assert.ok(key, 'profile B lies under the plate\'s centre');
    return key;
  };
  const presses = () => page.evaluate(() => window.__presses.splice(0));
  const touch = await page.context().newCDPSession(page);
  const tap = async (q) => {
    await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: q.x, y: q.y }] });
    await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  };
  const press = async (q, kind) => { if (kind === 'touch') await tap(q); else { await page.mouse.down(); await page.mouse.up(); } };
  let zoomSign = -1;
  // The view changed at once (a wheel step zooms about the point under the pointer, so B stays there), or a camera animation
  // started (Top and Home in turn, about the camera's target).
  let turn = 0;
  // (A touch tap goes through its own channel, which takes longer than the two frames: the wheel step is sent through the same one,
  // with the tap's start right behind it.)
  const changeView = async (q, how, kind) => {
    if (how === 'wheel' && kind === 'touch') { zoomSign = -zoomSign; await Promise.all([touch.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: q.x, y: q.y, deltaX: 0, deltaY: 60 * zoomSign }), touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: q.x, y: q.y }] })]); return; }
    if (how === 'wheel') { zoomSign = -zoomSign; await page.mouse.wheel(0, 60 * zoomSign); return; }
    // (Not typed into the panel's Distance field, which an Extrude focuses.)
    await page.evaluate(() => document.activeElement?.blur?.());
    await page.keyboard.press(turn++ % 2 ? 'Numpad0' : 'Numpad7');
    await page.waitForFunction(() => document.querySelector('#sketch-layer').hasAttribute('data-view-moving'), null, { timeout: 5000, polling: 5 });
  };
  // Presses at `q` right after `how` changed the view, until one lands while the targets are off (data-view-moving, and for an
  // animation within its 280 ms), then checks `landed()`; a press that came too late (its effect is the ordinary one) is undone by
  // `undo()` first and tried again.
  async function pressWhileMoving(q, how, kind, landed, undo, what) {
    for (let attempt = 0; attempt < 10; attempt++) {
      await restAt(q);
      await presses();
      await changeView(q, how, kind);
      if (how === 'wheel' && kind === 'touch') await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      else await press(q, kind);
      const [first] = await presses();
      const keyAt = await page.evaluate(() => window.__lastKey ?? 0);
      const inTime = first?.moving && (how === 'wheel' || first.at - keyAt < 280);
      assert.equal(first?.type, kind, `the ${kind} press was seen`);
      if (inTime) {
        assert.equal(first.target, 'CANVAS', 'the browser chose the canvas for the press (the targets were off)');
        await landed();
        return attempt;
      }
      await undo();
    }
    assert.fail(`${what}: no press landed while the view was moving`);
  }

  // ---- 2. A profile Extrude of A; B pressed with no move, after a wheel step and during a view-cube turn, by mouse and by touch ---
  await clickProfile(page, [7, 7, 4]);
  await page.keyboard.press('e');
  await pickIs(page, 'profiles');
  await waitChip(page, '1 sketch profile');
  await ready(page);
  for (const how of ['wheel', 'animation']) {
    for (const kind of ['mouse', 'touch']) {
      const q = await target();
      const b = await restAt(q);
      const tries = await pressWhileMoving(q, how, kind, async () => {
        await waitChip(page, '2 sketch profiles').catch(async (error) => { throw new Error(`${how} ${kind}: ${await page.locator('#extrude-profile').textContent()} (${await panel(page).getAttribute('data-pick')}): ${error.message}`); });
        assert.equal(await panel(page).getAttribute('data-pick'), 'profiles', 'no face was added');
      }, async () => { await waitChip(page, '2 sketch profiles'); await ready(page); await restAt(q); await page.mouse.click(q.x, q.y); await waitChip(page, '1 sketch profile'); }, `${how} ${kind}`);
      await ready(page);
      // B off again (an ordinary press, the view still).
      await restAt(q);
      await page.mouse.click(q.x, q.y);
      await waitChip(page, '1 sketch profile');
      await ready(page);
      console.log(`PASS ${mode}: a ${kind} press with no move ${how === 'wheel' ? 'right after a wheel step' : 'during a view-cube turn'} toggles profile ${b} in a profile Extrude (${tries + 1} tries)`);
    }
  }
  await shot('14-press-while-moving');

  // ---- 3. An orbit and a pan (middle button) started over B while the view is moving still orbit and pan; nothing is picked ------
  // (The modifier goes down before the wheel step, so the middle press follows it at once.)
  for (const keys of [['Shift'], []]) {
    let started = null;
    for (let attempt = 0; attempt < 10 && !started?.moving; attempt++) {
      const q = await target();
      await restAt(q);
      const before = await page.locator('canvas').getAttribute('data-camera');
      for (const key of keys) await page.keyboard.down(key);
      await presses();
      await page.mouse.wheel(0, 60);
      await page.mouse.down({ button: 'middle' });
      await page.mouse.move(q.x + 40, q.y + 25, { steps: 6 });
      await page.mouse.up({ button: 'middle' });
      for (const key of keys.slice().reverse()) await page.keyboard.up(key);
      [started] = await presses();
      const [eye, aim] = JSON.parse(await page.locator('canvas').getAttribute('data-camera'));
      const [eye0, aim0] = JSON.parse(before);
      const moved = Math.hypot(...aim.map((v, i) => v - aim0[i]));
      const d = eye.map((v, i) => v - aim[i]), d0 = eye0.map((v, i) => v - aim0[i]);
      const turned = Math.acos(Math.min(1, Math.max(-1, d.reduce((t, v, i) => t + v * d0[i], 0) / Math.hypot(...d) / Math.hypot(...d0)))) * 180 / Math.PI;
      if (keys.length) assert.ok(turned > 5, `Shift+middle drag over B orbits (${turned.toFixed(1)} degrees)`);
      else assert.ok(moved > 1, `a middle drag over B pans (${moved.toFixed(2)} mm)`);
    }
    assert.ok(started?.moving, `the ${keys.length ? 'orbit' : 'pan'} started while the view was moving`);
    await frames(page, 3);
    assert.equal(await page.locator('#extrude-profile').textContent(), '1 sketch profile', 'the drag picked nothing');
    assert.equal(await panel(page).getAttribute('data-pick'), 'profiles');
  }
  console.log(`PASS ${mode}: an orbit and a pan started over a profile while the view moves still orbit and pan`);
  await page.keyboard.press('Escape');
  await panel(page).waitFor({ state: 'hidden' });
  await page.getByRole('button', { name: 'Fit view' }).click().catch(() => {});
  await page.mouse.move(8, 8);

  // ---- 4. Nothing open: B pressed with no move after a wheel step selects B, not the face under it ------------------------------
  const selected = () => page.evaluate(() => ({ profiles: JSON.parse(document.querySelector('#viewport').dataset.profileSelection || 'null'), faces: JSON.parse(document.querySelector('#viewport').dataset.selection || '[]').length }));
  const clear = async () => { await page.mouse.move(8, 8); await page.keyboard.press('Escape'); await page.waitForFunction(() => !JSON.parse(document.querySelector('#viewport').dataset.profileSelection || 'null')?.keys?.length && !JSON.parse(document.querySelector('#viewport').dataset.selection || '[]').length, null, { timeout: 10000 }); };
  for (const kind of ['mouse', 'touch']) {
    await clear();
    const q = await target();
    const b = await restAt(q);
    await pressWhileMoving(q, 'wheel', kind, async () => {
      await page.waitForFunction(() => JSON.parse(document.querySelector('#viewport').dataset.profileSelection || 'null')?.keys?.length === 1, null, { timeout: 10000 })
        .catch(async (error) => { throw new Error(`idle ${kind}: ${JSON.stringify(await selected())}: ${error.message}`); });
      const now = await selected();
      assert.deepEqual(now.profiles, { sketch, keys: [b] }, 'profile B is selected');
      assert.equal(now.faces, 0, 'not the face under it');
    }, clear, `idle ${kind}`);
    console.log(`PASS ${mode}: with nothing open a ${kind} press with no move right after a wheel step selects the profile, not the face`);
  }
  await clear();
}
