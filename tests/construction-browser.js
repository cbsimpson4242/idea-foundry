import assert from 'node:assert/strict';
import { createProjector } from './projection.js';
import { resolveFeatures } from '../src/document.js';
import { expectTool, pointerTo } from './box-tool-browser.js';

// Construction planes, driven only by real mouse and keyboard input. State is read from the data-*
// hooks on #status (accepted and previewed features) and #viewport (`data-planes`: the amber patches
// being drawn, with their state and world centre).
const status = (page) => page.locator('#status');
const read = async (page, name, fallback = null) => {
  const text = await status(page).getAttribute(`data-${name}`);
  return text === null ? fallback : JSON.parse(text);
};
const features = (page) => read(page, 'features', []);
const patches = async (page) => JSON.parse(await page.locator('#viewport').getAttribute('data-planes') || '[]');
const settled = (page) => page.waitForFunction(() => {
  const s = document.querySelector('#status');
  return s.dataset.state === 'ready';
}, null, { timeout: 15000 });
const waitAccepted = (page, count) => page.waitForFunction((expected) => {
  const s = document.querySelector('#status');
  return s.dataset.state === 'ready' && !s.dataset.planing && JSON.parse(s.dataset.features || '[]').length === expected;
}, count, { timeout: 15000 });
const waitPreview = (page, test, argument) => page.waitForFunction(({ source, argument: value }) => {
  const s = document.querySelector('#status');
  if (s.dataset.state !== 'ready' || !s.dataset.previewFeature) return false;
  return new Function('feature', 'argument', `return (${source})(feature, argument)`)(JSON.parse(s.dataset.previewFeature), value);
}, { source: test.toString(), argument }, { timeout: 15000 });
const close = (actual, expected, tolerance, message) => assert.ok(Math.abs(actual - expected) <= tolerance, `${message}: ${actual} vs ${expected}`);
const press = (page, key) => page.keyboard.press(key);
const panel = (page) => page.locator('#plane-panel');
const value = (page) => page.locator('#plane-value');
const chip = (page, index) => page.locator(`#plane-slot-${index}`);
const undoButton = (page) => page.getByRole('button', { name: 'Undo', exact: true });
const redoButton = (page) => page.getByRole('button', { name: 'Redo', exact: true });
const fitButton = (page) => page.getByRole('button', { name: 'Fit view' });

async function construct(page, label) {
  await page.getByRole('button', { name: /^CONSTRUCT/ }).click();
  await page.getByRole('menuitem', { name: label, exact: true }).click();
  await panel(page).waitFor({ state: 'visible' });
}
// Centre and screen direction of the gizmo handle's grabbable part.
const handleAt = (page, handle, part = '.gz-shape') => page.evaluate(({ id, selector }) => {
  const group = document.querySelector(`#plane-gizmo [data-handle="${id}"]`);
  const element = group.querySelector(selector);
  const rect = element.getBoundingClientRect();
  const x = rect.x + rect.width / 2;
  const y = rect.y + rect.height / 2;
  const line = group.querySelector('.gz-line');
  let direction = null;
  if (line) {
    const [x1, y1, x2, y2] = ['x1', 'y1', 'x2', 'y2'].map((name) => Number(line.getAttribute(name)));
    const length = Math.hypot(x2 - x1, y2 - y1);
    direction = { x: (x2 - x1) / length, y: (y2 - y1) / length };
  }
  return { x, y, direction, owner: document.elementFromPoint(x, y)?.closest('[data-handle]')?.dataset.handle };
}, { id: handle, selector: part });
async function dragBy(page, from, to, steps = 10) {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x, from.y);
  await page.mouse.move(to.x, to.y, { steps });
}
const planeOf = (feature) => feature.plane;
const normalOf = ({ plane }) => {
  if (plane.axis) return [0, 1, 2].map((index) => (['x', 'y', 'z'][index] === plane.axis ? plane.sign : 0));
  return [plane.right[1] * plane.up[2] - plane.right[2] * plane.up[1], plane.right[2] * plane.up[0] - plane.right[0] * plane.up[2], plane.right[0] * plane.up[1] - plane.right[1] * plane.up[0]];
};
async function createBox(page, { a = [0, 0], b = [30, 20], height = null } = {}) {
  await page.getByRole('button', { name: 'Create Box', exact: true }).click();
  await expectTool(page, 'plane');
  await page.locator('.plane-row[data-plane="XY"]').click();
  await expectTool(page, 'corner');
  const first = await pointerTo(page, 'XY', a);
  await page.mouse.move(first.x, first.y);
  await page.mouse.click(first.x, first.y);
  await expectTool(page, 'size');
  const second = await pointerTo(page, 'XY', b);
  await page.mouse.move(second.x, second.y, { steps: 3 });
  await page.mouse.click(second.x, second.y);
  await expectTool(page, 'edit');
  if (height !== null) await page.getByLabel('Height', { exact: true }).fill(String(height));
  await press(page, 'Enter');
  await page.mouse.move(8, 8);
}

