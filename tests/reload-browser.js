import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { startToEdit } from './box-tool-browser.js';
import { originPlane } from './origin-pick.js';

// Ctrl+R and F5 through real key presses: the page reloads at once with no browser question and the unsaved work comes back by
// itself (no offer bar); F5, a press while a text field in a dialog has focus, a second press straight after the first and an open
// sketch behave the same; a plain reload (page.reload(), as the browser's own menu does) still gives an empty workspace and the
// offer bar; and when the copy cannot be written (the write fails, or does not finish in time) the keys fall back to an ordinary
// reload that asks first.
//
// The runner pretends the browser is not automated (navigator.webdriver false), so the app's real "leave page?" handler runs and
// a question shows up here as a `beforeunload` dialog, which this suite records and accepts. It also lets a test make writes to the
// recovery store fail (`window.__recoveryWrites = 'fail'`) or never finish ('stall').
export const reloadInitScript = () => {
  Object.defineProperty(Navigator.prototype, 'webdriver', { get: () => false, configurable: true });
  // Headless Chromium has no file picker to show: Save downloads the file instead.
  delete window.showSaveFilePicker; delete window.showOpenFilePicker;
  const transaction = IDBDatabase.prototype.transaction;
  IDBDatabase.prototype.transaction = function (stores, mode, ...rest) {
    const how = window.__recoveryWrites;
    if (this.name === 'idea-foundry-recovery' && mode === 'readwrite' && how === 'fail') throw new DOMException('the test made this write fail', 'UnknownError');
    if (this.name === 'idea-foundry-recovery' && mode === 'readwrite' && how === 'stall') return { objectStore: () => ({ put() {}, delete() {} }), commit() {} };
    return transaction.call(this, stores, mode, ...rest);
  };
};

const status = (page) => page.locator('#status');
const dataset = (page, name) => status(page).getAttribute(`data-${name}`);
const features = async (page) => JSON.parse((await dataset(page, 'features')) || '[]');
const banner = (page) => page.locator('#doc-banner');
const tabText = async (page) => (await page.locator('.doc-tab').innerText()).trim();
const ready = (page) => page.waitForSelector('#status[data-state="ready"]', { timeout: 120000 });
const settled = (page, count) => page.waitForFunction((expected) => {
  const s = document.querySelector('#status');
  return s.dataset.state === 'ready' && s.dataset.tool === 'idle' && JSON.parse(s.dataset.features || '[]').length === expected;
}, count, { timeout: 30000 });
const addBox = async (page, a, b, expected) => {
  await startToEdit(page, { a, b });
  await ready(page);
  await page.locator('#box-ok').click();
  await settled(page, expected);
};
const stored = (page) => page.evaluate(() => new Promise((resolve, reject) => {
  const request = indexedDB.open('idea-foundry-recovery', 1);
  request.onerror = () => reject(request.error);
  request.onsuccess = () => {
    const db = request.result;
    const all = db.transaction('summaries').objectStore('summaries').getAll();
    all.onsuccess = () => { db.close(); resolve(all.result); };
    all.onerror = () => reject(all.error);
  };
}));
const waitStored = async (page, test, what, timeout = 20000) => {
  const until = Date.now() + timeout;
  let records = [];
  while (Date.now() < until) {
    records = await stored(page);
    if (test(records)) return records;
    await page.waitForTimeout(250);
  }
  throw new Error(`${what}: stored ${JSON.stringify(records)}`);
};
// A rename is an unsaved change of its own (the name is in the file).
const rename = async (page, name) => {
  await page.locator('.doc-tab').dblclick();
  await page.locator('#project-dialog-name').fill(name);
  await page.locator('#project-dialog-ok').click();
  await page.waitForFunction((expected) => document.querySelector('#status').dataset.project === expected, name);
};
// Everything the restored page must match, read from the page's own test hooks.
const snapshot = async (page) => {
  const data = await status(page).evaluate((s) => ({ ...s.dataset }));
  return {
    features: data.features ?? null, featureStates: data.featureStates ?? null, timelinePosition: data.timelinePosition ?? null, volume: data.volume ?? null, bodies: data.bodies ?? null,
    assembly: data.assembly ?? null, project: data.project ?? null, dirty: data.projectDirty ?? null, tab: await tabText(page),
  };
};
// A marker in this page's window and its time origin: both change only when the page is really loaded again.
const pageLoad = (page) => page.evaluate(() => { window.__reloadMarker ??= Math.random(); return { marker: window.__reloadMarker, origin: performance.timeOrigin }; });
const freshLoad = async (page, before) => {
  const after = await page.evaluate(() => ({ marker: window.__reloadMarker ?? null, origin: performance.timeOrigin }));
  assert.equal(after.marker, null, 'the page was really loaded again (the old window is gone)');
  assert.notEqual(after.origin, before.origin, 'a new page load');
};

