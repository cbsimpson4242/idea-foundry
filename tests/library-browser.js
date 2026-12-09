import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { assembly, bodies, box, cylinder, featureCount, features, openMenu, ready, statusData, volume, waitVolume } from './component-inspect-helpers.js';

import { armFileChooser } from './file-chooser.js';
const comp = (page, id) => page.locator(`.component-row[data-component="${id}"]`);
const waitComponents = (page, n) => page.waitForFunction((count) => JSON.parse(document.querySelector('#status').dataset.assembly || '{"components":[]}').components.length === count, n, { timeout: 30000 });
const similar = (page) => page.locator('#viewport').evaluate((e) => JSON.parse(e.dataset.similar || 'null'));
const bounds = (page, id) => page.locator('#status').evaluate((e, body) => JSON.parse(e.dataset.bodyBounds)[body], id);
const near = (a, b, tolerance = 1e-3) => a.every((value, i) => Math.abs(value - b[i]) <= tolerance);
const entryRow = (page, name) => page.locator('#library-list li', { hasText: name });

async function makeComponent(page, name, select) {
  const before = (await assembly(page)).components.length;
  await page.keyboard.press('Escape');
  for (const [index, body] of select.entries()) await page.locator(`.body-row[data-body=${body}]`).click({ modifiers: index ? ['Control'] : [] });
  await page.locator('#component-new').click();
  await waitComponents(page, before + 1);
  const id = (await assembly(page)).components.at(-1).id;
  await comp(page, id).locator('.component-name').focus();
  await page.keyboard.press('F2');
  await page.locator('#component-dialog input[name=value]').fill(name);
  await page.keyboard.press('Enter');
  await page.waitForFunction(([component, text]) => JSON.parse(document.querySelector('#status').dataset.assembly).components.find((c) => c.id === component).name === text, [id, name]);
  return id;
}
async function openLibrary(page) {
  await page.locator('#insert-menu-button').click();
  await page.locator('#insert-menu-library').click();
  await page.waitForSelector('#library-dialog[open]');
  await page.waitForFunction(() => !/Opening the local library/.test(document.querySelector('#library-note').textContent));
}
const closeLibrary = async (page) => { await page.locator('#library-done').click(); await page.waitForSelector('#library-dialog', { state: 'hidden' }); };
async function addToLibrary(page, componentId, name, project) {
  await page.keyboard.press('Escape');
  await comp(page, componentId).locator('.component-name').click();
  await openLibrary(page);
  await page.locator('#library-name').fill(name);
  await page.locator('#library-project').fill(project);
  await page.locator('#library-add').click();
  await page.waitForFunction((n) => [...document.querySelectorAll('#library-list li strong')].some((e) => e.textContent === n), name, { timeout: 120000 });
}
async function searchWith(page, componentName) {
  await openMenu(page, 'inspect', 'findSimilar');
  await page.waitForSelector('#similar-panel:not([hidden])');
  await page.locator('#similar-component').selectOption({ label: componentName });
  await page.locator('#similar-search').click();
  await page.waitForFunction(() => { const s = JSON.parse(document.querySelector('#viewport').dataset.similar || 'null'); return s && !s.busy && s.results; }, null, { timeout: 180000 });
}

