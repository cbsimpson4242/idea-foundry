// Persistent topological names, stage 2 (docs/TOPOLOGY_NAMING.md), against the real OCCT kernel: a sketch on a face, a face
// Extrude, a Hole on a face, an Extrude To Object face and a construction plane on a face, each picked on the model it sees, stay on
// the same logical face when an earlier step changes its size or position; a face that is really gone still gives the repairable
// error; references saved without names rebuild exactly as before; the kernel reports what it brought up to date, and the recipe it
// reports rebuilds the same model from the evaluator's checkpoints.
import assert from 'node:assert/strict';
import { before, test } from 'node:test';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { createDocumentEvaluator, evaluateDocument, initializeKernel } from '../src/kernel.js';
import { resolveFeatures, validateFeature } from '../src/document.js';
import { analyzeSketch } from '../src/sketch-profiles.js';
import { faceObject } from '../src/extrude-options.js';
import { exactFaceReference } from '../src/face-reference.js';
import { applyFaceRefresh, faceCandidates, faceNameRecords, insideExtent, mergeFaceRefresh, refreshFields, storedFaceName, validFaceName, withinSize } from '../src/face-names.js';
import { planeFromNormal } from '../src/frames.js';
import { parseProject, projectVersionFor, serializeProject } from '../src/project.js';
import { circleSketch, rectangle } from './sketch-fixtures.js';
import { createText } from '../src/sketch-text-edit.js';
import { emptySketch } from '../src/sketch-model.js';

before(async () => {
  await initializeKernel({ wasmBinary: await readFile(fileURLToPath(import.meta.resolve('replicad-opencascadejs/wasm'))) });
});

const run = (features) => evaluateDocument(resolveFeatures(features));
const profiles = (sketch) => analyzeSketch(sketch).profiles.map((profile) => profile.key);
// The base part: a 20 x 10 rectangle (sketch f1, its right side is e2) extruded `distance` (f2).
const base = ({ width = 20, distance = 10 } = {}) => {
  const sketch = rectangle(width, 10, { id: 'f1' });
  return [sketch, { id: 'f2', type: 'profile-extrude', sketch: 'f1', profiles: profiles(sketch), operation: 'new', distance }];
};
const extrude = (sketch, id, distance, operation = 'join', rest = {}) => ({ id, type: 'profile-extrude', sketch: sketch.id, profiles: profiles(sketch), operation, distance, ...rest });
const faceNamed = (mesh, name, body = null) => {
  const found = mesh.faces.filter((face) => JSON.stringify(face.name?.faces) === JSON.stringify([name]) && (!body || face.body === body));
  assert.equal(found.length, 1, `expected one face named ${name}, found ${found.length}`);
  return found[0];
};
const boundsOf = (mesh, body) => {
  const faces = mesh.faces.filter((face) => face.body === body);
  return { min: [0, 1, 2].map((axis) => Math.min(...faces.map((face) => face.bounds.min[axis]))), max: [0, 1, 2].map((axis) => Math.max(...faces.map((face) => face.bounds.max[axis]))) };
};
const near = (actual, expected, what, tolerance = 1e-4) => assert.ok(Math.abs(actual - expected) <= tolerance * Math.max(1, Math.abs(expected)), `${what}: ${actual} vs ${expected}`);
// A sketch on a face record of the mesh, as the interface places it (primitive-ui.js supportFromPick).
const placementOn = (face) => (face.ref ? { face: face.ref } : { frame: face.plane, ...(face.name ? { name: storedFaceName(face.name, face.body) } : {}) });
const unnamedPlacement = (face) => (face.ref ? { face: face.ref } : { frame: face.plane });

test('every face of a named body has a name, and faces of the same names are told apart by their order', () => {
  const mesh = run(base());
  assert.ok(mesh.faces.every((face) => face.name), 'every face is named');
  assert.deepEqual(mesh.faces.map((face) => face.name.faces[0]).sort(), ['f2:end', 'f2:side:e1', 'f2:side:e2', 'f2:side:e3', 'f2:side:e4', 'f2:start']);
  // Two faces of one name (a face cut in two): ordered along the axis their centres spread on.
  const records = faceNameRecords([{ index: 0, center: [0, 5, 0] }, { index: 1, center: [0, -5, 0] }, { index: 2, center: [9, 9, 9] }], [['a:x'], ['a:x'], ['b:y']]);
  assert.deepEqual(records, [{ faces: ['a:x'], index: 1, of: 2, axis: 1 }, { faces: ['a:x'], index: 0, of: 2, axis: 1 }, { faces: ['b:y'] }]);
  assert.deepEqual(faceCandidates(records[0], [['a:x'], ['a:x'], ['b:y']], (index) => [[0, 5, 0], [0, -5, 0]][index]), { faces: [0], exact: true });
  assert.deepEqual(faceCandidates({ faces: ['b:y', 'c:z'] }, [['a:x'], ['b:y'], null], () => [0, 0, 0]), { faces: [1], exact: false });
  assert.equal(faceCandidates({ faces: ['d:w'] }, [['a:x'], ['b:y']], () => [0, 0, 0]), null);
  assert.ok(validFaceName({ faces: ['a:x'], body: 'f2' }, { body: true }));
  assert.ok(validFaceName({ faces: ['a:x'], body: 'f2', full: true }, { body: true }), 'stored against all of the names');
  assert.ok(!validFaceName({ faces: ['a:x'], full: false }) && !validFaceName({ faces: ['a:x'], full: 'yes' }), 'the mark is true or absent');
  assert.ok(!validFaceName({ faces: ['b', 'a'] }), 'a name set is sorted');
  assert.ok(!validFaceName({ faces: ['a:x'], index: 0 }), 'an order needs its count and axis');
  assert.throws(() => validateFeature({ ...rectangle(5, 5, { id: 'f9' }), placement: { frame: { axis: 'z', sign: 1, offset: 1 }, name: { faces: [] } } }), /name is not valid/);
});

