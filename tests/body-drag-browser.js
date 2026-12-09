import assert from 'node:assert/strict';
import { assembly, box, features, ready } from './component-inspect-helpers.js';

// Fusion's Browser tree: dragging body rows into components moves them into that component's own Bodies folder; components nest
// by dragging too; carets open and close nodes. Real HTML5 drag and drop (Playwright's dragTo) and clicks only.
const row = (page, id) => page.locator(`.body-row[data-body="${id}"]`);
const component = (page, id) => page.locator(`.component-row[data-component="${id}"]`);
const folder = (page, id) => page.locator(id === 'root' ? '#browser-bodies' : `.component-bodies[data-component="${id}"]`);
const waitOwners = (page, want) => page.waitForFunction((expected) => {
  const data = JSON.parse(document.querySelector('#status').dataset.assembly || '{"owners":[]}');
  const key = (pairs) => JSON.stringify(pairs.sort());
  return key(data.owners.map((o) => [o.body, o.component])) === key(Object.entries(expected));
}, want, { timeout: 30000 });
// The rows that follow a folder up to the next non-body row: the bodies shown in it, in tree order.
const inFolder = (page, id) => folder(page, id).evaluate((start) => {
  const ids = []; let next = start.nextElementSibling;
  while (next?.classList.contains('body-row')) { ids.push(next.dataset.body); next = next.nextElementSibling; }
  return ids;
});
const indent = (locator) => locator.evaluate((el) => parseFloat(el.style.paddingLeft || getComputedStyle(el).paddingLeft));
// Grab a component row by its icon (not its name button), as a user would drag it.
async function dragComponent(page, id, target) {
  const rowBox = await component(page, id).boundingBox(), icon = await component(page, id).locator('.component-icon').boundingBox();
  await component(page, id).dragTo(target, { sourcePosition: { x: icon.x - rowBox.x + icon.width / 2, y: rowBox.height / 2 } });
}
const parentOf = async (page, id) => (await assembly(page)).components.find((c) => c.id === id)?.parent;

export async function exerciseBodyDrag(page, mode, shots) {
  await ready(page);
  await box(page, { x: 0, count: 1 });
  await box(page, { x: 40, count: 2 });
  await box(page, { x: 80, count: 3 });
  const start = JSON.stringify(await features(page));
  // The document row is the root component; Root's bodies sit in the top-level Bodies folder.
  assert.equal(await page.locator('#browser-root').getAttribute('data-component'), 'root');
  assert.deepEqual(await inFolder(page, 'root'), ['f1', 'f2', 'f3']);

  // An empty component (nothing selected) has no Bodies folder yet; dragging a body onto it moves the row under it.
  assert.equal(await page.locator('#component-new').getAttribute('title'), 'New empty Component');
  await page.locator('#component-new').click();
  await page.waitForSelector('.component-row[data-component="component-1"]');
  assert.equal(await folder(page, 'component-1').count(), 0);
  await row(page, 'f1').dragTo(component(page, 'component-1'));
  await waitOwners(page, { f1: 'component-1' });
  await folder(page, 'component-1').waitFor();
  assert.deepEqual(await inFolder(page, 'component-1'), ['f1'], 'Body1 now sits in Component 1 > Bodies');
  assert.deepEqual(await inFolder(page, 'root'), ['f2', 'f3']);
  assert.ok(await indent(row(page, 'f1')) > await indent(row(page, 'f2')), 'a component body is indented deeper than a root body');
  assert.equal(JSON.stringify(await features(page)), start, 'dragging never changes geometry');
  await page.screenshot({ path: `${shots}/body-drag-${mode}-one.png` });

  // One Undo step: the row goes back to the root Bodies folder.
  await page.locator('#undo').click();
  await waitOwners(page, {});
  assert.deepEqual(await inFolder(page, 'root'), ['f1', 'f2', 'f3']);
  await page.locator('#redo').click();
  await waitOwners(page, { f1: 'component-1' });

  // A selected row carries the whole selection; dropping on the component's Bodies folder works like the component row.
  await row(page, 'f2').click();
  await row(page, 'f3').click({ modifiers: ['Control'] });
  await row(page, 'f3').dragTo(folder(page, 'component-1'));
  await waitOwners(page, { f1: 'component-1', f2: 'component-1', f3: 'component-1' });
  assert.deepEqual(await inFolder(page, 'component-1'), ['f1', 'f2', 'f3'], 'body order is kept inside the folder');
  assert.equal(await folder(page, 'root').isHidden(), true, 'an empty root Bodies folder is not shown');

  // Carets: closing the Bodies folder, then the component, hides the rows; opening shows them again.
  await folder(page, 'component-1').locator('.tree-twist').click();
  await row(page, 'f1').waitFor({ state: 'hidden' });
  await folder(page, 'component-1').locator('.tree-twist').click();
  await row(page, 'f1').waitFor({ state: 'visible' });
  await component(page, 'component-1').locator('.tree-twist').click();
  await folder(page, 'component-1').waitFor({ state: 'hidden' });
  await row(page, 'f2').waitFor({ state: 'hidden' });
  await component(page, 'component-1').locator('.tree-twist').click();
  await row(page, 'f2').waitFor({ state: 'visible' });

  // The component's Bodies folder eye hides and shows only its own bodies.
  await folder(page, 'component-1').locator('.eye-button').click();
  await page.waitForFunction(() => (JSON.parse(document.querySelector('#status').dataset.assembly).hiddenBodies ?? []).length === 3);
  await folder(page, 'component-1').locator('.eye-button').click();
  await page.waitForFunction(() => !JSON.parse(document.querySelector('#status').dataset.assembly).hiddenBodies);

  // An unselected row moves only itself; the document row (Root) takes a body back out.
  await row(page, 'f1').click();
  await row(page, 'f2').dragTo(page.locator('#browser-root'));
  await waitOwners(page, { f1: 'component-1', f3: 'component-1' });
  assert.deepEqual(await inFolder(page, 'root'), ['f2']);

  // Components nest by dragging one onto another; it moves into the tree under its new parent with its bodies.
  // (With Body2 selected, the new component starts with it.)
  await row(page, 'f2').click();
  await page.locator('#component-new').click();
  await page.waitForSelector('.component-row[data-component="component-2"]');
  await waitOwners(page, { f1: 'component-1', f2: 'component-2', f3: 'component-1' });
  await dragComponent(page, 'component-2', component(page, 'component-1'));
  await page.waitForFunction(() => JSON.parse(document.querySelector('#status').dataset.assembly).components.find((c) => c.id === 'component-2')?.parent === 'component-1');
  assert.ok(await indent(component(page, 'component-2')) > await indent(component(page, 'component-1')), 'the nested component is indented under its parent');
  const order = await page.locator('.component-row, .component-bodies, .body-row').evaluateAll((rows) => rows.filter((r) => !r.hidden).map((r) => r.dataset.body ?? (r.classList.contains('component-bodies') ? 'bodies:' + r.dataset.component : r.dataset.component)));
  assert.deepEqual(order, ['root', 'component-1', 'bodies:component-1', 'f1', 'f3', 'component-2', 'bodies:component-2', 'f2'], 'Fusion tree order');
  // A component cannot go into its own child.
  await dragComponent(page, 'component-1', component(page, 'component-2'));
  assert.equal(await parentOf(page, 'component-1'), 'root');
  assert.equal(await page.locator('[data-drop]').count(), 0, 'the drop highlight clears');
  await page.screenshot({ path: `${shots}/body-drag-${mode}-tree.png` });
  console.log('body drag', mode, 'ok');
}
