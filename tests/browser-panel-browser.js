// The Browser panel with real pointer and keyboard input: its resize handle (drag wider and narrower, the limits, double-click
// to reset, the keys), hiding it from its header and bringing it back from the tab at the left edge, both remembered across a
// reload, picking that stays aligned with the model after every change (a hover and a click on two known faces), long names that
// end in an ellipsis with their controls whole, and the Sketches folder's one checkbox (all, none, mixed) and caret, plus the
// palette's Hide/Show Browser and Show/Hide All Sketches. A synthetic scene: two boxes, a component with a long name and 24
// sketches. Screenshots land in .cache/evidence/browser-panel/browser-panel-<mode>-<name>.png.
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createProjector } from './projection.js';
import { armFileChooser } from './file-chooser.js';

const EVIDENCE = '.cache/evidence/browser-panel';
const LONG_SKETCH = 'Base mounting plate sketch for the pan motor bracket and its belt pulley';
const LONG_COMPONENT = 'Pan and tilt bracket assembly with a long descriptive name';
const square = (id, name, u, v, size = 6) => ({
  id, type: 'sketch', name, placement: { origin: 'XY' },
  points: [{ id: 'p1', u, v }, { id: 'p2', u: u + size, v }, { id: 'p3', u: u + size, v: v + size }, { id: 'p4', u, v: v + size }],
  entities: [{ id: 'e1', kind: 'line', a: 'p1', b: 'p2', construction: false }, { id: 'e2', kind: 'line', a: 'p2', b: 'p3', construction: false }, { id: 'e3', kind: 'line', a: 'p3', b: 'p4', construction: false }, { id: 'e4', kind: 'line', a: 'p4', b: 'p1', construction: false }],
  constraints: [], next: 10,
});
// Body1: 60 × 40 × 12 at the origin; Body2: 10 × 10 × 8 at an off-grid spot beside it. The sketches lie in front of both (negative Y).
const BODY1_TOP = [30, 20, 12];
const BODY2_TOP = [85.3, 26.7, 8];
const SKETCHES = [
  square('f3', LONG_SKETCH, 0, -30),
  ...Array.from({ length: 23 }, (_, i) => square(`f${i + 4}`, `Bracket outline ${i + 2}`, (i % 8) * 9, -42 - Math.floor(i / 8) * 9)),
];
const SCENE = [
  { id: 'f1', type: 'box', operation: 'new', placement: { origin: 'XY' }, u: 0, v: 0, length: 60, width: 40, height: 12 },
  { id: 'f2', type: 'box', operation: 'new', placement: { origin: 'XY' }, u: 80.3, v: 21.7, length: 10, width: 10, height: 8 },
  ...SKETCHES,
];
const ASSEMBLY = { version: 1, components: [{ id: 'root', name: 'Root', parent: null, hidden: false, color: null, plasticRule: null }, { id: 'component-1', name: LONG_COMPONENT, parent: 'root', hidden: false, color: null, plasticRule: null }], owners: [{ body: 'f2', component: 'component-1' }] };

const ready = (page) => page.waitForFunction(() => document.querySelector('#status').dataset.state === 'ready', null, { timeout: 60000 });
async function openScene(page) {
  const directory = await mkdtemp(join(tmpdir(), 'foundry-browser-panel-'));
  const path = join(directory, 'browser-panel.foundry.json');
  await writeFile(path, JSON.stringify({ format: 'idea-foundry-project', version: 9, app: 'test', name: 'browser-panel', savedAt: new Date(0).toISOString(), summary: { steps: SCENE.length }, document: { features: SCENE, metadata: { assembly: ASSEMBLY }, timelinePosition: SCENE.length } }));
  await armFileChooser(page);
  const chooser = page.waitForEvent('filechooser');
  await page.locator('#file-menu-button').click();
  await page.locator('#file-open').click();
  await (await chooser).setFiles(path);
  await page.waitForFunction((n) => JSON.parse(document.querySelector('#status').dataset.features || '[]').length === n && document.querySelector('#status').dataset.state === 'ready', SCENE.length, { timeout: 60000 });
  await page.waitForFunction((n) => document.querySelectorAll('#browser-sketches [data-sketch]').length === n, SKETCHES.length, { timeout: 15000 });
  await page.getByRole('button', { name: 'Fit view', exact: true }).click();
  await page.mouse.move(4, 4);
}
const browserWidth = (page) => page.evaluate(() => { const b = document.querySelector('#browser'); return b.hidden ? 0 : b.getBoundingClientRect().width; });
const widthIs = (page, width, what) => page.waitForFunction((w) => Math.abs(document.querySelector('#browser').getBoundingClientRect().width - w) < 0.6, width, { timeout: 5000 })
  .catch(async () => { throw new Error(`${what}: the Browser is ${await browserWidth(page)} px wide, expected ${width}`); });
