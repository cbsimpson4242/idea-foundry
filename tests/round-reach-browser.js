import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { armFileChooser } from './file-chooser.js';
import { createProjector } from './projection.js';
import { serializeProject } from '../src/project.js';

// How far a dragged Fillet / Chamfer goes, on a 12 x 12 x 60 bar: OpenCascade's blend builder alone stops one 0.1 mm step short of a
// size that consumes the 12 mm face beside the edge. A chamfer of the top end edge dragged to 15 mm carries on past the 12 mm end
// face (the chamfer plane cuts on: round-sweep.js) and commits as one body of the exact volume; fillets on both long edges of the
// 12 mm side face dragged far past 6 mm hold at exactly 6 mm, the full round across that face, which the status calls the largest
// that fits (the overlap refusal above it is certain for every larger size: round-limit.js), and commit as one body. A fillet of the
// top end edge dragged past the 12 mm top face ends at a sharp edge there, and the panel says so while that size is shown (and not
// below 12 mm, where OpenCascade's own fillet builds it).
const BAR = [{ id: 'f1', type: 'box', operation: 'new', placement: { origin: 'XY' }, u: 0, v: 0, length: 12, width: 12, height: 60 }];
const VOLUME = 12 * 12 * 60;
const EDGES = {
  // The top end edge of the side face x = 12 (between it and the top face z = 60).
  end: { at: (t) => [12, 1 + 10 * t, 60], on: (p) => Math.abs(p[0] - 12) < 1e-4 && Math.abs(p[2] - 60) < 1e-4 },
  // The long edges of the side face x = 12.
  front: { at: (t) => [12, 0, 6 + 48 * t], on: (p) => Math.abs(p[0] - 12) < 1e-4 && Math.abs(p[1]) < 1e-4 },
  back: { at: (t) => [12, 12, 6 + 48 * t], on: (p) => Math.abs(p[0] - 12) < 1e-4 && Math.abs(p[1] - 12) < 1e-4 },
};

export async function reachProject() {
  const directory = await mkdtemp(join(tmpdir(), 'foundry-reach-'));
  const path = join(directory, 'Bar.foundry.json');
  await writeFile(path, serializeProject({ name: 'Bar', features: BAR, metadata: {}, timelinePosition: BAR.length }));
  return { path, count: BAR.length, cleanup: () => rm(directory, { recursive: true, force: true }) };
}

const status = (page) => page.locator('#status');
const features = async (page) => JSON.parse(await status(page).getAttribute('data-features') || '[]');
const until = (page, fn, arg, timeout = 60000) => page.waitForFunction(fn, arg, { timeout });
const settled = (page) => until(page, () => document.querySelector('#status').dataset.state === 'ready');
const accepted = (page, count) => until(page, (expected) => {
  const s = document.querySelector('#status');
  return s.dataset.state === 'ready' && !s.dataset.rounding && JSON.parse(s.dataset.features || '[]').length === expected;
}, count);
const near = (actual, expected, tolerance = 1e-6) => Math.abs(actual - expected) <= tolerance * Math.max(1, Math.abs(expected));
const panel = (page) => page.evaluate(() => ({
  title: document.querySelector('#round-title').textContent,
  a: document.querySelector('#round-size').value,
  status: document.querySelector('#status').textContent,
  note: document.querySelector('#round-remark').hidden ? '' : document.querySelector('#round-remark').textContent,
  error: [document.querySelector('#round-error'), document.querySelector('#dimension-error')].filter((e) => e && !e.hidden && e.textContent.trim()).map((e) => e.textContent).join(' '),
}));
// The handle's disc, the screen direction its size grows in, and what it says.
const grip = (page) => page.evaluate(() => {
  const host = document.querySelector('#round-gizmo');
  const element = host.querySelector('.rg-handle.rg-a');
  if (host.hasAttribute('hidden') || !element || element.hasAttribute('hidden')) return null;
  const disc = element.querySelector('.rg-disc');
  const guide = host.querySelector('.rg-guide.rg-a');
  const box = document.querySelector('#viewport').getBoundingClientRect();
  const [x1, y1, x2, y2] = ['x1', 'y1', 'x2', 'y2'].map((name) => Number(guide.getAttribute(name)));
  const length = Math.hypot(x2 - x1, y2 - y1) || 1;
  return {
    x: box.left + Number(disc.getAttribute('cx')), y: box.top + Number(disc.getAttribute('cy')), dx: (x2 - x1) / length, dy: (y2 - y1) / length,
    held: element.hasAttribute('data-held'), label: host.querySelector('.rg-label.rg-a').textContent, size: Number(element.dataset.size),
  };
});

