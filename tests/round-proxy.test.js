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

// Triangles of the proxy's surface: { points, normal } (the three vertex normals agree on a flat cap; the first is kept).
const triangles = (proxy) => {
  const p = points(proxy.surface.positions), n = points(proxy.surface.normals);
  return Array.from({ length: p.length / 3 }, (_, i) => ({ points: p.slice(i * 3, i * 3 + 3), normal: n[i * 3] }));
};
// The area of the section of a straight concave round at x = `x`: the cap triangles lying in that plane.
const capArea = (proxy, x) => triangles(proxy).filter((t) => t.points.every((q) => close(q[0], x, 1e-6)))
  .reduce((sum, t) => sum + length(cross(sub(t.points[1], t.points[0]), sub(t.points[2], t.points[0]))) / 2, 0);

test('concave straight edge (inside of an L): material is added, nothing cut, the section capped at the open ends', () => {
  // An L of two joined boxes: the inside edge runs along x at y = 10, z = 20, between the low top and the tall wall.
  const step = { id: 'f2', type: 'box', operation: 'join', placement: { origin: 'XY' }, u: 0, v: 0, length: 40, width: 10, height: 40 };
  const ell = run([box, step]);
  const inside = ell.edges.find((e) => e.curve === 'LINE' && close(e.a[1], 10) && close(e.b[1], 10) && close(e.a[2], 20) && close(e.b[2], 20));
  assert.ok(inside && !inside.convex, 'the inside edge of the L');
  for (const [extra, area] of [[{ size: 4.3 }, (1 - Math.PI / 4) * 4.3 * 4.3], [{ kind: 'chamfer', size: 3.7 }, 3.7 * 3.7 / 2], [{ kind: 'chamfer', chamferType: 'two', size: 2.2, size2: 5.1 }, 2.2 * 5.1 / 2]]) {
    const feature = round([inside], extra);
    const proxy = buildRoundProxy(ell, feature);
    assert.equal(proxy.reason, undefined, `${JSON.stringify(extra)}: ${proxy.reason}`);
    assert.equal(proxy.count, 0, 'an inside round cuts nothing away');
    // The caps at x = 0 and x = 40 close the added section (a fillet's arc as a fine polygon); its area times the length is what
    // OpenCascade adds.
    assert.ok(close(capArea(proxy, 0), area, 0.01 * area) && close(capArea(proxy, 40), area, 0.01 * area), `${JSON.stringify(extra)}: caps ${capArea(proxy, 0)} vs ${area}`);
    const added = run([box, step, feature]).volume - ell.volume;
    assert.ok(Math.abs(area * 40 - added) / added < 0.01, `${JSON.stringify(extra)}: ${area * 40} vs ${added}`);
    // The caps face out of their ends; the surface stays within the corner's empty wedge and faces away from the corner.
    for (const t of triangles(proxy)) {
      const [y, z] = [t.points[0][1], t.points[0][2]];
      if (t.points.every((q) => close(q[0], 0, 1e-6))) { assert.ok(t.normal[0] < -0.99, 'the x = 0 cap faces -x'); continue; }
      if (t.points.every((q) => close(q[0], 40, 1e-6))) { assert.ok(t.normal[0] > 0.99, 'the x = 40 cap faces +x'); continue; }
      assert.ok(y >= 10 - 1e-9 && z >= 20 - 1e-9, `in the empty wedge: ${t.points[0]}`);
      assert.ok(t.normal[1] + t.normal[2] > 0, `facing away from the corner: ${t.normal}`);
    }
  }
  // Two different fillet sizes are refused on an inside edge by the kernel (round-elliptic.js): nothing is drawn either.
  assert.match(buildRoundProxy(ell, round([inside], { size: 2.4, size2: 3.9 })).reason, /inside edge/);
  // A fillet's surface is the circle 4.3 mm from both faces.
  const fillet = buildRoundProxy(ell, round([inside], { size: 4.3 }));
  for (const t of triangles(fillet)) for (const q of t.points) {
    if (close(q[0], 0, 1e-6) || close(q[0], 40, 1e-6)) continue;
    assert.ok(close(Math.hypot(q[1] - 14.3, q[2] - 24.3), 4.3, 1e-6), `on the circle: ${q}`);
  }
  assert.ok(fillet.lines.positions.length >= 4 * 6, 'the tangent lines and the section at each end');
});

test('concave edge running into walls (a pocket floor): no caps where the walls cover the ends', () => {
  const pocket = { id: 'f2', type: 'box', operation: 'cut', placement: { origin: 'XY' }, u: 10, v: 10, length: 20, width: 10, height: 10, lift: 10 };
  const mesh = run([box, pocket]);
  const floor = mesh.edges.find((e) => e.curve === 'LINE' && close(e.a[1], 10) && close(e.b[1], 10) && close(e.a[2], 10) && close(e.b[2], 10));
  assert.ok(floor && !floor.convex, 'the pocket floor edge along the y = 10 wall');
  const feature = round([floor], { size: 2.6, chain: false });
  const proxy = buildRoundProxy(mesh, feature);
  assert.equal(proxy.reason, undefined, proxy.reason);
  assert.ok(triangles(proxy).every((t) => Math.abs(t.normal[0]) < 1e-6), 'no cap: the end walls of the pocket cover both ends');
  const xs = points(proxy.surface.positions).map((q) => q[0]);
  assert.ok(close(Math.min(...xs), 10, 1e-6) && close(Math.max(...xs), 30, 1e-6), 'the surface runs from wall to wall');
});

