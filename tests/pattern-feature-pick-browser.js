// The reported speaker baffle, with real pointer input: a 209 mm disk (10 mm thick, off the origin, so the default Z axis would put
// the copies in the wrong place) with one hole near its rim. Pattern opens with Objects armed; Pattern on Path, Object Type =
// Features; hovering the hole's wall names and tints the feature that made it; a click selects it (again: removes it; the timeline
// step shows it pressed); a click on the disk's own face selects the disk's feature. Switching to Circular keeps Objects and the
// Object Type. The disk's cylindrical face is the axis; Quantity 8 over a full turn gives 8 exact through-holes (the exact volume).
// The hole is made three ways: a Cylinder Cut built in the app, and a Hole and a sketch circle extruded as Cut opened from a project.
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { serializeProject } from '../src/project.js';
import { armFileChooser } from './file-chooser.js';
import { createProjector } from './projection.js';
import { circleSketch } from './sketch-fixtures.js';
import { clickWorld, cylinder, features, hoverWorld, jsonData, ready, statusData } from './pattern-axis-model.js';

const DISK = { centre: [40, -30], diameter: 209, height: 10 };
const HOLE = { offset: 92, diameter: 8 };
const HOLE_CENTRE = [DISK.centre[0] + HOLE.offset, DISK.centre[1]];
const EXPECTED = Math.PI * ((DISK.diameter / 2) ** 2 - 8 * (HOLE.diameter / 2) ** 2) * DISK.height;
const near = (a, b, tolerance, what) => assert.ok(Math.abs(a - b) <= tolerance, `${what}: ${a} != ${b}`);
const pick = (page) => jsonData(page, 'pattern-pick');
const camera = async (page) => JSON.parse(await page.locator('canvas').getAttribute('data-camera'));
const promptText = (page) => page.locator('#prompt').textContent();

// A point of the hole's wall the camera sees through the hole's opening: the far side, just under the top.
async function holeWall(page) {
  const [position] = await camera(page);
  const away = Math.atan2(HOLE_CENTRE[1] - position[1], HOLE_CENTRE[0] - position[0]);
  const r = HOLE.diameter / 2;
  return [HOLE_CENTRE[0] + r * Math.cos(away), HOLE_CENTRE[1] + r * Math.sin(away), DISK.height - 1.5];
}
// A point of the disk's rim (its cylindrical face) facing the camera, and of its top face between the centre and the hole.
async function rimPoint(page) {
  const [position] = await camera(page);
  const toward = Math.atan2(position[1] - DISK.centre[1], position[0] - DISK.centre[0]) + 0.4;
  const r = DISK.diameter / 2;
  return [DISK.centre[0] + r * Math.cos(toward), DISK.centre[1] + r * Math.sin(toward), DISK.height / 2];
}
const topPoint = () => [DISK.centre[0] + 30, DISK.centre[1] + 20, DISK.height];
// Zoom the view in on the hole (the wheel zooms about the pointer), so its wall is a comfortable target.
async function zoomToHole(page) {
  await page.getByRole('button', { name: 'Fit view', exact: true }).click();
  for (let i = 0; i < 4; i++) {
    const at = (await createProjector(page))([...HOLE_CENTRE, DISK.height]);
    const before = await page.locator('canvas').getAttribute('data-camera');
    await page.mouse.move(at.x, at.y);
    await page.mouse.wheel(0, -450);
    await page.waitForFunction((was) => document.querySelector('canvas').dataset.camera !== was, before);
  }
}
async function previewSettled(page, count) {
  await page.waitForFunction((count) => {
    const s = document.querySelector('#status');
    if (s.dataset.state !== 'ready' || !s.dataset.patternDraft || !s.dataset.previewFeature) return false;
    const shown = JSON.parse(s.dataset.previewFeature), wanted = JSON.parse(s.dataset.patternDraft);
    return JSON.stringify(shown) === JSON.stringify({ ...wanted, id: shown.id }) && shown.count === count;
  }, count, { timeout: 180000 });
}

