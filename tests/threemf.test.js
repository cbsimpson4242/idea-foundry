import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { initializeKernel, evaluateDocument } from '../src/kernel.js';
import { resolveFeatures } from '../src/document.js';
import { buildThreeMF, collectObjects, describeExport, weldBody, xmlEscape } from '../src/threemf.js';
import { boundsOf, cube, displayMesh, isClosedManifold, meshBodyVolume, readPackage, signedVolume } from './threemf-helpers.js';

before(async () => initializeKernel({ wasmBinary: await readFile(fileURLToPath(import.meta.resolve('replicad-opencascadejs/wasm'))) }));
const NOW = new Date(Date.UTC(2026, 10, 7, 12, 0, 0));
const near = (actual, expected, tolerance = 1e-4) => assert.ok(Math.abs(actual - expected) <= tolerance * Math.max(1, Math.abs(expected)), `${actual} vs ${expected}`);

// ---- the package ----------------------------------------------------------------------------------------------------------

test('a package is a valid OPC/3MF: content types, root relationship, core model in millimetres', async () => {
  const mesh = displayMesh([{ id: 'f1', triangles: cube(10) }]);
  const result = await buildThreeMF(mesh, { title: 'Bracket', now: NOW });
  const pack = await readPackage(result.bytes);
  assert.deepEqual(pack.names, ['[Content_Types].xml', '_rels/.rels', '3D/3dmodel.model']);
  assert.match(pack.contentTypes, /Extension="rels" ContentType="application\/vnd\.openxmlformats-package\.relationships\+xml"/);
  assert.match(pack.contentTypes, /Extension="model" ContentType="application\/vnd\.ms-package\.3dmanufacturing-3dmodel\+xml"/);
  assert.match(pack.rels, /Target="\/3D\/3dmodel\.model"/);
  assert.match(pack.rels, /Type="http:\/\/schemas\.microsoft\.com\/3dmanufacturing\/2013\/01\/3dmodel"/);
  assert.equal(pack.model.unit, 'millimeter');
  assert.equal(pack.model.xmlns, 'http://schemas.microsoft.com/3dmanufacturing/core/2015/02');
  assert.equal(pack.metadata.Title, 'Bracket');
  assert.equal(pack.metadata.Application, 'Idea Foundry 3.0');
  assert.equal(pack.metadata.CreationDate, '2026-11-07T12:00:00Z');
  assert.match(pack.xml, /^<\?xml version="1\.0" encoding="UTF-8"\?>/);
});

test('display-mesh duplicates are welded: a cube is 8 vertices and 12 triangles, closed and outward (positive volume)', async () => {
  const pack = await readPackage((await buildThreeMF(displayMesh([{ id: 'f1', triangles: cube(10, [5, -3, 2]) }]), { now: NOW })).bytes);
  const [object] = pack.objects;
  assert.equal(pack.objects.length, 1);
  assert.equal(object.vertices.length, 8);
  assert.equal(object.triangles.length, 12);
  assert.ok(isClosedManifold(object));
  near(signedVolume(object), 1000);
  assert.deepEqual(boundsOf(pack.objects), { min: [5, -3, 2], max: [15, 7, 12] });
  assert.equal(pack.items.length, 1);
  assert.equal(pack.items[0].objectid, object.id);
  assert.equal(object.type, 'model');
});

