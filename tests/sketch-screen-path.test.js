import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fixed2, screenPath, SCREEN_TOLERANCE } from '../src/sketch-screen-path.js';

// A plain projection for the tests: x, y scaled, z dropped.
const flat = (points) => Float64Array.from(points.flatMap(([x, y, z = 0]) => [x, y, z]));
const scaled = (k) => ([x, y]) => ({ x: x * k, y: y * k });
const parse = (d) => d.replace(/ Z$/, '').split(' ').map((part) => part.slice(1).split(',').map(Number));

test('fixed2 writes what toFixed(2) writes', () => {
  const values = [0, 1, -1, 0.125, 2.675, 1.255, -0.015, 0.004, 0.005, 0.015, 1.005, -1.005, 12.345, 99.995, 123456.789, -0.001, 1e9, -3e12, NaN, Infinity, -Infinity, 0.1 + 0.2];
  for (let i = 0; i < 5000; i++) values.push((i * 7919 % 100003) / 37 - 900, (i - 2500) / 200 + 0.005, (i - 2500) / 1000);
  for (const value of values) assert.equal(fixed2(value), value.toFixed(2), String(value));
});

test('a straight run keeps its ends; the path text matches the full path format', () => {
  const points = flat([[0, 0], [1, 0], [2, 0], [3, 0], [4, 0]]);
  assert.equal(screenPath(points, false, scaled(10)), 'M0.00,0.00 L40.00,0.00');
  assert.equal(screenPath(points, true, scaled(10)), 'M0.00,0.00 L40.00,0.00 Z');
  // Tolerance 0 draws every point, exactly as sketch-ui's svgPath wrote them.
  assert.equal(screenPath(points, false, scaled(10), 0), 'M0.00,0.00 L10.00,0.00 L20.00,0.00 L30.00,0.00 L40.00,0.00');
  assert.equal(screenPath(new Float64Array(0), true, scaled(1)), ' Z');
  assert.equal(screenPath(new Float64Array(0), false, scaled(1)), '');
});

test('corners stay and no point left out is further than the tolerance from the line drawn', () => {
  const circle = Array.from({ length: 96 }, (_, i) => [Math.cos(i / 96 * 2 * Math.PI), Math.sin(i / 96 * 2 * Math.PI)]);
  for (const radius of [3, 20, 150, 2000]) {
    const d = screenPath(flat(circle), true, scaled(radius));
    const kept = parse(d);
    assert.ok(kept.length <= 96);
    // Every original point lies within the tolerance (plus the two-decimal rounding) of the drawn closed polyline.
    for (const [x, y] of circle.map(([u, v]) => [u * radius, v * radius])) {
      let best = Infinity;
      for (let i = 0; i < kept.length; i++) {
        const [ax, ay] = kept[i], [bx, by] = kept[(i + 1) % kept.length];
        const dx = bx - ax, dy = by - ay, l2 = dx * dx + dy * dy;
        const t = l2 ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / l2)) : 0;
        best = Math.min(best, Math.hypot(x - ax - t * dx, y - ay - t * dy));
      }
      assert.ok(best <= SCREEN_TOLERANCE + 0.01, `radius ${radius}: ${best}`);
    }
    if (radius === 20) assert.ok(kept.length < 40, `a small circle needs few points (${kept.length})`);
    if (radius === 2000) assert.equal(kept.length, 96, 'a large circle keeps every sample');
  }
  const square = flat([[0, 0], [0.5, 0], [1, 0], [1, 0.5], [1, 1], [0.5, 1], [0, 1], [0, 0.5]]);
  assert.deepEqual(parse(screenPath(square, true, scaled(100))), [[0, 0], [100, 0], [100, 100], [0, 100], [0, 50]]);
});

test('a projection that is not finite draws every point unchanged', () => {
  const points = flat([[0, 0], [1, 0], [2, 0]]);
  const project = ([x]) => ({ x: x === 1 ? NaN : x, y: 0 });
  assert.equal(screenPath(points, false, project), 'M0.00,0.00 LNaN,0.00 L2.00,0.00');
});
