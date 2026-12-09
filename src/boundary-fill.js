// Create > Boundary Fill (Fusion-style): the closed cells that a set of tools (bodies and planes) divides space into, filled.
// Pure data and validation, no DOM or kernel (the exact solids are in boundary-kernel.js).
//
//   { id, type: 'boundary-fill', tools: [tool], cells: [[x, y, z], ...], operation }
//       tool       { kind: 'body', body } (an exact solid body before the step) | { kind: 'plane', ref } (an origin or construction
//                  plane, or a flat face as a plane; construction.js plane refs). At least one body bounds the cells.
//       cells      a point strictly inside each chosen cell: on every rebuild the cells are worked out again and those holding
//                  these points are filled, so a cell stays chosen while the tools around it change size or place.
//       operation  'new' (the filled cells are a new body), 'join' / 'cut' / 'intersect' (with the bodies they reach)
// With no cell chosen yet the step changes nothing (the panel shows the cells and does not let it be committed empty).
import { isPlaneRef, resolveSupport } from './construction.js';

export const BOUNDARY_OPERATIONS = ['new', 'join', 'cut', 'intersect'];
export const MAX_BOUNDARY_TOOLS = 64;
export const MAX_BOUNDARY_CELLS = 256;
export const isBoundaryFill = (feature) => feature?.type === 'boundary-fill';
const isId = (value) => typeof value === 'string' && value.length > 0;
const isVector = (value) => Array.isArray(value) && value.length === 3 && value.every(Number.isFinite);

export function validateBoundaryFill(feature) {
  if (!isBoundaryFill(feature)) throw new Error('Unknown boundary fill.');
  const tools = feature.tools;
  if (!Array.isArray(tools) || !tools.length) throw new Error('Select the tools: bodies and planes that enclose the cells.');
  if (tools.length > MAX_BOUNDARY_TOOLS) throw new Error(`Select at most ${MAX_BOUNDARY_TOOLS} tools.`);
  const seen = new Set();
  for (const tool of tools) {
    if (tool?.kind === 'body') { if (!isId(tool.body)) throw new Error('A tool body reference is invalid.'); }
    else if (tool?.kind === 'plane') { if (!isPlaneRef(tool.ref)) throw new Error('A tool plane must be an origin or construction plane, or a flat face.'); }
    else throw new Error('A tool is a body or a plane.');
    const key = JSON.stringify(tool.kind === 'body' ? tool.body : tool.ref);
    if (seen.has(key)) throw new Error('A tool is selected twice.');
    seen.add(key);
  }
  if (!tools.some((tool) => tool.kind === 'body')) throw new Error('Select at least one body: planes alone do not enclose a cell here.');
  if (!Array.isArray(feature.cells) || feature.cells.length > MAX_BOUNDARY_CELLS || feature.cells.some((point) => !isVector(point))) throw new Error('The chosen cells are invalid.');
  if (!BOUNDARY_OPERATIONS.includes(feature.operation)) throw new Error('Unknown operation.');
}
// The concrete planes of the plane tools, resolved against the features before the step.
export function resolveBoundaryFill(feature, ctx) {
  return { ...feature, tools: feature.tools.map((tool) => (tool.kind === 'plane' ? { ...tool, plane: resolveSupport(tool.ref, ctx) } : tool)) };
}
const unresolved = (feature) => ({ ...feature, tools: feature.tools.map(({ plane, ...tool }) => tool) });
export const boundaryFillEqual = (a, b) => Boolean(a && b) && a.type === b.type && JSON.stringify(unresolved(a)) === JSON.stringify(unresolved(b));
const OPERATION_WORDS = { new: 'New Body', join: 'Join', cut: 'Cut', intersect: 'Intersect' };
export function describeBoundaryFill(feature) {
  const n = feature.cells.length;
  return `Boundary Fill · ${OPERATION_WORDS[feature.operation]} · ${n} ${n === 1 ? 'cell' : 'cells'} · ${feature.tools.length} ${feature.tools.length === 1 ? 'tool' : 'tools'}`;
}
