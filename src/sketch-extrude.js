// A profile extrude is a feature that turns closed profiles of one earlier sketch into solids:
//   { id, type: 'profile-extrude', sketch, profiles, operation, distance }
// `sketch` is the id of an earlier sketch feature; `profiles` are profile keys of that sketch (see
// sketch-profiles.js); `operation` is new / join / cut exactly as for primitives; `distance` is signed
// along the sketch plane's normal and may be negative whatever the operation. Unlike a face Extrude
// the profile is not tied to a body, so it is only the sketch and the bodies existing at this point in
// history that decide the result. `operation` may also be 'intersect' (keep only the overlap with the bodies it reaches), and
// the feature carries Fusion's Extrude options (start, direction, extent, taper, side 2; see extrude-options.js), all optional.
// `targets` (Join, Cut, Intersect): the participating bodies, Fusion's Objects (extrude-targets.js); a new Extrude lists the shown
// bodies its profiles reach, and without the field (older documents) every body they reach takes part.
// Pure data and validation, no DOM or kernel.
import { extrudeOptionsEqual, validateExtrudeOptions } from './extrude-options.js';
import { targetsEqual, validateTargets } from './extrude-targets.js';
// 'new-component': a new body in a new component of its own (the component is created when the step is first committed).
export const PROFILE_OPERATIONS = ['new', 'join', 'cut', 'intersect', 'new-component'];
export const isProfileExtrude = (feature) => feature?.type === 'profile-extrude';

// Thin Extrude can also take an open chain of sketch lines and arcs: `curves` (entity ids, in any order) with `profiles` empty or
// not, and `thin` set (an open chain has no area to extrude solid).
export function validateProfileExtrude(feature) {
  if (!feature || typeof feature.sketch !== 'string' || !feature.sketch) throw new Error('Extrude needs a sketch.');
  const { profiles, curves } = feature;
  const distinct = (list) => Array.isArray(list) && !list.some((key) => typeof key !== 'string' || !key) && new Set(list).size === list.length;
  if (curves !== undefined) {
    if (!distinct(curves) || !curves.length) throw new Error('Extrude needs distinct sketch curves.');
    if (curves.length > 256) throw new Error('Select at most 256 sketch curves.');
    if (feature.thin === undefined) throw new Error('Open sketch curves can only be extruded thin: tick Thin Extrude.');
  }
  if (!distinct(profiles) || (!profiles.length && !curves?.length)) {
    throw new Error('Extrude needs at least one distinct sketch profile.');
  }
  if (!PROFILE_OPERATIONS.includes(feature.operation)) throw new Error('Unknown operation.');
  if (!Number.isFinite(feature.distance) || feature.distance === 0) throw new Error('Extrude requires a non-zero distance.');
  validateExtrudeOptions(feature);
  validateTargets(feature);
}

export const profileExtrudeEqual = (a, b) => Boolean(a && b) && a.id === b.id && a.sketch === b.sketch && a.operation === b.operation &&
  a.distance === b.distance && JSON.stringify(a.profiles) === JSON.stringify(b.profiles) && JSON.stringify(a.curves ?? []) === JSON.stringify(b.curves ?? []) && extrudeOptionsEqual(a, b) && targetsEqual(a, b);
