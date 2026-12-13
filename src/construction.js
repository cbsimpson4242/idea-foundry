import { PRIMITIVES } from './primitives.js';
import { NAMED_PLANES, canonicalPlane, frameOf, isValidPlane, liftPlane, planeFromNormal, planePoint } from './frames.js';
import { coordinates, curveOf } from './sketch-model.js';
import { parametric } from './sketch-curves.js';
import { validFaceName, validRefNames } from './face-names.js';

// Construction planes: reference geometry that is a timeline feature but never a body.
//   { id, type: 'plane', method, ...references, ...value }
// Every reference is symbolic where the geometry allows it (a face, edge or vertex is named by
// the feature that made it and the faces that bound it), so editing the earlier feature moves
// the plane. Geometry that no longer belongs to a feature (a body that was moved, edited or
// extruded) is stored as a fixed reference instead. `resolveConstruction` turns a feature into
// the concrete plane the rest of the document (and the viewport) uses; it only reads features
// that come EARLIER in the list, so forward and circular references are refused.
//
// Reference shapes
//   plane  { origin: 'XY' } | { face: { feature, normal } } | { construction: id } | { frame: plane }
//          A plane slot filled by picking a named face also stores the face's persistent name in the plane's `faceNames`
//          ({ [slot]: { body, faces, ... } }, face-names.js), so the plane follows that face when an earlier step moves it.
//   line   { axis: 'x' | 'y' | 'z' } | { edge: { feature, faces: [a, b] } } | { line: { point, dir } }
//          | { segment: { a, b } }
//   point  { point: 'origin' } | { xyz: [x, y, z] } | { vertex: { feature, faces: [a, b, c] } }
//   path   an `edge` or `segment` line, or { circle: { feature, cap } }
//   cylinder { feature }
// A snapshot of a body's edge, vertex or curved face (`segment`, `xyz`, `curve`, `surface`) picked on a named item also stores the
// item's persistent name in the step's `refNames` ({ [slot]: { body, name, meets? } }, face-names.js validRefNames), so the snapshot
// follows that item when an earlier step moves it (docs/TOPOLOGY_NAMING.md).
// Construction axes and points (construction-axes.js) add, wherever a line or point is taken:
//   line   { construction: axisId } | { sketchLine: { sketch, entity } }
//   point  { construction: pointId } | { sketchPoint: { sketch, point } }
//   path   { sketchCurve: { sketch, entity } } (any sketch curve)
//          | { curve: { kind: 'circle' | 'arc', center, normal, radius, start, sweep, body } } (a circular body edge, fixed)
//   center { circle } | { feature } (sphere, torus) | { sketchCurve } (circle, arc, ellipse) | { curve } | { surface } (sphere, torus)
//   revolved { feature } (cylinder, torus) | { surface: { kind: 'cylinder' | 'cone' | 'torus' | 'sphere', point, dir, xdir?, radius?, body } }
// The `body` inside a fixed curve or surface names the body it was picked on: the reference then depends on that body's
// feature, so deleting it is a repairable timeline error instead of a silently stale axis.
export const CONSTRUCTION_METHODS = ['offset', 'angle', 'midplane', 'twoEdges', 'threePoints', 'tangent', 'perpendicular', 'path'];

const TOL = 1e-6;
const PARALLEL = 1e-9;
const EXACT_AXIS = 1e-9;
const AXES = ['x', 'y', 'z'];
const AXIS_VECTORS = { x: [1, 0, 0], y: [0, 1, 0], z: [0, 0, 1] };

const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const scale = (a, factor) => a.map((value) => value * factor);
const norm = (a) => Math.hypot(...a);
const unit = (a) => scale(a, 1 / norm(a));
const isVector = (value) => Array.isArray(value) && value.length === 3 && value.every(Number.isFinite);
const isId = (value) => typeof value === 'string' && value !== '';
const planeThrough = (normal, point) => planeFromNormal(normal, point, EXACT_AXIS);

export const isPlane = (feature) => feature?.type === 'plane';
// Planes, axes and points: reference geometry that is a timeline feature but never a body.
export const CONSTRUCTION_TYPES = ['plane', 'axis', 'point'];
export const isConstruction = (feature) => CONSTRUCTION_TYPES.includes(feature?.type);

// ---- Reference classification (structure only) -----------------------------------
const only = (ref, key) => ref && typeof ref === 'object' && !Array.isArray(ref) && Object.keys(ref).length === 1 && Object.hasOwn(ref, key);
const facesList = (faces, count) => Array.isArray(faces) && faces.length === count && faces.every(isId) && new Set(faces).size === count;

export const isPlaneRef = (ref) => only(ref, 'origin') ? Object.hasOwn(NAMED_PLANES, ref.origin)
  : only(ref, 'face') ? isId(ref.face?.feature) && isId(ref.face?.normal)
    : only(ref, 'construction') ? isId(ref.construction)
      : only(ref, 'frame') ? isValidPlane(ref.frame) && typeof ref.frame !== 'string' : false;
const sketchRef = (value, key) => Boolean(value) && typeof value === 'object' && isId(value.sketch) && isId(value[key]);
const isCurveSnapshot = (value) => Boolean(value) && typeof value === 'object' && ['circle', 'arc'].includes(value.kind) && isVector(value.center) &&
  isVector(value.normal) && norm(value.normal) > 0 && Number.isFinite(value.radius) && value.radius > 0 && isVector(value.start) &&
  (value.kind === 'circle' || (Number.isFinite(value.sweep) && Math.abs(value.sweep) > 1e-9 && Math.abs(value.sweep) <= 2 * Math.PI + 1e-9)) &&
  (value.body === undefined || isId(value.body));
export const SURFACE_KINDS = ['cylinder', 'cone', 'torus', 'sphere'];
const isSurfaceSnapshot = (value) => Boolean(value) && typeof value === 'object' && SURFACE_KINDS.includes(value.kind) && isVector(value.point) &&
  (value.kind === 'sphere' || (isVector(value.dir) && norm(value.dir) > 0)) && (value.xdir === undefined || isVector(value.xdir)) &&
  (value.radius === undefined || (Number.isFinite(value.radius) && value.radius > 0)) && (value.body === undefined || isId(value.body));
export const isLineRef = (ref) => only(ref, 'axis') ? AXES.includes(ref.axis)
  : only(ref, 'edge') ? isId(ref.edge?.feature) && facesList(ref.edge?.faces, 2)
    : only(ref, 'line') ? isVector(ref.line?.point) && isVector(ref.line?.dir) && norm(ref.line.dir) > 0
      : only(ref, 'segment') ? isVector(ref.segment?.a) && isVector(ref.segment?.b) && norm(sub(ref.segment.a, ref.segment.b)) > TOL
        : only(ref, 'construction') ? isId(ref.construction)
          : only(ref, 'sketchLine') ? sketchRef(ref.sketchLine, 'entity') : false;
