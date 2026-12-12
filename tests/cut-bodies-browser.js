import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createProjector } from './projection.js';
import { armFileChooser } from './file-chooser.js';
import { expectTool, field, previewVolume } from './box-tool-browser.js';

// A Cylinder Cut on the flat underside of a plate, with Height -20 (into the plate), in an assembly of several bodies: a rod
// (chamfered to a cone and filleted) and fins hanging from the same underside, and imported parts that are not sound solids.
// Driven with the real pointer and keyboard from Bottom View, as a user picks the face; reads the read-only status hooks.
//   - exerciseCutBeside: the only unsound part (an open shell whose open side lies on the underside) is merely touched by the
//     cut: the pocket is cut into the plate, every other body is left exactly as it was, in the preview and on OK.
//   - exerciseCutInto: an unsound imported part reaches into the plate where the pocket goes: the Cut is refused with a message
//     that names that body and why, never with a message about sizes; OK stays disabled and Esc restores the model.
const status = (page) => page.locator('#status');
const read = async (page, name, fallback = null) => { const text = await status(page).getAttribute(`data-${name}`); return text === null ? fallback : JSON.parse(text); };
const near = (actual, expected, tolerance, message) => assert.ok(Math.abs(actual - expected) <= tolerance, `${message}: ${actual} vs ${expected}`);
const POCKET = Math.PI * 95 * 95 * 20;
const UNDERSIDE = 309;

// The exact kernel in this process: the rod's edges (for the chamfer and fillet references) and the imported parts' BRep strings.
let kernel = null;
async function nodeKernel() {
  kernel ??= (async () => {
    const { evaluateDocument, initializeKernel } = await import('../src/kernel.js');
    await initializeKernel({ wasmBinary: await readFile(new URL(import.meta.resolve('replicad-opencascadejs/wasm'))) });
    const { resolveFeatures } = await import('../src/document.js');
    const { unsoundBox } = await import('./unsound-shapes.js');
    return { run: (features) => evaluateDocument(resolveFeatures(features)), unsoundBox };
  })();
  return kernel;
}
const ref = ({ a, m, b, d }) => ({ a, m, b, d });

async function scene({ insert = false } = {}) {
  const { run, unsoundBox } = await nodeKernel();
  const plate = { id: 'f1', type: 'cylinder', operation: 'new', placement: { origin: 'XY' }, lift: UNDERSIDE, u: 0, v: 0, diameter: 211, height: 23 };
  const rod = { id: 'f2', type: 'cylinder', operation: 'new', placement: { face: { feature: 'f1', normal: '-z' } }, u: 0, v: 0, diameter: 5, height: 45 };
  const rim = run([plate, rod]).edges.find((edge) => edge.body === 'f2' && Math.abs(edge.m[2] - (UNDERSIDE - 45)) < 1e-6);
  const chamfer = { id: 'f3', type: 'round', body: 'f2', edges: [ref(rim)], kind: 'chamfer', size: 2.5, size2: 5 };
  const knee = run([plate, rod, chamfer]).edges.find((edge) => edge.body === 'f2' && edge.m[2] > UNDERSIDE - 44 && edge.m[2] < UNDERSIDE - 1);
  const fillet = { id: 'f4', type: 'round', body: 'f2', edges: [ref(knee)], kind: 'fillet', size: 3.2 };
  const fins = [0, 1, 2].map((index) => ({ id: `f${5 + index}`, type: 'box', operation: 'new', placement: { face: { feature: 'f1', normal: '-z' } }, u: 60 + index * 10, v: -20, length: 1.5, width: 40, height: 30 }));
  // An open shell (its top face is missing) whose open side lies on the underside, inside the pocket's circle.
  const spacer = { id: 'f8', type: 'import', name: 'Spacer', geometry: [unsoundBox([-45, -45, UNDERSIDE - 9], [-35, -35, UNDERSIDE], { missing: 'top' })], source: { format: 'STEP' } };
  // A box with one face reversed, standing in the plate where the pocket goes.
  const bad = { id: 'f9', type: 'import', name: 'Insert', geometry: [unsoundBox([30, -45, UNDERSIDE - 4], [40, -35, UNDERSIDE + 6], { reversed: 'left' })], source: { format: 'STEP' } };
  return [plate, rod, chamfer, fillet, ...fins, spacer, ...(insert ? [bad] : [])];
}

