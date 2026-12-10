import assert from 'node:assert/strict';
import { createProjector } from './projection.js';
import { expectTool, pickPlane, pointerTo } from './box-tool-browser.js';

// Fillet and chamfer with the real mouse and keyboard: click an edge and one handle appears, on the line bisecting the two
// faces that meet there (as in Plasticity); dragging it out makes an equal fillet. A second size typed in the panel brings
// the two handles A and B, one along each face; switch Fillet / Chamfer; type the sizes; Enter makes one `round` feature;
// clicking a face the round made (or its timeline tile) brings the handles back.
// Read-only hooks: `#viewport[data-edges]`, `[data-preselect-edge]`, `#status[data-rounding]`,
// `[data-round-draft]`, `[data-preview-volume]`, `[data-volume]` and `[data-features]`.
const status = (page) => page.locator('#status');
const viewport = (page) => page.locator('#viewport');
const features = async (page) => JSON.parse(await status(page).getAttribute('data-features') || '[]');
const draft = async (page) => JSON.parse(await status(page).getAttribute('data-round-draft') || 'null');
const edges = async (page) => JSON.parse(await viewport(page).getAttribute('data-edges') || '[]');
const settled = (page) => page.waitForFunction(() => {
  const s = document.querySelector('#status');
  return s.dataset.state === 'ready';
}, undefined, { timeout: 10000 });
const volumeNear = (page, name, expected, tolerance = 1e-3) => page.waitForFunction(([key, value, tol]) => {
  const s = document.querySelector('#status');
  return s.dataset.state === 'ready' && Math.abs(Number(s.dataset[key]) - value) <= tol * Math.max(1, value);
}, [name, expected, tolerance], { timeout: 10000 });
const accepted = (page, count) => page.waitForFunction((expected) => {
  const s = document.querySelector('#status');
  return s.dataset.state === 'ready' && !s.dataset.rounding && JSON.parse(s.dataset.features || '[]').length === expected;
}, count, { timeout: 10000 });
const fieldValue = (page, name) => page.getByLabel(name, { exact: true }).inputValue();

// Where one handle is, the screen direction its size grows in, and what owns its pixels.
async function handle(page, id) {
  return page.evaluate((which) => {
    const host = document.querySelector('#round-gizmo');
    if (host.hasAttribute('hidden')) return null;
    const handleElement = host.querySelector(`.rg-handle.rg-${which}`);
    if (!handleElement || handleElement.hasAttribute('hidden')) return null;
    const disc = handleElement.querySelector('.rg-disc');
    const guide = host.querySelector(`.rg-guide.rg-${which}`);
    const x = Number(disc.getAttribute('cx'));
    const y = Number(disc.getAttribute('cy'));
    const box = document.querySelector('#viewport').getBoundingClientRect();
    const [x1, y1, x2, y2] = ['x1', 'y1', 'x2', 'y2'].map((name) => Number(guide.getAttribute(name)));
    const length = Math.hypot(x2 - x1, y2 - y1) || 1;
    const owner = document.elementFromPoint(box.left + x, box.top + y)?.closest('[data-handle]')?.dataset.handle;
    return { x: box.left + x, y: box.top + y, dx: (x2 - x1) / length, dy: (y2 - y1) / length, owner, label: host.querySelector(`.rg-label.rg-${which}`).textContent, single: handleElement.hasAttribute('data-single') };
  }, id);
}
async function moveBy(page, from, along, steps = 6) {
  await page.mouse.move(from.x + from.dx * along, from.y + from.dy * along, { steps });
}
const close = (a, b, tolerance = 1e-3) => Math.abs(a - b) <= tolerance * Math.max(1, Math.abs(b));

