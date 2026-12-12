import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { startToEdit } from './box-tool-browser.js';
import { originPlane } from './origin-pick.js';
import { onlyIn, nowhere } from './message-places.js';

// Document tabs (Fusion's) through the real page: + and File ▸ New open new tabs, two documents keep different bodies and their own
// Undo history, switching back and forth rebuilds nothing (the kernel request counter of `?timing` stays put) and a document that is
// not shown never paints (a held Open that finishes in the background), a switch accepts the open command or stays and says why,
// Next / Previous Document (Ctrl+Tab and the palette), drag to reorder, opening a file that is already open shows its tab, File ▸
// Open reuses an untouched Untitled tab, closing a dirty tab asks Save / Don't Save / Cancel, a background engine crash restarts
// that document's engine by itself, Ctrl+R brings every tab back in order with the same active tab and saved state, and leaving
// with a dirty background tab asks first.
//
// The page pretends not to be automated (so the real "leave page?" handler runs), has an in-memory File System Access fake whose
// handles answer isSameEntry, and records every modeling worker (window.__workers, in creation order) with a way to hold the next
// mesh reply (window.__holdNext / __held), as engine-recovery-browser.js does.
export const tabsInitScript = () => {
  Object.defineProperty(Navigator.prototype, 'webdriver', { get: () => false, configurable: true });
  window.__files = new Map();
  window.__next = null;
  const handleFor = (name) => ({
    name, kind: 'file',
    async isSameEntry(other) { return other?.name === name; },
    async getFile() { return new File([window.__files.get(name) ?? ''], name, { type: 'application/json' }); },
    async createWritable() {
      // A write held by the test (window.__writeGate) fails once it is let through: a Save that fails while another tab is shown.
      // Its error counts the reads of its words (window.__failureRead): the save reads them only where it reports the failure.
      if (window.__writeGate) {
        const gate = window.__writeGate; window.__writeGate = null; window.__writing = true; await gate; window.__writing = false;
        const failure = new Error('the disk is full');
        Object.defineProperty(failure, 'message', { get() { window.__failureRead = (window.__failureRead ?? 0) + 1; return 'the disk is full'; } });
        throw failure;
      }
      // A write that fails at once with the given words (window.__writeFail), once.
      if (window.__writeFail) { const words = window.__writeFail; window.__writeFail = null; throw new Error(words); }
      let buffer = [];
      return { async write(data) { buffer.push(data); }, async close() { window.__files.set(name, new Blob(buffer)); }, async abort() { buffer = []; } };
    },
  });
  window.showSaveFilePicker = async (options) => handleFor(window.__next || options.suggestedName);
  window.showOpenFilePicker = async () => [handleFor(window.__next)];
  const Native = window.Worker;
  window.__workers = [];
  window.Worker = class extends Native {
    constructor(url, options) {
      super(url, options);
      if (!/^occt-(model|single)$/.test(options?.name ?? '')) return;
      window.__workers.push(this);
      this.addEventListener('message', (event) => {
        if (window.__holdNext && event.data && 'mesh' in event.data) {
          event.stopImmediatePropagation();
          window.__holdNext = false;
          window.__held = { worker: this, data: event.data };
        }
      });
    }
  };
};

const status = (page) => page.locator('#status');
const data = (page, name) => status(page).getAttribute(`data-${name}`);
const features = async (page) => JSON.parse((await data(page, 'features')) || '[]');
const triangles = (page) => page.locator('canvas').getAttribute('data-triangles');
const requests = (page) => page.evaluate(() => globalThis.__kernelRequests ?? 0);
const banner = (page) => page.locator('#doc-banner');
const tabs = (page) => page.evaluate(() => [...document.querySelectorAll('#doc-tabs .doc-tab')].map((tab) => ({
  id: tab.dataset.doc, name: tab.querySelector('.doc-tab-name').textContent, active: tab.getAttribute('aria-selected') === 'true', busy: tab.dataset.busy === 'true', steps: Number(tab.dataset.steps),
})));
const names = async (page) => (await tabs(page)).map((tab) => tab.name);
const shown = async (page) => (await tabs(page)).find((tab) => tab.active);
const tab = (page, id) => page.locator(`#doc-tabs .doc-tab[data-doc="${id}"]`);
const idle = (page, count) => page.waitForFunction((expected) => {
  const s = document.querySelector('#status');
  return s.dataset.state === 'ready' && s.dataset.tool === 'idle' && (expected === null || JSON.parse(s.dataset.features || '[]').length === expected);
}, count ?? null, { timeout: 120000 });
const showing = (page, id) => page.waitForFunction((expected) => document.querySelector('#status').dataset.document === expected, id, { timeout: 30000 });
const waitTabs = (page, expected, what) => page.waitForFunction((list) => JSON.stringify([...document.querySelectorAll('#doc-tabs .doc-tab-name')].map((name) => name.textContent)) === JSON.stringify(list), expected, { timeout: 30000 })
  .catch(async () => { assert.deepEqual(await names(page), expected, what); });
