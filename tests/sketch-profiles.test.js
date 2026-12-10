import assert from 'node:assert/strict';
import { test } from 'node:test';
import { analyzeSketch, analyzeSketchCached, profilesOf, sketchAnalysisKey } from '../src/sketch-profiles.js';
import { circleSketch, multi, near, rectangle, sketchOf } from './sketch-fixtures.js';

test('a rectangle is one closed profile with an exact area and a stable key', () => {
  const { profiles, error } = analyzeSketch(rectangle(20, 10));
  assert.equal(error, null);
  assert.equal(profiles.length, 1);
  assert.equal(profiles[0].key, 'e1+e2+e3+e4');
  near(assert, profiles[0].area, 200, 1e-9);
  assert.equal(profiles[0].holes.length, 0);
  assert.deepEqual(profiles[0].outer.ids.slice().sort(), ['e1', 'e2', 'e3', 'e4']);
});

test('a circle is one profile', () => {
  const { profiles } = analyzeSketch(circleSketch(5, [3, 4]));
  assert.equal(profiles.length, 1);
  assert.equal(profiles[0].key, 'e1');
  near(assert, profiles[0].area, Math.PI * 25, 2e-3, 'polygon area of the sampled circle');
});

test('a circle inside a rectangle makes a hole; the ring and an island inside it are their own profiles', () => {
  const sketch = multi([{ rect: [100, 100, 0, 0] }, { circle: [30, 50, 50] }, { rect: [10, 10, 45, 45] }]);
  const { profiles, error } = analyzeSketch(sketch);
  assert.equal(error, null);
  assert.equal(profiles.length, 3);
  const outer = profiles.find((profile) => profile.outer.ids.includes('s0e1'));
  const island = profiles.find((profile) => profile.outer.ids.includes('s2e1'));
  assert.equal(outer.holes.length, 1);
  assert.deepEqual(outer.holes[0].ids, ['s1e']);
  near(assert, outer.area, 10000 - Math.PI * 900, 2e-3);
  assert.equal(island.holes.length, 0);
  near(assert, island.area, 100, 1e-9);
});

test('disjoint closed shapes are separate profiles and construction geometry is ignored', () => {
  const sketch = multi([{ rect: [10, 10, 0, 0] }, { rect: [10, 10, 50, 0] }]);
  assert.equal(analyzeSketch(sketch).profiles.length, 2);
  // A construction diagonal does not split or alter the rectangle, and does not cross-check as a crossing.
  const withDiagonal = rectangle(20, 10);
  withDiagonal.entities.push({ id: 'e9', kind: 'line', a: 'p1', b: 'p3', construction: true });
  const analysis = analyzeSketch(withDiagonal);
  assert.equal(analysis.error, null);
  assert.equal(analysis.profiles.length, 1);
  // Construction-only geometry yields nothing to extrude.
  const onlyConstruction = rectangle(20, 10);
  onlyConstruction.entities.forEach((entity) => { entity.construction = true; });
  assert.deepEqual(analyzeSketch(onlyConstruction).profiles, []);
  assert.throws(() => profilesOf(onlyConstruction), /no closed profile/i);
});

test('open chains and an empty sketch have no profile', () => {
  const open = sketchOf({ points: { a: [0, 0], b: [10, 0], c: [10, 10] }, lines: { e1: ['a', 'b'], e2: ['b', 'c'] } });
  assert.deepEqual(analyzeSketch(open).profiles, []);
  assert.throws(() => profilesOf(open), /no closed profile/i);
  assert.throws(() => profilesOf(sketchOf()), /no closed profile/i);
  // An open stray line elsewhere does not disturb a separate closed loop.
  const loop = multi([{ rect: [10, 10, 0, 0] }]);
  loop.points.push({ id: 'x', u: 100, v: 100 }, { id: 'y', u: 120, v: 100 });
  loop.entities.push({ id: 'eo', kind: 'line', a: 'x', b: 'y', construction: false });
  assert.equal(analyzeSketch(loop).profiles.length, 1);
});

test('closed profiles can be made of lines and arcs', () => {
  // A half disc: a diameter line plus a 180 degree arc.
  const half = sketchOf({
    points: { c: [0, 0], l: [-5, 0], r: [5, 0] },
    lines: { e1: ['l', 'r'] },
    arcs: { e2: ['c', 'r', 'l', true] },
  });
  const { profiles, error } = analyzeSketch(half);
  assert.equal(error, null);
  assert.equal(profiles.length, 1);
  near(assert, profiles[0].area, Math.PI * 25 / 2, 5e-3);
  const segments = profiles[0].outer.segments;
  assert.equal(segments.length, 2);
  assert.ok(segments.some((segment) => segment.kind === 'arc' && segment.via));
});

