// Move Face across bodies (face-ops.js `bodyFaces`) and the push/pull of several flat faces (face-edit.js `extraFaces`): one step
// moves faces of several bodies with one transform, every body changes or none does. Closed-form volumes on rings and boxes.
import assert from 'node:assert/strict';
import { before, test } from 'node:test';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { evaluateDocument, initializeKernel } from '../src/kernel.js';
import { describeFeature, resolveFeatures, validateFeature } from '../src/document.js';
import { shellFaceReference } from '../src/shell.js';
import { parseProject, projectVersionFor, serializeProject } from '../src/project.js';
import { exactFaceReference } from '../src/face-reference.js';
import { moveFaceBodies } from '../src/face-ops-kernel.js';
import { makeBox, measureVolume } from 'replicad';
import { faceGroupLines, facesByBody, featureOfSession, newModifySession, pickFace, seedSession, sessionFromFeature } from '../src/modify-session.js';
import { buildFaceProxy, pushFaces } from '../src/face-proxy.js';
import { near } from './sketch-fixtures.js';

before(async () => initializeKernel({ wasmBinary: await readFile(fileURLToPath(import.meta.resolve('replicad-opencascadejs/wasm'))) }));

const PI = Math.PI;
const run = (features) => evaluateDocument(resolveFeatures(features));
const volumeOf = (result, id) => result.bodies.find((body) => body.id === id).volume;
// Two coplanar rings on XY, 10 mm tall: the outer one (r 10..20) is one body, the inner one (r 5..10) another, touching at r 10.
const outer = { id: 'f1', type: 'cylinder', operation: 'new', placement: { origin: 'XY' }, u: 0, v: 0, diameter: 40, height: 10 };
const bore = { id: 'f2', type: 'cylinder', operation: 'cut', placement: { origin: 'XY' }, u: 0, v: 0, diameter: 20, height: 10 };
const inner = { id: 'f3', type: 'cylinder', operation: 'new', placement: { origin: 'XY' }, u: 0, v: 0, diameter: 20, height: 10 };
const pin = { id: 'f4', type: 'cylinder', operation: 'cut', target: 'f3', placement: { origin: 'XY' }, u: 0, v: 0, diameter: 10, height: 10 };
const rings = [outer, bore, inner, pin];
const OUTER = PI * (400 - 100), INNER = PI * (100 - 25); // ring areas
const bottoms = (features) => run(features).faces.filter((face) => face.normal === '-z' && face.bounds.max[2] < 1e-6);
const refsOf = (faces, body) => faces.filter((face) => face.body === body).map(shellFaceReference);

const moveFaces = (groups, translation, rotation) => ({ id: 'f9', type: 'move-face', ...(groups.length === 1 ? { body: groups[0].body, faces: groups[0].faces } : { bodyFaces: groups }), translation, ...(rotation ? { rotation } : {}) });
// A face edit of several flat faces, as the Move gizmo stores it (move-ui.js): the first face on top, the rest in `extraFaces`.
function pushEdit(faces, distance) {
  const [first, ...rest] = faces;
  const centre = [0, 1, 2].map((axis) => faces.reduce((sum, face) => sum + (face.bounds.min[axis] + face.bounds.max[axis]) / 2, 0) / faces.length);
  return { id: 'f9', type: 'face', body: first.body, plane: first.plane, faceRef: exactFaceReference(first), pivot: centre, distance, tilt: [0, 0],
    extraFaces: rest.map((face) => ({ body: face.body, plane: face.plane, faceRef: exactFaceReference(face) })) };
}

test('the push/pull of two coplanar ring faces on two bodies: both bodies change by exactly the push, as one step', () => {
  const faces = bottoms(rings);
  assert.deepEqual(faces.map((face) => face.body).sort(), ['f1', 'f3']);
  for (const distance of [2, -2]) {
    const edit = pushEdit(faces, distance);
    validateFeature(edit);
    const result = run([...rings, edit]);
    assert.equal(result.bodies.length, 2);
    near(assert, volumeOf(result, 'f1'), OUTER * (10 + distance), 1e-7);
    near(assert, volumeOf(result, 'f3'), INNER * (10 + distance), 1e-7);
    const low = Math.min(...result.faces.map((face) => face.bounds.min[2]));
    near(assert, low, -distance, 1e-6);
  }
  const edit = pushEdit(faces, 2);
  assert.match(describeFeature(edit), /Face · 2 mm · 2 faces · 2 bodies/);
  assert.equal(projectVersionFor([...rings, edit]), 17);
  // No push changes nothing (an identity edit is not even stored, editor.js).
  const still = run([...rings, pushEdit(faces, 0)]);
  near(assert, volumeOf(still, 'f1'), OUTER * 10, 1e-9);
});

