import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { box, ready } from './component-inspect-helpers.js';
import { createProjector } from './projection.js';
import { originPlane } from './origin-pick.js';

// The face gizmo (face-gizmo.js, face-gizmo-layout.js) with real pointer and keyboard input, drawn like the Move gizmo: each handle
// in the colour of the world axis it is drawn in (a top face: a blue push arrow, a red and a green tilt arc; a side face its own
// axes), the nearest handle lit before the press and the one taken, the arrow end-on and arcs edge-on faded and taking nothing;
// while a handle is dragged the others hide, a guide line or the swept wedge shows the drag and the pill the value; after the drag
// the pill is a field that writes the panel field (Press Pull's Distance and tilts, face Extrude's Distance and Taper, the
// construction plane's number), Tab walks the handles, and Esc still cancels. The second arrow of a two-sided face Extrude matches
// the first. FACE_GIZMO_SHOTS=<dir> saves screenshots (and close-ups of the gizmo).
const COLOURS = ['rgb(255, 107, 107)', 'rgb(107, 211, 107)', 'rgb(107, 168, 255)'];
const LIT = ['rgb(255, 179, 176)', 'rgb(180, 242, 176)', 'rgb(184, 214, 255)'];
const status = (page) => page.locator('#status');
const data = async (page, name) => { const text = await status(page).getAttribute(`data-${name}`); return text === null ? null : JSON.parse(text); };
const features = async (page) => (await data(page, 'features')) ?? [];
const settled = (page) => page.waitForFunction(() => { const s = document.querySelector('#status'); return s.dataset.state === 'ready' && !s.dataset.pending; }, null, { timeout: 30000 });
const region = (page, face, key) => page.locator(`.viewcube-face[data-face="${face}"] [data-key="${key}"]`);
const hovered = (page, gizmo = 'face-gizmo') => page.evaluate((id) => document.querySelector(`#${id} [data-hover]`)?.dataset.handle ?? null, gizmo);
const faded = (page, gizmo = 'face-gizmo') => page.evaluate((id) => [...document.querySelectorAll(`#${id} .gz-handle[data-faded]:not([hidden])`)].map((g) => g.dataset.handle).sort(), gizmo);
const shown = (page, gizmo = 'face-gizmo') => page.evaluate((id) => [...document.querySelectorAll(`#${id} .gz-handle:not([hidden]):not([data-faded])`)].map((g) => g.dataset.handle).sort(), gizmo);
const stroke = (page, selector, part) => page.evaluate(([s, p]) => getComputedStyle(document.querySelector(`${s} ${p}`)).stroke, [selector, part]);
const fill = (page, selector) => page.evaluate((s) => getComputedStyle(document.querySelector(s)).fill, selector);
const lerp = (a, b, t) => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
const gap = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

// Screen geometry of a face gizmo in page pixels: its centre, the arrow (shaft start, base, tip, unit direction), each arc's
// points and the taper grip's centre.
const geometry = (page, gizmo = 'face-gizmo') => page.evaluate((id) => {
  const root = document.querySelector(`#${id}`);
  const box = root.getBoundingClientRect();
  const at = (x, y) => ({ x: box.x + Number(x), y: box.y + Number(y) });
  const c = root.querySelector('.gz-centre');
  const out = { centre: at(c.getAttribute('cx'), c.getAttribute('cy')), arcs: {} };
  const push = root.querySelector('[data-handle="push"]:not([hidden])');
  if (push) {
    const line = push.querySelector('.gz-line');
    const [x1, y1, x2, y2] = ['x1', 'y1', 'x2', 'y2'].map((name) => line.getAttribute(name));
    const tip = at(...push.querySelector('.gz-shape').getAttribute('points').split(' ')[0].split(','));
    const length = Math.hypot(tip.x - out.centre.x, tip.y - out.centre.y) || 1;
    out.arrow = { start: at(x1, y1), base: at(x2, y2), tip, dir: { x: (tip.x - out.centre.x) / length, y: (tip.y - out.centre.y) / length }, length };
  }
  for (const g of root.querySelectorAll('[data-handle^="tilt"]:not([hidden])')) {
    // A usable arc is one run; a faded one keeps only its parts beyond the arrow's reach (several runs, maybe none).
    out.arcs[g.dataset.handle] = (g.querySelector('.gz-arc').getAttribute('d') || '').split('M').filter(Boolean).flatMap((run) => run.split('L').map((pair) => at(...pair.split(','))));
  }
  const grip = root.querySelector('[data-handle="taper"]:not([hidden]) .gz-hit-dot');
  if (grip) out.taper = at(grip.getAttribute('cx'), grip.getAttribute('cy'));
  return out;
}, gizmo);