export async function makeBox(page, { from = [0, 0], to = [30, 20], height = null, count = 1 } = {}) {
  await page.getByRole('button', { name: 'Create Box', exact: true }).click();
  await pickPlane(page, 'XY');
  const a = await pointerTo(page, 'XY', from);
  await page.mouse.move(a.x, a.y);
  await page.mouse.click(a.x, a.y);
  await expectTool(page, 'size');
  const b = await pointerTo(page, 'XY', to);
  await page.mouse.move(b.x, b.y, { steps: 3 });
  await page.mouse.click(b.x, b.y);
  await expectTool(page, 'edit');
  if (height !== null) await page.getByLabel('Height', { exact: true }).fill(String(height));
  await page.keyboard.press('Enter');
  await accepted(page, count);
  await page.mouse.move(8, 8);
}
// Hover `point` (model coordinates) until an edge pre-selects, then click it.
async function clickEdge(page, point) {
  const at = (await createProjector(page))(point);
  await page.mouse.move(at.x + 4, at.y);
  await page.mouse.move(at.x, at.y);
  await page.waitForFunction(() => document.querySelector('#viewport').dataset.preselectEdge !== '', null, { timeout: 5000 });
  await page.mouse.click(at.x, at.y);
  await page.waitForFunction(() => JSON.parse(document.querySelector('#viewport').dataset.edges).length === 1, null, { timeout: 5000 });
}

