// The body edge table (src/edge-table-kernel.js) against the kernel's earlier edge code (tests/edge-table-reference.js): the same
// faces and edges in the same order, the same roundable edges in the same order, and every value bit for bit the same except those
// that depend on the face normals at an edge's midpoint (d, u, n, k), which now come from the edge's curve on each face instead of a
// projection onto the surface and must agree within NORMAL_MATCH. Straight, circular and B-spline edges, convex and concave, and
// seams; and the kernel's own display records of a part (evaluateDocument) against the reference records of the same exact shape.
import assert from 'node:assert/strict';
import { before, test } from 'node:test';
import { readFile } from 'node:fs/promises';
import { drawPointsInterpolation, makeBox, makeCylinder, makeSphere } from 'replicad';
import { createDocumentEvaluator, evaluateDocument, initializeKernel } from '../src/kernel.js';
import { resolveFeatures } from '../src/document.js';
import { readExactBodies } from '../src/brep-transfer.js';
import { bindEdgeTable, computeEdgeTable, createRecordCache, shapeEdges, shapeFaces } from '../src/edge-table-kernel.js';
import { compareWithReference, referenceEdgeRecords, referenceRoundableEdges, referenceSelectionEdgeRecords } from './edge-table-reference.js';
import { ventedModel } from './instant-preview-models.js';
import { validEdgeName } from '../src/topology-names.js';

const NORMAL_MATCH = 1e-8;

before(async () => initializeKernel({ wasmBinary: await readFile(new URL(import.meta.resolve('replicad-opencascadejs/wasm'))) }));

// A closed B-spline profile (interpolated through points) extruded 10 mm.
// A B-spline profile (interpolated through points, closed by a straight line) extruded 10 mm.
const splinePrism = (scale = 1, at = [0, 0, 0]) => drawPointsInterpolation([[0, 0], [12, 4], [20, -3], [14, -12], [4, -9]].map(([x, y]) => [x * scale, y * scale]), {}, { closeShape: true })
  .sketchOnPlane('XY', at).extrude(10);
const SHAPES = {
  'box with a pocket': () => makeBox([0, 0, 0], [40, 30, 20]).cut(makeBox([10, 10, 10], [30, 20, 25])),
  'filleted box': () => makeBox([0, 0, 0], [40, 30, 20]).fillet(4, (edges) => edges.inDirection('Z')),
  'box with a hole and a boss': () => makeBox([0, 0, 0], [40, 30, 20]).cut(makeCylinder(5, 30, [20, 15, -5])).fuse(makeCylinder(4, 10, [8, 8, 20])),
  'spline prism': () => splinePrism(),
  'box with a spline pocket': () => makeBox([-5, -20, 0], [30, 10, 20]).cut(splinePrism(0.8, [2, -2, 12])),
  'sphere on a box': () => makeBox([-10, -10, -10], [10, 10, 0]).fuse(makeSphere(8)),
};

test('the edge table matches the earlier edge code on straight, circular, B-spline and seam edges, convex and concave', () => {
  const kinds = {};
  let seams = 0, worst = 0;
  for (const [name, make] of Object.entries(SHAPES)) {
    const shape = make();
    try {
      const result = compareWithReference(shape, { tolerance: NORMAL_MATCH, id: name });
      for (const [kind, count] of Object.entries(result.kinds)) kinds[kind] = (kinds[kind] ?? 0) + count;
      seams += result.seams;
      worst = Math.max(worst, result.worst);
      assert.equal(result.stats.projected, 0, `${name}: every normal from a pcurve`);
    } finally { shape.delete(); }
  }
  for (const kind of ['LINE convex', 'LINE concave', 'CIRCLE convex', 'CIRCLE concave', 'BSPLINE_CURVE convex', 'BSPLINE_CURVE concave']) {
    assert.ok(kinds[kind] > 0, `covers ${kind} (${JSON.stringify(kinds)})`);
  }
  assert.ok(seams >= 3, `covers seams (${seams})`);
  assert.ok(worst <= NORMAL_MATCH, `largest normal-dependent difference ${worst}`);
});

test('the fast face and edge lists keep replicad\'s order, and a bound table hands back the edges and faces it names', () => {
  const shape = SHAPES['box with a hole and a boss']();
  try {
    const table = computeEdgeTable(shape);
    const bound = bindEdgeTable(table, shape);
    const { found } = referenceRoundableEdges(shape);
    try {
      assert.equal(bound.found.length, found.length);
      bound.found.forEach((item, index) => {
        assert.ok(item.edge.wrapped.IsEqual(found[index].edge.wrapped), `edge ${index}: the same edge, the same orientation`);
        item.frame.faces.forEach((face, side) => assert.ok(face.wrapped.IsEqual(found[index].frame.faces[side].wrapped), `edge ${index} face ${side}`));
      });
    } finally { bound.release(); }
    // A table of another shape is refused.
    const other = makeBox([0, 0, 0], [1, 1, 1]);
    try { assert.throws(() => bindEdgeTable(table, other), /not of this shape/); } finally { other.delete(); }
    const faces = shapeFaces(shape), edges = shapeEdges(shape);
    try {
      assert.equal(faces.length, table.faceCount);
      assert.equal(edges.length, table.edgeCount);
    } finally { [...faces, ...edges].forEach((item) => item.delete()); }
  } finally { shape.delete(); }
});

