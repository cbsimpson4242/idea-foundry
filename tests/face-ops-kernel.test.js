// Exact OCCT results of the face-level Modify steps (face-ops-kernel.js) and the deeper Fillet/Chamfer options, checked against
// closed-form volumes on boxes, cylinders, a revolved tube and a lofted frustum.
import assert from 'node:assert/strict';
import { before, test } from 'node:test';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { evaluateDocument, initializeKernel } from '../src/kernel.js';
import { resolveFeatures } from '../src/document.js';
import { shellFaceReference } from '../src/shell.js';
import { analyzeSketch } from '../src/sketch-profiles.js';
import { circleSketch, near, rectParts, sketchOf } from './sketch-fixtures.js';

before(async () => initializeKernel({ wasmBinary: await readFile(fileURLToPath(import.meta.resolve('replicad-opencascadejs/wasm'))) }));

const PI = Math.PI;
const run = (features) => evaluateDocument(resolveFeatures(features));
const refused = (features, pattern) => assert.throws(() => run(features), pattern);
const box = { id: 'f1', type: 'box', operation: 'new', placement: { origin: 'XY' }, u: 0, v: 0, length: 40, width: 30, height: 20 };
const cylinder = { id: 'f1', type: 'cylinder', operation: 'new', placement: { origin: 'XY' }, u: 0, v: 0, diameter: 20, height: 20 };
const facesOf = (features, pick) => run(features).faces.filter(pick).map(shellFaceReference);
const faceOf = (features, pick) => { const found = facesOf(features, pick); assert.equal(found.length, 1, 'one face matches'); return found; };
const top = (face) => face.normal === '+z';
const wall = (face) => face.surface === 'CYLINDRE';
const sideFaces = (face) => face.plane && ['+x', '-x', '+y', '-y'].includes(face.normal);
const bodyFaces = (mesh, body) => mesh.faces.filter((face) => face.body === body).length;
const keys = (sketch) => analyzeSketch(sketch).profiles.map((profile) => profile.key);

// A 4 x 10 rectangle (u 6..10) turned about Y: a tube, inner radius 6, outer 10, 10 long along Y.
const ring = sketchOf({ id: 'sk', ...rectParts(4, 10, 6, 0) });
const tube = [ring, { id: 'rv', type: 'revolve', sketch: 'sk', profiles: keys(ring), axis: { origin: 'Y' }, angle: 360, extent: { type: 'full' }, operation: 'new' }];
// A 10 x 10 square at z = 0 lofted to a 4 x 4 square at z = 10: a frustum of a pyramid.
const square = (id, side, z) => sketchOf({ id, placement: z ? { frame: { axis: 'z', sign: 1, offset: z } } : { origin: 'XY' }, ...rectParts(side, side, 5 - side / 2, 5 - side / 2) });
const sa = square('sa', 10, 0), sb = square('sb', 4, 10);
const frustum = [sa, sb, { id: 'lf', type: 'loft', sections: [{ sketch: 'sa', profile: keys(sa)[0] }, { sketch: 'sb', profile: keys(sb)[0] }], operation: 'new' }];

