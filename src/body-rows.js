// The Browser's body rows: rebuilt only when their content changes, their visibility eyes, the selected rows, and what a click on a
// body row selects.
import { hoverEntity } from './canvas-selection.js';
import { combinePick } from './combine-ui.js';
import { applyComponentAction, assemblyOf, bodyColorMap, ownerOf as componentOfBody, hiddenBodySet } from './component-model.js';
import { BODIES_MIME, treeIndent } from './component-ui.js';
import { isBodyHidden } from './components.js';
import { TARGET_OPERATIONS } from './extrude-targets.js';
import { extrudeObjectsPicking, extrudeTargetsOf, toggleExtrudeObject } from './extrude-ui.js';
import { refuse } from './message-routing.js';
import { syncMoveSelection, toggleMoveComponent } from './move-ui.js';
import { current } from './primitive-ui.js';
import { roundPickBody } from './round-ui.js';
import { shellPickBodyId } from './shell-ui.js';
import { alignUI, appearanceUI, assembleUI, assetUI, combineSession, componentUI, createUI, editor, inspectUI, kernelState, libraryUI, materialUI, modifyUI, moveSession, patternUI, planeSession, roundSession, shellSession, sketchUI, solidAnalysisUI, splitUI, viewportError } from './app-state.js';
import { selection, setPreselectEdgeKey, setPreselectKey, setSelectedComponentIds, setSelectedEdgeKeys, setSelectedKeys, setSelectedSketchKeys, setSelectedVertexKeys, setSelectionList } from './selection-state.js';
import { showBodyContext } from './body-properties.js';
import { render } from './render.js';
const $ = (selector) => document.querySelector(selector);
const bodiesRow = $('#browser-bodies');
export const bodiesEye = $('#bodies-visibility');
let bodiesSignature = '';
// The timeline strip (tiles, marker, menu, dialogs) is timeline-ui.js. Browser body rows are rebuilt
// only when their content changes, so pointer movement while sizing never replaces a button under the cursor.
export function renderBodies(state, override = null) {
  const bodies = override ?? state.mesh?.bodies ?? [];
  const assembly = assemblyOf(state.metadata);
  const ownerOfBody = (id) => assembly.components.find((component) => component.id === (assembly.owners.find((owner) => owner.body === id)?.component ?? 'root'));
  const swatchOf = (id) => bodyColorMap(assembly, [id]).get(id);
  // The body eye hides the body itself; a body inside a hidden component is dimmed with its own eye still open (like Fusion).
  const hiddenIds = hiddenBodySet(assembly, bodies.map(({ id }) => id));
  const eyeLocked = !bodyVisibilityAvailable(state);
  const signature = JSON.stringify([eyeLocked, bodies.map(({ id, kind, name }) => [id, kind ?? null, name ?? null, ownerOfBody(id).id, ownerOfBody(id).name, swatchOf(id), isBodyHidden(assembly, id), hiddenIds.has(id)])]);
  // The top-level Bodies folder is Root's own (Fusion): its eye covers the bodies directly in Root.
  const rootOwned = bodies.filter(({ id }) => ownerOfBody(id).id === 'root');
  bodiesEye.setAttribute('aria-pressed', String(!rootOwned.length || rootOwned.some(({ id }) => !isBodyHidden(assembly, id))));
  bodiesEye.disabled = eyeLocked;
  if (signature === bodiesSignature) return;
  bodiesSignature = signature;
  document.querySelectorAll('.body-row').forEach((row) => row.remove());
  let after = bodiesRow;
  bodies.forEach(({ id }, index) => {
    const row = document.createElement('li');
    row.className = 'tree-row depth-2 body-row';
    row.dataset.body = id;
    row.dataset.index = String(index);
    row.setAttribute('role', 'option');
    row.addEventListener('click', (event) => clickBody(id, event));
    row.addEventListener('contextmenu', (event) => showBodyContext(event, id));
    // Drag the row onto a component row to put it there; a selected row carries every selected body with it.
    row.draggable = true;
    row.addEventListener('dragstart', (event) => {
      const known = editor.state.mesh?.bodies.map((body) => body.id) ?? [];
      const ids = selection.includes(id) ? selection.filter((body) => known.includes(body)) : [id];
      event.dataTransfer.setData(BODIES_MIME, JSON.stringify(ids));
      event.dataTransfer.setData('text/plain', ids.length === 1 ? `Body${index + 1}` : `${ids.length} bodies`);
      event.dataTransfer.effectAllowed = 'move';
      row.dataset.dragging = 'true';
    });
    row.addEventListener('dragend', () => { delete row.dataset.dragging; });
    row.dataset.hidden = String(hiddenIds.has(id));
    const eye = document.createElement('button');
    eye.type = 'button';
    eye.className = 'eye-button';
    eye.dataset.act = 'body-visibility';
    eye.setAttribute('aria-pressed', String(!isBodyHidden(assembly, id)));
    eye.setAttribute('aria-label', `Body${index + 1} visibility`);
    eye.title = isBodyHidden(assembly, id) ? `Show Body${index + 1}` : `Hide Body${index + 1}`;
    eye.disabled = eyeLocked;
    eye.innerHTML = '<svg class="icon" aria-hidden="true"><use href="#i-eye" /></svg>';
    eye.addEventListener('click', (event) => { event.stopPropagation(); setBodiesHidden([id], !isBodyHidden(assemblyOf(editor.state.metadata), id)); });
    row.innerHTML = '<svg class="icon" aria-hidden="true"><use href="#i-box" /></svg>';
    row.prepend(eye);
    const name = document.createElement('span');
    name.className = 'body-name';
    name.textContent = `Body${index + 1}`;
    const body = bodies[index];
    const owner = ownerOfBody(id);
    const swatch = document.createElement('i');
    swatch.className = 'body-swatch';
    swatch.style.background = swatchOf(id);
    swatch.title = `Component: ${owner.name}`;
    row.dataset.component = owner.id;
    row.title = [body.name, body.kind === 'mesh' ? 'imported mesh' : body.kind === 'surface' ? 'surface body' : body.fastener ? `custom ${body.fastener.kind}` : body.source ? 'imported solid' : '', `Component: ${owner.name}`].filter(Boolean).join(' · ');
    const badge = document.createElement('span');
    badge.className = 'body-sel';
    badge.setAttribute('aria-hidden', 'true');
    row.append(name, swatch, badge);
    row.addEventListener('pointerenter', () => hoverEntity({ kind: 'body', key: id }));
    row.addEventListener('pointerleave', () => hoverEntity(null));
    after.after(row);
    after = row;
  });
}
// Fusion's tree: each body row sits in its owner's Bodies folder (Root's is the top-level one), in body order, hidden while that
// folder or a parent component is collapsed. Rows are only moved when out of place, so hovering never sees a row replaced.
export function placeBodyRows() {
  const rows = [...document.querySelectorAll('.body-row')].sort((a, b) => Number(a.dataset.index) - Number(b.dataset.index));
  const groups = new Map();
  for (const row of rows) {
    const place = componentUI?.bodyPlace(row.dataset.component) ?? { anchor: bodiesRow, depth: 2, shown: true };
    if (!groups.has(place.anchor)) groups.set(place.anchor, { place, rows: [] });
    groups.get(place.anchor).rows.push(row);
  }
  bodiesRow.hidden = !groups.has(bodiesRow);
  for (const { place, rows: group } of groups.values()) {
    let previous = place.anchor;
    for (const row of group) {
      if (previous.nextElementSibling !== row) previous.after(row);
      row.hidden = !place.shown;
      const indent = treeIndent(place.depth);
      if (row.style.paddingLeft !== indent) row.style.paddingLeft = indent;
      previous = row;
    }
  }
}
// Body visibility is document metadata (assembly.hiddenBodies), one undoable step per change, like a component's eye; it can
// change whenever the document is idle (not while a command holds a draft).
export function bodyVisibilityAvailable(state = editor.state) {
  return kernelState === 'ready' && !viewportError && !state.pending && !state.draft;
}
export function setBodiesHidden(ids, hidden) {
  const state = editor.state;
  const bodyIds = state.mesh?.bodies.map(({ id }) => id) ?? [];
  const bodies = ids.filter((id) => bodyIds.includes(id));
  if (!bodies.length || !bodyVisibilityAvailable(state)) return false;
  let metadata;
  try { metadata = applyComponentAction(state.metadata, { type: 'bodyVisibility', bodies, hidden }, bodyIds); }
  catch (error) { refuse(error.message); return false; }
  // Refused by the editor: its error is the message (the canvas notice, routed with the others), not a second copy as a refusal.
  if (!editor.setMetadata(metadata)) return false;
  return true;
}
export function showAllBodies() {
  const state = editor.state;
  if (!bodyVisibilityAvailable(state) || !assemblyOf(state.metadata).hiddenBodies) return false;
  return editor.setMetadata(applyComponentAction(state.metadata, { type: 'showAllBodies' }, state.mesh?.bodies.map(({ id }) => id) ?? []));
}
// V (Fusion's Toggle Visibility): hide the selected bodies. Hidden bodies cannot stay selected, so V only ever hides; show them again
// from their Browser eye, the body menu or Show All Bodies.
export function hideSelectedBodies() {
  return setBodiesHidden(selection, true);
}
export function renderSelectedRows(subCounts = new Map()) {
  document.querySelectorAll('.body-row').forEach((row) => {
    const id = row.dataset.body;
    const counts = subCounts.get(id) ?? { faces: 0, edges: 0, vertices: 0 };
    const contains = counts.faces + counts.edges + counts.vertices;
    row.dataset.contains = String(contains > 0);
    row.dataset.faces = String(counts.faces);
    row.dataset.edges = String(counts.edges);
    row.dataset.vertices = String(counts.vertices);
    const badge = row.querySelector('.body-sel');
    if (badge) badge.textContent = [counts.faces && `${counts.faces}F`, counts.edges && `${counts.edges}E`, counts.vertices && `${counts.vertices}V`].filter(Boolean).join(' ');
    const extrudeTargets = extrudeTargetsOf();
    const role = combineSession ? (combineSession.target === id ? 'target' : combineSession.tools.includes(id) ? 'tool' : '') : extrudeTargets?.targets && TARGET_OPERATIONS.includes(extrudeTargets.operation) ? (extrudeTargets.targets.includes(id) ? 'target' : '') : splitUI?.active ? splitUI.roleOf(id) : modifyUI?.active ? modifyUI.roleOf(id) : '';
    row.setAttribute('aria-selected', String(patternUI?.active ? patternUI.selectedBodies().includes(id) : combineSession || splitUI?.active || modifyUI?.active ? Boolean(role) : shellSession ? shellSession.body === id : solidAnalysisUI?.active ? solidAnalysisUI.selectedBodies().includes(id) : selection.includes(id)));
    if (role) row.dataset.role = role; else delete row.dataset.role;
  });
}
// Fusion: a plain click selects just that body; Ctrl/Shift-click adds or removes it. Inside the
// Move command every click toggles, since the command is collecting bodies.
export function clickBody(id, event) {
  if (id && appearanceUI?.armed && appearanceUI.pickBodyRow(id)) { render(editor.state); return; }
  if (id && materialUI?.armed && materialUI.pickBodyRow(id)) { render(editor.state); return; }
  if (alignUI?.active) { alignUI.pickBodyRow(id); render(editor.state); return; }
  if (assembleUI?.active) { assembleUI.pickBodyRow(id); render(editor.state); return; }
  if (moveSession?.objectType === 'components') { toggleMoveComponent(componentOfBody(assemblyOf(editor.state.metadata), id)?.id === 'root' ? null : componentOfBody(assemblyOf(editor.state.metadata), id)?.id); return; }
  if (moveSession?.objectType === 'sketches' || moveSession?.objectType === 'faces') return;
  if(solidAnalysisUI?.active){solidAnalysisUI.toggleBody(id);return;}
  // Measure: a body row picks that whole body whatever the selection filter (inspect-ui.js); the editor's selection is untouched.
  if (inspectUI?.active) { inspectUI.pickBody(id); return; }
  // An Extrude's active Objects field (face or sketch-profile Extrude): a Browser row adds or removes its body, a hidden one too.
  if (extrudeObjectsPicking && extrudeTargetsOf()) { toggleExtrudeObject(id); return; }
  if (sketchUI?.active || solidAnalysisUI?.active || assetUI?.active || libraryUI?.active) return;
  const state = editor.state;
  if (patternUI?.active) { patternUI.pickBody(id); render(editor.state); return; }
  if (createUI?.active) { if (createUI.pickBody(id)) render(editor.state); return; }
  if (combineSession) { combinePick(id); return; }
  if (splitUI?.active) { splitUI.pickBodyRow(id); return; }
  if (modifyUI?.active) { modifyUI.pickBodyRow(id); return; }
  if (roundSession) { roundPickBody(id); return; }
  if (shellSession) { shellPickBodyId(id); return; }
  if (state.pending || planeSession || (state.draft && state.draft.type !== 'move') || current().state.phase !== 'idle' || moveSession?.locked) return;
  const additive = event.ctrlKey || event.metaKey || event.shiftKey || Boolean(moveSession);
  if (!id) { if (!additive) setBodySelection([]); return; }
  if (additive) setBodySelection(selection.includes(id) ? selection.filter((other) => other !== id) : [...selection, id]);
  else setBodySelection([id]);
}
// A component row selects all of its bodies, nested components included. During Measure it picks the component, whatever the filter.
export function selectComponentBodies(ids, id) {
  if (appearanceUI?.armed && appearanceUI.pickComponent(id)) { render(editor.state); return; }
  if (materialUI?.armed && materialUI.pickComponent(id, ids)) { render(editor.state); return; }
  if (alignUI?.active) { alignUI.pickComponent(id); render(editor.state); return; }
  if (assembleUI?.active) { assembleUI.pickComponent(id); render(editor.state); return; }
  if (moveSession?.objectType === 'components') { toggleMoveComponent(id); return; }
  if (inspectUI?.active) { inspectUI.pickComponent(id); return; }
  if (solidAnalysisUI?.active) { solidAnalysisUI.setBodies?.(ids, id); return; }
  // Pattern > Components: the row picks (or drops) the component.
  if (patternUI?.active && patternUI.pickComponent(id)) { render(editor.state); return; }
  if (sketchUI?.active || inspectUI?.active || combineSession || splitUI?.active || patternUI?.active || planeSession || editor.state.draft || editor.state.pending || current().state.phase !== 'idle') return;
  setBodySelection(ids, ids.length ? [id] : []);
}
export function setBodySelection(next, components = []) {
  sketchUI?.clearProfileSelection();
  setSelectionList(next);
  setSelectedComponentIds(components);
  if (next.length) { setSelectedKeys([]); setPreselectKey(null); setSelectedEdgeKeys([]); setPreselectEdgeKey(null); setSelectedVertexKeys([]); setSelectedSketchKeys([]); } // a Browser pick starts a fresh selection
  syncMoveSelection();
  render(editor.state);
}