async function openScene(page, features, name) {
  const directory = await mkdtemp(join(tmpdir(), 'foundry-cut-'));
  const path = join(directory, `${name}.foundry.json`);
  await writeFile(path, JSON.stringify({ format: 'idea-foundry-project', version: 16, app: 'test', name, savedAt: new Date(0).toISOString(), summary: { steps: features.length }, document: { features, metadata: {}, timelinePosition: features.length } }));
  await armFileChooser(page);
  const chooser = page.waitForEvent('filechooser');
  await page.locator('#file-menu-button').click();
  await page.locator('#file-open').click();
  await (await chooser).setFiles(path);
  await page.waitForFunction((n) => JSON.parse(document.querySelector('#status').dataset.features || '[]').length === n && document.querySelector('#status').dataset.state === 'ready', features.length, { timeout: 60000 });
  const states = await read(page, 'feature-states', []);
  assert.deepEqual(states.map((state) => state.status), features.map(() => 'active'), `every scene step builds: ${JSON.stringify(states)}`);
  // Fit (which returns to the home view), then look up at the underside from Bottom View, as the user does to pick it.
  await page.getByRole('button', { name: 'Fit view', exact: true }).click();
  await page.waitForTimeout(450);
  await page.mouse.move(6, 6);
  await page.keyboard.press('Control+Numpad7');
  await page.waitForFunction(() => document.querySelector('canvas').dataset.projection === 'orthographic' &&
    document.querySelector('#view-cube').dataset.direction.split(',').map(Number).every((value, axis) => Math.abs(value - [0, 0, -1][axis]) < 1e-6));
  await page.waitForTimeout(450); // the view's animation ends
  return { volume: Number(await status(page).getAttribute('data-volume')), bodies: Number(await status(page).getAttribute('data-bodies')), volumes: await read(page, 'body-volumes', {}) };
}

// Create ▸ Cylinder on the plate's underside, Diameter 190, Height -20, Position X 0 / Y 0, Operation Cut.
async function cylinderCutOnUnderside(page) {
  await page.getByRole('button', { name: 'Create Cylinder', exact: true }).click();
  await expectTool(page, 'plane');
  const at = (await createProjector(page))([-70, 60, UNDERSIDE]);
  await page.mouse.move(at.x - 3, at.y - 3);
  await page.mouse.move(at.x, at.y);
  await page.waitForFunction(() => document.querySelector('#viewport').dataset.hover === 'face -z', null, { timeout: 5000 }).catch(async (error) => { console.error('HOVER', await page.locator('#viewport').getAttribute('data-hover')); throw error; });
  await page.mouse.click(at.x, at.y);
  await expectTool(page, 'corner');
  await page.mouse.click(at.x, at.y);
  await expectTool(page, 'size');
  await page.keyboard.type('190');
  await page.keyboard.press('Enter');
  await expectTool(page, 'edit');
  await page.mouse.move(6, 6);
  await field(page, 'Height').fill('-20');
  await field(page, 'Position X').fill('0');
  await field(page, 'Position X').press('Tab');
  await field(page, 'Position Y').fill('0');
  await field(page, 'Position Y').press('Tab');
  await page.locator('#panel-operation').selectOption('cut');
}

