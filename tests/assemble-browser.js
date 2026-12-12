// Assemble with real pointer and keyboard input against the real CAD worker: New Component (from bodies), Joint (Rigid, then
// Revolute by re-edit), Drive Joints by a typed value, Joint Limits, dragging a jointed component (clamped by its limit), a chain of
// two joints following the drag, Interference between jointed components after a drive, Suppress, Undo/Redo, Ground, save and
// reopen, 3MF export of the jointed positions; As-built Joint (Slider), a Joint Origin used by a Slider joint, and a Rigid Group
// that follows a drive. See assemble-browser-runner.js (development and production).
import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createProjector } from './projection.js';
import { readPackage } from './threemf-helpers.js';
import { armFileChooser } from './file-chooser.js';
import { carriers, onlyIn } from './message-places.js';

const status = (page) => page.locator('#status');
const read = async (page, name, fallback = null) => { const text = await status(page).getAttribute(`data-${name}`); return text === null ? fallback : JSON.parse(text); };
const features = (page) => read(page, 'features', []);
const idle = (page, count) => page.waitForFunction((n) => {
  const s = document.querySelector('#status');
  return s.dataset.state === 'ready' && !s.dataset.assembling && !s.dataset.jointDragging && JSON.parse(s.dataset.features || '[]').length === n;
}, count, { timeout: 90000 });
const settled = (page) => page.waitForFunction(() => document.querySelector('#status').dataset.state === 'ready', null, { timeout: 90000 });
const field = (page) => status(page).getAttribute('data-assemble-field');
const waitField = (page, name) => page.waitForFunction((want) => document.querySelector('#status').dataset.assembleField === want, name, { timeout: 30000 });
const boundsOf = async (page, id) => { const b = (await read(page, 'body-bounds'))[id]; return [...b.min, ...b.max]; };
const near = (a, b, message, tolerance = 1e-3) => a.forEach((value, index) => assert.ok(Math.abs(value - b[index]) <= tolerance * Math.max(1, Math.abs(b[index])), `${message}: ${JSON.stringify(a)} vs ${JSON.stringify(b)}`));
const centre = (b) => [(b[0] + b[3]) / 2, (b[1] + b[4]) / 2, (b[2] + b[5]) / 2];
const size = (b) => [b[3] - b[0], b[4] - b[1], b[5] - b[2]];
const boundsWhere = (page, id, test) => page.waitForFunction(([body, source]) => {
  const s = document.querySelector('#status');
  const raw = s.dataset.bodyBounds && JSON.parse(s.dataset.bodyBounds)[body];
  return s.dataset.state === 'ready' && raw && new Function('b', `return (${source})(b)`)([...raw.min, ...raw.max]);
}, [id, test.toString()], { timeout: 90000 });
const fit = async (page) => { await page.getByRole('button', { name: 'Fit view', exact: true }).click(); await page.mouse.move(4, 4); };
async function clickWorld(page, point) {
  const p = (await createProjector(page))(point);
  await page.mouse.move(p.x - 3, p.y - 3);
  await page.mouse.move(p.x, p.y, { steps: 2 });
  await page.mouse.click(p.x, p.y);
}
const camera = async (page) => page.locator('#viewport canvas').evaluate((canvas) => ({ camera: JSON.parse(canvas.dataset.camera), projection: canvas.dataset.projection || 'perspective' }));
// Where the pointer ray through the screen image of `point` meets the horizontal plane z = `height`.
async function onPlane(page, point, height) {
  const { camera: [position, target], projection } = await camera(page);
  const direction = projection === 'orthographic' ? target.map((value, i) => value - position[i]) : point.map((value, i) => value - position[i]);
  const from = projection === 'orthographic' ? point : position;
  const t = (height - from[2]) / direction[2];
  return from.map((value, i) => value + direction[i] * t);
}
const turn = (p, about, degrees) => { const c = Math.cos(degrees * Math.PI / 180), s = Math.sin(degrees * Math.PI / 180); const x = p[0] - about[0], y = p[1] - about[1]; return [about[0] + c * x - s * y, about[1] + s * x + c * y, p[2]]; };
// Press on `grab` (a point on the body) and sweep the pointer round the vertical axis through `about` by `degrees`, in the plane
// z = `height` through the grabbed point (the plane the drag turns in).
async function dragTurn(page, grab, about, height, degrees) {
  const project = await createProjector(page);
  const start = project(grab);
  const hit = await onPlane(page, grab, height);
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  for (let step = 1; step <= 12; step++) {
    const p = project(turn(hit, about, degrees * step / 12));
    await page.mouse.move(p.x, p.y, { steps: 2 });
  }
  await page.mouse.up();
}

