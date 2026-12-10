// A many-instance Bodies pattern in the page (npm run bench:pattern-preview): the model of tests/pattern-speed-model.js (a base
// plate, two detailed bodies and a thin slat) opened from a project file; Modify > Circular Pattern of the slat about Z, Full 360°.
// Timed from each typed Quantity (one input event) to the exact preview on screen (#status leaves `working`), with the kernel's
// own phases (`?timing`), the worker → page transfer and the viewport's setMesh; then the typed keystrokes "3", "35" in quick
// succession (how many builds run, and when the last value is on screen); then OK to the committed model.
// Production build by default (`npm run build` first); BENCH_MODE=development uses the dev server. COUNTS=8,35,100 picks the typed
// quantities. Results: stdout and .cache/pattern-preview-benchmark.json.
import { chromium } from 'playwright';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SLAT, patternSpeedModel } from './pattern-speed-model.js';
import { openProject, typeTimed } from './instant-preview-helpers.js';

const mode = process.env.BENCH_MODE || 'production';
const counts = (process.env.COUNTS || '8,35,100').split(',').map(Number);
const { initializeKernel, evaluateDocument } = await import('../src/kernel.js');
const { resolveFeatures } = await import('../src/document.js');
const { serializeProject } = await import('../src/project.js');
await initializeKernel({ wasmBinary: await readFile(new URL(import.meta.resolve('replicad-opencascadejs/wasm'))) });
const features = patternSpeedModel((list) => evaluateDocument(resolveFeatures(list)));
const directory = await mkdtemp(join(tmpdir(), 'foundry-pattern-speed-'));
const path = join(directory, 'pattern-speed.foundry.json');
await writeFile(path, serializeProject({ name: 'pattern-speed', features, metadata: {}, timelinePosition: features.length }));

const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || '/usr/bin/chromium', chromiumSandbox: true, headless: true, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const { createServer, preview } = await import('vite');
const server = mode === 'development'
  ? await createServer({ optimizeDeps: { include: ['replicad', 'replicad-opencascadejs'] }, server: { host: '127.0.0.1', port: 0, hmr: false } })
  : await preview({ preview: { host: '127.0.0.1', port: 0 } });
if (mode === 'development') await server.listen();
const round1 = (value) => (Number.isFinite(value) ? Math.round(value * 10) / 10 : value);
const phases = (kernel) => kernel ? { totalMs: round1(kernel.totalMs), transferMs: round1(kernel.transferMs), steps: Object.fromEntries(Object.entries(kernel.steps ?? {}).map(([k, v]) => [k, round1(v)])), ...Object.fromEntries(Object.entries(kernel.phases ?? {}).map(([k, v]) => [k, round1(v)])) } : null;
const results = { mode, startedAt: new Date().toISOString(), rows: [] };
const ready = (page) => page.waitForFunction(() => document.querySelector('#status').dataset.state === 'ready', null, { timeout: 300000 });
async function startCircular(page) {
  await page.locator(`.body-row[data-body="${SLAT}"]`).click();
  await page.locator('#tool-pattern').click();
  await page.locator('#pattern-panel').waitFor({ state: 'visible' });
  await page.locator('[data-pattern-kind="circular"]').click();
  await ready(page);
}
try {
  const page = await browser.newPage({ viewport: { width: 1400, height: 1000 } });
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto(`http://127.0.0.1:${server.httpServer.address().port}/?timing`);
  await page.waitForFunction(() => document.querySelector('#status').dataset.state === 'ready', null, { timeout: 180000 });
  let begun = performance.now();
  await openProject(page, path, features.length);
  results.openMs = round1(performance.now() - begun);
  await startCircular(page);
  for (const count of counts) {
    const row = await typeTimed(page, '#pattern-circ-count', String(count));
    results.rows.push({ case: `typed ${count}`, exactMs: round1(row.exact), exactFrameMs: round1(row.exactFrame), handlerMs: round1(row.handler), state: row.state, kernel: phases(row.kernel), setMesh: row.setMesh });
  }
  // Two keystrokes 60 ms apart: "3", then "35". How many builds run and when "35" is on screen.
  await typeTimed(page, '#pattern-circ-count', '6');
  const burst = await page.evaluate(async () => {
    const status = document.querySelector('#status');
    const input = document.querySelector('#pattern-circ-count');
    const requests = globalThis.__kernelRequests ?? 0;
    const t0 = performance.now();
    for (const text of ['3', '35']) {
      input.value = text;
      input.dispatchEvent(new Event('input', { bubbles: true }));
      await new Promise((resolve) => setTimeout(resolve, 60));
    }
    while (status.dataset.state === 'working' && performance.now() - t0 < 300000) await new Promise((resolve) => setTimeout(resolve, 2));
    const preview = JSON.parse(status.dataset.patternDraft || 'null');
    return { ms: performance.now() - t0, builds: (globalThis.__kernelRequests ?? 0) - requests, count: preview?.count ?? null };
  });
  results.rows.push({ case: 'typed 3 then 35 (60 ms apart)', exactMs: round1(burst.ms), builds: burst.builds, count: burst.count });
  begun = performance.now();
  const before = await page.evaluate(() => (globalThis.__kernelTimings ?? []).length);
  await page.locator('#pattern-ok').click();
  await page.locator('#pattern-panel').waitFor({ state: 'hidden', timeout: 300000 });
  await ready(page);
  const commit = await page.evaluate((n) => (globalThis.__kernelTimings ?? []).slice(n).at(-1) ?? null, before);
  results.rows.push({ case: 'OK (commit 35)', exactMs: round1(performance.now() - begun), kernel: phases(commit), setMesh: JSON.parse(await page.locator('canvas').getAttribute('data-set-mesh-ms') || 'null') });
  results.bodies = Number(await page.locator('#status').getAttribute('data-bodies'));
  results.errors = errors;
  await page.close();
} finally {
  await browser.close();
  await server.close?.();
  await server.httpServer?.close?.();
  await rm(directory, { recursive: true, force: true });
}
console.log(`mode ${mode}; open ${results.openMs} ms; bodies after commit ${results.bodies}; page errors ${results.errors?.length ?? 0}`);
for (const row of results.rows) console.log(JSON.stringify(row));
await mkdir('.cache', { recursive: true });
await writeFile(join('.cache', 'pattern-preview-benchmark.json'), JSON.stringify(results, null, 1));
process.exit(0);
