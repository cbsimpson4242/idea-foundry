// Fusion's Extrude options, shared by sketch-profile Extrude (`profile-extrude`) and face Extrude (`extrude`).
// Pure data, validation and maths: no DOM, no kernel. Every option is an optional field of the feature itself, and an
// absent field means the behaviour Extrude had before these options existed, so older documents rebuild unchanged:
//
//   start       absent                              Profile Plane: the extrusion starts on the profile (or face) plane
//               { type: 'offset', offset }          Offset: a signed distance along the profile normal
//               { type: 'object', object }          From Object: a picked plane or flat face (an object reference, below)
//   direction   absent ('one')                      One Side: `distance` is signed along the profile normal
//               'two'                               Two Sides: side 1 runs along +normal, `side2` along −normal
//               'symmetric'                         Symmetric: the same extent both ways
//   measurement absent ('half') | 'whole'           Symmetric only: `distance` is each half, or the whole length
//   extent      absent                              Distance: `distance` ends side 1
//               { type: 'object', object }          To Object: side 1 ends on a picked plane, face or body
//               { type: 'all', flip? }              All: through every body in that direction (`flip` reverses One Side)
//   taper       absent (0) | degrees                Taper Angle of side 1 (Symmetric: both sides). Positive widens the section
//                                                   along the extrusion, negative narrows it.
//   side2       { extent?, distance, taper? }       Two Sides only: the second side's own extent, distance and taper
//   thin        absent | { thickness, location }    Thin Extrude: a wall `thickness` mm thick along the profile's boundary
//                                                   (every loop of a closed profile, or the open chain of `curves`), at
//                                                   `location` 'side1' (inside a closed profile / left of an open chain),
//                                                   'side2' (outside / right) or 'center' (half each way)
//
// `distance` (and `side2.distance`) stay stored whatever the extent, so switching back to Distance restores them.
// An object reference is one of
//   { kind: 'plane', ref }                          an origin plane, construction plane or primitive face plane (construction.js
//                                                   plane refs); `resolveFeatures` adds its concrete `plane`
//   { kind: 'face', body, index, center, planar, source?, name? }
//                                                   one exact face of a body, guarded like Split/Shell faces. A flat face acts as
//                                                   its infinite plane; a curved face is used exactly (To Object only). `name`: the
//                                                   face's persistent name (face-names.js), by which the kernel finds it first
//   { kind: 'body', body }                          a whole body (To Object only): the extrusion stops where it meets the body
import { isPlaneRef, resolveSupport } from './construction.js';
import { frameOf, isValidPlane } from './frames.js';
import { checkFaceName, storedFaceName } from './face-names.js';

export const DIRECTIONS = ['one', 'two', 'symmetric'];
export const DIRECTION_LABELS = { one: 'One Side', two: 'Two Sides', symmetric: 'Symmetric' };
export const EXTENT_TYPES = ['distance', 'object', 'all'];
export const EXTENT_LABELS = { distance: 'Distance', object: 'To Object', all: 'All' };
export const START_TYPES = ['profile', 'offset', 'object'];
export const START_LABELS = { profile: 'Profile Plane', offset: 'Offset', object: 'From Object' };
export const MEASUREMENTS = ['half', 'whole'];
export const MEASUREMENT_LABELS = { half: 'Half Length', whole: 'Whole Length' };
export const MAX_TAPER = 89;
export const OPTION_KEYS = ['start', 'direction', 'measurement', 'extent', 'taper', 'side2', 'thin'];
export const THIN_LOCATIONS = ['side1', 'side2', 'center'];
export const THIN_LOCATION_LABELS = { side1: 'Side 1', side2: 'Side 2', center: 'Center' };
export const MAX_THIN = 10000;
// Thin Extrude is new in file version 10: an older app would ignore the field and build a solid extrusion.
export const usesThin = (feature) => feature?.thin !== undefined;

const isId = (value) => typeof value === 'string' && value.length > 0;
const vector = (value) => Array.isArray(value) && value.length === 3 && value.every(Number.isFinite);
const SOURCE_NORMALS = new Set(['+x', '-x', '+y', '-y', '+z', '-z', '+r', '-r', '+u', '-u', '+n', '-n', 'free']);
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

export const hasExtrudeOptions = (feature) => OPTION_KEYS.some((key) => feature?.[key] !== undefined);

