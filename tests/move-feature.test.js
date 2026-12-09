import assert from 'node:assert/strict';
import { before, test } from 'node:test';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { initializeKernel, evaluateDocument } from '../src/kernel.js';
import { describeFeature, featureEqual, matchFaceRef, resolveFeatures } from '../src/document.js';
import { boxBounds } from '../src/box-params.js';
import { PRIMITIVES } from '../src/primitives.js';
import { applyMove } from '../src/move-math.js';
import { createEditor } from '../src/editor.js';
import {
  canonicalPlane, frameOf, isAxisPlane, isValidPlane, planeFromNormal, planePoint, samePlane, toPlaneCoordinates,
} from '../src/frames.js';

before(async () => initializeKernel({ wasmBinary: await readFile(fileURLToPath(import.meta.resolve('replicad-opencascadejs/wasm'))) }));

const near = (actual, expected, tolerance = 1e-6, message = '') => assert.ok(Math.abs(actual - expected) <= tolerance * Math.max(1, Math.abs(expected)), `${message} ${actual} vs ${expected}`);
const nearAll = (actual, expected, tolerance = 1e-6, message = '') => { assert.equal(actual.length, expected.length); expected.forEach((value, index) => near(actual[index], value, tolerance, `${message}[${index}]`)); };
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const extent = (mesh) => [0, 1, 2].map((axis) => {
  const values = mesh.vertices.filter((_, index) => index % 3 === axis);
  return [Math.min(...values), Math.max(...values)];
});
const box = (placement, rest, operation = 'new', id = 'b') => ({ id, type: 'box', operation, placement, u: 0, v: 0, length: 10, width: 10, height: 10, ...rest });
const cylinder = (placement, rest, operation = 'new', id = 'c') => ({ id, type: 'cylinder', operation, placement, u: 0, v: 0, diameter: 10, height: 10, ...rest });
const move = (bodies, t, r, pivot, id = 'm') => ({ id, type: 'move', bodies, t, r, pivot });
const run = (features) => evaluateDocument(resolveFeatures(features));

// A face tilted 30° about Y: its normal and a point on it.
const TILT = [Math.sin(Math.PI / 6), 0, Math.cos(Math.PI / 6)];
const tilted = () => planeFromNormal(TILT, [3, 4, 5]);

// ---- Free planes -----------------------------------------------------------------
test('a face at any angle is a free plane with a right-handed, orthonormal frame and a world-grid origin', () => {
  const plane = tilted();
  assert.equal(isAxisPlane(plane), false);
  assert.equal(isValidPlane(plane), true);
  const { right, up, normal, origin } = frameOf(plane);
  nearAll(normal, TILT, 1e-9, 'normal');
  nearAll(cross(right, up), normal, 1e-9, 'right × up = normal');
  near(dot(right, up), 0, 1e-9); near(Math.hypot(...right), 1, 1e-9); near(Math.hypot(...up), 1, 1e-9);
  nearAll(up, (() => { const lift = dot([0, 0, 1], normal); const raw = [0, 0, 1].map((c, i) => c - lift * normal[i]); const l = Math.hypot(...raw); return raw.map((c) => c / l); })(), 1e-9, 'up is world +Z projected into the plane');
  near(dot(origin, right), 0, 1e-9, 'origin ⟂ right'); near(dot(origin, up), 0, 1e-9, 'origin ⟂ up');
  near(dot(origin, normal), dot([3, 4, 5], normal), 1e-9, 'origin lies on the plane');
  const point = planePoint(plane, 2, -3, 4);
  nearAll(toPlaneCoordinates(plane, point), [2, -3], 1e-9, 'round trip');
  near(dot(point, normal), dot([3, 4, 5], normal) + 4, 1e-9, 'height lifts along the normal');
});

