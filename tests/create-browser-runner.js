// Real-pointer Sphere / Torus / Coil / Pipe / Hole / Mirror suite, development then production (run `npm run build` first).
//   CREATE_ONLY=exerciseHole CREATE_DEV_ONLY=1 node tests/create-browser-runner.js
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { chromium } from 'playwright';
import { createServer, preview } from 'vite';
import { exerciseCoil, exerciseHole, exerciseHoleFromSketch, exerciseHolePreview, exerciseHoleCentreSnap, exerciseLegacy, exerciseMirror, exercisePipe, exerciseRibWeb, exerciseBoundaryFill, exerciseSphereTorus } from './create-browser.js';
import { browserModes } from './browser-modes.js';

const suites = { exerciseSphereTorus, exerciseCoil, exercisePipe, exerciseHole, exerciseHolePreview, exerciseHoleCentreSnap, exerciseHoleFromSketch, exerciseMirror, exerciseRibWeb, exerciseBoundaryFill, exerciseLegacy };
const only = process.env.CREATE_ONLY ? process.env.CREATE_ONLY.split(',') : Object.keys(suites);
const modes = process.env.CREATE_DEV_ONLY ? ['development'] : browserModes();
await mkdir('.cache', { recursive: true });
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || '/usr/bin/chromium', chromiumSandbox: true, headless: true, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
try {
  for (const mode of modes) {
    const server = mode === 'development' ? await createServer({ optimizeDeps: { include: ['replicad', 'replicad-opencascadejs'] }, server: { host: '127.0.0.1', port: 0, hmr: false } }) : await preview({ preview: { host: '127.0.0.1', port: 0 } });
    if (mode === 'development') await server.listen();
    const url = `http://127.0.0.1:${server.httpServer.address().port}`;
    try {
      for (const name of only) {
        const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
        const errors = [];
        page.on('pageerror', (error) => { errors.push(error.message); console.error(error.stack); });
        try {
          // Open Project uses a plain file chooser (no File System Access picker) so the test can hand it a file.
          await page.addInitScript(() => { delete window.showSaveFilePicker; delete window.showOpenFilePicker; });
          await page.goto(url);
          await page.waitForSelector('#status[data-state="ready"]', { timeout: 60000 });
          await suites[name](page);
          assert.deepEqual(errors, []);
          console.log(`PASS Create ${mode} ${name}`);
        } catch (error) {
          console.error('STATUS', await page.locator('#status').evaluate((el) => ({ text: el.textContent, data: { ...el.dataset } })).catch(() => null));
          console.error('CREATE', await page.locator('#create-panel').evaluate((el) => ({ hidden: el.hidden, state: el.dataset.createState, note: document.querySelector('#create-note').textContent, primitive: document.querySelector('#dimension-error').textContent })).catch(() => null));
          await page.screenshot({ path: `.cache/create-${mode}-${name}-failure.png` }).catch(() => {});
          throw error;
        } finally { await page.close(); }
      }
    } finally { await server.close(); }
  }
} finally { await browser.close(); }
