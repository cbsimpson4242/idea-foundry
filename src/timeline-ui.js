import { timelineIcon } from './timeline-icons.js';
import { deleteDialog, positionText, stepActions, timelineModel } from './timeline-view.js';
import { scrollSideways } from './wheel-scroll.js';

// The modeling timeline strip: transport buttons, one tile per step, a draggable and
// keyboard-operable marker, a context menu with a keyboard alternative, and the rename and
// delete dialogs. It only talks to the editor through its public timeline API; geometry,
// history and rebuilding stay in the editor.
//
//   click          select a step                    Alt+Enter / double-click / right-click ▸ Edit Feature
//   Enter (again)  edit the selected step           F2 rename · Delete delete · Menu key / Shift+F10 menu
//   marker         drag, ←/→ step, Home/End jump    ⏮ ◀ ▶ ⏭ transport buttons
//   mouse wheel    anywhere over the bar scrolls the steps sideways (view only: marker, selection and model stay)
export function createTimelineUI({ editor, onEdit }) {
  const $ = (selector) => document.querySelector(selector);
  const root = $('#timeline');
  const strip = $('#timeline-features');
  const empty = $('#timeline-empty');
  const detail = $('#timeline-detail');
  const transport = { start: $('#timeline-start'), back: $('#timeline-back'), forward: $('#timeline-forward'), end: $('#timeline-end') };
  const menu = $('#timeline-menu');
  const menuItems = [...menu.querySelectorAll('[data-action]')];
  const renameDialog = $('#timeline-rename');
  const renameInput = $('#timeline-rename-input');
  const deleteDialogElement = $('#timeline-delete');
  const marker = document.createElement('span');
  marker.className = 'timeline-marker';
  marker.setAttribute('role', 'slider');
  marker.setAttribute('aria-label', 'Timeline marker');
  marker.setAttribute('aria-orientation', 'horizontal');
  marker.title = 'Timeline marker: drag, or use the arrow keys (Home/End jump to the ends)';
  marker.tabIndex = 0;

  let selectedId = null;
  let signature = '';
  let nodes = [];
  let model = timelineModel({ features: [] });
  let lastState = editor.state;
  let options = { locked: false, picker: null, owners: [] };
  let busy = false;
  let menuId = null;
  let drag = null;

  const supported = typeof editor.setTimelinePosition === 'function' && typeof editor.stepTimeline === 'function';
  const stepOf = (id) => model.steps.find((step) => step.id === id) ?? null;
  const indexOf = (id) => model.steps.findIndex((step) => step.id === id);
  const locked = () => options.locked || busy || Boolean(editor.state.pending || editor.state.draft);
  const navigable = () => supported && !locked() && !options.picker;

  // Runs one asynchronous command; nothing else starts until it answers.
  async function run(action) {
    if (busy) return false;
    busy = true;
    refresh();
    try { return await action(); } finally { busy = false; refresh(); }
  }
  const goTo = (position) => (navigable() ? run(() => editor.setTimelinePosition(position)) : Promise.resolve(false));
  const stepBy = (delta) => (navigable() ? run(() => editor.stepTimeline(delta)) : Promise.resolve(false));

  function select(id) {
    selectedId = id;
    paintSelection();
    paintDetail();
  }
  function paintSelection() {
    nodes.forEach((node) => {
      const selected = node.dataset.id === selectedId;
      node.setAttribute('aria-pressed', String(selected));
      node.dataset.selected = String(selected);
    });
  }
  function paintDetail() {
    const parts = [];
    if (model.rolledBack) parts.push(`Rolled back · ${model.position} of ${model.count}`);
    const step = stepOf(selectedId);
    if (step) parts.push(step.title);
    const text = parts.join(' · ');
    if (detail.textContent !== text) detail.textContent = text;
    detail.dataset.state = step?.status === 'error' ? 'error' : model.rolledBack ? 'rolled' : '';
  }

  function buildStep(step) {
    const button = document.createElement('button');
    button.className = 'timeline-feature';
    button.type = 'button';
    button.title = step.title;
    button.dataset.index = String(step.index);
    button.dataset.id = step.id;
    button.dataset.status = step.status;
    if (step.suppressed) button.dataset.suppressed = 'true';
    button.setAttribute('aria-haspopup', 'menu');
    const label = document.createElement('span');
    label.className = 'sr-only';
    label.textContent = [step.name ? `${step.name}: ${step.description}` : step.description, step.status === 'error' ? `(error: ${step.error || 'cannot be rebuilt'})` : step.suppressed ? '(suppressed)' : step.status === 'future' ? '(after the marker)' : ''].filter(Boolean).join(' ');
    button.append(timelineIcon(step.feature), label);
    const owners = options.owners[step.index] ?? [];
    if (owners.length) {
      // One swatch per owning component (a combine across components shows each); view-only, never part of history.
      const swatches = document.createElement('span');
      swatches.className = 'timeline-swatches';
      swatches.title = owners.map((owner) => owner.name).join(', ');
      swatches.dataset.components = owners.map((owner) => owner.id).join(',');
      for (const owner of owners) { const swatch = document.createElement('i'); swatch.style.background = owner.color; swatches.append(swatch); }
      button.append(swatches);
    }
    button.addEventListener('click', (event) => {
      const id = button.dataset.id;
      if (options.picker) { options.picker.pick(Number(button.dataset.index)); return; }
      // Enter or Space on a step that is already selected opens it for editing.
      if (event.detail === 0 && selectedId === id) { void edit(id); return; }
      select(id);
    });
    button.addEventListener('dblclick', () => { if (!options.picker) void edit(button.dataset.id); });
    button.addEventListener('contextmenu', (event) => {
      if (options.picker) return;
      event.preventDefault();
      select(button.dataset.id);
      openMenu(button.dataset.id, { x: event.clientX, y: event.clientY });
    });
    button.addEventListener('keydown', (event) => stepKey(event, button));
    return button;
  }

  function stepKey(event, button) {
    const id = button.dataset.id;
    if (event.key === 'ContextMenu' || (event.key === 'F10' && event.shiftKey)) {
      event.preventDefault();
      select(id);
      const box = button.getBoundingClientRect();
      openMenu(id, { x: box.left, y: box.top });
    } else if (event.key === 'F2') {
      event.preventDefault();
      openRename(id);
    } else if (event.key === 'Delete') {
      event.preventDefault();
      void openDelete(id);
    } else if (event.key === 'Enter' && event.altKey) {
      event.preventDefault();
      void edit(id);
    } else if ((event.key === 'ArrowLeft' || event.key === 'ArrowRight') && !event.ctrlKey && !event.altKey) {
      const at = nodes.indexOf(button) + (event.key === 'ArrowLeft' ? -1 : 1);
      if (nodes[at]) { event.preventDefault(); nodes[at].focus(); }
    }
  }

  // ---- Marker -----------------------------------------------------------------------
  function placeMarker() {
    marker.hidden = model.count === 0;
    const ref = nodes[model.position] ?? null;
    if (marker.parentNode !== strip || marker.nextSibling !== ref) {
      const focused = document.activeElement === marker;
      strip.insertBefore(marker, ref);
      if (focused) marker.focus({ preventScroll: true });
    }
    marker.setAttribute('aria-valuemin', '0');
    marker.setAttribute('aria-valuemax', String(model.count));
    marker.setAttribute('aria-valuenow', String(model.position));
    marker.setAttribute('aria-valuetext', positionText(model));
    marker.setAttribute('aria-disabled', String(!navigable()));
    marker.dataset.rolledBack = String(model.rolledBack);
  }
  const gapAt = (clientX) => nodes.filter((node) => { const box = node.getBoundingClientRect(); return box.left + box.width / 2 < clientX; }).length;
  marker.addEventListener('pointerdown', (event) => {
    if (event.button !== 0 || !navigable()) return;
    event.preventDefault();
    marker.focus({ preventScroll: true });
    marker.setPointerCapture(event.pointerId);
    drag = { pointerId: event.pointerId, x: event.clientX, target: model.position };
    marker.dataset.dragging = 'true';
  });
  marker.addEventListener('pointermove', (event) => {
    if (!drag || drag.pointerId !== event.pointerId) return;
    drag.target = gapAt(event.clientX);
    marker.style.transform = `translateX(${event.clientX - drag.x}px)`;
    marker.dataset.target = String(drag.target);
    nodes.forEach((node, at) => { node.dataset.ahead = String(at >= drag.target); });
  });
  const endDrag = (event, commit) => {
    if (!drag || drag.pointerId !== event.pointerId) return;
    const { target } = drag;
    drag = null;
    marker.style.transform = '';
    delete marker.dataset.dragging;
    delete marker.dataset.target;
    nodes.forEach((node) => { delete node.dataset.ahead; });
    if (marker.hasPointerCapture(event.pointerId)) marker.releasePointerCapture(event.pointerId);
    if (commit && target !== model.position) void goTo(target);
  };
  marker.addEventListener('pointerup', (event) => endDrag(event, true));
  marker.addEventListener('pointercancel', (event) => endDrag(event, false));
  marker.addEventListener('keydown', (event) => {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    const delta = { ArrowLeft: -1, ArrowDown: -1, ArrowRight: 1, ArrowUp: 1 }[event.key];
    if (delta) { event.preventDefault(); void stepBy(delta); }
    else if (event.key === 'Home') { event.preventDefault(); void goTo(0); }
    else if (event.key === 'End') { event.preventDefault(); void goTo(model.count); }
  });
  transport.start.addEventListener('click', () => { void goTo(0); });
  transport.back.addEventListener('click', () => { void stepBy(-1); });
  transport.forward.addEventListener('click', () => { void stepBy(1); });
  transport.end.addEventListener('click', () => { void goTo(model.count); });

  // ---- Commands ---------------------------------------------------------------------
  // Editing a step after the marker first rolls the marker forward over it.
  async function edit(id) {
    const step = stepOf(id);
    if (!step || locked() || step.suppressed) return false;
    if (step.status === 'future' && !(await run(() => editor.setTimelinePosition(step.index + 1)))) return false;
    const fresh = stepOf(id);
    if (fresh) onEdit(fresh.index);
    return true;
  }
  const toggleSuppressed = (id) => { const step = stepOf(id); return step && !locked() ? run(() => editor.setFeatureSuppressed(step.index, !step.suppressed)) : false; };
  const rollHere = (id) => { const step = stepOf(id); return step && !locked() ? goTo(step.index + 1) : false; };

  function openRename(id) {
    const step = stepOf(id);
    if (!step || locked() || typeof editor.renameFeature !== 'function') return;
    closeMenu();
    renameDialog.dataset.id = id;
    renameInput.value = step.name || step.defaultName;
    renameDialog.showModal();
    renameInput.select();
  }
  renameDialog.addEventListener('submit', (event) => {
    event.preventDefault();
    const step = stepOf(renameDialog.dataset.id);
    const value = renameInput.value.trim();
    renameDialog.close();
    if (!step) return;
    // Typing the default name again clears the custom one. An asset's own name is required: it can change, never clear.
    if (step.nameRequired) { if (value && value !== step.defaultName) void run(() => editor.renameFeature(step.index, value)); return; }
    const name = value === step.defaultName ? '' : value;
    if (name !== step.name) void run(() => editor.renameFeature(step.index, name));
  });
  $('#timeline-rename-cancel').addEventListener('click', () => renameDialog.close());

  async function openDelete(id) {
    const step = stepOf(id);
    if (!step || locked() || typeof editor.deleteFeature !== 'function') return;
    closeMenu();
    const impact = typeof editor.deleteImpact === 'function' ? await editor.deleteImpact(step.index) : { dependents: [] };
    const view = deleteDialog(step, impact, lastState.features);
    deleteDialogElement.dataset.id = id;
    $('#timeline-delete-title').textContent = view.title;
    $('#timeline-delete-message').textContent = view.message;
    $('#timeline-delete-note').textContent = view.keepNote;
    $('#timeline-delete-note').hidden = !view.keepNote;
    const list = $('#timeline-delete-dependents');
    list.replaceChildren(...view.dependents.map((item) => {
      const row = document.createElement('li');
      row.dataset.index = String(item.index);
      row.textContent = item.description ? `${item.name} · ${item.description}` : item.name;
      return row;
    }));
    list.hidden = !view.dependents.length;
    const choices = $('#timeline-delete-choices');
    choices.replaceChildren(...view.choices.map((choice) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.dataset.dependents = choice.dependents;
      button.textContent = choice.label;
      if (choice.dependents === 'delete' || !view.dependents.length) button.classList.add('danger');
      button.addEventListener('click', () => {
        const target = stepOf(deleteDialogElement.dataset.id);
        deleteDialogElement.close();
        if (target) void run(() => editor.deleteFeature(target.index, { dependents: choice.dependents }));
      });
      return button;
    }));
    deleteDialogElement.showModal();
    $('#timeline-delete-cancel').focus();
  }
  $('#timeline-delete-cancel').addEventListener('click', () => deleteDialogElement.close());

  // ---- Context menu -----------------------------------------------------------------
  function openMenu(id, at) {
    const step = stepOf(id);
    if (!step) return;
    menuId = id;
    const actions = stepActions(model, step.index, { locked: locked() });
    for (const item of menuItems) {
      const key = item.dataset.action;
      item.disabled = !actions[key];
      item.title = actions.reasons?.[key] ?? '';
      if (key === 'suppress') item.textContent = actions.suppressLabel;
    }
    menu.hidden = false;
    const box = menu.getBoundingClientRect();
    menu.style.left = `${Math.max(4, Math.min(at.x, window.innerWidth - box.width - 4))}px`;
    // The timeline sits at the bottom of the window: open upward when there is no room below.
    menu.style.top = `${Math.max(4, at.y + box.height + 8 > window.innerHeight ? at.y - box.height - 4 : at.y + 4)}px`;
    (menuItems.find((item) => !item.disabled) ?? menuItems[0]).focus();
  }
  function closeMenu({ restore = false } = {}) {
    if (menu.hidden) return;
    menu.hidden = true;
    const id = menuId;
    menuId = null;
    if (restore) nodes.find((node) => node.dataset.id === id)?.focus();
  }
  menuItems.forEach((item) => item.addEventListener('click', () => {
    const id = menuId;
    const action = item.dataset.action;
    closeMenu({ restore: true });
    if (action === 'edit') void edit(id);
    else if (action === 'rename') openRename(id);
    else if (action === 'suppress') void toggleSuppressed(id);
    else if (action === 'delete') void openDelete(id);
    else if (action === 'roll') void rollHere(id);
  }));
  menu.addEventListener('keydown', (event) => {
    const enabled = menuItems.filter((item) => !item.disabled);
    const at = enabled.indexOf(document.activeElement);
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); closeMenu({ restore: true }); }
    else if (event.key === 'Tab') closeMenu({ restore: true });
    else if (event.key === 'ArrowDown') { event.preventDefault(); enabled[(at + 1) % enabled.length]?.focus(); }
    else if (event.key === 'ArrowUp') { event.preventDefault(); enabled[(at - 1 + enabled.length) % enabled.length]?.focus(); }
    else if (event.key === 'Home') { event.preventDefault(); enabled[0]?.focus(); }
    else if (event.key === 'End') { event.preventDefault(); enabled.at(-1)?.focus(); }
  });
  document.addEventListener('pointerdown', (event) => { if (!menu.hidden && !menu.contains(event.target)) closeMenu(); }, true);
  // A vertical wheel over the bar scrolls the step strip left and right to show other steps. It only moves the view:
  // the marker, the selection and the model are untouched. A step menu would be left pointing at a moved tile, so it closes.
  root.addEventListener('wheel', (event) => {
    if (event.defaultPrevented || !scrollSideways(event, strip)) return;
    event.preventDefault();
    closeMenu();
  }, { passive: false });
  window.addEventListener('blur', () => closeMenu());

  // ---- Rendering --------------------------------------------------------------------
  function refresh() { render(editor.state, options); }

  // `locked` is true while a tool, edit session or rebuild runs. `picker` ({ canPick, pick }) turns
  // the tiles into pick targets (Pattern ▸ Features) instead of selectable steps. `owners[index]` lists the
  // components that own the bodies step `index` made or edited ({ id, name, color }), drawn as swatches.
  function render(state, next = options) {
    lastState = state;
    options = { locked: Boolean(next.locked), picker: next.picker ?? null, owners: next.owners ?? [] };
    model = timelineModel(state);
    if (selectedId && !stepOf(selectedId)) selectedId = null;
    const markerFocused = document.activeElement === marker;
    const nextSignature = JSON.stringify([model.steps.map((step) => [step.id, step.title, step.status, step.glyph, step.description, step.suppressed]), options.owners.map((list) => list.map(({ id, color, name }) => [id, color, name]))]);
    if (nextSignature !== signature) {
      signature = nextSignature;
      const focused = document.activeElement?.closest?.('.timeline-feature')?.dataset.id;
      nodes = model.steps.map(buildStep);
      strip.replaceChildren(...nodes);
      if (focused) nodes.find((node) => node.dataset.id === focused)?.focus({ preventScroll: true });
    }
    nodes.forEach((node, index) => {
      node.disabled = options.picker ? !options.picker.canPick(index) : options.locked || busy;
    });
    placeMarker();
    if (markerFocused) marker.focus({ preventScroll: true });
    paintSelection();
    // A picker shows the steps it has picked (Pattern > Features: the selected Objects) as pressed.
    if (options.picker?.picked) nodes.forEach((node, index) => { const picked = Boolean(options.picker.picked(index)); node.setAttribute('aria-pressed', String(picked)); node.dataset.picked = String(picked); });
    else nodes.forEach((node) => { delete node.dataset.picked; });
    paintDetail();
    empty.hidden = model.count > 0;
    const can = navigable();
    transport.start.disabled = !can || model.position === 0;
    transport.back.disabled = !can || model.position === 0;
    transport.forward.disabled = !can || model.position === model.count;
    transport.end.disabled = !can || model.position === model.count;
    root.dataset.position = String(model.position);
    root.dataset.count = String(model.count);
    root.dataset.rolledBack = String(model.rolledBack);
    root.dataset.busy = String(busy);
    if (!menu.hidden && (options.locked || busy)) closeMenu();
  }

  return {
    render,
    closeMenu,
    // True while a timeline dialog owns the keyboard, so global shortcuts stay out of its way.
    modalOpen: () => renameDialog.open || deleteDialogElement.open || !menu.hidden,
    select,
    // The Browser's Delete on a canvas, decal or construction row: the same dialog (dependents listed) as the timeline's.
    requestDelete: (id) => openDelete(id),
    // The Browser's Edit Feature on a body: the step that made it, opened as activating its tile does.
    edit: (id) => edit(id),
    get selectedId() { return selectedId; },
  };
}