export async function exerciseCutBeside(page, mode) {
  await mkdir('.cache/evidence/cut-bodies', { recursive: true });
  const features = await scene();
  const before = await openScene(page, features, 'cut-beside');
  assert.equal(before.bodies, 6, 'plate, rod, three fins and the imported spacer');
  await cylinderCutOnUnderside(page);
  // The preview: the pocket only, nothing else changed (the spacer the cut merely touches keeps its volume).
  await previewVolume(page, before.volume - POCKET);
  assert.equal(await page.locator('#dimension-error').innerText(), '', 'no error in the panel');
  assert.equal(await page.locator('#box-ok').isDisabled(), false, 'OK is available');
  await page.screenshot({ path: `.cache/evidence/cut-bodies/cut-beside-${mode}-preview.png` });
  await page.keyboard.press('Enter');
  await page.waitForFunction(({ volume, count }) => {
    const s = document.querySelector('#status');
    return s.dataset.state === 'ready' && s.dataset.editing === 'false' && s.dataset.tool === 'idle' && JSON.parse(s.dataset.features || '[]').length === count &&
      Math.abs(Number(s.dataset.volume) - volume) < Math.max(1e-3, volume * 1e-9);
  }, { volume: before.volume - POCKET, count: features.length + 1 }, { timeout: 20000 });
  assert.equal(Number(await status(page).getAttribute('data-bodies')), before.bodies, 'no body appears or disappears');
  const cylinder = (await read(page, 'features')).at(-1);
  assert.deepEqual({ type: cylinder.type, operation: cylinder.operation, diameter: cylinder.diameter, height: cylinder.height, placement: cylinder.placement, u: cylinder.u, v: cylinder.v },
    { type: 'cylinder', operation: 'cut', diameter: 190, height: -20, placement: { face: { feature: 'f1', normal: '-z' } }, u: 0, v: 0 });
  // Body by body: the plate has the pocket; the rod, the fins and the spacer (which the cut only touches) are exactly as they were.
  const volumes = await read(page, 'body-volumes', {});
  assert.deepEqual(Object.keys(volumes).sort(), Object.keys(before.volumes).sort());
  for (const [id, volume] of Object.entries(before.volumes)) near(volumes[id], id === 'f1' ? volume - POCKET : volume, 1e-6 * Math.max(1, volume), `the volume of ${id}`);
  await page.screenshot({ path: `.cache/evidence/cut-bodies/cut-beside-${mode}-accepted.png` });
}

export async function exerciseCutInto(page, mode) {
  await mkdir('.cache/evidence/cut-bodies', { recursive: true });
  const features = await scene({ insert: true });
  const before = await openScene(page, features, 'cut-into');
  await cylinderCutOnUnderside(page);
  await page.waitForFunction(() => document.querySelector('#dimension-error').innerText.trim() !== '', null, { timeout: 20000 });
  const panel = await page.locator('#dimension-error').innerText();
  const line = await status(page).innerText();
  await page.screenshot({ path: `.cache/evidence/cut-bodies/cut-into-${mode}-refused.png` });
  // The name is the one the Browser shows for the insert.
  const shown = await page.locator('.body-row[data-body="f9"] .body-name').innerText();
  assert.equal(shown, 'Body7');
  for (const [where, text] of [['panel', panel], ['status bar', line]]) {
    assert.match(text, /from Body7: /, `the ${where} names the body as the Browser does: ${text}`);
    assert.match(text, /not a sound solid/, `the ${where} says why: ${text}`);
    assert.doesNotMatch(text, /sizes/i, `the ${where} does not blame the sizes: ${text}`);
  }
  // OK / Enter evaluates the candidate again and is refused: nothing is committed and the named reason stays.
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => { const s = document.querySelector('#status'); return s.dataset.state !== 'working' && s.dataset.editing === 'true'; }, null, { timeout: 20000 });
  await page.waitForTimeout(300);
  assert.equal((await read(page, 'features')).length, features.length, 'OK commits nothing');
  assert.match(await page.locator('#dimension-error').innerText(), /from Body7: it is not a sound solid/);
  await page.keyboard.press('Escape');
  await page.waitForFunction(({ volume, count }) => {
    const s = document.querySelector('#status');
    return s.dataset.state === 'ready' && s.dataset.editing === 'false' && s.dataset.tool === 'idle' && JSON.parse(s.dataset.features || '[]').length === count &&
      Math.abs(Number(s.dataset.volume) - volume) < Math.max(1e-6, volume * 1e-9);
  }, { volume: before.volume, count: features.length }, { timeout: 20000 });
}
