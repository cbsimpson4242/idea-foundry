import { frameOf, planePoint } from './frames.js';
import {
  isCenterRef, isLineRef, isPathRef, isPlaneRef, isPointRef, isRevolvedRef, resolveCenter, resolveLine, resolvePath, resolvePoint,
  resolveRevolved, resolveSupport,
} from './construction.js';
import { validFaceName, validRefNames } from './face-names.js';

// Construction axes and points (Fusion's Construct menu): reference geometry that is a timeline feature but never a body.
//   { id, type: 'axis',  method, ...references }            resolves to `line: { point, dir }` (and `extent: { a, b }` to draw)
//   { id, type: 'point', method, ...references, ...value }  resolves to `xyz: [x, y, z]`
// The references are the shapes of construction.js (planes, lines, points, paths, centres, revolved faces), so an axis or point
// follows the primitives, sketches, planes, axes and points it was made from, and a reference that disappears is a readable
// error (the timeline shows it for repair), never a silently stale or nearest guess. A later plane, axis or point, Revolve,
// Pattern, Split Body, Hole, Measure and sketch Project take an axis as `{ construction: id }` in a line slot and a point the same
// way in a point slot.
//
// Axis methods
//   axisCylinder   Axis Through Cylinder/Cone/Torus      surface (revolved face)
//   axisNormalAt   Axis Perpendicular at Point           support: { plane, at: [u, v] } (a point clicked on a flat face)
//   axisTwoPlanes  Axis Through Two Planes               a, b (planes)
//   axisTwoPoints  Axis Through Two Points               a, b (points)
//   axisEdge       Axis Through Edge                     edge (line)
//   axisFacePoint  Axis Perpendicular to Face at Point   face (plane), point
// Point methods
//   pointVertex      Point at Vertex                     vertex (point)
//   pointTwoEdges    Point Through Two Edges             a, b (lines that meet)
//   pointThreePlanes Point Through Three Planes          a, b, c (planes)
//   pointCenter      Point at Center of Circle/Sphere/Torus   center
//   pointEdgePlane   Point at Edge and Plane             edge (line), plane
//   pointPath        Point Along Path                    path, along: 'fraction' (position 0..1) | 'distance' (distance, mm)
export const AXIS_METHODS = ['axisCylinder', 'axisNormalAt', 'axisTwoPlanes', 'axisTwoPoints', 'axisEdge', 'axisFacePoint'];
export const POINT_METHODS = ['pointVertex', 'pointTwoEdges', 'pointThreePlanes', 'pointCenter', 'pointEdgePlane', 'pointPath'];

const TOL = 1e-6;
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const scale = (a, k) => a.map((value) => value * k);
const norm = (a) => Math.hypot(...a);
const unit = (a) => scale(a, 1 / norm(a));
const isId = (value) => typeof value === 'string' && value !== '';
const clean = (vector) => vector.map((value) => (Math.abs(value) < 1e-15 ? 0 : value));

export const isAxis = (feature) => feature?.type === 'axis';
export const isConstructionPoint = (feature) => feature?.type === 'point';
export const isAxisOrPoint = (feature) => isAxis(feature) || isConstructionPoint(feature);

// A point clicked on a flat face (or an origin / construction plane): the plane reference and the point's (u, v) on that plane, so
// the point rides along when the face moves.
export const isFacePointRef = (ref) => Boolean(ref) && typeof ref === 'object' && !Array.isArray(ref) && Object.keys(ref).length === 2 &&
  isPlaneRef(ref.plane) && Array.isArray(ref.at) && ref.at.length === 2 && ref.at.every(Number.isFinite);

export const AXIS_POINT_CHECKS = { facepoint: isFacePointRef, center: isCenterRef, revolved: isRevolvedRef };

