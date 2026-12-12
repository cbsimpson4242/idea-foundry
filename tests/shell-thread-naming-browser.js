import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { armFileChooser } from './file-chooser.js';
import { createProjector } from './projection.js';
import { planePoint } from '../src/frames.js';
import { rectangle } from './sketch-fixtures.js';

// Persistent names of Shell and Thread references in the real app (docs/TOPOLOGY_NAMING.md). Shell: a 30 x 20 block extruded
// 15 mm is opened from a project file; its top is picked with the pointer and shelled 2 mm Inside, then the rim the Shell left is
// picked and pushed up 3 mm with the Extrude command (a face the Shell made, which before had no name). The block's Extrude is
// made 20 mm from its timeline tile: no step fails, the model is what the kernel gives in Node for the recipe as first stored (the
// names, not the stored centres, find the faces), and both references are brought up to date; Undo puts them back. Thread: a
// cylinder's side picked for a cosmetic thread follows the cylinder made taller from its timeline tile.
const status = (page) => page.locator('#status');
const features = async (page) => JSON.parse(await status(page).getAttribute('data-features') || '[]');
const failed = async (page) => JSON.parse(await status(page).getAttribute('data-feature-states') || '[]').filter((item) => item?.status === 'error');
const settled = (page) => page.waitForFunction(() => {
  const s = document.querySelector('#status');
  return s.dataset.state === 'ready' && !s.textContent.includes('Updating') && !s.textContent.includes('Confirming');
}, null, { timeout: 90000 });
const accepted = (page, count) => page.waitForFunction((n) => {
  const s = document.querySelector('#status');
  return s.dataset.state === 'ready' && !s.dataset.extruding && !s.dataset.shelling && s.dataset.editing !== 'true' && JSON.parse(s.dataset.features || '[]').length === n
    && !document.querySelector('#thread-panel:not([hidden])');
}, count, { timeout: 90000 });
const volume = (page, expected) => page.waitForFunction((value) => {
  const s = document.querySelector('#status');
  return s.dataset.state === 'ready' && !s.dataset.extruding && Math.abs(Number(s.dataset.volume) - value) <= 1e-6 * Math.max(1, value);
}, expected, { timeout: 90000 });

// The Node kernel the browser is compared with, and a project file of `list`.
async function nodeKernel() {
  const { initializeKernel, evaluateDocument } = await import('../src/kernel.js');
  const { resolveFeatures } = await import('../src/document.js');
  await initializeKernel({ wasmBinary: await readFile(new URL(import.meta.resolve('replicad-opencascadejs/wasm'))) });
  return (list) => evaluateDocument(resolveFeatures(list));
}
async function projectFile(name, list) {
  const { serializeProject } = await import('../src/project.js');
  const directory = await mkdtemp(join(tmpdir(), 'foundry-shell-thread-naming-'));
  const path = join(directory, `${name}.foundry.json`);
  await writeFile(path, serializeProject({ name, features: list, metadata: {}, timelinePosition: list.length }));
  return { path, cleanup: () => rm(directory, { recursive: true, force: true }) };
}
export async function shellThreadNamingProjects() {
  const run = await nodeKernel();
  const { analyzeSketch } = await import('../src/sketch-profiles.js');
  const sketch = rectangle(30, 20, { id: 'f1' });
  const block = [sketch, { id: 'f2', type: 'profile-extrude', sketch: 'f1', profiles: analyzeSketch(sketch).profiles.map((profile) => profile.key), operation: 'new', distance: 15 }];
  const cylinder = [{ id: 'f1', type: 'cylinder', operation: 'new', placement: { origin: 'XY' }, u: 0, v: 0, diameter: 10, height: 20 }];
  const files = [await projectFile('Block', block), await projectFile('Cylinder', cylinder)];
  return { run, block: { path: files[0].path, volume: run(block).volume }, cylinder: { path: files[1].path, volume: run(cylinder).volume, feature: cylinder[0] },
    cleanup: () => Promise.all(files.map((file) => file.cleanup())) };
}
async function open(page, path, count, expected) {
  await page.evaluate(() => { delete window.showOpenFilePicker; delete window.showSaveFilePicker; });
  await armFileChooser(page);
  const chooser = page.waitForEvent('filechooser');
  await page.locator('#file-menu-button').click();
  await page.locator('#file-menu').waitFor({ state: 'visible' });
  await page.locator('#file-open').click();
  await (await chooser).setFiles(path);
  await accepted(page, count);
  await volume(page, expected);
  await page.getByRole('button', { name: 'Fit view', exact: true }).click();
  await page.mouse.move(8, 8);
}
// Clicks the first of `points` (world) that picks what `picked()` waits for, as a user trying again beside a line in the way.
async function clickFace(page, points, what, picked) {
  const toScreen = await createProjector(page);
  for (const point of points) {
    const at = toScreen(point);
    await page.mouse.move(at.x + 3, at.y + 3);
    await page.mouse.move(at.x, at.y);
    await page.mouse.click(at.x, at.y);
    if (await picked().then(() => true, () => false)) return;
  }
  assert.fail(`${what} can be picked`);
}
const shellFaces = (page, count) => page.waitForFunction((n) => JSON.parse(document.querySelector('#status').dataset.shellDraft || 'null')?.faces?.length === n, count, { timeout: 5000 });
const selected = (page) => page.waitForFunction(() => JSON.parse(document.querySelector('#viewport').dataset.selection || '[]').length === 1, null, { timeout: 5000 });