test('crossing and touching geometry forms regions; only shared stretches of boundary are refused', () => {
  const crossing = multi([{ rect: [20, 20, 0, 0] }, { rect: [20, 20, 10, 10] }]);
  assert.equal(analyzeSketch(crossing).profiles.length, 3);
  assert.equal(profilesOf(crossing).length, 3);
  // Two squares that only share a corner position (distinct points) are two regions.
  assert.equal(analyzeSketch(multi([{ rect: [10, 10, 0, 0] }, { rect: [10, 10, 10, 10] }])).profiles.length, 2);
  // Squares sharing part of an edge overlap: ambiguous, refused.
  const edge = multi([{ rect: [10, 10, 0, 0] }, { rect: [10, 10, 10, 5] }]);
  assert.match(analyzeSketch(edge).error, /overlap/i);
  assert.throws(() => profilesOf(edge), /overlap/i);
  // Tangent circles are two discs.
  assert.equal(analyzeSketch(multi([{ circle: [5, 0, 0] }, { circle: [5, 10, 0] }])).profiles.length, 2);
  // A circle crossing a rectangle edge.
  assert.equal(analyzeSketch(multi([{ rect: [20, 20, 0, 0] }, { circle: [5, 20, 10] }])).profiles.length, 3);
  // A bow-tie is two triangles.
  const bow = sketchOf({
    points: { a: [0, 0], b: [10, 10], c: [10, 0], d: [0, 10] },
    lines: { e1: ['a', 'b'], e2: ['b', 'c'], e3: ['c', 'd'], e4: ['d', 'a'] },
  });
  assert.equal(analyzeSketch(bow).profiles.length, 2);
  // An open line ending on the middle of a rectangle edge (a T) is ignored.
  const tee = multi([{ rect: [20, 20, 0, 0] }]);
  tee.points.push({ id: 'x', u: 10, v: 0 }, { id: 'y', u: 10, v: -10 });
  tee.entities.push({ id: 'eo', kind: 'line', a: 'x', b: 'y', construction: false });
  assert.deepEqual(analyzeSketch(tee).profiles.map((p) => p.key), ['s0e1+s0e2+s0e3+s0e4']);
  // The same crossing made of construction lines is harmless.
  const harmless = multi([{ rect: [20, 20, 0, 0] }, { rect: [20, 20, 10, 10] }]);
  harmless.entities.filter((e) => e.id.startsWith('s1')).forEach((e) => { e.construction = true; });
  assert.equal(analyzeSketch(harmless).error, null);
  assert.equal(analyzeSketch(harmless).profiles.length, 1);
});

test('a branch off a closed loop is dangling geometry, not a refusal', () => {
  const sketch = multi([{ rect: [20, 20, 0, 0] }]);
  sketch.points.push({ id: 'x', u: 40, v: 40 });
  sketch.entities.push({ id: 'eo', kind: 'line', a: 's0p3', b: 'x', construction: false });
  const analysis = analyzeSketch(sketch);
  assert.equal(analysis.error, null);
  assert.equal(analysis.profiles.length, 1);
  assert.equal(analysis.openCount, 1);
});

test('profile outlines expose hit-test polygons with holes', () => {
  const sketch = multi([{ rect: [100, 100, 0, 0] }, { circle: [30, 50, 50] }]);
  const [profile] = analyzeSketch(sketch).profiles;
  assert.equal(profile.contains([5, 5]), true);
  assert.equal(profile.contains([50, 50]), false, 'inside the hole');
  assert.equal(profile.contains([150, 50]), false);
  assert.ok(profile.centroid.every(Number.isFinite));
});

test('the cached analysis is computed once per sketch content and equals a fresh analysis', () => {
  const sketch = multi([{ rect: [100, 100, 0, 0] }, { circle: [30, 50, 50] }]);
  const first = analyzeSketchCached(sketch);
  assert.equal(analyzeSketchCached(sketch), first, 'the same object is answered from the cache');
  // An equal sketch in another object (a new model state) is not analysed again.
  assert.equal(analyzeSketchCached(structuredClone(sketch)), first);
  const fresh = analyzeSketch(sketch);
  assert.deepEqual(first.profiles.map((p) => [p.key, p.area, p.centroid, p.entityIds]), fresh.profiles.map((p) => [p.key, p.area, p.centroid, p.entityIds]));
  assert.equal(first.openCount, fresh.openCount);
  assert.ok(Object.isFrozen(first) && Object.isFrozen(first.profiles) && Object.isFrozen(first.profiles[0]), 'the shared result cannot be changed by a caller');
});

test('a change of the sketch content gives its own analysis; the plane alone does not change the key', () => {
  const sketch = rectangle(20, 10);
  const moved = structuredClone(sketch);
  moved.points[1].u += 5;
  assert.notEqual(sketchAnalysisKey(moved), sketchAnalysisKey(sketch));
  const before = analyzeSketchCached(sketch), after = analyzeSketchCached(moved);
  assert.notEqual(after, before);
  assert.notEqual(after.profiles[0].area, before.profiles[0].area);
  assert.equal(sketchAnalysisKey({ ...sketch, plane: 'XY' }), sketchAnalysisKey({ ...sketch, plane: 'XZ' }));
  // Errors are cached too, and a broken sketch reports the same error as the fresh analysis.
  const broken = structuredClone(sketch);
  broken.entities[0].b = broken.entities[0].a;
  assert.equal(analyzeSketchCached(broken).error, analyzeSketch(broken).error);
  assert.ok(analyzeSketchCached(broken).error);
});
