// Tangent inference while drawing, by the real pointer: a line off the end of an arc, a line onto a circle and a 3-Point Arc
// off the end of a line. The T glyph shows before the click, the click lands exactly tangent with a Tangent constraint (and
// the point-on-curve its snap gives), Alt bypasses it, and one Draft Undo removes the entity with what it inferred.
import assert from 'node:assert/strict';
import { createProjector } from './projection.js';
import { planePoint } from '../src/frames.js';
import { originPlane } from './origin-pick.js';

const draft = (page) => page.locator('#viewport').getAttribute('data-sketch-draft').then(JSON.parse);
const dataset = (page, name) => page.locator('#viewport').evaluate((node, key) => node.dataset[key] ?? '', name);
const snap = (page) => dataset(page, 'sketchSnap').then((v) => (v ? JSON.parse(v) : null));
const at = async (page, p) => (await createProjector(page))(planePoint('XY', ...p));
const tool = (page, name) => page.getByRole('button', { name, exact: true }).click();
async function menu(page, group, item) {
  await page.locator(`#sketch-${group}-button`).click();
  await page.locator(`#sketch-${group}-menu`).waitFor({ state: 'visible' });
  await page.locator(`#sketch-${group}-menu`).getByRole('menuitem', { name: item, exact: true }).click();
  await page.locator(`#sketch-${group}-menu`).waitFor({ state: 'hidden' });
}
// Exact set-up points: Local X/Y and the size fields place a click exactly and infer nothing.
async function typedPoint(page, u, v) { await page.getByLabel('Sketch local X', { exact: true }).fill(String(u)); await page.getByLabel('Sketch local Y', { exact: true }).fill(String(v)); await page.getByLabel('Sketch local Y', { exact: true }).press('Enter'); }
async function typedSize(page, a, b) { await page.locator('#sketch-size').fill(String(a)); if (b !== undefined) await page.locator('#sketch-second').fill(String(b)); await page.locator('#sketch-size').press('Enter'); }
async function move(page, p) { const q = await at(page, p); await page.mouse.move(q.x, q.y, { steps: 3 }); return q; }
const undo = (page) => page.getByRole('button', { name: 'Draft Undo', exact: true }).click();
// The grid a free click is rounded to (src/view-orientation.js: gridLevel(distance).scale / 2).
const gridStep = (page) => page.evaluate(() => {
  const [position, target] = JSON.parse(document.querySelector('#viewport canvas').dataset.camera);
  return 10 ** Math.floor(Math.log10(Math.hypot(...position.map((v, i) => v - target[i])) / 6)) / 2;
});
const pt = (s, id) => { const p = s.points.find((q) => q.id === id); return [p.u, p.v]; };
const sub = (u, v) => [u[0] - v[0], u[1] - v[1]];
const unit = (v) => { const l = Math.hypot(...v); return [v[0] / l, v[1] / l]; };
const dot = (u, v) => u[0] * v[0] + u[1] * v[1];
const RAD = Math.PI / 180;
// The angle (0..90 degrees) between two directions.
const between = (d, e) => Math.acos(Math.min(1, Math.abs(dot(unit(d), unit(e))))) / RAD;
const circumcentre = (a, b, c) => {
  const d = 2 * (a[0] * (b[1] - c[1]) + b[0] * (c[1] - a[1]) + c[0] * (a[1] - b[1]));
  const [a2, b2, c2] = [a, b, c].map((p) => p[0] ** 2 + p[1] ** 2);
  return [(a2 * (b[1] - c[1]) + b2 * (c[1] - a[1]) + c2 * (a[1] - b[1])) / d, (a2 * (c[0] - b[0]) + b2 * (a[0] - c[0]) + c2 * (b[0] - a[0])) / d];
};
// A grid point near `around` whose deviation (degrees, from `deviation(p)`) lies inside the tolerance but clearly off zero, so the
// click visibly snaps; the pointer is put exactly on it so the grid rounding keeps it.
function gridPick(around, step, deviation) {
  let best = null;
  for (let i = -4; i <= 4; i += 1) for (let j = -4; j <= 4; j += 1) {
    const p = [Math.round(around[0] / step) * step + i * step, Math.round(around[1] / step) * step + j * step];
    const d = deviation(p);
    if (d > 0.4 && d < 2.2 && (!best || Math.abs(d - 1.2) < Math.abs(best.d - 1.2))) best = { p, d };
  }
  assert.ok(best, 'a grid point within the tolerance');
  return best;
}
const tangents = (s, id) => s.constraints.filter((c) => c.type === 'tangent' && c.entities.includes(id));

