// Exact joint origins and joint steps on the OCCT bodies (runs in the CAD worker). A joint origin is resolved on the bodies at the
// step that uses it, so it follows its face, edge or point through upstream edits and earlier joints; a reference that has gone is
// an error on the step (a repairable timeline error), never a nearby guess. The motion maths is joint-math.js; which bodies move is
// joint-graph.js. kernel.js applies the returned transforms with the same rigid-body carrier a Move uses.
import { faceAxisLine, resolveRefGeometry } from './move-kernel.js';
import { cross, dot, norm, sub, unit } from './move-refs.js';
import {
  IDENTITY, compose, decomposeMotion, driveValue, dofKeys, frameFrom, frameTransform, inverse, isIdentityTransform, isJoint, isJointOrigin,
  jointFrame, jointMotion, jointWorldFrame, mateOf, moveOf, poseMatches, rotation, transformFrame, transformOfMove, translation, composeAll, freeMotion,
} from './joint-math.js';
import { groupBefore, jointSide2 } from './joint-graph.js';

const free = (items) => items.forEach((item) => { try { item?.delete(); } catch { /* already freed */ } });
const TOPOLOGY = { vertex: 'edge', midpoint: 'edge', center: 'edge', edge: 'edge', 'face-center': 'face', face: 'face', 'face-axis': 'face' };

function listOf(body, key) {
  if (!body?.shape) return null;
  return key === 'edge' ? body.shape.edges : body.shape.faces;
}
// A relaxed reference: its index is trusted even when the body's topology count changed (used only to place glyphs on the
// finished model, where later steps such as a fillet may have added edges; the step itself was checked strictly).
function relaxed(ref, bodies) {
  const key = TOPOLOGY[ref?.kind];
  if (!key) return ref;
  const list = listOf(bodies.find((body) => body.id === ref.body), key);
  if (!list) return ref;
  try { return { ...ref, n: list.length }; } finally { free(list); }
}
// A joint's cylinder axis: the shared face-axis resolver (move-kernel.js), on cylindrical and conical faces as the joint snaps offer.
const faceAxis = (ref, bodies, strict) => faceAxisLine(ref, bodies, { strict, kinds: ['cylinder', 'cone'],
  gone: `The cylindrical face on ${ref.body} that this joint references no longer exists. Edit the step and select it again.` });
function geometryOf(ref, bodies, history, strict) {
  if (ref.kind === 'face-axis') return faceAxis(ref, bodies, strict);
  return resolveRefGeometry(strict ? ref : relaxed(ref, bodies), bodies, history);
}
// X follows the body so the frame turns with it about its own Z: the world X axis carried by the body's pose (the rigid motion
// Moves and joints have applied to it, kernel.js movedBody), or world Y when Z is along X. An unmoved body's origins therefore have
// X along world X, and a joint between unmoved parts keeps them square to the world.
function attachedX(bodyId, bodies, origin, z) {
  const R = bodies.find((item) => item.id === bodyId)?.pose?.R ?? IDENTITY.R;
  const column = (k) => R.map((row) => row[k]);
  const x = column(0);
  return norm(cross(x, z)) > 1e-6 ? x : column(1);
}
const bodyOfOrigin = (origin, history) => {
  if (origin?.kind === 'joint-origin') return bodyOfOrigin(history.find((item) => item.id === origin.construction && isJointOrigin(item))?.origin, history);
  return origin?.point?.body ?? origin?.axis?.body ?? null;
};
export const originBodies = (origin, history = []) => { const body = bodyOfOrigin(origin, history); return body ? [body] : []; };

// The world frame { origin, x, y, z } of a joint origin at this step.
export function resolveOriginFrame(origin, bodies, history = [], { strict = true, depth = 0 } = {}) {
  if (depth > 8) throw new Error('Joint origins refer to each other in a cycle.');
  if (origin.kind === 'joint-origin') {
    const feature = history.find((item) => item.id === origin.construction && isJointOrigin(item));
    if (!feature) throw new Error('The joint origin this joint uses no longer exists before it. Edit the joint and select its origin again.');
    return jointOriginFrame(feature, bodies, history, { strict, depth: depth + 1 });
  }
  const point = origin.point ? geometryOf(origin.point, bodies, history, strict) : null;
  const axis = origin.axis ? geometryOf(origin.axis, bodies, history, strict) : null;
  const p = point ? point.point : axis.kind === 'line' ? axis.point : axis.origin;
  const z = axis ? unit(axis.kind === 'line' ? axis.dir : axis.normal) : [0, 0, 1];
  const body = origin.point?.body ?? origin.axis?.body;
  return frameFrom(p, z, body ? attachedX(body, bodies, p, z) : null);
}
// A stored Joint Origin: its snap frame, moved to the mid-plane of two faces (Between Two Faces), turned by Angle about Z, offset
// along its own X/Y/Z and flipped.
export function jointOriginFrame(feature, bodies, history = [], options = {}) {
  let frame = resolveOriginFrame(feature.origin, bodies, history, options);
  if (feature.mode === 'between') {
    const [a, b] = feature.between.map((ref) => geometryOf(ref, bodies, history, options.strict !== false));
    const n = unit(a.normal);
    if (norm(cross(n, unit(b.normal))) > 1e-6) throw new Error('The two faces of this joint origin are not parallel.');
    const mid = (dot(a.origin, n) + dot(b.origin, n)) / 2;
    const origin = sub(frame.origin, n.map((value) => value * (dot(frame.origin, n) - mid)));
    frame = frameFrom(origin, n, frame.x);
  }
  const placed = composeAll(frameTransform(frame), translation(feature.offset ?? [0, 0, 0]), rotation([0, 0, 1], feature.angle ?? 0), feature.flip ? { R: [[1, 0, 0], [0, -1, 0], [0, 0, -1]], t: [0, 0, 0] } : IDENTITY);
  return { origin: placed.t, x: placed.R.map((row) => row[0]), y: placed.R.map((row) => row[1]), z: placed.R.map((row) => row[2]) };
}

