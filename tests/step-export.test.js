// File > Export STEP against the real OCCT kernel: the file is written from the exact bodies (step-export-kernel.js), read back
// through the app's own STEP import (imported-brep.js readSTEP and an import step), and compared with the exact bodies it came from:
// body count, volumes, bounding boxes and face counts, the product tree with its names, and the colours.
import assert from 'node:assert/strict';
import { before, test } from 'node:test';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { deserializeShape, getOC, makeBox, measureVolume } from 'replicad';
import { createDocumentEvaluator, initializeKernel } from '../src/kernel.js';
import { resolveFeatures } from '../src/document.js';
import { readExactBodies } from '../src/brep-transfer.js';
import { readSTEP } from '../src/imported-brep.js';
import { describeStepExport, stepBodyNames, stepFileName, stepRequest } from '../src/step-export.js';
import { writeStepFile } from '../src/step-export-kernel.js';
import { exportChecks } from '../src/export-quality.js';
import { readStepStructure } from './step-structure.js';
import { faceCenterRef, faceRefOf } from '../src/move-pick.js';

before(async () => initializeKernel({ wasmBinary: await readFile(fileURLToPath(import.meta.resolve('replicad-opencascadejs/wasm'))) }));

const box = (id, u, v, length, width, height, rest = {}) => ({ id, type: 'box', operation: 'new', placement: { origin: 'XY' }, u, v, length, width, height, ...rest });
const cylinder = (id, u, v, diameter, height) => ({ id, type: 'cylinder', operation: 'new', placement: { origin: 'XY' }, u, v, diameter, height });
const sphere = (id, u, v, diameter) => ({ id, type: 'sphere', operation: 'new', placement: { origin: 'XY' }, u, v, diameter });
// An imported solid keeps its own name in the Browser (and so in the file).
function importedBox(id, name, from, to) {
  const shape = makeBox(from, to);
  try { return { id, type: 'import', name, geometry: [shape.serialize()], source: { format: 'STEP' } }; } finally { shape.delete(); }
}
const component = (id, name, parent = 'root', rest = {}) => ({ id, name, parent, hidden: false, color: null, ...rest });
const metadataOf = (components = [], owners = []) => ({ assembly: { version: 1, components: [component('root', 'Root', null), ...components], owners } });

// The exact measures compared on both sides: volume, the optimal bounding box (exact geometry, no triangulation, no tolerance
// padding) and the number of faces.
function measures(shape) {
  const oc = getOC();
  const bounds = new oc.Bnd_Box();
  try {
    oc.BRepBndLib.AddOptimal(shape.wrapped, bounds, false, false);
    const min = bounds.CornerMin(), max = bounds.CornerMax();
    try {
      const faces = shape.faces;
      try { return { volume: Math.abs(measureVolume(shape)), box: [min.X(), min.Y(), min.Z(), max.X(), max.Y(), max.Z()], faces: faces.length }; }
      finally { faces.forEach((face) => face.delete()); }
    } finally { min.delete(); max.delete(); }
  } finally { bounds.delete(); }
}
const key = (item) => `${item.volume.toFixed(6)}|${item.box.map((value) => value.toFixed(4)).join(',')}|${item.faces}`;
function sameMeasures(actual, expected, message) {
  assert.equal(actual.length, expected.length, `${message}: body count`);
  const a = [...actual].sort((x, y) => key(x).localeCompare(key(y))), e = [...expected].sort((x, y) => key(x).localeCompare(key(y)));
  a.forEach((item, index) => {
    const want = e[index];
    assert.ok(Math.abs(item.volume - want.volume) <= 1e-9 * Math.max(1, want.volume), `${message}: volume ${item.volume} vs ${want.volume}`);
    item.box.forEach((value, axis) => assert.ok(Math.abs(value - want.box[axis]) <= 1e-7, `${message}: box ${item.box} vs ${want.box}`));
    assert.equal(item.faces, want.faces, `${message}: faces`);
  });
}

