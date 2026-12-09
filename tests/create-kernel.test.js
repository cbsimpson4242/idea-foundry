// Exact OCCT results of Sphere, Torus, Coil, Pipe, Hole and Mirror, checked against closed-form volumes and bounds.
import assert from 'node:assert/strict';
import { before, test } from 'node:test';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { createDocumentEvaluator, evaluateDocument, initializeKernel } from '../src/kernel.js';
import { bodyEntity, faceEntity } from '../src/inspect.js';
import { resolveFeatures } from '../src/document.js';
import { coilVolume } from '../src/coil.js';
import { holeVolume, countersinkDepth } from '../src/hole.js';
import { centerRef } from '../src/move-pick.js';
import { faceObject } from '../src/extrude-options.js';
import { boxFeature, circleSketch, near, sketchOf } from './sketch-fixtures.js';

before(async () => initializeKernel({ wasmBinary: await readFile(fileURLToPath(import.meta.resolve('replicad-opencascadejs/wasm'))) }));

const run = (features) => evaluateDocument(resolveFeatures(features));
const refused = (features, pattern) => assert.throws(() => run(features), pattern);
const PI = Math.PI;
const bounds = (mesh, body = null) => {
  const faces = mesh.faces.filter((face) => !body || face.body === body);
  return { min: [0, 1, 2].map((i) => Math.min(...faces.map((f) => f.bounds.min[i]))), max: [0, 1, 2].map((i) => Math.max(...faces.map((f) => f.bounds.max[i]))) };
};
const sphere = (rest = {}) => ({ id: 'sp', type: 'sphere', operation: 'new', placement: { origin: 'XY' }, u: 0, v: 0, diameter: 20, ...rest });
const torus = (rest = {}) => ({ id: 'to', type: 'torus', operation: 'new', placement: { origin: 'XY' }, u: 0, v: 0, diameter: 40, tube: 8, position: 'center', ...rest });
const coil = (rest = {}) => ({ id: 'co', type: 'coil', operation: 'new', placement: { origin: 'XY' }, u: 0, v: 0, diameter: 20, coilType: 'revolutions-height', revolutions: 3, height: 15, rotation: 'clockwise', section: 'circular', sectionPosition: 'inside', sectionSize: 2, ...rest });
const box = (rest = {}) => boxFeature({ id: 'b1', u: -20, v: -20, length: 40, width: 40, height: 20, ...rest });

test('Sphere: exact volume, placement on a plane and on a face, picking data on its spherical face', () => {
  const mesh = run([sphere()]);
  near(assert, mesh.volume, 4 / 3 * PI * 1000, 1e-6);
  const shown = bounds(mesh);
  // Tessellation bounds sit within the mesh tolerance of the exact sphere.
  assert.ok(Math.abs(shown.max[2] - 10) < 0.1 && Math.abs(shown.min[0] + 10) < 0.1, JSON.stringify(shown));
  assert.ok(mesh.faces.some((face) => face.surface === 'SPHERE' && face.plane === null), 'one curved spherical face');
  assert.ok(mesh.selectionEdges.length >= 1 && mesh.selectionEdges.every((edge) => edge.points.every(Number.isFinite)), 'seam and pole edges sample finitely');
  // On the box's top face, centred at (5, 5): Join fuses the half above the face with the box.
  const joined = run([box(), sphere({ placement: { face: { feature: 'b1', normal: '+z' } }, u: 5, v: 5, operation: 'join' })]);
  near(assert, joined.volume, 40 * 40 * 20 + 2 / 3 * PI * 1000, 1e-6);
  assert.equal(joined.bodies.length, 1);
  refused([sphere({ diameter: 0 })], /positive diameter/);
});

test('Torus: 2π²Rr² for each Position, and the tube may not reach the axis', () => {
  const volume = (R, r) => 2 * PI * PI * R * r * r;
  near(assert, run([torus()]).volume, volume(20, 4), 1e-6);
  near(assert, run([torus({ position: 'inside' })]).volume, volume(16, 4), 1e-6);
  near(assert, run([torus({ position: 'outside' })]).volume, volume(24, 4), 1e-6);
  const shown = bounds(run([torus({ position: 'outside', u: 10 })]));
  assert.ok(Math.abs(shown.max[0] - 38) < 0.1 && Math.abs(shown.max[2] - 4) < 0.1, JSON.stringify(shown));
  assert.ok(run([torus()]).faces.some((face) => face.surface === 'TORUS'));
  refused([torus({ diameter: 10, tube: 6, position: 'inside' })], /reach its own axis/);
});