test('axis-aligned normals stay in the axis form, and side faces keep +Z up as before', () => {
  assert.deepEqual(planeFromNormal([0, 0, 1], [1, 2, 7]), { axis: 'z', sign: 1, offset: 7 });
  assert.deepEqual(planeFromNormal([-1, 0, 0], [-4, 2, 7]), { axis: 'x', sign: -1, offset: -4 });
  assert.deepEqual(planeFromNormal([1e-7, 0, 1], [0, 0, 3]), { axis: 'z', sign: 1, offset: 3 }, 'rotation noise snaps to the axis');
  // A free plane built for an axis normal would agree with the axis frame; check a side face.
  const side = frameOf({ axis: 'x', sign: 1, offset: 0 });
  const sideAsFree = planeFromNormal([0.6, 0.8, 0], [0, 0, 0]);
  nearAll(frameOf(sideAsFree).up, [0, 0, 1], 1e-9, 'vertical faces read upright');
  assert.deepEqual(side.up, [0, 0, 1]);
});

test('planes compare by orientation and position, whatever their form', () => {
  const plane = tilted();
  assert.equal(samePlane(plane, { ...plane }), true);
  assert.equal(samePlane(plane, planeFromNormal(TILT, [3 + 1e-9, 4, 5])), true);
  assert.equal(samePlane(plane, planeFromNormal(TILT, [3, 4, 6])), false, 'shifted along the normal');
  assert.equal(samePlane(plane, planeFromNormal(TILT.map((c) => -c), [3, 4, 5])), false, 'opposite facing');
  assert.equal(samePlane(plane, 'XY'), false);
  assert.equal(samePlane('XY', planeFromNormal([0, 0, 1], [9, 9, 0])), true);
  assert.deepEqual(canonicalPlane(plane), plane);
  for (const bad of [{ origin: [0, 0, 0], right: [1, 0, 0], up: [1, 0, 0] }, { origin: [1, 0, 0], right: [1, 0, 0], up: [0, 1, 0] }, { origin: [0, 0], right: [1, 0, 0], up: [0, 1, 0] }, { origin: [0, 0, 0], right: [2, 0, 0], up: [0, 1, 0] }]) {
    assert.equal(isValidPlane(bad), false);
    assert.throws(() => frameOf(bad), /Unknown support plane/);
  }
});

test('a box on a tilted plane has the exact volume, and corners exactly where the plane frame puts them', () => {
  const plane = tilted();
  const feature = box({ frame: plane }, { u: 1, v: -2, length: 8, width: -6, height: 5 });
  const mesh = run([feature]);
  near(mesh.volume, 8 * 6 * 5, 1e-9);
  const corners = [0, 8].flatMap((du) => [0, -6].flatMap((dv) => [0, 5].map((h) => planePoint(plane, 1 + du, -2 + dv, h))));
  const bounds = extent(mesh);
  [0, 1, 2].forEach((axis) => {
    near(bounds[axis][0], Math.min(...corners.map((p) => p[axis])), 1e-5, `min ${axis}`);
    near(bounds[axis][1], Math.max(...corners.map((p) => p[axis])), 1e-5, `max ${axis}`);
  });
  const { min, max } = boxBounds({ ...feature, plane });
  [0, 1, 2].forEach((axis) => { near(bounds[axis][0], min[axis], 1e-5); near(bounds[axis][1], max[axis], 1e-5); });
  assert.equal(mesh.faces.length, 6);
  assert.ok(mesh.faces.every((face) => face.plane), 'every face of a tilted box is a flat, pickable face');
  assert.equal(mesh.faces.filter((face) => isAxisPlane(face.plane)).length, 2, 'only the two faces perpendicular to Y are world-axis aligned');
});

test('half-turn and quarter-turn frames build correctly too', () => {
  for (const normal of [[0, 0, -1], [1, 1, 0], [0, 1, 1], [-1, 1, -1], [0.2, -0.9, 0.1]]) {
    const plane = planeFromNormal(normal, [2, 3, 4]);
    const feature = box({ frame: plane }, { length: 4, width: 6, height: 3 });
    const mesh = run([feature]);
    near(mesh.volume, 72, 1e-9, `volume for ${normal}`);
    const bounds = extent(mesh);
    const corners = [0, 4].flatMap((du) => [0, 6].flatMap((dv) => [0, 3].map((h) => planePoint(plane, du, dv, h))));
    [0, 1, 2].forEach((axis) => {
      near(bounds[axis][0], Math.min(...corners.map((p) => p[axis])), 1e-5, `${normal} min ${axis}`);
      near(bounds[axis][1], Math.max(...corners.map((p) => p[axis])), 1e-5, `${normal} max ${axis}`);
    });
  }
});

