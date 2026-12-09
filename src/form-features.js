// Revolve, Sweep and Loft (Fusion's Create group): the stored feature recipes, their validation, equality and descriptions.
// Pure data and maths, no DOM and no kernel; the exact OCCT solids are built by form-kernel.js. Like a profile Extrude, each
// turns closed profiles into one tool solid per profile and then joins, cuts, intersects or stands as a new body.
//
// Profiles (Revolve and Sweep) are one of
//   sketch, profiles            closed profile keys of one earlier sketch (the same selection as profile Extrude)
//   face                        a planar face of a body: an object reference { kind: 'face', body, index, center, planar, source? }
//                               exactly as Extrude's To Object stores faces (see extrude-options.js)
// Axes and path edges are Solid Pattern references (pattern.js): { origin: 'X' | 'Y' | 'Z' }, a sketch curve
// { sketch, entity } or an exact body edge { body, edge: { a, m, b } }.
//
//   { id, type: 'revolve', <profile>, axis, angle, direction?, angle2?, extent?, operation }
//       angle      degrees, signed for One Side (the sign turns right-handed about the axis direction or against it);
//                  positive for Two Sides (side 1) and Symmetric (each side). Kept whatever the extent, so switching back restores it.
//       direction  absent (One Side) | 'two' | 'symmetric'
//       angle2     Two Sides only: the positive angle of side 2, turning the other way
//       extent     absent (Angle) | { type: 'full' } (360°) | { type: 'object', object } (To Object, the way `angle`'s sign
//                  says: a plane or flat face containing the axis, where the profile turns until it lies in it; or a plane off
//                  the axis, a curved face or a whole body, where it turns until it meets the object)
//   { id, type: 'sweep', <profile>, path, orientation?, distance?, taper?, operation }
//       path         ordered connected curves (1..100): sketch lines, arcs, circles and body edges
//       orientation  absent (Perpendicular: the profile turns with the path) | 'parallel' (it keeps its orientation)
//       distance     absent (1) | 0 < fraction < 1 of the path length swept
//       taper        absent (0) | degrees: the profile scales linearly along the path so that its farthest point from the path
//                    start moves outward (positive) or inward (negative) at this angle
//   { id, type: 'loft', sections, closed?, operation }
//       sections   2..50 in loft order, each { sketch, profile } (one closed profile key), { face } (a planar face) or
//                  { sketch, point } (a sketch point, first or last section only)
//       closed     true: the loft continues from the last section back to the first (3 sections or more, no points)
//
// Every option equal to its default is not stored, so a recipe has one canonical form.
import { validateObject } from './extrude-options.js';
import { isLinePatternReference, isParametricBodyReference, validatePatternReference } from './pattern.js';
import { resolveSupport } from './construction.js';

export const FORM_TYPES = ['revolve', 'sweep', 'loft'];
export const FORM_LABELS = { revolve: 'Revolve', sweep: 'Sweep', loft: 'Loft' };
export const FORM_OPERATIONS = ['new', 'join', 'cut', 'intersect'];
export const REVOLVE_DIRECTIONS = ['one', 'two', 'symmetric'];
export const REVOLVE_DIRECTION_LABELS = { one: 'One Side', two: 'Two Sides', symmetric: 'Symmetric' };
export const REVOLVE_EXTENTS = ['angle', 'full', 'object'];
export const REVOLVE_EXTENT_LABELS = { angle: 'Angle', full: 'Full', object: 'To Object' };
export const SWEEP_ORIENTATIONS = ['perpendicular', 'parallel'];
export const SWEEP_ORIENTATION_LABELS = { perpendicular: 'Perpendicular', parallel: 'Parallel' };
export const MAX_SWEEP_TAPER = 45;
export const MAX_PATH = 100;
export const MAX_SECTIONS = 50;

const OPERATION_LABELS = { new: 'New Body', join: 'Join', cut: 'Cut', intersect: 'Intersect' };
const isId = (value) => typeof value === 'string' && value.length > 0;
const fail = (message) => { throw new Error(message); };

export const isRevolve = (feature) => feature?.type === 'revolve';
export const isSweep = (feature) => feature?.type === 'sweep';
export const isLoft = (feature) => feature?.type === 'loft';
export const isForm = (feature) => FORM_TYPES.includes(feature?.type);