// ---- Object references ------------------------------------------------------------------
// The reference a picked face record of the mesh ({ body, index, center, plane, ref }) becomes.
export function faceObject(face) {
  if (!face || !isId(face.body) || !Number.isInteger(face.index) || face.index < 0 || !vector(face.center)) throw new Error('Select an exact face of a solid body.');
  return { kind: 'face', body: face.body, index: face.index, center: [...face.center], planar: Boolean(face.plane), ...(face.ref ? { source: structuredClone(face.ref) } : {}), ...(face.name ? { name: storedFaceName(face.name) } : {}) };
}
export const planeObject = (ref) => ({ kind: 'plane', ref: structuredClone(ref) });
export const bodyObject = (body) => ({ kind: 'body', body });

export function validateObject(object, { what = 'object', allowBody = true, allowCurved = true } = {}) {
  if (!object || typeof object !== 'object') throw new Error(`Select the ${what}.`);
  if (object.kind === 'plane') {
    if (!isPlaneRef(object.ref)) throw new Error(`The ${what} plane must be an origin plane, a construction plane or a flat face.`);
    if (object.plane !== undefined && !isValidPlane(object.plane)) throw new Error(`The ${what} plane could not be resolved.`);
    return;
  }
  if (object.kind === 'face') {
    if (!isId(object.body) || !Number.isInteger(object.index) || object.index < 0 || !vector(object.center)) throw new Error(`The ${what} face reference is invalid.`);
    if (object.source && (!isId(object.source.feature) || !SOURCE_NORMALS.has(object.source.normal))) throw new Error(`The ${what} face source is invalid.`);
    checkFaceName(object.name, `${what} face`, { body: false });
    if (!allowCurved && object.planar === false) throw new Error(`The ${what} must be a plane or a flat face: a curved face cannot be used here.`);
    return;
  }
  if (object.kind === 'body') {
    if (!allowBody) throw new Error(`The ${what} must be a plane or a flat face, not a body.`);
    if (!isId(object.body)) throw new Error(`The ${what} body reference is invalid.`);
    return;
  }
  throw new Error(`Select the ${what}: a plane, a face${allowBody ? ' or a body' : ''}.`);
}

function validateExtent(extent, side, direction) {
  if (extent === undefined) return;
  if (!extent || typeof extent !== 'object' || !['object', 'all'].includes(extent.type)) throw new Error(`Unknown extent type for ${side}.`);
  if (extent.type === 'object') {
    if (direction === 'symmetric') throw new Error('Symmetric extrudes by Distance or All: choose One Side or Two Sides to extrude To Object.');
    validateObject(extent.object, { what: `${side} object` });
  }
  if (extent.type === 'all' && extent.flip !== undefined && typeof extent.flip !== 'boolean') throw new Error('The All flip must be on or off.');
  if (extent.type === 'all' && extent.flip && direction !== 'one') throw new Error('Flip only applies to a One Side All extent.');
}
function validateTaper(value, side) {
  if (value === undefined) return;
  if (!Number.isFinite(value)) throw new Error(`The ${side} taper angle must be a number.`);
  if (Math.abs(value) > MAX_TAPER) throw new Error(`The taper angle is limited to ±${MAX_TAPER}°.`);
}

// Throws a message naming the first problem. `distance` itself (finite, non-zero) is checked by the feature's own validator.
export function validateExtrudeOptions(feature) {
  const direction = feature.direction ?? 'one';
  if (!DIRECTIONS.includes(direction)) throw new Error('Unknown extrude direction.');
  if (feature.measurement !== undefined) {
    if (!MEASUREMENTS.includes(feature.measurement)) throw new Error('Unknown symmetric measurement.');
    if (direction !== 'symmetric') throw new Error('Half/Whole Length only applies to a Symmetric extrude.');
  }
  validateExtent(feature.extent, 'side 1', direction);
  validateTaper(feature.taper, 'side 1');
  const start = feature.start;
  if (start !== undefined) {
    if (!start || typeof start !== 'object' || !['offset', 'object'].includes(start.type)) throw new Error('Unknown extrude start.');
    if (start.type === 'offset' && !Number.isFinite(start.offset)) throw new Error('The start offset must be a number.');
    if (start.type === 'object') validateObject(start.object, { what: 'start', allowBody: false, allowCurved: false });
  }
  const extentType = feature.extent?.type ?? 'distance';
  if (direction === 'two') {
    if (extentType === 'distance' && !(feature.distance > 0)) throw new Error('Two Sides needs a positive distance on side 1.');
    const side2 = feature.side2;
    if (!side2 || typeof side2 !== 'object') throw new Error('Two Sides needs the extent of side 2.');
    validateExtent(side2.extent, 'side 2', direction);
    validateTaper(side2.taper, 'side 2');
    if (!Number.isFinite(side2.distance) || side2.distance === 0) throw new Error('Side 2 needs a non-zero distance.');
    if ((side2.extent?.type ?? 'distance') === 'distance' && !(side2.distance > 0)) throw new Error('Two Sides needs a positive distance on side 2.');
  } else if (feature.side2 !== undefined) throw new Error('Side 2 only applies to a Two Sides extrude.');
  if (direction === 'symmetric' && extentType === 'distance' && !(feature.distance > 0)) throw new Error('Symmetric needs a positive distance.');
  if (feature.thin !== undefined) {
    const thin = feature.thin;
    if (!thin || typeof thin !== 'object' || Array.isArray(thin)) throw new Error('Thin Extrude needs a wall thickness and location.');
    if (!Number.isFinite(thin.thickness) || !(thin.thickness > 0)) throw new Error('The wall thickness must be greater than zero.');
    if (thin.thickness > MAX_THIN) throw new Error(`The wall thickness is limited to ${MAX_THIN} mm.`);
    if (!THIN_LOCATIONS.includes(thin.location)) throw new Error('Choose the wall location: Side 1, Side 2 or Center.');
  }
}