test('the rigid Move Face across bodies: one translation for every body, stored as body groups', () => {
  const faces = bottoms(rings);
  const groups = ['f1', 'f3'].map((body) => ({ body, faces: refsOf(faces, body) }));
  for (const dz of [-2, 2]) {
    const step = moveFaces(groups, [0, 0, dz]);
    validateFeature(step);
    const result = run([...rings, step]);
    near(assert, volumeOf(result, 'f1'), OUTER * (10 - dz), 1e-7);
    near(assert, volumeOf(result, 'f3'), INNER * (10 - dz), 1e-7);
  }
  const step = moveFaces(groups, [0, 0, -2]);
  assert.match(describeFeature(step), /^Move Face · Δ 0, 0, -2 mm · 2 faces · 2 bodies$/);
  assert.equal(projectVersionFor([...rings, step]), 17);
  // The single-body form stays a version-10 step, and a body group form needs two bodies and names each face once.
  assert.equal(projectVersionFor([...rings, moveFaces(groups.slice(0, 1), [0, 0, -2])]), 10);
  assert.throws(() => validateFeature({ ...step, bodyFaces: groups.slice(0, 1) }), /at least two bodies/);
  assert.throws(() => validateFeature({ ...step, bodyFaces: [groups[0], groups[0]] }), /lists a body twice/);
  assert.throws(() => validateFeature({ ...step, body: 'f1' }), /names its faces once/);
});

const box = { id: 'f1', type: 'box', operation: 'new', placement: { origin: 'XY' }, u: 0, v: 0, length: 40, width: 30, height: 20 };
// A second box beside it, 10 mm lower: parallel tops at different heights.
const low = { id: 'f2', type: 'box', operation: 'new', placement: { origin: 'XY' }, u: 50, v: 0, length: 20, width: 30, height: 10 };
const tops = (features) => run(features).faces.filter((face) => face.normal === '+z' && face.bounds.min[2] > 1e-6);

test('parallel faces at different heights, on one body and on two', () => {
  // Two bodies: both tops pushed 2 mm up and pulled 2 mm down.
  const faces = tops([box, low]);
  assert.equal(faces.length, 2);
  for (const distance of [2, -2]) {
    const result = run([box, low, pushEdit(faces, distance)]);
    near(assert, volumeOf(result, 'f1'), 1200 * (20 + distance), 1e-7);
    near(assert, volumeOf(result, 'f2'), 600 * (10 + distance), 1e-7);
  }
  // One body (regression): a box 15 high with a 20 mm wide block on it, 20 high: two parallel tops on one body; both pushed 3 mm.
  const base = { ...box, height: 15 };
  const block = { id: 'f2', type: 'box', operation: 'join', placement: { origin: 'XY' }, u: 0, v: 0, length: 20, width: 30, height: 20 };
  const stepped = [base, block];
  const stepTops = tops(stepped);
  assert.equal(stepTops.length, 2, 'two parallel tops on one body');
  assert.deepEqual(new Set(stepTops.map((face) => face.body)), new Set(['f1']));
  const before = run(stepped).volume;
  near(assert, before, 1200 * 15 + 600 * 5, 1e-7);
  for (const distance of [3, -3]) near(assert, run([...stepped, pushEdit(stepTops, distance)]).volume, before + 1200 * distance, 1e-7);
  // A single face edit of the same top stays the single-face edit (no extra faces, version unchanged).
  const single = { ...pushEdit(stepTops.slice(0, 1), 3) };
  delete single.extraFaces;
  assert.equal(projectVersionFor([...stepped, single]) < 17, true);
});

test('faces whose normals differ, on two bodies: the rigid Move Face moves them together', () => {
  const faces = run([box, low]).faces;
  const top = faces.filter((face) => face.body === 'f1' && face.normal === '+z' && face.bounds.min[2] > 19.9).map(shellFaceReference);
  const side = faces.filter((face) => face.body === 'f2' && face.normal === '+x').map(shellFaceReference);
  assert.equal(top.length + side.length, 2);
  const result = run([box, low, moveFaces([{ body: 'f1', faces: top }, { body: 'f2', faces: side }], [3, 0, 5])]);
  near(assert, volumeOf(result, 'f1'), 40 * 30 * 25, 1e-7);
  near(assert, volumeOf(result, 'f2'), 23 * 30 * 10, 1e-7);
  // A push/pull edit refuses faces that do not face the same way.
  const records = [faces.find((face) => face.body === 'f1' && face.normal === '+z' && face.bounds.min[2] > 19.9), faces.find((face) => face.body === 'f2' && face.normal === '+x')];
  assert.throws(() => validateFeature(pushEdit(records, 2)), /must face the same way/);
  assert.throws(() => validateFeature({ ...pushEdit(tops([box, low]), 2), tilt: [5, 0] }), /cannot be tilted/);
});