// Planes are picked from the Browser tree (XZ), which works whatever the camera and the bodies in front of it.
const addBox = async (page, a, b, count) => {
  await startToEdit(page, { a, b, plane: 'XZ' });
  await page.waitForSelector('#status[data-state="ready"]', { timeout: 30000 });
  await page.locator('#box-ok').click();
  await idle(page, count);
};
const rename = async (page, name) => {
  await page.locator('#doc-tabs .doc-tab[aria-selected="true"]').dblclick();
  await page.locator('#project-dialog').waitFor({ state: 'visible' });
  await page.locator('#project-dialog-name').fill(name);
  await page.locator('#project-dialog-ok').click();
  await page.waitForFunction((expected) => document.querySelector('#status').dataset.project === expected, name);
};
const palette = async (page, text) => {
  await page.locator('#viewport').focus();
  await page.keyboard.press('Control+k');
  await page.locator('#command-palette-input').fill(text);
  await page.locator('#command-palette-list li').filter({ hasText: text }).first().waitFor();
  await page.keyboard.press('Enter');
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
const project = (name, features) => JSON.stringify({ format: 'idea-foundry-project', version: 1, name, document: { features } });
const box = (id, u, length = 10) => ({ id, type: 'box', operation: 'new', placement: { origin: 'XY' }, u, v: 0, length, width: 10, height: 10 });

export async function exerciseDocumentTabs(page, { mode, dialogs }) {
  const evidence = '.cache/evidence/document-tabs';
  await mkdir(evidence, { recursive: true });
  const noDialogs = (what) => assert.deepEqual(dialogs.splice(0), [], `${what}: no browser dialog`);

  // ---- 1. One Untitled tab; document A gets a body and a name ---------------------------------------------------------------
  await idle(page, 0);
  assert.deepEqual(await names(page), ['Untitled']);
  const [first] = await tabs(page);
  assert.equal(first.active, true);
  assert.equal(await page.locator('#doc-tabs .doc-tab').getAttribute('role'), 'tab');
  await addBox(page, [0, 0], [30, 20], 1);
  await rename(page, 'Alpha');
  await waitTabs(page, ['Alpha*'], 'a renamed, unsaved document');
  const alpha = { id: first.id, volume: await data(page, 'volume'), triangles: await triangles(page) };

  // ---- 2. + opens a new Untitled tab with its own engine; document B gets two bodies --------------------------------------------
  const betaWorker = await page.evaluate(() => window.__workers.length); // the next modeling worker is B's
  await page.locator('#doc-new').click();
  await page.waitForFunction(() => document.querySelectorAll('#doc-tabs .doc-tab').length === 2);
  await waitTabs(page, ['Alpha*', 'Untitled'], 'the new tab goes after the last one');
  const second = await shown(page);
  assert.notEqual(second.id, alpha.id, 'the new tab is shown');
  await showing(page, second.id);
  await idle(page, 0);
  assert.equal(await data(page, 'volume'), null, 'a new document is empty');
  assert.equal(await page.locator('#undo').isDisabled(), true, 'with no Undo history of its own');
  await addBox(page, [0, 0], [10, 10], 1);
  await addBox(page, [20, 0], [40, 10], 2);
  await rename(page, 'Beta');
  const beta = { id: second.id, volume: await data(page, 'volume'), triangles: await triangles(page), features: await features(page) };
  assert.notEqual(beta.volume, alpha.volume);

  // ---- 3. Switching rebuilds nothing; each document keeps its model and its own Undo history ------------------------------------
  const before = await requests(page);
  let started = Date.now();
  await tab(page, alpha.id).click();
  await showing(page, alpha.id);
  console.log(`[document-tabs] ${mode}: a switch to A took ${Date.now() - started} ms from the click to A shown (Playwright round trips included)`);
  await idle(page, 1);
  assert.equal(await data(page, 'volume'), alpha.volume, 'A\'s model is back as it was');
  assert.equal(await triangles(page), alpha.triangles, 'and drawn');
  assert.equal(await data(page, 'project'), 'Alpha');
  assert.equal(await page.title(), 'Alpha* — Idea Foundry 3.0');
  started = Date.now();
  await tab(page, beta.id).click();
  await showing(page, beta.id);
  console.log(`[document-tabs] ${mode}: a switch back to B took ${Date.now() - started} ms`);
  await idle(page, 2);
  assert.equal(await data(page, 'volume'), beta.volume);
  assert.equal(await triangles(page), beta.triangles);
  assert.equal(await requests(page), before, 'switching back and forth asked the engines for nothing');
  // Undo in B leaves A alone, and A's history is its own.
  await page.locator('#undo').click();
  await idle(page, 1);
  await tab(page, alpha.id).click();
  await showing(page, alpha.id);
  await idle(page, 1);
  assert.equal(await data(page, 'volume'), alpha.volume, 'B\'s Undo did not touch A');
  await page.locator('#undo').click();
  await idle(page, 0);
  assert.equal(await page.locator('#redo').isDisabled(), false);
  await page.locator('#redo').click();
  await idle(page, 1);
  await tab(page, beta.id).click();
  await showing(page, beta.id);
  await idle(page, 1);
  assert.equal(await page.locator('#redo').isDisabled(), false, 'B still has its own Redo');
  await page.locator('#redo').click();
  await idle(page, 2);
  assert.equal(await data(page, 'volume'), beta.volume);
  assert.deepEqual(await names(page), ['Alpha*', 'Beta*']);

  // ---- 4. Ctrl+Tab, and Next / Previous Document in the palette (the ribbon may be hidden) ---------------------------------------
  await page.locator('#viewport').focus();
  await page.keyboard.press('Control+Tab');
  const viaKey = await page.waitForFunction((id) => document.querySelector('#status').dataset.document === id, alpha.id, { timeout: 3000 }).then(() => true, () => false);
  console.log(`[document-tabs] Ctrl+Tab ${viaKey ? 'reached the page and switched tabs' : 'was kept by the browser (the palette and File menu entries cover it)'}`);
  if (viaKey) { await page.keyboard.press('Control+Shift+Tab'); await showing(page, beta.id); }
  await page.locator('#ribbon-toggle').click();
  await page.locator('#ribbon').waitFor({ state: 'hidden' });
  await palette(page, 'Next Document');
  await showing(page, alpha.id);
  await palette(page, 'Previous Document');
  await showing(page, beta.id);
  await page.locator('#ribbon-toggle').click();
  await page.locator('#ribbon').waitFor({ state: 'visible' });
  noDialogs('switching');

  // ---- 5. A switch accepts the open command; a refused accept keeps the tab and says why ----------------------------------------
  await startToEdit(page, { a: [0, 15], b: [10, 25], plane: 'XZ' });
  await page.waitForSelector('#status[data-state="ready"]', { timeout: 30000 });
  await tab(page, alpha.id).click();
  await showing(page, alpha.id);
  await idle(page, 1);
  await tab(page, beta.id).click();
  await showing(page, beta.id);
  await idle(page, 3);
  assert.equal((await features(page)).length, 3, 'the open Box was accepted before the switch, in its own document');
  await startToEdit(page, { a: [-25, 0], b: [-15, 10], plane: 'XZ' });
  await page.locator('#panel-length').fill('nonsense');
  await page.waitForFunction(() => document.querySelector('#box-panel input[aria-invalid="true"]'), null, { timeout: 10000 });
  await tab(page, alpha.id).click();
  await page.waitForFunction(() => /can't be applied/.test(document.querySelector('#status').dataset.blocked ?? ''), null, { timeout: 10000 });
  assert.equal(await data(page, 'document'), beta.id, 'the tab stays');
  assert.equal((await shown(page)).id, beta.id);
  await page.keyboard.press('Escape');
  await idle(page, 3);
  beta.volume = await data(page, 'volume');
  // An open sketch is finished (as Finish Sketch would) before the switch.
  await tab(page, alpha.id).click();
  await showing(page, alpha.id);
  await idle(page, 1);
  await page.getByRole('button', { name: 'Create Sketch', exact: true }).click();
  await originPlane(page, 'XY').click();
  await page.locator('#sketch-panel[data-phase="draw"]').waitFor();
  await page.getByRole('button', { name: 'Circle', exact: true }).click();
  await page.getByLabel('Sketch local X', { exact: true }).fill('40');
  await page.getByLabel('Sketch local Y', { exact: true }).fill('40');
  await page.locator('#sketch-enter').click();
  await page.locator('#sketch-size').fill('10');
  await page.locator('#sketch-enter').click();
  await tab(page, beta.id).click();
  await showing(page, beta.id);
  await idle(page, 3);
  assert.equal(await page.locator('#sketch-panel[data-phase="draw"]').count(), 0, 'no sketch is open');
  await tab(page, alpha.id).click();
  await showing(page, alpha.id);
  await idle(page, 2);
  assert.equal((await features(page)).at(-1).type, 'sketch', 'the sketch is a finished step of A');
  await tab(page, beta.id).click();
  await showing(page, beta.id);
  await idle(page, 3);

  // ---- 6. Drag to reorder ---------------------------------------------------------------------------------------------------------
  const from = await tab(page, beta.id).boundingBox();
  const to = await tab(page, alpha.id).boundingBox();
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(to.x + 6, to.y + to.height / 2, { steps: 10 });
  await page.mouse.up();
  await waitTabs(page, ['Beta*', 'Alpha*'], 'B was dragged before A');
  assert.equal((await shown(page)).id, beta.id, 'the dragged tab stays shown');

  // ---- 7. Save B to a file; Open of the same file shows its tab; Open reuses an untouched Untitled tab ---------------------------
  await page.evaluate(() => { window.__next = 'Beta.foundry.json'; });
  await page.keyboard.press('Control+s');
  await waitTabs(page, ['Beta', 'Alpha*'], 'B is saved');
  await page.locator('#file-menu-button').click();
  await page.locator('#file-new').click();
  await page.waitForFunction(() => document.querySelectorAll('#doc-tabs .doc-tab').length === 3);
  const third = await shown(page);
  await idle(page, 0);
  await page.evaluate(() => { window.__next = 'Beta.foundry.json'; });
  await page.keyboard.press('Control+o');
  await showing(page, beta.id);
  await page.waitForFunction(() => /already open/.test(document.querySelector('#status').textContent), null, { timeout: 10000 });
  assert.equal((await tabs(page)).length, 3, 'no second copy of the file');
  await page.evaluate((text) => { window.__files.set('Gamma.foundry.json', new Blob([text])); }, project('Gamma', [box('f1', 0, 20)]));
  await tab(page, third.id).click();
  await showing(page, third.id);
  await page.evaluate(() => { window.__next = 'Gamma.foundry.json'; });
  await page.keyboard.press('Control+o');
  await idle(page, 1);
  await waitTabs(page, ['Beta', 'Alpha*', 'Gamma'], 'the untouched Untitled tab took the file');
  assert.equal((await shown(page)).id, third.id);
  const gamma = { id: third.id, volume: await data(page, 'volume') };
  if (mode === 'production') {
    await page.mouse.move(8, 8);
    await page.screenshot({ path: `${evidence}/three-tabs.png` });
  }

  // ---- 8. A document that is not shown never paints: an Open held in the background, then let through -----------------------
  await page.evaluate((text) => { window.__files.set('Delta.foundry.json', new Blob([text])); }, project('Delta', [box('f1', 0, 40), box('f2', 60, 5)]));
  await page.evaluate(() => { window.__next = 'Delta.foundry.json'; window.__holdNext = true; });
  await page.keyboard.press('Control+o');
  await page.waitForFunction(() => document.querySelectorAll('#doc-tabs .doc-tab').length === 4);
  const delta = await shown(page);
  await page.waitForFunction(() => Boolean(window.__held), null, { timeout: 60000 });
  assert.equal((await shown(page)).busy, true, 'the tab says the project is on its way');
  await tab(page, gamma.id).click();
  await showing(page, gamma.id);
  await idle(page, 1);
  const gammaTriangles = await triangles(page);
  await page.evaluate(() => { const held = window.__held; window.__held = null; held.worker.dispatchEvent(new MessageEvent('message', { data: held.data })); });
  await page.waitForFunction((id) => document.querySelector(`#doc-tabs .doc-tab[data-doc="${id}"]`)?.dataset.busy === 'false', delta.id, { timeout: 60000 });
  await page.waitForTimeout(300);
  assert.equal(await data(page, 'document'), gamma.id, 'still on G');
  assert.equal(await data(page, 'volume'), gamma.volume, 'the late Open did not replace the model on screen');
  assert.equal(await triangles(page), gammaTriangles, 'nor what is drawn');
  assert.equal((await features(page)).length, 1);
  await waitTabs(page, ['Beta', 'Alpha*', 'Gamma', 'Delta'], 'the background tab is named and clean');
  await tab(page, delta.id).click();
  await showing(page, delta.id);
  await idle(page, 2);
  assert.ok(Number(await data(page, 'volume')) > 0, 'D\'s model is shown once its tab is');

  // ---- 9. Closing: a clean tab closes at once; a dirty one asks Save / Don't Save / Cancel ------------------------------------
  await page.locator(`#doc-tabs .doc-tab[data-doc="${delta.id}"] .doc-tab-close`).click();
  await waitTabs(page, ['Beta', 'Alpha*', 'Gamma'], 'a clean tab closes without asking');
  assert.equal(await page.locator('#close-document-dialog').evaluate((dialog) => dialog.open), false);
  assert.equal((await shown(page)).id, gamma.id, 'its left neighbour is shown (it was the last tab)');
  await tab(page, alpha.id).click({ button: 'middle' });
  await page.locator('#close-document-dialog').waitFor({ state: 'visible' });
  assert.match(await page.locator('#close-document-text').innerText(), /"Alpha" has unsaved changes/);
  await page.locator('#close-document-cancel').click();
  await page.locator('#close-document-dialog').waitFor({ state: 'hidden' });
  assert.deepEqual(await names(page), ['Beta', 'Alpha*', 'Gamma'], 'Cancel keeps the tab');
  await waitStored(page, (records) => records.some((record) => record.name === 'Alpha'), 'A keeps its recovery copy');
  await tab(page, alpha.id).click();
  await showing(page, alpha.id);
  await page.locator('#file-menu-button').click();
  await page.locator('#file-close-document').click();
  await page.locator('#close-document-dialog').waitFor({ state: 'visible' });
  await page.locator('#close-document-discard').click();
  await waitTabs(page, ['Beta', 'Gamma'], 'Don\'t Save closes it');
  assert.equal((await shown(page)).id, gamma.id, 'the right-hand neighbour is shown');
  await waitStored(page, (records) => !records.some((record) => record.name === 'Alpha'), 'its recovery copy is gone with it');
  noDialogs('closing');

  // ---- 9b. A failed Save stays with its document: said over the tab shown when it happened, named, until the next switch; then over
  // its own tab, and a new tab starts without it ------------------------------------------------------------------------------------
  await page.evaluate(() => { window.__writeGate = new Promise((resolve) => { window.__letWrite = resolve; }); });
  await page.keyboard.press('Control+s');
  await page.waitForFunction(() => window.__writing === true, null, { timeout: 10000 });
  await tab(page, beta.id).click();
  await showing(page, beta.id);
  await page.evaluate(() => window.__letWrite());
  await onlyIn(page, '#canvas-notice', /In "Gamma": Could not save the project: the disk is full/, { timeout: 10000 });
  await tab(page, gamma.id).click();
  await showing(page, gamma.id);
  await onlyIn(page, '#canvas-notice', /Could not save the project: the disk is full/, { timeout: 10000 });
  assert.match(await page.locator('#canvas-notice .canvas-notice-text').innerText(), /^Could not save the project/, 'over its own tab it needs no name');
  await tab(page, beta.id).click();
  await showing(page, beta.id);
  await nowhere(page, /Could not save the project/, { timeout: 10000 });
  assert.equal(await page.locator('#status').getAttribute('data-state'), 'ready', 'Beta is not in error for Gamma\'s failure');
  await tab(page, gamma.id).click();
  await showing(page, gamma.id);
  await onlyIn(page, '#canvas-notice', /^Could not save the project: the disk is full/, { timeout: 10000 });
  await page.locator('#canvas-notice button[data-action="dismiss"]').click();
  await nowhere(page, /Could not save the project/, { timeout: 10000 });
  // An edit and its Undo do not make a failed save untrue: it stays until a save works, Dismiss, or the tab closes.
  const failSave = async (words) => { await page.evaluate((text) => { window.__writeFail = text; }, words); await page.keyboard.press('Control+s'); };
  await failSave('the G disk is full');
  await onlyIn(page, '#canvas-notice', /^Could not save the project: the G disk is full/, { timeout: 10000 });
  // (A rename of the last step and its Undo: #status says "error" while the failure shows, so a Box is not waited for here.)
  const lastName = () => page.evaluate(() => JSON.parse(document.querySelector('#status').dataset.features || '[]').at(-1)?.name ?? '');
  const nameBefore = await lastName();
  await page.locator('.timeline-feature').last().focus();
  await page.keyboard.press('F2');
  await page.locator('#timeline-rename').waitFor({ state: 'visible' });
  await page.locator('#timeline-rename-input').fill('Renamed while the save failed');
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => JSON.parse(document.querySelector('#status').dataset.features || '[]').at(-1)?.name === 'Renamed while the save failed', null, { timeout: 30000 });
  await onlyIn(page, '#canvas-notice', /Could not save the project: the G disk is full/, { timeout: 10000 });
  await page.locator('#undo').click();
  await page.waitForFunction((name) => (JSON.parse(document.querySelector('#status').dataset.features || '[]').at(-1)?.name ?? '') === name, nameBefore, { timeout: 30000 });
  await onlyIn(page, '#canvas-notice', /Could not save the project: the G disk is full/, { timeout: 10000 });
  // Each document keeps its own: B's failed save does not erase G's.
  await tab(page, beta.id).click();
  await showing(page, beta.id);
  await failSave('the B disk is full');
  await onlyIn(page, '#canvas-notice', /^Could not save the project: the B disk is full/, { timeout: 10000 });
  await tab(page, gamma.id).click();
  await showing(page, gamma.id);
  await onlyIn(page, '#canvas-notice', /^Could not save the project: the G disk is full/, { timeout: 10000 });
  // A tab closed with a failed save takes it along: it does not become the failure of the tab shown next.
  await page.locator('#file-menu-button').click();
  await page.locator('#file-new').click();
  await page.waitForFunction(() => document.querySelectorAll('#doc-tabs .doc-tab').length === 3);
  const scratch = await shown(page);
  // A new tab inherits no other tab's failure: it is ready, and says nothing about Beta's or Gamma's.
  await idle(page, 0);
  await nowhere(page, /disk is full/, { timeout: 5000 });
  await page.evaluate(() => { window.__next = 'Scratch.foundry.json'; });
  await failSave('the scratch disk is full');
  await onlyIn(page, '#canvas-notice', /^Could not save the project: the scratch disk is full/, { timeout: 10000 });
  await page.locator(`#doc-tabs .doc-tab[data-doc="${scratch.id}"] .doc-tab-close`).click();
  await waitTabs(page, ['Beta', 'Gamma'], 'the clean tab closes');
  await nowhere(page, /scratch disk/, { timeout: 5000 });
  assert.equal((await shown(page)).id, gamma.id);
  await onlyIn(page, '#canvas-notice', /^Could not save the project: the G disk is full/, { timeout: 10000 });
  // A failure of Beta raised while Gamma shows its own: said once over Gamma, named, after Gamma's own.
  await tab(page, beta.id).click();
  await showing(page, beta.id);
  await onlyIn(page, '#canvas-notice', /^Could not save the project: the B disk is full/, { timeout: 10000 });
  await page.evaluate(() => { window.__writeGate = new Promise((resolve) => { window.__letWrite = resolve; }); });
  await page.keyboard.press('Control+s');
  await page.waitForFunction(() => window.__writing === true, null, { timeout: 10000 });
  await tab(page, gamma.id).click();
  await showing(page, gamma.id);
  await page.evaluate(() => { window.__failureRead = 0; window.__letWrite(); });
  // Beta's failed save has been reported (its words read where the save reports it) before it is looked for.
  await page.waitForFunction(() => window.__failureRead > 0, null, { timeout: 10000 });
  await onlyIn(page, '#canvas-notice', /^Could not save the project: the G disk is full/, { timeout: 10000 });
  await nowhere(page, /In "Beta"/, { timeout: 2000 });
  await page.locator('#canvas-notice button[data-action="dismiss"]').click();
  await onlyIn(page, '#canvas-notice', /^In "Beta": Could not save the project: the disk is full/, { timeout: 10000 });
  // Dismiss where it is named ends only that announcement: Beta keeps its failed save, shown plainly over its own tab.
  await page.locator('#canvas-notice button[data-action="dismiss"]').click();
  await nowhere(page, /disk is full/, { timeout: 10000 });
  await tab(page, beta.id).click();
  await showing(page, beta.id);
  await onlyIn(page, '#canvas-notice', /^Could not save the project: the disk is full/, { timeout: 10000 });
  // A save that works clears that document's failed save.
  await page.keyboard.press('Control+s');
  await nowhere(page, /disk is full/, { timeout: 10000 });
  await tab(page, gamma.id).click();
  await showing(page, gamma.id);
  await nowhere(page, /disk is full/, { timeout: 5000 });

  // A save that fails after its tab was closed keeps no entry: said once, about no document, naming the file.
  await page.locator('#file-menu-button').click();
  await page.locator('#file-new').click();
  await page.waitForFunction(() => document.querySelectorAll('#doc-tabs .doc-tab').length === 3);
  const closing = await shown(page);
  await idle(page, 0);
  await page.evaluate(() => { window.__next = 'Closing.foundry.json'; window.__writeGate = new Promise((resolve) => { window.__letWrite = resolve; }); });
  await page.keyboard.press('Control+s');
  await page.waitForFunction(() => window.__writing === true, null, { timeout: 10000 });
  await page.locator(`#doc-tabs .doc-tab[data-doc="${closing.id}"] .doc-tab-close`).click();
  await waitTabs(page, ['Beta', 'Gamma'], 'the saving clean tab closes');
  await page.evaluate(() => window.__letWrite());
  await onlyIn(page, '#canvas-notice', /^Could not save "Closing\.foundry\.json": the disk is full · its tab is closed/, { timeout: 10000 });
  await page.locator('#canvas-notice button[data-action="dismiss"]').click();
  await nowhere(page, /Closing\.foundry\.json/, { timeout: 10000 });
  await tab(page, beta.id).click();
  await showing(page, beta.id);
  await nowhere(page, /Closing\.foundry\.json|In another tab/, { timeout: 5000 });
  await tab(page, gamma.id).click();
  await showing(page, gamma.id);

  // A file opened into a reused, untouched tab that has a failed save: the tab now holds the file, and the failure goes.
  await page.locator('#file-menu-button').click();
  await page.locator('#file-new').click();
  await page.waitForFunction(() => document.querySelectorAll('#doc-tabs .doc-tab').length === 3);
  const reused = await shown(page);
  await idle(page, 0);
  await page.evaluate(() => { window.__next = 'Reused.foundry.json'; });
  await failSave('the reused disk is full');
  await onlyIn(page, '#canvas-notice', /^Could not save the project: the reused disk is full/, { timeout: 10000 });
  await page.evaluate((text) => { window.__files.set('Opened.foundry.json', new Blob([text])); window.__next = 'Opened.foundry.json'; }, project('Opened', [box('f1', 0, 10)]));
  await page.keyboard.press('Control+o');
  await waitTabs(page, ['Beta', 'Gamma', 'Opened'], 'opened into the reused tab');
  assert.equal((await shown(page)).id, reused.id, 'the untouched tab was reused');
  await nowhere(page, /reused disk is full/, { timeout: 10000 });
  await page.locator(`#doc-tabs .doc-tab[data-doc="${reused.id}"] .doc-tab-close`).click();
  await waitTabs(page, ['Beta', 'Gamma'], 'the opened tab closes');
  await tab(page, gamma.id).click();
  await showing(page, gamma.id);

  // ---- 10. A crash of a background tab's engine restarts that engine by itself -------------------------------------------------
  await addBox(page, [-12, 0], [-4, 6], 2);
  const gammaNow = { volume: await data(page, 'volume'), triangles: await triangles(page) };
  const workers = await page.evaluate(() => window.__workers.length);
  await page.evaluate((index) => window.__workers[index].dispatchEvent(new ErrorEvent('error', { message: 'simulated crash' })), betaWorker);
  await page.waitForFunction((count) => window.__workers.length === count + 1, workers, { timeout: 10000 });
  // B's tab shows its engine restarting, then ready again, while G stays as it was.
  await page.waitForFunction((id) => document.querySelector(`#doc-tabs .doc-tab[data-doc="${id}"]`)?.dataset.engine === 'ready', beta.id, { timeout: 60000 });
  assert.equal(await data(page, 'state'), 'ready', 'the shown document is not affected');
  assert.equal(await data(page, 'volume'), gammaNow.volume);
  assert.equal(await triangles(page), gammaNow.triangles);
  await tab(page, beta.id).click();
  await showing(page, beta.id);
  await idle(page, 3);
  assert.equal(await data(page, 'volume'), beta.volume, 'B\'s model is unchanged');
  assert.match(await status(page).innerText(), /in the background and was restarted/);
  await page.locator('#undo').click();
  await idle(page, 2);
  await page.locator('#redo').click();
  await idle(page, 3);
  assert.equal(await data(page, 'volume'), beta.volume, 'its restarted engine builds again');

  // ---- 11. Ctrl+R brings every tab back: order, active tab, saved and unsaved state ---------------------------------------------
  await page.locator('#doc-new').click();
  await page.waitForFunction(() => document.querySelectorAll('#doc-tabs .doc-tab').length === 3);
  await idle(page, 0);
  await tab(page, gamma.id).click();
  await showing(page, gamma.id);
  await idle(page, 2);
  const beforeReload = await names(page);
  // B was saved, and Undo then Redo came back to that saved state.
  assert.deepEqual(beforeReload, ['Beta', 'Gamma*', 'Untitled']);
  const loaded = page.waitForEvent('load', { timeout: 30000 });
  await page.keyboard.press('Control+r');
  await loaded;
  await page.waitForSelector('#status[data-reload="restored"]', { timeout: 120000 });
  await idle(page, 2);
  await waitTabs(page, beforeReload, 'every tab is back, in order, with its unsaved mark');
  const after = await tabs(page);
  assert.equal(after[1].active, true, 'the same tab is shown');
  assert.equal(await data(page, 'volume'), gammaNow.volume, 'G is back');
  assert.equal(await banner(page).isVisible(), false, 'nothing is left in the offer bar');
  await tab(page, after[0].id).click();
  await showing(page, after[0].id);
  await idle(page, 3);
  assert.equal(await data(page, 'volume'), beta.volume, 'B is back');
  await tab(page, after[2].id).click();
  await showing(page, after[2].id);
  await idle(page, 0);
  noDialogs('Ctrl+R');
  // A saved document comes back saved.
  await tab(page, after[0].id).click();
  await showing(page, after[0].id);
  await page.evaluate(() => { window.__next = 'Beta.foundry.json'; });
  await page.keyboard.press('Control+s');
  await waitTabs(page, ['Beta', 'Gamma*', 'Untitled'], 'B saved again');
  const loadedAgain = page.waitForEvent('load', { timeout: 30000 });
  await page.keyboard.press('F5');
  await loadedAgain;
  await page.waitForSelector('#status[data-reload="restored"]', { timeout: 120000 });
  await waitTabs(page, ['Beta', 'Gamma*', 'Untitled'], 'a saved tab comes back without the unsaved mark');
  assert.equal((await tabs(page))[0].active, true);
  await idle(page, 3);
  noDialogs('F5');

  // ---- 12. Leaving with a dirty tab that is not shown asks first; the copy is offered afterwards --------------------------------
  const [, gammaTab] = await tabs(page);
  assert.equal(gammaTab.active, false);
  await page.reload();
  await page.waitForSelector('#status[data-state="ready"]', { timeout: 120000 });
  assert.deepEqual(dialogs.splice(0).map((dialog) => dialog.type), ['beforeunload'], 'a dirty background tab: the browser asks first');
  assert.deepEqual(await names(page), ['Untitled'], 'a plain reload starts with one empty tab');
  await banner(page).waitFor({ state: 'visible', timeout: 20000 });
  assert.match(await banner(page).locator('.recovery-text').innerText(), /found: "Gamma", 2 steps\./);
  await page.getByRole('button', { name: 'Recover', exact: true }).click();
  await idle(page, 2);
  await waitTabs(page, ['Gamma*'], 'Recover uses the untouched Untitled tab');
  console.log(`PASS ${mode}: document tabs`);
}
