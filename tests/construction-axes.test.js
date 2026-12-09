import assert from 'node:assert/strict';
import { test } from 'node:test';
import { describeFeature, featureEqual, featureName, resolveFeatures, validateFeature } from '../src/document.js';
import { frameOf } from '../src/frames.js';
import { timelinePlan, deletionImpact } from '../src/timeline.js';
import { AXIS_METHODS, AXIS_POINT_SPECS, POINT_METHODS, axisSegment } from '../src/construction-axes.js';
import { curveFromSamples, surfaceReference } from '../src/construction.js';
import { createConstructionTool } from '../src/construction-tool.js';

// Construction axes and points: every method resolved from its references with exact coordinates, following an upstream edit,
// and a readable error (a repairable timeline error) when a reference disappears.
const box = (id = 'f1', rest = {}) => ({ id, type: 'box', operation: 'new', placement: { origin: 'XY' }, u: 0, v: 0, length: 40, width: 30, height: 20, ...rest });
const cylinder = (id = 'f1', rest = {}) => ({ id, type: 'cylinder', operation: 'new', placement: { origin: 'XY' }, u: 10, v: 5, diameter: 20, height: 30, ...rest });
const sphere = (id = 'f1', rest = {}) => ({ id, type: 'sphere', operation: 'new', placement: { origin: 'XY' }, u: 3, v: -4, diameter: 12, ...rest });
const torus = (id = 'f1', rest = {}) => ({ id, type: 'torus', operation: 'new', placement: { origin: 'XZ' }, u: 2, v: 7, diameter: 40, tube: 6, position: 'inside', ...rest });
const plane = (id, method, rest) => ({ id, type: 'plane', method, ...rest });
const offset = (id, support, distance) => plane(id, 'offset', { support, distance });
const axis = (id, method, rest) => ({ id, type: 'axis', method, ...rest });
const point = (id, method, rest) => ({ id, type: 'point', method, ...rest });
const edge = (feature, a, b) => ({ edge: { feature, faces: [a, b].sort() } });
const vertex = (feature, ...faces) => ({ vertex: { feature, faces: [...faces].sort() } });
const sketch = (id, rest = {}) => ({
  id, type: 'sketch', placement: { origin: 'XY' }, constraints: [], next: 20,
  points: [{ id: 'p1', u: 0, v: 0 }, { id: 'p2', u: 10, v: 0 }, { id: 'p3', u: 20, v: 5 }, { id: 'p4', u: 25, v: 5 }, { id: 'p5', u: 30, v: 5 }],
  entities: [
    { id: 'e1', kind: 'line', a: 'p1', b: 'p2', construction: false },
    { id: 'e2', kind: 'circle', c: 'p3', r: 4, construction: false },
    { id: 'e3', kind: 'arc', c: 'p3', s: 'p4', e: 'p5', ccw: true, construction: false },
    { id: 'e4', kind: 'point', p: 'p5', construction: false },
  ],
  ...rest,
});
const last = (features) => resolveFeatures(features).at(-1);
const near = (actual, expected, message = '', tolerance = 1e-9) => assert.ok(actual.length === expected.length && actual.every((value, i) => Math.abs(value - expected[i]) <= tolerance),
  `${message} ${JSON.stringify(actual)} vs ${JSON.stringify(expected)}`);
const lineOf = (features) => last(features).line;
const xyzOf = (features) => last(features).xyz;
const errorOf = (features) => timelinePlan(features, features.length).states.at(-1).error;

test('every Construct axis and point method has a panel spec and validates', () => {
  assert.deepEqual(AXIS_METHODS, ['axisCylinder', 'axisNormalAt', 'axisTwoPlanes', 'axisTwoPoints', 'axisEdge', 'axisFacePoint']);
  assert.deepEqual(POINT_METHODS, ['pointVertex', 'pointTwoEdges', 'pointThreePlanes', 'pointCenter', 'pointEdgePlane', 'pointPath']);
  for (const method of [...AXIS_METHODS, ...POINT_METHODS]) assert.ok(AXIS_POINT_SPECS[method].slots.length >= 1, method);
  assert.throws(() => validateFeature(axis('f1', 'nonsense', {})), /Unknown construction axis method/);
  assert.throws(() => validateFeature(point('f1', 'pointPath', { path: edge('f0', '+x', '+y'), along: 'fraction', position: 1.5 })), /between 0 and 1/);
  assert.throws(() => validateFeature(point('f1', 'pointPath', { path: edge('f0', '+x', '+y'), along: 'distance', distance: -1 })), /negative/);
  assert.throws(() => validateFeature(axis('f1', 'axisTwoPlanes', { a: { origin: 'XY' } })), /two planes/);
});

