import assert from 'node:assert/strict';
import { assembly, bodies, box, featureCount, features, projectBody, ready, sampleScreen, statusData, triangles, volume, waitVolume } from './component-inspect-helpers.js';

const comp = (page, id) => page.locator(`.component-row[data-component="${id}"]`);
const waitComponents = (page, n) => page.waitForFunction((count) => JSON.parse(document.querySelector('#status').dataset.assembly || '{"components":[]}').components.length === count, n, { timeout: 30000 });
const canUndo = (page) => page.locator('#undo').isEnabled();
const spread = (color) => Math.max(...color) - Math.min(...color);

export async function exerciseComponents(page, mode, shots) {
  await ready(page);
  await box(page, { x: 0, count: 1 });
  await box(page, { x: 40, count: 2 });
  assert.deepEqual(await bodies(page), ['f1', 'f2']);
  const solidVolume = await volume(page);
  const start = JSON.stringify(await features(page));
  assert.equal(await page.locator('.component-row').count(), 1, 'Root is the only component of a fresh document');
  assert.equal(await page.locator('.component-row[data-component=root] .component-count').innerText(), '2');
  assert.equal(await page.locator('#component-new').getAttribute('title'), 'New empty Component');

  // Create from the selected body: one metadata value, one Undo step, no geometry change.
  await page.locator('.body-row[data-body=f1]').click();
  assert.match(await page.locator('#component-new').getAttribute('title'), /1 selected body/);
  await page.locator('#component-new').click();
  await waitComponents(page, 2);
  let tree = await assembly(page);
  const frame = tree.components.find((c) => c.id !== 'root').id;
  assert.deepEqual(tree.owners, [{ body: 'f1', component: frame }]);
  assert.equal(JSON.stringify(await features(page)), start, 'component metadata never edits features');
  assert.equal(await volume(page), solidVolume);
  await page.locator('#undo').click();
  await waitComponents(page, 1);
  assert.equal((await assembly(page)).owners.length, 0, 'one Undo removes the whole component transaction');
  await page.locator('#redo').click();
  await waitComponents(page, 2);

  // Nested component for Body2 through the actions menu.
  await page.locator('.body-row[data-body=f2]').click();
  await comp(page, frame).locator('.component-more').click();
  await page.locator('#component-menu button[data-action=child]').click();
  await waitComponents(page, 3);
  tree = await assembly(page);
  const bracket = tree.components.find((c) => ![frame, 'root'].includes(c.id)).id;
  assert.equal(tree.components.find((c) => c.id === bracket).parent, frame);
  assert.deepEqual(tree.owners.find((o) => o.body === 'f2'), { body: 'f2', component: bracket });
  assert.equal(await comp(page, bracket).getAttribute('aria-level'), '3');
  assert.equal(await comp(page, frame).locator('.component-count').innerText(), '2', 'a parent counts nested bodies');

  // Assign Selected Bodies: Body1 moves from Frame into Bracket, and Undo puts it back.
  await page.locator('.body-row[data-body=f1]').click();
  await comp(page, bracket).locator('.component-more').click();
  await page.locator('#component-menu button[data-action=assign]').click();
  await page.waitForFunction(([id]) => JSON.parse(document.querySelector('#status').dataset.assembly).owners.find((o) => o.body === 'f1')?.component === id, [bracket]);
  assert.equal(await comp(page, frame).locator('.component-count').innerText(), '2', 'Frame still counts Body1 through its nested Bracket');
  await page.locator('#undo').click();
  await page.waitForFunction(([id]) => JSON.parse(document.querySelector('#status').dataset.assembly).owners.find((o) => o.body === 'f1')?.component === id, [frame]);

  // Rename through the dialog (keyboard: F2, type, Enter).
  await comp(page, frame).locator('.component-name').focus();
  await page.keyboard.press('F2');
  await page.locator('#component-dialog input[name=value]').fill('Frame');
  await page.keyboard.press('Enter');

  await page.waitForFunction((id) => JSON.parse(document.querySelector('#status').dataset.assembly).components.find((c) => c.id === id).name === 'Frame', frame);
  assert.equal(await page.locator('#component-dialog').evaluate((d) => d.open), false);

  // Component selection is recursive: Frame owns Body1 directly and Body2 through Bracket.
  await comp(page, frame).locator('.component-name').click();
  assert.deepEqual(JSON.parse(await statusData(page, 'selected')), ['f1', 'f2']);
  await comp(page, bracket).locator('.component-name').click();
  assert.deepEqual(JSON.parse(await statusData(page, 'selected')), ['f2']);

  // Colour cycling is an undoable component action; the swatch follows it.
  const before = (await assembly(page)).components.find((c) => c.id === frame).color;
  await comp(page, frame).locator('.component-swatch').click();
  await page.waitForFunction(([id, old]) => JSON.parse(document.querySelector('#status').dataset.assembly).components.find((c) => c.id === id).color !== old, [frame, before]);
  const frameColor = (await assembly(page)).components.find((c) => c.id === frame).color;
  assert.match(frameColor, /^#[0-9a-f]{6}$/);
  assert.equal(await comp(page, frame).locator('.component-swatch').evaluate((e) => getComputedStyle(e).backgroundColor), `rgb(${[1, 3, 5].map((i) => parseInt(frameColor.slice(i, i + 2), 16)).join(', ')})`);

  // Timeline swatches name the owning component of each feature.
  await page.waitForFunction(() => document.querySelectorAll('.timeline-feature .timeline-swatches').length === 2);
  assert.equal(await page.locator('.timeline-feature[data-index="0"] .timeline-swatches').getAttribute('data-components'), frame);
  assert.equal(await page.locator('.timeline-feature[data-index="1"] .timeline-swatches').getAttribute('data-components'), bracket);

  // Shift+N paints the canvas by component; the swatches stay when it is off.
  await page.mouse.move(8, 8);
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => document.querySelector('#status').dataset.selected === undefined);
  const p1 = await projectBody(page, [10, 10, 10]), p2 = await projectBody(page, [50, 10, 10]);
  const plain = await sampleScreen(page, [p1, p2]);
  assert.ok(plain.every((color) => spread(color) < 20), 'plain bodies are neutral grey: ' + JSON.stringify(plain));
  await page.keyboard.press('Shift+N');
  await page.waitForFunction(() => document.querySelector('#status').dataset.componentColors === 'true');
  assert.equal(await page.locator('#inspect-menu-componentColors').getAttribute('aria-checked'), 'true', 'the menu checkbox follows the Shift+N toggle');
  await page.mouse.move(8, 8);
  const painted = await sampleScreen(page, [p1, p2]);
  assert.ok(painted.every((color) => spread(color) > 25), 'coloured bodies: ' + JSON.stringify(painted));
  assert.notDeepEqual(painted[0], painted[1], 'two components render two colours');
  if (shots) await page.screenshot({ path: shots + '/' + mode + '-component-colors.png' });
  await page.keyboard.press('Shift+N');
  await page.waitForFunction(() => document.querySelector('#status').dataset.componentColors === undefined);
  assert.equal(await page.locator('.component-swatch').count(), 2, 'swatches remain with canvas colors off (one per component; the document row is Root, which has none, like Fusion)');
  await page.locator('#inspect-menu-button').click();
  await page.locator('#inspect-menu-componentColors').click();
  await page.waitForFunction(() => document.querySelector('#status').dataset.componentColors === 'true');
  await page.locator('#inspect-menu-button').click();
  assert.equal(await page.locator('#inspect-menu-componentColors').getAttribute('aria-checked'), 'true');
  await page.keyboard.press('Escape');
  await page.keyboard.press('Shift+N');

  // Visibility: hiding a parent hides its descendants on canvas, and shows again.
  const full = Number(await triangles(page));
  await comp(page, frame).locator('.eye-button').click();
  await page.waitForFunction(() => document.querySelector('.component-row[data-hidden="true"]'));
  await page.waitForFunction((n) => Number(document.querySelector('canvas').dataset.triangles) < n, full);
  assert.equal(await comp(page, bracket).getAttribute('data-hidden'), 'true', 'a hidden ancestor hides nested components');
  assert.equal(await volume(page), solidVolume, 'hiding never changes the accepted model');
  await comp(page, frame).locator('.eye-button').click();
  await page.waitForFunction((n) => Number(document.querySelector('canvas').dataset.triangles) === n, full);

  // Component Move runs the real Move command on the component's recursive bodies.
  await comp(page, frame).locator('.component-more').click();
  await page.locator('#component-menu button[data-action=move]').click();
  await page.waitForFunction(() => document.querySelector('#status').dataset.moving === 'true');
  // Move Object is Components (as in Fusion): one component selected, which moves its two bodies.
  assert.equal(await page.locator('#move-object').inputValue(), 'components');
  assert.equal(await page.locator('#move-selection').innerText(), '1 selected');
  await page.locator('#move-tx').fill('25');
  await ready(page);
  await page.locator('#move-ok').click();
  await featureCount(page, 3);
  const move = (await features(page)).at(-1);
  assert.equal(move.type, 'move');
  assert.deepEqual(move.bodies, ['f1', 'f2']);
  assert.deepEqual(move.t, [25, 0, 0]);
  assert.equal(await volume(page), solidVolume);
  await page.waitForFunction(() => { const b = JSON.parse(document.querySelector('#status').dataset.bodyBounds); return Math.abs(b.f1.min[0] - 25) < 1e-6 && Math.abs(b.f2.min[0] - 65) < 1e-6; });
  assert.equal(await page.locator('.timeline-feature[data-index="2"] .timeline-swatches').getAttribute('data-components'), `${frame},${bracket}`, 'a Move across two components shows both swatches');

  // Delete a component: its bodies and children move to the parent; geometry is untouched; Undo restores it.
  await comp(page, bracket).locator('.component-more').click();
  await page.locator('#component-menu button[data-action=remove]').click();
  await waitComponents(page, 2);
  assert.deepEqual((await assembly(page)).owners.find((o) => o.body === 'f2'), { body: 'f2', component: frame });
  assert.equal(await volume(page), solidVolume);
  await page.locator('#undo').click();
  await waitComponents(page, 3);
  assert.deepEqual((await assembly(page)).owners.find((o) => o.body === 'f2'), { body: 'f2', component: bracket });
  // Reparent: invalid parents (the component itself and its descendants) are not offered.
  await comp(page, frame).locator('.component-more').click();
  await page.locator('#component-menu button[data-action=reparent]').click();
  assert.deepEqual(await page.locator('#component-dialog option').evaluateAll((o) => o.map((x) => x.value)), ['root']);
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('#component-dialog').evaluate((d) => d.open), false);
  // The menu is keyboard operable: arrows move, Escape returns focus to its button.
  await comp(page, bracket).locator('.component-more').focus();
  await page.keyboard.press('Enter');
  await page.keyboard.press('ArrowDown');
  assert.equal(await page.evaluate(() => document.activeElement.dataset.action), 'child');
  await page.keyboard.press('Escape');
  assert.equal(await page.evaluate(() => document.activeElement.className), 'component-more');
  // Compact: the Insert menu scrolls and is fully keyboard reachable in a small window.
  await page.setViewportSize({ width: 420, height: 520 });
  await page.locator('#insert-menu-button').focus();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('End');
  assert.equal(await page.evaluate(() => document.activeElement.id), 'insert-menu-library');
  const last = await page.locator('#insert-menu-library').boundingBox();
  assert.ok(last.y >= 0 && last.y + last.height <= 520, 'the last Insert item is on screen when focused');
  await page.keyboard.press('Escape');
  assert.equal(await page.evaluate(() => document.activeElement.id), 'insert-menu-button');
  await page.setViewportSize({ width: 1280, height: 800 });
  console.log('components', mode, 'ok');
}
