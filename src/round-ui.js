// Fillet and Chamfer (the round command): its panel, the edges it rounds and their handles, the auto-invoked Fillet of an edge
// selection, the size search of a drag, and its instant preview. main.js calls installRoundUI() where its listeners used to be
// registered.
import { viewPreferences } from './remembered-values.js';
import { timelinePositionOf } from './timeline-view.js';
import { showPanelMessage } from './messages.js';
import { selectedComponentIds, selectedEdgeKeys, selectedKeys, selectedPlaneId, selectedSketchKeys, selectedVertexKeys, selection, setPreselectEdgeKey, setPreselectKey, setSelectedKeys, setSelectionList } from './selection-state.js';
import { selectableEdges } from './selection.js';
import { roundKindSwitch } from './round-drag.js';
import { roundInstantProvider } from './round-proxy.js';
import { resolveSelection } from './face-selection.js';
import { refreshEdgeRefs } from './topology-names.js';
import { nearestOnEdge, roundHandleSpecs, roundShowsPair } from './round-handle.js';
import { isRound, validateFeature } from './document.js';
import { heldSize, limitFor, limitSettled, limitVerified, nextLimitProbe, recordLimit, refusesLarger } from './round-limit.js';
import { formatMm } from './box-params.js';
import { expressionRecorder } from './expression-field.js';
import { createExactPacer, createProxyMemo, instantPreview } from './instant-preview.js';
import { container, status } from './app-elements.js';
import { changedRoundTexts, roundStartSize, roundTexts, roundTouched, smallerRoundStart, startedRoundTexts } from './round-start.js';
import { messageField, relativePoint } from './app-hooks.js';
import { assetUI, combineSession, editor, extrudeSession, faceSession, gizmoField, inspectUI, kernelState, lastPointer, libraryUI, modifyUI, moveSession, planeSession, roundSession, setHighlighted, setNotice, setPressPullArmed, setRoundSession, sketchUI, solidAnalysisUI, splitUI, viewportError, viewport } from './app-state.js';
import { MIN_ROUND_SIZE, chamferTypeOf, edgeKey, edgeMatches, radiusTypeOf, roundEqual } from './round.js';
import { DRAG_SETTLE_MS, renderInDrag, scheduleDragRender } from './drag-frames.js';
import { AUTO_FILLET_PREFERENCE, autoFilletEdges, roundSessionKey, selectionKey, splitTypedSign } from './round-auto.js';
import { renderGizmoField } from './typed-handles.js';
import { noteInPanel, refuse, roundLineText } from './message-routing.js';
import { selectionAllowed } from './canvas-selection.js';
import { editable } from './keyboard-shortcuts.js';
import { current, setInput, toNumber } from './primitive-ui.js';
import { cancelAll, confirmAndRefocus, confirm } from './command-lifecycle.js';
import { render } from './render.js';
import { mapRecords } from './instance-edit.js';
import { placementEdits } from './instance-edit-ui.js';
const $ = (selector) => document.querySelector(selector);
const roundError = $('#round-error');
// Not named *-note or *-error: the command-flow notice takes the first such line of the open panel.
const roundRemark = $('#round-remark');
export const roundButton = $('#tool-round');
const roundPanel = $('#round-panel');
const roundTitle = $('#round-title');
const roundEdgesText = $('#round-edges');
const roundSizeLabel = $('#round-size-label');
export const roundSize = $('#round-size');
const roundSizeLabel2 = $('#round-size2-label');
export const roundSize2 = $('#round-size2');
const roundOk = $('#round-ok');
const roundCancel = $('#round-cancel');
const roundKindButtons = [...roundPanel.querySelectorAll('[data-round-kind]')];
const roundLink = $('#round-link');
const roundSize2Row = $('#round-size2-row');
export const roundEnd = $('#round-end');
const roundEndRow = $('#round-end-row');
export const roundAngle = $('#round-angle');
const roundAngleRow = $('#round-angle-row');
const roundRadiusType = $('#round-radius-type');
const roundRadiusRow = $('#round-radius-row');
const roundChamferType = $('#round-chamfer-type');
const roundChamferRow = $('#round-chamfer-row');
const roundCornerRow = $('#round-corner-row');
const roundChain = $('#round-chain');
const roundSetsHost = $('#round-sets');
const roundAddSet = $('#round-add-set');
// Fillet / chamfer. Edges are selected like faces (by key, so they survive re-tessellation);
// the two handles beside the first one start a round session whose draft is the `round` feature.
// roundSession: { body, edges, kind, frames, texts: { a, b, end, angle }, touched: { a, b, end }, auto, points, drag: null | 'a' | 'b' }
// (`auto`: the size is still the start size, round-start.js; further edge sets in `extra` have the same fields).
// Auto-invoke Fillet (round-auto.js), as in Plasticity: an edge selection arms Fillet (its panel and handle) while clicks keep
// selecting. `armedEdges`: the edge records it is armed with at the last render, or null. `autoFilletDismissed`: the selection Esc
// (or a Fillet that ended without OK) put it away for. `lastEdgeClick`: { key, point, tangent }, where the last edge was clicked
// (round-handle.js nearestOnEdge), so the handle comes up there.
export let autoFillet = viewPreferences.get(AUTO_FILLET_PREFERENCE, true, (value) => typeof value === 'boolean');
export function setAutoFillet(value) { autoFillet = value; }
export let armedEdges = null;
export function setArmedEdges(value) { armedEdges = value; }
export let autoFilletDismissed = null;
export function setAutoFilletDismissed(value) { autoFilletDismissed = value; }
export let lastEdgeClick = null;
export function setLastEdgeClick(value) { lastEdgeClick = value; }
// The round session's instant preview (instant-preview.js, round-proxy.js): while the exact preview of the sizes on the handles is
// not on screen, the model before the round is drawn with the round's corner regions cut away and its new faces drawn in, at once
// for every pointer event and typed size. A handle drag asks for the exact build when the pointer rests and when it lets go
// (roundPacer); a typed size asks at once. OK always commits the exact OpenCascade result.
export const roundProxyMemo = createProxyMemo();
export const roundPacer = createExactPacer({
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
export function roundInstant(state) {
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
export let roundGizmo;
export function setRoundGizmo(value) { roundGizmo = value; }
export let roundGizmoState = { handles: [], kind: 'fillet', disabled: false };
export function setRoundGizmoState(value) { roundGizmoState = value; }
// ---- Fillet and chamfer ---------------------------------------------------------
// Click an edge and two handles appear beside it, one along each of the faces that meet there. Drag
// either to round the edge; the panel mirrors them (Fillet or Chamfer, and the two sizes), and the
// result is one `round` timeline feature.
export const selectedEdgeRecords = (mesh) => {
  const byKey = new Map(selectableEdges(mesh).map((edge) => [edge.key, edge]));
  return selectedEdgeKeys.filter((key) => byKey.has(key)).map((key) => byKey.get(key));
};
// Edges picked on a placement of a component are rounded on its definition, so every placement is (instance-edit.js, docs/INSTANCES.md
// A2): each record of an instance becomes the definition's record of the same edge, from `list` (the records the pick was made in,
// on `mesh`). -> { records } or { problem } (the edge could not be matched: never another edge).
export const roundTargetEdges = (records, mesh, list = mesh?.edges ?? []) => {
  const edits = placementEdits(mesh);
  return mapRecords(records, (record) => edits.edge(record, list), (record) => record.key);
};
// The selected edges, as roundTargetEdges gives them.
export const selectedRoundEdges = (mesh) => roundTargetEdges(selectedEdgeRecords(mesh), mesh, selectableEdges(mesh));
// A round has two sizes, one along each of the two faces that meet at the edge, each with its own handle:
// A on the face that leaves the edge more horizontally, B on the other. Edge records (and, once the round
// is made, `mesh.roundFrames`) say which way each face runs (`u`) and how far a fillet radius reaches along
// it per mm (`k`; a chamfer distance is measured along the face as it is). Until B is set on its own it
// follows A, so a first drag makes the familiar equal round; equal sizes are saved as a plain round.
// An edge reference keeps the edge's persistent name (topology-names.js) when the kernel gave it one, so the round still finds the
// edge after an earlier step moves it.
const edgeReferenceOf = ({ a, m, b, d, name }) => ({ a, m, b, d, ...(name ? { name: structuredClone(name) } : {}) });
export const roundFromEdges = (records, kind = 'fillet') => ({
  type: 'round', body: records[0].body, edges: records.map(edgeReferenceOf), kind, size: 0,
});
export const frameOfRecord = (record) => (Array.isArray(record?.u) && record.u.length === 2 ? { u: record.u, k: Number.isFinite(record.k) && record.k > 0 ? record.k : 1, ...(typeof record.convex === 'boolean' ? { convex: record.convex } : {}) } : null);
// The edge set being edited: set 1 is the session itself, further sets live in `session.extra` (each { edges, frames, points,
// texts, touched }). Handles, size fields and canvas picks act on the active set.
export const activeRoundSet = (session) => (session.active ? session.extra[session.active - 1] : session);
export const roundSetsOf = (session) => [session, ...(session.extra ?? [])];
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
export const candidateRound = () => roundOfSession(roundSession, editor.state.draft.id);
export function isRoundValid(session) {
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
export const roundPairShown = (session) => session.dragPair ?? roundShowsPair(session, activeRoundSet(session).texts, (a, b) => {
  const x = toNumber(a), y = toNumber(b);
  return Number.isFinite(x) && Number.isFinite(y) ? Math.abs(x - y) < 1e-9 : String(a ?? '').trim() === String(b ?? '').trim();
}, activeRoundSet(session).touched?.b === true || session.fieldHandle === 'b');
// What a handle drag needs to remember from its press to switch Fillet <-> Chamfer through zero and back (switchRoundKind).
export const roundDragStart = (session) => ({
  kind: session.kind, chamferType: session.chamferType,
  // Every set's two sizes were the same (or B was not shown): a chamfer made from it is Equal Distance.
  equal: !roundShowsB(session) || roundSetsOf(session).every((set) => set.texts.b.trim() === set.texts.a.trim()),
});
// A handle dragged through zero turns the round into the other kind (round-drag.js roundKindSwitch says what is kept). The kind
// is part of the open session, so OK commits it with the sizes in one Undo step and Esc discards it.
export function switchRoundKind(session, kind, dragged) {
  const next = roundKindSwitch(session, session.dragStart ?? roundDragStart(session), kind, dragged);
  if (next.follow) for (const set of roundSetsOf(session)) { set.texts.b = set.texts.a; set.touched.b = false; }
  Object.assign(session, { kind: next.kind, chamferType: next.chamferType, radiusType: next.radiusType });
}
// Which size fields a set shows for the session's options: B only for two sizes; the end radius for Variable; the angle for
// Distance and Angle.
export const roundShowsB = (session) => (session.kind === 'chamfer' ? session.chamferType === 'two' : session.radiusType === 'constant');
// The edges an edge selection arms Fillet with (round-auto.js), or null. A dismissal holds only while the selection it was made
// for stays the same: any change to it (a click, a box, a clear) arms Fillet again.
export function armedFillet(shownEdges) {
  const keys = selectedEdgeKeys;
  if (autoFilletDismissed !== null && autoFilletDismissed !== selectionKey(keys)) autoFilletDismissed = null;
  const others = selection.length + selectedKeys.length + selectedVertexKeys.length + selectedSketchKeys.length + selectedComponentIds.length + (selectedPlaneId ? 1 : 0) + (sketchUI?.selectedProfile ? 1 : 0);
  const idle = !sketchUI?.active && !roundSession && kernelState === 'ready' && !viewportError;
  const edges = autoFilletEdges({ enabled: autoFillet, idle, edges: shownEdges.filter(Boolean), others, dismissed: autoFilletDismissed });
  if (!edges) return null;
  // Edges of a placement arm the Fillet of the definition's edges (its handle stands there); edges that cannot be matched arm nothing.
  const mapped = roundTargetEdges(edges, editor.state.mesh, selectableEdges(editor.state.mesh));
  return mapped.problem ? null : mapped.records;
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
// The edges the idle handles of an edge selection stand on: those of an armed Fillet, else the selection's own edges (of one body, all
// roundable) mapped onto the definition when they are a placement's; null when there are none.
function idleRoundEdges(shownEdges) {
  if (armedEdges) return armedEdges;
  if (!shownEdges.length || !shownEdges.every((edge) => edge && edge.roundable !== false) || new Set(shownEdges.map((edge) => edge.body)).size !== 1) return null;
  const mapped = roundTargetEdges(shownEdges, editor.state.mesh, selectableEdges(editor.state.mesh));
  return mapped.problem ? null : mapped.records;
}
export function renderRound(state, { unavailable, rounding, shownEdges }) {
  const armed = !rounding && armedEdges ? armedRoundView(armedEdges) : null;
  const session = rounding ? roundSession : armed;
  roundPanel.hidden = !session;
  roundPanel.toggleAttribute('data-armed', Boolean(armed));
  const kind = session?.kind ?? 'fillet';
  roundPanel.dataset.kind = kind;
  const fields = [['a', roundSizeLabel, roundSize], ['b', roundSizeLabel2, roundSize2]];
  const locked = !session || state.pending || unavailable;
  roundLink.hidden = !session || kind !== 'fillet' || session.radiusType !== 'constant';
  if (!roundLink.hidden) {
    const linked = !activeRoundSet(session).touched.b;
    roundLink.disabled = locked || Boolean(session.drag);
    roundLink.setAttribute('aria-pressed', String(linked));
    roundLink.setAttribute('aria-label', 'Link fillet radii');
    roundLink.title = linked ? 'Unlink radii to adjust A and B independently' : 'Link radii using Radius A';
  }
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
  const instant = rounding ? roundInstant(state) : null;
  const notes = rounding && !state.error && !state.previewPending && !instant ? onScreen?.roundNotes?.[state.draft?.id] : null;
  const cliff = notes?.includes('cliff');
  const rim = instant?.proxy.rimHeld || notes?.includes('rim');
  roundRemark.hidden = !cliff && !rim;
  roundRemark.textContent = rim ? 'Rim held · increasing the radius fills out the blend without moving past the edge.' : cliff ? 'Past the end of a face beside the edge, this fillet ends in a sharp edge (it does not roll on over the next face).' : '';
  // The handles: by the first edge of the active set of the open session, or of the idle edge selection; where that edge was
  // clicked when it was (as in Plasticity), else at its midpoint.
  const idle = rounding ? null : idleRoundEdges(shownEdges);
  if (rounding) {
    const set = activeRoundSet(roundSession);
    const held = roundSession.held && roundSession.held.size !== null ? { handle: roundSession.limitHandle, verified: limitVerified(roundSession.limit, roundSession.held.wanted) } : null;
    roundGizmoState = { handles: roundHandles(set.edges, set.frames, kind, set.texts, roundPairShown(roundSession), held, roundPlace(roundSession, set)), kind, disabled: state.pending || unavailable, fieldAt: roundSession.fieldHandle ?? null };
  } else if (idle) {
    const at = lastEdgeClick ? idle.findIndex((edge) => edge.key === lastEdgeClick.key) : -1;
    const edges = at > 0 ? [idle[at]] : [idle[0]];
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
export function beginRound(index, initial, points, frames = null, inputMesh = null, { start = true, armed = false, place = null } = {}) {
  const made = Boolean(initial.size);
  const fresh = index === null && !made;
  const lines = (edges) => edges.filter((edge) => edge.a.some((value, axis) => value !== edge.b[axis])).map((edge) => [...edge.a, ...edge.b]);
  setRoundSession({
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
  });
  // A new round opens at the start size for its edges (round-start.js), never at the size of an earlier round.
  if (fresh && start) applyRoundStart(roundSession, roundSession);
  setPreselectKey(null);
  setPreselectEdgeKey(null);
  setSelectionList([]);
  setNotice('');
  setPressPullArmed(false);
  const started = roundSession;
  if (!editor.begin(index === null ? initial : null, index)) setRoundSession(null);
  else if (fresh && start && isRoundValid(started)) previewRoundStart(started);
  else if (!started.inputMesh) void editor.inputMesh().then((mesh) => {
    if (roundSession !== started || !mesh) return;
    started.inputMesh = mesh;
    // Edges found again where they are now make a new candidate: its exact preview is asked for at once, as for a typed size (the
    // preview on screen, if any, is of the edges as stored, and the instant preview would otherwise stand in for it indefinitely).
    if (refreshRoundEdges(started, mesh)) roundExact();
    render(editor.state);
  });
  setHighlighted(undefined);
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
export function editRound(index) {
  const state = editor.state;
  const feature = state.features[index];
  if (sketchUI?.active || !isRound(feature) || kernelState !== 'ready' || state.pending || state.draft || current().state.phase !== 'idle' || moveSession || faceSession || extrudeSession || combineSession || splitUI?.active || modifyUI?.active || planeSession || inspectUI?.active || solidAnalysisUI?.active || assetUI?.active || libraryUI?.active) return;
  const lines = feature.edges.filter((edge) => edge.a.some((value, axis) => value !== edge.b[axis])).map((edge) => [...edge.a, ...edge.b]);
  const frames = state.mesh?.roundFrames?.[feature.id];
  beginRound(index, feature, lines, feature.edges.map((_, at) => frameOfRecord(frames?.[at])));
}
// Fillet (F, ribbon, Modify menu) and Chamfer: open the round session for the selected edges at once. Selected faces give all
// their edges, a selected body all of its edges (Fusion's face and body selection for Fillet/Chamfer).
export function startRound(kind = 'fillet') {
  const state = editor.state;
  if (sketchUI?.active || kernelState !== 'ready' || state.pending || state.draft || current().state.phase !== 'idle' || moveSession || faceSession || extrudeSession || roundSession || combineSession || splitUI?.active || modifyUI?.active || planeSession || inspectUI?.active || solidAnalysisUI?.active || assetUI?.active || libraryUI?.active) return;
  let picked = selectedEdgeRecords(state.mesh), list = selectableEdges(state.mesh);
  if (!picked.length && (selectedKeys.length || selection.length)) {
    const roundable = state.mesh?.edges ?? [];
    const faces = resolveSelection(selectedKeys, state.mesh?.faces ?? []);
    picked = faces.length ? roundable.filter((edge) => faces.some((face) => face.body === edge.body && edge.faces?.includes(face.index))) : roundable.filter((edge) => edge.body === selection[0]);
    list = roundable;
  }
  const word = kind === 'chamfer' ? 'Chamfer' : 'Fillet';
  // Picked on a placement: the definition's edges (every placement is rounded).
  const mapped = roundTargetEdges(picked, state.mesh, list);
  if (mapped.problem) { refuse(`${word} · ${mapped.problem}`); return; }
  picked = mapped.records;
  if (!picked.length) {
    // Nothing selected: the command opens empty and waits for edges (clicked on the model: an edge, a face's edges, a body's), as
    // Shell does; the first edge picked decides the body.
    setSelectedKeys([]);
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
  setSelectedKeys([]);
  beginRound(null, roundFromEdges(picked, kind), picked.map((edge) => edge.points), picked.map(frameOfRecord), null, { place: clickedPlace(picked) });
}
// Where one of `records` was last clicked, for the handle (null: none of them was).
export const clickedPlace = (records) => (lastEdgeClick && records.some((edge) => edge.key === lastEdgeClick.key) ? lastEdgeClick : null);
// An armed Fillet becomes the Fillet session when something is set: the handle is pressed, D / C / A / T is pressed, or the panel
// is used. It opens with no size (the handle starts from zero, as it is drawn) and the handle where the edge was clicked.
export function startAutoRound() {
  if (roundSession || !armedEdges) return false;
  const picked = armedEdges;
  if (!selectionAllowed(editor.state)) return false;
  beginRound(null, roundFromEdges(picked), picked.map((edge) => edge.points), picked.map(frameOfRecord), null, { start: false, armed: true, place: clickedPlace(picked) });
  return Boolean(roundSession);
}
// The D / C / A / T keys of a Fillet (round-auto.js roundSessionKey), in its session or while it is armed; and, while a value
// follows the pointer, Enter (fixes it, as Plasticity's Enter does) and a digit (fixes it and types into the handle's field).
// Esc is not taken: it cancels the session as everywhere. -> true when the key was the Fillet's.
export function roundKey(event) {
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
  for (const item of roundSetsOf(roundSession)) { item.texts.b = item.texts.a; item.touched.b = false; item.lockRadii = false; }
  roundSession.fieldHandle = 'a';
  if (mode === 'chamfer') Object.assign(roundSession, { kind: 'chamfer', chamferType: roundSession.chamferType === 'angle' ? 'angle' : 'equal' });
  else roundSession.kind = 'fillet';
  render(editor.state);
  roundGizmo.follow('a', { ...at, mode });
}
// A right click (a press and release that does not move) accepts the open Fillet, as in Plasticity; with no size at all it ends it
// with nothing made, and a size that is not valid shows why, as OK does.
export function roundRightClick() {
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
export function edgeClickAt(record, at) {
  const hit = record ? nearestOnEdge(record.points, (point) => viewport.project(point), at) : null;
  return hit ? { key: record.key, point: hit.point, tangent: hit.tangent } : null;
}
export function dismissArmedFillet() {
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
export function setRoundSize(id, text, { live = false, both = false } = {}) {
  if (!roundSession || !editor.state.draft || editor.state.pending) return;
  const set = activeRoundSet(roundSession);
  // Direct B entry still splits a fresh fillet. After an explicit link either
  // field drives both until the chain is opened again.
  if (roundSession.kind === 'fillet' && roundSession.radiusType === 'constant' && set.lockRadii && !set.touched.b) {
    if (id === 'b') id = 'a';
    both = true;
  }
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
export function roundLimitKey(session, handle) {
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
export function roundHeldNote(session) {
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
  setNotice('');
  refreshRoundStart();
}
export function roundPickAt(event) {
  if (!roundSession || !editor.state.draft || editor.state.pending || !roundSession.inputMesh) return;
  const open = roundSetsOf(roundSession).every((item) => !item.edges.length);
  const mesh = roundSession.inputMesh, edits = placementEdits(mesh);
  // The session's body and its placements: an edge picked on a placement is the definition's (roundTargetEdges).
  const ofSession = (body) => body === roundSession.body || edits.definitionOf(body) === roundSession.body;
  const records = (mesh.edges ?? []).filter((edge) => open || ofSession(edge.body));
  const picked = records.length ? viewport.pickInspectEdge(records, event.clientX, event.clientY, 7) : null;
  const mapped = picked ? roundTargetEdges([picked], mesh) : null;
  if (mapped?.problem) { noteInPanel('round', `Fillet / Chamfer · ${mapped.problem}`); return; }
  const edge = mapped?.records[0] ?? null;
  if (edge) {
    // An edge added by a click takes the handle, at the point clicked.
    const set = activeRoundSet(roundSession);
    const adding = !set.edges.some((item) => edgeKey(roundSession.body || edge.body, item.a, item.m, item.b) === edge.key);
    // (Picked on a placement: the handle stands on the definition's edge, at its midpoint.)
    const place = adding && edge === picked ? edgeClickAt(edge, relativePoint(event)) : null;
    roundToggleEdges([edge]);
    if (place && roundSession) { roundSession.place = place; render(editor.state); }
    return;
  }
  const face = viewport.pickInputFace(event.clientX, event.clientY);
  if (!face) return;
  const faceEdges = roundTargetEdges(records.filter((item) => item.faces?.includes(face.index) && face.body === item.body), mesh);
  if (faceEdges.problem) { noteInPanel('round', `Fillet / Chamfer · ${faceEdges.problem}`); return; }
  roundToggleEdges(faceEdges.records);
}
export function roundPickBody(id) {
  if (!roundSession || !editor.state.draft || editor.state.pending || !roundSession.inputMesh) return;
  // A placement's Browser row: every edge of its definition.
  const target = placementEdits(roundSession.inputMesh).body(id);
  roundToggleEdges((roundSession.inputMesh.edges ?? []).filter((edge) => edge.body === target));
}
export function installRoundUI() {
  roundButton.addEventListener('click', () => startRound());
  roundOk.addEventListener('click', () => { void confirm(); });
  // Cancel of an armed Fillet puts it away and keeps the selection, as Esc does.
  roundCancel.addEventListener('click', () => { if (!roundSession && armedEdges) { dismissArmedFillet(); return; } cancelAll(); });
  // With the one bisector handle shown (equal sizes), Radius / Distance A is the size of both sides, as the handle is.
  roundLink.addEventListener('click', () => {
    if (!roundLive() || roundSession.drag || roundLink.hidden) return;
    const set = activeRoundSet(roundSession);
    const link = set.touched.b;
    set.touched.b = !link;
    set.lockRadii = link;
    if (link) set.texts.b = set.texts.a;
    roundSession.fieldHandle = 'a';
    roundSession.limit = null;
    roundPacer.cancel();
    refreshRound();
    render(editor.state);
  });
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
    setNotice('Fillet / Chamfer · click edges or faces for the new edge set');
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
}
