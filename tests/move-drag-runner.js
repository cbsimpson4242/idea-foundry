// Move gizmo drags in a real browser, against the development server and the production build (run `npm run build` first): the
// drag view (move-drag-browser.js) and the whole Move/Copy tool (move-browser.js). Set MOVE_DRAG_DEV_ONLY to skip the production
// pass. Screenshots go to the ignored .cache/ folder.
import { chromium } from 'playwright';
import { mkdir } from 'node:fs/promises';
import { exerciseMoveDrag } from './move-drag-browser.js';
import { exerciseMoveTool } from './move-browser.js';
import { browserModes } from './browser-modes.js';
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || '/usr/bin/chromium', chromiumSandbox: true, headless: true, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
await mkdir('.cache', { recursive: true });
try {
  for (const mode of process.env.MOVE_DRAG_DEV_ONLY ? ['development'] : browserModes()) {
    const { createServer, preview } = await import('vite');
    const server = mode === 'development'
      ? await createServer({ optimizeDeps: { include: ['replicad', 'replicad-opencascadejs'] }, server: { host: '127.0.0.1', port: 0, hmr: false } })
      : await preview({ preview: { host: '127.0.0.1', port: 0 } });
    if (mode === 'development') await server.listen();
    for (const [name, exercise] of [['Move drag view', exerciseMoveDrag], ['Move/Copy tool', exerciseMoveTool]]) {
      const page = await browser.newPage({ viewport: { width: 1400, height: 1000 } });
      const errors = [];
      page.on('pageerror', (error) => { errors.push(error.message); console.error('PAGE ERROR', error.stack); });
      try {
        await page.goto(`http://127.0.0.1:${server.httpServer.address().port}`);
        await page.waitForSelector('#status[data-state="ready"]', { timeout: 90000 });
        await exercise(page);
        if (errors.length) throw new Error(errors.join('\n'));
        console.log(`PASS ${mode}: ${name}`);
      } catch (error) {
        console.error('STATE', await page.locator('#status').innerText().catch(() => ''));
        await page.screenshot({ path: `.cache/${mode}-${name.replace(/\W+/g, '-')}-failure.png` }).catch(() => {});
        throw error;
      } finally { await page.close(); }
    }
    await server.close();
  }
} finally { await browser.close(); }
