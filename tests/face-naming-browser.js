import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { armFileChooser } from './file-chooser.js';
import { createProjector } from './projection.js';
import { circleSketch, rectangle } from './sketch-fixtures.js';

// Persistent face names in the real app (docs/TOPOLOGY_NAMING.md, stage 2). A 20 x 10 plate extruded 10 mm with a boss sketched
// on its top (a profile Extrude face, which before names was stored as a fixed plane) is opened from a project file; its front face
// is pushed out 4 mm with the real Extrude command, which stores the face's name. Then the plate's Extrude is made 16 mm from its
// timeline tile: no step fails, the boss stands on the new top, the pushed face covers the whole taller front, the model is what
// the kernel gives in Node for the recipe as first stored (names, not the stored planes, place it), and the stored references are
// brought up to date. Undo puts back the plate and the references as they were.
const status = (page) => page.locator('#status');
const features = async (page) => JSON.parse(await status(page).getAttribute('data-features') || '[]');
const failed = async (page) => JSON.parse(await status(page).getAttribute('data-feature-states') || '[]').filter((item) => item?.status === 'error');
const accepted = (page, count) => page.waitForFunction((n) => {
  const s = document.querySelector('#status');
  return s.dataset.state === 'ready' && !s.dataset.extruding && s.dataset.editing !== 'true' && JSON.parse(s.dataset.features || '[]').length === n;
}, count, { timeout: 60000 });
const volume = (page, expected) => page.waitForFunction((value) => {
  const s = document.querySelector('#status');
  return s.dataset.state === 'ready' && !s.dataset.extruding && Math.abs(Number(s.dataset.volume) - value) <= 1e-6 * Math.max(1, value);
}, expected, { timeout: 60000 });

// Builds the project and the Node runs the browser is compared with.
export async function faceNamingProject() {
  const { initializeKernel, evaluateDocument } = await import('../src/kernel.js');
  const { resolveFeatures } = await import('../src/document.js');
  const { serializeProject } = await import('../src/project.js');
  const { analyzeSketch } = await import('../src/sketch-profiles.js');
  const { storedFaceName } = await import('../src/face-names.js');
  await initializeKernel({ wasmBinary: await readFile(new URL(import.meta.resolve('replicad-opencascadejs/wasm'))) });
  const run = (list) => evaluateDocument(resolveFeatures(list));
  const profiles = (sketch) => analyzeSketch(sketch).profiles.map((profile) => profile.key);
  const plate = rectangle(20, 10, { id: 'f1' });
  const extrude = { id: 'f2', type: 'profile-extrude', sketch: 'f1', profiles: profiles(plate), operation: 'new', distance: 10 };
  const top = run([plate, extrude]).faces.find((face) => face.name?.faces[0] === 'f2:end');
  assert.ok(top && !top.ref, 'the plate\'s top is a named face with no primitive reference');
  const sketch = { ...circleSketch(3, [10, 5], { id: 'f3' }), placement: { frame: top.plane, name: storedFaceName(top.name, top.body) } };
  const boss = { id: 'f4', type: 'profile-extrude', sketch: 'f3', profiles: profiles(sketch), operation: 'join', distance: 5 };
  const list = [plate, extrude, sketch, boss];
  const directory = await mkdtemp(join(tmpdir(), 'foundry-face-naming-'));
  const path = join(directory, 'Plate with boss.foundry.json');
  await writeFile(path, serializeProject({ name: 'Plate with boss', features: list, metadata: {}, timelinePosition: list.length }));
  return { path, run, volume: run(list).volume, cleanup: () => rm(directory, { recursive: true, force: true }) };
}

