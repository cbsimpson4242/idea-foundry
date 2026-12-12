import assert from 'node:assert/strict';
import { applyMove, rotationMatrix, transformVector } from '../src/move-math.js';
import { frameOf, planeFromNormal, planePoint, toPlaneCoordinates } from '../src/frames.js';
import { createProjector } from './projection.js';
import { expectTool, field, pickPlane, pointerTo } from './box-tool-browser.js';

// Move/Copy on several bodies, by real pointer and keyboard input: selection, the gizmo
// (arrows, plane handles, rotation arcs, Set Pivot), typed values, Undo/Redo, and bodies
// placed on the faces of moved bodies at any angle. State is read from data-* hooks on #status.
const status = (page) => page.locator('#status');
const read = async (page, name, fallback = null) => { const text = await status(page).getAttribute(`data-${name}`); return text === null ? fallback : JSON.parse(text); };
const press = (page, key) => page.keyboard.press(key);
const settled = (page) => page.waitForFunction(() => document.querySelector('#status').dataset.state === 'ready');
const close = (actual, expected, tolerance, message) => assert.ok(Math.abs(actual - expected) <= tolerance, `${message}: ${actual} vs ${expected}`);
const closeAll = (actual, expected, tolerance, message) => expected.forEach((value, index) => close(actual[index], value, tolerance, `${message}[${index}]`));
const features = (page) => read(page, 'features', []);
const accepted = (page, count) => page.waitForFunction((expected) => {
  const s = document.querySelector('#status');
  return s.dataset.state === 'ready' && s.dataset.editing === 'false' && !s.dataset.moving && s.dataset.tool === 'idle' && JSON.parse(s.dataset.features || '[]').length === expected;
}, count, { timeout: 10000 });
const createBox = (page) => page.getByRole('button', { name: 'Create Box', exact: true });
const moveButton = (page) => page.getByRole('button', { name: 'Move/Copy', exact: true });
const centreOf = ({ min, max }) => min.map((value, axis) => (value + max[axis]) / 2);

// Waits until a body's displayed bounds match (preview or accepted), within tolerance.
const bodyNear = (page, id, expected, tolerance = 1e-3) => page.waitForFunction(([body, want, tol]) => {
  const raw = document.querySelector('#status').dataset.bodyBounds;
  const bounds = raw && JSON.parse(raw)[body];
  return Boolean(bounds) && [...bounds.min, ...bounds.max].every((value, index) => Math.abs(value - want[index]) <= tol);
}, [id, [...expected.min, ...expected.max], tolerance], { timeout: 10000 });
const boundsOf = async (page, id) => (await read(page, 'body-bounds'))[id];
const shifted = (bounds, by) => ({ min: bounds.min.map((value, axis) => value + by[axis]), max: bounds.max.map((value, axis) => value + by[axis]) });
const cornersOf = ({ min, max }) => [0, 1].flatMap((x) => [0, 1].flatMap((y) => [0, 1].map((z) => [x ? max[0] : min[0], y ? max[1] : min[1], z ? max[2] : min[2]])));
const boundsOfPoints = (points) => ({ min: [0, 1, 2].map((axis) => Math.min(...points.map((p) => p[axis]))), max: [0, 1, 2].map((axis) => Math.max(...points.map((p) => p[axis]))) });
const moved = (move, bounds) => boundsOfPoints(cornersOf(bounds).map((corner) => applyMove(move, corner)));

