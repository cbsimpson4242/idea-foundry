// The Browser panel's pure rules (no DOM): how wide it may be, what a key on its resize handle does, and the three states of a
// folder checkbox that shows or hides everything in the folder (the Sketches folder). browser-panel-ui.js and sketch-ui.js use them.

// Its width when the user has not chosen one: 206 px, 150 px in a narrow window (style.css says the same in its @media rules).
export const BROWSER_DEFAULT_WIDTH = 206;
export const BROWSER_NARROW_WIDTH = 150;
export const NARROW_WINDOW = 900;
// Below this window width the Browser is not shown at all (style.css), whatever was chosen.
export const HIDDEN_WINDOW = 700;
// Never narrower than the narrow-window width (rows still show an icon, a few letters and their controls), never wider than this,
// and never so wide that the model view gets less than MIN_VIEWPORT_WIDTH.
export const BROWSER_MIN_WIDTH = 150;
export const BROWSER_MAX_WIDTH = 640;
export const MIN_VIEWPORT_WIDTH = 360;
// Arrow keys on the handle: this many pixels, Shift for the larger step.
export const KEY_STEP = 10;
export const KEY_STEP_LARGE = 50;

const finite = (value) => typeof value === 'number' && Number.isFinite(value);

// The default width for a window this wide.
export function defaultBrowserWidth(windowWidth) {
  return finite(windowWidth) && windowWidth <= NARROW_WINDOW ? BROWSER_NARROW_WIDTH : BROWSER_DEFAULT_WIDTH;
}

// The widths allowed when the workspace (the Browser and the model view side by side) is this wide. In a workspace too narrow
// for both limits the minimum wins: the Browser stays usable and the view gets what is left.
export function browserWidthLimits(workspaceWidth) {
  const room = finite(workspaceWidth) ? Math.floor(workspaceWidth - MIN_VIEWPORT_WIDTH) : BROWSER_MAX_WIDTH;
  return { min: BROWSER_MIN_WIDTH, max: Math.max(BROWSER_MIN_WIDTH, Math.min(BROWSER_MAX_WIDTH, room)) };
}

// A width inside those limits, in whole pixels.
export function clampBrowserWidth(width, workspaceWidth) {
  const { min, max } = browserWidthLimits(workspaceWidth);
  if (!finite(width)) return min;
  return Math.min(max, Math.max(min, Math.round(width)));
}

// A remembered width worth using: a finite number in the absolute range (a window of any size then clamps it further). Anything
// else (nothing stored, a hand-edited value) is null, meaning "the default".
export function storedBrowserWidth(value) {
  return finite(value) && value >= BROWSER_MIN_WIDTH && value <= BROWSER_MAX_WIDTH ? Math.round(value) : null;
}

// What a key on the focused resize handle does to the width: a new width, 'reset' (back to the default), or null (not its key).
// Arrows step, Shift steps further; Home and End go to the limits; Enter resets, like a double-click.
export function handleKeyWidth(width, { key, shiftKey = false } = {}, workspaceWidth) {
  const { min, max } = browserWidthLimits(workspaceWidth);
  const step = shiftKey ? KEY_STEP_LARGE : KEY_STEP;
  if (key === 'ArrowRight') return clampBrowserWidth(width + step, workspaceWidth);
  if (key === 'ArrowLeft') return clampBrowserWidth(width - step, workspaceWidth);
  if (key === 'Home') return min;
  if (key === 'End') return max;
  if (key === 'Enter') return 'reset';
  return null;
}

// A folder checkbox over `total` items of which `hidden` are hidden: 'shown' (checked) when every one is shown, 'hidden'
// (unchecked) when none is, 'mixed' (indeterminate) in between. An empty folder reads as 'shown'.
export function folderVisibility(total, hidden) {
  const all = Math.max(0, Math.floor(total) || 0);
  const off = Math.min(all, Math.max(0, Math.floor(hidden) || 0));
  if (off === 0) return 'shown';
  if (off === all) return 'hidden';
  return 'mixed';
}

// What a click on that checkbox does: true = show every item, false = hide every item. From mixed it shows them all (Fusion's way:
// the first click on a partly shown folder brings everything back).
export const folderClickShows = (state) => state !== 'shown';