test('Coil: Pappus volume of an axial section screwed along the helix, each section and position', () => {
  for (const section of ['circular', 'square', 'triangular-external', 'triangular-internal']) {
    for (const sectionPosition of ['inside', 'center', 'outside']) {
      const feature = coil({ section, sectionPosition });
      near(assert, run([feature]).volume, coilVolume(feature), 2e-4);
    }
  }
  // Hand value: circle of diameter 2 with its centre at radius 9, three turns: π · 2π · 9 · 3.
  near(assert, run([coil()]).volume, PI * 2 * PI * 9 * 3, 2e-4);
  // Counterclockwise, Revolution and Pitch, Height and Pitch, below the plane: the same solid volume.
  near(assert, run([coil({ rotation: 'counterclockwise' })]).volume, PI * 2 * PI * 9 * 3, 2e-4);
  near(assert, run([coil({ coilType: 'revolutions-pitch', height: undefined, pitch: 5 })]).volume, PI * 2 * PI * 9 * 3, 2e-4);
  near(assert, run([coil({ coilType: 'height-pitch', revolutions: undefined, pitch: 5 })]).volume, PI * 2 * PI * 9 * 3, 2e-4);
  const below = run([coil({ height: -15 })]);
  near(assert, below.volume, PI * 2 * PI * 9 * 3, 2e-4);
  assert.ok(bounds(below).max[2] < 1.01 && bounds(below).min[2] < -15.9);
  const up = bounds(run([coil()]));
  near(assert, up.max[2], 16, 1e-2);
  near(assert, up.max[0], 10, 1e-2);
});

test('Coil: taper, spiral, and refused self-intersecting pitch', () => {
  const tapered = run([coil({ angle: 10 })]);
  assert.ok(tapered.volume > run([coil()]).volume, 'a widening taper sweeps more material');
  const spiral = coil({ coilType: 'spiral', height: undefined, pitch: 4, revolutions: 2 });
  const flat = run([spiral]);
  // The spiral's section starts in the axial plane and then keeps its angle to the spiral's own frame, which turns slightly against
  // the radial direction as the spiral opens: within 0.5% of the axial-section value.
  near(assert, flat.volume, coilVolume(spiral), 5e-3);
  const shown = bounds(flat);
  assert.ok(shown.max[2] - shown.min[2] < 2 + 1e-3, 'a spiral stays in its plane');
  refused([coil({ height: 5, revolutions: 3 })], /pitch .* must be larger than the section/);
  refused([coil({ diameter: 3, sectionSize: 2 })], /reaches the coil axis/);
});

// Path sketches on XZ: (u, v) is world (x, z).
const pathSketch = (lines, arcs = {}, points = {}) => sketchOf({ id: 'path', placement: { origin: 'XZ' }, points, lines, arcs });
const pipe = (path, rest = {}) => ({ id: 'pi', type: 'pipe', path, section: 'circular', size: 4, operation: 'new', ...rest });

