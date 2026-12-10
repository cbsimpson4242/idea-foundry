// Shared by the phase-2 instant-preview benchmark and browser test: the parts (built once in Node with the real kernel and saved
// as project files) and, in the page, how each drag-driven command is started with the real pointer and keyboard and where its
// drag handle is on screen.
//   box     40 × 30 × 20 mm box (x 0..40, y 0..30, z 0..20); top face centre (20, 15, 20).
//   vented  the filleted, vented part of tests/instant-preview-models.js (100 × 100 × 40 mm on four foot pads, 36 Ø6 mm vents);
//           top face (z = 40) centre (0, 0, 40), between the vents.
//   padded  the same part without the vents (tests/pad-model.js), which OpenCascade can shell.
// The `sketch` variants add one sketch on the top face: a Ø16 mm circle at the box's top centre, a Ø12 mm circle at (40, 0) on
// the vented part (clear of the vents), for the sketch profile Extrude.
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { armFileChooser } from './file-chooser.js';
import { createProjector } from './projection.js';
import { ventedModel } from './instant-preview-models.js';
import { padModel } from './pad-model.js';
import { originPlane } from './origin-pick.js';

const sketchOn = (id, top, [u, v], r) => ({ id, type: 'sketch', placement: { frame: { axis: 'z', sign: 1, offset: top } }, points: [{ id: 'p1', u, v }],
  entities: [{ id: 'c1', kind: 'circle', c: 'p1', r, construction: false }], constraints: [], next: 3 });

export async function commandProjects() {
  const { initializeKernel, evaluateDocument } = await import('../src/kernel.js');
  const { resolveFeatures } = await import('../src/document.js');
  const { serializeProject } = await import('../src/project.js');
  await initializeKernel({ wasmBinary: await readFile(new URL(import.meta.resolve('replicad-opencascadejs/wasm'))) });
  const run = (list) => evaluateDocument(resolveFeatures(list));
  const directory = await mkdtemp(join(tmpdir(), 'foundry-instant-commands-'));
  const box = [{ id: 'f1', type: 'box', operation: 'new', placement: { origin: 'XY' }, u: 0, v: 0, length: 40, width: 30, height: 20 }];
  const vented = ventedModel(run);
  const parts = {
    box: { features: box, top: [20, 15, 20], body: 'f1', topZ: 20, sketchAt: [20, 15], sketchR: 8, cutAt: [10, 5], newAt: [60, 0] },
    vented: { features: vented, top: [0, 0, 40], body: 'f1', topZ: 40, sketchAt: [40, 0], sketchR: 6, cutAt: [20, -10], newAt: [80, 0] },
    padded: { features: padModel(run), top: [0, 0, 40], body: 'f1', topZ: 40, sketchAt: [20, 0], sketchR: 10, cutAt: [10, -10], newAt: [80, 0] },
  };
  const out = {};
  for (const [name, part] of Object.entries(parts)) {
    const save = async (suffix, features) => {
      const path = join(directory, `${name}${suffix}.foundry.json`);
      await writeFile(path, serializeProject({ name, features, metadata: {}, timelinePosition: features.length }));
      return path;
    };
    const mesh = run(part.features);
    const sketched = [...part.features, sketchOn(`f${part.features.length + 1}`, part.topZ, part.sketchAt, part.sketchR)];
    out[name] = { ...part, features: undefined, path: await save('', part.features), count: part.features.length, sketchPath: await save('-sketch', sketched), sketchCount: sketched.length,
      volume: mesh.volume, triangles: mesh.triangles.length / 3 };
  }
  return out;
}

// ---- In the page -------------------------------------------------------------------------------------------------------------
export const ready = (page, timeout = 120000) => page.waitForFunction(() => document.querySelector('#status').dataset.state === 'ready', null, { timeout });
// Ready or refused: the command's build is over either way.
export const settled = (page, timeout = 120000) => page.waitForFunction(() => ['ready', 'error'].includes(document.querySelector('#status').dataset.state), null, { timeout });
export const settledExact = (page, timeout = 120000) => page.waitForFunction(() => {
  const s = document.querySelector('#status');
  return s.dataset.state === 'ready' && !document.querySelector('canvas').dataset.instantPreview;
}, null, { timeout });

export async function openProject(page, path, count) {
  await page.evaluate(() => { delete window.showOpenFilePicker; delete window.showSaveFilePicker; });
  await armFileChooser(page);
  const chooser = page.waitForEvent('filechooser');
  await page.locator('#file-menu-button').click();
  await page.locator('#file-menu').waitFor({ state: 'visible' });
  await page.locator('#file-open').click();
  await (await chooser).setFiles(path);
  await page.waitForFunction((n) => {
    const s = document.querySelector('#status');
    return s.dataset.state === 'ready' && JSON.parse(s.dataset.features || '[]').length === n;
  }, count, { timeout: 180000 });
  await page.mouse.move(8, 8);
}

// Hover then click a world point; waits until the viewport reports a selection.
export async function clickFace(page, point) {
  const at = (await createProjector(page))(point);
  await page.mouse.move(at.x - 3, at.y);
  await page.mouse.move(at.x, at.y);
  await page.mouse.click(at.x, at.y);
  await page.waitForFunction(() => Boolean(document.querySelector('#viewport').dataset.selection), null, { timeout: 10000 });
  await page.mouse.move(8, 8);
}

