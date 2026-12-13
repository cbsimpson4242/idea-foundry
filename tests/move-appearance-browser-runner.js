// npm run test:browser:move-appearance — the completed Move/Copy, Align, Appearance and Physical Material with real pointer and
// keyboard input, in development and production (MOVE_APPEARANCE_DEV_ONLY=1 skips production; MOVE_APPEARANCE_ONLY=name,... runs
// some of them). The production pass serves dist/: run `npm run build` first.
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { chromium } from 'playwright';
import { createServer, preview } from 'vite';
import { exerciseAlign, exerciseAppearanceMaterial, exerciseCopyComponentsSketches, exerciseLegacyMoves, exerciseMoveTypes, exerciseNamedReferences } from './move-appearance-browser.js';
import { browserModes } from './browser-modes.js';

const suites = { exerciseMoveTypes, exerciseCopyComponentsSketches, exerciseAlign, exerciseNamedReferences, exerciseAppearanceMaterial, exerciseLegacyMoves };
const only = process.env.MOVE_APPEARANCE_ONLY ? process.env.MOVE_APPEARANCE_ONLY.split(',') : Object.keys(suites);
const modes = process.env.MOVE_APPEARANCE_DEV_ONLY ? ['development'] : browserModes();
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
          console.log(`PASS Move/Align/Appearance ${mode} ${name}`);
        } catch (error) {
          failed++;
          console.error(`FAIL Move/Align/Appearance ${mode} ${name}: ${error.stack}`);
          console.error('STATUS', await page.locator('#status').evaluate((el) => ({ text: el.textContent, data: { ...el.dataset } })).catch(() => null));
          await page.screenshot({ path: `.cache/move-appearance-${mode}-${name}-failure.png` }).catch(() => {});
        } finally { await page.close(); }
      }
    } finally { await server.close(); }
  }
} finally { await browser.close(); }
if (failed) { console.error(`${failed} Move/Align/Appearance check(s) failed`); process.exit(1); }
