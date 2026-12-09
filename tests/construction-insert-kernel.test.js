import assert from 'node:assert/strict';
import { before, test } from 'node:test';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { evaluateDocument, initializeKernel } from '../src/kernel.js';
import { resolveFeatures } from '../src/document.js';
import { timelinePlan } from '../src/timeline.js';
import { analyzeSketch } from '../src/sketch-profiles.js';
import { emptySketch } from '../src/sketch-model.js';
import { drawingToSketch } from '../src/drawing.js';
import { parseSvg } from '../src/svg-import.js';
import { parseDxf } from '../src/dxf-import.js';
import { defaultDecal } from '../src/display-features.js';
import { boxFeature, near, rectParts, sketchOf } from './sketch-fixtures.js';

// Construction axes and points in the tools that take them, against the real OCCT kernel, and SVG / DXF geometry extruded to
// exact volumes.
before(async () => initializeKernel({ wasmBinary: await readFile(fileURLToPath(import.meta.resolve('replicad-opencascadejs/wasm'))) }));
const run = (features) => evaluateDocument(resolveFeatures(features));
const keys = (sketch) => analyzeSketch(sketch).profiles.map((profile) => profile.key);
const PI = Math.PI;
const plane = (id, method, rest) => ({ id, type: 'plane', method, ...rest });
const axis = (id, method, rest) => ({ id, type: 'axis', method, ...rest });
const point = (id, method, rest) => ({ id, type: 'point', method, ...rest });
const box = (id, rest = {}) => boxFeature({ id, ...rest });

test('construction axes and points are never bodies: no mesh, volume or faces of their own', () => {
  assert.equal(run([axis('f1', 'axisTwoPlanes', { a: { origin: 'XY' }, b: { origin: 'XZ' } }), point('f2', 'pointVertex', { vertex: { point: 'origin' } })]), null);
  const plain = run([box('f1')]);
  const withMarks = run([box('f1'), axis('f2', 'axisEdge', { edge: { edge: { feature: 'f1', faces: ['+x', '+y'] } } }), point('f3', 'pointVertex', { vertex: { vertex: { feature: 'f1', faces: ['+x', '+y', '+z'] } } })]);
  assert.equal(withMarks.faces.length, plain.faces.length);
  near(assert, withMarks.volume, plain.volume, 1e-12);
});

test('Revolve about a construction axis: Pappus volume, and the solid follows the axis', () => {
  // A 4 x 10 rectangle from u = 6 to 10 on XY; the axis is the line x = 2, z = 0 along Y (Axis Through Two Planes).
  const sketch = sketchOf({ id: 'sk', ...rectParts(4, 10, 6, 0) });
  const features = [plane('f1', 'offset', { support: { origin: 'YZ' }, distance: 2 }), axis('f2', 'axisTwoPlanes', { a: { construction: 'f1' }, b: { origin: 'XY' } }), sketch,
    { id: 'rv', type: 'revolve', sketch: 'sk', profiles: keys(sketch), axis: { construction: 'f2' }, angle: 360, extent: { type: 'full' }, operation: 'new' }];
  near(assert, run(features).volume, 2 * PI * 6 * 40, 1e-7);
  features[0] = plane('f1', 'offset', { support: { origin: 'YZ' }, distance: 4 });
  near(assert, run(features).volume, 2 * PI * 4 * 40, 1e-7, 'the axis moved with its plane: the centroid is 4 from it');
  // Deleting the axis is a repairable error on the Revolve, never a silent fallback.
  const plan = timelinePlan(features.filter((f) => f.id !== 'f2'), 3);
  assert.equal(plan.states.at(-1).status, 'error');
});

