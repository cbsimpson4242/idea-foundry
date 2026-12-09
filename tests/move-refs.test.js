import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  axesFromZ, axisAngleMatrix, copyBodyId, derivedMove, isDerivedMove, isWorldAxes, movedSketch, moveExtrasEqual, pivotSnap, pointToPointMove,
  pointToPositionMove, refGeometry, refLabel, rotateAboutVector, rotateMove, rotationBetween, sketchMoveProblem, usesMoveVersion9, validateMoveExtras, validateRef,
} from '../src/move-refs.js';
import { applyMove, rotationMatrix, transformVector, withPivot, dragPivot, gizmoCenter } from '../src/move-math.js';
import { frameOf, planeFromNormal, planePoint, toPlaneCoordinates } from '../src/frames.js';
import { moveFeature, newMoveSession, sessionFromFeature, missingReference } from '../src/move-session.js';
import { alignMove } from '../src/align.js';
import { validateAlign } from '../src/align.js';
import { pointCandidates, vertexRef, edgeLineRef, faceRefOf } from '../src/move-pick.js';

const near = (actual, expected, message = '', tolerance = 1e-9) => {
  assert.equal(actual.length, expected.length, message);
  actual.forEach((value, index) => assert.ok(Math.abs(value - expected[index]) <= tolerance * Math.max(1, Math.abs(expected[index])), `${message}: ${actual} vs ${expected}`));
};
const vertex = (at, body = 'f1', edge = 0) => ({ kind: 'vertex', body, edge, end: 'start', n: 12, at });
const edge = (point, dir, body = 'f1', index = 3) => ({ kind: 'edge', body, edge: index, n: 12, at: { point, dir } });
const face = (origin, normal, body = 'f1', index = 1) => ({ kind: 'face', body, face: index, n: 6, at: { origin, normal } });

test('references validate their kind, topology guard and picked geometry', () => {
  validateRef({ kind: 'origin' }, 'point');
  validateRef({ kind: 'axis', axis: 'z' }, 'line');
  validateRef({ kind: 'origin-plane', plane: 'XZ' }, 'plane');
  validateRef(vertex([1, 2, 3]), 'point');
  validateRef(edge([0, 0, 0], [1, 0, 0]), 'line');
  validateRef(face([0, 0, 10], [0, 0, 1]), 'plane');
  validateRef({ kind: 'sketch-point', sketch: 'f2', point: 'p1', at: [1, 1, 0] }, 'point');
  validateRef({ kind: 'construction-plane', construction: 'f3', at: { origin: [0, 0, 0], normal: [0, 0, 1] } }, 'plane');
  assert.throws(() => validateRef(vertex([1, 2, 3]), 'line'), /straight edge or an axis/);
  assert.throws(() => validateRef({ ...vertex([0, 0, 0]), n: 0 }), /invalid/);
  assert.throws(() => validateRef({ ...vertex([0, 0, 0]), end: 'middle' }), /vertex is invalid/);
  assert.throws(() => validateRef({ kind: 'axis', axis: 'w' }), /axis is invalid/);
  assert.throws(() => validateRef({ ...edge([0, 0, 0], [0, 0, 0]) }), /no direction/);
  assert.throws(() => validateRef({ kind: 'nothing' }), /not a point/);
  assert.equal(refLabel(vertex([0, 0, 0]), () => 'Body1'), 'Vertex · Body1');
  assert.equal(refLabel({ kind: 'axis', axis: 'y' }), 'Y axis');
  assert.equal(refLabel({ kind: 'origin-plane', plane: 'XY' }), 'XY plane');
});

test('origin references have fixed geometry; picked references use the stored geometry with unit directions', () => {
  assert.deepEqual(refGeometry({ kind: 'origin' }), { kind: 'point', point: [0, 0, 0] });
  assert.deepEqual(refGeometry({ kind: 'axis', axis: 'x' }), { kind: 'line', point: [0, 0, 0], dir: [1, 0, 0] });
  assert.deepEqual(refGeometry({ kind: 'origin-plane', plane: 'XZ' }), { kind: 'plane', origin: [0, 0, 0], normal: [0, -1, 0] });
  near(refGeometry(edge([1, 1, 1], [0, 0, 5])).dir, [0, 0, 1], 'normalised');
});

