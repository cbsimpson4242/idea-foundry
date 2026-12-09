// Exact OCCT behaviour of the completed Move/Copy and Align: copies with stable ids that follow their sources, reference-driven
// moves that follow upstream edits (and report a repairable error when a reference is gone), Align on real faces and edges, sketch
// moves carried into later extrudes, and the timeline/document rules around them.
import assert from 'node:assert/strict';
import { before, test } from 'node:test';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { evaluateDocument, initializeKernel } from '../src/kernel.js';
import { describeFeature, featureName, resolveFeatures, validateFeature } from '../src/document.js';
import { deletionImpact, timelinePlan } from '../src/timeline.js';
import { faceAxisRef, faceRefOf, vertexRef, edgeLineRef, midpointRef } from '../src/move-pick.js';
import { pointToPointMove, refGeometry, rotateMove } from '../src/move-refs.js';
import { alignMove } from '../src/align.js';
import { createEditor } from '../src/editor.js';
import { rectangle } from './sketch-fixtures.js';
import { applyMove } from '../src/move-math.js';

before(async () => initializeKernel({ wasmBinary: await readFile(fileURLToPath(import.meta.resolve('replicad-opencascadejs/wasm'))) }));

const run = (features) => evaluateDocument(resolveFeatures(features));
const box = (id, u = 0, v = 0, rest = {}) => ({ id, type: 'box', operation: 'new', placement: { origin: 'XY' }, u, v, length: 10, width: 10, height: 10, ...rest });
const near = (a, b, message, tolerance = 1e-6) => a.forEach((value, index) => assert.ok(Math.abs(value - b[index]) <= tolerance * Math.max(1, Math.abs(b[index])), `${message}: ${a} vs ${b}`));
function bounds(mesh, body) {
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (const face of mesh.faces.filter((item) => item.body === body)) for (let axis = 0; axis < 3; axis++) { min[axis] = Math.min(min[axis], face.bounds.min[axis]); max[axis] = Math.max(max[axis], face.bounds.max[axis]); }
  return [...min, ...max];
}
const same = (a, b) => a.every((value, axis) => Math.abs(value - b[axis]) < 1e-7);
const edgeWithEnd = (mesh, body, point) => mesh.selectionEdges.find((edge) => edge.body === body && (same(edge.a, point) || same(edge.b, point)));
const edgeBetween = (mesh, body, a, b) => mesh.selectionEdges.find((edge) => edge.body === body && ((same(edge.a, a) && same(edge.b, b)) || (same(edge.a, b) && same(edge.b, a))));
const faceAt = (mesh, body, center) => mesh.faces.find((face) => face.body === body && face.center && same(face.center, center));
const move = (id, bodies, rest) => ({ id, type: 'move', bodies, t: [0, 0, 0], r: [0, 0, 0], pivot: [0, 0, 0], ...rest });

test('the kernel exposes the exact topology Move and Align reference: edge indices, counts, starts and circles; face counts', () => {
  const mesh = run([box('f1'), { id: 'f2', type: 'cylinder', operation: 'new', placement: { origin: 'XY' }, u: 30, v: 0, diameter: 10, height: 10 }]);
  const edges = mesh.selectionEdges.filter((edge) => edge.body === 'f1');
  assert.equal(edges.length, 12);
  assert.ok(edges.every((edge) => edge.n === 12 && Number.isInteger(edge.index) && edge.line && typeof edge.sa === 'boolean'));
  assert.deepEqual([...new Set(edges.map((edge) => edge.index))].sort((a, b) => a - b), [...Array(12).keys()]);
  const rim = mesh.selectionEdges.find((edge) => edge.body === 'f2' && edge.circle);
  assert.ok(rim, 'a circular edge carries its circle');
  near([rim.circle.radius], [5], 'radius');
  near([rim.circle.center[0], rim.circle.center[1]], [30, 0], 'centre');
  assert.ok(mesh.faces.filter((face) => face.body === 'f1').every((face) => face.faceCount === 6));
});

