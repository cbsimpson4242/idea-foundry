import { chromium } from 'playwright';
import { mkdirSync } from 'node:fs';
import { browserModes } from './browser-modes.js';

// Component / asset / library Inspect browser suites, development and production. COMPONENT_ONLY=a,b selects modules; INSPECT_DEV_ONLY=1 skips production.
const SUITES = {
  components: ['./component-browser.js', 'exerciseComponents'],
  bodyVisibility: ['./body-visibility-browser.js', 'exerciseBodyVisibility'],
  hiddenPick: ['./hidden-pick-browser.js', 'exerciseHiddenPick'],
  bodyDrag: ['./body-drag-browser.js', 'exerciseBodyDrag'],
  analysis: ['./component-analysis-browser.js', 'exerciseComponentAnalysis'],
  mesh: ['./asset-mesh-browser.js', 'exerciseMesh'],
  step: ['./asset-step-browser.js', 'exerciseStep'],
  fasteners: ['./fastener-browser.js', 'exerciseFasteners'],
  library: ['./library-browser.js', 'exerciseLibrary'],
  advice: ['./component-advice-browser.js', 'exerciseComponentAdvice'],
};
const names = (process.env.COMPONENT_ONLY ? process.env.COMPONENT_ONLY.split(',') : Object.keys(SUITES));
const shots = process.env.COMPONENT_SHOTS ?? '.cache/component-inspect/ui-evidence';
mkdirSync(shots, { recursive: true });
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || '/usr/bin/chromium', chromiumSandbox: true, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
let failed = false;
try {
  for (const mode of process.env.INSPECT_DEV_ONLY ? ['development'] : browserModes()) {
    const { createServer, preview } = await import('vite');
    const server = mode === 'development'
      ? await createServer({ optimizeDeps: { include: ['replicad', 'replicad-opencascadejs'] }, server: { host: '127.0.0.1', port: 0, hmr: false } })
      : await preview({ preview: { host: '127.0.0.1', port: 0 } });
    if (mode === 'development') await server.listen();
    for (const name of names) {
      const [file, exported] = SUITES[name];
      const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, acceptDownloads: true });
      const page = await context.newPage();
      const errors = [];
      page.on('pageerror', (error) => { errors.push(error.message); console.error(error.stack); });
      page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()); });
      try {
        await page.goto('http://127.0.0.1:' + server.httpServer.address().port);
        await page.waitForSelector('#status[data-state=ready]', { timeout: 90000 });
        const module = await import(file);
        await module[exported](page, mode, shots, { context, browser, port: server.httpServer.address().port });
        if (errors.length) throw new Error('Console errors: ' + errors.join('\n'));
        console.log('PASS', mode, name);
      } catch (error) {
        failed = true;
        console.error('FAIL', mode, name, error.stack ?? error);
        console.error('STATUS', await page.locator('#status').textContent().catch(() => ''));
        await page.screenshot({ path: `${shots}/FAIL-${mode}-${name}.png` }).catch(() => {});
      } finally {
        await context.close();
      }
    }
    if (mode === 'development') await server.close(); else await new Promise((resolve) => server.httpServer.close(resolve));
  }
} finally { await browser.close(); }
if (failed) process.exit(1);
