// Typed handles: the pill and field at the gizmo handle last used (gizmo-field.js), as panel fields; see the comment below.
import { planeGizmo, planeToolState, planeValue } from './construction-ui.js';
import { isConstruction } from './construction.js';
import { fieldNumber } from './expression-field.js';
import { extrudeAnchor, extrudeDistance, extrudeOptions } from './extrude-ui.js';
import { handleAxes } from './face-gizmo-layout.js';
import { frameOf } from './frames.js';
import { formatFieldValue, parseFieldText } from './gizmo-field.js';
import { isWorldAxes } from './move-refs.js';
import { TAB_HANDLES, componentKey, handleComponents, turnedPose, turnedTexts, usesFreeTransform } from './move-session.js';
import { candidateMove, faceInputs, moveInputs } from './move-ui.js';
import { activeRoundSet, roundGizmo, roundGizmoState, roundPairShown, roundShowsB, roundSize, roundSize2 } from './round-ui.js';
import { shellGizmo, shellGizmoState, shellInside, shellOutside } from './shell-ui.js';
import { ringOrder, takesTyping } from './typed-focus.js';
import { POSITION, positionInputs } from './app-elements.js';
import { render } from './app-hooks.js';
import { createUI, editor, extrudeSession, faceGizmo, faceSession, gizmo, gizmoField, historicalEdit, kernelState, moveSession, planeSession, positionDrag, positionTexts, positionable, roundSession, shellSession, viewportError } from './app-state.js';
const $ = (selector) => document.querySelector(selector);
// Typed handles (gizmo-field.js): the pill, then field, at the Move gizmo handle last used, a view of that handle's panel fields.
// A Move keeps its handle in `moveSession.fieldHandle`; `positionFieldHandle` is the one of a new primitive being positioned.
// `turnedFieldEdit` ({ key, base }) is the pose a field along turned Set Pivot axes started from while it is typed in.
// The command sessions whose field has opened by itself (openGizmoField): once per session.
const openedGizmoFields = new WeakSet();
export let positionFieldHandle = null;
export function setPositionFieldHandle(value) { positionFieldHandle = value; }
export let turnedFieldEdit = null;
export function setTurnedFieldEdit(value) { turnedFieldEdit = value; }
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
export function letGoGizmoField() { if (gizmoField?.contains(document.activeElement)) document.activeElement.blur(); }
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
export let gizmoFieldLater = false;
export function setGizmoFieldLater(value) { gizmoFieldLater = value; }
export function renderGizmoField() {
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
export function typedGizmoField(index, text) {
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
export function tabGizmoField(backwards) {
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
