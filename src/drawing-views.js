// Drawing views, the pure part (docs/DRAWINGS.md): view frames, projected views in first- or third-angle projection, alignment
// to the parent, scales. No DOM, no OpenCascade.
//
// A view frame is { normal, right, up }: unit vectors in model space, `normal` towards the viewer, right x up = normal (the same
// convention as view-orientation.js VIEW_FACES). The model is Z-up; Front looks along +Y from -Y.
import { VIEW_FACES } from './view-orientation.js';

const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const scale = (a, k) => a.map((value) => value * k);
const add = (a, b) => a.map((value, i) => value + b[i]);
const length = (a) => Math.hypot(...a);
const unit = (a) => { const l = length(a); return l > 0 ? scale(a, 1 / l) : null; };
// Exact quarter-turn frames stay exact: components within 1e-12 of 0 or +-1 are snapped.
const snap = (a) => a.map((value) => (Math.abs(value) < 1e-12 ? 0 : Math.abs(Math.abs(value) - 1) < 1e-12 ? Math.sign(value) : value));

export const STANDARD_ORIENTATIONS = ['front', 'back', 'top', 'bottom', 'left', 'right'];
export const ISO_ORIENTATIONS = ['iso-top-right', 'iso-top-left', 'iso-bottom-right', 'iso-bottom-left'];
export const ORIENTATIONS = [...STANDARD_ORIENTATIONS, ...ISO_ORIENTATIONS, 'current'];
export const ORIENTATION_LABELS = {
  front: 'Front', back: 'Back', top: 'Top', bottom: 'Bottom', left: 'Left', right: 'Right',
  'iso-top-right': 'Iso Top Right', 'iso-top-left': 'Iso Top Left', 'iso-bottom-right': 'Iso Bottom Right', 'iso-bottom-left': 'Iso Bottom Left',
  current: 'Current model view',
};
const FACE = Object.fromEntries(VIEW_FACES.map((face) => [face.name.toLowerCase(), face]));

// The isometric frame seen from the corner at `normal` (not unit), with the model's Z (or, looking straight down Z, -normal's
// horizontal part) projected as up.
export function pictorialFrame(normal, upHint = [0, 0, 1]) {
  const n = unit(normal);
  let up = add(upHint, scale(n, -dot(upHint, n)));
  if (length(up) < 1e-9) up = add([0, 1, 0], scale(n, -n[1]));
  up = unit(up);
  return { normal: snap(n), right: snap(cross(up, n)), up: snap(up) };
}

// The frame of a base view's orientation. `frame`: the stored frame of a 'current' view.
export function orientationFrame(orientation, frame = null) {
  if (FACE[orientation]) { const face = FACE[orientation]; return { normal: [...face.normal], right: [...face.right], up: [...face.up] }; }
  if (orientation.startsWith('iso-')) {
    const [, vertical, side] = orientation.split('-');
    // Seen from the front corner: front (-Y), the named side and top or bottom all show.
    return pictorialFrame([side === 'right' ? 1 : -1, -1, vertical === 'top' ? 1 : -1]);
  }
  if (orientation === 'current') {
    if (!frame) throw new Error('A view of the current model orientation needs its frame.');
    return checkedFrame(frame);
  }
  throw new Error(`Unknown view orientation ${orientation}.`);
}

// A stored frame { normal, up } made exactly orthonormal (right = up x normal).
export function checkedFrame({ normal, up }) {
  const n = unit(normal ?? []);
  if (!n || !Array.isArray(up) || up.length !== 3) throw new Error('A view frame needs a direction and an up vector.');
  const u = unit(add(up, scale(n, -dot(up, n))));
  if (!u) throw new Error('A view frame\'s up vector cannot be along its direction.');
  return { normal: snap(n), right: snap(cross(u, n)), up: snap(u) };
}

// The frame of a 'current' view from a camera pose (viewport.viewPose: position, target, up).
export function frameFromPose({ position, target, up }) {
  const normal = unit(position.map((value, i) => value - target[i]));
  if (!normal) throw new Error('The camera has no direction.');
  return checkedFrame({ normal, up });
}

// The frame of a view projected from `parent` towards `step` = [sx, sy] (each -1, 0 or 1: the side of the parent it is placed on).
// Orthographic steps follow the sheet's projection: in third angle the view placed to the right of the parent shows it from the
// right, in first angle from the left (ISO 128-30 / ASME Y14.3). A diagonal step makes an isometric view from that corner.
export function projectedFrame(parent, step, projection = 'third') {
  const [sx, sy] = step;
  const sign = projection === 'first' ? -1 : 1;
  if (sx && sy) return pictorialFrame(add(add(parent.normal, scale(parent.right, sx)), scale(parent.up, sy)), parent.up);
  if (sx) {
    const normal = scale(parent.right, sx * sign);
    return { normal: snap(normal), right: snap(cross(parent.up, normal)), up: [...parent.up] };
  }
  if (sy) {
    const normal = scale(parent.up, sy * sign);
    return { normal: snap(normal), right: [...parent.right], up: snap(cross(normal, parent.right)) };
  }
  throw new Error('A projected view must be placed to one side of its parent.');
}

export const isAligned = (view) => view.kind === 'projected' && (view.step[0] === 0 || view.step[1] === 0);

