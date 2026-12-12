// npm run test:browser:modify-faces — Press Pull, Offset Face (and its limit on a hole wall), Draft, Scale, Split Face, Delete, Remove and the Fillet/Chamfer
// options with real pointer and keyboard actions, and the persistent names of Press Pull, Offset Face and Draft following an upstream
// edit (face-edit-naming-browser.js), in development and production (MODIFY_FACES_DEV_ONLY=1 skips production;
// MODIFY_FACES_ONLY=name,... runs some of them).
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { chromium } from 'playwright';
import { createServer, preview } from 'vite';
import { exerciseOffsetAndPressPull, exerciseOffsetHoleLimit, exerciseDraftScaleRemove, exerciseSplitFaceDelete, exerciseFilletChamferOptions, exerciseLegacyProject, exerciseMoveFace, exerciseMultiBodyFaces } from './modify-faces-browser.js';
import { exerciseFaceEditNaming, faceEditNamingProject } from './face-edit-naming-browser.js';
import { browserModes } from './browser-modes.js';

let namingProject = null;
const suites = { exerciseOffsetAndPressPull, exerciseOffsetHoleLimit, exerciseDraftScaleRemove, exerciseSplitFaceDelete, exerciseFilletChamferOptions, exerciseMoveFace, exerciseMultiBodyFaces, exerciseLegacyProject,
  exerciseFaceEditNaming: async (page) => exerciseFaceEditNaming(page, namingProject ??= await faceEditNamingProject()) };
const only = process.env.MODIFY_FACES_ONLY ? process.env.MODIFY_FACES_ONLY.split(',') : Object.keys(suites);
const modes = process.env.MODIFY_FACES_DEV_ONLY ? ['development'] : browserModes();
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
        const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
        const errors = [];
        page.on('pageerror', (error) => { errors.push(error.message); console.error(error.stack); });
        try {
          await page.goto(url);
          await page.evaluate(() => { delete window.showSaveFilePicker; delete window.showOpenFilePicker; });
          await page.waitForSelector('#status[data-state="ready"]', { timeout: 60000 });
          await suites[name](page);
          assert.deepEqual(errors, []);
          console.log(`PASS Modify faces ${mode} ${name}`);
        } catch (error) {
          failed++;
          console.error(`FAIL Modify faces ${mode} ${name}: ${error.stack}`);
          console.error('STATUS', await page.locator('#status').evaluate((el) => ({ text: el.textContent, data: { ...el.dataset } })).catch(() => null));
          await page.screenshot({ path: `.cache/modify-faces-${mode}-${name}-failure.png` }).catch(() => {});
        } finally { await page.close(); }
      }
    } finally { await server.close(); }
  }
} finally { await browser.close(); await namingProject?.cleanup(); }
if (failed) { console.error(`${failed} Modify faces check(s) failed`); process.exit(1); }