test('Create Copy: the copy has a stable id, the source stays, and the copy follows upstream edits of the source', () => {
  const copy = move('f2', ['f1'], { t: [20, 0, 0], pivot: [5, 5, 5], copy: true });
  let mesh = run([box('f1'), copy]);
  assert.deepEqual(mesh.bodies.map((body) => body.id), ['f1', 'f2:copy:f1']);
  near(bounds(mesh, 'f1'), [0, 0, 0, 10, 10, 10], 'source unmoved');
  near(bounds(mesh, 'f2:copy:f1'), [20, 0, 0, 30, 10, 10], 'copy moved');
  mesh = run([box('f1', 0, 0, { length: 15 }), copy]);
  near(bounds(mesh, 'f2:copy:f1'), [20, 0, 0, 35, 10, 10], 'the copy follows a longer source');
  // A later Join on the copy works on it by id, and a rotated copy is exact.
  const turned = move('f2', ['f1'], { t: [0, 0, 0], r: [0, 0, 90], pivot: [0, 0, 0], copy: true });
  mesh = run([box('f1'), turned]);
  near(bounds(mesh, 'f2:copy:f1'), [-10, 0, 0, 0, 10, 10], 'quarter turn about Z through the origin');
  near([mesh.bodies.find((body) => body.id === 'f2:copy:f1').volume], [1000], 'same volume');
  // A second copy move makes its own ids.
  mesh = run([box('f1'), copy, move('f3', ['f1', 'f2:copy:f1'], { t: [0, 30, 0], copy: true })]);
  assert.deepEqual(mesh.bodies.map((body) => body.id), ['f1', 'f2:copy:f1', 'f3:copy:f1', 'f3:copy:f2:copy:f1']);
  near(bounds(mesh, 'f3:copy:f2:copy:f1'), [20, 30, 0, 30, 40, 10], 'copy of a copy');
});

test('the timeline: a step on a copy depends on the copy move; deleting the move offers its dependents', () => {
  const features = [box('f1'), move('f2', ['f1'], { t: [20, 0, 0], copy: true }), move('f3', ['f2:copy:f1'], { t: [0, 0, 5] })];
  const plan = timelinePlan(features, 3);
  assert.deepEqual(plan.states.map((item) => item.status), ['active', 'active', 'active']);
  assert.deepEqual(deletionImpact(features, 1).dependents.map((item) => item.feature.id), ['f3']);
  assert.equal(describeFeature(features[1]), 'Copy · 1 body · 20, 0, 0 mm · 0, 0, 0°');
  assert.equal(featureName(features, 'f3'), 'Move 2');
});

test('Point to Point from an exact vertex follows an upstream edit of the box', () => {
  const first = run([box('f1')]);
  const corner = edgeWithEnd(first, 'f1', [10, 10, 10]);
  const from = vertexRef(corner, [10, 10, 10]);
  const feature = move('f2', ['f1'], { moveType: 'point', from, to: { kind: 'origin' }, ...pointToPointMove([10, 10, 10], [0, 0, 0]) });
  validateFeature(feature);
  near(bounds(run([box('f1'), feature]), 'f1'), [-10, -10, -10, 0, 0, 0], 'the corner lands on the origin');
  // Twice as long: the same corner (same topology) is now at x = 20, and the move re-made from it still puts it on the origin.
  near(bounds(run([box('f1', 0, 0, { length: 20 }), feature]), 'f1'), [-20, -10, -10, 0, 0, 0], 'follows the corner');
});

test('Point to Position: a midpoint offset or put at an absolute position', () => {
  const first = run([box('f1')]);
  const top = edgeBetween(first, 'f1', [0, 0, 10], [10, 0, 10]);
  const from = midpointRef(top);
  near(from.at, [5, 0, 10], 'midpoint');
  const offset = move('f2', ['f1'], { moveType: 'position', from, position: [0, 0, 5], t: [0, 0, 5], pivot: [5, 0, 10] });
  near(bounds(run([box('f1'), offset]), 'f1'), [0, 0, 5, 10, 10, 15], 'offset');
  const absolute = { ...offset, position: [0, 0, 0], positionMode: 'absolute', t: [-5, 0, -10] };
  near(bounds(run([box('f1'), absolute]), 'f1'), [-5, 0, -10, 5, 10, 0], 'absolute');
});