test('a sketch on an extruded face follows the face when the extrusion, or the sketch that made it, changes', () => {
  const mesh = run(base());
  const top = faceNamed(mesh, 'f2:end');
  const right = faceNamed(mesh, 'f2:side:e2');
  assert.equal(top.ref, null, 'a profile Extrude face has no primitive reference: before names it was a fixed plane');
  const boss = { ...circleSketch(3, [10, 5], { id: 'f3' }), placement: placementOn(top) };
  // The right side's sketch plane runs +y right, +z up (frames.js): a circle at (5, 5) on it.
  const lug = { ...circleSketch(2, [5, 5], { id: 'f5' }), placement: placementOn(right) };
  const steps = (options) => [...base(options), boss, extrude(boss, 'f4', 5), lug, extrude(lug, 'f6', 4)];
  for (const [distance, width] of [[10, 20], [20, 20], [4, 20], [10, 30], [16, 12]]) {
    const result = run(steps({ distance, width }));
    const box = boundsOf(result, 'f2');
    near(box.max[2], distance + 5, `the boss stands on the top at ${distance}`);
    near(box.max[0], width + 4, `the lug stands on the right side at ${width}`);
    near(result.volume, width * 10 * distance + Math.PI * 9 * 5 + Math.PI * 4 * 4, 'the volume', 1e-6);
    // The kernel reports the placements it brought up to date (the interface stores them).
    if (distance === 10 && width === 20) assert.equal(result.faceRefresh, undefined, 'nothing to bring up to date');
    else assert.ok(result.faceRefresh?.f3 || result.faceRefresh?.f5, 'brought up to date');
  }
  // Without names (a file saved before them) the sketch stays on its fixed plane, exactly as before.
  const legacy = [...base({ distance: 20 }), { ...boss, placement: unnamedPlacement(top) }, extrude(boss, 'f4', 5)];
  near(boundsOf(run(legacy), 'f2').max[2], 20, 'an unnamed boss is buried at the old height');
});

test('the brought-up-to-date recipe the kernel reports builds the same model, from the evaluator\'s checkpoints too', () => {
  const top = faceNamed(run(base()), 'f2:end');
  const boss = { ...circleSketch(3, [10, 5], { id: 'f3' }), placement: placementOn(top) };
  const evaluator = createDocumentEvaluator({ rungMs: 0 });
  try {
    const first = [...base(), boss, extrude(boss, 'f4', 5)];
    evaluator.evaluate(resolveFeatures(first));
    const edited = [...base({ distance: 14 }), boss, extrude(boss, 'f4', 5)];
    const result = evaluator.evaluate(resolveFeatures(edited));
    assert.deepEqual(result.faceRefresh, { f3: { placement: { frame: { axis: 'z', sign: 1, offset: 14 }, name: { body: 'f2', faces: ['f2:end'] } } } });
    const stored = applyFaceRefresh(edited, result.faceRefresh);
    assert.notEqual(stored, edited);
    assert.equal(stored[0], edited[0], 'steps not brought up to date are the same objects');
    // The stored recipe is consistent: nothing more to bring up to date, the same model, and its checkpoints were already made.
    const again = evaluator.evaluate(resolveFeatures(stored), { timing: true });
    assert.equal(again.faceRefresh, undefined);
    assert.equal(again.volume, result.volume);
    assert.equal(again.timing.cached, stored.length, 'the whole brought-up-to-date document was already built');
    // An app that does not know names reads the stored frame: the same model.
    const plain = run(stored.map((feature) => (feature.id === 'f3' ? { ...feature, placement: { frame: feature.placement.frame } } : feature)));
    assert.equal(plain.volume, result.volume);
  } finally { evaluator.dispose(); }
});

test('a sketch on the face of a moved body follows the Move when it is edited', () => {
  const move = (t) => ({ id: 'f3', type: 'move', bodies: ['f2'], t, r: [0, 0, 0], pivot: [0, 0, 0] });
  const mesh = run([...base(), move([0, 0, 7])]);
  const top = faceNamed(mesh, 'f2:end');
  assert.equal(top.plane.offset, 17);
  const boss = { ...circleSketch(3, [10, 5], { id: 'f4' }), placement: placementOn(top) };
  for (const t of [[0, 0, 7], [0, 0, 12], [5, 0, -3]]) {
    const result = run([...base(), move(t), boss, extrude(boss, 'f5', 5)]);
    near(boundsOf(result, 'f2').max[2], 10 + t[2] + 5, `the boss on the moved top at ${t}`);
    near(result.volume, 2000 + Math.PI * 9 * 5, 'the boss is joined', 1e-6);
  }
});

