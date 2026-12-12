import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { armFileChooser } from './file-chooser.js';
import { createProjector } from './projection.js';
import { rectangle } from './sketch-fixtures.js';

// Persistent names of face edits in the real app (docs/TOPOLOGY_NAMING.md), with real pointer and keyboard input. A 30 x 20 block
// extruded 15 mm is opened from a project file. Its top is clicked and pushed up 4 mm (Press Pull: Move with the face selected); the
// right side of the pushed block (a face of a face-edited body, which before had no name) is clicked and offset 2 mm with Q (Press Pull
// on a face is Offset Face); then Draft: the pushed top clicked as the pull direction and the front clicked as the face, 3°. Each step
// stores the names of the faces it was picked on. The block's Extrude is made 20 mm from its timeline tile: no step fails, the model is
// what the kernel gives in Node for the recipe as first stored (the names, not the stored centres, find the faces), and every face
// edit's stored references are brought up to date; Undo puts them back.
const status = (page) => page.locator('#status');
const features = async (page) => JSON.parse(await status(page).getAttribute('data-features') || '[]');
const failed = async (page) => JSON.parse(await status(page).getAttribute('data-feature-states') || '[]').filter((item) => item?.status === 'error');
const settled = (page) => page.waitForFunction(() => {
  const s = document.querySelector('#status');
  return s.dataset.state === 'ready' && !s.textContent.includes('Updating') && !s.textContent.includes('Confirming');
}, null, { timeout: 90000 });
const accepted = (page, count) => page.waitForFunction((n) => {
  const s = document.querySelector('#status');
  return s.dataset.state === 'ready' && !s.dataset.extruding && !s.dataset.modifying && !s.dataset.facing && !s.dataset.moving && s.dataset.editing !== 'true'
    && JSON.parse(s.dataset.features || '[]').length === n;
}, count, { timeout: 90000 });
const volume = (page, expected) => page.waitForFunction((value) => {
  const s = document.querySelector('#status');
  return s.dataset.state === 'ready' && !s.dataset.extruding && Math.abs(Number(s.dataset.volume) - value) <= 1e-6 * Math.max(1, value);
}, expected, { timeout: 90000 });
const modifying = (page, type) => page.waitForFunction((t) => document.querySelector('#status').dataset.modifying === t, type, { timeout: 15000 });
const selected = (page) => page.waitForFunction(() => JSON.parse(document.querySelector('#viewport').dataset.selection || '[]').length === 1, null, { timeout: 5000 });
const modifyDraft = async (page) => JSON.parse(await status(page).getAttribute('data-modify-draft') || 'null');

