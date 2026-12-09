import assert from 'node:assert/strict';
import { test } from 'node:test';
import { collectExportBodies, droppedTriangles, leakyBodies, weldBody } from '../src/export-mesh.js';
import { CHECK_LIST_LIMIT, EXPORT_PREFERENCES_KEY, describeQuality, exportChecks, exportQuality, readExportPreferences, writeExportPreferences } from '../src/export-quality.js';
import { buildBinarySTL, describeStlExport } from '../src/stl-transfer.js';
import { buildThreeMF, collectObjects } from '../src/threemf.js';
import { parseSTL } from '../src/mesh-import.js';

// A display-style mesh: every triangle has its own three vertices (as a tessellation repeats them per face), normals outward.
function meshOf(bodies) {
  const vertices = [], normals = [], triangles = [], faces = [], summary = [];
  for (const body of bodies) {
    const start = triangles.length / 3;
    for (const [a, b, c] of body.triangles) {
      const u = b.map((value, i) => value - a[i]), v = c.map((value, i) => value - a[i]);
      const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
      const length = Math.hypot(...n) || 1;
      const base = vertices.length / 3;
      for (const point of [a, b, c]) { vertices.push(...point); normals.push(...n.map((value) => value / length)); }
      triangles.push(base, base + 1, base + 2);
    }
    faces.push({ body: body.id, start, count: body.triangles.length, index: 0 });
    summary.push({ id: body.id, ...(body.kind ? { kind: body.kind } : {}), ...(body.name ? { name: body.name } : {}) });
  }
  return { vertices: new Float32Array(vertices), normals: new Float32Array(normals), triangles: new Uint32Array(triangles), faces, bodies: summary };
}
function cube(size, [x, y, z] = [0, 0, 0]) {
  const p = (i, j, k) => [x + i * size, y + j * size, z + k * size];
  const quads = [
    [p(0, 0, 0), p(0, 1, 0), p(1, 1, 0), p(1, 0, 0)], [p(0, 0, 1), p(1, 0, 1), p(1, 1, 1), p(0, 1, 1)],
    [p(0, 0, 0), p(1, 0, 0), p(1, 0, 1), p(0, 0, 1)], [p(0, 1, 0), p(0, 1, 1), p(1, 1, 1), p(1, 1, 0)],
    [p(0, 0, 0), p(0, 0, 1), p(0, 1, 1), p(0, 1, 0)], [p(1, 0, 0), p(1, 1, 0), p(1, 1, 1), p(1, 0, 1)],
  ];
  return quads.flatMap(([a, b, c, d]) => [[a, b, c], [a, c, d]]);
}

test('a closed body passes; a body with a missing triangle is reported as open, the same for STL and 3MF', async () => {
  const closed = meshOf([{ id: 'f1', triangles: cube(10) }]);
  const [solid] = collectExportBodies(closed).objects;
  assert.equal(solid.watertight, true);
  assert.equal(solid.openEdges, 0);
  assert.equal(solid.nonManifoldEdges, 0);
  assert.equal(solid.positions.length / 3, 8, 'the per-face copies of the corners are welded');
  assert.ok(Math.abs(solid.volume - 1000) < 1e-6);
  assert.deepEqual(leakyBodies([solid]), []);

  const holed = meshOf([{ id: 'f1', name: 'Bracket', triangles: cube(10).slice(1) }, { id: 'f2', name: 'Pin', triangles: cube(4, [20, 0, 0]) }]);
  const names = new Map([['f1', 'Bracket'], ['f2', 'Pin']]);
  const shared = collectExportBodies(holed, { names });
  assert.deepEqual(leakyBodies(shared.objects), [{ id: 'f1', name: 'Bracket', openEdges: 3, nonManifoldEdges: 0 }]);
  const stl = buildBinarySTL(holed, { names });
  const threeMF = await buildThreeMF(holed, { names });
  assert.deepEqual(stl.warnings, threeMF.warnings, 'both formats report the same findings');
  assert.match(stl.warnings[0], /Bracket is not watertight \(3 open edges\)/);
  assert.match(describeStlExport({ ...stl, quality: exportQuality('fine') }, 'x.stl'), /Fine \(0\.01 mm chord, 0\.1 rad\) mesh[\s\S]*Bracket is not watertight/);
  // A doubled face is non-manifold.
  const doubled = meshOf([{ id: 'f1', triangles: [...cube(10), cube(10)[0]] }]);
  assert.equal(collectObjects(doubled).objects[0].nonManifoldEdges, 3);
});

