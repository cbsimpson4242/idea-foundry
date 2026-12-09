// Assemble (Fusion's Solid tab): joints, as-built joints, joint origins, rigid groups and motion links as timeline features, and
// the exact rigid motion each joint makes. Pure data and maths: no DOM, no kernel. The kernel (joint-kernel.js) resolves the joint
// origins on the exact bodies at the joint's step and calls `jointMotion` with them; the panel uses the same functions.
//
// Stored features (project file version 12):
//   { type: 'joint', motion, components: [c1, c2], bodies, bodies1, origin1, origin2, axis?, slide?, flip?, angle?, offset?,
//     drive?, limits?, moves?, anchor? }
//     Component 1 (bodies1) moves so that joint origin 1 meets joint origin 2 on component 2 (the rest of `bodies`; none when the
//     second origin is on the root component or on construction geometry, which are fixed). Everything already jointed to the moving
//     component (through earlier joints and rigid groups) moves with it.
//   { type: 'joint', asBuilt: true, motion, components, bodies, bodies1, origin?, axis?, slide?, drive?, limits?, moves?, anchor? }
//     The components stay where they are; `origin` (absent for Rigid) is the joint's frame. A drive value of 0 is the as-built pose.
//   { type: 'joint-origin', origin, mode?: 'between', between?: [PlaneRef, PlaneRef], offset?, angle?, flip? }
//   { type: 'rigid-group', components, bodies, members?: [{ component, bodies, relative? }] }   members keep their pose relative
//     to the first member (`relative`, taken when the group is made); as-built joints keep `relative` the same way.
//   { type: 'motion-link', joints: [a, b], dofs: [da, db], values: [va, vb], reverse? }   b's value = a's value · vb / va (· -1)
//
// An origin ("snap") is { kind: 'snap', point?: PointRef, axis?: LineRef | PlaneRef | FaceAxisRef } (move-refs.js references; a
// FaceAxisRef { kind: 'face-axis', body, face, n, at: { point, dir } } is the axis of a cylindrical face) or a stored joint origin
// { kind: 'joint-origin', construction: id }. Its frame: the point (else the axis' point), Z along the axis (a line's direction,
// a plane's normal; world Z without one) and X along the world X axis carried by its body's pose (world Y when Z is along X), so
// the frame turns with its body.
//
// The motion. With F1, F2 the world frames of the two origins, the joint frame is J = F2 · Offset · Rz(angle), and component 1 goes
// to J · Q(q) · Mate, where Mate turns Z round (the two origins face each other, Fusion's default; Flip keeps Z) and Q(q) is the
// motion type's free motion at the drive values q. The transform applied to component 1 is T = J Q(q) Mate F1⁻¹. An as-built joint
// moves by T = J Q(q) J⁻¹ (the identity at q = 0). `moves: 2` moves component 2 by T⁻¹ instead (component 1 grounded); `anchor` is
// the rigid transform the fixed side keeps (set when a component is grounded after the joint moved it) and the moving side gets
// anchor · T.
import { axisAngleMatrix, cross, dot, norm, sub, unit, validateRef } from './move-refs.js';
import { eulerFromMatrix, rotationMatrix, transpose, validateMove } from './move-math.js';

export const MOTIONS = ['rigid', 'revolute', 'slider', 'cylindrical', 'pin-slot', 'planar', 'ball'];
export const MOTION_LABELS = { rigid: 'Rigid', revolute: 'Revolute', slider: 'Slider', cylindrical: 'Cylindrical', 'pin-slot': 'Pin-slot', planar: 'Planar', ball: 'Ball' };
export const AXES = ['z', 'x', 'y'];
const BASIS = { x: [1, 0, 0], y: [0, 1, 0], z: [0, 0, 1] };
// The two in-plane axes of a planar joint, in cyclic order after its normal.
const PLANE_AXES = { z: ['x', 'y'], x: ['y', 'z'], y: ['z', 'x'] };
export const ASSEMBLY_TYPES = ['joint', 'joint-origin', 'rigid-group', 'motion-link'];
export const isJoint = (feature) => feature?.type === 'joint';
export const isJointOrigin = (feature) => feature?.type === 'joint-origin';
export const isRigidGroup = (feature) => feature?.type === 'rigid-group';
export const isMotionLink = (feature) => feature?.type === 'motion-link';
export const isAssemblyFeature = (feature) => ASSEMBLY_TYPES.includes(feature?.type);
export const MAX_DRIVE = 1e6;
export const MAX_OFFSET = 1e6;

