// Inspect's hand-over: the modeling engine's exact bodies, written as binary B-rep and read by another evaluator (the analysis
// worker's), give the same analyses as that evaluator's own rebuild, and the rebuild (when there is no hand-over) reports each step.
import assert from 'node:assert/strict';
import { before, test } from 'node:test';
import { readFile } from 'node:fs/promises';
import { resolveFeatures } from '../src/document.js';
import { createDocumentEvaluator, initializeKernel } from '../src/kernel.js';
import { readExactBodies, transferList, writeExactBodies } from '../src/brep-transfer.js';
import { makeBox, makeCylinder } from 'replicad';

before(async () => initializeKernel({ wasmBinary: await readFile(new URL(import.meta.resolve('replicad-opencascadejs/wasm'))) }));
const near = (actual, expected, tolerance = 1e-9) => assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} vs ${expected}`);
const box = (id, u, extra = {}) => ({ id, type: 'box', operation: 'new', placement: { origin: 'XY' }, u, v: 0, length: 10, width: 10, height: 10, ...extra });
const document = () => resolveFeatures([
  box('a', 0),
  box('b', 20, { height: 14 }),
  { id: 'c', type: 'cylinder', operation: 'new', placement: { origin: 'XY' }, u: 45, v: 5, diameter: 8, height: 12 },
  box('d', 60, { width: 6 }),
]);
const planes = [{ origin: [0, 0, 4.25], normal: [0, 0.2, 1] }];
const caps = (result) => result.caps.faces.map((face) => [face.body, face.planeIndex, face.area]);

test('handed-over exact bodies give the same section, mass properties and face order as a rebuild', () => {
  const features = document(), modeling = createDocumentEvaluator(), handed = createDocumentEvaluator(), rebuilt = createDocumentEvaluator();
  try {
    modeling.evaluate(features);
    const written = modeling.exactBodies(features);
    assert.ok(written, 'the modeling engine holds the document it just built');
    assert.deepEqual(written.bodies.map((item) => item.body.id), ['a', 'b', 'c', 'd']);
    assert.ok(written.bodies.every((item) => item.brep instanceof Uint8Array && item.brep.length > 0 && !('display' in item.body)));
    assert.equal(transferList(written.bodies).length, 4);
    const updates = [];
    const fromHandover = handed.analyze(features, { op: 'section', planes }, (update) => updates.push(update), written.bodies);
    assert.deepEqual(updates[0], { phase: 'handover' });
    assert.ok(!updates.some((update) => update.phase === 'rebuild'), 'nothing is rebuilt');
    const steps = [];
    const fromRebuild = rebuilt.analyze(features, { op: 'section', planes }, (update) => steps.push(update));
    assert.deepEqual(steps.filter((update) => update.phase === 'rebuild').map((update) => update.current), [0, 1, 2, 3, 4]);
    assert.ok(steps.every((update) => update.phase !== 'rebuild' || update.total === 4));
    assert.equal(caps(fromHandover).length, 4);
    caps(fromHandover).forEach(([body, plane, area], index) => {
      const [otherBody, otherPlane, otherArea] = caps(fromRebuild)[index];
      assert.equal(body, otherBody); assert.equal(plane, otherPlane); near(area, otherArea);
    });
    const ids = ['a', 'b', 'c', 'd'];
    const massHanded = handed.analyze(features, { op: 'centerOfMass', bodies: ids }), massRebuilt = rebuilt.analyze(features, { op: 'centerOfMass', bodies: ids });
    near(massHanded.volume, massRebuilt.volume); massHanded.center.forEach((value, axis) => near(value, massRebuilt.center[axis]));
  } finally { modeling.dispose(); handed.dispose(); rebuilt.dispose(); }
});

test('an engine that does not hold the document hands nothing over; a held snapshot is reused without a rebuild', () => {
  const features = document(), modeling = createDocumentEvaluator(), analysis = createDocumentEvaluator();
  try {
    assert.equal(modeling.exactBodies(features), null, 'nothing built yet');
    modeling.evaluate(features);
    assert.equal(modeling.exactBodies(resolveFeatures([box('a', 0)])), null, 'another document is not held');
    assert.deepEqual(analysis.analyze(features, { op: 'prepare' }, () => {}, modeling.exactBodies(features).bodies), { prepared: true, bodies: 4 });
    const updates = [];
    const result = analysis.analyze(features, { op: 'section', planes }, (update) => updates.push(update));
    assert.ok(updates.every((update) => update.phase === 'section'), 'the prepared snapshot is used as it is');
    assert.equal(result.caps.faces.length, 4);
    // Only the shown bodies are cut when the request names them.
    assert.deepEqual(analysis.analyze(features, { op: 'section', planes, bodies: ['b', 'missing'] }).caps.faces.map((face) => face.body), ['b']);
  } finally { modeling.dispose(); analysis.dispose(); }
});

test('a round trip keeps every face, in its exploration order, at the same exact place', () => {
  const tool = makeCylinder(4, 30, [5, 5, -5]), block = makeBox([0, 0, 0], [10, 10, 10]), shape = block.cut(tool);
  tool.delete(); block.delete();
  const centers = (solid) => { const faces = solid.faces; try { return faces.map((face) => { const c = face.center; try { return c.toTuple(); } finally { c.delete(); } }); } finally { faces.forEach((face) => face.delete()); } };
  try {
    const [copy] = readExactBodies(writeExactBodies([{ id: 'holed', kind: 'solid', shape, marks: [{ center: [1, 2, 3] }] }]));
    try {
      assert.deepEqual({ ...copy, shape: undefined }, { id: 'holed', kind: 'solid', shape: undefined, marks: [{ center: [1, 2, 3] }] });
      const before = centers(shape), after = centers(copy.shape);
      assert.equal(after.length, before.length);
      before.forEach((point, index) => assert.deepEqual(after[index], point, 'face ' + index));
    } finally { copy.shape.delete(); }
  } finally { shape.delete(); }
});

test('a written body that cannot be read fails cleanly', () => {
  assert.throws(() => readExactBodies([{ body: { id: 'x' }, brep: new Uint8Array([1, 2, 3]) }]));
  assert.deepEqual(writeExactBodies([{ id: 'empty', kind: 'solid' }]), [{ body: { id: 'empty', kind: 'solid' }, brep: null }]);
});
