import assert from 'node:assert/strict';
import { join } from 'node:path';
import { readFile, writeFile } from 'node:fs/promises';
import { parseScale } from '../src/drawing-views.js';
import { armFileChooser } from './file-chooser.js';
import { allCurrent, featureCount, makeBox, palette, states, views } from './drawing-browser.js';

// Drawings across documents (docs/DRAWINGS.md), with real input: a project with sheets saved to a file and opened again; a second
// document tab with its own sheets and results (a tab shown again draws its views from its kept results at once); recovery after a
// reload with a sheet open; and a generated 40-body assembly with ten views: the time to compute them, frame times while the sheet is
// zoomed and panned during the computation, and Stop in the middle of it (the views stay out of date until Update Views).

const settled = (page, count) => page.waitForFunction((expected) => {
  const s = document.querySelector('#status');
  return s.dataset.state === 'ready' && s.dataset.tool === 'idle' && JSON.parse(s.dataset.features || '[]').length === expected;
}, count, { timeout: 240000 });
const tabs = (page) => page.evaluate(() => [...document.querySelectorAll('#doc-tabs .doc-tab')].map((tab) => ({ id: tab.dataset.doc, name: tab.querySelector('.doc-tab-name').textContent, selected: tab.getAttribute('aria-selected') === 'true' })));
const showTab = async (page, id) => {
  await page.locator(`#doc-tabs .doc-tab[data-doc="${id}"]`).click();
  await page.waitForFunction((doc) => document.querySelector('#status').dataset.document === doc, id, { timeout: 30000 });
};
const sheetNames = (page) => page.evaluate(() => [...document.querySelectorAll('#browser-drawings .drawing-sheet-name')].map((node) => node.textContent));
const openSheet = async (page, name) => {
  await page.locator('#browser-drawings .drawing-sheet-name', { hasText: name }).first().click();
  await page.waitForFunction(() => document.body.classList.contains('drawing-mode'));
};
const finish = async (page) => {
  await palette(page, 'Finish Drawing');
  await page.waitForFunction(() => !document.body.classList.contains('drawing-mode'));
};
// The model width the first view of the open sheet draws: its visible lines' width on the sheet over its scale.
const modelWidth = async (page, scale) => (await views(page))[Object.keys(await views(page))[0]].lines.width / scale;
const openFile = async (page, path, count) => {
  await armFileChooser(page);
  const chooser = page.waitForEvent('filechooser');
  await page.keyboard.press('Control+o');
  await (await chooser).setFiles(path);
  await settled(page, count);
};