// ---- Degrees of freedom ------------------------------------------------------------------------------------------------------
// One entry per free degree of freedom of a motion type: { key, kind: 'angle' | 'distance', label }.
export function dofsOf(motion, { axis = 'z', slide = 'x' } = {}) {
  const A = axis.toUpperCase();
  switch (motion) {
    case 'rigid': return [];
    case 'revolute': return [{ key: 'rotate', kind: 'angle', label: `Rotation (${A})` }];
    case 'slider': return [{ key: 'slide', kind: 'distance', label: `Slide (${A})` }];
    case 'cylindrical': return [{ key: 'rotate', kind: 'angle', label: `Rotation (${A})` }, { key: 'slide', kind: 'distance', label: `Slide (${A})` }];
    case 'pin-slot': return [{ key: 'rotate', kind: 'angle', label: `Rotation (${A})` }, { key: 'slide', kind: 'distance', label: `Slide (${slide.toUpperCase()})` }];
    case 'planar': {
      const [b, c] = PLANE_AXES[axis];
      return [{ key: 'slide', kind: 'distance', label: `Slide (${b.toUpperCase()})` }, { key: 'slide2', kind: 'distance', label: `Slide (${c.toUpperCase()})` }, { key: 'rotate', kind: 'angle', label: `Rotation (${A})` }];
    }
    case 'ball': return [{ key: 'pitch', kind: 'angle', label: 'Pitch (Z)' }, { key: 'yaw', kind: 'angle', label: 'Yaw (X)' }, { key: 'roll', kind: 'angle', label: 'Roll (Z)' }];
    default: throw new Error('Unknown motion type.');
  }
}
export const dofKeys = (feature) => dofsOf(feature.motion, feature).map((dof) => dof.key);
// Which axis choices a motion type has: `axis` (rotation axis, slide direction or plane normal) and `slide` (pin-slot only).
export const motionOptions = (motion) => ({ axis: ['revolute', 'slider', 'cylindrical', 'pin-slot', 'planar'].includes(motion), slide: motion === 'pin-slot' });
export const driveValue = (feature, key) => Number.isFinite(feature.drive?.[key]) ? feature.drive[key] : 0;

// ---- Rigid transforms { R, t }: x' = R x + t ---------------------------------------------------------------------------------
export const IDENTITY = Object.freeze({ R: [[1, 0, 0], [0, 1, 0], [0, 0, 1]], t: [0, 0, 0] });
const mul3 = (a, b) => a.map((row) => [0, 1, 2].map((c) => row[0] * b[0][c] + row[1] * b[1][c] + row[2] * b[2][c]));
const apply3 = (m, v) => m.map((row) => row[0] * v[0] + row[1] * v[1] + row[2] * v[2]);
export const compose = (a, b) => ({ R: mul3(a.R, b.R), t: apply3(a.R, b.t).map((value, i) => value + a.t[i]) });
export const composeAll = (...list) => list.reduce((acc, item) => compose(acc, item), IDENTITY);
export const inverse = (a) => { const Rt = transpose(a.R); return { R: Rt, t: apply3(Rt, a.t).map((value) => -value) }; };
export const applyTransform = (a, p) => apply3(a.R, p).map((value, i) => value + a.t[i]);
export const turnVector = (a, v) => apply3(a.R, v);
export const translation = (v) => ({ R: IDENTITY.R.map((row) => [...row]), t: [...v] });
export const rotation = (axis, degrees) => ({ R: axisAngleMatrix(axis, degrees), t: [0, 0, 0] });
// The frame { origin, x, y, z } as the transform from its local coordinates to the world.
export const frameTransform = (frame) => ({ R: [0, 1, 2].map((row) => [frame.x[row], frame.y[row], frame.z[row]]), t: [...frame.origin] });
export const transformFrame = (a, frame) => ({ origin: applyTransform(a, frame.origin), x: turnVector(a, frame.x), y: turnVector(a, frame.y), z: turnVector(a, frame.z) });
export const frameOfTransform = (a) => ({ origin: [...a.t], x: a.R.map((row) => row[0]), y: a.R.map((row) => row[1]), z: a.R.map((row) => row[2]) });
// A stored move { t, r, pivot } (move-math.js) for a transform, pivoting about `pivot` so the numbers stay small near the parts.
export function moveOf(a, pivot = [0, 0, 0]) {
  const landing = applyTransform(a, pivot);
  const clean = (value) => (Math.abs(value) < 1e-12 ? 0 : Math.round(value * 1e9) / 1e9 + 0);
  return { t: landing.map((value, i) => clean(value - pivot[i])), r: eulerFromMatrix(a.R), pivot: pivot.map(clean) };
}
export const transformOfMove = (move) => {
  const R = rotationMatrix(move.r);
  return { R, t: move.pivot.map((value, i) => value + move.t[i] - apply3(R, move.pivot)[i]) };
};
export const isIdentityTransform = (a, tolerance = 1e-9) => a.t.every((value) => Math.abs(value) <= tolerance) && a.R.every((row, i) => row.every((value, j) => Math.abs(value - (i === j ? 1 : 0)) <= tolerance));

