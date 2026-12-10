import assert from 'node:assert/strict';
import { createProjector } from './projection.js';
import { expectTool, pickPlane, pointerTo } from './box-tool-browser.js';

// Failures and progress where the user is looking, and the values they keep retyping, with the real mouse and keyboard against the
// real kernel: a Fillet radius too large and a Shell thickness too large say so in plain words inside their panels (never "OCCT"),
// the raw text kept in data-raw-error; a slow operation shows the working state (spinner after a moment) and says what runs; an
// error outlives a redraw and goes with the next action; clicking a blocked ribbon button says why; a committed Shell thickness is
// the next default, also after a reload, while a new Fillet always starts at 1 mm; and OK stays reachable in tall panels at
// 1280 × 720. `shot` takes a screenshot by name.
// The page runs engineInitScript (engine-recovery-browser.js) so a kernel reply can be held.
const status = (page) => page.locator('#status');
const features = async (page) => JSON.parse(await status(page).getAttribute('data-features') || '[]');
const ready = (page) => page.waitForFunction(() => document.querySelector('#status').dataset.state === 'ready', null, { timeout: 60000 });
const idle = (page) => page.waitForFunction(() => {
  const s = document.querySelector('#status');
  return s.dataset.state === 'ready' && s.dataset.tool === 'idle';
}, null, { timeout: 60000 });
const accepted = (page, count) => page.waitForFunction((expected) => {
  const s = document.querySelector('#status');
  return s.dataset.state === 'ready' && JSON.parse(s.dataset.features || '[]').length === expected;
}, count, { timeout: 60000 });
const statusError = (page, pattern) => page.waitForFunction((source) => {
  const s = document.querySelector('#status');
  return s.dataset.state === 'error' && new RegExp(source).test(s.textContent);
}, pattern.source, { timeout: 60000 });
const shownError = (page, selector, pattern) => page.waitForFunction(([css, source]) => {
  const node = document.querySelector(css);
  return Boolean(node) && !node.hidden && new RegExp(source).test(node.textContent);
}, [selector, pattern.source], { timeout: 60000 });
const held = (page) => page.waitForFunction(() => Boolean(window.__held), null, { timeout: 30000 });
const release = (page) => page.evaluate(() => { const h = window.__held; window.__held = null; h?.worker.dispatchEvent(new MessageEvent('message', { data: h.data })); });
const focusCanvas = (page) => page.evaluate(() => document.querySelector('#viewport').focus({ preventScroll: true }));
// A real press on a button that may be disabled (Playwright's click waits for an enabled one).
async function pressAt(page, selector) {
  const box = await page.locator(selector).boundingBox();
  assert.ok(box, `${selector} is on screen`);
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
}

async function makeBox(page, { a = [0, 0], b = [30, 20] } = {}) {
  const before = (await features(page)).length;
  await page.getByRole('button', { name: 'Create Box', exact: true }).click();
  await pickPlane(page, 'XY');
  const first = await pointerTo(page, 'XY', a);
  await page.mouse.move(first.x, first.y);
  await page.mouse.click(first.x, first.y);
  await expectTool(page, 'size');
  const second = await pointerTo(page, 'XY', b);
  await page.mouse.move(second.x, second.y, { steps: 3 });
  await page.mouse.click(second.x, second.y);
  await expectTool(page, 'edit');
  await page.keyboard.press('Enter');
  await accepted(page, before + 1);
  await page.mouse.move(8, 8);
}
// Clicks the middle of an edge or a face of the 30 x 20 x 25 box.
async function clickAt(page, point, { edge = false } = {}) {
  const project = await createProjector(page);
  const near = project(point);
  await page.mouse.move(near.x + 4, near.y);
  await page.mouse.move(near.x, near.y);
  if (edge) await page.waitForFunction(() => document.querySelector('#viewport').dataset.preselectEdge !== '', null, { timeout: 5000 }).catch(() => {});
  await page.mouse.click(near.x, near.y);
  if (edge) await page.waitForFunction(() => JSON.parse(document.querySelector('#viewport').dataset.edges || '[]').length === 1, null, { timeout: 10000 });
}
async function typeInto(page, selector, value) {
  const input = page.locator(selector);
  await input.fill(String(value));
  await input.dispatchEvent('input');
}

