import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { armFileChooser } from './file-chooser.js';
import { createProjector } from './projection.js';

// Persistent names in the real app (docs/TOPOLOGY_NAMING.md): the case that was reported. A cylinder hub with a box rib joined to
// its side is opened from a project file; three rounds are picked with real clicks (a fillet on the rib's top far edge, a chamfer
// on the vertical edge where the rib meets the cylinder, a fillet on the cylinder's top rim) and each stores the names of its
// edge's two faces. Then the rib is made longer from its timeline tile: no step fails, and the model is exactly what the kernel
// gives in Node for the same recipe. Undo / Redo, rolling the timeline back and forward, and Save then Open keep the names and the
// model, and re-editing a round afterwards (left untouched, or with a size typed at once) finds and stores its edge where it is now.
const status = (page) => page.locator('#status');
const features = async (page) => JSON.parse(await status(page).getAttribute('data-features') || '[]');
const failed = async (page) => JSON.parse(await status(page).getAttribute('data-feature-states') || '[]').filter((item) => item?.status === 'error');
const accepted = (page, count) => page.waitForFunction((n) => {
  const s = document.querySelector('#status');
  return s.dataset.state === 'ready' && !s.dataset.rounding && s.dataset.editing !== 'true' && JSON.parse(s.dataset.features || '[]').length === n;
}, count, { timeout: 60000 });
const volume = (page, expected, key = 'volume') => page.waitForFunction(([name, value]) => {
  const s = document.querySelector('#status');
  return s.dataset.state === 'ready' && Math.abs(Number(s.dataset[name]) - value) <= 1e-6 * Math.max(1, value);
}, [key, expected], { timeout: 60000 });
const rounding = (page) => page.waitForFunction(() => document.querySelector('#status').dataset.rounding === 'true', null, { timeout: 30000 });

// Builds the project and works out, with the real kernel in Node, what each recipe must give.
export async function namingProject() {
  const { initializeKernel, evaluateDocument } = await import('../src/kernel.js');
  const { resolveFeatures } = await import('../src/document.js');
  const { serializeProject } = await import('../src/project.js');
  await initializeKernel({ wasmBinary: await readFile(new URL(import.meta.resolve('replicad-opencascadejs/wasm'))) });
  const XY = { origin: 'XY' };
  const hub = { id: 'f1', type: 'cylinder', operation: 'new', placement: XY, u: 0, v: 0, diameter: 20, height: 20 };
  const rib = { id: 'f2', type: 'box', operation: 'join', placement: XY, u: 5, v: -3, length: 25, width: 6, height: 12 };
  const run = (list) => evaluateDocument(resolveFeatures(list));
  const mesh = run([hub, rib]);
  // Every edge with these two faces (the rim is two arcs, split by the cylinder's seam): the first visible one is clicked.
  const named = (faces) => mesh.edges.filter((edge) => JSON.stringify(edge.name?.faces) === JSON.stringify(faces));
  const picks = {
    rib: named([['f2:+n'], ['f2:+u']]),
    junction: named([['f1:side'], ['f2:-v']]),
    rim: named([['f1:side'], ['f1:top']]),
  };
  assert.ok(Object.values(picks).every((edges) => edges.length), 'the kernel names the three edges');
  const directory = await mkdtemp(join(tmpdir(), 'foundry-naming-'));
  const path = join(directory, 'Ribbed hub.foundry.json');
  await writeFile(path, serializeProject({ name: 'Ribbed hub', features: [hub, rib], metadata: {}, timelinePosition: 2 }));
  return { path, directory, picks, run, hub, rib, cleanup: () => rm(directory, { recursive: true, force: true }) };
}

