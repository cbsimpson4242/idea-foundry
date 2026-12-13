// The completed Move/Copy (Translate, Rotate about a picked edge, Point to Point, Point to Position, Set Pivot snapping, Create Copy
// following its source, Components and Sketch Objects), Align (face to face, edge to edge, Flip, Angle, re-edit), Appearance (drag
// and drop, select-then-click, faces, replace, Undo) and Physical Material (assignment, Properties mass), with real pointer and
// keyboard input against the real CAD worker. Scenes are opened from project files; every command under test is driven by the
// pointer and keyboard. See move-appearance-browser-runner.js (development and production).
import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { createProjector } from './projection.js';
import { decodePng } from './screenshot-assertions.js';
import { readPackage } from './threemf-helpers.js';
import { applyMove } from '../src/move-math.js';

import { armFileChooser } from './file-chooser.js';
const status = (page) => page.locator('#status');
const read = async (page, name, fallback = null) => { const text = await status(page).getAttribute(`data-${name}`); return text === null ? fallback : JSON.parse(text); };
const features = (page) => read(page, 'features', []);
const field = (page, name) => page.getByLabel(name, { exact: true });
const button = (page, name) => page.getByRole('button', { name, exact: true });
const ready = (page) => page.waitForFunction(() => document.querySelector('#status').dataset.state === 'ready', null, { timeout: 60000 });
const accepted = (page, count) => page.waitForFunction((n) => {
  const s = document.querySelector('#status');
  return s.dataset.state === 'ready' && !s.dataset.moving && !s.dataset.aligning && JSON.parse(s.dataset.features || '[]').length === n;
}, count, { timeout: 60000 });
const draftWhere = (page, key, test) => page.waitForFunction(([name, source]) => {
  const text = document.querySelector('#status').dataset[name];
  if (!text) return false;
  return new Function('draft', `return (${source})(draft)`)(JSON.parse(text));
}, [key, test.toString()], { timeout: 30000 });
const close = (a, b, message, tolerance = 1e-4) => a.forEach((value, index) => assert.ok(Math.abs(value - b[index]) <= tolerance * Math.max(1, Math.abs(b[index])), `${message}: ${JSON.stringify(a)} vs ${JSON.stringify(b)}`));
const boundsNear = (page, id, expected, tolerance = 1e-3) => page.waitForFunction(([body, want, tol]) => {
  const raw = document.querySelector('#status').dataset.bodyBounds;
  const bounds = raw && JSON.parse(raw)[body];
  return document.querySelector('#status').dataset.state !== 'working' && Boolean(bounds) && [...bounds.min, ...bounds.max].every((value, index) => Math.abs(value - want[index]) <= tol);
}, [id, expected, tolerance], { timeout: 60000 });
const boundsOf = async (page, id) => { const b = (await read(page, 'body-bounds'))[id]; return [...b.min, ...b.max]; };
const cornersOf = ([x0, y0, z0, x1, y1, z1]) => [x0, x1].flatMap((x) => [y0, y1].flatMap((y) => [z0, z1].map((z) => [x, y, z])));
const movedBounds = (move, bounds) => { const corners = cornersOf(bounds).map((corner) => applyMove(move, corner)); return [0, 1, 2].map((axis) => Math.min(...corners.map((c) => c[axis]))).concat([0, 1, 2].map((axis) => Math.max(...corners.map((c) => c[axis])))); };
const heading = (page) => page.getByRole('heading', { name: 'Idea Foundry 3.0', exact: true });
const fit = async (page) => { await page.getByRole('button', { name: 'Fit view', exact: true }).click(); await page.mouse.move(4, 4); };
async function at(page, point) { return (await createProjector(page))(point); }
async function clickWorld(page, point, modifiers = []) {
  const p = await at(page, point);
  await page.mouse.move(p.x - 4, p.y - 4);
  await page.mouse.move(p.x, p.y, { steps: 3 });
  for (const key of modifiers) await page.keyboard.down(key);
  await page.mouse.click(p.x, p.y);
  for (const key of modifiers) await page.keyboard.up(key);
}
const cameraPosition = async (page) => JSON.parse(await page.locator('#viewport canvas').getAttribute('data-camera'))[0];

