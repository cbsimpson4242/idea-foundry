// What the interactions that should feel immediate cost in the browser (npm run bench:interaction-browser [-- label=file ...]):
// the real app on the production build (`npm run build` first; BENCH_MODE=development uses the dev server), one model at a time,
// project files and STEP files given on the command line (or BENCH_MODELS, comma-separated; each `label=path` or a bare path),
// falling back to the box and vented parts of tests/instant-preview-models.js. For each model:
//   open       the kernel's stages (kernel.js timing), the hand-over to the page and the viewport's mesh change (geometry, crease
//              lines, round outlines, line merge, first frame: canvas[data-set-mesh-ms]), and WebGL buffer uploads;
//   orbit      40 middle-button moves: frames drawn, main-thread milliseconds per frame (Three.js and the overlays), draw calls and
//              triangles per frame, programs linked;
//   hover      120 dispatched pointer moves over the model, timed synchronously: the first after the orbit (it rebuilds the
//              screen pick index) and the rest; the frame counters (raycasts, index rebuilds, hover updates, full renders);
//   pick       a click on the model (pointerdown, pointerup, click dispatched and timed) and the frame after it;
//   start      Fillet opened on every edge of the body with the most faces (its row clicked in the Browser), to the panel shown;
//   drag       Fillet on one convex straight edge, on one concave edge, and on the convex edge with a variable radius (no instant
//              proxy: BENCH_DRAGS picks among convex, concave, variable), each dragged 30 steps 25 ms apart:
//              main-thread time per pointer event and to the next frame, how many events showed the instant proxy, kernel builds
//              asked for and their stages, release to the exact preview, the exact preview's mesh change; a CPU profile of the
//              drag's main thread (top functions by self time); then OK: to the accepted model on screen.
// The kernel runs on several threads when the page is cross-origin isolated (the default; BENCH_ISOLATION=off removes the
// headers so the single-threaded engine runs instead, kernel.worker.js). Frame intervals and anything waiting for the GPU
// depend on the machine's graphics (headless Chromium here draws with SwiftShader, on the CPU): they are reported but are not
// what a desktop GPU gives; JavaScript time, draw calls, triangles and uploads do not depend on it.
// Run it alone on an idle host. Output: stdout (JSON lines) and BENCH_OUT (default .cache/interaction-browser/results.json).
// Model paths and labels appear only in that local output.
import { chromium } from 'playwright';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { instantPreviewProjects } from './instant-preview-models.js';
import { openProject, pickEdge, roundHandle, startRound, typeTimed } from './instant-preview-helpers.js';
import { chooseFile } from './asset-mesh-browser.js';

const mode = process.env.BENCH_MODE || 'production';
const isolation = process.env.BENCH_ISOLATION !== 'off';
// BENCH_PHASES=open,orbit,hover,pick,start,drag runs only those (open always runs).
const phases = new Set((process.env.BENCH_PHASES || 'orbit,hover,pick,start,drag').split(',').map((name) => name.trim()));
const OUT = process.env.BENCH_OUT || join('.cache', 'interaction-browser', 'results.json');
const r1 = (value) => (Number.isFinite(value) ? Math.round(value * 10) / 10 : value ?? null);
const stats = (values) => {
  const sorted = values.filter(Number.isFinite).sort((a, b) => a - b);
  if (!sorted.length) return null;
  const at = (q) => sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))];
  return { n: sorted.length, median: r1(at(0.5)), p90: r1(at(0.9)), max: r1(sorted.at(-1)) };
};

// ---- models -----------------------------------------------------------------------------------------------------------------------
const given = [...process.argv.slice(2), ...(process.env.BENCH_MODELS ? process.env.BENCH_MODELS.split(',') : [])].map((arg) => arg.trim()).filter(Boolean);
const models = [];
if (given.length) {
  given.forEach((arg, index) => {
    const at = arg.indexOf('=');
    const [label, path] = at > 0 ? [arg.slice(0, at), arg.slice(at + 1)] : [`model${index + 1}`, arg];
    models.push({ label, path, step: /\.(step|stp)$/i.test(path) });
  });
} else {
  const parts = await instantPreviewProjects();
  for (const name of ['box', 'vented']) models.push({ label: name, path: parts[name].path, count: parts[name].count });
}