const handleBox = async (page) => { const box = await page.locator('#browser-resize').boundingBox(); return { x: box.x + box.width / 2, y: box.y + box.height / 3 }; };
async function dragHandle(page, toX, { midway = null } = {}) {
  const from = await handleBox(page);
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  let during = null;
  if (midway !== null) {
    await page.mouse.move(from.x + midway, from.y, { steps: 4 });
    during = { width: await browserWidth(page), dragging: await page.locator('#browser-resize').getAttribute('data-dragging') };
  }
  await page.mouse.move(toX(from.x), from.y, { steps: 6 });
  await page.mouse.up();
  return during;
}
const sketchesShown = (page) => page.evaluate(() => [...document.querySelectorAll('#sketch-layer g[data-sketch]')].map((g) => g.dataset.sketch).filter((id) => id && id !== 'undefined'));
const folder = (page) => page.evaluate(() => { const box = document.querySelector('#sketches-visibility'); return { state: box.dataset.state, checked: box.checked, indeterminate: box.indeterminate, title: box.title, label: box.getAttribute('aria-label') }; });
const rowBoxes = (page) => page.evaluate(() => [...document.querySelectorAll('#browser-sketches [data-sketch] input[type="checkbox"]')].map((box) => box.checked));
const shownCountIs = (page, n, what) => page.waitForFunction((count) => document.querySelectorAll('#sketch-layer g[data-sketch]:not([data-draft="true"])').length === count, n, { timeout: 15000 })
  .catch(async () => { throw new Error(`${what}: ${(await sketchesShown(page)).length} sketches drawn, expected ${n}`); });

// A hover and a click on two known faces land on those faces: the canvas rectangle, the camera and the hover all follow the new
// layout. The canvas fills the view, its published size matches, and the ViewCube keeps its corner.
async function pickAligned(page, what) {
  const project = await createProjector(page);
  for (const [point, face] of [[BODY2_TOP, 'Body2 +z'], [BODY1_TOP, 'Body1 +z']]) {
    const q = project(point);
    await page.mouse.move(q.x - 5, q.y + 4);
    await page.mouse.move(q.x, q.y, { steps: 3 });
    await page.waitForFunction((name) => document.querySelector('#viewport').dataset.preselect === name, face, { timeout: 10000 })
      .catch(async () => { throw new Error(`${what}: hovering ${face} at ${q.x.toFixed(1)},${q.y.toFixed(1)} preselects ${await page.locator('#viewport').getAttribute('data-preselect')}`); });
    await page.mouse.click(q.x, q.y);
    await page.waitForFunction((name) => document.querySelector('#viewport').dataset.selection === JSON.stringify([name]), face, { timeout: 10000 })
      .catch(async () => { throw new Error(`${what}: clicking ${face} selects ${await page.locator('#viewport').getAttribute('data-selection')}`); });
  }
  const layout = await page.evaluate(() => {
    const viewport = document.querySelector('#viewport').getBoundingClientRect();
    const canvas = document.querySelector('#viewport canvas');
    const rect = canvas.getBoundingClientRect();
    const cube = document.querySelector('.viewcube').getBoundingClientRect();
    return { viewport: [viewport.left, viewport.width], canvas: [rect.left, rect.width], size: canvas.dataset.viewSize, client: `${canvas.clientWidth}x${canvas.clientHeight}`, cubeGap: viewport.right - cube.right };
  });
  assert.deepEqual(layout.canvas, layout.viewport, `${what}: the canvas fills the view`);
  assert.equal(layout.size, layout.client, `${what}: the last frame was drawn for the canvas's current size`);
  assert.ok(layout.cubeGap >= 0 && layout.cubeGap < 20, `${what}: the ViewCube stays in the view's corner (${layout.cubeGap})`);
  await page.mouse.move(4, 4);
  return layout;
}

