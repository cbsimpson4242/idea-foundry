// Idle selection on the canvas and in the Browser rows: face, edge, vertex, body, component and sketch picks, stepping through
// overlapping items, the rubber-band box, double-click chains, and what hover highlights.
import { componentRows } from './component-model.js';
import { pickMark } from './construction-picks.js';
import { isDisplayFeature } from './display-features.js';
import { isRound } from './document.js';
import { tangentChain } from './edge-chain.js';
import { extrudeEmpty } from './extrude-ui.js';
import { faceChainKeys } from './face-chain.js';
import { faceKey, resolveSelection } from './face-selection.js';
import { tally } from './frame-counters.js';
import { FACE_NAMES } from './frames.js';
import { kernel } from './open-documents.js';
import { edgeClickAt, editRound, setLastEdgeClick } from './round-ui.js';
import { facesOfBodies, gatherBoxItems, gatherCandidates } from './select-pick.js';
import { boxSelect, candidateStack, chooseCandidate, cycleNext, defaultSelectOptions, emptySelection, kindEnabled, mergeSelection, pickId, selectableEdges } from './selection.js';
import { displayName, geometryFeatures } from './timeline-view.js';
import { container } from './app-elements.js';
import { activeDocument, relativePoint } from './app-hooks.js';
import { alignUI, appearanceUI, assembleUI, assetUI, combineSession, createUI, displayedMesh, drawingUI, edgeLayer, editor, extrudeSession, faceSession, formUI, insertUI, inspectUI, libraryUI, materialUI, modifyUI, moveSession, patternUI, planeSession, roundSession, setNotice, setPressPullArmed, shellSession, sketchUI, solidAnalysisUI, splitUI, viewport } from './app-state.js';
import { assignSelection, cycleMemory, preselectEdgeKey, preselectKey, selectedComponentIds, selectedEdgeKeys, selectedKeys, selectedPlaneId, selectedSketchKeys, selectedVertexKeys, selection, selectionSignature, setCycleMemory, setSelectedComponentIds, setSelectedEdgeKeys, setSelectedKeys, setSelectedPlaneId, setSelectedSketchKeys, setSelectedVertexKeys, setSelectionList, setSelectionSignature } from './selection-state.js';
import { current } from './primitive-ui.js';
import { render } from './render.js';
// Idle face selection: keys of selected faces, the face under the pointer, and the left
// press that may become a selection click (a drag past a few pixels is not a click).
// The other selectable kinds (selectedKeys are faces, selectedEdgeKeys edges, `selection` bodies): vertices by key, components by
// id (their bodies are also in `selection`), sketch curves by `sketch|entity`. `preselectOther` is the vertex, body, component or
// sketch curve under the pointer or a Browser row (or the bodies of a Bill of Materials row); `cycleMemory` remembers a select-through step; `selectView` is what picks read.
export let preselectOther = null;
export function setPreselectOther(value) { preselectOther = value; }
// What the last render worked out that hover does not change (see renderHover), or null before the first render.
export let hoverContext = null;
export function setHoverContext(value) { hoverContext = value; }
let edgeHoverShown = null;
// The last plain or Shift click that took an edge or a face ({ id, x, y, time, mesh }): a second click on that entity soon after, at
// the same spot, is a double-click and selects its tangent chain (edge-chain.js for edges; the kernel's smooth face adjacency, through
// face-chain.js, for faces). `faceChainAsk` is the face chain the kernel is working out ({ mesh, before }), so a newer click, a model
// change or a selection change drops a late answer; `faceChainCount` numbers the answers for the `data-face-chain` hook.
let lastChainClick = null;
let faceChainAsk = null;
let faceChainCount = 0;
const DOUBLE_CLICK_MS = 400;
const DOUBLE_CLICK_PX = 4;
// How far a right press may move and still be a click (Fillet accepts on a right click).
export const RIGHT_CLICK_PX = 5;
export let selectUI;
export function setSelectUI(value) { selectUI = value; }
export let selectView = { mesh: null, assembly: null };
export function setSelectView(value) { selectView = value; }
export let edgeLayerState = { selected: [], preselect: [] };
export function setEdgeLayerState(value) { edgeLayerState = value; }
// ---- Face selection ------------------------------------------------------------
export const bodyName = (state, id) => {
  const index = (state.mesh?.bodies ?? []).findIndex((body) => body.id === id);
  return index < 0 ? 'Body' : `Body${index + 1}`;
};
// Read-only hook text, e.g. "Body2 +z" or "Body1 curved".
export const describeFace = (face, state) => `${bodyName(state, face.body)} ${face.kind === 'mesh' ? `mesh group ${face.meshGroup}` : face.normal || (face.plane ? 'flat' : 'curved')}`;
export function selectionText(faces, state) {
  if (faces.length > 1) return `${faces.length} faces selected · Ctrl/Shift+click adds or removes · Esc clears`;
  const [face] = faces;
  if (face.kind === 'mesh') return `1 face selected · Mesh face group ${face.meshGroup} · ${bodyName(state, face.body)} · Esc clears`;
  const name = FACE_NAMES[face.normal];
  const what = name ? `${name[0].toUpperCase()}${name.slice(1)} face` : face.plane ? 'Flat face' : 'Curved face';
  const owner = face.ref ? ` of ${displayName(state.features, face.ref.feature)}` : '';
  return `1 face selected · ${what}${owner} · ${bodyName(state, face.body)} · Esc clears`;
}
// Faces are selectable whenever no command or edit session is running.
export const pickingAllowed = (state) => !sketchUI?.active && current().state.phase === 'idle' && !state.draft && !state.pending && !moveSession && !faceSession && !extrudeSession && !extrudeEmpty && !roundSession && !combineSession && !shellSession && !splitUI?.active && !modifyUI?.active && !formUI?.active && !createUI?.active && !planeSession && !inspectUI?.active && !solidAnalysisUI?.active && !assetUI?.active && !libraryUI?.active && !patternUI?.active && !alignUI?.active && !assembleUI?.active && !appearanceUI?.armed && !materialUI?.armed && !insertUI?.active && !drawingUI?.active;
export const selectionAllowed = (state) => pickingAllowed(state) && Boolean(state.mesh);
export const clearExtraSelection = () => { setSelectedVertexKeys([]); setSelectedComponentIds([]); setSelectedSketchKeys([]); preselectOther = null; };
function setSelection(keys) {
  sketchUI?.clearProfileSelection();
  setSelectedKeys(keys);
  setNotice('');
  if (keys.length) { setSelectionList([]); setSelectedEdgeKeys([]); setSelectedPlaneId(null); clearExtraSelection(); }
  render(editor.state);
}

