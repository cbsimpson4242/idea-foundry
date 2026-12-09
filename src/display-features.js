import { frameOf, planePoint } from './frames.js';
import { isPlaneRef, isRevolvedRef, resolveRevolved, resolveSupport } from './construction.js';

// Canvases and decals (Fusion's Insert ▸ Canvas / Decal): images that are timeline features but display only. They never make or
// change a body, are never part of an export, an analysis or a measurement, and are picked only when a canvas is Selectable.
//
//   { id, type: 'canvas', support, image, u, v, angle, scale: [sx, sy], flipH, flipV, opacity, through, selectable, renderable }
//       support  a plane reference of construction.js (origin plane, construction plane, flat face { face } or { frame })
//   { id, type: 'decal', target, image, u, v, angle, scale: [sx, sy], flipH, flipV, opacity, chain }
//       target   { plane: planeRef, body, index, center }     a flat face of `body` (the plane follows a primitive's face)
//              | { cylinder: revolvedRef, body, index, center }  a cylindrical face (unrolled round its axis)
//   image    { data: 'data:image/png;base64,...', mime, width, height, file }   the original file, kept in the project
//   u, v     the image centre in the support plane's coordinates (mm); on a cylinder u is the arc length round it from the
//            axis's zero direction and v the height along the axis
//   angle    degrees, counter-clockwise about the plane normal; scale [sx, sy] multiply the base size (MM_PER_PIXEL per pixel);
//            flipH / flipV mirror the image about its own vertical / horizontal centre line
//   opacity  0..100 (%); through: drawn over the bodies (Display Through); selectable: the Select tool can pick it;
//            renderable: kept for Fusion's render workspace (this app has none, so it changes nothing)
//   chain    a decal does not spread over neighbouring tangent faces (Chain Faces off); only false is supported
export const DISPLAY_TYPES = ['canvas', 'decal'];
export const isCanvas = (feature) => feature?.type === 'canvas';
export const isDecal = (feature) => feature?.type === 'decal';
export const isDisplayFeature = (feature) => DISPLAY_TYPES.includes(feature?.type);

export const MM_PER_PIXEL = 0.1;
// The largest image file a canvas or decal takes (the data URL is about 4/3 of it): a project with several stays far below the
// 400 MB project limit, and every Undo step that copies the document stays quick.
export const MAX_IMAGE_BYTES = 4 * 1024 * 1024;
export const MAX_IMAGE_PIXELS = 8192;
export const IMAGE_MIMES = ['image/png', 'image/jpeg', 'image/webp'];

const isId = (value) => typeof value === 'string' && value !== '';
const vector = (value) => Array.isArray(value) && value.length === 3 && value.every(Number.isFinite);
const fail = (message) => { throw new Error(message); };
const finite = (value, label) => { if (!Number.isFinite(value)) fail(`${label} must be a finite number.`); };
const bool = (value, label) => { if (typeof value !== 'boolean') fail(`${label} must be on or off.`); };