const box = (id, u, v, length, width, height, rest = {}) => ({ id, type: 'box', operation: 'new', placement: { origin: 'XY' }, u, v, length, width, height, ...rest });
let directory;
async function openProject(page, document, name) {
  directory ??= await mkdtemp(join(tmpdir(), 'foundry-assemble-'));
  const path = join(directory, `${name}.foundry.json`);
  await writeFile(path, JSON.stringify({ format: 'idea-foundry-project', version: 12, app: 'test', name, savedAt: new Date(0).toISOString(), summary: { steps: document.features.length }, document }));
  await armFileChooser(page);
  const chooser = page.waitForEvent('filechooser');
  await page.locator('#file-menu-button').click();
  await page.locator('#file-open').click();
  await (await chooser).setFiles(path);
  await idle(page, document.features.length);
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
  await settled(page);
  await page.waitForFunction(() => /Opened/.test(document.querySelector('#status').textContent), null, { timeout: 60000 });
  return JSON.parse(text);
}
const menu = async (page, item) => { await page.locator('#assemble-menu-button').click(); await page.locator(`#assemble-menu-${item}`).click(); await page.locator('#assemble-panel').waitFor({ state: 'visible' }); };
const ok = async (page) => { await page.locator('#assemble-ok').click(); };
const jointRow = (page, id) => page.locator(`.joint-row[data-joint="${id}"]`);
async function newComponent(page, body, name) {
  await page.keyboard.press('Escape');
  await page.locator(`.body-row[data-body="${body}"]`).click();
  await page.locator('#tool-new-component').click();
  await page.locator('#assemble-panel').waitFor({ state: 'visible' });
  assert.equal(await page.locator('#assemble-component-type').inputValue(), 'bodies', 'a selected body makes a From Bodies component');
  assert.match(await page.locator('#assemble-bodies').innerText(), /1 selected/);
  await page.locator('#assemble-name').fill(name);
  await ok(page);
  await page.locator('#assemble-panel').waitFor({ state: 'hidden' });
  const tree = await read(page, 'assembly');
  const component = tree.components.find((item) => item.name === name);
  assert.ok(component, `component ${name}`);
  assert.ok(tree.owners.some((owner) => owner.body === body && owner.component === component.id), `${name} owns ${body}`);
  return component.id;
}