test('Circular Pattern about a construction axis, and Split Body along the plane through one', () => {
  // A 2 x 2 x 2 box at (9..11, -1..1); an axis through two points along Z at the origin.
  const a = box('a', { u: 9, v: -1, length: 2, width: 2, height: 2 });
  const zAxis = axis('ax', 'axisTwoPoints', { a: { point: 'origin' }, b: { xyz: [0, 0, 5] } });
  const mesh = run([a, zAxis, { id: 'p', type: 'pattern', kind: 'circular', objectType: 'bodies', objects: ['a'], axis: { construction: 'ax' }, count: 4, angle: 360 }]);
  assert.equal(mesh.bodies.length, 4);
  near(assert, mesh.volume, 32, 1e-9);
  const xs = mesh.bodies.map(({ id }) => mesh.faces.filter((face) => face.body === id).flatMap((face) => [face.bounds.min[0], face.bounds.max[0]]));
  near(assert, Math.max(...xs.flat()), 11, 1e-9);
  near(assert, Math.min(...xs.flat()), -11, 1e-9, 'a copy turned half way round');
  // Split a 10 x 10 x 10 box by the vertical plane through a construction axis along Y at x = 3 (Angle 90 makes it vertical).
  const cube = box('c', { length: 10, width: 10, height: 10 });
  const yAxis = axis('ay', 'axisTwoPoints', { a: { xyz: [3, 0, 5] }, b: { xyz: [3, 10, 5] } });
  const split = run([cube, yAxis, { id: 's', type: 'split', body: 'c', tool: { kind: 'axis', axis: { construction: 'ay' }, angle: 90 }, extend: true }]);
  assert.equal(split.bodies.length, 2);
  assert.deepEqual(split.bodies.map(({ volume }) => Math.round(volume)).sort((x, y) => x - y), [300, 700]);
});

test('Hole at a construction point: the centre follows the point, the face carries it', () => {
  const top = { kind: 'face', body: 'b1', index: 5, center: [0, 0, 20], planar: true, source: { feature: 'b1', normal: '+z' } };
  const b1 = box('b1', { u: -20, v: -20, length: 40, width: 40, height: 20 });
  const at = point('pt', 'pointVertex', { vertex: { xyz: [7, -3, 20] } });
  const hole = { id: 'h1', type: 'hole', placement: 'point', face: top, point: [0, 0, 20], at: { construction: 'pt' }, holeType: 'simple', tap: 'simple', diameter: 6, extent: 'all', drillPoint: undefined };
  const features = [b1, at, hole];
  const resolved = resolveFeatures(features);
  assert.deepEqual(resolved.at(-1).point, [7, -3, 20]);
  const mesh = run(features);
  near(assert, 40 * 40 * 20 - mesh.volume, PI * 9 * 20, 1e-6);
  const cylinder = mesh.faces.find((face) => face.surface === 'CYLINDRE');
  near(assert, cylinder.axis.point[0], 7, 1e-9);
  near(assert, cylinder.axis.point[1], -3, 1e-9);
});

test('curved faces report their axis surface: cylinders, cones, tori and spheres', () => {
  const mesh = run([{ id: 'c', type: 'cylinder', operation: 'new', placement: { origin: 'XY' }, u: 4, v: 5, diameter: 6, height: 10 }, { id: 's', type: 'sphere', operation: 'new', placement: { origin: 'XY' }, u: 40, v: 0, diameter: 10 }]);
  const wall = mesh.faces.find((face) => face.body === 'c' && face.surface === 'CYLINDRE');
  assert.equal(wall.axis.kind, 'cylinder');
  near(assert, wall.axis.radius, 3, 1e-12);
  near(assert, Math.abs(wall.axis.dir[2]), 1, 1e-12);
  const ball = mesh.faces.find((face) => face.body === 's');
  assert.equal(ball.axis.kind, 'sphere');
  near(assert, ball.axis.point[0], 40, 1e-12);
  near(assert, ball.axis.radius, 5, 1e-12);
});

