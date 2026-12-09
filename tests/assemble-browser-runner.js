// npm run test:browser:assemble — the Assemble group (New Component, Joint, As-built Joint, Joint Origin, Rigid Group, Drive Joints,
// Joint Limits, dragging, Ground) with real pointer and keyboard input, in development and production (ASSEMBLE_DEV_ONLY=1 skips
// production; ASSEMBLE_ONLY=name,... runs some of them). The production pass serves dist/: run `npm run build` first.
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { chromium } from 'playwright';
import { createServer, preview } from 'vite';
import { exerciseHinge, exerciseRail } from './assemble-browser.js';
import { browserModes } from './browser-modes.js';

const suites = { exerciseHinge, exerciseRail };
const only = process.env.ASSEMBLE_ONLY ? process.env.ASSEMBLE_ONLY.split(',') : Object.keys(suites);
const modes = process.env.ASSEMBLE_DEV_ONLY ? ['development'] : browserModes();
await mkdir('.cache', { recursive: true });
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || '/usr/bin/chromium', chromiumSandbox: true, headless: true, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
let failed = 0;
try {
  for (const mode of modes) {
    const server = mode === 'development' ? await createServer({ optimizeDeps: { include: ['replicad', 'replicad-opencascadejs'] }, server: { host: '127.0.0.1', port: 0, hmr: false } }) : await preview({ preview: { host: '127.0.0.1', port: 0 } });
    if (mode === 'development') await server.listen();
    const url = `http://127.0.0.1:${server.httpServer.address().port}`;
    try {
      for (const name of only) {
        const page = await browser.newPage({ viewport: { width: 1400, height: 900 }, acceptDownloads: true });
        const errors = [];
        page.on('pageerror', (error) => { errors.push(error.message); console.error(error.stack); });
        try {
          await page.goto(url);
          await page.evaluate(() => { delete window.showSaveFilePicker; delete window.showOpenFilePicker; });
          await page.waitForSelector('#status[data-state="ready"]', { timeout: 60000 });
          await suites[name](page);
          assert.deepEqual(errors, []);
          console.log(`PASS Assemble ${mode} ${name}`);
        } catch (error) {
          failed++;
          console.error(`FAIL Assemble ${mode} ${name}: ${error.stack}`);
          console.error('STATUS', await page.locator('#status').evaluate((el) => ({ text: el.textContent, data: { ...el.dataset } })).catch(() => null));
          console.error('NOTE', await page.locator('#assemble-note').textContent().catch(() => null));
          await page.screenshot({ path: `.cache/assemble-${mode}-${name}-failure.png` }).catch(() => {});
        } finally { await page.close(); }
      }
    } finally { await server.close(); }
  }
} finally { await browser.close(); }
if (failed) { console.error(`${failed} Assemble check(s) failed`); process.exit(1); }