// ---- Offset Face ---------------------------------------------------------------------------
test('Offset Face moves a box face out and in; neighbours follow', () => {
  const faces = faceOf([box], top);
  near(assert, run([box, { id: 'f2', type: 'offset-face', body: 'f1', faces, distance: 5 }]).volume, 40 * 30 * 25);
  const inward = run([box, { id: 'f2', type: 'offset-face', body: 'f1', faces, distance: -5 }]);
  near(assert, inward.volume, 40 * 30 * 15);
  assert.equal(bodyFaces(inward, 'f1'), 6, 'the extended walls are single faces again');
});
test('Offset Face changes a cylinder wall radius exactly', () => {
  const faces = faceOf([cylinder], wall);
  near(assert, run([cylinder, { id: 'f2', type: 'offset-face', body: 'f1', faces, distance: 2 }]).volume, PI * 144 * 20);
  near(assert, run([cylinder, { id: 'f2', type: 'offset-face', body: 'f1', faces, distance: -3 }]).volume, PI * 49 * 20);
});
test('Offset Face on a revolved tube: outer and inner walls', () => {
  const outer = faceOf(tube, (face) => wall(face) && face.bounds.max[0] > 9.9);
  const inner = faceOf(tube, (face) => wall(face) && face.bounds.max[0] < 6.1);
  near(assert, run([...tube, { id: 'f9', type: 'offset-face', body: 'rv', faces: outer, distance: 1 }]).volume, PI * (121 - 36) * 10);
  // The inner wall's outward normal points at the axis: a positive offset narrows the bore.
  near(assert, run([...tube, { id: 'f9', type: 'offset-face', body: 'rv', faces: inner, distance: 1 }]).volume, PI * (100 - 25) * 10);
});
test('Offset Face on a lofted frustum extends the slanted sides', () => {
  const lid = faceOf(frustum, (face) => face.normal === '+z');
  // Sides shrink 0.6 per mm of height: at z = 12 the square is 2.8 wide.
  near(assert, run([...frustum, { id: 'f9', type: 'offset-face', body: 'lf', faces: lid, distance: 2 }]).volume, 12 / 3 * (100 + 2.8 * 2.8 + 10 * 2.8), 1e-6);
});
test('Offset Face refuses a collapsing offset', () => {
  refused([box, { id: 'f2', type: 'offset-face', body: 'f1', faces: faceOf([box], top), distance: -25 }], /collapses/);
});

