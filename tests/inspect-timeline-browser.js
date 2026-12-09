import assert from 'node:assert/strict';
import { assembly, bodies, box, featureCount, features, ready, statusData, triangles } from './component-inspect-helpers.js';
import { createProjector } from './projection.js';

// The editable modeling timeline together with Inspect: queries, picks, retained analyses, components and inserted assets all follow the
// model on screen (features before the marker that are unsuppressed and built), not the complete feature list. Real pointer, keyboard and
// menu input only; every read is a published data-* attribute or visible DOM. Nothing here mutates app state.
const NEAR = 1e-4;
const near = (actual, expected, message) => assert.ok(expected.every((value, i) => Math.abs(actual[i] - value) < NEAR), `${message}: ${JSON.stringify(actual)} vs ${JSON.stringify(expected)}`);
const tile = (page, index) => page.locator(`.timeline-feature[data-index="${index}"]`);
const settled = (page, position) => page.waitForFunction((expected) => {
  const s = document.querySelector('#status');
  const t = document.querySelector('#timeline');
  return s.dataset.state === 'ready' && s.dataset.editing === 'false' && t.dataset.busy === 'false' && (expected === null || t.dataset.position === String(expected));
}, position ?? null, { timeout: 60000 });
const roll = async (page, button, position) => { await page.locator(`#timeline-${button}`).click(); await settled(page, position); };
const position = (page) => page.locator('#timeline').evaluate((e) => Number(e.dataset.position));
async function tileMenu(page, index, name) {
  await tile(page, index).click({ button: 'right' });
  await page.locator('#timeline-menu').getByRole('menuitem', { name, exact: true }).click();
  await settled(page);
}
const comp = (page, id) => page.locator(`.component-row[data-component="${id}"]`);
const waitComponents = (page, n) => page.waitForFunction((count) => JSON.parse(document.querySelector('#status').dataset.assembly || '{"components":[]}').components.length === count, n, { timeout: 30000 });
const swatches = (page, index) => tile(page, index).locator('.timeline-swatches').evaluateAll((nodes) => nodes.map((node) => node.dataset.components));

// Analyses (Inspect menu): the snapshot is the published data-solid-analysis of the viewport.
const snapshot = (page) => page.locator('#viewport').evaluate((e) => JSON.parse(e.dataset.solidAnalysis || 'null'));
const complete = (page) => page.waitForFunction(() => {
  const s = JSON.parse(document.querySelector('#viewport').dataset.solidAnalysis || 'null');
  return s && !s.busy && !s.error && !document.querySelector('#solid-analysis-ok').disabled;
}, null, { timeout: 60000 });
const openAnalysis = async (page, id) => { await page.locator('#inspect-menu-button').click(); await page.locator('#inspect-menu-' + id).click(); };
const analysisStatuses = (page) => page.locator('.analysis-row').evaluateAll((rows) => rows.map((row) => row.dataset.status));
const waitStatuses = (page, expected) => page.waitForFunction((want) => JSON.stringify([...document.querySelectorAll('.analysis-row')].map((row) => row.dataset.status)) === JSON.stringify(want), expected, { timeout: 60000 });
// While an Inspect, asset or library command runs, the timeline behaves like it does during any other command: nothing moves or edits.
async function assertTimelineLocked(page, what) {
  for (const id of ['start', 'back', 'forward', 'end']) assert.equal(await page.locator(`#timeline-${id}`).isDisabled(), true, `${what} locks the timeline ${id} control`);
  assert.equal(await page.locator('.timeline-feature').first().isDisabled(), true, `${what} locks the timeline tiles`);
}
async function centerOfMass(page, only = null) {
  await openAnalysis(page, 'centerOfMass');
  await assertTimelineLocked(page, 'Center of Mass');
  await page.locator('#analysis-select-all').click();
  if (only) for (const body of (await bodies(page)).filter((id) => id !== only)) await page.locator(`.body-row[data-body=${body}]`).click();
  await complete(page);
  return (await snapshot(page)).result.center;
}
async function section(page, offset) {
  await openAnalysis(page, 'section');
  await page.locator('#section-support').selectOption('origin:XY');
  await page.locator('#section-offset').fill(String(offset));
  await page.locator('#section-offset').blur();
  await complete(page);
  return (await snapshot(page)).section;
}