test('degenerate triangles are dropped, counted and reported; the STL written is the welded, outward mesh', () => {
  const triangles = cube(10);
  const sliver = [[0, 0, 0], [5, 0, 0], [10, 0, 0]]; // zero area
  const point = [[1, 1, 1], [1, 1, 1], [2, 2, 2]]; // two corners the same
  const mesh = meshOf([{ id: 'f1', name: 'Box', triangles: [...triangles, sliver, point] }]);
  const built = buildBinarySTL(mesh);
  assert.equal(built.triangles, 12);
  assert.equal(built.dropped, 2);
  assert.match(describeStlExport(built, 'Box.stl'), /12 triangles[\s\S]*2 degenerate triangles dropped/);
  assert.equal(droppedTriangles(collectExportBodies(mesh).objects), 2);
  const back = parseSTL(built.bytes);
  let volume = 0;
  for (let t = 0; t < back.triangles.length; t += 3) {
    const [a, b, c] = [0, 1, 2].map((k) => back.vertices.slice(back.triangles[t + k] * 3, back.triangles[t + k] * 3 + 3));
    volume += (a[0] * (b[1] * c[2] - b[2] * c[1]) - a[1] * (b[0] * c[2] - b[2] * c[0]) + a[2] * (b[0] * c[1] - b[1] * c[0])) / 6;
  }
  assert.ok(Math.abs(volume - 1000) < 1e-3, `outward volume ${volume}`);
});

test('the weld and edge check stay fast and allocation-light on hundreds of thousands of triangles', () => {
  // A 300 x 300 grid of quads folded into a closed box-like sheet is enough; an open grid is simpler and just as heavy.
  const n = 400;
  const vertexCount = (n + 1) * (n + 1);
  const vertices = new Float32Array(vertexCount * 3);
  for (let j = 0; j <= n; j++) for (let i = 0; i <= n; i++) { const at = (j * (n + 1) + i) * 3; vertices[at] = i * 0.5; vertices[at + 1] = j * 0.5; }
  const triangles = new Uint32Array(n * n * 6);
  let t = 0;
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const a = j * (n + 1) + i, b = a + 1, c = a + n + 2, d = a + n + 1;
    triangles.set([a, b, c, a, c, d], t); t += 6;
  }
  const mesh = { vertices, normals: null, triangles, faces: [{ body: 'g', start: 0, count: n * n * 2, index: 0 }], bodies: [{ id: 'g', kind: 'mesh' }] };
  const started = performance.now();
  const welded = weldBody(mesh, [[0, n * n * 2]]);
  const ms = performance.now() - started;
  assert.equal(welded.triangles.length / 3, 320000);
  assert.equal(welded.openEdges, 4 * n, 'only the border of the sheet is open');
  assert.equal(welded.nonManifoldEdges, 0);
  assert.ok(ms < 5000, `${ms} ms for 320,000 triangles`);
});

