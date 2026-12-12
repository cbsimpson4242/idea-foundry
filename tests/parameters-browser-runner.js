// npm run test:browser:parameters — Change Parameters and expressions in the dimension fields with real pointer and keyboard input,
// in development and production (PARAMETERS_DEV_ONLY=1 skips production). The production pass serves dist/: run `npm run build` first.
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { chromium } from 'playwright';
import { createServer, preview } from 'vite';
import { exerciseParameters, measureTyping } from './parameters-browser.js';
import { browserModes } from './browser-modes.js';

const modes = process.env.PARAMETERS_DEV_ONLY ? ['development'] : browserModes();
await mkdir('.cache', { recursive: true });
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || '/usr/bin/chromium', chromiumSandbox: true, headless: true, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
let failed = 0;
try {
  for (const mode of modes) {
    const server = mode === 'development' ? await createServer({ optimizeDeps: { include: ['replicad', 'replicad-opencascadejs'] }, server: { host: '127.0.0.1', port: 0, hmr: false } }) : await preview({ preview: { host: '127.0.0.1', port: 0 } });
    if (mode === 'development') await server.listen();
    const url = `http://127.0.0.1:${server.httpServer.address().port}`;
    const page = await browser.newPage({ viewport: { width: 1400, height: 900 }, acceptDownloads: true });
    // Holds the next reply of a modeling worker that carries a mesh (window.__holdNext / __held), so a test can act while a change is
    // still being built, as engine-recovery-browser.js does.
    await page.addInitScript(() => {
      const Native = window.Worker;
      window.Worker = class extends Native {
        constructor(...args) {
          super(...args);
          this.addEventListener('message', (event) => {
            if (window.__holdNext && event.data && typeof event.data === 'object' && 'mesh' in event.data) {
              event.stopImmediatePropagation();
              window.__holdNext = false;
              window.__held = { worker: this, data: event.data };
            }
          });
        }
      };
    });
    const errors = [];
    page.on('pageerror', (error) => { errors.push(error.message); console.error(error.stack); });
    try {
      await page.goto(url);
      await page.evaluate(() => { delete window.showSaveFilePicker; delete window.showOpenFilePicker; });
      await page.waitForSelector('#status[data-state="ready"]', { timeout: 60000 });
      const started = Date.now();
      await exerciseParameters(page);
      assert.deepEqual(errors, []);
      console.log(`PASS Parameters ${mode} (${Math.round((Date.now() - started) / 1000)} s)`);
      const typing = await measureTyping(page);
      assert.deepEqual(errors, []);
      const ms = ({ best, median, worst }) => `best ${best.toFixed(1)} / median ${median.toFixed(1)} / worst ${worst.toFixed(1)} ms`;
      console.log(`PERF Parameters ${mode} one keystroke, 200 features: without parameters ${ms(typing.plain)}; with 30 parameters and 50 driven features ${ms(typing.driven)}`);
      // The preview a keystroke starts already costs what it costs for 200 features; parameters may add at most a quarter to it. The best
      // of 80 keystrokes is compared: on a shared, loaded machine the median moves by more than the difference being measured.
      assert.ok(typing.driven.best < typing.plain.best * 1.25 + 20, `parameters add ${(typing.driven.best - typing.plain.best).toFixed(1)} ms to a keystroke`);
      console.log(`PASS Parameters ${mode} typing performance`);
    } catch (error) {
      failed++;
      console.error(`FAIL Parameters ${mode}: ${error.stack}`);
      console.error('STATUS', await page.locator('#status').evaluate((el) => ({ text: el.textContent, data: { ...el.dataset } })).catch(() => null));
      console.error('NOTE', await page.locator('#parameters-note').textContent().catch(() => null));
      await page.screenshot({ path: `.cache/parameters-${mode}-failure.png` }).catch(() => {});
    } finally {
      await page.close();
      await server.close();
    }
  }
} finally { await browser.close(); }
if (failed) { console.error(`${failed} Parameters check(s) failed`); process.exit(1); }