test('an upstream edit that removes one of the faces: the whole step fails, naming the body and the face, and nothing changes', () => {
  const faces = bottoms(rings);
  const edit = pushEdit(faces, 2);
  // References without a primitive source and without a name (as on a body an earlier step changed and left unnamed) are held by
  // their exact index and centre. (With their names they follow the moved ring: tests/face-edit-naming.test.js.)
  const groups = ['f1', 'f3'].map((body) => ({ body, faces: refsOf(faces, body).map(({ source, name, ...face }) => face) }));
  const step = moveFaces(groups, [0, 0, -2]);
  // The inner ring moved 1 mm sideways upstream: its bottom face is not where the step found it any more.
  const shifted = [outer, bore, { ...inner, u: 1 }, { ...pin, u: 1 }];
  for (const [feature, type] of [[edit, 'face'], [step, 'move-face']]) {
    assert.throws(() => run([...shifted, feature]), (error) => error.featureId === 'f9' &&
      new RegExp(`^OCCT ${type} failed: Body f3, face 1 of 1: A face to move no longer exists`).test(error.message), type);
  }
  // The outer ring is unchanged by the refused step: the model before it still builds, and every body is left as it was.
  near(assert, volumeOf(run(shifted), 'f1'), OUTER * 10, 1e-9);
  // The inner ring removed altogether upstream.
  const gone = [outer, bore];
  assert.throws(() => run([...gone, step]), /Body f3 no longer exists/);
});

// Written by the app before Move Face could span bodies (file version 10): a single-face edit with a tilt and a single-body Move
// Face of two faces. The volumes are the ones that version of the app built.
test('old single-body Move Face and single-face edit steps open, validate and rebuild as before', async () => {
  const project = parseProject(await readFile(new URL('./fixtures/move-face-single-body-v10.foundry.json', import.meta.url), 'utf8'));
  const { features } = project;
  assert.deepEqual(features.map((feature) => feature.type), ['box', 'box', 'face', 'move-face']);
  for (const feature of features) validateFeature(feature);
  assert.equal(projectVersionFor(features), 10);
  const result = run(features);
  near(assert, volumeOf(result, 'f1'), 28799.99999029872, 1e-12);
  near(assert, volumeOf(result, 'f2'), 10350, 1e-12);
});

test('a refusal on the second body leaves the first body as it was: no partial result', () => {
  const a = makeBox([0, 0, 0], [40, 30, 20]), b = makeBox([50, 0, 0], [70, 30, 10]);
  const bodies = [{ id: 'a', shape: a }, { id: 'b', shape: b }];
  const topOf = (shape) => { const faces = shape.faces; try { const index = faces.findIndex((face) => { const c = face.center.toTuple(); return Math.abs(c[2] - (shape === a ? 20 : 10)) < 1e-9; }); return { index, center: faces[index].center.toTuple() }; } finally { faces.forEach((face) => face.delete()); } };
  const good = topOf(a), stale = { ...topOf(b), center: [0, 0, 0] };
  const feature = { id: 's', type: 'move-face', bodyFaces: [{ body: 'a', faces: [good] }, { body: 'b', faces: [stale] }], translation: [0, 0, 2] };
  assert.throws(() => moveFaceBodies(feature, bodies), /Body b, face 1 of 1: A face to move no longer exists/);
  // Both input shapes are alive and unchanged.
  near(assert, measureVolume(a), 24000, 1e-12);
  near(assert, measureVolume(b), 6000, 1e-12);
  const next = moveFaceBodies({ ...feature, bodyFaces: [{ body: 'a', faces: [good] }, { body: 'b', faces: [topOf(b)] }] }, bodies);
  assert.deepEqual(next.map((body) => [body.id, body.moved]), [['a', true], ['b', true]]);
  near(assert, measureVolume(next[0].shape), 1200 * 22, 1e-9);
  near(assert, measureVolume(next[1].shape), 600 * 12, 1e-9);
  next.forEach((body) => body.shape.delete());
});