// The canonical stored form: every field equal to its default is dropped, so the old behaviour has the old recipe.
export function normalizeExtrudeOptions(feature) {
  const next = { ...feature };
  if (next.direction === 'one') delete next.direction;
  if (next.measurement === 'half') delete next.measurement;
  if (next.taper === 0) delete next.taper;
  if (next.extent?.type === 'distance') delete next.extent;
  if (next.extent?.type === 'all' && next.extent.flip === false) next.extent = { type: 'all' };
  if (next.start?.type === 'profile') delete next.start;
  if ((next.direction ?? 'one') !== 'two') delete next.side2;
  else if (next.side2) {
    const side2 = { ...next.side2 };
    if (side2.taper === 0) delete side2.taper;
    if (side2.extent?.type === 'distance') delete side2.extent;
    next.side2 = side2;
  }
  if ((next.direction ?? 'one') !== 'symmetric') delete next.measurement;
  return next;
}

// Option fields only, without the resolved `plane` the document adds to plane references.
const unresolved = (_key, value) => {
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    const { plane, ...rest } = value;
    const sorted = value.kind === 'plane' ? rest : value;
    return Object.fromEntries(Object.keys(sorted).sort().map((key) => [key, sorted[key]]));
  }
  return value;
};
export const extrudeOptionsOf = (feature) => {
  const normal = normalizeExtrudeOptions(feature);
  return Object.fromEntries(OPTION_KEYS.filter((key) => normal[key] !== undefined).map((key) => [key, normal[key]]));
};
export const extrudeOptionsEqual = (a, b) => JSON.stringify(extrudeOptionsOf(a), unresolved) === JSON.stringify(extrudeOptionsOf(b), unresolved);

// A face extrude keeps its old rule only in its old configuration: Join pushes out (+), Cut pushes in (−).
export const isPlainExtrude = (feature) => !hasExtrudeOptions(normalizeExtrudeOptions(feature));

// " · Two Sides · Taper 5°" — only what differs from a plain one-sided Distance extrude, so old tiles read as before.
export function describeExtrudeOptions(feature, format = String) {
  const f = normalizeExtrudeOptions(feature);
  const parts = [];
  if (f.start?.type === 'offset') parts.push(`Offset ${format(f.start.offset)} mm`);
  if (f.start?.type === 'object') parts.push('From Object');
  if (f.direction === 'two') parts.push('Two Sides');
  if (f.direction === 'symmetric') parts.push(`Symmetric${f.measurement === 'whole' ? ' (whole)' : ''}`);
  if (f.extent) parts.push(EXTENT_LABELS[f.extent.type]);
  if (f.taper) parts.push(`Taper ${format(f.taper)}°`);
  if (f.side2?.extent) parts.push(`Side 2 ${EXTENT_LABELS[f.side2.extent.type]}`);
  if (f.side2 && !f.side2.extent) parts.push(`Side 2 ${format(f.side2.distance)} mm`);
  if (f.side2?.taper) parts.push(`Side 2 taper ${format(f.side2.taper)}°`);
  if (f.thin) parts.push(`Thin ${format(f.thin.thickness)} mm ${THIN_LOCATION_LABELS[f.thin.location]}`);
  return parts.map((part) => ` · ${part}`).join('');
}