// ---- 1. Offset Plane on an empty workspace: plane-only documents ----------------------------------
async function exercisePlaneOnly(page) {
  const offsetButton = page.getByRole('button', { name: 'Offset Plane', exact: true });
  assert.equal(await offsetButton.isEnabled(), true, 'Offset Plane is available in an empty workspace');
  assert.equal(await panel(page).isHidden(), true);
  assert.equal(await page.locator('#browser-construction').isHidden(), true, 'no Construction folder without planes');

  // Esc discards a command that has not picked anything.
  await offsetButton.click();
  await panel(page).waitFor({ state: 'visible' });
  assert.equal(await page.locator('#plane-title').innerText(), 'OFFSET PLANE');
  assert.equal(await chip(page, 0).innerText(), 'Select');
  assert.match(await status(page).innerText(), /^Offset Plane · Select a plane or flat face to offset from/);
  assert.equal(await page.locator('#plane-ok').isDisabled(), true, 'OK needs a reference');
  assert.equal(await value(page).inputValue(), '10');
  await press(page, 'Escape');
  await panel(page).waitFor({ state: 'hidden' });
  assert.deepEqual(await features(page), []);

  // Tool first: pick the XY origin plane in the Browser; the live amber plane and the arrow appear.
  await offsetButton.click();
  await panel(page).waitFor({ state: 'visible' });
  await page.locator('.plane-row[data-plane="XY"]').click();
  await waitPreview(page, (feature) => feature.plane.offset === 10);
  assert.equal(await chip(page, 0).innerText(), 'XY plane');
  assert.equal(await value(page).inputValue(), '10');
  assert.equal(await page.evaluate(() => document.activeElement.id), 'plane-value', 'the number is ready to type');
  const live = await patches(page);
  assert.deepEqual(live.map(({ id, state }) => [id, state]), [['f1', 'live']]);
  assert.match(live[0].label, /^Plane 1 · Offset 10 mm$/, 'the live plane is named');
  assert.equal(await page.locator('#plane-gizmo').isVisible(), true);
  assert.equal(await page.locator('#plane-gizmo [data-handle="tilt-0"]').evaluate((element) => element.hasAttribute('hidden')), true, 'an offset has an arrow, not an arc');
  assert.equal(await page.locator('.plane-label').count(), 1);
  assert.deepEqual(await features(page), [], 'a preview is not history');

  // Numbers are signed; zero is allowed.
  await value(page).fill('25');
  await waitPreview(page, (feature) => feature.plane.offset === 25);
  await value(page).fill('-7.5');
  await waitPreview(page, (feature) => feature.plane.offset === -7.5);
  await value(page).fill('0');
  await waitPreview(page, (feature) => feature.plane.offset === 0 && feature.distance === 0);
  await value(page).fill('25');
  await waitPreview(page, (feature) => feature.plane.offset === 25);

  // Clicking away does not commit.
  await page.mouse.click(40, 560);
  await page.mouse.move(8, 8);
  assert.equal(await panel(page).isVisible(), true, 'click-away keeps the command open');
  assert.deepEqual(await features(page), []);

  await press(page, 'Enter');
  await waitAccepted(page, 1);
  const [plane] = await features(page);
  assert.deepEqual({ ...plane }, { id: 'f1', type: 'plane', method: 'offset', support: { origin: 'XY' }, distance: 25 });
  assert.equal(await panel(page).isHidden(), true);
  assert.equal(await status(page).getAttribute('data-bodies'), null, 'no phantom body');
  assert.equal(await status(page).getAttribute('data-volume'), null);
  assert.equal(await page.locator('canvas').getAttribute('data-triangles'), '0', 'planes are not model triangles');
  assert.equal(await page.locator('canvas').getAttribute('data-planes'), '1');
  assert.match(await status(page).innerText(), /^1 construction plane · no bodies$/);
  assert.equal(await page.locator('#empty').count(), 0, 'no empty-workspace message, with or without planes');
  assert.equal(await fitButton(page).isEnabled(), true, 'Fit works with only planes');
  assert.equal(await page.locator('#browser-bodies').isHidden(), true);
  assert.equal(await page.locator('.body-row').count(), 0);
  assert.equal(await page.locator('#browser-construction').isVisible(), true);
  assert.equal(await page.locator('.cplane-row').count(), 1);
  assert.equal(await page.locator('.cplane-row .plane-row').innerText(), 'Plane 1');
  const tile = page.locator('.timeline-feature');
  assert.equal(await tile.count(), 1);
  assert.equal(await tile.getAttribute('title'), 'Plane · Offset 25 mm');
  assert.equal(await tile.locator('.sr-only').innerText(), 'Plane · Offset 25 mm');
  assert.equal(await tile.locator('svg').count(), 1, 'the tile is an icon, not a spelled-out label');
  assert.deepEqual((await patches(page)).map(({ id, state }) => [id, state]), [['f1', 'normal']]);

  // Fit frames the plane even though there is no model.
  const before = await page.locator('canvas').getAttribute('data-camera');
  await page.getByRole('button', { name: 'Fit view' }).click();
  const after = await page.locator('canvas').getAttribute('data-camera');
  assert.notEqual(after, before, 'Fit moved the camera onto the plane');

  // Undo / Redo: one step each; the folder follows.
  await undoButton(page).click();
  await waitAccepted(page, 0);
  assert.equal(await page.locator('#browser-construction').isHidden(), true);
  assert.equal(await page.locator('canvas').getAttribute('data-planes'), '0');
  await redoButton(page).click();
  await waitAccepted(page, 1);
  assert.equal(await page.locator('.cplane-row').count(), 1);

  // Show / hide is a view setting: no history, nothing else changes.
  const eye = page.getByRole('button', { name: 'Plane 1 visibility', exact: true });
  assert.equal(await eye.getAttribute('aria-pressed'), 'true');
  const featuresBefore = JSON.stringify(await features(page));
  await eye.click();
  assert.equal(await eye.getAttribute('aria-pressed'), 'false');
  assert.deepEqual(await patches(page), [], 'a hidden plane is not drawn');
  assert.equal(await page.locator('.plane-label').count(), 0);
  assert.equal(JSON.stringify(await features(page)), featuresBefore, 'hiding is not a feature');
  assert.equal(await undoButton(page).isEnabled(), true);
  await undoButton(page).click();
  await waitAccepted(page, 0);
  await redoButton(page).click();
  await waitAccepted(page, 1);
  assert.deepEqual(await patches(page), [], 'undo and redo keep it hidden');
  await page.getByRole('button', { name: 'Plane 1 visibility', exact: true }).click();
  assert.equal((await patches(page)).length, 1, 'shown again');
}