export const isPointRef = (ref) => only(ref, 'point') ? ref.point === 'origin'
  : only(ref, 'xyz') ? isVector(ref.xyz)
    : only(ref, 'vertex') ? isId(ref.vertex?.feature) && facesList(ref.vertex?.faces, 3)
      : only(ref, 'construction') ? isId(ref.construction)
        : only(ref, 'sketchPoint') ? sketchRef(ref.sketchPoint, 'point') : false;
export const isPathRef = (ref) => only(ref, 'circle') ? isId(ref.circle?.feature) && isId(ref.circle?.cap)
  : only(ref, 'sketchCurve') ? sketchRef(ref.sketchCurve, 'entity')
    : only(ref, 'curve') ? isCurveSnapshot(ref.curve)
      : (only(ref, 'edge') || only(ref, 'segment')) && isLineRef(ref);
export const isCenterRef = (ref) => (only(ref, 'circle') && isPathRef(ref)) || (only(ref, 'feature') && isId(ref.feature))
  || (only(ref, 'sketchCurve') && isPathRef(ref)) || (only(ref, 'curve') && isPathRef(ref))
  || (only(ref, 'surface') && isSurfaceSnapshot(ref.surface) && ['sphere', 'torus'].includes(ref.surface.kind));
export const isRevolvedRef = (ref) => (only(ref, 'feature') && isId(ref.feature)) || (only(ref, 'surface') && isSurfaceSnapshot(ref.surface) && ref.surface.kind !== 'sphere');
export const isCylinderRef = (ref) => (Boolean(ref) && typeof ref === 'object' && isId(ref.feature)) || (only(ref, 'surface') && isSurfaceSnapshot(ref.surface) && ref.surface.kind === 'cylinder');

// What each method needs, in the order a user supplies it. `kind` is the reference class,
// `optional` slots may stay empty. `value` is the numeric parameter (stored under that key).
export const METHOD_SPECS = {
  offset: { label: 'Offset Plane', slots: [{ key: 'support', kind: 'plane', label: 'Plane', prompt: 'Select a plane or flat face to offset from' }], value: { key: 'distance', label: 'Distance', unit: 'mm', initial: 10 } },
  angle: { label: 'Plane at Angle', slots: [{ key: 'axis', kind: 'line', label: 'Axis', prompt: 'Select a straight edge, a construction axis or an origin axis' }, { key: 'support', kind: 'plane', label: 'Reference', optional: true, prompt: 'Optionally select the plane the angle is measured from' }], value: { key: 'angle', label: 'Angle', unit: 'deg', initial: 45 } },
  midplane: { label: 'Midplane', slots: [{ key: 'a', kind: 'plane', label: 'Plane 1', prompt: 'Select the first plane or face' }, { key: 'b', kind: 'plane', label: 'Plane 2', prompt: 'Select the second plane or face' }], value: null },
  twoEdges: { label: 'Plane Through Two Edges', slots: [{ key: 'a', kind: 'line', label: 'Edge 1', prompt: 'Select the first edge, sketch line or axis' }, { key: 'b', kind: 'line', label: 'Edge 2', prompt: 'Select the second edge, sketch line or axis' }], value: null },
  threePoints: { label: 'Plane Through Three Points', slots: [{ key: 'p0', kind: 'point', label: 'Point 1', prompt: 'Select the first vertex, sketch point, construction point or the origin' }, { key: 'p1', kind: 'point', label: 'Point 2', prompt: 'Select the second point' }, { key: 'p2', kind: 'point', label: 'Point 3', prompt: 'Select the third point' }], value: null },
  tangent: { label: 'Tangent Plane', slots: [{ key: 'cylinder', kind: 'cylinder', label: 'Cylinder', prompt: 'Select a cylinder wall' }, { key: 'point', kind: 'point', label: 'Point', optional: true, prompt: 'Optionally select the point the plane touches the cylinder at (a vertex, sketch point or construction point)' }], value: { key: 'angle', label: 'Angle', unit: 'deg', initial: 0 } },
  perpendicular: { label: 'Plane Perpendicular to Plane', slots: [{ key: 'support', kind: 'plane', label: 'Plane', prompt: 'Select the plane to stand square to' }, { key: 'axis', kind: 'line', label: 'Axis', prompt: 'Select the straight edge, sketch line or axis the plane contains' }], value: null },
  path: { label: 'Plane Along Path', slots: [{ key: 'path', kind: 'path', label: 'Path', prompt: 'Select an edge (straight or circular) or a sketch curve' }], value: { key: 'position', label: 'Position', unit: '%', initial: 50 } },
};
export const REFERENCE_CHECKS = { plane: isPlaneRef, line: isLineRef, point: isPointRef, path: isPathRef, cylinder: isCylinderRef, center: isCenterRef, revolved: isRevolvedRef };

// The references a feature holds, as [slot, ref] pairs (three-point features hold a list).
export function referencesOf(feature) {
  if (feature.method === 'threePoints') return (feature.points ?? []).map((ref, index) => [`p${index}`, ref]);
  return METHOD_SPECS[feature.method].slots.map(({ key }) => [key, feature[key]]).filter(([, ref]) => ref !== undefined);
}

