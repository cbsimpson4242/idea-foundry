import assert from 'node:assert/strict';
import { expectEmpty, expectTool, field, pickPlane, pointerTo, previewVolume, startToEdit } from './box-tool-browser.js';

// Repositioning a primitive while it is still being created, by real pointer and keyboard
// input. Provisional state is read from data-preview-feature (resolved, with its lifted plane)
// and data-body-bounds (the previewed mesh); accepted features from data-features. No Move
// feature may appear: position (u, v and an optional lift) is part of the feature itself.
const status = (page) => page.locator('#status');
const read = async (page, name) => JSON.parse(await status(page).getAttribute(`data-${name}`));
const settled = (page) => page.waitForFunction(() => {
  const s = document.querySelector('#status');
  return s.dataset.state === 'ready' && s.dataset.editing === 'true';
}, undefined, { timeout: 10000 });
const close = (actual, expected, tolerance, message) => assert.ok(Math.abs(actual - expected) <= tolerance, `${message}: ${actual} vs ${expected}`);
const positionOf = (page) => Promise.all(['Position X', 'Position Y', 'Position Z'].map(async (name) => Number(await field(page, name).inputValue())));
const features = async (page) => JSON.parse(await status(page).getAttribute('data-features') || '[]');
const previewOf = (page) => read(page, 'preview-feature');
// The previewed (or accepted) body's world bounds: the draft is the only body or the named one.
const boundsOf = async (page, id) => { const all = await read(page, 'body-bounds'); return all[id] ?? Object.values(all)[0]; };
const accepted = (page, count) => page.waitForFunction((expected) => {
  const s = document.querySelector('#status');
  return s.dataset.state === 'ready' && s.dataset.editing === 'false' && s.dataset.tool === 'idle' && JSON.parse(s.dataset.features || '[]').length === expected;
}, count, { timeout: 10000 });
const sizeOf = (page) => Promise.all(['Length', 'Width', 'Height'].map(async (name) => Number(await field(page, name).inputValue())));

// The grab point and screen direction of a gizmo handle, and which handle owns that pixel.
async function handleGeometry(page, id) {
  return page.evaluate((handle) => {
    const group = document.querySelector(`#gizmo [data-handle="${handle}"]`);
    const part = group.querySelector('.gz-shape');
    const rect = part.getBoundingClientRect();
    const x = rect.x + rect.width / 2;
    const y = rect.y + rect.height / 2;
    const line = group.querySelector('.gz-line');
    const owner = document.elementFromPoint(x, y)?.closest('[data-handle]')?.dataset.handle;
    if (!line) return { x, y, owner };
    const [x1, y1, x2, y2] = ['x1', 'y1', 'x2', 'y2'].map((name) => Number(line.getAttribute(name)));
    const length = Math.hypot(x2 - x1, y2 - y1);
    return { x, y, owner, dx: (x2 - x1) / length, dy: (y2 - y1) / length };
  }, id);
}
async function dragFromTo(page, from, to) {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x, from.y);
  await page.mouse.move((from.x + to.x) / 2, (from.y + to.y) / 2, { steps: 5 });
  await page.mouse.move(to.x, to.y, { steps: 5 });
}

