import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readZip } from '../src/zip.js';
import { parseProject } from '../src/project.js';
import { startToEdit } from './box-tool-browser.js';

import { armFileChooser } from './file-chooser.js';
// Local projects and 3MF / STL export through the real UI: File menu, shortcuts, name dialog, dirty marker, downloads, open with a
// file chooser, rejection of bad files, export quality and the check before an export is written, and the File System Access path
// (replaced by an in-memory fake so it can be driven headlessly).
const status = (page) => page.locator('#status');
const dataset = (page, name) => status(page).getAttribute(`data-${name}`);
const features = async (page) => JSON.parse((await dataset(page, 'features')) || '[]');
// The shown document's tab (document tabs: Open and New open their own tabs).
const tab = (page) => page.locator('#doc-tabs .doc-tab[aria-selected="true"]');
const tabNames = (page) => page.evaluate(() => [...document.querySelectorAll('#doc-tabs .doc-tab')].map((item) => item.textContent.trim()));
const tabText = async (page) => (await tab(page).innerText()).trim();
// The tab is repainted from async continuations (dialogs, saves), so wait for it instead of reading it once.
const expectTab = async (page, expected, message) => {
  try { await page.waitForFunction((text) => document.querySelector('#doc-tabs .doc-tab[aria-selected="true"]')?.textContent.trim() === text, expected, { timeout: 10000 }); }
  catch { assert.equal(await tabText(page), expected, message); }
};
const settled = (page, count) => page.waitForFunction((expected) => {
  const s = document.querySelector('#status');
  return s.dataset.state !== 'working' && s.dataset.state !== 'loading' && s.dataset.tool === 'idle' && JSON.parse(s.dataset.features || '[]').length === expected;
}, count, { timeout: 30000 });
// `plane: 'XZ'` picks the plane from the Browser tree, which still works after the view has been re-fitted over existing bodies.
const addBox = async (page, a, b, expected, plane = 'XY') => {
  await startToEdit(page, { a, b, plane });
  await page.waitForSelector('#status[data-state="ready"]', { timeout: 30000 });
  await page.locator('#box-ok').click();
  await settled(page, expected);
};
const openMenu = async (page) => { await page.locator('#file-menu-button').click(); await page.locator('#file-menu').waitFor({ state: 'visible' }); };
const choose = async (page, id) => { await openMenu(page); await page.locator(id).click(); };
const statusText = async (page) => (await status(page).innerText()).trim();
const noticeText = async (page) => ((await page.locator('#canvas-notice').isVisible()) ? (await page.locator('#canvas-notice .canvas-notice-text').innerText()).trim() : '');
const QUALITY_TEXTS = ['Fine (0.01 mm chord, 0.1 rad)', 'Standard (0.05 mm chord, 0.15 rad)', 'Draft, same as screen (0.1 mm chord, 0.2 rad)'];
const checkOpen = (page) => page.evaluate(() => document.querySelector('#export-check-dialog')?.open === true);
const checkText = (page, kind) => page.locator(`#export-check-dialog [data-check="${kind}"]`).innerText();
const waitStatus = (page, pattern) => page.waitForFunction((source) => new RegExp(source).test(document.querySelector('#status').textContent), pattern.source, { timeout: 30000 });

export const withoutPickers = () => { delete window.showSaveFilePicker; delete window.showOpenFilePicker; };