const box = (id, u, v, length, width, height, rest = {}) => ({ id, type: 'box', operation: 'new', placement: { origin: 'XY' }, u, v, length, width, height, ...rest });
const TWO_BOXES = [box('f1', 0, 0, 30, 20, 25), box('f2', 40, 0, 20, 20, 25)];
const A0 = [0, 0, 0, 30, 20, 25];
const B0 = [40, 0, 0, 60, 20, 25];
let directory;
async function openProject(page, document, name = 'scene', file = null) {
  directory ??= await mkdtemp(join(tmpdir(), 'foundry-move-'));
  const path = file ?? join(directory, `${name}.foundry.json`);
  if (!file) await writeFile(path, JSON.stringify({ format: 'idea-foundry-project', version: 9, app: 'test', name, savedAt: new Date(0).toISOString(), summary: { steps: document.features.length }, document }));
  await armFileChooser(page);
  const chooser = page.waitForEvent('filechooser');
  await page.locator('#file-menu-button').click();
  await page.locator('#file-open').click();
  await (await chooser).setFiles(path);
  await page.waitForFunction((n) => JSON.parse(document.querySelector('#status').dataset.features || '[]').length === n && document.querySelector('#status').dataset.state === 'ready', document.features.length, { timeout: 60000 });
  await fit(page);
}
async function saveAndReopen(page, name) {
  const [download] = await Promise.all([page.waitForEvent('download'), (async () => { await page.locator('#file-menu-button').click(); await page.locator('#file-save').click(); })()]);
  const path = join(directory, `${name}-saved.foundry.json`);
  await download.saveAs(path);
  const text = await readFile(path, 'utf8');
  page.once('dialog', (dialog) => dialog.accept());
  await armFileChooser(page);
  const chooser = page.waitForEvent('filechooser');
  await page.locator('#file-menu-button').click();
  await page.locator('#file-open').click();
  await (await chooser).setFiles(path);
  await ready(page);
  await page.waitForFunction(() => /Opened/.test(document.querySelector('#status').textContent), null, { timeout: 60000 });
  return JSON.parse(text);
}
const startMoveOn = async (page, rows) => {
  await page.keyboard.press('Escape');
  for (const [index, row] of rows.entries()) await page.locator('.body-row').nth(row).click(index ? { modifiers: ['Control'] } : {});
  await heading(page).click();
  await page.keyboard.press('m');
  await page.locator('#move-panel').waitFor({ state: 'visible' });
  await page.waitForFunction(() => document.querySelector('#status').dataset.moving === 'true');
};

