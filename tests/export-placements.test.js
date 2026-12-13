// Instances in STEP and 3MF export (docs/INSTANCES.md, A3), against the real OCCT kernel: a definition and its instances with the
// same appearance are written as one exact STEP part placed several times (read back through OCCT and checked vertex by vertex
// against the exact bodies), and as one 3MF mesh object with transformed build items (the package is read back and every item's
// transformed mesh compared with the body's own). Different appearances, independent copies and placements that cannot be written
// faithfully keep geometry of their own; STL is unchanged.
import assert from 'node:assert/strict';
import { before, test } from 'node:test';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { cast, deserializeShape, getOC, iterTopo, makeBox, measureVolume } from 'replicad';
import { createDocumentEvaluator, initializeKernel } from '../src/kernel.js';
import { resolveFeatures } from '../src/document.js';
import { readExactBodies } from '../src/brep-transfer.js';
import { readSTEP } from '../src/imported-brep.js';
import { describeStepExport, stepRequest } from '../src/step-export.js';
import { writeStepFile } from '../src/step-export-kernel.js';
import { buildThreeMF, describeExport, sharedObjects, threeMFTransform } from '../src/threemf.js';
import { buildBinarySTL } from '../src/stl-transfer.js';
import { collectExportBodies } from '../src/export-mesh.js';
import { appearanceKey, appliedPlacement, isRigidPlacement, placementGroups } from '../src/export-placements.js';
import { IDENTITY } from '../src/joint-math.js';
import { readStepStructure } from './step-structure.js';
import { readPackage, signedVolume } from './threemf-helpers.js';

before(async () => initializeKernel({ wasmBinary: await readFile(fileURLToPath(import.meta.resolve('replicad-opencascadejs/wasm'))) }));

const box = (id = 'f1', u = 0, rest = {}) => ({ id, type: 'box', operation: 'new', placement: { origin: 'XY' }, u, v: 0, length: 30, width: 20, height: 10, ...rest });
// An off-centre hole, so no placement can be mistaken for another by the body's extent alone.
const hole = (id, u = 8, v = 6) => ({ id, type: 'cylinder', operation: 'cut', placement: { origin: 'XY' }, u, v, diameter: 6, height: 30 });
const place = (id, t, r = [0, 0, 0], pivot = [0, 0, 0], bodies = ['f1']) => ({ id, type: 'instance', of: 'component-1', bodies, transform: { t, r, pivot } });
const ring = (id, count = 4) => ({ id, type: 'pattern', kind: 'circular', objectType: 'components', objects: ['component-1'], bodies: ['f1'], compute: 'identical', suppressed: [], axis: { vector: [0, 0, 1], point: [-40, -40, 0] }, count, angle: 360 });
const component = (id, name, rest = {}) => ({ id, name, parent: 'root', hidden: false, color: null, ...rest });
const metadataOf = (list) => ({ assembly: { version: 1, components: [{ id: 'root', name: 'Root', parent: null, hidden: false, color: null }, ...list.map(([id, name]) => component(id, name))], owners: list.map(([id, , body]) => ({ body, component: id })) } });
const FINE = { tolerance: 0.01, angularTolerance: 0.1 };

// The world positions of a shape's vertices, sorted, for comparing placements exactly.
function vertices(shape) {
  const oc = getOC();
  const out = [];
  for (const vertex of iterTopo(shape.wrapped, 'vertex')) { const p = oc.BRep_Tool.Pnt(vertex); out.push([p.X(), p.Y(), p.Z()]); p.delete(); vertex.delete(); }
  return out.sort((a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2]);
}
const count = (text, type) => (text.match(new RegExp(`=\\s*${type}\\(`, 'g')) ?? []).length;

