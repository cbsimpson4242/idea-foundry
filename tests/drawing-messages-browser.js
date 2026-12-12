import assert from 'node:assert/strict';
import { join } from 'node:path';
import { writeFile } from 'node:fs/promises';
import { armFileChooser } from './file-chooser.js';
import { allCurrent, download, palette } from './drawing-browser.js';
import { exactlyOne, nowhere, onlyIn } from './message-places.js';

// The Drawing workspace's messages follow docs/MESSAGES.md: a drawing command that cannot run now says why in the status line with no
// panel open and in the open panel's own line otherwise, until the next action; a change a panel refuses is that panel's line only;
// an export that fails is the document's file failure on the canvas notice (above the sheet), never the status line, until the next
// export works. Each text shows in exactly one place.

const box = { id: 'f1', name: 'Block', type: 'box', operation: 'new', placement: { origin: 'XY' }, u: 0, v: 0, length: 20, width: 20, height: 10 };
const title = { title: '', partNumber: '', material: '', scale: '', date: '2026-01-01', drawnBy: '' };
export const messagesProject = () => JSON.stringify({
  format: 'idea-foundry-project', version: 20, name: 'Messages',
  document: { features: [box], metadata: { drawings: { sheets: [{ id: 's1', name: 'Messages', size: 'A3', orientation: 'landscape', projection: 'third', title, views: [
    { id: 'v1', kind: 'base', orientation: 'front', scale: 1, at: [120, 200], bodies: { mode: 'bodies', ids: ['f1'] }, hidden: 'dashed', tangent: 'off', centres: false },
  ] }] } } },
});
const status = (page) => page.locator('#status');
// A press on a command button that is disabled (a click would wait for it to be enabled): the mouse, at its middle.
async function pressDisabled(page, menu, id) {
  await page.locator(`#drawing-${menu}-menu-button`).click();
  const button = page.locator(`#drawing-${id}`);
  await button.waitFor({ state: 'visible' });
  assert.equal(await button.isDisabled(), true, `${id} is not available now`);
  const where = await button.boundingBox();
  await page.mouse.click(where.x + where.width / 2, where.y + where.height / 2);
}
// An empty part of the paper, away from the view and the notice.
async function pressPaper(page) {
  const paper = await page.locator('#drawing-canvas .dw-paper').boundingBox();
  await page.mouse.click(paper.x + paper.width * 0.85, paper.y + paper.height * 0.2);
}

export async function exerciseDrawingMessages(page, directory) {
  const file = join(directory, 'messages.foundry.json');
  await writeFile(file, messagesProject());
  await page.locator('#viewport').focus();
  await armFileChooser(page);
  const chooser = page.waitForEvent('filechooser');
  await page.keyboard.press('Control+o');
  await (await chooser).setFiles(file);
  await page.waitForFunction(() => { const s = document.querySelector('#status'); return s.dataset.state === 'ready' && s.dataset.tool === 'idle' && JSON.parse(s.dataset.features || '[]').length === 1; }, null, { timeout: 120000 });
  await page.locator('#browser-drawings .drawing-sheet-name', { hasText: 'Messages' }).first().click();
  await page.waitForFunction(() => document.body.classList.contains('drawing-mode'));
  await allCurrent(page, 1);

  // ---- 1. A command that cannot run now, no panel open: the status line says why, once, until the next action ---------------------
  await pressDisabled(page, 'views', 'edit-view');
  await onlyIn(page, '#status', /Select one view first/, { timeout: 10000 });
  assert.equal(await status(page).getAttribute('data-blocked'), 'Select one view first.');
  assert.equal(await page.locator('#canvas-notice').isHidden(), true, 'a blocked start is not a canvas notice');
  await pressPaper(page);
  await nowhere(page, /Select one view first/, { timeout: 10000 });

  // ---- 2. With a panel open: the panel's own line, not the status line -----------------------------------------------------------
  const view = await page.locator('#drawing-canvas .dw-view[data-view="v1"] .dw-hit').boundingBox();
  await page.mouse.dblclick(view.x + view.width / 2, view.y + view.height / 2);
  await page.locator('#drawing-panel[aria-label="Edit View"]').waitFor({ state: 'visible' });
  // A change the panel refuses (the last body of a view unticked): its line, and the box stays ticked.
  const tick = page.locator('#drawing-panel .drawing-bodies input[type="checkbox"]').first();
  await tick.waitFor({ state: 'visible' });
  await tick.click();
  await onlyIn(page, '#drawing-error', /A view needs at least one body/, { timeout: 10000 });
  assert.equal(await exactlyOne(page, /A view needs at least one body/), 'drawing-error', 'announced once, by the panel line');
  assert.equal(await tick.isChecked(), true);
  // A command that cannot run now, pressed while the panel is open: the panel's line takes it.
  await pressDisabled(page, 'views', 'stop-views');
  await onlyIn(page, '#drawing-error', /No view is being computed/, { timeout: 10000 });
  await nowhere(page, /A view needs at least one body/, { timeout: 10000 });
  // Cancel ends the panel and its line.
  await page.locator('#drawing-cancel').click();
  await page.locator('#drawing-panel').waitFor({ state: 'hidden' });
  await nowhere(page, /No view is being computed/, { timeout: 10000 });

  // ---- 3. An export that fails: the document's file failure on the canvas notice over the sheet, never the status line -------------
  await page.evaluate(() => {
    window.showSaveFilePicker = async (options) => ({ name: options.suggestedName, async createWritable() { throw new Error('the disk is full'); } });
    window.showOpenFilePicker = async () => { throw new DOMException('no', 'AbortError'); };
  });
  await palette(page, 'Export PDF (All Sheets)');
  const failure = /Could not export the drawing as PDF: the disk is full\. Nothing was exported\./;
  await onlyIn(page, '#canvas-notice', failure, { timeout: 60000 });
  assert.equal(await page.locator('#canvas-notice').getAttribute('data-kind'), 'project', 'a file failure, kept with its document');
  assert.equal(await status(page).getAttribute('data-state'), 'error');
  // The notice is above the sheet: a press on it reaches it, not the paper.
  const shownAt = await page.locator('#canvas-notice .canvas-notice-text').boundingBox();
  assert.equal(await page.evaluate(([x, y]) => Boolean(document.elementFromPoint(x, y)?.closest('#canvas-notice')), [shownAt.x + 4, shownAt.y + shownAt.height / 2]), true);
  // Acting on the sheet does not make it untrue: it stays until an export works.
  await pressPaper(page);
  await onlyIn(page, '#canvas-notice', failure, { timeout: 10000 });
  // The next export works (a download): the failure goes and the status line says what was written.
  await page.evaluate(() => { delete window.showSaveFilePicker; delete window.showOpenFilePicker; });
  const pdf = await download(page, 'Export PDF (All Sheets)');
  assert.ok(pdf.bytes.length > 0);
  await nowhere(page, /Could not export the drawing/, { timeout: 30000 });
  await onlyIn(page, '#status', /Exported 1 sheet as PDF/, { timeout: 30000 });
  await palette(page, 'Finish Drawing');
  await page.waitForFunction(() => !document.body.classList.contains('drawing-mode'));
}
