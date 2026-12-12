import assert from 'node:assert/strict';
import { appendFileSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseProject } from '../src/project.js';
import { startToEdit } from './box-tool-browser.js';
import { armFileChooser } from './file-chooser.js';
import { nowhere, onlyIn } from './message-places.js';
import { call, delay, markMirror, tempDir } from './store-helpers.js';
import { boxesProject, largeProject } from './store-fixtures.js';

// The project store through the real page (store-ui.js, store-panel.js), against a real deploy/store.py behind deploy/serve.py
// --store (production) or the Vite dev server's store proxy (development), with two browser contexts as two computers ("Desk PC"
// and "Laptop"): detection; the first save (the project name, then this computer's name) and saving again; the Projects panel
// (import several files, list, filter, sort, keyboard, open, an open project shows its tab, rename, duplicate, delete, Deleted and
// restore, earlier saves, open a save as a copy, make a save the newest); Save As; Ctrl+R bringing bound tabs back bound with and
// without unsaved work; a save conflict and each of its choices; the newer-save notice with and without unsaved changes; a rename
// and a deletion followed live; a draft made on one computer offered and opened on the other; never-saved drafts; exports kept in
// the project; the status line through saved, backup copy pending (the mirror folder is missing, then created) and a store that
// stops mid-session (the save fails cleanly, the work is kept, a copy can still be saved to a file, saving works again once the
// store is back); a project of tens of MB saved and opened without freezing the page; and what the store reports about itself:
// problems (counted on the panel's store line and listed), a project row with a problem, a damaged save (the earlier saves are
// offered), a save the store kept at start-up (labelled recovered) and a save the store could not confirm (kept unsaved, the project
// held until the store restarts).
//
// The pages have no File System Access pickers (deleted before load, as in project-browser.js), so saves to files download and
// opens use the file chooser. Every browser dialog is accepted.

export const storeInitScript = ({ machine }) => {
  delete window.showOpenFilePicker;
  delete window.showSaveFilePicker;
  try { if (machine && !localStorage.getItem('idea-foundry-machine-name')) localStorage.setItem('idea-foundry-machine-name', machine); } catch { /* storage blocked */ }
  // The longest time the page could not run a timer (a frozen page): reset by __gap.reset().
  window.__gap = { max: 0, last: performance.now(), reset() { this.max = 0; this.last = performance.now(); } };
  setInterval(() => { const now = performance.now(); window.__gap.max = Math.max(window.__gap.max, now - window.__gap.last); window.__gap.last = now; }, 50);
};

const SAVED = ['saved', 'backup-pending'];
const status = (page) => page.locator('#status');
const data = (page, name) => status(page).getAttribute(`data-${name}`);
const features = async (page) => JSON.parse((await data(page, 'features')) || '[]');
const statusText = async (page) => (await status(page).innerText()).trim();
const saveState = (page) => page.locator('#doc-save-state').getAttribute('data-state');
const waitState = (page, states, what, timeout = 60000) => page.waitForFunction((list) => list.includes(document.querySelector('#doc-save-state')?.dataset.state ?? ''), [].concat(states), { timeout })
  .catch(async () => { throw new Error(`${what}: the save state is ${await saveState(page)} (${await page.locator('#doc-save-state').textContent()}); status: ${await statusText(page)}`); });
const waitStatus = (page, pattern, timeout = 60000) => page.waitForFunction((source) => new RegExp(source).test(document.querySelector('#status').textContent), pattern.source, { timeout })
  .catch(async () => { throw new Error(`the status line never matched ${pattern}: ${await statusText(page)}`); });
// A failure (a save or open that did not work) is in the canvas notice, never the status line (docs/MESSAGES.md).
const noticeText = async (page) => ((await page.locator('#canvas-notice').isVisible()) ? (await page.locator('#canvas-notice .canvas-notice-text').innerText()).trim() : '');
const waitCanvasNotice = (page, pattern, timeout = 60000) => page.waitForFunction((source) => { const n = document.querySelector('#canvas-notice'); return Boolean(n) && !n.hidden && new RegExp(source).test(n.textContent); }, pattern.source, { timeout })
  .catch(async () => { throw new Error(`the canvas notice never matched ${pattern}: "${await noticeText(page)}" (status: ${await statusText(page)})`); });
const idle = (page, count) => page.waitForFunction((expected) => {
  const s = document.querySelector('#status');
  return s.dataset.state !== 'working' && s.dataset.state !== 'loading' && s.dataset.tool === 'idle' && (expected === null || JSON.parse(s.dataset.features || '[]').length === expected);
}, count ?? null, { timeout: 120000 });
const tabs = (page) => page.evaluate(() => [...document.querySelectorAll('#doc-tabs .doc-tab')].map((tab) => ({
  id: tab.dataset.doc, name: tab.querySelector('.doc-tab-name').textContent, active: tab.getAttribute('aria-selected') === 'true', store: tab.dataset.store ?? null, steps: Number(tab.dataset.steps), busy: tab.dataset.busy === 'true',
})));
const names = async (page) => (await tabs(page)).map((tab) => tab.name);
const waitTabs = (page, expected, what) => page.waitForFunction((list) => JSON.stringify([...document.querySelectorAll('#doc-tabs .doc-tab-name')].map((name) => name.textContent)) === JSON.stringify(list), expected, { timeout: 60000 })
  .catch(async () => { assert.deepEqual(await names(page), expected, what); });
const shownName = (page) => page.locator('#doc-tabs .doc-tab[aria-selected="true"] .doc-tab-name').textContent();
const tabByName = (page, name) => page.locator('#doc-tabs .doc-tab').filter({ has: page.locator('.doc-tab-name', { hasText: new RegExp(`^${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\*?$`) }) });
const showTab = async (page, name) => { await tabByName(page, name).first().click(); await page.waitForFunction((text) => document.querySelector('#doc-tabs .doc-tab[aria-selected="true"] .doc-tab-name')?.textContent.replace(/\*$/, '') === text, name, { timeout: 30000 }); await idle(page); };
const addBox = async (page, a, b, count) => {
  await startToEdit(page, { a, b, plane: 'XZ' });
  await page.waitForSelector('#status[data-state="ready"]', { timeout: 60000 });
  await page.locator('#box-ok').click();
  await idle(page, count);
};
// A change to the document that does not depend on the camera: the last timeline step is renamed (F2 on its tile).
const edit = async (page, label) => {
  await idle(page);
  await page.locator('.timeline-feature').last().focus();
  await page.keyboard.press('F2');
  await page.locator('#timeline-rename').waitFor({ state: 'visible' });
  await page.locator('#timeline-rename-input').fill(label);
  await page.keyboard.press('Enter');
  await page.waitForFunction((name) => JSON.parse(document.querySelector('#status').dataset.features || '[]').at(-1)?.name === name, label, { timeout: 30000 });
  await idle(page);
};
const openMenu = async (page) => { await page.locator('#file-menu-button').click(); await page.locator('#file-menu').waitFor({ state: 'visible' }); };
const menu = async (page, id) => { await openMenu(page); await page.locator(id).click(); };
const nameDialog = async (page, name) => {
  await page.locator('#project-dialog').waitFor({ state: 'visible' });
  await page.locator('#project-dialog-name').fill(name);
  await page.locator('#project-dialog-ok').click();
};
const save = async (page) => { await page.locator('#viewport').focus(); await page.keyboard.press('Control+s'); };
// The Projects panel, with its list loaded.
const panel = async (page, view = 'projects') => {
  if (!await page.locator('#projects-panel').isVisible()) { await page.locator('#viewport').focus(); await page.keyboard.press('Control+o'); }
  await page.locator('#projects-panel').waitFor({ state: 'visible' });
  if (await page.locator('#projects-panel').getAttribute('data-view') !== view) await page.locator(`#projects-panel [data-view="${view}"]`).click();
  await page.waitForFunction((which) => document.querySelector('#projects-panel').dataset.view === which && !document.querySelector('#projects-list .projects-empty')?.textContent.startsWith('Loading'), view, { timeout: 30000 });
};
const closePanel = async (page) => { await page.keyboard.press('Escape'); await page.locator('#projects-panel').waitFor({ state: 'hidden' }); };
const rowNames = (page) => page.evaluate(() => [...document.querySelectorAll('#projects-list li[role="option"] .projects-name')].map((name) => name.textContent));
const waitRows = (page, test, what) => page.waitForFunction((source) => new Function('names', `return ${source}`)([...document.querySelectorAll('#projects-list li[role="option"] .projects-name')].map((name) => name.textContent)), test, { timeout: 30000 })
  .catch(async () => { throw new Error(`${what}: the panel lists ${JSON.stringify(await rowNames(page))}`); });
const row = (page, name) => page.locator('#projects-list li[role="option"]').filter({ has: page.locator('.projects-name', { hasText: new RegExp(`^${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`) }) });
const selectRow = async (page, name) => { await row(page, name).click(); await page.waitForFunction((text) => document.querySelector('#projects-detail h3')?.textContent === text, name, { timeout: 30000 }); };
const detailButton = (page, action) => page.locator(`#projects-detail button[data-action="${action}"]`);
const confirmDialog = async (page, pattern) => {
  await page.locator('#store-confirm-dialog').waitFor({ state: 'visible' });
  if (pattern) assert.match(await page.locator('#store-confirm-dialog').innerText(), pattern);
  await page.locator('#store-confirm-dialog [data-choice="ok"]').click();
};
const notice = (page) => page.locator('#store-notice');
// The "cannot be saved right now" question, when a retry meets the store still away.
const dismissUnreachable = async (page) => { if (await page.locator('#store-unreachable-dialog').isVisible()) { await page.keyboard.press('Escape'); await page.locator('#store-unreachable-dialog').waitFor({ state: 'hidden' }); } };
const waitNotice = (page, kind, what) => page.waitForFunction((expected) => { const n = document.querySelector('#store-notice'); return !n.hidden && n.dataset.kind === expected; }, kind, { timeout: 60000 })
  .catch(async () => { throw new Error(`${what}: no ${kind} notice (${await notice(page).innerText().catch(() => '')})`); });

export async function exerciseNoStore(page) {
  // ---- Without a store nothing changes: File ▸ Open opens a file, the store's items and the save state line stay hidden ---------------
  await page.waitForFunction(() => Boolean(document.documentElement.dataset.store), null, { timeout: 15000 });
  assert.equal(await page.evaluate(() => document.documentElement.dataset.store), 'off');
  await openMenu(page);
  for (const id of ['#file-open-file', '#file-import', '#file-save-copy']) assert.equal(await page.locator(id).isHidden(), true, `${id} is hidden without a store`);
  assert.equal(await page.locator('#file-open').getAttribute('title'), 'Open a saved project file (.foundry.json) in a new tab');
  assert.equal(await page.locator('#file-save').getAttribute('title'), 'Save the project to a file on this computer');
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('#doc-save-state').isHidden(), true);
  await armFileChooser(page);
  const chooser = page.waitForEvent('filechooser', { timeout: 15000 });
  await menu(page, '#file-open');
  await (await chooser).setFiles([]); // nothing chosen: the open is cancelled
  assert.equal(await page.locator('#projects-panel').isVisible(), false, 'no Projects panel without a store');
  const tooltip = await page.locator('#doc-tabs .doc-tab').first().getAttribute('title');
  assert.match(tooltip, /all changes saved/);
  assert.doesNotMatch(tooltip, /store/);
  // Ctrl+O opens a file; Ctrl+S saves a file (no pickers here: the name, then a download); no store UI anywhere.
  await armFileChooser(page);
  const keyChooser = page.waitForEvent('filechooser', { timeout: 15000 });
  await page.locator('#viewport').focus();
  await page.keyboard.press('Control+o');
  await (await keyChooser).setFiles([]);
  await noStoreUI(page);
  await saveToFile(page, 'No store here');
  await noStoreUI(page);
}
// Nothing of the store is on the page.
async function noStoreUI(page) {
  assert.equal(await page.evaluate(() => document.documentElement.dataset.store), 'off');
  assert.equal(await page.locator('#doc-save-state').isHidden(), true, 'no save state line');
  assert.equal(await page.locator('#store-activity').isHidden(), true);
  assert.equal(await page.locator('#store-notice').isHidden(), true);
  assert.equal(await page.locator('#projects-panel').isVisible(), false);
  assert.deepEqual(await page.evaluate(() => [...document.querySelectorAll('.store-dialog[open], #projects-panel[open]')].map((item) => item.id)), []);
  await openMenu(page);
  for (const id of ['#file-open-file', '#file-import', '#file-save-copy']) assert.equal(await page.locator(id).isHidden(), true, `${id} is hidden without a store`);
  await page.keyboard.press('Escape');
}
// Ctrl+S without a store and without pickers: the name is asked, then the project downloads as a file.
async function saveToFile(page, name) {
  const [download] = await Promise.all([page.waitForEvent('download', { timeout: 30000 }), (async () => {
    await page.locator('#viewport').focus();
    await page.keyboard.press('Control+s');
    await page.locator('#project-dialog').waitFor({ state: 'visible' });
    assert.equal(await page.locator('#project-dialog-title').textContent(), 'Save project', 'the file dialog, unchanged');
    await page.locator('#project-dialog-name').fill(name);
    await page.locator('#project-dialog-ok').click();
  })()]);
  assert.equal(download.suggestedFilename(), `${name}.foundry.json`);
  await waitStatus(page, new RegExp(`Saved "${name}\\.foundry\\.json" to your downloads`));
}

