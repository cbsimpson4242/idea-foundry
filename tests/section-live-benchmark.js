// Benchmark: how fast Section Analysis follows the plane on a given project, in the built app (run `npm run build` first).
//
//   npm run bench:section-live -- path/to/model.foundry.json
//   SECTION_PLANE=XZ SECTION_OFFSET=40 npm run bench:section-live -- path/to/model.foundry.json
//
// It opens the project, starts Section on an origin plane at SECTION_OFFSET (default 100 mm), then measures, for a few Offset
// changes: (1) the time from the change to the first animation frame whose drawn planes (canvas[data-analysis]) are the new
// plane (origin · normal = the Offset, for an origin plane without Flip), and (2) the time to the exact caps and area; and, for a drag of the ↕ handle over 40 pointer moves, how many animation
// frames showed the plane of the latest move and the longest gap between frames drawn. Prints one JSON line per measurement.
// A model that takes minutes to build is fine: every wait allows for it (BENCH_TIMEOUT_MINUTES, default 30).
import { chromium } from 'playwright';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { armFileChooser } from './file-chooser.js';

const file = process.argv[2];
if (!file) { console.error('usage: node tests/section-live-benchmark.js <project.foundry.json>'); process.exit(2); }
const plane = process.env.SECTION_PLANE || 'XY', base = Number(process.env.SECTION_OFFSET ?? 100);
const timeout = Number(process.env.BENCH_TIMEOUT_MINUTES || 30) * 60000;
const steps = JSON.parse(await readFile(file, 'utf8')).document.features.length;

// Every animation frame: when, and the planes the viewport was given (and, where the viewport has the hook, every frame it drew).
function sampler() {
  delete window.showSaveFilePicker; delete window.showOpenFilePicker;
  window.__frames = []; window.__drawnFrames = []; window.__moves = [];
  const sample = () => {
    const canvas = document.querySelector('canvas[data-analysis]');
    if (canvas && window.__sampling) {
      const data = JSON.parse(canvas.dataset.analysis || '{}');
      window.__frames.push({ at: performance.now(), planes: (data.planes ?? []).map((p) => p.origin.reduce((sum, x, i) => sum + x * p.normal[i], 0)), provisional: Boolean(data.provisional), caps: (data.caps ?? []).length });
    }
    requestAnimationFrame(sample);
  };
  requestAnimationFrame(sample);
  window.addEventListener('pointermove', (event) => {
    if (!event.target.closest?.('#section-handles')) return;
    const s = JSON.parse(document.querySelector('#viewport').dataset.solidAnalysis || 'null');
    window.__moves.push({ at: performance.now(), offset: s?.params.offset });
  });
}