// ---- page instrumentation (installed before the app loads) ------------------------------------------------------------------------
// WebGL calls on the viewport's canvas: draw calls, triangles asked for, buffer uploads and their bytes, programs linked.
function instrumentWebGL() {
  const zero = () => ({ draws: 0, triangles: 0, lineDraws: 0, uploads: 0, uploadBytes: 0, programs: 0 });
  globalThis.__gl = zero();
  globalThis.__glReset = () => { globalThis.__gl = zero(); };
  const main = (gl) => Boolean(gl.canvas?.closest?.('#viewport')) && gl.canvas === document.querySelector('canvas');
  for (const Context of [globalThis.WebGLRenderingContext, globalThis.WebGL2RenderingContext].filter(Boolean)) {
    const proto = Context.prototype;
    const wrap = (name, count) => {
      const original = proto[name];
      if (typeof original !== 'function') return;
      proto[name] = function (...args) { if (main(this)) count(this, args); return original.apply(this, args); };
    };
    const draw = (gl, mode, count) => {
      const s = globalThis.__gl; s.draws++;
      if (mode === gl.TRIANGLES) s.triangles += count / 3; else if (mode === gl.LINES || mode === gl.LINE_STRIP || mode === gl.LINE_LOOP) s.lineDraws++;
    };
    wrap('drawElements', (gl, [mode, count]) => draw(gl, mode, count));
    wrap('drawArrays', (gl, [mode, , count]) => draw(gl, mode, count));
    wrap('drawRangeElements', (gl, [mode, , , count]) => draw(gl, mode, count));
    wrap('drawElementsInstanced', (gl, [mode, count, , , instances]) => draw(gl, mode, count * instances));
    wrap('drawArraysInstanced', (gl, [mode, , count, instances]) => draw(gl, mode, count * instances));
    const bytes = (data) => (typeof data === 'number' ? data : data?.byteLength ?? 0);
    wrap('bufferData', (gl, [, data]) => { globalThis.__gl.uploads++; globalThis.__gl.uploadBytes += bytes(data); });
    wrap('bufferSubData', (gl, [, , data]) => { globalThis.__gl.uploads++; globalThis.__gl.uploadBytes += bytes(data); });
    wrap('linkProgram', () => { globalThis.__gl.programs++; });
  }
  // Main-thread tasks over 50 ms.
  globalThis.__longTasks = [];
  try { new PerformanceObserver((list) => { for (const entry of list.getEntries()) globalThis.__longTasks.push({ at: entry.startTime, ms: entry.duration }); }).observe({ type: 'longtask', buffered: true }); } catch { /* not supported */ }
}

const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || '/usr/bin/chromium', chromiumSandbox: true, headless: true, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const { createServer, preview } = await import('vite');
const server = mode === 'development'
  ? await createServer({ optimizeDeps: { include: ['replicad', 'replicad-opencascadejs'] }, server: { host: '127.0.0.1', port: 0, hmr: false } })
  : await preview({ preview: { host: '127.0.0.1', port: 0 } });
if (mode === 'development') await server.listen();
const origin = `http://127.0.0.1:${server.httpServer.address().port}`;

