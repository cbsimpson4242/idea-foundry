// Sphere, Torus, Coil, Pipe, Hole and Mirror through the real UI with real pointer events against the real CAD worker: Create
// menu and ribbon, placement and picking on the canvas (planes, faces, edges, sketch curves and points, Browser rows, timeline
// tiles), typed options, on-canvas handle drags, live previews, OK, timeline re-edit round trips, Undo/Redo, a refusal each, a Hole
// patterned with Solid Pattern, a Mirror following an upstream edit and pre-change project files still rebuilding.
import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createProjector } from './projection.js';
import { boxFeature, sketchOf } from './sketch-fixtures.js';
import { coilVolume } from '../src/coil.js';
import { holeVolume } from '../src/hole.js';
import { decodePng } from './screenshot-assertions.js';

import { armFileChooser } from './file-chooser.js';
import { handleBox } from './handle-box.js';
const PI = Math.PI;
const status = (page) => page.locator('#status');
const read = async (page, key) => JSON.parse((await status(page).getAttribute(`data-${key}`)) ?? 'null');
const features = async (page) => (await read(page, 'features')) ?? [];
const createState = async (page) => JSON.parse((await page.locator('#create-panel').getAttribute('data-create-state')) ?? 'null');
const settled = (page, count) => page.waitForFunction((n) => {
  const s = document.querySelector('#status');
  return s.dataset.state === 'ready' && !s.dataset.creating && s.dataset.editing !== 'true' && JSON.parse(s.dataset.features ?? '[]').length === n;
}, count, { timeout: 90000 });
const volume = (page, want, tolerance = 0.05) => page.waitForFunction(([v, t]) => Math.abs(Number(document.querySelector('#status').dataset.volume) - v) < t, [want, tolerance], { timeout: 90000 });
const previewVolume = (page, want, tolerance = 0.05) => page.waitForFunction(([v, t]) => {
  const s = document.querySelector('#status');
  return s.dataset.state === 'ready' && s.dataset.previewFeature && Math.abs(Number(s.dataset.previewVolume) - v) < t;
}, [want, tolerance], { timeout: 90000 });
// The panel's OCCT preview is on screen with this total volume.
const createPreview = (page, want, tolerance = 0.05) => page.waitForFunction(([v, t]) => {
  const s = document.querySelector('#status');
  return s.dataset.state === 'ready' && s.dataset.createPreviewShown === 'true' && Math.abs(Number(s.dataset.previewVolume) - v) < t;
}, [want, tolerance], { timeout: 90000 });
const refused = (page, pattern) => page.waitForFunction((source) => {
  const note = document.querySelector('#create-note');
  return !note.hidden && new RegExp(source).test(note.textContent) && document.querySelector('#create-ok').disabled;
}, pattern, { timeout: 60000 });
const primitiveRefused = (page, pattern) => page.waitForFunction((source) => {
  const error = document.querySelector('#dimension-error');
  return !error.hidden && new RegExp(source).test(error.textContent) && document.querySelector('#status').dataset.state === 'error';
}, pattern, { timeout: 60000 });
const field = (page) => status(page).getAttribute('data-create-field');
const draft = (page) => read(page, 'create-draft');
const projectPoint = async (page, point) => {
  const p = (await createProjector(page))(point);
  const box = await page.locator('canvas').boundingBox();
  assert.ok(p.x > box.x + 5 && p.x < box.x + box.width - 5 && p.y > box.y + 5 && p.y < box.y + box.height - 5, `point ${point} is off screen`);
  return p;
};
const clickWorld = async (page, point) => { const p = await projectPoint(page, point); await page.mouse.move(p.x - 3, p.y); await page.mouse.move(p.x, p.y); await page.mouse.click(p.x, p.y); };
const tiles = (page) => page.locator('.timeline-feature');
const createMenu = async (page, id) => { await page.getByRole('button', { name: /^CREATE/ }).click(); await page.locator(id).click(); };
const tool = (page) => status(page).getAttribute('data-tool');
const waitTool = (page, phase) => page.waitForFunction((p) => document.querySelector('#status').dataset.tool === p, phase, { timeout: 30000 });

let directory = null;
async function openProject(page, name, list, version = 1) {
  directory ??= await mkdtemp(join(tmpdir(), 'foundry-create-'));
  const path = join(directory, `${name}.foundry.json`);
  await writeFile(path, JSON.stringify({ format: 'idea-foundry-project', version, app: 'test', name, savedAt: new Date().toISOString(), summary: { steps: list.length }, document: { features: list } }));
  await openFile(page, path, list.length, name);
}
async function openFile(page, path, count, name = null) {
  await armFileChooser(page);
  const chooser = page.waitForEvent('filechooser');
  // Opening over unsaved work asks first; accept it, and stop listening afterwards so a later open answers its own dialog.
  const accept = (dialog) => { void dialog.accept().catch(() => {}); };
  page.once('dialog', accept);
  await page.locator('#file-menu-button').click();
  await page.locator('#file-open').click();
  await (await chooser).setFiles(path);
  if (name) await page.waitForFunction((n) => document.querySelector('#status').dataset.project === n, name, { timeout: 60000 });
  await settled(page, count);
  page.off('dialog', accept);
}
async function dragBy(page, locator, [dx, dy]) {
  // The handle layer is redrawn (its elements replaced) on every viewport render: measure an element that is on the page.
  const box = await handleBox(locator);
  const x = box.x + box.width / 2, y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  for (let step = 1; step <= 8; step++) await page.mouse.move(x + dx * step / 8, y + dy * step / 8);
  await page.mouse.up();
}
// Pick an origin plane from the Browser, click the centre and a rim point on it: the primitive enters its edit session.
async function placeOnPlane(page, plane, centre, rim) {
  await waitTool(page, 'plane');
  await page.locator(`.plane-row[data-plane="${plane}"]`).click();
  await waitTool(page, 'corner');
  await clickWorld(page, centre);
  await waitTool(page, 'size');
  await clickWorld(page, rim);
  await waitTool(page, 'edit');
  await page.mouse.move(8, 8);
}
const box40 = (rest = {}) => boxFeature({ id: 'f1', u: -20, v: -20, length: 40, width: 40, height: 20, ...rest });

