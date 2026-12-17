// The edit context: while an existing timeline step is open for editing, the canvas says which one, by the name the user gave it
// (custom names first, then the ordinal name such as "Extrude 3") and its step number, so two steps that share a name are told
// apart. Pure: edit-context-ui.js draws it.
import { assetNameRequired } from './asset-features.js';
import { featureName } from './document.js';

// null when no existing step is open (nothing open, or a new feature being created).
export function editContext(state) {
  if (!state?.draft || !Number.isInteger(state.draftIndex)) return null;
  const features = state.features ?? [];
  const feature = features[state.draftIndex];
  if (!feature) return null;
  const customName = !assetNameRequired(feature) && typeof feature.name === 'string' ? feature.name.trim() : '';
  const defaultName = featureName(features, feature.id);
  const number = state.draftIndex + 1;
  return {
    id: feature.id, index: state.draftIndex, number, customName, defaultName,
    title: `Editing ${customName || defaultName}`,
    detail: customName ? `Step ${number} · ${defaultName}` : `Step ${number}`,
  };
}
