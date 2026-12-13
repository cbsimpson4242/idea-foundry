import assert from 'node:assert/strict';
import { createProjector } from './projection.js';
import { expectTool, pickPlane, pointerTo } from './box-tool-browser.js';
import { planePoint } from '../src/frames.js';
import { stepFixtures } from './asset-fixtures.js';
import { chooseFile } from './asset-mesh-browser.js';
import { originPlane } from './origin-pick.js';

// Inspect > Measure with the real mouse and keyboard. exerciseInspect() uses a fresh document with a cylinder (curved
// face, circular rims) and a 30 x 20 x 25 box; exerciseInspectSketches() uses sketch-only documents. Measure is
// read-only, so the document, its history and the user's own selection must come out exactly as they went in. State
// is read from `#viewport[data-measure]`, `#status[data-measuring]` and the panel itself. Row ids are
// '<section>.<key>': `results.*` for what relates the selections and `s1.*`, `s2.*` for each selection's own properties.
const PREFS = 'idea-foundry.measure';
// An empty Analysis folder: no rows, no text and no caret (nothing to expand).
const analysisEmpty = async (page, message) => {
  assert.equal(await page.locator('.analysis-row').count(), 0, message);
  assert.equal(await page.locator('#browser-analysis .tree-twist').isVisible(), false, `${message}: no caret`);
  assert.doesNotMatch(await page.locator('#browser').innerText(), /No saved analyses/, `${message}: no hint text`);
};
const status = (page) => page.locator('#status');
const panel = (page) => page.locator('#measure-panel');
const features = async (page) => JSON.parse(await status(page).getAttribute('data-features') || '[]');
const measureState = (page) => page.locator('#viewport').evaluate((element) => JSON.parse(element.dataset.measure || 'null'));
const ready = (page) => page.waitForFunction(() => document.querySelector('#status').dataset.state === 'ready', null, { timeout: 15000 });
const isActive = (page) => page.evaluate(() => document.querySelector('#status').dataset.measuring === 'true');
const waitActive = (page, expected) => page.waitForFunction((value) => (document.querySelector('#status').dataset.measuring === 'true') === value, expected, { timeout: 5000 });
const waitSelection = (page, labels) => page.waitForFunction((expected) => {
  const state = JSON.parse(document.querySelector('#viewport').dataset.measure || 'null');
  return state && state.selection.join('|') === expected.join('|') && state.state !== 'busy' && state.topology === 'ready';
}, labels, { timeout: 15000 });
const waitFocus = (page, expected) => page.waitForFunction((value) => JSON.parse(document.querySelector('#viewport').dataset.measure || 'null')?.focus === value, expected, { timeout: 5000 });
const waitHover = (page, expected) => page.waitForFunction((value) => JSON.parse(document.querySelector('#viewport').dataset.measure || 'null')?.hover === value, expected, { timeout: 5000 });
const rows = async (page) => (await measureState(page)).rows;
const world = async (page, point) => (await createProjector(page))(point);
async function hover(page, point) {
  const at = await world(page, point);
  await page.mouse.move(at.x - 3, at.y - 2);
  await page.mouse.move(at.x, at.y);
  return at;
}
async function click(page, point) {
  const at = await hover(page, point);
  await page.mouse.click(at.x, at.y);
  return at;
}
const near = (actual, expected, tolerance, message) => assert.ok(Math.abs(actual - expected) <= tolerance, `${message}: ${actual} vs ${expected}`);
const accepted = (page, count) => page.waitForFunction((expected) => {
  const s = document.querySelector('#status');
  return s.dataset.state === 'ready' && s.dataset.editing === 'false' && JSON.parse(s.dataset.features || '[]').length === expected;
}, count, { timeout: 15000 });
const stored = (page) => page.evaluate((key) => JSON.parse(localStorage.getItem(key)), PREFS);
const focused = (page) => page.evaluate(() => ({ id: document.activeElement?.id ?? '', row: document.activeElement?.dataset?.row ?? '' }));

async function makeBox(page, a, b, count) {
  await page.getByRole('button', { name: 'Create Box', exact: true }).click();
  await pickPlane(page, 'XY');
  const start = await pointerTo(page, 'XY', a);
  await page.mouse.move(start.x, start.y);
  await page.mouse.click(start.x, start.y);
  await expectTool(page, 'size');
  const end = await pointerTo(page, 'XY', b);
  await page.mouse.move((start.x + end.x) / 2, (start.y + end.y) / 2);
  await page.mouse.move(end.x, end.y, { steps: 3 });
  await page.mouse.click(end.x, end.y);
  await expectTool(page, 'edit');
  await page.keyboard.press('Enter');
  await accepted(page, count);
}
async function makeModel(page) {
  await page.getByRole('button', { name: 'Create Cylinder', exact: true }).click();
  await pickPlane(page, 'XY');
  const centre = await pointerTo(page, 'XY', [10, 10]);
  await page.mouse.move(centre.x, centre.y);
  await page.mouse.click(centre.x, centre.y);
  await expectTool(page, 'size');
  const rim = await pointerTo(page, 'XY', [15, 10]);
  await page.mouse.move((centre.x + rim.x) / 2, (centre.y + rim.y) / 2);
  await page.mouse.move(rim.x, rim.y, { steps: 3 });
  await page.mouse.click(rim.x, rim.y);
  await expectTool(page, 'edit');
  await page.keyboard.press('Enter');
  await accepted(page, 1);
  await makeBox(page, [20, 0], [50, 20], 2);
  await page.mouse.move(8, 8);
}