// ---- Shared parts ------------------------------------------------------------------------
export function validateProfileSource(feature, label) {
  const sketched = feature.sketch !== undefined || feature.profiles !== undefined;
  if (sketched && feature.face !== undefined) fail(`${label} takes sketch profiles or a planar face, not both.`);
  if (!sketched && feature.face === undefined) fail(`${label} needs a profile: select closed sketch profiles or a planar face.`);
  if (sketched) {
    if (!isId(feature.sketch)) fail(`${label} needs the sketch of its profiles.`);
    const { profiles } = feature;
    if (!Array.isArray(profiles) || !profiles.length || profiles.some((key) => !isId(key)) || new Set(profiles).size !== profiles.length) fail(`${label} needs at least one distinct closed sketch profile.`);
  } else validateObject(feature.face, { what: 'profile face', allowBody: false, allowCurved: false });
}
// An axis or path reference: an origin axis, a sketch curve or an exact body edge.
export function validateCurveReference(reference, what) {
  if (isLinePatternReference(reference)) fail(`The ${what} must be an origin axis, a sketch curve or a body edge.`);
  try { validatePatternReference(reference); } catch { fail(`The ${what} reference is invalid.`); }
  if (reference.vector !== undefined || reference.face !== undefined) fail(`The ${what} must be an origin axis, a sketch curve or a body edge.`);
  if (reference.reversed !== undefined) fail(`The ${what} cannot be reversed.`);
}
function validateOperation(feature, label) {
  if (!FORM_OPERATIONS.includes(feature.operation)) fail(`Unknown ${label} operation.`);
}
const angleOk = (value) => Number.isFinite(value);

// ---- Revolve --------------------------------------------------------------------------------
export function validateRevolve(feature) {
  if (!feature || typeof feature !== 'object') fail('Unknown revolve.');
  validateProfileSource(feature, 'Revolve');
  if (feature.axis === undefined) fail('Revolve needs an axis: a sketch line, a straight or circular body edge, a cylindrical face, a construction axis or an origin axis.');
  if (isLinePatternReference(feature.axis) || isParametricBodyReference(feature.axis)) {
    // A parametric topology axis (move-refs.js LineRef: a body edge or the axis of a cylindrical, conical or toroidal face).
    try { validatePatternReference(feature.axis); } catch { fail('The revolve axis reference is invalid.'); }
    if (feature.axis.reversed !== undefined) fail('The revolve axis cannot be reversed.');
  } else {
    validateCurveReference(feature.axis, 'revolve axis');
    if (feature.axis.origin === undefined && feature.axis.sketch === undefined && feature.axis.edge === undefined && feature.axis.construction === undefined) fail('Revolve needs an axis.');
  }
  const direction = feature.direction ?? 'one';
  if (!REVOLVE_DIRECTIONS.includes(direction)) fail('Unknown revolve direction.');
  if (!angleOk(feature.angle) || feature.angle === 0) fail('The revolve angle must be a non-zero number of degrees.');
  const extent = feature.extent;
  if (extent !== undefined) {
    if (!extent || typeof extent !== 'object' || !['full', 'object'].includes(extent.type)) fail('Unknown revolve extent.');
    if (direction !== 'one') fail(`${REVOLVE_EXTENT_LABELS[extent.type]} revolves one way: choose One Side.`);
    if (extent.type === 'object') validateObject(extent.object, { what: 'revolve object' });
  }
  if (!extent) {
    if (direction === 'one' && Math.abs(feature.angle) > 360) fail('The revolve angle is limited to 360°.');
    if (direction === 'two') {
      if (!(feature.angle > 0)) fail('Two Sides needs a positive angle on side 1.');
      if (!angleOk(feature.angle2) || !(feature.angle2 > 0)) fail('Two Sides needs a positive angle on side 2.');
      if (feature.angle + feature.angle2 > 360 + 1e-9) fail('The two sides together are limited to 360°.');
    }
    if (direction === 'symmetric' && !(feature.angle > 0 && feature.angle <= 180)) fail('Symmetric needs an angle between 0° and 180° on each side.');
  }
  if (direction !== 'two' && feature.angle2 !== undefined) fail('Side 2 only applies to a Two Sides revolve.');
  if (direction === 'two' && feature.angle2 === undefined) fail('Two Sides needs the angle of side 2.');
  validateOperation(feature, 'revolve');
}