export async function exerciseLibrary(page, mode, shots, { context }) {
  await ready(page);
  // Plate 20x10x5 at the origin, Pin (dia 8, 15 tall) at x=40, a rotated copy of the Plate (10x20x5 at x=80) and a taller cousin (20x10x7 at x=120).
  await box(page, { x: 0, y: 0, z: 0, l: 20, w: 10, h: 5, count: 1 });
  await cylinder(page, { x: 40, y: 0, z: 0, d: 8, h: 15, count: 2 });
  await box(page, { x: 80, y: 0, z: 0, l: 10, w: 20, h: 5, count: 3 });
  await box(page, { x: 120, y: 0, z: 0, l: 20, w: 10, h: 7, count: 4 });
  const plate = await makeComponent(page, 'Plate', ['f1']);
  const pin = await makeComponent(page, 'Pin', ['f2']);
  const rotated = await makeComponent(page, 'Rotated plate', ['f3']);
  const cousin = await makeComponent(page, 'Taller plate', ['f4']);
  const total = await volume(page);

  // ---- capture and ineligible targets ---------------------------------------------------------------------------------
  await page.keyboard.press('Escape');
  await comp(page, 'root').locator('.component-name').click();
  await openLibrary(page);
  assert.match(await page.locator('#library-target').innerText(), /contains other components/);
  assert.equal(await page.locator('#library-add').isDisabled(), true);
  await closeLibrary(page);
  await addToLibrary(page, plate, 'Plate', 'Test project');
  assert.match(await page.locator('#library-list').innerText(), /1 body · 6 faces · 1,000 mm³/);
  assert.match(await page.locator('#library-note').innerText(), /1 of 100 components/);
  await closeLibrary(page);
  await addToLibrary(page, pin, 'Pin', 'Test project');
  await closeLibrary(page);
  assert.equal((await features(page)).length, 4, 'capturing never edits the document');
  await openLibrary(page);
  assert.equal(await page.locator('#library-list > li[data-entry]').count(), 2);
  await closeLibrary(page);

  // ---- Find Similar: an exact duplicate under rotation and translation, descriptor-only similarity, filters, preview -------------
  await openMenu(page, 'inspect', 'findSimilar');
  await page.waitForSelector('#similar-panel:not([hidden])');
  assert.match(await page.locator('#similar-note').innerText(), /not a cloud service/);
  await page.locator('#similar-cancel').click();
  await searchWith(page, 'Rotated plate');
  let s = await similar(page);
  assert.equal(s.checked, 2);
  assert.match(s.method, /Local exact-geometry descriptors with bounded rigid duplicate verification/);
  assert.deepEqual(s.results.map((r) => [r.name, r.status]), [['Plate', 'duplicate'], ['Pin', s.results[1].status]]);
  assert.ok(s.results[0].score > 0.99, 'the duplicate scores near 1: ' + s.results[0].score);
  assert.ok(s.results[1].score < s.results[0].score);
  assert.match(await page.locator('.similar-row[data-result]').first().innerText(), /Duplicate · score 99\.\d%|Duplicate · score 100\.0%/);
  await page.locator('.similar-row', { hasText: 'Plate' }).click();
  await page.waitForFunction(() => Number(document.querySelector('#similar-preview canvas')?.dataset.triangles) > 0, null, { timeout: 60000 });
  assert.match(await page.locator('[data-fact=verification]').innerText(), /Exact rigid duplicate: verified after \d+ candidate orientations?/);
  if (shots) await page.screenshot({ path: shots + '/' + mode + '-find-similar.png' });
  // Filters: status, name and project act on the real results.
  await page.locator('#similar-filter-name').fill('pin');
  await page.waitForFunction(() => JSON.parse(document.querySelector('#viewport').dataset.similar).results.length === 1);
  await page.locator('#similar-filter-name').fill('');
  await page.locator('input[data-status=highlySimilar]').uncheck();
  await page.locator('input[data-status=similar]').uncheck();
  await page.waitForFunction(() => JSON.parse(document.querySelector('#viewport').dataset.similar).results.every((r) => r.status === 'duplicate'));
  assert.equal((await similar(page)).results.length, 1);
  await page.locator('input[data-status=highlySimilar]').check();
  await page.locator('input[data-status=similar]').check();
  await page.locator('#similar-filter-project').selectOption('Test project');
  assert.equal((await similar(page)).results.length, 2);
  await page.locator('#similar-filter-type').selectOption('library');
  assert.equal((await similar(page)).results.length, 2);
  // Replace Selected Component: the verified rigid match puts the library geometry exactly where the old part was, in one step.
  const before = await bounds(page, 'f3');
  assert.equal(await page.locator('.similar-row', { hasText: 'Plate' }).getAttribute('aria-pressed'), 'true', 'the selected result stays selected through filtering');
  await page.locator('[data-similar-action=replace]').click();
  await page.waitForSelector('#asset-panel:not([hidden])');
  await page.waitForFunction(() => JSON.parse(document.querySelector('#viewport').dataset.asset || 'null')?.ready === true, null, { timeout: 90000 });
  assert.match(await page.locator('[data-fact=placement]').innerText(), /exact rigid match/);
  await page.locator('#asset-ok').click();
  await featureCount(page, 5);
  const replace = (await features(page)).at(-1);
  assert.deepEqual({ type: replace.type, targets: replace.targets, link: replace.link?.version }, { type: 'import', targets: ['f3'], link: 1 });
  assert.equal(await page.locator('#status').evaluate((e) => JSON.parse(e.dataset.assembly).owners.find((o) => o.body === 'f3').component), rotated, 'same component, same body id');
  await page.waitForFunction((v) => Math.abs(Number(document.querySelector('#status').dataset.volume) - v) < 1e-6, total);
  const after = await bounds(page, 'f3');
  assert.ok(near(before.min, after.min, 1e-3) && near(before.max, after.max, 1e-3), `rotated library geometry fills the original footprint: ${JSON.stringify([before, after])}`);
  assert.equal(await comp(page, rotated).locator('.component-link').count(), 1, 'the replaced component shows its library link');
  // The replacement names the body it replaced as a source: the timeline lists it as a dependent of that box, and suppressing the box
  // breaks it (an error step, never a silent retarget) until Undo brings the box back.
  await page.locator('.timeline-feature[data-index="2"]').click({ button: 'right' });
  await page.locator('#timeline-menu').getByRole('menuitem', { name: 'Delete…', exact: true }).click();
  await page.locator('#timeline-delete').waitFor({ state: 'visible' });
  const dependents = await page.locator('#timeline-delete-dependents li').allInnerTexts();
  assert.equal(dependents.length, 1, 'only the replacement depends on the replaced box');
  assert.match(dependents[0], /Local library v1/);
  await page.locator('#timeline-delete-cancel').click();
  await page.locator('#timeline-delete').waitFor({ state: 'hidden' });
  await featureCount(page, 5);
  await page.locator('.timeline-feature[data-index="2"]').click({ button: 'right' });
  await page.locator('#timeline-menu').getByRole('menuitem', { name: 'Suppress', exact: true }).click();
  await page.waitForFunction(() => document.querySelector('.timeline-feature[data-index="4"]').dataset.status === 'error' && document.querySelector('#timeline').dataset.busy === 'false', null, { timeout: 60000 });
  assert.equal(await page.locator('#status').evaluate((e, body) => JSON.parse(e.dataset.assembly).owners.find((o) => o.body === body)?.component, 'f3'), rotated, 'suppression keeps the ownership record');
  // One Undo of the suppression brings the box back and the replacement resolves its source again.
  await page.locator('#undo').click();
  await page.waitForFunction(() => document.querySelector('.timeline-feature[data-index="4"]').dataset.status === 'active' && document.querySelector('#timeline').dataset.busy === 'false', null, { timeout: 60000 });
  await page.waitForFunction((v) => Math.abs(Number(document.querySelector('#status').dataset.volume) - v) < 1e-6, total);
  await page.locator('#undo').click();
  await featureCount(page, 4);
  assert.equal(await comp(page, rotated).locator('.component-link').count(), 0);
  // Not a verified match: the taller plate is only similar, and its Replace says so honestly.
  await searchWith(page, 'Taller plate');
  s = await similar(page);
  assert.notEqual(s.results.find((r) => r.name === 'Plate').status, 'duplicate', 'a plate of another height is never a duplicate');
  await page.locator('.similar-row', { hasText: 'Plate' }).click();
  await page.waitForFunction(() => /Not verified as a duplicate/.test(document.querySelector('[data-fact=verification]')?.innerText ?? ''), null, { timeout: 60000 });
  await page.locator('[data-similar-action=replace]').click();
  await page.waitForSelector('#asset-panel:not([hidden])');
  assert.match(await page.locator('[data-fact=placement]').innerText(), /Not a verified match/);
  await page.locator('#asset-cancel').click();
  await page.waitForSelector('#asset-panel', { state: 'hidden' });
  assert.equal((await features(page)).length, 4, 'Cancel leaves the document unchanged');
  // A document change under a search makes its results obsolete.
  await searchWith(page, 'Rotated plate');
  await page.locator('.similar-row').first().click();
  await page.locator('#similar-cancel').click();

  // ---- Replace Selected from the library dialog: the taller plate takes the Plate part, centred, keeping its component -------------
  await comp(page, cousin).locator('.component-name').click();
  await openLibrary(page);
  await entryRow(page, 'Plate').locator('[data-act=replace]').click();
  await page.waitForSelector('#asset-panel:not([hidden])');
  assert.match(await page.locator('[data-fact=placement]').innerText(), /Not a verified match/);
  await page.waitForFunction(() => JSON.parse(document.querySelector('#viewport').dataset.asset || 'null')?.ready === true, null, { timeout: 90000 });
  const cousinBefore = await bounds(page, 'f4');
  await page.locator('#asset-ok').click();
  await featureCount(page, 5);
  const cousinAfter = await bounds(page, 'f4');
  const centre = (b) => b.min.map((v, i) => (v + b.max[i]) / 2);
  assert.ok(near(centre(cousinBefore), centre(cousinAfter), 0.05), 'the replacement is centred on the old component');
  assert.ok(Math.abs((cousinAfter.max[2] - cousinAfter.min[2]) - 5) < 1e-3, 'it now has the 5 mm library thickness instead of 7');
  assert.equal((await assembly(page)).components.find((c) => c.id === cousin).name, 'Taller plate', 'the component keeps its name and id');
  await page.locator('#undo').click();
  await featureCount(page, 4);

  // ---- Insert Library Reference: serialized BRep + link + placement + new component in one step ---------------------------------
  await openLibrary(page);
  await entryRow(page, 'Pin').locator('[data-act=insert]').click();
  await page.waitForSelector('#asset-panel:not([hidden])');
  await page.locator('[data-place-t="0"]').fill('200');
  await page.locator('[data-place-t="1"]').fill('10');
  await page.locator('[data-place-t="2"]').fill('0');
  await page.locator('[data-place-r="2"]').fill('');
  assert.match(await page.locator('#asset-message').innerText(), /Enter the placement position and rotation as numbers/);
  assert.equal(await page.locator('#asset-ok').isDisabled(), true);
  await page.locator('[data-place-r="2"]').fill('0');
  await page.waitForFunction(() => JSON.parse(document.querySelector('#viewport').dataset.asset || 'null')?.ready === true, null, { timeout: 90000 });
  await page.locator('#asset-ok').click();
  await featureCount(page, 5);
  const inserted = (await features(page)).at(-1);
  assert.deepEqual({ type: inserted.type, link: inserted.link, transform: inserted.transform?.t }, { type: 'import', link: { id: inserted.link.id, version: 1 }, transform: [200, 10, 0] });
  const pinCopy = (await bodies(page)).at(-1);
  const pb = await bounds(page, pinCopy);
  assert.ok(near([(pb.min[0] + pb.max[0]) / 2, (pb.min[1] + pb.max[1]) / 2, (pb.min[2] + pb.max[2]) / 2], [200, 10, 0], 0.05), 'the library origin (centroid) lands on the placement: ' + JSON.stringify(pb));
  const copyComponent = (await assembly(page)).components.find((c) => c.name === 'Pin' && c.id !== pin).id;
  assert.equal(await comp(page, copyComponent).locator('.component-link').count(), 1);
  assert.deepEqual(await page.locator('#status').evaluate((e, body) => JSON.parse(e.dataset.assembly).owners.find((o) => o.body === body)?.component, pinCopy), copyComponent);
  // Repeated independent copies do not share ownership.
  await openLibrary(page);
  await entryRow(page, 'Pin').locator('[data-act=insert]').click();
  await page.locator('[data-place-t="0"]').fill('300');
  await page.waitForFunction(() => JSON.parse(document.querySelector('#viewport').dataset.asset || 'null')?.ready === true, null, { timeout: 90000 });
  await page.locator('#asset-ok').click();
  await featureCount(page, 6);
  // The two inserted copies are the last two features; ids are never reused after an Undo, so they are read, not assumed.
  const copies = (await features(page)).slice(-2).map((f) => f.id);
  const owners = (await assembly(page)).owners.filter((o) => copies.some((id) => o.body === id || o.body.startsWith(id + '.')));
  assert.equal(new Set(owners.map((o) => o.component)).size, 2, 'two copies, two components');
  await page.locator('#undo').click();
  await featureCount(page, 5);

  // ---- Open in New Tab: a real new document from the persisted record ------------------------------------------------------------
  await openLibrary(page);
  const [popup] = await Promise.all([context.waitForEvent('page'), entryRow(page, 'Pin').locator('[data-act=tab]').click()]);
  const popupErrors = [];
  popup.on('pageerror', (error) => popupErrors.push(error.message));
  await popup.waitForSelector('#status[data-state=ready]', { timeout: 120000 });
  await popup.waitForFunction(() => JSON.parse(document.querySelector('#status').dataset.features || '[]').length === 1, null, { timeout: 120000 });
  const opened = (await popup.locator('#status').evaluate((e) => JSON.parse(e.dataset.features)))[0];
  assert.deepEqual({ type: opened.type, name: opened.name, linked: Boolean(opened.link) }, { type: 'import', name: 'Pin', linked: true });
  assert.match(popup.url(), /\?library=.+&version=1$/);
  assert.equal(Math.abs(Number(await popup.locator('#status').getAttribute('data-volume')) - Math.PI * 16 * 15) < 1e-6, true);
  assert.equal((await popup.locator('.doc-tab').innerText()).trim(), 'Pin v1*');
  assert.equal((await features(page)).length, 5, 'the original document is unchanged');
  assert.deepEqual(popupErrors, []);
  await popup.close();
  await closeLibrary(page);

  // ---- New version, then an explicit Update that preserves the component's placement ----------------------------------------------
  // Make the Pin 20 tall: edit its cylinder from the Timeline, capture it as version 2, then update the copy.
  await page.locator('.timeline-feature[data-index="1"]').dblclick();
  await page.locator('#panel-height').fill('20');
  await ready(page);
  await page.locator('#box-ok').click();
  await featureCount(page, 5);
  await comp(page, pin).locator('.component-name').click();
  await openLibrary(page);
  await entryRow(page, 'Pin').locator('[data-act=version]').click();
  await page.waitForFunction(() => [...document.querySelectorAll('[data-version-for] option')].some((o) => o.textContent === 'v2'), null, { timeout: 120000 });
  assert.match(await page.locator('#library-linked').innerText(), /Uses v1; v2 is available/);
  const beforeUpdate = await bounds(page, pinCopy);
  await page.locator('#library-linked [data-act=update]').click();
  await page.waitForSelector('#asset-panel:not([hidden])');
  assert.match(await page.locator('[data-fact=placement]').innerText(), /recorded placement \(1 rigid step\) is preserved/);
  await page.waitForFunction(() => JSON.parse(document.querySelector('#viewport').dataset.asset || 'null')?.ready === true, null, { timeout: 90000 });
  await page.locator('#asset-ok').click();
  await featureCount(page, 6);
  const updated = (await features(page)).at(-1);
  assert.deepEqual({ link: updated.link.version, targets: updated.targets, transforms: updated.transforms?.length }, { link: 2, targets: [pinCopy], transforms: 1 });
  const afterUpdate = await bounds(page, pinCopy);
  assert.ok(near([(afterUpdate.min[0] + afterUpdate.max[0]) / 2, (afterUpdate.min[1] + afterUpdate.max[1]) / 2], [200, 10], 0.05), 'the placement chain is preserved');
  assert.ok(Math.abs((afterUpdate.max[2] - afterUpdate.min[2]) - 20) < 1e-3 && Math.abs((beforeUpdate.max[2] - beforeUpdate.min[2]) - 15) < 1e-3, 'the geometry is the new 20 mm revision');
  await page.locator('#undo').click();
  await featureCount(page, 5);
  assert.ok(near((await bounds(page, pinCopy)).max, beforeUpdate.max, 1e-3), 'one Undo restores the old revision');
  await page.locator('#redo').click();
  await featureCount(page, 6);

  // ---- Deleting the library source keeps the document's geometry and says the source is missing ---------------------------------------
  const volumeBefore = await volume(page);
  await openLibrary(page);
  await entryRow(page, 'Pin').locator('[data-act=delete]').click();
  await entryRow(page, 'Pin').locator('[data-act=delete]').click();
  await page.waitForFunction(() => /Missing source/.test(document.querySelector('#library-linked').innerText));
  assert.equal(await entryRow(page, 'Pin').count(), 0);
  await closeLibrary(page);
  assert.equal(await volume(page), volumeBefore, 'the document keeps the frozen geometry');
  await page.waitForFunction((id) => document.querySelector(`.component-row[data-component="${id}"] .component-link[data-missing="true"]`), copyComponent);

  // ---- Export, atomic invalid import, conflicts, restore, persistence ----------------------------------------------------------------
  await openLibrary(page);
  const [download] = await Promise.all([page.waitForEvent('download'), page.locator('#library-export').click()]);
  const exported = JSON.parse(await readFile(await download.path(), 'utf8'));
  assert.equal(exported.format, 'idea-foundry-component-library');
  assert.equal(exported.entries.length, 1);
  assert.equal(exported.entries[0].revisions.length, 1);
  const choose = async (payload) => { await armFileChooser(page); const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.locator('#library-import').click()]); await chooser.setFiles({ name: 'library.json', mimeType: 'application/json', buffer: Buffer.from(typeof payload === 'string' ? payload : JSON.stringify(payload)) }); };
  const broken = structuredClone(exported);
  broken.entries.push({ id: 'broken', revisions: [{ version: 1, name: 'Broken', project: 'x', geometry: ['not geometry'] }] });
  broken.entries[0].id = 'other-id';
  await choose(broken);
  await page.waitForFunction(() => /Import refused; the library is unchanged/.test(document.querySelector('#library-message').textContent), null, { timeout: 60000 });
  assert.equal(await page.locator('#library-list > li[data-entry]').count(), 1, 'an invalid file adds nothing, not even its valid entries');
  await choose(exported);
  await page.waitForFunction(() => /A library identifier already exists/.test(document.querySelector('#library-message').textContent), null, { timeout: 60000 });
  await entryRow(page, 'Plate').locator('[data-act=delete]').click();
  await entryRow(page, 'Plate').locator('[data-act=delete]').click();
  await page.waitForFunction(() => document.querySelectorAll('#library-list > li[data-entry]').length === 0);
  await choose(exported);
  await page.waitForFunction(() => /Imported 1 component/.test(document.querySelector('#library-message').textContent), null, { timeout: 120000 });
  assert.equal(await page.locator('#library-list > li[data-entry]').count(), 1);
  await choose('{"format":"idea-foundry-component-library"');
  await page.waitForFunction(() => /Import refused/.test(document.querySelector('#library-message').textContent));
  await closeLibrary(page);
  await page.reload();
  await ready(page);
  await openLibrary(page);
  assert.equal(await page.locator('#library-list > li[data-entry]').count(), 1, 'the restored library persists across a reload');
  assert.match(await page.locator('#library-list').innerText(), /Plate/);
  await closeLibrary(page);
  console.log('library', mode, 'ok');
}
