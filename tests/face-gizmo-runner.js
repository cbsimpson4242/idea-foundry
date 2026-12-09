// npm run test:browser:face-gizmo — the face gizmo's colours, nearest-handle picking, faded end-on handles, drag guides and typed
// fields for Press Pull, face Extrude and the construction plane handle (tests/face-gizmo-browser.js) with real pointer and
// keyboard input, against the development server and the production build (run `npm run build` first; FACE_GIZMO_DEV_ONLY=1
// skips production). Screenshots go to FACE_GIZMO_SHOTS (default logs/screenshots), development pass only.
import { chromium } from 'playwright';
import { mkdir } from 'node:fs/promises';
import { exerciseConstructionHandle, exerciseFaceExtrude, exerciseFaceHardViews, exercisePressPull } from './face-gizmo-browser.js';
import { browserModes } from './browser-modes.js';

const shots = process.env.FACE_GIZMO_SHOTS || 'logs/screenshots';
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || '/usr/bin/chromium', chromiumSandbox: true, headless: true, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
await mkdir('.cache', { recursive: true });
try {
  for (const mode of process.env.FACE_GIZMO_DEV_ONLY ? ['development'] : browserModes()) {
    const { createServer, preview } = await import('vite');
    const server = mode === 'development'
      ? await createServer({ optimizeDeps: { include: ['replicad', 'replicad-opencascadejs'] }, server: { host: '127.0.0.1', port: 0, hmr: false } })
      : await preview({ preview: { host: '127.0.0.1', port: 0 } });
    if (mode === 'development') await server.listen();
    try {
      for (const [name, exercise] of [['Press Pull', exercisePressPull], ['the hard views', exerciseFaceHardViews], ['face Extrude', exerciseFaceExtrude], ['the construction plane handle', exerciseConstructionHandle]]) {
        const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
        const errors = [];
        page.on('pageerror', (error) => { errors.push(error.message); console.error('PAGE ERROR', error.stack); });
        try {
          await page.goto(`http://127.0.0.1:${server.httpServer.address().port}`);
          await page.waitForSelector('#status[data-state="ready"]', { timeout: 90000 });
          await exercise(page, { shots: mode === 'development' ? shots : null });
          if (errors.length) throw new Error(errors.join('\n'));
          console.log(`PASS ${mode}: face gizmo: ${name}`);
        } catch (error) {
          console.error('STATE', await page.locator('#status').evaluate((el) => ({ text: el.textContent, data: { ...el.dataset } })).catch(() => null));
          await page.screenshot({ path: `.cache/${mode}-face-gizmo-${name.replace(/\W+/g, '-')}-failure.png` }).catch(() => {});
          throw error;
        } finally { await page.close(); }
      }
    } finally { await server.close(); }
  }
} finally { await browser.close(); }