const ALONG_VALUES = {
  fraction: { key: 'position', label: 'Position', unit: '', initial: 0.5 },
  distance: { key: 'distance', label: 'Distance', unit: 'mm', initial: 10 },
};
// The panel's description of each method (the same shape as construction.js METHOD_SPECS, with `result` the feature type).
export const AXIS_POINT_SPECS = {
  axisCylinder: { result: 'axis', label: 'Axis Through Cylinder/Cone/Torus', slots: [{ key: 'surface', kind: 'revolved', label: 'Face', prompt: 'Select a cylindrical, conical or toroidal face' }], value: null },
  axisNormalAt: { result: 'axis', label: 'Axis Perpendicular at Point', slots: [{ key: 'support', kind: 'facepoint', label: 'Point', prompt: 'Click a point on a flat face (or an origin or construction plane)' }], value: null },
  axisTwoPlanes: { result: 'axis', label: 'Axis Through Two Planes', slots: [{ key: 'a', kind: 'plane', label: 'Plane 1', prompt: 'Select the first plane or flat face' }, { key: 'b', kind: 'plane', label: 'Plane 2', prompt: 'Select the second plane or flat face' }], value: null },
  axisTwoPoints: { result: 'axis', label: 'Axis Through Two Points', slots: [{ key: 'a', kind: 'point', label: 'Point 1', prompt: 'Select the first point: a vertex, sketch point, construction point or the origin' }, { key: 'b', kind: 'point', label: 'Point 2', prompt: 'Select the second point' }], value: null },
  axisEdge: { result: 'axis', label: 'Axis Through Edge', slots: [{ key: 'edge', kind: 'line', label: 'Edge', prompt: 'Select a straight edge, a sketch line or an origin axis' }], value: null },
  axisFacePoint: { result: 'axis', label: 'Axis Perpendicular to Face at Point', slots: [{ key: 'face', kind: 'plane', label: 'Face', prompt: 'Select a flat face or a plane' }, { key: 'point', kind: 'point', label: 'Point', prompt: 'Select the point the axis passes through' }], value: null },
  pointVertex: { result: 'point', label: 'Point at Vertex', slots: [{ key: 'vertex', kind: 'point', label: 'Vertex', prompt: 'Select a vertex, a sketch point or the origin' }], value: null },
  pointTwoEdges: { result: 'point', label: 'Point Through Two Edges', slots: [{ key: 'a', kind: 'line', label: 'Edge 1', prompt: 'Select the first straight edge, sketch line or axis' }, { key: 'b', kind: 'line', label: 'Edge 2', prompt: 'Select a second edge that meets it' }], value: null },
  pointThreePlanes: { result: 'point', label: 'Point Through Three Planes', slots: [{ key: 'a', kind: 'plane', label: 'Plane 1', prompt: 'Select the first plane or flat face' }, { key: 'b', kind: 'plane', label: 'Plane 2', prompt: 'Select the second plane or flat face' }, { key: 'c', kind: 'plane', label: 'Plane 3', prompt: 'Select the third plane or flat face' }], value: null },
  pointCenter: { result: 'point', label: 'Point at Center of Circle/Sphere/Torus', slots: [{ key: 'center', kind: 'center', label: 'Circle', prompt: 'Select a circular edge, a sketch circle or arc, a sphere or a torus' }], value: null },
  pointEdgePlane: { result: 'point', label: 'Point at Edge and Plane', slots: [{ key: 'edge', kind: 'line', label: 'Edge', prompt: 'Select a straight edge, a sketch line or an axis' }, { key: 'plane', kind: 'plane', label: 'Plane', prompt: 'Select the plane or flat face it crosses' }], value: null },
  pointPath: {
    result: 'point', label: 'Point Along Path', slots: [{ key: 'path', kind: 'path', label: 'Path', prompt: 'Select an edge (straight or circular) or a sketch curve' }],
    option: { key: 'along', label: 'Type', values: ['fraction', 'distance'], labels: { fraction: 'Proportional (0–1)', distance: 'Physical distance' }, initial: 'fraction' },
    value: ALONG_VALUES.fraction, valueFor: ALONG_VALUES,
  },
};
// The number a method edits, given its option (Point Along Path switches between a fraction and a distance).
export const valueSpecFor = (spec, option) => (spec?.valueFor ? spec.valueFor[option ?? spec.option.initial] : spec?.value ?? null);