// ---- 2. Arrow drag, numeric sync, Esc, one Undo step, re-edit --------------------------------------------
async function exerciseOffsetEditing(page) {
  const tile = page.locator('.timeline-feature').first();
  await tile.dblclick();
  await panel(page).waitFor({ state: 'visible' });
  assert.equal(await value(page).inputValue(), '25');
  assert.equal(await chip(page, 0).innerText(), 'XY plane');
  assert.equal(await page.locator('#plane-method').isDisabled(), true, 'an existing plane keeps its type');
  assert.equal(await undoButton(page).isDisabled(), true, 'history is locked while editing');
  assert.deepEqual((await patches(page)).map(({ id, state }) => [id, state]), [['f1', 'live']], 'the live plane replaces the accepted one');

  // Dragging the arrow changes the number; releasing the drag does not commit.
  const arrow = await handleAt(page, 'push');
  assert.equal(arrow.owner, 'push', 'nothing covers the arrow');
  await dragBy(page, arrow, { x: arrow.x + arrow.direction.x * 70, y: arrow.y + arrow.direction.y * 70 });
  const dragged = Number(await value(page).inputValue());
  assert.ok(dragged > 25, `dragging along the arrow adds distance (${dragged})`);
  await page.mouse.up();
  await settled(page);
  assert.equal(Number((await read(page, 'preview-feature')).distance), dragged, 'the number and the live plane agree');
  assert.equal(await panel(page).isVisible(), true, 'releasing the drag leaves the command open');
  assert.equal((await features(page))[0].distance, 25, 'and nothing is committed');
  await press(page, 'Escape');
  await panel(page).waitFor({ state: 'hidden' });
  assert.equal((await features(page))[0].distance, 25, 'Esc discards the whole session');
  assert.equal((await patches(page))[0].state, 'normal');

  // Drag the other way, then type: typing wins, Enter makes exactly one history step.
  await tile.dblclick();
  await panel(page).waitFor({ state: 'visible' });
  const again = await handleAt(page, 'push');
  await dragBy(page, again, { x: again.x - again.direction.x * 90, y: again.y - again.direction.y * 90 });
  await page.mouse.up();
  await settled(page);
  assert.ok(Number(await value(page).inputValue()) < 25, 'dragging against the arrow reduces the distance');
  await value(page).fill('31.25');
  await waitPreview(page, (feature) => feature.plane.offset === 31.25);
  await press(page, 'Enter');
  await waitAccepted(page, 1);
  assert.equal((await features(page))[0].distance, 31.25);
  await undoButton(page).click();
  await waitAccepted(page, 1);
  assert.equal((await features(page))[0].distance, 25, 'one Undo reverts the whole session');
  assert.equal(await undoButton(page).isEnabled(), true, 'the creation step is still there');
  await redoButton(page).click();
  await waitAccepted(page, 1);
  assert.equal((await features(page))[0].distance, 31.25);
  // Enter or OK with an unchanged plane is not a history step.
  await tile.dblclick();
  await panel(page).waitFor({ state: 'visible' });
  await press(page, 'Enter');
  await waitAccepted(page, 1);
  await undoButton(page).click();
  await waitAccepted(page, 1);
  assert.equal((await features(page))[0].distance, 25, 'the unchanged confirm added no step');
  await undoButton(page).click();
  await waitAccepted(page, 0);
}

// ---- 3. A box on a construction plane follows an edit of that plane ------------------------------------
async function exerciseSupport(page) {
  await construct(page, 'Offset Plane');
  await page.locator('.plane-row[data-plane="XY"]').click();
  await value(page).fill('30');
  await press(page, 'Enter');
  await waitAccepted(page, 1);

  await page.getByRole('button', { name: 'Create Box', exact: true }).click();
  await expectTool(page, 'plane');
  // Hover then click the amber plane itself (the Browser row is the other way in).
  const center = (await patches(page))[0].center;
  const at = (await createProjector(page))([center[0] + 6, center[1] + 6, center[2]]);
  await page.mouse.move(at.x, at.y);
  await page.waitForFunction(() => JSON.parse(document.querySelector('#viewport').dataset.planes)[0]?.state === 'hover');
  await page.mouse.click(at.x, at.y);
  await expectTool(page, 'corner');
  assert.equal(await page.locator('#placement-chip').innerText(), 'Plane 1');
  assert.equal((await patches(page))[0].state, 'selected', 'the chosen support stays highlighted');
  const first = await pointerTo(page, { axis: 'z', sign: 1, offset: 30 }, [0, 0]);
  await page.mouse.move(first.x, first.y);
  await page.mouse.click(first.x, first.y);
  await expectTool(page, 'size');
  const second = await pointerTo(page, { axis: 'z', sign: 1, offset: 30 }, [30, 20]);
  await page.mouse.move(second.x, second.y, { steps: 3 });
  await page.mouse.click(second.x, second.y);
  await expectTool(page, 'edit');
  await press(page, 'Enter');
  await waitAccepted(page, 2);
  const [, box] = await features(page);
  assert.deepEqual(box.placement, { construction: 'f1' });
  const bounds = async () => Object.values(await read(page, 'body-bounds'))[0];
  close((await bounds()).min[2], 30, 1e-6, 'the box stands on the plane');
  close((await bounds()).max[2], 55, 1e-6, 'with its default height above it');
  assert.equal(await status(page).getAttribute('data-bodies'), '1', 'the plane is not a body');
  assert.match(await status(page).innerText(), /^OCCT 1 body · 15,000 mm³ · 1 construction plane$/);

  // Edit the plane: the dependent body moves in the preview and is one history step when accepted.
  await page.locator('.timeline-feature').first().dblclick();
  await panel(page).waitFor({ state: 'visible' });
  await value(page).fill('45');
  await page.waitForFunction(() => {
    const s = document.querySelector('#status');
    const bounds = JSON.parse(s.dataset.bodyBounds || '{}');
    return s.dataset.state === 'ready' && !s.dataset.previewPending && Object.values(bounds)[0]?.min[2] === 45;
  }, null, { timeout: 15000 });
  await press(page, 'Enter');
  await waitAccepted(page, 2);
  close((await bounds()).min[2], 45, 1e-6, 'the box followed its plane');
  close((await bounds()).max[2], 70, 1e-6, 'with its height intact');
  await undoButton(page).click();
  await waitAccepted(page, 2);
  close((await bounds()).min[2], 30, 1e-6, 'one Undo moves both back');

  // A cylinder can stand on it too.
  await page.getByRole('button', { name: 'Create Cylinder', exact: true }).click();
  await expectTool(page, 'plane');
  await page.locator('.cplane-row .plane-row').click();
  await expectTool(page, 'corner');
  assert.equal(await page.locator('#placement-chip').innerText(), 'Plane 1');
  await press(page, 'Escape');
}