// The plane references, with their concrete `plane`, resolved against the features before this one.
export function resolveExtrudeObjects(feature, ctx) {
  const resolve = (object) => (object?.kind === 'plane' ? { ...object, plane: resolveSupport(object.ref, ctx) } : object);
  const next = { ...feature };
  if (feature.start?.type === 'object') next.start = { ...feature.start, object: resolve(feature.start.object) };
  if (feature.extent?.type === 'object') next.extent = { ...feature.extent, object: resolve(feature.extent.object) };
  if (feature.side2?.extent?.type === 'object') next.side2 = { ...feature.side2, extent: { ...feature.side2.extent, object: resolve(feature.side2.extent.object) } };
  return next;
}

// ---- Sides -----------------------------------------------------------------------------
// Each side the kernel builds: `sign` is the direction along the profile normal (null: To Object picks the side the object
// is on, trying `prefer` first), `length` the Distance length, `extent` the extent and `taper` the angle in degrees.
export function extrusionSides(feature) {
  const direction = feature.direction ?? 'one';
  const extent = feature.extent ?? { type: 'distance' };
  const taper = feature.taper ?? 0;
  if (direction === 'one') {
    const sign = extent.type === 'all' ? (extent.flip ? -1 : 1) : extent.type === 'object' ? null : Math.sign(feature.distance);
    return [{ side: 1, sign, prefer: Math.sign(feature.distance) || 1, length: Math.abs(feature.distance), extent, taper }];
  }
  if (direction === 'symmetric') {
    const length = feature.measurement === 'whole' ? feature.distance / 2 : feature.distance;
    return [1, -1].map((sign, index) => ({ side: index + 1, sign, prefer: sign, length, extent, taper }));
  }
  const side2 = feature.side2;
  return [
    { side: 1, sign: 1, prefer: 1, length: feature.distance, extent, taper },
    { side: 2, sign: -1, prefer: -1, length: side2.distance, extent: side2.extent ?? { type: 'distance' }, taper: side2.taper ?? 0 },
  ];
}

// Where the extrusion starts along the profile normal, relative to the profile plane, when that is a single height:
// { height } for Profile Plane, Offset and a parallel From Object plane; { tilted: plane } for a plane at an angle.
// `profilePlane` is the concrete plane of the profile; `startPlane` the concrete plane of a From Object start (if any).
export function startHeight(feature, profilePlane, startPlane = null) {
  const start = feature.start;
  if (!start) return { height: 0 };
  if (start.type === 'offset') return { height: start.offset };
  if (!startPlane) return null;
  const { normal, origin } = frameOf(profilePlane);
  const other = frameOf(startPlane);
  const cos = dot(normal, other.normal);
  if (Math.abs(Math.abs(cos) - 1) <= 1e-9) return { height: dot(normal, other.origin.map((value, axis) => value - origin[axis])) };
  return { tilted: startPlane };
}

// Height above the profile plane (along its unit `normal`) at which the line through `point` along the normal meets `plane`;
// null when the plane runs along the normal.
export function heightOnPlane(point, normal, plane) {
  const other = frameOf(plane);
  const facing = dot(other.normal, normal);
  if (Math.abs(facing) <= 1e-12) return null;
  return dot(other.normal, other.origin.map((value, axis) => value - point[axis])) / facing;
}

// On-canvas arrows for the Distance sides: the height along the profile normal of each arrow tip, which value it edits
// (`key`: 'distance' or 'distance2'), the direction a drag increases it (`sign`) and how many units one millimetre of
// drag is worth (`scale`: 2 for a Symmetric whole length). Sides that end on an object or at All have no arrow.
export function extrusionArrows(feature, start = 0) {
  const direction = feature.direction ?? 'one';
  const type = feature.extent?.type ?? 'distance';
  const d = Number.isFinite(feature.distance) ? feature.distance : 0;
  if (direction === 'one') return type === 'distance' ? [{ key: 'distance', side: 1, sign: 1, height: start + d, value: d, scale: 1 }] : [];
  if (direction === 'symmetric') {
    if (type !== 'distance') return [];
    const whole = feature.measurement === 'whole', half = whole ? d / 2 : d;
    return [{ key: 'distance', side: 1, sign: 1, height: start + half, value: d, scale: whole ? 2 : 1 }, { key: 'distance', side: 2, sign: -1, height: start - half, value: d, scale: whole ? 2 : 1 }];
  }
  const arrows = [];
  if (type === 'distance') arrows.push({ key: 'distance', side: 1, sign: 1, height: start + d, value: d, scale: 1 });
  const d2 = Number.isFinite(feature.side2?.distance) ? feature.side2.distance : 0;
  if ((feature.side2?.extent?.type ?? 'distance') === 'distance') arrows.push({ key: 'distance2', side: 2, sign: -1, height: start - d2, value: d2, scale: 1 });
  return arrows;
}

