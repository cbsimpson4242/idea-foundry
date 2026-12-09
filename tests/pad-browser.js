import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { armFileChooser } from './file-chooser.js';
import { createProjector } from './projection.js';
import { coveArea, edgeRef, junctionEdges, padModel, padShellVolume } from './pad-model.js';

// The body on four filleted foot pads (tests/pad-model.js) in the real app: it is built once in Node with the real kernel,
// saved as a project file and opened through File > Open, so the scenarios start from the exact reported model.
//   Fillet: the two pad edges filleted at 1.2 mm, re-edited from the timeline to the 2.3 mm that used to be refused (exact
//           volume), committed, Undo/Redo, and a size no face can carry refused with its measured reason and retryable.
//   Shell:  the top face removed and the body shelled Sharp Inside 5 mm (used to be refused), committed, Undo/Redo,
//           re-edited to 2 mm, Rounded, all at the exact closed-form volumes.

const status = (page) => page.locator('#status');
const features = async (page) => JSON.parse(await status(page).getAttribute('data-features') || '[]');
const near = (page, key, expected, tolerance = 1e-5, timeout = 120000) => page.waitForFunction(([name, value, tol]) => {
  const s = document.querySelector('#status');
  return s.dataset.state === 'ready' && Math.abs(Number(s.dataset[name]) - value) <= tol * Math.max(1, value);
}, [key, expected, tolerance], { timeout });
const accepted = (page, count, flag) => page.waitForFunction(([n, busy]) => {
  const s = document.querySelector('#status');
  return s.dataset.state === 'ready' && !s.dataset[busy] && JSON.parse(s.dataset.features || '[]').length === n;
}, [count, flag], { timeout: 120000 });

// Builds the projects once (Node, real kernel) and returns their paths and the exact volumes the scenarios expect.
export async function padProjects() {
  const { readFile: read } = await import('node:fs/promises');
  const { initializeKernel, evaluateDocument } = await import('../src/kernel.js');
  const { resolveFeatures } = await import('../src/document.js');
  const { serializeProject } = await import('../src/project.js');
  await initializeKernel({ wasmBinary: await read(new URL(import.meta.resolve('replicad-opencascadejs/wasm'))) });
  const run = (list) => evaluateDocument(resolveFeatures(list));
  const base = padModel(run);
  const mesh = run(base);
  const { far, right } = junctionEdges(mesh);
  const round = { id: 'f9', type: 'round', body: 'f1', edges: [far, right].map(edgeRef), kind: 'fillet', size: 1.2 };
  const withRound = [...base, round];
  const loop = run([...base, { ...round, size: 2.3, edges: Object.values(junctionEdges(mesh)).slice(1).map(edgeRef) }]).volume;
  const corner = (loop - mesh.volume - 160 * coveArea(2.3, 1.5, 3.5)) / 4;
  const directory = await mkdtemp(join(tmpdir(), 'foundry-pads-'));
  const write = async (name, list) => {
    const path = join(directory, name);
    await writeFile(path, serializeProject({ name: name.replace('.foundry.json', ''), features: list, metadata: {}, timelinePosition: list.length }));
    return path;
  };
  return {
    fillet: { path: await write('Pads fillet.foundry.json', withRound), count: withRound.length, small: run(withRound).volume, big: mesh.volume + 80 * coveArea(2.3, 1.5, 3.5) + corner },
    shell: { path: await write('Pads shell.foundry.json', base), count: base.length, base: mesh.volume, sharp5: padShellVolume('sharp', 5), sharp2: padShellVolume('sharp', 2), rounded2: padShellVolume('rounded', 2) },
  };
}

async function open(page, path, count) {
  // Headless Chromium has the File System Access pickers; take them away so File > Open uses the plain file chooser.
  await page.evaluate(() => { delete window.showOpenFilePicker; delete window.showSaveFilePicker; });
  await armFileChooser(page);
  const chooser = page.waitForEvent('filechooser');
  await page.locator('#file-menu-button').click();
  await page.locator('#file-menu').waitFor({ state: 'visible' });
  await page.locator('#file-open').click();
  await (await chooser).setFiles(path);
  await accepted(page, count, 'rounding');
}

