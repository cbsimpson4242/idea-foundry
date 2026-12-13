import { createThreadUI } from './thread-ui.js';
import './style.css';
import { createSketchUI } from './sketch-ui.js';
import './sketch-text-font-loader.js';
import { createViewCube } from './view-cube.js';
import { createViewport } from './viewport.js';
import { installExpressionFields } from './expression-field.js';
import { formatMm, snapPoint } from './box-params.js';
import { snapFrom } from './drag-snap.js';
import { resolveFeatures } from './document.js';
import { liftOf, shiftFeature, withPosition } from './position.js';
import { createTimelineUI } from './timeline-ui.js';
import { displayName, featuresBefore, geometryFeatures } from './timeline-view.js';
import { createGizmo } from './move-gizmo.js';
import { createCenterMarker } from './center-marker.js';
import { createCentreMarkers } from './centre-markers.js';
import { anchorSnap, snapDraggedToTargets } from './centre-snap.js';
import { createFaceGizmo } from './face-gizmo.js';
import { MAX_TILT } from './face-edit.js';
import { createProfileExtrudeGizmo, taperFromDrag } from './profile-extrude-gizmo.js';
import { profileSketchesBefore } from './extrude-pick.js';
import { dragPivot, isMoveValid, rotateAbout, translateBy } from './move-math.js';
import { PRIMITIVE_TYPES } from './primitives.js';
import { coilStores } from './coil.js';
import { faceKey, resolveSelection } from './face-selection.js';
import { chooseCandidate, emptySelection, vertexRecords, selectableEdges } from './selection.js';
import { createSelectUI } from './select-ui.js';
import { roundLabel } from './round.js';
import { createEdgeLayer } from './edge-layer.js';
import { createRoundGizmo } from './round-gizmo.js';
import { AUTO_FILLET_PREFERENCE } from './round-auto.js';
import { heldSize, limitFor } from './round-limit.js';
import { edgeReference, referenceGeometry } from './construction.js';
import { methodResult } from './construction-tool.js';
import { applySelectMode, toggleSelectMode } from './selection.js';
import { createInsertUI } from './insert-ui.js';
import './insert.css';
import './sketch-text.css';
import { createPatternUI } from './pattern-ui.js';
import { createPatternSpeedupUI } from './pattern-speedup-ui.js';
import { createSolidAnalysisUI } from './solid-analysis-ui.js';
import { createInspectUI } from './inspect-ui.js';
import { analysisMenuCommands, isViewCommand } from './analysis.js';
import { assemblyOf, componentRows, hiddenBodySet, ownerOf as componentOfBody } from './component-model.js';
import { createComponentUI } from './component-ui.js';
import { createAssetUI } from './asset-ui.js';
import { createLibraryUI } from './library-ui.js';
import { installRibbon } from './ribbon.js';
import { installRibbonToggle } from './ribbon-toggle.js';
import { createCommandPalette, trackKeyboardFocus } from './command-palette.js';
import { collectCommands } from './command-palette.js';
import { comboOf, createKeymap } from './keymap.js';
import { readDisplayStyle, writeDisplayStyle } from './display-style.js';
import { VIEW_FACES } from './view-orientation.js';
import { createPins, createRadialMenu } from './radial-menu.js';
import { switchPlan } from './command-flow.js';
import './shell.css';
import './split.css';
import { createSplitUI } from './split-ui.js';
import './modify.css';
import { createModifyUI } from './modify-ui.js';
import { MIN_SHELL_THICKNESS } from './shell.js';
import { createShellGizmo } from './shell-gizmo.js';
import { exactFacesOf } from './shell-session.js';
import { createProjectUI } from './project-ui.js';
import { createRecoveryUI } from './recovery-ui.js';
import { closeTarget } from './documents.js';
import { createStoreClient } from './store-client.js';
import { createStoreUI } from './store-ui.js';
import { createStorePanel } from './store-panel.js';
import { createPartsUI } from './parts-ui.js';
import './parts.css';
import './store.css';
import './form.css';
import { createFormUI } from './form-ui.js';
import './create.css';
import { createCreateUI } from './create-ui.js';
import './move.css';
import './drawing.css';
import { createDrawingUI } from './drawing-ui.js';
import { saveFile } from './file-io.js';
import { drawingContext } from './drawing-context.js';
import './parameters.css';
import { createParametersUI } from './parameters-ui.js';
import { moveFeature, moveTexts } from './move-session.js';
import { createGizmoField } from './gizmo-field.js';
import { isWorldAxes, rotateAboutVector, WORLD_AXES } from './move-refs.js';
import { pickReference } from './move-pick.js';
import { createMoveMarkers } from './move-markers.js';
import { createAlignUI } from './align-ui.js';
import { createAssembleUI } from './assemble-ui.js';
import { createAssembleBrowser } from './assemble-browser.js';
import { createAppearanceUI } from './appearance-ui.js';
import { createMaterialUI } from './material-ui.js';
import { exportColor, findAppearance } from './appearance.js';
import { bodyMaterial, findMaterial, materialsOf } from './materials.js';
import { modelFocus } from './mesh-bounds.js';
import { plainFailure } from './kernel-failure.js';
import { createBarLayout } from './bar-layout.js';
import { createCanvasNotice, fieldOf } from './messages.js';
import { createBrowserPanel } from './browser-panel-ui.js';
import './panels.css';
import { analysisStore, installBrowserFolders } from './browser-folders.js';
import { setSolidAnalysisUI, solidAnalysisUI, editor, extrudeSession, faceSession, kernelState, moveSession, planeSession, positionDrag, roundSession, setEditor, setKernelState, setPositionDrag, shellSession, assetUI, combineSession, gizmoField, inspectUI, lastPointer, libraryUI, modifyUI, notice, pressPullArmed, setAssetUI, setGizmoField, setHighlighted, setInspectUI, setLibraryUI, setModifyUI, setNotice, setPressPullArmed, setSketchUI, setSplitUI, setViewport, setViewportError, sketchUI, splitUI, viewportError, viewport, createUI, displayedMesh, formUI, insertUI, patternUI, setCreateUI, setFormUI, setInsertUI, setPatternUI, faceGizmo, setFaceGizmo, gizmo, setGizmo, alignUI, assembleUI, setAlignUI, setAssembleUI, supportPlane, historicalEdit, patternSpeedupUI, projectUI, recoveryUI, setKernelDetail, setKernelError, setPatternSpeedupUI, setProjectUI, setRecoveryUI, setStoreUI, storeUI, appearanceUI, drawingUI, materialUI, setAppearanceUI, setDrawingUI, setMaterialUI, setThreadUI, threadUI, setEdgeLayer, componentUI, parametersUI, setAssembleBrowser, setComponentUI, setDisplayStyleBeforeXray, setParametersUI, setPropertiesBody, setTimelineUI, timelineUI, setCenterMarker, setCentreMarkers, setViewCube, viewCube, canvasNotice, meshGroupsOn, partsUI, pointer, setCanvasNotice, setInspectMenuMeasure, setMeshGroupsOn, setPartsUI, setPointer } from './app-state.js';
import { provideHooks } from './app-hooks.js';
import { DRAG_SETTLE_MS, scheduleDragRender, setDragPreviewTimer, setProfileDragging, stopDragPreviewTimer } from './drag-frames.js';
import { viewPreferences } from './remembered-values.js';
import { container, status, assembleTools, canvasButton, measureButton, modifyAppearanceItem, pressPullButton, validateItem, viewControls, assembleItems, assembleMenu, assembleMenuButton, cancelButton, chamferButton, constructItems, constructMenu, constructMenuButton, createButtons, createMenu, createMenuButton, createMenuItems, edgeLayerHost, fitButton, formButtons, formMenuItems, insertItems, insertMenu, insertMenuButton, insertMenuItems, inspectMenu, inspectMenuButton, modifyAlignItem, modifyCancelButton, modifyChamferItem, modifyCommandItems, modifyGizmoHost, modifyManageMaterialsItem, modifyMaterialItem, modifyMenu, modifyMenuButton, modifyMoveItem, modifyParametersItem, modifyPressPullItem, modifyRoundItem, modifySplitItem, okButton, operationSelect, partItems, patternButton, patternMenuItems, placementClear, prompt, quickCommands, redoButton, roundGizmoHost, selectButton, selectMenu, selectMenuButton, selectModeButtons, splitButton, splitCancelButton, undoButton } from './app-elements.js';
import { preselectEdgeKey, preselectKey, selectedComponentIds, selectedEdgeKeys, selectedKeys, selectedPlaneId, selectedSketchKeys, selectedVertexKeys, selection, setPreselectEdgeKey, setPreselectKey, setSelectedEdgeKeys, setSelectedKeys, setSelectedPlaneId, setSelectionList, setCycleMemory, setSelectionSignature } from './selection-state.js';
import { armedEdges, autoFillet, beginRound, clickedPlace, frameOfRecord, installRoundUI, roundAngle, roundDragStart, roundEnd, roundFromEdges, roundGizmo, roundLimitKey, roundPacer, roundPairShown, roundPickAt, roundRightClick, roundSize, roundSize2, selectedEdgeRecords, setAutoFillet, setRoundGizmo, setRoundSize, startAutoRound, startRound, switchRoundKind } from './round-ui.js';
import { afterShellChange, installShellPanel, installShellUI, setShellGizmo, shellBusy, shellCommand, shellGizmo, shellGizmoHost, shellInside, shellOutside, shellPickAt } from './shell-ui.js';
import { applyPlanePick, candidatePlane, hiddenPlanes, hoverPlaneId, installConstructionUI, planeCandidate, planeGizmo, planeGizmoHost, planeToolState, planeValue, renameBrowserRow, resolvedDocument, setHiddenPlanes, setHoverPlaneId, setPlaneGizmo } from './construction-ui.js';
import { combinePick, installCombineUI } from './combine-ui.js';
import { UNIT, candidateExtrude, extrudeCommand, extrudeDistance, extrudeEmpty, extrudeEmptyFace, extrudeEmptyProfile, extrudeFaceFirst, extrudeFaceIntoProfiles, extrudeHoverAt, extrudeObjectsPicking, extrudeOptions, extrudePickFace, extrudePickSession, extrudeTargetsOf, extrudeToggleProfile, followSign, installExtrudeUI, pickExtrudeObject, previewFaceExtrude, setExtrudeGizmo2, startExtrude, toggleExtrudeObject } from './extrude-ui.js';
import { candidateFace, candidateMove, faceCommand, faceGizmoHost, facePickFace, gizmoHost, installMoveUI, isFaceValid, moveBase, moveButton, moveCanvasClick, moveDragTarget, moveMarkers, newComponentMetadata, pickableSketches, selectionCentre, setMoveMarkers, startMove, toggleMoveSketch } from './move-ui.js';
import { letGoGizmoField, renderGizmoField, setPositionFieldHandle, setTurnedFieldEdit, tabGizmoField, typedGizmoField } from './typed-handles.js';
import { activeDoc, createDocument, createHiddenDocument, documentList, homePose, kernel, setActiveDoc, setHomePose, setSwitching, switching, whenReady } from './open-documents.js';
import { fileFailures, installMessageListeners, installSafetyNet, moduleNotify, refuse, setShownFileFailure, setUnexpectedError, noticeFrom, projectNote, projectNoteOwner, setNoticeFrom, setProjectNote, setProjectNoteOwner } from './message-routing.js';
import { drawProgress, drawingStatusChanged, installEngineStatus, runProgress, runTimer, setRunBegan, setRunProgress, setRunTimer, stopOperation } from './engine-status.js';
import { FLOW_NEEDS, canStartCommand, flowBlock, flowBusyText, flowEngine, installCommandFlow, leaveOpenCommand, openCommand, openWork, radialFixedItems, runningCommands, sayBlocked, setFlowNotice } from './command-flow-ui.js';
import { RIGHT_CLICK_PX, applyPicks, atEvent, bodyName, chooseAt, clearAllSelection, clearExtraSelection, commitSelection, onSelectBox, onSelectClick, pickingAllowed, preselectOther, referenceAt, selectOptions, selectUI, selectionAllowed, selectionCandidates, setPreselectOther, setSelectUI, shownBodyIds, updateHover } from './canvas-selection.js';
import { installKeyboard } from './keyboard-shortcuts.js';
import { base, canPositionFeature, candidate, current, endDrag, installPrimitiveFields, installPrimitiveHandles, isValid, loadPosition, positionOverlay, primitiveCommand, setBase, setPendingOperation, supportFromPick } from './primitive-ui.js';
import { cancelAll, choosePlane, clearPlacement, commandOpen, confirmAndRefocus, editExisting, enterEdit, focusAfterEnd, focusSizing, startPrimitive, confirm } from './command-lifecycle.js';
import { hideSelectedBodies, selectComponentBodies, setBodiesHidden, setBodySelection, showAllBodies } from './body-rows.js';
import { anchorSignature, cornerSnap, dragTargets, renderAnchorCentres, setCornerSnap, showAnchorCentresAt, shownAnchorCentres } from './centre-snap-ui.js';
import { densityOfBody, designAppearances, exactVolumeOf, inspectMass, installBodyProperties, ownerChainOf, propertiesPanel, startAlign, startAppearance, startMaterial } from './body-properties.js';
import { holeCommand, profileCommand, profileShown } from './instant-previews.js';
import { currentPrompt, idleForInsert, render, visibleSketchContent } from './render.js';

provideHooks({
  render, messageField, startModify, removeBodies, creatingStep, startPressPull, fileErrorText, partTargetComponent,
  // Arrow functions declared further down: called through, so a call reaches them once they exist, as it did before.
  relativePoint: (...args) => relativePoint(...args),
  closeMenu: (...args) => closeMenu(...args),
  candidateFaceSafe: (...args) => candidateFaceSafe(...args),
  activeDocument: (...args) => activeDocument(...args),
});
const $ = (selector) => document.querySelector(selector);

// Assemble (assemble-ui.js): New Component, Joint, As-built Joint, Joint Origin, Rigid Group, Drive Joints, Joint Limits, Motion Link.
// Modify > Change Parameters (parameters-ui.js): a docked, non-modal dialog; it changes the document only through editor.changeParameters.
installBrowserFolders({ inspectMenuButton });
inspectMenu.replaceChildren(...analysisMenuCommands('inspect').map((command) => {
  const item = document.createElement('button');
  item.id = `inspect-menu-${command.id}`;
  item.type = 'button';
  item.setAttribute('role', isViewCommand(command.id) ? 'menuitemcheckbox' : 'menuitem');
  if (isViewCommand(command.id)) item.setAttribute('aria-checked', 'false');
  item.dataset.analysis = command.id;
  item.disabled = true;
  item.title = `${command.label}${command.shortcut?' ('+(command.modifier==='shift'?'Shift+':'')+command.shortcut.toUpperCase()+')':''} — ${command.description}`;
  item.innerHTML = `<svg aria-hidden="true"><use href="#${command.icon}" /></svg>${command.label}`;
  return item;
}));
inspectMenu.append(document.createElement('hr'), validateItem);
validateItem.addEventListener('click', () => { const invoker = inspectMenu.contains(document.activeElement) ? inspectMenuButton : document.activeElement; closeMenu(); assetUI?.startValidate(invoker); });
setInspectMenuMeasure($('#inspect-menu-measure'));

