// An Extrude of sketch profiles and flat faces together (Fusion's mixed Extrude; extrude.js isMixedExtrude), against the real OCCT
// kernel. The main check: where the order of the items does not matter, one mixed step gives exactly what two steps with the same
// options give (one for the profiles, one for the faces): the same bodies, volumes, face counts and boxes. Where it would matter
// (the tools meet), the tools are united first and the operation applied once. Its face references follow upstream edits like a
// face Extrude's, a face that is really gone is the repairable error, and a document with a mixed step is file version 21.
import assert from 'node:assert/strict';
import { before, test } from 'node:test';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { createDocumentEvaluator, evaluateDocument, initializeKernel } from '../src/kernel.js';
import { describeFeature, featureEqual, resolveFeatures, validateFeature } from '../src/document.js';
import { facePartOf, isMixedExtrude, mixedFromProfiles, profilePartOf, withExtrudeProfiles } from '../src/extrude.js';
import { analyzeSketch } from '../src/sketch-profiles.js';
import { exactFaceReference } from '../src/face-reference.js';
import { applyFaceRefresh, storedFaceName } from '../src/face-names.js';
import { frameOf, toPlaneCoordinates } from '../src/frames.js';
import { dependencyGraph } from '../src/timeline.js';
import { PROJECT_VERSION, parseProject, projectVersionFor, serializeProject } from '../src/project.js';
import { createText } from '../src/sketch-text-edit.js';
import { emptySketch } from '../src/sketch-model.js';
import { circleSketch, rectangle } from './sketch-fixtures.js';

before(async () => initializeKernel({ wasmBinary: await readFile(fileURLToPath(import.meta.resolve('replicad-opencascadejs/wasm'))) }));

const run = (features) => evaluateDocument(resolveFeatures(features));
const keys = (sketch) => analyzeSketch(sketch).profiles.map((profile) => profile.key);
const near = (actual, expected, what, tolerance = 1e-6) => assert.ok(Math.abs(actual - expected) <= tolerance * Math.max(1, Math.abs(expected)), `${what}: ${actual} vs ${expected}`);
const faceNamed = (mesh, name, body = null) => {
  const found = mesh.faces.filter((face) => JSON.stringify(face.name?.faces) === JSON.stringify([name]) && (!body || face.body === body));
  assert.equal(found.length, 1, `expected one face named ${name}, found ${found.length}`);
  return found[0];
};
const boxOf = (mesh, body) => {
  const faces = mesh.faces.filter((face) => face.body === body);
  return [0, 1, 2].map((axis) => [Math.min(...faces.map((face) => face.bounds.min[axis])), Math.max(...faces.map((face) => face.bounds.max[axis]))]);
};
// Every body of a mesh as { volume, faces, box }, in a stable order (by volume, then box), ids left out: the steps compared make the
// same bodies under different ids when they are New Bodies.
const shapeOf = (mesh, withIds = false) => mesh.bodies.map((body) => ({ ...(withIds ? { id: body.id } : {}), volume: body.volume, faces: mesh.faces.filter((face) => face.body === body.id).length, box: boxOf(mesh, body.id) }))
  .sort((a, b) => a.volume - b.volume || a.box.flat().join() .localeCompare(b.box.flat().join()));
const sameShapes = (actual, expected, what, withIds = true) => {
  const a = shapeOf(actual, withIds), e = shapeOf(expected, withIds);
  assert.equal(a.length, e.length, `${what}: body count`);
  a.forEach((body, index) => {
    const other = e[index];
    if (withIds) assert.equal(body.id, other.id, `${what}: body ${index}`);
    assert.equal(body.faces, other.faces, `${what}: faces of body ${index}`);
    near(body.volume, other.volume, `${what}: volume of body ${index}`, 1e-9);
    body.box.flat().forEach((value, at) => near(value, other.box.flat()[at], `${what}: box of body ${index}`, 1e-9));
  });
};

