import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { expectTool, pointerTo, previewVolume } from './box-tool-browser.js';
import { pickOriginPlane } from './origin-pick.js';

// The Drawing workspace (docs/DRAWINGS.md) with real input: a sheet from the palette, a base view, two projected views dragged and
// clicked out from it, the views following model changes (a new body, Undo), and PDF, SVG and DXF exports read back.
const status = (page) => page.locator('#status');
const states = async (page) => JSON.parse(await page.locator('#drawing-canvas').getAttribute('data-states') || '{}');
const featureCount = async (page) => JSON.parse(await status(page).getAttribute('data-features') || '[]').length;
// Every view of the open sheet computed (and `count` of them).
const allCurrent = (page, count, timeout = 120000) => page.waitForFunction((expected) => {
  const canvas = document.querySelector('#drawing-canvas');
  if (!canvas) return false;
  const shown = JSON.parse(canvas.dataset.states || '{}');
  const values = Object.values(shown);
  return values.length === expected && values.every((state) => state === 'current');
}, count, { timeout });
// The view groups on the sheet: id -> { at (sheet mm, from the group transform), screen box of its hit area }.
const views = (page) => page.evaluate(() => Object.fromEntries([...document.querySelectorAll('#drawing-canvas .dw-view')].map((group) => {
  const [, x, y] = /translate\(([-0-9.e]+) ([-0-9.e]+)\)/.exec(group.getAttribute('transform'));
  const hit = group.querySelector('.dw-hit');
  const box = hit.getBoundingClientRect();
  const lines = group.querySelector('.dw-visible');
  const drawn = lines ? lines.getBBox() : null;
  return [group.dataset.view, { at: [Number(x), Number(y)], screen: { x: box.x, y: box.y, width: box.width, height: box.height }, lines: drawn ? { width: drawn.width, height: drawn.height } : null, state: group.dataset.state, selected: group.classList.contains('dw-selected') }];
})));
async function palette(page, text) {
  await page.keyboard.press('Control+k');
  await page.keyboard.type(text);
  const first = page.locator('#command-palette-list [role="option"]').first();
  await page.waitForFunction((label) => document.querySelector('#command-palette-list [role="option"] .cp-label')?.textContent === label, text);
  assert.equal(await first.locator('.cp-label').textContent(), text);
  await page.keyboard.press('Enter');
}
// Create ▸ Box on XY with the real mouse (the plane picked where no body covers it).
// `volume`: the whole model's once the box is in (25 mm high, the tool's default here).
async function makeBox(page, a, b, volume) {
  const before = await featureCount(page);
  await page.getByRole('button', { name: 'Create Box', exact: true }).click();
  await expectTool(page, 'plane');
  await pickOriginPlane(page, 'XY');
  await expectTool(page, 'corner');
  const first = await pointerTo(page, 'XY', a);
  await page.mouse.move(first.x, first.y);
  await page.mouse.click(first.x, first.y);
  await expectTool(page, 'size');
  const second = await pointerTo(page, 'XY', b);
  await page.mouse.move((first.x + second.x) / 2, (first.y + second.y) / 2);
  await page.mouse.move(second.x, second.y, { steps: 3 });
  await page.mouse.click(second.x, second.y);
  await expectTool(page, 'edit');
  await page.mouse.move(8, 8);
  await previewVolume(page, volume);
  await page.keyboard.press('Enter');
  await page.waitForFunction((count) => { const s = document.querySelector('#status'); return s.dataset.state === 'ready' && s.dataset.tool === 'idle' && JSON.parse(s.dataset.features || '[]').length === count; }, before + 1);
}
async function download(page, text) {
  const [file] = await Promise.all([page.waitForEvent('download'), palette(page, text)]);
  return { name: file.suggestedFilename(), bytes: await readFile(await file.path()) };
}