// Hovers the edges' own samples until the app pre-selects exactly one of them, then clicks it; returns its key.
async function clickEdge(page, edges) {
  const project = await createProjector(page);
  for (const edge of edges) {
    const points = [];
    for (let index = 0; index < edge.points.length; index += 3) points.push(edge.points.slice(index, index + 3));
    const along = points.length === 2 ? [0.5, 0.3, 0.7, 0.2, 0.8].map((t) => points[0].map((value, axis) => value + (points[1][axis] - value) * t)) : points;
    for (const point of along) {
      const at = project(point);
      await page.mouse.move(at.x + 3, at.y + 3);
      await page.mouse.move(at.x, at.y);
      if (await page.evaluate(() => document.querySelector('#viewport').dataset.preselectEdge) === edge.key) { await page.mouse.click(at.x, at.y); return edge.key; }
    }
  }
  assert.fail(`no visible point of edges ${edges.map((edge) => edge.key).join(', ')} could be picked`);
}
// One round on one of `edges`, with real clicks: the edge, F (Fillet), Chamfer when asked, the size, Enter.
async function round(page, edges, kind, size, count) {
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  const key = await clickEdge(page, edges);
  await page.waitForFunction((picked) => JSON.parse(document.querySelector('#viewport').dataset.edges || '[]').includes(picked), key, { timeout: 10000 });
  await page.keyboard.press('f');
  await rounding(page);
  if (kind === 'chamfer') await page.getByRole('button', { name: 'Chamfer', exact: true }).click();
  await page.getByLabel(kind === 'chamfer' ? 'Distance A' : 'Radius A', { exact: true }).fill(String(size));
  await page.waitForFunction(() => document.querySelector('#status').dataset.state === 'ready', null, { timeout: 60000 });
  await page.keyboard.press('Enter');
  await accepted(page, count);
  await page.mouse.move(8, 8);
}

