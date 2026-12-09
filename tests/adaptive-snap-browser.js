import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { createProjector } from './projection.js';
import { expectTool, field, pickPlane, pointerTo } from './box-tool-browser.js';
import { SNAP_STEPS, snapStep } from '../src/drag-snap.js';

// Zoom-adaptive snapping of a handle drag (src/drag-snap.js), with the real mouse on a new Cylinder's diameter arrow, as in the
// report: zoomed out, a diameter typed as 81.9 mm and then dragged lands on round values (multiples of a 5 mm or coarser step),
// never on 0.1 mm noise; zoomed in close the same arrow steps by 0.1 mm, so fine values are reachable; Alt is free. Values are
// read from the panel's Diameter field and the arrow's `data-snap-step`; nothing is driven through a test hook.
const status = (page) => page.locator('#status');
const frames = (page, count = 3) => page.evaluate((n) => new Promise((done) => { const tick = (left) => (left ? requestAnimationFrame(() => tick(left - 1)) : done()); tick(n); }), count);
const ready = (page) => page.waitForFunction(() => { const s = document.querySelector('#status'); return s.dataset.state === 'ready' && s.dataset.editing === 'true'; }, null, { timeout: 15000 });
const draft = async (page) => JSON.parse(await status(page).getAttribute('data-preview-feature') || 'null');
const onStep = (value, step) => Math.abs(value / step - Math.round(value / step)) < 1e-9;
const decimals = (text) => (text.split('.')[1] ?? '').length;

// The arrow's centre and the screen direction in which dragging it grows the diameter (away from the top centre).
async function arrowAt(page) {
  const arrow = page.getByRole('button', { name: 'Drag Diameter', exact: true });
  const box = await arrow.boundingBox();
  const feature = await draft(page);
  const centre = (await createProjector(page))([feature.u, feature.v, feature.height]);
  const at = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  const length = Math.hypot(at.x - centre.x, at.y - centre.y) || 1;
  return { arrow, at, out: { x: (at.x - centre.x) / length, y: (at.y - centre.y) / length } };
}
// The top rim point the arrow belongs to (the plane axis direction that points most towards the arrow).
async function rimPoint(page) {
  const feature = await draft(page);
  const project = await createProjector(page);
  const { at } = await arrowAt(page);
  const top = [feature.u, feature.v, feature.height];
  const radius = feature.diameter / 2;
  const rims = [[1, 0], [0, 1], [-1, 0], [0, -1]].map(([a, b]) => [top[0] + a * radius, top[1] + b * radius, top[2]]);
  return rims.map((point) => ({ point, screen: project(point) })).reduce((best, item) => (Math.hypot(item.screen.x - at.x, item.screen.y - at.y) < Math.hypot(best.screen.x - at.x, best.screen.y - at.y) ? item : best));
}
// The diameter step the app should choose at this zoom: twice the millimetres per pixel along the rim's radial direction.
async function predictedStep(page) {
  const feature = await draft(page);
  const project = await createProjector(page);
  const rim = await rimPoint(page);
  const top = [feature.u, feature.v, feature.height];
  const radius = feature.diameter / 2;
  const dir = rim.point.map((value, axis) => (value - top[axis]) / radius);
  const a = project(rim.point);
  const b = project(rim.point.map((value, axis) => value + dir[axis]));
  return snapStep(2 / Math.hypot(b.x - a.x, b.y - a.y));
}
// Wheel over the top face just inside the rim, at the first spot from 30 px in where the canvas itself is under the pointer (an
// arrow, a dimension label or a leader would take the wheel): the zoom is anchored there, so the rim stays on screen.
async function wheelAtRim(page, deltaY) {
  const { screen } = await rimPoint(page);
  const { out } = await arrowAt(page);
  const spots = [30, 45, 60, 80, 100, 130, 160].map((inset) => ({ x: screen.x - out.x * inset, y: screen.y - out.y * inset }));
  const spot = await page.evaluate((list) => list.find(({ x, y }) => document.elementFromPoint(x, y)?.tagName === 'CANVAS') ?? null, spots);
  assert.ok(spot, 'a spot on the canvas inside the rim to zoom at');
  await page.mouse.move(spot.x, spot.y);
  await page.mouse.wheel(0, deltaY);
  await frames(page, 4);
}
// Presses the arrow and lets go without moving: the step the drag would use, and the value must not change.
async function stepOnPress(page) {
  const { arrow, at } = await arrowAt(page);
  const before = await field(page, 'Diameter').inputValue();
  await page.mouse.move(at.x, at.y);
  await page.mouse.down();
  await page.mouse.move(at.x, at.y);
  assert.equal(await arrow.getAttribute('data-dragging'), 'true', 'the press starts a drag');
  const step = Number(await arrow.getAttribute('data-snap-step'));
  await page.mouse.up();
  await ready(page);
  assert.equal(await field(page, 'Diameter').inputValue(), before, 'a press without a move changes nothing');
  return step;
}
// Holds the arrow and walks outwards `count` times by `pixels`, reading the Diameter after every move.
async function walk(page, { count, pixels, alt = false, screenshot = null }) {
  const { at, out } = await arrowAt(page);
  await page.mouse.move(at.x, at.y);
  if (alt) await page.keyboard.down('Alt');
  await page.mouse.down();
  const texts = [];
  let pointer = { ...at };
  for (let index = 0; index < count; index++) {
    pointer = { x: pointer.x + out.x * pixels, y: pointer.y + out.y * pixels };
    await page.mouse.move(pointer.x, pointer.y);
    await frames(page, 1);
    texts.push(await field(page, 'Diameter').inputValue());
  }
  if (screenshot) await page.screenshot({ path: screenshot });
  await page.mouse.up();
  if (alt) await page.keyboard.up('Alt');
  await ready(page);
  return texts;
}