// The app without a store whose detection answers slowly: start-up (the recovery copies) does not wait for it, and a Ctrl+S
// pressed before its answer waits for it, then takes the file path.
export async function exerciseNoStoreStart(page, context, origin) {
  let release;
  const answered = new Promise((resolve) => { release = resolve; });
  let asked = false;
  await context.route(/\/api\/store\/status$/, async (route) => { asked = true; await answered; await route.continue(); });
  await page.goto(`${origin}/`);
  await page.waitForSelector('#status[data-state="ready"]', { timeout: 180000 });
  assert.equal(asked, true);
  // The recovery copies were looked at while the store's answer is still held back.
  await page.waitForFunction(() => Boolean(document.querySelector('#status')?.dataset.recovery), null, { timeout: 15000 });
  assert.equal(await page.evaluate(() => document.documentElement.dataset.store ?? null), null, 'the detection has no answer yet');
  await page.locator('#viewport').focus();
  await page.keyboard.press('Control+s');
  await delay(1000);
  assert.equal(await page.locator('#project-dialog').isVisible(), false, 'Ctrl+S waits for the detection');
  release();
  await page.locator('#project-dialog').waitFor({ state: 'visible', timeout: 15000 });
  assert.equal(await page.locator('#project-dialog-title').textContent(), 'Save project', 'then it is the file save');
  const [download] = await Promise.all([page.waitForEvent('download', { timeout: 30000 }), (async () => {
    await page.locator('#project-dialog-name').fill('Waited');
    await page.locator('#project-dialog-ok').click();
  })()]);
  assert.equal(download.suggestedFilename(), 'Waited.foundry.json');
  await noStoreUI(page);
}