// The rigid motion a body has been carried by so far (kernel.js movedBody), identity when it has not moved.
const poseOf = (bodies, id) => bodies.find((body) => body.id === id)?.pose ?? IDENTITY;
const close0 = (T) => isIdentityTransform(T, 1e-7);
// An as-built joint (and a rigid group member) keeps the relative pose its components had when it was made: `relative` is
// pose(second)⁻¹ · pose(first) then, so a drive of an earlier joint that moved the second component brings the first along.
const asBuiltCorrection = (feature, bodies, side1, side2) => {
  if (!feature.relative) return IDENTITY;
  const P1 = poseOf(bodies, side1[0]);
  const P2 = side2.length ? poseOf(bodies, side2[0]) : IDENTITY;
  return composeAll(P2, transformOfMove(feature.relative), inverse(P1));
};

// One joint step: which bodies move and by what, and the report the UI reads (glyph frame, values, the transform each side got).
// Throws a message naming the problem; the caller marks the step as an error.
export function solveJointStep(feature, bodies, history = []) {
  const present = new Set(bodies.map((body) => body.id));
  const side1 = feature.bodies1.filter((id) => present.has(id));
  const side2 = jointSide2(feature).filter((id) => present.has(id));
  if (!side1.length) throw new Error('The first component has no bodies at this step.');
  if (!side2.length && jointSide2(feature).length) throw new Error('The second component has no bodies at this step.');
  const group1 = groupBefore(history, history.length, side1).filter((id) => present.has(id));
  const group2 = side2.length ? groupBefore(history, history.length, side2).filter((id) => present.has(id)) : [];
  const loop = group1.some((id) => group2.includes(id));
  let frame1 = null, frame2 = null;
  let correction = IDENTITY;
  if (feature.asBuilt) {
    correction = asBuiltCorrection(feature, bodies, feature.bodies1, jointSide2(feature));
    if (feature.origin) {
      frame2 = resolveOriginFrame(feature.origin, bodies, history);
      // An origin on the first component moves with it when the joint first restores the as-built pose.
      if (originBodies(feature.origin, history).some((id) => group1.includes(id))) frame2 = transformFrame(correction, frame2);
    }
  } else {
    const on1 = originBodies(feature.origin1, history), on2 = originBodies(feature.origin2, history);
    if (on1.some((id) => !group1.includes(id))) throw new Error('The first joint origin must be on the first component.');
    if (!loop && on2.some((id) => group1.includes(id))) throw new Error('The second joint origin is on a body that this joint moves: pick it on the second component.');
    frame1 = resolveOriginFrame(feature.origin1, bodies, history);
    frame2 = resolveOriginFrame(feature.origin2, bodies, history);
  }
  const frame = frame2 ? jointWorldFrame(feature, frame2) : null;
  const pivot = frame?.origin ?? [0, 0, 0];
  if (loop) {
    // The two components are already connected: accept the joint only when they already satisfy it.
    let values = {};
    if (feature.asBuilt) {
      if (dofKeys(feature).some((key) => driveValue(feature, key) !== 0)) throw new Error('This as-built joint closes a loop (its components are already connected through other joints), so it cannot be driven: closed kinematic chains are not solved.');
      if (!close0(correction)) throw new Error('This as-built joint closes a loop and its components are no longer where they were when it was made. Closed kinematic chains are not solved: suppress or delete a joint of the loop.');
    } else {
      const pose = composeAll(inverse(jointFrame(feature, frame2)), frameTransform(frame1), mateOf(feature));
      const fit = decomposeMotion(feature, pose);
      if (!poseMatches(fit, norm(frame2.origin))) throw new Error('This joint closes a loop (its two components are already connected through other joints) and its origins do not meet in their current positions. Closed kinematic chains are not solved: suppress or delete a joint of the loop, or drive the others so the origins meet.');
      values = fit.drive;
    }
    return { transforms: new Map(), report: { id: feature.id, frame, values, loop: true, moves: feature.moves ?? 1, applied: { 1: moveOf(IDENTITY, pivot), 2: moveOf(IDENTITY, pivot) } } };
  }
  const T = feature.asBuilt ? compose(jointMotion(feature, null, frame2), correction) : jointMotion(feature, frame1, frame2);
  const anchor = feature.anchor ? transformOfMove(feature.anchor) : IDENTITY;
  if (feature.moves === 2 && !group2.length) throw new Error('This joint cannot move its second side: it is fixed to the origin.');
  const moving = feature.moves === 2 ? compose(anchor, inverse(T)) : compose(anchor, T);
  const side1Transform = feature.moves === 2 ? anchor : moving;
  const side2Transform = feature.moves === 2 ? moving : anchor;
  const transforms = new Map();
  for (const id of group1) if (!isIdentityTransform(side1Transform)) transforms.set(id, side1Transform);
  for (const id of group2) if (!isIdentityTransform(side2Transform)) transforms.set(id, side2Transform);
  const values = Object.fromEntries(dofKeys(feature).map((key) => [key, driveValue(feature, key)]));
  return { transforms, report: { id: feature.id, frame: frame ? transformFrame(side2Transform, frame) : null, values, loop: false, moves: feature.moves ?? 1, applied: { 1: moveOf(side1Transform, pivot), 2: moveOf(side2Transform, pivot) }, moved: feature.moves === 2 ? group2 : group1 } };
}

