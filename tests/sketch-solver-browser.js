// Real pointer and keyboard coverage of the full sketch solver: every constraint from the ribbon, the
// Sketch Dimension tool on each kind (label placement, drag and edit), an over-constraint refusal and
// the driven-dimension offer, constraint state, dragging a filleted and a slotted shape with tangency
// holding, spline drawing and editing, Project of a face and an edge with the source changed
// upstream, Break Link, Finish / reopen, draft Undo / Redo and a project saved before this change.
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { createProjector } from './projection.js';
import { planePoint } from '../src/frames.js';
import { splineModel, splinePoint } from '../src/sketch-curves.js';
import { dimensionGeometry, labelPoint } from '../src/sketch-dimension.js';

import { armFileChooser } from './file-chooser.js';
import { originPlane } from './origin-pick.js';
const features = (page) => page.locator('#status').getAttribute('data-features').then((v) => JSON.parse(v || '[]'));
const draft = (page) => page.locator('#viewport').getAttribute('data-sketch-draft').then(JSON.parse);
const dataset = (page, key) => page.locator('#viewport').evaluate((node, k) => node.dataset[k], key);
const ready = (page) => page.waitForFunction(() => document.querySelector('#status').dataset.state === 'ready', null, { timeout: 60000 });
const volume = (page, v, t = 0.01) => page.waitForFunction(([v, t]) => Math.abs(Number(document.querySelector('#status').dataset.volume) - v) < t, [v, t], { timeout: 60000 });
const near = (a, b, t = 1e-6, m = '') => assert.ok(Math.abs(a - b) <= t, `${m} ${a} != ${b}`);
const pt = (s, id) => { const p = s.points.find((q) => q.id === id); return [p.u, p.v]; };
const at = async (page, p, h = 0) => (await createProjector(page))(planePoint('XY', p[0], p[1], h));
async function click(page, p, { alt = true, h = 0 } = {}) { const q = await at(page, p, h); if (alt) await page.keyboard.down('Alt'); await page.mouse.click(q.x, q.y); if (alt) await page.keyboard.up('Alt'); }
async function hover(page, p) { const q = await at(page, p); await page.mouse.move(q.x, q.y, { steps: 3 }); }
async function drag(page, from, to) { const a = await at(page, from), b = await at(page, to); await page.keyboard.down('Alt'); await page.mouse.move(a.x, a.y); await page.mouse.down(); await page.mouse.move((a.x + b.x) / 2, (a.y + b.y) / 2, { steps: 4 }); await page.mouse.move(b.x, b.y, { steps: 4 }); await page.mouse.up(); await page.keyboard.up('Alt'); }
const tool = (page, name) => (name === 'Point' ? menu(page, 'create', 'Point') : page.getByRole('button', { name, exact: true }).click());
async function menu(page, group, item) {
  await page.locator(`#sketch-${group}-button`).click();
  await page.locator(`#sketch-${group}-menu`).waitFor({ state: 'visible' });
  await page.locator(`#sketch-${group}-menu`).getByRole('menuitem', { name: item, exact: true }).click();
  await page.locator(`#sketch-${group}-menu`).waitFor({ state: 'hidden' });
}
async function create(page) { await page.getByRole('button', { name: 'Create Sketch', exact: true }).click(); await originPlane(page, 'XY').click(); await page.locator('#sketch-panel[data-phase="draw"]').waitFor(); }
async function finish(page) { await page.getByRole('button', { name: 'Finish Sketch', exact: true }).click(); await page.waitForFunction(() => !document.querySelector('#viewport').dataset.sketchPhase); await ready(page); }
async function typedPoint(page, u, v) { await page.getByLabel('Sketch local X', { exact: true }).fill(String(u)); await page.getByLabel('Sketch local Y', { exact: true }).fill(String(v)); await page.getByLabel('Sketch local Y', { exact: true }).press('Enter'); }
async function typedSize(page, a, b) { await page.locator('#sketch-size').fill(String(a)); if (b !== undefined) await page.locator('#sketch-second').fill(String(b)); await page.locator('#sketch-size').press('Enter'); }
async function rect(page, a, size) { await tool(page, 'Rectangle'); await typedPoint(page, ...a); await typedSize(page, ...size); }
async function extrude(page, p, distance, h = 0) {
  await click(page, p, { h });
  await page.getByRole('button', { name: 'Extrude', exact: true }).click();
  await page.locator('#extrude-panel').waitFor({ state: 'visible' });
  await page.getByLabel('Extrude Distance', { exact: true }).fill(String(distance));
  await page.getByLabel('Extrude Operation', { exact: true }).selectOption('new'); await ready(page);
  await page.locator('#extrude-ok').click(); await page.locator('#extrude-panel').waitFor({ state: 'hidden' }); await ready(page);
}
const fresh = async (page) => { await page.reload(); await ready(page); };
const lineDir = (s, e) => { const a = pt(s, e.a), b = pt(s, e.b); return [b[0] - a[0], b[1] - a[1]]; };
const entity = (s, id) => s.entities.find((e) => e.id === id);
// Every tangent constraint of the draft holds (line-arc: radius at the shared point perpendicular to the line).
function tangencyHolds(s) {
  for (const c of s.constraints.filter((k) => k.type === 'tangent')) {
    const [a, b] = c.entities.map((id) => entity(s, id));
    const line = a.kind === 'line' ? a : b.kind === 'line' ? b : null, arc = line === a ? b : a;
    const centre = pt(s, arc.c), r = arc.kind === 'circle' ? arc.r : Math.hypot(...pt(s, arc.s).map((v, i) => v - centre[i]));
    if (line) {
      const d = lineDir(s, line), p = pt(s, line.a);
      const gap = Math.abs(d[0] * (centre[1] - p[1]) - d[1] * (centre[0] - p[0])) / Math.hypot(...d);
      near(gap, r, 1e-6, `tangent ${c.id}`);
    }
  }
}
// The layer is redrawn on every refresh: measure an element again if it was replaced meanwhile.
async function boxOf(locator) { for (let i = 0; i < 20; i++) { await locator.waitFor(); const b = await locator.boundingBox().catch(() => null); if (b) return b; await new Promise((r) => setTimeout(r, 50)); } throw new Error('no box'); }
async function dimensionAt(page, picks, label, value) {
  await tool(page, 'Sketch Dimension');
  for (const p of picks) await click(page, p, { alt: false });
  await hover(page, label); await click(page, label, { alt: false });
  if (value !== undefined) {
    const edit = page.getByLabel('Edit dimension value', { exact: true });
    await edit.waitFor({ state: 'visible' });
    await edit.fill(String(value)); await edit.press('Enter');
    await edit.waitFor({ state: 'detached' });
  }
  return (await draft(page)).constraints.at(-1);
}