test('a face Extrude, a Hole, an Extrude To Object face and a construction plane on a face follow a Move of the body', () => {
  // All picked on the part as it was; then a Move of the part is inserted before them: carried up, carried sideways and down, and
  // turned onto its side about the top's centre (the top then faces -y, through y = 5).
  const top = faceNamed(run(base()), 'f2:end');
  const push = { id: 'f4', type: 'extrude', body: 'f2', plane: top.plane, pivot: [10, 5, 10], faceRef: exactFaceReference(top, { named: true }), distance: 5, operation: 'join' };
  const hole = { id: 'f4', type: 'hole', placement: 'point', face: faceObject(top), point: [10, 5, 10], holeType: 'simple', tap: 'simple', diameter: 6, extent: 'distance', depth: 4, drillPoint: 'flat' };
  const post = circleSketch(2, [40, 5], { id: 'f4' });
  const toTop = extrude(post, 'f5', 1, 'new', { extent: { type: 'object', object: faceObject(top) } });
  const plane = { id: 'f4', type: 'plane', method: 'offset', support: { frame: top.plane }, faceNames: { support: storedFaceName(top.name, top.body) }, distance: 5 };
  const lid = { ...rectangle(4, 4, { id: 'f5' }), placement: { construction: 'f4' } };
  const motions = [
    { t: [0, 0, 7], r: [0, 0, 0], pivot: [0, 0, 0], normal: [0, 0, 1], at: 17 },
    { t: [5, 0, -3], r: [0, 0, 0], pivot: [0, 0, 0], normal: [0, 0, 1], at: 7 },
    { t: [0, 0, 0], r: [90, 0, 0], pivot: [10, 5, 10], normal: [0, -1, 0], at: 5 },
  ];
  for (const { normal, at, ...motion } of motions) {
    const move = { id: 'f3', type: 'move', bodies: ['f2'], ...motion };
    const what = JSON.stringify(motion);
    const axis = normal.findIndex((value) => value !== 0), sign = normal[axis];
    // The face Extrude pushes the top out 5 mm along its normal as it is now.
    const pushed = run([...base(), move, push]);
    near(pushed.volume, 2000 + 1000, `pushed ${what}`, 1e-6);
    near(sign > 0 ? boundsOf(pushed, 'f2').max[axis] : -boundsOf(pushed, 'f2').min[axis], sign * at + 5, `the pushed top ${what}`);
    assert.equal(pushed.faceRefresh.f4.plane.axis, ['x', 'y', 'z'][axis]);
    // The Hole is drilled into the top as it is now.
    const drilled = run([...base(), move, hole]);
    near(drilled.volume, 2000 - Math.PI * 9 * 4, `drilled ${what}`, 1e-6);
    // (Turned about the face's own centre, its index and centre are unchanged: nothing to bring up to date.)
    near((drilled.faceRefresh?.f4?.face ?? hole.face).center[axis], at, `the Hole's face ${what}`);
    // The plane 5 mm off the top, and a small lid extruded 1 mm from it, are carried with it.
    const lidded = run([...base(), move, plane, lid, extrude(lid, 'f6', 1, 'new')]);
    const lidBox = boundsOf(lidded, 'f6');
    near(sign > 0 ? lidBox.min[axis] : -lidBox.max[axis], sign * at + 5, `the lid on the plane ${what}`);
    // A post beside the part extruded up to the top (where the top still faces up).
    if (sign > 0 && axis === 2) near(boundsOf(run([...base(), move, post, toTop]), 'f5').max[2], at, `the post ends on the top ${what}`);
  }
  // Turned onto its side about the world origin (the top then faces -y, through y = -10): a post sketched on the XZ plane runs to it.
  const turn = { id: 'f3', type: 'move', bodies: ['f2'], t: [0, 0, 0], r: [90, 0, 0], pivot: [0, 0, 0] };
  const sidePost = { ...circleSketch(2, [40, 5], { id: 'f4' }), placement: { origin: 'XZ' } };
  const turned = run([...base(), turn, sidePost, extrude(sidePost, 'f5', 1, 'new', { extent: { type: 'object', object: faceObject(top) } })]);
  near(boundsOf(turned, 'f5').min[1], -10, 'the post ends on the turned top');
  near(boundsOf(turned, 'f5').max[1], 0, 'the post starts on its sketch');
  assert.ok(turned.faceRefresh.f5.extent, 'the To Object face is brought up to date');
});

