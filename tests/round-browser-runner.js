import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { exerciseRound } from './round-browser.js';
import { exerciseRoundCylinder } from './round-cylinder-browser.js';
import { exercisePadFillet, padProjects } from './pad-browser.js';
import { exerciseRoundDrag, flangeProject } from './round-drag-browser.js';
import { exerciseRoundInside, insideProject } from './round-inside-browser.js';
import { browserModes } from './browser-modes.js';

// Fillet / chamfer with two handles, against the real kernel in a headless browser: the development server,
// then the built app (`npm run build` first). ROUND_BROWSER_DEV_ONLY=1 skips the production pass.
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH || '/usr/bin/chromium',
  chromiumSandbox: true,
  headless: true,
  args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
});
const pads = await padProjects();
const flange = await flangeProject();
const inside = await insideProject();
try {
  for (const mode of process.env.ROUND_BROWSER_DEV_ONLY ? ['development'] : browserModes()) {
    const { createServer, preview } = await import('vite');
    const server = mode === 'development'
      ? await createServer({ optimizeDeps: { include: ['replicad', 'replicad-opencascadejs'] }, server: { host: '127.0.0.1', port: 0, hmr: false } })
      : await preview({ preview: { host: '127.0.0.1', port: 0 } });
    if (mode === 'development') await server.listen();
    try {
      for (const [name, exercise, summary] of [
        ['box', exerciseRound, 'two handles (A, B) on an edge; B follows A until dragged on its own; unequal sizes make an elliptical fillet or a chamfer at another angle with the exact kernel volume; Fillet / Chamfer switching, typed sizes, refusal that stays retryable, Enter makes one round feature, the face or timeline tile reopens both handles, Esc discards, one-step Undo/Redo, equal sizes save a plain round, several edges and the F key; a new fillet or chamfer starts at 1 mm whatever size is remembered (0.6 mm beside a 1.5 mm wall) and its first drag moves do not jump'],
        ['cylinder', exerciseRoundCylinder, 'cylinder top rim filleted with two dragged sizes (elliptical, exact volume, blend and flat top outlined) and its bottom rim chamfered with two distances; Undo/Redo'],
        ['flange', (page) => exerciseRoundDrag(page, flange), 'zoomed out on a 300 mm flange, the counterbore rim\'s handles start at 1 mm and add at most 1 mm per 8 px (a 15 px drag gives 2 mm, not ~55); dragging A or B back past the edge switches to Chamfer (Equal Distance, or Two Distances keeping the other size) and forward to Fillet, the panel following live; OK is one Undo step, Esc drops the switch'],
        ['inside', (page) => exerciseRoundInside(page, inside), 'L block opened from a project file: the one-radius fillet on its inside edge re-edited to Radius A 2 and Radius B 3 previews and commits the exact elliptical fill (not refused); one Undo step'],
        ['pads', (page) => exercisePadFillet(page, pads), 'body on four filleted foot pads opened from a project file: the two pad edges re-edited from 1.2 to 2.3 mm (blend runs onto the rim, exact volume), committed, Undo/Redo, an impossible size refused and retried'],
      ]) {
        const page = await browser.newPage({ viewport: { width: 1200, height: 800 } });
        const errors = [];
        page.on('pageerror', (error) => { errors.push(error.message); console.error('PAGE ERROR', error.stack); });
        page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()); });
        try {
          await page.goto(`http://127.0.0.1:${server.httpServer.address().port}`);
          await page.waitForSelector('#status[data-state="ready"]', { timeout: 60000 });
          await exercise(page);
          assert.deepEqual(errors, []);
          console.log(`PASS ${mode} (${name}): ${summary}`);
        } catch (error) {
          console.error('STATE', await page.locator('#status').textContent());
          console.error('DETAIL', await page.locator('#status').evaluate((element) => ({ ...element.dataset })));
          await page.screenshot({ path: `.cache/round-${mode}-${name}-failure.png` }).catch(() => {});
          throw error;
        } finally {
          await page.close();
        }
      }
    } finally {
      await server.close();
    }
  }
} finally {
  await browser.close();
  await inside.cleanup();
}
