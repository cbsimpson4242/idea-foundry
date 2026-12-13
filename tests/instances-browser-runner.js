import { chromium } from 'playwright';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import assert from 'node:assert/strict';
import { browserModes } from './browser-modes.js';
import { armFileChooser } from './file-chooser.js';
import { readStepStructure } from './step-structure.js';
import { readPackage } from './threemf-helpers.js';

// npm run test:browser:instances — instances (docs/INSTANCES.md, A1) with real keyboard and pointer input, in the development server
// and the production build (BROWSER_MODES chooses): Ctrl+C on a component's Browser row and Ctrl+V place it again as "Bracket:2"
// (one step, its own component, the Browser marks) and start Move on it; Esc leaves it in place; Ctrl+Shift+V starts Move with Create Copy on the copied component; Make Independent from the component menu and Undo; and
// Delete Component of the definition refused, then done by making the instance the definition (one Undo step). File > Export STEP and
// Export 3MF write the definition and its instance as one part / one mesh object placed twice (docs/INSTANCES.md, A3).
const SCENE = [
  { id: 'f1', type: 'box', operation: 'new', placement: { origin: 'XY' }, u: 0, v: 0, length: 30, width: 20, height: 10 },
  { id: 'f2', type: 'box', operation: 'new', placement: { origin: 'XY' }, u: 60, v: 40, length: 10, width: 10, height: 10 },
];
const ASSEMBLY = { version: 1, components: [{ id: 'root', name: 'Root', parent: null, hidden: false, color: null }, { id: 'component-1', name: 'Bracket', parent: 'root', hidden: false, color: null }], owners: [{ body: 'f1', component: 'component-1' }] };

const status = (page) => page.evaluate(() => ({ ...document.querySelector('#status').dataset }));
const settled = (page, what) => page.waitForFunction(() => document.querySelector('#status').dataset.state === 'ready', null, { timeout: 60000 })
  .catch(async () => { throw new Error(`${what}: the app did not settle (${JSON.stringify(await status(page))})`); });
const instances = async (page) => JSON.parse((await status(page)).instances ?? 'null');
const features = async (page) => JSON.parse((await status(page)).features ?? '[]');
const volumes = async (page) => new Map(Object.entries(JSON.parse((await status(page)).bodyVolumes ?? '{}')));
const row = (page, name) => page.locator('.component-row', { has: page.locator('.component-name', { hasText: new RegExp(`^${name}$`) }) });
async function menu(page, name, item) {
  await row(page, name).locator('.component-more').click();
  await page.locator('#component-menu').getByRole('menuitem', { name: item }).click();
}

async function openScene(page) {
  const directory = await mkdtemp(join(tmpdir(), 'foundry-instances-'));
  try {
    const path = join(directory, 'instances.foundry.json');
    await writeFile(path, JSON.stringify({ format: 'idea-foundry-project', version: 9, app: 'test', name: 'instances', savedAt: new Date(0).toISOString(), summary: { steps: SCENE.length }, document: { features: SCENE, metadata: { assembly: ASSEMBLY }, timelinePosition: SCENE.length } }));
    await armFileChooser(page);
    const chooser = page.waitForEvent('filechooser');
    await page.locator('#file-menu-button').click();
    await page.locator('#file-open').click();
    await (await chooser).setFiles(path);
    await page.waitForFunction((n) => JSON.parse(document.querySelector('#status').dataset.features || '[]').length === n && document.querySelector('#status').dataset.state === 'ready', SCENE.length, { timeout: 60000 });
  } finally { await rm(directory, { recursive: true, force: true }); }
}

