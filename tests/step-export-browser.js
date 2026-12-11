import assert from 'node:assert/strict';
import { mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startToEdit } from './box-tool-browser.js';
import { chooseFile } from './asset-mesh-browser.js';
import { readStepStructure } from './step-structure.js';

// File > Export STEP… through the real page: the menu item and the command palette, the dialog (scope, what the file keeps),
// a download of a real AP242 file with one part per body, an export of the selected body, hidden bodies asked about once, Esc
// writing nothing, and the file read back with Insert > Import STEP giving the same solids.
const status = (page) => page.locator('#status');
const settled = (page, count) => page.waitForFunction((expected) => {
  const s = document.querySelector('#status');
  return s.dataset.state !== 'working' && s.dataset.state !== 'loading' && s.dataset.tool === 'idle' && JSON.parse(s.dataset.features || '[]').length === expected;
}, count, { timeout: 30000 });
const addBox = async (page, a, b, expected) => {
  await startToEdit(page, { a, b, plane: 'XY' });
  await page.waitForSelector('#status[data-state="ready"]', { timeout: 30000 });
  await page.locator('#box-ok').click();
  await settled(page, expected);
};
const openMenu = async (page) => { await page.locator('#file-menu-button').click(); await page.locator('#file-menu').waitFor({ state: 'visible' }); };
const choose = async (page, id) => { await openMenu(page); await page.locator(id).click(); };
const waitStatus = (page, pattern) => page.waitForFunction((source) => new RegExp(source).test(document.querySelector('#status').textContent), pattern.source, { timeout: 60000 });
const names = (node) => ({ name: node.name, ...(node.children ? { children: node.children.map(names).sort((a, b) => a.name.localeCompare(b.name)) } : {}) });

export const withoutPickers = () => { delete window.showSaveFilePicker; delete window.showOpenFilePicker; };

