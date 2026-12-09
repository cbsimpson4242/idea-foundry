import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { chromium } from 'playwright';
import { assertOverlayLayout, boxOf, exerciseBoxTool } from './box-tool-browser.js';
import { exerciseCylinder, exerciseMultiplePrimitives } from './primitives-browser.js';
import { exerciseMoveTool } from './move-browser.js';
import { exerciseConstructionCombine } from './construction-combine-browser.js';
import { exerciseCombine } from './combine-browser.js';
import { exerciseCombineEdgeCases } from './combine-edge-cases-browser.js';
import { exercisePositionDuringCreation } from './position-browser.js';
import { checkMouseNavigation } from './navigation-browser.js';
import { checkEmptyReferences, checkViewReferences } from './references-browser.js';
import { createScreenshotAssertions } from './screenshot-assertions.js';
import { browserModes } from './browser-modes.js';
const screenshots = createScreenshotAssertions({ artifactDirectory: '.cache/screenshot-failures' });

// Each part after a reload checks the built-in defaults (a 25 mm box height, the grid shown): the values the previous part
// committed are remembered across reloads (remembered.js), so they are cleared first, as in a clean browser profile.
async function reloadWithDefaults(page) {
  await page.evaluate(() => { localStorage.removeItem('idea-foundry.last-values'); localStorage.removeItem('idea-foundry.view-preferences'); });
  await page.reload();
}

// Smoke keeps what no other suite runs: the shell and layout assertions, the Box tool walk-through, navigation and
// references, the compact layout, reload, several primitives, the cylinder, positioning during creation, Move/Copy
// (move-drag runs it too, but in a 1400 x 1000 window), Combine and its edge cases, construction-supported Combine and
// the missing-WASM start. These exercises left smoke because a dedicated gate suite runs the same function on a fresh
// page with the same arguments (each of those runners also fails on console errors):
//   exerciseFaceCenterPlacement                → face-center (tests/face-center-runner.js)
//   exerciseFaceSelection, exerciseExtrude,
//   exerciseFaceEdit                           → face-edit-regression (tests/face-edit-regression-browser-runner.js)
//   exerciseRound                              → round (tests/round-browser-runner.js)
//   exerciseInspect, exerciseInspectSketches   → inspect (tests/inspect-browser-runner.js), in the same order
//   exerciseSolidAnalysis                      → analysis (tests/solid-analysis-browser-runner.js)
//   exerciseSurfaceAnalysis                    → surface (tests/surface-browser-runner.js)
//   exerciseManufacturingAnalysis              → manufacturing (tests/manufacturing-browser-runner.js)
//   exerciseOrthographicViews                  → ortho-views (tests/ortho-views-run.js)
//   exerciseConstruction                       → construction (tests/construction-run.js)
//   exerciseTimeline, exerciseTimelineDelete   → timeline (tests/timeline-browser-runner.js)
// Against an installed release (IDEA_FOUNDRY_TEST_ORIGIN), also run the face-center and timeline runners, which
// accept that origin too.

// Point the same interaction checks at an installed static release when supplied.
const installedOrigin = process.env.IDEA_FOUNDRY_TEST_ORIGIN;