export function validateImage(image) {
  if (!image || typeof image !== 'object') fail('The image is missing.');
  if (!IMAGE_MIMES.includes(image.mime)) fail('The image must be a PNG, JPEG or WebP picture (an SVG is stored rasterised as PNG).');
  if (typeof image.data !== 'string' || !image.data.startsWith(`data:${image.mime};base64,`)) fail('The image data is not a data URL of its type.');
  if (image.data.length > Math.ceil(MAX_IMAGE_BYTES * 4 / 3) + 64) fail(`The image is larger than ${MAX_IMAGE_BYTES / 1048576} MB.`);
  for (const key of ['width', 'height']) if (!Number.isInteger(image[key]) || image[key] < 1 || image[key] > MAX_IMAGE_PIXELS) fail(`The image ${key} must be 1 to ${MAX_IMAGE_PIXELS} pixels.`);
  if (image.file !== undefined && (typeof image.file !== 'string' || image.file.length > 200)) fail('The image file name is invalid.');
}
function validatePlacement(feature) {
  finite(feature.u, 'The horizontal position');
  finite(feature.v, 'The vertical position');
  finite(feature.angle, 'The rotation');
  if (!Array.isArray(feature.scale) || feature.scale.length !== 2 || !feature.scale.every((value) => Number.isFinite(value) && value > 0)) fail('The scale must be positive in both directions.');
  bool(feature.flipH, 'Flip horizontal');
  bool(feature.flipV, 'Flip vertical');
  if (!Number.isFinite(feature.opacity) || feature.opacity < 0 || feature.opacity > 100) fail('The opacity must be between 0 and 100 %.');
}
export function validateDisplayFeature(feature) {
  if (!feature || typeof feature !== 'object' || !isId(feature.id) || !isDisplayFeature(feature)) fail('Unknown canvas or decal.');
  validateImage(feature.image);
  validatePlacement(feature);
  if (isCanvas(feature)) {
    if (!isPlaneRef(feature.support)) fail('A canvas sits on an origin or construction plane or on a flat face.');
    bool(feature.through, 'Display Through');
    bool(feature.selectable, 'Selectable');
    bool(feature.renderable, 'Renderable');
    if (feature.calibration !== undefined) {
      const c = feature.calibration;
      if (!c || typeof c !== 'object' || !Number.isFinite(c.distance) || !(c.distance > 0) || !Array.isArray(c.points) || c.points.length !== 2) fail('The canvas calibration is invalid.');
    }
    return;
  }
  const target = feature.target;
  if (!target || typeof target !== 'object' || !isId(target.body) || !Number.isInteger(target.index) || target.index < 0 || !vector(target.center)) fail('A decal needs the face it is applied to.');
  if ((target.plane === undefined) === (target.cylinder === undefined)) fail('A decal sits on one flat or cylindrical face.');
  if (target.plane !== undefined && !isPlaneRef(target.plane)) fail('The decal face plane is invalid.');
  if (target.cylinder !== undefined && !isRevolvedRef(target.cylinder)) fail('The decal cylinder is invalid.');
  if (feature.chain !== false) fail('Chain Faces is not available: a decal covers the one face it is applied to.');
}

// Resolved: a canvas gets its `plane`; a decal its `plane` (flat face) or `cylinder` axis { point, dir, xdir, radius }.
export function resolveDisplayFeature(feature, ctx) {
  validateDisplayFeature(feature);
  if (isCanvas(feature)) return { ...feature, plane: resolveSupport(feature.support, ctx) };
  if (feature.target.plane) return { ...feature, plane: resolveSupport(feature.target.plane, ctx) };
  const axis = resolveRevolved(feature.target.cylinder, ctx);
  if (axis.kind !== 'cylinder' || !(axis.radius > 0)) fail('A decal can be wrapped only round a cylinder.');
  return { ...feature, cylinder: { point: axis.point, dir: axis.dir, xdir: axis.xdir, radius: axis.radius } };
}

const stable = (value) => JSON.stringify(value, (key, item) => (item && typeof item === 'object' && !Array.isArray(item)
  ? Object.fromEntries(Object.keys(item).sort().map((name) => [name, item[name]])) : item));
export const displayFeatureEqual = (a, b) => {
  const strip = ({ plane, cylinder, ...rest }) => rest;
  return isDisplayFeature(a) && isDisplayFeature(b) && stable(strip(a)) === stable(strip(b));
};
export function describeDisplayFeature(feature, formatMm = String) {
  const size = imageSize(feature);
  const text = `${formatMm(size[0])} × ${formatMm(size[1])} mm`;
  return isCanvas(feature) ? `Canvas · ${feature.image.file ?? 'image'} · ${text}` : `Decal · ${feature.image.file ?? 'image'} · ${text}`;
}
export function displayFeatureName(features, index) {
  const { type } = features[index];
  return `${type === 'canvas' ? 'Canvas' : 'Decal'} ${features.slice(0, index + 1).filter((feature) => feature.type === type).length}`;
}