// ---- Sweep ----------------------------------------------------------------------------------
// A path (Sweep, Pipe): 1..100 distinct sketch curves or body edges.
export function validatePathReferences(path, label) {
  const lower = label.toLowerCase();
  if (!Array.isArray(path) || !path.length) fail(`${label} needs a path: select connected sketch curves or body edges.`);
  if (path.length > MAX_PATH) fail(`A ${lower} path is limited to ${MAX_PATH} curves.`);
  path.forEach((reference) => {
    validateCurveReference(reference, 'path');
    if (reference.origin !== undefined) fail(`A ${lower} path is made of sketch curves or body edges, not origin axes.`);
  });
  if (new Set(path.map((reference) => JSON.stringify(reference))).size !== path.length) fail(`A ${lower} path cannot use the same curve twice.`);
}
export function validateSweep(feature) {
  if (!feature || typeof feature !== 'object') fail('Unknown sweep.');
  validateProfileSource(feature, 'Sweep');
  validatePathReferences(feature.path, 'Sweep');
  if (feature.orientation !== undefined && !SWEEP_ORIENTATIONS.includes(feature.orientation)) fail('Unknown sweep orientation.');
  if (feature.distance !== undefined && !(Number.isFinite(feature.distance) && feature.distance > 0 && feature.distance <= 1)) fail('The distance along the path is a fraction greater than 0 and at most 1.');
  if (feature.taper !== undefined) {
    if (!Number.isFinite(feature.taper)) fail('The sweep taper angle must be a number.');
    if (Math.abs(feature.taper) > MAX_SWEEP_TAPER) fail(`The sweep taper angle is limited to ±${MAX_SWEEP_TAPER}°.`);
  }
  if (feature.twist !== undefined) fail('Twist Angle is not supported: OCCT has no exact twisted sweep.');
  validateOperation(feature, 'sweep');
}

// ---- Loft -----------------------------------------------------------------------------------
export function validateSection(section, index) {
  const at = `Loft profile ${index + 1}`;
  if (!section || typeof section !== 'object') fail(`${at} is missing.`);
  if (section.face !== undefined) {
    if (section.sketch !== undefined || section.profile !== undefined || section.point !== undefined) fail(`${at} is a face or a sketch item, not both.`);
    validateObject(section.face, { what: `loft profile ${index + 1} face`, allowBody: false, allowCurved: false });
    return 'face';
  }
  if (!isId(section.sketch)) fail(`${at} needs its sketch.`);
  if ((section.profile === undefined) === (section.point === undefined)) fail(`${at} is one closed profile or one sketch point.`);
  if (section.profile !== undefined && !isId(section.profile)) fail(`${at} has an invalid profile.`);
  if (section.point !== undefined && !isId(section.point)) fail(`${at} has an invalid point.`);
  return section.point !== undefined ? 'point' : 'profile';
}
export function validateLoft(feature) {
  if (!feature || typeof feature !== 'object') fail('Unknown loft.');
  const { sections } = feature;
  if (!Array.isArray(sections) || sections.length < 2) fail('Loft needs two or more profiles.');
  if (sections.length > MAX_SECTIONS) fail(`A loft is limited to ${MAX_SECTIONS} profiles.`);
  const kinds = sections.map(validateSection);
  if (kinds.every((kind) => kind === 'point')) fail('Loft needs at least one closed profile, not only points.');
  if (kinds.slice(1, -1).includes('point')) fail('A sketch point can only be the first or the last loft profile.');
  if (new Set(sections.map((section) => JSON.stringify(sectionKey(section)))).size !== sections.length) fail('A loft cannot use the same profile twice.');
  if (feature.closed !== undefined) {
    if (feature.closed !== true) fail('Closed is stored only when on.');
    if (kinds.includes('point')) fail('A closed loft cannot start or end at a point.');
    if (sections.length < 3) fail('A closed loft needs at least three profiles.');
  }
  validateOperation(feature, 'loft');
}
// Identity of a section (a face by its body, index and centre).
export const sectionKey = (section) => (section.face ? { body: section.face.body, index: section.face.index, center: section.face.center } : { sketch: section.sketch, profile: section.profile, point: section.point });

