import assert from 'node:assert/strict';
import { before, test } from 'node:test';
import { readFile } from 'node:fs/promises';
import { evaluateDocument, initializeKernel } from '../src/kernel.js';
import { resolveFeatures } from '../src/document.js';
import { buildRoundProxy, roundSetbacks } from '../src/round-proxy.js';
import { insideRegion } from '../src/instant-preview.js';
import { cross, dot, length, sub } from '../src/round-section.js';

// The Fillet / Chamfer instant preview (round-proxy.js) against the real kernel: the model before the round comes from OCCT, the
// proxy is built from it alone, and what it cuts away is compared with what the exact round removes.
before(async () => initializeKernel({ wasmBinary: await readFile(new URL(import.meta.resolve('replicad-opencascadejs/wasm'))) }));
const run = (features) => evaluateDocument(resolveFeatures(features));
const close = (a, b, t = 1e-6) => Math.abs(a - b) <= t;
const ref = ({ a, m, b, d }) => ({ a, m, b, d });
const box = { id: 'f1', type: 'box', operation: 'new', placement: { origin: 'XY' }, u: 0, v: 0, length: 40, width: 30, height: 20 };
const cylinder = { id: 'f1', type: 'cylinder', operation: 'new', placement: { origin: 'XY' }, u: 0, v: 0, diameter: 40, height: 40 };
const round = (edges, extra) => ({ id: 'f9', type: 'round', body: 'f1', edges: edges.map(ref), kind: 'fillet', size: 2, ...extra });
const topFront = (mesh) => mesh.edges.find((e) => e.curve === 'LINE' && close(e.a[1], 0) && close(e.b[1], 0) && close(e.a[2], 20) && close(e.b[2], 20));
const topRim = (mesh) => mesh.edges.find((e) => e.curve === 'CIRCLE' && close(e.m[2], 40));
const points = (array) => Array.from({ length: array.length / 3 }, (_, i) => [array[i * 3], array[i * 3 + 1], array[i * 3 + 2]]);

// The area of the section the proxy's strip closes off with the corner: its first quad strip read back as a polygon
// (corner, then the section from T1 to T2), for a straight edge whose section lies in a plane across `axis` at `corner`.
function sectionArea(proxy, corner, axis) {
  const rail = points(proxy.surface.positions).filter((p) => close(dot(sub(p, corner), axis), 0, 1e-6));
  const unique = rail.filter((p, i) => rail.findIndex((q) => length(sub(p, q)) < 1e-9) === i);
  // Order the section points by angle round the corner, in the section plane.
  const ordered = unique.map((p) => sub(p, corner)).sort((p, q) => Math.atan2(dot(cross(axis, p), [0, 0, 1]), p[2]) - Math.atan2(dot(cross(axis, q), [0, 0, 1]), q[2]));
  let twice = 0;
  const loop = [[0, 0, 0], ...ordered];
  for (let i = 0; i < loop.length; i++) twice += dot(cross(loop[i], loop[(i + 1) % loop.length]), axis);
  return Math.abs(twice) / 2;
}

test('box edge fillet: the region holds the corner up to the setbacks and the arc; the strip ends on the end faces', () => {
  const mesh = run([box]);
  const edge = topFront(mesh);
  const feature = round([edge], { size: 4 });
  const proxy = buildRoundProxy(mesh, feature);
  assert.equal(proxy.reason, undefined, proxy.reason);
  assert.equal(proxy.count, 1);
  assert.equal(proxy.body, 'f1');
  // Face A is the top (it leaves the edge along +y), face B the front (down, -z); a right angle: setbacks = radius.
  assert.equal(insideRegion(proxy.regions, 0, [20, 3.9, 20]), true, 'top face within 4 mm of the edge is cut away');
  assert.equal(insideRegion(proxy.regions, 0, [20, 4.1, 20]), false, 'top face beyond is kept');
  assert.equal(insideRegion(proxy.regions, 0, [20, 0, 16.1]), true, 'front face within 4 mm');
  assert.equal(insideRegion(proxy.regions, 0, [20, 0, 15.9]), false);
  // The end faces (x = 0 and x = 40) lose the region between the corner and the arc, not the whole triangle.
  const arcPoint = 4 - 4 * Math.SQRT1_2;
  assert.equal(insideRegion(proxy.regions, 0, [0, arcPoint * 0.95, 20 - arcPoint * 0.95]), true);
  assert.equal(insideRegion(proxy.regions, 0, [40, arcPoint * 1.05 + 0.2, 20 - arcPoint * 1.05 - 0.2]), false, 'end face between arc and chord stays');
  assert.equal(insideRegion(proxy.regions, 0, [-0.5, 0.1, 19.9]), false, 'nothing past the end face');
  // Every strip vertex lies on the fillet's circle (centre 4 mm in from both faces) and between the end planes.
  for (const p of points(proxy.surface.positions)) {
    assert.ok(close(Math.hypot(p[1] - 4, p[2] - 16), 4, 1e-6), `on the circle: ${p}`);
    assert.ok(p[0] >= -1e-9 && p[0] <= 40 + 1e-9);
  }
  // The removed volume agrees with OpenCascade's (the strip's section is a fine polygon of the arc).
  const removed = sectionArea(proxy, [0, 0, 20], [1, 0, 0]) * 40;
  const exact = mesh.volume - run([box, feature]).volume;
  assert.ok(Math.abs(removed - exact) / exact < 0.015, `${removed} vs ${exact}`);
  // The strip's lines: the two tangent lines and the two end arcs.
  assert.ok(proxy.lines.positions.length >= 4 * 6);
});

