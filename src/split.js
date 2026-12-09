// Split Body divides one exact solid into independent solids along a splitting tool (Fusion: Modify > Split Body):
//   { id, type: 'split', body, tool, extend }
// `body` is the solid that is split; its id stays with the first piece, further pieces take the next unused `id.N`.
// `tool` is one of
//   { kind: 'plane', ref }          an origin plane, a construction plane, or a flat face as a plane (any plane reference of
//                                   construction.js: { origin } | { construction } | { face } | { frame })
//   { kind: 'axis', axis, angle }   the plane through a straight edge or origin axis, turned `angle` degrees about it. An axis
//                                   alone is ambiguous, so the angle is explicit. Angle 0 is the plane through the axis that is
//                                   closest to horizontal (XZ for a vertical axis); positive angles turn right-handed about the
//                                   axis direction (an origin axis points along +X/+Y/+Z, an edge toward increasing coordinates).
//   { kind: 'face', body, index, center, planar?, source? }
//                                   one exact face of an existing body, flat or curved. `index` and `center` guard against a stale
//                                   reference exactly as Shell faces do; `planar` only phrases the timeline text.
//   { kind: 'body', body }          the whole boundary of another solid or surface body
// `extend` (Extend Splitting Tool) only changes a flat face tool: on, the face is extended to its infinite plane; off, the exact
// finite face is the tool. A curved face is never flattened or extended: it is used exactly as picked.
// Pure data, no DOM or kernel. `resolveFeatures` adds a concrete `plane` to plane and axis tools.
import { isLineRef, isPlaneRef, resolveConstruction, resolveSupport } from './construction.js';

export const isSplit = (feature) => feature?.type === 'split';
export const SPLIT_KINDS = ['plane', 'axis', 'face', 'body'];
const SOURCE_NORMALS = new Set(['+x', '-x', '+y', '-y', '+z', '-z', '+r', '-r', '+u', '-u', '+n', '-n', 'free']);
const vector = (value) => Array.isArray(value) && value.length === 3 && value.every(Number.isFinite);
const isId = (value) => typeof value === 'string' && value.length > 0;

// An exact face of a body as the mesh reports it ({ body, index, center, plane, ref }): what a face tool stores.
export function splitFaceReference(face) {
  if (!face || !isId(face.body) || !Number.isInteger(face.index) || face.index < 0 || !vector(face.center)) throw new Error('Select an exact solid or surface face.');
  return { kind: 'face', body: face.body, index: face.index, center: [...face.center], planar: Boolean(face.plane), ...(face.ref ? { source: structuredClone(face.ref) } : {}) };
}

export function validateSplit(feature) {
  if (!feature || !isId(feature.body)) throw new Error('Select the body to split.');
  const tool = feature.tool;
  if (!tool || typeof tool !== 'object' || !SPLIT_KINDS.includes(tool.kind)) throw new Error('Select a splitting tool: a plane, an axis, a face or a body.');
  if (typeof feature.extend !== 'boolean') throw new Error('Extend Splitting Tool must be on or off.');
  if (tool.kind === 'plane') {
    if (!isPlaneRef(tool.ref)) throw new Error('The splitting plane must be an origin plane, a construction plane or a flat face.');
  } else if (tool.kind === 'axis') {
    if (!isLineRef(tool.axis)) throw new Error('The splitting axis must be a straight edge or an origin axis.');
    if (!Number.isFinite(tool.angle)) throw new Error('The angle of the splitting plane must be a finite number.');
  } else if (tool.kind === 'face') {
    if (!isId(tool.body) || !Number.isInteger(tool.index) || tool.index < 0 || !vector(tool.center)) throw new Error('The splitting face reference is invalid.');
    if (tool.source && (!isId(tool.source.feature) || !SOURCE_NORMALS.has(tool.source.normal))) throw new Error('The splitting face source is invalid.');
  } else {
    if (!isId(tool.body)) throw new Error('The splitting body reference is invalid.');
    if (tool.body === feature.body) throw new Error('A body cannot split itself: choose another body as the splitting tool.');
  }
}

// The feature with the concrete `plane` of a plane or axis tool, resolved against the features before it.
export function resolveSplit(feature, ctx) {
  validateSplit(feature);
  const { tool } = feature;
  if (tool.kind === 'plane') return { ...feature, plane: resolveSupport(tool.ref, ctx) };
  if (tool.kind === 'axis') return { ...feature, plane: resolveConstruction({ id: feature.id, type: 'plane', method: 'angle', axis: tool.axis, angle: tool.angle }, ctx) };
  return feature;
}

const sorted = (key, item) => (item && typeof item === 'object' && !Array.isArray(item) ? Object.fromEntries(Object.keys(item).sort().map((name) => [name, item[name]])) : item);
export const splitEqual = (a, b) => Boolean(a && b) && a.body === b.body && Boolean(a.extend) === Boolean(b.extend) &&
  JSON.stringify(a.tool, sorted) === JSON.stringify(b.tool, sorted);

// What a tool is, in words: "XY plane", "Construction plane", "Axis X at 30°", "Flat face", "Curved face", "Body".
export function describeSplitTool(feature, format = String) {
  const tool = feature?.tool;
  if (!tool) return '';
  if (tool.kind === 'plane') return tool.ref.origin ? `${tool.ref.origin} plane` : tool.ref.construction ? 'Construction plane' : 'Face plane';
  if (tool.kind === 'axis') return `${tool.axis.axis ? `Axis ${tool.axis.axis.toUpperCase()}` : tool.axis.construction ? 'Construction axis' : 'Edge axis'} at ${format(tool.angle)}°`;
  if (tool.kind === 'face') return tool.planar === false ? 'Curved face' : 'Flat face';
  return 'Body';
}
export function describeSplit(feature, format = String) {
  const flat = feature.tool?.kind === 'face' && feature.tool.planar !== false;
  return `Split · ${describeSplitTool(feature, format)}${flat ? (feature.extend ? ' · Extended' : ' · Finite') : ''}`;
}
