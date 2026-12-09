import assert from 'node:assert/strict';
import { before, test } from 'node:test';
import { readFile } from 'node:fs/promises';
import { makeBox, makeCompound, makeCylinder } from 'replicad';
import { initializeKernel, evaluateDocument, createDocumentEvaluator } from '../src/kernel.js';
import { resolveFeatures, validateFeature, featureEqual, describeFeature, featureName } from '../src/document.js';
import { splitFaceReference } from '../src/split.js';
import { createEditor } from '../src/editor.js';
import { timelinePlan, deletionImpact } from '../src/timeline.js';

before(async () => initializeKernel({ wasmBinary: await readFile(new URL(import.meta.resolve('replicad-opencascadejs/wasm'))) }));

// A 40 x 30 x 20 box standing on XY with its centre over the origin: the three origin planes all cut through it.
const centred = { id: 'f1', type: 'box', operation: 'new', placement: { origin: 'XY' }, u: -20, v: -15, length: 40, width: 30, height: 20 };
const corner = { ...centred, u: 0, v: 0 };
const run = (features) => evaluateDocument(resolveFeatures(features));
const split = (tool, rest = {}) => ({ id: 'f9', type: 'split', body: 'f1', tool, extend: true, ...rest });
const plane = (ref, rest = {}) => split({ kind: 'plane', ref }, rest);
const near = (a, b, tolerance = 1e-6) => assert.ok(Math.abs(a - b) <= tolerance * Math.max(1, Math.abs(b)), `${a} vs ${b}`);
const volumes = (mesh) => Object.fromEntries(mesh.bodies.map((body) => [body.id, body.volume]));
// Axis-aligned extent of one body, from the face records of the mesh.
const extent = (mesh, id) => {
  const faces = mesh.faces.filter((face) => face.body === id);
  return [0, 1, 2].map((axis) => [Math.min(...faces.map((face) => face.bounds.min[axis])), Math.max(...faces.map((face) => face.bounds.max[axis]))]);
};
const offsetPlane = (id, distance, support = { origin: 'XY' }) => ({ id, type: 'plane', method: 'offset', support, distance });
const faceOf = (mesh, body, predicate) => mesh.faces.find((face) => face.body === body && predicate(face));