export async function exerciseShellNaming(page, projects) {
  const { run } = projects;
  await open(page, projects.block.path, 2, projects.block.volume);
  // 1. Shell, the top clicked on the canvas (clear of the sketch lines and the origin planes), OK.
  await page.locator('#tool-shell').click();
  await page.locator('#shell-panel').waitFor({ state: 'visible' });
  await clickFace(page, [[20, 12, 15], [18, 8, 15], [24, 14, 15]], 'the top', () => shellFaces(page, 1));
  await settled(page);
  await page.locator('#shell-ok').click();
  await accepted(page, 3);
  const shelled = await features(page);
  assert.equal(shelled[2].type, 'shell');
  assert.deepEqual(shelled[2].faces[0].name, { faces: ['f2:end'] }, 'the Shell stores the name of the face it removes');
  await volume(page, run(shelled).volume);
  // 2. The rim the Shell left (2 mm wide, at the top) clicked, then Extrude 3 mm: a face the Shell made, stored with its name.
  await clickFace(page, [[1, 10, 15], [29, 10, 15], [15, 19, 15], [15, 1, 15]], 'the rim', () => selected(page));
  await page.mouse.move(8, 8);
  await page.getByRole('button', { name: 'Extrude', exact: true }).click();
  await page.locator('#extrude-panel').waitFor({ state: 'visible' });
  await page.locator('#extrude-distance').fill('3');
  await settled(page);
  await page.keyboard.press('Enter');
  await accepted(page, 4);
  const pushed = await features(page);
  assert.equal(pushed[3].type, 'extrude');
  assert.deepEqual(pushed[3].faceRef.name, { faces: ['f3:rim:f2:end'] }, 'the face Extrude stores the rim\'s name');
  const raised = 30 * 20 * 15 - 26 * 16 * 13 + (30 * 20 - 26 * 16) * 3;
  assert.ok(Math.abs(run(pushed).volume - raised) < 1e-6, 'the rim is pushed up 3 mm');
  await volume(page, raised);
  // 3. The block made 20 mm from its timeline tile: the Shell and the push follow their faces by name, as the kernel does in Node for
  // the recipe as it was stored, and their stored references are brought up to date.
  await page.locator('.timeline-feature').nth(1).dblclick();
  await page.locator('#extrude-panel').waitFor({ state: 'visible' });
  await page.locator('#extrude-distance').fill('20');
  await settled(page);
  await page.keyboard.press('Enter');
  await accepted(page, 4);
  const taller = 30 * 20 * 20 - 26 * 16 * 18 + (30 * 20 - 26 * 16) * 3;
  const asStored = pushed.map((feature) => (feature.id === 'f2' ? { ...feature, distance: 20 } : feature));
  assert.ok(Math.abs(run(asStored).volume - taller) < 1e-6, 'the kernel follows the names');
  await volume(page, taller);
  assert.deepEqual(await failed(page), [], 'no step fails after the block is made taller');
  const after = await features(page);
  assert.ok(Math.abs(after[2].faces[0].center[2] - 20) < 1e-9, `the Shell's face is stored where it is now (${after[2].faces[0].center})`);
  assert.deepEqual(after[2].faces[0].name, { faces: ['f2:end'] });
  assert.ok(Math.abs(after[3].faceRef.center[2] - 20) < 1e-9, `the pushed rim is stored where it is now (${after[3].faceRef.center})`);
  // 4. One Undo puts back the block and the references as they were.
  await page.keyboard.press('Control+z');
  await volume(page, raised);
  const undone = await features(page);
  assert.equal(undone[1].distance, 15);
  assert.ok(Math.abs(undone[2].faces[0].center[2] - 15) < 1e-9 && Math.abs(undone[3].faceRef.center[2] - 15) < 1e-9);
  await page.keyboard.press('Control+y');
  await volume(page, taller);
  assert.deepEqual(await failed(page), []);
}