test('a cylinder on a tilted plane points along that plane\'s normal and its caps are pickable planes', () => {
  const plane = tilted();
  const feature = cylinder({ frame: plane }, { u: 2, v: 3, diameter: 8, height: 6 });
  const mesh = run([feature]);
  near(mesh.volume, Math.PI * 16 * 6, 1e-3);
  const caps = mesh.faces.filter((face) => face.plane);
  assert.equal(caps.length, 2);
  const normals = caps.map((cap) => frameOf(cap.plane).normal);
  nearAll(normals.find((n) => dot(n, TILT) > 0), TILT, 1e-5, 'top cap outward');
  assert.ok(mesh.faces.some((face) => face.plane === null), 'the wall is curved');
  const [bottom, top] = PRIMITIVES.cylinder.faces({ ...feature, plane });
  assert.deepEqual([bottom.normal, top.normal], ['-n', '+n']);
  assert.ok(samePlane(top.plane, planePoint(plane, 2, 3, 6) && planeFromNormal(TILT, planePoint(plane, 2, 3, 6))));
});

test('bodies on tilted faces: features placed on a tilted feature\'s faces follow it when it is edited', () => {
  const plane = tilted();
  const base = box({ frame: plane }, { length: 10, width: 10, height: 10 }, 'new', 'f1');
  const faces = PRIMITIVES.box.faces({ ...base, plane });
  assert.deepEqual(faces.map((face) => face.normal).sort(), ['+n', '+r', '+u', '-n', '-r', '-u']);
  const post = cylinder({ face: { feature: 'f1', normal: '+n' } }, { u: 5, v: 5, diameter: 4, height: 3 }, 'join', 'f2');
  const [, placed] = resolveFeatures([base, post]);
  nearAll(frameOf(placed.plane).normal, TILT, 1e-9);
  near(dot(frameOf(placed.plane).origin, TILT), dot(planePoint(plane, 0, 0, 10), TILT), 1e-9, 'on the base top');
  const taller = resolveFeatures([{ ...base, height: 14 }, post])[1];
  near(dot(frameOf(taller.plane).origin, TILT), dot(planePoint(plane, 0, 0, 14), TILT), 1e-9, 'moves with the base');
  const mesh = run([base, post]);
  near(mesh.volume, 1000 + Math.PI * 4 * 3, 1e-3);
  assert.equal(mesh.bodies.length, 1);
  const refs = mesh.faces.filter((face) => face.ref).map((face) => `${face.ref.feature}:${face.ref.normal}`);
  assert.ok(refs.includes('f2:+n') && refs.includes('f1:-n'), refs.join(','));
  const topCorners = [[0, 0], [10, 0], [10, 10], [0, 10]].map(([u, v]) => planePoint(plane, u, v, 10));
  const topBounds = { min: [0, 1, 2].map((axis) => Math.min(...topCorners.map((p) => p[axis]))), max: [0, 1, 2].map((axis) => Math.max(...topCorners.map((p) => p[axis]))) };
  assert.deepEqual(matchFaceRef({ plane: planeFromNormal(TILT, planePoint(plane, 0, 0, 10)), bounds: topBounds }, resolveFeatures([base])), { feature: 'f1', normal: '+n' });
});

// ---- Move features -----------------------------------------------------------------
const base = (id, u, height = 10) => box({ origin: 'XY' }, { u, v: 0, length: 10, width: 10, height }, 'new', id);