// ---- 4. The other methods, picked on a real box with the real pointer ---------------------------------------
const near = (actual, expected, tolerance, message) => {
  assert.ok(actual.length === expected.length && actual.every((component, axis) => Math.abs(component - expected[axis]) <= tolerance), `${message}: ${JSON.stringify(actual)} vs ${JSON.stringify(expected)}`);
};
const previewNormal = async (page) => normalOf(await read(page, 'preview-feature'));
const previewPlane = async (page) => planeOf(await read(page, 'preview-feature'));
const lastFeature = async (page) => (await features(page)).at(-1);
const projectPoint = async (page, point) => (await createProjector(page))(point);
async function hover(page, point) {
  const at = await projectPoint(page, point);
  await page.mouse.move(at.x - 2, at.y);
  await page.mouse.move(at.x, at.y);
  return at;
}
async function pickAt(page, point) {
  const at = await hover(page, point);
  await page.mouse.click(at.x, at.y);
  await page.mouse.move(8, 8);
}
const errorText = (page) => page.locator('#dimension-error').innerText();
const waitError = (page, pattern) => page.waitForFunction((source) => new RegExp(source, 'i').test(document.querySelector('#dimension-error').innerText), pattern.source, { timeout: 10000 });
const waitPlaneDraft = (page, method) => page.waitForFunction((expected) => {
  const s = document.querySelector('#status');
  return s.dataset.state === 'ready' && s.dataset.planing === expected && s.dataset.previewFeature && JSON.parse(s.dataset.previewFeature).method === expected;
}, method, { timeout: 15000 });
async function commit(page, count) {
  await press(page, 'Enter');
  await waitAccepted(page, count);
  const added = await lastFeature(page);
  // Hide it again: view-only, and it keeps old planes from covering faces of the next pick.
  await page.locator('.cplane-row').last().getByRole('button', { name: /visibility$/ }).click();
  return added;
}
const boxTop = [20, 15, 20];
const topFrontEdge = [20, 0, 20];
const topBackEdge = [20, 30, 20];
const topRightEdge = [40, 15, 20];
const backRightVertical = [40, 30, 10];

