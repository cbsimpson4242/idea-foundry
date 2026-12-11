// Extrude's participating bodies (Objects) in a real browser, against the development server and the production build (run
// `npm run build` first; BROWSER_MODES picks the modes). Screenshots go to the ignored .cache/ folder.
import { chromium } from 'playwright';
import { mkdir } from 'node:fs/promises';
import { exerciseExtrudeTargets } from './extrude-targets-browser.js';
import { browserModes } from './browser-modes.js';
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || '/usr/bin/chromium', chromiumSandbox: true, headless: true, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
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
    try {
      await page.goto(`http://127.0.0.1:${server.httpServer.address().port}`);
      await page.waitForSelector('#status[data-state="ready"]', { timeout: 90000 });
      await exerciseExtrudeTargets(page, mode);
      console.log(`PASS ${mode}: Extrude Objects (hidden body left alone, face body kept and drawn, Browser pick adds a hidden body, Undo/Redo, re-edit)`);
      if (errors.length) throw new Error(errors.join('\n'));
    } catch (error) {
      console.error('STATE', await page.locator('#status').innerText().catch(() => ''));
      console.error('HOOKS', await page.locator('#viewport').evaluate((element) => JSON.stringify({ targets: element.dataset.extrudeTargets, shown: element.dataset.shownBodies, selection: element.dataset.selection })).catch(() => ''));
      await page.screenshot({ path: `.cache/${mode}-extrude-targets-failure.png` }).catch(() => {});
      throw error;
    } finally { await page.close(); await server.close(); }
  }
} finally { await browser.close(); }
