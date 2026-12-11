// Every on-canvas handle stays reachable in a narrow window: for each command that draws drag handles (Extrude of a sketch
// profile with two sides, Revolve angles, Sweep and Pipe distance, Hole depth and centre, Offset Face distance, the Sphere /
// Torus / Coil arrows), the window is narrowed to 598 and then 420 px, and at each width every visible handle must own the
// pixel at its centre (nothing drawn over it: panel, label, ViewCube, navigation bar) and a real pointer drag on it must
// change its value.
import assert from 'node:assert/strict';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createProjector } from './projection.js';
import { armFileChooser } from './file-chooser.js';
import { handleBox } from './handle-box.js';
import { boxFeature, circleSketch, rectParts, sketchOf } from './sketch-fixtures.js';
import { originPlane } from './origin-pick.js';

const WIDTHS = [[598, 1030], [420, 900]];
const status = (page) => page.locator('#status');
const features = async (page) => JSON.parse((await status(page).getAttribute('data-features')) ?? '[]');
const idle = (page, count) => page.waitForFunction((n) => {
  const s = document.querySelector('#status');
  return s.dataset.state === 'ready' && !s.dataset.forming && !s.dataset.creating && !s.dataset.modifying && s.dataset.editing !== 'true' && JSON.parse(s.dataset.features ?? '[]').length === n;
}, count, { timeout: 90000 });
const ready = (page) => page.waitForFunction(() => document.querySelector('#status').dataset.state === 'ready', null, { timeout: 90000 });
const clickWorld = async (page, point) => {
  const p = (await createProjector(page))(point);
  await page.mouse.move(p.x - 3, p.y); await page.mouse.move(p.x, p.y); await page.mouse.click(p.x, p.y);
};

let directory = null;
async function openProject(page, name, list) {
  directory ??= await mkdtemp(join(tmpdir(), 'foundry-narrow-'));
  const path = join(directory, `${name}.foundry.json`);
  await writeFile(path, JSON.stringify({ format: 'idea-foundry-project', version: 1, app: 'test', name, savedAt: new Date().toISOString(), summary: { steps: list.length }, document: { features: list } }));
  await armFileChooser(page);
  const chooser = page.waitForEvent('filechooser');
  const accept = (dialog) => { void dialog.accept().catch(() => {}); };
  page.once('dialog', accept);
  await page.locator('#file-menu-button').click();
  await page.locator('#file-open').click();
  await (await chooser).setFiles(path);
  await page.waitForFunction((n) => document.querySelector('#status').dataset.project === n, name, { timeout: 60000 });
  await idle(page, list.length);
  page.off('dialog', accept);
}

// The handles were last drawn for the canvas's current size (the viewport redraws them when it reports a resize).
const layoutSettled = (page) => page.waitForFunction(() => {
  const c = document.querySelector('#viewport');
  return document.querySelector('canvas').dataset.viewSize === `${c.clientWidth}x${c.clientHeight}`;
}, null, { timeout: 30000 });

// Visible handles of `selector` whose centre pixel belongs to something else, with what covers them.
const covered = (page, selector) => page.evaluate((sel) => {
  const describe = (n) => n ? `${n.tagName.toLowerCase()}${n.id ? `#${n.id}` : ''}${n.getAttribute('class') ? `.${n.getAttribute('class').trim().split(/\s+/).join('.')}` : ''}` : 'nothing';
  const out = [], seen = [];
  for (const element of document.querySelectorAll(sel)) {
    const box = element.getBoundingClientRect();
    if (!box.width || !box.height || element.closest('[hidden]')) continue;
    const x = box.left + box.width / 2, y = box.top + box.height / 2;
    seen.push(describe(element));
    const owner = document.elementFromPoint(x, y);
    if (!owner || !(element === owner || element.contains(owner))) out.push(`${describe(element)} at ${Math.round(x)},${Math.round(y)} under ${describe(owner)}`);
  }
  return { out, seen };
}, selector);

// Drag a handle by a pixel offset with real pointer events, from its centre. Alt is held: it turns grid snapping off, so a short
// drag in a zoomed-out narrow view still changes the value.
async function drag(page, locator, [dx, dy]) {
  // Handle layers are redrawn (elements replaced) on every viewport render: measure an element that is on the page.
  const box = await handleBox(locator);
  const x = box.x + box.width / 2, y = box.y + box.height / 2;
  await page.keyboard.down('Alt');
  await page.mouse.move(x, y);
  await page.mouse.down();
  for (let step = 1; step <= 8; step++) await page.mouse.move(x + dx * step / 8, y + dy * step / 8);
  await page.mouse.up();
  await page.keyboard.up('Alt');
}

