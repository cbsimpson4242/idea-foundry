import assert from 'node:assert/strict';
import { test } from 'node:test';
import { frameOf, samePlane } from '../src/frames.js';
import { describeFeature, featureEqual, featureName, matchFaceRef, resolveFeatures, validateFeature } from '../src/document.js';
import { METHOD_SPECS, CONSTRUCTION_METHODS, boxEdges, boxVertices, circleReference, cylinderReference, edgeReference, referencesOf, vertexReference } from '../src/construction.js';

// Construction planes are reference geometry: they resolve to a concrete frame, are never bodies,
// and stay symbolic (faces, edges, vertices and planes are named, not frozen).
const box = (id = 'f1', rest = {}) => ({ id, type: 'box', operation: 'new', placement: { origin: 'XY' }, u: 0, v: 0, length: 40, width: 30, height: 20, ...rest });
const cylinder = (id = 'f1', rest = {}) => ({ id, type: 'cylinder', operation: 'new', placement: { origin: 'XY' }, u: 10, v: 5, diameter: 20, height: 30, ...rest });
const plane = (id, method, rest) => ({ id, type: 'plane', method, ...rest });
const offset = (id, support, distance) => plane(id, 'offset', { support, distance });
const edge = (feature, a, b) => ({ edge: { feature, faces: [a, b].sort() } });
const vertex = (feature, ...faces) => ({ vertex: { feature, faces: [...faces].sort() } });
const at = (features, index = features.length - 1) => resolveFeatures(features)[index].plane;
const near = (actual, expected, message = '') => assert.ok(actual.length === expected.length && actual.every((value, axis) => Math.abs(value - expected[axis]) < 1e-6), `${message} ${JSON.stringify(actual)} vs ${JSON.stringify(expected)}`);
const normalOf = (features) => frameOf(at(features)).normal;
// Signed distance of a world point from the resolved plane.
const heightOf = (features, point) => { const { normal, origin } = frameOf(at(features)); return normal.reduce((sum, value, axis) => sum + value * (point[axis] - origin[axis]), 0); };
const FACE_OFFSET = { origin: 'XY' };

test('offset plane from an origin plane: signed distance, zero and chained offsets', () => {
  assert.deepEqual(at([offset('f1', { origin: 'XY' }, 15)]), { axis: 'z', sign: 1, offset: 15 });
  assert.deepEqual(at([offset('f1', { origin: 'XY' }, -4)]), { axis: 'z', sign: 1, offset: -4 });
  assert.equal(samePlane(at([offset('f1', { origin: 'XZ' }, 0)]), 'XZ'), true, 'zero distance is the support itself');
  assert.deepEqual(normalOf([offset('f1', { origin: 'XZ' }, 3)]), [0, -1, 0], 'XZ offsets move along its -Y normal');
  assert.deepEqual(at([offset('f1', FACE_OFFSET, 10), offset('f2', { construction: 'f1' }, 2.5), offset('f3', { construction: 'f2' }, -12.5)]), { axis: 'z', sign: 1, offset: 0 }, 'planes chain');
});

test('offset plane from a body face follows the face, and an edit of the body replays the plane', () => {
  const top = offset('f2', { face: { feature: 'f1', normal: '+z' } }, 5);
  assert.deepEqual(at([box(), top]), { axis: 'z', sign: 1, offset: 25 });
  assert.deepEqual(at([box('f1', { height: 33 }), top]), { axis: 'z', sign: 1, offset: 38 });
  assert.deepEqual(at([box(), offset('f2', { face: { feature: 'f1', normal: '+x' } }, -10)]), { axis: 'x', sign: 1, offset: 30 });
});

test('a primitive can be placed on a construction plane, and follows an edit of that plane', () => {
  const sketch = (id = 'f2') => box(id, { placement: { construction: 'f1' }, length: 4, width: 4, height: 4 });
  assert.deepEqual(resolveFeatures([offset('f1', { origin: 'XY' }, 12), sketch()])[1].plane, { axis: 'z', sign: 1, offset: 12 });
  assert.deepEqual(resolveFeatures([offset('f1', { origin: 'XY' }, 30), sketch()])[1].plane, { axis: 'z', sign: 1, offset: 30 });
  const angled = resolveFeatures([plane('f1', 'angle', { axis: { axis: 'x' }, angle: 45 }), cylinder('f2', { placement: { construction: 'f1' } })]);
  near(frameOf(angled[1].plane).normal, [0, -Math.SQRT1_2, Math.SQRT1_2], 'cylinder sits on the angled plane');
});