const need = (ok, message) => { if (!ok) throw new Error(message); };
// Structure and numbers only; what the references point to is checked when the feature is resolved.
export function validateAxisPoint(feature) {
  need(feature && typeof feature === 'object' && isId(feature.id), 'Unknown construction feature.');
  const list = isAxis(feature) ? AXIS_METHODS : isConstructionPoint(feature) ? POINT_METHODS : null;
  need(list && list.includes(feature.method), `Unknown construction ${isAxis(feature) ? 'axis' : 'point'} method.`);
  const label = AXIS_POINT_SPECS[feature.method].label;
  switch (feature.method) {
    case 'axisCylinder': need(isRevolvedRef(feature.surface), `${label} needs a cylindrical, conical or toroidal face.`); break;
    case 'axisNormalAt': need(isFacePointRef(feature.support), `${label} needs a point on a flat face.`); break;
    case 'axisTwoPlanes': case 'pointThreePlanes':
      need(isPlaneRef(feature.a) && isPlaneRef(feature.b) && (feature.method === 'axisTwoPlanes' || isPlaneRef(feature.c)), `${label} needs ${feature.method === 'axisTwoPlanes' ? 'two' : 'three'} planes or flat faces.`);
      break;
    case 'axisTwoPoints': need(isPointRef(feature.a) && isPointRef(feature.b), `${label} needs two points.`); break;
    case 'axisEdge': need(isLineRef(feature.edge), `${label} needs a straight edge, a sketch line or an axis.`); break;
    case 'axisFacePoint': need(isPlaneRef(feature.face) && isPointRef(feature.point), `${label} needs a flat face and a point.`); break;
    case 'pointVertex': need(isPointRef(feature.vertex), `${label} needs a vertex or a sketch point.`); break;
    case 'pointTwoEdges': need(isLineRef(feature.a) && isLineRef(feature.b), `${label} needs two straight edges or axes.`); break;
    case 'pointCenter': need(isCenterRef(feature.center), `${label} needs a circle, an arc, a sphere or a torus.`); break;
    case 'pointEdgePlane': need(isLineRef(feature.edge) && isPlaneRef(feature.plane), `${label} needs a straight edge and a plane.`); break;
    case 'pointPath': {
      need(isPathRef(feature.path), `${label} needs an edge or a sketch curve.`);
      need(['fraction', 'distance'].includes(feature.along), 'Choose a proportional or a physical distance along the path.');
      const key = ALONG_VALUES[feature.along].key;
      need(Number.isFinite(feature[key]), `${ALONG_VALUES[feature.along].label} must be a finite number.`);
      if (feature.along === 'fraction') need(feature.position >= 0 && feature.position <= 1, 'The position along the path must be between 0 and 1.');
      else need(feature.distance >= 0, 'The distance along the path cannot be negative.');
      need(feature[feature.along === 'fraction' ? 'distance' : 'position'] === undefined, 'Point Along Path stores either a position or a distance, not both.');
      break;
    }
    default:
  }
  // The persistent names of the faces picked for plane slots (and the face of a point on a face: `support`), and of the edges,
  // vertices and curved faces picked for fixed snapshots (face-names.js validRefNames).
  if (feature.faceNames !== undefined) {
    const slots = new Set(AXIS_POINT_SPECS[feature.method].slots.filter(({ kind }) => kind === 'plane' || kind === 'facepoint').map(({ key }) => key));
    need(Boolean(feature.faceNames) && typeof feature.faceNames === 'object' && !Array.isArray(feature.faceNames) && Object.keys(feature.faceNames).length > 0
      && Object.entries(feature.faceNames).every(([slot, name]) => slots.has(slot) && feature[slot] !== undefined && validFaceName(name, { body: true })), `The face names of this ${isAxis(feature) ? 'axis' : 'point'} are not valid.`);
  }
  if (feature.refNames !== undefined) need(validRefNames(feature, new Set(axisPointReferences(feature).map(([slot]) => slot))), `The reference names of this ${isAxis(feature) ? 'axis' : 'point'} are not valid.`);
}

// The references a feature holds, as [slot, ref] pairs in the panel's order.
export const axisPointReferences = (feature) => AXIS_POINT_SPECS[feature.method].slots.map(({ key }) => [key, feature[key]]).filter(([, ref]) => ref !== undefined);