// `a`, `b`: the two computers' pages. `app`: tests/store-app-helpers.js (the store and its folders). `openB`: opens a fresh page in
// B's context (after a close).
export async function exerciseProjectStore({ a, b, app, mode, evidence, dialogs }) {
  mkdirSync(evidence, { recursive: true });
  const port = () => app.store.port;
  const api = async (path) => { const res = await call(port(), 'GET', `/api/store/${path}`); assert.equal(res.status, 200, `${path}: ${res.body}`); return res.json(); };
  const projectsByName = async () => Object.fromEntries((await api('projects')).projects.map((item) => [item.name, item]));
  const files = tempDir('store-suite-files-');
  const fixture = (name, text) => { const path = join(files, name); writeFileSync(path, text); return path; };
  const waitFor = async (test, what, timeout = 60000) => {
    const until = Date.now() + timeout;
    let last;
    while (Date.now() < until) { last = await test(); if (last) return last; await delay(250); }
    throw new Error(`timed out: ${what}`);
  };

  // ---- 1. Detection: the store's File menu items appear and Open is the Projects panel ---------------------------------------------
  for (const page of [a, b]) assert.equal(await page.evaluate(() => document.documentElement.dataset.store), 'on');
  await openMenu(a);
  for (const id of ['#file-open-file', '#file-import', '#file-save-copy']) assert.equal(await a.locator(id).isVisible(), true, `${id} is shown with a store`);
  assert.match(await a.locator('#file-open').getAttribute('title'), /Projects panel/);
  await a.keyboard.press('Escape');
  await waitState(a, 'unbound', 'an empty Untitled document is not in the store');
  assert.equal(await a.locator('#doc-save-state').textContent(), 'Not in the store yet');

  // ---- 2. The first save asks the project's name, then this computer's name; saving again asks nothing -----------------------------
  await addBox(a, [0, 0], [20, 10], 1);
  await waitState(a, 'unsaved', 'an edited document not in the store');
  await save(a);
  await a.locator('#project-dialog').waitFor({ state: 'visible' });
  assert.equal(await a.locator('#project-dialog-title').textContent(), 'Save "Untitled" to the project store', 'the dialog names its project');
  await nameDialog(a, 'Bracket');
  await a.locator('#machine-dialog').waitFor({ state: 'visible' });
  await a.locator('#machine-dialog-name').fill('Desk PC');
  await a.locator('#machine-dialog-ok').click();
  await waitState(a, SAVED, 'the first save');
  await waitStatus(a, /Saved "Bracket" to the store · save 1 · 1 step/);
  let stored = await projectsByName();
  assert.equal(stored.Bracket.save, 1);
  assert.equal(stored.Bracket.machine, 'Desk PC');
  await waitTabs(a, ['Bracket'], 'the tab takes the project name');
  await addBox(a, [30, 0], [40, 10], 2);
  await waitState(a, 'unsaved', 'a change after the save');
  await waitTabs(a, ['Bracket*'], 'unsaved mark');
  await save(a);
  await waitState(a, SAVED, 'the second save');
  await waitStatus(a, /Saved "Bracket" · save 2 · 2 steps/);
  assert.equal(await a.locator('#project-dialog').isVisible(), false, 'saving again asks nothing');
  assert.equal((await projectsByName()).Bracket.save, 2);
  console.log(`PASS ${mode}: project store detected, first save asks the name and the computer, saving again asks nothing`);

  // ---- 3. The Projects panel: import several files, list, filter, sort, keyboard, open, an open one shows its tab ---------------------
  const good1 = fixture('Housing.foundry.json', boxesProject('Housing', 2));
  const good2 = fixture('Gehäuse Deckel.foundry.json', boxesProject('Gehäuse Deckel', 1));
  const bad = fixture('notes.json', '{"hello": "not a project"}');
  await panel(a);
  await waitRows(a, 'names.length === 1 && names[0] === "Bracket"', 'one project so far');
  assert.match(await a.locator('#projects-store-state').textContent(), /The project store is reachable/);
  assert.equal(await a.locator('#projects-machine').textContent(), 'Desk PC');
  await armFileChooser(a);
  const chooser = a.waitForEvent('filechooser', { timeout: 15000 });
  await a.locator('#projects-import').click();
  await (await chooser).setFiles([good1, good2, bad]);
  await a.locator('.projects-import-results').waitFor({ timeout: 60000 });
  const results = await a.locator('.projects-import-results li').allInnerTexts();
  assert.equal(results.length, 3);
  assert.match(results[0], /Housing\.foundry\.json: imported as "Housing"/);
  assert.match(results[1], /Gehäuse Deckel\.foundry\.json: imported as "Gehäuse Deckel"/);
  assert.match(results[2], /notes\.json: not imported \(This is not an Idea Foundry project file\.\)/);
  await waitRows(a, 'names.length === 3', 'three projects after the import');
  stored = await projectsByName();
  assert.equal((await api(`projects/${stored.Housing.id}/saves`)).saves[0].note, 'Imported from Housing.foundry.json');
  await a.locator('[data-action="import-done"]').click();
  // Filter as you type (accents ignored), sort by name.
  await a.locator('#projects-search').fill('gehause');
  await waitRows(a, 'names.length === 1 && names[0] === "Gehäuse Deckel"', 'filtered');
  await a.locator('#projects-search').fill('');
  await a.locator('#projects-sort').selectOption('name');
  await waitRows(a, 'JSON.stringify(names) === JSON.stringify(["Bracket", "Gehäuse Deckel", "Housing"])', 'sorted by name');
  // Keyboard: the search field has focus; arrows move the selection, Enter opens it in a new tab and closes the panel.
  await a.locator('#projects-search').focus();
  await a.keyboard.press('Home');
  await a.keyboard.press('ArrowDown');
  await a.keyboard.press('ArrowDown');
  assert.equal(await a.locator('#projects-list li[aria-selected="true"] .projects-name').textContent(), 'Housing');
  await a.keyboard.press('Enter');
  await a.locator('#projects-panel').waitFor({ state: 'hidden' });
  await waitTabs(a, ['Bracket', 'Housing'], 'Housing opens in a tab of its own');
  await idle(a, 2);
  await waitState(a, SAVED, 'an opened project is saved');
  assert.equal(await shownName(a), 'Housing');
  // An open project shows its tab instead of a second copy.
  await panel(a);
  await selectRow(a, 'Bracket');
  assert.equal(await detailButton(a, 'open').textContent(), 'Show its tab');
  await detailButton(a, 'open').click();
  await waitStatus(a, /"Bracket" is already open · showing its tab/);
  await waitTabs(a, ['Bracket', 'Housing'], 'no second tab');
  assert.equal(await shownName(a), 'Bracket');
  console.log(`PASS ${mode}: Projects panel imports several files with a result per file, filters, sorts, opens from the keyboard and shows an open project's tab`);

  // ---- 4. Rename (followed by the open tab), duplicate, delete to Deleted, restore --------------------------------------------------
  await panel(a);
  await selectRow(a, 'Housing');
  await detailButton(a, 'rename').click();
  await a.locator('#projects-name-dialog').waitFor({ state: 'visible' });
  await a.locator('#projects-name-field').fill('Housing v2');
  await a.locator('#projects-name-ok').click();
  await waitRows(a, 'names.includes("Housing v2")', 'renamed in the list');
  await waitTabs(a, ['Bracket', 'Housing v2'], 'the open tab follows the rename');
  await selectRow(a, 'Housing v2');
  await detailButton(a, 'duplicate').click();
  await a.locator('#projects-name-dialog').waitFor({ state: 'visible' });
  assert.equal(await a.locator('#projects-name-field').inputValue(), 'Housing v2 copy');
  await a.locator('#projects-name-ok').click();
  await waitRows(a, 'names.includes("Housing v2 copy")', 'the duplicate is listed');
  stored = await projectsByName();
  assert.equal(stored['Housing v2 copy'].save, 1);
  await selectRow(a, 'Housing v2 copy');
  await detailButton(a, 'delete').click();
  await confirmDialog(a, /moves to Deleted Projects with all 1 save and its exports\. Nothing is destroyed: you can restore it from Deleted at any time\./);
  await waitRows(a, '!names.includes("Housing v2 copy")', 'deleted from Projects');
  await panel(a, 'deleted');
  await waitRows(a, 'names.length === 1 && names[0] === "Housing v2 copy"', 'listed in Deleted');
  assert.match(await a.locator('#projects-detail').innerText(), /Its 1 save and its exports are all kept/);
  await detailButton(a, 'restore').click();
  await waitRows(a, 'names.length === 0', 'restored out of Deleted');
  await panel(a, 'projects');
  await waitRows(a, 'names.includes("Housing v2 copy")', 'back in Projects');
  console.log(`PASS ${mode}: rename (the open tab follows), duplicate, delete to Deleted Projects ("nothing is destroyed") and restore`);

  // ---- 5. Earlier saves: open save 1 as a copy; make save 1 the newest (the open tab is told a newer save exists) ---------------------
  await selectRow(a, 'Bracket');
  await detailButton(a, 'saves').click();
  await a.locator('.projects-saves li').nth(1).waitFor({ timeout: 30000 });
  const saveRows = await a.locator('.projects-saves li').allInnerTexts();
  assert.equal(saveRows.length, 2);
  assert.match(saveRows[0], /Save 2 · .* · Desk PC/);
  assert.match(saveRows[1], /Save 1 · .* · Desk PC/);
  await a.locator('.projects-saves li[data-save="1"] [data-action="open-save"]').click();
  await waitTabs(a, ['Bracket', 'Housing v2', 'Bracket (save 1)'], 'save 1 opens as a copy in a new tab');
  await idle(a, 1);
  await waitState(a, 'unbound', 'the copy is not in the store');
  await waitStatus(a, /Opened save 1 of "Bracket" as a copy, "Bracket \(save 1\)"/);
  await showTab(a, 'Bracket');
  await panel(a);
  await selectRow(a, 'Bracket');
  await detailButton(a, 'saves').click();
  await a.locator('.projects-saves li[data-save="1"] [data-action="make-newest"]').click();
  await confirmDialog(a, /Save 1 of "Bracket" .* is saved again as save 3, the newest\. Save 2 and every earlier save are kept\./);
  await waitFor(async () => (await projectsByName()).Bracket.save === 3, 'save 1 became save 3');
  const bracketSaves = (await api(`projects/${(await projectsByName()).Bracket.id}/saves`)).saves;
  assert.equal(bracketSaves.at(-1).note, 'Made from save 1');
  assert.equal(bracketSaves.at(-1).sha256, bracketSaves[0].sha256, 'the same content as save 1');
  await closePanel(a);
  // The Bracket tab (save 2, nothing unsaved) hears of save 3 and opens it in place.
  await waitNotice(a, 'newer', 'the open Bracket tab is told of save 3');
  assert.match(await notice(a).innerText(), /A newer save of "Bracket" was made on Desk PC .*\(save 3; this tab has save 2\)/);
  await waitState(a, 'newer', 'the status line says a newer save exists');
  await a.locator('#store-notice [data-action="open-newer"]').click();
  await idle(a, 1);
  await waitState(a, SAVED, 'the newer save opened in place');
  await notice(a).waitFor({ state: 'hidden' });
  console.log(`PASS ${mode}: earlier saves listed; a save opens as an unbound copy; "make this the newest" saves it again as the newest, keeping every save`);

  // ---- 6. Save As: a new project, the tab bound to it; the old project is unchanged ---------------------------------------------------
  await a.locator('#viewport').focus();
  await a.keyboard.press('Control+Shift+s');
  await a.locator('#project-dialog').waitFor({ state: 'visible' });
  assert.equal(await a.locator('#project-dialog-title').textContent(), 'Save "Bracket" as a new project');
  assert.equal(await a.locator('#project-dialog-name').inputValue(), 'Bracket');
  await nameDialog(a, 'Bracket wide');
  await waitStatus(a, /Saved "Bracket wide" to the store · save 1/);
  await waitTabs(a, ['Bracket wide', 'Housing v2', 'Bracket (save 1)'], 'the tab is bound to the new project');
  stored = await projectsByName();
  assert.equal(stored.Bracket.save, 3, 'the old project is unchanged');
  assert.equal(stored['Bracket wide'].save, 1);
  console.log(`PASS ${mode}: Save As makes a new store project and binds the tab to it`);

  // ---- 7. Ctrl+R brings bound tabs back bound: one with unsaved work (from its recovery copy), one without (from the store) -------------
  await showTab(a, 'Housing v2');
  await edit(a, 'Lid');
  await waitState(a, 'unsaved', 'Housing v2 has unsaved work');
  await a.locator('#viewport').focus();
  await a.keyboard.press('Control+r');
  await a.waitForFunction(() => document.querySelector('#status')?.dataset.reload === 'restored', null, { timeout: 180000 });
  await waitTabs(a, ['Bracket wide', 'Housing v2*', 'Bracket (save 1)'], 'every tab back in order, the unsaved one still unsaved');
  assert.equal(await shownName(a), 'Housing v2*');
  await idle(a, 2);
  assert.equal((await features(a)).at(-1).name, 'Lid', 'the unsaved change came back');
  await waitState(a, 'unsaved', 'the unsaved tab is still unsaved, and bound');
  await save(a);
  await waitStatus(a, /Saved "Housing v2" · save 2 · 2 steps/);
  assert.equal(await a.locator('#project-dialog').isVisible(), false, 'its binding came back: no name is asked');
  await showTab(a, 'Bracket wide');
  await idle(a, 1);
  await waitState(a, SAVED, 'the clean bound tab came back from the store, bound');
  assert.match(await a.locator('#doc-tabs .doc-tab[aria-selected="true"]').getAttribute('title'), /save 1 in the store/);
  await showTab(a, 'Bracket (save 1)');
  await waitState(a, 'unbound', 'the unbound copy came back unbound');
  console.log(`PASS ${mode}: Ctrl+R restores bound tabs bound (unsaved work from its copy, saved work from the store) and an unbound tab unbound`);

  // ---- 8. Two computers: B ("Laptop") opens Bracket wide; a conflict and each of its choices ---------------------------------------
  await showTab(a, 'Bracket wide');
  await panel(b);
  await waitRows(b, 'names.includes("Bracket wide")', 'B sees the same projects');
  await selectRow(b, 'Bracket wide');
  await detailButton(b, 'open').click();
  await waitTabs(b, ['Bracket wide'], 'B opens Bracket wide in its untouched tab');
  await idle(b, 1);
  // A saves first (save 2); B edits and saves on top of save 1: conflict.
  await edit(a, 'A1');
  await save(a);
  await waitStatus(a, /Saved "Bracket wide" · save 2/);
  await waitNotice(b, 'newer', 'B (nothing unsaved) is told of A\'s save');
  await b.locator('#store-notice [data-action="dismiss"]').click();
  await edit(b, 'B1');
  await save(b);
  await b.locator('#store-conflict-dialog').waitFor({ state: 'visible' });
  assert.match(await b.locator('#store-conflict-dialog').innerText(), /"Bracket wide" was saved again on Desk PC .*, as save 2\. You were editing save 1\. Your changes are not saved yet\./);
  assert.match(await b.locator('#store-conflict-dialog [data-choice="force"]').innerText(), /becomes save 3\. Save 2 and every earlier save are kept/);
  assert.equal(await b.evaluate(() => document.activeElement?.dataset.choice), 'cancel', 'Cancel has the focus');
  await b.locator('#store-conflict-dialog [data-choice="cancel"]').click();
  await waitState(b, 'unsaved', 'cancel: still unsaved');
  assert.equal((await projectsByName())['Bracket wide'].save, 2, 'nothing was written');
  // "Open the newer one in another tab": save 2 opens, B's own tab keeps its changes.
  await save(b);
  await b.locator('#store-conflict-dialog [data-choice="open"]').click();
  await waitTabs(b, ['Bracket wide*', 'Bracket wide'], 'save 2 opens in another tab');
  await idle(b, 1);
  assert.equal((await features(b)).at(-1).name, 'A1', 'the other tab has save 2');
  await waitState(b, SAVED, 'the newer save tab is saved');
  await b.locator('#doc-tabs .doc-tab[aria-selected="true"] .doc-tab-close').click();
  await waitTabs(b, ['Bracket wide*'], 'closed again');
  await idle(b, 1);
  // "Save mine as a new project".
  await save(b);
  await b.locator('#store-conflict-dialog [data-choice="new"]').click();
  await b.locator('#project-dialog').waitFor({ state: 'visible' });
  assert.equal(await b.locator('#project-dialog-name').inputValue(), 'Bracket wide (mine)');
  await b.locator('#project-dialog-ok').click();
  await waitStatus(b, /Saved "Bracket wide \(mine\)" to the store · save 1/);
  stored = await projectsByName();
  assert.equal(stored['Bracket wide (mine)'].machine, 'Laptop');
  assert.equal(stored['Bracket wide'].save, 2, 'the original is unchanged');
  // "Save mine as the newest": B opens Bracket wide (save 2), A saves 3, B saves over it as 4.
  await panel(b);
  await selectRow(b, 'Bracket wide');
  await detailButton(b, 'open').click();
  await waitTabs(b, ['Bracket wide (mine)', 'Bracket wide'], 'B opens Bracket wide again');
  await idle(b, 1);
  await edit(a, 'A2');
  await save(a);
  await waitStatus(a, /Saved "Bracket wide" · save 3/);
  await edit(b, 'B2');
  await save(b);
  await b.locator('#store-conflict-dialog [data-choice="force"]').click();
  await waitStatus(b, /Saved "Bracket wide" · save 4/);
  const wideSaves = (await api(`projects/${(await projectsByName())['Bracket wide'].id}/saves`)).saves;
  assert.deepEqual(wideSaves.map((entry) => [entry.save, entry.machine]), [[1, 'Desk PC'], [2, 'Desk PC'], [3, 'Desk PC'], [4, 'Laptop']], 'every save is kept');
  assert.match(wideSaves[3].note, /Saved over save 3 from save 2/);
  console.log(`PASS ${mode}: a save conflict between two computers, with cancel, open the newer one in another tab, save as a new project and save as the newest`);

  // ---- 9. The newer-save notice: in place without unsaved changes, in another tab with them ----------------------------------------
  await waitNotice(a, 'newer', 'A (nothing unsaved) is told of Laptop\'s save 4');
  assert.match(await notice(a).innerText(), /made on Laptop .*\(save 4; this tab has save 3\)/);
  assert.equal(await a.locator('#store-notice [data-action="open-newer"]').textContent(), 'Open the newer save');
  assert.equal((await tabs(a)).find((tab) => tab.active).store, 'newer', 'the tab is marked');
  await a.locator('#store-notice [data-action="open-newer"]').click();
  await a.waitForFunction(() => JSON.parse(document.querySelector('#status').dataset.features || '[]').at(-1)?.name === 'B2', null, { timeout: 60000 });
  await idle(a, 1);
  assert.deepEqual(await features(a), await features(b), 'A now has Laptop\'s save 4');
  await waitState(a, SAVED, 'in place, saved');
  // With unsaved changes here, the newer save gets a tab of its own.
  await edit(a, 'A3');
  await edit(b, 'B3');
  await save(b);
  await waitStatus(b, /Saved "Bracket wide" · save 5/);
  await waitNotice(a, 'newer', 'A (with unsaved changes) is told of save 5');
  assert.match(await notice(a).innerText(), /Your changes here are not saved\./);
  assert.equal(await a.locator('#store-notice [data-action="open-newer"]').textContent(), 'Open the newer save in a new tab');
  await a.locator('#store-notice [data-action="open-newer"]').click();
  await waitTabs(a, ['Bracket wide*', 'Housing v2', 'Bracket (save 1)', 'Bracket wide'], 'save 5 in a new tab; the unsaved tab stays');
  await idle(a, 1);
  assert.equal((await features(a)).at(-1).name, 'B3');
  await waitState(a, SAVED, 'the new tab holds save 5');
  console.log(`PASS ${mode}: the newer-save notice opens the newer save in place when nothing is unsaved and in a new tab when something is`);

  // ---- 10. A rename and a deletion made on B are followed live on A ---------------------------------------------------------------
  await panel(b);
  await selectRow(b, 'Bracket wide');
  await detailButton(b, 'rename').click();
  await b.locator('#projects-name-field').fill('Wide bracket');
  await b.locator('#projects-name-ok').click();
  await waitTabs(a, ['Wide bracket*', 'Housing v2', 'Bracket (save 1)', 'Wide bracket'], 'A\'s tabs follow the rename');
  await waitRows(b, 'names.includes("Wide bracket")', 'renamed on B');
  await selectRow(b, 'Wide bracket');
  await detailButton(b, 'delete').click();
  await confirmDialog(b, /Nothing is destroyed/);
  await waitNotice(a, 'deleted', 'A is told of the deletion');
  assert.match(await notice(a).innerText(), /"Wide bracket" was deleted from the store \(it is in Deleted Projects\)\. This tab keeps it as unsaved work/);
  assert.equal(await a.locator('#canvas-notice').isVisible(), false, 'said once, in the store bar');
  assert.doesNotMatch(await a.locator('#status').innerText(), /was deleted from the store/);
  await waitState(a, 'unsaved', 'the shown tab is unsaved work now');
  await waitState(a, ['unsaved'], 'and not in the store');
  assert.equal(await a.locator('#doc-save-state').textContent(), 'Not in the store yet · unsaved changes');
  await waitTabs(a, ['Wide bracket*', 'Housing v2', 'Bracket (save 1)', 'Wide bracket*'], 'both of its tabs are unsaved work');
  await closePanel(b);
  console.log(`PASS ${mode}: a rename and a deletion made on another computer are followed live (the work is kept as unsaved)`);

  // ---- 11. Drafts: A's unsaved work on Housing v2 is offered on B and opened there --------------------------------------------------
  await showTab(a, 'Housing v2');
  const housing = (await projectsByName())['Housing v2'];
  await edit(a, 'Lid with vents');
  await waitState(a, 'unsaved', 'Housing v2 has unsaved work on A');
  const draft = await waitFor(async () => (await api(`projects/${housing.id}/drafts`)).drafts.find((item) => item.machine === 'Desk PC'), 'A\'s draft reaches the store', 90000);
  assert.equal(draft.baseSave, 2);
  assert.equal(draft.name, 'Housing v2');
  await panel(b);
  await selectRow(b, 'Housing v2');
  await detailButton(b, 'open').click();
  await b.locator('#store-draft-dialog').waitFor({ state: 'visible' });
  assert.match(await b.locator('#store-draft-dialog h2').innerText(), /^Unsaved work of "Housing v2" found$/);
  assert.match(await b.locator('#store-draft-dialog').innerText(), /"Housing v2" has unsaved work on Desk PC from .*, edited from save 2, the latest save\. It is newer than that save\./);
  await b.locator('#store-draft-dialog [data-choice="draft"]').click();
  await waitTabs(b, ['Bracket wide (mine)', 'Wide bracket*', 'Housing v2*'], 'the unsaved work opens on B, unsaved');
  await idle(b, 2);
  assert.equal((await features(b)).at(-1).name, 'Lid with vents', 'B has A\'s unsaved change');
  await waitStatus(b, /Opened the unsaved work of "Housing v2"/);
  await waitState(b, 'unsaved', 'B has A\'s unsaved work, bound to Housing v2');
  // A draft from another session is not offered when the last save is newer: B saves it, and then the project opens without asking.
  await save(b);
  await waitStatus(b, /Saved "Housing v2" · save 3 · 2 steps/);
  await waitFor(async () => !(await api(`projects/${housing.id}/drafts`)).drafts.some((item) => item.session === draft.session), 'the adopted draft is removed once saved');
  console.log(`PASS ${mode}: a draft made on one computer is offered when the project is opened on the other, opens as unsaved work and is removed once saved`);

  // ---- 12. Never-saved drafts: offered on the other computer under Unsaved work; discard; Don't Save removes its own ---------------------
  await a.locator('#doc-new').click();
  await idle(a, 0);
  await addBox(a, [0, 0], [15, 15], 1);
  // (A's two "Wide bracket" tabs are never-saved work too since their project was deleted: they have drafts of their own.)
  const fromA = (list) => list.find((item) => item.machine === 'Desk PC' && item.name === 'Untitled');
  await waitFor(async () => fromA((await api('drafts')).drafts), 'the never-saved draft reaches the store', 90000);
  await panel(b, 'unsaved');
  await waitRows(b, 'names.includes("Untitled")', 'B lists the unsaved work');
  await selectRow(b, 'Untitled');
  assert.match(await b.locator('#projects-detail').innerText(), /Unsaved work of a project that was never saved, kept .* on Desk PC/);
  await detailButton(b, 'open-draft').click();
  await waitTabs(b, ['Bracket wide (mine)', 'Wide bracket*', 'Housing v2', 'Untitled*'], 'B opens it as unsaved work');
  await idle(b, 1);
  await waitState(b, 'unsaved', 'never saved: not in the store');
  await panel(b, 'unsaved');
  await selectRow(b, 'Untitled');
  await detailButton(b, 'discard-draft').click();
  await confirmDialog(b, /It was never saved, so it cannot be brought back/);
  await waitRows(b, '!names.includes("Untitled")', 'discarded');
  assert.equal(fromA((await api('drafts')).drafts), undefined, 'gone from the store');
  await closePanel(b);
  // A makes another change: its draft comes back; closing the tab with Don't Save removes it.
  await edit(a, 'Changed again');
  await waitFor(async () => fromA((await api('drafts')).drafts), 'A\'s never-saved draft again', 90000);
  await a.locator('#doc-tabs .doc-tab[aria-selected="true"] .doc-tab-close').click();
  await a.locator('#close-document-dialog').waitFor({ state: 'visible' });
  await a.locator('#close-document-discard').click();
  await waitFor(async () => !fromA((await api('drafts')).drafts), 'Don\'t Save removes the draft');
  console.log(`PASS ${mode}: never-saved drafts are listed under Unsaved work on the other computer, open and discard; Don't Save removes its draft`);

  // ---- 13. Exports into the project, listed with download links; an unbound document keeps the file route with a hint ----------------
  await showTab(a, 'Housing v2');
  await idle(a);
  await menu(a, '#file-export-stl');
  await a.locator('#stl-export-dialog').waitFor({ state: 'visible' });
  assert.equal(await a.locator('#stl-export-to-store').isChecked(), true, 'into the project by default when it is in the store');
  await a.locator('#stl-export-quality').selectOption('draft');
  await a.locator('#stl-export-model').check();
  await a.locator('#stl-export-ok').click();
  await waitStatus(a, /Exported Housing v2\.stl: .* · saved into the Exports of "Housing v2" in the store/, 120000);
  await menu(a, '#file-export-3mf');
  await a.locator('#threemf-export-dialog').waitFor({ state: 'visible' });
  assert.equal(await a.locator('#threemf-export-to-store').isChecked(), true);
  await a.locator('#threemf-export-quality').selectOption('draft');
  await a.locator('#threemf-export-ok').click();
  await waitStatus(a, /Exported Housing v2\.3mf: .* · saved into the Exports of "Housing v2" in the store/, 120000);
  // STEP goes the same way: into the project's Exports by default.
  await menu(a, '#file-export-step');
  await a.locator('#step-export-dialog').waitFor({ state: 'visible' });
  assert.equal(await a.locator('#step-export-to-store').isChecked(), true);
  await a.locator('#step-export-model').check();
  await a.locator('#step-export-ok').click();
  await waitStatus(a, /Exported Housing v2\.step: .*STEP AP242, millimetres, exact geometry.* · saved into the Exports of "Housing v2" in the store/, 120000);
  // Again: the same name is replaced.
  await menu(a, '#file-export-stl');
  await a.locator('#stl-export-ok').click();
  await waitStatus(a, /saved into the Exports of "Housing v2" in the store, replacing the file of that name/, 120000);
  const exported = (await api(`projects/${housing.id}/exports`)).exports;
  assert.deepEqual(exported.map((item) => item.name), ['Housing v2.3mf', 'Housing v2.step', 'Housing v2.stl']);
  await panel(a);
  await selectRow(a, 'Housing v2');
  await a.locator('.projects-exports li').nth(1).waitFor({ timeout: 30000 });
  const link = a.locator('.projects-exports a').filter({ hasText: 'Housing v2.stl' });
  const href = await link.getAttribute('href');
  assert.equal(await link.getAttribute('download'), 'Housing v2.stl');
  const fetched = await a.evaluate(async (url) => { const res = await fetch(url); return { status: res.status, size: (await res.arrayBuffer()).byteLength }; }, href);
  assert.equal(fetched.status, 200);
  assert.equal(fetched.size, exported.find((item) => item.name === 'Housing v2.stl').bytes);
  const stepLink = await a.locator('.projects-exports a').filter({ hasText: 'Housing v2.step' }).getAttribute('href');
  const stepFile = await a.evaluate(async (url) => { const res = await fetch(url); return { type: res.headers.get('content-type'), text: await res.text() }; }, stepLink);
  assert.equal(stepFile.type, 'model/step');
  assert.match(stepFile.text, /^ISO-10303-21;[\s\S]*AP242_MANAGED_MODEL_BASED_3D_ENGINEERING_MIM_LF/);
  await closePanel(a);
  await showTab(a, 'Bracket (save 1)');
  await menu(a, '#file-export-stl');
  await a.locator('#stl-export-dialog').waitFor({ state: 'visible' });
  assert.equal(await a.locator('#stl-export-to-store').isDisabled(), true, 'an unbound document cannot keep its export in the store');
  assert.equal(await a.locator('#stl-export-to-file').isChecked(), true);
  assert.match(await a.locator('#stl-export-where-note').textContent(), /Save the project to the store first/);
  await a.locator('#stl-export-cancel').click();
  console.log(`PASS ${mode}: STL, 3MF and STEP exports are saved into the project's Exports (the same name replaced), listed with working download links; an unbound document is told to save first`);

  // ---- 14. The store stops mid-session: the save fails cleanly, nothing is lost, a copy still saves to a file; then it recovers -----------
  await showTab(a, 'Housing v2');
  await edit(a, 'Before the store stops');
  await waitState(a, 'unsaved', 'unsaved work before the store stops');
  await app.stopStore();
  // While it is stopped, the latest file of "Gehäuse Deckel" is replaced by hand with another whole project: the store adopts it
  // as a new save when it starts again (a recovered save, section 17).
  const latestFile = join(app.data, 'Projects', 'Gehäuse Deckel', 'Gehäuse Deckel.foundry.json');
  unlinkSync(latestFile);
  writeFileSync(latestFile, boxesProject('Gehäuse Deckel', 3));
  // The change feed notices at once; the status line says so.
  await waitState(a, 'unreachable', 'the status line says the store cannot be reached');
  assert.equal(await a.locator('#doc-save-state').textContent(), 'Store unreachable · changes are kept in this browser');
  await waitTabs(a, ['Wide bracket*', 'Housing v2*', 'Bracket (save 1)', 'Wide bracket*'], 'still unsaved');
  const copies = await a.evaluate(() => new Promise((resolve, reject) => {
    const request = indexedDB.open('idea-foundry-recovery', 1);
    request.onerror = () => reject(request.error);
    request.onsuccess = () => { const all = request.result.transaction('summaries').objectStore('summaries').getAll(); all.onsuccess = () => { request.result.close(); resolve(all.result.map((item) => item.name)); }; };
  }));
  assert.ok(copies.includes('Housing v2'), `the recovery copy is kept (${copies})`);
  // Ctrl+S says plainly that the store cannot be reached and offers Save a Copy to File; nothing falls through to a file by itself.
  await save(a);
  await a.locator('#store-unreachable-dialog').waitFor({ state: 'visible' });
  assert.equal(await a.locator('#store-unreachable-dialog h2').innerText(), '"Housing v2" cannot be saved to the store right now');
  assert.match(await a.locator('#store-unreachable-dialog').innerText(), /The project store cannot be reached\. Your work is kept in this browser/);
  // The dialog offers a choice, so it is the one place that says it (docs/MESSAGES.md): not the canvas notice or the status line too.
  await onlyIn(a, '#store-unreachable-dialog', /project store cannot be reached/i, { timeout: 5000 });
  const [download] = await Promise.all([a.waitForEvent('download'), (async () => {
    await a.locator('#store-unreachable-dialog [data-choice="copy"]').click();
    await nameDialog(a, 'Housing v2 backup');
  })()]);
  const copyPath = join(files, 'copy.json');
  await download.saveAs(copyPath);
  assert.equal(download.suggestedFilename(), 'Housing v2 backup.foundry.json');
  const copy = parseProject((await import('node:fs')).readFileSync(copyPath, 'utf8'));
  assert.equal(copy.features.at(-1).name, 'Before the store stops', 'the copy has the unsaved work');
  await waitStatus(a, /Saved a copy of "Housing v2" to "Housing v2 backup\.foundry\.json" to your downloads · 2 steps · the project itself is not changed and still has unsaved changes/);
  await waitState(a, 'unreachable', 'still unsaved after the copy');
  await app.startStoreAgain();
  // Once the store answers, "Store unreachable" goes: the work is simply unsaved.
  await waitState(a, 'unsaved', 'the status line is truthful again once the store is back', 90000);
  // B saved Housing v2 (save 3) while A had save 2 open: once the store is back, A's save is a conflict, saved as the newest.
  await waitFor(async () => { await dismissUnreachable(a); await save(a); return a.locator('#store-conflict-dialog').waitFor({ state: 'visible', timeout: 5000 }).then(() => true, () => false); }, 'the save reaches the store once it is back', 90000);
  await a.locator('#store-conflict-dialog [data-choice="force"]').click();
  await waitState(a, SAVED, 'saving works again once the store is back', 90000);
  await waitStatus(a, /Saved "Housing v2" · save 4 · 2 steps/);
  console.log(`PASS ${mode}: with the store stopped a save fails in plain words, the work stays unsaved with its recovery copy, Save a Copy to File works, and saving works again once the store is back`);

  // ---- 15. The backup copy: pending while the mirror folder is missing, current once it exists ---------------------------------------
  await waitState(a, 'backup-pending', 'the backup copy is pending: the mirror folder is missing');
  assert.equal(await a.locator('#doc-save-state').textContent(), 'Saved · backup copy pending');
  await panel(a);
  await selectRow(a, 'Housing v2');
  assert.match(await a.locator('#projects-store-state').textContent(), /backup copy cannot be reached/);
  await closePanel(a);
  markMirror(app.mirror); // the folder with its marker file: only then is it a backup folder
  await waitState(a, 'saved', 'the backup copy is current once the mirror folder exists', 90000);
  assert.equal(await a.locator('#doc-save-state').textContent(), 'Saved');
  await panel(a);
  await a.waitForFunction(() => /backup copy is current/.test(document.querySelector('#projects-store-state').textContent), null, { timeout: 60000 });
  await closePanel(a);
  console.log(`PASS ${mode}: the status line goes from saved, backup copy pending (mirror folder missing) to saved (backup copy current)`);

  // ---- 16. A large project (tens of MB) is imported, opened and saved without freezing the page -------------------------------------
  const big = largeProject('Large scan', { copies: 4 });
  const bigPath = fixture('Large scan.foundry.json', big);
  const bigBytes = Buffer.byteLength(big);
  assert.ok(bigBytes > 20 * 1048576, `the large project is tens of MB (${(bigBytes / 1048576).toFixed(1)} MB)`);
  await panel(a);
  await armFileChooser(a);
  const bigChooser = a.waitForEvent('filechooser', { timeout: 15000 });
  await a.locator('#projects-import').click();
  await (await bigChooser).setFiles([bigPath]);
  await a.locator('.projects-import-results li[data-ok="true"]').waitFor({ timeout: 180000 });
  await a.locator('[data-action="import-done"]').click();
  await a.evaluate(() => window.__gap.reset());
  await selectRow(a, 'Large scan');
  await detailButton(a, 'open').click();
  const sawProgress = await a.waitForFunction(() => /Opening "Large scan"/.test(document.querySelector('#store-activity')?.textContent ?? ''), null, { timeout: 30000 }).then(() => true, () => false);
  await idle(a, 5);
  await waitState(a, SAVED, 'the large project opened', 240000);
  const openGap = await a.evaluate(() => window.__gap.max);
  await edit(a, 'Base');
  await a.evaluate(() => window.__gap.reset());
  const began = Date.now();
  await save(a);
  const sawSaving = await a.waitForFunction(() => document.querySelector('#doc-save-state')?.dataset.state === 'saving' || /Saving "Large scan"/.test(document.querySelector('#store-activity')?.textContent ?? ''), null, { timeout: 30000 }).then(() => true, () => false);
  await waitStatus(a, /Saved "Large scan" · save 2 · 5 steps/, 240000);
  const saveGap = await a.evaluate(() => window.__gap.max);
  const savedBig = (await projectsByName())['Large scan'];
  assert.ok(savedBig.bytes > 20 * 1048576);
  console.log(`large project: ${(bigBytes / 1048576).toFixed(1)} MB; longest stall while opening ${Math.round(openGap)} ms, while saving ${Math.round(saveGap)} ms (save took ${Date.now() - began} ms); progress shown: ${sawProgress}/${sawSaving}`);
  assert.ok(sawProgress, 'opening showed its progress');
  assert.ok(sawSaving, 'saving showed that it is under way');
  assert.ok(saveGap < 3000, `saving never froze the page for long (${Math.round(saveGap)} ms)`);
  assert.ok(openGap < 6000, `opening never froze the page for long (${Math.round(openGap)} ms)`);
  await a.screenshot({ path: join(evidence, `large-${mode}.png`) });
  console.log(`PASS ${mode}: a ${(bigBytes / 1048576).toFixed(0)} MB project is imported, opened with progress and saved without freezing the page`);

  // ---- 17. What the store reports: a damaged save (earlier saves offered), problems, a recovered save, an unconfirmed save ----------
  const record = JSON.parse(readFileSync(join(app.data, 'Projects', 'Bracket', '.store', 'project.json'), 'utf8'));
  appendFileSync(join(app.data, 'Projects', 'Bracket', 'Earlier Saves', record.saves.at(-1).file), ' damaged');
  await panel(a);
  await selectRow(a, 'Bracket');
  const tabsBefore = await names(a);
  await detailButton(a, 'open').click();
  await waitCanvasNotice(a, /Could not open "Bracket": the stored save is damaged\. Its earlier saves are listed in the Projects panel: open one of them as a copy instead\./);
  // The tab made for it is closed again; the failure is said once, about the project, not as the failure of the tab shown now.
  await waitTabs(a, tabsBefore, 'the tab made for the failed open is closed again');
  await onlyIn(a, '#canvas-notice', /^Could not open "Bracket": the stored save is damaged/, { timeout: 10000 });
  await a.locator('#projects-panel').waitFor({ state: 'visible' });
  await a.waitForFunction(() => document.querySelector('#projects-detail h3')?.textContent === 'Bracket' && document.querySelectorAll('.projects-saves li').length === 3, null, { timeout: 30000 });
  await a.locator('.projects-saves li[data-save="2"] [data-action="open-save"]').click();
  await waitTabs(a, ['Wide bracket*', 'Housing v2', 'Bracket (save 1)', 'Wide bracket*', 'Large scan', 'Bracket (save 2)'], 'an earlier save opens instead');
  await idle(a, 2);
  await nowhere(a, /the stored save is damaged/, { timeout: 10000 });
  // The panel: the problem on the row, the count on the store line, the list.
  await panel(a);
  await a.waitForFunction(() => Number(document.querySelector('#projects-store-state').dataset.problems) >= 1, null, { timeout: 60000 });
  assert.match(await a.locator('#projects-store-state').textContent(), /\d+ problems? reported/);
  await a.waitForFunction(() => [...document.querySelectorAll('#projects-list li[data-problem="true"] .projects-name')].some((name) => name.textContent === 'Bracket'), null, { timeout: 30000 });
  assert.match(await row(a, 'Bracket').locator('.projects-problem').textContent(), /^⚠ .*save 3/);
  await a.locator('#projects-problems').click();
  await a.locator('.projects-problems li').first().waitFor();
  const problemText = await a.locator('.projects-problems').innerText();
  assert.match(problemText, /Bracket: a damaged save/);
  assert.match(problemText, /Gehäuse Deckel: a recovered save/);
  await a.locator('[data-action="problems-done"]').click();
  // The save the store adopted at start-up is labelled.
  await selectRow(a, 'Gehäuse Deckel');
  await detailButton(a, 'saves').click();
  await a.locator('.projects-saves li[data-save="2"]').waitFor({ timeout: 30000 });
  assert.equal(await a.locator('.projects-saves li[data-save="2"]').getAttribute('data-recovered'), 'true');
  assert.equal(await a.locator('.projects-saves li[data-save="2"] .projects-recovered').textContent(), 'recovered');
  assert.equal(await a.locator('.projects-saves li[data-save="1"]').getAttribute('data-recovered'), null);
  await closePanel(a);
  // A save the store cannot confirm: kept unsaved, said plainly; the project is then held until the store restarts.
  await showTab(a, 'Housing v2');
  await edit(a, 'Unconfirmed');
  app.fault.on('record-dirsync');
  await save(a);
  await waitCanvasNotice(a, /The store could not confirm the save of "Housing v2": it may or may not have been kept, .* use File ▸ Save a Copy to File to keep them now\./);
  app.fault.off('record-dirsync');
  await waitState(a, 'unconfirmed', 'the status line says the save is not confirmed');
  await waitTabs(a, ['Wide bracket*', 'Housing v2*', 'Bracket (save 1)', 'Wide bracket*', 'Large scan', 'Bracket (save 2)'], 'still unsaved');
  await save(a);
  await waitCanvasNotice(a, /Could not save "Housing v2": the store is holding this project until its service is restarted/);
  // A held project in the panel: it says so, and its saves (by number: the list cannot be read) still open as copies.
  await panel(a);
  await selectRow(a, 'Housing v2');
  await detailButton(a, 'saves').click();
  await a.locator('#projects-detail [data-held="true"]').waitFor({ timeout: 30000 });
  assert.match(await a.locator('#projects-detail [data-held="true"]').innerText(), /holding this project until its service is restarted.*earlier saves can still be opened as copies/);
  await a.locator('.projects-saves li').first().waitFor({ timeout: 30000 });
  assert.equal(await a.locator('.projects-saves li').count(), Number(await a.locator('#projects-list li[aria-selected="true"]').getAttribute('data-save')), 'every save by number');
  await a.locator('.projects-saves li[data-save="2"] [data-action="open-save"]').click();
  await waitTabs(a, ['Wide bracket*', 'Housing v2*', 'Bracket (save 1)', 'Wide bracket*', 'Large scan', 'Bracket (save 2)', 'Housing v2 (save 2)'], 'a save of the held project opens as a copy');
  await waitState(a, 'unbound', 'the copy opened');
  await a.locator('#doc-tabs .doc-tab[aria-selected="true"] .doc-tab-close').click();
  await waitTabs(a, ['Wide bracket*', 'Housing v2*', 'Bracket (save 1)', 'Wide bracket*', 'Large scan', 'Bracket (save 2)'], 'closed again');
  await showTab(a, 'Housing v2');
  await app.stopStore();
  await app.startStoreAgain();
  // The restart kept the unconfirmed save (save 5). It is this tab's own (the sha256 it sent): saving again meets it as a conflict,
  // and the tab is linked to it without a question.
  await waitState(a, ['unconfirmed', 'unsaved'], 'after the restart', 90000);
  await waitFor(async () => { await dismissUnreachable(a); await save(a); return a.waitForFunction(() => /is saved · save 5 \(an earlier save of this tab had reached the store\)/.test(document.querySelector('#status').textContent), null, { timeout: 5000 }).then(() => true, () => false); }, 'the save reaches the restarted store', 90000);
  assert.equal(await a.locator('#store-conflict-dialog').isVisible(), false, 'no conflict with its own save');
  await waitState(a, SAVED, 'saved once the store is restarted');
  await waitTabs(a, ['Wide bracket*', 'Housing v2', 'Bracket (save 1)', 'Wide bracket*', 'Large scan', 'Bracket (save 2)'], 'saved');
  assert.deepEqual((await api(`projects/${housing.id}/saves`)).saves.map((entry) => entry.save), [1, 2, 3, 4, 5]);
  console.log(`PASS ${mode}: the store's reports: a damaged save offers the earlier saves, problems are counted and listed, a project's problem shows on its row, a recovered save is labelled, an unconfirmed save stays unsaved and is said plainly`);

  assert.deepEqual(dialogs.filter((item) => item.type !== 'beforeunload'), [], 'no browser dialogs');
}