test('plane at angle about an origin axis: default reference, signed angle, 0 and 90 degrees', () => {
  assert.equal(samePlane(at([plane('f1', 'angle', { axis: { axis: 'x' }, angle: 0 })]), 'XY'), true);
  assert.equal(samePlane(at([plane('f1', 'angle', { axis: { axis: 'x' }, angle: 90 })]), 'XZ'), true);
  near(normalOf([plane('f1', 'angle', { axis: { axis: 'x' }, angle: 45 })]), [0, -Math.SQRT1_2, Math.SQRT1_2]);
  near(normalOf([plane('f1', 'angle', { axis: { axis: 'x' }, angle: -45 })]), [0, Math.SQRT1_2, Math.SQRT1_2]);
  near(normalOf([plane('f1', 'angle', { axis: { axis: 'y' }, angle: 30 })]), [Math.sin(Math.PI / 6), 0, Math.cos(Math.PI / 6)]);
  near([heightOf([plane('f1', 'angle', { axis: { axis: 'y' }, angle: 30 })], [0, 7, 0])], [0], 'the plane contains its axis');
});

test('plane at angle about a body edge passes through that edge, from an explicit reference plane', () => {
  // The top-back edge of the box: y = 30, z = 20, running along X.
  const top = edge('f1', '+y', '+z');
  const vertical = plane('f2', 'angle', { axis: top, angle: 90 });
  const resolved = at([box(), vertical]);
  near(frameOf(resolved).normal.map(Math.abs), [0, 1, 0], '90 degrees from the horizontal is a vertical plane at y = 30');
  assert.equal(Math.abs(frameOf(resolved).origin[1]), 30);
  const diagonal = [box(), plane('f2', 'angle', { axis: top, angle: 45, support: { face: { feature: 'f1', normal: '+z' } } })];
  near([heightOf(diagonal, [5, 30, 20]), heightOf(diagonal, [33, 30, 20])], [0, 0], 'contains the edge');
  assert.ok(Math.abs(heightOf(diagonal, [5, 0, 20])) > 1, 'tilted away from the top face');
  assert.throws(() => at([box(), plane('f2', 'angle', { axis: top, angle: 10, support: { face: { feature: 'f1', normal: '-z' } } })]), /contain/, 'a reference plane that does not hold the edge is refused');
});

test('midplane between parallel faces/planes is halfway; coincident planes are refused; non-parallel planes get the bisector', () => {
  assert.deepEqual(at([box(), plane('f2', 'midplane', { a: { face: { feature: 'f1', normal: '-x' } }, b: { face: { feature: 'f1', normal: '+x' } } })]).offset, 20);
  assert.deepEqual(at([offset('f1', { origin: 'XY' }, 10), plane('f2', 'midplane', { a: { origin: 'XY' }, b: { construction: 'f1' } })]), { axis: 'z', sign: 1, offset: 5 });
  assert.throws(() => at([plane('f1', 'midplane', { a: { origin: 'XY' }, b: { origin: 'XY' } })]), /coincide/);
  const bisector = [plane('f1', 'midplane', { a: { origin: 'XY' }, b: { origin: 'XZ' } })];
  near(normalOf(bisector), [0, Math.SQRT1_2, Math.SQRT1_2]);
  near([heightOf(bisector, [3, 1, -1]), heightOf(bisector, [-9, -2, 2]), heightOf(bisector, [0, 0, 0])], [0, 0, 0], 'equidistant from both planes');
  // Two tilted planes (angled construction planes) also have a well-defined bisector.
  const tilted = [plane('f1', 'angle', { axis: { axis: 'x' }, angle: 30 }), plane('f2', 'angle', { axis: { axis: 'x' }, angle: 70 }), plane('f3', 'midplane', { a: { construction: 'f1' }, b: { construction: 'f2' } })];
  const [first, second, third] = resolveFeatures(tilted).map((feature) => frameOf(feature.plane).normal);
  const difference = first.map((value, axis) => value - second[axis]);
  near(third, difference.map((value) => value / Math.hypot(...difference)), 'bisector normal is the normalised difference of the plane normals');
  near([heightOf(tilted, [4, 0, 0])], [0], 'the shared axis lies on the bisector');
});

