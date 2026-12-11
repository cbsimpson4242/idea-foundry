import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { box, ready } from './component-inspect-helpers.js';
import { expectTool, field as labelled, startToEdit } from './box-tool-browser.js';
import { createProjector } from './projection.js';
import { originPlane } from './origin-pick.js';

// Typed handles (gizmo-field.js): the pill beside the Move gizmo handle being dragged, then the field at that handle, with real
// pointer and keyboard input. The field is a view of the Move/Copy panel's fields (and of a new primitive's Position fields):
// what it shows is the panel's text, what is typed there reaches the panel, the preview and OK exactly as typed in the panel.
const status = (page) => page.locator('#status');
const read = async (page, name, fallback = null) => { const text = await status(page).getAttribute(`data-${name}`); return text === null ? fallback : JSON.parse(text); };
const features = (page) => read(page, 'features', []);
const boundsOf = async (page, id) => (await read(page, 'body-bounds'))[id];
const close = (actual, expected, tolerance, message) => assert.ok(Math.abs(actual - expected) <= tolerance, `${message}: ${actual} vs ${expected}`);
const heading = (page) => page.getByRole('heading', { name: 'Idea Foundry 3.0', exact: true });
const settled = (page) => page.waitForFunction(() => { const s = document.querySelector('#status'); return s.dataset.state === 'ready' && !s.dataset.moveDragView; }, null, { timeout: 30000 });
// Waits until a body's bounds (preview or accepted) satisfy `test` on [min..., max...].
const boundsWhere = (page, id, expected, tolerance = 1e-3) => page.waitForFunction(([body, want, tol]) => {
  const raw = document.querySelector('#status').dataset.bodyBounds;
  const bounds = raw && JSON.parse(raw)[body];
  return Boolean(bounds) && [...bounds.min, ...bounds.max].every((value, index) => want[index] === null || Math.abs(value - want[index]) <= tol);
}, [id, expected, tolerance], { timeout: 30000 });

// The pill: shown or not, its mode, which handle, its fields' values, whether one is focused (and wholly selected), its box.
const pill = (page) => page.evaluate(() => {
  const root = document.querySelector('.gizmo-field');
  if (!root || root.hidden) return null;
  const inputs = [...root.querySelectorAll('.gf-slot:not([hidden]) input')];
  const active = document.activeElement;
  const rect = root.getBoundingClientRect();
  return {
    mode: root.dataset.mode, key: root.dataset.key, values: inputs.map((input) => input.value), units: [...root.querySelectorAll('.gf-slot:not([hidden]) .gf-unit')].map((unit) => unit.textContent),
    focused: inputs.indexOf(active), selected: inputs.includes(active) && active.selectionStart === 0 && active.selectionEnd === active.value.length,
    readOnly: inputs.map((input) => input.readOnly), pointerEvents: getComputedStyle(root).pointerEvents,
    rect: { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom },
  };
});
const pillIs = (page, want) => page.waitForFunction(({ mode, key }) => {
  const root = document.querySelector('.gizmo-field');
  return Boolean(root) && !root.hidden && root.dataset.mode === mode && (!key || root.dataset.key === key);
}, want, { timeout: 10000 });
const pillGone = (page) => page.waitForFunction(() => document.querySelector('.gizmo-field')?.hidden !== false, null, { timeout: 30000 });
const focusInPill = (page) => page.evaluate(() => Boolean(document.activeElement?.closest('.gizmo-field')));
const panel = (page, key) => page.locator(`#move-${key}`).inputValue();
const paletteOpen = (page) => page.evaluate(() => !document.querySelector('#command-palette').hidden);
const selectModes = (page) => page.evaluate(() => Object.fromEntries([...document.querySelectorAll('#select-modes [data-select-mode]')].map((b) => [b.dataset.selectMode, b.getAttribute('aria-pressed')])));

