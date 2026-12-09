// Create > Hole (Fusion's Solid tab): the stored recipe, its tables, validation, equality, description and the exact half-section of
// one hole. Pure data and maths, no DOM, no kernel; hole-kernel.js revolves the section into the exact OCCT cutter and cuts it.
//
//   { id, type: 'hole', placement, ...where, holeType, tap, ...size, extent, depth?, object?, drillPoint, drillAngle?, flip? }
//
//   placement 'point'   one hole on a planar face: face (a face object reference, as Extrude's To Object stores it) and point
//                       [x, y, z] on it; refs (1 or 2) position it by distance from straight edges: [{ edge, distance }], edge an
//                       exact body edge reference { body, edge: { a, m, b } }. The point is projected onto the face as it is now, and
//                       with references its centre is solved from them, so the hole follows its face and edges. Or `at`, a point
//                       reference of construction.js (a construction point, vertex or sketch point): the centre follows that point.
//                       Or `center`, the centre of a circular or arc body edge as Move references it (move-refs.js
//                       { kind: 'center', body, edge, n, at }; project file version 16): the kernel resolves the exact circle
//                       centre and projects it onto the face, so the hole stays concentric with that edge when it moves.
//   placement 'sketch'  one hole at each selected point of a sketch: sketch, points [point ids] (sketch points and circle / arc
//                       centres are all sketch points); the holes run perpendicular to the sketch plane.
//   holeType            'simple' | 'counterbore' (cboreDiameter, cboreDepth) | 'countersink' (csinkDiameter, csinkAngle)
//   tap                 'simple' (diameter) | 'clearance' (clearance: { size, fit }, ISO 273) |
//                       'tapped' (thread: { threadType, size, designation, modeled }, the Thread tool's tables: the bore is the
//                       internal minor diameter, threaded over its whole length, modeled or cosmetic exactly as Thread does)
//   extent              'distance' (depth, to the shoulder, without the drill point) | 'object' (object: a plane or flat face the
//                       hole runs to) | 'all' (through every body along the axis)
//   drillPoint          'flat' | 'angle' (drillAngle, 118° by default). Ignored (not stored) for All.
//   flip                true: the hole runs along the face / sketch normal instead of into the material against it.
//
// Every value the chosen options do not use is not stored, so a recipe has one canonical form.
import { validateObject } from './extrude-options.js';
import { isPointRef } from './construction.js';
import { validatePatternReference } from './pattern.js';
import { isValidRef } from './move-refs.js';
import { THREAD_CATALOG, threadDefinition, threadEntry } from './thread.js';
import { threadDimensions } from './thread-profile.js';

export const HOLE_PLACEMENTS = ['point', 'sketch'];
export const HOLE_PLACEMENT_LABELS = { point: 'Single Hole', sketch: 'From Sketch (Multiple Holes)' };
export const HOLE_TYPES = ['simple', 'counterbore', 'countersink'];
export const HOLE_TYPE_LABELS = { simple: 'Simple', counterbore: 'Counterbore', countersink: 'Countersink' };
export const TAP_TYPES = ['simple', 'clearance', 'tapped'];
export const TAP_TYPE_LABELS = { simple: 'Simple', clearance: 'Clearance', tapped: 'Tapped' };
export const HOLE_EXTENTS = ['distance', 'object', 'all'];
export const HOLE_EXTENT_LABELS = { distance: 'Distance', object: 'To', all: 'All' };
export const DRILL_POINTS = ['flat', 'angle'];
export const DRILL_POINT_LABELS = { flat: 'Flat', angle: 'Angle' };
export const CLEARANCE_FITS = ['close', 'normal', 'loose'];
export const CLEARANCE_FIT_LABELS = { close: 'Close', normal: 'Normal', loose: 'Loose' };
export const CLEARANCE_STANDARD = 'ISO Metric (ISO 273)';
export const DEFAULT_DRILL_ANGLE = 118;
export const MAX_HOLES = 200;
// ISO 273 clearance holes for metric fasteners: [size, close (fine), normal (medium), loose (coarse)] diameters in mm.
export const CLEARANCE_TABLE = [
  ['M1.6', 1.7, 1.8, 2], ['M2', 2.2, 2.4, 2.6], ['M2.5', 2.7, 2.9, 3.1], ['M3', 3.2, 3.4, 3.6], ['M4', 4.3, 4.5, 4.8], ['M5', 5.3, 5.5, 5.8],
  ['M6', 6.4, 6.6, 7], ['M8', 8.4, 9, 10], ['M10', 10.5, 11, 12], ['M12', 13, 13.5, 14.5], ['M14', 15, 15.5, 16.5], ['M16', 17, 17.5, 18.5],
  ['M20', 21, 22, 24], ['M24', 25, 26, 28], ['M30', 31, 33, 35], ['M36', 37, 39, 42],
];
export const CLEARANCE_SIZES = CLEARANCE_TABLE.map(([size]) => size);
export const clearanceDiameter = (size, fit) => {
  const row = CLEARANCE_TABLE.find(([name]) => name === size);
  const column = CLEARANCE_FITS.indexOf(fit);
  return row && column >= 0 ? row[column + 1] : NaN;
};