const counters = (page) => page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => {
  const c = globalThis.__frameCounters ?? {};
  resolve({ ...Object.fromEntries(Object.entries(c).map(([key, value]) => [key, Math.round(value * 10) / 10])), gl: { ...globalThis.__gl, triangles: Math.round(globalThis.__gl.triangles) } });
}))));
const resetCounters = (page) => page.evaluate(() => { const c = globalThis.__frameCounters; if (c) for (const key of Object.keys(c)) c[key] = 0; globalThis.__glReset(); globalThis.__longTasks.length = 0; });
const longTasks = (page) => page.evaluate(() => ({ count: globalThis.__longTasks.length, totalMs: Math.round(globalThis.__longTasks.reduce((sum, task) => sum + task.ms, 0)), maxMs: Math.round(Math.max(0, ...globalThis.__longTasks.map((task) => task.ms))) }));
const kernelTimings = (page, from) => page.evaluate((n) => (globalThis.__kernelTimings ?? []).slice(n).map((t) => {
  const steps = Object.values(t.steps ?? {});
  return { totalMs: Math.round(t.totalMs), cached: t.cached, replayed: steps.length, stepsMs: Math.round(steps.reduce((s, v) => s + v, 0)), lastStepMs: Math.round(steps.at(-1) ?? 0),
    phases: Object.fromEntries(Object.entries(t.phases ?? {}).map(([k, v]) => [k, Math.round(v)])), rebuilt: t.rebuilt?.length ?? 0, triangles: t.triangles, transferMs: Number.isFinite(t.transferMs) ? Math.round(t.transferMs * 10) / 10 : null };
}), from);
const timingCount = (page) => page.evaluate(() => (globalThis.__kernelTimings ?? []).length);
const requestCount = (page) => page.evaluate(() => globalThis.__kernelRequests ?? 0);
const setMeshMs = (page) => page.evaluate(() => JSON.parse(document.querySelector('canvas').dataset.setMeshMs || 'null'));
const settled = (page, timeout = 600000) => page.waitForFunction(() => !['working', 'loading'].includes(document.querySelector('#status').dataset.state), null, { timeout });

// A main-thread CPU profile while `run` runs: the top functions by self time.
async function profiled(page, run) {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Profiler.enable');
  await cdp.send('Profiler.setSamplingInterval', { interval: 200 });
  await cdp.send('Profiler.start');
  const value = await run();
  const { profile } = await cdp.send('Profiler.stop');
  await cdp.detach();
  const byId = new Map(profile.nodes.map((node) => [node.id, node]));
  const self = new Map();
  let total = 0;
  profile.samples.forEach((id, index) => {
    const node = byId.get(id);
    const ms = (profile.timeDeltas[index] ?? 0) / 1000;
    const name = node.callFrame.functionName || '(anonymous)';
    if (name === '(idle)' || name === '(program)') return;
    const key = `${name} ${node.callFrame.url.split('/').pop().replace(/-[\w]{8}\.js$/, '.js')}:${node.callFrame.lineNumber + 1}`;
    self.set(key, (self.get(key) ?? 0) + ms);
    total += ms;
  });
  // Who calls the three most expensive functions (their nearest application callers, by time).
  const parent = new Map();
  for (const node of profile.nodes) for (const child of node.children ?? []) parent.set(child, node.id);
  const ranked = [...self].sort((a, b) => b[1] - a[1]);
  const callers = {};
  for (const [hot] of ranked.slice(0, 3)) {
    const by = new Map();
    profile.samples.forEach((id, index) => {
      const node = byId.get(id);
      if (`${node.callFrame.functionName || '(anonymous)'} ${node.callFrame.url.split('/').pop().replace(/-[\w]{8}\.js$/, '.js')}:${node.callFrame.lineNumber + 1}` !== hot) return;
      const chain = [];
      for (let at = parent.get(id); at !== undefined && chain.length < 4; at = parent.get(at)) { const frame = byId.get(at).callFrame; if (frame.url) chain.push(`${frame.functionName || '(anonymous)'} ${frame.url.split('/').pop()}:${frame.lineNumber + 1}`); }
      const key = chain.join(' < ');
      by.set(key, (by.get(key) ?? 0) + (profile.timeDeltas[index] ?? 0) / 1000);
    });
    callers[hot] = [...by].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([key, ms]) => `${ms.toFixed(1)} ${key}`);
  }
  return { value, busyMs: Math.round(total), top: ranked.slice(0, 15).map(([key, ms]) => `${ms.toFixed(1)} ${key}`), callers };
}

