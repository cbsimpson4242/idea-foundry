import { chromium } from 'playwright';
import { mkdir } from 'node:fs/promises';
import { exerciseAlignFaces } from './align-faces-browser.js';
import { browserModes } from './browser-modes.js';

// npm run test:browser:align-faces — Modify ▸ Align from nothing selected: a hole wall onto a rod side (face axes), the From re-pick
// swap, the Moving row, timeline Edit and Undo, with real pointer input, in the development server and the production build
// (BROWSER_MODES chooses). Screenshots land in .cache/evidence/align/align-faces-<mode>-<name>.png.
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || '/usr/bin/chromium', chromiumSandbox: true, headless: true, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
await mkdir('.cache', { recursive: true });
try {
  for (const mode of browserModes()) {
    const { createServer, preview } = await import('vite');
    const server = mode === 'development'
      ? await createServer({ optimizeDeps: { include: ['replicad', 'replicad-opencascadejs'] }, server: { host: '127.0.0.1', port: 0, hmr: false } })
      : await preview({ preview: { host: '127.0.0.1', port: 0 } });
    if (mode === 'development') await server.listen();
    const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
    const errors = [];
    page.on('pageerror', (error) => { errors.push(error.message); console.error('PAGE ERROR', error.stack); });
    page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()); });
    try {
      await page.goto(`http://127.0.0.1:${server.httpServer.address().port}`);
      await page.evaluate(() => { delete window.showSaveFilePicker; delete window.showOpenFilePicker; });
      await page.waitForSelector('#status[data-state="ready"]', { timeout: 120000 });
      await exerciseAlignFaces(page, mode);
      if (errors.length) throw new Error(errors.join('\n'));
      console.log(`PASS ${mode}: Align seats a hole on a rod from two face clicks, with nothing selected first`);
    } catch (error) {
      console.error(`FAILED ${mode}:`, error.stack || error);
      try { console.error('STATUS', JSON.stringify(await page.locator('#status').evaluate((el) => ({ text: el.textContent, data: { ...el.dataset } }), { timeout: 5000 }))); } catch { /* the page is stuck */ }
      await page.screenshot({ path: `.cache/align-faces-${mode}-failure.png`, timeout: 10000 }).catch(() => {});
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