export async function exercisePositionDuringCreation(page) {
  const press = (key) => page.keyboard.press(key);

  // 1. A fresh primitive shows a translate-only gizmo and the position fields; nothing is a Move.
  await startToEdit(page, { a: [0, 0], b: [30, 20] });
  await previewVolume(page, 30 * 20 * 25);
  assert.equal(await page.locator('#gizmo').isVisible(), true, 'the position gizmo is available while the primitive is provisional');
  assert.equal(await page.locator('#gizmo').getAttribute('data-mode'), 'translate');
  assert.equal(await page.locator('#gizmo [data-handle^="rotate"]').evaluateAll((nodes) => nodes.every((node) => node.hasAttribute('hidden'))), true, 'creation offers movement only, not rotation');
  assert.deepEqual(await positionOf(page), [0, 0, 0]);
  assert.deepEqual(await sizeOf(page), [30, 20, 25]);
  const camera = await page.locator('canvas').getAttribute('data-camera');

  // 2. Drag the X arrow: live preview, size untouched, still provisional after release.
  const xArrow = await handleGeometry(page, 'axis-0');
  assert.equal(xArrow.owner, 'axis-0', 'the X arrow owns its pixels (the height arrow and labels do not cover it)');
  await dragFromTo(page, xArrow, { x: xArrow.x + xArrow.dx * 70, y: xArrow.y + xArrow.dy * 70 });
  assert.equal(await page.locator('#gizmo').getAttribute('data-dragging'), 'true', 'live update before release');
  await settled(page);
  const [x1, y1, z1] = await positionOf(page);
  assert.ok(x1 > 0, `dragging the +X arrow increased X (${x1})`);
  assert.equal(y1, 0);
  assert.equal(z1, 0);
  assert.equal((await previewOf(page)).u, x1, 'the kernel previews the dragged position');
  assert.equal(await page.locator('canvas').getAttribute('data-camera'), camera, 'the camera stays fixed during the gesture');
  await page.mouse.up();
  await settled(page);
  assert.equal(await dataTool(page), 'edit', 'releasing a drag keeps the session open');
  assert.equal(await status(page).getAttribute('data-features'), null, 'releasing does not commit');
  assert.deepEqual(await sizeOf(page), [30, 20, 25], 'moving never resizes');
  const bounds1 = await boundsOf(page);
  close(bounds1.min[0], x1, 1e-3, 'previewed geometry sits at the dragged X');
  close(bounds1.max[0], x1 + 30, 1e-3, 'previewed geometry keeps its length');

  // 3. The Z arrow lifts the box off its plane (offset along the normal).
  const zArrow = await handleGeometry(page, 'axis-2');
  assert.equal(zArrow.owner, 'axis-2');
  await dragFromTo(page, zArrow, { x: zArrow.x + zArrow.dx * 60, y: zArrow.y + zArrow.dy * 60 });
  await page.mouse.up();
  await settled(page);
  const [x2, y2, z2] = await positionOf(page);
  assert.ok(z2 > 0, `dragging the +Z arrow raised the box (${z2})`);
  assert.equal(x2, x1, 'a Z drag leaves X alone');
  assert.equal(y2, y1);
  const lifted = await previewOf(page);
  assert.equal(lifted.lift, z2, 'lift is stored on the feature');
  assert.deepEqual(lifted.plane, { axis: 'z', sign: 1, offset: z2 }, 'the resolved plane carries the lift');
  close((await boundsOf(page)).min[2], z2, 1e-3, 'previewed base is at the new height');

  // 4. A plane handle moves in two axes at once.
  const plane = await handleGeometry(page, 'plane-2');
  assert.equal(plane.owner, 'plane-2');
  await dragFromTo(page, plane, { x: plane.x + 40, y: plane.y + 25 });
  await page.mouse.up();
  await settled(page);
  const [x3, y3, z3] = await positionOf(page);
  assert.ok(x3 !== x2 || y3 !== y2, 'the XY plane handle moves X and/or Y');
  assert.equal(z3, z2, 'the XY plane handle never changes Z');

  // 5. Exact typed position, click-away persistence, no history while provisional.
  await field(page, 'Position X').fill('60');
  await field(page, 'Position Y').fill('-15');
  await field(page, 'Position Z').fill('10');
  await previewVolume(page, 30 * 20 * 25);
  await page.waitForFunction(() => {
    const preview = JSON.parse(document.querySelector('#status').dataset.previewFeature || 'null');
    return preview?.u === 60 && preview?.v === -15 && preview?.lift === 10;
  });
  await page.locator('h1').click();
  assert.equal(await field(page, 'Position X').inputValue(), '60', 'click-away keeps the session and its typing');
  assert.equal(await dataTool(page), 'edit');
  assert.equal(await page.getByRole('button', { name: 'Undo', exact: true }).isDisabled(), true, 'history is locked while provisional');
  assert.deepEqual(await sizeOf(page), [30, 20, 25]);
  await field(page, 'Length').fill('50');
  await previewVolume(page, 50 * 20 * 25);
  assert.deepEqual(await positionOf(page), [60, -15, 10], 'resizing keeps the chosen position');
  await field(page, 'Position X').fill('');
  await page.waitForFunction(() => document.querySelector('#box-panel input[name="x"]').getAttribute('aria-invalid') === 'true');
  assert.equal(await page.locator('#box-ok').isDisabled(), false);
  await field(page, 'Position X').fill('60');
  await previewVolume(page, 50 * 20 * 25);

  // 6. Escape discards the whole session, position included.
  await press('Escape');
  await expectEmpty(page);
  assert.equal(await page.locator('#gizmo').isVisible(), false, 'no gizmo once the creation is discarded');
  assert.equal(await page.getByRole('button', { name: 'Undo', exact: true }).isDisabled(), true);

  // 7. Enter commits the primitive at its final position as one Undo step, with no Move feature.
  await startToEdit(page, { a: [0, 0], b: [30, 20] });
  await previewVolume(page, 30 * 20 * 25);
  await field(page, 'Position X').fill('40');
  await field(page, 'Position Z').fill('15');
  await page.waitForFunction(() => JSON.parse(document.querySelector('#status').dataset.previewFeature || 'null')?.lift === 15);
  await press('Enter');
  await accepted(page, 1);
  const [box] = await features(page);
  assert.deepEqual([box.type, box.u, box.v, box.length, box.width, box.height, box.lift], ['box', 40, 0, 30, 20, 25, 15]);
  assert.equal(await page.locator('.timeline-feature').count(), 1, 'one feature, no separate Move');
  const bounds = await boundsOf(page, box.id);
  assert.deepEqual([bounds.min[0], bounds.max[0], bounds.min[2], bounds.max[2]].map((value) => Math.round(value * 1e3) / 1e3), [40, 70, 15, 40]);
  assert.equal(await page.locator('#gizmo').isVisible(), false);
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expectEmpty(page);
  assert.equal(await page.getByRole('button', { name: 'Undo', exact: true }).isDisabled(), true, 'creation and position were a single Undo step');
  await page.getByRole('button', { name: 'Redo', exact: true }).click();
  await accepted(page, 1);
  assert.equal((await features(page))[0].lift, 15);

  // 8. Editing the accepted box from the timeline keeps its position and can move it again.
  await page.locator('.timeline-feature').dblclick();
  await page.waitForSelector('#box-panel:not([hidden])');
  assert.deepEqual(await positionOf(page), [40, 0, 15]);
  assert.equal(await page.locator('#gizmo').isVisible(), true);
  await field(page, 'Position Z').fill('0');
  await previewVolume(page, 30 * 20 * 25);
  await press('Enter');
  await page.waitForFunction(() => { const list = JSON.parse(document.querySelector('#status').dataset.features || '[]'); return list.length === 1 && list[0].lift === undefined && document.querySelector('#status').dataset.editing === 'false'; });
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await page.waitForFunction(() => JSON.parse(document.querySelector('#status').dataset.features || '[]')[0]?.lift === 15);
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expectEmpty(page);

  // 9. A plane other than XY: world Y maps onto the (negated) XZ normal.
  await startToEdit(page, { a: [0, 0], b: [30, 20], plane: 'XZ' });
  await previewVolume(page, 30 * 20 * 25);
  await field(page, 'Position Y').fill('10');
  await page.waitForFunction(() => JSON.parse(document.querySelector('#status').dataset.previewFeature || 'null')?.lift === -10);
  const wall = await boundsOf(page);
  close(wall.max[1], 10, 1e-3, 'the box base sits at world Y = 10');
  close(wall.min[1], 10 - 25, 1e-3, 'and extends along the XZ normal (-Y)');
  await press('Escape');
  await expectEmpty(page);
  await expectTool(page, 'idle');

  // 10. A cylinder repositions the same way; its anchor is the centre of the base.
  await page.getByRole('button', { name: 'Create Cylinder', exact: true }).click();
  await expectTool(page, 'plane');
  await pickPlane(page, 'XY');
  const centre = await pointerTo(page, 'XY', [0, 0]);
  await page.mouse.move(centre.x, centre.y);
  await page.mouse.click(centre.x, centre.y);
  await expectTool(page, 'size');
  const rim = await pointerTo(page, 'XY', [10, 0]);
  await page.mouse.move((centre.x + rim.x) / 2, (centre.y + rim.y) / 2);
  await page.mouse.move(rim.x, rim.y, { steps: 3 });
  await page.mouse.click(rim.x, rim.y);
  await expectTool(page, 'edit');
  await page.mouse.move(8, 8);
  await settled(page);
  assert.equal(await page.locator('#gizmo').isVisible(), true);
  const diameter = Number(await field(page, 'Diameter').inputValue());
  await field(page, 'Position X').fill('30');
  await field(page, 'Position Z').fill('8');
  await page.waitForFunction(() => JSON.parse(document.querySelector('#status').dataset.previewFeature || 'null')?.lift === 8);
  const disc = await previewOf(page);
  assert.equal(disc.u, 30);
  assert.equal(disc.diameter, diameter, 'moving never resizes');
  close((await boundsOf(page)).min[2], 8, 1e-3, 'the cylinder base is lifted to Z = 8');
  await press('Enter');
  await accepted(page, 1);
  assert.equal((await features(page))[0].lift, 8);
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expectEmpty(page);
}

const dataTool = (page) => status(page).getAttribute('data-tool');
