// Create > Mirror (Fusion's Solid tab): the stored recipe, its validation, equality, description and the reflection itself. Pure data
// and maths; the kernel (kernel.js) mirrors exact BRep bodies or replays the exact tools of earlier features through the plane.
//
//   { id, type: 'mirror', objectType, objects, plane, operation? }
//       objectType  'bodies'   objects are body ids; each is copied through the plane (operation 'new': a new body; 'join': fused
//                              with the bodies it touches, its original first among them)
//                   'features' objects are earlier timeline feature ids; their exact tool solids (or a dress-up's exact material
//                              change) are mirrored and applied again with the feature's own operation. Compute is Identical (the
//                              only mode Solid Pattern has): the mirrored tool is the mirror image of the original, it is not
//                              re-evaluated against the geometry on the other side.
//       plane       a plane object: { kind: 'plane', ref } (origin or construction plane) or a flat face { kind: 'face', ... }
//       operation   Bodies only: 'new' | 'join'
//
// Faces and Components are not offered (see docs/FEATURES.md).
import { validateObject } from './extrude-options.js';
import { resolveSupport } from './construction.js';

export const MIRROR_TYPES = ['bodies', 'features'];
export const MIRROR_TYPE_LABELS = { bodies: 'Bodies', features: 'Features' };
export const MIRROR_OPERATIONS = ['new', 'join'];
export const MIRROR_OPERATION_LABELS = { new: 'New Body', join: 'Join' };
export const MAX_MIRROR_OBJECTS = 256;
const fail = (message) => { throw new Error(message); };
const isId = (value) => typeof value === 'string' && value.length > 0;
export const isMirror = (feature) => feature?.type === 'mirror';
export const mirrorBodyId = (feature, source) => `${typeof feature === 'string' ? feature : feature.id}:mirror:${source}`;

export function validateMirror(feature) {
  if (!feature || typeof feature !== 'object') fail('Unknown mirror.');
  if (!MIRROR_TYPES.includes(feature.objectType)) fail('Choose what to mirror: Bodies or Features.');
  const { objects } = feature;
  if (!Array.isArray(objects) || !objects.length) fail(`Select the ${feature.objectType === 'features' ? 'features' : 'bodies'} to mirror.`);
  if (objects.length > MAX_MIRROR_OBJECTS) fail(`A mirror is limited to ${MAX_MIRROR_OBJECTS} objects.`);
  if (objects.some((id) => !isId(id)) || new Set(objects).size !== objects.length) fail('Each object can be mirrored once.');
  if (feature.id !== undefined && objects.includes(feature.id)) fail('A mirror cannot mirror itself.');
  if (feature.plane === undefined) fail('Select the mirror plane: an origin or construction plane, or a flat face.');
  validateObject(feature.plane, { what: 'mirror plane', allowBody: false, allowCurved: false });
  if (feature.objectType === 'bodies') {
    if (!MIRROR_OPERATIONS.includes(feature.operation)) fail('Choose the mirror operation: New Body or Join.');
  } else if (feature.operation !== undefined) fail('Mirrored features keep their own operations.');
  if (feature.compute !== undefined && feature.compute !== 'identical') fail('Only Identical compute is supported.');
}
function stable(value) {
  if (Array.isArray(value)) return value.map(stable);
  if (!value || typeof value !== 'object') return value;
  const source = value.kind === 'plane' ? (({ plane, ...rest }) => rest)(value) : value;
  return Object.fromEntries(Object.keys(source).filter((key) => source[key] !== undefined).sort().map((key) => [key, stable(source[key])]));
}
export const normalizeMirror = (feature) => { const next = { ...feature }; if (next.compute === 'identical') delete next.compute; return next; };
export const mirrorEqual = (a, b) => Boolean(a && b) && a.id === b.id && JSON.stringify(stable(normalizeMirror(a))) === JSON.stringify(stable(normalizeMirror(b)));
export function describeMirror(feature) {
  const count = feature.objects.length;
  const what = feature.objectType === 'features' ? (count === 1 ? 'feature' : 'features') : (count === 1 ? 'body' : 'bodies');
  const parts = ['Mirror', `${count} ${what}`];
  if (feature.objectType === 'bodies') parts.push(MIRROR_OPERATION_LABELS[feature.operation]);
  return parts.join(' · ');
}
// The mirror plane reference with its concrete `plane`, resolved against the features before this one.
export function resolveMirrorPlane(feature, ctx) {
  if (feature.plane?.kind !== 'plane') return feature;
  return { ...feature, plane: { ...feature.plane, plane: resolveSupport(feature.plane.ref, ctx) } };
}
// Reflection of a point through the plane { origin, normal } (normal of unit length).
export function reflectPoint(point, { origin, normal }) {
  const distance = (point[0] - origin[0]) * normal[0] + (point[1] - origin[1]) * normal[1] + (point[2] - origin[2]) * normal[2];
  return point.map((value, axis) => value - 2 * distance * normal[axis]);
}