test('Rotate about an exact edge, and about a circular edge\'s axis', () => {
  const first = run([box('f1')]);
  const upright = edgeBetween(first, 'f1', [10, 0, 0], [10, 0, 10]);
  const axis = edgeLineRef(upright);
  const feature = move('f2', ['f1'], { moveType: 'rotate', axis, angle: 90, ...rotateMove(refGeometry(axis), 90) });
  const turned = bounds(run([box('f1'), feature]), 'f1');
  // About the vertical edge at x = 10, y = 0, in the sense of the edge (start to end): the kernel turns the box exactly as the
  // stored transform says, and the box swings a quarter turn about that edge.
  const corners = [0, 10].flatMap((x) => [0, 10].flatMap((y) => [0, 10].map((z) => applyMove(feature, [x, y, z]))));
  near(turned, [0, 1, 2].map((axis) => Math.min(...corners.map((c) => c[axis]))).concat([0, 1, 2].map((axis) => Math.max(...corners.map((c) => c[axis])))), 'kernel = stored transform');
  const sense = Math.sign(refGeometry(axis).dir[2]);
  near(turned, sense > 0 ? [0, -10, 0, 10, 0, 10] : [10, 0, 0, 20, 10, 10], 'a quarter turn about the edge');
  const withCylinder = [{ id: 'f1', type: 'cylinder', operation: 'new', placement: { origin: 'XY' }, u: 50, v: 0, diameter: 10, height: 10 }, box('f2')];
  const mesh = run(withCylinder);
  const rim = mesh.selectionEdges.find((edge) => edge.body === 'f1' && edge.circle);
  const circleAxis = edgeLineRef(rim);
  const spin = move('f3', ['f2'], { moveType: 'rotate', axis: circleAxis, angle: 180, ...rotateMove(refGeometry(circleAxis), 180) });
  near(bounds(run([...withCylinder, spin]), 'f2'), [90, -10, 0, 100, 0, 10], 'a half turn about the cylinder axis at x = 50');
});

test('a reference that disappears is a repairable error on that step, never a guess', () => {
  const first = run([box('f1')]);
  const corner = edgeWithEnd(first, 'f1', [10, 10, 10]);
  const from = vertexRef(corner, [10, 10, 10]);
  const feature = move('f2', ['f1'], { moveType: 'point', from, to: { kind: 'origin' }, t: [-10, -10, -10], pivot: [10, 10, 10] });
  // Picked on a body with 13 edges and no longer where it was: the topology changed, so the step fails and names the reference.
  assert.throws(() => run([box('f1'), { ...feature, from: { ...from, at: [99, 99, 99], n: 13 } }]), (error) => error.featureId === 'f2' && /no longer exists/.test(error.message));
  // An index past the body's edges fails the same way.
  assert.throws(() => run([box('f1'), { ...feature, from: { ...from, edge: 40, n: 41 } }]), /no longer exists/);
  // Same topology (12 edges): followed by index even though it moved.
  assert.doesNotThrow(() => run([box('f1'), { ...feature, from: { ...from, at: [99, 99, 99] } }]));
});

