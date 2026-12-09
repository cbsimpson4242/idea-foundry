import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { chromium } from 'playwright';
import { exerciseConstruction } from './construction-browser.js';
import { browserModes } from './browser-modes.js';

// Focused runner for the construction-plane browser suite (the gate's `construction` suite).
// `node tests/construction-run.js [development|production]`; otherwise BROWSER_MODES, both modes by default.
const modes = process.argv[2] ? [process.argv[2]] : browserModes();
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH || '/usr/bin/chromium',
  chromiumSandbox: true,
  headless: true,
  args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
});
await mkdir('.cache', { recursive: true });
try {
  for (const mode of modes) {
    const { createServer, preview } = await import('vite');
    const server = mode === 'development'
      ? await createServer({ optimizeDeps: { include: ['replicad', 'replicad-opencascadejs'] }, server: { host: '127.0.0.1', port: 0, hmr: false } })
      : await preview({ preview: { host: '127.0.0.1', port: 0 } });
    if (mode === 'development') await server.listen();
    const httpServer = server.httpServer;
    const origin = `http://127.0.0.1:${httpServer.address().port}`;
    const page = await browser.newPage({ viewport: { width: 1200, height: 800 } });
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()); });
    try {
      await page.goto(origin);
      await page.waitForSelector('#status[data-state="ready"]', { timeout: 60000 });
      await exerciseConstruction(page, mode, process.argv[3] || null);
      assert.deepEqual(errors, [], 'no JavaScript or console errors');
      console.log(`PASS ${mode}: construction planes`);
    } catch (error) {
      await page.screenshot({ path: `.cache/${mode}-construction-failure.png` });
      await writeFile(`.cache/${mode}-construction-failure.json`, JSON.stringify(await page.evaluate(() => ({
        status: { ...document.querySelector('#status').dataset },
        viewport: { ...document.querySelector('#viewport').dataset },
        message: document.querySelector('#dimension-error').textContent,
      })), null, 2));
      console.error('Browser errors:', errors);
      throw error;
    } finally {
      await page.close();
      if (mode === 'development') await server.close();
      else await new Promise((resolve, reject) => httpServer.close((error) => (error ? reject(error) : resolve())));
    }
  }
} finally {
  await browser.close();
}