test('a Move carries only the bodies it names, exactly as the maths says, and keeps their ids', () => {
  const a = base('f1', 0);
  const b = base('f2', 30);
  const turn = move(['f1'], [5, 0, 2], [0, 0, 90], [5, 5, 5], 'f3');
  const mesh = run([a, b, turn]);
  assert.deepEqual(mesh.bodies.map(({ id }) => id), ['f1', 'f2']);
  near(mesh.volume, 2000, 1e-9);
  const own = (id) => {
    const xs = []; const ys = []; const zs = [];
    for (const face of mesh.faces.filter((f) => f.body === id)) { xs.push(face.bounds.min[0], face.bounds.max[0]); ys.push(face.bounds.min[1], face.bounds.max[1]); zs.push(face.bounds.min[2], face.bounds.max[2]); }
    return [[Math.min(...xs), Math.max(...xs)], [Math.min(...ys), Math.max(...ys)], [Math.min(...zs), Math.max(...zs)]];
  };
  const corners = [0, 10].flatMap((x) => [0, 10].flatMap((y) => [0, 10].map((z) => applyMove(turn, [x, y, z]))));
  own('f1').forEach(([low, high], axis) => { near(low, Math.min(...corners.map((p) => p[axis])), 1e-4, `f1 min ${axis}`); near(high, Math.max(...corners.map((p) => p[axis])), 1e-4, `f1 max ${axis}`); });
  assert.deepEqual(own('f2'), [[30, 40], [0, 10], [0, 10]], 'the other body does not move');
});

test('several bodies move together as one rigid group about one pivot', () => {
  const a = base('f1', 0);
  const b = base('f2', 30);
  const group = move(['f1', 'f2'], [0, 0, 0], [0, 0, 90], [20, 5, 5], 'f3');
  const mesh = run([a, b, group]);
  const middle = (id) => {
    const faces = mesh.faces.filter((f) => f.body === id);
    return [0, 1, 2].map((axis) => (Math.min(...faces.map((f) => f.bounds.min[axis])) + Math.max(...faces.map((f) => f.bounds.max[axis]))) / 2);
  };
  nearAll(middle('f1'), applyMove(group, [5, 5, 5]), 1e-5, 'f1 centre');
  nearAll(middle('f2'), applyMove(group, [35, 5, 5]), 1e-5, 'f2 centre');
  const gap = Math.hypot(...middle('f1').map((v, i) => v - middle('f2')[i]));
  near(gap, 30, 1e-5, 'the distance between them is unchanged');
});

test('a Move refuses bodies that do not exist, and the error names them', () => {
  assert.throws(() => run([base('f1', 0), move(['f9'], [1, 0, 0], [0, 0, 0], [0, 0, 0])]), /OCCT move failed: Body f9 no longer exists/);
  assert.throws(() => run([base('f1', 0), move(['f1', 'f8', 'f9'], [1, 0, 0], [0, 0, 0], [0, 0, 0])]), /Bodies f8, f9 no longer exist/);
  assert.throws(() => evaluateDocument([base('f1', 0), move([], [1, 0, 0], [0, 0, 0], [0, 0, 0])].map((f) => ({ ...f, plane: 'XY' }))), /Move requires at least one body/);
  assert.throws(() => evaluateDocument([{ ...base('f1', 0), plane: 'XY' }, move(['f1', 'f1'], [1, 0, 0], [0, 0, 0], [0, 0, 0])]), /Move requires at least one body/);
  assert.throws(() => evaluateDocument([{ ...base('f1', 0), plane: 'XY' }, move(['f1'], [NaN, 0, 0], [0, 0, 0], [0, 0, 0])]), /finite X\/Y\/Z/);
});

test('Join and Cut after a Move act on the moved geometry, and a moved body can be moved again', () => {
  const a = base('f1', 0);
  const away = move(['f1'], [100, 0, 0], [0, 0, 0], [5, 5, 5], 'f2');
  // Cutting where the body used to be misses it; cutting where it is now works.
  assert.throws(() => run([a, away, box({ origin: 'XY' }, { u: 2, v: 2, length: 4, width: 4, height: 10 }, 'cut', 'f3')]), /Cut does not remove material/);
  const drilled = run([a, away, box({ origin: 'XY' }, { u: 102, v: 2, length: 4, width: 4, height: 10 }, 'cut', 'f3')]);
  near(drilled.volume, 1000 - 160, 1e-9);
  // A join to the moved body works at its new position.
  const joined = run([a, away, box({ origin: 'XY' }, { u: 110, v: 0, length: 10, width: 10, height: 10 }, 'join', 'f3')]);
  assert.deepEqual(joined.bodies.map(({ id }) => id), ['f1']);
  near(joined.volume, 2000, 1e-9);
  const again = run([a, away, move(['f1'], [0, 0, 50], [0, 0, 0], [105, 5, 5], 'f3')]);
  assert.deepEqual(extent(again)[2], [50, 60]);
  assert.deepEqual(extent(again)[0], [100, 110]);
});

