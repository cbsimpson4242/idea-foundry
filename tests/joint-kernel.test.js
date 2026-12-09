// Exact OCCT behaviour of Assemble: joints position whole components on real faces and edges, chains follow, a loop is accepted only
// when it already closes, references re-resolve after upstream edits, a lost reference is a repairable error, grounding re-anchors
// without moving anything, joint origins, rigid groups and as-built joints, and project files (version 12, and older files unchanged).
import assert from 'node:assert/strict';
import { before, test } from 'node:test';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { evaluateDocument, initializeKernel } from '../src/kernel.js';
import { resolveFeatures, describeFeature, featureName } from '../src/document.js';
import { timelinePlan, deletionImpact } from '../src/timeline.js';
import { faceCenterRef, faceRefOf, centerRef, edgeLineRef } from '../src/move-pick.js';
import { groundPlan } from '../src/joint-graph.js';
import { parseProject, projectVersionFor, serializeProject } from '../src/project.js';
import { createEditor } from '../src/editor.js';
import * as jointMathForTest from '../src/joint-math.js';

before(async () => initializeKernel({ wasmBinary: await readFile(fileURLToPath(import.meta.resolve('replicad-opencascadejs/wasm'))) }));

const run = (features) => evaluateDocument(resolveFeatures(features));
const box = (id, u, v, length, width, height, rest = {}) => ({ id, type: 'box', operation: 'new', placement: { origin: 'XY' }, u, v, length, width, height, ...rest });
const near = (a, b, message, tolerance = 1e-6) => a.forEach((value, index) => assert.ok(Math.abs(value - b[index]) <= tolerance * Math.max(1, Math.abs(b[index])), `${message}: ${JSON.stringify(a)} vs ${JSON.stringify(b)}`));
function bounds(mesh, body) {
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (const face of mesh.faces.filter((item) => item.body === body)) for (let axis = 0; axis < 3; axis++) { min[axis] = Math.min(min[axis], face.bounds.min[axis]); max[axis] = Math.max(max[axis], face.bounds.max[axis]); }
  return [...min, ...max];
}
const size = (b) => [b[3] - b[0], b[4] - b[1], b[5] - b[2]];
const same = (a, b) => a.every((value, axis) => Math.abs(value - b[axis]) < 1e-6);
const faceAt = (mesh, body, center) => mesh.faces.find((face) => face.body === body && face.center && same(face.center, center));
// A face-centre snap with Z along the face normal (what a click on a flat face gives).
const faceSnap = (mesh, body, center) => { const face = faceAt(mesh, body, center); assert.ok(face, `face at ${center}`); return { kind: 'snap', point: faceCenterRef(mesh, face), axis: faceRefOf(mesh, face) }; };
const joint = (id, motion, origin1, origin2, rest = {}) => ({ id, type: 'joint', motion, components: ['a', 'b'], bodies: ['f1', 'f2'], bodies1: ['f1'], origin1, origin2, ...rest });

// A: 30 x 20 x 10 at the origin. B: 20 x 20 x 10 at x = 50.
const A = box('f1', 0, 0, 30, 20, 10);
const B = box('f2', 50, 0, 20, 20, 10);
let baseMesh = null;
const base = () => (baseMesh ??= run([A, B]));
const aBottom = () => faceSnap(base(), 'f1', [15, 10, 0]);
const bTop = () => faceSnap(base(), 'f2', [60, 10, 10]);

test('Rigid: the bottom of A lands on the top of B, faces mated, square to it, volume kept', () => {
  const mesh = run([A, B, joint('f3', 'rigid', aBottom(), bTop())]);
  const b = bounds(mesh, 'f1');
  near([b[2], b[5]], [10, 20], 'A stands on B');
  near([(b[0] + b[3]) / 2, (b[1] + b[4]) / 2], [60, 10], 'centred on B');
  const s = size(b).slice(0, 2).sort((x, y) => x - y);
  near(s, [20, 30], 'A stays square to B (only quarter turns)');
  near([mesh.bodies.find((body) => body.id === 'f1').volume], [6000], 'volume');
  near(bounds(mesh, 'f2'), [50, 0, 0, 70, 20, 10], 'B stays');
  const report = mesh.assembly.joints.find((item) => item.id === 'f3');
  near(report.frame.origin, [60, 10, 10], 'joint glyph at the joint');
  assert.equal(report.loop, false);
  assert.equal(featureName([A, B, joint('f3', 'rigid', aBottom(), bTop())], 'f3'), 'Joint 1');
  assert.match(describeFeature(joint('f3', 'revolute', aBottom(), bTop(), { drive: { rotate: 90 } })), /Joint · Revolute · 90°/);
  // Flip: A turns over (Z the same way) and sits inside B's top, below it.
  const flipped = bounds(run([A, B, joint('f3', 'rigid', aBottom(), bTop(), { flip: true })]), 'f1');
  near([flipped[2], flipped[5]], [0, 10], 'flipped A hangs down from the top face');
  // Offset Z 5: lifted.
  const lifted = bounds(run([A, B, joint('f3', 'rigid', aBottom(), bTop(), { offset: [0, 0, 5] })]), 'f1');
  near([lifted[2]], [15], 'Offset Z lifts A');
});