test('Pipe: circular, square and triangular sections along a line and an arc (Pappus), hollow, partial', () => {
  const straight = pathSketch({ l1: ['p1', 'p2'] }, {}, { p1: [0, 0], p2: [0, 10] });
  const line = [{ sketch: 'path', entity: 'l1' }];
  near(assert, run([straight, pipe(line)]).volume, PI * 4 * 10, 1e-6);
  near(assert, run([straight, pipe(line, { section: 'square' })]).volume, 16 * 10, 1e-6);
  near(assert, run([straight, pipe(line, { section: 'triangular' })]).volume, 16 * Math.sqrt(3) / 4 * 10, 1e-6);
  near(assert, run([straight, pipe(line, { distance: 0.25 })]).volume, PI * 4 * 2.5, 1e-6);
  near(assert, run([straight, pipe(line, { hollow: true, thickness: 0.5 })]).volume, PI * (4 - 2.25) * 10, 1e-6);
  near(assert, run([straight, pipe(line, { section: 'square', hollow: true, thickness: 0.5 })]).volume, (16 - 9) * 10, 1e-6);
  const arc = pathSketch({}, { a1: ['k', 'p1', 'p2', false] }, { k: [20, 0], p1: [0, 0], p2: [20, 20] });
  near(assert, run([arc, pipe([{ sketch: 'path', entity: 'a1' }])]).volume, 4 * PI * 10 * PI, 1e-4);
  near(assert, run([arc, pipe([{ sketch: 'path', entity: 'a1' }], { hollow: true, thickness: 1 })]).volume, (4 - 1) * PI * 10 * PI, 1e-4);
  // Along a body edge: the box's vertical edge at (-20, -20).
  const edge = { body: 'b1', edge: { a: [-20, -20, 0], m: [-20, -20, 10], b: [-20, -20, 20] } };
  near(assert, run([box(), pipe([edge])]).volume, 40 * 40 * 20 + PI * 4 * 20, 1e-6);
  refused([straight, pipe(line, { hollow: true, thickness: 2 })], /thickness must be less/);
});

// Holes in the 40 x 40 x 20 box's top face.
const topFace = { kind: 'face', body: 'b1', index: 5, center: [0, 0, 20], planar: true, source: { feature: 'b1', normal: '+z' } };
const hole = (rest = {}) => ({ id: 'h1', type: 'hole', placement: 'point', face: topFace, point: [5, 5, 20], holeType: 'simple', tap: 'simple', diameter: 6, extent: 'distance', depth: 10, drillPoint: 'flat', ...rest });
const ALL = { extent: 'all', depth: undefined, drillPoint: undefined };
const removed = (features) => 40 * 40 * 20 - run([box(), ...features]).volume;

test('Hole: each hole type removes its closed-form volume', () => {
  const simple = hole();
  near(assert, removed([simple]), holeVolume(simple, 10), 1e-6);
  near(assert, removed([simple]), PI * 9 * 10, 1e-6);
  const angled = hole({ drillPoint: 'angle', drillAngle: 118 });
  near(assert, removed([angled]), PI * 9 * 10 + PI * 9 * (3 / Math.tan(59 * PI / 180)) / 3, 1e-6);
  const cbore = hole({ holeType: 'counterbore', cboreDiameter: 10, cboreDepth: 4 });
  near(assert, removed([cbore]), PI * 9 * 10 + PI * (25 - 9) * 4, 1e-6);
  const csink = hole({ holeType: 'countersink', csinkDiameter: 12, csinkAngle: 90 });
  near(assert, countersinkDepth(csink), 3, 1e-12);
  near(assert, removed([csink]), holeVolume(csink, 10), 1e-6);
  near(assert, removed([hole(ALL)]), PI * 9 * 20, 1e-6);
  near(assert, removed([hole({ extent: 'object', depth: undefined, object: { kind: 'plane', ref: { origin: 'XY' } } })]), PI * 9 * 20, 1e-6);
  near(assert, removed([hole({ tap: 'clearance', diameter: undefined, clearance: { size: 'M6', fit: 'normal' } })]), PI * 3.3 * 3.3 * 10, 1e-6);
  refused([box(), hole({ holeType: 'counterbore', cboreDiameter: 10, cboreDepth: 12 })], /shallower than the hole depth/);
  refused([box(), hole({ point: [50, 50, 20] })], /off its face/);
});

test('Hole: tapped holes carry the Thread tool’s cosmetic or modeled thread', () => {
  const thread = { threadType: 'ISO Metric profile', size: '6 mm', designation: 'M6 × 1', modeled: false };
  const cosmetic = run([box(), hole({ tap: 'tapped', diameter: undefined, thread, ...ALL })]);
  assert.equal(cosmetic.cosmeticThreads.length, 1);
  near(assert, 40 * 40 * 20 - cosmetic.volume, PI * (5.035 / 2) ** 2 * 20, 1e-6);
  const modeled = run([box(), hole({ tap: 'tapped', diameter: undefined, thread: { ...thread, modeled: true }, ...ALL })]);
  assert.equal(modeled.cosmeticThreads.length, 0);
  assert.ok(modeled.volume < cosmetic.volume, 'modeled grooves remove more material');
});

