// Focused runner for tests/ortho-views-browser.js: one fresh page per mode, no other suite.
// Runs development then production (built dist/) by default; ORTHO_PRODUCTION=1 runs only
// production and ORTHO_PRODUCTION=0 only development.
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { chromium } from 'playwright';
import { exerciseOrthographicViews } from './ortho-views-browser.js';
import { browserModes } from './browser-modes.js';

const only = process.env.ORTHO_PRODUCTION;
const modes = only === '1' ? ['production'] : only === '0' ? ['development'] : browserModes();
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH || '/usr/bin/chromium',
  chromiumSandbox: true, headless: true, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
});
await mkdir('.cache', { recursive: true });
const { createServer, preview } = await import('vite');
try {
  for (const mode of modes) {
    const production = mode === 'production';
    const server = production
      ? await preview({ preview: { host: '127.0.0.1', port: 0 } })
      : await createServer({ optimizeDeps: { include: ['replicad', 'replicad-opencascadejs'] }, server: { host: '127.0.0.1', port: 0, hmr: false } });
    if (!production) await server.listen();
    const page = await browser.newPage({ viewport: { width: 1200, height: 800 } });
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()); });
    try {
      await page.goto(`http://127.0.0.1:${server.httpServer.address().port}`);
      await page.waitForSelector('#status[data-state="ready"]', { timeout: 60000 });
      await exerciseOrthographicViews(page, { mode });
      assert.deepEqual(errors, [], 'no JavaScript or console errors');
    } finally {
      await page.close();
      if (production) await new Promise((resolve) => server.httpServer.close(resolve)); else await server.close();
    }
  }
} finally {
  await browser.close();
}
