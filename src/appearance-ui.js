// Modify > Appearance (A): the appearance dialog. Library and custom appearances are applied to bodies, components or single faces
// by dragging a swatch onto the model, by clicking a swatch to arm it and then clicking bodies / faces (or Browser rows), or, with
// bodies, faces or components already selected, by clicking a swatch. "In This Design" lists what the design uses, with Replace
// (every use, by the next swatch clicked) and Remove. Each change is one metadata transaction (one Undo step); no timeline step.
// The dialog does not block idle selection (as in Fusion); it does keep other commands from starting while it is open.
import {
  APPEARANCE_CATEGORIES, addCustomAppearance, appearanceOf, appearancesInDesign, assignAppearance, editCustomAppearance, findAppearance,
  libraryAppearances, removeAppearance, replaceAppearance, withAppearance,
} from './appearance.js';

export const APPEARANCE_MIME = 'application/x-idea-foundry-appearance';
const swatchStyle = (appearance) => {
  const sheen = appearance.metalness > 0.5 ? 'linear-gradient(135deg, #ffffff55, transparent 45%, #00000040)' : appearance.roughness < 0.3 ? 'radial-gradient(circle at 30% 30%, #ffffff66, transparent 40%)' : 'none';
  return `background: ${sheen}, ${appearance.color}; opacity: ${Math.max(0.35, appearance.opacity)}`;
};
const faceTarget = (face) => (face && Number.isInteger(face.index) && face.center ? { kind: 'face', body: face.body, index: face.index, center: [...face.center], n: face.faceCount ?? face.index + 1 } : null);