export async function exerciseReload(context, page, { mode, dialogs }) {
  const evidence = '.cache/evidence/reload';
  await mkdir(evidence, { recursive: true });
  const noDialogs = (what) => assert.deepEqual(dialogs.splice(0), [], `${what}: no browser question or other dialog`);
  // Press `combo` and wait until the next page has loaded and is ready.
  const pressAndLoad = async (combo) => {
    const loaded = page.waitForEvent('load', { timeout: 30000 });
    await page.keyboard.press(combo);
    await loaded;
  };
  const restored = async (before, what) => {
    await ready(page);
    await page.waitForSelector('#status[data-reload="restored"]', { timeout: 60000 });
    await settled(page, JSON.parse(before.features || '[]').length);
    assert.deepEqual(await snapshot(page), before, `${what}: the same model, timeline, name and unsaved mark are back`);
    assert.equal(await banner(page).isVisible(), false, `${what}: no recovery bar`);
    assert.match(await status(page).innerText(), new RegExp(`Reloaded · "${before.project}" is back · \\d+ steps? .*not saved yet`), `${what}: the status line says so`);
    // The recovered copy was replaced by this page's own: exactly one copy, of this page.
    await waitStored(page, (records) => records.length === 1 && records[0].steps === JSON.parse(before.features || '[]').length, `${what}: one copy remains, this page's`);
    noDialogs(what);
  };

  // ---- 1. A small unsaved model: two boxes and a name ---------------------------------------------------------------------------
  await page.waitForFunction(() => document.querySelector('#status').dataset.recovery === 'none', null, { timeout: 20000 });
  await addBox(page, [0, 0], [30, 20], 1);
  await addBox(page, [40, 0], [60, 15], 2);
  await rename(page, 'Reload part');
  const model = await snapshot(page);
  assert.equal(model.dirty, 'true');
  assert.equal(model.tab, 'Reload part*');
  assert.equal(JSON.parse(model.features).length, 2);
  if (mode === 'production') await page.screenshot({ path: `${evidence}/1-before-ctrl-r.png` });

  // ---- 2. Ctrl+R at once after the last change: no question, a new page, the work back, no bar ---------------------------------
  let load = await pageLoad(page);
  await pressAndLoad('Control+r');
  await freshLoad(page, load);
  await restored(model, 'Ctrl+R');
  if (mode === 'production') await page.screenshot({ path: `${evidence}/2-after-ctrl-r.png` });

  // ---- 3. F5 --------------------------------------------------------------------------------------------------------------------
  load = await pageLoad(page);
  await pressAndLoad('F5');
  await freshLoad(page, load);
  await restored(model, 'F5');

  // ---- 4. Ctrl+Shift+R while a text field in a dialog has focus: the typed, unconfirmed name is not kept ------------------------
  await page.locator('.doc-tab').dblclick();
  await page.locator('#project-dialog-name').fill('Half typed');
  assert.equal(await page.evaluate(() => document.activeElement?.id), 'project-dialog-name', 'the text field has focus');
  load = await pageLoad(page);
  await pressAndLoad('Control+Shift+R');
  await freshLoad(page, load);
  await restored(model, 'Ctrl+Shift+R in a text field');
  assert.equal(await page.locator('#project-dialog').evaluate((dialog) => dialog.open), false, 'the dialog is not open after the reload');

  // ---- 5. A second Ctrl+R straight after the first --------------------------------------------------------------------------------
  load = await pageLoad(page);
  await pressAndLoad('Control+r');
  // At once, before this page is ready: the copy the first press noted is named again.
  const second = await page.evaluate(() => ({ state: document.querySelector('#status')?.dataset.state ?? null, reload: document.querySelector('#status')?.dataset.reload ?? null }));
  const loadAgain = await pageLoad(page);
  await pressAndLoad('Control+r');
  await freshLoad(page, loadAgain);
  assert.notEqual(loadAgain.origin, load.origin);
  await restored(model, 'a second Ctrl+R straight after the first');
  console.log(`[reload] second press came while the page was ${second.state} (reload note: ${second.reload ?? 'not read yet'})`);

  // ---- 6. An open sketch comes back as Recover gives it: a finished sketch step --------------------------------------------------
  await page.getByRole('button', { name: 'Create Sketch', exact: true }).click();
  await originPlane(page, 'XY').click();
  await page.locator('#sketch-panel[data-phase="draw"]').waitFor();
  await page.getByRole('button', { name: 'Circle', exact: true }).click();
  await page.getByLabel('Sketch local X', { exact: true }).fill('10');
  await page.getByLabel('Sketch local Y', { exact: true }).fill('10');
  await page.locator('#sketch-enter').click();
  await page.locator('#sketch-size').fill('10');
  await page.locator('#sketch-enter').click();
  load = await pageLoad(page);
  await pressAndLoad('Control+r');
  await freshLoad(page, load);
  await ready(page);
  await page.waitForSelector('#status[data-reload="restored"]', { timeout: 60000 });
  await settled(page, 3);
  const withSketch = await features(page);
  assert.deepEqual(withSketch.slice(0, 2), JSON.parse(model.features), 'the accepted steps are unchanged');
  assert.equal(withSketch[2].type, 'sketch', 'the open sketch is a finished sketch step');
  assert.match(await status(page).innerText(), /Reloaded · "Reload part" is back · 3 steps · the open sketch was restored as a finished sketch step/);
  assert.equal(await page.locator('#sketch-panel[data-phase="draw"]').count(), 0, 'no sketch is open');
  assert.equal(await banner(page).isVisible(), false);
  noDialogs('an open sketch');
  const withSketchModel = await snapshot(page);

  // ---- 7. A plain reload (the browser's own) keeps today's behaviour: question, empty workspace, the offer bar ----------------
  await page.reload();
  await ready(page);
  await page.waitForFunction(() => document.querySelector('#status').dataset.recovery !== undefined, null, { timeout: 20000 });
  const asked = dialogs.splice(0);
  assert.deepEqual(asked.map((dialog) => dialog.type), ['beforeunload'], 'the browser asks before a plain reload with unsaved work');
  assert.deepEqual(await features(page), [], 'a plain reload starts with an empty workspace');
  await banner(page).waitFor({ state: 'visible', timeout: 20000 });
  assert.match(await banner(page).locator('.recovery-text').innerText(), /found: "Reload part", 3 steps\.$/);
  assert.equal(await dataset(page, 'reload'), null, 'nothing is restored by itself');
  await page.getByRole('button', { name: 'Recover', exact: true }).click();
  await settled(page, 3);
  await banner(page).waitFor({ state: 'hidden' });
  assert.match(await status(page).innerText(), /Recovered "Reload part" · 3 steps/);
  assert.deepEqual(await snapshot(page), withSketchModel, 'Recover brings back the same thing as the keys');
  await waitStored(page, (records) => records.length === 1 && records[0].steps === 3, 'the recovered page keeps its own copy');

  // ---- 8. The copy cannot be written: the keys fall back to an ordinary reload, which asks first ---------------------------------
  await page.evaluate(() => { window.__recoveryWrites = 'fail'; });
  await rename(page, 'Renamed, not kept');
  await page.waitForSelector('#status[data-recovery="off"]', { timeout: 20000 });
  load = await pageLoad(page);
  await pressAndLoad('Control+r');
  await freshLoad(page, load);
  assert.deepEqual(dialogs.splice(0).map((dialog) => dialog.type), ['beforeunload'], 'a failed write: the browser asks first');
  await ready(page);
  assert.deepEqual(await features(page), [], 'nothing is restored by itself');
  await banner(page).waitFor({ state: 'visible', timeout: 20000 });
  assert.match(await banner(page).locator('.recovery-text').innerText(), /found: "Reload part", 3 steps\.$/, 'the last copy that was written is offered');
  assert.equal(await dataset(page, 'reload'), null);
  await page.getByRole('button', { name: 'Recover', exact: true }).click();
  await settled(page, 3);
  await waitStored(page, (records) => records.length === 1 && records[0].steps === 3, 'the recovered page keeps its own copy');

  // ---- 9. The write does not finish in time: the same fallback, after the wait ---------------------------------------------------
  await page.evaluate(() => { window.__recoveryWrites = 'stall'; });
  await rename(page, 'Renamed, not kept');
  await page.waitForTimeout(1000); // the copy's own write is due and never finishes
  load = await pageLoad(page);
  const pressed = Date.now();
  await pressAndLoad('F5');
  const waited = Date.now() - pressed;
  await freshLoad(page, load);
  assert.deepEqual(dialogs.splice(0).map((dialog) => dialog.type), ['beforeunload'], 'a write that does not finish: the browser asks first');
  assert.ok(waited >= 1900, `the keys waited for the write first (${waited} ms)`);
  await ready(page);
  assert.deepEqual(await features(page), []);
  await banner(page).waitFor({ state: 'visible', timeout: 20000 });
  assert.match(await banner(page).locator('.recovery-text').innerText(), /found: "Reload part", 3 steps\.$/);
  await page.getByRole('button', { name: 'Discard', exact: true }).click();
  await banner(page).waitFor({ state: 'hidden' });
  await waitStored(page, (records) => records.length === 0, 'Discard deletes the copy');

  // ---- 10. Nothing unsaved and nothing open: Ctrl+R just reloads --------------------------------------------------------------------
  load = await pageLoad(page);
  await pressAndLoad('Control+r');
  await freshLoad(page, load);
  await ready(page);
  await page.waitForFunction(() => document.querySelector('#status').dataset.recovery === 'none', null, { timeout: 20000 });
  assert.deepEqual(await features(page), []);
  assert.equal(await banner(page).isVisible(), false);
  assert.equal(await dataset(page, 'reload'), null);
  noDialogs('nothing unsaved');

  // ---- 11. A project that is saved in a file comes back too, still marked as saved --------------------------------------------------
  await addBox(page, [0, 0], [30, 20], 1);
  await page.keyboard.press('Control+s');
  await page.locator('#project-dialog').waitFor({ state: 'visible' });
  await page.locator('#project-dialog-name').fill('Saved part');
  await Promise.all([page.waitForEvent('download'), page.locator('#project-dialog-ok').click()]);
  await page.waitForFunction(() => document.querySelector('#status').dataset.projectDirty === 'false');
  await waitStored(page, (records) => records.length === 0, 'a saved project keeps no copy');
  const savedModel = await snapshot(page);
  assert.equal(savedModel.tab, 'Saved part');
  assert.equal(savedModel.dirty, 'false');
  load = await pageLoad(page);
  await pressAndLoad('Control+r');
  await freshLoad(page, load);
  await ready(page);
  await page.waitForSelector('#status[data-reload="restored"]', { timeout: 60000 });
  await settled(page, 1);
  assert.deepEqual(await snapshot(page), savedModel, 'a saved project: the same model and name are back, with no unsaved mark');
  assert.match(await status(page).innerText(), /Reloaded · "Saved part" is back · 1 step · the next Save asks which file to save to/);
  assert.equal(await banner(page).isVisible(), false);
  await waitStored(page, (records) => records.length === 0, 'no copy is left of a saved project');
  noDialogs('a saved project');
  // Nothing is unsaved, so a plain reload afterwards asks nothing and offers nothing.
  await page.reload();
  await ready(page);
  await page.waitForFunction(() => document.querySelector('#status').dataset.recovery === 'none', null, { timeout: 20000 });
  assert.deepEqual(await features(page), []);
  assert.equal(await banner(page).isVisible(), false);
  noDialogs('a plain reload of a saved project');
}