test('a face Extrude follows its face, and names its sides after the faces beside it', () => {
  const mesh = run(base());
  const top = faceNamed(mesh, 'f2:end');
  const push = (extra = {}) => ({ id: 'f3', type: 'extrude', body: 'f2', plane: top.plane, pivot: [10, 5, 10], faceRef: exactFaceReference(top, { named: true }), distance: 5, operation: 'join', ...extra });
  assert.deepEqual(push().faceRef.name, { faces: ['f2:end'] });
  const pushed = run([...base(), push()]);
  // The prism's sides merge with the walls below them; each carries the name of the wall it was swept beside.
  for (const side of ['e1', 'e2', 'e3', 'e4']) assert.ok(pushed.faces.some((face) => face.name?.faces.includes(`f3:beside:f2:side:${side}`)), `side beside ${side}`);
  // New Body keeps the prism apart: its sides are its own faces.
  const apart = run([...base(), push({ operation: 'new' })]);
  assert.deepEqual(faceNamed(apart, 'f3:beside:f2:side:e2').bounds.min[0], 20);
  for (const [distance, width] of [[10, 20], [22, 20], [3, 26]]) {
    const result = run([...base({ distance, width }), push()]);
    near(boundsOf(result, 'f2').max[2], distance + 5, `pushed from the top at ${distance}`);
    near(result.volume, width * 10 * (distance + 5), 'the volume', 1e-6);
    if (distance !== 10) {
      const fields = result.faceRefresh?.f3;
      assert.ok(fields?.faceRef && fields.plane && fields.pivot, 'the face reference, plane and pivot are brought up to date');
      near(fields.plane.offset, distance, 'the stored plane');
      near(fields.pivot[2], distance, 'the pivot on the face');
    }
  }
  // A sketch on a side of the New Body prism follows it when the base grows wider.
  const side = faceNamed(apart, 'f3:beside:f2:side:e2');
  const tab = { ...circleSketch(2, [5, 12], { id: 'f4' }), placement: placementOn(side) };
  const result = run([...base({ width: 25 }), push({ operation: 'new' }), tab, extrude(tab, 'f5', 3)]);
  near(boundsOf(result, 'f3').max[0], 28, 'the tab stands on the prism side at the new width');
  // Before names: the stored face no longer matches, the repairable error.
  const legacy = { ...push(), faceRef: exactFaceReference(top) };
  assert.throws(() => run([...base({ distance: 22 }), legacy]), (error) => error.featureId === 'f3' && /no longer matches/.test(error.message));
});

test('a Hole on a face and an Extrude To Object face follow their faces', () => {
  const mesh = run(base());
  const top = faceNamed(mesh, 'f2:end');
  const hole = { id: 'f3', type: 'hole', placement: 'point', face: faceObject(top), point: [10, 5, 10], holeType: 'simple', tap: 'simple', diameter: 6, extent: 'distance', depth: 4, drillPoint: 'flat' };
  assert.deepEqual(hole.face.name, { faces: ['f2:end'] });
  // A post beside the part, extruded up to the part's top face.
  const post = circleSketch(2, [40, 5], { id: 'f4' });
  const toTop = extrude(post, 'f5', 1, 'new', { extent: { type: 'object', object: faceObject(top) } });
  for (const distance of [10, 18, 6]) {
    const result = run([...base({ distance }), hole, post, toTop]);
    near(result.bodies.find((body) => body.id === 'f2').volume, 200 * distance - Math.PI * 9 * 4, `the hole is cut from the top at ${distance}`, 1e-6);
    near(boundsOf(result, 'f2').max[2], distance, 'the part');
    const postBox = boundsOf(result, 'f5');
    near(postBox.max[2], distance, `the post ends on the top at ${distance}`);
    if (distance !== 10) assert.ok(result.faceRefresh?.f3?.face && result.faceRefresh?.f5?.extent, 'both references are brought up to date');
  }
  // Before names: the picked face no longer exists where it was, the repairable error.
  const legacy = { ...hole, face: faceObject({ ...top, name: undefined }) };
  assert.throws(() => run([...base({ distance: 18 }), legacy]), (error) => error.featureId === 'f3' && /no longer exists/.test(error.message));
});

test('a construction plane offset from a face follows the face, and what sits on the plane follows it', () => {
  const mesh = run(base());
  const top = faceNamed(mesh, 'f2:end');
  const plane = { id: 'f3', type: 'plane', method: 'offset', support: { frame: top.plane }, faceNames: { support: storedFaceName(top.name, top.body) }, distance: 5 };
  validateFeature(plane);
  const lid = { ...rectangle(20, 10, { id: 'f4' }), placement: { construction: 'f3' } };
  for (const distance of [10, 15, 2]) {
    const result = run([...base({ distance }), plane, lid, extrude(lid, 'f5', 2, 'new')]);
    const box = boundsOf(result, 'f5');
    near(box.min[2], distance + 5, `the lid on the plane at ${distance}`);
    if (distance !== 10) assert.deepEqual(result.faceRefresh?.f3, { support: { frame: { axis: 'z', sign: 1, offset: distance } } });
  }
  // The names live beside the slot references, which keep their strict shapes; a name for an empty slot is refused.
  assert.throws(() => validateFeature({ ...plane, faceNames: { a: storedFaceName(top.name, top.body) } }), /face names/);
});