export async function exerciseInspect(page, mode = 'development') {
  await page.evaluate((key) => localStorage.removeItem(key), PREFS);
  await page.reload();
  await page.waitForSelector('#status[data-state="ready"]', { timeout: 60000 });
  const measureButton = page.locator('#tool-measure');

  // 0. The ribbon button is the real command and starts disabled; the Inspect menu lists only what exists; the Browser's
  // Analysis folder is honest about holding nothing.
  assert.equal(await measureButton.isDisabled(), true, 'nothing to measure in an empty document');
  assert.equal(await page.locator('#inspect-menu-button').innerText().then((text) => /INSPECT/.test(text)), true);
  await page.locator('#inspect-menu-button').click();
  assert.equal(await page.locator('#inspect-menu').isVisible(), true);
  assert.deepEqual(await page.locator('#inspect-menu [role="menuitem"]').allInnerTexts(), ['Measure','Section Analysis','Interference','Center of Mass','Curvature Comb Analysis','Curvature Map Analysis','Environment Map Analysis','Isocurve Analysis','Zebra Analysis','Draft Analysis','Accessibility Analysis','Minimum Radius Analysis','Design Advice','Fastener Stack Analysis','Find Similar Components','Bill of Materials','Validate Imported Body…'], 'eighteen real commands plus contextual Validate, no placeholder items');
  assert.deepEqual(await page.locator('#inspect-menu [role="menuitemcheckbox"]').allInnerTexts(), ['Display Component Colors', 'Display Mesh Face Groups'], 'the two display toggles are checkable menu items');
  assert.equal(await page.locator('#inspect-menu-measure').isDisabled(), true);
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('#inspect-menu').isVisible(), false);
  await page.keyboard.press('i');
  assert.equal(await isActive(page), false, 'I does nothing without a body');
  assert.equal(await page.locator('#browser-analysis').innerText().then((text) => /Analysis/.test(text)), true);
  await analysisEmpty(page, 'the Analysis folder holds nothing');
  assert.equal(await page.locator('.analysis-row').count(), 0, 'no retained results are invented');

  await makeModel(page);
  const modelFeatures = await features(page);
  assert.equal(modelFeatures.length, 2);
  const volume = await status(page).getAttribute('data-volume');
  assert.equal(await measureButton.isEnabled(), true);
  assert.equal(await measureButton.getAttribute('aria-pressed'), 'false');
  await analysisEmpty(page, 'a document with bodies still has no retained analyses');
  const [cylinder, slab] = modelFeatures;
  const radius = cylinder.diameter / 2;
  near(radius, 5, 1e-9, 'the rim click made a 10 mm cylinder');
  for (const [name, actual, expected] of [['cylinder u', cylinder.u, 10], ['cylinder v', cylinder.v, 10], ['cylinder height', cylinder.height, 25], ['box u', slab.u, 20], ['box v', slab.v, 0],
    ['box length', slab.length, 30], ['box width', slab.width, 20], ['box height', slab.height, 25]]) near(actual, expected, 1e-9, `${name} as the model was drawn`);

  // 1. The user's own selection comes first: one idle face selection that Measure must not disturb.
  await click(page, [35, 10, 25]);
  await page.waitForFunction(() => document.querySelector('#viewport').dataset.selection === '["Body2 +z"]');

  // 2. Open from the Inspect menu. The existing face selection becomes the first measurement; the same command is also the
  // ribbon button, I and Select. Leaving always returns the user's selection and focus untouched.
  await page.locator('#inspect-menu-button').click();
  assert.equal(await page.locator('#inspect-menu-measure').isEnabled(), true);
  await page.locator('#inspect-menu-measure').click();
  await waitActive(page, true);
  assert.equal(await panel(page).isVisible(), true);
  assert.equal(await measureButton.getAttribute('aria-pressed'), 'true');
  await waitSelection(page, ['Face · Body2']);
  assert.equal((await rows(page))['s1.area'], '600.000 mm²', 'the preselected face is measured at once');
  assert.equal(await page.locator('#viewport').getAttribute('data-selection'), '[]', 'the idle face tint is hidden while measuring');
  assert.equal((await focused(page)).id, 'measure-panel', 'focus moves into the panel');
  await page.keyboard.press('Escape');
  await waitActive(page, false);
  assert.equal(await panel(page).isHidden(), true);
  assert.equal((await focused(page)).id, 'inspect-menu-button', 'focus returns to the Inspect menu button that opened it');
  await measureButton.click();
  await waitActive(page, true);
  await measureButton.click();
  await waitActive(page, false);
  await page.keyboard.press('i');
  await waitActive(page, true);
  await page.locator('#measure-close').click();
  await waitActive(page, false);
  await measureButton.click();
  await waitActive(page, true);
  await page.locator('#measure-done').click();
  await waitActive(page, false);
  assert.equal((await focused(page)).id, 'tool-measure', 'focus returns to the ribbon button that opened it');
  await page.keyboard.press('i');
  await waitActive(page, true);
  await page.locator('#select-tool').click();
  await waitActive(page, false);
  assert.equal(await page.locator('#viewport').getAttribute('data-selection'), '["Body2 +z"]', 'leaving Measure restores the user\'s own selection untouched');
  assert.deepEqual(await features(page), modelFeatures, 'Measure changed nothing in the document');

  // 2b. The Inspect menu works from the keyboard: Down opens it onto its first item, Esc closes it back onto its button,
  // Enter starts the command.
  await page.locator('#inspect-menu-button').focus();
  await page.keyboard.press('ArrowDown');
  assert.equal(await page.locator('#inspect-menu').isVisible(), true);
  assert.equal((await focused(page)).id, 'inspect-menu-measure');
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('#inspect-menu').isHidden(), true);
  assert.equal((await focused(page)).id, 'inspect-menu-button');
  assert.equal(await isActive(page), false);
  assert.equal(await page.locator('#viewport').getAttribute('data-selection'), '["Body2 +z"]', 'closing a menu with Esc does not clear the user\'s selection');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await waitActive(page, true);
  await waitSelection(page, ['Face · Body2']);
  await page.keyboard.press('Escape');
  await waitActive(page, false);
  assert.equal((await focused(page)).id, 'inspect-menu-button');

  // 3. I is a shortcut, not text: typing in a field never starts Measure.
  await page.evaluate(() => {
    const input = document.createElement('input');
    input.id = 'typing-probe';
    document.body.append(input);
    input.focus();
  });
  await page.keyboard.type('iii');
  assert.equal(await isActive(page), false, 'I typed into a field is just text');
  assert.equal(await page.locator('#typing-probe').inputValue(), 'iii');
  await page.evaluate(() => document.querySelector('#typing-probe').remove());
  await page.mouse.move(8, 8);

  // 4. Guards: while Measure is open Undo is out of reach. Another command stays available: starting it closes Measure (it is
  // read-only) and starts, as in Fusion (command flow, covered in command-flow-browser.js; this used to say no other command could start).
  await page.keyboard.press('i');
  await waitActive(page, true);
  await waitSelection(page, ['Face · Body2']);
  await page.locator('#measure-clear').click();
  await waitSelection(page, []);
  assert.equal(await page.locator('#viewport').getAttribute('data-selection'), '[]');
  for (const selector of ['#undo', '#redo']) assert.equal(await page.locator(selector).isDisabled(), true, `${selector} is disabled while measuring`);
  for (const selector of ['#tool-round', '#create-box', '#tool-plane']) assert.equal(await page.locator(selector).isEnabled(), true, `${selector} stays available: starting it closes Measure`);
  await page.keyboard.press('Control+z');
  assert.deepEqual(await features(page), modelFeatures, 'Ctrl+Z is inert while measuring');
  assert.equal(await isActive(page), true);
  await page.keyboard.press('i');
  assert.equal(await isActive(page), true, 'I while measuring keeps Measure open');

  // 5. A drag is not a click, middle-button navigation never picks, and empty space measures nothing.
  const canvasShot = () => page.locator('canvas').screenshot();
  const idle = await canvasShot();
  const from = await world(page, [35, 10, 25]);
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + 40, from.y + 30, { steps: 5 });
  await page.mouse.up();
  await page.mouse.move(8, 8);
  assert.deepEqual((await measureState(page)).selection, [], 'a press-drag-release does not pick');
  const camera0 = await page.locator('canvas').getAttribute('data-camera');
  await page.mouse.move(from.x, from.y);
  await page.mouse.down({ button: 'middle' });
  await page.mouse.move(from.x + 30, from.y + 20, { steps: 5 });
  await page.mouse.up({ button: 'middle' });
  assert.notEqual(await page.locator('canvas').getAttribute('data-camera'), camera0, 'middle-button pan still navigates while measuring');
  assert.deepEqual((await measureState(page)).selection, [], 'and it never picks');
  await page.getByRole('button', { name: 'Fit view' }).click();
  await page.mouse.move(8, 8);
  const corner = await page.locator('canvas').evaluate((canvas) => { const r = canvas.getBoundingClientRect(); return { x: r.left + 24, y: r.bottom - 70 }; });
  await page.mouse.click(corner.x, corner.y);
  assert.deepEqual((await measureState(page)).selection, [], 'empty space picks nothing');

  // 6. Faces: hover preview, click, exact area and Loop Length of a flat face; accessible names and live summary.
  const topAt = await hover(page, [35, 10, 25]);
  await waitHover(page, 'Face · Body2');
  await page.mouse.click(topAt.x, topAt.y);
  await waitSelection(page, ['Face · Body2']);
  let shown = await rows(page);
  assert.equal(shown['s1.type'], 'Planar face');
  assert.equal(shown['s1.area'], '600.000 mm²');
  assert.equal(shown['s1.loop'], '100.000 mm');
  assert.equal(await page.locator('[data-row="s1.loop"]').first().locator('.row-label').innerText(), 'Loop Length');
  assert.equal(await page.locator('#measure-sections [data-section="s1"] h3').innerText(), 'Selection 1');
  assert.equal(await page.locator('#measure-sections [data-section="results"]').count(), 0, 'one selection has no Results section');
  assert.match(await page.locator('#measure-live').textContent(), /Area 600\.000 mm²/, 'the live region announces the result');
  assert.match(await page.locator('[data-row="s1.area"] .measure-value').getAttribute('aria-label'), /^Area 600\.000 mm²\. Click to copy$/);
  await page.mouse.move(8, 8);
  await waitHover(page, null);
  assert.notEqual(Buffer.compare(idle, await canvasShot()), 0, 'the measured face is tinted and labelled in the viewport');
  assert.equal(await page.locator('#measure-label').isVisible(), true);
  assert.equal(await page.locator('#measure-label').innerText(), '600.000 mm²');

  // 7. Curved face and circular rim (the cylinder's), exact radius, diameter and a per-axis Center.
  await page.locator('#measure-clear').click();
  await waitSelection(page, []);
  // The wall point facing the default camera (azimuth -54.5 degrees), well away from the rim's single vertex.
  const facing = (-54.5 * Math.PI) / 180;
  const angled = (z) => [cylinder.u + radius * Math.cos(facing), cylinder.v + radius * Math.sin(facing), z];
  await click(page, angled(12));
  await waitSelection(page, ['Face · Body1']);
  shown = await rows(page);
  assert.equal(shown['s1.type'], 'Cylindrical face');
  assert.equal(shown['s1.radius'], '5.000 mm');
  assert.equal(shown['s1.diameter'], '10.000 mm');
  near(Number.parseFloat(shown['s1.area']), Math.PI * 10 * cylinder.height, 5e-3, 'cylinder wall area');
  near(Number.parseFloat(shown['s1.loop']), 2 * 2 * Math.PI * radius, 5e-3, 'two rims; the seam is not Loop Length');
  await page.locator('#measure-clear').click();
  await click(page, angled(cylinder.height));
  await waitSelection(page, ['Edge · Body1']);
  shown = await rows(page);
  assert.equal(shown['s1.type'], 'Circle');
  assert.equal(shown['s1.radius'], '5.000 mm');
  near(Number.parseFloat(shown['s1.length']), 2 * Math.PI * radius, 5e-3, 'circumference');
  assert.deepEqual([shown['s1.cx'], shown['s1.cy'], shown['s1.cz']], [cylinder.u, cylinder.v, cylinder.height].map((value) => `${value.toFixed(3)} mm`), 'Center has one row per axis');

  // 8. Straight edge, then points: Position X/Y/Z per selection, Minimum Distance, optional global XYZ Delta with axis legs,
  // the angle at the second of three with its arc, and a fourth point starting again.
  await page.locator('#measure-clear').click();
  await click(page, [35, 0, 25]);
  await waitSelection(page, ['Edge · Body2']);
  shown = await rows(page);
  assert.equal(shown['s1.type'], 'Line');
  assert.equal(shown['s1.length'], '30.000 mm');
  assert.equal(shown['s1.radius'], undefined, 'a straight edge has no radius');
  await page.locator('#measure-clear').click();
  await click(page, [50, 0, 25]);
  await waitSelection(page, ['Vertex · Body2']);
  shown = await rows(page);
  assert.deepEqual([shown['s1.px'], shown['s1.py'], shown['s1.pz']], ['50.000 mm', '0.000 mm', '25.000 mm']);
  assert.equal(await page.locator('#measure-sections [data-section="results"]').count(), 0);
  await click(page, [20, 0, 25]);
  await waitSelection(page, ['Vertex · Body2', 'Vertex · Body2']);
  shown = await rows(page);
  assert.equal(shown['results.distance'], '30.000 mm');
  assert.equal(shown['results.dx'], undefined, 'XYZ Delta is off until chosen');
  assert.deepEqual([shown['s1.px'], shown['s2.px']], ['50.000 mm', '20.000 mm'], 'each point keeps its own position beside the Results');
  assert.equal(await page.locator('#measure-layer .measure-axis').count(), 0);
  assert.equal(await page.locator('#measure-label').innerText(), '30.000 mm');
  await page.locator('#measure-delta').selectOption('global');
  await page.waitForFunction(() => JSON.parse(document.querySelector('#viewport').dataset.measure).rows['results.dx'] === '-30.000 mm');
  shown = await rows(page);
  assert.deepEqual([shown['results.dy'], shown['results.dz']], ['0.000 mm', '0.000 mm']);
  assert.equal(await page.locator('#measure-layer .measure-axis-x').count(), 1, 'the X leg is drawn; zero-length legs are not');
  assert.equal(await page.locator('#measure-layer .measure-axis-y, #measure-layer .measure-axis-z').count(), 0);
  await click(page, [20, 0, 0]);
  await waitSelection(page, ['Vertex · Body2', 'Vertex · Body2', 'Vertex · Body2']);
  shown = await rows(page);
  assert.equal(shown['results.angle'], '90.000°', 'angle at the second vertex');
  assert.equal(await page.locator('#measure-layer .measure-arc').count(), 1, 'the three-point angle arc is drawn');
  assert.equal(await page.locator('#measure-sections [data-section="s3"]').count(), 1);
  await click(page, [50, 0, 0]);
  await waitSelection(page, ['Vertex · Body2']);
  assert.equal((await rows(page))['s1.pz'], '0.000 mm', 'a fourth vertex starts a new measurement');
  assert.equal(await page.locator('#measure-layer .measure-arc').count(), 0);
  assert.equal(await page.locator('#measure-delta').inputValue(), 'global');

  // 9. A point and a bounded face; two faces that touch (each keeps its own area); hovering a result shows it on the model.
  await page.locator('#measure-clear').click();
  await click(page, [35, 10, 25]);
  await click(page, [20, 0, 0]);
  await waitSelection(page, ['Face · Body2', 'Vertex · Body2']);
  shown = await rows(page);
  assert.equal(shown['results.distance'], '25.000 mm');
  assert.equal(shown['results.dz'], undefined, 'XYZ Delta is for point pairs only');
  assert.equal(shown['s1.area'], '600.000 mm²', 'the face keeps its properties beside the point');
  assert.equal(shown['s2.pz'], '0.000 mm');
  assert.equal(await page.locator('#measure-layer .measure-line').count(), 1, 'the minimum distance is the default overlay');
  assert.equal(await page.locator('#measure-layer .measure-line-focus').count(), 0);
  await page.locator('[data-row="results.distance"] .measure-value').hover();
  await waitFocus(page, 'results.distance');
  assert.equal(await page.locator('#measure-layer .measure-line-focus').count(), 1, 'hovering a result highlights its segment');
  assert.ok(await page.locator('#measure-layer .measure-dot-focus').count() >= 1);
  await page.locator('[data-row="s1.area"] .measure-value').hover();
  await waitFocus(page, 's1.area');
  assert.equal(await page.locator('#measure-layer .measure-line-focus').count(), 0, 'a face property highlights the face, not a segment');
  await page.mouse.move(8, 8);
  await waitFocus(page, null);
  await page.locator('[data-row="results.distance"] .measure-value').focus();
  await waitFocus(page, 'results.distance');
  assert.equal(await page.locator('#measure-layer .measure-line-focus').count(), 1, 'keyboard focus highlights it too');
  await page.locator('[data-row="results.distance"] .measure-value').blur();
  await waitFocus(page, null);
  await page.locator('#measure-clear').click();
  await click(page, [35, 10, 25]);
  await click(page, [35, 0, 12]);
  await waitSelection(page, ['Face · Body2', 'Face · Body2']);
  shown = await rows(page);
  assert.equal(shown['results.distance'], '0.000 mm');
  assert.equal(shown['results.relation'], 'The shapes touch or intersect');
  assert.equal(shown['results.angle'], '90.000°');
  assert.deepEqual([shown['s1.area'], shown['s2.area']], ['600.000 mm²', '750.000 mm²'], 'both faces keep their own exact areas');
  assert.equal(await page.locator('#measure-sections [data-section]').count(), 3);
  await page.locator('#measure-clear').click();
  await click(page, angled(12));
  await click(page, [35, 0, 12]);
  await waitSelection(page, ['Face · Body1', 'Face · Body2']);
  shown = await rows(page);
  assert.equal(shown['results.distance'], `${(Math.hypot(slab.u - cylinder.u, slab.v - cylinder.v) - radius).toFixed(3)} mm`, 'curved wall to the bounded box face: the exact distance from the nearest box corner');
  assert.equal(shown['results.center'], undefined, 'a curved face has no circular measurements');

  // 9b. Two circular edges: Minimum, Center and Maximum Distance, each shown on the model while hovered.
  await page.locator('#measure-clear').click();
  await click(page, angled(cylinder.height));
  await click(page, angled(0));
  await waitSelection(page, ['Edge · Body1', 'Edge · Body1']);
  shown = await rows(page);
  assert.equal(shown['results.distance'], '25.000 mm');
  assert.equal(shown['results.center'], '25.000 mm');
  assert.equal(shown['results.maximum'], `${Math.hypot(2 * radius, cylinder.height).toFixed(3)} mm`, 'maximum between two complete circles');
  assert.deepEqual([shown['s1.radius'], shown['s2.radius']], ['5.000 mm', '5.000 mm']);
  assert.equal(await page.locator('#measure-layer .measure-line').count(), 1);
  await page.locator('[data-row="results.center"] .measure-value').hover();
  await waitFocus(page, 'results.center');
  assert.equal(await page.locator('#measure-layer .measure-line-center.measure-line-focus').count(), 1);
  await page.locator('[data-row="results.maximum"] .measure-value').hover();
  await waitFocus(page, 'results.maximum');
  assert.equal(await page.locator('#measure-layer .measure-line-maximum.measure-line-focus').count(), 1);
  assert.equal(await page.locator('#measure-label').innerText(), shown['results.maximum']);
  await page.mouse.move(8, 8);
  await waitFocus(page, null);

  // 10. Bodies mode: only whole bodies are pickable, with volume, surface area and no invented mass; Geometry mode never
  // falls back to a body; the Components filter is a real choice (exercised by the component-inspect suite).
  await page.locator('#measure-clear').click();
  assert.equal(await page.locator('#measure-mode option[value="component"]').evaluate((option) => option.disabled), false, 'the Components filter is available');
  for (const point of [[35, 10, 25], [30, 5, 25], [38, 0, 12]]) {
    await hover(page, point);
    const state = await measureState(page);
    assert.ok(state.hover === null || !/^Body\d$/.test(state.hover), `geometry mode hovers geometry, not a body (${state.hover})`);
  }
  await page.locator('#measure-mode').selectOption('body');
  assert.equal((await measureState(page)).mode, 'body');
  await click(page, [50, 0, 25]); // exactly on a vertex: in Bodies mode it is still just the body
  await waitSelection(page, ['Body2']);
  shown = await rows(page);
  assert.equal(shown['s1.volume'], '15000.000 mm³');
  assert.equal(shown['s1.area'], '3700.000 mm²');
  assert.equal(shown['s1.faces'], '6');
  assert.match(shown['s1.mass'], /material/);
  assert.match(await page.locator('[data-section="s1"] .section-note').innerText(), /Idea Foundry addition, not part of Fusion Measure/);
  assert.equal(await page.locator('#measure-snaps').isDisabled(), true, 'snap points do not apply to bodies');
  await page.locator('#measure-clear').click();
  await click(page, angled(12));
  await click(page, [35, 10, 25]);
  await waitSelection(page, ['Body1', 'Body2']);
  shown = await rows(page);
  near(Number.parseFloat(shown['results.distance']), Math.hypot(Math.max(slab.u - cylinder.u, 0, cylinder.u - (slab.u + slab.length)), Math.max(slab.v - cylinder.v, 0, cylinder.v - (slab.v + slab.width))) - radius, 5e-3, 'minimum distance between two solids');
  assert.equal(shown['s1.volume'].replace(/ .*/, '') !== shown['s2.volume'].replace(/ .*/, ''), true, 'each body keeps its own volume');
  await page.getByRole('button', { name: 'Remove Selection 1', exact: true }).click();
  await waitSelection(page, ['Body2']);
  assert.equal((await rows(page))['s1.volume'], '15000.000 mm³', 'removing one selection keeps and reindexes the other');

  await page.locator('#measure-clear').click();
  await page.locator('#measure-mode').selectOption('geometry');
  assert.equal(await page.locator('#measure-snaps').isDisabled(), false);

  // 11. Snap points: midpoints, arc centres and flat-face centres become pickable points. Ctrl/Cmd locks the hovered body's
  // snap set; Shift hides the snap points.
  await page.locator('#measure-snaps').check();
  const midAt = await hover(page, [35, 0, 25]);
  await waitHover(page, 'Midpoint · Body2');
  assert.ok(await page.locator('#measure-layer .measure-snap').count() > 10, 'snap points are drawn');
  await page.keyboard.down('Shift');
  await page.waitForFunction(() => JSON.parse(document.querySelector('#viewport').dataset.measure).modifiers.shift === true);
  assert.equal(await page.locator('#measure-layer .measure-snap').count(), 0, 'Shift hides the snap points');
  await waitHover(page, 'Edge · Body2');
  await page.keyboard.up('Shift');
  await waitHover(page, 'Midpoint · Body2');
  assert.ok(await page.locator('#measure-layer .measure-snap').count() > 10, 'releasing Shift brings them back');
  await page.keyboard.down('Control');
  await page.waitForFunction(() => JSON.parse(document.querySelector('#viewport').dataset.measure).lock !== null);
  assert.match((await measureState(page)).lock, /^body:/, 'Ctrl locks the snap set to the hovered body');
  await page.mouse.move(midAt.x + 12, midAt.y + 12);
  assert.equal((await measureState(page)).hover, 'Midpoint · Body2', 'a locked snap set keeps its target beyond the usual snap distance');
  const viewportBox = await page.locator('#viewport').boundingBox();
  await page.mouse.move(viewportBox.x + viewportBox.width - 6, viewportBox.y + viewportBox.height - 6);
  await waitHover(page, null);
  assert.match((await measureState(page)).lock, /^body:/, 'leaving the snap reach preserves the locked set');
  await page.mouse.move(midAt.x, midAt.y);
  await page.keyboard.up('Control');
  await page.waitForFunction(() => JSON.parse(document.querySelector('#viewport').dataset.measure).lock === null);
  await hover(page, [35, 0, 25]);
  await waitHover(page, 'Midpoint · Body2');
  await page.mouse.click(midAt.x, midAt.y);
  await click(page, [20, 0, 0]);
  await waitSelection(page, ['Midpoint · Body2', 'Vertex · Body2']);
  shown = await rows(page);
  assert.equal(shown['results.distance'], `${Math.hypot(15, 25).toFixed(3)} mm`);
  assert.deepEqual([shown['results.dx'], shown['results.dy'], shown['results.dz']], ['-15.000 mm', '0.000 mm', '-25.000 mm'], 'XYZ Delta between a snap point and a vertex (Global stays chosen)');
  assert.equal(await page.locator('#measure-layer .measure-axis').count(), 2, 'X and Z legs are drawn');
  await page.locator('#measure-clear').click();
  await click(page, [35, 10, 25]);
  await waitSelection(page, ['Face centre · Body2']);
  await page.locator('#measure-snaps').uncheck();
  await page.locator('#measure-clear').click();
  await click(page, [35, 10, 25]);
  await waitSelection(page, ['Face · Body2']);

  // 12. Precision (including All Decimals), secondary units, click-to-copy and keyboard copy, remembered across a reload.
  await page.locator('#measure-precision').selectOption('1');
  await page.locator('#measure-secondary').selectOption('in');
  await page.waitForFunction(() => JSON.parse(document.querySelector('#viewport').dataset.measure).rows['s1.area'] === '600.0 mm²');
  assert.equal(await page.locator('#measure-sections [data-row="s1.area"] small').innerText(), '0.9 in²');
  assert.deepEqual(await stored(page), { precision: 1, secondary: 'in', delta: 'global' });
  await page.locator('#measure-secondary').selectOption('cm');
  await page.waitForFunction(() => JSON.parse(document.querySelector('#viewport').dataset.measure).secondary['s1.area'] === '6.0 cm²');
  await page.locator('#measure-secondary').selectOption('ft');
  await page.waitForFunction(() => /ft²$/.test(JSON.parse(document.querySelector('#viewport').dataset.measure).secondary['s1.area'] ?? ''));
  await page.locator('#measure-precision').selectOption('all');
  await page.waitForFunction(() => JSON.parse(document.querySelector('#viewport').dataset.measure).rows['s1.area'] !== '600.0 mm²');
  shown = await rows(page);
  assert.match(shown['s1.area'], /^(600|599\.9{6,}\d*|600\.0{6,}\d*) mm²$/, 'All Decimals prints every digit the exact area holds, without an exponent');
  assert.equal((await stored(page)).precision, 'all');
  await page.locator('#measure-precision').selectOption('1');
  await page.locator('#measure-secondary').selectOption('in');
  await page.waitForFunction(() => JSON.parse(document.querySelector('#viewport').dataset.measure).rows['s1.area'] === '600.0 mm²');
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']).catch(() => {});
  await page.locator('#measure-sections [data-row="s1.area"] .measure-value').click();
  await page.waitForFunction(() => document.querySelector('#measure-panel').dataset.lastCopied === '600.0 mm²');
  assert.equal(await page.locator('#measure-sections [data-row="s1.area"] .measure-value').getAttribute('data-copied'), 'true');
  const clipboard = await page.evaluate(() => navigator.clipboard.readText().catch(() => null));
  if (clipboard !== null) assert.equal(clipboard, '600.0 mm²', 'the clicked value is on the clipboard');
  await page.locator('#measure-sections [data-row="s1.loop"] .measure-value').focus();
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => document.querySelector('#measure-panel').dataset.lastCopied === '100.0 mm');
  assert.equal((await focused(page)).row, 's1.loop', 'copying from the keyboard keeps focus on the value');
  await page.keyboard.press('Space');
  await page.waitForFunction(() => document.querySelector('#measure-panel').dataset.lastCopied === '100.0 mm');

  // 13. Overlay: pointer-transparent, readable, outside the ViewCube and panel, and it follows orbit, pan and zoom.
  await page.locator('#measure-clear').click();
  await click(page, [50, 0, 25]);
  await click(page, [20, 0, 25]);
  await waitSelection(page, ['Vertex · Body2', 'Vertex · Body2']);
  const probe = () => page.evaluate(() => {
    const layer = document.querySelector('#measure-layer');
    const line = layer.querySelector('.measure-line');
    const label = document.querySelector('#measure-label');
    const rect = (element) => element.getBoundingClientRect();
    const viewport = rect(document.querySelector('#viewport'));
    const [x1, y1, x2, y2] = line.getAttribute('d').match(/-?\d+(\.\d+)?/g).map(Number);
    const apart = (a, b) => a.right <= b.left || b.right <= a.left || a.bottom <= b.top || b.bottom <= a.top;
    const labelBox = rect(label);
    return {
      line: [viewport.left + x1, viewport.top + y1, viewport.left + x2, viewport.top + y2], text: label.textContent,
      inside: labelBox.left >= viewport.left && labelBox.right <= viewport.right && labelBox.top >= viewport.top && labelBox.bottom <= viewport.bottom,
      clearOfPanel: apart(labelBox, rect(document.querySelector('#measure-panel'))), clearOfCube: apart(labelBox, rect(document.querySelector('.viewcube'))),
      noPointer: [layer, label, line, ...layer.querySelectorAll('*')].every((element) => getComputedStyle(element).pointerEvents === 'none'),
      under: document.elementFromPoint(labelBox.left + labelBox.width / 2, labelBox.top + labelBox.height / 2)?.tagName,
    };
  });
  const endpoints = async (before) => {
    const project = await createProjector(page);
    const [a, b] = [project([50, 0, 25]), project([20, 0, 25])];
    return [a.x, a.y, b.x, b.y].map((value, index) => Math.abs(value - before.line[index]));
  };
  let overlay = await probe();
  assert.equal(overlay.text, '30.0 mm', 'the label follows the remembered precision');
  assert.ok(overlay.inside && overlay.clearOfPanel && overlay.clearOfCube, 'the label stays on the canvas and clear of the panel and ViewCube');
  assert.equal(overlay.noPointer, true, 'overlays never take the pointer');
  assert.equal(overlay.under, 'CANVAS', 'the pointer reaches the model through the label');
  (await endpoints(overlay)).forEach((error) => assert.ok(error < 3, `the segment starts on the projected vertices (${error}px)`));
  const camera = await page.locator('canvas').getAttribute('data-camera');
  const centre = await page.evaluate(() => { const r = document.querySelector('canvas').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; });
  await page.mouse.move(centre.x, centre.y);
  await page.mouse.wheel(0, -300);
  await page.waitForFunction((previous) => document.querySelector('canvas').dataset.camera !== previous, camera);
  overlay = await probe();
  (await endpoints(overlay)).forEach((error) => assert.ok(error < 3, `after zooming the segment still starts on the vertices (${error}px)`));
  assert.ok(overlay.inside && overlay.clearOfPanel && overlay.clearOfCube);
  assert.deepEqual((await measureState(page)).selection, ['Vertex · Body2', 'Vertex · Body2'], 'navigation keeps the measurement');
  await page.screenshot({ path: `.cache/${mode}-measure.png` });
  await page.getByRole('button', { name: 'Fit view' }).click();
  await page.mouse.move(8, 8);

  // 13b. Rapid picks, Clear and re-picks: only the newest answer is ever shown (no stale numbers from superseded requests).
  await page.locator('#measure-clear').click();
  const topFace = await hover(page, [35, 10, 25]);
  await page.mouse.click(topFace.x, topFace.y);
  const sideFace = await hover(page, [35, 0, 12]);
  await page.mouse.click(sideFace.x, sideFace.y);
  await page.locator('#measure-clear').click();
  const wall = await hover(page, angled(12));
  await page.mouse.click(wall.x, wall.y);
  await page.locator('#measure-clear').click();
  const last = await hover(page, [35, 10, 25]);
  await page.mouse.click(last.x, last.y);
  await waitSelection(page, ['Face · Body2']);
  shown = await rows(page);
  assert.equal(shown['s1.area'], '600.0 mm²', 'the newest pick wins');
  assert.equal(shown['s2.area'], undefined, 'nothing from the superseded pair remains');
  assert.equal(shown['results.distance'], undefined);
  assert.equal(shown['s1.radius'], undefined, 'nothing from the cleared cylinder wall remains');
  await page.waitForTimeout(300); // let any late replies arrive: they must not change the result
  assert.deepEqual(await measureState(page).then((state) => [state.selection, state.rows['s1.area'], state.rows['s2.area']]), [['Face · Body2'], '600.0 mm²', undefined]);

  // 14. Short and compact windows: header and footer stay reachable, the body scrolls, and every control can be reached.
  const layout = () => page.evaluate(() => {
    const box = document.querySelector('#measure-panel').getBoundingClientRect();
    const cube = document.querySelector('.viewcube').getBoundingClientRect();
    const view = document.querySelector('#viewport').getBoundingClientRect();
    const close = document.querySelector('#measure-done').getBoundingClientRect();
    const hit = document.elementFromPoint(close.left + close.width / 2, close.top + close.height / 2);
    const x = document.querySelector('#measure-close').getBoundingClientRect();
    const xHit = document.elementFromPoint(x.left + x.width / 2, x.top + x.height / 2);
    const body = document.querySelector('.measure-body');
    return {
      inside: box.left >= view.left && box.right <= view.right && box.top >= view.top && box.bottom <= view.bottom,
      clearOfCube: box.right <= cube.left || box.left >= cube.right || box.top >= cube.bottom - 1 || box.bottom <= cube.top, closeVisible: close.bottom <= view.bottom && close.top >= box.top && hit?.id === 'measure-done',
      headerVisible: x.top >= view.top && x.top >= box.top && xHit?.id === 'measure-close',
      noSideScroll: body.scrollWidth <= body.clientWidth + 1,
    };
  });
  for (const [width, height] of [[1200, 420], [420, 700], [420, 520]]) {
    await page.setViewportSize({ width, height });
    await page.waitForFunction(() => document.querySelector('canvas').clientWidth === document.querySelector('#viewport').clientWidth);
    const result = await layout();
    assert.deepEqual(result, { inside: true, clearOfCube: true, closeVisible: true, headerVisible: true, noSideScroll: true }, `Measure panel layout at ${width}x${height}`);
    for (const selector of ['#measure-mode', '#measure-precision', '#measure-secondary', '#measure-delta', '#measure-snaps']) {
      await page.locator(selector).scrollIntoViewIfNeeded();
      assert.equal(await page.locator(selector).evaluate((element) => {
        const box = element.getBoundingClientRect();
        const area = document.querySelector('.measure-body').getBoundingClientRect();
        return box.width > 0 && box.top >= area.top - 1 && box.bottom <= area.bottom + 1;
      }), true, `${selector} can be scrolled fully into the panel body at ${width}x${height}`);
    }
    assert.deepEqual(await layout(), { inside: true, clearOfCube: true, closeVisible: true, headerVisible: true, noSideScroll: true }, `Header and footer stay put after scrolling at ${width}x${height}`);
  }
  await page.setViewportSize({ width: 1200, height: 420 });
  await page.locator('.measure-body').evaluate((element) => { element.scrollTop = element.scrollHeight; });
  await page.locator('#measure-done').click();
  await waitActive(page, false);
  await page.setViewportSize({ width: 1200, height: 800 });
  await page.waitForFunction(() => document.querySelector('canvas').clientWidth > 900);

  // 15. After leaving: no residue, the document and history are untouched, the user's selection is as it was.
  assert.equal(await page.locator('#measure-layer').isHidden(), true);
  assert.equal(await page.locator('#measure-label').isHidden(), true);
  assert.equal(await page.locator('#viewport').getAttribute('data-measure'), null);
  assert.deepEqual(await features(page), modelFeatures);
  assert.equal(await status(page).getAttribute('data-volume'), volume);
  assert.equal(await page.locator('#viewport').getAttribute('data-selection'), '["Body2 +z"]');
  assert.equal(await page.locator('#undo').isEnabled(), true, 'the history is as it was');
  assert.equal(await page.locator('#redo').isDisabled(), true, 'Measure added no step to the history');
  assert.equal(await page.locator('.analysis-row').count(), 0, 'Measure retained nothing');
  await analysisEmpty(page, 'Measure keeps nothing in the Analysis folder');

  // 16. Extrude and Round still work afterwards, and an open edit disables Measure instead of losing it.
  await page.keyboard.press('e');
  await page.waitForSelector('#extrude-panel:not([hidden])');
  assert.equal(await measureButton.isDisabled(), true, 'Measure is unavailable during a pending Extrude');
  assert.equal(await page.locator('#inspect-menu-measure').isDisabled(), true);
  await page.keyboard.press('i');
  assert.equal(await isActive(page), false, 'I does not interrupt a pending edit');
  assert.equal(await page.locator('#extrude-panel').isVisible(), true, 'the pending Extrude is neither committed nor discarded');
  await page.keyboard.press('Escape');
  await page.waitForSelector('#extrude-panel', { state: 'hidden' });
  await ready(page);
  assert.deepEqual(await features(page), modelFeatures);
  await click(page, [35, 0, 25]);
  await page.waitForFunction(() => JSON.parse(document.querySelector('#viewport').dataset.edges).length === 1);
  await page.keyboard.press('f');
  await page.waitForSelector('#round-panel:not([hidden])');
  assert.equal(await measureButton.isDisabled(), true);
  await page.keyboard.press('Escape');
  await page.waitForSelector('#round-panel', { state: 'hidden' });
  await ready(page);
  assert.deepEqual(await features(page), modelFeatures, 'nothing was committed by the Extrude or Round probes');

  // 16b. An edge or a body already selected in the editor becomes the first measurement, and is still selected afterwards.
  await click(page, [25, 0, 25]);
  await page.waitForFunction(() => JSON.parse(document.querySelector('#viewport').dataset.edges).length === 1);
  await page.keyboard.press('i');
  await waitActive(page, true);
  await waitSelection(page, ['Edge · Body2']);
  assert.equal((await rows(page))['s1.length'], '30.0 mm', 'the remembered precision applies');
  await page.keyboard.press('Escape');
  await waitActive(page, false);
  assert.equal(JSON.parse(await page.locator('#viewport').getAttribute('data-edges')).length, 1, 'the editor\'s edge selection survives Measure');
  await page.locator('.body-row').nth(1).click();
  await page.waitForFunction(() => document.querySelectorAll('.body-row[aria-selected="true"]').length === 1);
  await page.keyboard.press('i');
  await waitActive(page, true);
  await waitSelection(page, ['Body2']);
  // Fusion: a preselected body is the first selection, and hovering still picks whatever is under the pointer.
  assert.equal((await measureState(page)).mode, 'geometry', 'a selected body does not switch the filter to Bodies');
  assert.equal(await page.locator('#measure-mode option:checked').innerText(), 'Faces, Edges and Vertices');
  assert.equal((await rows(page))['s1.volume'], '15000.0 mm³');
  assert.equal((await measureState(page)).notice, '', 'one body maps exactly: nothing is reported as left out');
  // The cylinder's top rim, away from its seam vertex: an edge, highlighted and named before the click.
  await hover(page, [10, 5, 25]);
  await waitHover(page, 'Edge · Body1');
  assert.equal(await page.locator('#measure-layer .measure-edge-hover').count(), 1, 'the hovered edge is drawn highlighted');
  assert.equal(await page.locator('#measure-hint').innerText(), 'Edge · Body1 · click to measure', 'the hint says what a click would pick');
  await page.mouse.down();
  await page.mouse.up();
  await waitSelection(page, ['Body2', 'Edge · Body1']);
  shown = await rows(page);
  assert.equal(shown['results.distance'], '5.0 mm', 'the preselected body and the picked rim: the box starts 5 mm beyond the rim');
  near(Number.parseFloat(shown['s2.length']), 2 * Math.PI * radius, 0.05, 'the rim is measured as the edge it is');
  // A face under the pointer is a face, tinted before the click.
  await hover(page, [35, 10, 25]);
  await waitHover(page, 'Face · Body2');
  const slabId = await page.locator('.body-row').nth(1).getAttribute('data-body');
  await page.waitForFunction((body) => new RegExp(`^${body}\\|\\d+$`).test(document.querySelector('canvas').dataset.inspectHover ?? ''), slabId, { timeout: 5000 });
  assert.equal(await page.locator('#measure-hint').innerText(), 'Face · Body2 · click to measure');
  // A Browser body row picks that whole body while the filter is Faces, Edges and Vertices; the editor's selection is untouched.
  await page.locator('#measure-clear').click();
  await waitSelection(page, []);
  await page.locator('.body-row').nth(0).click();
  await waitSelection(page, ['Body1']);
  assert.equal((await measureState(page)).mode, 'geometry', 'a row pick leaves the filter alone');
  assert.equal(await page.locator('.body-row[aria-selected="true"]').count(), 1);
  assert.equal(await page.locator('.body-row').nth(1).getAttribute('aria-selected'), 'true', 'Measure never selects through the editor');
  // A filter chosen by hand lasts for that session only.
  await page.locator('#measure-mode').selectOption('body');
  await hover(page, [35, 10, 25]);
  await waitHover(page, 'Body2');
  await page.keyboard.press('Escape');
  await waitActive(page, false);
  await page.keyboard.press('i');
  await waitActive(page, true);
  await waitSelection(page, ['Body2']);
  assert.equal((await measureState(page)).mode, 'geometry', 'reopened Measure is back to Faces, Edges and Vertices');
  assert.equal(await page.locator('#measure-mode').inputValue(), 'geometry');
  await hover(page, [35, 0, 25]);
  await waitHover(page, 'Edge · Body2');
  await page.keyboard.press('Escape');
  await waitActive(page, false);
  assert.equal(await page.locator('.body-row[aria-selected="true"]').count(), 1, 'the editor\'s body selection survives Measure');
  assert.deepEqual(await features(page), modelFeatures);

  // 17. Preferences survive a reload (the document, being session-only, does not); an old { precision, inches } preference
  // migrates to the inch secondary unit; defaults return once nothing is stored.
  await page.reload();
  await page.waitForSelector('#status[data-state="ready"]', { timeout: 60000 });
  assert.equal(await page.locator('#measure-precision').inputValue(), '1');
  assert.equal(await page.locator('#measure-secondary').inputValue(), 'in');
  assert.equal(await page.locator('#measure-delta').inputValue(), 'global');
  await page.evaluate((key) => localStorage.setItem(key, JSON.stringify({ precision: 2, inches: true })), PREFS);
  await page.reload();
  await page.waitForSelector('#status[data-state="ready"]', { timeout: 60000 });
  assert.equal(await page.locator('#measure-precision').inputValue(), '2');
  assert.equal(await page.locator('#measure-secondary').inputValue(), 'in', 'the old inches switch becomes the inch secondary unit');
  assert.equal(await page.locator('#measure-delta').inputValue(), 'none');
  await page.evaluate((key) => localStorage.removeItem(key), PREFS);
  await page.reload();
  await page.waitForSelector('#status[data-state="ready"]', { timeout: 60000 });
  assert.equal(await page.locator('#measure-precision').inputValue(), '3', 'defaults return once the stored preference is gone');
  assert.equal(await page.locator('#measure-secondary').inputValue(), 'none');
}