// A right-handed orthonormal frame from an origin, a Z direction and (optionally) a direction X should lean towards.
export function frameFrom(origin, z, towards = null) {
  const zz = unit(z, 'joint axis');
  let xx = towards ? sub(towards, zz.map((value) => value * dot(towards, zz))) : null;
  if (!xx || norm(xx) < 1e-9) {
    const abs = zz.map(Math.abs);
    const far = [0, 1, 2].map((k) => (k === abs.indexOf(Math.min(...abs)) ? 1 : 0));
    xx = sub(far, zz.map((value) => value * dot(far, zz)));
  }
  xx = unit(xx);
  return { origin: [...origin], x: xx, y: cross(zz, xx), z: zz };
}

// ---- The motion -----------------------------------------------------------------------------------------------------------------
// Q(q): the motion type's free motion in the joint frame at drive values `drive`.
export function freeMotion(feature, drive = feature.drive ?? {}) {
  const axis = feature.axis ?? 'z';
  const value = (key) => (Number.isFinite(drive[key]) ? drive[key] : 0);
  const e = (letter) => BASIS[letter];
  switch (feature.motion) {
    case 'rigid': return IDENTITY;
    case 'revolute': return rotation(e(axis), value('rotate'));
    case 'slider': return translation(e(axis).map((c) => c * value('slide')));
    case 'cylindrical': return compose(translation(e(axis).map((c) => c * value('slide'))), rotation(e(axis), value('rotate')));
    case 'pin-slot': return compose(translation(e(feature.slide ?? 'x').map((c) => c * value('slide'))), rotation(e(axis), value('rotate')));
    case 'planar': {
      const [b, c] = PLANE_AXES[axis];
      const shift = e(b).map((k, i) => k * value('slide') + e(c)[i] * value('slide2'));
      return compose(translation(shift), rotation(e(axis), value('rotate')));
    }
    case 'ball': return composeAll(rotation(BASIS.z, value('pitch')), rotation(BASIS.x, value('yaw')), rotation(BASIS.z, value('roll')));
    default: throw new Error('Unknown motion type.');
  }
}
const MATE = Object.freeze({ R: [[1, 0, 0], [0, -1, 0], [0, 0, -1]], t: [0, 0, 0] });
export const mateOf = (feature) => (feature.flip ? IDENTITY : MATE);
// J: the joint frame (as a transform) from the second origin's frame, with the offsets and the angle.
export function jointFrame(feature, frame2) {
  const offset = feature.offset ?? [0, 0, 0];
  return composeAll(frameTransform(frame2), translation(offset), rotation(BASIS.z, feature.angle ?? 0));
}
// The transform that puts component 1 in place: `frame1`, `frame2` are the origins' world frames (as-built: `frame2` is the joint
// origin and `frame1` is ignored).
export function jointMotion(feature, frame1, frame2, drive = feature.drive ?? {}) {
  if (feature.asBuilt) {
    if (feature.motion === 'rigid' || !frame2) return IDENTITY;
    const J = frameTransform(frame2);
    return composeAll(J, freeMotion(feature, drive), inverse(J));
  }
  const J = jointFrame(feature, frame2);
  return composeAll(J, freeMotion(feature, drive), mateOf(feature), inverse(frameTransform(frame1)));
}
// The world frame of the joint (for its glyph and for dragging): J, or the as-built origin.
export const jointWorldFrame = (feature, frame2) => (feature.asBuilt ? frame2 : frameOfTransform(jointFrame(feature, frame2)));

