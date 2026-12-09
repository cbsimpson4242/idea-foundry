import { chromium } from 'playwright';
import { mkdir } from 'node:fs/promises';
import { exerciseLinkedParts, exerciseLinkedPartsChecks, exerciseLinkedPartsLater, exerciseNoStoreLinks } from './linked-parts-browser.js';
import { storeInitScript } from './project-store-browser.js';
import { browserModes } from './browser-modes.js';
import { releaseFromBuild, startServe, startStoreApp } from './store-app-helpers.js';
import { removeTempDirs } from './store-helpers.js';

// Linked parts through the real page (tests/linked-parts-browser.js), in the modes BROWSER_MODES chooses. Production: the built dist/
// served by deploy/serve.py --store in front of a real deploy/store.py. Development: the Vite dev server with its store proxy
// (IDEA_FOUNDRY_STORE). Each mode starts its own store on a free port with temp folders, two browser contexts as two computers
// ("Workshop PC" and "Laptop"), then a page without a store. LINKED_PARTS_EVIDENCE=<folder> also writes the owner's screenshots
// (1600 x 1000) there.
const launch = { executablePath: process.env.CHROMIUM_PATH || '/usr/bin/chromium', chromiumSandbox: true, headless: true, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] };
const evidence = process.env.LINKED_PARTS_EVIDENCE || '';
if (evidence) await mkdir(evidence, { recursive: true });
const browser = await chromium.launch(launch);
// A failed store request is logged by Chromium as a console error ("Failed to load resource: ... 404"): geometry not kept yet is
// expected. Anything else fails the run.
const storeNoise = (message) => message.type() === 'error' && /Failed to load resource/.test(message.text()) && /\/api\/store\//.test(message.location()?.url ?? '');
const viewport = evidence ? { width: 1600, height: 1000 } : { width: 1400, height: 1000 };

async function open(context, label, errors) {
  const page = await context.newPage();
  page.on('pageerror', (error) => { errors.push(`${label}: ${error.message}`); console.error(`PAGE ERROR ${label}`, error.stack); });
  page.on('console', (message) => { if (message.type() === 'error' && !storeNoise(message)) errors.push(`${label}: ${message.text()}`); });
  page.on('dialog', (dialog) => { errors.push(`${label}: a browser dialog: ${dialog.message()}`); void dialog.dismiss().catch(() => {}); });
  return page;
}
const shot = (label) => (evidence ? async (page, name) => { await page.waitForTimeout(300); await page.screenshot({ path: `${evidence}/${name}.png` }); console.log(`  screenshot ${name}.png (${label})`); } : null);

