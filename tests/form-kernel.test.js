// Exact OCCT results of Revolve, Sweep and Loft, checked against hand-computed volumes.
import assert from 'node:assert/strict';
import { before, test } from 'node:test';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { createDocumentEvaluator, evaluateDocument, initializeKernel } from '../src/kernel.js';
import { resolveFeatures } from '../src/document.js';
import { analyzeSketch } from '../src/sketch-profiles.js';
import { boxFeature, circleSketch, near, rectParts, rectangle, sketchOf } from './sketch-fixtures.js';

before(async () => initializeKernel({ wasmBinary: await readFile(fileURLToPath(import.meta.resolve('replicad-opencascadejs/wasm'))) }));

const run = (features) => evaluateDocument(resolveFeatures(features));
const keys = (sketch) => analyzeSketch(sketch).profiles.map((profile) => profile.key);
const refused = (features, pattern) => assert.throws(() => run(features), pattern);
const PI = Math.PI;
const RAD = PI / 180;

// A 4 x 10 rectangle from u = 6 to 10 on XY, with a construction line at u = 2 (the "offset axis").
const ring = (options = {}) => sketchOf({
  id: 'sk', ...options,
  points: { ...rectParts(4, 10, 6, 0).points, a1: [2, -5], a2: [2, 20] },
  lines: { ...rectParts(4, 10, 6, 0).lines, ax: ['a1', 'a2', true] },
});
const revolve = (sketch, rest = {}) => ({ id: 'rv', type: 'revolve', sketch: sketch.id, profiles: keys(sketch), axis: { origin: 'Y' }, angle: 360, extent: { type: 'full' }, operation: 'new', ...rest });

test('Revolve: a rectangle turned about an origin axis and an offset sketch line (Pappus)', () => {
  const sketch = ring();
  // About Y: centroid at x = 8, area 40.
  near(assert, run([sketch, revolve(sketch)]).volume, 2 * PI * 8 * 40, 1e-7);
  near(assert, run([sketch, revolve(sketch, { extent: undefined, angle: 90 })]).volume, PI / 2 * 8 * 40, 1e-7);
  near(assert, run([sketch, revolve(sketch, { extent: undefined, angle: -90 })]).volume, PI / 2 * 8 * 40, 1e-7);
  // About the construction line at u = 2: centroid 6 from the axis.
  const offset = { sketch: 'sk', entity: 'ax' };
  near(assert, run([sketch, revolve(sketch, { axis: offset })]).volume, 2 * PI * 6 * 40, 1e-7);
  near(assert, run([sketch, revolve(sketch, { axis: offset, extent: undefined, angle: 90 })]).volume, PI / 2 * 6 * 40, 1e-7);
});

test('Revolve: Two Sides and Symmetric turn each way from the profile', () => {
  const sketch = ring();
  const quarter = PI / 2 * 8 * 40;
  const two = run([sketch, revolve(sketch, { extent: undefined, direction: 'two', angle: 30, angle2: 60 })]);
  near(assert, two.volume, quarter, 1e-7);
  // The 30° side turns +Y-right-handed (x toward -z); the 60° side the other way (toward +z).
  const zs = two.faces.flatMap((face) => [face.bounds.min[2], face.bounds.max[2]]);
  near(assert, Math.max(...zs), 10 * Math.sin(60 * RAD), 1e-6);
  near(assert, -Math.min(...zs), 10 * Math.sin(30 * RAD), 1e-6);
  near(assert, run([sketch, revolve(sketch, { extent: undefined, direction: 'symmetric', angle: 45 })]).volume, quarter, 1e-7);
});

test('Revolve To Object stops in a plane through the axis', () => {
  const sketch = ring();
  // YZ contains the Y axis; turning +X about +Y reaches it after 90°.
  const toYZ = run([sketch, revolve(sketch, { extent: { type: 'object', object: { kind: 'plane', ref: { origin: 'YZ' } } }, angle: 1 })]);
  near(assert, toYZ.volume, PI / 2 * 8 * 40, 1e-7);
  // The profile's own plane is reached on its far side, after 180°.
  near(assert, run([sketch, revolve(sketch, { extent: { type: 'object', object: { kind: 'plane', ref: { origin: 'XY' } } }, angle: 1 })]).volume, PI * 8 * 40, 1e-7);
  // XZ (y = 0) runs along the profile's bottom edge: it is touched where the profile starts, so the revolve cannot end on it.
  refused([sketch, revolve(sketch, { extent: { type: 'object', object: { kind: 'plane', ref: { origin: 'XZ' } } }, angle: 1 })], /touches or crosses the profile/);
});

