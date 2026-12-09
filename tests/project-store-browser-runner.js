import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { exerciseNoStore, exerciseNoStoreStart, exerciseProjectStore, exerciseStoreRobustness, storeInitScript } from './project-store-browser.js';
import { browserModes } from './browser-modes.js';
import { releaseFromBuild, startServe, startStoreApp } from './store-app-helpers.js';
import { faults, removeTempDirs, tempDir } from './store-helpers.js';

// The project store through the real page (tests/project-store-browser.js), in the modes BROWSER_MODES chooses. Production: the
// built dist/ served by deploy/serve.py --store in front of a real deploy/store.py, as installed. Development: the Vite dev server
// with its optional store proxy (IDEA_FOUNDRY_STORE). Each mode starts its own store on a free port with temp folders and a mirror
// folder that does not exist yet, and first proves the app without a store is unchanged (production: serve.py without --store;
// development: the plain dev server; its status answer is taken both as served and as 200 {"store": false}, and once held back
// to show start-up does not wait for it). After the two-computer session, more computers (a browser context each) go through what
// a slow, failing or absent store must never do (exerciseStoreRobustness). The production pass leaves .cache/evidence/project-store/.
const launch = { executablePath: process.env.CHROMIUM_PATH || '/usr/bin/chromium', chromiumSandbox: true, headless: true, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] };
const evidence = '.cache/evidence/project-store';
await mkdir(evidence, { recursive: true });
const browser = await chromium.launch(launch);
// A failed store request is logged by Chromium as a console error ("Failed to load resource: ... 409"): conflicts, a draft removed
// twice and a stopped store are expected here. Anything else fails the run.
const storeNoise = (message) => message.type() === 'error' && /Failed to load resource/.test(message.text()) && /\/api\/store\//.test(message.location()?.url ?? '');

async function page(context, label, errors) {
  const item = await context.newPage();
  item.on('pageerror', (error) => { errors.push(`${label}: ${error.message}`); console.error(`PAGE ERROR ${label}`, error.stack); });
  item.on('console', (message) => { if (message.type() === 'error' && !storeNoise(message)) errors.push(`${label}: ${message.text()}`); });
  return item;
}