// Evaluates `features`, writes the STEP file of `request` options, reads it back through OCCT (STEPControl_Reader) and pairs every
// solid read back with the exact body it must be (by its sorted vertices).
function stepScene(features, { metadata = null, colors = new Map(), faceColors = new Map(), bodyIds = null } = {}) {
  const evaluator = createDocumentEvaluator();
  try {
    const resolved = resolveFeatures(features);
    const shown = evaluator.evaluate(resolved, { accepted: true });
    const { request } = stepRequest(shown, { metadata, bodyIds, title: 'Model', colors, faceColors });
    const result = evaluator.evaluate(resolved, { export: request });
    const exact = readExactBodies(evaluator.exactBodies(resolved).bodies);
    const expected = new Map();
    try { for (const body of exact) if (body.shape && (!bodyIds || bodyIds.includes(body.id))) expected.set(body.id, { vertices: vertices(body.shape), volume: Math.abs(measureVolume(body.shape)) }); }
    finally { exact.forEach((body) => body.shape?.delete()); }
    const text = new TextDecoder().decode(result.step.bytes);
    return { shown, request, step: result.step, text, structure: readStepStructure(result.step.bytes), back: readBack(result.step.bytes), expected };
  } finally { evaluator.dispose(); }
}
// The file through OCCT's STEP reader: each solid's vertices and volume, and how many distinct geometries (TShapes) they use.
function readBack(bytes) {
  const read = readSTEP(bytes);
  const shape = deserializeShape(read.serialized);
  const solids = shape.solids;
  try {
    const partners = [];
    for (const solid of solids) if (!partners.some((other) => other.wrapped.IsPartner(solid.wrapped))) partners.push(solid);
    return { solids: solids.map((solid) => ({ vertices: vertices(solid), volume: Math.abs(measureVolume(solid)) })), geometries: partners.length };
  } finally { solids.forEach((solid) => solid.delete()); shape.delete(); }
}
// Every exact body is read back once, exactly where it is (vertices to 1e-7 mm, volume to 1e-9 relative).
function placedExactly(back, expected, label) {
  assert.equal(back.solids.length, expected.size, `${label}: solids read back`);
  const left = [...back.solids];
  for (const [id, want] of expected) {
    const at = left.findIndex((solid) => solid.vertices.length === want.vertices.length && solid.vertices.every((point, index) => point.every((value, axis) => Math.abs(value - want.vertices[index][axis]) <= 1e-7)));
    assert.ok(at >= 0, `${label}: ${id} is read back where the model has it`);
    assert.ok(Math.abs(left[at].volume - want.volume) <= 1e-9 * want.volume, `${label}: ${id} volume`);
    left.splice(at, 1);
  }
}

// The 3MF side: the export mesh at Fine, the package, and each item's mesh carried by its transform.
async function threeMFScene(features, { colors = new Map(), faceColors = new Map(), bodyIds = null, tamper = null } = {}) {
  const evaluator = createDocumentEvaluator();
  let mesh;
  try {
    const resolved = resolveFeatures(features);
    evaluator.evaluate(resolved, { accepted: true });
    mesh = evaluator.evaluate(resolved, { export: { ...FINE } });
  } finally { evaluator.dispose(); }
  if (tamper) tamper(mesh);
  const names = new Map(mesh.bodies.map((body, index) => [body.id, `Body${index + 1}`]));
  const prepared = collectExportBodies(mesh, { names });
  const built = await buildThreeMF(mesh, { names, colors, faceColors, prepared, bodyIds, quality: FINE, now: new Date(0) });
  const pack = await readPackage(built.bytes);
  const byId = new Map(pack.objects.map((object) => [object.id, object]));
  const items = pack.items.map((item) => {
    const object = byId.get(item.objectid);
    const m = item.transform ? item.transform.split(' ').map(Number) : [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0];
    const world = object.vertices.map(([x, y, z]) => [x * m[0] + y * m[3] + z * m[6] + m[9], x * m[1] + y * m[4] + z * m[7] + m[10], x * m[2] + y * m[5] + z * m[8] + m[11]]);
    return { ...item, object, world };
  });
  return { mesh, prepared, built, pack, items };
}
const extentOf = (points) => [0, 1, 2].flatMap((axis) => [Math.min(...points.map((p) => p[axis])), Math.max(...points.map((p) => p[axis]))]);
// Each item's transformed mesh covers exactly the body's own welded mesh (extent to 2e-5 mm: positions are written to 1e-6) and
// keeps its volume.
function itemsInPlace(scene, label) {
  for (const item of scene.items) {
    const own = scene.prepared.objects.find((object) => object.id === item.partnumber);
    const ownPoints = [];
    for (let v = 0; v < own.positions.length; v += 3) ownPoints.push([own.positions[v], own.positions[v + 1], own.positions[v + 2]]);
    const want = extentOf(ownPoints), got = extentOf(item.world);
    got.forEach((value, index) => assert.ok(Math.abs(value - want[index]) <= 2e-5, `${label}: ${item.partnumber} extent ${got} vs ${want}`));
    assert.ok(Math.abs(signedVolume({ vertices: item.world, triangles: item.object.triangles }) - own.volume) <= 1e-4 * own.volume, `${label}: ${item.partnumber} volume`);
  }
}