const OPERATION = 'cut';
const fail = (message) => { throw new Error(message); };
const isId = (value) => typeof value === 'string' && value.length > 0;
const vector = (value) => Array.isArray(value) && value.length === 3 && value.every(Number.isFinite);
const positive = (value) => Number.isFinite(value) && value > 0;
export const isHole = (feature) => feature?.type === 'hole';

// The internal thread a tapped hole cuts: { entry, definition, dimensions } from the Thread tool's tables.
export function holeThread(hole) {
  const thread = hole.thread;
  const definition = thread && threadDefinition(thread);
  const entry = thread && threadEntry(thread);
  if (!definition || !entry) return null;
  return { entry, definition, dimensions: threadDimensions({ diameter: entry.diameter, pitch: definition.pitch, standard: thread.threadType }, true) };
}
// The diameter of the hole's bore (below any counterbore or countersink).
export function holeBoreDiameter(hole) {
  if (hole.tap === 'clearance') return clearanceDiameter(hole.clearance?.size, hole.clearance?.fit);
  if (hole.tap === 'tapped') return holeThread(hole)?.dimensions.minor ?? NaN;
  return hole.diameter;
}
export const holeCount = (hole) => (hole.placement === 'sketch' ? hole.points?.length ?? 0 : 1);
// The depth of the countersink cone below the face.
export const countersinkDepth = (hole) => (hole.csinkDiameter - holeBoreDiameter(hole)) / 2 / Math.tan(hole.csinkAngle * Math.PI / 360);
// The top part of the hole (counterbore or countersink) that must fit above the bore's end.
export const headDepth = (hole) => (hole.holeType === 'counterbore' ? hole.cboreDepth : hole.holeType === 'countersink' ? countersinkDepth(hole) : 0);

