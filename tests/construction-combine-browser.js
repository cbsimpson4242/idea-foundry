import assert from 'node:assert/strict';
import { expectTool, pointerTo } from './box-tool-browser.js';
import { originPlane } from './origin-pick.js';

// Real-input cross-feature regression: an upstream plane can make a later Combine Cut empty.
export async function exerciseConstructionCombine(page, mode = 'development') {
  await page.setViewportSize({ width: 1200, height: 800 });
  await page.reload();
  await page.waitForSelector('#status[data-state="ready"]', { timeout: 60000 });
  const status = page.locator('#status');
  const ready = () => page.waitForFunction(() => document.querySelector('#status').dataset.state === 'ready');
  const accepted = n => page.waitForFunction(n => {
    const s = document.querySelector('#status').dataset;
    return s.state === 'ready' && !s.planing && !s.combining && s.tool === 'idle' && JSON.parse(s.features || '[]').length === n;
  }, n);
  const create = async (support, height, count) => {
    await page.getByRole('button', { name: 'Create Box', exact: true }).click();
    await support.click();
    await expectTool(page, 'corner');
    // Start anywhere unobscured on the support; exact world position is then typed in the panel.
    const a = await pointerTo(page, 'XY', [-20, -15]);
    const b = await pointerTo(page, 'XY', [0, 5]);
    await page.mouse.click(a.x, a.y);
    await expectTool(page, 'size');
    await page.mouse.move(b.x, b.y, { steps: 3 });
    await page.mouse.click(b.x, b.y);
    await expectTool(page, 'edit');
    await page.locator('#panel-length').fill('20');
    await page.locator('#panel-width').fill('20');
    await page.locator('#panel-height').fill(String(height));
    await page.locator('#panel-x').fill('0');
    await page.locator('#panel-y').fill('0');
    await ready();
    await page.keyboard.press('Enter');
    await accepted(count);
    await page.mouse.move(8, 8);
  };
  await create(originPlane(page, 'XY'), 10, 1);
  await page.locator('#tool-plane').click();
  // With one body Combine is unavailable for its own reason, not because the plane command is open (command flow).
  assert.equal(await page.locator('#tool-combine').isDisabled(), true, 'one body: nothing to combine');
  assert.equal(await page.locator('#tool-combine').getAttribute('data-reason'), 'Needs two bodies');
  await originPlane(page, 'XY').click();
  await page.locator('#plane-value').fill('5');
  await ready();
  await page.keyboard.press('Enter');
  await accepted(2);
  await create(page.locator('.cplane-row .plane-row'), 20, 3);
  const input = JSON.parse(await status.getAttribute('data-features'));
  assert.deepEqual(input[2].placement, { construction: input[1].id });
  await page.locator('#tool-combine').click();
  await page.locator('#combine-operation').selectOption('cut');
  await ready();
  assert.equal(await page.locator('#tool-plane').isEnabled(), true, 'construction can follow Combine (command flow)');
  assert.equal(await page.locator('#plane-panel').isHidden(), true, 'panels are siblings, not nested');
  assert.ok(Math.abs(Number(await status.getAttribute('data-preview-volume')) - 2000) < 0.01);
  await page.locator('#combine-ok').click();
  await accepted(4);
  assert.equal(await status.getAttribute('data-bodies'), '1');
  const triangles = await page.locator('canvas').getAttribute('data-triangles');
  assert.notEqual(triangles, '0');
  const editToEmpty = async () => {
    await page.locator('.timeline-feature').nth(1).dblclick();
    await page.locator('#plane-panel').waitFor({ state: 'visible' });
    await page.locator('#plane-value').fill('0');
    await page.waitForFunction(() => {
      const s = document.querySelector('#status').dataset;
      return s.state === 'ready' && JSON.parse(s.previewFeature || 'null')?.distance === 0 && s.previewBodies === '0';
    });
    assert.equal(await page.locator('canvas').getAttribute('data-triangles'), '0', 'empty downstream Combine must not fall back to accepted geometry during a plane preview');
    assert.equal(await page.locator('canvas').getAttribute('data-planes'), '1');
  };
  await editToEmpty();
  await page.screenshot({ path: `.cache/${mode}-construction-combine-empty.png` });
  await page.keyboard.press('Escape');
  await accepted(4);
  assert.equal(await page.locator('canvas').getAttribute('data-triangles'), triangles, 'Cancel restores geometry');
  await editToEmpty();
  await page.keyboard.press('Enter');
  await accepted(4);
  assert.equal(await page.locator('canvas').getAttribute('data-triangles'), '0');
  assert.equal(await status.getAttribute('data-bodies'), null);
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await ready();
  assert.equal(await page.locator('canvas').getAttribute('data-triangles'), triangles);
  await page.getByRole('button', { name: 'Redo', exact: true }).click();
  await ready();
  assert.equal(await page.locator('canvas').getAttribute('data-triangles'), '0');
}
