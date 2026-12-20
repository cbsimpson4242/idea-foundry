import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { armFileChooser } from './file-chooser.js';
import { createProjector } from './projection.js';
import { serializeProject } from '../src/project.js';

// Two different radii (Radius A and Radius B) on a fresh Fillet, with the real mouse and keyboard, on a straight outside edge, a
// straight inside edge and a circular inside edge where a plate meets a cylinder. A fresh session (an edge click, then F at the
// 1 mm start) must take two sizes exactly as one that went Fillet -> Chamfer -> Fillet does:
//   - Radius B typed in the panel first keeps A (it used to drag A along, so the sizes stayed equal; typing A then dragged B
//     along again and an equal 84 mm round on the plate was refused: "The radius is too large for this edge: ...");
//   - in the canvas size box, Tab from A goes to a B box on its own handle (it used to stay on A: B could not be reached);
//   - the B handle, once shown, drags B alone;
//   - OK saves the two-size fillet (a dragged size once the drag has settled; a typed size even when OK follows in the same task);
//     a size that cannot fit says which one and the largest that fits, and stays editable.
// Read-only hooks: `#status[data-round-draft]`, `[data-features]`, `[data-preview-volume]`, `[data-preview-feature]`, `#viewport[data-preselect-edge]`,
// `#round-gizmo .rg-handle`, `.gizmo-field[data-key]`.
const MODELS = {
  // 60 x 40 x 50 box: the top edge on the x = 60 side (A along the top, B down the side wall).
  box: {
    features: [{ id: 'f1', type: 'box', operation: 'new', placement: { origin: 'XY' }, u: 0, v: 0, length: 60, width: 40, height: 50 }],
    at: (t) => [60, 4 + 32 * t, 50], on: (p) => Math.abs(p[0] - 60) < 1e-4 && Math.abs(p[2] - 50) < 1e-4,
  },
  // L block: a 40 x 30 x 20 block with a 40 x 10 x 40 step at its back; the inside edge where the floor (A) meets the step's wall (B).
  inside: {
    features: [
      { id: 'f1', type: 'box', operation: 'new', placement: { origin: 'XY' }, u: 0, v: 0, length: 40, width: 30, height: 20 },
      { id: 'f2', type: 'box', operation: 'join', placement: { origin: 'XY' }, u: 0, v: 20, length: 40, width: 10, height: 40 },
    ],
    at: (t) => [4 + 32 * t, 20, 20], on: (p) => Math.abs(p[1] - 20) < 1e-4 && Math.abs(p[2] - 20) < 1e-4,
  },
  // A 300 mm cylinder 60 mm tall standing on a 500 mm plate: the circular inside edge (A along the plate, B up the cylinder). An
  // equal 84 mm round does not fit the 60 mm wall; 84 mm along the plate by 45 mm up the wall does.
  ring: {
    features: [
      { id: 'f1', type: 'box', operation: 'new', placement: { origin: 'XY' }, u: -250, v: -250, length: 500, width: 500, height: 20 },
      { id: 'f2', type: 'cylinder', operation: 'join', placement: { origin: 'XY' }, u: 0, v: 0, diameter: 300, height: 60, lift: 20 },
    ],
    at: (t) => [150 * Math.cos(-0.3 - 1.2 * t), 150 * Math.sin(-0.3 - 1.2 * t), 20], on: (p) => Math.abs(p[2] - 20) < 1e-4 && Math.abs(Math.hypot(p[0], p[1]) - 150) < 1e-3,
  },
  stem: {
    features: [
      { id: 'f1', type: 'cylinder', operation: 'new', placement: { origin: 'XY' }, u: 0, v: 0, diameter: 220, height: 15 },
      { id: 'f2', type: 'cylinder', operation: 'join', placement: { origin: 'XY' }, u: 0, v: 0, diameter: 45, height: 40, lift: 15 },
    ],
    at: (t) => [22.5 * Math.cos(-0.3 - 1.2 * t), 22.5 * Math.sin(-0.3 - 1.2 * t), 15],
    on: (p) => Math.abs(p[2] - 15) < 1e-4 && Math.abs(Math.hypot(p[0], p[1]) - 22.5) < 1e-3,
  },
};

export async function twoRadiusProjects() {
  const directory = await mkdtemp(join(tmpdir(), 'foundry-two-radius-'));
  const projects = {};
  for (const [name, model] of Object.entries(MODELS)) {
    const path = join(directory, `${name}.foundry.json`);
    await writeFile(path, serializeProject({ name, features: model.features, metadata: {}, timelinePosition: model.features.length }));
    projects[name] = { ...model, path, count: model.features.length };
  }
  return { projects, cleanup: () => rm(directory, { recursive: true, force: true }) };
}

