// Benchmark: how long a project takes to come back, in the built app (run `npm run build` first).
//
//   npm run bench:open-cache -- path/to/model.foundry.json
//   BENCH_ENGINE=single npm run bench:open-cache -- path/to/model.foundry.json     the single-threaded engine
//   BENCH_PHASES=open npm run bench:open-cache -- path/to/model.foundry.json       only the first open
//
// In one browser profile (one IndexedDB, as one person's browser): (1) open the file in a fresh page; (2) Ctrl+R, until the model
// is back; (3) close the page, open a new one and open the same file again; then, when the model came back from the geometry cache,
// (4) add a box at the end of the timeline (it must cost that step alone) and (5) start Inspect ▸ Section Analysis (the analysis
// worker must be handed the engine's exact bodies). Each phase prints one JSON line: wall time, what the kernel worker did
// (`?timing`: steps replayed and cached, kernel time, meshing, the reply's transfer), when the reply reached the page and when the
// page was settled after it, the status texts seen while it ran, and a digest of the model (per body: id, volume, faces,
// triangles; failed steps; the Browser tree) so the phases can be compared. BENCH_OUT (default .cache/open-cache/results.json)
// receives everything, including per-step kernel times. A model that takes minutes to build is fine (BENCH_TIMEOUT_MINUTES,
// default 30).
import { chromium } from 'playwright';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { armFileChooser } from './file-chooser.js';
import { originPlane } from './origin-pick.js';

const file = process.argv[2];
if (!file) { console.error('usage: node tests/open-cache-benchmark.js <project.foundry.json>'); process.exit(2); }
const timeout = Number(process.env.BENCH_TIMEOUT_MINUTES || 30) * 60000;
const phases = new Set((process.env.BENCH_PHASES || 'open,reload,reopen,edit,section').split(',').map((word) => word.trim()));
const out = process.env.BENCH_OUT || '.cache/open-cache/results.json';
const steps = JSON.parse(await readFile(file, 'utf8')).document.features.length;

// What the page and its workers do: every message posted to a worker (kind), every reply of the modeling worker (when, and whether
// it carried a mesh or progress), and every status text, with its time.
function instrument(single) {
  delete window.showSaveFilePicker; delete window.showOpenFilePicker;
  window.__posts = []; window.__replies = []; window.__texts = [];
  const Native = window.Worker;
  window.Worker = class extends Native {
    constructor(url, options) {
      const name = options?.name ?? 'analysis';
      super(url, single && name === 'occt-model' ? { ...options, name: 'occt-single' } : options);
      this.__name = name;
      this.addEventListener('message', ({ data }) => {
        if (this.__name === 'analysis') return;
        window.__replies.push({ at: performance.now(), id: data?.id ?? null, type: data?.type ?? (data?.mesh !== undefined ? 'mesh' : data?.progress ? 'progress' : data?.error ? 'error' : 'other') });
      });
    }
    postMessage(message, transfer) { window.__posts.push({ at: performance.now(), worker: this.__name, kind: message?.kind ?? 'evaluate', bodies: Array.isArray(message?.bodies) }); return super.postMessage(message, transfer); }
  };
  const watch = () => {
    const status = document.querySelector('#status');
    if (!status) { requestAnimationFrame(watch); return; }
    new MutationObserver(() => {
      const text = status.textContent.trim();
      if (text && text !== window.__texts.at(-1)?.text) window.__texts.push({ at: performance.now(), text });
    }).observe(status, { subtree: true, childList: true, characterData: true });
  };
  watch();
}