export async function exerciseFeedback(page, { shot = async () => {}, reload = async () => {} } = {}) {
  await ready(page);

  // 1. Clicking a blocked ribbon button says why, as its key does; its attributes stay as they were.
  assert.equal(await page.locator('#tool-round').isDisabled(), true);
  await pressAt(page, '#tool-round');
  await page.waitForFunction(() => document.querySelector('#status').dataset.blocked === 'Needs a body with edges', null, { timeout: 10000 });
  assert.match(await status(page).innerText(), /^Needs a body with edges/);
  assert.equal(await page.locator('#tool-round').getAttribute('data-reason'), 'Needs a body with edges');
  assert.equal(await page.locator('#tool-round').isDisabled(), true, 'the click changes nothing about the button');
  await shot('blocked-click');
  // The next action ends the notice.
  await page.mouse.click(700, 500);
  await page.waitForFunction(() => !document.querySelector('#status').dataset.blocked, null, { timeout: 10000 });

  // 2. A Fillet radius too large: a plain sentence in the Fillet panel's own error line, the same one in the status line.
  await makeBox(page);
  await clickAt(page, [30, 10, 25], { edge: true });
  await page.locator('#tool-round').click();
  await page.locator('#round-panel').waitFor({ state: 'visible' });
  assert.equal(await page.locator('#round-size').inputValue(), '1', 'a new fillet starts at 1 mm');
  await typeInto(page, '#round-size', '40');
  await shownError(page, '#round-error', /radius is too large/);
  const roundError = await page.locator('#round-error').innerText();
  assert.doesNotMatch(roundError, /OCCT/, 'no kernel prefix in the panel');
  assert.equal(await page.locator('#round-error').getAttribute('role'), 'alert');
  assert.match(await page.locator('#round-error').getAttribute('data-raw-error'), /^OCCT round failed: /, 'the raw text stays available');
  await statusError(page, /radius is too large/);
  assert.doesNotMatch(await status(page).innerText(), /OCCT/, 'no kernel prefix in the status line');
  assert.match(await status(page).getAttribute('data-raw-error') ?? '', /OCCT round failed/);
  await shot('fillet-error');

  // 3. While Fillet cannot be applied, the other tools are blocked; clicking one says why, in the status line and the Fillet panel.
  assert.equal(await page.locator('#tool-shell').isDisabled(), true);
  await pressAt(page, '#tool-shell');
  await page.waitForFunction(() => /^Fillet can't be applied: The radius is too large/.test(document.querySelector('#status').dataset.blocked ?? ''), null, { timeout: 10000 });
  assert.match(await page.locator('#round-error').innerText(), /^Fillet can't be applied: The radius is too large.*Fix it or press Esc\.$/);
  assert.doesNotMatch(await page.locator('#round-error').innerText(), /OCCT/);
  await shot('blocked-cannot-apply');

  // 4. The error goes with the next action (a valid size).
  await typeInto(page, '#round-size', '2');
  await page.waitForFunction(() => document.querySelector('#status').dataset.state !== 'error' && document.querySelector('#round-error').hidden, null, { timeout: 60000 });
  await page.locator('#round-ok').click();
  await accepted(page, 2);
  await idle(page);

  // 6. A slow operation: the status line says what runs at once; the spinner (data-busy) joins after a moment, not before.
  await page.evaluate(() => {
    window.__busyLog = [];
    const s = document.querySelector('#status');
    new MutationObserver(() => window.__busyLog.push({ at: performance.now(), state: s.dataset.state, busy: s.dataset.busy ?? '' }))
      .observe(s, { attributes: true, attributeFilter: ['data-state', 'data-busy'] });
  });
  await page.evaluate(() => { window.__holdNext = true; });
  await focusCanvas(page);
  await page.keyboard.press('Control+z');
  await held(page);
  await page.waitForFunction(() => document.querySelector('#status').dataset.busy === 'true', null, { timeout: 10000 });
  assert.match(await status(page).innerText(), /^Undoing… · Esc stops it/);
  const log = await page.evaluate(() => window.__busyLog);
  const working = log.find((entry) => entry.state === 'working');
  const busy = log.find((entry) => entry.busy === 'true');
  assert.ok(working && busy, JSON.stringify(log));
  assert.ok(busy.at - working.at >= 250, `the spinner waits for a moment (${Math.round(busy.at - working.at)} ms)`);
  await shot('working');
  await release(page);
  await accepted(page, 1);
  await page.waitForFunction(() => !document.querySelector('#status').dataset.busy, null, { timeout: 10000 });
  // Redo brings the fillet back for what follows.
  await focusCanvas(page);
  await page.keyboard.press('Control+y');
  await accepted(page, 2);

  // 7. Fillet opens at 1 mm again, not at the 2 mm committed last (a size that suits one edge can be far too large on the next).
  await clickAt(page, [0, 10, 25], { edge: true });
  await page.locator('#tool-round').click();
  await page.locator('#round-panel').waitFor({ state: 'visible' });
  assert.equal(await page.locator('#round-size').inputValue(), '1', 'a new fillet starts at 1 mm, not the last committed radius');
  await page.locator('#round-cancel').click();
  await idle(page);

  // 8. An error stays through a redraw for something else, until the next action: here one a module writes into the status line
  // itself (as the sketch's Extrude start does), and the redraw is the Shell's hover over a face (a full render: data-shell-hover).
  await clickAt(page, [15, 10, 25]);
  await page.locator('#tool-shell').click();
  await page.locator('#shell-panel').waitFor({ state: 'visible' });
  assert.equal(await page.locator('#shell-inside').inputValue(), '2', 'nothing remembered yet: the built-in 2 mm');
  // The 2 mm preview is on screen first (a newer result is the model moving on, which would rightly end the error).
  await page.waitForFunction(() => { const s = document.querySelector('#status'); return s.dataset.state === 'ready' && Boolean(s.dataset.previewFeature); }, null, { timeout: 60000 });
  await page.evaluate(() => { const s = document.querySelector('#status'); s.textContent = 'Simulated module error.'; s.dataset.state = 'error'; });
  const hoverBefore = await status(page).getAttribute('data-shell-hover');
  const project = await createProjector(page);
  for (const point of [[30, 10, 12], [15, 0, 12], [0, 10, 12]]) {
    const at = project(point);
    await page.mouse.move(at.x, at.y, { steps: 3 });
  }
  await page.waitForFunction((before) => (document.querySelector('#status').dataset.shellHover ?? null) !== before, hoverBefore, { timeout: 10000 });
  assert.match(await status(page).innerText(), /^Simulated module error\./, 'the redraw did not overwrite it');
  assert.equal(await status(page).getAttribute('data-error-stale'), 'true');
  assert.equal(await status(page).getAttribute('data-state'), 'error');

  // 9. A Shell thickness too large (typing is the next action: the old error goes): plain words in the Shell panel; then 3 mm is
  // committed and is the next default.
  await typeInto(page, '#shell-inside', '15');
  await shownError(page, '#shell-note', /Inside Thickness 15 mm leaves no room for the cavity/);
  assert.doesNotMatch(await status(page).innerText(), /Simulated/, 'the earlier error went with the typing');
  assert.doesNotMatch(await page.locator('#shell-note').innerText(), /OCCT/);
  await statusError(page, /leaves no room for the cavity/);
  await typeInto(page, '#shell-inside', '3');
  await page.waitForFunction(() => document.querySelector('#status').dataset.state === 'ready' && document.querySelector('#shell-note').hidden, null, { timeout: 60000 });
  await page.locator('#shell-ok').click();
  await accepted(page, 3);
  await idle(page);
  await clickAt(page, [15, 10, 23]);
  await page.locator('#tool-shell').click();
  await page.locator('#shell-panel').waitFor({ state: 'visible' });
  assert.equal(await page.locator('#shell-inside').inputValue(), '3', 'Shell opens at the last committed thickness');
  await shot('remembered-shell');
  await page.locator('#shell-cancel').click();
  await idle(page);

  // 10. After a reload: Shell still opens at 3 mm; no fillet size is kept.
  await reload();
  await ready(page);
  await makeBox(page);
  await clickAt(page, [15, 10, 25]);
  await page.locator('#tool-shell').click();
  await page.locator('#shell-panel').waitFor({ state: 'visible' });
  assert.equal(await page.locator('#shell-inside').inputValue(), '3', 'remembered across a reload');
  await page.locator('#shell-cancel').click();
  await idle(page);
  const stored = await page.evaluate(() => JSON.parse(localStorage.getItem('idea-foundry.last-values')));
  assert.equal(stored.version, 1);
  assert.equal(stored.values['shell.inside'], '3');
  assert.equal(stored.values['fillet.size'], undefined, 'a fillet size is not remembered');
  assert.ok(Object.values(stored.values).every((value) => typeof value !== 'object'), 'only typed values, no document content');

  // 11. Grid visibility survives a reload too. The selection mode does not: a reload starts with everything selectable, so a
  // filter set yesterday cannot leave bodies unclickable today.
  await page.locator('#toggle-grid').click();
  assert.equal(await page.locator('#toggle-grid').getAttribute('aria-pressed'), 'false');
  await page.waitForFunction(() => JSON.parse(localStorage.getItem('idea-foundry.view-preferences') ?? '{}').values?.grid === false, null, { timeout: 10000 });
  await focusCanvas(page);
  await page.keyboard.press('3');
  await reload();
  await ready(page);
  assert.equal(await page.locator('#toggle-grid').getAttribute('aria-pressed'), 'false', 'the grid stays hidden');
  assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('idea-foundry.view-preferences') ?? '{}').values?.['select.filters']), undefined, 'the selection mode is not stored');
  await page.locator('#toggle-grid').click();
  assert.equal(await page.locator('#toggle-grid').getAttribute('aria-pressed'), 'true');
}