export function validateHole(hole) {
  if (!hole || typeof hole !== 'object') fail('Unknown hole.');
  if (!HOLE_PLACEMENTS.includes(hole.placement)) fail('Choose the hole placement: Single Hole or From Sketch.');
  if (hole.placement === 'point') {
    if (hole.face === undefined) fail('Select a planar face for the hole.');
    validateObject(hole.face, { what: 'hole face', allowBody: false, allowCurved: false });
    if (hole.face.kind !== 'face') fail('A single hole sits on a planar face of a body.');
    if (!vector(hole.point)) fail('The hole needs a position on its face.');
    // `at`: the hole centre is a point reference (a construction point, a vertex or a sketch point), projected onto the face.
    if (hole.at !== undefined && !isPointRef(hole.at)) fail('The hole point must be a construction point, a vertex or a sketch point.');
    if (hole.at !== undefined && hole.refs !== undefined) fail('A hole at a point is not also positioned from edges.');
    if (hole.center !== undefined) {
      if (hole.center?.kind !== 'center' || !isValidRef(hole.center, 'point')) fail('The hole centre must be the centre of a circular edge.');
      if (hole.at !== undefined || hole.refs !== undefined) fail('A hole at a circle centre is not also placed at a point or from edges.');
    }
    if (hole.refs !== undefined) {
      if (!Array.isArray(hole.refs) || !hole.refs.length || hole.refs.length > 2) fail('A hole is positioned from one or two edges.');
      hole.refs.forEach((ref, index) => {
        if (!ref || typeof ref !== 'object' || !Number.isFinite(ref.distance) || ref.distance < 0) fail(`Reference ${index + 1} needs a distance of zero or more.`);
        try { validatePatternReference(ref.edge); } catch { fail(`Reference ${index + 1} must be a straight body edge.`); }
        if (!ref.edge.body || !ref.edge.edge) fail(`Reference ${index + 1} must be a straight body edge.`);
      });
      if (hole.refs.length === 2 && JSON.stringify(hole.refs[0].edge) === JSON.stringify(hole.refs[1].edge)) fail('The two references must be different edges.');
    }
    if (hole.sketch !== undefined || hole.points !== undefined) fail('A single hole has no sketch points.');
  } else {
    if (!isId(hole.sketch)) fail('From Sketch needs the sketch of its points.');
    if (!Array.isArray(hole.points) || !hole.points.length) fail('Select one or more sketch points (points, or circle and arc centres).');
    if (hole.points.length > MAX_HOLES) fail(`A hole feature is limited to ${MAX_HOLES} holes.`);
    if (hole.points.some((id) => !isId(id)) || new Set(hole.points).size !== hole.points.length) fail('Each sketch point can hold one hole.');
    if (hole.face !== undefined || hole.point !== undefined || hole.refs !== undefined) fail('Holes from a sketch take their positions from its points.');
  }
  if (!HOLE_TYPES.includes(hole.holeType)) fail('Unknown hole type.');
  if (!TAP_TYPES.includes(hole.tap)) fail('Unknown hole tap type.');
  if (hole.tap === 'simple' && !positive(hole.diameter)) fail('The hole diameter must be positive.');
  if (hole.tap === 'clearance') {
    if (!hole.clearance || !CLEARANCE_SIZES.includes(hole.clearance.size)) fail('Choose a clearance size.');
    if (!CLEARANCE_FITS.includes(hole.clearance.fit)) fail('Choose a clearance fit: Close, Normal or Loose.');
  }
  if (hole.tap === 'tapped') {
    const thread = hole.thread;
    if (!thread || typeof thread !== 'object' || !holeThread(hole)) fail('Choose a supported thread type, size and designation.');
    if (typeof thread.modeled !== 'boolean') fail('Choose whether the thread is modeled.');
  }
  const bore = holeBoreDiameter(hole);
  if (!positive(bore)) fail('The hole diameter must be positive.');
  if (hole.holeType === 'counterbore') {
    if (!positive(hole.cboreDiameter) || !positive(hole.cboreDepth)) fail('The counterbore needs a positive diameter and depth.');
    if (hole.cboreDiameter <= bore * (1 + 1e-9)) fail(`The counterbore diameter must be larger than the hole (${round(bore)} mm).`);
  }
  if (hole.holeType === 'countersink') {
    if (!positive(hole.csinkDiameter)) fail('The countersink needs a positive diameter.');
    if (hole.csinkDiameter <= bore * (1 + 1e-9)) fail(`The countersink diameter must be larger than the hole (${round(bore)} mm).`);
    if (!(Number.isFinite(hole.csinkAngle) && hole.csinkAngle > 0 && hole.csinkAngle < 180)) fail('The countersink angle must be between 0° and 180°.');
  }
  if (!HOLE_EXTENTS.includes(hole.extent)) fail('Unknown hole extent.');
  if (hole.extent === 'distance') {
    if (!positive(hole.depth)) fail('The hole depth must be positive.');
    if (headDepth(hole) >= hole.depth * (1 - 1e-9)) fail(`The ${hole.holeType} (${round(headDepth(hole))} mm deep) must be shallower than the hole depth.`);
  }
  if (hole.extent === 'object') validateObject(hole.object, { what: 'hole extent object', allowBody: false, allowCurved: false });
  if (hole.extent !== 'distance' && hole.depth !== undefined) fail('Depth only applies to a Distance hole.');
  if (hole.extent !== 'object' && hole.object !== undefined) fail('An object only applies to a To hole.');
  if (hole.extent === 'all') {
    if (hole.drillPoint !== undefined || hole.drillAngle !== undefined) fail('A hole through All has no drill point.');
  } else {
    if (!DRILL_POINTS.includes(hole.drillPoint)) fail('Choose the drill point: Flat or Angle.');
    if (hole.drillPoint === 'angle' && !(Number.isFinite(hole.drillAngle) && hole.drillAngle > 0 && hole.drillAngle < 180)) fail('The drill point angle must be between 0° and 180°.');
    if (hole.drillPoint === 'flat' && hole.drillAngle !== undefined) fail('A flat drill point has no angle.');
  }
  if (hole.flip !== undefined && hole.flip !== true) fail('Flip is stored only when on.');
  if (hole.operation !== undefined && hole.operation !== OPERATION) fail('A hole always cuts.');
}
const round = (value) => Math.round(value * 1000) / 1000;