test('sketch Project of a construction axis and point: linked line and point that follow them', () => {
  const sk = { id: 'sk', type: 'sketch', placement: { origin: 'XY' }, points: [], entities: [], constraints: [], next: 5, projections: [{ id: 'j1', source: { kind: 'construction', construction: 'ax' } }, { id: 'j2', source: { kind: 'construction', construction: 'pt' } }] };
  const features = [box('b', { length: 10, width: 10, height: 10 }), axis('ax', 'axisTwoPoints', { a: { xyz: [0, 20, 7] }, b: { xyz: [30, 20, 7] } }), point('pt', 'pointVertex', { vertex: { xyz: [3, 4, 9] } }), sk];
  const mesh = run(features);
  const projected = mesh.sketchProjections.sk;
  const line = projected.entities.find((e) => e.kind === 'line');
  const at = (id) => projected.points.find((p) => p.id === id);
  assert.deepEqual([at(line.a), at(line.b)].map((p) => [p.u, p.v]), [[0, 20], [30, 20]]);
  const dot = projected.entities.find((e) => e.kind === 'point');
  assert.deepEqual([at(dot.p).u, at(dot.p).v], [3, 4]);
  assert.throws(() => run([features[0], sk]), /no longer in the model before this sketch|later feature|exists/);
});

test('Insert SVG and DXF extrude to exact volumes', async () => {
  const svgText = `<svg xmlns="http://www.w3.org/2000/svg" width="100mm" height="100mm" viewBox="0 0 100 100">
    <rect x="0" y="0" width="40" height="20" rx="5"/><circle cx="70" cy="10" r="8"/><path d="M0 60 Q10 80 20 60 Z"/></svg>`;
  const sketch = { ...emptySketch({ origin: 'XY' }), id: 'svg' };
  drawingToSketch(sketch, parseSvg(svgText).curves);
  const profiles = analyzeSketch(sketch).profiles;
  assert.equal(profiles.length, 3);
  const volumeOf = (key) => run([sketch, { id: 'x', type: 'profile-extrude', sketch: 'svg', profiles: [key], operation: 'new', distance: 5 }]).volume;
  const volumes = profiles.map((profile) => volumeOf(profile.key)).sort((a, b) => a - b);
  // Parabolic segment: 2/3 of the 20 x 20 triangle's area; circle; rounded rectangle 40 x 20 with r = 5 corners.
  near(assert, volumes[0], 2 / 3 * 200 * 5, 1e-9);
  near(assert, volumes[1], PI * 64 * 5, 1e-9);
  near(assert, volumes[2], (800 - (4 - PI) * 25) * 5, 1e-9);
  const dxf = parseDxf(await readFile(new URL('./fixtures/insert-entities.dxf', import.meta.url), 'utf8'));
  const slot = { ...emptySketch({ origin: 'XY' }), id: 'dxf' };
  drawingToSketch(slot, dxf.curves.filter((curve) => curve.layer === 'Outline' || curve.layer === 'Holes'));
  const regions = analyzeSketch(slot).profiles;
  const slotKey = regions.reduce((best, profile) => (profile.area > best.area ? profile : best)).key;
  near(assert, run([slot, { id: 'x', type: 'profile-extrude', sketch: 'dxf', profiles: [slotKey], operation: 'new', distance: 2 }]).volume, (200 + PI * 25 - PI * 4) * 2, 1e-9);
});

test('a decal is display only, follows its face, and a face that has gone is a repairable error', () => {
  const image = { data: 'data:image/png;base64,iVBORw0KGgo=', mime: 'image/png', width: 4, height: 2, file: 'tiny.png' };
  const b = box('b', { length: 10, width: 10, height: 10 });
  const onTop = defaultDecal({ id: 'd', target: { plane: { face: { feature: 'b', normal: '+z' } }, body: 'b', index: 5, center: [5, 5, 10] }, image });
  const plain = run([b]);
  const decorated = run([b, onTop]);
  near(assert, decorated.volume, plain.volume, 1e-12);
  assert.equal(decorated.faces.length, plain.faces.length);
  assert.deepEqual(resolveFeatures([box('b', { length: 10, width: 10, height: 30 }), onTop]).at(-1).plane, { axis: 'z', sign: 1, offset: 30 }, 'the decal follows the top face');
  const fixed = defaultDecal({ id: 'd', target: { plane: { frame: { axis: 'z', sign: 1, offset: 10 } }, body: 'b', index: 5, center: [5, 5, 10] }, image });
  run([b, fixed]);
  assert.throws(() => run([box('b', { length: 10, width: 10, height: 30 }), fixed]), /face this decal is applied to no longer exists/);
});