async function open(page, project) {
  await page.evaluate(() => { delete window.showOpenFilePicker; delete window.showSaveFilePicker; });
  await armFileChooser(page);
  const chooser = page.waitForEvent('filechooser');
  await page.locator('#file-menu-button').click();
  await page.locator('#file-menu').waitFor({ state: 'visible' });
  await page.locator('#file-open').click();
  await (await chooser).setFiles(project.path);
  await accepted(page, project.count);
  await page.locator('#fit').click();
  await settled(page);
  await page.mouse.move(8, 8);
}

// Hover points along the edge until it pre-selects, then click it (with Ctrl: add it to the Fillet's edges).
async function clickEdge(page, edge, armed, modifiers = []) {
  const project = await createProjector(page);
  for (let step = 0; step <= 24; step++) {
    const at = project(edge.at(step / 24));
    await page.mouse.move(at.x + 3, at.y + 3);
    await page.mouse.move(at.x, at.y);
    const hit = await page.evaluate(() => document.querySelector('#viewport').dataset.preselectEdge);
    const points = hit ? hit.split('|').slice(1).map((tuple) => tuple.split(',').map(Number)) : [];
    if (points.length && points.every(edge.on)) {
      for (const key of modifiers) await page.keyboard.down(key);
      await page.mouse.click(at.x, at.y);
      for (const key of modifiers) await page.keyboard.up(key);
      await until(page, (count) => document.querySelector('#status').dataset.roundArmed === count, String(armed), 10000);
      return;
    }
  }
  assert.fail('no visible point of the edge could be picked');
}

// Drag the handle along its line with Ctrl held (whole millimetres) until the panel shows `title` at `size` mm; the button stays down.
async function dragUntil(page, title, size, direction) {
  const handle = await grip(page);
  assert.ok(handle, 'the handle is there to drag');
  await page.mouse.move(handle.x, handle.y);
  await page.mouse.down();
  await page.keyboard.down('Control');
  try {
    for (let along = 1; along <= 900; along++) {
      await page.mouse.move(handle.x + handle.dx * along * direction, handle.y + handle.dy * along * direction);
      const state = await panel(page);
      if (state.title === title && Number(state.a) >= size) return state;
    }
  } finally { await page.keyboard.up('Control'); }
  assert.fail(`the drag never reached a ${title} of ${size} mm`);
}

// Enter commits the round; one body of `volume` (the round's feature has no error), then Undo for the next case.
async function commit(page, project, kind, size, volume) {
  await page.mouse.up();
  await settled(page);
  await page.keyboard.press('Enter');
  await accepted(page, project.count + 1);
  const made = (await features(page)).at(-1);
  assert.deepEqual([made.type, made.kind, made.size, made.size2], ['round', kind, size, undefined]);
  const after = await status(page).evaluate((element) => ({ ...element.dataset }));
  assert.equal(after.bodies, '1', 'one body');
  assert.ok(near(Number(after.volume), volume), `volume ${after.volume}, exactly ${volume}`);
  assert.ok(JSON.parse(after.featureStates).every((feature) => feature.status === 'active' && !feature.error), `no feature failed (${after.featureStates})`);
  await page.keyboard.press('Control+z');
  await accepted(page, project.count);
  await page.mouse.move(8, 8);
}

