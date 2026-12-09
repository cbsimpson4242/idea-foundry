// Several-face Extrude in a real browser, against the development server and the production build (run `npm run build` first).
// Set EXTRUDE_MULTI_DEV_ONLY to skip the production pass. Screenshots go to the ignored .cache/ folder.
import { chromium } from 'playwright';
import { mkdir } from 'node:fs/promises';
import { exerciseMultiFaceExtrude } from './extrude-multi-face-browser.js';
import { browserModes } from './browser-modes.js';
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || '/usr/bin/chromium', chromiumSandbox: true, headless: true, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
await mkdir('.cache', { recursive: true });
try {
  for (const mode of process.env.EXTRUDE_MULTI_DEV_ONLY ? ['development'] : browserModes()) {
    const { createServer, preview } = await import('vite');
    const server = mode === 'development'
      ? await createServer({ optimizeDeps: { include: ['replicad', 'replicad-opencascadejs'] }, server: { host: '127.0.0.1', port: 0, hmr: false } })
      : await preview({ preview: { host: '127.0.0.1', port: 0 } });
    if (mode === 'development') await server.listen();
    const page = await browser.newPage({ viewport: { width: 1400, height: 1000 } });
    const errors = [];
    page.on('pageerror', (error) => { errors.push(error.message); console.error('PAGE ERROR', error.stack); });
    // Open Project goes through the file chooser (no File System Access picker), so a fixture file can be handed to it.
    await page.addInitScript(() => { delete window.showSaveFilePicker; delete window.showOpenFilePicker; });
    try {
      await page.goto(`http://127.0.0.1:${server.httpServer.address().port}`);
      await page.waitForSelector('#status[data-state="ready"]', { timeout: 90000 });
      await exerciseMultiFaceExtrude(page);
      console.log(`PASS ${mode}: several-face Extrude (Ctrl+click faces, in-command add/remove, first-face handover, last-face refusal, OK, Undo/Redo)`);
      if (errors.length) throw new Error(errors.join('\n'));
    } catch (error) {
      console.error('STATE', await page.locator('#status').innerText().catch(() => ''));
      console.error('OPTIONS', await page.locator('#extrude-panel').getAttribute('data-extrude-options').catch(() => ''));
      await page.screenshot({ path: `.cache/${mode}-extrude-multi-face-failure.png` }).catch(() => {});
      throw error;
    } finally { await page.close(); await server.close(); }
  }
} finally { await browser.close(); }