// ---- Unified selection: click, step through overlapping items, rubber-band box ----------------
// One selection spans bodies, components, faces, edges, vertices and sketch curves, filtered by the select bar. A plain click or box
// replaces it; Ctrl/Shift+click toggles one entity; Shift+box adds and Ctrl+box toggles; Alt+click (or the Through filter's repeated
// click at one spot) walks the overlapping entities front to back; an empty click or Esc clears.
export const currentSelection = () => ({ body: selection, component: selectedComponentIds, face: selectedKeys, edge: selectedEdgeKeys, vertex: selectedVertexKeys, sketch: selectedSketchKeys });
export const shownBodyIds = () => (selectView.mesh?.bodies ?? []).map(({ id }) => id);
const bodiesOfComponent = (id) => (selectView.assembly ? componentRows(selectView.assembly, shownBodyIds()).find((row) => row.id === id)?.bodies ?? [] : []);
export function commitSelection(next) {
  sketchUI?.clearProfileSelection();
  assignSelection(next);
  setSelectedPlaneId(null);
  setNotice('');
  render(editor.state);
}
export function clearAllSelection() {
  setPressPullArmed(false);
  sketchUI?.clearProfileSelection();
  setSelectedKeys([]);
  setSelectedEdgeKeys([]);
  setSelectionList([]);
  setSelectedPlaneId(null);
  insertUI?.select(null);
  clearExtraSelection();
  setCycleMemory(null);
  setNotice('');
  render(editor.state);
}
// A component pick selects the component and, with it, all of its bodies; the other kinds merge as they are.
export function applyPicks(picks, mode) {
  const before = currentSelection();
  const next = mergeSelection(before, picks.filter((pick) => pick.kind !== 'component'), mode);
  for (const { key } of picks.filter((pick) => pick.kind === 'component')) {
    const bodies = bodiesOfComponent(key);
    const on = mode === 'toggle' ? !before.component.includes(key) : true;
    if (on) {
      if (!next.component.includes(key)) next.component = [...next.component, key];
      next.body = [...new Set([...next.body, ...bodies])];
    } else {
      next.component = next.component.filter((id) => id !== key);
      next.body = next.body.filter((body) => !bodies.includes(body));
    }
  }
  return next;
}
export const atEvent = (event) => ({ clientX: event.clientX, clientY: event.clientY, ...relativePoint(event) });
export const selectOptions = () => selectUI?.options ?? defaultSelectOptions();
export const selectionCandidates = (at, { stack = false } = {}) => gatherCandidates({ viewport, mesh: selectView.mesh, assembly: selectView.assembly, sketch: sketchUI?.idleGeometry() ?? [], options: selectOptions(), at, stack });
export const chooseAt = (event) => chooseCandidate(selectionCandidates(atEvent(event)), selectOptions());
// The reference item the Select tool takes when nothing else is under the pointer: a construction axis or point, a Selectable canvas,
// then a construction plane (each behind its filter). -> feature id or null.
export function referenceAt(clientX, clientY) {
  const options = selectOptions();
  if (kindEnabled(options, 'construction')) { const mark = pickMark(clientX, clientY); if (mark) return mark.id; }
  if (kindEnabled(options, 'canvas')) { const canvas = insertUI?.pickCanvas(clientX, clientY); if (canvas) return canvas; }
  if (!kindEnabled(options, 'construction')) return null;
  const support = viewport.pickSupport(clientX, clientY, {}); // nearest only: Shift here adds to the selection, it does not pick through bodies
  return support?.kind === 'construction' ? support.id : null;
}
export function onSelectClick(info) {
  const state = editor.state;
  if (!pickingAllowed(state)) return;
  const options = selectOptions();
  const at = { clientX: info.clientX, clientY: info.clientY, x: info.x, y: info.y };
  const previousClick = lastChainClick;
  lastChainClick = null;
  faceChainAsk = null;
  let choice;
  if (info.alt || options.through) {
    const stack = candidateStack(selectionCandidates(at, { stack: true }), options);
    const near = cycleMemory && Math.hypot(cycleMemory.x - at.x, cycleMemory.y - at.y) <= 4 ? cycleMemory : null;
    const step = cycleNext(stack, near, info.alt ? currentSelection() : emptySelection());
    choice = step.candidate;
    setCycleMemory(step.memory ? { ...step.memory, x: at.x, y: at.y } : null);
  } else {
    setCycleMemory(null);
    choice = chooseCandidate(selectionCandidates(at), options);
  }
  if (!choice) {
    // Nothing enabled is under the pointer: a construction plane, axis or point, or a Selectable canvas may be, otherwise it is an empty click.
    const reference = referenceAt(info.clientX, info.clientY);
    const isImage = reference && isDisplayFeature(geometryFeatures(state).find((feature) => feature.id === reference));
    if (isImage) { insertUI?.select(reference); setSelectedPlaneId(null); setSelectedKeys([]); setSelectedEdgeKeys([]); setSelectionList([]); clearExtraSelection(); render(editor.state); return; }
    if (reference) {
      setSelectedPlaneId(info.additive || selectedPlaneId !== reference ? reference : null);
      setSelectedKeys([]);
      setSelectedEdgeKeys([]);
      setSelectionList([]);
      clearExtraSelection();
      render(editor.state);
    } else if (!info.additive) clearAllSelection();
    return;
  }
  if (choice.kind === 'face' && choice.face.round && !info.additive && !info.alt && !options.through) {
    // A face a fillet or chamfer made reopens that round, handle and all.
    const owner = state.features.findIndex((feature) => feature.id === choice.face.round && isRound(feature));
    if (owner >= 0) { editRound(owner); return; }
  }
  const pick = { kind: choice.kind, key: choice.key };
  // Where an edge was clicked: a Fillet of it puts its handle there, as Plasticity does (round-handle.js nearestOnEdge).
  if (choice.kind === 'edge') setLastEdgeClick(edgeClickAt(selectableEdges(selectView.mesh).find((edge) => edge.key === choice.key), at));
  // Double-click on an edge or a face: the first click took it as usual, the second takes its tangent chain on the same body (Shift
  // adds it to the selection). Alt and Through steps and Ctrl toggles never chain: a repeated click there keeps its own meaning.
  if ((choice.kind === 'edge' || choice.kind === 'face') && !info.alt && !options.through && !info.toggle) {
    const now = performance.now();
    const again = previousClick && previousClick.id === pickId(pick) && previousClick.mesh === selectView.mesh && now - previousClick.time <= DOUBLE_CLICK_MS
      && Math.hypot(previousClick.x - at.x, previousClick.y - at.y) <= DOUBLE_CLICK_PX;
    const mode = info.additive ? 'add' : 'replace';
    if (again && choice.kind === 'face') { void selectFaceChain(choice.face, pick, mode); return; } // a third click is a plain click again
    if (again) {
      const chain = tangentChain(selectableEdges(selectView.mesh), choice.key).map((key) => ({ kind: 'edge', key }));
      commitSelection(applyPicks(chain.length ? chain : [pick], mode));
      return;
    }
    lastChainClick = { id: pickId(pick), x: at.x, y: at.y, time: now, mesh: selectView.mesh };
  }
  if (!info.additive) { commitSelection(applyPicks([pick], 'replace')); return; }
  commitSelection(applyPicks([pick], 'toggle'));
}
// The second click of a face double-click: the faces of the same body joined to `face` through smooth edges, transitively, which only
// the kernel knows exactly (inspect-kernel.js faceChain), so this waits for it. The first click has already taken the face. A late
// answer is dropped when the model shown, the selection or the command state changed meanwhile, or another click or box came after;
// a face the kernel cannot be asked about (a mesh face group, a record without an exact index) or a refused question gives the face.
async function selectFaceChain(face, pick, mode) {
  const ask = faceChainAsk = { mesh: selectView.mesh, before: JSON.stringify(currentSelection()) };
  const report = (outcome, faces = 0) => { container.dataset.faceChain = JSON.stringify({ count: ++faceChainCount, outcome, faces }); };
  container.dataset.faceChain = JSON.stringify({ count: faceChainCount, outcome: 'pending', faces: 0 });
  let keys = [];
  let outcome = 'chain';
  if (Number.isInteger(face?.index) && Array.isArray(face.center) && face.kind !== 'mesh') {
    try {
      const answer = await kernel.inspect(activeDocument(), { op: 'face-chain', face: { body: face.body, index: face.index, center: face.center } });
      keys = answer?.body === face.body ? faceChainKeys(ask.mesh?.faces, face.body, answer.faces) : [];
    } catch (error) { outcome = error?.stale ? 'stale' : 'failed'; }
  }
  const current = faceChainAsk === ask && selectView.mesh === ask.mesh && pickingAllowed(editor.state) && JSON.stringify(currentSelection()) === ask.before;
  if (faceChainAsk === ask) faceChainAsk = null;
  if (!current || outcome === 'stale') { report('dropped'); return; }
  // The answer starts with the double-clicked face; anything else means it was about other geometry, so the face alone is taken.
  if (keys[0] !== pick.key) keys = [pick.key];
  commitSelection(applyPicks(keys.map((key) => ({ kind: 'face', key })), mode));
  report(outcome, keys.length);
}
export function onSelectBox(rect, info) {
  if (!pickingAllowed(editor.state)) return;
  setLastEdgeClick(null);
  const options = selectOptions();
  // Whole bodies (or components); with both of those filters off, the enabled faces, edges, vertices and sketch curves.
  const items = gatherBoxItems({ viewport, mesh: selectView.mesh, assembly: selectView.assembly, sketch: sketchUI?.idleGeometry() ?? [], options });
  const picks = boxSelect(items, rect, options);
  container.dataset.selectBox = JSON.stringify({ mode: rect.crossing ? 'crossing' : 'window', hits: picks.length });
  setCycleMemory(null);
  lastChainClick = null;
  faceChainAsk = null;
  if (!picks.length) return; // a box that takes nothing leaves the selection as it is
  commitSelection(applyPicks(picks, info.toggle ? 'toggle' : info.additive ? 'add' : 'replace'));
}
// The parts list and model search share the Browser's multi-body tint. Each clears only
// its own highlight, even when both have pointed at the same set of bodies.
export function hoverBodies(ids) {
  const shown = new Set(shownBodyIds());
  const visible = ids.filter((id) => shown.has(id));
  if (!visible.length && preselectOther?.source !== 'bom') return visible;
  hoverEntity(visible.length ? { kind: 'bodies', source: 'bom', key: visible.join(','), keys: visible } : null);
  return visible;
}
export function hoverEntity(entity) {
  if (!pickingAllowed(editor.state) || (preselectOther?.kind === entity?.kind && preselectOther?.key === entity?.key && preselectOther?.source === entity?.source)) return;
  preselectOther = entity;
  updateHover();
}