installCommandFlow();

// ---- Delete on the canvas selection ---------------------------------------------
// Delete (not Backspace) with nothing open: selected bodies are removed (Modify > Remove), selected faces deleted (Modify > Delete
// Face), a selected construction plane, axis or point is deleted from the timeline with the timeline's own dialog. Each is the existing
// command, so it is one timeline step and one Undo. Edges, vertices and the rest have no Delete of their own: the status line says so.
// A focused timeline tile, Browser row or field keeps its own Delete.
function deleteTargetsViewport(event) {
  const target = event.target;
  if (!(target instanceof HTMLElement) || target === document.body || target === document.documentElement) return true;
  if (target.closest('.body-row') && !target.closest('button')) return true;
  return container.contains(target) && !target.closest('input, textarea, select, button, [contenteditable="true"], section, [role="menu"], [role="dialog"], [role="option"], [role="treeitem"], .component-row, .tree-row');
}
async function deleteSelection() {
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
async function removeBodies(bodies) {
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
function creatingStep(state, bodyId) {
  const owner = String(bodyId).split(':')[0];
  return state.features.findIndex((feature) => feature.id === owner);
}
const sketchName = (state, id) => (state.features.some((feature) => feature.id === id && feature.type === 'sketch') ? displayName(state.features, id) : 'Sketch');
// The kernel client's last report (kernel-client.js onState): download progress, single-threaded mode, whether Restart helps.
let pressed = null;
// Split Body (Modify > Split Body): see split-ui.js. Its session lives there; main.js hands it the viewport, the editor and a few callbacks.
// Offset Face, Draft, Scale, Split Face, Delete and Remove (modify-ui.js); Press Pull routes to it, to Fillet or to Extrude.
// Inspect > Measure: a read-only command with its own selection; see inspect-ui.js.
// Insert ▸ Canvas, SVG, DXF and Decal (insert-ui.js).
// Linked parts (parts-ui.js).





try {
  // After every viewport frame. The sketch layer is rebuilt only when the view moved: render() already redraws it for any sketch change
  // (sketchUI.render), and rebuilding it under a resting pointer would drop the hover highlight of the profile beneath it.
  setViewport(createViewport(container, ({ moved = true } = {}) => { positionOverlay({ field: moved }); moveMarkers?.draw(); assembleUI?.redraw(); if (moved) sketchUI?.draw(); patternUI?.draw(); formUI?.draw(); createUI?.draw(); if (createUI?.kind === 'hole') renderGizmoField(); inspectUI?.draw(); solidAnalysisUI?.draw(); }));
  container.dataset.viewport = 'ready';
  setViewCube(createViewCube($('#view-cube'), {
    onSelect: (direction) => viewport.orient(direction),
    onHome: () => viewport.home(),
  }));
  viewCube.update(viewport.viewRotation());
  setCenterMarker(createCenterMarker(container, viewport));
  setCentreMarkers(createCentreMarkers(container, viewport));
  setMoveMarkers(createMoveMarkers(container, viewport));
  setGizmo(createGizmo(gizmoHost, viewport, {
    onStart(handle) {
      if (canPositionFeature()) {
        const start = candidate();
        if (!isValid(start)) return false;
        letGoGizmoField();
        setPositionFieldHandle(`${handle.type}-${handle.axis}`);
        setPositionDrag({ start });
        primitiveCommand.pacer.begin();
        viewport.setNavigationEnabled(false);
        render(editor.state);
        return true;
      }
      if (moveSession?.phase !== 'edit' || !editor.state.draft || editor.state.pending) return false;
      const start = candidateMove();
      if (!isMoveValid(start)) return false;
      letGoGizmoField();
      // Set Pivot drags the pivot, which no panel field shows: its handles keep no field.
      if (!moveSession.pivotMode) moveSession.fieldHandle = `${handle.type}-${handle.axis}`;
      moveSession.drag = { start, live: null };
      moveSession.settle = null;
      stopDragPreviewTimer();
      viewport.setNavigationEnabled(false);
      render(editor.state);
      return true;
    },
    onChange(handle, value) {
      if (positionDrag) {
        const worldOf = (amount) => (value.type === 'axis' ? UNIT[value.axis].map((component) => component * amount) : amount);
        const stepped = shiftFeature(positionDrag.start, supportPlane, worldOf(value.distance ?? value.delta));
        // Near the support face's centre the footprint centre snaps exactly onto it. Nearness is judged where the pointer is (the
        // unsnapped move), so a coarse zoomed-out step cannot hold the footprint a step away from a centre the pointer is on.
        const free = shiftFeature(positionDrag.start, supportPlane, worldOf(value.raw ?? value.distance ?? value.delta));
        // So do the centres of circles about the plane normal (a hole to be concentric with), the nearest on screen winning.
        positionDrag.targets ??= dragTargets();
        const centred = snapDraggedToTargets(free, positionDrag.start, supportPlane, positionDrag.targets, (point) => viewport.project(point), { free: value.free });
        const snappedTo = centred.snapped ? centred.target.centre ?? null : null;
        if (snappedTo?.key !== positionDrag.centre?.key) { positionDrag.centre = snappedTo; renderAnchorCentres(); }
        const next = centred.snapped ? centred.feature : stepped;
        if (next.u === base.u && next.v === base.v && liftOf(next) === liftOf(base)) return;
        setBase(withPosition(base, { u: next.u, v: next.v, lift: liftOf(next) }));
        loadPosition(next);
        if (!primitiveCommand.live()) void editor.preview(candidate());
        return;
      }
      const drag = moveSession?.drag;
      if (!drag) return;
      // The handles run along the Set Pivot axes (the world axes unless the pivot was aligned to an edge or a face).
      const axes = moveSession.pivotAxes && !isWorldAxes(moveSession.pivotAxes) ? moveSession.pivotAxes : null;
      const world = value.type === 'axis' ? (axes ?? UNIT)[value.axis].map((component) => component * value.distance) : value.delta;
      let next;
      if (moveSession.pivotMode) next = dragPivot(drag.start, world);
      else if (value.type === 'rotate') next = axes ? rotateAboutVector(drag.start, axes[value.axis], value.degrees) : rotateAbout(drag.start, value.axis, value.degrees);
      else next = translateBy(drag.start, world);
      if (moveSession.pivotMode) moveSession.pivotCustom = true;
      moveBase.pivot = [...next.pivot];
      moveSession.texts = moveTexts(next);
      // Not named `current`: that is the active primitive tool, which the position drag above calls.
      const editorState = editor.state;
      const live = moveFeature(moveSession, moveBase, editorState.draft.id);
      drag.live = live;
      if (!moveDragTarget(editorState)) { void editor.preview(live); return; }
      // Drawn at once from the mesh on screen; the exact preview follows when the pointer rests.
      scheduleDragRender();
      stopDragPreviewTimer();
      setDragPreviewTimer(setTimeout(() => {
        setDragPreviewTimer(0);
        if (moveSession?.drag && editor.state.draft && !editor.state.pending) void editor.preview(candidateMove());
      }, DRAG_SETTLE_MS));
    },
    onEnd(_handle, { cancelled } = {}) {
      if (positionDrag) {
        setPositionDrag(null);
        viewport.setNavigationEnabled(true);
        primitiveCommand.pacer.end();
        render(editor.state);
        if (!cancelled) gizmoField?.focus();
        return;
      }
      if (!moveSession) return;
      stopDragPreviewTimer();
      const live = moveSession.drag?.live;
      moveSession.drag = null;
      viewport.setNavigationEnabled(true);
      if (live && editor.state.draft && !editor.state.pending) {
        // Keep the drag view where the drag ended until the exact preview of it arrives.
        moveSession.settle = live;
        void editor.preview(candidateMove());
      }
      render(editor.state);
      // Released (or clicked): the pill becomes the field, focused with its text selected, so typing replaces the value.
      if (!cancelled) gizmoField?.focus();
    },
  }));

  setFaceGizmo(createFaceGizmo(faceGizmoHost, viewport, {
    onStart({ type, index } = {}) {
      // The typed field goes to the handle being dragged ('push', 'tilt-0', 'tilt-1', 'taper').
      const key = type === 'tilt' ? `tilt-${index}` : type;
      if (extrudeSession) {
        if (!editor.state.draft || editor.state.pending) return false;
        const start = candidateExtrude();
        if (!isFaceValid(start)) return false;
        letGoGizmoField();
        extrudeSession.fieldHandle = key;
        extrudeSession.drag = { start };
        extrudeCommand.pacer.begin();
        viewport.setNavigationEnabled(false);
        render(editor.state);
        return true;
      }
      if (!faceSession || !editor.state.draft || editor.state.pending) return false;
      const start = candidateFace();
      if (!isFaceValid(start)) return false;
      letGoGizmoField();
      faceSession.fieldHandle = key;
      faceSession.drag = { start };
      faceCommand.pacer.begin();
      viewport.setNavigationEnabled(false);
      render(editor.state);
      return true;
    },
    onChange(value) {
      if (extrudeSession?.drag && value.type === 'taper') {
        // Side 1's taper (Symmetric: both sides), from the angle at the press and the side-1 length.
        const start = extrudeSession.drag.start;
        extrudeOptions.setText('taper', String(taperFromDrag(start.taper ?? 0, extrudeSession.arrow ? extrudeSession.arrow.value / extrudeSession.arrow.scale : start.distance, value.sideways, value.fine)));
        if (!extrudeCommand.live()) previewFaceExtrude();
        renderGizmoField();
        return;
      }
      if (extrudeSession?.drag) {
        // The distance itself lands on the drag's step (a typed 12.3 dragged goes to 15, not 17.3); Alt is free.
        const raw = snapFrom(extrudeSession.drag.start.distance, value.raw * (extrudeSession.arrow?.scale ?? 1), value.step, value.free);
        extrudeSession.texts.distance = formatMm(raw);
        followSign();
        // Drawn at once (extrude-proxy.js) with the exact build when the pointer rests or lets go; exactly at once otherwise.
        if (!extrudeCommand.live()) previewFaceExtrude();
        renderGizmoField();
        return;
      }
      const drag = faceSession?.drag;
      if (!drag) return;
      if (value.type === 'push') faceSession.texts.distance = formatMm(snapFrom(drag.start.distance, value.raw, value.step, value.free));
      else {
        const degrees = Math.max(-MAX_TILT, Math.min(MAX_TILT, drag.start.tilt[value.index] + value.degrees));
        faceSession.texts[`tilt${value.index}`] = formatMm(degrees);
      }
      // Drawn at once (face-proxy.js) with the exact build when the pointer rests or lets go; exactly at once when it cannot be drawn.
      if (!faceCommand.live()) void editor.preview(candidateFace());
      // The pill shows the value as it changes.
      renderGizmoField();
    },
    onEnd(_handle, { cancelled } = {}) {
      if (extrudeSession) {
        extrudeSession.drag = null;
        viewport.setNavigationEnabled(true);
        extrudeCommand.pacer.end();
        render(editor.state);
        if (!cancelled) gizmoField?.focus();
        return;
      }
      if (!faceSession) return;
      faceSession.drag = null;
      viewport.setNavigationEnabled(true);
      // The exact preview of where the drag let go (the instant preview holds until it arrives).
      faceCommand.pacer.end();
      render(editor.state);
      // Released (or clicked): the pill becomes the field, focused with its text selected, so typing replaces the value.
      if (!cancelled) gizmoField?.focus();
    },
  }));
  setExtrudeGizmo2(createProfileExtrudeGizmo(container, viewport, {
    id: 'extrude-gizmo-2', labelId: 'extrude-label-2', text: 'Side 2 ', aria: 'Canvas side 2 extrude distance',
    start: () => { viewport.setNavigationEnabled(false); extrudeCommand.pacer.begin(); }, end: () => { viewport.setNavigationEnabled(true); extrudeCommand.pacer.end(); render(editor.state); },
    change: (raw) => {
      if (!extrudeSession || !editor.state.draft || editor.state.pending) return;
      if (extrudeSession.arrow2?.key === 'distance') extrudeSession.texts.distance = raw;
      else extrudeOptions.setText('distance2', raw);
      if (!extrudeCommand.live()) previewFaceExtrude();
    },
    // Two Sides: side 2's own taper; Symmetric: the shared one.
    taperChange: (raw) => {
      if (!extrudeSession || !editor.state.draft || editor.state.pending) return;
      extrudeOptions.setText(extrudeOptions.texts.direction === 'two' ? 'taper2' : 'taper', raw);
      previewFaceExtrude();
    },
  }));
  setEdgeLayer(createEdgeLayer(edgeLayerHost, viewport));
  // Dragging a jointed component moves it along its joint's free motion (assemble-ui.js); this press listener runs before the
  // selection gesture, and a press that does not move is handed back as a normal selection click.
  container.addEventListener('pointerdown', (event) => {
    if (event.target !== viewport.canvas || !assembleUI || !pickingAllowed(editor.state) || !editor.state.mesh) return;
    if (assembleUI.dragStart(event)) event.stopImmediatePropagation();
  }, true);
  window.addEventListener('pointermove', (event) => { if (assembleUI?.dragMove(event)) event.stopPropagation(); }, true);
  window.addEventListener('pointerup', (event) => { void assembleUI?.dragEnd(event); }, true);
  window.addEventListener('pointercancel', () => { assembleUI?.dragCancel(); }, true);
  setSelectUI(createSelectUI({
    container, canvas: viewport.canvas, bar: selectMenu, trigger: selectMenuButton, box: $('#select-box'),
    allowed: () => pickingAllowed(editor.state),
    onClick: onSelectClick, onBox: onSelectBox, onOptions: () => { setCycleMemory(null); render(editor.state); }, onClear: () => clearAllSelection(),
  }));
  setRoundGizmo(createRoundGizmo(roundGizmoHost, viewport, {
    onStart(id) {
      if (!roundSession && armedEdges) startAutoRound();
      else if (!roundSession) {
        const picked = selectedEdgeRecords(editor.state.mesh);
        if (!picked.length || picked.some(edge => edge.roundable === false) || !selectionAllowed(editor.state) || new Set(picked.map((edge) => edge.body)).size > 1) return false;
        // The drag sets the size from the handle under the pointer: no start size to jump to on the press.
        beginRound(null, roundFromEdges(picked), picked.map((edge) => edge.points), picked.map(frameOfRecord), null, { start: false, place: clickedPlace(picked) });
      }
      if (!roundSession || !editor.state.draft || editor.state.pending) return false;
      letGoGizmoField();
      // The handles shown at the press stay for the whole drag (one handle, or A and B), even when the sizes meet on the way (read
      // before the field moves to the handle pressed: A and B shown because the field was at B stay shown while A is dragged).
      roundSession.dragPair = roundPairShown(roundSession);
      roundSession.fieldHandle = id;
      roundSession.drag = id;
      roundSession.limitHandle = id;
      roundSession.dragStart = roundDragStart(roundSession);
      roundPacer.begin();
      viewport.setNavigationEnabled(false);
      render(editor.state);
      return true;
    },
    onChange(id, value) {
      if (!roundSession?.drag || roundSession.drag !== id || !editor.state.draft || editor.state.pending) return;
      // The handle's value is signed: past zero one way a fillet, the other way a chamfer. Zero itself is no size: the kind
      // stays and nothing is previewed until the drag moves on.
      const kind = value > 0 ? 'fillet' : value < 0 ? 'chamfer' : roundSession.kind;
      const switched = kind !== roundSession.kind;
      if (switched) switchRoundKind(roundSession, kind, id);
      // A size the kernel refused is held at the largest size that worked below it (round-limit.js); any other size is built.
      const wanted = Math.abs(value);
      roundSession.wanted = wanted;
      const { size, held } = heldSize(limitFor(roundSession.limit, roundLimitKey(roundSession, id)), wanted);
      roundSession.held = held ? { wanted, size } : null;
      setRoundSize(id, formatMm(held && size !== null ? size : wanted), { live: true, both: !roundSession.dragPair });
      // The Type buttons, title and field labels follow at once.
      if (switched) render(editor.state);
    },
    // The A key: the chamfer angle follows the pointer.
    onAngle(_id, degrees) {
      if (!roundSession?.drag || !editor.state.draft || editor.state.pending) return;
      setRoundSize('angle', formatMm(degrees), { live: true });
      scheduleDragRender();
    },
    onEnd(_id, { cancelled, follow } = {}) {
      if (!roundSession) return;
      roundSession.drag = null;
      roundSession.dragStart = null;
      roundSession.dragPair = null;
      viewport.setNavigationEnabled(true);
      // The exact preview of where the drag let go (the instant preview holds until it arrives).
      roundPacer.end();
      render(editor.state);
      // After a drag the typed field takes the focus; after a follow (D / C / A) the keys stay the Fillet's, as in Plasticity.
      if (!cancelled && !follow) gizmoField?.focus();
    },
  }));
  setShellGizmo(createShellGizmo(shellGizmoHost, viewport, {
    onStart(id) {
      if (!shellSession || !editor.state.draft || editor.state.pending) return false;
      letGoGizmoField();
      shellSession.fieldHandle = id;
      shellSession.drag = id;
      shellCommand.pacer.begin();
      viewport.setNavigationEnabled(false);
      render(editor.state);
      return true;
    },
    onChange(id, value) {
      if (!shellSession?.drag || shellSession.drag !== id) return;
      if (!editor.state.draft || editor.state.pending) return;
      shellSession.texts[id] = formatMm(Math.max(MIN_SHELL_THICKNESS, value));
      shellSession.notice = '';
      // Drawn at once (shell-proxy.js) with the exact build when the pointer rests or lets go; exactly at once otherwise.
      if (!shellCommand.live()) afterShellChange();
    },
    onEnd(_id, { cancelled } = {}) {
      if (!shellSession) return;
      shellSession.drag = null;
      viewport.setNavigationEnabled(true);
      shellCommand.pacer.end();
      render(editor.state);
      if (!cancelled) gizmoField?.focus();
    },
  }));
  // Typed handles: one pill / field for the Move gizmo (Move/Copy and a new primitive's position), Fillet / Chamfer, Shell and the
  // face gizmo (Press Pull's push and tilts, face Extrude's distance and taper, the construction plane's number).
  setGizmoField(createGizmoField(container, { onInput: typedGizmoField, onTab: tabGizmoField, onFocus: () => { setTurnedFieldEdit(null); }, before: $('#box-panel'),
    avoid: '#move-panel, #box-panel, #round-panel, #shell-panel, #extrude-panel, #plane-panel, #view-controls, #select-modes, #doc-banner, #nav-bar, #dimensions .dim-label, #dimensions .handle, #extrude-label-2, #extrude-gizmo-2 [data-handle]' }));
  setPlaneGizmo(createFaceGizmo(planeGizmoHost, viewport, {
    onStart({ type, index } = {}) {
      if (!planeSession?.handle || !editor.state.draft || editor.state.pending) return false;
      const start = candidatePlane();
      if (!start || !isValid(start)) return false;
      letGoGizmoField();
      planeSession.fieldHandle = type === 'tilt' ? `tilt-${index}` : type;
      planeSession.drag = { handle: planeSession.handle };
      viewport.setNavigationEnabled(false);
      render(editor.state);
      return true;
    },
    onChange(value) {
      const drag = planeSession?.drag;
      if (!drag) return;
      // An offset lands on the drag's step itself (drag-snap.js); a position along a path (a percentage) moves by the snapped push
      // and angles by the gizmo's 5° steps.
      const next = value.type !== 'push' ? drag.handle.apply(value.degrees)
        : drag.handle.key === 'distance' ? snapFrom(drag.handle.value, value.raw, value.step, value.free) : drag.handle.apply(value.distance);
      planeToolState.setValue(formatMm(next));
      const feature = candidatePlane();
      if (feature) void editor.preview(feature);
      renderGizmoField();
    },
    onEnd(_handle, { cancelled } = {}) {
      if (!planeSession) return;
      planeSession.drag = null;
      viewport.setNavigationEnabled(true);
      render(editor.state);
      if (!cancelled) gizmoField?.focus();
    },
  }));
} catch (error) {
  setViewportError(`Viewport failed: ${error.message}`);
  viewControls.hidden = true;
}
for (const [button, key] of [[$('#toggle-grid'), 'grid'], [$('#toggle-origin'), 'origin']]) {
  button.addEventListener('click', () => {
    const on = button.getAttribute('aria-pressed') !== 'true';
    button.setAttribute('aria-pressed', String(on));
    viewport?.setReferencesVisible({ [key]: on });
    if (key === 'grid') viewPreferences.set('grid', on);
  });
}
// Auto Fillet (round-auto.js): on by default, as Plasticity's Auto-invoke commands; remembered in this browser (remembered.js).
const autoFilletButton = $('#select-auto-fillet');
autoFilletButton.setAttribute('aria-pressed', String(autoFillet));
autoFilletButton.addEventListener('click', () => {
  setAutoFillet(!autoFillet);
  autoFilletButton.setAttribute('aria-pressed', String(autoFillet));
  viewPreferences.set(AUTO_FILLET_PREFERENCE, autoFillet);
  render(editor.state);
});
// The grid as it was left (remembered.js); shown when nothing is stored.
if (viewPreferences.get('grid', true, (value) => typeof value === 'boolean') === false) {
  $('#toggle-grid').setAttribute('aria-pressed', 'false');
  viewport?.setReferencesVisible({ grid: false });
}
// The Browser's width and whether it is shown, as left on this computer (browser-panel-ui.js). Changing either resizes the view
// at once and keeps its camera, so picking, hover and the overlays follow the new canvas rectangle.
createBrowserPanel({
  workspace: $('#workspace'), panel: $('#browser'), handle: $('#browser-resize'), collapseButton: $('#browser-collapse'),
  expandButton: $('#browser-expand'), commandButton: $('#browser-toggle-command'), preferences: viewPreferences,
  layoutChanged: () => viewport?.layoutChanged(),
});

// The page's first document: its engine starts now, as the one engine always did; it is shown once the rest of the app exists.
const firstDocument = createDocument();
const EDITOR_METHODS = Object.keys(firstDocument.editor).filter((key) => key !== 'state');
const editorFacade = Object.defineProperty(Object.fromEntries(EDITOR_METHODS.map((name) => [name, (...args) => activeDoc.editor[name](...args)])), 'state', { get: () => activeDoc.editor.state, enumerable: true });

setCanvasNotice(createCanvasNotice($('#canvas-notice'), { above: ['store-notice', 'parts-notice', 'pattern-speedup-note'], avoid: ['drawing-panel'] })); // stacked above their bars, clear of a drawing panel
// The store's and the linked parts' bars keep clear of an open drawing panel too (bar-layout.js); the notice then stacks above them.
createBarLayout(container, { bars: ['store-notice', 'parts-notice'], avoid: ['drawing-panel'], after: () => canvasNotice.place?.() });
// The input a failure of `command` concerns, when its text tells it (messages.js fieldOf) and the field is on screen.
const MESSAGE_FIELDS = { round: { size: roundSize, size2: roundSize2, end: roundEnd, angle: roundAngle }, shell: { inside: shellInside, outside: shellOutside, thickness: () => (shellInside.closest('[hidden]') ? shellOutside : shellInside) }, extrude: { distance: extrudeDistance, taper: () => $('#extrude-taper') } };
function messageField(command, text) {
  const field = MESSAGE_FIELDS[command]?.[fieldOf(command, text)];
  const element = typeof field === 'function' ? field() : field;
  return element && !element.closest('[hidden]') ? element : null;
}
installMessageListeners();

installEngineStatus();

installSafetyNet();




// Move/Copy panel and gizmo placement.
const candidateFaceSafe = () => (faceSession && editor.state.draft?.type === 'face' ? candidateFace() : null);
installBodyProperties();

installRoundUI();

installShellUI();
// ---- Split Body (Modify > Split Body) -----------------------------------------------------
// Select the body (or a body is preselected), then pick the splitting tool. The session lives in split-ui.js.
function startSplit() {
  closeMenu();
  if (!canStartCommand({ bodies: 1 })) return;
  const state = editor.state;
  // Select-then-command: selected bodies fill the body (and tool) fields, one selected face becomes the splitting tool.
  const faces = resolveSelection(selectedKeys, state.mesh?.faces ?? []).filter((face) => face.kind !== 'mesh');
  splitUI?.start({ selection: [...selection], face: faces.length === 1 ? faces[0] : null });
}
// Create > Revolve / Sweep / Loft. Select-then-command: a selected sketch profile (or planar face) fills Profile; selected sketch
// curves or edges fill the Axis (a line) or the Path; for Loft, the selected profiles and faces become its first profiles.
function startForm(kind) {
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
function startCreate(kind) {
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
for (const kind of ['pipe', 'hole', 'mirror', 'rib', 'web', 'boundary-fill']) $(`#create-menu-${kind}`).addEventListener('click', () => startCreate(kind));
for (const kind of ['hole', 'mirror']) $(`#tool-${kind}`).addEventListener('click', () => startCreate(kind));
$('#create-cancel').addEventListener('click', cancelAll);
for (const kind of ['revolve', 'sweep', 'loft']) formButtons[kind]?.addEventListener('click', () => startForm(kind));
for (const kind of ['revolve', 'sweep', 'loft']) formMenuItems[kind].addEventListener('click', () => startForm(kind));
$('#form-cancel').addEventListener('click', cancelAll);
splitButton.addEventListener('click', startSplit);
// ---- Offset Face, Draft, Scale, Split Face, Delete, Remove (modify-ui.js) ------------------------------
// Select-then-command: selected faces fill the face list (every exact piece of each), selected bodies the body list.
function startModify(type) {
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
function startPressPull() {
  closeMenu();
  if (inspectUI?.active || solidAnalysisUI?.active || assetUI?.active || libraryUI?.active || editor.state.draft || editor.state.pending || kernelState !== 'ready') return;
  if (sketchUI?.selectedProfile) { setPressPullArmed(false); startExtrude(); return; }
  if (selectedEdgeKeys.length) { setPressPullArmed(false); startRound(); return; }
  if (selectedKeys.length) { setPressPullArmed(false); startModify('offset-face'); return; }
  setPressPullArmed(!pressPullArmed);
  setNotice(pressPullArmed ? 'Press Pull · select a face to offset, an edge to fillet or a sketch profile to extrude · Esc cancels' : '');
  render(editor.state);
}
modifySplitItem.addEventListener('click', startSplit);
splitCancelButton.addEventListener('click', cancelAll);
installShellPanel();


documentList.add(firstDocument);
setActiveDoc(firstDocument);
setKernelState(firstDocument.kernelState);
setKernelError(firstDocument.kernelError);
setKernelDetail(firstDocument.kernelDetail);
setEditor(editorFacade);
setHomePose(viewport?.viewPose() ?? null);
// Every dimension field of the panels (and the on-canvas fields) takes numbers or expressions.
installExpressionFields(document);
// Every kernel query (Measure, analyses, library capture and search, STEP import, validation) is about the model on screen: the
// features before the marker that are unsuppressed and built. Future, suppressed and broken steps are never part of it.
const activeDocument = () => resolveFeatures(geometryFeatures(editor.state));
if (viewport) setThreadUI(createThreadUI({editor,viewport,changed:()=>render(editor.state)}));
if (viewport) { setPatternUI(createPatternUI({editor, viewport, container, kernel, changed: () => render(editor.state)})); patternUI.attachListeners(); }
if (viewport) {
  const splitContext = (state) => ({ before: resolvedDocument(featuresBefore(state, state.draftIndex ?? Infinity)), ids: new Set(state.features.map(({ id }) => id)) });
  setSplitUI(createSplitUI({
    editor, viewport, formatMm, kernelReady: () => kernelState === 'ready', changed: () => render(editor.state), canStart: () => canStartCommand(),
    // Starting a command ends any idle selection: it was only the seed of the two fields.
    prepare: () => {
      setSelectedKeys([]); setSelectedEdgeKeys([]); setPreselectKey(null); setPreselectEdgeKey(null); setSelectionList([]); setSelectedPlaneId(null);
      clearExtraSelection(); setCycleMemory(null); setNotice(''); setHighlighted(undefined); setSelectionSignature(undefined);
    },
    // An edge of a body (not of a box) is fixed at its picked position; origin axes and box edges are symbolic.
    referenceContext: {
      before: splitContext,
      edge: (edge) => edgeReference(edge.a, edge.b, splitContext(editor.state).before, { moved: edge.moved }),
    },
    referenceLines: (ref) => referenceGeometry(ref, splitContext(editor.state), modelFocus(editor.state.mesh).size / 2)?.points ?? null,
    focusOf: modelFocus,
  }));
  splitUI.attachListeners();
  const ownerComponentOf = (body) => { const owner = componentOfBody(assemblyOf(editor.state.metadata), body); return owner && owner.id !== 'root' ? owner.id : null; };
  const componentBodyIds = (id) => componentRows(assemblyOf(editor.state.metadata), editor.state.mesh?.bodies.map(({ id: body }) => body) ?? []).find((row) => row.id === id)?.bodies ?? [];
  setAlignUI(createAlignUI({
    editor, viewport, formatMm, changed: () => render(editor.state), canStart: () => canStartCommand({ bodies: 1 }), canEdit: () => canStartCommand({ skip: ['pattern'] }),
    prepare: () => { setSelectedKeys([]); setSelectedEdgeKeys([]); setPreselectKey(null); setPreselectEdgeKey(null); setSelectionList([]); setSelectedPlaneId(null); clearExtraSelection(); setNotice(''); setHighlighted(undefined); setSelectionSignature(undefined); },
    pickMesh: () => displayedMesh ?? editor.state.mesh, sketches: () => pickableSketches(editor.state), bodyName: (id) => bodyName(editor.state, id),
    ownerOf: ownerComponentOf, componentBodies: componentBodyIds, componentName: (id) => assemblyOf(editor.state.metadata).components.find((item) => item.id === id)?.name ?? id,
    centreOf: (bodies) => selectionCentre(editor.state.mesh, bodies),
  }));
  alignUI.attachListeners();
  setAssembleUI(createAssembleUI({
    editor, viewport, container, changed: () => render(editor.state), canStart: () => canStartCommand(), kernelReady: () => kernelState === 'ready',
    prepare: () => { setSelectedKeys([]); setSelectedEdgeKeys([]); setPreselectKey(null); setPreselectEdgeKey(null); setSelectionList([]); setSelectedPlaneId(null); clearExtraSelection(); setNotice(''); setHighlighted(undefined); setSelectionSignature(undefined); },
    notify: moduleNotify, displayName, getSelection: () => selection, showSketching: () => Boolean(sketchUI?.active),
    selectClick: (event) => { const rect = container.getBoundingClientRect(); onSelectClick({ clientX: event.clientX, clientY: event.clientY, x: event.clientX - rect.left, y: event.clientY - rect.top, additive: event.ctrlKey || event.metaKey || event.shiftKey, toggle: event.ctrlKey || event.metaKey, alt: event.altKey, shift: event.shiftKey }); },
    editStep: (index) => editExisting(index), deleteStep: (id) => timelineUI?.requestDelete(id),
  }));
  assembleUI.attachListeners();
  setAssembleBrowser(createAssembleBrowser({
    editor, folder: $('#browser-joints'), assemble: assembleUI, displayName, edit: (index) => editExisting(index),
    drive: (id) => startAssemble('drive', { joint: id }), limits: (id) => startAssemble('limits', { joint: id }),
    rename: (id) => { const row = document.querySelector(`.joint-row[data-joint="${id}"]`); const button = row?.querySelector('.joint-name'); if (row && button) renameBrowserRow(row, button, id, displayName(editor.state.features, id)); },
    remove: (id) => timelineUI?.requestDelete(id), changed: () => render(editor.state),
  }));
  setAppearanceUI(createAppearanceUI({
    editor, viewport, container, changed: () => render(editor.state), canStart: () => canStartCommand(),
    getSelection: () => {
      const faces = resolveSelection(selectedKeys, editor.state.mesh?.faces ?? []);
      const unique = [...new Map(faces.map((face) => [`${face.body}|${face.index}`, face])).values()];
      return { bodies: [...selection], faces: unique, components: selectedComponentIds.filter((id) => id !== 'root') };
    },
    clearSelection: () => clearAllSelection(), ownerOf: ownerComponentOf,
  }));
  appearanceUI.attachListeners();
  setMaterialUI(createMaterialUI({
    editor, viewport, container, changed: () => render(editor.state), canStart: () => canStartCommand(),
    getSelection: () => ({ bodies: [...selection], components: selectedComponentIds.filter((id) => id !== 'root') }),
    clearSelection: () => clearAllSelection(), ownerOf: ownerComponentOf,
    densityOf: (id) => densityOfBody(editor.state, id), volumeOf: (id) => exactVolumeOf(editor.state, id), bodyName: (id) => bodyName(editor.state, id),
  }));
  materialUI.attachListeners();
  setParametersUI(createParametersUI({ editor, changed: () => render(editor.state), selectFeature: (id) => timelineUI?.select(id) }));
  parametersUI.attachListeners();
  setModifyUI(createModifyUI({
    editor, viewport, formatMm, kernelReady: () => kernelState === 'ready', changed: () => render(editor.state), canStart: () => canStartCommand(),
    gizmoHost: modifyGizmoHost,
    prepare: () => {
      setSelectedKeys([]); setSelectedEdgeKeys([]); setPreselectKey(null); setPreselectEdgeKey(null); setSelectionList([]); setSelectedPlaneId(null); setPressPullArmed(false);
      clearExtraSelection(); setCycleMemory(null); setNotice(''); setHighlighted(undefined); setSelectionSignature(undefined);
    },
    // Split Face can use the curves of a sketch before this step.
    sketches: (state) => featuresBefore(state, state.draftIndex ?? Infinity).filter((feature) => feature.type === 'sketch' && feature.timelineSuppressed !== true).map((feature) => ({ id: feature.id, name: displayName(state.features, feature.id) })),
    vertexCandidates: (mesh) => vertexRecords(mesh).map((vertex) => ({ point: vertex.point })),
  }));
  modifyUI.attachListeners();
  setFormUI(createFormUI({
    editor, viewport, container, formatMm, kernelReady: () => kernelState === 'ready', changed: () => render(editor.state), canStart: () => canStartCommand(),
    sketchHidden: (id) => Boolean(sketchUI?.isHidden(id)),
    // Starting a command ends any idle selection: it was only the seed of the fields.
    prepare: () => {
      setSelectedKeys([]); setSelectedEdgeKeys([]); setPreselectKey(null); setPreselectEdgeKey(null); setSelectionList([]); setSelectedPlaneId(null);
      clearExtraSelection(); setCycleMemory(null); setNotice(''); setHighlighted(undefined); setSelectionSignature(undefined);
    },
  }));
  formUI.attachListeners();
  setCreateUI(createCreateUI({
    editor, viewport, container, formatMm, kernelReady: () => kernelState === 'ready', changed: () => render(editor.state), canStart: () => canStartCommand(),
    instant: { live: () => holeCommand.live(), end: () => holeCommand.end() },
    sketchHidden: (id) => Boolean(sketchUI?.isHidden(id)),
    prepare: () => {
      setSelectedKeys([]); setSelectedEdgeKeys([]); setPreselectKey(null); setPreselectEdgeKey(null); setSelectionList([]); setSelectedPlaneId(null);
      clearExtraSelection(); setCycleMemory(null); setNotice(''); setHighlighted(undefined); setSelectionSignature(undefined);
    },
  }));
  createUI.attachListeners();
}
if (viewport) {
  setInspectUI(createInspectUI({
    viewport, container, kernel, getState: () => editor.state, bodyName, sketchName,
    sketchHidden: (id) => Boolean(sketchUI?.isHidden(id)),
    resolveDocument: activeDocument, changed: () => render(editor.state), mass: inspectMass,
    components: {
      byId(id) { const row = componentRows(assemblyOf(editor.state.metadata), editor.state.mesh?.bodies.map((body) => body.id) ?? []).find((item) => item.id === id); return row ? { id, name: row.name, bodies: row.bodies } : null; },
      ownerOf(body) { const assembly = assemblyOf(editor.state.metadata); const id = componentOfBody(assembly, body).id; return this.byId(id); },
    },
  }));

}
if (viewport) setSolidAnalysisUI(createSolidAnalysisUI({
  getAssembly:()=>assemblyOf(editor.state.metadata),
  onCreateComponents:(payload)=>Boolean(assetUI?.startOverlaps(payload)),
  viewport,container,kernel,store:analysisStore,getState:()=>editor.state,
  resolveDocument:activeDocument,bodyName,changed:()=>render(editor.state),canStart:()=>canStartCommand(),
  // One density per body (materials.js): its physical material; a body with none has no density.
  physicalDensity:(body)=>{const found=bodyMaterial(materialsOf(editor.state.metadata),body,ownerChainOf(assemblyOf(editor.state.metadata)));return found?{density:found.material.density,material:found.material}:null;},
}));
if (viewport) setDrawingUI(createDrawingUI({
  editor, kernel, viewport: container, ribbon: $('#ribbon'), browserList: $('#browser .tree'), workspaceButton: $('#ribbon .workspace-button'),
  resolveFeatures: activeDocument, context: (state) => drawingContext(state, { bodyName }),
  canEnter: () => canStartCommand() || (kernelState !== 'ready' && !editor.state.draft && !runningCommands().length), ready: () => kernelState === 'ready',
  cameraPose: () => viewport?.viewPose() ?? null, projectName: () => projectUI?.name ?? '', saveFile,
  changed: () => render(editor.state), statusChanged: () => drawingStatusChanged(), stopOperation: () => stopOperation(),
  onModeChange: () => { closeMenu(); clearAllSelection(); render(editor.state); },
  // `?drawing-results=N` keeps at most N view results (tests of exports larger than the cache); unset, the default bound.
  resultLimit: Math.max(0, Math.floor(Number(new URLSearchParams(window.location.search).get('drawing-results')) || 0)),
  // Its messages by docs/MESSAGES.md: refusals to the canvas notice, blocked starts to the status line, exports as file failures.
  refuse: (text) => refuse(text), sayBlocked: (text) => sayBlocked(text), fileNotify: fileNotify('drawing'), currentDocument: () => activeDoc,
}));
if (viewport) setAssetUI(createAssetUI({
  editor, container, kernel, viewport, resolveDocument: activeDocument,
  getSelection: () => selection, canStart: () => canStartCommand(), notify: moduleNotify, changed: () => render(editor.state),
  selectBodies: (ids) => setBodySelection(ids),
}));
if (viewport) setInsertUI(createInsertUI({
  editor, viewport, container, formatMm, kernelReady: () => kernelState === 'ready',
  changed: () => render(editor.state),
  canStart: () => idleForInsert(editor.state),
  prepare: () => { setSelectedKeys([]); setSelectedEdgeKeys([]); setPreselectKey(null); setPreselectEdgeKey(null); setSelectionList([]); setSelectedPlaneId(null); clearExtraSelection(); closeMenu(); },
  sketchUI: () => sketchUI, timeline: () => timelineUI,
  notify: moduleNotify,
}));
for (const item of insertMenuItems) item.addEventListener('click', () => { closeMenu(); void insertUI?.start(item.dataset.insert); });
for (const item of document.querySelectorAll('[data-sketch-insert]')) item.addEventListener('click', () => { void insertUI?.start(item.dataset.sketchInsert); });
canvasButton?.addEventListener('click', () => { closeMenu(); void insertUI?.start('canvas'); });
if (viewport) setLibraryUI(createLibraryUI({
  editor, kernel, container, resolveDocument: activeDocument, assetUI, onNamed: (name) => projectUI?.setName(name),
  getMeshBodies: () => editor.state.mesh?.bodies ?? [], getSelection: () => selection, getActiveComponent: () => componentUI?.active ?? 'root',
  canStart: () => canStartCommand(), notify: moduleNotify, changed: () => render(editor.state),
}));
if (viewport && solidAnalysisUI) setComponentUI(createComponentUI({
  // The local library's mark; a linked part's link (kind 'project') has its own (partOf).
  linkOf: (body) => { const link = editor.state.mesh?.bodies.find((item) => item.id === body)?.link; return link && !link.kind ? link : null; },
  linkStatus: (link) => libraryUI?.linkStatus(link) ?? 'unknown',
  // The Browser's root row: the project's name once it is saved or named (store, file), following renames.
  documentName: () => { const p = activeDoc?.project; return p && (p.store || p.named || p.handle) ? p.name : null; },
  // Linked parts: the chain mark of a linked component, and its menu items (parts-ui.js).
  partOf: (row) => partsUI?.partOf(row) ?? null,
  partMenu: (id) => partsUI?.partMenu(id) ?? [],
  editor, host: $('#browser'), container,
  getBodyIds: () => editor.state.mesh?.bodies.map(({ id }) => id) ?? [],
  getSelection: () => selection,
  selectBodies: (ids, id) => selectComponentBodies(ids, id),
  moveBodies: () => startMove(),
  ground: (id, on) => { void assembleUI?.ground(id, on).then(() => render(editor.state)); },
  changed: () => render(editor.state),
  notify: moduleNotify,
}));
if (viewport) setSketchUI(createSketchUI({
  instant: { begin: () => { setProfileDragging(true); profileCommand.pacer.begin(); }, live: () => profileCommand.live(),
    end: () => { setProfileDragging(false); profileCommand.pacer.end(); scheduleDragRender(); }, cancel: () => profileCommand.pacer.cancel(), shown: () => Boolean(profileShown) },
  commitMetadata: (feature) => newComponentMetadata(feature),
  // A project note (a Save that leaves the open sketch out, recovery copies off) outranks the sketch's own prompt.
  statusNote: () => projectNote,
  // E in a sketch finishes it and starts Extrude (Fusion's way): the key is Extrude's, E unless the user gave E to another command
  // or gave Extrude a key of their own (keymap.js; the Solid ribbon is hidden in a sketch, so the custom key falls through to here).
  extrudeKey: (event) => { const combo = comboOf(event), assigned = keymap.commandFor(combo); return assigned ? assigned === 'create-menu-extrude' : combo === 'E'; },
  extrudeFromSketch: () => startExtrude(),
  // The one Extrude panel's option rows, and the empty Extrude that a click on a closed profile continues.
  extrudeOptions,
  extrudeWaiting: () => Boolean(extrudeEmpty) && kernelState === 'ready' && !editor.state.pending,
  extrudePick: (sketch, key) => extrudeEmptyProfile(sketch, key),
  // A face Extrude takes closed sketch profiles too (a mixed Extrude): what it has picked, the sketches it may take them from (those
  // before the step: extrude-pick.js profileSketchesBefore), and the click on one.
  extrudeMix: {
    // (`input`: the model before the step has come; with `profiles` it decides what a click on a profile over a face takes.)
    state: () => (extrudeSession && editor.state.draft?.type === 'extrude' && !extrudeObjectsPicking && !historicalEdit ? { sketch: extrudeSession.sketch, profiles: [...extrudeSession.profiles], sketches: profileSketchesBefore(editor.state), input: Boolean(extrudeSession.inputMesh) } : null),
    // A click on a profile lying over a flat face takes the face while the Extrude has faces and no profiles (extrudeFaceFirst).
    // (`plane`: the profile's sketch plane, which decides whether it lies in front of the face.)
    toggle: (sketch, key, event, plane) => { if (extrudeFaceFirst(event, plane)) extrudePickFace(event); else extrudeToggleProfile(sketch, key); },
    faceFirst: (event, plane) => extrudeFaceFirst(event, plane),
  },
  // Hidden bodies never take part in a new Extrude's default Objects (extrude-targets.js).
  hiddenBodies: () => { const ids = [...new Set([...(editor.state.mesh?.bodies ?? []), ...(sketchUI?.extrudeInputMesh?.bodies ?? [])].map(({ id }) => id))]; return [...hiddenBodySet(assemblyOf(editor.state.metadata), ids)]; },
  editor, viewport, container,
  patternPicking:()=>patternUI?.active && ['axis','path','dir1-ref','dir2-ref'].includes(patternUI.session?.field),
  patternPick:(s,e)=>patternUI?.pickSketch(s,e),
  canStart: () => kernelState === 'ready' && !editor.state.pending && !editor.state.draft && current().state.phase === 'idle' && !moveSession && !faceSession && !extrudeSession && !extrudeEmpty && !roundSession && !combineSession && !planeSession && !inspectUI?.active && !solidAnalysisUI?.active && !assetUI?.active && !libraryUI?.active && !sketchUI?.active,
  supportFromPick,
  selectedSupport: () => { const faces = resolveSelection(selectedKeys, editor.state.mesh?.faces ?? []); const face = faces.length === 1 && faces[0].plane ? faces[0] : null; setSelectedKeys([]); setSelectedEdgeKeys([]); setSelectionList([]); return face ? supportFromPick({kind:'face',face}) : null; },
  changed: () => { setSelectedKeys([]); setSelectedEdgeKeys([]); setSelectionList([]); setPreselectKey(null); setPreselectEdgeKey(null); clearExtraSelection(); render(editor.state); }, closeMenu: () => closeMenu(),
  visibilityChanged: () => render(editor.state),
  extrudePickingChanged: () => render(editor.state),
  selectSketch: (id, additive) => {
    if (moveSession?.objectType === 'sketches') { toggleMoveSketch(id); return; }
    const picks = (sketchUI?.idleGeometry() ?? []).filter((curve) => curve.sketch === id).map((curve) => ({ kind: 'sketch', key: curve.key }));
    if (picks.length) commitSelection(applyPicks(picks, additive ? 'add' : 'replace'));
  },
}));
// ---- Switching documents -------------------------------------------------------------------------------------------
// Leaving the shown document for another tab does what starting a new command does to the open one (Fusion's way, the command
// flow above): it is accepted, or cancelled quietly when it has nothing to commit, and a sketch is finished. A refused accept (an
// invalid value) keeps the tab and the status line says why. Measure, the analyses, Appearance and Physical Material just close.
// While the shown document runs anything but an Open it stays (Esc stops it); an Open may go on in the background.
async function leaveForSwitch() {
  closeMenu();
  componentUI?.closeMenu?.();
  const state = editor.state;
  if (state.pending && state.operation !== 'open') return { ok: false, reason: `Wait for ${flowBusyText(state)} to finish (Esc stops it)` };
  const open = openCommand(state);
  if (!open) return { ok: true };
  if (open.kind === 'jointDrag') return { ok: false, reason: 'Finish the joint drag first' };
  if (open.kind === 'library') { libraryUI?.closeSimilar({ restoreFocus: false }); libraryUI?.closeDialog(); return { ok: true }; }
  if (open.kind === 'sketch' || open.kind === 'profile-extrude') return leaveSketch();
  if (open.close) {
    if (open.kind === 'measure') inspectUI?.close();
    else if (open.kind === 'analysis') solidAnalysisUI?.close();
    else if (open.kind === 'appearance') appearanceUI?.close();
    else if (open.kind === 'material') materialUI?.close();
    return { ok: true };
  }
  const plan = switchPlan({ open, target: '', busy: flowBusyText(state), engine: flowEngine() });
  if (plan.action === 'blocked') return { ok: false, reason: plan.reason };
  return leaveOpenCommand(open, plan.action);
}
// A sketch with nothing in it (still choosing its plane, or nothing drawn) closes quietly; one with geometry is finished.
async function leaveSketch() {
  if (!sketchUI?.active) return { ok: true };
  if (sketchUI.planePicking || (!sketchUI.openSketch && !sketchUI.extrudeOptions)) { sketchUI.cancel(); return { ok: true }; }
  await confirm();
  if (!sketchUI.active) return { ok: true };
  const reason = (editor.state.error && plainFailure(editor.state.error, { command: editor.state.draft?.type ?? '' })) || 'it could not be finished';
  return { ok: false, reason: `The sketch can't be finished: ${String(reason).replace(/[.\s]+$/, '')}. Fix it or press Esc` };
}
// The camera and what the Browser shows of a document, kept while its tab is not shown.
const captureView = () => ({ pose: viewport?.viewPose() ?? null, hiddenPlanes: [...hiddenPlanes], hiddenSketches: sketchUI?.hiddenIds?.() ?? [], tree: componentUI?.viewState?.() ?? null });
function applyView(view) {
  setHiddenPlanes(new Set(view?.hiddenPlanes ?? []));
  sketchUI?.setHidden?.(view?.hiddenSketches ?? []);
  componentUI?.restoreViewState?.(view?.tree ?? null);
}
// The notify(text, kind, doc, { save, saved }) of a file source (`owner`: 'project' for files and the store, 'recovery', 'parts').
// `kind`: true for a failure, 'note' for a note shown even while a command is open, false for information; `doc`: the document it
// is about (the shown one unless said; null: none, as for an open that failed); `save`: the failure is a failed save of `doc`;
// `saved`: `doc` was saved (its failed save goes). A message replaces only that source's own earlier one: '' clears it, and never
// another source's failure or a failure about another document (docs/MESSAGES.md).
function fileNotify(owner) {
  return (text, kind = false, doc = activeDoc, { save = false, saved = false } = {}) => {
    // A document whose tab has closed keeps no entry (nothing would release it): its failure is about no document, said once.
    fileFailures.report(owner, doc && !doc.closed ? doc.id : null, { text, failed: kind === true, save, saved, shownId: activeDoc?.id ?? null });
    if (kind === 'note' && text) { setProjectNote(text); setProjectNoteOwner(owner); } else if (projectNoteOwner === owner) setProjectNote('');
    if (!kind && text) { setNotice(text); setNoticeFrom({ owner, text, doc }); } else if (noticeFrom?.owner === owner && noticeFrom.doc === doc && notice === noticeFrom.text) setNotice('');
    render(editor.state);
  };
}
// The file failure for the notice: the shown document's own as it is; another document's named with it.
function fileErrorText() {
  const item = fileFailures.current(activeDoc?.id ?? null);
  setShownFileFailure(item?.key ?? null);
  if (!item) return '';
  if (item.docId === null || item.docId === activeDoc?.id) return item.text;
  const doc = documentList.docs.find((candidate) => candidate.id === item.docId);
  const name = doc ? projectUI?.nameOf(doc) ?? '' : '';
  return !name || item.text.includes(`"${name}"`) ? `In another tab: ${item.text}` : `In "${name}": ${item.text}`;
}
// The session state that belongs to the document on screen: selection, hover, notices and the analyses of the Browser.
function clearSessionState() {
  setSelectedKeys([]); setSelectedEdgeKeys([]); setSelectionList([]); setSelectedPlaneId(null); setPreselectKey(null); setPreselectEdgeKey(null); setCycleMemory(null);
  clearExtraSelection(); sketchUI?.clearProfileSelection(); sketchUI?.resetHidden();
  for (const item of analysisStore.list()) analysisStore.remove(item.id);
  setNotice(''); setProjectNote('');
}
// Show `doc` (the open command has been dealt with). Its engine state becomes the app's, its view comes back, and its model goes to
// the viewport as it is: nothing is rebuilt.
function showDocument(doc) {
  const previous = activeDoc;
  // Another document's failure was named here only as news: the tab shown next starts without it (file-failures.js).
  if (previous !== doc) fileFailures.seen();
  if (previous && previous !== doc && !previous.closed) {
    previous.view = captureView();
    // Analysis work for the document that is no longer shown is not wanted any more, nor its analysis worker (it is started again,
    // and given the exact bodies, by the next analysis there); its modeling engine is kept warm.
    previous.kernel.releaseAnalysis();
    previous.kernel.releaseDrawing();
  }
  if (previous !== doc) drawingUI?.reset();
  if (inspectUI?.active) inspectUI.close();
  if (solidAnalysisUI?.active) solidAnalysisUI.close();
  libraryUI?.closeSimilar({ restoreFocus: false });
  setPropertiesBody(null);
  documentList.setActive(doc);
  setActiveDoc(doc);
  setKernelState(doc.kernelState);
  setKernelError(doc.kernelError);
  setKernelDetail(doc.kernelDetail);
  setFlowNotice(null);
  setUnexpectedError('');
  // The progress shown was the other document's: this one's operation (an Open still running) shows its own, as far as it is.
  setRunBegan(0); setRunProgress(null); clearTimeout(runTimer); setRunTimer(null);
  if (doc.progress && editor.state.pending) { setRunBegan(doc.progressSince); setRunProgress(doc.progress); }
  clearSessionState();
  setNotice(doc.engineNotice);
  doc.engineNotice = '';
  applyView(doc.view);
  setHighlighted(undefined);
  setSelectionSignature(undefined);
  render(editor.state);
  if (runProgress) drawProgress();
  if (viewport) {
    if (doc.view?.pose && !doc.fitOnShow) viewport.restoreView(doc.view.pose);
    else if (doc.fitOnShow && editor.state.mesh) viewport.fit();
    else if (homePose) viewport.restoreView(homePose);
  }
  doc.fitOnShow = false;
}
async function activateDocument(doc) {
  if (!doc || doc.closed || !documentList.has(doc)) return { ok: false, reason: '' };
  if (doc === activeDoc) return { ok: true };
  if (switching) return { ok: false, reason: '' };
  setSwitching(true);
  try {
    const left = await leaveForSwitch();
    if (!left.ok) { sayBlocked(left.reason); return left; }
    if (doc.closed) return { ok: false, reason: '' };
    showDocument(doc);
    return { ok: true };
  } finally { setSwitching(false); }
}
// A tab for a project on its way in (File > New, Open, Recover): the shown one when `reuse(it)` says so, else a new one after the
// last tab. { doc, created } or { doc: null, reason } when the open command could not be left.
async function openDocumentTab({ reuse = () => false } = {}) {
  if (switching) return { doc: null, reason: '' };
  setSwitching(true);
  try {
    const left = await leaveForSwitch();
    if (!left.ok) { sayBlocked(left.reason); return { doc: null, reason: left.reason }; }
    if (reuse(activeDoc)) return { doc: activeDoc, created: false };
    const doc = createDocument();
    documentList.add(doc, { activate: false });
    projectUI?.attach(doc);
    showDocument(doc);
    return { doc, created: true };
  } finally { setSwitching(false); }
}
// Close a tab (its questions were asked by project-ui.js). The shown tab takes its open command with it; its neighbour is shown,
// and closing the last tab leaves a fresh Untitled one. The engine goes, and the recovery copy is deleted.
async function closeDocumentTab(doc) {
  if (!doc || doc.closed || !documentList.has(doc)) return;
  if (doc === activeDoc) {
    cancelAll();
    if (libraryUI?.active) { libraryUI.closeSimilar({ restoreFocus: false }); libraryUI.closeDialog(); }
    let next = closeTarget(documentList.docs, doc, doc);
    if (!next) { next = createDocument(); documentList.add(next, { activate: false }); projectUI?.attach(next); }
    showDocument(next);
  }
  documentList.remove(doc);
  doc.closed = true;
  fileFailures.release(doc.id); // its failures go with it; none becomes the shown tab's own
  if (activeDoc) render(editor.state); // a failure of it named over the shown tab goes now
  drawingUI?.release(doc.editor.state.historyId);
  for (const resolve of doc.readyWaiters.splice(0)) resolve(false);
  doc.kernel.dispose();
  projectUI?.documentChanged();
  await recoveryUI?.release(doc);
}
// The tabs a Ctrl+R / F5 reload brings back (recovery-ui.js), in order: each named at once and marked as waiting for its copy. The
// page's first tab is used for the first of them while it is untouched. Returns [{ doc, summary, saved }] for those with a copy.
function adoptRestoredTabs(entries, activeIndex) {
  const docs = entries.map((entry, index) => {
    let doc = index === 0 && documentList.size === 1 && projectUI.untouched(activeDoc) ? activeDoc : null;
    if (!doc) { doc = createDocument(); documentList.add(doc, { activate: false }); projectUI.attach(doc); }
    if (entry.restoring) {
      doc.restoring = entry.restoring;
      doc.restoringSaved = Boolean(entry.saved);
      doc.restoringStore = entry.store ?? null;
      doc.restoringId = doc.editor.state.documentId; // what the tab held: a restore replaces it only if nothing was accepted since
      Object.assign(doc.project, { name: entry.name, named: Boolean(entry.named), savedName: entry.name });
    }
    return doc;
  });
  const shown = docs[activeIndex] ?? docs[0];
  if (shown && shown !== activeDoc) void activateDocument(shown);
  projectUI.documentChanged();
  if (activeDoc) render(editor.state);
  // A bound tab without a copy (`restoring.fromStore`) comes back from the store: it has no summary.
  return docs.flatMap((doc, index) => (entries[index].restoring ? [{ doc, summary: entries[index].restoring.fromStore ? null : entries[index].restoring, saved: Boolean(entries[index].saved), store: entries[index].store ?? null }] : []));
}
const documents = {
  get list() { return documentList.docs; },
  get active() { return activeDoc; },
  activate: activateDocument,
  open: openDocumentTab,
  close: closeDocumentTab,
  step: (delta) => { const next = documentList.step(delta); return next ? activateDocument(next) : Promise.resolve({ ok: false, reason: '' }); },
  move: (doc, index) => documentList.move(doc, index),
  whenReady,
  adopt: adoptRestoredTabs,
};
// What a document can take now: the shown one through the command flow's start check; any other one when its editor is idle.
const documentIdle = (doc) => (doc === activeDoc ? canStartCommand() : !doc.editor.state.pending && !doc.editor.state.draft);
// Local projects (File menu, Ctrl/Cmd+S / O, the document tabs) and 3MF export. Opening into the shown tab replaces its whole
// document, so every piece of view state that refers to the old one (selection, retained analyses, hidden sketches) is dropped with it.
setProjectUI(createProjectUI({
  documents,
  fit: (doc) => {
    if (doc !== activeDoc) { doc.fitOnShow = true; return; }
    if (editor.state.mesh) viewport?.fit();
  },
  kernelReady: (doc) => doc.kernelState === 'ready' && !viewportError,
  canRun: documentIdle,
  getStlSelection: () => ({ bodies: selection.slice(), keys: [...selectedKeys, ...selectedEdgeKeys, ...selectedVertexKeys] }),
  // `kind`: true for an error, 'note' for a note shown even while a command is open, false for an ordinary notice.
  notify: fileNotify('project'),
  openWork,
  reset: () => { clearSessionState(); render(editor.state); },
  // Export names follow the Browser: "Body1", an asset's own name, prefixed by its component; a colour is exported only when the
  // user picked one for the component (the automatic palette is just a display aid).
  // An appearance (or a physical material's appearance) is exported as the body's colour, and face appearances per triangle.
  nameBodies: (mesh, metadata) => {
    const assembly = assemblyOf(metadata);
    const names = new Map(), colors = new Map(), faceColors = new Map();
    const looks = designAppearances({ metadata }, mesh);
    mesh.bodies.forEach((body, index) => {
      const owner = componentOfBody(assembly, body.id);
      const label = body.name || `Body${index + 1}`;
      names.set(body.id, owner.id === 'root' ? label : `${owner.name} / ${label}`);
      const look = looks.bodies.get(body.id);
      if (look) colors.set(body.id, exportColor(look));
      else if (owner.color) colors.set(body.id, { name: owner.name, color: owner.color });
    });
    for (const [key, look] of looks.faces) faceColors.set(key, exportColor(look));
    return { names, colors, faceColors };
  },
}));
// Recovery copies of unsaved work in this browser (one per open document), and the offer bar (in the old document banner's place)
// for copies a crash, a reload or a closed tab left behind. Recovering goes through the same validated load as Open Project.
setRecoveryUI(createRecoveryUI({
  documents, projectUI, banner: $('#doc-banner'), status, storeSide: () => storeUI ?? null,
  openSketch: () => sketchUI?.openSketch ?? null,
  notify: fileNotify('recovery'),
}));
// The project store (store-ui.js), when this page is served with one. Nothing waits for its detection: the recovery copies are
// looked at at once, and a tab that comes back linked to a store project waits for the answer by itself; a Save or Open pressed
// before the answer waits for it. Without a store nothing changes: files only, as before.
// A tab's share configuration may have changed (a save, a command): its engine is told (kernel-client.js shareChanged).
projectUI.host.shareChanged = (doc) => doc.kernel?.shareChanged?.();
setStoreUI(createStoreUI({ host: projectUI.host, client: createStoreClient(), container: $('#doc-banner').parentElement, statusBar: status }));
const storePanel = createStorePanel({ store: storeUI });
storeUI.attachPanel(storePanel);
// Linked parts (parts-ui.js): store projects inserted into others, kept up to date, and components saved out as parts.
setPartsUI(createPartsUI({
  store: storeUI, documents: projectUI.host.documents, container,
  activeDoc: () => activeDoc,
  componentUI: () => componentUI,
  createHidden: createHiddenDocument,
  startMove: () => startMove(),
  canStart: () => canStartCommand(),
  isEditable: () => kernelState === 'ready' && !viewportError && !editor.state.pending && !editor.state.draft,
  isDirty: (doc) => projectUI.isDirty(doc),
  featureName: (id, features = editor.state.features) => displayName(features, id),
  notify: fileNotify('parts'),
  changed: () => render(editor.state),
}));
storePanel.attachParts(partsUI.panelParts);
projectUI.useStore(storeUI);
void storeUI.detect().catch(() => {});
void recoveryUI.start();
// Speed Up Pattern (pattern-speedup-ui.js): the timeline step menu, Modify ▸ Speed Up Patterns and the slow-pattern hint.
setPatternSpeedupUI(createPatternSpeedupUI({ target: () => ({ key: activeDoc, editor: activeDoc.editor, kernel: activeDoc.kernel }), container, menuItem: $('#modify-menu-pattern-speedup'), changed: () => render(editor.state), closeMenus: () => closeMenu() }));
// Edit Feature on a timeline tile opens the same editor the matching tool uses.
setTimelineUI(createTimelineUI({ editor, onEdit: (index) => editExisting(index), stepActions: { speedup: patternSpeedupUI.menuAction } }));
render(editor.state);

// ---- Command lifecycle -------------------------------------------------------
// Arrow keys, Home/End and Escape in a ribbon menu; Escape returns focus to the button that opened it.
function wireMenuKeys(button, menu) {
  const items = () => [...menu.querySelectorAll('[role^="menuitem"]:not(:disabled):not([hidden])')];
  const focusAt = (list, index) => list[(index + list.length) % list.length]?.focus();
  button.addEventListener('keydown', (event) => {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    event.preventDefault();
    if (menu.hidden) button.click();
    focusAt(items(), event.key === 'ArrowDown' ? 0 : -1);
  });
  button.addEventListener('click', (event) => { if (event.detail === 0 && !menu.hidden) focusAt(items(), 0); }); // opened from the keyboard
  menu.addEventListener('keydown', (event) => {
    const list = items();
    const at = list.indexOf(document.activeElement);
    if (event.key === 'ArrowDown') focusAt(list, at + 1);
    else if (event.key === 'ArrowUp') focusAt(list, at < 0 ? -1 : at - 1);
    else if (event.key === 'Home') focusAt(list, 0);
    else if (event.key === 'End') focusAt(list, -1);
    else if (event.key === 'Escape') { closeMenu(); button.focus(); event.stopPropagation(); }
    else if (event.key === 'Tab') { closeMenu(); return; }
    else return;
    event.preventDefault();
  });
}

analysisStore.subscribe(() => { if (editor) render(editor.state); });
const closeMenu = () => {
  selectMenu.hidden = true;
  selectMenuButton.setAttribute('aria-expanded', 'false');
  createMenu.hidden = true;
  createMenuButton.setAttribute('aria-expanded', 'false');
  constructMenu.hidden = true;
  constructMenuButton.setAttribute('aria-expanded', 'false');
  modifyMenu.hidden = true;
  modifyMenuButton.setAttribute('aria-expanded', 'false');
  inspectMenu.hidden = true;
  inspectMenuButton.setAttribute('aria-expanded', 'false');
  insertMenu.hidden = true;
  insertMenuButton.setAttribute('aria-expanded', 'false');
  assembleMenu.hidden = true;
  assembleMenuButton.setAttribute('aria-expanded', 'false');
  sketchUI?.closeMenus();
  drawingUI?.closeMenus();
};
// Inspect > Measure (ribbon, Inspect menu, I): read-only, so it opens only when nothing else is in progress and there is a
// solid or a shown finished sketch to measure.
function canStartMeasure() {
  const state = editor.state;
  return Boolean(inspectUI) && !viewportError && canStartCommand() && Boolean(state.mesh?.bodies.length || visibleSketchContent(state));
}
// The editor's own selection is handed over as references (it is not changed): a selected face counts only when it is exactly
// one B-rep face, an edge only when the worker finds exactly one match, and a selected Browser component (a linked part's row selects
// all of its bodies) is one component rather than its first two bodies (see mapPreselection). The selection filter is never changed.
function startMeasure() {
  const invoker = document.activeElement; // read before the menu closes and takes its focus with it
  closeMenu();
  if (inspectUI?.active || !canStartMeasure()) return;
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
const ANALYSIS_STARTERS = { findSimilar: startFindSimilar, componentColors: toggleComponentColors, meshFaceGroups: toggleMeshGroups, measure: startMeasure,section:()=>startSolidAnalysis('section'),interference:()=>startSolidAnalysis('interference'),centerOfMass:()=>startSolidAnalysis('centerOfMass') };
const startAnalysis = (id) => (ANALYSIS_STARTERS[id]??(()=>startSolidAnalysis(id)))();

function canStartPattern() {
  return canStartCommand({ bodies: 1 });
}
function startPattern(kind) {
  closeMenu();
  if (!canStartPattern()) return;
  if (!patternUI?.start(kind, selection)) return;
  sketchUI?.clearProfileSelection();
  render(editor.state);
}
function startThread() {
  closeMenu();
  if (!canStartCommand({bodies:1}) || !threadUI) return;
  const faces=resolveSelection(selectedKeys,editor.state.mesh?.faces??[]).filter(f=>f.cylinder);
  setSelectedKeys([]);setSelectedEdgeKeys([]);setSelectionList([]);
  if (threadUI.start(faces)) render(editor.state);
}
$('#tool-thread').addEventListener('click',startThread);
$('#create-menu-thread').addEventListener('click',startThread);
if (patternButton) patternButton.addEventListener('click', () => startPattern('rectangular'));
if (patternMenuItems.rect) patternMenuItems.rect.addEventListener('click', () => startPattern('rectangular'));
if (patternMenuItems.circ) patternMenuItems.circ.addEventListener('click', () => startPattern('circular'));
if (patternMenuItems.path) patternMenuItems.path.addEventListener('click', () => startPattern('path'));
installCombineUI();

moveButton.addEventListener('click', startMove);
installExtrudeUI();
installMoveUI();

for (const type of PRIMITIVE_TYPES) {
  createButtons[type]?.addEventListener('click', () => startPrimitive(type));
  createMenuItems[type].addEventListener('click', () => startPrimitive(type));
}
createMenuButton.addEventListener('click', () => {
  const open = createMenu.hidden;
  closeMenu();
  createMenu.hidden = !open;
  createMenuButton.setAttribute('aria-expanded', String(open));
});
constructMenuButton.addEventListener('click', () => {
  const open = constructMenu.hidden;
  closeMenu();
  constructMenu.hidden = !open;
  constructMenuButton.setAttribute('aria-expanded', String(open));
});
installConstructionUI({ constructItems });
modifyMenuButton.addEventListener('click', () => {
  const open = modifyMenu.hidden;
  closeMenu();
  modifyMenu.hidden = !open;
  modifyMenuButton.setAttribute('aria-expanded', String(open));
});
inspectMenuButton.addEventListener('click', () => {
  const open = inspectMenu.hidden;
  closeMenu();
  inspectMenu.hidden = !open;
  inspectMenuButton.setAttribute('aria-expanded', String(open));
});
insertMenuButton.addEventListener('click', () => {
  const open = insertMenu.hidden;
  closeMenu();
  insertMenu.hidden = !open;
  insertMenuButton.setAttribute('aria-expanded', String(open));
});
wireMenuKeys(insertMenuButton, insertMenu);
assembleMenuButton.addEventListener('click', () => {
  const open = assembleMenu.hidden;
  closeMenu();
  assembleMenu.hidden = !open;
  assembleMenuButton.setAttribute('aria-expanded', String(open));
});
wireMenuKeys(assembleMenuButton, assembleMenu);
// Assemble commands (assemble-ui.js). A second click on an active tool button closes its command.
function startAssemble(command, seed = {}) {
  closeMenu();
  if (!assembleUI || !canStartCommand({ bodies: command === 'component' ? 0 : 1 })) return;
  assembleUI.start(command, seed);
  render(editor.state);
}
for (const item of assembleItems) item.addEventListener('click', () => startAssemble(item.dataset.assemble));
for (const [kind, button] of Object.entries(assembleTools)) button.addEventListener('click', () => { if (assembleUI?.command === kind) { cancelAll(); return; } startAssemble(kind); });
// Insert menu commands. The invoker is read before the menu closes so focus can come back to it afterwards.
const insertInvoker = () => (insertMenu.contains(document.activeElement) ? insertMenuButton : document.activeElement);
for (const [key, run] of Object.entries({
  stl: (invoker) => assetUI?.chooseStl(invoker), step: (invoker) => assetUI?.chooseStep(invoker), faces: (invoker) => assetUI?.startFaces(invoker), convert: (invoker) => assetUI?.startMeshConvert(invoker),
  library: (invoker) => libraryUI?.open(invoker), bolt: (invoker) => assetUI?.startFastener('bolt', invoker), nut: (invoker) => assetUI?.startFastener('nut', invoker), washer: (invoker) => assetUI?.startFastener('washer', invoker),
})) insertItems[key].addEventListener('click', () => { const invoker = insertInvoker(); closeMenu(); run(invoker); });
// The component Save Component as Part works on: the Browser's active component, else the owner of the selected bodies.
function partTargetComponent() {
  const assembly = assemblyOf(editor.state.metadata);
  const active = componentUI?.active;
  if (active && active !== 'root') return active;
  const owners = new Set(selection.map((body) => componentOfBody(assembly, body).id));
  return owners.size === 1 && !owners.has('root') ? [...owners][0] : null;
}
partItems.part.addEventListener('click', () => { closeMenu(); void partsUI?.insertPart(); });
partItems.linked.addEventListener('click', () => { closeMenu(); partsUI?.openDialog(); });
partItems.save.addEventListener('click', () => { closeMenu(); const target = partTargetComponent(); if (target) void partsUI?.saveAsPart(target); });
measureButton.addEventListener('click', () => { if (inspectUI?.active) inspectUI.close(); else startMeasure(); });
for (const item of inspectMenu.querySelectorAll('[data-analysis]')) item.addEventListener('click', () => startAnalysis(item.dataset.analysis));
wireMenuKeys(inspectMenuButton, inspectMenu);
modifyRoundItem.addEventListener('click', () => { closeMenu(); startRound(); });
modifyChamferItem.addEventListener('click', () => { closeMenu(); startRound('chamfer'); });
chamferButton.addEventListener('click', () => startRound('chamfer'));
modifyPressPullItem.addEventListener('click', () => { closeMenu(); startPressPull(); });
pressPullButton.addEventListener('click', () => startPressPull());
for (const item of modifyCommandItems) item.addEventListener('click', () => { closeMenu(); startModify(item.dataset.modify); });
modifyCancelButton.addEventListener('click', cancelAll);
modifyMoveItem.addEventListener('click', () => { closeMenu(); startMove(); });
modifyAlignItem.addEventListener('click', () => startAlign());
modifyAppearanceItem.addEventListener('click', () => startAppearance());
modifyMaterialItem.addEventListener('click', () => startMaterial(false));
modifyManageMaterialsItem.addEventListener('click', () => startMaterial(true));
modifyParametersItem.addEventListener('click', () => { closeMenu(); if (parametersUI?.open()) render(editor.state); });
document.addEventListener('pointerdown', (event) => {
  if ((!selectMenu.hidden || !createMenu.hidden || !modifyMenu.hidden || !constructMenu.hidden || !inspectMenu.hidden || !insertMenu.hidden || !assembleMenu.hidden) && !event.target.closest('#select-bar, #select-menu-button, #create-menu, #create-menu-button, #modify-menu, #modify-menu-button, #construct-menu, #construct-menu-button, #inspect-menu, #inspect-menu-button, #insert-menu, #insert-menu-button, #assemble-menu, #assemble-menu-button')) closeMenu();
});
// Selection options are a toolbar of persistent controls, so keep native Tab and
// select-element arrow behavior rather than treating these controls as menuitems.
selectMenuButton.addEventListener('click', (event) => {
  const open = selectMenu.hidden;
  closeMenu();
  selectMenu.hidden = !open;
  selectMenuButton.setAttribute('aria-expanded', String(open));
  if (open && event.detail === 0) selectMenu.querySelector('button:not(:disabled)')?.focus();
});
selectMenuButton.addEventListener('keydown', (event) => {
  if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
  event.preventDefault();
  if (selectMenu.hidden) selectMenuButton.click();
  const controls = [...selectMenu.querySelectorAll('button:not(:disabled), select')];
  controls[event.key === 'ArrowDown' ? 0 : controls.length - 1]?.focus();
});
selectMenu.addEventListener('keydown', (event) => {
  if (event.key !== 'Escape') return;
  closeMenu();
  selectMenuButton.focus();
  event.preventDefault();
  event.stopPropagation();
});
selectMenu.addEventListener('focusout', (event) => {
  if (!selectMenu.contains(event.relatedTarget) && event.relatedTarget !== selectMenuButton) closeMenu();
});
// Ribbon menus float under their buttons (position: fixed), and the mouse wheel scrolls the ribbon sideways.
installRibbon({
  ribbon: $('#ribbon'), close: closeMenu,
  popups: [[selectMenuButton, selectMenu], [createMenuButton, createMenu], [modifyMenuButton, modifyMenu], [constructMenuButton, constructMenu], [inspectMenuButton, inspectMenu], [insertMenuButton, insertMenu], [assembleMenuButton, assembleMenu]].map(([button, menu]) => ({ button, menu })).concat(sketchUI?.popups ?? [], drawingUI?.popups ?? []),
});
// The ribbon can be hidden; its open menu closes with it, and the sketch palette's own Finish / Cancel stand in.
const ribbonToggle = installRibbonToggle({ root: document.body, button: $('#ribbon-toggle'), storage: window.localStorage, onChange: () => closeMenu() });
// The command palette lists what the ribbon menus offer and runs a command by clicking its menu button.
// Its rows can be given a key of the user's choice (keymap.js) and pinned to the radial menu (radial-menu.js).
const keymap = createKeymap(window.localStorage);
const radialPins = createPins(window.localStorage);
// Created before the page's key handler is installed: while the radial menu is open its own handler takes every key first.
const radialMenu = createRadialMenu({ root: $('#radial-menu'), ring: $('#radial-ring'), centre: $('#radial-centre'), collect: () => collectCommands(document), pins: radialPins, fixed: radialFixedItems });
const commandPalette = createCommandPalette({
  root: $('#command-palette'), input: $('#command-palette-input'), list: $('#command-palette-list'), hint: $('#command-palette-hint'),
  button: $('#command-search'), storage: window.localStorage, keymap, pins: radialPins, comboOf,
});
// A right press on the canvas opens the radial menu there; panels, the ViewCube and other controls keep their own right-click.
// Press, move, release runs a command in one gesture, so it is offered only where a stray drag cannot lose work: with nothing
// in progress, or inside a sketch (where it switches tools). During any other command the menu opens and waits for a click.
const radialGestureAllowed = () => Boolean(sketchUI?.active) || pickingAllowed(editor.state);
const onCanvas = (target) => container.contains(target) && !target.closest?.('section, nav, button, input, select, textarea, label, dialog, [role="menu"], [role="toolbar"], #view-cube, .viewcube');
container.addEventListener('pointermove', (event) => { lastPointer.x = event.clientX; lastPointer.y = event.clientY; lastPointer.inside = true; lastPointer.shift = event.shiftKey; });
container.addEventListener('pointerleave', () => { lastPointer.inside = false; });
// In a Fillet session a right click (press and release without moving) accepts it, as in Plasticity; a right press that moves
// opens the radial menu there instead, so it stays at hand (as does its ` key).
let roundRightPress = null;
container.addEventListener('pointerdown', (event) => {
  if (event.button !== 2 || event.pointerType === 'touch' || commandPalette.open || !onCanvas(event.target)) return;
  event.preventDefault();
  if (roundSession && editor.state.draft?.type === 'round' && !radialMenu.open) { roundRightPress = { x: event.clientX, y: event.clientY, id: event.pointerId }; return; }
  radialMenu.openAt(event.clientX, event.clientY, { hold: radialGestureAllowed() ? 'pointer' : null });
});
window.addEventListener('pointermove', (event) => {
  if (!roundRightPress || event.pointerId !== roundRightPress.id || Math.hypot(event.clientX - roundRightPress.x, event.clientY - roundRightPress.y) <= RIGHT_CLICK_PX) return;
  const { x, y } = roundRightPress;
  roundRightPress = null;
  radialMenu.openAt(x, y, { hold: null });
});
window.addEventListener('pointerup', (event) => {
  if (event.button !== 2 || !roundRightPress || event.pointerId !== roundRightPress.id) return;
  roundRightPress = null;
  event.preventDefault();
  roundRightClick();
});
document.addEventListener('contextmenu', (event) => { if (radialMenu.open || onCanvas(event.target)) event.preventDefault(); });
// Display style (display-style.js): the canvas control opens a short menu; the palette lists the same entries; Alt+Z flips X-Ray.
const displayStyleButton = $('#display-style-button');
const displayStyleMenu = $('#display-style-menu');
const closeDisplayStyleMenu = () => { displayStyleMenu.hidden = true; displayStyleButton.setAttribute('aria-expanded', 'false'); };
function setDisplayStyle(id, { remember = true } = {}) {
  if (!viewport) return;
  const before = viewport.displayStyle;
  viewport.setDisplayStyle(id);
  const now = viewport.displayStyle;
  if (now === 'xray' && before !== 'xray') setDisplayStyleBeforeXray(before);
  for (const item of displayStyleMenu.querySelectorAll('[data-display-style]')) item.setAttribute('aria-checked', String(item.dataset.displayStyle === now));
  displayStyleButton.dataset.style = now;
  if (remember) writeDisplayStyle(window.localStorage, now);
}
displayStyleButton.addEventListener('click', () => {
  const open = displayStyleMenu.hidden;
  displayStyleMenu.hidden = !open;
  displayStyleButton.setAttribute('aria-expanded', String(open));
});
displayStyleMenu.addEventListener('click', (event) => {
  const item = event.target.closest('[data-display-style]');
  if (!item) return;
  setDisplayStyle(item.dataset.displayStyle);
  closeDisplayStyleMenu();
});
displayStyleMenu.addEventListener('keydown', (event) => { if (event.key === 'Escape') { event.stopPropagation(); closeDisplayStyleMenu(); displayStyleButton.focus(); } });
document.addEventListener('pointerdown', (event) => {
  if (!displayStyleMenu.hidden && !displayStyleMenu.contains(event.target) && !displayStyleButton.contains(event.target)) closeDisplayStyleMenu();
}, true);
// The style last chosen on this computer comes back with the page.
setDisplayStyle(readDisplayStyle(window.localStorage), { remember: false });
// Views and selection commands with no button of their own on screen (index.html #view-commands-menu and
// #select-commands-menu): the palette lists them and any can be given a key. The numpad has the usual view keys.
const VIEW_KEYS = { Num1: 'Front', 'Ctrl+Num1': 'Back', Num3: 'Right', 'Ctrl+Num3': 'Left', Num7: 'Top', 'Ctrl+Num7': 'Bottom', Num0: 'Home' };
const viewFaceButtons = new Map([...document.querySelectorAll('#view-commands-menu [data-view-face]')].map((button) => [button.dataset.viewFace, button]));
viewFaceButtons.set('Home', $('#view-home'));
for (const [name, button] of viewFaceButtons) {
  button.addEventListener('click', () => {
    if (!viewport) return;
    if (name === 'Home') { viewport.home(); return; }
    viewport.orient(VIEW_FACES.find((face) => face.name === name).normal);
  });
}
const selectBodies = (ids) => { if (pickingAllowed(editor.state)) commitSelection({ ...emptySelection(), body: ids }); };
quickCommands.all.addEventListener('click', () => selectBodies(shownBodyIds()));
quickCommands.invert.addEventListener('click', () => selectBodies(shownBodyIds().filter((id) => !selection.includes(id))));
quickCommands.none.addEventListener('click', () => { if (pickingAllowed(editor.state)) clearAllSelection(); });
quickCommands.hide.addEventListener('click', () => { hideSelectedBodies(); });
quickCommands.isolate.addEventListener('click', () => { if (selection.length) setBodiesHidden(shownBodyIds().filter((id) => !selection.includes(id)), true); });
quickCommands.showAll.addEventListener('click', () => { showAllBodies(); });
// Selection modes: the strip in the corner of the canvas and the keys 1 to 5 set what a click takes; Shift mixes kinds.
const setSelectMode = (id, mix = false) => {
  if (!selectUI || !pickingAllowed(editor.state)) return false;
  selectUI.setOptions(mix ? toggleSelectMode(selectUI.options, id) : applySelectMode(selectUI.options, id));
  return true;
};
for (const button of selectModeButtons) button.addEventListener('click', (event) => { setSelectMode(button.dataset.selectMode, event.shiftKey); });
const reachedByKeyboard = trackKeyboardFocus(document);
$('#sketch-panel-finish').addEventListener('click', () => $('#sketch-finish').click());
$('#sketch-panel-cancel').addEventListener('click', () => $('#sketch-cancel').click());
placementClear.addEventListener('click', clearPlacement);
// Select ends any running command, like Fusion's Select tool; idle is selection mode.
selectButton.addEventListener('click', () => {
  closeMenu();
  if (solidAnalysisUI?.active) { solidAnalysisUI.close(); return; }
  if (inspectUI?.active) { inspectUI.close(); return; }
  if (sketchUI?.active || current().state.phase !== 'idle' || editor.state.draft || extrudeEmpty) cancelAll();
});
okButton.addEventListener('click', () => { void confirmAndRefocus(); });
cancelButton.addEventListener('click', cancelAll);
operationSelect.addEventListener('change', () => {
  const operation = operationSelect.value;
  if (editor.state.draft) {
    setBase({ ...base, operation });
    if (!editor.state.pending) void editor.preview(candidate());
  } else {
    setPendingOperation(operation);
  }
});

installPrimitiveFields();

// ---- Pointer: support pick, anchor, footprint ----------------------------------
const relativePoint = (event) => { const box = container.getBoundingClientRect(); return { x: event.clientX - box.left, y: event.clientY - box.top }; };
function planeCoordinates(event) {
  const point = viewport?.pointOnPlane(event.clientX, event.clientY, current().state.plane);
  return point ? (event.altKey ? point : snapPoint(point, viewport.gridStep())) : null;
}
// Two tool supports ({ plane, placement, face? } or null) that render shows alike: the same face record, plane and placement.
const sameSupport = (a, b) => (a?.face ?? null) === (b?.face ?? null) && JSON.stringify(a?.plane ?? null) === JSON.stringify(b?.plane ?? null)
  && JSON.stringify(a?.placement ?? null) === JSON.stringify(b?.placement ?? null);
// Pointer picks for idle selection live in select-pick.js (vertices, then edges, then sketch curves, then the front surface; on a face a
// fillet or chamfer made only a very near edge wins, so that thin face can still be clicked to reopen its round).
function placePrompt() {
  if (!pointer) return;
  prompt.style.left = `${Math.min(pointer.x + 18, container.clientWidth - 200)}px`;
  prompt.style.top = `${pointer.y + 22}px`;
}
// The first-click point: the support face's centre or a circle centre (on its axis, in the support plane) when the pointer is near
// its marker (Alt turns that off), otherwise on the grid like every other plane point. -> { point, snapped, snap } | null
function anchorPoint(event) {
  if (!viewport) return null;
  const { plane, faceCenter } = current().state;
  const snap = anchorSnap({ pointer: relativePoint(event), plane, centres: shownAnchorCentres(), faceCentre: faceCenter, project: (point) => viewport.project(point), free: event.altKey });
  if (snap) return { point: snap.uv, snapped: true, snap };
  const raw = viewport.pointOnPlane(event.clientX, event.clientY, plane);
  if (!raw) return null;
  return { point: event.altKey ? raw : snapPoint(raw, viewport.gridStep()), snapped: false, snap: null };
}
function finishSizing(event) {
  const point = planeCoordinates(event);
  if (!point || current().click(point) !== 'rectangle') return false;
  enterEdit();
  return true;
}
if (viewport) {
  const canvas = viewport.canvas;
  container.addEventListener('pointermove', (event) => {
    if (event.target !== canvas && !event.target.closest?.('#sketch-layer')) return;
    if (sketchUI?.active) return;
    setPointer(relativePoint(event));
    if (solidAnalysisUI?.active) {
      // Section Analysis waiting for its plane pre-selects the origin plane, construction plane or flat face a click would choose.
      if (solidAnalysisUI.pointerMove(event)) render(editor.state);
      placePrompt();
      prompt.hidden = !currentPrompt();
      return;
    }
    if (inspectUI?.active) { inspectUI.pointerMove(event); return; }
    const { phase } = current().state;
    if (planeSession) {
      if (!planeSession.drag && !(event.buttons & ~1)) {
        const candidate = planeCandidate(event, editor.state);
        if (JSON.stringify(candidate?.ref ?? null) !== JSON.stringify(planeSession.hover?.ref ?? null)) { planeSession.hover = candidate; render(editor.state); }
      }
    } else if (phase === 'plane') {
      // Only a different support under the pointer changes what render shows (its highlight, the plane rows, data-hover).
      const before = current().state.hover;
      current().hoverPlane(supportFromPick(viewport.pickSupport(event.clientX, event.clientY)));
      if (!sameSupport(before, current().state.hover)) render(editor.state);
    } else if (phase === 'corner') {
      // Circle centre markers come up as the pointer passes circular edges (and stay while it travels to them); the anchor snaps to
      // the nearest marker or to the face centre.
      const before = anchorSignature();
      if (!(event.buttons & ~1)) showAnchorCentresAt(event);
      setCornerSnap(anchorPoint(event)?.snap ?? null);
      if (anchorSignature() !== before) render(editor.state);
    } else if (phase === 'size') {
      const point = planeCoordinates(event);
      if (point) {
        // Grid snapping often leaves the size as it was: then there is nothing new to show.
        const before = current().state.size.join();
        current().move(point);
        if (current().state.size.join() !== before) render(editor.state);
      }
    } else if (patternUI?.active) {
      // Pattern's Axis and Direction fields pre-select what a click would take, with the axis it gives drawn as a line.
      if (phase === 'idle' && patternUI.pointerMove(event)) render(editor.state);
    } else if (formUI?.active) {
      if (formUI.pointerMove(event)) render(editor.state);
    } else if (modifyUI?.active) {
      if (modifyUI.pointerMove(event)) render(editor.state);
    } else if (createUI?.active) {
      if (createUI.pointerMove(event)) render(editor.state);
    } else if (splitUI?.active) {
      // Split Body pre-selects the exact face, plane or edge under the pointer on the frozen model (Splitting Tool field only).
      if (splitUI.pointerMove(event)) render(editor.state);
    } else if (extrudeEmpty) {
      // The empty Extrude pre-selects the flat face a click would extrude (a closed sketch profile under the pointer highlights on
      // its own, sketch-ui.js, and wins the click). Only a different face redraws, and only the hover (renderHover).
      const navigating = Boolean(event.buttons);
      const overProfile = Boolean(event.target.closest?.('[data-profile]'));
      const face = navigating || overProfile || editor.state.pending ? null : viewport.pickFace(event.clientX, event.clientY);
      const key = face?.plane ? faceKey(face) : null;
      if (key !== preselectKey) { setPreselectKey(key); updateHover(); }
    } else if (extrudeSession && !extrudePickSession()) {
      extrudeHoverAt(event);
    } else if (shellSession) {
      // Shell pre-selects the exact face under the pointer on the frozen model (Faces field only), never the live preview.
      const navigating = Boolean(event.buttons & ~1);
      const face = navigating || shellSession.field !== 'faces' || shellBusy() ? null : viewport.pickInputFace(event.clientX, event.clientY);
      const hover = face ? { body: face.body, index: face.index } : null;
      if (JSON.stringify(hover) !== JSON.stringify(shellSession.hover)) { shellSession.hover = hover; render(editor.state); }
    } else if (assembleUI?.active) {
      if (assembleUI.pointerMove(event)) render(editor.state);
    } else if (alignUI?.active) {
      if (alignUI.pointerMove(event)) render(editor.state);
    } else if (moveSession?.phase === 'edit' && moveSession.field) {
      const found = event.buttons ? null : pickReference(viewport, displayedMesh, event, moveSession.field === 'axis' ? 'line' : 'point', { sketches: pickableSketches(editor.state) });
      const next = found?.ref ?? null;
      if (JSON.stringify(next) !== JSON.stringify(moveSession.hover)) { moveSession.hover = next; render(editor.state); }
    } else if (pickingAllowed(editor.state)) {
      // No pre-select while a navigation button is held or a box is being dragged.
      const navigating = Boolean(event.buttons & ~1) || Boolean(selectUI?.boxing);
      // A finished sketch profile under the pointer highlights on its own (sketch-ui owns its hover and click), so the
      // solid face, body or construction plane behind it is not pre-selected; its sketch curves still can be.
      const overProfile = Boolean(event.target.closest?.('[data-profile]'));
      const choice = navigating ? null : overProfile
        ? chooseCandidate(selectionCandidates(atEvent(event)).filter((candidate) => candidate.kind === 'sketch'), selectOptions())
        : chooseAt(event);
      const edgeKey = choice?.kind === 'edge' ? choice.key : null;
      const key = choice?.kind === 'face' ? choice.key : null;
      const other = choice && choice.kind !== 'face' && choice.kind !== 'edge' ? { kind: choice.kind, key: choice.key } : null;
      const planeId = !navigating && !choice && !overProfile ? referenceAt(event.clientX, event.clientY) : null;
      if (key !== preselectKey || edgeKey !== preselectEdgeKey || planeId !== hoverPlaneId || other?.kind !== preselectOther?.kind || other?.key !== preselectOther?.key) {
        const planeChanged = planeId !== hoverPlaneId;
        setPreselectKey(key); setPreselectEdgeKey(edgeKey); setHoverPlaneId(planeId); setPreselectOther(other);
        if (planeChanged) render(editor.state);
        else updateHover();
      }
    }
    placePrompt();
    prompt.hidden = !currentPrompt();
  });
  // Section Analysis picking: Shift pressed or released re-evaluates the hover (Shift picks a flat face behind a plane patch). So does
  // a face Extrude's, over a sketch profile (Shift picks the profile over the face under it: extrudeFaceFirst).
  for (const type of ['keydown', 'keyup']) window.addEventListener(type, (event) => {
    if (event.key === 'Shift') lastPointer.shift = event.shiftKey;
    if (event.key === 'Shift' && !event.repeat && solidAnalysisUI?.active && solidAnalysisUI.shiftChanged(event.shiftKey)) render(editor.state);
    if (event.key === 'Shift' && !event.repeat && extrudeSession && !extrudePickSession() && lastPointer.inside) {
      extrudeHoverAt({ clientX: lastPointer.x, clientY: lastPointer.y, shiftKey: event.shiftKey, buttons: 0, target: document.elementFromPoint(lastPointer.x, lastPointer.y) });
    }
  });
  container.addEventListener('pointerleave', () => {
    inspectUI?.pointerLeave();
    if (solidAnalysisUI?.pointerLeave()) render(editor.state);
    setPointer(null);
    prompt.hidden = true;
    if (cornerSnap) { setCornerSnap(null); render(editor.state); }
    if (splitUI?.pointerLeave()) render(editor.state);
    if (modifyUI?.pointerLeave()) render(editor.state);
    if (formUI?.pointerLeave()) render(editor.state);
    if (patternUI?.pointerLeave()) render(editor.state);
    if (createUI?.pointerLeave()) render(editor.state);
    if (alignUI?.pointerLeave()) render(editor.state);
    if (assembleUI?.pointerLeave()) render(editor.state);
    if (moveSession?.hover) { moveSession.hover = null; render(editor.state); }
    if (shellSession?.hover) { shellSession.hover = null; render(editor.state); }
    if (planeSession?.hover) { planeSession.hover = null; render(editor.state); }
    if (preselectKey || preselectEdgeKey || hoverPlaneId || (preselectOther && !selectUI?.boxing)) {
      const planeChanged = Boolean(hoverPlaneId);
      setPreselectKey(null); setPreselectEdgeKey(null); setHoverPlaneId(null); setPreselectOther(null);
      if (planeChanged) render(editor.state);
      else updateHover();
    }
  });
  canvas.addEventListener('pointerdown', (event) => {
    // An Extrude's To Object / From Object field takes the click (sketch-profile and face Extrude alike).
    if (event.button === 0 && extrudePickSession()) { event.stopImmediatePropagation(); pickExtrudeObject(event); return; }
    // An Extrude's active Objects field takes a click on a body (of the model before the step); empty space changes nothing.
    if (event.button === 0 && extrudeObjectsPicking && extrudeTargetsOf()) { event.stopImmediatePropagation(); toggleExtrudeObject(viewport.pickBody(event.clientX, event.clientY)); return; }
    // A flat face clicked inside a sketch-profile Extrude joins its profiles (a mixed Extrude).
    if (event.button === 0 && sketchUI?.extrusionPick && current().state.phase === 'idle') { if (extrudeFaceIntoProfiles(event)) event.stopImmediatePropagation(); return; }
    if (sketchUI?.active) return;
    if (event.button !== 0 || event.pointerType === 'touch' && !event.isPrimary) return;
    if (assetUI?.picking) { assetUI.pointerDown(event); return; }
    if (insertUI?.active) { if (insertUI.pickAt(event)) render(editor.state); return; }
    // An armed appearance or material takes the click (idle selection is paused while one is armed).
    if (appearanceUI?.armed && appearanceUI.pickAt(event)) { render(editor.state); return; }
    if (materialUI?.armed && materialUI.pickAt(event)) { render(editor.state); return; }
    if (alignUI?.active) { if (current().state.phase === 'idle' && alignUI.pickAt(event)) render(editor.state); return; }
    if (assembleUI?.active) { if (current().state.phase === 'idle' && assembleUI.pickAt(event)) render(editor.state); return; }
    if(solidAnalysisUI?.active){solidAnalysisUI.pointerDown(event);return;}
    if (inspectUI?.active) { inspectUI.pointerDown(event); return; }
    const { phase } = current().state;
    if (planeSession) {
      const candidate = planeCandidate(event, editor.state);
      // The pick focuses the value field (syncPlane), but this press then focuses the canvas: hand the field its focus back, so the
      // number is ready to type after a canvas pick too.
      if (candidate && applyPlanePick(candidate.kind, candidate.ref, candidate.name ?? null) && planeToolState.state.valueSpec) {
        setTimeout(() => { if (planeSession && (document.activeElement === container || document.activeElement === document.body)) { planeValue.focus(); planeValue.select(); } }, 0);
      }
    } else if (phase === 'plane') {
      const support = supportFromPick(viewport.pickSupport(event.clientX, event.clientY));
      if (support) choosePlane(support);
    } else if (phase === 'corner') {
      showAnchorCentresAt(event);
      const point = anchorPoint(event)?.point;
      if (point && current().click(point) === 'corner') { pressed = { x: event.clientX, y: event.clientY }; render(editor.state); focusSizing(); }
    } else if (phase === 'size') {
      pressed = null;
      finishSizing(event);
    } else if (threadUI?.active) {
      if (phase === 'idle') { threadUI.pickAt(event); render(editor.state); }
    } else if (patternUI?.active) {
      // Inside Pattern, route clicks to the active pick field.
      if (phase === 'idle') { if (patternUI.pickAt(event)) render(editor.state); }
    } else if (combineSession) {
      // Inside Combine a click on a body goes to the active field; empty space changes nothing.
      if (phase === 'idle') combinePick(viewport.pickBody(event.clientX, event.clientY));
    } else if (formUI?.active) {
      // Inside Revolve / Sweep / Loft a click goes to the armed selection field; empty space changes nothing.
      if (phase === 'idle' && formUI.pickAt(event)) render(editor.state);
    } else if (roundSession) {
      // Inside Fillet / Chamfer a click adds or removes an edge (or every edge of a face) of the active edge set. It also lets go
      // of the handle's typed field, so the Fillet's keys (D, C, A, T) are its own again.
      letGoGizmoField();
      if (phase === 'idle') roundPickAt(event);
    } else if (modifyUI?.active) {
      // Inside Offset Face, Draft, Scale, Split Face, Delete or Remove a click goes to the active field.
      if (phase === 'idle') modifyUI.pickAt(event);
    } else if (createUI?.active) {
      // Pipe / Hole / Mirror: the same.
      if (phase === 'idle' && createUI.pickAt(event)) render(editor.state);
    } else if (splitUI?.active) {
      // Inside Split Body a click goes to the active field (the body to split, or the splitting tool); empty space changes nothing.
      if (phase === 'idle') splitUI.pickAt(event);
    } else if (shellSession) {
      // Inside Shell a click picks an exact face (or the body, in Body mode) on the frozen model; empty space changes nothing.
      if (phase === 'idle') shellPickAt(event);
    } else if (extrudeEmpty) {
      // The empty Extrude: a click on a flat face continues as a face Extrude of it (a closed profile takes its own click).
      if (phase === 'idle') extrudeEmptyFace(event);
    } else if (extrudeSession) {
      // Inside a face Extrude a click adds or removes a flat face (To Object / From Object picks are handled above).
      if (phase === 'idle') extrudePickFace(event);
    } else if (faceSession) {
      // Inside a face edit, Ctrl/Shift-click adds or removes a face (of any body); a plain click changes nothing.
      if (phase === 'idle' && (event.ctrlKey || event.metaKey || event.shiftKey)) facePickFace(event);
    } else if (moveSession) {
      // Inside the Move command a click goes to the armed reference (axis, origin or target point), snaps the pivot in Set Pivot,
      // or adds or removes a body, component or sketch (Ctrl/Shift is not needed).
      if (phase === 'idle') moveCanvasClick(event);
    }
    // Idle selection (click, box) is handled by select-ui.js from the same press.
  });
  canvas.addEventListener('pointerup', (event) => {
    if(solidAnalysisUI?.active){solidAnalysisUI.pointerUp(event);return;}
    if (inspectUI?.active) { inspectUI.pointerUp(event); return; }
    // Press-drag-release sizes the footprint too, not only click-click.
    const start = pressed;
    pressed = null;
    if (start && current().state.phase === 'size' && Math.hypot(event.clientX - start.x, event.clientY - start.y) > 6) finishSizing(event);
  });
}

installPrimitiveHandles();
window.addEventListener('blur', () => { endDrag(); modifyUI?.cancelDrag(); gizmo?.cancelDrag(); faceGizmo?.cancelDrag(); roundGizmo?.cancelDrag(); shellGizmo?.cancelDrag(); planeGizmo?.cancelDrag(); });

// ---- History and keyboard -----------------------------------------------------
undoButton.addEventListener('click', () => { if (!drawingUI?.editing) void editor.undo(); });
redoButton.addEventListener('click', () => { if (!drawingUI?.editing) void editor.redo(); });
// While a sketch is being drawn, Fit frames the model along the current view (as Fusion's Fit does), so the sketch's square,
// orthographic plan view stays; elsewhere it returns to the Home direction.
fitButton.addEventListener('click', () => viewport?.fit(!['draw', 'spat'].includes(container.dataset.sketchPhase)));
installKeyboard({
  createMenu, selectMenuButton, selectMenu, assembleMenu, propertiesPanel, modifyMenu, inspectMenu, insertMenu, constructMenu, current, closeMenu, startAnalysis, commandOpen, ribbonToggle, keymap, radialMenu, commandPalette, radialGestureAllowed, VIEW_KEYS, viewFaceButtons, setSelectMode, reachedByKeyboard, deleteTargetsViewport, deleteSelection, hideSelectedBodies, enterEdit, focusAfterEnd, confirmAndRefocus, cancelAll, confirm, setDisplayStyle,
});
window.addEventListener('pagehide', (event) => {
  if (!event.persisted) { kernel.dispose(); viewport?.dispose(); }
});