// File > Export STEP and Export 3MF of the whole model through the page: Bracket and Bracket:2 share one exact part (one B-rep, placed
// twice) and one mesh object (two build items), the plain box has its own.
async function exportPlacements(page, instance) {
  const directory = await mkdtemp(join(tmpdir(), 'foundry-instance-export-'));
  const download = async (open, ok, name, scope = null) => {
    await page.locator('#file-menu-button').click();
    await page.locator(open).click();
    if (scope) await page.locator(scope).check();
    const [file] = await Promise.all([page.waitForEvent('download', { timeout: 60000 }), page.locator(ok).click()]);
    const path = join(directory, name);
    await file.saveAs(path);
    return readFile(path);
  };
  const statusText = () => page.locator('#status').textContent();
  try {
    const step = await download('#file-export-step', '#step-export-ok', 'model.step', '#step-export-model');
    await page.waitForFunction(() => /Exported .*\.step/.test(document.querySelector('#status').textContent), null, { timeout: 60000 });
    assert.match(await statusText(), /3 bodies in 2 components, STEP AP242, millimetres, exact geometry · 2 bodies as 1 part placed several times/);
    const text = new TextDecoder().decode(step);
    assert.equal((text.match(/=\s*MANIFOLD_SOLID_BREP\(/g) ?? []).length, 2, 'one B-rep for Bracket and Bracket:2, one for the other box');
    const names = (node) => ({ name: node.name, ...(node.children ? { children: node.children.map(names).sort((a, b) => a.name.localeCompare(b.name)) } : {}) });
    assert.deepEqual(names(readStepStructure(step).tree), { name: 'instances', children: [{ name: 'Body2' }, { name: 'Bracket', children: [{ name: 'Body1' }] }, { name: 'Bracket:2', children: [{ name: 'Body1' }] }] });
    await settled(page, 'STEP export');
    const threeMF = await download('#file-export-3mf', '#threemf-export-ok', 'model.3mf');
    await page.waitForFunction(() => /Exported .*\.3mf/.test(document.querySelector('#status').textContent), null, { timeout: 60000 });
    assert.match(await statusText(), /3 bodies, .* · 1 instance placed from shared meshes/);
    const pack = await readPackage(threeMF);
    assert.equal(pack.objects.length, 2);
    const items = new Map(pack.items.map((item) => [item.partnumber, item]));
    assert.equal(items.get(instance).objectid, items.get('f1').objectid, 'the instance is a build item of the definition\'s object');
    assert.match(items.get(instance).transform, /^1 0 0 0 1 0 0 0 1 \S+ \S+ \S+$/, 'placed by a translation');
    assert.equal(items.get('f1').transform, undefined);
    await settled(page, '3MF export');
  } finally { await rm(directory, { recursive: true, force: true }); }
}

async function exercise(page) {
  await openScene(page);
  // Ctrl+V with nothing copied says so and changes nothing.
  await page.locator('#viewport').click({ position: { x: 5, y: 5 } });
  await page.keyboard.press('Control+v');
  assert.equal((await features(page)).length, 2);
  // Copy the Browser row, then Paste: an instance step, a component "Bracket:2" owning the instance body, and Move on it.
  await row(page, 'Bracket').locator('.component-name').click();
  await page.keyboard.press('Control+c');
  await page.keyboard.press('Control+v');
  await page.waitForFunction(() => document.querySelector('#status').dataset.moving === 'true' || document.querySelector('#status').dataset.moveObject === 'components', null, { timeout: 60000 });
  const steps = await features(page);
  assert.equal(steps.length, 3, 'one step was added');
  assert.equal(steps[2].type, 'instance');
  assert.deepEqual(steps[2].bodies, ['f1']);
  const instance = `${steps[2].id}:f1`;
  assert.deepEqual((await instances(page)).map((item) => [item.body, item.of]), [[instance, 'f1']]);
  assert.equal((await status(page)).moveObject, 'components', 'Move started on the new component');
  await page.keyboard.press('Escape');
  await settled(page, 'Esc after Paste');
  assert.equal((await features(page)).length, 3, 'Esc leaves the instance where it was placed');
  await row(page, 'Bracket:2').waitFor({ timeout: 10000 });
  assert.equal(await row(page, 'Bracket:2').locator('.component-instance[data-kind="instance"]').count(), 1, 'the instance mark');
  assert.match(await row(page, 'Bracket').locator('.component-instance[data-kind="definition"]').getAttribute('title'), /Definition of 1 instance \(Bracket:2\)/);
  const before = await volumes(page);
  assert.equal(before.get(instance), before.get('f1'));
  await exportPlacements(page, instance);

  // Paste New: Move with Create Copy on the copied component; Esc cancels it.
  await page.locator('#viewport').click({ position: { x: 5, y: 5 } });
  await page.keyboard.press('Control+Shift+v');
  await page.waitForFunction(() => document.querySelector('#status').dataset.moveObject === 'components', null, { timeout: 30000 });
  assert.equal(await page.locator('#move-copy').isChecked(), true, 'Create Copy is on');
  await page.keyboard.press('Escape');
  await settled(page, 'Esc after Paste New');
  assert.equal((await features(page)).length, 3);

  // Commit Paste New from an instance, not just from its definition. Only the original placement stays linked.
  await row(page, 'Bracket:2').locator('.component-name').click();
  await page.keyboard.press('Control+c');
  await page.keyboard.press('Control+Shift+v');
  await page.locator('#move-tx').fill('100');
  await page.locator('#move-ok').click();
  await page.locator('#move-panel').waitFor({ state: 'hidden' });
  await settled(page, 'Paste New from an instance');
  assert.equal((await features(page)).at(-1).copy, true);
  assert.deepEqual((await instances(page)).map((item) => item.body), [instance]);
  assert.equal((await volumes(page)).size, before.size + 1);
  await page.locator('#viewport').click({ position: { x: 5, y: 5 } });
  await page.keyboard.press('Control+z');
  await page.waitForFunction(() => JSON.parse(document.querySelector('#status').dataset.features).length === 3);
  await settled(page, 'Undo Paste New');

  // Make Independent from the component menu, then Undo.
  await menu(page, 'Bracket:2', 'Make Independent');
  await page.waitForFunction(() => !document.querySelector('#status').dataset.instances && document.querySelector('#status').dataset.state === 'ready', null, { timeout: 60000 });
  assert.equal((await features(page)).at(-1).type, 'make-independent');
  await page.locator('#viewport').click({ position: { x: 5, y: 5 } });
  await page.keyboard.press('Control+z');
  await page.waitForFunction(() => Boolean(document.querySelector('#status').dataset.instances) && document.querySelector('#status').dataset.state === 'ready', null, { timeout: 60000 });
  assert.equal((await features(page)).length, 3, 'Undo took the step back');

  // Delete Component of the definition: refused with the offer; taking it makes Bracket:2 the definition and deletes Bracket.
  await menu(page, 'Bracket', 'Delete Component');
  await page.locator('#instance-dialog[open]').waitFor({ timeout: 10000 });
  assert.match(await page.locator('#instance-dialog').textContent(), /Bracket is the definition of Bracket:2/);
  await page.locator('#instance-dialog').getByRole('button', { name: 'Cancel' }).click();
  assert.equal(await row(page, 'Bracket').count(), 1, 'Cancel keeps it');
  await menu(page, 'Bracket', 'Delete Component');
  await page.locator('#instance-dialog').getByRole('button', { name: /Make Bracket:2 the definition and delete/ }).click();
  await page.waitForFunction(() => !document.querySelector('#status').dataset.instances && document.querySelector('#status').dataset.state === 'ready', null, { timeout: 60000 });
  assert.equal(await row(page, 'Bracket').count(), 0, 'Bracket was deleted');
  assert.equal(await row(page, 'Bracket:2').count(), 1);
  assert.equal((await features(page)).at(-1).type, 'instance-definition');
  await page.locator('#viewport').click({ position: { x: 5, y: 5 } });
  await page.keyboard.press('Control+z');
  await page.waitForFunction(() => Boolean(document.querySelector('#status').dataset.instances) && document.querySelector('#status').dataset.state === 'ready', null, { timeout: 60000 });
  assert.equal(await row(page, 'Bracket').count(), 1, 'one Undo brings Bracket and its instance back');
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
    const context = await browser.newContext({ viewport: { width: 1400, height: 900 } });
    const page = await context.newPage();
    await page.addInitScript(() => { delete window.showSaveFilePicker; delete window.showOpenFilePicker; });
    const errors = [];
    page.on('pageerror', (error) => { errors.push(error.message); console.error('PAGE ERROR', error.stack); });
    page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()); });
    try {
      await page.goto(`http://127.0.0.1:${server.httpServer.address().port}`);
      await page.waitForSelector('#status[data-state="ready"]', { timeout: 120000 });
      await exercise(page);
      if (errors.length) throw new Error(errors.join('\n'));
      console.log(`PASS ${mode}: Copy and Paste place an instance with its own component and start Move; Paste New copies; Make Independent and Undo; Delete Component of a definition is refused and done through Make Definition; STEP and 3MF export share one part and one mesh`);
    } catch (error) {
      console.error(`FAILED ${mode}:`, error.stack || error);
      try { console.error('STATUS', JSON.stringify(await status(page))); } catch { /* the page is stuck */ }
      await page.screenshot({ path: `.cache/instances-${mode}-failure.png`, timeout: 10000 }).catch(() => {});
      throw error;
    } finally {
      await context.close();
      if (mode === 'development') await server.close();
      else await new Promise((resolve, reject) => server.httpServer.close((error) => error ? reject(error) : resolve()));
    }
  }
} finally {
  await browser.close();
}
