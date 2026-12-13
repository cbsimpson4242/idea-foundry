// The command lifecycle: starting a primitive, Edit Feature of a timeline step, and how a command ends (OK / Enter evaluates and
// commits the current candidate as one Undo step, Esc / Cancel discards the whole session), with where the focus goes after.
import { isInstanceFeature } from './instance.js';
import { refuse } from './message-routing.js';
import { isAssetFeature } from './asset-features.js';
import { DEFAULT_HEIGHT } from './box-params.js';
import { candidateCombine, editCombine } from './combine-ui.js';
import { isCombine } from './combine.js';
import { candidatePlane, editPlane, planeGizmo, planeToolState, setLastLivePlane } from './construction-ui.js';
import { isConstruction } from './construction.js';
import { isDisplayFeature } from './display-features.js';
import { isCreateFeature, isFaceEdit, isMove, isRound, nextFeatureId, resolveFeatures } from './document.js';
import { fieldExpression, fieldNumber } from './expression-field.js';
import { commitOnce } from './extrude-infer.js';
import { candidateExtrude, editExtrude, extrudeCommand, extrudeEmpty, extrudeGizmo2, extrudeOptions, setExtrudeEmpty, settleInferredObjects } from './extrude-ui.js';
import { isExtrude } from './extrude.js';
import { isFaceOp } from './face-ops.js';
import { resolveSelection } from './face-selection.js';
import { isForm } from './form-features.js';
import { isAssemblyFeature } from './joint-math.js';
import { missingReference } from './move-session.js';
import { candidateFace, candidateMove, editFaceEdit, editMove, faceCommand, moveCopyMetadata, newComponentMetadata } from './move-ui.js';
import { isPattern } from './pattern.js';
import { supportOf } from './position.js';
import { base, baseOf, candidate, current, endDrag, fieldsOf, loadPosition, loadTexts, pendingOperation, primitiveCommand, setBase, setPendingOperation, setPrimitiveConfirming, setSizingTexts, sizingTexts, supportFromPick, texts } from './primitive-ui.js';
import { PRIMITIVES, primitiveHasHeight } from './primitives.js';
import { positive, rememberedText } from './remembered-values.js';
import { selectionKey } from './round-auto.js';
import { candidateRound, editRound, roundGizmo, roundPacer, setAutoFilletDismissed } from './round-ui.js';
import { candidateShell, editShell, isShellValid, shellCommand, shellGizmo, shellInvalidReason } from './shell-ui.js';
import { isShell } from './shell.js';
import { isSplit } from './split.js';
import { featuresBefore, geometryFeatures } from './timeline-view.js';
import { focusSoon } from './typed-focus.js';
import { container, labelInputs, panelInputs } from './app-elements.js';
import { closeMenu } from './app-hooks.js';
import { activeType, alignUI, appearanceUI, assembleUI, assetUI, combineSession, createUI, editor, extrudeSession, faceGizmo, faceSession, formUI, gizmo, insertUI, inspectUI, kernelState, libraryUI, materialUI, modifyUI, moveSession, patternUI, planeSession, roundSession, setActiveType, setCombineSession, setExtrudeSession, setFaceSession, setHighlighted, setMoveSession, setNotice, setPlaneSession, setPressPullArmed, setRoundSession, setShellSession, setSupportPlane, shellSession, sketchUI, solidAnalysisUI, splitUI, threadUI } from './app-state.js';
import { selectedEdgeKeys, selectedKeys, setPreselectEdgeKey, setPreselectKey, setSelectedEdgeKeys, setSelectedKeys, setSelectedPlaneId, setSelectionList } from './selection-state.js';
import { render } from './render.js';
export function startPrimitive(type) {
  closeMenu();
  const state = editor.state;
  if (sketchUI?.active || kernelState !== 'ready' || state.pending || state.draft || current().state.phase !== 'idle' || moveSession || faceSession || extrudeSession || roundSession || combineSession || splitUI?.active || planeSession || inspectUI?.active || solidAnalysisUI?.active || assetUI?.active || libraryUI?.active) return;
  sketchUI?.clearProfileSelection();
  setActiveType(type);
  setPendingOperation('new');
  // Select-then-command: one selected flat face becomes the support straight away.
  const [face, ...others] = resolveSelection(selectedKeys, state.mesh?.faces ?? []);
  setSelectedKeys([]);
  setSelectedEdgeKeys([]);
  setPreselectKey(null);
  setPreselectEdgeKey(null);
  setSelectionList([]);
  current().start();
  setSizingTexts({});
  if (face?.plane && !others.length) current().choosePlane(supportFromPick({ kind: 'face', face }));
  setHighlighted(undefined);
  render(state);
}
export function enterEdit() {
  // The height last committed for this primitive (remembered.js), else the built-in 25 mm.
  const height = rememberedText(`${activeType}.height`, '', { test: positive });
  const feature = current().toFeature(height ? fieldNumber(height) : DEFAULT_HEIGHT);
  if (!feature) return;
  const { features } = editor.state;
  // New features join or cut only when a model exists at the marker; ids come from the complete list.
  feature.operation = geometryFeatures(editor.state).length ? pendingOperation : 'new';
  setBase(baseOf({ ...feature, id: nextFeatureId(features) }));
  loadTexts(feature);
  if (height && fieldExpression(height) && Object.hasOwn(texts, 'height') && Math.abs(fieldNumber(height) - feature.height) < 1e-9) texts.height = height.trim();
  for (const [key, text] of Object.entries(sizingTexts)) if (fieldExpression(text) && Math.abs(fieldNumber(text) - feature[key]) < 1e-9) texts[key] = text.trim();
  setSizingTexts({});
  setSupportPlane(current().state.plane);
  loadPosition(base);
  if (!editor.begin(feature)) return;
  base.id = editor.state.draft.id;
  void editor.preview(candidate());
  const first = primitiveHasHeight(feature) ? labelInputs.height : labelInputs.length;
  first.focus();
  first.select();
  // A click that finished the sizing then takes the focus to the page (typed-focus.js): give it back just after the press.
  const id = editor.state.draft?.id;
  focusSoon(first, { still: () => Boolean(id) && editor.state.draft?.id === id && current().state.phase === 'edit' });
}
// The anchor is down and the footprint follows the pointer: its first size label is ready to type at once (a typed number
// replaces the size the pointer gives), and Tab goes on to the next one (a Box's Width).
export function focusSizing() {
  const key = PRIMITIVES[activeType].sketch.typed[0];
  const slot = fieldsOf(activeType).find((field) => field.key === key)?.slot;
  if (slot) focusSoon(labelInputs[slot], { still: () => current().state.phase === 'size' && !current().state.typed });
}
export function editExisting(index) {
  const state = editor.state;
  if (sketchUI?.active || kernelState !== 'ready' || state.pending || state.draft || current().state.phase !== 'idle' || !state.features[index] || moveSession || faceSession || extrudeSession || roundSession || combineSession || splitUI?.active || modifyUI?.active || planeSession || inspectUI?.active || solidAnalysisUI?.active || assetUI?.active || libraryUI?.active || alignUI?.active || assembleUI?.active || appearanceUI?.active || materialUI?.active) return;
  const feature = state.features[index];
  if (isAssetFeature(feature)) { assetUI?.editFeature(index, document.activeElement); render(editor.state); return; }
  // An instance step has nothing to edit in a panel: its instance is placed with Move, and Make Independent / Make Definition
  // undo by deleting the step (instances-ui.js).
  if (isInstanceFeature(feature)) { refuse(feature.type === 'instance' ? 'An instance is placed with Move: select its component and press M. Delete the step to remove the instance.' : 'This step has no options: delete it to undo it.'); return; }
  if (isAssemblyFeature(feature)) { assembleUI?.editExisting(index); render(editor.state); return; }
  if (isDisplayFeature(feature)) { insertUI?.editExisting(index); render(editor.state); return; }
  if (feature.type === 'sketch' || feature.type === 'profile-extrude') { sketchUI?.edit(index); return; }
  if (isConstruction(feature)) { editPlane(index); return; }
  if (isCombine(feature)) { editCombine(index); return; }
  if (isRound(feature)) { editRound(index); return; }
  if (isShell(feature)) { editShell(index); return; }
  if (isSplit(feature)) { splitUI?.editExisting(index); render(editor.state); return; }
  if (isFaceOp(feature)) { modifyUI?.editExisting(index); render(editor.state); return; }
  if (isForm(feature)) { formUI?.editExisting(index); render(editor.state); return; }
  if (isCreateFeature(feature)) { createUI?.editExisting(index); render(editor.state); return; }
  if (isMove(feature) && feature.align) { if (alignUI?.edit(index)) render(editor.state); return; }
  if (isMove(feature)) { editMove(index); return; }
  if (isFaceEdit(feature)) { editFaceEdit(index); return; }
  if (isExtrude(feature)) { editExtrude(index); return; }
  if (feature.type === 'thread') { threadUI?.edit(index); render(editor.state); return; }
  if (isPattern(feature)) { patternUI?.editExisting(index); render(editor.state); return; }
  setActiveType(feature.type);
  setSelectedKeys([]);
  setSelectedEdgeKeys([]);
  setPreselectKey(null);
  setSelectionList([]);
  setBase(baseOf(feature));
  loadTexts(feature);
  let resolvedFeature = null;
  try { resolvedFeature = resolveFeatures([...featuresBefore(state, index), feature]).at(-1); } catch { /* the support is gone: repair below */ }
  if (!resolvedFeature) {
    // The face or plane it sat on is no longer in the model: reopen it on the XY plane so it can be repaired.
    const placement = { origin: 'XY' };
    setBase(baseOf({ ...feature, placement }));
    resolvedFeature = resolveFeatures([{ ...feature, placement }]).at(-1);
  }
  setSupportPlane(supportOf(resolvedFeature));
  loadPosition(base);
  editor.begin(null, index);
  if (!editor.state.draft) return;
  if (base.placement !== feature.placement) void editor.preview(candidate());
  panelInputs.length.focus();
  panelInputs.length.select();
}
// After a command ends (OK or Cancel) the keys go back to the viewport, so the next one reaches the global shortcuts (Space: the
// palette; a letter: a command) and never a timeline step the user did not choose. The viewport is focusable without being in
// the Tab order (index.html). A command that handed the focus back to the control it was started from (a menu button) keeps that:
// `before` is where the focus was as the command ended.
export function focusAfterEnd(before = null) {
  const now = document.activeElement;
  const handedBack = before && now !== before && now instanceof HTMLElement && now !== document.body && now !== container && now.isConnected && !now.closest('[hidden]');
  if (!handedBack) container.focus({ preventScroll: true });
}
// A command (or a sketch) is still open: an OK that was refused keeps it, and its focus with it.
export const commandOpen = () => Boolean(editor.state.draft || moveSession || combineSession || planeSession || alignUI?.active || current().state.phase !== 'idle' || sketchUI?.active || patternUI?.active || insertUI?.active || threadUI?.active || assetUI?.active || assembleUI?.active);
// The step an open re-edit session edits, when the timeline may end that session as Esc (cancelAll) or OK (confirm) would: an
// existing step opened for editing. Not a new feature (its tool keeps the timeline locked), not a sketch (Finish Sketch and Cancel
// Sketch end it), and not while a read-only tool (Measure, an analysis, the Library, Appearance, Material) is open on top. Else null.
export function timelineReEdit(state) {
  if (!state.draft || !Number.isInteger(state.draftIndex) || sketchUI?.active || inspectUI?.active || solidAnalysisUI?.active || libraryUI?.active || appearanceUI?.active || materialUI?.active) return null;
  return state.draftIndex;
}
// The timeline ends the open re-edit before acting on another step (timeline-ui.js): 'cancel' as Esc does, 'apply' as OK does
// (an Apply that is refused keeps the session open). The timeline puts the keyboard focus back on the step it acts on.
export async function endEditFromTimeline(how) {
  if (how === 'apply') await confirm(); else cancelAll();
  render(editor.state);
  return !commandOpen();
}
export async function confirmAndRefocus() {
  const before = document.activeElement;
  await confirm();
  if (!commandOpen()) focusAfterEnd(before);
}
export function cancelAll() {
  const before = document.activeElement;
  if (insertUI?.cancel()) { render(editor.state); focusAfterEnd(before); return; }
  if (threadUI?.cancel()) { render(editor.state); focusAfterEnd(before); return; }
  if (assetUI?.cancel()) { render(editor.state); focusAfterEnd(before); return; }
  if (sketchUI?.cancel()) { focusAfterEnd(before); return; }
  endDrag();
  gizmo?.cancelDrag();
  faceGizmo?.cancelDrag();
  extrudeGizmo2?.release();
  extrudeOptions.stopPicking();
  roundGizmo?.cancelDrag();
  shellGizmo?.cancelDrag();
  planeGizmo?.cancelDrag();
  splitUI?.cancel();
  modifyUI?.cancel();
  setPressPullArmed(false);
  formUI?.cancel();
  createUI?.cancel();
  alignUI?.cancel();
  assembleUI?.cancel();
  assembleUI?.dragCancel();
  const hadDraft = Boolean(editor.state.draft);
  current().cancel();
  setMoveSession(null);
  setFaceSession(null);
  setExtrudeSession(null);
  if (extrudeEmpty) { setExtrudeEmpty(null); setNotice(''); setPreselectKey(null); }
  // A Fillet that ends without OK leaves its edges selected with the Fillet put away (Auto Fillet does not start it again).
  if (roundSession) setAutoFilletDismissed(selectionKey(selectedEdgeKeys));
  setRoundSession(null);
  setShellSession(null);
  setPlaneSession(null);
  planeToolState.cancel();
  setLastLivePlane(null);
  setSelectedPlaneId(null);
  setCombineSession(null);
  patternUI?.cancel();
  if (hadDraft) editor.cancel();
  setHighlighted(undefined);
  render(editor.state);
  focusAfterEnd(before);
}
export async function confirm() {
  if (assembleUI?.active) { await assembleUI.confirm(); render(editor.state); return; }
  if (insertUI?.active) { await insertUI.confirm(); render(editor.state); return; }
  if (threadUI?.active) { await threadUI.confirm(); render(editor.state); return; }
  if (sketchUI?.active) { await sketchUI.finish(); return; }
  const state = editor.state;
  if (assetUI?.kind === 'stl-batch' && !state.pending) { await assetUI.confirm(); render(editor.state); return; }
  if (assetUI?.owns(state.draft)) { await assetUI.confirm(); render(editor.state); return; }
  if (state.draft?.type === 'pattern' && !state.pending && kernelState === 'ready') {
    if (patternUI && await patternUI.confirm()) { render(editor.state); }
    return;
  }
  if (state.draft?.type === 'combine' && !state.pending && kernelState === 'ready') {
    if (combineSession && await editor.apply(candidateCombine())) { setCombineSession(null); render(editor.state); }
    return;
  }
  if (state.draft?.type === 'split' && !state.pending && kernelState === 'ready') {
    if (splitUI) await splitUI.confirm();
    return;
  }
  if (isFaceOp(state.draft) && !state.pending && kernelState === 'ready') {
    if (modifyUI) await modifyUI.confirm();
    return;
  }
  if (isForm(state.draft) && !state.pending && kernelState === 'ready') {
    if (formUI) await formUI.confirm();
    return;
  }
  if (isCreateFeature(state.draft) && !state.pending && kernelState === 'ready') {
    if (createUI) await createUI.confirm();
    return;
  }
  if (state.draft?.type === 'shell' && !state.pending && kernelState === 'ready') {
    // Committing evaluates the shell exactly; the drag that ends here asks for no preview of it.
    const committing = shellSession;
    if (committing) committing.confirming = true;
    shellGizmo?.cancelDrag();
    shellCommand.pacer.cancel();
    if (!shellSession) return;
    committing.confirming = false;
    // An incomplete selection says what is missing; a refused result keeps the session open, so the values can be fixed and OK pressed again.
    if (!isShellValid()) { shellSession.notice = shellInvalidReason(); render(editor.state); return; }
    committing.confirming = true;
    if (await editor.apply(candidateShell())) { setShellSession(null); render(editor.state); }
    if (shellSession === committing) { committing.confirming = false; render(editor.state); }
    return;
  }
  if (alignUI?.active) { if (!state.pending && kernelState === 'ready') await alignUI.confirm(); render(editor.state); return; }
  if (state.draft?.type === 'move' && !state.pending && kernelState === 'ready') {
    gizmo?.cancelDrag();
    if (!moveSession) return;
    const missing = missingReference(moveSession);
    if (missing) { moveSession.notice = `${missing}.`; render(editor.state); return; }
    const feature = candidateMove();
    if (await editor.apply(feature, moveCopyMetadata(feature))) { setMoveSession(null); render(editor.state); }
    else if (moveSession) { moveSession.notice = editor.state.error; render(editor.state); }
    return;
  }
  if (isConstruction(state.draft) && !state.pending && kernelState === 'ready') {
    planeGizmo?.cancelDrag();
    const feature = candidatePlane();
    if (planeSession && feature && await editor.apply(feature)) { setPlaneSession(null); planeToolState.cancel(); setLastLivePlane(null); render(editor.state); }
    return;
  }
  if (state.draft?.type === 'round' && !state.pending && kernelState === 'ready') {
    // Committing evaluates the sizes exactly; the drag that ends here asks for no preview of them.
    if (roundSession) roundSession.confirming = true;
    roundGizmo?.cancelDrag();
    roundPacer.cancel();
    const committing = roundSession;
    if (roundSession && await editor.apply(candidateRound())) { setRoundSession(null); setSelectedEdgeKeys([]); render(editor.state); }
    else if (committing) { committing.confirming = false; render(editor.state); }
    return;
  }
  if (state.draft?.type === 'face' && !state.pending && kernelState === 'ready') {
    // Committing evaluates the face edit exactly; the drag that ends here asks for no preview of it.
    if (faceSession) faceSession.confirming = true;
    faceGizmo?.cancelDrag();
    faceCommand.pacer.cancel();
    const committing = faceSession;
    if (faceSession && await editor.apply(candidateFace())) { setFaceSession(null); render(editor.state); }
    else if (committing) { committing.confirming = false; render(editor.state); }
    return;
  }
  if (state.draft?.type === 'extrude' && !state.pending && kernelState === 'ready') {
    // Committing evaluates the extrude exactly; the drag that ends here asks for no preview of it.
    // A second OK / Enter (or another command committing this one) while the first waits for a mix's Objects or commits waits for
    // the first instead of starting another; a commit that fails or throws leaves the session open to OK again (commitOnce).
    const committing = extrudeSession;
    await commitOnce(committing, async () => {
      faceGizmo?.cancelDrag();
      extrudeGizmo2?.release();
      extrudeCommand.pacer.cancel();
      extrudeOptions.stopPicking();
      if (extrudeSession && await settleInferredObjects(extrudeSession)) { const feature = candidateExtrude(); if (await editor.apply(feature, newComponentMetadata(feature))) { setExtrudeSession(null); render(editor.state); } }
    }, { open: () => Boolean(committing) && extrudeSession === committing, settled: () => render(editor.state) });
    return;
  }
  if (!state.draft || state.pending || kernelState !== 'ready') return;
  // Committing evaluates the primitive exactly; the drag that ends here asks for no preview of it.
  setPrimitiveConfirming(true);
  try {
    endDrag();
    gizmo?.cancelDrag();
    primitiveCommand.pacer.cancel();
    if (await editor.apply(candidate())) { current().cancel(); setHighlighted(undefined); render(editor.state); }
  } finally { setPrimitiveConfirming(false); }
}
export function clearPlacement() {
  if (current().state.phase === 'idle') return;
  endDrag();
  gizmo?.cancelDrag();
  if (editor.state.draft) editor.cancel();
  current().clearPlane();
  setHighlighted(undefined);
  render(editor.state);
}
export function choosePlane(support) {
  if (sketchUI?.choose(support)) { render(editor.state); return; }
  if (current().choosePlane(support)) render(editor.state);
}