// ---- Finished sketches -----------------------------------------------------------------------------------
const sketchPoint = async (page, plane, point) => (await createProjector(page))(planePoint(plane, ...point));
async function sketchClick(page, plane, point) {
  const at = await sketchPoint(page, plane, point);
  await page.keyboard.down('Alt');
  await page.mouse.click(at.x, at.y);
  await page.keyboard.up('Alt');
}
async function startSketch(page, plane = 'XY') {
  await page.getByRole('button', { name: 'Create Sketch', exact: true }).click();
  await originPlane(page, plane).click();
  await page.locator('#sketch-panel[data-phase="draw"]').waitFor();
}
async function finishSketch(page) {
  await page.getByRole('button', { name: 'Finish Sketch', exact: true }).click();
  await page.waitForFunction(() => !document.querySelector('#viewport').dataset.sketchPhase);
  await ready(page);
}
async function typedPoint(page, u, v) {
  await page.getByLabel('Sketch local X', { exact: true }).fill(String(u));
  await page.getByLabel('Sketch local Y', { exact: true }).fill(String(v));
  await page.locator('#sketch-enter').click();
}
async function drawRectangle(page, a, b) {
  await page.getByRole('button', { name: 'Rectangle', exact: true }).click();
  await sketchClick(page, 'XY', a);
  await sketchClick(page, 'XY', b);
}
async function drawCircle(page, centre, radius) {
  await page.getByRole('button', { name: 'Circle', exact: true }).click();
  await typedPoint(page, ...centre);
  // The circle's typed size is its diameter.
  await page.locator('#sketch-size').fill(String(2 * radius));
  await page.locator('#sketch-enter').click();
}

