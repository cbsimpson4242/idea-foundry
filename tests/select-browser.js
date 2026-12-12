import { openSelectOptions, configureSelect } from './select-menu-helpers.js';
import assert from 'node:assert/strict';
import { exerciseSelectStyle } from './select-style-browser.js';
import { createProjector } from './projection.js';
import { bodies, box, ready, sampleScreen } from './component-inspect-helpers.js';
import { planePoint } from '../src/frames.js';
import { resolveFeatures } from '../src/document.js';
import { curveOf } from '../src/sketch-model.js';
import { carriers, onlyIn } from './message-places.js';

// Fusion-style selection with the real mouse and keyboard: filters, click, multi-select, window and crossing boxes,
// selecting through overlapping geometry, Browser rows and viewport staying in step, clearing, visibility, and orbit vs drag.
// Reads the published hooks `#viewport[data-select-state]` (every selected key by kind), `[data-select-options]`,
// `[data-preselect-entity]`, `[data-select-box]`, plus `data-selection` (face descriptions) and `data-edges`.
const viewport = (page) => page.locator('#viewport');
const state = async (page) => JSON.parse(await viewport(page).getAttribute('data-select-state'));
const counts = async (page) => Object.fromEntries(Object.entries(await state(page)).map(([kind, keys]) => [kind, keys.length]));
const faces = async (page) => JSON.parse(await viewport(page).getAttribute('data-selection') || '[]');
const options = async (page) => JSON.parse(await viewport(page).getAttribute('data-select-options'));
const waitCounts = (page, wanted) => page.waitForFunction((expected) => {
  const now = JSON.parse(document.querySelector('#viewport').dataset.selectState || '{}');
  return Object.entries(expected).every(([kind, count]) => (now[kind] ?? []).length === count);
}, wanted, { timeout: 8000 }).catch(async (error) => { throw new Error(`${error.message}\nwanted ${JSON.stringify(wanted)} got ${JSON.stringify(await counts(page))}`); });
const waitPre = (page, pattern) => page.waitForFunction((source) => new RegExp(source).test(document.querySelector('#viewport').dataset.preselectEntity), pattern, { timeout: 5000 })
  .catch(async (error) => { throw new Error(`${error.message}\npreselect is ${await viewport(page).getAttribute('data-preselect-entity')} / selection ${JSON.stringify(await counts(page))}`); });
const NONE = { body: 0, component: 0, face: 0, edge: 0, vertex: 0, sketch: 0 };
const only = (extra) => ({ ...NONE, ...extra });
const away = (page) => page.mouse.move(8, 8);
// Esc clears the selection; an edges-only selection arms Fillet (Auto Fillet, as in Plasticity), which the first Esc puts away.
async function escape(page) {
  for (let presses = 0; presses < 3; presses++) {
    await page.keyboard.press('Escape');
    await page.waitForTimeout(50);
    const left = await page.evaluate(() => Boolean(document.querySelector('#status').dataset.roundArmed) || JSON.parse(document.querySelector('#viewport').dataset.edges || '[]').length > 0);
    if (!left) return;
  }
}
const filter = (page, name) => page.locator(`#select-bar .select-filter[data-filter=${name}]`);
const bluish = ([r, g, b]) => b > r + 35;
const grayish = ([r, g, b]) => Math.abs(b - r) < 25 && Math.abs(g - r) < 25;
const cameraOf = (page) => page.locator('canvas').getAttribute('data-camera');

async function click(page, point, { keys = [] } = {}) {
  await page.mouse.move(point.x, point.y);
  for (const key of keys) await page.keyboard.down(key);
  await page.mouse.click(point.x, point.y);
  for (const key of keys.toReversed()) await page.keyboard.up(key);
}
async function drag(page, from, to, { keys = [], steps = 6 } = {}) {
  await page.mouse.move(from.x, from.y);
  for (const key of keys) await page.keyboard.down(key);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps });
  await page.mouse.up();
  for (const key of keys.toReversed()) await page.keyboard.up(key);
}
const bounds = async (page) => JSON.parse(await page.locator('#status').getAttribute('data-body-bounds'));
const rectAround = (project, min, max, pad = 14) => {
  const corners = [0, 1].flatMap((x) => [0, 1].flatMap((y) => [0, 1].map((z) => project([[min[0], max[0]][x], [min[1], max[1]][y], [min[2], max[2]][z]]))));
  return { left: Math.min(...corners.map((p) => p.x)) - pad, top: Math.min(...corners.map((p) => p.y)) - pad, right: Math.max(...corners.map((p) => p.x)) + pad, bottom: Math.max(...corners.map((p) => p.y)) + pad };
};