// At each narrow width: every handle owns its pixel, and dragging `grab` changes what `value` reads.
async function reachableAt(page, label, { selector, grab, value, by }) {
  const failures = [];
  for (const [width, height] of WIDTHS) {
    await page.setViewportSize({ width, height });
    await layoutSettled(page);
    const { out, seen } = await covered(page, selector);
    assert.ok(seen.length, `${label} at ${width} px: no handle is shown`);
    failures.push(...out.map((text) => `${label} at ${width} px: ${text}`));
    if (out.length) continue;
    const before = await value();
    await drag(page, page.locator(grab).first(), typeof by === 'function' ? await by() : by);
    // The drag may make a value the kernel refuses (a torus tube reaching its axis): only reachability is checked here.
    await page.waitForFunction(() => ['ready', 'error'].includes(document.querySelector('#status').dataset.state), null, { timeout: 60000 });
    const after = await value();
    if (after === before) failures.push(`${label} at ${width} px: dragging ${grab} left its value at ${before}`);
  }
  await page.setViewportSize({ width: 1400, height: 900 });
  await layoutSettled(page);
  for (const failure of failures) console.log(`OUT OF REACH ${failure}`);
  return failures;
}

export async function exerciseNarrowHandles(page) {
  const failures = [];
  const input = (selector) => () => page.locator(selector).inputValue();

  // Extrude of a sketch profile, Two Sides: both arrows.
  await openProject(page, 'Narrow extrude', [circleSketch(10, [0, 0], { id: 'f1' })]);
  await clickWorld(page, [0, 0, 0]);
  await page.waitForFunction(() => JSON.parse(document.querySelector('#viewport').dataset.profileSelection || 'null')?.keys?.length === 1, null, { timeout: 10000 });
  await page.keyboard.press('e');
  await page.locator('#extrude-panel').waitFor({ state: 'visible' });
  await page.locator('#extrude-direction').selectOption('two');
  await page.locator('#profile-extrude-gizmo-2 [data-handle="distance"]').waitFor({ state: 'attached' });
  await ready(page);
  failures.push(...await reachableAt(page, 'Extrude side 1', { selector: '#profile-extrude-gizmo:not([hidden]) [data-handle], #profile-extrude-gizmo-2:not([hidden]) [data-handle]', grab: '#profile-extrude-gizmo [data-handle] .profile-extrude-head', value: input('#extrude-distance'), by: [0, -30] }));
  failures.push(...await reachableAt(page, 'Extrude side 2', { selector: '#profile-extrude-gizmo-2:not([hidden]) [data-handle]', grab: '#profile-extrude-gizmo-2 [data-handle] .profile-extrude-head', value: input('#extrude-distance2'), by: [0, 30] }));
  await page.keyboard.press('Escape');
  await idle(page, 1);

  // Revolve, Two Sides: both angle handles.
  const ring = sketchOf({ id: 'f1', points: { ...rectParts(4, 10, 6, 0).points, a1: [2, -4], a2: [2, 16] }, lines: { ...rectParts(4, 10, 6, 0).lines, ax: ['a1', 'a2', true] } });
  await openProject(page, 'Narrow revolve', [ring]);
  await page.locator('#tool-revolve').click();
  await page.locator('#form-panel').waitFor({ state: 'visible' });
  await clickWorld(page, [8, 5, 0]);
  await clickWorld(page, [2, 13, 0]);
  await page.locator('#form-direction').selectOption('two');
  await page.locator('#form-angle').fill('60');
  await page.locator('#form-angle2').fill('60');
  await page.locator('[data-form-handle="angle2"]').waitFor({ state: 'attached' });
  failures.push(...await reachableAt(page, 'Revolve', { selector: '[data-form-handle]', grab: '[data-form-handle="angle"]', value: input('#form-angle'), by: [-50, -40] }));
  await page.keyboard.press('Escape');
  await idle(page, 1);

  // Sweep: the distance handle on the path.
  const path = sketchOf({ id: 'f2', placement: { origin: 'XZ' }, points: { p1: [0, 0], p2: [0, 20] }, lines: { l1: ['p1', 'p2'] } });
  await openProject(page, 'Narrow sweep', [circleSketch(2, [0, 0], { id: 'f1' }), path]);
  await page.locator('#tool-sweep').click();
  await page.locator('#form-panel').waitFor({ state: 'visible' });
  await clickWorld(page, [0.8, 0.8, 0]);
  await clickWorld(page, [0, 0, 10]);
  await page.locator('#form-distance').fill('0.5');
  await page.locator('[data-form-handle="distance"]').waitFor({ state: 'attached' });
  failures.push(...await reachableAt(page, 'Sweep', { selector: '[data-form-handle]', grab: '[data-form-handle="distance"]', value: input('#form-distance'), by: [0, -40] }));
  await page.keyboard.press('Escape');
  await idle(page, 2);

  // Pipe: the distance handle on the path.
  await openProject(page, 'Narrow pipe', [path]);
  await page.getByRole('button', { name: /^CREATE/ }).click();
  await page.locator('#create-menu-pipe').click();
  await page.locator('#create-panel').waitFor({ state: 'visible' });
  await clickWorld(page, [0, 0, 10]);
  await page.locator('#create-distance').fill('0.5');
  await page.locator('[data-create-handle="distance"]').waitFor({ state: 'attached' });
  failures.push(...await reachableAt(page, 'Pipe', { selector: '[data-create-handle]', grab: '[data-create-handle="distance"]', value: input('#create-distance'), by: [0, -40] }));
  await page.keyboard.press('Escape');
  await idle(page, 1);

  // Hole on a box's top face: depth arrow and centre handle.
  await openProject(page, 'Narrow hole', [boxFeature({ id: 'f1', u: -20, v: -20, length: 40, width: 40, height: 20 })]);
  await page.locator('#tool-hole').click();
  await page.locator('#create-panel').waitFor({ state: 'visible' });
  await clickWorld(page, [5, 5, 20]);
  await page.locator('[data-create-handle="depth"]').waitFor({ state: 'attached' });
  await ready(page);
  failures.push(...await reachableAt(page, 'Hole', { selector: '[data-create-handle]', grab: '[data-create-handle="depth"]', value: input('#create-depth'), by: [0, 40] }));
  await page.keyboard.press('Escape');
  await idle(page, 1);

  // Offset Face on the same box's top face.
  await clickWorld(page, [0, 0, 20]);
  await page.keyboard.press('q');
  await page.waitForFunction(() => document.querySelector('#status').dataset.modifying === 'offset-face', null, { timeout: 30000 });
  await page.locator('#modify-distance').fill('5');
  await ready(page);
  failures.push(...await reachableAt(page, 'Offset Face', { selector: '#modify-gizmo:not([hidden]) .rg-handle', grab: '#modify-gizmo .rg-handle:not([hidden])', value: () => page.evaluate(() => JSON.parse(document.querySelector('#status').dataset.modifyDraft).distance), by: [0, -40] }));
  await page.keyboard.press('Escape');
  await idle(page, 1);

  // Sphere, Torus and Coil arrows (the coil also has its height arrow).
  for (const [type, label] of [['sphere', 'Drag Diameter'], ['torus', 'Drag Torus Diameter'], ['coil', 'Drag Diameter']]) {
    await page.getByRole('button', { name: /^CREATE/ }).click();
    await page.locator(`#create-menu-${type}`).click();
    await page.waitForFunction(() => document.querySelector('#status').dataset.tool === 'plane', null, { timeout: 30000 });
    await originPlane(page, 'XY').click();
    await page.waitForFunction(() => document.querySelector('#status').dataset.tool === 'corner', null, { timeout: 30000 });
    await clickWorld(page, [32, 0, 0]);
    await page.waitForFunction(() => document.querySelector('#status').dataset.tool === 'size', null, { timeout: 30000 });
    await clickWorld(page, [42, 0, 0]);
    await page.waitForFunction(() => document.querySelector('#status').dataset.tool === 'edit', null, { timeout: 30000 });
    await page.mouse.move(8, 8);
    await ready(page);
    // Each rim arrow is turned to point along its own radial direction (rotate(angle + 90°)): drag it outward along that.
    const outward = async () => {
      const angle = await page.locator(`#dimensions .handle[aria-label="${label}"]`).evaluate((e) => Number(/rotate\(([-0-9.e]+)rad\)/.exec(e.style.transform)?.[1] ?? Math.PI / 2) - Math.PI / 2);
      return [40 * Math.cos(angle), 40 * Math.sin(angle)];
    };
    failures.push(...await reachableAt(page, type, { selector: '#dimensions .handle', grab: `#dimensions .handle[aria-label="${label}"]`, value: async () => `${await input('#panel-length')()} / ${await input('#panel-width')()}`, by: outward }));
    await page.keyboard.press('Escape');
    await idle(page, 1);
  }

  assert.deepEqual(failures, [], `handles out of reach in a narrow window:\n${failures.join('\n')}`);
  assert.equal((await features(page)).length, 1, 'nothing was committed');
}