test('Rotate: the stored transform turns about the picked line by the angle', () => {
  const line = { kind: 'line', point: [10, 0, 0], dir: [0, 0, 1] };
  const move = rotateMove(line, 90);
  near(applyMove(move, [20, 0, 5]), [10, 10, 5], 'a point a unit off the axis turns a quarter');
  near(applyMove(move, [10, 0, 7]), [10, 0, 7], 'points on the axis stay');
  const tilted = rotateMove({ kind: 'line', point: [0, 0, 0], dir: [1, 1, 0] }, 180);
  near(applyMove(tilted, [1, 0, 0]), [0, 1, 0], 'a half turn about the diagonal swaps X and Y', 1e-9);
  assert.throws(() => rotateMove(line, NaN), /angle/);
});

test('Point to Point and Point to Position translate the picked point exactly', () => {
  const p2p = pointToPointMove([1, 2, 3], [11, -2, 3.5]);
  near(applyMove(p2p, [1, 2, 3]), [11, -2, 3.5], 'origin point lands on target');
  near(applyMove(p2p, [0, 0, 0]), [10, -4, 0.5], 'everything moves with it');
  near(applyMove(pointToPositionMove([1, 2, 3], [5, 0, -1], 'offset'), [1, 2, 3]), [6, 2, 2], 'offset');
  near(applyMove(pointToPositionMove([1, 2, 3], [5, 0, -1], 'absolute'), [1, 2, 3]), [5, 0, -1], 'absolute');
  assert.throws(() => pointToPositionMove([0, 0, 0], [1, NaN, 0]), /X, Y and Z/);
});

test('each move type re-makes its transform from its references (the kernel passes exact geometry instead)', () => {
  const base = { id: 'f9', type: 'move', bodies: ['f1'], t: [0, 0, 0], r: [0, 0, 0], pivot: [0, 0, 0] };
  const rotate = { ...base, moveType: 'rotate', axis: { kind: 'axis', axis: 'z' }, angle: 45 };
  near(applyMove(derivedMove(rotate), [1, 0, 0]), [Math.SQRT1_2, Math.SQRT1_2, 0], 'rotate about Z');
  const p2p = { ...base, moveType: 'point', from: vertex([1, 1, 1]), to: vertex([4, 5, 6], 'f2') };
  near(derivedMove(p2p).t, [3, 4, 5], 'point to point');
  // A resolver that says the vertex moved upstream: the move follows it.
  const followed = derivedMove(p2p, (ref) => (ref.body === 'f1' ? { kind: 'point', point: [2, 2, 2] } : refGeometry(ref)));
  near(followed.t, [2, 3, 4], 'follows the resolved geometry');
  const position = { ...base, moveType: 'position', from: vertex([1, 1, 1]), position: [0, 0, 10] };
  near(derivedMove(position).t, [0, 0, 10], 'offset by default');
  near(derivedMove({ ...position, positionMode: 'absolute' }).t, [-1, -1, 9], 'absolute');
  assert.equal(isDerivedMove(base), false);
  assert.equal(isDerivedMove(rotate), true);
  near(derivedMove(base).t, [0, 0, 0], 'a free move is its stored transform');
});