// ---- The review's cases: what a slow, failing or absent store, a crash, two questions at once and a busy worker must never do ------
// `open(label, machine, { init })`: a new browser context ("computer") with its page loaded and ready. Sections run on a fresh
// "Workshop PC" so the earlier pages' tabs stay out of the way.
export async function exerciseStoreRobustness({ app, mode, open, evidence }) {
  mkdirSync(evidence, { recursive: true });
  const port = () => app.store.port;
  const api = async (path) => { const res = await call(port(), 'GET', `/api/store/${path}`); assert.equal(res.status, 200, `${path}: ${res.body}`); return res.json(); };
  const projectsByName = async () => Object.fromEntries((await api('projects')).projects.map((item) => [item.name, item]));
  const latestBody = async (id) => parseProject((await call(port(), 'GET', `/api/store/projects/${id}`)).body.toString());
  // A save made on another computer ("Laptop"): the latest body with its last step renamed.
  const saveElsewhere = async (id, label) => {
    const res = await call(port(), 'GET', `/api/store/projects/${id}`);
    const project = JSON.parse(res.body.toString());
    project.document.features.at(-1).name = label;
    const answer = await call(port(), 'PUT', `/api/store/projects/${id}`, { body: JSON.stringify(project), headers: { 'Content-Type': 'application/json', 'X-Foundry-Base-Save': 'force', 'X-Foundry-Machine': 'Laptop' } });
    assert.ok([200, 201].includes(answer.status), `${answer.status} ${answer.body}`);
    return answer.json();
  };
  const waitFor = async (test, what, timeout = 60000) => {
    const until = Date.now() + timeout;
    let last;
    while (Date.now() < until) { last = await test(); if (last) return last; await delay(250); }
    throw new Error(`timed out: ${what}`);
  };
  const isPut = (route) => route.request().method() === 'PUT';
  const projectPath = /\/api\/store\/projects\/[a-z0-9]{16,32}$/;
  const openDialogs = (page) => page.evaluate(() => [...document.querySelectorAll('dialog[open]')].map((item) => item.id));

  const { page: c } = await open('Workshop PC', 'Workshop PC');

  // ---- R1. Edits during an in-flight save stay unsaved, the save is what was sent; Rename and Save As wait for it ------------------
  await addBox(c, [0, 0], [20, 10], 1);
  await save(c);
  await nameDialog(c, 'Gearbox cover');
  await waitStatus(c, /Saved "Gearbox cover" to the store · save 1/);
  let gearbox = (await projectsByName())['Gearbox cover'];
  // Saves wait at the gate until the test opens it (or for `hold` ms).
  const hold = 0;
  let gate = null;
  const closeGate = () => { let open; gate = new Promise((resolve) => { open = resolve; }); gate.open = open; };
  const openGate = () => { gate?.open(); gate = null; };
  await c.route(projectPath, async (route) => { if (isPut(route)) { if (gate) await gate; else if (hold) await delay(hold); } await route.continue(); });
  closeGate();
  await edit(c, 'Sent');
  await save(c);
  await waitState(c, 'saving', 'the save is on its way');
  await edit(c, 'Made while saving');
  await menu(c, '#file-rename');
  await waitCanvasNotice(c, /"Gearbox cover" is being saved: rename it once the save is done/);
  assert.equal(await c.locator('#project-dialog').isVisible(), false, 'no rename while the save is on its way');
  await c.locator('#viewport').focus();
  await c.keyboard.press('Control+Shift+s');
  await waitStatus(c, /"Gearbox cover" is being saved already/);
  openGate();
  await waitStatus(c, /Saved "Gearbox cover" · save 2/, 30000);
  await waitState(c, 'unsaved', 'the change made while saving is still unsaved');
  await waitTabs(c, ['Gearbox cover*'], 'marked unsaved');
  assert.equal((await latestBody(gearbox.id)).features.at(-1).name, 'Sent', 'save 2 is the snapshot that was sent');
  await save(c);
  await waitStatus(c, /Saved "Gearbox cover" · save 3/);
  assert.equal((await latestBody(gearbox.id)).features.at(-1).name, 'Made while saving');
  await waitState(c, SAVED, 'saved');
  console.log(`PASS ${mode}: an edit made while a save is on its way stays unsaved and the save is recorded as the snapshot sent; Rename and Save As wait for the save`);

  // ---- R2. Two conflicts at the same time in two tabs: one question at a time, each about its own project -----------------------
  await c.locator('#doc-new').click();
  await idle(c, 0);
  await addBox(c, [0, 0], [12, 12], 1);
  await save(c);
  await nameDialog(c, 'Motor mount');
  await waitStatus(c, /Saved "Motor mount" to the store · save 1/);
  const motor = (await projectsByName())['Motor mount'];
  await saveElsewhere(gearbox.id, 'Laptop G');
  await saveElsewhere(motor.id, 'Laptop M');
  closeGate(); // both saves are on their way before either is answered
  await showTab(c, 'Gearbox cover');
  await c.locator('#store-notice [data-action="dismiss"]').click({ timeout: 30000 }).catch(() => {});
  await edit(c, 'Mine G');
  await save(c);
  await showTab(c, 'Motor mount');
  await c.locator('#store-notice [data-action="dismiss"]').click({ timeout: 30000 }).catch(() => {});
  await edit(c, 'Mine M');
  await save(c);
  await waitState(c, 'saving', 'the second save is on its way too');
  openGate();
  await c.locator('#store-conflict-dialog').waitFor({ state: 'visible', timeout: 30000 });
  await delay(2500); // the second save's answer has arrived too by now
  assert.deepEqual(await openDialogs(c), ['store-conflict-dialog'], 'one question at a time');
  assert.equal(await c.locator('#store-conflict-dialog h2').innerText(), 'A newer save of "Gearbox cover" exists', 'it names its project');
  await c.locator('#store-conflict-dialog [data-choice="force"]').click();
  await c.waitForFunction(() => document.querySelector('#store-conflict-dialog h2')?.textContent === 'A newer save of "Motor mount" exists' && document.querySelector('#store-conflict-dialog').open, null, { timeout: 30000 });
  await c.locator('#store-conflict-dialog [data-choice="cancel"]').click();
  await waitFor(async () => (await projectsByName())['Gearbox cover'].save === 5, 'the forced save of Gearbox cover');
  assert.equal((await latestBody(gearbox.id)).features.at(-1).name, 'Mine G');
  assert.equal((await projectsByName())['Motor mount'].save, 2, 'Motor mount is unchanged: its own question said Cancel');
  assert.equal((await latestBody(motor.id)).features.at(-1).name, 'Laptop M');
  await waitState(c, 'unsaved', 'Motor mount still has its changes');
  console.log(`PASS ${mode}: two save conflicts at once are asked one after the other, each naming its project, and each choice acts on its own project only`);

  // ---- R3. A save while an import and an open are under way: neither is stopped ---------------------------------------------------
  const files = tempDir('store-robust-files-');
  const fixture = (name, text) => { const path = join(files, name); writeFileSync(path, text); return path; };
  const bigPath = fixture('Scan bracket.foundry.json', largeProject('Scan bracket', { copies: 2 }));
  const smallPath = fixture('Spacer.foundry.json', boxesProject('Spacer', 2));
  await panel(c);
  await armFileChooser(c);
  const chooser = c.waitForEvent('filechooser', { timeout: 15000 });
  await c.locator('#projects-import').click();
  await (await chooser).setFiles([bigPath, smallPath]);
  await c.locator('#store-activity[data-kind="import"]').waitFor({ timeout: 30000 });
  await closePanel(c);
  await save(c); // Motor mount: a conflict again (Laptop's save 2): saved as the newest
  await c.locator('#store-conflict-dialog').waitFor({ state: 'visible', timeout: 30000 });
  await c.locator('#store-conflict-dialog [data-choice="force"]').click();
  await waitStatus(c, /Imported 2 projects into the store|Saved "Motor mount" · save 3/, 180000);
  await waitFor(async () => { const all = await projectsByName(); return all['Scan bracket'] && all.Spacer && all['Motor mount'].save === 3; }, 'the import and the save both finished', 180000);
  // Open the large project; while it opens, save another tab.
  await panel(c);
  await selectRow(c, 'Scan bracket');
  await detailButton(c, 'open').click();
  await c.locator('#store-activity[data-kind="open"]').waitFor({ timeout: 30000 });
  await showTab(c, 'Gearbox cover').catch(() => {});
  await edit(c, 'While opening');
  await save(c);
  await waitStatus(c, /Saved "Gearbox cover" · save 6/, 120000);
  await waitTabs(c, ['Gearbox cover', 'Motor mount', 'Scan bracket'], 'the large project opened beside the save');
  await showTab(c, 'Scan bracket');
  await idle(c, 3);
  await waitState(c, SAVED, 'the large project opened, not stopped by the save', 120000);
  console.log(`PASS ${mode}: a save while an import and an open are under way stops neither`);

  // ---- R4. An edit made while "Open the newer save" is loading: the tab is not replaced ---------------------------------------------
  await showTab(c, 'Gearbox cover');
  await saveElsewhere(gearbox.id, 'Laptop again');
  await waitNotice(c, 'newer', 'Gearbox cover is told of the newer save');
  await c.evaluate(() => { window.__foundryStoreTest = { beforeLoad: () => new Promise((resolve) => { window.__loadPaused = true; window.__releaseLoad = resolve; }) }; });
  await c.locator('#store-notice [data-action="open-newer"]').click();
  await c.waitForFunction(() => window.__loadPaused === true, null, { timeout: 30000 });
  await edit(c, 'Edited while it loaded');
  await c.evaluate(() => { delete window.__foundryStoreTest; window.__releaseLoad(); });
  await waitTabs(c, ['Gearbox cover*', 'Motor mount', 'Scan bracket', 'Gearbox cover'], 'the newer save in a tab of its own');
  await c.locator('#doc-tabs .doc-tab').first().click();
  await idle(c);
  assert.equal((await features(c)).at(-1).name, 'Edited while it loaded', 'the edit was not overwritten');
  await waitState(c, 'unsaved', 'and it is still unsaved');
  await c.locator('#doc-tabs .doc-tab').nth(3).click();
  await idle(c);
  assert.equal((await features(c)).at(-1).name, 'Laptop again', 'the newer save is in the new tab');
  await c.locator('#doc-tabs .doc-tab[aria-selected="true"] .doc-tab-close').click();
  await waitTabs(c, ['Gearbox cover*', 'Motor mount', 'Scan bracket'], 'closed');
  console.log(`PASS ${mode}: an edit made while the newer save loads in place is kept: the newer save opens in a new tab instead`);

  // ---- R5. A feed reset whose re-sync fails once is asked again; a busy feed's retryAfter is honoured -----------------------------
  await c.locator('#doc-tabs .doc-tab').nth(2).click(); // Scan bracket: clean and bound
  await idle(c);
  const scan = (await projectsByName())['Scan bracket'];
  let sawReset = false, listFailures = 0;
  await c.route(/\/api\/store\/changes/, async (route) => {
    let response;
    try { response = await route.fetch(); } catch { await route.abort().catch(() => {}); return; }
    try { if ((await response.json()).reset) sawReset = true; } catch { /* not JSON */ }
    await route.fulfill({ response }).catch(() => {});
  });
  await c.route(/\/api\/store\/projects$/, async (route) => {
    if (sawReset && !listFailures) { listFailures++; await route.abort(); return; }
    await route.continue();
  });
  await app.stopStore();
  // While the store is away, Scan bracket's latest file is replaced by hand: the store adopts it as a new save when it starts.
  const scanFolder = join(app.data, 'Projects', 'Scan bracket');
  unlinkSync(join(scanFolder, 'Scan bracket.foundry.json')); // it is a link to the save's own file
  writeFileSync(join(scanFolder, 'Scan bracket.foundry.json'), boxesProject('Scan bracket', 4));
  await app.startStoreAgain();
  await waitNotice(c, 'newer', 'the change made while the store was away is reported after a re-sync that failed once', 120000);
  assert.equal(listFailures, 1, 'the first re-sync failed');
  assert.ok(sawReset);
  await c.unroute(/\/api\/store\/projects$/);
  // retryAfter: the store says too many long polls are waiting; the next poll waits that long.
  const asked = [];
  await c.unroute(/\/api\/store\/changes/);
  let busyOnce = true;
  await c.route(/\/api\/store\/changes/, async (route) => {
    asked.push(Date.now());
    if (busyOnce) {
      busyOnce = false;
      const since = new URL(route.request().url()).searchParams.get('since') ?? '';
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ cursor: since, reset: false, changes: [], retryAfter: 3 }) });
      return;
    }
    await route.continue();
  });
  await saveElsewhere(scan.id, 'Poke the feed');
  await waitFor(() => asked.length >= 2, 'the feed asks again', 60000);
  assert.ok(asked[1] - asked[0] >= 2800, `the next poll waited for retryAfter (${asked[1] - asked[0]} ms)`);
  await c.unroute(/\/api\/store\/changes/);
  await c.locator('#store-notice [data-action="dismiss"]').click().catch(() => {});
  console.log(`PASS ${mode}: a feed reset whose re-sync fails once is asked again until it succeeds (the change made while the store was away is reported); retryAfter is honoured`);

  // ---- R6. A save cancelled or cut off after it was sent: "may not have been saved", then the store is asked ---------------------
  await c.locator('#doc-tabs .doc-tab').nth(1).click(); // Motor mount
  await idle(c);
  await edit(c, 'Sent, then cancelled');
  let committed = false;
  await c.route(projectPath, async (route) => {
    if (!isPut(route)) { await route.continue(); return; }
    // The store receives the whole body and keeps it; its answer never reaches the page.
    await route.fetch().catch(() => null);
    committed = true;
  });
  await save(c);
  await waitFor(() => committed, 'the store has the save');
  await c.locator('#store-activity-cancel').click();
  // Each in the one place the rules give it (docs/MESSAGES.md): the doubt is a failure (the canvas notice, never the status line),
  // and the store's answer is information (the status line only), which ends the doubt: once it is there, the doubt shows nowhere.
  const doubtText = /The save of "Motor mount" was stopped after it was sent: it may not have been saved/;
  const reachedText = /The save of "Motor mount" had reached the store · save 4/;
  assert.doesNotMatch(await statusText(c), doubtText);
  await onlyIn(c, '#status', reachedText);
  await nowhere(c, doubtText, { timeout: 10000 });
  await waitState(c, SAVED, 'linked to the save the store kept');
  // Again, but the store's answer arrives while another tab is shown: the confirmed save clears Motor mount's doubt all the same,
  // so it is not there when its tab is shown again.
  await edit(c, 'Sent, then cancelled again');
  committed = false;
  const savesPath = /\/api\/store\/projects\/[a-z0-9]{16,32}\/saves$/;
  let savesAsked = false;
  let answer;
  const answered = new Promise((resolve) => { answer = resolve; });
  await c.route(savesPath, async (route) => { savesAsked = true; await answered; await route.continue(); });
  await save(c);
  await waitFor(() => committed, 'the store has the second save');
  await c.locator('#store-activity-cancel').click();
  await onlyIn(c, '#canvas-notice', doubtText, { timeout: 10000 });
  await waitFor(() => savesAsked, 'the store is asked about it');
  await c.locator('#doc-tabs .doc-tab').nth(0).click();
  await c.waitForFunction(() => document.querySelector('#doc-tabs .doc-tab')?.getAttribute('aria-selected') === 'true', null, { timeout: 30000 });
  await nowhere(c, doubtText, { timeout: 10000 }); // said over its own tab, where it happened; the tab switched to starts without it
  answer();
  // The store's answer arrives while tab 0 is shown: Motor mount's tab loses its unsaved mark there.
  await c.waitForFunction(() => document.querySelectorAll('#doc-tabs .doc-tab-name')[1]?.textContent === 'Motor mount', null, { timeout: 30000 });
  await c.unroute(savesPath);
  await c.locator('#doc-tabs .doc-tab').nth(1).click(); // Motor mount
  await idle(c);
  await nowhere(c, doubtText, { timeout: 5000 });
  await waitState(c, SAVED, 'linked to the second save the store kept');
  await c.unroute(projectPath);
  await save(c);
  await waitStatus(c, /"Motor mount" is saved · save 5/);
  console.log(`PASS ${mode}: a save cancelled after it was sent says it may not have been saved, asks the store, and links the tab to the save it kept`);

  // ---- R7. A bare 404 from something in front of the store does not unlink the tab ------------------------------------------------
  await edit(c, 'After a proxy 404');
  await c.route(projectPath, async (route) => { if (isPut(route)) await route.fulfill({ status: 404, contentType: 'text/html', body: '<html><body>Not Found</body></html>' }); else await route.continue(); });
  await save(c);
  await waitCanvasNotice(c, /Could not save "Motor mount": the project store did not answer properly/);
  await c.unroute(projectPath);
  await waitFor(async () => { if (await c.locator('#store-unreachable-dialog').isVisible()) await c.keyboard.press('Escape'); await save(c); return c.waitForFunction(() => /Saved "Motor mount" · save 6/.test(document.querySelector('#status').textContent), null, { timeout: 4000 }).then(() => true, () => false); }, 'the tab is still linked: the next save goes to Motor mount', 60000);
  assert.equal(await c.locator('#project-dialog').isVisible(), false, 'no name asked: still linked');
  console.log(`PASS ${mode}: a bare 404 answer is "did not answer properly", not "the project is gone": the tab stays linked`);

  // ---- R8. Cancelling an export into the store cancels: nothing is written to a file instead ------------------------------------
  await c.route(/\/api\/store\/projects\/[a-z0-9]+\/exports\//, async (route) => { await delay(4000); await route.continue().catch(() => {}); });
  let downloaded = false;
  c.on('download', () => { downloaded = true; });
  await menu(c, '#file-export-stl');
  await c.locator('#stl-export-dialog').waitFor({ state: 'visible' });
  await c.locator('#stl-export-quality').selectOption('draft');
  await c.locator('#stl-export-ok').click();
  await c.locator('#store-activity[data-kind="export"]').waitFor({ timeout: 120000 });
  await c.locator('#store-activity-cancel').click();
  await waitStatus(c, /STL export cancelled · nothing was saved into the store or to a file/);
  await delay(1500);
  assert.equal(downloaded, false, 'no file was saved instead');
  await c.unroute(/\/api\/store\/projects\/[a-z0-9]+\/exports\//);
  console.log(`PASS ${mode}: Cancel on an export into the store cancels; nothing is saved to a file instead`);

  // ---- R9. Ctrl+R while a save is on its way: the save the store kept is this tab's own, not a conflict -----------------------------
  await edit(c, 'Reloaded mid-save');
  committed = false;
  await c.route(projectPath, async (route) => {
    if (!isPut(route)) { await route.continue(); return; }
    await route.fetch().catch(() => null);
    committed = true; // its answer is never given: the page reloads first
  });
  await save(c);
  await waitFor(() => committed, 'the store has the save');
  const reloaded = c.waitForEvent('load', { timeout: 60000 }); // the new page
  await c.locator('#viewport').focus();
  await c.keyboard.press('Control+r');
  await reloaded;
  await c.waitForFunction(() => ['restored', 'offered', 'store-waiting'].includes(document.querySelector('#status')?.dataset.reload), null, { timeout: 180000 });
  await c.unroute(projectPath);
  await waitTabs(c, ['Gearbox cover*', 'Motor mount', 'Scan bracket'], 'Motor mount came back saved: its save had reached the store');
  await showTab(c, 'Motor mount');
  await waitState(c, SAVED, 'linked to the save it sent before the reload');
  await save(c);
  await waitStatus(c, /"Motor mount" is saved · save 7/);
  assert.equal(await c.locator('#store-conflict-dialog').isVisible(), false, 'no conflict with its own save');
  assert.equal((await projectsByName())['Motor mount'].save, 7);
  console.log(`PASS ${mode}: Ctrl+R during a save: the tab comes back linked to the save the store kept, with no conflict with itself`);

  // ---- R10. A reload while the store is down; then the store comes back ----------------------------------------------------------
  const before = Object.keys(await projectsByName()).length;
  await showTab(c, 'Motor mount');
  await edit(c, 'Unsaved over the outage');
  await waitState(c, 'unsaved', 'Motor mount has unsaved work');
  await app.stopStore();
  const reloadedAgain = c.waitForEvent('load', { timeout: 60000 }); // the new page
  await c.locator('#viewport').focus();
  await c.keyboard.press('Control+r');
  await reloadedAgain;
  await c.waitForFunction(() => ['store-waiting', 'offered', 'restored'].includes(document.querySelector('#status')?.dataset.reload), null, { timeout: 180000 });
  assert.equal(await c.evaluate(() => document.documentElement.dataset.store), 'expected', 'store-expected mode');
  assert.equal(await c.evaluate(() => document.querySelector('#status').dataset.reload), 'store-waiting', 'clean tabs wait for the store');
  await waitTabs(c, ['Gearbox cover*', 'Motor mount*', 'Scan bracket'], 'every tab back, named');
  await showTab(c, 'Scan bracket');
  await waitState(c, 'waiting', 'a clean tab says it could not be loaded yet');
  assert.match(await c.locator('#doc-save-state').textContent(), /^Not loaded yet · the store is unreachable/);
  await c.screenshot({ path: join(evidence, `store-waiting-${mode}.png`) });
  await showTab(c, 'Motor mount');
  await waitState(c, 'unreachable', 'the unsaved tab: store unreachable, work kept');
  assert.equal((await features(c)).at(-1).name, 'Unsaved over the outage');
  // Ctrl+O and Ctrl+S say the store cannot be reached and offer the file ways; nothing falls through to a file by itself.
  await openMenu(c);
  assert.equal(await c.locator('#file-open-file').isVisible(), true, 'the store\'s File menu, as with a store');
  await c.keyboard.press('Escape');
  await c.locator('#viewport').focus();
  await c.keyboard.press('Control+o');
  await c.locator('#store-unreachable-dialog').waitFor({ state: 'visible' });
  assert.equal(await c.locator('#store-unreachable-dialog h2').innerText(), 'The project store cannot be reached');
  assert.equal(await c.locator('#store-unreachable-dialog [data-choice="file"]').innerText(), 'Open from File…');
  await onlyIn(c, '#store-unreachable-dialog', /project store cannot be reached/i, { timeout: 5000 });
  await c.keyboard.press('Escape');
  await save(c);
  await c.locator('#store-unreachable-dialog').waitFor({ state: 'visible' });
  assert.equal(await c.locator('#store-unreachable-dialog h2').innerText(), '"Motor mount" cannot be saved to the store right now');
  await c.keyboard.press('Escape');
  await app.startStoreAgain();
  // The clean tab loads by itself; the unsaved one is still linked: its save goes to Motor mount.
  await c.waitForFunction(() => document.querySelector('#status')?.dataset.reload === 'restored', null, { timeout: 120000 });
  await showTab(c, 'Scan bracket');
  await idle(c);
  await waitState(c, ['saved', 'backup-pending', 'newer'], 'the clean tab loaded once the store was back', 60000);
  assert.ok((await features(c)).length > 0, 'its save is loaded');
  await showTab(c, 'Motor mount');
  await waitState(c, 'unsaved', 'no longer "unreachable"', 60000);
  await save(c);
  await waitStatus(c, /Saved "Motor mount" · save 8/);
  assert.equal(await c.locator('#project-dialog').isVisible(), false, 'no name asked: still linked');
  assert.equal(Object.keys(await projectsByName()).length, before, 'no duplicate project');
  console.log(`PASS ${mode}: a reload while the store is down keeps every tab's project (clean tabs wait and load when it is back, unsaved ones stay linked), Ctrl+S / Ctrl+O offer the file ways, and no duplicate project is made`);

  // ---- R11. Recover after a crash: the recovered tab is linked to its project and keeps its draft session ----------------------------
  const { context: crashContext, page: crashed } = await open('Crash PC', 'Crash PC');
  await panel(crashed);
  await selectRow(crashed, 'Spacer');
  await detailButton(crashed, 'open').click();
  await idle(crashed, 2);
  await edit(crashed, 'Before the crash');
  const spacer = (await projectsByName()).Spacer;
  const lost = await waitFor(async () => (await api(`projects/${spacer.id}/drafts`)).drafts.find((item) => item.machine === 'Crash PC'), 'the crashed computer\'s draft reached the store', 90000);
  await crashed.waitForFunction(() => document.querySelector('#status')?.dataset.recovery === 'kept', null, { timeout: 30000 });
  await crashed.close({ runBeforeUnload: false });
  const recoveredPage = await crashContext.newPage();
  await recoveredPage.goto(new URL('/', c.url()).href);
  await recoveredPage.waitForSelector('#status[data-state="ready"]', { timeout: 180000 });
  await recoveredPage.locator('#doc-banner').waitFor({ state: 'visible', timeout: 60000 });
  assert.match(await recoveredPage.locator('#doc-banner .recovery-text').innerText(), /"Spacer"/);
  await recoveredPage.locator('#doc-banner [data-recovery="recover"]').click();
  await idle(recoveredPage, 2);
  await waitState(recoveredPage, 'unsaved', 'the recovered work is unsaved', 60000);
  await recoveredPage.waitForFunction(() => document.querySelector('#doc-save-state').textContent === 'Unsaved changes', null, { timeout: 30000 })
    .catch(async () => { throw new Error(`the recovered tab is not linked to its project: ${await recoveredPage.locator('#doc-save-state').textContent()}`); });
  await save(recoveredPage);
  await waitStatus(recoveredPage, /Saved "Spacer" · save 2/);
  assert.equal(await recoveredPage.locator('#project-dialog').isVisible(), false, 'no name asked: it is the same project');
  assert.equal(Object.keys(await projectsByName()).length, before, 'no second project');
  await waitFor(async () => !(await api(`projects/${spacer.id}/drafts`)).drafts.some((item) => item.session === lost.session), 'the save removed the crashed session\'s draft');
  await crashContext.close();
  console.log(`PASS ${mode}: Recover after a crash links the work to its store project again and keeps its draft session: the next save goes to the same project and removes the draft`);

  // ---- R12. Unsaved work from a computer that edited an older save: listed under the project, never offered; open as a copy; discard --
  const { context: laptopContext, page: laptop } = await open('Laptop 2', 'Laptop');
  await panel(laptop);
  await selectRow(laptop, 'Gearbox cover');
  await detailButton(laptop, 'open').click();
  await idle(laptop);
  const gearboxSave = (await projectsByName())['Gearbox cover'].save;
  await edit(laptop, 'Laptop draft on the old save');
  const old = await waitFor(async () => (await api(`projects/${gearbox.id}/drafts`)).drafts.find((item) => item.machine === 'Laptop' && item.baseSave === gearboxSave), 'the Laptop draft', 90000);
  await laptopContext.close(); // the Laptop is gone; its draft stays in the store
  // Workshop PC saves Gearbox cover later.
  await showTab(c, 'Gearbox cover');
  await save(c);
  await c.locator('#store-conflict-dialog').waitFor({ state: 'visible', timeout: 30000 }).then(() => c.locator('#store-conflict-dialog [data-choice="force"]').click(), () => {});
  await waitStatus(c, new RegExp(`Saved "Gearbox cover" · save ${gearboxSave + 1}`));
  // Opening it on another page offers nothing; the panel lists the Laptop's work under the project, saying it is not offered.
  const { context: deskContext, page: desk } = await open('Desk 2', 'Desk PC');
  await panel(desk);
  await selectRow(desk, 'Gearbox cover');
  await desk.locator('.projects-drafts li').first().waitFor({ timeout: 30000 });
  const line = await desk.locator(`.projects-drafts li[data-session="${old.session}"]`).innerText();
  assert.match(line, new RegExp(`Unsaved work from Laptop, .*, based on save ${gearboxSave} · save ${gearboxSave + 1} is newer, so it is not offered: open it as a copy to look at it`));
  await desk.screenshot({ path: join(evidence, `older-draft-${mode}.png`) });
  await detailButton(desk, 'open').click();
  await waitState(desk, SAVED, 'the latest save opened');
  await idle(desk, 1);
  assert.equal(await desk.locator('#store-draft-dialog').isVisible(), false, 'not offered in place of the newer save');
  assert.equal((await features(desk)).at(-1).name, 'Edited while it loaded', 'the latest save opened');
  // Open as a copy: an unbound tab named for the project, the machine and the save.
  await panel(desk);
  await selectRow(desk, 'Gearbox cover');
  await desk.locator(`.projects-drafts li[data-session="${old.session}"] [data-action="open-draft-copy"]`).click();
  await waitTabs(desk, ['Gearbox cover', `Gearbox cover (unsaved work, Laptop, save ${gearboxSave})`], 'the draft as a copy');
  await waitState(desk, 'unbound', 'the copy opened');
  await idle(desk, 1);
  assert.equal((await features(desk)).at(-1).name, 'Laptop draft on the old save');
  await waitState(desk, 'unbound', 'a copy is not linked to the project');
  // Discard: asked first, naming the computer and the time; Cancel has the focus and Enter cancels.
  await panel(desk);
  await selectRow(desk, 'Gearbox cover');
  await desk.locator(`.projects-drafts li[data-session="${old.session}"] [data-action="discard-project-draft"]`).click();
  await desk.locator('#store-confirm-dialog').waitFor({ state: 'visible' });
  assert.match(await desk.locator('#store-confirm-dialog').innerText(), /The unsaved work from Laptop, kept .*, based on save \d+, is removed from the store\. It was never saved, so it cannot be brought back\./);
  assert.equal(await desk.evaluate(() => document.activeElement?.dataset.choice), 'cancel', 'Cancel has the focus');
  await desk.keyboard.press('Enter');
  await desk.locator('#store-confirm-dialog').waitFor({ state: 'hidden' });
  assert.ok((await api(`projects/${gearbox.id}/drafts`)).drafts.some((item) => item.session === old.session), 'Enter cancelled: still there');
  await desk.locator(`.projects-drafts li[data-session="${old.session}"] [data-action="discard-project-draft"]`).click();
  await confirmDialog(desk, /from Laptop/);
  await waitFor(async () => !(await api(`projects/${gearbox.id}/drafts`)).drafts.some((item) => item.session === old.session), 'discarded');
  await closePanel(desk);
  await deskContext.close();
  console.log(`PASS ${mode}: unsaved work edited from an older save than a later save elsewhere is never offered, but is listed under its project to open as a copy or discard (after asking, Cancel the default)`);

  // ---- R13. The draft offer's Discard asks first too ---------------------------------------------------------------------------
  const { context: otherContext, page: other } = await open('Laptop 3', 'Laptop');
  await panel(other);
  await selectRow(other, 'Motor mount');
  await detailButton(other, 'open').click();
  await idle(other);
  await edit(other, 'Newer work on the latest save');
  const fresh = await waitFor(async () => (await api(`projects/${motor.id}/drafts`)).drafts.find((item) => item.machine === 'Laptop'), 'the Laptop draft on the latest save', 90000);
  await otherContext.close();
  const { context: thirdContext, page: third } = await open('Desk 3', 'Desk PC');
  await panel(third);
  await selectRow(third, 'Motor mount');
  await detailButton(third, 'open').click();
  await third.locator('#store-draft-dialog').waitFor({ state: 'visible' });
  assert.equal(await third.locator('#store-draft-dialog h2').innerText(), 'Unsaved work of "Motor mount" found');
  await third.screenshot({ path: join(evidence, `draft-offer-${mode}.png`) });
  await third.locator('#store-draft-dialog [data-choice="discard"]').click();
  await third.locator('#store-confirm-dialog').waitFor({ state: 'visible' });
  assert.match(await third.locator('#store-confirm-dialog').innerText(), /from Laptop, kept /);
  await third.locator('#store-confirm-dialog [data-choice="cancel"]').click();
  await third.locator('#store-draft-dialog').waitFor({ state: 'visible' }); // back to the question
  await third.locator('#store-draft-dialog [data-choice="save"]').click();
  await idle(third);
  assert.ok((await api(`projects/${motor.id}/drafts`)).drafts.some((item) => item.session === fresh.session), 'not discarded');
  await thirdContext.close();
  console.log(`PASS ${mode}: discarding unsaved work from the open offer asks first, naming the computer and time`);

  // ---- R14. A worker that never answers: Cancel works while preparing; the save is then done on the page ---------------------------
  const { page: silent } = await open('Silent PC', 'Workshop PC', { init: () => { window.__foundryStoreTest = { offloadTimeout: 4000, silentWorker: true }; } });
  await addBox(silent, [0, 0], [10, 10], 1);
  await save(silent);
  await nameDialog(silent, 'Silent worker');
  await silent.waitForFunction(() => /preparing/.test(document.querySelector('#store-activity')?.textContent ?? ''), null, { timeout: 30000 });
  const cancelled = Date.now();
  await silent.locator('#store-activity-cancel').click();
  await waitStatus(silent, /Save of "Silent worker" stopped · nothing was saved/, 3000);
  await onlyIn(silent, '#status', /Save of "Silent worker" stopped · nothing was saved/, { timeout: 3000 });
  assert.ok(Date.now() - cancelled < 3000, 'Cancel works at once while preparing');
  await waitState(silent, 'unsaved', 'not saving any more');
  await save(silent);
  await nameDialog(silent, 'Silent worker');
  await waitStatus(silent, /Saved "Silent worker" to the store · save 1/, 60000);
  // Saving is released: drafts go again.
  await edit(silent, 'After the silent worker');
  const silentId = (await projectsByName())['Silent worker'].id;
  await waitFor(async () => (await api(`projects/${silentId}/drafts`)).drafts.length > 0, 'a draft after the worker failed', 90000);
  console.log(`PASS ${mode}: with a worker that never answers, Cancel stops a save at once while it is prepared, and the next save is done on the page after the timeout`);
}
