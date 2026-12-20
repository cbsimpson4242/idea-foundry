// Typed handles: the small dark pill beside a gizmo handle. While the handle is dragged it shows the live value, read-only; when
// the drag ends (or the handle is clicked, or a command with one value to type first starts: typed-handles.js openGizmoField) it stays
// there as an editable field holding the value, focused with its text selected, so typing a number replaces it. A handle with two
// values (a Move plane handle) gets two small fields side by side.
// It is a second view of a command panel's fields, never a second source of truth: the caller says what each slot shows (the
// panel field's text) and is told what was typed (`onInput`), which it hands to the panel field as if it had been typed there.
// Enter and Esc are left to the app's own key handling, so they do what they do from the panel field (OK and Cancel of the
// command). Tab moves between the pill's fields; past the last (or before the first) one it asks `onTab(backwards)` whether the
// caller moved the field to another handle (typed-handles.js goes round the handles shown, back to the first after the last), and
// otherwise leaves focus to the page's own order.
//   const field = createGizmoField(container, { onInput(index, text), onTab(backwards) -> boolean, onFocus(), before, avoid })
//   field.update(null)                hidden; focus inside it is let go, so the app's shortcuts work again
//   field.update({ mode: 'live' | 'edit', key, anchor: { x, y, away: { x, y } }, avoid: [rects], slots: [{ text, unit, letter,
//                  axis, label, readOnly, invalid }] })   anchor: the handle's outer end in container pixels and the direction off it;
//                  axis (0, 1, 2): the letter takes that axis's colour, as the gizmo draws it; locked: the slot is drawn as
//                  holding a typed value
//   field.focus(index = 0)            focus a field and select its text (no-op while hidden or live)
// Placement is overlay-layout.js's placeLabel: beside the handle, clear of the gizmo (`avoid`), of the container's overlays (the
// `avoid` selector of the options) and inside the canvas.
import { placeLabel } from './overlay-layout.js';
import { readField } from './expression-field.js';

const GAP_PX = 12;
// What a unit looks like after the number.
export const unitSuffix = (unit) => (unit === 'deg' ? '°' : unit ? unit : '');
// A computed value as a field shows it: millimetres or degrees to 0.001, no negative zero, nothing for a value that is not one.
export const formatFieldValue = (value) => (Number.isFinite(value) ? String(Math.round(value * 1000) / 1000 + 0) : '');
// What typed text means in a unit: a number or an expression (`d1 / 2`), NaN when it is neither or empty.
export const parseFieldText = (text, unit = 'mm') => readField(text, unit).value;
// The width of a field in characters: it grows with its text, within limits, so the pill stays compact.
export const fieldWidth = (text) => Math.max(3, Math.min(14, String(text ?? '').length + 1));
// Candidate top-left offsets from the anchor for a pill of `size`, best first: straight out along `away` (off the handle, away
// from the gizmo centre), then turning to either side, last behind the handle.
export function pillOffsets(away, { width, height }, gap = GAP_PX) {
  const length = Math.hypot(away?.x ?? 0, away?.y ?? 0);
  const base = length > 1e-9 ? Math.atan2(away.y / length, away.x / length) : 0;
  return [0, 45, -45, 90, -90, 135, -135, 180].map((turn) => {
    const angle = base + turn * Math.PI / 180;
    const dx = Math.cos(angle), dy = Math.sin(angle);
    // How far the pill's centre must sit along this direction so its nearest edge is `gap` from the anchor.
    const reach = gap + Math.abs(dx) * width / 2 + Math.abs(dy) * height / 2;
    return [Math.round(dx * reach - width / 2), Math.round(dy * reach - height / 2)];
  });
}

