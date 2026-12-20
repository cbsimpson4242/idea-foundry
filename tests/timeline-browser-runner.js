import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { chromium } from 'playwright';
import { createServer, preview } from 'vite';
import { exerciseTimeline, exerciseTimelineDelete, exerciseTimelineReEdit } from './timeline-browser.js';
import { exerciseInspectTimelineAssets, exerciseInspectTimelineComponents, exerciseInspectTimelineEdits, exerciseInspectTimelineQueries, exerciseInspectTimelineRounds } from './inspect-timeline-browser.js';
import { exerciseTimelineKeyedRender } from './model-navigation-browser.js';
import { browserModes } from './browser-modes.js';

// The timeline itself, then the timeline together with Inspect (queries, components, assets, rounds). TIMELINE_ONLY=a,b selects exercises by name; TIMELINE_DEV_ONLY=1 skips production.
const EXERCISES = [exerciseTimeline, exerciseTimelineDelete, exerciseTimelineReEdit, exerciseTimelineKeyedRender, exerciseInspectTimelineQueries, exerciseInspectTimelineEdits, exerciseInspectTimelineComponents, exerciseInspectTimelineAssets, exerciseInspectTimelineRounds]
  .filter((exercise) => !process.env.TIMELINE_ONLY || process.env.TIMELINE_ONLY.split(',').includes(exercise.name));

await mkdir('.cache', { recursive: true });
const installedOrigin = process.env.IDEA_FOUNDRY_TEST_ORIGIN;
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || '/usr/bin/chromium', chromiumSandbox: true, headless: true, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
try {
  for (const mode of installedOrigin ? ['installed'] : process.env.TIMELINE_DEV_ONLY ? ['development'] : browserModes()) {
    const server = installedOrigin ? null : mode === 'development'
      ? await createServer({ optimizeDeps: { include: ['replicad', 'replicad-opencascadejs'] }, server: { host: '127.0.0.1', port: 0, hmr: false } })
      : await preview({ preview: { host: '127.0.0.1', port: 0 } });
    if (mode === 'development') await server.listen();
    const page = await browser.newPage({ viewport: { width: 1200, height: 800 } });
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()); });
    const origin = installedOrigin || `http://127.0.0.1:${server.httpServer.address().port}`;
    try {
      for (const exercise of EXERCISES) {
        await page.goto(origin);
        await page.waitForSelector('#status[data-state="ready"]', { timeout: 60000 });
        await exercise(page, mode);
        console.log(`PASS ${mode}: ${exercise.name}`);
      }
      assert.deepEqual(errors, []);
    } catch (error) {
      console.error('FAILURE STATE', await page.locator('#status').evaluate((node) => ({ ...node.dataset, text: node.textContent })), errors);
      await page.screenshot({ path: `.cache/timeline-${mode}-failure.png` });
      throw error;
    } finally { await page.close(); await server?.close(); }
  }
} finally { await browser.close(); }