test('the version-9 fields of a move are validated, and absent fields keep old moves unchanged', () => {
  const base = { id: 'f9', type: 'move', bodies: ['f1'], t: [1, 0, 0], r: [0, 0, 0], pivot: [0, 0, 0] };
  validateMoveExtras(base);
  assert.equal(usesMoveVersion9(base), false);
  validateMoveExtras({ ...base, copy: true });
  validateMoveExtras({ ...base, components: ['component-1'] });
  validateMoveExtras({ ...base, bodies: [], sketches: ['f2'] });
  validateMoveExtras({ ...base, pivotAxes: axesFromZ([1, 0, 0]) });
  validateMoveExtras({ ...base, moveType: 'rotate', axis: { kind: 'axis', axis: 'x' }, angle: 30 });
  validateMoveExtras({ ...base, moveType: 'point', from: vertex([0, 0, 0]), to: { kind: 'origin' } });
  validateMoveExtras({ ...base, moveType: 'position', from: vertex([0, 0, 0]), position: [1, 2, 3], positionMode: 'absolute' });
  validateMoveExtras({ ...base, align: { from: face([0, 0, 1], [0, 0, 1]), to: face([0, 0, 5], [0, 0, 1], 'f2'), flip: true, angle: 90 } }, { validateAlign });
  for (const [bad, message] of [
    [{ ...base, bodies: [] }, /at least one body/],
    [{ ...base, copy: false }, /Create Copy/],
    [{ ...base, bodies: [], sketches: ['f2'], copy: true }, /bodies and components can be copied/],
    [{ ...base, components: ['c'], sketches: ['f2'] }, /either components or sketches/],
    [{ ...base, moveType: 'spin' }, /Unknown move type/],
    [{ ...base, moveType: 'rotate', axis: vertex([0, 0, 0]), angle: 1 }, /straight edge/],
    [{ ...base, moveType: 'point', from: vertex([0, 0, 0]) }, /target point/],
    [{ ...base, moveType: 'position', from: vertex([0, 0, 0]), position: [1, 2] }, /X, Y and Z/],
    [{ ...base, angle: 3 }, /Unexpected/],
    [{ ...base, pivotAxes: [[1, 0, 0], [0, 1, 0], [0, 0, -1]] }, /right-handed/],
    [{ ...base, align: { from: { kind: 'origin' }, to: face([0, 0, 5], [0, 0, 1]) } }, /not the origin/],
    [{ ...base, align: { from: face([0, 0, 1], [0, 0, 1]), to: face([0, 0, 5], [0, 0, 1]) }, copy: true }, /does not copy/],
  ]) assert.throws(() => validateMoveExtras(bad, { validateAlign }), message, JSON.stringify(bad));
  assert.equal(usesMoveVersion9({ ...base, copy: true }), true);
  assert.equal(moveExtrasEqual({ ...base, copy: true }, { ...base, copy: true }), true);
  assert.equal(moveExtrasEqual({ ...base, copy: true }, base), false);
});

test('a world-axis rotation composes on top of the pose, about the gizmo centre, along any unit vector', () => {
  const start = { t: [5, 0, 0], r: [0, 0, 0], pivot: [1, 1, 1] };
  const turned = rotateAboutVector(start, [0, 0, 1], 90);
  near(turned.r, [0, 0, 90], 'same as the Z arc');
  const diagonal = rotateAboutVector(start, [Math.SQRT1_2, Math.SQRT1_2, 0], 180);
  const centre = gizmoCenter(start);
  near(applyMove(diagonal, [1, 1, 1]), centre, 'the pivot stays at the gizmo centre');
  near(transformVector(rotationMatrix(diagonal.r), [1, 0, 0]), [0, 1, 0], 'a half turn about the XY diagonal', 1e-9);
});

test('Set Pivot snaps to vertices, edge midpoints, circle and face centres and turns its axes onto edges and faces', () => {
  assert.deepEqual(pivotSnap({ kind: 'point', point: [1, 2, 3] }), { point: [1, 2, 3], axes: null });
  const straight = pivotSnap({ kind: 'edge', a: [0, 0, 0], b: [0, 10, 0], m: [0, 5, 0] });
  near(straight.point, [0, 5, 0], 'edge midpoint');
  near(straight.axes[2], [0, 1, 0], 'Z along the edge');
  const circle = pivotSnap({ kind: 'edge', a: [5, 0, 2], b: [5, 0, 2], m: [-5, 0, 2], circle: { center: [0, 0, 2], axis: [0, 0, -1], radius: 5 } });
  near(circle.point, [0, 0, 2], 'circle centre');
  near(circle.axes[2], [0, 0, -1], 'Z along the circle axis');
  const flat = pivotSnap({ kind: 'face', center: [5, 5, 10], normal: [0, 1, 0] });
  near(flat.point, [5, 5, 10], 'face centre');
  near(flat.axes[2], [0, 1, 0], 'Z along the normal');
  for (const axes of [straight.axes, circle.axes, flat.axes, axesFromZ([1, 2, 3], [1, 0, 0])]) {
    validateMoveExtras({ id: 'm', type: 'move', bodies: ['a'], t: [0, 0, 0], r: [0, 0, 0], pivot: [0, 0, 0], pivotAxes: axes });
  }
  assert.equal(isWorldAxes(null), true);
  assert.equal(isWorldAxes(axesFromZ([0, 0, 1], [1, 0, 0])), true);
  // Snapping relocates the pivot without moving the bodies (the gizmo lands on the snapped point).
  const pose = { t: [3, 0, 0], r: [0, 0, 30], pivot: [0, 0, 0] };
  const snapped = dragPivot(pose, [10, 4, 2].map((value, axis) => value - gizmoCenter(pose)[axis]));
  near(gizmoCenter(snapped), [10, 4, 2], 'gizmo on the snapped point');
  near(applyMove(snapped, [7, 7, 7]), applyMove(pose, [7, 7, 7]), 'same transform', 1e-9);
  near(applyMove(withPivot(pose, [1, 1, 1]), [2, 3, 4]), applyMove(pose, [2, 3, 4]), 'withPivot keeps the transform', 1e-9);
});