test('concave circular edge (a boss on a plate): the revolved section adds what OpenCascade adds', () => {
  const boss = { id: 'f2', type: 'cylinder', operation: 'join', placement: { origin: 'XY' }, u: 20, v: 15, diameter: 10, height: 10, lift: 20 };
  const mesh = run([box, boss]);
  const foot = mesh.edges.find((e) => e.curve === 'CIRCLE' && close(e.m[2], 20) && !e.convex);
  assert.ok(foot, 'the concave circle where the boss meets the top');
  for (const [extra, area, centroid] of [[{ size: 2.3 }, (1 - Math.PI / 4) * 2.3 * 2.3, 5 + 2.3 * (10 - 3 * Math.PI) / (3 * (4 - Math.PI))], [{ kind: 'chamfer', size: 1.9 }, 1.9 * 1.9 / 2, 5 + 1.9 / 3]]) {
    const feature = round([foot], extra);
    const proxy = buildRoundProxy(mesh, feature);
    assert.equal(proxy.reason, undefined, `${JSON.stringify(extra)}: ${proxy.reason}`);
    assert.equal(proxy.count, 0);
    for (const q of points(proxy.surface.positions)) {
      const r = Math.hypot(q[0] - 20, q[1] - 15);
      assert.ok(r >= 5 - 1e-6 && q[2] >= 20 - 1e-6, `outside the boss, above the plate: r ${r}, z ${q[2]}`);
    }
    // Pappus: the section revolved about the boss axis.
    const added = run([box, boss, feature]).volume - mesh.volume;
    const drawn = 2 * Math.PI * centroid * area;
    assert.ok(Math.abs(drawn - added) / added < 0.01, `${JSON.stringify(extra)}: ${drawn} vs ${added}`);
  }
});

test('what the proxy cannot draw falls back (null reason): variable radius, too many edges, unsupported faces', () => {
  const mesh = run([box]);
  const edge = topFront(mesh);
  assert.match(buildRoundProxy(mesh, round([edge], { radiusType: 'variable', endSize: 3 })).reason, /sizes/);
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

test('a cached selection follows new sizes, kind, edge grouping and input mesh', () => {
  const mesh = run([box]);
  const [first, second] = mesh.edges;
  const feature = round([first], { sets: [{ edges: [ref(second)], size: 3 }] });
  const old = buildRoundProxy(mesh, feature);
  const saved = structuredClone(old);
  assert.equal(old.count, 2);
  for (const change of [
    { size: 4, sets: [{ edges: [ref(second)], size: 1 }] },
    { kind: 'chamfer', size: 3, size2: 1 },
    { edges: [ref(second)], sets: [{ edges: [ref(first)], size: 3 }] },
    { edges: [ref(second), ref(first)], sets: [] },
  ]) {
    Object.assign(feature, change);
    const next = buildRoundProxy(mesh, feature);
    assert.equal(next.count, 2);
    assert.deepEqual(next, buildRoundProxy(structuredClone(mesh), feature));
    assert.deepEqual(old, saved);
  }
  assert.match(buildRoundProxy(run([cylinder]), feature).reason, /not found/);
});

test('a circular inside fillet fills out continuously beyond the rim and keeps both contacts', () => {
  const base = [{ ...cylinder, diameter: 180, height: 15 },
    { ...cylinder, id: 'f2', operation: 'join', diameter: 5, height: 40, lift: 15 }];
  const mesh = run(base);
  const foot = mesh.edges.find((edge) => !edge.convex && edge.curve === 'CIRCLE');
  assert.ok(close(foot.rimRoom[0], 87.5) && close(foot.rimRoom[1], 40));
  let previous = 0;
  for (const size of [87.5, 87.6, 100, 120, 180]) {
    const feature = round([foot], { size, size2: 40 });
    const exact = run([...base, feature]);
    assert.ok(exact.volume > previous);
    previous = exact.volume;
    assert.equal(exact.bodies.length, 1);
    const proxy = buildRoundProxy(mesh, feature);
    assert.equal(Boolean(proxy.rimHeld), size > 87.5);
    assert.equal(Boolean(exact.roundNotes?.f9?.includes('rim')), size > 87.5);
    const strip = points(proxy.surface.positions);
    assert.ok(strip.every(([x, y, z]) => Math.hypot(x, y) <= 90.00001 && z <= 55.00001 && z >= 14.99999));
    assert.ok(strip.some(([x, y, z]) => close(Math.hypot(x, y), 90) && close(z, 15)));
    assert.ok(strip.some(([x, y, z]) => close(Math.hypot(x, y), 2.5) && close(z, 55)));
    const face = exact.faces.find((f) => f.round === 'f9');
    assert.ok(close(face.bounds.max[2], 55));
    assert.ok(Math.max(face.bounds.max[0], -face.bounds.min[0]) > 89.9);
  }
  const linked = run([...base, round([foot], { size: 100 })]);
  assert.deepEqual(linked.roundNotes.f9, ['rim']);
});
