// Real pointer and keyboard coverage of the sketch Create / Modify tools, crossing-curve regions,
// the SKETCH ribbon menus, draft Undo/Redo, Finish/reopen and a project saved before these tools.
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { createProjector } from './projection.js';
import { planePoint } from '../src/frames.js';

import { armFileChooser } from './file-chooser.js';
import { originPlane } from './origin-pick.js';
const features = (page) => page.locator('#status').getAttribute('data-features').then((v) => JSON.parse(v || '[]'));
const draft = (page) => page.locator('#viewport').getAttribute('data-sketch-draft').then(JSON.parse);
const dataset = (page, key) => page.locator('#viewport').evaluate((node, k) => node.dataset[k], key);
const ready = (page) => page.waitForFunction(() => document.querySelector('#status').dataset.state === 'ready', null, { timeout: 60000 });
const volume = (page, v, t = 0.01) => page.waitForFunction(([v, t]) => Math.abs(Number(document.querySelector('#status').dataset.volume) - v) < t, [v, t], { timeout: 60000 });
const near = (a, b, t = 1e-6) => assert.ok(Math.abs(a - b) <= t, `${a} != ${b}`);
const pt = (s, id) => { const p = s.points.find((q) => q.id === id); return [p.u, p.v]; };
// Pointer positions go through the camera projection: compare them to within a few micrometres.
const closeTo = (actual, expected, t = 1e-3) => assert.ok(actual.length === expected.length && actual.every((v, i) => Math.abs(v - expected[i]) <= t), `${JSON.stringify(actual)} != ${JSON.stringify(expected)}`);
const at = async (page, p) => (await createProjector(page))(planePoint('XY', ...p));
async function click(page, p, alt = true) { const q = await at(page, p); if (alt) await page.keyboard.down('Alt'); await page.mouse.click(q.x, q.y); if (alt) await page.keyboard.up('Alt'); }
async function hover(page, p) { const q = await at(page, p); await page.mouse.move(q.x, q.y, { steps: 3 }); }
const tool = (page, name) => page.getByRole('button', { name, exact: true }).click();
async function menu(page, group, item) {
  await page.locator(`#sketch-${group}-button`).click();
  await page.locator(`#sketch-${group}-menu`).waitFor({ state: 'visible' });
  await page.locator(`#sketch-${group}-menu`).getByRole('menuitem', { name: item, exact: true }).click();
  await page.locator(`#sketch-${group}-menu`).waitFor({ state: 'hidden' });
}
async function typedPoint(page, u, v) { await page.getByLabel('Sketch local X', { exact: true }).fill(String(u)); await page.getByLabel('Sketch local Y', { exact: true }).fill(String(v)); await page.getByLabel('Sketch local Y', { exact: true }).press('Enter'); }
async function typedSize(page, a, b) { await page.locator('#sketch-size').fill(String(a)); if (b !== undefined) await page.locator('#sketch-second').fill(String(b)); await page.locator('#sketch-size').press('Enter'); }
async function create(page) { await page.getByRole('button', { name: 'Create Sketch', exact: true }).click(); await originPlane(page, 'XY').click(); await page.locator('#sketch-panel[data-phase="draw"]').waitFor(); }
async function finish(page) { await page.getByRole('button', { name: 'Finish Sketch', exact: true }).click(); await page.waitForFunction(() => !document.querySelector('#viewport').dataset.sketchPhase); await ready(page); }
const profiles = async (page) => { const text = await page.locator('#sketch-profiles').innerText(); return Number(/(\d+) closed profiles/.exec(text)?.[1] ?? NaN); };
async function extrude(page, p, distance) {
  await click(page, p);
  await page.getByRole('button', { name: 'Extrude', exact: true }).click();
  await page.locator('#extrude-panel').waitFor({ state: 'visible' });
  await page.getByLabel('Extrude Distance', { exact: true }).fill(String(distance));
  await page.getByLabel('Extrude Operation', { exact: true }).selectOption('new'); await ready(page);
  await page.locator('#extrude-ok').click(); await page.locator('#extrude-panel').waitFor({ state: 'hidden' }); await ready(page);
}
const fresh = async (page) => { await page.reload(); await ready(page); };

