// The Assemble panels' rules without the DOM: what each command's session stores, and the inputs it refuses.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { drivenJoint, jointOfSession, limitFromTexts, limitedJoint, linkOfSession, newSession, rigidGroupOfSession, sessionFromFeature } from '../src/assemble-session.js';
import { validateFeature } from '../src/document.js';

const vertex = (body) => ({ kind: 'vertex', body, edge: 0, end: 'start', n: 12, at: [0, 0, 0] });
const snap = (body, component) => ({ origin: { kind: 'snap', point: vertex(body) }, label: 'Vertex', body, component, point: [0, 0, 0] });
const box = (id) => ({ id, type: 'box', operation: 'new', placement: { origin: 'XY' }, u: 0, v: 0, length: 1, width: 1, height: 1 });
const owned = { a: ['f1'], b: ['f2'], c: ['f3'] };
const ctx = (rest = {}) => ({ componentBodies: (id) => owned[id] ?? [], features: [box('f1'), box('f2'), box('f3')], grounded: new Set(), position: 3, stored: null, ...rest });

test('a joint session stores both origins, both components and only the options that differ from the defaults', () => {
  const session = newSession('joint');
  assert.throws(() => jointOfSession(session, ctx(), 'f4'), /first component/);
  session.snap1 = snap('f1', 'a');
  assert.throws(() => jointOfSession(session, ctx(), 'f4'), /second component/);
  session.snap2 = snap('f2', 'b');
  let feature = jointOfSession(session, ctx(), 'f4');
  assert.deepEqual(feature, { id: 'f4', type: 'joint', motion: 'rigid', components: ['a', 'b'], bodies: ['f1', 'f2'], bodies1: ['f1'], origin1: session.snap1.origin, origin2: session.snap2.origin });
  validateFeature(feature);
  Object.assign(session, { motion: 'revolute', axis: 'x', flip: true });
  Object.assign(session.texts, { angle: '90', oz: '2.5', v0: '30' });
  session.limits = { rotate: { min: -10, max: 45 } };
  feature = jointOfSession(session, ctx(), 'f4');
  assert.equal(feature.axis, 'x');
  assert.equal(feature.flip, true);
  assert.equal(feature.angle, 90);
  assert.deepEqual(feature.offset, [0, 0, 2.5]);
  assert.deepEqual(feature.drive, { rotate: 30 });
  assert.deepEqual(feature.limits, { rotate: { min: -10, max: 45 } });
  validateFeature(feature);
  session.texts.v0 = '50';
  assert.throws(() => jointOfSession(session, ctx(), 'f4'), /above the joint's maximum/);
  session.texts.v0 = '';
  assert.throws(() => jointOfSession(session, ctx(), 'f4'), /Enter every motion value/);
});

test('a joint refuses the root as its moving side and the same component twice; a grounded first side makes the second move', () => {
  const session = newSession('joint');
  session.snap1 = snap('f1', 'root');
  session.snap2 = snap('f2', 'b');
  assert.throws(() => jointOfSession(session, ctx(), 'f4'), /must be on a component/);
  session.snap1 = snap('f1', 'a');
  session.snap2 = snap('f1', 'a');
  assert.throws(() => jointOfSession(session, ctx(), 'f4'), /same component/);
  session.snap2 = snap('f2', 'b');
  assert.equal(jointOfSession(session, ctx({ grounded: new Set(['f1']) }), 'f4').moves, 2);
  assert.throws(() => jointOfSession(session, ctx({ grounded: new Set(['f1', 'f2']) }), 'f4'), /Both components are grounded/);
  // A second origin on fixed geometry (the origin): the second side has no bodies.
  session.snap2 = { origin: { kind: 'snap', point: { kind: 'origin' } }, label: 'Origin', body: null, component: 'root' };
  const toOrigin = jointOfSession(session, ctx(), 'f4');
  assert.deepEqual([toOrigin.components, toOrigin.bodies], [['a', 'root'], ['f1']]);
});

test('as-built, rigid group, drive, limits and motion link sessions', () => {
  const asBuilt = newSession('as-built');
  asBuilt.components = ['a', 'b'];
  asBuilt.motion = 'slider';
  assert.throws(() => jointOfSession(asBuilt, ctx(), 'f4'), /joint position/);
  asBuilt.position = snap('f2', 'b');
  const feature = jointOfSession(asBuilt, ctx(), 'f4');
  assert.equal(feature.asBuilt, true);
  assert.equal(feature.origin, asBuilt.position.origin);
  validateFeature(feature);
  // Poses: the first component already sits 5 mm along X from where the second's pose puts it.
  const moved = jointOfSession(asBuilt, ctx({ poseOf: (id) => (id === 'f1' ? { t: [5, 0, 0], r: [0, 0, 0], pivot: [0, 0, 0] } : null) }), 'f4');
  assert.deepEqual(moved.relative.t, [5, 0, 0]);
  const group = newSession('rigid-group');
  group.components = ['a'];
  assert.throws(() => rigidGroupOfSession(group, ctx(), 'f5'), /at least two/);
  group.components = ['a', 'c'];
  const made = rigidGroupOfSession(group, ctx(), 'f5');
  assert.deepEqual(made.members, [{ component: 'a', bodies: ['f1'] }, { component: 'c', bodies: ['f3'] }]);
  validateFeature(made);
  // Drive and limits re-edit a stored joint.
  const stored = { ...feature, id: 'f4', limits: { slide: { min: 0, max: 20 } }, drive: { slide: 5 } };
  const drive = sessionFromFeature(stored, 3);
  drive.command = 'drive';
  drive.texts.v0 = '12';
  assert.deepEqual(drivenJoint(drive, stored).drive, { slide: 12 });
  drive.texts.v0 = '25';
  assert.throws(() => drivenJoint(drive, stored), /above the joint's maximum/);
  drive.texts.v0 = '0';
  assert.equal(drivenJoint(drive, stored).drive, undefined, 'a zero drive is not stored');
  const limits = sessionFromFeature(stored, 3);
  limits.limits = { slide: limitFromTexts({ min: '-5', max: '3', rest: '' }) };
  assert.throws(() => limitedJoint(limits, stored), /current value is outside/);
  limits.limits = { slide: limitFromTexts({ min: '-5', max: '30', rest: '10' }) };
  assert.deepEqual(limitedJoint(limits, stored).limits, { slide: { min: -5, max: 30, rest: 10 } });
  assert.throws(() => limitFromTexts({ min: 'abc' }), /Enter a number/);
  // Motion link between two joints.
  const second = { ...stored, id: 'f6', motion: 'revolute', drive: undefined, limits: undefined };
  const link = newSession('link');
  Object.assign(link, { joint: 'f4', joint2: 'f6' });
  const made2 = linkOfSession(link, ctx({ features: [box('f1'), box('f2'), stored, second] }), 'f7');
  assert.deepEqual([made2.joints, made2.dofs, made2.values], [['f4', 'f6'], ['slide', 'rotate'], [360, 10]]);
  link.texts.l0 = '0';
  assert.throws(() => linkOfSession(link, ctx({ features: [stored, second] }), 'f7'), /cannot be zero/);
});

test('a stored joint reopens with every option restored', () => {
  const feature = { id: 'f4', type: 'joint', motion: 'pin-slot', components: ['a', 'b'], bodies: ['f1', 'f2'], bodies1: ['f1'], origin1: snap('f1').origin, origin2: snap('f2').origin, axis: 'y', slide: 'z', flip: true, angle: 45, offset: [1, 2, 3], drive: { rotate: 10, slide: 4 }, limits: { slide: { max: 9 } }, moves: 2 };
  const session = sessionFromFeature(feature, 3);
  assert.deepEqual([session.command, session.motion, session.axis, session.slide, session.flip], ['joint', 'pin-slot', 'y', 'z', true]);
  assert.deepEqual([session.texts.angle, session.texts.ox, session.texts.oy, session.texts.oz, session.texts.v0, session.texts.v1], ['45', '1', '2', '3', '10', '4']);
  const again = jointOfSession(session, { componentBodies: (id) => owned[id], features: [], grounded: new Set(), position: 0, stored: feature }, 'f4');
  assert.deepEqual(again, feature, 'unchanged options rebuild the same feature (the moving side kept)');
});