test('an origin plane through the body splits it into two independent exact solids, original id first', () => {
  // The outward normals of the origin planes are +Z (XY), -Y (XZ) and +X (YZ); the piece behind the normal keeps the original id.
  for (const [name, axis, sign] of [['XY', 2, 1], ['XZ', 1, -1], ['YZ', 0, 1]]) {
    const mesh = run([{ ...centred, lift: -10 }, plane({ origin: name })]);
    assert.deepEqual(mesh.bodies.map((body) => body.id), ['f1', 'f1.2'], name);
    const [first, second] = mesh.bodies.map((body) => body.volume);
    near(first, 12000, 1e-9); near(second, 12000, 1e-9); near(mesh.volume, 24000, 1e-9);
    const back = extent(mesh, 'f1')[axis], front = extent(mesh, 'f1.2')[axis];
    if (sign > 0) { near(back[1], 0, 1e-9); near(front[0], 0, 1e-9); } else { near(back[0], 0, 1e-9); near(front[1], 0, 1e-9); }
  }
});
test('a construction plane offset from the body splits it unevenly and follows an edit of the plane', () => {
  const document = [centred, offsetPlane('f2', 8), plane({ construction: 'f2' }, { id: 'f3' })];
  const mesh = run(document);
  assert.deepEqual(volumes(mesh), { f1: 40 * 30 * 8, 'f1.2': 40 * 30 * 12 });
  near(extent(mesh, 'f1')[2][1], 8); near(extent(mesh, 'f1.2')[2][0], 8);
  const edited = run([centred, offsetPlane('f2', 15), plane({ construction: 'f2' }, { id: 'f3' })]);
  assert.deepEqual(volumes(edited), { f1: 40 * 30 * 15, 'f1.2': 40 * 30 * 5 });
});
test('a plane that misses, touches or only grazes the body is refused and names the problem', () => {
  const miss = [centred, offsetPlane('f2', 100), plane({ construction: 'f2' }, { id: 'f3' })];
  assert.throws(() => run(miss), /does not divide the body/);
  for (const distance of [0, 20]) assert.throws(() => run([centred, offsetPlane('f2', distance), plane({ construction: 'f2' }, { id: 'f3' })]), /does not divide the body: it misses it, or only touches its surface/, `tangent at ${distance}`);
  try { run(miss); } catch (error) { assert.equal(error.featureId, 'f3'); }
});
test('a flat face is extended to its infinite plane, with its true world frame, to split another body', () => {
  // A second box whose +x face lies at x = 10 splits the first one although the face is only 10 x 10.
  const other = { id: 'f2', type: 'box', operation: 'new', placement: { origin: 'XY' }, u: 10, v: 40, length: 10, width: 10, height: 10 };
  const mesh = run([centred, other]);
  const face = faceOf(mesh, 'f2', (item) => item.normal === '-x');
  const document = [centred, other, split(splitFaceReference(face) && { ...splitFaceReference(face), kind: 'face' }, { id: 'f3' })];
  const result = run(document);
  assert.deepEqual(Object.keys(volumes(result)).sort(), ['f1', 'f1.2', 'f2']);
  near(result.bodies.find((body) => body.id === 'f1').volume + result.bodies.find((body) => body.id === 'f1.2').volume, 24000, 1e-9);
  // The -x face points away from the second box, so the piece behind it (x > 10) keeps the id.
  near(extent(result, 'f1')[0][0], 10); near(extent(result, 'f1.2')[0][1], 10);
  // The finite face does not reach the first body at all: Extend off is refused, the body untouched.
  assert.throws(() => run([centred, other, split(splitFaceReference(face), { id: 'f3', extend: false })]), /does not divide the body/);
});
test('a finite flat face that covers the whole cross-section splits; one that does not is refused as a partial cut', () => {
  const sheet = { id: 'f2', type: 'box', operation: 'new', placement: { origin: 'XY' }, u: -30, v: -25, length: 60, width: 50, height: 1, lift: 9 };
  const mesh = run([centred, sheet]);
  const top = faceOf(mesh, 'f2', (face) => face.normal === '+z');
  const finite = run([centred, sheet, split(splitFaceReference(top), { id: 'f3', extend: false })]);
  // The sheet top at z = 10 cuts the body in half; the sheet (the tool body) stays.
  assert.deepEqual(volumes(finite), { f1: 12000, 'f1.2': 12000, f2: 3000 });
  const small = { ...sheet, u: -5, v: -5, length: 10, width: 10 };
  const smallTop = faceOf(run([centred, small]), 'f2', (face) => face.normal === '+z');
  assert.throws(() => run([centred, small, split(splitFaceReference(smallTop), { id: 'f3', extend: false })]), /only cuts part of the way through the body/);
  // The same small face with Extend on is the infinite plane z = 10 and splits.
  const extended = run([centred, small, split(splitFaceReference(smallTop), { id: 'f3', extend: true })]);
  near(extended.bodies.find((body) => body.id === 'f1').volume, 12000, 1e-9);
});
test('an axis tool needs its angle: the origin Z axis at 0 and 90 degrees splits along different planes', () => {
  const at = (angle) => run([{ ...centred, lift: 0 }, split({ kind: 'axis', axis: { axis: 'z' }, angle })]);
  const zero = at(0);
  // Angle 0 is the plane through the axis closest to horizontal: XZ, normal -Y, so the original id keeps the +Y half.
  near(extent(zero, 'f1')[1][0], 0, 1e-9); near(extent(zero, 'f1')[1][1], 15, 1e-9);
  near(extent(zero, 'f1.2')[1][0], -15, 1e-9); near(extent(zero, 'f1.2')[1][1], 0, 1e-9);
  near(extent(zero, 'f1')[0][0], -20, 1e-9); near(extent(zero, 'f1')[0][1], 20, 1e-9);
  // 90 degrees turns that plane right-handed about +Z to the YZ plane, normal +X: the original id keeps the -X half.
  const ninety = at(90);
  near(extent(ninety, 'f1')[0][0], -20, 1e-9); near(extent(ninety, 'f1')[0][1], 0, 1e-9);
  near(extent(ninety, 'f1.2')[0][0], 0, 1e-9); near(extent(ninety, 'f1.2')[0][1], 20, 1e-9);
  near(extent(ninety, 'f1')[1][1], 15, 1e-9);
  // 45 degrees runs along the diagonal and halves the volume; its two pieces are triangular prisms.
  const diagonal = at(45);
  near(diagonal.bodies[0].volume, 12000, 1e-9);
  assert.equal(describeFeature(split({ kind: 'axis', axis: { axis: 'z' }, angle: 45 })), 'Split · Axis Z at 45°');
});
test('an edge axis splits along the plane through the straight edge, whatever its direction', () => {
  // A tilted segment through the box centre, 0 degrees: the plane through it closest to horizontal.
  const segment = { segment: { a: [0, 0, 0], b: [10, 0, 10] } };
  const mesh = run([centred, split({ kind: 'axis', axis: segment, angle: 0 })]);
  assert.equal(mesh.bodies.length, 2);
  near(mesh.volume, 24000, 1e-9);
  assert.throws(() => run([centred, split({ kind: 'axis', axis: { segment: { a: [100, 100, 0], b: [100, 100, 10] } }, angle: 0 })]), /does not divide the body/);
});
test('a curved face tool splits exactly: nothing is flattened and the inner piece is the true cylinder', () => {
  const pin = { id: 'f2', type: 'cylinder', operation: 'new', placement: { origin: 'XY' }, u: 0, v: 0, diameter: 20, height: 40, lift: -10 };
  const mesh = run([centred, pin]);
  const wall = faceOf(mesh, 'f2', (face) => !face.plane);
  assert.ok(wall, 'the curved wall of the pin is a pickable face');
  const reference = splitFaceReference(wall);
  assert.equal(reference.planar, false);
  const result = run([centred, pin, split(reference, { id: 'f3', extend: false })]);
  assert.deepEqual(result.bodies.map((body) => body.id), ['f1', 'f1.2', 'f2']);
  near(result.bodies[1].volume, Math.PI * 100 * 20, 1e-9);
  near(result.bodies[0].volume, 24000 - Math.PI * 100 * 20, 1e-9);
  near(result.bodies[2].volume, Math.PI * 100 * 40, 1e-9);
  // Extending a curved face would need to flatten or invent surface: refused with the reason, nothing silently changed.
  assert.throws(() => run([centred, pin, split(reference, { id: 'f3', extend: true })]), /needs a flat face/);
  assert.equal(describeFeature(split(reference, { extend: false })), 'Split · Curved face');
});
test('a solid body can be the splitting tool and a surface body too; the tool bodies stay', () => {
  const pin = { id: 'f2', type: 'cylinder', operation: 'new', placement: { origin: 'XY' }, u: 0, v: 0, diameter: 20, height: 40, lift: -10 };
  const solid = run([centred, pin, split({ kind: 'body', body: 'f2' }, { id: 'f3' })]);
  assert.deepEqual(solid.bodies.map((body) => body.id), ['f1', 'f1.2', 'f2']);
  near(solid.bodies[1].volume, Math.PI * 100 * 20, 1e-9);
  // A sheet that cuts all the way through: an imported open surface body.
  const sheetShape = makeBox([-30, -25, 9.5], [30, 25, 9.6]);
  const faces = sheetShape.faces;
  const quilt = makeCompound([faces.find((face) => { const c = face.center; const z = c.z; c.delete(); return Math.abs(z - 9.6) < 1e-6; }).clone()]);
  const serialized = quilt.serialize();
  quilt.delete(); faces.forEach((face) => face.delete()); sheetShape.delete();
  const sheet = { id: 'f2', type: 'import', name: 'Sheet', geometry: [serialized], source: { format: 'STEP' } };
  const surface = run([centred, sheet, split({ kind: 'body', body: 'f2' }, { id: 'f3' })]);
  assert.deepEqual(surface.bodies.map((body) => body.id), ['f1', 'f1.2', 'f2']);
  assert.equal(surface.bodies.find((body) => body.id === 'f2').kind, 'surface');
  near(surface.bodies[0].volume, 40 * 30 * 19.6 - 0 + 0 - (40 * 30 * 19.6 - 40 * 30 * 9.6), 1e-9);
  assert.throws(() => run([centred, split({ kind: 'body', body: 'f1' })]), /cannot split itself/);
  // A body that holds the whole target inside it divides nothing.
  const wide = { ...pin, diameter: 200 };
  assert.throws(() => run([centred, wide, split({ kind: 'body', body: 'f2' }, { id: 'f3' })]), /does not divide the body/);
});
test('stale or missing references refuse atomically instead of splitting at a guess', () => {
  const pin = { id: 'f2', type: 'cylinder', operation: 'new', placement: { origin: 'XY' }, u: 0, v: 0, diameter: 20, height: 40, lift: -10 };
  const wall = splitFaceReference(faceOf(run([centred, pin]), 'f2', (face) => !face.plane));
  assert.throws(() => run([centred, pin, split({ ...wall, center: [99, 99, 99] }, { extend: false })]), /splitting face no longer exists/);
  assert.throws(() => run([centred, pin, split({ ...wall, body: 'gone' }, { extend: false })]), /no longer exists/);
  assert.throws(() => run([centred, split({ kind: 'plane', ref: { origin: 'XY' } }, { body: 'gone' })]), /no longer exists/);
  assert.throws(() => run([centred, plane({ construction: 'nope' })]), /no longer exists|refers to/);
});
test('a mesh body cannot be split or used as a tool', () => {
  const mesh = { id: 'f2', type: 'mesh', name: 'Triangle', vertices: [0, 0, 20, 10, 0, 20, 0, 10, 20], triangles: [0, 1, 2], groupAngle: 30 };
  assert.throws(() => run([centred, mesh, split({ kind: 'plane', ref: { origin: 'XY' } }, { body: 'f2' })]), /exact solid/);
  assert.throws(() => run([centred, mesh, split({ kind: 'body', body: 'f2' }, { id: 'f3' })]), /mesh body cannot be a splitting tool/);
});
test('split works after rigid moves and on bodies turned about arbitrary axes', () => {
  const move = { id: 'f2', type: 'move', bodies: ['f1'], t: [60, 12, 8], r: [20, 30, 40], pivot: [0, 0, 0] };
  // The world XY plane no longer passes through the moved body; a plane offset through its centre does, with the right volumes.
  const moved = run([centred, move]);
  assert.equal(moved.bodies.length, 1);
  const document = [centred, move, offsetPlane('f3', 8), plane({ construction: 'f3' }, { id: 'f4' })];
  const result = run(document);
  assert.equal(result.bodies.length, 2);
  near(result.volume, 24000, 1e-9);
  near(result.bodies[0].volume + result.bodies[1].volume, 24000, 1e-9);
  // A face of the turned body, used as a plane with its true world frame, cuts a second body that is not turned.
  const tilted = faceOf(moved, 'f1', (face) => face.plane && face.normal === 'free' && Math.abs(face.bounds.max[0] - face.bounds.min[0]) > 5);
  assert.ok(tilted, 'the turned body has a flat face with a free (non-axis) normal');
  const reference = splitFaceReference(tilted);
  const block = { id: 'f5', type: 'box', operation: 'new', placement: { origin: 'XY' }, u: 40, v: -20, length: 40, width: 50, height: 50 };
  const through = run([centred, move, block, split(reference, { id: 'f6', body: 'f5' })]);
  assert.ok(through.bodies.some((body) => body.id === 'f5.2'), 'the extended tilted face divides the block');
  near(through.bodies.filter((body) => body.id.startsWith('f5')).reduce((sum, body) => sum + body.volume, 0), 40 * 50 * 50, 1e-9);
  // Moved pieces split again: ids keep counting up without reuse.
  const again = run([{ ...centred, lift: -10 }, plane({ origin: 'YZ' }, { id: 'f2' }), plane({ origin: 'XZ' }, { id: 'f3' }), plane({ origin: 'XZ' }, { id: 'f4', body: 'f1.2' })]);
  assert.deepEqual(again.bodies.map((body) => body.id).sort(), ['f1', 'f1.2', 'f1.2.2', 'f1.3']);
  near(again.volume, 24000, 1e-9);
});
test('an imported solid splits like a modelled one', () => {
  const solid = makeBox([-20, -15, 0], [20, 15, 20]);
  const serialized = solid.serialize();
  solid.delete();
  const imported = { id: 'f1', type: 'import', name: 'Imported', geometry: [serialized], source: { format: 'STEP' } };
  const mesh = run([imported, plane({ origin: 'XZ' })]);
  assert.deepEqual(mesh.bodies.map((body) => body.id), ['f1', 'f1.2']);
  near(mesh.bodies[0].volume, 12000, 1e-9);
  near(mesh.volume, 24000, 1e-9);
});
test('split pieces are valid bodies for later features', () => {
  const document = [centred, plane({ origin: 'YZ' }), { id: 'f3', type: 'move', bodies: ['f1.2'], t: [50, 0, 0], r: [0, 0, 0], pivot: [0, 0, 0] }];
  const mesh = run(document);
  near(extent(mesh, 'f1.2')[0][0], 50);
  assert.throws(() => run([...document, { id: 'f4', type: 'combine', target: 'f1', tools: ['f1.2'], operation: 'join', keep: false }]), /connected solid/, 'moved apart, they no longer join');
  const rejoined = run([centred, plane({ origin: 'YZ' }, { id: 'f2' }), { id: 'f3', type: 'combine', target: 'f1', tools: ['f1.2'], operation: 'join', keep: false }]);
  assert.equal(rejoined.bodies.length, 1);
  near(rejoined.volume, 24000, 1e-9);
});
test('Split is a document edit: validation, equality, text, ordinal names, dependencies and rollback', async () => {
  const feature = plane({ origin: 'XZ' });
  assert.doesNotThrow(() => validateFeature(feature));
  for (const bad of [{ body: '' }, { tool: undefined }, { tool: { kind: 'plane', ref: { origin: 'AB' } } }, { tool: { kind: 'axis', axis: { axis: 'z' }, angle: NaN } },
    { tool: { kind: 'face', body: 'f2', index: -1, center: [0, 0, 0] } }, { tool: { kind: 'body', body: 'f1' } }, { extend: 'yes' }]) {
    assert.throws(() => validateFeature({ ...feature, ...bad }), Error, JSON.stringify(bad));
  }
  assert.equal(featureEqual(feature, structuredClone(feature)), true);
  for (const diff of [{ body: 'f2' }, { extend: false }, { tool: { kind: 'plane', ref: { origin: 'XY' } } }]) assert.equal(featureEqual(feature, { ...feature, ...diff }), false);
  assert.equal(describeFeature(feature), 'Split · XZ plane');
  assert.equal(describeFeature(plane({ construction: 'f2' })), 'Split · Construction plane');
  assert.equal(featureName([centred, feature], 'f9'), 'Split 1');
  assert.equal(resolveFeatures([centred, feature])[1].plane.axis, 'y');
  // Dependencies: the split needs its body, a construction-plane tool and a face tool's body.
  const document = [centred, offsetPlane('f2', 8), plane({ construction: 'f2' }, { id: 'f3' })];
  assert.deepEqual(deletionImpact(document, 1).dependents.map((item) => item.feature.id), ['f3']);
  assert.deepEqual(deletionImpact(document, 0).dependents.map((item) => item.feature.id), ['f3']);
  const states = timelinePlan([centred, plane({ construction: 'later' }), offsetPlane('later', 2)], 3).states;
  assert.equal(states[1].status, 'error');
  const evaluator = createDocumentEvaluator();
  const editor = createEditor({ evaluate: async (features) => evaluator.evaluate(features), cancel() {} });
  try {
    editor.begin(centred); await editor.apply(editor.state.draft);
    editor.begin(offsetPlane('x', 8)); await editor.apply(editor.state.draft);
    editor.begin(plane({ construction: 'f2' })); await editor.apply(editor.state.draft);
    assert.equal(editor.state.mesh.bodies.length, 2);
    await editor.setTimelinePosition(2); assert.equal(editor.state.mesh.bodies.length, 1);
    await editor.setTimelinePosition(3); assert.equal(editor.state.mesh.bodies.length, 2);
    await editor.setFeatureSuppressed(2, true); assert.equal(editor.state.mesh.bodies.length, 1);
    await editor.setFeatureSuppressed(2, false); assert.equal(editor.state.mesh.bodies.length, 2);
    await editor.deleteFeature(2); assert.equal(editor.state.mesh.bodies.length, 1);
  } finally { evaluator.dispose(); }
});
test('persistence: a serialised document replays to the same bodies, and edits upstream regenerate the split', () => {
  const document = [centred, offsetPlane('f2', 8), plane({ construction: 'f2' }, { id: 'f3' })];
  const saved = JSON.parse(JSON.stringify(document));
  assert.deepEqual(volumes(run(saved)), volumes(run(document)));
  const taller = [{ ...centred, height: 40 }, ...document.slice(1)];
  assert.deepEqual(volumes(run(taller)), { f1: 40 * 30 * 8, 'f1.2': 40 * 30 * 32 });
  // The cached evaluator reaches the same result after a refusal, and a refusal leaves its accepted model intact.
  const evaluator = createDocumentEvaluator();
  try {
    const first = evaluator.evaluate(resolveFeatures(document));
    assert.equal(first.bodies.length, 2);
    assert.throws(() => evaluator.evaluate(resolveFeatures([centred, offsetPlane('f2', 100), plane({ construction: 'f2' }, { id: 'f3' })])), /does not divide/);
    assert.deepEqual(volumes(evaluator.evaluate(resolveFeatures(document))), volumes(first));
  } finally { evaluator.dispose(); }
});
test('editor: commit, Undo/Redo, edit, cancel and a refused split keep the accepted model', async () => {
  const evaluator = createDocumentEvaluator();
  const editor = createEditor({ evaluate: async (features) => evaluator.evaluate(features), cancel() {} });
  try {
    editor.begin(centred); await editor.apply(editor.state.draft);
    const body = editor.state.features.length;
    assert.equal(body, 1);
    editor.begin(plane({ origin: 'XZ' }));
    assert.equal(await editor.preview(editor.state.draft), true);
    assert.equal(editor.state.features.length, 1, 'a preview is not history');
    assert.equal(editor.state.previewMesh.bodies.length, 2);
    editor.cancel();
    assert.equal(editor.state.mesh.bodies.length, 1);
    assert.equal(editor.state.draft, null);
    // A refused preview leaves the command open and the model alone.
    editor.begin(plane({ origin: 'XY' }));
    assert.equal(await editor.preview(editor.state.draft), false);
    assert.match(editor.state.error, /does not divide the body/);
    assert.equal(await editor.apply(editor.state.draft), false);
    assert.equal(editor.state.features.length, 1);
    assert.equal(editor.state.mesh.bodies.length, 1);
    editor.cancel();
    editor.begin(plane({ origin: 'XZ' }));
    assert.equal(await editor.apply(editor.state.draft), true);
    assert.equal(editor.state.mesh.bodies.length, 2);
    assert.equal(await editor.undo(), true); assert.equal(editor.state.mesh.bodies.length, 1);
    assert.equal(await editor.redo(), true); assert.equal(editor.state.mesh.bodies.length, 2);
    // Re-edit: move the tool to the YZ plane; the pieces change shape; cancelling the edit restores the previous result.
    editor.begin(null, 1);
    await editor.preview({ ...editor.state.draft, tool: { kind: 'plane', ref: { origin: 'YZ' } } });
    near(extent(editor.state.previewMesh, 'f1')[0][1], 0, 1e-9);
    editor.cancel();
    near(extent(editor.state.mesh, 'f1')[1][0], 0, 1e-9);
  } finally { evaluator.dispose(); }
});
test('a pending split preview that is cancelled never applies late', async () => {
  const evaluator = createDocumentEvaluator();
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  let slow = false;
  const editor = createEditor({ evaluate: async (features) => { if (slow) await gate; return evaluator.evaluate(features); }, cancel() {} });
  try {
    editor.begin(centred); await editor.apply(editor.state.draft);
    slow = true;
    editor.begin(plane({ origin: 'XZ' }));
    const pending = editor.preview(editor.state.draft);
    assert.equal(editor.state.previewPending, true);
    editor.cancel();
    release();
    assert.equal(await pending, false);
    assert.equal(editor.state.previewMesh, null);
    assert.equal(editor.state.mesh.bodies.length, 1);
    assert.equal(editor.state.features.length, 1);
  } finally { evaluator.dispose(); }
});

