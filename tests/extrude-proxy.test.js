import assert from 'node:assert/strict';
import { before, test } from 'node:test';
import { readFile } from 'node:fs/promises';
import { evaluateDocument, initializeKernel } from '../src/kernel.js';
import { resolveFeatures } from '../src/document.js';
import { buildFaceExtrudeProxy, buildPrimitiveProxy, buildProfileExtrudeProxy, circleLoop, extrudeRange, faceSection, loopSection, prismProxy, supportSide } from '../src/extrude-proxy.js';
import { editedFaces } from '../src/face-proxy.js';
import { frameOf } from '../src/frames.js';
import { insideRegion } from '../src/instant-preview.js';
import { meshVolume, surfaceVolume } from './proxy-test-helpers.js';

// The Extrude / Box / Cylinder instant preview (extrude-proxy.js) against the real kernel: the model before the step comes from
// OCCT; a face whose walls run along its normal is pushed (its volume is the exact result's), anything else is the prism drawn
// over the model, with a Cut's region cutting it away exactly where the tool is.
before(async () => initializeKernel({ wasmBinary: await readFile(new URL(import.meta.resolve('replicad-opencascadejs/wasm'))) }));
const run = (features) => evaluateDocument(resolveFeatures(features));
const box = { id: 'f1', type: 'box', operation: 'new', placement: { origin: 'XY' }, u: 0, v: 0, length: 40, width: 30, height: 20 };
const top = { axis: 'z', sign: 1, offset: 20 };
const faceExtrude = (extra) => ({ id: 'f9', type: 'extrude', body: 'f1', plane: top, pivot: [20, 15, 20], operation: 'join', distance: 5, ...extra });
const near = (a, b, tolerance, what) => assert.ok(Math.abs(a - b) <= tolerance, `${what}: ${a} vs ${b}`);
const points = (array) => Array.from({ length: array.length / 3 }, (_, i) => [array[i * 3], array[i * 3 + 1], array[i * 3 + 2]]);

test('the swept range of the Extrude options', () => {
  assert.deepEqual(extrudeRange({ distance: 5 }), [0, 5]);
  assert.deepEqual(extrudeRange({ distance: -3 }), [-3, 0]);
  assert.deepEqual(extrudeRange({ distance: 4, direction: 'symmetric' }), [-4, 4]);
  assert.deepEqual(extrudeRange({ distance: 4, direction: 'symmetric', measurement: 'whole' }), [-2, 2]);
  assert.deepEqual(extrudeRange({ distance: 4, direction: 'two', side2: { distance: 1 } }), [-1, 4]);
  assert.deepEqual(extrudeRange({ distance: 4, start: { type: 'offset', offset: 2 } }), [2, 6]);
  for (const options of [{ taper: 3 }, { thin: { thickness: 1, location: 'center' } }, { extent: { type: 'all' } }, { start: { type: 'object', object: {} } }]) {
    assert.equal(extrudeRange({ distance: 4, ...options }), null, JSON.stringify(options));
  }
});

test('face Extrude of a box top: Join and Cut are pushes with the exact volume; New Body is the closed prism', () => {
  const mesh = run([box]);
  for (const [operation, distance] of [['join', 5], ['cut', -5], ['join', 2.5]]) {
    const feature = faceExtrude({ operation, distance });
    const proxy = buildFaceExtrudeProxy(mesh, feature);
    assert.ok(proxy?.mesh, `${operation} ${distance}: pushed`);
    near(meshVolume(proxy.mesh), run([box, feature]).volume, 1e-6 * 24000, `${operation} ${distance}`);
  }
  // Symmetric Join: the half inside the box adds nothing; the push is the outer half.
  const symmetric = faceExtrude({ distance: 3, direction: 'symmetric' });
  near(meshVolume(buildFaceExtrudeProxy(mesh, symmetric).mesh), run([box, symmetric]).volume, 1e-6 * 24000, 'symmetric join');
  const proxy = buildFaceExtrudeProxy(mesh, faceExtrude({ operation: 'new', distance: 6 }));
  assert.equal(proxy.mesh, undefined);
  assert.equal(proxy.count, 0, 'a new body cuts nothing');
  near(surfaceVolume(proxy.surface.positions), 40 * 30 * 6, 1e-3, 'the drawn prism is closed and faces out');
  assert.equal(buildFaceExtrudeProxy(mesh, faceExtrude({ taper: 5 })), null, 'a taper is not drawn');
});

