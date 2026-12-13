// Fusion's Move/Copy beyond Free Move: the geometry references that drive Rotate (an axis), Point to Point (two points), Point to
// Position (a point) and Align (two pieces of geometry), what each one stores, and the exact rigid transform each one makes.
// Pure data and maths: no DOM, no kernel. The kernel (move-kernel.js) resolves the same references on the exact bodies at the
// feature's step of the timeline and calls the same transform functions, so a reference-driven move follows upstream edits.
//
// A move is always stored with its transform `{ t, r, pivot }` (move-math.js), so every move, old or new, is replayed by the same
// code. The optional fields below (project file version 9) say how the transform was made and let it be re-made:
//   moveType 'rotate'    axis: LineRef, angle (degrees, right-handed about the axis direction)
//            'point'     from: PointRef, to: PointRef            (a translation that puts `from` on `to`)
//            'position'  from: PointRef, position: [x, y, z], positionMode: 'offset' | 'absolute'
//   align    { from: GeomRef, to: GeomRef, flip?, angle? }       (Modify > Align; see align.js)
//   copy     true                                                (Create Copy: the sources stay, copies `<id>:copy:<source>` move)
//   components [componentId]                                     (Move Object: Components; `bodies` are their bodies at commit)
//   sketches [sketchId]                                          (Move Object: Sketch Objects; whole sketches; `bodies` may be empty)
//   pivotAxes [[x],[y],[z]]                                      (Set Pivot orientation of the gizmo; display only)
// Absent fields mean the old behaviour, so files written before version 9 replay exactly as they did.
//
// References name exact topology by index into the body's OCCT edge or face list, guarded:
//   PointRef  { kind: 'origin' } | { kind: 'vertex', body, edge, end: 'start' | 'end', n, at } | { kind: 'midpoint', body, edge, n, at }
//             | { kind: 'center', body, edge, n, at } (circle or arc centre) | { kind: 'face-center', body, face, n, at }
//             | { kind: 'sketch-point', sketch, point, at } | { kind: 'construction-point', construction, at }
//   LineRef   { kind: 'axis', axis: 'x' | 'y' | 'z' } | { kind: 'edge', body, edge, n, at: { point, dir } } (a straight edge, or the
//             axis of a circular edge) | { kind: 'face-axis', body, face, n, at: { point, dir } } (the axis of a cylindrical, conical
//             or toroidal face, through the point of the axis nearest the face centre) | { kind: 'construction-axis', construction, at }
//             The same LineRefs are the parametric axis references of Circular Pattern, Rectangular Pattern directions, Revolve and
//             joints (axis-pick.js picks them, move-kernel.js resolveRefGeometry resolves them for every one of those commands).
//   PlaneRef  { kind: 'origin-plane', plane: 'XY' | 'XZ' | 'YZ' } | { kind: 'face', body, face, n, at: { origin, normal } } (a flat
//             face) | { kind: 'construction-plane', construction, at }
// (`construction` is a feature id, so the timeline counts the step as depending on it.)
// `at` is the geometry when it was picked and `n` the number of edges (or faces) the body had then. On a rebuild the entity at the
// index is used when it still sits at `at`, or when the body's topology count is unchanged (an upstream dimension edit moved it);
// otherwise the reference is reported as gone (a repairable error), never replaced by a nearby guess.
// A reference picked on a named face or edge also stores its persistent name (docs/TOPOLOGY_NAMING.md): `name`, the edge's name (an
// edge, a vertex, an edge's midpoint, a circle's centre: topology-names.js validEdgeName) or the face's (a face, a face's centre or
// axis: face-names.js validFaceName, without `body`), and on a vertex `meets`, the name of another edge that ends there, so the vertex
// is the one end of the named edge that the other edge shares; on an edge's line `straight`, whether it was picked on a straight edge
// (its line) or a circular one (its axis), which the edge found by the name must still be. The kernel finds the item by its name first and brings `edge` / `face`,
// `n`, `at` (and a vertex's `end`) up to date with it (face-names.js namedReferences); an older app reads them and ignores the names.
import { applyMove, eulerFromMatrix, multiply, rotationMatrix, transformVector, transpose } from './move-math.js';
import { validFaceName } from './face-names.js';
import { validEdgeName } from './topology-names.js';