// The model's exact bodies, as the engine holds them.
function exactMeasures(evaluator, resolved, ids = null) {
  const bodies = readExactBodies(evaluator.exactBodies(resolved).bodies);
  try { return bodies.filter((body) => body.shape && (!ids || ids.includes(body.id))).map((body) => ({ id: body.id, ...measures(body.shape) })); }
  finally { bodies.forEach((body) => body.shape?.delete()); }
}
// The file read back through the app's own STEP import: readSTEP (Insert > Import STEP), then the import step that makes bodies.
function reimport(bytes) {
  const read = readSTEP(bytes);
  const shape = deserializeShape(read.serialized);
  const solids = shape.solids;
  try {
    const evaluator = createDocumentEvaluator();
    let bodies;
    try { bodies = evaluator.evaluate(resolveFeatures([{ id: 'f1', type: 'import', name: 'Back', geometry: [read.serialized], source: { format: 'STEP' } }])).bodies; }
    finally { evaluator.dispose(); }
    return { summary: read.summary, bodies, solids: solids.map(measures) };
  } finally { solids.forEach((solid) => solid.delete()); shape.delete(); }
}
// What File > Export STEP does in the engine: evaluate, ask for the file of `request`.
function exportStep(features, { metadata = null, bodyIds = null, title = 'Test Model', colors = new Map(), faceColors = new Map() } = {}) {
  const evaluator = createDocumentEvaluator();
  const resolved = resolveFeatures(features);
  const shown = evaluator.evaluate(resolved, { accepted: true });
  const { request, leftOut } = stepRequest(shown, { metadata, bodyIds, title, colors, faceColors });
  const result = evaluator.evaluate(resolved, { export: request });
  return { evaluator, resolved, shown, request, leftOut, result, structure: readStepStructure(result.step.bytes) };
}

test('a body with curved faces: exact AP242 in millimetres, the same solid back through STEP import', () => {
  const features = [cylinder('f1', 10, 5, 20, 30), sphere('f2', 60, 0, 16)];
  const { evaluator, resolved, shown, result, structure } = exportStep(features, { colors: new Map([['f1', { color: '#3366CC' }]]) });
  try {
    assert.match(structure.schema, /^AP242_MANAGED_MODEL_BASED_3D_ENGINEERING_MIM_LF\b/, 'AP242 in the header');
    assert.equal(structure.lengthUnit, 'mm');
    assert.equal(result.step.schema, 'AP242');
    assert.equal(result.step.unit, 'mm');
    assert.deepEqual(result.step.written, ['f1', 'f2']);
    assert.equal(result.step.colored, 1);
    // Exact geometry: B-spline-free analytic surfaces in the file, no triangles.
    const text = new TextDecoder().decode(result.step.bytes);
    assert.match(text, /CYLINDRICAL_SURFACE/);
    assert.match(text, /SPHERICAL_SURFACE/);
    assert.doesNotMatch(text, /TRIANGULATED_FACE|TESSELLATED/);
    const back = reimport(result.step.bytes);
    assert.equal(back.bodies.length, 2, 'two bodies come back');
    assert.ok(back.bodies.every((body) => body.kind !== 'surface' && body.kind !== 'mesh'));
    sameMeasures(back.solids, exactMeasures(evaluator, resolved), 'curved bodies');
    // The cylinder is 20 mm across and 30 high, exactly: 3 faces (side, top, bottom), volume π r² h.
    const cyl = back.solids.find((item) => item.faces === 3);
    assert.ok(Math.abs(cyl.volume - Math.PI * 100 * 30) < 1e-8);
    assert.deepEqual(cyl.box.map((value) => Math.round(value * 1e9) / 1e9), [0, -5, 0, 20, 15, 30]);
    assert.deepEqual(structure.tree, { name: 'Test Model', children: [{ name: 'Body1' }, { name: 'Body2' }] });
    assert.deepEqual(structure.colours, [{ product: 'Body1', face: false, colour: '#3366CC' }]);
    assert.equal(shown.bodies.length, 2);
  } finally { evaluator.dispose(); }
});

