import assert from 'node:assert/strict';

// Ribbon popups and wheel scrolling by real pointer/wheel input. Read-only: nothing here edits the model.
const MENUS = ['create', 'modify', 'assemble', 'construct', 'inspect', 'insert'];
const frames = (page) => page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
const geometry = (page) => page.evaluate(() => {
  const rect = (selector) => { const r = document.querySelector(selector).getBoundingClientRect(); return { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height }; };
  const body = document.querySelector('#ribbon .ribbon-body');
  const doc = document.scrollingElement;
  return {
    ribbon: rect('#ribbon'), body: rect('#ribbon .ribbon-body'), scrollLeft: body.scrollLeft, scrollTop: body.scrollTop,
    overflowing: body.scrollWidth > body.clientWidth, scrollbarThickness: body.offsetHeight - body.clientHeight,
    overflowY: getComputedStyle(body).overflowY, scrollbarWidth: getComputedStyle(body).scrollbarWidth,
    sketchScrollbarWidth: getComputedStyle(document.querySelector('.sk-ribbon-scroll')).scrollbarWidth,
    sidebarScrollbarWidth: getComputedStyle(document.querySelector('#browser')).scrollbarWidth,
    docScroll: [doc.scrollLeft, doc.scrollTop, doc.scrollWidth - innerWidth, doc.scrollHeight - innerHeight],
  };
});
const menuInfo = (page, id) => page.evaluate((name) => {
  const menu = document.querySelector(`#${name}-menu`);
  const button = document.querySelector(`#${name}-menu-button`);
  const r = menu.getBoundingClientRect();
  const b = button.getBoundingClientRect();
  const shown = [...menu.querySelectorAll('[role="menuitem"]')].filter((item) => { const q = item.getBoundingClientRect(); return q.width > 0 && q.bottom <= innerHeight && q.top >= 0; });
  const hit = (item) => { const q = item.getBoundingClientRect(); const at = document.elementFromPoint(q.left + q.width / 2, q.top + q.height / 2); return Boolean(at && (at === item || item.contains(at))); };
  return {
    hidden: menu.hidden, expanded: button.getAttribute('aria-expanded'), position: getComputedStyle(menu).position,
    rect: { left: r.left, top: r.top, right: r.right, bottom: r.bottom }, button: { left: b.left, bottom: b.bottom },
    scrollable: menu.scrollHeight > menu.clientHeight, items: shown.length, hitAll: shown.every(hit), innerHeight,
  };
}, id);
const open = async (page, id) => {
  const box = await page.locator(`#${id}-menu-button`).boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.up();
  await page.waitForFunction((name) => !document.querySelector(`#${name}-menu`).hidden, id);
  await frames(page);
};
const closed = (page, id) => page.waitForFunction((name) => document.querySelector(`#${name}-menu`).hidden && document.querySelector(`#${name}-menu-button`).getAttribute('aria-expanded') === 'false', id, { timeout: 3000 });
const ribbonLeft = (page) => page.evaluate(() => document.querySelector('#ribbon .ribbon-body').scrollLeft);

