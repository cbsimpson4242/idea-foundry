import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  DEFAULT_PREFS, PREFS_KEY, SECONDARY_UNITS, anglePoints, angleBetween, axisSegments, bodyEntity, choosePick, convertValue, createGate, createLatestRunner, edgeEntity, emphasize,
  componentEntity, entityKey, entityLabel, faceEntity, formatNumber, formatValue, fullPrecision, hasMeasurable, loadPrefs, mapPreselection, measurementModel, measurementOverlay, modelRows,
  needsKernel, normalizePrefs, ownerKey, pickProfile, polygonFrame, preselectionNotice, requestEntity, rowTexts, savePrefs, selectEntity, snapPoints, vertexAngle, vertexCandidates,
  vertexEntity, visibleTopology, withOwner,
} from '../src/inspect.js';

const near = (actual, expected, tolerance = 1e-9) => assert.ok(Math.abs(actual - expected) <= tolerance * Math.max(1, Math.abs(expected)), `${actual} vs ${expected}`);
const v = (x, y, z, rest) => vertexEntity([x, y, z], rest);
const edge = (index, body = 'a') => edgeEntity({ body, index, a: [0, 0, 0], m: [5, 0, 0], b: [10, 0, 0], type: 'LINE' });
const face = (index, body = 'a') => faceEntity({ body, index, center: [1, 2, 3] });
const prefs = (precision = 3, rest = {}) => ({ ...DEFAULT_PREFS, precision, ...rest });
const model = (selection, result, p = prefs()) => measurementModel(selection, result, p);
const rows = (selection, result, p) => Object.fromEntries(modelRows(model(selection, result, p)).map((row) => [row.id, row]));

// ---- Selection ---------------------------------------------------------------------------------------
test('selection: one item, then a second; a third non-vertex restarts with that item', () => {
  let selection = selectEntity([], face(0));
  assert.deepEqual(selection.map(entityKey), ['face|a|0']);
  selection = selectEntity(selection, edge(3));
  assert.deepEqual(selection.map(entityKey), ['face|a|0', 'edge|a|3']);
  selection = selectEntity(selection, face(1));
  assert.deepEqual(selection.map(entityKey), ['face|a|1'], 'a third pick starts a new measurement');
  assert.deepEqual(selectEntity(selection, bodyEntity('b')).map(entityKey), ['face|a|1', 'body|b']);
});

test('selection: vertices accumulate to three for an angle and a fourth restarts', () => {
  let selection = [];
  for (const point of [[0, 0, 0], [1, 0, 0], [1, 1, 0]]) selection = selectEntity(selection, v(...point));
  assert.equal(selection.length, 3);
  selection = selectEntity(selection, v(5, 5, 5));
  assert.deepEqual(selection.map((entity) => entity.point), [[5, 5, 5]]);
});

test('selection: a vertex after a non-vertex counts toward two, not three; clicking a chosen item removes it', () => {
  const selection = selectEntity(selectEntity([], face(0)), v(1, 1, 1));
  assert.equal(selection.length, 2);
  assert.deepEqual(selectEntity(selection, v(2, 2, 2)).map((entity) => entity.type), ['vertex'], 'face + vertex is full at two');
  assert.deepEqual(selectEntity(selection, face(0)).map((entity) => entity.type), ['vertex'], 'picking a chosen face again removes it');
  const points = selectEntity(selectEntity([], v(1, 1, 1)), v(2, 2, 2));
  assert.deepEqual(selectEntity(points, v(1, 1, 1)).map((entity) => entity.point), [[2, 2, 2]]);
});

test('entity keys are stable for the same geometry; labels name solids, snap points, origin and sketch geometry', () => {
  assert.equal(entityKey(v(1, 2, 3, { body: 'a' })), entityKey(v(1, 2, 3.0000000001, { body: 'a' })));
  assert.notEqual(entityKey(v(1, 2, 3, { body: 'a' })), entityKey(v(1, 2, 3, { body: 'a', snap: 'mid' })));
  assert.notEqual(entityKey(face(1)), entityKey(face(2)));
  assert.notEqual(entityKey(face(1, 'a')), entityKey(face(1, 'b')));
  assert.equal(entityLabel(v(0, 0, 0, { origin: true })), 'Origin');
  assert.equal(entityLabel(v(0, 0, 0, { body: 'a', snap: 'center' }), () => 'Body1'), 'Arc centre · Body1');
  assert.equal(entityLabel(bodyEntity('a'), () => 'Body1'), 'Body1');
  const owners = new Map([
    ['inspect:s1:point:p1', { body: 'inspect:s1:point:p1', kind: 'point', sketch: 's1', key: 'p1' }],
    ['inspect:s1:curve:e1', { body: 'inspect:s1:curve:e1', kind: 'curve', sketch: 's1', key: 'e1' }],
    ['inspect:s1:profile:q', { body: 'inspect:s1:profile:q', kind: 'profile', sketch: 's1', key: 'q' }],
  ]);
  const names = { body: () => 'Body1', sketch: () => 'Sketch 1' };
  assert.equal(entityLabel(withOwner(v(1, 1, 0, { body: 'inspect:s1:point:p1' }), owners), names), 'Point · Sketch 1');
  assert.equal(entityLabel(withOwner(v(1, 1, 0, { body: 'inspect:s1:curve:e1' }), owners), names), 'End point · Sketch 1');
  assert.equal(entityLabel(withOwner(edgeEntity({ body: 'inspect:s1:curve:e1', index: 0, a: [0, 0, 0], m: [1, 0, 0], b: [2, 0, 0], type: 'LINE' }), owners), names), 'Line · Sketch 1');
  assert.equal(entityLabel(withOwner(edgeEntity({ body: 'inspect:s1:curve:e1', index: 0, a: [5, 0, 0], m: [0, 5, 0], b: [5, 0, 0], type: 'CIRCLE' }), owners), names), 'Circle · Sketch 1');
  assert.equal(entityLabel(withOwner(edgeEntity({ body: 'inspect:s1:curve:e1', index: 0, a: [5, 0, 0], m: [0, 5, 0], b: [-5, 0, 0], type: 'CIRCLE' }), owners), names), 'Arc · Sketch 1');
  assert.equal(entityLabel(withOwner(faceEntity({ body: 'inspect:s1:profile:q', index: 0, center: [0, 0, 0] }), owners), names), 'Profile · Sketch 1');
  assert.equal(ownerKey(withOwner(face(0, 'inspect:s1:profile:q'), owners)), 'sketch:s1');
  assert.equal(ownerKey(face(0, 'a')), 'body:a');
  assert.equal(ownerKey(v(0, 0, 0, { origin: true })), 'origin');
});

