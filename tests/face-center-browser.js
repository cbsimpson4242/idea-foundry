import assert from 'node:assert/strict';
import { expectTool, field, pointerTo, previewVolume } from './box-tool-browser.js';
import { createProjector } from './projection.js';
import { originPlane } from './origin-pick.js';

// Face-centre placement by real pointer input. A small cylinder or box is placed on the flat
// top cap of a larger cylinder whose centre is deliberately OFF the grid (33.3, 21.7), so only
// a true centre snap can produce those exact numbers. Read-only hooks: the viewport's
// `data-support-center` ({ world, uv, aligned, phase } while a face is the support) and
// `#support-center` (the marker element), plus the usual data-preview-feature / data-features.
const status = (page) => page.locator('#status');
const read = async (page, name) => JSON.parse(await status(page).getAttribute(`data-${name}`));
const centreState = async (page) => JSON.parse((await page.locator('#viewport').getAttribute('data-support-center')) || 'null');
const marker = (page) => page.locator('#support-center');
const press = (page, key) => page.keyboard.press(key);
const features = async (page) => JSON.parse(await status(page).getAttribute('data-features') || '[]');
const previewOf = (page) => read(page, 'preview-feature');
const createCylinder = (page) => page.getByRole('button', { name: 'Create Cylinder', exact: true });
const createBox = (page) => page.getByRole('button', { name: 'Create Box', exact: true });
const close = (actual, expected, tolerance, message) => assert.ok(Math.abs(actual - expected) <= tolerance, `${message}: ${actual} vs ${expected}`);
const positionOf = (page) => Promise.all(['Position X', 'Position Y', 'Position Z'].map(async (name) => Number(await field(page, name).inputValue())));
const accepted = (page, count) => page.waitForFunction((expected) => {
  const s = document.querySelector('#status');
  return s.dataset.state === 'ready' && s.dataset.editing === 'false' && s.dataset.tool === 'idle' && JSON.parse(s.dataset.features || '[]').length === expected;
}, count, { timeout: 10000 });
const settled = (page) => page.waitForFunction(() => {
  const s = document.querySelector('#status');
  return s.dataset.state === 'ready' && s.dataset.editing === 'true';
}, undefined, { timeout: 10000 });
const aligned = (page, expected) => page.waitForFunction((value) => {
  const raw = document.querySelector('#viewport').dataset.supportCenter;
  const marked = document.querySelector('#support-center');
  return raw && JSON.parse(raw).aligned === value && marked && marked.dataset.aligned === String(value) && !marked.hidden;
}, expected, { timeout: 5000 });

async function chooseCap(page, world, hover = 'face +z') {
  const project = await createProjector(page);
  const at = project(world);
  await page.mouse.move(at.x - 3, at.y - 3);
  await page.mouse.move(at.x, at.y);
  await page.waitForFunction((value) => document.querySelector('#viewport').dataset.hover === value, hover, { timeout: 5000 });
  await page.mouse.click(at.x, at.y);
  await expectTool(page, 'corner');
}
async function handleGeometry(page, id) {
  return page.evaluate((handle) => {
    const group = document.querySelector(`#gizmo [data-handle="${handle}"]`);
    const rect = group.querySelector('.gz-shape').getBoundingClientRect();
    const x = rect.x + rect.width / 2;
    const y = rect.y + rect.height / 2;
    const [x1, y1, x2, y2] = ['x1', 'y1', 'x2', 'y2'].map((name) => Number(group.querySelector('.gz-line').getAttribute(name)));
    const length = Math.hypot(x2 - x1, y2 - y1);
    return { x, y, dx: (x2 - x1) / length, dy: (y2 - y1) / length };
  }, id);
}
async function dragBy(page, from, delta) {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x, from.y);
  await page.mouse.move(from.x + delta.x / 2, from.y + delta.y / 2, { steps: 5 });
  await page.mouse.move(from.x + delta.x, from.y + delta.y, { steps: 5 });
}

