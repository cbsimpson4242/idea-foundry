// Assemble maths without the kernel: the transform each motion type makes from its two origins with Flip, Angle and Offset, the
// remaining degrees of freedom, drive values and limits, reading a pose back, validation, the joint graph (chains, trees, loops,
// grounding, rigid groups, which joint a drag drives) and motion links.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  MOTIONS, applyTransform, clampToLimits, composeAll, decomposeMotion, dofsOf, frameFrom, frameTransform, freeMotion, inverse, jointMotion,
  limitProblem, moveOf, poseMatches, restDrive, rotation, transformOfMove, turnVector, validateJoint, validateJointOrigin, validateMotionLink,
  validateRigidGroup, usesAssemblyVersion12,
} from '../src/joint-math.js';
import { assemblySteps, drivingJoint, groundPlan, lockedBy, movingSideFor } from '../src/joint-graph.js';
import { resolveFeatures } from '../src/document.js';
import { applyMove } from '../src/move-math.js';

const near = (a, b, message, tolerance = 1e-9) => a.forEach((value, index) => assert.ok(Math.abs(value - b[index]) <= tolerance * Math.max(1, Math.abs(b[index])), `${message}: ${JSON.stringify(a)} vs ${JSON.stringify(b)}`));
const norm = (a) => Math.hypot(...a);
const add = (a, b, s = 1) => a.map((value, i) => value + b[i] * s);
// Two origins: F1 on component 1 (tilted, away from the origin) and F2 on component 2.
const F1 = frameFrom([3, -2, 7], [0.2, -0.3, 1], [1, 0.4, 0]);
const F2 = frameFrom([40, 10, -5], [1, 1, 0.5], [0, 0, 1]);
const vertex = { kind: 'vertex', body: 'f1', edge: 0, end: 'start', n: 12, at: [0, 0, 0] };
const face = (body) => ({ kind: 'face', body, face: 0, n: 6, at: { origin: [0, 0, 0], normal: [0, 0, 1] } });
const snap = (body) => ({ kind: 'snap', point: { ...vertex, body }, axis: face(body) });
const joint = (rest = {}) => ({ id: 'f3', type: 'joint', motion: 'rigid', components: ['a', 'b'], bodies: ['f1', 'f2'], bodies1: ['f1'], origin1: snap('f1'), origin2: snap('f2'), ...rest });
// Where F1 lands after the joint: its origin and axes.
const landed = (T) => ({ origin: applyTransform(T, F1.origin), x: turnVector(T, F1.x), y: turnVector(T, F1.y), z: turnVector(T, F1.z) });

test('Rigid: origin 1 lands on origin 2 facing it (Z opposite), X on X; Flip keeps Z; Angle turns about Z; Offset moves along J', () => {
  let after = landed(jointMotion(joint(), F1, F2));
  near(after.origin, F2.origin, 'origins meet');
  near(after.z, F2.z.map((value) => -value), 'faces mate: Z opposite');
  near(after.x, F2.x, 'X on X');
  after = landed(jointMotion(joint({ flip: true }), F1, F2));
  near(after.z, F2.z, 'Flip: Z the same way');
  near(after.x, F2.x, 'Flip keeps X');
  after = landed(jointMotion(joint({ angle: 90 }), F1, F2));
  near(after.x, F2.y, 'Angle 90: X turns onto Y');
  near(after.z, F2.z.map((value) => -value), 'Angle keeps Z');
  after = landed(jointMotion(joint({ offset: [1, 2, 3] }), F1, F2));
  near(after.origin, add(add(add(F2.origin, F2.x, 1), F2.y, 2), F2.z, 3), 'Offset X/Y/Z along the second origin');
});