test('selection modes: geometry picks the most specific thing and never falls back to the body; Bodies picks bodies only', () => {
  const all = { vertex: 'V', edge: 'E', face: 'F', body: 'B' };
  assert.equal(choosePick(all, 'geometry'), 'V');
  assert.equal(choosePick({ edge: 'E', face: 'F', body: 'B' }, 'geometry'), 'E');
  assert.equal(choosePick({ face: 'F', body: 'B' }), 'F', 'geometry is the default');
  assert.equal(choosePick({ body: 'B' }, 'geometry'), null, 'no automatic body fallback in geometry mode');
  assert.equal(choosePick(all, 'body'), 'B');
  assert.equal(choosePick({ vertex: 'V', edge: 'E', face: 'F' }, 'body'), null, 'Bodies mode ignores geometry under the pointer');
});

test('only vertex selections are measured without the kernel; the request carries references only, never the sketch owner', () => {
  assert.equal(needsKernel([]), false);
  assert.equal(needsKernel([v(0, 0, 0), v(1, 1, 1)]), false);
  assert.equal(needsKernel([v(0, 0, 0), face(1)]), true);
  assert.deepEqual(requestEntity(face(4)), { type: 'face', body: 'a', index: 4, center: [1, 2, 3] });
  assert.deepEqual(requestEntity(bodyEntity('z')), { type: 'body', body: 'z' });
  assert.deepEqual(Object.keys(requestEntity(edge(2))).sort(), ['a', 'b', 'body', 'index', 'm', 'type']);
  const owned = { ...face(0, 'inspect:s1:profile:q'), owner: { sketch: 's1', kind: 'profile', key: 'q' } };
  assert.equal('owner' in requestEntity(owned), false);
});

// ---- Existing editor selection -------------------------------------------------------------------------
test('existing selection maps to exact references only when unambiguous; the rest is counted, not guessed', () => {
  const topology = {
    edges: [
      { body: 'a', index: 3, a: [0, 0, 0], m: [5, 0, 0], b: [10, 0, 0], type: 'LINE' },
      { body: 'a', index: 4, a: [0, 0, 0], m: [0, 5, 0], b: [0, 10, 0], type: 'LINE' },
      { body: 'a', index: 8, a: [0, 0, 0], m: [0, 0, 5], b: [0, 0, 10], type: 'LINE' },
      { body: 'a', index: 9, a: [0, 0, 0], m: [0, 0, 5], b: [0, 0, 10], type: 'LINE' }, // a duplicate: ambiguous
    ],
  };
  const faceRecord = { body: 'a', index: 2, center: [1, 1, 1] };
  const mapped = mapPreselection({ faces: [faceRecord], edges: [{ body: 'a', a: [10, 0, 0], m: [5, 0, 0], b: [0, 0, 0] }], bodies: ['a'] }, topology);
  assert.deepEqual(mapped.entities.map(entityKey), ['face|a|2', 'edge|a|3'], 'an edge matches in either direction; bodies are ignored once geometry is selected');
  assert.equal(mapped.skipped, 0);
  assert.equal(mapped.overflow, 0);
  const ambiguous = mapPreselection({ edges: [{ body: 'a', a: [0, 0, 0], m: [0, 0, 5], b: [0, 0, 10] }], skipped: 1 }, topology);
  assert.deepEqual(ambiguous.entities, []);
  assert.equal(ambiguous.skipped, 2, 'two edges match, so none is chosen; the caller\'s own skip count is kept');
  const bodies = mapPreselection({ bodies: ['a', 'b', 'c'] }, topology);
  assert.deepEqual(bodies.entities.map(entityKey), ['body|a', 'body|b']);
  assert.equal(bodies.skipped, 0, 'bodies beyond the two a measurement holds are not "unmappable"');
  assert.equal(bodies.overflow, 1, 'a measurement holds two');
  assert.deepEqual(mapPreselection({}, null), { entities: [], skipped: 0, overflow: 0 });
  assert.equal(mapPreselection({ faces: [{ body: 'a', index: null, center: [0, 0, 0] }] }, topology).skipped, 1, 'a face without an exact index is not guessed');
});

test('preselection never chooses the selection filter: bodies and components are only the first selection', () => {
  const topology = { bodies: ['a', 'b', 'p1', 'p2', 'p3'], edges: [] };
  for (const request of [{ bodies: ['a'] }, { bodies: ['a', 'b'] }, { components: [{ id: 'c1', name: 'Part', bodies: ['p1', 'p2'] }], bodies: ['p1', 'p2'] }, { faces: [{ body: 'a', index: 0, center: [0, 0, 0] }] }, {}]) {
    const mapped = mapPreselection(request, topology);
    assert.equal('mode' in mapped, false, `no filter comes back for ${JSON.stringify(request)}`);
  }
  // A linked part's Browser row selects all of its bodies: it is measured as that one component, not as its first two bodies with
  // the rest reported as "could not be mapped".
  const part = mapPreselection({ components: [{ id: 'c1', name: 'Dayton RS100-4', bodies: ['p1', 'p2', 'p3'] }], bodies: ['p1', 'p2', 'p3'] }, topology);
  assert.deepEqual(part.entities, [componentEntity('c1', ['p1', 'p2', 'p3'], 'Dayton RS100-4')]);
  assert.equal(part.skipped + part.overflow, 0);
  const mixed = mapPreselection({ components: [{ id: 'c1', name: 'Part', bodies: ['p1', 'p2'] }], bodies: ['p1', 'p2', 'a'] }, topology);
  assert.deepEqual(mixed.entities.map(entityKey), ['component|c1', 'body|a'], 'a component stands for its own bodies; other bodies follow');
  const unknown = mapPreselection({ bodies: ['a', 'mesh1'] }, topology);
  assert.deepEqual(unknown.entities.map(entityKey), ['body|a']);
  assert.equal(unknown.skipped, 1, 'a body the worker has no exact solid for is counted, not sent');
});

test('the preselection notice says why items were left out', () => {
  assert.equal(preselectionNotice({ skipped: 0, overflow: 0 }), '');
  assert.equal(preselectionNotice({ overflow: 9 }), 'A measurement holds two selections, so 9 selected items were left out.');
  assert.equal(preselectionNotice({ skipped: 1 }), '1 selected item could not be mapped to one exact reference and was left out.');
  assert.match(preselectionNotice({ skipped: 2, overflow: 1 }), /1 selected item was left out\. 2 selected items could not be mapped/);
});