export const MOVE_TYPES = ['free', 'translate', 'rotate', 'point', 'position'];
export const STORED_MOVE_TYPES = ['rotate', 'point', 'position'];
export const POSITION_MODES = ['offset', 'absolute'];
const POINT_KINDS = ['origin', 'vertex', 'midpoint', 'center', 'face-center', 'sketch-point', 'construction-point'];
const LINE_KINDS = ['axis', 'edge', 'face-axis', 'construction-axis'];
const PLANE_KINDS = ['origin-plane', 'face', 'construction-plane'];
// The references on a body's edge or face, which may store the item's persistent name.
export const EDGE_KINDS = ['vertex', 'midpoint', 'center', 'edge'];
export const FACE_KINDS = ['face-center', 'face-axis', 'face'];
const AXIS_VECTORS = { x: [1, 0, 0], y: [0, 1, 0], z: [0, 0, 1] };
const ORIGIN_PLANES = { XY: [0, 0, 1], XZ: [0, -1, 0], YZ: [1, 0, 0] };
export const MAX_MOVE_SKETCHES = 64;

// ---- Vectors ----------------------------------------------------------------------------------------------
export const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const add = (a, b, s = 1) => [a[0] + b[0] * s, a[1] + b[1] * s, a[2] + b[2] * s];
export const scale = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
export const norm = (a) => Math.hypot(a[0], a[1], a[2]);
export function unit(a, what = 'direction') {
  const length = norm(a);
  if (!(length > 1e-12)) throw new Error(`The ${what} has no length.`);
  return scale(a, 1 / length);
}
const isVector = (value) => Array.isArray(value) && value.length === 3 && value.every(Number.isFinite);
const isId = (value) => typeof value === 'string' && value.length > 0 && value.length <= 200;
const cleanNumber = (value) => (Math.abs(value) < 1e-12 ? 0 : Math.round(value * 1e9) / 1e9 + 0);
export const cleanVector = (vector) => vector.map(cleanNumber);

// ---- Reference validation -------------------------------------------------------------------------------------
export const geometryOfRef = (ref) => (POINT_KINDS.includes(ref?.kind) ? 'point' : LINE_KINDS.includes(ref?.kind) ? 'line' : PLANE_KINDS.includes(ref?.kind) ? 'plane' : null);
const fail = (message) => { throw new Error(message); };
function validateTopology(ref, key, what) {
  if (!isId(ref.body)) fail(`The ${what} reference has no body.`);
  if (!Number.isInteger(ref[key]) || ref[key] < 0) fail(`The ${what} reference is invalid.`);
  if (!Number.isInteger(ref.n) || ref.n <= ref[key]) fail(`The ${what} reference is invalid.`);
}
// Throws a message naming the problem; `want` limits the geometry ('point' | 'line' | 'plane' | null for any).
export function validateRef(ref, want = null, what = 'reference') {
  if (!ref || typeof ref !== 'object') fail(`Select the ${what}.`);
  const geometry = geometryOfRef(ref);
  if (!geometry) fail(`The ${what} is not a point, an axis or a plane.`);
  if (want && geometry !== want) fail(`The ${what} must be ${want === 'point' ? 'a point' : want === 'line' ? 'a straight edge or an axis' : 'a plane or a flat face'}.`);
  switch (ref.kind) {
    case 'origin': return;
    case 'vertex': validateTopology(ref, 'edge', what); if (!['start', 'end'].includes(ref.end)) fail(`The ${what} vertex is invalid.`); break;
    case 'midpoint': case 'center': validateTopology(ref, 'edge', what); break;
    case 'face-center': validateTopology(ref, 'face', what); break;
    case 'sketch-point': if (!isId(ref.sketch) || !isId(ref.point)) fail(`The ${what} sketch point is invalid.`); break;
    case 'construction-point': case 'construction-axis': case 'construction-plane': if (!isId(ref.construction)) fail(`The ${what} construction reference is invalid.`); break;
    case 'axis': if (!Object.hasOwn(AXIS_VECTORS, ref.axis)) fail(`The ${what} axis is invalid.`); return;
    case 'origin-plane': if (!Object.hasOwn(ORIGIN_PLANES, ref.plane)) fail(`The ${what} plane is invalid.`); return;
    case 'edge': validateTopology(ref, 'edge', what); break;
    case 'face-axis': validateTopology(ref, 'face', what); break;
    case 'face': validateTopology(ref, 'face', what); break;
    default: fail(`The ${what} is not a point, an axis or a plane.`);
  }
  // The persistent name of the picked edge or face, where it had one (a vertex: with the other edge that ends there).
  if (ref.name !== undefined || ref.meets !== undefined) {
    const onEdge = EDGE_KINDS.includes(ref.kind);
    if (!onEdge && !FACE_KINDS.includes(ref.kind)) fail(`The ${what} name is not valid.`);
    if (!(onEdge ? validEdgeName(ref.name) : validFaceName(ref.name, { body: false }))) fail(`The ${what} name is not valid.`);
    if (ref.kind === 'vertex' ? !validEdgeName(ref.meets) : ref.meets !== undefined) fail(`The ${what} name is not valid.`);
    if (ref.kind === 'edge' ? typeof ref.straight !== 'boolean' : ref.straight !== undefined) fail(`The ${what} name is not valid.`);
  } else if (ref.straight !== undefined) fail(`The ${what} name is not valid.`);
  // The geometry when picked (used for the live preview until the kernel answers, and as the guard).
  if (geometry === 'point' && !isVector(ref.at)) fail(`The ${what} has no position.`);
  if (geometry === 'line' && !(ref.at && isVector(ref.at.point) && isVector(ref.at.dir) && norm(ref.at.dir) > 1e-9)) fail(`The ${what} has no direction.`);
  if (geometry === 'plane' && !(ref.at && isVector(ref.at.origin) && isVector(ref.at.normal) && norm(ref.at.normal) > 1e-9)) fail(`The ${what} has no normal.`);
}
const validRef = (ref, want) => { try { validateRef(ref, want); return true; } catch { return false; } };
export { validRef as isValidRef };

