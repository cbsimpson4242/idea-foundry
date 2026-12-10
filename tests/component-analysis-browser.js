import assert from 'node:assert/strict';
import { assembly, bodies, box, featureCount, features, openMenu, ready, statusData, volume, waitVolume } from './component-inspect-helpers.js';

const comp = (page, id) => page.locator(`.component-row[data-component="${id}"]`);
const waitComponents = (page, n) => page.waitForFunction((count) => JSON.parse(document.querySelector('#status').dataset.assembly || '{"components":[]}').components.length === count, n, { timeout: 30000 });
const solid = (page) => page.locator('#viewport').evaluate((e) => JSON.parse(e.dataset.solidAnalysis || 'null'));
const settled = (page) => page.waitForFunction(() => { const s = JSON.parse(document.querySelector('#viewport').dataset.solidAnalysis || 'null'); return s && !s.busy; }, null, { timeout: 120000 });
const measureTexts = (page) => page.locator('#viewport').evaluate((e) => JSON.parse(e.dataset.measure || 'null')?.rows ?? {});

async function createComponent(page, name, select) {
  const before = (await assembly(page)).components.length;
  await page.keyboard.press('Escape');
  for (const [index, body] of select.entries()) await page.locator(`.body-row[data-body=${body}]`).click({ modifiers: index ? ['Control'] : [] });
  await page.locator('#component-new').click();
  await waitComponents(page, before + 1);
  const tree = await assembly(page);
  const id = tree.components.at(-1).id;
  await comp(page, id).locator('.component-name').focus();
  await page.keyboard.press('F2');
  await page.locator('#component-dialog input[name=value]').fill(name);
  await page.keyboard.press('Enter');
  await page.waitForFunction(([component, text]) => JSON.parse(document.querySelector('#status').dataset.assembly).components.find((c) => c.id === component).name === text, [id, name]);
  return id;
}
async function reparent(page, id, parentName) {
  await comp(page, id).locator('.component-more').click();
  await page.locator('#component-menu button[data-action=reparent]').click();
  const parent = await page.locator('#component-dialog option').evaluateAll((options, name) => options.find((o) => o.textContent === name).value, parentName);
  await page.locator('#component-dialog select[name=value]').selectOption(parent);
  await page.keyboard.press('Enter');
  await page.waitForFunction(([component, value]) => JSON.parse(document.querySelector('#status').dataset.assembly).components.find((c) => c.id === component).parent === value, [id, parent]);
}
// A custom physical material, added to the design (which arms it) and assigned to a component by clicking its Browser row.
async function assignMaterial(page, name, density, component) {
  await page.locator('#material-custom').evaluate((e) => { e.open = true; });
  await page.locator('#material-custom-name').fill(name);
  await page.locator('#material-custom-density').fill(String(density));
  await page.locator('#material-custom-add').click();
  await page.waitForFunction((text) => [...document.querySelectorAll('#material-design [data-material]')].some((row) => row.dataset.armed === 'true' && row.textContent.startsWith(text)), name);
  await comp(page, component).locator('.component-name').click();
  await page.waitForFunction((id) => Boolean(JSON.parse(document.querySelector('#status').dataset.materials || 'null')?.components?.[id]), component);
}