test('the Move Face session picks faces on any body, groups them by body and reopens a stored step with every face', () => {
  const mesh = run(rings);
  const faces = bottoms(rings);
  let session = seedSession('move-face', { mesh, faces });
  assert.equal(session.faces.length, 2, 'the second body\'s face is kept, not dropped');
  assert.deepEqual(facesByBody(session), [{ body: faces[0].body, count: 1 }, { body: faces[1].body, count: 1 }]);
  assert.deepEqual(faceGroupLines(facesByBody(session), (id) => ({ f1: 'Body1', f3: 'Body2' })[id]).sort(), ['Body1 · 1 face', 'Body2 · 1 face']);
  session = { ...session, texts: { ...session.texts, dz: '-2' } };
  const feature = featureOfSession(session, 'f9');
  assert.equal(feature.body, undefined);
  assert.deepEqual(feature.bodyFaces.map((group) => [group.body, group.faces.length]).sort(), [['f1', 1], ['f3', 1]]);
  validateFeature(feature);
  // Re-edit: every face with its body; clicking one again removes it, leaving the single-body form.
  const reopened = sessionFromFeature(feature, mesh);
  assert.deepEqual(reopened.faces.map((face) => face.body).sort(), ['f1', 'f3']);
  const one = pickFace(reopened, faces.find((face) => face.body === 'f3'));
  const single = featureOfSession(one, 'f9');
  assert.deepEqual([single.body, single.faces.length, single.bodyFaces], ['f1', 1, undefined]);
  // Other face commands still take faces of one body.
  assert.match(pickFace(pickFace(newModifySession('offset-face', { inputMesh: mesh }), faces[0]), faces[1]).notice, /one body at a time/);
});

test('the instant preview pushes touching coplanar faces of two bodies together', () => {
  const mesh = run(rings);
  const faces = bottoms(rings);
  const proxy = buildFaceProxy(mesh, pushEdit(faces, 2));
  assert.equal(proxy.reason, undefined, proxy.reason);
  // Every vertex of both bottom faces moved 2 mm down; nothing above them moved.
  const lowest = (vertices) => { let min = Infinity; for (let i = 2; i < vertices.length; i += 3) min = Math.min(min, vertices[i]); return min; };
  near(assert, lowest(proxy.mesh.vertices), -2, 1e-6);
  for (const body of ['f1', 'f3']) {
    const record = proxy.mesh.faces.find((face) => face.body === body && face.normal === '-z' && face.count);
    near(assert, record.bounds.max[2], -2, 1e-6);
  }
  // Faces of one body that share an edge are still refused (the exact preview shows instead).
  assert.match(pushFaces(mesh, [faces[0], faces[0]].map((face) => ({ face: { ...face, faceRef: exactFaceReference(face), pivot: [0, 0, 0] }, normal: [0, 0, -1], point: [0, 0, -2] }))).reason ?? '', /share an edge/);
});

test('Save and Open keep every face and body of both forms (file version 17), and rebuild them the same', () => {
  const pushed = [...rings, pushEdit(bottoms(rings), 2)];
  // The rigid step's faces are picked on the model after the push (the bottoms are 2 mm lower), and move 1 mm back up.
  const groups = ['f1', 'f3'].map((body) => ({ body, faces: refsOf(bottoms(pushed), body) }));
  const features = [...pushed, { ...moveFaces(groups, [0, 0, 1]), id: 'f10' }];
  const text = serializeProject({ name: 'Rings', features, metadata: {}, timelinePosition: features.length });
  // Picked on the pushed rings (face-edited: version 21 gives them no names), the faces store their names marked `full`, which
  // makes the file 22 (docs/TOPOLOGY_NAMING.md); without those names the body groups alone are 17.
  assert.equal(JSON.parse(text).version, 22);
  const unmarked = JSON.parse(JSON.stringify(features, (key, value) => (key === 'full' ? undefined : value)));
  assert.equal(JSON.parse(serializeProject({ name: 'Rings', features: unmarked, metadata: {}, timelinePosition: features.length })).version, 17);
  const opened = parseProject(text);
  assert.deepEqual(opened.features, features);
  const [before, after] = [run(features), run(opened.features)];
  for (const id of ['f1', 'f3']) near(assert, volumeOf(after, id), volumeOf(before, id), 1e-12);
  near(assert, volumeOf(after, 'f1'), OUTER * 11, 1e-7);
  // Rolled back to before the steps: the rings as built.
  near(assert, volumeOf(run(opened.features.slice(0, 4)), 'f3'), INNER * 10, 1e-9);
});