test('face Extrude where the walls slope: Join draws the prism, Cut cuts the face\'s column and draws the pocket inside', () => {
  const base = run([box]);
  const edge = base.edges.find((e) => e.curve === 'LINE' && [e.a[1], e.b[1]].every((y) => Math.abs(y) < 1e-6) && [e.a[2], e.b[2]].every((z) => Math.abs(z - 20) < 1e-6));
  const chamfered = [box, { id: 'f2', type: 'round', body: 'f1', kind: 'chamfer', size: 2, edges: [edge].map(({ a, m, b, d }) => ({ a, m, b, d })) }];
  const mesh = run(chamfered);
  const pivot = [20, 16, 20];
  const join = buildFaceExtrudeProxy(mesh, faceExtrude({ pivot, distance: 4 }));
  assert.equal(join.mesh, undefined, 'not a push');
  assert.equal(join.count, 0);
  // Walls and the top cap, no bottom (it lies on the face): the closed prism's volume less the bottom cap's share, (1/3)·p·n·A.
  near(surfaceVolume(join.surface.positions), 40 * 28 * 4 + (20 * 40 * 28) / 3, 1e-3, 'walls and cap of the 4 mm prism over the 40 × 28 face');
  const cut = buildFaceExtrudeProxy(mesh, faceExtrude({ pivot, operation: 'cut', distance: -3 }));
  assert.equal(cut.count, 1);
  assert.equal(insideRegion(cut.regions, 0, [20, 16, 20], cut.poly), true, 'the face is cut away');
  assert.equal(insideRegion(cut.regions, 0, [20, 16, 17.5], cut.poly), true, 'down to the depth');
  assert.equal(insideRegion(cut.regions, 0, [20, 16, 16.5], cut.poly), false, 'not below it');
  assert.equal(insideRegion(cut.regions, 0, [20, 1, 19], cut.poly), false, 'not the chamfer beside the face');
  // The pocket seen from inside: walls facing into it, its floor facing up, no lid over the opening.
  for (const [p, n] of points(cut.surface.positions).map((p, i) => [p, points(cut.surface.normals)[i]])) {
    if (Math.abs(p[2] - 17) < 1e-9 && Math.abs(n[2]) > 0.5) assert.ok(n[2] > 0, 'the floor faces up');
    assert.ok(p[2] >= 17 - 1e-9 && p[2] <= 20 + 1e-9);
  }
  // The three walls beside vertical walls of the box are the box's own, cut back: only the chamfer side's wall is drawn, facing in.
  const walls = points(cut.surface.normals).filter((n) => Math.abs(n[2]) < 0.5);
  assert.ok(walls.length > 0 && walls.every((n) => n[1] > 0.99), 'one wall, on the chamfer side, facing into the pocket');
});