// ---- Sketch visibility and profile picking --------------------------------------------------------------
const topologyWithSketches = () => ({
  bodies: ['solid'],
  edges: [
    { body: 'solid', index: 0, a: [0, 0, 0], m: [1, 0, 0], b: [2, 0, 0], points: [0, 0, 0, 2, 0, 0], type: 'LINE' },
    { body: 'inspect:s1:curve:e1', index: 0, a: [0, 0, 5], m: [1, 0, 5], b: [2, 0, 5], points: [0, 0, 5, 2, 0, 5], type: 'LINE' },
    { body: 'inspect:s2:curve:e2', index: 0, a: [0, 0, 9], m: [1, 0, 9], b: [2, 0, 9], points: [0, 0, 9, 2, 0, 9], type: 'LINE' },
  ],
  vertices: [
    { body: 'solid', index: 0, point: [0, 0, 0] }, { body: 'inspect:s1:point:p1', index: 0, point: [1, 1, 5] }, { body: 'inspect:s2:point:p2', index: 0, point: [1, 1, 9] },
  ],
  profiles: [
    { body: 'inspect:s1:profile:q1', index: 0, center: [1, 1, 5], kind: 'profile', sketch: 's1', key: 'q1', polygon: [[0, 0, 5], [2, 0, 5], [2, 2, 5], [0, 2, 5]], holes: [] },
    { body: 'inspect:s2:profile:q2', index: 0, center: [1, 1, 9], kind: 'profile', sketch: 's2', key: 'q2', polygon: [[0, 0, 9], [2, 0, 9], [2, 2, 9], [0, 2, 9]], holes: [] },
  ],
  owners: [
    { body: 'inspect:s1:point:p1', kind: 'point', sketch: 's1', key: 'p1' }, { body: 'inspect:s1:curve:e1', kind: 'curve', sketch: 's1', key: 'e1' }, { body: 'inspect:s1:profile:q1', kind: 'profile', sketch: 's1', key: 'q1' },
    { body: 'inspect:s2:point:p2', kind: 'point', sketch: 's2', key: 'p2' }, { body: 'inspect:s2:curve:e2', kind: 'curve', sketch: 's2', key: 'e2' }, { body: 'inspect:s2:profile:q2', kind: 'profile', sketch: 's2', key: 'q2' },
  ],
  diagnostics: [{ sketch: 's1', message: 'Open profile' }, { sketch: 's2', message: 'Overlapping geometry' }],
});

test('hidden sketches are filtered out of everything pickable, snappable and reported; solids are untouched', () => {
  const all = visibleTopology(topologyWithSketches());
  assert.equal(all.edges.length, 3);
  assert.equal(all.profiles.length, 2);
  const hidden = visibleTopology(topologyWithSketches(), (id) => id === 's2');
  assert.deepEqual(hidden.edges.map((item) => item.body), ['solid', 'inspect:s1:curve:e1']);
  assert.deepEqual(hidden.vertices.map((item) => item.body), ['solid', 'inspect:s1:point:p1']);
  assert.deepEqual(hidden.profiles.map((item) => item.sketch), ['s1']);
  assert.deepEqual(hidden.diagnostics, [{ sketch: 's1', message: 'Open profile' }], 'a hidden sketch\'s notices are not shown');
  assert.deepEqual(hidden.bodies, ['solid']);
  const none = visibleTopology(topologyWithSketches(), (id) => id === 's1' || id === 's2');
  assert.deepEqual(none.edges.map((item) => item.body), ['solid']);
  assert.equal(hasMeasurable(none), true, 'the solid remains');
  const sketchOnly = { ...topologyWithSketches(), bodies: [], edges: topologyWithSketches().edges.slice(1), vertices: topologyWithSketches().vertices.slice(1) };
  assert.equal(hasMeasurable(visibleTopology(sketchOnly)), true, 'a sketch-only document is measurable');
  assert.equal(hasMeasurable(visibleTopology(sketchOnly, () => true)), false, 'with every sketch hidden there is nothing to measure');
  assert.equal(hasMeasurable(null), false);
});

test('profile picking intersects the ray with the profile\'s own plane and its real region, holes included', () => {
  const profile = {
    body: 'p', polygon: [[0, 0, 5], [10, 0, 5], [10, 10, 5], [0, 10, 5]], holes: [[[4, 4, 5], [6, 4, 5], [6, 6, 5], [4, 6, 5]]],
  };
  const down = (x, y, z = 20) => ({ origin: [x, y, z], direction: [0, 0, -1] });
  const hit = pickProfile([profile], down(2, 2));
  assert.equal(hit.profile, profile);
  near(hit.distance, 15);
  assert.deepEqual(hit.point.map((value) => Math.round(value * 1e9) / 1e9 + 0), [2, 2, 5]);
  assert.equal(pickProfile([profile], down(5, 5)), null, 'a click in the hole misses');
  assert.equal(pickProfile([profile], down(12, 2)), null, 'outside the region, though inside its bounding box if it had one');
  assert.equal(pickProfile([profile], { origin: [2, 2, 0], direction: [0, 0, -1] }), null, 'a plane behind the ray is not hit');
  assert.equal(pickProfile([profile], { origin: [2, 2, 20], direction: [1, 0, 0] }), null, 'a ray parallel to the plane misses');

  // An L shape: its bounding box covers the notch, the region does not.
  const lShape = { body: 'l', polygon: [[0, 0, 0], [10, 0, 0], [10, 4, 0], [4, 4, 0], [4, 10, 0], [0, 10, 0]], holes: [] };
  assert.equal(pickProfile([lShape], down(8, 8, 3)), null, 'the notch is inside the bounding box but not the profile');
  assert.ok(pickProfile([lShape], down(2, 8, 3)));

  // Any orientation: a profile standing in the XZ plane, seen from -Y, and a tilted one.
  const wall = { body: 'w', polygon: [[0, 0, 0], [10, 0, 0], [10, 0, 10], [0, 0, 10]], holes: [] };
  near(pickProfile([wall], { origin: [3, -20, 4], direction: [0, 1, 0] }).distance, 20);
  assert.equal(pickProfile([wall], { origin: [30, -20, 4], direction: [0, 1, 0] }), null);
  const s = Math.SQRT1_2;
  const tilted = { body: 't', polygon: [[0, 0, 0], [10, 0, 0], [10, 10 * s, 10 * s], [0, 10 * s, 10 * s]], holes: [] };
  const tiltedHit = pickProfile([tilted], { origin: [5, 2 * s, 30], direction: [0, 0, -1] });
  assert.ok(tiltedHit, 'a plane tilted 45 degrees is intersected as a plane');
  near(tiltedHit.point[2], 2 * s);
  // The nearest of several wins.
  const near1 = pickProfile([{ ...profile, body: 'far', polygon: profile.polygon.map(([x, y]) => [x, y, 1]), holes: [] }, profile], down(2, 2));
  assert.equal(near1.profile.body, 'p');
  assert.equal(polygonFrame([[0, 0, 0], [1, 0, 0]]), null);
  assert.equal(polygonFrame([[0, 0, 0], [1, 0, 0], [2, 0, 0]]), null, 'collinear points have no plane');
});