export async function exerciseInspectSketches(page, mode = 'development') {
  await page.reload();
  await page.waitForSelector('#status[data-state="ready"]', { timeout: 60000 });
  const measureButton = page.locator('#tool-measure');
  assert.equal(await measureButton.isDisabled(), true, 'no solid and no sketch: nothing to measure');

  // A sketch-only document: a 40 x 20 rectangle and a radius-12 circle, with no solid anywhere.
  await startSketch(page);
  await page.keyboard.press('i');
  assert.equal(await isActive(page), false, 'I does not start Measure inside the sketch editor');
  await drawRectangle(page, [0, 0], [40, 20]);
  await drawCircle(page, [-40, 10], 12);
  await finishSketch(page);
  const sketchFeatures = await features(page);
  assert.equal(sketchFeatures.length, 1);
  assert.equal(await measureButton.isEnabled(), true, 'a finished sketch is measurable without any solid');
  assert.equal(await page.locator('#inspect-menu-measure').isEnabled(), true);
  await page.mouse.move(8, 8);
  await page.keyboard.press('i');
  await waitActive(page, true);
  await page.waitForFunction(() => JSON.parse(document.querySelector('#viewport').dataset.measure).topology === 'ready', null, { timeout: 15000 });
  let state = await measureState(page);
  assert.equal(state.visible.bodies, 0, 'no solids');
  assert.equal(state.visible.profiles, 2, 'the rectangle and the circle are exact profile regions');
  assert.ok(state.visible.edges >= 5 && state.visible.vertices >= 4);
  assert.equal(await panel(page).isVisible(), true);

  // Profiles are picked by their actual regions: the rectangle, the circle, and nothing between them.
  await click(page, [20, 10, 0]);
  await waitSelection(page, ['Profile · Sketch 1']);
  let shown = await rows(page);
  assert.equal(shown['s1.type'], 'Sketch profile');
  assert.equal(shown['s1.area'], '800.000 mm²');
  assert.equal(shown['s1.loop'], '120.000 mm');
  await page.locator('#measure-clear').click();
  await click(page, [-34, 10, 0]); // inside the circle, away from its centre point and its rim
  await waitSelection(page, ['Profile · Sketch 1']);
  shown = await rows(page);
  near(Number.parseFloat(shown['s1.area']), Math.PI * 144, 5e-3, 'circle profile area');
  near(Number.parseFloat(shown['s1.loop']), 2 * Math.PI * 12, 5e-3, 'circle profile Loop Length');
  await page.locator('#measure-clear').click();
  await click(page, [54, 10, 0]); // the gap between the rectangle and the circle
  assert.deepEqual((await measureState(page)).selection, [], 'the empty plane between profiles is not a profile');

  // Two profiles: exact minimum distance, and each keeps its own area.
  await click(page, [20, 10, 0]);
  await click(page, [-34, 10, 0]);
  await waitSelection(page, ['Profile · Sketch 1', 'Profile · Sketch 1']);
  shown = await rows(page);
  assert.equal(shown['results.distance'], '28.000 mm', 'rectangle edge at x = 0 to circle edge at x = -28');
  assert.equal(shown['s1.area'], '800.000 mm²');
  near(Number.parseFloat(shown['s2.area']), Math.PI * 144, 5e-3, 'second profile keeps its own area');
  assert.equal(await page.locator('#measure-layer .measure-profile-selected').count(), 2, 'both selected regions are tinted');

  // Sketch curves and points: a line, a circle, a corner point.
  await page.locator('#measure-clear').click();
  await click(page, [20, 0, 0]);
  await waitSelection(page, ['Line · Sketch 1']);
  assert.equal((await rows(page))['s1.length'], '40.000 mm');
  await page.locator('#measure-clear').click();
  await click(page, [-40, 22, 0]);
  await waitSelection(page, ['Circle · Sketch 1']);
  shown = await rows(page);
  assert.equal(shown['s1.radius'], '12.000 mm');
  assert.deepEqual([shown['s1.cx'], shown['s1.cy'], shown['s1.cz']], ['-40.000 mm', '10.000 mm', '0.000 mm']);
  await page.locator('#measure-clear').click();
  await click(page, [0, 0, 0]);
  await page.waitForFunction(() => /^(Point|End point) · Sketch 1$/.test(JSON.parse(document.querySelector('#viewport').dataset.measure).selection[0] ?? ''));
  shown = await rows(page);
  assert.deepEqual([shown['s1.px'], shown['s1.py'], shown['s1.pz']], ['0.000 mm', '0.000 mm', '0.000 mm']);
  await page.locator('#measure-clear').click();
  await page.keyboard.press('Escape');
  await waitActive(page, false);
  assert.deepEqual(await features(page), sketchFeatures, 'Measure changed nothing in a sketch-only document');

  // Visibility is the Browser's real sketch eye: a hidden sketch is neither drawn, picked nor measured.
  await startSketch(page);
  await drawRectangle(page, [0, 40], [40, 60]);
  await finishSketch(page);
  assert.equal((await features(page)).length, 2);
  await page.mouse.move(8, 8);
  await page.keyboard.press('i');
  await waitActive(page, true);
  await page.waitForFunction(() => JSON.parse(document.querySelector('#viewport').dataset.measure).visible?.profiles === 3, null, { timeout: 15000 });
  await click(page, [20, 10, 0]);
  await waitSelection(page, ['Profile · Sketch 1']);
  await page.getByLabel('Show Sketch 1', { exact: true }).uncheck();
  await waitSelection(page, []);
  state = await measureState(page);
  assert.equal(state.visible.profiles, 1, 'only Sketch 2 remains pickable');
  assert.equal(await page.locator('#measure-layer .measure-profile-selected').count(), 0, 'the hidden sketch\'s selection is dropped');
  await click(page, [20, 10, 0]);
  assert.deepEqual((await measureState(page)).selection, [], 'a hidden sketch cannot be picked');
  await click(page, [20, 50, 0]);
  await waitSelection(page, ['Profile · Sketch 2']);
  assert.equal((await rows(page))['s1.area'], '800.000 mm²');
  await page.getByLabel('Show Sketch 2', { exact: true }).uncheck();
  await waitSelection(page, []);
  assert.match((await page.locator('#measure-hint').innerText()), /Nothing visible to measure/, 'with every sketch hidden the panel says so');
  await page.getByLabel('Show Sketch 1', { exact: true }).check();
  await page.getByLabel('Show Sketch 2', { exact: true }).check();
  await page.waitForFunction(() => JSON.parse(document.querySelector('#viewport').dataset.measure).visible?.profiles === 3);
  await click(page, [20, 10, 0]);
  await waitSelection(page, ['Profile · Sketch 1']);
  await page.keyboard.press('Escape');
  await waitActive(page, false);

  // A sketch behind a solid cannot be picked through it: the box surface in front wins.
  // Cover the existing first profile with a solid; all pointer targets stay in the current viewport.
  await makeBox(page, [0, 0], [40, 20], 3);
  await page.mouse.move(8, 8);
  await page.keyboard.press('i');
  await waitActive(page, true);
  await page.waitForFunction(() => { const s = JSON.parse(document.querySelector('#viewport').dataset.measure); return s.topology === 'ready' && s.visible.bodies === 1; }, null, { timeout: 15000 });
  await click(page, [20, 10, 0]);
  await page.waitForFunction(() => /^Face · Body\d$/.test(JSON.parse(document.querySelector('#viewport').dataset.measure).selection[0] ?? ''), null, { timeout: 15000 });
  await page.locator('#measure-clear').click();
  await click(page, [-34, 10, 0]);
  await waitSelection(page, ['Profile · Sketch 1']);
  near(Number.parseFloat((await rows(page))['s1.area']), Math.PI * 144, 5e-3, 'the uncovered circle profile remains measurable beside the solid');
  await page.keyboard.press('Escape');
  await waitActive(page, false);
  await analysisEmpty(page, 'Measure keeps nothing in the Analysis folder');
  await page.screenshot({ path: `.cache/${mode}-measure-sketch.png` });
}