test('the check before saving lists only what applies, and nothing at all for a clean export', () => {
  assert.equal(exportChecks({}), null);
  assert.equal(exportChecks({ hidden: [{ id: 'f1', name: 'Lid' }], scope: 'selection' }), null, 'an export of selected bodies is not affected by hidden bodies');
  assert.equal(exportChecks({ rolledBack: { position: 3, steps: 3 } }), null, 'a marker at the end is not rolled back');

  const failed = exportChecks({ failed: [{ name: 'Fillet 2', error: 'OCCT round failed: the radius is too large.' }] });
  assert.equal(failed.defaultAction, 'cancel', 'leaving out failed steps is never the default');
  assert.deepEqual(failed.items.map((item) => item.kind), ['failed']);
  assert.equal(failed.items[0].title, '1 step failed and is left out of the file');
  assert.deepEqual(failed.items[0].lines, ['Fillet 2: OCCT round failed: the radius is too large.']);

  const many = exportChecks({ failed: Array.from({ length: CHECK_LIST_LIMIT + 4 }, (_, i) => ({ name: `Step ${i + 1}`, error: 'x'.repeat(400) })) });
  assert.equal(many.items[0].lines.length, CHECK_LIST_LIMIT, 'the list is capped');
  assert.equal(many.items[0].more, 4);
  assert.ok(many.items[0].lines[0].length <= 170, 'long errors are shortened');
  assert.match(many.items[0].title, /10 steps failed and are left out/);

  const hidden = exportChecks({ hidden: [{ id: 'f2', name: 'Lid' }], visible: 2 });
  assert.equal(hidden.chooseBodies, true);
  assert.equal(hidden.visibleAvailable, true);
  assert.equal(hidden.defaultAction, 'export');
  assert.equal(hidden.items[0].title, '1 hidden body in the model');
  const allHidden = exportChecks({ hidden: [{ id: 'f1', name: 'A' }, { id: 'f2', name: 'B' }], visible: 0 });
  assert.equal(allHidden.visibleAvailable, false, 'no visible-only choice when nothing is visible');
  assert.match(allHidden.items[0].text, /Every body is hidden/);

  const rolled = exportChecks({ rolledBack: { position: 2, steps: 7 } });
  assert.match(rolled.items[0].text, /step 2 of 7\. The file will contain the complete model, all 7 steps, not the rolled-back state on screen/);

  const leaky = exportChecks({ leaky: [{ name: 'Scan', openEdges: 12, nonManifoldEdges: 0 }, { name: 'Lid', openEdges: 0, nonManifoldEdges: 1, hidden: true }] });
  assert.deepEqual(leaky.items[0].lines, ['Scan: 12 open edges', 'Lid (hidden): 1 non-manifold edge']);
  assert.equal(leaky.items[0].title, '2 bodies are not watertight');

  const everything = exportChecks({ failed: [{ name: 'Hole 1', error: 'gone' }], hidden: [{ id: 'f2', name: 'Lid' }], visible: 1, rolledBack: { position: 1, steps: 4 }, leaky: [{ name: 'Scan', openEdges: 3, nonManifoldEdges: 0 }] });
  assert.deepEqual(everything.items.map((item) => item.kind), ['failed', 'hidden', 'rolled-back', 'leaky']);
  assert.equal(everything.defaultAction, 'cancel');
});

test('the export quality and STL unit are remembered; blocked or damaged storage falls back to the defaults', () => {
  const store = new Map();
  const storage = { getItem: (key) => store.get(key) ?? null, setItem: (key, value) => store.set(key, String(value)) };
  assert.deepEqual(readExportPreferences(storage), { quality: 'fine', stlUnits: 'mm' }, 'Fine and millimetres by default');
  assert.equal(writeExportPreferences({ quality: 'standard', stlUnits: 'in' }, storage), true);
  assert.deepEqual(readExportPreferences(storage), { quality: 'standard', stlUnits: 'in' });
  assert.equal(writeExportPreferences({ quality: 'draft' }, storage), true);
  assert.deepEqual(readExportPreferences(storage), { quality: 'draft', stlUnits: 'in' }, 'a 3MF export keeps the STL unit');
  store.set(EXPORT_PREFERENCES_KEY, '{"version":1,"quality":"ultra","stlUnits":"furlong"}');
  assert.deepEqual(readExportPreferences(storage), { quality: 'fine', stlUnits: 'mm' }, 'unknown values are not used');
  store.set(EXPORT_PREFERENCES_KEY, '{oops');
  assert.deepEqual(readExportPreferences(storage), { quality: 'fine', stlUnits: 'mm' });
  const blocked = { getItem() { throw new DOMException('blocked', 'SecurityError'); }, setItem() { throw new DOMException('blocked', 'SecurityError'); } };
  assert.deepEqual(readExportPreferences(blocked), { quality: 'fine', stlUnits: 'mm' });
  assert.equal(writeExportPreferences({ quality: 'draft' }, blocked), false);
  assert.deepEqual(readExportPreferences(undefined), { quality: 'fine', stlUnits: 'mm' });
  assert.equal(writeExportPreferences({ quality: 'draft' }, undefined), false);
  assert.equal(describeQuality(exportQuality('standard')), 'Standard (0.05 mm chord, 0.15 rad)');
  assert.equal(exportQuality('nonsense').id, 'fine');
});
