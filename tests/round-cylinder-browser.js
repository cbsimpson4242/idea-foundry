import assert from 'node:assert/strict';
import { createProjector } from './projection.js';
import { expectTool, pickPlane, pointerTo } from './box-tool-browser.js';
import { sectionConic } from '../src/round-section.js';

// The case that motivated the two handles: a cylinder whose top rim is filleted and whose bottom rim is
// chamfered. Real pointer events on the rim's one handle, then (a second size typed) on its handle B, give a fillet with an
// elliptical section,
// the blend and the flat top beside it are outlined, and the bottom rim takes a two-distance chamfer.
const status = (page) => page.locator('#status');
const features = async (page) => JSON.parse(await status(page).getAttribute('data-features') || '[]');
const draft = async (page) => JSON.parse(await status(page).getAttribute('data-round-draft') || 'null');
const settled = (page) => page.waitForFunction(() => document.querySelector('#status').dataset.state === 'ready', undefined, { timeout: 10000 });
const accepted = (page, count) => page.waitForFunction((expected) => {
  const s = document.querySelector('#status');
  return s.dataset.state === 'ready' && !s.dataset.rounding && JSON.parse(s.dataset.features || '[]').length === expected;
}, count, { timeout: 10000 });
const volumeNear = (page, name, expected, tolerance = 2e-3) => page.waitForFunction(([key, value, tol]) => {
  const s = document.querySelector('#status');
  return s.dataset.state === 'ready' && Math.abs(Number(s.dataset[key]) - value) <= tol * Math.max(1, value);
}, [name, expected, tolerance], { timeout: 10000 });

// Volume of the blend revolved round the cylinder axis: the region between the corner and the arc, as (radius, height).
function ringRemoved(radius, a, b, corner = 'top') {
  const conic = sectionConic([-1, 0, 0], [0, 0, corner === 'top' ? -1 : 1], a, b);
  const polygon = [[radius, 0]];
  for (let step = 0; step <= 400; step++) {
    const w = conic.start + (conic.end - conic.start) * step / 400;
    const local = [0, 1, 2].map((axis) => conic.centre[axis] + conic.a * Math.cos(w) * conic.major[axis] + conic.b * Math.sin(w) * conic.minor[axis]);
    polygon.push([radius + local[0], local[2]]);
  }
  let moment = 0;
  for (let index = 0; index < polygon.length; index++) {
    const [x0, z0] = polygon[index];
    const [x1, z1] = polygon[(index + 1) % polygon.length];
    moment += (x0 + x1) * (x0 * z1 - x1 * z0) / 6;
  }
  return 2 * Math.PI * Math.abs(moment);
}

async function handle(page, id) {
  return page.evaluate((which) => {
    const host = document.querySelector('#round-gizmo');
    const element = host.querySelector(`.rg-handle.rg-${which}`);
    if (host.hasAttribute('hidden') || !element || element.hasAttribute('hidden')) return null;
    const disc = element.querySelector('.rg-disc');
    const guide = host.querySelector(`.rg-guide.rg-${which}`);
    const box = document.querySelector('#viewport').getBoundingClientRect();
    const [x1, y1, x2, y2] = ['x1', 'y1', 'x2', 'y2'].map((name) => Number(guide.getAttribute(name)));
    const length = Math.hypot(x2 - x1, y2 - y1) || 1;
    const x = box.left + Number(disc.getAttribute('cx'));
    const y = box.top + Number(disc.getAttribute('cy'));
    return { x, y, dx: (x2 - x1) / length, dy: (y2 - y1) / length, owner: document.elementFromPoint(x, y)?.closest('[data-handle]')?.dataset.handle };
  }, id);
}

// Hover around a circular rim until one of its visible points pre-selects the edge, then click it.
async function clickRim(page, centre, radius, z) {
  const project = await createProjector(page);
  for (let step = 0; step < 24; step++) {
    const angle = (step / 24) * Math.PI * 2;
    const point = project([centre[0] + radius * Math.cos(angle), centre[1] + radius * Math.sin(angle), z]);
    await page.mouse.move(point.x + 3, point.y + 3);
    await page.mouse.move(point.x, point.y);
    const hit = await page.evaluate(() => document.querySelector('#viewport').dataset.preselectEdge);
    // Exact topology selection now includes seams and tangent boundaries. Confirm this
    // hover is the requested horizontal rim, rather than accepting any nearby edge.
    const onRim = hit && hit.split('|').slice(1).every(tuple => Math.abs(Number(tuple.split(',')[2]) - z) < 1e-4);
    if (onRim) { await page.mouse.click(point.x, point.y); return; }
  }
  assert.fail('no visible point of the rim could be picked');
}