test('Hole: from sketch points, from edge references, and following its face upstream', () => {
  const points = sketchOf({ id: 'pts', placement: { face: { feature: 'b1', normal: '+z' } }, points: { a: [-10, -10], b: [10, -10], c: [10, 10] } });
  const many = { id: 'h2', type: 'hole', placement: 'sketch', sketch: 'pts', points: ['a', 'b', 'c'], holeType: 'simple', tap: 'simple', diameter: 4, extent: 'distance', depth: 5, drillPoint: 'flat' };
  near(assert, removed([points, many]), 3 * PI * 4 * 5, 1e-6);
  // Edge references: 8 mm from the front edge (y = -20) and 6 mm from the left edge (x = -20).
  const refs = [
    { edge: { body: 'b1', edge: { a: [-20, -20, 20], m: [0, -20, 20], b: [20, -20, 20] } }, distance: 8 },
    { edge: { body: 'b1', edge: { a: [-20, -20, 20], m: [-20, 0, 20], b: [-20, 20, 20] } }, distance: 6 },
  ];
  const placed = run([box(), hole({ refs, ...ALL })]);
  const wall = placed.faces.find((face) => face.surface === 'CYLINDRE');
  near(assert, wall.center[0], -14, 1e-6);
  near(assert, wall.center[1], -12, 1e-6);
  // A taller box moves the reference edges with the face: the dimensioned hole follows them.
  const followed = run([box({ height: 30 }), hole({ refs, ...ALL })]).faces.find((face) => face.surface === 'CYLINDRE');
  near(assert, followed.center[0], -14, 1e-6);
  near(assert, followed.center[1], -12, 1e-6);
  near(assert, followed.center[2], 15, 1e-6);
  // A taller box carries the hole on its top face with it.
  const taller = run([box({ height: 30 }), hole()]);
  near(assert, 40 * 40 * 30 - taller.volume, PI * 9 * 10, 1e-6);
  assert.ok(taller.faces.some((face) => face.surface === 'CYLINDRE' && Math.abs(face.center[2] - 25) < 1e-6));
});

test('Hole at a circle centre: concentric with the edge exactly, and following it upstream', () => {
  const cylinder = (rest = {}) => ({ id: 'c1', type: 'cylinder', operation: 'new', placement: { origin: 'XY' }, u: 3, v: -4, diameter: 30, height: 20, ...rest });
  const mesh = run([cylinder()]);
  const rim = mesh.selectionEdges.find((edge) => edge.circle && Math.abs(edge.circle.center[2] - 20) < 1e-9);
  const cap = mesh.faces.find((face) => face.plane && Math.abs(face.center[2] - 20) < 1e-9);
  assert.ok(rim && cap, 'the top rim and the top cap');
  assert.ok(rim.faces?.includes(cap.index), 'the rim record names the cap it bounds');
  const center = centerRef(rim);
  // `point` is where it was picked; the centre reference is what places it.
  const centred = (rest = {}) => ({ ...hole({ face: faceObject(cap), point: [3, -4, 20], center, ...ALL }), ...rest });
  // The bore: the Ø6 cylindrical face; its axis passes through the circle centre.
  const boreAxis = (result) => result.faces.find((face) => face.cylinder && Math.abs(face.cylinder.radius - 3) < 1e-9)?.cylinder.origin;
  const placed = run([cylinder(), centred()]);
  near(assert, placed.volume, PI * 225 * 20 - PI * 9 * 20, 1e-6);
  near(assert, boreAxis(placed)[0], 3, 1e-6);
  near(assert, boreAxis(placed)[1], -4, 1e-6);
  // A stale point is ignored: the kernel resolves the circle's centre.
  near(assert, boreAxis(run([cylinder(), centred({ point: [8, 2, 20] })]))[0], 3, 1e-6);
  // The cylinder moves and grows upstream (same topology): the hole stays on its axis, through the new height.
  const moved = run([cylinder({ u: -6, v: 7, height: 25 }), centred()]);
  near(assert, boreAxis(moved)[0], -6, 1e-6);
  near(assert, boreAxis(moved)[1], 7, 1e-6);
  near(assert, moved.volume, PI * 225 * 25 - PI * 9 * 25, 1e-6);
  // An edge that is not there any more is a repairable error, not a guess.
  refused([cylinder(), centred({ center: { ...center, edge: 7, n: 9 } })], /no longer exists/);
});