// ---- An inserted part ---------------------------------------------------------------------------------------------------------
// A part brought in from outside (Insert > STEP here; a linked part is the same `import` feature carrying exact solids) is one
// component whose body is hovered and picked like any other: its edges, rim and faces under the real pointer, named with the
// component. Its Browser component row picks the whole part in Faces, Edges and Vertices, and with the part selected in the editor
// Measure opens with that one component (not its first two bodies and a "could not be mapped" notice) without changing the filter.
export async function exerciseInspectInsertedPart(page) {
  await page.evaluate((key) => localStorage.removeItem(key), PREFS);
  await page.reload();
  await page.waitForSelector('#status[data-state="ready"]', { timeout: 60000 });
  const files = await stepFixtures();
  await chooseFile(page, 'insert', 'step', { name: 'drilled plate.step', mimeType: 'application/step', buffer: files.drilled });
  await page.waitForSelector('#asset-panel:not([hidden])');
  await page.waitForFunction(() => { const d = JSON.parse(document.querySelector('#viewport').dataset.asset || 'null'); return d && d.ready && !d.busy; }, null, { timeout: 120000 });
  await page.locator('#asset-ok').click();
  await accepted(page, 1);
  await page.mouse.move(8, 8);
  const part = page.locator('.component-row').filter({ has: page.locator('.component-name', { hasText: /^drilled plate$/ }) });
  assert.equal(await part.count(), 1, 'the inserted part is one component in the Browser');
  const modelFeatures = await features(page);

  // The plate is 40 x 30 x 6 with a 5.2 mm hole through it at (20, 15).
  await page.keyboard.press('i');
  await waitActive(page, true);
  await waitSelection(page, []);
  assert.equal((await measureState(page)).mode, 'geometry');
  await hover(page, [20, 0, 6]);
  await waitHover(page, 'Edge · Body1');
  assert.equal(await page.locator('#measure-hint').innerText(), 'Edge · Body1 (drilled plate) · click to measure', 'the hint names the part the body belongs to');
  assert.equal(await page.locator('#measure-layer .measure-edge-hover').count(), 1);
  await page.mouse.down();
  await page.mouse.up();
  await waitSelection(page, ['Edge · Body1']);
  assert.equal((await rows(page))['s1.length'], '40.000 mm', 'the front top edge of the inserted plate');
  await hover(page, [20, 12.4, 6]);
  await waitHover(page, 'Edge · Body1');
  await page.mouse.down();
  await page.mouse.up();
  await waitSelection(page, ['Edge · Body1', 'Edge · Body1']);
  let shown = await rows(page);
  assert.equal(shown['s2.diameter'], '5.200 mm', 'the hole rim is picked as the exact circle it is');
  near(Number.parseFloat(shown['results.distance']), 12.4, 1e-3, 'rim to front edge');
  await hover(page, [8, 24, 6]);
  await waitHover(page, 'Face · Body1');
  assert.equal(await page.locator('#measure-hint').innerText(), 'Face · Body1 (drilled plate) · click to measure');
  await page.mouse.move(8, 8);

  // The Browser component row picks the whole part while hovering stays on geometry.
  await page.locator('#measure-clear').click();
  await waitSelection(page, []);
  await part.locator('.component-name').click();
  await waitSelection(page, ['drilled plate']);
  shown = await rows(page);
  near(Number.parseFloat(shown['s1.volume']), 40 * 30 * 6 - Math.PI * 2.6 * 2.6 * 6, 1e-3, 'the part measured as its exact solid');
  assert.equal((await measureState(page)).mode, 'geometry');
  await page.keyboard.press('Escape');
  await waitActive(page, false);

  // Selected in the editor first (the row selects all of the part's bodies), it opens Measure as that one component.
  await part.locator('.component-name').click();
  await page.waitForFunction(() => document.querySelectorAll('.body-row[aria-selected="true"]').length === 1);
  await page.keyboard.press('i');
  await waitActive(page, true);
  await waitSelection(page, ['drilled plate']);
  const state = await measureState(page);
  assert.equal(state.mode, 'geometry', 'a preselected part does not switch the filter');
  assert.equal(state.notice, '', 'nothing is reported as unmappable');
  await hover(page, [20, 0, 6]);
  await waitHover(page, 'Edge · Body1');
  await page.keyboard.press('Escape');
  await waitActive(page, false);
  assert.equal(await page.locator('.body-row[aria-selected="true"]').count(), 1, 'the editor\'s selection survives Measure');
  assert.deepEqual(await features(page), modelFeatures, 'Measure never edits the model');
}
