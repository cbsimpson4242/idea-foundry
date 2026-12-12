// Benchmark: a large generated project shared through the project store (geometry-share.js), in the built app (run `npm run build`
// first). Not part of any gate.
//
//   npm run bench:geometry-share
//   BENCH_BLOCKS=27 BENCH_MBIT=none,100,20,5,2 npm run bench:geometry-share
//
// A real deploy/store.py behind deploy/serve.py, on free ports with temp folders. For each BENCH_MBIT (none: unthrottled; else that
// bandwidth both ways, with 2 ms latency, by the browser's network emulation), a copy of the project is put in the store; one fresh
// browser profile opens it, builds it (every step) and uploads its shapes (the document is the saved one), then another fresh profile
// on the same link opens it and is served from the store, or rebuilds it when fetching would not be worth it. Each line printed is
// JSON: the open's wall time (from Open to a settled page), what the evaluator replayed, and the share's own notes (bytes sent,
// decoded size, transfer time; or why it was not fetched).
import { chromium } from 'playwright';
import { cacheInitScript } from './geometry-cache-browser.js';
import { idle, openFromPanel, seed } from './linked-parts-browser.js';
import { storeInitScript } from './project-store-browser.js';
import { startStoreApp } from './store-app-helpers.js';
import { removeTempDirs } from './store-helpers.js';
import { createStoreClient } from '../src/store-client.js';

const BLOCKS = Number(process.env.BENCH_BLOCKS || 27);
const MBITS = (process.env.BENCH_MBIT || 'none,100,20,5,2').split(',').map((word) => word.trim());
// Each block: a box, eight holes through it, and a Features pattern of a ninth hole (3 × 3): 11 steps.
function project() {
  const features = [];
  let id = 0;
  for (let block = 0; block < BLOCKS; block++) {
    const u = block * 40;
    features.push({ id: `f${++id}`, type: 'box', operation: 'new', placement: { origin: 'XY' }, u, v: 0, length: 30, width: 30, height: 20 });
    for (let hole = 0; hole < 8; hole++) features.push({ id: `f${++id}`, type: 'cylinder', operation: 'cut', placement: { origin: 'XY' }, u: u + 4 + (hole % 4) * 6, v: 4 + Math.floor(hole / 4) * 6, diameter: 3, height: 25 });
    const source = `f${++id}`;
    features.push({ id: source, type: 'cylinder', operation: 'cut', placement: { origin: 'XY' }, u: u + 6, v: 18, diameter: 2, height: 25 });
    features.push({ id: `f${++id}`, type: 'pattern', kind: 'rectangular', objectType: 'features', objects: [source], directions: [{ reference: { origin: 'X' }, count: 3, spacing: 4 }, { reference: { origin: 'Y' }, count: 3, spacing: 3.5 }] });
  }
  return features;
}

const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || '/usr/bin/chromium', headless: true, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const app = await startStoreApp({ serve: true });
try {
  const features = project();
  const client = createStoreClient({ base: `http://127.0.0.1:${app.storePort}/api/store/` });
  const open = async (label, mbit, name) => {
    const context = await browser.newContext({ viewport: { width: 1280, height: 860 } });
    await context.addInitScript(storeInitScript, { machine: label });
    await context.addInitScript(cacheInitScript);
    const page = await context.newPage();
    await page.goto(`${app.origin}/?timing`);
    await page.waitForSelector('#status[data-state="ready"]', { timeout: 180000 });
    await page.waitForFunction(() => document.documentElement.dataset.store === 'on', null, { timeout: 60000 });
    if (mbit !== 'none') {
      const cdp = await context.newCDPSession(page);
      const bytes = Number(mbit) * 1e6 / 8;
      await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: 2, downloadThroughput: bytes, uploadThroughput: bytes });
    }
    await page.evaluate(() => { globalThis.__geometryCacheLog = []; globalThis.__kernelTimings = []; });
    const started = Date.now();
    await openFromPanel(page, name);
    await idle(page, features.length);
    const wallMs = Date.now() - started;
    return { context, page, wallMs };
  };
  const notes = (page) => page.evaluate(() => globalThis.__geometryCacheLog ?? []);
  const replayed = (page) => page.evaluate(() => (globalThis.__kernelTimings ?? []).map((t) => Object.keys(t.steps).length));

  for (const mbit of MBITS) {
    const link = mbit === 'none' ? 'unthrottled' : `${mbit} Mbit/s`;
    const name = `Benchmark blocks ${mbit}`;
    await seed(client, name, features);
    const first = await open('Builder', mbit, name);
    await first.page.waitForFunction(() => (globalThis.__geometryCacheLog ?? []).some((note) => note.shared?.uploaded || note.shared?.failed), null, { timeout: 600000 });
    const built = await notes(first.page);
    console.log(JSON.stringify({ phase: `build and upload (${link})`, steps: features.length, wallMs: first.wallMs, replayed: await replayed(first.page), written: built.find((note) => note.written)?.written, uploaded: built.find((note) => note.shared?.uploaded)?.shared.uploaded ?? built.find((note) => note.shared)?.shared }));
    await first.context.close();
    const other = await open('Reader', mbit, name);
    const seen = await notes(other.page);
    console.log(JSON.stringify({ phase: `open from the store (${link})`, wallMs: other.wallMs, replayed: await replayed(other.page), fetched: seen.find((note) => note.shared?.fetched)?.shared.fetched ?? seen.filter((note) => note.shared).map((note) => note.shared), read: seen.find((note) => note.read)?.read }));
    await other.context.close();
  }
} finally {
  await app.stop();
  await browser.close();
  removeTempDirs();
}
