import assert from 'node:assert/strict';
import { before, test } from 'node:test';
import { readFile } from 'node:fs/promises';
import { evaluateDocument, initializeKernel } from '../src/kernel.js';
import { resolveFeatures } from '../src/document.js';
import { buildFaceProxy, editedFaces, pushFaces } from '../src/face-proxy.js';
import { extent, meshVolume } from './proxy-test-helpers.js';

// The Press Pull instant preview (face-proxy.js) against the real kernel: the model before the edit comes from OCCT, the proxy is
// the same mesh with the face's column pushed onto the new plane, and its volume and extent are compared with the exact edit's.
before(async () => initializeKernel({ wasmBinary: await readFile(new URL(import.meta.resolve('replicad-opencascadejs/wasm'))) }));
const run = (features) => evaluateDocument(resolveFeatures(features));
const box = { id: 'f1', type: 'box', operation: 'new', placement: { origin: 'XY' }, u: 0, v: 0, length: 40, width: 30, height: 20 };
const top = { axis: 'z', sign: 1, offset: 20 };
const edit = (extra) => ({ id: 'f9', type: 'face', body: 'f1', plane: top, pivot: [20, 15, 20], distance: 0, tilt: [0, 0], ...extra });

const extentOf = (mesh) => extent(mesh.vertices);
const near = (a, b, tolerance, what) => assert.ok(Math.abs(a - b) <= tolerance, `${what}: ${a} vs ${b}`);

test('a pushed box top: the walls lengthen, the volume and extent are the exact edit\'s, the lines follow', () => {
  const mesh = run([box]);
  assert.equal(editedFaces(mesh, edit()).length, 1);
  for (const distance of [5, -5, 0.25]) {
    const proxy = buildFaceProxy(mesh, edit({ distance }));
    assert.equal(proxy.reason, undefined, proxy.reason);
    assert.equal(proxy.kind, 'face');
    const exact = run([box, edit({ distance })]);
    near(meshVolume(proxy.mesh), exact.volume, 1e-6 * exact.volume, `volume at ${distance} mm`);
    assert.deepEqual(extentOf(proxy.mesh), extentOf(exact), `extent at ${distance} mm`);
    // The crease lines of the top edges moved with the face; none are left at the old height.
    const heights = new Set();
    for (let at = 2; at < proxy.mesh.dragLines.length; at += 3) heights.add(Math.round(proxy.mesh.dragLines[at] * 1e4) / 1e4);
    assert.deepEqual([...heights].sort((a, b) => a - b), [0, 20 + distance]);
  }
  // The base is untouched.
  assert.deepEqual(extentOf(mesh), { min: [0, 0, 0], max: [40, 30, 20] });
});

test('a tilted box top: the face lies in the tilted plane through the pushed pivot and the volume is exact', () => {
  const mesh = run([box]);
  for (const tilt of [[10, 0], [0, -20], [15, 25]]) {
    const feature = edit({ distance: 3, tilt });
    const proxy = buildFaceProxy(mesh, feature);
    assert.equal(proxy.reason, undefined, proxy.reason);
    const exact = run([box, feature]);
    near(meshVolume(proxy.mesh), exact.volume, 1e-6 * exact.volume, `volume at tilt ${tilt}`);
    const a = extentOf(proxy.mesh), b = extentOf(exact);
    for (let axis = 0; axis < 3; axis++) { near(a.min[axis], b.min[axis], 1e-4, 'min'); near(a.max[axis], b.max[axis], 1e-4, 'max'); }
  }
});

