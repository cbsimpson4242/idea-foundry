import { chromium } from 'playwright';
import { mkdir } from 'node:fs/promises';
import { exerciseReload, reloadInitScript } from './reload-browser.js';
import { browserModes } from './browser-modes.js';

// Ctrl+R / F5 reload the page at once and bring the unsaved work back, in the development server and the production build
// (BROWSER_MODES chooses). Screenshots of the production pass, before and after Ctrl+R, land in .cache/evidence/reload/.
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || '/usr/bin/chromium', chromiumSandbox: true, headless: true, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
await mkdir('.cache', { recursive: true });
try {
  for (const mode of browserModes()) {
    const { createServer, preview } = await import('vite');
    const server = mode === 'development'
      ? await createServer({ optimizeDeps: { include: ['replicad', 'replicad-opencascadejs'] }, server: { host: '127.0.0.1', port: 0, hmr: false } })
      : await preview({ preview: { host: '127.0.0.1', port: 0 } });
    if (mode === 'development') await server.listen();
    // A fresh context per mode: its own IndexedDB and sessionStorage, as a fresh browser profile.
    const context = await browser.newContext({ viewport: { width: 1400, height: 1000 } });
    await context.addInitScript(reloadInitScript);
    const page = await context.newPage();
    const errors = [];
    // Every dialog is recorded (the suite asserts which ones appeared) and accepted, so a "leave page?" question lets the reload go on.
    const dialogs = [];
    page.on('dialog', (dialog) => { dialogs.push({ type: dialog.type(), message: dialog.message() }); void dialog.accept().catch(() => {}); });
    page.on('pageerror', (error) => { errors.push(error.message); console.error('PAGE ERROR', error.stack); });
    page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()); });
    try {
      await page.goto(`http://127.0.0.1:${server.httpServer.address().port}`);
      await page.waitForSelector('#status[data-state="ready"]', { timeout: 120000 });
      await exerciseReload(context, page, { mode, dialogs });
      if (errors.length) throw new Error(errors.join('\n'));
      console.log(`PASS ${mode}: Ctrl+R / F5 reload at once and bring the work back (F5, a text field, a second press, an open sketch); a plain reload offers it; a copy that cannot be written falls back to the browser's question`);
    } catch (error) {
      console.error(`FAILED ${mode}:`, error.stack || error);
      try { console.error('STATUS', await page.locator('#status').evaluate((s) => JSON.stringify({ text: s.textContent, ...s.dataset }), { timeout: 5000 })); } catch { /* the page is stuck */ }
      console.error('DIALOGS', JSON.stringify(dialogs));
      await page.screenshot({ path: `.cache/reload-${mode}-failure.png`, timeout: 10000 }).catch(() => {});
      throw error;
    } finally {
      await context.close();
      if (mode === 'development') await server.close();
      else await new Promise((resolve, reject) => server.httpServer.close((error) => error ? reject(error) : resolve()));
    }
  }
} finally {
  await browser.close();
}