test('Align face to face and edge to edge on real bodies; the To body may not move', () => {
  const features = [box('f1'), box('f2', 30, 0)];
  const mesh = run(features);
  const top = faceRefOf(mesh, faceAt(mesh, 'f1', [5, 5, 10]));
  const side = faceRefOf(mesh, faceAt(mesh, 'f2', [30, 5, 5]));
  const align = { from: top, to: side };
  const feature = move('f3', ['f1'], { ...alignMove(refGeometry(top), refGeometry(side), {}), align });
  validateFeature(feature);
  const aligned = run([...features, feature]);
  near(bounds(aligned, 'f1'), [20, 0, 0, 30, 10, 10], 'A against B\'s left face');
  near(bounds(aligned, 'f2'), [30, 0, 0, 40, 10, 10], 'B stays');
  assert.equal(featureName([...features, feature], 'f3'), 'Align 1');
  assert.match(describeFeature(feature), /^Align · 1 body/);
  // Upstream: B moves 5 mm further; the Align follows its face (same topology).
  const later = run([box('f1'), box('f2', 35, 0), feature]);
  near(bounds(later, 'f1'), [25, 0, 0, 35, 10, 10], 'the Align re-resolved B\'s face');
  // Edge to edge.
  const fromEdge = edgeLineRef(edgeBetween(mesh, 'f1', [0, 0, 10], [10, 0, 10]));
  const toEdge = edgeLineRef(edgeBetween(mesh, 'f2', [30, 0, 0], [30, 10, 0]));
  const edgeAlign = move('f3', ['f1'], { ...alignMove(refGeometry(fromEdge), refGeometry(toEdge), {}), align: { from: fromEdge, to: toEdge } });
  const byEdge = run([...features, edgeAlign]);
  const b = bounds(byEdge, 'f1');
  near([b[3] - b[0], b[4] - b[1], b[5] - b[2]].sort((x, y) => x - y), [10, 10, 10], 'still a 10 mm cube');
  assert.throws(() => run([...features, { ...feature, align: { from: top, to: { ...side, body: 'f1' } } }]), /To geometry is on a body that moves/);
});

test('Align a hole wall onto a tilted rod side (two face axes): the hole axis becomes the rod axis, only the plate moves, and it follows upstream edits', () => {
  const unit3 = (a) => a.map((value) => value / Math.hypot(...a));
  const cross3 = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const dir = unit3([0.3, -0.5, 0.81]);
  const right = unit3(cross3([0, 0, 1], dir));
  const up = cross3(dir, right);
  const dot3 = (a, b) => a.reduce((sum, value, i) => sum + value * b[i], 0);
  // A free plane's origin is the world origin projected onto it; the rod's base point is placed through u and v.
  const plate = { id: 'f1', type: 'box', operation: 'new', placement: { origin: 'XY' }, u: 0, v: 0, length: 60, width: 40, height: 7 };
  const hole = { id: 'f2', type: 'cylinder', operation: 'cut', placement: { origin: 'XY' }, u: 21.7, v: 13.3, diameter: 9.6, height: 9, lift: -1 };
  const rod = (base) => ({ id: 'f3', type: 'cylinder', operation: 'new', placement: { frame: { origin: dir.map((value) => value * dot3(base, dir)), right, up } }, u: dot3(base, right), v: dot3(base, up), diameter: 9.6, height: 45 });
  const features = [plate, hole, rod([95, 30, 5])];
  const mesh = run(features);
  const wallOf = (result, body) => result.faces.find((face) => face.body === body && face.axis?.kind === 'cylinder');
  const from = faceAxisRef(mesh, wallOf(mesh, 'f1'));
  const to = faceAxisRef(mesh, wallOf(mesh, 'f3'));
  assert.ok(from && to, 'the hole wall and the rod side are cylindrical faces with an axis');
  near(from.at.point, [21.7, 13.3, 3.5], 'the hole axis point is mid-plate');
  const onRod = (point, line) => Math.hypot(...cross3(point.map((value, i) => value - line.point[i]), line.dir));
  const feature = move('f4', ['f1'], { ...alignMove(refGeometry(from), refGeometry(to), {}), align: { from, to } });
  validateFeature(feature);
  const rodBefore = bounds(mesh, 'f3');
  const check = (result, label) => {
    const wall = faceAxisRef(result, wallOf(result, 'f1'));
    const rodAxis = refGeometry(faceAxisRef(result, wallOf(result, 'f3')));
    assert.ok(onRod(wall.at.point, rodAxis) < 1e-6, `${label}: the hole centre is on the rod axis`);
    assert.ok(Math.hypot(...cross3(unit3(wall.at.dir), rodAxis.dir)) < 1e-6, `${label}: the hole axis runs along the rod axis`);
    near(wall.at.point, rodAxis.point, `${label}: the hole sits at the middle of the rod`, 1e-6);
  };
  const aligned = run([...features, feature]);
  check(aligned, 'aligned');
  near(bounds(aligned, 'f3'), rodBefore, 'the rod stays');
  // Upstream: the rod moves (same topology); the Align re-resolves both face axes on rebuild.
  const later = run([plate, hole, rod([101.3, 24.6, 9.2]), feature]);
  check(later, 'after the rod moved');
  // The rim edges (circle axes) still seat rim on rim.
  const rimOf = (body) => mesh.selectionEdges.find((edge) => edge.body === body && edge.circle);
  const byRim = move('f4', ['f1'], { ...alignMove(refGeometry(edgeLineRef(rimOf('f1'))), refGeometry(edgeLineRef(rimOf('f3'))), {}), align: { from: edgeLineRef(rimOf('f1')), to: edgeLineRef(rimOf('f3')) } });
  const rims = run([...features, byRim]);
  const holeRims = rims.selectionEdges.filter((edge) => edge.body === 'f1' && edge.circle);
  assert.ok(holeRims.length >= 2 && holeRims.every((edge) => Math.hypot(...cross3(edge.circle.axis, dir)) < 1e-6), 'the hole rims now run round the rod axis');
  assert.ok(rims.selectionEdges.some((edge) => edge.body === 'f3' && edge.circle && holeRims.some((other) => near3(edge.circle.center, other.circle.center))), 'rim on rim');
});
const near3 = (a, b) => a.every((value, i) => Math.abs(value - b[i]) < 1e-6);