// `page` comes from exerciseDrawings: one tab, two boxes (55 mm wide together), sheets "Sheet 1" (front 2:1, right, top) and
// "Details", the Design workspace shown.
export async function exerciseDrawingDocuments(page, directory) {
  // ---- Save to a file: version 20 with both sheets ----------------------------------------------------------------------------------
  await page.locator('#viewport').focus();
  const [download] = await Promise.all([page.waitForEvent('download'), (async () => {
    await page.keyboard.press('Control+s');
    await page.locator('#project-dialog').waitFor({ state: 'visible' });
    await page.locator('#project-dialog-name').fill('Drawing Test');
    await page.locator('#project-dialog-ok').click();
  })()]);
  const file = join(directory, 'drawing-test.foundry.json');
  await download.saveAs(file);
  await page.waitForSelector('#status[data-project-dirty="false"]');
  const saved = JSON.parse(await readFile(file, 'utf8'));
  assert.equal(saved.version, 20);
  assert.deepEqual(saved.document.metadata.drawings.sheets.map((sheet) => [sheet.name, sheet.views.length]), [['Sheet 1', 3], ['Details', 0]]);
  const [first] = await tabs(page);

  // ---- A second tab has its own sheets and results ----------------------------------------------------------------------------------
  await page.locator('#doc-new').click();
  await page.waitForFunction(() => document.querySelectorAll('#doc-tabs .doc-tab').length === 2);
  await settled(page, 0);
  assert.equal(await page.locator('#browser-drawings').isVisible(), false, 'a new design has no sheets');
  await makeBox(page, [-40, -20], [0, 0], 40 * 20 * 25);
  await palette(page, 'New Drawing');
  await page.waitForSelector('#drawing-panel[aria-label="New Drawing"]');
  await page.locator('#drawing-ok').click();
  await page.waitForSelector('#drawing-panel[aria-label="Base View"]');
  await allCurrent(page, 1);
  await page.waitForFunction(() => document.querySelector('#drawing-panel input[name="scale"]')?.value);
  const secondScale = parseScale(await page.locator('#drawing-panel input[name="scale"]').inputValue());
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => document.querySelector('#drawing-panel').hidden);
  assert.ok(Math.abs(await modelWidth(page, secondScale) - 40) < 0.01, 'the second tab draws its own 40 mm box');
  assert.deepEqual(await sheetNames(page), ['Sheet 1']);
  const second = (await tabs(page)).find((tab) => tab.selected);

  // Back to the first tab: its sheets, and its views drawn from its kept results at once (nothing to compute).
  await showTab(page, first.id);
  assert.equal(await page.evaluate(() => document.body.classList.contains('drawing-mode')), false, 'a tab switch leaves the workspace');
  assert.deepEqual(await sheetNames(page), ['Sheet 1', 'Details']);
  await openSheet(page, 'Sheet 1');
  assert.deepEqual(Object.values(await states(page)), ['current', 'current', 'current'], 'the first tab kept its results');
  assert.ok(Math.abs(await modelWidth(page, 2) - 55) < 0.01, 'and they are its own (55 mm: both boxes)');
  await showTab(page, second.id);
  await openSheet(page, 'Sheet 1');
  await allCurrent(page, 1, 30000);
  assert.ok(Math.abs(await modelWidth(page, secondScale) - 40) < 0.01, 'the second tab still shows its own lines');
  await finish(page);

  // ---- Open the saved file (the first tab closed): both sheets, views computed from the opened model ---------------------------------
  await page.locator(`#doc-tabs .doc-tab[data-doc="${first.id}"]`).click({ button: 'middle' }); // saved: it closes at once
  await page.waitForFunction(() => document.querySelectorAll('#doc-tabs .doc-tab').length === 1);
  await openFile(page, file, 2);
  await page.waitForFunction(() => document.querySelectorAll('#doc-tabs .doc-tab').length === 2);
  assert.deepEqual(await sheetNames(page), ['Sheet 1', 'Details']);
  await openSheet(page, 'Sheet 1');
  await allCurrent(page, 3);
  assert.ok(Math.abs(await modelWidth(page, 2) - 55) < 0.01, 'the opened project draws both boxes');
  // The unsaved second tab is closed (its changes discarded): its results go with it.
  await page.locator(`#doc-tabs .doc-tab[data-doc="${second.id}"]`).click({ button: 'middle' });
  await page.locator('#close-document-dialog').waitFor({ state: 'visible' });
  await page.locator('#close-document-discard').click();
  await page.waitForFunction(() => document.querySelectorAll('#doc-tabs .doc-tab').length === 1);

  // ---- Recovery after a reload with a sheet open ------------------------------------------------------------------------------------
  if (!await page.evaluate(() => document.body.classList.contains('drawing-mode'))) await openSheet(page, 'Sheet 1');
  await allCurrent(page, 3);
  const before = await views(page);
  const base = Object.keys(before)[0];
  const at = before[base].screen;
  await page.mouse.move(at.x + at.width / 2, at.y + at.height / 2);
  await page.mouse.down();
  await page.mouse.move(at.x + at.width / 2 + 40, at.y + at.height / 2 + 30, { steps: 5 });
  await page.mouse.up();
  const moved = (await views(page))[base].at;
  assert.ok(Math.abs(moved[0] - before[base].at[0]) > 1, 'the view moved');
  await page.waitForSelector('#status[data-project-dirty="true"]');
  await page.waitForTimeout(1500); // the recovery copy is written shortly after a change (and again as the page goes)
  const accept = (dialog) => { void dialog.accept().catch(() => {}); };
  page.on('dialog', accept);
  try {
    await page.reload();
  } finally { page.off('dialog', accept); }
  await page.waitForSelector('#status[data-state="ready"]', { timeout: 120000 });
  await page.locator('#doc-banner').waitFor({ state: 'visible', timeout: 30000 });
  await page.getByRole('button', { name: 'Recover', exact: true }).click();
  await settled(page, 2);
  assert.deepEqual(await sheetNames(page), ['Sheet 1', 'Details'], 'the sheets came back with the recovered work');
  await openSheet(page, 'Sheet 1');
  await allCurrent(page, 3);
  assert.deepEqual((await views(page))[base].at, moved, 'with the view where it was moved to');
  await finish(page);
  assert.equal(await featureCount(page), 2);
}