async function exerciseMethods(page) {
  await createBox(page, { a: [0, 0], b: [40, 30], height: 20 });
  await waitAccepted(page, 1);
  await fitButton(page).click();
  await page.mouse.move(8, 8);

  // Select-first: one selected face (or edge) seeds the command's first matching reference.
  await pickAt(page, boxTop);
  await page.waitForFunction(() => document.querySelector('#viewport').dataset.selection === JSON.stringify(['Body1 +z']));
  await construct(page, 'Offset Plane');
  assert.equal(await chip(page, 0).innerText(), 'Face · Box 1', 'the selected face became the support');
  await waitPlaneDraft(page, 'offset');
  assert.equal((await previewPlane(page)).offset, 30, 'the offset runs from the top face (z = 20) by 10');
  await press(page, 'Escape');
  await panel(page).waitFor({ state: 'hidden' });

  // ---- Plane at Angle: pick the edge, hover shows it first, drag the arc, then a reference plane.
  await construct(page, 'Plane at Angle');
  assert.match(await status(page).innerText(), /Select a straight edge, a construction axis or an origin axis/);
  const [camera] = JSON.parse(await page.locator('canvas').getAttribute('data-camera'));
  const hiddenEdge = [camera[0] > 20 ? 0 : 40, camera[1] > 15 ? 0 : 30, 10];
  await hover(page, hiddenEdge);
  const hiddenPick = JSON.parse(await page.locator('#viewport').getAttribute('data-plane-hover') || '{}');
  assert.equal(hiddenPick.edge, undefined, 'a rear edge occluded by the solid is not pickable (the visible face can still be a reference)');
  await hover(page, topFrontEdge);
  await page.waitForFunction(() => document.querySelector('#edge-layer .edge-pre')?.getAttribute('d')?.length > 10, null, { timeout: 5000 });
  assert.equal(JSON.parse(await page.locator('#viewport').getAttribute('data-plane-hover')).edge.feature, 'f1', 'the edge is pre-selected under the pointer');
  await page.mouse.click((await projectPoint(page, topFrontEdge)).x, (await projectPoint(page, topFrontEdge)).y);
  await waitPlaneDraft(page, 'angle');
  assert.equal(await chip(page, 0).innerText(), 'Edge · Box 1');
  assert.equal(await chip(page, 1).innerText(), 'Select', 'the reference plane is optional');
  near(await previewNormal(page), [0, -Math.SQRT1_2, Math.SQRT1_2], 1e-6, '45 degrees about the top-front edge');
  assert.equal(await page.locator('#plane-gizmo [data-handle="push"]').evaluate((element) => element.hasAttribute('hidden')), true, 'an angle has an arc, not an arrow');
  assert.equal(await page.locator('#plane-gizmo [data-handle="tilt-1"]').evaluate((element) => element.hasAttribute('hidden')), true, 'and only one arc');
  const dot = await handleAt(page, 'tilt-0');
  assert.equal(dot.owner, 'tilt-0');
  const arc = await page.evaluate(() => {
    const numbers = document.querySelector('#plane-gizmo [data-handle="tilt-0"] .gz-arc').getAttribute('d').match(/-?\d+(\.\d+)?/g).map(Number);
    return { x: numbers.at(-2), y: numbers.at(-1) };
  });
  const towards = Math.hypot(arc.x - dot.x, arc.y - dot.y);
  await dragBy(page, dot, { x: dot.x + (arc.x - dot.x) / towards * 70, y: dot.y + (arc.y - dot.y) / towards * 70 }, 14);
  await page.mouse.up();
  await settled(page);
  const dragged = Number(await value(page).inputValue());
  assert.notEqual(dragged, 45, 'dragging the arc changes the angle');
  assert.equal(dragged % 5, 0, 'the arc snaps to 5 degrees');
  assert.equal((await read(page, 'preview-feature')).angle, dragged, 'the number and the live plane agree');
  assert.deepEqual(await features(page), (await features(page)).slice(0, 1), 'releasing the arc does not commit');
  await value(page).fill('90');
  await waitPreview(page, (feature) => feature.plane.axis === 'y' && feature.plane.sign === -1 && feature.plane.offset === 0);
  // An explicit reference plane: the top face holds the edge.
  await chip(page, 1).click();
  await pickAt(page, boxTop);
  await waitPreview(page, (feature) => Boolean(feature.support));
  assert.equal(await chip(page, 1).innerText(), 'Face · Box 1');
  await page.getByRole('button', { name: 'Clear Reference' }).click();
  await waitPreview(page, (feature) => !feature.support);
  await value(page).fill('30');
  await waitPreview(page, (feature) => feature.angle === 30);
  const angled = await commit(page, 2);
  assert.deepEqual(angled.axis, { edge: { feature: 'f1', faces: ['+z', '-y'] } }, 'the axis stays a symbolic edge of the box');
  assert.equal(angled.angle, 30);

  // ---- Midplane: face + origin plane (parallel), then a non-parallel pair, then coincident planes.
  await construct(page, 'Midplane');
  await pickAt(page, boxTop);
  assert.equal(await chip(page, 0).innerText(), 'Face · Box 1');
  assert.equal(await panel(page).isVisible(), true);
  assert.deepEqual(await features(page).then((list) => list.length), 2, 'one plane is not enough');
  await page.locator('.plane-row[data-plane="XY"]').click();
  await waitPlaneDraft(page, 'midplane');
  assert.deepEqual(await previewPlane(page), { axis: 'z', sign: 1, offset: 10 });
  assert.equal(await page.locator('#plane-value-row').isHidden(), true, 'no number, no number field');
  assert.equal(await page.locator('#plane-gizmo').isHidden(), true, 'and no handle');
  const mid = await commit(page, 3);
  assert.deepEqual([mid.a, mid.b], [{ face: { feature: 'f1', normal: '+z' } }, { origin: 'XY' }]);
  // Non-parallel: the plane equidistant from the top face and the +x face.
  await construct(page, 'Midplane');
  await pickAt(page, boxTop);
  await pickAt(page, [40, 15, 10]);
  await waitPlaneDraft(page, 'midplane');
  near(await previewNormal(page), [-Math.SQRT1_2, 0, Math.SQRT1_2], 1e-6, 'bisector of the top and +x faces');
  await press(page, 'Escape');
  // Coincident planes are refused with a reason and nothing is committed.
  await construct(page, 'Midplane');
  await page.locator('.plane-row[data-plane="XY"]').click();
  await page.locator('.plane-row[data-plane="XY"]').click();
  await waitError(page, /coincide/);
  await page.locator('#plane-ok').click();
  assert.equal(await panel(page).isVisible(), true, 'a refused OK keeps the command open');
  assert.equal((await features(page)).length, 3);
  await chip(page, 1).click();
  await pickAt(page, boxTop);
  await waitPreview(page, (feature) => feature.plane.offset === 10);
  assert.equal(await errorText(page), '', 'the error clears once the references are fixed');
  await press(page, 'Escape');

  // ---- Through two edges: parallel edges, a skew pair that is refused, then a good replacement.
  await construct(page, 'Plane Through Two Edges');
  await pickAt(page, topFrontEdge);
  await pickAt(page, topBackEdge);
  await waitPlaneDraft(page, 'twoEdges');
  assert.deepEqual(await previewPlane(page), { axis: 'z', sign: 1, offset: 20 });
  await chip(page, 1).click();
  await pickAt(page, backRightVertical);
  await waitError(page, /skew/);
  assert.deepEqual((await read(page, 'preview-feature')).plane, { axis: 'z', sign: 1, offset: 20 }, 'the last good plane stays on screen');
  await chip(page, 1).click();
  await pickAt(page, topRightEdge);
  await waitPreview(page, (feature) => feature.b.edge.faces.includes('+x'));
  assert.equal(await errorText(page), '');
  assert.deepEqual(await previewPlane(page), { axis: 'z', sign: 1, offset: 20 });
  assert.equal((await commit(page, 4)).method, 'twoEdges');

  // ---- Through three points.
  await construct(page, 'Plane Through Three Points');
  for (const vertex of [[0, 0, 20], [40, 0, 20]]) await pickAt(page, vertex);
  assert.equal(await chip(page, 2).innerText(), 'Select');
  await pickAt(page, [40, 30, 0]);
  await waitPlaneDraft(page, 'threePoints');
  near(await previewNormal(page), [0, 1200 / Math.hypot(800, 1200), 1200 / Math.hypot(800, 1200)].map((value, axis) => (axis === 1 ? 800 / Math.hypot(800, 1200) : value)), 1e-6, 'the plane through three corners');
  assert.deepEqual(await page.locator('#plane-value-row').isHidden(), true);
  await chip(page, 2).click();
  await pickAt(page, [0, 0, 20]);
  await waitError(page, /coincide/);
  await chip(page, 2).click();
  await pickAt(page, [40, 30, 0]);
  await waitPreview(page, (feature) => Boolean(feature.plane));
  assert.equal((await commit(page, 5)).method, 'threePoints');

  // ---- Perpendicular: stands square to the top face and holds the top-front edge.
  await construct(page, 'Plane Perpendicular to Plane');
  await pickAt(page, boxTop);
  await pickAt(page, topFrontEdge);
  await waitPlaneDraft(page, 'perpendicular');
  near(await previewNormal(page).then((n) => n.map(Math.abs)), [0, 1, 0], 1e-6, 'a vertical plane across the box front');
  assert.equal((await previewPlane(page)).offset, 0);
  assert.equal((await commit(page, 6)).method, 'perpendicular');

  // ---- Along path: a straight edge by percentage; the arrow drags it; out of range is refused.
  await construct(page, 'Plane Along Path');
  await pickAt(page, topFrontEdge);
  await waitPlaneDraft(page, 'path');
  assert.equal(await value(page).inputValue(), '50');
  assert.deepEqual(await previewPlane(page), { axis: 'x', sign: 1, offset: 20 });
  const along = await handleAt(page, 'push');
  await dragBy(page, along, { x: along.x + along.direction.x * 40, y: along.y + along.direction.y * 40 });
  await page.mouse.up();
  await settled(page);
  assert.notEqual(await value(page).inputValue(), '50', 'the arrow moves the plane along the edge');
  await value(page).fill('101');
  await waitError(page, /between 0 and 100/);
  await value(page).fill('100');
  await waitPreview(page, (feature) => feature.position === 100);
  assert.deepEqual(await previewPlane(page), { axis: 'x', sign: 1, offset: 40 });
  await value(page).fill('25');
  await waitPreview(page, (feature) => feature.plane.offset === 10);
  assert.equal((await commit(page, 7)).path.edge.feature, 'f1');

  // All six planes are in the Browser, none is a body, and a box can stand on a tilted one.
  assert.equal(await page.locator('.cplane-row').count(), 6);
  assert.equal(await status(page).getAttribute('data-bodies'), '1');
  await page.getByRole('button', { name: 'Create Box', exact: true }).click();
  await page.locator('.cplane-row .plane-row').first().click();
  await expectTool(page, 'corner');
  const tiltedPlane = resolveFeatures(await features(page))[1].plane;
  const corner = await pointerTo(page, tiltedPlane, [10, 10]);
  await page.mouse.move(corner.x, corner.y);
  await page.mouse.click(corner.x, corner.y);
  await expectTool(page, 'size');
  const opposite = await pointerTo(page, tiltedPlane, [25, 25]);
  await page.mouse.move(opposite.x, opposite.y, { steps: 3 });
  await page.mouse.click(opposite.x, opposite.y);
  await expectTool(page, 'edit');
  await waitPreview(page, (feature) => feature.type === 'box' && Boolean(feature.plane.right));
  assert.ok((await read(page, 'preview-feature')).plane.right, 'the box sits on a free (tilted) plane');
  await press(page, 'Enter');
  await waitAccepted(page, 8);
  assert.equal(await status(page).getAttribute('data-bodies'), '2');
  assert.deepEqual((await lastFeature(page)).placement, { construction: 'f2' });
}

