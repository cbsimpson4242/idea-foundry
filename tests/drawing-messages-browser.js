import assert from 'node:assert/strict';
import { join } from 'node:path';
import { writeFile } from 'node:fs/promises';
import { armFileChooser } from './file-chooser.js';
import { allCurrent, download, palette, views } from './drawing-browser.js';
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
// The window resized, and laid out at its new size.
async function resize(page, size) {
  await page.setViewportSize(size);
  await page.waitForFunction(({ width, height }) => window.innerWidth === width && window.innerHeight === height, size, { timeout: 10000 });
}
// Where `selector` is on screen once it has stopped moving: the same box, in a canvas of the same size, in two frames in a row. A
// sheet that was fitted is fitted again to a resized window one frame after the canvas takes its new size (a ResizeObserver), so a
// box read at once can be where the view was, and a press there finds paper.
const settledBox = (page, selector) => page.evaluate((target) => new Promise((resolve, reject) => {
  const began = performance.now();
  let last = '';
  const look = () => {
    const box = document.querySelector(target)?.getBoundingClientRect(), canvas = document.querySelector('#drawing-canvas').getBoundingClientRect();
    const key = box?.width > 0 ? JSON.stringify([box.x, box.y, box.width, box.height, canvas.width, canvas.height]) : '';
    if (key && key === last) { resolve({ x: box.x, y: box.y, width: box.width, height: box.height }); return; }
    if (performance.now() - began > 10000) { reject(new Error(`${target} did not settle on screen`)); return; }
    last = key;
    requestAnimationFrame(look);
  };
  requestAnimationFrame(look);
}), selector);
// A press on a command button that is disabled (a click would wait for it to be enabled): the mouse, at its middle.
async function pressDisabled(page, menu, id) {
  await page.locator(`#drawing-${menu}-menu-button`).click();
  const button = page.locator(`#drawing-${id}`);
  await button.waitFor({ state: 'visible' });
  assert.equal(await button.isDisabled(), true, `${id} is not available now`);
  const where = await settledBox(page, `#drawing-${id}`);
  await page.mouse.click(where.x + where.width / 2, where.y + where.height / 2);
}
// Opens Edit View of v1 by double-clicking it.
async function editView(page) {
  const view = await settledBox(page, '#drawing-canvas .dw-view[data-view="v1"] .dw-hit');
  await page.mouse.dblclick(view.x + view.width / 2, view.y + view.height / 2);
  await page.locator('#drawing-panel[aria-label="Edit View"]').waitFor({ state: 'visible' });
}
// The canvas notice and the open drawing panel do not overlap (the panel's message line and OK stay visible).
async function clearOfPanel(page) {
  await page.waitForFunction(() => {
    const a = document.querySelector('#canvas-notice').getBoundingClientRect(), b = document.querySelector('#drawing-panel').getBoundingClientRect();
    return a.height > 0 && b.height > 0 && (a.right <= b.left || b.right <= a.left || a.bottom <= b.top || b.bottom <= a.top);
  }, null, { timeout: 10000 });
}
// The project store's and the linked parts' bars shown with a result and an action (the parts bar's long, wrapping kind), or hidden
// again. Their modules draw them only on their own events, so what is set here stays while the test looks.
async function showBars(page, shown) {
  await page.evaluate((on) => {
    const texts = { 'store-notice': 'A newer save of "Messages" was made on another computer.', 'parts-notice': '2 steps of this project now fail after Get Latest of "Bracket": Undo restores the previous version of the part and of every step that uses it.' };
    for (const [id, text] of Object.entries(texts)) {
      const bar = document.getElementById(id);
      if (!on) { bar.hidden = true; bar.replaceChildren(); delete bar.dataset.kind; continue; }
      bar.dataset.kind = 'failed';
      const words = document.createElement('span'); words.textContent = text;
      const action = document.createElement('button'); action.type = 'button'; action.textContent = 'Undo';
      bar.replaceChildren(words, action);
      bar.hidden = false;
    }
  }, shown);
}
// With both bars shown: OK and Cancel of the open drawing panel are what a press at their middle reaches, and each bar is on screen,
// over the sheet and not over the panel.
async function panelButtonsFree(page, what) {
  const problem = () => page.evaluate(() => {
    const hits = (node) => { const box = node.getBoundingClientRect(); const hit = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2); return box.width > 0 && Boolean(hit && node.contains(hit)); };
    const panel = document.querySelector('#drawing-panel').getBoundingClientRect();
    for (const id of ['drawing-ok', 'drawing-cancel']) if (!hits(document.getElementById(id))) return `${id} is covered`;
    for (const id of ['store-notice', 'parts-notice']) {
      const bar = document.getElementById(id);
      const box = bar.getBoundingClientRect();
      if (bar.hidden || !box.height) return `${id} is not shown`;
      if (!hits(bar.querySelector('button'))) return `${id}'s action is covered`;
      if (box.left < panel.right && panel.left < box.right && box.top < panel.bottom && panel.top < box.bottom) return `${id} overlaps the panel`;
    }
    return '';
  });
  const deadline = Date.now() + 10000;
  let last = '';
  while (Date.now() < deadline) { last = await problem(); if (!last) return; await page.waitForTimeout(100); }
  assert.fail(`${what}: ${last}`);
}

