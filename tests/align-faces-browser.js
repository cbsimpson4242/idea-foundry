// Modify ▸ Align the Fusion way, with real pointer and keyboard input against the real CAD worker: a plate with a through hole and
// a separate rod that is neither coaxial nor parallel to it. Align opens with nothing selected and From armed; hovering the hole
// wall shows its axis; a click on the wall makes the plate the moving object by itself; a click on the rod's side previews the
// hole seated on the rod; Enter accepts. The result is checked against the kernel's exact face axes (#status[data-axial-faces])
// at off-grid positions, so only the real alignment gives the numbers. Also: a From re-pick swaps the moving object, the Moving
// row moves two bodies together, emptying it or changing Objects keeps the command open, timeline Edit restores the step (Flip
// keeps the hole on the rod), and Undo removes it. Screenshots land in .cache/evidence/align/align-faces-<mode>-<name>.png.
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createProjector } from './projection.js';
import { armFileChooser } from './file-chooser.js';

const EVIDENCE = '.cache/evidence/align';
const status = (page) => page.locator('#status');
const read = async (page, name, fallback = null) => { const text = await status(page).getAttribute(`data-${name}`); return text === null ? fallback : JSON.parse(text); };
const features = (page) => read(page, 'features', []);
const ready = (page) => page.waitForFunction(() => document.querySelector('#status').dataset.state === 'ready', null, { timeout: 60000 });
const fieldIs = (page, field) => page.waitForFunction((value) => document.querySelector('#status').dataset.alignField === value, field, { timeout: 15000 });
const chipIs = (page, id, text) => page.waitForFunction(([key, value]) => document.getElementById(key)?.textContent === value, [id, text], { timeout: 15000 });
const accepted = (page, count) => page.waitForFunction((n) => {
  const s = document.querySelector('#status');
  return s.dataset.state === 'ready' && !s.dataset.aligning && JSON.parse(s.dataset.features || '[]').length === n;
}, count, { timeout: 60000 });
const draftWhere = (page, test) => page.waitForFunction((source) => {
  const text = document.querySelector('#status').dataset.alignDraft;
  return Boolean(text) && new Function('draft', `return (${source})(draft)`)(JSON.parse(text));
}, test.toString(), { timeout: 30000 });
// The shown model has settled: ready, and the preview (if any) is the one for the current draft.
const settled = (page) => page.waitForFunction(() => {
  const s = document.querySelector('#status');
  if (s.dataset.state !== 'ready') return false;
  const draft = s.dataset.alignDraft && JSON.parse(s.dataset.alignDraft);
  const shown = s.dataset.previewFeature && JSON.parse(s.dataset.previewFeature);
  return !draft || (shown && JSON.stringify(shown.align ?? null) === JSON.stringify(draft.align ?? null) && JSON.stringify(shown.bodies) === JSON.stringify(draft.bodies));
}, null, { timeout: 60000 });
const sub = (a, b) => a.map((value, i) => value - b[i]);
const add = (a, b, s = 1) => a.map((value, i) => value + b[i] * s);
const dot = (a, b) => a.reduce((sum, value, i) => sum + value * b[i], 0);
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (a) => a.map((value) => value / Math.hypot(...a));
const close = (a, b, message, tolerance = 1e-5) => a.forEach((value, i) => assert.ok(Math.abs(value - b[i]) <= tolerance * Math.max(1, Math.abs(b[i])), `${message}: ${JSON.stringify(a)} vs ${JSON.stringify(b)}`));

