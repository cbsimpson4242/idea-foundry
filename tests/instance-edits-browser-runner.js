import { chromium } from 'playwright';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import assert from 'node:assert/strict';
import { browserModes } from './browser-modes.js';
import { armFileChooser } from './file-chooser.js';
import { createProjector } from './projection.js';
import { applyMove } from '../src/move-math.js';
import { parseProject } from '../src/project.js';

// npm run test:browser:instance-edits — edits picked on an instance (docs/INSTANCES.md, A2) with real pointer input, in the development
// server and the production build (BROWSER_MODES chooses). A component "Bracket" (a block and a rod) is placed again, turned and moved,
// as "Bracket:2". Picked on Bracket:2: a Fillet shows "Edits all 2 instances of Bracket" before OK, commits one step that names only
// the definition, rounds both placements, and is one Undo step (Redo brings it back); a Shell is cancelled with Esc and changes
// nothing; a Thread on the placement's rod threads the definition's rod; Offset Face (first) changes both blocks; Split Face (a tool in world
// coordinates) refuses a face of the placement; the project saves and opens again with the same model.
const BOX = { id: 'f1', type: 'box', operation: 'new', placement: { origin: 'XY' }, u: 0, v: 0, length: 30, width: 20, height: 10 };
const ROD = { id: 'f2', type: 'cylinder', operation: 'new', placement: { origin: 'XY' }, u: -20, v: 40, diameter: 10, height: 20 };
const PLACE = { t: [60, 0, 0], r: [0, 0, 90], pivot: [15, 10, 0] };
const SCENE = [BOX, ROD, { id: 'f3', type: 'instance', of: 'component-1', bodies: ['f1', 'f2'], transform: PLACE }];
const ASSEMBLY = {
  version: 1,
  components: [
    { id: 'root', name: 'Root', parent: null, hidden: false, color: null },
    // Exercise the same picks with a hidden definition when requested.
    { id: 'component-1', name: 'Bracket', parent: 'root', hidden: process.env.INSTANCE_EDITS_HIDE_DEFINITION === '1', color: null },
    { id: 'component-2', name: 'Bracket:2', parent: 'root', hidden: false, color: null },
  ],
  owners: [{ body: 'f1', component: 'component-1' }, { body: 'f2', component: 'component-1' }, { body: 'f3:f1', component: 'component-2' }, { body: 'f3:f2', component: 'component-2' }],
};
// A point of the definition as it is on the placement.
const placed = (point) => applyMove(PLACE, point);

const status = (page) => page.evaluate(() => ({ ...document.querySelector('#status').dataset }));
const settled = (page, what) => page.waitForFunction(() => document.querySelector('#status').dataset.state === 'ready', null, { timeout: 90000 })
  .catch(async () => { throw new Error(`${what}: the app did not settle (${JSON.stringify(await status(page))})`); });
const features = async (page) => JSON.parse((await status(page)).features ?? '[]');
const volumes = async (page) => new Map(Object.entries(JSON.parse((await status(page)).bodyVolumes ?? '{}')));
const stepCount = (page, n) => page.waitForFunction((n) => JSON.parse(document.querySelector('#status').dataset.features || '[]').length === n && document.querySelector('#status').dataset.state === 'ready', n, { timeout: 90000 });
const warning = (page, panel) => page.locator(`${panel} > .instance-edit-warning`);
const near = (a, b, label) => assert.ok(Math.abs(a - b) <= 1e-6 * Math.max(1, Math.abs(b)), `${label}: ${a} vs ${b}`);

async function openFile(page, path, steps) {
  await armFileChooser(page);
  const chooser = page.waitForEvent('filechooser');
  await page.locator('#file-menu-button').click();
  await page.locator('#file-open').click();
  await (await chooser).setFiles(path);
  await stepCount(page, steps);
}
async function openScene(page, directory) {
  const path = join(directory, 'placement-edits.foundry.json');
  await writeFile(path, JSON.stringify({ format: 'idea-foundry-project', version: 25, app: 'test', name: 'placement-edits', savedAt: new Date(0).toISOString(), summary: { steps: SCENE.length }, document: { features: SCENE, metadata: { assembly: ASSEMBLY }, timelinePosition: SCENE.length } }));
  await openFile(page, path, SCENE.length);
  await page.getByRole('button', { name: 'Fit view', exact: true }).click();
  await settled(page, 'open');
}
async function clickAt(page, point) {
  const project = await createProjector(page);
  const at = project(point);
  await page.mouse.click(at.x, at.y);
}
// Clicks around the placement's rod (its side at mid height) until the thread panel has a face.
async function pickRod(page) {
  const project = await createProjector(page);
  for (let i = 0; i < 24; i++) {
    const a = 2 * Math.PI * i / 24;
    const at = project(placed([ROD.u + Math.cos(a) * ROD.diameter / 2, ROD.v + Math.sin(a) * ROD.diameter / 2, ROD.height / 2]));
    await page.mouse.click(at.x, at.y);
    if ((await page.locator('#thread-faces').textContent()).startsWith('1 selected')) return;
  }
  assert.fail('could not pick the side of the placed rod');
}
async function modify(page, type) {
  await page.locator('#modify-menu-button').click();
  await page.locator(`#modify-menu [data-modify="${type}"]`).click();
  await page.locator('#modify-panel').waitFor({ state: 'visible', timeout: 10000 });
}
const emptySpot = (page) => page.locator('#viewport').click({ position: { x: 5, y: 5 } });