// ---- Hinge: components, Joint, re-edit, Drive, Limits, drag, chain, Interference, Suppress, Undo, Ground, save, export ----------
export async function exerciseHinge(page) {
  // A 40 x 30 x 10 at the origin, B 30 x 30 x 10 at x = 60, C 24 x 24 x 6 in front at y = -45. The hinge axis ends up through (75, 15).
  await openProject(page, { features: [box('f1', 0, 0, 40, 30, 10), box('f2', 60, 0, 30, 30, 10), box('f3', 0, -45, 24, 24, 6)], metadata: {}, timelinePosition: 3 }, 'hinge');
  const base = await newComponent(page, 'f2', 'Base');
  const arm = await newComponent(page, 'f1', 'Arm');
  const tip = await newComponent(page, 'f3', 'Tip');
  assert.equal(await page.locator('#tool-joint').isDisabled(), false, 'Joint is enabled');
  assert.match(await page.locator('#tool-joint').getAttribute('title'), /Joint \(J\)/);

  // Joint (J): A's top face onto B's top face. Rigid by default; the faces mate (A turns over onto B).
  await page.keyboard.press('Escape');
  await page.keyboard.press('j');
  await page.locator('#assemble-panel').waitFor({ state: 'visible' });
  assert.equal(await field(page), 'snap1');
  assert.equal(await page.locator('#assemble-ok').isDisabled(), true, 'OK waits for both origins');
  await clickWorld(page, [20, 15, 10]);
  await waitField(page, 'snap2');
  assert.match(await page.locator('#assemble-snap1').innerText(), /Face centre · Arm/);
  await clickWorld(page, [75, 15, 10]);
  await page.waitForFunction(() => document.querySelector('#status').dataset.assembleDraft);
  await boundsWhere(page, 'f1', (b) => Math.abs(b[2] - 10) < 1e-3 && Math.abs(b[5] - 20) < 1e-3);
  // Esc restores the model; the joint is not made.
  await page.keyboard.press('Escape');
  await idle(page, 3);
  near(await boundsOf(page, 'f1'), [0, 0, 0, 40, 30, 10], 'Esc restores A');
  // Again, then OK: one step.
  await page.keyboard.press('j');
  await clickWorld(page, [20, 15, 10]);
  await waitField(page, 'snap2');
  await clickWorld(page, [75, 15, 10]);
  await page.waitForFunction(() => document.querySelector('#status').dataset.assembleDraft);
  await page.keyboard.press('Enter');
  await idle(page, 4);
  let doc = await features(page);
  const joint = doc[3];
  assert.equal(joint.type, 'joint');
  assert.equal(joint.motion, 'rigid');
  assert.deepEqual(joint.components, [arm, base]);
  const rigid = await boundsOf(page, 'f1');
  near([rigid[2], rigid[5], centre(rigid)[0], centre(rigid)[1]], [10, 20, 75, 15], 'A stands on B, centred on its top face');
  near(size(rigid), [40, 30, 10], 'square to B (unmoved parts joint square to the world)');
  near(await boundsOf(page, 'f2'), [60, 0, 0, 90, 30, 10], 'B stays');
  await jointRow(page, joint.id).waitFor();
  assert.match(await jointRow(page, joint.id).innerText(), /Joint 1/);
  await page.locator(`[data-joint-glyph="${joint.id}"]`).waitFor();

  // Timeline re-edit: Revolute.
  await page.locator(`.timeline-feature[data-id="${joint.id}"]`).dblclick();
  await page.locator('#assemble-panel').waitFor({ state: 'visible' });
  assert.equal(await page.locator('#assemble-motion').inputValue(), 'rigid', 'the stored motion type is restored');
  await page.locator('#assemble-motion').selectOption('revolute');
  await page.locator('#assemble-v0-row').waitFor({ state: 'visible' });
  await ok(page);
  await idle(page, 4);
  assert.equal((await features(page))[3].motion, 'revolute');

  // Drive Joints: pick the joint in the Browser, type 90.
  await menu(page, 'drive');
  assert.equal(await field(page), 'joint');
  await jointRow(page, joint.id).locator('.joint-name').click();
  await page.waitForFunction(() => document.querySelector('#status').dataset.assembleDraft);
  await page.locator('#assemble-v0').fill('90');
  await boundsWhere(page, 'f1', (b) => Math.abs((b[3] - b[0]) - 30) < 1e-2);
  await ok(page);
  await idle(page, 4);
  assert.deepEqual((await features(page))[3].drive, { rotate: 90 });
  const turned = await boundsOf(page, 'f1');
  near(size(turned).slice(0, 2), size(rigid).slice(0, 2).reverse(), 'a quarter turn swaps the footprint');
  near(centre(turned).slice(0, 2), [75, 15], 'about the joint axis');

  // Joint Limits: -30 … 120. A value outside is refused and changes nothing.
  await menu(page, 'limits');
  await jointRow(page, joint.id).locator('.joint-name').click();
  await page.locator('#assemble-min').waitFor({ state: 'visible' });
  await page.locator('#assemble-min').fill('-30');
  await page.locator('#assemble-max').fill('120');
  await ok(page);
  await idle(page, 4);
  assert.deepEqual((await features(page))[3].limits, { rotate: { min: -30, max: 120 } });
  await menu(page, 'drive');
  await jointRow(page, joint.id).locator('.joint-name').click();
  await page.waitForFunction(() => document.querySelector('#status').dataset.assembleDraft);
  await page.locator('#assemble-v0').fill('200');
  await ok(page);
  await page.waitForFunction(() => /maximum/.test(document.querySelector('#assemble-note').textContent));
  await page.keyboard.press('Escape');
  await idle(page, 4);
  assert.deepEqual((await features(page))[3].drive, { rotate: 90 }, 'the refused drive changed nothing');
  near(await boundsOf(page, 'f1'), turned, 'and moved nothing');

  // Drag A round the joint by +60°: the limit stops it at 120.
  await dragTurn(page, [75, 23, 20], [75, 15], 20, 60);
  await idle(page, 4);
  assert.equal((await features(page))[3].drive.rotate, 120, 'the drag is clamped by the maximum');
  assert.equal((await features(page)).length, 4, 'a drag is a re-edit, not a new step');

  // A chain: C onto A's top face, 3 off the axis (Offset X), sunk 2 mm into A (Offset Z -2).
  await page.keyboard.press('Escape');
  await page.keyboard.press('j');
  const target = [12, -33, 6];
  await clickWorld(page, target);
  await waitField(page, 'snap2');
  const picked = await read(page, 'assemble-snaps');
  assert.match(await page.locator('#assemble-snap1').innerText(), /Face centre · Tip/, `clicked ${JSON.stringify(target)} at ${JSON.stringify((await createProjector(page))(target))}, picked ${JSON.stringify(picked)}, camera ${JSON.stringify(await camera(page))}`);
  const aTop = centre(await boundsOf(page, 'f1'));
  await clickWorld(page, [aTop[0] + 3, aTop[1] + 2, 20]);
  await page.locator('#assemble-ox').fill('3');
  await page.locator('#assemble-oz').fill('-2');
  await page.waitForFunction(() => JSON.parse(document.querySelector('#status').dataset.assembleDraft || '{}').offset?.[2] === -2);
  await ok(page);
  await idle(page, 5);
  doc = await features(page);
  const chain = doc[4];
  assert.deepEqual(chain.components, [tip, arm]);
  const c0 = await boundsOf(page, 'f3');
  near([Math.hypot(centre(c0)[0] - 75, centre(c0)[1] - 15)], [3], 'C is 3 from the hinge axis', 1e-2);
  near([c0[2]], [18], 'C sinks 2 mm into A');

  // Drag A back by -60°: C follows round the axis (it is jointed to A).
  const away = [centre(c0)[0] - 75, centre(c0)[1] - 15].map((value) => -value / 3);
  // Grab A's top clear of C and of the hinge glyph (which takes clicks itself): 14 along A away from C, 6 to the side.
  const offset = [14 * away[0] - 6 * away[1], 14 * away[1] + 6 * away[0]];
  const grab = [75 + offset[0], 15 + offset[1], 20];
  await dragTurn(page, grab, [75, 15], 20, -60);
  await idle(page, 5);
  const driven = (await features(page))[3].drive.rotate;
  assert.ok(driven < 120 && driven >= -30, `the drag turned the hinge back (${driven}); grab ${JSON.stringify(grab)} at ${JSON.stringify((await createProjector(page))(grab))}; drag ${await status(page).getAttribute('data-joint-drag')}`);
  const c1 = await boundsOf(page, 'f3');
  near([Math.hypot(centre(c1)[0] - 75, centre(c1)[1] - 15)], [3], 'C stays 3 from the axis', 1e-2);
  const swept = Math.atan2(centre(c1)[1] - 15, centre(c1)[0] - 75) - Math.atan2(centre(c0)[1] - 15, centre(c0)[0] - 75);
  near([Math.cos(swept), Math.sin(swept)], [Math.cos((driven - 120) * Math.PI / 180), Math.sin((driven - 120) * Math.PI / 180)], 'C turned with A by the same angle', 1e-2);

  // Interference between the jointed components after the drive: the 24 x 24 x 2 mm overlap.
  await page.locator('#inspect-menu-button').click();
  await page.locator('#inspect-menu-interference').click();
  await page.locator('input[data-select-by=component]').click();
  await page.locator(`input[data-component="${arm}"]`).check();
  await page.locator(`input[data-component="${tip}"]`).check();
  await page.locator('#solid-analysis-compute').click();
  await page.waitForFunction(() => document.querySelector('#solid-analysis-results .interference-pairs button'), null, { timeout: 120000 });
  assert.match(await page.locator('.interference-pairs button').first().innerText(), /1,?152(\.0+)? mm³ overlap/);
  await page.locator('#solid-analysis-cancel').click();
  await settled(page);

  // Suppress the hinge from the Browser: A goes back to where it was modelled; Unsuppress brings it back. Undo / Redo too.
  const before = await boundsOf(page, 'f1');
  await jointRow(page, joint.id).locator('.component-more').click();
  await page.locator('#joint-menu button[data-action=suppress]').click();
  await boundsWhere(page, 'f1', (b) => Math.abs(b[0]) < 1e-3 && Math.abs(b[5] - 10) < 1e-3);
  assert.equal(await jointRow(page, joint.id).getAttribute('data-status'), 'suppressed');
  await page.keyboard.press('Control+z');
  await boundsWhere(page, 'f1', (b) => Math.abs(b[5] - 20) < 1e-3);
  near(await boundsOf(page, 'f1'), before, 'Undo un-suppresses');
  await page.keyboard.press('Control+y');
  await boundsWhere(page, 'f1', (b) => Math.abs(b[5] - 10) < 1e-3);
  await page.keyboard.press('Control+z');
  await boundsWhere(page, 'f1', (b) => Math.abs(b[5] - 20) < 1e-3);

  // Ground Arm (it was moved by the hinge): nothing moves; dragging it is refused; a drive now turns Base instead.
  await page.locator(`.component-row[data-component="${arm}"] .component-more`).click();
  await page.locator('#component-menu button[data-action=ground]').click();
  await page.waitForFunction((id) => JSON.parse(document.querySelector('#status').dataset.assembly).components.find((c) => c.id === id)?.grounded, arm);
  await settled(page);
  near(await boundsOf(page, 'f1'), before, 'grounding moved nothing', 1e-3);
  assert.equal((await features(page))[3].moves, 2, 'the hinge now moves its other side');
  const grabNow = turn(grab, [75, 15], driven - 120);
  await dragTurn(page, grabNow, [75, 15], 20, 20);
  // Not "ready": the refusal shows (data-state="error" says a failure shows somewhere), so wait for the drag to be over.
  await page.waitForFunction(() => { const s = document.querySelector('#status'); return !s.dataset.jointDragging && !['working', 'loading'].includes(s.dataset.state); }, null, { timeout: 90000 });
  near(await boundsOf(page, 'f1'), before, 'a grounded component cannot be dragged', 1e-3);
  // The refusal outlives the drag, which ended by itself on release: it is in the canvas notice only (docs/MESSAGES.md) until the
  // user's next press or key.
  const refusedDrag = /is grounded: it cannot be dragged/;
  await onlyIn(page, '#canvas-notice', refusedDrag, { timeout: 10000 });
  await page.waitForTimeout(600);
  await onlyIn(page, '#canvas-notice', refusedDrag, { timeout: 1000 });
  assert.equal(await page.locator('#status').getAttribute('data-joint-dragging'), null, 'the drag is over');
  await menu(page, 'drive');
  assert.deepEqual(await carriers(page, refusedDrag), [], 'the next press clears it');
  await settled(page);
  await jointRow(page, joint.id).locator('.joint-name').click();
  await page.waitForFunction(() => document.querySelector('#status').dataset.assembleDraft);
  await page.locator('#assemble-v0').fill(String(driven - 45));
  await ok(page);
  await idle(page, 5);
  near(await boundsOf(page, 'f1'), before, 'grounded Arm stays', 1e-3);
  const b2 = await boundsOf(page, 'f2');
  assert.ok(size(b2)[0] > 35, `Base turned 45° under it (${JSON.stringify(size(b2))})`);

  // Save and reopen: the same steps and positions.
  const positions = { f1: await boundsOf(page, 'f1'), f2: await boundsOf(page, 'f2'), f3: await boundsOf(page, 'f3') };
  const saved = await saveAndReopen(page, 'hinge');
  assert.equal(saved.version, 12);
  await idle(page, 5);
  assert.deepEqual(await features(page), saved.document.features);
  for (const id of ['f1', 'f2', 'f3']) near(await boundsOf(page, id), positions[id], `${id} after reopening`, 1e-3);

  // Export 3MF: the bodies are written where the joints put them.
  const [download] = await Promise.all([page.waitForEvent('download'), (async () => { await page.locator('#file-menu-button').click(); await page.locator('#file-export-3mf').click(); await page.locator('#threemf-export-ok').click(); })()]);
  const path = join(directory, 'hinge.3mf');
  await download.saveAs(path);
  const pkg = await readPackage(await readFile(path));
  const extent = (vertices) => [0, 1, 2].map((axis) => Math.min(...vertices.map((v) => v[axis]))).concat([0, 1, 2].map((axis) => Math.max(...vertices.map((v) => v[axis]))));
  const exported = pkg.objects.map((object) => extent(object.vertices));
  for (const id of ['f1', 'f2', 'f3']) assert.ok(exported.some((b) => b.every((value, i) => Math.abs(value - positions[id][i]) < 1e-3)), `${id} exported at its jointed position`);
}