// The scene, at off-grid positions: a 60 × 40 × 12 plate with a Ø12.8 through hole at (21.7, 13.3), a Ø12.4 × 50 rod standing on
// a tilted plane at ROD_BASE along ROD_DIR, and a small box beyond the plate (the second body the Moving row takes).
const HOLE = [21.7, 13.3];
const HOLE_RADIUS = 6.4;
const PLATE_HEIGHT = 12;
const ROD_BASE = [95.3, 31.7, 4.1];
const ROD_DIR = unit([0.3, -0.5, 0.81]);
const ROD_RADIUS = 6.2;
const ROD_HEIGHT = 50;
const ROD_RIGHT = unit(cross([0, 0, 1], ROD_DIR));
const ROD_UP = cross(ROD_DIR, ROD_RIGHT);
const ROD_CENTRE = add(ROD_BASE, ROD_DIR, ROD_HEIGHT / 2);
const HOLE_CENTRE = [...HOLE, PLATE_HEIGHT / 2];
const PLATE = [0, 0, 0, 60, 40, PLATE_HEIGHT];
const SCENE = [
  { id: 'f1', type: 'box', operation: 'new', placement: { origin: 'XY' }, u: 0, v: 0, length: 60, width: 40, height: PLATE_HEIGHT },
  { id: 'f2', type: 'cylinder', operation: 'cut', placement: { origin: 'XY' }, u: HOLE[0], v: HOLE[1], diameter: 2 * HOLE_RADIUS, height: PLATE_HEIGHT + 2, lift: -1 },
  // A free plane's origin is the world origin projected onto it; the rod's base point is placed through u and v.
  { id: 'f3', type: 'cylinder', operation: 'new', placement: { frame: { origin: ROD_DIR.map((value) => value * dot(ROD_BASE, ROD_DIR)), right: ROD_RIGHT, up: ROD_UP } }, u: dot(ROD_BASE, ROD_RIGHT), v: dot(ROD_BASE, ROD_UP), diameter: 2 * ROD_RADIUS, height: ROD_HEIGHT },
  { id: 'f4', type: 'box', operation: 'new', placement: { origin: 'XY' }, u: 4.6, v: 55.2, length: 10, width: 8, height: 6 },
];

async function openScene(page) {
  const directory = await mkdtemp(join(tmpdir(), 'foundry-align-'));
  const path = join(directory, 'align-faces.foundry.json');
  await writeFile(path, JSON.stringify({ format: 'idea-foundry-project', version: 9, app: 'test', name: 'align-faces', savedAt: new Date(0).toISOString(), summary: { steps: SCENE.length }, document: { features: SCENE, metadata: {}, timelinePosition: SCENE.length } }));
  await armFileChooser(page);
  const chooser = page.waitForEvent('filechooser');
  await page.locator('#file-menu-button').click();
  await page.locator('#file-open').click();
  await (await chooser).setFiles(path);
  await page.waitForFunction((n) => JSON.parse(document.querySelector('#status').dataset.features || '[]').length === n && document.querySelector('#status').dataset.state === 'ready', SCENE.length, { timeout: 60000 });
  const states = await read(page, 'feature-states', []);
  assert.deepEqual(states.map((state) => state.status), SCENE.map(() => 'active'), `every scene step builds: ${JSON.stringify(states)}`);
  await page.getByRole('button', { name: 'Fit view', exact: true }).click();
  await page.mouse.move(4, 4);
}
async function openAlign(page) {
  await page.locator('#modify-menu-button').click();
  await page.locator('#modify-menu-align').click();
  await page.locator('#align-panel').waitFor({ state: 'visible' });
}
const at = async (page, point) => (await createProjector(page))(point);
async function hoverAt(page, q) {
  await page.mouse.move(q.x - 3, q.y + 2);
  await page.mouse.move(q.x, q.y, { steps: 3 });
  return read(page, 'align-hover');
}
// A screen point on a curved face whose hover gives that face's axis (not a nearby rim, seam or centre point): candidates from
// the face's visible side, tried in order of the hover's own answer.
async function curvedSpot(page, candidates, body) {
  for (const point of candidates) {
    const q = await at(page, point);
    const hover = await hoverAt(page, q);
    if (hover?.kind === 'face-axis' && hover.body === body) return { q, point, hover };
  }
  throw new Error(`No point on the curved face of ${body} hovers as its axis`);
}
const camera = async (page) => JSON.parse(await page.locator('#viewport canvas').getAttribute('data-camera'))[0];
async function holeWallSpot(page) {
  // The far side of the hole (its inside faces the camera), at a few heights and angles.
  const eye = await camera(page);
  const far = unit([HOLE[0] - eye[0], HOLE[1] - eye[1], 0]);
  const side = [-far[1], far[0], 0];
  const points = [];
  for (const z of [PLATE_HEIGHT * 0.55, PLATE_HEIGHT * 0.4, PLATE_HEIGHT * 0.7]) for (const angle of [0.35, -0.35, 0.7, -0.7, 0]) {
    const radial = add(far.map((value) => value * Math.cos(angle)), side, Math.sin(angle));
    points.push([HOLE[0] + HOLE_RADIUS * radial[0], HOLE[1] + HOLE_RADIUS * radial[1], z]);
  }
  return curvedSpot(page, points, 'f1');
}
async function rodSideSpot(page) {
  // The side of the rod facing the camera, around its middle.
  const eye = await camera(page);
  const points = [];
  for (const s of [0.5, 0.4, 0.6]) {
    const axisPoint = add(ROD_BASE, ROD_DIR, ROD_HEIGHT * s);
    const toward = sub(eye, axisPoint);
    const w = unit(add(toward, ROD_DIR, -dot(toward, ROD_DIR)));
    const v = cross(ROD_DIR, w);
    for (const angle of [0.3, -0.3, 0.6, -0.6, 0]) points.push(add(axisPoint, add(w.map((value) => value * Math.cos(angle)), v, Math.sin(angle)), ROD_RADIUS));
  }
  return curvedSpot(page, points, 'f3');
}
// The kernel's exact axial faces of a body in the shown model: [{ point (nearest the face centre), dir }].
async function axesOf(page, body) {
  const faces = (await read(page, 'axial-faces', [])).filter((face) => face.body === body && face.kind === 'cylinder');
  assert.ok(faces.length, `${body} has a cylindrical face`);
  return faces.map((face) => { const dir = unit(face.dir); return { dir, point: add(face.point, dir, dot(sub(face.center, face.point), dir)) }; });
}
// The hole of the plate (or the rod) sits on the given axis, centred at `centre`.
async function seatedOn(page, body, centre, dir, label) {
  for (const axis of await axesOf(page, body)) {
    assert.ok(Math.hypot(...cross(axis.dir, dir)) < 1e-6, `${label}: ${body}'s axis runs along ${JSON.stringify(dir)} (got ${JSON.stringify(axis.dir)})`);
    close(axis.point, centre, `${label}: ${body}'s axis is centred on the target`);
  }
}
const boundsOf = async (page, id) => { const b = (await read(page, 'body-bounds'))[id]; return [...b.min, ...b.max]; };

