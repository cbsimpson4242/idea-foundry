import assert from 'node:assert/strict';

// Where a message shows on the page (src/messages.js, docs/MESSAGES.md): every place a message can be — the status line, the
// canvas notice, a command panel's message lines, any live region, the store and part notices, the recovery bar and open dialogs —
// and which of them carry a given text right now. A browser runner asserts that exactly one visible element carries a failure,
// and that none does once its cause is gone.
const PLACES = '#status, #canvas-notice, [data-message="panel"], [role="alert"], [role="status"]:not(.sr-only), #store-notice, #parts-notice, #doc-banner, #prompt, dialog[open]';

// The visible elements whose own text matches `pattern` (an element inside another match counts once, as the outer one).
export function carriers(page, pattern) {
  return page.evaluate(([selector, source, flags]) => {
    const test = new RegExp(source, flags);
    const visible = (node) => !node.hidden && !node.closest('[hidden]') && node.getClientRects().length > 0 && getComputedStyle(node).visibility !== 'hidden';
    const found = [...document.querySelectorAll(selector)].filter((node) => visible(node) && test.test(node.textContent));
    return found.filter((node) => !found.some((other) => other !== node && other.contains(node)))
      .map((node) => node.id || node.getAttribute('class') || node.tagName.toLowerCase());
  }, [PLACES, pattern.source, pattern.flags]);
}

// Waits until exactly the element `selector` carries `pattern`, and nothing else does.
export async function onlyIn(page, selector, pattern, { timeout = 60000 } = {}) {
  const id = selector.replace(/^#/, '');
  const deadline = Date.now() + timeout;
  let last = [];
  while (Date.now() < deadline) {
    last = await carriers(page, pattern);
    if (last.length === 1 && last[0] === id) return;
    await page.waitForTimeout(100);
  }
  assert.fail(`${pattern} should show in ${selector} only, but shows in [${last.join(', ')}]`);
}

// Waits until no element carries `pattern`.
export async function nowhere(page, pattern, { timeout = 60000 } = {}) {
  const deadline = Date.now() + timeout;
  let last = [];
  while (Date.now() < deadline) {
    last = await carriers(page, pattern);
    if (!last.length) return;
    await page.waitForTimeout(100);
  }
  assert.fail(`${pattern} should be gone, but shows in [${last.join(', ')}]`);
}

// The live regions (role="alert", role="status", aria-live) that would announce `pattern` now: each visible carrier's own region, once.
export function liveRegions(page, pattern) {
  return page.evaluate(([selector, source, flags]) => {
    const test = new RegExp(source, flags);
    const visible = (node) => !node.hidden && !node.closest('[hidden]') && node.getClientRects().length > 0 && getComputedStyle(node).visibility !== 'hidden';
    const live = '[role="alert"], [role="status"], [role="log"], [aria-live]:not([aria-live="off"])';
    const regions = new Set();
    for (const node of document.querySelectorAll(selector)) {
      if (!visible(node) || !test.test(node.textContent)) continue;
      const region = node.closest(live);
      if (region) regions.add(region);
    }
    return [...regions].map((node) => node.id || node.getAttribute('class') || node.tagName.toLowerCase());
  }, [`${PLACES}, [aria-live]`, pattern.source, pattern.flags]);
}

// Exactly one visible element carries `pattern`, and one live region announces it: returns that element's id.
export async function exactlyOne(page, pattern, what = String(pattern), { timeout = 10000 } = {}) {
  const deadline = Date.now() + timeout;
  let shown = [];
  let regions = [];
  while (Date.now() < deadline) {
    shown = await carriers(page, pattern);
    regions = await liveRegions(page, pattern);
    if (shown.length === 1 && regions.length === 1) return shown[0];
    await page.waitForTimeout(100);
  }
  assert.fail(`${what}: should show in exactly one place and one live region, but shows in [${shown.join(', ')}], announced by [${regions.join(', ')}]`);
}