async function exercise(page, directory) {
  await openScene(page, directory);
  const start = await volumes(page);
  near(start.get('f3:f1'), start.get('f1'), 'the placement is the definition');

  // Offset Face on the placement's top face: both blocks grow.
  await modify(page, 'offset-face');
  await clickAt(page, placed([20, 12, 10]));
  await warning(page, '#modify-panel').waitFor({ timeout: 30000 });
  assert.equal(await warning(page, '#modify-panel').textContent(), 'Edits all 2 instances of Bracket');
  await page.locator('#modify-distance').fill('2');
  await page.waitForFunction(() => document.querySelector('#status').dataset.state === 'ready' && !document.querySelector('#modify-ok').disabled && Number(document.querySelector('#status').dataset.previewVolume) > 0, null, { timeout: 90000 });
  await page.locator('#modify-ok').click();
  await stepCount(page, 4);
  const offset = (await features(page))[3];
  assert.equal(offset.body, 'f1');
  const grown = await volumes(page);
  near(grown.get('f1'), 30 * 20 * 12, 'the definition is 2 mm taller');
  near(grown.get('f3:f1'), grown.get('f1'), 'and so is the placement');

  // Fillet picked on the turned placement: the definition's top front edge (y = 0, z = 12), where it is on Bracket:2.
  await page.locator('#tool-round').click();
  await page.locator('#round-panel').waitFor({ state: 'visible' });
  await clickAt(page, placed([15, 0, 12]));
  await warning(page, '#round-panel').waitFor({ timeout: 30000 });
  assert.equal(await warning(page, '#round-panel').textContent(), 'Edits all 2 instances of Bracket', 'warned before OK');
  assert.equal(await page.locator('#round-edges').textContent(), '1 edge');
  await page.locator('#round-size').fill('3');
  await page.waitForFunction(() => { const s = document.querySelector('#status').dataset; return s.state === 'ready' && Number(s.previewVolume) > 0 && !document.querySelector('#round-ok').disabled; }, null, { timeout: 90000 });
  await page.locator('#round-ok').click();
  await stepCount(page, 5);
  const fillet = (await features(page))[4];
  assert.equal(fillet.type, 'round');
  assert.equal(fillet.body, 'f1', 'stored on the definition');
  assert.ok(!JSON.stringify(fillet).includes('f3:'), 'the placement is not named by the step');
  assert.equal(fillet.edges.length, 1);
  assert.deepEqual(fillet.edges[0].m.map((v) => Math.round(v * 1e6) / 1e6), [15, 0, 12], 'the edge in definition coordinates');
  const rounded = await volumes(page);
  assert.ok(rounded.get('f1') < grown.get('f1') - 1, 'the definition is rounded');
  near(rounded.get('f3:f1'), rounded.get('f1'), 'and so is the placement');
  near(rounded.get('f3:f2'), start.get('f3:f2'), 'the rod is untouched');
  assert.equal(await page.locator('#round-panel').isHidden(), true);

  // One Undo step, and Redo.
  await emptySpot(page);
  await page.keyboard.press('Control+z');
  await stepCount(page, 4);
  near((await volumes(page)).get('f3:f1'), grown.get('f3:f1'), 'Undo gives the placement back');
  await page.keyboard.press('Control+Shift+z');
  await stepCount(page, 5);
  near((await volumes(page)).get('f3:f1'), rounded.get('f3:f1'), 'Redo rounds it again');

  // Shell picked on the placement's top face, then Esc: the warning was there, nothing changes.
  await page.locator('#tool-shell').click();
  await page.locator('#shell-panel').waitFor({ state: 'visible' });
  await clickAt(page, placed([20, 12, 12]));
  await warning(page, '#shell-panel').waitFor({ timeout: 30000 });
  assert.equal(await warning(page, '#shell-panel').textContent(), 'Edits all 2 instances of Bracket');
  assert.equal(await page.locator('#shell-faces').textContent(), '1 face');
  await page.keyboard.press('Escape');
  await page.locator('#shell-panel').waitFor({ state: 'hidden' });
  await settled(page, 'Esc on Shell');
  assert.equal((await features(page)).length, 5, 'Cancel changes nothing');
  near((await volumes(page)).get('f3:f1'), rounded.get('f3:f1'), 'the placement as it was');

  // A thread on the placement's rod threads the definition's rod (cosmetic: the solids keep their volume).
  await page.locator('#tool-thread').click();
  await page.locator('#thread-panel').waitFor({ state: 'visible' });
  await page.locator('#thread-modeled').uncheck();
  await pickRod(page);
  await warning(page, '#thread-panel').waitFor({ timeout: 30000 });
  assert.equal(await warning(page, '#thread-panel').textContent(), 'Edits all 2 instances of Bracket');
  await page.waitForFunction(() => document.querySelector('#thread-panel').dataset.previewState === 'ready' && !document.querySelector('#thread-ok').disabled, null, { timeout: 120000 });
  await page.locator('#thread-ok').click();
  await stepCount(page, 6);
  const thread = (await features(page))[5];
  assert.equal(thread.type, 'thread');
  assert.deepEqual(thread.faces.map((face) => face.body), ['f2'], 'stored on the definition rod');
  assert.match((await page.locator('#status').textContent()), /threads: 1 cosmetic/, 'one thread step');

  // Split Face reads its tool in world coordinates: a face of the placement is refused, with the definition named.
  await modify(page, 'split-face');
  await clickAt(page, placed([20, 12, 12]));
  await page.waitForFunction(() => /cannot be picked on Bracket:2, a placement of Bracket/.test(document.querySelector('#modify-panel').textContent), null, { timeout: 30000 });
  assert.equal(await page.locator('#modify-faces').textContent(), 'Select', 'no face was taken');
  await page.keyboard.press('Escape');
  await page.locator('#modify-panel').waitFor({ state: 'hidden' });

  // Save, open again: the same steps and the same model.
  // (An opened project keeps its name: Save writes it at once; otherwise the name dialog comes first.)
  const downloading = page.waitForEvent('download', { timeout: 60000 });
  await page.locator('#file-menu-button').click();
  await page.locator('#file-save').click();
  const first = await Promise.race([downloading.then(() => 'download'), page.locator('#project-dialog-name').waitFor({ state: 'visible', timeout: 60000 }).then(() => 'dialog')]);
  if (first === 'dialog') { await page.locator('#project-dialog-name').fill('Placement edits'); await page.locator('#project-dialog-ok').click(); }
  const savedPath = await (await downloading).path();
  const saved = parseProject(await readFile(savedPath, 'utf8'));
  assert.deepEqual(saved.features.map((feature) => feature.type), ['box', 'cylinder', 'instance', 'offset-face', 'round', 'thread']);
  assert.ok(!JSON.stringify(saved.features.slice(3)).includes('f3:'), 'no saved edit names the placement');
  const copy = join(directory, 'reopened.foundry.json');
  await writeFile(copy, await readFile(savedPath, 'utf8'));
  await openFile(page, copy, 6);
  await settled(page, 'reopen');
  const reopened = await volumes(page);
  for (const id of ['f1', 'f2', 'f3:f1', 'f3:f2']) near(reopened.get(id), rounded.get(id), `${id} after reopening`);
}

