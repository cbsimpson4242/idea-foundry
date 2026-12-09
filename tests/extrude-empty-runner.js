import { chromium } from 'playwright';
import { mkdir } from 'node:fs/promises';
import { exerciseExtrudeEmpty } from './extrude-empty-browser.js';
import { browserModes } from './browser-modes.js';

// Extrude opened with nothing picked (the one Extrude panel waiting for a profile or a flat face), in the development server and the
// production build (BROWSER_MODES chooses). Screenshots of each state land in .cache/extrude-empty-<mode>-<name>.png.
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
    const errors = [];
    page.on('pageerror', (error) => { errors.push(error.message); console.error('PAGE ERROR', error.stack); });
    page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()); });
    try {
      await page.goto(`http://127.0.0.1:${server.httpServer.address().port}`);
      await page.waitForSelector('#status[data-state="ready"]', { timeout: 120000 });
      await exerciseExtrudeEmpty(page, mode);
      if (errors.length) throw new Error(errors.join('\n'));
      console.log(`PASS ${mode}: Extrude opens empty and picks a profile or a face in the one Extrude panel`);
    } catch (error) {
      console.error(`FAILED ${mode}:`, error.stack || error);
      try { console.error('STATE', await page.locator('#status').innerText({ timeout: 5000 })); } catch { /* the page is stuck */ }
      try { console.error('FEATURES', await page.locator('#status').getAttribute('data-features', { timeout: 5000 })); } catch { /* the page is stuck */ }
      await page.screenshot({ path: `.cache/extrude-empty-${mode}-failure.png`, timeout: 10000 }).catch(() => {});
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