// The ring (x 6..10, y 0..10) turned about +Y: a point at radius r is at (r cos t, y, -r sin t). Where the object stops each radius
// at angle t(r) (first contact), the revolved volume is h * integral of t(r) r dr over 6..10 (h = 10), by the radius shells.
const simpson = (f, a, b, n = 4000) => { const h = (b - a) / n; let sum = f(a) + f(b); for (let i = 1; i < n; i++) sum += f(a + i * h) * (i % 2 ? 4 : 2); return sum * h / 3; };
const shells = (angle) => 10 * simpson((r) => angle(r) * r, 6, 10);
const objectRevolve = (sketch, object) => revolve(sketch, { extent: { type: 'object', object }, angle: 90 });

test('Revolve To Object off the axis: a plane, a flat face, a body and a curved face', () => {
  const sketch = ring();
  // The YZ plane moved to x = -3 (parallel to the axis, off it): t(r) = acos(-3 / r); exactly (r²/2) acos(-3/r) + (3/2) sqrt(r² - 9).
  const F = (r) => r * r / 2 * Math.acos(-3 / r) + 1.5 * Math.sqrt(r * r - 9);
  const offPlane = { kind: 'plane', ref: { frame: { axis: 'x', sign: 1, offset: -3 } } };
  near(assert, run([sketch, objectRevolve(sketch, offPlane)]).volume, 10 * (F(10) - F(6)), 1e-7);
  // A box below the ring (z -25..-5): its top face and the box itself stop it at z = -5, t(r) = asin(5 / r); exactly
  // (r²/2) asin(5/r) + (5/2) sqrt(r² - 25).
  const G = (r) => r * r / 2 * Math.asin(5 / r) + 2.5 * Math.sqrt(r * r - 25);
  const box = boxFeature({ id: 'bx', placement: { origin: 'XY' }, u: -20, v: -5, length: 40, width: 20, height: 20, lift: -25 });
  const top = run([sketch, box]).faces.find((face) => face.body === 'bx' && face.normal === '+z');
  const swept = 10 * (G(10) - G(6));
  near(assert, run([sketch, box, objectRevolve(sketch, { kind: 'face', body: 'bx', index: top.index, center: top.center, planar: true })]).volume - 16000, swept, 1e-7);
  near(assert, run([sketch, box, objectRevolve(sketch, { kind: 'body', body: 'bx' })]).volume - 16000, swept, 1e-7);
  // A cylinder along Y, centred at x = 0, z = -20, radius 16: first contact where r² + 400 - 40 r sin t = 256.
  const cylinder = { id: 'cy', type: 'cylinder', operation: 'new', placement: { origin: 'XZ' }, u: 0, v: -20, diameter: 32, height: 40, lift: -20 };
  const mesh = run([sketch, cylinder]);
  const wall = mesh.faces.find((face) => face.body === 'cy' && face.surface === 'CYLINDRE');
  const cylinderVolume = Math.PI * 256 * 40;
  const expected = shells((r) => Math.asin((r * r + 144) / (40 * r)));
  near(assert, run([sketch, cylinder, objectRevolve(sketch, { kind: 'face', body: 'cy', index: wall.index, center: wall.center, planar: false })]).volume - cylinderVolume, expected, 1e-6);
  near(assert, run([sketch, cylinder, objectRevolve(sketch, { kind: 'body', body: 'cy' })]).volume - cylinderVolume, expected, 1e-6);
});

