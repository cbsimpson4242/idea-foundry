import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { armFileChooser } from './file-chooser.js';
import { assembly, openMenu, ready } from './component-inspect-helpers.js';

const review = (page) => page.locator('#design-advice-review').evaluate((e) => JSON.parse(e.dataset.review || 'null'));
const FIXTURE = fileURLToPath(new URL('./fixtures/plastic-rules-v9.foundry.json', import.meta.url));
const STARTING = { nominalThickness: 2, minThickness: 1, maxThickness: 3, maxVariationPct: 25, minDraft: 1, knifeGap: 0.5 };
const thresholds = (page) => page.evaluate((keys) => Object.fromEntries(keys.map((k) => [k, Number(document.querySelector('#manufacturing-' + k).value)])), Object.keys(STARTING));
async function type(page, values) {
  // Widest range first, so every intermediate set stays valid (min <= nominal <= max).
  for (const key of ['maxThickness', 'minThickness', 'nominalThickness', 'maxVariationPct', 'minDraft', 'knifeGap']) {
    if (!(key in values)) continue;
    await page.locator('#manufacturing-' + key).fill(String(values[key]));
    await page.locator('#manufacturing-' + key).blur();
  }
}

// Plastic Rules are gone. A project saved with plasticRule assignments (and a rule library left in this browser's storage) still opens
// without error, the rules are ignored, and Design Advice judges the body by the thresholds typed in its own panel: they start as
// editable generic values, a finished review is obsolete once the geometry it describes leaves the model, and Reanalyze can use new ones.
export async function exerciseComponentAdvice(page, mode) {
  await page.evaluate(() => {
    localStorage.removeItem('idea-foundry.last-values');
    // What an earlier version left behind: never read now.
    localStorage.setItem('idea-foundry.plastic-rules.v1', JSON.stringify({ rules: [{ id: 'plastic-rule-1', name: 'Alpha', material: 'Old', nominalThickness: 13, minThickness: 12, maxThickness: 15, maxVariationPct: 10, minDraft: 2, knifeGap: 5 }], defaultId: 'plastic-rule-1', assignments: [] }));
  });
  await page.reload();
  await ready(page);
  // Open through the plain file input, as in browsers without the File System Access pickers.
  await page.evaluate(() => { delete window.showSaveFilePicker; delete window.showOpenFilePicker; });
  await armFileChooser(page);
  const chooser = page.waitForEvent('filechooser');
  await page.locator('#file-menu-button').click();
  await page.locator('#file-open').click();
  await (await chooser).setFiles(FIXTURE);
  await page.waitForFunction(() => JSON.parse(document.querySelector('#status').dataset.features || '[]').length === 1 && document.querySelector('#status').dataset.state === 'ready', null, { timeout: 60000 });
  const known = await assembly(page);
  assert.deepEqual(known.components.map((c) => c.name), ['Root', 'Shell'], 'the components of the old project open');
  assert.ok(known.components.every((c) => !('plasticRule' in c)), 'their plasticRule assignments are ignored');
  assert.deepEqual(known.owners, [{ body: 'f1', component: 'component-1' }]);
  assert.equal(await page.locator('.component-rule').count(), 0, 'no rule mark in the Browser');
  assert.ok(!(await page.locator('#browser').innerText()).includes('Plastic'), 'nothing about Plastic Rules in the Browser');
  await page.locator('.component-row[data-component="component-1"] .component-more').click();
  await page.waitForSelector('#component-menu:not([hidden])');
  assert.doesNotMatch(await page.locator('#component-menu').innerText(), /Rule/, 'the component menu has no Plastic Rule item');
  assert.equal(await page.locator('#component-menu [data-action=rule]').count(), 0);
  await page.keyboard.press('Escape');

  // Design Advice with the panel's thresholds: the starting values first, then this part's.
  await openMenu(page, 'inspect', 'designAdvice');
  await page.locator('input[data-body=f1]').check();
  assert.deepEqual(await thresholds(page), STARTING, 'generic starting values (the old library is not read)');
  assert.match(await page.locator('#advice-thresholds-note').innerText(), /Editable starting values/);
  const part = { nominalThickness: 13, minThickness: 12, maxThickness: 15, maxVariationPct: 10, minDraft: 2, knifeGap: 5 };
  await type(page, part);
  assert.deepEqual(await thresholds(page), part);
  assert.equal(await page.locator('#solid-analysis-compute').isDisabled(), false);
  await page.locator('#solid-analysis-compute').click();
  await page.waitForSelector('#design-advice-review:not([hidden])', { timeout: 120000 });
  let result = await review(page);
  assert.deepEqual(result.thresholds, part, 'judged by the panel thresholds');
  assert.equal(result.stale, false);
  assert.ok(result.summary.thickness > 0, 'a 10 mm tall box is thinner than the 12 mm minimum somewhere');
  assert.match(await page.locator('#advice-coverage').innerText(), /^Nominal 13 mm \(12–15 mm\) · variation ≤ 10% · draft ≥ 2° · knife gap 5 mm/);

  // Reanalyze starts from the thresholds of the review; new ones replace them.
  await page.locator('#advice-reanalyze').click();
  await page.waitForSelector('#solid-analysis-panel:not([hidden])');
  assert.deepEqual(await thresholds(page), part, 'Reanalyze keeps the thresholds of the review');
  const looser = { nominalThickness: 15, minThickness: 5, maxThickness: 25 };
  await type(page, looser);
  await page.locator('#solid-analysis-compute').click();
  await page.waitForFunction((want) => { const r = JSON.parse(document.querySelector('#design-advice-review').dataset.review || 'null'); return r && !r.stale && r.thresholds.minThickness === want; }, looser.minThickness, { timeout: 120000 });
  result = await review(page);
  assert.deepEqual(result.thresholds, { ...part, ...looser });
  assert.equal(result.summary.thickness, 0, 'every sampled wall (10 to 20 mm) lies within 5 to 25 mm');

  // A finished review is passive: the timeline stays available, and moving the marker makes the review obsolete because it describes geometry
  // that is no longer in the model. Coming back does not revive it; Reanalyze judges the model on screen.
  assert.equal(await page.locator('#timeline-back').isEnabled(), true, 'a finished review does not lock the timeline');
  await page.locator('#timeline-back').click();
  await page.waitForFunction(() => JSON.parse(document.querySelector('#design-advice-review').dataset.review).stale === true, null, { timeout: 60000 });
  await page.locator('#timeline-forward').click();
  await page.waitForFunction(() => document.querySelector('#timeline').dataset.position === '1' && document.querySelector('#timeline').dataset.busy === 'false', null, { timeout: 60000 });
  assert.match(await page.locator('#advice-review-status').innerText(), /Reanalyze required/);
  await page.locator('#advice-review-close').click();
  console.log('component advice', mode, 'ok');
}