test('a reference whose face is really gone is never moved onto another face', () => {
  // A Cut that takes the whole top slab off: the top face (f2:end) is gone, the cut's floor is the new top.
  const slab = (height) => ({ id: 'f9', type: 'box', operation: 'cut', placement: { origin: 'XY' }, u: -5, v: -5, length: 30, width: 20, height, lift: 10 - height });
  const mesh = run([...base(), slab(0.5)]);
  const top = mesh.faces.find((face) => face.body === 'f2' && face.name?.faces.includes('f9:-n') && face.plane?.axis === 'z');
  assert.ok(top, 'the slab is cut from the top: the top is the cut floor');
  const named = run(base());
  const original = faceNamed(named, 'f2:end');
  const push = { id: 'f3', type: 'extrude', body: 'f2', plane: original.plane, pivot: [10, 5, 10], faceRef: exactFaceReference(original, { named: true }), distance: 5, operation: 'join' };
  assert.throws(() => run([...base(), slab(0.5), push]), (error) => error.featureId === 'f3' && /no longer|exists/.test(error.message));
});

test('references saved without names rebuild exactly as before, and names need no new file version', async () => {
  const project = parseProject(await readFile(new URL('./fixtures/legacy-face-refs-v6.foundry.json', import.meta.url), 'utf8'));
  const text = JSON.stringify(project.features);
  assert.ok(!text.includes('"name"') && !text.includes('faceNames'), 'the fixture has no names');
  const mesh = run(project.features);
  // The values the app gave for this file before names existed.
  assert.equal(mesh.faceRefresh, undefined);
  assert.equal(mesh.volume, 2588.495559215388);
  assert.deepEqual(mesh.bodies.map((body) => body.id), ['f2', 'f9', 'f12']);
  assert.equal(mesh.faces.length, 19);
  assert.equal(mesh.vertices.length, 2430);
  // The same picks with names (each the name of the face the reference stores, on the model its step sees) give the same model and
  // are written with the same version.
  const nameAt = (index, body, faceIndex) => run(project.features.slice(0, index)).faces.find((face) => face.body === body && face.index === faceIndex).name;
  const withNames = project.features.map((feature, index) => {
    if (feature.type === 'extrude') return { ...feature, faceRef: { ...feature.faceRef, name: storedFaceName(nameAt(index, feature.body, feature.faceRef.index)) } };
    if (feature.type === 'hole') return { ...feature, face: { ...feature.face, name: storedFaceName(nameAt(index, feature.face.body, feature.face.index)) } };
    if (feature.id === 'f5') return { ...feature, placement: { ...feature.placement, name: { body: 'f2', faces: ['f2:end'] } } }; // the boss sketch on the top
    if (feature.id === 'f10') return { ...feature, faceNames: { support: { body: 'f2', faces: ['f2:end'] } } }; // the plane above the top
    if (feature.extent?.object?.kind === 'face') return { ...feature, extent: { ...feature.extent, object: { ...feature.extent.object, name: storedFaceName(nameAt(index, feature.extent.object.body, feature.extent.object.index)) } } };
    return feature;
  });
  assert.deepEqual(withNames.flatMap((feature) => [feature.faceRef?.name, feature.face?.name, feature.extent?.object?.name].filter(Boolean)), [{ faces: ['f2:end'] }, { faces: ['f6:end'] }, { faces: ['f7:end'] }]);
  const again = run(withNames);
  assert.equal(again.volume, mesh.volume);
  assert.deepEqual([...again.vertices], [...mesh.vertices]);
  assert.equal(projectVersionFor(withNames), projectVersionFor(project.features));
  const reopened = parseProject(serializeProject({ name: 'Named', features: withNames, metadata: {}, timelinePosition: withNames.length }));
  assert.deepEqual(reopened.features, JSON.parse(JSON.stringify(withNames)));
});

test('the editor stores what the kernel brought up to date: in the commit of an upstream edit, and when a file opens', async () => {
  const { createEditor } = await import('../src/editor.js');
  const editor = createEditor({ evaluate: async (resolved) => evaluateDocument(resolved), cancel() {} });
  const top = faceNamed(run(base()), 'f2:end');
  const boss = { ...circleSketch(3, [10, 5], { id: 'f3' }), placement: placementOn(top) };
  // A file whose sketch was saved on the top before the extrude was made taller (by an app that kept no frame up to date).
  const opened = await editor.load({ features: [...base({ distance: 12 }), boss, extrude(boss, 'f4', 5)], metadata: {} });
  assert.equal(opened.ok, true);
  assert.deepEqual(editor.state.features[2].placement.frame, { axis: 'z', sign: 1, offset: 12 });
  // Edit the extrude under the sketch: the commit stores the sketch on the top where it now is, as one Undo step.
  assert.equal(editor.begin(null, 1), true);
  assert.equal(await editor.apply({ ...editor.state.draft, distance: 20 }), true);
  assert.deepEqual(editor.state.features[2].placement, { frame: { axis: 'z', sign: 1, offset: 20 }, name: { body: 'f2', faces: ['f2:end'] } });
  near(editor.state.mesh.volume, 4000 + Math.PI * 9 * 5, 'the boss on the taller top', 1e-6);
  // The pure resolver (sketch display, picking) now agrees with the kernel.
  assert.deepEqual(resolveFeatures(editor.state.features)[2].plane, { axis: 'z', sign: 1, offset: 20 });
  await editor.undo();
  assert.deepEqual(editor.state.features[2].placement.frame, { axis: 'z', sign: 1, offset: 12 });
  assert.equal(editor.state.features[1].distance, 12);
});

