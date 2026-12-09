import { chromium } from 'playwright';
import { existsSync } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import { exerciseSelectionOverlap } from './select-overlap-browser.js';
import { exerciseSelection } from './select-browser.js';
import { exerciseFaceSelection } from './face-selection-browser.js';
import { browserModes } from './browser-modes.js';

// Fusion-style selection (filters, click, multi-select, box and crossing, select-through, tree sync, clear) with the real mouse,
// in the development server and (unless SELECT_DEV_ONLY is set) the production build. SELECT_ONLY=face runs just the old face test.
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || (existsSync('/usr/bin/chromium') ? '/usr/bin/chromium' : chromium.executablePath()), chromiumSandbox: true, headless: true, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
await mkdir('.cache', { recursive: true });
try {
  for (const mode of process.env.SELECT_DEV_ONLY ? ['development'] : browserModes()) {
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
      await page.waitForSelector('#status[data-state="ready"]', { timeout: 90000 });
      if (process.env.SELECT_ONLY === 'face') await exerciseFaceSelection(page);
      else { await exerciseSelection(page, mode); await exerciseSelectionOverlap(page, mode); }
      if (errors.length) throw new Error(errors.join('\n'));
      console.log(`PASS ${mode}: ${process.env.SELECT_ONLY === 'face' ? 'face selection' : 'Fusion-style selection: filters, click and multi-select, box and crossing, select through, tree and viewport sync, clear'}`);
    } catch (error) {
      await page.screenshot({ path: `.cache/select-${mode}-failure.png` }).catch(() => {});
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
