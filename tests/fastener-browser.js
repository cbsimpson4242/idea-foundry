import assert from 'node:assert/strict';
import { assembly, bodies, box, cylinder, featureCount, features, openMenu, ready, statusData, waitVolume } from './component-inspect-helpers.js';
import { createProjector } from './projection.js';

const settled = (page) => page.waitForFunction(() => { const s = JSON.parse(document.querySelector('#viewport').dataset.solidAnalysis || 'null'); return s && !s.busy; }, null, { timeout: 120000 });
const stacks = (page) => page.locator('#viewport').evaluate((e) => JSON.parse(e.dataset.stacks || 'null'));
const assetReady = (page) => page.waitForFunction(() => { const d = JSON.parse(document.querySelector('#viewport').dataset.asset || 'null'); return d && d.ready && !d.busy; }, null, { timeout: 120000 });
const fill = async (page, selector, value) => { await page.locator(selector).fill(String(value)); };
async function insert(page, kind, { fields = {}, origin, axis, count, enterToCommit = false }) {
  await page.locator('#insert-menu-button').click();
  await page.locator('#insert-menu-' + kind).click();
  await page.waitForSelector('#asset-panel:not([hidden])');
  for (const [key, value] of Object.entries(fields)) await fill(page, `#asset-panel input[data-field=${key}]`, value);
  for (const [i, value] of origin.entries()) await fill(page, `#asset-panel input[data-origin="${i}"]`, value);
  for (const [i, value] of axis.entries()) await fill(page, `#asset-panel input[data-axis="${i}"]`, value);
  await assetReady(page);
  if (enterToCommit) { await page.locator('#asset-panel input[data-origin="2"]').focus(); await page.keyboard.press('Enter'); } else await page.locator('#asset-ok').click();
  await featureCount(page, count);
}
const analysisRows = (page) => page.locator('.analysis-row').evaluateAll((rows) => rows.map((r) => [r.dataset.status, r.querySelector('.analysis-name').textContent]));