export async function exerciseRibbonWide(page) {
  await page.setViewportSize({ width: 1200, height: 1030 });
  await frames(page);
  const before = await geometry(page);
  assert.equal(before.overflowY, 'hidden', 'ribbon does not scroll vertically');
  assert.equal(before.scrollbarWidth, 'none');
  assert.equal(before.sketchScrollbarWidth, 'none', 'the sketch ribbon scroller hides its bar too');
  assert.notEqual(before.sidebarScrollbarWidth, 'none', 'scrollbar hiding is scoped to the ribbon');
  assert.equal(before.scrollbarThickness, 0);
  for (const id of MENUS) {
    await open(page, id);
    const info = await menuInfo(page, id);
    assert.equal(info.position, 'fixed', `${id} popup floats`);
    assert.equal(info.expanded, 'true');
    assert.ok(info.rect.top >= info.button.bottom && info.rect.top - info.button.bottom <= 6, `${id} popup hangs just under its button`);
    assert.ok(info.rect.left <= info.button.left + 1 && info.rect.right > info.button.left, `${id} popup is anchored at its button`);
    assert.ok(info.rect.bottom > before.ribbon.bottom + 20, `${id} popup extends over the workspace`);
    assert.ok(info.rect.bottom <= info.innerHeight, `${id} popup fits the window`);
    assert.ok(info.items > 0 && info.hitAll, `${id} items are hit-testable over the workspace`);
    assert.equal(info.scrollable, false, `${id} popup needs no inner scroll at 1200x1030`);
    const during = await geometry(page);
    assert.deepEqual([during.ribbon.height, during.body.height, during.scrollTop, during.scrollLeft, during.scrollbarThickness], [before.ribbon.height, before.body.height, 0, before.scrollLeft, 0], `${id} popup leaves the ribbon alone`);
    await page.keyboard.press('Escape');
    await closed(page, id);
  }
  // Switching straight from one menu to another keeps exactly one open.
  await open(page, 'create');
  await open(page, 'inspect');
  assert.equal((await menuInfo(page, 'create')).hidden, true);
  assert.equal((await menuInfo(page, 'inspect')).hidden, false);
  // Inspect items are real mouse targets over the workspace: click the first enabled one, if any.
  const enabled = await page.evaluate(() => {
    const item = [...document.querySelectorAll('#inspect-menu [role="menuitem"]')].find((node) => !node.disabled);
    if (!item) return null;
    const r = item.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2, below: r.top > document.querySelector('#ribbon').getBoundingClientRect().bottom };
  });
  if (enabled) {
    assert.ok(enabled.below, 'the enabled Inspect item lies below the ribbon');
    await page.mouse.click(enabled.x, enabled.y);
    await closed(page, 'inspect');
  }
  await page.keyboard.press('Escape');
  await closed(page, 'inspect');
  // Outside click dismisses.
  await open(page, 'modify');
  // A point on the workspace outside the popup (the Modify menu reaches far down the window).
  const outside = await page.evaluate(() => { const r = document.querySelector('#modify-menu').getBoundingClientRect(); return { x: Math.max(260, r.left - 60), y: Math.min(innerHeight - 120, r.top + 80) }; });
  await page.mouse.click(outside.x, outside.y);
  await closed(page, 'modify');
  // A Create command dismisses its menu and still starts its tool.
  await page.waitForFunction(() => !document.querySelector('#create-menu-box').disabled, undefined, { timeout: 10000 });
  await open(page, 'create');
  const box = await page.locator('#create-menu-box').boundingBox();
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await closed(page, 'create');
  await page.waitForFunction(() => document.querySelector('#status').dataset.tool !== 'idle', undefined, { timeout: 5000 });
  await page.keyboard.press('Escape');
  const after = await geometry(page);
  assert.equal(after.ribbon.height, before.ribbon.height, 'ribbon height never changed');
  assert.deepEqual(after.docScroll.slice(0, 2), [0, 0]);
}