test('the Construct tool keeps the names of faces picked for plane slots, and loads them back', async () => {
  const { createConstructionTool } = await import('../src/construction-tool.js');
  const tool = createConstructionTool();
  tool.start('midplane');
  const name = { body: 'f2', faces: ['f2:end'] };
  assert.equal(tool.pick('plane', { frame: { axis: 'z', sign: 1, offset: 10 } }, name), true);
  assert.equal(tool.pick('plane', { origin: 'XY' }), true);
  const feature = tool.toFeature('f3');
  assert.deepEqual(feature.faceNames, { a: name });
  validateFeature(feature);
  tool.load(feature, 2);
  assert.deepEqual(tool.toFeature().faceNames, { a: name });
  tool.clear(0);
  tool.pick('plane', { origin: 'YZ' });
  assert.equal(tool.toFeature().faceNames, undefined, 'a slot picked again without a face drops its name');
});

test('a refresh patch reports removed fields, and two patches of one step merge as applied one after the other', () => {
  const before = { id: 'f4', type: 'extrude', distance: 5, extraFaces: [{ body: 'f2' }] };
  const after = { id: 'f4', type: 'extrude', distance: 5, plane: { axis: 'z', sign: 1, offset: 12 } };
  const fields = refreshFields(before, after);
  assert.deepEqual(fields, { plane: after.plane, $removed: ['extraFaces'] });
  assert.deepEqual(applyFaceRefresh([before], { f4: fields }), [after]);
  // Removed, then set again later in the same evaluation: set; set, then removed: removed.
  assert.deepEqual(mergeFaceRefresh({ $removed: ['extraFaces'] }, { extraFaces: [] }), { extraFaces: [] });
  assert.deepEqual(mergeFaceRefresh({ extraFaces: [], plane: 1 }, { $removed: ['extraFaces'] }), { plane: 1, $removed: ['extraFaces'] });
  assert.deepEqual(mergeFaceRefresh(undefined, { plane: 1 }), { plane: 1 });
});

test('a face\'s pieces lie inside the box it covered, seen in its plane', () => {
  const top = { axis: 'z', sign: 1, offset: 10 };
  const region = [[[0, 0, 10], [20, 10, 10]]];
  // Two pieces of the top, and the same pieces moved up along the normal: inside. A face beside it: not.
  assert.equal(insideExtent([[[0, 0, 10], [9, 10, 10]], [[11, 0, 10], [20, 10, 10]]], region, top), true);
  assert.equal(insideExtent([[[0, 0, 14], [9, 10, 14]]], region, top), true);
  assert.equal(insideExtent([[[20, 0, 10], [30, 10, 10]]], region, top), false);
  // Within a micrometre of the edge (the stored box is the display mesh's): inside.
  assert.equal(insideExtent([[[-5e-4, 0, 10], [9, 10, 10]]], region, top), true);
  // A tilted face: compared in its own plane's axes.
  const tilted = planeFromNormal([Math.SQRT1_2, 0, Math.SQRT1_2], [0, 0, 0]);
  const slab = [[[-5, -5, -5], [5, 5, 5]]];
  assert.equal(insideExtent([[[-1, -1, -1], [1, 1, 1]]], slab, tilted), true);
  assert.equal(insideExtent([[[10, -1, -10], [12, 1, -8]]], slab, tilted), false);
  // Nothing stored to compare with: not inside.
  assert.equal(insideExtent([[[0, 0, 10], [9, 10, 10]]], [undefined], top), false);
  // Wherever they are and however turned, the outline points of the pieces of a 20 x 10 face are no further apart than its diagonal;
  // with a face 10 mm beside it, they are.
  const pieces = [[0, 0, 0], [9, 0, 0], [9, 10, 0], [0, 10, 0], [11, 0, 0], [20, 0, 0], [20, 10, 0], [11, 10, 0]];
  const turned = pieces.map(([x, y]) => [100 + y, 50 - x, -7]);
  assert.equal(withinSize(pieces, region), true);
  assert.equal(withinSize(turned, region), true);
  assert.equal(withinSize([...pieces, [30, 0, 0], [30, 10, 0]], region), false);
  assert.equal(withinSize(pieces, [undefined]), false);
});