export async function exerciseAlignFaces(page, mode) {
  await mkdir(EVIDENCE, { recursive: true });
  const shot = (name) => page.screenshot({ path: `${EVIDENCE}/align-faces-${mode}-${name}.png` });
  await openScene(page);
  const rodBounds = await boundsOf(page, 'f3');
  const boxBounds = await boundsOf(page, 'f4');
  close(await boundsOf(page, 'f1'), PLATE, 'the plate starts at the origin', 1e-6);

  // ---- 1. Nothing selected: Align opens with From armed; hovering the hole wall shows its axis; a click takes the plate -----
  await openAlign(page);
  assert.equal(await status(page).getAttribute('data-align-field'), 'from');
  assert.equal(await page.locator('#align-objects-label').innerText(), 'Moving');
  assert.equal(await page.locator('#align-objects').innerText(), 'Select');
  assert.equal(await page.locator('#align-from').getAttribute('data-active'), 'true', 'From is the armed row');
  assert.equal(await page.locator('#align-objects').getAttribute('data-active'), 'false');
  assert.match(await status(page).innerText(), /^Align · Select a face, edge or point on the part to move \(From\)/);
  const wall = await holeWallSpot(page);
  close(wall.hover.at.point, HOLE_CENTRE, 'the hovered hole axis runs through the middle of the hole', 1e-6);
  assert.ok(Math.hypot(...cross(wall.hover.at.dir, [0, 0, 1])) < 1e-9, 'the hovered axis is the hole axis (Z)');
  await page.locator('#move-markers line.mm-line[data-role="hover"]').first().waitFor({ state: 'attached', timeout: 5000 });
  await shot('1-hover-hole');
  await page.mouse.click(wall.q.x, wall.q.y);
  await fieldIs(page, 'to');
  await chipIs(page, 'align-objects', 'Body1');
  await chipIs(page, 'align-from', 'Face axis · Body1');
  assert.deepEqual(await read(page, 'align-objects'), { bodies: ['f1'], auto: true }, 'the plate moves, chosen by the From pick');
  assert.match(await status(page).innerText(), /^Align · Select a face, edge or point on the target \(To\)/);
  await settled(page);
  console.log(`PASS ${mode}: Align opens with From armed; the hole wall hovers as its axis; a click on it makes the plate the moving object`);

  // ---- 2. A click on the rod's side: the preview seats the hole on the rod; the rod stays ----------------------------------
  const rod = await rodSideSpot(page);
  await page.mouse.click(rod.q.x, rod.q.y);
  await draftWhere(page, (d) => d.align?.from?.kind === 'face-axis' && d.align?.to?.kind === 'face-axis' && d.align.to.body === 'f3');
  await fieldIs(page, '');
  await chipIs(page, 'align-to', 'Face axis · Body2');
  await settled(page);
  await seatedOn(page, 'f1', ROD_CENTRE, ROD_DIR, 'preview');
  close(await boundsOf(page, 'f3'), rodBounds, 'the rod stays', 1e-6);
  close(await boundsOf(page, 'f4'), boxBounds, 'the other box stays', 1e-6);
  assert.equal(await page.locator('#align-ok').isDisabled(), false);
  await page.mouse.move(6, 6);
  await shot('2-preview');
  console.log(`PASS ${mode}: a click on the rod side previews the hole seated on the rod (exact kernel axes), the rod unmoved`);

  // ---- 3. Changing your mind: From again on the rod swaps the moving object (the To on it goes); then back again -----------
  await page.locator('#align-from').click();
  await fieldIs(page, 'from');
  await draftWhere(page, (d) => !d.align);
  await settled(page);
  close(await boundsOf(page, 'f1'), PLATE, 'clearing From puts the plate back', 1e-6);
  await page.mouse.move(rod.q.x - 3, rod.q.y + 2);
  await page.mouse.move(rod.q.x, rod.q.y, { steps: 3 });
  await page.mouse.click(rod.q.x, rod.q.y);
  await fieldIs(page, 'to');
  await chipIs(page, 'align-objects', 'Body2');
  await chipIs(page, 'align-to', 'Select');
  assert.deepEqual(await read(page, 'align-objects'), { bodies: ['f3'], auto: true }, 'the rod moves now');
  await settled(page);
  await hoverAt(page, wall.q);
  await page.mouse.click(wall.q.x, wall.q.y);
  await draftWhere(page, (d) => d.align?.from?.body === 'f3' && d.align?.to?.body === 'f1' && JSON.stringify(d.bodies) === '["f3"]');
  await settled(page);
  await seatedOn(page, 'f3', HOLE_CENTRE, [0, 0, 1], 'rod into the hole');
  close(await boundsOf(page, 'f1'), PLATE, 'the plate stays while the rod moves', 1e-6);
  // And back: From on the plate again (the hole), To on the rod.
  await page.locator('#align-from').click();
  await draftWhere(page, (d) => !d.align);
  await settled(page);
  await hoverAt(page, wall.q);
  await page.mouse.click(wall.q.x, wall.q.y);
  await fieldIs(page, 'to');
  await chipIs(page, 'align-objects', 'Body1');
  await chipIs(page, 'align-to', 'Select');
  await settled(page);
  await hoverAt(page, rod.q);
  await page.mouse.click(rod.q.x, rod.q.y);
  await draftWhere(page, (d) => d.align?.from?.body === 'f1' && d.align?.to?.body === 'f3');
  await settled(page);
  await seatedOn(page, 'f1', ROD_CENTRE, ROD_DIR, 'after swapping back');
  console.log(`PASS ${mode}: picking From again on the rod swaps the moving object to the rod (its To cleared), and back to the plate`);

  // ---- 4. Enter accepts one Align step: exact kernel axes, only the plate moved -------------------------------------------
  await page.keyboard.press('Enter');
  await accepted(page, SCENE.length + 1);
  const step = (await features(page)).at(-1);
  assert.equal(step.type, 'move');
  assert.deepEqual(step.bodies, ['f1']);
  assert.deepEqual([step.align.from.kind, step.align.to.kind], ['face-axis', 'face-axis']);
  assert.equal(step.align.flip, undefined);
  await seatedOn(page, 'f1', ROD_CENTRE, ROD_DIR, 'accepted');
  close(await boundsOf(page, 'f3'), rodBounds, 'the rod stays', 1e-6);
  close(await boundsOf(page, 'f4'), boxBounds, 'the other box stays', 1e-6);
  assert.match(await page.locator('.timeline-feature').nth(SCENE.length).getAttribute('title'), /^Align · 1 body/);
  await page.mouse.move(6, 6);
  await shot('3-after');
  console.log(`PASS ${mode}: Enter adds one Align step; the plate's hole axis is the rod's axis in the kernel result; nothing else moved`);

  // ---- 5. Timeline Edit restores the panel; Flip keeps the hole on the rod; Esc leaves the step as it was --------------------
  await page.locator('.timeline-feature').nth(SCENE.length).dblclick();
  await page.locator('#align-panel').waitFor({ state: 'visible' });
  await chipIs(page, 'align-from', 'Face axis · Body1');
  await chipIs(page, 'align-to', 'Face axis · Body2');
  await chipIs(page, 'align-objects', 'Body1');
  assert.equal(await page.locator('#align-objects').isDisabled(), true, 'an edited step keeps its objects');
  await ready(page);
  await page.locator('#align-flip').click();
  await draftWhere(page, (d) => d.align?.flip === true);
  await settled(page);
  await seatedOn(page, 'f1', ROD_CENTRE, ROD_DIR, 'flipped');
  await page.keyboard.press('Escape');
  await page.locator('#align-panel').waitFor({ state: 'hidden' });
  await accepted(page, SCENE.length + 1);
  assert.equal((await features(page)).at(-1).align.flip, undefined, 'Esc keeps the step unflipped');
  console.log(`PASS ${mode}: timeline Edit restores the Align panel with both face axes; Flip keeps the hole on the rod; Esc changes nothing`);

  // ---- 6. Undo removes the Align -------------------------------------------------------------------------------------------
  await page.locator('#undo').click();
  await accepted(page, SCENE.length);
  close(await boundsOf(page, 'f1'), PLATE, 'Undo puts the plate back', 1e-6);
  console.log(`PASS ${mode}: Undo removes the Align step`);

  // ---- 7. The Moving row moves two bodies together; From must then be on one of them -----------------------------------------
  await openAlign(page);
  await page.locator('#align-objects').click();
  await fieldIs(page, 'objects');
  assert.match(await status(page).innerText(), /^Align · Click the bodies to move together/);
  const plateTop = await at(page, [45.3, 31.1, PLATE_HEIGHT]);
  const boxTop = await at(page, [9.6, 59.2, 6]);
  await page.mouse.click(plateTop.x, plateTop.y);
  await chipIs(page, 'align-objects', 'Body1');
  await ready(page);
  await page.mouse.click(boxTop.x, boxTop.y);
  await chipIs(page, 'align-objects', '2 selected');
  await ready(page);
  await page.locator('#align-objects').click();
  await fieldIs(page, 'from');
  assert.deepEqual(await read(page, 'align-objects'), { bodies: ['f1', 'f4'], auto: false });
  await hoverAt(page, rod.q);
  await page.mouse.click(rod.q.x, rod.q.y);
  await page.waitForFunction(() => /must be on one of the moving objects/.test(document.querySelector('#align-note').textContent), null, { timeout: 10000 });
  assert.deepEqual((await read(page, 'align-objects')).bodies, ['f1', 'f4'], 'an explicit choice is kept');
  await hoverAt(page, wall.q);
  await page.mouse.click(wall.q.x, wall.q.y);
  await fieldIs(page, 'to');
  await settled(page);
  await hoverAt(page, rod.q);
  await page.mouse.click(rod.q.x, rod.q.y);
  await draftWhere(page, (d) => d.align?.to?.body === 'f3' && JSON.stringify(d.bodies) === '["f1","f4"]');
  await settled(page);
  await seatedOn(page, 'f1', ROD_CENTRE, ROD_DIR, 'two bodies');
  const movedBox = await boundsOf(page, 'f4');
  assert.ok(movedBox.some((value, i) => Math.abs(value - boxBounds[i]) > 1), 'the second body moves with the plate');
  await page.keyboard.press('Escape');
  await page.locator('#align-panel').waitFor({ state: 'hidden' });
  await accepted(page, SCENE.length);
  close(await boundsOf(page, 'f4'), boxBounds, 'Esc puts both back', 1e-6);
  console.log(`PASS ${mode}: the Moving row moves two bodies together (From must be on one of them); Esc puts them back`);

  // ---- 8. Emptying the Moving row and changing Objects keep Align open (both used to end it with a page error) -------------------
  await openAlign(page);
  await page.locator('#align-objects').click();
  await page.mouse.click(plateTop.x, plateTop.y);
  await chipIs(page, 'align-objects', 'Body1');
  await ready(page);
  await page.mouse.click(plateTop.x, plateTop.y);
  await chipIs(page, 'align-objects', 'Select');
  await ready(page);
  assert.equal(await page.locator('#align-panel').isVisible(), true, 'deselecting the last body leaves Align open');
  await page.mouse.click(plateTop.x, plateTop.y);
  await chipIs(page, 'align-objects', 'Body1');
  await ready(page);
  await page.locator('#align-object').selectOption('components');
  await fieldIs(page, 'from');
  assert.equal(await page.locator('#align-panel').isVisible(), true, 'changing Objects leaves Align open');
  await chipIs(page, 'align-objects', 'Select');
  await hoverAt(page, rod.q);
  await page.mouse.click(rod.q.x, rod.q.y);
  await page.waitForFunction(() => /belongs to no component/.test(document.querySelector('#align-note').textContent), null, { timeout: 10000 });
  await page.keyboard.press('Escape');
  await page.locator('#align-panel').waitFor({ state: 'hidden' });
  assert.equal((await features(page)).length, SCENE.length);
  console.log(`PASS ${mode}: emptying the Moving row and switching Objects to Components keep Align open; a body with no component gets a plain notice`);
}
