import { chromium } from 'playwright';
import { mkdir } from 'node:fs/promises';
import { exerciseFeedback, exerciseMessagePlaces, exercisePanelReach } from './feedback-browser.js';
import { engineInitScript } from './engine-recovery-browser.js';
import { browserModes } from './browser-modes.js';

// Failures and progress where the user looks, remembered values, and reachable panels (tests/feedback-browser.js), in the development
// server and the production build (BROWSER_MODES chooses). Screenshots of each state land in .cache/feedback-<mode>-<name>.png.
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || '/usr/bin/chromium', chromiumSandbox: true, headless: true, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
await mkdir('.cache', { recursive: true });
try {
  for (const mode of browserModes()) {
    const { createServer, preview } = await import('vite');
    const server = mode === 'development'
      ? await createServer({ optimizeDeps: { include: ['replicad', 'replicad-opencascadejs'] }, server: { host: '127.0.0.1', port: 0, hmr: false } })
      : await preview({ preview: { host: '127.0.0.1', port: 0 } });
    if (mode === 'development') await server.listen();
    const url = `http://127.0.0.1:${server.httpServer.address().port}`;
    try {
      for (const [name, exercise, viewport, summary] of [
        ['feedback', exerciseFeedback, { width: 1400, height: 1000 }, 'Fillet and Shell failures in plain words inside their panels only, beside the field they concern (raw text kept), a blocked button\'s click says why (also "can\'t be applied"), the working state waits a moment before its spinner, Shell opens at the last committed values, also after a reload, while a new Fillet starts at 1 mm, grid and selection mode remembered'],
        ['places', exerciseMessagePlaces, { width: 1400, height: 1000 }, 'each failure in exactly one place, cleared at the right moment: an Extrude with no closed profile in its panel, a step broken by an upstream edit on the timeline and in one canvas notice (Edit opens it, Dismiss, Undo and Redo), a failed save in the notice, not a dialog'],
        ['reach', exercisePanelReach, { width: 1280, height: 720 }, 'OK and Cancel of the tallest Fillet and Hole panels stay on screen at 1280 × 720'],
      ]) {
        // Every exercise starts from a clean profile (its own context): the built-in defaults apply.
        const context = await browser.newContext({ viewport });
        const page = await context.newPage();
        await page.addInitScript(engineInitScript);
        const errors = [];
        page.on('pageerror', (error) => { errors.push(error.message); console.error('PAGE ERROR', error.stack); });
        page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()); });
        try {
          await page.goto(url);
          await page.waitForSelector('#status[data-state="ready"]', { timeout: 120000 });
          await exercise(page, {
            shot: (shotName) => page.screenshot({ path: `.cache/feedback-${mode}-${shotName}.png` }),
            reload: async () => { await page.reload(); await page.waitForSelector('#status[data-state="ready"]', { timeout: 120000 }); },
          });
          if (errors.length) throw new Error(errors.join('\n'));
          console.log(`PASS ${mode} (${name}): ${summary}`);
        } catch (error) {
          console.error(`FAILED ${mode} (${name}):`, error.stack || error);
          try { console.error('STATE', await page.locator('#status').innerText({ timeout: 5000 })); } catch { /* the page is stuck */ }
          await page.screenshot({ path: `.cache/feedback-${mode}-${name}-failure.png`, timeout: 10000 }).catch(() => {});
          throw error;
        } finally {
          await context.close();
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
