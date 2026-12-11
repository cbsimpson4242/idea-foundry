// Revolve, Sweep and Loft through the real UI with real pointer events against the real CAD worker: ribbon / Create menu,
// picking on the canvas (sketch profiles, curves, points, Browser planes), typed options, on-canvas handle drags, live
// previews, OK, timeline re-edit round trips, Undo/Redo, a refusal each, and a legacy project still rebuilding.
import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createProjector } from './projection.js';
import { circleSketch, rectParts, sketchOf } from './sketch-fixtures.js';
import { analyzeSketch } from '../src/sketch-profiles.js';

import { armFileChooser } from './file-chooser.js';
import { handleBox } from './handle-box.js';
import { originPlane } from './origin-pick.js';
const PI = Math.PI;
const status = (page) => page.locator('#status');
const read = async (page, key) => JSON.parse((await status(page).getAttribute(`data-${key}`)) ?? 'null');
const features = async (page) => (await read(page, 'features')) ?? [];
const formState = async (page) => JSON.parse((await page.locator('#form-panel').getAttribute('data-form-state')) ?? 'null');
const settled = (page, count) => page.waitForFunction((n) => {
  const s = document.querySelector('#status');
  return s.dataset.state === 'ready' && !s.dataset.forming && JSON.parse(s.dataset.features ?? '[]').length === n;
}, count, { timeout: 60000 });
const volume = (page, want, tolerance = 0.05) => page.waitForFunction(([v, t]) => Math.abs(Number(document.querySelector('#status').dataset.volume) - v) < t, [want, tolerance], { timeout: 60000 });
// The OCCT preview of the open command is on screen with this total volume.
const preview = (page, want, tolerance = 0.05) => page.waitForFunction(([v, t]) => {
  const s = document.querySelector('#status');
  return s.dataset.state === 'ready' && s.dataset.formPreviewShown === 'true' && Math.abs(Number(s.dataset.previewVolume) - v) < t;
}, [want, tolerance], { timeout: 60000 });
const refused = (page, pattern) => page.waitForFunction((source) => {
  const note = document.querySelector('#form-note');
  return !note.hidden && new RegExp(source).test(note.textContent) && document.querySelector('#form-ok').disabled;
}, pattern, { timeout: 60000 });
const field = (page) => status(page).getAttribute('data-form-field');
const draft = (page) => read(page, 'form-draft');
const at = async (page, point) => {
  const p = (await createProjector(page))(point);
  const box = await page.locator('canvas').boundingBox();
  assert.ok(p.x > box.x + 5 && p.x < box.x + box.width - 5 && p.y > box.y + 5 && p.y < box.y + box.height - 5, `point ${point} is off screen`);
  return p;
};
const clickWorld = async (page, point) => { const p = await at(page, point); await page.mouse.click(p.x, p.y); };
const typeInto = async (page, selector, text) => { const input = page.locator(selector); await input.fill(text); };
const tiles = (page) => page.locator('.timeline-feature');
const keys = (sketch) => analyzeSketch(sketch).profiles.map((profile) => profile.key);

let directory = null;
async function openProject(page, name, features, version = 1) {
  directory ??= await mkdtemp(join(tmpdir(), 'foundry-form-'));
  const path = join(directory, `${name}.foundry.json`);
  await writeFile(path, JSON.stringify({ format: 'idea-foundry-project', version, app: 'test', name, savedAt: new Date().toISOString(), summary: { steps: features.length }, document: { features } }));
  await openFile(page, path, features.length);
}
async function openFile(page, path, count) {
  await armFileChooser(page);
  const chooser = page.waitForEvent('filechooser');
  page.once('dialog', (dialog) => dialog.accept());
  await page.locator('#file-menu-button').click();
  await page.locator('#file-open').click();
  await (await chooser).setFiles(path);
  await settled(page, count);
}
// Drag a canvas handle by a pixel offset in small steps; the release must not commit.
async function dragHandle(page, selector, [dx, dy]) {
  // The handle layer is redrawn (its elements replaced) on every viewport render: measure an element that is on the page.
  const box = await handleBox(page.locator(selector));
  const x = box.x + box.width / 2, y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  for (let step = 1; step <= 8; step++) await page.mouse.move(x + dx * step / 8, y + dy * step / 8);
  await page.mouse.up();
}
const createMenu = async (page, id) => { await page.getByRole('button', { name: /^CREATE/ }).click(); await page.locator(id).click(); };

