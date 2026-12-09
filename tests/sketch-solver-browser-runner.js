// Browser coverage of the full sketch solver (constraints, Sketch Dimension, splines, Project) in development and production
// (vite preview: run `npm run build` first).
import { chromium } from 'playwright';
import { mkdir } from 'node:fs/promises';
import { exerciseSketchSolver } from './sketch-solver-browser.js';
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
      await exerciseSketchSolver(page, mode);
      if (errors.length) throw new Error(errors.join('\n'));
    } catch (e) {
      console.error('STATE', await page.locator('#status').innerText().catch(() => '')); console.error('ERROR', await page.locator('#sketch-error').innerText().catch(() => ''));
      console.error('TOOL', await page.locator('#viewport').getAttribute('data-sketch-tool').catch(() => ''), 'PICKS', await page.locator('#viewport').getAttribute('data-sketch-picks').catch(() => ''), 'NOTE', await page.locator('#sketch-note').innerText().catch(() => ''), 'PROMPT', await page.locator('#sketch-prompt').innerText().catch(() => ''));
      console.error('DRAFT', await page.locator('#viewport').getAttribute('data-sketch-draft').catch(() => ''));
      await page.screenshot({ path: `.cache/${mode}-sketch-solver-failure.png` }); throw e;
    } finally { await page.close(); await server.close(); }
  }
} finally { await browser.close(); }