// The pill: shown or not, its mode and handle, its value, unit and letter colour, whether it holds the focus with its text selected.
const pill = (page) => page.evaluate(() => {
  const root = document.querySelector('.gizmo-field');
  if (!root || root.hidden) return null;
  const input = root.querySelector('.gf-slot:not([hidden]) input');
  const active = document.activeElement;
  return { mode: root.dataset.mode, key: root.dataset.key, value: input.value, unit: root.querySelector('.gf-slot:not([hidden]) .gf-unit').textContent,
    letter: getComputedStyle(root.querySelector('.gf-slot:not([hidden]) .gf-axis')).color, focused: root.contains(active),
    selected: active === input && input.selectionStart === 0 && input.selectionEnd === input.value.length, rect: root.getBoundingClientRect().toJSON() };
});
const pillIs = (page, mode, key) => page.waitForFunction(([m, k]) => {
  const root = document.querySelector('.gizmo-field');
  return Boolean(root) && !root.hidden && root.dataset.mode === m && root.dataset.key === k && (m !== 'edit' || root.contains(document.activeElement));
}, [mode, key], { timeout: 10000 });
const pillGone = (page) => page.waitForFunction(() => document.querySelector('.gizmo-field')?.hidden !== false, null, { timeout: 30000 });
const focusInPill = (page) => page.evaluate(() => Boolean(document.activeElement?.closest('.gizmo-field')));
const valueIs = (page, selector, text) => page.waitForFunction(([s, t]) => document.querySelector(s)?.value === t, [selector, text], { timeout: 15000 });
// Only the dragged handle stays visible while it is dragged.
const visibleHandles = (page, gizmo = 'face-gizmo') => page.evaluate((id) => [...document.querySelectorAll(`#${id} .gz-handle:not([hidden])`)].filter((g) => getComputedStyle(g).visibility !== 'hidden').map((g) => g.dataset.handle).sort(), gizmo);

// Resolves once the camera has held still for three drawn frames.
const viewSettled = (page) => page.evaluate(() => new Promise((resolve) => {
  let last = null, same = 0;
  const tick = () => { const c = document.querySelector('canvas').dataset.camera; same = c === last ? same + 1 : 0; last = c; if (same >= 3) resolve(); else requestAnimationFrame(tick); };
  tick();
}));
async function settle(page, direction) {
  await page.waitForFunction((want) => {
    const now = document.querySelector('#view-cube').dataset.direction.split(',').map(Number);
    return want.every((v, i) => Math.abs(v - now[i]) < 0.011);
  }, direction, { timeout: 10000 });
  await viewSettled(page);
  await page.mouse.move(8, 8);
}
// The isometric corner of the ViewCube, on whichever face shows it now.
async function isometric(page) {
  const at = await page.evaluate(() => {
    for (const button of document.querySelectorAll('#view-cube [data-key="1,-1,1"]')) {
      const r = button.getBoundingClientRect();
      const x = r.x + r.width / 2, y = r.y + r.height / 2;
      if (r.width && document.elementFromPoint(x, y) === button) return { x, y };
    }
    return null;
  });
  assert.ok(at, 'an isometric corner of the ViewCube is in view');
  await page.mouse.click(at.x, at.y);
  await settle(page, [0.58, -0.58, 0.58]);
}
async function shoot(page, dir, name) {
  if (!dir) return;
  await mkdir(dir, { recursive: true });
  await page.screenshot({ path: `${dir}/face-gizmo-${name}.png` });
  // A tight close-up of the gizmo (and the second arrow, the pill), padded.
  const clip = await page.evaluate(() => {
    const parts = [...document.querySelectorAll('#face-gizmo:not([hidden]) .gz-handle:not([hidden]), #face-gizmo:not([hidden]) .gz-centre, #plane-gizmo:not([hidden]) .gz-handle:not([hidden]), #plane-gizmo:not([hidden]) .gz-centre, #extrude-gizmo-2:not([hidden]) [data-handle]:not([hidden]), .gizmo-field:not([hidden])')]
      .map((e) => e.getBoundingClientRect()).filter((r) => r.width || r.height);
    if (!parts.length) return null;
    const left = Math.min(...parts.map((r) => r.left)) - 24, top = Math.min(...parts.map((r) => r.top)) - 24;
    const right = Math.max(...parts.map((r) => r.right)) + 24, bottom = Math.max(...parts.map((r) => r.bottom)) + 24;
    const x = Math.max(0, left), y = Math.max(0, top);
    return { x, y, width: Math.min(innerWidth, right) - x, height: Math.min(innerHeight, bottom) - y };
  });
  if (clip && clip.width > 0 && clip.height > 0) await page.screenshot({ path: `${dir}/face-gizmo-${name}-closeup.png`, clip });
}
async function hoverAt(page, point, gizmo = 'face-gizmo') {
  await page.mouse.move(point.x, point.y);
  return hovered(page, gizmo);
}
// A press and a drag through `steps` pointer moves (so the pointer-move handlers see each), released unless asked not to.
async function dragFrom(page, from, to, { steps = 10, release = true } = {}) {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps });
  if (release) await page.mouse.up();
}
// The centre of a face of body f1: `face` is '+z', '+x', ... ; picked by a real hover and click.
async function selectFace(page, face) {
  const bounds = (await data(page, 'body-bounds')).f1;
  const c = bounds.min.map((v, i) => (v + bounds.max[i]) / 2);
  const axis = 'xyz'.indexOf(face[1]);
  c[axis] = face[0] === '+' ? bounds.max[axis] : bounds.min[axis];
  const at = (await createProjector(page))(c);
  const picked = () => page.evaluate((want) => (document.querySelector('#viewport').dataset.selection || '').includes(want), ` ${face}`);
  if (await picked()) return; // a click on a selected face would toggle it off
  await page.mouse.move(at.x - 3, at.y);
  await page.mouse.move(at.x, at.y);
  await page.mouse.click(at.x, at.y);
  await page.waitForFunction((want) => (document.querySelector('#viewport').dataset.selection || '').includes(want), ` ${face}`, { timeout: 10000 });
  await page.mouse.move(8, 8);
}
async function zoomAt(page, point, clicks = 2) {
  await page.mouse.move(point.x, point.y);
  for (let i = 0; i < clicks; i++) await page.mouse.wheel(0, -120);
  await viewSettled(page);
  await page.mouse.move(8, 8);
}
async function startFaceEdit(page, face = '+z') {
  await selectFace(page, face);
  await page.keyboard.press('m');
  await page.locator('#move-panel[data-mode="face"]').waitFor({ state: 'visible' });
  await page.locator('#face-gizmo').waitFor({ state: 'visible' });
  await settled(page);
}
async function escapeTo(page, panelSelector) {
  await page.keyboard.press('Escape');
  await page.locator(panelSelector).waitFor({ state: 'hidden' });
  await settled(page);
}
async function model(page) {
  await ready(page);
  await box(page, { x: 0, count: 1, l: 40, w: 40, h: 20 });
  await page.locator('.viewcube-home').click();
  await viewSettled(page);
  await isometric(page);
}