// ---- Snap points -----------------------------------------------------------------------------------------
test('snap points: edge midpoints, arc centres and flat-face centres only', () => {
  const topology = { edges: [{ body: 'a', m: [1, 0, 0] }, { body: 'a', m: [0, 5, 0], center: [0, 0, 0] }] };
  const faces = [{ body: 'a', plane: { axis: 'z' }, center: [2, 2, 0] }, { body: 'a', plane: null, center: [9, 9, 9] }];
  assert.deepEqual(snapPoints(topology, faces).map(({ snap, point }) => [snap, point]), [['mid', [1, 0, 0]], ['mid', [0, 5, 0]], ['center', [0, 0, 0]], ['face', [2, 2, 0]]]);
});

test('hover candidates: snap points only when shown, Shift hides them, Ctrl/Cmd locks the set to one solid or sketch', () => {
  const view = visibleTopology(topologyWithSketches());
  const faces = [{ body: 'solid', plane: { axis: 'z' }, center: [1, 1, 0] }];
  const kinds = (list) => list.map((candidate) => candidate.snap ?? 'vertex');
  assert.deepEqual(kinds(vertexCandidates(view, faces)), ['vertex', 'vertex', 'vertex'], 'snap points are off until asked for');
  const shown = vertexCandidates(view, faces, { showSnaps: true });
  assert.equal(shown.filter((candidate) => candidate.snap === 'mid').length, 3);
  assert.ok(shown.some((candidate) => candidate.snap === 'face'));
  assert.deepEqual(kinds(vertexCandidates(view, faces, { showSnaps: true, shift: true })), ['vertex', 'vertex', 'vertex'], 'Shift hides the extra snap points');
  const locked = vertexCandidates(view, faces, { showSnaps: true, lock: 'sketch:s1' });
  assert.deepEqual(locked.map((candidate) => [candidate.body, candidate.snap ?? 'vertex']), [['inspect:s1:point:p1', 'vertex'], ['inspect:s1:curve:e1', 'mid']], 'only sketch s1\'s points remain');
  const lockedSolid = vertexCandidates(view, faces, { showSnaps: true, lock: 'body:solid' });
  assert.ok(lockedSolid.length > 0 && lockedSolid.every((candidate) => candidate.body === 'solid'));
  assert.deepEqual(vertexCandidates(view, faces, { lock: 'body:nothing' }), []);
});

// ---- Angles ----------------------------------------------------------------------------------------------
test('angle at the second of three vertices, in degrees from 0 to 180', () => {
  near(vertexAngle([1, 0, 0], [0, 0, 0], [0, 1, 0]), 90);
  near(vertexAngle([1, 0, 0], [0, 0, 0], [-1, 0, 0]), 180);
  near(vertexAngle([1, 0, 0], [0, 0, 0], [1, 1, 0]), 45);
  near(vertexAngle([2, 0, 0], [0, 0, 0], [0, 0, 5]), 90);
  assert.equal(vertexAngle([0, 0, 0], [0, 0, 0], [1, 0, 0]), null, 'a coincident point has no angle');
});

test('the three-point angle arc starts on one ray, ends on the other and stays at a fixed radius around the apex', () => {
  const arc = anglePoints([10, 0, 0], [0, 0, 0], [0, 4, 0], 12);
  assert.equal(arc.length, 13);
  near(Math.hypot(...arc[0]), 1.2);
  const clean = (point) => point.map((value) => Math.round(value * 1e9) / 1e9 + 0);
  assert.deepEqual(clean(arc[0]), [1.2, 0, 0], '30% of the shorter ray, along the first');
  assert.deepEqual(clean(arc.at(-1)), [0, 1.2, 0]);
  for (const point of arc) { near(Math.hypot(...point), 1.2); near(point[2], 0); }
  const straight = anglePoints([1, 0, 0], [0, 0, 0], [-1, 0, 0], 8);
  assert.equal(straight.length, 9, 'a straight angle still gets a half circle');
  for (const point of straight) near(Math.hypot(...point), 0.3);
  assert.deepEqual(anglePoints([1, 0, 0], [0, 0, 0], [2, 0, 0]), [], 'parallel rays have no arc');
  assert.deepEqual(anglePoints([0, 0, 0], [0, 0, 0], [1, 0, 0]), []);
});

test('angles between straight edges, flat faces and an edge with a face', () => {
  const line = (direction) => ({ kind: 'edge', curve: 'LINE', direction });
  const plane = (normal) => ({ kind: 'face', surface: 'PLANE', normal });
  near(angleBetween(line([1, 0, 0]), line([0, 1, 0])), 90);
  near(angleBetween(line([1, 0, 0]), line([-1, 0, 0])), 0, 1e-6);
  near(angleBetween(line([1, 0, 0]), line([1, 1, 0])), 45);
  near(angleBetween(plane([0, 0, 1]), plane([0, 1, 1])), 45);
  near(angleBetween(plane([0, 0, 1]), plane([0, 0, -1])), 0, 1e-6);
  near(angleBetween(line([1, 0, 0]), plane([0, 0, 1])), 0, 1e-6, 'a line lying parallel to a plane');
  near(angleBetween(line([0, 0, 1]), plane([0, 0, 1])), 90);
  near(angleBetween(line([1, 0, 1]), plane([0, 0, 1])), 45);
  assert.equal(angleBetween(line([1, 0, 0]), { kind: 'face', surface: 'CYLINDRE' }), null, 'a curved face has no single angle');
  assert.equal(angleBetween(line([1, 0, 0]), { kind: 'edge', curve: 'CIRCLE' }), null);
  assert.equal(angleBetween(null, plane([0, 0, 1])), null);
});

// ---- Numbers, precision and units ------------------------------------------------------------------------
test('fixed precision never prints negative zero; All Decimals shows every digit JavaScript holds, without an exponent', () => {
  assert.equal(formatNumber(1.23456789, 3), '1.235');
  assert.equal(formatNumber(-0.0001, 2), '0.00');
  assert.equal(formatNumber(2, 0), '2');
  assert.equal(fullPrecision(0.1 + 0.2), '0.30000000000000004', 'not rounded, not claimed to be exact');
  assert.equal(fullPrecision(5), '5');
  assert.equal(fullPrecision(25.4), '25.4');
  assert.equal(fullPrecision(1e-7), '0.0000001');
  assert.equal(fullPrecision(-1.5e-7), '-0.00000015');
  assert.equal(fullPrecision(1.5e21), '1500000000000000000000');
  assert.equal(fullPrecision(-0), '0');
  assert.equal(fullPrecision(Math.PI), '3.141592653589793');
  assert.equal(formatNumber(Math.PI, 'all'), '3.141592653589793');
  assert.equal(fullPrecision(Number.NaN), 'NaN');
  assert.equal(formatValue(Math.PI, 'length', prefs('all')).text, '3.141592653589793 mm');
});

