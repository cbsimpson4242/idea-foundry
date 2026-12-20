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
// update the panel; Copy CSV copies quoted, escaped cells; Esc closes the panel. The docked view (compact rows, expand, resize, row
// highlight, Full table) and, at 1280 x 720 with many items, its place, focus, missing-material note and Assign material.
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

async function openScene(page, scene = SCENE, metadata = { assembly: ASSEMBLY, materials: MATERIALS }) {
  const directory = await mkdtemp(join(tmpdir(), 'foundry-bom-'));
  try {
    const path = join(directory, 'bom.foundry.json');
    await writeFile(path, JSON.stringify({ format: 'idea-foundry-project', version: 9, app: 'test', name: 'bom', savedAt: new Date(0).toISOString(), summary: { steps: scene.length }, document: { features: scene, metadata, timelinePosition: scene.length } }));
    await armFileChooser(page);
    const chooser = page.waitForEvent('filechooser');
    await page.locator('#file-menu-button').click();
    await page.locator('#file-open').click();
    await (await chooser).setFiles(path);
    await page.waitForFunction((n) => JSON.parse(document.querySelector('#status').dataset.features || '[]').length === n && document.querySelector('#status').dataset.state === 'ready', scene.length, { timeout: 60000 });
  } finally { await rm(directory, { recursive: true, force: true }); }
}

