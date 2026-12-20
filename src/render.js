// render(): the one description of the interface, drawn from the editor state after every change (the panels, the model and its
// previews, the handles, the Browser, the ribbon's enabled commands, the messages and the data-* hooks the tests read).
import { isViewCommand } from './analysis.js';
import { isAssetFeature } from './asset-features.js';
import { designAppearances, renderProperties } from './body-properties.js';
import { bodyVisibilityAvailable, placeBodyRows, renderBodies, renderSelectedRows } from './body-rows.js';
import { formatMm } from './box-params.js';
import { renderAnalysis } from './browser-folders.js';
import { currentSelection, describeFace, pickingAllowed, renderHover, selectOptions, selectUI, selectionAllowed, selectionText, setHoverContext, setPreselectOther, setSelectView } from './canvas-selection.js';
import { renderAnchorCentres, renderCenterMarker } from './centre-snap-ui.js';
import { combineButton, combineFeature, combineMenuItem, isCombineValid, renderCombine } from './combine-ui.js';
import { combineEqual, isCombine } from './combine.js';
import { flowNotice, flowSwitchable, openCommand, renderCommandFlow, runningCommands, setFlowNotice } from './command-flow-ui.js';
import { endEditFromTimeline, timelineReEdit } from './command-lifecycle.js';
import { assemblyOf, bodyColorMap, componentRows, featureOwners, hiddenBodySet, meshGroupColors } from './component-model.js';
import { constructionMarks } from './construct-scene.js';
import { isAxisOrPoint } from './construction-axes.js';
import { publishMarks } from './construction-picks.js';
import { constructionScene, hiddenPlanes, hoverPlaneId, planeButton, planeEffects, planeGizmo, planeToolState, renderConstruction, renderPlane, resolvedPreview, setLastLivePlane } from './construction-ui.js';
import { isConstruction } from './construction.js';
import { LAYOUTS } from './dimension-layouts.js';
import { isDisplayFeature } from './display-features.js';
import { filterMeshBodies } from './display-mesh.js';
import { describeFeature, isCreateFeature, isPlane } from './document.js';
import { renderedShape, setFullRendered } from './drag-frames.js';
import { loadingText, pendingText, syncEngineActions, trackPending } from './engine-status.js';
import { refreshExpressionFields, updateParameterContext } from './expression-field.js';
import { EXTRUDE_EMPTY_PROMPT, extrudeButton, extrudeCommand, extrudeEmpty, extrudeFaceRecords, extrudeHandoverPick, extrudeHoverRecord, extrudeInstant, extrudeMenuItem, extrudeObjectsPicking, extrudeOptions, extrudePickSession, extrudeTargetsOf, renderExtrude } from './extrude-ui.js';
import { isFaceOp } from './face-ops.js';
import { faceKey, resolveSelection } from './face-selection.js';
import { isForm } from './form-features.js';
import { tally } from './frame-counters.js';
import { bodyPickable, hiddenPickBodies, keyBody, pickableSelection } from './hidden-pick.js';
import { holeInstant, profileCommand, profileInstant, profileShown, setProfileShown } from './instant-previews.js';
import { isAssemblyFeature } from './joint-math.js';
import { axialFacesJson, bodyBounds, bodyBoundsJson, bodyVolumesJson, modelFocus } from './mesh-bounds.js';
import { commandNote, dismissNotice, fileFailures, flowNoteOf, lastingCommands, noticeDismissed, panelLineText, previewName, projectNote, refusal, repairStep, setCommandNote, setProjectNote, setRefusal, setStatusWritten, setUnexpectedError, shownFileFailure, unexpectedError } from './message-routing.js';
import { failedSteps, routeMessages, showPanelMessage } from './messages.js';
import { draggedMesh } from './move-drag-view.js';
import { isMoveValid } from './move-math.js';
import { missingReference, movePrompt } from './move-session.js';
import { candidateFace, faceCommand, faceInstant, isFaceValid, moveButton, moveDragTarget, renderMove } from './move-ui.js';
import { activeDoc, documentList } from './open-documents.js';
import { candidate, current, isValid, optionUnit, optionsOf, overlayMode, pendingOperation, placementLabel, positionOverlay, primitiveCommand, primitiveInstant, renderOptionRows, setInput, setOverlayMode, setShown, shown, texts, toNumber } from './primitive-ui.js';
import { PRIMITIVES, PRIMITIVE_TYPES, primitiveHasHeight } from './primitives.js';
import { updatedText } from './reload.js';
import { selectionKey } from './round-auto.js';
import { armedEdges, armedFillet, candidateRound, isRoundValid, renderRound, roundButton, roundGizmo, roundHeldNote, roundInstant, roundPacer, roundProxyMemo, roundSetsOf, setArmedEdges, setAutoFilletDismissed } from './round-ui.js';
import { describeSelection, kindsInSelection, selectModeActive, selectableEdges, selectionSize, vertexRecords } from './selection.js';
import { faceId, isShellBody, samePicture, shellOfSession } from './shell-session.js';
import { candidateShell, isShellValid, modifyShellItem, renderShell, shellButton, shellCommand, shellFaceRecords, shellGizmo, shellHoverRecord, shellInstant } from './shell-ui.js';
import { describeShell, isShell, shellEqual } from './shell.js';
import { displayName, featuresBefore, geometryFeatures, movedLater as movedLaterIn, timelinePositionOf, touchedLater } from './timeline-view.js';
import { setGizmoFieldLater } from './typed-handles.js';
import { POSITION, SLOTS, assembleItems, assembleTools, canvasButton, chamferButton, constructItems, constructMenuButton, container, cornerHandles, createButtons, createMenuItems, fitButton, formButtons, formMenuItems, heightHandle, insertItems, insertMenuItems, inspectMenu, labelInputs, labels, measureButton, modifyAlignItem, modifyAppearanceItem, modifyChamferItem, modifyCommandItems, modifyManageMaterialsItem, modifyMaterialItem, modifyMoveItem, modifyParametersItem, modifyPressPullItem, modifyRoundItem, modifySplitItem, okButton, operationSelect, overlay, panel, panelInputs, panelRows, panelTitle, partItems, patternButton, patternMenuItems, placementChip, placementClear, positionInputs, positionRows, pressPullButton, prompt, quickCommands, redoButton, selectButton, selectModeButtons, splitButton, status, undoButton, validateItem } from './app-elements.js';
import { activeType, alignUI, appearanceUI, assembleBrowser, assembleUI, assetUI, bomUI, canvasNotice, combineSession, componentUI, createUI, displayedMesh, drag, drawingUI, editor, extrudeSession, faceSession, formUI, highlighted, insertUI, inspectMenuMeasure, inspectUI, measureOverlay, isolationUI, kernelDetail, kernelError, kernelState, libraryUI, materialUI, meshGroupsOn, modifyUI, moveSession, notice, parametersUI, partsUI, patternSpeedupUI, patternUI, planeSession, pointer, positionDrag, positionTexts, positionable, pressPullArmed, projectUI, recoveryUI, roundSession, setCombineSession, setDisplayedMesh, setExtrudeSession, setFaceSession, setHighlighted, setHistoricalEdit, setMoveSession, setPlaneSession, setPositionable, setRoundSession, setShellSession, shellSession, sketchUI, solidAnalysisUI, splitUI, storeUI, threadUI, timelineUI, viewport, viewportError } from './app-state.js';
import { assignPickableSelection, preselectEdgeKey, preselectKey, selectedComponentIds, selectedEdgeKeys, selectedKeys, selectedPlaneId, selectedSketchKeys, selectedVertexKeys, selection, selectionSignature, setPreselectEdgeKey, setPreselectKey, setSelectedComponentIds, setSelectedEdgeKeys, setSelectedKeys, setSelectedPlaneId, setSelectedSketchKeys, setSelectedVertexKeys, setSelectionList, setSelectionSignature } from './selection-state.js';
import { fileErrorText } from './document-switching.js';
import { partTargetComponent, startPressPull } from './command-starters.js';
import { renderInstanceEditWarnings } from './instance-edit-ui.js';
import { renderEditContext } from './edit-context-ui.js';
const $ = (selector) => document.querySelector(selector);
const editContextElement = $('#edit-context');
export const idleForInsert = (state) => kernelState === 'ready' && !viewportError && !state.pending && (!state.draft || (sketchUI?.active && Boolean(sketchUI.drawingPlane))) && !insertUI?.active
  && !runningCommands(['sketch']).length;
// A finished sketch that is shown and has something in it can be measured even when the document has no solid yet.
export const visibleSketchContent = (state) => geometryFeatures(state).some((feature) => feature.type === 'sketch' && !sketchUI?.isHidden(feature.id) && ((feature.entities?.length ?? 0) + (feature.points?.length ?? 0)) > 0);
let lastDocumentId = null;
let libraryOpenPending = new URLSearchParams(window.location.search).has('library');
let libraryEnsured = false;
// Resolved feature lists, newest first (resolvedOrNull), and the `features` test hook of the last document rendered (render): the
// editor's feature lists are immutable (editor.js), so both are remembered by identity.
let featuresHook = { features: null, text: null };
let sceneSignature = '';
let marksSignature = '';
export const currentPrompt = () => (solidAnalysisUI?.planePicking() ? solidAnalysisUI.prompt() : insertUI?.active ? insertUI.prompt() : patternUI?.active && (patternUI.session?.hover || patternUI.session?.featureHover) ? patternUI.prompt() : planeSession ? planeToolState.state.prompt : modifyUI?.active ? modifyUI.prompt() : splitUI?.active ? splitUI.prompt() : formUI?.active ? formUI.prompt() : createUI?.active ? createUI.prompt() : combineSession ? (combineSession.field === 'target' ? 'Select the target body' : 'Select the tool bodies') : shellSession ? (shellSession.field === 'body' ? 'Select the body to hollow' : 'Select faces to remove (click again to deselect)') : moveSession ? movePrompt(moveSession) || current().state.prompt : extrudeEmpty ? EXTRUDE_EMPTY_PROMPT : extrudeObjectsPicking && extrudeTargetsOf() ? 'Click bodies to add them to Objects (click again to remove)' : extrudeSession && !extrudeOptions.picking ? 'Click flat faces or closed sketch profiles to add them to the extrude (click again to remove)' : current().state.prompt);
// Read-only hook text for a feature: imported meshes and library geometry carry big arrays, so they are summarised.
const featureForHook = (feature) => (isDisplayFeature(feature) ? { ...feature, image: { ...feature.image, data: feature.image.data.length } } : isAssetFeature(feature) ? { id: feature.id, type: feature.type, name: feature.name, ...(feature.timelineSuppressed ? { timelineSuppressed: true } : {}), ...(feature.type === 'mesh' ? { triangles: feature.triangles.length / 3 } : {}), ...(feature.spec ? { spec: feature.spec } : {}), ...(feature.link ? { link: feature.link } : {}), ...(feature.body ? { body: feature.body } : {}), ...(feature.angle !== undefined ? { angle: feature.angle } : {}), ...(feature.level ? { level: feature.level, tolerance: feature.tolerance } : {}), ...(feature.source ? { source: feature.source } : {}), ...(feature.targets ? { targets: feature.targets } : {}), ...(feature.transform ? { transform: feature.transform } : {}), ...(feature.transforms ? { transforms: feature.transforms } : {}), ...(feature.geometry ? { geometry: feature.geometry.length } : {}) } : feature);

