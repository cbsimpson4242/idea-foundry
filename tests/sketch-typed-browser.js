// Drawing a sketch fast, by the real keyboard and pointer: sizes typed at the pointer become driving dimensions, the obvious
// constraints are inferred (Alt bypasses them), E finishes the sketch into Extrude with its only profile picked, and the
// numpad view keys and the radial menu key keep working in a sketch and during Pattern.
import assert from 'node:assert/strict';
import { createProjector } from './projection.js';
import { planePoint } from '../src/frames.js';
import { originPlane } from './origin-pick.js';

const draft = (page) => page.locator('#viewport').getAttribute('data-sketch-draft').then((v) => (v ? JSON.parse(v) : null));
const dataset = (page, name) => page.locator('#viewport').evaluate((node, key) => node.dataset[key] ?? '', name);
const typedState = async (page) => { const v = await dataset(page, 'sketchTyped'); return v ? JSON.parse(v) : null; };
const ready = (page) => page.waitForSelector('#status[data-state="ready"]', { timeout: 60000 });
const at = async (page, p) => (await createProjector(page))(planePoint('XY', ...p));
const tool = (page, name) => page.getByRole('button', { name, exact: true }).click();
async function move(page, p) { const q = await at(page, p); await page.mouse.move(q.x, q.y, { steps: 3 }); return q; }
async function click(page, p, { alt = false } = {}) {
  const q = await at(page, p);
  if (alt) await page.keyboard.down('Alt');
  await page.mouse.move(q.x, q.y, { steps: 2 }); await page.mouse.click(q.x, q.y);
  if (alt) await page.keyboard.up('Alt');
}
const pt = (s, id) => { const p = s.points.find((q) => q.id === id); return [p.u, p.v]; };
const closeTo = (actual, expected, t = 1e-6) => assert.ok(actual.every((v, i) => Math.abs(v - expected[i]) <= t), `${JSON.stringify(actual)} != ${JSON.stringify(expected)}`);
const focusedLabel = (page) => page.evaluate(() => document.activeElement?.getAttribute('aria-label') ?? '');
const lookingAlong = (page, want) => page.waitForFunction((expected) => {
  const [position, target] = JSON.parse(document.querySelector('#viewport canvas').dataset.camera);
  const d = position.map((v, i) => v - target[i]);
  const n = Math.hypot(...d);
  return d.every((v, i) => Math.abs(v / n - expected[i]) < 1e-4);
}, want, { timeout: 10000 });
const radialOpen = (page) => page.evaluate(() => !document.querySelector('#radial-menu').hidden);