// No Browser row scrolls sideways or cuts a control: every visible button and checkbox ends inside the panel's content box.
async function rowsFit(page, what) {
  const report = await page.evaluate(() => {
    const browser = document.querySelector('#browser');
    const box = browser.getBoundingClientRect();
    const right = box.left + browser.clientLeft + browser.clientWidth;
    const cut = [];
    for (const row of browser.querySelectorAll('.tree-row')) {
      if (!row.getClientRects().length) continue;
      for (const control of row.querySelectorAll('button, input, .component-count, .body-swatch')) {
        const r = control.getBoundingClientRect();
        if (r.width && r.right > right + 0.5) cut.push(`${control.className || control.tagName} "${control.getAttribute('aria-label') ?? control.textContent}" ends at ${r.right.toFixed(1)} > ${right.toFixed(1)}`);
      }
    }
    const name = (selector) => { const node = document.querySelector(selector); return { truncated: node.scrollWidth > node.clientWidth, overflow: getComputedStyle(node).textOverflow, title: node.title, text: node.textContent }; };
    // Anything that reaches past the edge without being clipped by a shortened name (what would make the panel scroll sideways).
    const past = [...browser.querySelectorAll('*')].filter((node) => node.getClientRects().length && node.getBoundingClientRect().right > right + 0.5
      && !node.parentElement.closest('.tree-name, .body-name, .component-name, .plane-row, .analysis-name, .image-row-name, .joint-name, .sketch-name, .row-label'))
      .map((node) => `${node.tagName.toLowerCase()}#${node.id}.${node.className?.baseVal ?? node.className} "${(node.textContent ?? '').slice(0, 30)}" → ${node.getBoundingClientRect().right.toFixed(1)}`)
      .concat([...browser.querySelectorAll('.tree-row')].filter((row) => row.getClientRects().length && row.scrollWidth > row.clientWidth + 0.5).map((row) => `row "${row.textContent.trim().slice(0, 30)}" scrolls ${row.scrollWidth - row.clientWidth}`));
    return { cut, past, sideways: browser.scrollWidth - browser.clientWidth, sketch: name('#browser-sketches [data-sketch="f3"] .sketch-name'), component: name('.component-row[data-component="component-1"] .component-name') };
  });
  assert.deepEqual(report.cut, [], `${what}: controls cut at the Browser's edge`);
  assert.ok(report.sideways <= 0, `${what}: the Browser does not scroll sideways (${report.sideways}): ${report.past.join('; ')}`);
  assert.ok(report.sketch.truncated, `${what}: the long sketch name is shortened`);
  assert.equal(report.sketch.overflow, 'ellipsis', `${what}: with an ellipsis`);
  assert.equal(report.sketch.title, LONG_SKETCH, `${what}: its tooltip is the full name`);
  assert.equal(report.sketch.text, LONG_SKETCH);
  assert.ok(report.component.truncated, `${what}: the long component name is shortened`);
  assert.equal(report.component.overflow, 'ellipsis');
  assert.ok(report.component.title.includes(LONG_COMPONENT), `${what}: the component's tooltip has its full name: ${report.component.title}`);
}

async function runPalette(page, query, label) {
  await page.keyboard.press('Control+k');
  await page.keyboard.type(query);
  await page.waitForFunction((text) => document.querySelector('#command-palette-input').value === text && document.querySelector('#command-palette-list [role="option"]'), query, { timeout: 5000 });
  const top = await page.evaluate(() => { const row = document.querySelector('#command-palette-list [role="option"]'); return { label: row.querySelector('.cp-label').textContent, disabled: row.getAttribute('aria-disabled') === 'true' }; });
  assert.equal(top.label, label, `the palette's first row for "${query}"`);
  assert.equal(top.disabled, false, `${label} is available`);
  await page.keyboard.press('Enter');
}