// ---- 5. Cylinder: tangent plane on the wall, along-path on a cap circle -------------------------------------
async function exerciseCylinder(page) {
  await page.getByRole('button', { name: 'Create Cylinder', exact: true }).click();
  await expectTool(page, 'plane');
  await page.locator('.plane-row[data-plane="XY"]').click();
  await expectTool(page, 'corner');
  const center = await pointerTo(page, 'XY', [30, 15]);
  await page.mouse.move(center.x, center.y);
  await page.mouse.click(center.x, center.y);
  await expectTool(page, 'size');
  const rim = await pointerTo(page, 'XY', [40, 15]);
  await page.mouse.move(rim.x, rim.y, { steps: 3 });
  await page.mouse.click(rim.x, rim.y);
  await expectTool(page, 'edit');
  await press(page, 'Enter');
  await waitAccepted(page, 1);
  await fitButton(page).click();
  await page.mouse.move(8, 8);
  const [cylinder] = await features(page);
  const [cx, cy, radius, height] = [cylinder.u, cylinder.v, cylinder.diameter / 2, cylinder.height];
  const wall = (degrees, z) => [cx + radius * Math.cos(degrees * Math.PI / 180), cy + radius * Math.sin(degrees * Math.PI / 180), z];

  // Tangent plane: the wall is picked (a box edge would be refused), the angle is the arc.
  await construct(page, 'Tangent Plane');
  await pickAt(page, [cx, cy, height + 0.0001]);
  assert.equal(await panel(page).isVisible(), true);
  assert.deepEqual((await features(page)).length, 1, 'a cap is not a wall');
  await pickAt(page, wall(-45, height / 2));
  await waitPlaneDraft(page, 'tangent');
  assert.equal(await chip(page, 0).innerText(), 'Cylinder · Cylinder 1');
  assert.deepEqual(await previewPlane(page), { axis: 'x', sign: 1, offset: cx + radius });
  assert.equal(await page.locator('#plane-gizmo [data-handle="push"]').evaluate((element) => element.hasAttribute('hidden')), true);
  await value(page).fill('90');
  await waitPreview(page, (feature, expected) => feature.plane.axis === 'y' && feature.plane.offset === expected, cy + radius);
  await value(page).fill('45');
  await waitPreview(page, (feature) => feature.angle === 45);
  near(await previewNormal(page), [Math.SQRT1_2, Math.SQRT1_2, 0], 1e-6, 'tangent at 45 degrees');
  const tangent = await commit(page, 2);
  assert.deepEqual(tangent.cylinder, { feature: 'f1' });

  // Along path on the top cap circle: position is the angle round the circle.
  await construct(page, 'Plane Along Path');
  await pickAt(page, wall(-45, height));
  await waitPlaneDraft(page, 'path');
  assert.deepEqual((await read(page, 'preview-feature')).path, { circle: { feature: 'f1', cap: '+z' } });
  await value(page).fill('25');
  await waitPreview(page, (feature) => feature.position === 25);
  assert.deepEqual(await previewPlane(page), { axis: 'x', sign: -1, offset: cx });
  assert.equal(await page.locator('#plane-gizmo [data-handle="tilt-0"]').evaluate((element) => element.hasAttribute('hidden')), false, 'a circle is driven by an arc');
  await press(page, 'Enter');
  await waitAccepted(page, 3);
  assert.equal(await page.locator('.cplane-row').count(), 2);
}