export async function exerciseFaceCenterPlacement(page) {
  // 1. A large cylinder whose centre is off the grid: typed Position gives exact numbers.
  await createCylinder(page).click();
  await expectTool(page, 'plane');
  const origin = await pointerTo(page, 'XY', [27, 27]);
  await page.mouse.move(origin.x, origin.y);
  await page.mouse.click(origin.x, origin.y);
  await expectTool(page, 'corner');
  assert.equal(await centreState(page), null, 'an origin plane has no face centre to mark');
  assert.equal(await marker(page).isHidden(), true);
  const first = await pointerTo(page, 'XY', [0, 0]);
  await page.mouse.move(first.x, first.y);
  await page.mouse.click(first.x, first.y);
  await expectTool(page, 'size');
  const rim = await pointerTo(page, 'XY', [25, 0]);
  await page.mouse.move((first.x + rim.x) / 2, (first.y + rim.y) / 2);
  await page.mouse.move(rim.x, rim.y, { steps: 3 });
  await page.mouse.click(rim.x, rim.y);
  await expectTool(page, 'edit');
  await page.mouse.move(8, 8);
  await field(page, 'Position X').fill('33.3');
  await field(page, 'Position Y').fill('21.7');
  await page.waitForFunction(() => { const p = JSON.parse(document.querySelector('#status').dataset.previewFeature || 'null'); return p?.u === 33.3 && p?.v === 21.7; });
  await settled(page);
  await press(page, 'Enter');
  await accepted(page, 1);
  const big = (await features(page))[0];
  assert.deepEqual([big.type, big.u, big.v, big.diameter, big.height], ['cylinder', 33.3, 21.7, 50, 25]);
  const cap = [33.3, 21.7, 25];
  await page.getByRole('button', { name: 'Fit view', exact: true }).click();

  // 2. Choosing the cap shows a distinct centre marker exactly at the cap centre.
  await createCylinder(page).click();
  await chooseCap(page, [cap[0] + 15, cap[1], cap[2]]);
  let state = await centreState(page);
  assert.equal(state.phase, 'corner');
  assert.equal(state.aligned, false, 'the pointer is far from the centre');
  state.world.forEach((value, axis) => close(value, cap[axis], 1e-3, 'marker world position is the cap centre'));
  close(state.uv[0], 33.3, 1e-3, 'u'); close(state.uv[1], 21.7, 1e-3, 'v');
  await page.waitForFunction(() => !document.querySelector('#support-center').hidden);
  const project = await createProjector(page);
  const centreScreen = project(cap);
  const box = await marker(page).boundingBox();
  close(box.x + box.width / 2, centreScreen.x, 2, 'marker x');
  close(box.y + box.height / 2, centreScreen.y, 2, 'marker y');
  assert.equal(await page.locator('#gizmo').isVisible(), false, 'the Move gizmo (the primitive anchor) is a different thing and not shown yet');

  // 3. Hover feedback: aligned near the centre, free elsewhere, and Alt keeps placement free.
  await page.mouse.move(centreScreen.x + 40, centreScreen.y + 10);
  await aligned(page, false);
  await page.mouse.move(centreScreen.x + 4, centreScreen.y - 3, { steps: 4 });
  await aligned(page, true);
  assert.equal(await marker(page).locator('.sc-label').innerText(), 'Centered');
  await page.mouse.move(centreScreen.x + 40, centreScreen.y + 10, { steps: 4 });
  await aligned(page, false);
  await page.keyboard.down('Alt');
  await page.mouse.move(centreScreen.x + 3, centreScreen.y - 2, { steps: 3 });
  await aligned(page, false);
  await page.keyboard.up('Alt');

  // 4. A click near the centre places the anchor exactly on it (a cylinder's anchor is its centre).
  await page.mouse.move(centreScreen.x + 4, centreScreen.y - 3, { steps: 3 });
  await aligned(page, true);
  await page.mouse.click(centreScreen.x + 4, centreScreen.y - 3);
  await expectTool(page, 'size');
  state = await centreState(page);
  assert.equal(state.phase, 'size');
  assert.equal(state.aligned, true, 'the anchor sits on the face centre');
  const edge = project([cap[0] + 5, cap[1], cap[2]]);
  await page.mouse.move((centreScreen.x + edge.x) / 2, (centreScreen.y + edge.y) / 2);
  await page.mouse.move(edge.x, edge.y, { steps: 3 });
  await page.mouse.click(edge.x, edge.y);
  await expectTool(page, 'edit');
  await page.mouse.move(8, 8);
  await settled(page);
  let preview = await previewOf(page);
  assert.deepEqual([preview.u, preview.v], [33.3, 21.7], 'exact centre, not a grid point');
  assert.deepEqual(await positionOf(page), [33.3, 21.7, 25]);
  await aligned(page, true);
  assert.equal(await page.locator('#gizmo').isVisible(), true, 'the Move gizmo now shows the primitive anchor');
  await page.screenshot({ path: '.cache/face-center-aligned.png' });

  // 5. Translation drag: leave the centre, then return near it and snap exactly.
  await page.waitForFunction(() => document.querySelector('#gizmo [data-handle="axis-0"] .gz-line'));
  const away = await handleGeometry(page, 'axis-0');
  await dragBy(page, away, { x: away.dx * 90, y: away.dy * 90 });
  await page.mouse.up();
  await settled(page);
  await aligned(page, false);
  const [movedX, movedY] = await positionOf(page);
  assert.ok(movedX > 33.3 + 1, `dragged away along +X (${movedX})`);
  assert.equal(movedY, 21.7);
  const back = await handleGeometry(page, 'axis-0');
  const nowScreen = project([movedX, movedY, 25]);
  // Drop the handle so the footprint ends 3 px (at the footprint) short of the centre. The pointer is on the arrow, well along the
  // X axis from the footprint, where perspective makes a millimetre a different number of pixels: aim at the axis point under the
  // grip moved by the wanted distance, not at the footprint's own screen displacement (which can be a millimetre out, more than a
  // zoom-adaptive step can absorb).
  const pxPerMm = Math.hypot(project([movedX + 1, movedY, 25]).x - nowScreen.x, project([movedX + 1, movedY, 25]).y - nowScreen.y);
  let gripX = movedX;
  for (let reach = 1; reach < 2000; reach *= 1.05) {
    const best = Math.abs(project([gripX, movedY, 25]).x - back.x) + Math.abs(project([gripX, movedY, 25]).y - back.y);
    const ahead = project([movedX + reach, movedY, 25]);
    if (Math.abs(ahead.x - back.x) + Math.abs(ahead.y - back.y) < best) gripX = movedX + reach;
  }
  const gripTo = project([gripX + (33.3 - movedX) + 3 / pxPerMm, movedY, 25]);
  const toCentre = { x: gripTo.x - back.x, y: gripTo.y - back.y };
  await dragBy(page, back, toCentre);
  await aligned(page, true); // aligned while the button is still down: live feedback
  await page.mouse.up();
  await settled(page);
  preview = await previewOf(page);
  assert.deepEqual([preview.u, preview.v], [33.3, 21.7], 'snapped exactly onto the centre');
  assert.deepEqual(await positionOf(page), [33.3, 21.7, 25]);
  assert.equal(await status(page).getAttribute('data-tool'), 'edit', 'the session stays open after a drag');
  assert.equal((await features(page)).length, 1, 'nothing committed by dragging');

  // Alt bypasses center snapping on a real near-center gizmo drag, not only the grid.
  const freeArrow = await handleGeometry(page, 'axis-0');
  await page.keyboard.down('Alt');
  await dragBy(page, freeArrow, { x: freeArrow.dx * 5, y: freeArrow.dy * 5 });
  await page.mouse.up();
  await page.keyboard.up('Alt');
  await settled(page);
  await aligned(page, false);
  assert.notEqual((await positionOf(page))[0], 33.3, 'Alt keeps a near-center drag free');
  await field(page, 'Position X').fill('33.3');
  await aligned(page, true);

  // 6. Lifting along Z while aligned does not disturb the alignment; typed values stay exact.
  const upArrow = await handleGeometry(page, 'axis-2');
  await dragBy(page, upArrow, { x: upArrow.dx * 40, y: upArrow.dy * 40 });
  await page.mouse.up();
  await settled(page);
  const [liftX, liftY, liftZ] = await positionOf(page);
  assert.deepEqual([liftX, liftY], [33.3, 21.7], 'a Z drag never moves the primitive sideways');
  assert.ok(liftZ > 25);
  await field(page, 'Position Z').fill('25');
  await field(page, 'Position X').fill('34');
  await aligned(page, false);
  await field(page, 'Position X').fill('33.3');
  await aligned(page, true);
  assert.deepEqual(await positionOf(page), [33.3, 21.7, 25]);

  // 7. Enter commits one Undo step on the face with the exact centre; Undo removes only it.
  await press(page, 'Enter');
  await accepted(page, 2);
  const small = (await features(page))[1];
  assert.deepEqual([small.type, small.u, small.v, small.lift], ['cylinder', 33.3, 21.7, undefined]);
  assert.deepEqual(small.placement, { face: { feature: big.id, normal: '+z' } });
  assert.equal(await marker(page).isHidden(), true, 'the marker is gone once the command ends');
  assert.equal(await centreState(page), null);
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await page.waitForFunction((count) => JSON.parse(document.querySelector('#status').dataset.features || '[]').length === count, 1);

  // 8. A Box: the first click snaps its corner onto the centre, but its footprint centre (what
  //    the gizmo moves) is a different point until the box itself is centred.
  await createBox(page).click();
  await chooseCap(page, [cap[0] + 15, cap[1] + 5, cap[2]]);
  const cornerAt = project(cap);
  await page.mouse.move(cornerAt.x - 3, cornerAt.y + 3, { steps: 3 });
  await aligned(page, true);
  await page.mouse.click(cornerAt.x - 3, cornerAt.y + 3);
  await expectTool(page, 'size');
  assert.equal((await centreState(page)).aligned, true, 'the box corner anchor is on the face centre');
  const second = project([cap[0] + 10, cap[1] + 5, cap[2]]);
  await page.mouse.move((cornerAt.x + second.x) / 2, (cornerAt.y + second.y) / 2);
  await page.mouse.move(second.x, second.y, { steps: 3 });
  await page.mouse.click(second.x, second.y);
  await expectTool(page, 'edit');
  await page.mouse.move(8, 8);
  await settled(page);
  preview = await previewOf(page);
  assert.deepEqual([preview.u, preview.v], [33.3, 21.7], 'the corner is exactly the face centre');
  await aligned(page, false); // footprint centre is half a box away
  const length = Number(await field(page, 'Length').inputValue());
  const width = Number(await field(page, 'Width').inputValue());
  await field(page, 'Position X').fill(String(Math.round((33.3 - length / 2) * 1e3) / 1e3));
  await field(page, 'Position Y').fill(String(Math.round((21.7 - width / 2) * 1e3) / 1e3));
  await aligned(page, true);
  await previewVolume(page, Math.PI * (big.diameter / 2) ** 2 * big.height + Math.abs(length * width * 25));
  await press(page, 'Escape');
  await expectTool(page, 'idle');
  assert.equal(await marker(page).isHidden(), true, 'Escape discards the session and the marker');
  assert.equal((await features(page)).length, 1, 'cancelling leaves history untouched');
  assert.equal(await page.getByRole('button', { name: 'Undo', exact: true }).isDisabled(), false, 'the earlier cylinder is still undoable');

  // An ordinarily selected face exposes its center even before starting a primitive.
  const selectedCap = (await createProjector(page))([cap[0] + 12, cap[1], cap[2]]);
  await page.mouse.click(selectedCap.x, selectedCap.y);
  await page.waitForFunction(() => {
    const raw = document.querySelector('#viewport').dataset.supportCenter;
    return Boolean(raw && JSON.parse(raw).phase === 'idle');
  });
  assert.equal(await marker(page).isVisible(), true);
  await createCylinder(page).click();
  await expectTool(page, 'corner');
  assert.equal(await marker(page).isVisible(), true, 'select-then-command keeps the face-center reference');
  await press(page, 'Escape');
}