// ---- Reading a pose back into drive values ----------------------------------------------------------------------------------------
const angleAbout = (R, a) => {
  const u = [a[1], a[2], a[0]];
  const v = sub(u, a.map((value) => value * dot(u, a)));
  const w = apply3(R, unit(v));
  return Math.atan2(dot(a, cross(unit(v), w)), dot(unit(v), w)) * 180 / Math.PI;
};
const DEG = 180 / Math.PI;
// The drive values that make Q(q) nearest to `pose` (a transform in the joint frame), and how far off the nearest is.
// Used to accept a joint that closes a loop when its components already meet it, and to read an as-built pose.
export function decomposeMotion(feature, pose) {
  const axis = feature.axis ?? 'z';
  const a = BASIS[axis];
  let drive = {};
  switch (feature.motion) {
    case 'rigid': break;
    case 'revolute': drive = { rotate: angleAbout(pose.R, a) }; break;
    case 'slider': drive = { slide: dot(pose.t, a) }; break;
    case 'cylindrical': drive = { rotate: angleAbout(pose.R, a), slide: dot(pose.t, a) }; break;
    case 'pin-slot': drive = { rotate: angleAbout(pose.R, a), slide: dot(pose.t, BASIS[feature.slide ?? 'x']) }; break;
    case 'planar': { const [b, c] = PLANE_AXES[axis]; drive = { slide: dot(pose.t, BASIS[b]), slide2: dot(pose.t, BASIS[c]), rotate: angleAbout(pose.R, a) }; break; }
    case 'ball': {
      // Z-X-Z angles of R.
      const R = pose.R;
      const yaw = Math.acos(Math.max(-1, Math.min(1, R[2][2])));
      let pitch, roll;
      if (Math.abs(Math.sin(yaw)) > 1e-9) { pitch = Math.atan2(R[0][2], -R[1][2]); roll = Math.atan2(R[2][0], R[2][1]); }
      else { pitch = Math.atan2(R[1][0], R[0][0]); roll = 0; }
      drive = { pitch: pitch * DEG, yaw: yaw * DEG, roll: roll * DEG };
      break;
    }
    default: throw new Error('Unknown motion type.');
  }
  const fit = freeMotion(feature, drive);
  const rotationError = Math.hypot(...fit.R.flat().map((value, i) => value - pose.R.flat()[i]));
  const distanceError = norm(sub(fit.t, pose.t));
  return { drive, rotationError, distanceError };
}
export const MATCH_TOLERANCE = { distance: 1e-5, rotation: 1e-6 };
export const poseMatches = ({ rotationError, distanceError }, scale = 1) => rotationError <= MATCH_TOLERANCE.rotation * 10 && distanceError <= MATCH_TOLERANCE.distance * Math.max(1, scale);

// ---- Limits ----------------------------------------------------------------------------------------------------------------------
// limits: { [dof]: { min?, max?, rest? } }. Drive values and drags stay inside [min, max].
export function clampToLimits(feature, key, value) {
  const limit = feature.limits?.[key];
  if (!limit) return value;
  let next = value;
  if (Number.isFinite(limit.min)) next = Math.max(limit.min, next);
  if (Number.isFinite(limit.max)) next = Math.min(limit.max, next);
  return next;
}
export function limitProblem(feature, key, value) {
  const limit = feature.limits?.[key];
  if (!limit) return '';
  if (Number.isFinite(limit.min) && value < limit.min - 1e-9) return `The value is below the joint's minimum (${limit.min}).`;
  if (Number.isFinite(limit.max) && value > limit.max + 1e-9) return `The value is above the joint's maximum (${limit.max}).`;
  return '';
}
export const restDrive = (feature) => Object.fromEntries(dofKeys(feature).map((key) => [key, Number.isFinite(feature.limits?.[key]?.rest) ? feature.limits[key].rest : driveValue(feature, key)]));

