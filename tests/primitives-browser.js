import assert from 'node:assert/strict';
import { createProjector } from './projection.js';
import { mkdir } from 'node:fs/promises';
import { assertOverlayLayout, dragHandle, expectTool, field, focusedLabel, pickPlane, pointerTo, previewVolume } from './box-tool-browser.js';

// Several bodies, flat faces as creation planes, Join/Cut and the Cylinder, driven with
// real pointer and keyboard input. Aims through the published camera; reads the
// read-only hooks (`data-features`, `data-volume`, `data-bodies`, container `data-hover`).
const status = (page) => page.locator('#status');
const features = async (page) => JSON.parse(await status(page).getAttribute('data-features') || '[]');
const press = (page, key) => page.keyboard.press(key);
const createBox = (page) => page.getByRole('button', { name: 'Create Box', exact: true });
const createCylinder = (page) => page.getByRole('button', { name: 'Create Cylinder', exact: true });
const volumeOf = (feature) => (feature.type === 'cylinder'
  ? Math.PI * (feature.diameter / 2) ** 2 * Math.abs(feature.height)
  : Math.abs(feature.length * feature.width * feature.height));
const near = (actual, expected, tolerance, message) => assert.ok(Math.abs(actual - expected) <= tolerance, `${message}: ${actual} vs ${expected}`);

const expectIdle = (page) => page.waitForFunction(() => {
  const s = document.querySelector('#status');
  return s.dataset.state === 'ready' && s.dataset.editing === 'false' && s.dataset.tool === 'idle';
});
const acceptedVolume = (page, expected, bodies) => page.waitForFunction(({ volume, count }) => {
  const s = document.querySelector('#status');
  return s.dataset.state === 'ready' && s.dataset.editing === 'false' && s.dataset.tool === 'idle' &&
    Math.abs(Number(s.dataset.volume) - volume) < Math.max(1e-3, volume * 1e-6) && Number(s.dataset.bodies) === count;
}, { volume: expected, count: bodies }, { timeout: 10000 });
// Waits until Enter has been accepted: `count` features, no session, command idle.
const accepted = (page, count) => page.waitForFunction((expected) => {
  const s = document.querySelector('#status');
  return s.dataset.state === 'ready' && s.dataset.editing === 'false' && s.dataset.tool === 'idle' && JSON.parse(s.dataset.features || '[]').length === expected;
}, count, { timeout: 10000 });
const hovering = (page, expected) => page.waitForFunction((value) => document.querySelector('#viewport').dataset.hover === value, expected, { timeout: 5000 });

// Aims at a world point through the camera.
async function worldTo(page, point) {
  return (await createProjector(page))(point);
}
// Hover then click a world point while choosing a support; the hover hook says what was hit.
async function chooseFace(page, point, expectedHover, chip) {
  const at = await worldTo(page, point);
  await page.mouse.move(at.x - 3, at.y - 3);
  await page.mouse.move(at.x, at.y);
  await hovering(page, expectedHover);
  await page.mouse.click(at.x, at.y);
  await expectTool(page, 'corner');
  assert.equal(await page.locator('#placement-chip').innerText(), chip);
}
// Anchor then second point on the chosen support plane, with the real mouse.
async function sketchOn(page, plane, a, b) {
  const first = await pointerTo(page, plane, a);
  await page.mouse.move(first.x, first.y);
  await page.mouse.click(first.x, first.y);
  await expectTool(page, 'size');
  const second = await pointerTo(page, plane, b);
  await page.mouse.move((first.x + second.x) / 2, (first.y + second.y) / 2);
  await page.mouse.move(second.x, second.y, { steps: 3 });
  await page.mouse.click(second.x, second.y);
  await expectTool(page, 'edit');
  await page.mouse.move(8, 8);
}

