import assert from 'node:assert/strict';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { armFileChooser } from './file-chooser.js';
import { createProjector } from './projection.js';
import { serializeProject } from '../src/project.js';

// A 300 mm flange with a 40 mm counterbore (12 mm deep, over a 20 mm through hole), seen whole, so one pixel covers most of a
// millimetre. The Fillet / Chamfer handle works as in Plasticity: one handle on the line bisecting the two faces, the size
// following the pointer 1:1 (rounded to 0.1 mm; Ctrl whole millimetres, Alt free), out for a fillet and back past the edge for a
// chamfer. A size too large for the 12 mm counterbore wall holds at the largest that fits instead of showing an error; a typed
// one that does not fit still shows the kernel's reason. A second size brings handles A and B; the counterbore's inside floor
// rim gets the instant preview too.
const CENTRE = [100, 0];
const RIM = { radius: 20, z: 30 };
const FLANGE = [
  { id: 'f1', type: 'cylinder', operation: 'new', placement: { origin: 'XY' }, u: 0, v: 0, diameter: 300, height: 30 },
  { id: 'f2', type: 'cylinder', operation: 'cut', placement: { origin: 'XY' }, u: CENTRE[0], v: CENTRE[1], diameter: 2 * RIM.radius, height: 12, lift: 18 },
  { id: 'f3', type: 'cylinder', operation: 'cut', placement: { origin: 'XY' }, u: CENTRE[0], v: CENTRE[1], diameter: 20, height: 30 },
];

export async function flangeProject() {
  const directory = await mkdtemp(join(tmpdir(), 'foundry-flange-'));
  const path = join(directory, 'Flange.foundry.json');
  await writeFile(path, serializeProject({ name: 'Flange', features: FLANGE, metadata: {}, timelinePosition: FLANGE.length }));
  return { path, count: FLANGE.length };
}

const status = (page) => page.locator('#status');
const features = async (page) => JSON.parse(await status(page).getAttribute('data-features') || '[]');
const draft = async (page) => JSON.parse(await status(page).getAttribute('data-round-draft') || 'null');
const settled = (page) => page.waitForFunction(() => document.querySelector('#status').dataset.state === 'ready', undefined, { timeout: 30000 });
const accepted = (page, count) => page.waitForFunction((expected) => {
  const s = document.querySelector('#status');
  return s.dataset.state === 'ready' && !s.dataset.rounding && JSON.parse(s.dataset.features || '[]').length === expected;
}, count, { timeout: 60000 });

// What the panel says: title, pressed Type button, the size fields shown with their labels, the chamfer type.
const panel = (page) => page.evaluate(() => {
  const shown = (id) => !document.getElementById(id).closest('.panel-row').hidden;
  return {
    title: document.querySelector('#round-title').textContent,
    pressed: [...document.querySelectorAll('[data-round-kind]')].filter((b) => b.getAttribute('aria-pressed') === 'true').map((b) => b.dataset.roundKind).join(),
    labelA: document.querySelector('#round-size-label').textContent,
    a: document.querySelector('#round-size').value,
    labelB: shown('round-size2') ? document.querySelector('#round-size2-label').textContent : null,
    b: shown('round-size2') ? document.querySelector('#round-size2').value : null,
    chamferType: shown('round-chamfer-type') ? document.querySelector('#round-chamfer-type').value : null,
    kind: document.querySelector('#round-gizmo').dataset.kind,
    step: Number(document.querySelector('#round-gizmo').dataset.snapStep),
    status: document.querySelector('#status').textContent,
    error: [document.querySelector('#round-error'), document.querySelector('#dimension-error')].filter((e) => e && !e.hidden && e.textContent.trim()).map((e) => e.textContent).join(' '),
  };
});

