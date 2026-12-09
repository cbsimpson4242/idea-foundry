import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { analyzeSketch } from '../src/sketch-profiles.js';
import { multi, near, rectangle, sketchOf } from './sketch-fixtures.js';

const regions = (sketch) => {
  const analysis = analyzeSketch(sketch);
  assert.equal(analysis.error, null, analysis.error);
  return analysis;
};
const at = (analysis, point) => {
  const found = analysis.profiles.filter((profile) => profile.contains(point));
  assert.equal(found.length, 1, `exactly one region contains ${point}`);
  return found[0];
};
const areas = (analysis) => analysis.profiles.map((p) => p.area).sort((a, b) => a - b);
const exactSegments = (profile) => [profile.outer, ...profile.holes].every((loop) => loop.segments.every((s) => ['line', 'arc', 'circle'].includes(s.kind) && (s.kind !== 'arc' || (s.via && s.center && s.radius > 0))));

test('profile keys of every pre-change sketch are unchanged (base commit fixture)', () => {
  const base = JSON.parse(readFileSync(new URL('./fixtures/legacy-profile-keys.json', import.meta.url), 'utf8'));
  for (const [name, { sketch, profiles }] of Object.entries(base)) {
    const now = regions(sketch);
    for (const old of profiles) {
      const match = now.profiles.find((p) => p.key === old.key);
      assert.ok(match, `${name}: key ${old.key} still exists`);
      near(assert, match.area, old.area, 1e-9);
      assert.ok(match.contains(old.probe), `${name}: key ${old.key} still names the same region`);
    }
  }
});

test('two crossing squares make three regions: two L shapes and their overlap', () => {
  const a = regions(multi([{ rect: [20, 20, 0, 0] }, { rect: [20, 20, 10, 10] }]));
  assert.equal(a.profiles.length, 3);
  near(assert, at(a, [5, 5]).area, 300, 1e-12);
  near(assert, at(a, [15, 15]).area, 100, 1e-12);
  near(assert, at(a, [25, 25]).area, 300, 1e-12);
  assert.ok(a.profiles.every((p) => p.key.startsWith('region:')), 'split curves give boundary keys');
  assert.ok(a.profiles.every((p) => p.outer.segments.every((s) => s.kind === 'line')));
  assert.equal(new Set(a.profiles.map((p) => p.key)).size, 3);
  // Exact vertex at the crossing (20, 10) and (10, 20), no polygonisation.
  const overlap = at(a, [15, 15]);
  assert.deepEqual(overlap.outer.segments.map((s) => s.from.map((v) => Math.round(v * 1e9) / 1e9)).sort(), [[10, 10], [10, 20], [20, 10], [20, 20]]);
});

test('a bow-tie is two triangles meeting at the crossing', () => {
  const bow = sketchOf({ points: { a: [0, 0], b: [10, 10], c: [10, 0], d: [0, 10] }, lines: { e1: ['a', 'b'], e2: ['b', 'c'], e3: ['c', 'd'], e4: ['d', 'a'] } });
  const a = regions(bow);
  assert.deepEqual(areas(a), [25, 25]);
  near(assert, at(a, [2, 5]).area, 25, 1e-12);
  near(assert, at(a, [8, 5]).area, 25, 1e-12);
});

test('region keys follow topology through dimension edits and are independent of input order', () => {
  const s = multi([{ rect: [20, 20, 0, 0] }, { rect: [20, 20, 10, 10] }]);
  const keys = regions(s).profiles.map((p) => p.key);
  const moved = structuredClone(s);
  for (const p of moved.points) if (p.id.startsWith('s1')) { p.u += 3; p.v -= 2; }
  assert.deepEqual(regions(moved).profiles.map((p) => p.key), keys);
  const reordered = structuredClone(s); reordered.entities.reverse(); reordered.points.reverse();
  assert.deepEqual(regions(reordered).profiles.map((p) => p.key), keys);
  const apart = structuredClone(s);
  for (const p of apart.points) if (p.id.startsWith('s1')) p.u += 40;
  assert.ok(regions(apart).profiles.every((p) => !keys.includes(p.key)), 'a lost crossing never reuses an old key');
});