test('each motion type moves component 1 by exactly its free motion in the joint frame', () => {
  const rotZ = (v, deg) => { const c = Math.cos(deg * Math.PI / 180), s = Math.sin(deg * Math.PI / 180); return add(F2.x.map((k) => k * (c * v[0] - s * v[1])), F2.y, s * v[0] + c * v[1]); };
  // Revolute 30° about Z: the origin stays on the joint, X turns 30° about the joint Z.
  let after = landed(jointMotion(joint({ motion: 'revolute', drive: { rotate: 30 } }), F1, F2));
  near(after.origin, F2.origin, 'revolute keeps the origin');
  near(after.x, rotZ([1, 0], 30), 'revolute turns X about Z');
  // Revolute about X: Z (mated) turns about the joint X.
  after = landed(jointMotion(joint({ motion: 'revolute', axis: 'x', drive: { rotate: 90 } }), F1, F2));
  near(after.x, F2.x, 'about X, X stays');
  near(after.z, F2.y, 'about X: -Z turns onto Y');
  // Slider 5 mm along Z.
  after = landed(jointMotion(joint({ motion: 'slider', drive: { slide: 5 } }), F1, F2));
  near(after.origin, add(F2.origin, F2.z, 5), 'slider moves along Z');
  near(after.x, F2.x, 'slider does not turn');
  after = landed(jointMotion(joint({ motion: 'slider', axis: 'y', drive: { slide: -4 } }), F1, F2));
  near(after.origin, add(F2.origin, F2.y, -4), 'slider along Y');
  // Cylindrical: both about and along Z.
  after = landed(jointMotion(joint({ motion: 'cylindrical', drive: { rotate: 45, slide: 2 } }), F1, F2));
  near(after.origin, add(F2.origin, F2.z, 2), 'cylindrical slides');
  near(after.x, rotZ([1, 0], 45), 'cylindrical turns');
  // Pin-slot: turns about Z, slides along X.
  after = landed(jointMotion(joint({ motion: 'pin-slot', drive: { rotate: -60, slide: 7 } }), F1, F2));
  near(after.origin, add(F2.origin, F2.x, 7), 'pin-slot slides along X');
  near(after.x, rotZ([1, 0], -60), 'pin-slot turns about Z');
  // Planar: slides in XY, turns about Z.
  after = landed(jointMotion(joint({ motion: 'planar', drive: { slide: 3, slide2: -1, rotate: 10 } }), F1, F2));
  near(after.origin, add(add(F2.origin, F2.x, 3), F2.y, -1), 'planar slides in the plane');
  near(after.x, rotZ([1, 0], 10), 'planar turns about the normal');
  // Ball: the origin never moves, any orientation.
  after = landed(jointMotion(joint({ motion: 'ball', drive: { pitch: 20, yaw: 35, roll: -15 } }), F1, F2));
  near(after.origin, F2.origin, 'ball keeps the centre');
  // Every motion is a proper rigid motion (lengths and handedness kept).
  for (const motion of MOTIONS) {
    const T = jointMotion(joint({ motion }), F1, F2);
    const { x, y, z } = landed(T);
    near([norm(x), norm(y), norm(z)], [1, 1, 1], `${motion} keeps lengths`);
  }
});

test('remaining degrees of freedom per motion type', () => {
  const counts = Object.fromEntries(MOTIONS.map((motion) => [motion, dofsOf(motion).map((dof) => `${dof.key}:${dof.kind}`)]));
  assert.deepEqual(counts, {
    rigid: [], revolute: ['rotate:angle'], slider: ['slide:distance'], cylindrical: ['rotate:angle', 'slide:distance'], 'pin-slot': ['rotate:angle', 'slide:distance'],
    planar: ['slide:distance', 'slide2:distance', 'rotate:angle'], ball: ['pitch:angle', 'yaw:angle', 'roll:angle'],
  });
  assert.match(dofsOf('revolute', { axis: 'x' })[0].label, /\(X\)/);
  assert.match(dofsOf('pin-slot', { axis: 'z', slide: 'y' })[1].label, /\(Y\)/);
});

