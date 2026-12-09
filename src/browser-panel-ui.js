// The Browser panel's width and whether it is shown (index.html #browser, #browser-resize, #browser-collapse, #browser-expand).
// Drag the handle on its right edge to change the width (double-click: back to the default); the handle also takes the arrow keys,
// Home, End and Enter. The header's « button hides the Browser and the tab left at the edge brings it back at its last width.
// Both choices are kept per computer (remembered.js view preferences: "browser.width", "browser.collapsed"), never in a project.
// The rules (limits, keys) are in browser-panel.js.
import { browserWidthLimits, clampBrowserWidth, defaultBrowserWidth, handleKeyWidth, storedBrowserWidth } from './browser-panel.js';

const WIDTH = 'browser.width';
const COLLAPSED = 'browser.collapsed';

// `layoutChanged()`: the model view's size changed because of us (viewport.layoutChanged: new canvas rectangle at once, camera kept).
export function createBrowserPanel({ doc = document, win = window, workspace, panel, handle, collapseButton, expandButton, commandButton, preferences, layoutChanged = () => {} }) {
  // The width the user chose (null: the default, which style.css gives for the window's size).
  let chosen = storedBrowserWidth(preferences.get(WIDTH, null, (value) => storedBrowserWidth(value) !== null));
  let collapsed = preferences.get(COLLAPSED, false, (value) => typeof value === 'boolean') === true;
  let drag = null;

  const workspaceWidth = () => workspace.clientWidth || win.innerWidth;
  // The width shown: the chosen one inside the limits for this window, else the default for this window.
  const shownWidth = () => (chosen === null ? defaultBrowserWidth(win.innerWidth) : clampBrowserWidth(chosen, workspaceWidth()));

  function apply({ notify = true } = {}) {
    const before = panel.getBoundingClientRect().width;
    if (chosen === null) panel.style.removeProperty('--browser-width');
    else panel.style.setProperty('--browser-width', `${clampBrowserWidth(chosen, workspaceWidth())}px`);
    workspace.dataset.browser = collapsed ? 'collapsed' : 'shown';
    panel.hidden = collapsed;
    handle.hidden = collapsed;
    expandButton.hidden = !collapsed;
    expandButton.setAttribute('aria-expanded', String(!collapsed));
    collapseButton.setAttribute('aria-expanded', String(!collapsed));
    commandButton.textContent = collapsed ? 'Show Browser' : 'Hide Browser';
    commandButton.title = collapsed ? 'Show the Browser panel on the left again' : 'Hide the Browser panel on the left (the tab at the left edge brings it back)';
    const { min, max } = browserWidthLimits(workspaceWidth());
    const width = Math.round(shownWidth());
    handle.setAttribute('aria-valuemin', String(min));
    handle.setAttribute('aria-valuemax', String(max));
    handle.setAttribute('aria-valuenow', String(width));
    handle.setAttribute('aria-valuetext', `${width} pixels`);
    // Read-only hooks for tests: what was chosen and what is shown.
    panel.dataset.chosenWidth = chosen === null ? '' : String(chosen);
    if (notify && panel.getBoundingClientRect().width !== before) layoutChanged();
  }

  function setWidth(width, { remember = true } = {}) {
    chosen = width === null ? null : clampBrowserWidth(width, workspaceWidth());
    apply();
    if (!remember) return;
    if (chosen === null) preferences.remove(WIDTH);
    else preferences.set(WIDTH, chosen);
  }
  function setCollapsed(value) {
    collapsed = Boolean(value);
    apply();
    preferences.set(COLLAPSED, collapsed);
  }

  // ---- The handle: pointer drag, double-click, keys ----
  handle.addEventListener('pointerdown', (event) => {
    if (event.button !== 0) return;
    event.preventDefault();
    handle.setPointerCapture?.(event.pointerId);
    drag = { pointer: event.pointerId, x: event.clientX, width: panel.getBoundingClientRect().width };
    handle.dataset.dragging = 'true';
    doc.body.dataset.resizingBrowser = 'true';
  });
  handle.addEventListener('pointermove', (event) => {
    if (!drag || event.pointerId !== drag.pointer) return;
    const next = clampBrowserWidth(drag.width + event.clientX - drag.x, workspaceWidth());
    if (next !== chosen) setWidth(next, { remember: false });
  });
  const endDrag = (event) => {
    if (!drag || event.pointerId !== drag.pointer) return;
    drag = null;
    delete handle.dataset.dragging;
    delete doc.body.dataset.resizingBrowser;
    if (chosen !== null) preferences.set(WIDTH, chosen);
  };
  handle.addEventListener('pointerup', endDrag);
  handle.addEventListener('pointercancel', endDrag);
  handle.addEventListener('lostpointercapture', endDrag);
  handle.addEventListener('dblclick', (event) => { event.preventDefault(); setWidth(null); });
  handle.addEventListener('keydown', (event) => {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    const next = handleKeyWidth(shownWidth(), event, workspaceWidth());
    if (next === null) return;
    // The handle's own keys: the page's shortcuts (arrows, Enter) do not see them.
    event.preventDefault();
    event.stopPropagation();
    setWidth(next === 'reset' ? null : next);
  });

  // ---- Hide and show ----
  collapseButton.addEventListener('click', () => { setCollapsed(true); expandButton.focus({ preventScroll: true }); });
  expandButton.addEventListener('click', () => { setCollapsed(false); collapseButton.focus({ preventScroll: true }); });
  commandButton.addEventListener('click', () => setCollapsed(!collapsed));

  // A smaller window can make a chosen width too wide for it: it is shown clamped (the choice itself is kept for a larger window).
  // The ResizeObserver re-frames the view as it does for any window resize.
  win.addEventListener('resize', () => apply({ notify: false }));
  apply({ notify: false });

  return {
    get collapsed() { return collapsed; },
    get width() { return shownWidth(); },
    setCollapsed,
    toggle() { setCollapsed(!collapsed); },
    setWidth,
  };
}