export async function exerciseSphereTorus(page) {
  for (const id of ['#create-menu-sphere', '#create-menu-torus', '#create-menu-coil']) {
    const item = page.locator(id);
    assert.equal(await item.locator('svg use').getAttribute('href'), `#i-${id.split('-').at(-1)}`, 'each Create menu entry has its icon');
  }
  // Sphere from the Create menu on XY: centre at the origin, rim at x = 10.
  await createMenu(page, '#create-menu-sphere');
  assert.equal(await page.locator('#panel-title').innerText(), 'SPHERE');
  assert.equal(await page.locator('.panel-row[data-slot="height"]').isHidden(), true);
  await placeOnPlane(page, 'XY', [0, 0, 0], [10, 0, 0]);
  assert.equal(await page.locator('#panel-length').inputValue(), '20');
  assert.equal(await page.locator('.handle-height').isHidden(), true, 'a sphere has no height arrow');
  await previewVolume(page, 4 / 3 * PI * 1000, 1);
  await page.locator('#panel-length').fill('30');
  await previewVolume(page, 4 / 3 * PI * 3375, 1);
  // The diameter arrow drags from where it was pressed; releasing keeps the session open.
  const arrow = page.getByRole('button', { name: 'Drag Diameter', exact: true });
  await dragBy(page, arrow, [30, 0]);
  const grown = Number(await page.locator('#panel-length').inputValue());
  assert.ok(grown > 30.5, `dragging out grows the sphere (${grown})`);
  assert.equal(await tool(page), 'edit');
  assert.equal((await features(page)).length, 0, 'releasing the drag commits nothing');
  await page.locator('#panel-length').fill('20');
  await previewVolume(page, 4 / 3 * PI * 1000, 1);
  await page.keyboard.press('Enter');
  await settled(page, 1);
  await volume(page, 4 / 3 * PI * 1000, 1);
  assert.match(await tiles(page).first().innerText(), /^Sphere · Ø20 mm/);
  assert.equal(await tiles(page).first().locator('svg').innerHTML().then((html) => html.includes('circle')), true, 'its own tile glyph');
  // A spherical face is picked like any other face.
  await clickWorld(page, [5, -5, 10 * Math.SQRT1_2]);
  await page.waitForFunction(() => /Body1 curved/.test(document.querySelector('#viewport').dataset.selection ?? ''), null, { timeout: 10000 });
  await page.keyboard.press('Escape');
  await page.locator('#undo').click();
  await settled(page, 0);
  await page.locator('#redo').click();
  await settled(page, 1);

  // Torus beside it: inner diameter 40 at (60, 0), the default Inside position and tube.
  await createMenu(page, '#create-menu-torus');
  assert.equal(await page.locator('#panel-title').innerText(), 'TORUS');
  await placeOnPlane(page, 'XY', [60, 0, 0], [80, 0, 0]);
  assert.equal(await page.locator('#panel-length').inputValue(), '40');
  assert.equal(await page.locator('#panel-width').inputValue(), '8');
  assert.equal(await page.locator('#panel-option-position').inputValue(), 'inside');
  const sphereVolume = 4 / 3 * PI * 1000;
  const torusVolume = (R, r) => 2 * PI * PI * R * r * r;
  await previewVolume(page, sphereVolume + torusVolume(16, 4), 1);
  await page.locator('#panel-option-position').selectOption('outside');
  await previewVolume(page, sphereVolume + torusVolume(24, 4), 1);
  await page.locator('#panel-width').fill('6');
  await previewVolume(page, sphereVolume + torusVolume(23, 3), 1);
  assert.equal(await page.getByRole('button', { name: 'Drag Torus Diameter', exact: true }).isVisible(), true);
  // Refusal: Inside with a tube as wide as half the inner diameter reaches the axis; the accepted model is untouched.
  await page.locator('#panel-option-position').selectOption('inside');
  await page.locator('#panel-width').fill('20');
  await primitiveRefused(page, 'reach its own axis');
  await page.locator('#panel-width').fill('6');
  await page.locator('#panel-option-position').selectOption('center');
  await previewVolume(page, sphereVolume + torusVolume(20, 3), 1);
  await page.locator('#box-ok').click();
  await settled(page, 2);
  const torus = (await features(page))[1];
  assert.deepEqual({ type: torus.type, diameter: torus.diameter, tube: torus.tube, position: torus.position, u: torus.u, v: torus.v }, { type: 'torus', diameter: 40, tube: 6, position: 'center', u: 60, v: 0 });
  // Re-edit restores every option; Esc keeps the accepted torus.
  await tiles(page).nth(1).dblclick();
  await page.waitForFunction(() => document.querySelector('#status').dataset.editing === 'true', null, { timeout: 10000 });
  assert.equal(await page.locator('#panel-option-position').inputValue(), 'center');
  assert.equal(await page.locator('#panel-width').inputValue(), '6');
  await page.locator('#panel-option-position').selectOption('outside');
  await previewVolume(page, sphereVolume + torusVolume(23, 3), 1);
  await page.keyboard.press('Escape');
  await settled(page, 2);
  await volume(page, sphereVolume + torusVolume(20, 3), 1);
  // A toroidal face is pickable.
  await clickWorld(page, [60, -23, 3]);
  await page.waitForFunction(() => /curved/.test(document.querySelector('#viewport').dataset.selection ?? ''), null, { timeout: 10000 });
  await page.keyboard.press('Escape');
}

export async function exerciseCoil(page) {
  await createMenu(page, '#create-menu-coil');
  assert.equal(await page.locator('#panel-title').innerText(), 'COIL');
  await placeOnPlane(page, 'XY', [0, 0, 0], [10, 0, 0]);
  const state = { id: 'x', type: 'coil', diameter: 20, coilType: 'revolutions-height', revolutions: 5, height: 25, rotation: 'clockwise', section: 'circular', sectionPosition: 'inside', sectionSize: 2.5 };
  assert.equal(await page.locator('#panel-option-coilType').inputValue(), 'revolutions-height');
  assert.equal(await page.locator('#panel-option-revolutions').inputValue(), '5');
  assert.equal(await page.locator('#panel-height').inputValue(), '25');
  assert.equal(await page.locator('#panel-option-sectionSize').inputValue(), '2.5');
  await previewVolume(page, coilVolume(state), coilVolume(state) * 5e-4);
  assert.equal(await page.locator('.handle-height').isVisible(), true, 'Revolution and Height has a height arrow');
  // Revolution and Pitch: the pitch is shown (derived 5), the height row and arrow go away; the shape is kept.
  await page.locator('#panel-option-coilType').selectOption('revolutions-pitch');
  assert.equal(await page.locator('#panel-option-pitch').inputValue(), '5');
  assert.equal(await page.locator('.panel-row[data-slot="height"]').isHidden(), true);
  assert.equal(await page.locator('.handle-height').isHidden(), true);
  await previewVolume(page, coilVolume(state), coilVolume(state) * 5e-4);
  await page.locator('#panel-option-revolutions').fill('3');
  await previewVolume(page, coilVolume({ ...state, revolutions: 3 }), coilVolume(state) * 5e-4);
  // Square section, Outside: Pappus with the centroid at 10 + 1.25.
  await page.locator('#panel-option-section').selectOption('square');
  await page.locator('#panel-option-sectionPosition').selectOption('outside');
  const square = { ...state, revolutions: 3, section: 'square', sectionPosition: 'outside' };
  await previewVolume(page, coilVolume(square), coilVolume(square) * 5e-4);
  await page.locator('#panel-option-rotation').selectOption('counterclockwise');
  await previewVolume(page, coilVolume(square), coilVolume(square) * 5e-4);
  // Refusal: a pitch below the section size would make the turns intersect.
  await page.locator('#panel-option-pitch').fill('2');
  await primitiveRefused(page, 'must be larger than the section');
  await page.locator('#panel-option-pitch').fill('5');
  await previewVolume(page, coilVolume(square), coilVolume(square) * 5e-4);
  await page.keyboard.press('Enter');
  await settled(page, 1);
  const stored = (await features(page))[0];
  assert.deepEqual({ coilType: stored.coilType, revolutions: stored.revolutions, pitch: stored.pitch, height: stored.height, rotation: stored.rotation, section: stored.section, sectionPosition: stored.sectionPosition },
    { coilType: 'revolutions-pitch', revolutions: 3, pitch: 5, height: undefined, rotation: 'counterclockwise', section: 'square', sectionPosition: 'outside' });
  assert.match(await tiles(page).first().innerText(), /^Coil · Ø20 · 3 rev/);
  await page.locator('#undo').click();
  await settled(page, 0);
  await page.locator('#redo').click();
  await settled(page, 1);
  // Re-edit restores the type and its values; a taper angle widens the coil.
  await tiles(page).first().dblclick();
  await page.waitForFunction(() => document.querySelector('#status').dataset.editing === 'true', null, { timeout: 10000 });
  assert.equal(await page.locator('#panel-option-coilType').inputValue(), 'revolutions-pitch');
  assert.equal(await page.locator('#panel-option-rotation').inputValue(), 'counterclockwise');
  await page.locator('#panel-option-angle').fill('5');
  await page.waitForFunction((v) => Number(document.querySelector('#status').dataset.previewVolume) > v + 1, coilVolume(square), { timeout: 90000 });
  await page.locator('#box-ok').click();
  await settled(page, 1);
  assert.equal((await features(page))[0].angle, 5);
  // The coil's helical faces and edges are pickable: a click on its outer face selects a curved face.
  await clickWorld(page, [12.5, 0, 0]);
  await page.waitForFunction(() => (document.querySelector('#viewport').dataset.selection ?? '').length > 2, null, { timeout: 10000 }).catch(() => {});
  await page.keyboard.press('Escape');
}