// Bodies a reference sits on (none for origin and construction geometry).
export const refBodies = (ref) => (isId(ref?.body) ? [ref.body] : []);

// ---- Geometry of a reference ------------------------------------------------------------------------------------
// Fixed geometry of origin references; picked geometry (`at`) otherwise. The kernel uses resolveRefGeometry in move-kernel.js.
export function refGeometry(ref) {
  const geometry = geometryOfRef(ref);
  if (ref.kind === 'origin') return { kind: 'point', point: [0, 0, 0] };
  if (ref.kind === 'axis') return { kind: 'line', point: [0, 0, 0], dir: [...AXIS_VECTORS[ref.axis]] };
  if (ref.kind === 'origin-plane') return { kind: 'plane', origin: [0, 0, 0], normal: [...ORIGIN_PLANES[ref.plane]] };
  if (geometry === 'point') return { kind: 'point', point: [...ref.at] };
  if (geometry === 'line') return { kind: 'line', point: [...ref.at.point], dir: unit(ref.at.dir) };
  return { kind: 'plane', origin: [...ref.at.origin], normal: unit(ref.at.normal) };
}
export const pointOf = (geometry) => (geometry.kind === 'point' ? geometry.point : geometry.kind === 'line' ? geometry.point : geometry.origin);

// A short label for a panel chip: "Vertex", "Edge midpoint", "Z axis", "XY plane", "Face", ...
export function refLabel(ref, name = (id) => id) {
  const on = ref.body ? ` · ${name(ref.body)}` : '';
  switch (ref?.kind) {
    case 'origin': return 'Origin';
    case 'vertex': return `Vertex${on}`;
    case 'midpoint': return `Edge midpoint${on}`;
    case 'center': return `Circle centre${on}`;
    case 'face-center': return `Face centre${on}`;
    case 'sketch-point': return 'Sketch point';
    case 'axis': return `${ref.axis.toUpperCase()} axis`;
    case 'origin-plane': return `${ref.plane} plane`;
    case 'edge': return `Edge${on}`;
    case 'face-axis': return `Face axis${on}`;
    case 'face': return `Face${on}`;
    case 'construction-point': return 'Construction point';
    case 'construction-axis': return 'Construction axis';
    case 'construction-plane': return 'Construction plane';
    default: return 'Select';
  }
}

// ---- Rotations ---------------------------------------------------------------------------------------------
const RAD = Math.PI / 180;
// Rotation by `degrees` about the unit `axis` (right-handed): Rodrigues' formula.
export function axisAngleMatrix(axis, degrees) {
  const [x, y, z] = unit(axis, 'rotation axis');
  const c = Math.cos(degrees * RAD), s = Math.sin(degrees * RAD), k = 1 - c;
  return [
    [c + x * x * k, x * y * k - z * s, x * z * k + y * s],
    [y * x * k + z * s, c + y * y * k, y * z * k - x * s],
    [z * x * k - y * s, z * y * k + x * s, c + z * z * k],
  ];
}
const IDENTITY = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
// A world axis that is far from `a`.
const farAxis = (a) => { const abs = a.map(Math.abs); const i = abs.indexOf(Math.min(...abs)); return [0, 1, 2].map((k) => (k === i ? 1 : 0)); };
export const perpendicular = (a) => unit(cross(a, farAxis(a)));
// The smallest rotation that turns unit `a` onto unit `b` (a half turn about a perpendicular when they are opposite).
export function rotationBetween(a, b) {
  const u = unit(a), v = unit(b);
  const c = Math.max(-1, Math.min(1, dot(u, v)));
  if (c > 1 - 1e-15) return IDENTITY.map((row) => [...row]);
  if (c < -1 + 1e-12) return axisAngleMatrix(perpendicular(u), 180);
  return axisAngleMatrix(cross(u, v), Math.acos(c) / RAD);
}