export async function exerciseRibbonNarrow(page) {
  await page.setViewportSize({ width: 760, height: 1030 });
  await frames(page);
  const start = await geometry(page);
  assert.ok(start.overflowing, 'the ribbon overflows at 760px');
  assert.equal(start.scrollLeft, 0);
  assert.equal(start.scrollbarThickness, 0, 'no horizontal scrollbar under the ribbon');
  assert.ok(start.docScroll[2] <= 0 && start.docScroll[3] <= 0, 'the document itself does not overflow');
  const cameraBefore = await page.locator('canvas').first().getAttribute('data-camera');
  await page.evaluate(() => { window.__wheel = []; window.addEventListener('wheel', (event) => window.__wheel.push({ prevented: event.defaultPrevented, ctrl: event.ctrlKey }), { passive: true }); });
  const target = { x: start.body.left + start.body.width / 2, y: start.body.top + 40 };
  // A plain wheel over the ribbon (no button, no Shift) moves it right...
  await page.mouse.move(target.x, target.y);
  await page.mouse.wheel(0, 200);
  await page.waitForFunction((from) => document.querySelector('#ribbon .ribbon-body').scrollLeft > from + 100, start.scrollLeft, { timeout: 3000 });
  const moved = await geometry(page);
  assert.equal(moved.scrollTop, 0);
  assert.equal(moved.scrollbarThickness, 0);
  // ...to the last tool, which becomes fully visible...
  for (let i = 0; i < 12; i += 1) await page.mouse.wheel(0, 400);
  await page.waitForFunction(() => { const b = document.querySelector('#ribbon .ribbon-body'); return b.scrollLeft >= b.scrollWidth - b.clientWidth - 1; }, undefined, { timeout: 3000 });
  const last = await page.evaluate(() => ({ right: document.querySelector('#solid-ribbon .ribbon-group:last-child').getBoundingClientRect().right, bodyRight: document.querySelector('#ribbon .ribbon-body').getBoundingClientRect().right }));
  assert.ok(last.right <= last.bodyRight + 1, 'the last ribbon group is reachable');
  // ...and back with the reverse wheel.
  for (let i = 0; i < 12; i += 1) await page.mouse.wheel(0, -400);
  await page.waitForFunction(() => document.querySelector('#ribbon .ribbon-body').scrollLeft === 0, undefined, { timeout: 3000 });
  // Native horizontal deltas still scroll it.
  await page.mouse.wheel(150, 0);
  await page.waitForFunction(() => document.querySelector('#ribbon .ribbon-body').scrollLeft > 50, undefined, { timeout: 3000 });
  await page.mouse.wheel(-1000, 0);
  await page.waitForFunction(() => document.querySelector('#ribbon .ribbon-body').scrollLeft === 0, undefined, { timeout: 3000 });
  // Ctrl+wheel is the browser's zoom gesture, not ours.
  await page.keyboard.down('Control');
  await page.mouse.wheel(0, 300);
  await page.keyboard.up('Control');
  await frames(page);
  assert.equal(await ribbonLeft(page), 0, 'Ctrl+wheel does not move the ribbon');
  const log = await page.evaluate(() => window.__wheel);
  assert.ok(log.some((entry) => entry.ctrl && entry.prevented === false), 'Ctrl+wheel is never prevented by the ribbon');
  assert.ok(log.some((entry) => !entry.ctrl && entry.prevented === true), 'the ribbon claims plain vertical wheels');
  // A popup follows its button while the ribbon scrolls, and closes once the button has left the ribbon.
  await open(page, 'create');
  await page.mouse.move(target.x, target.y);
  await page.mouse.wheel(0, 60);
  await page.waitForFunction(() => document.querySelector('#ribbon .ribbon-body').scrollLeft > 20, undefined, { timeout: 3000 });
  await frames(page);
  const follow = await menuInfo(page, 'create');
  if (!follow.hidden) assert.ok(Math.abs(follow.rect.left - Math.max(4, follow.button.left)) <= 1, 'the popup stays under its button');
  for (let i = 0; i < 12; i += 1) await page.mouse.wheel(0, 400);
  await closed(page, 'create');
  for (let i = 0; i < 12; i += 1) await page.mouse.wheel(0, -400);
  await page.waitForFunction(() => document.querySelector('#ribbon .ribbon-body').scrollLeft === 0, undefined, { timeout: 3000 });
  // The model viewport keeps its own wheel (zoom) and never drags the ribbon along.
  const canvas = await page.locator('canvas').first().boundingBox();
  await page.mouse.move(canvas.x + canvas.width / 2, canvas.y + canvas.height / 2);
  await page.mouse.wheel(0, -120);
  await page.waitForFunction((was) => document.querySelector('canvas').dataset.camera !== was, cameraBefore, { timeout: 5000 });
  assert.equal(await ribbonLeft(page), 0, 'a viewport wheel does not scroll the ribbon');
  assert.equal(await page.evaluate(() => scrollY), 0);
  // A menu opened from the keyboard on a focused button that the ribbon has scrolled out of view brings the button back and
  // stays open (it used to close at once, as if the ribbon had been scrolled away under an open menu).
  await page.locator('#inspect-menu-button').focus();
  await page.evaluate(() => { document.querySelector('#ribbon .ribbon-body').scrollLeft = 0; });
  await frames(page);
  const away = await page.evaluate(() => { const b = document.querySelector('#inspect-menu-button').getBoundingClientRect(), r = document.querySelector('#ribbon .ribbon-body').getBoundingClientRect(); return { out: b.left >= r.right || b.right <= r.left, focused: document.activeElement.id }; });
  assert.deepEqual(away, { out: true, focused: 'inspect-menu-button' }, 'the focused Inspect button starts out of view');
  const opened = () => page.evaluate(() => {
    const menu = document.querySelector('#inspect-menu'), b = document.querySelector('#inspect-menu-button').getBoundingClientRect(), r = document.querySelector('#ribbon .ribbon-body').getBoundingClientRect();
    const items = [...menu.querySelectorAll('[role^="menuitem"]:not(:disabled)')];
    return { open: !menu.hidden, button: [Math.round(b.left), Math.round(b.right)], ribbon: [Math.round(r.left), Math.round(r.right)], active: document.activeElement.id, enabled: items.map((item) => item.id), height: innerHeight };
  });
  const explain = async (error) => { throw new Error(`${error.message}: ${JSON.stringify(await opened())}`); };
  await page.keyboard.press('ArrowDown');
  // The menu opens and its button is back inside the ribbon.
  await page.waitForFunction(() => {
    const menu = document.querySelector('#inspect-menu'), b = document.querySelector('#inspect-menu-button').getBoundingClientRect(), r = document.querySelector('#ribbon .ribbon-body').getBoundingClientRect();
    return !menu.hidden && b.left >= r.left - 1 && b.right <= r.right + 1 && menu.querySelector('[role^="menuitem"]:not(:disabled)');
  }, undefined, { timeout: 5000 }).catch(explain);
  // End focuses the last enabled item (with no model, some Inspect items are disabled), and it is inside the window.
  await page.keyboard.press('End');
  await page.waitForFunction(() => {
    const items = [...document.querySelectorAll('#inspect-menu [role^="menuitem"]:not(:disabled)')], last = items.at(-1), box = last?.getBoundingClientRect();
    return Boolean(last) && document.activeElement === last && box.top >= 0 && box.bottom <= innerHeight;
  }, undefined, { timeout: 5000 }).catch(explain);
  await page.keyboard.press('Escape');
  await page.evaluate(() => { document.querySelector('#ribbon .ribbon-body').scrollLeft = 0; });
}

