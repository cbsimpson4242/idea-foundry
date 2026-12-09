import assert from 'node:assert/strict';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { armFileChooser } from './file-chooser.js';
import { createProjector } from './projection.js';
import { serializeProject } from '../src/project.js';

// The reported case: a 300 mm flange with a 40 mm counterbore (over a 20 mm through hole), seen whole, so one pixel covers
// most of a millimetre. Selecting the counterbore's top rim and barely dragging A or B used to give a 55 mm fillet that the
// kernel refused at once (the drag took a 5-10 mm step and followed the pointer 1:1). Now a drag starts at 1 mm and adds at
// most 1 mm per 8 px; dragging a handle back past the edge turns the round into a chamfer and forward again into a fillet,
// the panel following live, and the session stays one Undo step (Esc drops the switch with the rest).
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

// Hover round the counterbore's top rim until the rim itself pre-selects, then click it.
async function clickRim(page) {
  const project = await createProjector(page);
  for (let step = 0; step < 36; step++) {
    const angle = (step / 36) * Math.PI * 2;
    const point = project([CENTRE[0] + RIM.radius * Math.cos(angle), CENTRE[1] + RIM.radius * Math.sin(angle), RIM.z]);
    await page.mouse.move(point.x + 3, point.y + 3);
    await page.mouse.move(point.x, point.y);
    const hit = await page.evaluate(() => document.querySelector('#viewport').dataset.preselectEdge);
    const points = hit ? hit.split('|').slice(1).map((tuple) => tuple.split(',').map(Number)) : [];
    if (points.length && points.every((p) => Math.abs(p[2] - RIM.z) < 1e-4 && Math.abs(Math.hypot(p[0] - CENTRE[0], p[1] - CENTRE[1]) - RIM.radius) < 1e-3)) {
      await page.mouse.click(point.x, point.y);
      await page.waitForFunction(() => JSON.parse(document.querySelector('#viewport').dataset.edges || '[]').length === 1, null, { timeout: 5000 });
      return;
    }
  }
  assert.fail('no visible point of the counterbore rim could be picked');
}

// Press a handle, move the pointer `along` px from the press along the handle's line (negative: back past the edge), one
// pixel at a time, and say what the panel shows there. The pointer stays down.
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