export async function exerciseDrawings(page, { shot = null } = {}) {
  // A box of 30 x 20 x 25 mm (the box tool's default height), left of the origin so the XY plane stays pickable for the next one.
  await makeBox(page, [-30, -20], [0, 0], 30 * 20 * 25);
  assert.equal(await page.locator('#ribbon .workspace-button').isDisabled(), false, 'the workspace switcher is live');

  // New Drawing from the palette: an A3 sheet, then Base View starts by itself.
  await palette(page, 'New Drawing');
  await page.waitForSelector('#drawing-panel[aria-label="New Drawing"]');
  assert.equal(await page.locator('body').evaluate((body) => body.classList.contains('drawing-mode')), true);
  assert.equal(await page.locator('#solid-ribbon').isVisible(), false, 'the modeling ribbon steps aside');
  assert.equal(await page.locator('#timeline').isVisible(), false);
  await page.locator('#drawing-panel select[name="size"]').selectOption('A3');
  await page.locator('#drawing-panel select[name="projection"]').selectOption('third');
  await page.locator('#drawing-ok').click();
  await page.waitForSelector('#drawing-panel[aria-label="Base View"]');
  await allCurrent(page, 1);
  // Its scale is chosen from the exact extent: the largest standard scale that leaves room (2:1 for this box on A3).
  await page.waitForFunction(() => document.querySelector('#drawing-panel input[name="scale"]')?.value === '2:1');
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => document.querySelector('#drawing-panel').hidden);
  await page.waitForFunction(() => document.querySelector('#browser-drawings .drawing-sheet-row')?.textContent.includes('1 view'));
  let shown = await views(page);
  const base = Object.keys(shown)[0];
  // Front view of 30 x 25 at 2:1 is 60 x 50 mm of paper.
  assert.ok(Math.abs(shown[base].lines.width - 60) < 0.01 && Math.abs(shown[base].lines.height - 50) < 0.01, JSON.stringify(shown[base].lines));

  // Projected View: drag out to the right of the base view, then click above it; Enter places both.
  await page.locator('#drawing-tool-projected-view').click();
  await page.waitForSelector('#drawing-panel[aria-label="Projected View"]');
  const parent = shown[base].screen;
  const centre = { x: parent.x + parent.width / 2, y: parent.y + parent.height / 2 };
  await page.mouse.move(centre.x, centre.y);
  await page.mouse.down();
  await page.mouse.move(centre.x + parent.width * 0.8, centre.y + 6, { steps: 6 });
  await page.mouse.move(centre.x + parent.width * 1.3, centre.y + 9, { steps: 4 });
  await page.mouse.up();
  await page.mouse.click(centre.x - 4, centre.y - parent.height * 1.4);
  await page.waitForFunction(() => document.querySelectorAll('#drawing-canvas .dw-view').length === 3);
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => document.querySelector('#browser-drawings .drawing-sheet-row')?.textContent.includes('3 views'));
  await allCurrent(page, 3);
  shown = await views(page);
  const [right, top] = Object.keys(shown).filter((id) => id !== base);
  // Aligned: the right view keeps the base view's height on the sheet, the top view its horizontal position, whatever the pointer did.
  assert.ok(Math.abs(shown[right].at[1] - shown[base].at[1]) < 1e-6 && shown[right].at[0] > shown[base].at[0], JSON.stringify(shown));
  assert.ok(Math.abs(shown[top].at[0] - shown[base].at[0]) < 1e-6 && shown[top].at[1] > shown[base].at[1], JSON.stringify(shown));
  // Third angle: the right view shows the box's 20 mm depth by its 25 mm height, the top view 30 by 20 (at 2:1).
  assert.ok(Math.abs(shown[right].lines.width - 40) < 0.01 && Math.abs(shown[right].lines.height - 50) < 0.01, JSON.stringify(shown[right].lines));
  assert.ok(Math.abs(shown[top].lines.width - 60) < 0.01 && Math.abs(shown[top].lines.height - 40) < 0.01, JSON.stringify(shown[top].lines));

  // Moving the base view by dragging takes its projected views along (one Undo step).
  const before = shown;
  await page.mouse.move(centre.x, centre.y);
  await page.mouse.down();
  await page.mouse.move(centre.x - 30, centre.y + 20, { steps: 5 });
  await page.mouse.up();
  shown = await views(page);
  assert.ok(shown[base].selected, 'the dragged view is selected');
  for (const id of [base, right, top]) assert.ok(Math.abs(shown[id].at[0] - before[id].at[0]) > 1 && Math.abs(shown[id].at[1] - before[id].at[1]) > 1, `${id} moved with its parent`);
  assert.ok(Math.abs(shown[right].at[1] - shown[base].at[1]) < 1e-6);
  await page.keyboard.press('Control+z');
  await page.waitForFunction((x) => Math.abs(Number(/translate\(([-0-9.e]+)/.exec(document.querySelector('#drawing-canvas .dw-view').getAttribute('transform'))[1]) - x) < 1e-6, before[base].at[0]);

  // The model changes: back in Design, a second box; the drawing shows it once it is open again.
  await palette(page, 'Finish Drawing');
  await page.waitForFunction(() => !document.body.classList.contains('drawing-mode'));
  assert.equal(await page.locator('#solid-ribbon').isVisible(), true);
  await makeBox(page, [5, -20], [25, 0], 30 * 20 * 25 + 20 * 20 * 25);
  await page.locator('#browser-drawings .drawing-sheet-name').first().click();
  await page.waitForFunction(() => document.body.classList.contains('drawing-mode'));
  const update = await states(page);
  assert.ok(Object.values(update).some((state) => state !== 'current'), `the views are out of date at first: ${JSON.stringify(update)}`);
  await allCurrent(page, 3);
  shown = await views(page);
  // Front and top: both boxes, from x -30 to 25 at 2:1. Right: the same 20 x 25 outline (one box hides the other).
  assert.ok(Math.abs(shown[base].lines.width - 110) < 0.01, JSON.stringify(shown[base].lines));
  assert.ok(Math.abs(shown[top].lines.width - 110) < 0.01, JSON.stringify(shown[top].lines));
  assert.ok(Math.abs(shown[right].lines.width - 40) < 0.01, JSON.stringify(shown[right].lines));
  // Undo in the drawing workspace undoes the model step, and the views follow at once.
  await page.keyboard.press('Control+z');
  await page.waitForFunction(() => JSON.parse(document.querySelector('#status').dataset.features || '[]').length === 1);
  await allCurrent(page, 3);
  await page.waitForFunction(() => Math.abs(document.querySelector('#drawing-canvas .dw-view .dw-visible').getBBox().width - 60) < 0.01);
  await page.keyboard.press('Control+y');
  await page.waitForFunction(() => JSON.parse(document.querySelector('#status').dataset.features || '[]').length === 2);
  await allCurrent(page, 3);

  if (shot) await page.screenshot({ path: shot });

  // Exports: one PDF page of A3 at its exact size, an SVG in millimetres, a DXF with its layers.
  const pdf = await download(page, 'Export PDF');
  const pdfText = pdf.bytes.toString('latin1');
  assert.match(pdf.name, /\.pdf$/);
  assert.ok(pdfText.startsWith('%PDF-1.4'), pdfText.slice(0, 20));
  assert.match(pdfText, /\/MediaBox \[0 0 1190\.5512 841\.8898\]/);
  assert.equal((pdfText.match(/\/Type \/Page\b/g) ?? []).length, 1);
  assert.match(pdfText, /%%EOF\s*$/);
  const svgFile = await download(page, 'Export SVG');
  const svgText = svgFile.bytes.toString('utf8');
  assert.match(svgFile.name, /\.svg$/);
  assert.match(svgText, /<svg [^>]*width="420mm" height="297mm" viewBox="0 0 420 297"/);
  // (Two boxes side by side hide nothing that is not also drawn visible: no hidden layer here.)
  for (const layer of ['visible', 'border', 'title']) assert.match(svgText, new RegExp(`<g id="${layer}">`), layer);
  const dxf = await download(page, 'Export DXF');
  const dxfText = dxf.bytes.toString('utf8');
  assert.match(dxf.name, /\.dxf$/);
  assert.match(dxfText, /\$ACADVER\n1\nAC1015/);
  for (const layer of ['VISIBLE', 'HIDDEN', 'CENTER', 'TITLE']) assert.match(dxfText, new RegExp(`\\n2\\n${layer}\\n`), layer);
  assert.ok((dxfText.match(/\n0\nLINE\n/g) ?? []).length >= 20, 'the views are in the DXF');

  // A second sheet, renamed through Sheet Settings; the Browser lists both; deleting it is one Undo step.
  await palette(page, 'New Sheet');
  await page.waitForFunction(() => document.querySelectorAll('#browser-drawings .drawing-sheet-row').length === 2);
  await palette(page, 'Rename Sheet');
  await page.waitForSelector('#drawing-panel[aria-label="Sheet Settings"]');
  await page.locator('#drawing-panel input[name="name"]').fill('Details');
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => [...document.querySelectorAll('#browser-drawings .drawing-sheet-name')].map((node) => node.textContent).join('|') === 'Sheet 1|Details');
  await palette(page, 'Delete Sheet');
  await page.waitForFunction(() => document.querySelectorAll('#browser-drawings .drawing-sheet-row').length === 1);
  await page.keyboard.press('Control+z');
  await page.waitForFunction(() => document.querySelectorAll('#browser-drawings .drawing-sheet-row').length === 2);

  // Design from the workspace switcher returns to the model; the timeline did not gain a step for any of it.
  await page.locator('#ribbon .workspace-button').click();
  await page.locator('#workspace-design').click();
  await page.waitForFunction(() => !document.body.classList.contains('drawing-mode'));
  assert.equal(await featureCount(page), 2);
}
