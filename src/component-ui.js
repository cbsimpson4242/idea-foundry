import { applyComponentAction, assemblyOf, componentRows, createWithBodies, defaultComponentName, descendants, ownerOf, ROOT } from './component-model.js';

// Browser body rows carry their ids under this type while dragged; a component row (or its Bodies folder) takes them, like Fusion.
export const BODIES_MIME = 'application/x-idea-foundry-bodies';
// A dragged component row: dropping it on another component nests it there (Move Into).
export const COMPONENT_MIME = 'application/x-idea-foundry-component';
// Fusion's Browser indent: 18px a level (the static folders use depth-1 = 20px, depth-2 = 38px).
// One level is a caret (16 px) and the row gap (6 px) deeper, so a child's eye sits under its parent's eye; level 1 matches
// .tree-row.depth-1 and level 2 .tree-row.depth-2 (style.css).
export const treeIndent = (depth) => (depth <= 0 ? 8 : 16 + 22 * (depth - 1)) + 'px';

const esc = (value) => String(value).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
// Browser > Components: the real component tree of the document (state.metadata.assembly). Every change is one editor.setMetadata
// call, so it is one global Undo step and never touches geometry; there is no second history. Moving a component selects its bodies
// (recursively) and hands over to the existing Move command.
export function createComponentUI({ editor, host, container, getBodyIds, getSelection, selectBodies, moveBodies, changed, notify, linkOf = () => null, linkStatus = () => 'unknown', ground = null, documentName = null, partOf = () => null, partMenu = () => [], instanceOf = () => null, instanceMenu = () => [], beforeRemove = () => true }) {
  // Fusion's tree: the document row is the root component; its own bodies sit in the top-level Bodies folder and every other
  // component follows the root folders, each with a caret, its own Bodies folder and its child components nested inside it.
  const folder = host.querySelector('#browser-components');
  const rootRow = host.querySelector('#browser-root');
  const rootBodies = host.querySelector('#browser-bodies');
  // The root row names the document, as Fusion's Browser root does: the project's name once it has one (saved to the store or a
  // file, or named), following renames; "(Unsaved)" before that.
  const fallbackLabel = rootRow.querySelector('strong')?.textContent || '(Unsaved)';
  const docLabel = () => (documentName ? documentName() : null) || fallbackLabel;
  const tree = folder.parentElement;
  const addButton = () => host.querySelector('#component-new');
  // Collapsed tree nodes (view state only): a component id, or 'bodies:<id>' for that component's Bodies folder.
  const collapsed = new Set();
  const menu = document.createElement('div');
  menu.id = 'component-menu'; menu.hidden = true; menu.setAttribute('role', 'menu'); document.body.append(menu);
  const dialog = document.createElement('dialog');
  dialog.id = 'component-dialog'; dialog.setAttribute('aria-label', 'Component'); container.append(dialog);
  let signature = '';
  let active = ROOT;
  let colorsOn = false;
  let busy = false;

  const state = () => editor.state;
  const assembly = () => assemblyOf(state().metadata);
  const locked = () => busy || state().pending || Boolean(state().draft);

  function act(action, { quiet = false } = {}) {
    if (locked()) { notify('Finish or cancel the current command before changing components.', true); return false; }
    try {
      const next = applyComponentAction(state().metadata, action, getBodyIds());
      return editor.setMetadata(next);
    } catch (error) { if (!quiet) notify(error.message, true); return false; }
  }
  // Create a component (under the active one) and put the current body selection into it: one Undo step.
  function createFromSelection({ parent = active } = {}) {
    if (locked()) { notify('Finish or cancel the current command before changing components.', true); return null; }
    const known = assembly();
    const useParent = known.components.some((component) => component.id === parent) ? parent : ROOT;
    try {
      const { metadata, component } = createWithBodies(state().metadata, { parent: useParent, bodies: [...getSelection()] }, getBodyIds());
      if (!editor.setMetadata(metadata)) return null;
      return component;
    } catch (error) { notify(error.message, true); return null; }
  }

  // A small modal for the two inputs menus need: a name, or a choice from a list. Resolves null on Esc / Cancel.
  function ask({ title, label, value = '', options = null }) {
    return new Promise((resolve) => {
      dialog.innerHTML = `<form method="dialog"><header><h2>${esc(title)}</h2></header><label>${esc(label)}${options
        ? `<select name="value" aria-label="${esc(label)}">${options.map(([id, text]) => `<option value="${esc(id)}" ${id === value ? 'selected' : ''}>${esc(text)}</option>`).join('')}</select>`
        : `<input name="value" type="text" aria-label="${esc(label)}" maxlength="128" value="${esc(value)}">`}</label><footer><button value="ok" class="primary">OK</button><button value="cancel" type="button" data-cancel>Cancel</button></footer></form>`;
      const form = dialog.querySelector('form');
      let result = null;
      const done = () => { dialog.removeEventListener('close', done); resolve(result); };
      dialog.addEventListener('close', done);
      form.addEventListener('submit', () => { result = form.elements.value.value; });
      // Enter confirms from a list too (a select does not submit its form by itself).
      form.addEventListener('keydown', (event) => { if (event.key === 'Enter' && event.target.tagName === 'SELECT') { event.preventDefault(); form.requestSubmit(); } });
      dialog.querySelector('[data-cancel]').addEventListener('click', () => dialog.close());
      dialog.showModal();
      form.elements.value.focus();
      form.elements.value.select?.();
    });
  }
  dialog.addEventListener('keydown', (event) => event.stopPropagation());

  async function rename(id) {
    const component = assembly().components.find((item) => item.id === id);
    const name = component && await ask({ title: 'Rename Component', label: 'Name', value: component.name });
    if (name !== null && name !== undefined) act({ type: 'rename', component: id, name });
  }
  async function reparent(id) {
    const known = assembly();
    const blocked = descendants(known, id);
    const options = known.components.filter((component) => !blocked.has(component.id)).map((component) => [component.id, component.name]);
    const parent = await ask({ title: 'Move Component Into', label: 'Parent', value: known.components.find((component) => component.id === id)?.parent ?? ROOT, options });
    if (parent) act({ type: 'reparent', component: id, parent });
  }
  const select = (id) => {
    const known = assembly();
    if (!known.components.some((component) => component.id === id)) return;
    active = id;
    selectBodies(componentRows(known, getBodyIds()).find((row) => row.id === id)?.bodies ?? [], id);
  };

  // Delete Component: a definition of instances is not deleted while they follow it (instances-ui.js asks what to do instead).
  function removeComponent(id) {
    if (locked()) { notify('Finish or cancel the current command before changing components.', true); return false; }
    if (!beforeRemove(id)) return false;
    if (active === id) active = ROOT;
    return act({ type: 'remove', component: id });
  }

  // ---- context menu ---------------------------------------------------------------------------
  function openMenu(id, anchor) {
    const known = assembly();
    const component = known.components.find((item) => item.id === id);
    if (!component) return;
    const isRoot = id === ROOT;
    const items = [
      ['select', 'Select Bodies', true],
      ['child', 'New Child Component', true],
      ['assign', 'Assign Selected Bodies', getSelection().length > 0],
      ['move', 'Move Component…', componentRows(known, getBodyIds()).find((row) => row.id === id).bodies.length > 0],
      ...(ground ? [['ground', component.grounded ? 'Unground' : 'Ground', !isRoot]] : []),
      ['color', 'Cycle Color', true],
      ['rename', 'Rename…', !isRoot],
      ['reparent', 'Move Into…', !isRoot],
      ['remove', 'Delete Component', !isRoot],
      // Linked parts (parts-ui.js): Save as Part…, and on a linked part Get Latest, Open Part, Break Link…; on the root Linked Parts…
      ...partMenu(id).map(([key, text, enabled]) => [`part:${key}`, text, enabled]),
      // Instances (instances-ui.js): Copy, Paste Instance, Paste New; on an instance Make Independent and Make Definition.
      ...instanceMenu(id).map(([key, text, enabled]) => [`instance:${key}`, text, enabled]),
    ];
    menu.replaceChildren(...items.map(([key, text, enabled]) => {
      const item = document.createElement('button');
      item.type = 'button'; item.setAttribute('role', 'menuitem'); item.dataset.action = key; item.textContent = text; item.disabled = !enabled || (locked() && key !== 'select');
      return item;
    }));
    menu.dataset.component = id;
    const rect = anchor.getBoundingClientRect();
    menu.style.left = Math.min(rect.left, window.innerWidth - 190) + 'px';
    menu.style.top = Math.min(rect.bottom + 2, window.innerHeight - 280) + 'px';
    menu.hidden = false;
    menu.dataset.invoker = anchor.id || '';
    menu._invoker = anchor;
    menu.querySelector('button:not(:disabled)')?.focus();
  }
  const closeMenu = (focus = false) => {
    if (menu.hidden) return;
    menu.hidden = true;
    if (focus && menu._invoker?.isConnected) menu._invoker.focus();
  };
  menu.addEventListener('click', async (event) => {
    const button = event.target.closest('button[data-action]');
    if (!button || button.disabled) return;
    const id = menu.dataset.component;
    closeMenu();
    if (button.dataset.action.startsWith('instance:')) {
      const item = instanceMenu(id).find(([key]) => `instance:${key}` === button.dataset.action);
      await item?.[3]?.();
      changed();
      return;
    }
    if (button.dataset.action.startsWith('part:')) {
      const item = partMenu(id).find(([key]) => `part:${key}` === button.dataset.action);
      await item?.[3]?.();
      changed();
      return;
    }
    const run = {
      select: () => select(id),
      child: () => { const previous = active; active = id; const made = createFromSelection({ parent: id }); if (!made) active = previous; },
      assign: () => act({ type: 'assign', component: id, bodies: [...getSelection()] }),
      move: () => { select(id); moveBodies(); },
      color: () => act({ type: 'cycleColor', component: id }),
      ground: () => ground?.(id, !assembly().components.find((item) => item.id === id)?.grounded),
      rename: () => rename(id),
      reparent: () => reparent(id),
      remove: () => removeComponent(id),
    }[button.dataset.action];
    await run?.();
    changed();
  });
  menu.addEventListener('keydown', (event) => {
    const items = [...menu.querySelectorAll('button:not(:disabled)')];
    const at = items.indexOf(document.activeElement);
    if (event.key === 'Escape') closeMenu(true);
    else if (event.key === 'ArrowDown') items[(at + 1) % items.length]?.focus();
    else if (event.key === 'ArrowUp') items[(at - 1 + items.length) % items.length]?.focus();
    else if (event.key === 'Home') items[0]?.focus();
    else if (event.key === 'End') items.at(-1)?.focus();
    else if (event.key === 'Tab') { closeMenu(); return; }
    else return;
    event.preventDefault(); event.stopPropagation();
  });
  document.addEventListener('pointerdown', (event) => { if (!menu.hidden && !menu.contains(event.target)) closeMenu(); });

  // ---- Browser rows ---------------------------------------------------------------------------
  const pathOf = (known, id) => { const byId = new Map(known.components.map((c) => [c.id, c])); const path = []; let c = byId.get(byId.get(id)?.parent); while (c) { path.push(c.id); c = byId.get(c.parent); } return path; };
  const twist = (key, label) => `<button type="button" class="tree-twist" data-twist="${esc(key)}" aria-expanded="${!collapsed.has(key)}" aria-label="Expand or collapse ${esc(label)}">${collapsed.has(key) ? '▸' : '▾'}</button>`;
  // A linked part's chain mark ({ mark, state, text } from parts-ui.js): distinct from the library's `lib` badge; a warning variant when
  // a newer save exists, the words in its tooltip.
  // An instance's or a definition's mark (instances-ui.js): the words in its tooltip.
  const instanceMarkOf = (row) => {
    const mark = instanceOf(row);
    return mark ? `<span class="component-instance" data-kind="${esc(mark.kind)}" title="${esc(mark.text)}" aria-label="${esc(mark.text)}">${mark.kind === 'instance' ? '⧉' : `⧉${mark.count}`}</span>` : '';
  };
  const partMark = (row) => {
    const part = partOf(row);
    return part ? `<span class="component-part" data-state="${esc(part.state)}" title="${esc(part.text)}" aria-label="${esc(part.text)}"><svg class="icon" aria-hidden="true"><use href="#i-part-link" /></svg>${esc(part.mark)}</span>` : '';
  };
  function render({ unavailable = false } = {}) {
    const known = assembly();
    const bodyIds = getBodyIds();
    const rows = componentRows(known, bodyIds);
    if (!rows.some((row) => row.id === active)) active = ROOT;
    const selected = new Set(getSelection());
    const disabled = unavailable || locked();
    const hiddenBodies = new Set(known.hiddenBodies ?? []);
    // Components made from the local library show where they came from, and say so when that source has since been deleted.
    const links = new Map(rows.map((row) => [row.id, row.directBodies.map(linkOf).filter(Boolean)[0] ?? null]));
    const linkState = (row) => { const link = links.get(row.id); return link ? [link.id, link.version, linkStatus(link)] : null; };
    const groundedOf = (row) => Boolean(known.components.find((component) => component.id === row.id)?.grounded);
    const next = JSON.stringify([rows.map((row) => [row.id, row.name, row.depth, row.hidden, row.effectiveHidden, row.swatch, row.directBodies, row.bodies.length, row.shown, linkState(row), groundedOf(row)]),
      rows.map((row) => row.bodies.length > 0 && row.bodies.every((body) => selected.has(body))), active, disabled, docLabel(), rows.map((row) => partOf(row)), rows.map((row) => instanceOf(row)), selected.size > 0, [...collapsed].sort(), [...hiddenBodies].sort()]);
    if (next !== signature) {
      signature = next;
      tree.querySelectorAll('.component-row:not(#browser-root), .component-bodies').forEach((row) => row.remove());
      const rootTwist = rootBodies.querySelector('.tree-twist');
      if (rootTwist) { rootTwist.textContent = collapsed.has('bodies:' + ROOT) ? '▸' : '▾'; rootTwist.setAttribute('aria-expanded', String(!collapsed.has('bodies:' + ROOT))); }
      let after = folder;
      for (const row of rows) {
        const isRoot = row.id === ROOT;
        const item = isRoot ? rootRow : document.createElement('li');
        item.className = 'tree-row component-row';
        item.style.paddingLeft = treeIndent(row.depth);
        item.dataset.component = row.id;
        item.dataset.active = String(row.id === active);
        item.dataset.hidden = String(row.effectiveHidden);
        item.dataset.grounded = String(groundedOf(row));
        item.setAttribute('role', 'treeitem'); item.setAttribute('aria-level', String(row.depth + 1));
        const label = isRoot ? docLabel() : row.name;
        if (!isRoot) {
          item.draggable = !disabled;
          item.setAttribute('aria-expanded', String(!collapsed.has(row.id)));
          // Inside a collapsed parent the row stays in the DOM (so drops and tests can still find it) but is not shown.
          item.hidden = pathOf(known, row.id).some((id) => id !== ROOT && collapsed.has(id));
        }
        item.innerHTML = (isRoot ? '<span class="tree-twist tree-twist-none" aria-hidden="true"></span>' : twist(row.id, row.name))
          + `<button type="button" class="eye-button" data-act="visibility" aria-pressed="${!row.hidden}" aria-label="${esc(row.name)} visibility" title="Show or hide ${esc(label)}"${disabled ? ' disabled' : ''}><svg class="icon" aria-hidden="true"><use href="#i-eye" /></svg></button>`
          + (isRoot ? '' : '<svg class="icon component-icon" aria-hidden="true"><use href="#i-new-component" /></svg>')
          + (isRoot ? '' : `<button type="button" class="component-swatch" data-act="color" style="background:${row.swatch}" aria-label="Cycle ${esc(row.name)} color" title="Cycle color (${row.swatch})"${disabled ? ' disabled' : ''}></button>`)
          + `<button type="button" class="component-name${isRoot ? ' component-root-name' : ''}" data-act="select" aria-pressed="${row.bodies.length > 0 && row.bodies.every((body) => selected.has(body))}" title="Select ${esc(label)} and its ${row.bodies.length} ${row.bodies.length === 1 ? 'body' : 'bodies'}">${esc(label)}</button>`
          + `<span class="component-count" aria-hidden="true">${row.shown === row.bodies.length ? row.bodies.length : row.shown + '/' + row.bodies.length}</span>`
          + (links.get(row.id) ? `<span class="component-link" data-missing="${linkState(row)[2] === 'missing'}" title="${linkState(row)[2] === 'missing' ? 'Missing source: the library entry was deleted. This component keeps its geometry.' : `Local library · version ${links.get(row.id).version}`}">${linkState(row)[2] === 'missing' ? 'lib ⚠' : 'lib'}</span>` : '')
          + (isRoot ? '' : partMark(row))
          + (isRoot ? '' : instanceMarkOf(row))
          + (groundedOf(row) ? '<span class="component-ground" title="Grounded: joints and dragging never move this component" aria-label="grounded">📌</span>' : '')
          + (isRoot ? `<button type="button" id="component-new" class="folder-action" data-act="new" aria-label="Create Component" title="Create Component"${disabled ? ' disabled' : ''}>+</button>` : '')
          + `<button type="button" class="component-more" data-act="menu" aria-haspopup="menu" aria-label="${esc(row.name)} actions" title="Component actions">⋯</button>`;
        if (isRoot) continue;
        after.after(item);
        after = item;
        // The component's own Bodies folder (only when it owns bodies, like Fusion); its body rows are placed after it by placeBodies.
        if (row.directBodies.length) {
          const bodiesFolder = document.createElement('li');
          bodiesFolder.className = 'tree-row component-bodies bodies-folder';
          bodiesFolder.dataset.component = row.id;
          bodiesFolder.dataset.depth = String(row.depth + 1);
          bodiesFolder.style.paddingLeft = treeIndent(row.depth + 1);
          bodiesFolder.hidden = item.hidden || collapsed.has(row.id);
          const anyShown = row.directBodies.some((body) => !hiddenBodies.has(body));
          bodiesFolder.innerHTML = twist('bodies:' + row.id, row.name + ' Bodies')
            + `<button type="button" class="eye-button" data-act="bodies-visibility" aria-pressed="${anyShown}" aria-label="${esc(row.name)} Bodies visibility" title="Show or hide the bodies of ${esc(row.name)}"${disabled ? ' disabled' : ''}><svg class="icon" aria-hidden="true"><use href="#i-eye" /></svg></button>`
            + '<span class="tree-name">Bodies</span>';
          after.after(bodiesFolder);
          after = bodiesFolder;
        }
      }
    }
    const add = addButton();
    if (add) {
      add.disabled = disabled;
      add.title = selected.size ? `New Component from ${selected.size} selected ${selected.size === 1 ? 'body' : 'bodies'}` : 'New empty Component';
    }
  }
  // Where a component's body rows go: after its Bodies folder (Root: the top-level Bodies folder), at which indent, and whether a
  // collapsed folder or ancestor hides them. A body whose owner has no row (a preview body) falls back to Root.
  function bodyPlace(component) {
    const own = component && component !== ROOT && tree.querySelector(`.component-bodies[data-component="${CSS.escape(component)}"]`);
    if (!own) return { anchor: rootBodies, depth: 2, shown: !collapsed.has('bodies:' + ROOT), component: ROOT };
    return { anchor: own, depth: Number(own.dataset.depth) + 1, shown: !own.hidden && !collapsed.has('bodies:' + component), component };
  }
  function toggle(key, open = collapsed.has(key)) {
    if (open) collapsed.delete(key); else collapsed.add(key);
    signature = '';
    changed();
  }
  // A drop expands its target so the moved rows are visible where they landed.
  function reveal(component) {
    const known = assembly();
    for (const id of [component, ...pathOf(known, component)]) collapsed.delete(id);
    collapsed.delete('bodies:' + component);
    signature = '';
  }
  tree.addEventListener('click', (event) => {
    const caret = event.target.closest('button[data-twist]');
    if (caret) { event.stopPropagation(); toggle(caret.dataset.twist); return; }
    const button = event.target.closest('.component-row button[data-act], .component-bodies button[data-act]');
    if (!button || button.disabled) return;
    const id = button.closest('[data-component]').dataset.component;
    const row = componentRows(assembly(), getBodyIds()).find((item) => item.id === id);
    if (button.dataset.act === 'visibility') act({ type: 'visibility', component: id, hidden: !row.hidden });
    else if (button.dataset.act === 'bodies-visibility') {
      // A component's Bodies folder eye: hide its own bodies, or show them all again once every one is hidden.
      const hidden = new Set(assembly().hiddenBodies ?? []);
      if (row.directBodies.length) act({ type: 'bodyVisibility', bodies: row.directBodies, hidden: row.directBodies.some((body) => !hidden.has(body)) });
    }
    else if (button.dataset.act === 'color') act({ type: 'cycleColor', component: id });
    else if (button.dataset.act === 'select') { select(id); changed(); }
    else if (button.dataset.act === 'menu') openMenu(id, button);
    else if (button.dataset.act === 'new') { if (createFromSelection()) changed(); }
  });
  tree.addEventListener('contextmenu', (event) => {
    const row = event.target.closest('.component-row');
    if (!row) return;
    event.preventDefault();
    openMenu(row.dataset.component, row.querySelector('.component-more'));
  });
  tree.addEventListener('keydown', (event) => {
    const row = event.target.closest?.('.component-row');
    if (!row) return;
    const id = row.dataset.component;
    if (event.key === 'F2' && id !== ROOT) { event.preventDefault(); void rename(id); }
    if (event.key === 'Delete' && id !== ROOT && !locked()) { event.preventDefault(); removeComponent(id); }
    // Arrow keys open and close a component, like a tree.
    if ((event.key === 'ArrowRight' || event.key === 'ArrowLeft') && id !== ROOT && (event.key === 'ArrowRight') === collapsed.has(id)) { event.preventDefault(); toggle(id); }
  });

  // ---- drag bodies (and components) in the tree -----------------------------------------------
  // Dropping body rows on a component row, its Bodies folder or one of its bodies moves them into that component (the document row
  // and the top-level Bodies folder are Root, which takes them back out): one Undo step, like Assign Selected Bodies. Dropping a
  // component row on another component nests it there, like Move Into.
  const TARGETS = '.component-row, .component-bodies, #browser-bodies, .body-row';
  const dragKind = (event) => { const types = [...(event.dataTransfer?.types ?? [])]; return types.includes(BODIES_MIME) ? 'bodies' : types.includes(COMPONENT_MIME) ? 'component' : null; };
  let draggedComponent = null;
  const clearDrop = () => tree.querySelectorAll('[data-drop]').forEach((row) => delete row.dataset.drop);
  const canNest = (moving, target) => {
    const known = assembly();
    const component = known.components.find((item) => item.id === moving);
    return Boolean(component) && moving !== ROOT && component.parent !== target && !descendants(known, moving).has(target);
  };
  tree.addEventListener('dragstart', (event) => {
    const row = event.target.closest?.('.component-row');
    if (!row || row.dataset.component === ROOT || event.target.closest('button[data-twist]')) return;
    if (locked()) { event.preventDefault(); return; }
    draggedComponent = row.dataset.component;
    event.dataTransfer.setData(COMPONENT_MIME, draggedComponent);
    event.dataTransfer.setData('text/plain', row.querySelector('.component-name')?.textContent ?? draggedComponent);
    event.dataTransfer.effectAllowed = 'move';
    row.dataset.dragging = 'true';
  });
  tree.addEventListener('dragend', () => { draggedComponent = null; tree.querySelectorAll('[data-dragging]').forEach((row) => delete row.dataset.dragging); clearDrop(); });
  tree.addEventListener('dragover', (event) => {
    const kind = dragKind(event);
    const row = kind && event.target.closest?.(TARGETS);
    if (!row) return;
    // A component goes onto component rows only (dropping it on a body or Bodies folder means that body's component).
    const target = row.dataset.component ?? ROOT;
    const ok = !locked() && (kind === 'bodies' || (draggedComponent !== null && canNest(draggedComponent, target)));
    event.preventDefault();
    event.dataTransfer.dropEffect = ok ? 'move' : 'none';
    // Highlight the component the drop lands in, not the body or folder under the pointer.
    const shown = target === ROOT ? rootRow : tree.querySelector(`.component-row[data-component="${CSS.escape(target)}"]`) ?? row;
    if (shown.dataset.drop !== String(ok)) { clearDrop(); shown.dataset.drop = String(ok); }
  });
  tree.addEventListener('dragleave', (event) => {
    if (!event.relatedTarget || !tree.contains(event.relatedTarget)) clearDrop();
  });
  tree.addEventListener('drop', (event) => {
    const kind = dragKind(event);
    const row = kind && event.target.closest?.(TARGETS);
    clearDrop();
    if (!row) return;
    event.preventDefault();
    const id = row.dataset.component ?? ROOT;
    const known = assembly();
    const name = id === ROOT ? 'the root component' : known.components.find((component) => component.id === id)?.name ?? 'the component';
    if (kind === 'component') {
      const moving = event.dataTransfer.getData(COMPONENT_MIME);
      if (!canNest(moving, id)) return;
      if (act({ type: 'reparent', component: moving, parent: id })) { reveal(moving); notify(`Moved ${known.components.find((c) => c.id === moving)?.name ?? 'the component'} into ${name}.`); }
      changed();
      return;
    }
    let ids;
    try { ids = JSON.parse(event.dataTransfer.getData(BODIES_MIME)); } catch { return; }
    const bodies = Array.isArray(ids) ? [...new Set(ids)].filter((body) => getBodyIds().includes(body) && ownerOf(known, body).id !== id) : [];
    if (!bodies.length) return;
    if (act({ type: 'assign', component: id, bodies })) {
      reveal(id);
      notify(`Moved ${bodies.length === 1 ? '1 body' : bodies.length + ' bodies'} into ${name}.`);
    }
    changed();
  });
  document.addEventListener('dragend', clearDrop);

  return {
    render, select, createFromSelection, closeMenu, rename, act, bodyPlace, toggle, removeComponent,
    isCollapsed: (key) => collapsed.has(key),
    // What this tree shows of one document (document tabs keep it while their tab is not shown): its collapsed nodes and the active
    // component.
    viewState: () => ({ collapsed: [...collapsed], active }),
    restoreViewState(view) {
      collapsed.clear();
      for (const key of view?.collapsed ?? []) collapsed.add(key);
      active = view?.active && assembly().components.some((component) => component.id === view.active) ? view.active : ROOT;
      signature = '';
    },
    get active() { return active; },
    get colors() { return colorsOn; },
    setColors(on) { colorsOn = Boolean(on); signature = ''; },
    toggleColors() { colorsOn = !colorsOn; return colorsOn; },
    get menuOpen() { return !menu.hidden || dialog.open; },
    defaultName: () => defaultComponentName(assembly()),
  };
}