test('profile Extrude of a circle on the box top: a Join cylinder over the face, a Cut hole cut out of it, the inferred operation', () => {
  const mesh = run([box]);
  const frame = frameOf(top);
  assert.equal(supportSide(mesh, frame, [20, 15]), 1, 'the top face carries material under the plane');
  assert.equal(supportSide(mesh, frame, [60, 15]), 0, 'not beside the box');
  const profiles = [{ outer: { polygon: circleLoop(20, 15, 8) }, holes: [] }];
  const feature = (extra) => ({ id: 'f9', type: 'profile-extrude', sketch: 's', profiles: ['p'], operation: 'join', distance: 5, ...extra });
  const area = Math.abs(loopSection(circleLoop(20, 15, 8)).cap.triangles.reduce((sum, [a, b, c]) => {
    const p = circleLoop(20, 15, 8); return sum + ((p[b][0] - p[a][0]) * (p[c][1] - p[a][1]) - (p[b][1] - p[a][1]) * (p[c][0] - p[a][0])) / 2;
  }, 0));
  near(area, Math.PI * 64, 0.005 * Math.PI * 64, 'the polygon of the circle is within 0.02 mm of it');
  const join = buildProfileExtrudeProxy(mesh, feature({ distance: 5 }), { plane: top, profiles });
  assert.equal(join.count, 0);
  near(surfaceVolume(join.surface.positions), area * 5 + (20 * area) / 3, 1e-3, 'wall and top cap, no bottom cap on the face');
  const cut = buildProfileExtrudeProxy(mesh, feature({ distance: -5, operation: 'cut' }), { plane: top, profiles });
  assert.equal(cut.count, 1);
  assert.equal(insideRegion(cut.regions, 0, [20, 15, 20], cut.poly), true);
  assert.equal(insideRegion(cut.regions, 0, [27.9, 15, 18], cut.poly), true);
  assert.equal(insideRegion(cut.regions, 0, [28.2, 15, 18], cut.poly), false, 'outside the circle');
  assert.equal(insideRegion(cut.regions, 0, [20, 15, 14.9], cut.poly), false, 'below the hole');
  // Facing in, without a lid over the opening: minus the closed hole's volume, less the lid's share (inward normal -z at 20 mm).
  near(surfaceVolume(cut.surface.positions), -area * 5 + (20 * area) / 3, 1e-3, 'the hole\'s wall and floor, facing in');
  // While the operation is inferred: into the material is a Cut, from the face outwards a Join.
  assert.equal(buildProfileExtrudeProxy(mesh, feature({ distance: -5, operation: 'join' }), { plane: top, profiles, infer: true }).count, 1);
  assert.equal(buildProfileExtrudeProxy(mesh, feature({ distance: 5, operation: 'cut' }), { plane: top, profiles, infer: true }).count, 0);
  // Two Sides and offsets keep to the material: a Join that stays inside it shows nothing.
  const inside = buildProfileExtrudeProxy(mesh, feature({ distance: -5 }), { plane: top, profiles });
  assert.equal(inside.surface.positions.length, 0);
});

test('a new Box or Cylinder: the prism, and a Cut through the box is a hole with walls only inside the box', () => {
  const mesh = run([box]);
  const fresh = buildPrimitiveProxy(mesh, { type: 'box', operation: 'new', plane: 'XY', u: 60, v: 0, length: 10, width: 20, height: 15 });
  near(surfaceVolume(fresh.surface.positions), 10 * 20 * 15, 1e-3, 'closed box');
  const negative = buildPrimitiveProxy(mesh, { type: 'box', operation: 'new', plane: 'XY', u: 60, v: 0, length: -10, width: 20, height: -15 });
  near(surfaceVolume(negative.surface.positions), 10 * 20 * 15, 1e-3, 'negative sizes still a closed box facing out');
  const hole = buildPrimitiveProxy(mesh, { type: 'cylinder', operation: 'cut', plane: 'XY', u: 20, v: 15, diameter: 10, height: 30 });
  assert.equal(hole.count, 1);
  assert.equal(insideRegion(hole.regions, 0, [20, 15, 20], hole.poly), true, 'the top is opened');
  assert.equal(insideRegion(hole.regions, 0, [20, 15, 0], hole.poly), true, 'so is the bottom');
  // Only the wall, inside the box (z 0..20): no caps (both ends open), facing the axis.
  for (const [p, n] of points(hole.surface.positions).map((p, i) => [p, points(hole.surface.normals)[i]])) {
    assert.ok(p[2] >= -1e-9 && p[2] <= 20 + 1e-9, `inside the box: ${p}`);
    assert.ok((p[0] - 20) * n[0] + (p[1] - 15) * n[1] < 0, 'facing the axis');
  }
  assert.equal(buildPrimitiveProxy(mesh, { type: 'sphere', operation: 'new', plane: 'XY', u: 0, v: 0, diameter: 5 }), null);
});

