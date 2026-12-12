import { chromium } from 'playwright';
import { mkdir } from 'node:fs/promises';
import { exerciseDrawingStore } from './drawing-store-browser.js';
import { storeInitScript } from './project-store-browser.js';
import { browserModes } from './browser-modes.js';
import { startStoreApp } from './store-app-helpers.js';
import { removeTempDirs } from './store-helpers.js';

// Drawings with the project store (tests/drawing-store-browser.js): a sheet of a design with a linked part saved to and opened from a
// real deploy/store.py, and the view following Get Latest. Production: the built dist/ served by deploy/serve.py --store; development:
// the Vite dev server with its store proxy (IDEA_FOUNDRY_STORE). Each mode starts its own store on a free port with temp folders.
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || '/usr/bin/chromium', chromiumSandbox: true, headless: true, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
// Geometry the store does not keep yet is a 404 the browser logs as a console error: expected. Anything else fails the run.
const storeNoise = (message) => message.type() === 'error' && /Failed to load resource/.test(message.text()) && /\/api\/store\//.test(message.location()?.url ?? '');
await mkdir('.cache', { recursive: true });
try {
  for (const mode of browserModes()) {
    const { createServer } = await import('vite');
    const app = await startStoreApp({ serve: mode === 'production' });
    let dev = null;
    if (mode === 'development') {
      process.env.IDEA_FOUNDRY_STORE = `http://127.0.0.1:${app.storePort}`;
      dev = await createServer({ optimizeDeps: { include: ['replicad', 'replicad-opencascadejs'] }, server: { host: '127.0.0.1', port: 0, hmr: false } });
      await dev.listen();
      delete process.env.IDEA_FOUNDRY_STORE;
    }
    const origin = dev ? `http://127.0.0.1:${dev.httpServer.address().port}` : app.origin;
    const context = await browser.newContext({ viewport: { width: 1400, height: 1000 }, acceptDownloads: true });
    await context.addInitScript(storeInitScript, { machine: 'Workshop PC' });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', (error) => { errors.push(error.message); console.error('PAGE ERROR', error.stack); });
    page.on('console', (message) => { if (message.type() === 'error' && !storeNoise(message)) errors.push(message.text()); });
    page.on('dialog', (dialog) => { errors.push(`a browser dialog: ${dialog.message()}`); void dialog.dismiss().catch(() => {}); });
    try {
      await page.goto(`${origin}/`);
      await page.waitForSelector('#status[data-state="ready"]', { timeout: 240000 });
      await exerciseDrawingStore(page, { storeOrigin: `http://127.0.0.1:${app.storePort}` });
      if (errors.length) throw new Error(errors.join('\n'));
      console.log(`PASS ${mode}: a sheet of a design with a linked part saved to the store and opened from it; Get Latest updates the view`);
    } catch (error) {
      console.error(`FAILED ${mode}:`, error.stack || error);
      try { console.error('STATUS', await page.locator('#status').evaluate((s) => JSON.stringify({ text: s.textContent, state: s.dataset.state, tool: s.dataset.tool }), { timeout: 5000 })); } catch { /* stuck */ }
      await page.screenshot({ path: `.cache/drawing-store-${mode}-failure.png`, timeout: 10000 }).catch(() => {});
      console.error('STORE OUT', app.store.output.out.slice(-2000), app.store.output.err.slice(-4000));
      throw error;
    } finally {
      await context.close().catch(() => {});
      if (dev) await dev.close();
      await app.stop();
    }
  }
} finally {
  await browser.close();
  removeTempDirs();
}
