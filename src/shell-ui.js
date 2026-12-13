// Shell (Modify > Shell): its panel, the faces or body it hollows, its thickness handles and its instant preview. main.js calls
// installShellUI() and installShellPanel() where these listeners used to be registered.
import { formatMm } from './box-params.js';
import { featureEqual } from './document.js';
import { handleDragging, scheduleDragRender } from './drag-frames.js';
import { resolveSelection } from './face-selection.js';
import { mapRecords } from './instance-edit.js';
import { placementEdits } from './instance-edit-ui.js';
import { committedStep, instantCommand, lastStep, proxyOf } from './instant-command.js';
import { featureProvider, instantPreview } from './instant-preview.js';
import { showPanelMessage } from './messages.js';
import { lastValues, rememberedText } from './remembered-values.js';
import { buildShellProxy } from './shell-proxy.js';
import { exactFacesOf, handleAnchor, isShellBody, newShellSession, pickBody as pickShellBody, pickFace as pickShellFace, resolveFaces, sessionFromFeature, shellHandles, shellOfSession, withDirection } from './shell-session.js';
import { MIN_SHELL_THICKNESS, isShell, shellFaceReference, validateShell } from './shell.js';
import { closeMenu, messageField } from './app-hooks.js';
import { editor, kernelState, setHighlighted, setNotice, setShellSession, shellSession, viewport } from './app-state.js';
import { selectedKeys, selection, setCycleMemory, setPreselectEdgeKey, setPreselectKey, setSelectedEdgeKeys, setSelectedKeys, setSelectedPlaneId, setSelectionList, setSelectionSignature } from './selection-state.js';
import { renderGizmoField } from './typed-handles.js';
import { refuse, shellLineText } from './message-routing.js';
import { canStartCommand } from './command-flow-ui.js';
import { clearExtraSelection } from './canvas-selection.js';
import { setInput } from './primitive-ui.js';
import { cancelAll, confirm } from './command-lifecycle.js';
import { render } from './render.js';
const $ = (selector) => document.querySelector(selector);
export const shellButton = $('#tool-shell');
export const modifyShellItem = $('#modify-menu-shell');
const shellPanel = $('#shell-panel');
const shellFacesButton = $('#shell-faces');
const shellFacesClear = $('#shell-faces-clear');
const shellBodyButton = $('#shell-body');
const shellBodyClear = $('#shell-body-clear');
const shellDirectionButtons = [...shellPanel.querySelectorAll('[data-shell-direction]')];
const shellKindButtons = [...shellPanel.querySelectorAll('[data-shell-kind]')];
const shellInsideRow = $('#shell-inside-row');
const shellOutsideRow = $('#shell-outside-row');
export const shellInside = $('#shell-inside');
export const shellOutside = $('#shell-outside');
const shellTangent = $('#shell-tangent');
const shellNote = $('#shell-note');
const shellOk = $('#shell-ok');
const shellCancel = $('#shell-cancel');
export const shellGizmoHost = $('#shell-gizmo');
// Shell (Modify > Shell): see shell-session.js. { field: 'faces' | 'body', body, faces (exact references into inputMesh), direction, kind,
// tangentChain, texts: { inside, outside }, notice, inputMesh, inputRevision, hover, drag: null | 'inside' | 'outside' }. `inputMesh` is the model
// BEFORE the shell: faces are picked, tinted and re-resolved on it because the live preview no longer has the faces being removed.
export let shellGizmo;
export function setShellGizmo(value) { shellGizmo = value; }
export let shellGizmoState = { handles: [], disabled: false };
export function setShellGizmoState(value) { shellGizmoState = value; }
// Shell (shell-proxy.js): the removed faces left out and the rest of the body's surface offset in (and out), with rims.
export const shellCommand = instantCommand({
  instant: (state) => shellInstant(state),
  candidate: () => (shellSession && editor.state.draft?.type === 'shell' && isShellValid() ? candidateShell() : null),
  ready: () => Boolean(shellSession) && !shellSession.confirming && editor.state.draft?.type === 'shell' && !editor.state.pending,
});
export function shellInstant(state) {
  if (!shellSession || state.draft?.type !== 'shell' || !isShellValid()) return null;
  return instantPreview({ provider: featureProvider({ kind: 'shell', candidate: candidateShell(), base: lastStep(state) ? shellSession.inputMesh ?? null : null,
    committed: committedStep(state), equal: featureEqual, build: proxyOf(buildShellProxy) }), state, memo: shellCommand.memo });
}
// ---- Shell (Modify > Shell) ---------------------------------------------------------------
// Command first or select first: pick the exact faces to remove (curved ones too) on the canvas, or a body in the Browser (or in
// Body mode) to hollow it with no opening. Faces and the body are picked on `inputMesh`, the frozen model before the shell, so they stay
// editable while the live OCCT preview, which no longer contains the faces being removed, is shown. Inside, Outside or Both each have a
// precise thickness field and a canvas handle; OK/Enter is one history step, Esc restores. Function declarations on purpose:
// render() (render.js) reads them.
export function isShellValid() {
  if (!shellSession) return false;
  try { validateShell(shellOfSession(shellSession, 'x')); return true; } catch { return false; }
}
export function shellInvalidReason() {
  try { validateShell(shellOfSession(shellSession, 'x')); return ''; } catch (cause) { return cause instanceof Error ? cause.message : String(cause); }
}
export function candidateShell() { return shellOfSession(shellSession, editor.state.draft.id); }
export function shellFaceRecords(session) {
  return session.inputMesh && session.body ? resolveFaces(session.inputMesh, session.body, session.faces).filter(Boolean) : [];
}
export function shellHoverRecord(session) {
  return session.hover && session.inputMesh ? session.inputMesh.faces.find((face) => face.body === session.hover.body && face.index === session.hover.index) ?? null : null;
}
function shellBodyName(state, id) {
  const bodies = (shellSession?.inputMesh ?? state.mesh)?.bodies ?? [];
  const index = bodies.findIndex((body) => body.id === id);
  return index < 0 ? id : `Body${index + 1}`;
}
export function shellBusy() {
  return !shellSession || !editor.state.draft || editor.state.pending || kernelState !== 'ready';
}
// Keeps the preview in step with the selection and values: a valid shell previews, an incomplete one shows the model to pick from.
// Nothing here touches history.
export function afterShellChange() {
  const state = editor.state;
  if (!shellSession || !state.draft || state.pending) return;
  // A typed value or a new selection asks for its exact build at once.
  shellCommand.pacer.cancel();
  if (isShellValid()) void editor.preview(candidateShell());
  else editor.discardPreview();
  // A drag that has no instant preview draws its next frame with the drag (drawDragFrame).
  if (handleDragging()) scheduleDragRender(); else render(editor.state);
}
export function shellPickAt(event) {
  if (shellBusy()) return;
  if (shellSession.field === 'body') {
    const id = viewport.pickBody(event.clientX, event.clientY);
    if (!id) return;
    // A placement of a component is hollowed through its definition: every placement is (instance-edit.js).
    Object.assign(shellSession, pickShellBody(shellSession, placementEdits(shellSession.inputMesh ?? editor.state.mesh).body(id)));
  } else {
    const picked = viewport.pickInputFace(event.clientX, event.clientY);
    if (!picked) return;
    // A face of a placement is the definition's face (never another face: a pick that cannot be matched is refused).
    const mapped = placementEdits(shellSession.inputMesh ?? editor.state.mesh).face(picked);
    if (mapped.problem) { shellSession.notice = mapped.problem; render(editor.state); return; }
    Object.assign(shellSession, pickShellFace(shellSession, mapped.record));
  }
  afterShellChange();
}
// A Browser row: the whole body, closed.
export function shellPickBodyId(id) {
  if (shellBusy() || !id || !(shellSession.inputMesh ?? editor.state.mesh)?.bodies.some((body) => body.id === id)) return;
  Object.assign(shellSession, pickShellBody(shellSession, placementEdits(shellSession.inputMesh ?? editor.state.mesh).body(id)));
  afterShellChange();
}
function setShellThickness(side, text) {
  if (!shellSession || !editor.state.draft || editor.state.pending) return;
  shellSession.texts[side] = text;
  shellSession.notice = '';
  afterShellChange();
}
function beginShell(index, session, inputMesh) {
  setShellSession(session);
  shellSession.inputMesh = inputMesh;
  shellSession.hover = null;
  setSelectedKeys([]);
  setSelectedEdgeKeys([]);
  setPreselectKey(null);
  setPreselectEdgeKey(null);
  setSelectionList([]);
  setSelectedPlaneId(null);
  clearExtraSelection();
  setCycleMemory(null);
  setNotice('');
  const started = shellSession;
  if (!editor.begin(index === null ? shellOfSession(started) : null, index)) setShellSession(null);
  setHighlighted(undefined);
  setSelectionSignature(undefined);
  render(editor.state);
  if (!shellSession) return;
  // A re-edit reads its faces from the model as it was before the shell, where the stored references were made.
  if (!inputMesh) {
    void editor.inputMesh().then((mesh) => {
      if (shellSession !== started || !mesh) return;
      started.inputMesh = mesh;
      started.inputRevision++;
      const missing = started.faces.length - shellFaceRecords(started).length;
      if (missing) started.notice = `${missing === 1 ? '1 face no longer matches' : `${missing} faces no longer match`} the model before this step: clear and pick them again.`;
      render(editor.state);
    });
  }
  if (isShellValid()) void editor.preview(candidateShell());
}
function startShell() {
  closeMenu();
  if (!canStartCommand({ bodies: 1 })) return;
  const state = editor.state;
  // Select-then-command: selected faces become the faces to remove (every exact piece of each), a selected body the body to hollow.
  const picked = resolveSelection(selectedKeys, state.mesh?.faces ?? []).filter((face) => isShellBody(state.mesh, face.body));
  // Faces or a body of a placement: its definition's (instance-edit.js), refused when a face cannot be matched.
  const edits = placementEdits(state.mesh);
  const mapped = mapRecords(picked.length ? exactFacesOf(picked, state.mesh) : [], edits.face, (face) => `${face.body}|${face.index}`);
  if (mapped.problem) { refuse(`Shell · ${mapped.problem}`); return; }
  const faces = mapped.records;
  const selectedBody = selection.find((id) => isShellBody(state.mesh, id));
  const body = faces[0]?.body ?? (selectedBody ? edits.body(selectedBody) : '');
  // Thicknesses and direction as last committed (remembered.js), else the built-in 2 mm inside.
  const thickness = (side) => rememberedText(`shell.${side}`, '', { test: (value) => value >= MIN_SHELL_THICKNESS });
  const expressions = Object.fromEntries([['insideThickness', thickness('inside')], ['outsideThickness', thickness('outside')]].filter(([, text]) => text));
  const direction = lastValues.get('shell.direction', 'inside', (value) => ['inside', 'outside', 'both'].includes(value));
  beginShell(null, newShellSession({ body, faces: faces.map((face) => shellFaceReference(face)), direction, expressions }), state.mesh);
}
export function editShell(index) {
  const feature = editor.state.features[index];
  if (!isShell(feature)) return;
  beginShell(index, sessionFromFeature(feature), null);
}
export function renderShell(state, { unavailable, shelling, historical = false }) {
  shellPanel.hidden = !shellSession;
  if (!shellSession) {
    shellGizmoState = { handles: [], disabled: false };
    shellGizmo?.update(shellGizmoState);
    return;
  }
  const session = shellSession;
  const locked = !shelling || state.pending || unavailable;
  const count = session.faces.length;
  shellFacesButton.textContent = count ? (count === 1 ? '1 face' : `${count} faces`) : 'Select';
  shellFacesButton.dataset.active = String(session.field === 'faces');
  shellFacesButton.setAttribute('aria-pressed', String(session.field === 'faces'));
  shellFacesButton.disabled = locked;
  shellFacesClear.hidden = !count;
  shellFacesClear.disabled = locked;
  shellBodyButton.textContent = session.body ? shellBodyName(state, session.body) : 'Select';
  shellBodyButton.dataset.active = String(session.field === 'body');
  shellBodyButton.setAttribute('aria-pressed', String(session.field === 'body'));
  shellBodyButton.disabled = locked;
  shellBodyClear.hidden = !session.body;
  shellBodyClear.disabled = locked;
  shellDirectionButtons.forEach((button) => { button.setAttribute('aria-pressed', String(button.dataset.shellDirection === session.direction)); button.disabled = locked; });
  shellKindButtons.forEach((button) => { button.setAttribute('aria-pressed', String(button.dataset.shellKind === session.kind)); button.disabled = locked; });
  shellInsideRow.hidden = session.direction === 'outside';
  shellOutsideRow.hidden = session.direction === 'inside';
  for (const [side, input] of [['inside', shellInside], ['outside', shellOutside]]) {
    setInput(input, session.texts[side]);
    input.readOnly = locked || Boolean(session.drag);
    input.setAttribute('aria-invalid', String(Boolean(state.error) && shelling));
  }
  shellTangent.checked = session.tangentChain;
  shellTangent.disabled = locked;
  const shellMessage = shellLineText(state);
  showPanelMessage(shellNote, shellMessage, { command: 'shell', ok: shellOk, field: messageField('shell', shellMessage) });
  shellOk.disabled = locked || !isShellValid();
  // Thickness handles stand on the first picked face (or the body's main face) of the frozen model.
  const key = `${session.body}|${session.inputRevision}|${session.faces.map((face) => face.index)}`;
  if (session.anchorKey !== key) { session.anchorKey = key; session.anchor = handleAnchor(session); }
  shellGizmoState = { handles: historical ? [] : shellHandles(session, session.anchor, formatMm), disabled: state.pending || unavailable, fieldAt: session.fieldHandle ?? null };
  shellGizmo?.update(shellGizmoState);
  renderGizmoField();
}
export function installShellUI() {
  shellButton.addEventListener('click', startShell);
  modifyShellItem.addEventListener('click', startShell);
  shellOk.addEventListener('click', () => { void confirm(); });
  shellCancel.addEventListener('click', cancelAll);
  shellFacesButton.addEventListener('click', () => { if (!shellBusy()) { shellSession.field = 'faces'; shellSession.notice = ''; render(editor.state); } });
}
export function installShellPanel() {
  shellBodyButton.addEventListener('click', () => { if (!shellBusy()) { shellSession.field = 'body'; shellSession.notice = ''; render(editor.state); } });
  shellFacesClear.addEventListener('click', () => {
    if (shellBusy()) return;
    Object.assign(shellSession, { faces: [], field: 'faces', notice: '' });
    afterShellChange();
  });
  shellBodyClear.addEventListener('click', () => {
    if (shellBusy()) return;
    Object.assign(shellSession, { body: '', faces: [], field: 'body', notice: '' });
    afterShellChange();
  });
  shellDirectionButtons.forEach((button) => button.addEventListener('click', () => {
    if (shellBusy()) return;
    Object.assign(shellSession, withDirection(shellSession, button.dataset.shellDirection), { notice: '' });
    afterShellChange();
  }));
  shellKindButtons.forEach((button) => button.addEventListener('click', () => {
    if (shellBusy()) return;
    shellSession.kind = button.dataset.shellKind;
    afterShellChange();
  }));
  shellTangent.addEventListener('change', () => {
    if (shellBusy()) return;
    shellSession.tangentChain = shellTangent.checked;
    afterShellChange();
  });
  shellInside.addEventListener('input', () => setShellThickness('inside', shellInside.value));
  shellOutside.addEventListener('input', () => setShellThickness('outside', shellOutside.value));
  modifyShellItem.title = 'Shell — hollow a body, optionally removing faces';
}