export async function exerciseMultiplePrimitives(page) {
  // 1. First box on an origin plane, confirmed with Enter.
  await createBox(page).click();
  await pickPlane(page, 'XY');
  await sketchOn(page, 'XY', [0, 0], [30, 20]);
  await press(page, 'Enter');
  await acceptedVolume(page, 30 * 20 * 25, 1);

  // 2. More can be created: Create stays available, and the top face is a creation plane.
  assert.equal(await createBox(page).isEnabled(), true, 'Create Box stays available after the first body');
  assert.equal(await createCylinder(page).isEnabled(), true);
  await createBox(page).click();
  assert.equal(await page.locator('canvas').getAttribute('data-plane-picking'), 'true', 'origin planes remain pickable in the viewport');
  const topFace = { axis: 'z', sign: 1, offset: 25 };
  await chooseFace(page, [15, 10, 25], 'face +z', 'top face · Box 1');
  assert.equal(await page.locator('#placement-clear').isVisible(), true);
  await sketchOn(page, topFace, [5, 5], [15, 10]);
  await press(page, 'Enter');
  await accepted(page, 2);
  let list = await features(page);
  assert.deepEqual(list[1].placement, { face: { feature: 'f1', normal: '+z' } }, 'the new box follows the face it sits on');
  assert.equal(list[1].operation, 'new');
  await acceptedVolume(page, volumeOf(list[0]) + volumeOf(list[1]), 2);
  assert.equal(await page.locator('.timeline-feature').count(), 2);
  assert.equal(await page.locator('.body-row').count(), 2, 'each body is listed in the Browser');

  // 3. A side face works too, not just the top.
  await createBox(page).click();
  await chooseFace(page, [30, 16, 5], 'face +x', 'right face · Box 1');
  await sketchOn(page, { axis: 'x', sign: 1, offset: 30 }, [5, 5], [10, 10]);
  await press(page, 'Enter');
  await accepted(page, 3);
  list = await features(page);
  assert.deepEqual(list[2].placement, { face: { feature: 'f1', normal: '+x' } });
  const afterThree = volumeOf(list[0]) + volumeOf(list[1]) + volumeOf(list[2]);
  await acceptedVolume(page, afterThree, 3);

  // 4. Cylinder, joined into the body under it: centre click, radius by pointer.
  await createCylinder(page).click();
  assert.equal(await page.locator('#panel-title').innerText(), 'CYLINDER');
  await chooseFace(page, [25, 10, 25], 'face +z', 'top face · Box 1');
  assert.match(await status(page).innerText(), /Specify center point/);
  const centre = await pointerTo(page, topFace, [25, 10]);
  await page.mouse.move(centre.x, centre.y);
  await page.mouse.click(centre.x, centre.y);
  await expectTool(page, 'size');
  assert.match(await status(page).innerText(), /Specify diameter/);
  const rim = await pointerTo(page, topFace, [30, 10]);
  await page.mouse.move(rim.x, rim.y, { steps: 4 });
  await page.mouse.click(rim.x, rim.y);
  await expectTool(page, 'edit');
  await page.mouse.move(8, 8);
  assert.equal(await page.locator('.panel-row[data-slot="width"]').isHidden(), true, 'a cylinder has no width');
  assert.equal(await field(page, 'Diameter').inputValue(), '10');
  assert.equal(await field(page, 'Height').inputValue(), '25');
  await page.locator('#panel-operation').selectOption('join');
  await previewVolume(page, volumeOf(list[0]) + volumeOf(list[1]) + volumeOf(list[2]) + Math.PI * 25 * 25);
  assert.equal(await status(page).getAttribute('data-preview-bodies'), '3', 'Join merges the cylinder into the box it touches, not into bodies that merely touch that box');
  await assertOverlayLayout(page);
  await press(page, 'Enter');
  await accepted(page, 4);
  list = await features(page);
  assert.equal(list[3].operation, 'join');
  await acceptedVolume(page, afterThree + Math.PI * 25 * 25, 3);
  assert.equal(await page.locator('.timeline-feature').nth(3).innerText(), 'Join Cylinder · Ø10 × 25 mm');

  // 5. A box on the cylinder's flat end cap.
  await createBox(page).click();
  await chooseFace(page, [25, 10, 50], 'face +z', 'top face · Cylinder 1');
  await sketchOn(page, { axis: 'z', sign: 1, offset: 50 }, [20, 5], [25, 10]);
  await press(page, 'Enter');
  await accepted(page, 5);
  list = await features(page);
  assert.deepEqual(list[4].placement, { face: { feature: 'f4', normal: '+z' } });
  await acceptedVolume(page, afterThree + Math.PI * 25 * 25 + volumeOf(list[4]), 4);

  // 6. Cut into the side of the first box, with a typed negative height.
  const beforeCut = afterThree + Math.PI * 25 * 25 + volumeOf(list[4]);
  await createBox(page).click();
  await chooseFace(page, [30, 17, 15], 'face +x', 'right face · Box 1');
  await sketchOn(page, { axis: 'x', sign: 1, offset: 30 }, [10, 10], [15, 20]);
  await field(page, 'Height').fill('-10');
  await page.locator('#panel-operation').selectOption('cut');
  await previewVolume(page, beforeCut - 5 * 10 * 10);
  await press(page, 'Enter');
  await accepted(page, 6);
  await acceptedVolume(page, beforeCut - 5 * 10 * 10, 4);
  list = await features(page);
  assert.equal(list[5].operation, 'cut');
  assert.equal(await page.locator('.timeline-feature').nth(5).innerText(), 'Cut Box · 5 × 10 × -10 mm');
  await page.screenshot({ path: '.cache/multiple-primitives.png' });

  // 7. Join and Cut need a body to act on: a stray Join is refused, nothing is added.
  await createBox(page).click();
  await pickPlane(page, 'XY');
  await sketchOn(page, 'XY', [-40, -40], [-30, -30]);
  await page.locator('#panel-operation').selectOption('join');
  await page.waitForFunction(() => document.querySelector('#status').dataset.state === 'error');
  assert.match(await page.locator('#dimension-error').innerText(), /Join needs the new shape to touch/);
  await press(page, 'Enter');
  assert.equal(await status(page).getAttribute('data-editing'), 'true', 'a refused Join keeps the session open');
  await page.locator('#panel-operation').selectOption('new');
  await page.waitForFunction(() => document.querySelector('#status').dataset.state === 'ready');
  await press(page, 'Escape');
  await expectIdle(page);
  assert.equal((await features(page)).length, 6, 'cancelling adds nothing');

  // 8. Editing an earlier feature carries everything that sits on its faces.
  const beforeEdit = Number(await status(page).getAttribute('data-volume'));
  await page.locator('.timeline-feature').first().dblclick();
  assert.equal(await page.locator('#placement-chip').innerText(), 'XY plane');
  await field(page, 'Height').fill('15');
  await page.waitForFunction((volume) => Number(document.querySelector('#status').dataset.previewVolume) < volume, beforeEdit);
  await press(page, 'Enter');
  await expectIdle(page);
  assert.equal((await features(page))[0].height, 15);
  assert.equal(Number(await status(page).getAttribute('data-bodies')), 4);
  const edited = Number(await status(page).getAttribute('data-volume'));
  assert.ok(edited < beforeEdit);

  // 9. One Undo step per feature (the earlier edit was one step too), all the way back,
  // and Redo forwards again.
  for (let count = 6; count >= 0; count--) {
    await page.getByRole('button', { name: 'Undo', exact: true }).click();
    await page.waitForFunction((expected) => document.querySelectorAll('.timeline-feature').length === expected && document.querySelector('#status').dataset.state === 'ready', count);
  }
  for (let i = 0; i < 7; i++) await page.getByRole('button', { name: 'Redo', exact: true }).click();
  await page.waitForFunction(() => document.querySelectorAll('.timeline-feature').length === 6 && document.querySelector('#status').dataset.state === 'ready');
  assert.equal((await features(page))[0].height, 15, 'Redo replays the edit');
  assert.ok(Math.abs(Number(await status(page).getAttribute('data-volume')) - edited) < 1e-6);
  return { bodies: 4 };
}

