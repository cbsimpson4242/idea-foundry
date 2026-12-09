// Pure recipe logic of Sphere, Torus, Coil, Pipe, Hole and Mirror: validation, canonical form, equality, description, maths and the
// project file version.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { describeFeature, featureEqual, featureName, resolveFeatures, validateFeature } from '../src/document.js';
import { PRIMITIVES, normalizePrimitive, parameterKeys, primitiveHasHeight, torusMajorRadius } from '../src/primitives.js';
import { coilSection, coilSpan, coilVolume, normalizeCoil, validateCoil } from '../src/coil.js';
import { normalizePipe, pipeInnerSize } from '../src/pipe.js';
import { centreFromEdges, clearanceDiameter, countersinkDepth, edgeDistance, holeBoreDiameter, holeSection, holeVolume, normalizeHole, validateHole } from '../src/hole.js';
import { reflectPoint } from '../src/mirror.js';
import { PROJECT_VERSION, parseProject, projectVersionFor, serializeProject } from '../src/project.js';
import { glyphFor } from '../src/timeline-icons.js';
import { deletionImpact, featureReferences } from '../src/timeline.js';
import { createPrimitiveTool } from '../src/primitive-tool.js';

const coil = (rest = {}) => ({ id: 'f1', type: 'coil', operation: 'new', placement: { origin: 'XY' }, u: 0, v: 0, diameter: 20, coilType: 'revolutions-height', revolutions: 3, height: 15, rotation: 'clockwise', section: 'circular', sectionPosition: 'inside', sectionSize: 2, ...rest });
const face = { kind: 'face', body: 'f1', index: 5, center: [0, 0, 20], planar: true };
const hole = (rest = {}) => ({ id: 'f2', type: 'hole', placement: 'point', face, point: [5, 5, 20], holeType: 'simple', tap: 'simple', diameter: 6, extent: 'distance', depth: 10, drillPoint: 'angle', drillAngle: 118, ...rest });
const pipe = (rest = {}) => ({ id: 'f3', type: 'pipe', path: [{ sketch: 's', entity: 'l1' }], section: 'circular', size: 4, operation: 'new', ...rest });
const mirror = (rest = {}) => ({ id: 'f4', type: 'mirror', objectType: 'bodies', objects: ['f1'], plane: { kind: 'plane', ref: { origin: 'YZ' } }, operation: 'new', ...rest });

test('Sphere and Torus descriptors: fields, handles, Position and validation', () => {
  const sphere = { id: 'f1', type: 'sphere', operation: 'new', placement: { origin: 'XY' }, u: 1, v: 2, diameter: 10 };
  validateFeature(sphere);
  assert.equal(describeFeature(sphere), 'Sphere · Ø10 mm');
  assert.equal(primitiveHasHeight(sphere), false);
  assert.throws(() => validateFeature({ ...sphere, diameter: -1 }), /positive diameter/);
  const torus = { id: 'f2', type: 'torus', operation: 'join', placement: { origin: 'XY' }, u: 0, v: 0, diameter: 40, tube: 8, position: 'inside' };
  validateFeature(torus);
  assert.equal(torusMajorRadius(torus), 16);
  assert.equal(torusMajorRadius({ ...torus, position: 'center' }), 20);
  assert.equal(torusMajorRadius({ ...torus, position: 'outside' }), 24);
  assert.match(describeFeature(torus), /^Join Torus · Ø40 · tube Ø8 · Inside/);
  assert.throws(() => validateFeature({ ...torus, position: 'middle' }), /Inside, On Center or Outside/);
  assert.throws(() => validateFeature({ ...torus, diameter: 16 }), /reach its own axis/);
  assert.ok(parameterKeys('torus').includes('position'));
  assert.equal(featureEqual(torus, { ...torus, position: 'outside' }), false);
  // Handles: the torus-diameter arrow sits on the tube's free edge and gives the tube back.
  const [, tube] = PRIMITIVES.torus.handles;
  for (const position of ['inside', 'center', 'outside']) {
    const feature = { ...torus, position };
    assert.equal(tube.value(feature, tube.radius(feature)), 8);
  }
  assert.equal(featureName([sphere, torus, { ...torus, id: 'f3' }], 'f3'), 'Torus 2');
});

