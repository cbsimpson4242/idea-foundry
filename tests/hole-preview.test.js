import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DEFAULT_HOLE, holeBoreDiameter, holeSection, holeVolume, normalizeHole } from '../src/hole.js';
import { MAX_INSTANT_REGIONS, REGION_FLOATS, insideRegion } from '../src/instant-preview.js';
import { buildHoleProxy, holeGhost, holePreviewDepth, meshBounds, reachAlong, revolvedRegion, sectionFan, segmentsFor } from '../src/hole-preview.js';

const hole = (rest = {}) => normalizeHole({ id: 'h', type: 'hole', placement: 'point', ...DEFAULT_HOLE, ...rest });
const down = { origin: [20, -30, 200], direction: [0, 0, -1] };
// The volume a closed triangle soup encloses (divergence theorem), with outward winding.
const enclosed = (positions) => {
  let sum = 0;
  for (let at = 0; at < positions.length; at += 9) {
    const a = positions.subarray(at, at + 3), b = positions.subarray(at + 3, at + 6), c = positions.subarray(at + 6, at + 9);
    sum += a[0] * (b[1] * c[2] - b[2] * c[1]) - a[1] * (b[0] * c[2] - b[2] * c[0]) + a[2] * (b[0] * c[1] - b[1] * c[0]);
  }
  return sum / 6;
};
// A box mesh of the extent (only its vertices matter here).
const boxMesh = ([x0, y0, z0], [x1, y1, z1]) => ({ vertices: new Float32Array([x0, y0, z0, x1, y1, z1, x0, y1, z1, x1, y0, z0]) });
const at = (axis, rho, z, angle = 0.3) => {
  const x = [1, 0, 0], y = [0, 1, 0];
  return axis.origin.map((value, i) => value + axis.direction[i] * z + (x[i] * Math.cos(angle) + y[i] * Math.sin(angle)) * rho);
};
const inAny = (proxy, q) => Array.from({ length: proxy.count }, (_, index) => index).some((index) => insideRegion(proxy.regions, index, q));

test('the ghost is the exact hole: its volume is the hole volume for every hole type', () => {
  for (const options of [
    {}, { drillPoint: 'flat', drillAngle: undefined }, { holeType: 'counterbore' }, { holeType: 'countersink' },
    { holeType: 'countersink', drillPoint: 'flat', drillAngle: undefined }, { depth: 115 }, { tap: 'clearance', clearance: { size: 'M6', fit: 'normal' } },
  ]) {
    const h = hole(options);
    const ghost = holeGhost(h, [down], [h.depth]);
    const volume = enclosed(ghost.positions);
    // The revolve is faceted (segmentsFor): the volume of the inscribed polygon of revolution.
    const n = segmentsFor(Math.max(...holeSection(h, h.depth, 0).map(([rho]) => rho)));
    const want = holeVolume(h, h.depth) * Math.sin(2 * Math.PI / n) / (2 * Math.PI / n);
    assert.ok(Math.abs(volume - want) / want < 1e-4, `${JSON.stringify(options)}: ${volume} vs ${want}`);
    assert.equal(ghost.positions.length, ghost.normals.length);
    assert.ok(ghost.lines.length > 0 && ghost.lines.length % 6 === 0);
    assert.deepEqual(ghost.holes.map((item) => item.depth), [h.depth]);
  }
});

test('the ghost sits on the axis, reaches the depth plus the drill point and nothing above the face', () => {
  const h = hole({ depth: 115 });
  const ghost = holeGhost(h, [down], [115]);
  let top = -Infinity, bottom = Infinity, far = 0;
  for (let i = 0; i < ghost.positions.length; i += 3) {
    top = Math.max(top, ghost.positions[i + 2]); bottom = Math.min(bottom, ghost.positions[i + 2]);
    far = Math.max(far, Math.hypot(ghost.positions[i] - 20, ghost.positions[i + 1] + 30));
  }
  const tip = 2.5 / Math.tan(59 * Math.PI / 180);
  assert.ok(Math.abs(top - 200) < 1e-4, `top ${top}`);
  assert.ok(Math.abs(bottom - (200 - 115 - tip)) < 1e-3, `bottom ${bottom}`);
  assert.ok(Math.abs(far - 2.5) < 1e-4);
  assert.ok(Math.abs(ghost.holes[0].tip - tip) < 1e-9);
  // Several holes: one ghost each.
  const two = holeGhost(h, [down, { origin: [0, 0, 200], direction: [0, 0, -1] }], [115, 115]);
  assert.equal(two.holes.length, 2);
  assert.ok(Math.abs(enclosed(two.positions) - 2 * enclosed(ghost.positions)) < 1e-4 * holeVolume(h, 115));
  assert.equal(holeGhost(h, [down], [null]), null, 'no depth, no ghost');
});

test('bore depth as the kernel works it out: Distance, To a plane, All past the far side', () => {
  assert.equal(holePreviewDepth(hole({ depth: 12 }), down), 12);
  const to = hole({ extent: 'object', object: { kind: 'plane', ref: { origin: 'XY' } } });
  assert.equal(holePreviewDepth(to, down, { objectPlane: { origin: [0, 0, 50], normal: [0, 0, 1] } }), 150);
  assert.equal(holePreviewDepth(to, down, { objectPlane: { origin: [0, 0, 250], normal: [0, 0, 1] } }), null, 'behind the hole');
  assert.equal(holePreviewDepth(to, down, { objectPlane: { origin: [0, 0, 0], normal: [1, 0, 0] } }), null, 'parallel');
  assert.equal(holePreviewDepth(to, down), null, 'unknown plane');
  const bounds = meshBounds(boxMesh([-100, -100, 0], [100, 100, 200]));
  assert.deepEqual(bounds, [[-100, -100, 0], [100, 100, 200]]);
  assert.equal(reachAlong(bounds, down.origin, down.direction), 200);
  const all = hole({ extent: 'all' });
  assert.equal(holePreviewDepth(all, down, { bounds }), 201);
  assert.equal(holePreviewDepth(all, { origin: [0, 0, 200], direction: [0, 0, 1] }, { bounds }), null, 'no material ahead');
});

