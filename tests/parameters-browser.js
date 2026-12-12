// Change Parameters through the real UI with real pointer and keyboard input against the real CAD worker: the Parameters dialog
// (add with live validation, edit, refusals, circular references, delete refused while used, model parameters, timeline highlight),
// expressions typed into the Box, profile Extrude, sketch dimension, Hole, Fillet and Pattern fields with their fx indication, a
// parameter change rebuilding the model as one Undo step, a handle drag replacing an expression, a timeline re-edit showing the
// expression, and Save / reopen keeping everything.
import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createProjector } from './projection.js';
import { boxFeature, rectangle } from './sketch-fixtures.js';
import { parseProject } from '../src/project.js';
import { handleBox } from './handle-box.js';
import { onlyIn } from './message-places.js';

const PI = Math.PI;
const FILLET = 1 - PI / 4;
const status = (page) => page.locator('#status');
const read = async (page, key) => JSON.parse((await status(page).getAttribute(`data-${key}`)) ?? 'null');
const features = async (page) => (await read(page, 'features')) ?? [];
const tiles = (page) => page.locator('.timeline-feature');
const idle = (page, count) => page.waitForFunction((n) => {
  const s = document.querySelector('#status');
  return s.dataset.state === 'ready' && s.dataset.editing !== 'true' && !s.dataset.creating && !s.dataset.rounding && !s.dataset.pattering && JSON.parse(s.dataset.features ?? '[]').length === n;
}, count, { timeout: 90000 });
const volume = (page, want, tolerance = 0.05) => page.waitForFunction(([v, t]) => {
  const s = document.querySelector('#status');
  return s.dataset.state === 'ready' && Math.abs(Number(s.dataset.volume) - v) < t;
}, [want, tolerance], { timeout: 90000 }).catch(async (error) => { throw new Error(`volume ${await status(page).getAttribute('data-volume')} is not ${want}: ${error.message}`); });
const previewVolume = (page, want, tolerance = 0.05) => page.waitForFunction(([v, t]) => {
  const s = document.querySelector('#status');
  return s.dataset.state === 'ready' && s.dataset.previewFeature && Math.abs(Number(s.dataset.previewVolume) - v) < t;
}, [want, tolerance], { timeout: 90000 });
const projectPoint = async (page, point) => (await createProjector(page))(point);
const clickWorld = async (page, point) => { const p = await projectPoint(page, point); await page.mouse.move(p.x - 3, p.y); await page.mouse.move(p.x, p.y); await page.mouse.click(p.x, p.y); };
const badge = (page, selector) => page.locator(`${selector} + .fx-badge`);
const note = (page) => page.locator('#parameters-note');
const row = (page, name) => page.locator(`#parameters-body tr[data-param="${name}"]`).first();
const expressionOf = (page, name) => page.getByLabel(`Expression of ${name}`, { exact: true }).first();
async function noteSays(page, pattern) {
  await page.waitForFunction((source) => { const n = document.querySelector('#parameters-note'); return !n.hidden && new RegExp(source).test(n.textContent); }, pattern.source, { timeout: 90000 })
    .catch(async (error) => { throw new Error(`note "${await note(page).textContent()}" does not match ${pattern}: ${error.message}`); });
}
async function setExpression(page, name, text) {
  const input = expressionOf(page, name);
  await input.click();
  await input.fill(text);
  await input.press('Enter');
}
async function dragBy(page, locator, [dx, dy]) {
  // The handle layer is redrawn (its elements replaced) on every viewport render: measure an element that is on the page.
  const box = await handleBox(locator);
  const x = box.x + box.width / 2, y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  for (let step = 1; step <= 8; step++) await page.mouse.move(x + dx * step / 8, y + dy * step / 8);
  await page.mouse.up();
}
let directory = null;
async function openFile(page, path, count, name) {
  const chooser = page.waitForEvent('filechooser');
  const accept = (dialog) => { void dialog.accept().catch(() => {}); };
  page.once('dialog', accept);
  await page.locator('#file-menu-button').click();
  await page.locator('#file-open').click();
  await (await chooser).setFiles(path);
  await page.waitForFunction((n) => document.querySelector('#status').dataset.project === n, name, { timeout: 60000 });
  await idle(page, count);
  page.off('dialog', accept);
}