test('multiple bodies keep their own placements: one object and one build item each, no merging', async () => {
  const mesh = displayMesh([
    { id: 'f1', triangles: cube(10) },
    { id: 'f2', triangles: cube(4, [100, 0, 0]) },
    { id: 'f3.1', triangles: cube(2, [0, -50, 30]) },
  ]);
  const result = await buildThreeMF(mesh, { now: NOW, names: new Map([['f1', 'Base'], ['f2', 'Pin']]) });
  const pack = await readPackage(result.bytes);
  assert.deepEqual(pack.objects.map((o) => o.name), ['Base', 'Pin', 'Body f3.1']);
  assert.deepEqual(pack.items.map((item) => item.objectid), pack.objects.map((o) => o.id));
  assert.equal(new Set(pack.objects.map((o) => o.id)).size, 3);
  assert.deepEqual(pack.items.map((item) => item.partnumber), ['f1', 'f2', 'f3.1']);
  assert.deepEqual(pack.objects.map((o) => Math.round(signedVolume(o))), [1000, 64, 8]);
  assert.deepEqual(boundsOf([pack.objects[1]]), { min: [100, 0, 0], max: [104, 4, 4] });
  assert.deepEqual(boundsOf([pack.objects[2]]), { min: [0, -50, 30], max: [2, -48, 32] });
  assert.equal(result.objects, 3);
  assert.equal(result.triangles, 36);
  assert.equal(result.vertices, 24);
  assert.ok(pack.objects.every((object) => object.vertices.every((v) => v.every(Number.isFinite))));
  assert.ok(pack.items.every((item) => !('transform' in item)), 'positions are baked into the vertices');
});

test('winding is made outward: mis-wound triangles follow the kernel normals; an inside-out shell is flipped', async () => {
  const good = cube(10);
  // Some triangles wound backwards while their stored normals still point outward.
  const mixed = good.map(([a, b, c], i) => (i % 3 === 0 ? [a, c, b] : [a, b, c]));
  // The whole shell inside-out, normals following the winding (inward).
  const inverted = cube(10, [20, 0, 0], { inside: true });
  const mesh = displayMesh([{ id: 'f1', triangles: mixed, normalTriangles: good }, { id: 'f2', triangles: inverted }]);
  const pack = await readPackage((await buildThreeMF(mesh, { now: NOW })).bytes);
  for (const object of pack.objects) {
    assert.ok(isClosedManifold(object), `${object.name} is consistently oriented`);
    near(signedVolume(object), 1000);
  }
  const welded = weldBody(mesh, [[0, 12]]);
  assert.equal(welded.reoriented, 4);
  assert.ok(welded.watertight);
});

test('surfaces and empty bodies are skipped and reported; open or non-manifold meshes are exported with a warning', async () => {
  const open = cube(10).slice(0, 10); // two triangles missing
  const mesh = displayMesh([
    { id: 'f1', triangles: cube(10) },
    { id: 'f2', triangles: cube(5, [30, 0, 0]), kind: 'surface', name: 'Skin' },
    { id: 'f3', triangles: open, kind: 'mesh', name: 'Scan' },
    { id: 'f4', triangles: [] },
  ]);
  const { objects, skipped, warnings } = collectObjects(mesh, {});
  assert.deepEqual(objects.map((o) => o.id), ['f1', 'f3']);
  assert.deepEqual(skipped.map((s) => [s.id, s.name]), [['f2', 'Skin'], ['f4', 'Body f4']]);
  assert.match(skipped[0].reason, /open surface/);
  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /Scan is not watertight/);
  const result = await buildThreeMF(mesh, { now: NOW });
  assert.equal(result.objects, 2);
  const text = describeExport(result, 'x.3mf');
  assert.match(text, /Exported x\.3mf: 2 bodies/);
  assert.match(text, /skipped Skin/);
  assert.match(text, /not watertight/);
});

test('an empty model, a model of only surfaces, and a null mesh each refuse with a plain message', async () => {
  await assert.rejects(buildThreeMF(null), /Nothing to export/);
  await assert.rejects(buildThreeMF({ vertices: new Float32Array(), normals: new Float32Array(), triangles: new Uint32Array(), faces: [], bodies: [] }), /Nothing to export/);
  await assert.rejects(buildThreeMF(displayMesh([{ id: 'f1', triangles: cube(5), kind: 'surface', name: 'Skin' }])), /Nothing to export: Skin \(it is an open surface, not a solid\)/);
});