async function exercise(page) {
  await openScene(page);
  // Open from the Inspect menu.
  await page.locator('#inspect-menu-button').click();
  await page.locator('#inspect-menu-billOfMaterials').click();
  const panel = page.locator('#bom-window');
  await panel.waitFor({ state: 'visible' });
  await page.mouse.move(2, 2); // away from the panel: only the keys below point at rows
  await rowsAre(page, [[BRACKET, 1], ['Body2', 1]], 'opened');
  assert.equal(await page.getByRole('dialog', { name: 'Bill of Materials' }).count(), 1);
  // Docked by default: a column beside the canvas with quantity, name and mass; each row expands to its details.
  assert.equal(await panel.getAttribute('data-mode'), 'dock');
  assert.equal(await panel.locator('thead th[scope="col"]').count(), 3);
  assert.deepEqual(await panel.locator('tbody th[scope="row"]').allInnerTexts(), [BRACKET, 'Body2']);
  assert.equal(await panel.locator('tbody tr').first().locator('[data-col="total-mass"]').innerText(), '7.440 g');
  assert.match(await panel.locator('tfoot').innerText(), /8\.680 g/);
  const toggle = panel.locator('tbody tr').first().locator('[data-act="toggle"]');
  await toggle.focus();
  await page.keyboard.press('Enter');
  await panel.locator('tr.bom-detail').waitFor({ state: 'visible' });
  assert.equal(await panel.locator('tbody tr').first().locator('[data-act="toggle"]').getAttribute('aria-expanded'), 'true');
  assert.match(await panel.locator('tr.bom-detail').innerText(), /Type\s+Component[\s\S]*Material\s+PLA[\s\S]*Unit volume\s+6000 mm³/);
  assert.ok(await panel.evaluate((el) => document.activeElement?.dataset.act === 'toggle' && el.contains(document.activeElement)), 'focus stays on the row after it expands');
  // Down moves to the next row; pointing at or focusing a row highlights its bodies on the canvas, never its visibility or history.
  const hiddenBefore = await page.locator('canvas').first().getAttribute('data-hidden-bodies');
  const undoBefore = await page.locator('#undo').isDisabled();
  await page.keyboard.press('ArrowDown');
  assert.equal(await page.evaluate(() => document.activeElement.textContent), 'Body2');
  await page.waitForFunction(() => document.querySelector('#viewport').dataset.preselectEntity === 'bodies:f2', null, { timeout: 5000 });
  await page.keyboard.press('ArrowUp');
  await page.waitForFunction(() => document.querySelector('#viewport').dataset.preselectEntity === 'bodies:f1', null, { timeout: 5000 });
  await page.keyboard.press('Enter');
  await panel.locator('tr.bom-detail').waitFor({ state: 'detached' });
  await panel.locator('[data-act="copy"]').focus();
  await page.waitForFunction(() => !document.querySelector('#viewport').dataset.preselectEntity, null, { timeout: 5000 });
  assert.equal(await page.locator('canvas').first().getAttribute('data-hidden-bodies'), hiddenBefore);
  assert.equal(await page.locator('#undo').isDisabled(), undoBefore, 'no Undo step was made');
  assert.equal((await features(page)).length, SCENE.length);
  // The resize handle: arrow keys, Home / End, and a drag.
  const resize = panel.locator('.bom-resize');
  const width = async () => Math.round((await panel.boundingBox()).width);
  const start = await width();
  await resize.focus();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  assert.equal(await width(), start + 32);
  await page.keyboard.press('Home');
  assert.equal(await width(), 260);
  const grip = await resize.boundingBox();
  await page.mouse.move(grip.x + grip.width / 2, grip.y + 40);
  await page.mouse.down();
  await page.mouse.move(grip.x + grip.width / 2 + 120, grip.y + 40, { steps: 4 });
  await page.mouse.up();
  assert.equal(await width(), 380);
  assert.equal(await resize.getAttribute('aria-valuenow'), '380');
  // Full table: every column, over the canvas. The view is remembered for the next opening.
  await panel.getByRole('button', { name: 'Full table' }).click();
  assert.equal(await panel.getAttribute('data-mode'), 'full');
  assert.equal(await panel.getByRole('button', { name: 'Full table' }).getAttribute('aria-pressed'), 'true');
  assert.ok(await panel.getByRole('button', { name: 'Full table' }).evaluate((el) => document.activeElement === el), 'focus stays on the toggle');
  // An accessible table: named panel, caption, column headers, a row header per item, the total in the footer.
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

// At 1280 x 720 with many items: the docked view leaves most of the canvas visible, keeps the reader's place and keyboard focus when
// the timeline marker moves (also when the focused row disappears), says the missing materials once and assigns them through
// Modify > Physical Material.
const MANY = Array.from({ length: 31 }, (_, at) => ({ id: `f${at + 1}`, type: 'box', operation: 'new', placement: { origin: 'XY' }, u: (at % 6) * 30, v: Math.floor(at / 6) * 30, length: 10, width: 10, height: 10 }));
async function exerciseDocked(page) {
  await openScene(page, MANY, { assembly: { version: 1, components: [ASSEMBLY.components[0]], owners: [] } });
  await page.locator('#inspect-menu-button').click();
  await page.locator('#inspect-menu-billOfMaterials').click();
  const panel = page.locator('#bom-window');
  await panel.waitFor({ state: 'visible' });
  await page.mouse.move(2, 2);
  await page.waitForFunction(() => JSON.parse(document.querySelector('#bom-window').dataset.bom ?? 'null')?.rows.length === 31, null, { timeout: 60000 });
  const cover = await page.evaluate(() => {
    const p = document.querySelector('#bom-window').getBoundingClientRect(), v = document.querySelector('#viewport').getBoundingClientRect();
    const w = Math.max(0, Math.min(p.right, v.right) - Math.max(p.left, v.left)), h = Math.max(0, Math.min(p.bottom, v.bottom) - Math.max(p.top, v.top));
    return { share: (w * h) / (v.width * v.height), inside: p.left >= v.left && p.top >= v.top && p.bottom <= v.bottom + 1 };
  });
  assert.ok(cover.inside, 'docked inside the canvas');
  assert.ok(cover.share < 0.4, `the docked view covers ${Math.round(cover.share * 100)}% of the canvas`);
  // One note for the missing materials; the rows do not repeat it; the total says it is incomplete.
  assert.match(await panel.locator('.bom-missing').innerText(), /No physical material: 31 items \(31 bodies\): Body1, Body2, Body3 and 28 more/);
  assert.match(await panel.locator('tfoot').innerText(), /0\.000 g known[\s\S]*Incomplete: 31 items have no mass/);
  const scroller = panel.locator('.bom-scroll');
  assert.ok(await scroller.evaluate((el) => el.scrollHeight > el.clientHeight + 100), 'the list scrolls');
  // Scroll into the middle and focus a row there.
  const target = panel.locator('tr.bom-row', { has: page.locator('th', { hasText: /^Body15$/ }) }).locator('[data-act="toggle"]');
  await target.focus();
  const place = () => page.evaluate(() => {
    const s = document.querySelector('#bom-window .bom-scroll'), top = s.getBoundingClientRect().top;
    const row = [...s.querySelectorAll('tr.bom-row')].find((tr) => tr.getBoundingClientRect().bottom > top + 0.5);
    return { scrollTop: s.scrollTop, key: row.dataset.key, offset: Math.round(row.getBoundingClientRect().top - top), focused: document.activeElement.textContent, rows: s.querySelectorAll('tr.bom-row').length };
  });
  await scroller.evaluate((el) => { el.scrollTop = 250; });
  const before = await place();
  assert.ok(before.scrollTop > 200);
  const marker = (key) => page.evaluate((k) => document.querySelector('.timeline-marker').dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true })), key);
  // The marker moves back one step (the last row goes): the same row stays at the top, at the same offset, and focus stays.
  await marker('ArrowLeft');
  await page.waitForFunction(() => JSON.parse(document.querySelector('#bom-window').dataset.bom).rows.length === 30 && document.querySelector('#status').dataset.state === 'ready', null, { timeout: 60000 });
  const after = await place();
  assert.equal(after.key, before.key, 'the same row is at the top');
  assert.ok(Math.abs(after.offset - before.offset) <= 1 && after.scrollTop > 200, `scroll kept: ${JSON.stringify([before, after])}`);
  assert.equal(after.focused, 'Body15', 'keyboard focus kept');
  // Focus on the last row, which then disappears: focus goes to its nearest neighbour.
  await marker('End');
  await page.waitForFunction(() => JSON.parse(document.querySelector('#bom-window').dataset.bom).rows.length === 31 && document.querySelector('#status').dataset.state === 'ready', null, { timeout: 60000 });
  assert.equal((await place()).focused, 'Body15', 'focus kept while the row comes back');
  await panel.locator('tr.bom-row').last().locator('[data-act="toggle"]').focus();
  await marker('ArrowLeft');
  await page.waitForFunction(() => JSON.parse(document.querySelector('#bom-window').dataset.bom).rows.length === 30 && document.querySelector('#status').dataset.state === 'ready', null, { timeout: 60000 });
  assert.equal(await page.evaluate(() => document.activeElement.textContent), 'Body30', 'focus moved to the neighbouring row');
  await marker('End');
  await page.waitForFunction(() => JSON.parse(document.querySelector('#bom-window').dataset.bom).rows.length === 31 && document.querySelector('#status').dataset.state === 'ready', null, { timeout: 60000 });
  // Assign material: selects the bodies without one and opens Physical Material; choosing PLA there completes the total.
  const steps = (await features(page)).length;
  await panel.getByRole('button', { name: /Assign material to 31 bodies/ }).click();
  await page.locator('#material-panel').waitFor({ state: 'visible' });
  assert.equal(JSON.parse((await status(page)).selected ?? '[]').length, 31, 'the bodies without a material are selected');
  assert.match(await panel.locator('.bom-status').innerText(), /Selected 31 bodies without a material/);
  await page.locator('#material-library [data-material="pla"]').first().click();
  await page.waitForFunction(() => JSON.parse(document.querySelector('#bom-window').dataset.bom).totals.complete === true, null, { timeout: 60000 });
  assert.equal(await panel.locator('.bom-missing').isHidden(), true);
  assert.equal((await features(page)).length, steps, 'the material is metadata: no timeline step');
  // The narrow window: the docked view becomes a sheet along the bottom of the canvas, and Esc still closes it.
  assert.equal(await panel.getAttribute('data-narrow'), 'false', 'starts docked beside the canvas');
  await page.setViewportSize({ width: 600, height: 720 });
  // The material change can still be rendering the selection when the viewport changes.
  // Wait for the visible sheet without depending on the next animation frame.
  const sheet = page.locator('#bom-window[data-mode="dock"][data-narrow="true"]');
  await sheet.waitFor({ state: 'visible', timeout: 30000 });
  const bounds = await sheet.evaluate((el) => {
    const { left, right } = el.getBoundingClientRect();
    return { left, right, width: innerWidth, docWidth: document.scrollingElement.scrollWidth };
  });
  assert.equal(bounds.width, 600);
  assert.ok(bounds.left >= 0 && bounds.right <= bounds.width && bounds.docWidth <= bounds.width, `the sheet fits the window: ${JSON.stringify(bounds)}`);
  await panel.locator('[data-act="copy"]').focus();
  await page.keyboard.press('Escape');
  await panel.waitFor({ state: 'hidden' });
}