export function validateForm(feature) {
  if (isRevolve(feature)) return validateRevolve(feature);
  if (isSweep(feature)) return validateSweep(feature);
  if (isLoft(feature)) return validateLoft(feature);
  fail('Unknown feature.');
}

// ---- Canonical form, equality, description ---------------------------------------------------
// Default-valued options are dropped so every recipe has one stored form.
export function normalizeForm(feature) {
  const next = { ...feature };
  if (isRevolve(next)) {
    if (next.direction === 'one') delete next.direction;
    if (next.extent?.type === 'angle') delete next.extent;
    if ((next.direction ?? 'one') !== 'two') delete next.angle2;
  }
  if (isSweep(next)) {
    if (next.orientation === 'perpendicular') delete next.orientation;
    if (next.distance === 1) delete next.distance;
    if (next.taper === 0) delete next.taper;
  }
  if (isLoft(next) && next.closed !== true) delete next.closed;
  return next;
}
// JSON with sorted keys and without the concrete `plane` resolveFeatures adds to plane references.
function stable(value) {
  if (Array.isArray(value)) return value.map(stable);
  if (!value || typeof value !== 'object') return value;
  const source = value.kind === 'plane' ? (({ plane, ...rest }) => rest)(value) : value;
  return Object.fromEntries(Object.keys(source).filter((key) => source[key] !== undefined).sort().map((key) => [key, stable(source[key])]));
}
export const formEqual = (a, b) => Boolean(a && b) && a.type === b.type && JSON.stringify(stable(normalizeForm(a))) === JSON.stringify(stable(normalizeForm(b)));

const profileCount = (feature) => (feature.face ? 'face' : `${feature.profiles.length} ${feature.profiles.length === 1 ? 'profile' : 'profiles'}`);
const degrees = (value, format) => `${format(value)}°`;
export function describeForm(feature, format = String) {
  const op = OPERATION_LABELS[feature.operation] ?? feature.operation;
  if (isRevolve(feature)) {
    const parts = ['Revolve', op];
    const direction = feature.direction ?? 'one';
    if (feature.extent?.type === 'full') parts.push('Full 360°');
    else if (feature.extent?.type === 'object') parts.push('To Object');
    else if (direction === 'two') parts.push(`${degrees(feature.angle, format)} + ${degrees(feature.angle2, format)}`, 'Two Sides');
    else if (direction === 'symmetric') parts.push(`${degrees(feature.angle, format)} each way`, 'Symmetric');
    else parts.push(degrees(feature.angle, format));
    parts.push(profileCount(feature));
    return parts.join(' · ');
  }
  if (isSweep(feature)) {
    const parts = ['Sweep', op, profileCount(feature), `${feature.path.length}-curve path`];
    if (feature.orientation === 'parallel') parts.push('Parallel');
    if (feature.distance !== undefined && feature.distance !== 1) parts.push(`${format(feature.distance * 100)}% of path`);
    if (feature.taper) parts.push(`Taper ${degrees(feature.taper, format)}`);
    return parts.join(' · ');
  }
  if (isLoft(feature)) {
    const points = feature.sections.filter((section) => section.point !== undefined).length;
    const parts = ['Loft', op, `${feature.sections.length - points} ${feature.sections.length - points === 1 ? 'profile' : 'profiles'}`];
    if (points) parts.push(`${points} ${points === 1 ? 'point' : 'points'}`);
    if (feature.closed) parts.push('Closed');
    return parts.join(' · ');
  }
  return 'Feature';
}

// The sketches a form feature reads its profiles, points, axis or path from.
export function formSketches(feature) {
  const ids = new Set();
  if (feature.sketch) ids.add(feature.sketch);
  if (feature.axis?.sketch) ids.add(feature.axis.sketch);
  for (const reference of feature.path ?? []) if (reference.sketch) ids.add(reference.sketch);
  for (const section of feature.sections ?? []) if (section.sketch) ids.add(section.sketch);
  return [...ids];
}