test('Hole patterned with Solid Pattern (Features) repeats the exact removed material', () => {
  const pattern = { id: 'pt', type: 'pattern', kind: 'rectangular', objectType: 'features', objects: ['h1'], directions: [{ reference: { origin: 'X' }, count: 3, spacing: -10 }, { reference: { origin: 'Y' }, count: 2, spacing: -15 }] };
  near(assert, removed([hole({ drillPoint: 'angle', drillAngle: 118 }), pattern]), 6 * holeVolume(hole({ drillPoint: 'angle', drillAngle: 118 }), 10), 1e-6);
  const thread = { threadType: 'ISO Metric profile', size: '6 mm', designation: 'M6 × 1', modeled: false };
  const tapped = run([box(), hole({ tap: 'tapped', diameter: undefined, thread, ...ALL }), { ...pattern, directions: [pattern.directions[0]] }]);
  assert.equal(tapped.cosmeticThreads.length, 3, 'each patterned tapped hole keeps its cosmetic thread');
});

const mirror = (rest = {}) => ({ id: 'mi', type: 'mirror', objectType: 'bodies', objects: ['b1'], plane: { kind: 'plane', ref: { origin: 'YZ' } }, operation: 'new', ...rest });

test('Mirror: bodies through an origin plane, a face, joined, and features', () => {
  const offset = box({ u: 5, v: 0, length: 10, width: 10, height: 10 });
  const copy = run([offset, mirror()]);
  assert.equal(copy.bodies.length, 2);
  near(assert, copy.volume, 2000, 1e-9);
  const image = bounds(copy, 'mi:mirror:b1');
  near(assert, image.min[0], -15, 1e-6);
  near(assert, image.max[0], -5, 1e-6);
  // Joined through the box's own +x face (x = 15): one body twice as long.
  const face = { kind: 'face', body: 'b1', index: 1, center: [15, 5, 5], planar: true, source: { feature: 'b1', normal: '+x' } };
  const joined = run([offset, mirror({ plane: face, operation: 'join' })]);
  assert.equal(joined.bodies.length, 1);
  near(assert, joined.volume, 2000, 1e-9);
  near(assert, bounds(joined).max[0], 25, 1e-6);
  refused([offset, mirror({ operation: 'join' })], /touch or overlap/);
  // Features: a hole mirrored through XZ cuts a second hole.
  const feature = mirror({ objectType: 'features', objects: ['h1'], plane: { kind: 'plane', ref: { origin: 'XZ' } }, operation: undefined });
  near(assert, removed([hole(), feature]), 2 * PI * 9 * 10, 1e-6);
  const holes = run([box(), hole(), feature]).faces.filter((item) => item.surface === 'CYLINDRE');
  assert.ok(holes.some((item) => Math.abs(item.center[1] + 5) < 1e-6), 'the mirrored hole is at y = −5');
});

test('Mirror follows an upstream edit of its source', () => {
  const small = run([box({ u: 5, length: 10, width: 10, height: 10 }), mirror()]);
  const large = run([box({ u: 5, length: 20, width: 10, height: 10 }), mirror()]);
  near(assert, large.volume - small.volume, 2 * 1000, 1e-9);
  near(assert, bounds(large, 'mi:mirror:b1').min[0], -25, 1e-6);
  const circle = circleSketch(2, [0, 0], { id: 'c' });
  assert.ok(circle);
});