async function nodeKernel() {
  const { initializeKernel, evaluateDocument } = await import('../src/kernel.js');
  const { resolveFeatures } = await import('../src/document.js');
  await initializeKernel({ wasmBinary: await readFile(new URL(import.meta.resolve('replicad-opencascadejs/wasm'))) });
  return (list) => evaluateDocument(resolveFeatures(list));
}
// The block's project file and the Node kernel to compare with.
export async function faceEditNamingProject() {
  const run = await nodeKernel();
  const { analyzeSketch } = await import('../src/sketch-profiles.js');
  const { serializeProject } = await import('../src/project.js');
  const sketch = rectangle(30, 20, { id: 'f1' });
  const block = [sketch, { id: 'f2', type: 'profile-extrude', sketch: 'f1', profiles: analyzeSketch(sketch).profiles.map((profile) => profile.key), operation: 'new', distance: 15 }];
  const directory = await mkdtemp(join(tmpdir(), 'foundry-face-edit-naming-'));
  const path = join(directory, 'Block.foundry.json');
  await writeFile(path, serializeProject({ name: 'Block', features: block, metadata: {}, timelinePosition: block.length }));
  return { run, path, volume: run(block).volume, cleanup: () => rm(directory, { recursive: true, force: true }) };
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

export async function exerciseFaceEditNaming(page, project) {
  const { run } = project;
  await open(page, project.path, 2, project.volume);
  // 1. Press Pull: the top clicked, M (Move with one flat face is the face edit), Face Distance 4, Enter.
  await clickFace(page, [[20, 12, 15], [18, 8, 15], [24, 14, 15]], 'the top', () => selected(page));
  await page.mouse.move(8, 8);
  await page.keyboard.press('m');
  await page.locator('#move-panel').waitFor({ state: 'visible' });
  await page.getByLabel('Face Distance', { exact: true }).fill('4');
  await settled(page);
  await page.keyboard.press('Enter');
  await accepted(page, 3);
  const pushed = await features(page);
  assert.equal(pushed[2].type, 'face');
  assert.deepEqual(pushed[2].faceRef.name, { faces: ['f2:end'] }, 'the Press Pull stores the name of its face');
  await volume(page, run(pushed).volume);
  // 2. The right side of the pushed block clicked, Q (Offset Face), 2 mm, OK: a face of a face-edited body, stored with its name.
  await page.keyboard.press('Escape');
  await clickFace(page, [[30, 10, 8], [30, 6, 12], [30, 14, 5]], 'the right side', () => selected(page));
  await page.mouse.move(8, 8);
  await page.keyboard.press('q');
  await modifying(page, 'offset-face');
  await page.locator('#modify-distance').fill('2');
  await settled(page);
  await page.locator('#modify-ok').click();
  await accepted(page, 4);
  const offset = await features(page);
  assert.equal(offset[3].type, 'offset-face');
  // (Marked: the version before the face edits leaves the pushed body unnamed, docs/TOPOLOGY_NAMING.md.)
  assert.deepEqual(offset[3].faces[0].name, { faces: ['f2:side:e2'], full: true }, 'the Offset Face stores the name of a face of the pushed body');
  await volume(page, run(offset).volume);
  // 3. Draft from the Modify menu: the pushed top clicked as the pull direction (a fixed plane, stored with its name), the front
  // clicked as the face, 3°, OK.
  await page.keyboard.press('Escape');
  await page.locator('#modify-menu-button').click();
  await page.locator('#modify-menu-draft').click();
  await modifying(page, 'draft');
  await clickFace(page, [[16, 12, 19], [12, 8, 19], [20, 14, 19]], 'the pushed top as the pull direction', () => page.waitForFunction(() => document.querySelector('#status').dataset.modifyField === 'faces', null, { timeout: 5000 }));
  await clickFace(page, [[10, 0, 8], [14, 0, 6], [8, 0, 11]], 'the front', async () => { await page.waitForFunction(() => JSON.parse(document.querySelector('#status').dataset.modifyDraft || 'null')?.faces?.length === 1, null, { timeout: 5000 }); });
  assert.deepEqual((await modifyDraft(page)).pullName, { faces: ['f2:end'], body: 'f2', full: true }, 'the pull direction keeps the name of the face it was picked on');
  await page.locator('#modify-angle').fill('3');
  await settled(page);
  await page.locator('#modify-ok').click();
  await accepted(page, 5);
  const drafted = await features(page);
  assert.equal(drafted[4].type, 'draft');
  assert.deepEqual(drafted[4].faces[0].name, { faces: ['f2:side:e1'], full: true });
  assert.deepEqual(drafted[4].pullName, { faces: ['f2:end'], body: 'f2', full: true });
  const before = run(drafted).volume;
  await volume(page, before);
  // 4. The block made 20 mm from its timeline tile: every face edit follows its faces by name, as the kernel does in Node for the
  // recipe as it was stored, and their stored references are brought up to date.
  await page.locator('.timeline-feature').nth(1).dblclick();
  await page.locator('#extrude-panel').waitFor({ state: 'visible' });
  await page.locator('#extrude-distance').fill('20');
  await settled(page);
  await page.keyboard.press('Enter');
  await accepted(page, 5);
  const asStored = drafted.map((feature) => (feature.id === 'f2' ? { ...feature, distance: 20 } : feature));
  const taller = run(asStored);
  assert.ok(taller.faceRefresh?.[drafted[2].id] && taller.faceRefresh?.[drafted[3].id] && taller.faceRefresh?.[drafted[4].id], 'the kernel follows the names');
  await volume(page, taller.volume);
  assert.deepEqual(await failed(page), [], 'no step fails after the block is made taller');
  const after = await features(page);
  assert.ok(Math.abs(after[2].faceRef.center[2] - 20) < 1e-9, `the pushed top is stored where it is now (${after[2].faceRef.center})`);
  assert.ok(Math.abs(after[3].faces[0].center[2] - 12) < 1e-6, `the offset side is stored where it is now (${after[3].faces[0].center})`);
  assert.equal(after[4].pull.frame.offset, 24, 'the pull direction is the pushed top where it is now');
  assert.deepEqual(after[4].pullName, { faces: ['f2:end'], body: 'f2', full: true });
  // 5. One Undo puts back the block and the references as they were.
  await page.keyboard.press('Control+z');
  await volume(page, before);
  const undone = await features(page);
  assert.equal(undone[1].distance, 15);
  assert.ok(Math.abs(undone[2].faceRef.center[2] - 15) < 1e-9 && undone[4].pull.frame.offset === 19);
  await page.keyboard.press('Control+y');
  await volume(page, taller.volume);
  assert.deepEqual(await failed(page), []);
}
