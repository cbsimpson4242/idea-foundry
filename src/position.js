import { frameOf, liftPlane, planePoint } from './frames.js';

// Where a feature sits before it is committed. A feature's sketch anchor (a box's first
// corner, a cylinder's centre) is at plane coordinates (u, v) on its support plane, and
// `lift` raises the whole feature along the plane normal. Together (u, v, lift) are the
// three position parameters; the world position of the anchor is
//   planePoint(support, u, v, lift)
// where `support` is the placement's own plane, before any lift. Pure maths, no DOM.
export const liftOf = (feature) => feature?.lift ?? 0;
export const supportOf = (resolved) => liftPlane(resolved.plane, -liftOf(resolved));

export const anchorWorld = (feature, support) => planePoint(support, feature.u, feature.v, liftOf(feature));

// The (u, v, lift) that put the anchor at a world point. Zero frame components are skipped so a
// single non-finite coordinate (half-typed text) only invalidates the parameter it belongs to
// on world-aligned planes, instead of poisoning all three through 0 × NaN.
export function positionAt(support, world) {
  const { right, up, normal, origin } = frameOf(support);
  const along = (axis, point) => axis.reduce((sum, component, index) => (component === 0 ? sum : sum + component * point[index]), 0);
  const clean = (value) => { const rounded = Math.round(value * 1e6) / 1e6; return rounded === 0 ? 0 : rounded; };
  return { u: clean(along(right, world)), v: clean(along(up, world)), lift: clean(along(normal, world) - along(normal, origin)) };
}

// The feature with its position parameters replaced; `lift` is stored only when non-zero.
export function withPosition(feature, { u, v, lift }) {
  const { lift: ignored, ...rest } = feature;
  return { ...rest, u, v, ...(lift === 0 ? {} : { lift }) };
}

// The feature translated by a world-space vector.
export function shiftFeature(feature, support, delta) {
  const world = anchorWorld(feature, support).map((value, axis) => value + delta[axis]);
  return withPosition(feature, positionAt(support, world));
}