// ---- Timing: ten views of a generated 40-body assembly ---------------------------------------------------------------------------------
// Eight components of five bodies (boxes and cylinders), one A1 sheet: a front view with four aligned projected views and an isometric
// one, and back, bottom and two more isometric base views.
export function assemblyProject() {
  const features = [];
  const owners = [];
  const components = [{ id: 'root', name: 'Root', parent: null }];
  for (let c = 0; c < 8; c++) {
    components.push({ id: `c${c + 1}`, name: `Module ${c + 1}`, parent: 'root' });
    for (let i = 0; i < 5; i++) {
      const n = c * 5 + i, id = `f${n + 1}`;
      const u = (n % 8) * 30, v = Math.floor(n / 8) * 30;
      features.push(n % 2
        ? { id, type: 'cylinder', operation: 'new', placement: { origin: 'XY' }, u: u + 10, v: v + 10, diameter: 12, height: 15 + (n % 4) * 5 }
        : { id, type: 'box', operation: 'new', placement: { origin: 'XY' }, u, v, length: 20, width: 20, height: 10 + (n % 3) * 5 });
      owners.push({ body: id, component: `c${c + 1}` });
    }
  }
  const look = { hidden: 'dashed', tangent: 'off', centres: true }, pictorial = { hidden: 'off', tangent: 'thin', centres: false };
  const views = [
    { id: 'v1', kind: 'base', orientation: 'front', scale: 0.5, at: [170, 200], bodies: { mode: 'visible' }, ...look },
    { id: 'v2', kind: 'projected', parent: 'v1', step: [1, 0], at: [360, 200], ...look },
    { id: 'v3', kind: 'projected', parent: 'v1', step: [0, 1], at: [170, 400], ...look },
    { id: 'v4', kind: 'projected', parent: 'v1', step: [-1, 0], at: [50, 200], ...look },
    { id: 'v5', kind: 'projected', parent: 'v1', step: [1, 1], at: [400, 450], ...pictorial },
    { id: 'v6', kind: 'base', orientation: 'iso-top-left', scale: 0.5, at: [600, 450], bodies: { mode: 'visible' }, ...pictorial },
    { id: 'v7', kind: 'base', orientation: 'back', scale: 0.5, at: [600, 200], bodies: { mode: 'visible' }, ...look },
    { id: 'v8', kind: 'base', orientation: 'bottom', scale: 0.5, at: [760, 200], bodies: { mode: 'visible' }, ...look },
    { id: 'v9', kind: 'base', orientation: 'iso-bottom-right', scale: 0.5, at: [760, 450], bodies: { mode: 'visible' }, ...pictorial },
    { id: 'v10', kind: 'projected', parent: 'v1', step: [0, -1], at: [170, 110], ...look },
  ];
  const drawings = { sheets: [{ id: 's1', name: 'Assembly', size: 'A1', orientation: 'landscape', projection: 'first', title: { title: '', partNumber: '', material: '', scale: '', date: '2026-01-01', drawnBy: '' }, views }] };
  return JSON.stringify({ format: 'idea-foundry-project', version: 20, name: 'Assembly', document: { features, metadata: { assembly: { version: 1, components, owners }, drawings } } });
}

