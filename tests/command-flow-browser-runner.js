import { chromium } from 'playwright';
import { mkdir } from 'node:fs/promises';
import { exerciseBlockedPanels, exerciseCommandFlow } from './command-flow-browser.js';
import { browserModes } from './browser-modes.js';

// Command flow (accept the open command, blocked reasons, Delete, Repeat, the radial's OK, the Browser body menu), in the development
// server and the production build (BROWSER_MODES chooses). Screenshots of each state land in .cache/command-flow-<mode>-<name>.png.
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || '/usr/bin/chromium', chromiumSandbox: true, headless: true, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
await mkdir('.cache', { recursive: true });
try {
  for (const mode of browserModes()) {
    const { createServer, preview } = await import('vite');
    const server = mode === 'development'
      ? await createServer({ optimizeDeps: { include: ['replicad', 'replicad-opencascadejs'] }, server: { host: '127.0.0.1', port: 0, hmr: false } })
      : await preview({ preview: { host: '127.0.0.1', port: 0 } });
    if (mode === 'development') await server.listen();
    const page = await browser.newPage({ viewport: { width: 1400, height: 1000 } });
    const errors = [];
    page.on('pageerror', (error) => { errors.push(error.message); console.error('PAGE ERROR', error.stack); });
    page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()); });
    try {
      await page.goto(`http://127.0.0.1:${server.httpServer.address().port}`);
      await page.waitForSelector('#status[data-state="ready"]', { timeout: 120000 });
      await exerciseCommandFlow(page, { shot: (name) => page.screenshot({ path: `.cache/command-flow-${mode}-${name}.png` }) });
      // A fresh page: with every command that opens on a plain box, a blocked command's reason shows in exactly one place.
      const fresh = await browser.newPage({ viewport: { width: 1400, height: 1000 } });
      fresh.on('pageerror', (error) => { errors.push(error.message); console.error('PAGE ERROR', error.stack); });
      try {
        await fresh.goto(`http://127.0.0.1:${server.httpServer.address().port}`);
        await fresh.waitForSelector('#status[data-state="ready"]', { timeout: 120000 });
        const places = await exerciseBlockedPanels(fresh);
        console.log(`PASS ${mode}: a blocked reason shows in exactly one place with every command open: ${places.join('; ')}`);
      } catch (error) {
        await fresh.screenshot({ path: `.cache/command-flow-${mode}-blocked-failure.png`, timeout: 10000 }).catch(() => {});
        throw error;
      } finally { await fresh.close(); }
      if (errors.length) throw new Error(errors.join('\n'));
      console.log(`PASS ${mode}: starting a command accepts the open one, blocked reasons (status, palette, tooltip), Delete on the selection, Repeat, the radial's OK and Cancel, the Browser body menu`);
    } catch (error) {
      console.error(`FAILED ${mode}:`, error.stack || error);
      try { console.error('STATE', await page.locator('#status').innerText({ timeout: 5000 })); } catch { /* the page is stuck */ }
      await page.screenshot({ path: `.cache/command-flow-${mode}-failure.png`, timeout: 10000 }).catch(() => {});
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