test('pure: groups by evaluated identity and appearance, relative placements, rigid checks and the 3MF matrix', () => {
  const turn = { R: [[0, -1, 0], [1, 0, 0], [0, 0, 1]], t: [10, 0, 0] };
  const shift = { R: IDENTITY.R, t: [50, 0, 0] };
  const groups = placementGroups([
    { id: 'a', of: null, place: null, appearance: '|' },
    { id: 'b', of: 'a', place: shift, appearance: '|' },
    { id: 'c', of: 'a', place: turn, appearance: '#FF0000|' },
    { id: 'd', of: 'a', place: turn, appearance: '|' },
    { id: 'e', of: null, place: null, appearance: '|' }, // an ordinary body: never grouped, however alike
    { id: 'f', of: 'a', place: { R: [[2, 0, 0], [0, 1, 0], [0, 0, 1]], t: [0, 0, 0] }, appearance: '|' }, // not rigid
  ]);
  assert.deepEqual(groups.map((group) => [group.leader, group.members.map((member) => member.id)]), [['a', ['a', 'b', 'd']]]);
  assert.deepEqual(groups[0].members[1].relative.t, [50, 0, 0]);
  // Without the definition, instances share among themselves: relative to the first.
  const [only] = placementGroups([{ id: 'b', of: 'a', place: shift, appearance: '' }, { id: 'd', of: 'a', place: turn, appearance: '' }]);
  const relative = only.members[1].relative;
  const expected = { R: turn.R, t: [10, -50, 0] }; // turn · shift⁻¹
  relative.R.forEach((row, i) => row.forEach((value, j) => assert.ok(Math.abs(value - expected.R[i][j]) < 1e-12)));
  relative.t.forEach((value, i) => assert.ok(Math.abs(value - expected.t[i]) < 1e-9));
  assert.equal(isRigidPlacement(turn), true);
  assert.equal(isRigidPlacement({ R: [[-1, 0, 0], [0, 1, 0], [0, 0, 1]], t: [0, 0, 0] }), false, 'a mirror');
  assert.equal(isRigidPlacement({ R: IDENTITY.R, t: [Number.NaN, 0, 0] }), false);
  assert.equal(appearanceKey('#ff0000', [[3, '#00ff00'], [1, '#0000ff']]), '#FF0000|1:#0000FF,3:#00FF00');
  assert.equal(appearanceKey(null, []), '|');
  // x' = x m00 + y m10 + z m20 + m30: the 90° turn about Z sends (1, 0, 0) to (0, 1, 0).
  assert.equal(threeMFTransform(turn), '0 1 0 -1 0 0 0 0 1 10 0 0');
  assert.deepEqual(appliedPlacement(shift).t, [50, 0, 0]);
});