test('Axis Through Cylinder/Cone/Torus: a primitive cylinder, a torus and a fixed cone face; follows an edit; missing is an error', () => {
  const made = axis('f2', 'axisCylinder', { surface: { feature: 'f1' } });
  const resolved = last([cylinder(), made]);
  near(resolved.line.point, [10, 5, 0]);
  near(resolved.line.dir, [0, 0, 1]);
  near(resolved.extent.b, [10, 5, 30], 'drawn along the cylinder height');
  near(lineOf([cylinder('f1', { u: -7, v: 2, height: 15 }), made]).point, [-7, 2, 0], 'follows the moved cylinder');
  // Torus on XZ: centre (2, 0, 7) in world, axis along the XZ normal (0, -1, 0).
  const t = lineOf([torus(), axis('f2', 'axisCylinder', { surface: { feature: 'f1' } })]);
  near(t.point, [2, 0, 7]);
  near(t.dir, [0, -1, 0]);
  const cone = lineOf([axis('f1', 'axisCylinder', { surface: { surface: { kind: 'cone', point: [1, 2, 3], dir: [0, 3, 4] } } })]);
  near(cone.point, [1, 2, 3]);
  near(cone.dir, [0, 0.6, 0.8]);
  assert.match(errorOf([made]), /no longer exists|repair/i, 'the cylinder is gone');
  assert.throws(() => resolveFeatures([box(), made]), /not a cylinder, cone or torus/);
});

test('Axis Perpendicular at Point: a point clicked on a flat face rides with the face', () => {
  const made = axis('f2', 'axisNormalAt', { support: { plane: { face: { feature: 'f1', normal: '+z' } }, at: [12, 7] } });
  near(lineOf([box(), made]).point, [12, 7, 20]);
  near(lineOf([box(), made]).dir, [0, 0, 1]);
  near(lineOf([box('f1', { height: 35 }), made]).point, [12, 7, 35], 'the top face moved up');
  const side = lineOf([axis('f1', 'axisNormalAt', { support: { plane: { origin: 'YZ' }, at: [3, 4] } })]);
  near(side.point, [0, 3, 4]);
  near(side.dir, [1, 0, 0]);
});

test('Axis Through Two Planes: the line both planes contain; parallel planes are refused', () => {
  const xyXz = lineOf([axis('f1', 'axisTwoPlanes', { a: { origin: 'XY' }, b: { origin: 'XZ' } })]);
  near(xyXz.point, [0, 0, 0]);
  near(xyXz.dir, [1, 0, 0]);
  const features = [offset('f1', { origin: 'XY' }, 5), offset('f2', { origin: 'YZ' }, 2), axis('f3', 'axisTwoPlanes', { a: { construction: 'f1' }, b: { construction: 'f2' } })];
  near(lineOf(features).point, [2, 0, 5]);
  near(lineOf(features).dir, [0, 1, 0]);
  features[0] = offset('f1', { origin: 'XY' }, 9);
  near(lineOf(features).point, [2, 0, 9], 'follows the offset plane');
  assert.throws(() => resolveFeatures([offset('f1', { origin: 'XY' }, 5), axis('f2', 'axisTwoPlanes', { a: { origin: 'XY' }, b: { construction: 'f1' } })]), /parallel/);
});