test('Create Copy ids are stable per move and source', () => {
  assert.equal(copyBodyId('f7', 'f1'), 'f7:copy:f1');
  assert.equal(copyBodyId({ id: 'f7' }, 'f1.2'), 'f7:copy:f1.2');
});

test('the smallest rotation between two directions, including opposite ones', () => {
  near(transformVector(rotationBetween([1, 0, 0], [0, 1, 0]), [1, 0, 0]), [0, 1, 0], 'quarter');
  near(transformVector(rotationBetween([0, 0, 1], [0, 0, -1]), [0, 0, 1]), [0, 0, -1], 'half turn', 1e-12);
  near(transformVector(rotationBetween([0, 0, 1], [0, 0, 1]), [1, 2, 3]), [1, 2, 3], 'identity');
  near(transformVector(axisAngleMatrix([0, 0, 2], 90), [1, 0, 0]), [0, 1, 0], 'axis need not be unit');
});

test('a moved sketch keeps its planar geometry: every point lands where the rigid move puts it', () => {
  const sketch = { id: 'f2', type: 'sketch', plane: 'XY', points: [{ id: 'p1', u: 1, v: 2 }, { id: 'p2', u: 10, v: -3 }], entities: [{ id: 'e1', kind: 'line', a: 'p1', b: 'p2' }, { id: 'e2', kind: 'spline', points: ['p1', 'p2'], tangents: { start: [1, 0] } }], constraints: [{ id: 'c1', type: 'length', line: 'e1', value: 9.5, label: [0, 2] }] };
  const ops = { frameOf, planeFromNormal, planePoint, toPlaneCoordinates };
  for (const move of [{ t: [5, 6, 7], r: [0, 0, 0], pivot: [0, 0, 0] }, { t: [0, 0, 3], r: [0, 0, 90], pivot: [2, 2, 0] }, { t: [1, 2, 3], r: [30, 45, 60], pivot: [1, 1, 1] }]) {
    const moved = movedSketch(sketch, move, ops);
    sketch.points.forEach((point, index) => near(planePoint(moved.plane, moved.points[index].u, moved.points[index].v), applyMove(move, planePoint('XY', point.u, point.v)), `point ${point.id}`, 1e-7));
    const tangent = moved.entities[1].tangents.start;
    const world = frameOf(moved.plane).right.map((value, axis) => value * tangent[0] + frameOf(moved.plane).up[axis] * tangent[1]);
    near(world, transformVector(rotationMatrix(move.r), [1, 0, 0]), 'spline tangent turns with it', 1e-7);
    near(frameOf(moved.plane).normal, transformVector(rotationMatrix(move.r), [0, 0, 1]), 'plane normal turns', 1e-9);
  }
  assert.equal(sketchMoveProblem(sketch), '');
  assert.match(sketchMoveProblem({ ...sketch, projections: [{ id: 'x' }] }), /projected/);
  assert.match(sketchMoveProblem(null), /no longer exists/);
});

