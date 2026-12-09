import assert from 'node:assert/strict';
import { box, ready, featureCount } from './component-inspect-helpers.js';
import { configureSelect, openSelectOptions } from './select-menu-helpers.js';
import { createProjector } from './projection.js';

// Select (filters, priority, Through, menu, pre-selection) and Shell sharing one pointer, with the real mouse and keyboard.
// Idle pre-selection and selection flow into Shell; Shell owns the pointer while it is open and the frozen pre-Shell model keeps its
// removed face pickable; Cancel and OK return to a clean Select whose settings, menu and overlap picking are untouched.
const viewport = (page) => page.locator('#viewport');
const status = (page) => page.locator('#status');
const selected = async (page) => JSON.parse(await viewport(page).getAttribute('data-select-state'));
const options = async (page) => JSON.parse(await viewport(page).getAttribute('data-select-options'));
const preselect = (page) => viewport(page).getAttribute('data-preselect-entity');
const draft = async (page) => JSON.parse(await status(page).getAttribute('data-shell-draft'));
const NONE = { body: [], component: [], face: [], edge: [], vertex: [], sketch: [] };
const filter = (page, name) => page.locator(`#select-bar .select-filter[data-filter=${name}]`);
const previewShown = (page) => page.waitForFunction(() => {
  const s = document.querySelector('#status');
  return s.dataset.state === 'ready' && s.dataset.shelling === 'true' && s.dataset.shellPreviewShown === 'true';
}, null, { timeout: 30000 });
const idle = (page, features) => page.waitForFunction((count) => {
  const s = document.querySelector('#status');
  return s.dataset.state === 'ready' && !s.dataset.shelling && JSON.parse(s.dataset.features ?? '[]').length === count;
}, features, { timeout: 30000 });
const draftFaces = (page, count) => page.waitForFunction((n) => JSON.parse(document.querySelector('#status').dataset.shellDraft ?? '{}').faces?.length === n, count, { timeout: 15000 });
const waitSelected = (page, kind, count) => page.waitForFunction(([name, n]) => (JSON.parse(document.querySelector('#viewport').dataset.selectState || '{}')[name] ?? []).length === n, [kind, count], { timeout: 8000 });
const waitPre = (page, pattern) => page.waitForFunction((source) => new RegExp(source).test(document.querySelector('#viewport').dataset.preselectEntity), pattern, { timeout: 8000 });
const click = async (page, point, keys = []) => {
  await page.mouse.move(point.x, point.y);
  for (const key of keys) await page.keyboard.down(key);
  await page.mouse.click(point.x, point.y);
  for (const key of keys.toReversed()) await page.keyboard.up(key);
};
const sky = { x: 240, y: 500 };