test('Revolute and Slider drive values move A about and along the joint; the motion is exact', () => {
  const r0 = bounds(run([A, B, joint('f3', 'revolute', aBottom(), bTop())]), 'f1');
  const r90 = bounds(run([A, B, joint('f3', 'revolute', aBottom(), bTop(), { drive: { rotate: 90 } })]), 'f1');
  near(size(r90).slice(0, 2), size(r0).slice(0, 2).reverse(), 'a quarter turn swaps the footprint');
  near([(r90[0] + r90[3]) / 2, (r90[1] + r90[4]) / 2, r90[2]], [60, 10, 10], 'about the joint axis');
  const s = bounds(run([A, B, joint('f3', 'slider', aBottom(), bTop(), { drive: { slide: 7 } })]), 'f1');
  near([s[2]], [17], 'slides 7 mm along Z');
  const sx = bounds(run([A, B, joint('f3', 'slider', aBottom(), bTop(), { axis: 'x', drive: { slide: 7 } })]), 'f1');
  near([sx[2]], [10], 'slide along X stays on the face');
  assert.ok(Math.abs((sx[0] + sx[3]) / 2 - 60) + Math.abs((sx[1] + sx[4]) / 2 - 10) > 6.9, 'and moves sideways by 7');
});

test('a chain follows: C jointed to A follows when A is driven, whichever order the joints were made', () => {
  const C = box('f4', 0, 40, 4, 4, 4);
  const cBottom = () => faceSnap(run([A, B, C]), 'f4', [2, 42, 0]);
  // J1: A onto B (revolute); J2: C onto the top of A as it is after J1.
  const j1 = (rotate) => joint('f3', 'revolute', aBottom(), bTop(), { drive: { rotate } });
  const meshAfterJ1 = run([A, B, C, j1(0)]);
  const aTop = faceAt(meshAfterJ1, 'f1', [60, 10, 20]) ? faceSnap(meshAfterJ1, 'f1', [60, 10, 20]) : null;
  assert.ok(aTop, 'A top face after J1');
  const j2 = { id: 'f5', type: 'joint', motion: 'rigid', components: ['c', 'a'], bodies: ['f4', 'f1'], bodies1: ['f4'], origin1: cBottom(), origin2: aTop };
  let mesh = run([A, B, C, j1(0), j2]);
  let c = bounds(mesh, 'f4');
  near([(c[0] + c[3]) / 2, (c[1] + c[4]) / 2, c[2]], [60, 10, 20], 'C on top of A');
  mesh = run([A, B, C, j1(90), j2]);
  c = bounds(mesh, 'f4');
  near([(c[0] + c[3]) / 2, (c[1] + c[4]) / 2, c[2]], [60, 10, 20], 'C stays on the axis');
  // Put C off-axis (Offset X 10): driving J1 swings C round with A.
  const j2off = { ...j2, offset: [10, 0, 0] };
  const at0 = bounds(run([A, B, C, j1(0), j2off]), 'f4');
  const at90 = bounds(run([A, B, C, j1(90), j2off]), 'f4');
  const centre = (b) => [(b[0] + b[3]) / 2 - 60, (b[1] + b[4]) / 2 - 10];
  near([Math.hypot(...centre(at0))], [10], 'C is 10 off the axis');
  near([Math.hypot(...centre(at90))], [10], 'and stays 10 off it');
  near([centre(at0)[0] * centre(at90)[0] + centre(at0)[1] * centre(at90)[1]], [0], 'a quarter turn round the axis', 1e-5);
  // The other order: C onto A first, then A (carrying C) onto B.
  const jc = { ...j2, id: 'f3', origin2: faceSnap(run([A, B, C]), 'f1', [15, 10, 10]), offset: [10, 0, 0] };
  const ja = (rotate) => ({ ...joint('f5', 'revolute', aBottom(), bTop()), drive: { rotate } });
  const first = run([A, B, C, jc, ja(0)]);
  const second = run([A, B, C, jc, ja(90)]);
  near([bounds(first, 'f4')[2], bounds(second, 'f4')[2]], [20, 20], 'C rides on A');
  near([Math.hypot(...centre(bounds(second, 'f4')))], [10], 'carried round the axis with A');
});