test('the Move session describes each type and restores every option on re-edit', () => {
  const base = { bodies: ['f1'], pivot: [5, 5, 5] };
  const free = { ...newMoveSession(), phase: 'edit', texts: { tx: '10', ty: '0', tz: '0', rx: '0', ry: '0', rz: '90' } };
  assert.deepEqual(moveFeature(free, base, 'f3'), { id: 'f3', type: 'move', bodies: ['f1'], t: [10, 0, 0], r: [0, 0, 90], pivot: [5, 5, 5] }, 'a free move is stored exactly as before');
  const rotate = { ...newMoveSession('rotate'), phase: 'edit', axis: { kind: 'axis', axis: 'z' }, angleText: '30', copy: true };
  const rotated = moveFeature(rotate, base, 'f3');
  assert.equal(rotated.moveType, 'rotate');
  assert.equal(rotated.copy, true);
  near(rotated.r, [0, 0, 30], 'about Z');
  const point = { ...newMoveSession('point'), phase: 'edit', from: vertex([0, 0, 0]) };
  assert.match(missingReference(point), /target/);
  assert.deepEqual(moveFeature(point, base, 'f3').t, [0, 0, 0], 'incomplete: identity');
  point.to = vertex([1, 2, 3], 'f2');
  assert.equal(missingReference(point), null);
  const made = moveFeature(point, base, 'f3');
  near(made.t, [1, 2, 3], 'point to point');
  const position = { ...newMoveSession('position'), phase: 'edit', from: vertex([1, 1, 1]), positionMode: 'absolute', positionTexts: { px: '0', py: '0', pz: '0' } };
  const placed = moveFeature(position, base, 'f3');
  near(placed.t, [-1, -1, -1], 'absolute position');
  assert.equal(placed.positionMode, 'absolute');
  const restored = sessionFromFeature(placed);
  assert.deepEqual([restored.type, restored.positionMode, restored.positionTexts], ['position', 'absolute', { px: '0', py: '0', pz: '0' }]);
  const components = moveFeature({ ...newMoveSession('free', 'components'), components: ['component-1'], phase: 'edit' }, base, 'f3');
  assert.deepEqual(components.components, ['component-1']);
  const sketches = moveFeature({ ...newMoveSession('free', 'sketches'), sketches: ['f2'], copy: true, phase: 'edit' }, base, 'f3');
  assert.deepEqual([sketches.bodies, sketches.sketches, sketches.copy], [[], ['f2'], undefined], 'sketches are never copied');
  assert.equal(sessionFromFeature(components).objectType, 'components');
  assert.equal(sessionFromFeature(sketches).objectType, 'sketches');
  assert.equal(sessionFromFeature(rotated).angleText, '30');
});

test('picked references come from the kernel topology records (indices, ends, circles)', () => {
  const line = { body: 'f1', index: 4, n: 12, a: [0, 0, 0], b: [10, 0, 0], m: [5, 0, 0], sa: false, line: true };
  assert.deepEqual(vertexRef(line, [0, 0, 0]), { kind: 'vertex', body: 'f1', edge: 4, end: 'end', n: 12, at: [0, 0, 0] }, 'a is the end when the edge starts at b');
  assert.equal(vertexRef(line, [10, 0, 0]).end, 'start');
  assert.deepEqual(edgeLineRef(line).at, { point: [5, 0, 0], dir: [-10, 0, 0] }, 'start to end');
  const circle = { body: 'f1', index: 1, n: 3, a: [5, 0, 0], b: [5, 0, 0], m: [-5, 0, 0], sa: true, circle: { center: [0, 0, 0], axis: [0, 0, 1], radius: 5 } };
  assert.deepEqual(edgeLineRef(circle).at, { point: [0, 0, 0], dir: [0, 0, 1] });
  const points = pointCandidates({ selectionEdges: [line, circle] });
  assert.deepEqual(points.map((item) => item.ref.kind).sort(), ['center', 'midpoint', 'vertex', 'vertex', 'vertex']);
  const flat = faceRefOf({ faces: [] }, { body: 'f1', index: 2, faceCount: 6, center: [5, 5, 10], plane: { axis: 'z', sign: 1, offset: 10 } });
  assert.deepEqual(flat, { kind: 'face', body: 'f1', face: 2, n: 6, at: { origin: [5, 5, 10], normal: [0, 0, 1] } });
  assert.equal(faceRefOf({ faces: [] }, { body: 'f1', index: 2, center: [0, 0, 0], plane: null }), null, 'a curved face is not a plane');
});

test('Align is a rigid move that the client and the kernel make with the same function', () => {
  const move = alignMove(refGeometry(face([0, 0, 10], [0, 0, 1])), refGeometry(face([30, 0, 0], [-1, 0, 0], 'f2')), {});
  near(transformVector(rotationMatrix(move.r), [0, 0, 1]), [1, 0, 0], 'From normal turns opposite the To normal', 1e-9);
});