export async function exerciseFasteners(page, mode, shots) {
  await ready(page);
  await box(page, { x: 0, y: 0, z: 0, l: 40, w: 30, h: 6, count: 1 });
  await cylinder(page, { x: 20, y: 15, z: -2, d: 5.4, h: 10, op: 'cut', count: 2 });
  const plateVolume = 40 * 30 * 6 - Math.PI * 2.7 * 2.7 * 6;
  await waitVolume(page, plateVolume);

  // Insert > Custom Bolt asks for the criteria: a blank minimum engagement is an error, never zero; an invalid axis is refused.
  await page.locator('#insert-menu-button').click();
  await page.locator('#insert-menu-bolt').click();
  await page.waitForSelector('#asset-panel:not([hidden])');
  assert.match(await page.locator('#asset-message').innerText(), /Enter Minimum engagement/);
  assert.equal(await page.locator('#asset-ok').isDisabled(), true);
  await fill(page, '#asset-panel input[data-field=minimumEngagement]', 4);
  await assetReady(page);
  await fill(page, '#asset-panel input[data-axis="2"]', 0);
  await page.waitForFunction(() => /nonzero axis/.test(document.querySelector('#asset-message').innerText));
  assert.equal(await page.locator('#asset-ok').isDisabled(), true);
  await page.keyboard.press('Escape');
  await page.waitForSelector('#asset-panel', { state: 'hidden' });
  assert.equal((await features(page)).length, 2, 'Escape leaves the document unchanged');

  // Placement can be picked from the model: clicking the hole's rim fills origin and axis from the real circular edge.
  await page.locator('#insert-menu-button').click();
  await page.locator('#insert-menu-washer').click();
  await page.waitForSelector('#asset-panel:not([hidden])');
  await page.locator('#asset-pick').click();
  const project = await createProjector(page);
  const rim = project([22.7, 15, 6]);
  await page.mouse.click(rim.x, rim.y);
  await page.waitForFunction(() => Math.abs(Number(document.querySelector('#asset-panel input[data-origin="0"]').value) - 20) < 0.05, null, { timeout: 30000 });
  const picked = await page.locator('#asset-panel input[data-origin]').evaluateAll((inputs) => inputs.map((i) => Number(i.value)));
  assert.ok(Math.abs(picked[0] - 20) < 0.05 && Math.abs(picked[1] - 15) < 0.05 && Math.abs(picked[2] - 6) < 0.05, 'the hole centre on the plate top: ' + picked);
  const pickedAxis = await page.locator('#asset-panel input[data-axis]').evaluateAll((inputs) => inputs.map((i) => Number(i.value)));
  assert.ok(Math.abs(pickedAxis[0]) < 1e-6 && Math.abs(pickedAxis[1]) < 1e-6 && Math.abs(Math.abs(pickedAxis[2]) - 1) < 1e-6, 'the hole axis is vertical: ' + pickedAxis);
  assert.match(await page.locator('#asset-panel').innerText(), /Placed from a picked circular edge/);
  await page.keyboard.press('Escape');
  await page.waitForSelector('#asset-panel', { state: 'hidden' });
  // A washer, a bolt (head up, shaft down through the hole) and a nut under the plate. The bolt goes in with Enter.
  await insert(page, 'washer', { origin: [20, 15, 6], axis: [0, 0, 1], count: 3 });
  await insert(page, 'bolt', { fields: { minimumEngagement: 4 }, origin: [20, 15, 7], axis: [0, 0, -1], count: 4, enterToCommit: true });
  await insert(page, 'nut', { origin: [20, 15, -4], axis: [0, 0, 1], count: 5 });
  const hardware = (await features(page)).slice(2);
  assert.deepEqual(hardware.map((f) => f.spec.kind), ['washer', 'bolt', 'nut']);
  assert.equal(hardware[1].spec.minimumEngagement, 4);
  assert.equal((await assembly(page)).components.filter((c) => /^Custom/.test(c.name)).length, 3, 'each fastener became a component');
  assert.match(await page.locator('.body-row[data-body=f4]').getAttribute('title'), /custom bolt/);
  if (shots) await page.screenshot({ path: shots + '/' + mode + '-fasteners.png' });

  // No stack without hardware is "green": the only message is the explicit one. Here a valid stack.
  await openMenu(page, 'inspect', 'fastenerStack');
  await page.waitForSelector('#solid-analysis-panel:not([hidden])');
  assert.equal(await page.locator('#solid-analysis-compute').innerText(), 'Analyze');
  await page.locator('#solid-analysis-compute').click();
  await page.waitForFunction(() => document.querySelector('#solid-analysis-results [data-fact=stacks]'), null, { timeout: 120000 });
  await settled(page);
  let text = await page.locator('#solid-analysis-results').innerText();
  assert.match(text, /1 stack · 0 with issues · 0 unclassified/);
  assert.equal(await page.locator('.stack').getAttribute('data-status'), 'ok');
  assert.match(text, /thread overlap 4 mm \(required 4 mm\)/);
  assert.match(text, /Members: .*/);
  const members = (await page.locator('.stack-members').innerText());
  assert.ok(members.split(',').length >= 4, 'bolt seat, washer, plate and nut: ' + members);
  await page.locator('[data-stack-row]').click();
  assert.equal(await statusData(page, 'selected'), null);
  assert.equal(await page.locator('[data-stack-row]').getAttribute('aria-pressed'), 'true');
  if (shots) await page.screenshot({ path: shots + '/' + mode + '-stack-valid.png' });
  await page.locator('#solid-analysis-ok').click();
  await page.waitForFunction(() => document.querySelectorAll('.analysis-row').length === 1);
  assert.deepEqual(await analysisRows(page), [['current', 'Fastener Stack Analysis 1']]);
  await page.waitForFunction(() => document.querySelector('#viewport').dataset.stacks);
  assert.deepEqual(await stacks(page), [['analysis-1:f4', 'ok']]);

  // A retained stack hides while another command is active, and returns afterwards.
  await page.locator('.body-row[data-body=f5]').click();
  await page.locator('#tool-move').click();
  await page.waitForFunction(() => document.querySelector('#status').dataset.moving === 'true');
  assert.equal(await stacks(page), null, 'hidden during Move');
  await page.locator('#move-cancel').click();
  await page.waitForFunction(() => document.querySelector('#viewport').dataset.stacks);

  // Mismatched pitch (edit the nut from the Timeline) is an issue; the retained item recomputes with the document.
  await page.locator('.timeline-feature[data-index="4"]').dblclick();
  await page.waitForSelector('#asset-panel:not([hidden])');
  await fill(page, '#asset-panel input[data-field=pitch]', 0.75);
  await assetReady(page);
  await page.locator('#asset-ok').click();
  await featureCount(page, 5);
  assert.equal((await features(page))[4].spec.pitch, 0.75);
  await page.locator('.analysis-row .analysis-name').click();
  await page.locator('#solid-analysis-compute').click();
  await page.waitForFunction(() => /threadMismatch|Nominal diameter, pitch or thread hand/.test(document.querySelector('#solid-analysis-results').innerText), null, { timeout: 120000 });
  assert.equal(await page.locator('.stack').getAttribute('data-status'), 'issues');
  await page.locator('#solid-analysis-cancel').click();
  // Undo the pitch edit: the stack is valid again without re-creating anything.
  await page.locator('#undo').click();
  await page.waitForFunction(() => JSON.parse(document.querySelector('#status').dataset.features)[4].spec.pitch === 0.8, null, { timeout: 60000 });
  await ready(page);

  // A second bolt with no nut gives an issue and Issues-only hides the good stack. The Advanced distance changes what is found.
  await insert(page, 'bolt', { fields: { minimumEngagement: 4 }, origin: [100, 15, 7], axis: [0, 0, -1], count: 6 });
  await page.locator('.analysis-row .analysis-name').click();
  await page.locator('#solid-analysis-compute').click();
  await page.waitForFunction(() => document.querySelectorAll('.stack').length === 2, null, { timeout: 120000 });
  assert.deepEqual(await page.locator('.stack').evaluateAll((s) => s.map((x) => x.dataset.status).sort()), ['issues', 'ok']);
  assert.match(await page.locator('.stack[data-status=issues]').innerText(), /No coaxial mating nut/);
  await page.locator('#stack-issues-only').check();
  await page.waitForFunction(() => document.querySelectorAll('.stack').length === 1);
  assert.equal(await page.locator('.stack').getAttribute('data-status'), 'issues');
  await page.locator('#stack-issues-only').uncheck();
  // Move the nut away along the axis: a gap, then not detected at all with a short Advanced distance.
  await page.locator('#solid-analysis-cancel').click();
  await page.keyboard.press('Escape');
  await page.locator('.body-row[data-body=f5]').click();
  await page.keyboard.press('m');
  await page.waitForFunction(() => document.querySelector('#status').dataset.moving === 'true');
  await page.locator('#move-tz').fill('-3');
  await ready(page);
  await page.locator('#move-ok').click();
  await featureCount(page, 7);
  await page.locator('.analysis-row .analysis-name').click();
  await page.locator('#solid-analysis-compute').click();
  await page.waitForFunction(() => /No continuous bearing-contact path/.test(document.querySelector('#solid-analysis-results').innerText), null, { timeout: 120000 });
  await page.locator('#solid-analysis-cancel').click();
  // A bolt whose protrusion criterion is not met reports a short bolt (the tip beyond the nut is 9 mm; require 10).
  await page.locator('.timeline-feature[data-index="3"]').dblclick();
  await page.waitForSelector('#asset-panel:not([hidden])');
  await fill(page, '#asset-panel input[data-field=minimumProtrusion]', 10);
  await assetReady(page);
  await page.locator('#asset-ok').click();
  await featureCount(page, 7);
  await page.locator('.analysis-row .analysis-name').click();
  await page.locator('#solid-analysis-compute').click();
  await page.waitForFunction(() => /Tip protrusion is below the explicitly specified requirement/.test(document.querySelector('.stack[data-status=issues]')?.innerText ?? ''), null, { timeout: 120000 });
  await page.locator('#solid-analysis-cancel').click();
  await page.locator('#undo').click();
  await page.waitForFunction(() => JSON.parse(document.querySelector('#status').dataset.features)[3].spec.minimumProtrusion === undefined, null, { timeout: 60000 });
  await ready(page);
  // Push the nut 2 mm past the bolt tip: still detected at 1 x nominal diameter, not at 0.1 x (Advanced engagement detection).
  await page.keyboard.press('Escape');
  await page.locator('.body-row[data-body=f5]').click();
  await page.keyboard.press('m');
  await page.waitForFunction(() => document.querySelector('#status').dataset.moving === 'true');
  await page.locator('#move-tz').fill('-12');
  await ready(page);
  await page.locator('#move-ok').click();
  await featureCount(page, 8);
  await page.locator('.analysis-row .analysis-name').click();
  await page.locator('#solid-analysis-compute').click();
  await page.waitForFunction(() => /Thread overlap is below/.test(document.querySelector('#solid-analysis-results').innerText), null, { timeout: 120000 });
  assert.doesNotMatch(await page.locator('.stack').first().innerText(), /No coaxial mating nut/);
  await page.locator('#stack-advanced summary').click();
  await fill(page, '#stack-factor', 0.1);
  await page.locator('#stack-factor').blur();
  await page.locator('#solid-analysis-compute').click();
  await page.waitForFunction(() => /No coaxial mating nut/.test(document.querySelector('.stack[data-status=issues]')?.innerText ?? '') && !/Thread overlap is below/.test(document.querySelector('#solid-analysis-results').innerText), null, { timeout: 120000 });
  await page.locator('#solid-analysis-cancel').click();

  // An arbitrary shape edit (a Cut through the first bolt) drops its hardware identity: the retained stack is out of date, never green.
  await box(page, { x: 18, y: 13, z: -10, l: 4, w: 4, h: 6, op: 'cut', count: 9 });
  await page.waitForSelector('.analysis-row[data-status=stale]');
  assert.match(await page.locator('.analysis-row .analysis-name').getAttribute('title'), /Out of date: a selected item no longer exists/);
  await page.locator('#undo').click();
  await featureCount(page, 8);
  await page.waitForSelector('.analysis-row[data-status=current]');

  // Undo past the bolt insertion makes the retained stack out of date (never silently green); Redo restores it.
  for (let i = 0; i < 5; i++) { await page.locator('#undo').click(); await ready(page); }
  await featureCount(page, 3);
  await page.waitForSelector('.analysis-row[data-status=stale]');
  await page.locator('#redo').click();
  await featureCount(page, 4);
  await page.waitForSelector('.analysis-row[data-status=stale]');
  for (let i = 0; i < 4; i++) { await page.locator('#redo').click(); await ready(page); }
  await featureCount(page, 8);
  await page.waitForSelector('.analysis-row[data-status=current]');
  // Delete removes the retained item; the hardware stays.
  await page.locator('.analysis-row button[aria-label^="Delete"]').click();
  await page.waitForFunction(() => document.querySelectorAll('.analysis-row').length === 0);
  assert.equal((await features(page)).length, 8);
  console.log('fasteners', mode, 'ok');
}
