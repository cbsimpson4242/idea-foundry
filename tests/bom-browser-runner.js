import { chromium } from 'playwright';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import assert from 'node:assert/strict';
import { browserModes } from './browser-modes.js';
import { armFileChooser } from './file-chooser.js';

// npm run test:browser:bom — Inspect > Bill of Materials (docs/BOM.md) in the app, in the development server and the production build
// (BROWSER_MODES chooses): the panel opens from the Inspect menu with an accessible table; Copy / Paste of a component adds an
// instance to its row while the panel is open; Paste New adds a row of its own (an independent copy, equal geometry); Undo and Redo
// update the panel; Copy CSV copies quoted, escaped cells; Esc closes the panel.
const SCENE = [
  { id: 'f1', type: 'box', operation: 'new', placement: { origin: 'XY' }, u: 0, v: 0, length: 30, width: 20, height: 10 },
  { id: 'f2', type: 'box', operation: 'new', placement: { origin: 'XY' }, u: 60, v: 40, length: 10, width: 10, height: 10 },
];
const ASSEMBLY = { version: 1, components: [{ id: 'root', name: 'Root', parent: null, hidden: false, color: null }, { id: 'component-1', name: 'Bracket, "A"', parent: 'root', hidden: false, color: null }], owners: [{ body: 'f1', component: 'component-1' }] };
// PLA on the root component: every body, instances included, has it (materials.js: the nearest ancestor's).
const MATERIALS = { version: 1, custom: [], bodies: {}, components: { root: 'pla' } };
const BRACKET = 'Bracket, "A"';

const status = (page) => page.evaluate(() => ({ ...document.querySelector('#status').dataset }));
const settled = (page, what) => page.waitForFunction(() => document.querySelector('#status').dataset.state === 'ready', null, { timeout: 60000 })
  .catch(async () => { throw new Error(`${what}: the app did not settle (${JSON.stringify(await status(page))})`); });
const features = async (page) => JSON.parse((await status(page)).features ?? '[]');
const bill = (page) => page.evaluate(() => JSON.parse(document.querySelector('#bom-window').dataset.bom ?? 'null'));
const row = (page, name) => page.locator('.component-row', { has: page.locator('.component-name', { hasText: new RegExp(`^${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`) }) });
// Waits until the panel's rows (name and quantity) are `expected`.
async function rowsAre(page, expected, what) {
  try {
    await page.waitForFunction((want) => {
      const data = JSON.parse(document.querySelector('#bom-window')?.dataset.bom ?? 'null');
      return data && JSON.stringify(data.rows.map((r) => [r.name, r.quantity])) === JSON.stringify(want);
    }, expected, { timeout: 60000 });
  } catch { throw new Error(`${what}: rows ${JSON.stringify((await bill(page))?.rows.map((r) => [r.name, r.quantity]))}, expected ${JSON.stringify(expected)}`); }
}

