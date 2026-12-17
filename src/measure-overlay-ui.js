// Temporary Measure over an open parameter edit: the DOM side of measure-overlay.js (which has the rules).
//
// Opening it (the Measure button, Inspect > Measure or I while a primitive's edit is open) pauses the edit: its panel is inert and
// its handles and dimension labels are hidden, so nothing can change, apply or cancel it, and the draft, the text typed in its
// fields (valid or not) and the editor's selection are left exactly as they are. Measure then works as always (inspect-ui.js), on
// the model this module hands it: the edit's valid preview or the committed model, chosen in the panel and drawn while measured.
// Esc, Close or the Measure button close Measure and return to the edit with its field focused again (text selection included).
// Nothing here creates a history step or touches the document.
//
// Options: `container` (the viewport element), `getState()` the editor state, `canvasState()` { phase, running, ready, dragging }
// for the eligibility rules, `resolve(features)` resolution of a feature list (document.js resolveFeatures), `nameOf(state)` the
// edit's name, `inspect()` the Measure UI, `changed()` re-render.
import { chooseSource, committedMeasurable, measuredState, overlayEligibility, previewFeatures, previewStatus, sourceText, topologyMismatch } from './measure-overlay.js';
import { geometryFeatures } from './timeline-view.js';

// The parts of a primitive edit a user can touch: its panel, the dimension labels and handles on the canvas, typed handle fields.
const EDIT_AREA = '#box-panel, #dimensions, .gizmo-field';
const PAUSED = ['#box-panel', '#dimensions'];