test('cylinder rim chamfer, two distances 16.4 × 17.7: A runs over the top, B down the side, and most of the top is cut', () => {
  const mesh = run([cylinder]);
  const edge = topRim(mesh);
  const feature = { ...round([edge]), kind: 'chamfer', chamferType: 'two', size: 16.4, size2: 17.7 };
  const proxy = buildRoundProxy(mesh, feature);
  assert.equal(proxy.reason, undefined, proxy.reason);
  for (const angle of [0, 0.7, 2.5, 4.4]) {
    const at = (r, z) => [r * Math.cos(angle), r * Math.sin(angle), z];
    assert.equal(insideRegion(proxy.regions, 0, at(3.7, 40)), true, 'the top face is cut back to a 3.6 mm disc');
    assert.equal(insideRegion(proxy.regions, 0, at(3.5, 40)), false, 'the disc stays');
    assert.equal(insideRegion(proxy.regions, 0, at(20, 40 - 17.6)), true, 'the side is cut 17.7 mm down');
    assert.equal(insideRegion(proxy.regions, 0, at(20, 40 - 17.8)), false);
  }
  // The strip is the cone between the two cut lines; with Pappus its revolved triangle matches OpenCascade's removed volume.
  const strip = points(proxy.surface.positions);
  for (const p of strip) {
    const r = Math.hypot(p[0], p[1]);
    const onLine = (20 - r) / 16.4 + (40 - p[2]) / 17.7;
    assert.ok(close(onLine, 1, 1e-3), `on the chamfer cone: r ${r}, z ${p[2]}`);
  }
  const area = (16.4 * 17.7) / 2;
  const centroid = 20 - 16.4 / 3;
  const removed = 2 * Math.PI * centroid * area;
  const exact = mesh.volume - run([cylinder, feature]).volume;
  assert.ok(Math.abs(removed - exact) / exact < 0.01, `${removed} vs ${exact}`);
});

test('elliptical fillet (two sizes) and chord length use the setbacks the kernel uses', () => {
  const mesh = run([box]);
  const edge = topFront(mesh);
  for (const extra of [{ size: 3, size2: 5 }, { size: 4, radiusType: 'chord' }, { kind: 'chamfer', chamferType: 'angle', size: 3, angle: 30 }, { kind: 'chamfer', size: 2.5 }]) {
    const feature = round([edge], extra);
    const proxy = buildRoundProxy(mesh, feature);
    assert.equal(proxy.reason, undefined, `${JSON.stringify(extra)}: ${proxy.reason}`);
    const removed = sectionArea(proxy, [0, 0, 20], [1, 0, 0]) * 40;
    const exact = mesh.volume - run([box, feature]).volume;
    assert.ok(Math.abs(removed - exact) / exact < 0.015, `${JSON.stringify(extra)}: ${removed} vs ${exact}`);
  }
  // Distance and Angle: B is where a line at the angle to face A from T1 meets face B (a right angle: size · tan).
  assert.deepEqual(roundSetbacks({ kind: 'chamfer', chamferType: 'angle' }, { size: 3, angle: 30 }, { alpha: Math.PI / 2, k: 1 }).map((v) => Math.round(v * 1e9) / 1e9), [3, Math.round(3 * Math.tan(Math.PI / 6) * 1e9) / 1e9]);
});

