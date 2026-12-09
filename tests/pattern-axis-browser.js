// The reported scenario, with real pointer input: a cup (Cylinder, Shell) and a pin against its wall; Circular Pattern's Axis takes
// the cup's outer and inner cylindrical walls, its top circular rims and the origin axes, while Objects stays as chosen; hovering
// highlights what a click takes and draws its axis; OK without an axis says what to select; 25 copies preview and commit; the stored
// face reference follows the cup through a resize and a move, survives Undo/Redo and Save/Open, and turns into a timeline error (not
// a crash) when its face disappears. Also times 25 copies for Bodies, Features (new bodies) and Features joined into the cup.
import assert from 'node:assert/strict';
import { mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseProject } from '../src/project.js';
import { armFileChooser } from './file-chooser.js';
import { capturePattern } from './pattern-browser-helpers.js';
import { buildCupAndPin, cupPoints, clickWorld, hoverWorld, ready, features, jsonData, statusData } from './pattern-axis-model.js';

const AXIS_PROMPT = 'Select an axis: a cylindrical face, a circular edge, a straight edge, a construction axis or an origin axis';
const pick = (page) => jsonData(page, 'pattern-pick');
const draft = async (page) => JSON.parse(await statusData(page, 'pattern-draft') ?? 'null');
const near = (a, b, tolerance, what) => assert.ok(Math.abs(a - b) <= tolerance, `${what}: ${a} != ${b}`);
// The preview has settled for this axis (and count): the shown feature is the draft and the kernel is idle.
async function previewed(page, { count = null, bodies = null } = {}) {
  await page.waitForFunction(({ count, bodies }) => {
    const s = document.querySelector('#status');
    if (s.dataset.state !== 'ready' || !s.dataset.patternDraft || !s.dataset.previewFeature) return false;
    const shown = JSON.parse(s.dataset.previewFeature), wanted = JSON.parse(s.dataset.patternDraft);
    if (JSON.stringify(shown.axis) !== JSON.stringify(wanted.axis) || shown.count !== wanted.count) return false;
    return (count === null || shown.count === count) && (bodies === null || Number(s.dataset.previewBodies) === bodies);
  }, { count, bodies }, { timeout: 180000 });
}
async function startCircular(page, pin) {
  await page.locator(`.body-row[data-body="${pin}"]`).click();
  await page.locator('#tool-pattern').click();
  await page.locator('#pattern-panel').waitFor({ state: 'visible' });
  await page.locator('[data-pattern-kind="circular"]').click();
  await ready(page);
  assert.equal((await pick(page)).field, 'axis', 'with the pin selected first, the Axis field is armed');
}
const vertical = (segment, [x, y], what) => { for (const point of segment) { near(point[0], x, 1e-6, `${what} x`); near(point[1], y, 1e-6, `${what} y`); } };
// The copy's centre: the pin turned about the vertical line through `centre` by `degrees`.
const turned = (centre, pinX, degrees) => { const r = pinX - centre[0], a = degrees * Math.PI / 180; return [centre[0] + r * Math.cos(a), centre[1] + r * Math.sin(a)]; };
async function bodyCentre(page, id) {
  const all = await jsonData(page, 'body-bounds');
  const box = all?.[id];
  assert.ok(box, `body ${id} is in the model`);
  return [0, 1].map((i) => (box.min[i] + box.max[i]) / 2);
}