test('names of a copy of a copy, eight levels deep, stay short: a face and an edge picked there are stored and followed', () => {
  // f3 copies the part, f4 copies that copy, ... f10 the seventh copy: eight levels, each 15 mm further along y.
  const moves = [];
  let body = 'f2';
  for (let level = 0; level < 8; level++) {
    const id = `f${3 + level}`;
    moves.push({ id, type: 'move', bodies: [body], t: [0, 15, 0], r: [0, 0, 0], pivot: [0, 0, 0], copy: true });
    body = `${id}:copy:${body}`;
  }
  const deepest = body;
  const mesh = run([...base(), ...moves]);
  const names = mesh.faces.filter((face) => face.body === deepest).flatMap((face) => face.name?.faces ?? []);
  assert.ok(names.length && names.every((name) => name.startsWith('f10:copy#f2:') && name.length < 40), `one copy prefix, constant size: ${names}`);
  // A Hole on the deepest copy's top and a fillet on its edge over the sketch's right side (x = 20), both picked there.
  const top = faceNamed(mesh, 'f10:copy#f2:end', deepest);
  const centre = [10, 5 + 15 * 8, 10];
  const hole = { id: 'f11', type: 'hole', placement: 'point', face: faceObject(top), point: centre, holeType: 'simple', tap: 'simple', diameter: 2, extent: 'distance', depth: 3, drillPoint: 'flat' };
  const edge = mesh.edges.find((item) => item.body === deepest && item.name?.faces.flat().includes('f10:copy#f2:end') && Math.abs(item.m[0] - 20) < 1e-9 && Math.abs(item.m[2] - 10) < 1e-9);
  assert.ok(edge, 'the top edge over the right side');
  const round = { id: 'f12', type: 'round', body: deepest, kind: 'fillet', size: 1, edges: [{ a: edge.a, m: edge.m, b: edge.b, d: edge.d, name: edge.name }] };
  assert.doesNotThrow(() => { validateFeature(hole); validateFeature(round); }, 'the picks are valid references');
  // The part made taller: every copy follows, and so do the Hole and the fillet on the deepest one.
  const taller = run([...base({ distance: 12 }), ...moves, hole, round]);
  assert.equal(taller.faceRefresh.f11.face.body, deepest);
  near(taller.faceRefresh.f11.face.center[2], 12, 'the Hole is on the deepest copy\'s top where it now is');
  const blend = taller.faces.find((face) => face.round === 'f12');
  assert.ok(blend && blend.body === deepest && Math.abs(blend.center[0] - 19.6) < 0.1 && Math.abs(blend.center[2] - 11.6) < 0.1, `the fillet is on the moved edge: ${blend?.center}`);
});

test('a merged face of a body and its joined copy, copied again, has valid names: a face and an edge picked on it are stored', () => {
  // A cylinder (f1), a copy of it overlapping it (f3), a bridge Joining the two (f4): their bottoms merge into one face carrying
  // f1:bottom and f3:copy#f1:bottom. That body copied again by f5: the copy's merged bottom carries f5:copy#f1:bottom once.
  const cylinder = { id: 'f1', type: 'cylinder', operation: 'new', placement: { origin: 'XY' }, u: 0, v: 0, diameter: 20, height: 20 };
  const copy = { id: 'f3', type: 'move', bodies: ['f1'], t: [10, 0, 0], r: [0, 0, 0], pivot: [0, 0, 0], copy: true };
  const bridge = { id: 'f4', type: 'box', operation: 'join', placement: { origin: 'XY' }, u: 2, v: -2, length: 6, width: 4, height: 4, lift: 8 };
  const again = { id: 'f5', type: 'move', bodies: ['f1'], t: [0, 40, 0], r: [0, 0, 0], pivot: [0, 0, 0], copy: true };
  const joined = run([cylinder, copy, bridge]);
  assert.deepEqual(joined.bodies.map((body) => body.id), ['f1']);
  assert.ok(joined.faces.some((face) => JSON.stringify(face.name?.faces) === JSON.stringify(['f1:bottom', 'f3:copy#f1:bottom'])), 'the merged bottom');
  const mesh = run([cylinder, copy, bridge, again]);
  const bottom = faceNamed(mesh, 'f5:copy#f1:bottom', 'f5:copy:f1');
  assert.equal(validFaceName(bottom.name), true);
  // A sketch, a Hole and a face Extrude on that face, and a fillet on its rim: valid references, and they build.
  const sketch = { ...circleSketch(2, [5, -40], { id: 'f6' }), placement: placementOn(bottom) };
  const hole = { id: 'f7', type: 'hole', placement: 'point', face: faceObject(bottom), point: [5, 40, 0], holeType: 'simple', tap: 'simple', diameter: 2, extent: 'distance', depth: 3, drillPoint: 'flat' };
  const push = { id: 'f8', type: 'extrude', body: bottom.body, plane: bottom.plane, pivot: [...bottom.center], faceRef: exactFaceReference(bottom, { named: true }), distance: 2, operation: 'join' };
  const rim = mesh.edges.find((edge) => edge.body === 'f5:copy:f1' && edge.name?.faces.some((set) => JSON.stringify(set) === JSON.stringify(['f5:copy#f1:bottom'])));
  assert.ok(rim, 'an edge of the merged bottom');
  const round = { id: 'f9', type: 'round', body: 'f5:copy:f1', kind: 'fillet', size: 0.5, edges: [{ a: rim.a, m: rim.m, b: rim.b, d: rim.d, name: rim.name }] };
  for (const step of [sketch, hole, push, round]) assert.doesNotThrow(() => validateFeature(step), `${step.id} is a valid reference`);
  const model = [cylinder, copy, bridge, again];
  assert.ok(run([...model, round]).faces.some((face) => face.round === 'f9' && face.body === 'f5:copy:f1'), 'the fillet is on the copy\'s merged bottom');
  near(run([...model, hole]).bodies.find((body) => body.id === 'f5:copy:f1').volume, run(model).bodies.find((body) => body.id === 'f5:copy:f1').volume - Math.PI * 3, 'the hole in it');
  assert.ok(run([...model, push]).volume > run(model).volume, 'the face pushed out');
});

