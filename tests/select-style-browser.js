import assert from 'node:assert/strict';

// Compare the actual neighboring menu rather than hardcoding a second visual system.
export async function exerciseSelectStyle(page, mode) {
  const bar = page.locator('#select-bar');
  const trigger = page.locator('#select-menu-button');
  const properties = ['fontFamily', 'fontSize', 'fontWeight', 'color', 'padding', 'gap', 'borderWidth', 'borderRadius', 'backgroundColor'];
  const style = (locator, props = properties) => locator.evaluate((el, keys) => {
    const css = getComputedStyle(el);
    return Object.fromEntries(keys.map(key => [key, css[key]]));
  }, props);
  await page.locator('#inspect-menu-button').click();
  const inspectRow = page.locator('#inspect-menu button').first();
  const reference = await style(inspectRow);
  const referenceHeight = (await inspectRow.boundingBox()).height;
  const iconStyle = await style(inspectRow.locator('svg'), ['width', 'height']);
  const shell = await style(page.locator('#inspect-menu'), ['padding', 'backgroundColor', 'borderColor', 'borderRadius', 'boxShadow']);
  const separator = await style(page.locator('#inspect-menu hr'), ['margin', 'borderTop']);
  const disabled = await style(page.locator('#inspect-menu button:disabled').first(), ['opacity']);
  await page.screenshot({path: `.cache/select-style-handoff/inspect-${mode}.png`});
  await trigger.click();
  assert.deepEqual(await style(bar, Object.keys(shell)), shell);
  const rows = bar.locator('.select-filter');
  assert.equal(await rows.count(), 8, 'six selection kinds and the Construction and Canvases filters');
  const rects = [];
  for (const row of await rows.all()) {
    await page.mouse.move(8, 8);
    assert.deepEqual(await style(row), reference, 'filter uses Inspect typography, padding and unfilled row styling');
    assert.deepEqual(await style(row.locator('svg')), await style(inspectRow.locator('svg')), 'icons inherit shared styling');
    assert.deepEqual(await style(row.locator('svg'), ['width', 'height']), iconStyle);
    const rect = await row.boundingBox();
    rects.push(rect);
    assert.equal(rect.height, referenceHeight, 'row height matches Inspect');
    assert.equal(await row.getAttribute('aria-pressed'), 'true');
    assert.equal(await row.locator('.select-check').evaluate(el => getComputedStyle(el).visibility), 'visible');
    assert.equal(await row.locator('.select-check').getAttribute('aria-hidden'), 'true');
  }
  for (let i = 1; i < rects.length; i++) {
    assert.equal(rects[i].x, rects[0].x);
    assert.equal(rects[i].width, rects[0].width);
    assert.equal(rects[i].y, rects[i - 1].y + rects[i - 1].height, 'contiguous vertical rows');
  }
  assert.ok((await bar.boundingBox()).width < 250, 'compact menu replaces 330px panel');
  assert.deepEqual(await style(bar.locator('hr').first(), Object.keys(separator)), separator);
  assert.deepEqual(await style(page.locator('#select-clear'), ['opacity']), disabled);
  await rows.first().hover();
  const hover = await style(rows.first(), ['backgroundColor']);
  await page.locator('#inspect-menu-button').click();
  const enabledInspect = page.locator('#inspect-menu button:not(:disabled)').first();
  await enabledInspect.hover();
  assert.deepEqual(await style(enabledInspect, ['backgroundColor']), hover, 'same hover token');
  await enabledInspect.focus();
  await page.keyboard.press('Tab');
  // Native keyboard focus uses the global focus-visible treatment.
  await trigger.focus();
  await page.keyboard.press('ArrowDown');
  assert.equal(await rows.first().evaluate(el => el === document.activeElement && el.matches(':focus-visible')), true);
  const focus = await style(rows.first(), ['outlineStyle', 'outlineWidth', 'outlineColor']);
  assert.equal(focus.outlineStyle, 'solid');
  assert.equal(focus.outlineWidth, '2px');
  await page.screenshot({path: `.cache/select-style-handoff/select-${mode}-focus.png`});
  await rows.first().click();
  assert.equal(await rows.first().getAttribute('aria-pressed'), 'false');
  assert.equal(await rows.first().locator('.select-check').evaluate(el => getComputedStyle(el).visibility), 'hidden');
  await page.locator('#select-through').click();
  assert.equal(await page.locator('#select-through').getAttribute('aria-pressed'), 'true');
  assert.equal(await page.locator('#select-through .select-check').evaluate(el => getComputedStyle(el).visibility), 'visible');
  await page.mouse.move(8, 8);
  await page.screenshot({path: `.cache/select-style-handoff/select-${mode}-mixed.png`});
  await trigger.click();
  await trigger.click();
  assert.equal(await rows.first().getAttribute('aria-pressed'), 'false', 'filter persists on reopen');
  await rows.first().click();
  await page.locator('#select-through').click();
  await page.mouse.move(8, 8);
  await page.screenshot({path: `.cache/select-style-handoff/select-${mode}-default.png`});
  await page.keyboard.press('Escape');
  assert.equal(await bar.isVisible(), false);
  console.log(`PASS ${mode}: Select layout matches Inspect; eight icon-label-check rows, disabled, hover, focus, checkmark states and persistence`);
}