// The part: a 20 x 10 rectangle (sketch f1) extruded 10 up (f2: x 0..20, y 0..10, z 0..10, its faces named), and a box f8 beside it
// under the XY plane (x 35..45, y 0..10, z -10..0). Sketch f3 on XY holds a circle of radius 3 at (40, 5), over f8.
const base = ({ width = 20, distance = 10 } = {}) => {
  const sketch = rectangle(width, 10, { id: 'f1' });
  return [sketch, { id: 'f2', type: 'profile-extrude', sketch: 'f1', profiles: keys(sketch), operation: 'new', distance },
    { id: 'f8', type: 'box', operation: 'new', placement: { origin: 'XY' }, u: 35, v: 0, length: 10, width: 10, height: 10, lift: -10 }];
};
const circle = circleSketch(3, [40, 5], { id: 'f3' });
const topOf = (mesh) => faceNamed(mesh, 'f2:end');
const faceItem = (face) => ({ body: face.body, plane: face.plane, pivot: [...face.center], faceRef: exactFaceReference(face, { named: true }) });
// One mixed step `x`: f2's top face and the circle's profile, with `rest` (operation, distance, options, targets).
const mixed = (top, rest = {}) => ({ id: 'f20', type: 'extrude', ...faceItem(top), sketch: 'f3', profiles: keys(circle), operation: 'join', distance: 5, ...rest });
// The same as two steps: the profiles (`p`), then the faces (`q`), each with the same options.
const twoSteps = (top, rest = {}, targets = {}) => [
  { ...profilePartOf(mixed(top, rest)), id: 'f21', ...(targets.p ? { targets: targets.p } : {}) },
  { ...facePartOf(mixed(top, rest)), id: 'f22', ...(targets.q ? { targets: targets.q } : {}) },
];
const strip = (feature) => { const { targets: _targets, ...rest } = feature; return rest; };

// ---- The recipe -----------------------------------------------------------------------------------------------------------
test('a mixed step is validated, compared, described and split into its two pure steps', () => {
  const top = topOf(run(base()));
  const step = mixed(top);
  validateFeature(step);
  assert.equal(isMixedExtrude(step), true);
  assert.equal(isMixedExtrude(facePartOf(step)), false);
  assert.throws(() => validateFeature({ ...step, profiles: [] }), /at least one distinct sketch profile/);
  assert.throws(() => validateFeature({ ...step, profiles: ['a', 'a'] }), /distinct/);
  assert.throws(() => validateFeature({ ...step, sketch: '' }), /sketch/);
  assert.throws(() => validateFeature({ ...step, sketch: undefined }), /sketch/);
  assert.throws(() => validateFeature({ ...step, curves: ['e1'], thin: { thickness: 1, location: 'center' } }), /Open sketch curves/);
  // The plain face rule (Join pushes out, Cut pushes in) is a pure face step's only: a profile has no inside or outside.
  assert.throws(() => validateFeature({ ...facePartOf(step), distance: -5 }), /Join extrudes outward/);
  validateFeature({ ...step, distance: -5 });
  validateFeature({ ...step, operation: 'cut', distance: 5 });
  assert.equal(featureEqual(step, mixed(top)), true);
  assert.equal(featureEqual(step, facePartOf(step)), false);
  assert.equal(featureEqual(step, { ...step, profiles: [...step.profiles, 'other'] }), false);
  assert.equal(featureEqual(step, { ...step, sketch: 'f9' }), false);
  assert.equal(describeFeature(step), 'Extrude · Join · 5 mm · 1 profile + 1 face');
  assert.equal(describeFeature(facePartOf(step)), 'Extrude · Join · 5 mm', 'the face part reads as a face Extrude always did');
  // Taking every face away gives the sketch-profile Extrude, stored as one is; taking every profile away the face Extrude.
  const profile = profilePartOf({ ...step, taper: 3, expressions: { distance: '2 + 3' }, targets: ['f2', 'f8'] });
  assert.deepEqual(profile, { id: 'f20', type: 'profile-extrude', sketch: 'f3', profiles: keys(circle), operation: 'join', distance: 5, taper: 3, expressions: { distance: '2 + 3' }, targets: ['f2', 'f8'] });
  validateFeature(profile);
  const face = withExtrudeProfiles(step, 'f3', []);
  assert.equal('sketch' in face || 'profiles' in face, false);
  assert.deepEqual(face, facePartOf(step));
  // A sketch-profile Extrude with faces added is the mixed step, its first face on top.
  const back = mixedFromProfiles(profile, [faceItem(top)]);
  assert.deepEqual(strip(back), strip({ ...step, taper: 3, expressions: { distance: '2 + 3' } }));
  assert.deepEqual(back.targets, ['f2', 'f8']);
  assert.equal(mixedFromProfiles(profile, [faceItem(top), { body: 'f8', plane: { axis: 'z', sign: 1, offset: 0 }, pivot: [40, 5, 0] }]).extraFaces.length, 1);
  // The step reads its sketch: deleting the sketch takes it along, and editing the sketch rebuilds it.
  assert.ok(dependencyGraph([...base(), circle, step]).get('f20').has('f3'));
  assert.ok(dependencyGraph([...base(), circle, step]).get('f20').has('f2'));
});