async function exerciseChainedPreview(page, mode) {
  await construct(page, 'Offset Plane');
  await page.locator('.plane-row[data-plane="XY"]').click();
  await press(page, 'Enter');
  await waitAccepted(page, 1);
  await construct(page, 'Offset Plane');
  await page.locator('.cplane-row .plane-row').first().click();
  await value(page).fill('5');
  await press(page, 'Enter');
  await waitAccepted(page, 2);
  assert.equal((await patches(page))[1].center[2], 15);
  await page.locator('.timeline-feature').first().dblclick();
  await value(page).fill('20');
  await waitPreview(page, (feature) => feature.distance === 20);
  assert.equal((await patches(page)).find(({ id }) => id === 'f2').center[2], 25, 'downstream plane follows the live edit, not just commit');
  await page.screenshot({ path: `.cache/${mode}-construction-desktop.png` });
  await page.setViewportSize({ width: 420, height: 700 });
  await page.waitForFunction(() => document.querySelector('canvas').clientWidth === window.innerWidth);
  const bounds = await panel(page).boundingBox();
  assert.ok(bounds.x >= 0 && bounds.y >= 0 && bounds.x + bounds.width <= 420 && bounds.y + bounds.height <= 700, 'compact construction panel stays on screen');
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  await value(page).fill('-12.5');
  await waitPreview(page, (feature) => feature.distance === -12.5);
  await fitButton(page).click();
  const compactArrow = await handleAt(page, 'push');
  assert.equal(compactArrow.owner, 'push', 'Fit keeps the compact arrow reachable above the docked panel');
  const compactCamera = await page.locator('canvas').getAttribute('data-camera');
  await dragBy(page, compactArrow, { x: compactArrow.x + compactArrow.direction.x * 24, y: compactArrow.y + compactArrow.direction.y * 24 });
  await page.mouse.up();
  await settled(page);
  assert.notEqual(Number(await value(page).inputValue()), -12.5, 'the compact arrow changes the number');
  assert.equal(await page.locator('canvas').getAttribute('data-camera'), compactCamera);
  assert.equal((await features(page))[0].distance, 10, 'compact release never commits');
  await page.screenshot({ path: `.cache/${mode}-construction-compact.png` });
  await page.locator('#plane-cancel').click();
  await waitAccepted(page, 2);
  assert.deepEqual((await patches(page)).map(({ center }) => center[2]), [10, 15], 'Cancel restores the whole chain');
  await page.setViewportSize({ width: 1200, height: 800 });
  await page.waitForFunction(() => document.querySelector('canvas').clientWidth > 900);
  await page.locator('.timeline-feature').first().dblclick();
  await value(page).fill('20');
  await page.locator('#plane-ok').click();
  await waitAccepted(page, 2);
  assert.deepEqual((await patches(page)).map(({ center }) => center[2]), [20, 25]);
  await undoButton(page).click();
  await waitAccepted(page, 2);
  assert.deepEqual((await patches(page)).map(({ center }) => center[2]), [10, 15]);
  await redoButton(page).click();
  await waitAccepted(page, 2);
  assert.deepEqual((await patches(page)).map(({ center }) => center[2]), [20, 25]);
}