// The model on screen, in a form two phases can be compared by.
const digest = (page) => page.evaluate(() => {
  const s = document.querySelector('#status').dataset;
  const mesh = globalThis.__kernelLastMesh ?? null;
  const bodies = mesh ? mesh.bodies.map((body) => {
    const faces = mesh.faces.filter((face) => face.body === body.id);
    return { id: body.id, volume: body.volume, faces: faces.length, triangles: faces.reduce((sum, face) => sum + face.count, 0) };
  }) : null;
  const tree = [...document.querySelectorAll('#browser [data-body], #browser .browser-row, #browser li')].map((row) => row.textContent.trim().replace(/\s+/g, ' ')).filter(Boolean);
  return {
    bodies: Number(s.bodies ?? 0), volume: Number(s.volume ?? 0), perBody: bodies,
    failed: JSON.parse(s.featureStates || '[]').map((state, index) => (state?.status === 'error' ? { index, error: state.error } : null)).filter(Boolean),
    tree, faceRefs: mesh ? mesh.faces.filter((face) => face.ref).length : null,
    triangles: mesh ? mesh.triangles.length / 3 : null,
    // Every array and record of the mesh, hashed: two phases with the same hash got the same model.
    hash: mesh ? [mesh.vertices, mesh.normals, mesh.triangles].map((array) => { let h = 0x811c9dc5; const bytes = new Uint8Array(array.buffer, array.byteOffset, array.byteLength); for (let i = 0; i < bytes.length; i++) h = Math.imul(h ^ bytes[i], 0x01000193); return (h >>> 0).toString(16); }).join('.')
      + '.' + (() => { const text = JSON.stringify({ faces: mesh.faces, edges: mesh.edges, selectionEdges: mesh.selectionEdges, bodies: mesh.bodies, assembly: mesh.assembly ?? null, projections: mesh.sketchProjections ?? null, boundary: mesh.boundaryCells ?? null }); let h = 0x811c9dc5; for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193); return `${text.length}:${(h >>> 0).toString(16)}`; })() : null,
  };
});
// A face picked in the middle of the view: the reference the selection holds.
let pickAt = null;
const pick = async (page) => {
  const canvas = await page.locator('canvas').boundingBox();
  const selected = () => page.locator('#viewport').getAttribute('data-select-state');
  const empty = await selected();
  let picked = null;
  // The first of a few points that picks something, then always that point.
  for (const [x, y] of pickAt ? [pickAt] : [[0.5, 0.5], [0.45, 0.5], [0.55, 0.5], [0.5, 0.45], [0.5, 0.55], [0.4, 0.5], [0.6, 0.5], [0.5, 0.4], [0.5, 0.6]]) {
    await page.mouse.click(canvas.x + canvas.width * x, canvas.y + canvas.height * y);
    await page.waitForTimeout(200);
    const now = await selected();
    if (now !== empty) { pickAt = [x, y]; picked = now; break; }
  }
  await page.keyboard.press('Escape');
  await page.mouse.move(8, 8);
  return picked;
};
// The geometry cache's notes (geometry-cache.js), once it has written the open document (or after `ms`).
const written = (page, ms = 120000) => page.waitForFunction(() => (globalThis.__geometryCacheLog ?? []).some((note) => note.written?.kind === 'result' || note.dropped), null, { timeout: ms, polling: 250 })
  .then(() => page.evaluate(() => globalThis.__geometryCacheLog), () => page.evaluate(() => globalThis.__geometryCacheLog ?? null));
const settled = (page) => page.waitForFunction((n) => {
  const s = document.querySelector('#status');
  return s.dataset.state === 'ready' && s.dataset.tool === 'idle' && JSON.parse(s.dataset.features || '[]').length === n;
}, steps, { timeout, polling: 250 });

const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || '/usr/bin/chromium', chromiumSandbox: true, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const { createServer, preview } = await import('vite');
// BENCH_SERVER=development: the Vite dev server (readable names in a profile; it keeps no shapes, so every open rebuilds).
const development = process.env.BENCH_SERVER === 'development';
const server = development ? await createServer({ optimizeDeps: { include: ['replicad', 'replicad-opencascadejs'] }, server: { host: '127.0.0.1', port: 0, hmr: false } }) : await preview({ preview: { host: '127.0.0.1', port: 0 } });
if (development) await server.listen();
const origin = `http://127.0.0.1:${server.httpServer.address().port}/?timing`;
const context = await browser.newContext({ viewport: { width: 1280, height: 860 } });
await context.addInitScript(instrument, process.env.BENCH_ENGINE === 'single');
const results = { file: 'given by hand', steps, engine: process.env.BENCH_ENGINE || 'default', phases: [] };
const report = (what, value) => { results.phases.push({ what, ...value }); const { stepTimes, digest, ...shown } = value; console.log(JSON.stringify({ what, ...shown, ...(digest ? { digest: { bodies: digest.bodies, failed: digest.failed.length, triangles: digest.triangles, hash: digest.hash, picked: digest.picked } } : {}) })); };