test('names, titles and colours are XML-safe; only explicit colours become base materials', async () => {
  assert.equal(xmlEscape('A & <B> "q" \'s\' \u0001\u0008'), 'A &amp; &lt;B&gt; &quot;q&quot; &apos;s&apos; ');
  const mesh = displayMesh([{ id: 'f1', triangles: cube(5) }, { id: 'f2', triangles: cube(5, [10, 0, 0]) }, { id: 'f3', triangles: cube(5, [20, 0, 0]) }]);
  const names = new Map([['f1', 'Lid <"A"> & Co'], ['f2', 'Case'], ['f3', 'Plain']]);
  const colors = new Map([['f1', { name: 'Red part', color: '#ff0000' }], ['f2', { name: 'Red part', color: '#FF0000' }], ['f3', { name: 'bad', color: 'red' }]]);
  const pack = await readPackage((await buildThreeMF(mesh, { title: 'R&D <1>', names, colors, now: NOW })).bytes);
  assert.equal(pack.metadata.Title, 'R&D <1>');
  assert.equal(pack.objects[0].name, 'Lid <"A"> & Co');
  assert.deepEqual(pack.materials, [{ name: 'Red part', displaycolor: '#FF0000' }]);
  assert.deepEqual(pack.objects.map((o) => o.id), ['2', '3', '4']); // resource 1 is the material group
  assert.deepEqual(pack.objects.map((o) => [o.pid, o.pindex]), [['1', '0'], ['1', '0'], [undefined, undefined]]);
  const plain = await readPackage((await buildThreeMF(mesh, { now: NOW })).bytes);
  assert.deepEqual(plain.materials, []);
  assert.deepEqual(plain.objects.map((o) => o.id), ['1', '2', '3']);
  assert.ok(!plain.xml.includes('basematerials'));
});

// ---- real geometry from the kernel ----------------------------------------------------------------------------------------

const box = (id, rest = {}) => ({ id, type: 'box', operation: 'new', placement: { origin: 'XY' }, u: 0, v: 0, length: 20, width: 20, height: 10, ...rest });
const cylinder = (id, rest = {}) => ({ id, type: 'cylinder', operation: 'new', placement: { origin: 'XY' }, u: 0, v: 0, diameter: 8, height: 12, ...rest });
const scene = () => [
  box('f1'),
  box('f2', { operation: 'cut', u: 5, v: 5, length: 10, width: 10, height: 6 }), // a pocket in the first box
  cylinder('f3', { u: 60, v: 0 }),
  { id: 'f4', type: 'move', bodies: ['f3'], t: [0, 25, 3], r: [0, 0, 0], pivot: [0, 0, 0] },
  { id: 'f5', type: 'plane', method: 'offset', support: { origin: 'XY' }, distance: 40 }, // construction geometry: no body
  box('f6', { u: -50, v: -50, length: 7, width: 9, height: 11 }),
];

test('real model: every solid body exports with its exact volume and position; construction planes add nothing', async () => {
  const mesh = evaluateDocument(resolveFeatures(scene()));
  assert.equal(mesh.bodies.length, 3);
  const result = await buildThreeMF(mesh, { now: NOW });
  const pack = await readPackage(result.bytes);
  assert.equal(pack.objects.length, 3);
  assert.deepEqual(result.warnings, []);
  assert.deepEqual(result.skipped, []);
  mesh.bodies.forEach((body, index) => {
    const object = pack.objects[index];
    assert.ok(isClosedManifold(object), `${body.id} is a closed manifold`);
    near(signedVolume(object), meshBodyVolume(mesh, body.id), 1e-4); // same triangles, same volume
    near(signedVolume(object), body.volume, 3e-2); // and close to the exact B-rep volume (curved faces are tessellated)
  });
  near(signedVolume(pack.objects[0]), 4000 - 600);
  // The cylinder is tessellated, so its extent is within a few microns of the exact 56..64 x 21..29; its height is exact.
  const cyl = boundsOf([pack.objects[1]]);
  [56, 21].forEach((value, axis) => assert.ok(Math.abs(cyl.min[axis] - value) < 0.05, `cylinder min ${axis}: ${cyl.min[axis]}`));
  [64, 29].forEach((value, axis) => assert.ok(Math.abs(cyl.max[axis] - value) < 0.05, `cylinder max ${axis}: ${cyl.max[axis]}`));
  assert.equal(cyl.min[2], 3);
  assert.equal(cyl.max[2], 15);
  assert.deepEqual(boundsOf([pack.objects[2]]), { min: [-50, -50, 0], max: [-43, -41, 11] });
  // A cylinder has many more triangles than a box; the pocketed box has more than the 12 of a plain one.
  assert.ok(pack.objects[1].triangles.length > 24);
  assert.ok(pack.objects[0].triangles.length > 12);
  const world = boundsOf(pack.objects);
  const reference = { min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity] };
  for (let v = 0; v < mesh.vertices.length; v += 3) for (let a = 0; a < 3; a++) { reference.min[a] = Math.min(reference.min[a], mesh.vertices[v + a]); reference.max[a] = Math.max(reference.max[a], mesh.vertices[v + a]); }
  world.min.forEach((value, a) => near(value, reference.min[a], 1e-5));
  world.max.forEach((value, a) => near(value, reference.max[a], 1e-5));
});

