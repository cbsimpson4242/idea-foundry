// Where the time goes between a change of a drag-driven command and its picture (npm run bench:instant-preview): Press Pull,
// face Extrude (Join and Cut), sketch profile Extrude (Join and Cut), a new Box (New Body and Cut) and Shell, on a 40 × 30 × 20 mm
// box and on the filleted, vented part (tests/instant-preview-commands.js). For each command: typed values timed from the input
// event to the exact preview on screen (#status leaves `working`, instant-preview-helpers.js typeTimed), with the kernel's own
// phases (`?timing`); then a 20-step handle drag: kernel builds asked for during it, how many pointer events left an instant
// picture, the main-thread time per event and the time from release to the exact preview.
// Production build by default (`npm run build` first); BENCH_MODE=development uses the dev server; BENCH_ONLY=word[,word] runs
// the cases whose name contains a word. Results: stdout (JSON lines and a SUMMARY) and .cache/instant-preview-benchmark.json.
import { chromium } from 'playwright';
import { mkdir, writeFile } from 'node:fs/promises';
import { commandProjects, dragHandle, openProject, ready, startBox, startFaceExtrude, startPressPull, startProfileExtrude, startShell } from './instant-preview-commands.js';
import { typeTimed } from './instant-preview-helpers.js';

const mode = process.env.BENCH_MODE || 'production';
const only = process.env.BENCH_ONLY ? process.env.BENCH_ONLY.split(',') : null;
const parts = await commandProjects();
const CASES = [
  { name: 'press-pull', start: (page, part) => startPressPull(page, part), field: '#face-distance', values: ['2', '3', '4', '5'], handle: 'face', drag: 1 },
  { name: 'press-pull-in', start: (page, part) => startPressPull(page, part), field: '#face-distance', values: ['-2', '-3', '-4', '-5'], handle: 'face', drag: -0.5 },
  { name: 'press-pull-tilt', start: (page, part) => startPressPull(page, part), field: '#face-tilt-0', values: ['2', '4', '6', '8'] },
  { name: 'face-extrude-join', start: (page, part) => startFaceExtrude(page, part, 'join'), field: '#extrude-distance', values: ['6', '7', '8', '9'], handle: 'face', drag: 1 },
  { name: 'face-extrude-cut', start: (page, part) => startFaceExtrude(page, part, 'cut'), field: '#extrude-distance', values: ['-2', '-3', '-4', '-5'], handle: 'face', drag: -0.5 },
  { name: 'profile-extrude-join', sketch: true, start: (page, part) => startProfileExtrude(page, part, 'join'), field: '#extrude-distance', values: ['6', '7', '8', '9'], handle: 'profile', drag: 1 },
  { name: 'profile-extrude-cut', sketch: true, start: (page, part) => startProfileExtrude(page, part, 'cut'), field: '#extrude-distance', values: ['-2', '-3', '-4', '-5'], handle: 'profile', drag: -0.5 },
  { name: 'box-new', start: (page, part) => startBox(page, { at: part.newAt }), field: '#panel-height', values: ['12', '14', '16', '18'], handle: 'box', drag: 1 },
  { name: 'box-cut', start: (page, part) => startBox(page, { at: part.cutAt, height: part.topZ + 10, operation: 'cut' }), field: '#panel-height', values: (part) => [4, 6, 8, 10].map((extra) => String(part.topZ + extra)), handle: 'box', drag: 1 },
  { name: 'shell', parts: ['box', 'padded'], start: (page, part) => startShell(page, part), field: '#shell-inside', values: ['1.5', '2.5', '3', '3.5'], handle: 'shell', drag: 1 },
];
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || '/usr/bin/chromium', chromiumSandbox: true, headless: true, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const { createServer, preview } = await import('vite');
const server = mode === 'development'
  ? await createServer({ optimizeDeps: { include: ['replicad', 'replicad-opencascadejs'] }, server: { host: '127.0.0.1', port: 0, hmr: false } })
  : await preview({ preview: { host: '127.0.0.1', port: 0 } });