// The kernel's own records of a part. Its exact bodies reach the test through a B-rep copy (exactBodies), which can move a sampled
// point by a unit in the last place, so the records are compared with the reference ones made from that copy within POINT_MATCH
// (relative), and the table of the copy is compared with the reference bit for bit (compareWithReference).
const POINT_MATCH = 1e-12;
function closeRecords(actual, expected, what, tolerance = POINT_MATCH) {
  if (typeof expected === 'number') {
    assert.equal(typeof actual, 'number', what);
    assert.ok(Math.abs(actual - expected) <= tolerance * Math.max(1, Math.abs(expected)), `${what}: ${actual} vs ${expected}`);
  } else if (expected && typeof expected === 'object') {
    assert.equal(Array.isArray(actual), Array.isArray(expected), what);
    assert.deepEqual(Object.keys(actual).sort(), Object.keys(expected).sort(), `${what} fields`);
    for (const key of Object.keys(expected)) closeRecords(actual[key], expected[key], `${what}.${key}`, tolerance);
  } else assert.equal(actual, expected, what);
}
test('the kernel\'s display edge and selection records are the earlier ones', () => {
  const features = resolveFeatures(ventedModel((list) => evaluateDocument(resolveFeatures(list))));
  const evaluator = createDocumentEvaluator();
  try {
    const mesh = evaluator.evaluate(structuredClone(features), { accepted: true });
    const bodies = readExactBodies(evaluator.exactBodies(features).bodies);
    try {
      let compared = 0;
      for (const body of bodies.filter((item) => item.shape)) {
        compareWithReference(body.shape, { tolerance: NORMAL_MATCH, id: body.id });
        const { found, faceList } = referenceRoundableEdges(body.shape);
        try {
          const edges = referenceEdgeRecords(body, found);
          const selection = referenceSelectionEdgeRecords(body, edges);
          const check = (actual, expected, what) => {
            assert.equal(actual.length, expected.length, `${what} count`);
            actual.forEach((record, index) => {
              // The persistent edge name (docs/TOPOLOGY_NAMING.md) is newer than the reference records; bodies made by
              // features that do not name faces yet have none.
              const { d, u, k, name, ...rest } = record;
              const { d: d0, u: u0, k: k0, ...rest0 } = expected[index];
              assert.ok(name === undefined || validEdgeName(name), `${what} ${index} name`);
              assert.equal(rest.key, rest0.key, `${what} ${index} key`);
              closeRecords(rest, rest0, `${what} ${index}`);
              assert.equal(Boolean(d), Boolean(d0), `${what} ${index} has a frame`);
              if (d0) closeRecords({ d, u, k }, { d: d0, u: u0, k: k0 }, `${what} ${index} frame`, NORMAL_MATCH);
              compared++;
            });
          };
          check(mesh.edges.filter((edge) => edge.body === body.id), edges, 'edge');
          check(mesh.selectionEdges.filter((edge) => edge.body === body.id), selection, 'selection edge');
        } finally { faceList.forEach((face) => face.delete()); }
      }
      assert.ok(compared > 400, `compared ${compared} records`);
    } finally { bodies.forEach((body) => body.shape?.delete()); }
  } finally { evaluator.dispose(); }
});