test('faces of a moved body are fixed planes (no follow-the-feature reference), unmoved ones still follow', () => {
  const a = base('f1', 0);
  const b = base('f2', 30);
  const mesh = run([a, b, move(['f1'], [0, 0, 7], [0, 0, 0], [5, 5, 5], 'f3')]);
  const of = (id) => mesh.faces.filter((face) => face.body === id && face.plane);
  assert.ok(of('f1').every((face) => face.ref === null), 'moved');
  assert.ok(of('f2').every((face) => face.ref && face.ref.feature === 'f2'), 'unmoved');
  // A moved body's face is a plane a new feature can be placed on, anywhere it ended up.
  const top = of('f1').find((face) => face.normal === '+z');
  assert.deepEqual(top.plane, { axis: 'z', sign: 1, offset: 17 });
  const stacked = run([a, b, move(['f1'], [0, 0, 7], [0, 0, 0], [5, 5, 5], 'f3'), cylinder({ frame: top.plane }, { u: 5, v: 5, diameter: 4, height: 5 }, 'join', 'f4')]);
  near(extent(stacked)[2][1], 22);
});

test('a body rotated to any angle exposes tilted faces, and a box placed on one sits flat on it', () => {
  const a = base('f1', 0);
  const lean = move(['f1'], [0, 0, 0], [0, 30, 0], [5, 5, 0], 'f2');
  const leaned = run([a, lean]);
  const flat = leaned.faces.filter((face) => face.plane && !isAxisPlane(face.plane));
  assert.equal(flat.length, 4, 'four faces lean; the two perpendicular to Y stay axis-aligned');
  const topFace = leaned.faces.find((face) => face.plane && frameOf(face.plane).normal[2] > 0.8);
  const normal = frameOf(topFace.plane).normal;
  nearAll(normal, [Math.sin(Math.PI / 6), 0, Math.cos(Math.PI / 6)], 1e-5, 'the top face tilts with the body');
  const middle = [0, 1, 2].map((axis) => (topFace.bounds.min[axis] + topFace.bounds.max[axis]) / 2);
  const [centreU, centreV] = toPlaneCoordinates(topFace.plane, middle);
  const onTop = box({ frame: topFace.plane }, { u: centreU - 1.5, v: centreV - 1.5, length: 3, width: 3, height: 4 }, 'new', 'f3');
  const mesh = run([a, lean, onTop]);
  assert.equal(mesh.bodies.length, 2);
  const placed = mesh.faces.filter((face) => face.body === 'f3' && face.plane);
  assert.equal(placed.length, 6);
  const underside = placed.find((face) => dot(frameOf(face.plane).normal, normal) < -0.99);
  near(dot(frameOf(underside.plane).origin, normal), dot(frameOf(topFace.plane).origin, normal), 1e-4, 'the new box\'s base lies in the face it was placed on');
  // Joined, it fuses into the leaning body.
  const joined = run([a, lean, { ...onTop, operation: 'join' }]);
  assert.equal(joined.bodies.length, 1);
  near(joined.volume, 1000 + 36, 1e-4);
});

test('move features: equality, description, naming and validation', () => {
  const m = move(['f1', 'f2'], [1, 2, 3], [0, 0, 45], [5, 5, 5], 'f3');
  assert.equal(featureEqual(m, { ...m }), true);
  assert.equal(featureEqual(m, { ...m, bodies: ['f2', 'f1'] }), false);
  assert.equal(featureEqual(m, { ...m, t: [1, 2, 4] }), false);
  assert.equal(featureEqual(m, base('f3', 0)), false);
  assert.equal(describeFeature(m), 'Move · 2 bodies · 1, 2, 3 mm · 0, 0, 45°');
  assert.equal(describeFeature(move(['f1'], [0, 0, 0], [0, 0, 0], [0, 0, 0])), 'Move · 1 body · 0, 0, 0 mm · 0, 0, 0°');
  assert.deepEqual(resolveFeatures([base('f1', 0), m]).at(-1), m, 'a Move resolves to itself');
  assert.throws(() => resolveFeatures([base('f1', 0), m, cylinder({ face: { feature: 'f3', normal: '+z' } }, {})]), /no longer exists/);
});