// ---- Press Pull (Move with one flat face): colours, picking, drags, the typed field, Tab and Esc.
export async function exercisePressPull(page, { shots = null } = {}) {
  await model(page);
  const before = (await features(page)).length;
  await startFaceEdit(page, '+z');
  // The Distance is ready to type the moment the command starts: the field at the arrow, focused, its text selected.
  await pillIs(page, 'edit', 'push');
  assert.deepEqual(await pill(page).then((p) => [p.focused, p.selected, p.unit, p.value]), [true, true, 'mm', await page.locator('#face-distance').inputValue()]);
  let g = await geometry(page);
  await zoomAt(page, g.centre, 1);
  g = await geometry(page);

  // A top face: a blue arrow (Z), a red arc (about X) and a green one (about Y); every handle usable from the isometric view.
  assert.deepEqual(await page.evaluate(() => ['push', 'tilt-0', 'tilt-1'].map((id) => document.querySelector(`#face-gizmo [data-handle="${id}"]`).dataset.axis)), ['2', '0', '1']);
  assert.equal(await stroke(page, '#face-gizmo [data-handle="push"]', '.gz-line'), COLOURS[2], 'the arrow is blue');
  assert.equal(await fill(page, '#face-gizmo [data-handle="push"] .gz-shape'), COLOURS[2], 'its head too');
  assert.equal(await stroke(page, '#face-gizmo [data-handle="tilt-0"]', '.gz-arc'), COLOURS[0], 'the arc about X is red');
  assert.equal(await stroke(page, '#face-gizmo [data-handle="tilt-1"]', '.gz-arc'), COLOURS[1], 'the arc about Y is green');
  assert.deepEqual(await faded(page), [], 'nothing faded in the isometric view');
  // The Move arrow's size: 86 px when square to the view (shorter here, foreshortened), a 16 px head; the arcs outside its reach.
  assert.ok(g.arrow.length > 40 && g.arrow.length <= 86.5, `arrow length ${g.arrow.length}`);
  assert.ok(Math.abs(gap(g.arrow.base, g.arrow.tip) - 16) < 0.6, `head length ${gap(g.arrow.base, g.arrow.tip)}`);
  for (const [id, arc] of Object.entries(g.arcs)) {
    assert.equal(arc.length, 17, `${id} is a short arc`);
    assert.ok(Math.min(...arc.map((p) => gap(p, g.centre))) > 40, `${id} lies outside the arrow's reach`);
  }
  if (shots) await shoot(page, shots, 'iso');

  // Nearest-handle picking, lit before the press in a lighter shade of the handle's colour.
  const onArrow = lerp(g.arrow.start, g.arrow.tip, 0.6);
  assert.equal(await hoverAt(page, onArrow), 'push', 'on the arrow');
  assert.equal(await stroke(page, '#face-gizmo [data-handle="push"]', '.gz-line'), LIT[2], 'lit in light blue');
  const beside = { x: onArrow.x - g.arrow.dir.y * 9, y: onArrow.y + g.arrow.dir.x * 9 };
  assert.equal(await hoverAt(page, beside), 'push', '9 px beside the arrow');
  const arc0 = g.arcs['tilt-0'];
  assert.equal(await hoverAt(page, arc0[8]), 'tilt-0', 'on the red arc');
  assert.equal(await stroke(page, '#face-gizmo [data-handle="tilt-0"]', '.gz-arc'), LIT[0], 'lit in light red');
  const out = { x: arc0[8].x + (arc0[8].x - g.centre.x) / gap(arc0[8], g.centre) * 8, y: arc0[8].y + (arc0[8].y - g.centre.y) / gap(arc0[8], g.centre) * 8 };
  assert.equal(await hoverAt(page, out), 'tilt-0', '8 px outside the red arc');
  assert.equal(await hoverAt(page, g.arcs['tilt-1'][8]), 'tilt-1', 'on the green arc');
  if (shots) await shoot(page, shots, 'hover');
  assert.equal(await hoverAt(page, g.centre), null, 'the centre takes nothing');
  assert.equal(await hoverAt(page, { x: g.centre.x + 260, y: g.centre.y + 220 }), null, 'far away nothing is lit');
  await page.mouse.move(8, 8);

  // ---- Drag the arrow: the arcs hide, a blue guide runs along it through the centre, the pill shows the distance live.
  const distanceBefore = await page.locator('#face-distance').inputValue();
  await dragFrom(page, onArrow, { x: onArrow.x + g.arrow.dir.x * 45, y: onArrow.y + g.arrow.dir.y * 45 }, { steps: 9, release: false });
  await page.waitForFunction((was) => document.querySelector('#face-distance').value !== was, distanceBefore, { timeout: 10000 });
  await pillIs(page, 'live', 'push');
  const during = await page.evaluate(() => ({
    guide: [...document.querySelectorAll('#face-gizmo .gz-guide:not([hidden])')].map((l) => ({ axis: l.dataset.axis, stroke: getComputedStyle(l).stroke })),
    wedge: !document.querySelector('#face-gizmo .gz-wedge').hasAttribute('hidden'),
  }));
  assert.deepEqual(during, { guide: [{ axis: '2', stroke: COLOURS[2] }], wedge: false }, 'one blue guide along the arrow');
  assert.deepEqual(await visibleHandles(page), ['push'], 'only the dragged arrow stays shown');
  const live = await pill(page);
  assert.equal(live.value, await page.locator('#face-distance').inputValue(), 'the pill shows the panel distance');
  assert.equal(live.letter, COLOURS[2], 'its letter is blue');
  const through = await page.evaluate(() => {
    const l = document.querySelector('#face-gizmo .gz-guide'); const c = document.querySelector('#face-gizmo .gz-centre');
    const [x1, y1, x2, y2] = ['x1', 'y1', 'x2', 'y2'].map((n) => Number(l.getAttribute(n))); const [cx, cy] = [Number(c.getAttribute('cx')), Number(c.getAttribute('cy'))];
    return Math.abs((x2 - x1) * (cy - y1) - (y2 - y1) * (cx - x1)) / Math.hypot(x2 - x1, y2 - y1);
  });
  assert.ok(through < 0.05, `the guide passes through the centre (${through} px)`);
  if (shots) await shoot(page, shots, 'drag-push');
  await page.mouse.up();
  await settled(page);
  const dragged = Number(await page.locator('#face-distance').inputValue());
  assert.ok(dragged > 0, `dragging along the arrow pushes out (${dragged})`);
  assert.equal(await page.evaluate(() => document.querySelectorAll('#face-gizmo .gz-guide:not([hidden])').length), 0, 'the guide goes with the drag');
  assert.deepEqual(await visibleHandles(page), ['push', 'tilt-0', 'tilt-1'], 'every handle is back');

  // Released: the pill is the field, focused with its text selected; typing replaces the value and writes the panel's Distance.
  await pillIs(page, 'edit', 'push');
  const edit = await pill(page);
  assert.deepEqual([edit.focused, edit.selected, edit.unit, edit.value], [true, true, 'mm', String(dragged)]);
  await page.keyboard.type('7.25');
  await valueIs(page, '#face-distance', '7.25');
  await page.waitForFunction(() => JSON.parse(document.querySelector('#status').dataset.faceDraft || 'null')?.distance === 7.25, null, { timeout: 15000 });
  await settled(page);
  if (shots) await shoot(page, shots, 'field-edit');
  // The pill keeps clear of the arrow's head.
  const placed = await pill(page);
  g = await geometry(page);
  const overHead = g.arrow.tip.x > placed.rect.left && g.arrow.tip.x < placed.rect.right && g.arrow.tip.y > placed.rect.top && g.arrow.tip.y < placed.rect.bottom;
  assert.equal(overHead, false, 'the field does not cover the arrow tip');

  // Tab walks the handles: push, tilt horizontal, tilt vertical, then out of the pill; Shift+Tab back.
  await page.keyboard.press('Tab');
  await pillIs(page, 'edit', 'tilt-0');
  assert.deepEqual(await pill(page).then((p) => [p.unit, p.letter, p.selected, p.value]), ['°', COLOURS[0], true, await page.locator('#face-tilt-0').inputValue()]);
  await page.keyboard.press('Tab');
  await pillIs(page, 'edit', 'tilt-1');
  assert.equal((await pill(page)).letter, COLOURS[1]);
  await page.keyboard.press('Shift+Tab');
  await pillIs(page, 'edit', 'tilt-0');
  await page.keyboard.press('Tab');
  await pillIs(page, 'edit', 'tilt-1');
  await page.keyboard.press('Tab');
  await pillIs(page, 'edit', 'push');
  assert.equal((await pill(page)).selected, true, 'Tab goes round: after the last handle the arrow again, its text selected');

  // ---- Drag the red arc through eight of its samples (25°): the wedge shows the sweep, the pill the angle.
  g = await geometry(page);
  const arc = g.arcs['tilt-0'];
  const tiltBefore = await page.locator('#face-tilt-0').inputValue();
  await page.mouse.move(arc[4].x, arc[4].y);
  assert.equal(await hovered(page), 'tilt-0');
  await page.mouse.down();
  for (let step = 5; step <= 12; step++) await page.mouse.move(arc[step].x, arc[step].y, { steps: 2 });
  await page.waitForFunction((was) => {
    const wedge = document.querySelector('#face-gizmo .gz-wedge');
    return document.querySelector('#face-tilt-0').value !== was && !wedge.hasAttribute('hidden') && Math.abs(Number(wedge.dataset.degrees)) === 25;
  }, tiltBefore, { timeout: 10000 });
  const sweep = await page.evaluate(() => ({
    axis: document.querySelector('#face-gizmo .gz-wedge').dataset.axis, degrees: Number(document.querySelector('#face-gizmo .gz-wedge').dataset.degrees),
    fill: getComputedStyle(document.querySelector('#face-gizmo .gz-wedge')).fill, guides: document.querySelectorAll('#face-gizmo .gz-guide:not([hidden])').length,
    faint: Boolean(document.querySelector('#face-gizmo [data-handle="tilt-0"] .gz-arc-faint').getAttribute('d')),
  }));
  assert.deepEqual([sweep.axis, sweep.fill, sweep.guides, sweep.faint], ['0', LIT[0], 0, true], 'a light red wedge, the circle faint behind it');
  assert.ok(Math.abs(sweep.degrees) === 25, `the wedge sweeps 25° (${sweep.degrees})`);
  assert.deepEqual(await visibleHandles(page), ['tilt-0'], 'only the dragged arc stays shown');
  await pillIs(page, 'live', 'tilt-0');
  assert.equal((await pill(page)).value, await page.locator('#face-tilt-0').inputValue());
  if (shots) await shoot(page, shots, 'drag-tilt');
  await page.mouse.up();
  await settled(page);
  assert.equal(Math.abs(Number(await page.locator('#face-tilt-0').inputValue())), 25);
  await pillIs(page, 'edit', 'tilt-0');
  await page.keyboard.type('12.5');
  await valueIs(page, '#face-tilt-0', '12.5');
  await page.waitForFunction(() => JSON.parse(document.querySelector('#status').dataset.faceDraft || 'null')?.tilt?.[0] === 12.5, null, { timeout: 15000 });
  await settled(page);

  // ---- Esc from the field cancels the command, as from the panel field: nothing is added, the pill and the panel go.
  await page.keyboard.press('Shift+Tab');
  await pillIs(page, 'edit', 'push');
  await escapeTo(page, '#move-panel');
  await pillGone(page);
  assert.equal((await features(page)).length, before, 'Esc from the field commits nothing');
  assert.equal(await focusInPill(page), false);

  // ---- Esc during a drag ends the drag and the command, as before; no field is left focused.
  await startFaceEdit(page, '+z');
  g = await geometry(page);
  await dragFrom(page, lerp(g.arrow.start, g.arrow.tip, 0.6), lerp(g.arrow.start, g.arrow.tip, 1.3), { steps: 6, release: false });
  await page.waitForFunction(() => document.querySelector('#face-gizmo')?.dataset.dragging === 'true', null, { timeout: 10000 });
  await page.keyboard.press('Escape');
  await page.locator('#move-panel').waitFor({ state: 'hidden' });
  await page.mouse.up();
  await settled(page);
  assert.equal((await features(page)).length, before, 'Esc during a drag commits nothing');
  assert.equal(await focusInPill(page), false, 'a cancelled drag leaves no field focused');
  await pillGone(page);

  // ---- A side face (+X): a red arrow; its arcs turn about its own right and up, Y and Z: green and blue.
  await startFaceEdit(page, '+x');
  assert.equal(await page.locator('#face-gizmo [data-handle="push"]').getAttribute('data-axis'), '0');
  assert.equal(await stroke(page, '#face-gizmo [data-handle="push"]', '.gz-line'), COLOURS[0], 'a side face\'s arrow is red');
  const arcs = [await stroke(page, '#face-gizmo [data-handle="tilt-0"]', '.gz-arc'), await stroke(page, '#face-gizmo [data-handle="tilt-1"]', '.gz-arc')];
  assert.deepEqual([...arcs].sort(), [COLOURS[1], COLOURS[2]].sort(), 'its arcs are green and blue');
  if (shots) await shoot(page, shots, 'side');
  await escapeTo(page, '#move-panel');
  assert.equal((await features(page)).length, before);
}

