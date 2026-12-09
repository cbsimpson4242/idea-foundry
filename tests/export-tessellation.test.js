import assert from 'node:assert/strict';
import { before, test } from 'node:test';
import * as kernel from '../src/kernel.js';
import { resolveFeatures } from '../src/document.js';
import { EXPORT_QUALITIES, exportQuality } from '../src/export-quality.js';
import { defaultThread } from '../src/thread.js';
import { collectExportBodies } from '../src/export-mesh.js';

// Export tessellation (kernel.js exportBodies): the exact solids are meshed again at the export quality, and nothing about the
// display mesh or the evaluator's caches changes because an export happened.
before(async () => { await kernel.initializeKernel(); });
const FINE = exportQuality('fine');
const DRAFT = exportQuality('draft');
const quality = ({ tolerance, angularTolerance }, rest = {}) => ({ tolerance, angularTolerance, ...rest });
const cylinder = (rest = {}) => ({ id: 'f1', type: 'cylinder', operation: 'new', placement: { origin: 'XY' }, u: 0, v: 0, diameter: 6, height: 10, ...rest });
const plate = { id: 'f1', type: 'box', operation: 'new', placement: { origin: 'XY' }, u: 0, v: 0, length: 40, width: 30, height: 8 };
const hole = { id: 'f2', type: 'cylinder', operation: 'cut', placement: { origin: 'XY' }, u: 12, v: 15, diameter: 6, height: 8 };
const secondHole = { id: 'f3', type: 'cylinder', operation: 'cut', placement: { origin: 'XY' }, u: 30, v: 15, diameter: 4, height: 8 };
const run = (session, features, options) => session.evaluate(resolveFeatures(features), options);

// The angles (about the axis at `center`) of the mesh vertices on a circle of `radius` at height `z`, sorted.
function rimAngles(mesh, center, radius, z) {
  const angles = new Set();
  for (let i = 0; i < mesh.vertices.length; i += 3) {
    const x = mesh.vertices[i] - center[0], y = mesh.vertices[i + 1] - center[1];
    if (Math.abs(mesh.vertices[i + 2] - z) > 1e-4) continue;
    const rho = Math.hypot(x, y);
    if (Math.abs(rho - radius) > 1e-4) continue;
    angles.add(Math.round(Math.atan2(y, x) * 1e6) / 1e6);
  }
  return [...angles].sort((a, b) => a - b);
}
// Largest gap between the true circle and the polygon through those angles: the sagitta of the widest segment.
function chordDeviation(angles, radius) {
  let widest = 0;
  for (let i = 0; i < angles.length; i++) {
    const next = i + 1 < angles.length ? angles[i + 1] : angles[0] + 2 * Math.PI;
    widest = Math.max(widest, next - angles[i]);
  }
  return radius * (1 - Math.cos(widest / 2));
}

test('the qualities are Fine (default), Standard and Draft, and Draft is the screen tessellation', () => {
  assert.deepEqual(EXPORT_QUALITIES.map(({ id, tolerance, angularTolerance }) => [id, tolerance, angularTolerance]), [['fine', 0.01, 0.1], ['standard', 0.05, 0.15], ['draft', 0.1, 0.2]]);
  const session = kernel.createDocumentEvaluator();
  try {
    const shown = run(session, [cylinder()]);
    const draft = run(session, [cylinder()], { export: quality(DRAFT) });
    assert.equal(draft.triangles.length, shown.triangles.length, 'Draft writes exactly the screen mesh');
    assert.deepEqual([...draft.vertices], [...shown.vertices]);
    assert.equal(draft.export.reused, 1);
  } finally { session.dispose(); }
});

test('a cylinder and a hole get more segments at Fine than at Draft, within the chosen chord tolerance of the true radius', () => {
  const session = kernel.createDocumentEvaluator();
  try {
    for (const [document, center, radius, z] of [[[cylinder()], [0, 0], 3, 10], [[plate, hole], [12, 15], 3, 8]]) {
      run(session, document);
      const counts = {};
      for (const level of [FINE, exportQuality('standard'), DRAFT]) {
        const mesh = run(session, document, { export: quality(level) });
        assert.equal(mesh.export.tolerance, level.tolerance);
        const angles = rimAngles(mesh, center, radius, z);
        assert.ok(angles.length >= 8, `${level.id}: ${angles.length} rim vertices`);
        counts[level.id] = angles.length;
        const deviation = chordDeviation(angles, radius);
        assert.ok(deviation <= level.tolerance + 1e-9, `${level.id}: ${deviation} mm from the true circle, tolerance ${level.tolerance}`);
      }
      assert.ok(counts.fine > counts.draft, `Fine ${counts.fine} segments vs Draft ${counts.draft}`);
      assert.ok(counts.fine >= counts.standard && counts.standard >= counts.draft, JSON.stringify(counts));
    }
  } finally { session.dispose(); }
});