export async function exerciseParameters(page) {
  directory ??= await mkdtemp(join(tmpdir(), 'foundry-parameters-'));
  // A 40 × 40 × 20 box, and a 20 × 10 sketch rectangle (dimensions c5 = 20 on the bottom, c6 = 10 on the right) extruded 5.
  const sketch = rectangle(20, 10, { id: 'f2', u: -10, v: 30 });
  sketch.constraints.push({ id: 'c5', type: 'length', line: 'e1', value: 20 }, { id: 'c6', type: 'length', line: 'e2', value: 10 });
  const start = [boxFeature({ id: 'f1', u: -20, v: -20, length: 40, width: 40, height: 20 }), sketch,
    { id: 'f3', type: 'profile-extrude', sketch: 'f2', profiles: ['e1+e2+e3+e4'], operation: 'new', distance: 5 }];
  const file = join(directory, 'Params.foundry.json');
  await writeFile(file, JSON.stringify({ format: 'idea-foundry-project', version: 5, app: 'test', name: 'Params', savedAt: new Date().toISOString(), summary: { steps: 3 }, document: { features: start } }));
  await openFile(page, file, 3, 'Params');
  await volume(page, 32000 + 1000);

  // ---- The dialog: Modify > Change Parameters, add user parameters with live validation -------------------------------------------
  await page.locator('#modify-menu-button').click();
  const item = page.locator('#modify-menu-parameters');
  assert.match(await item.getAttribute('title'), /Change Parameters/);
  assert.equal(await item.locator('use').getAttribute('href'), '#i-parameters', 'the menu item has its icon');
  await item.click();
  await page.locator('#parameters-panel').waitFor({ state: 'visible' });
  assert.deepEqual(await page.locator('#parameters-table thead th').allTextContents(), ['Parameter', 'Name', 'Unit', 'Expression', 'Value', 'Comments']);
  assert.deepEqual(await page.locator('#parameters-body tr.param-group th').allTextContents(), ['User Parameters (0)', 'Model Parameters (6)']);
  assert.deepEqual(await page.locator('#parameters-body tr.param-feature th').allTextContents(), ['Box 1', 'Sketch 1', 'Extrude 1']);
  assert.deepEqual(await page.locator('#parameters-body tr[data-kind="model"] td[data-cell="name"]').allTextContents(), ['d1', 'd2', 'd3', 'd4', 'd5', 'd6'], 'every numeric input, named in creation order');
  const add = async (name, expression, unit = 'mm') => {
    await page.locator('#parameters-add').click();
    await page.locator('#parameters-new').waitFor({ state: 'visible' });
    await page.locator('#parameters-new-name').fill(name);
    await page.locator('#parameters-new-unit').selectOption(unit);
    await page.locator('#parameters-new-expression').fill(expression);
    await page.locator('#parameters-new-ok').click();
    await row(page, name).waitFor({ state: 'visible', timeout: 30000 });
  };
  await page.locator('#parameters-add').click();
  await page.locator('#parameters-new-name').fill('2w');
  assert.equal(await page.locator('#parameters-new-name').getAttribute('aria-invalid'), 'true');
  assert.match(await page.locator('#parameters-new-value').textContent(), /not a valid name/);
  assert.equal(await page.locator('#parameters-new-ok').isDisabled(), true, 'an invalid name cannot be added');
  await page.locator('#parameters-new-name').fill('w');
  await page.locator('#parameters-new-expression').fill('40 +');
  assert.match(await page.locator('#parameters-new-value').textContent(), /ends too early/, 'the expression is checked as it is typed');
  await page.locator('#parameters-new-expression').fill('40');
  assert.equal(await page.locator('#parameters-new-value').textContent(), '= 40 mm');
  await page.locator('#parameters-new-cancel').click();
  await add('w', '40');
  await add('h', '10 mm');
  await add('n', '2', '');
  assert.deepEqual((await read(page, 'features')).length, 3);
  assert.equal(await row(page, 'n').locator('td[data-cell="value"]').textContent(), '2');

  // Collapsed to its title bar, the dialog stays open beside the model while the commands are used.
  const collapse = async (on) => {
    if ((await page.locator('#parameters-collapse').getAttribute('aria-expanded')) === String(on)) await page.locator('#parameters-collapse').click();
    await page.waitForFunction((want) => document.querySelector('#parameters-panel').hasAttribute('data-collapsed') === want, on, { timeout: 10000 });
  };
  await collapse(true);

  // ---- Box: an expression in the Length field, with the fx indication ---------------------------------------------------------------
  await tiles(page).nth(0).dblclick();
  await page.waitForFunction(() => document.querySelector('#status').dataset.editing === 'true', null, { timeout: 30000 });
  await page.locator('#panel-length').fill('w +');
  await badge(page, '#panel-length').waitFor({ state: 'visible' });
  assert.match(await badge(page, '#panel-length').textContent(), /^fx: .*ends too early/);
  assert.equal(await page.locator('#panel-length').getAttribute('aria-invalid'), 'true');
  await page.locator('#panel-length').fill('w');
  await page.waitForFunction(() => document.querySelector('#panel-length + .fx-badge')?.textContent === 'fx: 40 mm', null, { timeout: 10000 });
  assert.equal(await page.locator('#panel-length').evaluate((input) => input.classList.contains('has-expression')), true);
  await page.locator('#panel-height').fill('40 / 2');
  await previewVolume(page, 40 * 40 * 20 + 1000);
  await page.keyboard.press('Enter');
  await idle(page, 3);
  let list = await features(page);
  assert.deepEqual([list[0].length, list[0].height, list[0].expressions], [40, 20, { length: 'w', height: '40 / 2' }]);

  // ---- Profile Extrude distance and a sketch dimension ------------------------------------------------------------------------------
  await tiles(page).nth(2).dblclick();
  await page.locator('#extrude-panel').waitFor({ state: 'visible' });
  await page.locator('#extrude-distance').fill('h / 2');
  await badge(page, '#extrude-distance').waitFor({ state: 'visible' });
  assert.equal(await badge(page, '#extrude-distance').textContent(), 'fx: 5 mm');
  await page.locator('#extrude-ok').click();
  await page.locator('#extrude-panel').waitFor({ state: 'hidden' });
  await idle(page, 3);
  assert.deepEqual((await features(page))[2].expressions, { distance: 'h / 2' });
  await tiles(page).nth(1).dblclick();
  await page.locator('.sk-dimension[data-dimension="c5"]').waitFor({ state: 'visible', timeout: 30000 });
  await page.locator('.sk-dimension[data-dimension="c5"]').dblclick();
  const edit = page.getByLabel('Edit dimension value', { exact: true });
  await edit.fill('w / 2');
  await edit.press('Enter');
  await page.waitForFunction(() => { const label = document.querySelector('.sk-dimension[data-dimension="c5"]'); return label?.firstChild?.textContent === 'fx: 20 mm' && label.dataset.expression === 'w / 2'; }, null, { timeout: 10000 });
  await page.getByRole('button', { name: 'Finish Sketch', exact: true }).click();
  await page.waitForFunction(() => !document.querySelector('#viewport').dataset.sketchPhase, null, { timeout: 30000 });
  await idle(page, 3);
  assert.deepEqual((await features(page))[1].expressions, { 'dim.c5': 'w / 2' });
  await volume(page, 33000);

  // ---- Changing a user parameter rebuilds every dependent once, as one Undo step -----------------------------------------------------
  await collapse(false);
  await setExpression(page, 'w', '50');
  await noteSays(page, /^w = 50\./);
  // Box 50 × 40 × 20; the sketch's bottom is now 25, extruded 5.
  await volume(page, 40000 + 25 * 10 * 5);
  list = await features(page);
  assert.deepEqual([list[0].length, list[1].constraints.find((c) => c.id === 'c5').value], [50, 25]);
  await page.locator('#undo').click();
  await volume(page, 33000);
  await page.waitForFunction(() => document.querySelector('[aria-label="Expression of w"]')?.value === '40', null, { timeout: 10000 });
  await page.locator('#redo').click();
  await volume(page, 41250);

  // ---- Hole, Fillet and Pattern fields --------------------------------------------------------------------------------------------
  await collapse(true);
  await page.locator('#tool-hole').click();
  await page.locator('#create-panel').waitFor({ state: 'visible' });
  await clickWorld(page, [10, 5, 20]);
  await page.locator('#create-drill').selectOption('flat');
  await page.locator('#create-diameter').fill('h / 2');
  await page.locator('#create-depth').fill('h');
  await badge(page, '#create-diameter').waitFor({ state: 'visible' });
  assert.equal(await badge(page, '#create-diameter').textContent(), 'fx: 5 mm');
  const hole = (n, h) => n * PI * (h / 4) ** 2 * h;
  await previewVolume(page, 41250 - hole(1, 10), 0.1);
  await page.locator('#create-ok').click();
  await idle(page, 4);
  assert.deepEqual((await features(page))[3].expressions, { diameter: 'h / 2', depth: 'h' });
  // Fillet the front top edge (y = -20, z = 20, 50 long).
  const near = await projectPoint(page, [0, -20, 20]);
  await page.mouse.move(near.x + 4, near.y);
  await page.mouse.move(near.x, near.y);
  await page.waitForFunction(() => document.querySelector('#viewport').dataset.preselectEdge !== '', null, { timeout: 10000 });
  await page.mouse.click(near.x, near.y);
  await page.waitForFunction(() => JSON.parse(document.querySelector('#viewport').dataset.edges).length === 1, null, { timeout: 10000 });
  await page.locator('#tool-round').click();
  await page.waitForFunction(() => document.querySelector('#status').dataset.rounding === 'true', null, { timeout: 10000 });
  await page.getByLabel('Radius A', { exact: true }).fill('h / 5');
  await badge(page, '#round-size').waitFor({ state: 'visible' });
  const fillet = (r) => FILLET * r * r * 50;
  await previewVolume(page, 41250 - hole(1, 10) - fillet(2), 0.1);
  await page.keyboard.press('Enter');
  await idle(page, 5);
  assert.deepEqual((await features(page))[4].expressions, { size: 'h / 5' });
  // Solid Pattern repeats the hole: n along X, w / 5 apart.
  await page.locator('#tool-pattern').click();
  await page.locator('#pattern-panel').waitFor({ state: 'visible' });
  await page.locator('#pattern-object-type').selectOption('features');
  await tiles(page).nth(3).click();
  await page.locator('#pattern-dir1-count').fill('n');
  await page.locator('#pattern-dir1-spacing').fill('w / 5');
  await badge(page, '#pattern-dir1-count').waitFor({ state: 'visible' });
  assert.equal(await badge(page, '#pattern-dir1-count').textContent(), 'fx: 2');
  await previewVolume(page, 41250 - hole(2, 10) - fillet(2), 0.1);
  await page.locator('#pattern-ok').click();
  await page.locator('#pattern-panel').waitFor({ state: 'hidden' });
  await idle(page, 6);
  assert.deepEqual((await features(page))[5].expressions, { 'directions.0.count': 'n', 'directions.0.spacing': 'w / 5' });
  await volume(page, 41250 - hole(2, 10) - fillet(2), 0.1);

  // h drives the extrude, both holes and the fillet: one change, one rebuild, one Undo step.
  await collapse(false);
  await setExpression(page, 'h', '12 mm');
  await noteSays(page, /^h = 12 mm\./);
  // The box 50 × 40 × 20, the extrude 25 × 10 × 6, two Ø6 × 12 holes and an R2.4 fillet 50 long.
  const twelve = 50 * 40 * 20 + 25 * 10 * 6 - hole(2, 12) - fillet(2.4);
  await volume(page, twelve, 0.1);
  await page.locator('#undo').click();
  await volume(page, 41250 - hole(2, 10) - fillet(2), 0.1);
  await page.locator('#redo').click();
  await volume(page, twelve, 0.1);
  const accepted = JSON.stringify(await features(page));
  const acceptedVolume = await status(page).getAttribute('data-volume');

  // ---- Refusals: a value that breaks a downstream feature, a circular reference, deleting a parameter in use --------------------------
  await setExpression(page, 'n', '0');
  await noteSays(page, /Pattern 1: .*quantity must be 1–100.*Nothing was changed/);
  // In the panel's note only: not the canvas notice or the status line as well (docs/MESSAGES.md).
  await onlyIn(page, '#parameters-note', /quantity must be 1–100/, { timeout: 10000 });
  // The same refusal arriving after the panel was closed (Close while the change was being built: the engine's reply is held until
  // then): the canvas notice says it, once; it is not lost in the closed panel's note.
  await page.evaluate(() => { window.__holdNext = true; });
  await setExpression(page, 'n', '101');
  await page.waitForFunction(() => Boolean(window.__held), null, { timeout: 30000 });
  await page.locator('#parameters-close').click();
  await page.locator('#parameters-panel').waitFor({ state: 'hidden' });
  await page.evaluate(() => { const held = window.__held; window.__held = null; held.worker.dispatchEvent(new MessageEvent('message', { data: held.data })); });
  await onlyIn(page, '#canvas-notice', /quantity must be 1–100/, { timeout: 30000 });
  await page.locator('#canvas-notice button[data-action="dismiss"]').click();
  await page.locator('#modify-menu-button').click();
  await page.locator('#modify-menu-parameters').click();
  await page.locator('#parameters-panel').waitFor({ state: 'visible' });
  // A longer box moves the edge the fillet was made on: the fillet finds it again by name (docs/TOPOLOGY_NAMING.md) and follows it,
  // so the change is accepted: the box 60 × 40 × 20, the extrude 30 × 10 × 6, the two holes and the R2.4 fillet now 60 long. Undo
  // puts the accepted state back. (No parameter of this model removes that edge, so there is no refusal for the fillet.)
  await setExpression(page, 'w', '60');
  await noteSays(page, /^w = 60\./);
  await volume(page, 60 * 40 * 20 + 30 * 10 * 6 - hole(2, 12) - FILLET * 2.4 * 2.4 * 60, 0.1);
  assert.equal((await features(page))[0].length, 60);
  assert.equal(await page.locator('.timeline-feature[data-status="error"]').count(), 0, 'the fillet still builds');
  await page.locator('#undo').click();
  await volume(page, twelve, 0.1);
  assert.equal(JSON.stringify(await features(page)), accepted, 'Undo restores the accepted state');
  await setExpression(page, 'w', 'd1 / 2');
  await noteSays(page, /Circular reference: w → d1 → w/);
  await page.getByRole('button', { name: 'Delete h', exact: true }).click();
  await noteSays(page, /"h" is used by Extrude 1 \(d6\), Hole 1 \(d\d+, d\d+\), Round 1 \(d\d+\)/);
  assert.equal(JSON.stringify(await features(page)), accepted, 'every refusal leaves the document untouched');
  assert.equal(await status(page).getAttribute('data-volume'), acceptedVolume);

  // ---- Model parameters: edited in the table; selecting one selects its feature on the timeline --------------------------------------
  const modelHeight = page.locator('#parameters-body tr[data-kind="model"][data-feature="f1"]').nth(2);
  assert.equal(await modelHeight.locator('td[data-cell="name"]').textContent(), 'd3');
  assert.equal(await modelHeight.locator('input[aria-label="Expression of d3"]').inputValue(), '40 / 2', 'a model parameter shows its expression');
  await modelHeight.locator('input[aria-label="Expression of d3"]').click();
  await page.waitForFunction(() => document.querySelector('.timeline-feature[data-id="f1"]')?.getAttribute('aria-pressed') === 'true', null, { timeout: 10000 });
  const hole2 = page.locator('#parameters-body tr[data-kind="model"][data-feature="f4"]').first();
  const holeName = await hole2.locator('td[data-cell="name"]').textContent();
  await setExpression(page, holeName, '4');
  await noteSays(page, new RegExp(`^${holeName} \\(Hole 1 · Diameter\\) changed\\.`));
  assert.equal((await features(page))[3].diameter, 4);
  assert.equal((await features(page))[3].expressions.diameter, undefined, 'a plain number replaces the expression');
  await page.locator('#undo').click();
  await page.waitForFunction(() => JSON.parse(document.querySelector('#status').dataset.features)[3].expressions?.diameter === 'h / 2', null, { timeout: 30000 });

  // ---- Dragging a handle replaces an expression with a number; a timeline re-edit shows the expression ---------------------------------
  await collapse(true);
  await tiles(page).nth(3).dblclick();
  await page.locator('#create-panel').waitFor({ state: 'visible' });
  assert.equal(await page.locator('#create-depth').inputValue(), 'h', 're-edit shows the expression');
  await dragBy(page, page.locator('[data-create-handle="depth"]'), [0, 30]);
  await page.waitForFunction(() => document.querySelector('#create-depth').value !== 'h', null, { timeout: 10000 });
  assert.match(await page.locator('#create-depth').inputValue(), /^-?[\d.]+$/, 'the drag wrote a plain number');
  await page.locator('#create-ok').click();
  await idle(page, 6);
  assert.deepEqual((await features(page))[3].expressions, { diameter: 'h / 2' });
  await tiles(page).nth(0).dblclick();
  await page.waitForFunction(() => document.querySelector('#status').dataset.editing === 'true', null, { timeout: 30000 });
  assert.equal(await page.locator('#panel-length').inputValue(), 'w');
  assert.equal(await badge(page, '#panel-length').textContent(), 'fx: 50 mm');
  await page.keyboard.press('Escape');
  await idle(page, 6);

  // ---- Save and reopen ------------------------------------------------------------------------------------------------------------------
  const before = { features: await features(page), volume: Number(await status(page).getAttribute('data-volume')) };
  // The project opened from a file has a name, so Save downloads it at once (no picker in this browser).
  await page.locator('#file-menu-button').click();
  const [download] = await Promise.all([page.waitForEvent('download'), page.locator('#file-save').click()]);
  const saved = join(directory, 'Driven.foundry.json');
  await download.saveAs(saved);
  const project = parseProject(await readFile(saved, 'utf8'));
  // Parameters need version 11; the Features pattern made in this session combines its Booleans, which needs 15.
  assert.equal(JSON.parse(await readFile(saved, 'utf8')).version, 15);
  assert.deepEqual(project.metadata.parameters.user.map(({ name, expression }) => [name, expression]), [['w', '50'], ['h', '12 mm'], ['n', '2']]);
  // A fresh document, then open the file again.
  await page.locator('#file-menu-button').click();
  page.once('dialog', (dialog) => { void dialog.accept().catch(() => {}); });
  await page.locator('#file-new').click();
  await idle(page, 0);
  await openFile(page, saved, 6, 'Params');
  assert.deepEqual(await features(page), before.features);
  await volume(page, before.volume, 1e-6);
  await page.locator('#parameters-panel').waitFor({ state: 'visible' });
  await collapse(false);
  await page.waitForFunction(() => ['w', 'h', 'n'].every((name) => document.querySelector(`#parameters-body tr[data-param="${name}"]`)), null, { timeout: 30000 });
  await page.locator('#parameters-close').click();
  await page.locator('#parameters-panel').waitFor({ state: 'hidden' });
}