test('a closed loop is accepted when it already closes and refused, naming the joint, when it does not', () => {
  // A on B (rigid), then a second rigid joint between the same two faces: already satisfied.
  const j1 = joint('f3', 'rigid', aBottom(), bTop());
  const after = run([A, B, j1]);
  const again = { ...joint('f4', 'rigid', faceSnap(after, 'f1', [60, 10, 10]), faceSnap(after, 'f2', [60, 10, 10])) };
  const mesh = run([A, B, j1, again]);
  assert.equal(mesh.assembly.joints.find((item) => item.id === 'f4').loop, true);
  near(bounds(mesh, 'f1'), bounds(after, 'f1'), 'the satisfied loop moves nothing');
  // Offset the closing joint: it would need A elsewhere: refused with the joint's id.
  assert.throws(() => run([A, B, j1, { ...again, offset: [0, 0, 3] }]), (error) => error.featureId === 'f4' && /closes a loop/.test(error.message));
  // In the timeline the closing joint becomes an error step and the rest of the model is kept (never half-applied).
  const editorPlan = timelinePlan([A, B, j1, { ...again, offset: [0, 0, 3] }], 4, new Map([['f4', 'This joint closes a loop']]));
  assert.equal(editorPlan.states[3].status, 'error');
  assert.equal(editorPlan.states[2].status, 'active');
});

test('the joint follows an upstream edit of the face it references; a lost reference is a repairable error', () => {
  const taller = run([A, box('f2', 50, 0, 20, 20, 25), joint('f3', 'rigid', aBottom(), bTop())]);
  near([bounds(taller, 'f1')[2]], [25], 'A follows the raised top of B');
  // B deleted: the joint names the missing body; deleting B lists the joint as a dependent.
  const features = [A, B, joint('f3', 'rigid', aBottom(), bTop())];
  const plan = timelinePlan([A, features[2]], 2);
  assert.equal(plan.states[1].status, 'error');
  assert.match(plan.states[1].error, /f2/);
  assert.deepEqual(deletionImpact(features, 1).dependents.map((item) => item.feature.id), ['f3']);
  // A face index that no longer exists (B becomes a cylinder with three faces): an error that asks for a new pick.
  assert.throws(() => run([A, { id: 'f2', type: 'cylinder', operation: 'new', placement: { origin: 'XY' }, u: 60, v: 10, diameter: 20, height: 10 }, features[2]]), /no longer exists|Edit the step/);
});

test('grounding re-anchors a joint so nothing moves, and then the other side follows a drive', () => {
  const j = (rest) => joint('f3', 'revolute', aBottom(), bTop(), rest);
  const before = run([A, B, j({ drive: { rotate: 30 } })]);
  const features = [A, B, j({ drive: { rotate: 30 } })];
  const report = before.assembly.joints[0];
  const plan = groundPlan(features, ['f1'], { applied: (id, side) => (id === 'f3' ? report.applied[side] : null) });
  assert.equal(plan.flips.length, 1);
  const flipped = j({ drive: { rotate: 30 }, moves: 2, anchor: plan.flips[0].anchor });
  const after = run([A, B, flipped]);
  near(bounds(after, 'f1'), bounds(before, 'f1'), 'A where it was', 1e-5);
  near(bounds(after, 'f2'), bounds(before, 'f2'), 'B where it was', 1e-5);
  // Driving now keeps A (grounded) and turns B about the joint.
  const driven = run([A, B, { ...flipped, drive: { rotate: 120 } }]);
  near(bounds(driven, 'f1'), bounds(before, 'f1'), 'grounded A does not move', 1e-5);
  near(size(bounds(driven, 'f2')), [20, 20, 10], 'B turned (square, so same size)');
  const b2 = bounds(driven, 'f2');
  near([(b2[0] + b2[3]) / 2, (b2[1] + b2[4]) / 2, b2[5]], [60, 10, 10], 'B turned about the joint axis under grounded A', 1e-5);
  near(driven.assembly.joints[0].frame.origin, [60, 10, 10], 'the joint stays where A is');
  // A new joint with its first component grounded moves the second: B comes to A.
  const moved = run([A, B, joint('f3', 'rigid', aBottom(), bTop(), { moves: 2 })]);
  near(bounds(moved, 'f1'), [0, 0, 0, 30, 20, 10], 'A stays');
  near([bounds(moved, 'f2')[5]], [0], 'B goes under A, top to bottom');
});

