import { chromium } from 'playwright';
import { mkdir } from 'node:fs/promises';
import { exerciseBrowserPanel } from './browser-panel-browser.js';
import { exerciseBrowserOrigin } from './browser-origin-browser.js';
import { browserModes } from './browser-modes.js';

// npm run test:browser:browser-panel — the Browser panel's resize handle, hiding and showing it, both remembered across a reload,
// picking aligned after each change, ellipsized names with whole controls, the Sketches folder's one checkbox, and the Origin row,
// the origin's size on screen and the carets (browser-origin-browser.js), with real
// pointer and keyboard input, in the development server and the production build (BROWSER_MODES chooses). Screenshots land in
// .cache/evidence/browser-panel/browser-panel-<mode>-<name>.png.
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || '/usr/bin/chromium', chromiumSandbox: true, headless: true, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
await mkdir('.cache', { recursive: true });
try {
  for (const mode of browserModes()) {
    const { createServer, preview } = await import('vite');
    const server = mode === 'development'
      ? await createServer({ optimizeDeps: { include: ['replicad', 'replicad-opencascadejs'] }, server: { host: '127.0.0.1', port: 0, hmr: false } })
      : await preview({ preview: { host: '127.0.0.1', port: 0 } });
    if (mode === 'development') await server.listen();
    // Its own context: the remembered width and hidden state start from nothing in each mode.
    const context = await browser.newContext({ viewport: { width: 1400, height: 900 } });
    const page = await context.newPage();
    // Headless Chromium has no native file picker: the app falls back to its file input (as after every reload).
    await page.addInitScript(() => { delete window.showSaveFilePicker; delete window.showOpenFilePicker; });
    const errors = [];
    page.on('pageerror', (error) => { errors.push(error.message); console.error('PAGE ERROR', error.stack); });
    page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()); });
    const ready = () => page.waitForSelector('#status[data-state="ready"]', { timeout: 120000 });
    try {
      await page.goto(`http://127.0.0.1:${server.httpServer.address().port}`);
      await ready();
      await exerciseBrowserPanel(page, mode, { reload: async () => { await page.reload(); await ready(); } });
      await exerciseBrowserOrigin(page, mode, { reload: async () => { await page.reload(); await ready(); } });
      if (errors.length) throw new Error(errors.join('\n'));
      console.log(`PASS ${mode}: the Browser resizes, hides and comes back, remembered, with picking aligned; one checkbox shows or hides every sketch; the Origin row's eye, the origin's constant size on screen, a hidden origin picked for a sketch, and the carets`);
    } catch (error) {
      console.error(`FAILED ${mode}:`, error.stack || error);
      try { console.error('STATUS', JSON.stringify(await page.locator('#status').evaluate((el) => ({ text: el.textContent, data: { ...el.dataset } }), { timeout: 5000 }))); } catch { /* the page is stuck */ }
      await page.screenshot({ path: `.cache/browser-panel-${mode}-failure.png`, timeout: 10000 }).catch(() => {});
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