export async function exerciseRoundDrag(page, project) {
  await open(page, project);
  // Zoomed out: the whole 300 mm flange is in view and a pixel at the rim covers most of a millimetre.
  const projector = await createProjector(page);
  const [p, q] = [projector([CENTRE[0] - 50, 0, RIM.z]), projector([CENTRE[0] + 50, 0, RIM.z])];
  const mmPerPixel = 100 / Math.hypot(q.x - p.x, q.y - p.y);
  assert.ok(mmPerPixel > 0.5 && mmPerPixel < 1.5, `zoomed out as reported (${mmPerPixel.toFixed(2)} mm per px)`);

  // 1. The idle handles of the selected rim: a 15 px drag of A starts at 1 mm and stays at a couple of millimetres.
  await clickRim(page);
  let gripA = await handle(page, 'a');
  assert.ok(gripA && await handle(page, 'b'), 'both handles are shown on the rim');
  let drag = await press(page, gripA);
  let seen = [];
  for (const along of [2, 5, 8, 12, 15]) seen.push(await dragTo(page, drag, along));
  const sizes = seen.map((state) => Number(state.a));
  assert.equal(seen[0].step, 1, `zoomed out the step is 1 mm, not ${seen[0].step} mm`);
  assert.deepEqual(sizes.slice(0, 2), [0, 1], `the first value off zero is 1 mm (${sizes})`);
  assert.ok(sizes.every((size, index) => !index || size >= sizes[index - 1]), `it only grows (${sizes})`);
  assert.ok(sizes.at(-1) >= 1 && sizes.at(-1) <= 3, `a 15 px drag gives a few millimetres, not ~55 (${sizes})`);
  assert.equal(seen.at(-1).b, seen.at(-1).a, 'B follows A');
  await settled(page);
  let state = await panel(page);
  assert.deepEqual([state.title, state.pressed, state.error], ['FILLET', 'fillet', ''], `a fillet the kernel accepts (${state.error})`);
  let round = await draft(page);
  assert.deepEqual([round.kind, round.size, round.size2], ['fillet', sizes.at(-1), undefined]);

  // 2. Back through zero: zero keeps the kind and shows nothing (no error); past it the round is an Equal Distance chamfer of
  //    the same size; forward again a fillet. The panel and the handle follow every step.
  state = await dragTo(page, drag, 1);
  assert.deepEqual([state.a, state.title, state.error], ['0', 'FILLET', ''], 'at zero the kind stays and no error is shown');
  state = await dragTo(page, drag, -5);
  assert.deepEqual([state.title, state.pressed, state.kind, state.a, state.labelA, state.labelB, state.chamferType], ['CHAMFER', 'chamfer', 'chamfer', '1', 'Distance', null, 'equal'],
    `past zero it is a 1 mm Equal Distance chamfer (${JSON.stringify(state)})`);
  assert.ok((await handle(page, 'a')).size === -1, 'the handle is drawn on the chamfer side');
  state = await dragTo(page, drag, -13);
  assert.equal(state.a, '2');
  await settled(page);
  round = await draft(page);
  assert.deepEqual([round.kind, round.size, round.size2], ['chamfer', 2, undefined], 'the chamfer previews');
  assert.equal((await panel(page)).error, '');
  state = await dragTo(page, drag, 14);
  assert.deepEqual([state.title, state.pressed, state.labelA, state.labelB, state.a, state.b], ['FILLET', 'fillet', 'Radius A', 'Radius B', '2', '2'], `forward again a fillet (${JSON.stringify(state)})`);
  await page.mouse.up();
  await settled(page);

  // 3. B on its own, then A back past zero: the sizes differ, so the chamfer is Two Distances with B kept; forward again the
  //    fillet keeps both sizes.
  const gripB = await handle(page, 'b');
  drag = await press(page, gripB);
  state = await dragTo(page, drag, 9);
  assert.deepEqual([state.a, state.b], ['2', '3'], `dragging B leaves A alone (${JSON.stringify(state)})`);
  await page.mouse.up();
  await settled(page);
  gripA = await handle(page, 'a');
  drag = await press(page, gripA);
  state = await dragTo(page, drag, -24);
  assert.deepEqual([state.title, state.chamferType, state.labelA, state.labelB, state.a, state.b], ['CHAMFER', 'two', 'Distance A', 'Distance B', '1', '3'],
    `Two Distances, B kept (${JSON.stringify(state)})`);
  state = await dragTo(page, drag, -1);
  assert.deepEqual([state.title, state.a, state.b], ['FILLET', '2', '3'], `back to the fillet with both sizes (${JSON.stringify(state)})`);
  // Past zero once more: Two Distances again, B still kept.
  state = await dragTo(page, drag, -22);
  assert.deepEqual([state.title, state.a, state.b], ['CHAMFER', '1', '3']);
  await page.mouse.up();
  await settled(page);
  const gripB2 = await handle(page, 'b');
  assert.equal(gripB2.size, -3, 'B is drawn on the chamfer side too');
  drag = await press(page, gripB2);
  state = await dragTo(page, drag, -8);
  assert.deepEqual([state.title, state.chamferType, state.a, state.b], ['CHAMFER', 'two', '1', '4'], `dragging a chamfer's handle outwards makes it larger (${JSON.stringify(state)})`);
  // B itself dragged forward past zero makes the fillet, and back the chamfer (Two Distances, A kept).
  state = await dragTo(page, drag, 32);
  assert.deepEqual([state.title, state.a, state.b], ['FILLET', '1', '1'], `B forward past zero: a fillet, A kept (${JSON.stringify(state)})`);
  state = await dragTo(page, drag, 18);
  assert.deepEqual([state.title, state.a, state.b], ['CHAMFER', '1', '1'], `and back (${JSON.stringify(state)})`);
  await page.mouse.up();
  await settled(page);
  assert.equal((await panel(page)).error, '');

  // 4. OK commits the chamfer the drag made as one feature, one Undo step.
  round = await draft(page);
  assert.equal(round.kind, 'chamfer');
  await page.locator('#round-ok').click();
  await accepted(page, project.count + 1);
  const made = (await features(page)).at(-1);
  assert.deepEqual([made.type, made.kind, made.size, made.size2 ?? made.size], ['round', 'chamfer', round.size, round.size2 ?? round.size]);
  await page.getByRole('button', { name: 'Undo' }).click();
  await accepted(page, project.count);
  await page.getByRole('button', { name: 'Redo' }).click();
  await accepted(page, project.count + 1);
  await page.getByRole('button', { name: 'Undo' }).click();
  await accepted(page, project.count);

  // 5. Esc discards a drag's switch with the rest: the chamfer never reaches the timeline.
  await page.mouse.move(8, 8);
  await clickRim(page);
  gripA = await handle(page, 'a');
  drag = await press(page, gripA);
  state = await dragTo(page, drag, -13);
  assert.equal(state.title, 'CHAMFER');
  await page.mouse.up();
  await settled(page);
  // On the way: Distance and Angle survives a trip into a fillet (A kept, B following it) and back.
  await page.locator('#round-chamfer-type').selectOption('angle');
  await page.getByLabel('Chamfer Angle', { exact: true }).fill('30');
  await settled(page);
  gripA = await handle(page, 'a');
  assert.equal(gripA.size, -2);
  drag = await press(page, gripA);
  state = await dragTo(page, drag, 24);
  assert.deepEqual([state.title, state.labelA, state.a, state.labelB, state.b], ['FILLET', 'Radius A', '1', 'Radius B', '1'], `a fillet keeps A only (${JSON.stringify(state)})`);
  state = await dragTo(page, drag, 6);
  assert.deepEqual([state.title, state.chamferType, state.a, state.b], ['CHAMFER', 'angle', '1', null], `back to Distance and Angle (${JSON.stringify(state)})`);
  assert.equal(await page.getByLabel('Chamfer Angle', { exact: true }).inputValue(), '30', 'with its angle');
  await page.mouse.up();
  await settled(page);
  round = await draft(page);
  assert.deepEqual([round.kind, round.chamferType, round.size, round.angle], ['chamfer', 'angle', 1, 30]);
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => !document.querySelector('#status').dataset.rounding, null, { timeout: 10000 });
  assert.equal((await features(page)).length, project.count, 'nothing was committed');
  await page.keyboard.press('Escape');
}
