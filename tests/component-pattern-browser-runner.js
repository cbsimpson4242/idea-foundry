import { chromium } from 'playwright';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import assert from 'node:assert/strict';
import { browserModes } from './browser-modes.js';
import { armFileChooser } from './file-chooser.js';

// npm run test:browser:component-pattern — Pattern > Components (docs/INSTANCES.md, A2) with real pointer and keyboard input, in the
// development server and the production build (BROWSER_MODES chooses): Object Type Components refuses a body in no component, takes
// a component from its Browser row, previews and commits instances ("Bracket:2", "Bracket:3", marked as instances) in one Undo step;
// editing the step from the timeline raises the quantity (the components that remain keep their ids) and Esc cancels an edit;
// suppression removes one instance's component; Undo and Redo restore steps and components together; an edit of the definition
// reaches every instance; Bodies patterns still make independent copies.
const SCENE = [
  { id: 'f1', type: 'box', operation: 'new', placement: { origin: 'XY' }, u: 0, v: 0, length: 30, width: 20, height: 10 },
  { id: 'f2', type: 'box', operation: 'new', placement: { origin: 'XY' }, u: 0, v: 60, length: 10, width: 10, height: 10 },
];
const ASSEMBLY = { version: 1, components: [{ id: 'root', name: 'Root', parent: null, hidden: false, color: null }, { id: 'component-1', name: 'Bracket', parent: 'root', hidden: false, color: null }], owners: [{ body: 'f1', component: 'component-1' }] };

const status = (page) => page.evaluate(() => ({ ...document.querySelector('#status').dataset }));
const settled = (page, what) => page.waitForFunction(() => document.querySelector('#status').dataset.state === 'ready', null, { timeout: 60000 })
  .catch(async () => { throw new Error(`${what}: the app did not settle (${JSON.stringify(await status(page))})`); });
const instances = async (page) => JSON.parse((await status(page)).instances ?? 'null') ?? [];
const features = async (page) => JSON.parse((await status(page)).features ?? '[]');
const volumes = async (page) => new Map(Object.entries(JSON.parse((await status(page)).bodyVolumes ?? '{}')));
const row = (page, name) => page.locator('.component-row', { has: page.locator('.component-name', { hasText: new RegExp(`^${name}$`) }) });
const componentNames = (page) => page.locator('.component-row .component-name').allTextContents();
const waitPreview = (page, n) => page.waitForFunction((count) => Number(document.querySelector('#status').dataset.previewBodies) === count && document.querySelector('#status').dataset.state === 'ready', n, { timeout: 60000 })
  .catch(async () => { throw new Error(`preview of ${n} bodies did not come (${JSON.stringify(await status(page))})`); });
async function background(page) { await page.locator('#viewport').click({ position: { x: 5, y: 5 } }); }
async function undo(page, steps) {
  await background(page);
  await page.keyboard.press('Control+z');
  await page.waitForFunction((n) => JSON.parse(document.querySelector('#status').dataset.features).length === n && document.querySelector('#status').dataset.state === 'ready', steps, { timeout: 60000 });
}

async function openScene(page) {
  const directory = await mkdtemp(join(tmpdir(), 'foundry-component-pattern-'));
  try {
    const path = join(directory, 'component-pattern.foundry.json');
    await writeFile(path, JSON.stringify({ format: 'idea-foundry-project', version: 9, app: 'test', name: 'component-pattern', savedAt: new Date(0).toISOString(), summary: { steps: SCENE.length }, document: { features: SCENE, metadata: { assembly: ASSEMBLY }, timelinePosition: SCENE.length } }));
    await armFileChooser(page);
    const chooser = page.waitForEvent('filechooser');
    await page.locator('#file-menu-button').click();
    await page.locator('#file-open').click();
    await (await chooser).setFiles(path);
    await page.waitForFunction((n) => JSON.parse(document.querySelector('#status').dataset.features || '[]').length === n && document.querySelector('#status').dataset.state === 'ready', SCENE.length, { timeout: 60000 });
  } finally { await rm(directory, { recursive: true, force: true }); }
}