test('a tangent chain is drawn whole; edges meeting at a corner each get a region', () => {
  // A box with filleted vertical edges: its top edge chains round the whole top loop (4 lines, 4 arcs), as OpenCascade rounds it.
  const vertical = run([box]).edges.filter((e) => !close(e.a[2], e.b[2]));
  const base = [box, { id: 'f2', type: 'round', body: 'f1', edges: vertical.map(ref), kind: 'fillet', size: 5 }];
  const mesh = run(base);
  const edge = mesh.edges.find((e) => e.curve === 'LINE' && close(e.a[1], 0) && close(e.b[1], 0) && close(e.a[2], 20) && close(e.b[2], 20));
  const proxy = buildRoundProxy(mesh, round([edge], { size: 2 }));
  assert.equal(proxy.reason, undefined, proxy.reason);
  assert.equal(proxy.count, 8);
  const off = buildRoundProxy(mesh, round([edge], { size: 2, chain: false }));
  assert.equal(off.count, 1, 'Tangent Chain off: only the picked edge');
  // Four top edges of a plain box chamfered: four regions.
  const plain = run([box]);
  const top = plain.edges.filter((e) => close(e.a[2], 20) && close(e.b[2], 20));
  assert.equal(buildRoundProxy(plain, round(top, { kind: 'chamfer', size: 3 })).count, 4);
});

test('an end face at an angle: the region and the strip end on that face', () => {
  // A box whose vertical edge at x = 40, y = 0 is chamfered 10 mm: the top front edge then ends on the 45° chamfer face.
  const corner = run([box]).edges.find((e) => !close(e.a[2], e.b[2]) && close(e.a[0], 40) && close(e.a[1], 0));
  const base = [box, { id: 'f2', type: 'round', body: 'f1', edges: [ref(corner)], kind: 'chamfer', size: 10 }];
  const mesh = run(base);
  const edge = topFront(mesh);
  assert.ok(edge, 'the shortened top front edge');
  const proxy = buildRoundProxy(mesh, round([edge], { kind: 'chamfer', size: 2 }));
  assert.equal(proxy.reason, undefined, proxy.reason);
  // The chamfer face is the plane x + (-y)... through (30, 0) and (40, 10): x - y = 30.
  const ends = points(proxy.surface.positions).filter((p) => p[0] > 25);
  for (const p of ends) assert.ok(p[0] - p[1] <= 30 + 1e-6, `within the chamfer face: ${p}`);
  assert.ok(ends.some((p) => close(p[0] - p[1], 30, 1e-6)), 'the strip reaches the chamfer face');
});

test('what the proxy cannot draw falls back (null reason): concave, variable radius, too many edges, unsupported faces', () => {
  const mesh = run([box]);
  const edge = topFront(mesh);
  assert.match(buildRoundProxy(mesh, round([edge], { radiusType: 'variable', endSize: 3 })).reason, /sizes/);
  // An L of two joined boxes: the inside edge is concave.
  const step = { id: 'f2', type: 'box', operation: 'join', placement: { origin: 'XY' }, u: 0, v: 0, length: 40, width: 10, height: 40 };
  const ell = run([box, step]);
  const inside = ell.edges.find((e) => e.curve === 'LINE' && close(e.a[1], 10) && close(e.b[1], 10) && close(e.a[2], 20) && close(e.b[2], 20));
  assert.ok(inside && !inside.convex, 'the inside edge of the L');
  assert.match(buildRoundProxy(ell, round([inside])).reason, /concave/);
  // Thirty-six vent rims at once is more than the shader holds.
  const vents = [cylinder];
  for (let i = 0; i < 36; i++) vents.push({ id: `v${i}`, type: 'cylinder', operation: 'cut', placement: { origin: 'XY' }, u: -12.5 + (i % 6) * 5, v: -12.5 + Math.floor(i / 6) * 5, diameter: 2, height: 40 });
  const vented = run(vents);
  const rims = vented.edges.filter((e) => e.curve === 'CIRCLE' && close(e.m[2], 40) && e.convex);
  assert.ok(rims.length > 16);
  assert.match(buildRoundProxy(vented, round(rims, { size: 0.3 })).reason, /more than 16/);
  // A straight edge on a curved face (the seam-free side of a half cylinder is not supported).
  const half = run([cylinder, { id: 'f2', type: 'box', operation: 'cut', placement: { origin: 'XY' }, u: -30, v: 0, length: 60, width: 30, height: 60 }]);
  const flatToCurved = half.edges.find((e) => e.curve === 'LINE' && e.convex && close(e.a[0], e.b[0]) && close(e.a[1], e.b[1]));
  assert.ok(flatToCurved, 'the straight edge where the cut meets the cylinder');
  assert.match(buildRoundProxy(half, round([flatToCurved], { size: 1 })).reason, /curved face/);
  // An edge that is not on the model.
  assert.match(buildRoundProxy(mesh, round([{ a: [1, 2, 3], m: [1, 2, 4], b: [1, 2, 5] }])).reason, /not found/);
});