test('secondary units convert length, area and volume for display only; angles never convert', () => {
  assert.deepEqual(formatValue(25.4, 'length', prefs(3)), { text: '25.400 mm', secondary: null });
  assert.deepEqual(formatValue(25.4, 'length', prefs(2, { secondary: 'in' })), { text: '25.40 mm', secondary: '1.00 in' });
  assert.deepEqual(formatValue(645.16, 'area', prefs(1, { secondary: 'in' })), { text: '645.2 mm²', secondary: '1.0 in²' });
  assert.deepEqual(formatValue(16387.064, 'volume', prefs(3, { secondary: 'in' })), { text: '16387.064 mm³', secondary: '1.000 in³' });
  assert.deepEqual(formatValue(304.8, 'length', prefs(3, { secondary: 'ft' })), { text: '304.800 mm', secondary: '1.000 ft' });
  assert.deepEqual(formatValue(25.4, 'length', prefs(2, { secondary: 'cm' })), { text: '25.40 mm', secondary: '2.54 cm' });
  assert.deepEqual(formatValue(1000, 'length', prefs(3, { secondary: 'm' })), { text: '1000.000 mm', secondary: '1.000 m' });
  assert.deepEqual(formatValue(1e6, 'area', prefs(3, { secondary: 'm' })), { text: '1000000.000 mm²', secondary: '1.000 m²' });
  assert.deepEqual(formatValue(1e9, 'volume', prefs(3, { secondary: 'm' })), { text: '1000000000.000 mm³', secondary: '1.000 m³' });
  assert.deepEqual(formatValue(90, 'angle', prefs(1, { secondary: 'in' })), { text: '90.0°', secondary: null });
  near(convertValue(10, 'length', 'mm'), 10);
  near(convertValue(10, 'area', 'cm'), 0.1);
  assert.equal(formatValue(0.5, 'length', prefs('all', { secondary: 'm' })).secondary, '0.0005 m');
  assert.deepEqual(SECONDARY_UNITS, ['none', 'in', 'ft', 'cm', 'm']);
});

test('preferences are validated and remembered; old { precision, inches } preferences migrate; bad storage falls back to defaults', () => {
  const store = new Map();
  const storage = { getItem: (key) => store.get(key) ?? null, setItem: (key, value) => store.set(key, value) };
  assert.deepEqual(loadPrefs(storage), DEFAULT_PREFS);
  assert.equal(savePrefs(storage, { precision: 5, secondary: 'ft', delta: 'global' }), true);
  assert.deepEqual(loadPrefs(storage), { precision: 5, secondary: 'ft', delta: 'global' });
  assert.equal(savePrefs(storage, { precision: 'all', secondary: 'cm' }), true);
  assert.deepEqual(loadPrefs(storage), { precision: 'all', secondary: 'cm', delta: 'none' });
  store.set(PREFS_KEY, '{"precision":2,"inches":true}');
  assert.deepEqual(loadPrefs(storage), { precision: 2, secondary: 'in', delta: 'none' }, 'the old inches switch becomes the inch secondary unit');
  store.set(PREFS_KEY, '{"precision":2,"inches":false}');
  assert.deepEqual(loadPrefs(storage), { precision: 2, secondary: 'none', delta: 'none' });
  store.set(PREFS_KEY, '{"precision":99,"inches":"yes","secondary":"furlong","delta":"local"}');
  assert.deepEqual(loadPrefs(storage), DEFAULT_PREFS);
  store.set(PREFS_KEY, '{"precision":3,"inches":true,"secondary":"cm"}');
  assert.equal(loadPrefs(storage).secondary, 'cm', 'an explicit secondary unit wins over the legacy flag');
  store.set(PREFS_KEY, 'not json');
  assert.deepEqual(loadPrefs(storage), DEFAULT_PREFS);
  assert.deepEqual(normalizePrefs({ precision: 2.5 }), DEFAULT_PREFS);
  assert.equal(savePrefs({ setItem() { throw new Error('quota'); } }, DEFAULT_PREFS), false);
  assert.deepEqual(loadPrefs(undefined), DEFAULT_PREFS);
  assert.deepEqual(loadPrefs({ getItem() { throw new Error('blocked'); } }), DEFAULT_PREFS);
});

// ---- Result model ----------------------------------------------------------------------------------------
test('a single point shows per-axis Position rows in its own Selection section and no Results section', () => {
  const single = model([v(1, 2, 3)], null);
  assert.deepEqual(single.sections.map((section) => section.id), ['s1']);
  assert.deepEqual(single.sections[0].rows.map((row) => [row.id, row.label, row.text]), [
    ['s1.px', 'Position X', '1.000 mm'], ['s1.py', 'Position Y', '2.000 mm'], ['s1.pz', 'Position Z', '3.000 mm'],
  ]);
  assert.equal(single.sections[0].subtitle, 'Vertex');
  assert.equal(single.summary, 'Position X 1.000 mm; Position Y 2.000 mm; Position Z 3.000 mm');
  assert.deepEqual(model([], null), { sections: [], summary: '' });
});

test('two points: Minimum Distance in Results, each point keeps its own position, XYZ Delta only when Global is chosen', () => {
  const none = model([v(1, 2, 3), v(4, 6, 3)], null, prefs(3));
  assert.deepEqual(none.sections.map((section) => section.id), ['results', 's1', 's2']);
  assert.deepEqual(none.sections[0].rows.map((row) => row.id), ['results.distance'], 'no deltas unless asked for');
  assert.equal(rowTexts(none)['results.distance'], '5.000 mm');
  assert.deepEqual([rowTexts(none)['s1.px'], rowTexts(none)['s2.px'], rowTexts(none)['s2.py']], ['1.000 mm', '4.000 mm', '6.000 mm']);
  const global = model([v(1, 2, 3), v(4, 6, 3)], null, prefs(3, { delta: 'global' }));
  assert.deepEqual(global.sections[0].rows.map((row) => row.id), ['results.distance', 'results.dx', 'results.dy', 'results.dz']);
  const texts = rowTexts(global);
  assert.deepEqual([texts['results.dx'], texts['results.dy'], texts['results.dz']], ['3.000 mm', '4.000 mm', '0.000 mm']);
  const rowsById = Object.fromEntries(modelRows(global).map((row) => [row.id, row]));
  assert.deepEqual(rowsById['results.dx'].show.lines.map((line) => line.role), ['x'], 'hovering Delta X shows the X leg');
  assert.equal(rowsById['results.dz'].show.lines.length, 0, 'a zero delta has no leg to draw');
  // Delta is for point pairs only: two faces never get one.
  const details = [{ kind: 'face', surface: 'PLANE', area: 1, perimeter: 4 }, { kind: 'face', surface: 'PLANE', area: 2, perimeter: 6 }];
  const faces = model([face(0), face(1)], { details, distance: { value: 2, points: [[0, 0, 0], [2, 0, 0]], solutions: 1, inside: false } }, prefs(3, { delta: 'global' }));
  assert.equal(modelRows(faces).some((row) => /Delta/.test(row.label)), false);
});