test('plane through two coplanar edges: parallel and intersecting; skew and collinear are refused', () => {
  const frontTop = edge('f1', '-y', '+z');
  const backTop = edge('f1', '+y', '+z');
  const parallel = [box(), plane('f2', 'twoEdges', { a: frontTop, b: backTop })];
  assert.equal(Math.abs(frameOf(at(parallel)).normal[2]), 1);
  assert.equal(Math.abs(frameOf(at(parallel)).origin[2]), 20);
  assert.equal(samePlane(at([plane('f1', 'twoEdges', { a: { axis: 'x' }, b: { axis: 'y' } })]), 'XY'), true, 'intersecting axes span the XY plane');
  assert.throws(() => at([plane('f1', 'twoEdges', { a: { axis: 'x' }, b: { line: { point: [0, 0, 5], dir: [0, 1, 0] } } })]), /skew|not in one plane/i);
  assert.throws(() => at([plane('f1', 'twoEdges', { a: { axis: 'x' }, b: { line: { point: [3, 0, 0], dir: [1, 0, 0] } } })]), /collinear|same line/i);
  assert.throws(() => at([box(), plane('f2', 'twoEdges', { a: frontTop, b: frontTop })]), /collinear|same line/i);
  // Diagonal pair of top edges that meet at the corner: a plane through the top face.
  assert.equal(Math.abs(frameOf(at([box(), plane('f2', 'twoEdges', { a: frontTop, b: edge('f1', '+x', '+z') })])).normal[2]), 1);
});

test('plane through three vertices; collinear and coincident points are refused', () => {
  const corner = (...faces) => vertex('f1', ...faces);
  const three = (...points) => [box(), plane('f2', 'threePoints', { points })];
  const slanted = three(corner('-x', '-y', '+z'), corner('+x', '-y', '+z'), corner('+x', '+y', '-z'));
  near([heightOf(slanted, [0, 0, 20]), heightOf(slanted, [40, 0, 20]), heightOf(slanted, [40, 30, 0])], [0, 0, 0], 'all three corners lie on the plane');
  assert.ok(Math.abs(heightOf(slanted, [0, 30, 20])) > 1);
  const bottom = at(three(corner('-x', '-y', '-z'), corner('+x', '-y', '-z'), corner('+x', '+y', '-z')));
  assert.equal(Math.abs(frameOf(bottom).normal[2]), 1);
  assert.equal(frameOf(bottom).origin[2], 0);
  assert.throws(() => at(three(corner('-x', '-y', '-z'), corner('+x', '-y', '-z'), corner('+x', '-y', '-z'))), /coincide/);
  assert.throws(() => at(three(corner('-x', '-y', '-z'), corner('+x', '-y', '-z'), { xyz: [20, 0, 0] })), /collinear/);
  const fromOrigin = at([plane('f1', 'threePoints', { points: [{ point: 'origin' }, { xyz: [10, 0, 0] }, { xyz: [0, 5, 0] }] })]);
  assert.equal(Math.abs(frameOf(fromOrigin).normal[2]), 1);
});

test('tangent plane touches a cylinder wall at the angle measured from its sketch X axis', () => {
  const tangent = (angle, rest = {}) => [cylinder(), plane('f2', 'tangent', { cylinder: { feature: 'f1' }, angle, ...rest })];
  assert.deepEqual(at(tangent(0)), { axis: 'x', sign: 1, offset: 20 });
  assert.deepEqual(at(tangent(90)), { axis: 'y', sign: 1, offset: 15 });
  assert.deepEqual(at(tangent(180)), { axis: 'x', sign: -1, offset: 0 });
  const slanted = tangent(30);
  near(frameOf(at(slanted)).normal, [Math.cos(Math.PI / 6), Math.sin(Math.PI / 6), 0]);
  near([heightOf(slanted, [10 + 10 * Math.cos(Math.PI / 6), 5 + 10 * Math.sin(Math.PI / 6), 12])], [0], 'touches the wall at 30 degrees');
  assert.throws(() => at([box(), plane('f2', 'tangent', { cylinder: { feature: 'f1' }, angle: 0 })]), /cylinder/i);
});

