// Temporary Measure over an open parameter edit (measure-overlay-ui.js is its DOM side): the pure rules, testable in Node.
//
// Fusion runs Measure inside another command. Here Measure opens over the edit of a primitive (Box, Cylinder, Sphere, Torus,
// Coil), whose inputs are only its panel fields and on-canvas handles: the edit is paused, never applied or cancelled, and is
// back exactly as it was (draft, typed text, focused field) when Measure closes. Measure is read-only and measures one of two
// models, always named in its panel:
//   'preview'   the exact OCCT preview of the edit, while that preview is of the current draft (built, not superseded, no error and
//               no field holding a value that is not valid);
//   'committed' the accepted model the edit started from (the edit is not part of it).
// The model on screen while measuring is the one measured, so a pick, the worker's answer and the picture always agree.
import { PRIMITIVES } from './primitives.js';

export const SOURCES = Object.freeze(['preview', 'committed']);

// The open edit Measure may open over: a primitive's parameter edit (new, or a step reopened) and nothing else open (no drag, no
// other command), with the engine ready and nothing running. `running`: the open commands (command-flow-ui.js runningCommands),
// `phase` the primitive tool's.
export function overlayEligibility({ state, phase = 'idle', running = [], ready = true, dragging = false } = {}) {
  const draft = state?.draft;
  if (!ready) return { ok: false, reason: 'The geometry engine is not ready' };
  if (!draft) return { ok: false, reason: 'No edit is open' };
  if (state.pending) return { ok: false, reason: 'Wait for the current operation to finish' };
  // A new primitive is edited in the tool's 'edit' phase; a step reopened from the timeline or the Browser with the tool idle.
  if (!PRIMITIVES[draft.type] || !['edit', 'idle'].includes(phase)) return { ok: false, reason: 'Measure cannot run inside this command: finish or cancel it first' };
  if (running.some((kind) => kind !== 'tool')) return { ok: false, reason: 'Finish or cancel the other open command first' };
  if (dragging) return { ok: false, reason: 'Finish the drag first' };
  return { ok: true, reason: '' };
}

// Whether the preview on screen is the exact result of the current draft. `invalidField`: a field of the edit holds text that is
// not a valid value (the draft then still has the last valid one, which the field no longer shows).
export function previewStatus(state, { invalidField = false } = {}) {
  if (!state?.draft) return { valid: false, reason: 'No edit is open.' };
  if (invalidField) return { valid: false, reason: 'A value typed in the edit is not valid, so there is no preview of it.' };
  if (state.error) return { valid: false, reason: 'The edit has no valid preview.' };
  if (state.previewPending) return { valid: false, reason: 'The preview is still being built.' };
  if (!state.previewFeature || !state.previewMesh) return { valid: false, reason: 'The edit has no exact preview yet.' };
  if (state.previewFeature.id !== state.draft.id || (state.draftResolved && state.previewFeature !== state.draftResolved)) return { valid: false, reason: 'The preview is not of the current values.' };
  return { valid: true, reason: '' };
}

// The model measured: the preview when asked for and valid, else the committed model (with why, when the preview was asked for).
// A committed model with nothing to measure (the first body of a document being made) leaves only the preview.
export function chooseSource(requested, status, { committed = true } = {}) {
  if ((requested === 'preview' || !committed) && status.valid) return { source: 'preview', reason: '' };
  return { source: 'committed', reason: requested === 'preview' ? status.reason : '' };
}
// Whether the committed model has anything Measure can measure: a body or a sketch.
export const committedMeasurable = (state, features) => Boolean(state?.mesh?.bodies?.length) || features.some((feature) => feature.type === 'sketch');

// The feature list of the previewed model, before resolution: the active features with the draft in place of the step it edits, or
// after them for a new step (a new step is inserted at the timeline marker, the end of the active list). Null when the edited step is
// not among the active features (suppressed, rolled back or broken): its preview cannot be rebuilt from this list.
export function previewFeatures(features, draft, draftIndex) {
  if (!draft) return null;
  if (draftIndex === null || draftIndex === undefined) return features.some((feature) => feature.id === draft.id) ? null : [...features, draft];
  const at = features.findIndex((feature) => feature.id === draft.id);
  if (at < 0) return null;
  const next = [...features];
  next[at] = draft;
  return next;
}

// The worker rebuilt the previewed model from previewFeatures: it is the model on screen only when it has the same solids. ''
// when it does, else what to say (Measure then refuses to measure that model rather than mix two).
export function topologyMismatch(topologyBodies, mesh) {
  const shown = new Set((mesh?.bodies ?? []).map((body) => body.id));
  const built = new Set(topologyBodies ?? []);
  if (shown.size === built.size && [...shown].every((id) => built.has(id))) return '';
  return 'The preview could not be rebuilt exactly for measuring. Switch to the committed model, or close Measure and apply the edit first.';
}

// One line for the panel: which model is measured, and why not the other.
export function sourceText({ source, reason = '', name = 'the edit' }) {
  if (source === 'preview') return `Measuring the preview of ${name} (not applied yet).`;
  return `Measuring the committed model: ${name} is not included.${reason ? ` ${reason}` : ''}`;
}

// The state Measure follows while it is open over an edit: the measured model as if no edit were open (Measure ends itself on a
// draft), with `mesh` the drawn model and `activeFeatures` the features it is built from. Null: the edit it was opened over has
// ended or changed into another one, so Measure must close.
export function measuredState(state, { session, source, mesh, features }) {
  if (!state?.draft || state.pending || state.draft.id !== session.draftId || state.historyId !== session.historyId) return null;
  return { ...state, draft: null, draftIndex: null, draftResolved: null, previewFeature: null, previewMesh: null, previewPending: false, error: '', mesh, activeFeatures: features, measuredSource: source };
}
