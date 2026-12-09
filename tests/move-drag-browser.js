import assert from 'node:assert/strict';
import { box, ready } from './component-inspect-helpers.js';

// Dragging the Move gizmo draws the body where the pointer has it at once (move-drag-view.js), before any kernel preview; the
// exact preview catches up when the pointer rests and when the drag ends, and OK accepts exactly what was shown.
const status = (page) => page.locator('#status');
const data = async (page, name) => { const text = await status(page).getAttribute(`data-${name}`); return text === null ? null : JSON.parse(text); };
const dragView = (page) => data(page, 'move-drag-view');
const boundsOf = async (page, id) => (await data(page, 'body-bounds'))[id];
const near = (a, b, tolerance, label) => [...a.min, ...a.max].forEach((value, i) => assert.ok(Math.abs(value - [...b.min, ...b.max][i]) <= tolerance, `${label}: ${JSON.stringify(a)} vs ${JSON.stringify(b)}`));
const shifted = (bounds, by) => ({ min: bounds.min.map((value, axis) => value + by[axis]), max: bounds.max.map((value, axis) => value + by[axis]) });

async function handle(page, id) {
  return page.evaluate((name) => {
    const hit = document.querySelector(`#gizmo [data-handle="${name}"] .gz-hit`).getBoundingClientRect();
    const line = document.querySelector(`#gizmo [data-handle="${name}"] .gz-line`);
    const [x1, y1, x2, y2] = ['x1', 'y1', 'x2', 'y2'].map((key) => Number(line.getAttribute(key)));
    const length = Math.hypot(x2 - x1, y2 - y1);
    return { x: hit.x + hit.width / 2, y: hit.y + hit.height / 2, dx: (x2 - x1) / length, dy: (y2 - y1) / length };
  }, id);
}

export async function exerciseMoveDrag(page) {
  await ready(page);
  await box(page, { x: 0, count: 1 });
  await box(page, { x: 60, count: 2 });
  const A0 = await boundsOf(page, 'f1');
  const B0 = await boundsOf(page, 'f2');
  await page.locator('.body-row[data-body="f1"]').click();
  await page.getByRole('heading', { name: 'Idea Foundry 3.0', exact: true }).click();
  await page.keyboard.press('m');
  await page.locator('#gizmo').waitFor({ state: 'visible' });
  await page.waitForSelector('#status[data-state="ready"]');

  // Mid-drag, with the button held: every pointer step is drawn from the mesh on screen, with no kernel build in between.
  const arrow = await handle(page, 'axis-0');
  await page.mouse.move(arrow.x, arrow.y);
  await page.mouse.down();
  let previous = A0.min[0];
  // Steps of 40 px, so each passes at least one grid snap at the default zoom.
  for (let step = 1; step <= 5; step++) {
    await page.mouse.move(arrow.x + arrow.dx * 40 * step, arrow.y + arrow.dy * 40 * step);
    await page.waitForFunction((last) => { const raw = document.querySelector('#status').dataset.moveDragView; return raw && JSON.parse(raw).bounds.min[0] > last; }, previous, { timeout: 2000 });
    const view = await dragView(page);
    assert.deepEqual(view.ids, ['f1']);
    assert.ok(view.bounds.min[0] > previous, `step ${step} moved the drawn body along +X`);
    near({ min: [view.bounds.min[0], ...A0.min.slice(1)], max: [view.bounds.max[0], ...A0.max.slice(1)] }, view.bounds, 1e-3, 'only X changes');
    previous = view.bounds.min[0];
  }
  // Resting with the button still held builds the exact preview of where the body is drawn.
  const drawn = (await dragView(page)).bounds;
  await page.waitForFunction((want) => {
    const s = document.querySelector('#status');
    const bounds = s.dataset.state === 'ready' && s.dataset.bodyBounds && JSON.parse(s.dataset.bodyBounds).f1;
    return Boolean(bounds) && Math.abs(bounds.min[0] - want) < 1e-3;
  }, drawn.min[0], { timeout: 15000 });
  near(await boundsOf(page, 'f1'), drawn, 1e-3, 'the exact preview agrees with the drawn body');
  near(await boundsOf(page, 'f2'), B0, 1e-9, 'the other body never moves');

  // Drag on and release: the view holds there until the exact preview of it arrives, then hands over.
  await page.mouse.move(arrow.x + arrow.dx * 280, arrow.y + arrow.dy * 280, { steps: 5 });
  await page.mouse.up();
  await page.waitForFunction(() => { const s = document.querySelector('#status'); return s.dataset.state === 'ready' && !s.dataset.moveDragView; }, null, { timeout: 15000 });
  const draft = JSON.parse(await status(page).getAttribute('data-move-draft'));
  assert.ok(draft.t[0] > drawn.min[0] - A0.min[0], `the release went further along +X (${draft.t})`);
  near(await boundsOf(page, 'f1'), shifted(A0, draft.t), 1e-3, 'the preview after release is the drafted move');

  // OK accepts exactly that.
  await page.getByRole('heading', { name: 'Idea Foundry 3.0', exact: true }).click();
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => { const s = document.querySelector('#status'); return s.dataset.state === 'ready' && JSON.parse(s.dataset.features || '[]').length === 3 && !s.dataset.moving; }, null, { timeout: 30000 });
  near(await boundsOf(page, 'f1'), shifted(A0, draft.t), 1e-3, 'accepted');
  near(await boundsOf(page, 'f2'), B0, 1e-9, 'accepted, other body');
}
