// Appearance, Physical Material and Properties: the body context menu, the Properties panel (mass from the exact volume and the
// material) and the commands that start Appearance, Physical Material and Align. main.js calls installBodyProperties() where these
// listeners used to be registered.
import { appearanceOf, resolveAppearances } from './appearance.js';
import { bodiesEye, bodyVisibilityAvailable, setBodiesHidden, setBodySelection, showAllBodies } from './body-rows.js';
import { bodyName, clearExtraSelection, shownBodyIds } from './canvas-selection.js';
import { canStartCommand } from './command-flow-ui.js';
import { assemblyOf, ownerOf as componentOfBody, componentRows } from './component-model.js';
import { isBodyHidden } from './components.js';
import { bodyDensity, bodyMaterial, formatMass, massGrams, materialAppearanceOfBody, materialAppearanceOfComponent, materialsOf } from './materials.js';
import { displayName } from './timeline-view.js';
import { closeMenu } from './app-hooks.js';
import { alignUI, appearanceUI, editor, materialUI, modifyUI, propertiesBody, setPropertiesBody, timelineUI } from './app-state.js';
import { selectedComponentIds, selection, setPreselectEdgeKey, setPreselectKey, setSelectedEdgeKeys, setSelectedKeys } from './selection-state.js';
import { render } from './render.js';
import { creatingStep, removeBodies } from './command-starters.js';
const $ = (selector) => document.querySelector(selector);
const bodyContext = $('#body-context');
export const propertiesPanel = $('#properties-panel');
// ---- Appearance, Physical Material and Properties ------------------------------------------------------------------
// Component ids from a body's owner up to the root.
export function ownerChainOf(assembly) {
  const byId = new Map(assembly.components.map((component) => [component.id, component]));
  return (body) => { const chain = []; for (let component = componentOfBody(assembly, body); component; component = byId.get(component.parent)) chain.push(component.id); return chain; };
}
export function designAppearances(state, mesh) {
  const data = appearanceOf(state.metadata);
  const materials = materialsOf(state.metadata);
  if (!state.metadata?.appearance && !state.metadata?.materials) return { bodies: new Map(), faces: new Map() };
  return resolveAppearances(data, mesh, {
    ownerChain: ownerChainOf(assemblyOf(state.metadata)),
    bodyMaterialAppearance: (body) => materialAppearanceOfBody(materials, body),
    componentMaterialAppearance: (component) => materialAppearanceOfComponent(materials, component),
  });
}
// The one density of a body (materials.js): its physical material (its own, else its component's or an ancestor's).
export function densityOfBody(state, body) {
  const assembly = assemblyOf(state.metadata);
  return bodyDensity(materialsOf(state.metadata), body, { ownerChain: ownerChainOf(assembly) });
}
export const exactVolumeOf = (state, body) => state.mesh?.bodies.find((item) => item.id === body)?.volume ?? null;
// Mass of an Inspect body or component selection: exact OCCT volume times the body density (null fields explain why not).
export function inspectMass(entity, detail) {
  const state = editor.state;
  const bodies = entity.type === 'component' ? entity.bodies : entity.type === 'body' ? [entity.body] : [];
  if (!bodies.length) return null;
  let grams = 0;
  const densities = [];
  for (const body of bodies) {
    const density = densityOfBody(state, body);
    const volume = entity.type === 'body' && Number.isFinite(detail?.volume) ? detail.volume : exactVolumeOf(state, body);
    if (!Number.isFinite(density.density)) return { problem: `Not available: ${bodyName(state, body)} has no physical material` };
    if (!Number.isFinite(volume)) return { problem: 'Not available: no exact volume' };
    grams += massGrams(volume, density.density);
    densities.push(density);
  }
  const same = densities.every((item) => item.density === densities[0].density && item.material?.id === densities[0].material?.id);
  return { grams, text: formatMass(grams), density: same ? `${densities[0].density} g/cm³ · ${densities[0].material.name}` : 'Several materials' };
}
export function renderProperties(state) {
  propertiesPanel.hidden = !propertiesBody;
  if (!propertiesBody) return;
  const body = state.mesh?.bodies.find((item) => item.id === propertiesBody);
  if (!body) { setPropertiesBody(null); propertiesPanel.hidden = true; return; }
  const assembly = assemblyOf(state.metadata);
  const materials = materialsOf(state.metadata);
  const material = bodyMaterial(materials, body.id, ownerChainOf(assembly));
  const density = densityOfBody(state, body.id);
  const look = designAppearances(state, { bodies: [body], faces: [] }).bodies.get(body.id);
  const grams = Number.isFinite(density.density) && Number.isFinite(body.volume) ? massGrams(body.volume, density.density) : null;
  const rows = [
    ['Body', bodyName(state, body.id)], ['Component', componentOfBody(assembly, body.id).name],
    ['Physical Material', material ? `${material.material.name}${material.source === 'component' ? ' (from component)' : ''}` : 'None'],
    ['Appearance', look?.name ?? 'Default'],
    ['Density', Number.isFinite(density.density) ? `${density.density} g/cm³` : '—'],
    ['Volume', Number.isFinite(body.volume) ? `${body.volume.toLocaleString('en-US', { maximumFractionDigits: 3 })} mm³` : '—'],
    ['Mass', grams === null ? (density.problem ?? '—') : formatMass(grams)],
  ];
  const key = JSON.stringify(rows);
  if (propertiesPanel.dataset.key === key) return;
  propertiesPanel.dataset.key = key;
  $('#properties-title').textContent = `· ${bodyName(state, body.id)}`;
  $('#properties-list').replaceChildren(...rows.flatMap(([label, value]) => { const dt = document.createElement('dt'); dt.textContent = label; const dd = document.createElement('dd'); dd.textContent = value; dd.dataset.property = label.toLowerCase().replace(/\s+/g, '-'); return [dt, dd]; }));
}
export function showBodyContext(event, id) {
  event.preventDefault();
  bodyContext.dataset.body = id;
  // Hide / Show acts on the whole body selection when the clicked body is part of it, else on that body.
  const assembly = assemblyOf(editor.state.metadata);
  const targets = selection.includes(id) ? selection : [id];
  const hide = targets.some((body) => !isBodyHidden(assembly, body));
  const toggle = bodyContext.querySelector('[data-body-action="visibility"]');
  toggle.textContent = `${hide ? 'Hide' : 'Show'} ${targets.length > 1 ? `${targets.length} Bodies` : 'Body'}`;
  toggle.dataset.hide = String(hide);
  toggle.disabled = !bodyVisibilityAvailable();
  const showAll = bodyContext.querySelector('[data-body-action="show-all"]');
  showAll.disabled = !bodyVisibilityAvailable() || !assembly.hiddenBodies;
  // Isolate hides every other shown body; Edit Feature opens the step that made the body (as its timeline tile does); Remove is
  // Modify > Remove of the clicked body, or of the whole body selection when the clicked body is part of it.
  const others = shownBodyIds().filter((body) => !targets.includes(body));
  const isolate = bodyContext.querySelector('[data-body-action="isolate"]');
  isolate.textContent = targets.length > 1 ? `Isolate ${targets.length} Bodies` : 'Isolate';
  isolate.disabled = !bodyVisibilityAvailable() || !others.length;
  const edit = bodyContext.querySelector('[data-body-action="edit-feature"]');
  const step = creatingStep(editor.state, id);
  edit.dataset.step = step >= 0 ? editor.state.features[step].id : '';
  edit.disabled = step < 0 || !canStartCommand() || editor.state.features[step].timelineSuppressed === true;
  edit.title = step < 0 ? 'No timeline step made this body' : `Edit ${displayName(editor.state.features, editor.state.features[step].id)}, the step that made this body`;
  const remove = bodyContext.querySelector('[data-body-action="remove"]');
  remove.textContent = targets.length > 1 ? `Remove ${targets.length} Bodies` : 'Remove';
  remove.disabled = !canStartCommand({ bodies: 1 }) || !modifyUI;
  bodyContext.hidden = false;
  bodyContext.style.left = `${Math.min(event.clientX, innerWidth - 180)}px`;
  bodyContext.style.top = `${Math.min(event.clientY, innerHeight - 270)}px`;
  bodyContext.querySelector('button').focus();
}
export function startAppearance() { closeMenu(); if (appearanceUI?.open()) render(editor.state); }
export function startMaterial(manage = false) { closeMenu(); if (materialUI?.open({ manage })) render(editor.state); }
export function startAlign() {
  closeMenu();
  if (!alignUI || !canStartCommand({ bodies: 1 })) return;
  const components = selectedComponentIds.filter((id) => (componentRows(assemblyOf(editor.state.metadata), editor.state.mesh?.bodies.map(({ id: body }) => body) ?? []).find((row) => row.id === id)?.bodies ?? []).length);
  const bodies = [...selection];
  setSelectedKeys([]); setSelectedEdgeKeys([]); setPreselectKey(null); setPreselectEdgeKey(null); clearExtraSelection();
  alignUI.start({ bodies, components });
  render(editor.state);
}
export function installBodyProperties() {
  bodyContext.addEventListener('click', (event) => {
    const action = event.target instanceof Element ? event.target.closest('[data-body-action]')?.dataset.bodyAction : null;
    const id = bodyContext.dataset.body;
    bodyContext.hidden = true;
    if (!action || !id) return;
    if (action === 'properties') { setPropertiesBody(id); render(editor.state); return; }
    if (action === 'visibility') { setBodiesHidden(selection.includes(id) ? selection : [id], event.target.closest('[data-body-action]').dataset.hide === 'true'); return; }
    if (action === 'show-all') { showAllBodies(); return; }
    const targets = selection.includes(id) ? [...selection] : [id];
    if (action === 'isolate') { setBodiesHidden(shownBodyIds().filter((body) => !targets.includes(body)), true); return; }
    if (action === 'edit-feature') { const step = event.target.closest('[data-body-action]').dataset.step; if (step) void timelineUI?.edit(step); return; }
    if (action === 'remove') { void removeBodies(targets); return; }
    setBodySelection([id]);
    if (action === 'material') startMaterial();
    if (action === 'appearance') startAppearance();
  });
  document.addEventListener('pointerdown', (event) => { if (!bodyContext.hidden && !bodyContext.contains(event.target)) bodyContext.hidden = true; }, true);
  // The top-level Bodies folder eye (Root's bodies): hide them, or show them all again once every one is hidden.
  bodiesEye.addEventListener('click', () => {
    const state = editor.state;
    const assembly = assemblyOf(state.metadata);
    const ids = (state.mesh?.bodies.map(({ id }) => id) ?? []).filter((id) => componentOfBody(assembly, id).id === 'root');
    if (!ids.length) return;
    setBodiesHidden(ids, ids.some((id) => !isBodyHidden(assembly, id)));
  });
  $('#properties-close').addEventListener('click', () => { setPropertiesBody(null); render(editor.state); });
}