test('Axis Through Two Points and Axis Through Edge follow the box; coincident points are refused', () => {
  const through = axis('f2', 'axisTwoPoints', { a: vertex('f1', '-x', '-y', '-z'), b: vertex('f1', '+x', '+y', '+z') });
  const resolved = last([box(), through]);
  near(resolved.line.point, [0, 0, 0]);
  const length = Math.hypot(40, 30, 20);
  near(resolved.line.dir, [40 / length, 30 / length, 20 / length]);
  near(last([box('f1', { length: 10 }), through]).extent.b, [10, 30, 20]);
  assert.throws(() => resolveFeatures([box(), axis('f2', 'axisTwoPoints', { a: vertex('f1', '-x', '-y', '-z'), b: { point: 'origin' } })]), /coincide/);
  const along = axis('f2', 'axisEdge', { edge: edge('f1', '+x', '+y') });
  near(lineOf([box(), along]).point, [40, 30, 0]);
  near(lineOf([box(), along]).dir, [0, 0, 1]);
  near(lineOf([box('f1', { length: 55 }), along]).point, [55, 30, 0], 'the edge moved with the box length');
  near(lineOf([sketch('f1'), axis('f2', 'axisEdge', { edge: { sketchLine: { sketch: 'f1', entity: 'e1' } } })]).dir, [1, 0, 0], 'a sketch line');
});

test('Axis Perpendicular to Face at Point: through a point along the face normal', () => {
  const made = axis('f2', 'axisFacePoint', { face: { face: { feature: 'f1', normal: '+x' } }, point: vertex('f1', '+x', '+y', '+z') });
  near(lineOf([box(), made]).point, [40, 30, 20]);
  near(lineOf([box(), made]).dir, [1, 0, 0]);
});

test('Point at Vertex, Point Through Two Edges and Point Through Three Planes', () => {
  near(xyzOf([box(), point('f2', 'pointVertex', { vertex: vertex('f1', '+x', '+y', '+z') })]), [40, 30, 20]);
  near(xyzOf([sketch('f1'), point('f2', 'pointVertex', { vertex: { sketchPoint: { sketch: 'f1', point: 'p3' } } })]), [20, 5, 0], 'a sketch point');
  const corner = point('f2', 'pointTwoEdges', { a: edge('f1', '+x', '+y'), b: edge('f1', '+x', '+z') });
  near(xyzOf([box(), corner]), [40, 30, 20]);
  near(xyzOf([box('f1', { height: 7 }), corner]), [40, 30, 7], 'follows');
  assert.throws(() => resolveFeatures([box(), point('f2', 'pointTwoEdges', { a: edge('f1', '+x', '+y'), b: edge('f1', '-x', '-y') })]), /parallel/);
  assert.throws(() => resolveFeatures([box(), point('f2', 'pointTwoEdges', { a: edge('f1', '+x', '+y'), b: edge('f1', '-x', '+z') })]), /skew/);
  near(xyzOf([point('f1', 'pointTwoEdges', { a: { axis: 'x' }, b: { axis: 'z' } })]), [0, 0, 0]);
  const three = [offset('f1', { origin: 'YZ' }, 2), offset('f2', { origin: 'XZ' }, 3), offset('f3', { origin: 'XY' }, 4),
    point('f4', 'pointThreePlanes', { a: { construction: 'f1' }, b: { construction: 'f2' }, c: { construction: 'f3' } })];
  near(xyzOf(three), [2, -3, 4], 'XZ offsets run along its -Y normal');
  assert.throws(() => resolveFeatures([offset('f1', { origin: 'XY' }, 4), point('f2', 'pointThreePlanes', { a: { origin: 'XY' }, b: { construction: 'f1' }, c: { origin: 'YZ' } })]), /single point/);
});

test('Point at Center of Circle/Sphere/Torus: cylinder caps, sketch circles and arcs, spheres, tori and fixed circular edges', () => {
  near(xyzOf([cylinder(), point('f2', 'pointCenter', { center: { circle: { feature: 'f1', cap: '+z' } } })]), [10, 5, 30]);
  near(xyzOf([cylinder('f1', { height: 4 }), point('f2', 'pointCenter', { center: { circle: { feature: 'f1', cap: '+z' } } })]), [10, 5, 4], 'follows the height');
  near(xyzOf([sphere(), point('f2', 'pointCenter', { center: { feature: 'f1' } })]), [3, -4, 0]);
  near(xyzOf([torus(), point('f2', 'pointCenter', { center: { feature: 'f1' } })]), [2, 0, 7]);
  near(xyzOf([sketch('f1'), point('f2', 'pointCenter', { center: { sketchCurve: { sketch: 'f1', entity: 'e3' } } })]), [20, 5, 0]);
  assert.throws(() => resolveFeatures([sketch('f1'), point('f2', 'pointCenter', { center: { sketchCurve: { sketch: 'f1', entity: 'e1' } } })]), /no centre/);
  const samples = Array.from({ length: 49 }, (_, i) => { const a = i / 48 * 2 * Math.PI; return [1 + 5 * Math.cos(a), 2, 3 + 5 * Math.sin(a)]; }).flat();
  const circle = curveFromSamples(samples, 'f9');
  near(circle.curve.center, [1, 2, 3], 'circumcentre of the sampled edge', 1e-9);
  assert.equal(circle.curve.kind, 'circle');
  assert.equal(circle.curve.body, 'f9');
  assert.equal(curveFromSamples([0, 0, 0, 1, 0, 0, 2, 0.1, 0, 3, 0, 0], null), null, 'not a circle');
});