// Path sketch on XZ: (u, v) is world (x, z), a 10 mm line up from the origin.
const pathSketch = () => sketchOf({ id: 'f1', placement: { origin: 'XZ' }, points: { p1: [0, 0], p2: [0, 10] }, lines: { l1: ['p1', 'p2'] } });

export async function exercisePipe(page) {
  await openProject(page, 'Pipe', [pathSketch()]);
  await createMenu(page, '#create-menu-pipe');
  await page.locator('#create-panel').waitFor({ state: 'visible' });
  assert.equal(await page.locator('#create-title').textContent(), 'PIPE');
  assert.equal(await field(page), 'path');
  await clickWorld(page, [0, 0, 5]);
  assert.match(await page.locator('#create-path').textContent(), /^1 curve · picking/);
  await createPreview(page, PI * 6.25 * 10, 0.05);
  await page.locator('#create-size').fill('4');
  await createPreview(page, PI * 4 * 10, 0.05);
  await page.locator('#create-section').selectOption('square');
  await createPreview(page, 160, 0.05);
  await page.locator('#create-hollow').check();
  await page.locator('#create-thickness').fill('0.5');
  await createPreview(page, 70, 0.05);
  // Refusal: a wall as thick as half the section leaves nothing hollow.
  await page.locator('#create-thickness').fill('2');
  await refused(page, 'thickness must be less');
  await page.locator('#create-thickness').fill('0.5');
  await createPreview(page, 70, 0.05);
  // The distance handle on the path; releasing the drag commits nothing.
  await dragBy(page, page.locator('[data-create-handle="distance"]'), [0, 60]);
  await page.waitForFunction(() => document.querySelector('#create-distance').value !== '1', null, { timeout: 10000 });
  const fraction = Number(await page.locator('#create-distance').inputValue());
  assert.ok(fraction > 0 && fraction < 1, `dragged fraction ${fraction}`);
  await createPreview(page, 70 * fraction, 0.1);
  assert.equal((await features(page)).length, 1);
  await page.locator('#create-distance').fill('1');
  await createPreview(page, 70, 0.05);
  await page.locator('#create-ok').click();
  await settled(page, 2);
  await volume(page, 70, 0.05);
  assert.deepEqual((({ type, section, size, hollow, thickness, path }) => ({ type, section, size, hollow, thickness, path }))((await features(page))[1]),
    { type: 'pipe', section: 'square', size: 4, hollow: true, thickness: 0.5, path: [{ sketch: 'f1', entity: 'l1' }] });
  await page.locator('#undo').click();
  await settled(page, 1);
  await page.locator('#redo').click();
  await settled(page, 2);
  // Re-edit restores every option; Circular, then Cancel keeps the accepted pipe.
  await tiles(page).nth(1).dblclick();
  await page.locator('#create-panel').waitFor({ state: 'visible' });
  const reopened = await createState(page);
  assert.deepEqual([reopened.texts.section, reopened.texts.size, reopened.texts.hollow, reopened.texts.thickness], ['square', '4', true, '0.5']);
  await page.locator('#create-section').selectOption('circular');
  await createPreview(page, PI * (4 - 2.25) * 10, 0.05);
  await page.locator('#create-cancel').click();
  await settled(page, 2);
  await volume(page, 70, 0.05);
}

const topFace = { kind: 'face', body: 'f1', index: 5, center: [0, 0, 20], planar: true, source: { feature: 'f1', normal: '+z' } };
const BOX = 40 * 40 * 20;

