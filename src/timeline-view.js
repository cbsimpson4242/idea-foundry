import { extrudeBodies } from './extrude.js';
import { describeFeature, featureName, isExtrude, isFaceEdit, isMove } from './document.js';
import { isJoint } from './joint-math.js';
import { assetNameRequired } from './asset-features.js';
import { glyphFor } from './timeline-icons.js';

// Pure view-model helpers for the modeling timeline, kept free of the DOM so they can be unit
// tested. The editor state carries the COMPLETE ordered feature list (`features`), the marker
// (`timelinePosition`, the number of operations included), the raw features that were evaluated
// into the shown model (`activeFeatures`: before the marker, unsuppressed, successful) and one
// `featureStates` entry per feature ({ status, error }).
//
// Two rules keep rolled-back models honest:
//   * Geometry contexts (planes, sketches, supports, pattern sources, what a new plane can refer to)
//     read `geometryFeatures`/`featuresBefore`, so future, suppressed and broken features never show
//     up or become selectable.
//   * Indices, id allocation and editing labels read the complete `state.features`.
// A state without the timeline fields (older editor) behaves as "marker at the end, everything active".

export const STEP_STATUSES = ['active', 'future', 'suppressed', 'error'];

export function timelinePositionOf(state) {
  const count = state.features?.length ?? 0;
  const position = state.timelinePosition;
  return Number.isInteger(position) ? Math.min(count, Math.max(0, position)) : count;
}

// The features that built the model on screen (raw, in document order).
export const geometryFeatures = (state) => state.activeFeatures ?? state.features ?? [];

// Identity of the geometry behind the model on screen. Every query, pick, capture and retained analysis is valid for exactly
// one such token: rolling the marker back, suppressing, deleting or breaking a step changes it even though the complete feature
// list may not, and bringing the same geometry back (marker return, Undo) restores it. Labels are not geometry, so a rename
// keeps it. Metadata (components) is not part of it either: it has its own key where it matters. The editor's feature lists are
// immutable (editor.js), so the token of a list is computed once.
const tokens = new WeakMap();
export const geometryToken = (state) => {
  const features = geometryFeatures(state);
  let token = tokens.get(features);
  if (token === undefined) { token = JSON.stringify(features.map(({ name, ...recipe }) => recipe)); tokens.set(features, token); }
  return token;
};

const orderOf = (state) => new Map((state.features ?? []).map((feature, index) => [feature.id, index]));

// Geometry features that sit before feature `index` of the complete list (Infinity = all of them).
export function featuresBefore(state, index = Infinity) {
  if (!state.activeFeatures) return (state.features ?? []).slice(0, index === Infinity ? undefined : index);
  const order = orderOf(state);
  return state.activeFeatures.filter((feature) => (order.get(feature.id) ?? Infinity) < index);
}

// Geometry features after feature `index` of the complete list (still before the marker).
export function featuresAfter(state, index) {
  if (!state.activeFeatures) return (state.features ?? []).slice(index + 1);
  const order = orderOf(state);
  return state.activeFeatures.filter((feature) => (order.get(feature.id) ?? -1) > index);
}

// The geometry document with the previewed draft substituted: an edited feature sits at its own
// place, a new one at the marker. Falls back to the accepted geometry when nothing is previewed.
export function previewDocument(state) {
  if (!state.previewFeature) return geometryFeatures(state);
  const index = state.draftIndex ?? timelinePositionOf(state);
  return [...featuresBefore(state, index), state.previewFeature, ...featuresAfter(state, index)];
}

// Custom name when the feature has one, else the ordinal name ("Box 2") from the complete list.
export function displayName(features, id) {
  const feature = features.find((item) => item.id === id);
  const custom = typeof feature?.name === 'string' ? feature.name.trim() : '';
  return custom || featureName(features, id);
}

const touchedBodies = (feature) => (isExtrude(feature) ? extrudeBodies(feature) : isFaceEdit(feature) ? [feature.body] : isMove(feature) || isJoint(feature) ? feature.bodies ?? [] : []);

// Does a later active Move, face edit or Extrude touch a body this feature touched? Such a step is
// editable (the preview rebuilds everything after it), but its on-canvas gizmo would sit in the
// body's historical position, so the session is panel-only.
export function touchedLater(state, index, feature = state.features?.[index]) {
  const mine = touchedBodies(feature);
  if (!mine.length) return false;
  return featuresAfter(state, index).some((later) => touchedBodies(later).some((id) => mine.includes(id)));
}