const stats = (times) => {
  const sorted = [...times].sort((a, b) => a - b);
  const at = (q) => sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))] ?? 0;
  return { frames: sorted.length, median: Number(at(0.5).toFixed(1)), p95: Number(at(0.95).toFixed(1)), max: Number(at(1).toFixed(1)) };
};
// Frame times (rAF to rAF) while the sheet is zoomed by the wheel every other frame: `limit` frames, or (`untilCurrent`) until every view
// of the sheet is current.
const zoomFrames = (page, untilCurrent, limit) => page.evaluate(async ({ untilCurrent: wait, limit: most }) => {
  const canvas = document.querySelector('#drawing-canvas');
  const done = () => { const values = Object.values(JSON.parse(canvas.dataset.states || '{}')); return wait && values.length > 0 && values.every((state) => state === 'current'); };
  const box = canvas.getBoundingClientRect();
  const times = [];
  let last = performance.now();
  const began = performance.now();
  for (let i = 0; times.length < most && !done() && performance.now() - began < 300000; i++) {
    if (i % 2) canvas.dispatchEvent(new WheelEvent('wheel', { deltaY: i % 40 < 20 ? -30 : 30, clientX: box.x + box.width * 0.4, clientY: box.y + box.height * 0.4, bubbles: true, cancelable: true }));
    // The next frame (a page that produces no frame for a second still ends the wait: that second is recorded as it is).
    await new Promise((resolve) => { requestAnimationFrame(resolve); setTimeout(resolve, 1000); });
    const now = performance.now();
    times.push(now - last);
    last = now;
  }
  return times;
}, { untilCurrent, limit });

