import { chromium } from 'playwright';
import { mkdir } from 'node:fs/promises';
import { exerciseKeyboardSafety } from './keyboard-safety-browser.js';
import { browserModes } from './browser-modes.js';

// Keyboard safety (stray Esc and Enter), in the development server and (unless KEYS_DEV_ONLY is set) the production build.
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || '/usr/bin/chromium', chromiumSandbox: true, headless: true, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
await mkdir('.cache', { recursive: true });
try {
  for (const mode of process.env.KEYS_DEV_ONLY ? ['development'] : browserModes()) {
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
      await page.waitForSelector('#status[data-state="ready"]', { timeout: 60000 });
      await exerciseKeyboardSafety(page, mode);
      if (errors.length) throw new Error(errors.join('\n'));
    } catch (error) {
      console.error(`FAILED ${mode}:`, error.stack || error);
      try { console.error('STATE', await page.locator('#status').innerText({ timeout: 5000 }), 'FOCUS', await page.evaluate(() => document.activeElement?.outerHTML?.slice(0, 200))); } catch { /* the page is stuck */ }
      await page.screenshot({ path: `.cache/${mode}-keyboard-safety-failure.png`, timeout: 10000 }).catch(() => {});
      throw error;
    } finally { await page.close(); await server.close(); }
  }
} finally { await browser.close(); }