const status = (page) => page.locator('#status');
const features = async (page) => JSON.parse(await status(page).getAttribute('data-features') || '[]');
const until = (page, fn, arg, timeout = 60000) => page.waitForFunction(fn, arg, { timeout });
const settled = (page) => until(page, () => document.querySelector('#status').dataset.state === 'ready');
const accepted = (page, count) => until(page, (expected) => {
  const s = document.querySelector('#status');
  return s.dataset.state === 'ready' && !s.dataset.rounding && JSON.parse(s.dataset.features || '[]').length === expected;
}, count);
// The open Fillet's draft has these sizes and its exact preview of them is on screen (no error).
const previewOf = (page, size, size2) => until(page, ([a, b]) => {
  const s = document.querySelector('#status');
  const d = s.dataset.roundDraft && JSON.parse(s.dataset.roundDraft);
  const error = [...document.querySelectorAll('#round-error')].some((e) => !e.hidden && e.textContent.trim());
  return s.dataset.state === 'ready' && d && d.kind === 'fillet' && d.size === a && d.size2 === b && Number(s.dataset.previewVolume) > 0 && !error;
}, [size, size2]);
const handles = (page) => page.evaluate(() => [...document.querySelectorAll('#round-gizmo .rg-handle')].filter((h) => !h.hasAttribute('hidden') && !document.querySelector('#round-gizmo').hasAttribute('hidden')).map((h) => (h.classList.contains('rg-b') ? 'b' : 'a')).sort().join());
const errorText = (page) => page.evaluate(() => [...document.querySelectorAll('#round-error')].filter((e) => !e.hidden).map((e) => e.textContent).join(' '));
const pill = (page) => page.evaluate(() => {
  const root = document.querySelector('.gizmo-field');
  return root && !root.hidden ? { key: root.dataset.key, focused: Boolean(document.activeElement?.closest('.gizmo-field')), value: root.querySelector('input')?.value } : null;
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

// Hover points along the model's edge until that edge pre-selects, then click it: Auto Fillet arms a Fillet of it.
async function clickEdge(page, model) {
  const project = await createProjector(page);
  for (let step = 0; step <= 24; step++) {
    const at = project(model.at(step / 24));
    await page.mouse.move(at.x + 3, at.y + 3);
    await page.mouse.move(at.x, at.y);
    const hit = await page.evaluate(() => document.querySelector('#viewport').dataset.preselectEdge);
    const points = hit ? hit.split('|').slice(1).map((tuple) => tuple.split(',').map(Number)) : [];
    if (points.length && points.every(model.on)) {
      await page.mouse.click(at.x, at.y);
      await until(page, () => document.querySelector('#status').dataset.roundArmed === '1', undefined, 10000);
      return;
    }
  }
  assert.fail('no visible point of the edge could be picked');
}
// Type into a panel field as a person does: click it, select what is there, type the characters one by one.
async function typeField(page, label, text) {
  await page.getByLabel(label, { exact: true }).click({ clickCount: 3 });
  await page.keyboard.type(text, { delay: 20 });
}
// Commit with Enter, check the saved round, then undo it (one step) so the next case starts from the same model.
async function commitTwoSizes(page, project, size, size2) {
  await page.keyboard.press('Enter');
  await accepted(page, project.count + 1);
  const made = (await features(page)).at(-1);
  assert.deepEqual([made.type, made.kind, made.size, made.size2], ['round', 'fillet', size, size2], 'OK saves the two-size fillet');
  await page.keyboard.press('Control+z');
  await accepted(page, project.count);
  await page.mouse.move(8, 8);
}
// The handle's disc and the screen direction its size grows in.
const grip = (page, id) => page.evaluate((which) => {
  const host = document.querySelector('#round-gizmo');
  const element = host.querySelector(`.rg-handle.rg-${which}`);
  if (host.hasAttribute('hidden') || !element || element.hasAttribute('hidden')) return null;
  const disc = element.querySelector('.rg-disc');
  const guide = host.querySelector(`.rg-guide.rg-${which}`);
  const box = document.querySelector('#viewport').getBoundingClientRect();
  const [x1, y1, x2, y2] = ['x1', 'y1', 'x2', 'y2'].map((name) => Number(guide.getAttribute(name)));
  const length = Math.hypot(x2 - x1, y2 - y1) || 1;
  return { x: box.left + Number(disc.getAttribute('cx')), y: box.top + Number(disc.getAttribute('cy')), dx: (x2 - x1) / length, dy: (y2 - y1) / length };
}, id);

async function exerciseModel(page, name, project, { a, b }) {
  await open(page, project);

  // 1. Edge click, F (the 1 mm start), then Radius B typed in the panel first: A keeps its size, A and B handles show, and the
  //    two-size preview is on screen at once. Radius A typed afterwards leaves B alone.
  await clickEdge(page, project);
  await page.keyboard.press('f');
  await until(page, () => document.querySelector('#status').dataset.rounding === 'true');
  await previewOf(page, 1, undefined);
  await typeField(page, 'Radius B', String(b));
  await previewOf(page, 1, b);
  assert.equal(await handles(page), 'a,b', `${name}: B on its own brings handles A and B`);
  await typeField(page, 'Radius A', String(a));
  await previewOf(page, a, b);
  assert.equal(await page.getByLabel('Radius B', { exact: true }).inputValue(), String(b), `${name}: A typed after B leaves B`);
  await commitTwoSizes(page, project, a, b);

  // 2. Edge click, F, and the canvas size box: it opens at A; Tab goes to a B box on B's own handle (A and B show although the
  //    sizes are still equal); what is typed there is B alone; Enter saves.
  await clickEdge(page, project);
  await page.keyboard.press('f');
  await previewOf(page, 1, undefined);
  await until(page, () => document.activeElement?.closest('.gizmo-field') && document.querySelector('.gizmo-field').dataset.key === 'a', undefined, 10000);
  await page.keyboard.press('Control+a');
  await page.keyboard.type(String(a), { delay: 20 });
  // A alone while B follows it: one size (on the ring an equal 84 mm round does not fit, which is what the user saw).
  await until(page, (size) => JSON.parse(document.querySelector('#status').dataset.roundDraft || 'null')?.size === size && ['ready', 'error'].includes(document.querySelector('#status').dataset.state), a);
  await page.keyboard.press('Tab');
  await until(page, () => document.querySelector('.gizmo-field')?.dataset.key === 'b' && document.activeElement?.closest('.gizmo-field'), undefined, 10000);
  assert.equal(await handles(page), 'a,b', `${name}: Tab to B shows A and B`);
  await page.keyboard.press('Control+a');
  await page.keyboard.type(String(b), { delay: 20 });
  await previewOf(page, a, b);
  assert.deepEqual(await pill(page), { key: 'b', focused: true, value: String(b) });
  await commitTwoSizes(page, project, a, b);

  // 3. Edge click, F, Tab twice (A, then B) and drag the B handle: B alone changes, A stays at the start; Enter saves.
  await clickEdge(page, project);
  await page.keyboard.press('f');
  await previewOf(page, 1, undefined);
  await until(page, () => document.querySelector('.gizmo-field')?.dataset.key === 'a' && document.activeElement?.closest('.gizmo-field'), undefined, 10000);
  await page.keyboard.press('Tab');
  await until(page, () => document.querySelector('.gizmo-field')?.dataset.key === 'b', undefined, 10000);
  const handle = await grip(page, 'b');
  assert.ok(handle, `${name}: the B handle is there to drag`);
  await page.mouse.move(handle.x, handle.y);
  await page.mouse.down();
  for (let step = 1; step <= 40; step++) await page.mouse.move(handle.x + handle.dx * step, handle.y + handle.dy * step);
  await page.mouse.up();
  // Once the drag has settled, the draft, the exact preview on screen, the panel's fields, the canvas size box and the status line
  // all show the same sizes, and OK saves them. A dragged size the kernel refuses is held at the largest size that fits, searched for
  // with quiet exact builds of other sizes (no error shown), so they agree only when the search has ended (on the ring a B dragged
  // past the 60 mm wall settles at 60 mm). A refused quiet build used to put the draft back to a size the drag asked for while the
  // kernel was busy, never shown, and left it there: the draft stayed at the dragged size while everything else showed the held one
  // (editor.test.js: a refused quiet preview leaves the draft at the preview on screen).
  // The sizes everything shows and whether they agree (`{ ...sizes, agree }`); `agreedOnly`: those sizes only when they agree.
  const readSizes = (agreedOnly) => {
    const s = document.querySelector('#status');
    const d = JSON.parse(s.dataset.roundDraft || 'null');
    const shown = JSON.parse(s.dataset.previewFeature || 'null');
    const box = document.querySelector('.gizmo-field');
    const now = { state: s.dataset.state, draft: [d?.size, d?.size2], shown: [shown?.size, shown?.size2], fields: [document.querySelector('#round-size').value, document.querySelector('#round-size2').value],
      box: box && !box.hidden ? { key: box.dataset.key, value: box.querySelector('input')?.value } : null, text: s.textContent };
    const [a, b] = now.fields.map(Number);
    now.agree = now.state === 'ready' && a === 1 && b > 1 && [now.draft, now.shown].every(([x, y]) => x === a && y === b)
      && (!now.box || now.box.value === (now.box.key === 'b' ? now.fields[1] : now.fields[0])) && now.text.includes(`1 × ${now.fields[1]} mm`);
    return agreedOnly ? now.agree && now : now;
  };
  const settledSizes = await until(page, readSizes, true)
    .then((handle) => handle.jsonValue(), async (error) => {
      throw new Error(`${name}: the sizes never agreed after the drag: ${JSON.stringify(await page.evaluate(readSizes, false))} (${error.message})`);
    });
  const dragged = settledSizes.fields.map(Number);
  await commitTwoSizes(page, project, 1, dragged[1]);
}

export async function exerciseRim(page, project) {
  await open(page, project);
  await clickEdge(page, project);
  await page.keyboard.press('f');
  await previewOf(page, 1, undefined);
  const link = page.getByRole('button', { name: 'Link fillet radii' });
  assert.equal(await link.getAttribute('aria-pressed'), 'true');
  await link.click();
  assert.equal(await handles(page), 'a,b');
  await page.locator('#round-size').fill('12');
  await previewOf(page, 12, 1);
  await link.click();
  await previewOf(page, 12, undefined);
  assert.equal(await handles(page), 'a');
  await page.locator('#round-size2').fill('15');
  await previewOf(page, 15, undefined);
  await link.click();
  await page.locator('#round-size2').fill('40');
  await page.locator('#round-size').fill('87.5');
  await previewOf(page, 87.5, 40);
  const volume = Number(await status(page).getAttribute('data-preview-volume'));
  const handle = await grip(page, 'a');
  await page.mouse.move(handle.x, handle.y);
  await page.mouse.down();
  for (const step of [4, 10, 16]) await page.mouse.move(handle.x + handle.dx * step, handle.y + handle.dy * step);
  await page.mouse.up();
  await settled(page);
  const dragged = Number(await page.locator('#round-size').inputValue());
  assert.ok(dragged > 87.5, 'the handle continues beyond the rim');
  await previewOf(page, dragged, 40);
  await page.locator('#round-size').fill('120');
  await previewOf(page, 120, 40);
  assert.ok(Number(await status(page).getAttribute('data-preview-volume')) > volume);
  assert.match(await page.locator('#round-remark').innerText(), /Rim held/);
  assert.equal(await link.getAttribute('aria-pressed'), 'false');
  await commitTwoSizes(page, project, 120, 40);
}

export async function exerciseRoundTwoRadius(page, { projects }) {
  await exerciseRim(page, projects.stem);
  await exerciseModel(page, 'outside edge', projects.box, { a: 6, b: 3 });
  await exerciseModel(page, 'inside edge', projects.inside, { a: 6, b: 3 });
  await exerciseModel(page, 'circular edge', projects.ring, { a: 84, b: 45 });

  // A size that cannot fit says which one, and the largest that fits; the session stays open and editable. The L block's wall
  // above the floor is 20 mm high.
  await open(page, projects.inside);
  await clickEdge(page, projects.inside);
  await page.keyboard.press('f');
  await previewOf(page, 1, undefined);
  await typeField(page, 'Radius A', '2');
  await previewOf(page, 2, undefined);
  await typeField(page, 'Radius B', '25');
  await until(page, () => document.querySelector('#status').dataset.state === 'error' && /Radius B \(25 mm\) is too large/.test(document.querySelector('#round-error').textContent), undefined, 30000);
  assert.equal(await errorText(page), 'Radius B (25 mm) is too large for this edge: the fillet would run past the face beside it. Radius B fits up to 20 mm there.');
  assert.equal(await status(page).getAttribute('data-rounding'), 'true', 'the session stays open');
  await typeField(page, 'Radius B', '20');
  await previewOf(page, 2, 20);
  await commitTwoSizes(page, projects.inside, 2, 20);

  // A size typed and OK pressed in the same task, before any preview of it: OK saves the typed size (the field's input is taken
  // when it is typed; OK evaluates the sizes in the fields).
  await clickEdge(page, projects.inside);
  await page.keyboard.press('f');
  await previewOf(page, 1, undefined);
  await page.evaluate(() => {
    const field = document.querySelector('#round-size2');
    field.value = '7';
    field.dispatchEvent(new Event('input', { bubbles: true }));
    document.querySelector('#round-ok').click();
  });
  await commitTwoSizes(page, projects.inside, 1, 7);
}