// `report(timing)` hears the numbers before they are checked.
export async function exerciseDrawingTiming(page, directory, { report = () => {} } = {}) {
  const file = join(directory, 'assembly.foundry.json');
  await writeFile(file, assemblyProject());
  await page.locator('#viewport').focus();
  await openFile(page, file, 40);
  assert.deepEqual(await sheetNames(page), ['Assembly']);

  // Open the sheet, then zoom (wheel, every other frame) and pan (middle button) while the ten views compute; right after, the same zoom
  // in the same tab with nothing computing (this machine's own frame time for the sheet at that moment: software rendering in CI is much
  // slower, and a shared runner's speed drifts from one moment to the next). Three samples, each in a fresh tab of the same project (a
  // new document: nothing computed yet), the tab before it closed. The checks take the best of the three, so one slow moment of a
  // shared runner cannot fail them.
  const measure = async () => {
    const began = Date.now();
    await openSheet(page, 'Assembly');
    // Main-thread tasks over 50 ms from here until the views are done (the page's own work while the worker computes).
    await page.evaluate(() => {
      window.__drawingLong = [];
      window.__drawingLongObserver = new PerformanceObserver((list) => { for (const entry of list.getEntries()) window.__drawingLong.push(entry.duration); });
      window.__drawingLongObserver.observe({ type: 'longtask' });
    });
    const canvasBox = await page.locator('#drawing-canvas').boundingBox();
    const pan = (async () => {
      const x = canvasBox.x + canvasBox.width * 0.7, y = canvasBox.y + canvasBox.height * 0.8;
      await page.mouse.move(x, y);
      await page.mouse.down({ button: 'middle' });
      const start = Date.now();
      for (let i = 0; i < 40; i++) await page.mouse.move(x - i * 3, y - i * 2);
      await page.mouse.up({ button: 'middle' });
      return Date.now() - start;
    })();
    const [during, panMs] = await Promise.all([zoomFrames(page, true, 6000), pan]);
    await allCurrent(page, 10, 600000);
    const computeMs = Date.now() - began;
    const long = await page.evaluate(() => { window.__drawingLongObserver.disconnect(); return window.__drawingLong; });
    const idle = stats(await zoomFrames(page, false, 60));
    return { computeMs, frames: stats(during), idle, panMovesMs: panMs, longTasks: { count: long.length, totalMs: Math.round(long.reduce((sum, value) => sum + value, 0)), maxMs: Math.round(Math.max(0, ...long)) } };
  };
  const samples = [];
  for (let i = 0; i < 3; i++) {
    if (i) {
      const before = (await tabs(page)).find((tab) => tab.selected);
      await finish(page);
      await openFile(page, file, 40);
      await page.locator(`#doc-tabs .doc-tab[data-doc="${before.id}"]`).click({ button: 'middle' }); // opened from a file: it closes at once
      await page.waitForFunction((id) => !document.querySelector(`#doc-tabs .doc-tab[data-doc="${id}"]`), before.id);
    }
    samples.push(await measure());
  }
  const segments = await page.evaluate(() => [...document.querySelectorAll('#drawing-canvas .dw-view path')].reduce((n, path) => n + (path.getAttribute('d').match(/[LCA]/g) ?? []).length, 0));
  const best = (list, value) => list.reduce((a, b) => (value(b) < value(a) ? b : a));
  // The sample whose frames while computing came closest to its own idle frames.
  const bestPair = best(samples, (sample) => sample.frames.median / Math.max(25, 1.5 * sample.idle.median));
  const timing = {
    views: 10, bodies: 40, computeMs: bestPair.computeMs, segments, framesWhileComputing: bestPair.frames, framesIdle: bestPair.idle,
    panMovesMs: bestPair.panMovesMs, longTasks: best(samples, (sample) => sample.longTasks.maxMs).longTasks,
    samples: samples.map((sample) => ({ computeMs: sample.computeMs, median: sample.frames.median, idleMedian: sample.idle.median, p95: sample.frames.p95, longMaxMs: sample.longTasks.maxMs })),
  };
  report(timing);
  assert.ok(segments > 500, `the views have their line work (${segments} segments)`);
  // Pan and zoom stay smooth while the views compute: the work is in the worker and the page only draws results as they come, so
  // frames are about as quick as the same zoom with nothing computing, and the page's own work comes in short pieces. The best of the
  // three samples, each against its own idle frames.
  assert.ok(timing.framesWhileComputing.median <= Math.max(25, 1.5 * timing.framesIdle.median), `frames while computing against idle: ${JSON.stringify(timing)}`);
  assert.ok(timing.longTasks.maxMs < 500, `no long stall of the page while computing: ${JSON.stringify(timing.samples)}`);

  // ---- Stop during the calculation: the same project in another tab computes its own views; Esc stops them ----------------------------
  await finish(page);
  await openFile(page, file, 40);
  await openSheet(page, 'Assembly');
  await page.waitForFunction(() => /Drawing (view \d+ of \d+|the view)/.test(document.querySelector('#status').textContent), null, { timeout: 120000 });
  await page.locator('#drawing-workspace').focus();
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => /Stopped/.test(document.querySelector('#status').textContent), null, { timeout: 10000 });
  await page.waitForTimeout(1000);
  const stopped = Object.values(await states(page));
  assert.ok(stopped.every((state) => state === 'current' || state === 'stale'), `nothing computes or waits after Stop: ${stopped}`);
  assert.ok(stopped.some((state) => state === 'stale'), `views stay out of date: ${stopped}`);
  await page.waitForTimeout(1000);
  assert.deepEqual(Object.values(await states(page)), stopped, 'and nothing more was computed');
  await palette(page, 'Update Views');
  await allCurrent(page, 10, 600000);
  await finish(page);
  return timing;
}