// OK and Cancel of tall panels stay on screen at 1280 × 720: each panel scrolls inside, its footer stays at its bottom.
export async function exercisePanelReach(page, { shot = async () => {} } = {}) {
  await ready(page);
  await makeBox(page);
  const reachable = (selector) => page.evaluate((ok) => {
    const button = document.querySelector(ok);
    const panel = button.closest('section');
    const rect = button.getBoundingClientRect();
    const view = document.querySelector('#viewport').getBoundingClientRect();
    const top = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
    return { inView: rect.top >= view.top && rect.bottom <= Math.min(view.bottom, window.innerHeight), owner: top === button || button.contains(top), scrolls: panel.scrollHeight > panel.clientHeight + 1, panelBottom: panel.getBoundingClientRect().bottom, viewBottom: view.bottom, rect: [rect.top, rect.bottom] };
  }, selector);
  // Fillet with a variable radius and a second edge set: every row the panel can show.
  await clickAt(page, [30, 10, 25], { edge: true });
  await page.locator('#tool-round').click();
  await page.locator('#round-panel').waitFor({ state: 'visible' });
  await page.locator('#round-radius-type').selectOption('variable');
  await page.locator('#round-add-set').click();
  let check = await reachable('#round-ok');
  assert.ok(check.inView && check.owner, `Fillet OK reachable: ${JSON.stringify(check)}`);
  await page.locator('#round-cancel').click();
  await idle(page);
  // Hole, counterbore and tapped: the tallest Create panel.
  await page.locator('#create-menu-button').click();
  await page.locator('#create-menu-hole').click();
  await page.locator('#create-panel').waitFor({ state: 'visible' });
  await page.locator('#create-hole-type').selectOption('counterbore');
  await page.locator('#create-tap').selectOption('tapped');
  check = await reachable('#create-ok');
  assert.ok(check.inView && check.owner, `Hole OK reachable: ${JSON.stringify(check)}`);
  // Scrolled to the top, OK is still at the panel's bottom.
  await page.locator('#create-panel').evaluate((panel) => { panel.scrollTop = 0; });
  check = await reachable('#create-ok');
  assert.ok(check.inView && check.owner, `Hole OK reachable at the top of the panel: ${JSON.stringify(check)}`);
  await shot('tall-panel-1280x720');
  await page.locator('#create-cancel').click();
  await idle(page);
}