export async function exerciseSketchTangent(page) {
  await page.getByRole('button', { name: 'Create Sketch', exact: true }).click();
  await originPlane(page, 'XY').click();
  await page.locator('#sketch-panel[data-phase="draw"]').waitFor();
  const glyph = page.locator('#sketch-infer');
  const step = await gridStep(page);

  // Set-up, placed exactly: a 3-Point Arc about the origin from (10, 0) to 60 degrees, a circle of radius 6 about (40, 0) and a
  // horizontal line from (0, -20) to (20, -20).
  const e = [5, 10 * Math.sin(60 * RAD)];
  await menu(page, 'create', '3-Point Arc');
  await typedPoint(page, 10, 0); await typedPoint(page, 10 * Math.cos(30 * RAD), 10 * Math.sin(30 * RAD)); await typedPoint(page, ...e);
  await tool(page, 'Circle');
  await typedPoint(page, 40, 0); await typedSize(page, 12);
  await tool(page, 'Line');
  await typedPoint(page, 0, -20); await typedSize(page, 20, 0);
  await page.keyboard.press('Escape');
  let s = await draft(page);
  assert.deepEqual(s.entities.map((x) => x.kind), ['arc', 'circle', 'line']);
  const [arc, circle, base] = s.entities;
  const centre = pt(s, arc.c);

  // ---- A line off the arc's end, 1-2 degrees off its tangent: T before the click, exactly tangent after ---------------------
  const tangentAtEnd = [-(e[1] - centre[1]), e[0] - centre[0]];
  const nominal = [e[0] + unit(tangentAtEnd)[0] * 20, e[1] + unit(tangentAtEnd)[1] * 20];
  const aim = gridPick(nominal, step, (p) => between(sub(p, e), tangentAtEnd));
  await move(page, e);
  assert.equal((await snap(page))?.kind, 'point', 'the start snaps to the arc end');
  await page.mouse.down(); await page.mouse.up();
  await move(page, aim.p);
  assert.equal(await dataset(page, 'sketchInfer'), 'tangent', `Tangent shown before the click (${aim.d.toFixed(2)}° off)`);
  assert.equal(await glyph.isVisible(), true);
  assert.equal(await glyph.innerText(), 'T');
  // Alt bypasses it.
  await page.keyboard.down('Alt');
  await move(page, [aim.p[0] + step / 10, aim.p[1]]);
  assert.equal(await dataset(page, 'sketchInfer'), '', 'no inference with Alt held');
  await page.keyboard.up('Alt');
  const before = await draft(page);
  await move(page, aim.p);
  await page.mouse.down(); await page.mouse.up();
  await page.keyboard.press('Escape');
  s = await draft(page);
  let line = s.entities.at(-1);
  assert.equal(line.kind, 'line');
  assert.equal(line.a, arc.e, 'the line starts on the arc end itself');
  assert.deepEqual(tangents(s, line.id).map((c) => c.entities), [[arc.id, line.id]], 'Tangent to the arc');
  assert.ok(between(sub(pt(s, line.b), pt(s, line.a)), sub(pt(s, line.a), centre)) > 90 - 1e-7, 'exactly tangent: perpendicular to the radius');
  // Nothing existing moved (the solver stores coordinates to 1e-9).
  for (const p of before.points) assert.ok(Math.hypot(...sub(pt(s, p.id), [p.u, p.v])) < 1e-9, `point ${p.id} stayed`);
  await undo(page);
  assert.deepEqual(await draft(page), before, 'one Draft Undo removes the line and its Tangent');

  // ---- A line onto the circle near its touch point: moved to the exact touch point, Tangent and point-on-curve ----------------
  const start = [60, 20], c = pt(s, circle.c), r = circle.r;
  const D = Math.hypot(...sub(start, c)), beta = Math.acos(r / D), w = Math.atan2(start[1] - c[1], start[0] - c[0]);
  const touch = [c[0] + r * Math.cos(w + beta), c[1] + r * Math.sin(w + beta)];
  await tool(page, 'Line');
  await typedPoint(page, ...start);
  // The pointer just outside the circle, a degree round from the touch point: the On curve snap takes it.
  const near = [c[0] + (r + 0.05) * Math.cos(w + beta + RAD), c[1] + (r + 0.05) * Math.sin(w + beta + RAD)];
  await move(page, near);
  assert.equal(await dataset(page, 'sketchInfer'), 'tangent', 'Tangent shown before the click');
  assert.equal(await glyph.innerText(), 'T');
  const marker = await snap(page);
  assert.equal(marker.kind, 'curve');
  assert.ok(Math.hypot(...sub(marker.p, touch)) < 1e-5, `the snap marker sits on the touch point: ${marker.p} vs ${touch}`);
  const beforeCircle = await draft(page);
  await page.mouse.down(); await page.mouse.up();
  await page.keyboard.press('Escape');
  s = await draft(page);
  line = s.entities.at(-1);
  assert.deepEqual(tangents(s, line.id).map((k) => k.entities), [[circle.id, line.id]]);
  assert.ok(s.constraints.some((k) => k.type === 'coincident' && k.entity === circle.id && k.points[0] === line.b), 'and its end held on the circle');
  const b = pt(s, line.b);
  assert.ok(Math.abs(Math.hypot(...sub(b, c)) - r) < 1e-9, 'on the circle');
  assert.ok(Math.abs(dot(unit(sub(b, pt(s, line.a))), unit(sub(b, c)))) < 1e-9, 'exactly tangent');
  await undo(page);
  assert.deepEqual(await draft(page), beforeCircle, 'one Draft Undo');

  // ---- A 3-Point Arc off the end of the line: its end moved onto the circle tangent there --------------------------------------
  const s0 = pt(s, base.b), m = [25, -18];
  await menu(page, 'create', '3-Point Arc');
  await move(page, s0);
  assert.equal((await snap(page))?.kind, 'point');
  await page.mouse.down(); await page.mouse.up();
  await typedPoint(page, ...m);
  // The circle tangent to the line at s0 through m has its centre at (20, -20 + 7.25); aim near its point at 0 degrees.
  const aimArc = gridPick([27.25, -12.75], step, (p) => between(sub(s0, circumcentre(s0, m, p)), [0, 1]));
  await move(page, aimArc.p);
  assert.equal(await dataset(page, 'sketchInfer'), 'tangent', `Tangent shown before the click (${aimArc.d.toFixed(2)}° off)`);
  assert.equal(await glyph.innerText(), 'T');
  const beforeArc = await draft(page);
  await page.mouse.down(); await page.mouse.up();
  s = await draft(page);
  const made = s.entities.at(-1);
  assert.equal(made.kind, 'arc');
  assert.equal(made.s, base.b, 'it starts on the line end');
  assert.deepEqual(tangents(s, made.id).map((k) => k.entities), [[base.id, made.id]]);
  assert.ok(Math.abs(pt(s, made.c)[0] - s0[0]) < 1e-9, 'exactly tangent: its centre straight above the start');
  await undo(page);
  assert.deepEqual(await draft(page), beforeArc, 'one Draft Undo');

  await page.locator('#sketch-cancel').click(); await page.locator('#sketch-discard-ok').click();
  await page.locator('#sketch-panel').waitFor({ state: 'hidden' });
}