// ---- the cache of unchanged faces and edges (createRecordCache) ----------------------------------------------------------------
test('the record cache serves a value only for the very same sub-shapes, freezes it, and releases old and excess entries', () => {
  const shape = makeBox([0, 0, 0], [10, 20, 30]);
  const twin = makeBox([0, 0, 0], [10, 20, 30]); // the same geometry, other sub-shapes
  const faces = shapeFaces(shape), others = shapeFaces(twin);
  const cache = createRecordCache({ keep: 2, maxEntries: 8 });
  try {
    let computed = 0;
    const value = () => ({ n: ++computed, list: [1, 2, 3] });
    cache.begin();
    const first = cache.get('face', [faces[0]], value);
    assert.equal(cache.get('face', [faces[0]], value), first, 'the same face: served');
    assert.ok(Object.isFrozen(first) && Object.isFrozen(first.list), 'frozen');
    assert.notEqual(cache.get('face', [others[0]], value), first, 'an identical face of another shape: computed');
    const reversed = faces[0].clone().flipOrientation();
    try { assert.notEqual(cache.get('face', [reversed], value), first, 'the face reversed: computed'); } finally { reversed.delete(); }
    assert.notEqual(cache.get('other', [faces[0]], value), first, 'another kind: computed');
    const copy = faces[0].clone();
    try { assert.equal(cache.get('face', [copy], value), first, 'another handle on the same face: served'); } finally { copy.delete(); }
    assert.deepEqual(cache.report().face, { hits: 2, misses: 3 });
    // At most maxEntries are held; beyond that values are computed and not kept.
    for (const face of faces) cache.get('more', [face], value);
    assert.ok(cache.report().entries <= 8);
    // Entries no evaluation used for `keep` generations are released.
    cache.begin(); cache.get('face', [faces[1]], value);
    cache.begin(); cache.get('face', [faces[1]], value);
    const before = computed;
    cache.get('face', [faces[0]], value);
    assert.equal(computed, before + 1, 'released after two generations unused');
    cache.prune(0);
    assert.equal(cache.report().entries, 0);
  } finally {
    cache.dispose();
    [...faces, ...others].forEach((face) => face.delete());
    shape.delete(); twin.delete();
  }
});

// A part, then a Fillet edited at several sizes, an upstream dimension change under it, a second fillet and the end of the session:
// an evaluator with the cache gives exactly what one without it gives, every time, and serves most faces and edges from the cache.
test('previews with the record cache are identical to previews without it, and reuse unchanged faces and edges', () => {
  const base = [
    { id: 'f1', type: 'box', operation: 'new', placement: { origin: 'XY' }, u: 0, v: 0, length: 40, width: 30, height: 20 },
    { id: 'f2', type: 'cylinder', operation: 'cut', placement: { origin: 'XY' }, u: 10, v: 10, diameter: 6, height: 20 },
    { id: 'f3', type: 'cylinder', operation: 'join', placement: { origin: 'XY' }, u: 28, v: 18, diameter: 8, height: 30 },
  ];
  const withCache = createDocumentEvaluator(), without = createDocumentEvaluator({ recordCache: false });
  try {
    const open = (features) => [withCache, without].map((evaluator) => evaluator.evaluate(structuredClone(resolveFeatures(features)), { accepted: true, timing: true }));
    const [opened] = open(base);
    const edge = opened.edges.find((item) => item.convex && item.curve === 'LINE' && item.a[2] === 20 && item.b[2] === 20);
    const round = (size, extra = {}) => ({ id: 'r1', type: 'round', body: 'f1', edges: [{ a: edge.a, m: edge.m, b: edge.b, d: edge.d }], kind: 'fillet', size, ...extra });
    const steps = [
      [...base, round(1)], [...base, round(2)], [...base, round(3, { kind: 'chamfer' })],
      [{ ...base[0], length: 41 }, base[1], base[2], round(2)],
      [...base, round(2), { id: 'r2', type: 'round', body: 'f1', edges: [{ ...opened.edges.find((item) => !item.convex) }].map(({ a, m, b, d }) => ({ a, m, b, d })), kind: 'fillet', size: 1 }],
    ];
    const served = [];
    for (const features of steps) {
      const [cachedMesh, plain] = [withCache, without].map((evaluator) => evaluator.evaluate(structuredClone(resolveFeatures(features)), { preview: true, timing: true }));
      const { timing, ...rest } = cachedMesh;
      const { timing: plainTiming, ...plainRest } = plain;
      void plainTiming;
      assert.deepEqual(rest, plainRest, `the same preview of ${JSON.stringify(features.at(-1)).slice(0, 80)}`);
      let hits = 0, lookups = 0;
      for (const kind of ['face', 'frame', 'edge']) { hits += timing.records?.[kind]?.hits ?? 0; lookups += (timing.records?.[kind]?.hits ?? 0) + (timing.records?.[kind]?.misses ?? 0); }
      served.push(hits / lookups);
    }
    // The second size of the same fillet: the faces next to the edge are new, and on this small part they hold most of its edges.
    assert.ok(served[1] > 0.35, `most records served again (${served.map((share) => share.toFixed(2))})`);
    // The upstream change: the box is another box, nothing of it is the same.
    assert.ok(served[3] < served[1], `fewer after an upstream change (${served.map((share) => share.toFixed(2))})`);
    withCache.endSession('none');
    const [accepted, plainAccepted] = open([...base, round(2)]);
    const strip = ({ timing, ...rest }) => { void timing; return rest; };
    assert.deepEqual(strip(accepted), strip(plainAccepted));
  } finally { withCache.dispose(); without.dispose(); }
});
