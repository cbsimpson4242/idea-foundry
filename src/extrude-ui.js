// Extrude: the one Extrude panel and its options, the face Extrude (faces pushed out or in, with sketch profiles beside them), the
// empty Extrude waiting for a pick, its Objects field and its instant preview. main.js calls installExtrudeUI() where these
// listeners used to be registered.
import { formatMm } from './box-params.js';
import { assemblyOf, hiddenBodySet } from './component-model.js';
import { featureEqual, resolveFeatures } from './document.js';
import { expressionRecorder, fieldExpression, fieldNumber, fieldText } from './expression-field.js';
import { recordInference, settleInference } from './extrude-infer.js';
import { distanceForDirection, extrusionArrows, heightOnPlane, withOptions } from './extrude-options.js';
import { createExtrudeOptions } from './extrude-panel.js';
import { extrudePickOf, profileSketchesBefore } from './extrude-pick.js';
import { buildFaceExtrudeProxy, buildMixedExtrudeProxy } from './extrude-proxy.js';
import { TARGET_OPERATIONS, targetsText, toggleTarget, withTargets } from './extrude-targets.js';
import { distanceFor, extrudeBodies, extrudeFaceList, isExtrude, mixedFromProfiles, profilePartOf, sameExtrudeFace, withExtrudeProfiles } from './extrude.js';
import { faceKey } from './face-selection.js';
import { frameOf } from './frames.js';
import { committedStep, instantCommand, lastStep, proxyOf } from './instant-command.js';
import { featureProvider, instantPreview } from './instant-preview.js';
import { showPanelMessage } from './messages.js';
import { profileBehindFace } from './profile-face-depth.js';
import { nonZero, rememberedText } from './remembered-values.js';
import { analyzeSketchCached, pickProfiles } from './sketch-profiles.js';
import { featuresBefore } from './timeline-view.js';
import { container } from './app-elements.js';
import { closeMenu, messageField } from './app-hooks.js';
import { assetUI, editor, extrudeSession, faceGizmo, faceGizmoCentre, gizmoField, inspectUI, kernelState, lastPointer, libraryUI, setExtrudeSession, setFaceGizmoCentre, setHighlighted, setNotice, sketchUI, solidAnalysisUI, viewport } from './app-state.js';
import { selectedKeys, setPreselectEdgeKey, setPreselectKey, setSelectedEdgeKeys, setSelectedKeys, setSelectedPlaneId, setSelectionList } from './selection-state.js';
import { canOpenEdit, flatFaceEntry, isFaceValid, selectedFacesForExtrude } from './move-ui.js';
import { renderGizmoField } from './typed-handles.js';
import { extrudeLineText } from './message-routing.js';
import { canStartCommand } from './command-flow-ui.js';
import { bodyName, clearExtraSelection } from './canvas-selection.js';
import { setInput, toNumber } from './primitive-ui.js';
import { cancelAll, confirm } from './command-lifecycle.js';
import { render } from './render.js';
const $ = (selector) => document.querySelector(selector);
export const extrudeButton = $('#tool-extrude');
export const extrudeMenuItem = $('#create-menu-extrude');
const extrudePanel = $('#extrude-panel');
const extrudeProfile = $('#extrude-profile');
export const extrudeDistance = $('#extrude-distance');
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
export const extrudeOptions = createExtrudeOptions({ prefix: 'extrude', panel: extrudePanel, distanceRow: extrudeDistance.closest('.panel-row'), format: formatMm,
  change: (name) => { if (sketchUI?.extrudeOptions) sketchUI.extrudeOptionChanged(name); else faceExtrudeOptionChanged(name); },
  pickingChanged: () => { if (sketchUI?.extrudeOptions) sketchUI.extrudePickingChanged(); else render(editor.state); } });