test('a diagonal between existing corners splits a rectangle into two whole-curve triangles', () => {
  const s = rectangle(20, 10);
  s.entities.push({ id: 'e9', kind: 'line', a: 'p1', b: 'p3', construction: false });
  const a = regions(s);
  assert.deepEqual(a.profiles.map((p) => p.key), ['e1+e2+e9', 'e3+e4+e9']);
  assert.deepEqual(areas(a), [100, 100]);
});

test('a line across a circle makes two exact half discs; the outside pieces are open', () => {
  const s = sketchOf({ points: { c: [0, 0], a: [-20, 0], b: [20, 0] }, circles: { e1: ['c', 10] }, lines: { e2: ['a', 'b'] } });
  const a = regions(s);
  assert.equal(a.profiles.length, 2);
  near(assert, at(a, [0, 5]).area, 50 * Math.PI, 1e-12);
  near(assert, at(a, [0, -5]).area, 50 * Math.PI, 1e-12);
  assert.equal(a.openCount, 2);
  const top = at(a, [0, 5]);
  assert.deepEqual(top.outer.segments.map((seg) => seg.kind).sort(), ['arc', 'line']);
  const arc = top.outer.segments.find((seg) => seg.kind === 'arc');
  assert.equal(arc.radius, 10); near(assert, arc.via[1], 10, 1e-12); near(assert, arc.via[0], 0, 1e-9);
});

test('a circle biting a rectangle edge gives three regions with exact areas', () => {
  const a = regions(multi([{ rect: [20, 20, 0, 0] }, { circle: [5, 20, 10] }]));
  assert.equal(a.profiles.length, 3);
  near(assert, at(a, [5, 10]).area, 400 - 12.5 * Math.PI, 1e-12);
  near(assert, at(a, [18, 10]).area, 12.5 * Math.PI, 1e-12);
  near(assert, at(a, [22, 10]).area, 12.5 * Math.PI, 1e-12);
  assert.ok(a.profiles.every(exactSegments));
});

test('T-junctions split a region; a dangling line is ignored and keeps the whole-curve key', () => {
  const split = rectangle(20, 20);
  split.points.push({ id: 'x', u: 10, v: 0 }, { id: 'y', u: 10, v: 20 });
  split.entities.push({ id: 'e9', kind: 'line', a: 'x', b: 'y', construction: false });
  const a = regions(split);
  assert.deepEqual(areas(a), [200, 200]);
  const dangling = rectangle(20, 20);
  dangling.points.push({ id: 'x', u: 10, v: 0 }, { id: 'y', u: 10, v: -10 });
  dangling.entities.push({ id: 'e9', kind: 'line', a: 'x', b: 'y', construction: false });
  const b = regions(dangling);
  assert.deepEqual(b.profiles.map((p) => p.key), ['e1+e2+e3+e4']);
  assert.equal(b.openCount, 1);
  near(assert, b.profiles[0].area, 400, 1e-12);
  // A line from a corner outward (a branch) is also ignored rather than refused.
  const branch = multi([{ rect: [20, 20, 0, 0] }]);
  branch.points.push({ id: 'x', u: 40, v: 40 });
  branch.entities.push({ id: 'eo', kind: 'line', a: 's0p3', b: 'x', construction: false });
  assert.deepEqual(regions(branch).profiles.map((p) => p.key), ['s0e1+s0e2+s0e3+s0e4']);
});

