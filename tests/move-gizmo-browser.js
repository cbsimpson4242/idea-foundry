import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { box, ready } from './component-inspect-helpers.js';
import { startToEdit } from './box-tool-browser.js';

// The Move gizmo's look and picking (move-gizmo.js, move-gizmo-layout.js) with real pointer input: X red, Y green, Z blue for the
// arrow, ring and plane square of each axis; the nearest handle under the pointer is lit before the press and is the one taken;
// handles seen end-on or edge-on are faded and take nothing; a ring dragged by a point on it turns by the angle swept; while a
// handle is dragged the others are hidden and a guide line (or the swept wedge) shows the drag, gone after release.
// MOVE_GIZMO_SHOTS=<dir> saves the screenshots shown to the owner (and close-ups of the gizmo).
const COLOURS = ['rgb(255, 107, 107)', 'rgb(107, 211, 107)', 'rgb(107, 168, 255)'];
const LIT = ['rgb(255, 179, 176)', 'rgb(180, 242, 176)', 'rgb(184, 214, 255)'];
const heading = (page) => page.getByRole('heading', { name: 'Idea Foundry 3.0', exact: true });
const status = (page) => page.locator('#status');
const data = async (page, name) => { const text = await status(page).getAttribute(`data-${name}`); return text === null ? null : JSON.parse(text); };
const settled = (page) => page.waitForFunction(() => { const s = document.querySelector('#status'); return s.dataset.state === 'ready' && !s.dataset.pending; }, null, { timeout: 30000 });
const region = (page, face, key) => page.locator(`.viewcube-face[data-face="${face}"] [data-key="${key}"]`);
const hovered = (page) => page.evaluate(() => document.querySelector('#gizmo [data-hover]')?.dataset.handle ?? null);
const faded = (page) => page.evaluate(() => [...document.querySelectorAll('#gizmo .gz-handle[data-faded]:not([hidden])')].map((g) => g.dataset.handle).sort());
const shown = (page) => page.evaluate(() => [...document.querySelectorAll('#gizmo .gz-handle:not([hidden]):not([data-faded])')].map((g) => g.dataset.handle).sort());

// Screen geometry of the gizmo in page pixels: the pivot, each arrow's shaft and head, each square's corners, each ring's
// drawn runs (from its hit path: the parts that take the pointer).
const geometry = (page) => page.evaluate(() => {
  const host = document.querySelector('#gizmo').getBoundingClientRect();
  const at = (x, y) => ({ x: host.x + Number(x), y: host.y + Number(y) });
  const centre = document.querySelector('#gizmo .gz-centre');
  const out = { pivot: at(centre.getAttribute('cx'), centre.getAttribute('cy')), arrows: {}, planes: {}, rings: {} };
  for (const g of document.querySelectorAll('#gizmo .gz-handle:not([hidden])')) {
    const id = g.dataset.handle;
    if (id.startsWith('axis')) {
      const line = g.querySelector('.gz-line');
      const [x1, y1, x2, y2] = ['x1', 'y1', 'x2', 'y2'].map((name) => line.getAttribute(name));
      const head = g.querySelector('.gz-shape').getAttribute('points').split(' ').map((pair) => at(...pair.split(',')));
      out.arrows[id] = { start: at(x1, y1), base: at(x2, y2), tip: head[0] };
    } else if (id.startsWith('plane')) {
      out.planes[id] = g.querySelector('.gz-shape').getAttribute('points').split(' ').map((pair) => at(...pair.split(',')));
    } else {
      const d = g.querySelector('.gz-hit').getAttribute('d') || '';
      out.rings[id] = d.split('M').filter(Boolean).map((run) => run.split('L').map((pair) => at(...pair.split(','))));
    }
  }
  return out;
});
const lerp = (a, b, t) => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
const centroid = (list) => ({ x: list.reduce((s, p) => s + p.x, 0) / list.length, y: list.reduce((s, p) => s + p.y, 0) / list.length });
const longest = (runs) => runs.reduce((best, run) => (run.length > best.length ? run : best), []);
const gap = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