if (mode === 'development') await server.listen();
const median = (values) => { const sorted = values.filter(Number.isFinite).sort((a, b) => a - b); return sorted.length ? sorted[Math.floor(sorted.length / 2)] : null; };
const round1 = (value) => (Number.isFinite(value) ? Math.round(value * 10) / 10 : value);
const results = {};
try {
  for (const [partName, part] of Object.entries(parts)) {
    for (const plan of CASES) {
      const name = `${plan.name} · ${partName}`;
      if (only && !only.some((word) => name.includes(word))) continue;
      if (!(plan.parts ?? ['box', 'vented']).includes(partName)) continue;
      const page = await browser.newPage({ viewport: { width: 1400, height: 1000 } });
      const errors = [];
      page.on('pageerror', (error) => errors.push(error.message));
      try {
        await page.goto(`http://127.0.0.1:${server.httpServer.address().port}/?timing`);
        await ready(page);
        await openProject(page, plan.sketch ? part.sketchPath : part.path, plan.sketch ? part.sketchCount : part.count);
        await plan.start(page, part);
        const typed = [];
        for (const value of (typeof plan.values === 'function' ? plan.values(part) : plan.values)) typed.push(await typeTimed(page, plan.field, value));
        let drag = null;
        const grip = plan.handle ? await dragHandle(page, plan.handle) : null;
        if (grip) {
          await page.evaluate(() => {
            const canvas = document.querySelector('canvas');
            const status = document.querySelector('#status');
            globalThis.__drag = { events: [], frames: [], instant: 0, working: 0, requests: globalThis.__kernelRequests ?? 0 };
            window.addEventListener('pointermove', () => {
              const t0 = performance.now();
              requestAnimationFrame(() => setTimeout(() => globalThis.__drag.frames.push(performance.now() - t0), 0));
              setTimeout(() => {
                globalThis.__drag.events.push(performance.now() - t0);
                if (canvas.dataset.instantPreview) globalThis.__drag.instant++;
                if (status.dataset.state === 'working') globalThis.__drag.working++;
              }, 0);
            }, true);
          });
          if (grip.alt) await page.keyboard.down('Alt');
          await page.mouse.move(grip.x, grip.y);
          await page.mouse.down();
          const started = Date.now();
          for (let step = 1; step <= 20; step++) {
            const along = plan.drag * step * 2;
            await page.mouse.move(grip.x + grip.dx * along, grip.y + grip.dy * along);
            await new Promise((resolve) => setTimeout(resolve, 25));
          }
          const dragMs = Date.now() - started;
          const during = await page.evaluate(() => (globalThis.__kernelRequests ?? 0) - globalThis.__drag.requests);
          const release = await page.evaluate(() => performance.now());
          await page.mouse.up();
          if (grip.alt) await page.keyboard.up('Alt');
          await page.waitForFunction(() => document.querySelector('#status').dataset.state !== 'working', null, { timeout: 120000 });
          const afterRelease = await page.evaluate((t) => performance.now() - t, release);
          const log = await page.evaluate(() => ({ ...globalThis.__drag, instantMs: Number(document.querySelector('canvas').dataset.instantMs), instantBuildMs: Number(document.querySelector('canvas').dataset.instantBuildMs) }));
          drag = { pointerEvents: log.events.length, kernelRequestsDuringDrag: during, instantEvents: log.instant, workingEvents: log.working, eventMedian: round1(median(log.events)), eventMax: round1(Math.max(...log.events)),
            frameMedian: round1(median(log.frames)), frameMax: round1(Math.max(...log.frames)), lastViewportMs: log.instantMs, lastBuildMs: log.instantBuildMs, dragMs, releaseToExact: round1(afterRelease) };
        }
        const steady = typed.slice(1);
        const stepOf = (entry) => round1(Object.values(entry.kernel?.steps ?? {}).at(-1));
        results[name] = {
          triangles: part.triangles,
          typed: typed.map((entry) => ({ value: entry.value, handler: round1(entry.handler), instant: entry.instant, firstFrame: round1(entry.firstFrame), exact: round1(entry.exact), kernelTotal: round1(entry.kernel?.totalMs), step: stepOf(entry), state: entry.state })),
          median: { handler: round1(median(steady.map((e) => e.handler))), firstFrame: round1(median(steady.map((e) => e.firstFrame))), exact: round1(median(steady.map((e) => e.exact))), kernel: round1(median(steady.map((e) => e.kernel?.totalMs))),
            step: round1(median(steady.map((e) => Object.values(e.kernel?.steps ?? {}).at(-1)))), tessellate: round1(median(steady.map((e) => e.kernel?.phases?.tessellate))), faces: round1(median(steady.map((e) => e.kernel?.phases?.faces))),
            edges: round1(median(steady.map((e) => e.kernel?.phases?.edges))), setMesh: round1(median(steady.map((e) => e.setMesh?.total))), instantShown: steady.filter((e) => e.instant).length },
          drag, errors,
        };
        console.log(JSON.stringify({ [name]: results[name] }));
      } catch (error) {
        results[name] = { error: error.message.split('\n')[0], errors };
        console.log(JSON.stringify({ [name]: results[name] }));
        await page.screenshot({ path: `.cache/instant-bench-${name.replace(/\W+/g, '-')}-failure.png` }).catch(() => {});
      } finally { await page.close(); }
    }
  }
} finally {
  await server.close();
  await browser.close();
}
await mkdir('.cache', { recursive: true });
await writeFile('.cache/instant-preview-benchmark.json', JSON.stringify({ mode, results }, null, 2));
console.log('SUMMARY', JSON.stringify(Object.fromEntries(Object.entries(results).map(([name, r]) => [name, r.error ? { error: r.error } : { triangles: r.triangles, ...r.median, drag: r.drag }]))));