const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || '/usr/bin/chromium', chromiumSandbox: true, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const { preview } = await import('vite');
const server = await preview({ preview: { host: '127.0.0.1', port: 0 } });
const page = await browser.newPage({ viewport: { width: 1280, height: 860 } });
const report = (what, value) => console.log(JSON.stringify({ what, ...value }));
try {
  await page.addInitScript(sampler);
  await page.goto('http://127.0.0.1:' + server.httpServer.address().port);
  await page.waitForSelector('#status[data-state="ready"]', { timeout });
  await armFileChooser(page);
  const chooser = page.waitForEvent('filechooser');
  await page.keyboard.press('Control+o');
  await (await chooser).setFiles(resolve(file));
  let at = Date.now();
  await page.waitForFunction((n) => { const s = document.querySelector('#status'); return s.dataset.state === 'ready' && s.dataset.tool === 'idle' && JSON.parse(s.dataset.features || '[]').length === n; }, steps, { timeout, polling: 1000 });
  report('opened', { ms: Date.now() - at, bodies: Number(await page.locator('#status').getAttribute('data-bodies')) });
  await page.mouse.move(8, 8);
  await page.locator('#inspect-menu-button').click(); await page.locator('#inspect-menu-section').click();
  await page.locator('#section-support').selectOption('origin:' + plane);
  at = Date.now();
  await page.locator('#section-offset').fill(String(base)); await page.locator('#section-offset').blur();
  const exact = (o) => page.waitForFunction(([o]) => {
    const s = JSON.parse(document.querySelector('#viewport').dataset.solidAnalysis || 'null'), a = JSON.parse(document.querySelector('canvas').dataset.analysis || '{}');
    return s && !s.busy && !s.error && s.section && Math.abs((a.planes?.[0] ? a.planes[0].origin.reduce((sum, x, i) => sum + x * a.planes[0].normal[i], 0) : NaN) - o) < 1e-6 && !a.provisional;
  }, [o], { timeout, polling: 'raf' });
  await exact(base);
  const area = async () => page.locator('#viewport').evaluate((e) => JSON.parse(e.dataset.solidAnalysis).section.reduce((sum, f) => sum + f.area, 0));
  report('first section', { ms: Date.now() - at, offset: base, area: await area() });
  await page.evaluate(() => { window.__sampling = true; });

  // (1) and (2): one Offset change at a time.
  for (const offset of [base + 1, base + 2, base - 1, base + 5, base - 3]) {
    const timing = await page.evaluate(([offset, limit]) => new Promise((done, fail) => {
      const input = document.querySelector('#section-offset'), started = performance.now();
      let plane = null;
      const check = () => {
        const now = performance.now(), a = JSON.parse(document.querySelector('canvas').dataset.analysis || '{}'), s = JSON.parse(document.querySelector('#viewport').dataset.solidAnalysis || 'null');
        const here = Math.abs((a.planes?.[0] ? a.planes[0].origin.reduce((sum, x, i) => sum + x * a.planes[0].normal[i], 0) : NaN) - offset) < 1e-6;
        if (here && plane === null) plane = now - started;
        if (here && !a.provisional && s && !s.busy && s.section) { done({ planeMs: plane, exactMs: now - started }); return; }
        if (now - started > limit) { fail(new Error('no exact section for ' + offset)); return; }
        requestAnimationFrame(check);
      };
      input.value = String(offset); input.dispatchEvent(new Event('change', { bubbles: true }));
      requestAnimationFrame(check);
    }), [offset, timeout]);
    report('offset change', { offset, ...timing, area: await area() });
  }

  // BENCH_PROFILE=1: where the main thread spends five Offset changes (CPU profile, self time per function).
  if (process.env.BENCH_PROFILE) {
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Profiler.enable'); await cdp.send('Profiler.setSamplingInterval', { interval: 200 }); await cdp.send('Profiler.start');
    for (const offset of [base + 3, base + 4, base + 6, base + 7, base + 8]) {
      await page.evaluate(([offset]) => new Promise((done) => {
        const input = document.querySelector('#section-offset');
        input.value = String(offset); input.dispatchEvent(new Event('change', { bubbles: true }));
        const check = () => { const a = JSON.parse(document.querySelector('canvas').dataset.analysis || '{}'), s = JSON.parse(document.querySelector('#viewport').dataset.solidAnalysis || 'null'); if (Math.abs((a.planes?.[0] ? a.planes[0].origin.reduce((sum, x, i) => sum + x * a.planes[0].normal[i], 0) : NaN) - offset) < 1e-6 && !a.provisional && s && !s.busy && s.section) done(); else requestAnimationFrame(check); };
        requestAnimationFrame(check);
      }), [offset]);
    }
    const { profile } = await cdp.send('Profiler.stop');
    const self = new Map(), total = profile.endTime - profile.startTime;
    const dt = new Map(); profile.samples.forEach((id, i) => dt.set(id, (dt.get(id) ?? 0) + (profile.timeDeltas[i] ?? 0)));
    const byId = new Map(profile.nodes.map((n) => [n.id, n]));
    for (const [id, us] of dt) { const f = byId.get(id).callFrame; const key = `${f.functionName || '(anon)'} ${f.url.split('/').pop()}:${f.lineNumber + 1}:${f.columnNumber + 1}`; self.set(key, (self.get(key) ?? 0) + us); }
    // Inclusive time: each sample counts for every function on its stack.
    const parent = new Map(); for (const n of profile.nodes) for (const c of n.children ?? []) parent.set(c, n.id);
    const inclusive = new Map();
    for (const [id, us] of dt) { const seen = new Set(); for (let at = id; at !== undefined; at = parent.get(at)) { const f = byId.get(at).callFrame; const key = `${f.functionName || '(anon)'} ${f.url.split('/').pop()}:${f.lineNumber + 1}:${f.columnNumber + 1}`; if (seen.has(key)) continue; seen.add(key); inclusive.set(key, (inclusive.get(key) ?? 0) + us); } }
    const top = (map) => [...map].sort((a, b) => b[1] - a[1]).slice(0, 40).map(([k, us]) => `${(us / 1000).toFixed(0)} ms ${k}`);
    report('profile', { totalMs: Math.round(total / 1000), self: top(self), inclusive: top(inclusive) });
  }

  // (3) a drag of the offset handle.
  await page.locator('#section-offset').fill(String(base + 0.317)); await page.locator('#section-offset').blur();
  await exact(base + 0.317);
  const handle = await page.locator('#section-handles [data-axis="offset"]').boundingBox();
  const x = handle.x + handle.width / 2, y = handle.y + handle.height / 2;
  await page.evaluate(() => { window.__moves = []; window.__frames = []; window.__drawnFrames = []; });
  await page.mouse.move(x, y); await page.mouse.down();
  for (let step = 1; step <= 40; step++) await page.mouse.move(x, y - step);
  await page.mouse.up();
  const released = await page.evaluate(() => performance.now());
  const final = await page.locator('#viewport').evaluate((e) => JSON.parse(e.dataset.solidAnalysis).params.offset);
  await exact(final);
  const settled = await page.evaluate(() => performance.now());
  const { moves, frames, drawnFrames } = await page.evaluate(() => ({ moves: window.__moves, frames: window.__frames, drawnFrames: window.__drawnFrames }));
  const first = moves[0]?.at ?? 0, last = moves.at(-1)?.at ?? 0;
  const during = frames.filter((f) => f.at >= first && f.at <= last + 1);
  const atPointer = during.filter((f) => { const latest = moves.filter((m) => m.at < f.at).at(-1); return latest && f.planes.length && Math.abs(f.planes[0] - latest.offset) < 1e-6; }).length;
  const gaps = (list) => list.slice(1).reduce((most, f, i) => Math.max(most, f.at - list[i].at), 0);
  const drawnDuring = drawnFrames.filter((f) => f.at >= first && f.at <= last + 1);
  report('drag', {
    moves: moves.length, offsets: [...new Set(moves.map((m) => m.offset))], dragMs: Math.round(last - first),
    animationFrames: during.length, framesAtPointerPlane: atPointer, longestAnimationFrameGapMs: Math.round(gaps(during)),
    viewportFramesDrawn: drawnDuring.length, longestDrawnFrameGapMs: drawnDuring.length ? Math.round(gaps(drawnDuring)) : null,
    exactAfterReleaseMs: Math.round(settled - released), final, area: await area(),
  });
} finally {
  await page.close(); await new Promise((r) => server.httpServer.close(r)); await browser.close();
}