// Structure and numbers only; what a reference points to is checked when it is resolved.
export function validateConstruction(feature) {
  if (!feature || typeof feature !== 'object' || !isId(feature.id) || !CONSTRUCTION_METHODS.includes(feature.method)) throw new Error('Unknown construction plane method.');
  const need = (ok, message) => { if (!ok) throw new Error(message); };
  const finite = (key, label) => need(Number.isFinite(feature[key]), `${label} must be a finite number.`);
  switch (feature.method) {
    case 'offset':
      need(isPlaneRef(feature.support), 'Offset Plane needs a support plane or face.');
      finite('distance', 'Offset distance');
      break;
    case 'angle':
      need(isLineRef(feature.axis), 'Plane at Angle needs an axis: a straight edge, a construction axis or an origin axis.');
      need(feature.support === undefined || isPlaneRef(feature.support), 'The reference of Plane at Angle must be a plane or flat face.');
      finite('angle', 'Angle');
      break;
    case 'midplane':
      need(isPlaneRef(feature.a) && isPlaneRef(feature.b), 'Midplane needs two planes or faces.');
      break;
    case 'twoEdges':
      need(isLineRef(feature.a) && isLineRef(feature.b), 'A plane through two edges needs two straight edges or axes.');
      break;
    case 'threePoints':
      need(Array.isArray(feature.points) && feature.points.length === 3, 'Three points are required.');
      need(feature.points.every(isPointRef), 'Each of the three points must be a vertex, a sketch point, a construction point or the origin.');
      break;
    case 'tangent':
      need(isCylinderRef(feature.cylinder), 'A tangent plane needs a cylinder.');
      need(feature.point === undefined || isPointRef(feature.point), 'The point of a tangent plane must be a vertex, a sketch point or a construction point.');
      finite('angle', 'Angle');
      break;
    case 'perpendicular':
      need(isPlaneRef(feature.support), 'A perpendicular plane needs a reference plane or face.');
      need(isLineRef(feature.axis), 'A perpendicular plane needs a straight edge or axis that it contains.');
      break;
    case 'path':
      need(isPathRef(feature.path), 'Plane Along Path needs an edge or a sketch curve as its path.');
      finite('position', 'Position');
      need(feature.position >= 0 && feature.position <= 100, 'Position must be between 0 and 100 percent.');
      break;
    default:
  }
  // The persistent names of faces picked for plane slots (face-names.js), beside the slot references: { [slot]: { body, faces, ... } }.
  if (feature.faceNames !== undefined) {
    const slots = new Set((METHOD_SPECS[feature.method]?.slots ?? []).filter(({ kind }) => kind === 'plane').map(({ key }) => key));
    need(Boolean(feature.faceNames) && typeof feature.faceNames === 'object' && !Array.isArray(feature.faceNames) && Object.keys(feature.faceNames).length > 0, 'The face names of this plane are not valid.');
    for (const [slot, name] of Object.entries(feature.faceNames)) need(slots.has(slot) && feature[slot] !== undefined && validFaceName(name, { body: true }), 'The face names of this plane are not valid.');
  }
  // The persistent names of the edges, vertices and curved faces picked for the fixed snapshots (face-names.js validRefNames).
  if (feature.refNames !== undefined) need(validRefNames(feature, new Set(referencesOf(feature).map(([slot]) => slot))), 'The reference names of this plane are not valid.');
}

// ---- Resolution --------------------------------------------------------------------
// `ctx`: { before: resolved features that come earlier, ids: Set of every id in the document }.
function lookup(id, ctx) {
  const found = ctx.before.find((feature) => feature.id === id);
  if (found) return found;
  throw new Error(ctx.ids?.has(id) ? 'A reference points to a later feature in the timeline (circular or forward reference).' : 'A feature this plane refers to no longer exists.');
}
const solid = (feature, type) => {
  if (!feature || !Object.hasOwn(PRIMITIVES, feature.type) || (type && feature.type !== type)) throw new Error(type ? `The reference is not a ${type}.` : 'The reference is not a solid feature.');
  return feature;
};

// The plane a support reference names, in canonical form. Placement references use the same shapes.
export function resolveSupport(ref, ctx) {
  if (!isPlaneRef(ref)) throw new Error('A plane or flat face is required.');
  if (ref.origin !== undefined) return canonicalPlane(ref.origin);
  if (ref.frame) return canonicalPlane(ref.frame);
  if (ref.construction !== undefined) {
    const owner = lookup(ref.construction, ctx);
    if (!isPlane(owner)) throw new Error('The reference is not a construction plane.');
    return owner.plane;
  }
  const owner = lookup(ref.face.feature, ctx);
  const face = Object.hasOwn(PRIMITIVES, owner.type) && PRIMITIVES[owner.type].faces(owner).find(({ normal }) => normal === ref.face.normal);
  if (!face) throw new Error('The face this feature sits on no longer exists.');
  return face.plane;
}

// ---- Solid geometry: box corners and edges, cylinder caps and walls -------------------
const sameFaces = (a, b) => a.length === b.length && [...a].sort().every((face, index) => face === [...b].sort()[index]);
function boxCorners(box) {
  const faces = PRIMITIVES.box.faces(box);
  const corners = [];
  for (const iu of [0, 1]) {
    for (const iv of [0, 1]) {
      for (const ih of [0, 1]) {
        const point = planePoint(box.plane, box.u + iu * box.length, box.v + iv * box.width, ih * box.height);
        const on = faces.filter(({ plane }) => {
          const { normal, origin } = frameOf(plane);
          return Math.abs(dot(normal, sub(point, origin))) <= TOL;
        }).map(({ normal }) => normal);
        corners.push({ index: [iu, iv, ih], point, faces: on });
      }
    }
  }
  return corners;
}
// Straight edges of a box; each runs from `a` to `b`, oriented toward increasing coordinates.
export function boxEdges(box) {
  const corners = boxCorners(box);
  const edges = [];
  for (const first of corners) {
    for (const second of corners) {
      if (first.index.join('') >= second.index.join('')) continue;
      if (first.index.filter((value, axis) => value !== second.index[axis]).length !== 1) continue;
      const shared = first.faces.filter((face) => second.faces.includes(face));
      if (shared.length !== 2) continue;
      const along = sub(second.point, first.point);
      const lead = along.find((value) => Math.abs(value) > 1e-9);
      edges.push(lead > 0 ? { faces: shared, a: first.point, b: second.point } : { faces: shared, a: second.point, b: first.point });
    }
  }
  return edges;
}
export const boxVertices = (box) => boxCorners(box).map(({ point, faces }) => ({ faces, point }));

function cylinderParts(cylinder) {
  const { right, up, normal } = frameOf(cylinder.plane);
  const radius = Math.abs(cylinder.diameter) / 2;
  const bottom = planePoint(cylinder.plane, cylinder.u, cylinder.v, 0);
  const top = planePoint(cylinder.plane, cylinder.u, cylinder.v, cylinder.height);
  return { right, up, normal, radius, bottom, top };
}
function capCircle(cylinder, cap) {
  const faces = PRIMITIVES.cylinder.faces(cylinder);
  const index = faces.findIndex(({ normal }) => normal === cap);
  if (index < 0) throw new Error('The cylinder cap this path sits on no longer exists.');
  const parts = cylinderParts(cylinder);
  // faces() lists the bottom cap first and the top cap second.
  return { ...parts, center: index === 0 ? parts.bottom : parts.top };
}