// ---- The hard views: Front fades the arc seen edge-on; Top fades the end-on arrow and both arcs, and the value is still typed.
export async function exerciseFaceHardViews(page, { shots = null } = {}) {
  await model(page);
  const before = (await features(page)).length;
  await startFaceEdit(page, '+z');
  // Drag the arrow once so the field sits at it.
  let g = await geometry(page);
  await dragFrom(page, lerp(g.arrow.start, g.arrow.tip, 0.6), lerp(g.arrow.start, g.arrow.tip, 1.2), { steps: 6 });
  await settled(page);
  await pillIs(page, 'edit', 'push');

  await region(page, 'Front', '0,-1,0').click();
  await settle(page, [0, -1, 0]);
  assert.deepEqual(await faded(page), ['tilt-0'], 'Front: the arc about X is edge-on');
  assert.deepEqual(await shown(page), ['push', 'tilt-1']);
  g = await geometry(page);
  assert.equal(await hoverAt(page, lerp(g.arrow.start, g.arrow.tip, 0.6)), 'push');
  assert.equal(await hoverAt(page, g.arcs['tilt-1'][8]), 'tilt-1');
  for (const point of g.arcs['tilt-0']) assert.notEqual(await hoverAt(page, point), 'tilt-0', 'the faded arc is not taken');
  // Edge-on, the faded arc keeps only its part beyond the arrow's tip: it never lies over the arrow.
  assert.ok(g.arcs['tilt-0'].every((p) => gap(p, g.centre) >= 95), 'the faded arc stays beyond the arrow');
  assert.equal(await page.evaluate(() => getComputedStyle(document.querySelector('#face-gizmo [data-handle="tilt-0"]')).opacity), '0.22');
  await page.mouse.move(lerp(g.arrow.start, g.arrow.tip, 0.6).x, lerp(g.arrow.start, g.arrow.tip, 0.6).y);
  if (shots) await shoot(page, shots, 'front');
  await page.mouse.move(8, 8);

  await isometric(page);
  await region(page, 'Top', '0,0,1').click();
  await settle(page, [0, 0, 1]);
  assert.deepEqual(await faded(page), ['push', 'tilt-0', 'tilt-1'], 'Top: the arrow points at the camera, both arcs are edge-on');
  g = await geometry(page);
  assert.ok(g.arrow.length < 0.3 * 86, `the arrow is end-on (${g.arrow.length} px)`);
  // The faded arcs keep only their outer ends (no grip): nothing of them lies along the end-on arrow.
  for (const [id, arc] of Object.entries(g.arcs)) assert.ok(arc.every((p) => gap(p, g.centre) >= 95), `faded ${id} is drawn only outside the arrow's reach`);
  assert.equal(await page.evaluate(() => [...document.querySelectorAll('#face-gizmo [data-handle^="tilt"] .gz-shape')].every((d) => !d.getAttribute('d'))), true, 'no grip dots on faded arcs');
  for (const point of [g.centre, g.arrow.tip, ...Object.values(g.arcs).flat()]) {
    assert.equal(await hoverAt(page, point), null, 'nothing is taken from Top');
  }
  // No hit area at the end-on arrow: a press there is the canvas's.
  assert.equal(await page.evaluate(({ x, y }) => Boolean(document.elementFromPoint(x, y)?.closest('#face-gizmo [data-handle]')), g.arrow.tip), false);
  // The value is still typed at the faded arrow.
  const field = await pill(page);
  assert.deepEqual([field.mode, field.key], ['edit', 'push'], 'the field stays at the faded arrow');
  await page.locator('.gizmo-field .gf-slot:not([hidden]) input').fill('6.5');
  await valueIs(page, '#face-distance', '6.5');
  await page.waitForFunction(() => JSON.parse(document.querySelector('#status').dataset.faceDraft || 'null')?.distance === 6.5, null, { timeout: 15000 });
  await settled(page);
  if (shots) await shoot(page, shots, 'top');
  await escapeTo(page, '#move-panel');
  assert.equal((await features(page)).length, before);
}