// Where a gizmo handle is drawn: the arrow's head (and its direction), a plane square's centre, or a point on an arc.
const handle = (page, id, at = 8) => page.evaluate(([name, index]) => {
  const g = document.querySelector(`#gizmo [data-handle="${name}"]`);
  const host = document.querySelector('#gizmo').getBoundingClientRect();
  if (name.startsWith('axis')) {
    const line = g.querySelector('.gz-line');
    const [x1, y1, x2, y2] = ['x1', 'y1', 'x2', 'y2'].map((key) => Number(line.getAttribute(key)));
    const length = Math.hypot(x2 - x1, y2 - y1);
    const head = g.querySelector('.gz-shape').getBoundingClientRect();
    return { x: head.x + head.width / 2, y: head.y + head.height / 2, dx: (x2 - x1) / length, dy: (y2 - y1) / length };
  }
  if (name.startsWith('plane')) { const r = g.querySelector('.gz-shape').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; }
  // A ring's hit path is the parts of it that take the pointer (one or more runs): its longest run, the index kept inside it.
  const runs = g.querySelector('.gz-hit').getAttribute('d').split('M').filter(Boolean).map((run) => run.split('L').map((pair) => pair.split(',').map(Number)));
  const list = runs.reduce((best, run) => (run.length > best.length ? run : best), []);
  const at = Math.min(index, list.length - 2);
  return { x: host.x + list[at][0], y: host.y + list[at][1], path: list.map(([x, y]) => ({ x: host.x + x, y: host.y + y })) };
}, [id, at]);
const click = async (page, at) => { await page.mouse.move(at.x, at.y); await page.mouse.down(); await page.mouse.up(); };

async function startMove(page, body = 'f1') {
  await page.locator(`.body-row[data-body="${body}"]`).click();
  await heading(page).click();
  await page.keyboard.press('m');
  await page.locator('#gizmo').waitFor({ state: 'visible' });
  await ready(page);
}
async function shoot(page, name, around) {
  const dir = process.env.TYPED_HANDLES_SHOTS;
  if (!dir) return;
  await mkdir(dir, { recursive: true });
  await page.screenshot({ path: `${dir}/${name}.png` });
  if (around) {
    // A close-up of the gizmo and the pill together, padded.
    const box = await page.evaluate((pill) => {
      const parts = [...document.querySelectorAll('#gizmo .gz-handle:not([hidden]), #gizmo .gz-centre')].map((e) => e.getBoundingClientRect());
      const left = Math.min(pill.left, ...parts.map((r) => r.left)), top = Math.min(pill.top, ...parts.map((r) => r.top));
      const right = Math.max(pill.right, ...parts.map((r) => r.right)), bottom = Math.max(pill.bottom, ...parts.map((r) => r.bottom));
      return { left, top, right, bottom, width: innerWidth, height: innerHeight };
    }, around);
    const x = Math.max(0, box.left - 60), y = Math.max(0, box.top - 60);
    const clip = { x, y, width: Math.min(box.width - x, box.right - box.left + 120), height: Math.min(box.height - y, box.bottom - box.top + 120) };
    await page.screenshot({ path: `${dir}/${name}-closeup.png`, clip });
  }
}

