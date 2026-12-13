import assert from 'node:assert/strict';
import { createProjector } from './projection.js';
import { expectTool, pickPlane, pointerTo } from './box-tool-browser.js';
import { snapLength } from '../src/drag-snap.js';

// Dragging the Extrude arrow must reach ordinary intermediate lengths. Before the first fix the drag was snapped to the
// viewport's grid step (50 mm when zoomed out), so a 10 mm face jumped straight to 60 mm. The drag now snaps to the
// zoom-adaptive step (src/drag-snap.js: a few screen pixels at the face), read from the gizmo's data-snap-step at the press;
// every multiple of it must be reachable at the three grid zoom levels, and no drag jumps by more than one step per few pixels.
// Real pointer input only; every value is read from the data-* hooks (draft distance, preview/accepted volume, stored feature).
const status = (page) => page.locator('#status');
const read = async (page, name, fallback = null) => { const text = await status(page).getAttribute(`data-${name}`); return text === null ? fallback : JSON.parse(text); };
const settled = (page) => page.waitForFunction(() => document.querySelector('#status').dataset.state === 'ready', null, { timeout: 15000 });
const draft = (page) => read(page, 'extrude-draft');
const features = (page) => read(page, 'features', []);
const frames = (page, count = 3) => page.evaluate((n) => new Promise((done) => { const tick = (left) => (left ? requestAnimationFrame(() => tick(left - 1)) : done()); tick(n); }), count);
const waitFeatures = (page, count) => page.waitForFunction((expected) => {
  const s = document.querySelector('#status');
  return s.dataset.state === 'ready' && s.dataset.editing === 'false' && !s.dataset.extruding && JSON.parse(s.dataset.features || '[]').length === expected;
}, count, { timeout: 15000 });
const waitVolume = (page, expected) => page.waitForFunction((volume) => {
  const s = document.querySelector('#status');
  return s.dataset.state === 'ready' && !s.dataset.extruding && Math.abs(Number(s.dataset.volume) - volume) < 0.5;
}, expected, { timeout: 15000 });
const waitPreviewVolume = (page, expected) => page.waitForFunction((volume) => {
  const s = document.querySelector('#status');
  return s.dataset.state === 'ready' && Math.abs(Number(s.dataset.previewVolume) - volume) < 0.5;
}, expected, { timeout: 15000 });

// The camera is published on the canvas; the grid step is gridLevel(distance).scale / 2 (src/view-orientation.js).
const camera = (page) => page.evaluate(() => JSON.parse(document.querySelector('canvas').dataset.camera));
export const gridStepAt = ([position, target]) => 10 ** Math.floor(Math.log10(Math.hypot(...position.map((v, i) => v - target[i])) / 6)) / 2;
async function faceCentre(page) {
  const current = await draft(page);
  const normal = [0, 0, 0]; normal[['x', 'y', 'z'].indexOf(current.plane.axis)] = current.plane.sign;
  return (await createProjector(page))(current.pivot.map((v, i) => v + normal[i] * current.distance));
}
// Middle-button pan (the real navigation gesture), grabbing the neighbour, until the pushed face is mid-screen.
async function bringIntoView(page, grab) {
  for (let attempt = 0; attempt < 4; attempt++) {
    const box = await page.locator('canvas').boundingBox();
    const goal = { x: box.x + box.width / 2, y: box.y + box.height * 0.6 };
    const now = await faceCentre(page);
    const dx = goal.x - now.x; const dy = goal.y - now.y;
    if (Math.hypot(dx, dy) < 20) return;
    const from = (await createProjector(page))(grab);
    const to = { x: Math.min(Math.max(from.x + dx, box.x + 5), box.x + box.width - 5), y: Math.min(Math.max(from.y + dy, box.y + 5), box.y + box.height - 5) };
    await page.mouse.move(from.x, from.y);
    await page.mouse.down({ button: 'middle' });
    await page.mouse.move(to.x, to.y, { steps: 8 });
    await page.mouse.up({ button: 'middle' });
    await frames(page, 4);
  }
}
// Zoom is cursor-anchored: wheel over the neighbouring cylinder's top (a solid point at about the pushed face's depth, clear
// of the gizmo, which would swallow the wheel) so the camera approaches the model, not a far background point.
async function zoomTo(page, wanted, anchor, maxPxPerMm = Infinity) {
  for (let attempt = 0; attempt < 80; attempt++) {
    const before = await camera(page);
    const step = gridStepAt(before);
    if (process.env.ZOOM_DEBUG) { const [cp, ct] = before; console.log('zoom', wanted, step, 'dist', Math.hypot(...cp.map((v, i) => v - ct[i])).toFixed(1), 'px/mm', Math.hypot(...Object.values(await perMm(page))).toFixed(1)); }
    const tooClose = step === wanted && Math.hypot(...Object.values(await perMm(page))) > maxPxPerMm;
    if (step === wanted && !tooClose) { await frames(page, 4); if (gridStepAt(await camera(page)) === wanted) { await bringIntoView(page, anchor); return; } }
    const at = (await createProjector(page))(anchor);
    await page.mouse.move(at.x, at.y);
    await page.mouse.wheel(0, tooClose ? 25 : step < wanted ? 120 : -120);
    await frames(page, 4);
  }
  assert.fail(`could not zoom to grid step ${wanted}`);
}

