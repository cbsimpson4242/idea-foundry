// Move/Copy and the face edit (Press Pull on flat faces): the Move panel, its session and gizmo, the drag view, the face edit and
// its instant preview, and the picks they take. main.js calls installMoveUI() where these listeners used to be registered.
import { formatMm } from './box-params.js';
import { assemblyOf, ownerOf as componentOfBody, componentRows, createWithBodies } from './component-model.js';
import { resolvedDocument } from './construction-ui.js';
import { LAYOUTS } from './dimension-layouts.js';
import { featureEqual, isFaceEdit, isMove, validateFeature } from './document.js';
import { expressionRecorder, fieldText } from './expression-field.js';
import { sameExtrudeFace } from './extrude.js';
import { faceEditFaces, isIdentityFaceEdit, sameNormal } from './face-edit.js';
import { buildFaceProxy, editedFaces } from './face-proxy.js';
import { exactFaceReference } from './face-reference.js';
import { faceKey, resolveSelection } from './face-selection.js';
import { canonicalPlane, frameOf, planePoint } from './frames.js';
import { committedStep, instantCommand, lastStep, proxyOf } from './instant-command.js';
import { featureProvider, instantPreview } from './instant-preview.js';
import { bodyBounds } from './mesh-bounds.js';
import { showPanelMessage } from './messages.js';
import { faceGroupLines } from './modify-session.js';
import { markersOf } from './move-markers.js';
import { dragPivot, gizmoCenter, identityMove, isIdentityMove, isMoveValid, moveEqual } from './move-math.js';
import { pickPivotEntity, pickReference } from './move-pick.js';
import { copyBodyId, isWorldAxes, pivotSnap, refGeometry, refLabel } from './move-refs.js';
import { hasObjects, missingReference, moveFeature, selectionText as moveSelectionText, sessionFromFeature as moveSessionFromFeature, moveTexts, newMoveSession, usesFreeTransform } from './move-session.js';
import { liftOf } from './position.js';
import { curveSamples } from './sketch-geometry.js';
import { curveOf } from './sketch-model.js';
import { geometryFeatures } from './timeline-view.js';
import { candidateFaceSafe } from './app-hooks.js';
import { alignUI, assembleUI, displayedMesh, editor, extrudeSession, faceGizmo, faceGizmoCentre, faceSession, gizmo, moveSession, positionable, setFaceGizmoCentre, setFaceSession, setHighlighted, setMoveSession, setNotice, sketchUI, supportPlane, viewport } from './app-state.js';
import { selectedComponentIds, selectedKeys, selectedSketchKeys, selection, setPreselectKey, setSelectedEdgeKeys, setSelectedKeys, setSelectionList } from './selection-state.js';
import { renderGizmoField } from './typed-handles.js';
import { moveLineText, refuse } from './message-routing.js';
import { canStartCommand } from './command-flow-ui.js';
import { bodyName, clearExtraSelection } from './canvas-selection.js';
import { candidate, isValid, setInput } from './primitive-ui.js';
import { cancelAll, confirm } from './command-lifecycle.js';
import { clickBody, setBodySelection } from './body-rows.js';
import { render } from './render.js';
import { startModify } from './command-starters.js';
const $ = (selector) => document.querySelector(selector);
export const moveButton = $('#tool-move');
const movePanel = $('#move-panel');
const MOVE_KEYS = ['tx', 'ty', 'tz', 'rx', 'ry', 'rz'];
export const moveInputs = Object.fromEntries(MOVE_KEYS.map((key) => [key, $(`#move-${key}`)]));
const moveOk = $('#move-ok');
const moveCancel = $('#move-cancel');
const moveSelection = $('#move-selection');
const moveFaceGroups = $('#move-face-groups');
const moveSelectionClear = $('#move-selection-clear');
const movePivot = $('#move-pivot');
const moveTypeButtons = [...movePanel.querySelectorAll('.move-types button[data-type]')];
export const gizmoHost = $('#gizmo');
export const faceGizmoHost = $('#face-gizmo');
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
export let moveMarkers;
export function setMoveMarkers(value) { moveMarkers = value; }
const FACE_KEYS = ['distance', 'tilt0', 'tilt1'];
export const faceInputs = { distance: $('#face-distance'), tilt0: $('#face-tilt-0'), tilt1: $('#face-tilt-1') };
// Move/Copy: the selected body ids, and the command session (select bodies -> gizmo edit).
// moveSession: { phase: 'select' | 'edit', type, pivotMode, pivotCustom, locked, texts, drag }.
// While editing, the draft in the editor is the Move feature; `moveBase` holds its bodies
// and pivot, and `moveSession.texts` the typed X/Y/Z distance and angle text.
export let moveBase = null;
export function setMoveBase(value) { moveBase = value; }
// The Move drag view: while the gizmo drags, the bodies are drawn where the drag has them by carrying the mesh already on screen
// (move-drag-view.js), with no kernel build per pointer event. The exact preview is built when the drag pauses for
// DRAG_SETTLE_MS and when it ends; until the preview of where it ended arrives, `moveSession.settle` keeps the view there.
const sameList = (a = [], b = []) => a.length === b.length && a.every((value, index) => value === b[index]);
const sameMove = (a, b) => Boolean(a && b) && moveEqual(a, b) && Boolean(a.copy) === Boolean(b.copy) && sameList(a.bodies, b.bodies);
// { base, ids, from, to }: the mesh on screen, the bodies it carries, where it shows them and where the drag has them; or null
// when the drag view does not apply (no drag, an error, a sketch move, or a picture it cannot continue from).
export function moveDragTarget(state) {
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
export let gizmoCentre = null;
export function setGizmoCentre(value) { gizmoCentre = value; }
// Face edit (Move/Copy with one flat face selected): { body, plane, pivot, texts, drag }. The draft
// in the editor is the face feature; `texts` hold the typed distance and the two tilt angles.
// Press Pull (face edit, face-proxy.js): the face's column pushed onto its new plane, walls lengthened or shortened.
export const faceCommand = instantCommand({
  instant: (state) => faceInstant(state),
  onScreen: (state, feature) => isIdentityFaceEdit(feature) && !state.previewFeature && !state.previewPending,
  candidate: () => { const feature = faceSession && editor.state.draft?.type === 'face' ? candidateFace() : null; return feature && isFaceValid(feature) ? feature : null; },
  ready: () => Boolean(faceSession) && !faceSession.confirming && editor.state.draft?.type === 'face' && !editor.state.pending,
});
export function faceInstant(state) {
  if (!faceSession || state.draft?.type !== 'face') return null;
  const candidate = candidateFace();
  // No push and no tilt: the model before the edit is its exact picture (a new face edit starts so, with no preview asked for).
  if (isFaceValid(candidate) && faceCommand.onScreen(state, candidate)) return null;
  return instantPreview({ provider: featureProvider({ kind: 'face', candidate: isFaceValid(candidate) ? candidate : null, base: lastStep(state) ? faceSession.inputMesh ?? null : null,
    committed: committedStep(state), equal: featureEqual, build: proxyOf(buildFaceProxy) }), state, memo: faceCommand.memo });
}
// The Move feature the session stands for (move-session.js): Free Move and Translate from the typed values, Rotate about a picked
// axis, Point to Point and Point to Position from their references; Components, Sketch Objects and Create Copy as chosen.
export const candidateMove = () => moveFeature(moveSession, moveBase, editor.state.draft.id);
export const candidateFace = () => {
  const r = expressionRecorder();
  return r.attach({
    id: editor.state.draft.id, type: 'face', ...(faceSession.faceRef ? {faceRef:structuredClone(faceSession.faceRef)} : {}), body: faceSession.body, plane: faceSession.plane, pivot: [...faceSession.pivot],
    distance: r.num('distance', faceSession.texts.distance), tilt: [r.num('tilt.0', faceSession.texts.tilt0, 'deg'), r.num('tilt.1', faceSession.texts.tilt1, 'deg')],
    ...(faceSession.extraFaces.length ? { extraFaces: structuredClone(faceSession.extraFaces) } : {}),
  });
};
const faceTexts = (edit) => ({ distance: fieldText(edit, 'distance', formatMm), tilt0: fieldText(edit, 'tilt.0', formatMm), tilt1: fieldText(edit, 'tilt.1', formatMm) });
export const isFaceValid = (edit) => { try { validateFeature(edit); return true; } catch { return false; } };
export const selectionCentre = (mesh, ids) => {
  const { min, max } = bodyBounds(mesh, ids);
  return min.map((value, axis) => Math.round((value + max[axis]) / 2 * 1e6) / 1e6);
};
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
export function pickableSketches(state) {
  const resolved = resolvedDocument(geometryFeatures(state));
  return resolved.filter((item) => item.type === 'sketch' && !sketchUI?.isHidden(item.id));
}

export function renderMove(state, { unavailable, movingEdit, facingEdit, historical = false }) {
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
    if (edit && isFaceValid(edit)) setFaceGizmoCentre(edit.pivot.map((value, axis) => value + frameOf(edit.plane).normal[axis] * edit.distance));
    if (historical) faceGizmo?.update({ center: null, frame: null });
    else faceGizmo?.update({ center: faceGizmoCentre, frame: frameOf(faceSession.plane), pushOnly: faceSession.extraFaces.length > 0, disabled: state.pending || unavailable, fieldAt: null });
    gizmoCentre = null;
    gizmo?.update({ center: null });
    renderGizmoField();
    return;
  }
  if (!extrudeSession) {
    setFaceGizmoCentre(null);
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
  if (index !== null) setMoveSession(moveSessionFromFeature(initial, moveSession));
  moveSession.phase = 'edit';
  moveSession.pivotCustom = index !== null;
  moveSession.locked = index !== null && state.featureStates?.[index]?.status !== 'error';
  moveSession.texts = moveTexts(initial);
  if (!editor.begin(index === null ? initial : null, index)) setMoveSession(null);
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
export function canOpenEdit() {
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
export function facePickFace(event) {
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
    setFaceGizmoCentre(null);
    faceCommand.pacer.cancel();
    void editor.preview(candidateFace());
    render(state);
    return;
  }
  if (state.draftIndex !== null) { session.notice = 'Only flat faces that face the same way push and pull together. To move these faces rigidly, use a new Move.'; render(state); return; }
  faceGizmo?.cancelDrag();
  editor.cancel();
  if (faceSession === session) { setFaceSession(null); faceCommand.end(); }
  setSelectedKeys([...new Set(next.map(faceKey))]);
  if (!startModify('move-face')) render(editor.state);
}
// A flat face record of `mesh` as a face Extrude / face edit names it: { body, plane, pivot, faceRef? }, the pivot at the
// face's centre in its plane. `named`: the face reference keeps the face's persistent name (a face Extrude's; face-names.js).
export function flatFaceEntry(face, mesh, named = false) {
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
export function selectedFacesForExtrude(state) {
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
  setFaceSession({ faceRef: initial.faceRef ? structuredClone(initial.faceRef) : undefined, body: initial.body, plane: initial.plane, pivot: [...initial.pivot], extraFaces: structuredClone(initial.extraFaces ?? []), texts: faceTexts(initial), drag: null, inputMesh: null, notice: '' });
  setSelectedKeys([]);
  setPreselectKey(null);
  setSelectionList([]);
  setNotice('');
  if (!editor.begin(index === null ? initial : null, index)) setFaceSession(null);
  setHighlighted(undefined);
  render(editor.state);
  // The model before the edit, which the instant preview pushes the face on (face-proxy.js).
  const session = faceSession;
  if (session) void editor.inputMesh().then((mesh) => { if (faceSession === session && mesh) { session.inputMesh = mesh; render(editor.state); } });
}
export function editFaceEdit(index) {
  const feature = editor.state.features[index];
  if (!canOpenEdit() || !isFaceEdit(feature)) return;
  beginFaceEdit(index, feature);
}
// `options.copy`: start with Create Copy on (Paste New, instances-ui.js). A click on the button passes its event, which is no option.
export function startMove(options = null) {
  if (!canStartMove()) return;
  const copy = options?.copy === true;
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
  setSelectedKeys([]);
  setSelectedEdgeKeys([]);
  setPreselectKey(null);
  if (components.length) {
    setMoveSession({ ...newMoveSession('free', 'components'), components, ...(copy ? { copy: true } : {}) });
  } else if (sketches.length && !selection.length) {
    setMoveSession({ ...newMoveSession('free', 'sketches'), sketches });
    setSelectionList([]);
  } else setMoveSession(newMoveSession());
  clearExtraSelection();
  if (hasObjects(moveSession, selection)) beginMoveEdit();
  render(editor.state);
}
// Inside Move: a click arms nothing more than the active field wants.
export function moveCanvasClick(event) {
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
    setMoveSession(null);
    setSelectedKeys([...new Set([...(event.ctrlKey || event.metaKey || event.shiftKey ? selectedKeys : []), faceKey(face)])]);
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
export function newComponentMetadata(feature) {
  const state = editor.state;
  if (feature?.operation !== 'new-component' || state.draftIndex !== null) return {};
  const before = new Set(state.mesh?.bodies.map(({ id }) => id) ?? []);
  const after = state.previewMesh?.bodies.map(({ id }) => id) ?? [];
  const made = after.filter((id) => !before.has(id));
  return made.length ? { metadata: createWithBodies(state.metadata, { parent: 'root', bodies: made }, after).metadata } : {};
}
// Create Copy of components: the copies go into a new component per copied component, in the same Undo step as the copy.
export function moveCopyMetadata(feature) {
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
export function editMove(index) {
  const state = editor.state;
  if (!canOpenEdit() || !isMove(state.features[index])) return;
  setSelectionList([...state.features[index].bodies]);
  setSelectedKeys([]);
  setPreselectKey(null);
  setMoveSession(newMoveSession());
  beginMoveEdit(index);
  render(editor.state);
}
// Selection changed while a Move session is open: keep the draft's bodies (and the default
// pivot, until the user has moved it or the body) in step, or fall back to selecting.
export function syncMoveSelection() {
  if (!moveSession || moveSession.locked) return;
  const objects = hasObjects(moveSession, selection);
  if (moveSession.phase === 'select') { if (objects) beginMoveEdit(); return; }
  if (!objects) {
    gizmo?.cancelDrag();
    const { type, objectType, copy } = moveSession;
    editor.cancel();
    setMoveSession({ ...newMoveSession(type, objectType), copy });
    return;
  }
  moveBase.bodies = moveSession.objectType === 'sketches' ? [] : [...selection];
  if (!moveSession.pivotCustom && isIdentityMove(candidateMove())) moveBase.pivot = moveObjectsCentre(editor.state);
  void editor.preview(candidateMove());
}
// Inside Move with Components as the Move Object, a click on a body (or a Browser component row) adds or removes its component.
export function toggleMoveComponent(component) {
  if (!moveSession || moveSession.locked || moveSession.objectType !== 'components' || !component) return;
  const rows = componentRows(assemblyOf(editor.state.metadata), editor.state.mesh?.bodies.map(({ id }) => id) ?? []);
  const next = moveSession.components.includes(component) ? moveSession.components.filter((id) => id !== component) : [...moveSession.components, component];
  moveSession.components = next;
  setSelectionList([...new Set(next.flatMap((id) => rows.find((row) => row.id === id)?.bodies ?? []))]);
  syncMoveSelection();
  render(editor.state);
}
// Inside Move with Sketch Objects as the Move Object, a click on a sketch curve (or its Browser row) adds or removes the sketch.
export function toggleMoveSketch(sketch) {
  if (!moveSession || moveSession.locked || moveSession.objectType !== 'sketches' || !sketch) return;
  moveSession.sketches = moveSession.sketches.includes(sketch) ? moveSession.sketches.filter((id) => id !== sketch) : [...moveSession.sketches, sketch];
  setSelectionList([]);
  syncMoveSelection();
  render(editor.state);
}
export function installMoveUI() {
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
      setFaceSession(null);
      setSelectionList([]);
      setMoveSession(newMoveSession('free', value));
      render(editor.state);
      return;
    }
    if (!moveSession || moveSession.locked) { render(editor.state); return; }
    gizmo?.cancelDrag();
    const { type, copy } = moveSession;
    // Cancelling the draft re-renders, which ends an edit-phase session: start the new one afterwards.
    setMoveSession(null);
    if (editor.state.draft) editor.cancel();
    setMoveSession({ ...newMoveSession(value === 'faces' ? 'free' : type, value), copy: value === 'sketches' ? false : copy });
    setSelectionList([]);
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
}