test('real model: an open imported mesh exports as an object but is reported as not watertight', async () => {
  const features = [box('f1'), { id: 'f2', type: 'mesh', name: 'Single triangle', vertices: [0, 0, 20, 10, 0, 20, 0, 10, 20], triangles: [0, 1, 2], groupAngle: 30 }];
  const mesh = evaluateDocument(resolveFeatures(features));
  const result = await buildThreeMF(mesh, { now: NOW, names: new Map([['f2', 'Single triangle']]) });
  assert.equal(result.objects, 2);
  assert.equal(result.warnings.length, 1);
  assert.match(result.warnings[0], /Single triangle is not watertight/);
});

// An independent implementation (Python's zipfile + ElementTree) must agree with what the JS reader saw.
test('an independent reader accepts the package: well-formed XML, valid indices, every vertex used', { skip: spawnSync('python3', ['--version']).status !== 0 && 'python3 not available' }, async () => {
  const mesh = evaluateDocument(resolveFeatures(scene()));
  const bytes = (await buildThreeMF(mesh, { title: 'Scene & more', now: NOW })).bytes;
  const dir = mkdtempSync(join(tmpdir(), '3mf-test-'));
  try {
    writeFileSync(join(dir, 'a.3mf'), bytes);
    const script = `
import sys, zipfile, json
import xml.etree.ElementTree as ET
z = zipfile.ZipFile(sys.argv[1]); assert z.testzip() is None
for n in z.namelist():
    ET.fromstring(z.read(n))
ns = {'m': 'http://schemas.microsoft.com/3dmanufacturing/core/2015/02'}
root = ET.fromstring(z.read('3D/3dmodel.model'))
assert root.get('unit') == 'millimeter'
ids = []; out = []
for o in root.findall('m:resources/m:object', ns):
    ids.append(o.get('id'))
    vs = o.findall('m:mesh/m:vertices/m:vertex', ns); ts = o.findall('m:mesh/m:triangles/m:triangle', ns)
    used = set()
    for t in ts:
        idx = [int(t.get('v1')), int(t.get('v2')), int(t.get('v3'))]
        assert len(set(idx)) == 3 and all(0 <= i < len(vs) for i in idx)
        used.update(idx)
    assert len(used) == len(vs)
    out.append([len(vs), len(ts)])
assert len(set(ids)) == len(ids)
items = [i.get('objectid') for i in root.findall('m:build/m:item', ns)]
assert items == ids
print(json.dumps({'objects': out, 'title': [m.text for m in root.findall('m:metadata', ns) if m.get('name') == 'Title']}))
`;
    const result = spawnSync('python3', ['-I', '-c', script, join(dir, 'a.3mf')], { encoding: 'utf8' });
    assert.equal(result.status, 0, result.stderr);
    const parsed = JSON.parse(result.stdout);
    const ours = (await readPackage(bytes)).objects.map((o) => [o.vertices.length, o.triangles.length]);
    assert.deepEqual(parsed.objects, ours);
    assert.deepEqual(parsed.title, ['Scene & more']);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
