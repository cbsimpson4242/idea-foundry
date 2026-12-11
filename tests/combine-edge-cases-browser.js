import assert from 'node:assert/strict';
import { createProjector } from './projection.js';
import { expectTool, pointerTo } from './box-tool-browser.js';
import { originPlane } from './origin-pick.js';

// Selection must refer to the input bodies, not the fused preview, and a valid empty
// Cut must be drawn as empty rather than falling back to the accepted input mesh.
export async function exerciseCombineEdgeCases(page, mode = 'development') {
  const failures = [];
  const check = (label, callback) => { try { callback(); } catch (error) { failures.push(`${label}: ${error.message}`); } };
  const status = page.locator('#status');
  const reset = async () => {
    await page.reload();
    await page.waitForSelector('#status[data-state="ready"]', { timeout: 60000 });
  };
  const create = async (a, b, height = 25) => {
    await page.getByRole('button', { name: 'Create Box', exact: true }).click();
    await originPlane(page, 'XY').click();
    const first = await pointerTo(page, 'XY', a);
    await page.mouse.click(first.x, first.y);
    await expectTool(page, 'size');
    const second = await pointerTo(page, 'XY', b);
    await page.mouse.move(second.x, second.y, { steps: 3 });
    await page.mouse.click(second.x, second.y);
    await expectTool(page, 'edit');
    await page.getByLabel('Height', { exact: true }).fill(String(height));
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => document.querySelector('#status').dataset.state === 'ready' && document.querySelector('#status').dataset.tool === 'idle');
  };
  const combine = () => page.getByRole('button', { name: 'Combine', exact: true }).click();
  const preview = async operation => {
    await page.waitForFunction(op => {
      const s = document.querySelector('#status');
      return s.dataset.state === 'ready' && JSON.parse(s.dataset.previewFeature || 'null')?.operation === op;
    }, operation, { timeout: 15000 });
  };
  await reset();
  await create([0, 0], [30, 20]);
  await create([20, 0], [50, 20]);
  await combine();
  await preview('join');
  const at = (await createProjector(page))([40, 10, 25]);
  await page.mouse.click(at.x, at.y);
  const toolText = await page.locator('#combine-tools').innerText();
  check('canvas input-body identity', () => assert.equal(toolText, 'Select', 'clicking the original tool toggles it off, not the fused target'));
  await page.keyboard.press('Escape');

  // Intersect and Keep Tools must survive confirmation, not only a transient preview.
  await combine();
  await page.getByLabel('Combine Operation', { exact: true }).selectOption('intersect');
  await page.getByLabel('Keep Tools', { exact: true }).check();
  await preview('intersect');
  await page.locator('#combine-ok').click();
  await page.waitForFunction(() => {
    const s = document.querySelector('#status');
    return s.dataset.state === 'ready' && !s.dataset.combining && JSON.parse(s.dataset.features || '[]').length === 3;
  });
  assert.equal(await status.getAttribute('data-bodies'), '2');
  assert.ok(Math.abs(Number(await status.getAttribute('data-volume')) - 20000) < 0.5);
  const stored = JSON.parse(await status.getAttribute('data-features')).at(-1);
  assert.equal(stored.operation, 'intersect');
  assert.equal(stored.keep, true);
  await page.keyboard.press('Control+z');
  await page.waitForFunction(() => JSON.parse(document.querySelector('#status').dataset.features || '[]').length === 2 && document.querySelector('#status').dataset.state === 'ready');
  assert.ok(Math.abs(Number(await status.getAttribute('data-volume')) - 30000) < 0.5);
  await page.keyboard.press('Control+y');
  await page.waitForFunction(() => JSON.parse(document.querySelector('#status').dataset.features || '[]').length === 3 && document.querySelector('#status').dataset.state === 'ready');
  assert.ok(Math.abs(Number(await status.getAttribute('data-volume')) - 20000) < 0.5);

  await reset();
  await create([0, 0], [30, 20]);
  await create([0, 0], [30, 20], 50);
  await combine();
  await preview('join');
  await page.getByLabel('Combine Operation', { exact: true }).selectOption('cut');
  await preview('cut');
  const triangles = await page.locator('canvas').getAttribute('data-triangles');
  const volume = await status.getAttribute('data-preview-volume');
  const count = await status.getAttribute('data-preview-bodies');
  check('empty Cut rendering', () => assert.equal(triangles, '0', 'a successful Cut consuming all bodies must draw no input geometry'));
  check('empty Cut preview volume', () => assert.equal(volume, '0'));
  check('empty Cut preview body count', () => assert.equal(count, '0'));
  await page.screenshot({ path: `.cache/${mode}-combine-empty-preview.png` });
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => document.querySelector('#status').dataset.combining !== 'true');
  assert.equal(await page.locator('canvas').getAttribute('data-triangles'), '24', 'Cancel restores both input bodies');
  await combine();
  await page.getByLabel('Combine Operation', { exact: true }).selectOption('cut');
  await preview('cut');
  await page.locator('#combine-ok').click();
  await page.waitForFunction(() => {
    const s = document.querySelector('#status');
    return s.dataset.state === 'ready' && !s.dataset.combining && JSON.parse(s.dataset.features || '[]').length === 3;
  });
  assert.equal(await page.locator('canvas').getAttribute('data-triangles'), '0');
  await page.keyboard.press('Control+z');
  await page.waitForFunction(() => document.querySelector('canvas').dataset.triangles === '24');
  await page.keyboard.press('Control+y');
  await page.waitForFunction(() => document.querySelector('canvas').dataset.triangles === '0');
  assert.deepEqual(failures, [], 'Combine input-selection and empty-preview regressions');
}