test('Solid Pattern (Features) replays Sphere, Torus, Coil, Pipe and a Mirror step', () => {
  const along = (objects, count = 3) => ({ id: 'pt', type: 'pattern', kind: 'rectangular', objectType: 'features', objects, directions: [{ reference: { origin: 'X' }, count, spacing: 60 }] });
  const spheres = run([sphere(), along(['sp'])]);
  assert.equal(spheres.bodies.length, 3);
  near(assert, spheres.volume, 3 * 4 / 3 * PI * 1000, 1e-6);
  near(assert, run([torus(), along(['to'], 2)]).volume, 2 * 2 * PI * PI * 20 * 16, 1e-6);
  near(assert, run([coil(), along(['co'], 2)]).volume, 2 * PI * 2 * PI * 9 * 3, 2e-4);
  const straight = pathSketch({ l1: ['p1', 'p2'] }, {}, { p1: [0, 0], p2: [0, 10] });
  near(assert, run([straight, pipe([{ sketch: 'path', entity: 'l1' }]), { ...along(['pi'], 2), directions: [{ reference: { origin: 'X' }, count: 2, spacing: 10 }] }]).volume, 2 * PI * 4 * 10, 1e-6);
  // A Mirror of bodies (New Body) is repeated by the bodies it made: one mirrored copy per instance.
  const mirrored = run([box({ u: 5, v: 0, length: 10, width: 10, height: 10 }), mirror(), along(['mi'], 2)]);
  near(assert, mirrored.volume, 3 * 1000, 1e-6);
  assert.equal(mirrored.bodies.length, 3);
});

test('The new bodies behave like any other: Fillet a hole rim, Combine, Move and Shell them', () => {
  // The hole's top rim is a roundable circular edge.
  const drilled = run([box(), hole(ALL)]);
  const rim = drilled.edges.find((edge) => edge.body === 'b1' && Math.abs(edge.m[2] - 20) < 1e-9 && Math.abs(Math.hypot(edge.m[0] - 5, edge.m[1] - 5) - 3) < 1e-6);
  assert.ok(rim, 'the rim is listed as a roundable edge');
  const filleted = run([box(), hole(ALL), { id: 'r1', type: 'round', body: 'b1', edges: [{ a: rim.a, m: rim.m, b: rim.b }], kind: 'fillet', size: 1 }]);
  assert.ok(filleted.volume < drilled.volume - 1e-3, 'the fillet removes material');
  // Combine a sphere into the box, then move it.
  const ball = sphere({ u: 20, v: 20, placement: { face: { feature: 'b1', normal: '+z' } }, operation: 'new' });
  const combined = run([box(), ball, { id: 'k', type: 'combine', target: 'b1', tools: ['sp'], operation: 'join', keep: false }]);
  assert.equal(combined.bodies.length, 1);
  // The sphere sits on the box's top corner (20, 20, 20): one octant of it overlaps the box.
  near(assert, combined.volume, 40 * 40 * 20 + 7 / 8 * 4 / 3 * PI * 1000, 1e-6);
  const moved = run([torus(), { id: 'm', type: 'move', bodies: ['to'], t: [10, 0, 5], r: [30, 0, 0], pivot: [0, 0, 0] }]);
  near(assert, moved.volume, 2 * PI * PI * 20 * 16, 1e-6);
  // Shell a sphere (no faces removed: a hollow ball with a 2 mm wall).
  const shelled = run([sphere(), { id: 'sh', type: 'shell', body: 'sp', faces: [], direction: 'inside', insideThickness: 2, outsideThickness: 0, kind: 'sharp', tangentChain: false }]);
  near(assert, shelled.volume, 4 / 3 * PI * (1000 - 512), 1e-6);
});

test('Inspect > Measure reads spheres, tori and coils exactly, faces included', () => {
  const session = createDocumentEvaluator();
  try {
    const features = resolveFeatures([sphere(), torus({ u: 60 }), coil({ u: -60 })]);
    const mesh = session.evaluate(features);
    const measure = (entity) => session.inspect(features, { op: 'measure', entities: [entity] }).details[0];
    near(assert, measure(bodyEntity('sp')).volume, 4 / 3 * PI * 1000, 1e-6);
    near(assert, measure(bodyEntity('sp')).area, 4 * PI * 100, 1e-6);
    near(assert, measure(bodyEntity('to')).area, 4 * PI * PI * 20 * 4, 1e-6);
    near(assert, measure(bodyEntity('co')).volume, PI * 2 * PI * 9 * 3, 2e-4);
    const ball = mesh.faces.find((face) => face.body === 'sp' && face.surface === 'SPHERE');
    near(assert, measure(faceEntity(ball)).area, 4 * PI * 100, 1e-6);
    assert.ok(session.inspect(features, { op: 'topology' }));
  } finally { session.dispose(); }
});
