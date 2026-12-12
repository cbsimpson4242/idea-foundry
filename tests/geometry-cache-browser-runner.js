import { chromium } from 'playwright';
import { mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { cacheInitScript, exerciseCacheAcrossTabs, exerciseGeometryCache } from './geometry-cache-browser.js';
import { storeInitScript } from './project-store-browser.js';
import { browserModes } from './browser-modes.js';
import { exerciseStoreCache } from './store-cache-browser.js';
import { exerciseStoreShare } from './store-share-browser.js';
import { exerciseShareMarks } from './share-marks-browser.js';
import { startStoreApp } from './store-app-helpers.js';
import { removeTempDirs } from './store-helpers.js';

// The geometry cache (tests/geometry-cache-browser.js): a project's shapes kept on this computer bring it back after Ctrl+R or a
// reopen without replaying it, exactly as a rebuild would; misses and damaged entries rebuild. Off in the development build.
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || '/usr/bin/chromium', chromiumSandbox: true, headless: true, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
await mkdir('.cache', { recursive: true });
try {
  for (const mode of browserModes()) {
    const { createServer, preview } = await import('vite');
    const server = mode === 'development'
      ? await createServer({ optimizeDeps: { include: ['replicad', 'replicad-opencascadejs'] }, server: { host: '127.0.0.1', port: 0, hmr: false } })
      : await preview({ preview: { host: '127.0.0.1', port: 0 } });
    if (mode === 'development') await server.listen();
    // A fresh context per mode: its own IndexedDB, as a fresh browser profile.
    const context = await browser.newContext({ viewport: { width: 1280, height: 860 } });
    await context.addInitScript(cacheInitScript);
    const errors = [];
    let last = null;
    const track = (page) => {
      last = page;
      page.on('pageerror', (error) => { errors.push(error.message); console.error('PAGE ERROR', error.stack); });
      // A failed store request is logged by Chromium as a console error (a part's geometry not kept yet is a 404): not a failure.
      page.on('console', (message) => { if (message.type() === 'error' && !(/Failed to load resource/.test(message.text()) && /\/api\/store\//.test(message.location()?.url ?? ''))) errors.push(message.text()); });
      return page;
    };
    try {
      const files = { project: resolve(`.cache/geometry-cache-${mode}.foundry.json`), changed: resolve(`.cache/geometry-cache-${mode}-changed.foundry.json`) };
      const origin = `http://127.0.0.1:${server.httpServer.address().port}/?timing`;
      const timing = await exerciseGeometryCache(context, { origin, mode, files, shots: '.cache', track });
      if (errors.length) throw new Error(errors.join('\n'));
      console.log(`TIMING ${mode}: ${JSON.stringify(timing)}`);
      // The marks of shared geometry across their database versions (tests/share-marks-browser.js): the development server serves
      // the modules as they are.
      if (mode === 'development') {
        const marksPage = track(await context.newPage());
        await exerciseShareMarks(marksPage, { origin, log: (text) => console.log(`PASS ${mode} (marks): ${text}`) });
        await marksPage.close();
        if (errors.length) throw new Error(errors.join('\n'));
      }
      // Several tabs sharing the cache (the production build: the development build keeps nothing).
      if (mode === 'production') {
        const tabs = await exerciseCacheAcrossTabs(context, { origin, files: { one: resolve(`.cache/geometry-cache-${mode}-one.foundry.json`), two: resolve(`.cache/geometry-cache-${mode}-two.foundry.json`), big: resolve(`.cache/geometry-cache-${mode}-big.foundry.json`) }, track });
        if (errors.length) throw new Error(errors.join('\n'));
        console.log(`TABS ${mode}: ${JSON.stringify(tabs)}`);
        // With a project store (deploy/store.py behind serve.py, on free ports with temp folders): store opens, a store-bound
        // Ctrl+R and a linked part built in a hidden document (tests/store-cache-browser.js), in a browser profile of its own.
        const app = await startStoreApp({ serve: true });
        const storeContext = await browser.newContext({ viewport: { width: 1280, height: 860 } });
        try {
          await storeContext.addInitScript(storeInitScript, { machine: 'Test PC' });
          await storeContext.addInitScript(cacheInitScript);
          await exerciseStoreCache(storeContext, { origin: app.origin, storeOrigin: `http://127.0.0.1:${app.storePort}`, track, log: (text) => console.log(`PASS ${mode} (store): ${text}`) });
          if (errors.length) throw new Error(errors.join('\n'));
          // Two computers (two browser profiles) sharing finished shapes through the store (tests/store-share-browser.js).
          await exerciseStoreShare(browser, { origin: app.origin, storeOrigin: `http://127.0.0.1:${app.storePort}`, track, log: (text) => console.log(`PASS ${mode} (shared): ${text}`) });
          if (errors.length) throw new Error(errors.join('\n'));
        } catch (error) {
          console.error('STORE OUT', app.store.output.out.slice(-2000), app.store.output.err.slice(-4000));
          throw error;
        } finally { await storeContext.close(); await app.stop(); removeTempDirs(); }
      }
      console.log(`PASS ${mode}: ${mode === 'production' ? 'kept shapes bring the project back after Ctrl+R and a reopen without replaying it, exactly as rebuilt; edits resume; misses and damaged entries rebuild; several tabs share the cache (Ctrl+R brings each back, progress stays with its tab, a restart in one tab leaves the others\' caches working)' : 'the development build keeps no shapes; Ctrl+R rebuilds'}`);
    } catch (error) {
      console.error(`FAILED ${mode}:`, error.stack || error);
      if (last && !last.isClosed()) {
        console.error('STATUS', await last.locator('#status').textContent({ timeout: 5000 }).catch(() => null));
        console.error('CACHE', JSON.stringify(await last.evaluate(() => globalThis.__geometryCacheLog ?? null).catch(() => null)));
        await last.screenshot({ path: `.cache/${mode}-geometry-cache-failure.png`, timeout: 10000 }).catch(() => {});
      }
      throw error;
    } finally {
      await context.close();
      if (mode === 'development') await server.close();
      else await new Promise((done, fail) => server.httpServer.close((error) => (error ? fail(error) : done())));
    }
  }
} finally {
  await browser.close();
}