export async function exerciseComponentAnalysis(page, mode, shots) {
  await page.reload();
  await ready(page);
  // f1: 20x20x10 at the origin, f2: overlaps it by 10x10x5 = 500 mm3, f3: a second body of Frame, f4: far away.
  await box(page, { x: 0, y: 0, z: 0, l: 20, w: 20, h: 10, count: 1 });
  await box(page, { x: 10, y: 10, z: 5, l: 20, w: 20, h: 10, count: 2 });
  await box(page, { x: 60, y: 0, z: 0, l: 10, w: 10, h: 10, count: 3 });
  await box(page, { x: 100, y: 0, z: 0, l: 10, w: 10, h: 10, count: 4 });
  const total = await volume(page);
  assert.ok(Math.abs(total - 10000) < 1e-6, 'solids are separate bodies (the overlap is not merged): ' + total);
  const frame = await createComponent(page, 'Frame', ['f1', 'f3']);
  const cover = await createComponent(page, 'Cover', ['f2']);
  const far = await createComponent(page, 'Far', ['f4']);
  const group = await createComponent(page, 'Group', []);
  await reparent(page, frame, 'Group');
  await reparent(page, cover, 'Group');
  assert.equal(await comp(page, group).locator('.component-count').innerText(), '3', 'a parent aggregates nested bodies');

  // ---- Measure > Components: exact aggregates and distances over real component bodies --------------------------------
  await page.locator('#tool-measure').click();
  await page.waitForFunction(() => document.querySelector('#status').dataset.measuring === 'true');
  await page.locator('#measure-mode').selectOption('component');
  await comp(page, group).locator('.component-name').click();
  await page.waitForFunction(() => 's1.volume' in (JSON.parse(document.querySelector('#viewport').dataset.measure || '{}').rows ?? {}), null, { timeout: 60000 });
  let texts = await measureTexts(page);
  assert.match(texts['s1.volume'], /^9,?000/, 'Group = Frame (4000 + 1000) + Cover (4000), nested components included: ' + JSON.stringify(texts));
  assert.equal(texts['s1.bodies'], '3');
  await comp(page, group).locator('.component-name').click(); // clicking again deselects
  await comp(page, frame).locator('.component-name').click();
  await comp(page, far).locator('.component-name').click();
  await page.waitForFunction(() => 'results.distance' in (JSON.parse(document.querySelector('#viewport').dataset.measure || '{}').rows ?? {}), null, { timeout: 60000 });
  texts = await measureTexts(page);
  assert.match(texts['results.distance'], /^30(\.0+)? mm/, 'Frame (f1,f3) to Far (f4): the nearest solids are f3 and f4, 100 - 70 = 30 mm: ' + JSON.stringify(texts));
  assert.match(texts['s1.volume'], /^5,?000/);
  // A metadata-only change (rename) re-resolves the component reference and keeps the exact measurement.
  await comp(page, far).locator('.component-more').click();
  await page.locator('#component-menu button[data-action=rename]').click();
  await page.locator('#component-dialog input[name=value]').fill('Remote');
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => document.querySelector('#measure-sections').textContent.includes('Remote'));
  // The renamed reference is measured again asynchronously; wait for the distance row to come back.
  await page.waitForFunction(() => 'results.distance' in (JSON.parse(document.querySelector('#viewport').dataset.measure || '{}').rows ?? {}), null, { timeout: 60000 });
  assert.match((await measureTexts(page))['results.distance'], /^30/);
  // Deleting a measured component removes it from the selection instead of measuring its old bodies under another name.
  await page.locator('#measure-done').click();
  await page.waitForFunction(() => document.querySelector('#status').dataset.measuring === undefined);

  // ---- Interference between components, then Create Components from the overlap ------------------------------------
  await openMenu(page, 'inspect', 'interference');
  await page.locator('input[data-select-by=component]').click();
  await page.locator(`input[data-component="${frame}"]`).check();
  await page.locator(`input[data-component="${cover}"]`).check();
  await page.locator('#solid-analysis-compute').click();
  await page.waitForFunction(() => document.querySelector('#solid-analysis-results .interference-pairs button'), null, { timeout: 120000 });
  await settled(page);
  assert.equal(await page.locator('.interference-pairs button').count(), 1, 'only pairs across the chosen components are listed');
  assert.match(await page.locator('.interference-pairs button').innerText(), /500(\.0+)? mm³ overlap/);
  assert.equal(await page.locator('#interference-create').isDisabled(), true, 'nothing is selected yet');
  await page.locator('input[data-overlap]').check();
  const before = JSON.stringify(await features(page));
  await page.locator('#interference-create').click();
  await page.waitForFunction(() => JSON.parse(document.querySelector('#asset-panel')?.parentElement?.dataset.asset || 'null')?.ready === true, null, { timeout: 120000 });
  assert.match(await page.locator('#asset-fields').innerText(), /1 component will be created[\s\S]*500/);
  if (shots) await page.screenshot({ path: shots + '/' + mode + '-interference-components.png' });
  await page.locator('#asset-ok').click();
  await featureCount(page, 5);
  await waitComponents(page, 6);
  const made = (await features(page)).at(-1);
  assert.equal(made.type, 'import');
  assert.equal(JSON.stringify((await features(page)).slice(0, 4)), before, 'the original features are unchanged');
  await waitVolume(page, total + 500);
  const overlap = (await assembly(page)).components.find((c) => c.name.startsWith('Overlap'));
  assert.ok(overlap, 'a component named for the pair was created: ' + JSON.stringify((await assembly(page)).components));
  assert.equal((await assembly(page)).owners.filter((o) => o.component === overlap.id).length, 1);
  await page.locator('#undo').click();
  await featureCount(page, 4);
  await waitComponents(page, 5);
  await waitVolume(page, total);
  await page.locator('#redo').click();
  await featureCount(page, 5);
  await waitVolume(page, total + 500);
  await page.locator('#undo').click();
  await waitVolume(page, total);

  // ---- Centre of Mass: uniform, then the densities of the physical materials assigned to components ------------------------
  await openMenu(page, 'modify', 'material');
  await page.locator('#material-panel').waitFor({ state: 'visible' });
  await assignMaterial(page, 'Light', 1, frame);
  await assignMaterial(page, 'Heavy', 2, cover);
  await page.locator('#material-close').click();
  await page.locator('#material-panel').waitFor({ state: 'hidden' });
  await openMenu(page, 'inspect', 'centerOfMass');
  await page.locator('input[data-select-by=component]').click();
  await page.locator(`input[data-component="${frame}"]`).check();
  await page.locator(`input[data-component="${cover}"]`).check();
  await settled(page);
  await page.waitForFunction(() => /Uniform density/.test(document.querySelector('#solid-analysis-results').innerText));
  await page.locator('#com-mass-mode').selectOption('material');
  await page.waitForFunction(() => /Mass: /.test(document.querySelector('#solid-analysis-results').innerText), null, { timeout: 60000 });
  const mass = await page.locator('#solid-analysis-results [data-fact=mass]').innerText();
  // Frame: f1 4000 mm3 + f3 1000 mm3 at 1 g/cm3 = 5 g; Cover: f2 4000 mm3 at 2 g/cm3 = 8 g.
  assert.match(mass, /Mass: 13 g/);
  assert.equal(await page.locator('.com-bodies tbody tr').count(), 3);
  if (shots) await page.screenshot({ path: shots + '/' + mode + '-material-mass.png' });
  // A body with no physical material refuses, naming the body; no other density (a design default, a guess) is used.
  await page.locator('#solid-analysis-cancel').click();
  await openMenu(page, 'modify', 'material');
  await page.locator('#material-panel').waitFor({ state: 'visible' });
  await page.locator('#material-design [data-material] [data-remove]').last().click(); // Heavy, the material of Cover, is deleted
  await page.waitForFunction((id) => !JSON.parse(document.querySelector('#status').dataset.materials || 'null')?.components?.[id], cover);
  await page.locator('#material-close').click();
  await page.locator('#material-panel').waitFor({ state: 'hidden' });
  await openMenu(page, 'inspect', 'centerOfMass');
  await page.locator('input[data-select-by=component]').click();
  await page.locator(`input[data-component="${cover}"]`).check();
  await page.locator('#com-mass-mode').selectOption('material');
  await page.waitForFunction(() => /no physical material/.test(JSON.parse(document.querySelector('#viewport').dataset.solidAnalysis || 'null')?.error ?? ''), null, { timeout: 60000 });
  assert.match(await page.locator('#solid-analysis-message').innerText(), /\(in Cover\) has no physical material\. Assign one with Modify > Physical Material, or choose Uniform density\./);
  assert.equal(await page.locator('#solid-analysis-ok').isDisabled(), true);
  await page.locator('#solid-analysis-cancel').click();
  console.log('component analysis', mode, 'ok');
}