test('multi-way junctions: two diagonals and a centre line make six exact triangles', () => {
  const s = rectangle(20, 20);
  s.points.push({ id: 'x', u: 10, v: 0 }, { id: 'y', u: 10, v: 20 });
  s.entities.push({ id: 'd1', kind: 'line', a: 'p1', b: 'p3', construction: false }, { id: 'd2', kind: 'line', a: 'p2', b: 'p4', construction: false }, { id: 'm', kind: 'line', a: 'x', b: 'y', construction: false });
  const a = regions(s);
  assert.deepEqual(areas(a), [50, 50, 50, 50, 100, 100]);
  // Three circles through two common points.
  const c = multi([{ circle: [5, 3, 4] }, { circle: [5, -3, 4] }, { circle: [5, 0, 5] }]);
  const b = analyzeSketch(c);
  assert.equal(b.error, null);
  assert.equal(b.profiles.length, 6, 'V=4 (one triple point), E=9, so six bounded faces');
  for (const p of b.profiles) { assert.ok(p.area > 0); at(b, p.centroid); }
  near(assert, b.profiles.reduce((sum, p) => sum + p.area, 0), unionAreaOfCircles(c), 1e-7);
});

// Union area of the circles: exact chord lengths per row, midpoint rule across rows.
function unionAreaOfCircles(sketch) {
  const circles = sketch.entities.map((e) => { const p = sketch.points.find((q) => q.id === e.c); return [p.u, p.v, e.r]; });
  const lo = Math.min(...circles.map(([, v, r]) => v - r)), hi = Math.max(...circles.map(([, v, r]) => v + r));
  const rows = 200000; let total = 0;
  for (let i = 0; i < rows; i++) {
    const y = lo + (hi - lo) * (i + 0.5) / rows;
    const spans = circles.filter(([, v, r]) => Math.abs(y - v) < r).map(([u, v, r]) => { const h = Math.sqrt(r * r - (y - v) ** 2); return [u - h, u + h]; }).sort((a, b) => a[0] - b[0]);
    let end = -Infinity;
    for (const [a, b] of spans) { if (b <= end) continue; total += b - Math.max(a, end); end = b; }
  }
  return total * (hi - lo) / rows; // midpoint rule: ~1e-8 relative here

}

test('tangent touches: a circle inside a rectangle touching an edge, and two tangent circles', () => {
  const a = regions(multi([{ rect: [20, 20, 0, 0] }, { circle: [5, 10, 5] }]));
  assert.equal(a.profiles.length, 2);
  const outer = at(a, [2, 15]);
  near(assert, outer.area, 400 - 25 * Math.PI, 1e-12);
  assert.equal(outer.holes.length, 1, 'the touching circle is a hole of the outer region');
  assert.equal(outer.holes[0].segments[0].kind, 'circle');
  near(assert, at(a, [10, 5]).area, 25 * Math.PI, 1e-12);
  const b = regions(multi([{ circle: [5, 0, 0] }, { circle: [5, 10, 0] }]));
  assert.deepEqual(b.profiles.map((p) => p.key), ['s0e', 's1e'], 'whole tangent circles keep their own keys');
  near(assert, b.profiles[0].area, 25 * Math.PI, 1e-12);
  // Internally tangent circles: the small disc and the crescent around it.
  const c = regions(multi([{ circle: [10, 0, 0] }, { circle: [5, 5, 0] }]));
  assert.deepEqual(areas(c).map((v) => Math.round(v * 1e9) / 1e9), [25 * Math.PI, 75 * Math.PI].map((v) => Math.round(v * 1e9) / 1e9));
  // A line tangent to a circle does not split it.
  const d = sketchOf({ points: { c: [0, 0], a: [-20, 10], b: [20, 10] }, circles: { e1: ['c', 10] }, lines: { e2: ['a', 'b'] } });
  const tangentLine = regions(d);
  assert.deepEqual(tangentLine.profiles.map((p) => p.key), ['e1']);
  near(assert, tangentLine.profiles[0].area, 100 * Math.PI, 1e-12);
});