export function createGizmoField(container, { onInput = () => {}, onTab = () => false, onFocus = () => {}, before = null, avoid = '' } = {}) {
  const root = document.createElement('div');
  root.className = 'gizmo-field';
  root.hidden = true;
  root.setAttribute('role', 'group');
  root.setAttribute('aria-label', 'Typed handle value');
  // Placed in the page's order where Tab out of it lands sensibly (before the command panels).
  if (before && before.parentNode === container) container.insertBefore(root, before); else container.append(root);
  // A press, click or right-click in the pill is not a canvas pick, orbit or radial menu.
  for (const name of ['pointerdown', 'pointerup', 'click', 'dblclick', 'contextmenu']) root.addEventListener(name, (event) => event.stopPropagation());
  const slots = [];
  let state = null;

  function slot(index) {
    if (slots[index]) return slots[index];
    const label = document.createElement('label');
    label.className = 'gf-slot';
    const letter = document.createElement('span');
    letter.className = 'gf-axis';
    letter.setAttribute('aria-hidden', 'true');
    const input = document.createElement('input');
    input.type = 'text';
    input.inputMode = 'decimal';
    input.spellcheck = false;
    input.autocomplete = 'off';
    // An expression field (expression-field.js: Up / Down stepping, expressions) without the fx badge, which the panel field shows.
    input.dataset.expression = '';
    input.dataset.noBadge = '';
    const unit = document.createElement('span');
    unit.className = 'gf-unit';
    unit.setAttribute('aria-hidden', 'true');
    label.append(letter, input, unit);
    root.append(label);
    const entry = { label, letter, input, unit, dirty: false };
    input.addEventListener('focus', () => { entry.dirty = false; onFocus(index); });
    input.addEventListener('blur', () => { entry.dirty = false; });
    input.addEventListener('input', () => {
      entry.dirty = true;
      input.style.width = `${fieldWidth(input.value)}ch`;
      onInput(index, input.value);
    });
    slots[index] = entry;
    return entry;
  }

  root.addEventListener('keydown', (event) => {
    if (event.key !== 'Tab' || event.ctrlKey || event.metaKey || event.altKey || !state) return;
    const at = slots.findIndex((entry) => entry.input === event.target);
    const count = state.slots.length;
    if (at < 0) return;
    const next = at + (event.shiftKey ? -1 : 1);
    if (next >= 0 && next < count) return; // the next field of the pill: the browser's own order
    if (onTab(event.shiftKey)) event.preventDefault();
  });

  const letGo = () => { if (root.contains(document.activeElement)) document.activeElement.blur(); };
  // Live drag frames repeat the same slots with new values: write only what changed, so an unchanged pill does not dirty style
  // and layout. Read the current pill size with the container so changes to font metrics are reflected too.
  const data = (element, key, value) => { if (value == null) { if (key in element.dataset) delete element.dataset[key]; } else if (element.dataset[key] !== value) element.dataset[key] = value; };
  const words = (element, value) => { if (element.textContent !== value) element.textContent = value; };
  const attr = (element, name, value) => { if (element.getAttribute(name) !== value) element.setAttribute(name, value); };
  const width = (input) => { const value = `${fieldWidth(input.value)}ch`; if (input.style.width !== value) input.style.width = value; };
  function update(next) {
    const was = state?.key ?? null;
    state = next && next.anchor && next.slots?.length ? next : null;
    // Moved to another handle (Tab): what was typed belonged to the last one, so the fields take this handle's values.
    if (state && (state.key ?? null) !== was) for (const entry of slots) entry.dirty = false;
    if (!state) {
      letGo();
      root.hidden = true;
      delete root.dataset.key;
      return;
    }
    const live = state.mode === 'live';
    data(root, 'mode', live ? 'live' : 'edit');
    data(root, 'key', String(state.key ?? ''));
    if (live) letGo();
    state.slots.forEach((spec, index) => {
      const entry = slot(index);
      const { input } = entry;
      if (entry.label.hidden) entry.label.hidden = false;
      words(entry.letter, String(spec.letter ?? ''));
      data(entry.letter, 'axis', [0, 1, 2].includes(spec.axis) ? String(spec.axis) : null);
      words(entry.unit, unitSuffix(spec.unit));
      data(input, 'unit', String(spec.unit ?? ''));
      const text = spec.text ?? '';
      // Never fight keystrokes: while the field is being typed in, what was typed is what the panel was given.
      if (!(document.activeElement === input && entry.dirty) && input.value !== text) input.value = text;
      width(input);
      const readOnly = live || Boolean(spec.readOnly);
      if (input.readOnly !== readOnly) input.readOnly = readOnly;
      const tab = live ? -1 : 0;
      if (input.tabIndex !== tab) input.tabIndex = tab;
      attr(input, 'aria-label', String(spec.label ?? 'Value'));
      attr(input, 'aria-invalid', String(Boolean(spec.invalid)));
      // A locked value (typed while drawing a sketch: sketch-ui.js) holds while the pointer steers the others.
      data(entry.label, 'locked', spec.locked ? 'true' : null);
    });
    for (let index = state.slots.length; index < slots.length; index++) if (!slots[index].label.hidden) slots[index].label.hidden = true;
    if (root.hidden) root.hidden = false;
    const area = { width: container.clientWidth, height: container.clientHeight };
    const size = { width: root.offsetWidth, height: root.offsetHeight };
    const box = container.getBoundingClientRect();
    const overlays = avoid ? [...container.querySelectorAll(avoid)].filter((element) => !element.closest('[hidden]')).map((element) => {
      const rect = element.getBoundingClientRect();
      return { left: rect.left - box.left, top: rect.top - box.top, width: rect.width, height: rect.height };
    }).filter((rect) => rect.width > 0 && rect.height > 0) : [];
    const spot = placeLabel(state.anchor, pillOffsets(state.anchor.away, size), area.width, area.height, [...(state.avoid ?? []), ...overlays], { size });
    const left = `${Math.round(spot.left)}px`, top = `${Math.round(spot.top)}px`;
    if (root.style.left !== left) root.style.left = left;
    if (root.style.top !== top) root.style.top = top;
  }

  function focus(index = 0) {
    if (!state || state.mode === 'live' || root.hidden) return;
    const input = slots[Math.max(0, Math.min(index, state.slots.length - 1))]?.input;
    if (!input) return;
    input.focus({ preventScroll: true });
    input.select();
  }

  return {
    update,
    focus,
    element: root,
    get shown() { return Boolean(state); },
    contains: (node) => Boolean(node) && root.contains(node),
  };
}
