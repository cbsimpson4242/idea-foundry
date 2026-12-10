#!/usr/bin/env node
// Chromium column of the stage 0 benchmark: the production build's threaded OCCT (dist/cad/replicad_multi-*.js and .wasm,
// pool capped at four threads by vite.config.js) in a module worker of a cross-origin-isolated page in headless Chromium,
// configured as src/kernel.worker.js configures it (see chromium-worker.js). Prints the shared JSON schema on stdout.
//
//   node native/bench/chromium-bench.js --case holes-combined --size small [--warmup 1] [--repetitions 5] [--dist dist]
//
// Needs `npm run build` first. Chromium comes from CHROMIUM_PATH (default /usr/bin/chromium). Peak memory is the highest
// VmHWM among this browser's renderer processes (the worker and its OCCT threads live in the page's renderer).
import { createServer } from 'node:http';
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { readFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { extname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const here = fileURLToPath(new URL('.', import.meta.url));
const args = { warmup: 1, repetitions: 5, dist: resolve(here, '../../dist'), timeoutMs: 30 * 60 * 1000 };
const argv = process.argv.slice(2);
for (let i = 0; i < argv.length; i += 2) {
  const [key, value] = [argv[i], argv[i + 1]];
  if (value === undefined) throw new Error(`${key} needs a value`);
  if (key === '--case') args.case = value;
  else if (key === '--size') args.size = value;
  else if (key === '--warmup') args.warmup = Number(value);
  else if (key === '--repetitions') args.repetitions = Number(value);
  else if (key === '--dist') args.dist = resolve(value);
  else throw new Error(`unknown argument ${key}`);
}
if (!args.case || !args.size) throw new Error('--case and --size are required');

const cad = join(args.dist, 'cad');
const assets = await readdir(cad).catch(() => { throw new Error(`no ${cad}: run npm run build first`); });
const loader = assets.find((name) => /^replicad_multi-.*\.js$/.test(name)), wasm = assets.find((name) => /^replicad_multi-.*\.wasm$/.test(name));
if (!loader || !wasm) throw new Error(`no threaded OCCT build in ${cad}`);
const packageJson = JSON.parse(readFileSync(resolve(here, '../../node_modules/replicad-opencascadejs/package.json'), 'utf8'));

const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.json': 'application/json', '.wasm': 'application/wasm' };
const PAGE = '<!doctype html><meta charset="utf-8"><title>OCCT bench</title><script type="module">window.benchReady=true;</script>';
// Files are served only from these two folders; the page gets the cross-origin isolation headers the app's server sends.
const roots = { '/bench/': here, '/cad/': cad };
const server = createServer(async (request, response) => {
  const headers = { 'Cross-Origin-Opener-Policy': 'same-origin', 'Cross-Origin-Embedder-Policy': 'require-corp', 'Cross-Origin-Resource-Policy': 'same-origin', 'Cache-Control': 'no-store' };
  const path = decodeURIComponent(new URL(request.url, 'http://localhost').pathname);
  try {
    if (path === '/') { response.writeHead(200, { ...headers, 'Content-Type': TYPES['.html'] }); response.end(PAGE); return; }
    const prefix = Object.keys(roots).find((p) => path.startsWith(p));
    if (!prefix) throw new Error('not found');
    const file = resolve(roots[prefix], path.slice(prefix.length));
    if (!file.startsWith(roots[prefix].replace(/[\\/]?$/, sep))) throw new Error('not found');
    const body = await readFile(file);
    response.writeHead(200, { ...headers, 'Content-Type': TYPES[extname(file)] ?? 'application/octet-stream' });
    response.end(body);
  } catch {
    response.writeHead(404, headers); response.end();
  }
});
await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
const origin = `http://127.0.0.1:${server.address().port}`;

// VmHWM (KiB) of every renderer process started with this profile folder.
function rendererPeakKib(profile) {
  let peak = 0;
  for (const pid of readdirSync('/proc').filter((name) => /^\d+$/.test(name))) {
    try {
      const cmdline = readFileSync(`/proc/${pid}/cmdline`, 'utf8');
      if (!cmdline.includes(profile) || !cmdline.includes('--type=renderer')) continue;
      const match = /VmHWM:\s+(\d+)/.exec(readFileSync(`/proc/${pid}/status`, 'utf8'));
      if (match) peak = Math.max(peak, Number(match[1]));
    } catch { /* the process ended */ }
  }
  return peak;
}

const profile = await mkdtemp(join(tmpdir(), 'foundry-bench-chromium-'));
let context;
try {
  context = await chromium.launchPersistentContext(profile, {
    executablePath: process.env.CHROMIUM_PATH || '/usr/bin/chromium', headless: true,
    args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
  });
  const page = context.pages()[0] ?? await context.newPage();
  page.setDefaultTimeout(args.timeoutMs);
  await page.goto(`${origin}/`);
  await page.waitForFunction(() => window.benchReady === true);
  const message = await page.evaluate((job) => new Promise((done) => {
    const worker = new Worker('/bench/chromium-worker.js', { type: 'module', name: 'occt-model' });
    worker.onmessage = ({ data }) => { done(data); worker.terminate(); };
    worker.onerror = (event) => done({ ok: false, error: event.message || 'worker error' });
    worker.postMessage(job);
  }), { case: args.case, size: args.size, warmup: args.warmup, repetitions: args.repetitions, loader: `/cad/${loader}`, wasm: `/cad/${wasm}`, workloads: '/bench/workloads.json' });
  const peak = rendererPeakKib(profile);
  const version = context.browser()?.version() ?? 'unknown';
  if (!message.ok) {
    console.log(JSON.stringify({ schema: 1, side: 'wasm-chromium', case: args.case, size: args.size, error: message.error }));
    process.exitCode = 1;
  } else {
    console.log(JSON.stringify({
      schema: 1,
      side: 'wasm-chromium',
      case: args.case,
      size: args.size,
      occt: { version: '8.0.1', source: `replicad-opencascadejs ${packageJson.version} (production ${loader}, ${wasm})` },
      execution: { mode: 'parallel', threads: message.threads, runtime: `chromium ${version}`, hardware_concurrency: message.hardwareConcurrency },
      warmup: args.warmup,
      repetitions: args.repetitions,
      runs: message.runs,
      metrics: message.metrics,
      memory: { peak_rss_kib: peak || null, wasm_heap_kib: message.wasmHeapKib },
      init_ms: message.initMs,
    }));
  }
} finally {
  await context?.close().catch(() => {});
  server.close();
  await rm(profile, { recursive: true, force: true });
}
