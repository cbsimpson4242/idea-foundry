// Modify > Physical Material and Manage Materials: assign library or custom materials to bodies and components (drag a material
// onto a body, click it to arm it and then click bodies or Browser rows, or select first and click it), list what the design uses
// with Remove, and create or edit custom materials stored in the project. Each change is one metadata transaction (one Undo step).
// The readout shows the exact mass of the selected (or last assigned) bodies from their OCCT volume and the one density
// resolver (materials.js bodyDensity).
import { appearanceOf, findAppearance, libraryAppearances } from './appearance.js';
import { MATERIAL_CATEGORIES, addCustomMaterial, assignMaterial, editCustomMaterial, findMaterial, formatMass, libraryMaterials, massGrams, materialsOf, removeCustomMaterial, withMaterials } from './materials.js';

export const MATERIAL_MIME = 'application/x-idea-foundry-material';

export function createMaterialUI({ editor, viewport, container, changed, canStart, getSelection = () => ({ bodies: [], components: [] }), clearSelection = () => {},
  ownerOf = () => null, densityOf = () => ({ density: null }), volumeOf = () => null, bodyName = (id) => id }) {
  const $ = (id) => document.getElementById(id);
  const el = {
    panel: $('material-panel'), title: $('material-title'), design: $('material-design'), library: $('material-library'), note: $('material-note'), readout: $('material-readout'),
    close: $('material-close'), custom: $('material-custom'), name: $('material-custom-name'), density: $('material-custom-density'), appearance: $('material-custom-appearance'),
    add: $('material-custom-add'), save: $('material-custom-save'),
  };
  let open = false;
  let manage = false;
  let armed = null;
  let editing = null;
  let note = '';
  let shown = [];
  let signature = '';
  const state = () => editor.state;
  const data = () => materialsOf(state().metadata);
  function commit(next, message) {
    let metadata;
    try { metadata = withMaterials(state().metadata, next); } catch (error) { note = error.message; changed(); return false; }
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
  function assign(targets, id) {
    if (!targets.length) return false;
    let next = data();
    try { for (const target of targets) next = assignMaterial(next, target, id); } catch (error) { note = error.message; changed(); return false; }
    const material = id ? findMaterial(next, id) : null;
    shown = targets.flatMap((target) => (target.kind === 'body' ? [target.id] : target.bodies ?? []));
    return commit(next, `${material ? material.name : 'No material'} assigned to ${targets.length === 1 ? (targets[0].kind === 'component' ? 'a component' : bodyName(targets[0].id)) : `${targets.length} objects`}.`);
  }
  function openDialog({ manage: managing = false } = {}) {
    if (open) { manage = managing; el.custom.open = managing || el.custom.open; changed(); return true; }
    if (!canStart()) return false;
    open = true; manage = managing; armed = null; editing = null; note = ''; signature = ''; shown = [];
    el.custom.open = managing;
    changed();
    return true;
  }
  function close() { if (!open) return false; open = false; armed = null; editing = null; note = ''; changed(); return true; }
  function choose(id) {
    const selection = getSelection();
    const targets = [...selection.components.map((component) => ({ kind: 'component', id: component, bodies: selection.bodies.filter((body) => ownerOf(body) === component) })),
      ...selection.bodies.filter((body) => !selection.components.includes(ownerOf(body))).map((body) => ({ kind: 'body', id: body }))];
    if (targets.length) { if (assign(targets, id)) clearSelection(); armed = null; changed(); return; }
    armed = armed === id ? null : id;
    note = armed ? `${findMaterial(data(), id)?.name}: click bodies (or Browser rows) to assign it, or drag it onto a body.` : '';
    changed();
  }
  function pickAt(event) {
    if (!open || !armed) return false;
    const body = viewport.pickBody(event.clientX, event.clientY);
    if (!body) { note = 'Nothing under the pointer: click a body.'; changed(); return true; }
    assign([{ kind: 'body', id: body }], armed);
    return true;
  }
  const pickBodyRow = (id) => { if (!open || !armed) return false; assign([{ kind: 'body', id }], armed); return true; };
  const pickComponent = (id, bodies = []) => { if (!open || !armed) return false; assign([{ kind: 'component', id, bodies }], armed); return true; };

  // Uses of each material in the design.
  function inDesign(materials) {
    const counts = new Map();
    for (const id of [...Object.values(materials.bodies), ...Object.values(materials.components)]) counts.set(id, (counts.get(id) ?? 0) + 1);
    for (const item of materials.custom) if (!counts.has(item.id)) counts.set(item.id, 0);
    return [...counts].map(([id, uses]) => ({ material: findMaterial(materials, id), uses })).filter((item) => item.material);
  }
  function readout() {
    const bodies = getSelection().bodies.length ? getSelection().bodies : shown;
    const live = bodies.filter((id) => (state().mesh?.bodies ?? []).some((body) => body.id === id));
    if (!live.length) return '';
    let total = 0;
    const parts = [];
    for (const id of live) {
      const density = densityOf(id);
      const volume = volumeOf(id);
      if (!Number.isFinite(density.density) || !Number.isFinite(volume)) return `${bodyName(id)}: ${density.problem ?? 'no exact volume'}`;
      total += massGrams(volume, density.density);
      parts.push(`${bodyName(id)} ${density.material?.name ?? ''} ${density.density} g/cm³`);
    }
    return `Mass ${formatMass(total)} · ${parts.join(' · ')}`;
  }
  function row(material, uses) {
    const item = document.createElement('li');
    item.dataset.material = material.id;
    item.dataset.armed = String(armed === material.id);
    const chip = document.createElement('span');
    chip.className = 'swatch-chip';
    chip.style.background = findAppearance(appearanceOf(state().metadata), material.appearance)?.color ?? '#888';
    const name = document.createElement('span');
    name.className = 'swatch-name';
    name.textContent = `${material.name}${uses ? ` (${uses})` : ''} · ${material.density} g/cm³`;
    const remove = document.createElement('button');
    remove.type = 'button'; remove.textContent = '×'; remove.dataset.remove = material.id; remove.title = `Unassign ${material.name}${material.category === 'Custom' ? ' and delete it' : ''}`; remove.setAttribute('aria-label', `Remove ${material.name}`);
    item.append(chip, name, remove);
    if (material.category === 'Custom') {
      const edit = document.createElement('button');
      edit.type = 'button'; edit.textContent = '✎'; edit.dataset.edit = material.id; edit.title = `Edit ${material.name}`; edit.setAttribute('aria-label', `Edit ${material.name}`);
      item.append(edit);
    }
    item.draggable = true;
    return item;
  }
  function render(current, { unavailable = false } = {}) {
    el.panel.hidden = !open;
    if (!open) return;
    el.title.textContent = manage ? 'MANAGE MATERIALS' : 'PHYSICAL MATERIAL';
    const materials = data();
    el.note.hidden = !note;
    el.note.textContent = note;
    const text = readout();
    el.readout.hidden = !text;
    el.readout.textContent = text;
    el.add.hidden = Boolean(editing);
    el.save.hidden = !editing;
    el.panel.toggleAttribute('data-busy', current.pending || unavailable);
    const key = JSON.stringify([inDesign(materials).map((item) => [item.material.id, item.material.name, item.material.density, item.uses]), armed, editing, appearanceOf(current.metadata).custom.map((item) => item.id)]);
    if (key === signature) return;
    signature = key;
    el.design.replaceChildren(...inDesign(materials).map(({ material, uses }) => row(material, uses)));
    el.library.replaceChildren(...MATERIAL_CATEGORIES.flatMap((category) => libraryMaterials().filter((item) => item.category === category).map((material) => {
      const button = document.createElement('button');
      button.type = 'button'; button.dataset.material = material.id; button.dataset.armed = String(armed === material.id); button.draggable = true;
      button.setAttribute('role', 'option'); button.setAttribute('aria-label', material.name); button.title = `${material.name} · ${material.density} g/cm³`;
      const chip = document.createElement('span'); chip.className = 'swatch-chip'; chip.style.background = findAppearance(null, material.appearance)?.color ?? '#888';
      const name = document.createElement('span'); name.textContent = material.name;
      const density = document.createElement('span'); density.className = 'density'; density.textContent = `${material.density} g/cm³`;
      button.append(chip, name, density);
      return button;
    })));
    const customs = appearanceOf(current.metadata).custom;
    const options = [...libraryAppearances(), ...customs];
    const selected = el.appearance.value;
    el.appearance.replaceChildren(...options.map((item) => { const option = document.createElement('option'); option.value = item.id; option.textContent = item.name; return option; }));
    el.appearance.value = options.some((item) => item.id === selected) ? selected : 'plastic-matte-grey';
  }
  function customInput() { return { name: el.name.value, density: Number(el.density.value), appearance: el.appearance.value }; }
  function attachListeners() {
    el.close.addEventListener('click', () => close());
    const onClick = (event) => {
      const target = event.target instanceof Element ? event.target : null;
      const item = target?.closest('[data-material]');
      if (!item || !open) return;
      if (target.closest('[data-remove]')) {
        const id = target.closest('[data-remove]').dataset.remove;
        let next = data();
        const material = findMaterial(next, id);
        if (material?.category === 'Custom') next = removeCustomMaterial(next, id);
        else {
          next = { ...next, bodies: Object.fromEntries(Object.entries(next.bodies).filter(([, value]) => value !== id)), components: Object.fromEntries(Object.entries(next.components).filter(([, value]) => value !== id)) };
        }
        commit(next, `Removed ${material?.name ?? 'the material'} from the design.`);
        return;
      }
      if (target.closest('[data-edit]')) {
        const material = findMaterial(data(), target.closest('[data-edit]').dataset.edit);
        if (!material) return;
        editing = material.id; el.name.value = material.name; el.density.value = String(material.density); el.appearance.value = material.appearance; el.custom.open = true;
        changed();
        return;
      }
      choose(item.dataset.material);
    };
    el.library.addEventListener('click', onClick);
    el.design.addEventListener('click', onClick);
    for (const host of [el.library, el.design]) {
      host.addEventListener('dragstart', (event) => {
        const item = event.target instanceof Element ? event.target.closest('[data-material]') : null;
        if (!item) return;
        event.dataTransfer.setData(MATERIAL_MIME, item.dataset.material);
        event.dataTransfer.setData('text/plain', item.dataset.material);
        event.dataTransfer.effectAllowed = 'copy';
      });
    }
    el.add.addEventListener('click', () => {
      try {
        const { data: next, material } = addCustomMaterial(data(), customInput(), appearanceOf(state().metadata));
        if (commit(next, `${material.name} added to the design.`)) armed = material.id;
        changed();
      } catch (error) { note = error.message; changed(); }
    });
    el.save.addEventListener('click', () => {
      try { if (commit(editCustomMaterial(data(), editing, customInput(), appearanceOf(state().metadata)), 'Custom material updated.')) editing = null; changed(); } catch (error) { note = error.message; changed(); }
    });
    container.addEventListener('dragover', (event) => {
      if (!open || ![...(event.dataTransfer?.types ?? [])].includes(MATERIAL_MIME)) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = 'copy';
    });
    container.addEventListener('drop', (event) => {
      if (!open) return;
      const id = event.dataTransfer?.getData(MATERIAL_MIME);
      if (!id) return;
      event.preventDefault();
      const body = viewport.pickBody(event.clientX, event.clientY);
      if (!body) { note = 'Drop the material on a body.'; changed(); return; }
      assign([{ kind: 'body', id: body }], id);
    });
  }
  return {
    get active() { return open; },
    // The note line, which also says a refused change in the editor's words (render.js routes messages by it: docs/MESSAGES.md).
    panelMessage() { return open ? note : ''; },
    get armed() { return open ? armed : null; },
    open: openDialog, close, pickAt, pickBodyRow, pickComponent, render, attachListeners, choose,
    key(event) { if (open && event.key === 'Escape') { if (armed) { armed = null; note = ''; changed(); } else close(); event.preventDefault(); return true; } return false; },
    dataset: () => (open ? { armed, manage } : null),
  };
}
