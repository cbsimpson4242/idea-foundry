import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { exerciseRound } from './round-browser.js';
import { exerciseRoundCylinder } from './round-cylinder-browser.js';
import { exerciseRoundParity } from './round-parity-browser.js';
import { exercisePadFillet, padProjects } from './pad-browser.js';
import { exerciseRoundDrag, flangeProject } from './round-drag-browser.js';
import { exerciseRoundInside, insideProject } from './round-inside-browser.js';
import { exerciseRoundTwoRadius, twoRadiusProjects } from './round-two-radius-browser.js';
import { exerciseRoundReach, reachProject } from './round-reach-browser.js';
import { exerciseRoundNaming, namingProject } from './round-naming-browser.js';
import { exerciseFaceNaming, faceNamingProject } from './face-naming-browser.js';
import { browserModes } from './browser-modes.js';

// Fillet / chamfer with its handles, against the real kernel in a headless browser: the development server,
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
const twoRadius = await twoRadiusProjects();
const reach = await reachProject();
const naming = await namingProject();
const faceNaming = await faceNamingProject();
try {
  for (const mode of process.env.ROUND_BROWSER_DEV_ONLY ? ['development'] : browserModes()) {
    const { createServer, preview } = await import('vite');
    const server = mode === 'development'
      ? await createServer({ optimizeDeps: { include: ['replicad', 'replicad-opencascadejs'] }, server: { host: '127.0.0.1', port: 0, hmr: false } })
      : await preview({ preview: { host: '127.0.0.1', port: 0 } });
    if (mode === 'development') await server.listen();
    try {
      for (const [name, exercise, summary] of [
        ['box', exerciseRound, 'one handle on the bisector of an edge makes an equal fillet; a second size brings handles A and B; unequal sizes make an elliptical fillet or a chamfer at another angle with the exact kernel volume; Fillet / Chamfer switching, typed sizes, refusal that stays retryable, Enter makes one round feature, the face or timeline tile reopens both handles, Esc discards, one-step Undo/Redo, equal sizes save a plain round, several edges and the F key; a new fillet or chamfer opened with F starts at 1 mm whatever size is remembered (0.6 mm beside a 1.5 mm wall) and its first drag moves do not jump'],
        ['cylinder', exerciseRoundCylinder, 'cylinder top rim filleted with its one handle, then handle B (elliptical, exact volume, blend and flat top outlined) and its bottom rim chamfered with two distances; Undo/Redo'],
        ['flange', (page) => exerciseRoundDrag(page, flange), 'zoomed out on a 300 mm flange, the counterbore rim\'s one handle follows the pointer 1:1 in 0.1 mm (Ctrl whole mm, Alt free) and stays under it; back past the edge an Equal Distance chamfer; too large for the 12 mm wall it holds at the largest size that fits with no error (a tenth more, typed, is refused); a second size brings A and B, OK, Undo, timeline re-edit; the inside floor rim draws its instant preview'],
        ['parity', exerciseRoundParity, 'as in Plasticity: an edge click starts Fillet (panel and handle at the point clicked, nothing in the timeline); Measure still takes the edge; Ctrl+click extends it; Esc puts it away keeping the selection, a second Esc clears; D and C make the size follow the pointer with no button until a click (which selects nothing), a digit types it; A turns the chamfer angle; T toggles tangent edges; a typed minus is a chamfer and the field keeps it as typed; a right drag opens the radial menu, a right click accepts (one Undo step); a double-click still takes a tangent chain and the Fillet covers it; Auto Fillet off is as before'],
        ['inside', (page) => exerciseRoundInside(page, inside), 'L block opened from a project file: the one-radius fillet on its inside edge re-edited to Radius A 2 and Radius B 3 previews and commits the exact elliptical fill (not refused); one Undo step'],
        ['two-radius', (page) => exerciseRoundTwoRadius(page, twoRadius), 'a fresh Fillet (edge click, then F) takes two radii on a straight outside edge, a straight inside edge and a circular inside edge (84 x 45 mm where an equal 84 mm round does not fit): Radius B typed first keeps A, the canvas size box Tabs from A to B on its own handle, the B handle drags B alone; OK saves the two-size fillet (a dragged B once the drag has settled; a typed B with OK in the same task); a B too large says so and the largest that fits (20 mm), and stays editable'],
        ['reach', (page) => exerciseRoundReach(page, reach), '12 x 12 x 60 bar: the top end edge dragged into a 15 mm chamfer, past the 12 mm end face OpenCascade\'s builder stops at, previews and commits one body of the exact volume; fillets on both long edges of the 12 mm side face dragged far out hold at 6 mm, the full round, called the largest that fits, and commit one body of the exact volume'],
        ['naming', (page) => exerciseRoundNaming(page, naming), 'cylinder hub with a box rib opened from a project file: a fillet on a rib edge, a chamfer where the rib meets the cylinder and a fillet on the cylinder rim, picked with clicks, store their edges\' face names; the rib made longer and, after Undo/Redo, timeline rollback and Save then Open, the cylinder made wider: no round fails and the model is the kernel\'s for the same recipe'],
        ['face-naming', (page) => exerciseFaceNaming(page, faceNaming), 'plate with a boss sketched on its top opened from a project file: its front face clicked and pushed out with Extrude stores the face\'s name; the plate\'s Extrude made taller from its tile: the boss and the pushed face follow their faces with the kernel\'s volume, the stored references are brought up to date, Undo puts them back'],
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
  await twoRadius.cleanup();
  await reach.cleanup();
  await naming.cleanup();
  await faceNaming.cleanup();
}