test('STEP: translated and turned instances are one exact part placed four times, read back exactly in place', () => {
  // The definition, a paste 50 mm along X, a paste turned 90° about Z, a paste turned about all three axes, and an edit of the
  // definition after them (the hole), which every instance follows.
  const features = [box(), place('f2', [50, 0, 0]), place('f3', [0, 80, 0], [0, 0, 90], [10, 10, 0]), place('f4', [100, 40, 20], [30, 45, 10], [5, 5, 5]), hole('f5')];
  const metadata = metadataOf([['component-1', 'Bracket', 'f1'], ['c2', 'Bracket:2', 'f2:f1'], ['c3', 'Bracket:3', 'f3:f1'], ['c4', 'Bracket:4', 'f4:f1']]);
  const scene = stepScene(features, { metadata });
  assert.deepEqual(scene.request.bodies.map((body) => [body.id, body.component, body.partName ?? null]), [['f1', 'component-1', null], ['f2:f1', 'c2', 'Body1'], ['f3:f1', 'c3', 'Body1'], ['f4:f1', 'c4', 'Body1']]);
  assert.equal(scene.step.products, 4, 'four bodies written');
  assert.equal(scene.step.parts, 1, 'as one part');
  assert.equal(scene.step.shared, 4);
  assert.equal(scene.step.sharedParts, 1);
  assert.deepEqual(scene.step.separate, []);
  // Entity counts: the top product, four component assemblies and one part; one B-rep; 4 + 4 usages, each with its placement.
  assert.equal(count(scene.text, 'PRODUCT'), 6);
  assert.equal(count(scene.text, 'MANIFOLD_SOLID_BREP'), 1);
  assert.equal(count(scene.text, 'NEXT_ASSEMBLY_USAGE_OCCURRENCE'), 8);
  assert.equal(count(scene.text, 'CYLINDRICAL_SURFACE'), 1, 'the hole is written once');
  assert.equal(scene.structure.lengthUnit, 'mm');
  assert.deepEqual(scene.structure.tree, { name: 'Model', children: ['Bracket', 'Bracket:2', 'Bracket:3', 'Bracket:4'].map((name) => ({ name, children: [{ name: 'Body1' }] })) });
  // Read back by OCCT: four solids sharing one geometry, each exactly where the model has its body (hole included).
  assert.equal(scene.back.geometries, 1);
  placedExactly(scene.back, scene.expected, 'instances');
  assert.ok(scene.expected.get('f4:f1').volume < 6000 - 100, 'the changed definition (the hole) is in every placement');
  assert.match(describeStepExport({ ...scene.step, leftOut: [] }, 'Model.step'), /4 bodies as 1 part placed several times/);
});

test('STEP: a Components pattern shares its part; an independent copy and another appearance keep parts of their own', () => {
  const features = [box(), hole('f2'), ring('f3'), place('f4', [0, -60, 0]), { id: 'f5', type: 'make-independent', bodies: ['f4:f1'] }, place('f6', [-60, 0, 0])];
  // f6's instance has a colour of its own; the face colour on face 0 is on the definition and every pattern instance.
  const pattern = ['f3:1:f1', 'f3:2:f1', 'f3:3:f1'];
  const colors = new Map([['f6:f1', { color: '#3366CC' }]]);
  const faceColors = new Map(['f1', ...pattern].map((id) => [`${id}|0`, { color: '#00CC44' }]));
  const scene = stepScene(features, { colors, faceColors });
  assert.equal(scene.step.products, 6);
  assert.equal(scene.step.parts, 3, 'the shared part, the independent copy, the instance of another colour');
  assert.equal(scene.step.shared, 4);
  assert.equal(count(scene.text, 'MANIFOLD_SOLID_BREP'), 3);
  assert.equal(scene.back.geometries, 3);
  placedExactly(scene.back, scene.expected, 'pattern');
  assert.equal(scene.step.faceColored, 4, 'each body with the face colour counts it');
  // In the file: one face colour on the shared part, one body colour on the other-coloured part.
  assert.deepEqual(scene.structure.colours.map((item) => `${item.face}|${item.colour}`).sort(), ['false|#3366CC', 'true|#00CC44']);
});

test('STEP: visible instances only share their part, named after the hidden definition', () => {
  const features = [box(), place('f2', [50, 0, 0]), place('f3', [0, 0, 40], [90, 0, 0])];
  const scene = stepScene(features, { bodyIds: ['f2:f1', 'f3:f1'] });
  assert.equal(scene.step.parts, 1);
  assert.equal(scene.step.shared, 2);
  assert.deepEqual(scene.structure.tree, { name: 'Model', children: [{ name: 'Body1' }, { name: 'Body1' }] }, 'the part is named after the definition');
  placedExactly(scene.back, scene.expected, 'visible only');
});