export async function exerciseStepExport(page) {
  const directory = await mkdtemp(join(tmpdir(), 'foundry-step-'));
  const download = async (action, name) => {
    const [file] = await Promise.all([page.waitForEvent('download', { timeout: 60000 }), action()]);
    const path = join(directory, name);
    await file.saveAs(path);
    return { path, suggested: file.suggestedFilename(), bytes: await readFile(path) };
  };

  // ---- 1. Nothing to export in an empty document --------------------------------------------------------------------------
  await openMenu(page);
  assert.equal(await page.locator('#file-export-step').isDisabled(), true, 'nothing to export yet');
  assert.match(await page.locator('#file-export-step').getAttribute('title'), /nothing to export/i);
  await page.keyboard.press('Escape');
  await page.locator('#file-menu').waitFor({ state: 'hidden' });

  // ---- 2. Two boxes; the command palette finds Export STEP and Esc in its dialog cancels -----------------------------------------
  await addBox(page, [0, 0], [30, 20], 1);
  await addBox(page, [40, 0], [60, 15], 2);
  const volume = Number(await status(page).getAttribute('data-volume'));
  assert.ok(volume > 0);
  await page.keyboard.press('Control+k');
  await page.locator('#command-palette-input').fill('export step');
  await page.waitForFunction(() => [...document.querySelectorAll('#command-palette-list [role="option"]')].some((row) => /Export STEP/.test(row.textContent)), null, { timeout: 10000 });
  await page.keyboard.press('Enter');
  await page.locator('#step-export-dialog').waitFor({ state: 'visible' });
  await page.keyboard.press('Escape');
  await page.locator('#step-export-dialog').waitFor({ state: 'hidden' });
  await waitStatus(page, /STEP export cancelled/);

  // ---- 3. The whole model: the dialog says what is kept; a real AP242 file, one part per body, in millimetres --------------------
  await page.evaluate(() => {
    const line = document.querySelector('#status');
    window.__statusLog = [];
    new MutationObserver(() => window.__statusLog.push(`${line.dataset.state}|${line.textContent}`)).observe(line, { attributes: true, childList: true, characterData: true, subtree: true });
  });
  const whole = await download(async () => {
    await choose(page, '#file-export-step');
    await page.locator('#step-export-dialog').waitFor({ state: 'visible' });
    assert.equal(await page.locator('#step-export-selection').isDisabled(), true, 'nothing is selected');
    assert.equal(await page.locator('#step-export-model').isChecked(), true);
    assert.match(await page.locator('#step-export-dialog').innerText(), /STEP AP242 in millimetres/);
    assert.match(await page.locator('#step-export-kept').innerText(), /one part per body with its name, components as assemblies/);
    assert.match(await page.locator('#step-export-not-kept').innerText(), /mesh bodies/);
    assert.equal(await page.locator('#step-export-where').isHidden(), true, 'no store: no destination to choose');
    await page.locator('#step-export-ok').click();
  }, 'model.step');
  assert.equal(whole.suggested, 'Untitled.step');
  const structure = readStepStructure(whole.bytes);
  assert.match(structure.schema, /^AP242_MANAGED_MODEL_BASED_3D_ENGINEERING_MIM_LF/);
  assert.equal(structure.lengthUnit, 'mm');
  assert.deepEqual(names(structure.tree), { name: 'Untitled', children: [{ name: 'Body1' }, { name: 'Body2' }] });
  assert.doesNotMatch(new TextDecoder().decode(whole.bytes), /TRIANGULATED_FACE/, 'exact geometry, not a mesh');
  await waitStatus(page, /Exported Untitled\.step: 2 bodies, STEP AP242, millimetres, exact geometry/);
  assert.ok((await page.evaluate(() => window.__statusLog)).some((entry) => /^working\|.*Exporting STEP · writing the exact model/.test(entry)), 'the export shows that it is working');

  // ---- 4. The selected body only, named after it ----------------------------------------------------------------------------
  await page.locator('.body-row[data-body=f1]').click();
  const selected = await download(async () => {
    await choose(page, '#file-export-step');
    await page.locator('#step-export-dialog').waitFor({ state: 'visible' });
    assert.equal(await page.locator('#step-export-selection-label').innerText(), 'Selected bodies (1)');
    assert.equal(await page.locator('#step-export-selection').isChecked(), true, 'the selection is the default when there is one');
    await page.locator('#step-export-ok').click();
  }, 'selected.step');
  assert.equal(selected.suggested, 'Body1.step');
  assert.deepEqual(names(readStepStructure(selected.bytes).tree), { name: 'Untitled', children: [{ name: 'Body1' }] });
  await waitStatus(page, /Exported Body1\.step: 1 body, STEP AP242, millimetres, exact geometry · selected bodies/);

  // ---- 5. A hidden body: asked once; Esc writes nothing; visible bodies only leaves it out -------------------------------------
  await page.locator('button[aria-label="Body2 visibility"]').click();
  await page.waitForFunction(() => (JSON.parse(document.querySelector('#status').dataset.assembly || '{}').hiddenBodies ?? []).length === 1, null, { timeout: 15000 });
  let stray = 0;
  const countDownload = () => { stray++; };
  page.on('download', countDownload);
  await choose(page, '#file-export-step');
  await page.locator('#step-export-model').check();
  await page.locator('#step-export-ok').click();
  await page.locator('#export-check-dialog').waitFor({ state: 'visible' });
  assert.equal(await page.locator('#export-check-dialog h2').textContent(), 'Before exporting STEP');
  await page.keyboard.press('Escape');
  await page.locator('#export-check-dialog').waitFor({ state: 'hidden' });
  await waitStatus(page, /STEP export cancelled\. Nothing was written/);
  await page.waitForTimeout(500);
  page.off('download', countDownload);
  assert.equal(stray, 0, 'Esc at the check writes no file');
  const visible = await download(async () => {
    await choose(page, '#file-export-step');
    await page.locator('#step-export-model').check();
    await page.locator('#step-export-ok').click();
    await page.locator('#export-check-dialog').waitFor({ state: 'visible' });
    assert.match(await page.locator('#export-check-dialog [data-check="hidden"]').innerText(), /1 hidden body in the model/);
    await page.locator('#export-check-visible').check();
    await page.locator('#export-check-ok').click();
  }, 'visible.step');
  assert.deepEqual(names(readStepStructure(visible.bytes).tree), { name: 'Untitled', children: [{ name: 'Body1' }] });
  await waitStatus(page, /Exported Untitled\.step: 1 body, .* · visible bodies only/);
  await page.locator('button[aria-label="Body2 visibility"]').click();
  await page.waitForFunction(() => !(JSON.parse(document.querySelector('#status').dataset.assembly || '{}').hiddenBodies ?? []).length, null, { timeout: 15000 });

  // ---- 6. The file read back with Insert > Import STEP: the same two solids, the model's volume twice over --------------------
  await chooseFile(page, 'insert', 'step', { name: 'Untitled.step', mimeType: 'application/step', buffer: whole.bytes });
  await page.waitForSelector('#asset-panel:not([hidden])');
  await page.waitForFunction(() => { const d = JSON.parse(document.querySelector('#viewport').dataset.asset || 'null'); return d && d.ready && !d.busy; }, null, { timeout: 120000 });
  const facts = await page.locator('#asset-results').evaluate((e) => Object.fromEntries([...e.querySelectorAll('dt')].map((dt) => [dt.textContent, dt.nextElementSibling.textContent])));
  assert.equal(facts.Solids, '2');
  assert.equal(facts.Valid, 'Yes');
  await page.locator('#asset-ok').click();
  const volumeIs = (expected) => page.waitForFunction((value) => { const s = document.querySelector('#status'); return s.dataset.state === 'ready' && Math.abs(Number(s.dataset.volume) - value) < Math.max(1e-6, value * 1e-9); }, expected, { timeout: 90000 });
  await volumeIs(volume * 2);

  // ---- 7. The marker rolled back: the file still holds the complete model (listed from the engine's retained build); the marker stays
  await page.locator('#timeline-back').click();
  await volumeIs(volume);
  const rolled = await download(async () => {
    await choose(page, '#file-export-step');
    await page.locator('#step-export-model').check();
    await page.locator('#step-export-ok').click();
    await page.locator('#export-check-dialog').waitFor({ state: 'visible' });
    assert.match(await page.locator('#export-check-dialog [data-check="rolled-back"]').innerText(), /timeline is rolled back/);
    await page.locator('#export-check-ok').click();
  }, 'rolled.step');
  const leaves = (node) => (node.children ? node.children.flatMap(leaves) : [node.name]);
  assert.equal(leaves(readStepStructure(rolled.bytes).tree).length, 4, 'the two boxes and the two imported solids');
  await waitStatus(page, /Exported Untitled\.step: 4 bodies/);
  await volumeIs(volume);
  await page.locator('#timeline-end').click();
  await volumeIs(volume * 2);
}
