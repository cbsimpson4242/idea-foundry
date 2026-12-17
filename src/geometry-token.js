// Identity of the geometry behind the model on screen. Every query, pick, capture and retained analysis is valid for exactly
// one such token: rolling the marker back, suppressing, deleting or breaking a step changes it even though the complete feature
// list may not, and bringing the same geometry back (marker return, Undo) restores it. Labels are not geometry, so a rename
// keeps it. Metadata (components) is not part of it either: it has its own key where it matters. The editor's feature lists are
// immutable (editor.js), so the token of a list is computed once.
const tokens = new WeakMap();
export const tokenOf = (features) => {
  let token = tokens.get(features);
  if (token === undefined) { token = JSON.stringify(features.map(({ name, ...recipe }) => recipe)); tokens.set(features, token); }
  return token;
};

// Only a change to a top-level label can take this path. Preserve a lazily computed token without
// serializing every imported mesh again. Neither array keeps the other alive.
export function shareLabelToken(before, after) {
  if (tokens.has(before)) tokens.set(after, tokens.get(before));
}
