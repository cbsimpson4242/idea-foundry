// Typed values ready at once: the small rules that put the cursor in a command's value field the moment the command needs a value,
// and let Tab go round the values drawn on the canvas. Used by typed-handles.js, primitive-ui.js and command-lifecycle.js (the typed handle of Shell, Fillet / Chamfer, Press Pull
// and face Extrude, a new primitive's dimension labels) and modify-ui.js (Offset Face's Distance).
//
// A field is focused once when it first becomes the value to type, never on later renders, so a click elsewhere (a face picked
// in Shell, a panel field) keeps the focus where the user put it. It is not focused when the user is already typing in another
// field or a dialog is open. A canvas press moves the focus as its default action (the canvas takes none, so it goes to the page)
// after the pointerdown handler that made the field appear has run: the focus is therefore given just after the press, not in it.
//   takesTyping(element)                  true for a text-like input, a textarea, a select (type-ahead) or an editable region
//   ringOrder(count, at, backwards)       the places Tab visits from `at` round a ring of `count`, ending on `at` itself
//   focusSoon(input, { still, select })   focus `input` (and select its text) just after the current press, if `still()` and
//                                         nobody is typing elsewhere by then

const TEXT_TYPES = new Set(['', 'text', 'number', 'search', 'email', 'password', 'tel', 'url']);

export function takesTyping(element) {
  if (!element || typeof element.tagName !== 'string') return false;
  const tag = element.tagName.toUpperCase();
  if (tag === 'TEXTAREA' || tag === 'SELECT') return true;
  if (tag === 'INPUT') return TEXT_TYPES.has(String(element.type ?? '').toLowerCase());
  return element.isContentEditable === true;
}

// Tab and Shift+Tab go round: after the last place the first, before the first the last. With one place, Tab stays on it.
export function ringOrder(count, at, backwards = false) {
  if (!Number.isInteger(count) || count < 1 || !Number.isInteger(at) || at < 0 || at >= count) return [];
  const step = backwards ? -1 : 1;
  return Array.from({ length: count }, (_, index) => (((at + step * (index + 1)) % count) + count) % count);
}

export function focusSoon(input, { still = () => true, select = true } = {}) {
  setTimeout(() => {
    if (!input?.isConnected || input.closest('[hidden]') || !still()) return;
    if (takesTyping(document.activeElement) || document.querySelector('dialog[open]')) return;
    input.focus({ preventScroll: true });
    if (select) input.select?.();
  }, 0);
}