// Measure: body mode, a real click at a world point; returns the published selection labels.
async function measurePick(page, point, expectedCount) {
  const at = (await createProjector(page))(point);
  await page.mouse.move(at.x - 3, at.y - 2);
  await page.mouse.move(at.x, at.y);
  await page.mouse.click(at.x, at.y);
  if (expectedCount > 0) await page.waitForFunction((n) => JSON.parse(document.querySelector('#viewport').dataset.measure).selection.length === n, expectedCount, { timeout: 15000 });
  else await page.waitForTimeout(400);
  return JSON.parse(await page.locator('#viewport').getAttribute('data-measure')).selection;
}

// 1. Rolling the marker back removes a future body from everything Inspect can ask about, retained analyses follow the model on
// screen, and moving the marker back to the same geometry restores them without anyone re-picking.
export async function exerciseInspectTimelineQueries(page, mode) {
  await ready(page);
  await box(page, { x: 0, count: 1 });
  await box(page, { x: 40, count: 2 });
  const full = JSON.stringify(await features(page));
  near(await centerOfMass(page), [30, 10, 5], 'two bodies share one centre of mass');
  await page.locator('#solid-analysis-ok').click();
  await waitStatuses(page, ['current']);

  await roll(page, 'back', 1);
  assert.deepEqual(await bodies(page), ['f1'], 'only the body before the marker is in the model');
  assert.equal(await statusData(page, 'bodies'), '1');
  assert.equal(JSON.stringify(await features(page)), full, 'rolling back never edits the complete feature list');
  await waitStatuses(page, ['stale']);

  // Measure: the future body cannot be picked, the body before the marker can.
  await page.keyboard.press('i');
  await page.waitForFunction(() => JSON.parse(document.querySelector('#viewport').dataset.measure || 'null')?.topology === 'ready');
  await page.locator('#measure-mode').selectOption('body');
  await assertTimelineLocked(page, 'Measure');
  assert.deepEqual(await measurePick(page, [50, 10, 10], 0), [], 'the future body is not in the model');
  assert.deepEqual(await measurePick(page, [10, 10, 10], 1), ['Body1']);
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => document.querySelector('#status').dataset.measuring === undefined);

  // Center of Mass and Section answer about the same model.
  near(await centerOfMass(page), [10, 10, 5], 'the centre excludes the future body');
  await page.locator('#solid-analysis-ok').click();
  await waitStatuses(page, ['stale', 'current']);
  let cut = await section(page, 5);
  assert.deepEqual(cut.map((face) => face.body), ['f1'], 'the section cuts only the body before the marker');
  await page.keyboard.press('Escape');

  // The marker returns: the first analysis resolves again by its original references, and a new section sees both bodies.
  await roll(page, 'forward', 2);
  await waitStatuses(page, ['current', 'current']);
  near((await snapshotOfRow(page, 0)), [30, 10, 5], 'the recovered analysis reports both bodies again');
  cut = await section(page, 5);
  assert.deepEqual(cut.map((face) => face.body).sort(), ['f1', 'f2']);
  await page.keyboard.press('Escape');
  assert.equal(JSON.stringify(await features(page)), full, 'Inspect never edits the model');
}
// The first retained row's published result centre: open it for editing (read only), read it, close it.
async function snapshotOfRow(page, index) {
  await page.locator('.analysis-row .analysis-name').nth(index).click();
  await complete(page);
  const center = (await snapshot(page)).result.center;
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => !document.querySelector('#solid-analysis-panel') || document.querySelector('#solid-analysis-panel').hidden);
  return center;
}

