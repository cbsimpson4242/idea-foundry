// The DOM side of selection: the filter bar, and the left-button gesture on the viewport that is a click when the
// pointer stays put and a rubber-band box (window or crossing) when it is dragged. Middle-button navigation and every
// command's own handles are untouched: only a left press on the canvas or on the sketch layer can start a gesture,
// and only while `allowed()` says nothing else owns the viewport.
import { defaultSelectOptions, normalizeRect, rectArea, setFilter, setThrough } from './selection.js';

const DRAG_PX = 5;

// `initial`: the options to start with, else the defaults (the selection mode is not kept across reloads).
export function createSelectUI({ container, canvas, bar, trigger, box, allowed, onClick, onBox, onOptions, onClear, initial = null }) {
  let options = initial ?? defaultSelectOptions();
  let press = null; // { pointerId, from, client, profile, boxing }
  const filterButtons = [...bar.querySelectorAll('.select-filter')];
  const throughButton = bar.querySelector('#select-through');
  const clearButton = bar.querySelector('#select-clear');
  const countText = bar.querySelector('#select-count');

  const relative = (event) => {
    const rect = container.getBoundingClientRect();
    return { x: event.clientX - rect.left, y: event.clientY - rect.top };
  };
  const modifiers = (event) => ({ additive: event.ctrlKey || event.metaKey || event.shiftKey, toggle: event.ctrlKey || event.metaKey, alt: event.altKey, shift: event.shiftKey });
  const showBox = (rect) => {
    box.hidden = false;
    box.dataset.mode = rect.crossing ? 'crossing' : 'window';
    Object.assign(box.style, { left: `${rect.left}px`, top: `${rect.top}px`, width: `${rect.right - rect.left}px`, height: `${rect.bottom - rect.top}px` });
  };
  const hideBox = () => {
    box.hidden = true;
    delete container.dataset.selecting;
  };
  const cancel = () => {
    const was = Boolean(press?.boxing);
    press = null;
    hideBox();
    return was;
  };

  const down = (event) => {
    if (event.button !== 0) { cancel(); return; }
    if ((event.buttons & ~1) || (event.pointerType === 'touch' && !event.isPrimary) || !allowed()) return;
    const target = event.target;
    if (!(target instanceof Element) || !(target === canvas || target.closest('#sketch-layer'))) return;
    press = {
      pointerId: event.pointerId, from: relative(event), client: { x: event.clientX, y: event.clientY },
      // A finished sketch's profile region is its own click target; a click there is that region's, not ours.
      profile: Boolean(target.closest('.sk-profile')), boxing: false,
    };
  };
  const move = (event) => {
    if (!press || event.pointerId !== press.pointerId) return;
    if (!allowed() || (event.buttons & ~1) || !(event.buttons & 1)) { cancel(); return; } // released while the window was not looking
    if (!press.boxing && Math.hypot(event.clientX - press.client.x, event.clientY - press.client.y) > DRAG_PX) {
      press.boxing = true;
      container.dataset.selecting = 'box';
    }
    if (press.boxing) showBox(normalizeRect(press.from, relative(event)));
  };
  const up = (event) => {
    if (!press || event.pointerId !== press.pointerId) return;
    const gesture = press;
    cancel();
    if (event.button !== 0 || !allowed()) return;
    if (gesture.boxing) {
      const rect = normalizeRect(gesture.from, relative(event));
      if (rectArea(rect) > 0) onBox(rect, modifiers(event));
    } else if (!gesture.profile) {
      const at = relative(event);
      onClick({ clientX: event.clientX, clientY: event.clientY, x: at.x, y: at.y, ...modifiers(event) });
    }
  };
  container.addEventListener('pointerdown', down, true);
  window.addEventListener('pointermove', move, true);
  window.addEventListener('pointerup', up, true);
  window.addEventListener('pointercancel', cancel, true);
  window.addEventListener('blur', cancel);

  for (const button of filterButtons) {
    button.addEventListener('click', () => {
      options = setFilter(options, button.dataset.filter, !options.filters[button.dataset.filter]);
      onOptions(options);
    });
  }
  throughButton.addEventListener('click', () => { options = setThrough(options, !options.through); onOptions(options); });
  clearButton.addEventListener('click', () => onClear());

  return {
    get options() { return options; },
    get boxing() { return Boolean(press?.boxing); },
    cancelBox: cancel,
    // Replaces the filters (the selection-mode keys and buttons); the owner re-renders as for a filter click.
    setOptions(next) { if (next && next !== options) { options = next; onOptions(options); } },
    // `visible`: selection options are available only while idle. Opening belongs to the ribbon trigger. `summary`: e.g. "3 faces, 1 edge".
    sync({ visible, size, summary }) {
      trigger.disabled = !visible;
      if (!visible) {
        bar.hidden = true;
        trigger.setAttribute('aria-expanded', 'false');
        cancel();
      }
      for (const button of filterButtons) button.setAttribute('aria-pressed', String(Boolean(options.filters[button.dataset.filter])));
      throughButton.setAttribute('aria-pressed', String(options.through));
      clearButton.disabled = size === 0;
      countText.textContent = size ? `${summary} selected` : 'Nothing selected';
    },
    dispose() {
      container.removeEventListener('pointerdown', down, true);
      window.removeEventListener('pointermove', move, true);
      window.removeEventListener('pointerup', up, true);
      window.removeEventListener('pointercancel', cancel, true);
      window.removeEventListener('blur', cancel);
    },
  };
}