export async function exerciseFaceNaming(page, project) {
  await page.evaluate(() => { delete window.showOpenFilePicker; delete window.showSaveFilePicker; });
  await armFileChooser(page);
  const chooser = page.waitForEvent('filechooser');
  await page.locator('#file-menu-button').click();
  await page.locator('#file-menu').waitFor({ state: 'visible' });
  await page.locator('#file-open').click();
  await (await chooser).setFiles(project.path);
  await accepted(page, 4);
  await volume(page, project.volume);

  // 1. The front face (y = 0) clicked, then Extrude 4 mm: the face Extrude stores the face's name.
  // Points on the face clear of the plate's sketch and the origin planes at its lower corner, hovered until the app pre-selects it.
  const toScreen = await createProjector(page);
  let picked = false;
  for (const point of [[15, 0, 7], [12, 0, 5], [17, 0, 4], [8, 0, 8]]) {
    const at = toScreen(point);
    await page.mouse.move(at.x + 3, at.y + 3);
    await page.mouse.move(at.x, at.y);
    if (await page.evaluate(() => document.querySelector('#viewport').dataset.preselect) !== 'Body1 -y') continue;
    await page.mouse.click(at.x, at.y);
    picked = true;
    break;
  }
  assert.ok(picked, 'the front face can be picked');
  await page.waitForFunction(() => document.querySelector('#viewport').dataset.selection === JSON.stringify(['Body1 -y']), null, { timeout: 10000 });
  await page.mouse.move(8, 8);
  await page.getByRole('button', { name: 'Extrude', exact: true }).click();
  await page.locator('#extrude-panel').waitFor({ state: 'visible' });
  await page.locator('#extrude-distance').fill('4');
  await page.waitForFunction(() => document.querySelector('#status').dataset.state === 'ready', null, { timeout: 60000 });
  await page.keyboard.press('Enter');
  await accepted(page, 5);
  const pushed = await features(page);
  const push = pushed[4];
  assert.equal(push.type, 'extrude');
  assert.deepEqual(push.plane, { axis: 'y', sign: -1, offset: 0 });
  assert.deepEqual(push.faceRef.name, { faces: ['f2:side:e1'] }, 'the face Extrude stores the name of the face it pushes');
  await volume(page, project.run(pushed).volume);
  assert.ok(Math.abs(project.run(pushed).volume - (2000 + Math.PI * 9 * 5 + 20 * 10 * 4)) < 1e-6, 'the pushed front is 20 x 10');

  // 2. The plate made 16 mm from its timeline tile: the boss and the pushed face follow their faces, as the kernel does in Node for
  // the recipe as it was stored (found by name), and the stored references are brought up to date.
  await page.locator('.timeline-feature').nth(1).dblclick();
  await page.locator('#extrude-panel').waitFor({ state: 'visible' });
  await page.locator('#extrude-distance').fill('16');
  await page.waitForFunction(() => document.querySelector('#status').dataset.state === 'ready', null, { timeout: 60000 });
  await page.keyboard.press('Enter');
  await accepted(page, 5);
  const taller = 20 * 10 * 16 + Math.PI * 9 * 5 + 20 * 16 * 4;
  const asStored = pushed.map((feature) => (feature.id === 'f2' ? { ...feature, distance: 16 } : feature));
  assert.ok(Math.abs(project.run(asStored).volume - taller) < 1e-6, 'the kernel follows the names');
  await volume(page, taller);
  assert.deepEqual(await failed(page), [], 'no step fails after the plate is made taller');
  const after = await features(page);
  assert.equal(after[1].distance, 16);
  assert.deepEqual(after[2].placement, { frame: { axis: 'z', sign: 1, offset: 16 }, name: { body: 'f2', faces: ['f2:end'] } }, 'the boss sketch is stored on the new top');
  assert.deepEqual(after[4].plane, { axis: 'y', sign: -1, offset: 0 });
  assert.ok(Math.abs(after[4].faceRef.center[2] - 8) < 1e-6, `the pushed face is stored where it is now (${after[4].faceRef.center})`);
  assert.deepEqual(after[4].faceRef.name, { faces: ['f2:side:e1'] });

  // 3. One Undo puts back the plate and the references as they were.
  await page.keyboard.press('Control+z');
  await volume(page, project.run(pushed).volume);
  const undone = await features(page);
  assert.equal(undone[1].distance, 10);
  assert.equal(undone[2].placement.frame.offset, 10);
  assert.ok(Math.abs(undone[4].faceRef.center[2] - 5) < 1e-6);
  await page.keyboard.press('Control+y');
  await volume(page, taller);
  assert.deepEqual(await failed(page), []);
}