// A 4 x 10 rectangle from u = 6 to 10 on XY and a construction line at u = 2 (the offset axis).
const ringSketch = () => sketchOf({
  id: 'f1',
  points: { ...rectParts(4, 10, 6, 0).points, a1: [2, -4], a2: [2, 16] },
  lines: { ...rectParts(4, 10, 6, 0).lines, ax: ['a1', 'a2', true] },
});

export async function exerciseRevolve(page) {
  for (const id of ['#tool-revolve', '#tool-sweep']) assert.equal(await page.locator(id).isDisabled(), true, 'nothing to revolve in an empty document');
  assert.doesNotMatch(await page.locator('#tool-revolve').getAttribute('title'), /not available/);
  const sketch = ringSketch();
  await openProject(page, 'Revolve', [sketch]);
  assert.equal(await page.locator('#tool-revolve').isEnabled(), true);

  // Ribbon click, then pick the profile and the construction line on the canvas.
  await page.locator('#tool-revolve').click();
  await page.locator('#form-panel').waitFor({ state: 'visible' });
  assert.equal(await page.locator('#form-title').textContent(), 'REVOLVE');
  assert.equal(await field(page), 'profile');
  assert.equal(await page.locator('#form-ok').isDisabled(), true);
  await clickWorld(page, [8, 5, 0]);
  assert.equal(await page.locator('#form-profile').textContent(), '1 profile');
  assert.equal(await field(page), 'axis', 'choosing the profile arms the axis');
  await clickWorld(page, [2, 13, 0]);
  assert.deepEqual((await draft(page)).axis, { sketch: 'f1', entity: 'ax' });
  assert.equal(await page.locator('#form-axis').textContent(), 'Sketch line');
  // Default: One Side, 360°, about the line 6 from the centroid (Pappus 2π · 6 · 40).
  await preview(page, 2 * PI * 6 * 40, 0.1);
  assert.equal((await features(page)).length, 1, 'a preview is not a history step');

  // Typed angle, then the on-canvas rotation handle; releasing the drag commits nothing.
  await typeInto(page, '#form-angle', '90');
  await preview(page, PI / 2 * 6 * 40, 0.1);
  await dragHandle(page, '[data-form-handle="angle"]', [-60, -40]);
  await page.waitForFunction(() => document.querySelector('#form-angle').value !== '90', null, { timeout: 10000 });
  const dragged = Number(await page.locator('#form-angle').inputValue());
  assert.ok(Number.isFinite(dragged) && dragged !== 90, `dragged angle ${dragged}`);
  await preview(page, Math.abs(dragged) * PI / 180 * 6 * 40, 0.2);
  assert.equal((await features(page)).length, 1, 'releasing the handle does not commit');

  // Symmetric 45° each way covers the same quarter; Two Sides adds the second angle.
  await page.locator('#form-direction').selectOption('symmetric');
  await typeInto(page, '#form-angle', '45');
  await preview(page, PI / 2 * 6 * 40, 0.1);
  await page.locator('#form-direction').selectOption('two');
  await typeInto(page, '#form-angle', '30');
  await typeInto(page, '#form-angle2', '60');
  await preview(page, PI / 2 * 6 * 40, 0.1);
  assert.deepEqual(await page.locator('[data-form-handle]').evaluateAll((items) => items.map((item) => item.dataset.formHandle)), ['angle', 'angle2']);

  // OK commits one step and one Undo step.
  await page.locator('#form-ok').click();
  await settled(page, 2);
  await volume(page, PI / 2 * 6 * 40, 0.1);
  const stored = (await features(page))[1];
  assert.deepEqual({ type: stored.type, direction: stored.direction, angle: stored.angle, angle2: stored.angle2, operation: stored.operation }, { type: 'revolve', direction: 'two', angle: 30, angle2: 60, operation: 'new' });
  assert.match(await tiles(page).nth(1).getAttribute('title'), /Revolve · New Body · 30° \+ 60° · Two Sides/);
  await page.locator('#undo').click();
  await settled(page, 1);
  assert.equal(await read(page, 'bodies'), null);
  await page.locator('#redo').click();
  await settled(page, 2);
  await volume(page, PI / 2 * 6 * 40, 0.1);

  // Re-edit from the timeline restores every option; Full replaces the angle; OK.
  await tiles(page).nth(1).dblclick();
  await page.locator('#form-panel').waitFor({ state: 'visible' });
  const reopened = await formState(page);
  assert.equal(reopened.texts.direction, 'two');
  assert.equal(reopened.texts.angle, '30');
  assert.equal(reopened.texts.angle2, '60');
  assert.equal(await page.locator('#form-profile').textContent(), '1 profile');
  assert.equal(await page.locator('#form-axis').textContent(), 'Sketch line');
  await page.locator('#form-extent').selectOption('full');
  await preview(page, 2 * PI * 6 * 40, 0.1);
  await page.keyboard.press('Enter');
  await settled(page, 2);
  await volume(page, 2 * PI * 6 * 40, 0.1);

  // Refusal: To Object with a plane the profile touches where it starts (XZ runs along its bottom edge) is refused by the kernel;
  // Esc restores the accepted model.
  await tiles(page).nth(1).dblclick();
  await page.locator('#form-panel').waitFor({ state: 'visible' });
  await page.locator('#form-extent').selectOption('object');
  assert.equal(await field(page), 'object', 'choosing To Object arms its pick');
  await originPlane(page, 'XZ').click();
  await refused(page, 'touches or crosses the profile');
  // A plane through the axis works: the construction line is parallel to Y at x = 2, so YZ does not contain it either.
  await page.keyboard.press('Escape');
  await settled(page, 2);
  await volume(page, 2 * PI * 6 * 40, 0.1);
  assert.equal((await features(page))[1].extent.type, 'full');
}