// The whole Pattern workflow on a model whose hole step is `holeId` and whose disk step is `diskId`.
async function patternTheHole(page, { mode, evidence, label, diskId, holeId, holeName, diskName }) {
  await ready(page);
  assert.deepEqual(await jsonData(page, 'selected') ?? [], [], 'nothing is selected before Pattern opens');
  const before = await features(page);
  await page.locator('#tool-pattern').click();
  await page.locator('#pattern-panel').waitFor({ state: 'visible' });
  assert.equal((await pick(page)).field, 'objects', 'Objects is armed when the panel opens');
  await page.locator('[data-pattern-kind="path"]').click();
  await page.locator('#pattern-object-type').selectOption('features');
  assert.equal((await pick(page)).field, 'objects');

  // Hover the hole's wall: the prompt names the hole's feature and its faces are tinted (the face itself is among them).
  await zoomToHole(page);
  await hoverWorld(page, await holeWall(page));
  await page.waitForFunction((id) => JSON.parse(document.querySelector('#status').dataset.patternPick ?? 'null')?.featureHover?.feature === id, holeId, { timeout: 120000 });
  const hover = (await pick(page)).featureHover;
  assert.ok(hover.faces.includes(hover.face), 'the hovered wall is tinted with its feature\'s faces');
  assert.equal(await promptText(page), `Feature: ${holeName} (click to select)`);
  await page.screenshot({ path: `${evidence}/${mode}-${label}-feature-hover.png` });

  // Click: the hole's feature is the object; the chip names it and its timeline step is pressed. Click again: removed; again: back.
  const wall = await holeWall(page);
  await clickWorld(page, wall);
  await page.waitForFunction((id) => JSON.stringify(JSON.parse(document.querySelector('#status').dataset.patternPick ?? 'null')?.objects) === JSON.stringify([id]), holeId);
  assert.equal(await page.locator('#pattern-object-chips button').first().textContent(), `${holeName} ×`);
  assert.equal(await page.locator(`.timeline-feature[data-id="${holeId}"]`).getAttribute('aria-pressed'), 'true', 'the timeline shows the chosen feature');
  await page.waitForFunction(() => JSON.parse(document.querySelector('#status').dataset.patternPick ?? 'null')?.objectFaces?.length > 0);
  await clickWorld(page, wall);
  await page.waitForFunction(() => JSON.parse(document.querySelector('#status').dataset.patternPick ?? 'null')?.objects.length === 0);
  assert.equal(await page.locator(`.timeline-feature[data-id="${holeId}"]`).getAttribute('aria-pressed'), 'false');
  await clickWorld(page, wall);
  await page.waitForFunction((id) => JSON.parse(document.querySelector('#status').dataset.patternPick ?? 'null')?.objects?.[0] === id, holeId);

  // The disk's own top face belongs to the disk's feature (Fusion-like): selected, then removed again.
  await page.getByRole('button', { name: 'Fit view', exact: true }).click();
  await hoverWorld(page, topPoint());
  await page.waitForFunction((id) => JSON.parse(document.querySelector('#status').dataset.patternPick ?? 'null')?.featureHover?.feature === id, diskId, { timeout: 120000 });
  assert.equal(await promptText(page), `Feature: ${diskName} (click to select)`);
  await clickWorld(page, topPoint());
  await page.waitForFunction(() => JSON.parse(document.querySelector('#status').dataset.patternPick ?? 'null')?.objects.length === 2);
  await clickWorld(page, topPoint());
  await page.waitForFunction(() => JSON.parse(document.querySelector('#status').dataset.patternPick ?? 'null')?.objects.length === 1);
  assert.deepEqual((await pick(page)).objects, [holeId]);

  // Circular keeps Objects and Object Type; with objects chosen, the Axis field is armed.
  // (Until an axis is picked the preview uses the default Z axis, about which the copies miss this off-origin disk: a passing
  // preview error, so this waits for the panel, not for an idle engine.)
  await page.locator('[data-pattern-kind="circular"]').click();
  await page.waitForFunction(() => JSON.parse(document.querySelector('#status').dataset.patternPick ?? 'null')?.field === 'axis');
  const circular = await pick(page);
  assert.deepEqual(circular.objects, [holeId], 'switching kind keeps the objects');
  assert.equal(circular.objectType, 'features', 'switching kind keeps the object type');
  assert.equal(await page.locator('#pattern-object-type').inputValue(), 'features');
  assert.equal(circular.field, 'axis');

  // The disk's cylindrical face as the axis, 8 over a full turn, OK.
  await page.locator('#pattern-axis-ref').click();
  await clickWorld(page, await rimPoint(page));
  await page.waitForFunction(() => JSON.parse(document.querySelector('#status').dataset.patternDraft ?? 'null')?.axis?.face?.index !== undefined);
  assert.match(await page.locator('#pattern-axis-ref').textContent(), /^Cylindrical face/);
  await page.locator('#pattern-circ-count').fill('8');
  assert.equal(await page.locator('#pattern-circ-sweep').inputValue(), 'full');
  await previewSettled(page, 8);
  near(Number(await statusData(page, 'preview-volume')), EXPECTED, 1e-6 * EXPECTED, `${label}: preview volume`);
  await page.screenshot({ path: `${evidence}/${mode}-${label}-eight-holes-preview.png` });
  await page.locator('#pattern-ok').click();
  await page.locator('#pattern-panel').waitFor({ state: 'hidden' });
  await ready(page);
  const after = await features(page);
  assert.equal(after.length, before.length + 1, 'one pattern step');
  const pattern = after.at(-1);
  assert.deepEqual({ type: pattern.type, kind: pattern.kind, objectType: pattern.objectType, objects: pattern.objects, count: pattern.count, angle: pattern.angle },
    { type: 'pattern', kind: 'circular', objectType: 'features', objects: [holeId], count: 8, angle: 360 });
  assert.equal(pattern.axis.body, diskId);
  assert.ok(Number.isInteger(pattern.axis.face?.index), 'the axis is the disk\'s face');
  near(Number(await statusData(page, 'volume')), EXPECTED, 1e-6 * EXPECTED, `${label}: 8 through-holes in one disk`);
  assert.equal(Number(await statusData(page, 'bodies')), 1, 'still one body');
}