test('perpendicular plane holds a chosen axis and stands square to the support; ambiguous setups are refused', () => {
  assert.equal(samePlane(at([plane('f1', 'perpendicular', { support: { origin: 'XY' }, axis: { axis: 'x' } })]), 'XZ'), true);
  const top = [box(), plane('f2', 'perpendicular', { support: { face: { feature: 'f1', normal: '+z' } }, axis: edge('f1', '+y', '+z') })];
  near(frameOf(at(top)).normal.map(Math.abs), [0, 1, 0]);
  assert.equal(Math.abs(frameOf(at(top)).origin[1]), 30);
  assert.throws(() => at([plane('f1', 'perpendicular', { support: { origin: 'XY' }, axis: { axis: 'z' } })]), /perpendicular|ambiguous/i);
});

test('plane along path: straight edges by percentage, circles by arc position, out-of-range refused', () => {
  const run = edge('f1', '-y', '-z'); // bottom-front edge along X from x = 0 to x = 40
  const along = (position, path = run) => [box(), plane('f2', 'path', { path, position })];
  assert.deepEqual(at(along(50)), { axis: 'x', sign: 1, offset: 20 });
  assert.deepEqual(at(along(0)), { axis: 'x', sign: 1, offset: 0 });
  assert.deepEqual(at(along(100)), { axis: 'x', sign: 1, offset: 40 });
  assert.throws(() => at(along(101)), /between 0 and 100|position/i);
  assert.throws(() => at(along(-1)), /between 0 and 100|position/i);
  const circle = (position) => [cylinder(), plane('f2', 'path', { path: { circle: { feature: 'f1', cap: '+z' } }, position })];
  near(frameOf(at(circle(0))).normal, [0, 1, 0], 'at the start the tangent runs along +Y');
  near(frameOf(at(circle(25))).normal, [-1, 0, 0], 'a quarter of the way round');
  near([heightOf(circle(25), [10, 15, 30])], [0], 'the quarter point of the cap circle is on the plane');
});

test('dangling, forward and self references are refused with distinct messages', () => {
  assert.throws(() => at([offset('f1', { construction: 'f9' }, 1)]), /no longer exists/);
  assert.throws(() => at([offset('f1', { construction: 'f2' }, 1), offset('f2', { origin: 'XY' }, 1)]), /later|circular/i);
  assert.throws(() => at([offset('f1', { construction: 'f1' }, 1)]), /later|circular/i);
  assert.throws(() => at([box(), plane('f2', 'angle', { axis: edge('f9', '+y', '+z'), angle: 3 })]), /no longer exists/);
  assert.throws(() => at([plane('f1', 'twoEdges', { a: edge('f2', '+y', '+z'), b: { axis: 'x' } }), box('f2')]), /later|circular/i);
  assert.throws(() => at([box(), offset('f2', { face: { feature: 'f1', normal: '+z' } }, 1), box('f3', { placement: { construction: 'f4' } }), offset('f4', { origin: 'XY' }, 3)]), /later|circular/i);
});

test('construction features are validated for method, references and numbers', () => {
  const ok = offset('f1', { origin: 'XY' }, 5);
  assert.doesNotThrow(() => validateFeature(ok));
  assert.doesNotThrow(() => validateFeature({ ...ok, distance: 0 }));
  assert.throws(() => validateFeature({ ...ok, method: 'sideways' }), /method/i);
  assert.throws(() => validateFeature({ ...ok, distance: Number.NaN }), /distance/i);
  assert.throws(() => validateFeature({ ...ok, support: null }), /plane/i);
  assert.throws(() => validateFeature(plane('f1', 'angle', { axis: { axis: 'x' }, angle: Infinity })), /angle/i);
  assert.throws(() => validateFeature(plane('f1', 'angle', { angle: 20 })), /axis|line/i);
  assert.throws(() => validateFeature(plane('f1', 'threePoints', { points: [{ point: 'origin' }, { point: 'origin' }] })), /three/i);
  assert.throws(() => validateFeature(plane('f1', 'path', { path: { axis: 'x' }, position: 5 })), /path|edge/i);
  assert.throws(() => validateFeature(plane('f1', 'path', { path: edge('f1', '+y', '+z'), position: 120 })), /position/i);
  assert.throws(() => validateFeature(plane('f1', 'midplane', { a: { origin: 'XY' } })), /plane/i);
});