test('STEP: located source shapes share exactly, and a placement that does not hold is written as separate geometry', () => {
  const oc = getOC();
  const shift = (shape, t) => {
    const trsf = new oc.gp_Trsf();
    trsf.SetValues(1, 0, 0, t[0], 0, 1, 0, t[1], 0, 0, 1, t[2]);
    const location = new oc.TopLoc_Location(trsf);
    try { return cast(shape.wrapped.Located(location, false)); } finally { location.delete(); trsf.delete(); }
  };
  const solid = makeBox([0, 0, 0], [10, 20, 30]);
  const definition = shift(solid, [100, 0, 0]); // a definition that carries a location, as an imported assembly's solid
  const instance = shift(solid, [100, 50, 0]);
  const wrong = shift(solid, [100, 90, 0]);
  const request = (ids) => ({ format: 'step', title: 'Model', components: [], bodies: ids.map((id) => ({ id, name: id, component: null, color: '#3366CC', faces: [[0, '#00CC44']] })) });
  try {
    const bodies = [
      { id: 'def', kind: 'solid', shape: definition },
      { id: 'good', kind: 'solid', shape: instance, instance: { of: 'def', place: { R: IDENTITY.R, t: [0, 50, 0] } } },
      // The record says 70 mm, the shape is 90 mm away: written as separate geometry, where the shape is.
      { id: 'bad', kind: 'solid', shape: wrong, instance: { of: 'def', place: { R: IDENTITY.R, t: [0, 70, 0] } } },
    ];
    const { step } = writeStepFile(bodies, request(['def', 'good', 'bad']));
    assert.equal(step.parts, 2);
    assert.equal(step.shared, 2);
    assert.deepEqual(step.separate.map((item) => item.id), ['bad']);
    assert.equal(step.colored, 3);
    assert.equal(step.faceColored, 3);
    const structure = readStepStructure(step.bytes);
    assert.deepEqual(structure.colours.map((item) => `${item.face}|${item.colour}`).sort(), ['false|#3366CC', 'false|#3366CC', 'true|#00CC44', 'true|#00CC44']);
    const back = readBack(step.bytes);
    assert.equal(back.geometries, 2);
    const expected = new Map(bodies.map((body) => [body.id, { vertices: vertices(body.shape), volume: 6000 }]));
    placedExactly(back, expected, 'located');
    assert.match(describeStepExport({ ...step, leftOut: [] }, 'Model.step'), /1 instance written as separate parts \(placement not exact\)/);
  } finally { [solid, definition, instance, wrong].forEach((shape) => shape.delete()); }
});

test('3MF: instances share one mesh object with transformed build items; appearance and independence kept', async () => {
  const features = [box(), place('f2', [50, 0, 0]), place('f3', [0, 80, 0], [0, 0, 90], [10, 10, 0]), place('f4', [100, 40, 20], [30, 45, 10], [5, 5, 5]),
    ring('f5', 3), place('f6', [0, -60, 0]), { id: 'f7', type: 'make-independent', bodies: ['f6:f1'] }, place('f8', [-60, 0, 0]), hole('f9')];
  const colors = new Map([['f8:f1', { color: '#3366CC' }]]);
  const faceColors = new Map(['f1', 'f2:f1', 'f3:f1', 'f4:f1', 'f5:1:f1', 'f5:2:f1'].map((id) => [`${id}|0`, { color: '#00CC44' }]));
  const scene = await threeMFScene(features, { colors, faceColors });
  const ids = scene.mesh.bodies.map((body) => body.id);
  // (Make Independent hands the copy on as an ordinary body, before the instances.)
  assert.deepEqual([...ids].sort(), ['f1', 'f2:f1', 'f3:f1', 'f4:f1', 'f5:1:f1', 'f5:2:f1', 'f6:f1', 'f8:f1']);
  const item = (id) => scene.items.find((entry) => entry.partnumber === id);
  assert.equal(scene.built.objects, 8, 'eight bodies');
  assert.equal(scene.built.meshes, 3, 'the shared mesh, the independent copy, the instance of another colour');
  assert.equal(scene.built.shared, 5);
  assert.deepEqual(scene.built.separate, []);
  assert.equal(scene.pack.objects.length, 3);
  assert.equal(scene.pack.items.length, 8);
  const shared = scene.items.filter((entry) => entry.objectid === item('f1').objectid);
  assert.deepEqual(shared.map((entry) => entry.partnumber), ['f1', 'f2:f1', 'f3:f1', 'f4:f1', 'f5:1:f1', 'f5:2:f1']);
  assert.equal(item('f1').transform, undefined, 'the definition is at the identity');
  assert.equal(item('f2:f1').transform, '1 0 0 0 1 0 0 0 1 50 0 0');
  assert.ok(['f6:f1', 'f8:f1'].map(item).every((entry) => !entry.transform), 'each with a mesh of its own, at the identity');
  assert.equal(new Set(['f1', 'f6:f1', 'f8:f1'].map((id) => item(id).objectid)).size, 3);
  itemsInPlace(scene, 'instances');
  // Colours: the shared object keeps the face colour per triangle; the other-coloured instance has its own material.
  const sharedObject = item('f1').object;
  assert.ok(/p1="\d+"/.test(scene.pack.xml.slice(scene.pack.xml.indexOf(`<object id="${sharedObject.id}"`), scene.pack.xml.indexOf('</object>', scene.pack.xml.indexOf(`<object id="${sharedObject.id}"`)))), 'face colour on the shared mesh');
  const blue = scene.pack.materials.findIndex((material) => material.displaycolor === '#3366CC');
  assert.equal(item('f8:f1').object.pindex, String(blue));
  // The mesh checks are those of every body: all watertight, nothing dropped; the message counts what was shared.
  assert.deepEqual(scene.built.warnings, []);
  assert.match(describeExport(scene.built, 'Model.3mf'), /8 bodies, .* · 5 instances placed from shared meshes/);
});

