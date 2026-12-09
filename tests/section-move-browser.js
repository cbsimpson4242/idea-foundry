// A Section Analysis kept in the Analysis folder stays on while a body is moved (real pointer and keyboard input only): during the
// Move gizmo drag every frame drawn still cuts at the section plane, filled on the GPU from the body where it is dragged; OK
// computes the exact caps for the moved body with no frame in between that drops the section; Cancel brings the exact caps of
// the unchanged model straight back; a Create Copy drag is cut as well. Two touching bodies' caps are drawn in different hatch
// styles, with their outlines (canvas data-analysis capStyles, outlines).
import assert from 'node:assert/strict';
import { box, ready } from './component-inspect-helpers.js';

const status = (page) => page.locator('#status');
const drawn = (page) => page.locator('canvas').evaluate((c) => JSON.parse(c.dataset.analysis || '{}'));
const snapshot = (page) => page.locator('#viewport').evaluate((e) => JSON.parse(e.dataset.solidAnalysis || 'null'));
const bounds = async (page) => JSON.parse(await status(page).getAttribute('data-body-bounds'));
const exactCaps = (page) => page.waitForFunction(() => {
  const a = JSON.parse(document.querySelector('canvas').dataset.analysis || '{}');
  return (a.planes ?? []).length === 1 && !a.provisional && (a.caps ?? []).length > 0;
}, null, { timeout: 120000 });
const done = (page) => page.waitForFunction(() => {
  const s = JSON.parse(document.querySelector('#viewport').dataset.solidAnalysis || 'null');
  return s && !s.busy && (s.error || (s.section && !document.querySelector('#solid-analysis-ok').disabled));
}, null, { timeout: 120000 });
const frameMark = (page) => page.evaluate(() => window.__drawnFrames.length);
const framesSince = (page, mark) => page.evaluate((at) => window.__drawnFrames.slice(at), mark);

async function handle(page, id) {
  return page.evaluate((name) => {
    const hit = document.querySelector(`#gizmo [data-handle="${name}"] .gz-hit`).getBoundingClientRect();
    const line = document.querySelector(`#gizmo [data-handle="${name}"] .gz-line`);
    const [x1, y1, x2, y2] = ['x1', 'y1', 'x2', 'y2'].map((key) => Number(line.getAttribute(key)));
    const length = Math.hypot(x2 - x1, y2 - y1);
    return { x: hit.x + hit.width / 2, y: hit.y + hit.height / 2, dx: (x2 - x1) / length, dy: (y2 - y1) / length };
  }, id);
}
async function startMove(page, body) {
  await page.locator(`.body-row[data-body="${body}"]`).click();
  await page.getByRole('heading', { name: 'Idea Foundry 3.0', exact: true }).click();
  await page.keyboard.press('m');
  await page.locator('#gizmo').waitFor({ state: 'visible' });
  await ready(page);
}
// Drags the gizmo's X arrow with the button held and checks, at every step, that the section is still drawn (provisional:
// filled on the GPU) while the body is drawn where the pointer has it. Returns the arrow and how far the view moved.
async function dragArrow(page, ids, steps = 4) {
  const arrow = await handle(page, 'axis-0');
  const start = await bounds(page);
  await page.mouse.move(arrow.x, arrow.y);
  await page.mouse.down();
  let previous = -Infinity;
  for (let step = 1; step <= steps; step++) {
    await page.mouse.move(arrow.x + arrow.dx * 40 * step, arrow.y + arrow.dy * 40 * step);
    // Read where it is checked: resting under load, the exact preview may take over from the drag view right after.
    const view = await (await page.waitForFunction((last) => { const raw = document.querySelector('#status').dataset.moveDragView; return raw && JSON.parse(raw).bounds.min[0] > last ? JSON.parse(raw) : null; }, previous, { timeout: 15000 })).jsonValue();
    if (typeof ids === 'function') assert.ok(ids(view.ids), 'the dragged bodies: ' + JSON.stringify(view.ids));
    else assert.deepEqual(view.ids, ids);
    previous = view.bounds.min[0];
    const shown = await drawn(page);
    assert.equal(shown.planes.length, 1, `step ${step}: the section plane is still drawn while the body is dragged`);
    assert.equal(shown.provisional, true, `step ${step}: the cut is filled from the dragged view`);
    assert.deepEqual(shown.caps, []);
    assert.equal(await page.locator('#solid-analysis-panel').isHidden(), true, 'nothing opens or flashes a message');
  }
  await page.mouse.up();
  return { start, moved: previous };
}