// ---- Panel state -----------------------------------------------------------------------
// What the panel shows, as text where the user types. Objects stay as picked even while another type is chosen, so switching
// back restores them (Fusion keeps its selections the same way).
// A number field shows its expression when the feature has one (feature.expressions, parameters.js).
export function optionTexts(feature, format = String) {
  const f = normalizeExtrudeOptions(feature);
  const expression = (path) => feature.expressions?.[path];
  const strip = (object) => { if (!object) return null; const { plane, ...rest } = object; return structuredClone(object.kind === 'plane' ? rest : object); };
  const extent2 = f.side2?.extent;
  return {
    start: f.start?.type ?? 'profile', offset: f.start?.type === 'offset' ? expression('start.offset') ?? format(f.start.offset) : '0', startObject: f.start?.type === 'object' ? strip(f.start.object) : null,
    direction: f.direction ?? 'one', measurement: f.measurement ?? 'half',
    extent: f.extent?.type ?? 'distance', object: f.extent?.type === 'object' ? strip(f.extent.object) : null, flip: Boolean(f.extent?.flip),
    taper: expression('taper') ?? format(f.taper ?? 0),
    extent2: extent2?.type ?? 'distance', object2: extent2?.type === 'object' ? strip(extent2.object) : null,
    distance2: expression('side2.distance') ?? format(f.side2?.distance ?? Math.abs(Number.isFinite(feature.distance) ? feature.distance : 10)), taper2: expression('side2.taper') ?? format(f.side2?.taper ?? 0),
    thin: Boolean(f.thin), thickness: expression('thin.thickness') ?? format(f.thin?.thickness ?? 1), location: f.thin?.location ?? 'side1',
  };
}
const number = (text) => (String(text ?? '').trim() === '' ? NaN : Number(text));

// The option fields of the panel state. A missing pick or unreadable number is kept as it is (null / NaN), so validation
// refuses it with a message instead of the panel silently substituting a value. `read(path, text, unit)` reads a number field
// (the panel passes the shared expression reader, expression-field.js; the default reads plain numbers).
export function optionsFromTexts(texts, read = (_path, text) => number(text)) {
  const fields = {};
  if (texts.start === 'offset') fields.start = { type: 'offset', offset: read('start.offset', texts.offset, 'mm') };
  if (texts.start === 'object') fields.start = { type: 'object', object: texts.startObject };
  if (texts.direction !== 'one') fields.direction = texts.direction;
  if (texts.direction === 'symmetric' && texts.measurement === 'whole') fields.measurement = 'whole';
  const extent = (type, object, flip) => type === 'object' ? { type: 'object', object } : type === 'all' ? (flip ? { type: 'all', flip: true } : { type: 'all' }) : undefined;
  const one = extent(texts.extent, texts.object, texts.direction === 'one' && texts.flip);
  if (one) fields.extent = one;
  const taper = read('taper', texts.taper, 'deg');
  if (taper !== 0) fields.taper = taper;
  if (texts.direction === 'two') {
    const side2 = { distance: read('side2.distance', texts.distance2, 'mm') };
    const two = extent(texts.extent2, texts.object2, false);
    if (two) side2.extent = two;
    const taper2 = read('side2.taper', texts.taper2, 'deg');
    if (taper2 !== 0) side2.taper = taper2;
    fields.side2 = side2;
  }
  if (texts.thin) fields.thin = { thickness: read('thin.thickness', texts.thickness, 'mm'), location: texts.location };
  return fields;
}

// A feature with its option fields replaced by `fields` (old option fields removed first).
export function withOptions(feature, fields) {
  const next = { ...feature };
  for (const key of OPTION_KEYS) delete next[key];
  return normalizeExtrudeOptions({ ...next, ...fields });
}

// The distance the panel should show when the Direction changes: Two Sides and Symmetric measure positive lengths.
export const distanceForDirection = (direction, distance) => (direction === 'one' || !Number.isFinite(distance) ? distance : Math.abs(distance));

export const objectLabel = (object) => !object ? 'Select' : object.kind === 'body' ? 'Body' : object.kind === 'plane'
  ? (object.ref.origin ? `${object.ref.origin} plane` : object.ref.construction ? 'Construction plane' : 'Face plane')
  : object.planar === false ? 'Curved face' : 'Face';