async function handle(page, id) {
  return page.evaluate((which) => {
    const host = document.querySelector('#round-gizmo');
    const element = host.querySelector(`.rg-handle.rg-${which}`);
    if (host.hasAttribute('hidden') || !element || element.hasAttribute('hidden')) return null;
    const disc = element.querySelector('.rg-disc');
    const anchor = host.querySelector(`.rg-anchor.rg-${which}`);
    const guide = host.querySelector(`.rg-guide.rg-${which}`);
    const box = document.querySelector('#viewport').getBoundingClientRect();
    const [x1, y1, x2, y2] = ['x1', 'y1', 'x2', 'y2'].map((name) => Number(guide.getAttribute(name)));
    const length = Math.hypot(x2 - x1, y2 - y1) || 1;
    return {
      x: box.left + Number(disc.getAttribute('cx')), y: box.top + Number(disc.getAttribute('cy')), dx: (x2 - x1) / length, dy: (y2 - y1) / length,
      anchor: { x: box.left + Number(anchor.getAttribute('cx')), y: box.top + Number(anchor.getAttribute('cy')) }, size: Number(element.dataset.size),
      single: element.hasAttribute('data-single'), held: element.hasAttribute('data-held'), label: host.querySelector(`.rg-label.rg-${which}`).textContent,
    };
  }, id);
}

async function open(page, project) {
  await page.evaluate(() => { delete window.showOpenFilePicker; delete window.showSaveFilePicker; });
  await armFileChooser(page);
  const chooser = page.waitForEvent('filechooser');
  await page.locator('#file-menu-button').click();
  await page.locator('#file-menu').waitFor({ state: 'visible' });
  await page.locator('#file-open').click();
  await (await chooser).setFiles(project.path);
  await accepted(page, project.count);
  await page.locator('#fit').click();
  await settled(page);
}

// Hover round a circle of the counterbore (its top rim, or its floor rim at z = 18) until that circle pre-selects, then click it.
async function clickCircle(page, z) {
  const project = await createProjector(page);
  for (let step = 0; step < 36; step++) {
    const angle = (step / 36) * Math.PI * 2;
    const point = project([CENTRE[0] + RIM.radius * Math.cos(angle), CENTRE[1] + RIM.radius * Math.sin(angle), z]);
    await page.mouse.move(point.x + 3, point.y + 3);
    await page.mouse.move(point.x, point.y);
    const hit = await page.evaluate(() => document.querySelector('#viewport').dataset.preselectEdge);
    const points = hit ? hit.split('|').slice(1).map((tuple) => tuple.split(',').map(Number)) : [];
    if (points.length && points.every((p) => Math.abs(p[2] - z) < 1e-4 && Math.abs(Math.hypot(p[0] - CENTRE[0], p[1] - CENTRE[1]) - RIM.radius) < 1e-3)) {
      await page.mouse.click(point.x, point.y);
      await page.waitForFunction(() => JSON.parse(document.querySelector('#viewport').dataset.edges || '[]').length === 1, null, { timeout: 5000 });
      return;
    }
  }
  assert.fail(`no visible point of the counterbore circle at z = ${z} could be picked`);
}

// Press a handle and move the pointer `along` px from the press along the handle's line (negative: back past the edge), one
// pixel at a time; the pointer stays down.
async function press(page, grip) {
  await page.mouse.move(grip.x, grip.y);
  await page.mouse.down();
  return { grip, at: 0 };
}
async function dragTo(page, drag, along) {
  const { grip } = drag;
  const direction = Math.sign(along - drag.at) || 1;
  while (drag.at !== along) {
    drag.at += direction;
    await page.mouse.move(grip.x + grip.dx * drag.at, grip.y + grip.dy * drag.at);
  }
  await page.waitForTimeout(50);
  return panel(page);
}
// Screen pixels per millimetre along the handle's line: the handle's anchor (where the edge was clicked, as in Plasticity) and one
// millimetre out along its line (the outward bisector), from the camera.
async function pixelsPerMm(page) {
  const { anchor, dir } = await page.locator('#round-gizmo .rg-handle.rg-a').evaluate((element) => ({ anchor: JSON.parse(element.dataset.anchor), dir: JSON.parse(element.dataset.dir) }));
  const length = Math.hypot(...dir);
  const project = await createProjector(page);
  const [p, q] = [project(anchor), project(anchor.map((value, axis) => value + dir[axis] / length))];
  return Math.hypot(q.x - p.x, q.y - p.y);
}
const tenth = (value) => Math.round(value * 10) / 10;

