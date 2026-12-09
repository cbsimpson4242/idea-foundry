// A combine (Fusion's Modify > Combine) merges bodies that already exist:
//   { id, type: 'combine', target, tools: [bodyId...], operation, keep }
// `target` is the body that is changed (and keeps its id); `tools` are the other bodies, which
// are consumed unless `keep` is true (Keep Tools). `operation` says what the tools do to it:
//   join       fuse the tools into the target; the union must be one connected solid
//   cut        remove the union of the tools from the target
//   intersect  keep only the part of the target that lies inside the union of the tools
// Only the named bodies take part: a body that merely touches one of them is left alone.
// Pure data, no DOM or kernel.
export const COMBINE_OPERATIONS = ['join', 'cut', 'intersect'];
export const COMBINE_LABELS = { join: 'Join', cut: 'Cut', intersect: 'Intersect' };
export const isCombine = (feature) => feature?.type === 'combine';

const isId = (value) => typeof value === 'string' && value.length > 0;

export function validateCombine(feature) {
  if (!feature || !isId(feature.target)) throw new Error('Combine requires a target body.');
  if (!Array.isArray(feature.tools) || !feature.tools.length) throw new Error('Combine requires at least one tool body.');
  if (!feature.tools.every(isId)) throw new Error('Combine tools must be bodies.');
  if (feature.tools.includes(feature.target)) throw new Error('The target body cannot also be a tool: choose distinct bodies.');
  if (new Set(feature.tools).size !== feature.tools.length) throw new Error('Combine tools must be distinct bodies.');
  if (!COMBINE_OPERATIONS.includes(feature.operation)) throw new Error('Unknown operation.');
  if (typeof feature.keep !== 'boolean') throw new Error('Keep Tools must be either on or off.');
}

const sameSet = (a, b) => a.length === b.length && [...a].sort().every((id, index) => id === [...b].sort()[index]);

// The order tools were picked in does not change the result, so it does not change the feature.
export const combineEqual = (a, b) => Boolean(a && b) && a.target === b.target && a.operation === b.operation &&
  a.keep === b.keep && sameSet(a.tools, b.tools);

export function describeCombine(feature) {
  const count = feature.tools.length === 1 ? '1 tool' : `${feature.tools.length} tools`;
  return `Combine · ${COMBINE_LABELS[feature.operation]} · ${count}${feature.keep ? ' · Keep Tools' : ''}`;
}

// ---- Selection ------------------------------------------------------------------------
// A combine session has two selection fields, the target and the tools, and one of them is
// active: bodies picked on the canvas or in the Browser go into the active field.
export const emptySelection = (field = 'target') => ({ field, target: '', tools: [], notice: '' });

// Preselection when the command starts: the first selected body is the target and the others
// are tools. With nothing selected and exactly two bodies, the first is the target and the
// second the tool; otherwise the user chooses.
export function defaultSelection(bodyIds, selected = []) {
  const chosen = [...new Set(selected)].filter((id) => bodyIds.includes(id));
  if (chosen.length) return { field: 'tools', target: chosen[0], tools: chosen.slice(1), notice: '' };
  if (bodyIds.length === 2) return { field: 'tools', target: bodyIds[0], tools: [bodyIds[1]], notice: '' };
  return emptySelection();
}

// Picking a body (canvas click or Browser row) in the active field. Target and tools are
// always distinct: picking a tool that is the target is refused, picking a target that is a
// tool moves it. Picking a chosen body again removes it. Choosing the target advances to tools.
export function pickBody(selection, id) {
  if (!isId(id)) return { ...selection, notice: '' };
  if (selection.field === 'target') {
    if (selection.target === id) return { ...selection, target: '', notice: '' };
    return { field: 'tools', target: id, tools: selection.tools.filter((tool) => tool !== id), notice: '' };
  }
  if (id === selection.target) return { ...selection, notice: 'The target cannot also be a tool.' };
  const tools = selection.tools.includes(id) ? selection.tools.filter((tool) => tool !== id) : [...selection.tools, id];
  return { ...selection, tools, notice: '' };
}