export async function exerciseBrowserPanel(page, mode, { reload }) {
  await mkdir(EVIDENCE, { recursive: true });
  const shot = (name) => page.screenshot({ path: `${EVIDENCE}/browser-panel-${mode}-${name}.png` });
  await openScene(page);

  // ---- Default width ----
  await widthIs(page, 206, 'default');
  const handle = page.locator('#browser-resize');
  assert.equal(await handle.getAttribute('role'), 'separator');
  assert.equal(await handle.getAttribute('aria-valuenow'), '206');
  assert.equal(await handle.getAttribute('aria-valuemin'), '150');
  assert.equal(await handle.getAttribute('aria-valuemax'), '640');
  await rowsFit(page, 'default width');
  await pickAligned(page, 'default width');
  await shot('default');

  // ---- Drag wider: the width follows the pointer while dragging ----
  const during = await dragHandle(page, (x) => x + 114, { midway: 60 });
  assert.ok(Math.abs(during.width - 266) < 0.6, `the width follows the drag: ${during.width}`);
  assert.equal(during.dragging, 'true', 'the handle shows that it is being dragged');
  await widthIs(page, 320, 'dragged wider');
  assert.equal(await page.locator('#browser').getAttribute('data-chosen-width'), '320');
  assert.equal(await handle.getAttribute('data-dragging'), null);
  await rowsFit(page, 'widened');
  await pickAligned(page, 'widened');
  await shot('widened');

  // ---- The limits: never narrower than 150 px, never wider than 640 px (the view keeps at least 360 px) ----
  await dragHandle(page, () => 3);
  await widthIs(page, 150, 'dragged far left');
  await rowsFit(page, 'narrowest');
  await shot('narrowest');
  await dragHandle(page, () => 1395);
  await widthIs(page, 640, 'dragged far right');
  await pickAligned(page, 'widest');

  // ---- Double-click: back to the default ----
  const at = await handleBox(page);
  await page.mouse.dblclick(at.x, at.y);
  await widthIs(page, 206, 'double-click');
  assert.equal(await page.locator('#browser').getAttribute('data-chosen-width'), '');

  // ---- Keys on the focused handle ----
  await handle.focus();
  for (const [key, width] of [['ArrowRight', 216], ['Shift+ArrowRight', 266], ['ArrowLeft', 256], ['End', 640], ['Home', 150], ['Enter', 206]]) {
    await page.keyboard.press(key);
    await widthIs(page, width, `key ${key}`);
  }
  await dragHandle(page, (x) => x + 114);
  await widthIs(page, 320, 'dragged to 320 again');

  // ---- Hide from the header, a tab at the left edge brings it back ----
  await page.locator('#browser-collapse').click();
  await page.waitForFunction(() => document.querySelector('#browser').hidden && !document.querySelector('#browser-expand').hidden, null, { timeout: 5000 });
  const collapsed = await pickAligned(page, 'Browser hidden');
  assert.ok(collapsed.viewport[0] < 30, `the view takes the Browser's place: it starts at ${collapsed.viewport[0]}`);
  assert.equal(await page.locator('#browser-expand').getAttribute('aria-label'), 'Show the Browser');
  await shot('collapsed');

  // ---- Both are remembered across a reload ----
  await reload();
  await openScene(page);
  assert.equal(await page.locator('#browser').isHidden(), true, 'still hidden after a reload');
  await page.locator('#browser-expand').click();
  await widthIs(page, 320, 'shown again at its last width');
  await pickAligned(page, 'Browser shown again');

  // ---- The palette hides and shows it ----
  await runPalette(page, 'hide browser', 'Hide Browser');
  await page.waitForFunction(() => document.querySelector('#browser').hidden, null, { timeout: 5000 });
  await runPalette(page, 'show browser', 'Show Browser');
  await page.waitForFunction(() => !document.querySelector('#browser').hidden, null, { timeout: 5000 });
  await widthIs(page, 320, 'shown from the palette');
  await reload();
  await openScene(page);
  await widthIs(page, 320, 'the width after a reload');
  assert.equal(await page.locator('#browser').isHidden(), false, 'shown after a reload');
  await pickAligned(page, 'after the reload');

  // ---- The Sketches folder checkbox: all, mixed, none ----
  const all = page.getByRole('checkbox', { name: 'Show all sketches', exact: true });
  assert.equal(await all.count(), 1, 'the folder checkbox has its accessible name');
  let state = await folder(page);
  assert.deepEqual([state.state, state.checked, state.indeterminate], ['shown', true, false]);
  assert.equal(state.title, 'Hide every sketch');
  await shownCountIs(page, SKETCHES.length, 'every sketch drawn at first');
  await page.getByLabel(`Show ${SKETCHES[1].name}`, { exact: true }).uncheck();
  await page.getByLabel(`Show ${SKETCHES[2].name}`, { exact: true }).uncheck();
  await shownCountIs(page, SKETCHES.length - 2, 'two hidden by their own checkboxes');
  state = await folder(page);
  assert.deepEqual([state.state, state.checked, state.indeterminate], ['mixed', false, true], 'some hidden: mixed');
  assert.match(state.title, /Some sketches are hidden/);
  await shot('sketches-mixed');
  // From mixed a click shows them all, in one rebuild of the list (not one per sketch).
  const rebuilds = () => page.evaluate(() => { const tree = document.querySelector('#browser-sketches'); window.__sketchTreeWrites = 0; window.__sketchTreeObserver?.disconnect(); window.__sketchTreeObserver = new MutationObserver((records) => { window.__sketchTreeWrites += records.filter((r) => r.addedNodes.length).length; }); window.__sketchTreeObserver.observe(tree, { childList: true }); });
  await rebuilds();
  await all.click();
  await shownCountIs(page, SKETCHES.length, 'a click from mixed shows every sketch');
  state = await folder(page);
  assert.deepEqual([state.state, state.checked, state.indeterminate], ['shown', true, false]);
  assert.ok(await page.evaluate(() => window.__sketchTreeWrites) <= 2, `one rebuild of the sketch list: ${await page.evaluate(() => window.__sketchTreeWrites)}`);
  await rebuilds();
  const started = Date.now();
  await all.click();
  await shownCountIs(page, 0, 'a click with every sketch shown hides them all');
  const hideMs = Date.now() - started;
  assert.ok(await page.evaluate(() => window.__sketchTreeWrites) <= 2, 'hiding all is one update');
  state = await folder(page);
  assert.deepEqual([state.state, state.checked, state.indeterminate], ['hidden', false, false]);
  assert.equal(state.title, 'Show every sketch');
  assert.deepEqual(await rowBoxes(page), SKETCHES.map(() => false), 'every row checkbox follows');
  await shot('sketches-hidden');
  // Hidden sketches cannot be picked: the model's faces still can.
  await pickAligned(page, 'sketches hidden');
  await all.click();
  await shownCountIs(page, SKETCHES.length, 'a click with none shown shows them all');
  assert.deepEqual(await rowBoxes(page), SKETCHES.map(() => true));
  console.log(`  ${mode}: hiding ${SKETCHES.length} sketches took ${hideMs} ms from the click to the redrawn view`);

  // ---- The palette's Show / Hide All Sketches ----
  await runPalette(page, 'hide all sketches', 'Hide All Sketches');
  await shownCountIs(page, 0, 'Hide All Sketches');
  assert.equal((await folder(page)).state, 'hidden');
  assert.equal(await page.locator('#sketches-hide-all').isDisabled(), true, 'Hide All Sketches is unavailable once every sketch is hidden');
  await runPalette(page, 'show all sketches', 'Show All Sketches');
  await shownCountIs(page, SKETCHES.length, 'Show All Sketches');
  assert.equal((await folder(page)).state, 'shown');
  assert.equal(await page.locator('#sketches-show-all').isDisabled(), true);

  // ---- The caret folds the list away and back ----
  const twist = page.locator('#browser-sketches [data-sketches-twist]');
  assert.equal(await twist.getAttribute('aria-expanded'), 'true');
  await twist.click();
  await page.waitForFunction(() => [...document.querySelectorAll('#browser-sketches [data-sketch]')].every((row) => !row.getClientRects().length), null, { timeout: 5000 });
  assert.equal(await twist.getAttribute('aria-expanded'), 'false');
  assert.equal(await all.isVisible(), true, 'the folder checkbox stays reachable while folded');
  await shownCountIs(page, SKETCHES.length, 'folding the list does not hide the sketches');
  await page.locator('#browser-sketches [data-sketches-twist]').click();
  await page.waitForFunction(() => [...document.querySelectorAll('#browser-sketches [data-sketch]')].every((row) => row.getClientRects().length), null, { timeout: 5000 });

  // ---- Narrow windows: the default is 150 px below 900 px, a chosen width is kept inside what the window allows, and below
  // 700 px the Browser, its handle and its tab are not shown ----
  await handle.focus();
  await page.keyboard.press('End');
  await widthIs(page, 640, 'widest before narrowing the window');
  await page.setViewportSize({ width: 850, height: 900 });
  await widthIs(page, 850 - 360, 'a chosen width kept inside a narrow window');
  await page.mouse.dblclick((await handleBox(page)).x, (await handleBox(page)).y);
  await widthIs(page, 150, 'the narrow-window default');
  await page.setViewportSize({ width: 650, height: 900 });
  await page.waitForFunction(() => ['#browser', '#browser-resize', '#browser-expand'].every((s) => !document.querySelector(s).getClientRects().length), null, { timeout: 5000 });
  await page.setViewportSize({ width: 1400, height: 900 });
  await widthIs(page, 206, 'the default again in a wide window');
  await pickAligned(page, 'after the window changed size');
}