async function openProject(page, directory, name, recipe) {
  const path = join(directory, `${name}.foundry.json`);
  await writeFile(path, serializeProject({ name, features: recipe }));
  await page.reload();
  await ready(page);
  await page.evaluate(() => { delete window.showSaveFilePicker; delete window.showOpenFilePicker; });
  await armFileChooser(page);
  const chooser = page.waitForEvent('filechooser');
  await page.locator('#file-menu-button').click();
  await page.locator('#file-open').click();
  await (await chooser).setFiles(path);
  await page.waitForFunction((n) => { const s = document.querySelector('#status'); return s.dataset.state === 'ready' && JSON.parse(s.dataset.features ?? '[]').length === n; }, recipe.length, { timeout: 180000 });
  await page.getByRole('button', { name: 'Fit view', exact: true }).click();
  await page.mouse.move(8, 8);
}

export async function exercisePatternFeaturePick(page, mode, evidence) {
  // 1. Built in the app: the disk, then a Cylinder Cut near its rim.
  await page.reload();
  await ready(page);
  await cylinder(page, DISK.centre, DISK.diameter, DISK.height);
  await cylinder(page, HOLE_CENTRE, HOLE.diameter, DISK.height, 'cut');
  await page.getByRole('button', { name: 'Fit view', exact: true }).click();
  await page.mouse.move(8, 8);
  const built = await features(page);
  assert.deepEqual(built.map((f) => [f.type, f.operation]), [['cylinder', 'new'], ['cylinder', 'cut']]);
  near(Number(await statusData(page, 'volume')), Math.PI * ((DISK.diameter / 2) ** 2 - (HOLE.diameter / 2) ** 2) * DISK.height, 1e-3, 'disk with one hole');
  await patternTheHole(page, { mode, evidence, label: 'cylinder-cut', diskId: built[0].id, holeId: built[1].id, holeName: 'Cylinder 2', diskName: 'Cylinder 1' });

  // 2 and 3. A Hole, and a sketch circle extruded as Cut, opened from a project.
  const directory = await mkdtemp(join(tmpdir(), 'pattern-feature-pick-'));
  try {
    const disk = { id: 'f1', type: 'cylinder', operation: 'new', placement: { origin: 'XY' }, u: DISK.centre[0], v: DISK.centre[1], diameter: DISK.diameter, height: DISK.height };
    // The disk's faces are its rim (0), top (1) and bottom (2).
    const hole = { id: 'f2', type: 'hole', placement: 'point', face: { kind: 'face', body: 'f1', index: 1, center: [...DISK.centre, DISK.height], planar: true }, point: [...HOLE_CENTRE, DISK.height], holeType: 'simple', tap: 'simple', diameter: HOLE.diameter, extent: 'all' };
    await openProject(page, directory, 'baffle-hole', [disk, hole]);
    await patternTheHole(page, { mode, evidence, label: 'hole', diskId: 'f1', holeId: 'f2', holeName: 'Hole 1', diskName: 'Cylinder 1' });
    const sketch = circleSketch(HOLE.diameter / 2, HOLE_CENTRE, { id: 'f2', placement: { origin: 'XY' } });
    const cut = { id: 'f3', type: 'profile-extrude', sketch: 'f2', profiles: ['e1'], operation: 'cut', distance: DISK.height };
    await openProject(page, directory, 'baffle-sketch-cut', [disk, sketch, cut]);
    await patternTheHole(page, { mode, evidence, label: 'sketch-cut', diskId: 'f1', holeId: 'f3', holeName: 'Extrude 1', diskName: 'Cylinder 1' });
  } finally { await rm(directory, { recursive: true, force: true }); }
  console.log(`PASS ${mode}: Features mode picks the hole by its wall (Cylinder Cut, Hole, sketch Extrude Cut), hover names and tints it, toggles, timeline shows it, kind switch keeps Objects, disk face axis, 8 exact through-holes`);
}
