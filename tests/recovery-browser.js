import assert from 'node:assert/strict';
import { startToEdit } from './box-tool-browser.js';
import { originPlane } from './origin-pick.js';

// Recovery copies through the real page: a change then a reload offers the work back, Recover restores the steps and leaves the
// project unsaved, Discard removes the offer for good, a saved project leaves nothing to offer, an open sketch comes back as a
// finished sketch step, another live tab's copy is never offered, several orphaned copies can be stepped through or discarded, and
// the bar never takes focus or a click meant for the canvas.
const status = (page) => page.locator('#status');
const dataset = (page, name) => status(page).getAttribute(`data-${name}`);
const features = async (page) => JSON.parse((await dataset(page, 'features')) || '[]');
const banner = (page) => page.locator('#doc-banner');
const ready = (page) => page.waitForSelector('#status[data-state="ready"]', { timeout: 90000 });
const settled = (page, count) => page.waitForFunction((expected) => {
  const s = document.querySelector('#status');
  return s.dataset.state === 'ready' && s.dataset.tool === 'idle' && JSON.parse(s.dataset.features || '[]').length === expected;
}, count, { timeout: 30000 });
const addBox = async (page, a, b, expected) => {
  await startToEdit(page, { a, b });
  await ready(page);
  await page.locator('#box-ok').click();
  await settled(page, expected);
};
// What is in this browser's recovery store (read directly, so a test waits for the real write).
const stored = (page) => page.evaluate(() => new Promise((resolve, reject) => {
  const request = indexedDB.open('idea-foundry-recovery', 1);
  request.onerror = () => reject(request.error);
  request.onsuccess = () => {
    const db = request.result;
    const all = db.transaction('summaries').objectStore('summaries').getAll();
    all.onsuccess = () => { db.close(); resolve(all.result); };
    all.onerror = () => reject(all.error);
  };
}));
const waitStored = async (page, test, what, timeout = 20000) => {
  const until = Date.now() + timeout;
  let records = [];
  while (Date.now() < until) {
    records = await stored(page);
    if (test(records)) return records;
    await page.waitForTimeout(250);
  }
  throw new Error(`${what}: stored ${JSON.stringify(records)}`);
};
const reload = async (page) => { await page.reload(); await ready(page); await page.waitForFunction(() => document.querySelector('#status').dataset.recovery !== undefined, null, { timeout: 20000 }); };
const offerText = async (page) => (await banner(page).locator('.recovery-text').innerText()).trim();
const visible = (page) => banner(page).isVisible();
// The bar drops a recovered copy only after this page's own copy is written, so wait for the count instead of reading it once.
const expectCount = (page, count) => page.waitForFunction((expected) => document.querySelector('#doc-banner').dataset.count === expected, String(count), { timeout: 20000 });