export async function exercisePatternAxis(page, mode, evidence) {
  await page.reload();
  await ready(page);
  const built = await buildCupAndPin(page);
  assert.deepEqual(built.map((f) => f.type), ['cylinder', 'shell', 'cylinder']);
  const pin = built[2].id;
  const points = await cupPoints(page);

  // 1. The reported sequence: clear the default axis, click the Axis field's Select, click the cup. The field stays armed (it never
  //    toggles back to Objects), so the wall becomes the axis and the cup is not added to the objects.
  await startCircular(page, pin);
  await page.locator('#pattern-axis-clear').click();
  await ready(page);
  assert.equal(await page.locator('#pattern-axis-ref').textContent(), 'Select');
  assert.equal(await page.locator('#pattern-note').textContent(), AXIS_PROMPT, 'a missing axis says what to select');
  await page.locator('#pattern-axis-ref').click();
  assert.equal(await page.locator('#pattern-axis-ref').getAttribute('data-active'), 'true', 'clicking Select keeps the Axis field armed');
  assert.equal((await pick(page)).field, 'axis');
  // OK without an axis: the panel stays, says what to select, and the Axis field is armed.
  assert.equal(await page.locator('#pattern-ok').isDisabled(), false, 'OK is available when only the axis is missing');
  await page.locator('#pattern-objects').click();
  assert.equal((await pick(page)).field, 'objects');
  await page.locator('#pattern-ok').click();
  assert.equal(await page.locator('#pattern-panel').isVisible(), true);
  assert.equal(await page.locator('#pattern-note').textContent(), AXIS_PROMPT);
  assert.equal((await pick(page)).field, 'axis', 'OK without an axis arms the Axis field');
  assert.equal((await features(page)).length, 3, 'nothing was committed');

  // 2. Hover pre-selects the outer wall and draws its axis through the cup's centre.
  await hoverWorld(page, points.outerWall);
  await page.waitForFunction(() => JSON.parse(document.querySelector('#status').dataset.patternPick ?? 'null')?.hover);
  const hover = (await pick(page)).hover;
  assert.equal(hover.ref.kind, 'face-axis', 'hover offers the wall\'s axis');
  assert.equal(hover.label, 'Cylindrical face · Body1');
  vertical(hover.segment, [0, 0], 'hover axis');
  assert.ok(Math.min(hover.segment[0][2], hover.segment[1][2]) < 0 && Math.max(hover.segment[0][2], hover.segment[1][2]) > 50, 'the hover axis spans the wall');
  assert.match(await page.locator('#status').textContent(), /Axis: Cylindrical face · Body1/);
  await page.screenshot({ path: `${evidence}/${mode}-axis-hover-wall.png` });

  // 3. Each pick on the cup is the axis; Objects is untouched.
  const expectations = [
    ['outerWall', 'face', 'Cylindrical face · Body1'],
    ['outerRim', 'edge', 'Circular edge · Body1'],
    ['innerWall', 'face', 'Cylindrical face · Body1'],
    ['innerRim', 'edge', 'Circular edge · Body1'],
  ];
  const faces = new Set();
  for (const [name, kind, label] of expectations) {
    await clickWorld(page, points[name]);
    await previewed(page, { bodies: 7 });
    const axis = (await draft(page)).axis;
    assert.ok(axis[kind] && Number.isInteger(axis[kind].index) && Number.isInteger(axis[kind].n), `${name} is a parametric ${kind} reference`);
    assert.equal(axis.body, 'f1', `${name} references the cup`);
    if (kind === 'face') faces.add(axis.face.index);
    assert.deepEqual((await draft(page)).objects, [pin], `${name}: a click on the cup is not taken as an object`);
    assert.equal(await page.locator('#pattern-objects').textContent(), '1 selected');
    assert.equal(await page.locator('#pattern-axis-ref').textContent(), label, `${name} chip`);
    assert.equal(await page.locator('#pattern-axis-clear').isVisible(), true, 'the chip has a clear button');
    const { lines, field } = await pick(page);
    assert.equal(field, 'axis', 'the Axis field stays armed: the next click replaces the axis');
    vertical(lines[0], [0, 0], `${name} axis line`);
  }
  assert.equal(faces.size, 2, 'the outer and inner walls are different faces');
  // Origin axis from the panel's X/Y/Z buttons.
  await page.locator('[data-origin-axis="Z"][data-dir-field="axis"]').click();
  await previewed(page, { bodies: 7 });
  assert.deepEqual((await draft(page)).axis, { origin: 'Z' });
  assert.equal(await page.locator('#pattern-axis-ref').textContent(), 'Z axis');

  // 4. Back to the outer wall, 25 copies: preview and commit, timed.
  await clickWorld(page, points.outerWall);
  await previewed(page, { bodies: 7 });
  let started = Date.now();
  await page.locator('#pattern-circ-count').fill('25');
  await previewed(page, { count: 25, bodies: 26 });
  const previewSeconds = (Date.now() - started) / 1000;
  await capturePattern(page, `${evidence}/${mode}-cup-wall-25.png`);
  started = Date.now();
  await page.locator('#pattern-ok').click();
  await page.locator('#pattern-panel').waitFor({ state: 'hidden' });
  await page.waitForFunction(() => { const s = document.querySelector('#status'); return s.dataset.state === 'ready' && JSON.parse(s.dataset.features ?? '[]').length === 4; }, null, { timeout: 180000 });
  const commitSeconds = (Date.now() - started) / 1000;
  console.log(`TIME ${mode}: Bodies x25 about the cup wall: preview ${previewSeconds.toFixed(2)} s, commit ${commitSeconds.toFixed(2)} s`);
  const committed = (await features(page)).at(-1);
  assert.ok(Number.isInteger(committed.axis.face?.index), 'the committed axis is the parametric face reference');
  assert.equal(committed.count, 25);
  assert.equal(Number(await statusData(page, 'bodies')), 26);
  const patternId = committed.id;
  const pinX = built[2].u;
  let centre = await bodyCentre(page, `${patternId}:12:${pin}`);
  const expected = turned([0, 0], pinX, 12 * 360 / 25);
  near(centre[0], expected[0], 1e-3, 'copy 12 x'); near(centre[1], expected[1], 1e-3, 'copy 12 y');

  // 5. Undo / Redo: one step each way, the reference unchanged.
  await page.locator('#undo').click();
  await page.waitForFunction(() => JSON.parse(document.querySelector('#status').dataset.features ?? '[]').length === 3);
  await ready(page);
  assert.equal(Number(await statusData(page, 'bodies')), 2);
  await page.locator('#redo').click();
  await page.waitForFunction(() => JSON.parse(document.querySelector('#status').dataset.features ?? '[]').length === 4);
  await ready(page);
  assert.deepEqual((await features(page)).at(-1).axis, committed.axis);
  assert.equal(Number(await statusData(page, 'bodies')), 26);

  // 6. Re-edit shows the chip; Cancel keeps the recipe.
  await page.locator('.timeline-feature').last().dblclick();
  await page.locator('#pattern-panel').waitFor({ state: 'visible' });
  await page.waitForFunction(() => document.querySelector('#pattern-axis-ref').textContent === 'Cylindrical face · Body1');
  await page.keyboard.press('Escape');
  await ready(page);
  assert.deepEqual((await features(page)).at(-1), committed);

  // 7. The cup resized and moved (its Cylinder's Diameter and Position X): the copies turn about the moved cup's axis.
  await page.locator('.timeline-feature').first().dblclick();
  await page.getByLabel('Diameter', { exact: true }).fill('36');
  await page.getByLabel('Position X', { exact: true }).fill('-5');
  await ready(page);
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => { const s = document.querySelector('#status'); return s.dataset.state === 'ready' && JSON.parse(s.dataset.features)[0].u === -5; }, null, { timeout: 180000 });
  assert.ok((await jsonData(page, 'feature-states')).every((state) => state.status === 'active'), 'every step still builds');
  centre = await bodyCentre(page, `${patternId}:12:${pin}`);
  const moved = turned([-5, 0], pinX, 12 * 360 / 25);
  near(centre[0], moved[0], 1e-3, 'moved copy 12 x'); near(centre[1], moved[1], 1e-3, 'moved copy 12 y');
  await page.screenshot({ path: `${evidence}/${mode}-cup-moved.png` });

  // 8. Save and reopen: the same recipe and the same model.
  const directory = await mkdtemp(join(tmpdir(), 'pattern-axis-'));
  await page.evaluate(() => { delete window.showSaveFilePicker; delete window.showOpenFilePicker; });
  const volume = Number(await statusData(page, 'volume'));
  const saved = await features(page);
  await page.locator('#file-menu-button').click();
  await page.locator('#file-save').click();
  await page.locator('#project-dialog').waitFor({ state: 'visible' });
  await page.locator('#project-dialog-name').fill('Cup pattern');
  const [download] = await Promise.all([page.waitForEvent('download'), page.locator('#project-dialog-ok').click()]);
  const path = join(directory, 'cup.foundry.json');
  await download.saveAs(path);
  const project = parseProject(await readFile(path, 'utf8'));
  assert.deepEqual(project.features, saved);
  await page.reload();
  await ready(page);
  await page.evaluate(() => { delete window.showSaveFilePicker; delete window.showOpenFilePicker; });
  await armFileChooser(page);
  const chooser = page.waitForEvent('filechooser');
  await page.locator('#file-menu-button').click();
  await page.locator('#file-open').click();
  await (await chooser).setFiles(path);
  await page.waitForFunction((n) => { const s = document.querySelector('#status'); return s.dataset.state === 'ready' && JSON.parse(s.dataset.features ?? '[]').length === n; }, saved.length, { timeout: 180000 });
  assert.deepEqual(await features(page), saved, 'the reopened recipe is the saved one');
  near(Number(await statusData(page, 'volume')), volume, 1e-6, 'the reopened model');

  // 9. The inner wall as the axis, then the Shell suppressed: the face has gone, so the pattern is a timeline error, not a crash.
  await page.locator('.timeline-feature').last().dblclick();
  await page.locator('#pattern-panel').waitFor({ state: 'visible' });
  await page.waitForFunction(() => document.querySelector('#pattern-axis-ref').textContent !== 'Select');
  await page.locator('#pattern-axis-ref').click();
  await clickWorld(page, (await cupPoints(page, { x: -5, radius: 18 })).innerWall);
  await previewed(page, { bodies: 26 });
  assert.ok(Number.isInteger((await draft(page)).axis.face?.index));
  await page.locator('#pattern-ok').click();
  await page.locator('#pattern-panel').waitFor({ state: 'hidden' });
  await ready(page);
  const tile = page.locator('.timeline-feature').nth(1);
  await tile.click({ button: 'right' });
  await page.locator('#timeline-menu').getByRole('menuitem', { name: 'Suppress', exact: true }).click();
  await page.waitForFunction(() => JSON.parse(document.querySelector('#status').dataset.featureStates ?? '[]')[3]?.status === 'error', null, { timeout: 180000 });
  const states = await jsonData(page, 'feature-states');
  assert.match(states[3].error, /no longer exists/);
  assert.equal(await page.locator('.timeline-feature').nth(3).getAttribute('data-status'), 'error');
  await page.screenshot({ path: `${evidence}/${mode}-face-gone-error.png` });
  await tile.click({ button: 'right' });
  await page.locator('#timeline-menu').getByRole('menuitem', { name: 'Unsuppress', exact: true }).click();
  await page.waitForFunction(() => JSON.parse(document.querySelector('#status').dataset.featureStates ?? '[]').every((s) => s.status === 'active'), null, { timeout: 180000 });
  console.log(`PASS ${mode}: cup wall/rim/origin axis picks keep Objects, hover axis preview, OK prompt, 25 copies, follows resize+move, Undo/Redo, Save/Open, lost face is a timeline error`);

  // 10. 25 copies as Features: new bodies, then joined into the cup (timed).
  for (const operation of ['new', 'join']) {
    await page.reload();
    await ready(page);
    const model = await buildCupAndPin(page, { pinOperation: operation });
    const cupPoint = (await cupPoints(page)).outerWall;
    await page.locator('#tool-pattern').click();
    await page.locator('#pattern-panel').waitFor({ state: 'visible' });
    await page.locator('#pattern-object-type').selectOption('features');
    await page.locator('.timeline-feature').nth(2).click();
    await page.locator('[data-pattern-kind="circular"]').click();
    await ready(page);
    assert.deepEqual((await draft(page)).objects, [model[2].id]);
    await clickWorld(page, cupPoint);
    const bodies6 = operation === 'join' ? 1 : 7;
    await previewed(page, { bodies: bodies6 });
    started = Date.now();
    await page.locator('#pattern-circ-count').fill('25');
    await previewed(page, { count: 25, bodies: operation === 'join' ? 1 : 26 });
    const preview = (Date.now() - started) / 1000;
    started = Date.now();
    await page.locator('#pattern-ok').click();
    await page.locator('#pattern-panel').waitFor({ state: 'hidden' });
    await page.waitForFunction(() => { const s = document.querySelector('#status'); return s.dataset.state === 'ready' && JSON.parse(s.dataset.features ?? '[]').length === 4; }, null, { timeout: 180000 });
    const commit = (Date.now() - started) / 1000;
    console.log(`TIME ${mode}: Features (${operation === 'join' ? 'joined into the cup' : 'new bodies'}) x25 about the cup wall: preview ${preview.toFixed(2)} s, commit ${commit.toFixed(2)} s`);
    assert.equal(Number(await statusData(page, 'bodies')), operation === 'join' ? 1 : 26);
    await page.screenshot({ path: `${evidence}/${mode}-features-${operation}-25.png` });
  }
  console.log(`PASS ${mode}: 25 copies about the cup wall as Features, new bodies and joined into the cup`);
}
