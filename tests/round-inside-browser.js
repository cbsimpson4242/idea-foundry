import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { armFileChooser } from './file-chooser.js';

// A two-size fillet on an inside (concave) edge in the real app: an L block (a 40 × 30 × 20 block with a 40 × 10 × 40 step)
// whose inside edge carries a 2 mm fillet is opened from a project file, the fillet is re-edited from its timeline tile to
// Radius A 2 mm (along the floor) and Radius B 3 mm (up the wall), and Enter commits it: the exact elliptical fill, one
// Undo step, no refusal.
const status = (page) => page.locator('#status');
const features = async (page) => JSON.parse(await status(page).getAttribute('data-features') || '[]');
const near = (page, key, expected, tolerance = 1e-6) => page.waitForFunction(([name, value, tol]) => {
  const s = document.querySelector('#status');
  return s.dataset.state === 'ready' && Math.abs(Number(s.dataset[name]) - value) <= tol * Math.max(1, value);
}, [key, expected, tolerance], { timeout: 60000 });
const accepted = (page, count) => page.waitForFunction((n) => {
  const s = document.querySelector('#status');
  return s.dataset.state === 'ready' && !s.dataset.rounding && JSON.parse(s.dataset.features || '[]').length === n;
}, count, { timeout: 60000 });
const spandrel = (a, b) => a * b * (1 - Math.PI / 4);

// Builds the project in Node with the real kernel; `cleanup` removes its folder.
export async function insideProject() {
  const { readFile } = await import('node:fs/promises');
  const { initializeKernel, evaluateDocument } = await import('../src/kernel.js');
  const { resolveFeatures } = await import('../src/document.js');
  const { serializeProject } = await import('../src/project.js');
  await initializeKernel({ wasmBinary: await readFile(new URL(import.meta.resolve('replicad-opencascadejs/wasm'))) });
  const block = (id, operation, width, height) => ({ id, type: 'box', operation, placement: { origin: 'XY' }, u: 0, v: 0, length: 40, width, height });
  const base = [block('f1', 'new', 30, 20), block('f2', 'join', 10, 40)];
  const mesh = evaluateDocument(resolveFeatures(base));
  const inside = mesh.edges.find((edge) => edge.convex === false);
  const list = [...base, { id: 'f3', type: 'round', body: 'f1', edges: [inside].map(({ a, m, b, d }) => ({ a, m, b, d })), kind: 'fillet', size: 2 }];
  const directory = await mkdtemp(join(tmpdir(), 'foundry-inside-'));
  const path = join(directory, 'Inside fillet.foundry.json');
  await writeFile(path, serializeProject({ name: 'Inside fillet', features: list, metadata: {}, timelinePosition: list.length }));
  return { path, count: list.length, base: mesh.volume, cleanup: () => rm(directory, { recursive: true, force: true }) };
}

export async function exerciseRoundInside(page, project) {
  await page.evaluate(() => { delete window.showOpenFilePicker; delete window.showSaveFilePicker; });
  await armFileChooser(page);
  const chooser = page.waitForEvent('filechooser');
  await page.locator('#file-menu-button').click();
  await page.locator('#file-menu').waitFor({ state: 'visible' });
  await page.locator('#file-open').click();
  await (await chooser).setFiles(project.path);
  await accepted(page, project.count);
  await near(page, 'volume', project.base + spandrel(2, 2) * 40);

  await page.locator('.timeline-feature').nth(project.count - 1).dblclick();
  await page.waitForFunction(() => document.querySelector('#status').dataset.rounding === 'true', null, { timeout: 30000 });
  await page.getByLabel('Radius A', { exact: true }).fill('2');
  await page.getByLabel('Radius B', { exact: true }).fill('3');
  await near(page, 'previewVolume', project.base + spandrel(2, 3) * 40);
  assert.equal(await page.locator('#dimension-error').isHidden(), true, 'two sizes on an inside edge are not refused');
  await page.keyboard.press('Enter');
  await accepted(page, project.count);
  await near(page, 'volume', project.base + spandrel(2, 3) * 40);
  const made = (await features(page)).at(-1);
  assert.deepEqual([made.kind, made.size, made.size2], ['fillet', 2, 3]);

  await page.keyboard.press('Control+z');
  await near(page, 'volume', project.base + spandrel(2, 2) * 40);
  assert.equal((await features(page)).at(-1).size2, undefined, 'one Undo restores the one-radius fillet');
}
