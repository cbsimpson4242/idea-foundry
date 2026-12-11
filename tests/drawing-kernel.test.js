// Drawing views against the real kernel: OpenCascade's hidden-line removal of exact bodies (drawing-kernel.js), the classes of line it
// returns, their exact extents, the links back to the model's edges and faces, and centre marks.
import assert from 'node:assert/strict';
import { before, test } from 'node:test';
import { readFile } from 'node:fs/promises';
import { makeBox, makeCylinder } from 'replicad';
import { resolveFeatures } from '../src/document.js';
import { createDocumentEvaluator, initializeKernel } from '../src/kernel.js';
import { projectDrawingView } from '../src/drawing-kernel.js';
import { runSolidAnalysis } from '../src/solid-analysis.js';
import { orientationFrame, projectedFrame, viewRequest } from '../src/drawing-views.js';

before(async () => initializeKernel({ wasmBinary: await readFile(new URL(import.meta.resolve('replicad-opencascadejs/wasm'))) }));
const near = (actual, expected, tolerance = 1e-9) => assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} vs ${expected}`);
const nearPoint = (actual, expected, tolerance = 1e-9) => actual.forEach((value, i) => near(value, expected[i], tolerance));
const view = (bodies, orientation, ids = null) => projectDrawingView(bodies, viewRequest(typeof orientation === 'string' ? orientationFrame(orientation) : orientation, ids));
const of = (result, cls) => result.curves.filter((curve) => curve.c === cls);
const dispose = (bodies) => bodies.forEach((body) => body.shape?.delete());

test('a box seen square on: four visible lines at its exact size, its back edges not drawn twice', () => {
  const bodies = [{ id: 'b1', shape: makeBox([0, 0, 0], [30, 20, 10]) }];
  try {
    for (const [orientation, size] of [['front', [30, 10]], ['top', [30, 20]], ['right', [20, 10]]]) {
      const result = view(bodies, orientation);
      assert.equal(of(result, 'visible').length, 4, orientation);
      assert.ok(of(result, 'visible').every((curve) => curve.g.kind === 'line'));
      assert.equal(of(result, 'hidden').length, 0, `${orientation}: hidden edges under visible ones are dropped`);
      assert.equal(result.stats.covered, 4);
      nearPoint([result.extent.max[0] - result.extent.min[0], result.extent.max[1] - result.extent.min[1]], size);
      assert.equal(result.stats.unlinked, 0);
      assert.equal(result.stats.approximated, 0);
      assert.ok(result.curves.every((curve) => curve.s.b === 'b1' && Number.isInteger(curve.s.e)));
    }
    // Front: x along +X, y along +Z; the anchor is the box centre.
    const front = view(bodies, 'front');
    nearPoint(front.extent.min, [0, 0]);
    nearPoint(front.extent.max, [30, 10]);
    nearPoint(front.anchor, [15, 5]);
  } finally { dispose(bodies); }
});

test('an isometric box shows nine visible and three hidden edges', () => {
  const bodies = [{ id: 'b1', shape: makeBox([0, 0, 0], [30, 20, 10]) }];
  try {
    const result = view(bodies, 'iso-top-right');
    assert.equal(of(result, 'visible').length, 9);
    assert.equal(of(result, 'hidden').length, 3);
    // The three hidden edges meet at the hidden corner (0, 20, 0): it is the farthest corner from the viewer.
    const frame = orientationFrame('iso-top-right');
    const corner = [0, 20, 0], at = [corner[0] * frame.right[0] + corner[1] * frame.right[1] + corner[2] * frame.right[2], corner[0] * frame.up[0] + corner[1] * frame.up[1] + corner[2] * frame.up[2]];
    for (const curve of of(result, 'hidden')) {
      const ends = [curve.g.a, curve.g.b];
      assert.ok(ends.some((p) => Math.hypot(p[0] - at[0], p[1] - at[1]) < 1e-9), 'each hidden edge ends at the hidden corner');
    }
    // Every model edge is drawn exactly once.
    assert.deepEqual([...new Set(result.curves.map((curve) => curve.s.e))].sort((a, b) => a - b), [...Array(12).keys()]);
  } finally { dispose(bodies); }
});

test('a cylinder: silhouettes from the side, a circle and a centre mark from its end', () => {
  const bodies = [{ id: 'c1', shape: makeCylinder(5, 20, [0, 0, 0], [0, 0, 1]) }];
  try {
    const side = view(bodies, 'front');
    nearPoint(side.extent.min, [-5, 0]);
    nearPoint(side.extent.max, [5, 20]);
    // The end circles are seen edge-on: straight lines, exactly as long as the diameter.
    const lines = side.curves.filter((curve) => curve.g.kind === 'line');
    assert.equal(lines.length, side.curves.length, 'nothing but lines from the side');
    const horizontal = lines.filter((curve) => Math.abs(curve.g.a[1] - curve.g.b[1]) < 1e-12);
    assert.equal(horizontal.length, 2);
    for (const curve of horizontal) near(Math.abs(curve.g.b[0] - curve.g.a[0]), 10, 1e-9);
    assert.equal(side.stats.approximated, 0);
    // One silhouette line is the cylinder's outline (linked to its face); the other lies on the seam edge.
    assert.ok(of(side, 'outline').every((curve) => curve.s.f === 0));
    assert.deepEqual(side.centres.map((item) => item.kind), ['line']);
    nearPoint(side.centres[0].a, [0, 0]);
    nearPoint(side.centres[0].b, [0, 20]);
    const end = view(bodies, 'top');
    assert.equal(of(end, 'visible').length, 1);
    const circle = of(end, 'visible')[0].g;
    assert.equal(circle.kind, 'conic');
    near(Math.hypot(...circle.u), 5);
    near(Math.hypot(...circle.v), 5);
    near(circle.sweep, Math.PI * 2);
    assert.deepEqual(end.centres.map((item) => item.kind), ['mark']);
    near(end.centres[0].r, 5);
    nearPoint(end.centres[0].c, [0, 0]);
    // Isometric: the bottom rim's back half is hidden; the rims are exact ellipses.
    const iso = view(bodies, 'iso-top-right');
    assert.ok(of(iso, 'hidden').length >= 1);
    assert.ok([...of(iso, 'visible'), ...of(iso, 'hidden')].every((curve) => curve.g.kind === 'conic'));
    assert.equal(of(iso, 'outline').length, 2);
  } finally { dispose(bodies); }
});

test('a body with a hole: the hole is hidden from the front and a circle with a centre mark from the top', () => {
  const shape = makeBox([0, 0, 0], [30, 20, 10]).cut(makeCylinder(4, 20, [15, 10, -5], [0, 0, 1]));
  const bodies = [{ id: 'h1', shape }];
  try {
    const front = view(bodies, 'front');
    assert.equal(of(front, 'visible').length, 4);
    const hidden = [...of(front, 'hidden'), ...of(front, 'outline-hidden')];
    assert.equal(hidden.length, 2, 'the two sides of the hole');
    assert.deepEqual(hidden.map((curve) => curve.g.a[0]).sort((a, b) => a - b).map((x) => Math.round(x * 1e9) / 1e9), [11, 19]);
    assert.ok(hidden.every((curve) => Math.abs(Math.abs(curve.g.b[1] - curve.g.a[1]) - 10) < 1e-9));
    assert.deepEqual(front.centres.map((item) => item.kind), ['line'], 'the hole\'s axis');
    nearPoint(front.centres[0].a, [15, 0]);
    const top = view(bodies, 'top');
    const circles = of(top, 'visible').filter((curve) => curve.g.kind === 'conic');
    assert.equal(circles.length, 1);
    near(Math.hypot(...circles[0].g.u), 4);
    nearPoint(circles[0].g.c, [15, 10]);
    assert.equal(top.centres.length, 1);
    nearPoint(top.centres[0].c, [15, 10]);
  } finally { dispose(bodies); }
});

test('bodies hide each other, and a view can show chosen bodies only', () => {
  const bodies = [{ id: 'near', shape: makeBox([0, -10, 0], [20, 0, 20]) }, { id: 'far', shape: makeBox([5, 10, 5], [15, 20, 15]) }, { id: 'mesh' }];
  try {
    const both = view(bodies, 'front');
    assert.ok(of(both, 'hidden').some((curve) => curve.s.b === 'far'), 'the far box is behind the near one');
    assert.equal(of(both, 'visible').filter((curve) => curve.s.b === 'far').length, 0);
    assert.deepEqual(both.skipped, ['mesh'], 'a mesh has no exact edges to draw');
    const alone = view(bodies, 'front', ['far']);
    assert.equal(of(alone, 'visible').length, 4);
    assert.ok(alone.curves.every((curve) => curve.s.b === 'far'));
    assert.deepEqual(view(bodies, 'front', ['gone']).missing, ['gone']);
  } finally { dispose(bodies); }
});

test('the analysis worker path draws named model bodies and keeps topology names on the links', () => {
  const features = resolveFeatures([{ id: 'f1', type: 'box', operation: 'new', placement: { origin: 'XY' }, u: 0, v: 0, length: 30, width: 20, height: 10 }]);
  const evaluator = createDocumentEvaluator();
  try {
    const updates = [];
    const result = evaluator.analyze(features, viewRequest(orientationFrame('front'), null), (update) => updates.push(update));
    assert.ok(updates.some((update) => update.phase === 'drawingHide'));
    assert.equal(of(result, 'visible').length, 4);
    const named = of(result, 'visible').filter((curve) => curve.s.n);
    assert.equal(named.length, 4, 'every edge of a named box carries its two faces\' names');
    for (const curve of named) assert.ok(curve.s.n.faces.flat().every((name) => name.startsWith('f1:')));
    // A projected view of the same model lines up: the right view's height range is the front view's.
    const right = evaluator.analyze(features, viewRequest(projectedFrame(orientationFrame('front'), [1, 0], 'third'), null));
    near(right.extent.min[1] - right.anchor[1], result.extent.min[1] - result.anchor[1]);
    near(right.extent.max[1] - right.anchor[1], result.extent.max[1] - result.anchor[1]);
  } finally { evaluator.dispose(); }
});

test('the solid-analysis dispatcher refuses a malformed view', () => {
  assert.throws(() => runSolidAnalysis([], { op: 'drawingView', normal: [0, 0, 1], right: [0, 0, 1] }), /right angles/);
});