export async function exerciseAdaptiveSnap(page, label = '', evidence = null) {
  if (evidence) await mkdir(evidence, { recursive: true });
  // A new cylinder at the origin, left in its edit session.
  await page.getByRole('button', { name: 'Create Cylinder', exact: true }).click();
  await pickPlane(page, 'XY');
  const middle = await pointerTo(page, 'XY', [0, 0]);
  await page.mouse.move(middle.x, middle.y);
  await page.mouse.click(middle.x, middle.y);
  await expectTool(page, 'size');
  const edge = await pointerTo(page, 'XY', [20, 0]);
  await page.mouse.move((middle.x + edge.x) / 2, (middle.y + edge.y) / 2);
  await page.mouse.move(edge.x, edge.y, { steps: 3 });
  await page.mouse.click(edge.x, edge.y);
  await expectTool(page, 'edit');
  await page.mouse.move(8, 8);
  await field(page, 'Diameter').fill('81.9');
  await page.waitForFunction(() => JSON.parse(document.querySelector('#status').dataset.previewFeature || 'null')?.diameter === 81.9, null, { timeout: 15000 });
  await ready(page);
  await page.getByRole('button', { name: 'Fit view' }).click();
  await frames(page, 8);

  // 1. Zoomed out until the diameter step is at least 10 mm (5 mm for the radius the arrow moves): every dragged value is a
  // multiple of it, written cleanly.
  for (let attempt = 0; attempt < 30 && await predictedStep(page) < 10; attempt++) await wheelAtRim(page, 120);
  await wheelAtRim(page, 120); // one notch past the threshold, so the press point (just outside the rim) agrees
  const coarse = await stepOnPress(page);
  assert.ok(coarse >= 10, `${label} zoomed out, the diameter steps by at least 10 mm (${coarse})`);
  assert.ok(SNAP_STEPS.includes(coarse), `${label} the step is a rung of the ladder (${coarse})`);
  const rung = (step) => SNAP_STEPS.indexOf(step);
  assert.ok(Math.abs(rung(coarse) - rung(await predictedStep(page))) <= 1, `${label} the step follows the pixel size at the arrow`);
  const out = await walk(page, { count: 12, pixels: 6, screenshot: evidence && `${evidence}/zoomed-out-${label || 'run'}.png` });
  const outValues = out.map(Number);
  for (const [index, value] of outValues.entries()) {
    assert.ok(onStep(value, coarse), `${label} zoomed out, ${out[index]} is a multiple of ${coarse} (${out.join(', ')})`);
    assert.equal(decimals(out[index]), 0, `${label} zoomed out, ${out[index]} is written without decimals`);
  }
  assert.ok(new Set(outValues).size >= 3, `${label} the drag walks through several values (${out.join(', ')})`);
  assert.ok(outValues.at(-1) > 81.9, `${label} dragging outwards grows the diameter (${out.join(', ')})`);
  const released = (await draft(page)).diameter;
  assert.ok(onStep(released, coarse), `${label} the stored diameter ${released} is on the step`);

  // 2. Zoomed in close until the step is 0.1 mm: a slow drag reaches values that are not multiples of 0.5 mm.
  for (let attempt = 0; attempt < 60 && await predictedStep(page) > 0.1; attempt++) await wheelAtRim(page, -120);
  await wheelAtRim(page, -120); // one notch past the threshold, so the press point (just outside the rim) agrees
  const fine = await stepOnPress(page);
  assert.equal(fine, 0.1, `${label} zoomed in close, the diameter steps by 0.1 mm`);
  const near = await walk(page, { count: 16, pixels: 6, screenshot: evidence && `${evidence}/zoomed-in-${label || 'run'}.png` });
  const nearValues = near.map(Number);
  for (const [index, value] of nearValues.entries()) {
    assert.ok(onStep(value, 0.1), `${label} zoomed in, ${near[index]} is a multiple of 0.1 (${near.join(', ')})`);
    assert.ok(decimals(near[index]) <= 1, `${label} zoomed in, ${near[index]} has at most one decimal`);
  }
  assert.ok(nearValues.some((value) => !onStep(value, 0.5)), `${label} zoomed in, fine values are reachable (${near.join(', ')})`);
  assert.ok(new Set(nearValues).size >= 5, `${label} zoomed in, the drag walks through many values (${near.join(', ')})`);

  // 3. Alt is free: three decimals, off the 0.1 mm step.
  const free = await walk(page, { count: 6, pixels: 1, alt: true });
  assert.ok(free.some((text) => decimals(text) > 1), `${label} Alt drags are not snapped (${free.join(', ')})`);

  await page.keyboard.press('Escape');
  await expectTool(page, 'idle');
  return { coarse, fine, out, near, free };
}