// A collapsing curved face is refused, never wrapped through its axis (OCCT's offset of a cylinder by more than its radius is the
// cylinder of radius |r - d|, which used to reopen a hole that was being closed).
const throughHole = (diameter = 10, u = 20, v = 15, id = 'f2') => ({ id, type: 'cylinder', operation: 'cut', placement: { origin: 'XY' }, u, v, diameter, height: 20 });
const offsetOf = (features, faces, distance, body = 'f1') => [...features, { id: 'x1', type: 'offset-face', body, faces, distance }];
test('Offset Face on a through-hole wall narrows the bore exactly and refuses to pass zero radius', () => {
  const drilled = [box, throughHole()];
  const mesh = run(drilled);
  const [record] = mesh.faces.filter(wall);
  const { radius, limit, ...kind } = record.collapse;
  assert.deepEqual(kind, { surface: 'cylinder', shrinks: 1, hole: true }, 'the face record carries the limit');
  near(assert, radius, 5, 1e-12);
  near(assert, limit, 5, 1e-12);
  const faces = [shellFaceReference(record)];
  for (const d of [1, 4.9, -3]) {
    const result = run(offsetOf(drilled, faces, d));
    near(assert, result.volume, 24000 - PI * (5 - d) ** 2 * 20);
    near(assert, result.faces.find(wall).cylinder.radius, 5 - d, 1e-9);
  }
  for (const d of [5, 6, 10, 115]) refused(offsetOf(drilled, faces, d), /collapses the cylindrical hole wall: its radius \(5 mm\) would shrink to zero\. Keep the distance under 5 mm\. To close the hole, select all of its faces and use Modify ▸ Delete/);
  // With two bores selected the narrower one sets the limit.
  const two = [box, throughHole(10, 12, 15), throughHole(6, 30, 15, 'f3')];
  const walls = facesOf(two, wall);
  assert.equal(walls.length, 2);
  near(assert, run(offsetOf(two, walls, 2)).volume, 24000 - PI * (9 + 1) * 20);
  refused(offsetOf(two, walls, 3), /radius \(3 mm\)/);
});
test('Offset Face on a boss, a ball, a groove and a cone: each stops where its face would collapse', () => {
  const boss = [box, { id: 'f2', type: 'cylinder', operation: 'join', placement: { face: { feature: 'f1', normal: '+z' } }, u: 20, v: 15, diameter: 10, height: 10 }];
  const bossWall = faceOf(boss, wall);
  near(assert, run(offsetOf(boss, bossWall, 3)).volume, 24000 + PI * 64 * 10);
  near(assert, run(offsetOf(boss, bossWall, -4.5)).volume, 24000 + PI * 0.25 * 10);
  refused(offsetOf(boss, bossWall, -5), /collapses the cylindrical face: its radius \(5 mm\).*Keep the distance above -5 mm\.$/);
  // A spherical pocket of radius 8 (half a ball cut into the top face) and a toroidal groove with a 2 mm tube.
  const pocket = [box, { id: 'f2', type: 'sphere', operation: 'cut', placement: { frame: { axis: 'z', sign: 1, offset: 20 } }, u: 20, v: 15, diameter: 16 }];
  const ball = facesOf(pocket, (face) => face.surface === 'SPHERE');
  near(assert, run(offsetOf(pocket, ball, 6)).volume, 24000 - 2 / 3 * PI * 8);
  refused(offsetOf(pocket, ball, 8), /spherical hole wall: its radius \(8 mm\)/);
  const groove = [box, { id: 'f2', type: 'torus', operation: 'cut', placement: { frame: { axis: 'z', sign: 1, offset: 20 } }, u: 20, v: 15, diameter: 16, tube: 4, position: 'center' }];
  refused(offsetOf(groove, facesOf(groove, (face) => face.surface === 'TORUS'), 2), /toroidal face: its tube radius \(2 mm\)/);
  // An inside corner's fillet is concave but no hole: no Delete hint.
  const notch = [box, { id: 'f2', type: 'box', operation: 'cut', placement: { origin: 'XY' }, u: 20, v: 0, length: 20, width: 15, height: 20 }];
  const inner = { a: [20, 15, 0], m: [20, 15, 10], b: [20, 15, 20] };
  const corner = [...notch, { id: 'f3', type: 'round', body: 'f1', edges: [inner], kind: 'fillet', size: 3 }];
  const blend = facesOf(corner, wall);
  assert.equal(blend.length, 1);
  assert.deepEqual(run(corner).faces.find(wall).collapse.shrinks, 1);
  assert.throws(() => run(offsetOf(corner, blend, 3)), (error) => /collapses the cylindrical face: its radius \(3 mm\)/.test(error.message) && !/Delete/.test(error.message));
  // A cone frustum (radius 8 at z = 0 to 3 at z = 10, semi-angle atan 0.5): an inward offset by d takes d / cos from every radius
  // at the flat ends, until its apex would pass the top at 3 * cos = 2.683 mm.
  const trapezoid = sketchOf({ id: 'tr', placement: { origin: 'XZ' }, points: { a: [0, 0], b: [8, 0], c: [3, 10], d: [0, 10] }, lines: { e1: ['a', 'b'], e2: ['b', 'c'], e3: ['c', 'd'], e4: ['d', 'a'] } });
  const frustumCone = [trapezoid, { id: 'rv', type: 'revolve', sketch: 'tr', profiles: keys(trapezoid), axis: { origin: 'Z' }, angle: 360, extent: { type: 'full' }, operation: 'new' }];
  const coneFace = facesOf(frustumCone, (face) => face.surface === 'CONE');
  const cos = 2 / Math.sqrt(5);
  const frustumVolume = (d) => { const [a, b] = [8 - d / cos, 3 - d / cos]; return PI * 10 / 3 * (a * a + a * b + b * b); };
  near(assert, run(offsetOf(frustumCone, coneFace, -2.5, 'rv')).volume, frustumVolume(2.5));
  near(assert, run(offsetOf(frustumCone, coneFace, 1, 'rv')).volume, frustumVolume(-1));
  refused(offsetOf(frustumCone, coneFace, -3, 'rv'), /conical face: its apex would pass the face's narrow end \(radius 3 mm\)\. Keep the distance above -2\.683 mm/);
});
test('A countersink held by its bore offsets past the apex rule; a pointed drill tip cannot be shrunk', () => {
  const top = { kind: 'face', body: 'f1', index: 5, center: [20, 15, 20], planar: true, source: { feature: 'f1', normal: '+z' } };
  const hole = (rest) => ({ id: 'h1', type: 'hole', placement: 'point', face: top, point: [20, 15, 20], holeType: 'simple', tap: 'simple', diameter: 6, ...rest });
  // A 90° countersink from radius 10 down to the 3 mm bore: an offset d into the hole leaves it radius 10 - d * sqrt(2) at the top.
  const sunk = [box, hole({ holeType: 'countersink', csinkDiameter: 20, csinkAngle: 90, extent: 'all' })];
  const removed = (top) => PI * 9 * 20 + PI * (top - 3) / 3 * (top * top + 3 * top + 9) - PI * 9 * (top - 3);
  const cone = facesOf(sunk, (face) => face.surface === 'CONE');
  near(assert, run(sunk).volume, 24000 - removed(10));
  near(assert, run(offsetOf(sunk, cone, 3)).volume, 24000 - removed(10 - 3 * Math.SQRT2));
  const blind = [box, hole({ extent: 'distance', depth: 10, drillPoint: 'angle', drillAngle: 90 })];
  refused(offsetOf(blind, facesOf(blind, (face) => face.surface === 'CONE'), 1), /conical hole wall: it already ends at its apex/);
});

// ---- Delete Face -----------------------------------------------------------------------------
const edgeX = { a: [0, 0, 20], m: [20, 0, 20], b: [40, 0, 20] };
const fillet = { id: 'f2', type: 'round', body: 'f1', edges: [edgeX], kind: 'fillet', size: 4 };
test('Delete Face removes a fillet and restores the sharp edge', () => {
  const rounded = run([box, fillet]);
  near(assert, rounded.volume, 24000 - (1 - PI / 4) * 16 * 40);
  const faces = rounded.faces.filter(wall).map(shellFaceReference);
  const healed = run([box, fillet, { id: 'f3', type: 'delete-face', body: 'f1', faces }]);
  near(assert, healed.volume, 24000);
  assert.equal(bodyFaces(healed, 'f1'), 6);
});
test('Delete Face fills a hole and removes a boss', () => {
  const hole = { id: 'f2', type: 'cylinder', operation: 'cut', placement: { origin: 'XY' }, u: 20, v: 15, diameter: 10, height: 20 };
  near(assert, run([box, hole, { id: 'f3', type: 'delete-face', body: 'f1', faces: facesOf([box, hole], wall) }]).volume, 24000);
  const boss = { id: 'f2', type: 'cylinder', operation: 'join', placement: { face: { feature: 'f1', normal: '+z' } }, u: 20, v: 15, diameter: 10, height: 10 };
  const bossFaces = facesOf([box, boss], (face) => wall(face) || (face.normal === '+z' && face.bounds.max[2] > 29));
  assert.equal(bossFaces.length, 2);
  near(assert, run([box, boss, { id: 'f3', type: 'delete-face', body: 'f1', faces: bossFaces }]).volume, 24000);
});
test('Delete Face closes through, counterbored and countersunk holes (Fusion closes a hole with Delete, not Offset Face)', () => {
  const top = { kind: 'face', body: 'f1', index: 5, center: [20, 15, 20], planar: true, source: { feature: 'f1', normal: '+z' } };
  const hole = (rest) => ({ id: 'h1', type: 'hole', placement: 'point', face: top, point: [20, 15, 20], holeType: 'simple', tap: 'simple', diameter: 6, extent: 'all', ...rest });
  // Every face of the hole: its walls and, for a counterbore, the step between them.
  const ofHole = (face) => face.surface === 'CYLINDRE' || face.surface === 'CONE' || (face.normal === '+z' && face.bounds.max[2] < 19.999);
  for (const variant of [{}, { holeType: 'counterbore', cboreDiameter: 12, cboreDepth: 5 }, { holeType: 'countersink', csinkDiameter: 12, csinkAngle: 90 }, { holeType: 'counterbore', cboreDiameter: 12, cboreDepth: 5, extent: 'distance', depth: 10, drillPoint: 'flat' }]) {
    const drilled = [box, hole(variant)];
    const faces = facesOf(drilled, ofHole);
    const healed = run([...drilled, { id: 'd1', type: 'delete-face', body: 'f1', faces }]);
    near(assert, healed.volume, 24000);
    assert.equal(bodyFaces(healed, 'f1'), 6, `${variant.holeType ?? 'simple'} ${variant.extent ?? 'through'}: the block is whole again`);
  }
  // The counterbore's two walls without the step between them cannot be closed: the message asks for the whole hole.
  const cbore = [box, hole({ holeType: 'counterbore', cboreDiameter: 12, cboreDepth: 5 })];
  refused([...cbore, { id: 'd1', type: 'delete-face', body: 'f1', faces: facesOf(cbore, wall) }], /cannot close the gap/);
});
test('Delete Face refuses a face its neighbours cannot close', () => {
  refused([box, { id: 'f2', type: 'delete-face', body: 'f1', faces: faceOf([box], top) }], /cannot be extended to close the gap/);
});

// ---- Draft -------------------------------------------------------------------------------------
const k5 = Math.tan(5 * PI / 180);
test('Draft leans the four sides of a box into a frustum', () => {
  const faces = facesOf([box], sideFaces);
  near(assert, run([box, { id: 'f2', type: 'draft', body: 'f1', faces, pull: { origin: 'XY' }, angle: 5, sides: 'one' }]).volume, 24000 - 70 * k5 * 400 + 4 * k5 * k5 * 8000 / 3);
  // Flipped pull direction: the box widens upward instead.
  near(assert, run([box, { id: 'f2', type: 'draft', body: 'f1', faces, pull: { origin: 'XY' }, angle: 5, flip: true, sides: 'one' }]).volume, 24000 + 70 * k5 * 400 + 4 * k5 * k5 * 8000 / 3);
});
test('Draft Symmetric and Two Sides lean both halves away from the neutral plane', () => {
  const centred = { ...box, lift: -10 };
  const faces = facesOf([centred], sideFaces);
  const half = (k) => 40 * 30 * 10 - 70 * k * 100 + 4 * k * k * 1000 / 3;
  near(assert, run([centred, { id: 'f2', type: 'draft', body: 'f1', faces, pull: { origin: 'XY' }, angle: 5, sides: 'symmetric' }]).volume, 2 * half(k5));
  const k2 = Math.tan(2 * PI / 180);
  near(assert, run([centred, { id: 'f2', type: 'draft', body: 'f1', faces, pull: { origin: 'XY' }, angle: 5, angle2: 2, sides: 'two' }]).volume, half(k5) + half(k2));
});
test('Draft turns a revolved cylinder wall into a cone', () => {
  const outer = faceOf(tube, (face) => wall(face) && face.bounds.max[0] > 9.9);
  const k = Math.tan(3 * PI / 180);
  // XZ's normal is -Y; flipped, the pull runs along +Y, the tube's length, from the neutral plane at y = 0.
  near(assert, run([...tube, { id: 'f9', type: 'draft', body: 'rv', faces: outer, pull: { origin: 'XZ' }, angle: 3, flip: true, sides: 'one' }]).volume,
    PI * (1000 - 1000 * k + k * k * 1000 / 3) - PI * 360, 1e-6);
});
test('Draft refuses a face that faces the pull direction', () => {
  refused([box, { id: 'f2', type: 'draft', body: 'f1', faces: faceOf([box], top), pull: { origin: 'XY' }, angle: 5, sides: 'one' }], /faces the pull direction/);
});

// ---- Scale -------------------------------------------------------------------------------------
test('Scale: uniform about a point, equal factors, and the non-uniform limit', () => {
  near(assert, run([box, { id: 'f2', type: 'scale', bodies: ['f1'], point: [0, 0, 0], kind: 'uniform', factor: 2 }]).volume, 24000 * 8);
  const mesh = run([box, { id: 'f2', type: 'scale', bodies: ['f1'], point: [40, 30, 20], kind: 'uniform', factor: 0.5 }]);
  near(assert, mesh.volume, 3000);
  near(assert, Math.min(...mesh.faces.map((face) => face.bounds.min[0])), 20);
  near(assert, run([...tube, { id: 'f9', type: 'scale', bodies: ['rv'], point: [0, 0, 0], kind: 'non-uniform', factors: [1.5, 1.5, 1.5] }]).volume, PI * 64 * 10 * 1.5 ** 3);
  refused([box, { id: 'f2', type: 'scale', bodies: ['f1'], point: [0, 0, 0], kind: 'non-uniform', factors: [1, 2, 3] }], /GTransform/);
});

// ---- Split Face -----------------------------------------------------------------------------------
const halfPlane = { frame: { axis: 'x', sign: 1, offset: 20 } };
test('Split Face divides a face without changing the volume, and a part of it can be offset', () => {
  const faces = faceOf([box], top);
  const split = { id: 'f2', type: 'split-face', body: 'f1', faces, tool: { kind: 'plane', ref: halfPlane }, extend: true };
  const mesh = run([box, split]);
  near(assert, mesh.volume, 24000);
  assert.equal(bodyFaces(mesh, 'f1'), 7);
  const half = mesh.faces.filter((face) => face.normal === '+z' && face.bounds.max[0] > 39).map(shellFaceReference);
  assert.equal(half.length, 1);
  near(assert, run([box, split, { id: 'f3', type: 'offset-face', body: 'f1', faces: half, distance: 5 }]).volume, 24000 + 20 * 30 * 5);
});
test('Split Face with another body\'s curved face and with sketch curves', () => {
  const tool = { id: 'f2', type: 'cylinder', operation: 'new', placement: { origin: 'XY' }, u: 20, v: 15, diameter: 16, height: 40, lift: -10 };
  const toolFace = run([box, tool]).faces.find((face) => face.body === 'f2' && wall(face));
  const faces = faceOf([box, tool], (face) => face.body === 'f1' && top(face));
  const mesh = run([box, tool, { id: 'f3', type: 'split-face', body: 'f1', faces, tool: { kind: 'face', body: 'f2', index: toolFace.index, center: toolFace.center }, extend: false }]);
  near(assert, mesh.faces.filter((face) => face.body === 'f1').length, 7);
  const circle = circleSketch(6, [20, 15], { id: 'cs', placement: { frame: { axis: 'z', sign: 1, offset: 30 } } });
  const sketched = run([box, circle, { id: 'f3', type: 'split-face', body: 'f1', faces: faceOf([box], top), tool: { kind: 'sketch', sketch: 'cs' }, extend: false }]);
  near(assert, sketched.volume, 24000);
  assert.equal(bodyFaces(sketched, 'f1'), 7);
});
test('Split Face refuses a tool that misses the face', () => {
  refused([box, { id: 'f2', type: 'split-face', body: 'f1', faces: faceOf([box], top), tool: { kind: 'plane', ref: { frame: { axis: 'x', sign: 1, offset: 60 } } }, extend: true }], /does not cross/);
});

// ---- Remove ------------------------------------------------------------------------------------------
test('Remove takes a body out of the model from its step on', () => {
  const second = { ...cylinder, id: 'f2', u: 80 };
  const mesh = run([box, second, { id: 'f3', type: 'remove', bodies: ['f2'] }]);
  near(assert, mesh.volume, 24000);
  assert.deepEqual(mesh.bodies.map((body) => body.id), ['f1']);
  refused([box, { id: 'f3', type: 'remove', bodies: ['f9'] }], /no longer exists/);
});

// ---- Fillet and chamfer options ----------------------------------------------------------------------
const edgeBack = { a: [0, 30, 20], m: [20, 30, 20], b: [40, 30, 20] };
const rimEdge = () => { const edge = run([cylinder]).edges.find((item) => item.curve === 'CIRCLE' && Math.abs(item.a[2] - 20) < 1e-6); return { a: edge.a, m: edge.m, b: edge.b }; };
const round = (rest) => ({ id: 'f2', type: 'round', body: 'f1', edges: [edgeX], kind: 'fillet', size: 2, ...rest });
test('Chamfer Distance and Angle removes the exact triangle', () => {
  near(assert, run([box, round({ kind: 'chamfer', chamferType: 'angle', size: 3, angle: 30 })]).volume, 24000 - 0.5 * 3 * 3 * Math.tan(PI / 6) * 40);
  near(assert, run([box, round({ kind: 'chamfer', chamferType: 'two', size: 3, size2: 1 })]).volume, 24000 - 0.5 * 3 * 1 * 40);
  near(assert, run([box, round({ kind: 'chamfer', chamferType: 'equal', size: 3 })]).volume, 24000 - 0.5 * 9 * 40);
});
test('Fillet Variable radius and Chord Length', () => {
  near(assert, run([box, round({ radiusType: 'variable', size: 2, endSize: 4 })]).volume, 24000 - (1 - PI / 4) * 40 * (4 + 8 + 16) / 3, 1e-4);
  const r = 4 / Math.SQRT2;
  near(assert, run([box, round({ radiusType: 'chord', size: 4 })]).volume, 24000 - (1 - PI / 4) * r * r * 40, 1e-6);
});
test('Several edge sets with their own radii in one fillet', () => {
  near(assert, run([box, round({ size: 2, sets: [{ edges: [edgeBack], size: 4 }] })]).volume, 24000 - (1 - PI / 4) * 40 * (4 + 16));
});
test('Concave edges, curved faces and spline edges can be filleted', () => {
  // An L: a taller block joined on half of the box leaves an inside edge along Y at x = 20, z = 20.
  const tall = { id: 'f2', type: 'box', operation: 'join', placement: { origin: 'XY' }, u: 0, v: 0, length: 20, width: 30, height: 40 };
  const inside = { id: 'f3', type: 'round', body: 'f1', edges: [{ a: [20, 0, 20], m: [20, 15, 20], b: [20, 30, 20] }], kind: 'fillet', size: 2 };
  near(assert, run([box, tall, inside]).volume, 24000 + 20 * 30 * 20 + (1 - PI / 4) * 4 * 30);
  // The cylinder rim: a circle between a plane and a cylinder.
  const rim = { id: 'f2', type: 'round', body: 'f1', edges: [rimEdge()], kind: 'fillet', size: 2 };
  assert.ok(run([cylinder, rim]).volume < PI * 100 * 20);
  // The lofted frustum's slanted edges run between two slanted planes.
  const lofted = run(frustum);
  const slanted = lofted.edges.find((edge) => Math.abs(edge.a[2] - edge.b[2]) > 9);
  assert.ok(slanted, 'a slanted edge is roundable');
  assert.ok(run([...frustum, { id: 'f9', type: 'round', body: 'lf', edges: [{ a: slanted.a, m: slanted.m, b: slanted.b }], kind: 'fillet', size: 0.5 }]).volume < lofted.volume);
});
test('Tangent Chain off refuses an edge that continues tangentially', () => {
  const corner = { id: 'f2', type: 'round', body: 'f1', edges: [{ a: [40, 0, 0], m: [40, 0, 10], b: [40, 0, 20] }], kind: 'fillet', size: 5 };
  const mesh = run([box, corner]);
  const front = mesh.edges.find((edge) => Math.abs(edge.a[1]) < 1e-6 && Math.abs(edge.b[1]) < 1e-6 && Math.abs(edge.a[2] - 20) < 1e-6 && Math.abs(edge.b[2] - 20) < 1e-6 && edge.curve === 'LINE');
  assert.ok(front);
  const next = { id: 'f3', type: 'round', body: 'f1', edges: [{ a: front.a, m: front.m, b: front.b }], kind: 'fillet', size: 1 };
  assert.ok(run([box, corner, next]).volume < mesh.volume);
  refused([box, corner, { ...next, chain: false }], /Tangent Chain is off/);
});
test('Offset Face refuses a face that blends tangentially into a fillet', () => {
  const rim = { id: 'f2', type: 'round', body: 'f1', edges: [rimEdge()], kind: 'fillet', size: 3 };
  const blend = facesOf([cylinder, rim], (face) => face.surface === 'TORUS');
  assert.equal(blend.length, 1);
  refused([cylinder, rim, { id: 'f3', type: 'offset-face', body: 'f1', faces: blend, distance: 1 }], /tangentially/);
});

// ---- Replace Face ------------------------------------------------------------------------------------------
test('Replace Face moves a face onto a plane or another body\'s face; neighbours extend to meet it', () => {
  const centred = { ...box, u: -20, v: -15 };
  const faces = faceOf([centred], top);
  near(assert, run([centred, { id: 'f2', type: 'replace-face', body: 'f1', faces, tool: { kind: 'plane', ref: { frame: { axis: 'z', sign: 1, offset: 25 } } } }]).volume, 30000);
  near(assert, run([centred, { id: 'f2', type: 'replace-face', body: 'f1', faces, tool: { kind: 'plane', ref: { frame: { axis: 'z', sign: 1, offset: 12 } } } }]).volume, 40 * 30 * 12);
  // A plane tilted 10° about X through (0, 0, 25): the top runs from 25 - 15 tan 10° to 25 + 15 tan 10°, the mean height stays 25.
  const tilted = { origin: [0, -25 * Math.sin(10 * PI / 180) * Math.cos(10 * PI / 180), 25 * Math.cos(10 * PI / 180) ** 2], right: [1, 0, 0], up: [0, Math.cos(10 * PI / 180), Math.sin(10 * PI / 180)] };
  near(assert, run([centred, { id: 'f2', type: 'replace-face', body: 'f1', faces, tool: { kind: 'plane', ref: { frame: tilted } } }]).volume, 30000, 1e-6);
  // The top face of another, taller box (not touching): its face is extended past its edges.
  const other = { id: 'f2', type: 'box', operation: 'new', placement: { origin: 'XY' }, u: 40, v: 40, length: 5, width: 5, height: 28 };
  const otherTop = run([centred, other]).faces.find((face) => face.body === 'f2' && top(face));
  near(assert, run([centred, other, { id: 'f3', type: 'replace-face', body: 'f1', faces: faceOf([centred, other], (face) => face.body === 'f1' && top(face)), tool: { kind: 'face', body: 'f2', index: otherTop.index, center: otherTop.center } }]).volume, 40 * 30 * 28 + 5 * 5 * 28);
  // A plane the side walls never reach (parallel to them) is refused.
  refused([centred, { id: 'f2', type: 'replace-face', body: 'f1', faces, tool: { kind: 'plane', ref: { origin: 'YZ' } } }], /cannot be extended to meet the target/);
});
test('Faces split with Split Face stay split through a later Delete Face', () => {
  const centred = { ...box, u: -20, v: -15 };
  const split = { id: 'f2', type: 'split-face', body: 'f1', faces: faceOf([centred], top), tool: { kind: 'plane', ref: { origin: 'YZ' } }, extend: true };
  const rim = { id: 'f3', type: 'round', body: 'f1', edges: [{ a: [20, -15, 20], m: [20, 0, 20], b: [20, 15, 20] }], kind: 'fillet', size: 4 };
  const blend = facesOf([centred, split, rim], wall);
  const mesh = run([centred, split, rim, { id: 'f4', type: 'delete-face', body: 'f1', faces: blend }]);
  near(assert, mesh.volume, 24000);
  assert.equal(mesh.faces.filter(top).length, 2);
});