// 2. Suppressing or deleting the step behind a component and an analysis breaks nothing silently, retargets nothing, and Undo recovers both.
export async function exerciseInspectTimelineEdits(page, mode) {
  await ready(page);
  await box(page, { x: 0, count: 1 });
  await box(page, { x: 40, count: 2 });
  await page.locator('.body-row[data-body=f2]').click();
  await page.locator('#component-new').click();
  await waitComponents(page, 2);
  const frame = (await assembly(page)).components.find((c) => c.id !== 'root').id;
  const owners = JSON.stringify((await assembly(page)).owners);
  assert.deepEqual(await swatches(page, 0), ['root']);
  assert.deepEqual(await swatches(page, 1), [frame], 'the second step is drawn in its component');
  await page.keyboard.press('Escape');
  near(await centerOfMass(page, 'f2'), [50, 10, 5], 'a retained analysis of the second body');
  await page.locator('#solid-analysis-ok').click();
  await waitStatuses(page, ['current']);

  // Suppress: the body leaves the model, the analysis goes stale, the component keeps its (unchanged) ownership record.
  await tileMenu(page, 1, 'Suppress');
  assert.equal(await tile(page, 1).getAttribute('data-status'), 'suppressed');
  assert.deepEqual(await bodies(page), ['f1']);
  await waitStatuses(page, ['stale']);
  assert.deepEqual(await swatches(page, 1), [], 'a step outside the model owns no visible body');
  assert.equal(JSON.stringify((await assembly(page)).owners), owners, 'suppression never rewrites component ownership');
  await tileMenu(page, 1, 'Unsuppress');
  assert.deepEqual(await bodies(page), ['f1', 'f2']);
  await waitStatuses(page, ['current']);
  assert.deepEqual(await swatches(page, 1), [frame]);

  // Delete: the analysis stays stale, a later body never inherits the old component or the old analysis, and Undo restores both.
  await tile(page, 1).focus();
  await page.keyboard.press('Delete');
  await page.locator('#timeline-delete').waitFor({ state: 'visible' });
  assert.equal(await page.locator('#timeline-delete-dependents li').count(), 0);
  await page.locator('#timeline-delete-choices button').first().click();
  await featureCount(page, 1);
  await settled(page);
  await waitStatuses(page, ['stale']);
  await box(page, { x: 80, count: 2 });
  assert.equal((await features(page))[1].id, 'f3', 'the deleted step id is never reused');
  assert.deepEqual(await bodies(page), ['f1', 'f3']);
  assert.deepEqual(await swatches(page, 1), ['root'], 'the new body is in the root component, not in the deleted step\'s component');
  assert.equal(JSON.stringify((await assembly(page)).owners), owners, 'the new body did not inherit ownership');
  await waitStatuses(page, ['stale']);
  await page.locator('#undo').click();
  await featureCount(page, 1);
  await page.locator('#undo').click();
  await featureCount(page, 2);
  await settled(page);
  assert.deepEqual(await bodies(page), ['f1', 'f2']);
  await waitStatuses(page, ['current']);
  assert.deepEqual(await swatches(page, 1), [frame], 'Undo restores the step with its component');
}

// 3. Component metadata is part of the global history while the marker is rolled back: Undo and Redo restore it at the marker you left.
export async function exerciseInspectTimelineComponents(page, mode) {
  await ready(page);
  await box(page, { x: 0, count: 1 });
  await box(page, { x: 40, count: 2 });
  await page.locator('.body-row[data-body=f2]').click();
  await page.locator('#component-new').click();
  await waitComponents(page, 2);
  const frame = (await assembly(page)).components.find((c) => c.id !== 'root').id;
  const originalName = (await assembly(page)).components.find((c) => c.id === frame).name;
  const start = JSON.stringify(await features(page));
  await page.keyboard.press('Escape');

  await roll(page, 'back', 1);
  assert.equal(await tile(page, 1).getAttribute('data-status'), 'future');
  await comp(page, frame).locator('.component-name').focus();
  await page.keyboard.press('F2');
  await page.locator('#component-dialog input[name=value]').fill('Frame');
  await page.keyboard.press('Enter');
  await page.waitForFunction(([id, text]) => JSON.parse(document.querySelector('#status').dataset.assembly).components.find((c) => c.id === id).name === text, [frame, 'Frame']);
  assert.equal(await position(page), 1, 'a metadata edit leaves the marker where it was');
  assert.deepEqual(await bodies(page), ['f1']);
  assert.equal(JSON.stringify(await features(page)), start, 'component metadata never edits features');

  await page.locator('#undo').click();
  await page.waitForFunction(([id, text]) => JSON.parse(document.querySelector('#status').dataset.assembly).components.find((c) => c.id === id).name === text, [frame, originalName]);
  await settled(page, 1);
  assert.deepEqual(await bodies(page), ['f1'], 'Undo of a metadata edit keeps the rolled-back model');
  assert.equal(await page.locator('#redo').isEnabled(), true);
  await page.locator('#redo').click();
  await page.waitForFunction(([id, text]) => JSON.parse(document.querySelector('#status').dataset.assembly).components.find((c) => c.id === id).name === text, [frame, 'Frame']);
  await settled(page, 1);
  assert.deepEqual(await bodies(page), ['f1']);

  // Later, with the marker at the end, Undo still reverses exactly that metadata step (and restores the marker it was made at).
  await roll(page, 'end', 2);
  assert.deepEqual(await bodies(page), ['f1', 'f2']);
  await page.locator('#undo').click();
  await page.waitForFunction(([id, text]) => JSON.parse(document.querySelector('#status').dataset.assembly).components.find((c) => c.id === id).name === text, [frame, originalName]);
  await settled(page);
  assert.equal(JSON.stringify(await features(page)), start, 'Undo of metadata never touches the features');
  assert.equal((await assembly(page)).owners.find((o) => o.body === 'f2').component, frame, 'ownership is untouched');
}