test('Revolve To Object refuses an object it never meets or only partly covers', () => {
  const sketch = ring();
  // x = 30 is beyond every radius: the profile turns all the way round without meeting it.
  refused([sketch, objectRevolve(sketch, { kind: 'plane', ref: { frame: { axis: 'x', sign: 1, offset: 30 } } })], /never meets the object/);
  // A box under only half of the ring's height (y 0..5): the other half would turn on past it.
  const half = boxFeature({ id: 'bx', placement: { origin: 'XY' }, u: -20, v: -5, length: 40, width: 10, height: 20, lift: -25 });
  refused([sketch, half, objectRevolve(sketch, { kind: 'body', body: 'bx' })], /does not cover the whole profile/);
});

test('Revolve refuses a profile crossing the axis, an axis off the profile plane and a curved axis', () => {
  const across = rectangle(4, 10, { id: 'sk', u: -2 });
  refused([across, revolve(across)], /crosses the axis/);
  const sketch = ring();
  refused([sketch, revolve(sketch, { axis: { origin: 'Z' } })], /lie in the plane of the profile/);
  const circle = circleSketch(2, [10, 10], { id: 'c' });
  refused([sketch, circle, revolve(sketch, { axis: { sketch: 'c', entity: 'e1' } })], /straight sketch line/);
  refused([sketch, revolve(sketch, { axis: { sketch: 'sk', entity: 'gone' } })], /axis is not available/);
});

test('Revolve operations: Join to a body, Cut a groove, inferred default', () => {
  const sketch = ring();
  const box = boxFeature({ id: 'b1', placement: { origin: 'XY' }, u: -20, v: 0, length: 40, width: 10, height: 5 });
  // A box -20..20 x 0..10 x 0..5 (2000 mm³); the ring (r 6..10, y 0..10) overlaps it.
  const ringVolume = 2 * PI * 8 * 40;
  const cut = run([box, sketch, revolve(sketch, { operation: 'cut' })]);
  assert.ok(cut.volume < 2000 && cut.volume > 2000 - ringVolume, `${cut.volume}`);
  const evaluator = createDocumentEvaluator();
  const inferred = evaluator.evaluate(resolveFeatures([box, sketch, revolve(sketch)]), { inferProfileOperation: 'rv' });
  assert.equal(inferred.operation, 'cut');
  evaluator.dispose();
  const join = run([box, sketch, revolve(sketch, { operation: 'join' })]);
  assert.equal(join.bodies.length, 1);
  near(assert, join.volume, 2000 + ringVolume - (2000 - cut.volume), 1e-6);
});

test('Revolve of a planar body face', () => {
  const box = boxFeature({ id: 'b1', placement: { origin: 'XY' }, u: 6, v: 0, length: 4, width: 10, height: 2 });
  const mesh = run([box]);
  // The bottom face lies in XY (z = 0): x 6..10, y 0..10, which turns about Y.
  const bottom = mesh.faces.find((face) => face.normal === '-z');
  const face = { kind: 'face', body: 'b1', index: bottom.index, center: bottom.center, planar: true };
  const result = run([box, { id: 'rv', type: 'revolve', face, axis: { origin: 'Y' }, angle: -90, operation: 'new' }]);
  near(assert, result.volume - 80, PI / 2 * 8 * 40, 1e-6);
});

// Path sketches on XZ: (u, v) is world (x, z).
const pathSketch = (lines, arcs = {}, points = {}) => sketchOf({ id: 'path', placement: { origin: 'XZ' }, points, lines, arcs });
const sweep = (profile, path, rest = {}) => ({ id: 'sw', type: 'sweep', sketch: profile.id, profiles: keys(profile), path, operation: 'new', ...rest });

test('Sweep: a circle along a straight line and a quarter arc', () => {
  const circle = circleSketch(2, [0, 0], { id: 'c' });
  const straight = pathSketch({ l1: ['p1', 'p2'] }, {}, { p1: [0, 0], p2: [0, 10] });
  near(assert, run([circle, straight, sweep(circle, [{ sketch: 'path', entity: 'l1' }])]).volume, PI * 4 * 10, 1e-6);
  near(assert, run([circle, straight, sweep(circle, [{ sketch: 'path', entity: 'l1' }], { orientation: 'parallel' })]).volume, PI * 4 * 10, 1e-6);
  near(assert, run([circle, straight, sweep(circle, [{ sketch: 'path', entity: 'l1' }], { distance: 0.25 })]).volume, PI * 4 * 2.5, 1e-6);
  // Quarter arc of radius 20 about (20, 0), from the origin up to (20, 20): Pappus, area 4π along 10π.
  const arc = pathSketch({}, { a1: ['k', 'p1', 'p2', false] }, { k: [20, 0], p1: [0, 0], p2: [20, 20] });
  near(assert, run([circle, arc, sweep(circle, [{ sketch: 'path', entity: 'a1' }])]).volume, 4 * PI * 10 * PI, 1e-4);
  near(assert, run([circle, arc, sweep(circle, [{ sketch: 'path', entity: 'a1' }], { distance: 0.5 })]).volume, 4 * PI * 5 * PI, 1e-4);
});

