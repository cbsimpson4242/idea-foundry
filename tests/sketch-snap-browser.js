// Object snaps while drawing a sketch, by the real pointer: the marker names the snap before the click, and the click lands on it exactly.
import assert from 'node:assert/strict';
import { createProjector } from './projection.js';
import { planePoint } from '../src/frames.js';
import { originPlane } from './origin-pick.js';

const draft = (page) => page.locator('#viewport').getAttribute('data-sketch-draft').then(JSON.parse);
const snap = (page) => page.locator('#viewport').getAttribute('data-sketch-snap').then((v) => (v ? JSON.parse(v) : null));
const at = async (page, p) => (await createProjector(page))(planePoint('XY', ...p));
const tool = (page, name) => page.getByRole('button', { name, exact: true }).click();
// Alt bypasses snapping: exact placement for the set-up geometry.
async function exact(page, p) { const q = await at(page, p); await page.keyboard.down('Alt'); await page.mouse.click(q.x, q.y); await page.keyboard.up('Alt'); }
// A few pixels off the target, as a hand would be.
async function hoverNear(page, p, dx = 4, dy = -3) { const q = await at(page, p); await page.mouse.move(q.x + dx, q.y + dy, { steps: 3 }); return { x: q.x + dx, y: q.y + dy }; }
const pt = (s, id) => { const p = s.points.find((q) => q.id === id); return [p.u, p.v]; };
// The set-up geometry is placed through the camera projection, so nominal positions hold to a few micrometres.
const closeTo = (actual, expected, t = 1e-3) => assert.ok(actual.every((v, i) => Math.abs(v - expected[i]) <= t), `${JSON.stringify(actual)} != ${JSON.stringify(expected)}`);

export async function exerciseSketchSnaps(page) {
  await page.getByRole('button', { name: 'Create Sketch', exact: true }).click();
  await originPlane(page, 'XY').click();
  await page.locator('#sketch-panel[data-phase="draw"]').waitFor();
  const mark = page.locator('#sketch-snap');
  // The marker's root is a zero-size anchor on the snap point; its glyph is what shows.
  const shown = () => mark.locator('i').isVisible();

  // Set-up: a horizontal line, a vertical line across it, and a circle.
  await tool(page, 'Line');
  await exact(page, [0, 0]); await exact(page, [22, 0]); await page.keyboard.press('Escape');
  await exact(page, [7, -9]); await exact(page, [7, 13]); await page.keyboard.press('Escape');
  await tool(page, 'Circle');
  await exact(page, [40, 3]); await exact(page, [46, 3]);
  let s = await draft(page);
  assert.equal(s.entities.length, 3);

  // With the Line tool, the marker names what is under the pointer before any click.
  await tool(page, 'Line');
  await hoverNear(page, [11, 0]);
  assert.equal(await shown(), true);
  assert.equal(await mark.getAttribute('data-kind'), 'midpoint');
  assert.equal(await mark.locator('span').textContent(), 'Midpoint');
  closeTo((await snap(page)).p, [11, 0]);
  // The marker sits on the snap point, not under the pointer.
  const target = await at(page, [11, 0]);
  const box = await mark.boundingBox();
  assert.ok(Math.abs(box.x - target.x) <= 1 && Math.abs(box.y - target.y) <= 1, 'marker on the midpoint');

  for (const [p, kind, label] of [[[7, 0], 'intersection', 'Intersection'], [[40, 9], 'quadrant', 'Quadrant'], [[34, 3], 'quadrant', 'Quadrant'], [[22, 0], 'point', 'Point'], [[7, 2], 'midpoint', 'Midpoint'], [[40, 3], 'point', 'Point']]) {
    await hoverNear(page, p);
    assert.equal(await mark.getAttribute('data-kind'), kind, `${label} at ${p}`);
    assert.equal(await mark.locator('span').textContent(), label);
    closeTo((await snap(page)).p, p);
  }
  // Away from everything there is no marker (the grid takes the point); Alt turns snapping off.
  await hoverNear(page, [30, -20]);
  assert.equal(await shown(), false);
  assert.equal(await snap(page), null);
  await page.keyboard.down('Alt');
  await hoverNear(page, [11, 0], 5, -2);
  assert.equal(await shown(), false, 'Alt bypasses snaps');
  await page.keyboard.up('Alt');

  // A click lands exactly on the snap: a line from the first line's midpoint to the circle's top quadrant.
  const from = await hoverNear(page, [11, 0]);
  const fromSnap = (await snap(page)).p;
  await page.mouse.click(from.x, from.y);
  assert.equal(await shown(), false, 'the marker clears on the press');
  const to = await hoverNear(page, [40, 9]);
  assert.equal(await mark.getAttribute('data-kind'), 'quadrant', 'the second point of a line snaps too');
  const toSnap = (await snap(page)).p;
  await page.mouse.click(to.x, to.y);
  await page.keyboard.press('Escape');
  s = await draft(page);
  const line = s.entities.at(-1);
  assert.equal(line.kind, 'line');
  closeTo(pt(s, line.a), [11, 0]);
  closeTo(pt(s, line.b), [40, 9]);
  // Exactly the snap point, not the pointer position a few pixels away.
  closeTo(pt(s, line.a), fromSnap, 1e-6);
  closeTo(pt(s, line.b), toSnap, 1e-6);

  // An intersection click lands on the crossing.
  const cross = await hoverNear(page, [7, 0], -4, 3);
  const crossSnap = await snap(page);
  assert.equal(crossSnap.kind, 'intersection');
  await page.mouse.click(cross.x, cross.y);
  const end = await at(page, [7, 0]);
  await page.keyboard.down('Alt'); await page.mouse.click(end.x - 60, end.y + 70); await page.keyboard.up('Alt');
  await page.keyboard.press('Escape');
  s = await draft(page);
  closeTo(pt(s, s.entities.at(-1).a), crossSnap.p, 1e-6);

  // No marker for tools that do not place points, or once the sketch ends.
  await tool(page, 'Select');
  await hoverNear(page, [11, 0]);
  assert.equal(await shown(), false, 'Select does not snap a hover');
  await page.locator('#sketch-cancel').click();await page.locator('#sketch-discard-ok').click();
  await page.locator('#sketch-panel').waitFor({ state: 'hidden' });
  await hoverNear(page, [11, 0]);
  assert.equal(await shown(), false);
}