test('squares touching only at a corner position are two regions', () => {
  const a = regions(multi([{ rect: [10, 10, 0, 0] }, { rect: [10, 10, 10, 10] }]));
  assert.deepEqual(a.profiles.map((p) => p.key), ['s0e1+s0e2+s0e3+s0e4', 's1e1+s1e2+s1e3+s1e4']);
  assert.deepEqual(areas(a), [100, 100]);
});

test('a bridge between two loops is ignored; a bridged inner circle is still a hole', () => {
  const s = multi([{ rect: [10, 10, 0, 0] }, { rect: [10, 10, 30, 0] }]);
  s.entities.push({ id: 'b', kind: 'line', a: 's0p2', b: 's1p1', construction: false });
  const a = regions(s);
  assert.deepEqual(areas(a), [100, 100]);
  const ring = sketchOf({ points: { ...Object.fromEntries(Object.entries({ p1: [0, 0], p2: [20, 0], p3: [20, 20], p4: [0, 20] })), c: [10, 10], q: [13, 10], r: [20, 10] },
    lines: { e1: ['p1', 'p2'], e2: ['p2', 'p3'], e3: ['p3', 'p4'], e4: ['p4', 'p1'], b: ['q', 'r'] }, circles: { k: ['c', 3] } });
  const b = regions(ring);
  near(assert, at(b, [2, 2]).area, 400 - 9 * Math.PI, 1e-12);
  near(assert, at(b, [10, 10]).area, 9 * Math.PI, 1e-12);
});

test('duplicate and overlapping curves are refused with the entities and location', () => {
  const edge = analyzeSketch(multi([{ rect: [10, 10, 0, 0] }, { rect: [10, 10, 10, 5] }]));
  assert.deepEqual(edge.profiles, []);
  assert.match(edge.error, /s0e2 and s1e4 overlap .* near \(10, 5\)/);
  const twin = rectangle(10, 10);
  twin.entities.push({ id: 'e9', kind: 'line', a: 'p2', b: 'p1', construction: false });
  assert.match(analyzeSketch(twin).error, /e1 and e9 overlap/);
  assert.match(analyzeSketch(multi([{ circle: [10, 0, 0] }, { circle: [10, 0, 0] }])).error, /overlap/);
  const arcs = sketchOf({ points: { c: [0, 0], a: [10, 0], b: [0, 10], d: [-10, 0] }, arcs: { e1: ['c', 'a', 'b'], e2: ['c', 'b', 'd'] }, circles: { e3: ['c', 10] } });
  assert.match(analyzeSketch(arcs).error, /overlap/);
  // Collinear lines meeting end to end are not an overlap.
  const chain = sketchOf({ points: { a: [0, 0], b: [10, 0], c: [20, 0], d: [10, 10] }, lines: { e1: ['a', 'b'], e2: ['b', 'c'], e3: ['c', 'd'], e4: ['d', 'a'] } });
  near(assert, regions(chain).profiles[0].area, 100, 1e-12);
});

test('nested groups: every enclosed region is selectable and holes subtract exactly', () => {
  const a = regions(multi([{ rect: [100, 100, 0, 0] }, { circle: [30, 50, 50] }, { rect: [10, 10, 45, 45] }]));
  assert.equal(a.profiles.length, 3);
  near(assert, at(a, [5, 5]).area, 10000 - 900 * Math.PI, 1e-12);
  near(assert, at(a, [30, 50]).area, 900 * Math.PI - 100, 1e-12);
  near(assert, at(a, [50, 50]).area, 100, 1e-12);
  // Crossing geometry inside a hole still forms its own regions.
  const b = regions(multi([{ rect: [100, 100, 0, 0] }, { rect: [20, 20, 30, 30] }, { rect: [20, 20, 40, 40] }]));
  assert.equal(b.profiles.length, 4);
  near(assert, at(b, [5, 5]).area, 10000 - 700, 1e-12);
});