export function createAppearanceUI({ editor, viewport, container, changed, canStart, getSelection = () => ({ bodies: [], faces: [], components: [] }), clearSelection = () => {}, ownerOf = () => null }) {
  const $ = (id) => document.getElementById(id);
  const el = {
    panel: $('appearance-panel'), design: $('appearance-design'), library: $('appearance-library'), category: $('appearance-category'), search: $('appearance-search'),
    note: $('appearance-note'), close: $('appearance-close'), custom: $('appearance-custom'), name: $('appearance-custom-name'), color: $('appearance-custom-color'),
    roughness: $('appearance-custom-roughness'), metalness: $('appearance-custom-metalness'), opacity: $('appearance-custom-opacity'),
    add: $('appearance-custom-add'), save: $('appearance-custom-save'), apply: [...document.querySelectorAll('#appearance-panel [data-apply]')],
  };
  let open = false;
  let applyTo = 'bodies';
  let armed = null;
  let replacing = null;
  let editing = null;
  let note = '';
  let signature = '';
  const state = () => editor.state;
  const data = () => appearanceOf(state().metadata);
  // One Undo step: the appearance data replaced in the metadata.
  function commit(next, message) {
    let metadata;
    try { metadata = withAppearance(state().metadata, next); } catch (error) { note = error.message; changed(); return false; }
    if (!editor.setMetadata(metadata)) {
      // One place for the refusal (docs/MESSAGES.md): the note while the panel is open, with the editor's copy dropped so closing
      // the panel does not bring it back as a canvas notice; with the panel closed, the editor's copy (the canvas notice) says it.
      if (!open) return false;
      const why = state().error;
      editor.dismissError?.();
      note = why || 'Finish the current command first.';
      changed();
      return false;
    }
    note = message;
    changed();
    return true;
  }
  const apply = (targets, id) => {
    if (!targets.length) return false;
    let next = data();
    try { for (const target of targets) next = assignAppearance(next, target, id); } catch (error) { note = error.message; changed(); return false; }
    const appearance = findAppearance(next, id);
    return commit(next, `${appearance.name} applied to ${targets.length === 1 ? describe(targets[0]) : `${targets.length} ${targets[0].kind === 'face' ? 'faces' : 'objects'}`}.`);
  };
  const describe = (target) => (target.kind === 'face' ? 'a face' : target.kind === 'component' ? 'a component' : 'a body');

  function openDialog() {
    if (open) return true;
    if (!canStart()) return false;
    open = true; armed = null; replacing = null; editing = null; note = ''; signature = '';
    changed();
    return true;
  }
  function close() {
    if (!open) return false;
    open = false; armed = null; replacing = null; editing = null; note = '';
    changed();
    return true;
  }
  // A swatch was clicked: replace (when Replace is armed), apply to the current selection, or arm it for clicks on the model.
  function choose(id) {
    if (replacing) {
      const from = replacing;
      replacing = null;
      if (from === id) { changed(); return; }
      commit(replaceAppearance(data(), from, id), `Replaced ${findAppearance(data(), from)?.name ?? 'the appearance'} everywhere in the design.`);
      return;
    }
    const selection = getSelection();
    const targets = applyTo === 'faces'
      ? selection.faces.map(faceTarget).filter(Boolean)
      : [...selection.components.map((component) => ({ kind: 'component', id: component })), ...selection.bodies.filter((body) => !selection.components.some((component) => ownerOf(body) === component)).map((body) => ({ kind: 'body', id: body }))];
    if (targets.length) { if (apply(targets, id)) clearSelection(); armed = null; changed(); return; }
    armed = armed === id ? null : id;
    note = armed ? `${findAppearance(data(), id)?.name}: click ${applyTo === 'faces' ? 'faces' : 'bodies'} to apply it, or drag it onto the model.` : '';
    changed();
  }
  function targetAt(clientX, clientY) {
    if (applyTo === 'faces') return faceTarget(viewport.pickFace(clientX, clientY));
    const body = viewport.pickBody(clientX, clientY);
    return body ? { kind: 'body', id: body } : null;
  }
  function pickAt(event) {
    if (!open || !armed) return false;
    const target = targetAt(event.clientX, event.clientY);
    if (!target) { note = `Nothing under the pointer: click a ${applyTo === 'faces' ? 'face' : 'body'}.`; changed(); return true; }
    apply([target], armed);
    return true;
  }
  const pickBodyRow = (id) => { if (!open || !armed) return false; apply([{ kind: 'body', id }], armed); return true; };
  const pickComponent = (id) => { if (!open || !armed) return false; apply([{ kind: 'component', id }], armed); return true; };

  // ---- Rendering --------------------------------------------------------------------------------------------
  function swatchButton(appearance, extra = {}) {
    const button = document.createElement('button');
    button.type = 'button';
    button.dataset.appearance = appearance.id;
    button.title = appearance.name;
    button.setAttribute('aria-label', appearance.name);
    button.setAttribute('role', 'option');
    button.draggable = true;
    button.style.cssText = swatchStyle(appearance);
    Object.assign(button.dataset, extra);
    return button;
  }
  function render(current, { unavailable = false } = {}) {
    el.panel.hidden = !open;
    if (!open) return;
    const appearance = data();
    const used = appearancesInDesign(appearance);
    const query = el.search.value.trim().toLowerCase();
    const category = el.category.value || 'Plastic';
    const key = JSON.stringify([used.map((item) => [item.appearance.id, item.appearance.name, item.appearance.color, item.uses]), category, query, armed, replacing, applyTo, editing, appearance.custom]);
    el.apply.forEach((button) => button.setAttribute('aria-pressed', String(button.dataset.apply === applyTo)));
    el.note.hidden = !note;
    el.note.textContent = note;
    el.add.hidden = Boolean(editing);
    el.save.hidden = !editing;
    el.panel.toggleAttribute('data-busy', current.pending || unavailable);
    if (key === signature) return;
    signature = key;
    el.design.replaceChildren(...used.map(({ appearance: item, uses }) => {
      const row = document.createElement('li');
      row.dataset.appearance = item.id;
      row.dataset.armed = String(armed === item.id || replacing === item.id);
      const chip = swatchButton(item, { role: 'design' });
      chip.className = 'swatch-chip';
      const name = document.createElement('span');
      name.className = 'swatch-name';
      name.textContent = `${item.name}${uses ? ` (${uses})` : ''}`;
      const replace = document.createElement('button');
      replace.type = 'button'; replace.textContent = '⇄'; replace.dataset.replace = item.id;
      replace.title = `Replace ${item.name} everywhere: click this, then the new appearance`; replace.setAttribute('aria-label', `Replace ${item.name}`);
      const remove = document.createElement('button');
      remove.type = 'button'; remove.textContent = '×'; remove.dataset.remove = item.id;
      remove.title = `Remove ${item.name} from the design`; remove.setAttribute('aria-label', `Remove ${item.name}`);
      row.append(chip, name, replace, remove);
      if (item.category === 'Custom') {
        const edit = document.createElement('button');
        edit.type = 'button'; edit.textContent = '✎'; edit.dataset.edit = item.id; edit.title = `Edit ${item.name}`; edit.setAttribute('aria-label', `Edit ${item.name}`);
        row.append(edit);
      }
      return row;
    }));
    const items = libraryAppearances(category).filter((item) => !query || item.name.toLowerCase().includes(query));
    el.library.replaceChildren(...items.map((item) => { const button = swatchButton(item); button.dataset.armed = String(armed === item.id); return button; }));
  }

  function customInput() {
    return { name: el.name.value, color: el.color.value, roughness: Number(el.roughness.value), metalness: Number(el.metalness.value), opacity: Number(el.opacity.value) };
  }
  function attachListeners() {
    el.category.replaceChildren(...APPEARANCE_CATEGORIES.map((name) => { const option = document.createElement('option'); option.value = name; option.textContent = name; return option; }));
    el.category.addEventListener('change', () => changed());
    el.search.addEventListener('input', () => changed());
    el.apply.forEach((button) => button.addEventListener('click', () => { applyTo = button.dataset.apply; changed(); }));
    el.close.addEventListener('click', () => close());
    const onSwatch = (event) => {
      const button = event.target instanceof Element ? event.target.closest('[data-appearance]') : null;
      if (!button || !open) return;
      if (event.target.closest('[data-replace]')) { replacing = button.closest('[data-appearance]').dataset.appearance; armed = null; note = 'Click the appearance that replaces it.'; changed(); return; }
      if (event.target.closest('[data-remove]')) { const id = event.target.closest('[data-remove]').dataset.remove; commit(removeAppearance(data(), id), `Removed ${findAppearance(data(), id)?.name ?? 'the appearance'} from the design.`); return; }
      if (event.target.closest('[data-edit]')) {
        const item = findAppearance(data(), event.target.closest('[data-edit]').dataset.edit);
        if (!item) return;
        editing = item.id;
        Object.assign(el.name, { value: item.name }); el.color.value = item.color; el.roughness.value = item.roughness; el.metalness.value = item.metalness; el.opacity.value = item.opacity;
        el.custom.open = true;
        changed();
        return;
      }
      choose(button.dataset.appearance);
    };
    el.library.addEventListener('click', onSwatch);
    el.design.addEventListener('click', onSwatch);
    for (const host of [el.library, el.design]) {
      host.addEventListener('dragstart', (event) => {
        const button = event.target instanceof Element ? event.target.closest('[data-appearance]') : null;
        if (!button) return;
        event.dataTransfer.setData(APPEARANCE_MIME, button.dataset.appearance);
        event.dataTransfer.setData('text/plain', button.title);
        event.dataTransfer.effectAllowed = 'copy';
      });
    }
    el.add.addEventListener('click', () => {
      try {
        const { data: next, appearance } = addCustomAppearance(data(), customInput());
        if (commit(next, `${appearance.name} added to the design.`)) armed = appearance.id;
        changed();
      } catch (error) { note = error.message; changed(); }
    });
    el.save.addEventListener('click', () => {
      try { if (commit(editCustomAppearance(data(), editing, customInput()), 'Custom appearance updated.')) editing = null; changed(); } catch (error) { note = error.message; changed(); }
    });
    // Drag an appearance onto the model: it goes to the body or face (Apply To) under the drop point.
    container.addEventListener('dragover', (event) => {
      if (!open || ![...(event.dataTransfer?.types ?? [])].includes(APPEARANCE_MIME)) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = 'copy';
    });
    container.addEventListener('drop', (event) => {
      if (!open) return;
      const id = event.dataTransfer?.getData(APPEARANCE_MIME);
      if (!id) return;
      event.preventDefault();
      const target = targetAt(event.clientX, event.clientY);
      if (!target) { note = `Drop the appearance on a ${applyTo === 'faces' ? 'face' : 'body'}.`; changed(); return; }
      apply([target], id);
    });
  }
  return {
    get active() { return open; },
    // The note line, which also says a refused change in the editor's words (render.js routes messages by it: docs/MESSAGES.md).
    panelMessage() { return open ? note : ''; },
    get armed() { return open ? armed : null; },
    get applyTo() { return applyTo; },
    open: openDialog, close, pickAt, pickBodyRow, pickComponent, render, attachListeners, choose,
    key(event) { if (open && event.key === 'Escape') { if (armed || replacing) { armed = null; replacing = null; note = ''; changed(); } else close(); event.preventDefault(); return true; } return false; },
    dataset: () => (open ? { armed, applyTo, replacing } : null),
  };
}