test('Sweep: a chain of a line and a tangent arc, given in either order', () => {
  const circle = circleSketch(2, [0, 0], { id: 'c' });
  // Up 10 along z, then a quarter arc of radius 10 about (10, 10) to (10, 20).
  const chain = pathSketch({ l1: ['p1', 'p2'] }, { a1: ['k', 'p2', 'p3', false] }, { p1: [0, 0], p2: [0, 10], k: [10, 10], p3: [10, 20] });
  const expected = PI * 4 * (10 + 5 * PI);
  near(assert, run([circle, chain, sweep(circle, [{ sketch: 'path', entity: 'l1' }, { sketch: 'path', entity: 'a1' }])]).volume, expected, 1e-4);
  refused([circle, chain, sweep(circle, [{ sketch: 'path', entity: 'a1' }, { sketch: 'path', entity: 'gone' }])], /Path curve 2 is not available/);
  const apart = pathSketch({ l1: ['p1', 'p2'], l2: ['p3', 'p4'] }, {}, { p1: [0, 0], p2: [0, 10], p3: [5, 20], p4: [5, 30] });
  refused([circle, apart, sweep(circle, [{ sketch: 'path', entity: 'l1' }, { sketch: 'path', entity: 'l2' }])], /not connected/);
  // A path in the profile plane sweeps nothing.
  const flat = sketchOf({ id: 'flat', points: { p1: [0, 0], p2: [10, 0] }, lines: { l1: ['p1', 'p2'] } });
  refused([circle, flat, sweep(circle, [{ sketch: 'flat', entity: 'l1' }])], /starts along the profile plane/);
});

test('Sweep taper widens or narrows the profile linearly along the path (exact cone frustum)', () => {
  const circle = circleSketch(2, [0, 0], { id: 'c' });
  const straight = pathSketch({ l1: ['p1', 'p2'] }, {}, { p1: [0, 0], p2: [0, 10] });
  const frustum = (r, h, deg) => { const s = r + h * Math.tan(deg * RAD); return PI * h / 3 * (r * r + r * s + s * s); };
  near(assert, run([circle, straight, sweep(circle, [{ sketch: 'path', entity: 'l1' }], { taper: 5 })]).volume, frustum(2, 10, 5), 1e-5);
  near(assert, run([circle, straight, sweep(circle, [{ sketch: 'path', entity: 'l1' }], { taper: -5 })]).volume, frustum(2, 10, -5), 1e-5);
  refused([circle, straight, sweep(circle, [{ sketch: 'path', entity: 'l1' }], { taper: -20 })], /shrinks the profile to nothing/);
  // Along curves the law follows arc length, so a centred circle still sweeps ∫ π (r + s tan a)² ds (Pappus, section by section).
  const arc = pathSketch({}, { a1: ['k', 'p1', 'p2', false] }, { k: [20, 0], p1: [0, 0], p2: [20, 20] });
  near(assert, run([circle, arc, sweep(circle, [{ sketch: 'path', entity: 'a1' }], { taper: 3 })]).volume, frustum(2, 10 * PI, 3), 1e-4);
  const chain = pathSketch({ l1: ['p1', 'p2'] }, { a1: ['k', 'p2', 'p3', false] }, { p1: [0, 0], p2: [0, 10], k: [10, 10], p3: [10, 20] });
  near(assert, run([circle, chain, sweep(circle, [{ sketch: 'path', entity: 'l1' }, { sketch: 'path', entity: 'a1' }], { taper: 3 })]).volume, frustum(2, 10 + 5 * PI, 3), 1e-4);
});