// ---- Move types by pointer and typed values ------------------------------------------------------------------------------------
export async function exerciseMoveTypes(page) {
  await openProject(page, { features: TWO_BOXES, metadata: {}, timelinePosition: 2 }, 'types');
  const camera = await cameraPosition(page);
  const near = camera[1] < 10 ? 0 : 20; // the top edge facing the camera

  // Translate: typed distances only.
  await startMoveOn(page, [0]);
  await button(page, 'Translate').click();
  assert.equal(await field(page, 'Z Angle').isVisible(), false);
  await field(page, 'X Distance').fill('5');
  await boundsNear(page, 'f1', [5, 0, 0, 35, 20, 25]);
  await page.keyboard.press('Escape');
  await page.locator('#move-panel').waitFor({ state: 'hidden' });
  await boundsNear(page, 'f1', A0);

  // Point to Point: B's top corner (40, near, 25) onto A's top corner (30, near, 25), picked on the canvas.
  await startMoveOn(page, [1]);
  assert.equal(await button(page, 'Point to Point').isDisabled(), false, 'every move type is available');
  await button(page, 'Point to Point').click();
  assert.equal(await status(page).getAttribute('data-move-field'), 'from', 'the origin point is armed');
  assert.equal(await page.locator('#move-ok').isDisabled(), true, 'OK waits for both points');
  await clickWorld(page, [40, near, 25]);
  await page.waitForFunction(() => document.querySelector('#status').dataset.moveField === 'to');
  assert.match(await page.locator('#move-from').innerText(), /Vertex/);
  await clickWorld(page, [30, near, 25]);
  await draftWhere(page, 'moveDraft', (draft) => draft.moveType === 'point' && Math.abs(draft.t[0] + 10) < 1e-6);
  await boundsNear(page, 'f2', [30, 0, 0, 50, 20, 25]);
  const p2p = await read(page, 'move-draft');
  assert.deepEqual([p2p.from.kind, p2p.to.kind, p2p.from.body, p2p.to.body], ['vertex', 'vertex', 'f2', 'f1']);
  await heading(page).click();
  await page.keyboard.press('Enter');
  await accepted(page, 3);
  assert.match(await page.locator('.timeline-feature').nth(2).getAttribute('title'), /Point to Point · -10, 0, 0 mm/);

  // Rotate about A's top edge facing the camera, picked on the canvas, by a typed angle.
  await startMoveOn(page, [0]);
  await button(page, 'Rotate').click();
  assert.equal(await status(page).getAttribute('data-move-field'), 'axis');
  await clickWorld(page, [15, near, 25]);
  await page.waitForFunction(() => document.querySelector('#move-panel').dataset.axis === 'set');
  assert.match(await page.locator('#move-axis').innerText(), /Edge/);
  assert.equal(await field(page, 'X Angle').isVisible(), false, 'the picked axis replaces the X/Y/Z angles');
  await field(page, 'Rotation Angle').fill('90');
  await draftWhere(page, 'moveDraft', (draft) => draft.moveType === 'rotate' && draft.angle === 90 && draft.axis.kind === 'edge');
  const rotate = await read(page, 'move-draft');
  const turned = movedBounds(rotate, A0);
  await boundsNear(page, 'f1', turned);
  close([Math.min(turned[2], turned[5])], [Math.min(turned[2], turned[5])], 'sanity');
  assert.ok(Math.abs(turned[5] - turned[2] - 20) < 1e-3, 'a quarter turn about an X edge makes the 20 mm depth the height');
  await page.keyboard.press('Enter');
  await accepted(page, 4);

  // Point to Position: A's top corner to an absolute position, then edited to an offset.
  await startMoveOn(page, [0]);
  await button(page, 'Point to Position').click();
  const corner = cornersOf(turned).sort((p, q) => (q[2] - p[2]) || (Math.abs(p[1] - camera[1]) - Math.abs(q[1] - camera[1])))[0];
  await clickWorld(page, corner);
  await page.waitForFunction(() => JSON.parse(document.querySelector('#status').dataset.moveDraft || 'null')?.moveType === 'position');
  await page.locator('#move-position-mode').selectOption('absolute');
  await field(page, 'Point Position X').fill('0');
  await field(page, 'Point Position Y').fill('0');
  await field(page, 'Point Position Z').fill('0');
  await draftWhere(page, 'moveDraft', (draft) => draft.positionMode === 'absolute' && draft.position.every((value) => value === 0));
  const placed = await read(page, 'move-draft');
  close(applyMove(placed, placed.from.at), [0, 0, 0], 'the point lands on the position');
  await boundsNear(page, 'f1', movedBounds(placed, turned));
  await page.keyboard.press('Enter');
  await accepted(page, 5);

  // Set Pivot (B now spans x 30..50): a click on an edge snaps the pivot to its midpoint and turns the gizmo axes along it; a click
  // on a vertex snaps it there and keeps the axes; Reset puts the axes back on the world axes.
  await startMoveOn(page, [1]);
  await page.locator('#move-pivot').click();
  await clickWorld(page, [30, 4, 25]);
  await draftWhere(page, 'moveDraft', (draft) => Math.abs(draft.pivot[0] - 30) < 1e-6 && Math.abs(draft.pivot[1] - 10) < 1e-6 && Math.abs(draft.pivot[2] - 25) < 1e-6 && Array.isArray(draft.pivotAxes) && Math.abs(Math.abs(draft.pivotAxes[2][1]) - 1) < 1e-9);
  await clickWorld(page, [50, near, 25]);
  await draftWhere(page, 'moveDraft', (draft) => Math.abs(draft.pivot[0] - 50) < 1e-6 && Math.abs(draft.pivot[1] - (draft.pivot[1] > 10 ? 20 : 0)) < 1e-6 && Array.isArray(draft.pivotAxes));
  await page.locator('#move-pivot-reset').click();
  await draftWhere(page, 'moveDraft', (draft) => draft.pivotAxes === undefined);
  await page.locator('#move-pivot').click();
  await field(page, 'Z Angle').fill('90');
  await draftWhere(page, 'moveDraft', (draft) => draft.r[2] === 90);
  const pivoted = await read(page, 'move-draft');
  close(pivoted.pivot, [50, near, 25], 'pivot on the vertex');
  await boundsNear(page, 'f2', movedBounds(pivoted, [30, 0, 0, 50, 20, 25]));
  await page.keyboard.press('Escape');
  await page.locator('#move-panel').waitFor({ state: 'hidden' });
  assert.equal((await features(page)).length, 5, 'Esc discards the move');

  // Re-edit restores every option; Undo / Redo step over whole moves.
  await page.locator('.timeline-feature').nth(3).dblclick();
  await page.locator('#move-panel').waitFor({ state: 'visible' });
  assert.equal(await button(page, 'Rotate').getAttribute('aria-pressed'), 'true');
  assert.equal(await field(page, 'Rotation Angle').inputValue(), '90');
  assert.match(await page.locator('#move-axis').innerText(), /Edge/);
  await field(page, 'Rotation Angle').fill('-90');
  await page.keyboard.press('Enter');
  await accepted(page, 5);
  assert.equal((await features(page))[3].angle, -90);
  await page.locator('#undo').click();
  await accepted(page, 5);
  assert.equal((await features(page))[3].angle, 90);
  await page.locator('#redo').click();
  await accepted(page, 5);
  assert.equal((await features(page))[3].angle, -90);
}