// ---- Face Extrude: the arrow's field is the panel Distance, the grip's the Taper; Symmetric's second arrow matches the first.
export async function exerciseFaceExtrude(page, { shots = null } = {}) {
  await model(page);
  const before = (await features(page)).length;
  await selectFace(page, '+z');
  await page.getByRole('button', { name: 'Extrude', exact: true }).click();
  await page.locator('#extrude-panel').waitFor({ state: 'visible' });
  await page.locator('#face-gizmo [data-handle="taper"]').waitFor({ state: 'visible' });
  await settled(page);
  // The Distance is ready to type at the arrow at once (not in the panel), its text selected.
  await pillIs(page, 'edit', 'push');
  assert.deepEqual(await pill(page).then((p) => [p.focused, p.selected, p.value]), [true, true, await page.locator('#extrude-distance').inputValue()]);
  let g = await geometry(page);
  await zoomAt(page, g.centre, 1);
  g = await geometry(page);
  assert.equal(await stroke(page, '#face-gizmo [data-handle="push"]', '.gz-line'), COLOURS[2], 'the extrude arrow is blue');
  assert.equal(await fill(page, '#face-gizmo .gz-taper-dot'), 'rgb(240, 180, 76)', 'the taper grip stays amber');
  assert.deepEqual(await shown(page), ['push', 'taper']);
  assert.equal(await hoverAt(page, g.taper), 'taper', 'the grip is taken on itself');
  assert.equal(await hoverAt(page, lerp(g.arrow.start, g.arrow.tip, 0.6)), 'push');
  await page.mouse.move(8, 8);

  // Drag the arrow, then type the distance at it.
  const was = await page.locator('#extrude-distance').inputValue();
  await dragFrom(page, lerp(g.arrow.start, g.arrow.tip, 0.6), lerp(g.arrow.start, g.arrow.tip, 1.1), { steps: 8 });
  await page.waitForFunction((w) => document.querySelector('#extrude-distance').value !== w, was, { timeout: 10000 });
  await settled(page);
  await pillIs(page, 'edit', 'push');
  assert.equal((await pill(page)).value, await page.locator('#extrude-distance').inputValue(), 'the field shows the panel Distance');
  await page.keyboard.type('12.25');
  await valueIs(page, '#extrude-distance', '12.25');
  await page.waitForFunction(() => JSON.parse(document.querySelector('#status').dataset.extrudeDraft || 'null')?.distance === 12.25, null, { timeout: 15000 });
  await settled(page);
  // Tab: the taper grip's field, which takes the place of the grip's own angle label.
  await page.keyboard.press('Tab');
  await pillIs(page, 'edit', 'taper');
  assert.deepEqual(await pill(page).then((p) => [p.unit, p.value]), ['°', await page.locator('#extrude-taper').inputValue()]);
  assert.equal(await page.locator('#face-gizmo .gz-taper-text').evaluate((t) => t.hasAttribute('hidden')), true, 'the grip label gives way to the field');
  await page.keyboard.type('3.25');
  await valueIs(page, '#extrude-taper', '3.25');
  await page.waitForFunction(() => JSON.parse(document.querySelector('#status').dataset.extrudeDraft || 'null')?.taper === 3.25, null, { timeout: 15000 });
  await settled(page);
  if (shots) await shoot(page, shots, 'extrude-taper');
  await page.keyboard.press('Tab');
  await pillIs(page, 'edit', 'push');
  assert.equal((await pill(page)).selected, true, 'Tab goes round: after the grip the arrow again');

  // Drag the grip sideways: the taper changes, and the field is then at the grip.
  g = await geometry(page);
  const side = JSON.parse(await page.locator('#face-gizmo').getAttribute('data-taper-side'));
  await dragFrom(page, g.taper, { x: g.taper.x + side.x * 24, y: g.taper.y + side.y * 24 }, { steps: 8 });
  await page.waitForFunction(() => document.querySelector('#extrude-taper').value !== '3.25', null, { timeout: 10000 });
  await settled(page);
  await pillIs(page, 'edit', 'taper');
  await page.keyboard.type('2.75');
  await valueIs(page, '#extrude-taper', '2.75');
  await settled(page);

  // Symmetric, whole length: the face arrow reaches half of it, its field still shows (and writes) the panel's whole Distance; the
  // second arrow is drawn in the same colour.
  await page.locator('#extrude-direction').selectOption('symmetric');
  await page.locator('#extrude-measurement').selectOption('whole');
  await page.locator('#extrude-gizmo-2 [data-handle="distance"]').waitFor({ state: 'visible' });
  await settled(page);
  assert.equal(await page.locator('#extrude-gizmo-2').getAttribute('data-world-axis'), '2');
  assert.equal(await stroke(page, '#extrude-gizmo-2', '.profile-extrude-shaft'), COLOURS[2], 'side 2 is blue too');
  assert.equal(await fill(page, '#extrude-gizmo-2 .profile-extrude-head'), COLOURS[2]);
  g = await geometry(page);
  const was2 = await page.locator('#extrude-distance').inputValue();
  await dragFrom(page, lerp(g.arrow.start, g.arrow.tip, 0.6), lerp(g.arrow.start, g.arrow.tip, 1.1), { steps: 8 });
  await page.waitForFunction((w) => document.querySelector('#extrude-distance').value !== w, was2, { timeout: 10000 });
  await settled(page);
  await pillIs(page, 'edit', 'push');
  assert.equal((await pill(page)).value, await page.locator('#extrude-distance').inputValue(), 'Symmetric: the field shows the panel Distance');
  await page.keyboard.type('16.5');
  await valueIs(page, '#extrude-distance', '16.5');
  await page.waitForFunction(() => JSON.parse(document.querySelector('#status').dataset.extrudeDraft || 'null')?.distance === 16.5, null, { timeout: 15000 });
  await settled(page);
  // Side 2's arrow lights under the pointer, as the face arrow does.
  const head2 = await page.locator('#extrude-gizmo-2 .profile-extrude-head').boundingBox();
  await page.mouse.move(head2.x + head2.width / 2, head2.y + head2.height / 2);
  await page.waitForFunction(() => document.querySelector('#extrude-gizmo-2 [data-handle="distance"]').dataset.hover === 'true', null, { timeout: 5000 });
  assert.equal(await stroke(page, '#extrude-gizmo-2', '.profile-extrude-shaft'), LIT[2], 'side 2 lit in light blue');
  await page.mouse.move(8, 8);
  if (shots) await shoot(page, shots, 'two-sided');
  // The field keeps clear of the side-2 label.
  const label = await page.locator('#extrude-label-2').boundingBox();
  const p = await pill(page);
  const overlaps = label && p.rect.left < label.x + label.width && p.rect.right > label.x && p.rect.top < label.y + label.height && p.rect.bottom > label.y;
  assert.equal(Boolean(overlaps), false, 'the field does not cover the side-2 label');
  await escapeTo(page, '#extrude-panel');
  assert.equal((await features(page)).length, before, 'Esc commits nothing');
}