test('a face pushed ten times over keeps side names of one length: a side face and a side edge picked after each push are stored', () => {
  const features = base();
  const names = [];
  for (let push = 0; push < 10; push++) {
    const id = `f${3 + push}`;
    const mesh = run(features);
    const top = mesh.faces.filter((face) => face.body === 'f2' && face.plane?.axis === 'z' && face.plane.sign === 1).sort((a, b) => b.plane.offset - a.plane.offset)[0];
    near(top.plane.offset, 10 + 2 * push, 'the top');
    features.push({ id, type: 'extrude', body: 'f2', plane: top.plane, pivot: [...top.center], faceRef: exactFaceReference(top, { named: true }), distance: 2, operation: 'join' });
    const pushed = run(features);
    // The side beside the sketch's right side: named after f2's wall however many pushes lie between.
    const side = pushed.faces.find((face) => face.body === 'f2' && face.name?.faces.includes(`${id}:beside:f2:side:e2`));
    assert.ok(side, `${id}'s side beside the right wall`);
    names.push(...pushed.faces.flatMap((face) => face.name?.faces ?? []));
    assert.ok(names.every((name) => name.length <= 40), `names stay short after ${push + 1} pushes`);
    const tab = { ...circleSketch(1, [5, 3], { id: 'f90' }), placement: placementOn(side) };
    // The side merged into f2's right wall: its edges are named by the wall's own name (as before sides were named).
    const edge = pushed.edges.find((item) => item.body === 'f2' && item.name?.faces.some((set) => JSON.stringify(set) === JSON.stringify(['f2:side:e2'])) && Math.abs(item.m[2] - (10 + 2 * push + 2)) < 1e-9);
    assert.ok(edge, `an edge of ${id}'s side at its top`);
    const round = { id: 'f91', type: 'round', body: 'f2', kind: 'fillet', size: 0.5, edges: [{ a: edge.a, m: edge.m, b: edge.b, d: edge.d, name: edge.name }] };
    assert.doesNotThrow(() => { validateFeature(tab); validateFeature(round); }, `picks after ${push + 1} pushes are valid`);
    const rounded = run([...features, round]);
    assert.ok(rounded.faces.some((face) => face.round === 'f91'), `the fillet on the side edge after ${push + 1} pushes`);
  }
});

test('sketch text placed on a face follows the face, and its letters are embossed on the face where it now is', () => {
  const top = faceNamed(run(base()), 'f2:end');
  const made = createText({ ...emptySketch({ frame: top.plane, name: storedFaceName(top.name, top.body) }), id: 'f3' }, { at: [2, 2], font: 'Cantarell', height: 5, text: 'AB8' });
  assert.ok(made.ok, made.error);
  const emboss = extrude(made.sketch, 'f4', 1, 'join');
  emboss.profiles = [`text:${made.id}`];
  const flat = run([...base(), made.sketch, emboss]);
  const letters = flat.volume - 2000;
  assert.ok(letters > 5, `the letters' volume ${letters}`);
  const taller = run([...base({ distance: 14 }), made.sketch, emboss]);
  assert.deepEqual(taller.faceRefresh.f3.placement.frame, { axis: 'z', sign: 1, offset: 14 });
  near(boundsOf(taller, 'f2').max[2], 15, 'the letters stand on the taller top');
  near(taller.volume, 2800 + letters, 'the same letters', 1e-9);
});

test('ten New Body pushes, each of the one before: edges between two sides are named by the sides, and stay short', () => {
  const features = base();
  let body = 'f2';
  for (let push = 0; push < 10; push++) {
    const id = `f${3 + push}`;
    const mesh = run(features);
    const top = mesh.faces.filter((face) => face.body === body && face.plane?.axis === 'z' && face.plane.sign === 1).sort((a, b) => b.plane.offset - a.plane.offset)[0];
    features.push({ id, type: 'extrude', body, plane: top.plane, pivot: [...top.center], faceRef: exactFaceReference(top, { named: true }), distance: 2, operation: 'new' });
    body = id;
    const pushed = run(features);
    // A vertical edge of the new body between its sides beside the sketch's right and top sides (e2, e3).
    const edge = pushed.edges.find((item) => item.body === id && JSON.stringify(item.name?.faces) === JSON.stringify([[`${id}:beside:f2:side:e2`], [`${id}:beside:f2:side:e3`]]));
    assert.ok(edge, `${id}: the edge between two sides, named by them`);
    assert.ok(pushed.faces.flatMap((face) => face.name?.faces ?? []).every((name) => name.length <= 40), `names stay short after ${push + 1} pushes`);
    const round = { id: 'f91', type: 'round', body: id, kind: 'fillet', size: 0.5, edges: [{ a: edge.a, m: edge.m, b: edge.b, d: edge.d, name: edge.name }] };
    assert.doesNotThrow(() => validateFeature(round));
    assert.ok(run([...features, round]).faces.some((face) => face.round === 'f91' && face.body === id), `the fillet after ${push + 1} pushes`);
  }
});