// ---- Validation -----------------------------------------------------------------------------------------------------------------
const fail = (message) => { throw new Error(message); };
const isId = (value) => typeof value === 'string' && value.length > 0 && value.length <= 200;
const isVector = (value) => Array.isArray(value) && value.length === 3 && value.every(Number.isFinite);
const idList = (list, what, { empty = false } = {}) => {
  if (!Array.isArray(list) || (!empty && !list.length) || list.length > 10000 || list.some((id) => !isId(id)) || new Set(list).size !== list.length) fail(`Select the ${what}.`);
};
function validateFaceAxis(ref, what) {
  if (!isId(ref.body) || !Number.isInteger(ref.face) || ref.face < 0 || !Number.isInteger(ref.n) || ref.n <= ref.face) fail(`The ${what} reference is invalid.`);
  if (!(ref.at && isVector(ref.at.point) && isVector(ref.at.dir) && norm(ref.at.dir) > 1e-9)) fail(`The ${what} has no direction.`);
}
export function validateOrigin(origin, what = 'joint origin') {
  if (!origin || typeof origin !== 'object') fail(`Select the ${what}.`);
  if (origin.kind === 'joint-origin') { if (!isId(origin.construction)) fail(`The ${what} is invalid.`); return; }
  if (origin.kind !== 'snap') fail(`The ${what} is invalid.`);
  if (!origin.point && !origin.axis) fail(`Select the ${what}.`);
  if (origin.point) validateRef(origin.point, 'point', what);
  if (origin.axis) {
    if (origin.axis.kind === 'face-axis') validateFaceAxis(origin.axis, what);
    else { validateRef(origin.axis, null, what); if (validRefGeometry(origin.axis) === 'point') fail(`The ${what} axis must be a line or a plane.`); }
  }
}
const validRefGeometry = (ref) => (['origin', 'vertex', 'midpoint', 'center', 'face-center', 'sketch-point', 'construction-point'].includes(ref.kind) ? 'point' : 'other');
function validateLimits(feature) {
  if (feature.limits === undefined) return;
  if (!feature.limits || typeof feature.limits !== 'object' || Array.isArray(feature.limits)) fail('Joint limits are invalid.');
  const keys = dofKeys(feature);
  for (const [key, limit] of Object.entries(feature.limits)) {
    if (!keys.includes(key)) fail(`This motion type has no "${key}" to limit.`);
    if (!limit || typeof limit !== 'object') fail('Joint limits are invalid.');
    for (const part of Object.keys(limit)) if (!['min', 'max', 'rest'].includes(part)) fail('Joint limits are invalid.');
    for (const part of ['min', 'max', 'rest']) if (limit[part] !== undefined && (!Number.isFinite(limit[part]) || Math.abs(limit[part]) > MAX_DRIVE)) fail('Enter finite limit values.');
    if (Number.isFinite(limit.min) && Number.isFinite(limit.max) && !(limit.min < limit.max)) fail('The minimum must be less than the maximum.');
    if (Number.isFinite(limit.rest) && limitProblem(feature, key, limit.rest)) fail('The rest value must lie between the minimum and the maximum.');
    const value = driveValue(feature, key);
    const problem = limitProblem(feature, key, value);
    if (problem) fail(`The current ${key === 'rotate' || key === 'pitch' || key === 'yaw' || key === 'roll' ? 'angle' : 'distance'} is outside the limits: ${problem}`);
  }
}
export function validateJoint(feature) {
  if (!MOTIONS.includes(feature.motion)) fail('Choose a motion type.');
  if (feature.asBuilt !== undefined && feature.asBuilt !== true) fail('As-built must be on or absent.');
  if (!Array.isArray(feature.components) || feature.components.length !== 2 || !feature.components.every(isId) || feature.components[0] === feature.components[1]) fail('A joint needs two different components.');
  idList(feature.bodies, 'components to joint');
  idList(feature.bodies1, 'first component');
  if (feature.bodies1.some((id) => !feature.bodies.includes(id))) fail('The joint body lists are invalid.');
  if (feature.asBuilt) {
    if (feature.bodies1.length === feature.bodies.length) fail('Select the second component.');
    for (const key of ['origin1', 'origin2', 'offset', 'angle', 'flip']) if (feature[key] !== undefined) fail(`An as-built joint has no "${key}".`);
    if (feature.relative !== undefined) validateMove(feature.relative);
    if (feature.motion === 'rigid') { if (feature.origin !== undefined) fail('A rigid as-built joint needs no joint origin.'); }
    else validateOrigin(feature.origin, 'joint position');
  } else {
    if (feature.origin !== undefined) fail('A joint has two origins.');
    if (feature.relative !== undefined) fail('Only an as-built joint keeps a relative pose.');
    validateOrigin(feature.origin1, 'first joint origin');
    validateOrigin(feature.origin2, 'second joint origin');
    if (feature.flip !== undefined && typeof feature.flip !== 'boolean') fail('Flip must be on or off.');
    if (feature.angle !== undefined && (!Number.isFinite(feature.angle) || Math.abs(feature.angle) > 360)) fail('The angle must be a number of at most 360°.');
    if (feature.offset !== undefined && (!isVector(feature.offset) || feature.offset.some((value) => Math.abs(value) > MAX_OFFSET))) fail('Enter finite X, Y and Z offsets.');
  }
  const options = motionOptions(feature.motion);
  if (feature.axis !== undefined && (!options.axis || !AXES.includes(feature.axis))) fail('Choose a valid joint axis.');
  if (feature.slide !== undefined && (!options.slide || !AXES.includes(feature.slide))) fail('Choose a valid slide direction.');
  if (feature.motion === 'pin-slot' && (feature.slide ?? 'x') === (feature.axis ?? 'z')) fail('The slide direction of a pin-slot must differ from its rotation axis.');
  if (feature.drive !== undefined) {
    if (!feature.drive || typeof feature.drive !== 'object' || Array.isArray(feature.drive)) fail('Joint drive values are invalid.');
    const keys = dofKeys(feature);
    for (const [key, value] of Object.entries(feature.drive)) {
      if (!keys.includes(key)) fail(`A ${MOTION_LABELS[feature.motion]} joint has no "${key}" value.`);
      if (!Number.isFinite(value) || Math.abs(value) > MAX_DRIVE) fail('Enter finite drive values.');
    }
  }
  validateLimits(feature);
  if (feature.moves !== undefined && feature.moves !== 2) fail('The moving side must be 2 or absent.');
  if (feature.moves === 2 && feature.bodies1.length === feature.bodies.length) fail('A joint to the origin or the root moves its first component.');
  if (feature.anchor !== undefined) validateMove(feature.anchor);
}
export function validateJointOrigin(feature) {
  validateOrigin(feature.origin, 'joint origin snap');
  if (feature.origin.kind !== 'snap') fail('A joint origin snaps to geometry.');
  if (feature.mode !== undefined && feature.mode !== 'between') fail('Choose Simple or Between Two Faces.');
  if (feature.mode === 'between') {
    if (!Array.isArray(feature.between) || feature.between.length !== 2) fail('Select the two faces.');
    feature.between.forEach((ref, i) => validateRef(ref, 'plane', `face ${i + 1}`));
  } else if (feature.between !== undefined) fail('Only Between Two Faces has two faces.');
  if (feature.flip !== undefined && typeof feature.flip !== 'boolean') fail('Flip must be on or off.');
  if (feature.angle !== undefined && (!Number.isFinite(feature.angle) || Math.abs(feature.angle) > 360)) fail('The angle must be a number of at most 360°.');
  if (feature.offset !== undefined && (!isVector(feature.offset) || feature.offset.some((value) => Math.abs(value) > MAX_OFFSET))) fail('Enter finite X, Y and Z offsets.');
}
export function validateRigidGroup(feature) {
  idList(feature.components, 'components to lock together');
  if (feature.components.length < 2) fail('A rigid group needs at least two components.');
  idList(feature.bodies, 'components to lock together');
  if (feature.members === undefined) return;
  if (!Array.isArray(feature.members) || feature.members.length !== feature.components.length) fail('The rigid group members are invalid.');
  feature.members.forEach((member, i) => {
    if (!member || member.component !== feature.components[i]) fail('The rigid group members are invalid.');
    idList(member.bodies, 'bodies of each component', { empty: true });
    if (member.bodies.some((id) => !feature.bodies.includes(id))) fail('The rigid group members are invalid.');
    if (member.relative !== undefined) { if (!i) fail('The first member of a rigid group is its reference.'); validateMove(member.relative); }
  });
}
export function validateMotionLink(feature) {
  if (!Array.isArray(feature.joints) || feature.joints.length !== 2 || !feature.joints.every(isId) || feature.joints[0] === feature.joints[1]) fail('Select two different joints.');
  if (!Array.isArray(feature.dofs) || feature.dofs.length !== 2 || !feature.dofs.every((key) => ['rotate', 'slide', 'slide2', 'pitch', 'yaw', 'roll'].includes(key))) fail('Choose the linked motions.');
  if (!Array.isArray(feature.values) || feature.values.length !== 2 || !feature.values.every(Number.isFinite) || feature.values.some((value) => Math.abs(value) > MAX_DRIVE)) fail('Enter both link values.');
  if (feature.values[0] === 0) fail('The first link value cannot be zero.');
  if (feature.reverse !== undefined && typeof feature.reverse !== 'boolean') fail('Reverse must be on or off.');
}
export function validateAssemblyFeature(feature) {
  if (isJoint(feature)) return validateJoint(feature);
  if (isJointOrigin(feature)) return validateJointOrigin(feature);
  if (isRigidGroup(feature)) return validateRigidGroup(feature);
  if (isMotionLink(feature)) return validateMotionLink(feature);
  fail('Unknown assembly feature.');
}
// Motion link: the value the second joint takes from the first.
export const linkedValue = (link, value) => value * link.values[1] / link.values[0] * (link.reverse ? -1 : 1);
// resolveFeatures (document.js): a motion link sets the second joint's linked drive value from the first's, in the resolved list.
export function applyMotionLink(link, resolved) {
  const a = resolved.find((item) => item.id === link.joints[0] && isJoint(item));
  const at = resolved.findIndex((item) => item.id === link.joints[1] && isJoint(item));
  if (!a || at < 0) throw new Error('A joint of this motion link no longer exists.');
  const b = resolved[at];
  if (!dofKeys(a).includes(link.dofs[0]) || !dofKeys(b).includes(link.dofs[1])) throw new Error('A linked joint no longer has the linked motion: edit the motion link.');
  if (b.linkedBy) throw new Error('The second joint is already driven by another motion link.');
  const value = linkedValue(link, driveValue(a, link.dofs[0]));
  const problem = limitProblem(b, link.dofs[1], value);
  if (problem) throw new Error(`The linked joint would leave its limits: ${problem}`);
  resolved[at] = { ...b, drive: { ...(b.drive ?? {}), [link.dofs[1]]: Math.round(value * 1e9) / 1e9 }, linkedBy: link.id };
  return link;
}

