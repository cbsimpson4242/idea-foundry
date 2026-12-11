// File > Export STEP against the real OCCT kernel: the file is written from the exact bodies (step-export-kernel.js), read back
// through the app's own STEP import (imported-brep.js readSTEP and an import step), and compared with the exact bodies it came from:
// body count, volumes, bounding boxes and face counts, the product tree with its names, and the colours.
import assert from 'node:assert/strict';
import { before, test } from 'node:test';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { cast, deserializeShape, getOC, makeBox, makeCompound, measureArea, measureVolume } from 'replicad';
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

test('names with accents, CJK, apostrophes and backslashes: a 7-bit file whose names read back the same', () => {
  const body = "Écrou d'axe 螺母 \\ M4 😀";
  const part = 'Bâti «Ω» 支架';
  const title = "Projet d'été 设计";
  // Long names that OCCT breaks over several lines in the middle of their characters (it counts bytes); a name is cut at 200
  // characters, never in the middle of one.
  const long = `${'螺'.repeat(150)}😀`;
  const longTitle = `${title} ${'设'.repeat(183)}😀😀`; // 199 characters, then two outside the BMP
  const metadata = metadataOf([component('c1', part)], [{ body: 'f1', component: 'c1' }]);
  const features = [importedBox('f1', body, [0, 0, 0], [10, 10, 10]), importedBox('f2', long, [20, 0, 0], [25, 5, 5])];
  const { evaluator, resolved, result, structure } = exportStep(features, { metadata, title: longTitle, colors: new Map([['f1', { color: '#3366CC' }]]) });
  try {
    const bytes = result.step.bytes;
    assert.ok(bytes.every((byte) => byte < 0x80), 'every byte of the file is 7-bit ASCII');
    const text = new TextDecoder().decode(bytes);
    assert.match(text, /\\X2\\00C9\\X0\\crou d''axe \\X2\\87BA6BCD\\X0\\ \\\\ M4 \\X4\\0001F600\\X0\\/, 'accents and CJK as \\X2\\, the emoji as \\X4\\, the apostrophe doubled, the backslash escaped');
    assert.ok([...longTitle].length > 200);
    assert.equal(structure.tree.name, [...longTitle].slice(0, 200).join(''));
    assert.deepEqual(structure.tree.children.sort((x, y) => x.name.length - y.name.length), [{ name: part, children: [{ name: body }] }, { name: long }]);
    assert.ok(structure.tree.name.endsWith('😀'), 'the cut keeps whole characters');
    assert.deepEqual(structure.colours, [{ product: body, face: false, colour: '#3366CC' }]);
    // The app's own STEP import still reads the file, with the same solids.
    const back = reimport(bytes);
    assert.equal(back.bodies.length, 2);
    sameMeasures(back.solids, exactMeasures(evaluator, resolved), 'named bodies');
  } finally { evaluator.dispose(); }
});