// To Object beyond a plane through the axis: a box's flat top face (off the axis), then the whole box, picked on the canvas.
export async function exerciseRevolveToObject(page) {
  const sketch = ringSketch();
  // Below the ring: x -20..20, y -5..15, z -25..-3. Turning about the line x = 2 parallel to Y, radius r' (4..8) meets z = -3 at
  // asin(3 / r'): the volume is 10 [G(8) - G(4)], G(r) = (r²/2) asin(3/r) + (3/2) sqrt(r² - 9).
  const box = { id: 'f2', type: 'box', operation: 'new', placement: { origin: 'XY' }, u: -20, v: -5, length: 40, width: 20, height: 22, lift: -25 };
  await openProject(page, 'Revolve to object', [sketch, box]);
  const G = (r) => r * r / 2 * Math.asin(3 / r) + 1.5 * Math.sqrt(r * r - 9);
  const swept = 10 * (G(8) - G(4)), BOX = 40 * 20 * 22;
  await page.locator('#tool-revolve').click();
  await page.locator('#form-panel').waitFor({ state: 'visible' });
  await clickWorld(page, [8, 5, 0]);
  await clickWorld(page, [2, 13, 0]);
  await page.locator('#form-extent').selectOption('object');
  assert.equal(await field(page), 'object');
  assert.equal(await page.locator('#form-object-body').isDisabled(), true, 'Whole body needs a picked face first');
  await clickWorld(page, [-12, 10, -3]);
  await page.waitForFunction(() => document.querySelector('#form-object').textContent === 'Face', null, { timeout: 10000 });
  await preview(page, BOX + swept, 0.01);
  await page.locator('#form-object-body').check();
  await page.waitForFunction(() => document.querySelector('#form-object').textContent === 'Body', null, { timeout: 10000 });
  assert.deepEqual((await draft(page)).extent.object, { kind: 'body', body: 'f2' });
  await preview(page, BOX + swept, 0.01);
  await page.locator('#form-ok').click();
  await settled(page, 3);
  await volume(page, BOX + swept, 0.01);
  // Re-edit keeps the body. Turning the other way, the profile rises first and only comes down onto the box after half a turn:
  // the first half turn (Pappus, π · 6 · 40) and then the same swept part as before.
  await tiles(page).nth(2).dblclick();
  await page.locator('#form-panel').waitFor({ state: 'visible' });
  assert.equal(await page.locator('#form-object').textContent(), 'Body');
  await typeInto(page, '#form-angle', '-1');
  await preview(page, BOX + PI * 6 * 40 + swept, 0.01);
  await page.keyboard.press('Escape');
  await settled(page, 3);
  await volume(page, BOX + swept, 0.01);
}

