import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { expectTool, pointerTo, previewVolume } from './box-tool-browser.js';
import { pickOriginPlane } from './origin-pick.js';

// The Drawing workspace (docs/DRAWINGS.md) with real input: a sheet from the palette, a base view, two projected views dragged and
// clicked out from it, the views following model changes (a new body, Undo), and PDF, SVG and DXF exports read back.
const status = (page) => page.locator('#status');
export const states = async (page) => JSON.parse(await page.locator('#drawing-canvas').getAttribute('data-states') || '{}');
export const featureCount = async (page) => JSON.parse(await status(page).getAttribute('data-features') || '[]').length;
// Every view of the open sheet computed (and `count` of them).
export const allCurrent = (page, count, timeout = 120000) => page.waitForFunction((expected) => {
  const canvas = document.querySelector('#drawing-canvas');
  if (!canvas) return false;
  const shown = JSON.parse(canvas.dataset.states || '{}');
  const values = Object.values(shown);
  return values.length === expected && values.every((state) => state === 'current');
}, count, { timeout });
// The view groups on the sheet: id -> { at (sheet mm, from the group transform), screen box of its hit area }.
export const views = (page) => page.evaluate(() => Object.fromEntries([...document.querySelectorAll('#drawing-canvas .dw-view')].map((group) => {
  const [, x, y] = /translate\(([-0-9.e]+) ([-0-9.e]+)\)/.exec(group.getAttribute('transform'));
  const hit = group.querySelector('.dw-hit');
  const box = hit.getBoundingClientRect();
  const lines = group.querySelector('.dw-visible');
  const drawn = lines ? lines.getBBox() : null;
  return [group.dataset.view, { at: [Number(x), Number(y)], screen: { x: box.x, y: box.y, width: box.width, height: box.height }, lines: drawn ? { width: drawn.width, height: drawn.height } : null, state: group.dataset.state, selected: group.classList.contains('dw-selected'), normal: group.dataset.normal.split(',').map(Number) }];
})));
export async function palette(page, text) {
  await page.keyboard.press('Control+k');
  await page.keyboard.type(text);
  const first = page.locator('#command-palette-list [role="option"]').first();
  await page.waitForFunction((label) => document.querySelector('#command-palette-list [role="option"] .cp-label')?.textContent === label, text);
  assert.equal(await first.locator('.cp-label').textContent(), text);
  await page.keyboard.press('Enter');
}
// Create ▸ Box on XY with the real mouse (the plane picked where no body covers it).
// `volume`: the whole model's once the box is in (25 mm high, the tool's default here).
export async function makeBox(page, a, b, volume) {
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
export async function download(page, text) {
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
  let [right, top] = Object.keys(shown).filter((id) => id !== base);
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

  // A command panel is an edit session: Undo and Redo wait for it (toolbar and keys), and OK applies only what the panel changed,
  // to the sheets as they are then. Move the base view (one Undo step), then turn its hidden lines off in Edit View.
  await page.mouse.move(centre.x, centre.y);
  await page.mouse.down();
  await page.mouse.move(centre.x + 25, centre.y - 15, { steps: 5 });
  await page.mouse.up();
  const moved = await views(page);
  assert.ok(Math.abs(moved[base].at[0] - before[base].at[0]) > 1, 'the base view moved');
  await page.mouse.dblclick(centre.x + 25, centre.y - 15);
  await page.waitForSelector('#drawing-panel[aria-label="Edit View"]');
  assert.equal(await page.locator('#undo').isDisabled(), true, 'toolbar Undo waits for the panel');
  assert.equal(await page.locator('#redo').isDisabled(), true, 'toolbar Redo waits for the panel');
  await page.locator('#drawing-panel select[name="hidden"]').selectOption('off');
  // Neither a click that reaches the toolbar button nor Ctrl+Z on the sheet undoes the move under the open panel.
  await page.evaluate(() => document.querySelector('#undo').dispatchEvent(new MouseEvent('click', { bubbles: true })));
  await page.locator('#drawing-workspace').focus();
  await page.keyboard.press('Control+z');
  await page.waitForTimeout(300);
  assert.equal(await page.locator('#drawing-panel').isVisible(), true, 'the panel is still open');
  assert.deepEqual((await views(page))[base].at, moved[base].at, 'the move is still there');
  await page.locator('#drawing-ok').click();
  await page.waitForFunction(() => document.querySelector('#drawing-panel').hidden);
  assert.deepEqual((await views(page))[base].at, moved[base].at, 'OK kept the move');
  assert.equal(await page.locator('#undo').isDisabled(), false, 'Undo is back once the panel is closed');
  const hiddenSetting = async () => {
    const at = (await views(page))[base].screen;
    await page.mouse.dblclick(at.x + at.width / 2, at.y + at.height / 2);
    await page.waitForSelector('#drawing-panel[aria-label="Edit View"]');
    const value = await page.locator('#drawing-panel select[name="hidden"]').inputValue();
    await page.locator('#drawing-cancel').click();
    await page.waitForFunction(() => document.querySelector('#drawing-panel').hidden);
    return value;
  };
  assert.equal(await hiddenSetting(), 'off');
  // Undo takes back the panel's change alone, then the move.
  await page.locator('#drawing-workspace').focus();
  await page.keyboard.press('Control+z');
  await page.waitForFunction(() => document.querySelector('#drawing-canvas').dataset.views === '3');
  assert.equal(await hiddenSetting(), 'dashed', 'Undo took back the hidden line setting');
  assert.deepEqual((await views(page))[base].at, moved[base].at, '…and kept the move');
  await page.locator('#drawing-workspace').focus();
  await page.keyboard.press('Control+z');
  await page.waitForFunction((x) => Math.abs(Number(/translate\(([-0-9.e]+)/.exec(document.querySelector('#drawing-canvas .dw-view').getAttribute('transform'))[1]) - x) < 1e-6, before[base].at[0]);

  // A view placed after the highest-numbered one was deleted gets a new id, and never shows the deleted view's lines: until its own
  // result is in, it has no lines at full strength (recorded on every change of the sheet's DOM from the moment it appears).
  const topAt = (await views(page))[top].screen;
  await page.mouse.click(topAt.x + topAt.width / 2, topAt.y + topAt.height / 2);
  await page.keyboard.press('Delete');
  await page.waitForFunction(() => document.querySelector('#drawing-canvas').dataset.views === '2');
  await page.evaluate((known) => {
    window.__drawingSeen = [];
    const look = () => {
      for (const group of document.querySelectorAll('#drawing-canvas .dw-view')) {
        if (known.includes(group.dataset.view)) continue;
        const full = [...group.querySelectorAll('path')].some((path) => Number(getComputedStyle(path).opacity) >= 0.999);
        window.__drawingSeen.push({ id: group.dataset.view, state: group.dataset.state, full });
      }
    };
    window.__drawingWatch = new MutationObserver(look);
    window.__drawingWatch.observe(document.querySelector('#drawing-canvas'), { subtree: true, childList: true, attributes: true, attributeFilter: ['data-state', 'd', 'class'] });
  }, [base, right]);
  await page.locator('#drawing-tool-projected-view').click();
  await page.waitForSelector('#drawing-panel[aria-label="Projected View"]');
  await page.mouse.click(centre.x, centre.y); // two views: the parent is picked first
  await page.waitForFunction(() => document.querySelector('#drawing-canvas .dw-parent'));
  await page.mouse.click(centre.x - 4, centre.y - parent.height * 1.4);
  await page.waitForFunction(() => document.querySelectorAll('#drawing-canvas .dw-view').length === 3);
  await page.keyboard.press('Enter');
  await allCurrent(page, 3);
  const seen = await page.evaluate(() => { window.__drawingWatch.disconnect(); return window.__drawingSeen; });
  const placed = [...new Set(seen.map((item) => item.id))];
  assert.equal(placed.length, 1, JSON.stringify(placed));
  assert.notEqual(placed[0], top, 'the deleted view\'s id is not handed out again');
  assert.ok(seen.length > 0 && seen.every((item) => item.state === 'current' || !item.full), `no other view's lines at full strength: ${JSON.stringify(seen.slice(0, 5))}`);
  top = placed[0];
  shown = await views(page);
  assert.ok(Math.abs(shown[top].at[0] - shown[base].at[0]) < 1e-6 && shown[top].at[1] > shown[base].at[1], JSON.stringify(shown));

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

  // First angle (ISO), chosen in Sheet Settings: the projected views look the other way (the view right of the front view is the
  // view from the left, the one above it the view from below); they stay where they are and are computed again. Undo restores.
  const third = await views(page);
  await palette(page, 'Sheet Settings');
  await page.waitForSelector('#drawing-panel[aria-label="Sheet Settings"]');
  await page.locator('#drawing-panel select[name="projection"]').selectOption('first');
  await page.locator('#drawing-ok').click();
  await page.waitForFunction(() => document.querySelector('#drawing-panel').hidden);
  await allCurrent(page, 3);
  const first = await views(page);
  assert.deepEqual(first[base].normal, third[base].normal, 'the base view does not change');
  for (const id of [right, top]) {
    assert.deepEqual(first[id].normal, third[id].normal.map((value) => -value || 0), `${id} looks the other way in first angle`);
    assert.deepEqual(first[id].at, third[id].at, `${id} stays in place`);
  }
  // The right view (third angle, from +X) shows the second box in front; from -X (first angle) the first box: same 40 x 50 outline.
  assert.ok(Math.abs(first[right].lines.width - 40) < 0.01 && Math.abs(first[right].lines.height - 50) < 0.01, JSON.stringify(first[right].lines));
  await page.locator('#drawing-workspace').focus();
  await page.keyboard.press('Control+z');
  await page.waitForFunction((normal) => document.querySelectorAll('#drawing-canvas .dw-view')[1]?.dataset.normal === normal, third[right].normal.join(','));
  await allCurrent(page, 3);

  if (shot) await page.screenshot({ path: shot });

  // Exports: one PDF page of A3 at its exact size, an SVG in millimetres, a DXF with its layers.
  const pdf = await download(page, 'Export PDF (All Sheets)');
  const pdfText = pdf.bytes.toString('latin1');
  assert.match(pdf.name, /\.pdf$/);
  assert.ok(pdfText.startsWith('%PDF-1.4'), pdfText.slice(0, 20));
  assert.match(pdfText, /\/MediaBox \[0 0 1190\.5512 841\.8898\]/);
  assert.equal((pdfText.match(/\/Type \/Page\b/g) ?? []).length, 1);
  assert.match(pdfText, /%%EOF\s*$/);
  const svgFile = await download(page, 'Export SVG (Open Sheet)');
  const svgText = svgFile.bytes.toString('utf8');
  assert.match(svgFile.name, /\.svg$/);
  assert.match(svgText, /<svg [^>]*width="420mm" height="297mm" viewBox="0 0 420 297"/);
  // (Two boxes side by side hide nothing that is not also drawn visible: no hidden layer here.)
  for (const layer of ['visible', 'border', 'title']) assert.match(svgText, new RegExp(`<g id="${layer}">`), layer);
  const dxf = await download(page, 'Export DXF (Open Sheet)');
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