test('three points: Angle with its arc, the two leg distances, and each point\'s position', () => {
  const three = model([v(1, 0, 0), v(0, 0, 0), v(0, 1, 0)], null, prefs(1));
  assert.deepEqual(three.sections.map((section) => section.id), ['results', 's1', 's2', 's3']);
  const texts = rowTexts(three);
  assert.equal(texts['results.angle'], '90.0°');
  assert.equal(texts['results.leg1'], '1.0 mm');
  assert.equal(texts['results.leg2'], '1.0 mm');
  const angle = modelRows(three).find((row) => row.id === 'results.angle');
  assert.equal(angle.show.arcs.length, 1);
  assert.equal(angle.show.lines.length, 2);
  const flat = rowTexts(model([v(0, 0, 0), v(0, 0, 0), v(0, 1, 0)], null));
  assert.match(flat['results.angle'], /Not defined/);
});

test('single-item sections report exact properties and only what the geometry has; Loop Length replaces boundary length', () => {
  const circle = { kind: 'edge', curve: 'CIRCLE', length: 31.4159265, radius: 5, center: [1, 2, 3], closed: true, m: [6, 2, 3] };
  const rowsOf = (selection, detail, p = prefs(2)) => rows(selection, { details: [detail], distance: null }, p);
  const circleRows = rowsOf([edge(0)], circle);
  assert.equal(circleRows['s1.type'].text, 'Circle');
  assert.equal(circleRows['s1.length'].text, '31.42 mm');
  assert.equal(circleRows['s1.radius'].text, '5.00 mm');
  assert.equal(circleRows['s1.diameter'].text, '10.00 mm');
  assert.deepEqual([circleRows['s1.cx'].text, circleRows['s1.cy'].text, circleRows['s1.cz'].text], ['1.00 mm', '2.00 mm', '3.00 mm'], 'Center has one row per axis');
  assert.equal(circleRows['s1.cx'].label, 'Center X');
  assert.deepEqual(Object.keys(rowsOf([edge(0)], { kind: 'edge', curve: 'LINE', length: 10 })), ['s1.type', 's1.length'], 'a straight edge has no radius');
  assert.equal(rowsOf([edge(0)], { ...circle, closed: false })['s1.type'].text, 'Arc');
  const cylinder = rowsOf([face(0)], { kind: 'face', surface: 'CYLINDRE', area: 314.159, perimeter: 62.83, radius: 5 }, prefs(1));
  assert.equal(cylinder['s1.type'].text, 'Cylindrical face');
  assert.equal(cylinder['s1.area'].text, '314.2 mm²');
  assert.equal(cylinder['s1.loop'].label, 'Loop Length');
  assert.equal(cylinder['s1.radius'].text, '5.0 mm');
  assert.equal(rowsOf([face(0)], { kind: 'face', surface: 'PLANE', area: 100, perimeter: 40, normal: [0, 0, 1] })['s1.radius'], undefined);
  const disk = rowsOf([face(0)], { kind: 'face', surface: 'PLANE', area: 78.5, perimeter: 31.4, circle: { center: [0, 0, 5], radius: 5, axis: [0, 0, 1], closed: true } });
  assert.equal(disk['s1.radius'].text, '5.00 mm', 'a circular planar disk reports its circle');
  assert.equal(disk['s1.cz'].text, '5.00 mm');
  const sphere = rowsOf([face(0)], { kind: 'face', surface: 'SPHERE', area: 1, perimeter: 0, radius: 2, sphereCenter: [1, 1, 1] });
  assert.equal(sphere['s1.cx'].text, '1.00 mm');
  const body = rows([bodyEntity('a')], { details: [{ kind: 'body', volume: 1000, area: 600, centroid: [5, 6, 7], faces: 6 }], distance: null }, prefs(1));
  assert.equal(body['s1.volume'].text, '1000.0 mm³');
  assert.equal(body['s1.area'].label, 'Surface Area');
  assert.deepEqual([body['s1.cx'].text, body['s1.cy'].text, body['s1.cz'].text], ['5.0 mm', '6.0 mm', '7.0 mm']);
  assert.equal(body['s1.faces'].text, '6');
  assert.equal(body['s1.mass'].kind, 'note');
  assert.match(body['s1.mass'].text, /no material density/, 'a mass is never reported without a material');
  const bodySection = model([bodyEntity('a')], { details: [{ kind: 'body', volume: 1, area: 1, centroid: [0, 0, 0], faces: 6 }] }).sections[0];
  assert.match(bodySection.note, /Idea Foundry addition, not part of Fusion Measure/);
  assert.equal(model([face(0)], { details: [{ kind: 'face', surface: 'PLANE', area: 1, perimeter: 1 }] }).sections[0].note, '');
  assert.deepEqual(model([face(0)], null).sections.map((section) => [section.id, section.pending, section.rows.length]), [['s1', true, 0]], 'nothing is shown until the kernel has answered');
  const profile = { ...face(0, 'inspect:s1:profile:q'), owner: { sketch: 's1', kind: 'profile', key: 'q' } };
  assert.equal(rows([profile], { details: [{ kind: 'face', surface: 'PLANE', area: 12, perimeter: 14 }], distance: null }, prefs(0))['s1.type'].text, 'Sketch profile');
});

test('a pair keeps each selection\'s own exact properties beside the Results', () => {
  const details = [
    { kind: 'face', surface: 'PLANE', area: 600, perimeter: 100, normal: [0, 0, 1] },
    { kind: 'edge', curve: 'CIRCLE', length: 31.4, radius: 5, center: [1, 2, 3], closed: true, m: [6, 2, 3] },
  ];
  const result = { details, distance: { value: 10, points: [[0, 0, 0], [0, 0, 10]], solutions: 1, inside: false }, circular: null };
  const pair = model([face(0), edge(1)], result, prefs(1));
  assert.deepEqual(pair.sections.map((section) => section.id), ['results', 's1', 's2']);
  const texts = rowTexts(pair);
  assert.equal(texts['results.distance'], '10.0 mm');
  assert.equal(texts['s1.area'], '600.0 mm²');
  assert.equal(texts['s1.loop'], '100.0 mm');
  assert.equal(texts['s2.radius'], '5.0 mm');
  assert.equal(texts['s2.cx'], '1.0 mm');
  assert.equal(texts['s1.radius'], undefined);
  assert.equal(texts['s2.area'], undefined);
  const mixed = rowTexts(model([v(0, 0, 0), face(0)], { details: [{ kind: 'vertex' }, details[0]], distance: { value: 1, points: [[0, 0, 0], [0, 0, 1]], solutions: 1, inside: false } }, prefs(1)));
  assert.deepEqual([mixed['s1.pz'], mixed['s2.area']], ['0.0 mm', '600.0 mm²'], 'a point keeps its position beside a face\'s area');
});