// Press Pull: the top face selected, then Move (M) opens the face edit.
export async function startPressPull(page, part) {
  await clickFace(page, part.top);
  await page.keyboard.press('m');
  await page.locator('#move-panel[data-mode="face"]').waitFor({ state: 'visible' });
  await page.locator('#face-gizmo').waitFor({ state: 'visible' });
  await ready(page);
}
// Face Extrude of the top face, with `operation` (join / cut / new).
export async function startFaceExtrude(page, part, operation = 'join') {
  await clickFace(page, part.top);
  await page.getByRole('button', { name: 'Extrude', exact: true }).click();
  await page.locator('#extrude-panel').waitFor({ state: 'visible' });
  await ready(page);
  if (operation !== 'join') { await page.locator('#extrude-operation').selectOption(operation); await settled(page); }
}
// Sketch profile Extrude: Alt+click the circle's inside (Alt bypasses snaps), then E.
export async function startProfileExtrude(page, part, operation = null) {
  const at = (await createProjector(page))([part.sketchAt[0] + part.sketchR / 3, part.sketchAt[1], part.topZ]);
  await page.keyboard.down('Alt');
  await page.mouse.click(at.x, at.y);
  await page.keyboard.up('Alt');
  await page.keyboard.press('e');
  await page.locator('#extrude-panel').waitFor({ state: 'visible' });
  await ready(page);
  // A Cut starts into the material (the default distance points away from it).
  if (operation === 'cut') { await page.locator('#extrude-distance').fill('-3'); await settled(page); }
  if (operation) { await page.locator('#extrude-operation').selectOption(operation); await settled(page); }
}
// Shell: the command, then the top face.
export async function startShell(page, part) {
  await page.locator('#tool-shell').click();
  const at = (await createProjector(page))(part.top);
  await page.mouse.move(at.x - 3, at.y);
  await page.mouse.click(at.x, at.y);
  await page.waitForFunction(() => JSON.parse(document.querySelector('#status').dataset.shellDraft || 'null')?.faces?.length === 1, null, { timeout: 60000 });
  await settled(page);
}
// A new Box on XY through the real tool (plane row, two clicks), sized in the panel, with `operation`; stays in the edit session.
export async function startBox(page, { at = [60, 0], length = 15, width = 15, height = 20, operation = 'new' } = {}) {
  await page.getByRole('button', { name: 'Create Box', exact: true }).click();
  await originPlane(page, 'XY').click();
  await page.waitForFunction(() => document.querySelector('#status').dataset.tool === 'corner', null, { timeout: 10000 });
  const project = await createProjector(page);
  const a = project([at[0], at[1], 0]), b = project([at[0] + 10, at[1] + 10, 0]);
  await page.mouse.move(a.x, a.y);
  await page.mouse.click(a.x, a.y);
  await page.waitForFunction(() => document.querySelector('#status').dataset.tool === 'size', null, { timeout: 10000 });
  await page.mouse.move(b.x, b.y, { steps: 3 });
  await page.mouse.click(b.x, b.y);
  await page.waitForFunction(() => document.querySelector('#status').dataset.tool === 'edit', null, { timeout: 10000 });
  await page.mouse.move(8, 8);
  await ready(page);
  for (const [id, value] of [['panel-length', length], ['panel-width', width], ['panel-height', height]]) {
    await page.locator(`#${id}`).fill(String(value));
    await ready(page);
  }
  if (operation !== 'new') { await page.locator('#panel-operation').selectOption(operation); await ready(page); }
}

// Where each command's drag handle is on screen and the screen direction its value grows in ({ x, y, dx, dy, alt }).
export function dragHandle(page, which) {
  return page.evaluate((kind) => {
    const unit = (x, y) => { const length = Math.hypot(x, y) || 1; return { dx: x / length, dy: y / length }; };
    if (kind === 'face') {
      const root = document.querySelector('#face-gizmo');
      const push = root?.querySelector('[data-handle="push"]:not([hidden])');
      if (!push) return null;
      const box = root.getBoundingClientRect();
      const line = push.querySelector('.gz-line');
      const [x1, y1, x2, y2] = ['x1', 'y1', 'x2', 'y2'].map((name) => Number(line.getAttribute(name)));
      const [tx, ty] = push.querySelector('.gz-shape').getAttribute('points').split(' ')[0].split(',').map(Number);
      // 60 % along the shaft (the nearest-handle picking takes the arrow there).
      return { x: box.x + x1 + (tx - x1) * 0.6, y: box.y + y1 + (ty - y1) * 0.6, ...unit(tx - x1, ty - y1), alt: false, x2, y2 };
    }
    if (kind === 'profile') {
      const gizmo = document.querySelector('#profile-extrude-gizmo');
      const path = gizmo?.querySelector('.profile-extrude-head');
      if (!path) return null;
      const r = gizmo.getBoundingClientRect(), p = path.getPointAtLength(0), axis = JSON.parse(gizmo.dataset.axis);
      return { x: r.left + p.x - axis.x * 5, y: r.top + p.y - axis.y * 5, dx: axis.x, dy: axis.y, scale: axis.scale, alt: true };
    }
    if (kind === 'shell') {
      const handle = document.querySelector('[data-handle="shell-inside"]');
      if (!handle || handle.closest('[hidden]')) return null;
      const r = handle.getBoundingClientRect();
      return { x: r.x + r.width / 2, y: r.y + r.height / 2, ...unit(1, 0.66), alt: false };
    }
    if (kind === 'box') {
      const handle = document.querySelector('.handle-height');
      if (!handle || handle.hidden) return null;
      const r = handle.getBoundingClientRect();
      // Alt holds the height free of its whole-millimetre snapping, so each move of the proxy screenshot changes the height (a move
      // that leaves it finds its exact preview on screen, with no proxy to take).
      return { x: r.x + r.width / 2, y: r.y + r.height / 2, ...unit(Number(handle.dataset.dragX), Number(handle.dataset.dragY)), alt: true };
    }
    return null;
  }, which);
}
