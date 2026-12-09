// Where the time goes between a Fillet / Chamfer change and the picture on screen (npm run bench:round-preview).
// Three parts (tests/instant-preview-models.js): the reported cylinder rim chamfer (Two Distances, A then B up to 16.4 × 17.7), a box
// edge fillet and a filleted, vented part. For each typed size: the input handler, the first frame, the exact preview on screen,
// the kernel's own phases (kernel.js timing: the round step, tessellation, face and edge records, checkpoints), the worker hand-over
// and the viewport's mesh change; then a 30-step handle drag, timed per pointer event and from release to the exact preview.
// Production build by default (`npm run build` first); BENCH_MODE=development uses the dev server. Results go to stdout as JSON
// and to .cache/round-preview-benchmark.json.
import { chromium } from 'playwright';
import { mkdir, writeFile } from 'node:fs/promises';
import { instantPreviewProjects } from './instant-preview-models.js';
import { openProject, pickEdge, roundHandle, startRound, typeTimed } from './instant-preview-helpers.js';

const mode = process.env.BENCH_MODE || 'production';
const cases = await instantPreviewProjects();
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || '/usr/bin/chromium', chromiumSandbox: true, headless: true, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const { createServer, preview } = await import('vite');
const server = mode === 'development'
  ? await createServer({ optimizeDeps: { include: ['replicad', 'replicad-opencascadejs'] }, server: { host: '127.0.0.1', port: 0, hmr: false } })
  : await preview({ preview: { host: '127.0.0.1', port: 0 } });
