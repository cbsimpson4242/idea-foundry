import { extrudeBodies } from './extrude.js';
import { multiBodyIds } from './face-ops.js';
import { describeFeature, featureName, isExtrude, isFaceEdit, isMove } from './document.js';
import { isJoint } from './joint-math.js';
import { assetNameRequired } from './asset-features.js';
import { glyphFor } from './timeline-icons.js';
import { stepErrorText } from './messages.js';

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

const touchedBodies = (feature) => (isExtrude(feature) ? extrudeBodies(feature) : isFaceEdit(feature) ? multiBodyIds(feature) ?? [feature.body] : feature.type === 'move-face' ? multiBodyIds(feature) ?? [feature.body] : isMove(feature) || isJoint(feature) ? feature.bodies ?? [] : []);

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
    // The failure in the words every place uses (messages.js): the tooltip, Edit Feature and the canvas notice.
    const message = status === 'error' ? stepErrorText(error, feature.type) : '';
    const nameRequired = assetNameRequired(feature);
    // An asset's own name is its identity, not a custom label: the step shows it as the default name.
    const name = !nameRequired && typeof feature.name === 'string' ? feature.name.trim() : '';
    const defaultName = featureName(features, feature.id);
    const description = describe(feature);
    return {
      index, id: feature.id, feature, status, error, message, name, defaultName, description, nameRequired,
      suppressed: feature.timelineSuppressed === true,
      glyph: `${glyphFor(feature)}:${feature.operation ?? ''}`,
      title: stepTitle({ name, description, status, error: message, suppressed: feature.timelineSuppressed === true }),
      // For the timeline's live detail line: the failure's words have one place of their own (the canvas notice or the open
      // panel, docs/MESSAGES.md), so the announcement only says that the step failed.
      label: stepTitle({ name, description, status, error: message, suppressed: feature.timelineSuppressed === true, brief: true }),
    };
  });
  return { steps, position, count: features.length, rolledBack: position < features.length };
}

// Tooltip / accessible text. An unnamed, active step is just its description.
export function stepTitle({ name, description, status, error, suppressed, brief = false }) {
  let text = name ? `${name} — ${description}` : description;
  if (status === 'error') text += brief ? ' — Error' : ` — Error: ${error || 'this step could not be rebuilt'}`;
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

// Which commands a selection of steps offers (`indices`: one or more steps, the targets of the step menu or keys). `locked` is
// true while a new-feature tool runs, a rebuild is pending or an earlier command is still being answered: every mutation and
// navigation waits. `editing` is the index of the step an open re-edit session edits (null when none): the commands stay
// available and end that edit first (timeline-ui.js), except Edit Feature on the step that is already open.
// Edit Feature and Rename act on one step: with several selected they are off. Suppress suppresses them all (Unsuppress when
// all of them are suppressed); Roll Here rolls to after the last of them; Delete deletes them together.
export function selectionActions(model, indices, { locked = false, editing = null } = {}) {
  const steps = [...new Set(indices)].map((index) => model.steps[index]).filter(Boolean).sort((a, b) => a.index - b.index);
  if (!steps.length) return {};
  const reasons = {};
  const disabled = (key, reason) => { reasons[key] = reason; return false; };
  const busy = 'Finish the running command first.';
  const many = steps.length > 1;
  const [first] = steps;
  const last = steps.at(-1);
  const allSuppressed = steps.every((step) => step.suppressed);
  return {
    edit: locked ? disabled('edit', busy) : many ? disabled('edit', 'Select one step to edit it.') : first.suppressed ? disabled('edit', 'Unsuppress this step to edit it.')
      : editing === first.index ? disabled('edit', 'This step is open for editing.') : true,
    rename: locked ? disabled('rename', busy) : many ? disabled('rename', 'Select one step to rename it.') : true,
    suppress: locked ? disabled('suppress', busy) : true,
    suppressLabel: `${allSuppressed ? 'Unsuppress' : 'Suppress'}${many ? ` ${steps.length} Steps` : ''}`,
    delete: locked ? disabled('delete', busy) : true,
    deleteLabel: many ? `Delete ${steps.length} Steps…` : 'Delete…',
    roll: locked ? disabled('roll', busy) : model.position === last.index + 1 ? disabled('roll', 'The marker is already here.') : true,
    // What Suppress does to all of them, and where Roll Here puts the marker.
    suppressed: !allSuppressed,
    rollTo: last.index + 1,
    count: steps.length,
    reasons,
  };
}
export const stepActions = (model, index, options) => selectionActions(model, [index], options);

const nameOf = (step) => step.name || step.defaultName;
const listNames = (names) => (names.length <= 1 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`);

// Content of the delete confirmation for one step or several deleted together. Dependents are never removed silently: the user
// chooses, once for all of them. `editing` ({ step, dirty }) is a re-edit session that is open while the user deletes: the
// dialog says it is cancelled first (and that its unsaved changes go), so nothing is lost without being told.
export function deleteDialog(selected, impact, features, { editing = null } = {}) {
  const steps = Array.isArray(selected) ? selected : [selected];
  const many = steps.length > 1;
  const name = many ? `${steps.length} steps` : nameOf(steps[0]);
  const dependents = (impact?.dependents ?? []).map((item) => {
    const feature = item.feature ?? features[item.index];
    return { index: item.index, name: feature ? displayName(features, feature.id) : `Step ${item.index + 1}`, description: feature ? describeFeature(feature) : '' };
  });
  const count = dependents.length;
  const subject = many ? 'them' : name;
  let editNote = '';
  if (editing?.step) {
    const editName = nameOf(editing.step);
    editNote = steps.some((step) => step.id === editing.step.id)
      ? `${editName} is open for editing: the edit is cancelled, then the ${many ? 'steps are' : 'step is'} deleted.`
      : `The open edit of ${editName} is cancelled first${editing.dirty ? ' and its unapplied changes are discarded' : ''}.`;
  }
  return {
    title: `Delete ${name}?`,
    message: count
      ? `${count === 1 ? '1 later step depends' : `${count} later steps depend`} on ${subject}. Choose what happens to ${count === 1 ? 'it' : 'them'}.`
      : many ? `${listNames(steps.map(nameOf))} will be removed from the timeline. One Undo brings them back.` : `${name} will be removed from the timeline. Undo brings it back.`,
    dependents,
    choices: count
      ? [
        { dependents: 'delete', label: `Delete with ${count === 1 ? '1 dependent' : `${count} dependents`}` },
        { dependents: 'keep', label: 'Keep dependents' },
      ]
      : [{ dependents: 'keep', label: 'Delete' }],
    keepNote: count ? 'Kept dependents stay in the timeline. Any that fail to rebuild are marked as errors for repair.' : '',
    editNote,
  };
}

// The question asked before a timeline action ends a re-edit whose changes are not applied yet (timeline-ui.js): the edit is
// never thrown away without asking. Apply is what Fusion does to a command another command pre-empts; Discard is Esc.
export function discardDialog(step) {
  const name = nameOf(step);
  return {
    title: `Unapplied changes to ${name}`,
    message: `${name} is open for editing and its changes are not applied yet. Apply them or discard them before going on, or keep editing.`,
  };
}
