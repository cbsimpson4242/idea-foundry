// What reading, rendering and history cost as the document grows (npm run bench:state-cost): three synthetic documents (a plate
// with 10 steps, with 40 steps, and with 40 steps plus one imported mesh of 100,000 triangles) are saved with serializeProject and
// opened through the file chooser on a `?timing` page. For each: the time to open, the synchronous cost of a dispatched
// `pointermove` over the model (120 of them), a rename, its Undo, three timeline-marker steps back and one to the end, and the page
// heap after open and after eight more renames (each heap reading after a full garbage collection). Production build (`npm run
// build` first); run it alone on an idle host. BENCH_ONLY=name[,name] runs only those documents. Results: stdout and
// BENCH_OUT/results.json (default .cache/state-cost; the project files and screenshots are written there too).
// The frame counters (src/frame-counters.js: full renders, hover-path updates, viewport frames and their milliseconds, full-scene
// raycasts, pick-index rebuilds) are read for the 120-move sweep (`hoverCounters`, after the frames it asked for are drawn) and for
// one accepted Box command drawn on the plate's top face with the real mouse (`boxCounters`, `boxMs`).
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { preview } from 'vite';
import { serializeProject } from '../src/project.js';
import { createProjector } from './projection.js';

const OUT = process.env.BENCH_OUT || join('.cache', 'state-cost');
await mkdir(OUT, { recursive: true });
const results = { startedAt: new Date().toISOString(), scenarios: {}, notes: [] };
const save = () => writeFile(join(OUT, 'results.json'), JSON.stringify(results, null, 1));
const stats = (values) => {
  const sorted = [...values].sort((a, b) => a - b);
  const at = (q) => sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))];
  return { n: sorted.length, min: +sorted[0]?.toFixed(1), median: +at(0.5)?.toFixed(1), p90: +at(0.9)?.toFixed(1), max: +sorted.at(-1)?.toFixed(1), mean: +(sorted.reduce((s, v) => s + v, 0) / (sorted.length || 1)).toFixed(1) };
};

// ---- synthetic documents ----------------------------------------------------------------------------------------------------------
const plate = { id: 'f1', type: 'box', operation: 'new', placement: { origin: 'XY' }, u: 0, v: 0, length: 200, width: 120, height: 10 };
const holes = (count) => Array.from({ length: count }, (_, i) => ({ id: `f${i + 2}`, type: 'cylinder', operation: 'cut', placement: { origin: 'XY' }, u: 10 + (i % 13) * 6, v: 10 + Math.floor(i / 13) * 15, diameter: 4, height: 12 }));
function sphereMesh(lat, lon, radius, centre) {
  // Unwelded, three vertices per triangle, exactly what the STL importer stores.
  const vertices = [], triangles = [];
  const point = (i, j) => { const t = 0.02 + (Math.PI - 0.04) * i / lat, p = 2 * Math.PI * j / lon; return [centre[0] + radius * Math.sin(t) * Math.cos(p), centre[1] + radius * Math.sin(t) * Math.sin(p), centre[2] + radius * Math.cos(t)]; };
  const tri = (a, b, c) => { const at = vertices.length / 3; vertices.push(...a, ...b, ...c); triangles.push(at, at + 1, at + 2); };
  for (let i = 0; i < lat; i++) for (let j = 0; j < lon; j++) { const a = point(i, j), b = point(i + 1, j), c = point(i + 1, j + 1), d = point(i, j + 1); tri(a, b, c); tri(a, c, d); }
  return { vertices, triangles };
}
const mesh = (id, lat, lon) => ({ id, type: 'mesh', name: 'Scan', ...sphereMesh(lat, lon, 30, [100, 60, 60]), groupAngle: 30 });
const documents = {
  'plate-10-steps': [plate, ...holes(9)],
  'plate-40-steps': [plate, ...holes(39)],
  'plate-40-steps-plus-100k-stl': [plate, ...holes(39), mesh('f41', 158, 316)],
};
const files = {};
const only = process.env.BENCH_ONLY?.split(',').map((name) => name.trim()).filter(Boolean) ?? [];
for (const [name, features] of Object.entries(documents)) {
  if (only.length && !only.includes(name)) continue;
  try {
    const text = serializeProject({ name, features, metadata: {}, timelinePosition: features.length });
    files[name] = join(OUT, `${name}.foundry.json`);
    await writeFile(files[name], text);
    results.scenarios[name] = { steps: features.length, fileBytes: text.length };
  } catch (cause) { results.notes.push(`could not build ${name}: ${cause.message}`); }
}
await save();