// Presses the arrow and lets go without moving: the step a drag at this zoom snaps to (the distance must not change).
async function arrowStep(page) {
  const before = (await draft(page)).distance;
  let step = 0;
  // Only a press that starts a drag decides a step (a press while a preview is pending is refused): retry until one does.
  for (let attempt = 0; attempt < 10 && !step; attempt++) {
    await settled(page);
    await frames(page, 2);
    const head = await arrow(page);
    await page.mouse.move(head.x, head.y);
    await page.mouse.down();
    const gizmo = page.locator('#face-gizmo');
    if (await gizmo.getAttribute('data-dragging') === 'true') step = Number(await gizmo.getAttribute('data-snap-step'));
    await page.mouse.up();
  }
  await settled(page);
  assert.equal((await draft(page)).distance, before, 'a press without a move changes nothing');
  assert.ok(step > 0, `the arrow has a snap step (${step})`);
  return step;
}
async function arrow(page) {
  return page.evaluate(() => {
    const element = document.querySelector('#face-gizmo [data-handle="push"] .gz-shape');
    const rect = element.getBoundingClientRect();
    const x = rect.x + rect.width / 2; const y = rect.y + rect.height / 2;
    return { x, y, owner: document.elementFromPoint(x, y)?.closest('[data-handle]')?.dataset.handle };
  });
}
// Screen pixels per mm along the face normal, at the face as drawn now.
async function perMm(page) {
  const current = await draft(page);
  const project = await createProjector(page);
  const normal = [0, 0, 0]; normal[['x', 'y', 'z'].indexOf(current.plane.axis)] = current.plane.sign;
  const at = current.pivot.map((v, i) => v + normal[i] * current.distance);
  const a = project(at); const b = project(at.map((v, i) => v + normal[i]));
  return { x: b.x - a.x, y: b.y - a.y };
}
// Holds the arrow and moves the pointer the way a person does, watching the readout until it shows `target` mm.
async function dragReaches(page, target, label, { release = true } = {}) {
  const head = await arrow(page);
  assert.equal(head.owner, 'push', `${label}: the arrow head is on top`);
  await page.mouse.move(head.x, head.y);
  await page.mouse.down();
  let pointer = { ...head };
  let shown = (await draft(page)).distance;
  const trail = [shown];
  for (let attempt = 0; attempt < 30 && Math.abs(shown - target) > 1e-6; attempt++) {
    const scale = await perMm(page);
    let dx = scale.x * (target - shown); let dy = scale.y * (target - shown);
    const length = Math.hypot(dx, dy);
    if (length < 1) { dx = scale.x / Math.hypot(scale.x, scale.y) * Math.sign(target - shown); dy = scale.y / Math.hypot(scale.x, scale.y) * Math.sign(target - shown); }
    pointer = { x: pointer.x + dx, y: pointer.y + dy };
    await page.mouse.move(pointer.x, pointer.y, { steps: 4 });
    await frames(page, 2);
    const next = (await draft(page)).distance;
    shown = next;
    trail.push(shown);
  }
  const reached = (await draft(page)).distance;
  if (release) { await page.mouse.up(); await settled(page); }
  assert.ok(Math.abs(reached - target) < 1e-6, `${label}: the drag reaches ${target} mm (readout trail ${trail.join(' → ')})`);
  return reached;
}