// The side-2 arrow (Two Sides / Symmetric); side 1 keeps the face gizmo's push arrow.
export let extrudeGizmo2 = null;
export function setExtrudeGizmo2(value) { extrudeGizmo2 = value; }
export let extrudeGizmo2State = null;
export function setExtrudeGizmo2State(value) { extrudeGizmo2State = value; }
const DEFAULT_EXTRUDE = 10;
export const UNIT = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
// Extrude (one flat face pushed out or in as a prism): { body, plane, pivot, operation, texts, drag }.
// The draft in the editor is the extrude feature; it reuses the face gizmo's push arrow. Its drag snaps the distance to the
// zoom-adaptive step (drag-snap.js), which spans a few screen pixels at the face, so a 10 mm face cannot jump straight to 60 mm.
// The Extrude's Objects field (participating bodies, extrude-targets.js) takes canvas and Browser body clicks while it is active.
export let extrudeObjectsPicking = false;
export function setExtrudeObjectsPicking(value) { extrudeObjectsPicking = value; }
// The model a sketch-profile Extrude picked a face on while it hands over to the face Extrude (extrudeFaceIntoProfiles): it stays
// the body pick mesh through the renders in between, when neither Extrude is open, so the face Extrude finds it built.
export let extrudeHandoverPick = null;
export function setExtrudeHandoverPick(value) { extrudeHandoverPick = value; }
// The open Extrude's participating bodies, face or sketch-profile alike: { targets (null: every body, a step made before the list
// existed), operation, auto (still the default) }, or null when no Extrude is open.
export const extrudeTargetsOf = () => sketchUI?.extrudeTargets ?? (extrudeSession ? { targets: extrudeSession.targets, operation: extrudeSession.operation, auto: extrudeSession.autoTargets } : null);
// The model before the open Extrude, whose bodies Objects can name.
const extrudeObjectsMesh = () => (sketchUI?.extrudeTargets ? sketchUI.extrudeInputMesh : extrudeSession?.inputMesh) ?? null;
// A body clicked for Objects: added, or removed when it is listed (the list is then the user's own). A body the model before the
// step does not have is refused with a note.
export function toggleExtrudeObject(id) {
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
export let extrudeEmpty = null;
export function setExtrudeEmpty(value) { extrudeEmpty = value; }
let extrudeInputSerial = 0; // tells one face Extrude's frozen input mesh from the next, for the face tint
// Face Extrude (extrude-proxy.js): a push of the faces when their walls run along the normal, else the prism drawn over the model.
export const extrudeCommand = instantCommand({
  instant: (state) => extrudeInstant(state),
  candidate: () => {
    if (!extrudeSession || editor.state.draft?.type !== 'extrude' || extrudeOptions.picking) return null;
    const feature = candidateExtrude();
    return isFaceValid(feature) ? feature : null;
  },
  ready: () => Boolean(extrudeSession) && !extrudeSession.confirming && editor.state.draft?.type === 'extrude' && !editor.state.pending,
  preview: () => previewFaceExtrude(),
});
export function extrudeInstant(state) {
  if (!extrudeSession || state.draft?.type !== 'extrude' || extrudeOptions.picking) return null;
  const candidate = candidateExtrude();
  return instantPreview({ provider: featureProvider({ kind: 'extrude', candidate: isFaceValid(candidate) ? candidate : null, base: lastStep(state) ? extrudeSession.inputMesh ?? null : null,
    committed: committedStep(state), equal: featureEqual, build: proxyOf(extrudeSession.profiles.length ? (mesh, feature) => {
      const source = extrudeProfileSource(extrudeSession);
      return source ? buildMixedExtrudeProxy(mesh, feature, source) : null;
    } : buildFaceExtrudeProxy) }), state, memo: extrudeCommand.memo });
}
export const candidateExtrude = () => {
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
export const extrudeAnchor = (session = extrudeSession) => session.handle ?? { pivot: session.pivot, plane: session.plane };
// A plain face Extrude's distance points the way its operation does (Join out, Cut in: extrude.js distanceFor).
function distanceFollowsOperation() {
  const value = toNumber(extrudeSession.texts.distance);
  if (plainFaceExtrude() && Number.isFinite(value) && value !== 0 && distanceFor(extrudeSession.operation, value) !== value) extrudeSession.texts.distance = formatMm(distanceFor(extrudeSession.operation, value));
}
// Fusion flips Join and Cut with the sign of the distance; so does this.
export function followSign() {
  if (!plainFaceExtrude()) return;
  const value = toNumber(extrudeSession.texts.distance);
  if (!Number.isFinite(value) || value === 0) return;
  if (extrudeSession.operation === 'join' && value < 0) extrudeSession.operation = 'cut';
  else if (extrudeSession.operation === 'cut' && value > 0) extrudeSession.operation = 'join';
}
// What the empty Extrude asks for (the pointer's prompt, the panel and the status line).
export const EXTRUDE_EMPTY_PROMPT = 'Select a closed sketch profile or a flat face to extrude';
// The one Extrude panel, for every kind of pick: its Profile chip says what is picked (data-pick: none, profiles, curves or faces) and
// × clears it; with nothing picked only the chip and its prompt show. A sketch-profile Extrude fills its fields itself (sketch-ui.js);
// a face Extrude's side-1 push arrow is the face gizmo without the tilt arcs, side 2 has its own arrow.
export function renderExtrude(state, { unavailable, extrudingEdit, historical = false }) {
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
  if (extrudeEmpty) setNotice(extrudeEmptyStatus());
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
  setFaceGizmoCentre(extrudeSession.arrow ? at(extrudeSession.arrow.height) : shown ? null : faceGizmoCentre ?? [...anchor.pivot]);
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
export function previewFaceExtrude() {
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
export const settleInferredObjects = (session) => settleInference(session, {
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
export function extrudePickSession() {
  const profile = sketchUI?.extrudeOptions;
  if (profile?.picking) return { options: profile, mesh: sketchUI.extrudeInputMesh };
  if (extrudeSession && extrudeOptions.picking) return { options: extrudeOptions, mesh: extrudeSession.inputMesh };
  return null;
}
// A click on an origin plane, a construction plane or an exact face of the model before the extrude.
export function pickExtrudeObject(event) {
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
export function extrudeFaceRecords(session) {
  const faces = session?.inputMesh?.faces ?? [];
  return extrudeFaceList(session ?? {}).flatMap((entry) => faces.filter((face) => face.body === entry.body &&
    (entry.faceRef ? face.index === entry.faceRef.index : JSON.stringify(face.plane) === JSON.stringify(entry.plane))));
}
// A face Extrude pre-selects the face under the pointer on the model before it; over a sketch profile it takes (`data-mix`), only when a
// click there would take the face (extrudeFaceFirst). `event`: a pointer event, or its position, target and Shift.
export function extrudeHoverAt(event) {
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
export const extrudeHoverRecord = (session) => (session?.hover && session.inputMesh ? session.inputMesh.faces.find((face) => face.body === session.hover.body && face.index === session.hover.index) ?? null : null);
// Inside a face Extrude a click on a flat face of the model before the extrude adds it to the extrude, or removes it again
// (the last face stays). Removing the first face moves the gizmo to the next one.
// A face clicked before the model the Extrude picks on (the model before the step, editor.inputMesh) has come: nothing can be
// picked yet, and the panel's line says so (a click on empty space still changes nothing). A click during a commit is not
// answered here: the status line says the Extrude is being confirmed, and the panel closes with it.
const EXTRUDE_INPUT_LOADING = 'The model before this Extrude is still loading: click the face again in a moment.';
export function extrudePickFace(event) {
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
    setFaceGizmoCentre(null);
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
export function extrudeToggleProfile(sketchId, key) {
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
    if (session.handle) { session.handle = null; session.shown = null; setFaceGizmoCentre(null); }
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
export function extrudeFaceFirst(event, plane = null) {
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
export function extrudeFaceIntoProfiles(event) {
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
  setExtrudeSession(null);
  extrudeCommand.end();
  editor.cancel();
  // Objects still the default: the profile Extrude works them out again (the shown bodies its profiles reach).
  if (session.autoTargets) delete feature.targets;
  if (!sketchUI?.continueExtrusion(feature, index, { explicitOperation: true, autoTargets: session.autoTargets })) render(editor.state);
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
  setExtrudeSession({ faceRef: initial.faceRef ? structuredClone(initial.faceRef) : undefined, body: initial.body, plane: initial.plane, pivot: [...initial.pivot], extraFaces: structuredClone(initial.extraFaces ?? []), sketch: initial.sketch ?? null, profiles: [...(initial.profiles ?? [])], handle: carried?.handle ?? null, hover: null, notice: '', operation: initial.operation, targets, autoTargets: carried ? carried.autoTargets : index === null, texts: { distance: fieldText(initial, 'distance', formatMm) }, drag: null, inputMesh: carried?.inputMesh ?? null, shown: null, arrow: null, arrow2: null });
  extrudeOptions.load(initial);
  setSelectedKeys([]);
  setPreselectKey(null);
  setSelectionList([]);
  setNotice('');
  setFaceGizmoCentre(null);
  // A hand-over keeps the session through the publish of editor.begin (render), whose draft is the stored step as it was (a
  // sketch-profile Extrude when one gained a face), and replaces that draft with the mixed candidate at once.
  if (carried) extrudeSession.handover = true;
  if (!editor.begin(index === null ? initial : null, index)) setExtrudeSession(null);
  else if (carried && extrudeSession) {
    previewFaceExtrude();
    extrudeSession.handover = false;
    // (editor.preview takes the candidate as the draft before anything can refuse it; should it not, no draft is left orphaned.)
    if (editor.state.draft?.type !== 'extrude') { setExtrudeSession(null); extrudeCommand.end(); editor.cancel(); }
  }
  setHighlighted(undefined);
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
export function startExtrude() {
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
  setSelectedKeys([]);
  setPreselectKey(null);
  setSelectionList([]);
  setSelectedEdgeKeys([]);
  setPreselectEdgeKey(null);
  setSelectedPlaneId(null);
  clearExtraSelection();
  sketchUI?.clearProfileSelection();
  extrudeOptions.load({ distance: DEFAULT_EXTRUDE });
  extrudeEmpty = { notice: problem || sketchUI?.extrudeHint() || '' };
  setNotice('');
  setHighlighted(undefined);
  render(editor.state);
  container.focus({ preventScroll: true });
}
// The status line while it waits (shown as the notice, which the status line falls back to with no draft).
// What it expects next; why a selection cannot be used is the panel's to say (messages.js), not repeated here.
const extrudeEmptyStatus = () => `Extrude · ${EXTRUDE_EMPTY_PROMPT.toLowerCase().replace(/ to extrude$/, '')} · Esc: Cancel`;
function endEmptyExtrude() {
  extrudeEmpty = null;
  setNotice('');
  setPreselectKey(null);
}
export function extrudeEmptyFace(event) {
  if (!extrudeEmpty || editor.state.pending || kernelState !== 'ready') return;
  const face = viewport.pickFace(event.clientX, event.clientY);
  if (!face) return;
  if (!face.plane) { extrudeEmpty.notice = 'Only flat faces can be extruded.'; render(editor.state); return; }
  endEmptyExtrude();
  setSelectedKeys([faceKey(face)]);
  const picked = selectedFacesForExtrude(editor.state);
  if (!picked.face) { setSelectedKeys([]); beginEmptyExtrude(picked.problem ?? ''); return; }
  beginExtrude(null, { type: 'extrude', ...picked.face, distance: DEFAULT_EXTRUDE, operation: 'join' });
}
export function extrudeEmptyProfile(sketch, key) {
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
    setExtrudeSession(null);
    extrudeCommand.end();
    if (state.draft) editor.cancel();
  } else return;
  beginEmptyExtrude();
}
export function editExtrude(index) {
  if (!canOpenEdit() || !isExtrude(editor.state.features[index])) return;
  beginExtrude(index, editor.state.features[index]);
}
export function installExtrudeUI() {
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
}
