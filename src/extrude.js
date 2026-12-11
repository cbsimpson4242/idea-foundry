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

export function validateExtrude(feature) {
  validateExtrudeFace(feature);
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
  if (!isPlainExtrude(feature)) return;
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
  JSON.stringify(a.extraFaces ?? null) === JSON.stringify(b.extraFaces ?? null) && targetsEqual(a, b);