// Typing into a field of a document with a couple of hundred features: the synchronous work of one keystroke (the field's fx
// indication, the panel's candidate and the editor's preview preparation) with 30 user parameters and 50 driven features, against
// the same document without parameters. Returns the milliseconds per keystroke of both.
export async function measureTyping(page) {
  directory ??= await mkdtemp(join(tmpdir(), 'foundry-parameters-'));
  const make = (driven) => Array.from({ length: 200 }, (_, i) => boxFeature({ id: `f${i + 1}`, u: (i % 20) * 12, v: Math.floor(i / 20) * 12, length: 10, width: 10, height: driven && i % 4 === 0 ? 1 + (i % 30) + 1 : 10,
    ...(driven && i % 4 === 0 ? { expressions: { height: `p${i % 30} + 1 mm` } } : {}) }));
  const user = Array.from({ length: 30 }, (_, i) => ({ name: `p${i}`, unit: 'mm', expression: i ? `p${i - 1} + 1 mm` : '1 mm' }));
  const results = {};
  for (const driven of [false, true]) {
    const name = driven ? 'Typing driven' : 'Typing plain';
    const file = join(directory, `${name}.foundry.json`);
    await writeFile(file, JSON.stringify({ format: 'idea-foundry-project', version: driven ? 11 : 1, app: 'test', name, savedAt: new Date().toISOString(), summary: { steps: 200 },
      document: { features: make(driven), metadata: driven ? { parameters: { user } } : {} } }));
    await openFile(page, file, 200, name);
    await tiles(page).nth(199).dblclick();
    await page.waitForFunction(() => document.querySelector('#status').dataset.editing === 'true', null, { timeout: 60000 });
    results[driven ? 'driven' : 'plain'] = await page.evaluate((withNames) => {
      const input = document.querySelector('#panel-length');
      const times = [];
      for (let i = 0; i < 80; i++) {
        input.value = withNames ? `p${i % 30} * 2 + d${(i % 500) + 1} / 4` : String(12 + (i % 7));
        const started = performance.now();
        input.dispatchEvent(new Event('input', { bubbles: true }));
        times.push(performance.now() - started);
      }
      times.sort((a, b) => a - b);
      return { best: times[0], median: times[40], worst: times[79] };
    }, driven);
    await page.keyboard.press('Escape');
    await idle(page, 200);
  }
  return results;
}
