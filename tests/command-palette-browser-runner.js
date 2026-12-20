import { chromium } from 'playwright';
import { mkdir } from 'node:fs/promises';
import { exerciseCommandPalette, exercisePaletteWithoutRibbon } from './command-palette-browser.js';
import { exerciseModelSearch } from './model-navigation-browser.js';
import { browserModes } from './browser-modes.js';

// The command palette, in the development server and (unless RIBBON_DEV_ONLY is set) the production build.
// A screenshot of the open palette lands in .cache/ for a visual check.
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || '/usr/bin/chromium', chromiumSandbox: true, headless: true, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
await mkdir('.cache', { recursive: true });
try {
  for (const mode of process.env.RIBBON_DEV_ONLY ? ['development'] : browserModes()) {
    const { createServer, preview } = await import('vite');
    const server = mode === 'development'
      ? await createServer({ optimizeDeps: { include: ['replicad', 'replicad-opencascadejs'] }, server: { host: '127.0.0.1', port: 0, hmr: false } })
      : await preview({ preview: { host: '127.0.0.1', port: 0 } });
    if (mode === 'development') await server.listen();
    const page = await browser.newPage({ viewport: { width: 1280, height: 860 } });
    const errors = [];
    page.on('pageerror', (error) => { errors.push(error.message); console.error('PAGE ERROR', error.stack); });
    page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()); });
    const ready = () => page.waitForSelector('#status[data-state="ready"]', { timeout: 60000 });
    try {
      await page.goto(`http://127.0.0.1:${server.httpServer.address().port}`);
      await ready();
      await exerciseCommandPalette(page);
      await page.keyboard.press('Control+k');
      await page.keyboard.type('off');
      await page.screenshot({ path: `.cache/command-palette-${mode}.png` });
      await page.keyboard.press('Escape');
      await exercisePaletteWithoutRibbon(page);
      // Search ▸ This model: steps, bodies and statuses, revealed without changing the model or the view; Alt+Enter edits.
      await page.goto(`http://127.0.0.1:${server.httpServer.address().port}`);
      await ready();
      await exerciseModelSearch(page);
      await page.keyboard.press('Control+k');
      await page.keyboard.type('bracket');
      await page.screenshot({ path: `.cache/command-palette-model-${mode}.png` });
      await page.keyboard.press('Escape');
      if (errors.length) throw new Error(errors.join('\n'));
      console.log(`PASS ${mode}: command palette lists the ribbon commands, runs them by name, works with the ribbon hidden, and finds and reveals parts of the model`);
    } catch (error) {
      await page.screenshot({ path: `.cache/command-palette-${mode}-failure.png` }).catch(() => {});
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