test('as-built joints keep the parts in place and turn them about their origin; rigid groups move together', () => {
  // B sits on A already; an as-built revolute about the top face centre of A.
  const Bstack = box('f2', 5, 5, 10, 10, 6, { lift: 10 });
  const scene = run([A, Bstack]);
  const origin = faceSnap(scene, 'f1', [15, 10, 10]);
  const asBuilt = (rotate) => ({ id: 'f3', type: 'joint', asBuilt: true, motion: 'revolute', components: ['b', 'a'], bodies: ['f2', 'f1'], bodies1: ['f2'], origin, drive: { rotate } });
  near(bounds(run([A, Bstack, asBuilt(0)]), 'f2'), bounds(scene, 'f2'), 'no move at zero');
  const turned = bounds(run([A, Bstack, asBuilt(90)]), 'f2');
  near(size(turned), [10, 10, 6], 'turned in place');
  near([(turned[0] + turned[3]) / 2, (turned[1] + turned[4]) / 2], [15, 5], 'B centre (10,10) turns 90° about (15,10)', 1e-5);
  // A rigid group of B and C: a later joint of C carries B too.
  const C = box('f4', 0, 40, 4, 4, 4);
  const cBottom = faceSnap(run([A, Bstack, C]), 'f4', [2, 42, 0]);
  const group = { id: 'f5', type: 'rigid-group', components: ['b', 'c'], bodies: ['f2', 'f4'], members: [{ component: 'b', bodies: ['f2'] }, { component: 'c', bodies: ['f4'] }] };
  const onTop = { id: 'f6', type: 'joint', motion: 'rigid', components: ['c', 'x'], bodies: ['f4'], bodies1: ['f4'], origin1: cBottom, origin2: { kind: 'snap', point: { kind: 'origin' } }, offset: [0, 0, 100] };
  const mesh = run([A, Bstack, C, group, onTop]);
  near([bounds(mesh, 'f4')[2]], [100], 'C goes to 100 above the origin');
  near([bounds(mesh, 'f2')[2] - bounds(scene, 'f2')[2]], [bounds(mesh, 'f4')[2] - 0], 'B is carried with C');
  near([bounds(mesh, 'f1')[2]], [0], 'A (not in the group) stays');
});

test('a Joint Origin (offset, angle, between two faces) is a stored origin a joint can use', () => {
  const C = box('f4', 0, 40, 4, 4, 4);
  const scene = run([A, B, C]);
  const jo = { id: 'f5', type: 'joint-origin', origin: faceSnap(scene, 'f2', [60, 10, 10]), offset: [0, 0, 2] };
  const j = { id: 'f6', type: 'joint', motion: 'rigid', components: ['c', 'b'], bodies: ['f4', 'f2'], bodies1: ['f4'], origin1: faceSnap(scene, 'f4', [2, 42, 0]), origin2: { kind: 'joint-origin', construction: 'f5' } };
  const mesh = run([A, B, C, jo, j]);
  near(mesh.assembly.origins[0].frame.origin, [60, 10, 12], 'the joint origin, 2 above the face');
  near([bounds(mesh, 'f4')[2]], [12], 'C sits on the joint origin');
  // Between Two Faces: the mid-plane of B's top and bottom.
  const between = { ...jo, offset: undefined, mode: 'between', between: [faceRefOf(scene, faceAt(scene, 'f2', [60, 10, 10])), faceRefOf(scene, faceAt(scene, 'f2', [60, 10, 0]))] };
  near(run([A, B, C, between]).assembly.origins[0].frame.origin, [60, 10, 5], 'mid-plane');
  // The joint depends on the joint origin: deleting it lists the joint.
  assert.deepEqual(deletionImpact([A, B, C, jo, j], 3).dependents.map((item) => item.feature.id), ['f6']);
  // A circle centre and its axis as the snap (hole to peg).
  const cyl = { id: 'f7', type: 'cylinder', operation: 'new', placement: { origin: 'XY' }, u: 100, v: 0, diameter: 6, height: 8 };
  const withCyl = run([A, B, C, cyl]);
  const rim = withCyl.selectionEdges.find((edge) => edge.body === 'f7' && edge.circle && Math.abs(edge.circle.center[2] - 8) < 1e-6);
  const pin = { id: 'f8', type: 'joint', motion: 'revolute', components: ['p', 'b'], bodies: ['f7', 'f2'], bodies1: ['f7'], origin1: { kind: 'snap', point: centerRef(rim), axis: edgeLineRef(rim) }, origin2: faceSnap(withCyl, 'f2', [60, 10, 10]), flip: true };
  const pinned = bounds(run([A, B, C, cyl, pin]), 'f7');
  near([(pinned[0] + pinned[3]) / 2, (pinned[1] + pinned[4]) / 2], [60, 10], 'the pin stands on B’s top centre', 1e-3);
});

