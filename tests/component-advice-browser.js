import assert from 'node:assert/strict';
import { assembly, box, openMenu, ready } from './component-inspect-helpers.js';

const review = (page) => page.locator('#design-advice-review').evaluate((e) => JSON.parse(e.dataset.review || 'null'));
async function makeRule(page, name) {
  await page.locator('#plastic-new').click();
  for (const [key, value] of Object.entries({ name, material: 'Explicit test plastic', nominalThickness: 13, minThickness: 12, maxThickness: 15, maxVariationPct: 10, minDraft: 2, knifeGap: 5 })) await page.locator('#plastic-' + key).fill(String(value));
  await page.locator('#plastic-save').click();
}

// Design Advice judges a body by the plastic rule of its component: the nearest explicit rule wins, a missing explicit rule is an
// error rather than a silent fallback, and changing the assignment makes a finished review obsolete until it is reanalyzed.
export async function exerciseComponentAdvice(page, mode) {
  await page.evaluate(() => localStorage.removeItem('idea-foundry.plastic-rules.v1'));
  await page.reload();
  await ready(page);
  await box(page, { x: 0, y: 0, z: 0, l: 20, w: 20, h: 10, count: 1 });
  await page.locator('.body-row[data-body=f1]').click();
  await page.locator('#component-new').click();
  await page.waitForFunction(() => JSON.parse(document.querySelector('#status').dataset.assembly).components.length === 2);
  const shell = (await assembly(page)).components.at(-1).id;
  await page.locator('#plastic-rules-button').click();
  await makeRule(page, 'Alpha');
  await makeRule(page, 'Beta');
  const rules = Object.fromEntries(await page.locator('#plastic-default option').evaluateAll((o) => o.filter((x) => x.value).map((x) => [x.textContent, x.value])));
  await page.locator(`select[data-component-rule="${shell}"]`).selectOption(rules.Beta);
  await page.locator('#plastic-done').click();

  await openMenu(page, 'inspect', 'designAdvice');
  await page.locator('input[data-body=f1]').check();
  assert.match(await page.locator('#advice-assigned-rule').innerText(), /Beta/, 'the body’s component rule, not the design default (Alpha)');
  await page.locator('#solid-analysis-compute').click();
  await page.waitForSelector('#design-advice-review:not([hidden])', { timeout: 120000 });
  assert.equal((await review(page)).rule.name, 'Beta');
  assert.equal((await review(page)).stale, false);

  // Changing the component's rule clears the finished review; Reanalyze judges with the new rule.
  await page.locator('#plastic-rules-button').click();
  await page.locator(`select[data-component-rule="${shell}"]`).selectOption('');
  await page.locator('#plastic-done').click();
  await page.waitForFunction(() => JSON.parse(document.querySelector('#design-advice-review').dataset.review).stale === true);
  assert.match(await page.locator('#advice-review-status').innerText(), /Reanalyze required/);
  await page.locator('#advice-reanalyze').click();
  await page.waitForSelector('#solid-analysis-panel:not([hidden])');
  assert.match(await page.locator('#advice-assigned-rule').innerText(), /Alpha/, 'inheriting falls back to the design default');
  await page.locator('#solid-analysis-compute').click();
  await page.waitForFunction(() => JSON.parse(document.querySelector('#design-advice-review').dataset.review).rule.name === 'Alpha' && JSON.parse(document.querySelector('#design-advice-review').dataset.review).stale === false, null, { timeout: 120000 });
  // A finished review is passive: the timeline stays available, and moving the marker makes the review obsolete because it describes geometry
  // that is no longer in the model. Coming back does not revive it; Reanalyze judges the model on screen.
  assert.equal(await page.locator('#timeline-back').isEnabled(), true, 'a finished review does not lock the timeline');
  await page.locator('#timeline-back').click();
  await page.waitForFunction(() => JSON.parse(document.querySelector('#design-advice-review').dataset.review).stale === true, null, { timeout: 60000 });
  await page.locator('#timeline-forward').click();
  await page.waitForFunction(() => document.querySelector('#timeline').dataset.position === '1' && document.querySelector('#timeline').dataset.busy === 'false', null, { timeout: 60000 });
  assert.match(await page.locator('#advice-review-status').innerText(), /Reanalyze required/);
  await page.locator('#advice-review-close').click();

  // An explicit assignment whose rule was deleted is an error, never the default.
  await page.locator('#plastic-rules-button').click();
  await page.locator(`select[data-component-rule="${shell}"]`).selectOption(rules.Beta);
  await page.locator(`[data-delete-rule="${rules.Beta}"]`).click();
  await page.locator('#plastic-done').click();
  await openMenu(page, 'inspect', 'designAdvice');
  await page.locator('input[data-body=f1]').check();
  await page.waitForFunction(() => /assigned plastic rule is missing/.test(document.querySelector('#solid-analysis-message').innerText));
  assert.equal(await page.locator('#solid-analysis-compute').isDisabled(), true, 'Analyze refuses instead of using the default');
  assert.equal(await page.locator('#design-advice-review').isVisible(), false);
  await page.locator('#solid-analysis-cancel').click();
  console.log('component advice', mode, 'ok');
}