test('Primitive tool: a sphere / torus / coil starts with its own parameters and no stray height', () => {
  for (const type of ['sphere', 'torus', 'coil']) {
    const tool = createPrimitiveTool(type);
    tool.start();
    tool.choosePlane('XY');
    tool.click([0, 0]);
    tool.click([10, 0]);
    const feature = tool.toFeature(25);
    assert.equal(feature.diameter, 20);
    if (type === 'sphere') assert.equal(feature.height, undefined);
    if (type === 'torus') assert.deepEqual([feature.tube, feature.position], [4, 'inside']);
    if (type === 'coil') { assert.equal(feature.coilType, 'revolutions-height'); validateCoil({ ...feature }); }
    validateFeature({ ...normalizePrimitive(feature), id: 'f1' });
  }
});

test('Coil: span per type, canonical form, section geometry, refusals', () => {
  assert.deepEqual(coilSpan(coil()), { revolutions: 3, height: 15, pitch: 5 });
  assert.deepEqual(coilSpan(coil({ coilType: 'revolutions-pitch', height: undefined, pitch: -2 })), { revolutions: 3, pitch: -2, height: -6 });
  assert.deepEqual(coilSpan(coil({ coilType: 'height-pitch', revolutions: undefined, height: -10, pitch: 2 })), { revolutions: 5, pitch: -2, height: -10 });
  assert.equal(coilSpan(coil({ coilType: 'spiral', pitch: 4 })).height, 0);
  assert.deepEqual(Object.keys(normalizeCoil(coil({ coilType: 'height-pitch', pitch: 5, angle: 0 }))).filter((key) => ['revolutions', 'height', 'pitch', 'angle'].includes(key)), ['height', 'pitch']);
  // Inside: the section's outer edge on the base radius; Outside: its inner edge.
  assert.deepEqual([coilSection(coil()).inner, coilSection(coil()).outer], [8, 10]);
  assert.deepEqual([coilSection(coil({ sectionPosition: 'outside' })).inner, coilSection(coil({ sectionPosition: 'center' })).inner], [10, 9]);
  const external = coilSection(coil({ section: 'triangular-external' }));
  assert.ok(Math.abs(external.outer - 10) < 1e-12 && Math.abs(external.width - Math.sqrt(3)) < 1e-12);
  assert.ok(Math.abs(coilVolume(coil()) - Math.PI * 2 * Math.PI * 9 * 3) < 1e-9);
  assert.throws(() => validateCoil(coil({ height: 6 })), /must be larger than the section/);
  assert.throws(() => validateCoil(coil({ revolutions: 101, height: 1000 })), /limited to 100/);
  assert.throws(() => validateCoil(coil({ angle: -80 })), /between/);
  assert.throws(() => validateCoil(coil({ angle: -40, height: 30 })), /taper narrows the coil onto its axis/);
  assert.throws(() => validateCoil(coil({ coilType: 'spiral', pitch: 4, angle: 3 })), /no taper angle/);
  assert.throws(() => validateCoil(coil({ coilType: 'spiral', pitch: 1.5, height: undefined })), /must be larger than the section/);
  assert.match(describeFeature(coil()), /^Coil · Ø20 · 3 rev · 15 mm · pitch 5 · Circular 2/);
});

test('Pipe: validation, canonical form and description', () => {
  validateFeature(pipe());
  validateFeature(pipe({ hollow: true, thickness: 1 }));
  assert.throws(() => validateFeature(pipe({ hollow: true, thickness: 2 })), /thickness must be less/);
  assert.throws(() => validateFeature(pipe({ thickness: 1 })), /only applies to a hollow pipe/);
  assert.throws(() => validateFeature(pipe({ path: [] })), /needs a path/);
  assert.throws(() => validateFeature(pipe({ path: [{ origin: 'X' }] })), /not origin axes/);
  assert.throws(() => validateFeature(pipe({ section: 'hexagonal' })), /Circular, Square or Triangular/);
  assert.deepEqual(normalizePipe(pipe({ distance: 1 })), pipe());
  assert.ok(featureEqual(pipe({ distance: 1 }), pipe()));
  assert.equal(pipeInnerSize('triangular', 6, 0.5), 6 - Math.sqrt(3));
  assert.equal(describeFeature(pipe({ hollow: true, thickness: 1, distance: 0.5 })), 'Pipe · New Body · Circular 4 mm · 1-curve path · Hollow 1 mm · 50% of path');
});

