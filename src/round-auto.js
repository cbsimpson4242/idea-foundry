// How Fillet starts and which keys it takes, as in Plasticity. Pure: no DOM, no kernel.
//
// Plasticity's "Auto-invoke commands" preference (on by default) runs Fillet as soon as edges are selected. Here an edge selection
// "arms" Fillet: its panel and handle come up, while clicks, Ctrl/Shift+clicks, double-clicks and boxes keep selecting as they
// always do (the Fillet follows the selection, as Plasticity's auto-invoked command follows it until something is changed). Nothing
// is opened in the editor, so nothing reaches the timeline, until a size or an option is set (the handle, the D / C / A keys, the
// panel); then it is the usual Fillet session. Esc puts an armed Fillet away and keeps the selection; a second Esc clears it.
export const AUTO_FILLET_PREFERENCE = 'autoFillet';

// The edges an armed Fillet takes, or null when it is not armed: the preference is on, nothing else is going on (`idle`: no
// command, no sketch, picking allowed), only edges are selected (`others`: how many other things are), all of them roundable and
// of one body, and the user has not put the Fillet away for this very selection (`dismissed`: the selectionKey it was put away for).
export function autoFilletEdges({ enabled, idle, edges, others = 0, dismissed = null }) {
  if (!enabled || !idle || others > 0 || !Array.isArray(edges) || !edges.length) return null;
  if (edges.some((edge) => !edge || edge.roundable === false)) return null;
  if (new Set(edges.map((edge) => edge.body)).size !== 1) return null;
  if (dismissed !== null && dismissed === selectionKey(edges.map((edge) => edge.key))) return null;
  return edges;
}
// The same edges in any order give the same key.
export const selectionKey = (keys) => [...keys].map(String).sort().join('|');

// The keys of the Fillet command (Plasticity's keymap for it): D fillet distance and C chamfer distance follow the pointer, A the
// chamfer angle; T toggles tangent edges. Plain keys only: with Ctrl, Cmd or Alt, or held down (repeat), they are not Fillet's.
// -> 'fillet' | 'chamfer' | 'angle' | 'chain' | null
export function roundSessionKey({ key, ctrlKey = false, metaKey = false, altKey = false, repeat = false } = {}) {
  if (ctrlKey || metaKey || altKey || repeat || typeof key !== 'string') return null;
  return { d: 'fillet', c: 'chamfer', a: 'angle', t: 'chain' }[key.toLowerCase()] ?? null;
}

// A size typed with a minus sign means a chamfer, as in Plasticity ("enter a negative value to chamfer"). `parse(text)` is the
// caller's field reader (numbers and expressions). -> { negative, text }: `text` is the size without its sign (the typed text with
// its leading minus taken off when that is exactly its negative, else the magnitude written by `format`), or the text as typed.
export function splitTypedSign(text, parse, format = (value) => String(value)) {
  const value = parse(text);
  if (!(value < 0)) return { negative: false, text };
  const trimmed = String(text).trim();
  if (trimmed.startsWith('-')) {
    const rest = trimmed.slice(1).trim();
    const magnitude = parse(rest);
    if (Number.isFinite(magnitude) && Math.abs(magnitude + value) <= 1e-12 * Math.max(1, Math.abs(value))) return { negative: true, text: rest };
  }
  return { negative: true, text: format(-value) };
}