export async function exerciseSketchTyped(page, mode) {
  const shot = (n, name) => page.screenshot({ path: `.cache/sketch-typed-${mode}-${n}-${name}.png` });
  await page.getByRole('button', { name: 'Create Sketch', exact: true }).click();
  await originPlane(page, 'XY').click();
  await page.locator('#sketch-panel[data-phase="draw"]').waitFor();
  const field = page.locator('#sketch-typed');

  // ---- Line: click, type 40, Tab, type 0, Enter: a horizontal 40 mm line with a driving length dimension -------------------
  await tool(page, 'Line');
  await click(page, [0, 0]);
  await move(page, [24, 13]);
  await field.waitFor({ state: 'visible' });
  assert.deepEqual((await typedState(page)).fields, ['length', 'angle']);
  assert.equal(await page.getByLabel('Drawing length', { exact: true }).isVisible(), true);
  assert.equal(await page.getByLabel('Drawing angle', { exact: true }).isVisible(), true);
  const live = Number(await page.getByLabel('Drawing length', { exact: true }).inputValue());
  // The pointer position is on the grid, so it is within a grid step of where it was aimed.
  assert.ok(Math.abs(live - Math.hypot(24, 13)) < 8, `the length field shows the live length (${live})`);
  await shot(1, 'line-fields');
  // A digit starts typing into the first field without clicking it.
  await page.keyboard.type('40');
  assert.equal(await focusedLabel(page), 'Drawing length');
  assert.equal(await page.getByLabel('Drawing length', { exact: true }).inputValue(), '40');
  assert.deepEqual((await typedState(page)).locked, ['length']);
  assert.equal(await page.locator('#sketch-size').inputValue(), '40', 'the panel field agrees with the canvas field');
  await page.keyboard.press('Tab');
  assert.equal(await focusedLabel(page), 'Drawing angle', 'Tab moves to the next field');
  // The locked length holds while the pointer still steers the angle.
  await move(page, [10, 25]);
  const steered = await typedState(page);
  assert.ok(Math.abs(steered.values[0] - 40) < 1e-6, 'the locked length holds');
  assert.ok(Math.abs(steered.values[1] - Math.atan2(25, 10) * 180 / Math.PI) < 6, `the angle follows the pointer (${steered.values[1]})`);
  await shot(2, 'locked-length');
  await page.keyboard.type('0');
  await page.keyboard.press('Enter');
  let s = await draft(page);
  let line = s.entities.find((e) => e.kind === 'line');
  closeTo(pt(s, line.a), [0, 0]); closeTo(pt(s, line.b), [40, 0]);
  const length = s.constraints.find((c) => c.type === 'length' && c.line === line.id);
  assert.ok(length && length.value === 40 && !length.driven, 'a driving 40 mm length dimension');
  assert.ok(s.constraints.some((c) => c.type === 'horizontal' && c.line === line.id), 'and a Horizontal constraint (the typed 0°)');
  assert.equal(s.constraints.length, 2, 'nothing else');
  // The chain goes on with fresh fields; Esc ends it. One Draft Undo removes the line with its dimension and constraint.
  assert.deepEqual((await typedState(page))?.locked ?? [], []);
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Draft Undo', exact: true }).click();
  s = await draft(page);
  assert.deepEqual([s.entities.length, s.constraints.length], [0, 0], 'one Undo step for the line and everything typed');
  await page.getByRole('button', { name: 'Draft Redo', exact: true }).click();
  console.log(`PASS ${mode}: typed line: digits start the field, Tab locks, Enter places a dimensioned horizontal line, one Undo step`);

  // ---- Rectangle: click, 40 (as an expression), Tab, 20, Enter: fully dimensioned ---------------------------------------------
  await tool(page, 'Rectangle');
  await click(page, [-45, -35]);
  await move(page, [-25, -20]);
  await field.waitFor({ state: 'visible' });
  assert.deepEqual((await typedState(page)).fields, ['width', 'height']);
  // Esc while typing clears the typed value first; the rectangle is still being drawn.
  await page.keyboard.type('33');
  assert.deepEqual((await typedState(page)).locked, ['width']);
  await page.keyboard.press('Escape');
  assert.deepEqual((await typedState(page)).locked, [], 'Esc clears what was typed');
  assert.equal((await draft(page)).entities.length, 1, 'and draws nothing');
  await move(page, [-24, -21]);
  assert.ok(await typedState(page), 'the rectangle is still being drawn after that Esc');
  await page.keyboard.type('2*20');
  await page.keyboard.press('Tab');
  await page.keyboard.type('20');
  await page.keyboard.press('Enter');
  s = await draft(page);
  const edges = s.entities.filter((e) => e.kind === 'line').slice(1);
  assert.equal(edges.length, 4);
  const us = edges.flatMap((e) => [pt(s, e.a)[0], pt(s, e.b)[0]]), vs = edges.flatMap((e) => [pt(s, e.a)[1], pt(s, e.b)[1]]);
  closeTo([Math.min(...us), Math.max(...us), Math.min(...vs), Math.max(...vs)], [-45, -5, -35, -15]);
  const sizes = s.constraints.filter((c) => c.type === 'length' && edges.some((e) => e.id === c.line));
  assert.deepEqual(sizes.map((c) => c.value), [40, 20], 'width and height dimensions');
  assert.equal(s.expressions?.[`dim.${sizes[0].id}`], '2*20', 'the width keeps its expression');
  assert.equal(s.constraints.filter((c) => ['horizontal', 'vertical'].includes(c.type) && edges.some((e) => e.id === c.line)).length, 4);
  await tool(page, 'Select');
  await page.mouse.move(40, 40);
  await shot(4, 'dimensioned-rectangle');
  console.log(`PASS ${mode}: typed rectangle 2*20 x 20: width and height dimensions, the expression kept; Esc clears a typed value first`);

  // ---- Inference: a nearly horizontal line gets Horizontal (glyph before the click); with Alt held it does not -------------
  await tool(page, 'Line');
  // Aimed 0.8 mm (about 1.5°) off horizontal: within a grid step the pointer lands either just off it or on it.
  await click(page, [0, 30]);
  await move(page, [30, 30.8]);
  assert.equal(await dataset(page, 'sketchInfer'), 'horizontal', 'the inferred constraint is shown before the click');
  assert.equal(await page.locator('#sketch-infer').isVisible(), true);
  assert.equal(await page.locator('#sketch-infer').innerText(), 'H');
  await shot(3, 'horizontal-glyph');
  const before = (await draft(page)).constraints.length;
  await click(page, [30, 30.8]);
  await page.keyboard.press('Escape');
  s = await draft(page);
  line = s.entities.at(-1);
  assert.equal(line.kind, 'line');
  assert.ok(Math.abs(pt(s, line.b)[1] - 30) < 1e-9, 'snapped exactly horizontal');
  assert.ok(s.constraints.some((c) => c.type === 'horizontal' && c.line === line.id), 'and constrained Horizontal');
  assert.equal(s.constraints.length, before + 1, 'no dimension: nothing was typed');
  // Alt bypasses inference (and snapping).
  await click(page, [0, 45], { alt: true });
  await page.keyboard.down('Alt');
  await move(page, [25, 46]);
  assert.equal(await dataset(page, 'sketchInfer'), '', 'no inference with Alt held');
  assert.equal(await page.locator('#sketch-infer').isVisible(), false);
  const q = await at(page, [25, 46]); await page.mouse.click(q.x, q.y);
  await page.keyboard.up('Alt');
  await page.keyboard.press('Escape');
  s = await draft(page);
  line = s.entities.at(-1);
  assert.ok(Math.abs(pt(s, line.b)[1] - pt(s, line.a)[1]) > 0.5, 'the Alt line stays slanted');
  assert.equal(s.constraints.some((c) => c.line === line.id || c.lines?.includes(line.id)), false, 'and has no constraint');
  // The panel's size fields place exactly, as Local X/Y does, without dimensions.
  await page.getByLabel('Sketch local X', { exact: true }).fill('-40');
  await page.getByLabel('Sketch local Y', { exact: true }).fill('20');
  await page.getByLabel('Sketch local Y', { exact: true }).press('Enter');
  await page.locator('#sketch-size').fill('12');
  await page.locator('#sketch-second').fill('0');
  await page.locator('#sketch-size').press('Enter');
  await page.keyboard.press('Escape');
  s = await draft(page);
  line = s.entities.at(-1);
  closeTo([...pt(s, line.a), ...pt(s, line.b)], [-40, 20, -28, 20]);
  assert.equal(s.constraints.some((c) => c.line === line.id), false, 'a panel-typed size adds no dimension');
  await page.evaluate(() => document.activeElement?.blur());
  console.log(`PASS ${mode}: a nearly horizontal line infers Horizontal with its glyph before the click; Alt bypasses it`);

  // ---- A numpad view key and the radial menu key work in a sketch -------------------------------------------------------------
  await page.keyboard.press('Escape');
  const sketched = await draft(page);
  await page.keyboard.press('Numpad1');
  await lookingAlong(page, [0, -1, 0]);
  assert.equal(await dataset(page, 'sketchPhase'), 'draw', 'the view changed and the sketch stays open');
  await page.keyboard.press('Numpad7');
  await lookingAlong(page, [0, 0, 1]);
  await page.keyboard.press('Backquote');
  assert.equal(await radialOpen(page), true, 'the radial menu key works in a sketch');
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => document.querySelector('#radial-menu').hidden, null, { timeout: 10000 });
  assert.deepEqual(await draft(page), sketched);

  // ---- E finishes the sketch and starts Extrude with its only closed profile picked --------------------------------------
  // Half drawn, E waits.
  await tool(page, 'Line');
  await click(page, [10, 15], { alt: true });
  await page.keyboard.press('e');
  assert.equal(await dataset(page, 'sketchPhase'), 'draw', 'E does not finish a half-drawn entity');
  await page.keyboard.press('Escape');
  await page.keyboard.press('e');
  await page.locator('#extrude-panel').waitFor({ state: 'visible' });
  assert.equal(await dataset(page, 'sketchPhase'), 'extrude');
  assert.match(await page.locator('#extrude-profile').innerText(), /^1 sketch profile/);
  const features = () => page.locator('#status').evaluate((node) => JSON.parse(node.dataset.features || '[]'));
  assert.equal((await features()).filter((f) => f.type === 'sketch').length, 1, 'the sketch was finished');
  await page.locator('#extrude-ok').click();
  await page.locator('#extrude-panel').waitFor({ state: 'hidden' });
  await ready(page);
  assert.equal((await features()).some((f) => f.type === 'profile-extrude'), true);
  console.log(`PASS ${mode}: E in a sketch finishes it into Extrude with the only profile picked`);

  // ---- During Pattern the numpad view keys and the radial menu key work too ----------------------------------------------
  await page.locator('#tool-pattern').click();
  await page.locator('#pattern-panel').waitFor({ state: 'visible' });
  await page.keyboard.press('Numpad3');
  await lookingAlong(page, [1, 0, 0]);
  assert.equal(await page.locator('#pattern-panel').isVisible(), true, 'the view changed and Pattern stays open');
  await page.keyboard.press('Backquote');
  assert.equal(await radialOpen(page), true, 'the radial menu key works during Pattern');
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => document.querySelector('#radial-menu').hidden, null, { timeout: 10000 });
  assert.equal(await page.locator('#pattern-panel').isVisible(), true);
  await page.keyboard.press('Escape');
  await page.locator('#pattern-panel').waitFor({ state: 'hidden' });
  console.log(`PASS ${mode}: numpad view keys and the radial menu key in a sketch and during Pattern`);

  // ---- After Finish, Extrude with nothing selected takes the only profile of the sketch just finished ---------------------
  // The view still looks along X, where the XY plane is edge-on and cannot be clicked: back to the Home view first.
  await page.getByRole('button', { name: 'Home view', exact: true }).click();
  await page.waitForTimeout(500);
  await page.getByRole('button', { name: 'Create Sketch', exact: true }).click();
  await originPlane(page, 'XY').click();
  await page.locator('#sketch-panel[data-phase="draw"]').waitFor();
  await tool(page, 'Circle');
  await click(page, [20, 15], { alt: true });
  await move(page, [26, 15]);
  await page.keyboard.type('10');
  await page.keyboard.press('Enter');
  s = await draft(page);
  const circle = s.entities.find((e) => e.kind === 'circle');
  assert.ok(Math.abs(circle.r - 5) < 1e-9, 'the typed diameter');
  assert.ok(s.constraints.some((c) => c.type === 'diameter' && c.entity === circle.id && c.value === 10), 'a diameter dimension');
  await page.getByRole('button', { name: 'Finish Sketch', exact: true }).click();
  await page.waitForFunction(() => !document.querySelector('#viewport').dataset.sketchPhase);
  await ready(page);
  await page.keyboard.press('e');
  await page.locator('#extrude-panel').waitFor({ state: 'visible' });
  assert.match(await page.locator('#extrude-profile').innerText(), /^1 sketch profile/);
  await page.locator('#extrude-cancel').click();
  await page.locator('#extrude-panel').waitFor({ state: 'hidden' });
  console.log(`PASS ${mode}: after Finish, Extrude with nothing selected picks the only profile of the sketch just finished`);
}