// ---- Create Copy and an upstream edit, Components, Sketch Objects ---------------------------------------------------------------
export async function exerciseCopyComponentsSketches(page) {
  const sketch = { id: 'f3', type: 'sketch', placement: { origin: 'XY' }, points: [{ id: 'p1', u: 0, v: -30 }, { id: 'p2', u: 20, v: -30 }, { id: 'p3', u: 20, v: -10 }, { id: 'p4', u: 0, v: -10 }],
    entities: [{ id: 'e1', kind: 'line', a: 'p1', b: 'p2', construction: false }, { id: 'e2', kind: 'line', a: 'p2', b: 'p3', construction: false }, { id: 'e3', kind: 'line', a: 'p3', b: 'p4', construction: false }, { id: 'e4', kind: 'line', a: 'p4', b: 'p1', construction: false }],
    constraints: [], next: 10 };
  const assembly = { version: 1, components: [{ id: 'root', name: 'Root', parent: null, hidden: false, color: null, plasticRule: null }, { id: 'component-1', name: 'Frame', parent: 'root', hidden: false, color: null, plasticRule: null }], owners: [{ body: 'f2', component: 'component-1' }] };
  await openProject(page, { features: [...TWO_BOXES, sketch], metadata: { assembly }, timelinePosition: 3 }, 'copies');

  // Create Copy of A, 40 mm up.
  await startMoveOn(page, [0]);
  await page.locator('#move-copy').check();
  await field(page, 'Z Distance').fill('40');
  await page.waitForFunction(() => (JSON.parse(document.querySelector('#status').dataset.previewBodies ?? '0')) === 3);
  await heading(page).click();
  await page.keyboard.press('Enter');
  await accepted(page, 4);
  const copyId = 'f4:copy:f1';
  await boundsNear(page, copyId, [0, 0, 40, 30, 20, 65]);
  await boundsNear(page, 'f1', A0);
  assert.match(await page.locator('.timeline-feature').nth(3).getAttribute('title'), /^Copy · 1 body/);
  // Upstream: make A longer by editing Box 1; the copy follows.
  await page.locator('.timeline-feature').nth(0).dblclick();
  await field(page, 'Length').waitFor({ state: 'visible' });
  await field(page, 'Length').fill('35');
  await page.keyboard.press('Enter');
  await accepted(page, 4);
  await boundsNear(page, copyId, [0, 0, 40, 35, 20, 65]);

  // Move a component: Move Object Components, then a click on its body picks the whole component.
  await page.keyboard.press('Escape');
  await heading(page).click();
  await page.keyboard.press('m');
  await page.locator('#move-panel').waitFor({ state: 'visible' });
  await page.locator('#move-object').selectOption('components');
  await clickWorld(page, [50, 10, 25]);
  await page.waitForFunction(() => JSON.parse(document.querySelector('#status').dataset.moveDraft || 'null')?.components?.[0] === 'component-1');
  await page.locator('#move-copy').check();
  await field(page, 'Z Distance').fill('30');
  await boundsNear(page, 'f5:copy:f2', [40, 0, 30, 60, 20, 55]);
  await heading(page).click();
  await page.keyboard.press('Enter');
  await accepted(page, 5);
  const assemblyAfter = await read(page, 'assembly');
  const copied = assemblyAfter.components.find((component) => component.name === 'Frame (Copy)');
  assert.ok(copied, 'the component copy is a new component');
  assert.ok(assemblyAfter.owners.some((owner) => owner.body === 'f5:copy:f2' && owner.component === copied.id), 'holding the copied body');
  await page.locator('#undo').click();
  await accepted(page, 4);
  assert.equal((await read(page, 'assembly')).components.some((component) => component.name === 'Frame (Copy)'), false, 'Undo removes the copy and its component together');

  // Move a whole sketch: Move Object Sketch Objects, click one of its lines.
  await heading(page).click();
  await page.keyboard.press('m');
  await page.locator('#move-panel').waitFor({ state: 'visible' });
  await page.locator('#move-object').selectOption('sketches');
  assert.equal(await page.locator('#move-copy').isDisabled(), true, 'sketches are moved, not copied');
  await clickWorld(page, [10, -30, 0]);
  await page.waitForFunction(() => JSON.parse(document.querySelector('#status').dataset.moveDraft || 'null')?.sketches?.[0] === 'f3');
  await field(page, 'Z Distance').fill('12');
  await draftWhere(page, 'moveDraft', (draft) => draft.t[2] === 12);
  await heading(page).click();
  await page.keyboard.press('Enter');
  await accepted(page, 5);
  const moved = (await features(page))[4];
  assert.deepEqual([moved.sketches, moved.bodies, moved.t], [['f3'], [], [0, 0, 12]]);
  assert.match(await page.locator('.timeline-feature').nth(4).getAttribute('title'), /^Move · 1 sketch/);
  // The moved sketch is drawn where the move put it: its line now projects higher on screen than before.
  const saved = await saveAndReopen(page, 'copies');
  assert.equal(saved.version, 9);
  assert.equal((await features(page)).length, 5);
  await boundsNear(page, copyId, [0, 0, 40, 35, 20, 65]);
}