// `drag`: a frame of a live handle drag (drawDragFrame). It draws everything the drag changes (the model, the instant preview or
// exact preview, the handles and the value field, the dragged command's panel, the status line and the read-only data-* hooks)
// and leaves out what a handle drag cannot change (the other panels, the Browser, the timeline, the ribbon's states), which the
// full render at the drag's end (or when the pointer rests) brings up to date.
export function render(state, { drag: dragging = false } = {}) {
  tally(dragging ? 'dragFrames' : 'renders');
  setGizmoFieldLater(true);
  if (!dragging) setFullRendered(renderedShape(state));
  // A blocked start's notice ends with the command it was about, or when the engine changes state.
  if (flowNotice && ((flowNotice.open && openCommand(state)?.id !== flowNotice.open) || flowNotice.engine !== kernelState)) setFlowNotice(null);
  // Fields evaluate expressions against the committed document's parameters; their fx indications follow what render wrote.
  if (!dragging) {
    updateParameterContext(state);
    queueMicrotask(refreshExpressionFields);
  }
  // Press Pull waits for a selection, then routes it (after this render, so the selection is complete).
  if (pressPullArmed && !state.draft && !state.pending && (selectedKeys.length || selectedEdgeKeys.length || sketchUI?.selectedProfile)) queueMicrotask(() => { if (pressPullArmed) startPressPull(); });
  // Measure ends itself when the kernel is lost or the document changes under it; it never edits the document.
  // Component visibility is a display filter: hidden bodies are absent from the mesh the viewport and Measure see (drawn, hit-tested,
  // depth-tested and snapped to), and present in the accepted document and in analyses of it.
  // Temporary Isolate (isolation-ui.js) hides the other bodies the same way, without changing the document.
  isolationUI?.sync(state);
  const documentAssembly = assemblyOf(state.metadata);
  const assembly = isolationUI ? isolationUI.assembly(documentAssembly) : documentAssembly;
  const acceptedIds = state.mesh?.bodies.map(({ id }) => id) ?? [];
  const acceptedHidden = hiddenBodySet(assembly, acceptedIds);
  const acceptedView = filterMeshBodies(state.mesh, acceptedHidden);
  const viewOfState = state.mesh && acceptedView !== state.mesh ? { ...state, mesh: acceptedView } : state;
  setSelectView({ mesh: acceptedView, assembly });
  if (!dragging) {
    solidAnalysisUI?.sync(kernelState !== 'ready' || Boolean(viewportError));
    assetUI?.sync(state, { unavailable: kernelState !== 'ready' || Boolean(viewportError) });
    libraryUI?.sync(state, { unavailable: kernelState !== 'ready' || Boolean(viewportError) });
    partsUI?.sync();
    bomUI?.sync(state);
    if (state.documentId !== lastDocumentId) { lastDocumentId = state.documentId; setProjectNote(''); setUnexpectedError(''); setRefusal(null); }
    projectUI?.sync(state, { unavailable: kernelState !== 'ready' || Boolean(viewportError) });
    recoveryUI?.observe(activeDoc, state);
    storeUI?.observe(activeDoc, state);
    // A page opened from the library ("Open in New Tab") builds its document from the stored record once the kernel is ready.
    if (libraryOpenPending && libraryUI && kernelState === 'ready' && !state.pending && !state.draft) { libraryOpenPending = false; void libraryUI.openFromUrl(new URLSearchParams(window.location.search)); }
    // Linked components need the library to say whether their source still exists.
    if (!libraryEnsured && libraryUI && kernelState === 'ready' && state.mesh?.bodies.some((body) => body.link && !body.link.kind)) { libraryEnsured = true; void libraryUI.ensure().catch(() => {}); }
    // Measure over an open edit follows the model it measures (measure-overlay-ui.js): null once that edit has ended.
    const measureView = measureOverlay ? measureOverlay.view(viewOfState, { hiddenMesh: (mesh) => filterMeshBodies(mesh, hiddenBodySet(assembly, mesh?.bodies.map(({ id }) => id) ?? [])) }) : viewOfState;
    inspectUI?.sync(measureView ?? viewOfState, { unavailable: kernelState !== 'ready' || Boolean(viewportError) || measureView === null });
  }
  const measuring = Boolean(inspectUI?.active);
  const active = current();
  // A finished or discarded edit session always returns the command to idle.
  if (active.state.phase === 'edit' && !state.draft) { active.cancel(); primitiveCommand.end(); }
  const sketchDraft = ['sketch', 'profile-extrude'].includes(state.draft?.type);
  // An Align is stored as a Move but runs its own command (align-ui.js).
  const movingDraft = state.draft?.type === 'move' && !alignUI?.owns(state.draft);
  let aligning = Boolean(alignUI?.active);
  const facingDraft = state.draft?.type === 'face';
  const extrudingDraft = state.draft?.type === 'extrude';
  const roundingDraft = state.draft?.type === 'round';
  const shellingDraft = state.draft?.type === 'shell';
  const splittingDraft = state.draft?.type === 'split';
  const modifyDraft = isFaceOp(state.draft);
  const formDraft = isForm(state.draft);
  const createDraft = isCreateFeature(state.draft);
  const planeDraft = isConstruction(state.draft);
  const threadDraft = state.draft?.type === 'thread';
  const threading = Boolean(threadUI?.active) && threadDraft;
  const patternDraft = state.draft?.type === 'pattern';
  const pattering = Boolean(patternUI?.active) && patternDraft;
  if (planeSession?.hasDraft && !planeDraft) { planeGizmo?.cancelDrag(); setPlaneSession(null); planeToolState.cancel(); setLastLivePlane(null); }
  const planing = Boolean(planeSession);
  const combiningDraft = state.draft?.type === 'combine';
  if (combineSession && !combiningDraft) setCombineSession(null);
  if (patternUI?.active && !patternDraft) patternUI?.cancel();
  if (moveSession?.phase === 'edit' && !movingDraft) setMoveSession(null);
  if (faceSession && !facingDraft) { setFaceSession(null); faceCommand.end(); }
  // A session handed over from a sketch-profile Extrude (beginExtrude `carried`) owns the draft before its first preview replaces it,
  // while the draft is still the stored step it reopened (a sketch-profile Extrude).
  if (extrudeSession && !extrudingDraft && !(extrudeSession.handover && state.draft)) { setExtrudeSession(null); extrudeCommand.end(); }
  if (roundSession && !roundingDraft) { roundGizmo?.cancelDrag(); setRoundSession(null); roundPacer.cancel(); roundProxyMemo.clear(); setAutoFilletDismissed(selectionKey(selectedEdgeKeys)); }
  if (shellSession && !shellingDraft) { shellGizmo?.cancelDrag(); setShellSession(null); shellCommand.end(); }
  splitUI?.sync(state);
  formUI?.sync(state);
  createUI?.sync(state);
  modifyUI?.sync(state);
  alignUI?.sync(state);
  aligning = Boolean(alignUI?.active);
  assembleUI?.sync(state);
  const assembling = Boolean(assembleUI?.active);
  // A body that is hidden (itself or through its component) can no longer be selected.
  const bodyIds = acceptedView?.bodies.map(({ id }) => id) ?? [];
  setSelectionList(selection.filter((id) => bodyIds.includes(id)));
  // Nor can its faces, edges or vertices, selected or under the pointer (hidden-pick.js), whatever command is open.
  assignPickableSelection(pickableSelection({ faces: selectedKeys, edges: selectedEdgeKeys, vertices: selectedVertexKeys }, acceptedHidden));
  if (!bodyPickable(acceptedHidden, keyBody(preselectKey))) setPreselectKey(null);
  if (!bodyPickable(acceptedHidden, keyBody(preselectEdgeKey))) setPreselectEdgeKey(null);
  // Reference geometry that rolled out of the model (future, suppressed or broken) can no longer be selected.
  if (selectedPlaneId && !geometryFeatures(state).some((feature) => feature.id === selectedPlaneId)) setSelectedPlaneId(null);
  const { phase, support, hover, size } = active.state;
  const promptText = currentPrompt();
  const toolOn = phase !== 'idle';
  const assetDraft = isAssetFeature(state.draft);
  const editing = Boolean(state.draft) && !movingDraft && !(state.draft.type === 'move') && !facingDraft && !extrudingDraft && !roundingDraft && !combiningDraft && !shellingDraft && !splittingDraft && !modifyDraft && !formDraft && !createDraft && !planeDraft && !sketchDraft && !patternDraft && !assetDraft && !threadDraft && !isDisplayFeature(state.draft) && !isAssemblyFeature(state.draft);
  const combining = Boolean(combineSession) && combiningDraft;
  const rounding = Boolean(roundSession) && roundingDraft;
  const shelling = Boolean(shellSession) && shellingDraft;
  const splitting = Boolean(splitUI?.active) && splittingDraft;
  const modifying = Boolean(modifyUI?.active) && modifyDraft;
  const forming = Boolean(formUI?.active) && formDraft;
  const creating = Boolean(createUI?.active) && createDraft;
  // Revolve / Sweep / Loft and Pipe / Hole / Mirror share one panel contract (form-ui.js, create-ui.js).
  const panelUI = forming ? formUI : creating ? createUI : null;
  // A later Move, face edit or Extrude of the body carries it away from where the handles would stand: edit by the panel alone.
  const shellHistorical = shelling && state.draftIndex !== null && touchedLater(state, state.draftIndex, { type: 'extrude', body: shellSession.body });
  const moving = Boolean(moveSession) || Boolean(faceSession) || Boolean(extrudeSession) || Boolean(roundSession) || Boolean(combineSession) || Boolean(shellSession) || Boolean(splitUI?.active) || Boolean(modifyUI?.active) || Boolean(formUI?.active) || Boolean(createUI?.active) || planing || threading || pattering || Boolean(sketchUI?.active) || measuring || Boolean(solidAnalysisUI?.active) || Boolean(assetUI?.active) || Boolean(libraryUI?.active) || aligning || assembling || Boolean(appearanceUI?.active) || Boolean(materialUI?.active) || Boolean(insertUI?.active);
  // The empty Extrude (nothing picked yet) holds the canvas like any open command; it has no draft.
  const extrudeWaiting = Boolean(extrudeEmpty);
  const movingEdit = Boolean(moveSession) && movingDraft;
  const facingEdit = Boolean(faceSession) && facingDraft;
  const extrudingEdit = Boolean(extrudeSession) && extrudingDraft;
  const type = editing ? state.draft.type : activeType;
  const spec = PRIMITIVES[type];
  // A combine shows its OCCT preview while the preview matches the current selection; otherwise (no
  // valid selection yet, or a refused one) the bodies it can pick from, so nothing stale is shown.
  const combineCandidate = combining && isCombineValid() ? combineFeature(state.draft.id) : null;
  const previewShown = !state.error && combineCandidate && isCombine(state.previewFeature) && combineEqual(state.previewFeature, combineCandidate);
  const inputMesh = combining ? combineSession.inputMesh ?? state.mesh : null;
  // A shell shows its OCCT preview while that preview is for the same body and faces (thickness may lag one pending preview, so a
  // drag never flashes the unshelled model); otherwise the frozen model before the shell, the one its faces are picked on.
  const shellCandidate = shelling && isShellValid() ? candidateShell() : null;
  const shellPreviewShown = !state.error && Boolean(shellCandidate) && isShell(state.previewFeature) &&
    (state.previewPending ? samePicture(state.previewFeature, shellCandidate) : shellEqual(state.previewFeature, shellCandidate));
  const shellMesh = shelling ? (shellPreviewShown ? state.previewMesh : shellSession.inputMesh ?? state.mesh) : null;
  // previewFeature marks a successful preview; its null mesh is a valid empty result, not
  // a missing answer. Terminal reference-only planes explicitly retain the accepted mesh.
  // Split Body shows its OCCT preview while the preview is for the current body and tool; otherwise the frozen model before the split.
  const splitView = splitting ? splitUI.visibleMesh(state) : null;
  const modifyView = modifying ? modifyUI.visibleMesh(state) : null;
  const formView = panelUI ? panelUI.visibleMesh(state) : null;
  // An Extrude object field waiting for a pick shows the model before the extrude, the one its objects are picked on.
  const extrudePick = extrudePickSession();
  // An instant preview draws over the command's input (instant-preview.js); null leaves the picture as it always was.
  // While Measure is open over an edit, the model it measures is drawn, never an instant picture of the edit.
  const measuredMesh = measureOverlay?.displayMesh();
  const instant = measuredMesh !== undefined ? null : rounding ? roundInstant(state) : facingEdit ? faceInstant(state) : extrudingEdit ? extrudeInstant(state) : editing ? primitiveInstant(state) : sketchDraft ? profileInstant(state) : shelling ? shellInstant(state) : creating ? holeInstant(state) : null;
  setProfileShown(instant?.kind === 'profile-extrude');
  if (!sketchDraft) profileCommand.end();
  const mesh = measuredMesh !== undefined ? measuredMesh : instant ? instant.shown : extrudePick?.mesh ? extrudePick.mesh : modifying ? modifyView.mesh : splitting ? splitView.mesh : panelUI ? formView.mesh : shelling ? shellMesh : threading ? threadUI.visibleMesh() : combining ? (previewShown ? state.previewMesh : inputMesh) : pattering ? patternUI.visibleMesh() : (state.previewFeature ? state.previewMesh : state.mesh);
  const fx = planing ? planeEffects(state, mesh) : null;
  // On-canvas handles are drawn in the feature's own frame; a Move after it carries the body
  // elsewhere, so such a feature is edited from the panel fields alone.
  const movedLater = editing && state.draftIndex !== null && movedLaterIn(state, state.draftIndex);
  // A Move, face edit or Extrude whose body later steps touch again is edited from its panel fields:
  // its gizmo would sit where the body was at that step, not where the finished model shows it.
  const historical = Boolean(state.draft) && state.draftIndex !== null && touchedLater(state, state.draftIndex, state.draft);
  setHistoricalEdit(historical);
  setPositionable(editing && !movedLater);
  setShown(editing && !movedLater ? (state.previewFeature || (isValid(state.draftResolved) ? state.draftResolved : null)) : null);
  const sizing = phase === 'size';
  setOverlayMode(sizing ? 'size' : shown ? 'edit' : null);

  const shownIds = mesh?.bodies.map(({ id }) => id) ?? [];
  let viewMesh = mesh === state.mesh ? acceptedView : filterMeshBodies(mesh, hiddenBodySet(assembly, shownIds));
  // The model a command picks its input on (before the command), or null. Hidden bodies are never pickable, in it as on the
  // displayed model: the viewport strips them from both and from every record list a pick is handed (hidden-pick.js).
  // (A sketch-profile Extrude's own model before the step only once the canvas has been clicked or its Objects, To Object or From
  // Object field has picked on it: sketch-ui.js extrudeFacePickMesh. It is then kept for the rest of the Extrude, so a field opened
  // again builds no pick mesh again; a face picked there hands over to the face Extrude without dropping it: extrudeHandoverPick.)
  if (sketchUI?.extrusionPick && sketchUI.extrudeInputMesh && ((extrudePick && extrudePick.mesh === sketchUI.extrudeInputMesh) || (extrudeObjectsPicking && sketchUI.extrudeTargets))) sketchUI.wantFacePick();
  const bodyPickSource = extrudePick ? extrudePick.mesh : extrudeObjectsPicking && sketchUI?.extrudeTargets ? sketchUI.extrudeInputMesh : sketchUI?.extrusionPick ? sketchUI.extrudeFacePickMesh : extrudingEdit ? extrudeSession.inputMesh : facingEdit ? faceSession.inputMesh : rounding ? roundSession.inputMesh : modifying ? modifyUI.pickMesh() : splitting ? splitUI.pickMesh() : panelUI ? panelUI.pickMesh() : shelling ? shellSession.inputMesh : threading ? threadUI.inputMesh : combining ? inputMesh : pattering ? patternUI.session.inputMesh : extrudeHandoverPick;
  viewport?.setHiddenBodies(hiddenPickBodies(assembly, state.mesh, mesh, bodyPickSource));
  const dragTarget = moveDragTarget(state);
  if (dragTarget && dragTarget.base === mesh) viewMesh = draggedMesh(viewMesh, dragTarget.ids, dragTarget.from, dragTarget.to);
  if (viewport && viewMesh !== displayedMesh) {
    viewport.setMesh(viewMesh);
    setDisplayedMesh(viewMesh);
    // Read-only hook: the ids of the bodies drawn (hidden ones are not), in model order.
    container.dataset.shownBodies = (viewMesh?.bodies ?? []).map(({ id }) => id).join(',');
    setHighlighted(undefined); // face triangles move with the mesh
    setSelectionSignature(undefined);
  }
  viewport?.setInstantPreview(instant && viewMesh ? instant.proxy : null);
  viewport?.setGhost(creating && createUI.kind === 'hole' ? createUI.ghost() : null);
  viewport?.setBodyPickMesh(bodyPickSource ?? null);
  viewport?.setDraft(measuredMesh !== undefined ? measureOverlay.source === 'preview' : editing || movingEdit || facingEdit || extrudingEdit || rounding || combining || shelling || splitting || modifying || forming || creating || (aligning && Boolean(state.draft)) || (isAssemblyFeature(state.draft) && Boolean(state.previewFeature)));
  viewport?.setSelectedBodies(aligning ? alignUI.selectedBodies() : assembling ? assembleUI.selectedBodies() : modifying ? modifyUI.targetBodies() : splitting ? splitUI.targetBodies() : combining ? [combineSession.target].filter(Boolean) : pattering ? patternUI.selectedBodies() : creating ? createUI.selectedBodies() : measuring ? inspectUI.selectedBodies() : solidAnalysisUI?.active ? solidAnalysisUI.selectedBodies() : libraryUI?.active ? libraryUI.selectedBodies() : selection, splitting ? splitUI.toolBodies() : combining ? combineSession.tools : []);
  viewport?.setPlanePicking(Boolean(insertUI?.planePicking()) || Boolean(extrudePick) || phase === 'plane' || Boolean(sketchUI?.planePicking) || (planing && planeToolState.wantsAny().includes('plane')) || (splitting && splitUI.planePicking()) || (modifying && modifyUI.planePicking()) || (panelUI && panelUI.planePicking()) || Boolean(solidAnalysisUI?.planePicking()));
  // Highlight the support: an origin plane, or the picked flat face while the mesh is the
  // accepted one (a face's triangles are not tracked through previews).
  const supported = phase === 'plane' ? hover : support;
  let target = null;
  if (supported) target = supported.face ? (phase === 'edit' ? null : { face: supported.face }) : { origin: supported.placement.origin ?? null };
  else if (!toolOn && editing) target = state.draft.placement?.origin ? { origin: state.draft.placement.origin } : null;
  if (fx) target = { origin: fx.hoverOrigin ?? fx.originPlane };
  else if (splitting) target = { origin: splitUI.originHighlight() };
  else if (modifying) target = { origin: modifyUI.originHighlight() };
  else if (panelUI) target = { origin: panelUI.originHighlight() };
  else if (solidAnalysisUI?.planePicking()) target = solidAnalysisUI.pickHighlight();
  const key = target ? JSON.stringify(target.face ? { body: target.face.body, plane: target.face.plane } : target) : '';
  if (viewport && key !== highlighted) {
    setHighlighted(key);
    viewport.highlightPlane(target?.origin ?? null);
    viewport.highlightFace(target?.face ?? null);
  }
  const planeSupport = modifying ? modifyUI.constructionStatus() : splitting ? splitUI.constructionStatus() : panelUI ? panelUI.constructionStatus() : solidAnalysisUI?.planePicking() ? solidAnalysisUI.constructionStatus() : {
    hover: phase === 'plane' ? hover?.placement?.construction ?? null : null,
    chosen: (phase === 'plane' ? null : support?.placement?.construction) ?? (editing ? state.draft.placement?.construction : null) ?? null,
  };
  const planeItems = constructionScene(state, mesh, fx, planeSupport);
  const splitPatch = splitting ? splitUI.toolPatch(state, mesh) : null;
  if (splitPatch) planeItems.push(splitPatch);
  const sceneKey = JSON.stringify(planeItems);
  if (viewport && sceneKey !== sceneSignature) { sceneSignature = sceneKey; viewport.setConstruction(planeItems); }
  container.dataset.planes = JSON.stringify(planeItems.map(({ id, label, state: status, center, size }) => ({ id, label, state: status, center, size })));
  container.dataset.planeHover = planeSession?.hover ? JSON.stringify(planeSession.hover.ref) : '';
  // Construction axes and points (dashed axes, point markers), drawn like planes and picked by every command that takes them.
  // Keeps the accepted reference geometry when the previewed document cannot resolve.
  const markResolved = resolvedPreview(state);
  const liveMark = planing && isAxisOrPoint(state.draft) ? (state.previewFeature?.id === state.draft.id ? state.previewFeature : isAxisOrPoint(state.draftResolved) ? state.draftResolved : null) : null;
  const markView = modelFocus(mesh);
  const marks = constructionMarks({ resolved: markResolved, live: liveMark, focus: markView.focus, size: markView.size, hidden: hiddenPlanes,
    status: (id) => (fx?.hoverConstruction === id || hoverPlaneId === id || planeSupport.hover === id ? 'hover'
      : selectedPlaneId === id || fx?.constructionIds.has(id) || planeSupport.chosen === id ? 'selected' : 'normal') });
  const marksKey = JSON.stringify(marks);
  if (viewport && marksKey !== marksSignature) { marksSignature = marksKey; viewport.setConstructionMarks(marks); }
  if (viewport) publishMarks({ marks, sketches: markResolved.filter((feature) => feature.type === 'sketch'), project: viewport.project, rect: () => viewport.canvas.getBoundingClientRect(), hidden: (id) => Boolean(sketchUI?.isHidden(id)) });
  const sketch = sizing ? active.sketch() : null;
  if (viewport) {
    if (sketch && size.some((value) => value !== 0)) viewport.setOutline({ plane: sketch.plane, points: PRIMITIVES[activeType].sketch.outline(sketch), style: 'sketch' });
    else if (shown) viewport.setOutline({ plane: shown.plane, points: PRIMITIVES[shown.type].sketch.outline(shown), style: 'edit' });
    else viewport.setOutline(null);
  }
  // Idle selection shows on the accepted model only; a command or edit session hides it.
  const selecting = selectionAllowed(state);
  const picking = pickingAllowed(state);
  const meshFaces = acceptedView?.faces ?? [];
  viewport?.setDisplayColors({
    bodies: componentUI?.colors ? bodyColorMap(assembly, shownIds.filter((id) => viewMesh?.bodies.some((body) => body.id === id))) : new Map(),
    groups: meshGroupsOn ? meshGroupColors(viewMesh) : new Map(),
  });
  viewport?.setAppearances(designAppearances(state, viewMesh));
  const selectedFaces = resolveSelection(selectedKeys, meshFaces);
  if (selectedFaces.length !== selectedKeys.length) setSelectedKeys(selectedFaces.map(faceKey));
  const shownSelection = selecting ? selectedFaces : [];
  // While a round is open, the faces it made are tinted on the model being shown.
  const roundTint = rounding ? (viewMesh?.faces ?? []).filter((face) => face.round && face.round === state.draft.id) : [];
  const tinted = threading ? threadUI.selectedFaces(viewMesh) : roundTint.length ? roundTint : shownSelection;
  const tintShown = fx ? fx.tint : tinted;
  const componentBodyMap = new Map(componentRows(documentAssembly, bodyIds).map((row) => [row.id, row.bodies]));
  // Shell tints its exact faces and the one under the pointer on the frozen model (the preview has already removed them).
  const shellTint = shelling ? shellFaceRecords(shellSession) : [];
  const shellHover = shelling ? shellHoverRecord(shellSession) : null;
  // A face Extrude tints its faces and the one under the pointer on the model before it (the preview has covered or cut them).
  const extrudeTint = extrudingEdit && !extrudePick ? extrudeFaceRecords(extrudeSession) : [];
  const extrudeHover = extrudingEdit && !extrudePick ? extrudeHoverRecord(extrudeSession) : null;
  // The face a face Extrude pre-selects ("body:index", read-only).
  const extrudeHoverMark = extrudeHover ? `${extrudeHover.body}:${extrudeHover.index}` : '';
  if (container && (container.dataset.extrudeHover ?? '') !== extrudeHoverMark) container.dataset.extrudeHover = extrudeHoverMark;
  const extrudeTinting = extrudingEdit && !extrudePick && Boolean(extrudeSession.inputMesh);
  const signature = extrudeTinting ? JSON.stringify(['extrude', extrudeSession.inputRevision, extrudeTint.map(faceId), extrudeHover ? faceId(extrudeHover) : null]) : modifying ? modifyUI.faceSignature() : splitting ? splitUI.faceSignature() : panelUI ? panelUI.faceSignature() : pattering ? patternUI.faceSignature() : shelling ? JSON.stringify(['shell', shellSession.inputRevision, shellTint.map(faceId), shellHover ? faceId(shellHover) : null])
    : null; // the idle tints (selected faces and what is under the pointer) are drawn by renderHover
  if (viewport && signature !== null && signature !== selectionSignature) {
    setSelectionSignature(signature);
    if (extrudeTinting) viewport.setInputFaceSelection(extrudeTint, extrudeHover);
    else if (modifying) { const tint = modifyUI.faceTint(); viewport.setInputFaceSelection(tint.selected, tint.hover); }
    else if (splitting) { const tint = splitUI.faceTint(); viewport.setInputFaceSelection(tint.selected, tint.hover); }
    else if (panelUI) { const tint = panelUI.faceTint(); viewport.setInputFaceSelection(tint.selected, tint.hover); }
    else if (pattering) { const tint = patternUI.faceTint(); viewport.setInputFaceSelection(tint.selected, tint.hover); }
    else if (shelling) viewport.setInputFaceSelection(shellTint, shellHover);
  }
  // Selected edges (kept only while they still exist on the accepted model).
  const edgeRecords = selectableEdges(acceptedView);
  const edgeByKey = new Map(edgeRecords.map((edge) => [edge.key, edge]));
  if (selecting && selectedEdgeKeys.some((key) => !edgeByKey.has(key))) setSelectedEdgeKeys(selectedEdgeKeys.filter((key) => edgeByKey.has(key)));
  const shownEdges = selecting ? selectedEdgeKeys.map((key) => edgeByKey.get(key)) : [];
  // Vertices and components live only on the idle accepted model: a running command clears them (as it consumes faces and edges), and
  // one that no longer exists, or a component whose bodies are no longer all selected, drops out.
  const vertexByKey = new Map(vertexRecords(acceptedView).map((vertex) => [vertex.key, vertex]));
  if (Boolean(sketchUI?.active) || phase !== 'idle' || state.draft || moveSession || faceSession || extrudeSession || extrudeEmpty || roundSession || combineSession || shellSession || splitUI?.active || modifyUI?.active || formUI?.active || createUI?.active || planeSession) {
    setSelectedVertexKeys([]); setSelectedComponentIds([]); setSelectedSketchKeys([]); setPreselectOther(null);
  } else {
    if (selectedVertexKeys.some((key) => !vertexByKey.has(key))) setSelectedVertexKeys(selectedVertexKeys.filter((key) => vertexByKey.has(key)));
    setSelectedComponentIds(selectedComponentIds.filter((id) => (componentBodyMap.get(id) ?? []).length && componentBodyMap.get(id).every((body) => selection.includes(body))));
  }
  const shownVertices = selecting ? selectedVertexKeys.map((key) => vertexByKey.get(key)).filter(Boolean) : [];
  const splitLines = splitting ? splitUI.edgeLines() : panelUI ? panelUI.edgeLines() : pattering ? patternUI.edgeLines() : null;
  // The edge layer's lines that do not follow the pointer in idle selection; renderHover adds what is under it.
  const edgeBase = {
    selected: splitLines ? splitLines.selected : fx ? fx.lines : rounding ? roundSetsOf(roundSession).flatMap((set) => set.points ?? []) : shownEdges.map((edge) => edge.points),
    preselect: splitLines ? splitLines.hover : fx ? fx.hoverLines : null,
    vertices: fx ? [] : modifying ? modifyUI.points() : shownVertices.map((vertex) => vertex.point),
    preVertex: fx ? null : modifying ? modifyUI.hoverPoint() : null,
    idleEdge: !splitLines && !fx,
    idleVertex: !fx && !modifying,
  };
  container.dataset.edges = JSON.stringify(shownEdges.map((edge) => edge.key));
  container.dataset.selection = JSON.stringify(shownSelection.map((face) => describeFace(face, state)));
  // Per-body counts of selected faces, edges and vertices, for the Browser rows.
  const subCounts = new Map();
  const bump = (body, kind) => { const entry = subCounts.get(body) ?? { faces: 0, edges: 0, vertices: 0 }; entry[kind]++; subCounts.set(body, entry); };
  if (selecting) {
    shownSelection.forEach((face) => bump(face.body, 'faces'));
    shownEdges.forEach((edge) => bump(edge.body, 'edges'));
    shownVertices.forEach((vertex) => bump(vertex.body, 'vertices'));
  }
  selectButton.setAttribute('aria-pressed', String(!toolOn && !editing && !rounding && !shelling && !threading && !splitting && !modifying && !sketchUI?.active && !measuring));
  container.dataset.tool = phase;
  // Read-only hook for tests: what a click would choose as the support right now.
  container.dataset.hover = hover ? (hover.face ? `face ${hover.face.normal}` : hover.placement.origin) : '';

  const unavailable = kernelState !== 'ready' || Boolean(viewportError);
  if (!dragging) {
    // An open Solid command that starting another accepts first (see "Command flow"): while it is open the tool buttons stay
    // available. `held` is what used to disable them: a command (or a sketch) that a new start may not end.
    const held = (toolOn || Boolean(state.draft) || moving || extrudeWaiting) && !flowSwitchable(state);
    const cannotStart = unavailable || state.pending || held;
    for (const kind of PRIMITIVE_TYPES) {
      if (createButtons[kind]) {
        createButtons[kind].disabled = cannotStart;
        createButtons[kind].setAttribute('aria-pressed', String(toolOn && activeType === kind));
      }
      createMenuItems[kind].disabled = cannotStart;
    }
    // The Appearance and Physical Material dialogs only edit metadata: Undo and Redo stay available while they are open.
    const historyBlocked = (moving || extrudeWaiting) && !((appearanceUI?.active || materialUI?.active) && !runningCommands(['appearance', 'material']).length);
    // A drawing command panel is an edit session like any other: Undo and Redo wait until it is finished or cancelled.
    const drawingEdit = Boolean(drawingUI?.editing);
    undoButton.disabled = unavailable || toolOn || historyBlocked || drawingEdit || !state.canUndo;
    redoButton.disabled = unavailable || toolOn || historyBlocked || drawingEdit || !state.canRedo;
    moveButton.disabled = unavailable || !bodyIds.length || state.pending || held;
    moveButton.setAttribute('aria-pressed', String(Boolean(moveSession) || Boolean(faceSession)));
    const cannotExtrude = unavailable || (!bodyIds.length && !geometryFeatures(state).some(feature => feature.type === 'sketch')) || state.pending || held;
    extrudeButton.disabled = cannotExtrude;
    extrudeMenuItem.disabled = cannotExtrude;
    extrudeButton.setAttribute('aria-pressed', String(Boolean(extrudeSession || extrudeEmpty || sketchUI?.extrudeOptions)));
    const cannotCombine = unavailable || bodyIds.length < 2 || state.pending || held;
    // Pattern tool: needs at least one body and no other session
    const cannotPattern = unavailable || !bodyIds.length || state.pending || held;
    if (patternButton) { patternButton.disabled = cannotPattern; patternButton.setAttribute('aria-pressed', String(pattering)); }
    Object.values(patternMenuItems).forEach(item => { if (item) item.disabled = cannotPattern; });
    combineButton.disabled = cannotCombine;
    combineMenuItem.disabled = cannotCombine;
    combineButton.setAttribute('aria-pressed', String(combining));
    roundButton.disabled = unavailable || !edgeRecords.length || state.pending || held;
    modifyRoundItem.disabled = roundButton.disabled;
    chamferButton.disabled = roundButton.disabled;
    modifyChamferItem.disabled = roundButton.disabled;
    // Auto-invoke Fillet: an edge selection arms it (round-auto.js) when Fillet could start now.
    setArmedEdges(selecting && !roundButton.disabled ? armedFillet(shownEdges) : null);
    // Shell needs an exact solid; mesh and surface bodies cannot be hollowed.
    shellButton.disabled = unavailable || !(state.mesh?.bodies ?? []).some((body) => isShellBody(state.mesh, body.id)) || state.pending || held;
    modifyShellItem.disabled = shellButton.disabled;
    // Split Body needs an exact solid to divide; mesh and open surface bodies cannot be split.
    splitButton.disabled = unavailable || !(state.mesh?.bodies ?? []).some((body) => body.kind !== 'mesh' && body.kind !== 'surface') || state.pending || held;
    modifySplitItem.disabled = splitButton.disabled;
    // Face-level Modify commands need an exact solid (Remove takes any body); Press Pull also works on a sketch profile.
    const solidBodies = (state.mesh?.bodies ?? []).some((body) => body.kind !== 'mesh' && body.kind !== 'surface');
    const modifyBlocked = unavailable || state.pending || held;
    for (const item of modifyCommandItems) item.disabled = modifyBlocked || !(item.dataset.modify === 'remove' ? bodyIds.length : solidBodies);
    pressPullButton.disabled = modifyBlocked || !(solidBodies || geometryFeatures(state).some((feature) => feature.type === 'sketch'));
    pressPullButton.setAttribute('aria-pressed', String(pressPullArmed));
    modifyPressPullItem.disabled = pressPullButton.disabled;
    splitButton.setAttribute('aria-pressed', String(splitting));
    // Revolve and Sweep need a profile (a finished sketch or a body face); Loft needs at least two.
    const cannotForm = unavailable || (!bodyIds.length && !geometryFeatures(state).some((feature) => feature.type === 'sketch')) || state.pending || held;
    for (const kind of ['revolve', 'sweep', 'loft']) {
      if (formButtons[kind]) { formButtons[kind].disabled = cannotForm; formButtons[kind].setAttribute('aria-pressed', String(forming && formUI.kind === kind)); }
      formMenuItems[kind].disabled = cannotForm;
    }
    // Pipe needs a path (a sketch curve or a body edge); Hole needs a body to cut; Mirror needs something to mirror.
    const createBusy = unavailable || state.pending || held;
    // Rib and Web need a sketch to grow from and a body to grow to.
    const ribReady = !createBusy && bodyIds.length > 0 && geometryFeatures(state).some((feature) => feature.type === 'sketch');
    const cannotCreate = { pipe: createBusy || (!bodyIds.length && !geometryFeatures(state).some((feature) => feature.type === 'sketch')), hole: createBusy || !bodyIds.length, mirror: createBusy || !bodyIds.length, rib: !ribReady, web: !ribReady, 'boundary-fill': createBusy || !bodyIds.length };
    for (const kind of ['pipe', 'hole', 'mirror', 'rib', 'web', 'boundary-fill']) {
      $(`#create-menu-${kind}`).disabled = cannotCreate[kind];
      const button = $(`#tool-${kind}`);
      if (button) { button.disabled = cannotCreate[kind]; button.setAttribute('aria-pressed', String(creating && createUI.kind === kind)); }
    }
    shellButton.setAttribute('aria-pressed', String(shelling));
    modifyMoveItem.disabled = moveButton.disabled;
    modifyAlignItem.disabled = moveButton.disabled;
    const assembleBlocked = unavailable || state.pending || (held && !assembling) || Boolean(assembleUI?.dragging);
    for (const item of assembleItems) item.disabled = assembleBlocked || (assembling && held) || (item.dataset.assemble !== 'component' && !bodyIds.length);
    for (const [kind, button] of Object.entries(assembleTools)) { button.disabled = assembleBlocked || (assembling && held && assembleUI.command !== kind) || (kind !== 'component' && !bodyIds.length); button.setAttribute('aria-pressed', String(assembleUI?.command === kind)); }
    const lookBusy = unavailable || !bodyIds.length || state.pending || (held && !((appearanceUI?.active || materialUI?.active) && !toolOn && !state.draft));
    modifyAppearanceItem.disabled = lookBusy;
    modifyMaterialItem.disabled = lookBusy;
    modifyManageMaterialsItem.disabled = unavailable || state.pending || (held && !(materialUI?.active && !toolOn && !state.draft));
    // The Parameters dialog opens at any time; it refuses edits while a command is open.
    modifyParametersItem.disabled = unavailable;
    // Measure is read-only, so it never touches a pending edit. Over a primitive's edit it opens on top of it (measure-overlay-ui.js);
    // while any other command is open it is unavailable (Fusion runs Measure inside every command; here it never ends one).
    const overEdit = !measuring && Boolean(state.draft) && Boolean(measureOverlay?.eligibility(state).ok);
    const cannotMeasure = unavailable || !(bodyIds.length || visibleSketchContent(state) || measuring || overEdit) || state.pending || (!measuring && !overEdit && (toolOn || Boolean(state.draft) || moving || extrudeWaiting));
    measureButton.disabled = cannotMeasure;
    inspectMenuMeasure.disabled = cannotMeasure;
    for(const item of inspectMenu.querySelectorAll('[data-analysis]')) {
      if(item.dataset.analysis==='measure')continue;
      if(isViewCommand(item.dataset.analysis)){
        // Display toggles are view settings, available whenever the workspace is, even during another command.
        item.disabled=unavailable;
        item.setAttribute('aria-checked',String(item.dataset.analysis==='componentColors'?Boolean(componentUI?.colors):meshGroupsOn));
        continue;
      }
      // Bill of Materials only reads the accepted model: it opens beside a running command.
      if(item.dataset.analysis==='billOfMaterials'){item.disabled=unavailable||!bodyIds.length;continue;}
      item.disabled=unavailable||state.pending||held||bodyIds.length<(item.dataset.analysis==='interference'?2:1);
    }
    // Insert menu: assets are new draft commands, so they need an idle, ready workspace; Face Groups needs one imported mesh selected.
    const idleForAssets = !unavailable && !state.pending && !state.draft && !toolOn && !moving && !extrudeWaiting;
    for (const key of ['stl', 'step', 'bolt', 'nut', 'washer', 'library']) insertItems[key].disabled = !idleForAssets;
    // Linked parts: Insert Part and Save Component as Part need a project store; Linked Parts also shows for a document with links.
    const storeOn = Boolean(storeUI?.available);
    const hasLinks = Boolean(partsUI?.hasLinks());
    partItems.part.hidden = !storeOn; partItems.save.hidden = !storeOn; partItems.linked.hidden = !storeOn && !hasLinks; partItems.rule.hidden = !storeOn && !hasLinks;
    partItems.part.disabled = !idleForAssets || Boolean(partsUI?.active);
    partItems.save.disabled = !idleForAssets || Boolean(partsUI?.active) || !partTargetComponent();
    partItems.linked.disabled = unavailable || partItems.linked.hidden;
    if (partItems.part.hidden) partItems.part.disabled = true;
    if (partItems.save.hidden) partItems.save.disabled = true;
    const pickedBody = selection.length === 1 ? state.mesh?.bodies.find((body) => body.id === selection[0]) : null;
    insertItems.faces.disabled = !idleForAssets || pickedBody?.kind !== 'mesh';
    insertItems.convert.disabled = !idleForAssets || pickedBody?.kind !== 'mesh';
    validateItem.disabled = !idleForAssets || !assetUI?.isValidateCandidate().ok;
    validateItem.title = validateItem.disabled && idleForAssets ? assetUI?.isValidateCandidate().reason ?? '' : 'Check the selected imported solid or surface with exact BRepCheck, optionally repair it, and compare before and after';
    measureButton.setAttribute('aria-pressed', String(measuring));
    roundButton.setAttribute('aria-pressed', String(rounding));
    const cannotPlane = unavailable || state.pending || held;
    planeButton.disabled = cannotPlane;
    constructMenuButton.disabled = false;
    constructItems.forEach((item) => { item.disabled = cannotPlane; });
    fitButton.disabled = (!mesh && !planeItems.length) || !viewport || Boolean(drag);
  }

  // Primitive panel: visible for the whole command and for timeline edits.
  panel.hidden = !(toolOn || editing);
  panel.setAttribute('aria-label', spec.label);
  panelTitle.textContent = spec.label.toUpperCase();
  const placement = toolOn ? support?.placement : state.draft?.placement;
  placementChip.textContent = placementLabel(placement, state.features);
  placementChip.dataset.active = String(!placement);
  placementClear.hidden = !(toolOn && support);
  okButton.disabled = !editing || state.pending || unavailable;
  const typedKeys = spec.sketch.typed;
  const sketchValues = sizing ? spec.sketch.fields(size) : null;
  // The parameters shown decide which conditional fields and options apply (a coil without a height hides it).
  let values = null;
  try { values = editing ? { ...candidate(), ...Object.fromEntries(optionsOf(type).map((option) => [option.key, option.kind === 'number' ? toNumber(texts[option.key], optionUnit(option)) : texts[option.key]])) } : null; } catch { values = null; }
  const fieldShown = (field) => Boolean(field) && !(field.show && values && !field.show(values));
  for (const slot of SLOTS) {
    const field = spec.fields.find((item) => item.slot === slot);
    panelRows[slot].hidden = !fieldShown(field) || (!editing && Boolean(field.show));
    if (!field) continue;
    panelRows[slot].querySelector('.row-label').textContent = field.label;
    panelInputs[slot].setAttribute('aria-label', field.label);
    labelInputs[slot].setAttribute('aria-label', `${field.label} dimension`);
    const live = sketchValues ? (typedKeys.includes(field.key) ? formatMm(sketchValues[field.key]) : '') : null;
    const text = editing ? texts[field.key] ?? '' : live ?? '';
    setInput(panelInputs[slot], text);
    setInput(labelInputs[slot], text);
    // While the pointer sizes the footprint the focused size label keeps its whole text selected, so a typed number replaces it.
    if (sizing && !active.state.typed && document.activeElement === labelInputs[slot]) labelInputs[slot].select();
    panelInputs[slot].readOnly = !editing || state.pending || unavailable || Boolean(drag || positionDrag);
    labelInputs[slot].readOnly = sizing ? false : !editing || state.pending || unavailable || Boolean(drag || positionDrag);
    panelInputs[slot].setAttribute('aria-invalid', String(Boolean(state.error) && editing));
    labelInputs[slot].setAttribute('aria-invalid', String(Boolean(state.error) && editing));
  }
  renderOptionRows(type, { editing, locked: !editing || state.pending || unavailable || Boolean(drag || positionDrag), values });
  // Position fields (and the gizmo) reposition the feature until it is committed; once a Move
  // follows it, Move owns positioning.
  positionRows.forEach((row) => { row.hidden = !positionable; });
  for (const key of POSITION) {
    setInput(positionInputs[key], positionable ? positionTexts[key] : '');
    positionInputs[key].readOnly = !positionable || state.pending || unavailable || Boolean(drag || positionDrag);
    positionInputs[key].setAttribute('aria-invalid', String(Boolean(state.error) && positionable));
  }
  // Operation: New Body always; Join, Cut and Intersect need an existing body to act on.
  const hasBodies = (editing ? featuresBefore(state, state.draftIndex ?? Infinity) : geometryFeatures(state)).length > 0;
  operationSelect.value = editing ? state.draft.operation : pendingOperation;
  for (const option of operationSelect.options) option.disabled = option.value === 'new' ? false : !['join', 'cut', 'intersect'].includes(option.value) || !hasBodies;
  operationSelect.disabled = !(toolOn || editing) || state.pending || unavailable;
  overlay.hidden = !overlayMode;
  overlay.dataset.mode = overlayMode || '';
  const layout = LAYOUTS[type];
  for (const slot of SLOTS) {
    const field = spec.fields.find((item) => item.slot === slot);
    labels[slot].hidden = sizing ? !(field && typedKeys.includes(field.key)) : !(shown && layout.editSlots.includes(slot) && fieldShown(field) && !(field.slot === 'height' && !primitiveHasHeight(values ?? shown)));
  }
  // The arrow follows the panel at once (a pending preview may still show the old coil type).
  heightHandle.hidden = sizing || !shown || !primitiveHasHeight(values ?? shown);
  cornerHandles.forEach((handle, index) => {
    const rim = spec.handles?.[index];
    handle.hidden = sizing || !shown || (rim ? false : index >= layout.cornerHandles);
    handle.disabled = state.pending || unavailable;
    const diameter = type === 'cylinder' && index === 0;
    handle.setAttribute('aria-label', rim ? `Drag ${rim.label}` : diameter ? 'Drag Diameter' : `Drag corner ${index + 1}`);
    handle.title = rim ? `Drag to set the ${rim.label.toLowerCase()}; Enter confirms, Esc cancels` : diameter ? 'Drag to set the diameter; Enter confirms, Esc cancels' : 'Drag to resize the rectangle';
  });
  heightHandle.disabled = state.pending || unavailable;
  showPanelMessage($('#box-error'), editing ? state.error : '', { command: state.draft?.type ?? activeType, ok: $('#box-ok') });
  prompt.hidden = !(promptText && pointer);
  prompt.textContent = promptText;

  if (!dragging) {
    // An open re-edit the timeline can end keeps the strip usable: its step is marked, and acting on another step ends it first.
    const reEdit = timelineReEdit(state);
    timelineUI?.render(state, {
      locked: unavailable || state.pending || (reEdit === null && (toolOn || moving || extrudeWaiting || Boolean(state.draft))),
      editing: reEdit,
      endEdit: endEditFromTimeline,
      // Pattern > Features turns the tiles into pick targets instead of selectable steps.
      picker: patternUI?.active ? { canPick: (index) => patternUI.canPickFeature(index), picked: (index) => patternUI.featurePicked(index), pick: (index) => { patternUI.pickFeature(index); render(editor.state); } } : createUI?.featurePicker() ?? null,
      // One swatch per owning component, from the accepted bodies (view only, never part of history).
      owners: state.features.map((feature) => featureOwners(feature, documentAssembly, acceptedIds)),
    });
    // Which step an open re-edit edits, by its custom name and step number (edit-context.js).
    renderEditContext(state, editContextElement);
    renderBodies(state, modifying ? (modifyUI.pickMesh() ?? state.mesh)?.bodies : splitting ? (splitUI.pickMesh() ?? state.mesh)?.bodies : panelUI ? (panelUI.pickMesh() ?? state.mesh)?.bodies : shelling ? (shellSession.inputMesh ?? state.mesh)?.bodies : combining ? (combineSession.inputMesh ?? state.mesh)?.bodies : pattering ? patternUI.session.inputMesh?.bodies??[] : null);
    renderSelectedRows(subCounts);
    renderCombine(state, { unavailable, combining });
  }
  renderShell(state, { unavailable, shelling, historical: shellHistorical, candidate: shellCandidate });
  if (!dragging) {
    splitUI?.render(state, { unavailable });
    modifyUI?.render(state, { unavailable });
    formUI?.render(state, { unavailable });
    createUI?.render(state, { unavailable });
  }
  renderMove(state, { unavailable, movingEdit, facingEdit, historical });
  renderCenterMarker();
  renderAnchorCentres();
  renderExtrude(state, { unavailable, extrudingEdit, historical });
  if (rounding || !selecting) setArmedEdges(null);
  renderRound(state, { unavailable, rounding, shownEdges });
  if (!dragging) renderConstruction(state);
  if (!dragging || planing) renderPlane(state, { unavailable, fx, items: planeItems });
  if (!dragging) {
    insertUI?.render(state);
    insertUI?.sync(state, viewMesh);
    for (const item of insertMenuItems) item.disabled = !idleForInsert(state) || (item.dataset.insert === 'decal' && !state.mesh?.bodies.length);
    canvasButton.disabled = !idleForInsert(state);
    patternUI?.render(state, { unavailable });
    threadUI?.render(state, { unavailable: unavailable || toolOn || ((moving || extrudeWaiting) && !threading) });
    // "Edits all N instances of Bracket" in the panel of a Fillet, Chamfer, Shell, Thread or face edit of a definition that has
    // instances, before OK (instance-edit-ui.js; docs/INSTANCES.md, A2).
    renderInstanceEditWarnings([
      { panel: $('#round-panel'), bodies: rounding ? [roundSession.body] : armedEdges ? [armedEdges[0]?.body] : [], meshes: [roundSession?.inputMesh, state.mesh] },
      { panel: $('#shell-panel'), bodies: shelling ? [shellSession.body] : [], meshes: [shellSession?.inputMesh, state.mesh] },
      { panel: $('#thread-panel'), bodies: threading ? threadUI.targetBodies() : [], meshes: [threadUI?.inputMesh, state.mesh] },
      { panel: $('#modify-panel'), bodies: modifying ? modifyUI.editedBodies() : [], meshes: [modifyUI?.pickMesh(), state.mesh] },
    ]);
    inspectUI?.render(viewOfState);
    measureOverlay?.sync();
    renderAnalysis();
    componentUI?.render({ unavailable });
    placeBodyRows();
    isolationUI?.render(state);
    alignUI?.render(state, { unavailable });
    assembleUI?.render(state, { unavailable });
    assembleBrowser?.render();
    appearanceUI?.render(state, { unavailable });
    materialUI?.render(state, { unavailable });
    parametersUI?.render(state, { unavailable });
    renderProperties(state);
  }

  // Kernel and editor failures in plain words (kernel-failure.js); the raw text stays in data-raw-error and the tooltip.
  // After an update the advice depends on whether Ctrl+R would bring the unsaved work back (reload.js).
  // A refusal lasts until the next press or key (userActed) or until the open commands change; a panel note while its command is open.
  if (refusal && refusal.commands !== lastingCommands()) setRefusal(null);
  if (commandNote?.kind === 'round' && !roundSession) setCommandNote(null);
  // Each message has one place (messages.js): the failures of the app, most important first, go to the canvas notice.
  const appFailures = [
    { kind: 'view', text: viewportError },
    { kind: 'engine', text: kernelState === 'error' && kernelDetail.updated ? updatedText({ copies: recoveryUI?.copiesOn ?? false }) : kernelError },
    { kind: 'project', text: fileErrorText() },
    { kind: 'unexpected', text: unexpectedError },
    { kind: 'refused', text: refusal?.text ?? '' },
    { kind: 'drawing', text: drawingUI?.active ? drawingUI.failureText() : '' }, // views of the open drawing sheet that failed
  ];
  const error = appFailures.some((item) => item.text) || Boolean(state.error);
  syncEngineActions(state);
  trackPending(state);
  // An instant preview is not the exact result yet: the status stays `working` until the exact preview replaces it.
  // data-state is the app's state (a hook for tests and the spinner): 'error' while a failure shows, in a panel or the notice.
  status.dataset.state = error ? 'error' : state.pending || state.previewPending || instant ? 'working' : kernelState === 'ready' ? 'ready' : 'loading';
  status.dataset.editing = String(editing);
  status.dataset.tool = phase;
  const timelinePosition = timelinePositionOf(state);
  const hint = (!measuring && (editing || movingEdit || facingEdit || extrudingEdit || rounding || combining || shelling || splitting || modifying || forming || creating || planing) ? `${historical ? ' · later steps move this body: edit the values in the panel' : ''} · Enter: OK · Esc: Cancel` : '')
    + (timelinePosition < state.features.length ? ` · rolled back to step ${timelinePosition} of ${state.features.length}` : '');
  const planeCount = geometryFeatures(state).filter(isPlane).length;
  const plural = (count, one, many) => `${count} ${count === 1 ? one : many}`;
  const axisPointText = [['axis', 'axis', 'axes'], ['point', 'point', 'points']].map(([type, one, many]) => [geometryFeatures(state).filter((feature) => feature.type === type).length, one, many])
    .filter(([count]) => count).map(([count, one, many]) => plural(count, `construction ${one}`, `construction ${many}`)).join(', ');
  // Committed threads: say plainly which are physical and which are appearance-only.
  // A tapped Hole cuts its thread with the Thread kernel: it counts as one thread step, modeled or cosmetic as it says.
  const liveThreads = state.features.filter((f, i) => (f.type === 'thread' || (f.type === 'hole' && f.tap === 'tapped')) && i < timelinePosition && f.timelineSuppressed !== true);
  const threadModes = [[true, 'modeled (physical)'], [false, 'cosmetic (appearance only, no grooves)']]
    .map(([modeled, label]) => [liveThreads.filter((f) => (f.type === 'hole' ? f.thread.modeled : f.modeled) === modeled).length, label]).filter(([n]) => n)
    .map(([n, label]) => `${n} ${label}`);
  const threadSummary = threadModes.length ? ` · threads: ${threadModes.join(', ')}` : '';
  const bodyCount = state.mesh?.bodies.length ?? 0;
  const draftText = editing ? (instant ? `${describeFeature(instant.candidate)} · refining…` : describeFeature(shown || state.draftResolved || state.draft)) : '';
  // Faces, edges or bodies alone keep their own status text; vertices, components, sketch curves and mixtures are summarised.
  const kindsNow = picking ? kindsInSelection(currentSelection()) : [];
  const mixedSelectionText = kindsNow.length && !(kindsNow.length === 1 && ['face', 'edge', 'body'].includes(kindsNow[0]))
    ? `${describeSelection(currentSelection())} selected · Ctrl/Shift+click adds or removes · Alt+click steps through overlaps · Esc clears` : '';
  const infoText = (state.exporting ? state.exporting : state.pending && !state.draft ? pendingText(state) : state.pending ? `Confirming ${sketchDraft ? (state.draft.type === 'sketch' ? 'sketch' : 'profile extrude') : planeDraft ? `construction ${state.draft.type}` : combiningDraft ? 'combine' : shellingDraft ? 'shell' : splittingDraft ? 'split' : modifyDraft ? state.draft.type.replace('-', ' ') : formDraft || createDraft ? state.draft.type : aligning ? 'align' : movingDraft ? 'move' : facingDraft ? 'face edit' : extrudingDraft ? 'extrude' : roundingDraft ? 'round' : patternDraft ? 'pattern' : threadDraft ? 'thread' : spec.label.toLowerCase()}…` : kernelState === 'loading' ? loadingText()
    : projectNote ? projectNote
    : state.previewPending && !instant ? `${previewName(state)}Updating preview…`
    : profileShown ? `${describeFeature(instant.candidate)} · refining…`
    : assetUI?.active ? assetUI.statusText()
    : libraryUI?.active ? libraryUI.statusText()
    : drawingUI?.active ? drawingUI.statusText()
    : solidAnalysisUI?.active ? solidAnalysisUI.statusText()
    : planing ? (planeDraft ? `Preview · ${isValid(state.draft) ? describeFeature(state.draft) : 'enter a value'}` : `${planeToolState.state.label} · ${planeToolState.state.prompt}`)
    : rounding ? (isRoundValid(roundSession) ? `${describeFeature(candidateRound())}${roundHeldNote(roundSession)}${instant ? ' · refining…' : ''}` : `${roundSession.kind === 'chamfer' ? 'Chamfer' : 'Fillet'} · drag the handle out for a fillet, in for a chamfer, or type the size · click edges or faces to add or remove them`)
    : splitting ? splitUI.describe()
    : modifying ? modifyUI.describe()
    : forming ? formUI.describe()
    : creating ? createUI.describe()
    : shelling ? (shellCandidate ? `${describeShell(shellCandidate, formatMm)}${instant ? ' · refining…' : ''}` : 'Shell · pick faces to remove, or a body to hollow')
    : assembling ? (assembleUI.prompt() ? `${assembleUI.command === 'component' ? 'New Component' : 'Assemble'} · ${assembleUI.prompt()}` : state.draft && isAssemblyFeature(state.draft) ? describeFeature(state.draft) : 'Assemble')
    : aligning ? (alignUI.prompt() ? `Align · ${alignUI.prompt()}` : isMoveValid(state.draft) ? describeFeature(state.draft) : 'Align')
    : appearanceUI?.active ? `Appearance · ${appearanceUI.armed ? 'click bodies or faces to apply the armed appearance' : 'drag an appearance onto the model, or select and click one'} · Esc: Close`
    : materialUI?.active ? `Physical Material · ${materialUI.armed ? 'click bodies to assign the armed material' : 'drag a material onto a body, or select and click one'} · Esc: Close`
    : movingEdit ? (moveSession && missingReference(moveSession) ? `Move · ${missingReference(moveSession)}` : isMoveValid(state.draft) ? describeFeature(state.draft) : 'Move')
    : facingEdit ? `Move face · ${isFaceValid(candidateFace()) ? `${describeFeature(candidateFace())}${instant ? ' · refining…' : ''}` : 'enter a distance and tilt'}`
    : extrudingEdit ? (instant ? `${describeFeature(instant.candidate)} · refining…` : isFaceValid(state.draft) ? describeFeature(state.draft) : 'Extrude · enter a distance')
    : combining ? (combineCandidate ? describeFeature(combineCandidate) : 'Combine · select a target body and tool bodies')
    : measuring ? 'Measure · click a vertex, edge, face or body · Esc: Close'
    : sketchUI?.active ? 'Sketch · draw or select geometry'
    : threading ? 'Thread · select cylindrical faces · Enter: OK · Esc: Cancel'
    : pattering ? `Pattern · ${patternUI.prompt()} · Enter: OK · Esc: Cancel`
    : moving ? `Move · ${moveSession ? movePrompt(moveSession) : 'Select bodies to move'}`
    : editing ? `Preview · ${draftText}`
    : toolOn ? `${spec.label} · ${promptText}`
    : notice ? notice
    : mixedSelectionText ? mixedSelectionText
    : shownSelection.length ? selectionText(shownSelection, state)
    : shownEdges.length && armedEdges ? `${shownEdges.length === 1 ? '1 edge' : `${shownEdges.length} edges`} selected · Fillet: drag the handle out for a fillet, in for a chamfer, or press D (fillet) or C (chamfer) and move · Esc puts it away`
    : shownEdges.length ? `${shownEdges.length === 1 ? '1 edge' : `${shownEdges.length} edges`} selected · drag the handle out for a fillet, in for a chamfer · Esc clears`
    : bodyCount ? `OCCT ${bodyCount} ${bodyCount === 1 ? 'body' : 'bodies'} · ${state.mesh.volume.toLocaleString('en-US', { maximumFractionDigits: 3 })} mm³${planeCount ? ` · ${planeCount} construction ${planeCount === 1 ? 'plane' : 'planes'}` : ''}${axisPointText ? ` · ${axisPointText}` : ''}${threadSummary}`
    : planeCount || axisPointText ? `${[planeCount ? plural(planeCount, 'construction plane', 'construction planes') : '', axisPointText].filter(Boolean).join(', ')} · no bodies`
    : 'Empty workspace · Create ▸ Box or Cylinder to begin');
  const openNow = openCommand(state);
  const dismissed = noticeDismissed();
  // Panels that are not commands but say the editor's error in their own line (Parameters) own it as a command's panel does.
  const sideLine = state.error ? parametersUI?.panelMessage?.(state) ?? '' : '';
  // A drawing command's panel (drawing-ui.js) is the open command while it is shown; its line says its own problems.
  const drawingPanel = drawingUI?.panelOpen ? { kind: 'drawing', id: 'drawing' } : null;
  const routed = routeMessages({
    open: openNow ?? drawingPanel ?? (sideLine ? { kind: 'parameters', id: 'parameters' } : null), editor: { raw: state.error, command: state.draft?.type ?? '' },
    panelText: [openNow && state.error ? panelLineText(openNow, state, { editing }) : '', sideLine, drawingPanel ? drawingUI.panelMessage(state) : ''].filter(Boolean).join('\n'),
    blocked: flowNotice?.text ?? '', blockedLine: Boolean(flowNoteOf(openNow)),
    app: appFailures, steps: failedSteps(state, (id) => displayName(state.features, id)), dismissed, info: infoText,
  });
  // A dismissal is forgotten once its failure went away or changed; not mid-rebuild, while the step states are not settled yet.
  if (!state.pending) for (const key of dismissed) if (!routed.keys.includes(key)) dismissed.delete(key);
  canvasNotice.show(routed.notice, { edit: repairStep, dismiss: dismissNotice });
  if (routed.notice?.kind === 'project') fileFailures.announce(shownFileFailure); // said: news ends with the next tab switch
  status.textContent = routed.status + hint;
  // The pending operation's text (and the hint after it), which drawProgress() keeps up to date between renders.
  const pendingShown = routed.status === infoText && !state.exporting && state.pending && !state.draft;
  // Whether the line shows the Drawing workspace's own words (drawingStatusChanged rewrites them in place between renders).
  const drawingWords = drawingUI?.active ? drawingUI.statusText() + hint : null;
  setStatusWritten({ text: status.textContent.trim(), state: status.dataset.state, pendingHint: pendingShown ? hint : null, drawingHint: drawingWords !== null && status.textContent === drawingWords ? hint : null });
  // The line is one ellipsised line: its tooltip holds the whole text, and the raw text of a translated failure is kept.
  if (status.title !== status.textContent) status.title = status.textContent;
  // Read-only hooks for browser tests: accepted and previewed features and volumes.
  const setData = (name, value) => { if (value === null || value === undefined) delete status.dataset[name]; else status.dataset[name] = String(value); };
  setData('volume', state.mesh?.volume);
  setData('project', projectUI?.name);
  setData('projectDirty', projectUI ? projectUI.dirty : null);
  // The shown document (document tabs) and how many are open.
  setData('document', activeDoc?.id);
  setData('documents', documentList.size);
  setData('bodies', state.mesh ? bodyCount : null);
  // Instances (instances-ui.js): each instance body, its definition and placement.
  setData('instances', state.mesh?.instances ? JSON.stringify(state.mesh.instances) : null);
  if (featuresHook.features !== state.features) featuresHook = { features: state.features, text: state.features.length ? JSON.stringify(state.features.map(featureForHook)) : null };
  setData('features', featuresHook.text);
  setData('timelinePosition', state.features.length ? timelinePosition : null);
  setData('featureStates', state.featureStates?.length ? JSON.stringify(state.featureStates) : null);
  setData('previewFeature', state.previewFeature ? JSON.stringify(featureForHook(state.previewFeature)) : null);
  setData('previewVolume', state.previewFeature ? state.previewMesh?.volume ?? 0 : null);
  setData('previewBodyVolumes', state.previewFeature ? JSON.stringify((state.previewMesh?.bodies ?? []).map(({ id, volume }) => [id, volume])) : null);
  setData('previewBodies', state.previewFeature ? state.previewMesh?.bodies.length ?? 0 : null);
  // Read-only test hooks for Move/Copy: selection, the live Move draft, and per-body bounds on screen.
  setData('openCommand', openNow?.kind ?? null); // the open command's kind (command-flow-ui.js openCommand), for message-place tests
  setData('selected', selection.length ? JSON.stringify(selection) : null);
  setData('moving', movingEdit ? 'true' : null);
  setData('moveDraft', movingEdit ? JSON.stringify(state.draft) : null);
  setData('moveField', moveSession ? moveSession.field ?? (moveSession.pivotMode ? 'pivot' : '') : null);
  setData('moveObject', moveSession ? moveSession.objectType : null);
  setData('aligning', aligning ? 'true' : null);
  setData('alignField', aligning ? alignUI.dataset()?.field ?? '' : null);
  setData('alignDraft', aligning && alignUI.owns(state.draft) ? JSON.stringify(state.draft) : null);
  setData('alignHover', aligning && alignUI.dataset()?.hover ? JSON.stringify(alignUI.dataset().hover) : null);
  setData('alignObjects', aligning ? JSON.stringify({ bodies: alignUI.dataset().objects, auto: alignUI.dataset().auto }) : null);
  setData('assembling', assembling ? assembleUI.command : null);
  setData('assembleField', assembling ? assembleUI.field ?? '' : null);
  setData('assembleSnaps', assembling ? JSON.stringify(assembleUI.snaps()) : null);
  setData('assembleDraft', assembling && isAssemblyFeature(state.draft) ? JSON.stringify(state.draft) : null);
  setData('joints', state.mesh?.assembly ? JSON.stringify(state.mesh.assembly) : null);
  setData('selectedJoint', assembleUI?.selectedJoint ?? null);
  setData('jointDragging', assembleUI?.dragging ? 'true' : null);
  setData('jointDrag', assembleUI?.lastDrag ? JSON.stringify(assembleUI.lastDrag) : null);
  setData('appearanceOpen', appearanceUI?.active ? JSON.stringify(appearanceUI.dataset()) : null);
  setData('materialOpen', materialUI?.active ? JSON.stringify(materialUI.dataset()) : null);
  setData('parametersOpen', parametersUI?.active ? 'true' : null);
  setData('appearance', state.metadata?.appearance ? JSON.stringify(state.metadata.appearance) : null);
  setData('materials', state.metadata?.materials ? JSON.stringify(state.metadata.materials) : null);
  setData('planing', planing ? planeToolState.state.method : null);
  setData('inserting', insertUI?.active ? JSON.stringify(insertUI.dataset()) : null);
  setData('planes', planeCount ? planeCount : null);
  setData('combining', combining ? 'true' : null);
  setData('threading', threading ? 'true' : null);
  setData('threadDraft', threading ? JSON.stringify(state.draft) : null);
  setData('pattering', pattering ? 'true' : null);
  setData('patternDraft', pattering ? JSON.stringify(state.draft) : null);
  setData('patternPick', pattering ? JSON.stringify(patternUI.dataset()) : null);
  setData('combineDraft', combining ? JSON.stringify(state.draft) : null);
  setData('combineInput', combining ? JSON.stringify(((combineSession.inputMesh ?? state.mesh)?.bodies ?? []).map(({ id }) => id)) : null);
  setData('measuring', measuring ? 'true' : null);
  setData('componentColors', componentUI?.colors ? 'true' : null);
  setData('meshGroups', meshGroupsOn ? 'true' : null);
  setData('assembly', JSON.stringify({ components: documentAssembly.components.map(({ id, name, parent, hidden, color, grounded }) => ({ id, name, parent, hidden, color, ...(grounded ? { grounded } : {}) })), owners: documentAssembly.owners, ...(documentAssembly.hiddenBodies ? { hiddenBodies: documentAssembly.hiddenBodies } : {}) }));
  setData('forming', forming ? formUI.kind : null);
  setData('formDraft', forming ? JSON.stringify(formUI.dataset().draft) : null);
  setData('formField', forming ? formUI.dataset().field ?? '' : null);
  setData('formPreviewShown', forming ? String(formView.previewShown) : null);
  setData('creating', creating ? createUI.kind : null);
  setData('createDraft', creating ? JSON.stringify(createUI.dataset().draft) : null);
  setData('createField', creating ? createUI.dataset().field ?? '' : null);
  setData('createPreviewShown', creating ? String(formView.previewShown) : null);
  setData('splitting', splitting ? 'true' : null);
  setData('modifying', modifying ? modifyUI.type : null);
  setData('modifyDraft', modifying ? JSON.stringify(modifyUI.dataset().draft) : null);
  setData('modifyField', modifying ? modifyUI.dataset().field : null);
  setData('modifyFaces', modifying ? JSON.stringify(modifyUI.dataset().faces) : null);
  setData('modifyHover', modifying ? modifyUI.dataset().hover : null);
  setData('modifyPreviewShown', modifying ? String(modifyView.previewShown) : null);
  setData('pressPull', pressPullArmed ? 'armed' : null);
  setData('splitDraft', splitting ? JSON.stringify(splitUI.dataset().draft) : null);
  setData('splitField', splitting ? splitUI.dataset().field : null);
  setData('splitHover', splitting ? splitUI.dataset().hover : null);
  setData('splitPreviewShown', splitting ? String(splitView.previewShown) : null);
  setData('shelling', shelling ? 'true' : null);
  setData('shellDraft', shelling ? JSON.stringify(shellOfSession(shellSession, state.draft.id)) : null);
  setData('shellFaces', shelling ? JSON.stringify(shellTint.map(faceId)) : null);
  setData('shellField', shelling ? shellSession.field : null);
  setData('shellInput', shelling && shellSession.inputMesh ? JSON.stringify({ volume: shellSession.inputMesh.volume, faces: shellSession.inputMesh.faces.length }) : null);
  setData('shellPreviewShown', shelling ? String(shellPreviewShown) : null);
  setData('shellHover', shellHover ? faceId(shellHover) : null);
  setData('rounding', rounding ? 'true' : null);
  setData('roundArmed', armedEdges ? String(armedEdges.length) : null);
  setData('roundInput', rounding && roundSession.inputMesh ? 'true' : null);
  setData('roundDraft', rounding ? JSON.stringify(state.draft) : null);
  // The instant preview showing (its kind), as canvas[data-instant-preview]; absent while the exact picture is on screen.
  setData('instantPreview', instant ? instant.kind : null);
  setData('facing', facingEdit ? 'true' : null);
  // The values on the handles: while a drag draws its instant preview the editor's draft waits for the pointer to rest.
  setData('faceDraft', facingEdit ? JSON.stringify(instant ? instant.candidate : state.draft) : null);
  setData('extruding', extrudingEdit ? 'true' : null);
  setData('extrudeTint', extrudeTinting ? String(extrudeTint.length) : null);
  setData('extrudeDraft', extrudingEdit ? JSON.stringify(instant ? instant.candidate : state.draft) : null);
  setData('bodyBounds', mesh ? bodyBoundsJson(mesh) : null);
  setData('bodyVolumes', mesh ? bodyVolumesJson(mesh) : null);
  setData('axialFaces', mesh ? axialFacesJson(mesh) : null);
  // The Move drag view (move-drag-view.js): the bodies it carries and where it draws them.
  setData('moveDragView', dragTarget && viewMesh !== mesh ? JSON.stringify({ ids: dragTarget.ids, bounds: bodyBounds(viewMesh, dragTarget.ids) }) : null);
  // The sketch layer changes in a drag only when the drag is a sketch profile Extrude (sketch-ui.js draws its handle).
  if (!dragging || sketchDraft) sketchUI?.render(state);
  if (!dragging) drawingUI?.render(state);
  // Sketch curves: only shown sketches count; the sketch layer draws what is selected and pre-selected (and the Browser rows).
  if (picking) {
    const curveKeys = new Set((sketchUI?.idleGeometry() ?? []).map((curve) => curve.key));
    if (selectedSketchKeys.some((key) => !curveKeys.has(key))) setSelectedSketchKeys(selectedSketchKeys.filter((key) => curveKeys.has(key)));
  }
  // Everything above that the pointer's hover does not change, for renderHover (here and on its own from the hover handlers).
  setHoverContext({
    state, mesh: displayedMesh, picking, selecting, meshFaces, acceptedView, componentBodyMap, fx, tintShown, edgeByKey, vertexByKey, edgeBase,
    idleTint: !(extrudeTinting || modifying || splitting || panelUI || pattering || shelling),
    // The empty Extrude pre-selects the flat face a click would extrude, through the same narrow hover path.
    extrudeWaiting,
    selection, selectedKeys, selectedEdgeKeys, selectedVertexKeys, selectedComponentIds, selectedSketchKeys,
  });
  renderHover();
  positionOverlay();
  // A handle drag changes no selection: the select bar, the quick commands and the command-flow state wait for the full render.
  if (dragging) return;
  const nowSelected = currentSelection();
  const selectedCount = selectionSize(nowSelected) + (selectedPlaneId ? 1 : 0);
  selectUI?.sync({ visible: picking, size: selectedCount, summary: describeSelection(nowSelected) || '1 construction plane' });
  {
    // Whole-body selection and visibility commands: available while clicking selects, when there is something to act on.
    const shown = acceptedView?.bodies.length ?? 0;
    const visibility = bodyVisibilityAvailable(state);
    quickCommands.all.disabled = !picking || !shown;
    quickCommands.invert.disabled = !picking || !shown;
    quickCommands.none.disabled = !picking || !selectedCount;
    quickCommands.hide.disabled = !picking || !visibility || !selection.length;
    quickCommands.isolate.disabled = !picking || !selection.length || !isolationUI?.canIsolate(selection);
    quickCommands.showAll.disabled = !(visibility && assemblyOf(state.metadata).hiddenBodies) && !isolationUI?.active;
  }
  for (const button of selectModeButtons) {
    button.disabled = !picking;
    button.setAttribute('aria-pressed', String(Boolean(selectUI) && selectModeActive(selectUI.options, button.dataset.selectMode)));
  }
  container.dataset.selectState = JSON.stringify(nowSelected);
  container.dataset.selectOptions = JSON.stringify(selectOptions());
  patternSpeedupUI?.render(state);
  renderCommandFlow(state);
}