test('construction features have names, descriptions and equality, and are not bodies', () => {
  const features = [box(), offset('f2', { origin: 'XY' }, 12.5), plane('f3', 'angle', { axis: { axis: 'x' }, angle: 30 }), box('f4')];
  assert.equal(featureName(features, 'f2'), 'Plane 1');
  assert.equal(featureName(features, 'f3'), 'Plane 2');
  assert.equal(featureName(features, 'f4'), 'Box 2');
  assert.equal(describeFeature(features[1]), 'Plane · Offset 12.5 mm');
  assert.equal(describeFeature(features[2]), 'Plane · Angle 30°');
  assert.equal(describeFeature(plane('f9', 'midplane', { a: { origin: 'XY' }, b: { origin: 'XZ' } })), 'Plane · Midplane');
  assert.equal(featureEqual(features[1], { ...features[1] }), true);
  assert.equal(featureEqual(features[1], { ...features[1], distance: 13 }), false);
  assert.equal(featureEqual(features[1], { ...features[1], support: { origin: 'XZ' } }), false);
  assert.equal(featureEqual(features[1], features[2]), false);
  assert.equal(featureEqual(features[1], box('f2')), false);
});

test('a small angle is not snapped onto a world-aligned plane', () => {
  const tilted = at([plane('f1', 'angle', { axis: { axis: 'x' }, angle: 0.1 })]);
  assert.equal(Object.hasOwn(tilted, 'right'), true, 'a 0.1 degree plane stays a free plane');
  near(frameOf(tilted).normal, [0, -Math.sin(0.1 * Math.PI / 180), Math.cos(0.1 * Math.PI / 180)]);
});

test('a plane edit replays downstream planes and bodies, and a body edit moves planes built on its faces', () => {
  const chain = (distance, height) => [box('f1', { height }), offset('f2', { face: { feature: 'f1', normal: '+z' } }, distance),
    plane('f3', 'midplane', { a: { origin: 'XY' }, b: { construction: 'f2' } }), box('f4', { placement: { construction: 'f3' }, length: 5, width: 5, height: 5 })];
  const resolved = (features) => resolveFeatures(features);
  assert.equal(resolved(chain(5, 20))[3].plane.offset, 12.5);
  assert.equal(resolved(chain(10, 20))[3].plane.offset, 15);
  assert.equal(resolved(chain(10, 40))[3].plane.offset, 25);
});

test('edges and vertices of an axis-aligned and of a tilted box are named by the faces that bound them', () => {
  const axisBox = resolveFeatures([box()])[0];
  assert.equal(boxEdges(axisBox).length, 12);
  assert.equal(boxVertices(axisBox).length, 8);
  assert.ok(boxEdges(axisBox).every(({ faces }) => faces.length === 2));
  assert.ok(boxVertices(axisBox).every(({ faces }) => faces.length === 3));
  const tilted = resolveFeatures([plane('f0', 'angle', { axis: { axis: 'x' }, angle: 30 }), box('f1', { placement: { construction: 'f0' } })])[1];
  assert.equal(boxEdges(tilted).length, 12);
  assert.equal(new Set(boxEdges(tilted).map(({ faces }) => faces.join('|'))).size, 12, 'every edge has a distinct face pair');
  assert.deepEqual(new Set(boxEdges(tilted).flatMap(({ faces }) => faces)), new Set(['+r', '-r', '+u', '-u', '+n', '-n']));
});