// ---- The same as two steps where the order does not matter ------------------------------------------------------------------
test('Join: the top face up and the circle up onto f8, as one step or as two', () => {
  const top = topOf(run(base()));
  // Without Objects (every body the tools reach, as documents made before the list existed), and with them.
  for (const [rest, targets] of [[{}, {}], [{ targets: ['f2', 'f8'] }, { p: ['f8'], q: ['f2'] }]]) {
    const one = run([...base(), circle, mixed(top, rest)]);
    const two = run([...base(), circle, ...twoSteps(top, rest, targets)]);
    sameShapes(one, two, `Join ${JSON.stringify(rest)}`);
    near(one.volume, 2000 + 1000 + 1000 + Math.PI * 9 * 5, 'the volume', 1e-3);
    assert.deepEqual(one.bodies.map((body) => body.id).sort(), ['f2', 'f8'], 'each tool fused into the body it reaches, ids kept');
  }
});

test('Cut, Intersect and New Body give what two steps give', () => {
  const top = topOf(run(base()));
  const cut = run([...base(), circle, mixed(top, { operation: 'cut', distance: -4, targets: ['f2', 'f8'] })]);
  sameShapes(cut, run([...base(), circle, ...twoSteps(top, { operation: 'cut', distance: -4 }, { p: ['f8'], q: ['f2'] })]), 'Cut');
  near(cut.volume, 1200 + 1000 - Math.PI * 9 * 4, 'the cut volume', 1e-3);
  const intersect = run([...base(), circle, mixed(top, { operation: 'intersect', distance: -4, targets: ['f2', 'f8'] })]);
  sameShapes(intersect, run([...base(), circle, ...twoSteps(top, { operation: 'intersect', distance: -4 }, { p: ['f8'], q: ['f2'] })]), 'Intersect');
  near(intersect.volume, 800 + Math.PI * 9 * 4, 'only the overlaps are kept', 1e-3);
  for (const operation of ['new', 'new-component']) {
    const made = run([...base(), circle, mixed(top, { operation, distance: 5 })]);
    sameShapes(made, run([...base(), circle, ...twoSteps(top, { operation, distance: 5 })]), operation, false);
    assert.deepEqual(made.bodies.map((body) => body.id), ['f2', 'f8', 'f20', 'f20.2'], 'one new body per item: the faces\' first');
  }
});

test('every option applies to the mix with the same meaning: each item along its own normal', () => {
  const top = topOf(run(base()));
  // The side of f8 (+x at x = 45) as a second face: it runs along +x while the top and the circle run along +z.
  const mesh = run(base());
  const side = mesh.faces.find((face) => face.body === 'f8' && face.plane?.axis === 'x' && face.plane.sign === 1);
  const options = [
    { taper: 5 },
    { direction: 'symmetric', distance: 3 },
    { direction: 'symmetric', measurement: 'whole', distance: 6 },
    { direction: 'two', distance: 3, side2: { distance: 2 } },
    { direction: 'two', distance: 3, side2: { distance: 2, taper: -4 }, taper: 6 },
    { start: { type: 'offset', offset: 2 } },
    { start: { type: 'object', object: { kind: 'plane', ref: { origin: 'XY' } } }, distance: 5 },
    { extent: { type: 'object', object: { kind: 'plane', ref: { origin: 'XY' } } }, start: { type: 'offset', offset: 3 } },
    { extent: { type: 'all', flip: true }, operation: 'new' },
    { thin: { thickness: 0.5, location: 'side1' } },
  ];
  for (const rest of options) {
    const operation = rest.operation ?? 'new';
    // A plane object runs along the side's normal (+x), and nothing lies beyond the side for All: the side refuses those as a pure
    // face step would, so they go without it.
    const crossing = !rest.start?.object && !rest.extent?.object && rest.extent?.type !== 'all';
    const step = { ...mixed(top, { ...rest, operation }), ...(crossing ? { extraFaces: [faceItem(side)] } : {}) };
    const one = run([...base(), circle, step]);
    const two = run([...base(), circle, { ...profilePartOf(step), id: 'f21' }, { ...facePartOf(step), id: 'f22' }]);
    sameShapes(one, two, JSON.stringify(rest), false);
  }
});

