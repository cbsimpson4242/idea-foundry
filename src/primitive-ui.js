// The primitive command (Box, Cylinder, Sphere, Torus, Coil): its candidate feature and instant preview, the panel's option rows
// and typed fields, the dimension overlay placement and the height and corner handle drags. main.js calls installPrimitiveFields()
// and installPrimitiveHandles() where these listeners used to be registered.
import { formatMm, rectBetween, rectCorners } from './box-params.js';
import { edgeLayerState } from './canvas-selection.js';
import { coilSpan } from './coil.js';
import { placePlaneLabels, planeGizmo, planeGizmoState } from './construction-ui.js';
import { LAYOUTS } from './dimension-layouts.js';
import { featureEqual, validateFeature } from './document.js';
import { SNAP_PIXELS, handlePerPixel, handleSnapStep, snapDrag, snapStep } from './drag-snap.js';
import { expressionRecorder, fieldNumber } from './expression-field.js';
import { buildPrimitiveProxy } from './extrude-proxy.js';
import { extrudeAnchor, extrudeGizmo2, extrudeGizmo2State } from './extrude-ui.js';
import { storedFaceName } from './face-names.js';
import { FACE_NAMES, frameOf, liftPlane, planePoint } from './frames.js';
import { instantCommand } from './instant-command.js';
import { featureProvider, instantPreview } from './instant-preview.js';
import { gizmoCentre } from './move-ui.js';
import { anchorWorld, liftOf, positionAt, withPosition } from './position.js';
import { createPrimitiveTool } from './primitive-tool.js';
import { PRIMITIVES, PRIMITIVE_TYPES, normalizePrimitive } from './primitives.js';
import { roundGizmo, roundGizmoState } from './round-ui.js';
import { shellGizmo, shellGizmoState } from './shell-ui.js';
import { displayName } from './timeline-view.js';
import { ringOrder } from './typed-focus.js';
import { renderGizmoField, setGizmoFieldLater } from './typed-handles.js';
import { POSITION, SLOTS, container, cornerHandles, heightHandle, labelInputs, overlay, panel, panelInputs, positionInputs, primitiveOptions, viewControls } from './app-elements.js';
import { render } from './app-hooks.js';
import { activeType, centerMarker, centerMarkerState, centreMarkers, drag, edgeLayer, editor, extrudeSession, faceGizmo, faceGizmoCentre, faceSession, gizmo, historicalEdit, insertUI, kernelState, moveSession, positionDrag, positionTexts, positionable, setDrag, setPositionTexts, supportPlane, viewCube, viewport } from './app-state.js';
// One tool per primitive; only the active one ever leaves `idle`.
const tools = Object.fromEntries(PRIMITIVE_TYPES.map((type) => [type, createPrimitiveTool(type)]));
export const current = () => tools[activeType];
export let overlayMode = null;
export function setOverlayMode(value) { overlayMode = value; }
export let shown = null; // resolved feature drawn by the edit overlay (carries its concrete `plane`)
export function setShown(value) { shown = value; }
export let texts = {};
export function setTexts(value) { texts = value; }
export let base = null; // { id, type, operation, placement, u, v, lift? } of the feature being edited
export function setBase(value) { base = value; }
// Repositioning while the feature is provisional: the support plane (placement plane before any
// lift), the raw world coordinates behind the Position fields, and an active gizmo drag.
let positionWorld = [NaN, NaN, NaN];
export let pendingOperation = 'new';
export function setPendingOperation(value) { pendingOperation = value; }
// A new Box or Cylinder (extrude-proxy.js buildPrimitiveProxy): its prism drawn over the model, a Cut cut out of it.
export let primitiveConfirming = false;
export function setPrimitiveConfirming(value) { primitiveConfirming = value; }
export const primitiveCommand = instantCommand({
  instant: (state) => primitiveInstant(state),
  candidate: () => { if (!editor.state.draft || !base) return null; const feature = candidate(); return isValid(feature) ? feature : null; },
  ready: () => Boolean(editor.state.draft) && Boolean(base) && !editor.state.pending && !primitiveConfirming,
});
export function primitiveInstant(state) {
  if (!state.draft || !base || !supportPlane || state.draftIndex !== null || !['box', 'cylinder'].includes(state.draft.type) || state.draft.type !== base.type) return null;
  const feature = candidate();
  return instantPreview({ provider: featureProvider({ kind: 'primitive', candidate: isValid(feature) ? feature : null, base: state.mesh ?? null, committed: null, equal: featureEqual,
    build: (mesh, f) => buildPrimitiveProxy(mesh, { ...f, plane: liftPlane(supportPlane, liftOf(f)) }) }), state, memo: primitiveCommand.memo });
}
export const fieldsOf = (type) => PRIMITIVES[type].fields;
const slotKey = (type, slot) => fieldsOf(type).find((field) => field.slot === slot)?.key;
// Typed values are numbers or expressions (expression-field.js); `unit` is what the field measures ('mm', 'deg', '' unitless).
export const toNumber = (text, unit = 'mm') => fieldNumber(text, unit);
export const optionsOf = (type) => PRIMITIVES[type].options ?? [];
export const optionUnit = (option) => (option.unit === 'deg' || option.unit === 'mm' ? option.unit : '');
// The lift (Offset) expression of the primitive being edited: kept while the Position fields leave the lift where it was.
let liftExpression = null;
// What was typed into the size fields while sizing a new primitive: an expression there is kept when the edit session starts.
export let sizingTexts = {};
export function setSizingTexts(value) { sizingTexts = value; }
// The primitive being edited: its fields and numeric options as typed, its choices as chosen, in canonical stored form, with the
// expressions typed into its fields.
export const candidate = () => {
  const r = expressionRecorder();
  const feature = normalizePrimitive({ ...base, ...Object.fromEntries(fieldsOf(base.type).map(({ key }) => [key, r.num(key, texts[key])])),
    ...Object.fromEntries(optionsOf(base.type).map((option) => [option.key, option.kind === 'number' ? r.num(option.key, texts[option.key], optionUnit(option)) : texts[option.key]])) });
  if (liftExpression && liftExpression.value === base.lift) r.note('lift', liftExpression.text);
  return r.attach(feature);
};
export const isValid = (feature) => { try { validateFeature(feature); return true; } catch { return false; } };
// A coil stores only the two of revolutions / height / pitch its type names: the third is shown derived, so a type change keeps it.
const withDerived = (feature) => {
  if (feature.type !== 'coil') return feature;
  const span = coilSpan(feature);
  return { ...feature, revolutions: feature.revolutions ?? span.revolutions, height: feature.height ?? (feature.coilType === 'spiral' ? 25 : span.height), pitch: feature.pitch ?? Math.abs(span.pitch), angle: feature.angle ?? 0 };
};
export const loadTexts = (feature) => {
  const full = withDerived(feature);
  const shown = (key) => feature.expressions?.[key] ?? (Number.isFinite(full[key]) ? formatMm(full[key]) : '');
  texts = Object.fromEntries([...fieldsOf(feature.type).map(({ key }) => [key, shown(key)]),
    ...optionsOf(feature.type).map(({ key, kind }) => [key, kind === 'number' ? shown(key) : String(full[key] ?? '')])]);
  liftExpression = feature.expressions?.lift ? { text: feature.expressions.lift, value: feature.lift } : null;
};
export const setInput = (input, text) => {
  if (input.value === text) return;
  // Never fight the user's keystrokes: "40." and "40" are the same number mid-typing.
  if (document.activeElement === input && input.value !== '' && Number(input.value) === Number(text)) return;
  input.value = text;
};
export const baseOf = (feature) => ({ id: feature.id, type: feature.type, operation: feature.operation, placement: feature.placement, u: feature.u, v: feature.v, ...(liftOf(feature) ? { lift: feature.lift } : {}) });
export function loadPosition(feature) {
  positionWorld = anchorWorld(feature, supportPlane);
  setPositionTexts(Object.fromEntries(POSITION.map((key, axis) => [key, formatMm(positionWorld[axis])])));
}
export function canPositionFeature() {
  const state = editor.state;
  return positionable && Boolean(state.draft) && !state.pending && kernelState === 'ready' && !moveSession && !drag && !positionDrag;
}

