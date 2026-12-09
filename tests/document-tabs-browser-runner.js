import { chromium } from 'playwright';
import { mkdir } from 'node:fs/promises';
import { exerciseDocumentTabs, tabsInitScript } from './document-tabs-browser.js';
import { browserModes } from './browser-modes.js';

// Document tabs: several projects open at once, switching without rebuilding, closing, reordering and Ctrl+R bringing every tab back,
// in the modes BROWSER_MODES chooses (the production build by default). The page is opened with ?timing, so the suite can count the
// kernel's evaluations across a switch. The production pass leaves .cache/evidence/document-tabs/three-tabs.png.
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
    await context.addInitScript(tabsInitScript);
    const page = await context.newPage();
    const errors = [];
    // Every dialog is recorded (the suite asserts which ones appeared) and accepted, so a "leave page?" question lets the reload go on.
    const dialogs = [];
    page.on('dialog', (dialog) => { dialogs.push({ type: dialog.type(), message: dialog.message() }); void dialog.accept().catch(() => {}); });
    page.on('pageerror', (error) => { errors.push(error.message); console.error('PAGE ERROR', error.stack); });
    page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()); });
    try {
      await page.goto(`http://127.0.0.1:${server.httpServer.address().port}/?timing`);
      await page.waitForSelector('#status[data-state="ready"]', { timeout: 120000 });
      await exerciseDocumentTabs(page, { mode, dialogs });
      if (errors.length) throw new Error(errors.join('\n'));
    } catch (error) {
      console.error(`FAILED ${mode}:`, error.stack || error);
      try { console.error('STATUS', await page.locator('#status').evaluate((s) => JSON.stringify({ text: s.textContent, ...s.dataset }), { timeout: 5000 })); } catch { /* the page is stuck */ }
      try { console.error('TABS', await page.evaluate(() => [...document.querySelectorAll('#doc-tabs .doc-tab')].map((tab) => `${tab.dataset.doc}:${tab.textContent}:${tab.getAttribute('aria-selected')}:${tab.dataset.busy}:${tab.dataset.engine}`).join(' | '))); } catch { /* the page is stuck */ }
      console.error('DIALOGS', JSON.stringify(dialogs));
      await page.screenshot({ path: `.cache/document-tabs-${mode}-failure.png`, timeout: 10000 }).catch(() => {});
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