// The views of a sheet by id, and each view's frame (resolving its parents). Throws on a missing parent or a cycle.
export function sheetFrames(sheet) {
  const byId = new Map(sheet.views.map((view) => [view.id, view]));
  const frames = new Map();
  const visit = (view, depth) => {
    if (frames.has(view.id)) return frames.get(view.id);
    if (depth > sheet.views.length) throw new Error('The views of this sheet depend on each other in a cycle.');
    let frame;
    if (view.kind === 'base') frame = orientationFrame(view.orientation, view.frame ?? null);
    else {
      const parent = byId.get(view.parent);
      if (!parent) throw new Error(`View ${view.id} has no parent view.`);
      frame = projectedFrame(visit(parent, depth + 1), view.step, sheet.projection);
    }
    frames.set(view.id, frame);
    return frame;
  };
  sheet.views.forEach((view) => visit(view, 0));
  return frames;
}

// The base view a view descends from (itself for a base view).
export function baseOf(sheet, view) {
  const byId = new Map(sheet.views.map((item) => [item.id, item]));
  let current = view, guard = 0;
  while (current?.kind === 'projected' && guard++ <= sheet.views.length) current = byId.get(current.parent);
  return current ?? null;
}
// A projected view has its base view's scale and bodies.
export const viewScale = (sheet, view) => baseOf(sheet, view)?.scale ?? 1;
export const viewBodies = (sheet, view) => baseOf(sheet, view)?.bodies ?? { mode: 'visible' };

// Views placed from `view` (directly or further down), in sheet order.
export function dependentsOf(sheet, id) {
  const out = new Set();
  let grew = true;
  while (grew) {
    grew = false;
    for (const view of sheet.views) if (view.kind === 'projected' && (view.parent === id || out.has(view.parent)) && !out.has(view.id)) { out.add(view.id); grew = true; }
  }
  return sheet.views.filter((view) => out.has(view.id)).map((view) => view.id);
}

// Where a view may be put when dragged to `at` (sheet mm): an orthographic projected view stays in line with its parent (a view to
// the side keeps the parent's height, one above or below its horizontal position) and on its own side of it.
export function constrainedAt(sheet, view, at) {
  if (!isAligned(view)) return [...at];
  const parent = sheet.views.find((item) => item.id === view.parent);
  if (!parent) return [...at];
  const [sx, sy] = view.step;
  if (sx) return [sx > 0 ? Math.max(at[0], parent.at[0]) : Math.min(at[0], parent.at[0]), parent.at[1]];
  return [parent.at[0], sy > 0 ? Math.max(at[1], parent.at[1]) : Math.min(at[1], parent.at[1])];
}

// The side of `parent` a point dragged out from it is on: [sx, sy] (a diagonal when it lies within 22.5 degrees of one).
export function stepToward(parentAt, at) {
  const dx = at[0] - parentAt[0], dy = at[1] - parentAt[1];
  if (Math.hypot(dx, dy) < 1e-9) return null;
  const angle = Math.atan2(dy, dx) * 180 / Math.PI;
  const octant = ((Math.round(angle / 45) % 8) + 8) % 8;
  return [[1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1], [0, -1], [1, -1]][octant];
}

// ---- Scales -------------------------------------------------------------------------------------------------------------------------------
// ISO 5455 recommended scales, enlargement and reduction.
export const STANDARD_SCALES = [10, 5, 2, 1, 1 / 2, 1 / 5, 1 / 10, 1 / 20, 1 / 50, 1 / 100];
export const MIN_SCALE = 1e-4, MAX_SCALE = 1000;
const trimmed = (value) => String(Math.round(value * 1e6) / 1e6);
// 0.5 -> '1:2', 2 -> '2:1', 1 -> '1:1', 0.4 -> '1:2.5'.
export function formatScale(value) {
  if (!(value > 0)) return '';
  return value >= 1 ? `${trimmed(value)}:1` : `1:${trimmed(1 / value)}`;
}
// '1:2', '2:1', '1/2', '0.5', '2' -> the number; NaN when it is not a scale.
export function parseScale(text) {
  const source = String(text ?? '').trim().replace(',', '.');
  const ratio = /^([0-9]*\.?[0-9]+)\s*[:/]\s*([0-9]*\.?[0-9]+)$/.exec(source);
  const value = ratio ? Number(ratio[1]) / Number(ratio[2]) : /^[0-9]*\.?[0-9]+$/.test(source) ? Number(source) : NaN;
  return Number.isFinite(value) && value >= MIN_SCALE && value <= MAX_SCALE ? value : NaN;
}
// The largest standard scale at which a model `extent` ([width, height] mm) fits in `room` ([width, height] mm on the sheet).
export function fittingScale(extent, room) {
  for (const value of STANDARD_SCALES) if (extent[0] * value <= room[0] && extent[1] * value <= room[1]) return value;
  return STANDARD_SCALES.at(-1);
}

// ---- Kernel requests ----------------------------------------------------------------------------------------------------------------------
// What the analysis worker is asked for one view: its frame and its bodies (null: every body). Checked on both sides.
export function viewRequest(frame, bodies) {
  return { op: 'drawingView', normal: [...frame.normal], right: [...frame.right], bodies: bodies ? [...bodies] : null };
}
export function validateViewRequest(request) {
  const vector = (value) => Array.isArray(value) && value.length === 3 && value.every(Number.isFinite);
  if (!request || !vector(request.normal) || !vector(request.right)) throw new Error('A drawing view needs a direction and a right axis.');
  const normal = unit(request.normal), right = unit(request.right);
  if (!normal || !right || Math.abs(dot(normal, right)) > 1e-9) throw new Error('A drawing view\'s right axis must be at right angles to its direction.');
  if (request.bodies !== null && request.bodies !== undefined && !(Array.isArray(request.bodies) && request.bodies.every((id) => typeof id === 'string'))) throw new Error('A drawing view\'s bodies must be a list of body ids.');
  return { normal, right, up: cross(normal, right) };
}