const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || '/usr/bin/chromium', chromiumSandbox: true, headless: true, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
await mkdir('.cache', { recursive: true });
try {
  for (const mode of browserModes()) {
    const { createServer, preview } = await import('vite');
    const server = mode === 'development'
      ? await createServer({ optimizeDeps: { include: ['replicad', 'replicad-opencascadejs'] }, server: { host: '127.0.0.1', port: 0, hmr: false } })
      : await preview({ preview: { host: '127.0.0.1', port: 0 } });
    if (mode === 'development') await server.listen();
    const context = await browser.newContext({ viewport: { width: 1400, height: 900 }, acceptDownloads: true });
    const page = await context.newPage();
    await page.addInitScript(() => { delete window.showSaveFilePicker; delete window.showOpenFilePicker; });
    const errors = [];
    page.on('pageerror', (error) => { errors.push(error.message); console.error('PAGE ERROR', error.stack); });
    page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()); });
    const directory = await mkdtemp(join(tmpdir(), 'foundry-instance-edits-'));
    try {
      await page.goto(`http://127.0.0.1:${server.httpServer.address().port}`);
      await page.waitForSelector('#status[data-state="ready"]', { timeout: 120000 });
      await exercise(page, directory);
      if (errors.length) throw new Error(errors.join('\n'));
      console.log(`PASS ${mode}: Fillet, Shell (cancelled), Thread and Offset Face picked on a placement edit the definition and every placement, with the warning before OK; Undo/Redo; Split Face refuses; save and reopen`);
    } catch (error) {
      console.error(`FAILED ${mode}:`, error.stack || error);
      try { console.error('STATUS', JSON.stringify(await status(page))); } catch { /* the page is stuck */ }
      await page.screenshot({ path: `.cache/instance-edits-${mode}-failure.png`, timeout: 10000 }).catch(() => {});
      throw error;
    } finally {
      await rm(directory, { recursive: true, force: true });
      await context.close();
      if (mode === 'development') await server.close();
      else await new Promise((resolve, reject) => server.httpServer.close((error) => error ? reject(error) : resolve()));
    }
  }
} finally {
  await browser.close();
}