export async function exerciseProjectFiles(page) {
  const directory = await mkdtemp(join(tmpdir(), 'foundry-project-'));
  const download = async (action, name) => {
    const [file] = await Promise.all([page.waitForEvent('download'), action()]);
    const path = join(directory, name);
    await file.saveAs(path);
    return { path, suggested: file.suggestedFilename() };
  };

  // ---- 1. An empty workspace: clean, unnamed, nothing to export ---------------------------------------------------------------------
  await expectTab(page, 'Untitled');
  assert.equal(await dataset(page, 'project-dirty'), 'false');
  await openMenu(page);
  assert.equal(await page.locator('#file-export-3mf').isDisabled(), true, 'nothing to export in an empty workspace');
  assert.match(await page.locator('#file-export-3mf').getAttribute('title'), /nothing to export/i);
  assert.equal(await page.locator('#file-menu').getAttribute('role'), 'menu');
  await page.keyboard.press('Escape');
  await page.locator('#file-menu').waitFor({ state: 'hidden' });

  // ---- 2. Editing marks the project unsaved ------------------------------------------------------------------------------------------
  await addBox(page, [0, 0], [30, 20], 1);
  await expectTab(page, 'Untitled*');
  assert.equal(await dataset(page, 'project-dirty'), 'true');
  await addBox(page, [40, 0], [60, 15], 2);
  const volume = Number(await dataset(page, 'volume'));
  assert.ok(volume > 0);

  // ---- 3. First Save asks for a name (no file picker here), downloads a .foundry.json, and clears the marker -------------------------
  await choose(page, '#file-save');
  await page.locator('#project-dialog').waitFor({ state: 'visible' });
  await page.locator('#project-dialog-name').fill('Test / Bracket');
  const saved = await download(() => page.locator('#project-dialog-ok').click(), 'first.json');
  assert.equal(saved.suggested, 'Test - Bracket.foundry.json');
  const project = parseProject(await readFile(saved.path, 'utf8'));
  assert.equal(project.name, 'Test / Bracket');
  assert.equal(project.features.length, 2);
  assert.deepEqual(project.features.map((f) => f.type), ['box', 'box']);
  await expectTab(page, 'Test / Bracket');
  assert.equal(await dataset(page, 'project-dirty'), 'false');
  assert.match(await statusText(page), /Saved "Test - Bracket\.foundry\.json"/);
  assert.equal(await page.title(), 'Test / Bracket — Idea Foundry 3.0');

  // ---- 4. Undo back to the saved state is clean again; a further edit is dirty ------------------------------------------------------
  await addBox(page, [0, 40], [20, 55], 3);
  await expectTab(page, 'Test / Bracket*');
  await page.locator('#undo').click();
  await settled(page, 2);
  await expectTab(page, 'Test / Bracket');
  await page.locator('#redo').click();
  await settled(page, 3);
  await expectTab(page, 'Test / Bracket*');

  // ---- 5. Ctrl+S saves again without asking (the name is known) -------------------------------------------------------------------
  const second = await download(() => page.keyboard.press('Control+s'), 'second.json');
  assert.equal(second.suggested, 'Test - Bracket.foundry.json');
  assert.equal(parseProject(await readFile(second.path, 'utf8')).features.length, 3);
  await expectTab(page, 'Test / Bracket');
  assert.equal(await page.locator('#project-dialog').isVisible(), false);

  // ---- 6. Export 3MF: a quality dialog (Fine by default, the numbers shown), then a real package with every body ----------------
  // A clean model goes straight from the options to the file: no further dialog. While the model is meshed the status says so.
  await page.evaluate(() => {
    const line = document.querySelector('#status');
    window.__statusLog = [];
    new MutationObserver(() => window.__statusLog.push(`${line.dataset.state}|${line.textContent}`)).observe(line, { attributes: true, childList: true, characterData: true, subtree: true });
  });
  const threeMF = await download(async () => {
    await choose(page, '#file-export-3mf');
    await page.locator('#threemf-export-dialog').waitFor({ state: 'visible' });
    assert.equal(await page.locator('#threemf-export-quality').inputValue(), 'fine', 'Fine is the default quality');
    assert.deepEqual(await page.locator('#threemf-export-quality option').allTextContents(), QUALITY_TEXTS, 'the tolerances are shown, not only the names');
    await page.locator('#threemf-export-ok').click();
  }, 'model.3mf');
  assert.equal(await checkOpen(page), false, 'a clean model needs no check before saving');
  assert.equal(threeMF.suggested, 'Test - Bracket.3mf');
  const files = await readZip(await readFile(threeMF.path));
  assert.deepEqual([...files.keys()], ['[Content_Types].xml', '_rels/.rels', '3D/3dmodel.model']);
  const xml = new TextDecoder().decode(files.get('3D/3dmodel.model'));
  assert.match(xml, /unit="millimeter"/);
  assert.equal((xml.match(/<object /g) ?? []).length, 3);
  assert.equal((xml.match(/<item /g) ?? []).length, 3);
  assert.match(xml, /<metadata name="Title">Test \/ Bracket<\/metadata>/);
  assert.match(await statusText(page), /Exported Test - Bracket\.3mf: 3 bodies, 36 triangles, millimetres · Fine \(0\.01 mm chord, 0\.1 rad\) mesh/);
  assert.ok((await page.evaluate(() => window.__statusLog)).some((entry) => /^working\|Exporting 3MF · meshing the model at Fine/.test(entry)), 'the export shows that it is working');
  await expectTab(page, 'Test / Bracket', 'exporting does not dirty the project');

  // the export is the whole model even with the marker rolled back, and the check before saving says so
  await page.locator('.timeline-marker').focus();
  await page.keyboard.press('Home');
  await page.keyboard.press('ArrowRight');
  await page.waitForFunction(() => document.querySelector('#status').dataset.timelinePosition === '1', null, { timeout: 15000 });
  const rolledBack = await download(async () => {
    await choose(page, '#file-export-3mf');
    await page.locator('#threemf-export-ok').click();
    await page.locator('#export-check-dialog').waitFor({ state: 'visible' });
    assert.match(await checkText(page, 'rolled-back'), /step 1 of 3[\s\S]*complete model, all 3 steps, not the rolled-back state/);
    assert.equal(await page.locator('#export-check-dialog section').count(), 1, 'only what applies is listed');
    assert.equal(await page.locator('#export-check-dialog').getAttribute('data-default'), 'export');
    await page.locator('#export-check-ok').click();
  }, 'rolled.3mf');
  const rolledXml = new TextDecoder().decode((await readZip(await readFile(rolledBack.path))).get('3D/3dmodel.model'));
  assert.equal((rolledXml.match(/<object /g) ?? []).length, 3, 'all three bodies, not just the one before the marker');
  assert.equal(await dataset(page, 'timeline-position'), '1', 'the marker stays where it was');
  await expectTab(page, 'Test / Bracket', 'moving the marker is not an edit');
  await page.locator('.timeline-marker').focus();
  await page.keyboard.press('End');
  await page.waitForFunction(() => document.querySelector('#status').dataset.timelinePosition === '3', null, { timeout: 15000 });

  // ---- 6b. STL: the same qualities; the quality and the unit are remembered (in localStorage) for both export dialogs ----------
  await choose(page, '#file-export-stl');
  await page.locator('#stl-export-dialog').waitFor({ state: 'visible' });
  assert.equal(await page.locator('#stl-export-quality').inputValue(), 'fine');
  assert.deepEqual(await page.locator('#stl-export-quality option').allTextContents(), QUALITY_TEXTS);
  assert.equal(await page.locator('#stl-export-units').inputValue(), 'mm');
  await page.locator('#stl-export-model').check();
  await page.locator('#stl-export-quality').selectOption('standard');
  await page.locator('#stl-export-units').selectOption('in');
  const stl = await download(() => page.locator('#stl-export-ok').click(), 'model.stl');
  assert.equal(await checkOpen(page), false);
  assert.equal(stl.suggested, 'Test - Bracket.stl');
  assert.equal((await readFile(stl.path)).byteLength, 84 + 36 * 50, 'three boxes, twelve triangles each');
  assert.match(await statusText(page), /3 bodies, 36 triangles, binary STL, inches · Standard \(0\.05 mm chord, 0\.15 rad\) mesh/);
  assert.deepEqual(JSON.parse(await page.evaluate(() => localStorage.getItem('idea-foundry.export-preferences'))), { version: 1, quality: 'standard', stlUnits: 'in' });
  await choose(page, '#file-export-stl');
  await page.locator('#stl-export-dialog').waitFor({ state: 'visible' });
  assert.equal(await page.locator('#stl-export-quality').inputValue(), 'standard', 'the last quality is remembered');
  assert.equal(await page.locator('#stl-export-units').inputValue(), 'in', 'the last unit is remembered');
  await page.keyboard.press('Escape');
  await page.locator('#stl-export-dialog').waitFor({ state: 'hidden' });
  await choose(page, '#file-export-3mf');
  await page.locator('#threemf-export-dialog').waitFor({ state: 'visible' });
  assert.equal(await page.locator('#threemf-export-quality').inputValue(), 'standard', 'one remembered quality for both formats');
  await page.locator('#threemf-export-quality').selectOption('fine');

  // ---- 6c. A hidden body: a whole-model export asks, and can leave hidden bodies out; Esc cancels and writes nothing ----------
  await page.keyboard.press('Escape');
  await page.locator('#threemf-export-dialog').waitFor({ state: 'hidden' });
  await waitStatus(page, /3MF export cancelled/);
  await page.locator('button[aria-label="Body2 visibility"]').click();
  await page.waitForFunction(() => (JSON.parse(document.querySelector('#status').dataset.assembly || '{}').hiddenBodies ?? []).length === 1, null, { timeout: 15000 });
  const visibleOnly = await download(async () => {
    await choose(page, '#file-export-3mf');
    await page.locator('#threemf-export-ok').click();
    await page.locator('#export-check-dialog').waitFor({ state: 'visible' });
    assert.match(await checkText(page, 'hidden'), /1 hidden body in the model/);
    assert.equal(await page.locator('#export-check-all').isChecked(), true, 'all bodies is the default');
    await page.locator('#export-check-visible').check();
    await page.locator('#export-check-ok').click();
  }, 'visible.3mf');
  const visibleXml = new TextDecoder().decode((await readZip(await readFile(visibleOnly.path))).get('3D/3dmodel.model'));
  assert.equal((visibleXml.match(/<object /g) ?? []).length, 2, 'the hidden body is left out');
  assert.match(await statusText(page), /2 bodies, 24 triangles, millimetres · Standard \(0\.05 mm chord, 0\.15 rad\) mesh · visible bodies only/);
  let stray = 0;
  const countDownload = () => { stray++; };
  page.on('download', countDownload);
  await choose(page, '#file-export-stl');
  await page.locator('#stl-export-model').check();
  await page.locator('#stl-export-ok').click();
  await page.locator('#export-check-dialog').waitFor({ state: 'visible' });
  await page.keyboard.press('Escape');
  await page.locator('#export-check-dialog').waitFor({ state: 'hidden' });
  await waitStatus(page, /STL export cancelled\. Nothing was written/);
  await page.waitForTimeout(500);
  page.off('download', countDownload);
  assert.equal(stray, 0, 'Esc at the check writes no file');
  await page.locator('#undo').click();
  await page.waitForFunction(() => !(JSON.parse(document.querySelector('#status').dataset.assembly || '{}').hiddenBodies ?? []).length, null, { timeout: 15000 });
  await expectTab(page, 'Test / Bracket');

  // ---- 7. Open: the saved project opens in a new tab; the document that was shown stays open, unsaved, in its own -------------
  // (A rename alone is an unsaved change: the name is stored in the file.)
  await tab(page).dblclick();
  await page.locator('#project-dialog-name').fill('Test / Bracket 2');
  await page.locator('#project-dialog-ok').click();
  await page.locator('#project-dialog').waitFor({ state: 'hidden' });
  await expectTab(page, 'Test / Bracket 2*', await statusText(page));
  await armFileChooser(page);
  const chooser2 = page.waitForEvent('filechooser');
  await page.keyboard.press('Control+o');
  await (await chooser2).setFiles(saved.path);
  await settled(page, 2);
  await expectTab(page, 'Test / Bracket');
  assert.deepEqual(await tabNames(page), ['Test / Bracket 2*', 'Test / Bracket'], 'the renamed document keeps its tab, with its unsaved mark');
  assert.equal(await dataset(page, 'project-dirty'), 'false');
  assert.equal(Number(await dataset(page, 'volume')), volume, 'the reopened model is the saved one');
  assert.match(await statusText(page), /Opened "Test \/ Bracket" · 2 steps/);
  assert.equal(await page.locator('#undo').isDisabled(), true, 'Undo history starts fresh');
  assert.deepEqual((await features(page)).map((f) => f.id), ['f1', 'f2']);
  await addBox(page, [0, 0], [20, 15], 3, 'XZ');
  assert.deepEqual((await features(page)).map((f) => f.id), ['f1', 'f2', 'f3'], 'new steps continue the id sequence');

  // ---- 8. Bad files are refused with a message and change nothing ---------------------------------------------------------------------
  for (const [name, text, message] of [
    ['notjson.json', '{oops', /not valid JSON/],
    ['other.json', JSON.stringify({ hello: 'world' }), /not an Idea Foundry project/],
    ['newer.json', JSON.stringify({ format: 'idea-foundry-project', version: 99, document: { features: [] } }), /newer Idea Foundry/],
    ['broken.json', JSON.stringify({ format: 'idea-foundry-project', version: 1, document: { features: [{ id: 'f1', type: 'box', operation: 'new', placement: { origin: 'XY' }, u: 0, v: 0, length: 'long', width: 1, height: 1 }] } }), /Step 1 \(box\)/],
  ]) {
    const path = join(directory, name);
    await writeFile(path, text);
    await armFileChooser(page);
    const chooser = page.waitForEvent('filechooser');
    await choose(page, '#file-open');
    await (await chooser).setFiles(path);
    await page.waitForFunction((file) => document.querySelector('#status').dataset.state === 'error' && document.querySelector('#canvas-notice').textContent.includes(`Could not open ${file}`), name, { timeout: 10000 });
    // A failed open is the canvas notice (docs/MESSAGES.md), not the status line.
    assert.match(await noticeText(page), message);
    assert.match(await noticeText(page), new RegExp(`Could not open ${name.replace('.', '\\.')}`));
    assert.doesNotMatch(await statusText(page), /Could not open/);
    assert.equal((await features(page)).length, 3, `${name}: the document is untouched`);
    await expectTab(page, 'Test / Bracket*');
  }

  // ---- 8b. A step that fails to rebuild: the export asks first, Enter and Cancel write nothing, Export anyway says what is missing
  const failing = join(directory, 'failing.json');
  await writeFile(failing, JSON.stringify({ format: 'idea-foundry-project', version: 1, name: 'Failing', document: { features: [
    { id: 'f1', type: 'box', operation: 'cut', placement: { origin: 'XY' }, u: 0, v: 0, length: 10, width: 10, height: 10 },
    { id: 'f2', type: 'box', operation: 'new', placement: { origin: 'XY' }, u: 20, v: 0, length: 10, width: 10, height: 10 },
  ] } }));
  await armFileChooser(page);
  const chooser3 = page.waitForEvent('filechooser');
  await choose(page, '#file-open');
  await (await chooser3).setFiles(failing);
  await settled(page, 2);
  await expectTab(page, 'Failing');
  assert.equal(JSON.parse(await dataset(page, 'feature-states'))[0].status, 'error');
  let written = 0;
  const countWritten = () => { written++; };
  page.on('download', countWritten);
  const openCheck = async () => {
    await choose(page, '#file-export-stl');
    await page.locator('#stl-export-dialog').waitFor({ state: 'visible' });
    await page.locator('#stl-export-ok').click();
    await page.locator('#export-check-dialog').waitFor({ state: 'visible' });
  };
  await openCheck();
  assert.match(await checkText(page, 'failed'), /1 step failed and is left out of the file[\s\S]*Box[^\n]*Cut needs an existing body/);
  assert.equal(await page.locator('#export-check-dialog').getAttribute('data-default'), 'cancel');
  assert.equal(await page.evaluate(() => document.activeElement?.id), 'export-check-cancel', 'Cancel has the focus');
  await page.keyboard.press('Enter');
  await page.locator('#export-check-dialog').waitFor({ state: 'hidden' });
  await waitStatus(page, /STL export cancelled\. Nothing was written/);
  await openCheck();
  await page.locator('#export-check-cancel').click();
  await page.locator('#export-check-dialog').waitFor({ state: 'hidden' });
  await page.waitForTimeout(500);
  page.off('download', countWritten);
  assert.equal(written, 0, 'neither Enter nor Cancel writes a file');
  const anyway = await download(async () => { await openCheck(); await page.locator('#export-check-ok').click(); }, 'failing.stl');
  assert.equal((await readFile(anyway.path)).byteLength, 84 + 12 * 50, 'only the box that builds');
  assert.match(await noticeText(page), /1 body, 12 triangles[\s\S]*1 step with errors left out/, 'an export that left steps out says so in the canvas notice');

  // ---- 9. Rename by double-click; New Project opens an empty Untitled tab ------------------------------------------------------------
  await tab(page).dblclick();
  await page.locator('#project-dialog').waitFor({ state: 'visible' });
  await page.locator('#project-dialog-name').fill('Renamed');
  await page.locator('#project-dialog-ok').click();
  await page.locator('#project-dialog').waitFor({ state: 'hidden' });
  await expectTab(page, 'Renamed*');
  await choose(page, '#file-new');
  await settled(page, 0);
  await expectTab(page, 'Untitled');
  assert.deepEqual(await tabNames(page), ['Test / Bracket 2*', 'Test / Bracket*', 'Renamed*', 'Untitled'], 'every opened project kept its tab');
  assert.equal(await dataset(page, 'volume'), null);
  // An empty workspace is an empty canvas: no message over it (the status line says how to begin).
  assert.equal(await page.locator('#empty').count(), 0, 'no empty-workspace message');
  assert.equal(await page.getByText('Your workspace is empty', { exact: false }).count(), 0, 'no empty-workspace text anywhere');
  if (process.env.TYPED_FOCUS_SHOTS) {
    await mkdir(process.env.TYPED_FOCUS_SHOTS, { recursive: true });
    await page.mouse.move(8, 8);
    await page.screenshot({ path: `${process.env.TYPED_FOCUS_SHOTS}/empty-workspace-no-message.png` });
  }
}