// Real-pointer drags on the gizmo.
async function handleAt(page, id, part, at) {
  return page.evaluate(([handle, selector, index]) => {
    const element = document.querySelector(`#gizmo [data-handle="${handle}"] ${selector}`);
    const owner = (x, y) => document.elementFromPoint(x, y)?.closest('[data-handle]')?.dataset.handle;
    if (index === undefined) {
      const rect = element.getBoundingClientRect();
      const x = rect.x + rect.width / 2; const y = rect.y + rect.height / 2;
      return { x, y, owner: owner(x, y) };
    }
    const origin = document.querySelector('#gizmo').getBoundingClientRect();
    // A ring's hit path is the parts of it that take the pointer (one or more runs): a point of its longest run.
    const runs = element.getAttribute('d').split('M').filter(Boolean).map((run) => run.split('L').map((pair) => pair.split(',').map(Number)));
    const list = runs.reduce((best, run) => (run.length > best.length ? run : best), []);
    const [x, y] = list[Math.min(index, list.length - 2)];
    return { x: origin.x + x, y: origin.y + y, owner: owner(origin.x + x, origin.y + y) };
  }, [id, part, at]);
}
const shaftDirection = (page, id) => page.evaluate((handle) => {
  const line = document.querySelector(`#gizmo [data-handle="${handle}"] .gz-line`);
  const [x1, y1, x2, y2] = ['x1', 'y1', 'x2', 'y2'].map((name) => Number(line.getAttribute(name)));
  const length = Math.hypot(x2 - x1, y2 - y1);
  return { x: (x2 - x1) / length, y: (y2 - y1) / length };
}, id);
async function drag(page, from, to, steps = 10) {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps });
  await page.mouse.up();
  await settled(page);
}
// `free` holds Alt so the points are not snapped to the grid (the grid step depends on the zoom).
async function sketchOn(page, plane, a, b, { free = false } = {}) {
  if (free) await page.keyboard.down('Alt');
  try { await sketchPoints(page, plane, a, b); } finally { if (free) await page.keyboard.up('Alt'); }
}
async function sketchPoints(page, plane, a, b) {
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
const hovering = (page, expected) => page.waitForFunction((value) => document.querySelector('#viewport').dataset.hover === value, expected, { timeout: 5000 });
async function chooseFace(page, point, hover, chip) {
  const at = (await createProjector(page))(point);
  await page.mouse.move(at.x - 3, at.y - 3);
  await page.mouse.move(at.x, at.y);
  await hovering(page, hover);
  await page.mouse.click(at.x, at.y);
  await expectTool(page, 'corner');
  assert.equal(await page.locator('#placement-chip').innerText(), chip);
}
const clickWorld = async (page, point, { modifiers = [] } = {}) => {
  const at = (await createProjector(page))(point);
  await page.mouse.move(at.x, at.y);
  for (const key of modifiers) await page.keyboard.down(key);
  try { await page.mouse.click(at.x, at.y); } finally { for (const key of modifiers) await page.keyboard.up(key); }
};
const selectedIds = (page) => read(page, 'selected', []);

export async function exerciseMoveTool(page) {
  const panel = page.locator('#move-panel');
  const heading = page.getByRole('heading', { name: 'Idea Foundry 3.0', exact: true });

  // 0. Two bodies on the origin plane, made with the real Box command.
  await createBox(page).click();
  await pickPlane(page, 'XY');
  await sketchOn(page, 'XY', [0, 0], [30, 20]);
  await press(page, 'Enter');
  await accepted(page, 1);
  await createBox(page).click();
  await pickPlane(page, 'XY');
  await sketchOn(page, 'XY', [40, 0], [60, 20]);
  await press(page, 'Enter');
  await accepted(page, 2);
  await page.getByRole('button', { name: 'Fit view' }).click();
  await page.mouse.move(8, 8);
  const A0 = await boundsOf(page, 'f1');
  const B0 = await boundsOf(page, 'f2');
  assert.deepEqual([A0.min, A0.max], [[0, 0, 0], [30, 20, 25]]);
  assert.deepEqual([B0.min, B0.max], [[40, 0, 0], [60, 20, 25]]);
  const aTop = [15, 10, 25];
  const bTop = [50, 10, 25];

  // 1. Selecting bodies outside the command: Browser rows (a canvas click selects faces here).
  assert.equal(await moveButton(page).isEnabled(), true, 'Move is available once bodies exist');
  assert.deepEqual(await selectedIds(page), []);
  await page.locator('.body-row').nth(0).click();
  assert.deepEqual(await selectedIds(page), ['f1']);
  assert.equal(await page.locator('.body-row[aria-selected="true"]').count(), 1);
  await page.locator('.body-row').nth(1).click();
  assert.deepEqual(await selectedIds(page), ['f2'], 'a plain click replaces the selection');
  await page.locator('.body-row').nth(0).click({ modifiers: ['Control'] });
  assert.deepEqual(await selectedIds(page), ['f2', 'f1'], 'Ctrl-click adds');
  await page.locator('.body-row').nth(0).click({ modifiers: ['Shift'] });
  assert.deepEqual(await selectedIds(page), ['f2'], 'Shift-click toggles it off again');
  await press(page, 'Escape');
  assert.deepEqual(await selectedIds(page), [], 'Escape clears');
  await clickWorld(page, aTop);
  assert.deepEqual(await selectedIds(page), [], 'a canvas click selects a face, not a body');
  assert.match(await page.locator('#viewport').getAttribute('data-selection'), /Body1/);
  await page.locator('.body-row').nth(0).click();
  await page.locator('.body-row').nth(1).click({ modifiers: ['Control'] });
  assert.deepEqual(await selectedIds(page), ['f1', 'f2']);
  assert.equal(await page.locator('.body-row[aria-selected="true"]').count(), 2);
  assert.equal(await page.locator('#viewport').getAttribute('data-selection'), '[]', 'starting a body selection leaves the face selection');

  // 2. One Move for both bodies: pivot at the centre of the selection, typed values preview exactly.
  await heading.click();
  await press(page, 'm');
  await panel.waitFor({ state: 'visible' });
  assert.equal(await page.locator('#move-selection').innerText(), '2 selected');
  await page.locator('#gizmo').waitFor({ state: 'visible' });
  assert.equal(await status(page).getAttribute('data-moving'), 'true');
  const group = { min: [0, 0, 0], max: [60, 20, 25] };
  const pivot = centreOf(group);
  assert.deepEqual((await read(page, 'move-draft')).pivot, pivot, 'the pivot starts at the centre of the whole selection');
  assert.equal(await page.locator('#undo').isDisabled(), true, 'history is locked during the command');
  await field(page, 'X Distance').fill('10');
  await bodyNear(page, 'f1', shifted(A0, [10, 0, 0]));
  await bodyNear(page, 'f2', shifted(B0, [10, 0, 0]));
  await field(page, 'Z Angle').fill('90');
  const turned = { t: [10, 0, 0], r: [0, 0, 90], pivot };
  await bodyNear(page, 'f1', moved(turned, A0));
  await bodyNear(page, 'f2', moved(turned, B0));
  assert.equal((await features(page)).length, 2, 'nothing is accepted before OK');
  await page.screenshot({ path: '.cache/move-two-bodies.png' });
  await heading.click();
  await press(page, 'Enter');
  await panel.waitFor({ state: 'hidden' });
  await accepted(page, 3);
  let list = await features(page);
  assert.deepEqual({ ...list[2], id: undefined }, { id: undefined, type: 'move', bodies: ['f1', 'f2'], ...turned });
  assert.equal(await page.locator('.timeline-feature').nth(2).innerText(), 'Move · 2 bodies · 10, 0, 0 mm · 0, 0, 90°');
  await bodyNear(page, 'f1', moved(turned, A0));
  await page.locator('#undo').click();
  await accepted(page, 2);
  await bodyNear(page, 'f1', A0);
  await bodyNear(page, 'f2', B0);
  await page.locator('#redo').click();
  await accepted(page, 3);
  await bodyNear(page, 'f2', moved(turned, B0));
  await page.locator('#undo').click();
  await accepted(page, 2);

  // 3. Selecting inside the command: toggling, locking and clearing; only the chosen body moves.
  await press(page, 'Escape');
  assert.deepEqual(await selectedIds(page), []);
  await press(page, 'm');
  await panel.waitFor({ state: 'visible' });
  assert.equal(await page.locator('#gizmo').isVisible(), false, 'no gizmo before a body is selected');
  assert.match(await status(page).innerText(), /Select bodies to move/);
  await clickWorld(page, aTop);
  await page.locator('#gizmo').waitFor({ state: 'visible' });
  assert.equal(await page.locator('#move-selection').innerText(), '1 selected');
  await clickWorld(page, bTop);
  assert.equal(await page.locator('#move-selection').innerText(), '2 selected', 'inside the command a click adds');
  await clickWorld(page, bTop);
  assert.equal(await page.locator('#move-selection').innerText(), '1 selected', 'and a second click removes');
  assert.deepEqual((await read(page, 'move-draft')).bodies, ['f1']);
  await page.locator('#move-selection-clear').click();
  assert.equal(await page.locator('#gizmo').isVisible(), false, 'clearing the selection hides the gizmo');
  await clickWorld(page, aTop);
  await page.locator('#gizmo').waitFor({ state: 'visible' });
  assert.deepEqual((await read(page, 'move-draft')).bodies, ['f1']);
  assert.deepEqual((await read(page, 'move-draft')).pivot, centreOf(A0), 'the pivot follows the selection');
  // Drag the X arrow with the mouse: only f1 moves, along X, snapped to the grid.
  const arrow = await handleAt(page, 'axis-0', '.gz-hit');
  assert.equal(arrow.owner, 'axis-0');
  const direction = await shaftDirection(page, 'axis-0');
  await drag(page, arrow, { x: arrow.x + direction.x * 70, y: arrow.y + direction.y * 70 });
  let draft = await read(page, 'move-draft');
  assert.ok(draft.t[0] > 1 && draft.t[1] === 0 && draft.t[2] === 0, `the X arrow moved along +X (${draft.t})`);
  assert.equal(draft.t[0] % 0.5, 0, 'grid snapping');
  await bodyNear(page, 'f1', shifted(A0, draft.t));
  await bodyNear(page, 'f2', B0);
  // Plane handle: within the XY plane only.
  const plane = await handleAt(page, 'plane-2', '.gz-fill');
  assert.equal(plane.owner, 'plane-2');
  await drag(page, plane, { x: plane.x + 40, y: plane.y + 10 });
  const afterPlane = await read(page, 'move-draft');
  assert.equal(afterPlane.t[2], 0);
  assert.ok(afterPlane.t[0] !== draft.t[0] || afterPlane.t[1] !== draft.t[1]);
  // Rotation arc about Z snaps to 5° and leaves the gizmo centre alone.
  const from = await handleAt(page, 'rotate-2', '.gz-hit', 1);
  const to = await handleAt(page, 'rotate-2', '.gz-hit', 8);
  assert.equal(from.owner, 'rotate-2');
  await drag(page, from, to, 14);
  const afterRotate = await read(page, 'move-draft');
  assert.ok(afterRotate.r[2] > 0 && afterRotate.r[2] % 5 === 0 && afterRotate.r[0] === 0 && afterRotate.r[1] === 0, `Z rotation snaps (${afterRotate.r})`);
  assert.deepEqual(afterRotate.t, afterPlane.t);
  await bodyNear(page, 'f1', moved(afterRotate, A0));
  await bodyNear(page, 'f2', B0);
  await press(page, 'Escape');
  await panel.waitFor({ state: 'hidden' });
  await bodyNear(page, 'f1', A0);
  assert.equal((await features(page)).length, 2, 'Escape discards the whole session');

  // 4. Set Pivot relocates the rotation centre without moving anything.
  await press(page, 'm');
  await page.locator('#gizmo').waitFor({ state: 'visible' });
  await clickWorld(page, bTop);
  assert.deepEqual((await read(page, 'move-draft')).bodies, ['f1', 'f2']);
  await page.locator('#move-pivot').click();
  assert.equal(await page.locator('#gizmo[data-mode="pivot"]').count(), 1);
  assert.equal(await page.locator('#gizmo [data-handle="rotate-2"]').isVisible(), false);
  const pivotArrow = await handleAt(page, 'axis-0', '.gz-hit');
  const pivotDirection = await shaftDirection(page, 'axis-0');
  await drag(page, pivotArrow, { x: pivotArrow.x + pivotDirection.x * 60, y: pivotArrow.y + pivotDirection.y * 60 });
  draft = await read(page, 'move-draft');
  assert.ok(draft.pivot[0] > pivot[0] + 1, 'the pivot moved');
  assert.deepEqual(draft.t, [0, 0, 0]);
  await bodyNear(page, 'f1', A0); await bodyNear(page, 'f2', B0);
  await page.locator('#move-pivot').click();
  await field(page, 'Z Angle').fill('90');
  const about = { t: [0, 0, 0], r: [0, 0, 90], pivot: draft.pivot };
  await bodyNear(page, 'f1', moved(about, A0));
  await bodyNear(page, 'f2', moved(about, B0));
  // Move types filter the panel and the gizmo.
  await page.getByRole('button', { name: 'Translate', exact: true }).click();
  assert.equal(await field(page, 'Z Angle').isVisible(), false);
  assert.equal(await page.locator('#gizmo [data-handle="rotate-0"]').isVisible(), false);
  await page.getByRole('button', { name: 'Rotate', exact: true }).click();
  assert.equal(await field(page, 'X Distance').isVisible(), false);
  assert.equal(await page.locator('#gizmo [data-handle="axis-1"]').isVisible(), false);
  assert.equal(await page.getByRole('button', { name: 'Point to Point', exact: true }).isDisabled(), false, 'Point to Point is available (move-appearance-browser.js covers it)');
  await page.getByRole('button', { name: 'Free Move', exact: true }).click();
  // Invalid text is refused without leaving the session.
  await field(page, 'X Distance').fill('');
  await page.waitForSelector('#status[data-state="error"]');
  await heading.click();
  await press(page, 'Enter');
  assert.equal(await status(page).getAttribute('data-moving'), 'true');
  await press(page, 'Escape');
  await panel.waitFor({ state: 'hidden' });
  await bodyNear(page, 'f1', A0);

  // 5. Move B up 10 mm, then place a new body on its top face (now at z = 35).
  await press(page, 'Escape');
  await page.locator('.body-row').nth(1).click();
  await press(page, 'm');
  await page.locator('#gizmo').waitFor({ state: 'visible' });
  assert.deepEqual((await read(page, 'move-draft')).bodies, ['f2']);
  await field(page, 'Z Distance').fill('10');
  await bodyNear(page, 'f2', shifted(B0, [0, 0, 10]));
  await press(page, 'Enter');
  await accepted(page, 3);
  await page.mouse.move(8, 8);
  await createBox(page).click();
  await expectTool(page, 'plane');
  await chooseFace(page, [50, 10, 35], 'face +z', 'Face');
  await sketchOn(page, { axis: 'z', sign: 1, offset: 35 }, [45, 5], [55, 15], { free: true });
  await press(page, 'Enter');
  await accepted(page, 4);
  list = await features(page);
  assert.deepEqual(list[3].placement, { frame: { axis: 'z', sign: 1, offset: 35 }, name: { faces: ['f2:+n'], body: 'f2' } }, 'a moved body\'s face is a placement plane with the face\'s name');
  const stackedBounds = await boundsOf(page, list[3].id);
  close(stackedBounds.min[2], 35, 1e-6, 'the new body stands on the moved face');
  close(stackedBounds.max[2], 60, 1e-6, 'default 25 mm height');
  const originalA = await boundsOf(page, 'f1');
  closeAll([...originalA.min, ...originalA.max], [...A0.min, ...A0.max], 1e-6, 'unmoved body untouched');

  // 6. Lean A about Y by 30°: its faces tilt, and new bodies can be created on a tilted face.
  await press(page, 'Escape');
  await page.locator('.body-row').nth(0).click();
  assert.deepEqual(await selectedIds(page), ['f1']);
  await press(page, 'm');
  await page.locator('#gizmo').waitFor({ state: 'visible' });
  await field(page, 'Y Angle').fill('30');
  const lean = { t: [0, 0, 0], r: [0, 30, 0], pivot: (await read(page, 'move-draft')).pivot };
  await bodyNear(page, 'f1', moved(lean, A0));
  await press(page, 'Enter');
  await accepted(page, 5);
  await page.mouse.move(8, 8);
  const normal = transformVector(rotationMatrix([0, 30, 0]), [0, 0, 1]);
  const topCentre = applyMove(lean, aTop);
  const tilted = planeFromNormal(normal, topCentre);
  assert.equal(tilted.axis, undefined, 'a free plane');
  // Idle face selection must distinguish the different tilted planes of one body.
  await clickWorld(page, topCentre);
  assert.match(await status(page).innerText(), /1 face selected · Flat face/);
  await clickWorld(page, applyMove(lean, [30, 10, 12.5]), { modifiers: ['Control'] });
  assert.equal(JSON.parse(await page.locator('#viewport').getAttribute('data-selection')).length, 2);
  await clickWorld(page, topCentre);
  await createBox(page).click();
  await expectTool(page, 'corner');
  assert.equal(await page.locator('#placement-chip').innerText(), 'Face');
  const [centreU, centreV] = toPlaneCoordinates(tilted, topCentre);
  await sketchOn(page, tilted, [centreU - 3, centreV - 3], [centreU + 3, centreV + 3], { free: true });
  close(Number(await field(page, 'Length').inputValue()), 6, 1e-3, 'length');
  close(Number(await field(page, 'Width').inputValue()), 6, 1e-3, 'width');
  await press(page, 'Enter');
  await accepted(page, 6);
  list = await features(page);
  assert.equal(list[5].placement.frame.right.length, 3, 'a tilted face is stored as a free plane');
  assert.equal(list[5].operation, 'new');
  const tiltedBody = await boundsOf(page, list[5].id);
  const expectedBody = boundsOfPoints([0, 6].flatMap((du) => [0, 6].flatMap((dv) => [0, 25].map((h) => planePoint(tilted, centreU - 3 + du, centreV - 3 + dv, h)))));
  closeAll([...tiltedBody.min, ...tiltedBody.max], [...expectedBody.min, ...expectedBody.max], 2e-2, 'the new body is built on the tilted face');
  assert.equal(await status(page).getAttribute('data-bodies'), '4');
  await page.screenshot({ path: '.cache/move-tilted-face.png' });
  // A body can be Joined to a tilted face too.
  await page.mouse.move(8, 8);
  await createBox(page).click();
  // Towards the camera, so the 25 mm body already on the face does not hide the spot.
  await chooseFace(page, planePoint(tilted, centreU - 6, centreV - 6, 0), 'face free', 'Face');
  await sketchOn(page, tilted, [centreU - 8, centreV - 8], [centreU - 4, centreV - 4], { free: true });
  await page.locator('#panel-operation').selectOption('join');
  await settled(page);
  await press(page, 'Enter');
  await accepted(page, 7);
  assert.equal(await status(page).getAttribute('data-bodies'), '4', 'Join merged into the leaning body instead of making a new one');

  // 7. Timeline: a Move can be re-edited from the tile (double-click), also when later Moves touch its bodies.
  await page.locator('.body-row').nth(1).click();
  await press(page, 'm');
  await page.locator('#gizmo').waitFor({ state: 'visible' });
  assert.deepEqual((await read(page, 'move-draft')).bodies, ['f2']);
  await field(page, 'X Distance').fill('5');
  await press(page, 'Enter');
  await accepted(page, 8);
  assert.equal(await page.locator('.timeline-feature').nth(2).isEnabled(), true, 'an earlier Move whose body was moved again can still be edited');
  assert.equal(await page.locator('.timeline-feature').nth(4).isEnabled(), true);
  assert.equal(await page.locator('.timeline-feature').nth(7).isEnabled(), true);
  const leanedF1 = await boundsOf(page, 'f1');
  await page.locator('.timeline-feature').nth(4).dblclick();
  await panel.waitFor({ state: 'visible' });
  assert.equal(await field(page, 'Y Angle').inputValue(), '30');
  assert.equal(await page.locator('#move-selection').innerText(), '1 selected');
  assert.equal(await page.locator('#move-selection-clear').isVisible(), false, 'an existing Move keeps its bodies');
  await clickWorld(page, bTop, { modifiers: ['Control'] });
  assert.deepEqual((await read(page, 'move-draft')).bodies, ['f1'], 'selection is locked while editing');
  await field(page, 'Y Angle').fill('0');
  await page.waitForFunction((was) => JSON.stringify(JSON.parse(document.querySelector('#status').dataset.bodyBounds).f1) !== JSON.stringify(was), leanedF1, { timeout: 10000 });
  await press(page, 'Escape');
  await panel.waitFor({ state: 'hidden' });
  await bodyNear(page, 'f1', leanedF1);

  // 7b. An earlier Move whose body later Moves touch again is editable from the panel alone: the
  // gizmo would sit where the body was at that step, so it stays hidden, and OK rebuilds what follows.
  await page.locator('.timeline-feature').nth(2).dblclick();
  await panel.waitFor({ state: 'visible' });
  assert.equal(await page.locator('#gizmo').isVisible(), false, 'no gizmo at the body\'s historical position');
  assert.match(await status(page).textContent(), /later steps move this body/);
  assert.equal(await field(page, 'Z Distance').inputValue(), '10');
  await field(page, 'Z Distance').fill('12');
  await page.waitForFunction(() => Boolean(document.querySelector('#status').dataset.previewFeature));
  assert.equal((await read(page, 'move-draft')).t[2], 12);
  await press(page, 'Escape');
  await panel.waitFor({ state: 'hidden' });
  await accepted(page, 8);
  await page.locator('#undo').click();
  await accepted(page, 7);

  // 8. Editing an earlier primitive replays every Move; its on-canvas handles give way to the panel.
  await page.locator('.timeline-feature').nth(0).dblclick();
  await page.waitForSelector('#box-panel:not([hidden])');
  assert.equal(await page.locator('#dimensions').isVisible(), false, 'no box-frame handles for a feature that a Move comes after');
  await field(page, 'Width').fill('10');
  await page.waitForFunction(() => Boolean(document.querySelector('#status').dataset.previewVolume));
  await press(page, 'Escape');
  await accepted(page, 7);
  await bodyNear(page, 'f1', leanedF1);

  // 9. Undo walks everything back, one feature at a time.
  for (let count = 7; count > 0; count--) { await page.locator('#undo').click(); await accepted(page, count - 1); }
  assert.equal(await status(page).getAttribute('data-bodies'), null);
}