// ---- References -> geometry ---------------------------------------------------------------
function boxOf(feature) {
  return solid(feature, 'box');
}
// A construction feature of the wanted type (resolved: planes carry `plane`, axes `line`, points `xyz`).
function constructionOf(id, ctx, type) {
  const owner = lookup(id, ctx);
  if (owner.type !== type) throw new Error(`The reference is not a construction ${type}.`);
  return owner;
}
// A sketch before this feature, resolved onto its plane, and the world position of one of its points.
function sketchOf(id, ctx) {
  const owner = lookup(id, ctx);
  if (owner.type !== 'sketch' || !owner.plane) throw new Error('The reference is not a sketch.');
  return owner;
}
const sketchWorld = (sketch, [u, v]) => planePoint(sketch.plane, u, v, 0);
const sketchDirection = (sketch, [du, dv]) => { const { right, up } = frameOf(sketch.plane); return add(scale(right, du), scale(up, dv)); };
function sketchCurve(ref, ctx) {
  const sketch = sketchOf(ref.sketch, ctx);
  const entity = sketch.entities.find((item) => item.id === ref.entity);
  if (!entity) throw new Error('The sketch curve this refers to no longer exists.');
  const curve = curveOf(sketch, entity);
  if (!curve) throw new Error('The sketch curve this refers to has lost a point.');
  return { sketch, entity, curve };
}
export function resolveLine(ref, ctx) {
  if (!isLineRef(ref)) throw new Error('A straight edge or an origin axis is required.');
  if (ref.axis) return { point: [0, 0, 0], dir: AXIS_VECTORS[ref.axis], finite: false };
  if (ref.line) return { point: ref.line.point, dir: unit(ref.line.dir), finite: false };
  if (ref.segment) return { point: ref.segment.a, dir: unit(sub(ref.segment.b, ref.segment.a)), a: ref.segment.a, b: ref.segment.b, finite: true };
  if (ref.construction) {
    const { line } = constructionOf(ref.construction, ctx, 'axis');
    return { point: line.point, dir: unit(line.dir), finite: false };
  }
  if (ref.sketchLine) {
    const { sketch, curve } = sketchCurve(ref.sketchLine, ctx);
    if (curve.kind !== 'line') throw new Error('The sketch curve is not a straight line.');
    const a = sketchWorld(sketch, curve.a);
    const b = sketchWorld(sketch, curve.b);
    return { point: a, dir: unit(sub(b, a)), a, b, finite: true };
  }
  const owner = lookup(ref.edge.feature, ctx);
  if (owner.type === 'cylinder') throw new Error('Only the straight edges of a box can be used; this edge is not straight.');
  const edge = boxEdges(boxOf(owner)).find(({ faces }) => sameFaces(faces, ref.edge.faces));
  if (!edge) throw new Error('The edge this plane refers to no longer exists.');
  return { point: edge.a, dir: unit(sub(edge.b, edge.a)), a: edge.a, b: edge.b, finite: true };
}
export function resolvePoint(ref, ctx) {
  if (!isPointRef(ref)) throw new Error('A vertex or the origin is required.');
  if (ref.point) return [0, 0, 0];
  if (ref.xyz) return ref.xyz;
  if (ref.construction) return constructionOf(ref.construction, ctx, 'point').xyz;
  if (ref.sketchPoint) {
    const sketch = sketchOf(ref.sketchPoint.sketch, ctx);
    const at = coordinates(sketch, ref.sketchPoint.point);
    if (!at) throw new Error('The sketch point this refers to no longer exists.');
    return sketchWorld(sketch, at);
  }
  const owner = boxOf(lookup(ref.vertex.feature, ctx));
  const corner = boxVertices(owner).find(({ faces }) => sameFaces(faces, ref.vertex.faces));
  if (!corner) throw new Error('The vertex this plane refers to no longer exists.');
  return corner.point;
}
// A unit vector perpendicular to `dir` (for curves and surfaces that carry no reference direction of their own).
const perpendicularTo = (dir) => unit(cross(dir, Math.abs(dir[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0]));
// The axis of a cylinder, cone or torus: { kind, point, dir, xdir, radius? }. `xdir` is the zero-angle direction about it.
export function resolveRevolved(ref, ctx) {
  if (ref?.surface) {
    if (!isRevolvedRef(ref)) throw new Error('Select a cylindrical, conical or toroidal face.');
    const { kind, point, dir, xdir, radius } = ref.surface;
    const axis = unit(dir);
    const zero = xdir ? unit(sub(xdir, scale(axis, dot(xdir, axis)))) : perpendicularTo(axis);
    return { kind, point, dir: axis, xdir: zero, ...(radius ? { radius } : {}) };
  }
  if (!isRevolvedRef(ref) && !isCylinderRef(ref)) throw new Error('Select a cylindrical, conical or toroidal face.');
  const owner = lookup(ref.feature, ctx);
  if (owner.type === 'cylinder') {
    const { right, normal, radius, bottom } = cylinderParts(owner);
    return { kind: 'cylinder', point: bottom, dir: normal, xdir: right, radius, height: owner.height };
  }
  if (owner.type === 'torus') {
    const { right, normal, origin } = { ...frameOf(owner.plane), origin: planePoint(owner.plane, owner.u, owner.v, 0) };
    return { kind: 'torus', point: origin, dir: normal, xdir: right };
  }
  throw new Error('The reference is not a cylinder, cone or torus.');
}
// The centre of a circle, arc, ellipse, sphere or torus.
export function resolveCenter(ref, ctx) {
  if (!isCenterRef(ref)) throw new Error('Select a circular edge, a sketch circle or arc, a sphere or a torus.');
  if (ref.circle) return capCircle(solid(lookup(ref.circle.feature, ctx), 'cylinder'), ref.circle.cap).center;
  if (ref.curve) return ref.curve.center;
  if (ref.surface) return ref.surface.point;
  if (ref.sketchCurve) {
    const { sketch, curve } = sketchCurve(ref.sketchCurve, ctx);
    if (!['circle', 'arc', 'ellipse', 'ellipseArc'].includes(curve.kind)) throw new Error('The sketch curve has no centre: select a circle, an arc or an ellipse.');
    return sketchWorld(sketch, curve.c);
  }
  const owner = lookup(ref.feature, ctx);
  if (owner.type === 'sphere' || owner.type === 'torus') return planePoint(owner.plane, owner.u, owner.v, 0);
  throw new Error('The reference is not a sphere or a torus.');
}

// ---- Paths: a curve with a start, a direction and a length ----------------------------------------
// resolvePath(ref, ctx) -> { kind, length, closed, at(fraction) -> { point, tangent } (unit tangent), fraction(distance) }.
// Lines, circles and arcs run at constant speed, so a fraction of the length is the same fraction of the parameter; ellipses
// and splines are measured by numeric arc length (Gauss-Legendre on 64 pieces per span, then Newton on the parameter).
const GAUSS = [[-0.9061798459386640, 0.2369268850561891], [-0.5384693101056831, 0.4786286704993665], [0, 0.5688888888888889],
  [0.5384693101056831, 0.4786286704993665], [0.9061798459386640, 0.2369268850561891]];
function arcLengthTable(speed, t1, pieces) {
  const cumulative = [0];
  for (let i = 0; i < pieces; i++) {
    const lo = t1 * i / pieces, hi = t1 * (i + 1) / pieces, half = (hi - lo) / 2, mid = (hi + lo) / 2;
    cumulative.push(cumulative[i] + GAUSS.reduce((sum, [x, w]) => sum + w * speed(mid + half * x), 0) * half);
  }
  const lengthTo = (t) => {
    const i = Math.min(pieces - 1, Math.max(0, Math.floor(t / t1 * pieces)));
    const lo = t1 * i / pieces, half = (t - lo) / 2, mid = (t + lo) / 2;
    return cumulative[i] + (half > 0 ? GAUSS.reduce((sum, [x, w]) => sum + w * speed(mid + half * x), 0) * half : 0);
  };
  const total = cumulative[pieces];
  const paramAt = (distance) => {
    const d = Math.max(0, Math.min(total, distance));
    let i = 0;
    while (i < pieces - 1 && cumulative[i + 1] < d) i++;
    let t = t1 * (i + (cumulative[i + 1] > cumulative[i] ? (d - cumulative[i]) / (cumulative[i + 1] - cumulative[i]) : 0)) / pieces;
    for (let k = 0; k < 30; k++) {
      const v = speed(t);
      if (!(v > 1e-300)) break;
      const next = Math.max(0, Math.min(t1, t - (lengthTo(t) - d) / v));
      if (Math.abs(next - t) <= 1e-15 * Math.max(1, t1)) { t = next; break; }
      t = next;
    }
    return t;
  };
  return { total, paramAt };
}
const circularPath = (center, normal, start, sweep, kind) => {
  const n = unit(normal);
  const radial = sub(start, center);
  const radius = norm(radial);
  return {
    kind, closed: kind === 'circle', length: radius * Math.abs(sweep), center, normal: n, radius,
    at(fraction) {
      const angle = sweep * fraction;
      const r = rotate(radial, n, angle * 180 / Math.PI);
      const tangent = unit(scale(cross(n, r), Math.sign(sweep) || 1));
      return { point: add(center, r), tangent };
    },
  };
};
export function resolvePath(ref, ctx) {
  if (!isPathRef(ref)) throw new Error('Select a straight or circular edge, or a sketch curve.');
  let path;
  if (ref.circle) {
    const circle = capCircle(solid(lookup(ref.circle.feature, ctx), 'cylinder'), ref.circle.cap);
    // Counter-clockwise about the cap's plane normal, starting on the cylinder's sketch X axis.
    path = circularPath(circle.center, circle.normal, add(circle.center, scale(circle.right, circle.radius)), 2 * Math.PI, 'circle');
  } else if (ref.curve) {
    const { kind, center, normal, start, sweep } = ref.curve;
    const radial = sub(start, center);
    const n = unit(sub(normal, scale(unit(radial), dot(normal, unit(radial)))));
    path = circularPath(center, n, start, kind === 'circle' ? 2 * Math.PI : sweep, kind);
  } else if (ref.sketchCurve) {
    const { sketch, curve } = sketchCurve(ref.sketchCurve, ctx);
    const pc = parametric(curve);
    const speed = (t) => Math.hypot(...pc.d1(t));
    const constant = ['line', 'circle', 'arc'].includes(curve.kind);
    const table = constant ? null : arcLengthTable(speed, pc.t1, curve.kind === 'spline' ? 64 * pc.model.spans.length : 256);
    const length = constant ? speed(0) * pc.t1 : table.total;
    path = {
      kind: curve.kind, closed: pc.closed, length,
      at(fraction) {
        const t = constant ? pc.t1 * fraction : table.paramAt(length * fraction);
        return { point: sketchWorld(sketch, pc.at(t)), tangent: unit(sketchDirection(sketch, pc.d1(t))) };
      },
    };
  } else {
    const line = resolveLine(ref, ctx);
    path = { kind: 'line', closed: false, length: norm(sub(line.b, line.a)), at: (fraction) => ({ point: add(line.a, scale(sub(line.b, line.a), fraction)), tangent: line.dir }) };
  }
  if (!(path.length > TOL)) throw new Error('The path has no length.');
  return path;
}
const cylinderOf = (ref, ctx) => {
  if (!isCylinderRef(ref)) throw new Error('A cylinder is required.');
  const owner = solid(lookup(ref.feature, ctx), 'cylinder');
  return owner;
};
// Bottom centre, axis, zero-angle direction and radius of a primitive cylinder or of a cylindrical face snapshot.
function cylinderAxis(ref, ctx) {
  if (ref.surface) {
    const axis = resolveRevolved(ref, ctx);
    if (axis.kind !== 'cylinder' || !axis.radius) throw new Error('A tangent plane needs a cylinder.');
    const up = cross(axis.dir, axis.xdir);
    return { right: axis.xdir, up, normal: axis.dir, radius: axis.radius, bottom: axis.point, height: 0 };
  }
  const owner = cylinderOf(ref, ctx);
  return { ...cylinderParts(owner), height: owner.height };
}

// Rodrigues rotation of `vector` about the unit `axis` by `degrees`.
const rotate = (vector, axis, degrees) => {
  const angle = degrees * Math.PI / 180;
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  return add(add(scale(vector, c), scale(cross(axis, vector), s)), scale(axis, dot(axis, vector) * (1 - c)));
};

const containsLine = (plane, line) => {
  const { normal, origin } = frameOf(plane);
  return Math.abs(dot(normal, line.dir)) <= 1e-7 && Math.abs(dot(normal, sub(line.point, origin))) <= TOL;
};

// The tangent plane's cylinder frame: zero angle on the cylinder's sketch X axis, or (with a point) where the point is.
function tangentFrame(feature, ctx) {
  const parts = cylinderAxis(feature.cylinder, ctx);
  if (feature.point === undefined) return parts;
  const at = resolvePoint(feature.point, ctx);
  const radial = sub(sub(at, parts.bottom), scale(parts.normal, dot(sub(at, parts.bottom), parts.normal)));
  if (norm(radial) <= TOL) throw new Error('The point lies on the cylinder axis, so it does not say where the plane touches.');
  const right = unit(radial);
  return { ...parts, right, up: cross(parts.normal, right) };
}

// ---- The eight methods ------------------------------------------------------------------------
const METHODS = {
  offset(feature, ctx) {
    return canonicalPlane(liftPlane(resolveSupport(feature.support, ctx), feature.distance));
  },
  angle(feature, ctx) {
    const line = resolveLine(feature.axis, ctx);
    let reference;
    if (feature.support) {
      const plane = resolveSupport(feature.support, ctx);
      if (!containsLine(plane, line)) throw new Error('The reference plane does not contain the axis, so the angle cannot be measured from it.');
      reference = frameOf(plane).normal;
    } else {
      // Zero degrees is the plane through the axis that is closest to horizontal (XZ for a vertical axis).
      const up = sub([0, 0, 1], scale(line.dir, line.dir[2]));
      reference = norm(up) > 1e-6 ? unit(up) : [0, -1, 0];
    }
    return planeThrough(rotate(reference, line.dir, feature.angle), line.point);
  },
  midplane(feature, ctx) {
    const first = frameOf(resolveSupport(feature.a, ctx));
    const second = frameOf(resolveSupport(feature.b, ctx));
    const n1 = first.normal;
    const n2 = second.normal;
    const c1 = dot(first.origin, n1);
    if (norm(cross(n1, n2)) <= PARALLEL) {
      // Parallel (either facing): halfway between them, along the first plane's normal.
      const c2 = dot(second.origin, n1);
      if (Math.abs(c1 - c2) <= TOL) throw new Error('The two planes coincide, so there is no plane between them.');
      return planeThrough(n1, scale(n1, (c1 + c2) / 2));
    }
    // Otherwise the plane of equal signed distance from both (it contains their line of intersection).
    const m = sub(n1, n2);
    const c = c1 - dot(second.origin, n2);
    return planeThrough(m, scale(m, c / dot(m, m)));
  },
  twoEdges(feature, ctx) {
    const first = resolveLine(feature.a, ctx);
    const second = resolveLine(feature.b, ctx);
    const turn = cross(first.dir, second.dir);
    const gap = sub(second.point, first.point);
    if (norm(turn) <= PARALLEL) {
      const normal = cross(first.dir, gap);
      if (norm(normal) <= TOL) throw new Error('The two edges are collinear (the same line), so they do not define one plane.');
      return planeThrough(normal, first.point);
    }
    if (Math.abs(dot(gap, unit(turn))) > TOL) throw new Error('The two edges are skew: they are not in one plane.');
    return planeThrough(turn, first.point);
  },
  threePoints(feature, ctx) {
    const points = feature.points.map((ref) => resolvePoint(ref, ctx));
    for (let i = 0; i < 3; i++) for (let j = i + 1; j < 3; j++) if (norm(sub(points[i], points[j])) <= TOL) throw new Error('Two of the three points coincide.');
    const a = sub(points[1], points[0]);
    const b = sub(points[2], points[0]);
    const normal = cross(a, b);
    if (norm(normal) <= 1e-7 * norm(a) * norm(b)) throw new Error('The three points are collinear, so they do not define one plane.');
    return planeThrough(normal, points[0]);
  },
  tangent(feature, ctx) {
    const { right, up, normal, radius, bottom } = tangentFrame(feature, ctx);
    const angle = feature.angle * Math.PI / 180;
    const direction = add(scale(right, Math.cos(angle)), scale(up, Math.sin(angle)));
    void normal;
    return planeThrough(direction, add(bottom, scale(direction, radius)));
  },
  perpendicular(feature, ctx) {
    const support = frameOf(resolveSupport(feature.support, ctx));
    const line = resolveLine(feature.axis, ctx);
    const normal = cross(line.dir, support.normal);
    if (norm(normal) <= PARALLEL) throw new Error('The axis is perpendicular to the reference plane, so the perpendicular plane is ambiguous.');
    return planeThrough(normal, line.point);
  },
  path(feature, ctx) {
    const { point, tangent } = resolvePath(feature.path, ctx).at(feature.position / 100);
    return planeThrough(tangent, point);
  },
};

// The concrete plane (canonical frame) a construction feature defines, given the resolved
// features before it. Throws a readable error for a reference that is missing, comes later,
// or whose geometry is degenerate (skew edges, collinear points, coincident planes...).
export function resolveConstruction(feature, ctx) {
  validateConstruction(feature);
  const plane = METHODS[feature.method](feature, ctx);
  if (!isValidPlane(plane)) throw new Error('The construction plane could not be computed.');
  return plane;
}

// Timeline text.
export function describeConstruction(feature, formatMm) {
  const text = {
    offset: () => `Offset ${formatMm(feature.distance)} mm`,
    angle: () => `Angle ${formatMm(feature.angle)}°`,
    midplane: () => 'Midplane',
    twoEdges: () => 'Through 2 edges',
    threePoints: () => 'Through 3 points',
    tangent: () => `Tangent ${formatMm(feature.angle)}°`,
    perpendicular: () => 'Perpendicular',
    path: () => `Along path ${formatMm(feature.position)}%`,
  }[feature.method];
  return `Plane · ${text ? text() : 'Plane'}`;
}

const stable = (value) => JSON.stringify(value, (key, item) => (item && typeof item === 'object' && !Array.isArray(item)
  ? Object.fromEntries(Object.keys(item).sort().map((name) => [name, item[name]])) : item));
// Everything but the resolved `plane`, which is derived.
export const constructionEqual = (a, b) => {
  const strip = ({ plane, ...rest }) => rest;
  return isPlane(a) && isPlane(b) && stable(strip(a)) === stable(strip(b));
};

// ---- Picking helpers: turn model geometry into the most durable reference ---------------------
// A pick carries world positions; if an unmoved box of the document has exactly that edge (or
// vertex) the reference follows the box, otherwise it is fixed at the picked position.
const near = (a, b, tolerance = 1e-5) => norm(sub(a, b)) <= tolerance;
const solids = (resolved, type) => resolved.filter((feature) => feature.type === type && feature.operation !== 'cut');

export function edgeReference(a, b, resolved, { moved = false } = {}) {
  if (!moved) {
    for (const feature of solids(resolved, 'box')) {
      const edge = boxEdges(feature).find((item) => (near(item.a, a) && near(item.b, b)) || (near(item.a, b) && near(item.b, a)));
      if (edge) return { edge: { feature: feature.id, faces: [...edge.faces].sort() } };
    }
  }
  return { segment: { a: a.map(roundWorld), b: b.map(roundWorld) } };
}
export function vertexReference(point, resolved, { moved = false } = {}) {
  if (near(point, [0, 0, 0], 1e-6)) return { point: 'origin' };
  if (!moved) {
    for (const feature of solids(resolved, 'box')) {
      const corner = boxVertices(feature).find((item) => near(item.point, point));
      if (corner) return { vertex: { feature: feature.id, faces: [...corner.faces].sort() } };
    }
  }
  return { xyz: point.map(roundWorld) };
}
// The unmoved cylinder whose curved wall contains a world point, as a { feature } reference; null when none.
export function cylinderReference(point, resolved) {
  for (const feature of solids(resolved, 'cylinder')) {
    const { normal, radius, bottom } = cylinderParts(feature);
    const rel = sub(point, bottom);
    const along = dot(rel, normal);
    const radial = norm(sub(rel, scale(normal, along)));
    const low = Math.min(0, feature.height) - 1e-4;
    const high = Math.max(0, feature.height) + 1e-4;
    // Heights run along the normal in the direction of the sign of `height`.
    if (Math.abs(radial - radius) <= 1e-3 * Math.max(1, radius) && along >= low && along <= high) return { feature: feature.id };
  }
  return null;
}
// A circular cap of an unmoved cylinder, as a path reference; null when the circle matches none.
export function circleReference(points, resolved) {
  const first = [points[0], points[1], points[2]];
  for (const feature of solids(resolved, 'cylinder')) {
    for (const { normal: cap } of PRIMITIVES.cylinder.faces(feature)) {
      const circle = capCircle(feature, cap);
      const onCap = Math.abs(dot(sub(first, circle.center), circle.normal)) <= 1e-4 && Math.abs(norm(sub(first, circle.center)) - circle.radius) <= 1e-3 * Math.max(1, circle.radius);
      if (onCap) return { circle: { feature: feature.id, cap } };
    }
  }
  return null;
}
const roundWorld = (value) => Math.round(value * 1e6) / 1e6 + 0;

// ---- Display: where a plane's patch is drawn, and the drag handle that edits its number ----------
const onLine = (line, target) => {
  if (line.finite) return scale(add(line.a, line.b), 0.5);
  return add(line.point, scale(line.dir, dot(sub(target, line.point), line.dir)));
};
// A point on or near the geometry the plane was made from; null when the references say nothing
// (the viewport then centres the patch on the model).
function referencePoint(feature, ctx, focus) {
  switch (feature.method) {
    case 'angle': return onLine(resolveLine(feature.axis, ctx), focus);
    case 'perpendicular': return onLine(resolveLine(feature.axis, ctx), focus);
    case 'twoEdges': return onLine(resolveLine(feature.a, ctx), focus);
    case 'threePoints': return scale(feature.points.map((ref) => resolvePoint(ref, ctx)).reduce((sum, point) => add(sum, point), [0, 0, 0]), 1 / 3);
    case 'tangent': {
      const { right, up, radius, bottom, normal, height } = tangentFrame(feature, ctx);
      const angle = feature.angle * Math.PI / 180;
      const middle = add(bottom, scale(normal, height / 2));
      return add(middle, add(scale(right, Math.cos(angle) * radius), scale(up, Math.sin(angle) * radius)));
    }
    case 'path': return resolvePath(feature.path, ctx).at(feature.position / 100).point;
    default: return null;
  }
}

// Centre of the drawn patch of a resolved plane feature: its reference geometry projected onto the
// plane, or the model's centre (`focus`) when the references give none.
export function planeAnchor(feature, ctx, focus) {
  let target = focus;
  try { target = referencePoint(feature, ctx, focus) ?? focus; } catch { target = focus; }
  const { normal, origin } = frameOf(feature.plane);
  return sub(target, scale(normal, dot(sub(target, origin), normal))).map(roundWorld);
}

// The drag handle for the number of a resolved plane feature, or null when it has no number:
//   { type: 'push' | 'tilt', center, frame: { right, up, normal }, key, value, apply(delta), tiltStart? }
// `apply(delta)` turns a drag (mm along the normal, or degrees about the axis) into the new value.
export function planeHandle(feature, ctx, focus) {
  const clampPercent = (value) => Math.max(0, Math.min(100, value));
  try {
    if (feature.method === 'offset') {
      const base = frameOf(resolveSupport(feature.support, ctx));
      return { type: 'push', center: planeAnchor(feature, ctx, focus), frame: base, key: 'distance', value: feature.distance, apply: (delta) => feature.distance + delta };
    }
    if (feature.method === 'angle') {
      const line = resolveLine(feature.axis, ctx);
      const reference = rotate(frameOf(feature.plane).normal, line.dir, -feature.angle);
      return {
        type: 'tilt', center: onLine(line, focus), key: 'angle', value: feature.angle, tiltStart: feature.angle - 25,
        frame: { right: line.dir, up: reference, normal: cross(line.dir, reference) }, apply: (delta) => feature.angle + delta,
      };
    }
    if (feature.method === 'tangent') {
      const parts = tangentFrame(feature, ctx);
      return {
        type: 'tilt', center: add(parts.bottom, scale(parts.normal, parts.height / 2)), key: 'angle', value: feature.angle, tiltStart: feature.angle - 25,
        frame: { right: parts.normal, up: parts.right, normal: cross(parts.normal, parts.right) }, apply: (delta) => feature.angle + delta,
      };
    }
    if (feature.method === 'path') {
      if (feature.path.circle || feature.path.curve?.kind === 'circle') {
        const path = resolvePath(feature.path, ctx);
        const start = path.at(0).point;
        const right = unit(sub(start, path.center));
        return {
          type: 'tilt', center: path.center, key: 'position', value: feature.position, tiltStart: feature.position / 100 * 360 - 25,
          frame: { right: path.normal, up: right, normal: cross(path.normal, right) },
          apply: (delta) => clampPercent(feature.position + delta / 360 * 100),
        };
      }
      const path = resolvePath(feature.path, ctx);
      const { point, tangent } = path.at(feature.position / 100);
      const side = norm(cross(tangent, [0, 0, 1])) > 1e-6 ? unit(cross(tangent, [0, 0, 1])) : [1, 0, 0];
      return {
        type: 'push', center: point, key: 'position', value: feature.position,
        frame: { right: side, up: cross(tangent, side), normal: tangent }, apply: (delta) => clampPercent(feature.position + delta / path.length * 100),
      };
    }
  } catch {
    return null;
  }
  return null;
}

// ---- Display of picked references ----------------------------------------------------------------
// Names a reference for the panel chips; `nameOf(featureId)` gives a feature's timeline name ("Box 1").
export function referenceLabel(ref, nameOf = (id) => id, typeOf = () => 'cylinder') {
  if (!ref) return 'Select';
  if (ref.origin) return `${ref.origin} plane`;
  if (ref.face) return `Face · ${nameOf(ref.face.feature)}`;
  if (ref.frame) return 'Face';
  if (ref.construction) return nameOf(ref.construction);
  if (ref.axis) return `${ref.axis.toUpperCase()} axis`;
  if (ref.edge) return `Edge · ${nameOf(ref.edge.feature)}`;
  if (ref.segment || ref.line) return 'Edge';
  if (ref.point) return 'Origin';
  if (ref.xyz) return `Point ${ref.xyz.map((value) => Math.round(value * 1000) / 1000).join(', ')}`;
  if (ref.vertex) return `Vertex · ${nameOf(ref.vertex.feature)}`;
  if (ref.circle) return `Circle · ${nameOf(ref.circle.feature)}`;
  if (ref.sketchLine) return `Sketch line · ${nameOf(ref.sketchLine.sketch)}`;
  if (ref.sketchPoint) return `Sketch point · ${nameOf(ref.sketchPoint.sketch)}`;
  if (ref.sketchCurve) return `Sketch curve · ${nameOf(ref.sketchCurve.sketch)}`;
  if (ref.curve) return ref.curve.kind === 'circle' ? 'Circular edge' : 'Arc edge';
  if (ref.surface) return { cylinder: 'Cylindrical face', cone: 'Conical face', torus: 'Toroidal face', sphere: 'Spherical face' }[ref.surface.kind] ?? 'Face';
  if (ref.feature) return `${{ torus: 'Torus', sphere: 'Sphere' }[typeOf(ref.feature)] ?? 'Cylinder'} · ${nameOf(ref.feature)}`;
  return 'Select';
}

// World geometry to draw for a picked reference: a flat [x, y, z, ...] polyline for lines, paths and
// circles (origin axes are drawn `half` units each way), or a single `point`. Null for planes.
export function referenceGeometry(ref, ctx, half = 20) {
  try {
    if (isPointRef(ref) && !(ref.construction && lookup(ref.construction, ctx).type !== 'point')) return { point: resolvePoint(ref, ctx) };
    if (isLineRef(ref) && !(ref.construction && lookup(ref.construction, ctx).type !== 'axis')) {
      const line = resolveLine(ref, ctx);
      if (line.finite) return { points: [...line.a, ...line.b] };
      return { points: [...add(line.point, scale(line.dir, -half)), ...add(line.point, scale(line.dir, half))] };
    }
    if (isPathRef(ref)) {
      const path = resolvePath(ref, ctx);
      const steps = path.kind === 'line' ? 1 : 64;
      return { points: Array.from({ length: steps + 1 }, (_, step) => path.at(step / steps).point).flat() };
    }
    if (ref.surface || ref.feature) {
      try {
        const axis = resolveRevolved(ref, ctx);
        return { points: [...add(axis.point, scale(axis.dir, -half)), ...add(axis.point, scale(axis.dir, half))] };
      } catch { return { point: resolveCenter(ref, ctx) }; }
    }
  } catch { /* a reference that cannot be resolved is simply not drawn */ }
  return null;
}

// ---- Fixed snapshots of body geometry (picks on bodies that no primitive owns) ----------------------
// A circle or arc through the samples of an edge ({ points: [x, y, z, ...] } as the kernel samples it, from start to end),
// as a `{ curve }` path reference, or null when the samples do not lie on one circle.
export function curveFromSamples(points, body) {
  const at = (index) => points.slice(index * 3, index * 3 + 3);
  const count = points.length / 3;
  if (count < 4) return null;
  const first = at(0);
  const last = at(count - 1);
  const p1 = at(Math.round((count - 1) / 3));
  const p2 = at(Math.round(2 * (count - 1) / 3));
  // Circumcentre of three points in space.
  const a = sub(p1, first), b = sub(p2, first);
  const n = cross(a, b);
  const nn = dot(n, n);
  if (nn <= 1e-18 * Math.max(1, dot(a, a) * dot(b, b))) return null;
  const center = add(first, scale(add(scale(cross(n, a), dot(b, b)), scale(cross(b, n), dot(a, a))), 1 / (2 * nn)));
  const radius = norm(sub(first, center));
  const normal = unit(n);
  for (let i = 0; i < count; i++) {
    const p = at(i);
    if (Math.abs(norm(sub(p, center)) - radius) > 1e-6 * Math.max(1, radius) || Math.abs(dot(sub(p, center), normal)) > 1e-6 * Math.max(1, radius)) return null;
  }
  // The sweep is the sum of the turns between samples, signed about the normal (the samples run start -> end).
  let sweep = 0;
  for (let i = 1; i < count; i++) {
    const u = sub(at(i - 1), center), v = sub(at(i), center);
    sweep += Math.atan2(dot(cross(u, v), normal), dot(u, v));
  }
  const closed = norm(sub(first, last)) <= 1e-7 * Math.max(1, radius);
  const curve = closed ? { kind: 'circle', center, normal: sweep < 0 ? scale(normal, -1) : normal, radius, start: first }
    : { kind: 'arc', center, normal, radius, start: first, sweep };
  return { curve: body ? { ...curve, body } : curve };
}
// The axis surface of a curved face record (the kernel reports `axis: { kind, point, dir, xdir, radius }` for cylinders, cones,
// tori and spheres), as the most durable reference: an unmoved primitive cylinder, torus or sphere symbolically, otherwise a fixed
// snapshot that names its body. Null for other faces.
export function surfaceReference(face, resolved) {
  const axis = face?.axis;
  if (!axis || !SURFACE_KINDS.includes(axis.kind)) return null;
  if (!face.moved) {
    for (const feature of resolved.filter((item) => ['cylinder', 'torus', 'sphere'].includes(item.type) && item.operation !== 'cut' && item.operation !== 'intersect')) {
      if (feature.type !== axis.kind && !(feature.type === 'cylinder' && axis.kind === 'cylinder')) continue;
      const centre = planePoint(feature.plane, feature.u, feature.v, 0);
      const { normal } = frameOf(feature.plane);
      if (axis.kind === 'sphere') {
        if (near(axis.point, centre, 1e-6) && Math.abs(axis.radius - feature.diameter / 2) <= 1e-6) return { feature: feature.id };
        continue;
      }
      const parallel = norm(cross(unit(axis.dir), normal)) <= 1e-9;
      const offAxis = norm(cross(sub(axis.point, centre), normal)) <= 1e-6;
      const radiusOk = axis.kind !== 'cylinder' || Math.abs(axis.radius - Math.abs(feature.diameter) / 2) <= 1e-6;
      if (parallel && offAxis && radiusOk) return { feature: feature.id };
    }
  }
  const surface = { kind: axis.kind, point: [...axis.point], ...(axis.dir ? { dir: [...axis.dir] } : {}), ...(axis.xdir ? { xdir: [...axis.xdir] } : {}),
    ...(axis.radius ? { radius: axis.radius } : {}), ...(face.body ? { body: face.body } : {}) };
  return { surface };
}