// Drops every value the chosen options do not use.
export function normalizeHole(hole) {
  const next = { ...hole };
  delete next.operation;
  if (next.placement === 'point') { delete next.sketch; delete next.points; if (!next.refs?.length) delete next.refs; }
  else { delete next.face; delete next.point; delete next.refs; delete next.at; delete next.center; }
  if (next.tap !== 'simple') delete next.diameter;
  if (next.tap !== 'clearance') delete next.clearance;
  if (next.tap !== 'tapped') delete next.thread;
  if (next.holeType !== 'counterbore') { delete next.cboreDiameter; delete next.cboreDepth; }
  if (next.holeType !== 'countersink') { delete next.csinkDiameter; delete next.csinkAngle; }
  if (next.extent !== 'distance') delete next.depth;
  if (next.extent !== 'object') delete next.object;
  if (next.extent === 'all') { delete next.drillPoint; delete next.drillAngle; }
  else if (next.drillPoint !== 'angle') delete next.drillAngle;
  if (next.flip !== true) delete next.flip;
  return next;
}
function stable(value) {
  if (Array.isArray(value)) return value.map(stable);
  if (!value || typeof value !== 'object') return value;
  const source = value.kind === 'plane' ? (({ plane, ...rest }) => rest)(value) : value;
  return Object.fromEntries(Object.keys(source).filter((key) => source[key] !== undefined).sort().map((key) => [key, stable(source[key])]));
}
export const holeEqual = (a, b) => Boolean(a && b) && a.id === b.id && JSON.stringify(stable(normalizeHole(a))) === JSON.stringify(stable(normalizeHole(b)));

export function describeHole(hole, format = String) {
  const count = holeCount(hole);
  const size = hole.tap === 'clearance' ? `${hole.clearance.size} ${CLEARANCE_FIT_LABELS[hole.clearance.fit]} clearance` : hole.tap === 'tapped' ? `${hole.thread.designation} tapped${hole.thread.modeled ? ' (modeled)' : ''}` : `Ø${format(hole.diameter)}`;
  const parts = ['Hole', HOLE_TYPE_LABELS[hole.holeType], size];
  parts.push(hole.extent === 'all' ? 'Through All' : hole.extent === 'object' ? 'To object' : `${format(hole.depth)} mm deep`);
  if (count > 1) parts.push(`${count} holes`);
  return parts.join(' · ');
}

// The hole's half-section in (radius, depth) coordinates, depth positive into the material from the face, as a closed polygon that
// starts and ends on the axis: [[ρ, z], ...]. `depth` is the bore's depth to its shoulder (the through length for All), `margin`
// how far the cutter rises above the face so that it never leaves a skin (a countersink keeps its cone angle up there).
export function holeSection(hole, depth, margin) {
  const r = holeBoreDiameter(hole) / 2;
  const points = [[0, -margin]];
  if (hole.holeType === 'counterbore') {
    const R = hole.cboreDiameter / 2;
    points.push([R, -margin], [R, hole.cboreDepth], [r, hole.cboreDepth]);
  } else if (hole.holeType === 'countersink') {
    const R = hole.csinkDiameter / 2;
    const slope = Math.tan(hole.csinkAngle * Math.PI / 360);
    points.push([R + margin * slope, -margin], [r, countersinkDepth(hole)]);
  } else points.push([r, -margin]);
  points.push([r, depth]);
  const tip = hole.extent !== 'all' && hole.drillPoint === 'angle' ? r / Math.tan(hole.drillAngle * Math.PI / 360) : 0;
  points.push([0, depth + tip]);
  return points;
}
// The volume of the hole below the face (margin excluded), when it lies wholly inside the material.
export function holeVolume(hole, depth) {
  const r = holeBoreDiameter(hole) / 2;
  let volume = Math.PI * r * r * depth;
  if (hole.holeType === 'counterbore') volume += Math.PI * ((hole.cboreDiameter / 2) ** 2 - r * r) * hole.cboreDepth;
  if (hole.holeType === 'countersink') {
    const h = countersinkDepth(hole), R = hole.csinkDiameter / 2;
    volume += Math.PI * h * (R * R + R * r + r * r) / 3 - Math.PI * r * r * h;
  }
  if (hole.extent !== 'all' && hole.drillPoint === 'angle') volume += Math.PI * r * r * (r / Math.tan(hole.drillAngle * Math.PI / 360)) / 3;
  return volume;
}