export async function exerciseSketchTools(page, mode) {
  // ---- Crossing rectangles drawn by pointer form three regions; one extrudes exactly ----------------------
  await fresh(page); await create(page);
  // ---- The Constraints group shows icon buttons with tooltips, as Fusion does; names, ids and data attributes are unchanged ----
  const icons = await page.locator('#sketch-ribbon .sk-ribbon-constraints button[data-constraint]:not([role=menuitem])').evaluateAll((buttons) => buttons.map((b) => {
    const href = b.querySelector('svg use')?.getAttribute('href');
    return { key: b.dataset.constraint, name: b.getAttribute('aria-label'), tip: b.title, text: b.textContent.trim(), width: b.getBoundingClientRect().width, symbol: Boolean(href && document.querySelector(href)?.tagName === 'symbol') };
  }));
  assert.deepEqual(icons.map((b) => b.name), ['Coincident', 'Collinear', 'Concentric', 'Midpoint', 'Fix/Unfix', 'Horizontal', 'Vertical', 'Parallel', 'Perpendicular', 'Tangent', 'Equal', 'Symmetry']);
  for (const b of icons) assert.ok(b.symbol && !b.text && b.tip && b.width <= 34, `${b.key} is an icon button with a tooltip (${JSON.stringify(b)})`);
  const group = await page.locator('#sketch-ribbon .sk-ribbon-constraints').evaluate((g) => Math.round(g.getBoundingClientRect().width));
  console.log(`sketch Constraints group width ${group} px`);
  await page.getByRole('button', { name: 'Horizontal', exact: true }).click();
  assert.equal(await page.getByRole('button', { name: 'Horizontal', exact: true }).getAttribute('aria-pressed'), 'true', 'an icon arms its constraint tool');
  await page.keyboard.press('Escape');
  await tool(page, 'Rectangle'); await click(page, [0, 0]); await click(page, [20, 20]);
  await click(page, [10, 10]); await click(page, [30, 30]);
  assert.equal(await profiles(page), 3, 'two crossing rectangles make three regions');
  await page.getByRole('button', { name: 'Draft Undo', exact: true }).click();
  assert.equal(await profiles(page), 1);
  await page.getByRole('button', { name: 'Draft Redo', exact: true }).click();
  assert.equal(await profiles(page), 3);
  await finish(page);
  assert.equal((await features(page)).length, 1, 'Finish commits one history step');
  await extrude(page, [15, 15], 10); await volume(page, 1000);
  await extrude(page, [5, 5], 2); await volume(page, 1000 + 600);
  // Reopen, add a line splitting the L region: the overlap extrude is untouched; the split L is a repairable error.
  await page.getByRole('button', { name: 'Edit Sketch 1', exact: true }).click();
  await page.locator('#sketch-panel[data-phase="draw"]').waitFor();
  await tool(page, 'Line'); await click(page, [0, 5]); await click(page, [20, 5]); await page.keyboard.press('Escape');
  assert.equal(await dataset(page, 'sketchTool'), 'line', 'Esc ends the chain, not the tool');
  await page.keyboard.press('Escape');
  assert.equal(await dataset(page, 'sketchTool'), 'select', 'a second Esc ends the tool, not the sketch');
  assert.equal(await profiles(page), 4);
  await finish(page);
  await page.waitForFunction(() => JSON.parse(document.querySelector('#status').dataset.featureStates || '[]')[2]?.status === 'error', null, { timeout: 60000 });
  assert.match(JSON.parse(await page.locator('#status').getAttribute('data-feature-states'))[2].error, /no longer exists/);
  await volume(page, 1000);
  await page.locator('#undo').click(); await ready(page); await volume(page, 1600);
  console.log(`PASS ${mode}: crossing regions by pointer, draft undo/redo, extrude, reopen and repairable error`);

  // ---- Create tools by pointer and by typed values, through the ribbon and its menus ------------------------
  // Pointer clicks stay near the origin (on screen, clear of the panels); far geometry is typed.
  await fresh(page); await create(page);
  await tool(page, 'Polygon'); await click(page, [0, 0]); await click(page, [10, 0]);
  let s = await draft(page);
  assert.equal(s.entities.filter((e) => e.kind === 'line' && !e.construction).length, 6);
  await menu(page, 'create', 'Circumscribed Polygon'); await page.getByLabel('Polygon sides', { exact: true }).fill('4');
  await typedPoint(page, 40, 0); await typedSize(page, 5, 0);
  s = await draft(page);
  const square = s.points.filter((p) => Math.abs(Math.abs(p.u - 40) - 5) < 1e-9 && Math.abs(Math.abs(p.v) - 5) < 1e-9);
  assert.equal(square.length, 4, 'circumscribed square with apothem 5');
  await tool(page, 'Slot'); await click(page, [-25, 20]); await click(page, [-5, 20]); await click(page, [-20, 23]);
  s = await draft(page);
  { const centres = s.entities.filter((e) => e.kind === 'arc').map((e) => pt(s, e.c)); closeTo(centres[0], [-25, 20]); closeTo(centres[1], [-5, 20]); }
  await menu(page, 'create', 'Center Rectangle'); await typedPoint(page, 80, 0); await typedSize(page, 10, 6);
  s = await draft(page);
  for (const corner of [[75, -3], [85, -3], [85, 3], [75, 3]]) assert.ok(s.points.some((p) => p.u === corner[0] && p.v === corner[1]), `corner ${corner}`);
  await menu(page, 'create', '3-Point Rectangle'); await typedPoint(page, 100, 0); await typedSize(page, 10, 0); await typedSize(page, 4);
  s = await draft(page);
  assert.ok(s.points.some((p) => p.u === 110 && p.v === 4));
  await menu(page, 'create', '2-Point Circle'); await click(page, [-25, -20]); await click(page, [-15, -20]);
  s = await draft(page); closeTo([...pt(s, s.entities.at(-1).c), s.entities.at(-1).r], [-20, -20, 5]);
  await menu(page, 'create', '3-Point Circle'); await typedPoint(page, 30, 80); await typedPoint(page, 40, 80); await typedPoint(page, 35, 85);
  s = await draft(page); assert.deepEqual(pt(s, s.entities.at(-1).c), [35, 80]);
  await menu(page, 'create', 'Center Point Arc'); await typedPoint(page, 60, 80); await typedSize(page, 5, 0); await typedSize(page, 90);
  s = await draft(page); { const arc = s.entities.at(-1); assert.equal(arc.kind, 'arc'); near(pt(s, arc.e)[1], 85, 1e-9); assert.equal(arc.ccw, true); }
  await tool(page, 'Line'); await typedPoint(page, 5, -25); await typedSize(page, 10, 0); await page.keyboard.press('Escape');
  await menu(page, 'create', 'Tangent Arc'); await click(page, [15, -25], false); await typedSize(page, 10, 90);
  s = await draft(page); { const arc = s.entities.at(-1); assert.deepEqual([pt(s, arc.c), pt(s, arc.e), arc.ccw], [[15, -15], [25, -15], true]); assert.equal(arc.s, s.entities.at(-2).b, 'starts on the line end'); }
  await menu(page, 'create', 'Point'); await click(page, [20, 20]);
  s = await draft(page); assert.equal(s.entities.at(-1).kind, 'point'); closeTo(pt(s, s.entities.at(-1).p), [20, 20]);
  await menu(page, 'create', 'Ellipse'); await typedPoint(page, 80, 120); await typedSize(page, 10, 0); await typedSize(page, 4);
  s = await draft(page); assert.deepEqual([s.entities.at(-1).kind, s.entities.at(-1).r], ['ellipse', 4]);
  // Invalid input is refused visibly and leaves the draft as it was.
  const before = await draft(page);
  await menu(page, 'create', '3-Point Circle'); await typedPoint(page, 0, 200); await typedPoint(page, 5, 200); await typedPoint(page, 10, 200);
  await page.locator('#sketch-error').waitFor({ state: 'visible' });
  assert.match(await page.locator('#sketch-error').innerText(), /collinear/);
  assert.deepEqual(await draft(page), before);
  await page.keyboard.press('Escape'); await page.keyboard.press('Escape');
  assert.equal(await dataset(page, 'sketchTool'), 'select');
  await page.getByRole('button', { name: 'Draft Undo', exact: true }).click();
  assert.equal((await draft(page)).entities.some((e) => e.kind === 'ellipse'), false, 'one Undo step per tool action');
  await page.getByRole('button', { name: 'Draft Redo', exact: true }).click();
  await finish(page);
  const saved = (await features(page)).at(-1);
  assert.ok(saved.entities.some((e) => e.kind === 'ellipse') && saved.entities.some((e) => e.kind === 'point'));
  // The hexagon drawn by pointer (circumradius within micrometres of 10) extrudes exactly.
  await extrude(page, [4, 2], 2); await volume(page, 300 * Math.sqrt(3), 0.01); // clear of the construction spokes
  await page.screenshot({ path: `.cache/${mode}-sketch-tools-create.png` });
  console.log(`PASS ${mode}: polygon, slot, centre/3-point rectangles, 2/3-point circles, centre/tangent arcs, point, ellipse by pointer and typed values`);

  // ---- Modify tools on real geometry ----------------------------------------------------------------------
  await fresh(page); await create(page);
  await tool(page, 'Line'); await typedPoint(page, -30, -25); await typedSize(page, 20, 0); await page.keyboard.press('Escape');
  await typedPoint(page, -25, -30); await typedSize(page, 10, 90); await page.keyboard.press('Escape');
  // Shortcuts are ignored while a field has focus (typing a value); leave the field first.
  await page.evaluate(() => document.activeElement?.blur());
  await page.keyboard.press('t'); assert.equal(await dataset(page, 'sketchTool'), 'trim');
  await hover(page, [-15, -25]);
  await page.locator('.sk-trim-preview').waitFor({ state: 'attached' }); // a straight preview has a zero-height box
  await click(page, [-15, -25], false);
  s = await draft(page);
  const horizontal = (sk) => sk.entities.find((e) => e.kind === 'line' && pt(sk, e.a)[1] === -25 && pt(sk, e.b)[1] === -25);
  { const line = horizontal(s); assert.deepEqual([pt(s, line.a), pt(s, line.b)], [[-30, -25], [-25, -25]]); }
  // Extend the trimmed line to a new vertical line.
  await tool(page, 'Line'); await typedPoint(page, -18, -30); await typedSize(page, 10, 90); await page.keyboard.press('Escape');
  await menu(page, 'modify', 'Extend'); await click(page, [-25.5, -25], false);
  s = await draft(page);
  { const line = horizontal(s); assert.deepEqual([pt(s, line.a), pt(s, line.b)], [[-30, -25], [-18, -25]], 'extended to x = -18'); }
  // Fillet a rectangle corner by clicking the corner point, typed radius, Enter.
  await tool(page, 'Rectangle'); await typedPoint(page, 0, 0); await typedSize(page, 20, 10);
  await tool(page, 'Fillet'); await page.getByLabel('Fillet radius', { exact: true }).fill('2');
  // Hover redraws the layer, so click the corner point by position (Playwright's element click would chase it).
  await click(page, [20, 0], false);
  assert.equal(JSON.parse(await dataset(page, 'sketchModify')).picks.length, 2, 'the corner picks both curves');
  await page.locator('.sk-mod-preview').first().waitFor({ state: 'attached' });
  await page.keyboard.press('Enter');
  s = await draft(page);
  { const arc = s.entities.find((e) => e.kind === 'arc'); assert.deepEqual([pt(s, arc.c), pt(s, arc.s), pt(s, arc.e)], [[18, 2], [18, 0], [20, 2]]); }
  assert.match(await page.locator('#sketch-note').innerText(), /tangency is held/);
  assert.equal(s.constraints.filter((c) => c.type === 'tangent').length, 2, 'the fillet is tangent-constrained');
  // Offset the filleted rectangle outward by 1 (pointer side, typed distance).
  await tool(page, 'Offset'); await click(page, [10, 10], false);
  assert.equal(JSON.parse(await dataset(page, 'sketchModify')).chain.length, 5);
  await hover(page, [10, 13]);
  await page.locator('.sk-mod-preview').first().waitFor({ state: 'attached' });
  await page.getByLabel('Offset distance', { exact: true }).fill('1'); await page.getByLabel('Offset distance', { exact: true }).press('Enter');
  s = await draft(page);
  assert.ok(s.points.some((p) => p.u === -1 && p.v === 11), 'outward offset corner');
  // Mirror the filleted rectangle about a construction line.
  await tool(page, 'Line'); await page.locator('#sketch-construction').check(); await typedPoint(page, 22, -10); await typedSize(page, 30, 90); await page.keyboard.press('Escape'); await page.locator('#sketch-construction').uncheck();
  await tool(page, 'Mirror');
  for (const p of [[10, 0], [20, 6], [10, 10], [0, 5], [18 + Math.SQRT1_2 * 2, 2 - Math.SQRT1_2 * 2]]) await click(page, p, false);
  assert.equal(JSON.parse(await dataset(page, 'sketchModify')).objects.length, 5);
  await page.locator('#sketch-mirror-line').click(); await click(page, [22, 15], false);
  await page.locator('.sk-mod-preview').first().waitFor({ state: 'attached' });
  await page.keyboard.press('Enter');
  s = await draft(page);
  assert.ok(s.points.some((p) => p.u === 24 && p.v === 10) && s.points.some((p) => p.u === 44 && p.v === 10), 'mirrored corners');
  // Break, then Draft Undo restores it in one step.
  const count = (await draft(page)).entities.length;
  await menu(page, 'modify', 'Break'); await click(page, [-21, -25], false);
  assert.equal((await draft(page)).entities.length, count + 1);
  await page.getByRole('button', { name: 'Draft Undo', exact: true }).click();
  assert.equal((await draft(page)).entities.length, count);
  await finish(page);
  // The ring between the filleted rectangle and its offset: 22 x 12 less a radius-3 corner, minus 20 x 10 less a radius-2 corner.
  await extrude(page, [-0.5, 5], 2); await volume(page, 2 * ((264 - (9 - 2.25 * Math.PI)) - (200 - (4 - Math.PI))), 1e-6);
  await page.screenshot({ path: `.cache/${mode}-sketch-tools-modify.png` });
  console.log(`PASS ${mode}: trim (hover preview), extend, fillet by corner, offset, mirror, break with draft undo`);

  // ---- A project saved before this change opens and rebuilds identically ---------------------------------------
  // Use the plain file input (as the project suite does), not the File System Access picker.
  await page.evaluate(() => { delete window.showSaveFilePicker; delete window.showOpenFilePicker; });
  page.once('dialog', (dialog) => dialog.accept());
  await armFileChooser(page);
  const chooser = page.waitForEvent('filechooser');
  await page.locator('#file-menu-button').click(); await page.locator('#file-open').click();
  await (await chooser).setFiles(fileURLToPath(new URL('./fixtures/legacy-sketch-v1.foundry.json', import.meta.url)));
  await page.waitForFunction(() => JSON.parse(document.querySelector('#status').dataset.features || '[]').length === 10, null, { timeout: 60000 });
  await ready(page); await volume(page, 23428.34658772327, 1e-6);
  await page.getByRole('button', { name: 'Edit Sketch 2', exact: true }).click();
  await page.locator('#sketch-panel[data-phase="draw"]').waitFor();
  assert.equal(await profiles(page), 3);
  await finish(page); await volume(page, 23428.34658772327, 1e-6);
  console.log(`PASS ${mode}: pre-change project opens, reopens and rebuilds identically`);
}