async function openModel(page, model) {
  if (model.step) {
    await chooseFile(page, 'insert', 'step', { name: 'model.step', mimeType: 'application/step', buffer: await readFile(model.path) });
    await page.waitForSelector('#asset-panel:not([hidden])', { timeout: 600000 });
    await page.waitForFunction(() => { const d = JSON.parse(document.querySelector('#viewport').dataset.asset || 'null'); return d && d.ready && !d.busy; }, null, { timeout: 600000 });
    const before = await timingCount(page);
    const started = Date.now();
    await page.locator('#asset-ok').click();
    await page.waitForFunction((n) => (globalThis.__kernelTimings ?? []).length > n, before, { timeout: 600000 });
    await settled(page);
    return { wallMs: Date.now() - started, before };
  }
  const count = model.count ?? JSON.parse(await readFile(model.path, 'utf8')).document?.features?.length;
  const before = await timingCount(page);
  const started = Date.now();
  await openProject(page, model.path, count);
  await settled(page);
  return { wallMs: Date.now() - started, before };
}

// The largest body's edges, from the model the engine sent last (`?timing`).
const edgeCandidates = (page) => page.evaluate(() => {
  const mesh = globalThis.__kernelLastMesh;
  if (!mesh) return null;
  const faces = new Map();
  for (const face of mesh.faces) if (face.kind !== 'mesh' && face.kind !== 'surface') faces.set(face.body, (faces.get(face.body) ?? 0) + 1);
  const body = [...faces].sort((a, b) => b[1] - a[1])[0]?.[0];
  const length = (e) => Math.hypot(e.a[0] - e.b[0], e.a[1] - e.b[1], e.a[2] - e.b[2]);
  const edges = mesh.edges.filter((edge) => edge.body === body).sort((p, q) => length(q) - length(p)).map(({ key, a, m, b, convex, curve }) => ({ key, a, m, b, convex, curve }));
  return { body, faces: faces.get(body), edges };
});