test("a symbolic edge axis follows the edge when the body is edited", () => {
  // The +z/-y edge runs along +X. Angle 0 is the top face and +90 is the front face, both tangent.
  // -45 degrees is the plane between those faces, so it enters the solid and follows the edge.
  const axis = { edge: { feature: "f1", faces: ["+z", "-y"] } };
  const cut = (box) => run([box, split({ kind: "axis", axis, angle: -45 }, { id: "f2" })]);
  const mesh = cut(centred);
  assert.equal(mesh.bodies.length, 2);
  near(mesh.volume, 24000, 1e-9);
  assert.ok(mesh.bodies.every((body) => body.volume > 100), "the plane through the edge cuts the body, it does not graze a face");
  const wider = cut({ ...centred, width: 50, v: -25 });
  near(wider.volume, 40 * 50 * 20, 1e-9);
  assert.equal(wider.bodies.length, 2);
  assert.notDeepEqual(volumes(mesh), volumes(wider));
});
test("a moved imported solid keeps its world placement under a plane and under one of its own faces", () => {
  const solid = makeBox([-20, -15, 0], [20, 15, 20]);
  const serialized = solid.serialize();
  solid.delete();
  const imported = { id: "f1", type: "import", name: "Imported", geometry: [serialized], source: { format: "STEP" } };
  const move = { id: "f2", type: "move", bodies: ["f1"], t: [60, 12, 8], r: [20, 30, 40], pivot: [0, 0, 0] };
  const moved = run([imported, move]);
  near(moved.volume, 24000, 1e-9);
  const result = run([imported, move, offsetPlane("f3", 8), plane({ construction: "f3" }, { id: "f4" })]);
  assert.equal(result.bodies.length, 2);
  near(result.bodies[0].volume + result.bodies[1].volume, 24000, 1e-9);
  const tilted = faceOf(moved, "f1", (face) => face.plane && face.normal === "free" && Math.abs(face.bounds.max[0] - face.bounds.min[0]) > 5);
  assert.ok(tilted, "the moved import has a flat face in its true world frame");
  const block = { id: "f5", type: "box", operation: "new", placement: { origin: "XY" }, u: 40, v: -20, length: 40, width: 50, height: 50 };
  const through = run([imported, move, block, split(splitFaceReference(tilted), { id: "f6", body: "f5" })]);
  assert.ok(through.bodies.some((body) => body.id === "f5.2"), "the extended world face of the moved import divides the block");
  near(through.bodies.filter((body) => body.id === "f5" || body.id.startsWith("f5.")).reduce((sum, body) => sum + body.volume, 0), 40 * 50 * 50, 1e-6);
});
test("a later shell addresses the new piece and leaves the other piece alone", () => {
  const shell = { id: "f3", type: "shell", body: "f1.2", faces: [], direction: "inside", insideThickness: 2, outsideThickness: 0, kind: "sharp", tangentChain: false };
  const mesh = run([{ ...centred, lift: -10 }, plane({ origin: "YZ" }, { id: "f2" }), shell]);
  near(mesh.bodies.find((body) => body.id === "f1").volume, 12000, 1e-6);
  near(mesh.bodies.find((body) => body.id === "f1.2").volume, 12000 - 16 * 26 * 16, 1e-4);
  assert.equal(mesh.bodies.length, 2);
});
test("a tangent or missing tool refuses, and the cached model stays the unsplit body", () => {
  const stock = { ...centred, lift: -10 };
  const touching = { id: "f2", type: "cylinder", operation: "new", placement: { origin: "XY" }, u: 30, v: 0, diameter: 20, height: 40, lift: -10 };
  const missing = { ...touching, u: 80 };
  assert.throws(() => run([stock, touching, split({ kind: "body", body: "f2" }, { id: "f3" })]), /does not divide the body/);
  assert.throws(() => run([stock, missing, split({ kind: "body", body: "f2" }, { id: "f3" })]), /does not divide the body/);
  const wall = faceOf(run([stock, missing]), "f2", (face) => !face.plane);
  assert.throws(() => run([stock, missing, split(splitFaceReference(wall), { id: "f3", extend: false })]), /does not divide the body/);
  const good = [stock, plane({ origin: "XZ" })];
  const session = createDocumentEvaluator();
  try {
    const first = session.evaluate(resolveFeatures(good));
    assert.equal(first.bodies.length, 2);
    assert.throws(() => session.evaluate(resolveFeatures([stock, touching, split({ kind: "body", body: "f2" }, { id: "f3" })])), /does not divide/);
    assert.deepEqual(volumes(session.evaluate(resolveFeatures(good))), volumes(first));
    structuredClone(first, { transfer: [first.vertices.buffer, first.normals.buffer, first.triangles.buffer] });
    assert.deepEqual(volumes(session.evaluate(resolveFeatures(good))), volumes(evaluateDocument(resolveFeatures(good))));
  } finally { session.dispose(); }
});
test("split checkpoints survive alternation, a refusal, and a second evaluator", () => {
  const a = createDocumentEvaluator();
  const b = createDocumentEvaluator();
  const xz = resolveFeatures([{ ...centred, lift: -10 }, plane({ origin: "XZ" })]);
  const yz = resolveFeatures([{ ...centred, lift: -10 }, plane({ origin: "YZ" })]);
  const miss = resolveFeatures([centred, offsetPlane("f2", 100), plane({ construction: "f2" }, { id: "f3" })]);
  const fresh = (features) => volumes(evaluateDocument(features));
  try {
    for (let step = 0; step < 4; step++) {
      assert.deepEqual(volumes(a.evaluate(xz)), fresh(xz));
      assert.deepEqual(volumes(b.evaluate(yz)), fresh(yz));
    }
    assert.throws(() => a.evaluate(miss), /does not divide/);
    assert.deepEqual(volumes(a.evaluate(xz)), fresh(xz));
    a.dispose();
    assert.deepEqual(volumes(b.evaluate(yz)), fresh(yz));
    assert.deepEqual(volumes(b.evaluate(xz)), fresh(xz));
  } finally { a.dispose(); b.dispose(); }
});