export async function exerciseRoundReach(page, project) {
  await open(page, project);

  // 1. The top end edge, dragged back past the edge into a chamfer of 15 mm: past the 12 mm end face, the plane cuts on. The exact
  //    preview is one body (no hold, no error), and so is what Enter commits.
  await clickEdge(page, EDGES.end, 1);
  await page.keyboard.press('f');
  await until(page, () => document.querySelector('#status').dataset.rounding === 'true');
  await settled(page);
  await dragUntil(page, 'CHAMFER', 15, -1);
  // Each 0.1 mm step of the drag that crossed 12 mm built; it ends on 15 mm (Ctrl), the exact preview of that size on screen.
  await until(page, () => {
    const s = document.querySelector('#status');
    const d = JSON.parse(s.dataset.roundDraft || 'null');
    return s.dataset.state === 'ready' && d?.kind === 'chamfer' && d.size >= 15 && Number(s.dataset.previewBodies) === 1;
  });
  let state = await panel(page);
  assert.equal(state.error, '', 'no error');
  assert.doesNotMatch(state.status, /largest/, `not held (${state.status})`);
  const chamfer = Number(state.a);
  assert.ok(chamfer >= 15 && chamfer < 20 && Number.isInteger(chamfer), `a whole-millimetre chamfer past 12 mm (${chamfer})`);
  // The chamfer removes the corner triangle with legs d, less the part past the end face's far edge, along the 12 mm edge.
  await commit(page, project, 'chamfer', chamfer, VOLUME - 12 * (12 * chamfer - 72));

  // 2. Both long edges of the 12 mm side face, dragged far out: the fillets meet in a full round at 6 mm and the drag holds there,
  //    "the largest that fits"; Enter commits one body with the face gone.
  await clickEdge(page, EDGES.front, 1);
  await clickEdge(page, EDGES.back, 2, ['Control']);
  await page.keyboard.press('f');
  await until(page, () => document.querySelector('#status').dataset.rounding === 'true');
  await settled(page);
  await dragUntil(page, 'FILLET', 1, 1);
  const handle = await grip(page);
  for (let along = 1; along <= 400; along++) await page.mouse.move(handle.x + handle.dx * along, handle.y + handle.dy * along);
  await until(page, () => {
    const s = document.querySelector('#status');
    return s.dataset.state === 'ready' && /largest that fits/.test(s.textContent) && !/searching|found/.test(s.textContent);
  }, undefined, 120000);
  state = await panel(page);
  assert.deepEqual([state.title, state.a, state.error], ['FILLET', '6', ''], JSON.stringify(state));
  const held = await grip(page);
  assert.ok(held.held && /largest that fits/.test(held.label) && held.size === 6, `the handle is held at the full round (${JSON.stringify(held)})`);
  await commit(page, project, 'fillet', 6, VOLUME - 2 * (1 - Math.PI / 4) * 36 * 60);

  // 3. The top end edge again, as a fillet: at 5 mm OpenCascade builds it and nothing is said; dragged past the 12 mm top face, the
  //    arc stays tangent to the side face and ends at a sharp edge where it leaves the top, and the panel's note says so. Esc.
  await clickEdge(page, EDGES.end, 1);
  await page.keyboard.press('f');
  await until(page, () => document.querySelector('#status').dataset.rounding === 'true');
  await settled(page);
  const shownFillet = (size) => until(page, (wanted) => {
    const s = document.querySelector('#status');
    const d = JSON.parse(s.dataset.roundDraft || 'null');
    return s.dataset.state === 'ready' && d?.kind === 'fillet' && d.size >= wanted && Number(s.dataset.previewBodies) === 1;
  }, size);
  await dragUntil(page, 'FILLET', 5, 1);
  await page.mouse.up();
  await shownFillet(5);
  state = await panel(page);
  assert.deepEqual([state.error, state.note], ['', ''], `5 mm: no note (${JSON.stringify(state)})`);
  await dragUntil(page, 'FILLET', 14, 1);
  await page.mouse.up();
  await shownFillet(14);
  await until(page, () => !document.querySelector('#round-remark').hidden);
  state = await panel(page);
  assert.equal(state.error, '');
  assert.match(state.note, /ends in a sharp edge/, JSON.stringify(state));
  await page.keyboard.press('Escape');
  await accepted(page, project.count);
}