export async function exerciseTypedHandles(page, { shots = false } = {}) {
  await ready(page);
  await box(page, { x: 0, count: 1 });
  const A0 = await boundsOf(page, 'f1');
  const modes0 = await selectModes(page);
  await startMove(page);
  assert.equal(await pill(page), null, 'no field before a handle is used');

  // ---- Drag the X arrow: the pill shows the live X Distance beside the arrow, read-only and letting the pointer through.
  const arrow = await handle(page, 'axis-0');
  await page.mouse.move(arrow.x, arrow.y);
  await page.mouse.down();
  for (let step = 1; step <= 6; step++) await page.mouse.move(arrow.x + arrow.dx * 25 * step, arrow.y + arrow.dy * 25 * step);
  await pillIs(page, { mode: 'live', key: 'axis-0' });
  await page.waitForFunction(() => Number(document.querySelector('.gizmo-field input')?.value) > 0 && document.querySelector('.gizmo-field input').value === document.querySelector('#move-tx').value, null, { timeout: 10000 });
  const live = await pill(page);
  assert.deepEqual(live.units, ['mm']);
  assert.equal(live.values[0], await panel(page, 'tx'), 'the pill shows the panel X Distance');
  assert.equal(live.pointerEvents, 'none', 'the live pill lets every pointer event through');
  assert.equal(live.focused, -1, 'nothing is focused while dragging');
  const canvas = await page.locator('#viewport').boundingBox();
  assert.ok(live.rect.left >= canvas.x && live.rect.right <= canvas.x + canvas.width && live.rect.top >= canvas.y && live.rect.bottom <= canvas.y + canvas.height, 'inside the canvas');
  const dragged = await handle(page, 'axis-0');
  assert.ok(!(dragged.x >= live.rect.left && dragged.x <= live.rect.right && dragged.y >= live.rect.top && dragged.y <= live.rect.bottom), 'the pill is beside the arrow head, not over it');
  if (shots) await shoot(page, 'typed-handle-drag', live.rect);
  await page.mouse.up();
  await settled(page);

  // ---- Released: the same pill is now the field, focused with the panel's value selected.
  await pillIs(page, { mode: 'edit', key: 'axis-0' });
  await page.waitForFunction(() => document.activeElement?.closest('.gizmo-field') && document.activeElement.selectionEnd === document.activeElement.value.length && document.activeElement.selectionStart === 0, null, { timeout: 10000 });
  const field = await pill(page);
  const draggedTo = Number(await panel(page, 'tx'));
  assert.ok(draggedTo > 0, `the drag moved along +X (${draggedTo})`);
  assert.equal(field.values[0], await panel(page, 'tx'));
  assert.deepEqual([field.focused, field.selected, field.readOnly[0]], [0, true, false]);
  if (shots) await shoot(page, 'typed-handle-field', field.rect);

  // ---- Typing replaces it: the panel field, the preview and validation follow, exactly as typing in the panel.
  await page.keyboard.type('25');
  assert.equal(await panel(page, 'tx'), '25');
  await boundsWhere(page, 'f1', [A0.min[0] + 25, A0.min[1], A0.min[2], A0.max[0] + 25, A0.max[1], A0.max[2]]);
  // Shortcut keys type into the field: a digit is not a selection mode, S and Space do not open the palette.
  await page.keyboard.type('3');
  assert.equal(await panel(page, 'tx'), '253');
  await page.keyboard.press('Backspace');
  await page.keyboard.press('s');
  await page.keyboard.press('Space');
  assert.equal(await paletteOpen(page), false, 'S and Space typed into the field');
  assert.deepEqual(await selectModes(page), modes0, 'digits typed into the field leave the selection mode alone');
  assert.equal(await panel(page, 'tx'), '25s ', 'what was typed reached the panel field');
  // The panel refuses it (its field is marked invalid) and so does the canvas field.
  await page.waitForFunction(() => document.querySelector('#move-tx').getAttribute('aria-invalid') === 'true' && document.querySelector('.gizmo-field input').getAttribute('aria-invalid') === 'true', null, { timeout: 30000 });
  await page.keyboard.press('Backspace');
  await page.keyboard.press('Backspace');
  assert.equal(await panel(page, 'tx'), '25');
  await page.waitForFunction(() => document.querySelector('#move-tx').getAttribute('aria-invalid') !== 'true' && document.querySelector('.gizmo-field input').getAttribute('aria-invalid') !== 'true', null, { timeout: 30000 });
  // Typing in the panel shows in the canvas field.
  await page.locator('#move-ty').fill('4');
  await ready(page);
  await click(page, await handle(page, 'axis-1'));
  await pillIs(page, { mode: 'edit', key: 'axis-1' });
  assert.deepEqual((await pill(page)).values, ['4']);
  await page.keyboard.type('0');
  assert.equal(await panel(page, 'ty'), '0');
  // Enter from the field is OK of the command: one Move feature with that distance.
  await ready(page);
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => { const s = document.querySelector('#status'); return s.dataset.state === 'ready' && !s.dataset.moving && JSON.parse(s.dataset.features || '[]').length === 2; }, null, { timeout: 30000 });
  const moved = (await features(page)).at(-1);
  assert.equal(moved.type, 'move');
  assert.deepEqual(moved.t, [25, 0, 0]);
  assert.deepEqual(moved.r, [0, 0, 0]);
  await boundsWhere(page, 'f1', [A0.min[0] + 25, A0.min[1], A0.min[2], A0.max[0] + 25, A0.max[1], A0.max[2]]);
  await pillGone(page);
  assert.equal(await focusInPill(page), false, 'focus is not left in the hidden field');
  // ... so the shortcuts work again: Space opens the palette.
  await page.keyboard.press('Space');
  await page.waitForFunction(() => !document.querySelector('#command-palette').hidden, null, { timeout: 5000 });
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => document.querySelector('#command-palette').hidden, null, { timeout: 5000 });
  const A1 = await boundsOf(page, 'f1');

  // ---- A rotation arc, in degrees: drag it (live pill), release, type an angle; Esc cancels the command.
  await startMove(page);
  const arc = await handle(page, 'rotate-2', 1);
  await page.mouse.move(arc.x, arc.y);
  await page.mouse.down();
  // Along the ring from near one end of its longest run, part of the way to the other (not to 45°, the angle typed below: a
  // drag that already reads 45 leaves nothing for the typed value to wait for, and Esc would land mid-preview).
  for (const f of [0.2, 0.35, 0.5, 0.6]) { const p = arc.path[Math.round((arc.path.length - 1) * f)]; await page.mouse.move(p.x, p.y, { steps: 3 }); }
  await pillIs(page, { mode: 'live', key: 'rotate-2' });
  await page.waitForFunction(() => Math.abs(Number(document.querySelector('.gizmo-field input')?.value)) > 0 && document.querySelector('.gizmo-field input').value === document.querySelector('#move-rz').value, null, { timeout: 10000 });
  assert.deepEqual((await pill(page)).units, ['°']);
  await page.mouse.up();
  await settled(page);
  await pillIs(page, { mode: 'edit', key: 'rotate-2' });
  await page.waitForFunction(() => document.activeElement?.closest('.gizmo-field') && document.activeElement.selectionEnd === document.activeElement.value.length, null, { timeout: 10000 });
  assert.equal((await pill(page)).values[0], await panel(page, 'rz'));
  assert.notEqual(await panel(page, 'rz'), '45', 'the drag ends short of the angle typed next');
  await page.keyboard.type('45');
  assert.equal(await panel(page, 'rz'), '45');
  const half = (A1.max[0] - A1.min[0]) / 2;
  const cx = (A1.min[0] + A1.max[0]) / 2, cy = (A1.min[1] + A1.max[1]) / 2;
  await boundsWhere(page, 'f1', [cx - half * Math.SQRT2, cy - half * Math.SQRT2, A1.min[2], cx + half * Math.SQRT2, cy + half * Math.SQRT2, A1.max[2]]);
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => { const s = document.querySelector('#status'); return s.dataset.state === 'ready' && !s.dataset.moving; }, null, { timeout: 30000 });
  assert.equal((await features(page)).length, 2, 'Esc from the field cancelled the command');
  await boundsWhere(page, 'f1', [...A1.min, ...A1.max]);
  await pillGone(page);
  assert.equal(await focusInPill(page), false);
  // Cancel hands the keys to the viewport (not a hidden input, and not a timeline step the next key would act on).
  assert.equal(await page.evaluate(() => document.activeElement?.id), 'viewport', 'focus goes where Cancel puts it');

  // ---- Click an arc without dragging: its field, focused; an angle and Enter make one rotating Move.
  await startMove(page);
  await click(page, await handle(page, 'rotate-2', 8));
  await pillIs(page, { mode: 'edit', key: 'rotate-2' });
  await page.waitForFunction(() => Boolean(document.activeElement?.closest('.gizmo-field')), null, { timeout: 10000 });
  assert.equal((await pill(page)).values[0], '0', 'a click does not rotate');
  await page.keyboard.type('30');
  await ready(page);
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => { const s = document.querySelector('#status'); return s.dataset.state === 'ready' && !s.dataset.moving && JSON.parse(s.dataset.features || '[]').length === 3; }, null, { timeout: 30000 });
  const turned = (await features(page)).at(-1);
  assert.deepEqual([turned.type, turned.t, turned.r], ['move', [0, 0, 0], [0, 0, 30]]);

  // ---- A plane handle: two fields; Tab goes from the first to the second, and on out of the pill.
  await startMove(page);
  await click(page, await handle(page, 'plane-2'));
  await pillIs(page, { mode: 'edit', key: 'plane-2' });
  await page.waitForFunction(() => Boolean(document.activeElement?.closest('.gizmo-field')), null, { timeout: 10000 });
  let plane = await pill(page);
  assert.deepEqual([plane.values, plane.focused, plane.selected], [['0', '0'], 0, true]);
  await page.keyboard.type('5');
  await page.keyboard.press('Tab');
  plane = await pill(page);
  assert.deepEqual([plane.focused, plane.selected], [1, true], 'Tab: the second field, its text selected');
  await page.keyboard.type('7');
  assert.deepEqual([await panel(page, 'tx'), await panel(page, 'ty'), await panel(page, 'tz')], ['5', '7', '0']);
  await page.keyboard.press('Tab');
  plane = await pill(page);
  assert.deepEqual([plane.key, plane.focused, plane.selected], ['plane-2', 0, true], 'Tab goes round the pill: back to its first field, never off the canvas');
  // Tab walks the arrows: X, then Y; Shift+Tab back.
  await click(page, await handle(page, 'axis-0'));
  await pillIs(page, { mode: 'edit', key: 'axis-0' });
  await page.waitForFunction(() => Boolean(document.activeElement?.closest('.gizmo-field')), null, { timeout: 10000 });
  assert.deepEqual((await pill(page)).values, ['5']);
  await page.keyboard.press('Tab');
  await pillIs(page, { mode: 'edit', key: 'axis-1' });
  assert.deepEqual([(await pill(page)).values, (await pill(page)).focused, (await pill(page)).selected], [['7'], 0, true]);
  await page.keyboard.press('Shift+Tab');
  await pillIs(page, { mode: 'edit', key: 'axis-0' });
  assert.equal((await pill(page)).focused, 0);
  // ... and round: before the X arrow the last ring, after the last ring the X arrow again.
  await page.keyboard.press('Shift+Tab');
  await pillIs(page, { mode: 'edit', key: 'rotate-2' });
  assert.deepEqual([(await pill(page)).focused, (await pill(page)).selected], [0, true]);
  await page.keyboard.press('Tab');
  await pillIs(page, { mode: 'edit', key: 'axis-0' });
  assert.equal((await pill(page)).focused, 0);

  // ---- Set Pivot drags the pivot, which no panel field shows: no pill, no field.
  await page.locator('#move-pivot').click();
  await pillGone(page);
  const pivotArrow = await handle(page, 'axis-2');
  await page.mouse.move(pivotArrow.x, pivotArrow.y);
  await page.mouse.down();
  await page.mouse.move(pivotArrow.x + pivotArrow.dx * 60, pivotArrow.y + pivotArrow.dy * 60, { steps: 5 });
  assert.equal(await pill(page), null, 'no pill while the pivot is dragged');
  await page.mouse.up();
  await settled(page);
  assert.equal(await pill(page), null, 'no field after the pivot drag');
  await page.locator('#move-pivot').click();
  await pillIs(page, { mode: 'edit', key: 'axis-0' });

  // ---- A narrow window: the pill stays inside the canvas.
  for (const [width, height] of [[598, 1030], [420, 900]]) {
    await page.setViewportSize({ width, height });
    await page.waitForFunction(() => { const c = document.querySelector('#viewport'); return document.querySelector('canvas').dataset.viewSize === `${c.clientWidth}x${c.clientHeight}`; }, null, { timeout: 30000 });
    let checked = 0;
    for (const id of ['axis-0', 'axis-1', 'axis-2', 'rotate-0', 'rotate-1', 'rotate-2']) {
      const at = await handle(page, id, 8);
      const area = await page.locator('#viewport').boundingBox();
      if (at.x < area.x || at.x > area.x + area.width || at.y < area.y || at.y > area.y + area.height) continue;
      const owner = await page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.closest('[data-handle]')?.dataset.handle ?? null, at);
      if (owner !== id) continue; // under a panel in this window: not reachable by a click anyway
      await click(page, at);
      await pillIs(page, { mode: 'edit', key: id });
      const narrow = await pill(page);
      assert.ok(narrow.rect.left >= area.x - 0.5 && narrow.rect.right <= area.x + area.width + 0.5 && narrow.rect.top >= area.y - 0.5 && narrow.rect.bottom <= area.y + area.height + 0.5,
        `${id} at ${width} px: the pill ${JSON.stringify(narrow.rect)} is inside the canvas ${JSON.stringify(area)}`);
      checked++;
    }
    assert.ok(checked >= 2, `at ${width} px at least two handles were reachable and checked (${checked})`);
  }
  await page.setViewportSize({ width: 1400, height: 900 });
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => { const s = document.querySelector('#status'); return s.dataset.state === 'ready' && !s.dataset.moving; }, null, { timeout: 30000 });
  assert.equal((await features(page)).length, 3);

  // ---- A new primitive being positioned: its arrows' fields are Position X/Y/Z, the world coordinates the panel shows.
  await page.mouse.move(8, 8);
  await page.getByRole('button', { name: 'Create Box', exact: true }).click();
  await expectTool(page, 'plane');
  await originPlane(page, 'XY').click();
  await expectTool(page, 'corner');
  const rect = await page.locator('canvas').boundingBox();
  await page.mouse.click(rect.x + rect.width * 0.3, rect.y + rect.height * 0.75);
  await expectTool(page, 'size');
  await page.getByLabel('Length dimension', { exact: true }).fill('10');
  await page.getByLabel('Width dimension', { exact: true }).fill('10');
  await page.keyboard.press('Enter');
  await expectTool(page, 'edit');
  await ready(page);
  await page.locator('#gizmo').waitFor({ state: 'visible' });
  const before = await read(page, 'body-bounds');
  const fresh = Object.keys(before).find((id) => id !== 'f1');
  assert.ok(fresh, 'the new box is previewed');
  const x0 = Number(await page.locator('#panel-x').inputValue());
  await click(page, await handle(page, 'axis-0'));
  await pillIs(page, { mode: 'edit', key: 'axis-0' });
  await page.waitForFunction(() => Boolean(document.activeElement?.closest('.gizmo-field')), null, { timeout: 10000 });
  assert.equal((await pill(page)).values[0], await page.locator('#panel-x').inputValue(), 'the field shows Position X');
  await page.keyboard.type(String(x0 - 20));
  assert.equal(await page.locator('#panel-x').inputValue(), String(x0 - 20));
  await boundsWhere(page, fresh, [before[fresh].min[0] - 20, before[fresh].min[1], before[fresh].min[2], before[fresh].max[0] - 20, before[fresh].max[1], before[fresh].max[2]]);
  // Dragging the Y arrow shows the live Position Y.
  const yArrow = await handle(page, 'axis-1');
  await page.mouse.move(yArrow.x, yArrow.y);
  await page.mouse.down();
  for (let step = 1; step <= 4; step++) await page.mouse.move(yArrow.x + yArrow.dx * 30 * step, yArrow.y + yArrow.dy * 30 * step);
  await pillIs(page, { mode: 'live', key: 'axis-1' });
  await page.waitForFunction(() => document.querySelector('.gizmo-field input')?.value === document.querySelector('#panel-y').value, null, { timeout: 10000 });
  await page.mouse.up();
  await ready(page);
  await pillIs(page, { mode: 'edit', key: 'axis-1' });
  assert.equal((await pill(page)).values[0], await page.locator('#panel-y').inputValue());
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => { const s = document.querySelector('#status'); return s.dataset.state === 'ready' && s.dataset.editing === 'false' && JSON.parse(s.dataset.features || '[]').length === 4; }, null, { timeout: 30000 });
  await pillGone(page);
  assert.equal(await focusInPill(page), false);
  close((await boundsOf(page, fresh)).min[0], before[fresh].min[0] - 20, 1e-3, 'the box was made where Position X was typed');
}