test('Hole: tables, sizes, validation and canonical form', () => {
  validateHole(hole());
  assert.equal(clearanceDiameter('M6', 'normal'), 6.6);
  assert.equal(clearanceDiameter('M3', 'close'), 3.2);
  assert.equal(holeBoreDiameter(hole({ tap: 'clearance', clearance: { size: 'M8', fit: 'loose' } })), 10);
  assert.equal(holeBoreDiameter(hole({ tap: 'tapped', thread: { threadType: 'ISO Metric profile', size: '6 mm', designation: 'M6 × 1', modeled: false } })), 5.035);
  assert.throws(() => validateHole(hole({ tap: 'tapped', thread: { threadType: 'ISO Metric profile', size: '6 mm', designation: 'M6 × 9', modeled: false } })), /supported thread/);
  assert.throws(() => validateHole(hole({ holeType: 'counterbore', cboreDiameter: 5, cboreDepth: 2 })), /larger than the hole/);
  assert.throws(() => validateHole(hole({ holeType: 'countersink', csinkDiameter: 30, csinkAngle: 90 })), /shallower than the hole depth/);
  assert.throws(() => validateHole(hole({ extent: 'all' })), /Depth only applies/);
  assert.throws(() => validateHole(hole({ extent: 'all', depth: undefined })), /no drill point/);
  assert.throws(() => validateHole(hole({ face: undefined })), /planar face/);
  assert.throws(() => validateHole(hole({ face: { ...face, planar: false } })), /curved face cannot be used/);
  assert.throws(() => validateHole({ ...hole({ placement: 'sketch', face: undefined, point: undefined }), sketch: 's', points: [] }), /one or more sketch points/);
  // Canonical: the values the options do not use are dropped.
  const full = { ...hole(), clearance: { size: 'M5', fit: 'normal' }, cboreDiameter: 9, cboreDepth: 3, csinkDiameter: 10, csinkAngle: 90, operation: 'cut' };
  assert.deepEqual(normalizeHole(full), hole());
  assert.ok(featureEqual(full, hole()));
  assert.equal(describeFeature(hole()), 'Hole · Simple · Ø6 · 10 mm deep');
  assert.equal(describeFeature({ ...hole({ placement: 'sketch' }), face: undefined, point: undefined, sketch: 's', points: ['a', 'b'] }), 'Hole · Simple · Ø6 · 10 mm deep · 2 holes');
  // Section and volume.
  const section = holeSection(hole({ holeType: 'countersink', csinkDiameter: 12, csinkAngle: 90, drillPoint: 'flat', drillAngle: undefined }), 10, 0);
  assert.deepEqual(section.map((point) => point.map((value) => Math.round(value * 1e9) / 1e9 + 0)), [[0, 0], [6, 0], [3, 3], [3, 10], [0, 10]]);
  assert.ok(Math.abs(countersinkDepth(hole({ csinkDiameter: 12, csinkAngle: 90 })) - 3) < 1e-12);
  assert.ok(Math.abs(holeVolume(hole({ drillPoint: 'flat' }), 10) - Math.PI * 90) < 1e-9);
});

test('Hole position from edge references', () => {
  const plane = { origin: [0, 0, 20], normal: [0, 0, 1] };
  const front = { a: [-20, -20, 20], b: [20, -20, 20] }, left = { a: [-20, -20, 20], b: [-20, 20, 20] };
  assert.deepEqual(centreFromEdges([0, 0, 20], plane, [front, left], [8, 6]), [-14, -12, 20]);
  assert.deepEqual(centreFromEdges([3, 4, 25], plane, [front], [8]), [3, -12, 20]);
  assert.equal(edgeDistance([3, 4, 20], front, plane.normal), 24);
  assert.throws(() => centreFromEdges([0, 0, 20], plane, [front, { a: [-20, 10, 20], b: [20, 10, 20] }], [1, 1]), /parallel/);
});

test('Mirror: validation, plane resolution and reflection', () => {
  validateFeature(mirror());
  validateFeature(mirror({ objectType: 'features', operation: undefined }));
  assert.throws(() => validateFeature(mirror({ operation: 'cut' })), /New Body or Join/);
  assert.throws(() => validateFeature(mirror({ objectType: 'features' })), /keep their own operations/);
  assert.throws(() => validateFeature(mirror({ objectType: 'faces' })), /Bodies or Features/);
  assert.throws(() => validateFeature(mirror({ plane: { kind: 'face', body: 'f1', index: 0, center: [0, 0, 0], planar: false } })), /curved face/);
  assert.throws(() => validateFeature(mirror({ objects: ['f4'] })), /cannot mirror itself/);
  const box = { id: 'f1', type: 'box', operation: 'new', placement: { origin: 'XY' }, u: 0, v: 0, length: 1, width: 1, height: 1 };
  const [, resolved] = resolveFeatures([box, mirror()]);
  assert.deepEqual(resolved.plane.plane, { axis: 'x', sign: 1, offset: 0 }, 'the YZ plane, resolved');
  assert.ok(featureEqual(resolved, mirror()), 'the resolved plane is not part of the recipe');
  assert.deepEqual(reflectPoint([3, 1, 2], { origin: [1, 0, 0], normal: [1, 0, 0] }), [-1, 1, 2]);
  assert.equal(describeFeature(mirror()), 'Mirror · 1 body · New Body');
});