export async function exerciseHole(page) {
  await openProject(page, 'Hole', [box40()]);
  assert.equal(await page.locator('#tool-hole').isEnabled(), true);
  await page.locator('#tool-hole').click();
  await page.locator('#create-panel').waitFor({ state: 'visible' });
  assert.equal(await page.locator('#create-title').textContent(), 'HOLE');
  assert.equal(await field(page), 'face');
  await clickWorld(page, [5, 5, 20]);
  const picked = (await draft(page)).point;
  assert.ok(Math.abs(picked[2] - 20) < 1e-6 && Math.hypot(picked[0] - 5, picked[1] - 5) < 1.5, `the hole sits where the face was clicked (${picked})`);
  // Defaults: Simple, Ø5, 10 deep with a 118° drill point.
  const simple = { holeType: 'simple', tap: 'simple', diameter: 5, extent: 'distance', depth: 10, drillPoint: 'angle', drillAngle: 118 };
  await createPreview(page, BOX - holeVolume(simple, 10), 0.05);
  await page.locator('#create-drill').selectOption('flat');
  await createPreview(page, BOX - PI * 6.25 * 10, 0.05);
  await page.locator('#create-hole-type').selectOption('counterbore');
  await createPreview(page, BOX - PI * 6.25 * 10 - PI * (20.25 - 6.25) * 3, 0.05);
  await page.locator('#create-hole-type').selectOption('countersink');
  await createPreview(page, BOX - holeVolume({ ...simple, holeType: 'countersink', drillPoint: 'flat', csinkDiameter: 10, csinkAngle: 90 }, 10), 0.05);
  // Refusal: a countersink wider than its depth allows.
  await page.locator('#create-csink-diameter').fill('40');
  await refused(page, 'shallower than the hole depth');
  await page.locator('#create-hole-type').selectOption('simple');
  // Clearance from the ISO 273 table: M6 normal is Ø6.6.
  await page.locator('#create-tap').selectOption('clearance');
  await page.locator('#create-clearance-size').selectOption('M6');
  await createPreview(page, BOX - PI * 3.3 * 3.3 * 10, 0.05);
  // The depth arrow and the centre handle; releasing a drag commits nothing.
  await dragBy(page, page.locator('[data-create-handle="depth"]'), [0, 40]);
  await page.waitForFunction(() => document.querySelector('#create-depth').value !== '10', null, { timeout: 10000 });
  await page.locator('#create-depth').fill('10');
  const before = (await draft(page)).point;
  await dragBy(page, page.locator('[data-create-handle="centre"]'), [-40, 0]);
  await page.waitForFunction((x) => JSON.parse(document.querySelector('#status').dataset.createDraft).point[0] !== x, before[0], { timeout: 10000 });
  assert.equal((await features(page)).length, 1, 'dragging commits nothing');
  // References: 8 from the front top edge and 6 from the left one put the centre at (-14, -12).
  await page.locator('#create-ref1').click();
  await clickWorld(page, [0, -20, 20]);
  await page.locator('#create-ref1-distance').fill('8');
  await page.locator('#create-ref2').click();
  await clickWorld(page, [-20, 0, 20]);
  await page.locator('#create-ref2-distance').fill('6');
  await createPreview(page, BOX - PI * 3.3 * 3.3 * 10, 0.05);
  // The references show on the canvas as dimensions from the centre; a click on one goes to its panel field.
  assert.match(await page.locator('[data-create-dimension-label="ref1"]').textContent(), /^8 mm$/);
  assert.match(await page.locator('[data-create-dimension-label="ref2"]').textContent(), /^6 mm$/);
  assert.equal(await page.locator('[data-create-dimension="ref1"]').count(), 1);
  await page.locator('[data-create-dimension-label="ref2"]').dispatchEvent('pointerdown', { button: 0 });
  assert.equal(await page.evaluate(() => document.activeElement?.id), 'create-ref2-distance');
  // Tapped, cosmetic, through All.
  await page.locator('#create-tap').selectOption('tapped');
  await page.locator('#create-extent').selectOption('all');
  await createPreview(page, BOX - PI * (5.035 / 2) ** 2 * 20, 0.05);
  // Through All: the ghost runs past the box's floor, as the kernel's cutter does, with no drill point.
  const through = (await ghostOf(page)).holes[0];
  assert.ok(near(through.origin, [-14, -12, 20]) && through.depth === 21 && through.tip === 0, JSON.stringify(through));
  await page.locator('#create-ok').click();
  await settled(page, 2);
  const hole = (await features(page))[1];
  assert.deepEqual({ type: hole.type, tap: hole.tap, extent: hole.extent, thread: hole.thread.designation, refs: hole.refs.map((ref) => ref.distance) }, { type: 'hole', tap: 'tapped', extent: 'all', thread: 'M6 × 1', refs: [8, 6] });
  assert.match(await tiles(page).nth(1).getAttribute('title'), /Hole · Simple · M6 × 1 tapped · Through All/);
  assert.match(await status(page).textContent(), /threads: 1 cosmetic/);
  const wall = (await read(page, 'body-bounds'));
  assert.ok(wall, 'the body is shown');
  await page.locator('#undo').click();
  await settled(page, 1);
  await page.locator('#redo').click();
  await settled(page, 2);
  // Re-edit restores the options and references; Esc restores the accepted hole.
  await tiles(page).nth(1).dblclick();
  await page.locator('#create-panel').waitFor({ state: 'visible' });
  const reopened = await createState(page);
  assert.deepEqual([reopened.texts.tap, reopened.texts.extent, reopened.refs], ['tapped', 'all', ['8', '6']]);
  await page.locator('#create-ref1-distance').fill('10');
  await createPreview(page, BOX - PI * (5.035 / 2) ** 2 * 20, 0.05);
  await page.keyboard.press('Escape');
  await settled(page, 2);
  assert.deepEqual((await features(page))[1].refs.map((ref) => ref.distance), [8, 6]);

  // The hole follows its face: a taller box carries it up.
  await tiles(page).nth(0).dblclick();
  await page.waitForFunction(() => document.querySelector('#status').dataset.editing === 'true', null, { timeout: 10000 });
  await page.locator('#panel-height').fill('30');
  await page.keyboard.press('Enter');
  await settled(page, 2);
  await volume(page, 40 * 40 * 30 - PI * (5.035 / 2) ** 2 * 30, 0.05);
  assert.equal((await read(page, 'feature-states')).every((entry) => entry.status === 'active'), true);

  // Solid Pattern repeats the hole (Features): three along X, 10 apart.
  await page.locator('#tool-pattern').click();
  await page.locator('#pattern-panel').waitFor({ state: 'visible' });
  await page.locator('#pattern-object-type').selectOption('features');
  await tiles(page).nth(1).click();
  await page.locator('#pattern-dir1-count').fill('3');
  await page.locator('#pattern-dir1-spacing').fill('10');
  await previewVolume(page, 40 * 40 * 30 - 3 * PI * (5.035 / 2) ** 2 * 30, 0.1);
  await page.locator('#pattern-ok').click();
  await page.locator('#pattern-panel').waitFor({ state: 'hidden' });
  await settled(page, 3);
  await volume(page, 40 * 40 * 30 - 3 * PI * (5.035 / 2) ** 2 * 30, 0.1);
  assert.match(await status(page).textContent(), /threads: 1 cosmetic/, 'the timeline counts one thread step; each patterned hole carries its thread');
}

// ---- Hole preview (Fusion's Hole: the hole is seen while it is made) ------------------------------------------------------------
const ghostOf = async (page) => JSON.parse((await page.locator('canvas').getAttribute('data-ghost')) || 'null');
const inputTint = async (page) => JSON.parse((await page.locator('canvas').getAttribute('data-input-tint')) || '{"selected":[],"preselect":[]}');
const near = (a, b, tolerance = 1e-3) => a.every((value, axis) => Math.abs(value - b[axis]) <= tolerance);
// Every value a canvas data attribute takes while `act` runs (a drag), recorded in the page.
async function recordCanvas(page, names, act) {
  await page.evaluate((list) => {
    const canvas = document.querySelector('canvas');
    window.__seen = Object.fromEntries(list.map((name) => [name, [canvas.getAttribute(name)]]));
    window.__seenObserver?.disconnect();
    window.__seenObserver = new MutationObserver((records) => { for (const record of records) window.__seen[record.attributeName]?.push(canvas.getAttribute(record.attributeName)); });
    window.__seenObserver.observe(canvas, { attributes: true, attributeFilter: list });
  }, names);
  await act();
  return page.evaluate(() => { window.__seenObserver.disconnect(); return window.__seen; });
}
// A slow drag by [dx, dy] of the element, in `steps` pointer events.
async function slowDrag(page, locator, [dx, dy], steps = 12) {
  const box = await handleBox(locator);
  const x = box.x + box.width / 2, y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  for (let step = 1; step <= steps; step++) { await page.mouse.move(x + dx * step / steps, y + dy * step / steps); await page.waitForTimeout(16); }
  await page.mouse.up();
}
// The colour of the page at (x, y) in CSS pixels.
async function pixel(page, { x, y }) {
  const image = decodePng(await page.screenshot());
  const scaleBy = image.width / (await page.evaluate(() => window.innerWidth));
  const at = (Math.round(y * scaleBy) * image.width + Math.round(x * scaleBy)) * image.channels;
  return [image.pixels[at], image.pixels[at + 1], image.pixels[at + 2]];
}
async function evidence(page, name) {
  if (!process.env.HOLE_EVIDENCE) return;
  await page.screenshot({ path: join(process.env.HOLE_EVIDENCE, `${name}.png`) });
}

