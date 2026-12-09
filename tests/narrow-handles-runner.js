// Narrow-window handle reachability (tests/narrow-handles-browser.js), development then production (run `npm run build` first).
//   NARROW_DEV_ONLY=1 node tests/narrow-handles-runner.js
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { chromium } from 'playwright';
import { createServer, preview } from 'vite';
import { exerciseNarrowHandles } from './narrow-handles-browser.js';
import { browserModes } from './browser-modes.js';

await mkdir('.cache', { recursive: true });
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || '/usr/bin/chromium', chromiumSandbox: true, headless: true, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
try {
  for (const mode of process.env.NARROW_DEV_ONLY ? ['development'] : browserModes()) {
    const server = mode === 'development' ? await createServer({ optimizeDeps: { include: ['replicad', 'replicad-opencascadejs'] }, server: { host: '127.0.0.1', port: 0, hmr: false } }) : await preview({ preview: { host: '127.0.0.1', port: 0 } });
    if (mode === 'development') await server.listen();
    const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
    const errors = [];
    page.on('pageerror', (error) => { errors.push(error.message); console.error(error.stack); });
    try {
      await page.addInitScript(() => { delete window.showSaveFilePicker; delete window.showOpenFilePicker; });
      await page.goto(`http://127.0.0.1:${server.httpServer.address().port}`);
      await page.waitForSelector('#status[data-state="ready"]', { timeout: 60000 });
      await exerciseNarrowHandles(page);
      assert.deepEqual(errors, []);
      console.log(`PASS ${mode}: every on-canvas handle (Extrude both sides, Revolve, Sweep, Pipe, Hole, Offset Face, Sphere, Torus, Coil) owns its pixel and drags at 598 and 420 px`);
    } catch (error) {
      console.error('STATUS', await page.locator('#status').evaluate((el) => ({ text: el.textContent, data: { ...el.dataset } })).catch(() => null));
      await page.screenshot({ path: `.cache/narrow-handles-${mode}-failure.png` }).catch(() => {});
      throw error;
    } finally { await page.close(); await server.close(); }
  }
} finally { await browser.close(); }