async function exerciseReferenceReset(page) {
  await construct(page, 'Offset Plane');
  await page.locator('.plane-row[data-plane="XY"]').click();
  await waitPreview(page, (feature) => feature.distance === 10);
  await page.getByRole('button', { name: 'Clear Plane', exact: true }).click();
  assert.equal(await panel(page).isVisible(), true, 'clearing a required reference keeps the command alive');
  assert.equal(await chip(page, 0).innerText(), 'Select');
  assert.equal(await page.locator('#plane-ok').isDisabled(), true);
  assert.deepEqual(await patches(page), []);
  await page.locator('.plane-row[data-plane="XY"]').click();
  await waitPreview(page, (feature) => feature.distance === 10);
  await page.locator('#plane-method').selectOption('midplane');
  assert.equal(await panel(page).isVisible(), true, 'changing method keeps the command alive');
  assert.equal(await page.locator('#plane-title').innerText(), 'MIDPLANE');
  await page.locator('.plane-row[data-plane="XY"]').click();
  await page.locator('.plane-row[data-plane="YZ"]').click();
  await waitPlaneDraft(page, 'midplane');
  await press(page, 'Enter');
  await waitAccepted(page, 1);
  await undoButton(page).click();
  await waitAccepted(page, 0);
}

// Construction pick distances must use the ray origin, which is off the eye in face views.
async function exerciseOrthographicConstruction(page, mode) {
  await createBox(page, { a: [0, 0], b: [40, 30], height: 20 });
  await waitAccepted(page, 1);
  await construct(page, 'Offset Plane');
  await page.locator('.plane-row[data-plane="XY"]').click();
  await value(page).fill('20.01');
  await waitPlaneDraft(page, 'offset');
  await press(page, 'Enter');
  await waitAccepted(page, 2);
  await fitButton(page).click();
  await page.locator('.viewcube-face[data-face="Top"] [data-key="0,0,1"]').click();
  await page.waitForFunction(() => document.querySelector('canvas').dataset.projection === 'orthographic');
  await page.waitForTimeout(450);
  // Pan far enough that the eye-to-point distance differs materially from ray depth.
  const canvas = await page.locator('canvas').boundingBox();
  const start = { x: canvas.x + 70, y: canvas.y + canvas.height - 70 };
  await page.mouse.move(start.x, start.y);
  await page.mouse.down({ button: 'middle' });
  await page.mouse.move(start.x - 180, start.y - 80, { steps: 10 });
  await page.mouse.up({ button: 'middle' });
  assert.equal(await page.locator('canvas').getAttribute('data-projection'), 'orthographic');

  await page.getByRole('button', { name: 'Create Box', exact: true }).click();
  await expectTool(page, 'plane');
  const at = await hover(page, [30, 20, 20.01]);
  const pick = JSON.parse(await page.locator('#viewport').getAttribute('data-planes')).find(({ id }) => id === 'f2');
  assert.ok(pick, 'the construction patch is visible');
  await page.mouse.click(at.x, at.y);
  await expectTool(page, 'corner');
  assert.match(await page.locator('#placement-chip').innerText(), /Plane 1/, 'a construction plane just above the face wins by ray depth, even off-centre');
  await press(page, 'Escape');
  await page.locator('.cplane-row').getByRole('button', { name: /visibility$/ }).click();

  await construct(page, 'Plane Through Three Points');
  for (const [index, point] of [[40, 0, 20], [40, 30, 20], [0, 30, 20]].entries()) {
    await pickAt(page, point);
    assert.notEqual(await chip(page, index).innerText(), 'Select', 'a visible top vertex remains pickable after orthographic pan');
  }
  await waitPlaneDraft(page, 'threePoints');
  assert.deepEqual(await previewPlane(page), { axis: 'z', sign: 1, offset: 20 });
  await press(page, 'Escape');
  await construct(page, 'Plane at Angle');
  await pickAt(page, [20, 0, 20]);
  await waitPlaneDraft(page, 'angle');
  assert.equal(await chip(page, 0).innerText(), 'Edge · Box 1', 'visible top edge stays pickable in orthographic projection');
  await page.screenshot({ path: `.cache/${mode}-construction-ortho.png` });
  await press(page, 'Escape');
  await page.getByRole('button', { name: 'Home view', exact: true }).click();
  await page.waitForFunction(() => document.querySelector('canvas').dataset.projection === 'perspective');
  console.log(`PASS ${mode}: construction supports, vertices and edges after orthographic Top pan; Home returns to perspective`);
}

// Each group shares one document and is followed by a reload (the document is session-only).
export const SCENARIOS = {
  orthographic: [exerciseOrthographicConstruction],
  reset: [exerciseReferenceReset],
  chain: [exerciseChainedPreview],
  offset: [exercisePlaneOnly, exerciseOffsetEditing],
  support: [exerciseSupport],
  methods: [exerciseMethods],
  cylinder: [exerciseCylinder],
};

export async function exerciseConstruction(page, mode = 'development', only = null) {
  for (const [name, group] of Object.entries(SCENARIOS)) {
    if (only && only !== name) continue;
    for (const scenario of group) await scenario(page, mode);
    // Each scenario starts from the built-in values (a 10 mm Offset Plane): what the last one committed is remembered across
    // reloads (remembered.js), so it is cleared, as in a clean browser profile.
    await page.evaluate(() => { localStorage.removeItem('idea-foundry.last-values'); localStorage.removeItem('idea-foundry.view-preferences'); });
    await page.reload();
    await page.waitForSelector('#status[data-state="ready"]', { timeout: 60000 });
  }
}
