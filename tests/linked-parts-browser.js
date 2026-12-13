import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { serializeProject } from '../src/project.js';
import { createStoreClient } from '../src/store-client.js';
import { armFileChooser } from './file-chooser.js';
import { onlyIn, nowhere } from './message-places.js';

// Linked parts through the real page (parts-ui.js), against a real deploy/store.py: Insert Part (the first time the part's geometry
// is built on demand in a hidden document and uploaded, the second time it is served by the store without a build), the Browser's
// chain mark and the timeline text, placement by the Move step and the Undo order; two insertions; the part edited and saved in
// another tab, the host's out-of-date notice, Get Latest of both insertions keeping their placements (positions and volumes from the
// kernel), a host step that used a face of the part failing after the update and named in the message (Undo restores); Use Save…;
// Break Link; Open Part; cycles refused; a used part deleted (the warning, the host keeps working, the status says deleted, a
// restore brings updates back); two browser contexts as two computers; Save Component as Part with its history and as a solid; a
// page without a store (no commands; a version-14 file with links opens, its source unknown, Break Link works); and a document
// without links still saved as its old version. Then (exerciseLinkedPartsChecks): Get Latest refused with the timeline marker rolled
// back; a part whose bodies come in another order matched by name, with insertions moved and rotated, moved by a joint and patterned
// keeping their placement (centre, extents and volume from the kernel); a part with a failing step never kept nor trusted, inserted
// only after the warning; a kept copy built from other content distrusted and replaced from an open tab (whose engine is let go); a
// part nobody uses gets no geometry after a save; and Save as Part whose rebuilt history fails its check falling back to a solid.

const status = (page) => page.locator('#status');
const data = async (page, name) => status(page).getAttribute(`data-${name}`);
export const features = async (page) => JSON.parse((await data(page, 'features')) || '[]');
const featureStates = async (page) => JSON.parse((await data(page, 'feature-states')) || '[]');
const linked = (page) => page.evaluate(() => JSON.parse(document.documentElement.dataset.linkedParts || '[]'));
const counter = (page, name) => page.evaluate((key) => Number(document.documentElement.dataset[key] || 0), name);
export const idle = (page, count = null) => page.waitForFunction((expected) => {
  const s = document.querySelector('#status');
  return s.dataset.state !== 'working' && s.dataset.state !== 'loading' && s.dataset.tool === 'idle' && !document.querySelector('#store-activity:not([hidden])') && (expected === null || JSON.parse(s.dataset.features || '[]').length === expected);
}, count, { timeout: 240000 });
const statusText = async (page) => (await status(page).innerText()).trim();
// A failure (a save or open that did not work) is in the canvas notice, never the status line (docs/MESSAGES.md).
const noticeText = async (page) => ((await page.locator('#canvas-notice').isVisible()) ? (await page.locator('#canvas-notice .canvas-notice-text').innerText()).trim() : '');
const waitCanvasNotice = (page, pattern, timeout = 240000) => page.waitForFunction((source) => { const n = document.querySelector('#canvas-notice'); return Boolean(n) && !n.hidden && new RegExp(source).test(n.textContent); }, pattern.source, { timeout })
  .catch(async () => { throw new Error(`the canvas notice never matched ${pattern}: "${await noticeText(page)}" (status: ${await statusText(page)})`); });
// Per body [minX, minY, minZ, maxX, maxY, maxZ] from the kernel's mesh, and per body its exact volume.
const bounds = async (page) => Object.fromEntries(Object.entries(JSON.parse((await data(page, 'body-bounds')) || '{}')).map(([id, box]) => [id, [...box.min, ...box.max]]));
const volumes = async (page) => JSON.parse((await data(page, 'body-volumes')) || '{}');
const near = (actual, expected, tolerance = 1e-3, what = '') => assert.ok(Math.abs(actual - expected) <= tolerance * Math.max(1, Math.abs(expected)), `${what}: ${actual} vs ${expected}`);
const nearList = (actual, expected, tolerance, what) => { assert.equal(actual.length, expected.length, what); actual.forEach((value, i) => near(value, expected[i], tolerance, `${what}[${i}]`)); };
// The Browser row of a component and its chain mark.
const componentRow = (page, name) => page.locator('.component-row').filter({ has: page.locator('.component-name', { hasText: new RegExp(`^${name.replace(/[()]/g, '\\$&')}$`) }) });
const mark = (page, name) => componentRow(page, name).locator('.component-part');
const tabByName = (page, name) => page.locator('#doc-tabs .doc-tab').filter({ has: page.locator('.doc-tab-name', { hasText: new RegExp(`^${name.replace(/[()]/g, '\\$&')}\\*?$`) }) });
const showTab = async (page, name) => {
  await tabByName(page, name).first().click();
  await page.waitForFunction((text) => document.querySelector('#doc-tabs .doc-tab[aria-selected="true"] .doc-tab-name')?.textContent.replace(/\*$/, '') === text, name, { timeout: 30000 });
  await idle(page);
};
const insertMenu = async (page, id) => {
  await page.locator('#insert-menu-button').click();
  await page.locator(id).waitFor({ state: 'visible' });
  await page.locator(id).click();
};
// The Projects panel, its list loaded.
const panel = async (page) => {
  if (!await page.locator('#projects-panel').isVisible()) { await page.locator('#viewport').focus(); await page.keyboard.press('Control+o'); }
  await page.locator('#projects-panel').waitFor({ state: 'visible' });
  await page.waitForFunction(() => !document.querySelector('#projects-list .projects-empty')?.textContent.startsWith('Loading'), null, { timeout: 30000 });
};
const projectRow = (page, name) => page.locator('#projects-list li[role="option"]').filter({ has: page.locator('.projects-name', { hasText: new RegExp(`^${name.replace(/[()]/g, '\\$&')}$`) }) });
const selectRow = async (page, name) => { await projectRow(page, name).click(); await page.waitForFunction((text) => document.querySelector('#projects-detail h3')?.textContent === text, name, { timeout: 30000 }); };
export const openFromPanel = async (page, name) => {
  await panel(page);
  await selectRow(page, name);
  await page.locator('#projects-detail button[data-action="open"]').click();
  await page.waitForFunction((text) => document.querySelector('#doc-tabs .doc-tab[aria-selected="true"] .doc-tab-name')?.textContent.replace(/\*$/, '') === text, name, { timeout: 60000 });
  await idle(page);
};
const save = async (page) => { await page.locator('#viewport').focus(); await page.keyboard.press('Control+s'); await page.waitForFunction(() => ['saved', 'backup-pending'].includes(document.querySelector('#doc-save-state')?.dataset.state), null, { timeout: 120000 }); };
const confirm = async (page, pattern) => {
  await page.locator('#store-confirm-dialog').waitFor({ state: 'visible' });
  const text = await page.locator('#store-confirm-dialog').innerText();
  if (pattern) assert.match(text, pattern);
  await page.locator('#store-confirm-dialog [data-choice="ok"]').click();
  return text;
};
// Insert Part through the INSERT menu and the picker; the Move step that follows is accepted with `move` (X distance) or left with Esc.
export async function insertPart(page, name, { move = null } = {}) {
  await idle(page);
  await insertMenu(page, '#insert-menu-part');
  await page.locator('#projects-panel').waitFor({ state: 'visible' });
  assert.match(await page.locator('#projects-panel h2').innerText(), /^Insert Part/);
  await page.waitForFunction(() => !document.querySelector('#projects-list .projects-empty')?.textContent.startsWith('Loading'), null, { timeout: 30000 });
  await selectRow(page, name);
  await page.locator('#projects-detail button[data-action="open"]').click();
  await page.locator('#move-panel').waitFor({ state: 'visible', timeout: 240000 });
  await page.waitForFunction(() => document.querySelector('#status').dataset.moving === 'true', null, { timeout: 60000 });
  if (move === null) { await page.keyboard.press('Escape'); await page.locator('#move-panel').waitFor({ state: 'hidden' }); }
  else {
    await page.getByRole('button', { name: 'Translate', exact: true }).click();
    for (const [axis, value] of Object.entries(move)) await page.getByLabel(`${axis} Distance`, { exact: true }).fill(String(value));
    await page.waitForFunction(() => document.querySelector('#status').dataset.state === 'ready', null, { timeout: 60000 });
    await page.locator('#move-ok').click();
    await page.locator('#move-panel').waitFor({ state: 'hidden' });
  }
  await idle(page);
}
const boxOf = (id, { u = 0, v = 0, length, width, height, operation = 'new', origin = 'XY' }) => ({ id, type: 'box', operation, placement: { origin }, u, v, length, width, height });
// An L bracket: a 40 x 20 x 4 foot and a 4 x 20 x height upright at x = 0..4 (height 30 in save 1).
export const bracketFeatures = (height = 30) => [boxOf('f1', { length: 40, width: 20, height: 4 }), boxOf('f2', { length: 4, width: 20, height, operation: 'join' })];
export const bracketVolume = (height = 30) => 40 * 20 * 4 + 4 * 20 * (height - 4);
const plate = () => [boxOf('f1', { u: -20, v: -20, length: 200, width: 100, height: 5 })];