// ---- app ------------------------------------------------------------------------------------------------------------------------------
const server = await preview({ preview: { host: '127.0.0.1', port: 0 } });
const origin = `http://127.0.0.1:${server.httpServer.address().port}`;
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || '/usr/bin/chromium', chromiumSandbox: true, headless: true, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--enable-precise-memory-info', '--js-flags=--expose-gc'] });
const ready = (page, timeout = 120000) => page.waitForSelector('#status[data-state="ready"]', { timeout });
const heap = (page) => page.evaluate(() => { globalThis.gc?.(); return Math.round(performance.memory.usedJSHeapSize / 1048576); });
const kernelCount = (page) => page.evaluate(() => (globalThis.__kernelTimings ?? []).length);
const settle = async (page, before, timeout = 900000) => {
  await page.waitForFunction((n) => (globalThis.__kernelTimings ?? []).length > n && !['working', 'loading'].includes(document.querySelector('#status').dataset.state), before, { timeout });
};
// Label changes can now finish without a kernel reply. Observe the actual timeline label, including on Undo.
const settleLabel = async (page, index, name) => {
  await page.waitForFunction(([i, text]) => document.querySelectorAll('.timeline-feature')[i]?.title.startsWith(text) &&
    document.querySelector('#status').dataset.state === 'ready', [index, name]);
};
// Zeroes the frame counters; `readCounters` waits for two animation frames first, so frames already asked for are drawn and counted.
const resetCounters = (page) => page.evaluate(() => { const c = globalThis.__frameCounters; if (c) for (const key of Object.keys(c)) c[key] = 0; });
const readCounters = (page) => page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => {
  const c = globalThis.__frameCounters;
  resolve(c ? Object.fromEntries(Object.entries(c).map(([key, value]) => [key, Math.round(value * 10) / 10])) : null);
}))));
const lastTiming = (page) => page.evaluate(() => { const t = (globalThis.__kernelTimings ?? []).at(-1); if (!t) return null; const steps = Object.values(t.steps ?? {}); return { cachedSteps: t.cached, replayedSteps: steps.length, replayMs: Math.round(steps.reduce((s, v) => s + v, 0)), phases: Object.fromEntries(Object.entries(t.phases ?? {}).map(([k, v]) => [k, Math.round(v)])), rebuiltBodies: t.rebuilt?.length, transferMs: Math.round(t.transferMs ?? 0) }; });