try {
  for (const mode of browserModes()) {
    const { createServer } = await import('vite');
    // ---- Without a store -----------------------------------------------------------------------------------------------------
    {
      const plain = mode === 'development'
        ? await createServer({ optimizeDeps: { include: ['replicad', 'replicad-opencascadejs'] }, server: { host: '127.0.0.1', port: 0, hmr: false } })
        : await startServe(releaseFromBuild(), null);
      if (mode === 'development') await plain.listen();
      const origin = mode === 'development' ? `http://127.0.0.1:${plain.httpServer.address().port}` : `http://127.0.0.1:${plain.port}`;
      const errors = [];
      try {
        // As serve.py answers today (404 {"store": false}), and as it will (200 {"store": false}): the same app either way.
        for (const answer of ['as served', '200 {"store": false}']) {
          const context = await browser.newContext({ viewport: { width: 1400, height: 1000 }, acceptDownloads: true });
          await context.addInitScript(storeInitScript, { machine: null });
          if (answer !== 'as served') await context.route(/\/api\/store\/status$/, (route) => route.fulfill({ status: 200, contentType: 'application/json', body: '{"store": false}' }));
          const item = await page(context, `no store (${answer})`, errors);
          try {
            await item.goto(`${origin}/`);
            await item.waitForSelector('#status[data-state="ready"]', { timeout: 180000 });
            await exerciseNoStore(item);
            if (errors.length) throw new Error(errors.join('\n'));
            console.log(`PASS ${mode}: without a store (${answer}) the app is unchanged (File ▸ Open opens a file, no store items, no save state line, Ctrl+S and Ctrl+O take the file paths)`);
          } finally { await context.close(); }
        }
        // Nothing waits for the detection at start-up; a Ctrl+S pressed before its answer waits for it, then takes the file path.
        const context = await browser.newContext({ viewport: { width: 1400, height: 1000 }, acceptDownloads: true });
        await context.addInitScript(storeInitScript, { machine: null });
        const item = await page(context, 'no store, slow answer', errors);
        try {
          await exerciseNoStoreStart(item, context, origin);
          if (errors.length) throw new Error(errors.join('\n'));
          console.log(`PASS ${mode}: without a store, start-up does not wait for the detection, and a Ctrl+S pressed before its answer waits for it and then saves a file`);
        } finally { await context.close(); }
      } finally {
        if (mode === 'development') await plain.close(); else plain.stop();
      }
    }
    // ---- With a store, two computers ------------------------------------------------------------------------------------------
    const mirror = join(tempDir('store-app-mirror-'), 'Backup');
    const fault = faults();
    const app = await startStoreApp({ mirror, env: { FOUNDRY_STORE_TEST_TIMING: 'retry=0.5,retry_max=1', ...fault.env }, serve: mode === 'production' });
    app.fault = fault;
    let dev = null;
    if (mode === 'development') {
      process.env.IDEA_FOUNDRY_STORE = `http://127.0.0.1:${app.storePort}`;
      dev = await createServer({ optimizeDeps: { include: ['replicad', 'replicad-opencascadejs'] }, server: { host: '127.0.0.1', port: 0, hmr: false } });
      await dev.listen();
      delete process.env.IDEA_FOUNDRY_STORE;
    }
    const origin = dev ? `http://127.0.0.1:${dev.httpServer.address().port}` : app.origin;
    const errors = [];
    const dialogs = [];
    const contexts = [];
    const pages = [];
    try {
      for (const [label, machine] of [['Desk PC', null], ['Laptop', 'Laptop']]) {
        const context = await browser.newContext({ viewport: { width: 1400, height: 1000 }, acceptDownloads: true });
        await context.addInitScript(storeInitScript, { machine });
        contexts.push(context);
        const item = await page(context, label, errors);
        item.on('dialog', (dialog) => { dialogs.push({ type: dialog.type(), message: dialog.message() }); void dialog.accept().catch(() => {}); });
        pages.push(item);
      }
      for (const item of pages) await item.goto(`${origin}/`);
      for (const item of pages) await item.waitForSelector('#status[data-state="ready"]', { timeout: 180000 });
      await exerciseProjectStore({ a: pages[0], b: pages[1], app, mode, evidence, dialogs });
      if (errors.length) throw new Error(errors.join('\n'));
      // More computers, each a context of its own, for the robustness cases.
      const open = async (label, machine, { init = null } = {}) => {
        const context = await browser.newContext({ viewport: { width: 1400, height: 1000 }, acceptDownloads: true });
        await context.addInitScript(storeInitScript, { machine });
        if (init) await context.addInitScript(init);
        contexts.push(context);
        const item = await page(context, label, errors);
        pages.push(item);
        // A page opened later in this context (after a crash): watched the same way.
        context.on('page', (added) => { pages.push(added); added.on('pageerror', (error) => errors.push(`${label}: ${error.message}`)); added.on('console', (message) => { if (message.type() === 'error' && !storeNoise(message)) errors.push(`${label}: ${message.text()}`); }); });
        item.on('dialog', (dialog) => { dialogs.push({ type: dialog.type(), message: dialog.message() }); void dialog.accept().catch(() => {}); });
        await item.goto(`${origin}/`);
        await item.waitForSelector('#status[data-state="ready"]', { timeout: 180000 });
        return { context, page: item };
      };
      await exerciseStoreRobustness({ app, mode, open, evidence });
      if (errors.length) throw new Error(errors.join('\n'));
      assert.deepEqual(dialogs.filter((item) => item.type !== 'beforeunload'), [], 'no browser dialogs');
    } catch (error) {
      console.error(`FAILED ${mode}:`, error.stack || error);
      for (const [index, item] of pages.entries()) {
        if (item.isClosed()) continue;
        const label = ['A', 'B'][index] ?? `P${index}`;
        try { console.error(`STATUS ${label}`, await item.locator('#status').evaluate((s) => JSON.stringify({ text: s.textContent, state: s.dataset.state, reload: s.dataset.reload }), { timeout: 5000 })); } catch { /* the page is stuck */ }
        try { console.error(`TABS ${label}`, await item.evaluate(() => [...document.querySelectorAll('#doc-tabs .doc-tab')].map((tab) => `${tab.textContent}:${tab.dataset.store}:${tab.getAttribute('aria-selected')}`).join(' | '))); } catch { /* the page is stuck */ }
        try { console.error(`SAVE STATE ${label}`, await item.locator('#doc-save-state').textContent({ timeout: 2000 })); } catch { /* the page is stuck */ }
        await item.screenshot({ path: `.cache/project-store-${mode}-${label}-failure.png`, timeout: 10000 }).catch(() => {});
      }
      console.error('STORE OUT', app.store.output.out.slice(-2000), app.store.output.err.slice(-4000));
      throw error;
    } finally {
      for (const context of contexts) await context.close().catch(() => {});
      if (dev) await dev.close();
      await app.stop();
    }
  }
} finally {
  await browser.close();
  removeTempDirs();
}