// Drawing views answered by the test instead of the drawing engine: `fail` with `error`, or `hold` (never answered). '' lets them through.
async function drawingHook(page, mode, error = '') {
  await page.evaluate(([nextMode, nextError]) => {
    if (!window.__drawingHook) {
      window.__drawingHook = { mode: '', error: '' };
      const post = Worker.prototype.postMessage;
      Worker.prototype.postMessage = function (message, ...rest) {
        const hook = window.__drawingHook;
        if (hook.mode && message?.kind === 'analysis' && message.request?.op === 'drawingView') {
          if (hook.mode === 'fail') { const id = message.id; setTimeout(() => this.onmessage?.({ data: { id, error: hook.error } }), 0); }
          return undefined;
        }
        return post.call(this, message, ...rest);
      };
    }
    window.__drawingHook.mode = nextMode;
    window.__drawingHook.error = nextError;
  }, [mode, error]);
}
// An empty part of the paper, away from the view and the notice.
async function pressPaper(page) {
  const paper = await settledBox(page, '#drawing-canvas .dw-paper');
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
  await editView(page);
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
  // Changes that cancel each other out, then OK: nothing to change, so the panel closes with no message.
  await editView(page);
  const orientation = page.locator('#drawing-panel select[name="orientation"]');
  await orientation.selectOption('top');
  await orientation.selectOption('front');
  await page.locator('#drawing-ok').click();
  await page.locator('#drawing-panel').waitFor({ state: 'hidden' });
  await nowhere(page, /could not be changed/, { timeout: 5000 });
  assert.equal(await page.locator('#canvas-notice').isHidden(), true);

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
  // A panel opened while it shows: the notice keeps clear of it, beside it in a wide window and above it in a narrow one (where the
  // panel runs along the bottom), so its message line and OK are never covered.
  await editView(page);
  await clearOfPanel(page);
  const size = page.viewportSize();
  await resize(page, { width: 640, height: 800 });
  await clearOfPanel(page);
  await resize(page, size);
  await clearOfPanel(page);
  await page.locator('#drawing-cancel').click();
  await page.locator('#drawing-panel').waitFor({ state: 'hidden' });
  // The next export works (a download): the failure goes and the status line says what was written.
  await page.evaluate(() => { delete window.showSaveFilePicker; delete window.showOpenFilePicker; });
  const pdf = await download(page, 'Export PDF (All Sheets)');
  assert.ok(pdf.bytes.length > 0);
  await nowhere(page, /Could not export the drawing/, { timeout: 30000 });
  await onlyIn(page, '#status', /Exported 1 sheet as PDF/, { timeout: 30000 });

  // ---- 4. A view that fails: one canvas notice naming it; the view marked Failed (the failure in its tooltip), not the status line --
  await drawingHook(page, 'fail', 'the hidden-line removal failed (test)');
  await editView(page);
  await page.locator('#drawing-panel select[name="orientation"]').selectOption('bottom'); // never drawn before (top was, in 2)
  await page.locator('#drawing-ok').click();
  await page.locator('#drawing-panel').waitFor({ state: 'hidden' });
  const viewFailure = /Messages, Bottom view could not be drawn: the hidden-line removal failed \(test\)\. Update Views tries again\./;
  await onlyIn(page, '#canvas-notice', viewFailure, { timeout: 60000 });
  assert.equal(await page.locator('#canvas-notice').getAttribute('data-kind'), 'drawing');
  assert.equal((await views(page)).v1.state, 'failed');
  assert.equal(await page.locator('#drawing-canvas .dw-view[data-view="v1"] .dw-state').evaluate((node) => [node.firstChild.textContent, node.querySelector('title')?.textContent]).then(([label, tip]) => `${label}|${tip}`), 'Failed|the hidden-line removal failed (test)');
  assert.doesNotMatch(await status(page).textContent(), /failed/i, 'the status line does not count or repeat it');
  // Update Views tries again; once it draws, the notice goes.
  await drawingHook(page, '');
  await palette(page, 'Update Views');
  await allCurrent(page, 1);
  await nowhere(page, /could not be drawn/, { timeout: 30000 });

  // ---- 5. An export started while a view is out of date and cannot be computed (the engine restarting): refused, nothing written --
  // In one go, while the restarted engine loads: the view turned to Right (never drawn), OK, Export PDF.
  await editView(page);
  await page.evaluate(() => {
    document.querySelector('#restart-kernel').click();
    const orientation = document.querySelector('#drawing-panel select[name="orientation"]');
    orientation.value = 'right';
    orientation.dispatchEvent(new Event('change', { bubbles: true }));
    document.querySelector('#drawing-ok').click();
    document.querySelector('#drawing-export-pdf').click();
  });
  const stale = /Could not export the drawing as PDF: Messages: a view is not up to date\. Nothing was exported\./;
  await onlyIn(page, '#canvas-notice', stale, { timeout: 30000 });
  assert.equal(await page.locator('#canvas-notice').getAttribute('data-kind'), 'project');
  // The engine back and the view drawn, the next export works and the refusal goes.
  await palette(page, 'Update Views');
  await allCurrent(page, 1, 180000);
  await download(page, 'Export PDF (All Sheets)');
  await nowhere(page, /Could not export the drawing/, { timeout: 30000 });

  // ---- 6. The project store's and the linked parts' bars report results with actions: shown above the sheet, not under it ---------
  const onTop = await page.evaluate(() => ['store-notice', 'parts-notice'].map((id) => {
    const bar = document.getElementById(id);
    if (!bar) return `${id}: missing`;
    const was = { hidden: bar.hidden, html: bar.innerHTML };
    bar.hidden = false;
    bar.textContent = 'A bar over the sheet';
    const box = bar.getBoundingClientRect();
    const hit = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
    bar.innerHTML = was.html; bar.hidden = was.hidden;
    return box.width > 0 && hit && bar.contains(hit) ? '' : `${id}: covered by ${hit?.id || hit?.className || hit?.tagName}`;
  }).filter(Boolean));
  assert.deepEqual(onTop, [], 'the store\'s and the parts\' bars show above the sheet');
  // ...and never cover an open drawing panel: in a narrow window, where the panel runs along the bottom beside the bars, and in a low
  // wide one, where the panel at the side reaches down to them, OK and Cancel can be pressed while both bars show.
  const wide = page.viewportSize();
  for (const [width, height, what] of [[640, 800, 'a narrow window'], [1200, 460, 'a low wide window']]) {
    await resize(page, { width, height });
    await editView(page);
    await showBars(page, true);
    await panelButtonsFree(page, what);
    await page.locator('#drawing-cancel').click({ timeout: 10000 });
    await page.locator('#drawing-panel').waitFor({ state: 'hidden' });
    await showBars(page, false);
    await editView(page);
    await showBars(page, true);
    await panelButtonsFree(page, what);
    await page.locator('#drawing-ok').click({ timeout: 10000 });
    await page.locator('#drawing-panel').waitFor({ state: 'hidden' });
    await showBars(page, false);
  }
  await resize(page, wide);
  await palette(page, 'Finish Drawing');
  await page.waitForFunction(() => !document.body.classList.contains('drawing-mode'));
}
