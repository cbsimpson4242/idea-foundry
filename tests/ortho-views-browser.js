import assert from 'node:assert/strict';
import { SNAP_STEPS } from '../src/drag-snap.js';
import { createProjector } from './projection.js';
import { expectTool, field, pickPlane, pointerTo, previewVolume } from './box-tool-browser.js';

// Straight-on ViewCube face views are orthographic, so a cylinder's coaxial top and base
// circles stay on top of each other wherever the model is panned to; every other view
// (Home, edges, corners, Shift-middle orbit, Fit) is perspective. Real pointer input only,
// aimed through the published camera (`data-projection`, `data-view-height`).
const CYL = { u: 10, v: 10, height: 25 };
const TOP = [CYL.u, CYL.v, CYL.height];
const BASE = [CYL.u, CYL.v, 0];
const FACES = [
  { face: 'Top', key: '0,0,1', direction: [0, 0, 1] }, { face: 'Bottom', key: '0,0,-1', direction: [0, 0, -1] },
  { face: 'Front', key: '0,-1,0', direction: [0, -1, 0] }, { face: 'Back', key: '0,1,0', direction: [0, 1, 0] },
  { face: 'Left', key: '-1,0,0', direction: [-1, 0, 0] }, { face: 'Right', key: '1,0,0', direction: [1, 0, 0] },
];
const region = (page, face, key) => page.locator(`.viewcube-face[data-face="${face}"] [data-key="${key}"]`);
const projection = (page) => page.locator('canvas').evaluate((c) => c.dataset.projection || 'perspective');
const cubeDirection = (page) => page.locator('#view-cube').evaluate((c) => c.dataset.direction.split(',').map(Number));
const viewHeightOf = (page) => page.locator('canvas').evaluate((c) => Number(c.dataset.viewHeight));
const near = (actual, expected, tolerance, message) => assert.ok(Math.abs(actual - expected) <= tolerance, `${message}: ${actual} vs ${expected}`);

async function settle(page, expectedProjection, expectedDirection) {
  await page.waitForFunction(([want, direction]) => {
    const c = document.querySelector('canvas');
    const now = document.querySelector('#view-cube').dataset.direction.split(',').map(Number);
    return (c.dataset.projection || 'perspective') === want && (!direction || direction.every((v, i) => Math.abs(v - now[i]) < 0.011));
  }, [expectedProjection, expectedDirection]);
  await page.waitForTimeout(450);
  await page.mouse.move(8, 8);
}
async function pixels(page, ...points) {
  const project = await createProjector(page);
  return points.map(project);
}
const gap = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
async function wall(page) {
  const [top, base] = await pixels(page, TOP, BASE);
  return gap(top, base);
}
async function emptyCanvasPoint(page, fx = 0.15, fy = 0.86) {
  const rect = await page.locator('canvas').boundingBox();
  return { x: Math.round(rect.x + rect.width * fx), y: Math.round(rect.y + rect.height * fy) };
}
async function middleDrag(page, from, dx, dy, keys = []) {
  await page.mouse.move(from.x, from.y);
  for (const key of keys) await page.keyboard.down(key);
  await page.mouse.down({ button: 'middle' });
  await page.mouse.move(from.x + dx, from.y + dy, { steps: 10 });
  await page.mouse.up({ button: 'middle' });
  for (const key of [...keys].reverse()) await page.keyboard.up(key);
  await page.mouse.move(8, 8);
}

