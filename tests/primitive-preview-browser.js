import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { chromium } from 'playwright';
import { createServer } from 'vite';
import { expectTool, pointerTo, previewVolume } from './box-tool-browser.js';
import { createProjector } from './projection.js';
import { originPlane } from './origin-pick.js';
await mkdir('.cache', { recursive: true });
const server = await createServer({ optimizeDeps: { include: ['replicad', 'replicad-opencascadejs'] }, server: { host: '127.0.0.1', port: 0, hmr: false } });
await server.listen();
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || '/usr/bin/chromium', chromiumSandbox: true, headless: true, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
try {
  const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
  await page.bringToFront();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.addInitScript(() => {
    window.__latency = []; window.__requests = []; window.__record = false;
    const NativeWorker = window.Worker;
    window.Worker = class extends NativeWorker {
      constructor(...args) {
        super(...args);
        this.addEventListener('message', e => {
          const row = window.__requests.find(r => r.id === e.data.id);
          if (row) row.ms = performance.now() - row.start;
        });
      }
      postMessage(data, ...args) {
        window.__requests.push({ id: data.id, start: performance.now() });
        return super.postMessage(data, ...args);
      }
    };
    document.addEventListener('input', e => {
      if (!window.__record || e.target.getAttribute('aria-label') !== 'Height') return;
      window.__inputAt = performance.now();
    }, true);
    addEventListener('DOMContentLoaded', () => {
      const status = document.querySelector('#status');
      new MutationObserver(records => {
        if (!window.__record || !window.__inputAt || !records.some(r => r.attributeName === 'data-preview-volume') || status.dataset.state !== 'ready') return;
        const start = window.__inputAt;
        window.__inputAt = null;
        const ready = performance.now() - start;
        requestAnimationFrame(() => requestAnimationFrame(() => window.__latency.push({ ready, twoFrames: performance.now() - start })));
      }).observe(status, { attributes: true });
    });
  });
  await page.goto(`http://127.0.0.1:${server.httpServer.address().port}`);
  await page.waitForSelector('#status[data-state="ready"]', { timeout: 60000 });
  async function cylinder({ diameter, height, operation = 'new', u = 0, v = 0, commit = true }) {
    await page.getByRole('button', { name: 'Create Cylinder', exact: true }).click();
    await originPlane(page, 'XY').click();
    const a = await pointerTo(page, 'XY', [u, v]);
    const b = await pointerTo(page, 'XY', [u + 8, v]);
    await page.mouse.click(a.x, a.y);
    await expectTool(page, 'size');
    await page.mouse.move(b.x, b.y, { steps: 3 });
    await page.mouse.click(b.x, b.y);
    await expectTool(page, 'edit');
    await page.mouse.move(8, 8);
    await page.getByLabel('Diameter', { exact: true }).fill(String(diameter));
    await page.getByLabel('Height', { exact: true }).fill(String(height));
    await page.locator('#panel-operation').selectOption(operation);
    await page.waitForFunction(() => document.querySelector('#status').dataset.state === 'ready');
    if (commit) {
      await page.keyboard.press('Enter');
      await page.waitForFunction(() => document.querySelector('#status').dataset.editing === 'false' && document.querySelector('#status').dataset.state === 'ready');
    }
  }
  await cylinder({ diameter: 50, height: 60 });
  await cylinder({ diameter: 24, height: 70, operation: 'cut' });
  const project = await createProjector(page);
  const edge = project([25, 0, 60]);
  await page.mouse.move(edge.x, edge.y);
  await page.mouse.click(edge.x, edge.y);
  await page.keyboard.press('f');
  await page.getByRole('button', { name: 'Chamfer', exact: true }).click();
  await page.getByLabel('Distance', { exact: true }).fill('3');
  await page.waitForFunction(() => document.querySelector('#status').dataset.state === 'ready');
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => JSON.parse(document.querySelector('#status').dataset.features).length === 3 && document.querySelector('#status').dataset.state === 'ready');
  await cylinder({ diameter: 30, height: 40, u: 60, v: 0, commit: false });
  const baseVolume = await page.locator('#status').getAttribute('data-volume').then(Number);
  for (let i = 0; i < 10; i++) {
    await page.evaluate(() => { window.__record = true; });
    await page.getByLabel('Height', { exact: true }).fill(String(42 + i));
    await previewVolume(page, baseVolume + Math.PI * 225 * (42 + i));
    await page.waitForFunction(n => window.__latency.length === n, i + 1);
  }
  const result = await page.evaluate(() => ({ input: window.__latency, requests: window.__requests.filter(r => r.ms !== undefined).map(r => r.ms), features: JSON.parse(document.querySelector('#status').dataset.features) }));
  assert.deepEqual(errors, []);
  await page.screenshot({ path: `.cache/${process.env.LABEL || 'latency'}-preview.png` });
  await writeFile(`.cache/${process.env.LABEL || 'latency'}-browser.json`, JSON.stringify(result, null, 2));
  console.log(JSON.stringify(result));
} finally { await browser.close(); await server.close(); }