async function hoverAt(page, point) {
  await page.mouse.move(point.x, point.y);
  return hovered(page);
}
// The isometric corner of the ViewCube, on whichever face shows it now; first Home (`fit`) to frame the model, centred.
async function isometric(page, { fit = false } = {}) {
  if (fit) {
    await page.locator('.viewcube-home').click();
    await page.waitForFunction(() => { const d = document.querySelector('#view-cube').dataset.direction.split(',').map(Number); const h = [1, -1.4, 1].map((v) => v / Math.hypot(1, 1.4, 1)); return d.every((v, i) => Math.abs(v - h[i]) < 0.011); }, null, { timeout: 10000 });
    await page.waitForTimeout(450);
  }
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
async function settle(page, direction) {
  await page.waitForFunction((want) => {
    const now = document.querySelector('#view-cube').dataset.direction.split(',').map(Number);
    return want.every((v, i) => Math.abs(v - now[i]) < 0.011);
  }, direction, { timeout: 10000 });
  await page.waitForTimeout(450);
  await page.mouse.move(8, 8);
}
async function shoot(page, dir, name) {
  if (!dir) return;
  await mkdir(dir, { recursive: true });
  await page.screenshot({ path: `${dir}/${name}.png` });
  // A close-up of the gizmo and the pill, padded.
  const clip = await page.evaluate(() => {
    const parts = [...document.querySelectorAll('#gizmo .gz-handle:not([hidden]), #gizmo .gz-centre, .gizmo-field:not([hidden])')]
      .map((e) => e.getBoundingClientRect()).filter((r) => r.width || r.height);
    const left = Math.min(...parts.map((r) => r.left)) - 40, top = Math.min(...parts.map((r) => r.top)) - 40;
    const right = Math.max(...parts.map((r) => r.right)) + 40, bottom = Math.max(...parts.map((r) => r.bottom)) + 40;
    const x = Math.max(0, left), y = Math.max(0, top);
    return { x, y, width: Math.min(innerWidth, right) - x, height: Math.min(innerHeight, bottom) - y };
  });
  await page.screenshot({ path: `${dir}/${name}-closeup.png`, clip });
}
async function startMove(page) {
  await page.locator('.body-row[data-body="f1"]').click();
  await heading(page).click();
  await page.keyboard.press('m');
  await page.locator('#gizmo').waitFor({ state: 'visible' });
  await settled(page);
}

// Every usable handle can be taken on itself (some point of it lights it), and no faded one anywhere along it. -> where each was.
async function reachEvery(page, label) {
  const g = await geometry(page);
  const misses = [];
  const found = {};
  const pointsOf = (id) => {
    if (id.startsWith('axis')) { const a = g.arrows[id]; return [0.97, 0.85, 0.7, 0.55].map((t) => lerp(a.start, a.tip, t)); }
    if (id.startsWith('plane')) { const p = g.planes[id]; const c = centroid(p); return [c, ...p.map((q) => lerp(c, q, 0.6))]; }
    return g.rings[id].flatMap((run) => [0.5, 0.25, 0.75].map((t) => run[Math.floor((run.length - 1) * t)]));
  };
  for (const id of await shown(page)) {
    for (const point of pointsOf(id)) if (await hoverAt(page, point) === id) { found[id] = { x: Math.round(point.x - g.pivot.x), y: Math.round(point.y - g.pivot.y) }; break; }
    if (!found[id]) misses.push(id);
  }
  assert.deepEqual(misses, [], `${label}: every usable handle can be taken on itself`);
  // A faded handle takes nothing where it is drawn (a faded ring keeps only its outer ends: read them from its arc).
  for (const id of await faded(page)) {
    const points = id.startsWith('rotate')
      ? await page.evaluate((name) => { const host = document.querySelector('#gizmo').getBoundingClientRect(); return (document.querySelector(`#gizmo [data-handle="${name}"] .gz-arc`).getAttribute('d') || '').split('M').filter(Boolean).flatMap((run) => run.split('L').map((pair) => { const [x, y] = pair.split(',').map(Number); return { x: host.x + x, y: host.y + y }; })); }, id)
      : pointsOf(id);
    for (const point of points.filter((_, index) => index % 3 === 0)) assert.notEqual(await hoverAt(page, point), id, `${label}: faded ${id} is not taken`);
  }
  await page.mouse.move(8, 8);
  return found;
}
// The camera's direction from the target to the eye: azimuth from +X and elevation, in degrees.
const eyeAngles = (page) => page.evaluate(() => {
  const [position, target] = JSON.parse(document.querySelector('canvas').dataset.camera);
  const d = position.map((v, i) => v - target[i]);
  const length = Math.hypot(...d);
  return { azimuth: Math.round(Math.atan2(d[1], d[0]) * 1800 / Math.PI) / 10, elevation: Math.round(Math.asin(d[2] / length) * 1800 / Math.PI) / 10, projection: document.querySelector('canvas').dataset.projection };
});
async function orbit(page, dx, dy) {
  const rect = await page.locator('canvas').boundingBox();
  const from = { x: Math.round(rect.x + rect.width * 0.12), y: Math.round(rect.y + rect.height * 0.88) };
  await page.mouse.move(from.x, from.y);
  await page.keyboard.down('Shift');
  await page.mouse.down({ button: 'middle' });
  await page.mouse.move(from.x + dx, from.y + dy, { steps: 6 });
  await page.mouse.up({ button: 'middle' });
  await page.keyboard.up('Shift');
  await page.mouse.move(8, 8);
  await page.waitForTimeout(200);
}
async function zoomAtPivot(page, clicks = 3) {
  const g = await geometry(page);
  await page.mouse.move(g.pivot.x, g.pivot.y);
  for (let i = 0; i < clicks; i++) { await page.mouse.wheel(0, -120); await page.waitForTimeout(120); }
  await page.mouse.move(8, 8);
  await page.waitForTimeout(300);
}

export async function exerciseMoveGizmo(page, { shots = null } = {}) {
  await ready(page);
  await box(page, { x: 0, count: 1, l: 40, w: 40, h: 20 });
  await startMove(page);
  // The standard isometric view (the ViewCube's front-right-top corner), zoomed in on the box so the gizmo is judged against it:
  // the wheel at the pivot, which no handle covers, over the body.
  await isometric(page, { fit: true });
  await zoomAtPivot(page);
  let g;

  // ---- Three colours, one per axis, for its arrow, its ring and the square it is the normal of; the pivot is a white ring.
  const colours = await page.evaluate(() => [0, 1, 2].map((axis) => {
    const css = (selector, property) => getComputedStyle(document.querySelector(`#gizmo [data-handle="${selector}-${axis}"] ${property[0]}`))[property[1]];
    return { shaft: css('axis', ['.gz-line', 'stroke']), head: css('axis', ['.gz-shape', 'fill']), ring: css('rotate', ['.gz-arc', 'stroke']), square: css('plane', ['.gz-fill', 'fill']) };
  }));
  colours.forEach((c, axis) => assert.deepEqual(c, { shaft: COLOURS[axis], head: COLOURS[axis], ring: COLOURS[axis], square: COLOURS[axis] }, `axis ${axis} colours`));
  const pivotRing = await page.evaluate(() => { const s = getComputedStyle(document.querySelector('#gizmo .gz-centre')); return [s.fill, s.stroke]; });
  assert.deepEqual(pivotRing, ['none', 'rgb(244, 247, 250)'], 'the pivot is a white ring');

  // ---- Isometric (Home): every handle is usable; the nearest handle to the pointer is lit, in a lighter shade of its colour.
  assert.deepEqual(await faded(page), [], 'nothing is faded in the isometric view');
  g = await geometry(page);
  if (shots) await shoot(page, shots, 'gizmo-iso');
  const xMid = lerp(g.arrows['axis-0'].start, g.arrows['axis-0'].tip, 0.6);
  assert.equal(await hoverAt(page, xMid), 'axis-0', 'on the X arrow');
  assert.equal(await page.evaluate(() => getComputedStyle(document.querySelector('#gizmo [data-handle="axis-0"] .gz-line')).stroke), LIT[0], 'lit in light red');
  // Off the arrow, but nearer it than anything else and within reach: still the X arrow.
  const xDir = { x: g.arrows['axis-0'].tip.x - g.pivot.x, y: g.arrows['axis-0'].tip.y - g.pivot.y };
  const xLength = Math.hypot(xDir.x, xDir.y);
  const xSide = { x: xMid.x - xDir.y / xLength * 9, y: xMid.y + xDir.x / xLength * 9 };
  assert.equal(await hoverAt(page, xSide), 'axis-0', '9 px off the X arrow');
  assert.equal(await hoverAt(page, centroid(g.planes['plane-2'])), 'plane-2', 'in the XY square');
  const zRun = longest(g.rings['rotate-2']);
  const onZ = zRun[Math.floor(zRun.length / 2)];
  assert.ok(gap(onZ, g.pivot) > 96, 'the Z ring is taken outside the translate zone');
  assert.equal(await hoverAt(page, onZ), 'rotate-2', 'on the Z ring');
  const outward = { x: onZ.x + (onZ.x - g.pivot.x) / gap(onZ, g.pivot) * 9, y: onZ.y + (onZ.y - g.pivot.y) / gap(onZ, g.pivot) * 9 };
  assert.equal(await hoverAt(page, outward), 'rotate-2', '9 px outside the Z ring');
  assert.equal(await page.evaluate(() => getComputedStyle(document.querySelector('#gizmo [data-handle="rotate-2"] .gz-arc')).stroke), LIT[2], 'lit in light blue');
  if (shots) await shoot(page, shots, 'gizmo-hover');
  assert.equal(await hoverAt(page, g.pivot), null, 'the pivot itself takes nothing');
  assert.equal(await hoverAt(page, { x: g.pivot.x + 200, y: g.pivot.y + 200 }), null, 'far from the gizmo nothing is lit');
  // Inside the translate zone a ring's dip towards the pivot is drawn faint and never taken.
  const dips = await page.evaluate(() => [...document.querySelectorAll('#gizmo .gz-arc-faint')].map((p) => p.getAttribute('d')).filter(Boolean).length);
  assert.ok(dips >= 1, 'the rings dip into the translate zone faintly in this view');

  // ---- Drag the X arrow: the others are hidden, a red guide line runs through the pivot along X, the pill shows the value.
  const before = (await data(page, 'move-draft')).t[0];
  await page.mouse.move(xMid.x, xMid.y);
  await page.mouse.down();
  for (let step = 1; step <= 5; step++) await page.mouse.move(xMid.x + xDir.x / xLength * 16 * step, xMid.y + xDir.y / xLength * 16 * step);
  await page.waitForFunction(() => document.querySelector('.gizmo-field')?.hidden === false, null, { timeout: 10000 });
  const during = await page.evaluate(() => ({
    guides: [...document.querySelectorAll('#gizmo .gz-guide:not([hidden])')].map((l) => ({ axis: l.dataset.axis, stroke: getComputedStyle(l).stroke })),
    wedge: !document.querySelector('#gizmo .gz-wedge').hasAttribute('hidden'),
    visible: [...document.querySelectorAll('#gizmo .gz-handle:not([hidden])')].filter((g) => getComputedStyle(g).visibility !== 'hidden').map((g) => g.dataset.handle),
  }));
  assert.deepEqual(during.guides, [{ axis: '0', stroke: COLOURS[0] }], 'one red guide line along X');
  assert.equal(during.wedge, false);
  assert.deepEqual(during.visible, ['axis-0'], 'only the dragged arrow stays shown');
  assert.equal(await page.evaluate(() => getComputedStyle(document.querySelector('.gizmo-field .gf-axis')).color), COLOURS[0], 'the pill\'s X is red');
  const guideThrough = await page.evaluate(() => {
    const l = document.querySelector('#gizmo .gz-guide[data-axis="0"]');
    const c = document.querySelector('#gizmo .gz-centre');
    const [x1, y1, x2, y2] = ['x1', 'y1', 'x2', 'y2'].map((n) => Number(l.getAttribute(n)));
    const [cx, cy] = [Number(c.getAttribute('cx')), Number(c.getAttribute('cy'))];
    return Math.abs((x2 - x1) * (cy - y1) - (y2 - y1) * (cx - x1)) / Math.hypot(x2 - x1, y2 - y1);
  });
  assert.ok(guideThrough < 0.05, `the guide passes through the pivot (${guideThrough} px)`);
  if (shots) await shoot(page, shots, 'gizmo-drag-move');
  await page.mouse.up();
  await settled(page);
  assert.ok((await data(page, 'move-draft')).t[0] > before, 'the X arrow moved the body along +X');
  assert.equal(await page.evaluate(() => document.querySelectorAll('#gizmo .gz-guide:not([hidden])').length), 0, 'the guide goes with the drag');
  assert.equal(await page.evaluate(() => [...document.querySelectorAll('#gizmo .gz-handle:not([hidden])')].every((g) => getComputedStyle(g).visibility === 'visible')), true, 'every handle is back');

  // ---- Drag the Z ring by a point on it through ten of its 4° samples: it turns 40° about Z, the wedge shows the sweep.
  g = await geometry(page);
  const run = longest(g.rings['rotate-2']);
  // Inner samples only (a run's two ends are where it was cut), ten apart, clear of the field the arrow drag left.
  const pillBox = await page.evaluate(() => { const r = document.querySelector('.gizmo-field:not([hidden])')?.getBoundingClientRect(); return r ? { left: r.left - 14, right: r.right + 14, top: r.top - 14, bottom: r.bottom + 14 } : null; });
  const clear = (p) => !pillBox || p.x < pillBox.left || p.x > pillBox.right || p.y < pillBox.top || p.y > pillBox.bottom;
  const first = run.findIndex((_, index) => index >= 1 && index + 10 < run.length - 1 && run.slice(index, index + 11).every(clear));
  assert.ok(first >= 1, 'the Z ring has a 40° stretch clear of the field');
  const from = run[first];
  const to = run[first + 10];
  const r0 = (await data(page, 'move-draft')).r;
  await page.mouse.move(from.x, from.y);
  assert.equal(await hovered(page), 'rotate-2');
  await page.mouse.down();
  for (let step = 1; step <= 10; step++) await page.mouse.move(lerp(from, to, step / 10).x, lerp(from, to, step / 10).y);
  await page.mouse.move(to.x, to.y);
  await page.waitForFunction(() => document.querySelector('#gizmo .gz-wedge')?.dataset.degrees === '40', null, { timeout: 10000 });
  const sweeping = await page.evaluate(() => ({
    wedge: !document.querySelector('#gizmo .gz-wedge').hasAttribute('hidden'),
    axis: document.querySelector('#gizmo .gz-wedge').dataset.axis,
    fill: getComputedStyle(document.querySelector('#gizmo .gz-wedge')).fill,
    guides: document.querySelectorAll('#gizmo .gz-guide:not([hidden])').length,
    visible: [...document.querySelectorAll('#gizmo .gz-handle:not([hidden])')].filter((g) => getComputedStyle(g).visibility !== 'hidden').map((g) => g.dataset.handle),
  }));
  assert.deepEqual(sweeping, { wedge: true, axis: '2', fill: LIT[2], guides: 0, visible: ['rotate-2'] });
  if (shots) await shoot(page, shots, 'gizmo-drag-rotate');
  await page.mouse.up();
  await settled(page);
  const r1 = (await data(page, 'move-draft')).r;
  assert.deepEqual([r1[0], r1[1], r1[2] - r0[2]], [0, 0, 40], `turned 40° about Z (${r1})`);
  assert.equal(await page.evaluate(() => document.querySelector('#gizmo .gz-wedge').hasAttribute('hidden')), true, 'the wedge goes with the drag');
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => document.querySelector('#gizmo')?.hidden !== false || !document.querySelector('#status').dataset.moving, null, { timeout: 10000 });

  // ---- Front: Y points at the camera. Its arrow, the X and Z rings (edge-on) and the YZ and XY squares (edge-on) are faded and
  // take nothing; the X and Z arrows, the XZ square and the Y ring (the whole circle) are each taken where they are drawn.
  await startMove(page);
  await region(page, 'Front', '0,-1,0').click();
  await settle(page, [0, -1, 0]);
  assert.deepEqual(await faded(page), ['axis-1', 'plane-0', 'plane-2', 'rotate-0', 'rotate-2'], 'faded from Front');
  assert.deepEqual(await shown(page), ['axis-0', 'axis-2', 'plane-1', 'rotate-1'], 'usable from Front');
  g = await geometry(page);
  assert.equal(await hoverAt(page, g.arrows['axis-1'].tip), null, 'the Y arrow, seen end-on, is not taken');
  assert.equal(await hoverAt(page, lerp(g.arrows['axis-0'].start, g.arrows['axis-0'].tip, 0.6)), 'axis-0');
  assert.equal(await hoverAt(page, lerp(g.arrows['axis-2'].start, g.arrows['axis-2'].tip, 0.6)), 'axis-2');
  assert.equal(await hoverAt(page, centroid(g.planes['plane-1'])), 'plane-1');
  const yRing = longest(g.rings['rotate-1']);
  assert.ok(yRing.length > 80, 'the Y ring is the whole circle');
  for (const index of [0, Math.floor(yRing.length / 4), Math.floor(yRing.length / 2), Math.floor(yRing.length * 3 / 4)]) {
    assert.equal(await hoverAt(page, yRing[index]), 'rotate-1', `the Y ring at sample ${index}`);
  }
  // Where the edge-on X ring would cross the Z arrow, the Z arrow is taken.
  assert.equal(await hoverAt(page, lerp(g.arrows['axis-2'].start, g.arrows['axis-2'].tip, 0.9)), 'axis-2');
  // No hit area at all at the end-on Y arrow: a press there is the canvas's.
  assert.equal(await page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.closest('#gizmo') ?? null, g.arrows['axis-1'].tip), null);
  await page.mouse.move(lerp(g.arrows['axis-0'].start, g.arrows['axis-0'].tip, 0.6).x, lerp(g.arrows['axis-0'].start, g.arrows['axis-0'].tip, 0.6).y);
  if (shots) await shoot(page, shots, 'gizmo-front');
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => !document.querySelector('#status').dataset.moving, null, { timeout: 10000 });
}