test('a pose reads back into the drive values that make it (loop closure and as-built)', () => {
  const cases = [['revolute', { rotate: 37 }], ['slider', { slide: -12.5 }], ['cylindrical', { rotate: -100, slide: 4 }], ['pin-slot', { rotate: 15, slide: 9 }],
    ['planar', { slide: 1, slide2: 2, rotate: 170 }], ['ball', { pitch: 30, yaw: 40, roll: -50 }], ['rigid', {}]];
  for (const [motion, drive] of cases) {
    const feature = { motion, axis: 'z', slide: 'x' };
    const fit = decomposeMotion(feature, freeMotion(feature, drive));
    assert.ok(poseMatches(fit), `${motion} fits exactly`);
    near(Object.values(fit.drive), Object.values(drive), `${motion} values`, 1e-7);
  }
  // A pose the motion cannot make is reported as far off.
  const off = decomposeMotion({ motion: 'revolute' }, composeAll(rotation([1, 0, 0], 20)));
  assert.equal(poseMatches(off), false);
  assert.equal(poseMatches(decomposeMotion({ motion: 'slider' }, { R: [[1, 0, 0], [0, 1, 0], [0, 0, 1]], t: [1, 0, 0] })), false, 'a slider cannot move sideways');
});

test('as-built joints do not move at zero and turn about their own origin', () => {
  const asBuilt = { id: 'f3', type: 'joint', asBuilt: true, motion: 'revolute', components: ['a', 'b'], bodies: ['f1', 'f2'], bodies1: ['f1'], origin: snap('f2') };
  const T0 = jointMotion(asBuilt, null, F2);
  near(applyTransform(T0, [5, 6, 7]), [5, 6, 7], 'identity at 0');
  const T = jointMotion({ ...asBuilt, drive: { rotate: 90 } }, null, F2);
  near(applyTransform(T, F2.origin), F2.origin, 'the joint origin stays');
  near(applyTransform(T, add(F2.origin, F2.x)), add(F2.origin, F2.y), 'X turns onto Y');
  near(applyTransform(jointMotion({ ...asBuilt, motion: 'rigid', origin: undefined }, null, null), [1, 2, 3]), [1, 2, 3], 'rigid as-built never moves');
});