// ---- Resolution -----------------------------------------------------------------------------------
const intersectPlanes = (first, second) => {
  const n1 = first.normal, n2 = second.normal;
  const d = cross(n1, n2);
  if (norm(d) <= 1e-9) throw new Error('The two planes are parallel, so they do not meet in a line.');
  const d1 = dot(n1, first.origin), d2 = dot(n2, second.origin);
  return { point: scale(add(scale(cross(n2, d), d1), scale(cross(d, n1), d2)), 1 / dot(d, d)), dir: unit(d) };
};
function lineIntersection(first, second) {
  const w = sub(second.point, first.point);
  const turn = cross(first.dir, second.dir);
  if (norm(turn) <= 1e-9) throw new Error('The two edges are parallel, so they do not meet in a point.');
  if (Math.abs(dot(w, unit(turn))) > TOL * Math.max(1, norm(w))) throw new Error('The two edges do not meet: they are skew.');
  // first.point + s first.dir lies on the second line: (w x second.dir) . turn / |turn|^2.
  const s = dot(cross(w, second.dir), turn) / dot(turn, turn);
  return add(first.point, scale(first.dir, s));
}
// Axes: { line: { point, dir }, extent?: { a, b } }; points: { xyz }.
const METHODS = {
  axisCylinder(feature, ctx) {
    const axis = resolveRevolved(feature.surface, ctx);
    const extent = Number.isFinite(axis.height) && axis.height !== 0 ? { a: axis.point, b: add(axis.point, scale(axis.dir, axis.height)) } : null;
    return { line: { point: axis.point, dir: axis.dir }, ...(extent ? { extent } : {}) };
  },
  axisNormalAt(feature, ctx) {
    const plane = resolveSupport(feature.support.plane, ctx);
    const point = planePoint(plane, feature.support.at[0], feature.support.at[1], 0);
    return { line: { point, dir: frameOf(plane).normal } };
  },
  axisTwoPlanes(feature, ctx) {
    return { line: intersectPlanes(frameOf(resolveSupport(feature.a, ctx)), frameOf(resolveSupport(feature.b, ctx))) };
  },
  axisTwoPoints(feature, ctx) {
    const a = resolvePoint(feature.a, ctx);
    const b = resolvePoint(feature.b, ctx);
    if (norm(sub(b, a)) <= TOL) throw new Error('The two points coincide, so they do not define an axis.');
    return { line: { point: a, dir: unit(sub(b, a)) }, extent: { a, b } };
  },
  axisEdge(feature, ctx) {
    const line = resolveLine(feature.edge, ctx);
    return { line: { point: line.point, dir: line.dir }, ...(line.finite ? { extent: { a: line.a, b: line.b } } : {}) };
  },
  axisFacePoint(feature, ctx) {
    const { normal } = frameOf(resolveSupport(feature.face, ctx));
    return { line: { point: resolvePoint(feature.point, ctx), dir: normal } };
  },
  pointVertex(feature, ctx) { return { xyz: resolvePoint(feature.vertex, ctx) }; },
  pointTwoEdges(feature, ctx) { return { xyz: lineIntersection(resolveLine(feature.a, ctx), resolveLine(feature.b, ctx)) }; },
  pointThreePlanes(feature, ctx) {
    const [p, q, r] = [feature.a, feature.b, feature.c].map((ref) => frameOf(resolveSupport(ref, ctx)));
    const det = dot(p.normal, cross(q.normal, r.normal));
    if (Math.abs(det) <= 1e-9) throw new Error('The three planes do not meet in a single point (two of them are parallel, or they share a line).');
    const [d1, d2, d3] = [p, q, r].map((frame) => dot(frame.normal, frame.origin));
    // Cramer's rule: x = (d1 (n2 x n3) + d2 (n3 x n1) + d3 (n1 x n2)) / det.
    return { xyz: scale(add(add(scale(cross(q.normal, r.normal), d1), scale(cross(r.normal, p.normal), d2)), scale(cross(p.normal, q.normal), d3)), 1 / det) };
  },
  pointCenter(feature, ctx) { return { xyz: resolveCenter(feature.center, ctx) }; },
  pointEdgePlane(feature, ctx) {
    const line = resolveLine(feature.edge, ctx);
    const { normal, origin } = frameOf(resolveSupport(feature.plane, ctx));
    const along = dot(line.dir, normal);
    if (Math.abs(along) <= 1e-9) throw new Error('The edge runs parallel to the plane, so they do not meet.');
    return { xyz: add(line.point, scale(line.dir, dot(sub(origin, line.point), normal) / along)) };
  },
  pointPath(feature, ctx) {
    const path = resolvePath(feature.path, ctx);
    let fraction = feature.position;
    if (feature.along === 'distance') {
      if (feature.distance > path.length + TOL) throw new Error(`The distance is longer than the path (${Math.round(path.length * 1000) / 1000} mm).`);
      fraction = Math.min(1, feature.distance / path.length);
    }
    return { xyz: path.at(fraction).point };
  },
};

