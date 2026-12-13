// Combine (Modify > Combine): its panel, the target and tool bodies it picks and its feature. main.js calls installCombineUI() where
// these listeners used to be registered.
import { defaultSelection, isCombine, pickBody } from './combine.js';
import { showPanelMessage } from './messages.js';
import { closeMenu } from './app-hooks.js';
import { assetUI, combineSession, editor, extrudeSession, faceSession, inspectUI, kernelState, libraryUI, moveSession, planeSession, roundSession, setCombineSession, setHighlighted, setNotice, sketchUI, solidAnalysisUI, splitUI } from './app-state.js';
import { selection, setPreselectEdgeKey, setPreselectKey, setSelectedEdgeKeys, setSelectedKeys, setSelectionList } from './selection-state.js';
import { combineLineText } from './message-routing.js';
import { canStartCommand } from './command-flow-ui.js';
import { current, isValid } from './primitive-ui.js';
import { cancelAll, confirm } from './command-lifecycle.js';
import { render } from './render.js';
const $ = (selector) => document.querySelector(selector);
export const combineButton = $('#tool-combine');
export const combineMenuItem = $('#modify-menu-combine');
const combinePanel = $('#combine-panel');
const combineTargetButton = $('#combine-target');
const combineTargetClear = $('#combine-target-clear');
const combineToolsButton = $('#combine-tools');
const combineToolsClear = $('#combine-tools-clear');
const combineToolList = $('#combine-tool-list');
const combineOperation = $('#combine-operation');
const combineKeep = $('#combine-keep');
const combineNote = $('#combine-note');
const combineOk = $('#combine-ok');
const combineCancel = $('#combine-cancel');
// Combine (Modify > Combine, a.k.a. Merge): { field, target, tools, operation, keep, notice, inputMesh }.
// `field` is the active selection field ('target' | 'tools'); `inputMesh` is the model before the
// combine, whose bodies are the ones that can be picked. The draft in the editor is the combine feature.
let combineToolSignature = '';
export const combineFeature = (id) => ({ id, type: 'combine', target: combineSession.target, tools: [...combineSession.tools], operation: combineSession.operation, keep: combineSession.keep });
export const candidateCombine = () => combineFeature(editor.state.draft.id);
export const isCombineValid = () => Boolean(combineSession) && isValid(combineFeature('x'));
// ---- Combine (Modify > Combine) -------------------------------------------------------
// Pick the target body, then one or more tool bodies, on the canvas or in the Browser; the active
// field (Target or Tools) takes the next pick. The draft in the editor is the `combine` feature and
// is previewed through OCCT whenever the selection is valid; OK/Enter is one Undo step, Esc discards.
const inputBodies = (state) => (combineSession?.inputMesh ?? state.mesh)?.bodies ?? [];
const inputName = (state, id) => {
  const index = inputBodies(state).findIndex((body) => body.id === id);
  return index < 0 ? id : `Body${index + 1}`;
};
// Keeps the preview in step with the selection: a valid selection previews, an incomplete one shows
// the bodies to pick from. Nothing here touches history.
function afterCombineChange() {
  const state = editor.state;
  if (!combineSession || !state.draft || state.pending) return;
  if (isCombineValid()) void editor.preview(candidateCombine());
  else editor.discardPreview();
  render(editor.state);
}
function combineBusy() {
  const state = editor.state;
  return !combineSession || !state.draft || state.pending || kernelState !== 'ready';
}
export function combinePick(id) {
  if (combineBusy() || !id || !inputBodies(editor.state).some((body) => body.id === id)) return;
  Object.assign(combineSession, pickBody(combineSession, id));
  afterCombineChange();
}
function canStartCombine() {
  return canStartCommand({ skip: ['pattern'], bodies: 2 });
}
function beginCombine(index, initial, inputMesh) {
  setCombineSession({ field: initial.field, target: initial.target, tools: [...initial.tools], operation: initial.operation, keep: initial.keep, notice: '', inputMesh });
  setSelectedKeys([]);
  setSelectedEdgeKeys([]);
  setPreselectKey(null);
  setPreselectEdgeKey(null);
  setSelectionList([]);
  setNotice('');
  const session = combineSession;
  if (!editor.begin(index === null ? { type: 'combine', target: initial.target, tools: [...initial.tools], operation: initial.operation, keep: initial.keep } : null, index)) setCombineSession(null);
  setHighlighted(undefined);
  render(editor.state);
  if (!combineSession) return;
  // A re-edit reads its bodies from the model as it was before the combine.
  if (!inputMesh) {
    void editor.inputMesh().then((mesh) => {
      if (combineSession !== session || !mesh) return;
      session.inputMesh = mesh;
      render(editor.state);
    });
  }
  if (isCombineValid()) void editor.preview(candidateCombine());
}
function startCombine() {
  closeMenu();
  if (!canStartCombine()) return;
  const state = editor.state;
  const seed = defaultSelection(state.mesh.bodies.map(({ id }) => id), selection);
  beginCombine(null, { ...seed, operation: 'join', keep: false }, state.mesh);
}
export function editCombine(index) {
  const state = editor.state;
  const feature = state.features[index];
  if (sketchUI?.active || !isCombine(feature) || kernelState !== 'ready' || state.pending || state.draft || current().state.phase !== 'idle' ||
      moveSession || faceSession || extrudeSession || roundSession || combineSession || splitUI?.active || planeSession || inspectUI?.active || solidAnalysisUI?.active || assetUI?.active || libraryUI?.active) return;
  beginCombine(index, { ...feature, field: 'tools' }, null);
}
export function renderCombine(state, { unavailable, combining }) {
  combinePanel.hidden = !combineSession;
  if (!combineSession) { combineToolSignature = ''; combineToolList.replaceChildren(); return; }
  const session = combineSession;
  const locked = !combining || state.pending || unavailable;
  combineTargetButton.textContent = session.target ? inputName(state, session.target) : 'Select';
  combineTargetButton.dataset.active = String(session.field === 'target');
  combineTargetButton.setAttribute('aria-pressed', String(session.field === 'target'));
  combineTargetButton.disabled = locked;
  combineTargetClear.hidden = !session.target;
  combineTargetClear.disabled = locked;
  combineToolsButton.textContent = session.tools.length ? (session.tools.length === 1 ? '1 selected' : `${session.tools.length} selected`) : 'Select';
  combineToolsButton.dataset.active = String(session.field === 'tools');
  combineToolsButton.setAttribute('aria-pressed', String(session.field === 'tools'));
  combineToolsButton.disabled = locked;
  combineToolsClear.hidden = !session.tools.length;
  combineToolsClear.disabled = locked;
  const signature = JSON.stringify(session.tools.map((id) => [id, inputName(state, id)]));
  if (signature !== combineToolSignature) {
    combineToolSignature = signature;
    combineToolList.replaceChildren(...session.tools.map((id) => {
      const item = document.createElement('li');
      item.dataset.body = id;
      const name = document.createElement('span');
      name.textContent = inputName(state, id);
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.dataset.remove = id;
      remove.textContent = '×';
      remove.title = `Remove ${name.textContent} from the tools`;
      remove.setAttribute('aria-label', `Remove ${name.textContent} from the tools`);
      item.append(name, remove);
      return item;
    }));
  }
  combineToolList.querySelectorAll('button').forEach((button) => { button.disabled = locked; });
  combineOperation.value = session.operation;
  combineOperation.disabled = locked;
  combineKeep.checked = session.keep;
  combineKeep.disabled = locked;
  showPanelMessage(combineNote, combineLineText(state), { command: 'combine' });
  combineOk.disabled = locked || !isCombineValid();
}
export function installCombineUI() {
  combineButton.addEventListener('click', startCombine);
  combineMenuItem.addEventListener('click', startCombine);
  combineOk.addEventListener('click', () => { void confirm(); });
  combineCancel.addEventListener('click', cancelAll);
  combineTargetButton.addEventListener('click', () => { if (!combineBusy()) { combineSession.field = 'target'; combineSession.notice = ''; render(editor.state); } });
  combineToolsButton.addEventListener('click', () => { if (!combineBusy()) { combineSession.field = 'tools'; combineSession.notice = ''; render(editor.state); } });
  combineTargetClear.addEventListener('click', () => {
    if (combineBusy()) return;
    Object.assign(combineSession, { target: '', field: 'target', notice: '' });
    afterCombineChange();
  });
  combineToolsClear.addEventListener('click', () => {
    if (combineBusy()) return;
    Object.assign(combineSession, { tools: [], field: 'tools', notice: '' });
    afterCombineChange();
  });
  combineToolList.addEventListener('click', (event) => {
    const remove = event.target instanceof Element ? event.target.closest('button[data-remove]') : null;
    if (!remove || combineBusy()) return;
    Object.assign(combineSession, { tools: combineSession.tools.filter((id) => id !== remove.dataset.remove), notice: '' });
    afterCombineChange();
  });
  combineOperation.addEventListener('change', () => {
    if (combineBusy()) return;
    combineSession.operation = combineOperation.value;
    afterCombineChange();
  });
  combineKeep.addEventListener('change', () => {
    if (combineBusy()) return;
    combineSession.keep = combineKeep.checked;
    afterCombineChange();
  });
}