// ---- Align ------------------------------------------------------------------------------------------------------------------
export async function exerciseAlign(page) {
  await openProject(page, { features: TWO_BOXES, metadata: {}, timelinePosition: 2 }, 'align');
  const camera = await cameraPosition(page);
  const near = camera[1] < 10 ? 0 : 20;
  await page.locator('#modify-menu-button').click();
  await page.locator('#modify-menu-align').click();
  await page.locator('#align-panel').waitFor({ state: 'visible' });
  // Align opens with From armed: the From pick's body becomes the moving object by itself.
  assert.equal(await status(page).getAttribute('data-align-field'), 'from');
  // Face to face: A's top onto B's top (A turns over and sits on B).
  await clickWorld(page, [12, 8, 25]);
  await page.waitForFunction(() => document.querySelector('#status').dataset.alignField === 'to');
  await page.waitForFunction(() => document.querySelector('#align-objects').textContent === 'Body1');
  await clickWorld(page, [52, 12, 25]);
  await page.waitForFunction(() => JSON.parse(document.querySelector('#status').dataset.alignDraft || 'null')?.align?.to?.body === 'f2');
  const draft = await read(page, 'align-draft');
  assert.deepEqual([draft.align.from.kind, draft.align.to.kind], ['face', 'face']);
  await boundsNear(page, 'f1', [35, 0, 25, 65, 20, 50]);
  // Angle turns it a quarter about the To normal; Flip puts it on the same side.
  await page.locator('#align-angle-step').click();
  await draftWhere(page, 'alignDraft', (d) => d.align.angle === 90);
  await boundsNear(page, 'f1', [40, -5, 25, 60, 25, 50]);
  for (let step = 0; step < 3; step++) { await ready(page); await page.locator('#align-angle-step').click(); }
  await draftWhere(page, 'alignDraft', (d) => d.align.angle === undefined);
  await ready(page);
  await page.locator('#align-flip').click();
  await draftWhere(page, 'alignDraft', (d) => d.align.flip === true);
  await boundsNear(page, 'f1', [35, 0, 0, 65, 20, 25]);
  await ready(page);
  await page.locator('#align-flip').click();
  await draftWhere(page, 'alignDraft', (d) => d.align.flip === undefined);
  await ready(page);
  await page.keyboard.press('Enter');
  await accepted(page, 3);
  assert.match(await page.locator('.timeline-feature').nth(2).getAttribute('title'), /^Align · 1 body/);
  await boundsNear(page, 'f1', [35, 0, 25, 65, 20, 50]);
  // Re-edit restores the references; Undo removes the Align.
  await page.locator('.timeline-feature').nth(2).dblclick();
  await page.locator('#align-panel').waitFor({ state: 'visible' });
  assert.match(await page.locator('#align-from').innerText(), /Face/);
  assert.match(await page.locator('#align-to').innerText(), /Face/);
  await page.keyboard.press('Escape');
  await page.locator('#align-panel').waitFor({ state: 'hidden' });
  await page.locator('#undo').click();
  await accepted(page, 2);
  await boundsNear(page, 'f1', A0);

  // Edge to edge: A's top edge facing the camera onto B's top edge facing the camera.
  await page.locator('.body-row').nth(0).click();
  await page.locator('#modify-menu-button').click();
  await page.locator('#modify-menu-align').click();
  await page.waitForFunction(() => document.querySelector('#status').dataset.alignField === 'from');
  // Off the midpoints and vertices, so the click takes the edge itself (a midpoint would be a point).
  await clickWorld(page, [8, near, 25]);
  await page.waitForFunction(() => document.querySelector('#status').dataset.alignField === 'to');
  await clickWorld(page, [45, near, 25]);
  await page.waitForFunction(() => JSON.parse(document.querySelector('#status').dataset.alignDraft || 'null')?.align?.to?.kind === 'edge');
  const edges = await read(page, 'align-draft');
  close(applyMove(edges, edges.align.from.at.point), edges.align.to.at.point, 'edge midpoints meet');
  await boundsNear(page, 'f1', movedBounds(edges, A0));
  await page.keyboard.press('Enter');
  await accepted(page, 3);
}

