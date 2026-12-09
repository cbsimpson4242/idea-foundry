// Create > Rib and Web (Fusion-style): thin walls grown from open sketch curves to the bodies around them. Pure data and
// validation, no DOM or kernel (the exact solids are in rib-kernel.js).
//
//   { id, type: 'rib', sketch, curves: [entity ids], thickness, thicknessSide, flip?, extent, depth?, depthFlip? }
//       curves         an open chain of sketch lines and arcs (in any order; it runs from the first selected curve's free end)
//       thickness      mm, across the sketch plane: thicknessSide 'symmetric' (half each side of the plane) or 'one' (all on the
//                      side of the plane's normal; `flip` puts it on the other side)
//       extent         'next' (To Next: the rib grows from the chain across the sketch plane, square to the chain, until the
//                      bodies stop it) or 'depth' (`depth` mm from the chain); `depthFlip` grows it to the chain's right
//                      instead of its left. The chain's ends are extended straight along their tangents to the bodies.
//   { id, type: 'web', sketch, curves: [entity ids], thickness, extent, depth?, flip? }
//       curves         sketch lines and arcs, each its own wall of `thickness` mm centred on the curve, in the sketch plane
//       extent         'next' (along the sketch normal, `flip` against it, until the bodies stop each wall) or 'depth' (`depth` mm)
//                      Each curve's ends are extended straight along their tangents to the bodies.
// Both join their walls to the bodies they meet; a wall the bodies do not stop is refused.

export const RIB_TYPES = ['rib', 'web'];
export const RIB_EXTENTS = ['next', 'depth'];
export const RIB_EXTENT_LABELS = { next: 'To Next', depth: 'Depth' };
export const RIB_SIDES = ['symmetric', 'one'];
export const RIB_SIDE_LABELS = { symmetric: 'Symmetric', one: 'One Direction' };
export const MAX_RIB = 10000;
export const isRib = (feature) => feature?.type === 'rib';
export const isWeb = (feature) => feature?.type === 'web';
export const isRibOrWeb = (feature) => isRib(feature) || isWeb(feature);
const isId = (value) => typeof value === 'string' && value.length > 0;
const positive = (value) => Number.isFinite(value) && value > 0 && value <= MAX_RIB;
const LABEL = { rib: 'Rib', web: 'Web' };

export function validateRib(feature) {
  const what = LABEL[feature?.type] ?? 'Rib';
  if (!isRibOrWeb(feature)) throw new Error('Unknown rib or web.');
  if (!isId(feature.sketch)) throw new Error(`${what} needs a sketch.`);
  const curves = feature.curves;
  if (!Array.isArray(curves) || !curves.length || curves.some((id) => !isId(id)) || new Set(curves).size !== curves.length) throw new Error(`Select the sketch curves of the ${what.toLowerCase()}.`);
  if (curves.length > 256) throw new Error('Select at most 256 sketch curves.');
  if (!positive(feature.thickness)) throw new Error('The thickness must be greater than zero.');
  if (!RIB_EXTENTS.includes(feature.extent)) throw new Error('Choose To Next or Depth.');
  if (feature.extent === 'depth' && !positive(feature.depth)) throw new Error('The depth must be greater than zero.');
  if (feature.extent !== 'depth' && feature.depth !== undefined) throw new Error('Only a Depth extent has a depth.');
  for (const key of ['flip', 'depthFlip']) if (feature[key] !== undefined && typeof feature[key] !== 'boolean') throw new Error(`${key} must be on or off.`);
  if (isRib(feature)) {
    if (!RIB_SIDES.includes(feature.thicknessSide)) throw new Error('Choose Symmetric or One Direction thickness.');
    if (feature.flip && feature.thicknessSide !== 'one') throw new Error('Flip only applies to a One Direction thickness.');
  } else if (feature.thicknessSide !== undefined || feature.depthFlip !== undefined) throw new Error('A web is centred on its curves and grows along the sketch normal.');
}
// The stored form: flags that are off are dropped.
export function normalizeRib(feature) {
  const next = { ...feature };
  for (const key of ['flip', 'depthFlip']) if (!next[key]) delete next[key];
  if (next.extent !== 'depth') delete next.depth;
  return next;
}
const sorted = (_key, item) => (item && typeof item === 'object' && !Array.isArray(item) ? Object.fromEntries(Object.keys(item).sort().map((name) => [name, item[name]])) : item);
const recipe = (feature) => { const { id, name, timelineSuppressed, ...rest } = normalizeRib(feature); return JSON.stringify(rest, sorted); };
export const ribEqual = (a, b) => Boolean(a && b) && a.type === b.type && recipe(a) === recipe(b);
export function describeRib(feature, format = String) {
  const parts = [LABEL[feature.type], `${format(feature.thickness)} mm`];
  if (isRib(feature)) parts.push(RIB_SIDE_LABELS[feature.thicknessSide]);
  parts.push(feature.extent === 'depth' ? `Depth ${format(feature.depth)} mm` : 'To Next');
  parts.push(`${feature.curves.length} ${feature.curves.length === 1 ? 'curve' : 'curves'}`);
  return parts.join(' · ');
}