// ---- Placement maths ---------------------------------------------------------------------------------
// Width and height of the placed image, mm.
export const imageSize = (feature) => [feature.image.width * MM_PER_PIXEL * feature.scale[0], feature.image.height * MM_PER_PIXEL * feature.scale[1]];
// Image pixel (px, py; origin top-left, y down) -> plane coordinates (u, v) of the placed image, and back.
export function pixelToPlane(feature, [px, py]) {
  const [w, h] = imageSize(feature);
  let x = (px / feature.image.width - 0.5) * w;
  let y = (0.5 - py / feature.image.height) * h;
  if (feature.flipH) x = -x;
  if (feature.flipV) y = -y;
  const a = feature.angle * Math.PI / 180;
  return [feature.u + x * Math.cos(a) - y * Math.sin(a), feature.v + x * Math.sin(a) + y * Math.cos(a)];
}
export function planeToPixel(feature, [u, v]) {
  const [w, h] = imageSize(feature);
  const a = feature.angle * Math.PI / 180;
  const du = u - feature.u, dv = v - feature.v;
  let x = du * Math.cos(a) + dv * Math.sin(a);
  let y = -du * Math.sin(a) + dv * Math.cos(a);
  if (feature.flipH) x = -x;
  if (feature.flipV) y = -y;
  return [(x / w + 0.5) * feature.image.width, (0.5 - y / h) * feature.image.height];
}
// The four corners of a placed canvas in plane coordinates (top-left, top-right, bottom-right, bottom-left of the image).
export const imageCorners = (feature) => [[0, 0], [feature.image.width, 0], [feature.image.width, feature.image.height], [0, feature.image.height]].map((pixel) => pixelToPlane(feature, pixel));
// World position of plane coordinates of a resolved canvas or flat decal.
export const planeWorld = (resolved, [u, v]) => planePoint(resolved.plane, u, v, 0);

// Calibrate: the two picked image points (pixels) are `distance` mm apart. Returns the new scale and centre so that the image keeps
// its aspect ratio (both axes scale by the same factor, as Fusion's Calibrate does) and the first picked point stays where it is.
export function calibrate(feature, points, distance) {
  if (!Array.isArray(points) || points.length !== 2) fail('Pick two points on the canvas.');
  if (!(Number.isFinite(distance) && distance > 0)) fail('Type the real distance between the two points: a positive length.');
  const [a, b] = points.map((point) => pixelToPlane(feature, point));
  const current = Math.hypot(b[0] - a[0], b[1] - a[1]);
  if (!(current > 1e-9)) fail('The two calibration points coincide: pick two different points.');
  const factor = distance / current;
  const scale = feature.scale.map((value) => value * factor);
  // Scaling about the first point: the centre moves away from it by the same factor.
  const u = a[0] + (feature.u - a[0]) * factor;
  const v = a[1] + (feature.v - a[1]) * factor;
  return { ...feature, scale, u, v, calibration: { points: points.map((point) => [...point]), distance } };
}

// ---- Decal mapping -------------------------------------------------------------------------------------
// Texture coordinates of a world point on a decal's face: [s, t] in 0..1 inside the image (s right, t up), outside elsewhere.
export function decalTexel(resolved, point) {
  let u, v;
  if (resolved.plane) {
    const { right, up, origin } = frameOf(resolved.plane);
    const rel = point.map((value, axis) => value - origin[axis]);
    u = rel[0] * right[0] + rel[1] * right[1] + rel[2] * right[2];
    v = rel[0] * up[0] + rel[1] * up[1] + rel[2] * up[2];
  } else {
    const { point: base, dir, xdir, radius } = resolved.cylinder;
    const rel = point.map((value, axis) => value - base[axis]);
    const along = rel[0] * dir[0] + rel[1] * dir[1] + rel[2] * dir[2];
    const radial = rel.map((value, axis) => value - dir[axis] * along);
    const y = [dir[1] * xdir[2] - dir[2] * xdir[1], dir[2] * xdir[0] - dir[0] * xdir[2], dir[0] * xdir[1] - dir[1] * xdir[0]];
    const angle = Math.atan2(radial[0] * y[0] + radial[1] * y[1] + radial[2] * y[2], radial[0] * xdir[0] + radial[1] * xdir[1] + radial[2] * xdir[2]);
    u = angle * radius;
    v = along;
  }
  const [px, py] = planeToPixel(resolved, [u, v]);
  return [px / resolved.image.width, 1 - py / resolved.image.height];
}

// A new canvas or decal with Fusion's defaults: centred where it was placed, full opacity for decals and 50 % for canvases.
export function defaultCanvas({ id, support, image, u = 0, v = 0 }) {
  return { id, type: 'canvas', support, image, u, v, angle: 0, scale: [1, 1], flipH: false, flipV: false, opacity: 50, through: true, selectable: false, renderable: false };
}
export function defaultDecal({ id, target, image, u = 0, v = 0 }) {
  return { id, type: 'decal', target, image, u, v, angle: 0, scale: [1, 1], flipH: false, flipV: false, opacity: 100, chain: false };
}
