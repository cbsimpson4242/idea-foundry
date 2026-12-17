import { chromium } from 'playwright';
import { mkdir } from 'node:fs/promises';
import { exerciseRibbonMore, exerciseRibbonNarrow, exerciseRibbonShort, exerciseRibbonWide } from './ribbon-browser.js';
import { browserModes } from './browser-modes.js';

// Ribbon popups and wheel scrolling, in the development server and (unless RIBBON_DEV_ONLY is set) the production build.
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || '/usr/bin/chromium', chromiumSandbox: true, headless: true, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
await mkdir('.cache', { recursive: true });
try {
  for (const mode of process.env.RIBBON_DEV_ONLY ? ['development'] : browserModes()) {
    const { createServer, preview } = await import('vite');
    const server = mode === 'development'
      ? await createServer({ optimizeDeps: { include: ['replicad', 'replicad-opencascadejs'] }, server: { host: '127.0.0.1', port: 0, hmr: false } })
      : await preview({ preview: { host: '127.0.0.1', port: 0 } });
    if (mode === 'development') await server.listen();
    const page = await browser.newPage({ viewport: { width: 1200, height: 1030 } });
    const errors = [];
    page.on('pageerror', (error) => { errors.push(error.message); console.error('PAGE ERROR', error.stack); });
    page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()); });
    try {
      await page.goto(`http://127.0.0.1:${server.httpServer.address().port}`);
      await page.waitForSelector('#status[data-state="ready"]', { timeout: 60000 });
      await exerciseRibbonWide(page);
      await exerciseRibbonShort(page);
      await exerciseRibbonNarrow(page);
      await exerciseRibbonMore(page);
      if (errors.length) throw new Error(errors.join('\n'));
      console.log(`PASS ${mode}: ribbon popups float over the workspace; wheel scrolls the ribbon sideways; MORE lists off-screen groups by keyboard and follows resize and zoom`);
    } catch (error) {
      await page.screenshot({ path: `.cache/ribbon-${mode}-failure.png` }).catch(() => {});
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