// What the page saw from `since` (performance.now() of this page) until now.
const observe = async (page, since, wallMs) => page.evaluate(([since, wallMs]) => {
  const timings = (globalThis.__kernelTimings ?? []).filter((t) => t.postedAt - performance.timeOrigin >= since - 1);
  const big = timings.reduce((a, b) => (!a || b.totalMs > a.totalMs ? b : a), null);
  const replies = window.__replies.filter((r) => r.at >= since);
  const meshes = replies.filter((r) => r.type === 'mesh');
  const lastMesh = meshes.at(-1)?.at ?? null;
  return {
    evaluations: timings.length,
    replayed: timings.reduce((sum, t) => sum + Object.keys(t.steps).length, 0),
    cached: big?.cached ?? null,
    kernelMs: Math.round(timings.reduce((sum, t) => sum + t.totalMs, 0)),
    stepsMs: Math.round(timings.reduce((sum, t) => sum + Object.values(t.steps).reduce((a, b) => a + b, 0), 0)),
    meshMs: Math.round(timings.reduce((sum, t) => sum + (t.phases.mesh ?? 0), 0)),
    checkpointMs: Math.round(timings.reduce((sum, t) => sum + (t.phases.checkpoint ?? 0), 0)),
    transferMs: Math.round(timings.reduce((sum, t) => sum + (t.transferMs ?? 0), 0)),
    progressMessages: replies.filter((r) => r.type === 'progress').length,
    lastReplyMs: lastMesh === null ? null : Math.round(lastMesh - since),
    afterReplyMs: lastMesh === null ? null : Math.round(since + wallMs - lastMesh),
    texts: window.__texts.filter((t) => t.at >= since).map((t) => `${Math.round(t.at - since)} ms: ${t.text}`).slice(0, 60),
    posts: window.__posts.filter((p) => p.at >= since).map((p) => `${p.worker}:${p.kind}${p.bodies ? '+bodies' : ''}`),
    stepTimes: big ? big.steps : null,
  };
}, [since, wallMs]);

// BENCH_PROFILE=1: where the page's main thread spends the open (CPU profile of the first open, self and inclusive time per
// function; idle time left out).
async function profiled(page, run) {
  if (!process.env.BENCH_PROFILE) return run();
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Profiler.enable'); await cdp.send('Profiler.setSamplingInterval', { interval: 500 }); await cdp.send('Profiler.start');
  const result = await run();
  const { profile } = await cdp.send('Profiler.stop');
  const dt = new Map(); profile.samples.forEach((id, i) => dt.set(id, (dt.get(id) ?? 0) + (profile.timeDeltas[i] ?? 0)));
  const byId = new Map(profile.nodes.map((n) => [n.id, n]));
  const name = (f) => `${f.functionName || '(anon)'} ${f.url.split('/').pop()}:${f.lineNumber + 1}:${f.columnNumber + 1}`;
  const self = new Map(), inclusive = new Map(), parent = new Map();
  for (const n of profile.nodes) for (const c of n.children ?? []) parent.set(c, n.id);
  for (const [id, us] of dt) {
    const f = byId.get(id).callFrame;
    if (f.functionName === '(idle)' || f.functionName === '(program)') continue;
    self.set(name(f), (self.get(name(f)) ?? 0) + us);
    const seen = new Set();
    for (let at = id; at !== undefined; at = parent.get(at)) { const key = name(byId.get(at).callFrame); if (seen.has(key)) continue; seen.add(key); inclusive.set(key, (inclusive.get(key) ?? 0) + us); }
  }
  const top = (map) => [...map].sort((a, b) => b[1] - a[1]).slice(0, 30).map(([k, us]) => `${(us / 1000).toFixed(0)} ms ${k}`);
  report('main-thread profile of the open', { busyMs: Math.round([...self.values()].reduce((a, b) => a + b, 0) / 1000), self: top(self), inclusive: top(inclusive) });
  return result;
}
const openFile = (page) => profiled(page, async () => {
  await armFileChooser(page);
  const chooser = page.waitForEvent('filechooser');
  await page.keyboard.press('Control+o');
  const since = await page.evaluate(() => performance.now());
  const at = Date.now();
  await (await chooser).setFiles(resolve(file));
  await settled(page);
  const wallMs = Date.now() - at;
  return { wallMs, ...(await observe(page, since, wallMs)), digest: { ...(await digest(page)), picked: await pick(page) } };
});