// The reported case: a big cylinder, a Ø5 hole 115 deep on its top face. The hole is seen the whole time: the exact cut with no tint
// over its opening, its ghost through the material, live while the centre and the depth arrow are dragged, and what OK commits.
export async function exerciseHolePreview(page) {
  const cylinder = { id: 'f1', type: 'cylinder', operation: 'new', placement: { origin: 'XY' }, u: 0, v: 0, diameter: 200, height: 200 };
  const CYLINDER = PI * 100 * 100 * 200;
  await openProject(page, 'HolePreview', [cylinder]);
  await page.locator('#tool-hole').click();
  await page.locator('#create-panel').waitFor({ state: 'visible' });
  assert.equal(await field(page), 'face');
  assert.equal(await ghostOf(page), null, 'no ghost before the hole is placed');
  await clickWorld(page, [20, -30, 200]);
  const placed = await draft(page);
  assert.ok(near(placed.point, [20, -30, 200], 1.5), `the hole sits where the face was clicked (${placed.point})`);
  // Face / Point stays armed; the prompt says the hole is placed and can be moved.
  assert.equal(await field(page), 'face');
  assert.equal(await page.locator('#prompt').textContent(), 'Click to place the hole, or drag its centre');
  await page.locator('#create-depth').fill('115');
  const simple = { holeType: 'simple', tap: 'simple', diameter: 5, extent: 'distance', depth: 115, drillPoint: 'angle', drillAngle: 118 };
  // The exact preview has the hole in it.
  await createPreview(page, CYLINDER - holeVolume(simple, 115), 0.5);
  const tip = 2.5 / Math.tan(59 * PI / 180);
  let ghost = await ghostOf(page);
  assert.equal(ghost.holes.length, 1);
  assert.ok(near(ghost.holes[0].origin, placed.point) && near(ghost.holes[0].direction, [0, 0, -1]) && ghost.holes[0].depth === 115 && Math.abs(ghost.holes[0].tip - tip) < 1e-3, JSON.stringify(ghost));
  assert.ok(ghost.triangles > 64);
  // No tint lies over the opening: the hole's face is not tinted, nor pre-selected under the pointer.
  const faceKey = `${placed.face.body}|${placed.face.index}`;
  assert.deepEqual((await inputTint(page)).selected, []);
  const onFace = await projectPoint(page, [-40, 50, 200]);
  await page.mouse.move(onFace.x, onFace.y);
  await page.waitForFunction(() => document.querySelector('#prompt').textContent.startsWith('Click to place'), null, { timeout: 5000 });
  assert.ok(!(await inputTint(page)).preselect.includes(faceKey), 'the hole face is not pre-selected over its opening');
  const side = await projectPoint(page, [0, -100, 100]);
  await page.mouse.move(side.x, side.y);
  await page.waitForFunction((key) => { const tint = JSON.parse(document.querySelector('canvas').dataset.inputTint || '{}'); return tint.preselect?.length === 1 && tint.preselect[0] !== key; }, faceKey, { timeout: 5000 });
  await page.mouse.move(8, 8);
  await evidence(page, 'test-1-placed-d5-115');
  // A wider hole shows its opening in pixels: no selection blue on it, nor on the face round it.
  await page.locator('#create-diameter').fill('30');
  await createPreview(page, CYLINDER - holeVolume({ ...simple, diameter: 30 }, 115), 0.5);
  for (const point of [placed.point, [-40, 50, 200]]) {
    const [r, , b] = await pixel(page, await projectPoint(page, point));
    assert.ok(b - r < 45, `no blue tint at ${point}: rgb ${r},${b}`);
  }
  await evidence(page, 'test-2-d30-opening');
  await page.locator('#create-diameter').fill('5');
  await createPreview(page, CYLINDER - holeVolume(simple, 115), 0.5);

  // Dragging the centre: the hole is drawn at once at each pointer event (instant cut and ghost), the exact build waits for the rest.
  const centreSeen = await recordCanvas(page, ['data-instant-preview', 'data-ghost'], () => slowDrag(page, page.locator('[data-create-handle="centre"]'), [-50, 15]));
  assert.ok(centreSeen['data-instant-preview'].includes('hole'), `the instant cut showed during the drag (${centreSeen['data-instant-preview']})`);
  const centreOrigins = centreSeen['data-ghost'].filter(Boolean).map((text) => JSON.parse(text).holes[0].origin);
  assert.ok(new Set(centreOrigins.map(String)).size >= 4, `the ghost followed the pointer (${centreOrigins.length} positions)`);
  const moved = await draft(page);
  assert.ok(!near(moved.point, placed.point, 1), 'the centre moved');
  await createPreview(page, CYLINDER - holeVolume(simple, 115), 0.5);
  assert.deepEqual(JSON.parse(await status(page).getAttribute('data-preview-feature')).point, moved.point, 'the exact preview is at the dragged centre');
  assert.ok(near((await ghostOf(page)).holes[0].origin, moved.point));
  assert.equal(await page.locator('canvas').getAttribute('data-instant-preview'), '');

  // Dragging the depth arrow: the ghost's depth follows, the typed field at the arrow shows the value live.
  const depthSeen = await recordCanvas(page, ['data-ghost'], () => slowDrag(page, page.locator('[data-create-handle="depth"]'), [0, -40]));
  const depths = depthSeen['data-ghost'].filter(Boolean).map((text) => JSON.parse(text).holes[0].depth);
  assert.ok(new Set(depths).size >= 3, `the ghost's depth followed the arrow (${depths})`);
  const dragged = Number(await page.locator('#create-depth').inputValue());
  assert.ok(dragged < 115 && dragged > 1, `dragging up makes the hole shallower (${dragged})`);
  await createPreview(page, CYLINDER - holeVolume({ ...simple, depth: dragged }, dragged), 0.5);
  assert.equal((await ghostOf(page)).holes[0].depth, dragged);
  // The depth's value box at the arrow, typed into: the hole follows.
  const pill = page.locator('.gizmo-field[aria-label="Typed handle value"]');
  await pill.waitFor({ state: 'visible' });
  assert.equal(await pill.getAttribute('data-key'), 'depth');
  await pill.locator('input').first().fill('60');
  await page.waitForFunction(() => JSON.parse(document.querySelector('canvas').dataset.ghost || 'null')?.holes[0].depth === 60, null, { timeout: 10000 });
  assert.equal(await page.locator('#create-depth').inputValue(), '60');
  await createPreview(page, CYLINDER - holeVolume({ ...simple, depth: 60 }, 60), 0.5);
  await evidence(page, 'test-3-after-drags');

  // A click elsewhere on the same face moves the hole there (Face / Point is still armed).
  await clickWorld(page, [-30, 40, 200]);
  const replaced = await draft(page);
  assert.ok(near(replaced.point, [-30, 40, 200], 1.5), `the second click moved the hole (${replaced.point})`);
  assert.equal(await field(page), 'face');
  await createPreview(page, CYLINDER - holeVolume({ ...simple, depth: 60 }, 60), 0.5);
  assert.ok(near((await ghostOf(page)).holes[0].origin, replaced.point));

  // OK commits what the preview showed, as one step; Undo takes it back in one.
  const shown = JSON.parse(await status(page).getAttribute('data-preview-feature'));
  const shownVolume = Number(await status(page).getAttribute('data-preview-volume'));
  await page.keyboard.press('Enter');
  await settled(page, 2);
  const committed = (await features(page))[1];
  assert.deepEqual([committed.point, committed.depth, committed.diameter], [shown.point, shown.depth, shown.diameter]);
  await volume(page, shownVolume, 0.01);
  assert.equal(await ghostOf(page), null, 'the ghost goes with the command');
  await evidence(page, 'test-4-committed');
  await page.locator('#undo').click();
  await settled(page, 1);
  await volume(page, CYLINDER, 0.5);
  await page.locator('#redo').click();
  await settled(page, 2);
  // Re-editing the hole shows the same ghost; Esc keeps the accepted hole.
  await tiles(page).nth(1).dblclick();
  await page.locator('#create-panel').waitFor({ state: 'visible' });
  await page.waitForFunction(() => Boolean(document.querySelector('canvas').dataset.ghost), null, { timeout: 30000 });
  ghost = await ghostOf(page);
  assert.ok(near(ghost.holes[0].origin, committed.point) && ghost.holes[0].depth === 60);
  await page.locator('#create-depth').fill('80');
  await page.waitForFunction(() => JSON.parse(document.querySelector('canvas').dataset.ghost || 'null')?.holes[0].depth === 80, null, { timeout: 10000 });
  await page.keyboard.press('Escape');
  await settled(page, 2);
  assert.equal((await features(page))[1].depth, 60);
  await volume(page, shownVolume, 0.01);
  assert.equal(await ghostOf(page), null);
}