async function dragRound(page, edges, label, { radiusType = null } = {}) {
  let picked = null;
  for (const edge of edges.slice(0, 8)) {
    try { await pickEdge(page, edge, edge.m); picked = edge; break; } catch { /* try the next edge */ }
  }
  if (!picked) return { error: `no ${label} edge could be picked` };
  await startRound(page, 'fillet');
  // A variable radius has no instant preview: every exact build the drag asks for is what the screen can show.
  if (radiusType) {
    await page.selectOption('#round-radius-type', radiusType);
    await settled(page);
  }
  const grip = await roundHandle(page, 'a');
  if (!grip) return { error: 'no handle' };
  await page.evaluate(() => {
    const canvas = document.querySelector('canvas');
    const status = document.querySelector('#status');
    globalThis.__drag = { events: [], frames: [], instant: 0, shown: new Set() };
    // One listener at a time: an earlier drag's would count every event twice.
    if (globalThis.__dragListener) window.removeEventListener('pointermove', globalThis.__dragListener, true);
    globalThis.__dragListener = () => {
      if (status.dataset.previewVolume) globalThis.__drag.shown.add(status.dataset.previewVolume);
      const t0 = performance.now();
      requestAnimationFrame(() => setTimeout(() => globalThis.__drag.frames.push(performance.now() - t0), 0));
      setTimeout(() => { globalThis.__drag.events.push(performance.now() - t0); if (canvas.dataset.instantPreview) globalThis.__drag.instant++; }, 0);
    };
    window.addEventListener('pointermove', globalThis.__dragListener, true);
  });
  const timingsBefore = await timingCount(page);
  const requestsBefore = await requestCount(page);
  await resetCounters(page);
  const scale = Number(process.env.BENCH_DRAG_SCALE) || 0.3;
  const { value: drag, busyMs, top, callers } = await profiled(page, async () => {
    await page.mouse.move(grip.x, grip.y);
    await page.mouse.down();
    for (let step = 1; step <= 30; step++) {
      const along = step * 1.5 * scale;
      await page.mouse.move(grip.x + grip.dx * along, grip.y + grip.dy * along);
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    const requestsDuring = await requestCount(page) - requestsBefore;
    const release = await page.evaluate(() => performance.now());
    await page.mouse.up();
    await settled(page);
    const afterRelease = await page.evaluate((t) => new Promise((resolve) => requestAnimationFrame(() => resolve(performance.now() - t))), release);
    return { requestsDuring, releaseToExactFrame: r1(afterRelease) };
  });
  const log = await page.evaluate(() => ({ ...globalThis.__drag, shown: globalThis.__drag.shown.size, instantMs: Number(document.querySelector('canvas').dataset.instantMs), instantBuildMs: Number(document.querySelector('canvas').dataset.instantBuildMs) }));
  const frame = await counters(page);
  const builds = await kernelTimings(page, timingsBefore);
  const exactMesh = await setMeshMs(page);
  const tasks = await longTasks(page);
  const state = await page.evaluate(() => ({ status: document.querySelector('#status').dataset.state, error: document.querySelector('#round-error')?.textContent?.trim() || '' }));
  const dragRecord = { edge: { curve: picked.curve, convex: picked.convex },
    drag: { pointerEvents: log.events.length, eventMs: stats(log.events), toFrameMs: stats(log.frames), instantEvents: log.instant, exactPicturesShownDuringDrag: log.shown, lastInstantViewportMs: log.instantMs, lastInstantBuildMs: log.instantBuildMs,
      kernelRequestsDuringDrag: drag.requestsDuring, releaseToExactFrame: drag.releaseToExactFrame, kernelBuilds: builds, exactSetMesh: exactMesh, counters: frame, longTasks: tasks, state,
      profileBusyMs: busyMs, profileTop: top, profileCallers: callers } };
  // The typed sizes and OK may fail on an edge the kernel cannot round at those sizes: the drag's numbers are kept.
  try {
  // Two typed sizes: the exact preview timed from the input event (no proxy pacing); the second is warm.
  const typed = [];
  const size = Number(await page.locator('#round-size').inputValue()) || 1;
  for (const value of [size * 0.9, size * 0.8]) {
    const entry = await typeTimed(page, '#round-size', String(+value.toFixed(3)));
    typed.push({ value: entry.value, handler: r1(entry.handler), firstFrame: r1(entry.firstFrame), exact: r1(entry.exact), instant: entry.instant, kernelTotal: r1(entry.kernel?.totalMs), transferMs: r1(entry.kernel?.transferMs), setMesh: entry.setMesh, state: entry.state });
  }
  // OK.
  const okBefore = await timingCount(page);
  // Clicked in the page (a Playwright click waits for the button to be actionable first, which would be timed too).
  const okStarted = await page.evaluate(() => { const t = performance.now(); document.querySelector('#round-ok').click(); return t; });
  await page.waitForFunction(() => document.querySelector('#status').dataset.rounding !== 'true', null, { timeout: 120000 });
  await settled(page);
  const okMs = await page.evaluate((t) => new Promise((resolve) => requestAnimationFrame(() => resolve(performance.now() - t))), okStarted);
  const ok = { toFrameMs: r1(okMs), kernel: await kernelTimings(page, okBefore), setMesh: await setMeshMs(page) };
  return { ...dragRecord, typed, ok };
  } catch (error) {
    await page.keyboard.press('Escape').catch(() => {});
    return { ...dragRecord, okError: error.message.split('\n')[0] };
  }
}

const results = { startedAt: new Date().toISOString(), mode, isolation, models: {} };
try {
  for (const model of models) {
    const record = results.models[model.label] = {};
    const context = await browser.newContext({ viewport: { width: 1600, height: 1000 } });
    if (!isolation) await context.route('**/*', async (route) => {
      const response = await route.fetch();
      const headers = { ...response.headers() };
      delete headers['cross-origin-opener-policy']; delete headers['cross-origin-embedder-policy'];
      await route.fulfill({ response, headers });
    });
    await context.addInitScript(instrumentWebGL);
    const page = await context.newPage();
    page.setDefaultTimeout(600000);
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    try {
      await page.goto(`${origin}/?timing`);
      await page.waitForSelector('#status[data-state="ready"]', { timeout: 120000 });
      record.engine = await page.evaluate(() => ({ isolated: globalThis.crossOriginIsolated, threads: navigator.hardwareConcurrency }));
      // Open.
      await resetCounters(page);
      const opened = await openModel(page, model);
      record.open = { wallMs: opened.wallMs, kernel: (await kernelTimings(page, opened.before)).at(-1), setMesh: await setMeshMs(page), gl: (await counters(page)).gl, longTasks: await longTasks(page) };
      record.triangles = Number(await page.locator('canvas').getAttribute('data-triangles'));
      console.log(JSON.stringify({ [model.label]: { open: record.open } }));
      const box = await page.locator('canvas').boundingBox();
      const centre = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
      // Orbit: 40 middle-button moves.
      if (phases.has('orbit')) {
      await page.mouse.move(centre.x, centre.y);
      await resetCounters(page);
      await page.evaluate(() => { globalThis.__orbit = []; window.addEventListener('pointermove', () => { const t0 = performance.now(); requestAnimationFrame(() => globalThis.__orbit.push(performance.now() - t0)); }, true); });
      const orbitProfile = await profiled(page, async () => {
        await page.mouse.down({ button: 'middle' });
        for (let i = 1; i <= 40; i++) { await page.mouse.move(centre.x + i * 4, centre.y + i * 1.5); await new Promise((resolve) => setTimeout(resolve, 16)); }
        await page.mouse.up({ button: 'middle' });
      });
      const orbit = await counters(page);
      const orbitFrames = await page.evaluate(() => globalThis.__orbit);
      record.orbit = { frames: orbit.frames, frameJsMs: r1(orbit.frames ? orbit.frameMs / orbit.frames : null), drawCallsPerFrame: r1(orbit.frames ? orbit.gl.draws / orbit.frames : null),
        lineDrawsPerFrame: r1(orbit.frames ? orbit.gl.lineDraws / orbit.frames : null), trianglesPerFrame: Math.round(orbit.frames ? orbit.gl.triangles / orbit.frames : 0), uploads: orbit.gl.uploads, uploadKiB: Math.round(orbit.gl.uploadBytes / 1024),
        programsLinked: orbit.gl.programs, raycasts: orbit.raycasts, eventToFrameMs_gpuDependent: stats(orbitFrames), longTasks: await longTasks(page),
        profileBusyMs: orbitProfile.busyMs, profileTop: orbitProfile.top.slice(0, 8), profileCallers: orbitProfile.callers };
      }
      // Hover: 120 dispatched moves; the first follows the orbit, so it rebuilds the pick index.
      if (phases.has('hover')) {
      await resetCounters(page);
      const hover = await page.evaluate(async ({ box }) => {
        const times = [];
        for (let i = 0; i < 120; i++) {
          const x = box.x + box.width * (0.3 + 0.4 * ((i * 37) % 120) / 120), y = box.y + box.height * (0.3 + 0.4 * ((i * 53) % 120) / 120);
          const target = document.elementFromPoint(x, y);
          const started = performance.now();
          target.dispatchEvent(new PointerEvent('pointermove', { clientX: x, clientY: y, bubbles: true, pointerType: 'mouse', pointerId: 1, isPrimary: true }));
          times.push(performance.now() - started);
          if (i % 20 === 19) await new Promise((resolve) => setTimeout(resolve, 0));
        }
        return times;
      }, { box });
      const hoverCounters = await counters(page);
      record.hover = { firstMs: r1(hover[0]), restMs: stats(hover.slice(1)), counters: { ...hoverCounters, gl: { draws: hoverCounters.gl.draws, uploads: hoverCounters.gl.uploads, uploadKiB: Math.round(hoverCounters.gl.uploadBytes / 1024) } } };
      }
      // Pick: one click at the centre (pointerdown, pointerup, click), then the frame.
      if (phases.has('pick')) {
      await resetCounters(page);
      const pick = await page.evaluate(async ({ x, y }) => {
        const target = document.elementFromPoint(x, y);
        const init = { clientX: x, clientY: y, bubbles: true, cancelable: true, pointerType: 'mouse', pointerId: 1, isPrimary: true, button: 0, buttons: 1 };
        const time = (run) => { const t = performance.now(); run(); return performance.now() - t; };
        const down = time(() => target.dispatchEvent(new PointerEvent('pointerdown', init)));
        const up = time(() => target.dispatchEvent(new PointerEvent('pointerup', { ...init, buttons: 0 })));
        const click = time(() => target.dispatchEvent(new MouseEvent('click', { ...init, buttons: 0 })));
        const t0 = performance.now();
        await new Promise((resolve) => requestAnimationFrame(() => setTimeout(resolve, 0)));
        return { downMs: down, upMs: up, clickMs: click, toFrameMs: performance.now() - t0, selected: document.querySelector('#viewport').dataset.preselectEntity || '' };
      }, centre);
      record.pick = { ...Object.fromEntries(Object.entries(pick).map(([k, v]) => [k, typeof v === 'number' ? r1(v) : v])), counters: await counters(page) };
      }
      await page.keyboard.press('Escape');
      await page.mouse.move(box.x + 4, box.y + 4);
      await settled(page);
      console.log(JSON.stringify({ [model.label]: { orbit: record.orbit, hover: record.hover, pick: record.pick } }));
      const candidates = await edgeCandidates(page);
      record.editedBody = candidates ? { faces: candidates.faces, edges: candidates.edges.length } : null;
      // Start: Fillet on all edges of the body (its Browser row), to the panel shown and the frame after.
      if (candidates?.body && phases.has('start')) {
        const row = page.locator(`.body-row[data-body="${candidates.body}"]`).first();
        if (await row.count()) {
          await row.click();
          await resetCounters(page);
          const requests = await requestCount(page);
          const { value: [started, shown], busyMs: startBusyMs, top: startTop, callers: startCallers } = await profiled(page, async () => {
            const at = await page.evaluate(() => { const t = performance.now(); document.querySelector('#tool-round').click(); return t; });
            await page.waitForFunction(() => document.querySelector('#status').dataset.rounding === 'true', null, { timeout: 120000 });
            return [at, await page.evaluate((t) => new Promise((resolve) => requestAnimationFrame(() => resolve(performance.now() - t))), at)];
          });
          await settled(page);
          const settledMs = await page.evaluate((t) => performance.now() - t, started);
          record.start = { toPanelFrameMs: r1(shown), toSettledMs: r1(settledMs), edges: await page.locator('#round-edges').textContent(), kernelRequests: (await requestCount(page)) - requests, longTasks: await longTasks(page), counters: await counters(page),
            profileBusyMs: startBusyMs, profileTop: startTop.slice(0, 8), profileCallers: startCallers };
          await page.keyboard.press('Escape');
          await page.waitForFunction(() => document.querySelector('#status').dataset.rounding !== 'true', null, { timeout: 120000 });
          await page.keyboard.press('Escape');
          await settled(page);
        } else record.start = { error: 'no Browser row for the body' };
        console.log(JSON.stringify({ [model.label]: { start: record.start } }));
      }
      if (candidates?.body && phases.has('drag')) {
        // Drags.
        const convex = candidates.edges.filter((edge) => edge.convex && edge.curve === 'LINE');
        const concave = candidates.edges.filter((edge) => edge.convex === false);
        // BENCH_DRAGS=convex,concave,variable picks the drags (variable: the convex edge with a variable radius, no instant preview).
        const drags = new Set((process.env.BENCH_DRAGS || 'convex,concave,variable').split(',').map((name) => name.trim()));
        for (const [name, list, options] of [['convex', convex], ['concave', concave], ['variable', convex, { radiusType: 'variable' }]]) {
          if (!drags.has(name)) continue;
          if (!list.length) { record[`drag-${name}`] = { error: `no ${name} edge` }; continue; }
          try { record[`drag-${name}`] = await dragRound(page, list, name, options); }
          catch (error) { record[`drag-${name}`] = { error: error.message.split('\n')[0] }; await page.keyboard.press('Escape').catch(() => {}); }
          if (record[`drag-${name}`]?.ok) { await page.keyboard.press('Control+z'); await settled(page); }
          console.log(JSON.stringify({ [model.label]: { [`drag-${name}`]: record[`drag-${name}`] } }));
        }
      }
    } catch (error) {
      record.error = error.message.split('\n')[0];
      console.log(JSON.stringify({ [model.label]: { error: record.error } }));
    } finally {
      record.errors = errors;
      await context.close();
    }
  }
} finally {
  await server.close();
  await browser.close();
}
await mkdir(dirname(OUT), { recursive: true });
await writeFile(OUT, JSON.stringify(results, null, 1));
console.log(`written ${OUT} (${basename(OUT)})`);
