import assert from 'node:assert/strict';
import { createProjector } from './projection.js';
import { expectTool, pickPlane, pointerTo } from './box-tool-browser.js';
import { carriers, nowhere, onlyIn } from './message-places.js';
import { originPlane } from './origin-pick.js';
import { planePoint } from '../src/frames.js';

// Failures and progress where the user is looking, and the values they keep retyping, with the real mouse and keyboard against the
// real kernel: a Fillet radius too large and a Shell thickness too large say so in plain words inside their panels only (never
// "OCCT", never in the status line as well: docs/MESSAGES.md), the raw text kept in data-raw-error; a slow operation shows the
// working state (spinner after a moment) and says what runs; clicking a blocked ribbon button says why; a committed Shell thickness
// is the next default, also after a reload, while a new Fillet always starts at 1 mm; and OK stays reachable in tall panels at
// 1280 × 720. exerciseMessagePlaces: each failure in exactly one place, cleared at the right moment. `shot` takes a screenshot by
// name.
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
// data-state="error" says a failure shows somewhere (a panel or the canvas notice); the status line's text never carries it.
const errorState = (page) => page.waitForFunction(() => document.querySelector('#status').dataset.state === 'error', null, { timeout: 60000 });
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

  // 2. A Fillet radius too large: a plain sentence in the Fillet panel's own error line, under the Radius field, and nowhere else.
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
  await errorState(page);
  await onlyIn(page, '#round-error', /radius is too large/);
  assert.doesNotMatch(await status(page).innerText(), /OCCT|too large/, 'not in the status line as well');
  assert.equal(await status(page).getAttribute('data-raw-error'), null);
  assert.equal(await page.locator('#round-size').getAttribute('aria-invalid'), 'true', 'the field it concerns is marked');
  assert.match(await page.locator('#round-size').getAttribute('aria-describedby') ?? '', /\bround-error\b/);
  assert.ok(await page.evaluate(() => document.querySelector('#round-size').closest('.panel-row').nextElementSibling?.id === 'round-error'), 'the line sits under the Radius row');
  assert.match(await page.locator('#round-ok').getAttribute('aria-describedby') ?? '', /\bround-error\b/, 'OK says why it cannot apply');
  await shot('fillet-error');

  // 3. While Fillet cannot be applied, the other tools are blocked; clicking one says why, in the Fillet panel (the status line keeps
  // the reason as its data-blocked hook only).
  assert.equal(await page.locator('#tool-shell').isDisabled(), true);
  await pressAt(page, '#tool-shell');
  await page.waitForFunction(() => /^Fillet can't be applied: The radius is too large/.test(document.querySelector('#status').dataset.blocked ?? ''), null, { timeout: 10000 });
  assert.match(await page.locator('#round-error').innerText(), /^Fillet can't be applied: The radius is too large.*Fix it or press Esc\.$/);
  assert.doesNotMatch(await page.locator('#round-error').innerText(), /OCCT/);
  await onlyIn(page, '#round-error', /can't be applied/);
  await shot('blocked-cannot-apply');

  // 4. The error goes with the next action (a valid size).
  await typeInto(page, '#round-size', '2');
  await page.waitForFunction(() => document.querySelector('#status').dataset.state !== 'error' && document.querySelector('#round-error').hidden, null, { timeout: 60000 });
  await nowhere(page, /too large|can't be applied/);
  assert.notEqual(await page.locator('#round-size').getAttribute('aria-invalid'), 'true', 'the field is no longer marked');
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

  // 8. Shell opens at the built-in 2 mm, and its preview shows.
  await clickAt(page, [15, 10, 25]);
  await page.locator('#tool-shell').click();
  await page.locator('#shell-panel').waitFor({ state: 'visible' });
  assert.equal(await page.locator('#shell-inside').inputValue(), '2', 'nothing remembered yet: the built-in 2 mm');
  await page.waitForFunction(() => { const s = document.querySelector('#status'); return s.dataset.state === 'ready' && Boolean(s.dataset.previewFeature); }, null, { timeout: 60000 });

  // 9. A Shell thickness too large: plain words in the Shell panel only, under the thickness; then 3 mm is committed and is the
  // next default.
  await typeInto(page, '#shell-inside', '15');
  await shownError(page, '#shell-note', /Inside Thickness 15 mm leaves no room for the cavity/);
  assert.doesNotMatch(await page.locator('#shell-note').innerText(), /OCCT/);
  await errorState(page);
  await onlyIn(page, '#shell-note', /leaves no room for the cavity/);
  assert.equal(await page.locator('#shell-inside').getAttribute('aria-invalid'), 'true');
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

// Each failure in exactly one place, cleared at the right moment (docs/MESSAGES.md), with the real mouse, keyboard and kernel:
// an Extrude with no closed profile says so in its panel; a step that breaks after an upstream edit is marked in the timeline and
// named by one canvas notice whose Edit opens it (the panel then says it, the notice waits), Dismiss hides it until it changes,
// Undo clears it; a failed save is the canvas notice (never a dialog, never the status line), and the next save clears it.
export async function exerciseMessagePlaces(page, { shot = async () => {} } = {}) {
  await ready(page);

  // 1. An Extrude with no closed profile: a sketch with one open line, then E.
  await page.getByRole('button', { name: 'Create Sketch', exact: true }).click();
  await originPlane(page, 'XY').click();
  await page.locator('#sketch-panel[data-phase="draw"]').waitFor();
  await page.getByRole('button', { name: 'Line', exact: true }).click();
  const project = await createProjector(page);
  for (const uv of [[-60, -40], [-30, -40]]) {
    const q = project(planePoint('XY', ...uv));
    await page.keyboard.down('Alt');
    await page.mouse.move(q.x, q.y, { steps: 2 });
    await page.mouse.click(q.x, q.y);
    await page.keyboard.up('Alt');
  }
  await page.keyboard.press('e');
  await page.locator('#extrude-panel[data-pick="none"]').waitFor({ state: 'visible', timeout: 30000 });
  await onlyIn(page, '#extrude-error', /no closed profile/);
  assert.match(await status(page).innerText(), /^Extrude · select a closed sketch profile or a flat face · Esc: Cancel/, 'the status line says what Extrude expects, not the problem again');
  await shot('places-extrude-no-profile');
  await page.keyboard.press('Escape');
  await page.locator('#extrude-panel').waitFor({ state: 'hidden' });
  await nowhere(page, /no closed profile/);

  // 2. A Fillet that an upstream edit breaks: the box gets shorter and lower than the fillet's radius (a rebuilt round keeps
  // OpenCascade's sound result, which an 8 mm fillet still has on a box only 5 mm high, but not on one 5 mm long as well).
  await makeBox(page);
  await clickAt(page, [30, 10, 25], { edge: true });
  await page.locator('#tool-round').click();
  await page.locator('#round-panel').waitFor({ state: 'visible' });
  await typeInto(page, '#round-size', '8');
  await page.waitForFunction(() => { const s = document.querySelector('#status'); return s.dataset.state === 'ready' && s.dataset.previewFeature; }, null, { timeout: 60000 });
  await page.locator('#round-ok').click();
  await accepted(page, 3);
  await idle(page);
  await page.locator('.timeline-feature[data-index="1"]').dblclick();
  await page.locator('#box-panel').waitFor({ state: 'visible' });
  await typeInto(page, '#panel-length', '5');
  await typeInto(page, '#panel-height', '5');
  await page.waitForFunction(() => { const s = document.querySelector('#status'); const f = JSON.parse(s.dataset.previewFeature || '{}'); return s.dataset.state === 'ready' && f.height === 5 && f.length === 5; }, null, { timeout: 60000 });
  await page.locator('#box-ok').click();
  await page.locator('#box-panel').waitFor({ state: 'hidden' });
  await page.waitForFunction(() => document.querySelector('.timeline-feature[data-index="2"]')?.dataset.status === 'error', null, { timeout: 60000 });
  await onlyIn(page, '#canvas-notice', /could not be rebuilt/);
  const notice = await page.locator('#canvas-notice .canvas-notice-text').innerText();
  assert.match(notice, /^Round 1 could not be rebuilt\. /, `the notice names the step: ${notice}`);
  assert.equal(await page.locator('#canvas-notice').getAttribute('data-kind'), 'steps');
  assert.equal(await page.locator('#canvas-notice').getAttribute('role'), 'alert', 'the one place is the live region');
  const reason = notice.replace(/^Round 1 could not be rebuilt\. /, '');
  assert.equal(await page.locator('#canvas-notice button[data-action="edit"]').innerText(), 'Edit Round 1', 'the repair action names it');
  assert.ok((await page.locator('.timeline-feature[data-index="2"]').getAttribute('title')).endsWith(`Error: ${reason}`), 'the timeline step says the same words on hover');
  assert.doesNotMatch(await status(page).innerText(), /rebuilt|too large/, 'not in the status line as well');
  await shot('places-step-notice');

  // Edit (the repair) opens the step: its panel says the failure in the same words, and the notice waits while it is open.
  await page.locator('#canvas-notice button[data-action="edit"]').click();
  await page.locator('#round-panel').waitFor({ state: 'visible' });
  const first = reason.split(/(?<=\.) /)[0];
  await onlyIn(page, '#round-error', new RegExp(first.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
  await page.keyboard.press('Escape');
  await page.locator('#round-panel').waitFor({ state: 'hidden' });
  await onlyIn(page, '#canvas-notice', /could not be rebuilt/);

  // Dismiss hides it while the failure is the same; Undo clears the failure; Redo brings it back, and the notice with it.
  await page.locator('#canvas-notice button[data-action="dismiss"]').click();
  await nowhere(page, /could not be rebuilt/);
  assert.equal(await page.locator('.timeline-feature[data-index="2"]').getAttribute('data-status'), 'error', 'the timeline still marks it');
  // The dismissal holds while the same failure lasts: through a command opened and cancelled (Box, Measure) and through a change
  // committed and undone elsewhere in the model (a second box).
  const openCommand = () => page.locator('#status').getAttribute('data-open-command');
  for (const button of ['#create-box', '#tool-measure']) {
    await page.mouse.move(8, 8);
    await page.locator(button).click();
    await page.waitForFunction(() => Boolean(document.querySelector('#status').dataset.openCommand), null, { timeout: 10000 });
    await focusCanvas(page);
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => !document.querySelector('#status').dataset.openCommand, null, { timeout: 10000 });
    await idle(page);
    await page.waitForTimeout(300);
    assert.deepEqual(await carriers(page, /could not be rebuilt/), [], `still dismissed after ${button} closes`);
    assert.equal(await openCommand(), null);
  }
  await makeBox(page, { a: [60, 0], b: [80, 20] });
  await idle(page);
  await page.waitForTimeout(300);
  assert.deepEqual(await carriers(page, /could not be rebuilt/), [], 'still dismissed after another change');
  await focusCanvas(page);
  await page.keyboard.press('Control+z');
  await accepted(page, 3);
  await idle(page);
  await page.waitForTimeout(300);
  assert.deepEqual(await carriers(page, /could not be rebuilt/), [], 'still dismissed after that change is undone');
  await focusCanvas(page);
  await page.keyboard.press('Control+z');
  await page.waitForFunction(() => document.querySelector('.timeline-feature[data-index="2"]')?.dataset.status === 'active', null, { timeout: 60000 });
  await nowhere(page, /could not be rebuilt/);
  await page.keyboard.press('Control+y');
  await page.waitForFunction(() => document.querySelector('.timeline-feature[data-index="2"]')?.dataset.status === 'error', null, { timeout: 60000 });
  await onlyIn(page, '#canvas-notice', /could not be rebuilt/);
  await page.keyboard.press('Control+z');
  await nowhere(page, /could not be rebuilt/);
  await idle(page);

  // 3. A failed save: the canvas notice, never a dialog or the status line; the next save that works clears it.
  await page.evaluate(() => {
    window.__diskFull = true;
    window.showOpenFilePicker = async () => [];
    window.showSaveFilePicker = async () => ({
      name: 'part.foundry.json',
      createWritable: async () => {
        if (window.__diskFull) throw new Error('The disk is full');
        return { write: async () => {}, close: async () => {}, abort: async () => {} };
      },
    });
  });
  await focusCanvas(page);
  await page.keyboard.press('Control+s');
  await onlyIn(page, '#canvas-notice', /Could not save the project: The disk is full/);
  assert.equal(await page.locator('dialog[open]').count(), 0, 'no dialog for a plain error');
  assert.equal(await page.locator('#canvas-notice').getAttribute('data-kind'), 'project');
  assert.equal(await page.locator('#canvas-notice button[data-action="edit"]').isVisible(), false, 'nothing to edit');
  await shot('places-failed-save');
  await page.evaluate(() => { window.__diskFull = false; });
  await focusCanvas(page);
  await page.keyboard.press('Control+s');
  await page.waitForFunction(() => /^Saved part\.foundry\.json/.test(document.querySelector('#status').textContent), null, { timeout: 30000 });
  await nowhere(page, /disk is full/);
  assert.deepEqual(await carriers(page, /^Saved part/), ['status'], 'a finished save is information in the status line');
}