// A 30 x 20 x 25 box. The edge used throughout is the top edge on the x = 30 side, 20 mm long: face A
// is the flat top (it runs away from the edge along -x) and face B the side wall (down, along -z).
export async function exerciseRound(page) {
  await makeBox(page);
  const box = 30 * 20 * 25;
  const length = 20;
  await volumeNear(page, 'volume', box);
  assert.equal(await page.locator('#tool-round').isEnabled(), true, 'the Fillet / Chamfer button is available once the model has edges');
  assert.equal(await page.locator('#round-gizmo').isHidden(), true, 'no handles before an edge is chosen');

  // 1. Hover pre-selects an edge; clicking selects it and its one handle comes up at once.
  let project = await createProjector(page);
  const near = project([30, 10, 25]);
  await page.mouse.move(near.x + 4, near.y);
  await page.mouse.move(near.x, near.y);
  await page.waitForFunction(() => document.querySelector('#viewport').dataset.preselectEdge !== '', null, { timeout: 5000 });
  await page.mouse.click(near.x, near.y);
  await page.waitForFunction(() => JSON.parse(document.querySelector('#viewport').dataset.edges).length === 1, null, { timeout: 5000 });
  assert.match(await status(page).innerText(), /1 edge selected/);
  let gripA = await handle(page, 'a');
  let gripB = await handle(page, 'b');
  assert.ok(gripA && gripA.single && !gripB, 'one handle, not A and B');
  assert.equal(gripA.owner, 'round-a', 'the handle owns its pixels');
  // It points out of the box, halfway between the top (+z) and the x = 30 side (+x): up and to the right on screen.
  const out = [project([30, 10, 25]), project([31, 10, 26])];
  const outward = { x: out[1].x - out[0].x, y: out[1].y - out[0].y };
  assert.ok((gripA.dx * outward.x + gripA.dy * outward.y) / Math.hypot(outward.x, outward.y) > 0.99, `along the outward bisector (${JSON.stringify(gripA)})`);
  assert.equal(await status(page).getAttribute('data-features').then((value) => JSON.parse(value).length), 1, 'selecting an edge adds no feature');

  // 2. Drag it out: an equal fillet previews live; the camera stays still and nothing is committed.
  const camera = await page.locator('canvas').getAttribute('data-camera');
  await page.mouse.move(gripA.x, gripA.y);
  await page.mouse.down();
  await moveBy(page, gripA, 40);
  await settled(page);
  let round = await draft(page);
  assert.equal(round.type, 'round');
  assert.equal(round.kind, 'fillet');
  assert.ok(round.size > 0.5, `size grew with the drag (${round.size})`);
  assert.equal(round.size2, undefined, 'B followed A, so it is the plain equal round');
  assert.equal(await page.locator('#round-panel').isVisible(), true);
  assert.equal(await page.locator('#round-title').innerText(), 'FILLET');
  assert.equal(await fieldValue(page, 'Radius B'), await fieldValue(page, 'Radius A'));
  const equalVolume = Number(await status(page).getAttribute('data-preview-volume'));
  assert.ok(close(equalVolume, box - (1 - Math.PI / 4) * round.size ** 2 * length, 1e-3), `the kernel previews the circular fillet (${equalVolume})`);
  assert.equal(await page.locator('canvas').getAttribute('data-camera'), camera, 'the camera stays fixed during the gesture');
  assert.equal(await page.locator('#round-gizmo').getAttribute('data-dragging'), 'true');
  assert.match((await handle(page, 'a')).label, /^[\d.]+ mm$/);
  await page.mouse.up();
  await settled(page);
  assert.equal(await page.locator('#round-gizmo').getAttribute('data-dragging'), null);
  assert.equal((await features(page)).length, 1, 'releasing the drag does not commit');

  // 3. A second size typed in the panel brings A and B, one along each face; dragging B on its own: the sizes differ, the
  //    section is an ellipse, and the volume says so.
  const sizeA = round.size;
  await page.getByLabel('Radius B', { exact: true }).fill(String(Math.round((sizeA + 0.7) * 10) / 10));
  await settled(page);
  gripA = await handle(page, 'a');
  gripB = await handle(page, 'b');
  assert.ok(gripA && gripB && !gripA.single, 'two sizes: handles A and B');
  assert.equal(gripB.owner, 'round-b', 'handle B owns its pixels');
  assert.ok(Math.hypot(gripA.x - gripB.x, gripA.y - gripB.y) > 20, 'the handles do not sit on top of each other');
  assert.ok(Math.abs(gripA.dx * gripB.dy - gripA.dy * gripB.dx) > 0.2, 'they run along different faces');
  assert.equal(gripB.owner, 'round-b');
  await page.mouse.move(gripB.x, gripB.y);
  await page.mouse.down();
  await moveBy(page, gripB, 30);
  await settled(page);
  round = await draft(page);
  assert.equal(round.size, sizeA, 'dragging B leaves A alone');
  assert.ok(round.size2 > sizeA + 0.7, `B grew independently (${round.size2} vs ${sizeA})`);
  const ellipseVolume = Number(await status(page).getAttribute('data-preview-volume'));
  assert.ok(close(ellipseVolume, box - (1 - Math.PI / 4) * round.size * round.size2 * length, 1e-3), `the elliptical fillet is previewed by the kernel (${ellipseVolume})`);
  assert.match((await handle(page, 'b')).label, /^B · [\d.]+ mm$/);
  await page.mouse.up();
  await settled(page);

  // 4. Fillet / Chamfer changes the type and keeps both sizes: a chamfer with unequal legs.
  await page.getByRole('button', { name: 'Chamfer', exact: true }).click();
  await settled(page);
  assert.equal(await page.locator('#round-title').innerText(), 'CHAMFER');
  assert.equal(await page.locator('#round-size-label').innerText(), 'Distance A');
  assert.equal(await page.locator('#round-size2-label').innerText(), 'Distance B');
  const chamfer = await draft(page);
  assert.deepEqual([chamfer.kind, chamfer.size, chamfer.size2], ['chamfer', round.size, round.size2]);
  const chamferVolume = Number(await status(page).getAttribute('data-preview-volume'));
  assert.ok(close(chamferVolume, box - 0.5 * round.size * round.size2 * length, 1e-3), `the unequal chamfer removes the exact wedge (${chamferVolume})`);

  // 5. Typed sizes drive the same preview, for both types.
  await page.getByLabel('Distance A', { exact: true }).fill('3');
  await page.getByLabel('Distance B', { exact: true }).fill('5');
  await volumeNear(page, 'previewVolume', box - 0.5 * 3 * 5 * length);
  await page.getByRole('button', { name: 'Fillet', exact: true }).click();
  await volumeNear(page, 'previewVolume', box - (1 - Math.PI / 4) * 3 * 5 * length);
  assert.equal(await fieldValue(page, 'Radius A'), '3');
  assert.equal(await fieldValue(page, 'Radius B'), '5');
  assert.deepEqual(((d) => [d.size, d.size2])(await draft(page)), [3, 5]);

  // 6. A size that cannot work shows its reason, keeps the last good one and stays retryable.
  await page.getByLabel('Radius B', { exact: true }).fill('99');
  await page.waitForFunction(() => /(too large|reaches past)/.test(document.querySelector('#dimension-error').textContent), null, { timeout: 10000 });
  await page.getByLabel('Radius B', { exact: true }).fill('5');
  await volumeNear(page, 'previewVolume', box - (1 - Math.PI / 4) * 3 * 5 * length);
  assert.equal(await page.locator('#dimension-error').isHidden(), true);

  // 7. Enter makes exactly one round feature with both sizes; the selection and the handles are done.
  await page.keyboard.press('Enter');
  await accepted(page, 2);
  const [, made] = await features(page);
  assert.deepEqual([made.type, made.kind, made.size, made.size2, made.edges.length, made.body], ['round', 'fillet', 3, 5, 1, 'f1']);
  await volumeNear(page, 'volume', box - (1 - Math.PI / 4) * 3 * 5 * length);
  assert.equal(await page.locator('#round-gizmo').isHidden(), true);
  assert.equal(await page.locator('#round-panel').isHidden(), true);
  assert.deepEqual(await edges(page), []);
  const tile = page.locator('.timeline-feature').nth(1);
  assert.match(await tile.getAttribute('title'), /^Fillet · 3 × 5 mm · 1 edge$/);
  assert.equal(await tile.locator('svg').count(), 1, 'the tile is an icon, like the others');
  assert.ok(Number(await page.locator('canvas').getAttribute('data-round-outline')) >= 4, 'the blend and the flat face beside it are outlined');

  // 8. Clicking the face the fillet made reopens that round, both handles included (it has two sizes).
  project = await createProjector(page);
  // The ellipse is centred at (27, 20) in x/z with semi-axes 3 (across the top) and 5 (down the wall).
  const blend = project([27 + 3 * Math.SQRT1_2, 10, 20 + 5 * Math.SQRT1_2]);
  await page.mouse.move(blend.x + 3, blend.y);
  await page.mouse.move(blend.x, blend.y);
  await page.mouse.click(blend.x, blend.y);
  await page.waitForFunction(() => document.querySelector('#status').dataset.rounding === 'true', null, { timeout: 5000 });
  assert.equal(await fieldValue(page, 'Radius A'), '3', 'the panel shows the stored sizes');
  assert.equal(await fieldValue(page, 'Radius B'), '5');
  gripA = await handle(page, 'a');
  gripB = await handle(page, 'b');
  assert.ok(gripA && gripA.owner === 'round-a' && gripB && gripB.owner === 'round-b', 'both handles are back');
  assert.match(gripA.label, /^A · 3 mm$/);
  assert.match(gripB.label, /^B · 5 mm$/);
  assert.equal((await features(page)).length, 2, 'reopening adds no feature');

  // 9. Drag A to a new size without disturbing B, then Esc: the accepted fillet is untouched.
  await page.mouse.move(gripA.x, gripA.y);
  await page.mouse.down();
  await moveBy(page, gripA, 30);
  await settled(page);
  round = await draft(page);
  assert.ok(round.size > 3 && round.size2 === 5, `A grew (${round.size}) and B stayed 5`);
  await page.mouse.up();
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => !document.querySelector('#status').dataset.rounding, null, { timeout: 5000 });
  assert.deepEqual(((f) => [f.size, f.size2])((await features(page))[1]), [3, 5], 'Esc discards the whole session');
  await volumeNear(page, 'volume', box - (1 - Math.PI / 4) * 3 * 5 * length);

  // 10. The timeline tile reopens it too; typing a size and Enter is one Undo step.
  await tile.dblclick();
  await page.waitForFunction(() => document.querySelector('#status').dataset.rounding === 'true', null, { timeout: 5000 });
  await page.getByLabel('Radius A', { exact: true }).fill('4');
  await volumeNear(page, 'previewVolume', box - (1 - Math.PI / 4) * 4 * 5 * length);
  await page.keyboard.press('Enter');
  await accepted(page, 2);
  assert.deepEqual(((f) => [f.size, f.size2])((await features(page))[1]), [4, 5]);
  assert.match(await page.locator('.timeline-feature').nth(1).getAttribute('title'), /Fillet · 4 × 5 mm/);
  await page.getByRole('button', { name: 'Undo' }).click();
  await volumeNear(page, 'volume', box - (1 - Math.PI / 4) * 3 * 5 * length);
  assert.deepEqual(((f) => [f.size, f.size2])((await features(page))[1]), [3, 5], 'one Undo restores the previous sizes');
  await page.getByRole('button', { name: 'Undo' }).click();
  await accepted(page, 1);
  await volumeNear(page, 'volume', box);
  await page.getByRole('button', { name: 'Redo' }).click();
  await accepted(page, 2);

  // 11. Re-edit can switch the type, and making the sizes equal again saves the plain round older documents hold.
  await page.locator('.timeline-feature').nth(1).dblclick();
  await page.waitForFunction(() => document.querySelector('#status').dataset.rounding === 'true', null, { timeout: 5000 });
  await page.getByRole('button', { name: 'Chamfer', exact: true }).click();
  await page.getByLabel('Distance B', { exact: true }).fill('3');
  await volumeNear(page, 'previewVolume', box - 0.5 * 3 * 3 * length);
  await page.keyboard.press('Enter');
  await accepted(page, 2);
  const equalised = (await features(page))[1];
  assert.deepEqual([equalised.kind, equalised.size, equalised.size2], ['chamfer', 3, undefined]);
  assert.match(await page.locator('.timeline-feature').nth(1).getAttribute('title'), /^Chamfer · 3 mm/);
  assert.equal((await features(page)).length, 2, 'editing never adds a feature');
  // Its flat face reopens it as well.
  project = await createProjector(page);
  const flat = project([28.5, 10, 23.5]);
  await page.mouse.move(flat.x, flat.y);
  await page.mouse.click(flat.x, flat.y);
  await page.waitForFunction(() => document.querySelector('#status').dataset.rounding === 'true', null, { timeout: 5000 });
  assert.equal(await page.locator('#round-title').innerText(), 'CHAMFER');
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => !document.querySelector('#status').dataset.rounding, null, { timeout: 5000 });
  await page.getByRole('button', { name: 'Undo' }).click();
  await page.getByRole('button', { name: 'Undo' }).click();
  await accepted(page, 1);

  // 12. Several edges share one handle: Ctrl/Shift adds, Esc clears, a body click moves on.
  project = await createProjector(page);
  const first = project([30, 10, 25]);
  const second = project([30, 0, 12.5]);
  await page.mouse.move(first.x, first.y);
  await page.mouse.click(first.x, first.y);
  await page.keyboard.down('Control');
  await page.mouse.move(second.x, second.y);
  await page.mouse.click(second.x, second.y);
  await page.keyboard.up('Control');
  await page.waitForFunction(() => JSON.parse(document.querySelector('#viewport').dataset.edges).length === 2, null, { timeout: 5000 });
  assert.match(await status(page).innerText(), /2 edges selected/);
  await page.keyboard.press('f');
  await page.waitForFunction(() => document.querySelector('#status').dataset.rounding === 'true', null, { timeout: 5000 });
  await page.getByLabel('Radius A', { exact: true }).fill('1.5');
  await page.getByLabel('Radius B', { exact: true }).fill('1.5');
  await settled(page);
  assert.equal((await draft(page)).edges.length, 2);
  assert.equal((await draft(page)).size2, undefined);
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => !document.querySelector('#status').dataset.rounding, null, { timeout: 5000 });
  assert.equal((await edges(page)).length, 2, 'Esc ends the session but keeps the edges selected');
  assert.ok((await handle(page, 'a'))?.single, 'and the handle is still there');
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => JSON.parse(document.querySelector('#viewport').dataset.edges).length === 0, null, { timeout: 5000 });
  assert.equal(await page.locator('#round-gizmo').isHidden(), true);
  assert.equal((await features(page)).length, 1, 'nothing was committed');

  // 13. A new round opened with F starts at 1 mm whatever was committed before: an 18.5 mm fillet and chamfer are in the
  //     browser's remembered values here (as an earlier version kept them, and opened every new round at that size). The one
  //     handle is drawn at 1 mm, and a drag from it carries on from 1 mm, pointer-true, without a jump on its first moves.
  await page.evaluate(() => localStorage.setItem('idea-foundry.last-values', JSON.stringify({ version: 1, values: { 'fillet.size': '18.5', 'chamfer.size': '18.5' } })));
  await clickEdge(page, [30, 10, 25]);
  await page.keyboard.press('f');
  await page.waitForFunction(() => document.querySelector('#status').dataset.rounding === 'true', null, { timeout: 5000 });
  assert.equal(await fieldValue(page, 'Radius A'), '1', 'a new fillet starts at 1 mm, not at a remembered 18.5 mm');
  assert.equal(await fieldValue(page, 'Radius B'), '1', 'B follows A');
  await volumeNear(page, 'previewVolume', box - (1 - Math.PI / 4) * 1 * length);
  round = await draft(page);
  assert.deepEqual([round.kind, round.size, round.size2], ['fillet', 1, undefined], 'the 1 mm fillet previews at once');
  gripA = await handle(page, 'a');
  assert.ok(gripA.single, 'the one handle');
  assert.match(gripA.label, /^1 mm$/);
  assert.equal(await page.locator('#round-gizmo .rg-handle.rg-a').getAttribute('data-size'), '1', 'the handle is drawn at 1 mm');
  await page.mouse.move(gripA.x, gripA.y);
  await page.mouse.down();
  const step = Number(await page.locator('#round-gizmo').getAttribute('data-snap-step'));
  const sizes = [];
  for (let along = 1; along <= 24; along++) {
    await page.mouse.move(gripA.x + gripA.dx * along, gripA.y + gripA.dy * along);
    await page.waitForTimeout(30);
    sizes.push(Number(await fieldValue(page, 'Radius A')));
  }
  assert.ok(sizes.at(-1) > 1, `the drag grew it (${sizes})`);
  // Pointer-true: 24 px gave sizes.at(-1) - 1 mm, so one pixel is worth about a 24th of that; no move adds more than two pixels'
  // worth and a rounding step (no jump), and none takes size away.
  const perMove = 2 * (sizes.at(-1) - 1) / 24 + step + 1e-9;
  assert.ok(sizes.every((size, index) => { const before = index ? sizes[index - 1] : 1; return size >= before && size - before <= perMove; }),
    `it grows from 1 mm with the pointer, at most ${perMove.toFixed(3)} mm a move (${sizes})`);
  await page.mouse.up();
  await settled(page);
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => !document.querySelector('#status').dataset.rounding, null, { timeout: 5000 });
  // Chamfer: Equal Distance at 1 mm; Distance and Angle keeps the 1 mm with a 45° angle.
  await page.locator('#tool-chamfer').click();
  await page.waitForFunction(() => document.querySelector('#status').dataset.rounding === 'true', null, { timeout: 5000 });
  assert.equal(await page.locator('#round-title').innerText(), 'CHAMFER');
  assert.equal(await page.locator('#round-chamfer-type').inputValue(), 'equal');
  assert.equal(await page.locator('#round-size').inputValue(), '1', 'a new chamfer starts at 1 mm');
  await volumeNear(page, 'previewVolume', box - 0.5 * 1 * length);
  await page.locator('#round-chamfer-type').selectOption('angle');
  assert.equal(await page.locator('#round-size').inputValue(), '1');
  assert.equal(await fieldValue(page, 'Chamfer Angle'), '45');
  await volumeNear(page, 'previewVolume', box - 0.5 * 1 * length);
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => !document.querySelector('#status').dataset.rounding, null, { timeout: 5000 });
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => JSON.parse(document.querySelector('#viewport').dataset.edges).length === 0, null, { timeout: 5000 });

  // 14. Beside a thin wall the start is smaller: on a 1.5 mm plate's long edge 40% of the wall, 0.6 mm.
  await makeBox(page, { from: [50, 0], to: [80, 20], height: 1.5, count: 2 });
  await page.locator('#fit').click();
  await settled(page);
  await clickEdge(page, [80, 10, 1.5]);
  await page.keyboard.press('f');
  await page.waitForFunction(() => document.querySelector('#status').dataset.rounding === 'true', null, { timeout: 5000 });
  assert.equal(await fieldValue(page, 'Radius A'), '0.6', 'a 1.5 mm wall starts the fillet at 0.6 mm');
  await settled(page);
  assert.equal((await draft(page)).size, 0.6);
  assert.equal(await page.locator('#dimension-error').isHidden(), true, 'the kernel takes it');
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => !document.querySelector('#status').dataset.rounding, null, { timeout: 5000 });
  assert.equal((await features(page)).length, 2, 'nothing was committed');
}