export async function exerciseRoundCylinder(page) {
  await page.getByRole('button', { name: 'Create Cylinder', exact: true }).click();
  await pickPlane(page, 'XY');
  const centre = await pointerTo(page, 'XY', [10, 10]);
  await page.mouse.move(centre.x, centre.y);
  await page.mouse.click(centre.x, centre.y);
  await expectTool(page, 'size');
  const rim = await pointerTo(page, 'XY', [16, 10]);
  await page.mouse.move((centre.x + rim.x) / 2, (centre.y + rim.y) / 2);
  await page.mouse.move(rim.x, rim.y, { steps: 3 });
  await page.mouse.click(rim.x, rim.y);
  await expectTool(page, 'edit');
  await page.keyboard.press('Enter');
  await accepted(page, 1);
  await page.mouse.move(8, 8);
  const [cylinder] = await features(page);
  const radius = cylinder.diameter / 2;
  const height = cylinder.height;
  const whole = Math.PI * radius * radius * height;
  await volumeNear(page, 'volume', whole);
  assert.equal(await page.locator('canvas').getAttribute('data-round-outline'), '0', 'a plain cylinder has no round outline');

  // The top rim: its one handle first (an equal fillet), then a second size typed brings A (across the flat top) and B (down
  // the wall).
  await clickRim(page, [cylinder.u, cylinder.v], radius, height);
  await page.waitForFunction(() => JSON.parse(document.querySelector('#viewport').dataset.edges).length === 1, null, { timeout: 5000 });
  const gripA = await handle(page, 'a');
  assert.ok(gripA && gripA.owner === 'round-a' && !await handle(page, 'b'), 'one handle is on the rim');
  // Small sizes on this 10 mm cylinder: Alt keeps the drags free (three decimals).
  await page.mouse.move(gripA.x, gripA.y);
  await page.keyboard.down('Alt');
  await page.mouse.down();
  await page.mouse.move(gripA.x + gripA.dx * 8, gripA.y + gripA.dy * 8, { steps: 4 });
  await page.mouse.up();
  await settled(page);
  const equal = await draft(page);
  assert.ok(equal.size > 0 && equal.size2 === undefined, `an equal fillet (${equal.size})`);
  await page.getByLabel('Radius B', { exact: true }).fill(String(Math.round(equal.size * 1.2 * 1000) / 1000));
  await settled(page);
  const afterA = await handle(page, 'b');
  assert.ok(afterA && afterA.owner === 'round-b', 'two sizes: handle B is on the wall');
  await page.mouse.move(afterA.x, afterA.y);
  await page.mouse.down();
  await page.mouse.move(afterA.x + afterA.dx * 18, afterA.y + afterA.dy * 18, { steps: 5 });
  await page.mouse.up();
  await page.keyboard.up('Alt');
  await settled(page);
  const round = await draft(page);
  assert.equal(round.kind, 'fillet');
  assert.ok(round.size2 > round.size, `the wall side grew further (${round.size} x ${round.size2})`);
  await volumeNear(page, 'previewVolume', whole - ringRemoved(radius, round.size, round.size2));
  assert.ok(Number(await page.locator('canvas').getAttribute('data-round-outline')) >= 40, 'the blend and the flat top beside it are outlined while previewing');
  await page.keyboard.press('Enter');
  await accepted(page, 2);
  const [, fillet] = await features(page);
  assert.deepEqual([fillet.kind, fillet.size, fillet.size2], ['fillet', round.size, round.size2]);
  await volumeNear(page, 'volume', whole - ringRemoved(radius, round.size, round.size2));
  assert.ok(Number(await page.locator('canvas').getAttribute('data-round-outline')) >= 40, 'the accepted fillet keeps its outline');
  await page.screenshot({ path: '.cache/round-cylinder-fillet.png' });

  // The bottom rim takes a chamfer with two distances.
  await clickRim(page, [cylinder.u, cylinder.v], radius, 0);
  await page.waitForFunction(() => JSON.parse(document.querySelector('#viewport').dataset.edges).length === 1, null, { timeout: 5000 });
  await page.keyboard.press('f');
  await page.waitForFunction(() => document.querySelector('#status').dataset.rounding === 'true', null, { timeout: 5000 });
  await page.getByRole('button', { name: 'Chamfer', exact: true }).click();
  await page.getByLabel('Distance A', { exact: true }).fill('1');
  await page.getByLabel('Distance B', { exact: true }).fill('2.5');
  // The chamfer removes a 1 x 2.5 right triangle (1 across the bottom, 2.5 up the wall) revolved round the axis.
  const chamferRemoved = 2 * Math.PI * (0.5 * 1 * 2.5) * (radius - 1 / 3);
  await volumeNear(page, 'previewVolume', whole - ringRemoved(radius, round.size, round.size2) - chamferRemoved);
  const chamfer = await draft(page);
  assert.deepEqual([chamfer.kind, chamfer.size, chamfer.size2], ['chamfer', 1, 2.5]);
  await page.keyboard.press('Enter');
  await accepted(page, 3);
  assert.ok(Number(await page.locator('canvas').getAttribute('data-round-outline')) >= 80, 'both rounds are outlined');
  assert.match(await page.locator('.timeline-feature').nth(2).getAttribute('title'), /^Chamfer · 1 × 2.5 mm · 1 edge$/);
  await volumeNear(page, 'volume', whole - ringRemoved(radius, round.size, round.size2) - chamferRemoved);
  // A close look for the evidence screenshot: zoom in on the cylinder (nothing is picked after this).
  const look = (await createProjector(page))([cylinder.u, cylinder.v, height / 2]);
  await page.mouse.move(look.x, look.y);
  for (let step = 0; step < 3; step++) await page.mouse.wheel(0, -200);
  await settled(page);
  await page.mouse.move(8, 8);
  await page.screenshot({ path: '.cache/round-cylinder-both.png' });
  // One Undo per round brings the cylinder back.
  await page.getByRole('button', { name: 'Undo' }).click();
  await accepted(page, 2);
  await page.getByRole('button', { name: 'Undo' }).click();
  await accepted(page, 1);
  await volumeNear(page, 'volume', whole);
  assert.equal(await page.locator('canvas').getAttribute('data-round-outline'), '0');
  await page.getByRole('button', { name: 'Redo' }).click();
  await page.getByRole('button', { name: 'Redo' }).click();
  await accepted(page, 3);
  await volumeNear(page, 'volume', whole - ringRemoved(radius, fillet.size, fillet.size2) - chamferRemoved);
}