test('a decal wrapped round a cylinder: follows a primitive cylinder, a fixed one whose wall has gone is an error', () => {
  const image = { data: 'data:image/png;base64,iVBORw0KGgo=', mime: 'image/png', width: 4, height: 2, file: 'tiny.png' };
  const cylinder = (diameter) => ({ id: 'c', type: 'cylinder', operation: 'new', placement: { origin: 'XY' }, u: 0, v: 0, diameter, height: 10 });
  const symbolic = defaultDecal({ id: 'd', target: { cylinder: { feature: 'c' }, body: 'c', index: 0, center: [0, 0, 5] }, image });
  assert.equal(resolveFeatures([cylinder(20), symbolic]).at(-1).cylinder.radius, 10);
  near(assert, run([cylinder(24), symbolic]).volume, PI * 144 * 10, 1e-9);
  assert.equal(resolveFeatures([cylinder(24), symbolic]).at(-1).cylinder.radius, 12, 'it follows the new diameter');
  const fixed = defaultDecal({ id: 'd', target: { cylinder: { surface: { kind: 'cylinder', point: [0, 0, 0], dir: [0, 0, 1], xdir: [1, 0, 0], radius: 10, body: 'c' } }, body: 'c', index: 0, center: [0, 0, 5] }, image });
  run([cylinder(20), fixed]);
  assert.throws(() => run([cylinder(24), fixed]), /no longer exists/);
});

test('Move rotates about a construction axis and Scale scales about a construction point; both follow them', async () => {
  const { rotateMove } = await import('../src/move-refs.js');
  const { projectVersionFor } = await import('../src/project.js');
  const cube = box('f1', { length: 10, width: 10, height: 10 });
  const upright = (x) => axis('ax', 'axisTwoPoints', { a: { xyz: [x, 0, 0] }, b: { xyz: [x, 0, 10] } });
  const ref = { kind: 'construction-axis', construction: 'ax', at: { point: [10, 0, 0], dir: [0, 0, 1] } };
  const spin = { id: 'mv', type: 'move', bodies: ['f1'], t: [0, 0, 0], r: [0, 0, 0], pivot: [0, 0, 0], moveType: 'rotate', axis: ref, angle: 90, ...rotateMove({ point: [10, 0, 0], dir: [0, 0, 1] }, 90) };
  const bounds = (mesh) => {
    const values = (axisIndex) => mesh.faces.flatMap((face) => [face.bounds.min[axisIndex], face.bounds.max[axisIndex]]);
    return [0, 1, 2].flatMap((i) => [Math.min(...values(i)), Math.max(...values(i))]);
  };
  const expect = (actual, wanted, message) => actual.forEach((value, i) => near(assert, value, wanted[i], 1e-6, message));
  expect(bounds(run([cube, upright(10), spin])), [0, 10, -10, 0, 0, 10], 'a quarter turn about x = 10');
  expect(bounds(run([cube, upright(20), spin])), [10, 20, -20, -10, 0, 10], 'the axis moved to x = 20 and the move followed it');
  assert.equal(timelinePlan([cube, spin], 2).states[1].status, 'error', 'no axis: a repairable error');
  const at = point('pt', 'pointVertex', { vertex: { xyz: [10, 10, 10] } });
  const grow = { id: 'sc', type: 'scale', bodies: ['f1'], point: [0, 0, 0], at: { construction: 'pt' }, kind: 'uniform', factor: 2 };
  const scaled = run([cube, at, grow]);
  near(assert, scaled.volume, 8000, 1e-9);
  expect(bounds(scaled), [-10, 10, -10, 10, -10, 10], 'scaled about the construction point (10, 10, 10)');
  assert.equal(projectVersionFor([cube, at, grow]), 8, 'a construction point (and Scale at it) is version 8');
  assert.equal(projectVersionFor([cube, { id: 'sc', type: 'scale', bodies: ['f1'], point: [0, 0, 0], kind: 'uniform', factor: 2 }]), 7, 'a plain Scale stays version 7');
  assert.equal(projectVersionFor([cube, upright(10), spin]), 9, 'the highest version any feature needs');
});
