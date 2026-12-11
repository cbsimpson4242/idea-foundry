import assert from 'node:assert/strict';
import { serializeProject } from '../src/project.js';
import { createStoreClient } from '../src/store-client.js';
import { parseScale } from '../src/drawing-views.js';
import { bracketFeatures, idle, insertPart, openFromPanel, seed } from './linked-parts-browser.js';
import { allCurrent, palette, views } from './drawing-browser.js';

// Drawings with the project store (docs/DRAWINGS.md, docs/PROJECT_STORE.md), through the real page against a real deploy/store.py:
// a design with a linked part (Insert Part) gets a sheet whose view draws the part; the project is saved to the store, its tab closed
// and the project opened again from the store with its sheet; then the part gets a new save in the store, Get Latest brings it in,
// and the view is computed again from the updated part.

const boxOf = (id, { u = 0, v = 0, length, width, height }) => ({ id, type: 'box', operation: 'new', placement: { origin: 'XY' }, u, v, length, width, height });
const componentRow = (page, name) => page.locator('.component-row').filter({ has: page.locator('.component-name', { hasText: new RegExp(`^${name}$`) }) });
const sheetNames = (page) => page.evaluate(() => [...document.querySelectorAll('#browser-drawings .drawing-sheet-name')].map((node) => node.textContent));
const openSheet = async (page) => {
  await page.locator('#browser-drawings .drawing-sheet-name').first().click();
  await page.waitForFunction(() => document.body.classList.contains('drawing-mode'));
};
const finish = async (page) => {
  await palette(page, 'Finish Drawing');
  await page.waitForFunction(() => !document.body.classList.contains('drawing-mode'));
};
// The height of the model the first view draws: its visible lines' height on the sheet over its scale.
const modelHeight = async (page, scale) => { const shown = await views(page); return shown[Object.keys(shown)[0]].lines.height / scale; };
const save = async (page) => {
  await page.locator('#viewport').focus();
  await page.keyboard.press('Control+s');
  await page.waitForFunction(() => ['saved', 'backup-pending'].includes(document.querySelector('#doc-save-state')?.dataset.state), null, { timeout: 120000 });
};

export async function exerciseDrawingStore(page, { storeOrigin }) {
  const client = createStoreClient({ base: `${storeOrigin}/api/store/` });
  // An L bracket (40 x 20 foot, upright 30 high) and a 200 x 100 x 5 plate to put it on.
  const bracket = await seed(client, 'Bracket', bracketFeatures(30));
  await seed(client, 'Frame', [boxOf('f1', { u: -20, v: -20, length: 200, width: 100, height: 5 })]);
  await page.waitForFunction(() => document.documentElement.dataset.store === 'on', null, { timeout: 60000 });
  await page.waitForFunction(() => !document.querySelector('#insert-menu-part').hidden, null, { timeout: 30000 });
  await openFromPanel(page, 'Frame');
  await insertPart(page, 'Bracket');

  // A sheet with a front view of the frame and its linked part: 30 mm high (the bracket's upright).
  await palette(page, 'New Drawing');
  await page.waitForSelector('#drawing-panel[aria-label="New Drawing"]');
  await page.locator('#drawing-ok').click();
  await page.waitForSelector('#drawing-panel[aria-label="Base View"]');
  await allCurrent(page, 1, 240000);
  await page.waitForFunction(() => document.querySelector('#drawing-panel input[name="scale"]')?.value);
  const scale = parseScale(await page.locator('#drawing-panel input[name="scale"]').inputValue());
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => document.querySelector('#drawing-panel').hidden);
  assert.ok(Math.abs(await modelHeight(page, scale) - 30) < 0.01, `the view draws the linked part: ${await modelHeight(page, scale)}`);
  await finish(page);

  // Saved to the store, the tab closed, and opened again from the store: the sheet comes back and its view is computed.
  await save(page);
  const frame = (await client.list()).find((project) => project.name === 'Frame');
  assert.ok(frame, 'the store lists the project');
  const stored = JSON.parse((await client.open(frame.id)).text);
  assert.equal(stored.version, 20);
  assert.equal(stored.document.metadata.drawings.sheets.length, 1, 'with its sheet');
  await page.locator('#doc-tabs .doc-tab[aria-selected="true"]').click({ button: 'middle' });
  await page.waitForFunction(() => document.querySelector('#doc-tabs .doc-tab[aria-selected="true"] .doc-tab-name')?.textContent.replace(/\*$/, '') !== 'Frame', null, { timeout: 30000 });
  await openFromPanel(page, 'Frame');
  assert.deepEqual(await sheetNames(page), ['Sheet 1'], 'the sheet was saved to the store and opened from it');
  await openSheet(page);
  await allCurrent(page, 1, 240000);
  assert.ok(Math.abs(await modelHeight(page, scale) - 30) < 0.01, 'the reopened view draws the part');
  await finish(page);

  // A new save of the part (upright 45 high) from another computer; Get Latest; the view follows.
  await client.save(bracket.id, { body: serializeProject({ name: 'Bracket', features: bracketFeatures(45) }), base: 1, machine: 'Laptop' });
  await page.waitForFunction(() => { const notice = document.querySelector('#parts-notice'); return notice && !notice.hidden && notice.dataset.kind === 'newer'; }, null, { timeout: 120000 });
  await componentRow(page, 'Bracket').first().click({ button: 'right' });
  await page.locator('#component-menu').waitFor({ state: 'visible' });
  await page.locator('#component-menu button[data-action="part:latest"]').click();
  await page.waitForFunction(() => JSON.parse(document.documentElement.dataset.linkedParts || '[]')[0]?.versions.join() === '2', null, { timeout: 240000 });
  await idle(page);
  // (The view is recomputed for the updated part: its key is the new model's; how soon depends on the machine, so only the result is
  // checked.)
  await openSheet(page);
  await page.waitForFunction(() => Math.abs(document.querySelector('#drawing-canvas .dw-view .dw-visible')?.getBBox().height ?? 0) > 0);
  await allCurrent(page, 1, 240000);
  await page.waitForFunction(({ scale }) => Math.abs(document.querySelector('#drawing-canvas .dw-view[data-state="current"] .dw-visible')?.getBBox().height / scale - 45) < 0.01, { scale }, { timeout: 60000 });
  assert.ok(Math.abs(await modelHeight(page, scale) - 45) < 0.01, `the view draws the updated part: ${await modelHeight(page, scale)}`);
  await finish(page);
}