// ---- Position by edge references --------------------------------------------------------------
const sub = (a, b) => a.map((value, axis) => value - b[axis]);
const add = (a, b) => a.map((value, axis) => value + b[axis]);
const scale = (a, s) => a.map((value) => value * s);
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (a) => { const length = Math.hypot(...a); return length > 1e-12 ? scale(a, 1 / length) : null; };
export const projectToPlane = (point, origin, normal) => sub(point, scale(normal, dot(sub(point, origin), normal)));
// Distance within the face plane from `point` to the line through a and b (both lines taken in the plane).
export function edgeDistance(point, line, normal) {
  const along = unit(sub(line.b, line.a));
  if (!along) return NaN;
  const across = unit(cross(normal, along));
  return across ? Math.abs(dot(sub(point, line.a), across)) : NaN;
}
// The hole centre on a face plane { origin, normal } that lies at the given distances from one or two straight edges ({ a, b }),
// keeping the side of each edge `point` lies on. One edge moves `point` across it only; two fix the centre. Throws for parallel edges.
export function centreFromEdges(point, plane, lines, distances) {
  const normal = unit(plane.normal);
  const p = projectToPlane(point, plane.origin, normal);
  const constraints = lines.map((line, index) => {
    const along = unit(projectToPlane(sub(line.b, line.a), [0, 0, 0], normal));
    if (!along) throw new Error(`Reference ${index + 1} runs along the hole axis, not across the face.`);
    const across = unit(cross(normal, along));
    const a = projectToPlane(line.a, plane.origin, normal);
    const side = dot(sub(p, a), across) < 0 ? -1 : 1;
    return { a, n: scale(across, side), d: distances[index] };
  });
  if (constraints.length === 1) {
    const [{ a, n, d }] = constraints;
    return add(p, scale(n, d - dot(sub(p, a), n)));
  }
  const [c1, c2] = constraints;
  // c = p + x e1 + y e2 with e1 = n1 and e2 the in-plane direction perpendicular to it.
  const e1 = c1.n, e2 = unit(cross(normal, e1));
  const r1 = c1.d - dot(sub(p, c1.a), c1.n);
  const r2 = c2.d - dot(sub(p, c2.a), c2.n);
  const m21 = dot(e1, c2.n), m22 = dot(e2, c2.n);
  if (Math.abs(m22) < 1e-9) throw new Error('The two reference edges are parallel: pick edges that cross, or use one.');
  const x = r1, y = (r2 - m21 * x) / m22;
  return add(p, add(scale(e1, x), scale(e2, y)));
}

// Defaults for a new hole.
export const DEFAULT_HOLE = Object.freeze({
  holeType: 'simple', tap: 'simple', diameter: 5, extent: 'distance', depth: 10, drillPoint: 'angle', drillAngle: DEFAULT_DRILL_ANGLE,
  cboreDiameter: 9, cboreDepth: 3, csinkDiameter: 10, csinkAngle: 90,
});
export const defaultThreadChoice = () => {
  const entry = THREAD_CATALOG.find((item) => item.size === '6 mm') ?? THREAD_CATALOG[0];
  return { threadType: entry.type, size: entry.size, designation: entry.designations[0].label, modeled: false };
};