export async function exerciseSketchSolver(page, mode) {
  // ---- Every constraint from the ribbon (pick tools: button, then the geometry) ------------------------
  await fresh(page); await create(page);
  await tool(page, 'Line'); await typedPoint(page, 0, 0); await typedSize(page, 20, 5); await page.keyboard.press('Escape');
  await typedPoint(page, 0, 20); await typedSize(page, 15, -10); await page.keyboard.press('Escape'); await page.keyboard.press('Escape');
  let s = await draft(page);
  const [l1, l2] = s.entities;
  const mid = (e) => { const a = pt(s, e.a), b = pt(s, e.b); return [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]; };
  await tool(page, 'Parallel'); await click(page, mid(l1), { alt: false }); await click(page, mid(l2), { alt: false });
  s = await draft(page);
  assert.equal(s.constraints.at(-1).type, 'parallel');
  { const u = lineDir(s, l1), v = lineDir(s, l2); near(u[0] * v[1] - u[1] * v[0], 0, 1e-6, 'parallel'); }
  await tool(page, 'Horizontal'); await click(page, mid(l1), { alt: false });
  s = await draft(page); near(lineDir(s, entity(s, l1.id))[1], 0, 1e-7, 'horizontal');
  // Select first, then the button, works too (Equal on the two lines).
  await tool(page, 'Select'); await click(page, mid(l1), { alt: false }); await page.keyboard.down('Shift'); await click(page, mid(l2), { alt: false }); await page.keyboard.up('Shift');
  await tool(page, 'Equal');
  s = await draft(page); near(Math.hypot(...lineDir(s, entity(s, l1.id))), Math.hypot(...lineDir(s, entity(s, l2.id))), 1e-6, 'equal');
  // Circles: concentric, tangent to a line, coincident point on a circle; midpoint, collinear, symmetry, vertical, fix.
  // A circle's typed size is its diameter.
  await tool(page, 'Circle'); await typedPoint(page, 40, 0); await typedSize(page, 10);
  await tool(page, 'Circle'); await typedPoint(page, 43, 2); await typedSize(page, 4);
  s = await draft(page);
  const [c1, c2] = s.entities.filter((e) => e.kind === 'circle');
  await tool(page, 'Concentric'); await click(page, [45, 0], { alt: false }); await click(page, [43, 4], { alt: false });
  s = await draft(page); near(Math.hypot(...pt(s, c1.c).map((v, i) => v - pt(s, c2.c)[i])), 0, 1e-7, 'concentric');
  await tool(page, 'Tangent'); await click(page, mid(entity(s, l1.id)), { alt: false }); { const c = pt(s, c1.c); await click(page, [c[0], c[1] + entity(s, c1.id).r], { alt: false }); }
  s = await draft(page); assert.equal(s.constraints.at(-1).type, 'tangent'); tangencyHolds(s);
  await tool(page, 'Point'); await click(page, [60, 30]);
  s = await draft(page);
  const free = s.entities.at(-1).p;
  await tool(page, 'Midpoint'); await click(page, pt(s, free), { alt: false }); await click(page, mid(entity(s, l2.id)), { alt: false });
  s = await draft(page); assert.equal(s.constraints.at(-1).type, 'midpoint');
  { const e = entity(s, l2.id), m = [(pt(s, e.a)[0] + pt(s, e.b)[0]) / 2, (pt(s, e.a)[1] + pt(s, e.b)[1]) / 2]; near(Math.hypot(...pt(s, free).map((v, i) => v - m[i])), 0, 1e-7, 'midpoint'); }
  await tool(page, 'Line'); await typedPoint(page, 0, -20); await typedSize(page, 10, 3); await page.keyboard.press('Escape'); await page.keyboard.press('Escape');
  s = await draft(page);
  const l3 = s.entities.at(-1);
  await tool(page, 'Collinear'); await click(page, mid(entity(s, l1.id)), { alt: false }); await click(page, mid(l3), { alt: false });
  s = await draft(page); assert.equal(s.constraints.at(-1).type, 'collinear');
  { const d = lineDir(s, entity(s, l1.id)), a = pt(s, entity(s, l1.id).a), q = pt(s, entity(s, l3.id).b); near(d[0] * (q[1] - a[1]) - d[1] * (q[0] - a[0]), 0, 1e-6, 'collinear'); }
  await tool(page, 'Line'); await typedPoint(page, -40, -10); await typedSize(page, 30, 90); await page.keyboard.press('Escape'); await page.keyboard.press('Escape');
  await tool(page, 'Point'); await click(page, [-48, 3]); await tool(page, 'Point'); await click(page, [-30, 6]);
  s = await draft(page);
  const axis = s.entities.find((e) => e.kind === 'line' && pt(s, e.a)[0] === -40);
  const [pa, pb] = s.entities.filter((e) => e.kind === 'point').slice(-2).map((e) => e.p);
  await tool(page, 'Vertical'); await click(page, [-40, 0], { alt: false });
  await tool(page, 'Symmetry'); await click(page, pt(s, pa), { alt: false }); await click(page, pt(s, pb), { alt: false }); await click(page, [-40, 12], { alt: false });
  s = await draft(page); assert.equal(s.constraints.at(-1).type, 'symmetric');
  { const x = pt(s, entity(s, axis.id).a)[0]; near(pt(s, pa)[0] + pt(s, pb)[0], 2 * x, 1e-6, 'symmetric'); near(pt(s, pa)[1], pt(s, pb)[1], 1e-6, 'symmetric v'); }
  const top = (e) => [pt(s, e.c)[0], pt(s, e.c)[1] + e.r];
  await tool(page, 'Coincident'); await click(page, pt(s, free), { alt: false }); await click(page, top(entity(s, c1.id)), { alt: false });
  s = await draft(page);
  assert.equal(s.constraints.at(-1).type, 'coincident');
  { const c = entity(s, c2.id); await tool(page, 'Fix/Unfix'); await click(page, [pt(s, c.c)[0] - c.r, pt(s, c.c)[1]], { alt: false }); }
  s = await draft(page); assert.equal(s.constraints.at(-1).type, 'fix');
  { const c = entity(s, c2.id); await tool(page, 'Fix/Unfix'); await click(page, [pt(s, c.c)[0] - c.r, pt(s, c.c)[1]], { alt: false }); }
  s = await draft(page); assert.ok(!s.constraints.some((c) => c.type === 'fix'), 'Fix/Unfix toggles');
  // Glyphs: in Select, a constraint glyph selects its constraint and Delete removes it.
  await tool(page, 'Select');
  const glyphs = await page.locator('.sk-glyph').count();
  assert.ok(glyphs >= 8, `${glyphs} glyphs`);
  const glyph = page.locator(`.sk-glyph[data-glyph="${s.constraints.find((c) => c.type === 'parallel').id}"]`).first();
  await glyph.click(); await page.keyboard.press('Delete');
  assert.ok(!(await draft(page)).constraints.some((c) => c.type === 'parallel'), 'glyph selected and deleted');
  await page.getByRole('button', { name: 'Draft Undo', exact: true }).click();
  assert.ok((await draft(page)).constraints.some((c) => c.type === 'parallel'), 'one Undo step brings it back');
  console.log(`PASS ${mode}: parallel, horizontal, equal, concentric, tangent, midpoint, collinear, vertical, symmetry, coincident, fix/unfix from the ribbon; glyph delete and undo`);

  // ---- Sketch Dimension on each kind, label drag and edit, over-constraint and the driven offer -------
  await fresh(page); await create(page);
  await rect(page, [0, 0], [20, 10]);
  let d = await dimensionAt(page, [[10, 0]], [10, -5], 30);
  s = await draft(page);
  assert.equal(d.type, 'length'); assert.equal(d.value, 30);
  { const bottom = s.entities.find((e) => e.id === d.line); near(Math.hypot(...lineDir(s, bottom)), 30, 1e-7); }
  // Label drag: one draft step, the value is unchanged.
  const label = page.locator(`.sk-dimension[data-dimension="${d.id}"]`);
  const box = await boxOf(label);
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2); await page.mouse.down(); await page.mouse.move(box.x + box.width / 2 + 40, box.y + box.height / 2 + 30, { steps: 6 }); await page.mouse.up();
  const moved = (await draft(page)).constraints.find((c) => c.id === d.id);
  assert.notDeepEqual(moved.label, d.label, 'label dragged'); assert.equal(moved.value, 30);
  // Double-click edits the value in place.
  await page.locator(`.sk-dimension[data-dimension="${d.id}"]`).dblclick();
  const edit = page.getByLabel('Edit dimension value', { exact: true });
  await edit.fill('25'); await edit.press('Enter');
  assert.equal((await draft(page)).constraints.find((c) => c.id === d.id).value, 25);
  // The opposite side is already determined: refused, with the driven offer.
  await tool(page, 'Sketch Dimension'); await click(page, [12, 10], { alt: false }); await click(page, [12, 16], { alt: false });
  await page.locator('#sketch-error').waitFor({ state: 'visible' });
  assert.match(await page.locator('#sketch-error').innerText(), /Over-constrained/);
  await page.getByRole('button', { name: 'Add as driven dimension', exact: true }).click();
  s = await draft(page);
  const driven = s.constraints.at(-1);
  assert.equal(driven.driven, true);
  assert.match(await page.locator(`.sk-dimension[data-dimension="${driven.id}"]`).textContent(), /^\(25 mm\)$/);
  // Vertical (label beside) distance between two points; point to line; angle; circle diameter; arc radius.
  s = await draft(page);
  const right = s.entities[1];
  d = await dimensionAt(page, [pt(s, right.a), pt(s, right.b)], [pt(s, right.a)[0] + 8, 5], 12);
  s = await draft(page); assert.equal(d.type, 'distance'); near(Math.abs(pt(s, right.b)[1] - pt(s, right.a)[1]), 12, 1e-7, 'two-point distance');
  await tool(page, 'Circle'); await typedPoint(page, 45, -15); await typedSize(page, 8);
  d = await dimensionAt(page, [[49, -15]], [53, -8], 10);
  assert.deepEqual([d.type, d.value], ['diameter', 10]); near(entity(await draft(page), d.entity).r, 5, 1e-9);
  await tool(page, 'Line'); await typedPoint(page, -45, 20); await typedSize(page, 20, 0); await page.keyboard.press('Escape');
  await typedPoint(page, -45, 20); await typedSize(page, 20, 30); await page.keyboard.press('Escape'); await page.keyboard.press('Escape');
  d = await dimensionAt(page, [[-30, 20], [-35, 20 + 10 * Math.tan(Math.PI / 6)]], [-27, 24], 45);
  s = await draft(page);
  assert.equal(d.type, 'angle');
  { const [u, v] = s.entities.slice(-2).map((e) => lineDir(s, e)); near(Math.acos((u[0] * v[0] + u[1] * v[1]) / Math.hypot(...u) / Math.hypot(...v)) * 180 / Math.PI, 45, 1e-5, 'angle'); }
  await tool(page, 'Line'); await typedPoint(page, 0, -30); await typedSize(page, 30, 0); await page.keyboard.press('Escape'); await page.keyboard.press('Escape');
  await tool(page, 'Point'); await click(page, [15, -22]);
  d = await dimensionAt(page, [[15, -22], [25, -30]], [35, -26], 9);
  assert.deepEqual([d.type, d.line !== undefined], ['distance', true]);
  { const t = await draft(page), e = entity(t, d.line), a = pt(t, e.a), u = lineDir(t, e), q = pt(t, d.points[0]); near(Math.abs(u[0] * (q[1] - a[1]) - u[1] * (q[0] - a[0])) / Math.hypot(...u), 9, 1e-7, 'point-line'); }
  // Undo / Redo of a dimension edit.
  await page.getByRole('button', { name: 'Draft Undo', exact: true }).click();
  assert.equal((await draft(page)).constraints.find((c) => c.id === d.id).value, 8, 'undo the typed value');
  await page.getByRole('button', { name: 'Draft Redo', exact: true }).click();
  assert.equal((await draft(page)).constraints.find((c) => c.id === d.id).value, 9);
  // An obtuse angle: lines at 0° and 120° from (10, 10), the label placed inside the 120° sector near the first line measures
  // 120° (not the 60° beside it), and a typed value sets that angle. Dragged into the 60° sector beside it, only the label
  // moves: the dimension still measures the obtuse angle as typed (shown so all through the drag), as one Undo step.
  await fresh(page); await create(page);
  await tool(page, 'Line'); await typedPoint(page, 10, 10); await typedSize(page, 20, 0); await page.keyboard.press('Escape');
  await typedPoint(page, 10, 10); await typedSize(page, 20, 120); await page.keyboard.press('Escape'); await page.keyboard.press('Escape');
  {
    const polar = (deg, r) => [10 + r * Math.cos(deg * Math.PI / 180), 10 + r * Math.sin(deg * Math.PI / 180)];
    d = await dimensionAt(page, [polar(0, 10), polar(120, 10)], polar(10, 14));
    s = await draft(page);
    assert.equal(d.type, 'angle');
    near(d.value, 120, 1e-6, 'the obtuse sector');
    const [e1, e2] = d.lines.map((id) => entity(s, id)), angleOf = (t) => { const [u, v] = [lineDir(t, entity(t, e1.id)), lineDir(t, entity(t, e2.id))]; return Math.acos((u[0] * v[0] + u[1] * v[1]) / Math.hypot(...u) / Math.hypot(...v)) * 180 / Math.PI; };
    near(angleOf(s), 120, 1e-5, 'the lines as drawn');
    const edit = page.getByLabel('Edit dimension value', { exact: true });
    await edit.waitFor({ state: 'visible' }); await edit.fill('100'); await edit.press('Enter'); await edit.waitFor({ state: 'detached' });
    s = await draft(page);
    near(angleOf(s), 100, 1e-5, 'typed 100° sets the obtuse sector');
    // Drag the label into the 60° sector beside it (between 120° and 180° from the first line).
    const text = page.locator(`.sk-dimension[data-dimension="${d.id}"]`), box = await boxOf(text);
    // Towards the middle of that sector (between the second line and the first one's other way), 14 from where they meet.
    const shown = s.constraints.find((c) => c.id === d.id), g = dimensionGeometry(s, shown);
    const [u1, u2] = [lineDir(s, entity(s, e1.id)), lineDir(s, entity(s, e2.id))].map((v) => v.map((k) => k / Math.hypot(...v)));
    const mid = [u2[0] - u1[0], u2[1] - u1[1]].map((k, i, m) => k / Math.hypot(...m));
    const to0 = [g.anchor[0] + 14 * mid[0], g.anchor[1] + 14 * mid[1]], from = await at(page, labelPoint(s, shown)), to = await at(page, to0);
    const grab = [box.x + box.width / 2, box.y + box.height / 2], before = await text.textContent();
    assert.match(before, /^100(\.0+)?°$/, 'the typed value is shown');
    await page.mouse.move(...grab); await page.mouse.down();
    await page.mouse.move(grab[0] + (to.x - from.x), grab[1] + (to.y - from.y), { steps: 8 });
    assert.equal(await text.textContent(), before, 'the value shown while the label is dragged');
    await page.mouse.up();
    const after = await draft(page), moved = after.constraints.find((c) => c.id === d.id);
    const { label: movedLabel, ...movedRest } = moved, { label: shownLabel, ...shownRest } = shown;
    assert.deepEqual(movedRest, shownRest, 'flip, sense and value as they were: only the label moves');
    assert.notDeepEqual(movedLabel, shownLabel, 'the label moved');
    assert.ok(Math.hypot(movedLabel[0] - (to0[0] - g.anchor[0]), movedLabel[1] - (to0[1] - g.anchor[1])) < 0.5, `the label is in the sector beside it: ${movedLabel}`);
    assert.equal(await text.textContent(), before, 'the value shown after the drag');
    near(angleOf(after), 100, 1e-5, 'the lines keep the typed angle');
    assert.deepEqual(after.points, s.points, 'the label drag moves no geometry');
    await page.getByRole('button', { name: 'Draft Undo', exact: true }).click();
    assert.deepEqual((await draft(page)).constraints.find((c) => c.id === d.id), shown, 'one Undo step back');
  }
  // Fully constrained state: the rectangle anchored at the origin with its two sizes.
  await fresh(page); await create(page);
  await rect(page, [5, 5], [20, 10]);
  await dimensionAt(page, [[15, 5]], [15, 1.5], 20); await dimensionAt(page, [[25, 10]], [32, 10], 10);
  assert.match(await page.locator('#sketch-dof').innerText(), /Under-constrained · 2 degrees/);
  assert.equal(await page.locator('.sk-entity.constrained').count(), 0);
  await tool(page, 'Coincident'); await click(page, [5, 5], { alt: false }); await click(page, [0, 0], { alt: false });
  s = await draft(page);
  assert.ok(s.constraints.some((c) => c.type === 'coincident' && c.points.includes('@origin')), 'coincident with the sketch origin');
  await page.waitForFunction(() => document.querySelector('#viewport').dataset.sketchFully === 'true');
  assert.match(await page.locator('#sketch-dof').innerText(), /Fully constrained/);
  assert.equal(await page.locator('.sk-entity.constrained').count(), 4, 'fully constrained geometry is drawn in its own colour');
  console.log(`PASS ${mode}: Sketch Dimension on line, points, angle, point-line, circle; label drag, double-click edit, driven offer, undo/redo, constraint state`);

  // ---- Fillet and slot: dragging keeps tangency ---------------------------------------------------------
  await fresh(page); await create(page);
  await rect(page, [0, 0], [20, 10]);
  await tool(page, 'Fillet'); await page.getByLabel('Fillet radius', { exact: true }).fill('3'); await click(page, [20, 0], { alt: false }); await page.keyboard.press('Enter');
  s = await draft(page); assert.equal(s.constraints.filter((c) => c.type === 'tangent').length, 2);
  await tool(page, 'Select');
  await drag(page, [0, 10], [-6, 16]);
  s = await draft(page); assert.ok(s.points.some((p) => Math.hypot(p.u + 6, p.v - 16) < 5e-3), 'the corner follows the pointer'); tangencyHolds(s);
  near(entity(s, s.constraints.find((c) => c.type === 'radius').entity) && Math.hypot(...(() => { const a = s.entities.find((e) => e.kind === 'arc'); return pt(s, a.s).map((v, i) => v - pt(s, a.c)[i]); })()), 3, 1e-6, 'fillet radius held');
  await tool(page, 'Slot'); await typedPoint(page, -50, -20); await typedSize(page, 20, 0); await typedSize(page, 6);
  s = await draft(page);
  const slotArc = s.entities.filter((e) => e.kind === 'arc').at(-1);
  await tool(page, 'Select');
  await drag(page, pt(s, slotArc.c), [pt(s, slotArc.c)[0] + 5, pt(s, slotArc.c)[1] + 4]);
  s = await draft(page); tangencyHolds(s);
  assert.equal(Number(/(\d+) closed profiles/.exec(await page.locator('#sketch-profiles').innerText())[1]), 2, 'fillet rectangle and slot stay closed profiles');
  console.log(`PASS ${mode}: filleted rectangle and slot dragged by pointer with tangency held`);

  // ---- Spline: draw, close-free Enter, edit a fit point and an end tangent ----------------------------------
  await tool(page, 'Spline');
  for (const p of [[0, 20], [10, 28], [20, 20], [30, 26]]) await click(page, p);
  await page.keyboard.press('Enter');
  s = await draft(page);
  const spline = s.entities.at(-1);
  assert.deepEqual([spline.kind, spline.points.length], ['spline', 4]);
  await tool(page, 'Select');
  { const m = splineModel({ kind: 'spline', points: spline.points.map((id) => pt(s, id)), closed: false }); await click(page, splinePoint(m, m.T * 0.15), { alt: false }); }
  await page.locator(`[data-sketch-handle="tangent:start"]`).waitFor();
  const handle = await boxOf(page.locator('[data-sketch-handle="tangent:start"] .sk-handle-hit'));
  await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2); await page.mouse.down(); await page.mouse.move(handle.x + handle.width / 2, handle.y - 30, { steps: 5 }); await page.mouse.up();
  s = await draft(page); assert.ok(entity(s, spline.id).tangents?.start, 'start tangent set by its handle');
  await drag(page, [10, 28], [12, 34]);
  s = await draft(page); assert.ok(Math.hypot(pt(s, entity(s, spline.id).points[1])[0] - 12, pt(s, entity(s, spline.id).points[1])[1] - 34) < 5e-3, 'fit point dragged');
  // A closed spline: click back on the first point.
  await tool(page, 'Spline'); for (const p of [[-40, 20], [-30, 20], [-30, 30], [-40, 30]]) await click(page, p); await click(page, [-40, 20]);
  s = await draft(page); assert.equal(s.entities.at(-1).closed, true);
  await finish(page);
  await page.getByRole('button', { name: 'Edit Sketch 1', exact: true }).click(); await page.locator('#sketch-panel[data-phase="draw"]').waitFor();
  s = await draft(page); assert.equal(s.entities.filter((e) => e.kind === 'spline').length, 2, 'splines survive Finish and reopen');
  await finish(page);
  await extrude(page, [-35, 25], 2);
  await page.waitForFunction(() => Number(document.querySelector('#status').dataset.volume) > 150);
  console.log(`PASS ${mode}: spline drawn by pointer, tangent and fit-point handles, closed spline extruded, Finish/reopen`);

  // ---- Project a face and an edge; the source changes upstream; Break Link -------------------------------
  await fresh(page); await create(page);
  await rect(page, [0, 0], [20, 10]);
  await dimensionAt(page, [[10, 0]], [10, -6], 20);
  await finish(page); await extrude(page, [10, 5], 10); await volume(page, 2000);
  await create(page); await tool(page, 'Project');
  await click(page, [6, 4], { alt: false, h: 10 });
  await page.waitForFunction(() => JSON.parse(document.querySelector('#viewport').dataset.sketchDraft || '{}').projections?.length === 1 && JSON.parse(document.querySelector('#viewport').dataset.sketchDraft).entities.length === 4, null, { timeout: 60000 });
  s = await draft(page);
  assert.ok(s.entities.every((e) => e.projected === s.projections[0].id && e.kind === 'line'));
  assert.equal(await page.locator('.sk-entity.projected').count(), 4);
  await finish(page);
  await extrude(page, [6, 4], -5); await volume(page, 3000);
  await create(page); await tool(page, 'Project');
  await click(page, [20, 5], { alt: false, h: 10 });
  await page.waitForFunction(() => { const d = JSON.parse(document.querySelector('#viewport').dataset.sketchDraft || '{}'); return d.projections?.length === 1 && d.entities.length >= 1; }, null, { timeout: 60000 });
  s = await draft(page);
  { const line = s.entities[0]; assert.deepEqual([pt(s, line.a)[0], pt(s, line.b)[0]].map((v) => Math.round(v * 1e6) / 1e6), [20, 20]); }
  await finish(page);
  // Upstream: Sketch 1's width 20 -> 30. Both projections follow; the projected profile's extrude rebuilds.
  await page.getByRole('button', { name: 'Edit Sketch 1', exact: true }).click(); await page.locator('#sketch-panel[data-phase="draw"]').waitFor();
  await page.locator('.sk-dimension').click(); await page.locator('#sketch-dimension').fill('30'); await page.locator('#sketch-set-dimension').click();
  await finish(page);
  await volume(page, 3000 + 1500);
  await page.getByRole('button', { name: 'Edit Sketch 3', exact: true }).click(); await page.locator('#sketch-panel[data-phase="draw"]').waitFor();
  s = await draft(page);
  { const first = (await features(page))[0], right = Math.max(...first.points.map((p) => p.u)), left = Math.min(...first.points.map((p) => p.u));
    near(right - left, 30, 1e-6, 'sketch 1 is 30 wide');
    const line = s.entities[0]; near(pt(s, line.a)[0], right, 1e-6, 'the projected edge followed the change'); near(pt(s, line.b)[0], right, 1e-6, 'the projected edge followed the change'); }
  await tool(page, 'Select'); await click(page, [pt(s, s.entities[0].a)[0], 5], { alt: false });
  await page.getByRole('button', { name: 'Break link', exact: true }).click();
  s = await draft(page); assert.equal(s.entities[0].projected, undefined); assert.equal(s.projections, undefined);
  await page.getByRole('button', { name: 'Draft Undo', exact: true }).click();
  assert.equal((await draft(page)).projections.length, 1, 'Break Link is one draft step');
  await finish(page);
  console.log(`PASS ${mode}: Project face and edge, upstream change followed (extrude rebuilt), Break Link with undo`);

  // ---- A circle Tangent to a line, dragged by its centre handle across the line: it keeps its side ----------------------
  // Real pointer events on the circle's move handle (every pointer move solves again from where the drag began). Against a
  // free line the line is pushed ahead of the circle; against a fixed line a circle of set size slides along it, also where
  // the pointer is exactly one radius beyond the line (where the circle used to jump across). Both also where the pointer
  // goes towards the line without crossing it (where the move used to be refused until the pointer was across).
  await fresh(page); await create(page);
  await tool(page, 'Line'); await typedPoint(page, -20, 0); await typedSize(page, 40, 0); await page.keyboard.press('Escape'); await page.keyboard.press('Escape');
  await tool(page, 'Circle'); await typedPoint(page, 0, 5); await typedSize(page, 10);
  s = await draft(page);
  const tl = s.entities.find((e) => e.kind === 'line'), tc = s.entities.find((e) => e.kind === 'circle');
  await tool(page, 'Tangent'); await click(page, [12, 0], { alt: false }); await click(page, [0, 10], { alt: false });
  s = await draft(page); assert.equal(s.constraints.at(-1).type, 'tangent'); tangencyHolds(s);
  // Which side of the line the circle's centre is on, against the line's direction.
  const side = (s) => { const d = lineDir(s, entity(s, tl.id)), a = pt(s, entity(s, tl.id).a), c = pt(s, entity(s, tc.id).c); return Math.sign(d[0] * (c[1] - a[1]) - d[1] * (c[0] - a[0])); };
  assert.equal(side(s), 1);
  const dragCentre = async (to) => {
    s = await draft(page);
    await tool(page, 'Select'); await click(page, [pt(s, tc.c)[0] + entity(s, tc.id).r, pt(s, tc.c)[1]], { alt: false });
    const box = await boxOf(page.locator('[data-sketch-handle="move"] .sk-handle-hit'));
    const from = await at(page, pt(s, tc.c)), dest = await at(page, to), x = box.x + box.width / 2, y = box.y + box.height / 2;
    await page.mouse.move(x, y); await page.mouse.down(); await page.mouse.move(x + dest.x - from.x, y + dest.y - from.y, { steps: 12 }); await page.mouse.up();
    return draft(page);
  };
  // The pointer is rounded to the visible grid (src/view-orientation.js: gridLevel(distance).scale / 2).
  const grid = await page.evaluate(() => {
    const [position, target] = JSON.parse(document.querySelector('#viewport canvas').dataset.camera);
    return 10 ** Math.floor(Math.log10(Math.hypot(...position.map((v, i) => v - target[i])) / 6)) / 2;
  });
  const snapped = (p) => p.map((v) => Math.round(v / grid) * grid);
  assert.ok(grid <= 5, `grid ${grid}`);
  s = await dragCentre(snapped([0, -10]));
  assert.deepEqual(pt(s, tc.c), snapped([0, -10]), 'the centre followed the pointer below where the line was');
  assert.equal(side(s), 1, 'free line: the circle is still above the line');
  tangencyHolds(s);
  assert.ok(pt(s, tl.a)[1] < -12 && pt(s, tl.b)[1] < -12, 'free line: pushed down ahead of the circle');
  assert.equal(entity(s, tc.id).r, 5);
  await page.getByRole('button', { name: 'Draft Undo', exact: true }).click();
  s = await draft(page); assert.deepEqual(pt(s, tc.c), [0, 5], 'the drag is one draft step');
  // Towards the free line, not across it: the line is pushed all the same.
  s = await dragCentre(snapped([4, 2]));
  pt(s, tc.c).forEach((v, i) => near(v, snapped([4, 2])[i], 1e-6, 'towards the free line: the centre followed the pointer'));
  assert.equal(side(s), 1, 'towards the free line: the circle is above it');
  tangencyHolds(s);
  assert.ok(pt(s, tl.a)[1] < 0 && pt(s, tl.b)[1] < 0, 'towards the free line: pushed down ahead of the circle');
  assert.equal(entity(s, tc.id).r, 5);
  await page.getByRole('button', { name: 'Draft Undo', exact: true }).click();
  s = await draft(page); assert.deepEqual(pt(s, tc.c), [0, 5], 'the drag is one draft step');
  // Fix the line and set the circle's size.
  await tool(page, 'Fix/Unfix'); await click(page, [12, 0], { alt: false });
  const size = await dimensionAt(page, [[5, 5]], [12, 12], 10);
  assert.ok(['radius', 'diameter'].includes(size.type));
  // One radius below the line, on the grid: the pointer row where the circle used to jump across.
  s = await dragCentre([5, -5]);
  assert.deepEqual([pt(s, tl.a), pt(s, tl.b)], [[-20, 0], [20, 0]], 'the fixed line has not moved');
  assert.deepEqual(pt(s, tc.c), [5, 5], 'fixed line: the circle slid along it with the pointer, one radius above it');
  assert.equal(side(s), 1, 'fixed line: still above it');
  tangencyHolds(s);
  // Towards the fixed line and along it, not across it: the circle slides under the pointer.
  s = await dragCentre(snapped([-6, 2]));
  assert.deepEqual([pt(s, tl.a), pt(s, tl.b)], [[-20, 0], [20, 0]], 'the fixed line has not moved');
  near(pt(s, tc.c)[0], snapped([-6, 2])[0], 1e-6, 'towards the fixed line: the circle slid along it under the pointer');
  near(pt(s, tc.c)[1], 5, 1e-6, 'towards the fixed line: one radius above it');
  tangencyHolds(s);
  // One drag, the message the same all through it: straight towards the fixed line from rest is refused with the message
  // (nothing can move); sideways the circle slides; back in the column the drag began in and towards the line again, the
  // circle stays where it is shown and no message comes back.
  {
    const c0 = pt(s, tc.c);
    // Zoomed in on the circle (the wheel) until the visible grid is fine enough for the pointer to be put a few mm apart.
    const gridNow = () => page.evaluate(() => {
      const [position, target] = JSON.parse(document.querySelector('#viewport canvas').dataset.camera);
      return 10 ** Math.floor(Math.log10(Math.hypot(...position.map((v, i) => v - target[i])) / 6)) / 2;
    });
    for (let i = 0; i < 20 && (await gridNow()) > 1; i++) { const q = await at(page, c0); await page.mouse.move(q.x, q.y); await page.mouse.wheel(0, -240); await page.waitForTimeout(50); }
    assert.ok((await gridNow()) <= 1, `grid ${await gridNow()}`);
    const box = await boxOf(page.locator('[data-sketch-handle="move"] .sk-handle-hit'));
    const from = await at(page, c0), x = box.x + box.width / 2, y = box.y + box.height / 2;
    const pointer = async (p, steps = 6) => { const q = await at(page, p); await page.mouse.move(x + q.x - from.x, y + q.y - from.y, { steps }); };
    const message = () => page.locator('#sketch-error').evaluate((node) => (node.hidden ? '' : node.textContent));
    await page.mouse.move(x, y); await page.mouse.down();
    await pointer([c0[0], 3]);
    assert.match(await message(), /^Locked by sketch constraints/, 'straight towards the line from rest: refused, with the message');
    await pointer([c0[0] + 4, 3]);
    assert.equal(await message(), '', 'sideways: the circle slides, no message');
    near(pt(await draft(page), tc.c)[0], c0[0] + 4, 1e-6, 'sideways: slid along the line under the pointer');
    await pointer([c0[0], 3]); await pointer([c0[0], 2]);
    assert.equal(await message(), '', 'back in the column the drag began in, towards the line: no message comes back');
    assert.deepEqual(pt(await draft(page), tc.c), c0, 'shown where the drag began');
    await page.mouse.up();
    s = await draft(page); assert.deepEqual(pt(s, tc.c), c0);
  }
  await page.keyboard.press('Escape'); await finish(page);
  console.log(`PASS ${mode}: a circle Tangent to a line, dragged by its centre across it, keeps its side (free line pushed, fixed line slid along), also moved towards the line`);

  // ---- A Horizontal line Tangent to a fixed circle, its end dragged by its handle: the line stays under the circle -------
  // Real pointer events on the line's end handle. Dragged above the circle, where the line could only be on the circle's
  // other side, the end stays on the line, under the pointer; dragged past the other end, along the line or below it, the
  // line still has the circle above it (the side is a half-plane of the line, whichever way round its ends are).
  await fresh(page); await create(page);
  await tool(page, 'Line'); await typedPoint(page, -20, 0); await typedSize(page, 40, 0); await page.keyboard.press('Escape'); await page.keyboard.press('Escape');
  await tool(page, 'Circle'); await typedPoint(page, 0, 5); await typedSize(page, 10);
  s = await draft(page);
  const hl = s.entities.find((e) => e.kind === 'line'), hc = s.entities.find((e) => e.kind === 'circle');
  const [ha, hb] = pt(s, hl.a)[0] < pt(s, hl.b)[0] ? [hl.a, hl.b] : [hl.b, hl.a];
  await tool(page, 'Tangent'); await click(page, [12, 0], { alt: false }); await click(page, [0, 10], { alt: false });
  if (!(await draft(page)).constraints.some((c) => c.type === 'horizontal' && c.line === hl.id)) { await tool(page, 'Horizontal'); await click(page, [12, 0], { alt: false }); }
  await tool(page, 'Fix/Unfix'); await click(page, [-5, 5], { alt: false });
  s = await draft(page);
  assert.deepEqual(s.constraints.map((c) => c.type).filter((t) => ['tangent', 'horizontal', 'fix'].includes(t)).sort(), ['fix', 'horizontal', 'tangent']);
  tangencyHolds(s);
  // Which side of the line, in space, the circle's centre is on: against the line's direction, turned to point as it did.
  const hd0 = lineDir(s, entity(s, hl.id));
  const sideInSpace = (s) => { const d = lineDir(s, entity(s, hl.id)), a = pt(s, entity(s, hl.id).a), c = pt(s, hc.c); return Math.sign(d[0] * (c[1] - a[1]) - d[1] * (c[0] - a[0])) * Math.sign(d[0] * hd0[0] + d[1] * hd0[1]); };
  const start = sideInSpace(s);
  const dragEnd = async (to) => {
    s = await draft(page);
    await tool(page, 'Select'); await click(page, [12, 0], { alt: false });
    const box = await boxOf(page.locator(`[data-sketch-handle="point:${hb}"] .sk-handle-hit`));
    const from = await at(page, pt(s, hb)), dest = await at(page, to), x = box.x + box.width / 2, y = box.y + box.height / 2;
    await page.mouse.move(x, y); await page.mouse.down(); await page.mouse.move(x + dest.x - from.x, y + dest.y - from.y, { steps: 12 }); await page.mouse.up();
    return draft(page);
  };
  for (const [to, end] of [[[15, 10], [15, 0]], [[-30, 0], [-30, 0]], [[-30, -5], [-30, 0]]]) {
    const what = `end dragged to (${to})`;
    s = await dragEnd(to);
    near(pt(s, ha)[0], -20, 1e-6, `${what}: the other end stays`); near(pt(s, ha)[1], 0, 1e-6, `${what}: the other end stays`);
    near(pt(s, hb)[0], end[0], 1e-6, `${what}: the end under the pointer`); near(pt(s, hb)[1], end[1], 1e-6, `${what}: on v = 0`);
    assert.deepEqual(pt(s, hc.c), [0, 5], `${what}: the fixed circle has not moved`);
    assert.equal(sideInSpace(s), start, `${what}: the circle is above the line`);
    tangencyHolds(s);
    await page.getByRole('button', { name: 'Draft Undo', exact: true }).click();
    s = await draft(page); assert.deepEqual(pt(s, hb), [20, 0], `${what}: the drag is one draft step`);
  }
  await page.keyboard.press('Escape'); await finish(page);
  console.log(`PASS ${mode}: a Horizontal line Tangent to a fixed circle, its end dragged above the circle and past the other end, stays under the circle`);

  // ---- A free line turned slowly round its end by its end handle: its Tangent circle is carried round, never jumps ---------
  // Real pointer moves of 5 degrees each (Alt: no snapping), half a turn. Each move is solved from where the drag began, the
  // side read from the move shown before it, so past a right angle the circle does not jump to the line's other side.
  await fresh(page); await create(page);
  await tool(page, 'Line'); await typedPoint(page, -10, 0); await typedSize(page, 20, 0); await page.keyboard.press('Escape'); await page.keyboard.press('Escape');
  await tool(page, 'Circle'); await typedPoint(page, -5, -5); await typedSize(page, 10);
  s = await draft(page);
  const rl = s.entities.find((e) => e.kind === 'line'), rc = s.entities.find((e) => e.kind === 'circle');
  const [ra, rb] = pt(s, rl.a)[0] < pt(s, rl.b)[0] ? [rl.a, rl.b] : [rl.b, rl.a];
  await tool(page, 'Tangent'); await click(page, [6, 0], { alt: false }); await click(page, [-5, -10], { alt: false });
  s = await draft(page); assert.equal(s.constraints.at(-1).type, 'tangent'); tangencyHolds(s);
  assert.equal(s.constraints.filter((c) => ['fix', 'horizontal'].includes(c.type)).length, 0, 'a free line');
  // Which side of the line, named from the turned end's other end towards it, the circle's centre is on.
  const turnSide = (s) => { const a = pt(s, ra), b = pt(s, rb), c = pt(s, rc.c); return Math.sign((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])); };
  const turnStart = turnSide(s);
  {
    await tool(page, 'Select'); await click(page, [6, 0], { alt: false });
    const box = await boxOf(page.locator(`[data-sketch-handle="point:${rb}"] .sk-handle-hit`));
    const from = await at(page, pt(s, rb)), x = box.x + box.width / 2, y = box.y + box.height / 2;
    await page.mouse.move(x, y); await page.mouse.down(); await page.keyboard.down('Alt');
    let last = pt(s, rc.c), most = 0, accepted = 0;
    for (let deg = 5; deg <= 180; deg += 5) {
      const t = deg * Math.PI / 180, dest = await at(page, [-10 + 20 * Math.cos(t), 20 * Math.sin(t)]);
      await page.mouse.move(x + dest.x - from.x, y + dest.y - from.y);
      const now = await draft(page), c = pt(now, rc.c);
      if (Math.hypot(c[0] - last[0], c[1] - last[1]) > 0 || deg === 5) accepted++;
      most = Math.max(most, Math.hypot(c[0] - last[0], c[1] - last[1]));
      assert.equal(turnSide(now), turnStart, `turned ${deg} degrees: the circle on its side of the line`);
      tangencyHolds(now);
      last = c;
    }
    await page.keyboard.up('Alt'); await page.mouse.up();
    // The radius is 5: a jump across the line is about two radii.
    assert.ok(most < 2, `the centre moved at most ${most} in one move`);
    assert.ok(accepted > 30, `${accepted} moves shown`);
  }
  s = await draft(page);
  near(pt(s, rb)[0], -30, 0.2, 'the end half way round'); near(pt(s, rb)[1], 0, 0.2, 'the end half way round');
  assert.equal(turnSide(s), turnStart, 'half way round: the circle on the side it began on, named the way the line now points');
  { const a = pt(s, ra), b = pt(s, rb), c = pt(s, rc.c), under = a[1] + (b[1] - a[1]) * (c[0] - a[0]) / (b[0] - a[0]);
    assert.ok(c[1] > under, `the circle, below the line when it pointed right, is above it now that it points left: centre ${c}, a ${a}, b ${b}`); }
  tangencyHolds(s);
  await page.getByRole('button', { name: 'Draft Undo', exact: true }).click();
  s = await draft(page); assert.deepEqual(pt(s, rb), [10, 0], 'the drag is one draft step');
  await page.keyboard.press('Escape'); await finish(page);
  console.log(`PASS ${mode}: a free line turned half way round its end in small pointer moves carries its Tangent circle round with it`);

  // ---- A project saved before this change opens and rebuilds identically ---------------------------------
  await page.evaluate(() => { delete window.showSaveFilePicker; delete window.showOpenFilePicker; });
  page.once('dialog', (dialog) => dialog.accept());
  await armFileChooser(page);
  const chooser = page.waitForEvent('filechooser');
  await page.locator('#file-menu-button').click(); await page.locator('#file-open').click();
  await (await chooser).setFiles(fileURLToPath(new URL('./fixtures/legacy-sketch-v1.foundry.json', import.meta.url)));
  await page.waitForFunction(() => JSON.parse(document.querySelector('#status').dataset.features || '[]').length === 10, null, { timeout: 60000 });
  await ready(page); await volume(page, 23428.34658772327, 1e-6);
  await page.getByRole('button', { name: 'Edit Sketch 2', exact: true }).click(); await page.locator('#sketch-panel[data-phase="draw"]').waitFor();
  assert.equal(Number(/(\d+) closed profiles/.exec(await page.locator('#sketch-profiles').innerText())[1]), 3);
  assert.ok((await page.locator('#sketch-dof').innerText()).length > 0, 'constraint state shown for an old sketch');
  await finish(page); await volume(page, 23428.34658772327, 1e-6);
  const saved = await features(page);
  assert.equal(saved.length, 10);
  console.log(`PASS ${mode}: pre-change project opens, solves and rebuilds identically`);
  void dataset;
}