export async function exerciseRecovery(context, page) {
  // ---- 1. A fresh page has nothing to offer and no banner over the canvas --------------------------------------------------------
  await page.waitForFunction(() => document.querySelector('#status').dataset.recovery === 'none', null, { timeout: 20000 });
  assert.equal(await visible(page), false, 'no banner without recovered work');

  // ---- 2. A change, then a reload: the work is offered (never restored by itself) ------------------------------------------------
  await addBox(page, [0, 0], [30, 20], 1);
  await page.waitForSelector('#status[data-recovery="kept"]', { timeout: 20000 });
  await reload(page);
  assert.deepEqual(await features(page), [], 'a reload starts with an empty workspace');
  await banner(page).waitFor({ state: 'visible', timeout: 20000 });
  assert.match(await offerText(page), /^Unsaved work from \d{2}:\d{2} found: "Untitled", 1 step\.$/);
  assert.equal(await banner(page).getAttribute('data-count'), '1');
  assert.equal(await page.getByRole('button', { name: 'Next', exact: true }).count(), 0, 'one copy: no Next');
  // The bar takes no focus and no keys, and its text lets a canvas click through.
  assert.equal(await page.evaluate(() => Boolean(document.activeElement?.closest('#doc-banner'))), false);
  const through = await page.evaluate(() => {
    const box = document.querySelector('#doc-banner .recovery-text').getBoundingClientRect();
    const hit = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
    return { bar: Boolean(hit?.closest('#doc-banner')), viewport: Boolean(hit?.closest('#viewport')) };
  });
  assert.deepEqual(through, { bar: false, viewport: true }, 'a click on the bar text reaches the canvas');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Escape');
  assert.equal(await visible(page), true, 'Enter and Esc do not answer the offer');
  assert.deepEqual(await features(page), []);

  // ---- 3. Recover restores the steps and leaves the project unsaved ---------------------------------------------------------------
  await page.getByRole('button', { name: 'Recover', exact: true }).click();
  await settled(page, 1);
  await banner(page).waitFor({ state: 'hidden' });
  assert.equal(await dataset(page, 'project-dirty'), 'true');
  assert.equal((await page.locator('.doc-tab').innerText()).trim(), 'Untitled*');
  assert.match(await status(page).innerText(), /Recovered "Untitled" · 1 step · not saved yet/);
  assert.equal(await page.evaluate(() => Boolean(document.activeElement?.closest('#doc-banner'))), false, 'clicking a bar button leaves no focus on it');
  // Exactly one copy remains: this page's own (the recovered one was replaced, not duplicated).
  await waitStored(page, (records) => records.length === 1 && records[0].steps === 1, 'the recovered page keeps its own copy');

  // ---- 4. Discard removes the offer for good -----------------------------------------------------------------------------------
  await reload(page);
  await banner(page).waitFor({ state: 'visible', timeout: 20000 });
  assert.equal(await banner(page).getAttribute('data-count'), '1');
  await page.getByRole('button', { name: 'Discard', exact: true }).click();
  await banner(page).waitFor({ state: 'hidden' });
  await waitStored(page, (records) => records.length === 0, 'Discard deletes the copy');
  await reload(page);
  assert.equal(await visible(page), false, 'a discarded copy is not offered again');

  // ---- 5. A saved project leaves nothing to offer; Save during an open sketch says the sketch is not in the file ----------------
  await addBox(page, [0, 0], [30, 20], 1);
  await page.waitForSelector('#status[data-recovery="kept"]', { timeout: 20000 });
  await page.keyboard.press('Control+s');
  await page.locator('#project-dialog').waitFor({ state: 'visible' });
  await page.locator('#project-dialog-name').fill('Saved part');
  await Promise.all([page.waitForEvent('download'), page.locator('#project-dialog-ok').click()]);
  await page.waitForSelector('#status[data-recovery="none"]', { timeout: 20000 });
  await waitStored(page, (records) => records.length === 0, 'saving deletes the copy');
  await reload(page);
  assert.equal(await visible(page), false, 'a saved project gives no offer');

  // ---- 6. An open sketch is kept and comes back as a finished sketch step ---------------------------------------------------------
  await page.getByRole('button', { name: 'Create Sketch', exact: true }).click();
  await originPlane(page, 'XY').click();
  await page.locator('#sketch-panel[data-phase="draw"]').waitFor();
  await page.getByRole('button', { name: 'Circle', exact: true }).click();
  await page.getByLabel('Sketch local X', { exact: true }).fill('10');
  await page.getByLabel('Sketch local Y', { exact: true }).fill('10');
  await page.locator('#sketch-enter').click();
  await page.locator('#sketch-size').fill('10');
  await page.locator('#sketch-enter').click();
  await waitStored(page, (records) => records.length === 1 && records[0].sketch === true && records[0].steps === 0, 'an open sketch on a clean document is kept');
  await page.keyboard.press('Control+s');
  await page.locator('#project-dialog').waitFor({ state: 'visible' });
  await page.locator('#project-dialog-name').fill('Sketchy');
  await Promise.all([page.waitForEvent('download'), page.locator('#project-dialog-ok').click()]);
  await page.waitForFunction(() => /the open sketch is not in the file until you finish it/.test(document.querySelector('#status').textContent), null, { timeout: 10000 });
  assert.equal(await dataset(page, 'state'), 'ready', 'the note is not an error');
  await waitStored(page, (records) => records.length === 1 && records[0].name === 'Sketchy' && records[0].sketch === true, 'the open sketch stays kept after Save');
  await reload(page);
  await banner(page).waitFor({ state: 'visible', timeout: 20000 });
  assert.match(await offerText(page), /found: "Sketchy", 0 steps and an open sketch\.$/);
  await page.getByRole('button', { name: 'Recover', exact: true }).click();
  await settled(page, 1);
  const [sketch] = await features(page);
  assert.equal(sketch.type, 'sketch');
  assert.match(await status(page).innerText(), /Recovered "Sketchy" · 1 step · the open sketch was restored as a finished sketch step/);
  assert.equal(await dataset(page, 'project-dirty'), 'true');
  assert.equal((await page.locator('.doc-tab').innerText()).trim(), 'Sketchy*');

  // ---- 7. Another live tab's copy is never offered; once it closes, it is --------------------------------------------------------
  // Start from a clean page: close this document without saving (its copy goes with it; the last tab leaves a fresh Untitled one).
  await page.locator('#file-menu-button').click();
  await page.locator('#file-close-document').click();
  await page.locator('#close-document-dialog').waitFor({ state: 'visible' });
  await page.locator('#close-document-discard').click();
  await settled(page, 0);
  assert.equal((await page.locator('.doc-tab').innerText()).trim(), 'Untitled');
  await waitStored(page, (records) => records.length === 0, 'closing without saving leaves no copy');
  const other = await context.newPage();
  await other.goto(page.url());
  await ready(other);
  await addBox(other, [0, 0], [30, 20], 1);
  await other.waitForSelector('#status[data-recovery="kept"]', { timeout: 20000 });
  await addBox(other, [40, 0], [60, 15], 2);
  await waitStored(other, (records) => records.length === 1 && records[0].steps === 2, 'the other tab keeps its copy');
  await reload(page);
  assert.equal(await visible(page), false, 'a live tab\'s copy is not offered');
  await other.close();

  // ---- 8. Several orphaned copies: the newest is offered, the others can be stepped to or all discarded ---------------------------
  // This page now has unsaved work of its own; the closed tab's copy is offered, and recovering opens it in a tab of its own.
  await addBox(page, [0, 0], [10, 10], 1);
  await page.waitForSelector('#status[data-recovery="kept"]', { timeout: 20000 });
  await reload(page); // leaves this page's copy behind too: two orphans
  await banner(page).waitFor({ state: 'visible', timeout: 20000 });
  assert.equal(await banner(page).getAttribute('data-count'), '2');
  const first = await offerText(page);
  assert.match(first, /found: "Untitled", 1 step\. 1 other copy \(1 of 2\)\.$/, 'the newest copy (this tab, one step) comes first');
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  assert.match(await offerText(page), /found: "Untitled", 2 steps\. 1 other copy \(2 of 2\)\.$/);
  // Unsaved work in this page is never replaced: the copy opens in a new tab beside it, with no question.
  await addBox(page, [0, 0], [10, 10], 1);
  await page.getByRole('button', { name: 'Recover', exact: true }).click();
  await settled(page, 2);
  await expectCount(page, 1);
  assert.deepEqual(await page.evaluate(() => [...document.querySelectorAll('#doc-tabs .doc-tab')].map((tab) => tab.textContent.trim())), ['Untitled*', 'Untitled*'], 'both documents are open');
  page.once('dialog', (dialog) => { assert.match(dialog.message(), /Discard all/); void dialog.accept(); });
  await reload(page); // this page's two copies (1 and 2 steps) plus the earlier one (1 step)
  await expectCount(page, 3);
  await page.getByRole('button', { name: 'Discard all', exact: true }).click();
  await banner(page).waitFor({ state: 'hidden' });
  await waitStored(page, (records) => records.length === 0, 'Discard all deletes every offered copy');
  await reload(page);
  assert.equal(await visible(page), false);

  // ---- 9. A step accepted just before the page is left is in the copy --------------------------------------------------------------
  await addBox(page, [0, 0], [30, 20], 1);
  await page.waitForSelector('#status[data-recovery="kept"]', { timeout: 20000 });
  await addBox(page, [40, 0], [60, 15], 2);
  await page.reload(); // at once, before the second step's own copy is due: leaving the page writes it
  await ready(page);
  await banner(page).waitFor({ state: 'visible', timeout: 20000 });
  assert.match(await offerText(page), /found: "Untitled", 2 steps\.$/, 'the step accepted just before leaving is in the copy');
  await page.getByRole('button', { name: 'Discard', exact: true }).click();
  await banner(page).waitFor({ state: 'hidden' });
}