// 4. Inserting an asset at a rolled-back marker is one history step for geometry and ownership, future steps are preserved, and the asset
// is a timeline step of its own kind (never opened in a primitive editor, never losing its name).
export async function exerciseInspectTimelineAssets(page, mode) {
  await ready(page);
  await box(page, { x: 0, count: 1 });
  await box(page, { x: 40, count: 2 });
  await roll(page, 'back', 1);
  await page.locator('#insert-menu-button').click();
  await page.locator('#insert-menu-washer').click();
  await page.waitForSelector('#asset-panel:not([hidden])');
  await assertTimelineLocked(page, 'an asset command');
  for (const [i, value] of [10, 10, 10].entries()) await page.locator(`#asset-panel input[data-origin="${i}"]`).fill(String(value));
  for (const [i, value] of [0, 0, 1].entries()) await page.locator(`#asset-panel input[data-axis="${i}"]`).fill(String(value));
  await page.waitForFunction(() => { const d = JSON.parse(document.querySelector('#viewport').dataset.asset || 'null'); return d && d.ready && !d.busy; }, null, { timeout: 120000 });
  assert.equal((await features(page)).length, 2, 'the preview is not a feature');
  await page.locator('#asset-ok').click();
  await featureCount(page, 3);
  await settled(page, 2);
  assert.deepEqual((await features(page)).map((f) => f.id), ['f1', 'f3', 'f2'], 'the asset sits at the marker and the future step is preserved');
  assert.equal((await features(page))[1].type, 'fastener');
  assert.equal(await tile(page, 2).getAttribute('data-status'), 'future');
  assert.deepEqual(await bodies(page), ['f1', 'f3']);
  const tree = await assembly(page);
  assert.equal(tree.components.length, 2, 'the new body got its own component in the same step');
  assert.ok(tree.owners.some((o) => o.body.startsWith('f3')));
  const withAsset = JSON.stringify(await features(page));
  const withTree = JSON.stringify(tree);

  await page.locator('#undo').click();
  await featureCount(page, 2);
  await settled(page, 1);
  assert.deepEqual((await features(page)).map((f) => f.id), ['f1', 'f2']);
  assert.equal((await assembly(page)).components.length, 1, 'one Undo removes geometry and component together');
  assert.deepEqual(await bodies(page), ['f1']);
  await page.locator('#redo').click();
  await featureCount(page, 3);
  await settled(page, 2);
  assert.equal(JSON.stringify(await features(page)), withAsset);
  assert.equal(JSON.stringify(await assembly(page)), withTree, 'Redo restores the same component');

  // The asset opens its own panel, never a primitive editor.
  await tile(page, 1).dblclick();
  await page.waitForSelector('#asset-panel:not([hidden])');
  assert.equal(await page.locator('#box-ok').isVisible(), false);
  assert.equal(await statusData(page, 'tool'), 'idle');
  await page.keyboard.press('Escape');
  await page.waitForSelector('#asset-panel', { state: 'hidden' });
  assert.equal(JSON.stringify(await features(page)), withAsset);
  // Escape during an in-flight asset preview cancels it by restarting the kernel worker (editor.cancel ->
  // kernel.cancel); the timeline stays locked until OCCT is ready again, so wait before using it.
  await settled(page);

  // Its name is its identity: it can be renamed, never cleared.
  const original = (await features(page))[1].name;
  assert.ok(original);
  await tile(page, 1).focus();
  await page.keyboard.press('F2');
  assert.equal(await page.locator('#timeline-rename-input').inputValue(), original);
  await page.locator('#timeline-rename-input').fill('');
  await page.keyboard.press('Enter');
  await settled(page);
  assert.equal((await features(page))[1].name, original, 'a blank name is ignored for an asset');
  assert.equal(await tile(page, 1).getAttribute('data-status'), 'active');
  await tile(page, 1).focus();
  await page.keyboard.press('F2');
  await page.locator('#timeline-rename-input').fill('Shim');
  await page.keyboard.press('Enter');
  await settled(page);
  assert.equal((await features(page))[1].name, 'Shim');
  assert.equal(await tile(page, 1).getAttribute('data-status'), 'active');

  // Suppressing it removes its body; the component keeps its ownership record and Unsuppress brings the body back.
  await tileMenu(page, 1, 'Suppress');
  assert.deepEqual(await bodies(page), ['f1']);
  assert.equal(JSON.stringify((await assembly(page)).owners), JSON.stringify(tree.owners));
  await tileMenu(page, 1, 'Unsuppress');
  assert.deepEqual(await bodies(page), ['f1', 'f3']);

  // A future asset step edits from its tile: the marker first rolls over it.
  await roll(page, 'start', 0);
  assert.deepEqual(await bodies(page), []);
  await tile(page, 1).dblclick();
  await page.waitForSelector('#asset-panel:not([hidden])');
  await settled(page);
  assert.equal(await position(page), 2, 'editing a future step rolls the marker over it');
  await page.keyboard.press('Escape');
  await page.waitForSelector('#asset-panel', { state: 'hidden' });
}

