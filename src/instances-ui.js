// Instances in the app (instance.js; docs/INSTANCES.md, A1): Copy (Ctrl+C) and Paste (Ctrl+V) place a component again as an instance
// named "Bracket:2" and start Move on it, as Insert Part does; Paste New (Ctrl+Shift+V) makes an independent copy (Move with Create
// Copy on the component); Make Independent and Make Definition in the component menu; the Browser's instance marks; and Delete
// Component of a definition refused while instances of it exist, offering to make one of them the definition first. Each change is
// one step and one Undo step (editor.insertFeatures with the component metadata).
import { assemblyOf, componentRows, createWithBodies, ownerOf, ROOT } from './component-model.js';
import { applyAssemblyAction } from './components.js';
import { withAssembly } from './component-model.js';
import { componentInstances, instanceComponentsOf, instanceIndex, instanceMark, instanceName, instanceStep, instanceStepBodies, pastePlan } from './instance.js';

const esc = (value) => String(value).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

// `host`: { editor(), notify(text, error), selectedComponents(), selectedBodies(), selectComponent(id), startMove({ copy }), canStart(),
// changed(), container }.
export function createInstancesUI(host) {
  // What Copy took: the component and the editor (document) it belongs to. Paste goes into the same document only.
  let clipboard = null;
  let busy = false;
  const editor = () => host.editor();
  const state = () => editor().state;
  const assembly = () => assemblyOf(state().metadata);
  const bodyIds = () => state().mesh?.bodies.map((body) => body.id) ?? [];
  const index = () => instanceIndex(state().mesh?.instances);
  const nameOf = (component) => assembly().components.find((item) => item.id === component)?.name ?? component;
  const ownerName = (body) => (ownerOf(assembly(), body)?.id === ROOT ? body : ownerOf(assembly(), body)?.name ?? body);
  const rowOf = (component) => componentRows(assembly(), bodyIds()).find((row) => row.id === component) ?? null;
  const childCount = (component) => assembly().components.filter((item) => item.parent === component).length;
  const idle = () => !busy && !state().pending && !state().draft && host.canStart();

  // The component Copy takes: the one selected in the Browser, else the one owning every selected body.
  function componentToCopy() {
    const components = host.selectedComponents().filter((id) => id !== ROOT);
    if (components.length === 1) return components[0];
    if (components.length > 1) return { problem: 'Select one component to copy.' };
    const bodies = host.selectedBodies();
    if (!bodies.length) return { problem: 'Select a component (in the Browser, or a body of it) to copy.' };
    const owners = new Set(bodies.map((body) => ownerOf(assembly(), body)?.id ?? ROOT));
    if (owners.size !== 1 || owners.has(ROOT)) return { problem: 'Copy places a component again: select the bodies of one component (not of the root), or its Browser row.' };
    return [...owners][0];
  }
  function copy() {
    const found = componentToCopy();
    if (typeof found !== 'string') { host.notify(found.problem, true); return false; }
    clipboard = { component: found, editor: editor() };
    host.notify(`Copied ${nameOf(found)} · Ctrl+V places it again as an instance · Ctrl+Shift+V pastes an independent copy`);
    return true;
  }
  function clipped() {
    if (!clipboard) return { problem: 'Nothing to paste: copy a component first (Ctrl+C).' };
    if (clipboard.editor !== editor()) return { problem: 'The copied component is in another document: copy it in this one.' };
    if (!assembly().components.some((item) => item.id === clipboard.component)) return { problem: 'The copied component no longer exists.' };
    return { component: clipboard.component };
  }

  // Paste: an instance step and its component, as one Undo step, then Move on it (its Initial Position; Esc leaves it where it is).
  async function paste() {
    const found = clipped();
    if (found.problem) { host.notify(found.problem, true); return false; }
    if (!idle()) { host.notify('Finish or cancel the current command before pasting.', true); return false; }
    const row = rowOf(found.component);
    const component = assembly().components.find((item) => item.id === found.component);
    const kinds = new Map((state().mesh?.bodies ?? []).map((body) => [body.id, body.kind]));
    const plan = pastePlan({ component, bodies: row?.directBodies ?? [], children: childCount(found.component), kinds, index: index() });
    if (plan.problem) { host.notify(plan.problem, true); return false; }
    // The definition is the component that owns the definition bodies (the copied one, or the one a copied instance follows).
    const definition = plan.fromInstance ? ownerOf(assembly(), plan.definitionBodies[0])?.id ?? found.component : found.component;
    const name = instanceName(assembly().components.map((item) => item.name), nameOf(definition));
    const parent = component.parent ?? ROOT;
    let made = null;
    busy = true;
    try {
      const result = await editor().insertFeatures([{ feature: instanceStep({ id: 'f0', of: definition, plan }) }], ([id]) => {
        const bodies = instanceStepBodies({ id, bodies: plan.definitionBodies });
        const created = createWithBodies(state().metadata, { name, parent, bodies }, [...bodyIds(), ...bodies]);
        made = created.component;
        return created.metadata;
      });
      if (!result.ok) { host.notify(`Paste did not place ${nameOf(found.component)}: ${result.error || state().error || 'the step could not be built'}. Nothing was changed.`, true); return false; }
    } finally { busy = false; host.changed(); }
    host.notify(`Placed ${name}, an instance of ${nameOf(definition)}: it follows every edit of ${nameOf(definition)} · place it with Move, or press Esc to leave it where it is`);
    host.selectComponent(made);
    host.startMove({ copy: false });
    return true;
  }
  // Paste New: an independent copy, as Move with Create Copy on the component makes it.
  function pasteNew() {
    const found = clipped();
    if (found.problem) { host.notify(found.problem, true); return false; }
    if (!idle()) { host.notify('Finish or cancel the current command before pasting.', true); return false; }
    host.selectComponent(found.component);
    host.startMove({ copy: true });
    return true;
  }

  async function commit(feature, metadataFor, done) {
    if (!idle()) { host.notify('Finish or cancel the current command first.', true); return false; }
    busy = true;
    try {
      const result = await editor().insertFeatures([{ feature }], metadataFor);
      if (!result.ok) { host.notify(`${result.error || state().error || 'The step could not be built'}. Nothing was changed.`, true); return false; }
      host.notify(done);
      return true;
    } finally { busy = false; host.changed(); }
  }
  const instancesOfComponent = (component) => {
    const row = rowOf(component);
    return componentInstances({ component: { id: component, name: nameOf(component) }, bodies: row?.directBodies ?? [], index: index() });
  };
  // Make Independent: the instance becomes an ordinary copy from this point of the timeline on.
  function makeIndependent(component) {
    const found = instancesOfComponent(component);
    if (found.problem) { host.notify(found.problem, true); return Promise.resolve(false); }
    return commit({ id: 'f0', type: 'make-independent', bodies: found.bodies }, () => state().metadata, `${nameOf(component)} is independent: it no longer follows its definition and can be edited on its own`);
  }
  // Make Definition: the instance takes over from its definition; every other instance follows it. With `remove`, the former
  // definition's component is then deleted in the same Undo step (Delete Component of a definition).
  function makeDefinition(component, { remove = null } = {}) {
    const found = instancesOfComponent(component);
    if (found.problem) { host.notify(found.problem, true); return Promise.resolve(false); }
    const from = [...new Set(found.bodies.map((body) => ownerOf(assembly(), index().of(body))?.id))].filter(Boolean);
    const metadataFor = () => {
      if (!remove) return state().metadata;
      return withAssembly(state().metadata, applyAssemblyAction(assembly(), { type: 'remove', component: remove }, { bodyIds: bodyIds() }));
    };
    const text = remove ? `${nameOf(component)} is now the definition, and ${nameOf(remove)} was deleted` : `${nameOf(component)} is now the definition${from.length ? ` in place of ${from.map(nameOf).join(', ')}` : ''}: the other instances follow it`;
    return commit({ id: 'f0', type: 'instance-definition', bodies: found.bodies }, metadataFor, text);
  }

  // Delete Component: refused for a definition while instances of it exist (decision 6). True when the deletion may go ahead.
  const dialog = document.createElement('dialog');
  dialog.id = 'instance-dialog'; dialog.setAttribute('aria-label', 'Delete a definition');
  host.container.append(dialog);
  dialog.addEventListener('keydown', (event) => event.stopPropagation());
  function beforeRemove(component) {
    const row = rowOf(component);
    if (!row) return true;
    const placed = instanceComponentsOf({ bodies: row.directBodies, index: index(), ownerOf: (body) => ownerOf(assembly(), body)?.id ?? ROOT });
    if (!placed.length) return true;
    const names = placed.map((item) => nameOf(item.component));
    const candidate = placed.find((item) => item.component !== ROOT && instancesOfComponent(item.component).bodies);
    dialog.innerHTML = `<form method="dialog"><header><h2>Delete ${esc(nameOf(component))}?</h2></header>`
      + `<p>${esc(nameOf(component))} is the definition of ${esc(names.join(', '))}. It cannot be deleted while ${placed.length === 1 ? 'that instance follows' : 'those instances follow'} it.</p>`
      + (candidate ? `<p>Make ${esc(nameOf(candidate.component))} the definition instead: it stays where it is, every other instance follows it, and ${esc(nameOf(component))} is deleted, in one Undo step.</p>` : '')
      + `<footer>${candidate ? `<button value="redefine" class="primary" data-instance-act="redefine">Make ${esc(nameOf(candidate.component))} the definition and delete</button>` : ''}<button value="cancel" data-instance-act="cancel">Cancel</button></footer></form>`;
    const done = () => {
      dialog.removeEventListener('close', done);
      if (dialog.returnValue === 'redefine' && candidate) void makeDefinition(candidate.component, { remove: component }).then(async (ok) => {
        // Other instances of the same definition component that still follow it (another of its bodies) keep the deletion refused.
        if (ok && !beforeRemoveQuiet(component)) host.notify(`${nameOf(component)} still has instances; delete again to choose another.`, true);
      });
    };
    dialog.returnValue = '';
    dialog.addEventListener('close', done);
    dialog.showModal();
    dialog.querySelector('button')?.focus();
    return false;
  }
  const beforeRemoveQuiet = (component) => {
    const row = rowOf(component);
    return !row || !instanceComponentsOf({ bodies: row.directBodies, index: index(), ownerOf: (body) => ownerOf(assembly(), body)?.id ?? ROOT }).length;
  };

  // The Browser: a component row's mark, and the component menu's items ([key, text, enabled, run]).
  function markOf(row) {
    if (!row || row.id === ROOT) return null;
    return instanceMark({ bodies: row.directBodies, index: index(), ownerName });
  }
  function menuOf(component) {
    if (component === ROOT) return [];
    const mark = markOf(rowOf(component));
    const items = [
      ['copy', 'Copy (Ctrl+C)', true, () => { host.selectComponent(component); clipboard = { component, editor: editor() }; host.notify(`Copied ${nameOf(component)} · Ctrl+V places it again as an instance · Ctrl+Shift+V pastes an independent copy`); }],
      ['paste', 'Paste Instance (Ctrl+V)', Boolean(clipboard && clipboard.editor === editor()), () => paste()],
      ['paste-new', 'Paste New (Ctrl+Shift+V)', Boolean(clipboard && clipboard.editor === editor()), () => pasteNew()],
    ];
    if (mark?.kind === 'instance') {
      items.push(['independent', 'Make Independent', true, () => makeIndependent(component)]);
      items.push(['definition', 'Make Definition', true, () => makeDefinition(component)]);
    }
    return items;
  }

  // Ctrl+C, Ctrl+V and Ctrl+Shift+V outside a field and with no command open (keyboard-shortcuts.js). True when the key was taken.
  function key(event) {
    const k = event.key.toLowerCase();
    if (!(event.ctrlKey || event.metaKey) || event.altKey || !((k === 'c' && !event.shiftKey) || k === 'v')) return false;
    // Text selected on the page (a message, a panel) is copied as text, as anywhere.
    if (k === 'c' && window.getSelection?.()?.toString()) return false;
    event.preventDefault();
    if (event.repeat) return true;
    if (k === 'c') copy();
    else void (event.shiftKey ? pasteNew() : paste());
    return true;
  }

  return { copy, paste, pasteNew, makeIndependent, makeDefinition, beforeRemove, markOf, menuOf, key, get clipboard() { return clipboard?.component ?? null; } };
}