// Circle centre snap of a primitive's first click (centre-snap.js, centre-markers.js). A 60 × 40 × 10 box has a Ø8 hole through it
// at the off-grid (17.3, 12.9), and a separate Ø6 boss 4 tall stands beside it at (75.4, 20.6): only a true centre snap can give
// those numbers. A Cylinder on the box top shows a marker at the hole (a circle bounding its support face) at once; hovering the
// boss rim (another body, on a parallel plane) brings up its marker; a click on a marker puts the centre exactly on that axis.
// Read-only hooks: `#primitive-centres [data-centre]` (data-state, data-x, data-y) and the viewport's `data-anchor-snap`.
const centreMarkers = (page) => page.evaluate(() => [...document.querySelectorAll('#primitive-centres [data-centre]')].map((node) => ({ key: node.dataset.centre, state: node.dataset.state, x: Number(node.dataset.x), y: Number(node.dataset.y) })));
const anchorSnapState = async (page) => JSON.parse((await page.locator('#viewport').getAttribute('data-anchor-snap')) || 'null');
async function markerNear(page, screen, state = null) {
  const rect = await page.locator('#viewport').boundingBox();
  let found = null;
  await page.waitForFunction(({ x, y, want }) => [...document.querySelectorAll('#primitive-centres [data-centre]')].some((node) => Math.hypot(Number(node.dataset.x) - x, Number(node.dataset.y) - y) < 1.5 && (!want || node.dataset.state === want)),
    { x: screen.x - rect.x, y: screen.y - rect.y, want: state }, { timeout: 5000 }).catch(async () => { throw new Error(`no ${state ?? ''} marker at ${screen.x - rect.x}, ${screen.y - rect.y}: ${JSON.stringify(await centreMarkers(page))}`); });
  found = (await centreMarkers(page)).find((marker) => Math.hypot(marker.x - (screen.x - rect.x), marker.y - (screen.y - rect.y)) < 1.5);
  return { ...found, pageX: found.x + rect.x, pageY: found.y + rect.y };
}
async function typedSolid(page, type, values, operation, count) {
  await (type === 'box' ? createBox(page) : createCylinder(page)).click();
  await expectTool(page, 'plane');
  await originPlane(page, 'XY').click();
  await expectTool(page, 'corner');
  const a = await pointerTo(page, 'XY', [-30, -30]);
  const b = await pointerTo(page, 'XY', [-24, -26]);
  await page.mouse.move(a.x, a.y);
  await page.mouse.click(a.x, a.y);
  await expectTool(page, 'size');
  await page.mouse.move(b.x, b.y, { steps: 3 });
  await page.mouse.click(b.x, b.y);
  await expectTool(page, 'edit');
  await page.mouse.move(8, 8);
  for (const [id, value] of values) { await page.locator(`#${id}`).fill(String(value)); await page.locator(`#${id}`).blur(); await settled(page); }
  await page.locator('#panel-operation').selectOption(operation);
  await settled(page);
  await press(page, 'Enter');
  await accepted(page, count);
}