export function placementLabel(placement, features) {
  if (placement?.origin) return `${placement.origin} plane`;
  if (placement?.face) return `${FACE_NAMES[placement.face.normal]} face · ${displayName(features, placement.face.feature)}`;
  if (placement?.construction) return displayName(features, placement.construction);
  return placement?.frame ? 'Face' : 'Select';
}

// Maps what the viewport picked to a tool support: an origin-plane name, or a flat face
// (the stored placement follows its feature when it belongs to one, else it is fixed).
export function supportFromPick(pick) {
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
export function renderOptionRows(type, { editing, locked, values }) {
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
export function positionOverlay({ field = true } = {}) {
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
  setGizmoFieldLater(false);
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
// ---- Handles: height arrow and corner / diameter arrows --------------------------
// Every arrow snaps the value it changes (Height, Diameter, a torus's diameters, Length and Width) to a step chosen at the press
// from how far a pixel is at the grabbed handle and how fast the value follows it (drag-snap.js: a diameter grows twice as fast as
// its arrow moves, so it steps twice as coarsely), shown as the arrow's `data-snap-step`; Alt is free. Corner arrows snap the
// Length and Width (the opposite corner stays put), not the dragged corner's position, so the panel reads round numbers. Each kind
// of arrow keeps its last step for the next drag while it still suits the zoom (drag-snap.js), so drags at one zoom agree.
const handleSnapSteps = {};
export function endDrag() {
  if (!drag) return;
  const { handle, pointerId } = drag;
  setDrag(null);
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
  setDrag({ handle, kind: resize, index, pointerId: event.pointerId, x: event.clientX, y: event.clientY, start, rim });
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
    if (!grabbed) { setDrag(null); return; }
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
export function installPrimitiveFields() {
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
}
export function installPrimitiveHandles() {
  [[heightHandle, 'height', 0], ...cornerHandles.map((handle, index) => [handle, 'corner', index])].forEach(([handle, kind, index]) => {
    handle.addEventListener('pointerdown', (event) => beginDrag(event, handle, kind, index));
    handle.addEventListener('pointermove', moveDrag);
    for (const name of ['pointerup', 'pointercancel', 'lostpointercapture']) {
      handle.addEventListener(name, (event) => { if (drag?.handle === handle && drag.pointerId === event.pointerId) endDrag(); });
    }
  });
}
