// Browser coverage of the sketch Create/Modify tools and sketch text in development and production (vite preview: run `npm run build` first).
import { chromium } from 'playwright';
import { mkdir } from 'node:fs/promises';
import { exerciseSketchTools } from './sketch-tools-browser.js';
import { exerciseSketchText } from './sketch-text-browser.js';
import { browserModes } from './browser-modes.js';
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || '/usr/bin/chromium', chromiumSandbox: true, headless: true, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
await mkdir('.cache', { recursive: true });
try {
  for (const mode of process.env.SKETCH_DEV_ONLY ? ['development'] : browserModes()) {
    const { createServer, preview } = await import('vite');
    const server = mode === 'development' ? await createServer({ optimizeDeps: { include: ['replicad', 'replicad-opencascadejs'] }, server: { host: '127.0.0.1', port: 0, hmr: false } }) : await preview({ preview: { host: '127.0.0.1', port: 0 } });
    if (mode === 'development') await server.listen();
    const page = await browser.newPage({ viewport: { width: 1400, height: 1000 } });
    const errors = []; page.on('pageerror', (e) => { errors.push(e.message); console.error('PAGE ERROR', e.stack); });
    try {
      await page.goto(`http://127.0.0.1:${server.httpServer.address().port}`); await page.waitForSelector('#status[data-state="ready"]', { timeout: 60000 });
      await exerciseSketchTools(page, mode);
      await exerciseSketchText(page, mode);
      if (errors.length) throw new Error(errors.join('\n'));
    } catch (e) {
      console.error('STATE', await page.locator('#status').innerText()); console.error('DRAFT', await page.locator('#viewport').getAttribute('data-sketch-draft'));
      await page.screenshot({ path: `.cache/${mode}-sketch-tools-failure.png` }); throw e;
    } finally { await page.close(); await server.close(); }
  }
} finally { await browser.close(); }
