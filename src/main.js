import { exactFaceReference } from './face-reference.js';
import { storedFaceName } from './face-names.js';
import { createThreadUI } from './thread-ui.js';
import './style.css';
import { createSketchUI } from './sketch-ui.js';
import './sketch-text-font-loader.js';
import { createViewCube } from './view-cube.js';
import { createViewport } from './viewport.js';
import { createEditor } from './editor.js';
import { expressionRecorder, fieldExpression, fieldNumber, fieldText, installExpressionFields, refreshExpressionFields, updateParameterContext } from './expression-field.js';
import { CRASHED, createKernelClient } from './kernel-client.js';
import { restartEngines, stepReuseEnabled } from './step-reuse-setting.js';
import { createPrimitiveTool } from './primitive-tool.js';
import { DEFAULT_HEIGHT, formatMm, rectBetween, rectCorners, snapPoint } from './box-params.js';
import { SNAP_PIXELS, handlePerPixel, handleSnapStep, snapDrag, snapFrom, snapStep } from './drag-snap.js';
import { FACE_NAMES, canonicalPlane, frameOf, liftPlane, planePoint, samePlane } from './frames.js';
import { describeFeature, featureEqual, isFaceEdit, isMove, isPlane, isRound, nextFeatureId, resolveFeatures, validateFeature } from './document.js';
import { REDRAW_MS, nextDetailChange, progressDetail } from './evaluation-progress.js';
import { anchorWorld, liftOf, positionAt, shiftFeature, supportOf, withPosition } from './position.js';
import { createTimelineUI } from './timeline-ui.js';
import { displayName, featuresBefore, geometryFeatures, movedLater as movedLaterIn, previewDocument, timelinePositionOf, touchedLater } from './timeline-view.js';
import { createGizmo } from './move-gizmo.js';
import { createCenterMarker } from './center-marker.js';
import { createCentreMarkers } from './centre-markers.js';
import { CENTER_SNAP_PX, footprintCentre, isAtCenter, supportCenter } from './face-center.js';
import { CENTRE_EDGE_RADIUS, anchorSnap, centreOnPlane, centresOfFace, circleEdges, concentricCentres, nextShownCentres, offeredCentres, snapDraggedToTargets, uniqueCentres } from './centre-snap.js';
import { createFaceGizmo } from './face-gizmo.js';
import { handleAxes } from './face-gizmo-layout.js';
import { MAX_TILT, faceEditFaces, isIdentityFaceEdit, sameNormal } from './face-edit.js';
import { faceGroupLines } from './modify-session.js';
import { distanceFor, extrudeBodies, extrudeFaceList, isExtrude, mixedFromProfiles, profilePartOf, sameExtrudeFace, withExtrudeProfiles } from './extrude.js';
import { analyzeSketchCached, pickProfiles } from './sketch-profiles.js';
import { TARGET_OPERATIONS, targetsText, toggleTarget, withTargets } from './extrude-targets.js';
import { distanceForDirection, extrusionArrows, heightOnPlane, withOptions } from './extrude-options.js';
import { createExtrudeOptions } from './extrude-panel.js';
import { createProfileExtrudeGizmo, taperFromDrag } from './profile-extrude-gizmo.js';
import { extrudePickOf, profileSketchesBefore } from './extrude-pick.js';
import { commitOnce, recordInference, settleInference } from './extrude-infer.js';
import { profileBehindFace } from './profile-face-depth.js';
import { dragPivot, gizmoCenter, identityMove, isIdentityMove, isMoveValid, moveEqual, rotateAbout, translateBy } from './move-math.js';
import { draggedMesh } from './move-drag-view.js';
import { PRIMITIVES, PRIMITIVE_TYPES, normalizePrimitive, primitiveHasHeight } from './primitives.js';
import { coilSpan, coilStores } from './coil.js';
import { LABEL_HEIGHT, LABEL_WIDTH, leaderEnd, placeLabel } from './overlay-layout.js';
import { placeSketchHandle } from './sketch-handles.js';
import { faceKey, resolveSelection } from './face-selection.js';
import { boxSelect, candidateStack, chooseCandidate, cycleNext, defaultSelectOptions, describeSelection, emptySelection, kindsInSelection, mergeSelection, pickId, selectionSize, vertexRecords, selectableEdges } from './selection.js';
import { tangentChain } from './edge-chain.js';
import { faceChainKeys } from './face-chain.js';
import { facesOfBodies, gatherBoxItems, gatherCandidates } from './select-pick.js';
import { createSelectUI } from './select-ui.js';
import { MIN_ROUND_SIZE, chamferTypeOf, edgeKey, edgeMatches, radiusTypeOf, roundEqual, roundLabel } from './round.js';
import { refreshEdgeRefs } from './topology-names.js';
import { createExactPacer, createProxyMemo, featureProvider, instantPreview } from './instant-preview.js';
import { roundInstantProvider } from './round-proxy.js';
import { buildFaceProxy, editedFaces } from './face-proxy.js';
import { buildFaceExtrudeProxy, buildMixedExtrudeProxy, buildPrimitiveProxy, buildProfileExtrudeProxy } from './extrude-proxy.js';
import { buildShellProxy } from './shell-proxy.js';
import { buildHoleProxy } from './hole-preview.js';
import { createEdgeLayer } from './edge-layer.js';
import { createRoundGizmo } from './round-gizmo.js';
import { roundKindSwitch } from './round-drag.js';
import { nearestOnEdge, roundHandleSpecs, roundShowsPair } from './round-handle.js';
import { AUTO_FILLET_PREFERENCE, autoFilletEdges, roundSessionKey, selectionKey, splitTypedSign } from './round-auto.js';
import { heldSize, limitFor, limitSettled, limitVerified, nextLimitProbe, recordLimit, refusesLarger } from './round-limit.js';
import { changedRoundTexts, roundStartSize, roundTexts, roundTouched, smallerRoundStart, startedRoundTexts } from './round-start.js';
import { circleReference, cylinderReference, edgeReference, planeAnchor, planeHandle, referenceGeometry, referenceLabel, vertexReference } from './construction.js';
import { createConstructionTool, methodResult, methodValueSpec } from './construction-tool.js';
import { isConstruction } from './construction.js';
import { isAxisOrPoint } from './construction-axes.js';
import { constructCandidate, constructionMarks } from './construct-scene.js';
import { pickMark, publishMarks, publishedMarks } from './construction-picks.js';
import { kindEnabled, applySelectMode, selectModeActive, selectModeForKey, toggleSelectMode } from './selection.js';
import { isDisplayFeature } from './display-features.js';
import { createInsertUI } from './insert-ui.js';
import './insert.css';
import './sketch-text.css';
import { combineEqual, defaultSelection, isCombine, pickBody } from './combine.js';
import { isPattern } from './pattern.js';
import { createPatternUI } from './pattern-ui.js';
import { createPatternSpeedupUI } from './pattern-speedup-ui.js';
import { createSolidAnalysisUI } from './solid-analysis-ui.js';
import { createInspectUI } from './inspect-ui.js';
import { analysisFolderModel, analysisMenuCommands, commandForShiftShortcut, commandForShortcut, createAnalysisStore, isViewCommand } from './analysis.js';
import { applyComponentAction, assemblyOf, bodyColorMap, componentRows, featureOwners, hiddenBodySet, meshGroupColors, ownerOf as componentOfBody } from './component-model.js';
import { isBodyHidden } from './components.js';
import { filterMeshBodies } from './display-mesh.js';
import { bodyPickable, hiddenPickBodies, keyBody, pickableSelection } from './hidden-pick.js';
import { BODIES_MIME, createComponentUI, treeIndent } from './component-ui.js';
import { isAssetFeature } from './asset-features.js';
import { createAssetUI } from './asset-ui.js';
import { createLibraryUI } from './library-ui.js';
import { installRibbon } from './ribbon.js';
import { installRibbonToggle, isRibbonToggleKey } from './ribbon-toggle.js';
import { createCommandPalette, isPaletteKey, isPaletteSpace, trackKeyboardFocus } from './command-palette.js';
import { collectCommands } from './command-palette.js';
import { comboOf, createKeymap } from './keymap.js';
import { isXrayKey, readDisplayStyle, toggleXray, writeDisplayStyle } from './display-style.js';
import { VIEW_FACES } from './view-orientation.js';
import { createPins, createRadialMenu, isRadialKey } from './radial-menu.js';
import { cannotApplyText, commandIdOf, commandName, createRepeat, sessionCommandId, startBlockReason, switchPlan } from './command-flow.js';
import './shell.css';
import './split.css';
import { createSplitUI } from './split-ui.js';
import './modify.css';
import { createModifyUI } from './modify-ui.js';
import { isFaceOp } from './face-ops.js';
import { isSplit } from './split.js';
import { MIN_SHELL_THICKNESS, describeShell, isShell, shellEqual, shellFaceReference, validateShell } from './shell.js';
import { createShellGizmo } from './shell-gizmo.js';
import { exactFacesOf, faceId, handleAnchor, isShellBody, newShellSession, pickBody as pickShellBody, pickFace as pickShellFace, resolveFaces, samePicture, sessionFromFeature, shellHandles, shellOfSession, withDirection } from './shell-session.js';
import { createProjectUI } from './project-ui.js';
import { createRecoveryUI } from './recovery-ui.js';
import { updatedText } from './reload.js';
import { closeTarget, createDocumentList } from './documents.js';
import { createStoreClient } from './store-client.js';
import { createStoreUI } from './store-ui.js';
import { createStorePanel } from './store-panel.js';
import { createPartsUI } from './parts-ui.js';
import './parts.css';
import './store.css';
import './form.css';
import { createFormUI } from './form-ui.js';
import { isForm } from './form-features.js';
import './create.css';
import { createCreateUI } from './create-ui.js';
import { isCreateFeature } from './document.js';
import './move.css';
import './drawing.css';
import { createDrawingUI } from './drawing-ui.js';
import { saveFile } from './file-io.js';
import { drawingContext } from './drawing-context.js';
import './parameters.css';
import { createParametersUI } from './parameters-ui.js';
import { TAB_HANDLES, componentKey, handleComponents, hasObjects, missingReference, moveFeature, movePrompt, moveTexts, newMoveSession, selectionText as moveSelectionText, sessionFromFeature as moveSessionFromFeature, turnedPose, turnedTexts, usesFreeTransform } from './move-session.js';
import { createGizmoField, formatFieldValue, parseFieldText } from './gizmo-field.js';
import { focusSoon, ringOrder, takesTyping } from './typed-focus.js';
import { isWorldAxes, pivotSnap, refGeometry, refLabel, rotateAboutVector, WORLD_AXES } from './move-refs.js';
import { pickPivotEntity, pickReference, snapshotName } from './move-pick.js';
import { createMoveMarkers, markersOf } from './move-markers.js';
import { createAlignUI } from './align-ui.js';
import { createAssembleUI } from './assemble-ui.js';
import { createAssembleBrowser } from './assemble-browser.js';
import { isAssemblyFeature } from './joint-math.js';
import { createAppearanceUI } from './appearance-ui.js';
import { createMaterialUI } from './material-ui.js';
import { appearanceOf, exportColor, findAppearance, resolveAppearances } from './appearance.js';
import { bodyDensity, bodyMaterial, findMaterial, formatMass, massGrams, materialAppearanceOfBody, materialAppearanceOfComponent, materialsOf } from './materials.js';
import { copyBodyId } from './move-refs.js';
import { createWithBodies } from './component-model.js';
import { curveOf } from './sketch-model.js';
import { curveSamples } from './sketch-geometry.js';
import { tally } from './frame-counters.js';
import { axialFacesJson, bodyBounds, bodyBoundsJson, bodyVolumesJson, modelFocus } from './mesh-bounds.js';
import { plainFailure } from './kernel-failure.js';
import { createBarLayout } from './bar-layout.js';
import { createCanvasNotice, failedSteps, fieldOf, routeMessages, showPanelMessage } from './messages.js';
import { createFileFailures } from './file-failures.js';
import { VIEW_PREFERENCES_KEY, committedTexts, createRemembered } from './remembered.js';
import { createBrowserPanel } from './browser-panel-ui.js';
import './panels.css';

const $ = (selector) => document.querySelector(selector);
const status = $('#status');
const roundError = $('#round-error');
// Not named *-note or *-error: the command-flow notice takes the first such line of the open panel.
const roundRemark = $('#round-remark');
const planeError = $('#plane-error');

// ---- Remembered values (remembered.js) --------------------------------------------
// The last committed value of a command's field is its default the next time the command opens (per browser profile, not per
// project); view choices survive a reload. With nothing stored the built-in defaults apply. Fillet and Chamfer are the exception:
// a new round starts small for its own edges (round-start.js), never at an earlier round's size.
const lastValues = createRemembered();
const viewPreferences = createRemembered({ key: VIEW_PREFERENCES_KEY });
// A remembered field text, kept only while it still reads as a usable value here: an expression may name a parameter this
// document lacks. `test` checks the number (a thickness must be positive, a distance not zero).
function rememberedText(name, fallback, { unit = 'mm', test = Number.isFinite } = {}) {
  return lastValues.get(name, fallback, (text) => typeof text === 'string' && test(fieldNumber(text, unit)));
}
const positive = (value) => Number.isFinite(value) && value > 0;
const nonZero = (value) => Number.isFinite(value) && value !== 0;
// What a committed feature leaves for next time (editor.apply is wrapped below, so every command's OK counts, including an edit
// of an existing step and the OK a command switch makes).
function rememberCommitted(feature) {
  if (!feature || typeof feature !== 'object') return;
  const keep = (pairs) => { for (const [name, text] of Object.entries(committedTexts(feature, pairs, formatMm))) lastValues.set(name, text); };
  switch (feature.type) {
    case 'shell':
      keep([['shell.inside', 'insideThickness'], ['shell.outside', 'outsideThickness']].filter(([, path]) => feature[path] > 0));
      if (['inside', 'outside', 'both'].includes(feature.direction)) lastValues.set('shell.direction', feature.direction);
      break;
    case 'extrude': case 'profile-extrude':
      if (!feature.extent || feature.extent.type === 'distance') keep([['extrude.distance', 'distance']]);
      break;
    case 'box': case 'cylinder': keep([[`${feature.type}.height`, 'height']]); break;
    case 'hole': keep([['hole.diameter', 'diameter'], ['hole.depth', 'depth']]); break;
    case 'offset-face': keep([['offset-face.distance', 'distance']]); break;
    case 'draft': keep([['draft.angle', 'angle']]); break;
    case 'scale': if (feature.kind === 'uniform') keep([['scale.factor', 'factor']]); break;
    case 'plane': case 'axis': case 'point': {
      const spec = methodValueSpec(feature.method, feature.along ?? null);
      if (spec) keep([[planeValueName(feature.method, feature.along ?? null), spec.key]]);
      break;
    }
    default: break;
  }
}
const planeValueName = (method, option = null) => `construction.${method}${option ? `.${option}` : ''}`;
const fitButton = $('#fit');
// Box and Cylinder have ribbon buttons; Sphere, Torus and Coil are in the Create menu only (null buttons).
const createButtons = Object.fromEntries(['box', 'cylinder', 'sphere', 'torus', 'coil'].map((type) => [type, $(`#create-${type}`)]));
const createMenuItems = Object.fromEntries(['box', 'cylinder', 'sphere', 'torus', 'coil'].map((type) => [type, $(`#create-menu-${type}`)]));
const primitiveOptions = $('#primitive-options');
const createMenuButton = $('#create-menu-button');
const createMenu = $('#create-menu');
const undoButton = $('#undo');
const redoButton = $('#redo');
const container = $('#viewport');
// The selection and visibility commands the palette lists (enabled by render, which first runs before the rest of this module has).
const quickCommands = { all: $('#select-all-bodies'), invert: $('#select-invert'), none: $('#select-none'), hide: $('#hide-selected'), isolate: $('#isolate-selected'), showAll: $('#show-all-bodies') };
// The selection-mode strip (read by render, which first runs before the rest of this module has).
const selectModeButtons = [...document.querySelectorAll('#select-modes [data-select-mode]')];
const overlay = $('#dimensions');
const SLOTS = ['length', 'width', 'height'];
const labels = Object.fromEntries(SLOTS.map((slot) => [slot, $(`.dim-label[data-axis="${slot}"]`)]));
const labelInputs = Object.fromEntries(SLOTS.map((slot) => [slot, labels[slot].querySelector('input')]));
const heightHandle = $('.handle-height');
const cornerHandles = [...overlay.querySelectorAll('.handle-corner')];
const leaders = [...overlay.querySelectorAll('.leader')];
const panel = $('#box-panel');
const panelTitle = $('#panel-title');
const panelRows = Object.fromEntries(SLOTS.map((slot) => [slot, panel.querySelector(`.panel-row[data-slot="${slot}"]`)]));
const panelInputs = { length: $('#panel-length'), width: $('#panel-width'), height: $('#panel-height') };
const POSITION = ['x', 'y', 'z']; // world coordinates of the feature's anchor (box first corner, cylinder centre)
const positionInputs = { x: $('#panel-x'), y: $('#panel-y'), z: $('#panel-z') };
const positionRows = [...panel.querySelectorAll('.panel-row[data-kind="position"]')];
const operationSelect = $('#panel-operation');
const placementChip = $('#placement-chip');
const placementClear = $('#placement-clear');
const okButton = $('#box-ok');
const cancelButton = $('#box-cancel');
const bodiesRow = $('#browser-bodies');
const bodiesEye = $('#bodies-visibility');
const viewControls = $('#view-controls');
const prompt = $('#prompt');
const selectButton = $('#select-tool');
const selectMenuButton = $('#select-menu-button');
const selectMenu = $('#select-bar');
const moveButton = $('#tool-move');
const movePanel = $('#move-panel');
const MOVE_KEYS = ['tx', 'ty', 'tz', 'rx', 'ry', 'rz'];
const moveInputs = Object.fromEntries(MOVE_KEYS.map((key) => [key, $(`#move-${key}`)]));
const moveOk = $('#move-ok');
const moveCancel = $('#move-cancel');
const moveSelection = $('#move-selection');
const moveFaceGroups = $('#move-face-groups');
const moveSelectionClear = $('#move-selection-clear');
const movePivot = $('#move-pivot');
const moveTypeButtons = [...movePanel.querySelectorAll('.move-types button[data-type]')];
const gizmoHost = $('#gizmo');
const faceGizmoHost = $('#face-gizmo');
const moveObject = $('#move-object');
const moveAxisButton = $('#move-axis');
const moveAxisClear = $('#move-axis-clear');
const moveOriginAxisButtons = [...movePanel.querySelectorAll('[data-origin-axis]')];
const moveAngle = $('#move-angle');
const moveFromButton = $('#move-from');
const moveFromClear = $('#move-from-clear');
const moveToButton = $('#move-to');
const moveToClear = $('#move-to-clear');
const movePositionMode = $('#move-position-mode');
const movePositionInputs = { px: $('#move-px'), py: $('#move-py'), pz: $('#move-pz') };
const movePivotReset = $('#move-pivot-reset');
const moveCopy = $('#move-copy');
const moveNote = $('#move-note');
let moveMarkers;
let alignUI;
// Assemble (assemble-ui.js): New Component, Joint, As-built Joint, Joint Origin, Rigid Group, Drive Joints, Joint Limits, Motion Link.
let assembleUI;
let assembleBrowser;
let appearanceUI;
let materialUI;
// Modify > Change Parameters (parameters-ui.js): a docked, non-modal dialog; it changes the document only through editor.changeParameters.
let parametersUI;
const modifyAlignItem = $('#modify-menu-align');
const assembleMenuButton = $('#assemble-menu-button');
const assembleMenu = $('#assemble-menu');
const assembleItems = [...assembleMenu.querySelectorAll('[data-assemble]')];
const assembleTools = { component: $('#tool-new-component'), joint: $('#tool-joint'), 'as-built': $('#tool-as-built-joint') };
const modifyAppearanceItem = $('#modify-menu-appearance');
const modifyMaterialItem = $('#modify-menu-material');
const modifyManageMaterialsItem = $('#modify-menu-manage-materials');
const modifyParametersItem = $('#modify-menu-parameters');
const bodyContext = $('#body-context');
const propertiesPanel = $('#properties-panel');
let propertiesBody = null;
const FACE_KEYS = ['distance', 'tilt0', 'tilt1'];
const faceInputs = { distance: $('#face-distance'), tilt0: $('#face-tilt-0'), tilt1: $('#face-tilt-1') };
const extrudeButton = $('#tool-extrude');
const extrudeMenuItem = $('#create-menu-extrude');
const extrudePanel = $('#extrude-panel');
const extrudeProfile = $('#extrude-profile');
const extrudeDistance = $('#extrude-distance');
const extrudeOperation = $('#extrude-operation');
const extrudeOk = $('#extrude-ok');
const extrudeCancel = $('#extrude-cancel');
const extrudeError = $('#extrude-error');
const extrudeProfileClear = $('#extrude-profile-clear');
const extrudePrompt = $('#extrude-prompt');
const extrudeObjectsRow = $('#extrude-objects-row');
const extrudeObjects = $('#extrude-objects');
// Fusion's Extrude options (Start, Direction, Extent, Taper, Side 2, Thin) in the one Extrude panel, which the face Extrude (here)
// and the sketch-profile Extrude (sketch-ui.js) share: a change goes to whichever of them is open.
const extrudeOptions = createExtrudeOptions({ prefix: 'extrude', panel: extrudePanel, distanceRow: extrudeDistance.closest('.panel-row'), format: formatMm,
  change: (name) => { if (sketchUI?.extrudeOptions) sketchUI.extrudeOptionChanged(name); else faceExtrudeOptionChanged(name); },
  pickingChanged: () => { if (sketchUI?.extrudeOptions) sketchUI.extrudePickingChanged(); else render(editor.state); } });
// The side-2 arrow (Two Sides / Symmetric); side 1 keeps the face gizmo's push arrow.
let extrudeGizmo2 = null;
let extrudeGizmo2State = null;
const DEFAULT_EXTRUDE = 10;
const UNIT = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
const roundButton = $('#tool-round');
const roundPanel = $('#round-panel');
const roundTitle = $('#round-title');
const roundEdgesText = $('#round-edges');
const roundSizeLabel = $('#round-size-label');
const roundSize = $('#round-size');
const roundSizeLabel2 = $('#round-size2-label');
const roundSize2 = $('#round-size2');
const roundOk = $('#round-ok');
const roundCancel = $('#round-cancel');
const roundKindButtons = [...roundPanel.querySelectorAll('[data-round-kind]')];
const roundSize2Row = $('#round-size2-row');
const roundEnd = $('#round-end');
const roundEndRow = $('#round-end-row');
const roundAngle = $('#round-angle');
const roundAngleRow = $('#round-angle-row');
const roundRadiusType = $('#round-radius-type');
const roundRadiusRow = $('#round-radius-row');
const roundChamferType = $('#round-chamfer-type');
const roundChamferRow = $('#round-chamfer-row');
const roundCornerRow = $('#round-corner-row');
const roundChain = $('#round-chain');
const roundSetsHost = $('#round-sets');
const roundAddSet = $('#round-add-set');
const patternButton = $('#tool-pattern');
const patternMenuItems = { rect: $('#modify-menu-pattern-rect'), circ: $('#modify-menu-pattern-circ'), path: $('#modify-menu-pattern-path') };
const combineButton = $('#tool-combine');
const combineMenuItem = $('#modify-menu-combine');
const modifyMenuButton = $('#modify-menu-button');
const modifyMenu = $('#modify-menu');
const measureButton = $('#tool-measure');
const inspectMenuButton = $('#inspect-menu-button');
const inspectMenu = $('#inspect-menu');
const insertMenuButton = $('#insert-menu-button');
const insertMenu = $('#insert-menu');
// Insert ▸ Canvas, SVG, DXF and Decal (insert-ui.js); the ribbon's Insert Canvas button.
const insertMenuItems = [...document.querySelectorAll('#insert-menu [data-insert]')];
const canvasButton = $('#tool-canvas');
const idleForInsert = (state) => kernelState === 'ready' && !viewportError && !state.pending && (!state.draft || (sketchUI?.active && Boolean(sketchUI.drawingPlane))) && !insertUI?.active
  && !runningCommands(['sketch']).length;
const partItems = { part: $('#insert-menu-part'), linked: $('#insert-menu-linked'), save: $('#insert-menu-save-part'), rule: $('#insert-menu-parts-rule') };
const insertItems = { library: $('#insert-menu-library'), stl: $('#insert-menu-stl'), step: $('#insert-menu-step'), faces: $('#insert-menu-faces'), convert: $('#insert-menu-convert'), bolt: $('#insert-menu-bolt'), nut: $('#insert-menu-nut'), washer: $('#insert-menu-washer') };
// Analysis: the Inspect menu lists exactly the commands in the analysis registry (src/analysis.js), and the Browser's
// Analysis folder shows the retained items of the analysis store (none yet: Measure results are transient).
const analysisStore = createAnalysisStore();
const analysisFolder = $('#browser-analysis');
let analysisSignature = '';
// Browser folders that open and close with their caret (Analysis, Joints, Canvases, Decals, Construction): a folded folder hides
// the depth-2 rows that follow it, up to the next folder-level row. Folded rows carry the `folded` class (display: none), apart
// from `hidden`, which the code that draws each folder's rows uses. Rows are redrawn by several modules, so a change to the tree's
// rows applies the folds again.
const foldedFolders = new Set();
function applyFolds() {
  for (const twist of document.querySelectorAll('#browser .tree-twist[data-fold]')) {
    const folded = foldedFolders.has(twist.dataset.fold);
    if (twist.getAttribute('aria-expanded') !== String(!folded)) twist.setAttribute('aria-expanded', String(!folded));
    let row = twist.closest('li').nextElementSibling;
    while (row && row.classList.contains('depth-2')) {
      if (row.classList.contains('folded') !== folded) row.classList.toggle('folded', folded);
      row = row.nextElementSibling;
    }
  }
}
for (const twist of document.querySelectorAll('#browser .tree-twist[data-fold]')) {
  twist.addEventListener('click', () => {
    if (foldedFolders.has(twist.dataset.fold)) foldedFolders.delete(twist.dataset.fold); else foldedFolders.add(twist.dataset.fold);
    applyFolds();
  });
}
new MutationObserver(applyFolds).observe(document.querySelector('#browser .tree'), { childList: true });
const analysisContext=document.createElement('div');
analysisContext.id='analysis-context';analysisContext.hidden=true;analysisContext.setAttribute('role','menu');document.body.append(analysisContext);
document.addEventListener('pointerdown',event=>{if(!analysisContext.contains(event.target))analysisContext.hidden=true;});
analysisContext.addEventListener('keydown',event=>{
  const items=[...analysisContext.querySelectorAll('button')],at=items.indexOf(document.activeElement);
  if(event.key==='Escape'){analysisContext.hidden=true;inspectMenuButton.focus();}
  else if(['ArrowDown','ArrowUp','Home','End'].includes(event.key)){
    const index=event.key==='Home'?0:event.key==='End'?items.length-1:(at+(event.key==='ArrowDown'?1:-1)+items.length)%items.length;
    items[index]?.focus();
  }else return;
  event.preventDefault();event.stopPropagation();
});
function showAnalysisContext(event,item){
  event.preventDefault();analysisContext.replaceChildren();
  for(const [label,action] of [['Edit',()=>{if(canStartCommand())solidAnalysisUI.edit(item.id);}], [item.visible?'Hide':'Show',()=>analysisStore.toggle(item.id)],['Delete',()=>analysisStore.remove(item.id)]]){
    const button=document.createElement('button');button.type='button';button.setAttribute('role','menuitem');button.textContent=label;
    button.disabled=label==='Edit'&&!canStartCommand();
    button.onclick=()=>{analysisContext.hidden=true;action();};analysisContext.append(button);
  }
  analysisContext.style.left=Math.min(event.clientX,window.innerWidth-150)+'px';
  analysisContext.style.top=Math.min(event.clientY,window.innerHeight-120)+'px';
  analysisContext.hidden=false;analysisContext.querySelector('button:not(:disabled)')?.focus();
}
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
// Validate is contextual rather than a catalog command: it exists for the selected imported BRep body.
const validateItem = document.createElement('button');
validateItem.id = 'inspect-menu-validate'; validateItem.type = 'button'; validateItem.setAttribute('role', 'menuitem'); validateItem.disabled = true;
validateItem.innerHTML = '<svg aria-hidden="true"><use href="#i-measure" /></svg>Validate Imported Body…';
inspectMenu.append(document.createElement('hr'), validateItem);
validateItem.addEventListener('click', () => { const invoker = inspectMenu.contains(document.activeElement) ? inspectMenuButton : document.activeElement; closeMenu(); assetUI?.startValidate(invoker); });
const inspectMenuMeasure = $('#inspect-menu-measure');
const modifyRoundItem = $('#modify-menu-round');
const modifyMoveItem = $('#modify-menu-move');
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
const splitCancelButton = $('#split-cancel');
const pressPullButton = $('#tool-press-pull');
const chamferButton = $('#tool-chamfer');
const modifyPressPullItem = $('#modify-menu-press-pull');
const modifyChamferItem = $('#modify-menu-chamfer');
const modifyCommandItems = [...document.querySelectorAll('#modify-menu [data-modify]')];
const modifyCancelButton = $('#modify-cancel');
const modifyGizmoHost = $('#modify-gizmo');
const splitButton = $('#tool-split');
const formButtons = { revolve: $('#tool-revolve'), sweep: $('#tool-sweep'), loft: $('#tool-loft') };
const formMenuItems = { revolve: $('#create-menu-revolve'), sweep: $('#create-menu-sweep'), loft: $('#create-menu-loft') };
const modifySplitItem = $('#modify-menu-split');
const shellButton = $('#tool-shell');
const modifyShellItem = $('#modify-menu-shell');
const shellPanel = $('#shell-panel');
const shellFacesButton = $('#shell-faces');
const shellFacesClear = $('#shell-faces-clear');
const shellBodyButton = $('#shell-body');
const shellBodyClear = $('#shell-body-clear');
const shellDirectionButtons = [...shellPanel.querySelectorAll('[data-shell-direction]')];
const shellKindButtons = [...shellPanel.querySelectorAll('[data-shell-kind]')];
const shellInsideRow = $('#shell-inside-row');
const shellOutsideRow = $('#shell-outside-row');
const shellInside = $('#shell-inside');
const shellOutside = $('#shell-outside');
const shellTangent = $('#shell-tangent');
const shellNote = $('#shell-note');
const shellOk = $('#shell-ok');
const shellCancel = $('#shell-cancel');
const shellGizmoHost = $('#shell-gizmo');
const edgeLayerHost = $('#edge-layer');
const roundGizmoHost = $('#round-gizmo');
const planeButton = $('#tool-plane');
const constructMenuButton = $('#construct-menu-button');
const constructMenu = $('#construct-menu');
const constructItems = [...constructMenu.querySelectorAll('[data-method]')];
const planePanel = $('#plane-panel');
const planeTitle = $('#plane-title');
const planeMethod = $('#plane-method');
const planeSlotRows = [...planePanel.querySelectorAll('.slot-row')];
const planeSlots = [0, 1, 2].map((index) => ({ label: $(`#plane-slot-label-${index}`), button: $(`#plane-slot-${index}`), clear: $(`#plane-slot-clear-${index}`) }));
const planeValueRow = $('#plane-value-row');
const planeValueLabel = $('#plane-value-label');
const planeValue = $('#plane-value');
const planeOptionRow = $('#plane-option-row');
const planeOption = $('#plane-option');
const planeValueUnit = $('#plane-value-unit');
const planeOk = $('#plane-ok');
const planeCancel = $('#plane-cancel');
const planeGizmoHost = $('#plane-gizmo');
const planeLabelHost = $('#plane-labels');
const constructionRow = $('#browser-construction');

// One tool per primitive; only the active one ever leaves `idle`.
const tools = Object.fromEntries(PRIMITIVE_TYPES.map((type) => [type, createPrimitiveTool(type)]));
let activeType = 'box';
const current = () => tools[activeType];
let sketchUI;
// Which commands currently own the canvas. Every "can this command start?" check asks this one list, so a new command is
// added here once; `skip` names commands a particular start check has always allowed to coexist.
function runningCommands(skip = []) {
  const running = {
    sketch: sketchUI?.active, tool: current().state.phase !== 'idle', move: moveSession, face: faceSession, extrude: extrudeSession || extrudeEmpty, round: roundSession,
    insert: insertUI?.active, thread: threadUI?.active, combine: combineSession, shell: shellSession, split: splitUI?.active, modify: modifyUI?.active, form: formUI?.active, create: createUI?.active, plane: planeSession, pattern: patternUI?.active, measure: inspectUI?.active, analysis: solidAnalysisUI?.active, asset: assetUI?.active, library: libraryUI?.active,
    align: alignUI?.active, appearance: appearanceUI?.active, material: materialUI?.active, assemble: assembleUI?.active, jointDrag: assembleUI?.dragging,
  };
  return Object.keys(running).filter((name) => running[name] && !skip.includes(name));
}
// Unaccepted input in an open command, which neither a saved file nor the accepted document holds yet (project-ui.js): 'sketch'
// while a sketch is being drawn, 'command' while any other feature is being created or edited, else null.
function openWork() {
  const draft = editor.state.draft;
  if (!draft) return null;
  return draft.type === 'sketch' && sketchUI?.active ? 'sketch' : 'command';
}
// The Drawing workspace (drawing-ui.js): sheets of views of the model; while it is shown no modeling command starts.
let drawingUI;
function canStartCommand({ skip = [], bodies = 0 } = {}) {
  const state = editor.state;
  return kernelState === 'ready' && !state.pending && !state.draft && (state.mesh?.bodies.length ?? 0) >= bodies && !runningCommands(skip).length && !drawingUI?.active;
}
// ---- Command flow ---------------------------------------------------------------
// Fusion's way of moving between commands: starting a Solid command (ribbon, menu, key, palette, radial or Repeat) while another
// is open does what OK would do to the open one and then starts the new one, in one action (command-flow.js has the rules). A
// command with nothing to commit yet is cancelled quietly; one whose inputs fail stays open and the status line (and its panel's
// note) says why. A sketch, a joint being dragged and the Component Library are not ended this way; neither is anything while
// the geometry engine is busy (an Undo, a marker move, an Open, an Apply). The Insert menu (file pickers) and the view, file and
// selection commands never take part.
const solidRibbon = $('#solid-ribbon');
const repeatButton = $('#repeat-command');
const commandOkButton = $('#command-ok');
const commandCancelButton = $('#command-cancel');
// Commands that are only read (Measure, an Inspect analysis) or edit metadata at once (Appearance, Physical Material): accepting
// them closes them.
const FLOW_CLOSES = new Set(['measure', 'analysis', 'appearance', 'material']);
const FLOW_HOLDS = new Set(['sketch', 'jointDrag', 'library']);
const FLOW_PANELS = { tool: 'box', edit: 'box', move: 'move', face: 'move', extrude: 'extrude', round: 'round', combine: 'combine', shell: 'shell', split: 'split', modify: 'modify', form: 'form', create: 'create', plane: 'plane', pattern: 'pattern', thread: 'thread', align: 'align', assemble: 'assemble', 'profile-extrude': 'extrude', analysis: 'solid-analysis' };
const FLOW_EXEMPT = new Set(['select-tool', 'select-through', 'select-auto-fillet', 'select-clear', 'modify-menu-parameters']);
// What a command needs from the model, said when that is all that stands in its way.
const FLOW_NEEDS = {
  extrude: 'Needs a sketch or a body to extrude', revolve: 'Needs a sketch profile or a body face', sweep: 'Needs a sketch profile or a body face', loft: 'Needs sketch profiles or body faces',
  pipe: 'Needs a sketch curve or a body edge as the path', hole: 'Needs a body to drill', mirror: 'Needs a body to mirror', rib: 'Needs a sketch and a body', web: 'Needs a sketch and a body',
  'boundary-fill': 'Needs bodies or planes that enclose a space', thread: 'Needs a body with a cylindrical face', fillet: 'Needs a body with edges', chamfer: 'Needs a body with edges',
  'press-pull': 'Needs a solid body or a sketch', 'pattern-rect': 'Needs a body to pattern', 'pattern-circ': 'Needs a body to pattern', 'pattern-path': 'Needs a body to pattern',
  'pattern-speedup': 'Needs a Features pattern of Cut or Join steps that applies its instances one by one',
  combine: 'Needs two bodies', shell: 'Needs an exact solid body (not a mesh or surface)', split: 'Needs an exact solid body (not a mesh or surface)', move: 'Needs a body to move', align: 'Needs a body to align',
  draft: 'Needs an exact solid body', scale: 'Needs an exact solid body', 'offset-face': 'Needs an exact solid body', 'replace-face': 'Needs an exact solid body', 'split-face': 'Needs an exact solid body',
  'delete-face': 'Needs an exact solid body', remove: 'Needs a body to remove', appearance: 'Needs a body', material: 'Needs a body', joint: 'Needs bodies in components', 'as-built': 'Needs bodies in components',
  measure: 'Needs a body or a sketch to measure', 'analysis:interference': 'Needs two bodies', faces: 'Select one imported mesh body first', convert: 'Select one imported mesh body first',
  decal: 'Needs a body to place it on',
};
// Any command of the Solid ribbon (its tools and menu items), for the reason it shows; view toggles, Parameters, the menu buttons
// and the selection tools are not commands that start a session.
function flowCommandButton(button) {
  if (!(button instanceof HTMLButtonElement) || !solidRibbon?.contains(button)) return false;
  if (FLOW_EXEMPT.has(button.id) || /-menu-button$/.test(button.id)) return false;
  if (!button.classList.contains('tool') && !String(button.getAttribute('role') ?? '').startsWith('menuitem')) return false;
  return !(button.dataset.analysis && isViewCommand(button.dataset.analysis));
}
// The commands that accept the open one first: all of them but Insert, whose file pickers need the click itself, and Measure, which
// Fusion runs inside the open command (here it waits until that command ends rather than ending it).
const flowStarter = (button) => flowCommandButton(button) && button !== canvasButton && !button.closest('#insert-menu') && flowIdOf(button) !== 'measure';
const flowIdOf = (button) => commandIdOf(button.id, { analysis: button.dataset.analysis ?? '' });
const flowLabel = (button) => commandName(flowIdOf(button), (button.getAttribute('aria-label') || button.textContent || '').replace(/\s+command$/i, '').replace(/^Create\s+/, '').replace(/…$/, '').trim());
// The open command: { kind, id, name, switchable, close, empty, error, panel }, or null with nothing open.
function openCommand(state = editor.state) {
  const kinds = runningCommands();
  let kind = kinds.includes('jointDrag') ? 'jointDrag' : kinds[0] ?? (state.draft ? 'edit' : null);
  if (!kind) return null;
  if (kind === 'sketch' && sketchUI?.extrudeOptions) kind = 'profile-extrude';
  const detail = { tool: activeType, edit: state.draft?.type, round: roundSession?.kind, modify: modifyUI?.type, form: formUI?.kind, create: createUI?.kind, plane: planeToolState.state?.method, pattern: patternUI?.session?.kind, insert: insertUI?.kind, assemble: assembleUI?.command }[kind] ?? '';
  const id = sessionCommandId(kind, detail);
  const name = kind === 'sketch' ? 'the sketch' : kind === 'jointDrag' ? 'the joint drag' : commandName(id);
  const close = FLOW_CLOSES.has(kind);
  const panel = FLOW_PANELS[kind] ? $(`#${FLOW_PANELS[kind]}-panel`) : null;
  const shown = panel && !panel.hidden ? panel : null;
  const error = close ? '' : (state.draft && state.error && plainFailure(state.error, { command: state.draft.type })) || (shown?.querySelector('input[aria-invalid="true"]') ? 'a value is not valid' : '');
  return { kind, id, name, close, panel: shown, error, switchable: !FLOW_HOLDS.has(kind), empty: !close && flowEmpty(kind, state) };
}
// Nothing to commit yet: no draft, or nothing picked for the command to work on. An unchanged edit or an identity Move needs no
// test here: accepting it changes nothing (editor.apply), which is what cancelling would do.
function flowEmpty(kind, state) {
  if (kind === 'sketch' || kind === 'jointDrag' || kind === 'library') return false;
  if (!state.draft) return true;
  if (kind === 'round') return roundSetsOf(roundSession).every((set) => !set.edges.length);
  if (kind === 'shell') return !shellSession.body && !shellSession.faces?.length;
  if (kind === 'combine') return !combineSession.target || !combineSession.tools.length;
  if (kind === 'pattern') return !patternUI.session?.objects?.length;
  if (kind === 'modify') return !modifyUI.session?.faces?.length && !modifyUI.session?.bodies?.length;
  if (kind === 'split') return !splitUI.session?.body;
  if (kind === 'move') return moveSession.phase !== 'edit' || !hasObjects(moveSession, selection);
  if (kind === 'thread') return !state.draft.faces?.length;
  // Commands whose sessions live in their own modules: OK unavailable with no note saying what is wrong means nothing is picked yet.
  if (['form', 'create', 'align', 'assemble'].includes(kind)) {
    const panel = $(`#${FLOW_PANELS[kind]}-panel`);
    const ok = panel?.querySelector('button[id$="-ok"]');
    return Boolean(ok?.disabled) && !state.pending && !panel.querySelector('[id$="-note"]:not([hidden])')?.textContent?.trim();
  }
  return false;
}
// The open command a new start may accept or cancel: everything but a sketch, a joint drag and the library, and nothing while the
// engine is busy or an error shows (then the tool buttons are unavailable and say why).
function flowSwitchable(state = editor.state) {
  if (kernelState !== 'ready' || viewportError || state.pending) return false;
  const open = openCommand(state);
  return Boolean(open?.switchable) && !open.error;
}
const FLOW_BUSY = { apply: 'the command being applied', open: 'the project being opened', export: 'the export', change: 'the rebuild' };
const flowBusyText = (state) => (state.pending ? FLOW_BUSY[state.operation] ?? STOPPED_TEXT[state.operation] ?? 'the current operation' : '');
const flowEngine = () => (kernelState === 'ready' ? 'ready' : kernelState === 'loading' ? (kernelDetail.restarting ? 'restarting' : 'loading') : 'error');
// What stands in the way of every command now ('' when nothing does): the engine, a busy operation, a sketch, an open command that
// a start may not end or that cannot be applied.
function flowBlock(state = editor.state, open = openCommand(state)) {
  const sketch = open?.kind === 'sketch';
  return startBlockReason({ engine: flowEngine(), viewportError, busy: flowBusyText(state), sketch, open: sketch ? null : open });
}
// The reason one command button gives when it is unavailable.
function flowReason(button, state = editor.state, open = openCommand(state), block = flowBlock(state, open)) {
  if (!button.disabled) return '';
  if (block) return block;
  if (open && !flowStarter(button)) return `Finish or cancel ${open.name} first`;
  if (button === validateItem) return validateItem.title || 'Select an imported solid or surface first';
  return FLOW_NEEDS[flowIdOf(button)] ?? 'Not available now';
}
// One-line note in the status line (and the open panel's note) after a blocked start; it lasts until the user does something.
let flowNotice = null; // { text, open: id of the open command, engine }
let flowNoteShown = null; // { node, text, hidden } of a panel note the notice took over
let flowReplay = false;   // the start a switch makes after accepting: the click handler lets it through
function sayBlocked(text) {
  flowNotice = text ? { text, open: openCommand()?.id ?? null, engine: kernelState } : null;
  render(editor.state);
}
// Ends the notice; the status line catches up after the event (a render inside it would undo what the event's own handlers do next,
// such as the value just typed into a field).
function clearFlowNotice() {
  if (commandNote) { commandNote = null; if (!flowNotice) setTimeout(() => render(editor.state), 0); }
  if (!flowNotice) return false;
  flowNotice = null;
  setTimeout(() => { if (!flowNotice) render(editor.state); }, 0);
  return true;
}
// Leave the open command for another: accept it (or close a read-only one), or cancel one with nothing to commit. { ok, reason }.
async function leaveOpenCommand(open, action) {
  closeMenu();
  if (action === 'cancel') { cancelAll(); return { ok: true }; }
  if (open.close) { closeOpenCommand(open); return { ok: true }; }
  await confirm();
  const now = openCommand();
  if (now && now.kind === open.kind && now.id === open.id) {
    const note = open.panel?.querySelector('[id$="-error"]:not([hidden]), [id$="-note"]:not([hidden])')?.textContent?.trim();
    return { ok: false, reason: cannotApplyText(open.name, (editor.state.error && plainFailure(editor.state.error, { command: editor.state.draft?.type ?? '' })) || note || 'the result could not be built') };
  }
  render(editor.state);
  return { ok: true };
}
function closeOpenCommand(open) {
  if (open.kind === 'measure') inspectUI?.close();
  else if (open.kind === 'analysis') {
    // An analysis keeps its result when its OK is available (as pressing OK would), otherwise it simply closes.
    const ok = $('#solid-analysis-ok');
    if (ok && !ok.hidden && !ok.disabled) ok.click();
    if (solidAnalysisUI?.active) solidAnalysisUI.close();
  } else if (open.kind === 'appearance') appearanceUI?.close();
  else if (open.kind === 'material') materialUI?.close();
  render(editor.state);
}
// The click of a command button. With nothing open it starts as always; with a command open it accepts (or cancels) that one
// first. The open command's own button keeps whatever meaning it had (Measure closes Measure, a joint tool toggles its command).
document.addEventListener('click', (event) => {
  if (flowReplay) return;
  const button = event.target instanceof Element ? event.target.closest('button') : null;
  if (!button || button.disabled || !flowStarter(button)) return;
  const state = editor.state;
  const open = openCommand(state);
  const plan = switchPlan({ open, target: flowIdOf(button), busy: flowBusyText(state), sketch: open?.kind === 'sketch', engine: flowEngine() });
  if (plan.action === 'same') return;
  if (plan.action === 'start') { noteRepeat(button); clearFlowNotice(); return; }
  event.preventDefault();
  event.stopImmediatePropagation();
  void switchCommand(button, plan, open);
}, true);
async function switchCommand(button, plan, open) {
  if (plan.action === 'blocked') { closeMenu(); sayBlocked(plan.reason); return; }
  const result = await leaveOpenCommand(open, plan.action);
  if (!result.ok) { sayBlocked(result.reason); return; }
  clearFlowNotice();
  noteRepeat(button);
  startCommandButton(button);
}
function startCommandButton(button) {
  if (button.disabled) { sayBlocked(flowReason(button) || `${flowLabel(button)} is not available now`); return; }
  flowReplay = true;
  try { button.click(); } finally { flowReplay = false; }
}
// A key, Repeat or a custom key starts a command through its button, so it accepts the open one the same way, and a command that
// cannot start says why instead of doing nothing. Its own command's key while it is open does nothing new.
function pressCommand(button) {
  if (button === repeatButton) {
    if (!repeatTarget?.isConnected) { closeMenu(); sayBlocked('Nothing to repeat yet: start a command first'); return true; }
    button = repeatTarget;
  }
  if (!button) return false;
  const open = openCommand();
  if (open && flowCommandButton(button) && open.id === flowIdOf(button)) return true;
  if (button.disabled) { closeMenu(); sayBlocked(flowReason(button) || `${flowLabel(button)} is not available now`); return true; }
  button.click();
  return true;
}
// The Solid command keys (Fusion's): F Fillet, M Move, E Extrude, Q Press Pull, A Appearance, I Measure, J Joint, Shift+J As-built.
function commandKeyButton(event) {
  if (event.ctrlKey || event.metaKey || event.altKey || event.repeat || editable(event.target)) return null;
  const key = String(event.key).toLowerCase();
  if (event.shiftKey) return key === 'j' ? assembleTools['as-built'] : null;
  return { f: roundButton, m: moveButton, e: extrudeButton, q: pressPullButton, a: modifyAppearanceItem, i: measureButton, j: assembleTools.joint }[key] ?? null;
}
function commandKey(event) {
  const button = commandKeyButton(event);
  if (!button) return false;
  event.preventDefault();
  return pressCommand(button);
}
// Repeat <command>: the last command started this session (command-flow.js createRepeat). It is in the palette (and so can be given a
// key there) and has the first slot of the radial menu.
const repeat = createRepeat();
let repeatTarget = null;
function noteRepeat(button) {
  if (!repeat.note({ id: flowIdOf(button), name: flowLabel(button) })) return;
  repeatTarget = button;
  syncRepeat();
}
function syncRepeat() {
  repeatButton.hidden = !repeat.last;
  repeatButton.textContent = repeat.label;
  repeatButton.disabled = !repeatTarget || (repeatTarget.disabled && !(openCommand()?.id === flowIdOf(repeatTarget)));
  repeatButton.title = repeat.last ? `Start ${repeat.last.name} again` : 'Nothing to repeat yet';
  if (repeatTarget?.disabled) repeatButton.dataset.reason = repeatTarget.dataset.reason ?? ''; else delete repeatButton.dataset.reason;
}
repeatButton.addEventListener('click', () => { if (repeatTarget?.isConnected) pressCommand(repeatTarget); });
// OK and Cancel of the open command, for the radial menu: what the panel's own OK and Cancel (or Close) do.
commandOkButton.addEventListener('click', () => {
  const open = openCommand();
  if (!open || !open.switchable) return;
  if (open.close) { closeOpenCommand(open); focusAfterEnd(); return; }
  void confirmAndRefocus();
});
commandCancelButton.addEventListener('click', () => {
  const open = openCommand();
  if (!open || !open.switchable) return;
  if (open.close) { closeOpenCommand(open); focusAfterEnd(); return; }
  cancelAll();
});
// The radial menu's fixed slots: Repeat first, then OK and Cancel while a command is open (not in a sketch).
function radialFixedItems() {
  // A sketch keeps its own ring (its pinned sketch commands) as it was.
  if (sketchUI?.active) return [];
  const open = openCommand();
  const item = (button, key, label, extra = {}) => ({ key, label, button, icon: button.querySelector('svg'), fixed: true, disabled: button.disabled, reason: button.dataset.reason ?? '', ...extra });
  // Repeat shows the icon of the command it repeats.
  const items = [item(repeatButton, 'repeat-command', repeat.last ? repeat.label : 'Repeat', { icon: repeatTarget?.querySelector('svg') ?? null, disabled: repeatButton.disabled || !repeat.last, reason: repeat.last ? repeatButton.dataset.reason ?? '' : 'nothing started yet' })];
  if (open?.switchable) {
    items.push(item(commandOkButton, 'command-ok', `OK · ${open.name}`, { disabled: Boolean(editor.state.pending), reason: editor.state.pending ? flowBusyText(editor.state) : '' }));
    items.push(item(commandCancelButton, 'command-cancel', 'Cancel', { disabled: false }));
  }
  return items;
}
// After everything else rendered: every Solid command button says why it is unavailable (data-reason, its tooltip), the commands
// whose modules decide their own state (Create Sketch, Thread) follow the command flow too, and the notice is shown.
let flowButtons = [];
function renderCommandFlow(state) {
  if (flowSwitchable(state)) {
    for (const id of ['#create-sketch', '#create-menu-sketch']) $(id).disabled = false;
    const threadable = !state.pending && Boolean(state.mesh?.faces.some((face) => face.cylinder));
    for (const id of ['#tool-thread', '#create-menu-thread']) $(id).disabled = !threadable;
  }
  if (flowButtons.length !== solidRibbon.querySelectorAll('button').length || !flowButtons[0]?.isConnected) flowButtons = [...solidRibbon.querySelectorAll('button')].filter(flowCommandButton);
  const open = openCommand(state);
  const block = flowBlock(state, open);
  for (const button of flowButtons) {
    const reason = flowReason(button, state, open, block);
    if ((button.dataset.reason ?? '') !== reason) { if (reason) button.dataset.reason = reason; else delete button.dataset.reason; }
    // The tooltip keeps the command's own title and adds the reason; a title another module changed is taken as the new own title.
    if (button.title !== (button.dataset.shownTitle ?? null)) button.dataset.baseTitle = button.title;
    const base = button.dataset.baseTitle ?? '';
    const title = reason ? `${base}${base ? '\n' : ''}Not available now: ${reason}` : base;
    if (button.title !== title) button.title = title;
    button.dataset.shownTitle = title;
  }
  syncRepeat();
  // The notice in the open panel's note line, if it has one; the note gets its own text back when the notice ends.
  const note = flowNotice && flowNoteOf(open);
  if (flowNoteShown && flowNoteShown.node !== note) {
    if (flowNoteShown.node.textContent === flowNoteShown.shown) { flowNoteShown.node.textContent = flowNoteShown.text; flowNoteShown.node.hidden = flowNoteShown.hidden; }
    flowNoteShown = null;
  }
  if (note) {
    if (!flowNoteShown) flowNoteShown = { node: note, text: note.textContent, hidden: note.hidden, shown: flowNotice.text };
    note.textContent = flowNotice.text;
    note.hidden = false;
    flowNoteShown.shown = flowNotice.text;
  }
  if (flowNotice) status.dataset.blocked = flowNotice.text; else delete status.dataset.blocked;
}
// Any typing, click or key after a blocked start ends its notice.
for (const type of ['input', 'pointerdown']) document.addEventListener(type, clearFlowNotice, true);
// A click on a blocked command button says why, as its key does. A disabled button gets the pointer events but never a click, so
// the press says it (after the notice above has ended, so the new reason is what shows). Its attributes stay as they are:
// `disabled`, `data-reason` and the tooltip.
solidRibbon?.addEventListener('pointerdown', (event) => {
  if (event.button !== 0) return;
  const button = event.target instanceof Element ? event.target.closest('button') : null;
  if (!button || !button.disabled || !flowCommandButton(button)) return;
  const reason = button.dataset.reason || flowReason(button) || `${flowLabel(button)} is not available now`;
  if (button.getAttribute('role')?.startsWith('menuitem')) closeMenu();
  sayBlocked(reason);
});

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
  selection = [...bodies];
  if (!startModify('remove')) { selection = before; sayBlocked(flowBlock() || 'Remove is not available now'); return false; }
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
// A finished sketch that is shown and has something in it can be measured even when the document has no solid yet.
const visibleSketchContent = (state) => geometryFeatures(state).some((feature) => feature.type === 'sketch' && !sketchUI?.isHidden(feature.id) && ((feature.entities?.length ?? 0) + (feature.points?.length ?? 0)) > 0);
const sketchName = (state, id) => (state.features.some((feature) => feature.id === id && feature.type === 'sketch') ? displayName(state.features, id) : 'Sketch');
let viewCube;
let viewport;
let viewportError = '';
let kernelState = 'loading';
let kernelError = '';
// The kernel client's last report (kernel-client.js onState): download progress, single-threaded mode, whether Restart helps.
let kernelDetail = {};
// An error nothing else handled (the window's error and unhandledrejection listeners below).
let unexpectedError = '';
let editor;
let displayedMesh = null;
let overlayMode = null;
let shown = null; // resolved feature drawn by the edit overlay (carries its concrete `plane`)
let texts = {};
let base = null; // { id, type, operation, placement, u, v, lift? } of the feature being edited
// Repositioning while the feature is provisional: the support plane (placement plane before any
// lift), the raw world coordinates behind the Position fields, and an active gizmo drag.
let supportPlane = null;
let positionWorld = [NaN, NaN, NaN];
let positionTexts = { x: '', y: '', z: '' };
let positionDrag = null;
let positionable = false;
let pendingOperation = 'new';
let drag = null;
let pointer = null;
let pressed = null;
let highlighted;
let bodiesSignature = '';
let timelineUI;
let patternSpeedupUI = null;
// Idle face selection: keys of selected faces, the face under the pointer, and the left
// press that may become a selection click (a drag past a few pixels is not a click).
let selectedKeys = [];
let preselectKey = null;
let selectionSignature;
// The other selectable kinds (selectedKeys are faces, selectedEdgeKeys edges, `selection` bodies): vertices by key, components by
// id (their bodies are also in `selection`), sketch curves by `sketch|entity`. `preselectOther` is the vertex, body, component or
// sketch curve under the pointer or a Browser row; `cycleMemory` remembers a select-through step; `selectView` is what picks read.
let selectedVertexKeys = [];
let selectedComponentIds = [];
let selectedSketchKeys = [];
let preselectOther = null;
// What the last render worked out that hover does not change (see renderHover), or null before the first render.
let hoverContext = null;
let edgeHoverShown = null;
let cycleMemory = null;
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
const RIGHT_CLICK_PX = 5;
let selectUI;
let selectView = { mesh: null, assembly: null };
// Move/Copy: the selected body ids, and the command session (select bodies -> gizmo edit).
// moveSession: { phase: 'select' | 'edit', type, pivotMode, pivotCustom, locked, texts, drag }.
// While editing, the draft in the editor is the Move feature; `moveBase` holds its bodies
// and pivot, and `moveSession.texts` the typed X/Y/Z distance and angle text.
let selection = [];
let moveSession = null;
let moveBase = null;
// The Move drag view: while the gizmo drags, the bodies are drawn where the drag has them by carrying the mesh already on screen
// (move-drag-view.js), with no kernel build per pointer event. The exact preview is built when the drag pauses for
// DRAG_SETTLE_MS and when it ends; until the preview of where it ended arrives, `moveSession.settle` keeps the view there.
const DRAG_SETTLE_MS = 200;
let dragPreviewTimer = 0;
let dragFrame = 0;
const sameList = (a = [], b = []) => a.length === b.length && a.every((value, index) => value === b[index]);
const sameMove = (a, b) => Boolean(a && b) && moveEqual(a, b) && Boolean(a.copy) === Boolean(b.copy) && sameList(a.bodies, b.bodies);
// { base, ids, from, to }: the mesh on screen, the bodies it carries, where it shows them and where the drag has them; or null
// when the drag view does not apply (no drag, an error, a sketch move, or a picture it cannot continue from).
function moveDragTarget(state) {
  if (!moveSession || moveSession.phase !== 'edit' || !state.draft) return null;
  if (moveSession.settle && !moveSession.drag) {
    // The exact preview of where the drag ended has arrived, or failed, or the values were typed since: the view is done.
    const arrived = !state.previewPending && state.previewFeature?.type === 'move' && sameMove(state.previewFeature, moveSession.settle);
    if (arrived || state.error || !sameMove(moveFeature(moveSession, moveBase, state.draft.id), moveSession.settle)) moveSession.settle = null;
  }
  const live = moveSession.drag?.live ?? moveSession.settle ?? null;
  if (!live || state.error || !isMoveValid(live) || !live.bodies?.length || live.sketches?.length) return null;
  const shown = state.previewFeature;
  if (shown) {
    if (shown.type !== 'move' || shown.id !== live.id || !state.previewMesh || !isMoveValid(shown) || Boolean(shown.copy) !== Boolean(live.copy) || !sameList(shown.bodies, live.bodies)) return null;
    return { base: state.previewMesh, ids: live.copy ? live.bodies.map((id) => copyBodyId(live, id)) : [...live.bodies], from: shown, to: live };
  }
  // A new Move with no preview yet: the accepted model shows the bodies where they are.
  if (state.draftIndex !== null || live.copy || !state.mesh) return null;
  return { base: state.mesh, ids: [...live.bodies], from: identityMove(), to: live };
}
// Drag frames. While a handle drag is live (handleDragging), what it changes is drawn once per animation frame through
// render(state, { drag: true }): the model with the instant or exact preview, the handles and their value field, the dragged
// command's panel, the status line and the data-* hooks. The rest of the interface (other panels, the Browser, the timeline, the
// ribbon) cannot change during a handle drag and is left to the full render, which runs when the drag ends (each gizmo's end
// handler renders; the sketch profile Extrude's end asks for a frame, which is full once the drag is over) and at once for an
// editor change that is not just a new preview of the same command (another draft, a pending operation, an error, another
// document). render() stays the one description of the interface: a drag frame is a part of it, and the full render after it
// leaves the page as if no drag frame had been drawn. (A refresh when the pointer rests would not do: on a loaded machine the
// gaps between pointer events are long enough to look like rests, and every full render then costs a frame.)
// The shape (renderedShape) of the state the last full render drew.
let fullRendered = null;
// The sketch profile Extrude's arrows (sketch-ui.js) are being dragged: from their gizmo's start to its end.
let profileDragging = false;
const handleDragging = () => Boolean(drag || positionDrag || moveSession?.drag || faceSession?.drag || extrudeSession?.drag || roundSession?.drag || shellSession?.drag || planeSession?.drag
  || (profileDragging && editor.state.draft?.type === 'profile-extrude'));
const renderedShape = (state) => ({ draft: state.draft?.id ?? null, type: state.draft?.type ?? null, pending: state.pending, error: state.error, document: state.documentId, kernel: kernelState });
const sameShape = (a, b) => Boolean(a && b) && Object.keys(a).every((key) => a[key] === b[key]);
const dragFrameFits = (state) => handleDragging() && sameShape(renderedShape(state), fullRendered);
function drawDragFrame() {
  const state = editor.state;
  render(state, { drag: dragFrameFits(state) });
}
// What the dragged command changed about itself (the Fillet / Chamfer size search) is drawn as a drag frame while the drag lasts.
const renderInDrag = (state = editor.state) => render(state, { drag: dragFrameFits(state) });
const scheduleDragRender = () => {
  if (dragFrame) return;
  dragFrame = requestAnimationFrame(() => { dragFrame = 0; drawDragFrame(); });
};
const stopDragPreviewTimer = () => { clearTimeout(dragPreviewTimer); dragPreviewTimer = 0; };
let gizmo;
// Typed handles (gizmo-field.js): the pill, then field, at the Move gizmo handle last used, a view of that handle's panel fields.
// A Move keeps its handle in `moveSession.fieldHandle`; `positionFieldHandle` is the one of a new primitive being positioned.
// `turnedFieldEdit` ({ key, base }) is the pose a field along turned Set Pivot axes started from while it is typed in.
let gizmoField;
// The command sessions whose field has opened by itself (openGizmoField): once per session.
const openedGizmoFields = new WeakSet();
let positionFieldHandle = null;
let turnedFieldEdit = null;
// The support face's centre marker, its latest state, and what the pointer snaps to before the first click (anchorSnap in
// centre-snap.js: the support face's centre or a circle centre, or null).
let centerMarker;
let centerMarkerState = null;
let cornerSnap = null;
// Circle centre markers while a primitive is placed (centre-markers.js), and the ones the pointer brought up before the first click.
let centreMarkers;
let anchorCentres = [];
let gizmoCentre = null;
let historicalEdit = false;
// Face edit (Move/Copy with one flat face selected): { body, plane, pivot, texts, drag }. The draft
// in the editor is the face feature; `texts` hold the typed distance and the two tilt angles.
let faceSession = null;
let faceGizmo;
let faceGizmoCentre = null;
// Extrude (one flat face pushed out or in as a prism): { body, plane, pivot, operation, texts, drag }.
// The draft in the editor is the extrude feature; it reuses the face gizmo's push arrow. Its drag snaps the distance to the
// zoom-adaptive step (drag-snap.js), which spans a few screen pixels at the face, so a 10 mm face cannot jump straight to 60 mm.
let extrudeSession = null;
// The Extrude's Objects field (participating bodies, extrude-targets.js) takes canvas and Browser body clicks while it is active.
let extrudeObjectsPicking = false;
// The model a sketch-profile Extrude picked a face on while it hands over to the face Extrude (extrudeFaceIntoProfiles): it stays
// the body pick mesh through the renders in between, when neither Extrude is open, so the face Extrude finds it built.
let extrudeHandoverPick = null;
// The open Extrude's participating bodies, face or sketch-profile alike: { targets (null: every body, a step made before the list
// existed), operation, auto (still the default) }, or null when no Extrude is open.
const extrudeTargetsOf = () => sketchUI?.extrudeTargets ?? (extrudeSession ? { targets: extrudeSession.targets, operation: extrudeSession.operation, auto: extrudeSession.autoTargets } : null);
// The model before the open Extrude, whose bodies Objects can name.
const extrudeObjectsMesh = () => (sketchUI?.extrudeTargets ? sketchUI.extrudeInputMesh : extrudeSession?.inputMesh) ?? null;
// A body clicked for Objects: added, or removed when it is listed (the list is then the user's own). A body the model before the
// step does not have is refused with a note.
function toggleExtrudeObject(id) {
  const open = extrudeTargetsOf();
  if (!id || !open || editor.state.pending || !TARGET_OPERATIONS.includes(open.operation)) return false;
  const input = extrudeObjectsMesh();
  // Refused in the Extrude's own panel (an input problem of the open command), cleared by the next body it can take.
  if (input && !input.bodies.some((body) => body.id === id)) { extrudeOptions.say('That body is not in the model before this Extrude.'); render(editor.state); return false; }
  extrudeOptions.say('');
  if (sketchUI?.extrudeTargets) { sketchUI.toggleExtrudeTarget(id); render(editor.state); return true; }
  extrudeSession.targets = toggleTarget(extrudeSession.targets ?? [], id);
  extrudeSession.autoTargets = false;
  extrudeSession.notice = '';
  previewFaceExtrude();
  render(editor.state);
  return true;
}
// Extrude opened with nothing suitable selected (Fusion's way): { notice } while it waits for a closed sketch profile or a flat face
// to be picked. It has no draft yet; the pick continues as a profile Extrude (sketch-ui.js) or a face Extrude (extrudeSession).
let extrudeEmpty = null;
let extrudeInputSerial = 0; // tells one face Extrude's frozen input mesh from the next, for the face tint
// Combine (Modify > Combine, a.k.a. Merge): { field, target, tools, operation, keep, notice, inputMesh }.
// `field` is the active selection field ('target' | 'tools'); `inputMesh` is the model before the
// combine, whose bodies are the ones that can be picked. The draft in the editor is the combine feature.
let combineSession = null;
let combineToolSignature = '';
// Shell (Modify > Shell): see shell-session.js. { field: 'faces' | 'body', body, faces (exact references into inputMesh), direction, kind,
// tangentChain, texts: { inside, outside }, notice, inputMesh, inputRevision, hover, drag: null | 'inside' | 'outside' }. `inputMesh` is the model
// BEFORE the shell: faces are picked, tinted and re-resolved on it because the live preview no longer has the faces being removed.
let shellSession = null;
let shellGizmo;
let shellGizmoState = { handles: [], disabled: false };
let notice = '';
// An action outside any command that was refused or failed (a Fillet start on a selection it cannot round, a component change, a
// joint drag): the canvas notice says it (docs/MESSAGES.md), not the status line. It lasts until the user acts next (userActed: a
// press or a key, not navigation, the wheel, Tab or one inside the notice), the open commands change, another message replaces
// it, or Dismiss. { text, commands }: `commands` is lastingCommands() when it was raised.
let refusal = null;
// A transient note of the open command's own panel (a refused pick inside Fillet): { kind, text }, cleared by the next click or typing.
let commandNote = null;
// Failed file operations (Save, Open, Export, recovery, the store, linked parts), one entry per document (file-failures.js): the
// canvas notice shows the shown document's own; another document's is named over the shown tab only when it happened there, until
// the next tab switch. A tab switch or an edit does not clear them, the tab closing does. `shownFileFailure`: the key of the one the notice shows now (Dismiss removes that one).
const fileFailures = createFileFailures();
let shownFileFailure = null;
// A project note the status line shows even while a command owns it (a Save that leaves an open sketch out, recovery copies off),
// and the source that said it; cleared by that source's next message or any change of the shown document.
let projectNote = '';
let projectNoteOwner = '';
// The source of the status line's file information while it is `notice`: { owner, text, doc }.
let noticeFrom = null;
let lastDocumentId = null;
let projectUI;
let recoveryUI;
let storeUI;
// Fillet / chamfer. Edges are selected like faces (by key, so they survive re-tessellation);
// the two handles beside the first one start a round session whose draft is the `round` feature.
// roundSession: { body, edges, kind, frames, texts: { a, b, end, angle }, touched: { a, b, end }, auto, points, drag: null | 'a' | 'b' }
// (`auto`: the size is still the start size, round-start.js; further edge sets in `extra` have the same fields).
let selectedEdgeKeys = [];
let preselectEdgeKey = null;
let roundSession = null;
// Auto-invoke Fillet (round-auto.js), as in Plasticity: an edge selection arms Fillet (its panel and handle) while clicks keep
// selecting. `armedEdges`: the edge records it is armed with at the last render, or null. `autoFilletDismissed`: the selection Esc
// (or a Fillet that ended without OK) put it away for. `lastEdgeClick`: { key, point, tangent }, where the last edge was clicked
// (round-handle.js nearestOnEdge), so the handle comes up there.
let autoFillet = viewPreferences.get(AUTO_FILLET_PREFERENCE, true, (value) => typeof value === 'boolean');
let armedEdges = null;
let autoFilletDismissed = null;
let lastEdgeClick = null;
// The round session's instant preview (instant-preview.js, round-proxy.js): while the exact preview of the sizes on the handles is
// not on screen, the model before the round is drawn with the round's corner regions cut away and its new faces drawn in, at once
// for every pointer event and typed size. A handle drag asks for the exact build when the pointer rests and when it lets go
// (roundPacer); a typed size asks at once. OK always commits the exact OpenCascade result.
const roundProxyMemo = createProxyMemo();
const roundPacer = createExactPacer({
  settleMs: DRAG_SETTLE_MS,
  request: () => {
    const state = editor.state;
    if (!roundSession || roundSession.confirming || state.draft?.type !== 'round' || state.pending || !isRoundValid(roundSession)) return;
    // While the drag is held and the largest size that fits is still being searched for, the search asks for the exact builds.
    if (roundSession.held && !limitSettled(roundSession.limit, roundSession.held.wanted)) return;
    const candidate = candidateRound();
    // Already the exact picture of these sizes, and nothing else is being built: nothing to ask for.
    if (!state.previewPending && !state.error && state.previewFeature && roundEqual(state.previewFeature, candidate)) { renderInDrag(state); return; }
    // A drag asks quietly: a size the kernel refuses holds the drag at the largest size that fits (roundLimitResult).
    roundExact({ quiet: true });
  },
});
// { kind, base, proxy } while the round session shows its instant preview, else null (instant-preview.js). The proxy is drawn over
// the model before the round, so only while that is what the preview would show: a new round, or the last step shown.
function roundInstant(state) {
  if (!roundSession || state.draft?.type !== 'round') return null;
  const last = state.draftIndex === null || state.draftIndex === timelinePositionOf(state) - 1;
  const provider = roundInstantProvider({
    candidate: isRoundValid(roundSession) ? roundOfSession(roundSession, state.draft.id) : null,
    base: last ? roundSession.inputMesh ?? null : null,
    committed: state.draftIndex !== null ? state.features[state.draftIndex] : null,
    roundEqual,
  });
  return instantPreview({ provider, state, memo: roundProxyMemo });
}
// The instant preview of a command whose candidate is one feature (Press Pull, face Extrude, sketch profile Extrude, a new Box or
// Cylinder): `instant(state)` is its instantPreview (or null), `candidate()` the feature OK would commit (null while invalid),
// `ready()` whether an exact build may be asked for now, `preview(feature)` asks for it. Returns the command's proxy memo, its
// exact-build pacer and:
//   live()  a drag event changed the candidate: when it can be drawn instantly, the proxy is drawn at the next frame and the exact
//           build waits for the pointer to rest or let go (true); otherwise false, and the caller previews exactly at once.
//   end()   the command ended: forget the proxy and any pending ask.
// `onScreen(state, feature)`: the picture on screen is already the exact one of `feature` without any preview (a face edit that
// pushes nothing, before any preview was asked for).
function instantCommand({ instant, candidate, ready, preview = (feature) => editor.preview(feature), equal = featureEqual, onScreen = () => false }) {
  const memo = createProxyMemo();
  const pacer = createExactPacer({
    settleMs: DRAG_SETTLE_MS,
    request: () => {
      if (!ready()) return;
      const state = editor.state;
      const feature = candidate();
      if (!feature) return;
      // Already the exact picture of this candidate, and nothing else is being built: nothing to ask for.
      if (!state.previewPending && !state.error && state.previewFeature && equal(state.previewFeature, feature)) { renderInDrag(state); return; }
      void preview(feature);
    },
  });
  return {
    memo, pacer, onScreen,
    live() {
      const now = editor.state;
      const shown = instant(now);
      const feature = shown ? null : candidate();
      // A drag event that leaves the candidate whose exact preview is on screen (the press itself) asks for nothing either.
      const exact = !shown && Boolean(feature) && !now.error && Boolean(now.previewFeature) && equal(now.previewFeature, feature);
      const still = !shown && Boolean(feature) && !now.error && onScreen(now, feature);
      if (shown || still || (exact && instant({ ...now, previewFeature: null, error: '' }))) {
        pacer.change({ live: true });
        // What is on screen is not the exact result of this candidate from this event on, even before the next frame draws it.
        if (shown) status.dataset.state = 'working';
        scheduleDragRender();
        return true;
      }
      pacer.cancel();
      return false;
    },
    end() { pacer.cancel(); memo.clear(); },
  };
}
// The proxy of a step is drawn over the model before it: a new step, or the last step shown (a later one would be missing).
const lastStep = (state) => state.draftIndex === null || state.draftIndex === timelinePositionOf(state) - 1;
const committedStep = (state) => (state.draftIndex !== null ? state.features[state.draftIndex] : null);
const proxyOf = (build) => (mesh, feature) => { const proxy = build(mesh, feature); return proxy && !proxy.reason ? proxy : null; };
// Press Pull (face edit, face-proxy.js): the face's column pushed onto its new plane, walls lengthened or shortened.
const faceCommand = instantCommand({
  instant: (state) => faceInstant(state),
  onScreen: (state, feature) => isIdentityFaceEdit(feature) && !state.previewFeature && !state.previewPending,
  candidate: () => { const feature = faceSession && editor.state.draft?.type === 'face' ? candidateFace() : null; return feature && isFaceValid(feature) ? feature : null; },
  ready: () => Boolean(faceSession) && !faceSession.confirming && editor.state.draft?.type === 'face' && !editor.state.pending,
});
function faceInstant(state) {
  if (!faceSession || state.draft?.type !== 'face') return null;
  const candidate = candidateFace();
  // No push and no tilt: the model before the edit is its exact picture (a new face edit starts so, with no preview asked for).
  if (isFaceValid(candidate) && faceCommand.onScreen(state, candidate)) return null;
  return instantPreview({ provider: featureProvider({ kind: 'face', candidate: isFaceValid(candidate) ? candidate : null, base: lastStep(state) ? faceSession.inputMesh ?? null : null,
    committed: committedStep(state), equal: featureEqual, build: proxyOf(buildFaceProxy) }), state, memo: faceCommand.memo });
}
// Face Extrude (extrude-proxy.js): a push of the faces when their walls run along the normal, else the prism drawn over the model.
const extrudeCommand = instantCommand({
  instant: (state) => extrudeInstant(state),
  candidate: () => {
    if (!extrudeSession || editor.state.draft?.type !== 'extrude' || extrudeOptions.picking) return null;
    const feature = candidateExtrude();
    return isFaceValid(feature) ? feature : null;
  },
  ready: () => Boolean(extrudeSession) && !extrudeSession.confirming && editor.state.draft?.type === 'extrude' && !editor.state.pending,
  preview: () => previewFaceExtrude(),
});
function extrudeInstant(state) {
  if (!extrudeSession || state.draft?.type !== 'extrude' || extrudeOptions.picking) return null;
  const candidate = candidateExtrude();
  return instantPreview({ provider: featureProvider({ kind: 'extrude', candidate: isFaceValid(candidate) ? candidate : null, base: lastStep(state) ? extrudeSession.inputMesh ?? null : null,
    committed: committedStep(state), equal: featureEqual, build: proxyOf(extrudeSession.profiles.length ? (mesh, feature) => {
      const source = extrudeProfileSource(extrudeSession);
      return source ? buildMixedExtrudeProxy(mesh, feature, source) : null;
    } : buildFaceExtrudeProxy) }), state, memo: extrudeCommand.memo });
}
// A new Box or Cylinder (extrude-proxy.js buildPrimitiveProxy): its prism drawn over the model, a Cut cut out of it.
let primitiveConfirming = false;
// Whether the last render drew the sketch profile Extrude's instant preview (the sketch panel then leaves the status to main.js).
let profileShown = false;
const primitiveCommand = instantCommand({
  instant: (state) => primitiveInstant(state),
  candidate: () => { if (!editor.state.draft || !base) return null; const feature = candidate(); return isValid(feature) ? feature : null; },
  ready: () => Boolean(editor.state.draft) && Boolean(base) && !editor.state.pending && !primitiveConfirming,
});
function primitiveInstant(state) {
  if (!state.draft || !base || !supportPlane || state.draftIndex !== null || !['box', 'cylinder'].includes(state.draft.type) || state.draft.type !== base.type) return null;
  const feature = candidate();
  return instantPreview({ provider: featureProvider({ kind: 'primitive', candidate: isValid(feature) ? feature : null, base: state.mesh ?? null, committed: null, equal: featureEqual,
    build: (mesh, f) => buildPrimitiveProxy(mesh, { ...f, plane: liftPlane(supportPlane, liftOf(f)) }) }), state, memo: primitiveCommand.memo });
}
// Sketch profile Extrude (sketch-ui.js instantExtrusion, extrude-proxy.js): the profiles' prism over the model. While the operation
// is the kernel's inferred default, the exact preview of the same distance is the exact picture whichever operation it inferred.
// While the kernel still infers the operation or the participating bodies (Objects), the exact preview carries what it chose.
const profileEqual = (a, b) => {
  const extrusion = sketchUI?.instantExtrusion();
  const operated = extrusion?.explicit === false ? { ...b, operation: a.operation } : b;
  return featureEqual(a, extrusion?.autoTargets ? withTargets(operated, a.targets ?? null) : operated);
};
const profileCommand = instantCommand({
  instant: (state) => profileInstant(state),
  candidate: () => { const extrusion = sketchUI?.instantExtrusion(); return extrusion && isValid(extrusion.feature) ? extrusion.feature : null; },
  ready: () => Boolean(sketchUI?.instantExtrusion()) && editor.state.draft?.type === 'profile-extrude' && !editor.state.pending,
  preview: () => sketchUI.requestExtrusionPreview(),
  equal: profileEqual,
});
function profileInstant(state) {
  const extrusion = sketchUI?.instantExtrusion();
  if (!extrusion || state.draft?.type !== 'profile-extrude') return null;
  const { feature, plane, profiles, explicit } = extrusion;
  return instantPreview({ provider: featureProvider({ kind: 'profile-extrude', candidate: isValid(feature) ? feature : null, base: lastStep(state) ? extrusion.base ?? null : null,
    committed: committedStep(state), equal: profileEqual, build: (mesh, f) => buildProfileExtrudeProxy(mesh, f, { plane, profiles, infer: !explicit }) }), state, memo: profileCommand.memo });
}
// Shell (shell-proxy.js): the removed faces left out and the rest of the body's surface offset in (and out), with rims.
const shellCommand = instantCommand({
  instant: (state) => shellInstant(state),
  candidate: () => (shellSession && editor.state.draft?.type === 'shell' && isShellValid() ? candidateShell() : null),
  ready: () => Boolean(shellSession) && !shellSession.confirming && editor.state.draft?.type === 'shell' && !editor.state.pending,
});
function shellInstant(state) {
  if (!shellSession || state.draft?.type !== 'shell' || !isShellValid()) return null;
  return instantPreview({ provider: featureProvider({ kind: 'shell', candidate: candidateShell(), base: lastStep(state) ? shellSession.inputMesh ?? null : null,
    committed: committedStep(state), equal: featureEqual, build: proxyOf(buildShellProxy) }), state, memo: shellCommand.memo });
}
let roundGizmo;
let edgeLayer;
let patternUI;
let threadUI;
// Split Body (Modify > Split Body): see split-ui.js. Its session lives there; main.js hands it the viewport, the editor and a few callbacks.
let splitUI;
// Offset Face, Draft, Scale, Split Face, Delete and Remove (modify-ui.js); Press Pull routes to it, to Fillet or to Extrude.
let modifyUI;
let pressPullArmed = false;
let formUI;
let createUI;
// Create > Hole (create-ui.js, hole-preview.js): while the exact preview of the hole's current values is not on screen (a drag of the
// centre or the depth arrow, a typed value), the model before the hole is drawn with each hole cut out exactly per fragment and its
// walls drawn in, at once. A drag asks for the exact build when the pointer rests or lets go. The ghost (create-ui.js ghost) shows
// the hole's whole shape through the material whichever picture is on screen.
const holeCommand = instantCommand({
  instant: (state) => holeInstant(state),
  candidate: () => createUI?.holeCandidate() ?? null,
  ready: () => Boolean(createUI?.active) && createUI.kind === 'hole' && editor.state.draft?.type === 'hole' && !editor.state.pending,
  preview: () => createUI.refresh(),
});
function holeInstant(state) {
  if (!createUI?.active || createUI.kind !== 'hole' || state.draft?.type !== 'hole') return null;
  const drawn = createUI.holeGeometry();
  return instantPreview({ provider: featureProvider({ kind: 'hole', candidate: drawn?.candidate ?? null, base: lastStep(state) ? createUI.pickMesh() ?? null : null,
    committed: committedStep(state), equal: featureEqual, build: (mesh) => buildHoleProxy(mesh, drawn.candidate, drawn.axes, drawn.depths) }), state, memo: holeCommand.memo });
}
// Inspect > Measure: a read-only command with its own selection; see inspect-ui.js.
let inspectUI;
let solidAnalysisUI;
let componentUI;
let assetUI;
// Insert ▸ Canvas, SVG, DXF and Decal (insert-ui.js).
let insertUI;
let libraryUI;
// Linked parts (parts-ui.js).
let partsUI;
let libraryOpenPending = new URLSearchParams(window.location.search).has('library');
let libraryEnsured = false;
let meshGroupsOn = false;
let edgeLayerState = { selected: [], preselect: [] };
let roundGizmoState = { handles: [], kind: 'fillet', disabled: false };
// Construction planes. The tool (pure) holds the method, the picked references and the number;
// `planeSession` is the open command: { hasDraft, drag, hover }. Until every required reference is picked
// there is no editor draft (nothing to preview); afterwards the draft in the editor is the `plane` feature.
// `hiddenPlanes` is a view setting (Browser eye), never part of history.
const planeToolState = createConstructionTool();
let planeSession = null;
let planeGizmo;
let planeGizmoState = { center: null, frame: null };
let planeLabelState = { labels: [], dots: [] };
let hiddenPlanes = new Set();
let selectedPlaneId = null;
let hoverPlaneId = null;
let constructionSignature = '';
// Resolved feature lists, newest first (resolvedOrNull), and the `features` test hook of the last document rendered (render): the
// editor's feature lists are immutable (editor.js), so both are remembered by identity.
let resolvedCache = [];
let featuresHook = { features: null, text: null };
let lastLivePlane = null;
let sceneSignature = '';
let marksSignature = '';

const fieldsOf = (type) => PRIMITIVES[type].fields;
const slotKey = (type, slot) => fieldsOf(type).find((field) => field.slot === slot)?.key;
// Typed values are numbers or expressions (expression-field.js); `unit` is what the field measures ('mm', 'deg', '' unitless).
const toNumber = (text, unit = 'mm') => fieldNumber(text, unit);
const optionsOf = (type) => PRIMITIVES[type].options ?? [];
const optionUnit = (option) => (option.unit === 'deg' || option.unit === 'mm' ? option.unit : '');
// The lift (Offset) expression of the primitive being edited: kept while the Position fields leave the lift where it was.
let liftExpression = null;
// What was typed into the size fields while sizing a new primitive: an expression there is kept when the edit session starts.
let sizingTexts = {};
// The primitive being edited: its fields and numeric options as typed, its choices as chosen, in canonical stored form, with the
// expressions typed into its fields.
const candidate = () => {
  const r = expressionRecorder();
  const feature = normalizePrimitive({ ...base, ...Object.fromEntries(fieldsOf(base.type).map(({ key }) => [key, r.num(key, texts[key])])),
    ...Object.fromEntries(optionsOf(base.type).map((option) => [option.key, option.kind === 'number' ? r.num(option.key, texts[option.key], optionUnit(option)) : texts[option.key]])) });
  if (liftExpression && liftExpression.value === base.lift) r.note('lift', liftExpression.text);
  return r.attach(feature);
};
const isValid = (feature) => { try { validateFeature(feature); return true; } catch { return false; } };
// A coil stores only the two of revolutions / height / pitch its type names: the third is shown derived, so a type change keeps it.
const withDerived = (feature) => {
  if (feature.type !== 'coil') return feature;
  const span = coilSpan(feature);
  return { ...feature, revolutions: feature.revolutions ?? span.revolutions, height: feature.height ?? (feature.coilType === 'spiral' ? 25 : span.height), pitch: feature.pitch ?? Math.abs(span.pitch), angle: feature.angle ?? 0 };
};
const loadTexts = (feature) => {
  const full = withDerived(feature);
  const shown = (key) => feature.expressions?.[key] ?? (Number.isFinite(full[key]) ? formatMm(full[key]) : '');
  texts = Object.fromEntries([...fieldsOf(feature.type).map(({ key }) => [key, shown(key)]),
    ...optionsOf(feature.type).map(({ key, kind }) => [key, kind === 'number' ? shown(key) : String(full[key] ?? '')])]);
  liftExpression = feature.expressions?.lift ? { text: feature.expressions.lift, value: feature.lift } : null;
};
const setInput = (input, text) => {
  if (input.value === text) return;
  // Never fight the user's keystrokes: "40." and "40" are the same number mid-typing.
  if (document.activeElement === input && input.value !== '' && Number(input.value) === Number(text)) return;
  input.value = text;
};
// The Move feature the session stands for (move-session.js): Free Move and Translate from the typed values, Rotate about a picked
// axis, Point to Point and Point to Position from their references; Components, Sketch Objects and Create Copy as chosen.
const candidateMove = () => moveFeature(moveSession, moveBase, editor.state.draft.id);
const candidateFace = () => {
  const r = expressionRecorder();
  return r.attach({
    id: editor.state.draft.id, type: 'face', ...(faceSession.faceRef ? {faceRef:structuredClone(faceSession.faceRef)} : {}), body: faceSession.body, plane: faceSession.plane, pivot: [...faceSession.pivot],
    distance: r.num('distance', faceSession.texts.distance), tilt: [r.num('tilt.0', faceSession.texts.tilt0, 'deg'), r.num('tilt.1', faceSession.texts.tilt1, 'deg')],
    ...(faceSession.extraFaces.length ? { extraFaces: structuredClone(faceSession.extraFaces) } : {}),
  });
};
const faceTexts = (edit) => ({ distance: fieldText(edit, 'distance', formatMm), tilt0: fieldText(edit, 'tilt.0', formatMm), tilt1: fieldText(edit, 'tilt.1', formatMm) });
const isFaceValid = (edit) => { try { validateFeature(edit); return true; } catch { return false; } };
const candidateExtrude = () => {
  const r = expressionRecorder();
  // Sketch profiles picked beside the faces make it a mixed Extrude (extrude.js); without them it is the face Extrude it always was.
  return r.attach(withOptions(withTargets(withExtrudeProfiles({
    id: editor.state.draft.id, type: 'extrude', ...(extrudeSession.faceRef ? {faceRef:structuredClone(extrudeSession.faceRef)} : {}), body: extrudeSession.body, plane: extrudeSession.plane, pivot: [...extrudeSession.pivot],
    ...(extrudeSession.extraFaces.length ? { extraFaces: structuredClone(extrudeSession.extraFaces) } : {}),
    operation: extrudeSession.operation, distance: r.num('distance', extrudeSession.texts.distance),
  }, extrudeSession.sketch, extrudeSession.profiles), extrudeSession.targets), extrudeOptions.fields(r.num)));
};
// The plain one-sided Distance extrude keeps its old rule: Join pushes out, Cut pushes in. Not a mixed one: a sketch plane has no
// inside or outside, so there the operation and the sign of the distance never change each other.
const plainFaceExtrude = () => !extrudeSession?.profiles.length && !Object.keys(extrudeOptions.fields((_path, text, unit) => toNumber(text, unit))).length;
// Where the face Extrude's arrow stands: on its first face, or on the sketch profiles when they were picked first (a profile Extrude
// a face was added to). { pivot, plane }.
const extrudeAnchor = (session = extrudeSession) => session.handle ?? { pivot: session.pivot, plane: session.plane };
const combineFeature = (id) => ({ id, type: 'combine', target: combineSession.target, tools: [...combineSession.tools], operation: combineSession.operation, keep: combineSession.keep });
const candidateCombine = () => combineFeature(editor.state.draft.id);
const isCombineValid = () => Boolean(combineSession) && isValid(combineFeature('x'));
// A plain face Extrude's distance points the way its operation does (Join out, Cut in: extrude.js distanceFor).
function distanceFollowsOperation() {
  const value = toNumber(extrudeSession.texts.distance);
  if (plainFaceExtrude() && Number.isFinite(value) && value !== 0 && distanceFor(extrudeSession.operation, value) !== value) extrudeSession.texts.distance = formatMm(distanceFor(extrudeSession.operation, value));
}
// Fusion flips Join and Cut with the sign of the distance; so does this.
function followSign() {
  if (!plainFaceExtrude()) return;
  const value = toNumber(extrudeSession.texts.distance);
  if (!Number.isFinite(value) || value === 0) return;
  if (extrudeSession.operation === 'join' && value < 0) extrudeSession.operation = 'cut';
  else if (extrudeSession.operation === 'cut' && value > 0) extrudeSession.operation = 'join';
}
const selectionCentre = (mesh, ids) => {
  const { min, max } = bodyBounds(mesh, ids);
  return min.map((value, axis) => Math.round((value + max[axis]) / 2 * 1e6) / 1e6);
};
// What the empty Extrude asks for (the pointer's prompt, the panel and the status line).
const EXTRUDE_EMPTY_PROMPT = 'Select a closed sketch profile or a flat face to extrude';
const currentPrompt = () => (solidAnalysisUI?.planePicking() ? solidAnalysisUI.prompt() : insertUI?.active ? insertUI.prompt() : patternUI?.active && (patternUI.session?.hover || patternUI.session?.featureHover) ? patternUI.prompt() : planeSession ? planeToolState.state.prompt : modifyUI?.active ? modifyUI.prompt() : splitUI?.active ? splitUI.prompt() : formUI?.active ? formUI.prompt() : createUI?.active ? createUI.prompt() : combineSession ? (combineSession.field === 'target' ? 'Select the target body' : 'Select the tool bodies') : shellSession ? (shellSession.field === 'body' ? 'Select the body to hollow' : 'Select faces to remove (click again to deselect)') : moveSession ? movePrompt(moveSession) || current().state.prompt : extrudeEmpty ? EXTRUDE_EMPTY_PROMPT : extrudeObjectsPicking && extrudeTargetsOf() ? 'Click bodies to add them to Objects (click again to remove)' : extrudeSession && !extrudeOptions.picking ? 'Click flat faces or closed sketch profiles to add them to the extrude (click again to remove)' : current().state.prompt);
const baseOf = (feature) => ({ id: feature.id, type: feature.type, operation: feature.operation, placement: feature.placement, u: feature.u, v: feature.v, ...(liftOf(feature) ? { lift: feature.lift } : {}) });
function loadPosition(feature) {
  positionWorld = anchorWorld(feature, supportPlane);
  positionTexts = Object.fromEntries(POSITION.map((key, axis) => [key, formatMm(positionWorld[axis])]));
}
function canPositionFeature() {
  const state = editor.state;
  return positionable && Boolean(state.draft) && !state.pending && kernelState === 'ready' && !moveSession && !drag && !positionDrag;
}

function placementLabel(placement, features) {
  if (placement?.origin) return `${placement.origin} plane`;
  if (placement?.face) return `${FACE_NAMES[placement.face.normal]} face · ${displayName(features, placement.face.feature)}`;
  if (placement?.construction) return displayName(features, placement.construction);
  return placement?.frame ? 'Face' : 'Select';
}

// Maps what the viewport picked to a tool support: an origin-plane name, or a flat face
// (the stored placement follows its feature when it belongs to one, else it is fixed).
function supportFromPick(pick) {
  if (!pick) return null;
  if (pick.kind === 'origin') return pick.name;
  if (pick.kind === 'construction') return { plane: pick.plane, placement: { construction: pick.id } };
  const { face } = pick;
  if (face.ref) return { plane: face.plane, placement: { face: face.ref }, face };
  // A fixed plane on a named face (face-names.js) is stored with the face's name, so what sits on it follows the face when an
  // earlier step moves it (a primitive's face reference already does).
  const name = storedFaceName(face.name, face.body);
  return { plane: face.plane, placement: { frame: face.plane, ...(name ? { name } : {}) }, face };
}

// ---- Face selection ------------------------------------------------------------
const bodyName = (state, id) => {
  const index = (state.mesh?.bodies ?? []).findIndex((body) => body.id === id);
  return index < 0 ? 'Body' : `Body${index + 1}`;
};
// Read-only hook text, e.g. "Body2 +z" or "Body1 curved".
const describeFace = (face, state) => `${bodyName(state, face.body)} ${face.kind === 'mesh' ? `mesh group ${face.meshGroup}` : face.normal || (face.plane ? 'flat' : 'curved')}`;
function selectionText(faces, state) {
  if (faces.length > 1) return `${faces.length} faces selected · Ctrl/Shift+click adds or removes · Esc clears`;
  const [face] = faces;
  if (face.kind === 'mesh') return `1 face selected · Mesh face group ${face.meshGroup} · ${bodyName(state, face.body)} · Esc clears`;
  const name = FACE_NAMES[face.normal];
  const what = name ? `${name[0].toUpperCase()}${name.slice(1)} face` : face.plane ? 'Flat face' : 'Curved face';
  const owner = face.ref ? ` of ${displayName(state.features, face.ref.feature)}` : '';
  return `1 face selected · ${what}${owner} · ${bodyName(state, face.body)} · Esc clears`;
}
// Faces are selectable whenever no command or edit session is running.
const pickingAllowed = (state) => !sketchUI?.active && current().state.phase === 'idle' && !state.draft && !state.pending && !moveSession && !faceSession && !extrudeSession && !extrudeEmpty && !roundSession && !combineSession && !shellSession && !splitUI?.active && !modifyUI?.active && !formUI?.active && !createUI?.active && !planeSession && !inspectUI?.active && !solidAnalysisUI?.active && !assetUI?.active && !libraryUI?.active && !patternUI?.active && !alignUI?.active && !assembleUI?.active && !appearanceUI?.armed && !materialUI?.armed && !insertUI?.active && !drawingUI?.active;
const selectionAllowed = (state) => pickingAllowed(state) && Boolean(state.mesh);
const clearExtraSelection = () => { selectedVertexKeys = []; selectedComponentIds = []; selectedSketchKeys = []; preselectOther = null; };
function setSelection(keys) {
  sketchUI?.clearProfileSelection();
  selectedKeys = keys;
  notice = '';
  if (keys.length) { selection = []; selectedEdgeKeys = []; selectedPlaneId = null; clearExtraSelection(); }
  render(editor.state);
}

// ---- Unified selection: click, step through overlapping items, rubber-band box ----------------
// One selection spans bodies, components, faces, edges, vertices and sketch curves, filtered by the select bar. A plain click or box
// replaces it; Ctrl/Shift+click toggles one entity; Shift+box adds and Ctrl+box toggles; Alt+click (or the Through filter's repeated
// click at one spot) walks the overlapping entities front to back; an empty click or Esc clears.
const currentSelection = () => ({ body: selection, component: selectedComponentIds, face: selectedKeys, edge: selectedEdgeKeys, vertex: selectedVertexKeys, sketch: selectedSketchKeys });
const shownBodyIds = () => (selectView.mesh?.bodies ?? []).map(({ id }) => id);
const bodiesOfComponent = (id) => (selectView.assembly ? componentRows(selectView.assembly, shownBodyIds()).find((row) => row.id === id)?.bodies ?? [] : []);
function commitSelection(next) {
  sketchUI?.clearProfileSelection();
  ({ body: selection, component: selectedComponentIds, face: selectedKeys, edge: selectedEdgeKeys, vertex: selectedVertexKeys, sketch: selectedSketchKeys } = next);
  selectedPlaneId = null;
  notice = '';
  render(editor.state);
}
function clearAllSelection() {
  pressPullArmed = false;
  sketchUI?.clearProfileSelection();
  selectedKeys = [];
  selectedEdgeKeys = [];
  selection = [];
  selectedPlaneId = null;
  insertUI?.select(null);
  clearExtraSelection();
  cycleMemory = null;
  notice = '';
  render(editor.state);
}
// A component pick selects the component and, with it, all of its bodies; the other kinds merge as they are.
function applyPicks(picks, mode) {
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
const atEvent = (event) => ({ clientX: event.clientX, clientY: event.clientY, ...relativePoint(event) });
const selectOptions = () => selectUI?.options ?? defaultSelectOptions();
const selectionCandidates = (at, { stack = false } = {}) => gatherCandidates({ viewport, mesh: selectView.mesh, assembly: selectView.assembly, sketch: sketchUI?.idleGeometry() ?? [], options: selectOptions(), at, stack });
const chooseAt = (event) => chooseCandidate(selectionCandidates(atEvent(event)), selectOptions());
// The reference item the Select tool takes when nothing else is under the pointer: a construction axis or point, a Selectable canvas,
// then a construction plane (each behind its filter). -> feature id or null.
function referenceAt(clientX, clientY) {
  const options = selectOptions();
  if (kindEnabled(options, 'construction')) { const mark = pickMark(clientX, clientY); if (mark) return mark.id; }
  if (kindEnabled(options, 'canvas')) { const canvas = insertUI?.pickCanvas(clientX, clientY); if (canvas) return canvas; }
  if (!kindEnabled(options, 'construction')) return null;
  const support = viewport.pickSupport(clientX, clientY, {}); // nearest only: Shift here adds to the selection, it does not pick through bodies
  return support?.kind === 'construction' ? support.id : null;
}
function onSelectClick(info) {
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
    cycleMemory = step.memory ? { ...step.memory, x: at.x, y: at.y } : null;
  } else {
    cycleMemory = null;
    choice = chooseCandidate(selectionCandidates(at), options);
  }
  if (!choice) {
    // Nothing enabled is under the pointer: a construction plane, axis or point, or a Selectable canvas may be, otherwise it is an empty click.
    const reference = referenceAt(info.clientX, info.clientY);
    const isImage = reference && isDisplayFeature(geometryFeatures(state).find((feature) => feature.id === reference));
    if (isImage) { insertUI?.select(reference); selectedPlaneId = null; selectedKeys = []; selectedEdgeKeys = []; selection = []; clearExtraSelection(); render(editor.state); return; }
    if (reference) {
      selectedPlaneId = info.additive || selectedPlaneId !== reference ? reference : null;
      selectedKeys = [];
      selectedEdgeKeys = [];
      selection = [];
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
  if (choice.kind === 'edge') lastEdgeClick = edgeClickAt(selectableEdges(selectView.mesh).find((edge) => edge.key === choice.key), at);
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
function onSelectBox(rect, info) {
  if (!pickingAllowed(editor.state)) return;
  lastEdgeClick = null;
  const options = selectOptions();
  // Whole bodies (or components); with both of those filters off, the enabled faces, edges, vertices and sketch curves.
  const items = gatherBoxItems({ viewport, mesh: selectView.mesh, assembly: selectView.assembly, sketch: sketchUI?.idleGeometry() ?? [], options });
  const picks = boxSelect(items, rect, options);
  container.dataset.selectBox = JSON.stringify({ mode: rect.crossing ? 'crossing' : 'window', hits: picks.length });
  cycleMemory = null;
  lastChainClick = null;
  faceChainAsk = null;
  if (!picks.length) return; // a box that takes nothing leaves the selection as it is
  commitSelection(applyPicks(picks, info.toggle ? 'toggle' : info.additive ? 'add' : 'replace'));
}
// Pointing at a Browser row previews that entity in the viewport, and the other way round.
function hoverEntity(entity) {
  if (!pickingAllowed(editor.state) || (preselectOther?.kind === entity?.kind && preselectOther?.key === entity?.key)) return;
  preselectOther = entity;
  updateHover();
}

// ---- Hover: what follows the pointer in idle selection -------------------------------------------------------------------
// The face, edge, vertex, body, component or sketch curve under the pointer (preselectKey, preselectEdgeKey, preselectOther) changes
// only the pre-selection tint, the edge layer's pre-selected line and dot, the sketch layer's pre-selected curve, the Browser rows'
// hover and four #viewport hooks. renderHover draws exactly those from what the last render worked out (hoverContext); render()
// calls it too, so there is one implementation. A hovered construction plane, axis or point (hoverPlaneId) also restyles the
// construction scene, its labels and marks, so that change still goes through render().
function renderHover({ fromRender = true } = {}) {
  const context = hoverContext;
  if (!context) return;
  if (!fromRender) tally('hoverUpdates');
  const { state, selecting, picking, meshFaces, acceptedView, componentBodyMap, fx, tintShown, edgeByKey, vertexByKey, edgeBase, extrudeWaiting } = context;
  const preselectFace = (selecting || extrudeWaiting) && preselectKey ? resolveSelection([preselectKey], meshFaces)[0] ?? null : null;
  const preBodies = selecting && preselectOther ? (preselectOther.kind === 'body' ? [preselectOther.key] : preselectOther.kind === 'component' ? componentBodyMap.get(preselectOther.key) ?? [] : []) : [];
  const preShown = fx ? fx.hoverFace : preBodies.length ? facesOfBodies(acceptedView, preBodies) : preselectFace;
  if (context.idleTint) {
    const signature = JSON.stringify([tintShown.map(faceKey), Array.isArray(preShown) ? preShown.map(faceKey) : faceKey(preShown)]);
    if (viewport && signature !== selectionSignature) {
      selectionSignature = signature;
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
  const bodies = preselectOther?.kind === 'body' ? [preselectOther.key] : preselectOther?.kind === 'component' ? bodiesOfComponent(preselectOther.key) : [];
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
function updateHover() {
  if (hoverContextCurrent()) renderHover({ fromRender: false });
  else render(editor.state);
}

// ---- Overlay layouts: per-primitive dimension labels, leaders and handles ----------
const unit = (from, to, fallback) => {
  const length = Math.hypot(to.x - from.x, to.y - from.y);
  return length < 1e-6 ? fallback : { x: (to.x - from.x) / length, y: (to.y - from.y) / length };
};
const put = (element, rect) => { element.style.left = `${rect.left}px`; element.style.top = `${rect.top}px`; };
const rotateHandle = (handle, direction) => { handle.style.transform = `rotate(${Math.atan2(direction.y, direction.x) + Math.PI / 2}rad)`; };
const setLeaders = (lines) => leaders.forEach((line, index) => {
  const pair = lines[index];
  line.style.display = pair ? '' : 'none';
  if (!pair) return;
  line.setAttribute('x1', pair[0].x); line.setAttribute('y1', pair[0].y);
  line.setAttribute('x2', pair[1].x); line.setAttribute('y2', pair[1].y);
});
const HANDLE_SIZE = 26;
// Handles own the pointer, so labels are kept clear of them as well as of the panel.
// A handle whose spot is under the panel or the view controls (narrow windows dock the panel over the canvas) moves to the
// nearest clear spot; every drag is press-relative, so where the grip sits never changes what a drag means.
const putHandle = (handle, x, y, area, others = []) => {
  // Handles already placed count as obstacles too, so two covered handles never land on the same clear spot.
  const at = area ? placeSketchHandle({ x, y }, area.width, area.height, [...area.obstacles, ...others], HANDLE_SIZE / 2) : { x, y };
  const rect = { left: at.x - HANDLE_SIZE / 2, top: at.y - HANDLE_SIZE / 2, width: HANDLE_SIZE, height: HANDLE_SIZE }; put(handle, rect); return rect;
};
// Height arrow and its dimension line, shared by every extruded primitive. `others` are
// handles already placed that the height label must avoid.
function layoutHeight(feature, [u, v], area, others = []) {
  const centre = (offset) => planePoint(feature.plane, u, v, offset);
  const top = viewport.project(centre(feature.height));
  const baseAt = viewport.project(centre(0));
  const normal = frameOf(feature.plane).normal.map((component) => component * Math.sign(feature.height));
  const lift = viewport.screenVector(centre(feature.height), normal);
  const direction = unit({ x: 0, y: 0 }, lift, { x: 0, y: -1 });
  const handle = putHandle(heightHandle, top.x, top.y, area, others);
  rotateHandle(heightHandle, direction);
  heightHandle.dataset.dragX = String(lift.x);
  heightHandle.dataset.dragY = String(lift.y);
  // Height dimension line from base to top, with its label to the side.
  const mid = { x: (top.x + baseAt.x) / 2, y: (top.y + baseAt.y) / 2 };
  const label = placeLabel(mid, [[56, -LABEL_HEIGHT / 2], [-56 - LABEL_WIDTH, -LABEL_HEIGHT / 2], [56, 36], [-56 - LABEL_WIDTH, 36]], area.width, area.height, [...area.obstacles, handle, ...others]);
  put(labels.height, label);
  return { line: [baseAt, top], leader: [mid, leaderEnd(mid, label)], label, handle };
}

// A box's Length and Width labels beside the middle of the first two edges of its rectangle (projected `corners`), out from its
// centre, clear of `avoid` as well as the canvas obstacles.
function placeEdgeLabels(corners, area, avoid = []) {
  const centre = { x: (corners[0].x + corners[2].x) / 2, y: (corners[0].y + corners[2].y) / 2 };
  const placed = [...avoid];
  [['length', corners[0], corners[1], { x: 0, y: -1 }], ['width', corners[1], corners[2], { x: 1, y: 0 }]].forEach(([slot, a, b, fallback]) => {
    const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    const out = unit(centre, mid, fallback);
    const offsets = [[out.x * 34 - LABEL_WIDTH / 2, out.y * 28 - LABEL_HEIGHT / 2], [-out.x * 34 - LABEL_WIDTH / 2, -out.y * 28 - LABEL_HEIGHT / 2],
      [out.x * 90 - LABEL_WIDTH / 2, out.y * 60 - LABEL_HEIGHT / 2]];
    const spot = placeLabel(mid, offsets, area.width, area.height, [...area.obstacles, ...placed]);
    placed.push(spot);
    put(labels[slot], spot);
  });
}

const LAYOUTS = {
  box: {
    // All three on the canvas, so Tab goes round Length, Width and Height without leaving it (Fusion's Box does the same).
    editSlots: ['length', 'width', 'height'],
    cornerHandles: 4,
    topCentre: (box) => [box.u + box.length / 2, box.v + box.width / 2],
    size(sketch, area) {
      placeEdgeLabels(rectCorners(sketch).map(([u, v]) => viewport.project(planePoint(sketch.plane, u, v, 0))), area);
      setLeaders([]);
    },
    edit(box, area) {
      const topCorners = rectCorners(box).map(([u, v]) => viewport.project(planePoint(box.plane, u, v, box.height)));
      const topCentre = { x: topCorners.reduce((sum, p) => sum + p.x, 0) / 4, y: topCorners.reduce((sum, p) => sum + p.y, 0) / 4 };
      const placed = [];
      topCorners.forEach((corner, index) => {
        const out = unit(topCentre, corner, { x: 1, y: -1 });
        rotateHandle(cornerHandles[index], out);
        placed.push(putHandle(cornerHandles[index], corner.x - out.x * 17, corner.y - out.y * 17, area, placed));
      });
      const { line, leader, label, handle } = layoutHeight(box, this.topCentre(box), area, placed);
      // Length and Width stay beside the base edges where they were while sizing, clear of the arrows, the height label and the
      // Move gizmo that positions the new box (a label over a gizmo handle would take its clicks).
      const base = rectCorners(box).map(([u, v]) => viewport.project(planePoint(box.plane, u, v, 0)));
      placeEdgeLabels(base, area, [...placed, label, handle, ...(gizmo?.obstacles() ?? [])]);
      setLeaders([line, leader]);
    },
  },
  cylinder: {
    editSlots: ['length', 'height'],
    cornerHandles: 1,
    topCentre: (cylinder) => [cylinder.u, cylinder.v],
    size(sketch, area) {
      const rim = viewport.project(planePoint(sketch.plane, sketch.u + Math.abs(sketch.diameter) / 2, sketch.v, 0));
      const spot = placeLabel(rim, [[18, -LABEL_HEIGHT / 2], [-18 - LABEL_WIDTH, -LABEL_HEIGHT / 2], [18, 30], [-18 - LABEL_WIDTH, 30]], area.width, area.height, area.obstacles);
      put(labels.length, spot);
      setLeaders([]);
    },
    edit(cylinder, area) {
      const { right, up } = frameOf(cylinder.plane);
      const topWorld = planePoint(cylinder.plane, cylinder.u, cylinder.v, cylinder.height);
      // The radial direction that points most to the right on screen keeps the diameter
      // arrow and its label in the open, away from the height arrow at the centre.
      const radial = [right, up, right.map((c) => -c), up.map((c) => -c)]
        .map((direction) => ({ direction, screen: viewport.screenVector(topWorld, direction) }))
        .reduce((best, item) => (item.screen.x > best.screen.x ? item : best));
      const radius = cylinder.diameter / 2;
      const along = (sign) => viewport.project(topWorld.map((value, axis) => value + radial.direction[axis] * radius * sign));
      const rim = along(1);
      const opposite = along(-1);
      const out = unit(viewport.project(topWorld), rim, { x: 1, y: 0 });
      rotateHandle(cornerHandles[0], out);
      const rimHandle = putHandle(cornerHandles[0], rim.x + out.x * 17, rim.y + out.y * 17, area);
      const { line, leader, label, handle } = layoutHeight(cylinder, this.topCentre(cylinder), area, [rimHandle]);
      const mid = { x: (rim.x + opposite.x) / 2, y: (rim.y + opposite.y) / 2 };
      const spot = placeLabel(rim, [[30, -LABEL_HEIGHT / 2], [-30 - LABEL_WIDTH, -LABEL_HEIGHT / 2], [30, 34], [-30 - LABEL_WIDTH, 34]],
        area.width, area.height, [...area.obstacles, label, handle, rimHandle]);
      put(labels.length, spot);
      setLeaders([line, leader, [opposite, rim], [mid, leaderEnd(rim, spot)]]);
    },
  },
};

// Sphere, Torus and Coil: arrows on the rim (one per `handles` entry, each along its own radial direction in the plane), their
// dimension labels beside them, and the height arrow for a coil that has a height.
function rimLayout(editSlots) {
  return {
    editSlots,
    cornerHandles: 0,
    topCentre: (feature) => [feature.u, feature.v],
    size: (sketch, area) => LAYOUTS.cylinder.size(sketch, area),
    edit(feature, area) {
      const { right, up } = frameOf(feature.plane);
      const handles = PRIMITIVES[feature.type].handles;
      const centre = planePoint(feature.plane, feature.u, feature.v, 0);
      const screenCentre = viewport.project(centre);
      const radials = [right, up, right.map((c) => -c), up.map((c) => -c)].map((direction) => ({ direction, screen: viewport.screenVector(centre, direction) }));
      const order = [radials.reduce((best, item) => (item.screen.x > best.screen.x ? item : best))];
      order.push(radials.filter((item) => item !== order[0]).reduce((best, item) => (item.screen.y > best.screen.y ? item : best)));
      const placed = [];
      const lines = [];
      handles.forEach((rim, index) => {
        const radial = order[index % order.length].direction;
        const point = viewport.project(centre.map((value, axis) => value + radial[axis] * rim.radius(feature)));
        const out = unit(screenCentre, point, index ? { x: 0, y: 1 } : { x: 1, y: 0 });
        rotateHandle(cornerHandles[index], out);
        const rect = putHandle(cornerHandles[index], point.x + out.x * 17, point.y + out.y * 17, area, placed);
        placed.push(rect);
        lines.push([screenCentre, point]);
        const slot = fieldsOf(feature.type).find((field) => field.key === rim.key)?.slot;
        if (slot) {
          const spot = placeLabel(point, [[30, -LABEL_HEIGHT / 2], [-30 - LABEL_WIDTH, -LABEL_HEIGHT / 2], [30, 34], [-30 - LABEL_WIDTH, 34]], area.width, area.height, [...area.obstacles, ...placed]);
          placed.push(spot);
          put(labels[slot], spot);
          lines.push([point, leaderEnd(point, spot)]);
        }
      });
      if (primitiveHasHeight(feature)) {
        const { line, leader } = layoutHeight(feature, [feature.u, feature.v], area, placed);
        lines.push(line, leader);
      }
      setLeaders(lines);
    },
  };
}
LAYOUTS.sphere = rimLayout(['length']);
LAYOUTS.torus = rimLayout(['length', 'width']);
LAYOUTS.coil = rimLayout(['length', 'height']);

// The option rows of the primitive panel (a Torus's Position; a Coil's type, revolutions, pitch, angle, rotation and section), built
// once per primitive type from its descriptor.
let optionRowsType = null;
function buildOptionRows(type) {
  if (optionRowsType === type) return;
  optionRowsType = type;
  primitiveOptions.replaceChildren(...optionsOf(type).map((option) => {
    const row = document.createElement('div');
    row.className = 'panel-row';
    row.dataset.option = option.key;
    const label = document.createElement('span');
    label.className = 'row-label';
    label.textContent = option.label;
    row.append(label);
    if (option.kind === 'select') {
      const select = document.createElement('select');
      select.id = `panel-option-${option.key}`;
      select.setAttribute('aria-label', option.label);
      for (const value of option.values) select.append(new Option(option.labels[value], value));
      select.addEventListener('change', () => changeOption(option.key, select.value));
      row.append(select);
    } else {
      const field = document.createElement('span');
      field.className = 'field';
      const input = document.createElement('input');
      Object.assign(input, { id: `panel-option-${option.key}`, type: 'number', step: 'any', inputMode: 'decimal' });
      input.dataset.unit = optionUnit(option);
      input.setAttribute('aria-label', option.label);
      input.addEventListener('input', () => changeOption(option.key, input.value));
      const unitText = document.createElement('span');
      unitText.className = 'unit';
      unitText.textContent = option.unit;
      field.append(input, unitText);
      row.append(field);
    }
    return row;
  }));
}
function changeOption(key, value) {
  const state = editor.state;
  if (!state.draft || state.pending || !base) return;
  if (base.type === 'coil' && key === 'coilType') {
    // Keep the coil's shape: fill the value the new type stores from the old type's pair.
    try {
      const span = coilSpan(candidate());
      if (Number.isFinite(span.revolutions)) texts.revolutions = formatMm(span.revolutions);
      if (Number.isFinite(span.pitch) && span.pitch !== 0) texts.pitch = formatMm(Math.abs(span.pitch));
      if (Number.isFinite(span.height) && span.height !== 0) texts.height = formatMm(span.height);
    } catch { /* an incomplete coil keeps its texts */ }
  }
  texts[key] = value;
  void editor.preview(candidate());
  render(editor.state);
}
function renderOptionRows(type, { editing, locked, values }) {
  buildOptionRows(type);
  primitiveOptions.hidden = !optionsOf(type).length;
  for (const option of optionsOf(type)) {
    const row = primitiveOptions.querySelector(`[data-option="${option.key}"]`);
    const control = row.querySelector('select, input');
    row.hidden = !editing || Boolean(option.show && values && !option.show(values));
    setInput(control, editing ? texts[option.key] ?? '' : '');
    control.disabled = locked;
  }
}

// `field`: place the typed value field too. After a viewport frame that did not move the camera it stays where render() (or the
// handler that changed its value) placed it: placing it measures the page (a forced layout), which every drag frame would pay twice.
function positionOverlay({ field = true } = {}) {
  if (viewCube && viewport) viewCube.update(viewport.viewRotation());
  gizmo?.update({ center: historicalEdit ? null : gizmoCentre });
  centerMarker?.update(centerMarkerState);
  centreMarkers?.draw();
  const facing = faceSession ?? (extrudeSession ? extrudeAnchor() : null);
  faceGizmo?.update({ center: historicalEdit ? null : faceGizmoCentre, frame: facing ? frameOf(facing.plane) : null, pushOnly: Boolean(extrudeSession) || Boolean(faceSession?.extraFaces.length) });
  extrudeGizmo2?.update(extrudeSession && !historicalEdit ? extrudeGizmo2State : null);
  edgeLayer?.update(edgeLayerState);
  roundGizmo?.update(roundGizmoState);
  shellGizmo?.update(shellGizmoState);
  gizmoFieldLater = false;
  if (field) renderGizmoField();
  planeGizmo?.update(planeGizmoState);
  if (viewport) placePlaneLabels();
  insertUI?.draw();
  if (!viewport || overlay.hidden || !overlayMode) return;
  const areaBox = container.getBoundingClientRect();
  const relative = (element) => {
    if (element.hidden) return null;
    const box = element.getBoundingClientRect();
    return { left: box.left - areaBox.left, top: box.top - areaBox.top, width: box.width, height: box.height };
  };
  const area = { width: container.clientWidth, height: container.clientHeight, obstacles: [relative(viewControls), relative(panel)].filter(Boolean) };
  if (overlayMode === 'size') {
    const sketch = current().sketch();
    if (sketch) LAYOUTS[activeType].size(sketch, area);
  } else if (shown) {
    LAYOUTS[shown.type].edit(shown, area);
  }
}

try {
  // After every viewport frame. The sketch layer is rebuilt only when the view moved: render() already redraws it for any sketch change
  // (sketchUI.render), and rebuilding it under a resting pointer would drop the hover highlight of the profile beneath it.
  viewport = createViewport(container, ({ moved = true } = {}) => { positionOverlay({ field: moved }); moveMarkers?.draw(); assembleUI?.redraw(); if (moved) sketchUI?.draw(); patternUI?.draw(); formUI?.draw(); createUI?.draw(); if (createUI?.kind === 'hole') renderGizmoField(); inspectUI?.draw(); solidAnalysisUI?.draw(); });
  container.dataset.viewport = 'ready';
  viewCube = createViewCube($('#view-cube'), {
    onSelect: (direction) => viewport.orient(direction),
    onHome: () => viewport.home(),
  });
  viewCube.update(viewport.viewRotation());
  centerMarker = createCenterMarker(container, viewport);
  centreMarkers = createCentreMarkers(container, viewport);
  moveMarkers = createMoveMarkers(container, viewport);
  gizmo = createGizmo(gizmoHost, viewport, {
    onStart(handle) {
      if (canPositionFeature()) {
        const start = candidate();
        if (!isValid(start)) return false;
        letGoGizmoField();
        positionFieldHandle = `${handle.type}-${handle.axis}`;
        positionDrag = { start };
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
        base = withPosition(base, { u: next.u, v: next.v, lift: liftOf(next) });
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
      dragPreviewTimer = setTimeout(() => {
        dragPreviewTimer = 0;
        if (moveSession?.drag && editor.state.draft && !editor.state.pending) void editor.preview(candidateMove());
      }, DRAG_SETTLE_MS);
    },
    onEnd(_handle, { cancelled } = {}) {
      if (positionDrag) {
        positionDrag = null;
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
  });

  faceGizmo = createFaceGizmo(faceGizmoHost, viewport, {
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
  });
  extrudeGizmo2 = createProfileExtrudeGizmo(container, viewport, {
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
  });
  edgeLayer = createEdgeLayer(edgeLayerHost, viewport);
  // Dragging a jointed component moves it along its joint's free motion (assemble-ui.js); this press listener runs before the
  // selection gesture, and a press that does not move is handed back as a normal selection click.
  container.addEventListener('pointerdown', (event) => {
    if (event.target !== viewport.canvas || !assembleUI || !pickingAllowed(editor.state) || !editor.state.mesh) return;
    if (assembleUI.dragStart(event)) event.stopImmediatePropagation();
  }, true);
  window.addEventListener('pointermove', (event) => { if (assembleUI?.dragMove(event)) event.stopPropagation(); }, true);
  window.addEventListener('pointerup', (event) => { void assembleUI?.dragEnd(event); }, true);
  window.addEventListener('pointercancel', () => { assembleUI?.dragCancel(); }, true);
  selectUI = createSelectUI({
    container, canvas: viewport.canvas, bar: selectMenu, trigger: selectMenuButton, box: $('#select-box'),
    allowed: () => pickingAllowed(editor.state),
    onClick: onSelectClick, onBox: onSelectBox, onOptions: () => { cycleMemory = null; render(editor.state); }, onClear: () => clearAllSelection(),
  });
  roundGizmo = createRoundGizmo(roundGizmoHost, viewport, {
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
  });
  shellGizmo = createShellGizmo(shellGizmoHost, viewport, {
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
  });
  // Typed handles: one pill / field for the Move gizmo (Move/Copy and a new primitive's position), Fillet / Chamfer, Shell and the
  // face gizmo (Press Pull's push and tilts, face Extrude's distance and taper, the construction plane's number).
  gizmoField = createGizmoField(container, { onInput: typedGizmoField, onTab: tabGizmoField, onFocus: () => { turnedFieldEdit = null; }, before: $('#box-panel'),
    avoid: '#move-panel, #box-panel, #round-panel, #shell-panel, #extrude-panel, #plane-panel, #view-controls, #select-modes, #doc-banner, #nav-bar, #dimensions .dim-label, #dimensions .handle, #extrude-label-2, #extrude-gizmo-2 [data-handle]' });
  planeGizmo = createFaceGizmo(planeGizmoHost, viewport, {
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
  });
} catch (error) {
  viewportError = `Viewport failed: ${error.message}`;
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
  autoFillet = !autoFillet;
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

// What the geometry engine's lifecycle tells the user (kernel-client.js): a restart after a crash, single-threaded mode (once).
const SINGLE_THREAD_TEXT = {
  isolation: 'The geometry engine is running single-threaded, so it is slower: this page is not cross-origin isolated, which the multi-threaded engine needs.',
  fallback: 'The geometry engine is running single-threaded, so it is slower: the multi-threaded engine could not start in this browser.',
};
let singleThreadNoted = false;

// ---- Documents (document tabs) --------------------------------------------------------------------------------------
// Several projects can be open at once, one per tab (Fusion's document tabs; documents.js has the order and its rules,
// project-ui.js the tab strip and the File commands). Every open document has its own editor (Undo/Redo, the timeline marker)
// and its own geometry engine, kept warm while its tab is not shown, so a switch never rebuilds anything: the shown document's
// mesh simply goes to the viewport. A document that is not shown never paints: its editor changes and engine reports reach only
// its tab and its recovery copy (`documentChanged`, `documentKernelState`).
//
// The rest of the app keeps the one `editor` and `kernel` it always had: both forward to the shown document. That keeps every
// module (each holds the references it was built with) untouched, and nothing has to be re-pointed on a switch. What could
// leak across is guarded where it starts: a switch first accepts (or cancels, or refuses) the open command through the command
// flow below, never happens while the shown document is running anything but an Open, and clears the session state (selection,
// hover, notices, Measure and the analyses). Per document it keeps its camera, hidden construction geometry and sketches, and the
// Browser's expanded component nodes (`view`).
const documentList = createDocumentList();
let activeDoc = null;
let documentSerial = 0;
let switching = false;
// The camera of a new document: the start-up view.
let homePose = null;
const KERNEL_METHODS = ['evaluate', 'inspect', 'faceFeature', 'analyze', 'prepareAnalysis', 'endSession', 'cancelAnalysis', 'dropAnalysis', 'cancel', 'stop', 'restart', 'drawView', 'cancelDrawing', 'releaseDrawing'];
const kernel = Object.fromEntries(KERNEL_METHODS.map((name) => [name, (...args) => activeDoc.kernel[name](...args)]));
kernel.dispose = () => { for (const doc of documentList.docs) doc.kernel.dispose(); };
function createDocument() {
  const doc = {
    id: `d${++documentSerial}`, kernel: null, editor: null, kernelState: 'loading', kernelError: '', kernelDetail: {}, readyWaiters: [],
    view: null, fitOnShow: false, restoring: null, restoringSaved: false, restoringStore: null, restoringId: null, engineNotice: '', closed: false, project: null,
    progress: null, progressSince: 0,
  };
  doc.kernel = createKernelClient((state, error, detail) => documentKernelState(doc, state, error, detail), { share: () => storeUI?.geometryShare(doc) ?? null });
  // Only the shown document's progress reaches the status line (noteProgress); another one's Open says nothing until it is shown,
  // and then says how far it is at once (its latest update is kept here until its operation ends: documentChanged).
  const own = createEditor(doc.kernel, (state) => documentChanged(doc, state), {
    onProgress: (update) => {
      if (doc.closed) return;
      const now = performance.now();
      if (!doc.progress) doc.progressSince = now;
      doc.progress = { ...update, at: now };
      patternSpeedupUI?.progress(doc, update);
      if (doc === activeDoc) noteProgress(update);
    },
  });
  // Every committed feature, from any command or module, leaves its values for next time (remembered.js).
  const applyFeature = own.apply;
  own.apply = async (feature, options) => {
    const applied = await applyFeature(feature, options);
    if (applied) { try { rememberCommitted(feature); } catch (error) { console.warn('Idea Foundry: a value could not be remembered', error); } }
    return applied;
  };
  doc.editor = own;
  return doc;
}
// The shown document draws; any other one only updates its tab and its recovery copy.
function documentChanged(doc, state) {
  if (doc.closed) return;
  if (!state.pending) { doc.progress = null; doc.progressSince = 0; patternSpeedupUI?.settled(doc, state); }
  // During a handle drag a new preview of the same command is drawn at the next frame, with the drag (drawDragFrame).
  if (doc === activeDoc) { if (dragFrameFits(state)) scheduleDragRender(); else render(state); return; }
  projectUI?.documentChanged(doc);
  recoveryUI?.observe(doc, state);
  storeUI?.observe(doc, state);
}
// What the geometry engine's lifecycle tells the user (kernel-client.js): a restart after a crash, single-threaded mode (once). A
// document that is not shown keeps its engine's report for when it is; its crash restart is handled the same way.
function documentKernelState(doc, state, error = '', detail = {}) {
  if (doc.closed) return;
  doc.kernelState = state;
  doc.kernelError = error;
  doc.kernelDetail = detail;
  if (state === 'ready' || state === 'error') for (const resolve of doc.readyWaiters.splice(0)) resolve(state === 'ready');
  const restartedText = detail.restarted === 'crash' ? 'The geometry engine stopped unexpectedly and was restarted. The model on screen is unchanged.' : 'The geometry engine was restarted, and the shapes kept on this computer were cleared. The model on screen is unchanged.';
  // The request the crash interrupted said it was restarting; it has.
  if (state === 'ready' && detail.restarted && doc.editor?.state.error === CRASHED) doc.editor.dismissError?.();
  if (doc !== activeDoc) {
    if (state === 'ready' && detail.restarted) doc.engineNotice = detail.restarted === 'crash' ? 'The geometry engine of this document stopped unexpectedly while its tab was in the background and was restarted. The model on screen is unchanged.' : restartedText;
    projectUI?.documentChanged(doc);
    return;
  }
  kernelState = state;
  kernelError = error;
  kernelDetail = detail;
  if (state === 'ready' && detail.restarted) {
    notice = restartedText;
  }
  if (state === 'ready' && detail.single && !singleThreadNoted) { singleThreadNoted = true; if (!notice) notice = SINGLE_THREAD_TEXT[detail.single]; }
  if (editor) render(editor.state);
}
// Resolves true once `doc`'s engine is ready, false if it stops (or the tab closes) first.
function whenReady(doc) {
  if (doc.closed) return Promise.resolve(false);
  if (doc.kernelState === 'ready') return Promise.resolve(true);
  if (doc.kernelState === 'error') return Promise.resolve(false);
  return new Promise((resolve) => { doc.readyWaiters.push(resolve); });
}
// A document no tab shows (linked parts build a store project's save in one, parts-ui.js): its own engine and editor, never drawn,
// never in the document list or the recovery copies, and disposed by its user.
const hiddenDocuments = new Set(); // live, for the step reuse switch
function createHiddenDocument() {
  let engine = 'loading';
  const waiters = [];
  // Its engine reads the shapes kept on this computer (a part built before comes back without a rebuild) but never writes any: a
  // part built in the background must not push out the kept shapes of the documents the user has open (geometry-cache.js).
  const own = createKernelClient((next) => { engine = next; if (next === 'ready' || next === 'error') for (const resolve of waiters.splice(0)) resolve(next === 'ready'); }, { cacheWrites: false });
  const hidden = createEditor(own, () => {});
  const handle = {
    editor: hidden, kernel: own,
    ready: () => (engine === 'ready' ? Promise.resolve(true) : engine === 'error' ? Promise.resolve(false) : new Promise((resolve) => waiters.push(resolve))),
    stop() { hidden.abort(); },
    dispose() { hiddenDocuments.delete(handle); own.dispose(); for (const resolve of waiters.splice(0)) resolve(false); },
  };
  hiddenDocuments.add(handle);
  return handle;
}
// The page's first document: its engine starts now, as the one engine always did; it is shown once the rest of the app exists.
const firstDocument = createDocument();
const EDITOR_METHODS = Object.keys(firstDocument.editor).filter((key) => key !== 'state');
const editorFacade = Object.defineProperty(Object.fromEntries(EDITOR_METHODS.map((name) => [name, (...args) => activeDoc.editor[name](...args)])), 'state', { get: () => activeDoc.editor.state, enumerable: true });

// Long operations (editor.js abort): the status line says what is running and that Esc stops it; a Stop button joins it once the
// operation has run for STOP_DELAY_MS (quick ones never flash it). Restart appears when the engine is in an error state Restart can fix.
const stopButton = $('#kernel-stop');
const restartButton = $('#kernel-restart');
const STOP_DELAY_MS = 1000;
const OPERATION_TEXT = { rebuild: 'Rebuilding from scratch', undo: 'Undoing', redo: 'Redoing', marker: 'Moving the timeline marker', rename: 'Renaming', suppress: 'Suppressing', unsuppress: 'Unsuppressing', delete: 'Deleting', parameters: 'Applying the parameter change', change: 'Rebuilding the model', apply: 'Applying', open: 'Opening the project', export: 'Exporting' };
const STOPPED_TEXT = { rebuild: 'Rebuild from scratch', undo: 'Undo', redo: 'Redo', marker: 'the timeline marker move', rename: 'Rename', suppress: 'Suppress', unsuppress: 'Unsuppress', delete: 'Delete', parameters: 'the parameter change', change: 'the change', apply: 'applying the command', open: 'opening the project', export: 'the export', preview: 'the preview' };
// How far it is (evaluation-progress.js): `runProgress` is the latest update of the pending operation, `runBegan` when it started.
// An update redraws only the status line (never the whole page), at most every REDRAW_MS; one timer covers what changes by itself
// (the count appearing, a slow step being named).
let runProgress = null, runBegan = 0, runDrawn = 0, runTimer = null, runTimerAt = 0;
// The step's name as the timeline gives it, from the document being built (the editor puts it in the update).
const stepName = (id) => (runProgress?.featureId === id ? runProgress.label ?? '' : '');
const pendingText = (state) => {
  const detail = progressDetail(runProgress, { now: performance.now(), began: runBegan, name: stepName });
  return `${OPERATION_TEXT[state.operation] ?? 'Rebuilding the model'}…${detail ? ` ${detail}` : ''} · Esc stops it`;
};
function trackPending(state) {
  const running = Boolean(state.pending && !state.draft && !state.exporting);
  if (running && !runBegan) runBegan = performance.now();
  if (!running) { runBegan = 0; runProgress = null; clearTimeout(runTimer); runTimer = null; }
}
function drawProgress() {
  clearTimeout(runTimer); runTimer = null;
  if (!editor || !runBegan) return;
  const state = editor.state;
  // Only while the status line shows the pending operation: anything else that owns it (an error, a notice) is left alone.
  const hint = statusWritten.pendingHint;
  const shown = hint === null || hint === undefined ? null : pendingText(state) + hint;
  if (shown !== null && status.textContent !== shown) {
    status.textContent = shown; status.title = shown;
    statusWritten = { ...statusWritten, text: shown.trim() };
  }
  runDrawn = performance.now();
  const next = nextDetailChange(runProgress, { now: runDrawn, began: runBegan });
  if (next !== null) { runTimerAt = Math.max(runDrawn + REDRAW_MS, next); runTimer = setTimeout(drawProgress, runTimerAt - runDrawn); }
}
// The Drawing workspace's views computing change only its status words: while the line shows them they are rewritten in place, so
// a sheet of many views keeps its frames for panning and zooming; anything else on the line (an error, a notice) gets a full render.
function drawingStatusChanged() {
  const hint = statusWritten.drawingHint;
  if (!drawingUI?.active || hint === null || hint === undefined) { render(editor.state); return; }
  const text = drawingUI.statusText() + hint;
  if (status.textContent !== text) { status.textContent = text; status.title = text; statusWritten = { ...statusWritten, text: text.trim() }; }
}
function noteProgress(update) {
  if (!runBegan) return;
  const now = performance.now();
  runProgress = { ...update, at: now };
  const due = Math.max(now, runDrawn + REDRAW_MS);
  if (runTimer !== null && runTimerAt <= due) return;
  clearTimeout(runTimer); runTimer = null;
  if (due <= now) drawProgress();
  else { runTimerAt = due; runTimer = setTimeout(drawProgress, due - now); }
}
function loadingText() {
  const { loaded = 0, total = 0 } = kernelDetail.progress ?? {};
  // A compressed download reports fewer bytes than it delivers: then only the amount so far is shown.
  const amount = !loaded ? '' : total >= loaded ? ` ${Math.round((loaded / total) * 100)}%` : ` ${(loaded / 1048576).toFixed(1)} MB`;
  return `${kernelDetail.restarting ? 'Restarting' : 'Loading'} geometry engine…${amount}`;
}
// ---- Messages (messages.js, docs/MESSAGES.md) ------------------------------------
// Every message has one place: the open command's panel (its own lines, drawn by the panels), the canvas notice (failures no
// panel owns, and steps that fail when the timeline is rebuilt) or the status line (information and progress only). render()
// routes them after the panels have drawn themselves; nothing else writes an error into the status line.
let statusWritten = { text: '', state: '' }; // what render() last put in the status line
const canvasNotice = createCanvasNotice($('#canvas-notice'), { above: ['store-notice', 'parts-notice', 'pattern-speedup-note'], avoid: ['drawing-panel'] }); // stacked above their bars, clear of a drawing panel
// The store's and the linked parts' bars keep clear of an open drawing panel too (bar-layout.js); the notice then stacks above them.
createBarLayout(container, { bars: ['store-notice', 'parts-notice'], avoid: ['drawing-panel'], after: () => canvasNotice.place?.() });
// Keys of the notices the user dismissed, per document tab: a dismissal lasts while that failure lasts unchanged (routeMessages
// keys), through commands, edits and tab switches.
const dismissedNotices = new WeakMap();
function noticeDismissed() {
  if (!dismissedNotices.has(activeDoc ?? dismissedNotices)) dismissedNotices.set(activeDoc ?? dismissedNotices, new Set());
  return dismissedNotices.get(activeDoc ?? dismissedNotices);
}
// The input a failure of `command` concerns, when its text tells it (messages.js fieldOf) and the field is on screen.
const MESSAGE_FIELDS = { round: { size: roundSize, size2: roundSize2, end: roundEnd, angle: roundAngle }, shell: { inside: shellInside, outside: shellOutside, thickness: () => (shellInside.closest('[hidden]') ? shellOutside : shellInside) }, extrude: { distance: extrudeDistance, taper: () => $('#extrude-taper') } };
function messageField(command, text) {
  const field = MESSAGE_FIELDS[command]?.[fieldOf(command, text)];
  const element = typeof field === 'function' ? field() : field;
  return element && !element.closest('[hidden]') ? element : null;
}
// What each open command's panel line shows for a state, computed from the state by the same functions the panels draw with (never
// read back from the page), so where a message goes does not depend on which panel happens to draw first.
const roundLineText = (state) => (roundSession ? (commandNote?.kind === 'round' ? commandNote.text : '') || (state.draft?.type === 'round' ? state.error : '') : '');
const shellLineText = (state) => (shellSession ? shellSession.notice || (state.draft?.type === 'shell' && isShell(state.draft) ? state.error : '') : '');
const extrudeLineText = (state) => (extrudeEmpty ? extrudeEmpty.notice ?? '' : extrudeSession ? extrudeOptions.notice || extrudeSession.notice || (state.draft?.type === 'extrude' ? state.error : '') : '');
const moveLineText = (state) => (faceSession ? faceSession.notice || (state.draft?.type === 'face' ? state.error : '') || ''
  : moveSession?.notice || (moveSession && state.draft?.type === 'move' && !alignUI?.owns(state.draft) ? state.error : '') || '');
const combineLineText = (state) => (combineSession ? combineSession.notice || (state.draft?.type === 'combine' && isCombine(state.draft) ? state.error : '') : '');
const planeLineText = (state) => (planeSession && isConstruction(state.draft) ? state.error : '');
const MODULE_LINES = { sketch: () => sketchUI, 'profile-extrude': () => sketchUI, split: () => splitUI, modify: () => modifyUI, form: () => formUI, create: () => createUI,
  align: () => alignUI, assemble: () => assembleUI, pattern: () => patternUI, thread: () => threadUI, insert: () => insertUI,
  asset: () => assetUI, appearance: () => appearanceUI, material: () => materialUI };
function panelLineText(open, state, { editing = false } = {}) {
  switch (open?.kind) {
    case 'tool': case 'edit': return editing ? state.error : '';
    case 'round': return roundLineText(state);
    case 'shell': return shellLineText(state);
    case 'extrude': return extrudeLineText(state);
    case 'move': case 'face': return moveLineText(state);
    case 'combine': return combineLineText(state);
    case 'plane': return planeLineText(state);
    default: return MODULE_LINES[open?.kind]?.()?.panelMessage?.(state) ?? '';
  }
}
// The panel line a blocked start's reason takes over while it shows, for each open command that has one (the line its own messages
// use). Commands without one (Section Analysis, Measure, a sketch, Appearance) leave the reason to the status line.
const FLOW_LINES = { tool: 'box-error', edit: 'box-error', move: 'move-note', face: 'move-note', extrude: 'extrude-error', 'profile-extrude': 'extrude-error',
  round: 'round-error', combine: 'combine-note', shell: 'shell-note', split: 'split-note', modify: 'modify-note', form: 'form-note', create: 'create-note',
  plane: 'plane-error', pattern: 'pattern-note', thread: 'thread-note', align: 'align-note', assemble: 'assemble-note' };
const flowNoteOf = (open) => (open?.panel && FLOW_LINES[open.kind] ? open.panel.querySelector(`#${FLOW_LINES[open.kind]}`) : null);
// The notice's repair: Edit Feature of the failed step it names.
function repairStep(step) {
  const index = editor.state.features.findIndex((feature) => feature.id === step.id);
  if (index < 0 || editor.state.pending || openCommand() || drawingUI?.panelOpen) return;
  if (drawingUI?.active) drawingUI.leave(); // the step is edited in the Design workspace
  editExisting(index);
}
// Dismiss: a failure that belongs to something the user can clear goes; one that lasts (a failed step, the engine) hides until it
// changes.
function dismissNotice(item) {
  if (item.kind === 'editor') editor.dismissError?.();
  else if (item.kind === 'project') fileFailures.dismiss(shownFileFailure);
  else if (item.kind === 'unexpected') unexpectedError = '';
  else if (item.kind === 'refused') refusal = null;
  else noticeDismissed().add(item.key);
  render(editor.state);
}
// The modules' notify(text, failed): information for the status line, or (failed) a refusal for the canvas notice.
function moduleNotify(text, failed = false) {
  if (failed) { refuse(text); return; }
  notice = text; refusal = null;
  render(editor.state);
}
// A refusal (a command's start or an action refused outside any panel) stays until the user does something next: a pointer press
// or a key, or a change of the commands that are open. Looking is not acting: a navigation press (the middle button orbits and pans,
// the view cube, the navigation bar) and the wheel leave it. Neither do presses and keys in the notice itself (its Dismiss and Edit
// act on what they show), Tab and Shift+Tab (the way a keyboard user reaches Dismiss), or a modifier key alone. An interaction that
// ends by itself (a joint drag ends on release) is not a command for this: a refusal raised inside one outlives it, as the user has
// not done anything yet.
function refuse(text) {
  refusal = text ? { text, commands: lastingCommands() } : null;
  if (text) notice = '';
  render(editor.state);
}
const TRANSIENT_COMMANDS = ['jointDrag'];
const lastingCommands = () => runningCommands(TRANSIENT_COMMANDS).join(',');
const LOOKING = '#canvas-notice, #view-cube, #nav-bar';
function userActed(event) {
  if (!refusal) return;
  if (event.type === 'keydown') {
    if (['Shift', 'Control', 'Alt', 'Meta', 'AltGraph', 'CapsLock', 'Tab'].includes(event.key)) return;
    if (document.activeElement instanceof Element && document.activeElement.closest('#canvas-notice')) return;
  }
  if (event.type === 'pointerdown') {
    if (event.button === 1) return;
    if (event.target instanceof Element && event.target.closest(LOOKING)) return;
  }
  refusal = null;
  render(editor.state);
}
// Capture phase: seen before the press or key does anything, so a refusal it raises is the next one, not cleared by it.
window.addEventListener('pointerdown', userActed, true);
window.addEventListener('keydown', userActed, true);
function noteInPanel(kind, text) {
  commandNote = text ? { kind, text } : null;
  render(editor.state);
}
// The command a preview is computed for, in the status line ("Fillet · Updating preview…").
function previewName(state) {
  const open = openCommand(state);
  return open?.name && open.kind !== 'sketch' ? `${open.name} · ` : '';
}

// ---- Busy -----------------------------------------------------------------------
// The engine is working: the status line's text says what runs from the start; once it has run for BUSY_DELAY_MS (a preview that
// takes longer than a moment, Confirming, Undo, a marker move, Open, an export) `data-busy` shows the small spinner too, so quick
// previews never flicker it. `data-state="working"` keeps its meaning (what is on screen is not the exact result yet).
const BUSY_DELAY_MS = 300;
let busySince = 0;
let busyTimer = null;
function syncBusy(busy) {
  if (!busy) {
    busySince = 0;
    clearTimeout(busyTimer);
    busyTimer = null;
    if (status.dataset.busy) delete status.dataset.busy;
    return;
  }
  const now = performance.now();
  if (!busySince) {
    busySince = now;
    busyTimer = setTimeout(() => { busyTimer = null; if (busySince) status.dataset.busy = 'true'; }, BUSY_DELAY_MS);
  } else if (now - busySince >= BUSY_DELAY_MS) status.dataset.busy = 'true';
}
let stopTimer = null;
function syncEngineActions(state) {
  const busy = kernelState === 'ready' && (state.pending || state.previewPending);
  syncBusy(kernelState === 'ready' && Boolean(state.pending || state.previewPending || state.exporting));
  if (!busy) { clearTimeout(stopTimer); stopTimer = null; stopButton.hidden = true; }
  else if (stopButton.hidden && stopTimer === null) stopTimer = setTimeout(() => { stopTimer = null; stopButton.hidden = false; status.dataset.stoppable = 'true'; }, STOP_DELAY_MS);
  restartButton.hidden = !(kernelState === 'error' && kernelDetail.restartable);
  status.dataset.stoppable = String(!stopButton.hidden);
}
// Stop the running operation: nothing is changed (editor.js abort). An open command stays open.
function stopOperation() {
  const stopped = editor.abort();
  if (!stopped) return false;
  notice = `Stopped ${STOPPED_TEXT[stopped] ?? 'the operation'}. Nothing was changed.`;
  render(editor.state);
  return true;
}
function restartKernel() {
  // The restart answers what was waiting with "cancelled"; abort then leaves the editor as it was before those requests.
  kernel.restart();
  editor.abort();
  notice = '';
  unexpectedError = '';
  render(editor.state);
}
// Rebuild from scratch: every step built again on a fresh engine, reading neither the shapes kept on this computer nor shapes shared
// through the project store (kernel-client.js rebuild; geometry-share.js). The model and its history are kept.
function rebuildFromScratch() {
  if (editor.state.pending || editor.state.draft) { notice = 'Finish the current command before rebuilding from scratch.'; render(editor.state); return; }
  activeDoc.kernel.rebuild();
  drawingUI?.rebuilt();
  notice = '';
  void editor.rebuildModel().then((ok) => { if (ok) { notice = 'Rebuilt from scratch: every step was built again here.'; render(editor.state); } });
  render(editor.state);
}
stopButton.addEventListener('click', () => { stopOperation(); });
restartButton.addEventListener('click', restartKernel);
$('#restart-kernel').addEventListener('click', restartKernel);
// Engine > Rebuild Only What Changed (step-reuse-setting.js): either way every engine of the page restarts (every document's, and the
// hidden ones building linked parts), so none keeps checkpoints or kept-shape writes of the other setting.
const stepReuseToggle = $('#step-reuse-toggle');
const showStepReuse = () => stepReuseToggle.setAttribute('aria-checked', String(stepReuseEnabled()));
showStepReuse();
stepReuseToggle.addEventListener('click', () => {
  restartEngines(!stepReuseEnabled(), [...documentList.docs.map((doc) => ({ kernel: doc.kernel, abort: () => doc.editor.abort() })), ...[...hiddenDocuments].map((hidden) => ({ kernel: hidden.kernel, abort: () => hidden.stop() }))]);
  showStepReuse();
  unexpectedError = '';
  notice = stepReuseEnabled() ? 'Rebuild Only What Changed is on.' : 'Rebuild Only What Changed is off: every change now rebuilds every step.';
  render(editor.state);
});
$('#rebuild-from-scratch').addEventListener('click', rebuildFromScratch);

// The last safety net: an error that nothing else handled shows one plain message (the app's own messages keep priority) and is
// logged with its details. Rejections of cancelled or superseded requests are expected and stay quiet; a repeat of the message
// shown is only logged, a few times, so a failure inside a loop cannot flood the page.
const unexpectedSeen = new Map();
const expectedRejection = (reason) => Boolean(reason?.cancelled || reason?.crashed) || /cancelled|superseded/i.test(reason?.message ?? '');
function showUnexpected(reason) {
  const text = (reason instanceof Error ? reason.message : String(reason ?? '')).trim() || 'an unknown error';
  const seen = (unexpectedSeen.get(text) ?? 0) + 1;
  unexpectedSeen.set(text, seen);
  if (seen <= 3) console.error('Idea Foundry: unexpected error', reason);
  const message = `Something went wrong: ${text.replace(/[.\s]+$/, '')}. Your work is unchanged; save it now to be safe.`;
  if (message === unexpectedError) return;
  unexpectedError = message;
  try { if (editor) render(editor.state); } catch (error) { console.error('Idea Foundry: the status line could not be redrawn', error); }
}
window.addEventListener('error', (event) => {
  // Browser noise that is no failure of the app: a ResizeObserver loop notice, and opaque errors of cross-origin scripts.
  if (!event.error && /^(ResizeObserver loop|Script error\.?$)/.test(event.message ?? '')) return;
  showUnexpected(event.error ?? event.message);
});
window.addEventListener('unhandledrejection', (event) => {
  if (expectedRejection(event.reason)) { event.preventDefault(); return; }
  showUnexpected(event.reason);
});

// The timeline strip (tiles, marker, menu, dialogs) is timeline-ui.js. Browser body rows are rebuilt
// only when their content changes, so pointer movement while sizing never replaces a button under the cursor.
function renderBodies(state, override = null) {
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
function placeBodyRows() {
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
function bodyVisibilityAvailable(state = editor.state) {
  return kernelState === 'ready' && !viewportError && !state.pending && !state.draft;
}
function setBodiesHidden(ids, hidden) {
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
function showAllBodies() {
  const state = editor.state;
  if (!bodyVisibilityAvailable(state) || !assemblyOf(state.metadata).hiddenBodies) return false;
  return editor.setMetadata(applyComponentAction(state.metadata, { type: 'showAllBodies' }, state.mesh?.bodies.map(({ id }) => id) ?? []));
}
// V (Fusion's Toggle Visibility): hide the selected bodies. Hidden bodies cannot stay selected, so V only ever hides; show them again
// from their Browser eye, the body menu or Show All Bodies.
function hideSelectedBodies() {
  return setBodiesHidden(selection, true);
}
function renderSelectedRows(subCounts = new Map()) {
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
    row.setAttribute('aria-selected', String(patternUI?.active ? patternUI.session.objects.includes(id) : combineSession || splitUI?.active || modifyUI?.active ? Boolean(role) : shellSession ? shellSession.body === id : solidAnalysisUI?.active ? solidAnalysisUI.selectedBodies().includes(id) : selection.includes(id)));
    if (role) row.dataset.role = role; else delete row.dataset.role;
  });
}

// Read-only hook text for a feature: imported meshes and library geometry carry big arrays, so they are summarised.
const featureForHook = (feature) => (isDisplayFeature(feature) ? { ...feature, image: { ...feature.image, data: feature.image.data.length } } : isAssetFeature(feature) ? { id: feature.id, type: feature.type, name: feature.name, ...(feature.timelineSuppressed ? { timelineSuppressed: true } : {}), ...(feature.type === 'mesh' ? { triangles: feature.triangles.length / 3 } : {}), ...(feature.spec ? { spec: feature.spec } : {}), ...(feature.link ? { link: feature.link } : {}), ...(feature.body ? { body: feature.body } : {}), ...(feature.angle !== undefined ? { angle: feature.angle } : {}), ...(feature.level ? { level: feature.level, tolerance: feature.tolerance } : {}), ...(feature.source ? { source: feature.source } : {}), ...(feature.targets ? { targets: feature.targets } : {}), ...(feature.transform ? { transform: feature.transform } : {}), ...(feature.transforms ? { transforms: feature.transforms } : {}), ...(feature.geometry ? { geometry: feature.geometry.length } : {}) } : feature);

// `drag`: a frame of a live handle drag (drawDragFrame). It draws everything the drag changes (the model, the instant preview or
// exact preview, the handles and the value field, the dragged command's panel, the status line and the read-only data-* hooks)
// and leaves out what a handle drag cannot change (the other panels, the Browser, the timeline, the ribbon's states), which the
// full render at the drag's end (or when the pointer rests) brings up to date.
function render(state, { drag: dragging = false } = {}) {
  tally(dragging ? 'dragFrames' : 'renders');
  gizmoFieldLater = true;
  if (!dragging) fullRendered = renderedShape(state);
  // A blocked start's notice ends with the command it was about, or when the engine changes state.
  if (flowNotice && ((flowNotice.open && openCommand(state)?.id !== flowNotice.open) || flowNotice.engine !== kernelState)) flowNotice = null;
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
  const assembly = assemblyOf(state.metadata);
  const acceptedIds = state.mesh?.bodies.map(({ id }) => id) ?? [];
  const acceptedHidden = hiddenBodySet(assembly, acceptedIds);
  const acceptedView = filterMeshBodies(state.mesh, acceptedHidden);
  const viewOfState = state.mesh && acceptedView !== state.mesh ? { ...state, mesh: acceptedView } : state;
  selectView = { mesh: acceptedView, assembly };
  if (!dragging) {
    solidAnalysisUI?.sync(kernelState !== 'ready' || Boolean(viewportError));
    assetUI?.sync(state, { unavailable: kernelState !== 'ready' || Boolean(viewportError) });
    libraryUI?.sync(state, { unavailable: kernelState !== 'ready' || Boolean(viewportError) });
    partsUI?.sync();
    if (state.documentId !== lastDocumentId) { lastDocumentId = state.documentId; projectNote = ''; unexpectedError = ''; refusal = null; }
    projectUI?.sync(state, { unavailable: kernelState !== 'ready' || Boolean(viewportError) });
    recoveryUI?.observe(activeDoc, state);
    storeUI?.observe(activeDoc, state);
    // A page opened from the library ("Open in New Tab") builds its document from the stored record once the kernel is ready.
    if (libraryOpenPending && libraryUI && kernelState === 'ready' && !state.pending && !state.draft) { libraryOpenPending = false; void libraryUI.openFromUrl(new URLSearchParams(window.location.search)); }
    // Linked components need the library to say whether their source still exists.
    if (!libraryEnsured && libraryUI && kernelState === 'ready' && state.mesh?.bodies.some((body) => body.link && !body.link.kind)) { libraryEnsured = true; void libraryUI.ensure().catch(() => {}); }
    inspectUI?.sync(viewOfState, { unavailable: kernelState !== 'ready' || Boolean(viewportError) });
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
  if (planeSession?.hasDraft && !planeDraft) { planeGizmo?.cancelDrag(); planeSession = null; planeToolState.cancel(); lastLivePlane = null; }
  const planing = Boolean(planeSession);
  const combiningDraft = state.draft?.type === 'combine';
  if (combineSession && !combiningDraft) combineSession = null;
  if (patternUI?.active && !patternDraft) patternUI?.cancel();
  if (moveSession?.phase === 'edit' && !movingDraft) moveSession = null;
  if (faceSession && !facingDraft) { faceSession = null; faceCommand.end(); }
  // A session handed over from a sketch-profile Extrude (beginExtrude `carried`) owns the draft before its first preview replaces it,
  // while the draft is still the stored step it reopened (a sketch-profile Extrude).
  if (extrudeSession && !extrudingDraft && !(extrudeSession.handover && state.draft)) { extrudeSession = null; extrudeCommand.end(); }
  if (roundSession && !roundingDraft) { roundGizmo?.cancelDrag(); roundSession = null; roundPacer.cancel(); roundProxyMemo.clear(); autoFilletDismissed = selectionKey(selectedEdgeKeys); }
  if (shellSession && !shellingDraft) { shellGizmo?.cancelDrag(); shellSession = null; shellCommand.end(); }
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
  selection = selection.filter((id) => bodyIds.includes(id));
  // Nor can its faces, edges or vertices, selected or under the pointer (hidden-pick.js), whatever command is open.
  ({ faces: selectedKeys, edges: selectedEdgeKeys, vertices: selectedVertexKeys } = pickableSelection({ faces: selectedKeys, edges: selectedEdgeKeys, vertices: selectedVertexKeys }, acceptedHidden));
  if (!bodyPickable(acceptedHidden, keyBody(preselectKey))) preselectKey = null;
  if (!bodyPickable(acceptedHidden, keyBody(preselectEdgeKey))) preselectEdgeKey = null;
  // Reference geometry that rolled out of the model (future, suppressed or broken) can no longer be selected.
  if (selectedPlaneId && !geometryFeatures(state).some((feature) => feature.id === selectedPlaneId)) selectedPlaneId = null;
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
  const instant = rounding ? roundInstant(state) : facingEdit ? faceInstant(state) : extrudingEdit ? extrudeInstant(state) : editing ? primitiveInstant(state) : sketchDraft ? profileInstant(state) : shelling ? shellInstant(state) : creating ? holeInstant(state) : null;
  profileShown = instant?.kind === 'profile-extrude';
  if (!sketchDraft) profileCommand.end();
  const mesh = instant ? instant.shown : extrudePick?.mesh ? extrudePick.mesh : modifying ? modifyView.mesh : splitting ? splitView.mesh : panelUI ? formView.mesh : shelling ? shellMesh : threading ? threadUI.visibleMesh() : combining ? (previewShown ? state.previewMesh : inputMesh) : pattering ? patternUI.visibleMesh() : (state.previewFeature ? state.previewMesh : state.mesh);
  const fx = planing ? planeEffects(state, mesh) : null;
  // On-canvas handles are drawn in the feature's own frame; a Move after it carries the body
  // elsewhere, so such a feature is edited from the panel fields alone.
  const movedLater = editing && state.draftIndex !== null && movedLaterIn(state, state.draftIndex);
  // A Move, face edit or Extrude whose body later steps touch again is edited from its panel fields:
  // its gizmo would sit where the body was at that step, not where the finished model shows it.
  const historical = Boolean(state.draft) && state.draftIndex !== null && touchedLater(state, state.draftIndex, state.draft);
  historicalEdit = historical;
  positionable = editing && !movedLater;
  shown = editing && !movedLater ? (state.previewFeature || (isValid(state.draftResolved) ? state.draftResolved : null)) : null;
  const sizing = phase === 'size';
  overlayMode = sizing ? 'size' : shown ? 'edit' : null;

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
    displayedMesh = viewMesh;
    // Read-only hook: the ids of the bodies drawn (hidden ones are not), in model order.
    container.dataset.shownBodies = (viewMesh?.bodies ?? []).map(({ id }) => id).join(',');
    highlighted = undefined; // face triangles move with the mesh
    selectionSignature = undefined;
  }
  viewport?.setInstantPreview(instant && viewMesh ? instant.proxy : null);
  viewport?.setGhost(creating && createUI.kind === 'hole' ? createUI.ghost() : null);
  viewport?.setBodyPickMesh(bodyPickSource ?? null);
  viewport?.setDraft(editing || movingEdit || facingEdit || extrudingEdit || rounding || combining || shelling || splitting || modifying || forming || creating || (aligning && Boolean(state.draft)) || (isAssemblyFeature(state.draft) && Boolean(state.previewFeature)));
  viewport?.setSelectedBodies(aligning ? alignUI.selectedBodies() : assembling ? assembleUI.selectedBodies() : modifying ? modifyUI.targetBodies() : splitting ? splitUI.targetBodies() : combining ? [combineSession.target].filter(Boolean) : pattering ? patternUI.session.objects : creating ? createUI.selectedBodies() : measuring ? inspectUI.selectedBodies() : solidAnalysisUI?.active ? solidAnalysisUI.selectedBodies() : libraryUI?.active ? libraryUI.selectedBodies() : selection, splitting ? splitUI.toolBodies() : combining ? combineSession.tools : []);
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
    highlighted = key;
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
  if (selectedFaces.length !== selectedKeys.length) selectedKeys = selectedFaces.map(faceKey);
  const shownSelection = selecting ? selectedFaces : [];
  // While a round is open, the faces it made are tinted on the model being shown.
  const roundTint = rounding ? (viewMesh?.faces ?? []).filter((face) => face.round && face.round === state.draft.id) : [];
  const tinted = threading ? threadUI.selectedFaces(viewMesh) : roundTint.length ? roundTint : shownSelection;
  const tintShown = fx ? fx.tint : tinted;
  const componentBodyMap = new Map(componentRows(assembly, bodyIds).map((row) => [row.id, row.bodies]));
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
    selectionSignature = signature;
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
  if (selecting && selectedEdgeKeys.some((key) => !edgeByKey.has(key))) selectedEdgeKeys = selectedEdgeKeys.filter((key) => edgeByKey.has(key));
  const shownEdges = selecting ? selectedEdgeKeys.map((key) => edgeByKey.get(key)) : [];
  // Vertices and components live only on the idle accepted model: a running command clears them (as it consumes faces and edges), and
  // one that no longer exists, or a component whose bodies are no longer all selected, drops out.
  const vertexByKey = new Map(vertexRecords(acceptedView).map((vertex) => [vertex.key, vertex]));
  if (Boolean(sketchUI?.active) || phase !== 'idle' || state.draft || moveSession || faceSession || extrudeSession || extrudeEmpty || roundSession || combineSession || shellSession || splitUI?.active || modifyUI?.active || formUI?.active || createUI?.active || planeSession) {
    selectedVertexKeys = []; selectedComponentIds = []; selectedSketchKeys = []; preselectOther = null;
  } else {
    if (selectedVertexKeys.some((key) => !vertexByKey.has(key))) selectedVertexKeys = selectedVertexKeys.filter((key) => vertexByKey.has(key));
    selectedComponentIds = selectedComponentIds.filter((id) => (componentBodyMap.get(id) ?? []).length && componentBodyMap.get(id).every((body) => selection.includes(body)));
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
    armedEdges = selecting && !roundButton.disabled ? armedFillet(shownEdges) : null;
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
    // Measure is read-only, so it never touches a pending edit: while one is open the command is simply unavailable.
    // Fusion runs Measure inside another command; here it cannot, so it never ends one: unavailable while another command is open.
    const cannotMeasure = unavailable || !(bodyIds.length || visibleSketchContent(state) || measuring) || state.pending || toolOn || Boolean(state.draft) || ((moving || extrudeWaiting) && !measuring);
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
      owners: state.features.map((feature) => featureOwners(feature, assembly, acceptedIds)),
    });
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
  if (rounding || !selecting) armedEdges = null;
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
    inspectUI?.render(viewOfState);
    renderAnalysis();
    componentUI?.render({ unavailable });
    placeBodyRows();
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
  if (refusal && refusal.commands !== lastingCommands()) refusal = null;
  if (commandNote?.kind === 'round' && !roundSession) commandNote = null;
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
  const hint = (editing || movingEdit || facingEdit || extrudingEdit || rounding || combining || shelling || splitting || modifying || forming || creating || planing ? `${historical ? ' · later steps move this body: edit the values in the panel' : ''} · Enter: OK · Esc: Cancel` : '')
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
  statusWritten = { text: status.textContent.trim(), state: status.dataset.state, pendingHint: pendingShown ? hint : null, drawingHint: drawingWords !== null && status.textContent === drawingWords ? hint : null };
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
  if (featuresHook.features !== state.features) featuresHook = { features: state.features, text: state.features.length ? JSON.stringify(state.features.map(featureForHook)) : null };
  setData('features', featuresHook.text);
  setData('timelinePosition', state.features.length ? timelinePosition : null);
  setData('featureStates', state.featureStates?.length ? JSON.stringify(state.featureStates) : null);
  setData('previewFeature', state.previewFeature ? JSON.stringify(featureForHook(state.previewFeature)) : null);
  setData('previewVolume', state.previewFeature ? state.previewMesh?.volume ?? 0 : null);
  setData('previewBodyVolumes', state.previewFeature ? JSON.stringify((state.previewMesh?.bodies ?? []).map(({ id, volume }) => [id, volume])) : null);
  setData('previewBodies', state.previewFeature ? state.previewMesh?.bodies.length ?? 0 : null);
  // Read-only test hooks for Move/Copy: selection, the live Move draft, and per-body bounds on screen.
  setData('openCommand', openNow?.kind ?? null); // the open command's kind (main.js openCommand), for message-place tests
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
  setData('assembly', JSON.stringify({ components: assembly.components.map(({ id, name, parent, hidden, color, grounded }) => ({ id, name, parent, hidden, color, ...(grounded ? { grounded } : {}) })), owners: assembly.owners, ...(assembly.hiddenBodies ? { hiddenBodies: assembly.hiddenBodies } : {}) }));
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
    if (selectedSketchKeys.some((key) => !curveKeys.has(key))) selectedSketchKeys = selectedSketchKeys.filter((key) => curveKeys.has(key));
  }
  // Everything above that the pointer's hover does not change, for renderHover (here and on its own from the hover handlers).
  hoverContext = {
    state, mesh: displayedMesh, picking, selecting, meshFaces, acceptedView, componentBodyMap, fx, tintShown, edgeByKey, vertexByKey, edgeBase,
    idleTint: !(extrudeTinting || modifying || splitting || panelUI || pattering || shelling),
    // The empty Extrude pre-selects the flat face a click would extrude, through the same narrow hover path.
    extrudeWaiting,
    selection, selectedKeys, selectedEdgeKeys, selectedVertexKeys, selectedComponentIds, selectedSketchKeys,
  };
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
    quickCommands.isolate.disabled = !picking || !visibility || !selection.length || selection.length >= shown;
    quickCommands.showAll.disabled = !visibility || !assemblyOf(state.metadata).hiddenBodies;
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

// The one Extrude panel, for every kind of pick: its Profile chip says what is picked (data-pick: none, profiles, curves or faces) and
// × clears it; with nothing picked only the chip and its prompt show. A sketch-profile Extrude fills its fields itself (sketch-ui.js);
// a face Extrude's side-1 push arrow is the face gizmo without the tilt arcs, side 2 has its own arrow.
function renderExtrude(state, { unavailable, extrudingEdit, historical = false }) {
  const profilePick = sketchUI?.extrudeOptions ? sketchUI.extrusionPick : null;
  const { pick, text } = extrudePickOf({ empty: Boolean(extrudeEmpty), profile: profilePick, faces: extrudeSession ? 1 + extrudeSession.extraFaces.length : 0, mixed: extrudeSession?.profiles.length ?? 0 });
  extrudePanel.hidden = !pick;
  if (pick && extrudePanel.dataset.pick !== pick) extrudePanel.dataset.pick = pick;
  if (extrudeProfile.textContent !== text) extrudeProfile.textContent = text;
  extrudeProfile.dataset.active = String(pick === 'none');
  extrudeProfile.disabled = pick !== 'none';
  extrudeProfileClear.hidden = !pick || pick === 'none' || state.draftIndex !== null;
  extrudeProfileClear.disabled = Boolean(state.pending);
  extrudePrompt.hidden = pick !== 'none';
  extrudePrompt.textContent = pick === 'none' ? `${EXTRUDE_EMPTY_PROMPT}.` : '';
  if (extrudeEmpty) notice = extrudeEmptyStatus();
  renderExtrudeObjects(state);
  // The sketch-profile Extrude owns Distance, Operation, the note and OK while it runs (sketch-ui.js refresh).
  if (profilePick) { extrudeGizmo2State = null; extrudeGizmo2?.update(null); return; }
  const locked = !extrudingEdit || state.pending || unavailable;
  setInput(extrudeDistance, extrudingEdit ? extrudeSession.texts.distance : '');
  extrudeDistance.readOnly = locked || Boolean(extrudeSession?.drag);
  extrudeDistance.setAttribute('aria-invalid', String(Boolean(state.error) && extrudingEdit));
  extrudeOperation.value = extrudeSession?.operation ?? 'join';
  extrudeOperation.disabled = locked;
  extrudeOk.disabled = locked;
  const extrudeMessage = extrudeLineText(state);
  showPanelMessage(extrudeError, extrudeMessage, { command: 'extrude', ok: extrudeOk, field: messageField('extrude', extrudeMessage) });
  if (!extrudeSession) { extrudeGizmo2State = null; extrudeGizmo2?.update(null); return; }
  extrudeOptions.render({ disabled: locked });
  const edit = extrudingEdit ? candidateExtrude() : null;
  const anchor = extrudeAnchor();
  const { normal } = frameOf(anchor.plane);
  if (edit && isFaceValid(edit)) extrudeSession.shown = edit;
  const shown = extrudeSession.shown;
  const start = shown ? faceExtrudeStart(shown) : 0;
  const arrows = shown && !extrudeOptions.picking ? extrusionArrows(shown, start) : [];
  extrudeSession.arrow = arrows.find((arrow) => arrow.side === 1) ?? null;
  extrudeSession.arrow2 = arrows.find((arrow) => arrow.side === 2) ?? null;
  const at = (height) => anchor.pivot.map((value, axis) => value + normal[axis] * height);
  faceGizmoCentre = extrudeSession.arrow ? at(extrudeSession.arrow.height) : shown ? null : faceGizmoCentre ?? [...anchor.pivot];
  if (historical || !faceGizmoCentre) faceGizmo?.update({ center: null, frame: null });
  else faceGizmo?.update({ center: faceGizmoCentre, frame: frameOf(anchor.plane), pushOnly: true, disabled: state.pending || unavailable, taper: extrudeSession.arrow ? extrudeOptions.texts.taper : undefined, fieldAt: extrudeSession.fieldHandle ?? null });
  const second = extrudeSession.arrow2;
  extrudeGizmo2State = second ? { anchor: at(start), normal: normal.map((c) => -c), distance: start - second.height, value: second.value, scale: second.scale,
    raw: second.key === 'distance' ? extrudeSession.texts.distance : extrudeOptions.texts.distance2, taper: extrudeOptions.texts[extrudeOptions.texts.direction === 'two' ? 'taper2' : 'taper'], disabled: locked } : null;
  extrudeGizmo2?.update(historical ? null : extrudeGizmo2State);
  renderGizmoField();
}
// Height of a face extrude's start above its face, at the pivot (Offset, or where a From Object plane crosses the normal).
function faceExtrudeStart(feature) {
  if (feature.start?.type === 'offset') return Number.isFinite(feature.start.offset) ? feature.start.offset : 0;
  if (feature.start?.type !== 'object') return 0;
  const object = feature.start.object;
  const plane = object?.kind === 'plane' ? editor.state.draftResolved?.start?.object?.plane
    : object?.kind === 'face' ? extrudeSession?.inputMesh?.faces.find((face) => face.body === object.body && face.index === object.index)?.plane : null;
  const anchor = extrudeAnchor();
  return plane ? heightOnPlane(anchor.pivot, frameOf(anchor.plane).normal, plane) ?? 0 : 0;
}
function previewFaceExtrude() {
  if (!extrudeSession || !editor.state.draft || editor.state.pending) return;
  // While an object field waits for its pick there is nothing new to build.
  if (extrudeOptions.picking && !extrudeOptions.texts[extrudeOptions.picking]) { render(editor.state); return; }
  void requestFaceExtrude();
}
// The exact preview of the face Extrude. A mixed one whose Objects are still the default has them worked out by the kernel with
// every preview, as a sketch-profile Extrude has: the faces' own bodies, then the shown bodies its tools reach.
// The request that works the Objects out is kept on the session (extrude-infer.js recordInference), so that OK waits for it
// (settleInferredObjects).
const inferredObjects = (session, feature) => Boolean(session.profiles.length) && session.autoTargets && TARGET_OPERATIONS.includes(feature.operation);
const inferenceKey = (feature) => { const { targets: _targets, ...rest } = feature; return JSON.stringify(rest); };
function requestFaceExtrude() {
  const session = extrudeSession;
  const feature = candidateExtrude();
  if (!inferredObjects(session, feature)) return editor.preview(feature);
  const promise = editor.preview(feature, { inferProfileOperation: feature.id, keepOperation: true, inferTargets: { hidden: hiddenExtrudeBodies() } }).then((ok) => {
    const shown = editor.state.previewFeature;
    if (ok && extrudeSession === session && session.autoTargets && shown?.id === feature.id && Array.isArray(shown.targets)) { session.targets = [...shown.targets]; render(editor.state); }
    return ok;
  });
  return recordInference(session, inferenceKey(feature), promise);
}
// OK on a mix whose Objects are still the default: the list must be the one worked out for the candidate being committed, not one
// left from before the last pick (a profile that reaches another body). Waits for the inferring preview of the current candidate
// (extrude-infer.js settleInference: asking for it when none is on its way or the last one came back false, again if the candidate
// changed meanwhile). False when the session ended or the preview failed (its message is shown): nothing is committed then, as a
// sketch-profile Extrude commits only after its preview; the next OK asks again.
const settleInferredObjects = (session) => settleInference(session, {
  key: () => { const feature = candidateExtrude(); return inferredObjects(session, feature) ? inferenceKey(feature) : null; },
  request: () => requestFaceExtrude(),
  alive: () => extrudeSession === session && Boolean(editor.state.draft) && !editor.state.pending,
});
const hiddenExtrudeBodies = () => { const ids = [...new Set([...(editor.state.mesh?.bodies ?? []), ...(extrudeSession?.inputMesh?.bodies ?? []), ...(sketchUI?.extrudeInputMesh?.bodies ?? [])].map(({ id }) => id))]; return [...hiddenBodySet(assemblyOf(editor.state.metadata), ids)]; };
function faceExtrudeOptionChanged(name) {
  if (!extrudeSession || !editor.state.draft || editor.state.pending) { render(editor.state); return; }
  const value = toNumber(extrudeSession.texts.distance);
  if (name === 'direction' && Number.isFinite(value) && distanceForDirection(extrudeOptions.texts.direction, value) !== value) extrudeSession.texts.distance = formatMm(distanceForDirection(extrudeOptions.texts.direction, value));
  if (name === 'extent' && extrudeOptions.texts.extent === 'all' && Number.isFinite(value)) extrudeOptions.setText('flip', value < 0);
  if (name === 'notice' || name === 'picking') { render(editor.state); return; }
  followSign();
  previewFaceExtrude();
}
// The Objects row: shown for Join, Cut and Intersect, with the number of participating bodies ('All' for a step made before the
// list existed) and their names in its tooltip; the read-only hooks data-extrude-targets (JSON list or null) and
// data-extrude-objects ('picking' while it takes clicks) on the app container.
function renderExtrudeObjects(state) {
  const open = extrudeTargetsOf();
  const shown = Boolean(open) && TARGET_OPERATIONS.includes(open.operation);
  // To Object / From Object picking takes the canvas from Objects.
  if (!shown || extrudePickSession()) extrudeObjectsPicking = false;
  extrudeObjectsRow.hidden = !shown;
  const text = shown ? targetsText(open.targets) : '';
  if (extrudeObjects.textContent !== text) extrudeObjects.textContent = text;
  extrudeObjects.dataset.active = String(extrudeObjectsPicking);
  extrudeObjects.setAttribute('aria-pressed', String(extrudeObjectsPicking));
  extrudeObjects.disabled = !shown || Boolean(state.pending);
  const names = shown && open.targets ? open.targets.map((id) => bodyName(state, id)).join(', ') : '';
  extrudeObjects.title = shown ? `${open.targets ? (names || 'No body') : 'Every body the extrusion reaches'}. Click, then click bodies on the canvas or in the Browser to add or remove them.` : '';
  const hook = open ? JSON.stringify(open.targets ?? null) : '';
  if (container.dataset.extrudeTargets !== hook) { if (open) container.dataset.extrudeTargets = hook; else delete container.dataset.extrudeTargets; }
  if (extrudeObjectsPicking) container.dataset.extrudeObjects = 'picking'; else delete container.dataset.extrudeObjects;
}
// The Extrude whose object field is waiting for a canvas pick (sketch profile or face), with the model before it.
function extrudePickSession() {
  const profile = sketchUI?.extrudeOptions;
  if (profile?.picking) return { options: profile, mesh: sketchUI.extrudeInputMesh };
  if (extrudeSession && extrudeOptions.picking) return { options: extrudeOptions, mesh: extrudeSession.inputMesh };
  return null;
}
// A click on an origin plane, a construction plane or an exact face of the model before the extrude.
function pickExtrudeObject(event) {
  const session = extrudePickSession();
  if (!session || !viewport) return false;
  // A face of the model under the pointer wins over the (enlarged) origin and construction planes behind or in front of it,
  // unless Shift is held: then a plane patch under the pointer wins (one a body covers can still be picked).
  const face = viewport.patchesFirst() && viewport.pickSplitTool(event.clientX, event.clientY) ? null : viewport.pickFace(event.clientX, event.clientY);
  const pick = face ? { kind: 'face', face } : viewport.pickSplitTool(event.clientX, event.clientY);
  if (!pick) return true;
  session.options.pick(pick.kind === 'face' ? { kind: 'face', face: pick.face } : { kind: 'plane', ref: pick.kind === 'origin' ? { origin: pick.name } : { construction: pick.id } });
  render(editor.state);
  return true;
}
// The exact face records of the model before the extrude that the session extrudes (a face may be several records), and the
// one under the pointer.
function extrudeFaceRecords(session) {
  const faces = session?.inputMesh?.faces ?? [];
  return extrudeFaceList(session ?? {}).flatMap((entry) => faces.filter((face) => face.body === entry.body &&
    (entry.faceRef ? face.index === entry.faceRef.index : JSON.stringify(face.plane) === JSON.stringify(entry.plane))));
}
// A face Extrude pre-selects the face under the pointer on the model before it; over a sketch profile it takes (`data-mix`), only when a
// click there would take the face (extrudeFaceFirst). `event`: a pointer event, or its position, target and Shift.
function extrudeHoverAt(event) {
  const navigating = Boolean(event.buttons);
  const overProfile = event.target instanceof Element && event.target.hasAttribute('data-mix');
  const face = navigating || !extrudeSession.inputMesh || editor.state.pending || (overProfile && !extrudeFaceFirst(event, sketchUI?.profilePlane(event.target))) ? null : viewport.pickInputFace(event.clientX, event.clientY);
  const hover = face?.plane ? { body: face.body, index: face.index } : null;
  if (JSON.stringify(hover) !== JSON.stringify(extrudeSession.hover)) { extrudeSession.hover = hover; render(editor.state); }
}
// The face Extrude's hover again where the pointer rests, after what a click there takes changed with no pointer move: a profile
// toggled (extrudeFaceFirst counts the profiles) or the model before the step arrived. (The sketch layer redoes its own profile
// hover when extrudeMix.state changes, sketch-ui.js.)
function rehoverExtrude() {
  if (!extrudeSession || extrudePickSession() || !lastPointer.inside) return;
  const target = document.elementFromPoint(lastPointer.x, lastPointer.y);
  if (target !== viewport?.canvas && !target?.closest?.('#sketch-layer')) return;
  extrudeHoverAt({ clientX: lastPointer.x, clientY: lastPointer.y, shiftKey: lastPointer.shift, buttons: 0, target });
}
const extrudeHoverRecord = (session) => (session?.hover && session.inputMesh ? session.inputMesh.faces.find((face) => face.body === session.hover.body && face.index === session.hover.index) ?? null : null);
// Inside a face Extrude a click on a flat face of the model before the extrude adds it to the extrude, or removes it again
// (the last face stays). Removing the first face moves the gizmo to the next one.
// A face clicked before the model the Extrude picks on (the model before the step, editor.inputMesh) has come: nothing can be
// picked yet, and the panel's line says so (a click on empty space still changes nothing). A click during a commit is not
// answered here: the status line says the Extrude is being confirmed, and the panel closes with it.
const EXTRUDE_INPUT_LOADING = 'The model before this Extrude is still loading: click the face again in a moment.';
function extrudePickFace(event) {
  const session = extrudeSession;
  if (!session || !editor.state.draft || editor.state.pending || session.drag) return;
  if (!session.inputMesh) {
    if (viewport.pickFace(event.clientX, event.clientY)) { session.notice = EXTRUDE_INPUT_LOADING; render(editor.state); }
    return;
  }
  const face = viewport.pickInputFace(event.clientX, event.clientY);
  if (!face) return;
  if (!face.plane) { session.notice = 'Only flat faces can be extruded.'; render(editor.state); return; }
  const entry = flatFaceEntry(face, session.inputMesh, true);
  const faces = extrudeFaceList(session);
  const at = faces.findIndex((other) => sameExtrudeFace(other, entry));
  // The last face of a mixed Extrude taken away: its profiles go on as a sketch-profile Extrude.
  if (at >= 0 && faces.length === 1 && session.profiles.length) { extrudeProfilesOnly(); return; }
  if (at >= 0 && faces.length === 1) { session.notice = 'An extrude needs at least one face.'; render(editor.state); return; }
  const next = at >= 0 ? faces.filter((_, index) => index !== at) : [...faces, entry];
  const [first, ...rest] = next;
  if (at === 0) {
    Object.assign(session, { body: first.body, plane: first.plane, pivot: [...first.pivot], faceRef: first.faceRef ? structuredClone(first.faceRef) : undefined, shown: null, arrow: null, arrow2: null });
    faceGizmoCentre = null;
  }
  session.extraFaces = structuredClone(rest);
  // Objects follow the faces while they are the default; a list the user picked gains the body of a newly added face.
  if (session.autoTargets) session.targets = session.profiles.length ? [...new Set([...extrudeBodies(session), ...(session.targets ?? [])])] : extrudeBodies(session);
  else if (session.targets && at < 0 && !session.targets.includes(entry.body)) session.targets = [...session.targets, entry.body];
  session.notice = '';
  previewFaceExtrude();
  render(editor.state);
}
// ---- Sketch profiles and faces in one Extrude (extrude.js isMixedExtrude) ----------------------------------------------------
// Inside a face Extrude a click on a closed profile of a shown sketch before the step adds it, a click on a picked one removes it
// (sketch-ui.js draws them and routes the click here; a sketch made after the step takes no clicks, so they reach the model). The profiles come from one sketch, as in a sketch-profile Extrude: once one is picked, only that
// sketch's profiles take clicks. The last profile taken away leaves the face Extrude it was.
function extrudeToggleProfile(sketchId, key) {
  const session = extrudeSession;
  if (!session || !editor.state.draft || editor.state.pending || session.drag || extrudeOptions.picking) return;
  if (session.sketch && session.sketch !== sketchId) return;
  // Only a sketch before the step (sketch-ui.js offers no other; a later one is built on this step's result).
  if (!profileSketchesBefore(editor.state).includes(sketchId)) return;
  const profiles = session.profiles.includes(key) ? session.profiles.filter((other) => other !== key) : [...session.profiles, key];
  session.profiles = profiles;
  session.sketch = profiles.length ? sketchId : null;
  session.profileSource = undefined;
  if (!profiles.length) {
    // Back to the faces alone: the arrow goes to the first face, Objects (still the default) to the faces' own bodies, and the
    // distance follows the operation as in any plain face Extrude (a mix may Join with a negative distance; a face Join points out).
    if (session.handle) { session.handle = null; session.shown = null; faceGizmoCentre = null; }
    if (session.autoTargets) session.targets = extrudeBodies(session);
    distanceFollowsOperation();
  }
  session.notice = '';
  previewFaceExtrude();
  render(editor.state);
  rehoverExtrude();
}
// A closed profile lying over a flat face of the model before the step, in an open face Extrude: which one a click takes. While the
// Extrude has faces and no profiles a plain click takes the face when the profile lies on it or behind it as seen (a face Extrude
// picks faces; the profile would hide the face otherwise), and the profile when it lies in front of the face (its sketch plane,
// `plane`, met by the pointer's ray nearer the camera than the face); Shift takes the other one, as Shift puts the origin planes
// before a face elsewhere. Once the Extrude has a profile, the profile (as in a sketch-profile Extrude, and in the empty Extrude).
// A profile over no flat face is taken either way. Before the model before the step has loaded, any face under the pointer counts
// (its click then says to click again in a moment). "On or behind" compares planes (the sketch plane coplanar with the face's, taken
// through the face's exact centre, or met further along the ray), never the display mesh's depth, whose 32-bit rounding on a large
// model seen steeply exceeds any tolerance; only a face with no plane falls back to the mesh (profile-face-depth.js). -> true: the face.
function extrudeFaceFirst(event, plane = null) {
  const session = extrudeSession;
  if (!session || session.profiles.length) return false;
  const hit = viewport.faceHit(event.clientX, event.clientY, { input: Boolean(session.inputMesh) });
  if (!hit || (session.inputMesh && !hit.face.plane)) return false;
  const behind = profileBehindFace({ ray: viewport.ray(event.clientX, event.clientY), facePlane: hit.face.plane ?? null, faceCenter: hit.face.center ?? null, faceDistance: hit.distance, sketchPlane: plane });
  return event.shiftKey ? !behind : behind;
}
// The sketch profiles of the open mixed Extrude as its instant preview needs them: { plane, profiles } of the sketch as the model
// before the step has it, or null.
function extrudeProfileSource(session) {
  if (!session?.profiles.length) return null;
  if (session.profileSource !== undefined) return session.profileSource;
  let source = null;
  try { source = resolveFeatures(featuresBefore(editor.state, editor.state.draftIndex ?? Infinity)).find((feature) => feature.id === session.sketch && feature.type === 'sketch') ?? null; } catch { source = null; }
  const projected = source ? editor.state.mesh?.sketchProjections?.[source.id] : null;
  const live = projected ? { ...source, ...structuredClone(projected) } : source;
  session.profileSource = live ? { plane: live.plane, profiles: pickProfiles(analyzeSketchCached(live).profiles, session.profiles).profiles } : null;
  return session.profileSource;
}
// A flat face clicked inside a sketch-profile Extrude: the Extrude continues here as a mixed one, the profiles beside the face, with
// the same draft position, options, operation and Objects (the face's body joins a list the user picked). The arrow stays on the
// profiles, which were picked first.
function extrudeFaceIntoProfiles(event) {
  if (!sketchUI?.extrusionPick || editor.state.pending || kernelState !== 'ready') return false;
  const input = sketchUI.extrudeInputMesh;
  if (!input) {
    if (viewport.pickFace(event.clientX, event.clientY)) sketchUI.extrusionNotice(EXTRUDE_INPUT_LOADING, { untilInput: true });
    return true;
  }
  // The model before the step becomes a face pick target at the first click on the canvas (pointer moves pick nothing, as in an
  // Extrude of profiles alone), and stays one for the rest of the Extrude.
  if (sketchUI.wantFacePick()) render(editor.state);
  const face = viewport.pickInputFace(event.clientX, event.clientY);
  if (!face) return false;
  if (!face.plane) { sketchUI.extrusionNotice('Only flat faces can be extruded.'); return true; }
  extrudeHandoverPick = input;
  try {
    const handed = sketchUI.handOffExtrusion();
    if (!handed || handed.error) return true;
    const entry = flatFaceEntry(face, input, true);
    const listed = handed.feature.targets ?? null;
    const targets = handed.autoTargets ? [...new Set([entry.body, ...(listed ?? [])])] : listed && !listed.includes(entry.body) ? [...listed, entry.body] : listed;
    beginExtrude(handed.index, mixedFromProfiles(handed.feature, [entry]), { targets, autoTargets: handed.autoTargets, handle: handed.handle?.plane ? handed.handle : null, inputMesh: handed.inputMesh });
  } finally {
    // (A hand-over that did not happen leaves no Extrude: the next render drops the pick mesh.)
    extrudeHandoverPick = null;
  }
  return true;
}
// The last face of a mixed Extrude taken away: it goes on as the sketch-profile Extrude of its profiles, in the same draft position.
function extrudeProfilesOnly() {
  const session = extrudeSession;
  const feature = profilePartOf(candidateExtrude());
  const index = editor.state.draftIndex;
  faceGizmo?.cancelDrag();
  extrudeGizmo2?.release();
  extrudeOptions.stopPicking();
  extrudeObjectsPicking = false;
  extrudeSession = null;
  extrudeCommand.end();
  editor.cancel();
  // Objects still the default: the profile Extrude works them out again (the shown bodies its profiles reach).
  if (session.autoTargets) delete feature.targets;
  if (!sketchUI?.continueExtrusion(feature, index, { explicitOperation: true, autoTargets: session.autoTargets })) render(editor.state);
}

// Move/Copy panel and gizmo placement.
const candidateFaceSafe = () => (faceSession && editor.state.draft?.type === 'face' ? candidateFace() : null);
// Marks the centre of the face a primitive is being placed on (not the primitive's own anchor, which
// is the cursor before the first click and the Move gizmo's pivot dot afterwards) and reports when
// that anchor / the footprint centre sits exactly on it.
function renderCenterMarker() {
  const tool = current().state;
  const selected = selectionAllowed(editor.state) ? resolveSelection(selectedKeys, editor.state.mesh?.faces ?? []) : [];
  const selectedCentre = selected.length === 1 ? supportCenter(supportFromPick({ kind: 'face', face: selected[0] })) : null;
  const centre = tool.faceCenter ?? selectedCentre;
  const active = centre && !sketchUI?.active && !moveSession && !planeSession && (selectedCentre || ['corner', 'size', 'edit'].includes(tool.phase));
  if (tool.phase !== 'corner') cornerSnap = null;
  if (!active) {
    centerMarkerState = null;
    container.dataset.supportCenter = '';
    centerMarker?.update(null);
    return;
  }
  let aligned = false;
  if (tool.phase === 'corner') aligned = Boolean(cornerSnap) && isAtCenter(cornerSnap.uv, centre);
  else if (tool.phase === 'size') aligned = isAtCenter(tool.corner, centre);
  else if (editor.state.draft && base) {
    const feature = candidate();
    aligned = isValid(feature) && isAtCenter(footprintCentre(feature), centre);
  }
  centerMarkerState = { world: centre.world, aligned };
  container.dataset.supportCenter = JSON.stringify({ world: centre.world, uv: centre.uv, aligned, phase: tool.phase });
  centerMarker?.update(centerMarkerState);
}
// ---- Centre snap while a primitive is placed (centre-snap.js) -----------------------------------------------------------------
// Before the first click (a Cylinder's centre, a Box's corner) every circle that bounds the support face shows a marker at its centre,
// and so does a circular edge near the pointer anywhere on the shown model (another body, a parallel face) or the circles bounding
// the face under the pointer; a click near a marker puts the anchor on that circle's axis (anchorPoint). While the placed primitive is
// dragged in its plane, its footprint centre snaps to the centre of a circle about the plane normal (the marker shows it snapped).
// Hidden bodies are not in the shown model, and the picks leave out what a section analysis cuts away, as for Create > Hole.
const circleEdgeLists = new WeakMap();
function circleEdgesOf(mesh) {
  if (!mesh) return [];
  let list = circleEdgeLists.get(mesh);
  if (!list) circleEdgeLists.set(mesh, list = circleEdges(mesh));
  return list;
}
function shownAnchorCentres() {
  const { support } = current().state;
  return uniqueCentres([...(support?.face ? centresOfFace(displayedMesh, support.face) : []), ...anchorCentres]);
}
function showAnchorCentresAt(event) {
  const edges = circleEdgesOf(displayedMesh);
  if (!viewport || !edges.length) return;
  const edge = viewport.pickInspectEdge(edges, event.clientX, event.clientY, CENTRE_EDGE_RADIUS, { stable: true });
  const offered = edge ? offeredCentres(displayedMesh, edge, null) : offeredCentres(displayedMesh, null, viewport.pickFace(event.clientX, event.clientY));
  anchorCentres = nextShownCentres(anchorCentres, offered, relativePoint(event), (point) => viewport.project(point));
}
const anchorSignature = () => JSON.stringify([cornerSnap?.kind ?? null, cornerSnap?.centre?.key ?? null, anchorCentres.map((centre) => centre.key)]);
// What a move drag of the placed primitive snaps to: the support face's centre (face-center.js) and the circle centres about the
// support plane's normal on the shown model, all in plane coordinates.
function dragTargets() {
  const faceCentre = current().state.faceCenter;
  const circles = supportPlane ? concentricCentres(selectView.mesh, supportPlane).filter((centre) => viewport.bodyVisible(centre.body) && viewport.pointVisible(centre.point)) : [];
  return [...(faceCentre ? [{ uv: faceCentre.uv, pixels: CENTER_SNAP_PX }] : []), ...circles.map((centre) => ({ uv: centreOnPlane(centre, supportPlane), centre }))];
}
function renderAnchorCentres() {
  const { phase } = current().state;
  if (phase !== 'corner') anchorCentres = [];
  const snappedKey = cornerSnap?.centre?.key ?? null;
  const list = phase === 'corner' ? shownAnchorCentres().map((centre) => ({ key: centre.key, point: centre.point, state: centre.key === snappedKey ? 'hover' : 'normal' }))
    : positionDrag?.centre ? [{ key: positionDrag.centre.key, point: positionDrag.centre.point, state: 'snapped' }] : [];
  centreMarkers?.update(list);
  container.dataset.anchorSnap = phase === 'corner' && cornerSnap ? JSON.stringify({ kind: cornerSnap.kind, key: snappedKey, uv: cornerSnap.uv }) : '';
}
// ---- Appearance, Physical Material and Properties ------------------------------------------------------------------
// Component ids from a body's owner up to the root.
function ownerChainOf(assembly) {
  const byId = new Map(assembly.components.map((component) => [component.id, component]));
  return (body) => { const chain = []; for (let component = componentOfBody(assembly, body); component; component = byId.get(component.parent)) chain.push(component.id); return chain; };
}
function designAppearances(state, mesh) {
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
function densityOfBody(state, body) {
  const assembly = assemblyOf(state.metadata);
  return bodyDensity(materialsOf(state.metadata), body, { ownerChain: ownerChainOf(assembly) });
}
const exactVolumeOf = (state, body) => state.mesh?.bodies.find((item) => item.id === body)?.volume ?? null;
// Mass of an Inspect body or component selection: exact OCCT volume times the body density (null fields explain why not).
function inspectMass(entity, detail) {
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
function renderProperties(state) {
  propertiesPanel.hidden = !propertiesBody;
  if (!propertiesBody) return;
  const body = state.mesh?.bodies.find((item) => item.id === propertiesBody);
  if (!body) { propertiesBody = null; propertiesPanel.hidden = true; return; }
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
function showBodyContext(event, id) {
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
bodyContext.addEventListener('click', (event) => {
  const action = event.target instanceof Element ? event.target.closest('[data-body-action]')?.dataset.bodyAction : null;
  const id = bodyContext.dataset.body;
  bodyContext.hidden = true;
  if (!action || !id) return;
  if (action === 'properties') { propertiesBody = id; render(editor.state); return; }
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
$('#properties-close').addEventListener('click', () => { propertiesBody = null; render(editor.state); });
function startAppearance() { closeMenu(); if (appearanceUI?.open()) render(editor.state); }
function startMaterial(manage = false) { closeMenu(); if (materialUI?.open({ manage })) render(editor.state); }
function startAlign() {
  closeMenu();
  if (!alignUI || !canStartCommand({ bodies: 1 })) return;
  const components = selectedComponentIds.filter((id) => (componentRows(assemblyOf(editor.state.metadata), editor.state.mesh?.bodies.map(({ id: body }) => body) ?? []).find((row) => row.id === id)?.bodies ?? []).length);
  const bodies = [...selection];
  selectedKeys = []; selectedEdgeKeys = []; preselectKey = null; preselectEdgeKey = null; clearExtraSelection();
  alignUI.start({ bodies, components });
  render(editor.state);
}
// Sketch curves of the shown sketches as world polylines, for picking whole sketches in Move (works while a draft is open).
function moveSketchCurves(state) {
  const resolved = resolvedDocument(geometryFeatures(state));
  return resolved.filter((item) => item.type === 'sketch' && !sketchUI?.isHidden(item.id)).flatMap((sketch) => sketch.entities.flatMap((entity) => {
    const curve = curveOf(sketch, entity);
    if (!curve) return [];
    return [{ sketch: sketch.id, entity: entity.id, points: curveSamples(curve, 48).flatMap(([u, v]) => planePoint(sketch.plane, u, v)) }];
  }));
}
// The resolved sketches whose points Move and Align can pick.
function pickableSketches(state) {
  const resolved = resolvedDocument(geometryFeatures(state));
  return resolved.filter((item) => item.type === 'sketch' && !sketchUI?.isHidden(item.id));
}

function renderMove(state, { unavailable, movingEdit, facingEdit, historical = false }) {
  const moving = Boolean(moveSession);
  movePanel.hidden = !(moving || faceSession);
  movePanel.dataset.mode = faceSession ? 'face' : 'body';
  movePanel.dataset.type = moveSession?.type ?? 'free';
  movePanel.dataset.axis = moveSession?.axis ? 'set' : 'none';
  movePanel.dataset.object = faceSession ? 'faces' : moveSession?.objectType ?? 'bodies';
  moveObject.value = faceSession ? 'faces' : moveSession?.objectType ?? 'bodies';
  moveObject.disabled = Boolean(moveSession?.locked) || state.pending || unavailable;
  for (const key of FACE_KEYS) {
    setInput(faceInputs[key], facingEdit ? faceSession.texts[key] : '');
    faceInputs[key].readOnly = !facingEdit || state.pending || unavailable || Boolean(faceSession?.drag);
    faceInputs[key].setAttribute('aria-invalid', String(Boolean(state.error) && facingEdit));
  }
  movePanel.dataset.faces = faceSession?.extraFaces.length ? 'several' : 'one';
  if (faceSession) {
    const count = faceSession.extraFaces.length + 1;
    moveSelection.textContent = `${count} ${count === 1 ? 'face' : 'faces'}`;
    moveSelection.dataset.active = 'false';
    // The faces by body, with a count each.
    const groups = [];
    for (const { body } of faceEditFaces(faceSession)) { const group = groups.find((item) => item.body === body); if (group) group.count++; else groups.push({ body, count: 1 }); }
    const lines = faceGroupLines(groups, (id) => bodyName(state, id));
    if (moveFaceGroups.dataset.lines !== JSON.stringify(lines)) {
      moveFaceGroups.dataset.lines = JSON.stringify(lines);
      moveFaceGroups.replaceChildren(...lines.map((line) => { const item = document.createElement('li'); item.textContent = line; return item; }));
    }
    moveSelectionClear.hidden = true;
    // A face pick the session cannot take says why, else a refused preview of the open face edit in plain words.
    showPanelMessage(moveNote, moveLineText(state), { command: 'face' });
    delete moveNote.dataset.tone;
    moveOk.disabled = !facingEdit || state.pending || unavailable;
    const edit = candidateFaceSafe();
    if (edit && isFaceValid(edit)) faceGizmoCentre = edit.pivot.map((value, axis) => value + frameOf(edit.plane).normal[axis] * edit.distance);
    if (historical) faceGizmo?.update({ center: null, frame: null });
    else faceGizmo?.update({ center: faceGizmoCentre, frame: frameOf(faceSession.plane), pushOnly: faceSession.extraFaces.length > 0, disabled: state.pending || unavailable, fieldAt: null });
    gizmoCentre = null;
    gizmo?.update({ center: null });
    renderGizmoField();
    return;
  }
  if (!extrudeSession) {
    faceGizmoCentre = null;
    faceGizmo?.update({ center: null, frame: null });
  }
  moveTypeButtons.forEach((button) => button.setAttribute('aria-pressed', String(moveSession?.type === button.dataset.type)));
  movePivot.setAttribute('aria-pressed', String(Boolean(moveSession?.pivotMode)));
  movePivot.disabled = !movingEdit || state.pending || unavailable;
  movePivotReset.disabled = !movingEdit || state.pending || unavailable || !moveSession?.pivotAxes || isWorldAxes(moveSession.pivotAxes);
  const objectsChosen = Boolean(moveSession) && hasObjects(moveSession, selection);
  moveSelection.textContent = moveSession ? moveSelectionText(moveSession, selection) : 'Select';
  moveSelection.dataset.active = String(!objectsChosen);
  moveSelectionClear.hidden = !(moving && objectsChosen && !moveSession.locked);
  moveOk.disabled = !movingEdit || state.pending || unavailable || Boolean(moveSession && missingReference(moveSession));
  // Rotate axis, Point to Point and Point to Position references: a chip per reference; the active one takes the next click.
  const chip = (button, clear, ref, field) => {
    const label = ref ? refLabel(ref, (id) => bodyName(state, id)) : 'Select';
    if (button.textContent !== label) button.textContent = label;
    button.dataset.active = String(moveSession?.field === field);
    button.disabled = !movingEdit || state.pending || unavailable;
    clear.hidden = !ref || !movingEdit;
  };
  chip(moveAxisButton, moveAxisClear, moveSession?.axis, 'axis');
  chip(moveFromButton, moveFromClear, moveSession?.from, 'from');
  chip(moveToButton, moveToClear, moveSession?.to, 'to');
  $('#move-from-label').textContent = moveSession?.type === 'position' ? 'Point' : 'Origin Point';
  moveOriginAxisButtons.forEach((button) => {
    button.setAttribute('aria-pressed', String(moveSession?.axis?.kind === 'axis' && moveSession.axis.axis === button.dataset.originAxis));
    button.disabled = !movingEdit || state.pending || unavailable;
  });
  setInput(moveAngle, movingEdit ? moveSession.angleText : '');
  moveAngle.readOnly = !movingEdit || state.pending || unavailable;
  movePositionMode.value = moveSession?.positionMode ?? 'offset';
  movePositionMode.disabled = !movingEdit || state.pending || unavailable;
  for (const [key, input] of Object.entries(movePositionInputs)) {
    setInput(input, movingEdit ? moveSession.positionTexts[key] : '');
    input.readOnly = !movingEdit || state.pending || unavailable;
  }
  moveCopy.checked = Boolean(moveSession?.copy);
  moveCopy.disabled = !moveSession || moveSession.objectType === 'sketches' || state.pending || unavailable;
  // The session's own note, else a refused preview of the open Move in plain words.
  const noteText = moveLineText(state);
  showPanelMessage(moveNote, noteText, { command: 'move' });
  if (noteText && noteText === (state.error || null)) moveNote.dataset.tone = 'error'; else delete moveNote.dataset.tone;
  // Picked references and the one under the pointer.
  moveMarkers?.update(moving && moveSession ? [
    ...(moveSession.type === 'rotate' && moveSession.axis ? markersOf(refGeometry(moveSession.axis), 'from') : []),
    ...((moveSession.type === 'point' || moveSession.type === 'position') && moveSession.from ? markersOf(refGeometry(moveSession.from), 'from') : []),
    ...(moveSession.type === 'point' && moveSession.to ? markersOf(refGeometry(moveSession.to), 'to') : []),
    ...(moveSession.hover ? markersOf(refGeometry(moveSession.hover), 'hover') : []),
  ] : assembleUI?.active ? assembleUI.markers() : alignUI?.markers() ?? []);
  for (const key of MOVE_KEYS) {
    setInput(moveInputs[key], movingEdit ? moveSession.texts[key] : '');
    moveInputs[key].readOnly = !movingEdit || state.pending || unavailable || Boolean(moveSession?.drag);
    moveInputs[key].setAttribute('aria-invalid', String(Boolean(state.error) && movingEdit));
  }
  if (!moving && positionable) {
    // Translate-only gizmo at the middle of the footprint on the base; it follows the typed or
    // dragged value, not the lagging preview.
    const feature = candidate();
    if (isValid(feature)) {
      const [u, v] = LAYOUTS[feature.type].topCentre(feature);
      gizmoCentre = planePoint(supportPlane, u, v, liftOf(feature));
    }
  } else if (!movingEdit) gizmoCentre = null;
  else {
    // Typing a half-finished number keeps the gizmo where it last was.
    const move = candidateMove();
    if (isMoveValid(move)) gizmoCentre = gizmoCenter(move);
  }
  // Rotate about a picked axis, Point to Point and Point to Position are driven by their references and typed values: no gizmo.
  const gizmoHidden = historical || (moving && moveSession && !usesFreeTransform(moveSession));
  const pivotAxes = moveSession?.pivotAxes && !isWorldAxes(moveSession.pivotAxes) ? moveSession.pivotAxes : null;
  gizmo?.update({ center: gizmoHidden ? null : gizmoCentre, mode: !moving && positionable ? 'translate' : moveSession?.type === 'rotate' ? 'rotate' : moveSession?.type === 'translate' ? 'translate' : 'free', pivotMode: Boolean(moveSession?.pivotMode), disabled: state.pending || unavailable, axes: pivotAxes });
  renderGizmoField();
}

// ---- Typed handles ----------------------------------------------------------------------------------------------------------
// The pill and field at the gizmo handle last used (gizmo-field.js) mirror panel fields: typing goes through the panel field's own
// input handling, so the preview, validation and refusals are the panel's, and Enter and Esc reach the app's key handler as from
// the panel field. Move/Copy: an arrow is X/Y/Z Distance, a plane handle its two in-plane distances, a ring X/Y/Z Angle; along
// turned Set Pivot axes, which have no panel fields, the values along the turned axes, worked out from and written back to those
// same fields. A new primitive being positioned: Position X/Y/Z, the world coordinates the panel shows. Fillet / Chamfer: the A
// and B sizes. Shell: the Inside and Outside thicknesses. Handles are named by key: `axis-0`, `plane-2`, `rotate-1`, `a`, `inside`.
// Function declarations, not consts: render() can reach these before module evaluation gets here.
function moveHandleOf(key) { const [type, axis] = String(key ?? '').split('-'); return { type, axis: Number(axis) }; }
function turnedFieldAxes() { return moveSession?.pivotAxes && !isWorldAxes(moveSession.pivotAxes) ? moveSession.pivotAxes : null; }
function typedPose(texts) { return { t: ['tx', 'ty', 'tz'].map((key) => fieldNumber(texts[key])), r: ['rx', 'ry', 'rz'].map((key) => fieldNumber(texts[key], 'deg')) }; }
function letGoGizmoField() { if (gizmoField?.contains(document.activeElement)) document.activeElement.blur(); }
function canvasLabel(input) { return `${input.getAttribute('aria-label')} (on the canvas)`; }
// { gizmo, session, key, order, live, choose(key), slots(key) } for the command whose gizmo has the field, or null. A slot names
// the panel `input` it mirrors, or `write(text)` when no single panel field holds its value (turned pivot axes). `session` is
// given by the commands with one value to type first (Fillet / Chamfer, Shell, Press Pull, face Extrude): their field opens by
// itself, focused, the first time a handle shows (openGizmoField). Move has six values and none comes first; a new primitive
// types its sizes in its dimension labels; a construction plane focuses its panel field: their fields wait for a handle.
function gizmoFieldView() {
  const state = editor.state;
  if (!positionable) positionFieldHandle = null;
  if (state.pending || kernelState !== 'ready' || viewportError) return null;
  const invalid = Boolean(state.error);
  if (roundSession) {
    if (state.draft?.type !== 'round' || roundGizmoState.disabled) return null;
    const set = activeRoundSet(roundSession);
    // The one bisector handle's field is the size (both sides of the edge); A and B have one each.
    const pair = roundPairShown(roundSession);
    const key = !pair && roundSession.fieldHandle === 'b' ? 'a' : roundSession.fieldHandle;
    // Tab to B of a fillet with one size shows A and B (roundPairShown), so B can be typed on its own without A changing.
    const reveal = (next) => {
      if (next !== 'b' || roundSession.drag || !roundShowsB(roundSession)) return false;
      roundSession.fieldHandle = 'b';
      render(editor.state);
      return Boolean(roundGizmo.spot('b'));
    };
    return { gizmo: roundGizmo, session: roundSession, key, order: ['a', 'b'], live: Boolean(roundSession.drag), reveal, choose: (next) => { roundSession.fieldHandle = next; },
      slots: (next) => { const input = next === 'b' ? roundSize2 : roundSize; return [{ input, text: set.texts[next] ?? '', unit: 'mm', letter: pair ? next.toUpperCase() : '', label: canvasLabel(input), invalid }]; } };
  }
  if (shellSession) {
    if (state.draft?.type !== 'shell' || shellGizmoState.disabled) return null;
    return { gizmo: shellGizmo, session: shellSession, key: shellSession.fieldHandle, order: ['inside', 'outside'], live: Boolean(shellSession.drag), choose: (key) => { shellSession.fieldHandle = key; },
      slots: (key) => { const input = key === 'outside' ? shellOutside : shellInside; return [{ input, text: shellSession.texts[key] ?? '', unit: 'mm', letter: key === 'outside' ? 'O' : 'I', label: canvasLabel(input), invalid }]; } };
  }
  // The face gizmo. Press Pull: the arrow is Distance, the arcs Tilt Horizontal and Tilt Vertical. Face Extrude: the arrow is the
  // panel's Distance (the number the panel shows, whatever the Symmetric measurement makes the arrow's reach), the grip its Taper
  // angle. A construction plane: its one handle is the panel's number, in the panel's unit. The letter takes the handle's colour.
  if (faceSession) {
    if (state.draft?.type !== 'face' || historicalEdit) return null;
    const axes = handleAxes(frameOf(faceSession.plane));
    const fields = { push: ['distance', 'mm', 'D', axes.push], 'tilt-0': ['tilt0', 'deg', 'H', axes.tilt[0]], 'tilt-1': ['tilt1', 'deg', 'V', axes.tilt[1]] };
    // Several faces push and pull together: the arrow alone.
    if (faceSession.extraFaces.length) { delete fields['tilt-0']; delete fields['tilt-1']; }
    return { gizmo: faceGizmo, session: faceSession, key: fields[faceSession.fieldHandle] ? faceSession.fieldHandle : null, order: Object.keys(fields), live: Boolean(faceSession.drag), choose: (key) => { faceSession.fieldHandle = key; },
      slots: (key) => { const [name, unit, letter, axis] = fields[key]; const input = faceInputs[name]; return [{ input, text: faceSession.texts[name] ?? '', unit, letter, axis, label: canvasLabel(input), invalid }]; } };
  }
  if (extrudeSession) {
    if (state.draft?.type !== 'extrude' || historicalEdit || extrudeOptions.picking) return null;
    // The field stands at the arrow, which a mix whose profiles were picked first has on the profiles (extrudeAnchor).
    const axes = handleAxes(frameOf(extrudeAnchor().plane));
    const taperInput = $('#extrude-taper');
    const key = ['push', 'taper'].includes(extrudeSession.fieldHandle) ? extrudeSession.fieldHandle : null;
    return { gizmo: faceGizmo, session: extrudeSession, key, order: ['push', 'taper'], live: Boolean(extrudeSession.drag), labelled: true, choose: (next) => { extrudeSession.fieldHandle = next; },
      slots: (next) => (next === 'taper'
        ? [{ input: taperInput, text: extrudeOptions.texts.taper ?? '', unit: 'deg', letter: 'T', label: canvasLabel(taperInput), invalid }]
        : [{ input: extrudeDistance, text: extrudeSession.texts.distance ?? '', unit: 'mm', letter: 'D', axis: axes.push, label: canvasLabel(extrudeDistance), invalid }]) };
  }
  if (planeSession) {
    const spec = planeToolState.state.valueSpec;
    const handle = planeSession.handle;
    if (!spec || !handle || !isConstruction(state.draft) || historicalEdit) return null;
    const key = handle.type === 'push' ? 'push' : 'tilt-0';
    const axes = handleAxes(handle.frame);
    const unit = spec.unit === 'mm' || spec.unit === 'deg' ? spec.unit : '';
    return { gizmo: planeGizmo, key: planeSession.fieldHandle === key ? key : null, order: [key], live: Boolean(planeSession.drag), choose: (next) => { planeSession.fieldHandle = next; },
      slots: () => [{ input: planeValue, text: planeToolState.state.value ?? '', unit, letter: String(spec.label ?? '').charAt(0), axis: key === 'push' ? axes.push : axes.tilt[0], label: canvasLabel(planeValue), invalid }] };
  }
  // Create > Hole: the Depth at its arrow (create-ui.js gizmoView), the panel's Depth field.
  if (createUI?.active && createUI.kind === 'hole') {
    const view = createUI.gizmoView();
    if (!view || state.draft?.type !== 'hole') return null;
    const depthInput = $('#create-depth');
    return { gizmo: view.gizmo, session: view.session, key: view.key, order: ['depth'], live: createUI.dragging, choose: view.choose,
      slots: () => [{ input: depthInput, text: view.text ?? '', unit: 'mm', letter: 'D', label: canvasLabel(depthInput), invalid }] };
  }
  const order = TAB_HANDLES.map(({ type, axis }) => `${type}-${axis}`);
  if (moveSession) {
    if (moveSession.phase !== 'edit' || state.draft?.type !== 'move' || moveSession.pivotMode || !usesFreeTransform(moveSession) || historicalEdit) return null;
    const axes = turnedFieldAxes();
    const pose = axes ? typedPose(moveSession.texts) : null;
    const turned = axes ? turnedPose(pose.t, pose.r, axes) : null;
    return { gizmo, key: moveSession.fieldHandle, order, live: Boolean(moveSession.drag), choose: (key) => { moveSession.fieldHandle = key; },
      slots: (key) => handleComponents(moveHandleOf(key)).map((component, index) => {
        const name = componentKey(component);
        const unit = component.kind === 'r' ? 'deg' : 'mm';
        const letter = 'XYZ'[component.index];
        if (!turned) return { input: moveInputs[name], text: moveSession.texts[name], unit, letter, axis: component.index, label: canvasLabel(moveInputs[name]), invalid };
        return { write: (text) => typedTurned(`${key}-${index}`, component, text), text: formatFieldValue(turned[component.kind][component.index]), unit, letter: `${letter}′`, axis: component.index, invalid,
          label: `${component.kind === 'r' ? 'Angle about' : 'Distance along'} the pivot ${letter} axis (on the canvas)` };
      }) };
  }
  if (positionable && state.draft) {
    return { gizmo, key: positionFieldHandle, order, live: Boolean(positionDrag), choose: (key) => { positionFieldHandle = key; },
      slots: (key) => handleComponents(moveHandleOf(key)).map(({ index }) => ({ input: positionInputs[POSITION[index]], text: positionTexts[POSITION[index]], unit: 'mm', letter: 'XYZ'[index], axis: index, label: canvasLabel(positionInputs[POSITION[index]]), invalid })) };
  }
  return null;
}
// While render() runs, the command renderers' calls wait for its positionOverlay(), which places the field once: each placement
// measures the page (a forced layout), and only the last one counts.
let gizmoFieldLater = false;
function renderGizmoField() {
  if (!gizmoField || gizmoFieldLater) return;
  const view = gizmoFieldView();
  if (view?.session) openGizmoField(view);
  const spot = view?.key ? view.gizmo?.spot(view.key) : null;
  if (!spot) { gizmoField.update(null); return; }
  // A gizmo that draws a label for the value (Extrude's taper grip) hides it while the field shows it, Tab included.
  if (view.labelled && view.gizmo.fieldAt !== view.key) view.gizmo.update({ fieldAt: view.key });
  gizmoField.update({ mode: view.live ? 'live' : 'edit', key: view.key, anchor: spot, avoid: view.gizmo.obstacles(), slots: view.slots(view.key) });
}
// What was typed in the canvas field, handed to the panel field it mirrors as if typed there.
function typedGizmoField(index, text) {
  const view = gizmoFieldView();
  const slot = view?.key ? view.slots(view.key)[index] : null;
  if (slot?.input) { slot.input.value = text; slot.input.dispatchEvent(new Event('input', { bubbles: true })); } else slot?.write?.(text);
}
// Along turned axes the X, Y and Z fields a value changes are written together (as a drag writes them), from the pose the typing
// in this field began with.
function typedTurned(key, component, text) {
  const axes = turnedFieldAxes();
  if (!axes || moveSession?.phase !== 'edit' || !editor.state.draft || editor.state.pending) return;
  if (turnedFieldEdit?.key !== key) { const pose = typedPose(moveSession.texts); turnedFieldEdit = { key, base: turnedPose(pose.t, pose.r, axes) }; }
  const { base } = turnedFieldEdit;
  if (![...base.t, ...base.r].every(Number.isFinite)) return;
  Object.assign(moveSession.texts, turnedTexts(base, axes, component, parseFieldText(text, component.kind === 'r' ? 'deg' : 'mm'), text));
  void editor.preview(candidateMove());
}
// The command's value ready to type the moment its handle first shows (Shell once a face is picked, Fillet once an edge is,
// Press Pull and face Extrude at once): the field opens at the first handle of the order shown, then is focused with its text
// selected just after the press that made the handle appear (typed-focus.js), so typing a number and Enter applies it. Once
// per command session: a later render, a click on another face, a panel field the user went to, are left alone; a user already
// typing in a field keeps it (the field is shown, not focused). A handle dragged or clicked first has opened it already.
function openGizmoField(view) {
  const { session } = view;
  if (openedGizmoFields.has(session)) return;
  if (view.key || view.live) { openedGizmoFields.add(session); return; }
  const key = view.order.find((name) => view.gizmo.spot(name));
  if (!key) return; // no handle yet (Shell before its first face): wait for it
  openedGizmoFields.add(session);
  view.choose(key);
  setTimeout(() => {
    if (gizmoFieldView()?.session !== session || takesTyping(document.activeElement) || document.querySelector('dialog[open]')) return;
    // The gizmo hides its own label of the value the field now shows (fieldAt), drawn before the field opened.
    render(editor.state);
    if (gizmoField.element.dataset.key === key) gizmoField.focus(0);
  }, 0);
}
// Tab past the pill's last field (Shift+Tab before its first) goes to the next handle shown (Move: the arrows, then the rings;
// Fillet: A then B; Shell: Inside then Outside; Press Pull: push, tilt, tilt), and round: after the last handle the first again,
// as the dimension labels of a new primitive go round. One handle (a Shell one way, a construction plane, a Move plane handle,
// which Tab does not visit) goes round its own fields. The panel is a click away; Esc and Enter work from the field.
function tabGizmoField(backwards) {
  const view = gizmoFieldView();
  if (!view?.key) return false;
  const at = view.order.indexOf(view.key);
  const keys = at < 0 ? [view.key] : ringOrder(view.order.length, at, backwards).map((index) => view.order[index]);
  for (const key of keys) {
    // A handle not drawn yet may come up for its field (Fillet's B while the two sizes are the same): `reveal` draws it.
    if (!view.gizmo.spot(key) && !view.reveal?.(key)) continue;
    view.choose(key);
    renderGizmoField();
    if (!gizmoField.shown) return false;
    gizmoField.focus(backwards ? view.slots(key).length - 1 : 0);
    return true;
  }
  return false;
}

// ---- Fillet and chamfer ---------------------------------------------------------
// Click an edge and two handles appear beside it, one along each of the faces that meet there. Drag
// either to round the edge; the panel mirrors them (Fillet or Chamfer, and the two sizes), and the
// result is one `round` timeline feature.
const selectedEdgeRecords = (mesh) => {
  const byKey = new Map(selectableEdges(mesh).map((edge) => [edge.key, edge]));
  return selectedEdgeKeys.filter((key) => byKey.has(key)).map((key) => byKey.get(key));
};
// A round has two sizes, one along each of the two faces that meet at the edge, each with its own handle:
// A on the face that leaves the edge more horizontally, B on the other. Edge records (and, once the round
// is made, `mesh.roundFrames`) say which way each face runs (`u`) and how far a fillet radius reaches along
// it per mm (`k`; a chamfer distance is measured along the face as it is). Until B is set on its own it
// follows A, so a first drag makes the familiar equal round; equal sizes are saved as a plain round.
// An edge reference keeps the edge's persistent name (topology-names.js) when the kernel gave it one, so the round still finds the
// edge after an earlier step moves it.
const edgeReferenceOf = ({ a, m, b, d, name }) => ({ a, m, b, d, ...(name ? { name: structuredClone(name) } : {}) });
const roundFromEdges = (records, kind = 'fillet') => ({
  type: 'round', body: records[0].body, edges: records.map(edgeReferenceOf), kind, size: 0,
});
const frameOfRecord = (record) => (Array.isArray(record?.u) && record.u.length === 2 ? { u: record.u, k: Number.isFinite(record.k) && record.k > 0 ? record.k : 1, ...(typeof record.convex === 'boolean' ? { convex: record.convex } : {}) } : null);
// The edge set being edited: set 1 is the session itself, further sets live in `session.extra` (each { edges, frames, points,
// texts, touched }). Handles, size fields and canvas picks act on the active set.
const activeRoundSet = (session) => (session.active ? session.extra[session.active - 1] : session);
const roundSetsOf = (session) => [session, ...(session.extra ?? [])];
// The sizes a set stores for the session's type options (NaN while a text is empty or not a number).
// With a recorder `r`, the expressions typed are remembered under the set's paths (`prefix`: '' for set 1, 'sets.N.' after).
function roundSetSizes(session, set, r = null, prefix = '') {
  const num = (key, text, unit = 'mm') => (r ? r.num(prefix + key, text, unit) : toNumber(text, unit));
  const size = num('size', set.texts.a);
  if (session.kind === 'chamfer' && session.chamferType === 'angle') return { size, angle: num('angle', set.texts.angle, 'deg') };
  if (session.kind === 'chamfer' && session.chamferType === 'equal') return { size };
  if (session.kind === 'fillet' && session.radiusType === 'variable') return { size, endSize: num('endSize', set.texts.end) };
  if (session.kind === 'fillet' && session.radiusType === 'chord') return { size };
  const second = set.texts.b.trim() === set.texts.a.trim() ? size : num('size2', set.texts.b);
  return { size, ...(second === size ? {} : { size2: second }) };
}
// The feature a session stands for. Options that are at their defaults are left out, so a plain round is stored exactly as before.
const roundOfSession = (session, id) => {
  const options = {
    ...(session.kind === 'chamfer' && session.chamferType === 'angle' ? { chamferType: 'angle' } : {}),
    ...(session.kind === 'fillet' && ['variable', 'chord'].includes(session.radiusType) ? { radiusType: session.radiusType } : {}),
    ...(session.chain === false ? { chain: false } : {}),
  };
  const r = expressionRecorder();
  const extra = (session.extra ?? []).map((set, index) => ({ edges: set.edges, ...roundSetSizes(session, set, r, `sets.${index}.`) }));
  return r.attach({
    ...(id === undefined ? {} : { id }), type: 'round', body: session.body, edges: session.edges, kind: session.kind,
    ...roundSetSizes(session, session, r), ...options, ...(extra.length ? { sets: extra } : {}),
  });
};
const candidateRound = () => roundOfSession(roundSession, editor.state.draft.id);
function isRoundValid(session) {
  if (!session) return false;
  try { validateFeature(roundOfSession(session, 'x')); return true; } catch { return false; }
}
// The handles of the active set (round-handle.js): one on the line bisecting the faces of its first edge, or A and B along each
// face when the round has two different sizes or a Two Distances chamfer. A handle's value is signed, as round-gizmo.js drags it:
// a fillet's size, or minus a chamfer's (drawn beyond the edge). `held`: { handle, verified } while the drag holds below the size it
// wants (verified: at the largest size that fits up to it).
function roundHandles(edges, frames, kind, texts, pair = false, held = null, place = null) {
  const sizes = { a: texts ? toNumber(texts.a) : 0, b: texts ? toNumber(texts.b) : 0 };
  return roundHandleSpecs({ edges, frames, kind, sizes, pair, place }).map((handle) => {
    const amount = handle.size >= MIN_ROUND_SIZE ? `${formatMm(handle.size)} mm` : '';
    // Held: "largest that fits" once every size up to the one wanted has been refused (round-limit.js), else "largest found".
    const note = held && handle.id === held.handle ? (held.verified ? ' · largest that fits' : ' · largest found') : '';
    const label = !amount ? '' : handle.single ? `${amount}${note}` : `${handle.id.toUpperCase()} · ${amount}${note}`;
    return { ...handle, label, held: Boolean(held && handle.id === held.handle) };
  });
}
// Are A and B shown (round-handle.js roundShowsPair), for the active set's sizes? A drag keeps what its press showed. A fillet whose
// B has been set on its own, or whose typed field is at B (Tab), shows both even while the sizes are equal, so B stays reachable.
const roundPairShown = (session) => session.dragPair ?? roundShowsPair(session, activeRoundSet(session).texts, (a, b) => {
  const x = toNumber(a), y = toNumber(b);
  return Number.isFinite(x) && Number.isFinite(y) ? Math.abs(x - y) < 1e-9 : String(a ?? '').trim() === String(b ?? '').trim();
}, activeRoundSet(session).touched?.b === true || session.fieldHandle === 'b');
// What a handle drag needs to remember from its press to switch Fillet <-> Chamfer through zero and back (switchRoundKind).
const roundDragStart = (session) => ({
  kind: session.kind, chamferType: session.chamferType,
  // Every set's two sizes were the same (or B was not shown): a chamfer made from it is Equal Distance.
  equal: !roundShowsB(session) || roundSetsOf(session).every((set) => set.texts.b.trim() === set.texts.a.trim()),
});
// A handle dragged through zero turns the round into the other kind (round-drag.js roundKindSwitch says what is kept). The kind
// is part of the open session, so OK commits it with the sizes in one Undo step and Esc discards it.
function switchRoundKind(session, kind, dragged) {
  const next = roundKindSwitch(session, session.dragStart ?? roundDragStart(session), kind, dragged);
  if (next.follow) for (const set of roundSetsOf(session)) { set.texts.b = set.texts.a; set.touched.b = false; }
  Object.assign(session, { kind: next.kind, chamferType: next.chamferType, radiusType: next.radiusType });
}
// Which size fields a set shows for the session's options: B only for two sizes; the end radius for Variable; the angle for
// Distance and Angle.
const roundShowsB = (session) => (session.kind === 'chamfer' ? session.chamferType === 'two' : session.radiusType === 'constant');
// The edges an edge selection arms Fillet with (round-auto.js), or null. A dismissal holds only while the selection it was made
// for stays the same: any change to it (a click, a box, a clear) arms Fillet again.
function armedFillet(shownEdges) {
  const keys = selectedEdgeKeys;
  if (autoFilletDismissed !== null && autoFilletDismissed !== selectionKey(keys)) autoFilletDismissed = null;
  const others = selection.length + selectedKeys.length + selectedVertexKeys.length + selectedSketchKeys.length + selectedComponentIds.length + (selectedPlaneId ? 1 : 0) + (sketchUI?.selectedProfile ? 1 : 0);
  const idle = !sketchUI?.active && !roundSession && kernelState === 'ready' && !viewportError;
  return autoFilletEdges({ enabled: autoFillet, idle, edges: shownEdges.filter(Boolean), others, dismissed: autoFilletDismissed });
}
// The handles' place on the active set of `session` (round-handle.js roundHandleSpecs `place`): where its edge was clicked.
function roundPlace(session, set) {
  const place = session?.place;
  if (!place || !set) return null;
  const index = set.edges.findIndex((edge) => (edge.key ?? edgeKey(session.body, edge.a, edge.m, edge.b)) === place.key);
  return index >= 0 ? { index, point: place.point, tangent: place.tangent } : null;
}
// An armed Fillet (auto-invoke) shows the panel of a new Fillet of the selected edges, with no size yet: this stands in for the
// session until something is set (startAutoRound).
const armedRoundView = (edges) => ({
  body: edges[0].body, edges, kind: 'fillet', chamferType: 'two', radiusType: 'constant', chain: true, frames: edges.map(frameOfRecord),
  texts: { a: '', b: '', end: '', angle: '45' }, touched: { a: false, b: false }, extra: [], active: 0, place: lastEdgeClick,
});
function renderRound(state, { unavailable, rounding, shownEdges }) {
  const armed = !rounding && armedEdges ? armedRoundView(armedEdges) : null;
  const session = rounding ? roundSession : armed;
  roundPanel.hidden = !session;
  roundPanel.toggleAttribute('data-armed', Boolean(armed));
  const kind = session?.kind ?? 'fillet';
  roundPanel.dataset.kind = kind;
  const fields = [['a', roundSizeLabel, roundSize], ['b', roundSizeLabel2, roundSize2]];
  const locked = !session || state.pending || unavailable;
  if (session) {
    const set = activeRoundSet(session);
    roundTitle.textContent = kind === 'chamfer' ? 'CHAMFER' : 'FILLET';
    const count = roundSetsOf(session).reduce((sum, item) => sum + item.edges.length, 0);
    roundEdgesText.textContent = count === 1 ? '1 edge' : `${count} edges`;
    const word = kind === 'chamfer' ? 'Distance' : session.radiusType === 'chord' ? 'Chord Length' : 'Radius';
    const showB = roundShowsB(session);
    for (const [id, label, input] of fields) {
      label.textContent = showB || kind === 'fillet' && session.radiusType === 'variable' && id === 'a' ? `${word} ${id.toUpperCase()}` : word;
      if (kind === 'fillet' && session.radiusType === 'variable' && id === 'a') label.textContent = 'Start Radius';
      input.setAttribute('aria-label', label.textContent);
      // A minus being typed (a chamfer, as in Plasticity) stays in the field as typed; the size behind it has no sign.
      if (!(document.activeElement === input && toNumber(input.value) < 0 && toNumber(input.value) === -toNumber(set.texts[id]))) setInput(input, set.texts[id]);
      input.readOnly = state.pending || unavailable || Boolean(session.drag);
      input.setAttribute('aria-invalid', String(Boolean(rounding && state.error)));
    }
    roundSize2Row.hidden = !showB;
    roundEndRow.hidden = !(kind === 'fillet' && session.radiusType === 'variable');
    roundAngleRow.hidden = !(kind === 'chamfer' && session.chamferType === 'angle');
    setInput(roundEnd, set.texts.end ?? '');
    setInput(roundAngle, set.texts.angle ?? '');
    roundRadiusRow.hidden = kind !== 'fillet';
    roundChamferRow.hidden = kind !== 'chamfer';
    roundCornerRow.hidden = kind !== 'fillet';
    roundRadiusType.value = session.radiusType;
    roundChamferType.value = session.chamferType;
    roundChain.checked = session.chain !== false;
    // One button per edge set; the active one takes canvas picks and the size fields.
    const wanted = roundSetsOf(session).map((item, index) => `${index}:${item.edges.length}:${index === session.active}`).join('|');
    if (roundSetsHost.dataset.sets !== wanted) {
      roundSetsHost.dataset.sets = wanted;
      roundSetsHost.replaceChildren(...roundSetsOf(session).map((item, index) => {
        const button = document.createElement('button');
        button.type = 'button';
        button.dataset.set = String(index);
        button.setAttribute('aria-pressed', String(index === session.active));
        button.textContent = `${index + 1} · ${item.edges.length}`;
        button.title = `Edge set ${index + 1}: ${item.edges.length === 1 ? '1 edge' : `${item.edges.length} edges`}. Click edges, faces or a body in the Browser to add or remove edges.`;
        return button;
      }));
    }
  } else {
    for (const [, , input] of fields) setInput(input, '');
  }
  for (const control of [roundRadiusType, roundChamferType, roundChain, roundEnd, roundAngle, roundAddSet, ...roundSetsHost.querySelectorAll('button')]) control.disabled = locked;
  roundKindButtons.forEach((button) => {
    button.setAttribute('aria-pressed', String(Boolean(session) && button.dataset.roundKind === kind));
    button.disabled = locked;
  });
  roundOk.disabled = locked || !rounding || !isRoundValid(roundSession);
  showPanelMessage(roundError, roundLineText(state), { command: kind, ok: roundOk, field: messageField('round', roundLineText(state)) });
  // The exact result on screen is a fillet run past a face beside its edge (round-sweep.js): it ends there at a sharp edge, where a
  // rolling ball would roll on over the next face. Said while that result is shown, never for an instant picture or an error.
  const onScreen = state.previewFeature ? state.previewMesh : state.mesh;
  const cliff = rounding && !state.error && !state.previewPending && !roundInstant(state) && Boolean(onScreen?.roundNotes?.[state.draft?.id]?.includes('cliff'));
  roundRemark.hidden = !cliff;
  roundRemark.textContent = cliff ? 'Past the end of a face beside the edge, this fillet ends in a sharp edge (it does not roll on over the next face).' : '';
  // The handles: by the first edge of the active set of the open session, or of the idle edge selection; where that edge was
  // clicked when it was (as in Plasticity), else at its midpoint.
  if (rounding) {
    const set = activeRoundSet(roundSession);
    const held = roundSession.held && roundSession.held.size !== null ? { handle: roundSession.limitHandle, verified: limitVerified(roundSession.limit, roundSession.held.wanted) } : null;
    roundGizmoState = { handles: roundHandles(set.edges, set.frames, kind, set.texts, roundPairShown(roundSession), held, roundPlace(roundSession, set)), kind, disabled: state.pending || unavailable, fieldAt: roundSession.fieldHandle ?? null };
  } else if (shownEdges.length && shownEdges.every(edge => edge.roundable !== false) && new Set(shownEdges.map(edge => edge.body)).size === 1) {
    const at = lastEdgeClick ? shownEdges.findIndex((edge) => edge.key === lastEdgeClick.key) : -1;
    const edges = at > 0 ? [shownEdges[at]] : [shownEdges[0]];
    const place = at >= 0 ? { index: 0, point: lastEdgeClick.point, tangent: lastEdgeClick.tangent } : null;
    roundGizmoState = { handles: roundHandles(edges, [frameOfRecord(edges[0])], 'fillet', null, false, null, place), kind: 'fillet', disabled: state.pending || unavailable, fieldAt: null };
  } else {
    roundGizmoState = { handles: [], kind: 'fillet', disabled: false, fieldAt: null };
  }
  roundGizmo?.update(roundGizmoState);
  renderGizmoField();
}
const setExpressions = (feature, prefix) => Object.fromEntries(Object.entries(feature.expressions ?? {}).filter(([path]) => path.startsWith(prefix) && !path.slice(prefix.length).includes('.')).map(([path, text]) => [path.slice(prefix.length), text]));
// The edge records (with the faces beside each edge) of a set's edges, on the model before the round.
function roundSetRecords(session, set) {
  const byKey = new Map((session.inputMesh?.edges ?? []).map((edge) => [edge.key, edge]));
  return set.edges.map((edge) => byKey.get(edgeKey(session.body, edge.a, edge.m, edge.b))).filter(Boolean);
}
// A set whose size has not been set by hand (`auto`) shows the start size for its edges (round-start.js): A, and B and the end
// radius while they follow A.
function applyRoundStart(session, set, size = roundStartSize(roundSetRecords(session, set), session.inputMesh, session.kind)) {
  set.texts = startedRoundTexts(set.texts, set.touched, size);
}
// The preview of a start size. Should the kernel refuse it, the next smaller start is tried (round-start.js), only while the
// active set's size is still the start the session gave it.
function previewRoundStart(session) {
  if (!isRoundValid(session)) { refreshRound(); return; }
  const set = activeRoundSet(session);
  const tried = set.texts.a;
  void editor.preview(candidateRound()).then((built) => {
    if (built || roundSession !== session || !set.auto || set.texts.a !== tried || !editor.state.error || editor.state.pending) return;
    const next = smallerRoundStart(toNumber(tried));
    if (next === null) return;
    applyRoundStart(session, set, next);
    previewRoundStart(session);
    render(editor.state);
  });
}
// After a change to the edges or the type: a set still at its start size takes the start for its edges again.
function refreshRoundStart() {
  for (const set of roundSetsOf(roundSession)) if (set.auto && set.edges.length) applyRoundStart(roundSession, set);
  if (activeRoundSet(roundSession).auto) previewRoundStart(roundSession);
  else refreshRound();
}
// `points` (flat world-space lists) outline the edges being rounded; a re-edit has only the
// stored straight-line ends to draw, since the edges themselves are gone from the model.
// A new round opens at the start size (`start`, round-start.js). It opens with no size (`start: false`) when the size is set at once
// by what opened it: a drag that begins on the handles of an edge selection (the size starts from the handle under the pointer),
// and an armed Fillet (`armed`, auto-invoke), which as in Plasticity starts from zero and takes its size from the drag, the D / C
// keys or typing. `place`: { key, point, tangent }, where its edge was clicked (the handle sits there).
function beginRound(index, initial, points, frames = null, inputMesh = null, { start = true, armed = false, place = null } = {}) {
  const made = Boolean(initial.size);
  const fresh = index === null && !made;
  const lines = (edges) => edges.filter((edge) => edge.a.some((value, axis) => value !== edge.b[axis])).map((edge) => [...edge.a, ...edge.b]);
  roundSession = {
    body: initial.body, edges: initial.edges.map((edge) => ({ ...edge })), kind: initial.kind, frames,
    texts: roundTexts(initial, made, setExpressions(initial, '')),
    // A new round keeps B (and a variable fillet's end radius) equal to A until set on its own; an existing round has them set,
    // except B of a plain round (one size), which follows A as in a new one (round-start.js roundTouched).
    touched: roundTouched(initial, made), points, drag: null,
    // A new round's size is the start size until it is typed or dragged (`auto`); one opened with no size never takes the start.
    auto: fresh && start,
    // A chamfer opened as one (Chamfer command, or an existing equal chamfer) starts as Equal Distance; a fillet switched to a chamfer
    // keeps both sizes (Two Distances), as it always did.
    chamferType: initial.chamferType === 'angle' ? 'angle' : initial.kind === 'chamfer' && chamferTypeOf(initial) === 'equal' ? 'equal' : 'two',
    radiusType: initial.kind === 'fillet' ? radiusTypeOf(initial) : 'constant',
    chain: initial.chain === false ? false : true,
    extra: (initial.sets ?? []).map((set, i) => ({ edges: set.edges.map((edge) => ({ ...edge })), frames: set.edges.map(() => null), points: lines(set.edges), texts: roundTexts(set, true, setExpressions(initial, `sets.${i}.`)), touched: roundTouched(set, true), auto: false })),
    active: 0, inputMesh: inputMesh ?? (index === null ? editor.state.mesh : null), armed, place,
  };
  // A new round opens at the start size for its edges (round-start.js), never at the size of an earlier round.
  if (fresh && start) applyRoundStart(roundSession, roundSession);
  preselectKey = null;
  preselectEdgeKey = null;
  selection = [];
  notice = '';
  pressPullArmed = false;
  const started = roundSession;
  if (!editor.begin(index === null ? initial : null, index)) roundSession = null;
  else if (fresh && start && isRoundValid(started)) previewRoundStart(started);
  else if (!started.inputMesh) void editor.inputMesh().then((mesh) => {
    if (roundSession !== started || !mesh) return;
    started.inputMesh = mesh;
    // Edges found again where they are now make a new candidate: its exact preview is asked for at once, as for a typed size (the
    // preview on screen, if any, is of the edges as stored, and the instant preview would otherwise stand in for it indefinitely).
    if (refreshRoundEdges(started, mesh)) roundExact();
    render(editor.state);
  });
  highlighted = undefined;
  render(editor.state);
}
// A re-edited round whose edges an earlier step has moved since: each stored edge found again by its name on the model before the
// round (topology-names.js refreshEdgeRefs) takes the edge's current position, so it is outlined, picked and toggled where it is
// now, and OK stores it there. Edges without a name, or not found, are left as stored (the kernel reports those). -> whether any
// edge moved.
function refreshRoundEdges(session, mesh) {
  const records = (mesh?.edges ?? []).filter((edge) => edge.body === session.body);
  if (!records.length) return false;
  let changed = false;
  for (const set of roundSetsOf(session)) {
    const before = set.edges;
    set.edges = refreshEdgeRefs(before, records, edgeMatches);
    const moved = set.edges.map((edge, at) => edge !== before[at]);
    if (!moved.some(Boolean)) continue;
    changed = true;
    // The outline: each edge's current samples where it was found, else the straight line between its stored ends (one per edge, in
    // edge order, as for a new round).
    const byKey = new Map(records.map((record) => [record.key, record]));
    const found = set.edges.map((edge) => byKey.get(edgeKey(session.body, edge.a, edge.m, edge.b)));
    set.points = set.edges.map((edge, at) => found[at]?.points ?? [...edge.a, ...edge.b]);
    // The handle frame of a moved edge is its record's (which way each face runs from where the edge is now).
    if (Array.isArray(set.frames)) set.frames = set.frames.map((frame, at) => (moved[at] && frameOfRecord(found[at])) || frame);
  }
  return changed;
}
function editRound(index) {
  const state = editor.state;
  const feature = state.features[index];
  if (sketchUI?.active || !isRound(feature) || kernelState !== 'ready' || state.pending || state.draft || current().state.phase !== 'idle' || moveSession || faceSession || extrudeSession || combineSession || splitUI?.active || modifyUI?.active || planeSession || inspectUI?.active || solidAnalysisUI?.active || assetUI?.active || libraryUI?.active) return;
  const lines = feature.edges.filter((edge) => edge.a.some((value, axis) => value !== edge.b[axis])).map((edge) => [...edge.a, ...edge.b]);
  const frames = state.mesh?.roundFrames?.[feature.id];
  beginRound(index, feature, lines, feature.edges.map((_, at) => frameOfRecord(frames?.[at])));
}
// Fillet (F, ribbon, Modify menu) and Chamfer: open the round session for the selected edges at once. Selected faces give all
// their edges, a selected body all of its edges (Fusion's face and body selection for Fillet/Chamfer).
function startRound(kind = 'fillet') {
  const state = editor.state;
  if (sketchUI?.active || kernelState !== 'ready' || state.pending || state.draft || current().state.phase !== 'idle' || moveSession || faceSession || extrudeSession || roundSession || combineSession || splitUI?.active || modifyUI?.active || planeSession || inspectUI?.active || solidAnalysisUI?.active || assetUI?.active || libraryUI?.active) return;
  let picked = selectedEdgeRecords(state.mesh);
  if (!picked.length && (selectedKeys.length || selection.length)) {
    const roundable = state.mesh?.edges ?? [];
    const faces = resolveSelection(selectedKeys, state.mesh?.faces ?? []);
    picked = faces.length ? roundable.filter((edge) => faces.some((face) => face.body === edge.body && edge.faces?.includes(face.index))) : roundable.filter((edge) => edge.body === selection[0]);
  }
  const word = kind === 'chamfer' ? 'Chamfer' : 'Fillet';
  if (!picked.length) {
    // Nothing selected: the command opens empty and waits for edges (clicked on the model: an edge, a face's edges, a body's), as
    // Shell does; the first edge picked decides the body.
    selectedKeys = [];
    beginRound(null, { type: 'round', body: '', edges: [], kind, size: 0 }, [], []);
    return;
  }
  if (picked.some(edge => edge.roundable === false)) {
    refuse(`${word} · this selection includes an edge that cannot be rounded`);
    return;
  }
  if (new Set(picked.map((edge) => edge.body)).size > 1) {
    refuse(`${word} · select edges of one body at a time`);
    return;
  }
  selectedKeys = [];
  beginRound(null, roundFromEdges(picked, kind), picked.map((edge) => edge.points), picked.map(frameOfRecord), null, { place: clickedPlace(picked) });
}
// Where one of `records` was last clicked, for the handle (null: none of them was).
const clickedPlace = (records) => (lastEdgeClick && records.some((edge) => edge.key === lastEdgeClick.key) ? lastEdgeClick : null);
// An armed Fillet becomes the Fillet session when something is set: the handle is pressed, D / C / A / T is pressed, or the panel
// is used. It opens with no size (the handle starts from zero, as it is drawn) and the handle where the edge was clicked.
function startAutoRound() {
  if (roundSession || !armedEdges) return false;
  const picked = armedEdges;
  if (!selectionAllowed(editor.state)) return false;
  beginRound(null, roundFromEdges(picked), picked.map((edge) => edge.points), picked.map(frameOfRecord), null, { start: false, armed: true, place: clickedPlace(picked) });
  return Boolean(roundSession);
}
// The D / C / A / T keys of a Fillet (round-auto.js roundSessionKey), in its session or while it is armed; and, while a value
// follows the pointer, Enter (fixes it, as Plasticity's Enter does) and a digit (fixes it and types into the handle's field).
// Esc is not taken: it cancels the session as everywhere. -> true when the key was the Fillet's.
function roundKey(event) {
  if (!roundGizmo || editable(event.target) || document.querySelector('dialog[open]')) return false;
  const live = Boolean(roundSession) && editor.state.draft?.type === 'round' && !editor.state.pending;
  const following = live ? roundGizmo.following : null;
  if (following && event.key === 'Enter') { event.preventDefault(); event.stopPropagation(); if (!event.repeat) roundGizmo.endFollow(); return true; }
  // The handle's typed field takes the focus as the value is fixed; the character goes into it, replacing the value.
  if (following && /^[-0-9.]$/.test(event.key) && !event.ctrlKey && !event.metaKey && !event.altKey) { roundGizmo.endFollow(); gizmoField?.focus(); return true; }
  const action = roundSessionKey(event);
  if (!action) return false;
  if (live && roundSession.drag && !following) return false;
  // Armed: A (chamfer angle) needs a distance first, so with none it stays Appearance's key.
  if (!live && (action === 'angle' || !startAutoRound())) return false;
  event.preventDefault();
  event.stopPropagation();
  if (following) roundGizmo.endFollow();
  if (action === 'chain') { roundSession.chain = roundSession.chain === false; refreshRound(); return true; }
  roundFollow(action);
  return true;
}
// D / C: the size follows the pointer from where it is (no button held) until a click; D makes it a fillet and C a chamfer, of the
// size it had, with one size for both sides of the edge (the one handle). A: the chamfer angle follows the pointer turning about
// the handle, as a Distance and Angle chamfer; it needs a size first.
function roundFollow(mode) {
  if (!roundSession || !editor.state.draft || editor.state.pending) return;
  const set = activeRoundSet(roundSession);
  const box = container.getBoundingClientRect();
  const spot = roundGizmo.spot('a');
  const at = lastPointer.inside ? { x: lastPointer.x, y: lastPointer.y } : spot ? { x: box.left + spot.x, y: box.top + spot.y } : { x: box.left + box.width / 2, y: box.top + box.height / 2 };
  if (mode === 'angle') {
    if (!(Math.abs(toNumber(set.texts.a)) >= MIN_ROUND_SIZE)) { noteInPanel('round', 'Chamfer angle · set a distance first (D or C, or type it)'); return; }
    if (roundSession.kind !== 'chamfer' || roundSession.chamferType !== 'angle') {
      Object.assign(roundSession, { kind: 'chamfer', chamferType: 'angle' });
      if (!Number.isFinite(toNumber(set.texts.angle, 'deg'))) set.texts.angle = '45';
      refreshRound();
    }
    roundGizmo.follow('a', { ...at, mode: 'angle', angle: toNumber(set.texts.angle, 'deg') });
    return;
  }
  // One size for both sides: B follows A again (a Two Distances chamfer becomes Equal Distance; a Distance and Angle one keeps its angle).
  for (const item of roundSetsOf(roundSession)) { item.texts.b = item.texts.a; item.touched.b = false; }
  roundSession.fieldHandle = 'a';
  if (mode === 'chamfer') Object.assign(roundSession, { kind: 'chamfer', chamferType: roundSession.chamferType === 'angle' ? 'angle' : 'equal' });
  else roundSession.kind = 'fillet';
  render(editor.state);
  roundGizmo.follow('a', { ...at, mode });
}
// A right click (a press and release that does not move) accepts the open Fillet, as in Plasticity; with no size at all it ends it
// with nothing made, and a size that is not valid shows why, as OK does.
function roundRightClick() {
  if (roundGizmo?.following) roundGizmo.endFollow();
  if (!roundSession || !editor.state.draft || editor.state.pending) return;
  const anySize = roundSetsOf(roundSession).some((set) => Number.isFinite(toNumber(set.texts.a)) && toNumber(set.texts.a) !== 0);
  if (!anySize && !isRoundValid(roundSession)) { cancelAll(); return; }
  void confirmAndRefocus();
}
// A size typed in the panel or the handle's field: a minus makes it a chamfer, as in Plasticity, without rewriting what is being
// typed (the field keeps "-2"; the size is 2). Taking the minus away again, while still typing, gives back the kind it had.
function typedRoundSize(id, input) {
  // Typing into a field of an armed Fillet's panel (one that kept the focus) opens the session first.
  if (!roundSession && armedEdges) startAutoRound();
  if (!roundSession) { setRoundSize(id, input.value); return; }
  const { negative, text } = splitTypedSign(input.value, (value) => toNumber(value), formatMm);
  const flip = roundSession.typedFlip;
  let changed = false;
  if (negative && roundSession.kind !== 'chamfer') {
    roundSession.typedFlip = { id, kind: roundSession.kind, chamferType: roundSession.chamferType, radiusType: roundSession.radiusType };
    switchRoundKind(roundSession, 'chamfer', id);
    changed = true;
  } else if (!negative && flip?.id === id && toNumber(text) > 0) {
    Object.assign(roundSession, { kind: flip.kind, chamferType: flip.chamferType, radiusType: flip.radiusType });
    roundSession.typedFlip = null;
    changed = true;
  }
  setRoundSize(id, text, { both: id === 'a' && !roundPairShown(roundSession) });
  if (changed) render(editor.state);
}
// { key, point, tangent } where `record` was clicked at `at` (container pixels), or null.
function edgeClickAt(record, at) {
  const hit = record ? nearestOnEdge(record.points, (point) => viewport.project(point), at) : null;
  return hit ? { key: record.key, point: hit.point, tangent: hit.tangent } : null;
}
function dismissArmedFillet() {
  autoFilletDismissed = selectionKey(selectedEdgeKeys);
  render(editor.state);
}
function refreshRound() {
  if (roundSession) { roundSession.held = null; roundSession.wanted = null; }
  if (isRoundValid(roundSession)) roundExact();
  else { editor.discardPreview(); render(editor.state); }
}
// One size changed by hand or by its handle. B follows A until it has been set on its own; A never follows B.
// `both`: the one bisector handle was dragged, which sets both sides of the edge.
function setRoundSize(id, text, { live = false, both = false } = {}) {
  if (!roundSession || !editor.state.draft || editor.state.pending) return;
  const set = activeRoundSet(roundSession);
  // B follows A until set on its own; A keeps its size when B is set (round-start.js changedRoundTexts).
  Object.assign(set, changedRoundTexts(set.texts, set.touched, id, text, { both: both || !roundShowsB(roundSession), valid: (value) => Number.isFinite(toNumber(value)) }));
  if (id !== 'angle') set.auto = false;
  // A typed size is the user's: it is never held (a refused one shows the kernel's error).
  if (!live) { roundSession.held = null; roundSession.wanted = null; }
  if (live && !isRoundValid(roundSession)) { roundPacer.cancel(); editor.discardPreview(); return; }
  // A handle drag draws its instant preview at the next frame and asks for the exact build when the pointer rests or lets go; a
  // typed size, or a drag that has no instant preview, asks at once (the latest request wins).
  const now = editor.state;
  const instant = live ? roundInstant(now) : null;
  // A drag event that leaves the sizes whose exact preview is already on screen (the press itself) asks for nothing either.
  const exact = live && !instant && !now.error && Boolean(now.previewFeature) && roundEqual(now.previewFeature, candidateRound());
  if (instant || (exact && roundInstant({ ...now, previewFeature: null, error: '' }))) {
    roundPacer.change({ live: true });
    // What is on screen is not the exact result of these sizes from this event on, even before the next frame draws them.
    if (instant) status.dataset.state = 'working';
    scheduleDragRender();
    return;
  }
  roundPacer.cancel();
  roundExact({ quiet: live });
}
// The exact preview of the session's sizes, through the editor. A quiet one (a drag's) never shows a refusal: what the kernel says
// teaches the session the largest size that fits (roundLimitResult). Every request, quiet or not, supersedes the earlier ones.
function roundExact({ quiet = false, size = null } = {}) {
  const session = roundSession;
  if (!session || !isRoundValid(session)) return;
  const serial = (session.exactSerial = (session.exactSerial ?? 0) + 1);
  const handle = session.limitHandle ?? 'a';
  const key = roundLimitKey(session, handle);
  const feature = size === null ? candidateRound() : roundWithSize(session, handle, size);
  const asked = size ?? Math.abs(toNumber(activeRoundSet(session).texts[handle]));
  if (!quiet) { void editor.preview(feature); return; }
  void editor.preview(feature, { quiet: true }).then((result) => {
    if (roundSession !== session) return;
    if (session.exactSerial !== serial || result?.stale) {
      // Superseded, but built: whether its size fitted still holds for the same round, so a drag that outruns the kernel still
      // stops at the largest size that fits (the next pointer event holds it; the newest request's answer drives the search).
      if ((result?.ok || result?.error) && roundLimitKey(session, handle) === key) session.limit = recordLimit(limitFor(session.limit, key), asked, result.ok, { probe: size !== null, ceiling: refusesLarger(result.error) });
      return;
    }
    roundLimitResult(session, key, asked, result, size !== null);
  });
}
// The round with the size of `handle` (and B too, when one handle sets both) replaced by `size`.
function roundWithSize(session, handle, size) {
  const set = activeRoundSet(session);
  const saved = { ...set.texts };
  set.texts[handle] = formatMm(size);
  if (handle === 'a' && (!roundPairShown(session) || !roundShowsB(session))) set.texts.b = set.texts.a;
  try { return candidateRound(); } finally { Object.assign(set.texts, saved); }
}
// What the largest-size search knows holds for the round without the dragged size: its edges, kind, type and other sizes.
function roundLimitKey(session, handle) {
  const set = activeRoundSet(session);
  const saved = { ...set.texts };
  set.texts[handle] = '';
  if (handle === 'a' && !roundPairShown(session)) set.texts.b = '';
  try { return JSON.stringify(roundOfSession(session)); } finally { Object.assign(set.texts, saved); }
}
// A quiet exact build of `asked` mm came back. Remember whether it fitted; while the size the drag wants has been refused, hold its
// handle at the largest size that fitted below it and try the sizes between the two (one exact build at a time, the newest request
// winning; round-limit.js); when nothing below fits at all, ask once more out loud so the kernel's reason shows, as for a typed size.
function roundLimitResult(session, key, asked, result, probe) {
  session.limit = recordLimit(limitFor(session.limit, key), asked, result.ok, { probe, ceiling: refusesLarger(result.error) });
  const handle = session.limitHandle ?? 'a';
  // What the drag wants now (the pointer may have moved on since this was asked), or what was asked.
  const wanted = session.wanted ?? asked;
  const { size, held } = heldSize(session.limit, wanted);
  if (!held) { if (session.held) { session.held = null; renderInDrag(); } return; }
  session.held = { wanted, size };
  if (size !== null) {
    const set = activeRoundSet(session);
    const text = formatMm(size);
    if (set.texts[handle] !== text) {
      set.texts[handle] = text;
      if (handle === 'a' && !roundPairShown(session)) set.texts.b = text;
      else if (handle === 'a' && !roundShowsB(session)) set.texts.b = text;
    }
  }
  const next = nextLimitProbe(session.limit, wanted);
  if (next !== null) { roundExact({ quiet: true, size: next }); renderInDrag(); return; }
  if (size === null) { session.held = null; roundExact(); renderInDrag(); return; }
  // Settled: show the exact result of the largest size that fits, unless it is on screen already.
  const state = editor.state;
  if (!(state.previewFeature && roundEqual(state.previewFeature, candidateRound()) && !state.previewPending)) roundExact({ quiet: true });
  renderInDrag(state);
}
// The status bar's note while a drag is held below the size it wants: "largest that fits" only once every size between the two has
// been built and refused (round-limit.js); while the search runs, and when it ran out of builds first, only what it has found.
function roundHeldNote(session) {
  if (!session?.held || session.held.size === null) return '';
  const { limit } = session, { wanted } = session.held;
  if (limitVerified(limit, wanted)) return ' · largest that fits';
  return limitSettled(limit, wanted) ? ' · largest found that fits' : ' · largest found so far (searching…)';
}
// A click inside the round session adds or removes edges of the active set on the model before the round: an edge itself, every
// edge of a face, and (from the Browser) every edge of the body. Edges of another body are refused.
function roundToggleEdges(records) {
  const set = activeRoundSet(roundSession);
  // A round opened with nothing selected (or emptied again) takes the body of the first edge picked.
  if (records.length && roundSetsOf(roundSession).every((item) => !item.edges.length)) roundSession.body = records[0].body;
  const usable = records.filter((edge) => edge.body === roundSession.body);
  if (!usable.length) { noteInPanel('round', 'Fillet / Chamfer · pick edges of the same body'); return; }
  const keyOf = (edge) => edgeKey(roundSession.body, edge.a, edge.m, edge.b);
  const held = new Set(roundSetsOf(roundSession).flatMap((item) => item.edges.map(keyOf)));
  const mine = new Set(set.edges.map(keyOf));
  const remove = usable.every((edge) => mine.has(edge.key));
  if (remove) {
    const drop = new Set(usable.map((edge) => edge.key));
    const keep = set.edges.map((edge, at) => [edge, at]).filter(([edge]) => !drop.has(keyOf(edge)));
    set.edges = keep.map(([edge]) => edge);
    set.frames = keep.map(([, at]) => set.frames?.[at] ?? null);
    set.points = (set.points ?? []).filter((_, at) => keep.some(([, index]) => index === at));
  } else {
    for (const edge of usable) {
      if (held.has(edge.key)) continue;
      set.edges.push(edgeReferenceOf(edge));
      (set.frames ??= []).push(frameOfRecord(edge));
      (set.points ??= []).push(edge.points);
    }
  }
  notice = '';
  refreshRoundStart();
}
function roundPickAt(event) {
  if (!roundSession || !editor.state.draft || editor.state.pending || !roundSession.inputMesh) return;
  const open = roundSetsOf(roundSession).every((item) => !item.edges.length);
  const records = (roundSession.inputMesh.edges ?? []).filter((edge) => open || edge.body === roundSession.body);
  const edge = records.length ? viewport.pickInspectEdge(records, event.clientX, event.clientY, 7) : null;
  if (edge) {
    // An edge added by a click takes the handle, at the point clicked.
    const set = activeRoundSet(roundSession);
    const adding = !set.edges.some((item) => edgeKey(roundSession.body || edge.body, item.a, item.m, item.b) === edge.key);
    const place = adding ? edgeClickAt(edge, relativePoint(event)) : null;
    roundToggleEdges([edge]);
    if (place && roundSession) { roundSession.place = place; render(editor.state); }
    return;
  }
  const face = viewport.pickInputFace(event.clientX, event.clientY);
  if (face) roundToggleEdges(records.filter((item) => item.faces?.includes(face.index) && face.body === item.body));
}
function roundPickBody(id) {
  if (!roundSession || !editor.state.draft || editor.state.pending || !roundSession.inputMesh) return;
  roundToggleEdges((roundSession.inputMesh.edges ?? []).filter((edge) => edge.body === id));
}
roundButton.addEventListener('click', () => startRound());
roundOk.addEventListener('click', () => { void confirm(); });
// Cancel of an armed Fillet puts it away and keeps the selection, as Esc does.
roundCancel.addEventListener('click', () => { if (!roundSession && armedEdges) { dismissArmedFillet(); return; } cancelAll(); });
// With the one bisector handle shown (equal sizes), Radius / Distance A is the size of both sides, as the handle is.
roundSize.addEventListener('input', () => typedRoundSize('a', roundSize));
roundSize2.addEventListener('input', () => typedRoundSize('b', roundSize2));
// The typing is over: a minus typed stays a chamfer.
for (const input of [roundSize, roundSize2]) input.addEventListener('change', () => { if (roundSession) roundSession.typedFlip = null; });
// Using the panel of an armed Fillet (a field, a type, an option) opens the Fillet session first, so the control acts on it.
roundPanel.addEventListener('pointerdown', (event) => { if (!roundSession && armedEdges && event.target.closest('input, select, button') && event.target !== roundCancel) startAutoRound(); }, true);
roundPanel.addEventListener('focusin', (event) => { if (!roundSession && armedEdges && event.target !== roundCancel) startAutoRound(); });
roundEnd.addEventListener('input', () => setRoundSize('end', roundEnd.value));
roundAngle.addEventListener('input', () => setRoundSize('angle', roundAngle.value));
const roundLive = () => roundSession && editor.state.draft && !editor.state.pending;
roundRadiusType.addEventListener('change', () => { if (roundLive()) { roundSession.radiusType = roundRadiusType.value; refreshRound(); } });
roundChamferType.addEventListener('change', () => { if (roundLive()) { roundSession.chamferType = roundChamferType.value; refreshRound(); } });
roundChain.addEventListener('change', () => { if (roundLive()) { roundSession.chain = roundChain.checked; refreshRound(); } });
roundAddSet.addEventListener('click', () => {
  if (!roundLive()) return;
  // A new edge set starts new: at the start size for the edges picked into it, B and the end radius following A, a 45° angle.
  const set = { edges: [], frames: [], points: [], texts: roundTexts({}, false), touched: { a: false, b: false, end: false }, auto: true };
  applyRoundStart(roundSession, set);
  roundSession.extra.push(set);
  roundSession.active = roundSession.extra.length;
  notice = 'Fillet / Chamfer · click edges or faces for the new edge set';
  refreshRound();
});
roundSetsHost.addEventListener('click', (event) => {
  const button = event.target.closest('[data-set]');
  if (!button || !roundLive()) return;
  roundSession.active = Number(button.dataset.set);
  render(editor.state);
});
roundKindButtons.forEach((button) => button.addEventListener('click', () => {
  if (!roundSession || !editor.state.draft || editor.state.pending) return;
  roundSession.kind = button.dataset.roundKind;
  refreshRoundStart();
}));

// ---- Shell (Modify > Shell) ---------------------------------------------------------------
// Command first or select first: pick the exact faces to remove (curved ones too) on the canvas, or a body in the Browser (or in
// Body mode) to hollow it with no opening. Faces and the body are picked on `inputMesh`, the frozen model before the shell, so they stay
// editable while the live OCCT preview, which no longer contains the faces being removed, is shown. Inside, Outside or Both each have a
// precise thickness field and a canvas handle; OK/Enter is one history step, Esc restores. Function declarations on purpose:
// render() reads them before the rest of this file has run.
function isShellValid() {
  if (!shellSession) return false;
  try { validateShell(shellOfSession(shellSession, 'x')); return true; } catch { return false; }
}
function shellInvalidReason() {
  try { validateShell(shellOfSession(shellSession, 'x')); return ''; } catch (cause) { return cause instanceof Error ? cause.message : String(cause); }
}
function candidateShell() { return shellOfSession(shellSession, editor.state.draft.id); }
function shellFaceRecords(session) {
  return session.inputMesh && session.body ? resolveFaces(session.inputMesh, session.body, session.faces).filter(Boolean) : [];
}
function shellHoverRecord(session) {
  return session.hover && session.inputMesh ? session.inputMesh.faces.find((face) => face.body === session.hover.body && face.index === session.hover.index) ?? null : null;
}
function shellBodyName(state, id) {
  const bodies = (shellSession?.inputMesh ?? state.mesh)?.bodies ?? [];
  const index = bodies.findIndex((body) => body.id === id);
  return index < 0 ? id : `Body${index + 1}`;
}
function shellBusy() {
  return !shellSession || !editor.state.draft || editor.state.pending || kernelState !== 'ready';
}
// Keeps the preview in step with the selection and values: a valid shell previews, an incomplete one shows the model to pick from.
// Nothing here touches history.
function afterShellChange() {
  const state = editor.state;
  if (!shellSession || !state.draft || state.pending) return;
  // A typed value or a new selection asks for its exact build at once.
  shellCommand.pacer.cancel();
  if (isShellValid()) void editor.preview(candidateShell());
  else editor.discardPreview();
  // A drag that has no instant preview draws its next frame with the drag (drawDragFrame).
  if (handleDragging()) scheduleDragRender(); else render(editor.state);
}
function shellPickAt(event) {
  if (shellBusy()) return;
  if (shellSession.field === 'body') {
    const id = viewport.pickBody(event.clientX, event.clientY);
    if (!id) return;
    Object.assign(shellSession, pickShellBody(shellSession, id));
  } else {
    const face = viewport.pickInputFace(event.clientX, event.clientY);
    if (!face) return;
    Object.assign(shellSession, pickShellFace(shellSession, face));
  }
  afterShellChange();
}
// A Browser row: the whole body, closed.
function shellPickBodyId(id) {
  if (shellBusy() || !id || !(shellSession.inputMesh ?? editor.state.mesh)?.bodies.some((body) => body.id === id)) return;
  Object.assign(shellSession, pickShellBody(shellSession, id));
  afterShellChange();
}
function setShellThickness(side, text) {
  if (!shellSession || !editor.state.draft || editor.state.pending) return;
  shellSession.texts[side] = text;
  shellSession.notice = '';
  afterShellChange();
}
function beginShell(index, session, inputMesh) {
  shellSession = session;
  shellSession.inputMesh = inputMesh;
  shellSession.hover = null;
  selectedKeys = [];
  selectedEdgeKeys = [];
  preselectKey = null;
  preselectEdgeKey = null;
  selection = [];
  selectedPlaneId = null;
  clearExtraSelection();
  cycleMemory = null;
  notice = '';
  const started = shellSession;
  if (!editor.begin(index === null ? shellOfSession(started) : null, index)) shellSession = null;
  highlighted = undefined;
  selectionSignature = undefined;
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
  const faces = picked.length ? exactFacesOf(picked, state.mesh) : [];
  const body = faces[0]?.body ?? selection.find((id) => isShellBody(state.mesh, id)) ?? '';
  // Thicknesses and direction as last committed (remembered.js), else the built-in 2 mm inside.
  const thickness = (side) => rememberedText(`shell.${side}`, '', { test: (value) => value >= MIN_SHELL_THICKNESS });
  const expressions = Object.fromEntries([['insideThickness', thickness('inside')], ['outsideThickness', thickness('outside')]].filter(([, text]) => text));
  const direction = lastValues.get('shell.direction', 'inside', (value) => ['inside', 'outside', 'both'].includes(value));
  beginShell(null, newShellSession({ body, faces: faces.map((face) => shellFaceReference(face)), direction, expressions }), state.mesh);
}
function editShell(index) {
  const feature = editor.state.features[index];
  if (!isShell(feature)) return;
  beginShell(index, sessionFromFeature(feature), null);
}
function renderShell(state, { unavailable, shelling, historical = false }) {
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
shellButton.addEventListener('click', startShell);
modifyShellItem.addEventListener('click', startShell);
shellOk.addEventListener('click', () => { void confirm(); });
shellCancel.addEventListener('click', cancelAll);
shellFacesButton.addEventListener('click', () => { if (!shellBusy()) { shellSession.field = 'faces'; shellSession.notice = ''; render(editor.state); } });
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
  if (sketchUI?.selectedProfile) { pressPullArmed = false; startExtrude(); return; }
  if (selectedEdgeKeys.length) { pressPullArmed = false; startRound(); return; }
  if (selectedKeys.length) { pressPullArmed = false; startModify('offset-face'); return; }
  pressPullArmed = !pressPullArmed;
  notice = pressPullArmed ? 'Press Pull · select a face to offset, an edge to fillet or a sketch profile to extrude · Esc cancels' : '';
  render(editor.state);
}
modifySplitItem.addEventListener('click', startSplit);
splitCancelButton.addEventListener('click', cancelAll);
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
function resolvedDocument(features) { return resolvedOrNull(features) ?? []; }
// The previewed document resolved (previewDocument), or the accepted geometry when there is no preview or it cannot resolve.
function resolvedPreview(state) { return (state.previewFeature ? resolvedOrNull(previewDocument(state)) : null) ?? resolvedDocument(geometryFeatures(state)); }
// What a plane under construction can refer to: every feature before it.
function planeContext(state) {
  // Only geometry that is in the model at that point: nothing after the marker, suppressed or broken.
  const before = resolvedDocument(featuresBefore(state, planeToolState.state.index ?? Infinity));
  return { before, ids: new Set(state.features.map(({ id }) => id)) };
}
function planeLabel(feature) { return describeFeature(feature).replace(/^Plane · /, ''); }
function candidatePlane() {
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
function planeCandidate(event, state) {
  const wanted = planeToolState.wants();
  if (!wanted) return null;
  for (const kind of [wanted, ...planeToolState.wantsAny().filter((other) => other !== wanted)]) {
    const candidate = planeCandidateFor(kind, event, state);
    if (candidate) return candidate;
  }
  return null;
}
// Highlights for the references chosen so far and for the candidate under the pointer.
function planeEffects(state, mesh) {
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
function constructionScene(state, mesh, fx, support) {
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
function applyPlanePick(kind, ref, name = null) {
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
  planeSession = { hasDraft: false, drag: null, hover: null };
  const state = editor.state;
  prefillPlane(state);
  selectedKeys = [];
  selectedEdgeKeys = [];
  selection = [];
  preselectKey = null;
  preselectEdgeKey = null;
  selectedPlaneId = null;
  notice = '';
  highlighted = undefined;
  syncPlane();
}
function editPlane(index) {
  const state = editor.state;
  const feature = state.features[index];
  if (!isConstruction(feature) || !canStartPlane()) return;
  planeToolState.load(feature, index);
  planeSession = { hasDraft: false, drag: null, hover: null };
  selectedKeys = [];
  selectedEdgeKeys = [];
  selection = [];
  selectedPlaneId = null;
  if (!editor.begin(null, index)) { planeSession = null; planeToolState.cancel(); return; }
  planeSession.hasDraft = true;
  highlighted = undefined;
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
    selectedPlaneId = selectedPlaneId === id ? null : id;
    selectedKeys = []; selectedEdgeKeys = []; selection = [];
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
  selectedPlaneId = selectedPlaneId === id ? null : id;
  selectedKeys = [];
  selectedEdgeKeys = [];
  selection = [];
  clearExtraSelection();
  render(state);
}
// Browser ▸ Construction: one row per plane, axis and point, an eye to show or hide it (view only, no history); double-click
// (or F2 on the row) renames it as the timeline does.
function renderConstruction(state) {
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
function renameBrowserRow(row, button, id, name) {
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
function renderPlane(state, { unavailable, fx, items }) {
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
function placePlaneLabels() {
  const { labels, dots } = planeLabelState;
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

documentList.add(firstDocument);
activeDoc = firstDocument;
kernelState = firstDocument.kernelState;
kernelError = firstDocument.kernelError;
kernelDetail = firstDocument.kernelDetail;
editor = editorFacade;
homePose = viewport?.viewPose() ?? null;
// Every dimension field of the panels (and the on-canvas fields) takes numbers or expressions.
installExpressionFields(document);
// Every kernel query (Measure, analyses, library capture and search, STEP import, validation) is about the model on screen: the
// features before the marker that are unsuppressed and built. Future, suppressed and broken steps are never part of it.
const activeDocument = () => resolveFeatures(geometryFeatures(editor.state));
if (viewport) threadUI = createThreadUI({editor,viewport,changed:()=>render(editor.state)});
if (viewport) { patternUI = createPatternUI({editor, viewport, container, kernel, changed: () => render(editor.state)}); patternUI.attachListeners(); }
if (viewport) {
  const splitContext = (state) => ({ before: resolvedDocument(featuresBefore(state, state.draftIndex ?? Infinity)), ids: new Set(state.features.map(({ id }) => id)) });
  splitUI = createSplitUI({
    editor, viewport, formatMm, kernelReady: () => kernelState === 'ready', changed: () => render(editor.state), canStart: () => canStartCommand(),
    // Starting a command ends any idle selection: it was only the seed of the two fields.
    prepare: () => {
      selectedKeys = []; selectedEdgeKeys = []; preselectKey = null; preselectEdgeKey = null; selection = []; selectedPlaneId = null;
      clearExtraSelection(); cycleMemory = null; notice = ''; highlighted = undefined; selectionSignature = undefined;
    },
    // An edge of a body (not of a box) is fixed at its picked position; origin axes and box edges are symbolic.
    referenceContext: {
      before: splitContext,
      edge: (edge) => edgeReference(edge.a, edge.b, splitContext(editor.state).before, { moved: edge.moved }),
    },
    referenceLines: (ref) => referenceGeometry(ref, splitContext(editor.state), modelFocus(editor.state.mesh).size / 2)?.points ?? null,
    focusOf: modelFocus,
  });
  splitUI.attachListeners();
  const ownerComponentOf = (body) => { const owner = componentOfBody(assemblyOf(editor.state.metadata), body); return owner && owner.id !== 'root' ? owner.id : null; };
  const componentBodyIds = (id) => componentRows(assemblyOf(editor.state.metadata), editor.state.mesh?.bodies.map(({ id: body }) => body) ?? []).find((row) => row.id === id)?.bodies ?? [];
  alignUI = createAlignUI({
    editor, viewport, formatMm, changed: () => render(editor.state), canStart: () => canStartCommand({ bodies: 1 }), canEdit: () => canStartCommand({ skip: ['pattern'] }),
    prepare: () => { selectedKeys = []; selectedEdgeKeys = []; preselectKey = null; preselectEdgeKey = null; selection = []; selectedPlaneId = null; clearExtraSelection(); notice = ''; highlighted = undefined; selectionSignature = undefined; },
    pickMesh: () => displayedMesh ?? editor.state.mesh, sketches: () => pickableSketches(editor.state), bodyName: (id) => bodyName(editor.state, id),
    ownerOf: ownerComponentOf, componentBodies: componentBodyIds, componentName: (id) => assemblyOf(editor.state.metadata).components.find((item) => item.id === id)?.name ?? id,
    centreOf: (bodies) => selectionCentre(editor.state.mesh, bodies),
  });
  alignUI.attachListeners();
  assembleUI = createAssembleUI({
    editor, viewport, container, changed: () => render(editor.state), canStart: () => canStartCommand(), kernelReady: () => kernelState === 'ready',
    prepare: () => { selectedKeys = []; selectedEdgeKeys = []; preselectKey = null; preselectEdgeKey = null; selection = []; selectedPlaneId = null; clearExtraSelection(); notice = ''; highlighted = undefined; selectionSignature = undefined; },
    notify: moduleNotify, displayName, getSelection: () => selection, showSketching: () => Boolean(sketchUI?.active),
    selectClick: (event) => { const rect = container.getBoundingClientRect(); onSelectClick({ clientX: event.clientX, clientY: event.clientY, x: event.clientX - rect.left, y: event.clientY - rect.top, additive: event.ctrlKey || event.metaKey || event.shiftKey, toggle: event.ctrlKey || event.metaKey, alt: event.altKey, shift: event.shiftKey }); },
    editStep: (index) => editExisting(index), deleteStep: (id) => timelineUI?.requestDelete(id),
  });
  assembleUI.attachListeners();
  assembleBrowser = createAssembleBrowser({
    editor, folder: $('#browser-joints'), assemble: assembleUI, displayName, edit: (index) => editExisting(index),
    drive: (id) => startAssemble('drive', { joint: id }), limits: (id) => startAssemble('limits', { joint: id }),
    rename: (id) => { const row = document.querySelector(`.joint-row[data-joint="${id}"]`); const button = row?.querySelector('.joint-name'); if (row && button) renameBrowserRow(row, button, id, displayName(editor.state.features, id)); },
    remove: (id) => timelineUI?.requestDelete(id), changed: () => render(editor.state),
  });
  appearanceUI = createAppearanceUI({
    editor, viewport, container, changed: () => render(editor.state), canStart: () => canStartCommand(),
    getSelection: () => {
      const faces = resolveSelection(selectedKeys, editor.state.mesh?.faces ?? []);
      const unique = [...new Map(faces.map((face) => [`${face.body}|${face.index}`, face])).values()];
      return { bodies: [...selection], faces: unique, components: selectedComponentIds.filter((id) => id !== 'root') };
    },
    clearSelection: () => clearAllSelection(), ownerOf: ownerComponentOf,
  });
  appearanceUI.attachListeners();
  materialUI = createMaterialUI({
    editor, viewport, container, changed: () => render(editor.state), canStart: () => canStartCommand(),
    getSelection: () => ({ bodies: [...selection], components: selectedComponentIds.filter((id) => id !== 'root') }),
    clearSelection: () => clearAllSelection(), ownerOf: ownerComponentOf,
    densityOf: (id) => densityOfBody(editor.state, id), volumeOf: (id) => exactVolumeOf(editor.state, id), bodyName: (id) => bodyName(editor.state, id),
  });
  materialUI.attachListeners();
  parametersUI = createParametersUI({ editor, changed: () => render(editor.state), selectFeature: (id) => timelineUI?.select(id) });
  parametersUI.attachListeners();
  modifyUI = createModifyUI({
    editor, viewport, formatMm, kernelReady: () => kernelState === 'ready', changed: () => render(editor.state), canStart: () => canStartCommand(),
    gizmoHost: modifyGizmoHost,
    prepare: () => {
      selectedKeys = []; selectedEdgeKeys = []; preselectKey = null; preselectEdgeKey = null; selection = []; selectedPlaneId = null; pressPullArmed = false;
      clearExtraSelection(); cycleMemory = null; notice = ''; highlighted = undefined; selectionSignature = undefined;
    },
    // Split Face can use the curves of a sketch before this step.
    sketches: (state) => featuresBefore(state, state.draftIndex ?? Infinity).filter((feature) => feature.type === 'sketch' && feature.timelineSuppressed !== true).map((feature) => ({ id: feature.id, name: displayName(state.features, feature.id) })),
    vertexCandidates: (mesh) => vertexRecords(mesh).map((vertex) => ({ point: vertex.point })),
  });
  modifyUI.attachListeners();
  formUI = createFormUI({
    editor, viewport, container, formatMm, kernelReady: () => kernelState === 'ready', changed: () => render(editor.state), canStart: () => canStartCommand(),
    sketchHidden: (id) => Boolean(sketchUI?.isHidden(id)),
    // Starting a command ends any idle selection: it was only the seed of the fields.
    prepare: () => {
      selectedKeys = []; selectedEdgeKeys = []; preselectKey = null; preselectEdgeKey = null; selection = []; selectedPlaneId = null;
      clearExtraSelection(); cycleMemory = null; notice = ''; highlighted = undefined; selectionSignature = undefined;
    },
  });
  formUI.attachListeners();
  createUI = createCreateUI({
    editor, viewport, container, formatMm, kernelReady: () => kernelState === 'ready', changed: () => render(editor.state), canStart: () => canStartCommand(),
    instant: { live: () => holeCommand.live(), end: () => holeCommand.end() },
    sketchHidden: (id) => Boolean(sketchUI?.isHidden(id)),
    prepare: () => {
      selectedKeys = []; selectedEdgeKeys = []; preselectKey = null; preselectEdgeKey = null; selection = []; selectedPlaneId = null;
      clearExtraSelection(); cycleMemory = null; notice = ''; highlighted = undefined; selectionSignature = undefined;
    },
  });
  createUI.attachListeners();
}
if (viewport) {
  inspectUI = createInspectUI({
    viewport, container, kernel, getState: () => editor.state, bodyName, sketchName,
    sketchHidden: (id) => Boolean(sketchUI?.isHidden(id)),
    resolveDocument: activeDocument, changed: () => render(editor.state), mass: inspectMass,
    components: {
      byId(id) { const row = componentRows(assemblyOf(editor.state.metadata), editor.state.mesh?.bodies.map((body) => body.id) ?? []).find((item) => item.id === id); return row ? { id, name: row.name, bodies: row.bodies } : null; },
      ownerOf(body) { const assembly = assemblyOf(editor.state.metadata); const id = componentOfBody(assembly, body).id; return this.byId(id); },
    },
  });

}
if (viewport) solidAnalysisUI=createSolidAnalysisUI({
  getAssembly:()=>assemblyOf(editor.state.metadata),
  onCreateComponents:(payload)=>Boolean(assetUI?.startOverlaps(payload)),
  viewport,container,kernel,store:analysisStore,getState:()=>editor.state,
  resolveDocument:activeDocument,bodyName,changed:()=>render(editor.state),canStart:()=>canStartCommand(),
  // One density per body (materials.js): its physical material; a body with none has no density.
  physicalDensity:(body)=>{const found=bodyMaterial(materialsOf(editor.state.metadata),body,ownerChainOf(assemblyOf(editor.state.metadata)));return found?{density:found.material.density,material:found.material}:null;},
});
if (viewport) drawingUI = createDrawingUI({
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
});
if (viewport) assetUI = createAssetUI({
  editor, container, kernel, viewport, resolveDocument: activeDocument,
  getSelection: () => selection, canStart: () => canStartCommand(), notify: moduleNotify, changed: () => render(editor.state),
  selectBodies: (ids) => setBodySelection(ids),
});
if (viewport) insertUI = createInsertUI({
  editor, viewport, container, formatMm, kernelReady: () => kernelState === 'ready',
  changed: () => render(editor.state),
  canStart: () => idleForInsert(editor.state),
  prepare: () => { selectedKeys = []; selectedEdgeKeys = []; preselectKey = null; preselectEdgeKey = null; selection = []; selectedPlaneId = null; clearExtraSelection(); closeMenu(); },
  sketchUI: () => sketchUI, timeline: () => timelineUI,
  notify: moduleNotify,
});
for (const item of insertMenuItems) item.addEventListener('click', () => { closeMenu(); void insertUI?.start(item.dataset.insert); });
for (const item of document.querySelectorAll('[data-sketch-insert]')) item.addEventListener('click', () => { void insertUI?.start(item.dataset.sketchInsert); });
canvasButton?.addEventListener('click', () => { closeMenu(); void insertUI?.start('canvas'); });
if (viewport) libraryUI = createLibraryUI({
  editor, kernel, container, resolveDocument: activeDocument, assetUI, onNamed: (name) => projectUI?.setName(name),
  getMeshBodies: () => editor.state.mesh?.bodies ?? [], getSelection: () => selection, getActiveComponent: () => componentUI?.active ?? 'root',
  canStart: () => canStartCommand(), notify: moduleNotify, changed: () => render(editor.state),
});
if (viewport && solidAnalysisUI) componentUI = createComponentUI({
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
});
if (viewport) sketchUI = createSketchUI({
  instant: { begin: () => { profileDragging = true; profileCommand.pacer.begin(); }, live: () => profileCommand.live(),
    end: () => { profileDragging = false; profileCommand.pacer.end(); scheduleDragRender(); }, cancel: () => profileCommand.pacer.cancel(), shown: () => Boolean(profileShown) },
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
  selectedSupport: () => { const faces = resolveSelection(selectedKeys, editor.state.mesh?.faces ?? []); const face = faces.length === 1 && faces[0].plane ? faces[0] : null; selectedKeys = []; selectedEdgeKeys = []; selection = []; return face ? supportFromPick({kind:'face',face}) : null; },
  changed: () => { selectedKeys = []; selectedEdgeKeys = []; selection = []; preselectKey = null; preselectEdgeKey = null; clearExtraSelection(); render(editor.state); }, closeMenu: () => closeMenu(),
  visibilityChanged: () => render(editor.state),
  extrudePickingChanged: () => render(editor.state),
  selectSketch: (id, additive) => {
    if (moveSession?.objectType === 'sketches') { toggleMoveSketch(id); return; }
    const picks = (sketchUI?.idleGeometry() ?? []).filter((curve) => curve.sketch === id).map((curve) => ({ kind: 'sketch', key: curve.key }));
    if (picks.length) commitSelection(applyPicks(picks, additive ? 'add' : 'replace'));
  },
});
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
  hiddenPlanes = new Set(view?.hiddenPlanes ?? []);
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
    if (kind === 'note' && text) { projectNote = text; projectNoteOwner = owner; } else if (projectNoteOwner === owner) projectNote = '';
    if (!kind && text) { notice = text; noticeFrom = { owner, text, doc }; } else if (noticeFrom?.owner === owner && noticeFrom.doc === doc && notice === noticeFrom.text) notice = '';
    render(editor.state);
  };
}
// The file failure for the notice: the shown document's own as it is; another document's named with it.
function fileErrorText() {
  const item = fileFailures.current(activeDoc?.id ?? null);
  shownFileFailure = item?.key ?? null;
  if (!item) return '';
  if (item.docId === null || item.docId === activeDoc?.id) return item.text;
  const doc = documentList.docs.find((candidate) => candidate.id === item.docId);
  const name = doc ? projectUI?.nameOf(doc) ?? '' : '';
  return !name || item.text.includes(`"${name}"`) ? `In another tab: ${item.text}` : `In "${name}": ${item.text}`;
}
// The session state that belongs to the document on screen: selection, hover, notices and the analyses of the Browser.
function clearSessionState() {
  selectedKeys = []; selectedEdgeKeys = []; selection = []; selectedPlaneId = null; preselectKey = null; preselectEdgeKey = null; cycleMemory = null;
  clearExtraSelection(); sketchUI?.clearProfileSelection(); sketchUI?.resetHidden();
  for (const item of analysisStore.list()) analysisStore.remove(item.id);
  notice = ''; projectNote = '';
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
  propertiesBody = null;
  documentList.setActive(doc);
  activeDoc = doc;
  kernelState = doc.kernelState;
  kernelError = doc.kernelError;
  kernelDetail = doc.kernelDetail;
  flowNotice = null;
  unexpectedError = '';
  // The progress shown was the other document's: this one's operation (an Open still running) shows its own, as far as it is.
  runBegan = 0; runProgress = null; clearTimeout(runTimer); runTimer = null;
  if (doc.progress && editor.state.pending) { runBegan = doc.progressSince; runProgress = doc.progress; }
  clearSessionState();
  notice = doc.engineNotice;
  doc.engineNotice = '';
  applyView(doc.view);
  highlighted = undefined;
  selectionSignature = undefined;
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
  switching = true;
  try {
    const left = await leaveForSwitch();
    if (!left.ok) { sayBlocked(left.reason); return left; }
    if (doc.closed) return { ok: false, reason: '' };
    showDocument(doc);
    return { ok: true };
  } finally { switching = false; }
}
// A tab for a project on its way in (File > New, Open, Recover): the shown one when `reuse(it)` says so, else a new one after the
// last tab. { doc, created } or { doc: null, reason } when the open command could not be left.
async function openDocumentTab({ reuse = () => false } = {}) {
  if (switching) return { doc: null, reason: '' };
  switching = true;
  try {
    const left = await leaveForSwitch();
    if (!left.ok) { sayBlocked(left.reason); return { doc: null, reason: left.reason }; }
    if (reuse(activeDoc)) return { doc: activeDoc, created: false };
    const doc = createDocument();
    documentList.add(doc, { activate: false });
    projectUI?.attach(doc);
    showDocument(doc);
    return { doc, created: true };
  } finally { switching = false; }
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
projectUI = createProjectUI({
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
});
// Recovery copies of unsaved work in this browser (one per open document), and the offer bar (in the old document banner's place)
// for copies a crash, a reload or a closed tab left behind. Recovering goes through the same validated load as Open Project.
recoveryUI = createRecoveryUI({
  documents, projectUI, banner: $('#doc-banner'), status, storeSide: () => storeUI ?? null,
  openSketch: () => sketchUI?.openSketch ?? null,
  notify: fileNotify('recovery'),
});
// The project store (store-ui.js), when this page is served with one. Nothing waits for its detection: the recovery copies are
// looked at at once, and a tab that comes back linked to a store project waits for the answer by itself; a Save or Open pressed
// before the answer waits for it. Without a store nothing changes: files only, as before.
// A tab's share configuration may have changed (a save, a command): its engine is told (kernel-client.js shareChanged).
projectUI.host.shareChanged = (doc) => doc.kernel?.shareChanged?.();
storeUI = createStoreUI({ host: projectUI.host, client: createStoreClient(), container: $('#doc-banner').parentElement, statusBar: status });
const storePanel = createStorePanel({ store: storeUI });
storeUI.attachPanel(storePanel);
// Linked parts (parts-ui.js): store projects inserted into others, kept up to date, and components saved out as parts.
partsUI = createPartsUI({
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
});
storePanel.attachParts(partsUI.panelParts);
projectUI.useStore(storeUI);
void storeUI.detect().catch(() => {});
void recoveryUI.start();
// Speed Up Pattern (pattern-speedup-ui.js): the timeline step menu, Modify ▸ Speed Up Patterns and the slow-pattern hint.
patternSpeedupUI = createPatternSpeedupUI({ target: () => ({ key: activeDoc, editor: activeDoc.editor, kernel: activeDoc.kernel }), container, menuItem: $('#modify-menu-pattern-speedup'), changed: () => render(editor.state), closeMenus: () => closeMenu() });
// Edit Feature on a timeline tile opens the same editor the matching tool uses.
timelineUI = createTimelineUI({ editor, onEdit: (index) => editExisting(index), stepActions: { speedup: patternSpeedupUI.menuAction } });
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

// Browser > Analysis: retained analyses from the store, each with an eye and a delete. With none the folder has no caret.
function renderAnalysis() {
  const folder = analysisFolderModel(analysisStore.list());
  const signature = JSON.stringify([analysisStore.revision, folder]);
  if (signature === analysisSignature) return;
  analysisSignature = signature;
  analysisFolder.querySelector('.tree-twist').disabled = folder.empty;
  document.querySelectorAll('.analysis-row').forEach((row) => row.remove());
  let after = analysisFolder;
  for (const item of folder.rows) {
    const row = document.createElement('li');
    row.className = 'tree-row depth-2 analysis-row';
    row.dataset.analysis = item.id;
    row.dataset.status = item.status;
    row.addEventListener('contextmenu',event=>showAnalysisContext(event,item));
    const eye = document.createElement('button');
    eye.className = 'eye-button';
    eye.type = 'button';
    eye.setAttribute('aria-pressed', String(item.visible));
    eye.setAttribute('aria-label', `${item.name} visibility`);
    eye.innerHTML = '<svg class="icon" aria-hidden="true"><use href="#i-eye" /></svg>';
    eye.addEventListener('click', () => analysisStore.toggle(item.id));
    const name = document.createElement('button');
    name.type='button';
    name.className = 'analysis-name';
    name.textContent = item.name;
    name.title = `${item.name}: ${item.statusText} · Edit`;
    name.setAttribute('aria-label','Edit '+item.name);
    name.addEventListener('click',()=>{if(canStartCommand())solidAnalysisUI?.edit(item.id);});
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'eye-button';
    remove.setAttribute('aria-label', `Delete ${item.name}`);
    remove.textContent = '×';
    remove.addEventListener('click', () => analysisStore.remove(item.id));
    row.append(eye, name, remove);
    after.after(row);
    after = row;
  }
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
function toggleMeshGroups() { closeMenu(); meshGroupsOn = !meshGroupsOn; render(editor.state); }
function startFindSimilar() {
  const invoker = inspectMenu.contains(document.activeElement) ? inspectMenuButton : document.activeElement;
  closeMenu();
  libraryUI?.startSimilar(invoker);
}
const ANALYSIS_STARTERS = { findSimilar: startFindSimilar, componentColors: toggleComponentColors, meshFaceGroups: toggleMeshGroups, measure: startMeasure,section:()=>startSolidAnalysis('section'),interference:()=>startSolidAnalysis('interference'),centerOfMass:()=>startSolidAnalysis('centerOfMass') };
const startAnalysis = (id) => (ANALYSIS_STARTERS[id]??(()=>startSolidAnalysis(id)))();
function startPrimitive(type) {
  closeMenu();
  const state = editor.state;
  if (sketchUI?.active || kernelState !== 'ready' || state.pending || state.draft || current().state.phase !== 'idle' || moveSession || faceSession || extrudeSession || roundSession || combineSession || splitUI?.active || planeSession || inspectUI?.active || solidAnalysisUI?.active || assetUI?.active || libraryUI?.active) return;
  sketchUI?.clearProfileSelection();
  activeType = type;
  pendingOperation = 'new';
  // Select-then-command: one selected flat face becomes the support straight away.
  const [face, ...others] = resolveSelection(selectedKeys, state.mesh?.faces ?? []);
  selectedKeys = [];
  selectedEdgeKeys = [];
  preselectKey = null;
  preselectEdgeKey = null;
  selection = [];
  current().start();
  sizingTexts = {};
  if (face?.plane && !others.length) current().choosePlane(supportFromPick({ kind: 'face', face }));
  highlighted = undefined;
  render(state);
}
function enterEdit() {
  // The height last committed for this primitive (remembered.js), else the built-in 25 mm.
  const height = rememberedText(`${activeType}.height`, '', { test: positive });
  const feature = current().toFeature(height ? fieldNumber(height) : DEFAULT_HEIGHT);
  if (!feature) return;
  const { features } = editor.state;
  // New features join or cut only when a model exists at the marker; ids come from the complete list.
  feature.operation = geometryFeatures(editor.state).length ? pendingOperation : 'new';
  base = baseOf({ ...feature, id: nextFeatureId(features) });
  loadTexts(feature);
  if (height && fieldExpression(height) && Object.hasOwn(texts, 'height') && Math.abs(fieldNumber(height) - feature.height) < 1e-9) texts.height = height.trim();
  for (const [key, text] of Object.entries(sizingTexts)) if (fieldExpression(text) && Math.abs(fieldNumber(text) - feature[key]) < 1e-9) texts[key] = text.trim();
  sizingTexts = {};
  supportPlane = current().state.plane;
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
function focusSizing() {
  const key = PRIMITIVES[activeType].sketch.typed[0];
  const slot = fieldsOf(activeType).find((field) => field.key === key)?.slot;
  if (slot) focusSoon(labelInputs[slot], { still: () => current().state.phase === 'size' && !current().state.typed });
}
function editExisting(index) {
  const state = editor.state;
  if (sketchUI?.active || kernelState !== 'ready' || state.pending || state.draft || current().state.phase !== 'idle' || !state.features[index] || moveSession || faceSession || extrudeSession || roundSession || combineSession || splitUI?.active || modifyUI?.active || planeSession || inspectUI?.active || solidAnalysisUI?.active || assetUI?.active || libraryUI?.active || alignUI?.active || assembleUI?.active || appearanceUI?.active || materialUI?.active) return;
  const feature = state.features[index];
  if (isAssetFeature(feature)) { assetUI?.editFeature(index, document.activeElement); render(editor.state); return; }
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
  activeType = feature.type;
  selectedKeys = [];
  selectedEdgeKeys = [];
  preselectKey = null;
  selection = [];
  base = baseOf(feature);
  loadTexts(feature);
  let resolvedFeature = null;
  try { resolvedFeature = resolveFeatures([...featuresBefore(state, index), feature]).at(-1); } catch { /* the support is gone: repair below */ }
  if (!resolvedFeature) {
    // The face or plane it sat on is no longer in the model: reopen it on the XY plane so it can be repaired.
    const placement = { origin: 'XY' };
    base = baseOf({ ...feature, placement });
    resolvedFeature = resolveFeatures([{ ...feature, placement }]).at(-1);
  }
  supportPlane = supportOf(resolvedFeature);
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
function focusAfterEnd(before = null) {
  const now = document.activeElement;
  const handedBack = before && now !== before && now instanceof HTMLElement && now !== document.body && now !== container && now.isConnected && !now.closest('[hidden]');
  if (!handedBack) container.focus({ preventScroll: true });
}
// A command (or a sketch) is still open: an OK that was refused keeps it, and its focus with it.
const commandOpen = () => Boolean(editor.state.draft || moveSession || combineSession || planeSession || alignUI?.active || current().state.phase !== 'idle' || sketchUI?.active || patternUI?.active || insertUI?.active || threadUI?.active || assetUI?.active || assembleUI?.active);
// The step an open re-edit session edits, when the timeline may end that session as Esc (cancelAll) or OK (confirm) would: an
// existing step opened for editing. Not a new feature (its tool keeps the timeline locked), not a sketch (Finish Sketch and Cancel
// Sketch end it), and not while a read-only tool (Measure, an analysis, the Library, Appearance, Material) is open on top. Else null.
function timelineReEdit(state) {
  if (!state.draft || !Number.isInteger(state.draftIndex) || sketchUI?.active || inspectUI?.active || solidAnalysisUI?.active || libraryUI?.active || appearanceUI?.active || materialUI?.active) return null;
  return state.draftIndex;
}
// The timeline ends the open re-edit before acting on another step (timeline-ui.js): 'cancel' as Esc does, 'apply' as OK does
// (an Apply that is refused keeps the session open). The timeline puts the keyboard focus back on the step it acts on.
async function endEditFromTimeline(how) {
  if (how === 'apply') await confirm(); else cancelAll();
  render(editor.state);
  return !commandOpen();
}
async function confirmAndRefocus() {
  const before = document.activeElement;
  await confirm();
  if (!commandOpen()) focusAfterEnd(before);
}
function cancelAll() {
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
  pressPullArmed = false;
  formUI?.cancel();
  createUI?.cancel();
  alignUI?.cancel();
  assembleUI?.cancel();
  assembleUI?.dragCancel();
  const hadDraft = Boolean(editor.state.draft);
  current().cancel();
  moveSession = null;
  faceSession = null;
  extrudeSession = null;
  if (extrudeEmpty) { extrudeEmpty = null; notice = ''; preselectKey = null; }
  // A Fillet that ends without OK leaves its edges selected with the Fillet put away (Auto Fillet does not start it again).
  if (roundSession) autoFilletDismissed = selectionKey(selectedEdgeKeys);
  roundSession = null;
  shellSession = null;
  planeSession = null;
  planeToolState.cancel();
  lastLivePlane = null;
  selectedPlaneId = null;
  combineSession = null;
  patternUI?.cancel();
  if (hadDraft) editor.cancel();
  highlighted = undefined;
  render(editor.state);
  focusAfterEnd(before);
}
async function confirm() {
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
    if (combineSession && await editor.apply(candidateCombine())) { combineSession = null; render(editor.state); }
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
    if (await editor.apply(candidateShell())) { shellSession = null; render(editor.state); }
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
    if (await editor.apply(feature, moveCopyMetadata(feature))) { moveSession = null; render(editor.state); }
    else if (moveSession) { moveSession.notice = editor.state.error; render(editor.state); }
    return;
  }
  if (isConstruction(state.draft) && !state.pending && kernelState === 'ready') {
    planeGizmo?.cancelDrag();
    const feature = candidatePlane();
    if (planeSession && feature && await editor.apply(feature)) { planeSession = null; planeToolState.cancel(); lastLivePlane = null; render(editor.state); }
    return;
  }
  if (state.draft?.type === 'round' && !state.pending && kernelState === 'ready') {
    // Committing evaluates the sizes exactly; the drag that ends here asks for no preview of them.
    if (roundSession) roundSession.confirming = true;
    roundGizmo?.cancelDrag();
    roundPacer.cancel();
    const committing = roundSession;
    if (roundSession && await editor.apply(candidateRound())) { roundSession = null; selectedEdgeKeys = []; render(editor.state); }
    else if (committing) { committing.confirming = false; render(editor.state); }
    return;
  }
  if (state.draft?.type === 'face' && !state.pending && kernelState === 'ready') {
    // Committing evaluates the face edit exactly; the drag that ends here asks for no preview of it.
    if (faceSession) faceSession.confirming = true;
    faceGizmo?.cancelDrag();
    faceCommand.pacer.cancel();
    const committing = faceSession;
    if (faceSession && await editor.apply(candidateFace())) { faceSession = null; render(editor.state); }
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
      if (extrudeSession && await settleInferredObjects(extrudeSession)) { const feature = candidateExtrude(); if (await editor.apply(feature, newComponentMetadata(feature))) { extrudeSession = null; render(editor.state); } }
    }, { open: () => Boolean(committing) && extrudeSession === committing, settled: () => render(editor.state) });
    return;
  }
  if (!state.draft || state.pending || kernelState !== 'ready') return;
  // Committing evaluates the primitive exactly; the drag that ends here asks for no preview of it.
  primitiveConfirming = true;
  try {
    endDrag();
    gizmo?.cancelDrag();
    primitiveCommand.pacer.cancel();
    if (await editor.apply(candidate())) { current().cancel(); highlighted = undefined; render(editor.state); }
  } finally { primitiveConfirming = false; }
}
function clearPlacement() {
  if (current().state.phase === 'idle') return;
  endDrag();
  gizmo?.cancelDrag();
  if (editor.state.draft) editor.cancel();
  current().clearPlane();
  highlighted = undefined;
  render(editor.state);
}
function choosePlane(support) {
  if (sketchUI?.choose(support)) { render(editor.state); return; }
  if (current().choosePlane(support)) render(editor.state);
}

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
function combinePick(id) {
  if (combineBusy() || !id || !inputBodies(editor.state).some((body) => body.id === id)) return;
  Object.assign(combineSession, pickBody(combineSession, id));
  afterCombineChange();
}
function canStartCombine() {
  return canStartCommand({ skip: ['pattern'], bodies: 2 });
}
function beginCombine(index, initial, inputMesh) {
  combineSession = { field: initial.field, target: initial.target, tools: [...initial.tools], operation: initial.operation, keep: initial.keep, notice: '', inputMesh };
  selectedKeys = [];
  selectedEdgeKeys = [];
  preselectKey = null;
  preselectEdgeKey = null;
  selection = [];
  notice = '';
  const session = combineSession;
  if (!editor.begin(index === null ? { type: 'combine', target: initial.target, tools: [...initial.tools], operation: initial.operation, keep: initial.keep } : null, index)) combineSession = null;
  highlighted = undefined;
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
function editCombine(index) {
  const state = editor.state;
  const feature = state.features[index];
  if (sketchUI?.active || !isCombine(feature) || kernelState !== 'ready' || state.pending || state.draft || current().state.phase !== 'idle' ||
      moveSession || faceSession || extrudeSession || roundSession || combineSession || splitUI?.active || planeSession || inspectUI?.active || solidAnalysisUI?.active || assetUI?.active || libraryUI?.active) return;
  beginCombine(index, { ...feature, field: 'tools' }, null);
}
function renderCombine(state, { unavailable, combining }) {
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
  selectedKeys=[];selectedEdgeKeys=[];selection=[];
  if (threadUI.start(faces)) render(editor.state);
}
$('#tool-thread').addEventListener('click',startThread);
$('#create-menu-thread').addEventListener('click',startThread);
if (patternButton) patternButton.addEventListener('click', () => startPattern('rectangular'));
if (patternMenuItems.rect) patternMenuItems.rect.addEventListener('click', () => startPattern('rectangular'));
if (patternMenuItems.circ) patternMenuItems.circ.addEventListener('click', () => startPattern('circular'));
if (patternMenuItems.path) patternMenuItems.path.addEventListener('click', () => startPattern('path'));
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

// ---- Move/Copy ------------------------------------------------------------------
// Select bodies (click, Ctrl/Shift-click, or Browser rows), then the gizmo drives one rigid
// Move of all of them as a provisional feature. `index` null appends a new Move; a Move can
// be re-edited from the timeline; later steps that touch the same bodies are rebuilt on OK.
function beginMoveEdit(index = null) {
  const state = editor.state;
  const initial = index === null
    ? { type: 'move', bodies: moveSession.objectType === 'sketches' ? [] : [...selection], ...identityMove(moveObjectsCentre(state)),
      ...(moveSession.objectType === 'components' ? { components: [...moveSession.components] } : moveSession.objectType === 'sketches' ? { sketches: [...moveSession.sketches] } : {}) }
    : state.features[index];
  moveBase = { bodies: [...initial.bodies], pivot: [...initial.pivot] };
  if (index !== null) moveSession = moveSessionFromFeature(initial, moveSession);
  moveSession.phase = 'edit';
  moveSession.pivotCustom = index !== null;
  moveSession.locked = index !== null && state.featureStates?.[index]?.status !== 'error';
  moveSession.texts = moveTexts(initial);
  if (!editor.begin(index === null ? initial : null, index)) moveSession = null;
  else if (index === null && moveSession.type !== 'free') void editor.preview(candidateMove());
}
// The centre of what the session moves: the bodies' bounds, or the sketches' points.
function moveObjectsCentre(state) {
  if (moveSession?.objectType !== 'sketches') return selectionCentre(state.mesh, selection);
  const resolved = resolvedDocument(geometryFeatures(state));
  const points = resolved.filter((item) => item.type === 'sketch' && moveSession.sketches.includes(item.id)).flatMap((item) => item.points.map((point) => planePoint(item.plane, point.u, point.v)));
  if (!points.length) return [0, 0, 0];
  const min = [0, 1, 2].map((axis) => Math.min(...points.map((point) => point[axis])));
  const max = [0, 1, 2].map((axis) => Math.max(...points.map((point) => point[axis])));
  return min.map((value, axis) => Math.round((value + max[axis]) / 2 * 1e6) / 1e6);
}
// Re-editing a Move, face edit or Extrude needs no body at the marker: a broken one is repaired this way.
// Every other running command (including Inspect, assets and the library) blocks it through the one shared list.
function canOpenEdit() {
  return canStartCommand({ skip: ['pattern'] });
}
function canStartMove() {
  return canStartCommand({ skip: ['pattern'], bodies: 1 });
}
// ---- Face edit: Move with flat faces selected -----------------------------------------
// One flat face is pushed or pulled along its own normal and tilted about its own axes; the gizmo sits at the face centre, in
// the face's own frame. Several flat faces that face the same way (coplanar, or parallel at other heights, on one body or on
// several) are pushed or pulled together along that normal, with no tilt (face-edit.js `extraFaces`); the gizmo sits at their
// combined centre. Faces that face different ways, or curved faces, move rigidly with Move Face instead (`face` is then absent).
function selectedFaceForEdit(state) {
  return faceEditPick(resolveSelection(selectedKeys, state.mesh?.faces ?? []), state.mesh);
}
// `faces`: face records of `mesh`. { faces: count, face?: the face edit to start, problem? }.
function faceEditPick(faces, mesh) {
  if (!faces.length) return { faces: 0 };
  if (faces.some((face) => !face.plane)) return { faces: faces.length, problem: faces.length > 1 ? '' : 'Only flat faces can be moved or tilted.' };
  const entries = [];
  for (const face of faces) {
    // A face edit's faces keep their persistent names (face-names.js), so the edit follows its face when an earlier step moves it.
    const entry = flatFaceEntry(face, mesh, true);
    if (!entries.some((other) => sameExtrudeFace(other, entry))) entries.push(entry);
  }
  const [first, ...rest] = entries;
  if (!rest.length) return { faces: 1, face: { type: 'face', ...first, distance: 0, tilt: [0, 0] } };
  if (entries.some((entry) => !entry.faceRef || !sameNormal(entry.plane, first.plane))) return { faces: entries.length };
  return { faces: entries.length, face: { type: 'face', ...first, pivot: facesCentre(entries, mesh), distance: 0, tilt: [0, 0], extraFaces: rest.map(({ body, plane, faceRef }) => ({ body, plane, faceRef })) } };
}
// The centre of the bounds of every exact face `entries` name (all their tessellation pieces), rounded like a face pivot.
function facesCentre(entries, mesh) {
  const pieces = (mesh?.faces ?? []).filter((face) => entries.some((entry) => face.body === entry.body && face.index === entry.faceRef?.index));
  if (!pieces.length) return [...entries[0].pivot];
  const { min, max } = bodyBoundsOf(pieces);
  return min.map((value, axis) => Math.round((value + max[axis]) / 2 * 1e4) / 1e4);
}
// Inside a face edit, Ctrl/Shift-click adds or removes a face of any body (picked on the model before the step). Faces that still
// face one way go on being pushed together (the typed distance stays); a curved face, or one facing another way, turns a new step
// into Move Face with all the faces, which moves them rigidly.
function facePickFace(event) {
  const session = faceSession, state = editor.state;
  if (!session?.inputMesh || !state.draft || state.pending || session.drag) return;
  const face = viewport.pickInputFace(event.clientX, event.clientY);
  if (!face) return;
  const mesh = session.inputMesh;
  const current = faceEditFaces(session).map((entry) => (entry.faceRef ? mesh.faces.find((item) => item.body === entry.body && item.index === entry.faceRef.index) : editedFaces(mesh, entry)[0])).filter(Boolean);
  const at = current.findIndex((item) => item.body === face.body && item.index === face.index);
  const next = at >= 0 ? current.filter((_, index) => index !== at) : [...current, face];
  if (!next.length) { session.notice = 'Select at least one face to move.'; render(state); return; }
  const picked = faceEditPick(next, mesh);
  if (picked.face) {
    const { body, plane, pivot, faceRef, extraFaces = [] } = picked.face;
    Object.assign(session, { body, plane, pivot: [...pivot], faceRef: faceRef ? structuredClone(faceRef) : undefined, extraFaces, notice: '' });
    if (extraFaces.length) { session.texts.tilt0 = '0'; session.texts.tilt1 = '0'; }
    faceGizmoCentre = null;
    faceCommand.pacer.cancel();
    void editor.preview(candidateFace());
    render(state);
    return;
  }
  if (state.draftIndex !== null) { session.notice = 'Only flat faces that face the same way push and pull together. To move these faces rigidly, use a new Move.'; render(state); return; }
  faceGizmo?.cancelDrag();
  editor.cancel();
  if (faceSession === session) { faceSession = null; faceCommand.end(); }
  selectedKeys = [...new Set(next.map(faceKey))];
  if (!startModify('move-face')) render(editor.state);
}
// A flat face record of `mesh` as a face Extrude / face edit names it: { body, plane, pivot, faceRef? }, the pivot at the
// face's centre in its plane. `named`: the face reference keeps the face's persistent name (a face Extrude's; face-names.js).
function flatFaceEntry(face, mesh, named = false) {
  // Tessellation pieces of this exact selected face share a key; separate coplanar faces do not.
  const key = faceKey(face);
  const pieces = (mesh?.faces ?? []).filter((other) => faceKey(other) === key);
  const bounds = bodyBoundsOf(pieces.length ? pieces : [face]);
  const { normal, origin } = frameOf(face.plane);
  const centre = bounds.min.map((value, axis) => (value + bounds.max[axis]) / 2);
  const lift = normal.reduce((sum, component, axis) => sum + component * (centre[axis] - origin[axis]), 0);
  const pivot = centre.map((value, axis) => Math.round((value - normal[axis] * lift) * 1e4) / 1e4);
  const plane = face.plane.axis ? canonicalPlane({ ...face.plane, offset: Math.round(face.plane.offset * 1e4) / 1e4 }) : face.plane;
  return { body: face.body, plane, pivot, ...(Number.isInteger(face.index) && face.center ? {faceRef:exactFaceReference({ ...face, bounds }, { named })} : {}) };
}
// Extrude takes every selected face, all flat: the first is where the gizmo sits, the rest are its extra faces.
function selectedFacesForExtrude(state) {
  const faces = resolveSelection(selectedKeys, state.mesh?.faces ?? []);
  if (!faces.length) return { faces: 0 };
  if (faces.some((face) => !face.plane)) return { faces: faces.length, problem: faces.length > 1 ? 'Only flat faces can be extruded: deselect the curved ones.' : 'Only flat faces can be extruded.' };
  const entries = [];
  for (const face of faces) {
    const entry = flatFaceEntry(face, state.mesh, true);
    if (!entries.some((other) => sameExtrudeFace(other, entry))) entries.push(entry);
  }
  const [first, ...rest] = entries;
  return { faces: entries.length, face: first, extraFaces: rest };
}
function bodyBoundsOf(faces) {
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (const face of faces) for (let axis = 0; axis < 3; axis++) {
    min[axis] = Math.min(min[axis], face.bounds.min[axis]);
    max[axis] = Math.max(max[axis], face.bounds.max[axis]);
  }
  return { min, max };
}
function beginFaceEdit(index, initial) {
  faceSession = { faceRef: initial.faceRef ? structuredClone(initial.faceRef) : undefined, body: initial.body, plane: initial.plane, pivot: [...initial.pivot], extraFaces: structuredClone(initial.extraFaces ?? []), texts: faceTexts(initial), drag: null, inputMesh: null, notice: '' };
  selectedKeys = [];
  preselectKey = null;
  selection = [];
  notice = '';
  if (!editor.begin(index === null ? initial : null, index)) faceSession = null;
  highlighted = undefined;
  render(editor.state);
  // The model before the edit, which the instant preview pushes the face on (face-proxy.js).
  const session = faceSession;
  if (session) void editor.inputMesh().then((mesh) => { if (faceSession === session && mesh) { session.inputMesh = mesh; render(editor.state); } });
}
function editFaceEdit(index) {
  const feature = editor.state.features[index];
  if (!canOpenEdit() || !isFaceEdit(feature)) return;
  beginFaceEdit(index, feature);
}
// ---- Extrude: push one selected flat face out or into its body ----------------------
// Select a flat face, then Extrude (button, Create menu or E). Join pushes the face out and fuses
// the prism, Cut pushes it into the body and removes it, New Body keeps it. One Undo step.
// A new face Extrude opens with the Distance last committed (remembered.js), else 10 mm. The taper always starts at none: a
// taper carried over unnoticed would change the part. A remembered distance counts by its size: the sign is the operation's (Join pushes out, Cut in), so a negative one is not carried over.
function rememberedExtrude(initial) {
  const distance = rememberedText('extrude.distance', '', { test: nonZero });
  const next = { ...initial };
  const expressions = { ...(initial.expressions ?? {}) };
  if (distance) {
    const value = Math.abs(fieldNumber(distance));
    next.distance = Math.sign(initial.distance || 1) * value;
    if (fieldExpression(distance) && fieldNumber(distance) > 0 && next.distance > 0) expressions.distance = distance; else delete expressions.distance;
  }
  if (Object.keys(expressions).length) next.expressions = expressions; else delete next.expressions;
  return next;
}
// `carried`: the state of a sketch-profile Extrude a face was just added to ({ targets, autoTargets, handle, inputMesh }).
function beginExtrude(index, initial, carried = null) {
  if (index === null && !carried) initial = rememberedExtrude(initial);
  // Objects (extrude-targets.js): a new face Extrude acts on the faces' own bodies (`autoTargets`: it follows the faces until the
  // user picks a body); a re-edited step keeps its list, or has none (every body) when it was made before the list existed.
  const targets = carried ? carried.targets : index === null ? extrudeBodies(initial) : initial.targets ? [...initial.targets] : null;
  extrudeObjectsPicking = false;
  // `sketch` / `profiles`: the sketch profiles picked beside the faces (a mixed Extrude); `handle`: where the arrow stands when not
  // on the first face (extrudeAnchor).
  extrudeSession = { faceRef: initial.faceRef ? structuredClone(initial.faceRef) : undefined, body: initial.body, plane: initial.plane, pivot: [...initial.pivot], extraFaces: structuredClone(initial.extraFaces ?? []), sketch: initial.sketch ?? null, profiles: [...(initial.profiles ?? [])], handle: carried?.handle ?? null, hover: null, notice: '', operation: initial.operation, targets, autoTargets: carried ? carried.autoTargets : index === null, texts: { distance: fieldText(initial, 'distance', formatMm) }, drag: null, inputMesh: carried?.inputMesh ?? null, shown: null, arrow: null, arrow2: null };
  extrudeOptions.load(initial);
  selectedKeys = [];
  preselectKey = null;
  selection = [];
  notice = '';
  faceGizmoCentre = null;
  // A hand-over keeps the session through the publish of editor.begin (render), whose draft is the stored step as it was (a
  // sketch-profile Extrude when one gained a face), and replaces that draft with the mixed candidate at once.
  if (carried) extrudeSession.handover = true;
  if (!editor.begin(index === null ? initial : null, index)) extrudeSession = null;
  else if (carried && extrudeSession) {
    previewFaceExtrude();
    extrudeSession.handover = false;
    // (editor.preview takes the candidate as the draft before anything can refuse it; should it not, no draft is left orphaned.)
    if (editor.state.draft?.type !== 'extrude') { extrudeSession = null; extrudeCommand.end(); editor.cancel(); }
  }
  highlighted = undefined;
  render(editor.state);
  if (!extrudeSession) return;
  // To Object / From Object are picked on the model before this extrude.
  const session = extrudeSession;
  void editor.inputMesh().then((mesh) => {
    if (extrudeSession !== session) return;
    session.inputMesh = mesh; session.inputRevision = ++extrudeInputSerial;
    if (session.notice === EXTRUDE_INPUT_LOADING) session.notice = '';
    render(editor.state);
    rehoverExtrude();
  });
  if (!carried) previewFaceExtrude();
  // The Distance is ready to type: in the field at the arrow when it opened there (openGizmoField focuses it just after this),
  // otherwise (a step that later steps move: no gizmo) in the panel.
  if (!gizmoField?.shown) { extrudeDistance.focus(); extrudeDistance.select(); }
}
function startExtrude() {
  closeMenu();
  if (inspectUI?.active || solidAnalysisUI?.active || assetUI?.active || libraryUI?.active || extrudeEmpty) return;
  if (sketchUI?.startExtrude(selectedKeys.length > 0)) return;
  if (!canStartCommand({ skip: ['pattern'] })) return;
  const state = editor.state;
  const picked = selectedFacesForExtrude(state);
  // Nothing suitable selected: the command opens empty and waits for a closed profile or a flat face (Fusion's way); a selection
  // it cannot use (a curved face) says why in the panel.
  if (!picked.face) { beginEmptyExtrude(picked.problem ?? ''); return; }
  beginExtrude(null, { type: 'extrude', ...picked.face, ...(picked.extraFaces.length ? { extraFaces: picked.extraFaces } : {}), distance: DEFAULT_EXTRUDE, operation: 'join' });
}
// ---- Extrude with nothing picked yet ------------------------------------------------------------------------------------
// The panel shows its Profile chip waiting for the pick (OK unavailable, the other rows hidden). Hovering pre-selects the flat face
// a click would take (renderHover) and closed profiles of shown sketches highlight under the pointer (sketch-ui.js); a click on a
// profile continues as the sketch-profile Extrude, a click on a flat face as the face Extrude. Esc, Cancel or starting another
// command close it with nothing to undo: it has no draft.
function beginEmptyExtrude(problem = '') {
  selectedKeys = [];
  preselectKey = null;
  selection = [];
  selectedEdgeKeys = [];
  preselectEdgeKey = null;
  selectedPlaneId = null;
  clearExtraSelection();
  sketchUI?.clearProfileSelection();
  extrudeOptions.load({ distance: DEFAULT_EXTRUDE });
  extrudeEmpty = { notice: problem || sketchUI?.extrudeHint() || '' };
  notice = '';
  highlighted = undefined;
  render(editor.state);
  container.focus({ preventScroll: true });
}
// The status line while it waits (shown as the notice, which the status line falls back to with no draft).
// What it expects next; why a selection cannot be used is the panel's to say (messages.js), not repeated here.
const extrudeEmptyStatus = () => `Extrude · ${EXTRUDE_EMPTY_PROMPT.toLowerCase().replace(/ to extrude$/, '')} · Esc: Cancel`;
function endEmptyExtrude() {
  extrudeEmpty = null;
  notice = '';
  preselectKey = null;
}
function extrudeEmptyFace(event) {
  if (!extrudeEmpty || editor.state.pending || kernelState !== 'ready') return;
  const face = viewport.pickFace(event.clientX, event.clientY);
  if (!face) return;
  if (!face.plane) { extrudeEmpty.notice = 'Only flat faces can be extruded.'; render(editor.state); return; }
  endEmptyExtrude();
  selectedKeys = [faceKey(face)];
  const picked = selectedFacesForExtrude(editor.state);
  if (!picked.face) { selectedKeys = []; beginEmptyExtrude(picked.problem ?? ''); return; }
  beginExtrude(null, { type: 'extrude', ...picked.face, distance: DEFAULT_EXTRUDE, operation: 'join' });
}
function extrudeEmptyProfile(sketch, key) {
  if (!extrudeEmpty || !sketchUI || editor.state.pending) return;
  endEmptyExtrude();
  const started = sketchUI.extrudeProfiles(sketch, [key]);
  if (!started.ok) beginEmptyExtrude(started.error);
}
// × beside the Profile chip: the pick is cleared and the Extrude waits for a new one (a new step only; an edit keeps its pick).
function clearExtrudePick() {
  const state = editor.state;
  if (state.pending || state.draftIndex !== null) return;
  if (sketchUI?.extrudeOptions) sketchUI.cancel();
  else if (extrudeSession) {
    faceGizmo?.cancelDrag();
    extrudeGizmo2?.release();
    extrudeOptions.stopPicking();
    extrudeSession = null;
    extrudeCommand.end();
    if (state.draft) editor.cancel();
  } else return;
  beginEmptyExtrude();
}
function editExtrude(index) {
  if (!canOpenEdit() || !isExtrude(editor.state.features[index])) return;
  beginExtrude(index, editor.state.features[index]);
}
function startMove() {
  if (!canStartMove()) return;
  const state = editor.state;
  if (!selection.length && selectedKeys.length) {
    const picked = selectedFaceForEdit(state);
    if (picked.face) { beginFaceEdit(null, picked.face); return; }
    // Curved faces, or flat faces facing different ways: Move Face moves them rigidly (the neighbours follow), on any bodies.
    if (picked.faces && startModify('move-face')) return;
    refuse(picked.problem ?? '');
    return;
  }
  // Selected components or sketches (Browser rows, Select filters) start the command with that Move Object.
  const components = selectedComponentIds.filter((id) => id !== 'root');
  const sketches = [...new Set(selectedSketchKeys.map((key) => key.split('|')[0]))];
  // Face selection and the Move command's body selection are separate; the command starts clean of faces.
  selectedKeys = [];
  selectedEdgeKeys = [];
  preselectKey = null;
  if (components.length) {
    moveSession = { ...newMoveSession('free', 'components'), components };
  } else if (sketches.length && !selection.length) {
    moveSession = { ...newMoveSession('free', 'sketches'), sketches };
    selection = [];
  } else moveSession = newMoveSession();
  clearExtraSelection();
  if (hasObjects(moveSession, selection)) beginMoveEdit();
  render(editor.state);
}
// Inside Move: a click arms nothing more than the active field wants.
function moveCanvasClick(event) {
  const state = editor.state;
  const mesh = displayedMesh ?? state.mesh;
  if (moveSession.phase === 'edit' && moveSession.field) {
    if (state.pending) return;
    const want = moveSession.field === 'axis' ? 'line' : 'point';
    const found = pickReference(viewport, mesh, event, want, { sketches: pickableSketches(state), named: true });
    if (!found) { moveSession.notice = want === 'line' ? 'Pick a straight or circular edge, or an origin axis.' : 'Pick a vertex, an edge midpoint, a circle centre, a sketch point or the origin.'; render(state); return; }
    const ref = found.ref;
    const moving = new Set(moveBase.bodies);
    if (moveSession.field === 'from' && ref.body && !moving.has(ref.body) && moveSession.objectType !== 'sketches') moveSession.notice = 'Note: this point is not on a body that moves.';
    else moveSession.notice = '';
    moveSession[moveSession.field] = ref;
    moveSession.field = moveSession.field === 'from' && moveSession.type === 'point' && !moveSession.to ? 'to' : null;
    moveSession.hover = null;
    void editor.preview(candidateMove());
    render(state);
    return;
  }
  if (moveSession.phase === 'edit' && moveSession.pivotMode) {
    if (state.pending || !usesFreeTransform(moveSession)) return;
    const entity = pickPivotEntity(viewport, mesh, event, { sketches: pickableSketches(state) });
    if (!entity) return;
    const start = candidateMove();
    if (!isMoveValid(start)) return;
    const snap = pivotSnap(entity);
    const next = dragPivot(start, snap.point.map((value, axis) => value - gizmoCenter(start)[axis]));
    moveBase.pivot = [...next.pivot];
    moveSession.texts = moveTexts(next);
    moveSession.pivotCustom = true;
    if (snap.axes) moveSession.pivotAxes = snap.axes;
    void editor.preview(candidateMove());
    render(state);
    return;
  }
  if (moveSession.objectType === 'faces') {
    const face = viewport.pickFace(event.clientX, event.clientY);
    if (!face) return;
    // Flat faces facing one way push and pull (a Ctrl/Shift click adds to the faces already selected); a curved face, or faces
    // facing different ways, go to Move Face, which moves faces rigidly.
    moveSession = null;
    selectedKeys = [...new Set([...(event.ctrlKey || event.metaKey || event.shiftKey ? selectedKeys : []), faceKey(face)])];
    const picked = selectedFaceForEdit(state);
    if (picked.face) beginFaceEdit(null, picked.face);
    else if (!startModify('move-face')) render(editor.state);
    return;
  }
  if (moveSession.objectType === 'components') {
    const body = viewport.pickBody(event.clientX, event.clientY);
    if (!body) return;
    const owner = componentOfBody(assemblyOf(state.metadata), body);
    if (!owner || owner.id === 'root') { moveSession.notice = 'This body belongs to no component: choose Bodies as the Move Object.'; render(state); return; }
    toggleMoveComponent(owner.id);
    return;
  }
  if (moveSession.objectType === 'sketches') {
    const curve = viewport.pickInspectEdge(moveSketchCurves(state), event.clientX, event.clientY, 8);
    if (curve) toggleMoveSketch(curve.sketch);
    return;
  }
  clickBody(viewport.pickBody(event.clientX, event.clientY), event);
}
// Extrude's New Component: the bodies a new Extrude makes go into a new component of their own, in the same Undo step. Re-editing an
// existing step keeps the component tree as it is.
function newComponentMetadata(feature) {
  const state = editor.state;
  if (feature?.operation !== 'new-component' || state.draftIndex !== null) return {};
  const before = new Set(state.mesh?.bodies.map(({ id }) => id) ?? []);
  const after = state.previewMesh?.bodies.map(({ id }) => id) ?? [];
  const made = after.filter((id) => !before.has(id));
  return made.length ? { metadata: createWithBodies(state.metadata, { parent: 'root', bodies: made }, after).metadata } : {};
}
// Create Copy of components: the copies go into a new component per copied component, in the same Undo step as the copy.
function moveCopyMetadata(feature) {
  if (!feature.copy || !feature.components?.length || editor.state.draftIndex !== null) return {};
  let metadata = editor.state.metadata;
  const assembly = assemblyOf(metadata);
  const bodyIds = editor.state.mesh?.bodies.map(({ id }) => id) ?? [];
  const rows = componentRows(assembly, bodyIds);
  const copies = feature.bodies.map((body) => copyBodyId(feature, body));
  for (const id of feature.components) {
    const row = rows.find((item) => item.id === id);
    if (!row) continue;
    const component = assembly.components.find((item) => item.id === id);
    metadata = createWithBodies(metadata, { name: `${row.name} (Copy)`.slice(0, 128), parent: component?.parent ?? 'root', bodies: row.bodies.map((body) => copyBodyId(feature, body)) }, [...bodyIds, ...copies]).metadata;
  }
  return { metadata };
}
function editMove(index) {
  const state = editor.state;
  if (!canOpenEdit() || !isMove(state.features[index])) return;
  selection = [...state.features[index].bodies];
  selectedKeys = [];
  preselectKey = null;
  moveSession = newMoveSession();
  beginMoveEdit(index);
  render(editor.state);
}
// Selection changed while a Move session is open: keep the draft's bodies (and the default
// pivot, until the user has moved it or the body) in step, or fall back to selecting.
function syncMoveSelection() {
  if (!moveSession || moveSession.locked) return;
  const objects = hasObjects(moveSession, selection);
  if (moveSession.phase === 'select') { if (objects) beginMoveEdit(); return; }
  if (!objects) {
    gizmo?.cancelDrag();
    const { type, objectType, copy } = moveSession;
    editor.cancel();
    moveSession = { ...newMoveSession(type, objectType), copy };
    return;
  }
  moveBase.bodies = moveSession.objectType === 'sketches' ? [] : [...selection];
  if (!moveSession.pivotCustom && isIdentityMove(candidateMove())) moveBase.pivot = moveObjectsCentre(editor.state);
  void editor.preview(candidateMove());
}
// Inside Move with Components as the Move Object, a click on a body (or a Browser component row) adds or removes its component.
function toggleMoveComponent(component) {
  if (!moveSession || moveSession.locked || moveSession.objectType !== 'components' || !component) return;
  const rows = componentRows(assemblyOf(editor.state.metadata), editor.state.mesh?.bodies.map(({ id }) => id) ?? []);
  const next = moveSession.components.includes(component) ? moveSession.components.filter((id) => id !== component) : [...moveSession.components, component];
  moveSession.components = next;
  selection = [...new Set(next.flatMap((id) => rows.find((row) => row.id === id)?.bodies ?? []))];
  syncMoveSelection();
  render(editor.state);
}
// Inside Move with Sketch Objects as the Move Object, a click on a sketch curve (or its Browser row) adds or removes the sketch.
function toggleMoveSketch(sketch) {
  if (!moveSession || moveSession.locked || moveSession.objectType !== 'sketches' || !sketch) return;
  moveSession.sketches = moveSession.sketches.includes(sketch) ? moveSession.sketches.filter((id) => id !== sketch) : [...moveSession.sketches, sketch];
  selection = [];
  syncMoveSelection();
  render(editor.state);
}
// Fusion: a plain click selects just that body; Ctrl/Shift-click adds or removes it. Inside the
// Move command every click toggles, since the command is collecting bodies.
function clickBody(id, event) {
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
function selectComponentBodies(ids, id) {
  if (appearanceUI?.armed && appearanceUI.pickComponent(id)) { render(editor.state); return; }
  if (materialUI?.armed && materialUI.pickComponent(id, ids)) { render(editor.state); return; }
  if (alignUI?.active) { alignUI.pickComponent(id); render(editor.state); return; }
  if (assembleUI?.active) { assembleUI.pickComponent(id); render(editor.state); return; }
  if (moveSession?.objectType === 'components') { toggleMoveComponent(id); return; }
  if (inspectUI?.active) { inspectUI.pickComponent(id); return; }
  if (solidAnalysisUI?.active) { solidAnalysisUI.setBodies?.(ids, id); return; }
  if (sketchUI?.active || inspectUI?.active || combineSession || splitUI?.active || patternUI?.active || planeSession || editor.state.draft || editor.state.pending || current().state.phase !== 'idle') return;
  setBodySelection(ids, ids.length ? [id] : []);
}
function setBodySelection(next, components = []) {
  sketchUI?.clearProfileSelection();
  selection = next;
  selectedComponentIds = components;
  if (next.length) { selectedKeys = []; preselectKey = null; selectedEdgeKeys = []; preselectEdgeKey = null; selectedVertexKeys = []; selectedSketchKeys = []; } // a Browser pick starts a fresh selection
  syncMoveSelection();
  render(editor.state);
}
moveButton.addEventListener('click', startMove);
extrudeButton.addEventListener('click', startExtrude);
extrudeMenuItem.addEventListener('click', startExtrude);
extrudeOk.addEventListener('click', () => { void confirm(); });
extrudeCancel.addEventListener('click', cancelAll);
extrudeProfileClear.addEventListener('click', clearExtrudePick);
extrudeObjects.addEventListener('click', () => {
  if (!extrudeTargetsOf() || editor.state.pending) return;
  extrudeObjectsPicking = !extrudeObjectsPicking;
  if (extrudeObjectsPicking) extrudeOptions.stopPicking();
  render(editor.state);
});
extrudeDistance.addEventListener('input', () => {
  if (!extrudeSession || !editor.state.draft || editor.state.pending) return;
  extrudeSession.texts.distance = extrudeDistance.value;
  followSign();
  extrudeCommand.pacer.cancel();
  previewFaceExtrude();
});
extrudeOperation.addEventListener('change', () => {
  if (!extrudeSession || !editor.state.draft || editor.state.pending) return;
  extrudeSession.operation = extrudeOperation.value;
  distanceFollowsOperation();
  previewFaceExtrude();
});
moveOk.addEventListener('click', () => { void confirm(); });
moveCancel.addEventListener('click', cancelAll);
moveSelectionClear.addEventListener('click', () => {
  if (!moveSession || moveSession.locked) return;
  moveSession.components = [];
  moveSession.sketches = [];
  setBodySelection([]);
});
const previewMove = () => { if (moveSession?.phase === 'edit' && editor.state.draft && !editor.state.pending) void editor.preview(candidateMove()); render(editor.state); };
moveTypeButtons.forEach((button) => button.addEventListener('click', () => {
  if (!moveSession) return;
  const type = button.dataset.type;
  if (type === moveSession.type) return;
  moveSession.type = type;
  // A reference type asks for its first missing reference; Set Pivot belongs to Free Move, Translate and Rotate by angles.
  moveSession.field = type === 'rotate' ? (moveSession.axis ? null : 'axis') : type === 'point' ? (!moveSession.from ? 'from' : !moveSession.to ? 'to' : null) : type === 'position' ? (moveSession.from ? null : 'from') : null;
  moveSession.pivotMode = false;
  moveSession.hover = null;
  moveSession.notice = '';
  previewMove();
}));
movePivot.addEventListener('click', () => {
  if (moveSession?.phase !== 'edit') return;
  moveSession.pivotMode = !moveSession.pivotMode;
  moveSession.field = null;
  render(editor.state);
});
movePivotReset.addEventListener('click', () => { if (!moveSession) return; moveSession.pivotAxes = null; previewMove(); });
// Arming a reference field clears that reference, so the objects go back to where they were and the pick lands on the model as it was.
const armMoveField = (field) => {
  if (moveSession?.phase !== 'edit' || editor.state.pending) return;
  moveSession.pivotMode = false;
  if (moveSession.field === field) { moveSession.field = null; render(editor.state); return; }
  moveSession.field = field;
  moveSession.notice = '';
  if (moveSession[field]) { moveSession[field] = null; previewMove(); } else render(editor.state);
};
moveAxisButton.addEventListener('click', () => armMoveField('axis'));
moveFromButton.addEventListener('click', () => armMoveField('from'));
moveToButton.addEventListener('click', () => armMoveField('to'));
for (const [clear, field] of [[moveAxisClear, 'axis'], [moveFromClear, 'from'], [moveToClear, 'to']]) {
  clear.addEventListener('click', () => { if (moveSession?.phase !== 'edit') return; moveSession[field] = null; moveSession.field = field; previewMove(); });
}
moveOriginAxisButtons.forEach((button) => button.addEventListener('click', () => {
  if (moveSession?.phase !== 'edit') return;
  moveSession.axis = { kind: 'axis', axis: button.dataset.originAxis };
  moveSession.field = null;
  previewMove();
}));
moveAngle.addEventListener('input', () => { if (moveSession?.phase !== 'edit') return; moveSession.angleText = moveAngle.value; previewMove(); });
movePositionMode.addEventListener('change', () => { if (moveSession?.phase !== 'edit') return; moveSession.positionMode = movePositionMode.value; previewMove(); });
for (const [key, input] of Object.entries(movePositionInputs)) input.addEventListener('input', () => { if (moveSession?.phase !== 'edit') return; moveSession.positionTexts[key] = input.value; previewMove(); });
moveCopy.addEventListener('change', () => { if (!moveSession) return; moveSession.copy = moveCopy.checked; previewMove(); });
moveObject.addEventListener('change', () => {
  const value = moveObject.value;
  if (faceSession) {
    if (value === 'faces' || faceSession.drag) return;
    faceGizmo?.cancelDrag();
    if (editor.state.draft && editor.state.draftIndex !== null) { render(editor.state); return; }
    editor.cancel();
    faceSession = null;
    selection = [];
    moveSession = newMoveSession('free', value);
    render(editor.state);
    return;
  }
  if (!moveSession || moveSession.locked) { render(editor.state); return; }
  gizmo?.cancelDrag();
  const { type, copy } = moveSession;
  // Cancelling the draft re-renders, which ends an edit-phase session: start the new one afterwards.
  moveSession = null;
  if (editor.state.draft) editor.cancel();
  moveSession = { ...newMoveSession(value === 'faces' ? 'free' : type, value), copy: value === 'sketches' ? false : copy };
  selection = [];
  render(editor.state);
});
for (const key of MOVE_KEYS) {
  moveInputs[key].addEventListener('input', () => {
    if (moveSession?.phase !== 'edit' || !editor.state.draft || editor.state.pending) return;
    moveSession.texts[key] = moveInputs[key].value;
    void editor.preview(candidateMove());
  });
}

for (const key of FACE_KEYS) {
  faceInputs[key].addEventListener('input', () => {
    if (!faceSession || !editor.state.draft || editor.state.pending) return;
    faceSession.texts[key] = faceInputs[key].value;
    // A typed value asks for its exact build at once (its instant preview shows meanwhile).
    faceCommand.pacer.cancel();
    void editor.preview(candidateFace());
  });
}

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
const lastPointer = { x: 0, y: 0, inside: false, shift: false };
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
let displayStyleBeforeXray = 'shaded';
const closeDisplayStyleMenu = () => { displayStyleMenu.hidden = true; displayStyleButton.setAttribute('aria-expanded', 'false'); };
function setDisplayStyle(id, { remember = true } = {}) {
  if (!viewport) return;
  const before = viewport.displayStyle;
  viewport.setDisplayStyle(id);
  const now = viewport.displayStyle;
  if (now === 'xray' && before !== 'xray') displayStyleBeforeXray = before;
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
    base = { ...base, operation };
    if (!editor.state.pending) void editor.preview(candidate());
  } else {
    pendingOperation = operation;
  }
});

// ---- Typed values --------------------------------------------------------------
// Position fields move the whole feature: each world axis maps to u, v or the lift.
for (const [index, key] of POSITION.entries()) {
  positionInputs[key].addEventListener('input', () => {
    if (!positionable || !editor.state.draft || editor.state.pending) return;
    positionTexts[key] = positionInputs[key].value;
    positionWorld[index] = toNumber(positionInputs[key].value); // an expression is evaluated; the position is stored as u, v and lift
    base = withPosition(base, positionAt(supportPlane, positionWorld));
    void editor.preview(candidate());
  });
}
for (const slot of SLOTS) {
  for (const input of [panelInputs[slot], labelInputs[slot]]) {
    input.addEventListener('input', () => {
      const state = editor.state;
      const key = slotKey(state.draft?.type ?? activeType, slot);
      if (!key) return;
      if (current().state.phase === 'size') {
        const typedKeys = PRIMITIVES[activeType].sketch.typed;
        const at = typedKeys.indexOf(key);
        if (at < 0) return;
        sizingTexts[key] = input.value;
        current().type(...typedKeys.map((_, index) => (index === at ? toNumber(input.value) : NaN)));
        render(state);
        return;
      }
      if (!state.draft || state.pending) return;
      texts[key] = input.value;
      void editor.preview(candidate());
    });
  }
}
// Tab and Shift+Tab go round the dimension labels shown on the canvas (a Cylinder's Diameter and Height, a Box's Length, Width and
// Height, a Box being sized its Length and Width), never on to the panel, each with its text selected so typing replaces it: the
// sizes are typed one after another without looking away from the model. The panel is a click away.
overlay.addEventListener('keydown', (event) => {
  if (event.key !== 'Tab' || event.ctrlKey || event.metaKey || event.altKey) return;
  const shownInputs = SLOTS.map((slot) => labelInputs[slot]).filter((input) => !input.closest('[hidden]'));
  const at = shownInputs.indexOf(event.target);
  if (at < 0) return;
  event.preventDefault();
  const next = shownInputs[ringOrder(shownInputs.length, at, event.shiftKey)[0]];
  next.focus({ preventScroll: true });
  next.select();
});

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
const EDGE_PICK_PX = 7;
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
    pointer = relativePoint(event);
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
      cornerSnap = anchorPoint(event)?.snap ?? null;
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
      if (key !== preselectKey) { preselectKey = key; updateHover(); }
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
        preselectKey = key; preselectEdgeKey = edgeKey; hoverPlaneId = planeId; preselectOther = other;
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
    pointer = null;
    prompt.hidden = true;
    if (cornerSnap) { cornerSnap = null; render(editor.state); }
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
      preselectKey = null; preselectEdgeKey = null; hoverPlaneId = null; preselectOther = null;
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

// ---- Handles: height arrow and corner / diameter arrows --------------------------
// Every arrow snaps the value it changes (Height, Diameter, a torus's diameters, Length and Width) to a step chosen at the press
// from how far a pixel is at the grabbed handle and how fast the value follows it (drag-snap.js: a diameter grows twice as fast as
// its arrow moves, so it steps twice as coarsely), shown as the arrow's `data-snap-step`; Alt is free. Corner arrows snap the
// Length and Width (the opposite corner stays put), not the dragged corner's position, so the panel reads round numbers. Each kind
// of arrow keeps its last step for the next drag while it still suits the zoom (drag-snap.js), so drags at one zoom agree.
const handleSnapSteps = {};
function endDrag() {
  if (!drag) return;
  const { handle, pointerId } = drag;
  drag = null;
  if (handle.hasPointerCapture(pointerId)) handle.releasePointerCapture(pointerId);
  delete handle.dataset.dragging;
  viewport?.setNavigationEnabled(true);
  // The exact preview of where the drag let go (the instant preview holds until it arrives).
  primitiveCommand.pacer.end();
  render(editor.state);
}
function beginDrag(event, handle, kind, index = 0) {
  if (event.button !== 0 || drag || !editor.state.draft || editor.state.pending || !shown) return;
  event.preventDefault();
  event.stopPropagation();
  const start = { ...candidate(), plane: shown.plane };
  if (!isValid(start)) return;
  const rim = kind === 'height' ? null : PRIMITIVES[start.type].handles?.[index];
  const resize = kind === 'height' ? 'height' : rim ? 'rim' : start.type === 'cylinder' ? 'diameter' : 'corner';
  drag = { handle, kind: resize, index, pointerId: event.pointerId, x: event.clientX, y: event.clientY, start, rim };
  const frame = frameOf(start.plane);
  if (resize === 'height') {
    const [u, v] = LAYOUTS[start.type].topCentre(start);
    const normal = frame.normal.map((component) => component * Math.sign(start.height));
    const top = planePoint(start.plane, u, v, start.height);
    drag.vector = viewport.screenVector(top, normal);
    drag.step = handleSnapStep(viewport, top, normal, handleSnapSteps[resize]);
  } else {
    const lift = resize === 'rim' ? 0 : start.height;
    const grabbed = viewport.pointOnPlane(event.clientX, event.clientY, start.plane, lift);
    if (!grabbed) { drag = null; return; }
    const at = planePoint(start.plane, grabbed[0], grabbed[1], lift);
    const inPlane = ([a, b]) => frame.right.map((component, axis) => component * a + frame.up[axis] * b);
    if (resize === 'rim' || resize === 'diameter') {
      drag.grabRadius = Math.hypot(grabbed[0] - start.u, grabbed[1] - start.v);
      const outward = drag.grabRadius > 1e-9 ? inPlane([(grabbed[0] - start.u) / drag.grabRadius, (grabbed[1] - start.v) / drag.grabRadius]) : frame.right;
      // How many millimetres the value changes per millimetre the arrow moves outwards: 2 for a diameter.
      const radius = rim ? rim.radius(start) : start.diameter / 2;
      const rate = rim ? Math.abs(rim.value(start, radius + 1) - rim.value(start, radius)) || 1 : 2;
      drag.step = handleSnapStep(viewport, at, outward.map((component) => component / rate), handleSnapSteps[resize]);
    } else {
      const corners = rectCorners(start);
      drag.fixed = corners[(index + 2) % 4];
      drag.grab = [grabbed[0] - corners[index][0], grabbed[1] - corners[index][1]];
      // One step for Length and Width: the coarser of the two directions, so neither changes by less than a few pixels.
      drag.step = snapStep(Math.max(handlePerPixel(viewport, at, frame.right), handlePerPixel(viewport, at, frame.up)), SNAP_PIXELS, handleSnapSteps[resize]);
    }
  }
  handleSnapSteps[resize] = drag.step;
  handle.dataset.snapStep = String(drag.step);
  handle.setPointerCapture(event.pointerId);
  handle.dataset.dragging = 'true';
  handle.focus();
  primitiveCommand.pacer.begin();
  viewport.setNavigationEnabled(false);
  render(editor.state);
}
function moveDrag(event) {
  if (!drag || drag.pointerId !== event.pointerId) return;
  const { start } = drag;
  const snap = (value) => snapDrag(value, drag.step, event.altKey);
  // Not moved yet (a press is often followed by a move to the same pixel): nothing changes, so a value off the step does not jump.
  if (event.clientX === drag.x && event.clientY === drag.y) return;
  if (drag.kind === 'height') {
    const { vector, x, y } = drag;
    const squared = vector.x ** 2 + vector.y ** 2;
    if (squared < 1e-9) return;
    const delta = ((event.clientX - x) * vector.x + (event.clientY - y) * vector.y) / squared;
    // Heights are signed along the normal; the delta is measured along the original sign.
    const value = delta === 0 ? start.height : snap(start.height + delta * Math.sign(start.height));
    if (value === 0 || formatMm(value) === texts.height) return;
    texts.height = formatMm(value);
  } else if (drag.kind === 'rim') {
    // Press-relative: the handle's radius follows how far the pointer moved radially in the plane.
    const point = viewport.pointOnPlane(event.clientX, event.clientY, start.plane, 0);
    if (!point) return;
    const { rim } = drag;
    const value = snap(rim.value(start, rim.radius(start) + Math.hypot(point[0] - start.u, point[1] - start.v) - drag.grabRadius));
    if (!(value > 0) || formatMm(value) === texts[rim.key]) return;
    texts[rim.key] = formatMm(value);
  } else if (drag.kind === 'diameter') {
    const point = viewport.pointOnPlane(event.clientX, event.clientY, start.plane, start.height);
    if (!point) return;
    // Press-relative: the diameter changes by twice how far the pointer moved radially.
    const value = snap(start.diameter + 2 * (Math.hypot(point[0] - start.u, point[1] - start.v) - drag.grabRadius));
    if (value <= 0 || formatMm(value) === texts.diameter) return;
    texts.diameter = formatMm(value);
  } else {
    const point = viewport.pointOnPlane(event.clientX, event.clientY, start.plane, start.height);
    if (!point) return;
    const sized = rectBetween(drag.fixed, [point[0] - drag.grab[0], point[1] - drag.grab[1]]);
    const next = { ...sized, length: snap(sized.length), width: snap(sized.width) };
    if (next.length === 0 || next.width === 0) return;
    const moves = next.u !== base.u || next.v !== base.v;
    base = { ...base, u: next.u, v: next.v };
    loadPosition(base);
    if (formatMm(next.length) === texts.length && formatMm(next.width) === texts.width && !moves) return;
    texts.length = formatMm(next.length);
    texts.width = formatMm(next.width);
  }
  if (!primitiveCommand.live()) void editor.preview(candidate());
}
[[heightHandle, 'height', 0], ...cornerHandles.map((handle, index) => [handle, 'corner', index])].forEach(([handle, kind, index]) => {
  handle.addEventListener('pointerdown', (event) => beginDrag(event, handle, kind, index));
  handle.addEventListener('pointermove', moveDrag);
  for (const name of ['pointerup', 'pointercancel', 'lostpointercapture']) {
    handle.addEventListener(name, (event) => { if (drag?.handle === handle && drag.pointerId === event.pointerId) endDrag(); });
  }
});
window.addEventListener('blur', () => { endDrag(); modifyUI?.cancelDrag(); gizmo?.cancelDrag(); faceGizmo?.cancelDrag(); roundGizmo?.cancelDrag(); shellGizmo?.cancelDrag(); planeGizmo?.cancelDrag(); });

// ---- History and keyboard -----------------------------------------------------
undoButton.addEventListener('click', () => { if (!drawingUI?.editing) void editor.undo(); });
redoButton.addEventListener('click', () => { if (!drawingUI?.editing) void editor.redo(); });
// While a sketch is being drawn, Fit frames the model along the current view (as Fusion's Fit does), so the sketch's square,
// orthographic plan view stays; elsewhere it returns to the Home direction.
fitButton.addEventListener('click', () => viewport?.fit(!['draw', 'spat'].includes(container.dataset.sketchPhase)));
const editable = (target) => target instanceof HTMLElement && target.closest('input, textarea, select, [contenteditable="true"]');
// An open modal dialog (any <dialog> shown with showModal: the project name, export, timeline, Cancel Sketch and any added later)
// owns the keyboard: no shortcut and no command underneath may act on its keys.
const modalDialogOpen = () => [...document.querySelectorAll('dialog[open]')].some((dialog) => { try { return dialog.matches(':modal'); } catch { return true; } });
// Enter on a button of a command panel (or the sketch ribbon) that was reached with the keyboard presses that button, as on any
// page: Cancel cancels, an option button toggles. The panel's OK button, and a button that only kept the focus after a mouse
// click, still let Enter mean OK.
const pressesFocusedButton = (event) => {
  if (event.key !== 'Enter' || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return false;
  const button = event.target instanceof HTMLElement ? event.target.closest('button') : null;
  if (!button || button.disabled || button.id.endsWith('-ok') || !button.closest('section[id$="-panel"], #sketch-ribbon')) return false;
  return reachedByKeyboard(button);
};
// The keys that only change the picture: they work during a sketch and during Pattern too, where every other key is the command's.
function displayKey(event) {
  if (editable(event.target)) return false;
  // Numpad views: 1 front, 3 right, 7 top, with Ctrl the opposite side; 0 home.
  if (!event.repeat && VIEW_KEYS[comboOf(event)] && viewport) { event.preventDefault(); viewFaceButtons.get(VIEW_KEYS[comboOf(event)]).click(); return true; }
  // ` opens the radial menu at the pointer (hold, move, release; or tap and click).
  if (isRadialKey(event) && !document.querySelector('dialog[open]')) {
    event.preventDefault();
    if (!event.repeat) {
      const box = container.getBoundingClientRect();
      radialMenu.openAt(lastPointer.inside ? lastPointer.x : box.left + box.width / 2, lastPointer.inside ? lastPointer.y : box.top + box.height / 2, { hold: radialGestureAllowed() ? 'key' : null });
    }
    return true;
  }
  return false;
}
window.addEventListener('keydown', (event) => {
  if (event.isComposing) return;
  if (modalDialogOpen()) return;
  // A key after a blocked start ends its notice (the key may give a new one).
  if (!['Shift', 'Control', 'Alt', 'Meta', 'AltGraph'].includes(event.key)) clearFlowNotice();
  // The open command palette or radial menu owns the keyboard: its own handler takes every key.
  if (commandPalette.open || radialMenu.open) return;
  if (isRibbonToggleKey(event)) { event.preventDefault(); if (!event.repeat) ribbonToggle.toggle(); return; }
  // A timeline dialog or menu owns the keyboard (Esc, Enter, arrows) until it closes.
  if (timelineUI?.modalOpen()) return;
  if (isPaletteKey(event)) { event.preventDefault(); if (!event.repeat) commandPalette.show(); return; }
  // Alt+Z flips X-Ray on and off, in any state: it changes the picture only.
  if (isXrayKey(event) && !editable(event.target)) { event.preventDefault(); if (!event.repeat) setDisplayStyle(toggleXray(viewport?.displayStyle, displayStyleBeforeXray)); return; }
  // Space opens it too, in a sketch as well, unless a field or a keyboard-focused control wants the key or a dialog is open.
  if (isPaletteSpace(event, reachedByKeyboard) && !document.querySelector('dialog[open]')) { event.preventDefault(); if (!event.repeat) commandPalette.show(); return; }
  // Shift+Space lists only what can run right now, given what is selected.
  if (event.key === ' ' && event.shiftKey && !event.ctrlKey && !event.metaKey && !event.altKey && !editable(event.target) && !document.querySelector('dialog[open]')) {
    event.preventDefault();
    if (!event.repeat) commandPalette.show({ available: true });
    return;
  }
  // Esc abandons a box being dragged and leaves the selection as it was.
  if (event.key === 'Escape' && selectUI?.cancelBox()) { event.preventDefault(); return; }
  if (pressesFocusedButton(event)) return;
  // Pattern and a sketch take their own keys; of the rest only the display keys get through (no Solid shortcut starts a second command).
  if (patternUI?.active) {
    if (patternUI.key(event)) { if (event.key === 'Escape' && !patternUI.active) focusAfterEnd(); }
    else if (!commandKey(event)) displayKey(event);
    return;
  }
  if (insertUI?.key(event)) return;
  if (roundKey(event)) return;
  const { phase } = current().state;
  // A key the user assigned in the palette runs its command ahead of any built-in key of the same name. A field keeps its
  // typing, a size being typed keeps its digits, and a key whose command is not offered here falls through to the built-ins.
  if (keymap.size && !editable(event.target) && !document.querySelector('dialog[open]') && !((phase === 'size' || sketchUI?.typingSize) && /^[-0-9.]$/.test(event.key))) {
    const assigned = keymap.commandFor(comboOf(event));
    const command = assigned ? collectCommands(document).find((item) => item.key === assigned) : null;
    if (command) {
      event.preventDefault();
      event.stopPropagation();
      // A Solid command that cannot start says why (command flow); any other unavailable command stays quiet as before.
      if (!event.repeat && (!command.disabled || flowCommandButton(command.button) || command.button === repeatButton)) pressCommand(command.button);
      return;
    }
  }
  // The Drawing workspace takes its own keys (Esc, Enter, Delete, F, Undo / Redo); no modeling key reaches the hidden model.
  if (drawingUI?.active) { drawingUI.key(event); return; }
  // A sketch takes its own keys. Its profile Extrude is a Solid command like any other: a command key accepts it and starts that command.
  if (sketchUI?.active) { if (!sketchUI.key(event) && !(sketchUI.extrudeOptions && commandKey(event))) displayKey(event); return; }
  const state = editor.state;
  // Esc with no command open stops a Speed Up Pattern check first (pattern-speedup-ui.js): an edit waiting behind it then goes first.
  if (event.key === 'Escape' && !commandOpen() && patternSpeedupUI?.cancel()) { event.preventDefault(); event.stopPropagation(); return; }
  // Esc stops a long operation that runs with no command open (Undo, a marker move, Delete, Open…): nothing is changed.
  if (event.key === 'Escape' && state.pending && !state.draft && !commandOpen()) {
    event.preventDefault();
    event.stopPropagation();
    if (!event.repeat) stopOperation();
    return;
  }
  if (event.key === 'Escape' && assembleUI?.dragCancel()) { event.preventDefault(); return; }
  if (event.key === 'Escape' && (!selectMenu.hidden || !createMenu.hidden || !modifyMenu.hidden || !constructMenu.hidden || !inspectMenu.hidden || !insertMenu.hidden || !assembleMenu.hidden)) { const wasSelectOpen = !selectMenu.hidden; closeMenu(); if (wasSelectOpen) selectMenuButton.focus(); event.preventDefault(); return; }
  if (event.key === 'Escape' && componentUI?.menuOpen) return;
  if (libraryUI?.key(event)) return;
  if (appearanceUI?.key(event) || materialUI?.key(event) || parametersUI?.key(event)) return;
  if (event.key === 'Escape' && !propertiesPanel.hidden) { propertiesBody = null; render(editor.state); event.preventDefault(); return; }
  if (event.key === 'Escape' && assetUI?.active) { event.preventDefault(); event.stopPropagation(); assetUI.cancel(); render(editor.state); return; }
  if (event.key === 'Enter' && !event.repeat && assetUI?.kind === 'stl-batch' && !editor.state.pending) { event.preventDefault(); event.stopPropagation(); void confirm(); return; }
  if(solidAnalysisUI?.active && solidAnalysisUI.key(event))return;
  if (inspectUI?.active && inspectUI.key(event)) return;
  if (event.key === 'Escape' && assembleBrowser?.menuOpen) return;
  if (assembleUI?.active && (event.key === 'Escape' || event.key === 'Enter') && assembleUI.key(event)) return;
  if ((state.draft || moveSession || extrudeEmpty || combineSession || planeSession || alignUI?.active || phase !== 'idle') && (event.key === 'Escape' || event.key === 'Enter')) {
    if (event.key === 'Enter' && !state.draft && phase !== 'size') return;
    event.preventDefault();
    event.stopPropagation();
    if (event.repeat) return;
    if (event.key === 'Escape') cancelAll();
    else if (state.draft) void confirmAndRefocus();
    else if (current().commitTyped()) enterEdit();
    return;
  }
  if (phase === 'size' && /^[-0-9.]$/.test(event.key) && !event.ctrlKey && !event.metaKey && !event.altKey && !editable(event.target)) {
    // Fusion lets you type a size straight away: digits land in the first size field.
    event.preventDefault();
    labelInputs.length.focus();
    labelInputs.length.value = event.key;
    labelInputs.length.dispatchEvent(new Event('input', { bubbles: true }));
    return;
  }
  // Esc puts an armed Fillet away and keeps the selection, as Esc aborts Plasticity's auto-invoked Fillet; a second Esc clears.
  if (event.key === 'Escape' && phase === 'idle' && !state.draft && armedEdges && !roundSession) {
    event.preventDefault();
    if (!event.repeat) dismissArmedFillet();
    return;
  }
  if (event.key === 'Escape' && phase === 'idle' && !state.draft && (selectionSize(currentSelection()) || selectedPlaneId || sketchUI?.selectedProfile || notice)) {
    event.preventDefault();
    clearAllSelection();
    return;
  }
  if (editable(event.target)) return;
  // Delete removes what is selected on the canvas (not Backspace); a timeline tile, a Browser row or a field keeps its own Delete.
  if (event.key === 'Delete' && !event.ctrlKey && !event.metaKey && !event.altKey && !event.shiftKey && deleteTargetsViewport(event)) {
    event.preventDefault();
    if (!event.repeat) void deleteSelection();
    return;
  }
  if (displayKey(event)) return;
  // 1 to 5 set the selection mode; Shift adds or removes that kind. Only while clicking selects (not in a command or a sketch).
  if (!event.ctrlKey && !event.metaKey && !event.altKey && !event.repeat && /^Digit[1-5]$/.test(event.code) && pickingAllowed(editor.state)) {
    const mode = selectModeForKey(event.code.slice(5));
    if (mode && setSelectMode(mode.id, event.shiftKey)) { event.preventDefault(); return; }
  }
  // S searches commands, as Fusion's shortcut box does (inside a sketch S is the Select tool, taken above).
  if (event.key.toLowerCase() === 's' && !event.ctrlKey && !event.metaKey && !event.altKey && !event.shiftKey && !event.repeat) {
    event.preventDefault();
    commandPalette.show();
    return;
  }
  // V is Fusion's Toggle Visibility: it hides the selected bodies.
  if (event.key.toLowerCase() === 'v' && !event.ctrlKey && !event.metaKey && !event.altKey && !event.shiftKey && !event.repeat && phase === 'idle' && !state.draft && selection.length) {
    event.preventDefault();
    hideSelectedBodies();
    return;
  }
  const viewShortcut = event.shiftKey && !event.ctrlKey && !event.metaKey && !event.altKey && !event.repeat && kernelState === 'ready' ? commandForShiftShortcut(event.key) : null;
  if (viewShortcut) { event.preventDefault(); startAnalysis(viewShortcut.id); return; }
  // Fusion's command keys (F Fillet, M Move, E Extrude, Q Press Pull, A Appearance, I Measure, J Joint, Shift+J As-built Joint)
  // press their ribbon button: with a command open that accepts it first, and a command that cannot start says why.
  if (commandKey(event)) return;
  const analysisShortcut = !event.ctrlKey && !event.metaKey && !event.altKey && !event.shiftKey && !event.repeat && phase === 'idle' ? commandForShortcut(event.key) : null;
  if (analysisShortcut) {
    event.preventDefault();
    startAnalysis(analysisShortcut.id);
    return;
  }
  if (!(event.ctrlKey || event.metaKey) || event.altKey || kernelState !== 'ready' || phase !== 'idle' || planeSession || inspectUI?.active || solidAnalysisUI?.active || assetUI?.active || libraryUI?.active) return;
  const key = event.key.toLowerCase();
  if (key === 'z' || key === 'y') {
    event.preventDefault();
    if (key === 'y' || event.shiftKey) void editor.redo();
    else void editor.undo();
  }
}, { capture: true });
window.addEventListener('pagehide', (event) => {
  if (!event.persisted) { kernel.dispose(); viewport?.dispose(); }
});
