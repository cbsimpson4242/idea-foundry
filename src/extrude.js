import { validateFaceReference, faceReferenceEqual } from './face-reference.js';
import { isValidPlane } from './frames.js';
import { extrudeOptionsEqual, isPlainExtrude, validateExtrudeOptions } from './extrude-options.js';
import { targetsEqual, validateTargets } from './extrude-targets.js';

// An extrude is a feature that pushes one flat face of one body out (or into) its body as a
// prism:  { id, type: 'extrude', body, plane, pivot, distance, operation }
// `plane` is the face as it is when the feature starts (the kernel finds that face on the body),
// `pivot` is a point on it (where the gizmo sits), `distance` is signed along the face's outward
// normal (positive = out, negative = into the body) and `operation` says what the prism does:
//   join  fuse it into the bodies it touches (outward, so distance > 0)
//   cut   remove it from the bodies it reaches (inward, so distance < 0)
//   new   keep it as a separate body (either direction)
//   intersect  keep only the part of the bodies it overlaps
// It also carries Fusion's Extrude options (start, direction, extent, taper, side 2; see extrude-options.js). The sign rule
// for Join and Cut only applies to the plain one-sided Distance extrude it always had.
// Pure data and maths, no DOM or kernel.
// Several faces: `extraFaces` lists the other selected flat faces, `[{ body, plane, pivot, faceRef? }]` (each like the
// top-level face; bodies may repeat or differ). Every face is pushed along its own outward normal by the same distance and
// options, and the prisms act as one step: New Body keeps each, Join fuses each with the bodies it touches, Cut and
// Intersect act once with their union. The gizmo sits on the first face. A feature without `extraFaces` is the one-face
// extrude it always was.
// `targets` (Join, Cut, Intersect): the participating bodies, Fusion's Objects (extrude-targets.js). A new face Extrude lists the
// face's own bodies; without the field (older documents) every body the prisms reach takes part, as it always did.
// 'new-component': a new body in a new component of its own (the component is created when the step is first committed).
// Sketch profiles and faces together (Fusion's mixed Extrude): `sketch` and `profiles` (closed profile keys of that one sketch, as a
// sketch-profile Extrude stores them, sketch-extrude.js) beside the faces. Every item extrudes along its own normal: a face along
// its outward normal, a profile along its sketch plane's normal, by the same distance and options; the tools then act as one step,
// exactly as several faces do (applyProfileTools in kernel.js). A step without `sketch` is the face Extrude it always was, and one
// without faces is stored as a sketch-profile Extrude (`profile-extrude`), so neither pure form changes. In a mixed step the
// operation never follows the sign of the distance (a sketch plane has no inside or outside): the plain face rule below (Join
// pushes out, Cut pushes in) applies to pure face steps only. Open sketch curves (a Thin Extrude of a chain) are not mixed.
export const EXTRUDE_OPERATIONS = ['new', 'join', 'cut', 'intersect', 'new-component'];
export const isExtrude = (feature) => feature?.type === 'extrude';

const isVector = (value) => Array.isArray(value) && value.length === 3 && value.every(Number.isFinite);

const MAX_EXTRA_FACES = 999;
function validateExtrudeFace(face) {
  validateFaceReference(face?.faceRef);
  if (!face || typeof face.body !== 'string' || !face.body) throw new Error('Extrude requires a body.');
  if (typeof face.plane === 'string' || !isValidPlane(face.plane)) throw new Error('Extrude requires a flat face.');
  if (!isVector(face.pivot)) throw new Error('Extrude requires a pivot on the face.');
}
// The primary face and every extra face, as `{ body, plane, pivot, faceRef? }`.
export const extrudeFaceList = (feature) => [
  { body: feature.body, plane: feature.plane, pivot: feature.pivot, ...(feature.faceRef ? { faceRef: feature.faceRef } : {}) },
  ...(feature.extraFaces ?? []),
];
// Every body an extrude starts from, without repeats.
export const extrudeBodies = (feature) => [...new Set(extrudeFaceList(feature).map((face) => face.body))];
// Two entries name the same face: the same exact face index on the same body, or (without one) the same plane of the same body.
export const sameExtrudeFace = (a, b) => a.body === b.body && (a.faceRef && b.faceRef
  ? a.faceRef.index === b.faceRef.index
  : !a.faceRef && !b.faceRef && JSON.stringify(a.plane) === JSON.stringify(b.plane));

// A face Extrude that also extrudes sketch profiles.
export const isMixedExtrude = (feature) => isExtrude(feature) && feature.sketch !== undefined;
const MAX_PROFILES = 1000;
function validateMixedProfiles(feature) {
  if (feature.sketch === undefined && feature.profiles === undefined) return;
  if (typeof feature.sketch !== 'string' || !feature.sketch) throw new Error('Extrude needs a sketch for its profiles.');
  const { profiles } = feature;
  if (!Array.isArray(profiles) || !profiles.length || profiles.some((key) => typeof key !== 'string' || !key) || new Set(profiles).size !== profiles.length) throw new Error('Extrude needs at least one distinct sketch profile.');
  if (profiles.length > MAX_PROFILES) throw new Error(`Extrude takes at most ${MAX_PROFILES} sketch profiles.`);
  if (feature.curves !== undefined) throw new Error('Open sketch curves are extruded on their own: they cannot be mixed with faces.');
}