test('Point at Edge and Plane and Point Along Path (fraction and distance, lines, arcs, circles and sketch curves)', () => {
  near(xyzOf([offset('f1', { origin: 'XY' }, 7), point('f2', 'pointEdgePlane', { edge: { axis: 'z' }, plane: { construction: 'f1' } })]), [0, 0, 7]);
  assert.throws(() => resolveFeatures([point('f1', 'pointEdgePlane', { edge: { axis: 'x' }, plane: { origin: 'XY' } })]), /parallel/);
  const along = (rest) => point('f2', 'pointPath', { path: edge('f1', '-y', '-z'), along: 'fraction', position: 0.25, ...rest });
  near(xyzOf([box(), along()]), [10, 0, 0]);
  near(xyzOf([box(), along({ along: 'distance', position: undefined, distance: 30 })].map((f) => JSON.parse(JSON.stringify(f)))), [30, 0, 0]);
  assert.throws(() => resolveFeatures([box(), JSON.parse(JSON.stringify(along({ along: 'distance', position: undefined, distance: 41 })))]), /longer than the path \(40 mm\)/);
  near(xyzOf([box('f1', { length: 100 }), along()]), [25, 0, 0], 'a quarter of the longer edge');
  const arc = point('f2', 'pointPath', { path: { sketchCurve: { sketch: 'f1', entity: 'e3' } }, along: 'fraction', position: 0.5 });
  // A quarter arc counter-clockwise from (25, 5) to (20, 10) about (20, 5).
  const s = sketch('f1', { points: [{ id: 'p3', u: 20, v: 5 }, { id: 'p4', u: 25, v: 5 }, { id: 'p5', u: 20, v: 10 }, { id: 'p1', u: 0, v: 0 }, { id: 'p2', u: 10, v: 0 }] });
  near(xyzOf([s, arc]), [20 + 5 * Math.SQRT1_2, 5 + 5 * Math.SQRT1_2, 0], 'halfway round a quarter arc', 1e-9);
  const lengthAlong = point('f2', 'pointPath', { path: { sketchCurve: { sketch: 'f1', entity: 'e2' } }, along: 'distance', distance: Math.PI * 4 });
  near(xyzOf([s, lengthAlong]), [16, 5, 0], 'half the circumference of a circle starting on its local X axis', 1e-9);
  const fixed = point('f1', 'pointPath', { path: { curve: { kind: 'arc', center: [0, 0, 0], normal: [0, 0, 1], radius: 2, start: [2, 0, 0], sweep: Math.PI / 2 } }, along: 'fraction', position: 1 });
  near(xyzOf([fixed]), [0, 2, 0], 'a fixed quarter arc', 1e-12);
  // A spline: both ends exact, the middle by arc length (symmetric fit points give the symmetric middle).
  const spline = { id: 'f1', type: 'sketch', placement: { origin: 'XY' }, constraints: [], next: 9,
    points: [{ id: 'a', u: 0, v: 0 }, { id: 'b', u: 5, v: 4 }, { id: 'c', u: 10, v: 0 }], entities: [{ id: 's', kind: 'spline', points: ['a', 'b', 'c'], construction: false }] };
  const end = (position) => xyzOf([spline, point('f2', 'pointPath', { path: { sketchCurve: { sketch: 'f1', entity: 's' } }, along: 'fraction', position })]);
  near(end(0), [0, 0, 0]);
  near(end(1), [10, 0, 0], '', 1e-12);
  near(end(0.5), [5, 4, 0], 'the symmetric middle', 1e-9);
});