// The feature with its resolved geometry, given the resolved features before it (`ctx` as in construction.js).
export function resolveAxisPoint(feature, ctx) {
  validateAxisPoint(feature);
  const result = METHODS[feature.method](feature, ctx);
  if (result.line) {
    if (!result.line.point.every(Number.isFinite) || !result.line.dir.every(Number.isFinite) || Math.abs(norm(result.line.dir) - 1) > 1e-9) throw new Error('The construction axis could not be computed.');
    result.line = { point: clean(result.line.point), dir: clean(result.line.dir) };
  } else if (!result.xyz.every(Number.isFinite)) throw new Error('The construction point could not be computed.');
  else result.xyz = clean(result.xyz);
  return { ...feature, ...result };
}

const VERBS = {
  axisCylinder: 'Through cylinder', axisNormalAt: 'Perpendicular at point', axisTwoPlanes: 'Through 2 planes', axisTwoPoints: 'Through 2 points',
  axisEdge: 'Through edge', axisFacePoint: 'Perpendicular to face', pointVertex: 'At vertex', pointTwoEdges: 'Through 2 edges',
  pointThreePlanes: 'Through 3 planes', pointCenter: 'At center', pointEdgePlane: 'At edge and plane', pointPath: 'Along path',
};
export function describeAxisPoint(feature, formatMm = String) {
  const verb = VERBS[feature.method] ?? 'Construction';
  const value = feature.method === 'pointPath' ? (feature.along === 'distance' ? ` ${formatMm(feature.distance)} mm` : ` ${formatMm(feature.position)}`) : '';
  return `${isAxis(feature) ? 'Axis' : 'Point'} · ${verb}${value}`;
}

const stable = (value) => JSON.stringify(value, (key, item) => (item && typeof item === 'object' && !Array.isArray(item)
  ? Object.fromEntries(Object.keys(item).sort().map((name) => [name, item[name]])) : item));
// Everything but the derived geometry.
export const axisPointEqual = (a, b) => {
  const strip = ({ line, xyz, extent, ...rest }) => rest;
  return isAxisOrPoint(a) && isAxisOrPoint(b) && stable(strip(a)) === stable(strip(b));
};

// ---- Display ---------------------------------------------------------------------------------------
// The segment an axis is drawn as: its own extent (an edge, two points, a cylinder's height) lengthened a little, otherwise
// `size` long about the point of the axis nearest `focus`.
export function axisSegment(resolved, focus, size) {
  const { point, dir } = resolved.line;
  if (resolved.extent) {
    const length = norm(sub(resolved.extent.b, resolved.extent.a));
    const margin = Math.max(length * 0.1, size * 0.05);
    const s0 = dot(sub(resolved.extent.a, point), dir);
    const s1 = dot(sub(resolved.extent.b, point), dir);
    return [add(point, scale(dir, Math.min(s0, s1) - margin)), add(point, scale(dir, Math.max(s0, s1) + margin))];
  }
  const centre = add(point, scale(dir, dot(sub(focus, point), dir)));
  return [add(centre, scale(dir, -size / 2)), add(centre, scale(dir, size / 2))];
}