test('drive values and limits: clamping, refusal, rest', () => {
  const limited = joint({ motion: 'revolute', drive: { rotate: 10 }, limits: { rotate: { min: -45, max: 90, rest: 30 } } });
  validateJoint(limited);
  assert.equal(clampToLimits(limited, 'rotate', 120), 90);
  assert.equal(clampToLimits(limited, 'rotate', -50), -45);
  assert.equal(clampToLimits(limited, 'rotate', 12), 12);
  assert.match(limitProblem(limited, 'rotate', 91), /above the joint's maximum/);
  assert.deepEqual(restDrive(limited), { rotate: 30 });
  assert.throws(() => validateJoint({ ...limited, drive: { rotate: 100 } }), /outside the limits/);
  assert.throws(() => validateJoint({ ...limited, limits: { rotate: { min: 10, max: 5 } } }), /minimum must be less/);
  assert.throws(() => validateJoint({ ...limited, limits: { rotate: { min: 0, max: 5, rest: 9 } } }), /rest value/);
  assert.throws(() => validateJoint({ ...limited, limits: { slide: { min: 0 } } }), /no "slide" to limit/);
  assert.throws(() => validateJoint({ ...limited, drive: { slide: 2 } }), /has no "slide"/);
});

test('validation refuses incomplete and contradictory joints, origins, groups and links', () => {
  validateJoint(joint());
  assert.throws(() => validateJoint(joint({ motion: 'hinge' })), /motion type/);
  assert.throws(() => validateJoint(joint({ components: ['a', 'a'] })), /two different components/);
  assert.throws(() => validateJoint(joint({ origin2: undefined })), /second joint origin/);
  assert.throws(() => validateJoint(joint({ bodies1: ['f9'] })), /body lists/);
  assert.throws(() => validateJoint(joint({ motion: 'pin-slot', axis: 'x', slide: 'x' })), /must differ/);
  assert.throws(() => validateJoint(joint({ axis: 'z' })), /valid joint axis/, 'rigid has no axis');
  assert.throws(() => validateJoint(joint({ offset: [1, 2] })), /offsets/);
  assert.throws(() => validateJoint(joint({ angle: 400 })), /360/);
  assert.throws(() => validateJoint(joint({ moves: 1 })), /moving side/);
  assert.throws(() => validateJoint({ ...joint({ asBuilt: true, motion: 'revolute' }), origin1: undefined, origin2: undefined }), /joint position/);
  validateJoint({ ...joint({ asBuilt: true, motion: 'rigid' }), origin1: undefined, origin2: undefined });
  assert.throws(() => validateJoint({ ...joint({ asBuilt: true, motion: 'rigid', flip: true }), origin1: undefined, origin2: undefined }), /no "flip"/);
  validateJointOrigin({ id: 'f4', type: 'joint-origin', origin: snap('f1'), offset: [0, 0, 2], angle: 45 });
  assert.throws(() => validateJointOrigin({ id: 'f4', type: 'joint-origin', origin: snap('f1'), mode: 'between' }), /two faces/);
  validateRigidGroup({ id: 'f5', type: 'rigid-group', components: ['a', 'b'], bodies: ['f1', 'f2'] });
  assert.throws(() => validateRigidGroup({ id: 'f5', type: 'rigid-group', components: ['a'], bodies: ['f1'] }), /at least two/);
  assert.throws(() => validateMotionLink({ id: 'f6', type: 'motion-link', joints: ['f3', 'f3'], dofs: ['rotate', 'slide'], values: [360, 10] }), /two different joints/);
  assert.throws(() => validateMotionLink({ id: 'f6', type: 'motion-link', joints: ['f3', 'f4'], dofs: ['rotate', 'slide'], values: [0, 10] }), /cannot be zero/);
});

test('a stored move of a joint transform applies exactly the same motion', () => {
  const T = jointMotion(joint({ motion: 'cylindrical', angle: 20, offset: [1, 0, 2], drive: { rotate: 33, slide: 4 } }), F1, F2);
  for (const pivot of [[0, 0, 0], F2.origin]) {
    const move = moveOf(T, pivot);
    for (const point of [[0, 0, 0], [10, -4, 3], F1.origin]) near(applyMove(move, point), applyTransform(T, point), 'move matches', 1e-8);
    const back = transformOfMove(move);
    near(applyTransform(back, [1, 2, 3]), applyTransform(T, [1, 2, 3]), 'round trip', 1e-8);
  }
  near(applyTransform(composeAll(T, inverse(T)), [7, 8, 9]), [7, 8, 9], 'inverse');
  near(applyTransform(frameTransform(F2), [0, 0, 0]), F2.origin, 'frame transform');
});

// ---- The joint graph ----------------------------------------------------------------------------------------------------------
const J = (id, c1, b1, c2, b2, rest = {}) => ({ id, type: 'joint', motion: 'revolute', components: [c1, c2], bodies: [...b1, ...b2], bodies1: b1, origin1: snap(b1[0]), origin2: snap(b2[0] ?? b1[0]), ...rest });
const box = (id) => ({ id, type: 'box', operation: 'new', placement: { origin: 'XY' }, u: 0, v: 0, length: 1, width: 1, height: 1 });

test('chains and trees: each joint moves its first component and everything already jointed to it', () => {
  // A chain C → A → B built from the tip: J1 moves C onto A; J2 then carries A and C onto B.
  const chain = [box('f1'), box('f2'), box('f3'), J('f4', 'c', ['f3'], 'a', ['f1']), J('f5', 'a', ['f1'], 'b', ['f2'])];
  const steps = assemblySteps(chain);
  assert.deepEqual(steps.map((step) => [step.id, step.moving.sort(), step.loop]), [['f4', ['f3'], false], ['f5', ['f1', 'f3'], false]]);
  // A tree: two leaves on one base.
  const tree = [box('f1'), box('f2'), box('f3'), J('f4', 'a', ['f1'], 'b', ['f2']), J('f5', 'c', ['f3'], 'b', ['f2'])];
  assert.deepEqual(assemblySteps(tree).map((step) => step.moving), [['f1'], ['f3']]);
  // Dragging a leaf drives its own joint; dragging the middle of the chain drives the joint that carries it.
  assert.equal(drivingJoint(chain, ['f3']).joint.id, 'f4');
  assert.equal(drivingJoint(chain, ['f1']).joint.id, 'f5');
  assert.match(drivingJoint(chain, ['f2']).error, /No joint with a free motion moves this component/);
  assert.match(drivingJoint([box('f1')], ['f1']).error, /no joint/);
  assert.match(drivingJoint(chain, ['f3'], { grounded: new Set(['f3']) }).error, /grounded/);
});

test('a closed loop is detected at the joint that closes it', () => {
  const loop = [box('f1'), box('f2'), box('f3'), J('f4', 'a', ['f1'], 'b', ['f2']), J('f5', 'c', ['f3'], 'b', ['f2']), J('f6', 'a', ['f1'], 'c', ['f3'])];
  const steps = assemblySteps(loop);
  assert.deepEqual(steps.map((step) => step.loop), [false, false, true]);
  assert.deepEqual(steps[2].moving, [], 'a loop-closing joint moves nothing');
});

test('grounding: a new joint moves its other side; grounding later re-anchors the joints that moved the component', () => {
  const doc = [box('f1'), box('f2'), J('f3', 'a', ['f1'], 'b', ['f2'])];
  assert.equal(movingSideFor(doc, 2, doc[2], new Set()), 1);
  assert.equal(movingSideFor(doc, 2, doc[2], new Set(['f1'])), 2, 'first component grounded: the second moves');
  assert.throws(() => movingSideFor(doc, 2, doc[2], new Set(['f1', 'f2'])), /Both components are grounded/);
  assert.throws(() => movingSideFor(doc, 2, { ...doc[2], bodies: ['f1'] }, new Set(['f1'])), /second origin is fixed/);
  const applied = (id, side) => ({ t: side === 1 ? [5, 0, 0] : [0, 0, 0], r: [0, 0, 0], pivot: [0, 0, 0] });
  const plan = groundPlan(doc, ['f1'], { applied });
  assert.deepEqual(plan.flips, [{ index: 2, moves: 2, anchor: applied('f3', 1) }], 'A keeps where the joint put it; B moves instead');
  assert.deepEqual(groundPlan(doc, ['f2'], { applied }).flips, [], 'grounding the fixed side changes nothing');
  assert.match(groundPlan(doc, ['f1'], { grounded: new Set(['f2']), applied }).error, /both sides would be fixed/);
});

test('rigid groups connect components and lock the joints between them; motion links drive their second joint', () => {
  const doc = [box('f1'), box('f2'), box('f3'), J('f4', 'a', ['f1'], 'b', ['f2']), { id: 'f5', type: 'rigid-group', components: ['a', 'b'], bodies: ['f1', 'f2'] }, J('f6', 'b', ['f2'], 'c', ['f3'])];
  assert.deepEqual(lockedBy(doc, doc[3]), { kind: 'rigid-group', id: 'f5' });
  assert.deepEqual(assemblySteps(doc).at(-1).moving.sort(), ['f1', 'f2'], 'the joint after the group carries the whole group');
  assert.match(drivingJoint(doc, ['f1']).error, /locked by f5/);
  const linked = [box('f1'), box('f2'), box('f3'), J('f4', 'a', ['f1'], 'b', ['f2'], { drive: { rotate: 90 } }), J('f5', 'c', ['f3'], 'b', ['f2'], { motion: 'slider' }),
    { id: 'f6', type: 'motion-link', joints: ['f4', 'f5'], dofs: ['rotate', 'slide'], values: [360, 10] }];
  const resolved = resolveFeatures(linked);
  assert.equal(resolved[4].drive.slide, 2.5, 'a quarter turn slides 10/4 mm');
  assert.equal(linked[4].drive, undefined, 'the stored joint is unchanged');
  assert.equal(resolveFeatures([...linked.slice(0, 5), { ...linked[5], reverse: true }])[4].drive.slide, -2.5);
  assert.throws(() => resolveFeatures([...linked.slice(0, 4), { ...linked[4], limits: { slide: { max: 1 } } }, linked[5]]), /leave its limits/);
  assert.deepEqual(lockedBy(linked, linked[4]), { kind: 'motion-link', id: 'f6' });
});

test('a document with any assembly step or a grounded component needs a version-12 file', () => {
  assert.equal(usesAssemblyVersion12([box('f1')], {}), false);
  assert.equal(usesAssemblyVersion12([box('f1'), J('f2', 'a', ['f1'], 'b', [])], {}), true);
  assert.equal(usesAssemblyVersion12([box('f1')], { assembly: { version: 1, components: [{ id: 'root', name: 'Root', parent: null }, { id: 'a', name: 'A', parent: 'root', grounded: true }], owners: [] } }), true);
});