// 5. A two-size fillet is ordinary model geometry for Inspect and for the timeline. Measure, Center of Mass, Section and the curvature map answer
// about the true elliptical blend; the outline drawn along its edges is display only (never a pick target, never a model triangle); a retained
// analysis follows the round through the rollback marker, Undo/Redo and Suppress. Real pointer, keyboard and menu input; read-only data-* hooks.
const outlineSegments = async (page) => Number(await page.locator('canvas').getAttribute('data-round-outline'));
const quarterArc = (a, b) => { const n = 4000; let sum = 0; for (let i = 0; i < n; i++) { const t = (i + 0.5) * Math.PI / 2 / n; sum += Math.hypot(a * Math.sin(t), b * Math.cos(t)); } return sum * Math.PI / 2 / n; };
// A 20 x 20 x 10 box from the origin, its top edge on the x = 20 side rounded by `a` along the top and `b` down the wall (round-section.js).
function expectedRound(a, b) {
  const length = 20;
  const removed = a * b * (1 - Math.PI / 4);
  const quarter = [4 * a / (3 * Math.PI), 4 * b / (3 * Math.PI)];
  const rectangle = [20 - a / 2, 10 - b / 2];
  const centre = [20 - a, 10 - b];
  const removedCentre = [0, 1].map((axis) => (a * b * rectangle[axis] - (Math.PI * a * b / 4) * (centre[axis] + quarter[axis])) / removed);
  const volume = 4000 - removed * length;
  return {
    volume, arc: quarterArc(a, b),
    center: [(4000 * 10 - removed * length * removedCentre[0]) / volume, 10, (4000 * 5 - removed * length * removedCentre[1]) / volume],
    cut: (z) => length * ((20 - a) + a * Math.sqrt(1 - ((z - (10 - b)) / b) ** 2)),
  };
}
async function roundTopEdge(page, a, b, count) {
  const at = (await createProjector(page))([20, 10, 10]);
  await page.mouse.move(at.x + 4, at.y);
  await page.mouse.move(at.x, at.y);
  await page.mouse.click(at.x, at.y);
  await page.waitForFunction(() => JSON.parse(document.querySelector('#viewport').dataset.edges).length === 1, null, { timeout: 15000 });
  await page.keyboard.press('f');
  await page.locator('#round-panel').waitFor({ state: 'visible' });
  await page.getByLabel('Radius A', { exact: true }).fill(String(a));
  await page.getByLabel('Radius B', { exact: true }).fill(String(b));
  await page.getByLabel('Radius B', { exact: true }).blur();
  await ready(page);
  await page.locator('#round-ok').click();
  await featureCount(page, count);
  await page.mouse.move(8, 8);
}
// Measure, geometry mode: a real hover then click at a world point; returns the published rows of the one selected face.
async function measureFace(page, point) {
  const at = (await createProjector(page))(point);
  await page.mouse.move(at.x - 3, at.y - 2);
  await page.mouse.move(at.x, at.y);
  await page.mouse.click(at.x, at.y);
  await page.waitForFunction(() => { const m = JSON.parse(document.querySelector('#viewport').dataset.measure); return m.selection.length === 1 && m.rows['s1.type'] && m.rows['s1.area']; }, null, { timeout: 15000 });
  const state = JSON.parse(await page.locator('#viewport').getAttribute('data-measure'));
  assert.deepEqual(state.selection, ['Face · Body1']);
  await page.locator('#measure-clear').click();
  return state.rows;
}
// Measure prints three decimals; the numeric analyses are exact to far less than the tolerances below.
const within = (actual, expected, tolerance, message) => assert.ok(Math.abs(actual - expected) <= tolerance, `${message}: ${actual} vs ${expected}`);
const mm2 = (text) => Number.parseFloat(text);
// The elliptical tool is built numerically (about 1e-4 mm³ from the closed form), so volumes are compared to one part in 1e5.
const volumeIs = (page, expected) => page.waitForFunction((v) => { const s = document.querySelector('#status'); return s.dataset.state === 'ready' && Math.abs(Number(s.dataset.volume) - v) < v * 1e-5; }, expected, { timeout: 60000 });

