import { chromium } from 'playwright';
import { mkdir } from 'node:fs/promises';
import { exerciseSketchSnaps } from './sketch-snap-browser.js';
import { exerciseSketchTangent } from './sketch-tangent-browser.js';
import { browserModes } from './browser-modes.js';

// Sketch object snaps (point, midpoint, intersection, quadrant) and tangent inference, in the development server and (unless RIBBON_DEV_ONLY is set) the production build.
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
      await exerciseSketchSnaps(page);
      if (errors.length) throw new Error(errors.join('\n'));
      console.log(`PASS ${mode}: sketch snaps: the marker names midpoints, intersections, quadrants and points; clicks land on them exactly; Alt bypasses`);
      await exerciseSketchTangent(page);
      if (errors.length) throw new Error(errors.join('\n'));
      console.log(`PASS ${mode}: tangent inference: line off an arc end, line onto a circle, 3-Point Arc off a line end; T before the click, exact, one Undo; Alt bypasses`);
    } catch (error) {
      await page.screenshot({ path: `.cache/sketch-snap-${mode}-failure.png` }).catch(() => {});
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