test('a body that carries a location is its own named part with its body and face colours', () => {
  // As a solid taken from an imported STEP assembly or a library part: the box's shape sits at a location, 100 mm along X.
  const oc = getOC();
  const trsf = new oc.gp_Trsf();
  const vector = new oc.gp_Vec(100, 0, 0);
  trsf.SetTranslation(vector);
  const location = new oc.TopLoc_Location(trsf);
  const solid = makeBox([0, 0, 0], [10, 20, 30]);
  const placed = cast(solid.wrapped.Moved(location, false));
  const assembly = makeCompound([placed]);
  let feature;
  try { feature = { id: 'f2', type: 'import', name: 'Bearing', geometry: [assembly.serialize()], source: { format: 'STEP' } }; }
  finally { assembly.delete(); placed.delete(); solid.delete(); location.delete(); vector.delete(); trsf.delete(); }
  const features = [box('f1', 0, 0, 5, 5, 5), feature];
  const evaluator0 = createDocumentEvaluator();
  let located;
  try {
    evaluator0.evaluate(resolveFeatures(features), { accepted: true });
    const exact = readExactBodies(evaluator0.exactBodies(resolveFeatures(features)).bodies);
    try {
      const shape = exact.find((body) => body.id === 'f2').shape;
      const at = shape.wrapped.Location();
      try { located = !at.IsIdentity(); } finally { at.delete(); }
    } finally { exact.forEach((body) => body.shape?.delete()); }
  } finally { evaluator0.dispose(); }
  assert.ok(located, 'the imported solid keeps its location in the engine (the case under test)');
  const colors = new Map([['f2', { color: '#3366CC' }]]);
  const faceColors = new Map([['f2|0', { color: '#00CC44' }]]);
  const { evaluator, resolved, result, structure } = exportStep(features, { colors, faceColors });
  try {
    assert.equal(result.step.products, 2);
    assert.equal(result.step.colored, 1);
    assert.equal(result.step.faceColored, 1);
    assert.deepEqual(structure.tree, { name: 'Test Model', children: [{ name: 'Body1' }, { name: 'Bearing' }] });
    assert.deepEqual(structure.colours.map((item) => `${item.product}|${item.face}|${item.colour}`).sort(), ['Bearing|false|#3366CC', 'Bearing|true|#00CC44']);
    const back = reimport(result.step.bytes);
    const expected = exactMeasures(evaluator, resolved);
    sameMeasures(back.solids, expected, 'located body');
    assert.deepEqual(expected.find((item) => item.id === 'f2').box.map((value) => Math.round(value * 1e9) / 1e9), [100, 0, 0, 110, 20, 30], 'written where the model has it');
  } finally { evaluator.dispose(); }
});

test('a surface body is written as open surfaces with its name and face colours', () => {
  // Five faces of a box, without its top: an open surface body (kind 'surface'), as Import or Patch makes one.
  const solid = makeBox([40, 0, 0], [50, 10, 10]);
  const faces = solid.faces;
  const quilt = makeCompound(faces.slice(0, 5).map((face) => face.clone()));
  let feature;
  try { feature = { id: 'f2', type: 'import', name: 'Skin', geometry: [quilt.serialize()], source: { format: 'STEP' } }; }
  finally { quilt.delete(); faces.forEach((face) => face.delete()); solid.delete(); }
  const features = [box('f1', 0, 0, 10, 10, 10), feature];
  const { evaluator, resolved, shown, leftOut, result, structure } = exportStep(features, { faceColors: new Map([['f2|1', { color: '#112233' }]]) });
  try {
    assert.equal(shown.bodies.find((body) => body.id === 'f2').kind, 'surface');
    assert.deepEqual(leftOut, [], 'a surface body has exact geometry: it is not left out');
    assert.deepEqual(result.step.written, ['f1', 'f2']);
    assert.equal(result.step.surfaces, 1);
    const text = new TextDecoder().decode(result.step.bytes);
    assert.match(text, /SHELL_BASED_SURFACE_MODEL/);
    assert.match(text, /OPEN_SHELL/);
    assert.deepEqual(structure.tree, { name: 'Test Model', children: [{ name: 'Body1' }, { name: 'Skin' }] });
    assert.deepEqual(structure.colours, [{ product: 'Skin', face: true, colour: '#112233' }]);
    // Back through STEP import: the solid and the open surface, its five faces and their area exactly.
    const back = reimport(result.step.bytes);
    assert.deepEqual(back.bodies.map((body) => body.kind ?? 'solid').sort(), ['solid', 'surface']);
    const shape = deserializeShape(readSTEP(result.step.bytes).serialized);
    try {
      const all = shape.faces;
      try {
        assert.equal(all.length, 6 + 5, "the solid's six faces and the surface's five");
        assert.ok(Math.abs(all.reduce((sum, face) => sum + measureArea(face), 0) - (600 + 500)) < 1e-9, 'the same area');
      } finally { all.forEach((face) => face.delete()); }
    } finally { shape.delete(); }
    assert.equal(back.solids.length, 1, 'the solid is still one solid');
    sameMeasures(back.solids, exactMeasures(evaluator, resolved, ['f1']), 'the solid next to the surface');
  } finally { evaluator.dispose(); }
});