test('every option with Join and with Cut gives what two steps give', () => {
  const top = topOf(run(base()));
  const xy = { kind: 'plane', ref: { origin: 'XY' } };
  // The top of f2 and the circle over f8, each tool reaching only its own body (Objects split the same way over the two steps).
  const cases = {
    join: [
      { taper: 5 },
      { direction: 'symmetric', distance: 3 },
      { direction: 'two', distance: 3, side2: { distance: 2 } },
      { direction: 'two', distance: 3, side2: { distance: 2, taper: -4 }, taper: 6 },
      { start: { type: 'offset', offset: -2 } },
      { start: { type: 'object', object: xy }, distance: 5 },
      { extent: { type: 'object', object: xy }, start: { type: 'offset', offset: 3 } },
      { extent: { type: 'all', flip: true } },
    ],
    cut: [
      { taper: 5, distance: -4 },
      { direction: 'symmetric', distance: 3 },
      { direction: 'two', distance: 3, side2: { distance: 2 } },
      { direction: 'two', distance: 3, side2: { distance: 2, taper: -4 }, taper: 6 },
      { start: { type: 'offset', offset: 2 }, distance: -4 },
      { extent: { type: 'object', object: xy }, start: { type: 'offset', offset: -3 } },
      { extent: { type: 'all', flip: true } },
    ],
  };
  const before = run([...base(), circle]);
  for (const [operation, options] of Object.entries(cases)) {
    for (const rest of options) {
      const what = `${operation} ${JSON.stringify(rest)}`;
      const step = mixed(top, { ...rest, operation, targets: ['f2', 'f8'] });
      validateFeature(step);
      const one = run([...base(), circle, step]);
      sameShapes(one, run([...base(), circle, ...twoSteps(top, { ...rest, operation }, { p: ['f8'], q: ['f2'] })]), what);
      assert.ok(Math.abs(one.volume - before.volume) > 1, `${what}: the step changed the model`);
    }
  }
  // From Object with Cut: on these bodies one item alone would remove nothing from XY up or down (two steps would refuse it, one
  // step cuts with the union), so a circle over f2 and the top, both cut from XY up into f2.
  const low = circleSketch(3, [10, 5], { id: 'f4' });
  const from = { ...mixed(top, { operation: 'cut', distance: 4, start: { type: 'object', object: xy }, targets: ['f2'] }), sketch: 'f4', profiles: keys(low) };
  const fromOne = run([...base(), low, from]);
  sameShapes(fromOne, run([...base(), low, { ...profilePartOf(from), id: 'f21' }, { ...facePartOf(from), id: 'f22' }]), 'cut from XY');
  near(fromOne.volume, 1200 + 1000, 'f2 cut from z = 0 to 4', 1e-9);
});

test('Join: a profile that reaches a body only through the face\'s prism is fused with it', () => {
  // A circle on a plane 12 above XY, over f2: its 5 mm prism (z 12..17) touches no body, only the top's prism (z 10..15). The
  // faces' tools are joined first, so the profile's reaches f2 through it: the same as the face step, then the profile step.
  const top = topOf(run(base()));
  const high = { ...circleSketch(3, [10, 5], { id: 'f4' }), placement: { frame: { axis: 'z', sign: 1, offset: 12 } } };
  const step = { ...mixed(top, { targets: ['f2'] }), sketch: 'f4', profiles: keys(high) };
  const one = run([...base(), high, step]);
  sameShapes(one, run([...base(), high, { ...facePartOf(step), id: 'f21' }, { ...profilePartOf(step), id: 'f22' }]), 'the face, then the profile');
  near(one.volume, 2000 + 1000 + 1000 + Math.PI * 9 * 2, 'f2, its top pushed up 5 and the circle above it, and f8', 1e-6);
  assert.deepEqual(one.bodies.map((body) => body.id), ['f2', 'f8'], 'one body: everything fused into f2');
  // On its own (or before the face) the profile reaches no body in Objects.
  assert.throws(() => run([...base(), high, { ...profilePartOf(step), id: 'f22' }]), /Join needs the new shape to touch or overlap one of the bodies in Objects/);
});