test('Project version 6 for the new types; older documents keep their version', () => {
  const box = { id: 'f1', type: 'box', operation: 'new', placement: { origin: 'XY' }, u: 0, v: 0, length: 1, width: 1, height: 1 };
  assert.ok(PROJECT_VERSION >= 6, 'later features may raise the newest version; these stay version 6');
  assert.equal(projectVersionFor([box]), 1);
  for (const feature of [coil(), hole(), pipe(), mirror()]) assert.equal(projectVersionFor([box, feature]), 6, feature.type);
  const text = serializeProject({ name: 'Holes', features: [box, hole({ face: { ...face, body: 'f1' } })] });
  assert.equal(JSON.parse(text).version, 6);
  assert.equal(parseProject(text).features[1].type, 'hole');
});

test('Hole at a circle centre: validation, canonical form, version 16 and its timeline dependency', () => {
  const center = { kind: 'center', body: 'f1', edge: 2, n: 3, at: [3, -4, 20] };
  validateHole(hole({ center, point: [3, -4, 20] }));
  assert.throws(() => validateHole(hole({ center: { ...center, kind: 'midpoint' } })), /centre of a circular edge/);
  assert.throws(() => validateHole(hole({ center: { ...center, n: 2 } })), /centre of a circular edge/);
  assert.throws(() => validateHole(hole({ center: { ...center, at: undefined } })), /centre of a circular edge/);
  assert.throws(() => validateHole(hole({ center, at: { construction: 'p1' } })), /not also placed/);
  const refs = [{ edge: { body: 'f1', edge: { a: [-20, -20, 20], m: [0, -20, 20], b: [20, -20, 20] } }, distance: 8 }];
  assert.throws(() => validateHole(hole({ center, refs })), /not also placed/);
  // From Sketch has no centre: the canonical form drops it.
  assert.equal(normalizeHole({ ...hole({ placement: 'sketch', center }), sketch: 's', points: ['a'] }).center, undefined);
  assert.ok(!featureEqual(hole({ center }), hole()), 'the centre reference is part of the recipe');
  const box = { id: 'f1', type: 'box', operation: 'new', placement: { origin: 'XY' }, u: 0, v: 0, length: 1, width: 1, height: 1 };
  assert.ok(PROJECT_VERSION >= 16);
  assert.equal(projectVersionFor([box, hole()]), 6, 'a hole without a centre reference stays version 6');
  const text = serializeProject({ name: 'Centred', features: [box, hole({ center })] });
  assert.equal(JSON.parse(text).version, 16);
  assert.deepEqual(parseProject(text).features[1].center, center);
  // The hole depends on the body whose edge it is centred on.
  assert.ok(featureReferences(hole({ center: { ...center, body: 'f9' } })).has('f9'));
});

test('Timeline glyphs', () => {
  assert.deepEqual(['sphere', 'torus', 'coil', 'pipe', 'hole', 'mirror'].map((type) => glyphFor({ type })), ['sphere', 'torus', 'coil', 'pipe', 'hole', 'mirror']);
});

test('Delete with dependents: holes, pipes and mirrors depend on what they reference or cut', () => {
  const box = { id: 'f1', type: 'box', operation: 'new', placement: { origin: 'XY' }, u: 0, v: 0, length: 1, width: 1, height: 1 };
  const sketch = { id: 's', type: 'sketch', placement: { origin: 'XY' }, points: [{ id: 'a', u: 0, v: 0 }], entities: [], constraints: [], next: 2 };
  const fromSketch = { ...hole({ placement: 'sketch', face: undefined, point: undefined }), id: 'f5', sketch: 's', points: ['a'] };
  const list = [box, sketch, hole(), fromSketch, { ...mirror(), id: 'f6' }];
  assert.deepEqual(deletionImpact(list, 0).dependents.map((item) => item.feature.id), ['f2', 'f5', 'f6']);
  assert.deepEqual(deletionImpact(list, 1).dependents.map((item) => item.feature.id), ['f5']);
});
