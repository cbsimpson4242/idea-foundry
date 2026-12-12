import assert from 'node:assert/strict';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { serializeProject } from '../src/project.js';
import { armFileChooser } from './file-chooser.js';
import { field } from './box-tool-browser.js';

// The geometry engine is recoverable (kernel-client.js, editor.js abort): Esc during a preview keeps the worker and its cached
// steps, Stop (and Esc) ends a long Undo without changing anything, a crash restarts the engine by itself, and a failed restart
// offers Restart geometry engine. Real OCCT throughout; replies are held and crashes simulated by the init script below.
export function engineInitScript() {
  // No File System Access pickers: Open uses the file input that Playwright can fill.
  delete window.showSaveFilePicker; delete window.showOpenFilePicker;
  const Native = window.Worker;
  window.__workers = [];
  window.__failWorkers = false;
  window.Worker = class extends Native {
    constructor(url, options) {
      super(url, options);
      const modeling = /^occt-(model|single)$/.test(options?.name ?? '');
      if (!modeling) return;
      window.__workers.push(this);
      // A worker that fails to start, as a missing or broken worker script would.
      if (window.__failWorkers) setTimeout(() => this.dispatchEvent(new ErrorEvent('error', { message: 'simulated start-up failure' })));
      // Hold the next real mesh reply: the evaluation stays in flight for the page until the test lets it through.
      this.addEventListener('message', (event) => {
        if (window.__holdNext && event.data && 'mesh' in event.data) {
          event.stopImmediatePropagation();
          window.__holdNext = false;
          window.__held = { worker: this, data: event.data };
        }
      });
    }
  };
}

const status = (page) => page.locator('#status');
const text = async (page) => (await status(page).innerText()).trim();
const workers = (page) => page.evaluate(() => window.__workers.length);
const ready = (page) => page.waitForFunction(() => {
  const s = document.querySelector('#status');
  return s.dataset.state === 'ready' && s.dataset.tool === 'idle';
}, null, { timeout: 60000 });
const held = (page) => page.waitForFunction(() => Boolean(window.__held), null, { timeout: 30000 });
const release = (page) => page.evaluate(() => { const h = window.__held; window.__held = null; h?.worker.dispatchEvent(new MessageEvent('message', { data: h.data })); });
const snapshot = async (page) => {
  const s = status(page);
  return {
    features: await s.getAttribute('data-features'), volume: await s.getAttribute('data-volume'), position: await s.getAttribute('data-timeline-position'),
    states: await s.getAttribute('data-feature-states'), undo: await page.locator('#undo').isDisabled(), redo: await page.locator('#redo').isDisabled(),
    triangles: await page.locator('canvas').getAttribute('data-triangles'),
  };
};
const awayFromFields = (page) => page.locator('.brand h1').click();
const box = (id, u) => ({ id, type: 'box', operation: 'new', placement: { origin: 'XY' }, u, v: 0, length: 30, width: 20, height: 10 });
const lastTimings = (page) => page.evaluate(() => (globalThis.__kernelTimings ?? []).at(-1) ?? null);

async function openThreeBoxes(page) {
  const directory = await mkdtemp(join(tmpdir(), 'foundry-engine-'));
  const path = join(directory, 'three-boxes.json');
  await writeFile(path, serializeProject({ name: 'Three boxes', features: [box('f1', 0), box('f2', 100), box('f3', 200)], metadata: {}, timelinePosition: 3 }));
  await armFileChooser(page);
  const chooser = page.waitForEvent('filechooser');
  await page.locator('#file-menu-button').click();
  await page.locator('#file-open').click();
  await (await chooser).setFiles(path);
  await page.waitForFunction(() => JSON.parse(document.querySelector('#status').dataset.features || '[]').length === 3, null, { timeout: 60000 });
  await ready(page);
  assert.equal(Number(await status(page).getAttribute('data-volume')), 3 * 6000);
}
const editLast = async (page) => {
  await page.locator('.timeline-feature').nth(2).dblclick();
  await page.locator('#box-panel:not([hidden])').waitFor();
};
const previewed = (page, volume) => page.waitForFunction((expected) => {
  const s = document.querySelector('#status');
  return s.dataset.state === 'ready' && Math.abs(Number(s.dataset.previewVolume) - expected) < 1e-6;
}, volume, { timeout: 30000 });