export async function exerciseSweep(page) {
  const circle = circleSketch(2, [0, 0], { id: 'f1' });
  // On XZ (u, v) is world (x, z): up 10 along z, then a quarter arc of radius 10 about (10, 10) to (10, 20).
  const path = sketchOf({ id: 'f2', placement: { origin: 'XZ' }, points: { p1: [0, 0], p2: [0, 10], k: [10, 10], p3: [10, 20] }, lines: { l1: ['p1', 'p2'] }, arcs: { a1: ['k', 'p2', 'p3', false] } });
  await openProject(page, 'Sweep', [circle, path]);
  const full = PI * 4 * (10 + 5 * PI);

  // Select-then-command: the profile selected on the idle canvas fills Profile and arms Path.
  await clickWorld(page, [0.8, 0.8, 0]);
  await page.waitForFunction(() => JSON.parse(document.querySelector('#viewport').dataset.profileSelection || 'null')?.keys?.length === 1, null, { timeout: 10000 });
  await page.locator('#tool-sweep').click();
  await page.locator('#form-panel').waitFor({ state: 'visible' });
  assert.equal(await page.locator('#form-title').textContent(), 'SWEEP');
  assert.equal(await page.locator('#form-sweep-type').inputValue(), 'single');
  assert.equal(await page.locator('#form-profile').textContent(), '1 profile');
  assert.equal(await field(page), 'path');
  await clickWorld(page, [0, 0, 5]);
  const s45 = Math.SQRT1_2 * 10;
  await clickWorld(page, [10 - s45, 0, 10 + s45]);
  assert.match(await page.locator('#form-path').textContent(), /^2 curves · picking/, 'the path field stays armed for more curves');
  await preview(page, full, 0.5);

  // Distance typed, then dragged along the path; releasing commits nothing.
  await typeInto(page, '#form-distance', '0.5');
  await preview(page, full / 2, 0.5);
  await dragHandle(page, '[data-form-handle="distance"]', [-30, 60]);
  await page.waitForFunction(() => document.querySelector('#form-distance').value !== '0.5', null, { timeout: 10000 });
  const fraction = Number(await page.locator('#form-distance').inputValue());
  assert.ok(fraction > 0 && fraction < 1 && fraction !== 0.5, `dragged fraction ${fraction}`);
  await preview(page, full * fraction, 0.5);
  assert.equal((await features(page)).length, 2);
  await typeInto(page, '#form-distance', '1');
  // Taper widens the profile along the path (the centred circle sweeps ∫ π (2 + s tan a)² ds).
  await typeInto(page, '#form-taper', '2');
  const length = 10 + 5 * PI, end = 2 + length * Math.tan(2 * PI / 180);
  await preview(page, PI * length / 3 * (4 + 2 * end + end * end), 1);
  // Refusal: a taper that shrinks the circle to nothing.
  await typeInto(page, '#form-taper', '-20');
  await refused(page, 'shrinks the profile to nothing');
  await typeInto(page, '#form-taper', '0');
  await preview(page, full, 0.5);
  await page.locator('#form-ok').click();
  await settled(page, 3);
  await volume(page, full, 0.5);
  assert.deepEqual((await features(page))[2].path, [{ sketch: 'f2', entity: 'l1' }, { sketch: 'f2', entity: 'a1' }]);
  await page.locator('#undo').click();
  await settled(page, 2);
  await page.locator('#redo').click();
  await settled(page, 3);

  // Re-edit: Parallel orientation and half the path, then Cancel keeps the accepted sweep.
  await tiles(page).nth(2).dblclick();
  await page.locator('#form-panel').waitFor({ state: 'visible' });
  assert.equal(await page.locator('#form-path').textContent(), '2 curves');
  assert.equal(await page.locator('#form-distance').inputValue(), '1');
  await page.locator('#form-path').click();
  assert.equal(await field(page), 'path');
  // Clicking a chosen curve again removes it.
  await clickWorld(page, [10 - s45, 0, 10 + s45]);
  assert.match(await page.locator('#form-path').textContent(), /^1 curve · picking/);
  await preview(page, PI * 4 * 10, 0.2);
  await page.locator('#form-orientation').selectOption('parallel');
  await preview(page, PI * 4 * 10, 0.2);
  await page.locator('#form-cancel').click();
  await settled(page, 3);
  await volume(page, full, 0.5);
}

// Squares centred on (cx, cy) at height z.
const square = (id, side, z, [cx, cy]) => sketchOf({ id, placement: z ? { frame: { axis: 'z', sign: 1, offset: z } } : { origin: 'XY' }, ...rectParts(side, side, cx - side / 2, cy - side / 2) });