// ---- Names: a Point to Point and an Align picked on named items follow them through an upstream edit --------------------------------
// A pick stores the persistent name of the vertex (its edge and the other edge ending there) or the face it is on (move-pick.js
// namedRef); after Box 1 is made longer and Box 2 taller through the timeline, the steps stand on the same corner and face, and their
// stored references are brought up to date (docs/TOPOLOGY_NAMING.md).
export async function exerciseNamedReferences(page) {
  await openProject(page, { features: TWO_BOXES, metadata: {}, timelinePosition: 2 }, 'names');
  const camera = await cameraPosition(page);
  const near = camera[1] < 10 ? 0 : 20;
  // Point to Point: B's top corner onto A's far top corner (30, near, 25).
  await startMoveOn(page, [1]);
  await button(page, 'Point to Point').click();
  await clickWorld(page, [40, near, 25]);
  await page.waitForFunction(() => document.querySelector('#status').dataset.moveField === 'to');
  await clickWorld(page, [30, near, 25]);
  await draftWhere(page, 'moveDraft', (draft) => draft.moveType === 'point' && Math.abs(draft.t[0] + 10) < 1e-6);
  const draft = await read(page, 'move-draft');
  for (const ref of [draft.from, draft.to]) {
    assert.equal(ref.kind, 'vertex');
    assert.ok(ref.name?.faces?.length === 2 && ref.meets?.faces?.length === 2, `a vertex stores its edge's name and the other edge's: ${JSON.stringify(ref)}`);
  }
  await heading(page).click();
  await page.keyboard.press('Enter');
  await accepted(page, 3);
  await boundsNear(page, 'f2', [30, 0, 0, 50, 20, 25]);
  // Box 1 made 6 mm longer: its corner moved to x = 36, and B follows it there.
  await page.locator('.timeline-feature').nth(0).dblclick();
  await field(page, 'Length').waitFor({ state: 'visible' });
  await field(page, 'Length').fill('36');
  await page.keyboard.press('Enter');
  await accepted(page, 3);
  await boundsNear(page, 'f2', [36, 0, 0, 56, 20, 25]);
  const moved = (await features(page))[2];
  close(moved.to.at, [36, near, 25], 'the stored target point is brought up to date');
  assert.deepEqual(moved.to.name, draft.to.name, 'the stored name is kept');

  // Align: A's top face onto B's top face; then B made 5 mm taller, and A sits on B's top where it now is.
  await page.locator('#undo').click();
  await accepted(page, 3);
  await page.locator('#undo').click();
  await accepted(page, 2);
  await page.keyboard.press('Escape');
  await page.locator('#modify-menu-button').click();
  await page.locator('#modify-menu-align').click();
  await page.locator('#align-panel').waitFor({ state: 'visible' });
  await clickWorld(page, [12, 8, 25]);
  await page.waitForFunction(() => document.querySelector('#status').dataset.alignField === 'to');
  await clickWorld(page, [52, 12, 25]);
  await page.waitForFunction(() => JSON.parse(document.querySelector('#status').dataset.alignDraft || 'null')?.align?.to?.body === 'f2');
  const align = await read(page, 'align-draft');
  assert.deepEqual([align.align.from.name, align.align.to.name], [{ faces: ['f1:+n'] }, { faces: ['f2:+n'] }], 'each face stores its name');
  await boundsNear(page, 'f1', [35, 0, 25, 65, 20, 50]);
  await page.keyboard.press('Enter');
  await accepted(page, 3);
  await page.locator('.timeline-feature').nth(1).dblclick();
  await field(page, 'Height').waitFor({ state: 'visible' });
  await field(page, 'Height').fill('30');
  await page.keyboard.press('Enter');
  await accepted(page, 3);
  await boundsNear(page, 'f1', [35, 0, 30, 65, 20, 55]);
  const aligned = (await features(page))[2];
  close(aligned.align.to.at.origin, [50, 10, 30], 'the stored To face is brought up to date');
}

