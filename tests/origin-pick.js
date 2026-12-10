import { planePoint } from '../src/frames.js';
import { createProjector } from './projection.js';

// Origin planes are chosen in the viewport: the Browser has a single Origin row (its eye shows or hides the origin) and no
// XY / XZ / YZ rows. This aims real pointer events at the named origin plane's patch while a command waits for a plane
// (canvas[data-plane-picking="true"]; the origin is then drawn even when its eye is off), sized by canvas[data-origin-extent]
// and seen through the published camera. It tries points of the patch where that patch is the nearest of the three along the
// pointer ray, best first, hovers each and clicks the first one the app pre-highlights as that plane
// (canvas[data-plane-highlight]), so a body face, a construction plane or a panel over that spot is never clicked by mistake;
// a plane a body covers is picked with Shift held (patches first). A command that pre-highlights nothing while hovering an origin
// plane gets the geometrically best point. Throws when the plane is edge-on to the view or covered everywhere.
const sub = (a, b) => a.map((value, index) => value - b[index]);
const NORMAL_AXIS = { XY: 2, XZ: 1, YZ: 0 };
const IN_PLANE = { XY: [0, 1], XZ: [0, 2], YZ: [1, 2] };

// Where a ray from `from` along `direction` meets each origin patch of edge `extent`, nearest first: [{ name, distance }].
function patchesAlong(from, direction, extent) {
  const hits = [];
  for (const name of Object.keys(NORMAL_AXIS)) {
    const axis = NORMAL_AXIS[name];
    if (Math.abs(direction[axis]) < 1e-12) continue;
    const t = -from[axis] / direction[axis];
    if (t <= 0) continue;
    const point = from.map((value, index) => value + direction[index] * t);
    if (IN_PLANE[name].every((index) => point[index] >= 0 && point[index] <= extent)) hits.push({ name, distance: t });
  }
  return hits.sort((a, b) => a.distance - b.distance);
}

export async function originPlanePoints(page, name) {
  await page.waitForFunction(() => document.querySelector('canvas')?.dataset.planePicking === 'true', null, { timeout: 15000 });
  const { extent, position, target, projection } = await page.evaluate(() => {
    const canvas = document.querySelector('canvas');
    const [position, target] = JSON.parse(canvas.dataset.camera);
    return { extent: Number(canvas.dataset.originExtent), position, target, projection: canvas.dataset.projection || 'perspective' };
  });
  const project = await createProjector(page);
  const forward = sub(target, position);
  const area = await page.locator('canvas').boundingBox();
  const candidates = [];
  for (const fu of [0.15, 0.3, 0.45, 0.6, 0.75, 0.9]) {
    for (const fv of [0.15, 0.3, 0.45, 0.6, 0.75, 0.9]) {
      const world = planePoint(name, fu * extent, fv * extent);
      // Perspective rays leave the camera; orthographic rays run along the view direction from behind the point.
      const from = projection === 'orthographic' ? world.map((value, index) => value - forward[index] * 10) : position;
      const direction = projection === 'orthographic' ? forward : sub(world, position);
      const hits = patchesAlong(from, direction, extent);
      if (hits[0]?.name !== name) continue;
      const screen = project(world);
      if (screen.x < area.x + 4 || screen.y < area.y + 4 || screen.x > area.x + area.width - 4 || screen.y > area.y + area.height - 4) continue;
      // Margin to the next patch along the ray (none: best), then nearer the patch's middle.
      const margin = hits[1] ? (hits[1].distance - hits[0].distance) / Math.max(hits[0].distance, 1e-9) : Infinity;
      candidates.push({ x: screen.x, y: screen.y, score: Math.min(margin, 1) - Math.hypot(fu - 0.55, fv - 0.55) * 0.5 });
    }
  }
  // An edge-on plane projects to a line: its points crowd into a few pixels, which no pointer can tell apart.
  const xs = candidates.map((c) => c.x);
  const ys = candidates.map((c) => c.y);
  if (candidates.length && Math.max(...xs) - Math.min(...xs) < 4 && Math.max(...ys) - Math.min(...ys) < 4) return [];
  return candidates.sort((a, b) => b.score - a.score);
}

