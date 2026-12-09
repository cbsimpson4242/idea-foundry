import { chromium } from 'playwright';
import { existsSync } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import { exerciseAdaptiveSnap } from './adaptive-snap-browser.js';
import { browserModes } from './browser-modes.js';

// Zoom-adaptive handle snapping (src/drag-snap.js) on a Cylinder's diameter arrow, zoomed out and zoomed in, in dev and the
// production build. ADAPTIVE_SNAP_EVIDENCE=<dir> keeps a screenshot of each drag.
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
      const result = await exerciseAdaptiveSnap(page, mode, process.env.ADAPTIVE_SNAP_EVIDENCE || null);
      if (errors.length) throw new Error(errors.join('\n'));
      console.log(`PASS ${mode}: adaptive handle snapping`, JSON.stringify(result));
    } catch (error) {
      await page.screenshot({ path: `.cache/adaptive-snap-${mode}-failure.png` }).catch(() => {});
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