if (mode === 'development') await server.listen();
const plans = {
  cylinder: { kind: 'chamfer', type: 'two', drag: -1, steps: [['#round-size2', '17.7'], ['#round-size', '10'], ['#round-size', '12'], ['#round-size', '14'], ['#round-size', '16.4']] },
  box: { kind: 'fillet', steps: [['#round-size', '2'], ['#round-size', '3'], ['#round-size', '4'], ['#round-size', '5']] },
  // A short drag: the top loop runs round 5 mm corner fillets, and a radius reaching 5 mm has no instant preview.
  vented: { kind: 'fillet', dragScale: 0.2, steps: [['#round-size', '1.5'], ['#round-size', '2'], ['#round-size', '2.5'], ['#round-size', '3']] },
};
const median = (values) => { const sorted = values.filter(Number.isFinite).sort((a, b) => a - b); return sorted.length ? sorted[Math.floor(sorted.length / 2)] : null; };
const round1 = (value) => (Number.isFinite(value) ? Math.round(value * 10) / 10 : value);
const results = {};
try {
  for (const [name, part] of Object.entries(cases)) {
    const plan = plans[name];
    const page = await browser.newPage({ viewport: { width: 1400, height: 1000 } });
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    try {
      await page.goto(`http://127.0.0.1:${server.httpServer.address().port}/?timing`);
      await page.waitForSelector('#status[data-state="ready"]', { timeout: 120000 });
      await openProject(page, part.path, part.count);
      await pickEdge(page, part.edge, part.aim);
      await startRound(page, plan.kind);
      if (plan.type) { await page.locator('#round-chamfer-type').selectOption(plan.type); await page.waitForSelector('#status[data-state="ready"]', { timeout: 120000 }); }
      const typed = [];
      for (const [selector, value] of plan.steps) typed.push(await typeTimed(page, selector, value));
      // BENCH_PROFILE=1: a CPU profile of the main thread over one more typed size (input event to exact preview), top functions.
      if (process.env.BENCH_PROFILE) {
        const cdp = await page.context().newCDPSession(page);
        await cdp.send('Profiler.enable');
        await cdp.send('Profiler.setSamplingInterval', { interval: 100 });
        await cdp.send('Profiler.start');
        const [selector] = plan.steps.at(-1);
        await typeTimed(page, selector, plan.steps.at(-2)[1]);
        const { profile } = await cdp.send('Profiler.stop');
        const byId = new Map(profile.nodes.map((node) => [node.id, node]));
        const self = new Map();
        const dt = profile.timeDeltas;
        profile.samples.forEach((id, index) => { const node = byId.get(id); const key = `${node.callFrame.functionName || '(anon)'} ${node.callFrame.url.split('/').pop()}:${node.callFrame.lineNumber + 1}`; self.set(key, (self.get(key) ?? 0) + (dt[index] ?? 0) / 1000); });
        // Inclusive time: walk parents.
        const parent = new Map();
        for (const node of profile.nodes) for (const child of node.children ?? []) parent.set(child, node.id);
        const total = new Map();
        profile.samples.forEach((id, index) => {
          const seen = new Set();
          for (let at = id; at !== undefined; at = parent.get(at)) {
            const node = byId.get(at);
            const key = `${node.callFrame.functionName || '(anon)'} ${node.callFrame.url.split('/').pop()}:${node.callFrame.lineNumber + 1}`;
            if (seen.has(key)) continue;
            seen.add(key);
            total.set(key, (total.get(key) ?? 0) + (dt[index] ?? 0) / 1000);
          }
        });
        const top = (map) => [...map].sort((a, b) => b[1] - a[1]).slice(0, 40).map(([key, ms]) => `${ms.toFixed(1)} ${key}`);
        console.log(`PROFILE ${name} self`, JSON.stringify(top(self), null, 1));
        console.log(`PROFILE ${name} total`, JSON.stringify(top(total), null, 1));
      }
      // A handle drag: 30 pointer steps 25 ms apart (about 40 events a second, a brisk drag), timed in the page per event.
      const grip = await roundHandle(page, 'a');
      await page.evaluate(() => {
        const canvas = document.querySelector('canvas');
        const status = document.querySelector('#status');
        globalThis.__drag = { events: [], frames: [], shown: new Set(), instant: 0 };
        window.addEventListener('pointermove', () => {
          const t0 = performance.now();
          // To the end of the next frame's callbacks (where the instant preview is drawn).
          requestAnimationFrame(() => setTimeout(() => globalThis.__drag.frames.push(performance.now() - t0), 0));
          setTimeout(() => {
            globalThis.__drag.events.push(performance.now() - t0);
            if (canvas.dataset.instantPreview) globalThis.__drag.instant++;
            if (status.dataset.previewVolume) globalThis.__drag.shown.add(status.dataset.previewVolume);
          }, 0);
        }, true);
      });
      await page.mouse.move(grip.x, grip.y);
      await page.mouse.down();
      const dragStart = Date.now();
      for (let step = 1; step <= 30; step++) {
        const along = (plan.drag ?? 1) * step * 1.5 * (plan.dragScale ?? 1);
        await page.mouse.move(grip.x + grip.dx * along, grip.y + grip.dy * along);
        await new Promise((resolve) => setTimeout(resolve, 25));
      }
      const dragMs = Date.now() - dragStart;
      const release = await page.evaluate(() => performance.now());
      await page.mouse.up();
      await page.waitForFunction(() => document.querySelector('#status').dataset.state !== 'working', null, { timeout: 120000 });
      const afterRelease = await page.evaluate((t) => performance.now() - t, release);
      const drag = await page.evaluate(() => ({ events: globalThis.__drag.events, frames: globalThis.__drag.frames, shown: globalThis.__drag.shown.size, instant: globalThis.__drag.instant, instantMs: Number(document.querySelector('canvas').dataset.instantMs), instantBuildMs: Number(document.querySelector('canvas').dataset.instantBuildMs) }));
      const steady = typed.slice(1);
      results[name] = {
        triangles: part.triangles,
        typed: typed.map((entry) => ({ value: entry.value, handler: round1(entry.handler), instant: entry.instant, firstFrame: round1(entry.firstFrame), exact: round1(entry.exact), exactFrame: round1(entry.exactFrame),
          kernelTotal: round1(entry.kernel?.totalMs), roundStep: round1(Object.values(entry.kernel?.steps ?? {}).at(-1)), phases: Object.fromEntries(Object.entries(entry.kernel?.phases ?? {}).map(([key, value]) => [key, round1(value)])),
          transfer: round1(entry.kernel?.transferMs), setMesh: entry.setMesh, state: entry.state })),
        median: { handler: round1(median(steady.map((e) => e.handler))), firstFrame: round1(median(steady.map((e) => e.firstFrame))), exact: round1(median(steady.map((e) => e.exact))), kernel: round1(median(steady.map((e) => e.kernel?.totalMs))),
          roundStep: round1(median(steady.map((e) => Object.values(e.kernel?.steps ?? {}).at(-1)))), tessellate: round1(median(steady.map((e) => e.kernel?.phases?.tessellate))), faces: round1(median(steady.map((e) => e.kernel?.phases?.faces))),
          edges: round1(median(steady.map((e) => e.kernel?.phases?.edges))), selectionEdges: round1(median(steady.map((e) => e.kernel?.phases?.selectionEdges))), checkpoint: round1(median(steady.map((e) => e.kernel?.phases?.checkpoint))),
          transfer: round1(median(steady.map((e) => e.kernel?.transferMs))), setMesh: round1(median(steady.map((e) => e.setMesh?.total))), creases: round1(median(steady.map((e) => e.setMesh?.creases))) },
        drag: { pointerEvents: drag.events.length, eventMedian: round1(median(drag.events)), eventMax: round1(Math.max(...drag.events)), frameMedian: round1(median(drag.frames)), frameMax: round1(Math.max(...drag.frames)), lastViewportMs: drag.instantMs, lastBuildMs: drag.instantBuildMs, instantFrames: drag.instant, exactShownDuringDrag: drag.shown, dragMs, releaseToExact: round1(afterRelease) },
        errors,
      };
      console.log(JSON.stringify({ [name]: results[name] }));
    } finally { await page.close(); }
  }
} finally {
  await server.close();
  await browser.close();
}
await mkdir('.cache', { recursive: true });
await writeFile('.cache/round-preview-benchmark.json', JSON.stringify({ mode, results }, null, 2));
console.log('SUMMARY', JSON.stringify(Object.fromEntries(Object.entries(results).map(([name, r]) => [name, { triangles: r.triangles, ...r.median, drag: r.drag }]))));