export async function exerciseRoundNaming(page, project) {
  await page.evaluate(() => { delete window.showOpenFilePicker; delete window.showSaveFilePicker; });
  await armFileChooser(page);
  const chooser = page.waitForEvent('filechooser');
  await page.locator('#file-menu-button').click();
  await page.locator('#file-menu').waitFor({ state: 'visible' });
  await page.locator('#file-open').click();
  await (await chooser).setFiles(project.path);
  await accepted(page, 2);

  // 1. Three rounds picked on the model, each storing its edge's two face names.
  await round(page, project.picks.rib, 'fillet', 1, 3);
  await round(page, project.picks.junction, 'chamfer', 0.8, 4);
  await round(page, project.picks.rim, 'fillet', 1, 5);
  const made = (await features(page)).slice(2);
  assert.deepEqual(made.map((feature) => [feature.kind, feature.edges.map((edge) => edge.name?.faces)]), [
    ['fillet', [[['f2:+n'], ['f2:+u']]]],
    ['chamfer', [[['f1:side'], ['f2:-v']]]],
    ['fillet', [[['f1:side'], ['f1:top']]]],
  ]);
  const recipe = await features(page);
  const original = project.run(recipe).volume;
  await volume(page, original);

  // 2. The rib made longer from its timeline tile: every round still builds, on the same edges, as the kernel does in Node.
  await page.locator('.timeline-feature').nth(1).dblclick();
  await page.waitForSelector('#box-panel:not([hidden])');
  await page.getByLabel('Length', { exact: true }).fill('35');
  await page.getByLabel('Length', { exact: true }).press('Enter');
  await accepted(page, 5);
  const longer = await features(page);
  assert.equal(longer[1].length, 35);
  const longerVolume = project.run(longer).volume;
  assert.ok(longerVolume > original, 'the rib is longer');
  await volume(page, longerVolume);
  assert.deepEqual(await failed(page), [], 'no round fails after the rib is resized');
  assert.equal(await page.locator('.timeline-feature[data-status="error"]').count(), 0);

  // 3. Undo and Redo.
  await page.keyboard.press('Control+z');
  await volume(page, original);
  await page.keyboard.press('Control+y');
  await volume(page, longerVolume);
  assert.deepEqual(await failed(page), []);

  // 4. The timeline rolled back before the rounds and forward again.
  const marker = async (key, position) => {
    await page.keyboard.press(key);
    await page.waitForFunction((n) => document.querySelector('.timeline-marker')?.getAttribute('aria-valuenow') === String(n), position, { timeout: 30000 });
  };
  await page.locator('.timeline-marker').focus();
  await marker('ArrowLeft', 4);
  await marker('ArrowLeft', 3);
  await marker('ArrowLeft', 2);
  await volume(page, project.run(longer.slice(0, 2)).volume);
  await marker('End', 5);
  await volume(page, longerVolume);
  assert.deepEqual(await failed(page), []);

  // 5. Save, then Open the saved file: the names are in it and the model comes back the same.
  const [download] = await Promise.all([page.waitForEvent('download'), (async () => { await page.locator('#file-menu-button').click(); await page.locator('#file-save').click(); })()]);
  const saved = join(project.directory, 'Ribbed hub saved.foundry.json');
  await download.saveAs(saved);
  const file = JSON.parse(await readFile(saved, 'utf8'));
  assert.deepEqual(file.document.features.slice(2).map((feature) => feature.edges[0].name.faces), made.map((feature) => feature.edges[0].name.faces));
  page.once('dialog', (dialog) => dialog.accept());
  await armFileChooser(page);
  const reopen = page.waitForEvent('filechooser');
  await page.locator('#file-menu-button').click();
  await page.locator('#file-open').click();
  await (await reopen).setFiles(saved);
  await page.waitForFunction(() => /Opened/.test(document.querySelector('#status').textContent), null, { timeout: 60000 });
  await accepted(page, 5);
  await volume(page, longerVolume);
  assert.deepEqual(await failed(page), []);
  // And a further edit after opening (shorter, and the cylinder wider) still finds every edge.
  await page.locator('.timeline-feature').nth(0).dblclick();
  await page.waitForSelector('#box-panel:not([hidden])');
  await page.getByLabel('Diameter', { exact: true }).fill('24');
  await page.getByLabel('Diameter', { exact: true }).press('Enter');
  await accepted(page, 5);
  const wider = await features(page);
  assert.equal(wider[0].diameter, 24);
  await volume(page, project.run(wider).volume);
  assert.deepEqual(await failed(page), [], 'no round fails after the cylinder is resized');

  // 6. The rim fillet re-edited from its tile: its edge is found by name where it is now (on the 24 mm rim), and OK stores it
  // there, still named. Left untouched, the re-edit settles on its own: the edge found again is a new candidate whose exact preview
  // is built (the instant preview does not stand in for it).
  await page.locator('.timeline-feature').nth(4).dblclick();
  await rounding(page);
  await page.waitForFunction(() => document.querySelector('#status').dataset.state === 'ready', null, { timeout: 60000 });
  await page.getByLabel('Radius A', { exact: true }).fill('1.5');
  await page.waitForFunction(() => document.querySelector('#status').dataset.state === 'ready', null, { timeout: 60000 });
  await page.keyboard.press('Enter');
  await accepted(page, 5);
  const [rim] = (await features(page)).slice(4);
  assert.equal(rim.size, 1.5);
  assert.deepEqual(rim.edges[0].name.faces, [['f1:side'], ['f1:top']]);
  assert.ok(Math.abs(Math.hypot(rim.edges[0].m[0], rim.edges[0].m[1]) - 12) < 1e-6, `the stored rim edge is on the 24 mm rim (${rim.edges[0].m})`);
  await volume(page, project.run(await features(page)).volume);
  assert.deepEqual(await failed(page), []);

  // 7. The junction chamfer re-edited with its size typed at once, before the model it sits on may have arrived: the preview of the
  // edge as stored is replaced by the edge where it is now, which settles, and OK stores it there (on the 24 mm cylinder, y = -3).
  await page.locator('.timeline-feature').nth(3).dblclick();
  await rounding(page);
  await page.locator('#round-size').fill('0.6');
  await page.waitForFunction(() => document.querySelector('#status').dataset.state === 'ready', null, { timeout: 60000 });
  await page.keyboard.press('Enter');
  await accepted(page, 5);
  const [junction] = (await features(page)).slice(3, 4);
  assert.equal(junction.size, 0.6);
  assert.deepEqual(junction.edges[0].name.faces, [['f1:side'], ['f2:-v']]);
  assert.ok(Math.abs(junction.edges[0].m[1] + 3) < 1e-6 && Math.abs(Math.hypot(junction.edges[0].m[0], junction.edges[0].m[1]) - 12) < 1e-6, `the stored junction edge is on the 24 mm cylinder (${junction.edges[0].m})`);
  await volume(page, project.run(await features(page)).volume);
  assert.deepEqual(await failed(page), []);
}