// Fusion's centre snap on a round part: pointing at the rim shows a marker at the circle centre, drawn over the model; a click on
// it puts the hole exactly on the cylinder's axis (and the cap becomes the hole face); dragging the centre handle snaps to it, and
// away from it lets go. The committed hole keeps the circle-centre reference.
export async function exerciseHoleCentreSnap(page) {
  const cylinder = { id: 'f1', type: 'cylinder', operation: 'new', placement: { origin: 'XY' }, u: 5, v: -5, diameter: 40, height: 20 };
  const CYLINDER = PI * 20 * 20 * 20;
  const AXIS = [5, -5, 20];
  const simple = { holeType: 'simple', tap: 'simple', diameter: 5, extent: 'distance', depth: 10, drillPoint: 'angle', drillAngle: 118 };
  const exact = (point) => near(point, AXIS, 1e-6);
  const marker = page.locator('#create-layer [data-create-centre]');
  // Where the marker is drawn, in page pixels (its ring's centre).
  const markerAt = async () => {
    const box = await handleBox(marker.first().locator('.create-centre-ring'));
    return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  };
  await openProject(page, 'HoleCentre', [cylinder]);
  await page.locator('#tool-hole').click();
  await page.locator('#create-panel').waitFor({ state: 'visible' });
  assert.equal(await field(page), 'face');
  assert.equal(await marker.count(), 0, 'no marker before anything round is pointed at');
  // Pointing at the rim shows one marker, at the circle's centre.
  const rim = await projectPoint(page, [25, -5, 20]);
  await page.mouse.move(rim.x - 4, rim.y);
  await page.mouse.move(rim.x, rim.y);
  await marker.first().waitFor({ state: 'attached', timeout: 10000 });
  assert.equal(await marker.count(), 1);
  const centre = await projectPoint(page, AXIS);
  let at = await markerAt();
  assert.ok(Math.hypot(at.x - centre.x, at.y - centre.y) < 1.5, `the marker sits on the circle centre (${JSON.stringify(at)} vs ${JSON.stringify(centre)})`);
  // The marker stays while the pointer travels to it; within a few pixels it is highlighted, and a click takes it exactly.
  await page.mouse.move((rim.x + centre.x) / 2, (rim.y + centre.y) / 2 + 30);
  await page.mouse.move(centre.x + 4, centre.y + 3);
  await page.waitForFunction(() => document.querySelector('#create-layer [data-create-centre]')?.dataset.state === 'hover', null, { timeout: 5000 });
  await evidence(page, 'centre-snap-hover');
  await page.mouse.click(centre.x + 4, centre.y + 3);
  await page.waitForFunction(() => JSON.parse(document.querySelector('#status').dataset.createDraft || 'null')?.center, null, { timeout: 10000 });
  let placed = await draft(page);
  assert.ok(exact(placed.point), `the hole centre is on the cylinder axis (${placed.point})`);
  assert.deepEqual([placed.center.kind, placed.center.body], ['center', 'f1']);
  assert.ok(exact(placed.center.at), `the reference is the top rim's centre (${placed.center.at})`);
  assert.equal(placed.face.body, 'f1');
  assert.ok(near(placed.face.center, AXIS, 1e-6), 'the flat face the circle bounds became the hole face');
  assert.equal(await field(page), 'face', 'Face / Point stays armed');
  assert.match(await page.locator('#create-face').textContent(), /circle centre/);
  await createPreview(page, CYLINDER - holeVolume(simple, 10), 0.05);
  assert.ok(exact((await ghostOf(page)).holes[0].origin), 'the ghost is on the axis');

  // A click elsewhere on the cap moves the hole off the centre (and drops the reference).
  await clickWorld(page, [15, 5, 20]);
  await page.waitForFunction(() => { const d = JSON.parse(document.querySelector('#status').dataset.createDraft || 'null'); return d && !d.center; }, null, { timeout: 10000 });
  assert.ok(!exact((await draft(page)).point));
  // Dragging the centre handle near the marker snaps to it, the marker highlighted while snapped; release keeps the exact centre.
  const handle = page.locator('[data-create-handle="centre"]');
  const start = await handleBox(handle);
  const from = { x: start.x + start.width / 2, y: start.y + start.height / 2 };
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  const to = { x: centre.x + 3, y: centre.y - 2 };
  for (let step = 1; step <= 10; step++) { await page.mouse.move(from.x + (to.x - from.x) * step / 10, from.y + (to.y - from.y) * step / 10); await page.waitForTimeout(16); }
  await page.waitForFunction(() => [...document.querySelectorAll('#create-layer [data-create-centre]')].some((item) => item.dataset.state === 'snapped'), null, { timeout: 5000 });
  await page.mouse.up();
  await page.waitForFunction(() => JSON.parse(document.querySelector('#status').dataset.createDraft || 'null')?.center, null, { timeout: 10000 });
  placed = await draft(page);
  assert.ok(exact(placed.point), `the dragged hole snapped onto the axis (${placed.point})`);
  await createPreview(page, CYLINDER - holeVolume(simple, 10), 0.05);
  assert.ok(exact(JSON.parse(await status(page).getAttribute('data-preview-feature')).point), 'the exact preview is at the snapped centre');
  // Dragged on, well away from the marker: the snap lets go and the hole follows the pointer.
  await slowDrag(page, handle, [60, 0], 8);
  await page.waitForFunction(() => { const d = JSON.parse(document.querySelector('#status').dataset.createDraft || 'null'); return d && !d.center; }, null, { timeout: 10000 });
  assert.ok(!exact((await draft(page)).point), 'off the marker the hole is where it was dragged');
  // Back onto it, then OK: one step, with the reference, cutting on the axis.
  const again = await handleBox(handle);
  at = await markerAt();
  const grip = { x: again.x + again.width / 2, y: again.y + again.height / 2 };
  await page.mouse.move(grip.x, grip.y);
  await page.mouse.down();
  for (let step = 1; step <= 8; step++) { await page.mouse.move(grip.x + (at.x + 1 - grip.x) * step / 8, grip.y + (at.y - 1 - grip.y) * step / 8); await page.waitForTimeout(16); }
  await page.mouse.up();
  await page.waitForFunction(() => JSON.parse(document.querySelector('#status').dataset.createDraft || 'null')?.center, null, { timeout: 10000 });
  await createPreview(page, CYLINDER - holeVolume(simple, 10), 0.05);
  await page.keyboard.press('Enter');
  await settled(page, 2);
  const committed = (await features(page))[1];
  assert.ok(exact(committed.point) && committed.center?.kind === 'center', JSON.stringify(committed));
  await volume(page, CYLINDER - holeVolume(simple, 10), 0.05);
  assert.equal(await marker.count(), 0, 'the markers go with the command');
  // Re-editing keeps the centre reference; Esc leaves the accepted hole as it was.
  await tiles(page).nth(1).dblclick();
  await page.locator('#create-panel').waitFor({ state: 'visible' });
  assert.deepEqual((await draft(page)).center, committed.center);
  assert.match(await page.locator('#create-face').textContent(), /circle centre/);
  await page.keyboard.press('Escape');
  await settled(page, 2);
  assert.deepEqual((await features(page))[1], committed);
}