test('project files: joints and grounding write version 12 and reopen identically; a version-10 file is unchanged', async () => {
  const features = [A, B, joint('f3', 'revolute', aBottom(), bTop(), { drive: { rotate: 45 }, limits: { rotate: { min: -90, max: 90 } } })];
  const metadata = { assembly: { version: 1, components: [{ id: 'root', name: 'Root', parent: null }, { id: 'a', name: 'A', parent: 'root' }, { id: 'b', name: 'B', parent: 'root', grounded: true }], owners: [{ body: 'f1', component: 'a' }, { body: 'f2', component: 'b' }] } };
  const text = serializeProject({ name: 'Hinge', features, metadata });
  assert.equal(JSON.parse(text).version, 12);
  const reopened = parseProject(text);
  assert.deepEqual(reopened.features, features);
  assert.equal(reopened.metadata.assembly.components[2].grounded, true);
  near(bounds(run(reopened.features), 'f1'), bounds(run(features), 'f1'), 'same positions');
  // A pre-change project (version 10, components without grounding) stays version 10 and rebuilds exactly as before.
  const old = { format: 'idea-foundry-project', version: 10, app: 'test', name: 'Old', savedAt: new Date(0).toISOString(), summary: { steps: 2 },
    document: { features: [A, B], metadata: { assembly: { version: 1, components: [{ id: 'root', name: 'Root', parent: null, hidden: false, color: null, plasticRule: null }], owners: [] } }, timelinePosition: 2 } };
  const parsed = parseProject(JSON.stringify(old));
  assert.equal(projectVersionFor(parsed.features, parsed.metadata), 1);
  assert.deepEqual(parsed.metadata, old.document.metadata, 'no grounding field appears');
  near(bounds(run(parsed.features), 'f2'), [50, 0, 0, 70, 20, 10], 'unchanged geometry');
});

test('editor: a joint is one Undo step; a drive is a re-edit; Ground with re-anchoring is one transaction', async () => {
  const kernel = { evaluate: async (features) => evaluateDocument(features), cancel() {} };
  const editor = createEditor(kernel);
  await editor.load({ features: [A, B], metadata: {} });
  assert.ok(editor.begin(joint('fX', 'revolute', aBottom(), bTop())));
  const id = editor.state.draft.id;
  assert.ok(await editor.apply({ ...joint(id, 'revolute', aBottom(), bTop()) }));
  assert.equal(editor.state.features.length, 3);
  assert.ok(editor.begin(null, 2));
  assert.ok(await editor.apply({ ...editor.state.draft, drive: { rotate: 90 } }));
  assert.equal(editor.state.features[2].drive.rotate, 90);
  const report = editor.state.mesh.assembly.joints[0];
  const plan = groundPlan(editor.state.features, ['f1'], { applied: (j, side) => report.applied[side] });
  const document = editor.state.features.map((feature, index) => (index === plan.flips[0].index ? { ...feature, moves: 2, anchor: plan.flips[0].anchor } : feature));
  const metadata = { assembly: { version: 1, components: [{ id: 'root', name: 'Root', parent: null }, { id: 'a', name: 'A', parent: 'root', grounded: true }], owners: [{ body: 'f1', component: 'a' }] } };
  const beforeBounds = bounds(editor.state.mesh, 'f1');
  assert.ok(await editor.replaceDocument(document, metadata));
  near(bounds(editor.state.mesh, 'f1'), beforeBounds, 'grounding moved nothing', 1e-5);
  assert.equal(editor.state.metadata.assembly.components[1].grounded, true);
  await editor.undo();
  assert.equal(editor.state.features[2].moves, undefined, 'one Undo restores the joint and the metadata together');
  assert.equal(editor.state.metadata.assembly, undefined);
  await editor.undo();
  assert.equal(editor.state.features[2].drive, undefined, 'the drive was its own step');
});