test('two items: exact minimum distance, angle, zero and ambiguity are explicit, and an unsupported pair gets no invented number', () => {
  const details = [{ kind: 'face', surface: 'PLANE', normal: [1, 0, 0], area: 1, perimeter: 1 }, { kind: 'face', surface: 'PLANE', normal: [0, 1, 0], area: 1, perimeter: 1 }];
  const sample = rows([face(0), face(1)], { details, distance: { value: 10, points: [[10, 5, 5], [20, 5, 5]], solutions: 1, inside: false } }, prefs(1));
  assert.equal(sample['results.distance'].text, '10.0 mm');
  assert.equal(sample['results.distance'].label, 'Minimum Distance');
  assert.equal(sample['results.angle'].text, '90.0°');
  assert.equal(sample['results.relation'], undefined);
  assert.equal(sample['results.dx'], undefined, 'no deltas for faces');
  const parallel = rows([face(0), face(1)], { details, distance: { value: 3, points: [[0, 0, 0], [3, 0, 0]], solutions: 4, inside: false } });
  assert.match(parallel['results.relation'].text, /not unique/);
  const touching = rows([face(0), face(1)], { details, distance: { value: 0, points: [[1, 1, 1], [1, 1, 1]], solutions: 1, inside: false } });
  assert.equal(touching['results.distance'].text, '0.000 mm');
  assert.match(touching['results.relation'].text, /touch or intersect/);
  const inside = rows([bodyEntity('a'), bodyEntity('b')], { details: [{ kind: 'body' }, { kind: 'body' }], distance: { value: 0, points: [[1, 1, 1], [1, 1, 1]], solutions: 1, inside: true } });
  assert.match(inside['results.relation'].text, /inside/);
  const refused = rows([face(0), face(1)], { details, distance: { unsupported: 'OCCT could not compute the distance for this pair' } });
  assert.match(refused['results.distance'].text, /Not available: OCCT could not/);
  assert.equal(refused['results.distance'].kind, 'note');
  assert.equal(refused['results.distance'].value, undefined, 'no number is made up');
  assert.equal(refused['results.center'], undefined);
});

test('two circular edges or disks add Center Distance and Maximum Distance; an unsupported maximum stays explicit', () => {
  const circle = (center) => ({ kind: 'edge', curve: 'CIRCLE', length: 31.4, radius: 5, center, axis: [0, 0, 1], closed: true, m: [center[0] + 5, center[1], center[2]] });
  const result = {
    details: [circle([0, 0, 0]), circle([20, 0, 0])],
    distance: { value: 10, points: [[5, 0, 0], [15, 0, 0]], solutions: 1, inside: false },
    circular: { center: { value: 20, points: [[0, 0, 0], [20, 0, 0]] }, maximum: { value: 30, points: [[-5, 0, 0], [25, 0, 0]], error: 0 } },
  };
  const sample = rows([edge(0), edge(1)], result, prefs(1));
  assert.deepEqual(['distance', 'center', 'maximum'].map((key) => sample[`results.${key}`].text), ['10.0 mm', '20.0 mm', '30.0 mm']);
  assert.deepEqual(['distance', 'center', 'maximum'].map((key) => sample[`results.${key}`].label), ['Minimum Distance', 'Center Distance', 'Maximum Distance']);
  assert.equal(sample['results.maximum'].hint, undefined, 'an exact bound carries no caveat');
  assert.deepEqual(sample['results.center'].show.lines[0], { from: [0, 0, 0], to: [20, 0, 0], role: 'center' });
  assert.deepEqual(sample['results.maximum'].show.lines[0].role, 'maximum');
  const bounded = rows([edge(0), edge(1)], { ...result, circular: { ...result.circular, maximum: { ...result.circular.maximum, error: 2.5e-8 } } }, prefs(1));
  assert.match(bounded['results.maximum'].hint, /within 0\.000000025 mm/);
  const arcs = rows([edge(0), edge(1)], { ...result, details: [{ ...circle([0, 0, 0]), closed: false }, circle([20, 0, 0])], circular: { center: result.circular.center, maximum: { unsupported: 'Maximum distance requires two complete circles.' } } }, prefs(1));
  assert.equal(arcs['results.center'].text, '20.0 mm', 'the centre of an arc is still its circle\'s centre');
  assert.equal(arcs['results.maximum'].kind, 'note');
  assert.match(arcs['results.maximum'].text, /^Not available: Maximum distance requires two complete circles/);
  assert.equal(arcs['results.maximum'].value, undefined);
  const unsupported = rows([edge(0), edge(1)], { ...result, circular: { center: result.circular.center, maximum: { unsupported: 'Maximum circular distance did not converge to the required tolerance.' } } });
  assert.match(unsupported['results.maximum'].text, /did not converge/);
  const line = rows([edge(0), edge(1)], { details: [{ kind: 'edge', curve: 'LINE', length: 1, direction: [1, 0, 0] }, circle([0, 0, 0])], distance: { value: 1, points: [[0, 0, 0], [0, 0, 1]], solutions: 1, inside: false }, circular: null });
  assert.equal(line['results.center'], undefined, 'a line and a circle have no circular measurements');
});

test('row text follows the precision and secondary unit, and every row keeps its raw value', () => {
  const dense = rows([v(0, 0, 0), v(0.1 + 0.2, 0, 0)], null, prefs('all', { secondary: 'in' }));
  assert.equal(dense['results.distance'].text, '0.30000000000000004 mm');
  assert.equal(dense['results.distance'].secondary, `${fullPrecision(convertValue(0.30000000000000004, 'length', 'in'))} in`);
  assert.equal(dense['results.distance'].value, 0.30000000000000004);
});