test('a top face with holes through it: the hole walls follow the face, both ways', () => {
  const holes = [box, { id: 'f2', type: 'cylinder', operation: 'cut', placement: { origin: 'XY' }, u: 10, v: 15, diameter: 6, height: 20 },
    { id: 'f3', type: 'cylinder', operation: 'cut', placement: { origin: 'XY' }, u: 30, v: 15, diameter: 8, height: 20 }];
  const mesh = run(holes);
  for (const distance of [4, -6]) {
    const feature = edit({ id: 'f9', distance, pivot: [20, 5, 20] });
    const proxy = buildFaceProxy(mesh, feature);
    assert.equal(proxy.reason, undefined, proxy.reason);
    const exact = run([...holes, feature]);
    near(meshVolume(proxy.mesh), exact.volume, 2e-3 * exact.volume, `volume at ${distance} mm (the holes are polygons in the mesh)`);
  }
});

test('a pocket floor pushed up shortens the pocket walls; past the top it is not drawn', () => {
  const pocket = [box, { id: 'f2', type: 'box', operation: 'cut', placement: { origin: 'XY' }, u: 10, v: 10, length: 20, width: 10, height: 20, lift: 12 }];
  const mesh = run(pocket);
  const floor = edit({ plane: { axis: 'z', sign: 1, offset: 12 }, pivot: [20, 15, 12] });
  const up = buildFaceProxy(mesh, { ...floor, distance: 5 });
  assert.equal(up.reason, undefined, up.reason);
  near(meshVolume(up.mesh), run([...pocket, { ...floor, distance: 5 }]).volume, 1e-6 * 24000, 'a shallower pocket');
  const down = buildFaceProxy(mesh, { ...floor, distance: -4 });
  near(meshVolume(down.mesh), run([...pocket, { ...floor, distance: -4 }]).volume, 1e-6 * 24000, 'a deeper pocket');
  assert.match(buildFaceProxy(mesh, { ...floor, distance: 9 }).reason, /far end of a wall/);
  // The box top pushed through the bottom.
  assert.match(buildFaceProxy(run([box]), edit({ distance: -25 })).reason, /far end of a wall/);
});

test('walls that do not run along the normal, or a face not in the mesh, give a reason (exact preview only)', () => {
  const mesh = run([box]);
  const chamfered = run([box, { id: 'f2', type: 'round', body: 'f1', kind: 'chamfer', size: 2, edges: [mesh.edges.find((e) => e.curve === 'LINE' && [e.a[1], e.b[1]].every((y) => Math.abs(y) < 1e-6) && [e.a[2], e.b[2]].every((z) => Math.abs(z - 20) < 1e-6))].map(({ a, m, b, d }) => ({ a, m, b, d })) }]);
  assert.match(buildFaceProxy(chamfered, edit({ distance: 3, pivot: [20, 16, 20] })).reason, /not parallel/);
  assert.match(buildFaceProxy(mesh, edit({ plane: { axis: 'z', sign: 1, offset: 7 } })).reason, /not in the mesh/);
});

test('several faces push independently; faces that share an edge are refused', () => {
  const steps = [box, { id: 'f2', type: 'box', operation: 'new', placement: { origin: 'XY' }, u: 60, v: 0, length: 10, width: 10, height: 10 }];
  const mesh = run(steps);
  const a = { body: 'f1', plane: top, pivot: [20, 15, 20] };
  const b = { body: 'f2', plane: { axis: 'z', sign: 1, offset: 10 }, pivot: [65, 5, 10] };
  const pushed = pushFaces(mesh, [{ face: a, normal: [0, 0, 1], point: [20, 15, 23] }, { face: b, normal: [0, 0, 1], point: [65, 5, 14] }]);
  assert.equal(pushed.reason, undefined);
  near(meshVolume(pushed), 40 * 30 * 23 + 10 * 10 * 14, 1e-6 * 30000, 'both pushed');
  const side = { body: 'f1', plane: { axis: 'x', sign: 1, offset: 40 }, pivot: [40, 15, 10] };
  assert.match(pushFaces(mesh, [{ face: a, normal: [0, 0, 1], point: [20, 15, 23] }, { face: side, normal: [1, 0, 0], point: [42, 15, 10] }]).reason, /share/);
});