export async function exerciseCylinder(page) {
  // Cylinder on an origin plane by real pointer; diameter and height handles; typed values.
  await createCylinder(page).click();
  await expectTool(page, 'plane');
  assert.equal(await page.locator('#panel-title').innerText(), 'CYLINDER');
  assert.equal(await page.locator('.panel-row[data-slot="width"]').isHidden(), true);
  await pickPlane(page, 'XY');
  const centre = await pointerTo(page, 'XY', [10, 10]);
  await page.mouse.move(centre.x, centre.y);
  await page.mouse.click(centre.x, centre.y);
  await expectTool(page, 'size');
  const rim = await pointerTo(page, 'XY', [15, 10]);
  await page.mouse.move((centre.x + rim.x) / 2, (centre.y + rim.y) / 2);
  await page.mouse.move(rim.x, rim.y, { steps: 3 });
  assert.match(await field(page, 'Diameter').inputValue(), /^[1-9][0-9.]*$/, `the diameter follows the pointer while sizing (${await field(page, 'Diameter').inputValue()})`);
  await page.mouse.click(rim.x, rim.y);
  await expectTool(page, 'edit');
  await page.mouse.move(8, 8);
  assert.equal(await field(page, 'Diameter').inputValue(), '10');
  assert.equal(await field(page, 'Height').inputValue(), '25');
  await previewVolume(page, Math.PI * 25 * 25);

  // The click that finished the footprint leaves Height ready to type, and Tab / Shift+Tab go round the two values on the
  // canvas, Diameter and Height, never on to the panel's Position, Operation or OK; each comes with its text selected.
  await focusedLabel(page, 'Height dimension');
  for (const [key, name] of [['Tab', 'Diameter'], ['Tab', 'Height'], ['Tab', 'Diameter'], ['Shift+Tab', 'Height'], ['Shift+Tab', 'Diameter']]) {
    await press(page, key);
    await focusedLabel(page, `${name} dimension`);
  }
  await page.keyboard.type('20');
  assert.equal(await field(page, 'Diameter').inputValue(), '20', 'the typed number replaced the Diameter');
  await previewVolume(page, Math.PI * 100 * 25);
  await press(page, 'Tab');
  await focusedLabel(page, 'Height dimension');
  if (process.env.TYPED_FOCUS_SHOTS) {
    await mkdir(process.env.TYPED_FOCUS_SHOTS, { recursive: true });
    await page.screenshot({ path: `${process.env.TYPED_FOCUS_SHOTS}/cylinder-tab-to-height.png` });
  }
  await page.keyboard.type('30');
  assert.equal(await field(page, 'Height').inputValue(), '30', 'Tab selected the Height: typing replaced it');
  await previewVolume(page, Math.PI * 100 * 30);
  await field(page, 'Height').fill('25');
  await previewVolume(page, Math.PI * 100 * 25);

  // Typed diameter and height stay in sync between the panel and the on-canvas labels.
  await field(page, 'Diameter').fill('20');
  await previewVolume(page, Math.PI * 100 * 25);
  assert.equal(await field(page, 'Diameter dimension').inputValue(), '20');
  await field(page, 'Height dimension').fill('30');
  assert.equal(await field(page, 'Height').inputValue(), '30');
  await previewVolume(page, Math.PI * 100 * 30);
  await assertOverlayLayout(page);
  const overlap = await page.evaluate(() => {
    const visible = (element) => !element.hidden && element.getClientRects().length > 0;
    const labels = [...document.querySelectorAll('.dim-label')].filter(visible).map((el) => el.getBoundingClientRect());
    const handles = [...document.querySelectorAll('.handle')].filter(visible).map((el) => el.getBoundingClientRect());
    const apart = (a, b) => a.right <= b.left || b.right <= a.left || a.bottom <= b.top || b.bottom <= a.top;
    return labels.some((label) => handles.some((handle) => !apart(label, handle)));
  });
  assert.equal(overlap, false, 'labels keep clear of the interactive handles');
  assert.equal(await page.locator('.handle-corner:visible').count(), 1, 'one radial handle');

  // Diameter arrow: press without a jump, drag outward to grow, release keeps the session.
  const camera = await page.locator('canvas').getAttribute('data-camera');
  const arrow = page.getByRole('button', { name: 'Drag Diameter', exact: true });
  const drag = await dragHandle(page, arrow, { x: 24, y: 0 });
  assert.equal(await field(page, 'Diameter').inputValue(), '20', 'press offset must not cause a jump');
  await drag.finish();
  const grown = Number(await field(page, 'Diameter').inputValue());
  assert.ok(grown > 20.5, `dragging out grows the diameter (${grown})`);
  assert.equal(await arrow.getAttribute('data-dragging'), 'true');
  await previewVolume(page, Math.PI * (grown / 2) ** 2 * 30);
  await page.mouse.up();
  assert.equal(await status(page).getAttribute('data-tool'), 'edit', 'releasing keeps the session open');
  const shrink = await dragHandle(page, arrow, { x: -40, y: 0 });
  await shrink.finish();
  await page.mouse.up();
  const shrunk = Number(await field(page, 'Diameter').inputValue());
  assert.ok(shrunk < grown, `dragging in shrinks the diameter (${shrunk} < ${grown})`);
  const heightArrow = page.getByRole('button', { name: 'Drag Height', exact: true });
  const vector = await heightArrow.evaluate((el) => ({ x: Number(el.dataset.dragX), y: Number(el.dataset.dragY) }));
  const heightDrag = await dragHandle(page, heightArrow, { x: vector.x * 10, y: vector.y * 10 });
  await heightDrag.finish();
  await page.mouse.up();
  near(Number(await field(page, 'Height').inputValue()), 40, 0.6, 'the height arrow grows the cylinder');
  assert.equal(await page.locator('canvas').getAttribute('data-camera'), camera, 'handle drags never move the camera');
  assert.equal((await features(page)).length, 0, 'nothing is accepted before OK');

  // Enter accepts one cylinder; the diameter is retained, as is the centre.
  await field(page, 'Diameter').fill('20');
  await field(page, 'Height').fill('30');
  await previewVolume(page, Math.PI * 100 * 30);
  await press(page, 'Enter');
  await acceptedVolume(page, Math.PI * 100 * 30, 1);
  const [cylinder] = await features(page);
  assert.deepEqual({ type: cylinder.type, u: cylinder.u, v: cylinder.v, diameter: cylinder.diameter, height: cylinder.height },
    { type: 'cylinder', u: 10, v: 10, diameter: 20, height: 30 });
  assert.equal(await page.locator('.timeline-feature').first().innerText(), 'Cylinder · Ø20 × 30 mm');

  // The cylinder is editable from the timeline; Escape restores it.
  await page.locator('.timeline-feature').first().dblclick();
  assert.equal(await page.locator('#placement-chip').innerText(), 'XY plane');
  assert.equal(await field(page, 'Diameter').inputValue(), '20');
  await field(page, 'Diameter').fill('8');
  await previewVolume(page, Math.PI * 16 * 30);
  await press(page, 'Escape');
  await acceptedVolume(page, Math.PI * 100 * 30, 1);

  // Its flat top is a creation plane; its curved wall is not.
  // The origin shows for a plane pick even with its Browser eye off, and an origin patch may lie in front of the wall here: the
  // wall itself is never offered, whatever else is.
  await page.getByRole('button', { name: 'Origin', exact: true }).click();
  await createCylinder(page).click();
  const wall = await worldTo(page, [20, 10, 15]);
  await page.mouse.move(wall.x - 2, wall.y);
  await page.mouse.move(wall.x, wall.y);
  await page.waitForTimeout(150);
  assert.doesNotMatch(await page.locator('#viewport').getAttribute('data-hover') ?? '', /^face/, 'the curved wall is not a creation plane');
  await press(page, 'Escape');
  await expectIdle(page);
  await createCylinder(page).click();
  await chooseFace(page, [10, 10, 30], 'face +z', 'top face · Cylinder 1');
  await press(page, 'Escape');
  await expectIdle(page);
  await page.getByRole('button', { name: 'Origin', exact: true }).click();
  await page.screenshot({ path: '.cache/cylinder.png' });
}