test('an export changes nothing: the display mesh, the cached checkpoints and the next evaluations match a run that never exported', () => {
  const exporting = kernel.createDocumentEvaluator();
  const plain = kernel.createDocumentEvaluator();
  try {
    const first = [plate, hole];
    const shownBefore = run(exporting, first);
    equalMeshes(shownBefore, run(plain, first));
    const retained = exporting.retained();
    const fine = run(exporting, first, { export: quality(FINE) });
    assert.ok(fine.triangles.length > shownBefore.triangles.length, 'Fine has more triangles than the screen');
    assert.deepEqual(exporting.retained(), retained, 'no checkpoint was published or released');
    // The same document again is a cache hit and draws exactly what it drew before the export.
    equalMeshes(run(exporting, first), shownBefore);
    // A later step keeps the hole's faces (they are shared by the boolean result): their triangulation must still be the screen
    // tessellation, not the Fine one the export made.
    const second = [plate, hole, secondHole];
    equalMeshes(run(exporting, second), run(plain, second));
    equalMeshes(run(exporting, second), kernel.evaluateDocument(resolveFeatures(second)));
    // A preview of the next step after an export, then going back, behaves as without the export.
    const preview = [plate, hole, { ...secondHole, diameter: 5 }];
    equalMeshes(run(exporting, preview, { preview: true }), run(plain, preview, { preview: true }));
    equalMeshes(run(exporting, first), run(plain, first));
    assert.deepEqual(exporting.retained(), plain.retained());
    // Exporting a document that is not cached (the timeline rolled back) replays it without caching anything.
    const before = exporting.retained();
    const other = run(exporting, [plate, secondHole], { export: quality(FINE) });
    assert.ok(other.triangles.length > 0);
    assert.deepEqual(exporting.retained(), before);
    equalMeshes(run(exporting, first), run(plain, first));
  } finally { exporting.dispose(); plain.dispose(); }
});

function equalMeshes(actual, expected) {
  assert.equal(actual.triangles.length, expected.triangles.length, 'triangle count');
  assert.deepEqual([...actual.vertices], [...expected.vertices]);
  assert.deepEqual([...actual.triangles], [...expected.triangles]);
  assert.deepEqual(actual.faces, expected.faces);
  assert.deepEqual(actual.bodies, expected.bodies);
}

test('export faces keep their face index, every body stays in the summary, and `bodies` limits what is meshed', () => {
  const session = kernel.createDocumentEvaluator();
  const document = [plate, { ...cylinder({ id: 'f2', u: 80 }) }];
  try {
    const shown = run(session, document);
    const all = run(session, document, { export: quality(FINE) });
    assert.deepEqual(all.bodies.map((body) => body.id), ['f1', 'f2']);
    for (const body of ['f1', 'f2']) {
      const indices = (mesh) => [...new Set(mesh.faces.filter((face) => face.body === body).map((face) => face.index))].sort();
      assert.deepEqual(indices(all), indices(shown), `${body}: the same exact faces`);
    }
    const shownCenters = new Map(shown.faces.map((face) => [`${face.body}|${face.index}`, face.center]));
    for (const face of all.faces) assert.deepEqual(face.center, shownCenters.get(`${face.body}|${face.index}`));
    const one = run(session, document, { export: quality(FINE, { bodies: ['f2'] }) });
    assert.deepEqual(one.bodies.map((body) => body.id), ['f1', 'f2'], 'names keep their numbering');
    assert.deepEqual([...new Set(one.faces.map((face) => face.body))], ['f2'], 'only the chosen body is meshed');
    // Every exported solid is closed after welding.
    const { objects } = collectExportBodies(all);
    assert.ok(objects.every((object) => object.watertight), JSON.stringify(objects.map(({ id, openEdges, nonManifoldEdges }) => ({ id, openEdges, nonManifoldEdges }))));
  } finally { session.dispose(); }
});

test('a body already meshed finer (a modeled thread) keeps its finer mesh; an imported mesh is written as it is', () => {
  const session = kernel.createDocumentEvaluator();
  try {
    const base = cylinder({ height: 4 });
    const shownBase = run(session, [base]);
    const wall = shownBase.faces.find((face) => face.cylinder && !face.cylinder.internal);
    const thread = { ...defaultThread(wall.cylinder), id: 'f2', faces: [{ body: wall.body, center: wall.center }], modeled: true };
    const threaded = [base, thread];
    const shown = run(session, threaded);
    const draft = run(session, threaded, { export: quality(DRAFT) });
    assert.deepEqual(draft.export.finer, ['f1'], 'the thread keeps its own finer tolerance');
    assert.equal(draft.triangles.length, shown.triangles.length, 'Draft writes the finer thread mesh drawn on screen');
    const mesh = { id: 'f1', type: 'mesh', name: 'Triangle', vertices: [0, 0, 0, 10, 0, 0, 0, 10, 0], triangles: [0, 1, 2], groupAngle: 30 };
    const shownMesh = run(session, [mesh]);
    const exported = run(session, [mesh], { export: quality(FINE) });
    assert.deepEqual([...exported.vertices], [...shownMesh.vertices]);
    assert.deepEqual([...exported.triangles], [...shownMesh.triangles]);
    assert.equal(exported.bodies[0].kind, 'mesh');
  } finally { session.dispose(); }
});

test('an export refuses an unusable tolerance and reports the step that fails, like any evaluation', () => {
  const session = kernel.createDocumentEvaluator();
  try {
    assert.throws(() => run(session, [cylinder()], { export: { tolerance: 0, angularTolerance: 0.1 } }), /positive/);
    const failing = { ...plate, id: 'f1', operation: 'cut' };
    assert.throws(() => run(session, [failing, { ...cylinder({ id: 'f2' }) }], { export: quality(FINE) }), (error) => error.featureId === 'f1');
    assert.equal(run(session, [], { export: quality(FINE) }), null, 'an empty document has nothing to mesh');
  } finally { session.dispose(); }
});