export async function exerciseCylinderCentreSnap(page) {
  await page.reload();
  await page.waitForSelector('#status[data-state="ready"]', { timeout: 60000 });
  await typedSolid(page, 'box', [['panel-x', 0], ['panel-y', 0], ['panel-z', 0], ['panel-length', 60], ['panel-width', 40], ['panel-height', 10]], 'new', 1);
  await typedSolid(page, 'cylinder', [['panel-x', 17.3], ['panel-y', 12.9], ['panel-z', 0], ['panel-length', 8], ['panel-height', 10]], 'cut', 2);
  await typedSolid(page, 'cylinder', [['panel-x', 75.4], ['panel-y', 20.6], ['panel-z', 0], ['panel-length', 6], ['panel-height', 4]], 'new', 3);
  const made = await features(page);
  assert.deepEqual(made.map((feature) => [feature.type, feature.u, feature.v]), [['box', 0, 0], ['cylinder', 17.3, 12.9], ['cylinder', 75.4, 20.6]]);
  await page.getByRole('button', { name: 'Fit view', exact: true }).click();
  await page.waitForTimeout(300);

  // 1. On the box top, the hole's centre is on offer at once (its rim bounds the support face); the boss's is not yet.
  await createCylinder(page).click();
  await chooseCap(page, [45, 30, 10]);
  let project = await createProjector(page);
  const hole = project([17.3, 12.9, 10]);
  const holeMarker = await markerNear(page, hole);
  assert.equal(holeMarker.state, 'normal');
  assert.equal((await centreMarkers(page)).length, 1, 'only the hole on the support face shows a marker before anything is hovered');

  // 2. Near the marker it is highlighted and the anchor snaps to it; Alt places freely.
  await page.mouse.move(hole.x + 12, hole.y + 9);
  await page.mouse.move(hole.x + 3, hole.y - 2, { steps: 3 });
  await markerNear(page, hole, 'hover');
  let snap = await anchorSnapState(page);
  assert.equal(snap.kind, 'circle');
  assert.deepEqual(snap.uv, [17.3, 12.9]);
  await page.keyboard.down('Alt');
  await page.mouse.move(hole.x + 2, hole.y - 2, { steps: 2 });
  await page.waitForFunction(() => !document.querySelector('#viewport').dataset.anchorSnap);
  await page.keyboard.up('Alt');
  await page.mouse.move(hole.x + 3, hole.y - 2, { steps: 2 });
  await markerNear(page, hole, 'hover');

  // 3. The click puts the cylinder's centre exactly on the hole's axis.
  await page.mouse.click(hole.x + 3, hole.y - 2);
  await expectTool(page, 'size');
  assert.deepEqual(await centreMarkers(page), [], 'the markers go once the centre is down');
  const rim = project([17.3 + 6, 12.9, 10]);
  await page.mouse.move((hole.x + rim.x) / 2, (hole.y + rim.y) / 2);
  await page.mouse.move(rim.x, rim.y, { steps: 3 });
  await page.mouse.click(rim.x, rim.y);
  await expectTool(page, 'edit');
  await page.mouse.move(8, 8);
  await settled(page);
  let preview = await previewOf(page);
  assert.deepEqual([preview.u, preview.v], [17.3, 12.9], 'concentric with the hole, not a grid point');

  // 3b. Moved 2 mm off, a drag of the X arrow back to within a few pixels of the hole snaps the centre onto its axis again (the
  //     hole's marker shows it snapped while the button is down).
  await field(page, 'Position X').fill('19.3');
  await page.waitForFunction(() => JSON.parse(document.querySelector('#status').dataset.previewFeature || 'null')?.u === 19.3);
  await settled(page);
  const arrow = await handleGeometry(page, 'axis-0');
  project = await createProjector(page);
  // Aim at the axis point under the grip moved by the wanted distance (perspective: see step 5 of the face-centre placement).
  const footprint = project([19.3, 12.9, 10]);
  const pxPerMm = Math.hypot(project([20.3, 12.9, 10]).x - footprint.x, project([20.3, 12.9, 10]).y - footprint.y);
  let gripX = 19.3;
  for (let reach = 1; reach < 2000; reach *= 1.05) {
    const best = Math.abs(project([gripX, 12.9, 10]).x - arrow.x) + Math.abs(project([gripX, 12.9, 10]).y - arrow.y);
    const ahead = project([19.3 + reach, 12.9, 10]);
    if (Math.abs(ahead.x - arrow.x) + Math.abs(ahead.y - arrow.y) < best) gripX = 19.3 + reach;
  }
  const gripTo = project([gripX - 2 + 3 / pxPerMm, 12.9, 10]);
  await dragBy(page, arrow, { x: gripTo.x - arrow.x, y: gripTo.y - arrow.y });
  await page.waitForFunction(() => document.querySelector('#primitive-centres [data-centre][data-state="snapped"]'), null, { timeout: 5000 });
  await page.mouse.up();
  await settled(page);
  preview = await previewOf(page);
  assert.deepEqual([preview.u, preview.v], [17.3, 12.9], 'the drag snapped back onto the hole axis');
  assert.deepEqual(await centreMarkers(page), [], 'the snapped marker goes with the drag');
  await press(page, 'Escape');
  await expectTool(page, 'idle');

  // 4. A circle on another body and a parallel plane: hovering the boss's top rim brings up its marker, which stays while the
  //    pointer travels to it; the click puts the centre on the boss's axis, on the box top.
  await createCylinder(page).click();
  await chooseCap(page, [45, 30, 10]);
  project = await createProjector(page);
  const bossRim = project([75.4 + 3, 20.6, 4]);
  const boss = project([75.4, 20.6, 4]);
  await page.mouse.move(bossRim.x + 6, bossRim.y + 6);
  await page.mouse.move(bossRim.x, bossRim.y, { steps: 3 });
  await markerNear(page, boss);
  await page.mouse.move(boss.x + 2, boss.y + 2, { steps: 4 });
  await markerNear(page, boss, 'hover');
  snap = await anchorSnapState(page);
  assert.equal(snap.kind, 'circle');
  assert.deepEqual(snap.uv, [75.4, 20.6]);
  await page.mouse.click(boss.x + 2, boss.y + 2);
  await expectTool(page, 'size');
  const bossEdge = project([75.4, 20.6 + 5, 10]);
  await page.mouse.move(bossEdge.x, bossEdge.y, { steps: 3 });
  await page.mouse.click(bossEdge.x, bossEdge.y);
  await expectTool(page, 'edit');
  await page.mouse.move(8, 8);
  await settled(page);
  preview = await previewOf(page);
  assert.deepEqual([preview.u, preview.v], [75.4, 20.6], 'concentric with the boss');
  assert.deepEqual(await positionOf(page), [75.4, 20.6, 10], 'on the box top, not the boss top');

  // 5. Enter commits one feature on the box face with the exact centre.
  await press(page, 'Enter');
  await accepted(page, 4);
  const placed = (await features(page))[3];
  assert.deepEqual([placed.type, placed.u, placed.v], ['cylinder', 75.4, 20.6]);
  assert.deepEqual(placed.placement, { face: { feature: made[0].id, normal: '+z' } });
  assert.deepEqual(await centreMarkers(page), []);
}
