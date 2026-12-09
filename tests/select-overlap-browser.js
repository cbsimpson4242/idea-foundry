import { configureSelect } from './select-menu-helpers.js';
import assert from 'node:assert/strict';
import { box, ready } from './component-inspect-helpers.js';
import { createProjector } from './projection.js';

// A fully enclosed second solid is genuinely occluded by a different body.
export async function exerciseSelectionOverlap(page, mode) {
  await page.reload();
  await ready(page);
  await box(page, { x: 0, y: 0, z: 0, l: 20, w: 20, h: 20, count: 1 });
  await box(page, { x: 4, y: 4, z: 4, l: 8, w: 8, h: 8, count: 2 });
  for (const kind of ['bodies', 'components', 'edges', 'vertices', 'sketch']) await configureSelect(page, page.locator('.select-filter[data-filter=' + kind + ']'));
  const project = await createProjector(page);
  const at = project([8, 8, 8]); // aim through the enclosed solid's center
  const selected = () => page.locator('#viewport').evaluate(el => JSON.parse(el.dataset.selectState));
  await page.mouse.click(at.x, at.y);
  assert.ok((await selected()).face[0].startsWith('f1|'));
  await configureSelect(page, page.locator('#select-through'));
  const seen = new Set();
  for (let step = 0; step < 4; step++) {
    await page.mouse.click(at.x, at.y);
    seen.add((await selected()).face[0].split('|')[0]);
  }
  assert.deepEqual([...seen].sort(), ['f1', 'f2'], 'select through reaches the fully hidden second body');
  await configureSelect(page, page.locator('#select-through'));
  await configureSelect(page, page.locator('.select-filter[data-filter=faces]'));
  await configureSelect(page, page.locator('.select-filter[data-filter=bodies]'));
  const corners = [0, 20].flatMap(x => [0, 20].flatMap(y => [0, 20].map(z => project([x,y,z]))));
  const from = { x: Math.min(...corners.map(p => p.x))-8, y: Math.min(...corners.map(p => p.y))-8 };
  const to = { x: Math.max(...corners.map(p => p.x))+8, y: Math.max(...corners.map(p => p.y))+8 };
  const drag = async () => {
    await page.mouse.move(from.x, from.y); await page.mouse.down();
    await page.mouse.move(to.x, to.y, { steps: 8 }); await page.mouse.up();
  };
  await drag();
  assert.deepEqual((await selected()).body, ['f1'], 'visible-only window excludes fully enclosed geometry');
  await configureSelect(page, page.locator('#select-through'));
  await drag();
  assert.deepEqual((await selected()).body.sort(), ['f1', 'f2'], 'through window includes enclosed geometry');
  await page.screenshot({ path: '.cache/select-overlap-' + mode + '.png' });
}
