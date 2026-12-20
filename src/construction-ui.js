// Construction planes, axes and points (Construct ▸ …): their panel, the references picked for them, their gizmo and labels, and
// their Browser rows. main.js calls installConstructionUI() where these listeners used to be registered.
import { constructCandidate } from './construct-scene.js';
import { publishedMarks } from './construction-picks.js';
import { createConstructionTool } from './construction-tool.js';
import { circleReference, cylinderReference, edgeReference, isConstruction, planeAnchor, planeHandle, referenceGeometry, referenceLabel, vertexReference } from './construction.js';
import { describeFeature, isPlane, resolveFeatures } from './document.js';
import { storedFaceName } from './face-names.js';
import { resolveSelection } from './face-selection.js';
import { frameOf, planePoint, samePlane } from './frames.js';
import { modelFocus } from './mesh-bounds.js';
import { showPanelMessage } from './messages.js';
import { snapshotName } from './move-pick.js';
import { planeValueName, rememberedText } from './remembered-values.js';
import { selectedEdgeRecords } from './round-ui.js';
import { displayName, featuresBefore, geometryFeatures, previewDocument, timelinePositionOf } from './timeline-view.js';
import { container } from './app-elements.js';
import { closeMenu } from './app-hooks.js';
import { createUI, displayedMesh, editor, formUI, insertUI, inspectUI, kernelState, modifyUI, moveSession, patternUI, planeSession, setHighlighted, setNotice, setPlaneSession, sketchUI, splitUI, viewport } from './app-state.js';
import { selectedKeys, selectedPlaneId, setPreselectEdgeKey, setPreselectKey, setSelectedEdgeKeys, setSelectedKeys, setSelectedPlaneId, setSelectionList } from './selection-state.js';
import { candidateMove } from './move-ui.js';
import { renderGizmoField } from './typed-handles.js';
import { planeLineText } from './message-routing.js';
import { canStartCommand } from './command-flow-ui.js';
import { clearExtraSelection } from './canvas-selection.js';
import { current, setInput } from './primitive-ui.js';
import { cancelAll, choosePlane, confirm } from './command-lifecycle.js';
import { render } from './render.js';
const $ = (selector) => document.querySelector(selector);
const planeError = $('#plane-error');
const EDGE_PICK_PX = 7;
export const planeButton = $('#tool-plane');
const planePanel = $('#plane-panel');
const planeTitle = $('#plane-title');
const planeMethod = $('#plane-method');
const planeSlotRows = [...planePanel.querySelectorAll('.slot-row')];
const planeSlots = [0, 1, 2].map((index) => ({ label: $(`#plane-slot-label-${index}`), button: $(`#plane-slot-${index}`), clear: $(`#plane-slot-clear-${index}`) }));
const planeValueRow = $('#plane-value-row');
const planeValueLabel = $('#plane-value-label');
export const planeValue = $('#plane-value');
const planeOptionRow = $('#plane-option-row');
const planeOption = $('#plane-option');
const planeValueUnit = $('#plane-value-unit');
const planeOk = $('#plane-ok');
const planeCancel = $('#plane-cancel');
export const planeGizmoHost = $('#plane-gizmo');
const planeLabelHost = $('#plane-labels');
const constructionRow = $('#browser-construction');
// Construction planes. The tool (pure) holds the method, the picked references and the number;
// `planeSession` is the open command: { hasDraft, drag, hover }. Until every required reference is picked
// there is no editor draft (nothing to preview); afterwards the draft in the editor is the `plane` feature.
// `hiddenPlanes` is a view setting (Browser eye), never part of history.
export const planeToolState = createConstructionTool();
export let planeGizmo;
export function setPlaneGizmo(value) { planeGizmo = value; }
export let planeGizmoState = { center: null, frame: null };
export function setPlaneGizmoState(value) { planeGizmoState = value; }
let planeLabelState = { labels: [], dots: [] };
export let hiddenPlanes = new Set();
export function setHiddenPlanes(value) { hiddenPlanes = value; }
export let hoverPlaneId = null;
export function setHoverPlaneId(value) { hoverPlaneId = value; }
let constructionSignature = '';
let resolvedCache = [];
export let lastLivePlane = null;
export function setLastLivePlane(value) { lastLivePlane = value; }
// ---- Construction planes ----------------------------------------------------------------
// Construct ▸ pick a type, then pick each reference (a plane, face, edge, axis, vertex or cylinder)
// in the viewport or Browser, in any order. When the references are complete the plane becomes a
// provisional timeline feature: drag its arrow or arc, or type the number; Enter makes it one Undo
// step, Esc discards it. Planes are shown amber, can be hidden from the Browser, and can be used as
// the support of a Box or Cylinder and as the reference of later planes.
// Resolved features of a feature list from the editor state, remembered by the identity of the list's features: the editor's
// features are immutable (editor.js), so the same features resolve the same way. A few lists are kept, because one render asks
// for several (the accepted geometry, what sits before an edited step, the previewed document). `null` when it cannot resolve.
function sameFeatures(a, b) { return a === b || (a.length === b.length && a.every((feature, index) => feature === b[index])); }
function resolvedOrNull(features) {
  let entry = resolvedCache.find((item) => sameFeatures(item.features, features));
  if (!entry) {
    let value = null;
    try { value = resolveFeatures(features); } catch { value = null; }
    entry = { features, value };
    resolvedCache = [entry, ...resolvedCache.slice(0, 3)];
  }
  return entry.value;
}
export function resolvedDocument(features) { return resolvedOrNull(features) ?? []; }
// The previewed document resolved (previewDocument), or the accepted geometry when there is no preview or it cannot resolve.
export function resolvedPreview(state) { return (state.previewFeature ? resolvedOrNull(previewDocument(state)) : null) ?? resolvedDocument(geometryFeatures(state)); }
// What a plane under construction can refer to: every feature before it.
function planeContext(state) {
  // Only geometry that is in the model at that point: nothing after the marker, suppressed or broken.
  const before = resolvedDocument(featuresBefore(state, planeToolState.state.index ?? Infinity));
  return { before, ids: new Set(state.features.map(({ id }) => id)) };
}
function planeLabel(feature) { return describeFeature(feature).replace(/^Plane · /, ''); }
export function candidatePlane() {
  const draft = editor.state.draft;
  return isConstruction(draft) ? planeToolState.toFeature(draft.id) : null;
}
// What a click would pick for the wanted reference kind at the pointer: { kind, ref, hover }.
function planeCandidateFor(kind, event, state) {
  const { before } = planeContext(state);
  const x = event.clientX;
  const y = event.clientY;
  // Construction axes and points, sketch geometry, curved faces, circles of any body and points on faces (construct-scene.js).
  const extra = viewport && constructCandidate(kind, event, {
    viewport, before, editing: planeToolState.state.id, pickEdge: (px, py) => viewport.pickEdge(px, py, EDGE_PICK_PX), mesh: displayedMesh ?? state.mesh,
    resolvePlane: (ref) => { try { return resolveFeatures([...before, { id: '__probe', type: 'plane', method: 'offset', support: ref, distance: 0 }]).at(-1).plane; } catch { return null; } },
  });
  if (extra) return extra;
  if (['center', 'revolved', 'facepoint'].includes(kind)) return null;
  if (kind === 'plane') {
    const pick = viewport.pickSupport(x, y);
    if (!pick) return null;
    if (pick.kind === 'origin') return { kind, ref: { origin: pick.name }, hover: { origin: pick.name } };
    if (pick.kind === 'construction') return { kind, ref: { construction: pick.id }, hover: { construction: pick.id } };
    return { kind, ref: pick.face.ref ? { face: pick.face.ref } : { frame: pick.face.plane }, name: pick.face.ref ? null : storedFaceName(pick.face.name, pick.face.body), hover: { face: pick.face } };
  }
  // A snapshot of a named edge or vertex stores its persistent name beside it (move-pick.js snapshotName; the step's `refNames`).
  const mesh = displayedMesh ?? state.mesh;
  const named = (candidate, where) => { const name = snapshotName(mesh, candidate.ref, where); return name ? { ...candidate, name } : candidate; };
  if (kind === 'line') {
    const edge = viewport.pickEdge(x, y, EDGE_PICK_PX);
    if (edge && edge.points.length === 6) return named({ kind, ref: edgeReference(edge.a, edge.b, before, { moved: edge.moved }), hover: { edge } }, { edge });
    const axis = viewport.pickAxis(x, y);
    return axis ? { kind, ref: { axis }, hover: { ref: { axis } } } : null;
  }
  if (kind === 'point') {
    const vertex = viewport.pickVertex(x, y);
    return vertex ? named({ kind, ref: vertexReference(vertex.point, before, { moved: vertex.moved }), hover: { point: vertex.point } }, { body: vertex.body }) : null;
  }
  if (kind === 'path') {
    const edge = viewport.pickEdge(x, y, EDGE_PICK_PX);
    if (!edge) return null;
    if (edge.points.length === 6) return named({ kind, ref: edgeReference(edge.a, edge.b, before, { moved: edge.moved }), hover: { edge } }, { edge });
    const circle = edge.moved ? null : circleReference(edge.points, before);
    return circle ? { kind, ref: circle, hover: { edge } } : null;
  }
  if (kind === 'cylinder') {
    const face = viewport.pickFace(x, y);
    if (!face || face.plane || face.moved) return null;
    const point = viewport.pickPoint(x, y);
    const ref = point && cylinderReference(point, before);
    return ref ? { kind, ref, hover: { face } } : null;
  }
  return null;
}
export function planeCandidate(event, state) {
  const wanted = planeToolState.wants();
  if (!wanted) return null;
  for (const kind of [wanted, ...planeToolState.wantsAny().filter((other) => other !== wanted)]) {
    const candidate = planeCandidateFor(kind, event, state);
    if (candidate) return candidate;
  }
  return null;
}
// Highlights for the references chosen so far and for the candidate under the pointer.
export function planeEffects(state, mesh) {
  const ctx = planeContext(state);
  const half = modelFocus(state.mesh).size / 2;
  const accepted = mesh === state.mesh;
  const fx = { tint: [], hoverFace: null, lines: [], hoverLines: [], dots: [], originPlane: null, constructionIds: new Set(), hoverConstruction: null, hoverOrigin: null };
  const facesOf = (ref) => (accepted ? (state.mesh?.faces ?? []).filter((face) => (ref.face
    ? face.ref && face.ref.feature === ref.face.feature && face.ref.normal === ref.face.normal
    : face.plane && samePlane(face.plane, ref.frame))) : []);
  for (const { ref: picked, kind } of planeToolState.state.slots) {
    if (!picked) continue;
    // A point on a face shows its face (or plane) and a dot where it was clicked.
    const ref = kind === 'facepoint' ? picked.plane : picked;
    if (kind === 'facepoint') { try { const plane = resolveFeatures([...ctx.before, { id: '__probe', type: 'plane', method: 'offset', support: ref, distance: 0 }]).at(-1).plane; fx.dots.push({ point: planePoint(plane, picked.at[0], picked.at[1], 0), kind: 'chosen' }); } catch { /* not drawn */ } }
    if (ref.origin) fx.originPlane = fx.originPlane ?? ref.origin;
    else if (ref.construction) fx.constructionIds.add(ref.construction);
    else if (ref.face || ref.frame) fx.tint.push(...facesOf(ref));
    else {
      const geometry = referenceGeometry(ref, ctx, half);
      if (geometry?.points) fx.lines.push(geometry.points);
      if (geometry?.point) fx.dots.push({ point: geometry.point, kind: 'chosen' });
    }
  }
  const hover = planeSession?.hover?.hover;
  if (hover && !planeSession.drag) {
    if (hover.origin) fx.hoverOrigin = hover.origin;
    else if (hover.construction) fx.hoverConstruction = hover.construction;
    else if (hover.face) fx.hoverFace = accepted ? hover.face : null;
    else if (hover.edge) fx.hoverLines.push(hover.edge.points);
    else if (hover.ref) { const geometry = referenceGeometry(hover.ref, ctx, half); if (geometry?.points) fx.hoverLines.push(geometry.points); }
    else if (hover.samples) fx.hoverLines.push(hover.samples);
    else if (hover.point) fx.dots.push({ point: hover.point, kind: 'pre' });
  }
  return fx;
}
// The amber patches to draw: every visible plane of the document, with the one being made or edited
// shown live (it replaces its accepted self while edited).
export function constructionScene(state, mesh, fx, support) {
  // Draw every dependent plane from the same successful preview that supplied the solid mesh (or the accepted reference geometry
  // when it cannot resolve). Never use the raw draft here: a failed reference/kernel replay must retain the last good scene.
  const resolved = resolvedPreview(state);
  const { focus, size } = modelFocus(mesh);
  const ids = new Set(state.features.map(({ id }) => id));
  const draftPlane = Boolean(planeSession) && state.draft?.type === 'plane';
  const items = [];
  const statusOf = (id) => (fx?.hoverConstruction === id || hoverPlaneId === id || support.hover === id ? 'hover'
    : selectedPlaneId === id || fx?.constructionIds.has(id) || support.chosen === id ? 'selected' : 'normal');
  resolved.forEach((feature, index) => {
    if (!isPlane(feature) || hiddenPlanes.has(feature.id) || (draftPlane && feature.id === state.draft.id)) return;
    items.push({ id: feature.id, plane: feature.plane, size, state: statusOf(feature.id), label: displayName(state.features, feature.id),
      center: planeAnchor(feature, { before: resolved.slice(0, index), ids }, focus) });
  });
  if (draftPlane) {
    const draft = state.previewFeature ?? (state.error ? lastLivePlane : state.draftResolved) ?? lastLivePlane;
    if (draft?.plane) {
      lastLivePlane = draft;
      const before = resolvedDocument(featuresBefore(state, state.draftIndex ?? Infinity));
      const position = timelinePositionOf(state);
      const withDraft = state.draftIndex === null ? [...state.features.slice(0, position), draft, ...state.features.slice(position)] : state.features.map((feature, index) => (index === state.draftIndex ? draft : feature));
      items.push({ id: draft.id, plane: draft.plane, size, state: 'live', center: planeAnchor(draft, { before, ids }, focus),
        label: `${displayName(withDraft, draft.id)} · ${planeLabel(draft)}` });
    }
  }
  return items;
}
function syncPlane() {
  const state = editor.state;
  const tool = planeToolState.state;
  if (planeSession.hasDraft) {
    const feature = candidatePlane();
    if (feature) void editor.preview(feature);
    else if (tool.index === null) { planeSession.hasDraft = false; lastLivePlane = null; editor.cancel(); }
    render(editor.state);
    return;
  }
  const feature = planeToolState.toFeature('draft');
  if (feature) {
    const { id, ...seed } = feature;
    if (editor.begin(seed)) {
      planeSession.hasDraft = true;
      void editor.preview(candidatePlane());
      render(editor.state);
      if (planeToolState.state.valueSpec) { planeValue.focus(); planeValue.select(); }
      return;
    }
  }
  render(state);
}
export function applyPlanePick(kind, ref, name = null) {
  const state = editor.state;
  if (!planeSession || state.pending || kernelState !== 'ready' || planeSession.drag) return false;
  if (!planeToolState.pick(kind, ref, name)) return false;
  planeSession.hover = null;
  syncPlane();
  return true;
}
function canStartPlane() {
  return canStartCommand({ skip: ['pattern'] });
}
// The current idle selection (one flat face, one edge, one construction plane) seeds the first matching slot.
function prefillPlane(state) {
  const [face, ...others] = resolveSelection(selectedKeys, state.mesh?.faces ?? []);
  if (face?.plane && !others.length) planeToolState.pick('plane', face.ref ? { face: face.ref } : { frame: face.plane }, face.ref ? null : storedFaceName(face.name, face.body));
  const edge = selectedEdgeRecords(state.mesh)[0];
  if (edge && edge.points.length === 6) {
    const ref = edgeReference(edge.a, edge.b, resolvedDocument(geometryFeatures(state)), { moved: edge.moved });
    const name = snapshotName(state.mesh, ref, { edge });
    if (!planeToolState.pick('line', ref, name)) planeToolState.pick('path', ref, name);
  }
  if (selectedPlaneId) {
    const type = geometryFeatures(state).find((feature) => feature.id === selectedPlaneId)?.type;
    planeToolState.pick(type === 'axis' ? 'line' : type === 'point' ? 'point' : 'plane', { construction: selectedPlaneId });
  }
}
// A new plane, axis or point takes the value last committed for its method (remembered.js), else the method's own default.
function rememberedPlaneValue() {
  const tool = planeToolState.state;
  if (!tool.valueSpec || tool.index !== null) return;
  const unit = tool.valueSpec.unit === 'deg' ? 'deg' : tool.valueSpec.unit === 'mm' ? 'mm' : '';
  const text = rememberedText(planeValueName(tool.method, tool.optionSpec ? tool.option : null), '', { unit });
  if (text) planeToolState.setValue(text);
}
function startPlane(method) {
  closeMenu();
  if (!canStartPlane()) return;
  planeToolState.start(method);
  rememberedPlaneValue();
  setPlaneSession({ hasDraft: false, drag: null, hover: null });
  const state = editor.state;
  prefillPlane(state);
  setSelectedKeys([]);
  setSelectedEdgeKeys([]);
  setSelectionList([]);
  setPreselectKey(null);
  setPreselectEdgeKey(null);
  setSelectedPlaneId(null);
  setNotice('');
  setHighlighted(undefined);
  syncPlane();
}
export function editPlane(index) {
  const state = editor.state;
  const feature = state.features[index];
  if (!isConstruction(feature) || !canStartPlane()) return;
  planeToolState.load(feature, index);
  setPlaneSession({ hasDraft: false, drag: null, hover: null });
  setSelectedKeys([]);
  setSelectedEdgeKeys([]);
  setSelectionList([]);
  setSelectedPlaneId(null);
  if (!editor.begin(null, index)) { setPlaneSession(null); planeToolState.cancel(); return; }
  planeSession.hasDraft = true;
  setHighlighted(undefined);
  render(editor.state);
  if (planeToolState.state.valueSpec) { planeValue.focus(); planeValue.select(); }
}
function clickPlaneRow(id) {
  const state = editor.state;
  const rowType = geometryFeatures(state).find((feature) => feature.id === id)?.type;
  // A construction axis or point row goes to whichever field of the running command takes an axis or a point.
  if (rowType === 'axis' || rowType === 'point') {
    const wanted = rowType === 'axis' ? 'line' : 'point';
    // Move's reference fields (rotation axis, from / to points) take the row as a construction reference.
    if (moveSession?.phase === 'edit' && moveSession.field && !editor.state.pending) {
      const wantAxis = moveSession.field === 'axis';
      if (wantAxis !== (rowType === 'axis')) return;
      const mark = publishedMarks().find((item) => item.id === id);
      if (!mark) return;
      const dir = wantAxis ? mark.b.map((value, axis) => value - mark.a[axis]) : null;
      moveSession[moveSession.field] = wantAxis
        ? { kind: 'construction-axis', construction: id, at: { point: [...mark.a], dir: dir.map((value) => value / Math.hypot(...dir)) } }
        : { kind: 'construction-point', construction: id, at: [...mark.point] };
      moveSession.field = moveSession.field === 'from' && moveSession.type === 'point' && !moveSession.to ? 'to' : null;
      moveSession.notice = '';
      void editor.preview(candidateMove());
      render(editor.state);
      return;
    }
    for (const ui of [splitUI, modifyUI, formUI, createUI, patternUI]) if (ui?.active && typeof ui.pickConstructionRow === 'function') { if (ui.pickConstructionRow(id, rowType)) render(editor.state); return; }
    if (planeSession) { if (planeToolState.wantsAny().includes(wanted) && id !== planeToolState.state.id) applyPlanePick(wanted, { construction: id }); return; }
    if (inspectUI?.active && typeof inspectUI.pickConstructionRow === 'function') { inspectUI.pickConstructionRow(id); return; }
    if (state.draft || state.pending) return;
    setSelectedPlaneId(selectedPlaneId === id ? null : id);
    setSelectedKeys([]); setSelectedEdgeKeys([]); setSelectionList([]);
    clearExtraSelection();
    render(state);
    return;
  }
  if (insertUI?.active) { if (insertUI.pickPlaneRow({ construction: id })) render(editor.state); return; }
  if (splitUI?.active) { splitUI.pickPlaneRow({ construction: id }); return; }
  if (modifyUI?.active) { modifyUI.pickPlaneRow({ construction: id }); return; }
  if (formUI?.active) { formUI.pickPlaneRow({ construction: id }); return; }
  if (createUI?.active) { createUI.pickPlaneRow({ construction: id }); return; }
  if (planeSession && planeToolState.wantsAny().includes('plane')) { applyPlanePick('plane', { construction: id }); return; }
  if (current().state.phase === 'plane' || sketchUI?.planePicking) {
    const plane = resolvedDocument(geometryFeatures(state)).find((feature) => feature.id === id)?.plane;
    if (plane) choosePlane({ plane, placement: { construction: id } });
    return;
  }
  if (planeSession || state.draft || state.pending) return;
  setSelectedPlaneId(selectedPlaneId === id ? null : id);
  setSelectedKeys([]);
  setSelectedEdgeKeys([]);
  setSelectionList([]);
  clearExtraSelection();
  render(state);
}
// Browser ▸ Construction: one row per plane, axis and point, an eye to show or hide it (view only, no history); double-click
// (or F2 on the row) renames it as the timeline does.
export function renderConstruction(state) {
  const items = geometryFeatures(state).filter(isConstruction);
  constructionRow.hidden = items.length === 0;
  const names = items.map(({ id, type }) => [id, type, displayName(state.features, id), hiddenPlanes.has(id), selectedPlaneId === id]);
  // Selection changes only an attribute: the rows stay, so a double-click (rename) lands on the row it started on.
  const signature = JSON.stringify(names.map((item) => item.slice(0, 4)));
  for (const button of document.querySelectorAll('.cplane-row .plane-row')) button.dataset.selected = String(selectedPlaneId === button.dataset.planeId);
  if (signature === constructionSignature) return;
  constructionSignature = signature;
  document.querySelectorAll('.cplane-row').forEach((row) => row.remove());
  let after = constructionRow;
  const icons = { plane: 'i-plane', axis: 'i-axis', point: 'i-cpoint' };
  for (const [id, type, name, hidden, selected] of names) {
    const row = document.createElement('li');
    row.className = 'tree-row depth-2 cplane-row';
    row.dataset.plane = id;
    row.dataset.kind = type;
    const eye = document.createElement('button');
    eye.className = 'eye-button';
    eye.type = 'button';
    eye.setAttribute('aria-pressed', String(!hidden));
    eye.setAttribute('aria-label', `${name} visibility`);
    eye.title = `Show or hide ${name}`;
    eye.innerHTML = '<svg class="icon" aria-hidden="true"><use href="#i-eye" /></svg>';
    eye.addEventListener('click', () => {
      if (hiddenPlanes.has(id)) hiddenPlanes.delete(id); else hiddenPlanes.add(id);
      render(editor.state);
    });
    const button = document.createElement('button');
    button.className = 'plane-row';
    button.type = 'button';
    button.dataset.planeId = id;
    button.dataset.hidden = String(hidden);
    button.dataset.selected = String(selected);
    button.innerHTML = `<svg class="icon" aria-hidden="true"><use href="#${icons[type]}" /></svg>`;
    const label = document.createElement('span');
    label.className = 'row-label';
    label.textContent = name;
    button.append(label);
    button.title = `${name}: click to select or use it; double-click or F2 to rename`;
    button.addEventListener('click', () => clickPlaneRow(id));
    const rename = () => renameBrowserRow(row, button, id, name);
    button.addEventListener('dblclick', (event) => { event.preventDefault(); rename(); });
    button.addEventListener('keydown', (event) => { if (event.key === 'F2') { event.preventDefault(); event.stopPropagation(); rename(); } });
    row.append(eye, button);
    after.after(row);
    after = row;
  }
}
// Inline rename of a Browser row (construction geometry, canvases, decals): the same undoable rename as the timeline's.
export function renameBrowserRow(row, button, id, name) {
  const state = editor.state;
  if (state.pending || state.draft) return;
  const index = state.features.findIndex((feature) => feature.id === id);
  if (index < 0) return;
  const input = document.createElement('input');
  input.className = 'browser-rename';
  input.value = name;
  input.setAttribute('aria-label', `Rename ${name}`);
  button.hidden = true;
  row.append(input);
  input.focus();
  input.select();
  let done = false;
  const finish = (commit) => {
    if (done) return;
    done = true;
    const value = input.value.trim();
    input.remove();
    button.hidden = false;
    constructionSignature = '';
    if (commit && value && value !== name) void editor.renameFeature(index, value.slice(0, 160));
    else render(editor.state);
  };
  input.addEventListener('keydown', (event) => {
    event.stopPropagation();
    if (event.key === 'Enter') { event.preventDefault(); finish(true); }
    if (event.key === 'Escape') { event.preventDefault(); finish(false); }
  });
  input.addEventListener('blur', () => finish(true));
}
function refName(state) { return (id) => displayName(state.features, id); }
export function renderPlane(state, { unavailable, fx, items }) {
  const draftPlane = Boolean(planeSession) && isConstruction(state.draft);
  planePanel.hidden = !planeSession;
  planeButton.setAttribute('aria-pressed', String(Boolean(planeSession)));
  const tool = planeToolState.state;
  if (planeSession) {
    planeTitle.textContent = tool.label.toUpperCase();
    planePanel.dataset.method = tool.method;
    planeMethod.value = tool.method;
    planeMethod.disabled = tool.index !== null || state.pending || unavailable;
    planeSlotRows.forEach((row, index) => {
      const slot = tool.slots[index];
      row.hidden = !slot;
      if (!slot) return;
      const { label, button, clear } = planeSlots[index];
      label.textContent = slot.label;
      button.textContent = referenceLabel(slot.ref, refName(state), (id) => state.features.find((feature) => feature.id === id)?.type);
      button.dataset.active = String(tool.active === index);
      button.dataset.filled = String(Boolean(slot.ref));
      button.disabled = state.pending || unavailable;
      clear.setAttribute('aria-label', `Clear ${slot.label}`);
      clear.hidden = !slot.ref || (tool.index !== null && !slot.optional) || state.pending;
    });
    const spec = tool.valueSpec;
    planeValueRow.hidden = !spec;
    if (spec) {
      planeValueLabel.textContent = spec.label;
      planeValueUnit.textContent = spec.unit;
      planeValue.setAttribute('aria-label', `Construction ${spec.label}`);
      setInput(planeValue, tool.value);
      planeValue.readOnly = !draftPlane || state.pending || unavailable || Boolean(planeSession.drag);
      planeValue.setAttribute('aria-invalid', String(Boolean(state.error) && draftPlane));
    }
  } else {
    setInput(planeValue, '');
  }
  // Point Along Path: proportional or physical distance.
  const optionSpec = planeSession ? tool.optionSpec : null;
  planeOptionRow.hidden = !optionSpec;
  if (optionSpec) {
    if (planeOption.value !== tool.option) planeOption.value = tool.option;
    planeOption.disabled = state.pending || unavailable;
  }
  planePanel.setAttribute('aria-label', planeSession ? `Construction ${tool.result}` : 'Construction geometry');
  planeOk.disabled = !draftPlane || state.pending || unavailable;
  showPanelMessage(planeError, planeLineText(state), { command: state.draft?.type ?? 'plane' });
  // Arrow (distance, position along a line) or arc (angle, position round a circle) for the live plane.
  let handle = null;
  if (draftPlane && state.draftResolved?.type === 'plane') {
    const ids = new Set(state.features.map(({ id }) => id));
    handle = planeHandle(state.draftResolved, { before: resolvedDocument(featuresBefore(state, state.draftIndex ?? Infinity)), ids }, modelFocus(state.mesh).focus);
  }
  planeGizmoState = handle
    ? { center: handle.center, frame: handle.frame, only: handle.type === 'push' ? 'push' : 'tilt', tiltStart: handle.tiltStart ?? null, disabled: state.pending || unavailable }
    : { center: null, frame: null };
  if (planeSession) planeSession.handle = handle;
  planeGizmo?.update(planeGizmoState);
  renderGizmoField();
  planeLabelState = {
    labels: items.map(({ id, label, state: status, center, size, plane }) => {
      const { up } = frameOf(plane);
      return { id, text: label, state: status, point: center.map((value, axis) => value - up[axis] * size * 0.42) };
    }),
    dots: fx?.dots ?? [],
  };
}
// Names float over their planes; picked and hovered vertices get a dot. Reused elements, no churn.
export function placePlaneLabels() {
  const { labels, dots } = planeLabelState;
  // Nothing to float and nothing left from before (every frame outside the plane command, a round drag's included): no queries,
  // no layout reads.
  if (!labels.length && !dots.length && !planeLabelHost.firstElementChild) return;
  const area = { width: container.clientWidth, height: container.clientHeight };
  const sync = (selector, wanted, build) => {
    const existing = [...planeLabelHost.querySelectorAll(selector)];
    while (existing.length > wanted) existing.pop().remove();
    while (existing.length < wanted) { const element = build(); planeLabelHost.append(element); existing.push(element); }
    return existing;
  };
  sync('.plane-label', labels.length, () => Object.assign(document.createElement('span'), { className: 'plane-label' })).forEach((element, index) => {
    const { id, text, state: status, point } = labels[index];
    const at = viewport.project(point);
    element.hidden = !at.visible;
    if (element.textContent !== text) element.textContent = text;
    element.dataset.state = status;
    element.dataset.plane = id;
    element.style.left = `${Math.max(40, Math.min(area.width - 40, at.x))}px`;
    element.style.top = `${Math.max(12, Math.min(area.height - 12, at.y))}px`;
  });
  sync('.pick-dot', dots.length, () => Object.assign(document.createElement('span'), { className: 'pick-dot' })).forEach((element, index) => {
    const at = viewport.project(dots[index].point);
    element.hidden = !at.visible;
    element.dataset.kind = dots[index].kind === 'pre' ? 'pre' : 'chosen';
    element.style.left = `${at.x}px`;
    element.style.top = `${at.y}px`;
  });
}
export function installConstructionUI({ constructItems }) {
  constructItems.forEach((item) => item.addEventListener('click', () => startPlane(item.dataset.method)));
  planeButton.addEventListener('click', () => startPlane('offset'));

  planeOk.addEventListener('click', () => { void confirm(); });
  planeCancel.addEventListener('click', cancelAll);
  planeMethod.addEventListener('change', () => {
    if (!planeSession || planeToolState.state.index !== null || editor.state.pending) return;
    if (!planeToolState.setMethod(planeMethod.value)) return;
    rememberedPlaneValue();
    if (planeSession.hasDraft) { planeSession.hasDraft = false; lastLivePlane = null; editor.cancel(); }
    planeSession.hover = null;
    render(editor.state);
  });
  planeOption.addEventListener('change', () => {
    if (!planeSession || editor.state.pending) return;
    if (!planeToolState.setOption(planeOption.value)) return;
    rememberedPlaneValue();
    const feature = candidatePlane();
    if (feature) void editor.preview(feature);
    render(editor.state);
  });
  planeValue.addEventListener('input', () => {
    if (!planeSession || editor.state.pending) return;
    planeToolState.setValue(planeValue.value);
    const feature = candidatePlane();
    if (feature) void editor.preview(feature);
  });
  planeSlots.forEach(({ button, clear }, index) => {
    button.addEventListener('click', () => {
      if (!planeSession || editor.state.pending) return;
      if (planeToolState.setActive(index)) render(editor.state);
    });
    clear.addEventListener('click', () => {
      if (!planeSession || editor.state.pending) return;
      planeToolState.clear(index);
      syncPlane();
    });
  });
}
