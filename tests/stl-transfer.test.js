import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { stlFeature } from '../src/asset-model.js';
import { createEditor } from '../src/editor.js';
import { resolveFeatures } from '../src/document.js';
import { evaluateDocument, initializeKernel } from '../src/kernel.js';
import { parseSTL } from '../src/mesh-import.js';
import { parseProject, serializeProject } from '../src/project.js';
import {
  STL_EXPORT_LIMITS, STL_IMPORT_LIMITS, STL_UNIT_TO_MM, buildBinarySTL, classifyStlFiles, describeStlExport, describeStlImport,
  featureFromStl, meshNameFromFile, selectionBodyIds, stlDownloadName,
} from '../src/stl-transfer.js';

before(async () => initializeKernel({ wasmBinary: await readFile(fileURLToPath(import.meta.resolve('replicad-opencascadejs/wasm'))) }));

const ascii = 'solid Triangle\nfacet normal 0 0 1\nouter loop\nvertex 0 0 0\nvertex 1 0 0\nvertex 0 1 0\nendloop\nendfacet\nendsolid Triangle\n';
const box = (id, rest = {}) => ({ id, type: 'box', operation: 'new', placement: { origin: 'XY' }, u: 0, v: 0, length: 10, width: 10, height: 10, ...rest });
const triangle = { id: 'f2', type: 'mesh', name: 'Triangle', vertices: [0, 0, 0, 10, 0, 0, 0, 10, 0], triangles: [0, 1, 2], groupAngle: 30 };
const near = (actual, expected, tolerance = 1e-3) => assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} vs ${expected}`);
const extent = (vertices) => [0, 1, 2].map((axis) => {
  const values = [];
  for (let i = axis; i < vertices.length; i += 3) values.push(vertices[i]);
  return [Math.min(...values), Math.max(...values)];
});
const signedVolume = (parsed) => {
  let volume = 0;
  for (let t = 0; t < parsed.triangles.length; t += 3) {
    const at = (index) => parsed.vertices.slice(index * 3, index * 3 + 3);
    const [a, b, c] = [at(parsed.triangles[t]), at(parsed.triangles[t + 1]), at(parsed.triangles[t + 2])];
    volume += (a[0] * (b[1] * c[2] - b[2] * c[1]) - a[1] * (b[0] * c[2] - b[2] * c[0]) + a[2] * (b[0] * c[1] - b[1] * c[0])) / 6;
  }
  return volume;
};
function synthetic(bodies) {
  const vertices = [];
  const normals = [];
  const triangles = [];
  const faces = [];
  const summary = [];
  for (const body of bodies) {
    const start = triangles.length / 3;
    for (const [a, b, c, options = {}] of body.triangles) {
      const u = b.map((value, i) => value - a[i]);
      const v = c.map((value, i) => value - a[i]);
      const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
      const length = Math.hypot(...n) || 1;
      const normal = n.map((value) => value / length);
      const winding = options.flip ? [a, c, b] : [a, b, c];
      const base = vertices.length / 3;
      for (const point of winding) {
        vertices.push(...point);
        normals.push(...(options.inward ? normal.map((value) => -value) : normal));
      }
      triangles.push(base, base + 1, base + 2);
    }
    faces.push({ body: body.id, start, count: body.triangles.length });
    summary.push({ id: body.id, name: body.name, kind: body.kind, volume: body.kind === 'mesh' || body.kind === 'surface' ? null : 1 });
  }
  return { vertices: new Float32Array(vertices), normals: new Float32Array(normals), triangles: new Uint32Array(triangles), faces, bodies: summary };
}
const tri = (a, b, c, options) => [a, b, c, options];

test('classification accepts STL names, rejects other files, and enforces file and byte budgets before reading', () => {
  const files = [
    { name: 'A.STL', size: 10, type: '' },
    { name: 'notes.txt', size: 4, type: 'text/plain' },
    { name: 'scan', size: 8, type: 'model/stl' },
    { name: 'empty.stl', size: 0 },
    { name: 'huge.stl', size: STL_IMPORT_LIMITS.maxBytes + 1 },
  ];
  const result = classifyStlFiles(files);
  assert.deepEqual(result.accepted.map((file) => file.name), ['A.STL', 'scan']);
  assert.equal(result.totalBytes, 18);
  assert.match(result.rejected.find((file) => file.name === 'notes.txt').reason, /Only STL/);
  assert.match(result.rejected.find((file) => file.name === 'empty.stl').reason, /empty/);
  assert.match(result.rejected.find((file) => file.name === 'huge.stl').reason, /100 MB/);
  const many = Array.from({ length: STL_IMPORT_LIMITS.maxFiles + 2 }, (_, i) => ({ name: `p${i}.stl`, size: 10 }));
  const capped = classifyStlFiles(many);
  assert.equal(capped.accepted.length, STL_IMPORT_LIMITS.maxFiles);
  assert.match(capped.rejected.at(-1).reason, /at once/);
  const bulky = [{ name: 'a.stl', size: 60_000_000 }, { name: 'b.stl', size: 50_000_000 }];
  assert.match(classifyStlFiles(bulky).rejected[0].reason, /total/);
});

test('duplicate file names stay unique and a parsed STL becomes a mesh feature', () => {
  const used = new Set(['triangle']);
  assert.equal(meshNameFromFile('Triangle.stl', used), 'Triangle 2');
  assert.equal(meshNameFromFile('bracket.stl', used), 'bracket');
  const made = featureFromStl(ascii, { name: 'Triangle', units: 'mm', angle: 30 });
  assert.equal(made.feature.type, 'mesh');
  assert.equal(made.feature.triangles.length, 3);
  assert.equal(made.parsed.sourceFormat, 'ascii');
  assert.throws(() => featureFromStl(ascii, { name: 'Triangle', angle: 200 }), /0 to 180/);
  assert.equal(stlFeature(made.parsed, { name: 'Triangle.stl', angle: 30 }).name, 'Triangle');
});

test('binary export round-trips triangles, keeps outward normals, and scales unitless STL back to millimetres', () => {
  const parsed = parseSTL(ascii, { units: 'in' });
  const mesh = synthetic([{
    id: 'f1', name: 'Triangle', kind: 'mesh',
    triangles: [[
      parsed.vertices.slice(0, 3), parsed.vertices.slice(3, 6), parsed.vertices.slice(6, 9),
    ]],
  }]);
  const built = buildBinarySTL(mesh, { units: 'in' });
  assert.equal(built.bytes[0], 'I'.charCodeAt(0), 'the binary header does not start with solid');
  assert.equal(new DataView(built.bytes.buffer).getUint32(80, true), 1);
  const back = parseSTL(built.bytes, { units: 'in' });
  assert.equal(back.sourceFormat, 'binary');
  for (let i = 0; i < parsed.vertices.length; i++) near(back.vertices[i], parsed.vertices[i], 1e-4);
  const raw = parseSTL(built.bytes, { units: 'mm' });
  near(raw.vertices[3], 1, 1e-5);
  const dot = back.normals[0][0] * 0 + back.normals[0][1] * 0 + back.normals[0][2] * 1;
  assert.ok(dot > 0.9, JSON.stringify(back.normals));
  const flipped = synthetic([{
    id: 'f1', name: 'Tri', kind: 'mesh',
    triangles: [tri([0, 0, 0], [1, 0, 0], [0, 1, 0], { flip: true })],
  }]);
  const fixed = parseSTL(buildBinarySTL(flipped).bytes);
  assert.ok(fixed.normals[0][2] > 0.9);
});

test('selected bodies export alone, the whole model includes every solid and mesh, and a surface-only model is an error', () => {
  const mesh = synthetic([
    { id: 'f1', name: 'Left', triangles: [tri([0, 0, 0], [1, 0, 0], [0, 1, 0])] },
    { id: 'f2', name: 'Right', kind: 'mesh', triangles: [tri([10, 0, 0], [11, 0, 0], [10, 1, 0])] },
    { id: 'f3', name: 'Quilt', kind: 'surface', triangles: [tri([0, 5, 0], [1, 5, 0], [0, 6, 0])] },
  ]);
  const selected = buildBinarySTL(mesh, { bodyIds: selectionBodyIds(mesh, { bodies: ['f2'], keys: ['f1|plane|0'] }) });
  assert.equal(selected.scope, 'selection');
  assert.deepEqual(selected.bodies.map((body) => body.id), ['f1', 'f2']);
  const onlyRight = buildBinarySTL(mesh, { bodyIds: ['f2'] });
  const xs = extent(parseSTL(onlyRight.bytes).vertices)[0];
  assert.ok(xs[0] > 9 && xs[1] < 12, JSON.stringify(xs));
  const whole = buildBinarySTL(mesh);
  assert.equal(whole.scope, 'model');
  assert.equal(whole.triangles, 2);
  assert.equal(whole.skipped.length, 1);
  assert.match(whole.skipped[0].reason, /open surface/);
  assert.throws(() => buildBinarySTL(synthetic([{ id: "s", name: "Quilt", kind: "surface", triangles: [tri([0, 0, 0], [1, 0, 0], [0, 1, 0])] }])), /Nothing to export/);
  assert.throws(() => buildBinarySTL(null), /Nothing to export/);
  assert.throws(() => buildBinarySTL(mesh, { bodyIds: ['missing'] }), /selection is not in the model/);
  assert.equal(stlDownloadName({ projectName: 'Test / Bracket', bodies: whole.bodies, scope: 'model' }), 'Test - Bracket.stl');
  assert.equal(stlDownloadName({ projectName: 'Test / Bracket', bodies: [{ id: 'f2', name: 'Pin' }], scope: 'selection' }), 'Pin.stl');
  assert.match(describeStlExport(whole, 'Model.stl'), /2 bodies, 2 triangles, binary STL, millimetres/);
  assert.match(describeStlImport({ imported: [{ name: 'Pin' }], failed: [{ name: 'bad.stl', reason: 'incomplete' }], units: 'mm' }), /Imported 1 STL mesh in millimetres: Pin/);
  assert.ok(STL_EXPORT_LIMITS.maxBytes <= 100_000_000);
  assert.equal(STL_UNIT_TO_MM.in, 25.4);
});

test('a moved CAD body and a moved imported mesh export their world positions, and the mesh feature itself stays unmoved', () => {
  const movedBox = evaluateDocument(resolveFeatures([
    box('f1'),
    { id: 'f9', type: 'move', bodies: ['f1'], t: [20, 0, 0], r: [0, 0, 0], pivot: [0, 0, 0] },
  ]));
  const boxStl = parseSTL(buildBinarySTL(movedBox).bytes);
  const boxX = extent(boxStl.vertices)[0];
  assert.ok(boxX[0] > 19 && boxX[1] < 31, JSON.stringify(boxX));
  assert.ok(signedVolume(boxStl) > 900, signedVolume(boxStl));
  const scene = evaluateDocument(resolveFeatures([
    box('f1'),
    { ...box('f3'), u: 100 },
    triangle,
    { id: 'f4', type: 'move', bodies: ['f2'], t: [0, 0, 15], r: [0, 0, 0], pivot: [0, 0, 0] },
  ]));
  const whole = buildBinarySTL(scene);
  assert.deepEqual(whole.bodies.map((body) => body.id), ['f1', 'f3', 'f2']);
  const onlyMesh = parseSTL(buildBinarySTL(scene, { bodyIds: ['f2'] }).bytes);
  const meshZ = extent(onlyMesh.vertices)[2];
  near(meshZ[0], 15, 1e-4);
  near(meshZ[1], 15, 1e-4);
  const onlyFar = extent(parseSTL(buildBinarySTL(scene, { bodyIds: ['f3'] }).bytes).vertices)[0];
  assert.ok(onlyFar[0] > 90, JSON.stringify(onlyFar));
  assert.deepEqual(triangle.vertices.slice(0, 3), [0, 0, 0], 'the stored mesh recipe is not baked by export');
});

test('an imported STL is one Undo step, leaves the previous body untouched, and reopens from a saved project', async () => {
  const kernel = { evaluate: async (features) => evaluateDocument(features), cancel() {} };
  const editor = createEditor(kernel);
  assert.equal(editor.begin(box('ignored')), true);
  assert.equal(await editor.apply(editor.state.draft), true);
  const before = [...editor.state.mesh.vertices];
  const made = featureFromStl(ascii, { name: 'Triangle', angle: 30 });
  assert.equal(editor.begin(made.feature), true);
  assert.equal(await editor.apply(editor.state.draft), true);
  assert.equal(editor.state.features[1].type, 'mesh');
  assert.equal(editor.state.mesh.bodies.at(-1).kind, 'mesh');
  assert.deepEqual([...editor.state.mesh.vertices].slice(0, before.length), before);
  const text = serializeProject({ name: 'Mesh Part', features: editor.state.features, metadata: editor.state.metadata, timelinePosition: editor.state.timelinePosition });
  const other = createEditor(kernel);
  const loaded = await other.load(parseProject(text));
  assert.equal(loaded.ok, true);
  assert.equal(other.state.features[1].type, 'mesh');
  assert.deepEqual(other.state.features[1].triangles, editor.state.features[1].triangles);
  assert.equal(other.state.mesh.bodies[1].kind, 'mesh');
  assert.equal(await editor.undo(), true);
  assert.equal(editor.state.features.length, 1);
  assert.equal(editor.state.mesh.bodies.length, 1);
  assert.deepEqual([...editor.state.mesh.vertices], before);
  assert.equal(editor.state.mesh.bodies[0].kind, undefined);
});


test('large meshes export without exceeding JavaScript argument limits', () => {
  const count = 150000;
  const mesh = {
    vertices: [0, 0, 0, 1, 0, 0, 0, 1, 0],
    triangles: new Uint32Array(count * 3).map((_, i) => i % 3),
    faces: [{ body: 'mesh', start: 0, count }],
    bodies: [{ id: 'mesh', kind: 'mesh' }],
  };
  const result = buildBinarySTL(mesh);
  assert.equal(result.triangles, count);
  assert.equal(result.bytes.byteLength, 84 + count * 50);
  mesh.vertices[3] = 1e40;
  assert.throws(() => buildBinarySTL(mesh), /coordinate/);
});