test('an interrupted write rejects cleanly: no virtual file left, OCCT settings put back, the next export works', () => {
  const oc = getOC();
  const features = [box('f1', 0, 0, 10, 10, 10)];
  const evaluator = createDocumentEvaluator();
  const resolved = resolveFeatures(features);
  const shown = evaluator.evaluate(resolved, { accepted: true });
  const { request } = stepRequest(shown, { title: 'Stop' });
  const files = () => oc.FS.readdir('/').filter((name) => /^export-.*\.step$/.test(name));
  const schema = oc.Interface_Static.IVal('write.step.schema');
  const unit = oc.Interface_Static.CVal('write.step.unit');
  const writer = oc.STEPCAFControl_Writer.prototype;
  const perform = writer.Perform;
  const readFile = oc.FS.readFile;
  try {
    // Stopped after OCCT wrote the file, and while it was reading it back.
    let wrote = null;
    // (Embind dispatches an overloaded method through a table kept on the prototype's property: the stand-in carries it along.)
    writer.Perform = Object.assign(function (...args) { perform.apply(this, args); wrote = files(); throw new Error('Stopped.'); }, perform);
    assert.throws(() => evaluator.evaluate(resolved, { export: request }), /Stopped\./);
    assert.equal(wrote.length, 1, 'the file was there when the write stopped');
    writer.Perform = perform;
    oc.FS.readFile = () => { throw new Error('Stopped while reading.'); };
    assert.throws(() => evaluator.evaluate(resolved, { export: request }), /Stopped while reading\./);
    oc.FS.readFile = readFile;
    assert.deepEqual(files(), [], 'no export file is left in the virtual file system');
    assert.equal(oc.Interface_Static.IVal('write.step.schema'), schema);
    assert.equal(oc.Interface_Static.CVal('write.step.unit'), unit);
    assert.equal(oc.XCAFDoc_ShapeTool.AutoNaming(), true);
    const next = evaluator.evaluate(resolved, { export: request });
    assert.equal(next.step.products, 1);
    assert.deepEqual(readStepStructure(next.step.bytes).tree, { name: 'Stop', children: [{ name: 'Body1' }] });
    assert.deepEqual(files(), []);
    // The display and the cached model are untouched.
    assert.equal(evaluator.evaluate(resolved, { accepted: true }).volume, shown.volume);
  } finally { writer.Perform = perform; oc.FS.readFile = readFile; evaluator.dispose(); }
});

test('with the marker rolled back, the body list comes from the retained complete model: nothing replayed or meshed', () => {
  const features = [box('f1', 0, 0, 10, 10, 10), importedBox('f2', 'Washer', [20, 0, 0], [25, 5, 5]), box('f3', 40, 0, 5, 5, 5)];
  const evaluator = createDocumentEvaluator();
  try {
    const complete = resolveFeatures(features);
    // Never built: the engine has nothing to list from, and says so instead of building.
    assert.equal(evaluator.evaluate(complete, { export: { format: 'step-bodies' } }), null);
    const shown = evaluator.evaluate(complete, { accepted: true });
    // The marker goes back one step; the complete model stays retained.
    evaluator.evaluate(resolveFeatures(features.slice(0, 2)), { accepted: true });
    const retained = evaluator.retainedDetail().checkpoints.length;
    const list = evaluator.evaluate(complete, { export: { format: 'step-bodies' } });
    assert.deepEqual(list.bodies.map((body) => [body.id, body.name ?? null]), [['f1', null], ['f2', 'Washer'], ['f3', null]]);
    assert.equal(list.vertices, undefined, 'no mesh');
    const faces = (mesh) => mesh.faces.map((face) => `${face.body}|${face.index}|${face.center.map((value) => value.toFixed(6))}|${face.faceCount}`).sort();
    assert.deepEqual(faces(list), faces(shown), 'the same face records as the full build');
    assert.equal(evaluator.retainedDetail().checkpoints.length, retained, 'nothing new retained');
    // The file is written from that same retained model.
    const { request } = stepRequest(list, { title: 'Rolled back' });
    const written = evaluator.evaluate(complete, { export: request });
    assert.deepEqual(readStepStructure(written.step.bytes).tree, { name: 'Rolled back', children: [{ name: 'Body1' }, { name: 'Washer' }, { name: 'Body3' }] });
    // A changed document is not answered from an older build.
    assert.equal(evaluator.evaluate(resolveFeatures([...features.slice(0, 2), box('f3', 40, 0, 6, 5, 5)]), { export: { format: 'step-bodies' } }), null);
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