try {
  for (const [name, path] of Object.entries(files)) {
    const record = results.scenarios[name];
    const context = await browser.newContext({ viewport: { width: 1920, height: 1080 } });
    const page = await context.newPage();
    page.setDefaultTimeout(600000);
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    // Headless has no native file picker: fall back to the <input type=file> path, as the project tests do.
    await page.addInitScript(() => { delete window.showSaveFilePicker; delete window.showOpenFilePicker; });
    try {
      await page.goto(`${origin}/?timing`);
      await ready(page);
      page.on('filechooser', () => {});
      await page.evaluate(() => 0);
      record.heapEmptyMb = await heap(page);

      // Open.
      let before = await kernelCount(page);
      const chooser = page.waitForEvent('filechooser');
      let started = Date.now();
      await page.keyboard.press('Control+o');
      await (await chooser).setFiles(path);
      await settle(page, before);
      record.openMs = Date.now() - started;
      record.openKernel = await lastTiming(page);
      record.triangles = Number(await page.locator('canvas').first().getAttribute('data-triangles'));
      record.heapAfterOpenMb = await heap(page);
      await page.waitForTimeout(500);

      // Hover: synchronous cost of one pointermove over the model (what a real mouse move pays on the main thread).
      const box = await page.locator('canvas').first().boundingBox();
      await resetCounters(page);
      const hover = await page.evaluate(async ({ box }) => {
        const times = [];
        for (let i = 0; i < 120; i++) {
          const x = box.x + box.width * (0.25 + 0.5 * ((i * 37) % 120) / 120), y = box.y + box.height * (0.3 + 0.4 * ((i * 53) % 120) / 120);
          const target = document.elementFromPoint(x, y);
          const started = performance.now();
          target.dispatchEvent(new PointerEvent('pointermove', { clientX: x, clientY: y, bubbles: true, pointerType: 'mouse', pointerId: 1, isPrimary: true }));
          times.push(performance.now() - started);
          if (i % 20 === 19) await new Promise((resolve) => setTimeout(resolve, 0));
        }
        return times;
      }, { box });
      record.hoverMsPerPointerMove = stats(hover);
      record.hoverOver16ms = hover.filter((ms) => ms > 16).length;
      record.hoverCounters = await readCounters(page);

      // One Box command on the plate's top face (z = 10) at its corner nearest the camera, clear of the holes and of the imported mesh,
      // a rectangle wide enough to survive the grid snapping of a zoomed-out view, accepted with Enter: what one command costs to draw.
      await page.mouse.move(box.x + 4, box.y + 4);
      await page.waitForTimeout(300);
      await resetCounters(page);
      const tool = (phase) => page.waitForFunction((expected) => document.querySelector('#status').dataset.tool === expected, phase, { timeout: 60000 });
      const featureCount = JSON.parse(await page.locator('#status').getAttribute('data-features')).length;
      started = Date.now();
      await page.getByRole('button', { name: 'Create Box', exact: true }).click();
      await tool('plane');
      const project = await createProjector(page);
      const on = (x, y) => project([x, y, 10]);
      let at = on(185, 25);
      await page.mouse.move(at.x, at.y, { steps: 4 });
      await page.mouse.click(at.x, at.y);
      await tool('corner');
      at = on(150, 10);
      await page.mouse.move(at.x, at.y, { steps: 4 });
      await page.mouse.click(at.x, at.y);
      await tool('size');
      const far = on(195, 45);
      await page.mouse.move(far.x, far.y, { steps: 8 });
      await page.mouse.click(far.x, far.y);
      await tool('edit');
      await page.waitForFunction(() => { const s = document.querySelector('#status'); return s.dataset.editing === 'true' && s.dataset.state === 'ready'; }, null, { timeout: 600000 });
      await page.keyboard.press('Enter');
      await page.waitForFunction((count) => { const s = document.querySelector('#status'); return s.dataset.state === 'ready' && s.dataset.editing === 'false' && JSON.parse(s.dataset.features).length === count + 1; }, featureCount, { timeout: 600000 });
      record.boxMs = Date.now() - started;
      record.boxCounters = await readCounters(page);
      // The Box is undone so the rest of the run sees the document it opened.
      before = await kernelCount(page);
      await page.keyboard.press('Control+z');
      await settle(page, before);

      // Rename step 2 (changes no geometry), then Undo, then marker back three times.
      const tile = page.locator('.timeline-feature').nth(1);
      const originalTitle = await tile.getAttribute('title');
      await tile.click({ timeout: 600000 });
      before = await kernelCount(page);
      await page.keyboard.press('F2');
      await page.locator('#timeline-rename').waitFor({ state: 'visible', timeout: 600000 });
      await page.locator('#timeline-rename-input').fill('Renamed hole');
      started = Date.now();
      await page.locator('#timeline-rename-ok').click({ timeout: 600000 });
      await settleLabel(page, 1, 'Renamed hole');
      record.renameStep2Ms = Date.now() - started;
      record.renameKernel = await kernelCount(page) > before ? await lastTiming(page) : null;

      before = await kernelCount(page);
      started = Date.now();
      await page.keyboard.press('Control+z');
      await settleLabel(page, 1, originalTitle);
      record.undoMs = Date.now() - started;
      record.undoKernel = await kernelCount(page) > before ? await lastTiming(page) : null;

      record.markerBack = [];
      for (let i = 0; i < 3; i++) {
        before = await kernelCount(page);
        started = Date.now();
        await page.locator('#timeline-back').click({ timeout: 600000 });
        await settle(page, before);
        record.markerBack.push({ ms: Date.now() - started, kernel: await lastTiming(page) });
      }
      before = await kernelCount(page);
      started = Date.now();
      await page.locator('#timeline-end').click({ timeout: 600000 });
      await settle(page, before);
      record.markerEndMs = Date.now() - started;

      // History growth: eight more accepted renames, heap before and after.
      await page.evaluate(() => globalThis.gc?.());
      const heapBefore = await heap(page);
      for (let i = 0; i < 8; i++) {
        await page.locator('.timeline-feature').nth(2).click({ timeout: 600000 });
        await page.keyboard.press('F2');
        await page.locator('#timeline-rename').waitFor({ state: 'visible', timeout: 600000 });
        await page.locator('#timeline-rename-input').fill(`Name ${i}`);
        await page.locator('#timeline-rename-ok').click({ timeout: 600000 });
        await settleLabel(page, 2, `Name ${i}`);
      }
      record.heapBeforeRenamesMb = heapBefore;
      record.heapAfter8RenamesMb = await heap(page);

      record.pageHeapEndMb = await heap(page);
      // Edit session on step 1 at 1280x720 for a look at the panel, then cancel.
      await page.setViewportSize({ width: 1280, height: 720 });
      await page.locator('.timeline-feature').first().dblclick();
      await page.waitForTimeout(1500);
      await page.screenshot({ path: join(OUT, `shot-20-${name}-edit-1280.png`) });
      await page.keyboard.press('Escape');
    } catch (cause) {
      record.error = String(cause?.message ?? cause).slice(0, 600);
      await page.screenshot({ path: join(OUT, `shot-99-${name}-error.png`) }).catch(() => {});
    }
    record.pageErrors = errors.slice(0, 5);
    await context.close();
    await save();
  }
} finally {
  await save();
  await browser.close();
  await new Promise((resolve) => server.httpServer.close(resolve));
}
console.log(JSON.stringify(results, null, 1));
