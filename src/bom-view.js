// Inspect > Bill of Materials: the panel's presentation rules (docs/BOM.md, "The panel"). Pure: no DOM. bom-ui.js draws with them.
//   - where the docked view goes beside the canvas, and how wide it may be;
//   - which row stays in place when the bill is drawn again (a stable identity per row, so a moved marker, an edit or a pending
//     rebuild keeps the reader's place and keyboard focus, also when the row they were on disappears);
//   - the short notes of the compact view, with the repeated "has no physical material" problems gathered into one note.

export const DOCK_WIDTH = { min: 260, max: 720, initial: 340 };
export const DOCK_MARGIN = 8;
// Clear of the selection-mode buttons at the canvas's top-left corner.
export const DOCK_TOP = 46;
// Below this canvas width the docked view is a sheet along the bottom of the canvas instead of a column beside it.
export const NARROW_WIDTH = 640;
// The canvas the docked view always leaves visible beside it.
const KEEP_CANVAS = 200;
export const MODES = Object.freeze(['dock', 'full']);

// The widest the docked view may be in a canvas `available` pixels wide, and a width clamped to that.
export const maxDockWidth = (available) => Math.max(DOCK_WIDTH.min, Math.min(DOCK_WIDTH.max, Math.floor(available - KEEP_CANVAS - 2 * DOCK_MARGIN)));
export function clampDockWidth(width, available) {
  const value = Number.isFinite(width) ? Math.round(width) : DOCK_WIDTH.initial;
  return Math.min(maxDockWidth(available), Math.max(DOCK_WIDTH.min, value));
}

// Where the docked view goes, in viewport pixels, given the canvas rectangle `area` ({ left, top, width, height }).
// -> { narrow, left, top, width, height }
export function dockPlacement(area, width) {
  if (area.width < NARROW_WIDTH) {
    const height = Math.max(160, Math.round(area.height * 0.5));
    const top = Math.max(area.top + DOCK_MARGIN, area.top + area.height - height - DOCK_TOP);
    return { narrow: true, left: area.left + DOCK_MARGIN, top, width: Math.max(0, area.width - 2 * DOCK_MARGIN), height: Math.max(120, area.top + area.height - DOCK_TOP - top) };
  }
  const top = area.top + DOCK_TOP;
  return { narrow: false, left: area.left + DOCK_MARGIN, top, width: clampDockWidth(width, area.width), height: Math.max(160, area.height - DOCK_TOP - DOCK_MARGIN) };
}

// The width after a key on the resize handle, or null for a key it does not take.
export function resizeByKey(width, available, { key, shiftKey = false }) {
  const step = shiftKey ? 64 : 16;
  if (key === 'ArrowRight') return clampDockWidth(width + step, available);
  if (key === 'ArrowLeft') return clampDockWidth(width - step, available);
  if (key === 'Home') return DOCK_WIDTH.min;
  if (key === 'End') return maxDockWidth(available);
  return null;
}

// ---- Stable rows -----------------------------------------------------------------------------------------------------------
// What a row is, as tokens that survive a redraw: its key (identity, material and volume, bom.js) and each placement (a component
// id, or the body a root body placement is). A row whose key changed (a new volume after an edit, another material) is still
// found by a placement it keeps.
export const rowTokens = (row) => [`k:${row.key}`, ...row.placements.map((placement) => (placement.component ? `c:${placement.component}` : `b:${placement.bodies[0]}`))];

// The row of `rows` that stands for `key` of the earlier drawing (`before`: its rows, in order, with their tokens), or null:
// the same key; else the row that shares a placement with it; else, the row having gone, its nearest surviving neighbour in the
// earlier order (the next one, then the previous one).
export function resolveRow(key, before, rows) {
  if (key == null || !rows.length) return null;
  const byKey = rows.find((row) => row.key === key);
  if (byKey) return byKey;
  const at = before.findIndex((row) => row.key === key);
  if (at < 0) return null;
  const tokens = new Set(before[at].tokens.slice(1));
  const moved = rows.find((row) => rowTokens(row).slice(1).some((token) => tokens.has(token)));
  if (moved) return moved;
  const survivor = (old) => {
    if (!old) return null;
    const keep = new Set(old.tokens.slice(1));
    return rows.find((row) => row.key === old.key || rowTokens(row).slice(1).some((token) => keep.has(token))) ?? null;
  };
  for (let i = at + 1; i < before.length; i += 1) { const found = survivor(before[i]); if (found) return found; }
  for (let i = at - 1; i >= 0; i -= 1) { const found = survivor(before[i]); if (found) return found; }
  return rows[Math.min(at, rows.length - 1)];
}

