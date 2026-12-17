import { featureEqual } from './document.js';
import { timelineIcon } from './timeline-icons.js';
import { clickSelection, EMPTY_SELECTION, extendSelection, pruneSelection, targetsFor } from './timeline-selection.js';
import { deleteDialog, discardDialog, positionText, selectionActions, timelineModel } from './timeline-view.js';
import { reconcileTiles, tileSignature, tilesToMove } from './timeline-reconcile.js';
import { scrollSideways } from './wheel-scroll.js';

// The modeling timeline strip: transport buttons, one tile per step, a draggable and
// keyboard-operable marker, a context menu with a keyboard alternative, and the rename and
// delete dialogs. It only talks to the editor through its public timeline API; geometry,
// history and rebuilding stay in the editor.
//
//   click          select a step                    Alt+Enter / double-click / right-click ▸ Edit Feature
//   Ctrl/Cmd+click toggle a step in the selection   Shift+click / Shift+←/→ select a range (timeline-selection.js)
//   Enter (again)  edit the selected step           F2 rename · Delete/Backspace delete · Menu key / Shift+F10 menu
//   marker         drag, ←/→ step, Home/End jump    ⏮ ◀ ▶ ⏭ transport buttons
//   mouse wheel    anywhere over the bar scrolls the steps sideways (view only: marker, selection and model stay)
//
// Several selected steps are suppressed, deleted (one dependents question) or rolled to together, each as one Undo step.
//
// While a re-edit session is open (an existing step opened for editing; `options.editing` is its index) the step is marked as
// being edited and the strip stays usable: anything that acts on ANOTHER step, or changes the model or the marker, first ends
// the edit as Esc does (`options.endEdit('cancel')`) and then goes on. An edit with unapplied changes is never dropped
// silently: the user is asked first (Apply / Discard / Keep Editing). The Delete dialog is itself that question, so it only says
// the edit will be cancelled. The marker and the transport buttons wait for the edit (they would change what it previews).
// `stepActions` adds commands of other modules to the step menu, by the menu item's `data-action` ({ speedup: { shown(ids),
// refusal(ids), run(ids) } }): the item is hidden unless shown, disabled with the refusal as its tooltip, and runs on the steps.
export function createTimelineUI({ editor, onEdit, stepActions = {} }) {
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
  const discardDialogElement = $('#timeline-discard');
  const menuLabels = new Map(menuItems.map((item) => [item, item.textContent]));
  const marker = document.createElement('span');
  marker.className = 'timeline-marker';
  marker.setAttribute('role', 'slider');
  marker.setAttribute('aria-label', 'Timeline marker');
  marker.setAttribute('aria-orientation', 'horizontal');
  marker.title = 'Timeline marker: drag, or use the arrow keys (Home/End jump to the ends)';
  marker.tabIndex = 0;

  let selection = EMPTY_SELECTION;
  let nodes = [];
  // Each tile's content signature (timeline-reconcile.js): a render rebuilds only the tiles whose signature changed.
  const signatures = new WeakMap();
  let revealTimer = 0;
  let model = timelineModel({ features: [] });
  let lastState = editor.state;
  let options = { locked: false, picker: null, owners: [], editing: null, endEdit: null };
  let busy = false;
  let ending = false;
  let menuIds = [];
  let drag = null;
  let revealed = null;
  let discardAnswer = null;

  const supported = typeof editor.setTimelinePosition === 'function' && typeof editor.stepTimeline === 'function';
  const stepOf = (id) => model.steps.find((step) => step.id === id) ?? null;
  const order = () => model.steps.map((step) => step.id);
  const nodeOf = (id) => nodes.find((node) => node.dataset.id === id) ?? null;
  // A re-edit the timeline may end: command-lifecycle.js names the step only for a session it can close (not a sketch, not a new feature).
  const reEditing = () => Number.isInteger(options.editing) && Boolean(model.steps[options.editing]) && Boolean(editor.state.draft);
  const editingId = () => (reEditing() ? model.steps[options.editing].id : null);
  // Locked for every step command: a new-feature tool, a rebuild, an earlier timeline command or an edit being ended.
  const hardLocked = () => options.locked || busy || ending || Boolean(editor.state.pending) || (Boolean(editor.state.draft) && !reEditing());
  const locked = () => hardLocked() || reEditing();
  const navigable = () => supported && !locked() && !options.picker;
  const flags = () => ({ locked: hardLocked(), editing: reEditing() ? options.editing : null });
  // The open edit differs from the accepted step: ending it would lose that, so the user is asked first.
  const dirty = () => { const state = editor.state; return reEditing() && !featureEqual(state.draft, state.features[options.editing]); };

  // Runs one asynchronous command; nothing else starts until it answers. The tiles are disabled meanwhile, which takes the
  // keyboard focus off a focused one: it goes back to that step (its tile, even if rebuilt) unless the focus has moved on since.
  async function run(action) {
    if (busy) return false;
    const focusedId = document.activeElement?.closest?.('.timeline-feature')?.dataset.id ?? null;
    busy = true;
    refresh();
    try { return await action(); } finally {
      busy = false;
      refresh();
      const node = focusedId ? nodeOf(focusedId) : null;
      if (node && !node.disabled && (!document.activeElement || document.activeElement === document.body)) node.focus({ preventScroll: true });
    }
  }
  const goTo = (position) => (navigable() ? run(() => editor.setTimelinePosition(position)) : Promise.resolve(false));
  const stepBy = (delta) => (navigable() ? run(() => editor.stepTimeline(delta)) : Promise.resolve(false));

  function setSelection(next) {
    selection = next;
    paintSelection();
    paintDetail();
  }
  // Selects only this step (the Parameters table, a plain click); null clears the selection.
  const select = (id) => setSelection(stepOf(id) ? clickSelection(EMPTY_SELECTION, id, order()) : EMPTY_SELECTION);
  function paintSelection() {
    const editId = editingId();
    nodes.forEach((node) => {
      const selected = selection.ids.includes(node.dataset.id);
      node.setAttribute('aria-pressed', String(selected));
      node.setAttribute('aria-selected', String(selected));
      node.dataset.selected = String(selected);
      if (node.dataset.id === editId) { node.dataset.editing = 'true'; node.setAttribute('aria-current', 'step'); }
      else { delete node.dataset.editing; node.removeAttribute('aria-current'); }
    });
    root.dataset.selected = selection.ids.join(',');
    root.dataset.editing = editId ?? '';
  }
  function paintDetail() {
    const parts = [];
    if (model.rolledBack) parts.push(`Rolled back · ${model.position} of ${model.count}`);
    const editStep = stepOf(editingId());
    if (editStep) parts.push(`Editing ${editStep.name || editStep.defaultName}`);
    const step = stepOf(selection.primary);
    if (selection.ids.length > 1) parts.push(`${selection.ids.length} steps selected`);
    else if (step) parts.push(step.label ?? step.title);
    const text = parts.join(' · ');
    if (detail.textContent !== text) detail.textContent = text;
    detail.dataset.state = step?.status === 'error' ? 'error' : model.rolledBack ? 'rolled' : '';
  }
  // Scrolls the strip (only the strip, never the page) so the step is in view.
  function reveal(node) {
    if (!node) return;
    const left = node.offsetLeft;
    const right = left + node.offsetWidth;
    if (left < strip.scrollLeft) strip.scrollLeft = Math.max(0, left - 8);
    else if (right > strip.scrollLeft + strip.clientWidth) strip.scrollLeft = right - strip.clientWidth + 8;
  }
  function focusStep(id) {
    const node = nodeOf(id);
    if (node && !node.disabled) { node.focus({ preventScroll: true }); reveal(node); }
  }
  // Search ▸ This model (model-reveal-ui.js): the step's tile is scrolled to the middle of the strip, marked for `duration` ms,
  // selected and focused, so Enter (or Alt+Enter) edits it from there. View only: the marker, suppression, history and the camera
  // stay as they are and nothing opens for editing. While a command holds the strip the tile is only scrolled to and marked.
  function revealStep(id, { duration = 2600 } = {}) {
    const node = nodeOf(id);
    if (!node) return false;
    if (!locked() && !options.picker) setSelection(clickSelection(EMPTY_SELECTION, id, order()));
    nodes.forEach((other) => { if (other !== node) delete other.dataset.revealed; });
    node.dataset.revealed = 'true';
    const centred = node.offsetLeft - (strip.clientWidth - node.offsetWidth) / 2;
    strip.scrollLeft = Math.max(0, Math.min(strip.scrollWidth - strip.clientWidth, centred));
    if (!node.disabled) node.focus({ preventScroll: true });
    clearTimeout(revealTimer);
    revealTimer = setTimeout(() => { delete node.dataset.revealed; }, duration);
    return true;
  }

  // ---- Ending an open re-edit ---------------------------------------------------------
  // Ends the open re-edit before a command that needs the editor free. Nothing unapplied: at once, as Esc does. Unapplied
  // changes: only after asking (`ask`), and Apply commits them as OK does. True when no edit is open any more.
  async function endEdit({ ask = true } = {}) {
    if (!reEditing()) return !editor.state.draft;
    if (typeof options.endEdit !== 'function' || ending) return false;
    let how = 'cancel';
    if (ask && dirty()) {
      how = await askDiscard(model.steps[options.editing]);
      if (how === 'keep') return false;
    }
    ending = true;
    refresh();
    try { await options.endEdit(how); } finally { ending = false; refresh(); }
    return !editor.state.draft;
  }
  function askDiscard(step) {
    const view = discardDialog(step);
    $('#timeline-discard-title').textContent = view.title;
    $('#timeline-discard-message').textContent = view.message;
    closeMenu();
    discardDialogElement.showModal();
    $('#timeline-discard-keep').focus();
    return new Promise((resolve) => { discardAnswer = resolve; });
  }
  function answerDiscard(how) {
    const resolve = discardAnswer;
    discardAnswer = null;
    if (discardDialogElement.open) discardDialogElement.close();
    resolve?.(how);
  }
  $('#timeline-discard-keep').addEventListener('click', () => answerDiscard('keep'));
  $('#timeline-discard-ok').addEventListener('click', () => answerDiscard('cancel'));
  $('#timeline-discard-apply').addEventListener('click', () => answerDiscard('apply'));
  // Esc (the dialog's own cancel) keeps editing.
  discardDialogElement.addEventListener('close', () => answerDiscard('keep'));

  // Plain, Ctrl/Cmd (toggle) and Shift (range) clicks. Choosing another step than the one being edited ends that edit first.
  async function choose(id, modifiers) {
    if (hardLocked() || !stepOf(id)) return;
    if (reEditing() && id !== editingId() && !(await endEdit())) { focusStep(editingId()); return; }
    setSelection(clickSelection(selection, id, order(), modifiers));
    focusStep(id);
  }
  async function extend(id, delta) {
    if (hardLocked()) return;
    const { selection: next, focus } = extendSelection(selection, id, delta, order());
    if (focus === id) return;
    if (reEditing() && focus !== editingId() && !(await endEdit())) return;
    setSelection(next);
    focusStep(focus);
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
    label.textContent = [step.name ? `${step.name}: ${step.description}` : step.description, step.status === 'error' ? `(error: ${step.message || step.error || 'cannot be rebuilt'})` : step.suppressed ? '(suppressed)' : step.status === 'future' ? '(after the marker)' : ''].filter(Boolean).join(' ');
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
      if (event.altKey) return;
      const modifiers = { toggle: event.ctrlKey || event.metaKey, range: event.shiftKey };
      // Enter or Space on the one selected step opens it for editing.
      if (event.detail === 0 && !modifiers.toggle && !modifiers.range && selection.ids.length === 1 && selection.ids[0] === id) { void edit(id); return; }
      void choose(id, modifiers);
    });
    button.addEventListener('dblclick', (event) => { if (!options.picker && !event.shiftKey && !event.ctrlKey && !event.metaKey && !event.altKey) void edit(button.dataset.id); });
    button.addEventListener('contextmenu', (event) => {
      if (options.picker) return;
      event.preventDefault();
      showMenuFor(button.dataset.id, { x: event.clientX, y: event.clientY });
    });
    button.addEventListener('keydown', (event) => stepKey(event, button));
    return button;
  }

  // Right-click or the menu key: a step outside the selection becomes the selection (the open edit stays open until a command
  // is chosen); the menu then acts on the whole selection.
  function showMenuFor(id, at) {
    if (!selection.ids.includes(id)) setSelection(clickSelection(selection, id, order()));
    openMenu(id, at);
  }
  function stepKey(event, button) {
    const id = button.dataset.id;
    const plain = !event.ctrlKey && !event.metaKey && !event.altKey;
    if (event.key === 'ContextMenu' || (event.key === 'F10' && event.shiftKey)) {
      event.preventDefault();
      const box = button.getBoundingClientRect();
      showMenuFor(id, { x: box.left, y: box.top });
    } else if (event.key === 'F2') {
      event.preventDefault();
      if (targetsFor(selection, id).length === 1) void rename([id]);
    } else if ((event.key === 'Delete' || event.key === 'Backspace') && plain && !event.shiftKey) {
      event.preventDefault();
      if (!event.repeat) void openDelete(targetsFor(selection, id), { returnFocus: true });
    } else if (event.key === 'Enter' && event.altKey) {
      event.preventDefault();
      void edit(id);
    } else if ((event.key === 'ArrowLeft' || event.key === 'ArrowRight') && plain) {
      const delta = event.key === 'ArrowLeft' ? -1 : 1;
      event.preventDefault();
      // Shift extends the selection from the anchor; a plain arrow only moves the focus.
      if (event.shiftKey) { void extend(id, delta); return; }
      const next = nodes[nodes.indexOf(button) + delta];
      if (next) next.focus();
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
  // Each command takes the steps it acts on (`ids`: the menu's or keys' targets). During a re-edit it first ends that edit.
  const stepsOf = (ids) => ids.map(stepOf).filter(Boolean).sort((a, b) => a.index - b.index);
  const actionsFor = (ids) => selectionActions(model, stepsOf(ids).map((step) => step.index), flags());

  // Editing a step after the marker first rolls the marker forward over it. Opening another step while one is being edited ends
  // that edit first; the step being edited is already open.
  async function edit(id) {
    const step = stepOf(id);
    if (!step || step.suppressed || options.picker || hardLocked()) return false;
    if (reEditing()) {
      if (id === editingId()) return true;
      if (!(await endEdit())) return false;
    }
    if (locked() || !stepOf(id)) return false;
    if (stepOf(id).status === 'future' && !(await run(() => editor.setTimelinePosition(stepOf(id).index + 1)))) return false;
    const fresh = stepOf(id);
    if (fresh) onEdit(fresh.index);
    return true;
  }
  async function suppress(ids) {
    const actions = actionsFor(ids);
    if (!actions.suppress || !(await endEdit())) return false;
    const indices = stepsOf(ids).map((step) => step.index);
    if (!indices.length) return false;
    const done = await run(() => (typeof editor.setFeaturesSuppressed === 'function' ? editor.setFeaturesSuppressed(indices, actions.suppressed) : editor.setFeatureSuppressed(indices[0], actions.suppressed)));
    focusStep(ids.at(-1));
    return done;
  }
  async function rollHere(ids) {
    const actions = actionsFor(ids);
    if (!actions.roll || !(await endEdit())) return false;
    const last = stepsOf(ids).at(-1);
    return last ? goTo(last.index + 1) : false;
  }
  async function rename(ids) {
    const actions = actionsFor(ids);
    if (!actions.rename || typeof editor.renameFeature !== 'function' || !(await endEdit())) return;
    const step = stepsOf(ids)[0];
    if (!step || hardLocked()) return;
    closeMenu();
    renameDialog.dataset.id = step.id;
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

  // One dialog for one step or several: the dependents of all of them are listed once, and the choice is one Undo step. An open
  // re-edit stays open behind the dialog (Cancel keeps it); choosing Delete cancels it as Esc would and then deletes. With
  // `returnFocus` (Delete from a focused step) the keyboard focus goes to the step that takes the first deleted one's place.
  async function openDelete(ids, { returnFocus = false } = {}) {
    const steps = stepsOf(ids);
    if (!steps.length || hardLocked() || typeof editor.deleteFeature !== 'function') return;
    closeMenu();
    const indices = steps.map((step) => step.index);
    const impact = typeof editor.deleteImpact === 'function' ? await editor.deleteImpact(indices.length === 1 ? indices[0] : indices) : { dependents: [] };
    const editStep = reEditing() ? model.steps[options.editing] : null;
    const view = deleteDialog(steps, impact, lastState.features, { editing: editStep ? { step: editStep, dirty: dirty() } : null });
    const targetIds = steps.map((step) => step.id);
    deleteDialogElement.dataset.id = targetIds.join(',');
    $('#timeline-delete-title').textContent = view.title;
    $('#timeline-delete-message').textContent = view.message;
    $('#timeline-delete-note').textContent = view.keepNote;
    $('#timeline-delete-note').hidden = !view.keepNote;
    $('#timeline-delete-edit').textContent = view.editNote;
    $('#timeline-delete-edit').hidden = !view.editNote;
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
        deleteDialogElement.close();
        void confirmDelete(targetIds, choice.dependents, returnFocus);
      });
      return button;
    }));
    deleteDialogElement.showModal();
    $('#timeline-delete-cancel').focus();
  }
  async function confirmDelete(ids, dependents, returnFocus) {
    if (!stepsOf(ids).length || !(await endEdit({ ask: false }))) return false;
    const indices = stepsOf(ids).map((step) => step.index);
    if (!indices.length) return false;
    const done = await run(() => (indices.length === 1 ? editor.deleteFeature(indices[0], { dependents }) : editor.deleteFeatures(indices, { dependents })));
    if (returnFocus) {
      const next = nodes[Math.min(indices[0], nodes.length - 1)];
      if (next && !next.disabled) { next.focus({ preventScroll: true }); reveal(next); } else if (!marker.hidden) marker.focus({ preventScroll: true });
    }
    return done;
  }
  $('#timeline-delete-cancel').addEventListener('click', () => deleteDialogElement.close());

  // ---- Context menu -----------------------------------------------------------------
  function openMenu(id, at) {
    if (!stepOf(id)) return;
    menuIds = targetsFor(selection, id);
    const actions = actionsFor(menuIds);
    for (const item of menuItems) {
      const key = item.dataset.action;
      item.disabled = !actions[key];
      item.title = actions.reasons?.[key] ?? '';
      item.textContent = key === 'suppress' ? actions.suppressLabel : key === 'delete' ? actions.deleteLabel : menuLabels.get(item);
      const extra = stepActions[key];
      if (extra) {
        item.hidden = !extra.shown(menuIds);
        const refusal = item.hidden ? '' : hardLocked() ? 'Finish the current command first.' : extra.refusal(menuIds);
        item.disabled = item.hidden || Boolean(refusal);
        item.title = refusal;
      }
    }
    menu.hidden = false;
    const box = menu.getBoundingClientRect();
    menu.style.left = `${Math.max(4, Math.min(at.x, window.innerWidth - box.width - 4))}px`;
    // The timeline sits at the bottom of the window: open upward when there is no room below.
    menu.style.top = `${Math.max(4, at.y + box.height + 8 > window.innerHeight ? at.y - box.height - 4 : at.y + 4)}px`;
    (menuItems.find((item) => !item.disabled && !item.hidden) ?? menuItems[0]).focus();
  }
  function closeMenu({ restore = false } = {}) {
    if (menu.hidden) return;
    menu.hidden = true;
    const ids = menuIds;
    menuIds = [];
    if (restore) nodeOf(ids.at(-1))?.focus();
  }
  menuItems.forEach((item) => item.addEventListener('click', () => {
    const ids = menuIds;
    const action = item.dataset.action;
    closeMenu({ restore: true });
    if (action === 'edit') void edit(ids[0]);
    else if (action === 'rename') void rename(ids);
    else if (action === 'suppress') void suppress(ids);
    else if (action === 'delete') void openDelete(ids, { returnFocus: true });
    else if (action === 'roll') void rollHere(ids);
    else if (stepActions[action]) void stepActions[action].run(ids);
  }));
  menu.addEventListener('keydown', (event) => {
    const enabled = menuItems.filter((item) => !item.disabled && !item.hidden);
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

  // Brings the tiles in line with the model, keyed by step id: a tile whose content is unchanged keeps its node (and so its focus,
  // hover and any mark), a changed one is rebuilt in place, and only out-of-order tiles move. The strip keeps its scroll position;
  // the focused step keeps the focus even when its own tile was rebuilt or moved. `data-tiles-built` (on #timeline) counts the
  // tiles the last change built.
  function syncTiles() {
    const next = model.steps.map((step) => ({ id: step.id, signature: tileSignature(step, options.owners[step.index] ?? []) }));
    const previous = nodes.map((node) => ({ id: node.dataset.id, signature: signatures.get(node) }));
    const plan = reconcileTiles(previous, next);
    const sameOrder = previous.length === next.length && previous.every((item, index) => item.id === next[index].id);
    if (!plan.build.length && sameOrder) return;
    const focusedId = document.activeElement?.closest?.('.timeline-feature')?.dataset.id ?? null;
    const scroll = strip.scrollLeft;
    const old = new Map(nodes.map((node) => [node.dataset.id, node]));
    const rebuild = new Set(plan.build);
    nodes = model.steps.map((step, index) => {
      let node = old.get(step.id);
      if (!node || rebuild.has(step.id)) {
        const fresh = buildStep(step);
        signatures.set(fresh, next[index].signature);
        if (node?.parentNode === strip) node.replaceWith(fresh);
        node = fresh;
      }
      node.dataset.index = String(step.index);
      return node;
    });
    for (const id of plan.remove) old.get(id)?.remove();
    const present = [...strip.children].filter((child) => child.classList.contains('timeline-feature')).map((child) => child.dataset.id);
    const moving = new Set(tilesToMove(present, nodes.map((node) => node.dataset.id)));
    for (let index = nodes.length - 1; index >= 0; index--) {
      const node = nodes[index];
      if (moving.has(node.dataset.id) || node.parentNode !== strip) strip.insertBefore(node, nodes[index + 1] ?? null);
    }
    root.dataset.tilesBuilt = String(plan.build.length);
    if (focusedId) { const node = nodeOf(focusedId); if (node && document.activeElement !== node) node.focus({ preventScroll: true }); }
    if (strip.scrollLeft !== scroll) strip.scrollLeft = scroll;
  }

  // `locked` is true while a new-feature tool, a session the timeline cannot end, or a rebuild runs. `editing` is the index of the
  // step an open re-edit session edits, when `endEdit(how)` ('cancel' as Esc, 'apply' as OK; resolves once done) can end it:
  // the step is marked and the strip stays usable (see the top of this file). `picker` ({ canPick, pick }) turns the tiles into
  // pick targets (Pattern ▸ Features) instead of selectable steps. `owners[index]` lists the components that own the bodies step
  // `index` made or edited ({ id, name, color }), drawn as swatches.
  function render(state, next = options) {
    lastState = state;
    options = { locked: Boolean(next.locked), picker: next.picker ?? null, owners: next.owners ?? [], editing: Number.isInteger(next.editing) ? next.editing : null, endEdit: next.endEdit ?? null };
    model = timelineModel(state);
    selection = pruneSelection(selection, order());
    const markerFocused = document.activeElement === marker;
    syncTiles();
    nodes.forEach((node, index) => {
      node.disabled = options.picker ? !options.picker.canPick(index) : hardLocked();
    });
    placeMarker();
    if (markerFocused) marker.focus({ preventScroll: true });
    paintSelection();
    // A picker shows the steps it has picked (Pattern > Features: the selected Objects) as pressed.
    if (options.picker?.picked) nodes.forEach((node, index) => { const picked = Boolean(options.picker.picked(index)); node.setAttribute('aria-pressed', String(picked)); node.dataset.picked = String(picked); });
    else nodes.forEach((node) => { delete node.dataset.picked; });
    paintDetail();
    // The step being edited is brought into view once, when its edit opens.
    const editId = editingId();
    if (editId !== revealed) { revealed = editId; if (editId) reveal(nodeOf(editId)); }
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
    if (!menu.hidden && hardLocked()) closeMenu();
  }

  return {
    render,
    closeMenu,
    // True while a timeline dialog owns the keyboard, so global shortcuts stay out of its way.
    modalOpen: () => renameDialog.open || deleteDialogElement.open || discardDialogElement.open || !menu.hidden,
    select,
    // The Browser's Delete on a canvas, decal or construction row: the same dialog (dependents listed) as the timeline's.
    requestDelete: (id) => openDelete([id]),
    // The Browser's Edit Feature on a body: the step that made it, opened as activating its tile does.
    edit: (id) => edit(id),
    // Search ▸ This model: show a step's tile without moving the marker or opening it.
    reveal: (id, settings) => revealStep(id, settings),
    // True while Edit Feature would wait: a command, a rebuild or a picker holds the strip.
    get locked() { return hardLocked() || Boolean(options.picker); },
    // The last step clicked (the one single-step commands use) and every selected step, in timeline order.
    get selectedId() { return selection.primary; },
    get selectedIds() { return [...selection.ids]; },
  };
}