// A rigid group: its members keep the poses relative to the first member that they had when the group was made (`members[i].relative`),
// so members follow a drive of an earlier joint that moved one of them. Members already connected by earlier joints would close a
// loop and are refused.
export function solveRigidGroup(feature, bodies, history = []) {
  const present = new Set(bodies.map((body) => body.id));
  // Without members (no per-component lists) the group only connects its bodies for later joints.
  if (!feature.members) return { transforms: new Map(), report: { id: feature.id, frame: null, values: {}, loop: false, moves: 1, applied: {} } };
  const members = feature.members.map((member) => ({ ...member, bodies: member.bodies.filter((id) => present.has(id)) }));
  if (members.filter((member) => member.bodies.length).length < 2) throw new Error('A rigid group needs at least two components with bodies at this step.');
  const groups = members.map((member) => (member.bodies.length ? groupBefore(history, history.length, member.bodies).filter((id) => present.has(id)) : []));
  for (let i = 0; i < groups.length; i++) for (let j = i + 1; j < groups.length; j++) {
    if (groups[i].some((id) => groups[j].includes(id))) throw new Error('Two components of this rigid group are already connected through other joints: the group would close a loop. Lock them with a Rigid joint instead, or group components that are not jointed to each other.');
  }
  const lead = poseOf(bodies, members[0].bodies[0]);
  const transforms = new Map();
  members.forEach((member, i) => {
    if (!i || !member.relative || !member.bodies.length) return;
    const correction = composeAll(lead, transformOfMove(member.relative), inverse(poseOf(bodies, member.bodies[0])));
    if (close0(correction)) return;
    for (const id of groups[i]) transforms.set(id, correction);
  });
  return { transforms, report: { id: feature.id, frame: null, values: {}, loop: false, moves: 1, applied: {} } };
}

// A Joint Origin step changes no body; it is checked so a reference that has gone is an error on the step.
export function checkJointOrigin(feature, bodies, history = []) {
  return { id: feature.id, frame: jointOriginFrame(feature, bodies, history) };
}

// Joint glyphs and joint origins on the finished model: each frame resolved again on the final bodies (so a joint carried by later
// joints is drawn where it ended), falling back to the frame at its step.
export function finalAssembly(reports, bodies, features) {
  const joints = [];
  const origins = [];
  for (const feature of features) {
    if (isJoint(feature)) {
      const report = reports.get(feature.id);
      if (!report) continue;
      let frame = report.frame;
      try {
        const spec = feature.asBuilt ? feature.origin : feature.origin2;
        if (spec) frame = jointWorldFrame(feature, resolveOriginFrame(spec, bodies, features, { strict: false }));
      } catch { /* keep the frame at the step */ }
      joints.push({ ...report, motion: feature.motion, asBuilt: Boolean(feature.asBuilt), frame });
    } else if (isJointOrigin(feature)) {
      try { origins.push({ id: feature.id, frame: jointOriginFrame(feature, bodies, features, { strict: false }) }); }
      catch { const report = reports.get(feature.id); if (report) origins.push(report); }
    }
  }
  const poses = Object.fromEntries(bodies.filter((body) => body.pose && !isIdentityTransform(body.pose)).map((body) => [body.id, moveOf(body.pose)]));
  return { joints, origins, poses };
}