export async function exerciseRoundDrag(page, project) {
  await open(page, project);
  const projector = await createProjector(page);
  const [p, q] = [projector([CENTRE[0] - 50, 0, RIM.z]), projector([CENTRE[0] + 50, 0, RIM.z])];
  const mmPerPixel = 100 / Math.hypot(q.x - p.x, q.y - p.y);
  assert.ok(mmPerPixel > 0.5 && mmPerPixel < 1.5, `zoomed out: ${mmPerPixel.toFixed(2)} mm per px`);

  // 1. The selected rim's one handle: the size follows the pointer 1:1 along the bisector, rounded to 0.1 mm, and the handle
  //    stays under the pointer.
  await clickCircle(page, RIM.z);
  let grip = await handle(page, 'a');
  assert.ok(grip?.single && !await handle(page, 'b'), 'one handle on the rim, not A and B');
  let drag = await press(page, grip);
  const ppm = await pixelsPerMm(page);
  let state = await dragTo(page, drag, 7);
  assert.equal(state.step, 0.1);
  let expected = 7 / ppm;
  assert.ok(Math.abs(Number(state.a) - expected) <= 0.05 + 0.02 * expected, `7 px is ${expected.toFixed(3)} mm, shown ${state.a}`);
  assert.ok(Math.abs(Number(state.a) * 10 - Math.round(Number(state.a) * 10)) < 1e-9, `on the 0.1 mm grid (${state.a})`);
  assert.equal(state.b, state.a, 'one size for both faces');
  assert.deepEqual([state.title, state.pressed, state.error], ['FILLET', 'fillet', '']);
  let now = await handle(page, 'a');
  assert.ok(Math.hypot(now.x - (grip.x + grip.dx * 7), now.y - (grip.y + grip.dy * 7)) < 1.5, `the handle stays under the pointer (${JSON.stringify(now)})`);

  // 2. Ctrl rounds to whole millimetres; Alt is free (three decimals).
  await page.keyboard.down('Control');
  state = await dragTo(page, drag, 9);
  await page.keyboard.up('Control');
  assert.equal(state.step, 1);
  assert.equal(Number(state.a), Math.round(9 / ppm), `Ctrl: ${state.a} for ${(9 / ppm).toFixed(3)}`);
  await page.keyboard.down('Alt');
  state = await dragTo(page, drag, 11);
  await page.keyboard.up('Alt');
  expected = 11 / ppm;
  assert.ok(Math.abs(Number(state.a) - expected) <= 0.003 + 0.02 * expected, `Alt: ${state.a} for ${expected.toFixed(4)}`);
  assert.notEqual(Number(state.a), tenth(Number(state.a)), `three decimals, off the 0.1 mm grid (${state.a})`);
  await settled(page);
  assert.equal((await panel(page)).error, '');

  // 3. Back through zero: an Equal Distance chamfer the size of the travel past the edge; forward again a fillet.
  state = await dragTo(page, drag, -6);
  expected = tenth(Number(state.a));
  assert.deepEqual([state.title, state.pressed, state.kind, state.labelA, state.labelB, state.chamferType], ['CHAMFER', 'chamfer', 'chamfer', 'Distance', null, 'equal'], JSON.stringify(state));
  assert.ok(Math.abs(Number(state.a) - 6 / ppm) <= 0.05 + 0.02 * 6 / ppm, `the chamfer is the travel past the edge (${state.a} vs ${(6 / ppm).toFixed(3)})`);
  assert.ok((await handle(page, 'a')).size < 0, 'the handle is drawn on the chamfer side');
  await settled(page);
  let round = await draft(page);
  assert.deepEqual([round.kind, round.size, round.size2, (await panel(page)).error], ['chamfer', Number(state.a), undefined, '']);
  state = await dragTo(page, drag, 5);
  assert.deepEqual([state.title, state.pressed, state.a, state.b], ['FILLET', 'fillet', state.a, state.a]);

  // 4. Too large for the 12 mm counterbore wall: no error, the drag holds at the largest size that fits and says so.
  state = await dragTo(page, drag, 40);
  assert.ok(40 / ppm > 20, 'the pointer asks for far more than fits');
  await page.waitForFunction(() => {
    const s = document.querySelector('#status');
    return s.dataset.state === 'ready' && /largest that fits/.test(s.textContent) && !/searching/.test(s.textContent);
  }, null, { timeout: 120000 });
  state = await panel(page);
  const held = Number(state.a);
  assert.equal(state.error, '', 'no error during the drag');
  // Up to the 12 mm wall depth the fillet's arc stays on the wall (at 12 it ends at the floor's edge); past it the round would
  // cut into the flange below the floor, for every larger size too, so the search settles there.
  assert.ok(held > 3 && held <= 12, `held at most at the wall depth (${held})`);
  now = await handle(page, 'a');
  assert.ok(now.held && /largest that fits/.test(now.label), `the handle says it is held (${JSON.stringify(now)})`);
  assert.equal(now.size, held, 'the handle stopped at the held size');
  round = await draft(page);
  assert.deepEqual([round.kind, round.size], ['fillet', held], 'the exact preview is of the held size');
  await page.mouse.up();
  await settled(page);
  assert.equal((await panel(page)).error, '');
  // It is the largest on the 0.1 mm grid: a tenth more, typed, is refused with the kernel's reason (typed sizes are not held).
  await page.getByLabel('Radius A', { exact: true }).fill(String(tenth(held + 0.1)));
  await page.waitForFunction(() => /(too large|reaches past|fit|failed)/i.test(document.querySelector('#dimension-error').textContent + document.querySelector('#round-error').textContent), null, { timeout: 60000 });
  await page.getByLabel('Radius A', { exact: true }).fill(String(held));
  await settled(page);
  assert.equal((await panel(page)).error, '');

  // 5. A second size brings A and B; OK makes one round feature with both; Undo is one step; the timeline tile re-edits it with
  //    both handles.
  await page.getByLabel('Radius A', { exact: true }).fill('6.2');
  await page.getByLabel('Radius B', { exact: true }).fill('4.3');
  await settled(page);
  const gripA = await handle(page, 'a'), gripB = await handle(page, 'b');
  assert.ok(gripA && gripB && !gripA.single && !gripB.single, 'two sizes: A and B');
  assert.match(gripA.label, /^A · 6.2 mm$/);
  assert.match(gripB.label, /^B · 4.3 mm$/);
  await page.locator('#round-ok').click();
  await accepted(page, project.count + 1);
  const made = (await features(page)).at(-1);
  assert.deepEqual([made.type, made.kind, made.size, made.size2], ['round', 'fillet', 6.2, 4.3]);
  await page.getByRole('button', { name: 'Undo' }).click();
  await accepted(page, project.count);
  await page.getByRole('button', { name: 'Redo' }).click();
  await accepted(page, project.count + 1);
  await page.locator('.timeline-feature').nth(project.count).dblclick();
  await page.waitForFunction(() => document.querySelector('#status').dataset.rounding === 'true', null, { timeout: 10000 });
  await settled(page);
  assert.match((await handle(page, 'a'))?.label ?? '', /^A · 6.2 mm$/);
  assert.match((await handle(page, 'b'))?.label ?? '', /^B · 4.3 mm$/);
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => !document.querySelector('#status').dataset.rounding, null, { timeout: 10000 });
  assert.deepEqual(((f) => [f.size, f.size2])((await features(page)).at(-1)), [6.2, 4.3], 'Esc changed nothing');
  await page.getByRole('button', { name: 'Undo' }).click();
  await accepted(page, project.count);

  // 6. The counterbore's floor rim is an inside (concave) edge: dragging its handle draws the round at once (the instant
  //    preview), and the exact preview follows when the pointer rests.
  await page.mouse.move(8, 8);
  await clickCircle(page, 18);
  grip = await handle(page, 'a');
  assert.ok(grip?.single, 'one handle on the floor rim');
  drag = await press(page, grip);
  await page.keyboard.down('Alt');
  await page.mouse.move(grip.x + grip.dx * 2, grip.y + grip.dy * 2);
  await page.mouse.move(grip.x + grip.dx * 3, grip.y + grip.dy * 3);
  const instant = await page.evaluate(() => ({ kind: document.querySelector('canvas').dataset.instantPreview, size: document.querySelector('#round-size').value }));
  await page.keyboard.up('Alt');
  assert.equal(instant.kind, 'round', `the inside rim is drawn at once (${JSON.stringify(instant)})`);
  await page.mouse.up();
  await settled(page);
  round = await draft(page);
  assert.deepEqual([round.kind, round.size, (await panel(page)).error], ['fillet', Number(instant.size), '']);
  assert.equal(await page.evaluate(() => document.querySelector('canvas').dataset.instantPreview), '', 'the exact preview replaced it');
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => !document.querySelector('#status').dataset.rounding, null, { timeout: 10000 });
  assert.equal((await features(page)).length, project.count, 'nothing was committed');
  await page.keyboard.press('Escape');
}