try {
  let page = await context.newPage();
  const engineReady = Date.now();
  await page.goto(origin);
  await page.waitForSelector('#status[data-state="ready"]', { timeout });
  report('engine ready', { wallMs: Date.now() - engineReady });
  const first = await openFile(page);
  report('open (fresh page)', first);
  report('geometry cache after the open', { notes: await written(page) });
  if (phases.has('reload')) {
    // Ctrl+R: the page reloads at once and brings the document back by itself (recovery-ui.js); timed to the settled model.
    await page.mouse.move(8, 8);
    const at = Date.now();
    const loaded = page.waitForEvent('load', { timeout: 60000 });
    await page.keyboard.press('Control+r');
    await loaded;
    await page.waitForSelector('#status[data-state="ready"]', { timeout });
    await settled(page);
    const wallMs = Date.now() - at;
    report('Ctrl+R', { wallMs, ...(await observe(page, 0, await page.evaluate(() => performance.now()))), digest: { ...(await digest(page)), picked: await pick(page) }, notes: await page.evaluate(() => globalThis.__geometryCacheLog ?? null) });
  }
  if (phases.has('reopen')) {
    await page.close();
    page = await context.newPage();
    await page.goto(origin);
    await page.waitForSelector('#status[data-state="ready"]', { timeout });
    report('reopen (new page, same file)', await openFile(page));
  }
  const hit = /kept from last time/.test(results.phases.at(-1)?.texts?.join('\n') ?? '');
  // The same model every time: per body, failed steps, the Browser, every mesh array and record, a picked face.
  const digests = results.phases.filter((phase) => phase.digest);
  if (digests.length > 1) report('same model in every phase', { same: digests.every((phase) => JSON.stringify(phase.digest) === JSON.stringify(digests[0].digest)), phases: digests.map((phase) => phase.what) });
  if (phases.has('section') && hit) {
    await page.mouse.move(8, 8);
    const since = await page.evaluate(() => performance.now());
    const at = Date.now();
    await page.locator('#inspect-menu-button').click(); await page.locator('#inspect-menu-section').click();
    await page.locator('#section-support').selectOption('origin:XY');
    await page.waitForFunction(() => { const s = JSON.parse(document.querySelector('#viewport').dataset.solidAnalysis || 'null'); return s && !s.busy && (s.error || s.section); }, null, { timeout, polling: 250 });
    const s = await page.locator('#viewport').evaluate((e) => JSON.parse(e.dataset.solidAnalysis));
    const sent = await page.evaluate((since) => window.__posts.filter((p) => p.at >= since), since);
    report('Section Analysis after the hit', { wallMs: Date.now() - at, error: s.error, cut: s.section?.length ?? 0, handedOver: sent.some((p) => p.worker === 'analysis' && p.bodies), posts: sent.map((p) => `${p.worker}:${p.kind}${p.bodies ? '+bodies' : ''}`) });
    await page.locator('#solid-analysis-cancel').click();
  }
  if (phases.has('edit') && hit) {
    // A box at the end of the timeline, on the XY plane chosen in the Browser, drawn beside the model (outside its bounds).
    try {
      const { expectTool, pointerTo } = await import('./box-tool-browser.js');
      await page.mouse.move(8, 8);
      const since = await page.evaluate(() => performance.now());
      const at = Date.now();
      const box = await page.evaluate(() => {
        const v = globalThis.__kernelLastMesh.vertices, min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
        for (let i = 0; i < v.length; i++) { min[i % 3] = Math.min(min[i % 3], v[i]); max[i % 3] = Math.max(max[i % 3], v[i]); }
        const size = Math.max(max[0] - min[0], max[1] - min[1]);
        return { a: [min[0], min[1] - 0.4 * size], b: [min[0] + 0.25 * size, min[1] - 0.2 * size] };
      });
      await page.getByRole('button', { name: 'Create Box', exact: true }).click();
      await expectTool(page, 'plane');
      await originPlane(page, 'XY').click();
      await expectTool(page, 'corner');
      const first = await pointerTo(page, 'XY', box.a), second = await pointerTo(page, 'XY', box.b);
      await page.mouse.move(first.x, first.y); await page.mouse.click(first.x, first.y);
      await expectTool(page, 'size');
      await page.mouse.move((first.x + second.x) / 2, (first.y + second.y) / 2);
      await page.mouse.move(second.x, second.y, { steps: 3 }); await page.mouse.click(second.x, second.y);
      await expectTool(page, 'edit');
      await page.mouse.move(8, 8);
      await page.waitForSelector('#status[data-state="ready"]', { timeout });
      await page.locator('#box-ok').click();
      await page.waitForFunction((n) => { const s = document.querySelector('#status'); return s.dataset.state === 'ready' && s.dataset.tool === 'idle' && JSON.parse(s.dataset.features || '[]').length === n; }, steps + 1, { timeout, polling: 250 });
      const wallMs = Date.now() - at;
      const timings = await page.evaluate((since) => (globalThis.__kernelTimings ?? []).filter((t) => t.postedAt - performance.timeOrigin >= since - 1).map((t) => ({ cached: t.cached, replayed: Object.keys(t.steps).length, kernelMs: Math.round(t.totalMs) })), since);
      report('edit after the cache hit (a box at the end)', { wallMs, evaluations: timings });
    } catch (error) { report('edit after the cache hit (a box at the end)', { error: String(error.message ?? error).split('\n')[0] }); }
  }
} finally {
  await mkdir(dirname(out), { recursive: true });
  await writeFile(out, JSON.stringify(results, null, 1));
  await context.close();
  await browser.close();
  if (development) await server.close(); else await new Promise((done) => server.httpServer.close(done));
}