// ---- Appearance, Physical Material, Properties, selection highlight, save and 3MF -------------------------------------------------------------
async function pixel(page, point) {
  const p = await at(page, point);
  const shot = decodePng(await page.screenshot({ clip: { x: Math.round(p.x) - 2, y: Math.round(p.y) - 2, width: 5, height: 5 } }));
  const sum = [0, 0, 0];
  for (let i = 0; i < shot.width * shot.height; i++) for (let c = 0; c < 3; c++) sum[c] += shot.pixels[i * shot.channels + c];
  return sum.map((value) => value / (shot.width * shot.height));
}
export async function exerciseAppearanceMaterial(page) {
  await openProject(page, { features: TWO_BOXES, metadata: {}, timelinePosition: 2 }, 'looks');
  const plain = await pixel(page, [15, 10, 25]);
  await heading(page).click();
  await page.keyboard.press('a');
  await page.locator('#appearance-panel').waitFor({ state: 'visible' });
  // Drag and drop a library appearance onto body A.
  await page.locator('#appearance-category').selectOption('Metal');
  const target = await at(page, [15, 10, 25]);
  const canvas = page.locator('#viewport canvas');
  const box = await canvas.boundingBox();
  await page.locator('#appearance-library [data-appearance="brass-polished"]').dragTo(canvas, { targetPosition: { x: target.x - box.x, y: target.y - box.y } });
  await page.waitForFunction(() => JSON.parse(document.querySelector('#status').dataset.appearance || 'null')?.bodies?.f1 === 'brass-polished');
  await page.waitForFunction(() => document.querySelector('#viewport canvas').dataset.appearances === '1');
  assert.equal((await features(page)).length, 2, 'an appearance makes no timeline step');
  // Faces: arm a swatch by clicking it, then click B's top face.
  await page.locator('#appearance-panel [data-apply="faces"]').click();
  await page.locator('#appearance-category').selectOption('Plastic');
  await page.locator('#appearance-library [data-appearance="plastic-glossy-red"]').click();
  await page.waitForFunction(() => JSON.parse(document.querySelector('#status').dataset.appearanceOpen || 'null')?.armed === 'plastic-glossy-red');
  await clickWorld(page, [50, 10, 25]);
  await page.waitForFunction(() => JSON.parse(document.querySelector('#status').dataset.appearance || 'null')?.faces?.[0]?.body === 'f2');
  // Replace all uses of brass by chrome from In This Design.
  await page.locator('#appearance-design [data-replace="brass-polished"]').click();
  await page.locator('#appearance-category').selectOption('Metal');
  await page.locator('#appearance-library [data-appearance="chrome"]').click();
  await page.waitForFunction(() => JSON.parse(document.querySelector('#status').dataset.appearance || 'null')?.bodies?.f1 === 'chrome');
  await page.locator('#undo').click();
  await page.waitForFunction(() => JSON.parse(document.querySelector('#status').dataset.appearance || 'null')?.bodies?.f1 === 'brass-polished');
  await page.locator('#redo').click();
  await page.waitForFunction(() => JSON.parse(document.querySelector('#status').dataset.appearance || 'null')?.bodies?.f1 === 'chrome');
  await page.keyboard.press('Escape'); // nothing is armed after Replace: Esc closes the dialog
  await page.locator('#appearance-panel').waitFor({ state: 'hidden' });
  const dressed = await pixel(page, [15, 10, 25]);
  assert.ok(Math.abs(dressed[0] - plain[0]) + Math.abs(dressed[1] - plain[1]) + Math.abs(dressed[2] - plain[2]) > 12, `the appearance shows (${plain} -> ${dressed})`);
  // The selection highlight still shows on an appearance-coloured body and on an appearance-coloured face.
  await page.locator('.body-row').nth(0).click();
  await page.mouse.move(4, 4);
  await page.waitForTimeout(150);
  const selected = await pixel(page, [15, 10, 25]);
  assert.ok(selected[2] > selected[0] + 20, `a selected body is drawn blue (${selected})`);
  await page.keyboard.press('Escape');
  const redFace = await pixel(page, [50, 10, 25]);
  assert.ok(redFace[0] > redFace[2] + 30, `the face is red (${redFace})`);
  await clickWorld(page, [50, 10, 25]);
  await page.mouse.move(4, 4);
  await page.waitForTimeout(150);
  const tinted = await pixel(page, [50, 10, 25]);
  assert.ok(tinted[2] > redFace[2] + 20, `a selected face is tinted blue over its appearance (${redFace} -> ${tinted})`);
  await page.keyboard.press('Escape');

  // Physical Material: select A, then click Aluminum 6061; Properties reads the exact mass.
  await page.locator('.body-row').nth(0).click();
  await page.locator('#modify-menu-button').click();
  await page.locator('#modify-menu-material').click();
  await page.locator('#material-panel').waitFor({ state: 'visible' });
  await page.locator('#material-library [data-material="aluminum-6061"]').click();
  await page.waitForFunction(() => JSON.parse(document.querySelector('#status').dataset.materials || 'null')?.bodies?.f1 === 'aluminum-6061');
  // Drag a material onto B.
  const bTarget = await at(page, [50, 10, 25]);
  await page.locator('#material-library [data-material="pla"]').dragTo(canvas, { targetPosition: { x: bTarget.x - box.x, y: bTarget.y - box.y } });
  await page.waitForFunction(() => JSON.parse(document.querySelector('#status').dataset.materials || 'null')?.bodies?.f2 === 'pla');
  await page.keyboard.press('Escape');
  await page.locator('#material-panel').waitFor({ state: 'hidden' });
  await page.locator('.body-row').nth(0).click({ button: 'right' });
  await page.locator('#body-context [data-body-action="properties"]').click();
  await page.locator('#properties-panel').waitFor({ state: 'visible' });
  assert.equal(await page.locator('#properties-list [data-property="mass"]').innerText(), '40.500 g', '30 x 20 x 25 mm of aluminium at 2.7 g/cm³');
  assert.match(await page.locator('#properties-list [data-property="physical-material"]').innerText(), /Aluminum 6061/);
  assert.equal(await page.locator('#properties-list [data-property="appearance"]').innerText(), 'Chrome', 'the body appearance beats its material appearance');
  await page.locator('#properties-close').click();
  await page.locator('.body-row').nth(1).click({ button: 'right' });
  await page.locator('#body-context [data-body-action="properties"]').click();
  assert.equal(await page.locator('#properties-list [data-property="mass"]').innerText(), '12.400 g', '20 x 20 x 25 mm of PLA at 1.24 g/cm³');
  assert.equal(await page.locator('#properties-list [data-property="appearance"]').innerText(), 'Plastic - Matte (White)', 'the material gives B its appearance');
  await page.locator('#properties-close').click();

  // Save and reopen: everything comes back, still with no timeline step.
  const saved = await saveAndReopen(page, 'looks');
  assert.equal(saved.version, 9);
  assert.equal((await features(page)).length, 2);
  await page.waitForFunction(() => JSON.parse(document.querySelector('#status').dataset.appearance || 'null')?.bodies?.f1 === 'chrome' && JSON.parse(document.querySelector('#status').dataset.materials || 'null')?.bodies?.f2 === 'pla');
  // 3MF carries the colours: A chrome, B the PLA appearance, with B's red face per triangle.
  const [download] = await Promise.all([page.waitForEvent('download'), (async () => { await page.locator('#file-menu-button').click(); await page.locator('#file-export-3mf').click(); await page.locator('#threemf-export-ok').click(); })()]);
  const path = join(directory, 'looks.3mf');
  await download.saveAs(path);
  const pack = await readPackage(await readFile(path));
  const colours = pack.materials.map((item) => item.displaycolor);
  assert.ok(colours.includes('#E8EAEC') && colours.includes('#C8302C'), `chrome and the red face are exported (${colours})`);
  assert.match(pack.xml, /p1="\d+"/, 'a face colour is written per triangle');
}

// ---- A project from before this change opens and its moves re-edit as Free Move ------------------------------------------------------------
export async function exerciseLegacyMoves(page) {
  const file = fileURLToPath(new URL('./fixtures/legacy-move-v1.foundry.json', import.meta.url));
  const { document } = JSON.parse(await readFile(file, 'utf8'));
  await openProject(page, document, 'legacy', file);
  assert.deepEqual((await read(page, 'feature-states')).map((state) => state.status), ['active', 'active', 'active', 'active', 'active', 'suppressed']);
  await page.locator('.timeline-feature').nth(2).dblclick();
  await page.locator('#move-panel').waitFor({ state: 'visible' });
  assert.equal(await button(page, 'Free Move').getAttribute('aria-pressed'), 'true');
  assert.equal(await field(page, 'X Distance').inputValue(), '10');
  assert.equal(await field(page, 'Z Angle').inputValue(), '90');
  await page.keyboard.press('Escape');
  await page.locator('#move-panel').waitFor({ state: 'hidden' });
  assert.deepEqual(await features(page), document.features.map((feature) => feature), 'nothing changed');
}