test('as-built joints and rigid groups made later follow a drive of an earlier joint; a rigid group of connected parts is refused', () => {
  // J1: A onto B (revolute). Then C is placed on top of A by a Move, and an as-built rigid joint locks C to A where it stands.
  const C = box('f4', 0, 40, 4, 4, 4);
  const j1 = (rotate) => joint('f3', 'revolute', aBottom(), bTop(), { drive: { rotate } });
  const place = { id: 'f5', type: 'move', bodies: ['f4'], t: [60 - 2, 10 + 8 - 42, 20], r: [0, 0, 0], pivot: [2, 42, 0] };
  const scene = run([A, B, C, j1(0), place]);
  const relative = (mesh) => { const pose = (id) => mesh.assembly.poses[id]; return { a: pose('f1'), c: pose('f4') }; };
  assert.ok(relative(scene).c, 'the Move gave C a pose');
  // relative = pose(A)⁻¹ · pose(C), computed the way the panel does.
  const { compose, inverse, transformOfMove, moveOf } = jointMathForTest;
  const rel = moveOf(compose(inverse(transformOfMove(relative(scene).a ?? { t: [0, 0, 0], r: [0, 0, 0], pivot: [0, 0, 0] })), transformOfMove(relative(scene).c)));
  const lock = { id: 'f6', type: 'joint', asBuilt: true, motion: 'rigid', components: ['c', 'a'], bodies: ['f4', 'f1'], bodies1: ['f4'], relative: rel };
  const at0 = bounds(run([A, B, C, j1(0), place, lock]), 'f4');
  near(at0, bounds(scene, 'f4'), 'as built: nothing moves', 1e-5);
  const at90 = bounds(run([A, B, C, j1(90), place, lock]), 'f4');
  const centre = (b) => [(b[0] + b[3]) / 2 - 60, (b[1] + b[4]) / 2 - 10];
  near([Math.hypot(...centre(at90))], [8], 'C stays 8 from the axis', 1e-4);
  near([centre(at0)[0] * centre(at90)[0] + centre(at0)[1] * centre(at90)[1]], [0], 'and turns a quarter round it with A', 1e-3);
  // The same with a rigid group of A and C.
  const group = { id: 'f6', type: 'rigid-group', components: ['a', 'c'], bodies: ['f1', 'f4'], members: [{ component: 'a', bodies: ['f1'] }, { component: 'c', bodies: ['f4'], relative: rel }] };
  const grouped = bounds(run([A, B, C, j1(90), place, group]), 'f4');
  near(grouped, at90, 'a rigid group member follows like an as-built rigid joint', 1e-4);
  // A and B are jointed already: grouping them would close a loop.
  const loop = { id: 'f6', type: 'rigid-group', components: ['a', 'b'], bodies: ['f1', 'f2'], members: [{ component: 'a', bodies: ['f1'] }, { component: 'b', bodies: ['f2'] }] };
  assert.throws(() => run([A, B, C, j1(0), loop]), /already connected/);
});

test('a project saved before Assemble (version 9, components and a component Move) opens, rebuilds and saves exactly as before', async () => {
  const text = await readFile(fileURLToPath(new URL('./fixtures/pre-assemble-v9.foundry.json', import.meta.url)), 'utf8');
  const project = parseProject(text);
  const original = JSON.parse(text);
  assert.deepEqual(project.features, original.document.features);
  assert.deepEqual(project.metadata, original.document.metadata);
  assert.equal(projectVersionFor(project.features, project.metadata), 9, 'still a version-9 document');
  const again = JSON.parse(serializeProject({ name: project.name, features: project.features, metadata: project.metadata, timelinePosition: project.timelinePosition }));
  assert.equal(again.version, 9);
  assert.deepEqual(again.document, original.document);
  const mesh = run(project.features);
  near(bounds(mesh, 'f1'), [0, 0, 0, 30, 20, 10], 'the unmoved box');
  near(bounds(mesh, 'f2'), [55, 0, 0, 75, 20, 10], 'the moved component: turned a quarter about its centre, then 5 along X');
  assert.deepEqual(mesh.assembly.joints, [], 'no joints appear');
});