// ---- Where the order would matter ------------------------------------------------------------------------------------------
test('tools that meet are united first and the operation is applied once', () => {
  const mesh = run(base());
  const top = topOf(mesh);
  // A 4 x 6 rectangle on f2's +x side (x = 20), level with the top: its Join along +x ends coplanar with the top face, so made as
  // two steps (the profile first) the top face would grow to cover it before it is pushed. One step pushes the top as it was picked.
  const side = faceNamed(mesh, 'f2:side:e2');
  const plane = side.plane;
  const corner = (x, y, z) => toPlaneCoordinates(plane, [x, y, z]);
  const [a, b] = [corner(20, 3, 4), corner(20, 7, 10)];
  const lo = [Math.min(a[0], b[0]), Math.min(a[1], b[1])], hi = [Math.max(a[0], b[0]), Math.max(a[1], b[1])];
  const tab = { ...rectangle(hi[0] - lo[0], hi[1] - lo[1], { id: 'f4', u: lo[0], v: lo[1] }), placement: { frame: plane, name: storedFaceName(side.name, side.body) } };
  assert.ok(frameOf(plane).normal[0] > 0.99, 'the side faces +x');
  const step = { ...mixed(top), sketch: 'f4', profiles: keys(tab), distance: 5 };
  const one = run([...base(), tab, step]);
  near(one.volume, 2000 + 1000 + 1000 + 4 * 6 * 5, 'the body, f8, the pushed top and the tab', 1e-9);
  assert.deepEqual(boxOf(one, 'f2'), [[0, 25], [0, 10], [0, 15]]);
  // The order would matter: the profile first, then the top face (now 25 long) pushed up.
  const profileFirst = run([...base(), tab, { ...profilePartOf(step), id: 'f21' }, { ...facePartOf(step), id: 'f22' }]);
  assert.ok(profileFirst.volume > one.volume + 1, 'made as two steps the result depends on their order');
  // United first: exactly the union of the two tools (built as New Bodies on the model before the step) with the body.
  const united = run([...base(), tab, { ...profilePartOf(step), id: 'f21', operation: 'new' }, { ...facePartOf(step), id: 'f22', operation: 'new' },
    { id: 'f23', type: 'combine', target: 'f2', tools: ['f21', 'f22'], operation: 'join', keep: false }]);
  near(one.volume, united.volume, 'the union of the tools', 1e-9);
  // Cut: the top slab and a pocket under the top in the side, overlapping each other, removed once.
  const cut = run([...base(), tab, { ...step, operation: 'cut', distance: -4 }]);
  near(cut.volume, 2000 + 1000 - 20 * 10 * 4 - 4 * 4 * 2, 'the slab and the part of the pocket under it: their overlap once', 1e-9);
  near(boxOf(cut, 'f2')[2][1], 6, 'the top is cut down to z = 6');
});

// ---- Objects and the kernel's inference --------------------------------------------------------------------------------------
test('a new mixed step lists the faces\' own bodies first, then the shown bodies its tools reach', () => {
  const top = topOf(run(base()));
  const evaluator = createDocumentEvaluator();
  try {
    const features = resolveFeatures([...base(), circle, mixed(top)]);
    let result = evaluator.evaluate(features, { inferProfileOperation: 'f20', keepOperation: true, inferTargets: { hidden: [] } });
    assert.equal(result.operation, 'join', 'the operation shown is kept');
    assert.deepEqual(result.targets, ['f2', 'f8']);
    // f8 hidden: only the face's own body is listed, and the circle, which reaches no listed body, is refused as a profile Extrude's
    // Join that reaches nothing is (never fused into a hidden body).
    assert.throws(() => evaluator.evaluate(features, { inferProfileOperation: 'f20', keepOperation: true, inferTargets: { hidden: ['f8'] } }), /touch or overlap/);
    // New Body lists nothing.
    result = evaluator.evaluate(resolveFeatures([...base(), circle, mixed(top, { operation: 'new' })]), { inferProfileOperation: 'f20', keepOperation: true, inferTargets: { hidden: [] } });
    assert.deepEqual(result.targets, []);
  } finally { evaluator.dispose(); }
});