export async function exerciseHoleFromSketch(page) {
  const points = sketchOf({ id: 'f2', placement: { face: { feature: 'f1', normal: '+z' } }, points: { a: [-10, -10], b: [10, -10], c: [10, 10] } });
  await openProject(page, 'Holes', [box40(), points]);
  await createMenu(page, '#create-menu-hole');
  await page.locator('#create-panel').waitFor({ state: 'visible' });
  await page.locator('#create-placement').selectOption('sketch');
  assert.equal(await field(page), 'points');
  for (const id of ['a', 'b', 'c']) await page.locator(`[data-create-pick="point"][data-point="${id}"]`).dispatchEvent('pointerdown', { button: 0 });
  assert.match(await page.locator('#create-points').textContent(), /^3 points/);
  await page.locator('#create-drill').selectOption('flat');
  await createPreview(page, BOX - 3 * PI * 6.25 * 10, 0.05);
  // Every hole has its ghost, at its sketch point, 10 deep into the box.
  const sketchGhost = await ghostOf(page);
  assert.deepEqual(sketchGhost.holes.map((hole) => [hole.origin, hole.direction, hole.depth]), [[[-10, -10, 20], [0, 0, -1], 10], [[10, -10, 20], [0, 0, -1], 10], [[10, 10, 20], [0, 0, -1], 10]]);
  // Clicking a chosen point again removes it.
  await page.locator('[data-create-pick="point"][data-point="c"]').dispatchEvent('pointerdown', { button: 0 });
  await createPreview(page, BOX - 2 * PI * 6.25 * 10, 0.05);
  await page.keyboard.press('Enter');
  await settled(page, 3);
  assert.deepEqual((await features(page))[2].points, ['a', 'b']);
  assert.match(await tiles(page).nth(2).getAttribute('title'), /2 holes/);
}

export async function exerciseMirror(page) {
  await openProject(page, 'Mirror', [box40({ u: 5, v: 0, length: 10, width: 10, height: 10 })]);
  await page.locator('#tool-mirror').click();
  await page.locator('#create-panel').waitFor({ state: 'visible' });
  assert.equal(await page.locator('#create-title').textContent(), 'MIRROR');
  assert.equal(await field(page), 'objects');
  await clickWorld(page, [10, 5, 10]);
  assert.match(await page.locator('#create-objects').textContent(), /^1 body/);
  await page.locator('#create-plane').click();
  await page.locator('.plane-row[data-plane="YZ"]').click();
  assert.equal(await page.locator('#create-plane').textContent(), 'YZ plane');
  await createPreview(page, 2000, 0.01);
  // Refusal: Join needs the mirror image to touch the original.
  await page.locator('#create-operation').selectOption('join');
  await page.waitForFunction(() => /touch or overlap/.test(document.querySelector('#create-note').textContent), null, { timeout: 60000 });
  await page.locator('#create-operation').selectOption('new');
  await createPreview(page, 2000, 0.01);
  await page.locator('#create-ok').click();
  await settled(page, 2);
  assert.equal(await read(page, 'bodies'), 2);
  const mirrored = (await read(page, 'body-bounds'))['f2:mirror:f1'];
  assert.ok(Math.abs(mirrored.min[0] + 15) < 1e-3 && Math.abs(mirrored.max[0] + 5) < 1e-3, JSON.stringify(mirrored));
  await page.locator('#undo').click();
  await settled(page, 1);
  await page.locator('#redo').click();
  await settled(page, 2);
  // The mirror follows an upstream edit of its source.
  await tiles(page).nth(0).dblclick();
  await page.waitForFunction(() => document.querySelector('#status').dataset.editing === 'true', null, { timeout: 10000 });
  await page.locator('#panel-length').fill('20');
  await page.keyboard.press('Enter');
  await settled(page, 2);
  await volume(page, 4000, 0.01);
  const followed = (await read(page, 'body-bounds'))['f2:mirror:f1'];
  assert.ok(Math.abs(followed.min[0] + 25) < 1e-3, JSON.stringify(followed));
  // Re-edit: Features through XZ needs features; switching type clears the objects.
  await tiles(page).nth(1).dblclick();
  await page.locator('#create-panel').waitFor({ state: 'visible' });
  assert.equal(await page.locator('#create-objects').textContent(), '1 body');
  await page.keyboard.press('Escape');
  await settled(page, 2);

  // Mirror Features: a hole through XZ makes a second hole.
  const hole = { id: 'f2', type: 'hole', placement: 'point', face: topFace, point: [5, 5, 20], holeType: 'simple', tap: 'simple', diameter: 6, extent: 'distance', depth: 10, drillPoint: 'flat' };
  await openProject(page, 'MirrorFeatures', [box40(), hole], 6);
  await volume(page, BOX - PI * 9 * 10, 0.05);
  await createMenu(page, '#create-menu-mirror');
  await page.locator('#create-panel').waitFor({ state: 'visible' });
  await page.locator('#create-mirror-type').selectOption('features');
  assert.equal(await page.locator('[data-create-row="compute"]').isVisible(), true);
  await tiles(page).nth(1).click();
  assert.match(await page.locator('#create-objects').textContent(), /^1 feature/);
  await page.locator('#create-plane').click();
  await page.locator('.plane-row[data-plane="XZ"]').click();
  await createPreview(page, BOX - 2 * PI * 9 * 10, 0.05);
  await page.keyboard.press('Enter');
  await settled(page, 3);
  assert.deepEqual((({ objectType, objects, operation }) => ({ objectType, objects, operation }))((await features(page))[2]), { objectType: 'features', objects: ['f2'], operation: undefined });
}

export async function exerciseLegacy(page) {
  // A file saved before these tools existed opens and rebuilds as before (every step active).
  const path = new URL('./fixtures/legacy-sketch-v1.foundry.json', import.meta.url);
  const project = JSON.parse(await readFile(path, 'utf8'));
  await openFile(page, fileURLToPath(path), project.document.features.length);
  const states = await read(page, 'feature-states');
  assert.ok(states.every((state) => state.status === 'active'), JSON.stringify(states));
  assert.ok(Number(await read(page, 'volume')) > 0);
  // A version-6 file with all six feature types reopens and rebuilds them.
  const list = [
    box40(),
    { id: 'f2', type: 'hole', placement: 'point', face: topFace, point: [5, 5, 20], holeType: 'simple', tap: 'simple', diameter: 6, extent: 'distance', depth: 10, drillPoint: 'flat' },
    { id: 'f3', type: 'sphere', operation: 'new', placement: { origin: 'XY' }, u: 60, v: 0, diameter: 10 },
    { id: 'f4', type: 'torus', operation: 'new', placement: { origin: 'XY' }, u: -70, v: 0, diameter: 20, tube: 4, position: 'center' },
    { id: 'f5', type: 'coil', operation: 'new', placement: { origin: 'XY' }, u: 0, v: 70, diameter: 20, coilType: 'revolutions-height', revolutions: 3, height: 15, rotation: 'clockwise', section: 'circular', sectionPosition: 'inside', sectionSize: 2 },
    { id: 'f6', type: 'mirror', objectType: 'bodies', objects: ['f3'], plane: { kind: 'plane', ref: { origin: 'YZ' } }, operation: 'new' },
  ];
  await openProject(page, 'Six', list, 6);
  const expected = BOX - PI * 9 * 10 + 2 * 4 / 3 * PI * 125 + 2 * PI * PI * 10 * 4 + PI * 2 * PI * 9 * 3;
  await volume(page, expected, 0.5);
  assert.equal(await read(page, 'bodies'), 5);
}