// ---- The construction plane handle: an offset from XY is a blue arrow; after a drag its number is typed at it, in mm.
export async function exerciseConstructionHandle(page, { shots = null } = {}) {
  await model(page);
  const before = (await features(page)).length;
  await page.getByRole('button', { name: 'Offset Plane', exact: true }).click();
  await page.locator('#plane-panel').waitFor({ state: 'visible' });
  await originPlane(page, 'XY').click();
  await page.waitForFunction(() => { const s = document.querySelector('#status'); return s.dataset.state === 'ready' && JSON.parse(s.dataset.previewFeature || 'null')?.method === 'offset'; }, null, { timeout: 15000 });
  await page.locator('#plane-gizmo [data-handle="push"]').waitFor({ state: 'visible' });
  assert.equal(await page.locator('#plane-gizmo [data-handle="push"]').getAttribute('data-axis'), '2');
  assert.equal(await stroke(page, '#plane-gizmo [data-handle="push"]', '.gz-line'), COLOURS[2], 'an offset from XY is a blue arrow');
  let g = await geometry(page, 'plane-gizmo');
  assert.equal(await hoverAt(page, lerp(g.arrow.start, g.arrow.tip, 0.6), 'plane-gizmo'), 'push');
  const was = await page.locator('#plane-value').inputValue();
  await dragFrom(page, lerp(g.arrow.start, g.arrow.tip, 0.6), lerp(g.arrow.start, g.arrow.tip, 1.2), { steps: 8 });
  await page.waitForFunction((w) => document.querySelector('#plane-value').value !== w, was, { timeout: 10000 });
  await settled(page);
  await pillIs(page, 'edit', 'push');
  const field = await pill(page);
  assert.deepEqual([field.unit, field.value, field.letter], ['mm', await page.locator('#plane-value').inputValue(), COLOURS[2]]);
  await page.keyboard.type('9.75');
  await valueIs(page, '#plane-value', '9.75');
  await page.waitForFunction(() => JSON.parse(document.querySelector('#status').dataset.previewFeature || 'null')?.distance === 9.75, null, { timeout: 15000 });
  await settled(page);
  if (shots) await shoot(page, shots, 'construction-plane');
  // One handle: Tab stays on it (round a ring of one), its text selected again.
  await page.keyboard.press('Tab');
  await pillIs(page, 'edit', 'push');
  assert.equal((await pill(page)).selected, true);
  g = await geometry(page, 'plane-gizmo');
  assert.ok(g.arrow, 'the arrow stays');
  await escapeTo(page, '#plane-panel');
  await pillGone(page);
  assert.equal((await features(page)).length, before, 'Esc commits nothing');
}