test('3MF: visible instances only, and a placement that does not hold falls back to a mesh of its own', async () => {
  const features = [box(), place('f2', [50, 0, 0]), place('f3', [0, 0, 40], [90, 0, 0]), hole('f4')];
  const visible = await threeMFScene(features, { bodyIds: ['f2:f1', 'f3:f1'] });
  assert.equal(visible.pack.objects.length, 1);
  assert.deepEqual(visible.items.map((item) => [item.partnumber, Boolean(item.transform)]), [['f2:f1', false], ['f3:f1', true]]);
  itemsInPlace(visible, 'visible only');
  // The engine's record moved 20 mm off: the instance's own mesh no longer matches, so it keeps it.
  const tampered = await threeMFScene(features, { tamper: (mesh) => { mesh.instances[0].place = { ...mesh.instances[0].place, t: [70, 0, 0] }; } });
  assert.deepEqual(tampered.built.separate, ['f2:f1']);
  assert.equal(tampered.pack.objects.length, 2);
  itemsInPlace(tampered, 'fallback');
  assert.match(describeExport(tampered.built, 'Model.3mf'), /1 instance written as separate meshes/);
  // sharedObjects on its own: without instance records nothing is shared.
  assert.equal(sharedObjects(visible.prepared.objects, {}).shares.size, 0);
});

test('STL is unchanged: every body written with its own triangles, whatever the instances', async () => {
  const features = [box(), place('f2', [50, 0, 0]), place('f3', [0, 80, 0], [0, 0, 90])];
  const { mesh } = await threeMFScene(features);
  const plain = { ...mesh };
  delete plain.instances;
  const withInstances = buildBinarySTL(mesh);
  const without = buildBinarySTL(plain);
  assert.equal(withInstances.triangles, without.triangles);
  assert.deepEqual([...withInstances.bytes], [...without.bytes]);
  assert.equal(withInstances.bodies.length, 3);
});

test('3MF keeps an off-centre hole in place when an incorrect half-turn preserves the bounding box and volume', async () => {
  const scene = await threeMFScene([box(), place('f2', [50, 0, 0]), hole('f3')], {
    tamper: (mesh) => {
      // A half-turn around the box centre sends the hole from (8, 6) to (22, 14).
      mesh.instances[0].place = { R: [[-1, 0, 0], [0, -1, 0], [0, 0, 1]], t: [80, 20, 0] };
    },
  });
  assert.deepEqual(scene.built.separate, ['f2:f1']);
  assert.equal(scene.pack.objects.length, 2);
  assert.equal(scene.items[1].transform, undefined);
  itemsInPlace(scene, 'half-turn fallback');
});

test('3MF preserves different material names even when their colours match', async () => {
  const features = [box(), place('f2', [50, 0, 0]), place('f3', [100, 0, 0])];
  const blue = (name) => ({ name, color: '#3366CC' });
  const colors = new Map([['f1', blue('Paint')], ['f2:f1', blue('Paint')], ['f3:f1', blue('Enamel')]]);
  const scene = await threeMFScene(features, { colors });
  assert.equal(scene.pack.objects.length, 2);
  assert.equal(scene.items[0].objectid, scene.items[1].objectid);
  assert.notEqual(scene.items[0].objectid, scene.items[2].objectid);
  assert.deepEqual(scene.pack.materials.map((item) => item.name).sort(), ['Enamel', 'Paint']);
});