// ---- Equality, description, names -----------------------------------------------------------------------------------------------
const stable = (value) => (Array.isArray(value) ? value.map(stable) : value && typeof value === 'object'
  ? Object.fromEntries(Object.keys(value).filter((key) => value[key] !== undefined && key !== 'name' && key !== 'timelineSuppressed').sort().map((key) => [key, stable(value[key])])) : value);
export const assemblyFeatureEqual = (a, b) => a.type === b.type && a.id === b.id && JSON.stringify(stable(a)) === JSON.stringify(stable(b));
const fmt = (value) => String(Math.round(value * 1000) / 1000);
export function describeAssemblyFeature(feature) {
  if (isJoint(feature)) {
    const values = dofsOf(feature.motion, feature).map((dof) => `${fmt(driveValue(feature, dof.key))}${dof.kind === 'angle' ? '°' : ' mm'}`);
    return [`${feature.asBuilt ? 'As-built Joint' : 'Joint'} · ${MOTION_LABELS[feature.motion]}`, ...(values.length ? [values.join(', ')] : []), ...(feature.limits && Object.keys(feature.limits).length ? ['limits'] : [])].join(' · ');
  }
  if (isJointOrigin(feature)) return `Joint Origin · ${feature.mode === 'between' ? 'Between Two Faces' : 'Simple'}`;
  if (isRigidGroup(feature)) return `Rigid Group · ${feature.components.length} components`;
  return `Motion Link · ${fmt(feature.values[0])} : ${fmt(feature.values[1])}${feature.reverse ? ' · reversed' : ''}`;
}
export function assemblyFeatureName(features, index) {
  const feature = features[index];
  const count = (test) => features.slice(0, index + 1).filter(test).length;
  if (isJoint(feature)) return feature.asBuilt ? `As-built Joint ${count((item) => isJoint(item) && item.asBuilt)}` : `Joint ${count((item) => isJoint(item) && !item.asBuilt)}`;
  if (isJointOrigin(feature)) return `Joint Origin ${count(isJointOrigin)}`;
  if (isRigidGroup(feature)) return `Rigid Group ${count(isRigidGroup)}`;
  return `Motion Link ${count(isMotionLink)}`;
}
// Does this document use anything only a version-12 file can describe?
export const usesAssemblyVersion12 = (features, metadata = {}) => features.some(isAssemblyFeature) || (metadata?.assembly?.components ?? []).some((component) => component?.grounded === true);
// The rotation of a transform as a plain 3x3 (for tests and the glyphs).
export const rotationOf = (a) => a.R;
export { rotationMatrix };