// ---- Editor: a Move is one feature and one Undo step -------------------------------
const editorWithKernel = () => createEditor({ evaluate: async (resolved) => evaluateDocument(resolved), cancel() {} });
const seedBox = (u) => ({ type: 'box', operation: 'new', placement: { origin: 'XY' }, u, v: 0, length: 10, width: 10, height: 10 });
const volume = (editor) => Math.round(editor.state.mesh.volume * 1e6) / 1e6;

test('the editor adds a Move as one history step, previews it, and ignores a Move that moves nothing', async () => {
  const editor = editorWithKernel();
  assert.equal(editor.begin(seedBox(0)), true); await editor.apply(editor.state.draft);
  assert.equal(editor.begin(seedBox(30)), true); await editor.apply(editor.state.draft);
  assert.deepEqual(editor.state.mesh.bodies.map(({ id }) => id), ['f1', 'f2']);
  assert.equal(editor.begin(move(['f1'], [0, 0, 0], [0, 0, 0], [5, 5, 5], 'ignored')), true);
  assert.equal(editor.state.draft.id, 'f3', 'a new id is assigned');
  assert.equal(editor.state.canUndo, false, 'history is locked during the session');
  await editor.preview({ ...editor.state.draft, t: [0, 0, 20] });
  await editor.preview({ ...editor.state.draft, t: [0, 0, 20], r: [0, 0, 90] });
  assert.ok(editor.state.previewMesh);
  assert.equal(editor.state.features.length, 2, 'nothing accepted before OK');
  assert.deepEqual(editor.state.previewFeature.bodies, ['f1']);
  await editor.apply(editor.state.draft);
  assert.equal(editor.state.features.length, 3);
  assert.equal(volume(editor), 2000);
  await editor.undo();
  assert.equal(editor.state.features.length, 2, 'one Undo reverts the whole session');
  await editor.redo();
  assert.equal(editor.state.features[2].type, 'move');
  // Nothing moved: no history entry.
  editor.begin(move(['f1'], [0, 0, 0], [0, 0, 0], [5, 5, 25]));
  assert.equal(await editor.apply(editor.state.draft), true);
  assert.equal(editor.state.features.length, 3);
  assert.equal(editor.state.draft, null);
  // Cancel keeps everything.
  editor.begin(move(['f2'], [9, 0, 0], [0, 0, 0], [35, 5, 5]));
  await editor.preview(editor.state.draft);
  editor.cancel();
  assert.equal(editor.state.previewMesh, null);
  assert.equal(editor.state.features.length, 3);
});

test('editing an earlier feature replays Moves; an edit that strands a Move is refused as a whole', async () => {
  const editor = editorWithKernel();
  editor.begin(seedBox(0)); await editor.apply(editor.state.draft);
  editor.begin(move(['f1'], [0, 0, 30], [0, 0, 0], [5, 5, 5])); await editor.apply(editor.state.draft);
  assert.equal(editor.begin(null, 0), true);
  await editor.apply({ ...editor.state.draft, height: 20 });
  assert.equal(volume(editor), 2000);
  assert.equal(editor.state.features.length, 2);
  // Editing the Move changes only its own values and is one step.
  assert.equal(editor.begin(null, 1), true);
  assert.deepEqual(editor.state.draft.bodies, ['f1']);
  await editor.apply({ ...editor.state.draft, t: [0, 0, 40] });
  assert.deepEqual(editor.state.features[1].t, [0, 0, 40]);
  await editor.undo();
  assert.deepEqual(editor.state.features[1].t, [0, 0, 30]);
  // A Move whose body is gone is rejected and the accepted document is untouched.
  editor.begin(null, 1);
  assert.equal(await editor.apply({ ...editor.state.draft, bodies: ['f7'] }), false);
  assert.match(editor.state.error, /Body f7 no longer exists/);
  assert.deepEqual(editor.state.features[1].bodies, ['f1']);
  assert.ok(editor.state.draft, 'the session stays open for a retry');
});