async function createCylinder(page, centre, rim) {
  const expected = (await features(page)).length + 1;
  await page.getByRole('button', { name: 'Create Cylinder', exact: true }).click();
  await pickPlane(page, 'XY');
  const middle = await pointerTo(page, 'XY', centre);
  await page.mouse.move(middle.x, middle.y);
  await page.mouse.click(middle.x, middle.y);
  await expectTool(page, 'size');
  const edge = await pointerTo(page, 'XY', rim);
  await page.mouse.move((middle.x + edge.x) / 2, (middle.y + edge.y) / 2);
  await page.mouse.move(edge.x, edge.y, { steps: 3 });
  await page.mouse.click(edge.x, edge.y);
  await expectTool(page, 'edit');
  await page.waitForFunction(() => { const s = document.querySelector('#status'); return s.dataset.state === 'ready' && s.dataset.editing === 'true' && Number(s.dataset.previewVolume) > 0; }, null, { timeout: 15000 });
  await page.mouse.move(8, 8);
  await page.keyboard.press('Enter');
  await page.waitForFunction((count) => JSON.parse(document.querySelector('#status').dataset.features || '[]').length === count, expected, { timeout: 15000 });
  await settled(page);
  await page.mouse.move(8, 8);
}

export async function exerciseExtrudeDrag(page, label = '') {
  const panel = page.locator('#extrude-panel');
  const distance = page.getByLabel('Extrude Distance', { exact: true });
  const operation = page.getByLabel('Extrude Operation', { exact: true });

  // Two cylinders side by side, as in the report; the second stands just 2 mm from the first.
  await createCylinder(page, [10, 10], [16, 10]);
  await createCylinder(page, [23, 10], [29, 10]);
  const [first, second] = await features(page);
  const radius = first.diameter / 2;
  const area = Math.PI * radius * radius;
  const height = first.height;
  const neighbour = [second.u, second.v, second.height];
  const base = area * first.height + Math.PI * (second.diameter / 2) ** 2 * second.height;
  await waitVolume(page, base);
  await page.getByRole('button', { name: 'Fit view' }).click();
  await page.mouse.move(8, 8);

  // `expected`: the Distance it opens with: 10 mm the first time, then the distance last committed (remembered values, remembered-values.js);
  // the steps below start from 10 mm, so a remembered one is typed back to 10.
  async function openExtrude(expected = '10') {
    await page.getByRole('button', { name: 'Fit view' }).click(); // a clickable cap: at the far zoom its rim is within the edge pick radius
    await frames(page, 6);
    const project = await createProjector(page);
    const cap = project([first.u, first.v, height]);
    await page.mouse.move(cap.x - 2, cap.y);
    await page.mouse.click(cap.x, cap.y);
    await page.waitForFunction(() => JSON.parse(document.querySelector('#viewport').dataset.selection || '[]').length === 1, null, { timeout: 5000 });
    await page.mouse.move(8, 8);
    await page.keyboard.press('e');
    await panel.waitFor({ state: 'visible' });
    assert.equal(await distance.inputValue(), expected, `${label} the push opens at ${expected} mm`);
    if (expected !== '10') await distance.fill('10');
    await waitPreviewVolume(page, base + area * 10);
    return cap;
  }
  const cap = await openExtrude();

  // 1. Real pointer drags at three zoom levels: grid step 0.5, 5 and 50 (50 is the one that used to jump 10 → 60).
  const reachedByLevel = {};
  for (const level of [50, 5, 0.5]) {
    await zoomTo(page, level, neighbour, 70); // dragging 10 → 60 mm must fit on screen
    assert.equal(gridStepAt(await camera(page)), level, `${label} zoomed to grid step ${level}`);
    // From the default 10 mm (the last sweep left the face further out, perhaps off screen at this zoom).
    await distance.fill('10');
    await waitPreviewVolume(page, base + area * 10);
    const scale = Math.hypot(...Object.values(await perMm(page)));
    const step = await arrowStep(page);
    // A step spans at least 8 px along the arrow when chosen (6 px when the last drag's step is kept), so 10 → 60 takes many.
    assert.ok(step * scale >= 6 - 1e-6, `${label} step ${level}: a ${step} mm step spans at least 6 px (${scale.toFixed(2)} px/mm)`);
    const targets = [11, 12, 13, 14, 15, 20, 25, 30, 40, 50, 59, 60].filter((value) => Math.abs(value - 10) * scale < 380 && snapLength(value, step) === value);
    assert.ok(targets.length >= 3, `${label} step ${level}: enough room to drag (${scale.toFixed(2)} px/mm, step ${step}: ${targets.join(', ')})`);
    reachedByLevel[level] = [];
    for (const target of targets) {
      await distance.fill('10');
      await waitPreviewVolume(page, base + area * 10);
      const reached = await dragReaches(page, target, `${label} grid step ${level}`);
      reachedByLevel[level].push(reached);
      const stored = await draft(page);
      assert.equal(stored.distance, target, `${label} step ${level}: the stored distance is ${target}`);
      assert.equal(stored.operation, 'join');
      await waitPreviewVolume(page, base + area * target);
      assert.equal(await distance.inputValue(), String(target));
    }
    // One continuous drag walks through intermediate lengths without letting go.
    await distance.fill('10');
    await waitPreviewVolume(page, base + area * 10);
    const sweep = targets.filter((value) => value > 10 && value < 60);
    const head = await arrow(page);
    await page.mouse.move(head.x, head.y);
    await page.mouse.down();
    let pointer = { ...head };
    for (const target of sweep) {
      let shown = (await draft(page)).distance;
      for (let attempt = 0; attempt < 30 && Math.abs(shown - target) > 1e-6; attempt++) {
        const per = await perMm(page);
        const gap = target - shown;
        let dx = per.x * gap; let dy = per.y * gap;
        if (Math.hypot(dx, dy) < 1) { const n = Math.hypot(per.x, per.y); dx = per.x / n * Math.sign(gap); dy = per.y / n * Math.sign(gap); }
        pointer = { x: pointer.x + dx, y: pointer.y + dy };
        await page.mouse.move(pointer.x, pointer.y, { steps: 3 });
        await frames(page, 2);
        shown = (await draft(page)).distance;
      }
      assert.equal(shown, target, `${label} step ${level}: one held drag passes through ${target} mm`);
    }
    await page.mouse.up();
    await settled(page);
  }

  // 2. Dragging back through zero turns Join into Cut and the volume follows the stored distance.
  await zoomTo(page, 5, neighbour);
  await distance.fill('10');
  await waitPreviewVolume(page, base + area * 10);
  const into = -snapLength(5, await arrowStep(page));
  await dragReaches(page, into, `${label} cut`);
  const cut = await draft(page);
  assert.equal(cut.operation, 'cut');
  assert.equal(cut.distance, into);
  await waitPreviewVolume(page, base + area * into);
  assert.equal(await operation.inputValue(), 'cut');

  // 3. Typed distances still work: 25 previews real geometry and Enter stores exactly that.
  await distance.fill('25');
  await waitPreviewVolume(page, base + area * 25);
  assert.equal((await draft(page)).distance, 25);
  assert.equal((await draft(page)).operation, 'join');
  await page.keyboard.press('Enter');
  await waitFeatures(page, 3);
  await waitVolume(page, base + area * 25);
  let stored = (await features(page))[2];
  assert.equal(stored.type, 'extrude');
  assert.equal(stored.operation, 'join');
  assert.equal(stored.distance, 25);
  await page.mouse.move(8, 8);
  await page.keyboard.press('Control+z');
  await waitVolume(page, base);
  assert.equal((await features(page)).length, 2, `${label} Undo removes the typed extrude`);

  // 4. A dragged length commits and undoes as one step, at the coarse zoom, with the stored distance and volume agreeing.
  await openExtrude('25');
  await zoomTo(page, 50, neighbour);
  const committed = snapLength(25, await arrowStep(page));
  await dragReaches(page, committed, `${label} commit drag`);
  await waitPreviewVolume(page, base + area * committed);
  await page.keyboard.press('Enter');
  await waitFeatures(page, 3);
  await waitVolume(page, base + area * committed);
  stored = (await features(page))[2];
  assert.deepEqual([stored.type, stored.operation, stored.distance], ['extrude', 'join', committed]);
  await page.mouse.move(8, 8);
  await page.keyboard.press('Control+z');
  await waitVolume(page, base);
  await page.keyboard.press('Control+y');
  await waitVolume(page, base + area * committed);
  await page.keyboard.press('Control+z');
  await waitVolume(page, base);

  // 5. Zero is refused and the session stays open; Esc discards a dragged length.
  await openExtrude(String(Math.round(committed * 1000) / 1000));
  await distance.fill('0');
  await page.keyboard.press('Enter');
  await frames(page, 6);
  assert.equal(await panel.isVisible(), true, `${label} a zero distance does not commit`);
  assert.equal((await features(page)).length, 2);
  await distance.fill('10');
  await waitPreviewVolume(page, base + area * 10);
  await dragReaches(page, snapLength(30, await arrowStep(page)), `${label} cancel drag`);
  await page.keyboard.press('Escape');
  await panel.waitFor({ state: 'hidden' });
  await waitFeatures(page, 2);
  await waitVolume(page, base);
  return reachedByLevel;
}