export async function exerciseSectionMove(page, { shots, mode }) {
  await ready(page);
  // Two boxes, the second sitting on the first (touching along z = 10), each its own body.
  await box(page, { x: 0, count: 1 });
  await box(page, { x: 0, z: 10, count: 2 });
  const B0 = await bounds(page);
  assert.ok(Math.abs(B0.f1.max[2] - B0.f2.min[2]) < 1e-6, 'the boxes touch: ' + JSON.stringify(B0));

  // A section through both, kept in the Analysis folder; its panel is closed. The XZ plane at the boxes' middle (its offset runs
  // along the plane's own normal, whichever way that points).
  await page.locator('#inspect-menu-button').click(); await page.locator('#inspect-menu-section').click();
  await page.locator('#section-support').selectOption('origin:XZ');
  const middle = (B0.f1.min[1] + B0.f1.max[1]) / 2;
  let s;
  for (const offset of [middle, -middle]) {
    await page.locator('#section-offset').fill(String(offset)); await page.locator('#section-offset').blur();
    await done(page);
    s = await snapshot(page);
    if (new Set(s.section.map((f) => f.body)).size === 2) break;
  }
  assert.deepEqual([...new Set(s.section.map((f) => f.body))].sort(), ['f1', 'f2'], 'both bodies are cut');
  await page.locator('#solid-analysis-ok').click();
  await page.waitForFunction(() => document.querySelector('#solid-analysis-panel').hidden);
  assert.equal(await page.locator('.analysis-row').count(), 1);
  await exactCaps(page);

  // The two touching parts are hatched differently and their outlines are drawn.
  let shown = await drawn(page);
  assert.deepEqual(Object.keys(shown.capStyles).sort(), ['f1', 'f2']);
  assert.notEqual(shown.capStyles.f1, shown.capStyles.f2, 'touching parts get different cap styles: ' + JSON.stringify(shown.capStyles));
  assert.ok(shown.outlines >= 8, 'every cap edge is outlined, the shared one too: ' + shown.outlines);
  await page.mouse.move(8, 8);
  await page.screenshot({ path: `${shots}/${mode}-section-move-caps.png` });

  // 1. Move the top box: the section stays on through the drag, the release, OK and the exact computation after it.
  await page.evaluate(() => { window.__drawnFrames = []; });
  await startMove(page, 'f2');
  const drag = await dragArrow(page, ['f2']);
  assert.ok(drag.moved > drag.start.f2.min[0], 'the body was dragged along +X');
  await page.screenshot({ path: `${shots}/${mode}-section-move-dragging.png` });
  await page.waitForFunction(() => { const s = document.querySelector('#status'); return s.dataset.state === 'ready' && !s.dataset.moveDragView; }, null, { timeout: 30000 });
  shown = await drawn(page);
  assert.equal(shown.planes.length, 1, 'released, with the Move still open: the section is drawn');
  await page.getByRole('heading', { name: 'Idea Foundry 3.0', exact: true }).click();
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => { const s = document.querySelector('#status'); return s.dataset.state === 'ready' && JSON.parse(s.dataset.features || '[]').length === 3 && !s.dataset.moving; }, null, { timeout: 60000 });
  await exactCaps(page);
  const moved = await bounds(page);
  assert.ok(moved.f2.min[0] > B0.f2.min[0] + 1, 'the Move was accepted: ' + JSON.stringify(moved.f2));
  shown = await drawn(page);
  assert.deepEqual([...new Set(shown.caps.map((f) => f.body))].sort(), ['f1', 'f2'], 'exact caps again, for the moved body as well');
  assert.notEqual(shown.capStyles.f1, shown.capStyles.f2);
  let frames = await framesSince(page, 0);
  assert.ok(frames.length > 5, 'frames were drawn: ' + frames.length);
  assert.deepEqual(frames.filter((f) => !f.planes).map((f) => f.at), [], 'no frame from the start of the Move to the exact caps drops the section');
  assert.ok(frames.some((f) => f.planes.endsWith(' provisional')), 'the drag was drawn with the GPU fill');
  assert.ok(!frames.at(-1).planes.endsWith(' provisional'), 'the last frame shows the exact caps');

  // 2. Move again and Cancel: the exact caps of the unchanged model come straight back.
  const capsAccepted = shown.caps.map((f) => f.body + ':' + f.area.toFixed(6)).sort();
  let mark = await frameMark(page);
  await startMove(page, 'f2');
  await dragArrow(page, ['f2'], 2);
  await page.waitForFunction(() => { const s = document.querySelector('#status'); return s.dataset.state === 'ready' && !s.dataset.moveDragView; }, null, { timeout: 30000 });
  await page.getByRole('heading', { name: 'Idea Foundry 3.0', exact: true }).click();
  await page.keyboard.press('Escape');
  await page.locator('#gizmo').waitFor({ state: 'hidden' });
  await exactCaps(page);
  shown = await drawn(page);
  assert.deepEqual(shown.caps.map((f) => f.body + ':' + f.area.toFixed(6)).sort(), capsAccepted, 'Cancel restores the exact caps');
  frames = await framesSince(page, mark);
  assert.deepEqual(frames.filter((f) => !f.planes).map((f) => f.at), [], 'and the section never went away');
  assert.equal((await snapshot(page)), null, 'the Section Analysis panel stayed closed');

  // 3. Create Copy: the copy is drawn where it is dragged and cut with the rest; Cancel leaves the model as it was.
  mark = await frameMark(page);
  await startMove(page, 'f1');
  await page.locator('#move-copy').check();
  await ready(page);
  // The copy has a new id (`<move>:copy:f1`): it is not in the accepted model, yet it is cut where it is dragged.
  await dragArrow(page, (ids) => ids.length === 1 && ids[0].endsWith(':copy:f1'), 3);
  await page.waitForFunction(() => { const s = document.querySelector('#status'); return s.dataset.state === 'ready' && !s.dataset.moveDragView; }, null, { timeout: 30000 });
  await page.getByRole('heading', { name: 'Idea Foundry 3.0', exact: true }).click();
  await page.keyboard.press('Escape');
  await page.locator('#gizmo').waitFor({ state: 'hidden' });
  await exactCaps(page);
  frames = await framesSince(page, mark);
  assert.deepEqual(frames.filter((f) => !f.planes).map((f) => f.at), [], 'a Create Copy drag keeps the section too');
  assert.deepEqual((await drawn(page)).caps.map((f) => f.body + ':' + f.area.toFixed(6)).sort(), capsAccepted);

  // 4. The Section Analysis panel still edits the kept section as before.
  await page.locator('.analysis-row .analysis-name').first().click();
  await page.locator('#solid-analysis-panel').waitFor({ state: 'visible' });
  await page.locator('#section-offset').fill(String(Number((await snapshot(page)).params.offset) + 1)); await page.locator('#section-offset').blur();
  await done(page);
  assert.equal((await snapshot(page)).error, '');
  await page.locator('#solid-analysis-ok').click();
  await page.waitForFunction(() => document.querySelector('#solid-analysis-panel').hidden);
  await exactCaps(page);

  // 5. A second plane, unhatched: XY through the top box only (the XZ plane still cuts both). Both planes' caps keep their
  // owner styles (shade alone where unhatched) and their outlines.
  const now = await bounds(page);
  const level = (now.f2.min[2] + now.f2.max[2]) / 2;
  await page.locator('#inspect-menu-button').click(); await page.locator('#inspect-menu-section').click();
  await page.locator('#section-support').selectOption('origin:XY');
  await page.locator('#section-hatch').uncheck();
  for (const offset of [level, -level]) {
    await page.locator('#section-offset').fill(String(offset)); await page.locator('#section-offset').blur();
    await done(page);
    if ((await snapshot(page)).section.some((f) => f.planeIndex === 1 && f.body === 'f2')) break;
  }
  await page.locator('#solid-analysis-ok').click();
  await page.waitForFunction(() => document.querySelector('#solid-analysis-panel').hidden);
  await page.waitForFunction(() => { const a = JSON.parse(document.querySelector('canvas').dataset.analysis || '{}'); return (a.planes ?? []).length === 2 && !a.provisional && (a.caps ?? []).length > 0; }, null, { timeout: 120000 });
  shown = await drawn(page);
  const cut = JSON.stringify(shown.caps.map((f) => [f.body, f.planeIndex]));
  assert.ok(shown.caps.some((f) => f.planeIndex === 1 && f.body === 'f2'), 'the second plane cuts the top box: ' + cut);
  assert.deepEqual([...new Set(shown.caps.map((f) => f.body))].sort(), ['f1', 'f2'], 'both bodies keep caps: ' + cut);
  assert.deepEqual(Object.keys(shown.capStyles).sort(), ['f1', 'f2']);
  assert.notEqual(shown.capStyles.f1, shown.capStyles.f2);
  assert.ok(shown.outlines >= 8);
  await page.mouse.move(8, 8);
  await page.screenshot({ path: `${shots}/${mode}-section-move-two-planes.png` });
}