test('prism sections: loops of any orientation, holes, and the face section with its continuation walls', () => {
  const ring = loopSection([[0, 0], [0, 10], [10, 10], [10, 0]], [[[3, 3], [7, 3], [7, 7], [3, 7]]]);
  const twice = ring.cap.triangles.reduce((sum, [a, b, c]) => { const p = ring.cap.points; return sum + (p[b][0] - p[a][0]) * (p[c][1] - p[a][1]) - (p[b][1] - p[a][1]) * (p[c][0] - p[a][0]); }, 0);
  near(twice / 2, 100 - 16, 1e-9, 'the cap covers the ring once, counter-clockwise');
  const frame = { origin: [0, 0, 0], right: [1, 0, 0], up: [0, 1, 0], normal: [0, 0, 1] };
  const closed = prismProxy({ kind: 'test', mesh: null, frame, sections: [ring], range: [0, 2], operation: 'new' });
  near(surfaceVolume(closed.surface.positions), 84 * 2, 1e-3, 'a prism with a hole is closed and faces out');
  const mesh = run([box]);
  const [record] = editedFaces(mesh, { body: 'f1', plane: top });
  const section = faceSection(mesh, record, frameOf(top));
  assert.equal(section.edges.length, 4);
  assert.ok(section.cont.every((range) => range && Math.abs(range[0] + 20) < 1e-6 && Math.abs(range[1]) < 1e-6), 'every wall of the box carries the top\'s edges down 20 mm');
});

test('profile Extrude of touching letters the kernel unites draws every letter, and a region around them waits for the exact preview', async () => {
  const { createText } = await import('../src/sketch-text-edit.js');
  const { analyzeSketch } = await import('../src/sketch-profiles.js');
  const { pickProfiles } = await import('../src/sketch-text.js');
  const { emptySketch } = await import('../src/sketch-model.js');
  const mesh = run([box]);
  const shoelace = (polygon) => Math.abs(polygon.reduce((sum, p, i) => { const q = polygon[(i + 1) % polygon.length]; return sum + p[0] * q[1] - q[0] * p[1]; }, 0) / 2);
  // "fï" in Cantarell touch: the "f" and the stem of the "ï" are one united profile (`parts`), the dots two more.
  const r = createText({ ...emptySketch({ origin: 'XY' }), id: 's' }, { at: [50, 5], text: 'fï', height: 10 });
  assert.ok(r.ok, r.error);
  const analysis = analyzeSketch(r.sketch);
  const profiles = pickProfiles(analysis.profiles, [`text:${r.id}`]).profiles;
  const united = profiles.find((profile) => profile.parts);
  assert.ok(united && united.parts.length === 2, 'the touching pieces are one profile of two parts');
  const feature = { id: 'f9', type: 'profile-extrude', sketch: 's', profiles: [`text:${r.id}`], operation: 'new', distance: 3 };
  const proxy = buildProfileExtrudeProxy(mesh, feature, { plane: top, profiles });
  const drawn = profiles.flatMap((profile) => profile.parts ?? [profile]);
  assert.equal(drawn.length, profiles.length + 1);
  const area = drawn.reduce((sum, profile) => sum + shoelace(profile.outer.polygon) - (profile.holes ?? []).reduce((s, hole) => s + shoelace(hole.polygon), 0), 0);
  near(surfaceVolume(proxy.surface.positions), area * 3, 1e-5 * area, 'closed prisms of every piece (the polygons as triangulated)');
  const second = shoelace(united.parts[1].outer.polygon);
  assert.ok(second > 1, 'the second letter\'s piece is drawn too, not only the first one\'s');
  // A plate around the letters: its holes overlap (the kernel cuts their union), so no instant cap is drawn; the exact one follows.
  const framed = createText({ ...emptySketch({ origin: 'XY' }), id: 's' }, { at: [50, 5], text: 'fï', height: 10 });
  const square = { ...framed.sketch };
  const host = analyzeSketch(withRectangle(square, [45, 0], [75, 20])).profiles.find((profile) => profile.holes?.some((hole) => hole.unite));
  assert.ok(host, 'the plate has the united letters as holes');
  assert.equal(buildProfileExtrudeProxy(mesh, feature, { plane: top, profiles: [host] }), null);
});
// The sketch with a rectangle from `a` to `b` added (four lines).
function withRectangle(sketch, [u0, v0], [u1, v1]) {
  const ids = ['rp1', 'rp2', 'rp3', 'rp4'];
  const points = [[u0, v0], [u1, v0], [u1, v1], [u0, v1]].map(([u, v], i) => ({ id: ids[i], u, v }));
  const entities = ids.map((id, i) => ({ id: `re${i}`, kind: 'line', a: id, b: ids[(i + 1) % 4], construction: false }));
  return { ...sketch, points: [...sketch.points, ...points], entities: [...sketch.entities, ...entities] };
}
