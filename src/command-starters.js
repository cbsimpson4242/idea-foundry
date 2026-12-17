// The starts of the commands whose sessions live in their own modules (Split Body, Revolve / Sweep / Loft, the Create commands, Offset
// Face and the other Modify commands, Press Pull, Measure and the analyses, Pattern, Thread, Assemble, the linked parts' target) and
// Delete on the canvas selection. main.js wires the ribbon's buttons and menu items to them.
import { FLOW_NEEDS, canStartCommand, flowBlock, openCommand, sayBlocked } from './command-flow-ui.js';
import { focusAfterEnd } from './command-lifecycle.js';
import { assemblyOf, ownerOf as componentOfBody, componentRows } from './component-model.js';
import { startExtrude } from './extrude-ui.js';
import { faceKey, resolveSelection } from './face-selection.js';
import { current } from './primitive-ui.js';
import { render, visibleSketchContent } from './render.js';
import { selectedEdgeRecords, startRound } from './round-ui.js';
import { selectableEdges } from './selection.js';
import { exactFacesOf } from './shell-session.js';
import { container, inspectMenu, inspectMenuButton } from './app-elements.js';
import { closeMenu } from './app-hooks.js';
import { assembleUI, assetUI, bomUI, componentUI, createUI, editor, formUI, inspectUI, kernelState, measureOverlay, libraryUI, meshGroupsOn, modifyUI, patternUI, pressPullArmed, setMeshGroupsOn, setNotice, setPressPullArmed, sketchUI, solidAnalysisUI, splitUI, threadUI, timelineUI, viewportError } from './app-state.js';
import { selectedComponentIds, selectedEdgeKeys, selectedKeys, selectedPlaneId, selectedSketchKeys, selectedVertexKeys, selection, setSelectedEdgeKeys, setSelectedKeys, setSelectionList } from './selection-state.js';
// ---- Delete on the canvas selection ---------------------------------------------
// Delete (not Backspace) with nothing open: selected bodies are removed (Modify > Remove), selected faces deleted (Modify > Delete
// Face), a selected construction plane, axis or point is deleted from the timeline with the timeline's own dialog. Each is the existing
// command, so it is one timeline step and one Undo. Edges, vertices and the rest have no Delete of their own: the status line says so.
// A focused timeline tile, Browser row or field keeps its own Delete.
export function deleteTargetsViewport(event) {
  const target = event.target;
  if (!(target instanceof HTMLElement) || target === document.body || target === document.documentElement) return true;
  if (target.closest('.body-row') && !target.closest('button')) return true;
  return container.contains(target) && !target.closest('input, textarea, select, button, [contenteditable="true"], section, [role="menu"], [role="dialog"], [role="option"], [role="treeitem"], .component-row, .tree-row');
}
export async function deleteSelection() {
  if (openCommand() || current().state.phase !== 'idle') return;
  const state = editor.state;
  const ids = new Set(state.mesh?.bodies.map(({ id }) => id) ?? []);
  const bodies = selection.filter((id) => ids.has(id));
  const components = selectedComponentIds.filter((id) => id !== 'root');
  const block = flowBlock(state);
  if (components.length) { sayBlocked('Delete a component from its Browser row: select the row and press Delete'); return; }
  if ((bodies.length || selectedKeys.length || selectedPlaneId) && block) { sayBlocked(block); return; }
  if (bodies.length) { await removeBodies(bodies); return; }
  if (selectedKeys.length) {
    if (!startModify('delete-face')) { sayBlocked(modifyUI ? FLOW_NEEDS['delete-face'] : 'Delete Face is not available'); return; }
    if (await modifyUI.confirm()) focusAfterEnd();
    render(editor.state);
    return;
  }
  if (selectedPlaneId) { void timelineUI?.requestDelete(selectedPlaneId); return; }
  if (selectedEdgeKeys.length) { sayBlocked('An edge cannot be deleted on its own: select a face (Delete Face) or a body (Remove)'); return; }
  if (selectedVertexKeys.length) { sayBlocked('A vertex cannot be deleted on its own: select a face (Delete Face) or a body (Remove)'); return; }
  if (selectedSketchKeys.length) sayBlocked('Sketch curves are deleted inside their sketch: edit the sketch, select them and press Delete');
}
// Remove, as Modify > Remove with these bodies picked and OK pressed at once.
export async function removeBodies(bodies) {
  const before = selection;
  setSelectionList([...bodies]);
  if (!startModify('remove')) { setSelectionList(before); sayBlocked(flowBlock() || 'Remove is not available now'); return false; }
  const ok = await modifyUI.confirm();
  render(editor.state);
  if (ok) focusAfterEnd();
  return ok;
}
// The timeline step that made a body: the feature whose id the body has (new bodies take their feature's id), or for a body made from
// another (a pattern or mirror copy, "f7:…") the step named before its first colon.
export function creatingStep(state, bodyId) {
  const owner = String(bodyId).split(':')[0];
  return state.features.findIndex((feature) => feature.id === owner);
}
// ---- Split Body (Modify > Split Body) -----------------------------------------------------
// Select the body (or a body is preselected), then pick the splitting tool. The session lives in split-ui.js.
export function startSplit() {
  closeMenu();
  if (!canStartCommand({ bodies: 1 })) return;
  const state = editor.state;
  // Select-then-command: selected bodies fill the body (and tool) fields, one selected face becomes the splitting tool.
  const faces = resolveSelection(selectedKeys, state.mesh?.faces ?? []).filter((face) => face.kind !== 'mesh');
  splitUI?.start({ selection: [...selection], face: faces.length === 1 ? faces[0] : null });
}
// Create > Revolve / Sweep / Loft. Select-then-command: a selected sketch profile (or planar face) fills Profile; selected sketch
// curves or edges fill the Axis (a line) or the Path; for Loft, the selected profiles and faces become its first profiles.
export function startForm(kind) {
  closeMenu();
  if (!canStartCommand() || !formUI) return;
  const state = editor.state;
  const faces = resolveSelection(selectedKeys, state.mesh?.faces ?? []);
  const edges = selectableEdges(state.mesh).filter((edge) => selectedEdgeKeys.includes(edge.key));
  const curves = selectedSketchKeys.map((key) => { const [sketch, entity] = key.split('|'); return { sketch, entity }; });
  const profile = sketchUI?.selectedProfile ? structuredClone(sketchUI.selectedProfile) : null;
  sketchUI?.clearProfileSelection();
  formUI.start(kind, { profile, faces, curves, edges });
  render(editor.state);
}
// Create > Pipe / Hole / Mirror. Select-then-command: selected sketch curves or edges become the pipe path; a selected flat face is
// the hole's face (or the mirror plane); selected sketch points (point entities, circle and arc centres) the holes; selected bodies
// the bodies to mirror.
export function startCreate(kind) {
  closeMenu();
  if (!canStartCommand() || !createUI) return;
  const state = editor.state;
  const faces = resolveSelection(selectedKeys, state.mesh?.faces ?? []);
  const edges = selectableEdges(state.mesh).filter((edge) => selectedEdgeKeys.includes(edge.key));
  const curves = selectedSketchKeys.map((key) => { const [sketch, entity] = key.split('|'); return { sketch, entity }; });
  const bodies = [...selection];
  sketchUI?.clearProfileSelection();
  createUI.start(kind, { faces, curves, edges, bodies });
  render(editor.state);
}
// ---- Offset Face, Draft, Scale, Split Face, Delete, Remove (modify-ui.js) ------------------------------
// Select-then-command: selected faces fill the face list (every exact piece of each), selected bodies the body list.
export function startModify(type) {
  closeMenu();
  if (!modifyUI || !canStartCommand({ bodies: 1 })) return false;
  const state = editor.state;
  const picked = resolveSelection(selectedKeys, state.mesh?.faces ?? []).filter((face) => modifyUI.isSolidBody(state.mesh, face.body));
  // Move Face takes faces of every body selected (the exact faces of each); the other commands those of the first body.
  const bodies = type === 'move-face' ? [...new Set(picked.map((face) => face.body))] : [null];
  const faces = picked.length ? bodies.flatMap((body) => exactFacesOf(body ? picked.filter((face) => face.body === body) : picked, state.mesh)) : [];
  const started = modifyUI.start(type, { faces, bodies: [...selection] });
  render(editor.state);
  return started;
}
// Press Pull (Q): one command that does what the selection calls for, as Fusion's does. It stores no feature type of its own:
// a face (flat or curved) starts Offset Face, an edge starts Fillet, a sketch profile starts Extrude. With nothing selected it
// waits for the next selection and routes that.
export function startPressPull() {
  closeMenu();
  if (inspectUI?.active || solidAnalysisUI?.active || assetUI?.active || libraryUI?.active || editor.state.draft || editor.state.pending || kernelState !== 'ready') return;
  if (sketchUI?.selectedProfile) { setPressPullArmed(false); startExtrude(); return; }
  if (selectedEdgeKeys.length) { setPressPullArmed(false); startRound(); return; }
  if (selectedKeys.length) { setPressPullArmed(false); startModify('offset-face'); return; }
  setPressPullArmed(!pressPullArmed);
  setNotice(pressPullArmed ? 'Press Pull · select a face to offset, an edge to fillet or a sketch profile to extrude · Esc cancels' : '');
  render(editor.state);
}
// Inspect > Measure (ribbon, Inspect menu, I): read-only, so it opens only when nothing else is in progress and there is a
// solid or a shown finished sketch to measure.
function canStartMeasure() {
  const state = editor.state;
  return Boolean(inspectUI) && !viewportError && canStartCommand() && Boolean(state.mesh?.bodies.length || visibleSketchContent(state));
}
export const canStartMeasureOverEdit = () => Boolean(inspectUI && measureOverlay) && !viewportError && !measureOverlay.active && measureOverlay.eligibility().ok;
// The editor's own selection is handed over as references (it is not changed): a selected face counts only when it is exactly
// one B-rep face, an edge only when the worker finds exactly one match, and a selected Browser component (a linked part's row selects
// all of its bodies) is one component rather than its first two bodies (see mapPreselection). The selection filter is never changed.
export function startMeasure() {
  const invoker = document.activeElement; // read before the menu closes and takes its focus with it
  closeMenu();
  if (inspectUI?.active) return;
  // Over an open primitive edit Measure runs on top of it (measure-overlay-ui.js): the edit is paused, never applied or cancelled.
  if (editor.state.draft) { if (canStartMeasureOverEdit()) measureOverlay.start(); return; }
  if (!canStartMeasure()) return;
  const state = editor.state;
  const meshFaces = state.mesh?.faces ?? [];
  const faces = [];
  let skipped = 0;
  for (const key of selectedKeys) {
    const pieces = meshFaces.filter((face) => faceKey(face) === key);
    if (pieces.length && new Set(pieces.map((face) => `${face.body}|${face.index}`)).size === 1) faces.push(pieces[0]); else skipped++;
  }
  const assemblyRows = componentRows(assemblyOf(state.metadata), state.mesh?.bodies.map((body) => body.id) ?? []);
  const components = selectedComponentIds.filter((id) => id !== 'root').map((id) => assemblyRows.find((row) => row.id === id)).filter((row) => row?.bodies.length && row.bodies.every((body) => selection.includes(body)))
    .map((row) => ({ id: row.id, name: row.name, bodies: row.bodies }));
  inspectUI.start({ preselect: { faces, edges: selectedEdgeRecords(state.mesh), bodies: [...selection], components, skipped }, invoker });
}
// Every implemented analysis command in the registry starts here.
const startSolidAnalysis=(command)=>{
  if(!solidAnalysisUI||!canStartCommand({bodies:command==='interference'?2:1}))return;
  const invoker=inspectMenu.contains(document.activeElement)?inspectMenuButton:document.activeElement;closeMenu();
  solidAnalysisUI.start(command,{bodies:[...selection],invoker});
};
function toggleComponentColors() { closeMenu(); componentUI?.toggleColors(); render(editor.state); }
function toggleMeshGroups() { closeMenu(); setMeshGroupsOn(!meshGroupsOn); render(editor.state); }
function startFindSimilar() {
  const invoker = inspectMenu.contains(document.activeElement) ? inspectMenuButton : document.activeElement;
  closeMenu();
  libraryUI?.startSimilar(invoker);
}
// Bill of Materials: a read-only panel that follows the model; it opens beside a running command and never ends one.
function startBillOfMaterials() {
  const invoker = inspectMenu.contains(document.activeElement) ? inspectMenuButton : document.activeElement;
  closeMenu();
  bomUI?.open(invoker);
}
const ANALYSIS_STARTERS = { billOfMaterials: startBillOfMaterials, findSimilar: startFindSimilar, componentColors: toggleComponentColors, meshFaceGroups: toggleMeshGroups, measure: startMeasure,section:()=>startSolidAnalysis('section'),interference:()=>startSolidAnalysis('interference'),centerOfMass:()=>startSolidAnalysis('centerOfMass') };
export const startAnalysis = (id) => (ANALYSIS_STARTERS[id]??(()=>startSolidAnalysis(id)))();
function canStartPattern() {
  return canStartCommand({ bodies: 1 });
}
export function startPattern(kind) {
  closeMenu();
  if (!canStartPattern()) return;
  if (!patternUI?.start(kind, selection)) return;
  sketchUI?.clearProfileSelection();
  render(editor.state);
}
export function startThread() {
  closeMenu();
  if (!canStartCommand({bodies:1}) || !threadUI) return;
  const faces=resolveSelection(selectedKeys,editor.state.mesh?.faces??[]).filter(f=>f.cylinder);
  setSelectedKeys([]);setSelectedEdgeKeys([]);setSelectionList([]);
  if (threadUI.start(faces)) render(editor.state);
}
// Assemble commands (assemble-ui.js). A second click on an active tool button closes its command.
export function startAssemble(command, seed = {}) {
  closeMenu();
  if (!assembleUI || !canStartCommand({ bodies: command === 'component' ? 0 : 1 })) return;
  assembleUI.start(command, seed);
  render(editor.state);
}
// The component Save Component as Part works on: the Browser's active component, else the owner of the selected bodies.
export function partTargetComponent() {
  const assembly = assemblyOf(editor.state.metadata);
  const active = componentUI?.active;
  if (active && active !== 'root') return active;
  const owners = new Set(selection.map((body) => componentOfBody(assembly, body).id));
  return owners.size === 1 && !owners.has('root') ? [...owners][0] : null;
}