export async function exerciseInspectTimelineRounds(page, mode) {
  await ready(page);
  const want = expectedRound(4, 2);
  await box(page, { x: 0, count: 1 });
  assert.equal(await outlineSegments(page), 0, 'a plain box has no round outline');
  await roundTopEdge(page, 4, 2, 2);
  assert.equal((await features(page))[1].size2, 2, 'the round keeps its second size');
  await volumeIs(page, want.volume);
  const roundedTriangles = await triangles(page);
  assert.ok(Number(roundedTriangles) > 12, 'the blend is tessellated into model triangles');
  assert.ok(await outlineSegments(page) > 0, 'the blend and the flat face beside it are outlined');
  await box(page, { x: 40, count: 3 });
  const bothTriangles = await triangles(page);
  assert.equal(Number(bothTriangles), Number(roundedTriangles) + 12, 'the outline adds no model triangles');
  const outline = await outlineSegments(page);
  const model = JSON.stringify(await features(page));
  const unchanged = async (what) => {
    assert.equal(await triangles(page), bothTriangles, `${what}: canonical triangle count`);
    assert.equal(await outlineSegments(page), outline, `${what}: the outline is unchanged`);
    assert.equal(JSON.stringify(await features(page)), model, `${what}: Inspect never edits the model`);
  };

  // Measure: the pick resolves to the model's own faces. The blend is one extruded face of the true elliptical arc; the flat top beside
  // the outline is still the flat top; in Bodies mode a click exactly on the outline is one body, not a line.
  // An edge chosen for rounding shows its two handles; they leave the screen (and its pointer) while Measure owns the pointer.
  const edgeAt = (await createProjector(page))([60, 10, 10]);
  await page.mouse.move(edgeAt.x + 4, edgeAt.y);
  await page.mouse.move(edgeAt.x, edgeAt.y);
  await page.mouse.click(edgeAt.x, edgeAt.y);
  await page.waitForFunction(() => JSON.parse(document.querySelector('#viewport').dataset.edges).length === 1, null, { timeout: 15000 });
  assert.equal(await page.locator('#round-gizmo').isVisible(), true, 'the handles are up for the chosen edge');
  await page.keyboard.press('i');
  await page.waitForFunction(() => JSON.parse(document.querySelector('#viewport').dataset.measure || 'null')?.topology === 'ready');
  await page.waitForFunction(() => JSON.parse(document.querySelector('#viewport').dataset.edges).length === 0, null, { timeout: 15000 });
  assert.equal(await page.locator('#round-gizmo').isHidden(), true, 'Measure hides the Fillet / Chamfer handles');
  await page.waitForFunction(() => JSON.parse(document.querySelector('#viewport').dataset.measure).selection.length === 1, null, { timeout: 15000 });
  assert.deepEqual(JSON.parse(await page.locator('#viewport').getAttribute('data-measure')).selection, ['Edge · Body2'], 'Measure starts from the chosen edge');
  await page.locator('#measure-clear').click();
  const blend = await measureFace(page, [20 - 4 * (1 - Math.SQRT1_2), 10, 10 - 2 * (1 - Math.SQRT1_2)]);
  assert.equal(blend['s1.type'], 'Extruded face');
  within(mm2(blend['s1.area']), 20 * want.arc, 2e-3, 'the blend face area is the length times the exact quarter-ellipse arc');
  const top = await measureFace(page, [12, 10, 10]);
  assert.equal(top['s1.type'], 'Planar face');
  within(mm2(top['s1.area']), 20 * 16, 2e-3, 'the flat top left beside the blend');
  await page.locator('#measure-mode').selectOption('body');
  assert.deepEqual(await measurePick(page, [16, 10, 10], 1), ['Body1'], 'a click on the outline picks the body');
  await page.locator('#measure-clear').click();
  assert.deepEqual(await measurePick(page, [8, 10, 10], 1), ['Body1']);
  await unchanged('Measure');
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => document.querySelector('#status').dataset.measuring === undefined);

  // Center of Mass, Section and the curvature map answer about the same blend.
  near(await centerOfMass(page, 'f1'), want.center, 'the centre of mass of the rounded body');
  await page.locator('#solid-analysis-ok').click();
  await waitStatuses(page, ['current']);
  const flat = await section(page, 5);
  within(flat[0].area, 400, 1e-6, 'a section below the blend is the whole 20 x 20 square');
  await page.locator('#section-offset').fill('9.5');
  await page.locator('#section-offset').blur();
  await complete(page);
  const cut = (await snapshot(page)).section;
  within(cut.find((face) => face.body === 'f1').area, want.cut(9.5), 1e-4, 'a section through the blend follows the ellipse');
  await page.keyboard.press('Escape');
  await openAnalysis(page, 'curvatureMap');
  await page.locator('#analysis-select-all').click();
  await complete(page);
  const curvature = (await snapshot(page)).result;
  assert.equal(curvature.faces, 13, 'seven faces for the rounded box and six for the other');
  assert.deepEqual(curvature.gaussianRange, [0, 0], 'an extruded blend has no Gaussian curvature');
  await page.locator('#solid-analysis-ok').click();
  await waitStatuses(page, ['current', 'current']);
  await unchanged('the analyses');

  // Rollback: before the round the same body is the plain box and the retained analysis is stale; the marker's return recovers it.
  await roll(page, 'back', 2);
  await roll(page, 'back', 1);
  assert.equal(await outlineSegments(page), 0, 'the outline follows the model on screen');
  assert.equal(await triangles(page), '12');
  await volumeIs(page, 4000);
  // The curvature map named both bodies and the second is outside the model; the centre of mass names only the first, which is worked out again.
  await waitStatuses(page, ['current', 'stale']);
  near(await snapshotOfRow(page, 0), [10, 10, 5], 'the retained centre of mass follows the plain box');
  await roll(page, 'end', 3);
  await waitStatuses(page, ['current', 'current']);
  near(await snapshotOfRow(page, 0), want.center, 'the retained analysis recovers at the marker');
  await unchanged('the marker return');

  // Undo and Redo of the round and the body after it; Suppress and Unsuppress.
  await page.locator('#undo').click();
  await featureCount(page, 2);
  await page.locator('#undo').click();
  await featureCount(page, 1);
  await settled(page);
  assert.equal(await outlineSegments(page), 0);
  await waitStatuses(page, ['current', 'stale']);
  await page.locator('#redo').click();
  await featureCount(page, 2);
  await page.locator('#redo').click();
  await featureCount(page, 3);
  await settled(page);
  await waitStatuses(page, ['current', 'current']);
  near(await snapshotOfRow(page, 0), want.center, 'Redo recovers the retained centre of mass');
  await unchanged('Redo');
  await tileMenu(page, 1, 'Suppress');
  assert.equal(await outlineSegments(page), 0, 'a suppressed round leaves no outline');
  await volumeIs(page, 8000);
  await waitStatuses(page, ['current', 'current']);
  near(await snapshotOfRow(page, 0), [10, 10, 5], 'with the round suppressed the retained centre of mass is the plain box\'s');
  await tileMenu(page, 1, 'Unsuppress');
  await waitStatuses(page, ['current', 'current']);
  near(await snapshotOfRow(page, 0), want.center, 'Unsuppress brings the rounded centre back');
  await volumeIs(page, want.volume + 4000);
  await unchanged('Unsuppress');
}