export async function exerciseSelection(page, mode = 'development') {
  await ready(page);
  await box(page, { x: 0, count: 1 });
  await box(page, { x: 40, count: 2 });
  assert.deepEqual(await bodies(page), ['f1', 'f2']);
  const bound = await bounds(page);
  const [A, B] = [bound.f1, bound.f2];
  const mid = (min, max) => min.map((v, i) => (v + max[i]) / 2);
  let project = await createProjector(page);
  // Face points sit toward the far corners: with an edge selected, Fillet's A/B handles appear over the middle of the faces and own the pointer there.
  let topA = project([A.max[0] - 4, A.max[1] - 4, A.max[2]]);
  let topB = project([B.max[0] - 4, B.max[1] - 4, B.max[2]]);
  let cornerA = project([A.max[0], A.min[1], A.max[2]]); // nearest top corner
  let edgeA = project([(A.min[0] + A.max[0]) / 2, A.min[1], A.max[2]]); // top-front edge midpoint
  let frontA = project([A.min[0] + 4, A.min[1], A.min[2] + 2.5]);
  const sky = { x: 240, y: 500 }; // inside the canvas, beyond the Browser sidebar
  // Sample away from the Face center marker and label, which appear after selection.
  const sampleA = project([A.min[0] + (A.max[0] - A.min[0]) * .25, (A.min[1] + A.max[1]) / 2, A.max[2]]);
  const sampleB = project([B.min[0] + (B.max[0] - B.min[0]) * .25, (B.min[1] + B.max[1]) / 2, B.max[2]]);
  await away(page);

  await exerciseSelectStyle(page, mode);

  // ---- The filter bar and its filters -------------------------------------------------------------------
  console.log('selection: The filter bar and its filters');
  const bar = page.locator('#select-bar');
  assert.equal(await bar.isVisible(), false, 'options start closed, including after command renders');
  assert.equal(await bar.evaluate(el => getComputedStyle(el).display), 'none', 'closed toolbar has no computed display');
  const trigger = page.locator('#select-menu-button');
  assert.equal(await trigger.getAttribute('aria-controls'), 'select-bar');
  assert.equal(await trigger.getAttribute('aria-expanded'), 'false');
  await page.locator('#select-tool').click();
  assert.equal(await bar.isVisible(), false, 'main icon activates selection without opening options');
  await trigger.click();
  assert.equal(await bar.isVisible(), true);
  assert.equal(await trigger.getAttribute('aria-expanded'), 'true');
  const anchor = await trigger.boundingBox();
  const popup = await bar.boundingBox();
  assert.ok(Math.abs(popup.y - anchor.y - anchor.height - 2) < 2, 'popup is anchored below SELECT');
  await trigger.click();
  assert.equal(await bar.isVisible(), false, 'trigger toggles closed');
  await trigger.focus();
  await page.keyboard.press('ArrowDown');
  assert.equal(await filter(page, 'bodies').evaluate(el => el === document.activeElement), true);
  await page.keyboard.press('Tab');
  assert.equal(await filter(page, 'components').evaluate(el => el === document.activeElement), true, 'Tab moves inside toolbar');
  await page.keyboard.press('Escape');
  assert.equal(await trigger.evaluate(el => el === document.activeElement), true);
  assert.equal(await bar.isVisible(), false);
  await trigger.focus();
  await page.keyboard.press('ArrowUp');
  assert.equal(await page.locator('#select-auto-fillet').evaluate(el => el === document.activeElement), true, 'ArrowUp opens at the last enabled control (Auto Fillet, after Through)');
  await page.keyboard.press('Tab');
  assert.equal(await bar.isVisible(), false, 'Tab out closes without trapping focus');
  await trigger.focus();
  await page.keyboard.press('Enter');
  assert.equal(await bar.isVisible(), true, 'Enter opens and focuses toolbar');
  await page.locator('#create-menu-button').click();
  assert.equal(await bar.isVisible(), false, 'another ribbon menu closes selection options');
  await trigger.click();
  assert.equal(await page.locator('#create-menu').isVisible(), false, 'selection options close other ribbon menus');
  await page.locator('#status').click();
  assert.equal(await bar.isVisible(), false, 'outside click dismisses');
  await openSelectOptions(page);
  for (const name of ['bodies', 'components', 'faces', 'edges', 'vertices', 'sketch']) assert.equal(await filter(page, name).getAttribute('aria-pressed'), 'true', `${name} filter starts on`);
  const all = { bodies: true, components: true, faces: true, edges: true, vertices: true, sketch: true, construction: true, canvases: true };
  assert.deepEqual((await options(page)).filters, all);
  assert.deepEqual(await options(page), { filters: all, through: false }, 'the whole option set is the filters (six kinds, construction, canvases) and Through: no priority');
  assert.equal(await page.locator('#select-priority').count(), 0, 'there is no Priority control');
  assert.equal(await bar.locator('select').count(), 0, 'and no dropdown at all in the Select popup');
  assert.doesNotMatch(await bar.innerText(), /priorit/i);
  assert.equal(await page.locator('#select-clear').isDisabled(), true, 'nothing to clear yet');
  assert.match(await page.locator('#select-count').textContent(), /Nothing selected/);
  await page.locator('#select-menu-button').click();

  // ---- Click selects each kind of entity -----------------------------------------------------------------
  console.log('selection: Click selects each kind of entity');
  const beforeFace = (await sampleScreen(page, [[sampleA.x, sampleA.y]]))[0];
  assert.ok(grayish(beforeFace), `an unselected face is plain grey: ${beforeFace}`);
  await click(page, topA);
  await waitCounts(page, only({ face: 1 }));
  assert.deepEqual(await faces(page), ['Body1 +z']);
  await away(page);
  const selectedPixel = (await sampleScreen(page, [[sampleA.x, sampleA.y]]))[0];
  assert.ok(bluish(selectedPixel), `the selected face is tinted blue in the viewport: ${selectedPixel}`);
  assert.equal(await page.locator('#select-clear').isEnabled(), true);
  assert.match(await page.locator('#select-count').textContent(), /1 face selected/);
  assert.equal(await bar.isVisible(), false, 'selection and hover renders never reopen options');

  // ---- With nothing configured, a click takes a face and a drag takes whole bodies -------------------------------------------
  console.log('selection: Default click takes a face, default drag takes whole bodies, commands consume both');
  const defaultOptions = { filters: { bodies: true, components: true, faces: true, edges: true, vertices: true, sketch: true, construction: true, canvases: true }, through: false };
  assert.deepEqual(await options(page), defaultOptions, 'no option has been touched yet');
  const hook = async () => JSON.parse(await viewport(page).getAttribute('data-select-box'));
  const frameA = rectAround(project, A.min, A.max);
  await drag(page, { x: frameA.left, y: frameA.top }, { x: frameA.right, y: frameA.bottom });
  await waitCounts(page, only({ body: 1 }));
  assert.deepEqual((await state(page)).body, ['f1'], 'a default window around Body1 takes Body1 and nothing else: no faces, edges or corners');
  assert.deepEqual(await hook(), { mode: 'window', hits: 1 });
  assert.match(await page.locator('#select-count').textContent(), /^1 body selected$/);
  const frameBoth = rectAround(project, [Math.min(A.min[0], B.min[0]), A.min[1], A.min[2]], [Math.max(A.max[0], B.max[0]), A.max[1], A.max[2]], 6);
  await drag(page, { x: frameBoth.right, y: frameBoth.bottom }, { x: frameBoth.left, y: frameBoth.top });
  await waitCounts(page, only({ body: 2 }));
  assert.deepEqual((await state(page)).body.sort(), ['f1', 'f2']);
  assert.deepEqual(await hook(), { mode: 'crossing', hits: 2 });
  assert.deepEqual(await options(page), defaultOptions, 'still no configuration');
  // Move consumes the boxed bodies.
  await page.locator('#tool-move').click();
  await page.locator('#move-panel').waitFor({ state: 'visible' });
  assert.equal(await page.locator('#move-selection').innerText(), '2 selected');
  assert.deepEqual((JSON.parse(await page.locator('#status').getAttribute('data-move-draft')).bodies).sort(), ['f1', 'f2'], 'Move holds both boxed bodies');
  assert.equal(await page.locator('#gizmo').isVisible(), true);
  await page.keyboard.press('Escape');
  await page.locator('#move-panel').waitFor({ state: 'hidden' });
  await escape(page);
  await waitCounts(page, NONE);
  // Extrude consumes the clicked face.
  await click(page, topA);
  await waitCounts(page, only({ face: 1 }));
  assert.deepEqual(await faces(page), ['Body1 +z'], 'a default click on the top takes that face, not its body');
  await page.locator('#tool-extrude').click();
  await page.locator('#extrude-panel').waitFor({ state: 'visible' });
  const extrudeDraft = JSON.parse(await page.locator('#status').getAttribute('data-extrude-draft'));
  assert.deepEqual([extrudeDraft.type, extrudeDraft.plane.axis, extrudeDraft.plane.sign, extrudeDraft.plane.offset], ['extrude', 'z', 1, A.max[2]], 'Extrude is on the clicked face');
  await page.keyboard.press('Escape');
  await page.locator('#extrude-panel').waitFor({ state: 'hidden' });
  await escape(page);
  await waitCounts(page, NONE);
  await click(page, topA);
  await waitCounts(page, only({ face: 1 }));
  const picked = await state(page);
  await openSelectOptions(page);
  await filter(page, 'sketch').click();
  await page.locator('#select-through').click();
  const configured = await options(page);
  await page.locator('#status').click();
  assert.equal(await bar.isVisible(), false, 'outside click closes configured options');
  assert.deepEqual(await state(page), picked, 'outside dismissal preserves selection');
  assert.deepEqual(await options(page), configured, 'outside dismissal preserves configuration');
  await openSelectOptions(page);
  assert.equal(await bar.isVisible(), true, 'interacting with controls keeps options open');
  await page.keyboard.press('Escape');
  assert.deepEqual(await state(page), picked, 'first Escape dismisses options before clearing selection');
  assert.deepEqual(await options(page), configured, 'filters and through persist after close');
  await openSelectOptions(page);
  assert.equal(await filter(page, 'sketch').getAttribute('aria-pressed'), 'false');
  assert.equal(await page.locator('#select-through').getAttribute('aria-pressed'), 'true');
  await filter(page, 'sketch').click();
  await page.locator('#select-through').click();
  await page.locator('#select-tool').click();
  assert.equal(await bar.isVisible(), false, 'main Select activation closes popup');
  await escape(page);
  await waitCounts(page, NONE);
  await click(page, topA);
  await waitCounts(page, only({ face: 1 }));
  assert.equal(await bar.isVisible(), false, 'selection works while closed');

  await click(page, cornerA); // a corner beats the edges and faces that meet there
  await waitCounts(page, only({ vertex: 1 }));
  assert.match((await state(page)).vertex[0], /^f1\|/);
  assert.equal(await page.locator('#edge-layer .vertex-selected:not([visibility=hidden])').count(), 1, 'a dot marks the selected vertex');
  assert.match(await page.locator('#status').innerText(), /1 vertex selected/);

  await click(page, edgeA); // an edge beats the face behind it
  await waitCounts(page, only({ edge: 1 }));
  assert.equal(JSON.parse(await viewport(page).getAttribute('data-edges')).length, 1);
  assert.match(await page.locator('#status').innerText(), /1 edge selected/);
  assert.equal(await page.locator('#edge-layer .vertex-selected:not([visibility=hidden])').count(), 0, 'the vertex dot went with the vertex');

  // Hover pre-selects the same entity a click would take.
  await away(page);
  await page.mouse.move(cornerA.x, cornerA.y);
  await waitPre(page, '^vertex:f1\\|');
  await page.mouse.move(topA.x, topA.y);
  await waitPre(page, '^face:f1\\|');
  await away(page);

  // ---- Multi-select with Ctrl and Shift, mixed kinds ------------------------------------------------------
  console.log('selection: Multi-select with Ctrl and Shift, mixed kinds');
  await click(page, topA);
  await click(page, frontA, { keys: ['Control'] });
  await waitCounts(page, only({ face: 2 }));
  await click(page, edgeA, { keys: ['Shift'] });
  await click(page, cornerA, { keys: ['Control'] });
  await waitCounts(page, only({ face: 2, edge: 1, vertex: 1 }));
  assert.match(await page.locator('#status').innerText(), /2 faces, 1 edge, 1 vertex selected/);
  await click(page, frontA, { keys: ['Shift'] }); // toggles one face back out, leaving the rest
  await waitCounts(page, only({ face: 1, edge: 1, vertex: 1 }));
  await click(page, edgeA, { keys: ['Control'] });
  await click(page, cornerA, { keys: ['Control'] });
  await waitCounts(page, only({ face: 1 }));
  await click(page, topA, { keys: ['Control'] });
  await waitCounts(page, NONE);
  assert.equal(await page.locator('#select-clear').isDisabled(), true);

  // Cross-body edge selection is legal; only the consuming Fillet command is restricted.
  await click(page, edgeA);
  const edgeB = project([(B.min[0] + B.max[0]) / 2, B.min[1], B.max[2]]);
  await click(page, edgeB, { keys: ['Control'] });
  await waitCounts(page, only({ edge: 2 }));
  assert.ok((await state(page)).edge.some(key => key.startsWith('f1|')));
  assert.ok((await state(page)).edge.some(key => key.startsWith('f2|')));
  await page.keyboard.press('Escape');

  // ---- Tree rows show what a selection contains, and Browser rows select and preview -----------------------
  console.log('selection: Tree rows show what a selection contains, and Browser rows select and preview');
  await click(page, topA);
  await click(page, edgeA, { keys: ['Control'] });
  await click(page, cornerA, { keys: ['Control'] });
  await waitCounts(page, only({ face: 1, edge: 1, vertex: 1 }));
  const rowA = page.locator('.body-row[data-body=f1]');
  assert.equal(await rowA.getAttribute('data-contains'), 'true');
  assert.deepEqual([await rowA.getAttribute('data-faces'), await rowA.getAttribute('data-edges'), await rowA.getAttribute('data-vertices')], ['1', '1', '1']);
  assert.match(await rowA.locator('.body-sel').innerText(), /1F 1E 1V/);
  assert.equal(await page.locator('.body-row[data-body=f2]').getAttribute('data-contains'), 'false');
  await page.locator('.body-row[data-body=f2]').click(); // a Browser pick starts a fresh selection
  await waitCounts(page, only({ body: 1 }));
  assert.deepEqual((await state(page)).body, ['f2']);
  assert.equal(await page.locator('.body-row[data-body=f2]').getAttribute('aria-selected'), 'true');
  assert.equal(await rowA.getAttribute('data-contains'), 'false');
  await away(page);
  assert.ok(bluish((await sampleScreen(page, [[sampleB.x, sampleB.y]]))[0]), 'the body selected in the Browser is blue in the viewport');
  await rowA.hover();
  await page.waitForFunction(() => document.querySelector('#viewport').dataset.preselectEntity === 'body:f1', null, { timeout: 5000 });
  assert.equal(await rowA.getAttribute('data-hover'), 'true');
  const tinted = (await sampleScreen(page, [[sampleA.x, sampleA.y]]))[0];
  assert.ok(tinted[2] > tinted[0], `hovering a Browser row tints that body in the viewport: ${tinted}`);
  await away(page);
  await page.waitForFunction(() => document.querySelector('#viewport').dataset.preselectEntity === '', null, { timeout: 5000 });

  // ---- Bodies by click: with Faces off a click takes the body ----------------------------------------------------
  console.log('selection: Bodies by click, with Faces off');
  await configureSelect(page, filter(page, 'faces'));
  assert.equal(await filter(page, 'faces').getAttribute('aria-pressed'), 'false');
  await click(page, topA);
  await waitCounts(page, only({ body: 1 }));
  assert.deepEqual((await state(page)).body, ['f1']);
  await click(page, topB, { keys: ['Control'] });
  await waitCounts(page, only({ body: 2 }));
  await away(page);
  assert.ok(bluish((await sampleScreen(page, [[sampleA.x, sampleA.y], [sampleB.x, sampleB.y]])).flat().slice(0, 3)), 'selected bodies turn blue');
  await click(page, topB, { keys: ['Shift'] });
  await waitCounts(page, only({ body: 1 }));
  await click(page, topB);
  await waitCounts(page, only({ body: 1 }));
  assert.deepEqual((await state(page)).body, ['f2']);
  // With every filter off a click on the model selects nothing and clears.
  for (const name of ['bodies', 'components', 'edges', 'vertices', 'sketch']) await configureSelect(page, filter(page, name));
  await click(page, topA);
  await waitCounts(page, NONE);
  await click(page, topA, { keys: ['Alt'] });
  await waitCounts(page, NONE);
  for (const name of ['bodies', 'components', 'faces', 'edges', 'vertices', 'sketch']) await configureSelect(page, filter(page, name));
  assert.deepEqual(Object.values((await options(page)).filters), [true, true, true, true, true, true, true, true]);

  // ---- Components ------------------------------------------------------------------------------------------------
  console.log('selection: Components');
  await page.locator('.body-row[data-body=f1]').click();
  await waitCounts(page, only({ body: 1 }));
  await page.locator('#component-new').click();
  await page.waitForFunction(() => JSON.parse(document.querySelector('#status').dataset.assembly).components.length === 2, null, { timeout: 15000 });
  await ready(page);
  const componentId = JSON.parse(await page.locator('#status').getAttribute('data-assembly')).components.find((c) => c.id !== 'root').id;
  await away(page);
  await configureSelect(page, filter(page, 'faces'));
  await configureSelect(page, filter(page, 'bodies'));
  await click(page, topA); // Faces and Bodies are off, so the click falls back to the component
  await waitCounts(page, only({ component: 1, body: 1 }));
  assert.deepEqual((await state(page)).component, [componentId]);
  assert.equal(await page.locator(`.component-row[data-component=${componentId}] .component-name`).getAttribute('aria-pressed'), 'true', 'the Browser component row shows the selection');
  assert.equal(await page.locator('.body-row[data-body=f1]').getAttribute('aria-selected'), 'true');
  await click(page, topB); // a body in no component has no component to take, and Bodies is off: nothing to select
  await waitCounts(page, NONE);
  await click(page, topA);
  await click(page, topB, { keys: ['Control'] });
  await waitCounts(page, only({ component: 1, body: 1 }));
  await click(page, topA, { keys: ['Control'] }); // toggling a component off takes its bodies with it
  await waitCounts(page, NONE);
  await page.locator(`.component-row[data-component=${componentId}] .component-name`).click(); // the Browser row selects the component too
  await waitCounts(page, only({ component: 1, body: 1 }));
  await configureSelect(page, filter(page, 'faces'));
  await configureSelect(page, filter(page, 'bodies'));
  assert.deepEqual(Object.values((await options(page)).filters), [true, true, true, true, true, true, true, true]);
  await away(page);

  // ---- Box: window vs crossing ----------------------------------------------------------------------------------------
  console.log('selection: Box: window vs crossing');
  await escape(page);
  await waitCounts(page, NONE);
  const frame = rectAround(project, A.min, A.max);
  const topLeft = { x: frame.left, y: frame.top };
  const bottomRight = { x: frame.right, y: frame.bottom };
  const boxHook = async () => JSON.parse(await viewport(page).getAttribute('data-select-box'));
  const restoreFilters = async () => {
    for (const name of ['bodies', 'components', 'faces', 'edges', 'vertices', 'sketch']) {
      if (await filter(page, name).getAttribute('aria-pressed') === 'false') await configureSelect(page, filter(page, name));
    }
  };
  // A window (left to right) around Body1 takes the whole body, never its faces, edges or corners, and not its component.
  await drag(page, topLeft, bottomRight);
  await waitCounts(page, only({ body: 1 }));
  assert.deepEqual((await state(page)).body, ['f1']);
  assert.deepEqual(await boxHook(), { mode: 'window', hits: 1 });
  assert.equal(await page.locator('#select-box').isVisible(), false, 'the rubber band is gone after the drag');
  assert.match(await page.locator('#select-count').textContent(), /^1 body selected$/);
  assert.equal(await page.locator('.body-row[data-body=f1]').getAttribute('aria-selected'), 'true', 'the Browser row follows the box');
  assert.equal(await page.locator('.body-row[data-body=f2]').getAttribute('aria-selected'), 'false');
  // Select Through: the same window still takes just that body.
  await configureSelect(page, page.locator('#select-through'));
  assert.equal(await page.locator('#select-through').getAttribute('aria-pressed'), 'true');
  await escape(page);
  await waitCounts(page, NONE);
  await drag(page, topLeft, bottomRight);
  await waitCounts(page, only({ body: 1 }));
  await configureSelect(page, page.locator('#select-through'));
  // A crossing (right to left) that merely touches one edge takes that whole body, not the touched edge and its faces.
  const near = 5;
  await escape(page);
  await waitCounts(page, NONE);
  await drag(page, { x: edgeA.x + near, y: edgeA.y + near }, { x: edgeA.x - near, y: edgeA.y - near });
  await waitCounts(page, only({ body: 1 }));
  assert.deepEqual((await state(page)).body, ['f1']);
  assert.deepEqual(await boxHook(), { mode: 'crossing', hits: 1 });
  // The same small rectangle dragged as a window contains no whole body, so the selection is left alone.
  await drag(page, { x: edgeA.x - near, y: edgeA.y - near }, { x: edgeA.x + near, y: edgeA.y + near });
  assert.deepEqual(await counts(page), only({ body: 1 }));
  assert.deepEqual(await boxHook(), { mode: 'window', hits: 0 });
  // Shift adds, Ctrl toggles, and a plain box replaces.
  const frameB = rectAround(project, B.min, B.max);
  await drag(page, { x: frameB.left, y: frameB.top }, { x: frameB.right, y: frameB.bottom }, { keys: ['Shift'] });
  await waitCounts(page, only({ body: 2 }));
  await drag(page, topLeft, bottomRight, { keys: ['Control'] });
  await waitCounts(page, only({ body: 1 }));
  assert.deepEqual((await state(page)).body, ['f2'], 'Ctrl toggled Body1 out of the selection');
  await drag(page, topLeft, bottomRight);
  await waitCounts(page, only({ body: 1 }));
  assert.deepEqual((await state(page)).body, ['f1'], 'a plain box replaces the selection');
  // A crossing over both bodies takes both bodies and nothing below them.
  let bothBodies = rectAround(project, [Math.min(A.min[0], B.min[0]), A.min[1], A.min[2]], [Math.max(A.max[0], B.max[0]), A.max[1], A.max[2]], 6);
  await drag(page, { x: bothBodies.right, y: bothBodies.bottom }, { x: bothBodies.left, y: bothBodies.top });
  await waitCounts(page, only({ body: 2 }));
  assert.deepEqual(await boxHook(), { mode: 'crossing', hits: 2 });
  // Components are used only when the Bodies filter is off and Components is on (an explicit opt-in). Body1 belongs to one.
  await configureSelect(page, filter(page, 'bodies'));
  await escape(page);
  await waitCounts(page, NONE);
  await drag(page, topLeft, bottomRight);
  await waitCounts(page, only({ component: 1, body: 1 }));
  assert.deepEqual((await state(page)).component, [componentId]);
  assert.deepEqual((await state(page)).body, ['f1'], "the component's own body, not a second owner");
  await escape(page);
  await waitCounts(page, NONE);
  await drag(page, { x: bothBodies.right, y: bothBodies.bottom }, { x: bothBodies.left, y: bothBodies.top });
  await waitCounts(page, only({ component: 1, body: 1 }));
  assert.deepEqual((await state(page)).body, ['f1'], 'the root-owned body has no component of its own, so the box leaves it out');
  await restoreFilters();
  // With the default filters a box takes the bodies, not their components: no body-and-component duplicates.
  await escape(page);
  await waitCounts(page, NONE);
  await drag(page, { x: bothBodies.right, y: bothBodies.bottom }, { x: bothBodies.left, y: bothBodies.top });
  await waitCounts(page, only({ body: 2 }));
  // With Bodies and Components both off, a box takes the faces, edges and corners instead: those the model does not hide.
  // From this view Body1 shows three faces, nine edges and seven corners; the far corner and the three edges meeting there are hidden.
  await configureSelect(page, filter(page, 'bodies'));
  await configureSelect(page, filter(page, 'components'));
  await escape(page);
  await waitCounts(page, NONE);
  await drag(page, topLeft, bottomRight);
  await waitCounts(page, only({ face: 3, edge: 9, vertex: 7 }));
  assert.deepEqual((await faces(page)).sort(), ['Body1 +x', 'Body1 +z', 'Body1 -y']);
  assert.ok(Object.values(await state(page)).flat().every((key) => key.startsWith('f1|')), 'nothing of Body2, which the window does not hold');
  assert.deepEqual(await boxHook(), { mode: 'window', hits: 19 });
  await configureSelect(page, page.locator('#select-through'));
  await drag(page, topLeft, bottomRight);
  await waitCounts(page, only({ face: 6, edge: 12, vertex: 8 }));
  await configureSelect(page, page.locator('#select-through'));
  await restoreFilters();
  assert.deepEqual(Object.values((await options(page)).filters), [true, true, true, true, true, true, true, true]);

  // ---- Box in the Faces, Edges and Vertices modes -------------------------------------------------------------------------
  console.log('selection: Box in the Faces, Edges and Vertices modes');
  const selectMode = async (id) => {
    await page.locator(`#select-modes [data-select-mode="${id}"]`).click();
    await page.waitForFunction((mode) => document.querySelector(`#select-modes [data-select-mode="${mode}"]`).getAttribute('aria-pressed') === 'true', id, { timeout: 5000 });
  };
  const near3 = (a, b) => a.every((value, axis) => Math.abs(value - b[axis]) < 1e-3);
  const endsOf = (key) => { const parts = key.split('|'); return [parts[1], parts[3]].map((text) => text.split(',').map(Number)); };
  const pointOf = (key) => key.split('|')[1].split(',').map(Number);
  // The front face (y = min) of Body1: a window around it holds that face whole, its four edges and four corners, plus the
  // bottom edge and corner running straight back from it, which the model hides.
  const frontFace = rectAround(project, A.min, [A.max[0], A.min[1], A.max[2]], 6);
  const frontWindow = [{ x: frontFace.left, y: frontFace.top }, { x: frontFace.right, y: frontFace.bottom }];
  await selectMode('face');
  await escape(page);
  await waitCounts(page, NONE);
  await drag(page, ...frontWindow);
  await waitCounts(page, only({ face: 1 }));
  assert.deepEqual(await faces(page), ['Body1 -y'], 'Faces mode: a window around one face takes that face only');
  // A small crossing on the top front edge touches the top and front faces, and the hidden back faces behind it: only the two.
  await escape(page);
  await waitCounts(page, NONE);
  await drag(page, { x: edgeA.x + near, y: edgeA.y + near }, { x: edgeA.x - near, y: edgeA.y - near });
  await waitCounts(page, only({ face: 2 }));
  assert.deepEqual((await faces(page)).sort(), ['Body1 +z', 'Body1 -y'], 'Faces mode: a crossing takes the visible faces it touches');
  // Shift adds, and a box that takes nothing leaves the selection alone.
  const frontCorner = rectAround(project, A.min, A.min, 4);
  await drag(page, { x: frontCorner.left, y: frontCorner.top }, { x: frontCorner.right, y: frontCorner.bottom });
  assert.deepEqual(await counts(page), only({ face: 2 }), 'a window around a corner holds no face, so nothing changes');
  await drag(page, { x: frontFace.right, y: frontFace.bottom }, { x: frontFace.left, y: frontFace.top }, { keys: ['Shift'] });
  await waitCounts(page, only({ face: 3 }));
  assert.deepEqual((await faces(page)).sort(), ['Body1 +x', 'Body1 +z', 'Body1 -y'], 'a Shift crossing over the front face adds the side face it touches');
  // Edges mode: the four edges of the front face; with Through also the hidden bottom edge behind it.
  await selectMode('edge');
  await escape(page);
  await waitCounts(page, NONE);
  await drag(page, ...frontWindow);
  await waitCounts(page, only({ edge: 4 }));
  assert.ok((await state(page)).edge.every((key) => key.startsWith('f1|') && endsOf(key).every((p) => Math.abs(p[1] - A.min[1]) < 1e-3)), 'Edges mode: the edges of the front face');
  await configureSelect(page, page.locator('#select-through'));
  await drag(page, ...frontWindow);
  await waitCounts(page, only({ edge: 5 }));
  await configureSelect(page, page.locator('#select-through'));
  await escape(page);
  await waitCounts(page, NONE);
  await drag(page, { x: edgeA.x + near, y: edgeA.y + near }, { x: edgeA.x - near, y: edgeA.y - near });
  await waitCounts(page, only({ edge: 1 }));
  const [edgeEndA, edgeEndB] = endsOf((await state(page)).edge[0]);
  assert.ok([edgeEndA, edgeEndB].every((p) => Math.abs(p[1] - A.min[1]) < 1e-3 && Math.abs(p[2] - A.max[2]) < 1e-3), 'Edges mode: a crossing on the top front edge takes that edge');
  // A box pick and a click pick of the same edge are the same entity: a Ctrl click on it toggles it back out.
  await click(page, edgeA, { keys: ['Control'] });
  await waitCounts(page, NONE);
  // Vertices mode: the four corners of the front face, not the hidden one behind it.
  await selectMode('vertex');
  await drag(page, ...frontWindow);
  await waitCounts(page, only({ vertex: 4 }));
  const frontCorners = [0, 1].flatMap((x) => [0, 1].map((z) => [[A.min[0], A.max[0]][x], A.min[1], [A.min[2], A.max[2]][z]]));
  assert.ok((await state(page)).vertex.every((key) => frontCorners.some((p) => near3(pointOf(key), p))), 'Vertices mode: the corners of the front face');
  // Bodies mode is the whole body, as ever.
  await selectMode('body');
  await escape(page);
  await waitCounts(page, NONE);
  await drag(page, topLeft, bottomRight);
  await waitCounts(page, only({ body: 1 }));
  assert.deepEqual((await state(page)).body, ['f1']);
  await drag(page, ...frontWindow);
  assert.deepEqual(await counts(page), only({ body: 1 }), 'Bodies mode: a window around one face holds no whole body and changes nothing');
  await selectMode('all');
  await escape(page);
  await waitCounts(page, NONE);
  assert.deepEqual(Object.values((await options(page)).filters), [true, true, true, true, true, true, true, true]);

  // ---- Selecting through overlapping geometry ---------------------------------------------------------------------------
  console.log('selection: Selecting through overlapping geometry');
  // The stack offers the front face, its body and owning component, then the back (+y) face.
  await escape(page);
  await waitCounts(page, NONE);
  await click(page, topA, { keys: ['Alt'] });
  await waitCounts(page, only({ face: 1 }));
  assert.deepEqual(await faces(page), ['Body1 +z']);
  await click(page, topA, { keys: ['Alt'] });
  await waitCounts(page, only({ body: 1 }));
  assert.deepEqual((await state(page)).body, ['f1']);
  await click(page, topA, { keys: ['Alt'] });
  await waitCounts(page, only({ component: 1, body: 1 }));
  await click(page, topA, { keys: ['Alt'] });
  await waitCounts(page, only({ face: 1 }));
  assert.deepEqual(await faces(page), ['Body1 +y'], 'the fourth step reaches the face on the far side');
  await click(page, topA, { keys: ['Alt'] });
  await waitCounts(page, only({ face: 1 }));
  assert.deepEqual(await faces(page), ['Body1 +z'], 'then it wraps to the front again');
  // Moving the pointer to another spot starts again at the front, and a plain click never steps.
  await click(page, frontA, { keys: ['Alt'] });
  assert.deepEqual(await faces(page), ['Body1 -y']);
  await click(page, topA);
  await click(page, topA);
  assert.deepEqual(await faces(page), ['Body1 +z'], 'a plain click on the same spot keeps the front item');
  // The Through filter makes plain repeated clicks at one spot step through as well.
  await configureSelect(page, page.locator('#select-through'));
  await click(page, topA);
  assert.deepEqual(await faces(page), ['Body1 +z']);
  await click(page, topA);
  await waitCounts(page, only({ body: 1 }));
  await click(page, topA);
  await waitCounts(page, only({ component: 1, body: 1 }));
  await click(page, topA);
  await waitCounts(page, only({ face: 1 }));
  assert.deepEqual(await faces(page), ['Body1 +y']);
  await click(page, frontA);
  assert.deepEqual(await faces(page), ['Body1 -y'], 'a new spot starts at the front');
  await configureSelect(page, page.locator('#select-through'));
  await away(page);

  // ---- Orbit and pan stay separate from selection ------------------------------------------------------------------------
  console.log('selection: Orbit and pan stay separate from selection');
  await click(page, topA);
  await waitCounts(page, only({ face: 1 }));
  const cameraBefore = await cameraOf(page);
  await drag(page, { x: sky.x + 200, y: sky.y - 120 }, { x: sky.x + 260, y: sky.y - 90 }); // a left drag over empty space is a box, never an orbit
  assert.equal(await cameraOf(page), cameraBefore, 'a left drag does not move the camera');
  assert.deepEqual(await counts(page), only({ face: 1 }), 'an empty box leaves the selection alone');
  await page.mouse.move(sky.x + 300, sky.y - 100);
  await page.mouse.down({ button: 'middle' });
  await page.mouse.move(sky.x + 360, sky.y - 70, { steps: 5 });
  await page.mouse.up({ button: 'middle' });
  assert.notEqual(await cameraOf(page), cameraBefore, 'the middle button still pans the camera');
  assert.deepEqual(await counts(page), only({ face: 1 }), 'and does not change the selection');
  assert.equal(await page.locator('#select-box').isVisible(), false);
  const beforeFit = await cameraOf(page);
  await page.getByRole('button', { name: 'Fit view' }).click();
  await page.waitForFunction((was) => document.querySelector('canvas').dataset.camera !== was, beforeFit, { timeout: 5000 });
  // A press that moves only a little is still a click.
  const here = project; // the camera moved: aim again
  const reprojected = await createProjector(page);
  project = reprojected;
  topA = project([A.max[0] - 4, A.max[1] - 4, A.max[2]]);
  topB = project([B.max[0] - 4, B.max[1] - 4, B.max[2]]);
  edgeA = project([(A.min[0] + A.max[0]) / 2, A.min[1], A.max[2]]);
  cornerA = project([A.max[0], A.min[1], A.max[2]]);
  frontA = project([A.min[0] + 4, A.min[1], A.min[2] + 2.5]);
  bothBodies = rectAround(project, [Math.min(A.min[0], B.min[0]), A.min[1], A.min[2]], [Math.max(A.max[0], B.max[0]), A.max[1], A.max[2]], 6);
  const top2 = reprojected([A.max[0] - 4, A.max[1] - 4, A.max[2]]);
  await page.mouse.move(top2.x, top2.y);
  await page.mouse.down();
  await page.mouse.move(top2.x + 2, top2.y + 1);
  await page.mouse.up();
  await waitCounts(page, only({ face: 1 }));
  assert.deepEqual(await faces(page), ['Body1 +z']);
  assert.ok(here);
  // Esc during a drag abandons the box and leaves the selection as it was.
  const rect2 = rectAround(reprojected, A.min, A.max);
  const hookBefore = await viewport(page).getAttribute('data-select-box');
  await page.mouse.move(rect2.left, rect2.top);
  await page.mouse.down();
  await page.mouse.move((rect2.left + rect2.right) / 2, (rect2.top + rect2.bottom) / 2, { steps: 4 });
  assert.equal(await page.locator('#select-box').isVisible(), true, 'the rubber band follows the drag');
  assert.equal(await viewport(page).getAttribute('data-selecting'), 'box');
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('#select-box').isVisible(), false);
  await page.mouse.move(rect2.right, rect2.bottom, { steps: 3 });
  await page.mouse.up();
  assert.deepEqual(await counts(page), only({ face: 1 }));
  assert.equal(await viewport(page).getAttribute('data-select-box'), hookBefore, 'no box was applied');

  // ---- Clearing: empty click, Esc and the Clear button ---------------------------------------------------------------------
  console.log('selection: Clearing: empty click, Esc and the Clear button');
  const empty = { x: sky.x + 40, y: sky.y - 20 };
  await click(page, empty);
  await waitCounts(page, NONE);
  await click(page, topA);
  await click(page, empty, { keys: ['Control'] });
  assert.deepEqual(await counts(page), only({ face: 1 }), 'an additive click on empty space keeps the selection');
  await escape(page);
  await waitCounts(page, NONE);
  await click(page, topA);
  await configureSelect(page, page.locator('#select-clear'));
  await waitCounts(page, NONE);
  assert.equal(await page.locator('#select-clear').isDisabled(), true);

  // ---- Visibility: hidden bodies cannot be selected, boxed or kept ------------------------------------------------------------
  console.log('selection: Visibility: hidden bodies cannot be selected, boxed or kept');
  await page.locator('.body-row[data-body=f1]').click();
  await waitCounts(page, only({ body: 1 }));
  await page.locator(`.component-row[data-component=${componentId}] .eye-button`).click();
  await page.waitForFunction((id) => JSON.parse(document.querySelector('#status').dataset.assembly).components.find((c) => c.id === id).hidden, componentId, { timeout: 15000 });
  await waitCounts(page, NONE);
  await ready(page);
  await click(page, topA);
  assert.deepEqual(await counts(page), NONE, 'a hidden body is not under the pointer');
  const hiddenWindow = rectAround(reprojected, A.min, A.max);
  await drag(page, { x: hiddenWindow.left, y: hiddenWindow.top }, { x: hiddenWindow.right, y: hiddenWindow.bottom });
  assert.deepEqual(await counts(page), NONE, 'nor does a box over it take anything');
  await page.locator(`.component-row[data-component=${componentId}] .eye-button`).click();
  await page.waitForFunction((id) => !JSON.parse(document.querySelector('#status').dataset.assembly).components.find((c) => c.id === id).hidden, componentId, { timeout: 15000 });
  await ready(page);

  // ---- Existing commands still consume what is selected ------------------------------------------------------------------------
  console.log('selection: Existing commands still consume what is selected');
  await click(page, project([(A.min[0] + A.max[0]) / 2, A.min[1], A.max[2]]));
  await waitCounts(page, only({ edge: 1 }));
  await openSelectOptions(page);
  await page.locator('#select-menu-button').focus();
  await page.keyboard.press('f');
  assert.equal(await bar.isVisible(), false, 'command activation closes options');
  await page.waitForFunction(() => document.querySelector('#status').dataset.rounding === 'true', null, { timeout: 8000 });
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => !document.querySelector('#status').dataset.rounding, null, { timeout: 8000 });
  assert.equal(await page.locator('#select-bar').isVisible(), false, 'command completion does not reopen options');
  // Edges of two bodies at once are refused by Fillet with a clear message, not a kernel error.
  await page.keyboard.press('Escape');
  await click(page, edgeA);
  await click(page, project([(B.min[0] + B.max[0]) / 2, B.min[1], B.max[2]]), { keys: ['Control'] });
  await waitCounts(page, only({ edge: 2 }));
  assert.ok((await state(page)).edge.some((key) => key.startsWith('f1|')) && (await state(page)).edge.some((key) => key.startsWith('f2|')), 'edges of both bodies are selected');
  await page.keyboard.press('f');
  // A refusal outside any panel: the canvas notice only (docs/MESSAGES.md), not the status line.
  await onlyIn(page, '#canvas-notice', /one body at a time/, { timeout: 8000 });
  assert.equal(await page.locator('#status').getAttribute('data-rounding'), null);
  // Looking is not acting: a middle-button press (orbit, pan) and the wheel leave the refusal; so does Tab, the keyboard's way to
  // its Dismiss button, and Enter there dismisses it.
  const refusedText = /one body at a time/;
  // (The camera stays where it is: the press does not move, and the wheel turns over the status line, for the clicks that follow.)
  const canvasBox = await page.locator('#viewport canvas').boundingBox();
  await page.mouse.move(canvasBox.x + canvasBox.width * 0.3, canvasBox.y + canvasBox.height * 0.3);
  await page.mouse.down({ button: 'middle' });
  await page.mouse.up({ button: 'middle' });
  const statusBox = await page.locator('#status').boundingBox();
  await page.mouse.move(statusBox.x + 4, statusBox.y + statusBox.height / 2);
  await page.mouse.wheel(0, 120);
  await page.waitForTimeout(200);
  await onlyIn(page, '#canvas-notice', refusedText, { timeout: 2000 });
  let tabs = 0;
  while (!await page.evaluate(() => Boolean(document.activeElement?.closest('#canvas-notice')))) {
    assert.ok(++tabs < 400, 'Tab reaches the notice');
    await page.keyboard.press('Tab');
  }
  await onlyIn(page, '#canvas-notice', refusedText, { timeout: 2000 });
  while (await page.evaluate(() => document.activeElement?.dataset.action !== 'dismiss')) await page.keyboard.press('Tab');
  await page.keyboard.press('Enter');
  assert.deepEqual(await carriers(page, refusedText), [], 'Enter on Dismiss dismisses it');
  await page.keyboard.press('Escape');

  // ---- Sketch curves ----------------------------------------------------------------------------------------------------------------
  console.log('selection: Sketch curves');
  await page.keyboard.press('Escape');
  await click(page, topA);
  await waitCounts(page, only({ face: 1 }));
  await page.locator('#create-sketch').click();
  await page.locator('#sketch-panel[data-phase="draw"]').waitFor();
  await page.locator('button[data-sketch-tool="circle"]').click();
  const circleAt = async (p, name) => { const q = (await createProjector(page))(p); await page.mouse.move(q.x, q.y); await page.keyboard.down('Alt'); await page.mouse.click(q.x, q.y); await page.keyboard.up('Alt'); return name; };
  const topZ = A.max[2];
  await circleAt([10, 10, topZ]);
  await circleAt([14, 10, topZ]);
  assert.equal(JSON.parse(await viewport(page).getAttribute('data-sketch-draft')).entities.length, 1, 'the circle is drawn');
  await page.locator('#sketch-finish').click();
  await page.waitForFunction(() => !document.querySelector('#viewport').dataset.sketchPhase);
  await ready(page);
  const sketch = resolveFeatures(JSON.parse(await page.locator('#status').getAttribute('data-features'))).find((feature) => feature.type === 'sketch');
  const circle = curveOf(sketch, sketch.entities[0]);
  const [cx, cy] = circle.c;
  const onCircle = (angle) => planePoint(sketch.plane, cx + circle.r * Math.cos(angle), cy + circle.r * Math.sin(angle));
  const after = await createProjector(page);
  const rim = after(onCircle(Math.PI / 2));
  const inside = after(planePoint(sketch.plane, cx, cy));
  await away(page);
  await page.locator('#select-clear').isDisabled();
  await page.mouse.move(rim.x, rim.y);
  await page.waitForFunction(() => /^sketch:/.test(document.querySelector('#viewport').dataset.preselectEntity), null, { timeout: 5000 });
  assert.equal(await page.locator('.sk-entity.pre').count(), 1, 'the sketch curve under the pointer is highlighted');
  await page.mouse.click(rim.x, rim.y);
  await waitCounts(page, only({ sketch: 1 }));
  assert.match((await state(page)).sketch[0], new RegExp(`^${sketch.id}\\|`));
  assert.equal(await page.locator('.sk-entity.picked').count(), 1, 'the selected sketch curve is drawn selected');
  const sketchRow = page.locator(`#browser-sketches [data-sketch=${sketch.id}]`);
  assert.equal(await sketchRow.getAttribute('aria-selected'), 'true', 'the Browser sketch row shows the selection');
  assert.equal(await sketchRow.getAttribute('data-selected-curves'), '1');
  assert.match(await page.locator('#status').innerText(), /1 sketch curve selected/);
  // The Browser's Select button selects every curve of that sketch and the viewport follows.
  await escape(page);
  await waitCounts(page, NONE);
  assert.equal(await sketchRow.getAttribute('aria-selected'), 'false');
  await sketchRow.locator('.sketch-select').click();
  await waitCounts(page, only({ sketch: sketch.entities.length }));
  assert.equal(await page.locator('.sk-entity.picked').count(), sketch.entities.length);
  // With the default filters a box never takes sketch curves (a click, the Browser button or an Edges-mode box does); hidden sketches are not selectable; filters are respected.
  await escape(page);
  await waitCounts(page, NONE);
  const ring = after(onCircle(0));
  const ringPoints = Array.from({length: 64}, (_, i) => after(onCircle(i * Math.PI / 32)));
  const ringBox = { left: Math.min(...ringPoints.map(p => p.x))-8, right: Math.max(...ringPoints.map(p => p.x))+8, top: Math.min(...ringPoints.map(p => p.y))-8, bottom: Math.max(...ringPoints.map(p => p.y))+8 };
  await drag(page, { x: ringBox.left, y: ringBox.top }, { x: ringBox.right, y: ringBox.bottom });
  assert.deepEqual(await counts(page), NONE, 'a box around the circle selects no sketch curve (and no body, which it does not contain)');
  assert.equal((await boxHook()).hits, 0);
  // In the Edges mode (Bodies and Components off) the same window takes the circle.
  await selectMode('edge');
  await drag(page, { x: ringBox.left, y: ringBox.top }, { x: ringBox.right, y: ringBox.bottom });
  await waitCounts(page, only({ sketch: 1 }));
  assert.match((await state(page)).sketch[0], new RegExp(`^${sketch.id}\\|`));
  await selectMode('all');
  await escape(page);
  await waitCounts(page, NONE);
  await page.keyboard.press('Escape');
  await configureSelect(page, filter(page, 'sketch'));
  await click(page, rim);
  assert.equal((await counts(page)).sketch, 0, 'with the Sketch filter off the curve cannot be picked');
  assert.equal(await page.locator('.sk-profile').evaluate((e) => getComputedStyle(e).pointerEvents), 'none', 'nor can its region');
  await configureSelect(page, filter(page, 'sketch'));
  await page.keyboard.press('Escape');
  await page.locator(`#browser-sketches [data-sketch=${sketch.id}] input[type=checkbox]`).uncheck();
  await click(page, rim);
  assert.equal((await counts(page)).sketch, 0, 'a hidden sketch is not selectable');
  await drag(page, { x: ringBox.left, y: ringBox.top }, { x: ringBox.right, y: ringBox.bottom });
  assert.equal((await counts(page)).sketch, 0, 'nor boxable');
  await page.locator(`#browser-sketches [data-sketch=${sketch.id}] input[type=checkbox]`).check();
  // A click inside the circle still selects the profile region for Extrude, as before.
  await page.keyboard.press('Escape');
  await page.mouse.click(inside.x, inside.y);
  await page.waitForFunction(() => JSON.parse(document.querySelector('#viewport').dataset.profileSelection || 'null')?.keys.length === 1, null, { timeout: 5000 });
  assert.deepEqual(await counts(page), NONE, 'a profile region is not one of the entity kinds');
  await page.screenshot({ path: `.cache/select-${mode}.png` });
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => !JSON.parse(document.querySelector('#viewport').dataset.profileSelection || 'null'), null, { timeout: 5000 });

  // ---- Double-click selects a tangent chain ---------------------------------------------------------------------------------------
  console.log('selection: Double-click selects a tangent chain');
  // Round Body2's four vertical edges, picked with Edges-mode windows (Through on for the one behind the body): its top outline
  // becomes a loop of four lines and four arcs that meet tangentially, and so does its bottom outline.
  let view = await createProjector(page);
  await selectMode('edge');
  await configureSelect(page, page.locator('#select-through'));
  await escape(page);
  await waitCounts(page, NONE);
  for (const [index, [x, y]] of [[B.min[0], B.min[1]], [B.max[0], B.min[1]], [B.max[0], B.max[1]], [B.min[0], B.max[1]]].entries()) {
    const thin = rectAround(view, [x, y, B.min[2]], [x, y, B.max[2]], 4);
    await drag(page, { x: thin.left, y: thin.top }, { x: thin.right, y: thin.bottom }, { keys: index ? ['Shift'] : [] });
    await waitCounts(page, only({ edge: index + 1 }));
  }
  const vertical = (key) => { const [p, q] = endsOf(key); return Math.abs(p[0] - q[0]) < 1e-3 && Math.abs(p[1] - q[1]) < 1e-3; };
  assert.ok((await state(page)).edge.every((key) => key.startsWith('f2|') && vertical(key)), 'four vertical edges of Body2');
  await configureSelect(page, page.locator('#select-through'));
  const featureTotal = async () => JSON.parse(await page.locator('#status').getAttribute('data-features') || '[]').length;
  const featuresBefore = await featureTotal();
  await page.keyboard.press('f');
  await page.waitForFunction(() => document.querySelector('#status').dataset.rounding === 'true', null, { timeout: 8000 });
  const radius = 3;
  await page.getByLabel('Radius A', { exact: true }).fill(String(radius));
  await page.getByLabel('Radius B', { exact: true }).fill(String(radius));
  await ready(page);
  await page.keyboard.press('Enter');
  await page.waitForFunction((count) => { const s = document.querySelector('#status'); return s.dataset.state === 'ready' && !s.dataset.rounding && JSON.parse(s.dataset.features || '[]').length === count; }, featuresBefore + 1, { timeout: 60000 });
  await away(page);
  view = await createProjector(page);
  // A point a quarter along the straight part of the top front edge, clear of the Fillet handles a selected edge shows.
  const alongFront = (z) => view([B.min[0] + radius + (B.max[0] - B.min[0] - 2 * radius) / 4, B.min[1], z]);
  const doubleClick = async (point, keys = []) => {
    await page.mouse.move(point.x, point.y);
    for (const key of keys) await page.keyboard.down(key);
    await page.mouse.dblclick(point.x, point.y);
    for (const key of keys.toReversed()) await page.keyboard.up(key);
  };
  await escape(page);
  await waitCounts(page, NONE);
  await doubleClick(alongFront(B.max[2]));
  await waitCounts(page, only({ edge: 8 }));
  const topLoop = (await state(page)).edge;
  assert.ok(topLoop.every((key) => key.startsWith('f2|') && endsOf(key).every((p) => Math.abs(p[2] - B.max[2]) < 1e-3)), `the whole top loop of Body2 and nothing below it: ${topLoop}`);
  assert.equal(topLoop.filter((key) => { const [p, q] = endsOf(key); return Math.abs(p[0] - q[0]) > 1e-3 && Math.abs(p[1] - q[1]) > 1e-3; }).length, 4, 'four arcs (their ends differ in x and y) and four lines');
  // Shift+double-click adds the bottom loop; a single click afterwards is a single click again.
  await doubleClick(alongFront(B.min[2]), ['Shift']);
  await waitCounts(page, only({ edge: 16 }));
  assert.ok((await state(page)).edge.every((key) => key.startsWith('f2|')), 'a chain never leaves its body');
  await click(page, alongFront(B.max[2]));
  await waitCounts(page, only({ edge: 1 }));
  // Ctrl+double-click is two toggles, not a chain.
  await doubleClick(alongFront(B.max[2]), ['Control']);
  assert.deepEqual(await counts(page), only({ edge: 1 }), 'Ctrl toggled the edge out and back in');
  // Faces chain through smooth edges, which the kernel works out exactly: the answer is published as `data-face-chain`
  // ({ count, outcome, faces }), counted so a test can wait for this double-click's answer and not an earlier one.
  const chainCount = async () => JSON.parse(await viewport(page).getAttribute('data-face-chain') || '{"count":0}').count;
  const chainAnswer = async (before) => (await page.waitForFunction((count) => {
    const now = JSON.parse(document.querySelector('#viewport').dataset.faceChain || 'null');
    return now && now.count > count && now.outcome !== 'pending' ? now : null;
  }, before, { timeout: 15000 })).jsonValue();
  await selectMode('face');
  const topOfB = view([B.max[0] - 5, B.max[1] - 5, B.max[2]]); // away from the face centre marker a selected face shows
  // The front face, a quarter along its flat part and high up, clear of its centre marker and of the fillets either side.
  const frontOfB = view([B.min[0] + radius + (B.max[0] - B.min[0] - 2 * radius) / 4, B.min[1], B.min[2] + (B.max[2] - B.min[2]) * 0.75]);
  const band = ['Body2 +x', 'Body2 +y', 'Body2 -x', 'Body2 -y', 'Body2 curved', 'Body2 curved', 'Body2 curved', 'Body2 curved'];
  // The top meets each side and each fillet at a sharp edge: its chain is itself.
  let asked = await chainCount();
  await doubleClick(topOfB);
  assert.deepEqual(await chainAnswer(asked), { count: asked + 1, outcome: 'chain', faces: 1 }, 'the top face chains to nothing');
  await waitCounts(page, only({ face: 1 }));
  assert.deepEqual(await faces(page), ['Body2 +z']);
  // Shift+double-click on a side adds the side band: the four sides and the four fillets between them (the box's vertical edges were
  // rounded above, so every side meets the next one through a fillet that is tangent to both).
  asked = await chainCount();
  await doubleClick(frontOfB, ['Shift']);
  assert.equal((await chainAnswer(asked)).faces, 8, 'four sides and four fillets');
  await waitCounts(page, only({ face: 9 }));
  assert.deepEqual((await faces(page)).toSorted(), [...band, 'Body2 +z'].toSorted(), 'the band added to the top');
  // A plain double-click on a side replaces the selection with the band; nothing of the other body or of the top and bottom.
  asked = await chainCount();
  await doubleClick(frontOfB);
  assert.equal((await chainAnswer(asked)).outcome, 'chain');
  await waitCounts(page, only({ face: 8 }));
  assert.deepEqual((await faces(page)).toSorted(), band.toSorted());
  assert.ok((await state(page)).face.every((key) => key.startsWith('f2|')), 'a face chain never leaves its body');
  // A single click afterwards is a single click again; Ctrl+double-click is two toggles and never asks for a chain.
  await click(page, topOfB);
  await waitCounts(page, only({ face: 1 }));
  asked = await chainCount();
  await doubleClick(topOfB, ['Control']);
  assert.deepEqual(await counts(page), only({ face: 1 }), 'Ctrl toggled the face out and back in');
  assert.deepEqual(await faces(page), ['Body2 +z']);
  assert.equal(await chainCount(), asked, 'no face chain was asked for');
  await selectMode('all');
  await escape(page);
  await waitCounts(page, NONE);
}