export async function exerciseShellSelectIntegration(page) {
  await ready(page);
  // A 20 mm cube with a smaller solid fully enclosed in it: the model Select's overlap picking is built for.
  await box(page, { x: 0, y: 0, z: 0, l: 20, w: 20, h: 20, count: 1 });
  await box(page, { x: 4, y: 4, z: 4, l: 8, w: 8, h: 8, count: 2 });
  const project = await createProjector(page);
  const top = project([14, 14, 20]);
  const settings = await options(page);
  assert.deepEqual(settings.filters, { bodies: true, components: true, faces: true, edges: true, vertices: true, sketch: true, construction: true, canvases: true });

  // ---- Select's idle pre-selection and selection flow into Shell ---------------------------------------------------
  await page.mouse.move(top.x, top.y);
  await waitPre(page, '^face:f1\\|');
  await click(page, top);
  await waitSelected(page, 'face', 1);
  assert.equal(await page.locator('#select-tool').getAttribute('aria-pressed'), 'true');
  await page.locator('#tool-shell').click();
  await previewShown(page);
  assert.equal((await draft(page)).faces.length, 1, 'the face Select had selected is Shell\'s face to remove');
  assert.equal((await draft(page)).body, 'f1');
  // Select yields everything while Shell is open: its selection, pre-selection and menu are not live.
  assert.deepEqual(await selected(page), NONE, 'Select state is cleared once Shell takes the selection');
  assert.equal(await preselect(page), '');
  assert.equal(await page.locator('#select-menu-button').isDisabled(), true, 'the Select menu is unavailable inside Shell');
  assert.equal(await page.locator('#select-tool').getAttribute('aria-pressed'), 'false');

  // ---- Shell owns the pointer: no Select preview, click, Alt-click or box leaks through ---------------------------
  await page.mouse.move(sky.x, sky.y);
  await page.mouse.move(top.x, top.y, { steps: 4 });
  await page.waitForFunction(() => Boolean(document.querySelector('#status').dataset.shellHover), null, { timeout: 8000 });
  assert.equal(await preselect(page), '', 'hovering inside Shell never pre-selects through Select');
  // The preview already removed this face; the frozen pre-Shell model still lets it be picked, and picked again.
  await click(page, top);
  await draftFaces(page, 0);
  await click(page, top);
  await draftFaces(page, 1);
  assert.deepEqual(await selected(page), NONE, 'Shell picks do not touch Select\'s selection');
  await click(page, top, ['Alt']);
  await draftFaces(page, 0);
  await click(page, top);
  await draftFaces(page, 1);
  const corner = project([20, 20, 20]);
  await page.mouse.move(sky.x, sky.y);
  await page.keyboard.down('Shift');
  await page.mouse.down();
  await page.mouse.move(corner.x + 40, corner.y + 40, { steps: 6 });
  await page.mouse.up();
  await page.keyboard.up('Shift');
  assert.deepEqual(await selected(page), NONE, 'a Select box does not run inside Shell');
  assert.equal((await draft(page)).faces.length, 1, 'an empty-space drag changes no Shell face');
  assert.equal(await page.locator('#shell-panel').isVisible(), true);
  await previewShown(page);

  // ---- Cancel returns to a clean, fully working Select with its settings intact ------------------------------------
  await page.keyboard.press('Escape');
  await idle(page, 2);
  assert.equal(await page.locator('#shell-panel').isHidden(), true);
  assert.deepEqual(await selected(page), NONE, 'Cancel leaves no stale selection');
  assert.equal(await page.locator('#select-menu-button').isEnabled(), true);
  assert.deepEqual(await options(page), settings, 'Select settings survive Cancel');
  await page.mouse.move(sky.x, sky.y);
  await page.mouse.move(top.x, top.y, { steps: 4 });
  await waitPre(page, '^face:f1\\|');
  await click(page, top);
  await waitSelected(page, 'face', 1);
  await page.keyboard.press('Escape');
  await waitSelected(page, 'face', 0);
  await openSelectOptions(page);
  for (const name of ['bodies', 'components', 'faces', 'edges', 'vertices', 'sketch']) assert.equal(await filter(page, name).getAttribute('aria-pressed'), 'true');
  await page.locator('#select-menu-button').click();

  // ---- Select's filters decide what Shell receives: a body (Faces off) hollows a closed body ------------------------
  await configureSelect(page, filter(page, 'faces'));
  assert.equal(await filter(page, 'faces').getAttribute('aria-pressed'), 'false');
  await click(page, top);
  await waitSelected(page, 'body', 1);
  await page.getByRole('button', { name: /^MODIFY/ }).click();
  await page.locator('#modify-menu-shell').click();
  await previewShown(page);
  const closed = await draft(page);
  assert.equal(closed.body, 'f1');
  assert.equal(closed.faces.length, 0);
  assert.match(await page.locator('#shell-body').innerText(), /^Body/, 'the Body field shows the body Select had selected');
  await page.locator('#shell-cancel').click();
  await idle(page, 2);
  assert.deepEqual(await selected(page), NONE);
  assert.equal((await options(page)).filters.faces, false, 'a Shell session does not reset the Faces filter');
  await configureSelect(page, filter(page, 'faces'));
  assert.deepEqual(await options(page), settings);

  // ---- Overlap picking: Through (faces only) reaches the enclosed solid before and after a Shell commit ------------
  for (const name of ['bodies', 'components', 'edges', 'vertices', 'sketch']) await configureSelect(page, filter(page, name));
  await configureSelect(page, page.locator('#select-through'));
  const through = await options(page);
  assert.equal(through.through, true);
  const inside = project([8, 8, 8]);
  const reach = async () => {
    const seen = new Set();
    for (let step = 0; step < 8; step++) {
      await page.mouse.click(inside.x, inside.y);
      const { face } = await selected(page);
      if (face[0]) seen.add(face[0].split('|')[0]);
    }
    return [...seen].sort();
  };
  assert.deepEqual(await reach(), ['f1', 'f2'], 'Select through reaches the enclosed solid');
  await click(page, top);
  await waitSelected(page, 'face', 1);
  assert.match((await selected(page)).face[0], /^f1\|/);
  await page.locator('#tool-shell').click();
  await previewShown(page);
  assert.equal((await draft(page)).faces.length, 1);
  await page.locator('#shell-inside').fill('1.5');
  await previewShown(page);
  await page.locator('#shell-ok').click();
  await idle(page, 3);
  assert.deepEqual(await selected(page), NONE, 'OK leaves no stale selection');
  assert.deepEqual(await options(page), through, 'Through and every filter persist across a committed Shell');
  assert.equal(await page.locator('#select-menu-button').isEnabled(), true);
  assert.deepEqual(await reach(), ['f1', 'f2'], 'Select through still steps through overlapping solids after the Shell');
  await page.keyboard.press('Escape');
  await openSelectOptions(page);
  assert.equal(await filter(page, 'faces').getAttribute('aria-pressed'), 'true');
  assert.equal(await filter(page, 'bodies').getAttribute('aria-pressed'), 'false');
  assert.equal(await page.locator('#select-through').getAttribute('aria-pressed'), 'true');
  await page.keyboard.press('Escape');
  // Undo removes the Shell and the selection model keeps working on the restored solid.
  await page.locator('#undo').click();
  await idle(page, 2);
  assert.deepEqual(await options(page), through);
  await click(page, top);
  await waitSelected(page, 'face', 1);
}
