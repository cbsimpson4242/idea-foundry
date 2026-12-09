// The document tab strip in the app bar (Fusion's document tabs): one tab per open document with its icon, its name and `*` while
// it has unsaved changes, a close button (always on the active tab, on hover on the others) and a `+` after the last tab for a new
// Untitled design (`newButton`, just after the strip). A press on a tab activates it, a middle click closes it, a drag along the
// strip reorders it, and a double click on the active tab renames it. Long names are cut with an ellipsis and tabs shrink before
// the strip has to scroll. The arrow keys move between tabs, Enter or F2 renames the shown one and Delete closes it.
//
// This module only draws and reports: project-ui.js owns what a tab says (`describe`) and what its actions do.
import { dropIndex } from './documents.js';

const DRAG_START_PX = 5;

// `describe(doc)`: { title (the name with its `*`), tooltip, dirty, busy, engine: 'ready' | 'loading' | 'error', steps }.
export function createDocumentTabs({ host, newButton, describe, onSelect, onClose, onNew, onRename, onMove }) {
  host.setAttribute('role', 'tablist');
  host.setAttribute('aria-label', 'Open documents');
  let docs = [];
  let active = null;
  const tabs = new Map(); // doc -> element
  let drag = null; // { doc, element, startX, pointerId, moved }
  let shown = null; // the active document the strip last scrolled to

  function element(doc) {
    let tab = tabs.get(doc);
    if (tab) return tab;
    tab = document.createElement('div');
    tab.className = 'doc-tab';
    tab.setAttribute('role', 'tab');
    tab.dataset.doc = doc.id;
    tab.innerHTML = '<svg class="icon" aria-hidden="true"><use href="#i-document" /></svg><span class="doc-tab-name"></span>'
      + '<button class="doc-tab-close" type="button" tabindex="-1"><svg class="icon" aria-hidden="true"><use href="#i-close" /></svg></button>';
    const close = tab.querySelector('.doc-tab-close');
    // The close button never starts a drag or activates its tab.
    close.addEventListener('pointerdown', (event) => { event.stopPropagation(); });
    close.addEventListener('click', (event) => { event.stopPropagation(); onClose(doc); });
    tab.addEventListener('pointerdown', (event) => {
      if (event.button !== 0) return;
      drag = { doc, element: tab, startX: event.clientX, pointerId: event.pointerId, moved: false };
      if (doc !== active) onSelect(doc);
    });
    // The middle button closes; its press must not start the browser's autoscroll.
    tab.addEventListener('mousedown', (event) => { if (event.button === 1) event.preventDefault(); });
    tab.addEventListener('auxclick', (event) => { if (event.button === 1) { event.preventDefault(); onClose(doc); } });
    tab.addEventListener('dblclick', (event) => { if (event.target.closest('.doc-tab-close')) return; if (doc === active) onRename(doc); });
    tab.addEventListener('keydown', (event) => {
      if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') {
        const index = docs.indexOf(doc) + (event.key === 'ArrowRight' ? 1 : -1);
        const next = docs[(index + docs.length) % docs.length];
        event.preventDefault();
        event.stopPropagation();
        if (next && next !== doc) { onSelect(next); tabs.get(next)?.focus(); }
      } else if (event.key === 'Enter' || event.key === 'F2') {
        if (doc === active && !event.repeat) { event.preventDefault(); event.stopPropagation(); onRename(doc); }
      } else if (event.key === 'Delete') {
        event.preventDefault();
        event.stopPropagation();
        if (!event.repeat) onClose(doc);
      }
    });
    tabs.set(doc, tab);
    return tab;
  }

  // ---- Drag to reorder: the tab follows the pointer between its neighbours; the order is committed on release ---------------
  const others = () => [...host.querySelectorAll('.doc-tab')].filter((tab) => tab !== drag?.element);
  window.addEventListener('pointermove', (event) => {
    if (!drag || event.pointerId !== drag.pointerId) return;
    if (!drag.moved) {
      if (Math.abs(event.clientX - drag.startX) < DRAG_START_PX) return;
      drag.moved = true;
      drag.element.dataset.dragging = 'true';
      try { drag.element.setPointerCapture?.(event.pointerId); } catch { /* the pointer is already gone */ }
    }
    const list = others();
    const index = dropIndex(list.map((tab) => { const box = tab.getBoundingClientRect(); return box.left + box.width / 2; }), event.clientX);
    const before = list[index] ?? null;
    if (drag.element.nextElementSibling !== before) host.insertBefore(drag.element, before);
  });
  const endDrag = (event) => {
    if (!drag || (event && event.pointerId !== drag.pointerId)) return;
    const { doc, element: tab, moved } = drag;
    drag = null;
    delete tab.dataset.dragging;
    if (!moved) return;
    const index = [...host.querySelectorAll('.doc-tab')].indexOf(tab);
    onMove(doc, index);
  };
  window.addEventListener('pointerup', endDrag);
  window.addEventListener('pointercancel', endDrag);

  newButton.addEventListener('click', () => onNew());

  // Draws `list` in order with `current` active. Only what changed is touched, so a tab under the pointer is never replaced.
  function render(list, current) {
    docs = list;
    active = current;
    for (const [doc, tab] of tabs) if (!list.includes(doc)) { tab.remove(); tabs.delete(doc); }
    let previous = null;
    for (const doc of list) {
      const tab = element(doc);
      const info = describe(doc);
      // While a tab is dragged the strip keeps the order the drag shows.
      if (!drag?.moved) {
        const place = previous ? previous.nextElementSibling : host.firstElementChild;
        if (place !== tab) host.insertBefore(tab, place);
      }
      previous = tab;
      const name = tab.querySelector('.doc-tab-name');
      if (name.textContent !== info.title) name.textContent = info.title;
      const selected = String(doc === current);
      if (tab.getAttribute('aria-selected') !== selected) tab.setAttribute('aria-selected', selected);
      tab.tabIndex = doc === current ? 0 : -1;
      if (tab.title !== info.tooltip) tab.title = info.tooltip;
      tab.dataset.dirty = String(Boolean(info.dirty));
      tab.dataset.busy = String(Boolean(info.busy));
      tab.dataset.engine = info.engine ?? 'ready';
      tab.dataset.steps = String(info.steps ?? 0);
      // With a project store: the document's save state (store-model.js documentStatus), for the style and for tests.
      if (info.store) tab.dataset.store = info.store; else delete tab.dataset.store;
      const close = tab.querySelector('.doc-tab-close');
      const label = `Close ${info.name ?? info.title}`;
      if (close.getAttribute('aria-label') !== label) { close.setAttribute('aria-label', label); close.title = `${label} (middle-click the tab)`; }
    }
    host.dataset.count = String(list.length);
    if (current !== shown) { shown = current; tabs.get(current)?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' }); }
  }

  return { render, tabOf: (doc) => tabs.get(doc) ?? null };
}