test('several bodies in nested components: one part per body, components as assemblies, names and colours kept', () => {
  const features = [box('f1', 0, 0, 30, 20, 10), cylinder('f2', 50, 0, 10, 40), importedBox('f3', 'Washer', [80, 0, 0], [85, 5, 5]), box('f4', 100, 0, 8, 8, 8)];
  // Arm holds f2 and the nested Pin, which holds f3; Spare (f4) is a top-level component; f1 stays in the root.
  const metadata = metadataOf([component('c1', 'Arm', 'root', { color: '#AA5500' }), component('c2', 'Pin', 'c1'), component('c3', 'Spare'), component('c4', 'Empty')],
    [{ body: 'f2', component: 'c1' }, { body: 'f3', component: 'c2' }, { body: 'f4', component: 'c3' }]);
  // The export colours (main.js nameBodies): f1 has an Appearance, f2 takes Arm's colour, one face of f4 has its own appearance.
  const colors = new Map([['f1', { color: '#FF8800' }], ['f2', { color: '#AA5500' }]]);
  const faceColors = new Map([['f4|0', { color: '#00CC44' }], ['f4|99', { color: '#123456' }]]);
  const { evaluator, resolved, request, result, structure } = exportStep(features, { metadata, colors, faceColors, title: 'Bracket "A"' });
  try {
    assert.deepEqual(request.components, [{ id: 'c1', name: 'Arm', parent: null }, { id: 'c2', name: 'Pin', parent: 'c1' }, { id: 'c3', name: 'Spare', parent: null }], 'only components that hold bodies, parents first');
    assert.deepEqual(request.bodies.map((body) => [body.id, body.name, body.component]), [['f1', 'Body1', null], ['f2', 'Body2', 'c1'], ['f3', 'Washer', 'c2'], ['f4', 'Body4', 'c3']]);
    assert.equal(result.step.products, 4);
    assert.equal(result.step.assemblies, 3);
    assert.equal(result.step.colored, 2);
    assert.equal(result.step.faceColored, 1, 'a face index the body does not have is not written');
    const names = (node) => ({ name: node.name, ...(node.children ? { children: node.children.map(names).sort((a, b) => a.name.localeCompare(b.name)) } : {}) });
    assert.deepEqual(names(structure.tree), {
      name: 'Bracket "A"', children: [
        { name: 'Arm', children: [{ name: 'Body2' }, { name: 'Pin', children: [{ name: 'Washer' }] }] },
        { name: 'Body1' },
        { name: 'Spare', children: [{ name: 'Body4' }] },
      ],
    });
    assert.ok(!structure.products.includes('Empty'), 'a component without bodies is not written');
    const colours = structure.colours.map((item) => `${item.product}|${item.face}|${item.colour}`).sort();
    assert.deepEqual(colours, ['Body1|false|#FF8800', 'Body2|false|#AA5500', 'Body4|true|#00CC44']);
    const back = reimport(result.step.bytes);
    assert.equal(back.bodies.length, 4);
    sameMeasures(back.solids, exactMeasures(evaluator, resolved), 'multi-body model');
    // Selected bodies only: the same tree, pruned to what was chosen.
    const { request: picked } = stepRequest(evaluator.evaluate(resolved, { accepted: true }), { metadata, bodyIds: ['f3'], title: 'Bracket', colors, faceColors });
    const only = evaluator.evaluate(resolved, { export: picked });
    assert.deepEqual(readStepStructure(only.step.bytes).tree, { name: 'Bracket', children: [{ name: 'Arm', children: [{ name: 'Pin', children: [{ name: 'Washer' }] }] }] });
    sameMeasures(reimport(only.step.bytes).solids, exactMeasures(evaluator, resolved, ['f3']), 'one selected body');
  } finally { evaluator.dispose(); }
});

