import { chromium } from 'playwright';
import { mkdir } from 'node:fs/promises';
import { exerciseMeasureOverEdit, exerciseTemporaryIsolate } from './measure-edit-browser.js';
import { browserModes } from './browser-modes.js';

// Measure over an open parameter edit, and temporary Isolate (tests/measure-edit-browser.js), in the modes BROWSER_MODES selects.
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || '/usr/bin/chromium', chromiumSandbox: true, headless: true, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
await mkdir('.cache', { recursive: true });
try {
  for (const mode of browserModes()) {
    const { createServer, preview } = await import('vite');
    const server = mode === 'development'
      ? await createServer({ optimizeDeps: { include: ['replicad', 'replicad-opencascadejs'] }, server: { host: '127.0.0.1', port: 0, hmr: false } })
      : await preview({ preview: { host: '127.0.0.1', port: 0 } });
    if (mode === 'development') await server.listen();
    const page = await browser.newPage({ viewport: { width: 1200, height: 800 } });
    const errors = [];
    page.on('pageerror', (error) => { errors.push(error.message); console.error('PAGE ERROR', error.stack); });
    page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()); });
    try {
      await page.goto(`http://127.0.0.1:${server.httpServer.address().port}`);
      await page.waitForSelector('#status[data-state="ready"]', { timeout: 60000 });
      await exerciseMeasureOverEdit(page);
      console.log(`PASS ${mode}: Measure over a Cylinder and a Box edit`);
      await exerciseTemporaryIsolate(page);
      console.log(`PASS ${mode}: temporary Isolate`);
      if (errors.length) throw new Error(errors.join('\n'));
    } catch (error) {
      console.error('STATE', await page.locator('#status').innerText().catch(() => ''));
      console.error('MEASURE', await page.locator('#viewport').getAttribute('data-measure').catch(() => ''));
      console.error('FOCUS', await page.evaluate(() => ({ tag: document.activeElement?.tagName, id: document.activeElement?.id })).catch(() => null));
      await page.screenshot({ path: `.cache/${mode}-measure-edit-failure.png` }).catch(() => {});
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
