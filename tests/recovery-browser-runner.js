import { chromium } from 'playwright';
import { mkdir } from 'node:fs/promises';
import { exerciseRecovery } from './recovery-browser.js';
import { withoutPickers } from './project-browser.js';
import { browserModes } from './browser-modes.js';

// Recovery copies through the real page, in the development server and the production build. Set RECOVERY_DEV_ONLY to skip the build.
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || '/usr/bin/chromium', chromiumSandbox: true, headless: true, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
await mkdir('.cache', { recursive: true });
try {
  for (const mode of process.env.RECOVERY_DEV_ONLY ? ['development'] : browserModes()) {
    const { createServer, preview } = await import('vite');
    const server = mode === 'development'
      ? await createServer({ optimizeDeps: { include: ['replicad', 'replicad-opencascadejs'] }, server: { host: '127.0.0.1', port: 0, hmr: false } })
      : await preview({ preview: { host: '127.0.0.1', port: 0 } });
    if (mode === 'development') await server.listen();
    const origin = `http://127.0.0.1:${server.httpServer.address().port}`;
    // One browser context: its pages share IndexedDB, as tabs of one browser profile do.
    const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, acceptDownloads: true });
    const errors = [];
    context.on('page', (page) => {
      page.on('pageerror', (error) => { errors.push(error.message); console.error('PAGE ERROR', error.stack); });
      page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()); });
    });
    await context.addInitScript(withoutPickers);
    const page = await context.newPage();
    try {
      await page.goto(origin);
      await page.waitForSelector('#status[data-state="ready"]', { timeout: 90000 });
      await exerciseRecovery(context, page);
      if (errors.length) throw new Error(errors.join('\n'));
      console.log(`PASS ${mode}: recovery copies (offer after reload, Recover leaves the project unsaved, Discard, saved project, open sketch, live tab, several copies)`);
    } catch (error) {
      await page.screenshot({ path: `.cache/recovery-${mode}-failure.png` }).catch(() => {});
      console.error('STATUS', await page.locator('#status').evaluate((s) => JSON.stringify({ text: s.textContent, ...s.dataset })).catch(() => 'unavailable'));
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