test('Sweep of a profile with a hole keeps the hole', () => {
  const tube = sketchOf({ id: 'c', points: { o: [0, 0] }, circles: { e1: ['o', 3], e2: ['o', 1] } });
  const outer = analyzeSketch(tube).profiles.find((profile) => profile.holes.length);
  const straight = pathSketch({ l1: ['p1', 'p2'] }, {}, { p1: [0, 0], p2: [0, 10] });
  const result = run([tube, straight, { ...sweep(tube, [{ sketch: 'path', entity: 'l1' }]), profiles: [outer.key] }]);
  near(assert, result.volume, PI * (9 - 1) * 10, 1e-6);
});

// Squares on XY at height `z` (an axis-aligned frame plane), centred on (cx, cy).
const square = (id, side, z, [cx, cy] = [5, 5]) => sketchOf({ id, placement: z ? { frame: { axis: 'z', sign: 1, offset: z } } : { origin: 'XY' }, ...rectParts(side, side, cx - side / 2, cy - side / 2) });
const loft = (sections, rest = {}) => ({ id: 'lf', type: 'loft', sections, operation: 'new', ...rest });
const section = (sketch) => ({ sketch: sketch.id, profile: keys(sketch)[0] });

test('Loft: equal squares make a prism, a smaller square a frustum, a point a pyramid', () => {
  const a = square('a', 10, 0), b = square('b', 10, 10), c = square('c', 4, 10);
  near(assert, run([a, b, loft([section(a), section(b)])]).volume, 1000, 1e-6);
  near(assert, run([a, c, loft([section(a), section(c)])]).volume, 10 / 3 * (100 + 16 + 40), 1e-6);
  const apex = sketchOf({ id: 'p', placement: { frame: { axis: 'z', sign: 1, offset: 10 } }, points: { t: [5, 5] } });
  near(assert, run([a, apex, loft([section(a), { sketch: 'p', point: 't' }])]).volume, 1000 / 3, 1e-6);
  // A circle to a square: different edge counts are matched by OCCT and give one valid solid between the two prisms.
  const round = circleSketch(5, [5, 5], { id: 'r', placement: { frame: { axis: 'z', sign: 1, offset: 10 } } });
  const mixed = run([a, round, loft([section(a), section(round)])]);
  assert.ok(mixed.volume > 25 * PI * 10 * 0.9 && mixed.volume < 1000, `${mixed.volume}`);
});

test('Loft through three sections, closed back to the first', () => {
  const plane = (degrees) => { const t = degrees * RAD; return { frame: { origin: [0, 0, 0], right: [Math.cos(t), Math.sin(t), 0], up: [0, 0, 1] } }; };
  const sections = [0, 120, 240].map((degrees, index) => circleSketch(2, [10, 0], { id: `r${index}`, placement: plane(degrees) }));
  const closed = run([...sections, loft(sections.map(section), { closed: true })]);
  const torus = 2 * PI * 10 * PI * 4;
  assert.ok(Math.abs(closed.volume - torus) < 0.25 * torus, `${closed.volume} vs ${torus}`);
  assert.equal(closed.bodies.length, 1);
});

// A square of side `side` with a square hole of side `hole`, both centred on (cx, cy), at height z: the ring profile.
const holedSquare = (id, side, hole, z, [cx, cy] = [5, 5]) => sketchOf({ id, placement: z ? { frame: { axis: 'z', sign: 1, offset: z } } : { origin: 'XY' },
  points: { ...rectParts(side, side, cx - side / 2, cy - side / 2).points, ...rectParts(hole, hole, cx - hole / 2, cy - hole / 2, 'h').points },
  lines: { ...rectParts(side, side, cx - side / 2, cy - side / 2).lines, ...rectParts(hole, hole, cx - hole / 2, cy - hole / 2, 'h').lines } });
const ringSection = (sketch) => ({ sketch: sketch.id, profile: analyzeSketch(sketch).profiles.find((profile) => profile.holes.length).key });
const frustumVolume = (h, a1, a2) => h / 3 * (a1 + a2 + Math.sqrt(a1 * a2));