// Fillet / Chamfer and Shell use the same pill and field at their handles: A and B mirror the size fields, Inside and Outside the
// thickness fields.
export async function exerciseTypedRoundShell(page) {
  const count = (n, flag) => page.waitForFunction(([want, busy]) => { const s = document.querySelector('#status'); return s.dataset.state === 'ready' && !s.dataset[busy] && JSON.parse(s.dataset.features || '[]').length === want; }, [n, flag], { timeout: 30000 });
  await ready(page);
  await startToEdit(page, { a: [0, 0], b: [40, 30] });
  await labelled(page, 'Height').fill('20');
  await page.keyboard.press('Enter');
  await count(1, 'rounding');
  await page.getByRole('button', { name: 'Fit view', exact: true }).click();
  await page.mouse.move(8, 8);

  // Fillet: select the top edge on the x = 40 side, drag its handle, release, type the radius.
  const near = (await createProjector(page))([40, 15, 20]);
  await page.mouse.move(near.x + 4, near.y);
  await page.mouse.move(near.x, near.y);
  await page.waitForFunction(() => document.querySelector('#viewport').dataset.preselectEdge !== '', null, { timeout: 5000 });
  await page.mouse.click(near.x, near.y);
  await page.waitForFunction(() => JSON.parse(document.querySelector('#viewport').dataset.edges).length === 1, null, { timeout: 5000 });
  const grip = await page.evaluate(() => {
    const host = document.querySelector('#round-gizmo');
    const disc = host.querySelector('.rg-handle.rg-a .rg-disc');
    const guide = host.querySelector('.rg-guide.rg-a');
    const box = document.querySelector('#viewport').getBoundingClientRect();
    const [x1, y1, x2, y2] = ['x1', 'y1', 'x2', 'y2'].map((name) => Number(guide.getAttribute(name)));
    const length = Math.hypot(x2 - x1, y2 - y1) || 1;
    return { x: box.left + Number(disc.getAttribute('cx')), y: box.top + Number(disc.getAttribute('cy')), dx: (x2 - x1) / length, dy: (y2 - y1) / length };
  });
  await page.mouse.move(grip.x, grip.y);
  await page.mouse.down();
  await page.mouse.move(grip.x + grip.dx * 40, grip.y + grip.dy * 40, { steps: 6 });
  await pillIs(page, { mode: 'live', key: 'a' });
  await page.waitForFunction(() => document.querySelector('.gizmo-field input').value === document.querySelector('#round-size').value && Number(document.querySelector('#round-size').value) > 0, null, { timeout: 10000 });
  assert.equal(await page.locator('#round-gizmo .rg-label.rg-a').evaluate((e) => e.hasAttribute('hidden')), true, 'the pill shows the value instead of the SVG label');
  await page.mouse.up();
  await ready(page);
  await pillIs(page, { mode: 'edit', key: 'a' });
  await page.waitForFunction(() => document.activeElement?.closest('.gizmo-field') && document.activeElement.selectionStart === 0 && document.activeElement.selectionEnd === document.activeElement.value.length, null, { timeout: 10000 });
  const roundHandle = await page.evaluate(() => { const r = document.querySelector('#round-gizmo .rg-handle.rg-a .rg-disc').getBoundingClientRect(); const x = r.x + r.width / 2, y = r.y + r.height / 2; return document.elementFromPoint(x, y)?.closest('[data-handle]')?.dataset.handle; });
  assert.equal(roundHandle, 'round-a', 'the field leaves the handle uncovered');
  assert.equal(await page.locator('#round-gizmo .rg-handle.rg-b').evaluate((e) => e.hasAttribute('hidden')), true, 'one handle (an equal round), not A and B');
  await page.keyboard.type('2');
  assert.equal(await page.locator('#round-size').inputValue(), '2');
  assert.equal(await page.locator('#round-size2').inputValue(), '2', 'the one handle\'s size is both sides of the edge');
  await page.waitForFunction(() => JSON.parse(document.querySelector('#status').dataset.roundDraft || 'null')?.size === 2 && document.querySelector('#status').dataset.state === 'ready', null, { timeout: 30000 });
  await page.keyboard.press('Enter');
  await count(2, 'rounding');
  const round = (await features(page)).at(-1);
  assert.deepEqual([round.type, round.size], ['round', 2]);
  await pillGone(page);
  assert.equal(await focusInPill(page), false);

  // Shell: no field until a face is picked; then the Inside field opens by itself at its handle, focused with its text selected,
  // so the thickness is typed and Enter applies it without touching the handle.
  const shellFaces = (n) => page.waitForFunction((want) => JSON.parse(document.querySelector('#status').dataset.shellDraft || 'null')?.faces?.length === want && document.querySelector('#status').dataset.state === 'ready', n, { timeout: 30000 });
  await page.locator('#tool-shell').click();
  await page.locator('#shell-panel').waitFor({ state: 'visible' });
  assert.equal(await pill(page), null, 'no field before a face is picked');
  const top = (await createProjector(page))([15, 15, 20]);
  await page.mouse.click(top.x, top.y);
  await shellFaces(1);
  await pillIs(page, { mode: 'edit', key: 'inside' });
  await page.waitForFunction(() => document.activeElement?.closest('.gizmo-field') && document.activeElement.selectionStart === 0 && document.activeElement.selectionEnd === document.activeElement.value.length, null, { timeout: 10000 });
  assert.equal((await pill(page)).values[0], await page.locator('#shell-inside').inputValue());
  if (process.env.TYPED_FOCUS_SHOTS) {
    await mkdir(process.env.TYPED_FOCUS_SHOTS, { recursive: true });
    await page.mouse.move(8, 8);
    await page.screenshot({ path: `${process.env.TYPED_FOCUS_SHOTS}/shell-start-field-focused.png` });
  }
  // Picking another face is still a plain canvas click: it takes the face, and the field does not take the focus back.
  const project = await createProjector(page);
  const side = await page.evaluate((points) => points.find(({ x, y }) => document.elementFromPoint(x, y)?.tagName === 'CANVAS') ?? null,
    [[20, 0, 8], [8, 0, 5], [32, 0, 5], [20, 0, 3]].map((point) => project(point)));
  assert.ok(side, 'a point of the front face is on the open canvas');
  await page.mouse.click(side.x, side.y);
  await shellFaces(2);
  await page.waitForTimeout(150);
  assert.equal(await focusInPill(page), false, 'the second face click keeps the focus off the field: it opens once per command');
  await pillIs(page, { mode: 'edit', key: 'inside' });
  await page.mouse.click(side.x, side.y);
  await shellFaces(1);
  assert.equal(await focusInPill(page), false, 'nor on later renders');
  // Back in the field (a click on it), a number and Enter.
  const box = (await pill(page)).rect;
  await page.mouse.click((box.left + box.right) / 2, (box.top + box.bottom) / 2);
  await page.waitForFunction(() => Boolean(document.activeElement?.closest('.gizmo-field')), null, { timeout: 10000 });
  await page.keyboard.press('Control+a');
  await page.keyboard.type('3');
  assert.equal(await page.locator('#shell-inside').inputValue(), '3');
  await page.waitForFunction(() => JSON.parse(document.querySelector('#status').dataset.shellDraft || 'null')?.insideThickness === 3 && document.querySelector('#status').dataset.state === 'ready', null, { timeout: 30000 });
  await page.keyboard.press('Enter');
  await count(3, 'shelling');
  const shell = (await features(page)).at(-1);
  assert.deepEqual([shell.type, shell.insideThickness, shell.faces.length], ['shell', 3, 1]);
  await pillGone(page);

  // A second Shell, typed at once: pick the face, type, Enter. The field opened by itself is what was typed in.
  await page.keyboard.press('Control+z');
  await count(2, 'shelling');
  await page.locator('#tool-shell').click();
  await page.locator('#shell-panel').waitFor({ state: 'visible' });
  await page.mouse.click(top.x, top.y);
  await shellFaces(1);
  await page.waitForFunction(() => Boolean(document.activeElement?.closest('.gizmo-field')), null, { timeout: 10000 });
  await page.keyboard.type('2.5');
  assert.equal(await page.locator('#shell-inside').inputValue(), '2.5', 'the typed number replaced the thickness');
  await page.waitForFunction(() => JSON.parse(document.querySelector('#status').dataset.shellDraft || 'null')?.insideThickness === 2.5 && document.querySelector('#status').dataset.state === 'ready', null, { timeout: 30000 });
  await page.keyboard.press('Enter');
  await count(3, 'shelling');
  const typed = (await features(page)).at(-1);
  assert.deepEqual([typed.type, typed.insideThickness], ['shell', 2.5]);
  await pillGone(page);
  await page.keyboard.press('Space');
  await page.waitForFunction(() => !document.querySelector('#command-palette').hidden, null, { timeout: 5000 });
  await page.keyboard.press('Escape');
}