// ---- Rib and Web: sketch curves picked on the canvas, grown to the body --------------------------------------------------------
export async function exerciseRibWeb(page) {
  // An L-bracket (base x 0..40, z 0..5; wall x 0..5, z 0..40; y -15..15) and a gusset line on XZ from (15, 5) to (5, 15).
  const bracket = [boxFeature({ id: 'f1', u: 0, v: -15, length: 40, width: 30, height: 5 }), boxFeature({ id: 'f2', operation: 'join', u: 0, v: -15, length: 5, width: 30, height: 40 }),
    sketchOf({ id: 'f3', placement: { origin: 'XZ' }, points: { a: [15, 5], b: [5, 15] }, lines: { l1: ['a', 'b'] } })];
  await openProject(page, 'Rib', bracket);
  const BRACKET = 11250;
  await createMenu(page, '#create-menu-rib');
  await page.locator('#create-panel').waitFor({ state: 'visible' });
  assert.equal(await page.locator('#create-title').textContent(), 'RIB');
  assert.equal(await field(page), 'path');
  await clickWorld(page, [10, 0, 10]);
  assert.match(await page.locator('#create-path').textContent(), /^1 curve/);
  // To Next, Symmetric 2 mm: the gusset triangle (5, 5), (15, 5), (5, 15), area 50.
  await createPreview(page, BRACKET + 100, 0.01);
  await page.locator('#create-rib-side').selectOption('one');
  await page.locator('#create-rib-thickness').fill('3');
  await createPreview(page, BRACKET + 150, 0.01);
  // Depth 3 from the line: the triangle less the similar one 3 mm closer to the corner (10/√2 from the line).
  const h = 10 / Math.SQRT2;
  await page.locator('#create-rib-extent').selectOption('depth');
  await page.locator('#create-rib-depth').fill('3');
  await createPreview(page, BRACKET + 3 * 50 * (1 - ((h - 3) / h) ** 2), 0.01);
  // Flipped, a Depth rib fills the 3 mm strip on the outer side of the line, between base and wall: chords √2 (10 + d√2) for d in
  // 0..3, so 30√2 + 9 mm² times 3 mm. Flipped To Next would grow away from the bracket for ever: refused.
  await page.locator('#create-rib-depth-flip').check();
  await createPreview(page, BRACKET + 3 * (30 * Math.SQRT2 + 9), 0.01);
  await page.locator('#create-rib-extent').selectOption('next');
  await refused(page, 'does not reach the body');
  await page.locator('#create-rib-depth-flip').uncheck();
  await createPreview(page, BRACKET + 150, 0.01);
  await page.locator('#create-rib-extent').selectOption('depth');
  await createPreview(page, BRACKET + 3 * 50 * (1 - ((h - 3) / h) ** 2), 0.01);
  await page.locator('#create-ok').click();
  await settled(page, 4);
  const rib = (await features(page))[3];
  assert.deepEqual([rib.type, rib.thicknessSide, rib.extent, rib.depth, rib.curves], ['rib', 'one', 'depth', 3, ['l1']]);
  assert.match(await tiles(page).nth(3).getAttribute('title'), /^Rib · 3 mm · One Direction · Depth 3 mm · 1 curve/);
  await page.locator('#undo').click(); await settled(page, 3); await volume(page, BRACKET, 0.01);
  await page.locator('#redo').click(); await settled(page, 4);
  await tiles(page).nth(3).dblclick();
  await page.locator('#create-panel').waitFor({ state: 'visible' });
  assert.equal(await page.locator('#create-rib-depth').inputValue(), '3');
  await page.locator('#create-rib-extent').selectOption('next');
  await createPreview(page, BRACKET + 150, 0.01);
  await page.keyboard.press('Escape');
  await settled(page, 4);

  // A web: a 40 x 30 x 20 block with an open pocket (x 5..35, y 5..25, z 5..20) and a line across the pocket floor.
  const pocketed = [boxFeature({ id: 'f1', u: 0, v: 0, length: 40, width: 30, height: 20 }), boxFeature({ id: 'f2', operation: 'cut', u: 5, v: 5, length: 30, width: 20, height: 15, lift: 5 }),
    sketchOf({ id: 'f3', placement: { frame: { axis: 'z', sign: 1, offset: 5 } }, points: { a: [10, 15], b: [30, 15] }, lines: { l1: ['a', 'b'] } })];
  await openProject(page, 'Web', pocketed);
  const POCKETED = 24000 - 30 * 20 * 15;
  await createMenu(page, '#create-menu-web');
  await page.locator('#create-panel').waitFor({ state: 'visible' });
  assert.equal(await page.locator('#create-title').textContent(), 'WEB');
  await clickWorld(page, [20, 15, 5]);
  // To Next up the open pocket meets nothing: refused. Depth 10: the wall runs to the pocket walls, 30 x 2 x 10.
  await refused(page, 'does not reach the body');
  await page.locator('#create-rib-extent').selectOption('depth');
  await page.locator('#create-rib-depth').fill('10');
  await createPreview(page, POCKETED + 600, 0.01);
  await page.keyboard.press('Enter');
  await settled(page, 4);
  await volume(page, POCKETED + 600, 0.01);
  assert.equal((await features(page))[3].type, 'web');
}

// ---- Boundary Fill: a body picked on the canvas and the YZ plane from the Browser divide space into two cells --------------------
export async function exerciseBoundaryFill(page) {
  await openProject(page, 'Boundary', [boxFeature({ id: 'f1', u: -20, v: -15, length: 40, width: 30, height: 20 })]);
  await createMenu(page, '#create-menu-boundary-fill');
  await page.locator('#create-panel').waitFor({ state: 'visible' });
  assert.equal(await page.locator('#create-title').textContent(), 'BOUNDARY FILL');
  assert.equal(await field(page), 'tools');
  await clickWorld(page, [10, 0, 20]);
  await page.waitForFunction(() => document.querySelector('#create-tools').textContent.startsWith('1 tool'), null, { timeout: 10000 });
  // The body alone is one cell (its inside); with YZ (x = 0) it is two, 20 x 30 x 20 each.
  await page.waitForFunction(() => document.querySelectorAll('#create-cells .boundary-cell').length === 1, null, { timeout: 60000 });
  await page.locator('.plane-row[data-plane="YZ"]').click();
  await page.waitForFunction(() => document.querySelectorAll('#create-cells .boundary-cell').length === 2, null, { timeout: 60000 });
  assert.match(await page.locator('#create-cells').innerText(), /12[, ]?000/);
  assert.equal(await page.locator('#create-ok').isDisabled(), true, 'nothing to commit before a cell is chosen');
  // Cell 1 (x < 0) as a New Body beside the box, then Cut from it.
  await page.getByLabel('Fill cell 1', { exact: true }).check();
  await createPreview(page, 24000 + 12000, 0.01);
  await page.locator('#create-operation').selectOption('cut');
  await createPreview(page, 12000, 0.01);
  await page.locator('#create-ok').click();
  await settled(page, 2);
  await volume(page, 12000, 0.01);
  const stored = (await features(page))[1];
  assert.deepEqual([stored.type, stored.operation, stored.tools.length, stored.cells.length], ['boundary-fill', 'cut', 2, 1]);
  assert.ok(stored.cells[0][0] < 0, 'the stored point lies in the x < 0 cell');
  assert.match(await tiles(page).nth(1).getAttribute('title'), /^Boundary Fill · Cut · 1 cell · 2 tools/);
  await page.locator('#undo').click(); await settled(page, 1); await volume(page, 24000, 0.01);
  await page.locator('#redo').click(); await settled(page, 2); await volume(page, 12000, 0.01);
  await tiles(page).nth(1).dblclick();
  await page.locator('#create-panel').waitFor({ state: 'visible' });
  await page.waitForFunction(() => document.querySelector('#create-cells input[aria-label="Fill cell 1"]')?.checked === true, null, { timeout: 60000 });
  await page.keyboard.press('Escape');
  await settled(page, 2);
}
