import { chromium } from 'playwright';
import { mkdir } from 'node:fs/promises';
import { exerciseStepExport, withoutPickers } from './step-export-browser.js';
import { browserModes } from './browser-modes.js';

// File > Export STEP… through the real page, in the development server and the production build (BROWSER_MODES).
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || '/usr/bin/chromium', chromiumSandbox: true, headless: true, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
await mkdir('.cache', { recursive: true });
try {
  for (const mode of browserModes()) {
    const { createServer, preview } = await import('vite');
    const server = mode === 'development'
      ? await createServer({ optimizeDeps: { include: ['replicad', 'replicad-opencascadejs'] }, server: { host: '127.0.0.1', port: 0, hmr: false } })
      : await preview({ preview: { host: '127.0.0.1', port: 0 } });
    if (mode === 'development') await server.listen();
    const origin = `http://127.0.0.1:${server.httpServer.address().port}`;
    try {
      const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, acceptDownloads: true });
      const errors = [];
      page.on('pageerror', (error) => { errors.push(error.message); console.error('PAGE ERROR', error.stack); });
      page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()); });
      try {
        await page.addInitScript(withoutPickers);
        await page.goto(origin);
        await page.waitForSelector('#status[data-state="ready"]', { timeout: 90000 });
        await exerciseStepExport(page);
        if (errors.length) throw new Error(errors.join('\n'));
        console.log(`PASS ${mode}: File > Export STEP writes exact AP242 files with one part per body, asks about hidden bodies, and reads back`);
      } catch (error) {
        await page.screenshot({ path: `.cache/step-export-${mode}-failure.png` }).catch(() => {});
        throw error;
      } finally { await page.close(); }
    } finally {
      if (mode === 'development') await server.close();
      else await new Promise((resolve, reject) => server.httpServer.close((error) => error ? reject(error) : resolve()));
    }
  }
} finally {
  await browser.close();
}