// ---- Hover: what follows the pointer in idle selection -------------------------------------------------------------------
// The face, edge, vertex, body, component or sketch curve under the pointer (preselectKey, preselectEdgeKey, preselectOther) changes
// only the pre-selection tint, the edge layer's pre-selected line and dot, the sketch layer's pre-selected curve, the Browser rows'
// hover and four #viewport hooks. renderHover draws exactly those from what the last render worked out (hoverContext); render()
// calls it too, so there is one implementation. A hovered construction plane, axis or point (hoverPlaneId) also restyles the
// construction scene, its labels and marks, so that change still goes through render().
export function renderHover({ fromRender = true } = {}) {
  const context = hoverContext;
  if (!context) return;
  if (!fromRender) tally('hoverUpdates');
  const { state, selecting, picking, meshFaces, acceptedView, componentBodyMap, fx, tintShown, edgeByKey, vertexByKey, edgeBase, extrudeWaiting } = context;
  const preselectFace = (selecting || extrudeWaiting) && preselectKey ? resolveSelection([preselectKey], meshFaces)[0] ?? null : null;
  const preBodies = selecting && preselectOther ? (preselectOther.kind === 'body' ? [preselectOther.key] : preselectOther.kind === 'bodies' ? preselectOther.keys ?? [] : preselectOther.kind === 'component' ? componentBodyMap.get(preselectOther.key) ?? [] : []) : [];
  const preShown = fx ? fx.hoverFace : preBodies.length ? facesOfBodies(acceptedView, preBodies) : preselectFace;
  if (context.idleTint) {
    const signature = JSON.stringify([tintShown.map(faceKey), Array.isArray(preShown) ? preShown.map(faceKey) : faceKey(preShown)]);
    if (viewport && signature !== selectionSignature) {
      setSelectionSignature(signature);
      viewport.setFaceSelection(tintShown, preShown);
    }
  }
  const preselectEdge = selecting && preselectEdgeKey && !selectedEdgeKeys.includes(preselectEdgeKey) ? edgeByKey.get(preselectEdgeKey) ?? null : null;
  const preVertex = selecting && preselectOther?.kind === 'vertex' && !selectedVertexKeys.includes(preselectOther.key) ? vertexByKey.get(preselectOther.key) ?? null : null;
  edgeLayerState = {
    selected: edgeBase.selected,
    preselect: edgeBase.idleEdge ? (preselectEdge ? [preselectEdge.points] : []) : edgeBase.preselect,
    vertices: edgeBase.vertices,
    preVertex: edgeBase.idleVertex ? preVertex?.point ?? null : edgeBase.preVertex,
  };
  // render() repositions every overlay after this (positionOverlay draws the edge layer); on its own, only the edge layer is redrawn,
  // and only when its pre-selection changed.
  if (!fromRender && (edgeHoverShown?.edge !== preselectEdge || edgeHoverShown?.vertex !== preVertex)) edgeLayer?.update(edgeLayerState);
  edgeHoverShown = { edge: preselectEdge, vertex: preVertex };
  container.dataset.preselectEdge = preselectEdge ? preselectEdge.key : '';
  container.dataset.preselect = preselectFace ? describeFace(preselectFace, state) : '';
  container.dataset.preselectEntity = preselectOther ? `${preselectOther.kind}:${preselectOther.key}` : preselectFace ? `face:${faceKey(preselectFace)}` : preselectEdge ? `edge:${preselectEdge.key}` : '';
  renderRowHover();
  sketchUI?.setIdleSelection({
    selected: picking ? selectedSketchKeys : [], pre: picking && preselectOther?.kind === 'sketch' ? preselectOther.key : null,
    enabled: selectOptions().filters.sketch,
  });
}
// Browser body rows under a hovered body or component (or the row the pointer is on).
function renderRowHover() {
  const bodies = preselectOther?.kind === 'body' ? [preselectOther.key] : preselectOther?.kind === 'bodies' ? preselectOther.keys ?? [] : preselectOther?.kind === 'component' ? bodiesOfComponent(preselectOther.key) : [];
  document.querySelectorAll('.body-row').forEach((row) => {
    const hover = String(bodies.includes(row.dataset.body));
    if (row.dataset.hover !== hover) row.dataset.hover = hover;
  });
}
// The hover path is valid while nothing render() reads has changed since it last ran: the same editor state and displayed mesh,
// the same selection lists (they are replaced, never changed in place) and the same picking mode. Otherwise render() runs.
const hoverContextCurrent = () => {
  const context = hoverContext;
  return Boolean(context) && context.state === editor.state && context.mesh === displayedMesh && context.picking === pickingAllowed(editor.state)
    && context.selection === selection && context.selectedKeys === selectedKeys && context.selectedEdgeKeys === selectedEdgeKeys
    && context.selectedVertexKeys === selectedVertexKeys && context.selectedComponentIds === selectedComponentIds && context.selectedSketchKeys === selectedSketchKeys;
};
// After a change of preselectKey, preselectEdgeKey or preselectOther alone.
export function updateHover() {
  if (hoverContextCurrent()) renderHover({ fromRender: false });
  else render(editor.state);
}
