// npm run test:browser:move-gizmo — the Move gizmo's colours, nearest-handle picking, faded end-on handles and drag guides
// (tests/move-gizmo-browser.js) with real pointer input, against the development server and the production build (run
// `npm run build` first; MOVE_GIZMO_DEV_ONLY=1 skips production). MOVE_GIZMO_SHOTS=<dir> saves screenshots (development only).
import { chromium } from 'playwright';
import { mkdir } from 'node:fs/promises';
import { exerciseHardViews, exerciseMoveGizmo, exercisePositionGizmo } from './move-gizmo-browser.js';
import { browserModes } from './browser-modes.js';

const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || '/usr/bin/chromium', chromiumSandbox: true, headless: true, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
await mkdir('.cache', { recursive: true });
try {
  for (const mode of process.env.MOVE_GIZMO_DEV_ONLY ? ['development'] : browserModes()) {
    const { createServer, preview } = await import('vite');
    const server = mode === 'development'
      ? await createServer({ optimizeDeps: { include: ['replicad', 'replicad-opencascadejs'] }, server: { host: '127.0.0.1', port: 0, hmr: false } })
      : await preview({ preview: { host: '127.0.0.1', port: 0 } });
    if (mode === 'development') await server.listen();
    try {
      for (const [name, exercise] of [['Move/Copy', exerciseMoveGizmo], ['the hard views', exerciseHardViews], ['positioning a new box', exercisePositionGizmo]]) {
        const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
        const errors = [];
        page.on('pageerror', (error) => { errors.push(error.message); console.error('PAGE ERROR', error.stack); });
        try {
          await page.goto(`http://127.0.0.1:${server.httpServer.address().port}`);
          await page.waitForSelector('#status[data-state="ready"]', { timeout: 90000 });
          await exercise(page, { shots: mode === 'development' ? process.env.MOVE_GIZMO_SHOTS || null : null });
          if (errors.length) throw new Error(errors.join('\n'));
          console.log(`PASS ${mode}: Move gizmo: ${name}`);
        } catch (error) {
          console.error('STATE', await page.locator('#status').evaluate((el) => ({ text: el.textContent, data: { ...el.dataset } })).catch(() => null));
          await page.screenshot({ path: `.cache/${mode}-move-gizmo-${name.replace(/\W+/g, '-')}-failure.png` }).catch(() => {});
          throw error;
        } finally { await page.close(); }
      }
    } finally { await server.close(); }
  }
} finally { await browser.close(); }