// The stored move for "x' = landing + M (x − pivot)": the pivot goes to `landing`, everything turns by M about it.
export function moveFromMatrix(matrix, pivot, landing = pivot) {
  return { t: cleanVector(sub(landing, pivot)), r: eulerFromMatrix(matrix), pivot: cleanVector(pivot) };
}

// Rotate by `degrees` about a unit world-space vector through the gizmo centre, on top of the current pose (the Set Pivot axes
// can point anywhere; the move-math `rotateAbout` turns about world axes only).
export function rotateAboutVector(move, vector, degrees) {
  const matrix = multiply(axisAngleMatrix(vector, degrees), rotationMatrix(move.r));
  return { t: [...move.t], r: eulerFromMatrix(matrix), pivot: [...move.pivot] };
}

// ---- Transforms of the move types --------------------------------------------------------------------------------
// Rotate: `degrees` about the line. The pivot is the line's point, so nothing translates.
export function rotateMove(line, degrees) {
  if (!Number.isFinite(degrees)) throw new Error('Enter the rotation angle.');
  return moveFromMatrix(axisAngleMatrix(line.dir, degrees), line.point);
}
// Point to Point: a translation that puts `from` on `to`.
export const pointToPointMove = (from, to) => ({ t: cleanVector(sub(to, from)), r: [0, 0, 0], pivot: cleanVector(from) });
// Point to Position: the point moves by the offsets, or to the absolute position.
export function pointToPositionMove(from, position, mode = 'offset') {
  if (!isVector(position)) throw new Error('Enter the X, Y and Z of the position.');
  if (!POSITION_MODES.includes(mode)) throw new Error('Choose Offset or Absolute.');
  return mode === 'absolute' ? pointToPointMove(from, position) : { t: cleanVector(position), r: [0, 0, 0], pivot: cleanVector(from) };
}

// The transform a move stands for, re-made from its references through `geometryOf(ref)` (stored `at` geometry on the client,
// the exact resolved geometry in the kernel). A move without references is its own stored transform.
export function derivedMove(feature, geometryOf = refGeometry, alignMove = null) {
  if (feature.align) {
    if (!alignMove) throw new Error('Align needs its transform function.');
    return alignMove(geometryOf(feature.align.from), geometryOf(feature.align.to), feature.align);
  }
  if (feature.moveType === 'rotate') return rotateMove(asLine(geometryOf(feature.axis)), feature.angle);
  if (feature.moveType === 'point') return pointToPointMove(asPoint(geometryOf(feature.from)), asPoint(geometryOf(feature.to)));
  if (feature.moveType === 'position') return pointToPositionMove(asPoint(geometryOf(feature.from)), feature.position, feature.positionMode ?? 'offset');
  return { t: [...feature.t], r: [...feature.r], pivot: [...feature.pivot] };
}
const asPoint = (geometry) => { if (geometry.kind !== 'point') throw new Error('The reference must be a point.'); return geometry.point; };
const asLine = (geometry) => { if (geometry.kind !== 'line') throw new Error('The axis must be a straight edge or an axis.'); return geometry; };
export const isDerivedMove = (feature) => Boolean(feature?.align) || STORED_MOVE_TYPES.includes(feature?.moveType);