export async function exerciseOrthographicViews(page, { artifacts = '.cache', mode = 'development' } = {}) {
  // A cylinder (diameter 20, height 25) built with the real command.
  await page.getByRole('button', { name: 'Create Cylinder', exact: true }).click();
  await expectTool(page, 'plane');
  await pickPlane(page, 'XY');
  const centre = await pointerTo(page, 'XY', [CYL.u, CYL.v]);
  await page.mouse.move(centre.x, centre.y);
  await page.mouse.click(centre.x, centre.y);
  await expectTool(page, 'size');
  const rim = await pointerTo(page, 'XY', [CYL.u + 5, CYL.v]);
  await page.mouse.move(rim.x, rim.y, { steps: 3 });
  await page.mouse.click(rim.x, rim.y);
  await expectTool(page, 'edit');
  await field(page, 'Diameter').fill('20');
  await previewVolume(page, Math.PI * 100 * 25);
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => { const s = document.querySelector('#status'); return s.dataset.state === 'ready' && s.dataset.editing === 'false' && s.dataset.tool === 'idle' && JSON.parse(s.dataset.features || '[]').length === 1; });
  await page.getByRole('button', { name: 'Fit view' }).click();
  await page.mouse.move(8, 8);
  assert.equal(await projection(page), 'perspective', 'Fit view is the perspective default');
  assert.ok(await wall(page) > 5, 'the isometric perspective view shows the cylinder wall');

  // 1. Top face: orthographic, and the wall collapses to nothing wherever the model is.
  await region(page, 'Top', '0,0,1').click();
  await settle(page, 'orthographic', [0, 0, 1]);
  near(await wall(page), 0, 0.5, 'Top view centred: base sits under the top circle');
  const start = await emptyCanvasPoint(page);
  const before = await pixels(page, TOP, BASE);
  await middleDrag(page, start, 360, -230);
  assert.equal(await projection(page), 'orthographic', 'panning keeps the straight-on projection');
  const panned = await pixels(page, TOP, BASE);
  near(panned[0].x - before[0].x, 360, 1, 'pan moves the model exactly the cursor distance (x)');
  near(panned[0].y - before[0].y, -230, 1, 'pan moves the model exactly the cursor distance (y)');
  near(gap(panned[0], panned[1]), 0, 0.5, 'Top view panned off-centre: cylinder top and base still coincide');
  await page.screenshot({ path: `${artifacts}/${mode}-ortho-top-panned.png` });
  await middleDrag(page, start, -540, 330);
  near(await wall(page), 0, 0.5, 'panned to the opposite corner: still no side wall');
  await middleDrag(page, start, 200, -100);

  // 2. Zoom keeps the point under the cursor in place; resize stays orthographic and aligned.
  const [topBefore] = await pixels(page, TOP);
  const heightBefore = await viewHeightOf(page);
  await page.mouse.move(topBefore.x, topBefore.y);
  await page.mouse.wheel(0, -300);
  await page.waitForFunction((d) => Number(document.querySelector('canvas').dataset.viewHeight) < d, heightBefore);
  const [topZoomed] = await pixels(page, TOP);
  near(gap(topBefore, topZoomed), 0, 1.5, 'wheel zoom is anchored at the cursor in an orthographic view');
  near(await wall(page), 0, 0.5, 'zoom keeps the view straight-on');
  assert.equal(await projection(page), 'orthographic');
  await page.setViewportSize({ width: 900, height: 640 });
  await page.waitForFunction(() => document.querySelector('canvas').clientWidth < 900 && document.querySelector('canvas').clientWidth > 300);
  await page.waitForTimeout(200);
  assert.equal(await projection(page), 'orthographic', 'resize keeps the orthographic view');
  near(await wall(page), 0, 0.5, 'resize keeps the base under the top circle');
  await page.setViewportSize({ width: 1200, height: 800 });
  await page.waitForFunction(() => document.querySelector('canvas').clientWidth > 900);

  // 3. Ray picking and gizmo scale in an orthographic view.
  await page.getByRole('button', { name: 'Fit view' }).click();
  await region(page, 'Top', '0,0,1').click();
  await settle(page, 'orthographic', [0, 0, 1]);
  await page.getByRole('button', { name: 'Create Box', exact: true }).click();
  await expectTool(page, 'plane');
  const [topAt] = await pixels(page, TOP);
  await page.mouse.move(topAt.x - 4, topAt.y - 4);
  await page.mouse.move(topAt.x, topAt.y);
  await page.waitForFunction(() => document.querySelector('#viewport').dataset.hover === 'face +z', null, { timeout: 5000 });
  const [floorAt] = await pixels(page, [1, 1, 0]);
  await page.mouse.move(floorAt.x, floorAt.y);
  await page.waitForFunction(() => document.querySelector('.plane-row[data-hover="true"]')?.dataset.plane === 'XY', null, { timeout: 5000 });
  await page.mouse.move(topAt.x, topAt.y);
  await page.waitForFunction(() => document.querySelector('#viewport').dataset.hover === 'face +z', null, { timeout: 5000 });
  await page.mouse.click(topAt.x, topAt.y);
  await expectTool(page, 'corner');
  assert.match(await page.locator('#placement-chip').innerText(), /top face/i, 'ray picking chose the cylinder top face in the orthographic view');
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => document.querySelector('#status').dataset.tool === 'idle');

  await page.getByRole('button', { name: 'Move/Copy', exact: true }).click();
  await page.locator('#move-panel').waitFor({ state: 'visible' });
  await page.mouse.click(topAt.x, topAt.y);
  await page.waitForFunction(() => document.querySelector('#status').dataset.moving === 'true');
  await page.locator('#gizmo').waitFor({ state: 'visible' });
  // Straight down, the rotation arcs lie along the X and Y arrows, so drag the XY plane handle.
  const handle = await page.evaluate(() => {
    const fill = document.querySelector('#gizmo [data-handle="plane-2"] .gz-fill').getBoundingClientRect();
    const x = fill.x + fill.width / 2;
    const y = fill.y + fill.height / 2;
    return { x, y, owner: document.elementFromPoint(x, y)?.closest('[data-handle]')?.dataset.handle };
  });
  assert.equal(handle.owner, 'plane-2', 'the XY plane handle is grabbable in the orthographic Top view');
  const perPixel = (await viewHeightOf(page)) / (await page.locator('canvas').evaluate((c) => c.clientHeight));
  await page.mouse.move(handle.x, handle.y);
  await page.mouse.down();
  await page.mouse.move(handle.x + 80, handle.y, { steps: 10 });
  await page.mouse.up();
  await page.waitForFunction(() => { const s = document.querySelector('#status'); return s.dataset.state === 'ready' && JSON.parse(s.dataset.moveDraft || '{"t":[0]}').t[0] !== 0; }, null, { timeout: 10000 });
  const draft = JSON.parse(await page.locator('#status').getAttribute('data-move-draft'));
  // The drag snaps to the zoom-adaptive step chosen at the press (src/drag-snap.js): 80 px of world units, rounded to that step,
  // which in an orthographic view is the same pixel size everywhere: a rung spanning 8 to 20 px (6 to 25 px when an earlier drag's
  // step is kept).
  const step = Number(await page.locator('#gizmo').getAttribute('data-snap-step'));
  assert.ok(SNAP_STEPS.includes(step) && step / perPixel >= 6 && step / perPixel <= 25, `the snap step follows the orthographic pixel size (${step} mm at ${perPixel} mm/px)`);
  near(draft.t[0], Math.round(80 * perPixel / step) * step, 1e-6, 'an 80 px gizmo drag moves the body 80 px worth of world units (snapped) in the orthographic view');
  assert.ok(draft.t[0] > 0 && Math.abs(draft.t[0] - 80 * perPixel) <= step / 2 + 1e-6, 'the move follows the orthographic pixel scale');
  assert.equal(draft.t[1], 0);
  assert.equal(draft.t[2], 0);
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => !document.querySelector('#status').dataset.moving);

  // 4. Orbit leaves the straight-on view for perspective; the cube click returns to it.
  await region(page, 'Top', '0,0,1').click();
  await settle(page, 'orthographic', [0, 0, 1]);
  await middleDrag(page, start, 90, 40, ['Shift']);
  assert.equal(await projection(page), 'perspective', 'Shift-middle orbit returns to perspective');
  assert.ok(await wall(page) > 1, 'an orbited view shows the wall again');
  await region(page, 'Top', '0,0,1').click();
  await settle(page, 'orthographic', [0, 0, 1]);

  // 5. Edges, corners and Home are perspective; all six faces are orthographic and exact.
  await region(page, 'Top', '0,-1,1').click();
  await settle(page, 'perspective', [0, -0.71, 0.71]);
  await region(page, 'Top', '1,-1,1').click();
  await settle(page, 'perspective', [0.58, -0.58, 0.58]);
  await region(page, 'Top', '0,0,1').click();
  await settle(page, 'orthographic', [0, 0, 1]);
  await page.getByRole('button', { name: 'Home view', exact: true }).click();
  await settle(page, 'perspective', [0.5, -0.7, 0.5]);

  const canvasHeight = await page.locator('canvas').evaluate((c) => c.clientHeight);
  for (const { face, key, direction } of FACES) {
    // Reveal faces hidden behind the cube using its visible edge regions first.
    if (face === 'Bottom') {
      await region(page, 'Front', '0,-1,-1').click();
      await settle(page, 'perspective', [0, -0.71, -0.71]);
    } else if (face === 'Left') {
      await region(page, 'Front', '-1,-1,0').click();
      await settle(page, 'perspective', [-0.71, -0.71, 0]);
    } else if (face === 'Back') {
      await region(page, 'Top', '0,1,1').click();
      await settle(page, 'perspective', [0, 0.71, 0.71]);
    }
    await region(page, face, key).click();
    await settle(page, 'orthographic', direction);
    const [top, base] = await pixels(page, TOP, BASE);
    const viewHeight = await viewHeightOf(page);
    if (face === 'Top' || face === 'Bottom') near(gap(top, base), 0, 0.5, `${face}: top and base coincide`);
    else {
      near(top.x, base.x, 0.5, `${face}: vertical edges are exactly vertical`);
      near(Math.abs(top.y - base.y), CYL.height * canvasHeight / viewHeight, 0.6, `${face}: height is true scale`);
    }
    assert.deepEqual((await cubeDirection(page)).map((v) => Math.round(v)), direction);
    await middleDrag(page, start, 220, -140);
    assert.equal(await projection(page), 'orthographic', `${face}: pan keeps the orthographic view`);
    const [pannedTop, pannedBase] = await pixels(page, TOP, BASE);
    if (face === 'Top' || face === 'Bottom') near(gap(pannedTop, pannedBase), 0, 0.5, `${face} panned: no wall`);
    else near(pannedTop.x, pannedBase.x, 0.5, `${face} panned: vertical edges stay vertical`);
    await page.getByRole('button', { name: 'Fit view' }).click();
    await page.mouse.move(8, 8);
    assert.equal(await projection(page), 'perspective', `${face}: Fit returns to the perspective default`);
  }
  console.log(`PASS ${mode}: orthographic Top/Bottom/Front/Back/Left/Right (coaxial cylinder top and base coincide after middle pan, zoom, resize; side views vertical and true scale), perspective for Home/edge/corner/orbit/Fit, ray picking and Move gizmo scale in orthographic Top`);
}
