import { chromium } from 'playwright';
import { mkdir } from 'node:fs/promises';
import { exerciseAvailableView, exerciseCustomKeys, exerciseRadialInSketch, exerciseRadialMenu, exerciseSelectionModes, exerciseViewAndSelectCommands } from './command-access-browser.js';
import { browserModes } from './browser-modes.js';

// Custom keys, the available-now view, the radial menu and selection modes, in the development server and (unless RIBBON_DEV_ONLY is set) the production build.
// A screenshot of the open radial menu lands in .cache/ for a visual check.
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
      await exerciseSelectionModes(page);
      await exerciseAvailableView(page);
      await exerciseCustomKeys(page, { reload: async () => { await page.reload(); await ready(); } });
      await page.mouse.click(640, 520, { button: 'right' });
      await page.mouse.move(700, 440, { steps: 3 });
      await page.screenshot({ path: `.cache/command-access-${mode}-radial.png` });
      await page.keyboard.press('Escape');
      await exerciseRadialMenu(page);
      await exerciseRadialInSketch(page);
      await exerciseViewAndSelectCommands(page);
      if (errors.length) throw new Error(errors.join('\n'));
      console.log(`PASS ${mode}: custom keys, available-now view, radial menu (click, press-move-release, keys, pins, sketch), selection modes, numpad views and whole-body selection commands`);
    } catch (error) {
      await page.screenshot({ path: `.cache/command-access-${mode}-failure.png` }).catch(() => {});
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