export async function exercisePadFillet(page, project) {
  await open(page, project.fillet.path, project.fillet.count);
  await near(page, 'volume', project.fillet.small);
  const tile = page.locator('.timeline-feature').nth(project.fillet.count - 1);
  // Re-edit the two-edge fillet to 2.3 mm: the exact preview, then Enter commits one step.
  await tile.dblclick();
  await page.waitForFunction(() => document.querySelector('#status').dataset.rounding === 'true', null, { timeout: 30000 });
  // A re-edited round keeps its own Radius B: set both (equal sizes save the plain round again).
  await page.getByLabel('Radius A', { exact: true }).fill('2.3');
  await page.getByLabel('Radius B', { exact: true }).fill('2.3');
  await near(page, 'previewVolume', project.fillet.big);
  await page.keyboard.press('Enter');
  await accepted(page, project.fillet.count, 'rounding');
  await near(page, 'volume', project.fillet.big);
  assert.deepEqual(((f) => [f.size, f.size2])((await features(page)).at(-1)), [2.3, undefined]);
  assert.match(await tile.getAttribute('title'), /Fillet · 2\.3 mm · 2 edges/);
  await page.getByRole('button', { name: 'Undo' }).click();
  await near(page, 'volume', project.fillet.small);
  await page.getByRole('button', { name: 'Redo' }).click();
  await near(page, 'volume', project.fillet.big);
  // A size the pad cannot carry at all is refused with the reason and the session stays open to fix it.
  await tile.dblclick();
  await page.waitForFunction(() => document.querySelector('#status').dataset.rounding === 'true', null, { timeout: 30000 });
  await page.getByLabel('Radius A', { exact: true }).fill('30');
  await page.getByLabel('Radius B', { exact: true }).fill('30');
  await page.waitForFunction(() => /too large/.test(document.querySelector('#dimension-error')?.textContent ?? ''), null, { timeout: 120000 });
  await page.getByLabel('Radius A', { exact: true }).fill('2.3');
  await page.getByLabel('Radius B', { exact: true }).fill('2.3');
  await near(page, 'previewVolume', project.fillet.big);
  await page.keyboard.press('Escape');
  await accepted(page, project.fillet.count, 'rounding');
  await near(page, 'volume', project.fillet.big);
}

export async function exercisePadShell(page, project) {
  await open(page, project.shell.path, project.shell.count);
  await near(page, 'volume', project.shell.base);
  await page.getByRole('button', { name: 'Fit view', exact: true }).click();
  await page.mouse.move(8, 8);
  await page.locator('#tool-shell').click();
  const at = (await createProjector(page))([0, 0, 40]);
  await page.mouse.click(at.x, at.y);
  await page.waitForFunction(() => JSON.parse(document.querySelector('#status').dataset.shellDraft ?? 'null')?.faces.length === 1, null, { timeout: 120000 });
  await page.locator('[data-shell-kind="sharp"]').click();
  await page.locator('#shell-inside').fill('5');
  await near(page, 'previewVolume', project.shell.sharp5);
  await page.locator('#shell-ok').click();
  await accepted(page, project.shell.count + 1, 'shelling');
  await near(page, 'volume', project.shell.sharp5);
  const shell = (await features(page)).at(-1);
  assert.deepEqual([shell.type, shell.kind, shell.direction, shell.insideThickness], ['shell', 'sharp', 'inside', 5]);
  await page.locator('#undo').click();
  await near(page, 'volume', project.shell.base);
  await page.locator('#redo').click();
  await near(page, 'volume', project.shell.sharp5);
  // Re-edit from the timeline: 2 mm Sharp (rims rounder than the wall) and Rounded.
  await page.locator('.timeline-feature').nth(project.shell.count).dblclick();
  await page.locator('#shell-panel').waitFor({ state: 'visible' });
  await page.locator('#shell-inside').fill('2');
  await near(page, 'previewVolume', project.shell.sharp2);
  await page.locator('[data-shell-kind="rounded"]').click();
  await near(page, 'previewVolume', project.shell.rounded2);
  await page.locator('#shell-ok').click();
  await accepted(page, project.shell.count + 1, 'shelling');
  await near(page, 'volume', project.shell.rounded2);
  await page.locator('#undo').click();
  await near(page, 'volume', project.shell.sharp5);
}
