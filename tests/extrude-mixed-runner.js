import { chromium } from 'playwright';
import { mkdir } from 'node:fs/promises';
import { exerciseExtrudeMixed, exerciseExtrudeMixedConfirm, exerciseExtrudeMixedCost, exerciseExtrudeMixedFar, exerciseExtrudeMixedHandover, exerciseExtrudeMixedOrder, exerciseExtrudeMixedPanel, exerciseExtrudeMixedPressAfterView, extrudeMixedInitScript } from './extrude-mixed-browser.js';
import { browserModes } from './browser-modes.js';

// Sketch profiles and flat faces in one Extrude (a mixed Extrude), in the development server and the
// production build (BROWSER_MODES chooses). Screenshots of each state land in .cache/extrude-mixed-<mode>-<name>.png.
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || '/usr/bin/chromium', chromiumSandbox: true, headless: true, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
await mkdir('.cache', { recursive: true });
try {
  for (const mode of browserModes()) {
    const { createServer, preview } = await import('vite');
    const server = mode === 'development'
      ? await createServer({ optimizeDeps: { include: ['replicad', 'replicad-opencascadejs'] }, server: { host: '127.0.0.1', port: 0, hmr: false } })
      : await preview({ preview: { host: '127.0.0.1', port: 0 } });
    if (mode === 'development') await server.listen();
    const page = await browser.newPage({ viewport: { width: 1400, height: 1000 } });
    // (Holds kernel replies only while a test asks: extrudeMixedInitScript.)
    await page.addInitScript(extrudeMixedInitScript);
    const errors = [];
    page.on('pageerror', (error) => { errors.push(error.message); console.error('PAGE ERROR', error.stack); });
    page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()); });
    try {
      await page.goto(`http://127.0.0.1:${server.httpServer.address().port}`);
      await page.waitForSelector('#status[data-state="ready"]', { timeout: 120000 });
      await exerciseExtrudeMixed(page, mode);
      // A fresh page for the panel checks: the inferred Objects of a new mix, its refusal and × clearing it.
      await page.goto(`http://127.0.0.1:${server.httpServer.address().port}`);
      await page.waitForSelector('#status[data-state="ready"]', { timeout: 120000 });
      await exerciseExtrudeMixedPanel(page, mode);
      // A fresh page for a stored step of either kind that gains an item of the other.
      await page.goto(`http://127.0.0.1:${server.httpServer.address().port}`);
      await page.waitForSelector('#status[data-state="ready"]', { timeout: 120000 });
      await exerciseExtrudeMixedHandover(page, mode);
      // A fresh page for the field at a mix's arrow and Enter pressed at once after a pick.
      await page.goto(`http://127.0.0.1:${server.httpServer.address().port}`);
      await page.waitForSelector('#status[data-state="ready"]', { timeout: 120000 });
      await exerciseExtrudeMixedConfirm(page, mode);
      // A fresh page for the sketches a reopened Extrude offers (only those before its step).
      await page.goto(`http://127.0.0.1:${server.httpServer.address().port}`);
      await page.waitForSelector('#status[data-state="ready"]', { timeout: 120000 });
      await exerciseExtrudeMixedOrder(page, mode);
      // A fresh page for a profile drawn on a face far from the origin, seen steeply.
      await page.goto(`http://127.0.0.1:${server.httpServer.address().port}`);
      await page.waitForSelector('#status[data-state="ready"]', { timeout: 120000 });
      await exerciseExtrudeMixedFar(page, mode);
      // A fresh page for a press with no move just after the view changed or while it animates.
      await page.goto(`http://127.0.0.1:${server.httpServer.address().port}`);
      await page.waitForSelector('#status[data-state="ready"]', { timeout: 120000 });
      await exerciseExtrudeMixedPressAfterView(page, mode);
      // A fresh page with the main-thread counters (?timing) for what a sketch-profile Extrude builds.
      await page.goto(`http://127.0.0.1:${server.httpServer.address().port}/?timing`);
      await page.waitForSelector('#status[data-state="ready"]', { timeout: 120000 });
      await exerciseExtrudeMixedCost(page, mode);
      if (errors.length) throw new Error(errors.join('\n'));
      console.log(`PASS ${mode}: sketch profiles and flat faces extrude together in one step`);
    } catch (error) {
      console.error(`FAILED ${mode}:`, error.stack || error);
      try { console.error('STATE', await page.locator('#status').innerText({ timeout: 5000 })); } catch { /* the page is stuck */ }
      try { console.error('FEATURES', await page.locator('#status').getAttribute('data-features', { timeout: 5000 })); } catch { /* the page is stuck */ }
      await page.screenshot({ path: `.cache/extrude-mixed-${mode}-failure.png`, timeout: 10000 }).catch(() => {});
      throw error;
    } finally {
      await page.close();
      if (mode === 'development') await server.close();
      else await new Promise((resolve, reject) => server.httpServer.close((error) => error ? reject(error) : resolve()));
    }
  }
} finally {
  await browser.close();
}