// The first row the reader sees in a scrolled list: `rows` are { key, top, bottom } in the scroller's coordinates, `viewTop` its
// scroll position. -> { key, offset: how far below the top of the view the row starts (negative when cut off) } or null.
export function topAnchor(rows, viewTop) {
  const first = rows.find((row) => row.bottom > viewTop + 0.5);
  return first ? { key: first.key, offset: first.top - viewTop } : null;
}

// The scroll position that shows the anchor row `offset` below the top again, where it now starts at `top`, kept in range.
export const anchoredScroll = (top, offset, max) => Math.max(0, Math.min(Math.max(0, max), Math.round(top - offset)));

// Which row a navigation key moves to from `index` of `count`, or null for another key.
export function rowStep(index, count, key) {
  if (!count) return null;
  if (key === 'ArrowDown') return Math.min(count - 1, index + 1);
  if (key === 'ArrowUp') return Math.max(0, index - 1);
  if (key === 'Home') return 0;
  if (key === 'End') return count - 1;
  return null;
}

// ---- Notes --------------------------------------------------------------------------------------------------------------------
// Rows with bodies that want only a physical material, gathered once for the whole bill instead of one long note per row.
// -> { rows, bodies: [ids], text } or null when every mass has its material.
export function missingMaterials(bom) {
  const rows = (bom?.rows ?? []).filter((row) => row.missingBodies?.length);
  if (!rows.length) return null;
  const bodies = [...new Set(rows.flatMap((row) => row.missingBodies))];
  const items = rows.length === 1 ? '1 item' : `${rows.length} items`;
  const count = bodies.length === 1 ? '1 body' : `${bodies.length} bodies`;
  const names = rows.slice(0, 3).map((row) => row.name).join(', ') + (rows.length > 3 ? ` and ${rows.length - 3} more` : '');
  return { rows, bodies, text: `No physical material: ${items} (${count}): ${names}. Their mass is left out of the total.` };
}

// A row's notes as the panel shows them: the notes of bom.js, its long "No mass" note replaced by a short one; the missing
// materials are said once for the whole bill (missingMaterials).
export function shortNotes(row) {
  const long = row.massProblem ? `No mass: ${row.massProblem}` : null;
  const notes = row.notes.filter((note) => note !== long);
  const other = row.otherProblems ?? [];
  if (other.length) notes.push(`No mass: ${other.join('; ')}`);
  const missing = row.missingBodies?.length ?? 0;
  if (missing) notes.push(`No physical material on ${missing === 1 ? '1 body' : `${missing} bodies`}`);
  return notes;
}

// The bodies a row places, for the highlight on the canvas (bom-ui.js passes them on; hidden bodies are left out there).
export const rowBodies = (row) => [...new Set(row.placements.flatMap((placement) => placement.bodies))];

// ---- Remembered view ------------------------------------------------------------------------------------------------------
// The view (docked or full table) and the docked width last used in this browser. A convenience only: any failure gives the defaults.
export const BOM_VIEW_KEY = 'idea-foundry.bom-view';
export function readBomView(storage) {
  try {
    const value = JSON.parse(storage?.getItem(BOM_VIEW_KEY) ?? 'null');
    return { mode: MODES.includes(value?.mode) ? value.mode : 'dock', width: Number.isFinite(value?.width) ? value.width : DOCK_WIDTH.initial };
  } catch { return { mode: 'dock', width: DOCK_WIDTH.initial }; }
}
export function writeBomView(storage, view) {
  try { storage?.setItem(BOM_VIEW_KEY, JSON.stringify({ mode: view.mode, width: Math.round(view.width) })); } catch { /* private mode or a full store */ }
}