test('a body moved by a joint is written where the model has it', () => {
  const A = box('f1', 0, 0, 30, 20, 10), B = box('f2', 50, 0, 20, 20, 10);
  const evaluator = createDocumentEvaluator();
  let base;
  try { base = evaluator.evaluate(resolveFeatures([A, B])); } finally { evaluator.dispose(); }
  // A's bottom face centre onto B's top face centre (a rigid joint, as Assemble makes it).
  const snap = (body, center) => {
    const face = base.faces.find((item) => item.body === body && item.center && item.center.every((value, axis) => Math.abs(value - center[axis]) < 1e-6));
    return { kind: 'snap', point: faceCenterRef(base, face), axis: faceRefOf(base, face) };
  };
  const joint = { id: 'f3', type: 'joint', motion: 'rigid', components: ['a', 'b'], bodies: ['f1', 'f2'], bodies1: ['f1'], origin1: snap('f1', [15, 10, 0]), origin2: snap('f2', [60, 10, 10]) };
  const metadata = metadataOf([component('a', 'Lid'), component('b', 'Base')], [{ body: 'f1', component: 'a' }, { body: 'f2', component: 'b' }]);
  let exported;
  try { exported = exportStep([A, B, joint], { metadata }); }
  catch (error) { assert.fail(`the joint document exports: ${error.message}`); }
  const { evaluator: engine, resolved, result, structure } = exported;
  try {
    const expected = exactMeasures(engine, resolved);
    const lid = expected.find((item) => item.id === 'f1');
    assert.deepEqual(lid.box.map((value) => Math.round(value * 1e9) / 1e9), [45, 0, 10, 75, 20, 20], 'the joint carried A onto B');
    const back = reimport(result.step.bytes);
    sameMeasures(back.solids, expected, 'jointed bodies');
    assert.ok(back.solids.some((item) => Math.abs(item.box[2] - 10) < 1e-7 && Math.abs(item.box[5] - 20) < 1e-7), 'A comes back on top of B');
    assert.deepEqual(structure.tree.children.map((child) => child.name).sort(), ['Base', 'Lid']);
  } finally { engine.dispose(); }
});