test('the section fans from its first point and each fan triangle revolves into a region that holds exactly its points', () => {
  for (const options of [{}, { holeType: 'counterbore' }, { holeType: 'countersink' }, { drillPoint: 'flat', drillAngle: undefined }]) {
    const h = hole(options);
    const section = holeSection(h, 10, 0.05);
    const fan = sectionFan(section);
    assert.ok(fan && fan.length === section.length - 2, JSON.stringify(options));
  }
  const region = revolvedRegion(down, [[0, -1], [3, -1], [3, 10]]);
  assert.equal(region.radius, 0);
  assert.deepEqual(region.origin, [20, -30, 201]);
  // A non-star section is refused.
  assert.equal(sectionFan([[0, 0], [5, 0], [1, 1], [5, 2], [0, 3]]), null);
  assert.ok(segmentsFor(2.5) >= 32 && segmentsFor(100) === 128 && segmentsFor(0) === 32);
});

test('the instant cut removes the hole and only the hole, and draws its walls from inside', () => {
  const base = boxMesh([-100, -100, 0], [100, 100, 200]);
  for (const options of [{ depth: 115 }, { holeType: 'counterbore', depth: 20 }, { holeType: 'countersink', depth: 20 }]) {
    const h = hole(options);
    const proxy = buildHoleProxy(base, h, [down], [h.depth]);
    assert.equal(proxy.kind, 'hole');
    assert.equal(proxy.body, null, 'a hole cuts every body');
    assert.equal(proxy.regions.length, proxy.count * REGION_FLOATS);
    const section = holeSection(h, h.depth, 0);
    const bore = holeBoreDiameter(h) / 2;
    // Inside: the bore just under the face, half way down, the head of a counterbore / countersink at the face.
    assert.ok(inAny(proxy, at(down, 0.2, 0.001)), 'the face opens at the centre');
    assert.ok(inAny(proxy, at(down, bore * 0.98, h.depth / 2)), 'half way down the bore');
    assert.ok(inAny(proxy, at(down, bore * 0.5, h.depth + 0.1 * (section.at(-1)[1] - h.depth))), 'the drill point');
    // Outside: beside the bore, below the tip, above the face beyond the margin.
    assert.ok(!inAny(proxy, at(down, (options.holeType ? 10 : bore) * 1.05, 0.5)), 'beside the opening');
    assert.ok(!inAny(proxy, at(down, bore * 1.02, h.depth / 2 + 3)), 'beside the bore');
    assert.ok(!inAny(proxy, at(down, 0, section.at(-1)[1] + 0.01)), 'below the drill point');
    assert.ok(!inAny(proxy, at(down, 0, -0.1)), 'above the face');
    // Walls face into the hole: each wall triangle's normal points towards the axis or up the axis (outward of the material).
    const { positions, normals, own } = proxy.surface;
    assert.ok(positions.length > 0 && own.length === positions.length / 3 && own.every((tag) => tag >= 1 && tag <= proxy.count));
    for (let i = 0; i < positions.length; i += 9) {
      const centre = [0, 1, 2].map((k) => (positions[i + k] + positions[i + 3 + k] + positions[i + 6 + k]) / 3);
      const cross = [0, 1, 2].map((k) => {
        const a = [0, 1, 2].map((j) => positions[i + 3 + j] - positions[i + j]), b = [0, 1, 2].map((j) => positions[i + 6 + j] - positions[i + j]);
        return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]][k];
      });
      const toAxis = [20 - centre[0], -30 - centre[1], 0];
      assert.ok(cross[0] * toAxis[0] + cross[1] * toAxis[1] + cross[2] * 1 >= -1e-9, 'faces the hole');
      assert.ok(normals[i] * cross[0] + normals[i + 1] * cross[1] + normals[i + 2] * cross[2] >= -1e-12, 'winding follows the normal');
    }
    assert.ok(proxy.lines.positions.length > 0 && proxy.lines.own.length === proxy.lines.positions.length / 3);
  }
});

test('a hole deeper than the model is cut through and drawn open; too many regions draw nothing', () => {
  const base = boxMesh([-100, -100, 150], [100, 100, 200]);
  const h = hole({ depth: 115 });
  const proxy = buildHoleProxy(base, h, [down], [115]);
  assert.ok(inAny(proxy, at(down, 2, 49.99)), 'open to the far face');
  let lowest = Infinity;
  for (let i = 2; i < proxy.surface.positions.length; i += 3) lowest = Math.min(lowest, proxy.surface.positions[i]);
  assert.ok(lowest >= 150 - 0.1, `walls end at the far side (${lowest})`);
  const many = Array.from({ length: 9 }, (_, i) => ({ origin: [i * 10 - 40, 0, 200], direction: [0, 0, -1] }));
  assert.ok(2 * many.length > MAX_INSTANT_REGIONS);
  assert.equal(buildHoleProxy(base, h, many, many.map(() => 115)), null);
  assert.ok(buildHoleProxy(base, h, many.slice(0, 8), many.slice(0, 8).map(() => 115)));
  assert.equal(buildHoleProxy(null, h, [down], [115]), null);
});