// ---- Overlay ----------------------------------------------------------------------------------------------
test('the overlay follows the measurement: segment and label for a distance, point-only for zero, arc and apex label for an angle', () => {
  const distance = { value: 10, points: [[0, 0, 0], [0, 0, 10]], solutions: 1, inside: false };
  const overlay = measurementOverlay([face(0), face(1)], { details: [{}, {}], distance }, prefs(1));
  assert.deepEqual(overlay.lines, [{ from: [0, 0, 0], to: [0, 0, 10], role: 'distance' }]);
  assert.deepEqual(overlay.label, { at: [0, 0, 5], text: '10.0 mm' });
  assert.deepEqual(overlay.axes, []);
  const zero = measurementOverlay([face(0), face(1)], { details: [{}, {}], distance: { ...distance, value: 0, points: [[1, 2, 3], [1, 2, 3]] } }, prefs(1));
  assert.deepEqual(zero.lines, []);
  assert.equal(zero.label.text, '0.0 mm');
  const angle = measurementOverlay([v(1, 0, 0), v(0, 0, 0), v(0, 1, 0)], null, prefs(0));
  assert.equal(angle.lines.length, 2);
  assert.equal(angle.arcs.length, 1);
  assert.deepEqual(angle.label, { at: [0, 0, 0], text: '90°' });
  const circle = measurementOverlay([edge(0)], { details: [{ kind: 'edge', curve: 'CIRCLE', radius: 5, length: 31.4, m: [6, 0, 0] }], distance: null }, prefs(1));
  assert.deepEqual(circle.label, { at: [6, 0, 0], text: 'R 5.0 mm' });
  const area = measurementOverlay([face(0)], { details: [{ kind: 'face', surface: 'PLANE', area: 100, center: [1, 2, 3] }], distance: null }, prefs(0));
  assert.deepEqual(area.label, { at: [1, 2, 3], text: '100 mm²' });
  assert.deepEqual(measurementOverlay([], null, prefs()), { lines: [], dots: [], arcs: [], axes: [], label: null });
  assert.deepEqual(measurementOverlay([face(0)], null, prefs()), { lines: [], dots: [], arcs: [], axes: [], label: null });
  assert.deepEqual(measurementOverlay([face(0), face(1)], { details: [{}, {}], distance: { unsupported: 'x' } }, prefs()), { lines: [], dots: [], arcs: [], axes: [], label: null }, 'no segment for an unsupported pair');
});

test('XYZ delta legs are drawn only for a point pair with Global chosen, from the first point along X, then Y, then Z', () => {
  assert.deepEqual(axisSegments([0, 0, 0], [1, 2, 3]), [
    { from: [0, 0, 0], to: [1, 0, 0], role: 'x' }, { from: [1, 0, 0], to: [1, 2, 0], role: 'y' }, { from: [1, 2, 0], to: [1, 2, 3], role: 'z' },
  ]);
  assert.deepEqual(axisSegments([0, 0, 0], [4, 0, 0]).map((leg) => leg.role), ['x'], 'a leg of zero length is skipped');
  assert.deepEqual(measurementOverlay([v(0, 0, 0), v(1, 2, 3)], null, prefs(3)).axes, []);
  assert.equal(measurementOverlay([v(0, 0, 0), v(1, 2, 3)], null, prefs(3, { delta: 'global' })).axes.length, 3);
  assert.deepEqual(measurementOverlay([v(0, 0, 0)], null, prefs(3, { delta: 'global' })).axes, []);
});

test('hovering a result shows its own segment, points or arc and its value; text rows change nothing', () => {
  const circle = (center) => ({ kind: 'edge', curve: 'CIRCLE', length: 31.4, radius: 5, center, axis: [0, 0, 1], closed: true, m: [center[0] + 5, center[1], center[2]] });
  const result = {
    details: [circle([0, 0, 0]), circle([20, 0, 0])],
    distance: { value: 10, points: [[5, 0, 0], [15, 0, 0]], solutions: 1, inside: false },
    circular: { center: { value: 20, points: [[0, 0, 0], [20, 0, 0]] }, maximum: { value: 30, points: [[-5, 0, 0], [25, 0, 0]], error: 0 } },
  };
  const selection = [edge(0), edge(1)];
  const base = measurementOverlay(selection, result, prefs(1));
  assert.deepEqual(base.lines.map((line) => line.role), ['distance'], 'the minimum distance is the default overlay');
  const byId = Object.fromEntries(modelRows(model(selection, result, prefs(1))).map((row) => [row.id, row]));
  const centre = emphasize(base, byId['results.center']);
  assert.deepEqual(centre.lines.map((line) => [line.role, Boolean(line.focus)]), [['distance', false], ['center', true]]);
  assert.deepEqual(centre.label, { at: [10, 0, 0], text: '20.0 mm' });
  assert.equal(centre.dots.filter((dot) => dot.focus).length, 2);
  const maximum = emphasize(base, byId['results.maximum']);
  assert.deepEqual(maximum.label, { at: [10, 0, 0], text: '30.0 mm' });
  const radius = emphasize(base, byId['s1.radius']);
  assert.deepEqual(radius.lines, base.lines, 'a property of one selection highlights that selection (done by the view), not a segment');
  assert.deepEqual(byId['s1.radius'].show.entities, [0]);
  assert.equal(emphasize(base, null), base);
  assert.equal(emphasize(base, byId['s1.type']), base, 'a text row has nothing to show');
  const angleModel = modelRows(model([v(1, 0, 0), v(0, 0, 0), v(0, 1, 0)], null, prefs(0)));
  const arc = emphasize(measurementOverlay([v(1, 0, 0), v(0, 0, 0), v(0, 1, 0)], null, prefs(0)), angleModel.find((row) => row.id === 'results.angle'));
  assert.equal(arc.arcs.length, 2, 'the angle arc is added in the focus style on top of the base arc');
  assert.equal(arc.label.text, '90°');
});

// ---- Latest-only gate ---------------------------------------------------------------------------------------
test('the latest-only gate drops replies from superseded, cleared or closed requests', () => {
  const gate = createGate();
  const first = gate.begin();
  assert.equal(gate.isCurrent(first), true);
  const second = gate.begin();
  assert.equal(gate.isCurrent(first), false, 'a newer pick supersedes the older reply');
  gate.invalidate();
  assert.equal(gate.isCurrent(second), false, 'Clear, Close and a changed document invalidate everything in flight');
  assert.equal(gate.isCurrent(gate.begin()), true);
});

test('the latest runner delivers only the newest outcome, even when an older request finishes last or fails', async () => {
  const runner = createLatestRunner();
  const later = (value, ms, fail = false) => () => new Promise((resolve, reject) => setTimeout(() => (fail ? reject(new Error(value)) : resolve(value)), ms));
  const slow = runner.run(later('slow', 30));
  const fast = runner.run(later('fast', 1));
  assert.deepEqual(await fast, { current: true, value: 'fast' });
  assert.deepEqual(await slow, { current: false }, 'the older reply arrives after the newer one and is dropped');

  const failing = runner.run(later('stale failure', 5, true));
  const winner = runner.run(later('winner', 15));
  assert.deepEqual(await failing, { current: false }, 'a superseded failure is not shown either');
  assert.deepEqual(await winner, { current: true, value: 'winner' });

  const cleared = runner.run(later('cleared', 5));
  runner.invalidate();
  assert.deepEqual(await cleared, { current: false }, 'Clear, Close or a changed document drops what is in flight');

  const error = await runner.run(later('boom', 1, true));
  assert.equal(error.current, true);
  assert.equal(error.error.message, 'boom', 'a current failure is delivered');
  const sync = await runner.run(() => { throw new Error('thrown early'); });
  assert.equal(sync.error.message, 'thrown early', 'a task that throws before awaiting is still a current error');
});