export function createMeasureOverlay({ container, getState, canvasState, resolve, nameOf = () => 'the edit', inspect, changed }) {
  const $ = (selector) => document.querySelector(selector);
  const sourceBox = $('#measure-source');
  const sourceLine = $('#measure-source-text');
  const sourceInputs = [...document.querySelectorAll('input[name="measure-source"]')];
  let session = null; // { draftId, historyId, requested, focus }
  let lastField = null; // { element, draftId, start, end } the edit field focused last
  let target = null; // { source, reason, mesh, features, view } of the last view() call
  let resolved = { features: null, value: null };

  const status = (state) => previewStatus(state, { invalidField: Boolean(document.querySelector(PAUSED.map((id) => `${id} input[aria-invalid="true"]`).join(', '))) });
  const rangeOf = (element) => { try { return { start: element.selectionStart, end: element.selectionEnd }; } catch { return { start: null, end: null }; } };
  const remember = (element) => {
    const state = getState();
    if (!state.draft || !(element instanceof HTMLElement) || !element.closest(EDIT_AREA)) return;
    lastField = { element, draftId: state.draft.id, ...rangeOf(element) };
  };
  // Typing and caret moves change the range kept with the field; the field focused last is the one Measure returns to.
  document.addEventListener('focusin', (event) => { if (!session) remember(event.target); }, true);
  for (const type of ['keyup', 'pointerup', 'select', 'input']) document.addEventListener(type, (event) => { if (!session && lastField?.element === event.target) remember(event.target); }, true);

  function eligibility(state = getState()) {
    const rules = overlayEligibility({ state, ...canvasState() });
    if (rules.ok && !status(state).valid && !committedMeasurable(state, geometryFeatures(state))) return { ok: false, reason: 'Nothing to measure until the preview is built' };
    return rules;
  }
  // Measure over the open edit. `requested`: the model to measure first ('preview' when it is valid, else the committed model).
  function start({ requested = 'preview' } = {}) {
    const state = getState();
    if (session || !eligibility(state).ok) return false;
    const active = document.activeElement;
    if (active instanceof HTMLElement && active.closest(EDIT_AREA)) remember(active);
    const focus = lastField && lastField.draftId === state.draft.id && lastField.element.isConnected ? { ...lastField } : null;
    session = { draftId: state.draft.id, historyId: state.historyId, requested, focus };
    pause(true);
    const started = inspect().start({ invoker: null, temporary: { verify: (topology) => (target?.source === 'preview' ? topologyMismatch(topology.bodies, target.mesh) : '') } });
    if (!started) { session = null; pause(false); return false; }
    return true;
  }
  function pause(on) {
    for (const selector of PAUSED) { const element = $(selector); if (element) element.inert = on; }
    if (on) container.dataset.measureOverlay = 'committed'; else delete container.dataset.measureOverlay;
  }
  // Back to the edit: its panel live again and its field focused with the text selection it had.
  function end() {
    if (!session) return;
    const { focus } = session;
    session = null;
    target = null;
    resolved = { features: null, value: null };
    pause(false);
    const state = getState();
    const element = focus?.element;
    if (!element || !state.draft || state.draft.id !== focus.draftId || !element.isConnected || element.disabled || !element.getClientRects().length) return;
    element.focus({ preventScroll: true });
    if (focus.start !== null && focus.end !== null) { try { element.setSelectionRange(focus.start, focus.end); } catch { /* not a text field */ } }
  }

  // The state Measure follows (inspect-ui.js sync): `state` itself with no overlay, the measured model while one is open, and null
  // once the edit it was opened over has ended (Measure then closes itself and end() runs on the next sync()). `hiddenMesh(mesh)`:
  // the mesh without the bodies hidden on screen, as the viewport draws it.
  function view(state, { hiddenMesh = (mesh) => mesh } = {}) {
    if (!session) { target = null; return state; }
    const preview = status(state);
    let features = geometryFeatures(state);
    let { source, reason } = chooseSource(session.requested, preview, { committed: committedMeasurable(state, features) });
    let mesh = state.mesh;
    if (source === 'preview') {
      const drafted = previewFeatures(features, state.draft, state.draftIndex);
      if (drafted) { features = drafted; mesh = state.previewMesh; }
      else { source = 'committed'; reason = 'The preview of a step that is not in the model on screen cannot be measured.'; }
    }
    // The same arrays and mesh for the same model, so Measure keeps its measurement while nothing it measures changes.
    if (target && target.source === source && target.mesh === mesh && sameList(target.features, features)) features = target.features;
    const shown = hiddenMesh(mesh);
    const next = measuredState(state, { session, source, mesh: shown, features });
    target = { source: next ? source : 'committed', reason: source === 'committed' ? reason : '', mesh, features, view: next };
    if (next) container.dataset.measureOverlay = source;
    return next;
  }
  const sameList = (a, b) => a.length === b.length && a.every((item, index) => item === b[index]);
  // The exact document of the measured model, resolved once per feature list.
  function resolveDocument() {
    if (!session || !target) return null;
    if (resolved.features !== target.features) resolved = { features: target.features, value: resolve(target.features) };
    return resolved.value;
  }
  // After Measure has rendered: a Measure that closed returns to the edit; the panel line names the model measured.
  function sync() {
    if (session && !inspect().active) end();
    sourceBox.hidden = !session;
    if (!session || !target) return;
    const state = getState();
    const preview = status(state);
    const text = sourceText({ source: target.source, reason: target.reason, name: nameOf(state) });
    if (sourceLine.textContent !== text) sourceLine.textContent = text;
    const committed = committedMeasurable(state, geometryFeatures(state));
    for (const input of sourceInputs) {
      input.checked = input.value === target.source;
      input.disabled = input.value === 'preview' ? !preview.valid : !committed;
    }
    const committedInput = sourceInputs.find((input) => input.value === 'committed');
    if (committedInput) committedInput.closest('label').title = committed ? 'Measure the model as it was before this edit' : 'The committed model has nothing to measure yet';
    const previewInput = sourceInputs.find((input) => input.value === 'preview');
    if (previewInput) previewInput.closest('label').title = preview.valid ? 'Measure the exact preview of the edit' : preview.reason;
    sourceBox.dataset.source = target.source;
  }
  for (const input of sourceInputs) input.addEventListener('change', () => { if (session && input.checked && input.value !== session.requested) { session.requested = input.value; changed(); } });

  return {
    get active() { return Boolean(session); },
    get source() { return session ? target?.source ?? 'committed' : null; },
    // The model drawn while Measure is open over an edit (the measured one), else undefined.
    displayMesh() { return session && target?.view ? target.mesh : undefined; },
    eligibility, start, view, resolveDocument, sync,
  };
}