// ---- Validation of the version-9 fields of a move -----------------------------------------------------------------------
function validateAxes(axes) {
  if (!Array.isArray(axes) || axes.length !== 3 || !axes.every(isVector)) fail('The pivot axes are invalid.');
  for (let i = 0; i < 3; i++) {
    if (Math.abs(norm(axes[i]) - 1) > 1e-6) fail('The pivot axes must be unit vectors.');
    for (let j = i + 1; j < 3; j++) if (Math.abs(dot(axes[i], axes[j])) > 1e-6) fail('The pivot axes must be perpendicular.');
  }
  if (dot(cross(axes[0], axes[1]), axes[2]) < 0) fail('The pivot axes must be right-handed.');
}
const ids = (list, what, max = 10000) => {
  if (!Array.isArray(list) || !list.length || list.length > max || list.some((id) => !isId(id)) || new Set(list).size !== list.length) fail(`Select the ${what}.`);
};
// Every optional field of a move (see the header). Throws a message naming the first problem.
export function validateMoveExtras(feature, { validateAlign } = {}) {
  const sketches = feature.sketches;
  const hasBodies = Array.isArray(feature.bodies) && feature.bodies.length > 0;
  if (sketches !== undefined) ids(sketches, 'sketches to move', MAX_MOVE_SKETCHES);
  if (!hasBodies && !sketches) fail('Move requires at least one body.');
  if (!Array.isArray(feature.bodies) || feature.bodies.some((id) => !isId(id)) || new Set(feature.bodies).size !== feature.bodies.length) fail('Move requires at least one body.');
  if (feature.components !== undefined) { ids(feature.components, 'components to move'); if (sketches) fail('Move either components or sketches.'); if (!hasBodies) fail('The components have no bodies to move.'); }
  if (feature.copy !== undefined) {
    if (feature.copy !== true) fail('Create Copy must be on or absent.');
    if (!hasBodies) fail('Only bodies and components can be copied.');
    if (sketches) fail('Sketches cannot be copied by Move/Copy.');
  }
  if (feature.pivotAxes !== undefined) validateAxes(feature.pivotAxes);
  if (feature.align !== undefined) {
    if (feature.moveType !== undefined) fail('An Align has no move type.');
    if (feature.copy) fail('Align moves its objects; it does not copy them.');
    if (sketches) fail('Align moves bodies and components.');
    (validateAlign ?? (() => {}))(feature.align);
    return;
  }
  if (feature.moveType === undefined) {
    for (const key of ['axis', 'angle', 'from', 'to', 'position', 'positionMode']) if (feature[key] !== undefined) fail(`Unexpected "${key}" on a free move.`);
    return;
  }
  if (!STORED_MOVE_TYPES.includes(feature.moveType)) fail('Unknown move type.');
  if (feature.pivotAxes !== undefined) fail('Set Pivot axes only apply to Free Move and Translate.');
  if (feature.moveType === 'rotate') {
    validateRef(feature.axis, 'line', 'rotation axis');
    if (!Number.isFinite(feature.angle)) fail('Enter the rotation angle.');
    for (const key of ['from', 'to', 'position', 'positionMode']) if (feature[key] !== undefined) fail(`Unexpected "${key}" on a rotation.`);
    return;
  }
  validateRef(feature.from, 'point', feature.moveType === 'point' ? 'origin point' : 'point');
  if (feature.axis !== undefined || feature.angle !== undefined) fail('Point moves have no axis or angle.');
  if (feature.moveType === 'point') {
    validateRef(feature.to, 'point', 'target point');
    if (feature.position !== undefined || feature.positionMode !== undefined) fail('Point to Point has no position.');
    return;
  }
  if (feature.to !== undefined) fail('Point to Position has no target point.');
  if (!isVector(feature.position)) fail('Enter the X, Y and Z of the position.');
  if (feature.positionMode !== undefined && !POSITION_MODES.includes(feature.positionMode)) fail('Choose Offset or Absolute.');
}
// Does this move use anything a version-8 or older file cannot describe?
export const usesMoveVersion9 = (feature) => feature?.type === 'move' && ['moveType', 'align', 'copy', 'components', 'sketches', 'pivotAxes'].some((key) => feature[key] !== undefined);

const stable = (value) => (Array.isArray(value) ? value.map(stable) : value && typeof value === 'object'
  ? Object.fromEntries(Object.keys(value).filter((key) => value[key] !== undefined).sort().map((key) => [key, stable(value[key])])) : value);
export const moveExtrasEqual = (a, b) => JSON.stringify(stable(extrasOf(a))) === JSON.stringify(stable(extrasOf(b)));
const extrasOf = (feature) => Object.fromEntries(['moveType', 'axis', 'angle', 'from', 'to', 'position', 'positionMode', 'align', 'copy', 'components', 'sketches', 'pivotAxes'].map((key) => [key, feature[key]]));

// ---- Copies ------------------------------------------------------------------------------------------------
// The id of the copy a Create Copy move makes of a source body: stable across rebuilds, like Mirror's and Pattern's.
export const copyBodyId = (feature, source) => `${typeof feature === 'string' ? feature : feature.id}:copy:${source}`;
export const isCopyId = (id) => typeof id === 'string' && id.includes(':copy:');

