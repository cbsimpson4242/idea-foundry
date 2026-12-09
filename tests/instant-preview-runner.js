// The instant preview in a real browser, against the development server and the production build (run `npm run build` first).
// Phase 1, Fillet / Chamfer (instant-preview-browser.js): the reported cylinder rim chamfer, a box edge fillet (refusal, fallback
// and OK mid-drag included) and the filleted, vented part. Phase 2 (instant-preview-commands-browser.js): Press Pull on a box and
// on the vented part, face Extrude Join / Cut / New Body, sketch profile Extrude Join and Cut, a new Box, and Shell.
// INSTANT_PREVIEW_DEV_ONLY skips the production pass; INSTANT_PREVIEW_ONLY=word[,word] runs the cases whose name contains a word;
// INSTANT_PREVIEW_SHOTS is where the screenshots go (default .cache/instant-preview).
import { chromium } from 'playwright';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { instantPreviewProjects } from './instant-preview-models.js';
import { exerciseBoxFillet, exerciseCylinderChamfer, exerciseVentedFillet } from './instant-preview-browser.js';
import { commandProjects } from './instant-preview-commands.js';
import { exerciseBox, exerciseFaceExtrude, exercisePressPull, exercisePressPullVented, exerciseProfileExtrude, exerciseShell } from './instant-preview-commands-browser.js';
import { browserModes } from './browser-modes.js';

const shots = process.env.INSTANT_PREVIEW_SHOTS || '.cache/instant-preview';
const parts = await instantPreviewProjects();
const commands = await commandProjects();
const only = process.env.INSTANT_PREVIEW_ONLY ? process.env.INSTANT_PREVIEW_ONLY.split(',') : null;
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || '/usr/bin/chromium', chromiumSandbox: true, headless: true, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
await mkdir('.cache', { recursive: true });
try {
  for (const mode of process.env.INSTANT_PREVIEW_DEV_ONLY ? ['development'] : browserModes()) {
    const { createServer, preview } = await import('vite');
    const server = mode === 'development'
      ? await createServer({ optimizeDeps: { include: ['replicad', 'replicad-opencascadejs'] }, server: { host: '127.0.0.1', port: 0, hmr: false } })
      : await preview({ preview: { host: '127.0.0.1', port: 0 } });
    if (mode === 'development') await server.listen();
    try {
      for (const [name, exercise, part] of [
        ['cylinder rim chamfer 16.4 × 17.7', exerciseCylinderChamfer, parts.cylinder],
        ['box edge fillet', exerciseBoxFillet, parts.box],
        ['filleted, vented part', exerciseVentedFillet, parts.vented],
        ['Press Pull of a box top', exercisePressPull, commands.box],
        ['Press Pull of the vented top', exercisePressPullVented, commands.vented],
        ['face Extrude Join, Cut and New Body', exerciseFaceExtrude, commands.box],
        ['sketch profile Extrude Join and Cut', exerciseProfileExtrude, commands.box],
        ['new Box, New Body and Cut', exerciseBox, commands.box],
        ['Shell of a box', exerciseShell, commands.box],
      ]) {
        if (only && !only.some((word) => name.includes(word))) continue;
        const page = await browser.newPage({ viewport: { width: 1400, height: 1000 } });
        const errors = [];
        page.on('pageerror', (error) => { errors.push(error.message); console.error('PAGE ERROR', error.stack); });
        page.on('console', (message) => { if (message.type() === 'error') console.error('CONSOLE', message.text()); });
        try {
          await page.goto(`http://127.0.0.1:${server.httpServer.address().port}/?timing`);
          await page.waitForSelector('#status[data-state="ready"]', { timeout: 120000 });
          const result = await exercise(page, part, join(shots, mode));
          if (errors.length) throw new Error(errors.join('\n'));
          const detail = result.draft ? `; ${JSON.stringify({ kind: result.draft.kind, size: result.draft.size, size2: result.draft.size2 })}` : result.note && result.changed !== null ? `; ${result.note}` : '';
          console.log(`PASS ${mode}: ${name} (${result.changed === null ? result.note : `proxy vs exact: ${(result.changed * 100).toFixed(2)}% of pixels differ`}${detail})`);
        } catch (error) {
          console.error('STATE', await page.locator('#status').innerText().catch(() => ''));
          console.error('DETAIL', JSON.stringify(await page.locator('#status').evaluate((element) => ({ ...element.dataset, features: undefined })).catch(() => ({}))));
          await page.screenshot({ path: `.cache/instant-preview-${mode}-${name.replace(/\W+/g, '-')}-failure.png` }).catch(() => {});
          throw error;
        } finally { await page.close(); }
      }
    } finally { await server.close(); }
  }
} finally { await browser.close(); }