// A new box being placed: the translate handles only, in the same colours.
export async function exercisePositionGizmo(page, { shots = null } = {}) {
  await ready(page);
  await startToEdit(page, { a: [0, 0], b: [30, 20] });
  await page.locator('#gizmo').waitFor({ state: 'visible' });
  assert.equal(await page.locator('#gizmo').getAttribute('data-mode'), 'translate');
  assert.deepEqual(await shown(page), ['axis-0', 'axis-1', 'axis-2', 'plane-0', 'plane-1', 'plane-2']);
  await zoomAtPivot(page, 4);
  const g = await geometry(page);
  const colours = await page.evaluate(() => [0, 1, 2].map((axis) => getComputedStyle(document.querySelector(`#gizmo [data-handle="axis-${axis}"] .gz-line`)).stroke));
  assert.deepEqual(colours, COLOURS, 'the same three colours');
  assert.equal(await hoverAt(page, lerp(g.arrows['axis-1'].start, g.arrows['axis-1'].tip, 0.6)), 'axis-1');
  if (shots) await shoot(page, shots, 'gizmo-position');
}

// The hard views, each checked by pointer: Front, Top and Right (an axis straight at the camera, two rings edge-on), a few degrees
// off Front, a low grazing view, turned pivot axes, and a narrow window. Logs what is faded and where each handle was taken.
export async function exerciseHardViews(page, { shots = null } = {}) {
  await ready(page);
  await box(page, { x: 0, count: 1, l: 40, w: 40, h: 20 });
  await startMove(page);
  const views = [];
  await isometric(page, { fit: true });
  const check = async (label, expectedFaded) => {
    const fadedNow = await faded(page);
    if (expectedFaded && JSON.stringify(fadedNow) !== JSON.stringify(expectedFaded)) console.log('GIZMO', label, await page.evaluate(() => document.querySelector('#gizmo').outerHTML.slice(0, 2500)), JSON.stringify(await eyeAngles(page)));
    if (expectedFaded) assert.deepEqual(fadedNow, expectedFaded, `${label}: faded`);
    const reached = await reachEvery(page, label);
    const entry = { label, eye: await eyeAngles(page), faded: fadedNow, reached };
    views.push(entry);
    console.log(`VIEW ${JSON.stringify(entry)}`);
    if (shots) await shoot(page, shots, `view-${label.replace(/\W+/g, '-').toLowerCase()}`);
  };
  await isometric(page);
  await check('isometric', []);
  await region(page, 'Front', '0,-1,0').click();
  await settle(page, [0, -1, 0]);
  await check('Front', ['axis-1', 'plane-0', 'plane-2', 'rotate-0', 'rotate-2']);
  // Top and Right through the corner view, where their faces of the ViewCube can be clicked.
  await isometric(page);
  await region(page, 'Top', '0,0,1').click();
  await settle(page, [0, 0, 1]);
  await check('Top', ['axis-2', 'plane-0', 'plane-1', 'rotate-0', 'rotate-1']);
  await isometric(page);
  await region(page, 'Right', '1,0,0').click();
  await settle(page, [1, 0, 0]);
  await check('Right', ['axis-0', 'plane-1', 'plane-2', 'rotate-1', 'rotate-2']);
  // A few degrees off Front: the same handles stay out.
  await isometric(page);
  await region(page, 'Front', '0,-1,0').click();
  await settle(page, [0, -1, 0]);
  await orbit(page, 10, 8);
  await check('5 degrees off Front', ['axis-1', 'plane-0', 'plane-2', 'rotate-0', 'rotate-2']);
  // Low and grazing: the eye a few degrees above the ground, turned 30° round from Front.
  await isometric(page);
  await region(page, 'Front', '0,-1,0').click();
  await settle(page, [0, -1, 0]);
  await orbit(page, 62, 12);
  await check('grazing');
  // Turned pivot axes: the box turned 30° about Z, then the pivot set on its front face (Z along the face's normal).
  await isometric(page, { fit: true });
  await page.locator('#move-rz').fill('30');
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => !document.querySelector('#status').dataset.moving && document.querySelector('#status').dataset.state === 'ready', null, { timeout: 30000 });
  const bounds = (await data(page, 'body-bounds')).f1;
  const centre = bounds.min.map((v, i) => (v + bounds.max[i]) / 2);
  await startMove(page);
  await page.locator('#move-pivot').click();
  const { createProjector } = await import('./projection.js');
  const project = await createProjector(page);
  // The face whose outward normal is the turned -Y, a quarter of the way along it so the pick is the face, not an edge or corner.
  const c = Math.cos(30 * Math.PI / 180), sn = Math.sin(30 * Math.PI / 180);
  const onFace = project([centre[0] + 20 * sn + 14 * c, centre[1] - 20 * c + 14 * sn, centre[2] + 5]);
  await page.mouse.move(onFace.x, onFace.y);
  await page.mouse.click(onFace.x, onFace.y);
  await settled(page);
  await page.locator('#move-pivot').click();
  await settled(page);
  // Turned: the reset is offered, and the Z arrow lies flat (along the face's horizontal normal), no longer straight up.
  assert.equal(await page.locator('#move-pivot-reset').isDisabled(), false, 'the pivot axes turned');
  const z = (await geometry(page)).arrows['axis-2'];
  assert.ok(Math.abs(z.tip.x - z.start.x) > 20, `the Z arrow is turned (${JSON.stringify(z)})`);
  await check('turned pivot axes, isometric');
  await region(page, 'Front', '0,-1,0').click();
  await settle(page, [0, -1, 0]);
  await check('turned pivot axes, Front');
  await isometric(page);
  await page.locator('#move-pivot-reset').click();
  await settled(page);
  assert.equal(await page.locator('#move-pivot-reset').isDisabled(), true, 'back to the world axes');
  // A narrow window: the panel spans the bottom half of the canvas, so the view is panned (middle drag) to bring the gizmo above it.
  await page.setViewportSize({ width: 700, height: 900 });
  await page.waitForFunction(() => { const c = document.querySelector('#viewport'); return document.querySelector('canvas').dataset.viewSize === `${c.clientWidth}x${c.clientHeight}`; }, null, { timeout: 30000 });
  await page.waitForTimeout(300);
  await isometric(page, { fit: true });
  const panelTop = await page.locator('#move-panel').evaluate((e) => e.getBoundingClientRect().top);
  const pivotY = (await geometry(page)).pivot.y;
  const lift = Math.max(0, pivotY - (panelTop - 140));
  await page.mouse.move(160, 300);
  await page.mouse.down({ button: 'middle' });
  await page.mouse.move(160, 300 - lift, { steps: 8 });
  await page.mouse.up({ button: 'middle' });
  await page.mouse.move(8, 8);
  await page.waitForTimeout(300);
  await check('narrow window, isometric', []);
  await page.setViewportSize({ width: 1400, height: 900 });
  return views;
}