// ---- Set Pivot ---------------------------------------------------------------------------------------------------
// A right-handed orthonormal frame whose Z is `z` (and whose X is as close as possible to `x` when given).
export function axesFromZ(z, x = null) {
  const zz = unit(z);
  let xx = x ? sub(x, scale(zz, dot(x, zz))) : null;
  if (!xx || norm(xx) < 1e-9) xx = sub(farAxis(zz), scale(zz, dot(farAxis(zz), zz)));
  xx = unit(xx);
  return [cleanVector(xx), cleanVector(cross(zz, xx)), cleanVector(zz)];
}
export const WORLD_AXES = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
export const isWorldAxes = (axes) => !axes || axes.every((axis, i) => axis.every((value, k) => Math.abs(value - WORLD_AXES[i][k]) < 1e-12));
// Where Set Pivot snaps for a picked entity, and how the pivot axes turn: a vertex or point keeps the axes; a straight edge snaps
// to its midpoint with Z along it; a circular edge to its centre with Z along its axis; a flat face to its centre with Z along
// its normal; a curved face to its centre (axes unchanged).
// entity: { kind: 'point', point } | { kind: 'edge', a, b, m, circle? } | { kind: 'face', center, normal? }
export function pivotSnap(entity) {
  if (entity.kind === 'point') return { point: [...entity.point], axes: null };
  if (entity.kind === 'edge') {
    if (entity.circle) return { point: [...entity.circle.center], axes: axesFromZ(entity.circle.axis) };
    const direction = sub(entity.b, entity.a);
    return { point: entity.m ? [...entity.m] : scale(add(entity.a, entity.b), 0.5), axes: norm(direction) > 1e-12 ? axesFromZ(direction) : null };
  }
  if (entity.kind === 'face') return { point: [...entity.center], axes: entity.normal ? axesFromZ(entity.normal) : null };
  throw new Error('Pick a vertex, an edge or a face to snap the pivot to.');
}

// ---- Sketches ------------------------------------------------------------------------------------------------
// A sketch carried rigidly by a move. Its plane is turned and moved; its point coordinates are re-expressed in the new plane (whose
// coordinates are measured from the world origin projected onto it, frames.js), and its direction vectors (spline end tangents,
// dimension label offsets) turned with it. The result is the same planar geometry, moved. `planeOps` supplies frames.js helpers.
export function movedSketch(sketch, move, { frameOf, planeFromNormal, planePoint, toPlaneCoordinates }) {
  const matrix = rotationMatrix(move.r);
  const frame = frameOf(sketch.plane);
  const landing = applyMove(move, frame.origin);
  const plane = planeFromNormal(transformVector(matrix, frame.normal), landing);
  const next = frameOf(plane);
  const toWorld = ([u, v]) => applyMove(move, planePoint(sketch.plane, u, v));
  const local = (world) => { const [u, v] = toPlaneCoordinates(plane, world); return [cleanNumber(u), cleanNumber(v)]; };
  const turn = ([du, dv]) => {
    const d = transformVector(matrix, add(scale(frame.right, du), frame.up, dv));
    return [cleanNumber(dot(d, next.right)), cleanNumber(dot(d, next.up))];
  };
  const points = sketch.points.map((point) => { const [u, v] = local(toWorld([point.u, point.v])); return { ...point, u, v }; });
  const entities = sketch.entities.map((entity) => (entity.kind === 'spline' && entity.tangents
    ? { ...entity, tangents: Object.fromEntries(Object.entries(entity.tangents).map(([key, value]) => [key, turn(value)])) } : entity));
  const constraints = sketch.constraints.map((constraint) => (Array.isArray(constraint.label) ? { ...constraint, label: turn(constraint.label) } : constraint));
  return { ...sketch, plane, points, entities, constraints };
}
// Sketch features of `ids` that a move refuses to carry, with the reason (projected geometry is tied to the bodies it projects).
export function sketchMoveProblem(sketch) {
  if (!sketch) return 'The sketch no longer exists before this move.';
  if (sketch.projections?.length || sketch.entities?.some((entity) => entity.projected)) return 'A sketch with projected (linked) geometry cannot be moved: its links tie it to the bodies it projects. Break the links first.';
  return '';
}

// Inverse rotation helper used by tests and the align maths.
export const inverseOf = (matrix) => transpose(matrix);