// The angles each side turns, about the axis direction: [start, sweep] in degrees, where the solid covers start..start+sweep.
// One Side: [0, angle] (negative angle turns the other way); Two Sides: [-angle2, angle + angle2]; Symmetric: [-angle, 2 angle];
// Full: [0, 360]. To Object has no fixed angle (the kernel measures it), so this returns null for it.
export function revolveSpan(feature) {
  if (feature.extent?.type === 'full') return [0, 360];
  if (feature.extent?.type === 'object') return null;
  const direction = feature.direction ?? 'one';
  if (direction === 'two') return [-feature.angle2, feature.angle + feature.angle2];
  if (direction === 'symmetric') return [-feature.angle, 2 * feature.angle];
  return [0, feature.angle];
}

// The fraction at which a pointer lands on a sampled path (a polyline [[x, y, z], ...] with cumulative lengths), nearest point.
export function pathFraction(points, target) {
  if (points.length < 2) return 0;
  const lengths = [0];
  for (let i = 1; i < points.length; i++) lengths.push(lengths[i - 1] + Math.hypot(...points[i].map((value, axis) => value - points[i - 1][axis])));
  const total = lengths.at(-1);
  if (!(total > 0)) return 0;
  let best = { distance: Infinity, at: 0 };
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1], b = points[i];
    const ab = b.map((value, axis) => value - a[axis]);
    const span = ab.reduce((sum, value) => sum + value * value, 0);
    const t = span > 0 ? Math.max(0, Math.min(1, ab.reduce((sum, value, axis) => sum + value * (target[axis] - a[axis]), 0) / span)) : 0;
    const foot = a.map((value, axis) => value + ab[axis] * t);
    const distance = Math.hypot(...foot.map((value, axis) => value - target[axis]));
    if (distance < best.distance) best = { distance, at: (lengths[i - 1] + t * (lengths[i] - lengths[i - 1])) / total };
  }
  return best.at;
}
// The point at `fraction` of a sampled path.
export function pointAtFraction(points, fraction) {
  if (!points.length) return null;
  const lengths = [0];
  for (let i = 1; i < points.length; i++) lengths.push(lengths[i - 1] + Math.hypot(...points[i].map((value, axis) => value - points[i - 1][axis])));
  const target = Math.max(0, Math.min(1, fraction)) * lengths.at(-1);
  for (let i = 1; i < points.length; i++) {
    if (lengths[i] >= target - 1e-12) {
      const span = lengths[i] - lengths[i - 1];
      const t = span > 0 ? (target - lengths[i - 1]) / span : 0;
      return points[i - 1].map((value, axis) => value + (points[i][axis] - value) * t);
    }
  }
  return points.at(-1);
}
// Orders polylines (each [[x, y, z], ...]) into one chain, flipping those that run backwards; null when they do not connect.
export function chainPolylines(lines, tolerance = 1e-5) {
  if (!lines.length) return null;
  const close = (a, b) => Math.hypot(...a.map((value, axis) => value - b[axis])) <= tolerance * Math.max(1, Math.hypot(...a));
  let chain = [...lines[0]];
  for (let i = 1; i < lines.length; i++) {
    const line = lines[i];
    const end = chain.at(-1);
    if (close(end, line[0])) chain = chain.concat(line.slice(1));
    else if (close(end, line.at(-1))) chain = chain.concat([...line].reverse().slice(1));
    else if (i === 1 && close(chain[0], line[0])) chain = [...chain].reverse().concat(line.slice(1));
    else if (i === 1 && close(chain[0], line.at(-1))) chain = [...chain].reverse().concat([...line].reverse().slice(1));
    else return null;
  }
  return chain;
}

// A Revolve To Object plane reference with its concrete `plane`, resolved against the features before this one.
export function resolveFormObjects(feature, ctx) {
  const object = feature.extent?.type === 'object' ? feature.extent.object : null;
  if (object?.kind !== 'plane') return feature;
  return { ...feature, extent: { ...feature.extent, object: { ...object, plane: resolveSupport(object.ref, ctx) } } };
}
