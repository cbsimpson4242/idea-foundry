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
import { bindEdgeTable, computeEdgeTable, shapeEdges, shapeFaces } from '../src/edge-table-kernel.js';
import { compareWithReference, referenceEdgeRecords, referenceRoundableEdges, referenceSelectionEdgeRecords } from './edge-table-reference.js';
import { ventedModel } from './instant-preview-models.js';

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
              const { d, u, k, ...rest } = record;
              const { d: d0, u: u0, k: k0, ...rest0 } = expected[index];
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