export function validateExtrude(feature) {
  validateExtrudeFace(feature);
  validateMixedProfiles(feature);
  if (feature.extraFaces !== undefined) {
    if (!Array.isArray(feature.extraFaces) || !feature.extraFaces.length) throw new Error('Extrude extra faces must be a non-empty list.');
    if (feature.extraFaces.length > MAX_EXTRA_FACES) throw new Error('Extrude takes at most 1000 faces.');
    feature.extraFaces.forEach(validateExtrudeFace);
    const faces = extrudeFaceList(feature);
    if (faces.some((face, index) => faces.slice(0, index).some((other) => sameExtrudeFace(face, other)))) throw new Error('Extrude lists the same face twice.');
  }
  if (!EXTRUDE_OPERATIONS.includes(feature.operation)) throw new Error('Unknown operation.');
  if (!Number.isFinite(feature.distance) || feature.distance === 0) throw new Error('Extrude requires a non-zero distance.');
  validateExtrudeOptions(feature);
  validateTargets(feature);
  if (!isPlainExtrude(feature) || isMixedExtrude(feature)) return;
  if (feature.operation === 'join' && feature.distance < 0) throw new Error('Join extrudes outward: use a positive distance, or choose Cut.');
  if (feature.operation === 'cut' && feature.distance > 0) throw new Error('Cut extrudes into the body: use a negative distance, or choose Join.');
}

// The distance an operation can use: Join always points out, Cut always points in.
export function distanceFor(operation, distance) {
  if (!Number.isFinite(distance) || distance === 0) return distance;
  if (operation === 'join') return Math.abs(distance);
  if (operation === 'cut') return -Math.abs(distance);
  return distance;
}

export const extrudeEqual = (a, b) => Boolean(a && b) && a.body === b.body && a.operation === b.operation && a.distance === b.distance &&
  JSON.stringify(a.plane) === JSON.stringify(b.plane) && faceReferenceEqual(a.faceRef,b.faceRef) && a.pivot.every((value, index) => value === b.pivot[index]) && extrudeOptionsEqual(a, b) &&
  JSON.stringify(a.extraFaces ?? null) === JSON.stringify(b.extraFaces ?? null) && targetsEqual(a, b) &&
  (a.sketch ?? null) === (b.sketch ?? null) && JSON.stringify(a.profiles ?? null) === JSON.stringify(b.profiles ?? null);

// ---- The two kinds of a mixed Extrude ----------------------------------------------------------------------------------------
// The fields every Extrude step has whatever it extrudes: the operation, distance, options, Objects, expressions and its name.
const PICK_FIELDS = ['body', 'plane', 'pivot', 'faceRef', 'extraFaces', 'sketch', 'profiles', 'curves', 'type'];
const commonFields = (feature) => Object.fromEntries(Object.entries(feature).filter(([key]) => !PICK_FIELDS.includes(key)));
// The faces of an Extrude step (`extrude`, mixed or not) with the sketch profiles `profiles` of `sketch` added: a face Extrude
// without profiles when `profiles` is empty (stored exactly as one is today), a mixed one otherwise.
export function withExtrudeProfiles(feature, sketch, profiles) {
  const { sketch: _sketch, profiles: _profiles, ...rest } = feature;
  return profiles?.length ? { ...rest, sketch, profiles: [...profiles] } : rest;
}
// The sketch-profile Extrude (`profile-extrude`) a mixed step becomes when its last face is taken away: its profiles with the
// same operation, distance, options, Objects and expressions, stored exactly as a sketch-profile Extrude is.
export const profilePartOf = (feature) => ({ ...commonFields(feature), type: 'profile-extrude', sketch: feature.sketch, profiles: [...feature.profiles] });
// The face Extrude of a mixed step's faces alone (as it would be stored without the profiles).
export const facePartOf = (feature) => withExtrudeProfiles(feature, null, []);
// The mixed step a sketch-profile Extrude becomes when the flat faces `faces` ([{ body, plane, pivot, faceRef? }, ...]) are added.
export function mixedFromProfiles(feature, faces) {
  const [first, ...rest] = faces;
  return {
    ...commonFields(feature), type: 'extrude', body: first.body, plane: first.plane, pivot: [...first.pivot], ...(first.faceRef ? { faceRef: structuredClone(first.faceRef) } : {}),
    ...(rest.length ? { extraFaces: structuredClone(rest) } : {}), sketch: feature.sketch, profiles: [...feature.profiles],
  };
}