test('planes take construction axes and points: Angle, Two Edges, Three Points, Perpendicular, Tangent through a point, Along Path', () => {
  const base = [offset('f1', { origin: 'XY' }, 5), offset('f2', { origin: 'YZ' }, 2), axis('f3', 'axisTwoPlanes', { a: { construction: 'f1' }, b: { construction: 'f2' } })];
  // Plane at Angle about the axis x = 2, z = 5 (along +Y): zero is the plane through the axis closest to horizontal.
  const angled = last([...base, plane('f4', 'angle', { axis: { construction: 'f3' }, angle: 90 })]).plane;
  const { normal } = frameOf(angled);
  near(normal.map((value) => Math.abs(value)), [1, 0, 0], 'a quarter turn from horizontal is vertical');
  assert.equal(Math.abs(frameOf(angled).offset), 2);
  const three = last([box(), point('f2', 'pointVertex', { vertex: vertex('f1', '+x', '+y', '+z') }), point('f3', 'pointVertex', { vertex: vertex('f1', '+x', '-y', '+z') }),
    plane('f4', 'threePoints', { points: [{ construction: 'f2' }, { construction: 'f3' }, vertex('f1', '+x', '-y', '-z')] })]).plane;
  near(frameOf(three).normal.map(Math.abs), [1, 0, 0]);
  assert.equal(frameOf(three).offset * frameOf(three).normal[0], 40, 'the plane of the +X face');
  const two = last([axis('f1', 'axisTwoPlanes', { a: { origin: 'XY' }, b: { origin: 'XZ' } }), axis('f2', 'axisTwoPlanes', { a: { origin: 'XY' }, b: { origin: 'YZ' } }),
    plane('f3', 'twoEdges', { a: { construction: 'f1' }, b: { construction: 'f2' } })]).plane;
  near(frameOf(two).normal.map(Math.abs), [0, 0, 1], 'X and Y axes span the XY plane');
  const square = last([...base, plane('f4', 'perpendicular', { support: { origin: 'XY' }, axis: { construction: 'f3' } })]).plane;
  near(frameOf(square).normal.map(Math.abs), [1, 0, 0]);
  // Tangent through a point: the plane touches the cylinder (axis (10, 5), radius 10) on the side of the point.
  const touching = last([cylinder(), point('f2', 'pointVertex', { vertex: { xyz: [10, 40, 3] } }), plane('f3', 'tangent', { cylinder: { feature: 'f1' }, point: { construction: 'f2' }, angle: 0 })]).plane;
  near(frameOf(touching).normal, [0, 1, 0]);
  assert.equal(frameOf(touching).offset, 15);
  const pathPlane = last([sketch('f1'), plane('f2', 'path', { path: { sketchCurve: { sketch: 'f1', entity: 'e1' } }, position: 30 })]).plane;
  near(frameOf(pathPlane).normal, [1, 0, 0]);
  assert.equal(frameOf(pathPlane).offset, 3);
  // A plane through a construction axis follows it, and loses it visibly when it is deleted.
  const chain = [...base, plane('f4', 'angle', { axis: { construction: 'f3' }, angle: 0 })];
  assert.match(errorOf(chain.filter((f) => f.id !== 'f3')), /no longer exists|repair/i);
  assert.throws(() => resolveFeatures([offset('f1', { origin: 'XY' }, 1), plane('f2', 'angle', { axis: { construction: 'f1' }, angle: 0 })]), /not a construction axis/);
});

test('deleting a reference lists the axis and the points that depend on it, and the timeline marks them for repair', () => {
  const features = [box(), axis('f2', 'axisEdge', { edge: edge('f1', '+x', '+y') }), offset('f3', { origin: 'XY' }, 10), point('f4', 'pointEdgePlane', { edge: { construction: 'f2' }, plane: { construction: 'f3' } })];
  near(xyzOf(features), [40, 30, 10]);
  assert.deepEqual(deletionImpact(features, 0).dependents.map(({ feature }) => feature.id), ['f2', 'f4']);
  const plan = timelinePlan(features.slice(1), 3);
  assert.deepEqual(plan.states.map(({ status }) => status), ['error', 'active', 'error']);
  assert.match(plan.states[0].error, /f1/);
});