test('Loft carries holes through: the outer loft less the loft of each matched hole', () => {
  // Equal rings: a square tube, (100 - 16) x 10.
  const a = holedSquare('a', 10, 4, 0), b = holedSquare('b', 10, 4, 10);
  near(assert, run([a, b, loft([ringSection(a), ringSection(b)])]).volume, 840, 1e-6);
  // A ring narrowing to a smaller ring: frustum 10 -> 4 less frustum 4 -> 2.
  const c = holedSquare('c', 4, 2, 10);
  near(assert, run([a, c, loft([ringSection(a), ringSection(c)])]).volume, frustumVolume(10, 100, 16) - frustumVolume(10, 16, 4), 1e-6);
  // Offset profiles: the hole follows its own profile's shift (an oblique tube has the same volume, Cavalieri).
  const d = holedSquare('d', 10, 4, 10, [25, 5]);
  near(assert, run([a, d, loft([ringSection(a), ringSection(d)])]).volume, 840, 1e-6);
});

test('Loft refuses holes it cannot carry and a body face that is gone', () => {
  const a = square('a', 10, 0);
  const holed = sketchOf({ id: 'h', placement: { frame: { axis: 'z', sign: 1, offset: 10 } }, points: { o: [5, 5] }, circles: { e1: ['o', 4], e2: ['o', 1] } });
  const outer = analyzeSketch(holed).profiles.find((profile) => profile.holes.length);
  refused([a, holed, loft([section(a), { sketch: 'h', profile: outer.key }])], /same number of holes/);
  const ring0 = holedSquare('r0', 10, 4, 0);
  const apex = sketchOf({ id: 'p', placement: { frame: { axis: 'z', sign: 1, offset: 10 } }, points: { t: [5, 5] } });
  refused([ring0, apex, loft([ringSection(ring0), { sketch: 'p', point: 't' }])], /ends at a point cannot carry holes/);
  // Two holes side by side below, one above the other on top: each could go to either, so the loft does not guess.
  const twoHoles = (id, z, [h1, h2]) => sketchOf({ id, placement: z ? { frame: { axis: 'z', sign: 1, offset: z } } : { origin: 'XY' },
    points: { ...rectParts(10, 10, 0, 0).points, ...rectParts(2, 2, h1[0] - 1, h1[1] - 1, 'a').points, ...rectParts(2, 2, h2[0] - 1, h2[1] - 1, 'b').points },
    lines: { ...rectParts(10, 10, 0, 0).lines, ...rectParts(2, 2, h1[0] - 1, h1[1] - 1, 'a').lines, ...rectParts(2, 2, h2[0] - 1, h2[1] - 1, 'b').lines } });
  const below = twoHoles('t0', 0, [[3, 5], [7, 5]]), above = twoHoles('t1', 10, [[5, 3], [5, 7]]);
  refused([below, above, loft([ringSection(below), ringSection(above)])], /cannot be paired unambiguously/);
  // The same holes straight above each other are paired and lofted: 10 x 10 x 10 less two 2 x 2 x 10 bores.
  const straight = twoHoles('t2', 10, [[3, 5], [7, 5]]);
  near(assert, run([below, straight, loft([ringSection(below), ringSection(straight)])]).volume, 1000 - 2 * 40, 1e-6);
  refused([a, loft([section(a), { face: { kind: 'face', body: 'nobody', index: 0, center: [0, 0, 0], planar: true } }])], /no longer exists/);
});

test('Loft between a sketch profile and a planar face of a body', () => {
  const box = boxFeature({ id: 'b1', placement: { origin: 'XY' }, u: 0, v: 0, length: 10, width: 10, height: 2 });
  const top = run([box]).faces.find((face) => face.normal === '+z');
  const c = square('c', 4, 12);
  const result = run([box, c, loft([{ face: { kind: 'face', body: 'b1', index: top.index, center: top.center, planar: true } }, section(c)], { operation: 'join' })]);
  assert.equal(result.bodies.length, 1);
  near(assert, result.volume, 200 + 10 / 3 * (100 + 16 + 40), 1e-6);
});