// A page whose File System Access API is an in-memory fake: files live in window.__files.
export const installFakePickers = () => {
  window.__files = new Map();
  window.__pickerCalls = [];
  const handleFor = (name) => ({
    name, kind: 'file',
    async getFile() { return new File([window.__files.get(name) ?? ''], name, { type: 'application/json' }); },
    async createWritable() {
      let buffer = [];
      return {
        async write(data) { buffer.push(data); },
        async close() { window.__files.set(name, new Blob(buffer)); },
        async abort() { buffer = []; },
      };
    },
  });
  window.__next = null;
  window.showSaveFilePicker = async (options) => {
    window.__pickerCalls.push({ kind: 'save', suggestedName: options.suggestedName });
    if (window.__next === 'cancel') throw new DOMException('cancelled', 'AbortError');
    const name = window.__next || options.suggestedName;
    return handleFor(name);
  };
  window.showOpenFilePicker = async () => {
    window.__pickerCalls.push({ kind: 'open' });
    return [handleFor(window.__next)];
  };
};

export async function exerciseFilePickers(page) {
  const calls = () => page.evaluate(() => window.__pickerCalls.map((c) => c.kind));
  const text = (name) => page.evaluate(async (n) => (window.__files.has(n) ? window.__files.get(n).text() : null), name);
  await addBox(page, [0, 0], [30, 20], 1);
  // Cancelling the picker saves nothing and leaves the project unsaved.
  await page.evaluate(() => { window.__next = 'cancel'; });
  await page.keyboard.press('Control+s');
  await page.waitForFunction(() => /Save cancelled/.test(document.querySelector('#status').textContent), null, { timeout: 10000 });
  await expectTab(page, 'Untitled*');
  // The picked file name becomes the project name, and Save writes through the handle.
  await page.evaluate(() => { window.__next = 'Fancy Part.foundry.json'; });
  await page.keyboard.press('Control+s');
  await page.waitForFunction(() => document.querySelector('#status').dataset.projectDirty === 'false', null, { timeout: 10000 });
  await expectTab(page, 'Fancy Part');
  assert.equal(parseProject(await text('Fancy Part.foundry.json')).name, 'Fancy Part');
  assert.deepEqual(await calls(), ['save', 'save']);
  // The next Ctrl+S rewrites the same file without asking.
  await addBox(page, [40, 0], [60, 15], 2);
  await expectTab(page, 'Fancy Part*');
  await page.keyboard.press('Control+s');
  await page.waitForFunction(() => document.querySelector('#status').dataset.projectDirty === 'false', null, { timeout: 10000 });
  assert.deepEqual(await calls(), ['save', 'save'], 'no picker for an already chosen file');
  assert.equal(parseProject(await text('Fancy Part.foundry.json')).features.length, 2);
  // Save As asks again and renames.
  await page.evaluate(() => { window.__next = 'Copy.foundry.json'; });
  await page.keyboard.press('Control+Shift+s');
  await page.waitForFunction(() => document.querySelector('#status').dataset.project === 'Copy', null, { timeout: 10000 });
  await expectTab(page, 'Copy');
  assert.deepEqual(await calls(), ['save', 'save', 'save']);
  // Export 3MF goes through the picker too and writes valid bytes.
  await page.evaluate(() => { window.__next = 'Copy.3mf'; });
  await choose(page, '#file-export-3mf');
  await page.locator('#threemf-export-ok').click();
  await page.waitForFunction(() => /Exported Copy\.3mf/.test(document.querySelector('#status').textContent), null, { timeout: 20000 });
  const bytes = await page.evaluate(async () => Array.from(new Uint8Array(await window.__files.get('Copy.3mf').arrayBuffer())));
  const files = await readZip(Uint8Array.from(bytes));
  assert.equal((new TextDecoder().decode(files.get('3D/3dmodel.model')).match(/<object /g) ?? []).length, 2);
  // Open through the picker opens the other file in a new tab.
  await addBox(page, [0, 40], [20, 55], 3);
  await page.evaluate(() => { window.__next = 'Fancy Part.foundry.json'; });
  await choose(page, '#file-open');
  await settled(page, 2);
  await expectTab(page, 'Fancy Part');
  assert.deepEqual(await tabNames(page), ['Copy*', 'Fancy Part']);
  // ...and Save now writes back to that opened file.
  await addBox(page, [0, 0], [20, 15], 3, 'XZ');
  await page.keyboard.press('Control+s');
  await page.waitForFunction(() => document.querySelector('#status').dataset.projectDirty === 'false', null, { timeout: 10000 });
  assert.equal(parseProject(await text('Fancy Part.foundry.json')).features.length, 3);
}