// Own and close every server/tab/browser in this foreground command.
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH || '/usr/bin/chromium',
  chromiumSandbox: true,
  headless: true,
  args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
});
await mkdir('.cache', { recursive: true });
try {
  for (const mode of installedOrigin ? ['installed'] : browserModes()) {
    let server;
    if (!installedOrigin) {
      const { createServer, preview } = await import('vite');
      server = mode === 'development'
        ? await createServer({ optimizeDeps: { include: ['replicad', 'replicad-opencascadejs'] }, server: { host: '127.0.0.1', port: 0, hmr: false } })
        : await preview({ preview: { host: '127.0.0.1', port: 0 } });
      if (mode === 'development') await server.listen();
    }
    const httpServer = server?.httpServer;
    const origin = installedOrigin || `http://127.0.0.1:${httpServer.address().port}`;
    const page = await browser.newPage({ viewport: { width: 1200, height: 800 } });
    const errors = [];
    // Synthetic timing gate: hold a REAL worker result to exercise in-flight Cancel.
    await page.addInitScript(() => {
      const NativeWorker = window.Worker;
      window.__workerCount = 0;
      window.Worker = class extends NativeWorker {
        constructor(...args) {
          super(...args);
          window.__workerCount++;
          this.addEventListener('message', (event) => {
            if (window.__holdNext && event.data.mesh) {
              event.stopImmediatePropagation();
              window.__holdNext = false;
              window.__held = { worker: this, data: event.data };
            }
          });
        }
      };
    });
    page.on('pageerror', (error) => errors.push(error.message));
    page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()); });
    try {
      await page.goto(origin);
      await page.waitForSelector('#status[data-state="ready"]', { timeout: 60000 });
      assert.equal(await page.locator('#box-form').count(), 0);
      assert.equal(await page.locator('canvas').getAttribute('data-triangles'), '0', 'new workspace starts empty instead of creating a preset box');
      assert.equal(await page.locator('.timeline-feature').count(), 0);
      assert.equal(await page.getByRole('button', { name: /^(OK|Cancel)$/ }).count(), 0, 'the Box panel exists only while the command runs');

      // Fusion-style shell: tabs, ribbon groups, Browser tree, canvas controls, timeline.
      assert.equal(await page.getByRole('button', { name: 'SOLID', exact: true }).getAttribute('aria-pressed'), 'true');
      assert.equal(await page.getByRole('button', { name: /^CREATE/ }).isVisible(), true);
      assert.equal(await page.getByRole('complementary', { name: 'Browser' }).isVisible(), true);
      assert.equal(await page.getByRole('button', { name: 'Extrude', exact: true }).isDisabled(), true, 'unavailable tools are listed but not executable');
      await page.getByRole('button', { name: /^CREATE/ }).click();
      assert.equal(await page.getByRole('menuitem', { name: 'Box', exact: true }).isEnabled(), true);
      assert.equal(await page.getByRole('menuitem', { name: 'Loft', exact: true }).isDisabled(), true);
      await page.keyboard.press('Escape');
      assert.equal(await page.locator('#create-menu').isVisible(), false);

      const emptyCanvas = await page.locator('canvas').screenshot();
      await checkEmptyReferences(page, emptyCanvas);
      await page.getByRole('button', { name: /^CREATE/ }).click();
      await page.getByRole('menuitem', { name: 'Box', exact: true }).click();
      await page.waitForFunction(() => document.querySelector('#status').dataset.tool === 'plane');
      await page.keyboard.press('Escape');

      const { accepted } = await exerciseBoxTool(page, emptyCanvas, screenshots);

      // Camera input and references with a live edit session on screen.
      await page.locator('.timeline-feature').first().dblclick();
      await page.waitForSelector('#box-panel:not([hidden])');
      await page.getByRole('button', { name: 'Fit view' }).click();
      await checkMouseNavigation(page, () => assertOverlayLayout(page), mode);
      await checkViewReferences(page, () => assertOverlayLayout(page), mode);
      await page.keyboard.press('Escape');
      await page.waitForFunction(() => document.querySelector('#status').dataset.editing === 'false');
      assert.deepEqual(boxOf(JSON.parse(await page.locator('#status').getAttribute('data-features'))[0]), accepted);

      // Compact layout: Browser collapses, labels and panel stay inside the canvas.
      await page.setViewportSize({ width: 420, height: 700 });
      await page.waitForFunction(() => document.querySelector('canvas').clientWidth === window.innerWidth);
      await page.locator('.timeline-feature').first().dblclick();
      await page.waitForSelector('#box-panel:not([hidden])');
      await assertOverlayLayout(page);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true);
      await page.screenshot({ path: `.cache/${mode}-compact.png` });
      await page.keyboard.press('Escape');
      await page.setViewportSize({ width: 1200, height: 800 });
      await page.waitForFunction(() => document.querySelector('canvas').clientWidth > 900);

      await page.screenshot({ path: `.cache/${mode}-box.png` });
      await reloadWithDefaults(page);
      await page.waitForSelector('#status[data-state="ready"]', { timeout: 60000 });
      assert.equal(await page.locator('canvas').getAttribute('data-triangles'), '0', 'session-only documents intentionally reset on reload');

      // Several bodies, faces as creation planes, Join/Cut and the cylinder.
      assert.equal(await page.getByRole('button', { name: 'Create Cylinder', exact: true }).isEnabled(), true);
      await exerciseMultiplePrimitives(page);
      await reloadWithDefaults(page);
      await page.waitForSelector('#status[data-state="ready"]', { timeout: 60000 });
      await exerciseCylinder(page);
      await reloadWithDefaults(page);
      await page.waitForSelector('#status[data-state="ready"]', { timeout: 60000 });
      await exercisePositionDuringCreation(page);
      console.log(`PASS ${mode}: repositioning a box and a cylinder during creation (translate gizmo arrows and plane handle, typed Position X/Y/Z, click-away, Esc discards, Enter commits one Undo step with no Move, timeline re-edit, XZ plane)`);
      await reloadWithDefaults(page);
      await page.waitForSelector('#status[data-state="ready"]', { timeout: 60000 });
      await exerciseMoveTool(page);
      console.log(`PASS ${mode}: Move/Copy on several bodies by real pointer (selection, gizmo arrows, plane handles, rotation arcs, Set Pivot, typed values, move types, Undo/Redo, timeline edit) and bodies placed on the faces of moved and tilted bodies`);
      await reloadWithDefaults(page);
      await page.waitForSelector('#status[data-state="ready"]', { timeout: 60000 });
      await exerciseCombine(page, true, mode);
      console.log(`PASS ${mode}: Modify > Combine of chosen bodies only (ribbon and Modify menu, canvas and Browser picks into the active Target/Tools field, removable tool chips, Join/Cut/Intersect and Keep Tools with real OCCT previews, refused joins that stay retryable, camera/Fit/click-away never commit, Esc/Cancel, Enter/OK as one Undo step, icon tile, timeline re-edit from the restored prefix with downstream repair states, compact layout)`);
      await exerciseCombineEdgeCases(page, mode);
      console.log(`PASS ${mode}: Combine picks original input bodies after preview and draws an all-consuming Cut as empty; Cancel and Undo/Redo restore the inputs`);
      await reloadWithDefaults(page);
      await page.waitForSelector('#status[data-state="ready"]', { timeout: 60000 });
      await exerciseConstructionCombine(page, mode);
      console.log(`PASS ${mode}: construction-supported Combine, mutual session guards, empty downstream Cut preview, Cancel and Undo/Redo`);
      assert.deepEqual(errors, [], 'no JavaScript or console errors');
      console.log(`PASS ${mode}: Fusion-style shell; Box command by real pointer (plane pick, corner, rectangle by click, drag and typing, height/corner arrows); Box panel OK/Cancel and Enter/Esc; one-step Undo/Redo; several bodies, boxes and cylinders on origin planes and on flat faces, Join/Cut, edit-follow, per-feature Undo; refusal/retry; stale worker replies; camera, ViewCube and references during editing; compact layout; reload; no browser errors`);

      await page.route('**/*.wasm*', (route) => route.abort());
      await reloadWithDefaults(page);
      await page.waitForSelector('#status[data-state="error"]', { timeout: 60000 });
      assert.equal(await page.locator('canvas').getAttribute('data-triangles'), '0');
      assert.equal(await page.getByRole('button', { name: 'Create Box', exact: true }).isDisabled(), true);
      assert.equal(await page.getByRole('button', { name: 'Fit view' }).isDisabled(), true);
      console.log(`PASS ${mode}: missing WASM shows a visible error, no fake box`);
    } finally {
      await page.close();
      if (server && mode === 'development') await server.close();
      else if (httpServer) await new Promise((resolve, reject) => httpServer.close((error) => error ? reject(error) : resolve()));
    }
  }
} finally {
  await browser.close();
}
