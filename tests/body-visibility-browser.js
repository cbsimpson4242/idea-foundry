import assert from 'node:assert/strict';
import { assembly, bodies, box, features, ready, triangles } from './component-inspect-helpers.js';

// Body visibility through the Browser: the row eye, the body menu, V and the Bodies folder eye. Real pointer and keyboard input only.
const row = (page, id) => page.locator(`.body-row[data-body="${id}"]`);
const hidden = async (page) => (await assembly(page)).hiddenBodies ?? [];
const waitHidden = (page, ids) => page.waitForFunction((want) => JSON.stringify(JSON.parse(document.querySelector('#status').dataset.assembly || '{}').hiddenBodies ?? []) === JSON.stringify(want), ids, { timeout: 30000 });
const tris = async (page) => Number(await triangles(page));
const waitTris = (page, test) => page.waitForFunction((src) => (new Function('n', 'return ' + src))(Number(document.querySelector('canvas').dataset.triangles)), test, { timeout: 30000 });

export async function exerciseBodyVisibility(page, mode, shots) {
  await ready(page);
  await box(page, { x: 0, count: 1 });
  await box(page, { x: 40, count: 2 });
  assert.deepEqual(await bodies(page), ['f1', 'f2']);
  const start = JSON.stringify(await features(page));
  const all = await tris(page);
  // The renderer also counts grid and reference triangles, so counts are compared with each other, never with zero.
  let one = null;

  // Row eye: hides the body in the viewport, keeps its Browser row (dimmed), one Undo step, no feature change.
  await row(page, 'f1').locator('.eye-button').click();
  await waitHidden(page, ['f1']);
  await waitTris(page, `n < ${all}`);
  one = await tris(page);
  assert.equal(await row(page, 'f1').getAttribute('data-hidden'), 'true');
  assert.equal(await row(page, 'f1').locator('.eye-button').getAttribute('aria-pressed'), 'false');
  assert.equal(await row(page, 'f1').getAttribute('aria-selected'), 'false', 'the eye does not select the body');
  assert.equal(JSON.stringify(await features(page)), start);
  await page.screenshot({ path: `${shots}/body-visibility-${mode}-hidden.png` });
  await page.locator('#undo').click();
  await waitHidden(page, []);
  await waitTris(page, `n === ${all}`);
  await page.locator('#redo').click();
  await waitHidden(page, ['f1']);
  await row(page, 'f1').locator('.eye-button').click();
  await waitHidden(page, []);
  await waitTris(page, `n === ${all}`);
  assert.equal(await row(page, 'f1').getAttribute('data-hidden'), 'false');

  // V hides the selected body; it leaves the selection.
  await row(page, 'f2').click();
  assert.equal(await row(page, 'f2').getAttribute('aria-selected'), 'true');
  await page.keyboard.press('v');
  await waitHidden(page, ['f2']);
  await waitTris(page, `n === ${one}`);
  assert.equal(await row(page, 'f2').getAttribute('aria-selected'), 'false');

  // The body menu shows it again.
  await row(page, 'f2').click({ button: 'right' });
  assert.equal(await page.locator('#body-context [data-body-action=visibility]').innerText(), 'Show Body');
  await page.locator('#body-context [data-body-action=visibility]').click();
  await waitHidden(page, []);
  await waitTris(page, `n === ${all}`);

  // On a selected body the menu acts on the whole selection.
  await row(page, 'f1').click();
  await row(page, 'f2').click({ modifiers: ['Control'] });
  await row(page, 'f1').click({ button: 'right' });
  assert.equal(await page.locator('#body-context [data-body-action=visibility]').innerText(), 'Hide 2 Bodies');
  await page.locator('#body-context [data-body-action=visibility]').click();
  await waitHidden(page, ['f1', 'f2']);
  await waitTris(page, `n < ${one}`);
  const none = await tris(page);
  assert.equal(await page.locator('#bodies-visibility').getAttribute('aria-pressed'), 'false');

  // The Bodies folder eye shows every body again, then hides them all.
  await page.locator('#bodies-visibility').click();
  await waitHidden(page, []);
  await waitTris(page, `n === ${all}`);
  await page.locator('#bodies-visibility').click();
  await waitHidden(page, ['f1', 'f2']);
  await row(page, 'f1').click({ button: 'right' });
  await page.locator('#body-context [data-body-action=show-all]').click();
  await waitHidden(page, []);

  // A body hidden by itself stays hidden while its component is shown and hidden again.
  await row(page, 'f1').locator('.eye-button').click();
  await waitHidden(page, ['f1']);
  const rootEye = page.locator('.component-row[data-component=root] .eye-button');
  await rootEye.click();
  await waitTris(page, `n === ${none}`);
  assert.equal(await row(page, 'f2').getAttribute('data-hidden'), 'true', 'a body in a hidden component is dimmed');
  assert.equal(await row(page, 'f2').locator('.eye-button').getAttribute('aria-pressed'), 'true', 'its own eye stays open');
  await rootEye.click();
  await waitTris(page, `n === ${one}`);
  assert.deepEqual(await hidden(page), ['f1']);
  console.log('body visibility', mode, 'ok');
}
