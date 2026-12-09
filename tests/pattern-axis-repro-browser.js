// Reproduction of the reported Circular Pattern axis problem on the cup-and-pin model (diagnostic: it logs, it does not assert).
// Run: node tests/pattern-axis-repro-browser.js (needs Chromium; PATTERN_EVIDENCE selects the screenshot directory).
import { chromium } from 'playwright';
import { mkdir } from 'node:fs/promises';
import { buildCupAndPin, cupPoints, clickWorld, ready, jsonData, features } from './pattern-axis-model.js';

const evidence = process.env.PATTERN_EVIDENCE || '.cache/pattern-axis';
await mkdir(evidence, { recursive: true });
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || '/usr/bin/chromium', chromiumSandbox: true, headless: true, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const { createServer } = await import('vite');
const server = await createServer({ optimizeDeps: { include: ['replicad', 'replicad-opencascadejs'] }, server: { host: '127.0.0.1', port: 0, hmr: false } });
await server.listen();
const page = await browser.newPage({ viewport: { width: 1400, height: 1000 } });
page.on('pageerror', (e) => console.log('PAGE ERROR', e.message));
const log = (label, value) => console.log(`REPRO ${label}: ${JSON.stringify(value)}`);
async function panel() {
  return page.evaluate(() => ({
    axisButton: document.querySelector('#pattern-axis-ref')?.textContent,
    axisActive: document.querySelector('#pattern-axis-ref')?.dataset.active,
    objects: document.querySelector('#pattern-objects')?.textContent,
    note: document.querySelector('#pattern-note')?.textContent,
    draftAxis: JSON.parse(document.querySelector('#status').dataset.patternDraft ?? 'null')?.axis ?? null,
    draftObjects: JSON.parse(document.querySelector('#status').dataset.patternDraft ?? 'null')?.objects ?? null,
    preview: JSON.parse(document.querySelector('#status').dataset.previewFeature ?? 'null')?.axis ?? null,
    previewBodies: document.querySelector('#status').dataset.previewBodies ?? null,
    state: document.querySelector('#status').dataset.state,
    status: document.querySelector('#status').textContent,
  }));
}
try {
  await page.goto(`http://127.0.0.1:${server.httpServer.address().port}`);
  await ready(page);
  const built = await buildCupAndPin(page);
  log('features', built.map((f) => ({ id: f.id, type: f.type, u: f.u, v: f.v, diameter: f.diameter, operation: f.operation })));
  const pin = built.at(-1).id;
  const points = await cupPoints(page);
  log('points', points);
  // 1. The owner's sequence: pin selected, Circular Pattern, clear the default axis, click "Select", click the cup.
  await page.locator(`.body-row[data-body="${pin}"]`).click();
  await page.locator('#tool-pattern').click();
  await page.locator('[data-pattern-kind="circular"]').click();
  await ready(page);
  log('1 start', await panel());
  await page.locator('#pattern-axis-clear').click();
  await ready(page);
  log('1 after clear', await panel());
  await page.locator('#pattern-axis-ref').click();
  log('1 after Select', await panel());
  await clickWorld(page, points.outerWall);
  await ready(page);
  log('1 after outer wall', await panel());
  await clickWorld(page, points.outerRim);
  await ready(page);
  log('1 after outer rim', await panel());
  await page.screenshot({ path: `${evidence}/repro-owner-sequence.png` });
  await page.keyboard.press('Escape');
  await ready(page);
  // 2. Axis field armed (never toggled): each kind of pick on the cup.
  for (const [name, point] of Object.entries(points)) {
    await page.locator(`.body-row[data-body="${pin}"]`).click();
    await page.locator('#tool-pattern').click();
    await page.locator('[data-pattern-kind="circular"]').click();
    await page.locator('#pattern-axis-clear').click();
    await ready(page);
    const before = await panel();
    await clickWorld(page, point);
    await ready(page);
    log(`2 ${name}`, { axisActiveBefore: before.axisActive, ...(await panel()) });
    await page.screenshot({ path: `${evidence}/repro-${name}.png` });
    await page.keyboard.press('Escape');
    await ready(page);
  }
  // 3. A wall pick committed, then the cup resized: does the pattern follow?
  await page.locator(`.body-row[data-body="${pin}"]`).click();
  await page.locator('#tool-pattern').click();
  await page.locator('[data-pattern-kind="circular"]').click();
  await page.locator('#pattern-axis-clear').click();
  await clickWorld(page, points.outerWall);
  await ready(page);
  await page.locator('#pattern-ok').click();
  await ready(page);
  log('3 committed', (await features(page)).at(-1));
  await page.locator('.timeline-feature').first().dblclick();
  await page.getByLabel('Diameter', { exact: true }).fill('46');
  await ready(page);
  await page.keyboard.press('Enter');
  await ready(page);
  log('3 after resize', { states: await jsonData(page, 'feature-states'), bodies: await jsonData(page, 'bodies'), status: await page.locator('#status').textContent() });
  await page.screenshot({ path: `${evidence}/repro-resized.png` });
} catch (error) {
  console.log('REPRO FAILED', error.stack);
  await page.screenshot({ path: `${evidence}/repro-failure.png` });
} finally {
  await page.close();
  await server.close();
  await browser.close();
}