test('mesh bodies are left out by name, never approximated; nothing drawn or cached changes', () => {
  const mesh = { id: 'f2', type: 'mesh', name: 'Scan', vertices: [0, 0, 20, 10, 0, 20, 0, 10, 20], triangles: [0, 1, 2], groupAngle: 30 };
  const features = [box('f1', 0, 0, 10, 10, 10), mesh];
  const { evaluator, resolved, shown, request, leftOut, result } = exportStep(features);
  try {
    assert.deepEqual(leftOut, [{ id: 'f2', name: 'Scan', reason: 'mesh' }]);
    assert.deepEqual(request.bodies.map((body) => body.id), ['f1']);
    assert.equal(result.step.products, 1);
    // Asked directly for a mesh body, the engine refuses it rather than writing triangles.
    const direct = evaluator.evaluate(resolved, { export: { format: 'step', title: 'X', components: [], bodies: [{ id: 'f1', name: 'Body1', component: null, color: null }, { id: 'f2', name: 'Scan', component: null, color: null }, { id: 'f9', name: 'Gone', component: null, color: null }] } });
    assert.deepEqual(direct.step.skipped, [{ id: 'f2', name: 'Scan', reason: 'mesh' }, { id: 'f9', name: 'Gone', reason: 'missing' }]);
    assert.throws(() => evaluator.evaluate(resolved, { export: { format: 'step', title: 'X', components: [], bodies: [{ id: 'f2', name: 'Scan', component: null, color: null }] } }), /none of the chosen bodies has exact geometry/);
    // The display and the cached bodies are as before: the same volume and faces, and a second file is the same file.
    const again = evaluator.evaluate(resolved, { accepted: true });
    assert.equal(again.volume, shown.volume);
    assert.equal(again.faces.length, shown.faces.length);
    const second = evaluator.evaluate(resolved, { export: request });
    // (Only the time stamp and OCCT's running number of assembly usages differ.)
    const body = (bytes) => new TextDecoder().decode(bytes).replace(/FILE_NAME\([^;]*;/, '').replace(/NEXT_ASSEMBLY_USAGE_OCCURRENCE\('\d+'/g, "NEXT_ASSEMBLY_USAGE_OCCURRENCE('n'");
    assert.equal(body(second.step.bytes), body(result.step.bytes));
    // OCCT's global STEP settings are put back.
    const oc = getOC();
    assert.equal(oc.XCAFDoc_ShapeTool.AutoNaming(), true);
    assert.notEqual(oc.Interface_Static.IVal('write.step.schema'), 5, 'the schema is AP242 for this file only');
  } finally { evaluator.dispose(); }
});

test('the request is checked before OCCT sees it', () => {
  assert.throws(() => writeStepFile([], { format: 'step', title: 'X', components: [], bodies: [{ id: 'f1', name: 'A', component: 'c9', color: null }] }), /names a component/);
  assert.throws(() => writeStepFile([], { format: 'step', title: 'X', components: [], bodies: [{ id: 'f1', name: 'A', component: null, color: 'red' }] }), /#RRGGBB/);
  assert.throws(() => writeStepFile([], { format: 'step', title: 'X', components: [{ id: 'c2', name: 'B', parent: 'c1' }, { id: 'c1', name: 'A', parent: null }], bodies: [] }), /follow its parent/);
  assert.throws(() => writeStepFile([], { format: 'stl' }), /body list/);
});

test('the check before saving lists mesh bodies that are left out', () => {
  const checks = exportChecks({ leftOut: [{ id: 'f2', name: 'Scan', reason: 'mesh' }] });
  assert.deepEqual(checks.items.map((item) => [item.kind, item.title, item.lines]), [['left-out', '1 mesh body is left out of the file', ['Scan']]]);
  assert.match(checks.items[0].text, /Convert Mesh to Solid/);
  assert.equal(checks.defaultAction, 'export');
});

test('names, file names and the message', () => {
  assert.deepEqual([...stepBodyNames({ bodies: [{ id: 'f1' }, { id: 'f2', name: ' Bolt\nM4 ' }] })], [['f1', 'Body1'], ['f2', 'Bolt M4']]);
  assert.equal(stepFileName({ projectName: 'Test / Bracket' }), 'Test - Bracket.step');
  assert.equal(stepFileName({ projectName: 'Bracket', bodies: [{ id: 'f2', name: 'Pin' }], scope: 'selection' }), 'Pin.step');
  assert.equal(stepFileName({ projectName: 'Bracket', bodies: [{ id: 'f2' }, { id: 'f3' }], scope: 'selection' }), 'Bracket.step');
  assert.equal(describeStepExport({ products: 3, assemblies: 2, schema: 'AP242', colored: 1, faceColored: 2, scope: 'model', leftOut: [{ name: 'Scan', reason: 'mesh' }], failedSteps: 1 }, 'Bracket.step'),
    'Exported Bracket.step: 3 bodies in 2 components, STEP AP242, millimetres, exact geometry · 1 body colour and 2 face colours · left out Scan (a mesh body, no exact geometry) · 1 step with errors left out');
  assert.equal(describeStepExport({ products: 1, assemblies: 0, schema: 'AP242', scope: 'selection' }, 'Pin.step'), 'Exported Pin.step: 1 body, STEP AP242, millimetres, exact geometry · selected bodies');
  assert.equal(describeStepExport({ products: 2, assemblies: 0, schema: 'AP242', surfaces: 1, visibleOnly: true }, 'M.step'), 'Exported M.step: 2 bodies, STEP AP242, millimetres, exact geometry · 1 surface body as open surfaces · visible bodies only');
});