async function openScene(page) {
  const directory = await mkdtemp(join(tmpdir(), 'foundry-bom-'));
  try {
    const path = join(directory, 'bom.foundry.json');
    await writeFile(path, JSON.stringify({ format: 'idea-foundry-project', version: 9, app: 'test', name: 'bom', savedAt: new Date(0).toISOString(), summary: { steps: SCENE.length }, document: { features: SCENE, metadata: { assembly: ASSEMBLY, materials: MATERIALS }, timelinePosition: SCENE.length } }));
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
  // Open from the Inspect menu.
  await page.locator('#inspect-menu-button').click();
  await page.locator('#inspect-menu-billOfMaterials').click();
  const panel = page.locator('#bom-window');
  await panel.waitFor({ state: 'visible' });
  await rowsAre(page, [[BRACKET, 1], ['Body2', 1]], 'opened');
  // An accessible table: named panel, caption, column headers, a row header per item, the total in the footer.
  assert.equal(await page.getByRole('dialog', { name: 'Bill of Materials' }).count(), 1);
  assert.match(await panel.locator('caption').innerText(), /2 items, 2 placed, 2 bodies/);
  assert.equal(await panel.locator('thead th[scope="col"]').count(), 9);
  assert.deepEqual(await panel.locator('tbody th[scope="row"]').allInnerTexts(), [BRACKET, 'Body2']);
  const first = (await bill(page)).rows[0];
  assert.ok(Math.abs(first.totalMass - 6000 * 1.24 / 1000) < 1e-9, `exact mass ${first.totalMass}`);
  assert.equal(await panel.locator('tbody tr').first().locator('[data-col="total-mass"]').innerText(), '7.440 g');
  assert.match(await panel.locator('tfoot').innerText(), /8\.680 g/);
  assert.doesNotMatch(await panel.locator('tfoot').innerText(), /Incomplete|known/);

  // Copy and Paste the component while the panel is open: its row counts the instance.
  await row(page, BRACKET).locator('.component-name').click();
  await page.keyboard.press('Control+c');
  await page.keyboard.press('Control+v');
  await page.waitForFunction(() => document.querySelector('#status').dataset.moveObject === 'components', null, { timeout: 60000 });
  await page.keyboard.press('Escape');
  await settled(page, 'Esc after Paste');
  assert.equal((await features(page)).length, 3);
  await rowsAre(page, [[BRACKET, 2], ['Body2', 1]], 'after Paste');
  assert.equal((await bill(page)).rows[0].instances, 1);
  assert.ok(Math.abs((await bill(page)).rows[0].totalMass - 2 * 7.44) < 1e-9, 'both placements weighed');
  assert.match(await panel.locator('tbody tr').first().innerText(), /Definition and 1 instance/);

  // Paste New: an independent copy with equal geometry is a row of its own.
  await row(page, BRACKET).locator('.component-name').click();
  await page.keyboard.press('Control+c');
  await page.keyboard.press('Control+Shift+v');
  await page.locator('#move-tx').fill('100');
  await page.locator('#move-ok').click();
  await page.locator('#move-panel').waitFor({ state: 'hidden' });
  await settled(page, 'Paste New');
  assert.equal((await features(page)).at(-1).copy, true);
  const rows = (await bill(page)).rows;
  assert.equal(rows.length, 3, JSON.stringify(rows));
  assert.deepEqual(rows.map((r) => r.quantity), [2, 1, 1]);
  assert.ok(Math.abs(rows[2].unitVolume - rows[0].unitVolume) < 1e-6, 'the copy has the same geometry and is still its own item');

  // Undo and Redo, with the panel open.
  await page.locator('#viewport').click({ position: { x: 5, y: 5 } });
  await page.keyboard.press('Control+z');
  await rowsAre(page, [[BRACKET, 2], ['Body2', 1]], 'Undo Paste New');
  await page.keyboard.press('Control+z');
  await rowsAre(page, [[BRACKET, 1], ['Body2', 1]], 'Undo Paste');
  await page.keyboard.press('Control+y');
  await rowsAre(page, [[BRACKET, 2], ['Body2', 1]], 'Redo Paste');
  await settled(page, 'Redo');

  // Copy CSV: quoted cells, doubled quotes; the clipboard, or the selected text where the browser refuses it.
  await panel.getByRole('button', { name: 'Copy CSV' }).click();
  await page.waitForFunction(() => /Copied|did not allow/.test(document.querySelector('#bom-window .bom-status')?.textContent ?? ''), null, { timeout: 10000 });
  const said = await panel.locator('.bom-status').innerText();
  const csv = /Copied/.test(said) ? await page.evaluate(() => navigator.clipboard.readText()) : await panel.locator('.bom-fallback textarea').inputValue();
  const lines = csv.split(/\r?\n/);
  assert.equal(lines[0], '"Item","Name","Type","Quantity","Material","Bodies per unit","Unit volume (mm3)","Unit mass (g)","Total mass (g)","Placements","Notes"');
  assert.match(lines[1], /^"1","Bracket, ""A""","Component","2","PLA","1","6000","7.44","14.88",/);
  assert.match(lines.at(-2), /^"","Total",/);

  // An unavailable clipboard leaves the same report selected, with the textarea's normalised line endings.
  await page.evaluate(() => Object.defineProperty(navigator, 'clipboard', { value: undefined, configurable: true }));
  await panel.getByRole('button', { name: 'Copy CSV' }).click();
  const area = panel.locator('.bom-fallback textarea');
  await area.waitFor({ state: 'visible' });
  assert.equal(await area.inputValue(), csv.replace(/\r\n/g, '\n'));
  assert.ok(await area.evaluate((el) => document.activeElement === el && el.selectionStart === 0 && el.selectionEnd === el.value.length));

  // Esc closes it and returns focus.
  await panel.locator('[data-act="copy"]').focus();
  await page.keyboard.press('Escape');
  await panel.waitFor({ state: 'hidden' });
  assert.equal((await features(page)).length, 3, 'the panel changed nothing');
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
    await context.grantPermissions(['clipboard-read', 'clipboard-write']).catch(() => {});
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
      console.log(`PASS ${mode}: Bill of Materials opens from Inspect with an accessible table, counts a pasted instance in its definition's row, lists Paste New on its own, follows Undo / Redo, copies escaped CSV and closes on Esc`);
    } catch (error) {
      console.error(`FAILED ${mode}:`, error.stack || error);
      try { console.error('STATUS', JSON.stringify(await status(page))); } catch { /* the page is stuck */ }
      await page.screenshot({ path: `.cache/bom-${mode}-failure.png`, timeout: 10000 }).catch(() => {});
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