test('Pattern (Features) repeats a revolve exactly', () => {
  const sketch = ring();
  const pattern = { id: 'pt', type: 'pattern', kind: 'rectangular', objectType: 'features', objects: ['rv'], directions: [{ reference: { origin: 'X' }, count: 2, spacing: 30 }] };
  const result = run([sketch, revolve(sketch), pattern]);
  assert.equal(result.bodies.length, 2);
  near(assert, result.volume, 2 * 2 * PI * 8 * 40, 1e-6);
});

test('the new bodies behave like any other: curved faces are pickable records, edges are listed, Fillet, Shell and Combine work', () => {
  const sketch = ring();
  const features = [sketch, revolve(sketch)];
  const mesh = run(features);
  // A ring about Y: two flat annuli, an outer and an inner cylinder. Every face has its exact index and centre.
  assert.ok(mesh.faces.every((face) => Number.isInteger(face.index) && face.center?.length === 3));
  assert.deepEqual([...new Set(mesh.faces.map((face) => face.surface))].sort(), ['CYLINDRE', 'PLANE']);
  assert.ok(mesh.selectionEdges.length >= 4);
  const rim = mesh.edges.find((edge) => edge.body === 'rv');
  assert.ok(rim, 'its circular edges can be rounded');
  const filleted = run([...features, { id: 'fl', type: 'round', body: 'rv', edges: [{ a: rim.a, m: rim.m, b: rim.b }], kind: 'fillet', size: 1 }]);
  assert.ok(filleted.volume < mesh.volume && filleted.volume > mesh.volume - 100, `${filleted.volume}`);
  const shelled = run([...features, { id: 'sh', type: 'shell', body: 'rv', faces: [], direction: 'inside', kind: 'sharp', insideThickness: 1 }]);
  assert.ok(shelled.volume < mesh.volume && shelled.volume > 0);
  // A loft's B-spline side faces are meshed and listed too, and a box combines with it.
  const a = square('a', 10, 0), round = circleSketch(4, [5, 5], { id: 'r', placement: { frame: { axis: 'z', sign: 1, offset: 10 } } });
  const lofted = run([a, round, loft([section(a), section(round)])]);
  assert.ok(lofted.faces.some((face) => face.surface === 'BSPLINE_SURFACE' || face.surface === 'BEZIER_SURFACE' || face.plane === null));
  assert.ok(lofted.selectionEdges.every((edge) => edge.points.every(Number.isFinite)));
  const box = boxFeature({ id: 'bx', placement: { origin: 'XY' }, u: 0, v: 0, length: 10, width: 10, height: 2 });
  const combined = run([a, round, loft([section(a), section(round)]), box, { id: 'cb', type: 'combine', target: 'lf', tools: ['bx'], operation: 'join', keep: false }]);
  assert.equal(combined.bodies.length, 1);
  // The loft narrows above z = 0, so the box's corners add to it: more than the loft, less than loft + box.
  assert.ok(combined.volume > lofted.volume + 1e-6 && combined.volume < lofted.volume + 200, `${combined.volume}`);
});

test('upstream sketch edits rebuild the revolve; a missing axis, path or profile becomes a repairable error of that step', () => {
  const sketch = ring();
  const wider = { ...sketch, points: sketch.points.map((point) => (point.id === 'p2' || point.id === 'p3' ? { ...point, u: 12 } : point)) };
  // Profile u 6..12 (area 60, centroid 9) about the line at u = 2: 2π · 7 · 60.
  near(assert, run([wider, revolve(wider, { axis: { sketch: 'sk', entity: 'ax' }, profiles: keys(sketch) })]).volume, 2 * PI * 7 * 60, 1e-7);
  const noAxis = { ...sketch, entities: sketch.entities.filter((entity) => entity.id !== 'ax') };
  assert.throws(() => run([noAxis, revolve(noAxis, { axis: { sketch: 'sk', entity: 'ax' } })]), (error) => error.featureId === 'rv' && /axis is not available/.test(error.message));
  const open = { ...sketch, entities: sketch.entities.filter((entity) => entity.id !== 'e2') };
  assert.throws(() => run([open, revolve(sketch)]), (error) => error.featureId === 'rv');
});