test('names, descriptions and equality ignore the resolved geometry', () => {
  const features = [box(), axis('f2', 'axisEdge', { edge: edge('f1', '+x', '+y') }), point('f3', 'pointVertex', { vertex: { point: 'origin' } }), axis('f4', 'axisTwoPlanes', { a: { origin: 'XY' }, b: { origin: 'XZ' } })];
  assert.deepEqual(['f2', 'f3', 'f4'].map((id) => featureName(features, id)), ['Axis 1', 'Point 1', 'Axis 2']);
  assert.equal(describeFeature(features[1]), 'Axis · Through edge');
  assert.equal(describeFeature(point('f5', 'pointPath', { path: edge('f1', '+x', '+y'), along: 'distance', distance: 2.5 })), 'Point · Along path 2.5 mm');
  const resolved = resolveFeatures(features);
  assert.ok(featureEqual(resolved[1], features[1]));
  assert.ok(!featureEqual(features[1], { ...features[1], edge: edge('f1', '-x', '+y') }));
  const segment = axisSegment(resolved[3], [10, 50, 3], 20);
  near(segment[0], [0, 0, 0]);
  near(segment[1], [20, 0, 0]);
});

test('the Construct tool makes axes and points: slots, any-order picks, Point Along Path switching to a distance', () => {
  const tool = createConstructionTool();
  assert.equal(tool.start('pointPath'), true);
  assert.equal(tool.state.result, 'point');
  assert.equal(tool.state.valueSpec.key, 'position');
  assert.equal(tool.state.value, '0.5');
  assert.equal(tool.pick('path', edge('f1', '+x', '+y')), true);
  assert.deepEqual(tool.toFeature('f2'), { id: 'f2', type: 'point', method: 'pointPath', path: edge('f1', '+x', '+y'), along: 'fraction', position: 0.5 });
  assert.equal(tool.setOption('distance'), true);
  tool.setValue('12');
  assert.deepEqual(tool.toFeature('f2'), { id: 'f2', type: 'point', method: 'pointPath', path: edge('f1', '+x', '+y'), along: 'distance', distance: 12 });
  tool.start('axisFacePoint');
  assert.equal(tool.pick('point', { construction: 'f7' }), true, 'the point first, though the face slot is active');
  assert.equal(tool.state.complete, false);
  assert.equal(tool.pick('plane', { origin: 'XY' }), true);
  assert.deepEqual(tool.toFeature('f8'), { id: 'f8', type: 'axis', method: 'axisFacePoint', face: { origin: 'XY' }, point: { construction: 'f7' } });
  assert.equal(tool.load(point('f3', 'pointPath', { path: edge('f1', '+x', '+y'), along: 'distance', distance: 3 }), 2), true);
  assert.equal(tool.state.option, 'distance');
  assert.equal(tool.state.value, '3');
  assert.equal(tool.setMethod('axisEdge'), false, 'the method is fixed while re-editing');
  tool.start('axisNormalAt');
  assert.equal(tool.pick('facepoint', { plane: { origin: 'XY' }, at: [1, 2] }), true);
  assert.equal(tool.pick('facepoint', { plane: { origin: 'XY' } }), false, 'a face point needs its position');
});

test('surface references: an unmoved primitive is symbolic, anything else a fixed snapshot naming its body', () => {
  const resolved = resolveFeatures([cylinder(), sphere('f2', { u: 50 })]);
  assert.deepEqual(surfaceReference({ body: 'f1', moved: false, axis: { kind: 'cylinder', point: [10, 5, 30], dir: [0, 0, -1], xdir: [1, 0, 0], radius: 10 } }, resolved), { feature: 'f1' });
  assert.deepEqual(surfaceReference({ body: 'f2', moved: false, axis: { kind: 'sphere', point: [50, -4, 0], dir: [0, 0, 1], xdir: [1, 0, 0], radius: 6 } }, resolved), { feature: 'f2' });
  const moved = surfaceReference({ body: 'f1', moved: true, axis: { kind: 'cylinder', point: [10, 5, 30], dir: [0, 0, -1], xdir: [1, 0, 0], radius: 10 } }, resolved);
  assert.deepEqual(moved, { surface: { kind: 'cylinder', point: [10, 5, 30], dir: [0, 0, -1], xdir: [1, 0, 0], radius: 10, body: 'f1' } });
  assert.equal(surfaceReference({ body: 'f1', axis: null }, resolved), null);
});
