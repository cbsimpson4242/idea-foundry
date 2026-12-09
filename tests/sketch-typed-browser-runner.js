import { chromium } from 'playwright';
import { mkdir } from 'node:fs/promises';
import { exerciseSketchTyped } from './sketch-typed-browser.js';
import { browserModes } from './browser-modes.js';

// Drawing a sketch fast: typed sizes become dimensions, inferred constraints, E into Extrude, view keys in a sketch and Pattern.
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || '/usr/bin/chromium', chromiumSandbox: true, headless: true, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
await mkdir('.cache', { recursive: true });
try {
  for (const mode of browserModes()) {
    const { createServer, preview } = await import('vite');
    const server = mode === 'development'
      ? await createServer({ optimizeDeps: { include: ['replicad', 'replicad-opencascadejs'] }, server: { host: '127.0.0.1', port: 0, hmr: false } })
      : await preview({ preview: { host: '127.0.0.1', port: 0 } });
    if (mode === 'development') await server.listen();
    const page = await browser.newPage({ viewport: { width: 1280, height: 860 } });
    const errors = [];
    page.on('pageerror', (error) => { errors.push(error.message); console.error('PAGE ERROR', error.stack); });
    page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()); });
    try {
      await page.goto(`http://127.0.0.1:${server.httpServer.address().port}`);
      await page.waitForSelector('#status[data-state="ready"]', { timeout: 60000 });
      await exerciseSketchTyped(page, mode);
      if (errors.length) throw new Error(errors.join('\n'));
      console.log(`PASS ${mode}: sketch typed sizes, inferred constraints, E into Extrude, view keys`);
    } catch (error) {
      console.error(`FAILED ${mode}:`, error.stack || error);
      const probe = async (label, read) => { try { console.error(label, await read()); } catch (e) { console.error(label, 'unavailable:', e.message.split('\n')[0]); } };
      await probe('STATUS', () => page.locator('#status').innerText({ timeout: 5000 }));
      await probe('TYPED', () => page.locator('#viewport').getAttribute('data-sketch-typed', { timeout: 5000 }));
      await probe('DRAFT', () => page.locator('#viewport').getAttribute('data-sketch-draft', { timeout: 5000 }));
      await page.screenshot({ path: `.cache/sketch-typed-${mode}-failure.png` }).catch(() => {});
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