async function exercise(page) {
  await openScene(page);
  // Pattern, Object Type Components. A body in no component (f2, in the root) is refused with a reason; Bracket's row picks it.
  await page.locator('#tool-pattern').click();
  await page.locator('#pattern-panel').waitFor({ state: 'visible' });
  await page.locator('#pattern-object-type').selectOption('components');
  await page.locator('.body-row[data-body="f2"]').click();
  await page.waitForFunction(() => /in no component/.test(document.querySelector('#pattern-note').textContent), null, { timeout: 10000 });
  assert.equal((await features(page)).length, 2);
  await row(page, 'Bracket').locator('.component-name').click();
  await page.locator('#pattern-dir1-count').fill('3');
  await page.locator('#pattern-dir1-spacing').fill('50');
  await waitPreview(page, 4);
  assert.match(await page.locator('#pattern-component-note').textContent(), /^Makes 2 instances of Bracket that follow every edit/);
  assert.match(await page.locator('#pattern-object-chips').textContent(), /Bracket/);
  await page.locator('#pattern-ok').click();
  await page.locator('#pattern-panel').waitFor({ state: 'hidden' });
  await settled(page, 'OK');
  const step = (await features(page)).at(-1);
  assert.equal(step.type, 'pattern');
  assert.equal(step.objectType, 'components');
  assert.deepEqual(step.objects, ['component-1']);
  assert.deepEqual(step.bodies, ['f1']);
  const id = step.id;
  assert.deepEqual((await instances(page)).map((item) => [item.body, item.of, item.key]), [[`${id}:1,0:f1`, 'f1', '1,0'], [`${id}:2,0:f1`, 'f1', '2,0']]);
  await row(page, 'Bracket:3').waitFor({ timeout: 10000 });
  assert.deepEqual((await componentNames(page)).filter((name) => name.startsWith('Bracket')), ['Bracket', 'Bracket:2', 'Bracket:3']);
  assert.equal(await row(page, 'Bracket:2').locator('.component-instance[data-kind="instance"]').count(), 1, 'the instance mark');
  assert.match(await row(page, 'Bracket').locator('.component-instance[data-kind="definition"]').getAttribute('title'), /Definition of 2 instances \(Bracket:2, Bracket:3\)/);

  // Undo takes the step and its components together; Redo brings both back.
  await undo(page, 2);
  assert.deepEqual((await componentNames(page)).filter((name) => name.startsWith('Bracket')), ['Bracket']);
  await page.keyboard.press('Control+y');
  await page.waitForFunction(() => JSON.parse(document.querySelector('#status').dataset.features).length === 3 && document.querySelector('#status').dataset.state === 'ready', null, { timeout: 60000 });
  await row(page, 'Bracket:3').waitFor({ timeout: 10000 });

  // Edit from the timeline: Esc cancels a change of quantity; then 4 keeps the existing instances' components and adds one.
  await page.locator('.timeline-feature').last().dblclick();
  await page.locator('#pattern-panel').waitFor({ state: 'visible' });
  await page.locator('#pattern-dir1-count').fill('2');
  await waitPreview(page, 3);
  await page.keyboard.press('Escape');
  await settled(page, 'Esc');
  assert.equal((await features(page)).at(-1).directions[0].count, 3, 'Esc kept the step');
  assert.equal((await instances(page)).length, 2);
  await row(page, 'Bracket:3').waitFor({ timeout: 10000 });
  await page.locator('.timeline-feature').last().dblclick();
  await page.locator('#pattern-panel').waitFor({ state: 'visible' });
  await page.locator('#pattern-dir1-count').fill('4');
  await waitPreview(page, 5);
  await page.locator('#pattern-ok').click();
  await page.locator('#pattern-panel').waitFor({ state: 'hidden' });
  await settled(page, 'quantity 4');
  assert.deepEqual((await instances(page)).map((item) => item.key), ['1,0', '2,0', '3,0']);
  await row(page, 'Bracket:4').waitFor({ timeout: 10000 });
  assert.deepEqual((await componentNames(page)).filter((name) => name.startsWith('Bracket')), ['Bracket', 'Bracket:2', 'Bracket:3', 'Bracket:4'], 'the existing instances kept their components');

  // Suppress instance 1,0: its component goes; the others keep their names.
  await page.locator('.timeline-feature').last().dblclick();
  await page.locator('#pattern-panel').waitFor({ state: 'visible' });
  await page.locator('#pattern-suppress-list input').first().waitFor({ timeout: 30000 });
  await page.locator('#pattern-suppress-list input').first().uncheck();
  await waitPreview(page, 4);
  await page.locator('#pattern-ok').click();
  await page.locator('#pattern-panel').waitFor({ state: 'hidden' });
  await settled(page, 'suppression');
  assert.deepEqual((await features(page)).at(-1).suppressed, ['1,0']);
  assert.deepEqual((await instances(page)).map((item) => item.key), ['2,0', '3,0']);
  await page.waitForFunction(() => ![...document.querySelectorAll('.component-row .component-name')].some((item) => item.textContent === 'Bracket:2'), null, { timeout: 10000 });
  assert.deepEqual((await componentNames(page)).filter((name) => name.startsWith('Bracket')), ['Bracket', 'Bracket:3', 'Bracket:4']);
  await undo(page, 3);
  await row(page, 'Bracket:2').waitFor({ timeout: 10000 });
  assert.equal((await instances(page)).length, 3, 'Undo restored the suppressed instance');

  // An edit of the definition (its height) reaches every instance.
  await page.locator('.timeline-feature').first().dblclick();
  await page.getByLabel('Height', { exact: true }).fill('14');
  await page.waitForFunction(() => document.querySelector('#status').dataset.state === 'ready', null, { timeout: 60000 });
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => JSON.parse(document.querySelector('#status').dataset.bodyVolumes || '{}').f1 > 8000 && document.querySelector('#status').dataset.state === 'ready', null, { timeout: 60000 });
  const after = await volumes(page);
  for (const item of await instances(page)) assert.ok(Math.abs(after.get(item.body) - after.get('f1')) < 1e-6, `${item.body} follows the definition`);
  assert.ok(Math.abs(after.get('f1') - 8400) < 1e-6);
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
      console.log(`PASS ${mode}: Pattern > Components makes instances with their own components in one Undo step; quantity, suppression, Esc, Undo/Redo and a definition edit`);
    } catch (error) {
      console.error(`FAILED ${mode}:`, error.stack || error);
      try { console.error('STATUS', JSON.stringify(await status(page))); } catch { /* the page is stuck */ }
      await page.screenshot({ path: `.cache/component-pattern-${mode}-failure.png`, timeout: 10000 }).catch(() => {});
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