// Each scenario gets a fresh profile (the view is remembered) and releases its 3D canvas before the next one starts.
async function runScenario(browser, url, mode, viewport, scenario) {
  const context = await browser.newContext({ viewport });
  try {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']).catch(() => {});
    const page = await context.newPage();
    await page.addInitScript(() => { delete window.showSaveFilePicker; delete window.showOpenFilePicker; });
    const errors = [];
    page.on('pageerror', (error) => { errors.push(error.message); console.error('PAGE ERROR', error.stack); });
    page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()); });
    try {
      await page.goto(url);
      await page.waitForSelector('#status[data-state="ready"]', { timeout: 120000 });
      await scenario(page);
      if (errors.length) throw new Error(errors.join('\n'));
    } catch (error) {
      console.error(`FAILED ${mode} ${scenario.name}:`, error.stack || error);
      const state = await page.evaluate(() => {
        const panel = document.querySelector('#bom-window');
        return {
          state: document.querySelector('#status')?.dataset.state, width: innerWidth, canvas: document.querySelector('#viewport')?.clientWidth,
          mode: panel?.dataset.mode, narrow: panel?.dataset.narrow, hidden: panel?.hidden, bounds: panel?.getBoundingClientRect().toJSON(),
        };
      }).catch(() => null);
      console.error('STATUS', JSON.stringify(state));
      await page.screenshot({ path: `.cache/bom-${mode}-${scenario.name}-failure.png`, timeout: 10000 }).catch(() => {});
      throw error;
    }
  } finally { await context.close(); }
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
    try {
      const url = server.resolvedUrls.local[0];
      await runScenario(browser, url, mode, { width: 1400, height: 900 }, exercise);
      await runScenario(browser, url, mode, { width: 1280, height: 720 }, exerciseDocked);
      console.log(`PASS ${mode}: Bill of Materials opens docked beside the canvas (compact rows that expand, resizable, row highlight, Full table), keeps its place and focus across marker moves, groups missing materials and assigns them, opens from Inspect with an accessible table, counts a pasted instance in its definition's row, lists Paste New on its own, follows Undo / Redo, copies escaped CSV and closes on Esc`);
    } finally {
      if (mode === 'development') await server.close();
      else await new Promise((resolve, reject) => server.httpServer.close((error) => error ? reject(error) : resolve()));
    }
  }
} finally {
  await browser.close();
}
