import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { chromium } from 'playwright';
import { createServer, preview } from 'vite';
import { exerciseCylinderCentreSnap, exerciseFaceCenterPlacement } from './face-center-browser.js';
import { browserModes } from './browser-modes.js';

await mkdir('.cache', { recursive: true });
const installedOrigin = process.env.IDEA_FOUNDRY_TEST_ORIGIN;
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || '/usr/bin/chromium', chromiumSandbox: true, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
try {
  for (const mode of installedOrigin ? ['installed'] : browserModes()) {
    const server = installedOrigin ? null : mode === 'development'
      ? await createServer({ server: { host: '127.0.0.1', port: 0, hmr: false } })
      : await preview({ preview: { host: '127.0.0.1', port: 0 } });
    if (mode === 'development') await server.listen();
    const page = await browser.newPage({ viewport: { width: 1200, height: 800 } });
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()); });
    try {
      await page.goto(installedOrigin || `http://127.0.0.1:${server.httpServer.address().port}`);
      await page.waitForSelector('#status[data-state="ready"]', { timeout: 60000 });
      if (!process.env.FACE_CENTER_ONLY || process.env.FACE_CENTER_ONLY === 'placement') {
        await exerciseFaceCenterPlacement(page);
        assert.deepEqual(errors, []);
        console.log(`PASS ${mode}: face-center real-pointer placement and drag alignment`);
      }
      if (!process.env.FACE_CENTER_ONLY || process.env.FACE_CENTER_ONLY === 'circle') {
        await exerciseCylinderCentreSnap(page);
        assert.deepEqual(errors, []);
        console.log(`PASS ${mode}: primitive anchor snaps to circle centres`);
      }
    } catch (error) {
      console.error('FAILURE STATE', await page.locator('#status').evaluate((node) => ({ ...node.dataset, text: node.textContent })), await page.locator('#viewport').evaluate((node) => ({ ...node.dataset })), errors);
      await page.screenshot({ path: `.cache/face-center-${mode}-failure.png` });
      throw error;
    } finally {
      await page.close();
      await server?.close();
    }
  }
} finally {
  await browser.close();
}