// Seed a project straight into the store, as another computer would have saved it.
export async function seed(client, name, features, metadata = {}) {
  return client.create({ body: serializeProject({ name, features, metadata }), name, machine: 'Workshop PC' });
}

// ---- With a store: one computer, then two ------------------------------------------------------------------------------------
export async function exerciseLinkedParts({ a, b, storeOrigin, shot }) {
  const client = createStoreClient({ base: `${storeOrigin}/api/store/` });
  const bracket = await seed(client, 'Bracket', bracketFeatures(30));
  const frame = await seed(client, 'Frame', plate());
  for (const page of [a, b]) await page.waitForFunction(() => document.documentElement.dataset.store === 'on', null, { timeout: 60000 });
  await a.waitForFunction(() => !document.querySelector('#insert-menu-part').hidden, null, { timeout: 30000 }).catch(() => { throw new Error('Insert Part is not offered with a store'); });

  // ---- 1. Insert a part: built on demand the first time, served by the store the second time -----------------------------------
  await openFromPanel(a, 'Frame');
  const plateVolume = 200 * 100 * 5;
  assert.equal(await a.locator('#browser-root .component-name').innerText(), 'Frame', 'the Browser root names the project');
  if (shot) {
    await a.locator('#insert-menu-button').click();
    await a.locator('#insert-menu-part').click();
    await a.locator('#projects-panel').waitFor({ state: 'visible' });
    await a.waitForFunction(() => !document.querySelector('#projects-list .projects-empty')?.textContent.startsWith('Loading'), null, { timeout: 30000 });
    await selectRow(a, 'Bracket');
    assert.equal(await projectRow(a, 'Frame').count(), 0, 'the open project is not offered');
    await shot(a, 'insert-part-picker');
    await a.keyboard.press('Escape');
    await a.locator('#projects-panel').waitFor({ state: 'hidden' });
  }
  assert.equal(await client.geometry(bracket.id, 1), null, 'no geometry kept yet');
  await insertPart(a, 'Bracket', { move: { X: 60 } });
  assert.equal(await counter(a, 'partBuilds'), 1, 'built once, in a hidden document');
  assert.equal(await counter(a, 'partServed'), 0);
  assert.ok(await client.geometry(bracket.id, 1), 'the built geometry was uploaded to the store');
  let list = await features(a);
  assert.deepEqual(list.map((f) => f.type), ['box', 'import', 'move']);
  assert.deepEqual(list[1].link, { kind: 'project', id: bracket.id, version: 1, name: 'Bracket' });
  assert.match(await a.locator('.timeline-feature').nth(1).getAttribute('title'), /Bracket · Linked part, save 1/, 'the timeline says what it is');
  near(Number(await data(a, 'volume')), plateVolume + bracketVolume(30), 1e-6, 'host volume after the insert');
  let box = (await bounds(a))[list[1].id];
  nearList([box[0], box[3]], [60, 100], 1e-6, 'placed by the Move step at x 60..100');
  assert.equal(await mark(a, 'Bracket').getAttribute('data-state'), 'current');
  assert.equal(await mark(a, 'Bracket').locator('use').getAttribute('href'), '#i-part-link', 'the chain icon, not the library badge');
  assert.equal(await componentRow(a, 'Bracket').locator('.component-link').count(), 0);
  assert.match(await mark(a, 'Bracket').getAttribute('title'), /Linked part "Bracket" · Uses save 1 · up to date/);
  // Undo: the Move first, then the insert.
  await a.locator('#viewport').focus();
  await a.keyboard.press('Control+z');
  await idle(a, 2);
  box = (await bounds(a))[list[1].id];
  nearList([box[0], box[3]], [0, 40], 1e-6, 'the Move undone: the part at the origin');
  await a.keyboard.press('Control+z');
  await idle(a, 1);
  assert.equal(await componentRow(a, 'Bracket').count(), 0, 'the insert undone: no component left');
  near(Number(await data(a, 'volume')), plateVolume, 1e-6, 'host volume after both Undos');
  await a.keyboard.press('Control+y');
  await idle(a, 2);
  await a.keyboard.press('Control+y');
  await idle(a, 3);

  // The same save again (A3): served by the store, no build; placed again from the first insertion by one instance step (checked
  // exactly first), at the part's origin before its own Move, however the first one was moved; its own component; one embedded copy.
  await insertPart(a, 'Bracket', { move: { Y: -60 } });
  assert.equal(await counter(a, 'partBuilds'), 1, 'not built again');
  assert.equal(await counter(a, 'partServed'), 1, 'served by the store');
  assert.equal(await counter(a, 'partPlacements'), 1, 'placed again, not embedded again');
  list = await features(a);
  assert.deepEqual(list.map((f) => f.type), ['box', 'import', 'move', 'instance', 'move']);
  assert.deepEqual(list.filter((f) => f.geometry).map((f) => f.name), ['Bracket'], 'one embedded copy of the solids');
  assert.deepEqual(list[3].bodies, [list[1].id]);
  assert.deepEqual(list[4].bodies, [`${list[3].id}:${list[1].id}`], 'its Move places the new placement');
  const parts = await linked(a);
  assert.deepEqual(parts[0].insertions.map((i) => i.component), ['Bracket']);
  assert.deepEqual(parts[0].insertions[0].placements, [{ step: list[3].id, kind: 'instance', components: ['Bracket (2)'], following: 1 }]);
  box = (await bounds(a))[`${list[3].id}:${list[1].id}`];
  nearList(box, [0, -60, 0, 40, -40, 30], 1e-5, 'at the part\'s origin, then moved 60 along -Y by its own Move');
  near(Number(await data(a, 'volume')), plateVolume + 2 * bracketVolume(30), 1e-6, 'two placements');
  assert.match(await mark(a, 'Bracket (2)').getAttribute('title'), /Linked part "Bracket" · Uses save 1 · up to date · placement of Bracket \(shares its solids and follows its updates\)/);
  assert.match(await mark(a, 'Bracket').getAttribute('title'), /placed 1 more time \(Bracket \(2\)\)/);
  await save(a);
  // The host's save records what it uses.
  const used = (await client.list()).find((item) => item.id === frame.id);
  assert.deepEqual(used.uses, [{ id: bracket.id, save: 1 }]);
  assert.equal((await client.list()).find((item) => item.id === bracket.id).usedInCount, 1);
  if (shot) await shot(a, 'two-insertions');
  return { client, bracket, frame };
}

// A component row's menu (right-click), then one of its items.
async function componentMenu(page, name, action) {
  await componentRow(page, name).first().click({ button: 'right' });
  await page.locator('#component-menu').waitFor({ state: 'visible' });
  const item = page.locator(`#component-menu button[data-action="${action}"]`);
  await item.waitFor({ state: 'visible' });
  await item.click();
}
const rootMenu = async (page, action) => {
  await page.locator('#browser-root .component-more').click();
  await page.locator('#component-menu').waitFor({ state: 'visible' });
  await page.locator(`#component-menu button[data-action="${action}"]`).click();
};
// Edit the upright of the open Bracket (its second box) to `height`, through the timeline and the Box panel.
async function editUpright(page, height) {
  await idle(page);
  await page.locator('.timeline-feature').nth(1).dblclick();
  await page.getByLabel('Height', { exact: true }).waitFor({ state: 'visible' });
  await page.getByLabel('Height', { exact: true }).fill(String(height));
  await page.getByLabel('Height', { exact: true }).press('Tab');
  await page.waitForFunction(() => document.querySelector('#status').dataset.state === 'ready' && !document.querySelector('#box-ok').disabled, null, { timeout: 120000 });
  await page.locator('#box-ok').click();
  await idle(page);
}
const partNotice = (page) => page.locator('#parts-notice');
const waitNotice = (page, kind) => page.waitForFunction((want) => { const n = document.querySelector('#parts-notice'); return n && !n.hidden && n.dataset.kind === want; }, kind, { timeout: 120000 })
  .catch(async () => { throw new Error(`no ${kind} notice: ${await partNotice(page).innerText().catch(() => '')} (${await partNotice(page).getAttribute('data-kind').catch(() => '')})`); });