// ---- Slider rail: As-built Joint, Joint Origin + Slider joint, Rigid Group following a drive -------------------------------------
export async function exerciseRail(page) {
  const owners = [['f1', 'rail'], ['f2', 'car'], ['f3', 'block'], ['f4', 'cap']];
  const metadata = { assembly: { version: 1, components: [{ id: 'root', name: 'Root', parent: null }, ...owners.map(([, id]) => ({ id, name: id[0].toUpperCase() + id.slice(1), parent: 'root' }))], owners: owners.map(([body, component]) => ({ body, component })) } };
  // Rail 60 x 10 x 5; Car 10 x 10 x 6 sitting on it; Block 16 x 16 x 16 and Cap 8 x 8 x 8 off to the side.
  await openProject(page, { features: [box('f1', 0, 0, 60, 10, 5), box('f2', 0, 0, 10, 10, 6, { lift: 5 }), box('f3', 0, 30, 16, 16, 16), box('f4', 30, 30, 8, 8, 8)], metadata, timelinePosition: 4 }, 'rail');

  // As-built Joint (Shift+J): Car and Rail where they are, Slider along X at the rail's top face.
  await page.keyboard.press('Escape');
  await page.keyboard.press('Shift+J');
  await page.locator('#assemble-panel').waitFor({ state: 'visible' });
  assert.equal(await field(page), 'components');
  await clickWorld(page, [5, 5, 11]);
  await clickWorld(page, [40, 5, 5]);
  await page.locator('#assemble-motion').selectOption('slider');
  await page.locator('#assemble-axis').selectOption('x');
  await waitField(page, 'position');
  await clickWorld(page, [45, 4, 5]);
  await page.waitForFunction(() => document.querySelector('#status').dataset.assembleDraft);
  near(await boundsOf(page, 'f2'), [0, 0, 5, 10, 10, 11], 'as built: nothing moves');
  await page.locator('#assemble-v0').fill('12');
  await boundsWhere(page, 'f2', (b) => Math.abs(b[0] - 12) < 1e-3);
  await ok(page);
  await idle(page, 5);
  const asBuilt = (await features(page))[4];
  assert.equal(asBuilt.asBuilt, true);
  assert.equal(asBuilt.motion, 'slider');
  near(await boundsOf(page, 'f2'), [12, 0, 5, 22, 10, 11], 'the car slid 12 mm along the rail');

  // Joint Origin on the rail's top face, 3 mm up; then a Slider joint of Block onto it.
  await menu(page, 'joint-origin');
  await clickWorld(page, [45, 4, 5]);
  await page.locator('#assemble-oz').fill('3');
  await page.waitForFunction(() => JSON.parse(document.querySelector('#status').dataset.assembleDraft || '{}').offset?.[2] === 3);
  await ok(page);
  await idle(page, 6);
  const origin = (await features(page))[5];
  assert.equal(origin.type, 'joint-origin');
  await jointRow(page, origin.id).waitFor();
  const frame = (await read(page, 'joints')).origins.find((item) => item.id === origin.id).frame;
  near(frame.origin, [30, 5, 8], 'the joint origin sits 3 above the rail top centre');
  await page.keyboard.press('j');
  await clickWorld(page, [8, 38, 16]);
  await waitField(page, 'snap2');
  assert.match(await page.locator('#assemble-snap1').innerText(), /Face centre · Block/);
  await clickWorld(page, frame.origin);
  assert.match(await page.locator('#assemble-snap2').innerText(), /Joint Origin 1/);
  await page.locator('#assemble-motion').selectOption('slider');
  await page.locator('#assemble-axis').selectOption('y');
  await page.locator('#assemble-v0').fill('-6');
  await page.waitForFunction(() => JSON.parse(document.querySelector('#status').dataset.assembleDraft || '{}').drive?.slide === -6);
  await ok(page);
  await idle(page, 7);
  const slider = (await features(page))[6];
  assert.deepEqual(slider.origin2, { kind: 'joint-origin', construction: origin.id });
  const block = await boundsOf(page, 'f3');
  near([block[2], block[5]], [8, 24], 'Block stands on the joint origin (top to the origin, turned over)');
  near([Math.abs(centre(block)[1] - 5)], [6], 'and slid 6 mm along the joint Y');

  // Rigid Group: Block and Cap; then driving the slider carries Cap with Block.
  await menu(page, 'rigid-group');
  await clickWorld(page, [centre(block)[0], centre(block)[1], 24]);
  await clickWorld(page, [34, 34, 8]);
  await page.waitForFunction(() => document.querySelector('#status').dataset.assembleDraft);
  await ok(page);
  await idle(page, 8);
  assert.equal((await features(page))[7].type, 'rigid-group');
  const cap0 = await boundsOf(page, 'f4');
  const block0 = await boundsOf(page, 'f3');
  await menu(page, 'drive');
  await jointRow(page, slider.id).locator('.joint-name').click();
  await page.waitForFunction(() => document.querySelector('#status').dataset.assembleDraft);
  await page.locator('#assemble-v0').fill('4');
  await ok(page);
  await idle(page, 8);
  const block1 = await boundsOf(page, 'f3');
  const cap1 = await boundsOf(page, 'f4');
  const moved = block1.map((value, i) => value - block0[i]);
  near(cap1, cap0.map((value, i) => value + moved[i]), 'Cap moves with Block (rigid group)', 1e-3);
  assert.ok(Math.abs(moved[1]) > 9.9, 'the slider moved Block by 10 mm');
}