export async function exerciseLoft(page) {
  const a = square('f1', 10, 0, [0, 0]);
  const c = square('f2', 4, 10, [20, 0]);
  const tip = sketchOf({ id: 'f3', placement: { frame: { axis: 'z', sign: 1, offset: 20 } }, points: { t: [-20, 0] } });
  await openProject(page, 'Loft', [a, c, tip]);
  const frustum = 10 / 3 * (100 + 16 + 40);

  // The ribbon has its own Loft button; the Create menu entry opens the same command.
  assert.equal(await page.locator('#tool-loft svg use').getAttribute('href'), '#i-loft');
  await page.locator('#tool-loft').click();
  await page.locator('#form-panel').waitFor({ state: 'visible' });
  assert.equal(await page.locator('#form-title').textContent(), 'LOFT');
  assert.equal(await page.locator('#tool-loft').getAttribute('aria-pressed'), 'true');
  await page.keyboard.press('Escape');
  await page.locator('#form-panel').waitFor({ state: 'hidden' });
  await createMenu(page, '#create-menu-loft');
  await page.locator('#form-panel').waitFor({ state: 'visible' });
  assert.equal(await page.locator('#form-title').textContent(), 'LOFT');
  assert.equal(await field(page), 'sections');
  await clickWorld(page, [0, 0, 0]);
  await clickWorld(page, [20, 0, 10]);
  assert.equal(await page.locator('#form-sections li').count(), 2);
  assert.deepEqual((await draft(page)).sections, [{ sketch: 'f1', profile: keys(a)[0] }, { sketch: 'f2', profile: keys(c)[0] }]);
  // An oblique frustum has the volume of the right one (Cavalieri).
  await preview(page, frustum, 0.1);
  // Closed needs three profiles: refused with a message.
  await page.locator('#form-closed').check();
  await refused(page, 'at least three');
  await page.locator('#form-closed').uncheck();
  await preview(page, frustum, 0.1);
  // Reorder: the same solid either way.
  await page.getByRole('button', { name: 'Move down profile 1' }).click();
  assert.deepEqual((await draft(page)).sections.map((section) => section.sketch), ['f2', 'f1']);
  await preview(page, frustum, 0.1);
  // A sketch point can end the loft, not sit in the middle.
  await clickWorld(page, [-20, 0, 20]);
  assert.equal(await page.locator('#form-sections li').count(), 3);
  await page.getByRole('button', { name: 'Move up profile 3' }).click();
  await refused(page, 'first or the last');
  await page.getByRole('button', { name: 'Remove profile 2' }).click();
  assert.equal(await page.locator('#form-sections li').count(), 2);
  await page.getByRole('button', { name: 'Remove profile 2' }).click();
  await clickWorld(page, [0, 0, 0]);
  assert.deepEqual((await draft(page)).sections.map((section) => section.sketch), ['f2', 'f1']);
  await preview(page, frustum, 0.1);
  await page.keyboard.press('Enter');
  await settled(page, 4);
  await volume(page, frustum, 0.1);
  await page.locator('#undo').click();
  await settled(page, 3);
  await page.locator('#redo').click();
  await settled(page, 4);

  // Re-edit restores the ordered list; OK without changes keeps one step.
  await tiles(page).nth(3).dblclick();
  await page.locator('#form-panel').waitFor({ state: 'visible' });
  assert.deepEqual(await page.locator('#form-sections li span').allTextContents(), ['Profile · Sketch 2', 'Profile · Sketch 1']);
  await page.locator('#form-ok').click();
  await settled(page, 4);
  assert.equal((await features(page)).length, 4);
}

export async function exerciseLegacy(page) {
  // A file saved before these tools existed opens and rebuilds as before (every step active).
  const path = new URL('./fixtures/legacy-sketch-v1.foundry.json', import.meta.url);
  const project = JSON.parse(await readFile(path, 'utf8'));
  await openFile(page, fileURLToPath(path), project.document.features.length);
  const states = await read(page, 'feature-states');
  assert.ok(states.every((state) => state.status === 'active'), JSON.stringify(states));
  assert.ok(Number(await read(page, 'volume')) > 0);
  // A version-4 file with a revolve reopens and rebuilds it.
  const sketch = ringSketch();
  await openProject(page, 'Forms', [sketch, { id: 'f2', type: 'revolve', sketch: 'f1', profiles: keys(sketch), axis: { sketch: 'f1', entity: 'ax' }, angle: 90, operation: 'new' }], 4);
  await volume(page, PI / 2 * 6 * 40, 0.1);
}