const insertionBounds = async (page) => {
  const all = await bounds(page);
  const list = await features(page);
  const firsts = (await linked(page)).flatMap((part) => part.insertions.map((item) => item.first));
  const placed = (await linked(page)).flatMap((part) => part.insertions.flatMap((item) => item.placements.filter((p) => p.kind === 'instance').map((p) => all[`${p.step}:${list.find((f) => f.id === p.step).bodies[0]}`])));
  return [...firsts.map((first) => all[first] ?? all[list.find((f) => f.targets?.includes(first))?.id]), ...placed];
};
const linkedDialog = async (page) => {
  await rootMenu(page, 'part:linked');
  await page.locator('#linked-parts-dialog').waitFor({ state: 'visible' });
};
const closeLinked = async (page) => { await page.locator('#linked-parts-dialog [data-act="close"]').click(); await page.locator('#linked-parts-dialog').waitFor({ state: 'hidden' }); };

export async function exerciseLinkedPartsLater({ a, b, storeOrigin, shot, seeded, log }) {
  const { client, bracket, frame } = seeded;
  const plateVolume = 200 * 100 * 5;

  // ---- 2. The part edited and saved in another tab: the host is out of date; Get Latest updates both insertions in place ----------
  const before = await insertionBounds(a);
  await componentMenu(a, 'Bracket', 'part:open');
  await a.waitForFunction(() => document.querySelector('#doc-tabs .doc-tab[aria-selected="true"] .doc-tab-name')?.textContent.replace(/\*$/, '') === 'Bracket', null, { timeout: 120000 });
  await idle(a);
  assert.equal(await a.locator('#browser-root .component-name').innerText(), 'Bracket');
  await editUpright(a, 45);
  near(Number(await data(a, 'volume')), bracketVolume(45), 1e-6, 'the edited part');
  await save(a);
  // Bracket is used: its new save's geometry is made in the background from this tab, so the next Get Latest builds nothing.
  await a.waitForFunction(() => Number(document.documentElement.dataset.partEager || 0) >= 1, null, { timeout: 240000 });
  assert.ok(await client.geometry(bracket.id, 2), 'save 2 geometry kept eagerly');
  // The part's tab is closed: Get Latest can only be served by the store's kept copy (not read from an open tab, not built).
  await tabByName(a, 'Bracket').locator('.doc-tab-close').click();
  await tabByName(a, 'Bracket').waitFor({ state: 'detached', timeout: 30000 });
  await showTab(a, 'Frame');
  await waitNotice(a, 'newer');
  assert.match(await partNotice(a).innerText(), /"Bracket" has a newer save \(save 2\) · this project uses save 1/);
  await a.waitForFunction(() => document.querySelector('.component-part')?.dataset.state === 'behind', null, { timeout: 60000 });
  assert.match(await mark(a, 'Bracket').getAttribute('title'), /Uses save 1; save 2 is available/);
  if (shot) await shot(a, 'out-of-date-notice');
  await linkedDialog(a);
  assert.match(await a.locator('#linked-parts-dialog').innerText(), /Uses save 1; save 2 is available/);
  if (shot) await shot(a, 'linked-parts-list');
  const builds = await counter(a, 'partBuilds');
  const served = await counter(a, 'partServed');
  const fromTab = await counter(a, 'partFromTab');
  await a.locator('#linked-parts-dialog [data-act="latest"]').click();
  await a.waitForFunction(() => JSON.parse(document.documentElement.dataset.linkedParts || '[]')[0]?.versions.join() === '2', null, { timeout: 240000 });
  await idle(a);
  await closeLinked(a);
  assert.equal(await counter(a, 'partServed'), served + 1, 'served by the store\'s kept copy');
  assert.equal(await counter(a, 'partBuilds'), builds, 'nothing was built');
  assert.equal(await counter(a, 'partFromTab'), fromTab, 'nothing was read from a tab (none is open)');
  near(Number(await data(a, 'volume')), plateVolume + 2 * bracketVolume(45), 1e-6, 'the insertion and its placement updated');
  assert.equal((await features(a)).filter((f) => f.type === 'import').length, 2, 'one update step: the shared definition is updated once');
  const after = await insertionBounds(a);
  assert.equal(after.length, 2, 'the insertion and its placement');
  for (const [i, box] of after.entries()) {
    nearList(box.slice(0, 3), before[i].slice(0, 3), 1e-6, `insertion ${i + 1} keeps its placement (minimum corner)`);
    near(box[5] - box[2], 45, 1e-6, `insertion ${i + 1} is the new save`);
  }
  assert.match(await statusText(a), /Updated "Bracket" to save 2 in Bracket \(with 1 placement that follows it: Bracket \(2\)\)/);
  assert.equal(await mark(a, 'Bracket').getAttribute('data-state'), 'current');
  assert.equal(await partNotice(a).isHidden(), true, 'the notice went with the update');
  // One Undo step: back to save 1 everywhere.
  await a.locator('#viewport').focus();
  await a.keyboard.press('Control+z');
  await a.waitForFunction(() => JSON.parse(document.documentElement.dataset.linkedParts || '[]')[0]?.versions.join() === '1', null, { timeout: 120000 });
  near(Number(await data(a, 'volume')), plateVolume + 2 * bracketVolume(30), 1e-6, 'Undo restores save 1');
  await a.keyboard.press('Control+y');
  await a.waitForFunction(() => JSON.parse(document.documentElement.dataset.linkedParts || '[]')[0]?.versions.join() === '2', null, { timeout: 120000 });
  await idle(a);
  await save(a);
  log('the part saved in another tab marks the host out of date (notice, Browser, list); Get Latest updates both insertions from geometry made eagerly, keeps their placements, one Undo step');

  // ---- 3. A host step that used a face of the part fails after Get Latest, is named, and Undo restores --------------------------
  const kept = JSON.parse((await client.geometry(bracket.id, 1)).text);
  await seed(client, 'Stand', [
    { id: 'f1', type: 'import', name: 'Bracket', geometry: kept.bodies.map((item) => item.brep), link: { kind: 'project', id: bracket.id, version: 1, name: 'Bracket' }, bodyNames: kept.bodies.map((item) => item.name), source: { format: 'Linked part' } },
    { id: 'f2', type: 'extrude', name: 'Cap', body: 'f1', plane: { axis: 'z', sign: 1, offset: 30 }, pivot: [2, 10, 30], distance: 5, operation: 'new' },
  ], { assembly: { version: 1, components: [{ id: 'root', name: 'Root', parent: null }, { id: 'c1', name: 'Bracket', parent: 'root' }], owners: [{ body: 'f1', component: 'c1' }] } });
  await openFromPanel(a, 'Stand');
  assert.deepEqual((await featureStates(a)).map((item) => item.status), ['active', 'active']);
  await componentMenu(a, 'Bracket', 'part:latest');
  await waitNotice(a, 'failed');
  const failedText = await partNotice(a).innerText();
  // The failed step is named once, by the canvas notice (below); this message says how many and keeps the way back (Undo).
  assert.match(failedText, /1 step of this project now fails: Undo restores the previous version\./);
  assert.doesNotMatch(failedText, /Cap/);
  const states = await featureStates(a);
  const names = (await features(a)).map((f) => f.name);
  assert.equal(states[names.indexOf('Cap')].status, 'error', 'Cap failed');
  if (shot) await shot(a, 'get-latest-failed-step');
  // The canvas notice names the failed step (one place, one wording); it sits above this notice, never over its buttons.
  await waitCanvasNotice(a, /^Cap could not be rebuilt\. /);
  assert.equal((await a.locator('#canvas-notice button[data-action="edit"]').innerText()).trim(), 'Edit Cap');
  const [noticeBox, partsBox] = [await a.locator('#canvas-notice').boundingBox(), await partNotice(a).boundingBox()];
  assert.ok(noticeBox.y + noticeBox.height <= partsBox.y + 0.5, `the canvas notice is above the parts notice: ${JSON.stringify([noticeBox, partsBox])}`);
  // Another edit: the notice's Undo would undo that edit, not the update, so it is not offered; an Undo of the edit brings it back.
  assert.equal(await partNotice(a).locator('button[data-action="undo"]').count(), 1);
  await a.locator('.timeline-feature').first().focus();
  await a.keyboard.press('F2');
  await a.locator('#timeline-rename-input').fill('Bracket base');
  await a.keyboard.press('Enter');
  await a.waitForFunction(() => JSON.parse(document.querySelector('#status').dataset.features || '[]')[0]?.name === 'Bracket base', null, { timeout: 30000 });
  await a.waitForFunction(() => !document.querySelector('#parts-notice button[data-action="undo"]'), null, { timeout: 30000 });
  assert.equal(await partNotice(a).isVisible(), true, 'the notice itself stays');
  await a.locator('#viewport').focus();
  await a.keyboard.press('Control+z');
  await a.waitForFunction(() => Boolean(document.querySelector('#parts-notice button[data-action="undo"]')), null, { timeout: 30000 });
  await partNotice(a).locator('button[data-action="undo"]').click();
  await a.waitForFunction(() => JSON.parse(document.querySelector('#status').dataset.featureStates || '[]').every((item) => item.status === 'active'), null, { timeout: 120000 });
  assert.equal((await features(a)).length, 2, 'Undo removed the update');
  log('a host step that used a face of the part fails after Get Latest, is named in the message, and Undo restores');

  // ---- 4. Break Link (and its Undo) on Stand ------------------------------------------------------------------------------------
  await componentMenu(a, 'Bracket', 'part:break');
  await confirm(a, /keeps the solid of save 1 of "Bracket" exactly where it is, but not the part's history/);
  await a.waitForFunction(() => !document.documentElement.dataset.linkedParts, null, { timeout: 60000 });
  assert.equal((await features(a))[0].link, undefined);
  assert.equal(await mark(a, 'Bracket').count(), 0, 'no chain mark');
  await a.locator('#viewport').focus();
  await a.keyboard.press('Control+z');
  await a.waitForFunction(() => Boolean(document.documentElement.dataset.linkedParts), null, { timeout: 60000 });
  assert.equal((await features(a))[0].link.kind, 'project', 'Undo puts the link back');
  log('Break Link keeps the solid without the link; Undo puts the link back');

  // ---- 5. Use Save…: Frame back to save 1, then to the latest -------------------------------------------------------------------
  await showTab(a, 'Frame');
  await linkedDialog(a);
  await a.locator('#linked-parts-dialog [data-act="saves"]').click();
  await a.locator('#linked-parts-dialog [data-act="pick-save"]').selectOption('1');
  await a.locator('#linked-parts-dialog [data-act="use"]').click();
  await a.waitForFunction(() => JSON.parse(document.documentElement.dataset.linkedParts || '[]')[0]?.versions.join() === '1', null, { timeout: 240000 });
  await idle(a);
  near(Number(await data(a, 'volume')), plateVolume + 2 * bracketVolume(30), 1e-6, 'Use Save 1');
  await a.locator('#linked-parts-dialog [data-act="latest"]').click();
  await a.waitForFunction(() => JSON.parse(document.documentElement.dataset.linkedParts || '[]')[0]?.versions.join() === '2', null, { timeout: 240000 });
  await idle(a);
  await closeLinked(a);
  await save(a);
  log('Use Save… switches every insertion to a chosen save, and back to the latest');

  // ---- 5b. Break Link from a placement acts on the shared definition and says so; Undo restores both ------------------------------
  await componentMenu(a, 'Bracket (2)', 'part:break');
  await confirm(a, /Break the link of Bracket\?[\s\S]*Its placement \(Bracket \(2\)\) shares its solid and follows it: it is unlinked with it and stays where it is\./);
  await a.waitForFunction(() => !document.documentElement.dataset.linkedParts, null, { timeout: 60000 });
  near(Number(await data(a, 'volume')), plateVolume + 2 * bracketVolume(45), 1e-6, 'both kept');
  await a.locator('#viewport').focus();
  await a.keyboard.press('Control+z');
  await a.waitForFunction(() => JSON.parse(document.documentElement.dataset.linkedParts || '[]')[0]?.insertions[0]?.placements.length === 1, null, { timeout: 60000 });
  await idle(a);
  log('Break Link from a placement unlinks the shared definition and its placement together, keeping both; Undo restores the link');

  // ---- 6. Cycles: Frame cannot go into Bracket (Frame uses Bracket); a project is never offered for itself --------------------------
  await openFromPanel(a, 'Bracket');
  await insertMenu(a, '#insert-menu-part');
  await a.locator('#projects-panel').waitFor({ state: 'visible' });
  await a.waitForFunction(() => !document.querySelector('#projects-list .projects-empty')?.textContent.startsWith('Loading'), null, { timeout: 30000 });
  assert.equal(await projectRow(a, 'Bracket').count(), 0, 'not offered for itself');
  await selectRow(a, 'Frame');
  await a.locator('#projects-detail button[data-action="open"]').click();
  await waitCanvasNotice(a, /would make a loop: Bracket → Frame → Bracket/);
  assert.equal((await features(a)).length, 2, 'nothing was inserted');
  log('a loop through uses is refused, naming the chain; the open project is not offered');

  // ---- 7. Two computers: the part saved on the Laptop, the notice on the Workshop PC --------------------------------------------
  await showTab(a, 'Frame');
  await openFromPanel(b, 'Bracket');
  await editUpright(b, 50);
  await save(b);
  await waitNotice(a, 'newer');
  assert.match(await partNotice(a).innerText(), /newer save \(save 3\)/);
  log('a save of the part on another computer reaches the host as an out-of-date notice through the change feed');

  // ---- 8. Projects panel: Uses / Used in; deleting a used part warns, the host keeps working, restore brings updates back -----------
  await panel(a);
  await selectRow(a, 'Bracket');
  await a.waitForFunction(() => document.querySelector('#projects-detail [data-links="used-in"]'), null, { timeout: 30000 });
  assert.match(await a.locator('#projects-detail').innerText(), /Used in\s*Frame · uses save 2 · behind \(save 3 is the newest\)/);
  if (shot) await shot(a, 'projects-uses-used-in');
  await selectRow(a, 'Frame');
  await a.waitForFunction(() => document.querySelector('#projects-detail [data-links="uses"]'), null, { timeout: 30000 });
  assert.match(await a.locator('#projects-detail').innerText(), /Uses\s*Bracket · save 2 · save 3 is available/);
  await selectRow(a, 'Bracket');
  await a.locator('#projects-detail button[data-action="delete"]').click();
  await confirm(a, /1 project uses it as a linked part \("Frame"\): their inserted copies keep working, but cannot be updated unless it is restored/);
  await a.waitForFunction(() => document.querySelector('.component-part')?.dataset.state === 'deleted', null, { timeout: 60000 }).catch(async () => { throw new Error(`no deleted mark: ${await a.locator('.component-part').first().getAttribute('data-state')}`); });
  await a.keyboard.press('Escape');
  await a.locator('#projects-panel').waitFor({ state: 'hidden' });
  assert.match(await mark(a, 'Bracket').getAttribute('title'), /was deleted in the store; this copy keeps working but cannot be updated unless it is restored/);
  near(Number(await data(a, 'volume')), plateVolume + 2 * bracketVolume(45), 1e-6, 'the host keeps working');
  await panel(a);
  await a.locator('#projects-panel [data-view="deleted"]').click();
  await a.waitForFunction(() => document.querySelector('#projects-panel').dataset.view === 'deleted' && !document.querySelector('#projects-list .projects-empty')?.textContent.startsWith('Loading'), null, { timeout: 30000 });
  await selectRow(a, 'Bracket');
  await a.locator('#projects-detail button[data-action="restore"]').click();
  await a.waitForFunction(() => document.querySelector('.component-part')?.dataset.state === 'behind', null, { timeout: 60000 });
  await a.keyboard.press('Escape');
  await componentMenu(a, 'Bracket', 'part:latest');
  await a.waitForFunction(() => JSON.parse(document.documentElement.dataset.linkedParts || '[]')[0]?.versions.join() === '3', null, { timeout: 240000 });
  await idle(a);
  near(Number(await data(a, 'volume')), plateVolume + 2 * bracketVolume(50), 1e-6, 'updated after the restore');
  await save(a);
  log('the Projects panel shows Uses and Used in; deleting a used part warns and names the user; the host keeps working, says deleted, and updates again after a restore');

  // ---- 9. Save Component as Part: with history, then as a solid ------------------------------------------------------------------
  const assembly = { version: 1, components: [{ id: 'root', name: 'Root', parent: null }, { id: 'c1', name: 'Base', parent: 'root' }, { id: 'c2', name: 'Clamp', parent: 'root' }, { id: 'c3', name: 'Pin', parent: 'root' }],
    owners: [{ body: 'f1', component: 'c1' }, { body: 'f2', component: 'c2' }, { body: 'f3', component: 'c3' }] };
  await seed(client, 'Fixture', [
    boxOf('f1', { length: 80, width: 40, height: 6 }),
    boxOf('f2', { u: 10, v: 10, length: 12, width: 12, height: 15 }),
    boxOf('f3', { u: 50, v: 15, length: 10, width: 10, height: 20 }),
    { id: 'f4', type: 'combine', target: 'f3', tools: ['f1'], operation: 'cut', keep: true },
    { id: 'f5', type: 'move', bodies: ['f2'], t: [0, 0, 6], r: [0, 0, 0], pivot: [0, 0, 0] },
  ], { assembly });
  await openFromPanel(a, 'Fixture');
  const fixtureVolume = Number(await data(a, 'volume'));
  await componentMenu(a, 'Clamp', 'part:save');
  await a.locator('#save-part-dialog').waitFor({ state: 'visible' });
  assert.equal(await a.locator('#save-part-dialog').getAttribute('data-history'), 'true');
  assert.match(await a.locator('#save-part-dialog').innerText(), /The part keeps its history: 2 steps/);
  if (shot) await shot(a, 'save-as-part-history');
  await a.locator('#save-part-ok').click();
  await waitNotice(a, 'saved-part');
  assert.match(await partNotice(a).innerText(), /Saved "Clamp" as a part in the store \(save 1, with its history: 2 steps\) · Clamp is now linked to it; Undo removes the link and keeps the new project in the store/);
  const clamp = (await client.list()).find((item) => item.name === 'Clamp');
  assert.ok(clamp, 'the new project is in the store');
  assert.ok(await client.geometry(clamp.id, 1), 'with its geometry');
  assert.equal(await mark(a, 'Clamp').getAttribute('data-state'), 'current');
  near(Number(await data(a, 'volume')), fixtureVolume, 1e-6, 'the linked part is the same solid');
  // Undo removes the link; the project stays.
  await a.locator('#viewport').focus();
  await a.keyboard.press('Control+z');
  await a.waitForFunction(() => !document.querySelector('.component-part'), null, { timeout: 60000 });
  assert.ok((await client.list()).some((item) => item.id === clamp.id));
  await a.keyboard.press('Control+y');
  await a.waitForFunction(() => Boolean(document.querySelector('.component-part')), null, { timeout: 60000 });
  // The new project opens and rebuilds to the same solid, with its history.
  await partNotice(a).locator('button[data-action="open-part"]').click().catch(async () => { await componentMenu(a, 'Clamp', 'part:open'); });
  await a.waitForFunction(() => document.querySelector('#doc-tabs .doc-tab[aria-selected="true"] .doc-tab-name')?.textContent.replace(/\*$/, '') === 'Clamp', null, { timeout: 120000 });
  await idle(a);
  assert.deepEqual((await features(a)).map((f) => f.type), ['box', 'move']);
  near(Number(await data(a, 'volume')), 12 * 12 * 15, 1e-6, 'the part rebuilds to the same solid');
  const clampBox = Object.values(await bounds(a))[0];
  nearList(clampBox, [10, 10, 6, 22, 22, 21], 1e-6, 'where it sat in the host');
  await showTab(a, 'Fixture');
  // A dependent component: the dialog names the dependency before anything is saved; the part is a solid.
  await componentMenu(a, 'Pin', 'part:save');
  await a.locator('#save-part-dialog').waitFor({ state: 'visible' });
  assert.equal(await a.locator('#save-part-dialog').getAttribute('data-history'), 'false');
  const warning = await a.locator('#save-part-dialog').innerText();
  assert.match(warning, /The part will be a plain solid without editable history/);
  assert.match(warning, /outside Pin: .*\(uses Base\)/);
  if (shot) await shot(a, 'save-as-part-solid');
  await a.locator('#save-part-ok').click();
  await waitNotice(a, 'saved-part');
  assert.match(await partNotice(a).innerText(), /Saved "Pin" as a part in the store \(save 1, as a solid without history\)/);
  const pin = (await client.list()).find((item) => item.name === 'Pin');
  const pinBody = JSON.parse((await client.open(pin.id)).text);
  assert.deepEqual(pinBody.document.features.map((f) => [f.type, f.link]), [['import', undefined]]);
  assert.equal(await mark(a, 'Pin').getAttribute('data-state'), 'current');
  near(Number(await data(a, 'volume')), fixtureVolume, 1e-6, 'nothing moved');
  log('Save Component as Part: a self-contained component keeps its history (verified, opens and rebuilds to the same solid, linked, Undo keeps the project); a dependent one is warned about first and saved as a solid');

  // ---- 10. A document without links still saves as its old version -------------------------------------------------------------
  const gasket = await seed(client, 'Gasket', [boxOf('f1', { length: 30, width: 30, height: 2 })]);
  await openFromPanel(a, 'Gasket');
  await a.locator('.timeline-feature').last().focus();
  await a.keyboard.press('F2');
  await a.locator('#timeline-rename-input').fill('Gasket plate');
  await a.keyboard.press('Enter');
  await a.waitForFunction(() => JSON.parse(document.querySelector('#status').dataset.features || '[]').at(-1)?.name === 'Gasket plate', null, { timeout: 30000 });
  await save(a);
  assert.equal(JSON.parse((await client.open(gasket.id)).text).version, 1, 'still a version-1 file');
  assert.equal(JSON.parse((await client.open(frame.id)).text).version, 25, 'a document with links and a placement is version 25 (instance steps); no new version');
  assert.equal((await client.list()).find((item) => item.id === gasket.id).uses.length, 0);
  log('a document without links is saved exactly as its old version; one with links and a placement as version 25');
  lastHostText = (await client.open(frame.id)).text;
  void storeOrigin;
}
let lastHostText = null;

// ---- Without a store ----------------------------------------------------------------------------------------------------------
export async function exerciseNoStoreLinks(page, { log }) {
  await page.waitForFunction(() => document.documentElement.dataset.store === 'off', null, { timeout: 60000 });
  for (const id of ['#insert-menu-part', '#insert-menu-save-part', '#insert-menu-linked']) assert.equal(await page.locator(id).evaluate((item) => item.hidden), true, `${id} is not offered without a store`);
  if (!lastHostText) return;
  // The file is handed over from memory. A path on disk would have to outlive the open: the page reads the picked File only
  // after the change event, and a file deleted as soon as setFiles resolved was sometimes gone by then (the open failed with
  // "A requested file or directory could not be found", leaving nothing to wait for).
  await armFileChooser(page);
  const chooser = page.waitForEvent('filechooser', { timeout: 15000 });
  await page.locator('#file-menu-button').click();
  await page.locator('#file-open').click();
  await (await chooser).setFiles({ name: 'Frame.foundry.json', mimeType: 'application/json', buffer: Buffer.from(lastHostText) });
  // Opened (its links published), or refused: a failed open says why on the status line and is reported at once.
  await page.waitForFunction(() => Boolean(document.documentElement.dataset.linkedParts) || document.querySelector('#status').dataset.state === 'error', null, { timeout: 240000 });
  assert.ok(await page.evaluate(() => Boolean(document.documentElement.dataset.linkedParts)), `the file did not open: ${await noticeText(page)} (status: ${await statusText(page)})`);
  await idle(page);
  const parts = await linked(page);
  assert.equal(parts[0].status, 'nostore');
  assert.equal(await mark(page, 'Bracket').getAttribute('data-state'), 'nostore');
  assert.match(await mark(page, 'Bracket').getAttribute('title'), /the project store is not available, so its source cannot be checked/);
  assert.equal(await page.locator('#insert-menu-linked').evaluate((item) => item.hidden), false, 'Linked Parts is offered for a document with links');
  near(Number(await data(page, 'volume')), 200 * 100 * 5 + 2 * bracketVolume(50), 1e-6, 'the geometry is intact');
  await componentMenu(page, 'Bracket', 'part:break');
  await confirm(page, /not the part's history/);
  // The one insertion and its placement are unlinked together.
  await page.waitForFunction(() => !document.documentElement.dataset.linkedParts, null, { timeout: 60000 });
  near(Number(await data(page, 'volume')), 200 * 100 * 5 + 2 * bracketVolume(50), 1e-6, 'Break Link keeps the solid');
  log('without a store: no linked-part commands; a file with links and a placement opens with its geometry, its source unknown, and Break Link works');
}

// ---- Further checks with a store ----------------------------------------------------------------------------------------------
// The exact kernel in this process, for the BRep strings of parts written as another computer would have saved them and for the face
// references of a joint (move-pick.js, as a click in the page makes them).
let kernelReady = null;
async function nodeKernel() {
  kernelReady ??= (async () => {
    const kernel = await import('../src/kernel.js');
    await kernel.initializeKernel({ wasmBinary: await readFile(new URL(import.meta.resolve('replicad-opencascadejs/wasm'))) });
    const { makeBox } = await import('replicad');
    const { resolveFeatures } = await import('../src/document.js');
    const { faceCenterRef, faceRefOf } = await import('../src/move-pick.js');
    const brep = (min, max) => { const shape = makeBox(min, max); try { return shape.serialize(); } finally { shape.delete(); } };
    // A flat face's snap (centre and plane), as a click on it gives, on the model of `features`.
    const faceSnap = (features, body, center) => {
      const mesh = kernel.evaluateDocument(resolveFeatures(features));
      const face = mesh.faces.find((item) => item.body === body && item.center && item.center.every((value, axis) => Math.abs(value - center[axis]) < 1e-6));
      assert.ok(face, `a face of ${body} centred at ${center}`);
      return { kind: 'snap', point: faceCenterRef(mesh, face), axis: faceRefOf(mesh, face) };
    };
    return { brep, faceSnap };
  })();
  return kernelReady;
}
const allActive = async (page) => (await featureStates(page)).every((item) => item.status === 'active');
// Centre and extents of a body's box, and its volume: what Get Latest must keep (centre, extents) or change as the part did.
const shapeOf = (box, volume) => ({ centre: [0, 1, 2].map((axis) => (box[axis] + box[axis + 3]) / 2), extents: [0, 1, 2].map((axis) => box[axis + 3] - box[axis]), min: box.slice(0, 3), volume });

export async function exerciseLinkedPartsChecks({ a, storeOrigin, shot, log }) {
  const client = createStoreClient({ base: `${storeOrigin}/api/store/` });
  const { brep, faceSnap } = await nodeKernel();

  // ---- 11. Placement through Get Latest, bodies in another order -----------------------------------------------------------------
  // Duo: Base 20 x 10 x 6 and Pin 4 x 4 x 12, as an imported part with body names. Save 2 lists Pin first, and both are taller
  // (Base 9, Pin 16): the same footprint, so a kept placement keeps every centre and extent in x and y, the bottom, and moves the top.
  const duoSave = (baseHeight, pinHeight, swapped) => {
    const bodies = [['Base', brep([0, 0, 0], [20, 10, baseHeight])], ['Pin', brep([30, 0, 0], [34, 4, pinHeight])]];
    const list = swapped ? bodies.slice().reverse() : bodies;
    return serializeProject({ name: 'Duo', features: [{ id: 'f1', type: 'import', name: 'Duo bodies', geometry: list.map(([, text]) => text), bodyNames: list.map(([name]) => name), source: { format: 'BRep' } }] });
  };
  const duo = await client.create({ body: duoSave(6, 12, false), name: 'Duo', machine: 'Workshop PC' });
  // Its save 1 geometry as the app makes it, from Insert Part in a scratch host (built in a hidden document, kept in the store).
  await seed(client, 'Scratch', plate());
  await openFromPanel(a, 'Scratch');
  await insertPart(a, 'Duo');
  const kept = JSON.parse((await client.geometry(duo.id, 1)).text);
  assert.deepEqual(kept.bodies.map((item) => item.name), ['Base', 'Pin']);
  const insertOf = (id) => ({ id, type: 'import', name: id === 'f2' ? 'Duo' : 'Duo (2)', geometry: kept.bodies.map((item) => item.brep), link: { kind: 'project', id: duo.id, version: 1, name: 'Duo' }, bodyNames: ['Base', 'Pin'], source: { format: 'Linked part' } });
  // Rig: a plate; Duo moved and rotated (30° about Z); Duo (2) placed by a rigid joint, its Base's bottom on the plate's top; Pin of the
  // first Duo patterned along X.
  const plateBox = boxOf('f1', { u: -50, v: -50, length: 200, width: 100, height: 5 });
  const upTo = [plateBox, insertOf('f2'), { id: 'f3', type: 'move', bodies: ['f2', 'f2.2'], t: [40, 20, 5], r: [0, 0, 30], pivot: [0, 0, 0] }, insertOf('f4')];
  const rigFeatures = [...upTo,
    { id: 'f5', type: 'joint', motion: 'rigid', components: ['c2', 'c0'], bodies: ['f4', 'f4.2', 'f1'], bodies1: ['f4', 'f4.2'], origin1: faceSnap(upTo, 'f4', [10, 5, 0]), origin2: faceSnap(upTo, 'f1', [50, 0, 5]) },
    { id: 'f6', type: 'pattern', kind: 'rectangular', objectType: 'bodies', objects: ['f2.2'], directions: [{ reference: { origin: 'X' }, count: 2, spacing: 60 }] },
  ];
  const rigAssembly = { version: 1, components: [{ id: 'root', name: 'Root', parent: null }, { id: 'c0', name: 'Plate', parent: 'root' }, { id: 'c1', name: 'Duo', parent: 'root' }, { id: 'c2', name: 'Duo (2)', parent: 'root' }],
    owners: [{ body: 'f1', component: 'c0' }, { body: 'f2', component: 'c1' }, { body: 'f2.2', component: 'c1' }, { body: 'f4', component: 'c2' }, { body: 'f4.2', component: 'c2' }] };
  await seed(client, 'Rig', rigFeatures, { assembly: rigAssembly });
  await openFromPanel(a, 'Rig');
  assert.ok(await allActive(a), `every step of Rig builds: ${JSON.stringify(await featureStates(a))}`);
  const ids = ['f2', 'f2.2', 'f4', 'f4.2'];
  const copies = async () => Object.keys(await bounds(a)).filter((id) => !['f1', ...ids].includes(id));
  const [copy] = await copies();
  assert.ok(copy, 'the pattern made a copy of Pin');
  const snapshot = async () => { const all = await bounds(a); const vol = await volumes(a); return Object.fromEntries([...ids, copy].map((id) => [id, shapeOf(all[id], vol[id])])); };
  const before = await snapshot();
  near(before.f4.min[2], 5, 1e-6, 'the joint put Duo (2) on the plate');
  // Save 2 of Duo, from another computer: bodies listed Pin first.
  assert.equal((await client.save(duo.id, { body: duoSave(9, 16, true), base: 1, machine: 'Laptop' })).save, 2);
  await waitNotice(a, 'newer');

  // ---- 12. With the timeline marker rolled back, Get Latest is refused, with the way to the end -----------------------------------
  const steps = (await features(a)).length;
  await a.locator('#timeline-back').click();
  await a.waitForFunction((n) => Number(document.querySelector('.timeline-marker')?.getAttribute('aria-valuenow')) === n - 1, steps, { timeout: 30000 });
  await idle(a);
  // A file failure already on screen is not this source's message: the refusal, said in the part bar, leaves it where it is.
  await a.evaluate(() => {
    window.showOpenFilePicker = async () => { throw new DOMException('No file', 'AbortError'); };
    window.showSaveFilePicker = async () => { throw new Error('the disk is full'); };
  });
  await a.locator('#file-menu-button').click();
  await a.locator('#file-save-copy').click();
  await onlyIn(a, '#canvas-notice', /Could not save a copy: the disk is full/, { timeout: 10000 });
  await a.evaluate(() => { delete window.showOpenFilePicker; delete window.showSaveFilePicker; });
  await componentMenu(a, 'Duo', 'part:latest');
  await waitNotice(a, 'marker');
  assert.match(await partNotice(a).innerText(), /Move the timeline marker to the end before Get Latest/);
  await onlyIn(a, '#canvas-notice', /Could not save a copy: the disk is full/, { timeout: 5000 });
  await a.locator('#canvas-notice button[data-action="dismiss"]').click();
  await nowhere(a, /Could not save a copy/, { timeout: 5000 });
  assert.equal((await linked(a))[0].versions.join(), '1', 'nothing was updated');
  await partNotice(a).locator('button[data-action="marker-end"]').click();
  await a.waitForFunction((n) => Number(document.querySelector('.timeline-marker')?.getAttribute('aria-valuenow')) === n, steps, { timeout: 30000 });
  await idle(a);
  log('Get Latest with the timeline marker rolled back is refused and offers to move the marker to the end');

  await componentMenu(a, 'Duo', 'part:latest');
  await a.waitForFunction(() => JSON.parse(document.documentElement.dataset.linkedParts || '[]')[0]?.versions.join() === '2', null, { timeout: 240000 });
  await idle(a);
  assert.match(await statusText(a), /Updated "Duo" to save 2 in Duo, Duo \(2\)\./);
  assert.doesNotMatch(await statusText(a), /by position/, 'matched by name: nothing to check');
  assert.ok(await allActive(a), `the joint and the pattern still build: ${JSON.stringify(await featureStates(a))}`);
  const after = await snapshot();
  const grew = { f2: 3, 'f2.2': 4, f4: 3, 'f4.2': 4, [copy]: 4 };
  const volume = { f2: 20 * 10 * 9, 'f2.2': 4 * 4 * 16, f4: 20 * 10 * 9, 'f4.2': 4 * 4 * 16, [copy]: 4 * 4 * 16 };
  for (const id of [...ids, copy]) {
    const what = { f2: 'Base, moved and rotated', 'f2.2': 'Pin, moved and rotated', f4: 'Base, by the joint', 'f4.2': 'Pin, by the joint', [copy]: 'the patterned Pin' }[id];
    nearList(after[id].centre.slice(0, 2), before[id].centre.slice(0, 2), 1e-6, `${what}: centre in x and y kept`);
    nearList(after[id].extents.slice(0, 2), before[id].extents.slice(0, 2), 1e-6, `${what}: extents in x and y kept`);
    near(after[id].min[2], before[id].min[2], 1e-6, `${what}: bottom kept`);
    near(after[id].extents[2], before[id].extents[2] + grew[id], 1e-6, `${what}: as tall as the new save`);
    near(after[id].volume, volume[id], 1e-6, `${what}: the new save's solid (by name, not by order)`);
  }
  if (shot) await shot(a, 'get-latest-placement');
  log('Get Latest matches bodies by name when the part lists them in another order; insertions moved and rotated, placed by a joint and patterned keep their placement (centre, extents, bottom) and take the new solids');

  // Rig holds two embedded insertions of the same save (as documents did before A3): they stay as they are. Inserting Duo's latest
  // save again places the first of them again (moved and turned 30°) where a new insertion lands, at the part's origin.
  await insertPart(a, 'Duo');
  const rig = await features(a);
  assert.equal(rig.at(-1).type, 'instance');
  assert.deepEqual(rig.at(-1).bodies, ['f2.2', 'f2'], 'Pin and Base of the first insertion, in the order save 2 lists them');
  const again = await bounds(a);
  nearList(again[`${rig.at(-1).id}:f2`], [0, 0, 0, 20, 10, 9], 1e-5, 'Base at the part\'s origin, not turned');
  nearList(again[`${rig.at(-1).id}:f2.2`], [30, 0, 0, 34, 4, 16], 1e-5, 'Pin at the part\'s origin, not turned');
  assert.deepEqual((await linked(a))[0].insertions.map((item) => [item.component, item.placements.length]), [['Duo', 1], ['Duo (2)', 0]]);
  await a.locator('#viewport').focus();
  await a.keyboard.press('Control+z');
  await idle(a, rig.length - 1);
  log('a save already in a document twice (embedded, as before) is placed again from the first insertion, moved and turned, at the part\'s origin; Undo removes it');

  // ---- 13. A part with a step that fails: never kept, never trusted, inserted only after the warning --------------------------------
  const broken = await seed(client, 'Broken', [
    boxOf('f1', { length: 10, width: 10, height: 10 }),
    { id: 'f2', type: 'extrude', name: 'Lost', body: 'f1', plane: { axis: 'z', sign: 1, offset: 30 }, pivot: [5, 5, 30], distance: 5, operation: 'join' },
  ]);
  await openFromPanel(a, 'Scratch');
  const notKept = await counter(a, 'partNotKept');
  await insertMenu(a, '#insert-menu-part');
  await a.locator('#projects-panel').waitFor({ state: 'visible' });
  await a.waitForFunction(() => !document.querySelector('#projects-list .projects-empty')?.textContent.startsWith('Loading'), null, { timeout: 30000 });
  await selectRow(a, 'Broken');
  await a.locator('#projects-detail button[data-action="open"]').click();
  await a.locator('#store-confirm-dialog').waitFor({ state: 'visible', timeout: 240000 });
  assert.match(await a.locator('#store-confirm-dialog').innerText(), /"Broken" save 1 is incomplete[\s\S]*1 step of the part could not be rebuilt here/);
  assert.equal(await a.evaluate(() => document.activeElement?.dataset.choice), 'cancel', 'Cancel is the default');
  if (shot) await shot(a, 'incomplete-part-warning');
  await a.keyboard.press('Enter');
  await a.locator('#store-confirm-dialog').waitFor({ state: 'hidden' });
  await idle(a);
  assert.equal((await features(a)).filter((f) => f.link?.id === broken.id).length, 0, 'cancelled: nothing inserted');
  assert.equal(await counter(a, 'partNotKept'), notKept + 1, 'the incomplete geometry was not uploaded');
  assert.equal(await client.geometry(broken.id, 1), null, 'nothing kept in the store');
  // Inserted when the user says so; still not kept.
  await insertMenu(a, '#insert-menu-part');
  await a.locator('#projects-panel').waitFor({ state: 'visible' });
  await a.waitForFunction(() => !document.querySelector('#projects-list .projects-empty')?.textContent.startsWith('Loading'), null, { timeout: 30000 });
  await selectRow(a, 'Broken');
  await a.locator('#projects-detail button[data-action="open"]').click();
  await confirm(a, /incomplete/);
  await a.locator('#move-panel').waitFor({ state: 'visible', timeout: 240000 });
  await a.keyboard.press('Escape');
  await a.locator('#move-panel').waitFor({ state: 'hidden' });
  await idle(a);
  assert.equal((await features(a)).filter((f) => f.link?.id === broken.id).length, 1, 'inserted after the warning');
  assert.equal(await client.geometry(broken.id, 1), null, 'still nothing kept');
  // A copy kept by a client that did not check (it says a step failed) is never trusted: built again, and the warning comes again.
  const forgedFailed = { format: 'idea-foundry-part-geometry', project: { id: broken.id, save: 1, name: 'Broken' }, version: 2, source: { sha256: (await client.saves(broken.id)).saves[0].sha256 }, failed: 1, ...Object.fromEntries(Object.entries(kept).filter(([key]) => !['format', 'project', 'version', 'source', 'failed'].includes(key))) };
  assert.equal((await client.putGeometry(broken.id, 1, JSON.stringify(forgedFailed))).save, 1);
  const distrusted = await counter(a, 'partDistrusted');
  const builds = await counter(a, 'partBuilds');
  await insertMenu(a, '#insert-menu-part');
  await a.locator('#projects-panel').waitFor({ state: 'visible' });
  await a.waitForFunction(() => !document.querySelector('#projects-list .projects-empty')?.textContent.startsWith('Loading'), null, { timeout: 30000 });
  await selectRow(a, 'Broken');
  await a.locator('#projects-detail button[data-action="open"]').click();
  await a.locator('#store-confirm-dialog').waitFor({ state: 'visible', timeout: 240000 });
  await a.locator('#store-confirm-dialog [data-choice="cancel"]').click();
  await idle(a);
  assert.equal(await counter(a, 'partDistrusted'), distrusted + 1, 'the kept copy that says a step failed is not used');
  assert.equal(await counter(a, 'partBuilds'), builds + 1, 'it was built again');
  log('a part with a failing step is never kept in the store nor trusted from it, and is inserted only after a warning whose default is Cancel');

  // ---- 14. A kept copy built from other content is replaced from an open tab, whose engine is let go; an unused part gets none --------
  const spacer = await seed(client, 'Spacer', [boxOf('f1', { length: 8, width: 8, height: 3 })]);
  const spacerSha = (await client.saves(spacer.id)).saves[0].sha256;
  const forged = { ...forgedFailed, project: { id: spacer.id, save: 1, name: 'Spacer' }, source: { sha256: '0'.repeat(64) }, failed: 0 };
  assert.equal((await client.putGeometry(spacer.id, 1, JSON.stringify(forged))).save, 1);
  // Another client's different copy cannot overwrite it (the first kept wins) without saying it proved it bad.
  assert.equal((await client.putGeometry(spacer.id, 1, JSON.stringify({ ...forged, source: { sha256: '1'.repeat(64) } }))).conflict, true);
  await openFromPanel(a, 'Spacer');
  await openFromPanel(a, 'Scratch');
  const released = await counter(a, 'partAnalysisReleased');
  const tabbed = await counter(a, 'partFromTab');
  const distrustedBefore = await counter(a, 'partDistrusted');
  await insertPart(a, 'Spacer');
  assert.equal(await counter(a, 'partDistrusted'), distrustedBefore + 1, 'the copy built from other content is not used');
  assert.equal(await counter(a, 'partFromTab'), tabbed + 1, 'read from the open Spacer tab');
  assert.ok(await counter(a, 'partAnalysisReleased') > released, 'the hidden tab\'s analysis engine was let go');
  const replaced = JSON.parse((await client.geometry(spacer.id, 1)).text);
  assert.equal(replaced.source.sha256, spacerSha, 'replaced by a copy of exactly save 1');
  assert.equal(replaced.failed, 0);
  near(Number(await data(a, 'volume')), 200 * 100 * 5 + 20 * 10 * 6 + 4 * 4 * 12 + 10 * 10 * 10 + 8 * 8 * 3, 1e-6, 'Scratch: plate, Duo, Broken (its box), Spacer');
  // Spacer is inserted but no saved project uses it: its next save gets no geometry in the background.
  const eager = await counter(a, 'partEager');
  await showTab(a, 'Spacer');
  await editBox(a, 0, 'Height', 4);
  await save(a);
  await a.waitForTimeout(4000);
  assert.equal(await counter(a, 'partEager'), eager, 'no eager geometry for a part nobody uses');
  assert.equal(await client.geometry(spacer.id, 2), null);
  log('a kept copy built from other content is distrusted and replaced (with the replace header) from an open tab whose analysis engine is let go; another client cannot overwrite a kept copy; a part nobody uses gets no eager geometry');

  // ---- 15. Save as Part whose rebuilt history fails its check: the solid-only dialog, then a solid part ---------------------------
  const lugAssembly = { version: 1, components: [{ id: 'root', name: 'Root', parent: null }, { id: 'c1', name: 'Lug', parent: 'root' }], owners: [{ body: 'f1', component: 'c1' }] };
  await seed(client, 'Lugs', [
    boxOf('f1', { length: 12, width: 6, height: 4 }),
    { id: 'f2', type: 'extrude', name: 'Boss', body: 'f1', plane: { axis: 'z', sign: 1, offset: 40 }, pivot: [6, 3, 40], distance: 2, operation: 'join' },
  ], { assembly: lugAssembly });
  await openFromPanel(a, 'Lugs');
  await componentMenu(a, 'Lug', 'part:save');
  await a.locator('#save-part-dialog').waitFor({ state: 'visible' });
  assert.equal(await a.locator('#save-part-dialog').getAttribute('data-history'), 'true', 'self-contained: offered with its history');
  await a.locator('#save-part-ok').click();
  await a.waitForFunction(() => document.querySelector('#save-part-dialog')?.open && document.querySelector('#save-part-dialog').dataset.history === 'false', null, { timeout: 240000 });
  const fallback = await a.locator('#save-part-dialog').innerText();
  assert.match(fallback, /Rebuilding its history on its own did not give the same solid \(1 step failed on their own\), so its history cannot go with it/);
  assert.match(fallback, /The part will be a plain solid without editable history/);
  assert.equal(await client.list().then((list) => list.some((item) => item.name === 'Lug')), false, 'nothing saved before the user confirms');
  if (shot) await shot(a, 'save-as-part-check-failed');
  await a.locator('#save-part-ok').click();
  await waitNotice(a, 'saved-part');
  assert.match(await partNotice(a).innerText(), /Saved "Lug" as a part in the store \(save 1, as a solid without history\) · Lug is now linked to it/);
  log('Save as Part whose rebuilt history does not match falls back to the solid-only dialog before anything is saved, then saves a solid');

  // ---- 16. Save as Part works on its own document while another tab is shown -------------------------------------------------------
  const benchAssembly = { version: 1, components: [{ id: 'root', name: 'Root', parent: null }, { id: 'c1', name: 'Leg', parent: 'root' }, { id: 'c2', name: 'Top', parent: 'root' }], owners: [{ body: 'f1', component: 'c1' }, { body: 'f3', component: 'c2' }] };
  await seed(client, 'Bench', [
    boxOf('f1', { length: 6, width: 6, height: 40 }),
    { id: 'f2', type: 'move', bodies: ['f1'], t: [10, 10, 0], r: [0, 0, 0], pivot: [0, 0, 0] },
    boxOf('f3', { u: 0, v: 0, length: 60, width: 30, height: 4 }),
  ], { assembly: benchAssembly });
  await openFromPanel(a, 'Bench');
  const benchVolume = Number(await data(a, 'volume'));
  const scratchSteps = await (async () => { await showTab(a, 'Scratch'); return (await features(a)).length; })();
  await showTab(a, 'Bench');
  await componentMenu(a, 'Leg', 'part:save');
  await a.locator('#save-part-dialog').waitFor({ state: 'visible' });
  assert.equal(await a.locator('#save-part-dialog').getAttribute('data-history'), 'true');
  await a.locator('#save-part-ok').click();
  // Straight to another tab while the history is rebuilt and compared: the comparison must use Bench's own engine and model.
  await tabByName(a, 'Scratch').first().click();
  await a.waitForFunction(() => document.querySelector('#doc-tabs .doc-tab[aria-selected="true"] .doc-tab-name')?.textContent.replace(/\*$/, '') === 'Scratch', null, { timeout: 30000 });
  const deadline = Date.now() + 240000;
  while (!(await client.list()).some((item) => item.name === 'Leg')) {
    if (Date.now() > deadline) throw new Error('Leg was never saved');
    if (await a.locator('#save-part-dialog').isVisible()) throw new Error(`the solid-only dialog came instead: ${await a.locator('#save-part-dialog').innerText()}`);
    await a.waitForTimeout(250);
  }
  await a.waitForFunction(() => !document.querySelector('#store-activity:not([hidden])'), null, { timeout: 240000 });
  const leg = (await client.list()).find((item) => item.name === 'Leg');
  assert.deepEqual(JSON.parse((await client.open(leg.id)).text).document.features.map((f) => f.type), ['box', 'move'], 'saved with its history');
  assert.equal((await features(a)).length, scratchSteps, 'the shown tab was not touched');
  await showTab(a, 'Bench');
  await waitNotice(a, 'saved-part');
  assert.match(await partNotice(a).innerText(), /Saved "Leg" as a part in the store \(save 1, with its history: 2 steps\) · Leg is now linked to it/);
  assert.equal(await mark(a, 'Leg').getAttribute('data-state'), 'current');
  near(Number(await data(a, 'volume')), benchVolume, 1e-6, 'the linked part is the same solid');
  log('Save as Part keeps working on its own document (its engine, its model) when another tab is shown during the check');
}
// Edit a box step's field (by its index in the timeline) through its panel.
async function editBox(page, index, label, value) {
  await idle(page);
  await page.locator('.timeline-feature').nth(index).dblclick();
  await page.getByLabel(label, { exact: true }).waitFor({ state: 'visible' });
  await page.getByLabel(label, { exact: true }).fill(String(value));
  await page.getByLabel(label, { exact: true }).press('Tab');
  await page.waitForFunction(() => document.querySelector('#status').dataset.state === 'ready' && !document.querySelector('#box-ok').disabled, null, { timeout: 120000 });
  await page.locator('#box-ok').click();
  await idle(page);
}