test('Solid Pattern (Features) repeats a mixed step\'s faces and profiles together', () => {
  const top = topOf(run(base()));
  // Join (a face Extrude Cut repeated by a pattern is refused on its own today, as a pure step: nothing of this change).
  const step = mixed(top, { operation: 'join', distance: 2, targets: ['f2', 'f8'] });
  const along = (id, objects) => ({ id, type: 'pattern', kind: 'rectangular', objectType: 'features', objects, directions: [{ reference: { origin: 'Y' }, count: 2, spacing: 3 }] });
  validateFeature(along('f24', ['f20']));
  const one = run([...base(), circle, step, along('f24', ['f20'])]);
  // The same as the two steps, each repeated by its own pattern.
  const [profile, face] = twoSteps(top, { operation: 'join', distance: 2 }, { p: ['f8'], q: ['f2'] });
  const two = run([...base(), circle, profile, face, along('f24', ['f21']), along('f25', ['f22'])]);
  sameShapes(one, two, 'the repeated join');
  assert.ok(one.volume > run([...base(), circle, step]).volume + 1, 'the pattern repeats both tools');
});

// ---- References ---------------------------------------------------------------------------------------------------------------
test('the faces follow upstream edits by their names, and a face that is really gone is the repairable error', () => {
  const top = topOf(run(base()));
  const step = mixed(top);
  for (const [distance, width] of [[14, 20], [6, 26]]) {
    const result = run([...base({ distance, width }), circle, step]);
    near(boxOf(result, 'f2')[2][1], distance + 5, `the top pushed from z = ${distance}`);
    near(result.volume, width * 10 * (distance + 5) + 1000 + Math.PI * 9 * 5, 'the volume', 1e-3);
    const fields = result.faceRefresh?.f20;
    assert.ok(fields?.faceRef && fields.plane && fields.pivot, 'the face reference is brought up to date');
    assert.equal(fields.sketch, undefined, 'the profiles are not touched');
    // The brought-up-to-date recipe rebuilds the same model, and keeps the profiles.
    const stored = applyFaceRefresh([...base({ distance, width }), circle, step], result.faceRefresh);
    assert.deepEqual(stored.at(-1).profiles, step.profiles);
    near(run(stored).volume, result.volume, 'the stored recipe', 1e-12);
  }
  // The top slab cut away: the top face is gone. The step fails by name; it is never built from the circle alone.
  const slab = { id: 'f9', type: 'box', operation: 'cut', placement: { origin: 'XY' }, u: -5, v: -5, length: 30, width: 20, height: 0.5, lift: 9.5 };
  assert.throws(() => run([...base(), slab, circle, step]), (error) => error.featureId === 'f20' && /no longer exists|no longer matches/.test(error.message));
  // A profile that is gone is the profile Extrude's error.
  assert.throws(() => run([...base(), circle, { ...step, profiles: ['nothing'] }]), (error) => error.featureId === 'f20' && /profile/.test(error.message));
  // The sketch deleted: the sketch-profile Extrude's error.
  assert.throws(() => resolveFeatures([...base(), step]), /sketch this extrude uses no longer exists/);
});

test('a profile on a sketch placed on the face follows it too, as one step', () => {
  const mesh = run(base());
  const top = topOf(mesh);
  // A circle on f2's top face, and the top of f8, extruded up together.
  const onTop = { ...circleSketch(2, [5, 5], { id: 'f4' }), placement: { frame: top.plane, name: storedFaceName(top.name, top.body) } };
  const gTop = mesh.faces.find((face) => face.body === 'f8' && face.plane?.axis === 'z' && face.plane.sign === 1);
  const step = { id: 'f20', type: 'extrude', ...faceItem(gTop), sketch: 'f4', profiles: keys(onTop), operation: 'join', distance: 3 };
  for (const distance of [10, 13]) {
    const result = run([...base({ distance }), onTop, step]);
    near(boxOf(result, 'f2')[2][1], distance + 3, 'the boss stands on the top where it now is');
    near(result.volume, 200 * distance + 1000 + 300 + Math.PI * 4 * 3, 'the volume', 1e-3);
  }
});