export async function exerciseEngineRecovery(page, mode) {
  await openThreeBoxes(page);

  // 1. Esc during a held preview abandons it but keeps the worker: the next edit reuses the cached steps before the edited one.
  const before = await snapshot(page);
  const count = await workers(page);
  await editLast(page);
  await page.evaluate(() => { window.__holdNext = true; });
  await field(page, 'Length').fill('80');
  await held(page);
  await awayFromFields(page);
  await page.keyboard.press('Escape');
  await ready(page);
  assert.deepEqual(await snapshot(page), before, 'Esc leaves the accepted model as it was');
  assert.equal(await workers(page), count, 'Esc keeps the geometry worker');
  await editLast(page);
  await field(page, 'Length').fill('45');
  await previewed(page, 45 * 20 * 10 + 2 * 6000);
  const timing = await lastTimings(page);
  assert.ok(timing && timing.cached >= 2, `the next edit starts from the cached steps before it, not from zero (cached ${timing?.cached})`);
  // Past the grace period the abandoned evaluation has long been answered (a later reply proves it): the worker stays.
  await page.waitForTimeout(2600);
  assert.equal(await workers(page), count, 'no replacement after the grace period once the worker has answered again');
  await release(page);
  await previewed(page, 45 * 20 * 10 + 2 * 6000);
  await awayFromFields(page);
  await page.keyboard.press('Escape');
  await ready(page);
  assert.deepEqual(await snapshot(page), before, 'the late reply of the abandoned preview changed nothing');
  console.log(`PASS ${mode}: Esc during a held preview keeps the worker; the next edit reuses ${timing.cached} cached steps and a late reply is ignored`);

  // 2. Stop during a held Undo: the Stop button appears, nothing changes, the worker is replaced and the app stays usable.
  await editLast(page);
  await field(page, 'Length').fill('50');
  await previewed(page, 50 * 20 * 10 + 2 * 6000);
  await page.locator('#box-ok').click();
  await page.waitForFunction(() => Number(document.querySelector('#status').dataset.volume) === 50 * 20 * 10 + 2 * 6000, null, { timeout: 30000 });
  await ready(page);
  const edited = await snapshot(page);
  assert.equal(edited.undo, false, 'Undo is available');
  for (const how of ['button', 'Escape']) {
    const workersBefore = await workers(page);
    await awayFromFields(page);
    await page.evaluate(() => { window.__holdNext = true; });
    await page.keyboard.press('Control+z');
    await held(page);
    await page.waitForFunction(() => document.querySelector('#status').dataset.state === 'working');
    assert.match(await text(page), /Undoing… · Esc stops it/);
    if (how === 'button') {
      await page.locator('#kernel-stop').waitFor({ state: 'visible', timeout: 5000 });
      assert.equal(await status(page).getAttribute('data-stoppable'), 'true');
      await page.locator('#kernel-stop').click();
    } else await page.keyboard.press('Escape');
    await page.waitForFunction(() => /Stopped Undo\. Nothing was changed\./.test(document.querySelector('#status').textContent), null, { timeout: 10000 });
    assert.equal(await status(page).getAttribute('data-state'), 'ready');
    assert.deepEqual(await snapshot(page), edited, `Stop (${how}) leaves the model, the history and the marker as they were`);
    assert.equal(await workers(page), workersBefore + 1, 'Stop replaces the busy worker at once');
    assert.equal(await page.locator('#kernel-stop').isVisible(), false);
    await release(page);
    assert.deepEqual(await snapshot(page), edited, 'the stopped Undo\'s late reply changes nothing');
  }
  await page.keyboard.press('Control+z');
  await page.waitForFunction(() => Number(document.querySelector('#status').dataset.volume) === 3 * 6000, null, { timeout: 30000 });
  await page.keyboard.press('Control+Shift+z');
  await page.waitForFunction(() => Number(document.querySelector('#status').dataset.volume) === 50 * 20 * 10 + 2 * 6000, null, { timeout: 30000 });
  await ready(page);
  console.log(`PASS ${mode}: Stop and Esc during a held Undo change nothing (model, Undo/Redo, marker), replace the worker, and Undo/Redo work after`);

  // 3. A crash during an evaluation (the worker reports an unusable instance): the engine restarts by itself, no step is marked
  // failed, and the next operation succeeds.
  const crashed = await snapshot(page);
  let workersBefore = await workers(page);
  await editLast(page);
  await page.evaluate(() => { window.__holdNext = true; });
  await field(page, 'Length').fill('70');
  await held(page);
  await page.evaluate(() => { const h = window.__held; window.__held = null; h.worker.dispatchEvent(new MessageEvent('message', { data: { type: 'fatal', error: 'The geometry engine failed: memory access out of bounds' } })); });
  await page.waitForFunction((count) => window.__workers.length === count + 1, workersBefore, { timeout: 10000 });
  await page.waitForFunction(() => document.querySelector('#status').dataset.state === 'ready', null, { timeout: 60000 });
  assert.ok(JSON.parse(await status(page).getAttribute('data-feature-states')).every((entry) => entry.status === 'active'), 'no step is blamed for the crash');
  await field(page, 'Length').fill('60');
  await previewed(page, 60 * 20 * 10 + 2 * 6000);
  await page.locator('#box-ok').click();
  await page.waitForFunction(() => Number(document.querySelector('#status').dataset.volume) === 60 * 20 * 10 + 2 * 6000, null, { timeout: 30000 });
  await ready(page);
  assert.notDeepEqual(await snapshot(page), crashed);
  // A crash with no operation running (an error event) is reported in the status line.
  workersBefore = await workers(page);
  await page.evaluate(() => window.__workers.at(-1).dispatchEvent(new ErrorEvent('error', { message: 'simulated crash' })));
  await page.waitForFunction(() => /stopped unexpectedly and was restarted\. The model on screen is unchanged\./.test(document.querySelector('#status').textContent), null, { timeout: 60000 });
  assert.equal(await workers(page), workersBefore + 1);
  await awayFromFields(page);
  await page.keyboard.press('Control+z');
  await page.waitForFunction(() => Number(document.querySelector('#status').dataset.volume) === 50 * 20 * 10 + 2 * 6000, null, { timeout: 30000 });
  await ready(page);
  console.log(`PASS ${mode}: a crash restarts the engine by itself, blames no step, keeps the model, and the next operations succeed`);

  // 4. A restart that fails too ends in the error state with Restart geometry engine, which works, also from the palette.
  await page.evaluate(() => { window.__failWorkers = true; window.__workers.at(-1).dispatchEvent(new ErrorEvent('error', { message: 'simulated crash' })); });
  await page.waitForFunction(() => document.querySelector('#status').dataset.state === 'error' && /could not be restarted/.test(document.querySelector('#canvas-notice').textContent), null, { timeout: 60000 });
  await page.locator('#kernel-restart').waitFor({ state: 'visible' });
  const failedState = await snapshot(page);
  assert.equal(failedState.volume, String(50 * 20 * 10 + 2 * 6000), 'the model on screen is kept in the error state');
  await page.evaluate(() => { window.__failWorkers = false; });
  await page.locator('#kernel-restart').click();
  await page.waitForFunction(() => /The geometry engine was restarted/.test(document.querySelector('#status').textContent) && document.querySelector('#status').dataset.state === 'ready', null, { timeout: 60000 });
  assert.equal(await page.locator('#kernel-restart').isVisible(), false);
  await page.keyboard.press('Control+Shift+z');
  await page.waitForFunction(() => Number(document.querySelector('#status').dataset.volume) === 60 * 20 * 10 + 2 * 6000, null, { timeout: 30000 });
  await ready(page);
  // The palette offers the restart too (the ribbon may be hidden).
  workersBefore = await workers(page);
  await page.keyboard.press('Control+k');
  await page.locator('#command-palette-input').fill('restart geometry');
  await page.locator('#command-palette-list li').filter({ hasText: 'Restart Geometry Engine' }).first().waitFor();
  await page.keyboard.press('Enter');
  await page.waitForFunction((count) => window.__workers.length === count + 1, workersBefore, { timeout: 10000 });
  await ready(page);
  console.log(`PASS ${mode}: a failed restart shows the error state with Restart geometry engine; the button and the palette command both restart it`);
}
