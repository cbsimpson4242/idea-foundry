import { chromium } from 'playwright';
import { mkdir } from 'node:fs/promises';
import { exerciseCutBeside, exerciseCutInto } from './cut-bodies-browser.js';
import { browserModes } from './browser-modes.js';

// npm run test:browser:cut-bodies — a Cylinder Cut with Height -20 on the downward underside of a plate in an assembly of
// several bodies: the pocket is cut while unsound bodies the cut only touches are left alone, and a Cut that reaches into an
// unsound body is refused naming that body, with real pointer input, in the development server and the production build
// (BROWSER_MODES chooses). Screenshots land in .cache/evidence/cut-bodies/. CUT_ONLY=exerciseCutInto runs only the named exercises.
const all = { exerciseCutBeside, exerciseCutInto };
const suites = Object.fromEntries(Object.entries(all).filter(([name]) => !process.env.CUT_ONLY || process.env.CUT_ONLY.split(',').includes(name)));
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || '/usr/bin/chromium', chromiumSandbox: true, headless: true, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
await mkdir('.cache', { recursive: true });
try {
  for (const mode of browserModes()) {
    const { createServer, preview } = await import('vite');
    const server = mode === 'development'
      ? await createServer({ optimizeDeps: { include: ['replicad', 'replicad-opencascadejs'] }, server: { host: '127.0.0.1', port: 0, hmr: false } })
      : await preview({ preview: { host: '127.0.0.1', port: 0 } });
    if (mode === 'development') await server.listen();
    try {
      for (const [name, exercise] of Object.entries(suites)) {
        const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
        const errors = [];
        page.on('pageerror', (error) => { errors.push(error.message); console.error('PAGE ERROR', error.stack); });
        page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()); });
        try {
          await page.goto(`http://127.0.0.1:${server.httpServer.address().port}`);
          await page.evaluate(() => { delete window.showSaveFilePicker; delete window.showOpenFilePicker; });
          await page.waitForSelector('#status[data-state="ready"]', { timeout: 120000 });
          await exercise(page, mode);
          if (errors.length) throw new Error(errors.join('\n'));
          console.log(`PASS ${mode} ${name}`);
        } catch (error) {
          console.error(`FAILED ${mode} ${name}:`, error.stack || error);
          try { console.error('STATUS', JSON.stringify(await page.locator('#status').evaluate((el) => ({ text: el.textContent, data: { ...el.dataset } }), { timeout: 5000 }))); } catch { /* the page is stuck */ }
          try { console.error('PANEL', await page.locator('#dimension-error').innerText({ timeout: 2000 })); } catch { /* no panel */ }
          await page.screenshot({ path: `.cache/cut-bodies-${mode}-${name}-failure.png`, timeout: 10000 }).catch(() => {});
          throw error;
        } finally {
          await page.close();
        }
      }
    } finally {
      if (mode === 'development') await server.close();
      else await new Promise((resolve, reject) => server.httpServer.close((error) => error ? reject(error) : resolve()));
    }
  }
} finally {
  await browser.close();
}