export async function exerciseThreadNaming(page, projects) {
  const { run, cylinder } = projects;
  const c = cylinder.feature;
  await open(page, cylinder.path, 1, cylinder.volume);
  // 1. Create ▸ Thread, the side clicked, Cosmetic, OK: the thread stores the name of its cylinder.
  await page.locator('#create-menu-button').click();
  await page.locator('#create-menu-thread').click();
  await page.locator('#thread-panel').waitFor({ state: 'visible' });
  const toScreen = await createProjector(page);
  let picked = false;
  for (let i = 0; i < 24 && !picked; i++) {
    const a = 2 * Math.PI * i / 24, at = toScreen(planePoint(c.placement.origin, c.u + Math.cos(a) * c.diameter / 2, c.v + Math.sin(a) * c.diameter / 2, c.height / 2));
    await page.mouse.click(at.x, at.y);
    picked = (await page.locator('#thread-faces').textContent()).startsWith('1 selected');
  }
  assert.ok(picked, 'the cylinder side can be picked');
  if (await page.locator('#thread-modeled').isChecked()) await page.locator('#thread-modeled').uncheck();
  await page.waitForFunction(() => document.querySelector('#thread-panel').dataset.previewState === 'ready' && !document.querySelector('#thread-ok').disabled, null, { timeout: 120000 });
  await page.locator('#thread-ok').click();
  await accepted(page, 2);
  const threaded = await features(page);
  assert.equal(threaded[1].modeled, false);
  assert.deepEqual(threaded[1].faces[0].name, { faces: ['f1:side'] }, 'the Thread stores the name of its cylinder face');
  // 2. The cylinder made 30 mm from its timeline tile: the thread follows the side by name (its stored centre was at half the old
  // height), as the kernel does in Node for the recipe as stored, and its stored centre is brought up to date.
  await page.locator('.timeline-feature').nth(0).dblclick();
  await page.locator('#panel-height').waitFor({ state: 'visible' });
  await page.locator('#panel-height').fill('30');
  await page.keyboard.press('Enter');
  await accepted(page, 2);
  const asStored = threaded.map((feature) => (feature.id === 'f1' ? { ...feature, height: 30 } : feature));
  const model = run(asStored);
  assert.equal(model.cosmeticThreads.length, 1, 'the kernel follows the name');
  await volume(page, model.volume);
  assert.deepEqual(await failed(page), [], 'no step fails after the cylinder is made taller');
  const after = await features(page);
  assert.equal(after[0].height, 30);
  assert.ok(Math.abs(after[1].faces[0].center[2] - 15) < 1e-6, `the thread's face is stored where it is now (${after[1].faces[0].center})`);
}