try {
  for (const mode of browserModes()) {
    const { createServer } = await import('vite');
    const app = await startStoreApp({ serve: mode === 'production' });
    let dev = null;
    if (mode === 'development') {
      process.env.IDEA_FOUNDRY_STORE = `http://127.0.0.1:${app.storePort}`;
      dev = await createServer({ optimizeDeps: { include: ['replicad', 'replicad-opencascadejs'] }, server: { host: '127.0.0.1', port: 0, hmr: false } });
      await dev.listen();
      delete process.env.IDEA_FOUNDRY_STORE;
    }
    const origin = dev ? `http://127.0.0.1:${dev.httpServer.address().port}` : app.origin;
    const errors = [];
    const contexts = [];
    const pages = [];
    try {
      for (const [label, machine] of [['Workshop PC', 'Workshop PC'], ['Laptop', 'Laptop']]) {
        const context = await browser.newContext({ viewport, acceptDownloads: true, colorScheme: 'dark' });
        await context.addInitScript(storeInitScript, { machine });
        // Screenshots: a Browser wide enough for component names and their marks.
        if (evidence) await context.addInitScript(() => { try { localStorage.setItem('idea-foundry.view-preferences', JSON.stringify({ version: 1, values: { 'browser.width': 300 } })); } catch { /* storage blocked */ } });
        contexts.push(context);
        pages.push(await open(context, label, errors));
      }
      for (const page of pages) await page.goto(`${origin}/`);
      for (const page of pages) await page.waitForSelector('#status[data-state="ready"]', { timeout: 240000 });
      const seeded = await exerciseLinkedParts({ a: pages[0], b: pages[1], origin, storeOrigin: `http://127.0.0.1:${app.storePort}`, mode, shot: shot(mode) });
      if (errors.length) throw new Error(errors.join('\n'));
      console.log(`PASS ${mode}: Insert Part built on demand then served by the store; Browser mark, timeline text, Move placement and Undo order; two insertions; the host's save records its uses`);
      await exerciseLinkedPartsLater({ a: pages[0], b: pages[1], origin, storeOrigin: `http://127.0.0.1:${app.storePort}`, mode, shot: shot(mode), seeded, log: (text) => console.log(`PASS ${mode}: ${text}`) });
      if (errors.length) throw new Error(errors.join('\n'));
      await exerciseLinkedPartsChecks({ a: pages[0], storeOrigin: `http://127.0.0.1:${app.storePort}`, shot: shot(mode), log: (text) => console.log(`PASS ${mode}: ${text}`) });
      if (errors.length) throw new Error(errors.join('\n'));
    } catch (error) {
      console.error(`FAILED ${mode}:`, error.stack || error);
      for (const [index, page] of pages.entries()) {
        if (page.isClosed()) continue;
        try { console.error(`STATUS ${index}`, await page.locator('#status').evaluate((s) => JSON.stringify({ text: s.textContent, state: s.dataset.state, tool: s.dataset.tool }), { timeout: 5000 })); } catch { /* stuck */ }
        await page.screenshot({ path: `.cache/linked-parts-${mode}-${index}-failure.png`, timeout: 10000 }).catch(() => {});
      }
      console.error('STORE OUT', app.store.output.out.slice(-2000), app.store.output.err.slice(-4000));
      throw error;
    } finally {
      for (const context of contexts) await context.close().catch(() => {});
      if (dev) await dev.close();
      await app.stop();
    }
    // ---- Without a store ------------------------------------------------------------------------------------------------------
    {
      const plain = mode === 'development'
        ? await createServer({ optimizeDeps: { include: ['replicad', 'replicad-opencascadejs'] }, server: { host: '127.0.0.1', port: 0, hmr: false } })
        : await startServe(releaseFromBuild(), null);
      if (mode === 'development') await plain.listen();
      const plainOrigin = mode === 'development' ? `http://127.0.0.1:${plain.httpServer.address().port}` : `http://127.0.0.1:${plain.port}`;
      const context = await browser.newContext({ viewport, acceptDownloads: true, colorScheme: 'dark' });
      await context.addInitScript(storeInitScript, { machine: null });
      const plainErrors = [];
      const page = await open(context, 'no store', plainErrors);
      try {
        await page.goto(`${plainOrigin}/`);
        await page.waitForSelector('#status[data-state="ready"]', { timeout: 240000 });
        await exerciseNoStoreLinks(page, { log: (text) => console.log(`PASS ${mode}: ${text}`) });
        if (plainErrors.length) throw new Error(plainErrors.join('\n'));
      } catch (error) {
        console.error(`FAILED ${mode} (no store):`, error.stack || error);
        if (plainErrors.length) console.error(plainErrors.join('\n'));
        try { console.error('STATUS no store', await page.locator('#status').evaluate((s) => JSON.stringify({ text: s.textContent, state: s.dataset.state, tool: s.dataset.tool }), { timeout: 5000 })); } catch { /* stuck */ }
        await page.screenshot({ path: `.cache/linked-parts-${mode}-no-store-failure.png`, timeout: 10000 }).catch(() => {});
        throw error;
      } finally {
        await context.close();
        if (mode === 'development') await plain.close(); else plain.stop();
      }
    }
  }
} finally {
  await browser.close();
  removeTempDirs();
}
