// Browser helpers shared by the instant-preview benchmark and browser test: open a project file, pick one exact edge with the
// real pointer, start Fillet or Chamfer on it, and time one typed size from the input event to the exact preview on screen.
import { armFileChooser } from './file-chooser.js';
import { createProjector } from './projection.js';

export const statusData = (page, name) => page.locator('#status').getAttribute(`data-${name}`);

export async function openProject(page, path, count) {
  // Headless Chromium has the File System Access pickers; take them away so File > Open uses the plain file chooser.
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

// Hover points of the edge (and just beside them) until the edge itself pre-selects, then click it.
export async function pickEdge(page, edge, aim) {
  const project = await createProjector(page);
  const lerp = (t) => edge.a.map((value, axis) => value + (edge.b[axis] - value) * t);
  const targets = [aim, edge.m, lerp(0.3), lerp(0.7)];
  for (const point of targets) {
    const at = project(point);
    for (const [dx, dy] of [[0, 0], [0, 1], [1, 0], [0, -1], [-1, 0], [0, 2], [2, 0], [0, -2], [-2, 0]]) {
      await page.mouse.move(at.x + dx + 6, at.y + dy + 6);
      await page.mouse.move(at.x + dx, at.y + dy);
      const hit = await page.evaluate(() => document.querySelector('#viewport').dataset.preselectEdge);
      if (hit === edge.key) {
        await page.mouse.click(at.x + dx, at.y + dy);
        await page.waitForFunction((key) => JSON.parse(document.querySelector('#viewport').dataset.edges || '[]').some((item) => item === key || item?.key === key), edge.key, { timeout: 5000 }).catch(() => {});
        return;
      }
    }
  }
  throw new Error(`the edge ${edge.key} could not be picked`);
}

export async function startRound(page, kind) {
  await page.locator(kind === 'chamfer' ? '#tool-chamfer' : '#tool-round').click();
  await page.waitForFunction(() => document.querySelector('#status').dataset.rounding === 'true', null, { timeout: 10000 });
}

// Types `value` into the panel field `selector` as one input event and times, in the page: the synchronous handler (input event
// to the end of its render), the first frame after it, the exact preview on screen (#status leaves `working`) and the frame
// after that; plus the kernel's own account (kernel.js timing, with `?timing` in the page address) and the viewport's.
export function typeTimed(page, selector, value) {
  return page.evaluate(async ([where, text]) => {
    const status = document.querySelector('#status');
    const canvas = document.querySelector('canvas');
    const before = (globalThis.__kernelTimings ?? []).length;
    const input = document.querySelector(where);
    const frame = () => new Promise((resolve) => requestAnimationFrame(() => resolve(performance.now())));
    const t0 = performance.now();
    let settled = null;
    const observer = new MutationObserver(() => { if (settled === null && status.dataset.state !== 'working') settled = performance.now(); });
    observer.observe(status, { attributes: true, attributeFilter: ['data-state'] });
    input.value = text;
    input.dispatchEvent(new Event('input', { bubbles: true }));
    const handler = performance.now() - t0;
    const instant = canvas.dataset.instantPreview || '';
    const firstFrame = (await frame()) - t0;
    const deadline = performance.now() + 120000;
    while (settled === null && status.dataset.state === 'working' && performance.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 2));
    if (settled === null) settled = performance.now();
    observer.disconnect();
    const exactFrame = (await frame()) - t0;
    const kernel = (globalThis.__kernelTimings ?? []).slice(before).at(-1) ?? null;
    return { value: text, handler, instant, firstFrame, exact: settled - t0, exactFrame, kernel, setMesh: JSON.parse(canvas.dataset.setMeshMs || 'null'), state: status.dataset.state, text: status.textContent };
  }, [selector, value]);
}

// The two handles of the round gizmo: where each is and the screen direction its size grows in.
export function roundHandle(page, id) {
  return page.evaluate((which) => {
    const host = document.querySelector('#round-gizmo');
    if (host.hasAttribute('hidden')) return null;
    const element = host.querySelector(`.rg-handle.rg-${which}`);
    if (!element || element.hasAttribute('hidden')) return null;
    const disc = element.querySelector('.rg-disc');
    const guide = host.querySelector(`.rg-guide.rg-${which}`);
    const box = document.querySelector('#viewport').getBoundingClientRect();
    const [x1, y1, x2, y2] = ['x1', 'y1', 'x2', 'y2'].map((name) => Number(guide.getAttribute(name)));
    const length = Math.hypot(x2 - x1, y2 - y1) || 1;
    return { x: box.left + Number(disc.getAttribute('cx')), y: box.top + Number(disc.getAttribute('cy')), dx: (x2 - x1) / length, dy: (y2 - y1) / length };
  }, id);
}

// The exact-build pacer's rule during a drag (src/instant-preview.js createExactPacer): a kernel build is asked for only after the
// pointer has rested, at least DRAG_SETTLE_MS (src/drag-frames.js) without a pointer event. Judged from what the page saw, on any machine
// speed: `events` are the times the page handled the drag's pointer events (the press included), `builds` the times kernel builds
// were asked for (kernel-client.js `?timing` log), both since the press. Each rest (a stretch of `settleMs` after an event with no
// event in it) accounts for one build asked for once it began and after the build before; a build per pointer event has none.
// Returns the builds no rest accounts for (empty when the drag was paced).
export const DRAG_SETTLE_MS = 200;
export function unrestedBuilds({ events, builds, from, settleMs = DRAG_SETTLE_MS }) {
  const times = [...events].sort((a, b) => a - b);
  const rests = times.map((t, i) => [t + settleMs, times[i + 1] ?? Infinity]).filter(([start, end]) => start < end);
  const unrested = [];
  let previous = from, next = 0;
  for (const at of builds.filter((t) => t >= from).sort((a, b) => a - b)) {
    while (next < rests.length && rests[next][1] <= previous) next++;
    if (next < rests.length && rests[next][0] <= at) next++;
    else unrested.push({ at, previous, lastEvent: times.filter((t) => t <= at).at(-1) ?? null });
    previous = at;
  }
  return unrested;
}