test('picked geometry becomes a symbolic reference when an unmoved box owns it, and a fixed one otherwise', () => {
  const resolved = resolveFeatures([box(), cylinder('f2', { u: 100 })]);
  const top = { a: [0, 30, 20], b: [40, 30, 20] };
  assert.deepEqual(edgeReference(top.a, top.b, resolved), { edge: { feature: 'f1', faces: ['+y', '+z'].sort() } });
  assert.deepEqual(edgeReference(top.b, top.a, resolved), edgeReference(top.a, top.b, resolved), 'either direction names the same edge');
  assert.deepEqual(edgeReference(top.a, top.b, resolved, { moved: true }), { segment: { a: top.a, b: top.b } }, 'a moved body gives a fixed segment');
  assert.deepEqual(edgeReference([1, 1, 1], [9, 9, 9], resolved), { segment: { a: [1, 1, 1], b: [9, 9, 9] } });
  assert.deepEqual(vertexReference([40, 30, 20], resolved), { vertex: { feature: 'f1', faces: ['+x', '+y', '+z'].sort() } });
  assert.deepEqual(vertexReference([0, 0, 0], resolved), { point: 'origin' });
  assert.deepEqual(vertexReference([3, 3, 3], resolved), { xyz: [3, 3, 3] });
  assert.deepEqual(vertexReference([40, 30, 20], resolved, { moved: true }), { xyz: [40, 30, 20] });
  assert.deepEqual(cylinderReference([110, 5, 12], resolved), { feature: 'f2' }, 'a point on the wall');
  assert.equal(cylinderReference([110, 5, 99], resolved), null, 'above the wall');
  assert.equal(cylinderReference([105, 5, 12], resolved), null, 'inside the cylinder is not on its wall');
  assert.deepEqual(circleReference([110, 5, 30], resolved), { circle: { feature: 'f2', cap: '+z' } });
  assert.equal(circleReference([110, 5, 15], resolved), null);
});

test('every method has a spec whose references and value round-trip through validation and resolution', () => {
  assert.deepEqual(Object.keys(METHOD_SPECS).sort(), [...CONSTRUCTION_METHODS].sort());
  const features = {
    offset: offset('f9', { origin: 'XY' }, 4), angle: plane('f9', 'angle', { axis: { axis: 'y' }, angle: 20 }),
    midplane: plane('f9', 'midplane', { a: { origin: 'XY' }, b: { origin: 'YZ' } }),
    twoEdges: plane('f9', 'twoEdges', { a: { axis: 'x' }, b: { axis: 'z' } }),
    threePoints: plane('f9', 'threePoints', { points: [{ point: 'origin' }, { xyz: [1, 0, 0] }, { xyz: [0, 0, 1] }] }),
    tangent: plane('f9', 'tangent', { cylinder: { feature: 'f1' }, angle: 10 }),
    perpendicular: plane('f9', 'perpendicular', { support: { origin: 'XY' }, axis: { axis: 'y' } }),
    path: plane('f9', 'path', { path: edge('f1', '-y', '-z'), position: 25 }),
  };
  for (const method of CONSTRUCTION_METHODS) {
    const feature = features[method];
    const spec = METHOD_SPECS[method];
    assert.ok(spec.label && spec.slots.length, method);
    assert.deepEqual(referencesOf(feature).map(([slot]) => slot).sort(), spec.slots.filter(({ optional }) => !optional).map(({ key }) => key).sort(), `${method} holds one reference per slot`);
    if (spec.value) assert.equal(Number.isFinite(feature[spec.value.key]), true, method);
    assert.doesNotThrow(() => validateFeature(feature), method);
    const doc = [box('f1'), cylinder('f2'), feature];
    if (method === 'tangent') doc[0] = cylinder('f1');
    assert.doesNotThrow(() => resolveFeatures(method === 'path' ? [box('f1'), feature] : doc), method);
  }
});

test('matchFaceRef never matches a construction plane', () => {
  const resolved = resolveFeatures([box(), offset('f2', { face: { feature: 'f1', normal: '+z' } }, 0)]);
  const face = { plane: { axis: 'z', sign: 1, offset: 20 }, bounds: { min: [0, 0, 20], max: [40, 30, 20] } };
  assert.deepEqual(matchFaceRef(face, resolved), { feature: 'f1', normal: '+z' });
});