// A later active Move carries the feature somewhere else, so its handles would be misplaced.
export const movedLater = (state, index) => featuresAfter(state, index).some((feature) => isMove(feature) || isJoint(feature));

// One entry per feature of the complete list.
export function timelineModel(state, describe = describeFeature) {
  const features = state.features ?? [];
  const position = timelinePositionOf(state);
  const steps = features.map((feature, index) => {
    const entry = state.featureStates?.[index];
    const status = STEP_STATUSES.includes(entry?.status) ? entry.status : index < position ? 'active' : 'future';
    const error = typeof entry?.error === 'string' ? entry.error : '';
    const nameRequired = assetNameRequired(feature);
    // An asset's own name is its identity, not a custom label: the step shows it as the default name.
    const name = !nameRequired && typeof feature.name === 'string' ? feature.name.trim() : '';
    const defaultName = featureName(features, feature.id);
    const description = describe(feature);
    return {
      index, id: feature.id, feature, status, error, name, defaultName, description, nameRequired,
      suppressed: feature.timelineSuppressed === true,
      glyph: `${glyphFor(feature)}:${feature.operation ?? ''}`,
      title: stepTitle({ name, description, status, error, suppressed: feature.timelineSuppressed === true }),
    };
  });
  return { steps, position, count: features.length, rolledBack: position < features.length };
}

// Tooltip / accessible text. An unnamed, active step is just its description.
export function stepTitle({ name, description, status, error, suppressed }) {
  let text = name ? `${name} — ${description}` : description;
  if (status === 'error') text += ` — Error: ${error || 'this step could not be rebuilt'}`;
  else if (suppressed) text += ' (suppressed)';
  else if (status === 'future') text += ' (after the marker)';
  return text;
}

// What the marker is currently after, for the slider's value text.
export function positionText(model) {
  if (!model.count) return 'No steps';
  if (model.position === 0) return `Before step 1 of ${model.count}`;
  const step = model.steps[model.position - 1];
  return `After step ${model.position} of ${model.count}: ${step.name || step.defaultName}`;
}

// Which commands a step offers. `locked` is true while a tool or edit session runs, a rebuild is
// pending or an earlier command is still being answered: every mutation and navigation waits.
export function stepActions(model, index, { locked = false } = {}) {
  const step = model.steps[index];
  if (!step) return {};
  const reasons = {};
  const disabled = (key, reason) => { reasons[key] = reason; return false; };
  return {
    edit: locked ? disabled('edit', 'Finish the running command first.') : step.suppressed ? disabled('edit', 'Unsuppress this step to edit it.') : true,
    rename: locked ? disabled('rename', 'Finish the running command first.') : true,
    suppress: locked ? disabled('suppress', 'Finish the running command first.') : true,
    suppressLabel: step.suppressed ? 'Unsuppress' : 'Suppress',
    delete: locked ? disabled('delete', 'Finish the running command first.') : true,
    roll: locked ? disabled('roll', 'Finish the running command first.') : model.position === index + 1 ? disabled('roll', 'The marker is already here.') : true,
    reasons,
  };
}

// Content of the delete confirmation. Dependents are never removed silently: the user chooses.
export function deleteDialog(step, impact, features) {
  const name = step.name || step.defaultName;
  const dependents = (impact?.dependents ?? []).map((item) => {
    const feature = item.feature ?? features[item.index];
    return { index: item.index, name: feature ? displayName(features, feature.id) : `Step ${item.index + 1}`, description: feature ? describeFeature(feature) : '' };
  });
  const count = dependents.length;
  return {
    title: `Delete ${name}?`,
    message: count
      ? `${count === 1 ? '1 later step depends' : `${count} later steps depend`} on ${name}. Choose what happens to ${count === 1 ? 'it' : 'them'}.`
      : `${name} will be removed from the timeline. Undo brings it back.`,
    dependents,
    choices: count
      ? [
        { dependents: 'delete', label: `Delete with ${count === 1 ? '1 dependent' : `${count} dependents`}` },
        { dependents: 'keep', label: 'Keep dependents' },
      ]
      : [{ dependents: 'keep', label: 'Delete' }],
    keepNote: count ? 'Kept dependents stay in the timeline. Any that fail to rebuild are marked as errors for repair.' : '',
  };
}