// ---- Text profiles ---------------------------------------------------------------------------------------------------------
test('sketch text (whole text, one letter) mixes with faces like any profile', () => {
  const mesh = run(base());
  const gTop = mesh.faces.find((face) => face.body === 'f8' && face.plane?.axis === 'z' && face.plane.sign === 1);
  const top = topOf(mesh);
  const made = createText({ ...emptySketch({ frame: top.plane, name: storedFaceName(top.name, top.body) }), id: 'f4' }, { at: [2, 2], font: 'Cantarell', height: 5, text: 'AB8' });
  assert.ok(made.ok, made.error);
  const letters = keys(made.sketch);
  for (const profiles of [[`text:${made.id}`], [letters[0]]]) {
    const step = { id: 'f20', type: 'extrude', ...faceItem(gTop), sketch: 'f4', profiles, operation: 'join', distance: 1, targets: ['f8', 'f2'] };
    validateFeature(step);
    const one = run([...base(), made.sketch, step]);
    const two = run([...base(), made.sketch, { ...profilePartOf(step), id: 'f21', targets: ['f2'] }, { ...facePartOf(step), id: 'f22', targets: ['f8'] }]);
    sameShapes(one, two, `text ${profiles[0]}`);
    assert.ok(one.volume > 2000 + 1000 + 100 + 1, 'the letters stand on the top');
  }
});

// ---- The file ------------------------------------------------------------------------------------------------------------------
test('a document with a mixed step is file version 21; one without keeps its version; an older app refuses it', () => {
  const top = topOf(run(base()));
  const plain = [...base(), circle, ...twoSteps(top)];
  const before = projectVersionFor(plain);
  assert.ok(before < 20, 'pure steps keep their version');
  const features = [...base(), circle, mixed(top, { targets: ['f2', 'f8'] })];
  assert.equal(projectVersionFor(features), 21);
  assert.equal(PROJECT_VERSION, 21);
  const text = serializeProject({ name: 'Mixed', features, timelinePosition: features.length }, { now: new Date(0) });
  assert.equal(JSON.parse(text).version, 21);
  const project = parseProject(text);
  const opened = (project.document ?? project).features;
  assert.deepEqual(opened, features);
  near(run(opened).volume, run(features).volume, 'reopened', 0);
  // An app that reads up to 19 (or one with drawing sheets, 20) refuses it with the newer-version message; this app refuses 22
  // the same way.
  for (const version of [22]) assert.throws(() => parseProject(text.replace('"version":21', `"version":${version}`)), /newer Idea Foundry/);
  assert.ok(JSON.parse(text).version > 19);
});

test('pure sketch-profile and pure face Extrudes are stored and rebuilt exactly as before', async () => {
  // A file as the app saved it before mixed Extrudes existed (version 18): a profile Extrude with a taper and Objects, a face Extrude
  // of two faces with named references and Objects, and a plain face Cut. The expected values are measured on main without mixed
  // Extrudes (f34c6e5, after Booleans moved onto independent copies of their bodies, which moved the volumes in their last digit),
  // where saving the document again also gives this file byte for byte.
  const text = await readFile(new URL('./fixtures/pure-extrudes-v18.foundry.json', import.meta.url), 'utf8');
  const project = parseProject(text);
  const features = (project.document ?? project).features;
  assert.equal(features.some(isMixedExtrude), false);
  const mesh = run(features);
  assert.equal(mesh.volume, 3302.636915552242);
  assert.deepEqual(mesh.bodies.map((body) => [body.id, body.volume]), [['f2', 2040], ['f3', 1262.636915552242]]);
  assert.equal(mesh.faces.length, 14);
  // Saved again it is the same file, version 18.
  assert.equal(serializeProject({ name: 'Pure extrudes', features, timelinePosition: features.length }, { now: new Date(Date.UTC(2026, 0, 1)), app: 'test' }) + '\n', text);
});
