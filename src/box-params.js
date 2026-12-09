import { PLANE_NAMES, frameOf, isValidPlane, planePoint } from './frames.js';

// A box feature is a rectangle on a support plane (an origin plane or a flat face)
// extruded along the plane normal: `{ plane, u, v, length, width, height }`. (u, v) is the
// first corner in the plane's own axes; length (along u), width (along v) and height
// (along the normal) are signed and non-zero, so a rectangle can be sized in any
// direction, as in Fusion.
export const PLANES = Object.fromEntries(PLANE_NAMES.map((name) => {
  const { right, up, normal } = frameOf(name);
  return [name, { right, up, normal, label: `${name} plane` }];
}));
export { PLANE_NAMES, planePoint };
export const DEFAULT_HEIGHT = 25;
export const DEFAULT_BOX = Object.freeze({ plane: 'XY', u: 0, v: 0, length: 40, width: 30, height: 20 });

const SIZE_KEYS = ['length', 'width', 'height'];

export function validateBox(box) {
  const valid = box && typeof box === 'object' && isValidPlane(box.plane) &&
    Number.isFinite(box.u) && Number.isFinite(box.v) &&
    SIZE_KEYS.every((key) => Number.isFinite(box[key]) && box[key] !== 0);
  if (!valid) throw new Error('Box requires a placement plane and three non-zero finite dimensions.');
}

export const boxEqual = (a, b) => Boolean(a && b) && JSON.stringify(a.plane) === JSON.stringify(b.plane) && a.u === b.u && a.v === b.v &&
  SIZE_KEYS.every((key) => a[key] === b[key]);

// Axis-aligned world bounds of the box, whatever the signs of its dimensions and however
// its support plane is oriented (all eight corners are considered).
export function boxBounds(box) {
  const corners = [0, box.length].flatMap((du) => [0, box.width].flatMap((dv) => [0, box.height].map((height) => planePoint(box.plane, box.u + du, box.v + dv, height))));
  return { min: [0, 1, 2].map((axis) => Math.min(...corners.map((corner) => corner[axis]))), max: [0, 1, 2].map((axis) => Math.max(...corners.map((corner) => corner[axis]))) };
}

// Four rectangle corners in plane coordinates, in drawing order from the first corner.
export const rectCorners = ({ u, v, length, width }) => [[u, v], [u + length, v], [u + length, v + width], [u, v + width]];

// Rectangle between a fixed corner and a moving one (used when dragging a corner).
export const rectBetween = (fixed, moving) => ({ u: fixed[0], v: fixed[1], length: moving[0] - fixed[0], width: moving[1] - fixed[1] });

export const snapValue = (value, step) => step > 0 ? Math.round(value / step) * step : value;
export const snapPoint = ([u, v], step) => [snapValue(u, step), snapValue(v, step)].map((value) => Math.round(value * 1e9) / 1e9);

// Display text without floating-point dust: up to three decimals, no trailing zeros.
export const formatMm = (value) => String(Math.round(value * 1000) / 1000);

export const describeBox = (box) => `Box · ${SIZE_KEYS.map((key) => formatMm(box[key])).join(' × ')} mm`;