export async function exerciseRibbonShort(page) {
  await page.setViewportSize({ width: 1200, height: 330 });
  await frames(page);
  await open(page, 'inspect');
  const info = await menuInfo(page, 'inspect');
  assert.ok(info.rect.bottom <= info.innerHeight, 'the popup is bounded by the short window');
  assert.ok(info.scrollable, 'in a short window only the popup scrolls');
  const before = await geometry(page);
  await page.mouse.move((info.rect.left + info.rect.right) / 2, (info.rect.top + info.rect.bottom) / 2);
  await page.mouse.wheel(0, 150);
  await page.waitForFunction(() => document.querySelector('#inspect-menu').scrollTop > 0, undefined, { timeout: 3000 });
  const after = await geometry(page);
  assert.deepEqual([after.scrollLeft, after.scrollTop, after.body.height], [before.scrollLeft, 0, before.body.height]);
  assert.equal((await menuInfo(page, 'inspect')).hidden, false, 'wheeling the popup keeps it open');
  await page.keyboard.press('Escape');
  await closed(page, 'inspect');
  await page.setViewportSize({ width: 1200, height: 1030 });
}

// The MORE button (ribbon-overflow-ui.js): absent while the groups fit; at 1024 px it lists the off-screen groups (Inspect, Insert,
// Select among them) as stand-ins for the real controls, with their states, keyboard navigation and Esc; it follows resize and zoom.
export async function exerciseRibbonMore(page) {
  const more = page.locator('#ribbon-more');
  const menu = page.locator('#ribbon-more-menu');
  const state = () => page.evaluate(() => {
    const body = document.querySelector('#ribbon .ribbon-body'), ribbon = document.querySelector('#ribbon');
    const ids = [...document.querySelectorAll('[id]')].map((el) => el.id);
    return {
      shown: !document.querySelector('.ribbon-more').hidden, display: getComputedStyle(document.querySelector('.ribbon-more')).display,
      overflowing: body.scrollWidth > body.clientWidth + 1, bodyRight: body.getBoundingClientRect().right, ribbonRight: ribbon.getBoundingClientRect().right,
      duplicates: ids.filter((id, at) => ids.indexOf(id) !== at), groups: JSON.parse(document.querySelector('#ribbon-more-menu').dataset.groups ?? '[]'),
      inRibbon: document.querySelectorAll('#ribbon [data-entry]').length, focused: document.activeElement?.id || document.activeElement?.textContent?.trim(),
    };
  });
  // Wide: everything fits, the button takes no space.
  await page.setViewportSize({ width: 1920, height: 1030 });
  await frames(page);
  let now = await state();
  const duplicatesBefore = now.duplicates; // ids the page repeats elsewhere, unrelated to the ribbon
  assert.equal(now.overflowing, false, 'the ribbon fits at 1920 px');
  assert.deepEqual([now.shown, now.display], [false, 'none'], 'no MORE button while everything fits');
  assert.ok(Math.abs(now.bodyRight - now.ribbonRight) <= 1, 'the ribbon body reaches the ribbon end as before');
  // 1024 px: the button appears, labelled.
  await page.setViewportSize({ width: 1024, height: 768 });
  await page.waitForFunction(() => !document.querySelector('.ribbon-more').hidden, undefined, { timeout: 5000 });
  assert.equal(await page.getByRole('button', { name: 'More ribbon tools' }).count(), 1);
  assert.equal(await more.getAttribute('aria-expanded'), 'false');
  // Down opens it with focus on the first entry; the off-screen groups are listed.
  await more.focus();
  await page.keyboard.press('ArrowDown');
  await menu.waitFor({ state: 'visible' });
  now = await state();
  assert.equal(await more.getAttribute('aria-expanded'), 'true');
  for (const name of ['Inspect', 'Insert', 'Select']) assert.ok(now.groups.includes(name), `${name} is listed: ${JSON.stringify(now.groups)}`);
  assert.deepEqual(now.duplicates, duplicatesBefore, 'the menu adds no duplicated ids');
  assert.equal(await menu.locator('[id]').count(), 0, 'its entries carry no ids');
  assert.equal(now.inRibbon, 0, 'the stand-ins are not inside the ribbon (the command palette reads its menus)');
  assert.ok(await menu.evaluate((el) => el.contains(document.activeElement) && document.activeElement.matches('[role^="menuitem"]')), 'focus is on an entry');
  const box = await menu.boundingBox();
  assert.ok(box.y + box.height <= 768 && box.x >= 0 && box.x + box.width <= 1024, 'the menu fits the window');
  // Entries mirror their sources: Measure's disabled state, Select's pressed state; a change while open is followed.
  const entry = (label) => menu.locator('[data-entry]', { hasText: new RegExp(`^${label}$`) });
  assert.equal(await entry('Measure').isDisabled(), await page.locator('#tool-measure').isDisabled());
  assert.equal(await entry('Select').getAttribute('role'), 'menuitemcheckbox');
  assert.equal(await entry('Select').getAttribute('aria-checked'), await page.locator('#select-tool').getAttribute('aria-pressed'));
  const was = await page.locator('#tool-measure').isDisabled();
  await page.evaluate((off) => { document.querySelector('#tool-measure').disabled = off; }, !was);
  await page.waitForFunction((off) => [...document.querySelectorAll('#ribbon-more-menu [data-entry]')].find((e) => e.textContent === 'Measure')?.disabled === off, !was, { timeout: 3000 });
  await page.evaluate((off) => { document.querySelector('#tool-measure').disabled = off; }, was);
  // Home / End and wrapping arrows; Esc closes and returns focus to MORE.
  await page.keyboard.press('End');
  const last = await page.evaluate(() => document.activeElement.textContent);
  await page.keyboard.press('ArrowDown');
  const first = await page.evaluate(() => document.activeElement.textContent);
  await page.keyboard.press('ArrowUp');
  assert.equal(await page.evaluate(() => document.activeElement.textContent), last, 'Up from the first entry wraps to the last');
  await page.keyboard.press('Home');
  assert.equal(await page.evaluate(() => document.activeElement.textContent), first);
  await page.keyboard.press('Escape');
  await menu.waitFor({ state: 'hidden' });
  assert.equal((await state()).focused, 'ribbon-more', 'Esc returns focus to MORE');
  // An entry runs the real control: the Select tool's own click.
  await page.evaluate(() => { window.__selectClicks = 0; document.querySelector('#select-tool').addEventListener('click', () => { window.__selectClicks += 1; }); });
  await page.keyboard.press('Enter');
  await menu.waitFor({ state: 'visible' });
  await entry('Select').click();
  await menu.waitFor({ state: 'hidden' });
  assert.equal(await page.evaluate(() => window.__selectClicks), 1);
  // A group's menu entry opens the real menu under its button, which comes back into the ribbon, with focus in it.
  await more.focus();
  await page.keyboard.press('ArrowDown');
  await entry('Inspect menu…').focus();
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => {
    const m = document.querySelector('#inspect-menu'), b = document.querySelector('#inspect-menu-button').getBoundingClientRect(), r = document.querySelector('#ribbon .ribbon-body').getBoundingClientRect();
    return !m.hidden && b.left >= r.left - 1 && b.right <= r.right + 1 && m.contains(document.activeElement);
  }, undefined, { timeout: 5000 });
  assert.equal(await menu.isHidden(), true, 'MORE closed when the group menu opened');
  await page.keyboard.press('Escape');
  await closed(page, 'inspect');
  assert.equal((await state()).focused, 'inspect-menu-button');
  await page.evaluate(() => { document.querySelector('#ribbon .ribbon-body').scrollLeft = 0; });
  // Opening another ribbon menu closes MORE, and so does a click outside.
  await more.click();
  await menu.waitFor({ state: 'visible' });
  await open(page, 'create');
  assert.equal(await menu.isHidden(), true, 'one ribbon menu at a time');
  await page.keyboard.press('Escape');
  await more.click();
  await menu.waitFor({ state: 'visible' });
  await page.mouse.click(600, 500);
  await menu.waitFor({ state: 'hidden' });
  // Browser zoom: at 1920 px and 200 % zoom the layout is 960 CSS px wide, and MORE appears; back at 100 % it goes.
  await page.setViewportSize({ width: 1920, height: 1030 });
  await page.waitForFunction(() => document.querySelector('.ribbon-more').hidden, undefined, { timeout: 5000 });
  const session = await page.context().newCDPSession(page);
  await session.send('Emulation.setDeviceMetricsOverride', { width: 960, height: 515, deviceScaleFactor: 2, mobile: false });
  await page.waitForFunction(() => !document.querySelector('.ribbon-more').hidden, undefined, { timeout: 5000 });
  await session.send('Emulation.setDeviceMetricsOverride', { width: 1920, height: 1030, deviceScaleFactor: 1, mobile: false });
  await page.waitForFunction(() => document.querySelector('.ribbon-more').hidden, undefined, { timeout: 5000 });
  await session.send('Emulation.clearDeviceMetricsOverride');
  await session.detach();
  // The Sketch tab replaces the SOLID groups: no MORE for them (checked by hiding them as the sketch does).
  await page.setViewportSize({ width: 1024, height: 768 });
  await page.waitForFunction(() => !document.querySelector('.ribbon-more').hidden, undefined, { timeout: 5000 });
  await page.evaluate(() => { document.querySelector('#solid-ribbon').hidden = true; });
  await page.waitForFunction(() => document.querySelector('.ribbon-more').hidden, undefined, { timeout: 5000 });
  await page.evaluate(() => { document.querySelector('#solid-ribbon').hidden = false; });
  await page.waitForFunction(() => !document.querySelector('.ribbon-more').hidden, undefined, { timeout: 5000 });
  await page.setViewportSize({ width: 1200, height: 1030 });
}
