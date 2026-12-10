// The timeline's multi-step selection, as most applications and Fusion select items in a list. Pure: no DOM, no editor.
//
//   plain click        only that step; the anchor moves there
//   Ctrl/Cmd+click     toggles that step in or out; the anchor moves there (also when it toggles out)
//   Shift+click        the contiguous range from the anchor to the step, either direction; replaces the selection; the anchor stays
//   Shift+Ctrl+click   adds that range to the selection; the anchor stays
//   Shift+←/→          the same as Shift+click on the neighbouring step (keyboard extend)
//
// A selection is { ids, anchor }: `ids` in timeline order, `anchor` the step a Shift range starts from (null when nothing was
// clicked yet). The last step the user acted on is `ids`' focus for single-step commands (`primary`). Selecting never moves
// the timeline marker: steps after it (rolled back) are selected like any other.

export const EMPTY_SELECTION = Object.freeze({ ids: [], anchor: null, primary: null });

const inOrder = (ids, order) => order.filter((id) => ids.includes(id));

// `order` is the complete list of step ids, in timeline order. `range` is Shift, `toggle` Ctrl (Cmd on macOS).
export function clickSelection(selection, id, order, { range = false, toggle = false } = {}) {
  const at = order.indexOf(id);
  if (at < 0) return selection;
  if (range) {
    const anchor = order.includes(selection.anchor) ? selection.anchor : id;
    const from = order.indexOf(anchor);
    const span = order.slice(Math.min(from, at), Math.max(from, at) + 1);
    const ids = toggle ? inOrder([...new Set([...selection.ids, ...span])], order) : span;
    return { ids, anchor, primary: id };
  }
  if (toggle) {
    const has = selection.ids.includes(id);
    const ids = has ? selection.ids.filter((item) => item !== id) : inOrder([...selection.ids, id], order);
    const primary = has ? (selection.primary !== id && ids.includes(selection.primary) ? selection.primary : ids.at(-1) ?? null) : id;
    return { ids, anchor: id, primary };
  }
  return { ids: [id], anchor: id, primary: id };
}

// Shift+Arrow from the focused step `from`: extends (or shrinks) the range from the anchor to the neighbour. With no anchor yet
// the focused step becomes it. Returns the selection and the step to focus; at either end nothing changes.
export function extendSelection(selection, from, delta, order) {
  const at = order.indexOf(from);
  const next = order[at + delta];
  if (at < 0 || next === undefined) return { selection, focus: from };
  const anchored = order.includes(selection.anchor) ? selection : { ...selection, anchor: from };
  return { selection: clickSelection(anchored, next, order, { range: true }), focus: next };
}

// After the step list changes (a delete, an Undo): steps that no longer exist drop out; the anchor and primary follow.
export function pruneSelection(selection, order) {
  const ids = selection.ids.filter((id) => order.includes(id));
  const anchor = order.includes(selection.anchor) ? selection.anchor : null;
  const primary = ids.includes(selection.primary) ? selection.primary : ids.at(-1) ?? null;
  if (ids.length === selection.ids.length && anchor === selection.anchor && primary === selection.primary) return selection;
  return { ids, anchor, primary };
}

// The steps a command from a step's menu or keys acts on: the whole selection when that step is part of it, else that step alone
// (right-clicking outside the selection selects just the step first, as in a file list).
export const targetsFor = (selection, id) => (selection.ids.includes(id) ? selection.ids : [id]);