// The plane is pre-highlighted and no face is: a plane already chosen by the command stays highlighted while the pointer is over a
// face in front of it, so the plane highlight alone does not say what a click would take.
const highlightIs = (page, name, timeout) => page.waitForFunction((wanted) => {
  const canvas = document.querySelector('canvas');
  return canvas.dataset.planeHighlight === wanted && !canvas.dataset.faceHighlight;
}, name, { timeout }).then(() => true, () => false);

// Hovers the named origin plane (and returns the screen point) without clicking. Where a body covers the plane everywhere it shows
// (a part on the origin corner), Shift is held, as a user would, so the patches drawn through bodies come first (support-pick.js
// supportPickOptions); the result then says `shift: true` and Shift stays down until pickOriginPlane releases it.
export async function hoverOriginPlane(page, name) {
  const candidates = await originPlanePoints(page, name);
  if (!candidates.length) throw new Error(`The ${name} origin plane cannot be picked in this view: it is edge-on or off the canvas.`);
  let highlighted = false;
  // A plane the command already chose stays highlighted wherever the pointer is: then a hover cannot tell whether a face in front
  // would take a plain click, so go straight to Shift (the patches first).
  const area = await page.locator('canvas').boundingBox();
  await page.mouse.move(area.x + 2, area.y + 2);
  const chosen = await page.locator('canvas').evaluate((canvas, wanted) => canvas.dataset.planeHighlight === wanted, name);
  for (const shift of chosen ? [true] : [false, true]) {
    if (shift) await page.keyboard.down('Shift');
    for (const point of candidates.slice(0, 16)) {
      await page.mouse.move(point.x, point.y);
      if (await highlightIs(page, name, 400)) return { ...point, verified: true, shift };
      highlighted ||= await page.locator('canvas').evaluate((canvas) => canvas.dataset.planeHighlight === 'XY' || canvas.dataset.planeHighlight === 'XZ' || canvas.dataset.planeHighlight === 'YZ');
    }
  }
  // Some origin plane was pre-highlighted, never this one: something else covers it even with Shift.
  if (highlighted) {
    await page.keyboard.up('Shift');
    throw new Error(`The ${name} origin plane is covered wherever it shows, even with Shift (another plane or a panel is pre-highlighted instead).`);
  }
  // This command pre-highlights no origin plane while hovering: the best point by geometry alone, Shift still held so that a
  // patch under the pointer wins over a face in front of it.
  await page.mouse.move(candidates[0].x, candidates[0].y);
  return { ...candidates[0], verified: false, shift: true };
}

// A command ignores picks while its preview is being built (#status[data-state="working"]): wait for it, as a user would see.
const settled = (page) => page.waitForFunction(() => document.querySelector('#status')?.dataset.state !== 'working', null, { timeout: 60000 }).catch(() => {});

export async function pickOriginPlane(page, name) {
  await settled(page);
  const point = await hoverOriginPlane(page, name);
  await settled(page);
  try { await page.mouse.click(point.x, point.y); } finally { if (point.shift) await page.keyboard.up('Shift'); }
  // Then off the canvas, where the pointer was after a click on a Browser row: no hover is left behind on the model.
  const browser = await page.locator('#browser').boundingBox().catch(() => null);
  await page.mouse.move(browser && browser.width > 0 ? browser.x + browser.width / 2 : 2, browser && browser.height > 0 ? browser.y + browser.height - 8 : 2);
  return point;
}

// A stand-in for the Browser's former plane rows: `originPlane(page, 'XY').click()` picks the plane in the viewport.
export const originPlane = (page, name) => ({ click: () => pickOriginPlane(page, name) });
