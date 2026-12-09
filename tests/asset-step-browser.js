import assert from 'node:assert/strict';
import { stepFixtures } from './asset-fixtures.js';
import { chooseFile } from './asset-mesh-browser.js';
import { assembly, bodies, featureCount, features, ready, statusData, volume, waitVolume } from './component-inspect-helpers.js';

const factsOf = (page) => page.locator('#asset-results').evaluate((e) => Object.fromEntries([...e.querySelectorAll('dt')].map((dt) => [dt.textContent, dt.nextElementSibling.textContent])));
const readyAsset = (page) => page.waitForFunction(() => { const d = JSON.parse(document.querySelector('#viewport').dataset.asset || 'null'); return d && d.ready && !d.busy; }, null, { timeout: 120000 });
const assetState = (page) => page.locator('#viewport').evaluate((e) => JSON.parse(e.dataset.asset || 'null'));
const near = (a, b, tolerance = 1e-3) => Math.abs(a - b) <= tolerance;

export async function exerciseStep(page, mode, shots) {
  await ready(page);
  const files = await stepFixtures();
  const platePlain = 40 * 30 * 6, hole = Math.PI * 2.6 * 2.6 * 6;

  // A drilled plate: the hole survives import (volume is the real drilled volume), one history step, one component.
  await chooseFile(page, 'insert', 'step', { name: 'drilled plate.step', mimeType: 'application/step', buffer: files.drilled });
  await page.waitForSelector('#asset-panel:not([hidden])');
  await readyAsset(page);
  let f = await factsOf(page);
  assert.equal(f.Solids, '1');
  assert.equal(f.Valid, 'Yes');
  assert.ok(near(Number(f.Volume.replace(/[^\d.]/g, '')), platePlain - hole, 0.01), f.Volume);
  assert.match(await page.locator('#asset-results').innerText(), /Units converted by OpenCascade to millimetres/);
  assert.equal((await features(page)).length, 0, 'the preview is not history');
  if (shots) await page.screenshot({ path: shots + '/' + mode + '-step-import.png' });
  await page.locator('#asset-ok').click();
  await featureCount(page, 1);
  const imported = (await features(page))[0];
  assert.deepEqual({ type: imported.type, name: imported.name, source: imported.source }, { type: 'import', name: 'drilled plate', source: { format: 'STEP', file: 'drilled plate.step' } });
  await waitVolume(page, platePlain - hole);
  assert.equal((await assembly(page)).components.some((c) => c.name === 'drilled plate'), true);
  assert.match(await page.locator('.body-row[data-body=f1]').getAttribute('title'), /imported solid/);

  // Validate is contextual: it needs an imported body. Basic check, then Standard adds the face-pair intersection test.
  await page.locator('#inspect-menu-button').click();
  assert.equal(await page.locator('#inspect-menu-validate').isDisabled(), true, 'nothing selected');
  await page.keyboard.press('Escape');
  await page.locator('.body-row[data-body=f1]').click();
  await page.locator('#inspect-menu-button').click();
  assert.equal(await page.locator('#inspect-menu-validate').isEnabled(), true);
  await page.locator('#inspect-menu-validate').click();
  await page.waitForSelector('#asset-panel:not([hidden])');
  await page.locator('#asset-secondary').click();
  await page.waitForFunction(() => /Check result/.test(document.querySelector('#asset-results').innerText), null, { timeout: 60000 });
  f = await factsOf(page);
  assert.equal(f['Topology valid (BRepCheck)'], 'Yes');
  assert.equal(f['Free (boundary) edges'], '0');
  assert.equal('Face pairs checked' in f, false, 'Basic does not run the overlap test');
  await page.locator('#asset-level').selectOption('standard');
  await page.locator('#asset-secondary').click();
  await page.waitForFunction(() => /Face pairs checked/.test(document.querySelector('#asset-results').innerText), null, { timeout: 60000 });
  f = await factsOf(page);
  assert.equal(f['Self-intersections'], '0');
  await page.locator('#asset-repair').click();
  await page.waitForFunction(() => /No repair was needed/.test(document.querySelector('#asset-results').innerText), null, { timeout: 60000 });
  assert.equal(await page.locator('#asset-ok').isDisabled(), true, 'a valid solid has nothing to apply');
  await page.locator('#asset-cancel').click();
  await page.waitForSelector('#asset-panel', { state: 'hidden' });
  assert.equal((await features(page)).length, 1);

  // An open quilt of five faces stays an open surface: boundary edges are reported honestly and no closing face is invented.
  await chooseFile(page, 'insert', 'step', { name: 'quilt.step', mimeType: 'application/step', buffer: files.quilt });
  await readyAsset(page);
  f = await factsOf(page);
  assert.equal(f.Solids, '0');
  assert.equal(f.Faces, '5');
  assert.match(f['Free (boundary) edges'], /open surface boundary/);
  assert.equal('Volume' in f, false);
  await page.locator('#asset-component').uncheck();
  await readyAsset(page);
  await page.locator('#asset-ok').click();
  await featureCount(page, 2);
  const quilt = (await features(page))[1];
  assert.equal(quilt.type, 'import');
  await waitVolume(page, platePlain - hole);
  assert.equal((await bodies(page)).length, 2);
  assert.match(await page.locator('.body-row[data-body=f2]').getAttribute('title'), /surface body/);
  assert.ok(near(await volume(page), platePlain - hole, 1e-6), 'a surface contributes no invented volume');

  // Repair of six loose faces: preview shows the sewn solid, Cancel keeps the original surfaces, Apply is one step, Undo restores.
  await chooseFile(page, 'insert', 'step', { name: 'six faces.step', mimeType: 'application/step', buffer: files.surfaces });
  await readyAsset(page);
  await page.locator('#asset-component').uncheck();
  await readyAsset(page);
  await page.locator('#asset-ok').click();
  await featureCount(page, 3);
  const loose = (await bodies(page)).at(-1);
  await page.keyboard.press('Escape');
  await page.locator(`.body-row[data-body="${loose}"]`).click();
  await page.locator('#inspect-menu-button').click();
  await page.locator('#inspect-menu-validate').click();
  await page.locator('#asset-repair').click();
  await page.waitForFunction(() => /Before repair[\s\S]*After repair/.test(document.querySelector('#asset-results').innerText), null, { timeout: 90000 });
  await readyAsset(page);
  const rows = await page.locator('#asset-results').evaluate((e) => [...e.querySelectorAll('h3')].map((h) => [h.textContent, Object.fromEntries([...h.nextElementSibling.querySelectorAll('dt')].map((dt) => [dt.textContent, dt.nextElementSibling.textContent]))]));
  const [before, after] = [rows.find((r) => r[0] === 'Before repair')[1], rows.find((r) => r[0] === 'After repair')[1]];
  assert.equal(before.Solids, '0');
  assert.equal(after.Solids, '1');
  assert.equal(after['Free (boundary) edges'], '0');
  await page.waitForFunction((v) => Math.abs(Number(document.querySelector('#status').dataset.previewVolume) - v) < 0.01, platePlain - hole + 1000);
  assert.equal((await features(page)).length, 3, 'the repair preview is not history');
  await page.locator('#asset-cancel').click();
  await page.waitForSelector('#asset-panel', { state: 'hidden' });
  await waitVolume(page, platePlain - hole);
  assert.equal((await features(page)).length, 3, 'Cancel preserves the original surfaces');
  await page.locator('.body-row[data-body="' + loose + '"]').click();
  await page.locator('#inspect-menu-button').click();
  await page.locator('#inspect-menu-validate').click();
  await page.locator('#asset-repair').click();
  await page.waitForFunction(() => document.querySelector('#asset-ok')?.disabled === false, null, { timeout: 90000 });
  if (shots) await page.screenshot({ path: shots + '/' + mode + '-validate-repair.png' });
  await page.locator('#asset-ok').click();
  await featureCount(page, 4);
  const validate = (await features(page)).at(-1);
  assert.deepEqual({ type: validate.type, body: validate.body, level: validate.level }, { type: 'validate', body: loose, level: 'basic' });
  await waitVolume(page, platePlain - hole + 1000);
  await page.locator('#undo').click();
  await featureCount(page, 3);
  await waitVolume(page, platePlain - hole);
  console.log('step', mode, 'ok');
}