test('a Move of a whole sketch carries it into the extrude after it; steps before the move still see it where it was', () => {
  const sketch = { ...rectangle(10, 10, { id: 'f1' }) };
  const shifted = move('f2', [], { sketches: ['f1'], t: [0, 0, 5] });
  validateFeature(shifted);
  const extrude = { id: 'f3', type: 'profile-extrude', sketch: 'f1', profiles: ['e1+e2+e3+e4'], operation: 'new', distance: 10 };
  const before = { ...extrude, id: 'f0' };
  near(bounds(run([sketch, extrude]), 'f3'), [0, 0, 0, 10, 10, 10], 'unmoved');
  near(bounds(run([sketch, shifted, extrude]), 'f3'), [0, 0, 5, 10, 10, 15], 'the extrude after the move uses the moved sketch');
  const both = run([sketch, before, shifted, extrude]);
  near(bounds(both, 'f0'), [0, 0, 0, 10, 10, 10], 'the extrude before the move does not');
  near(bounds(both, 'f3'), [0, 0, 5, 10, 10, 15], 'the one after does');
  const turned = move('f2', [], { sketches: ['f1'], r: [90, 0, 0], pivot: [0, 0, 0] });
  near(bounds(run([sketch, turned, extrude]), 'f3'), [0, -10, 0, 10, 0, 10], 'a sketch turned onto XZ extrudes along -Y');
  assert.match(describeFeature(shifted), /^Move · 1 sketch/);
  assert.deepEqual(deletionImpact([sketch, shifted, extrude], 0).dependents.map((item) => item.feature.id), ['f2', 'f3']);
  assert.throws(() => resolveFeatures([{ ...sketch, projections: [{ id: 'k1' }] }, shifted]), /projected/);
});

test('Undo restores a copy move and Redo brings it back in one step', async () => {
  const kernel = { evaluate: async (features) => evaluateDocument(features), cancel: () => {} };
  const editor = createEditor(kernel);
  editor.begin(box('x'));
  await editor.apply({ ...box(editor.state.draft.id) });
  editor.begin(move('x', ['f1'], { t: [20, 0, 0], copy: true }));
  await editor.apply({ ...move(editor.state.draft.id, ['f1'], { t: [0, 0, 0], copy: true }) });
  assert.equal(editor.state.mesh.bodies.length, 2, 'an identity copy still makes a coincident copy (Fusion allows it)');
  await editor.undo();
  assert.equal(editor.state.mesh.bodies.length, 1);
  await editor.redo();
  assert.deepEqual(editor.state.mesh.bodies.map((body) => body.id), ['f1', 'f2:copy:f1']);
});
