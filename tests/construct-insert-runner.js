import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { chromium } from 'playwright';
import { exerciseConstructInsert, exerciseNamedConstruction } from "./construct-insert-browser.js";
import { browserModes } from './browser-modes.js';

// Runner for the construction axes / points and Insert Canvas, SVG, DXF and Decal browser suite.
// `node tests/construct-insert-runner.js [development|production]`; both modes by default.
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
      // Downloads and the file chooser stand in for the File System Access pickers.
      await page.addInitScript(() => { delete window.showSaveFilePicker; delete window.showOpenFilePicker; });
      await page.goto(origin);
      await page.waitForSelector('#status[data-state="ready"]', { timeout: 60000 });
      await exerciseConstructInsert(page, mode);
      await exerciseNamedConstruction(page);
      assert.deepEqual(errors, [], 'no JavaScript or console errors');
      console.log(`PASS ${mode}: construction axes, points and inserts`);
    } catch (error) {
      await page.screenshot({ path: `.cache/${mode}-construct-insert-failure.png` });
      await writeFile(`.cache/${mode}-construct-insert-failure.json`, JSON.stringify(await page.evaluate(() => ({
        status: { ...document.querySelector('#status').dataset },
        viewport: { ...document.querySelector('#viewport').dataset },
        message: document.querySelector('#canvas-notice').textContent,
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
