// Exact OCCT volumes of regions from crossing curves and of the new sketch tools, against hand-computed values.
import assert from 'node:assert/strict';
import { before, test } from 'node:test';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { evaluateDocument, initializeKernel } from '../src/kernel.js';
import { resolveFeatures } from '../src/document.js';
import { analyzeSketch } from '../src/sketch-profiles.js';
import { createSketchDraft } from '../src/sketch-draft.js';
import { emptySketch } from '../src/sketch-model.js';
import { parseProject } from '../src/project.js';
import { filletSketch, offsetSketch, trimSketch } from '../src/sketch-modify.js';
import { extrudeOf, multi, near, rectangle, sketchOf } from './sketch-fixtures.js';

before(async () => initializeKernel({ wasmBinary: await readFile(fileURLToPath(import.meta.resolve('replicad-opencascadejs/wasm'))) }));
const run = (features) => evaluateDocument(resolveFeatures(features));
const keyAt = (sketch, point) => {
  const found = analyzeSketch(sketch).profiles.filter((p) => p.contains(point));
  assert.equal(found.length, 1, `one region at ${point}`);
  return found[0].key;
};
const drawn = (tool, points, options) => { const d = createSketchDraft(emptySketch({ origin: 'XY' })); d.draw(tool, points, false, true, options); return { ...d.sketch, id: 'sk' }; };

test('crossing squares: each region and their union extrude to exact volumes', () => {
  const s = multi([{ rect: [20, 20, 0, 0] }, { rect: [20, 20, 10, 10] }], { id: 'sk' });
  near(assert, run([s, extrudeOf(s, [keyAt(s, [15, 15])], 10, 'new', 'x')]).volume, 1000, 1e-9);
  near(assert, run([s, extrudeOf(s, [keyAt(s, [5, 5])], 10, 'new', 'x')]).volume, 3000, 1e-9);
  const all = analyzeSketch(s).profiles.map((p) => p.key);
  const mesh = run([s, extrudeOf(s, all, 10, 'new', 'x')]);
  near(assert, mesh.volume, 7000, 1e-9);
  assert.equal(mesh.bodies.length, 3);
});

test('a bow-tie triangle, a half disc cut by a line and a circle bite extrude exactly (analytic arcs)', () => {
  const bow = sketchOf({ id: 'sk', points: { a: [0, 0], b: [10, 10], c: [10, 0], d: [0, 10] }, lines: { e1: ['a', 'b'], e2: ['b', 'c'], e3: ['c', 'd'], e4: ['d', 'a'] } });
  near(assert, run([bow, extrudeOf(bow, [keyAt(bow, [2, 5])], 4, 'new', 'x')]).volume, 100, 1e-9);
  const disc = sketchOf({ id: 'sk', points: { c: [0, 0], a: [-20, 0], b: [20, 0] }, circles: { e1: ['c', 10] }, lines: { e2: ['a', 'b'] } });
  const half = run([disc, extrudeOf(disc, [keyAt(disc, [0, 5])], 3, 'new', 'x')]);
  near(assert, half.volume, 150 * Math.PI, 1e-9);
  assert.ok(half.faces.some((f) => !f.plane), 'a curved (cylindrical) wall, not facets');
  const bite = multi([{ rect: [20, 20, 0, 0] }, { circle: [5, 20, 10] }], { id: 'sk' });
  near(assert, run([bite, extrudeOf(bite, [keyAt(bite, [5, 10])], 2, 'new', 'x')]).volume, (400 - 12.5 * Math.PI) * 2, 1e-9);
  near(assert, run([bite, extrudeOf(bite, [keyAt(bite, [22, 10])], 2, 'new', 'x')]).volume, 12.5 * Math.PI * 2, 1e-9);
});

test('a circle touching a rectangle edge from inside extrudes the region around it exactly', () => {
  const s = multi([{ rect: [20, 20, 0, 0] }, { circle: [5, 10, 5] }], { id: 'sk' });
  const mesh = run([s, extrudeOf(s, [keyAt(s, [2, 15])], 3, 'new', 'x')]);
  near(assert, mesh.volume, (400 - 25 * Math.PI) * 3, 1e-9);
});

test('a T-junction and a multi-way junction cut regions that extrude exactly', () => {
  const s = rectangle(20, 20, { id: 'sk' });
  s.points.push({ id: 'x', u: 10, v: 0 }, { id: 'y', u: 10, v: 20 });
  s.entities.push({ id: 'd1', kind: 'line', a: 'p1', b: 'p3', construction: false }, { id: 'm', kind: 'line', a: 'x', b: 'y', construction: false });
  near(assert, run([s, extrudeOf(s, [keyAt(s, [8, 2])], 5, 'new', 'x')]).volume, 250, 1e-9);
  near(assert, run([s, extrudeOf(s, [keyAt(s, [15, 18])], 5, 'new', 'x')]).volume, 250, 1e-9);
});

test('new tools produce exact solids: slot, polygon, ellipse, fillet, offset, trim', () => {
  const slot = drawn('slot', [[0, 0], [20, 0], [5, 3]]);
  near(assert, run([slot, extrudeOf(slot, [keyAt(slot, [10, 0])], 2, 'new', 'x')]).volume, (120 + 9 * Math.PI) * 2, 1e-9);
  const hex = drawn('polygon', [[0, 0], [10, 0]], { sides: 6 });
  near(assert, run([hex, extrudeOf(hex, [keyAt(hex, [0, 0])], 1, 'new', 'x')]).volume, 150 * Math.sqrt(3), 1e-9);
  const ellipse = drawn('ellipse', [[0, 0], [10, 0], [3, 4]]);
  near(assert, run([ellipse, extrudeOf(ellipse, [keyAt(ellipse, [0, 0])], 2, 'new', 'x')]).volume, 80 * Math.PI, 1e-9);
  const rotated = drawn('ellipse', [[0, 0], [3, 0], [0, 7]]);
  near(assert, run([rotated, extrudeOf(rotated, [keyAt(rotated, [0, 0])], 1, 'new', 'x')]).volume, 21 * Math.PI, 1e-9, 'second axis longer than the first');
  const filleted = { ...filletSketch(rectangle(20, 10), 'e1', 'e2', 2).sketch, id: 'sk' };
  near(assert, run([filleted, extrudeOf(filleted, [keyAt(filleted, [5, 5])], 3, 'new', 'x')]).volume, (196 + Math.PI) * 3, 1e-9);
  const ring = { ...offsetSketch(rectangle(20, 10), ['e1', 'e2', 'e3', 'e4'], -2).sketch, id: 'sk' };
  near(assert, run([ring, extrudeOf(ring, [keyAt(ring, [-1, 5])], 1, 'new', 'x')]).volume, 136, 1e-9);
  const disc = sketchOf({ id: 'sk', points: { c: [0, 0], a: [-20, 0], b: [20, 0] }, circles: { k: ['c', 10] }, lines: { l: ['a', 'b'] } });
  const trimmed = { ...trimSketch(disc, 'k', [0, 10]).sketch, id: 'sk' };
  near(assert, run([trimmed, extrudeOf(trimmed, analyzeSketch(trimmed).profiles.map((p) => p.key), 2, 'new', 'x')]).volume, 100 * Math.PI, 1e-9);
});

test('a project saved before these tools opens and rebuilds to the base commit volume exactly', async () => {
  const text = await readFile(new URL('./fixtures/legacy-sketch-v1.foundry.json', import.meta.url), 'utf8');
  const project = parseProject(text);
  const mesh = run(project.features);
  // 23428.34658772327 was measured from this file on the untouched base commit (b8eaa02).
  near(assert, mesh.volume, 23428.34658772327, 1e-12);
  near(assert, mesh.volume, 24000 - 960 * Math.PI + 5 * (200 * Math.PI / 3 - 50 * Math.sqrt(3)) + 3 * (100 * Math.PI - (200 * Math.PI / 3 - 50 * Math.sqrt(3))) + 300 * Math.PI + 54 * Math.PI + 144, 1e-9);
  assert.deepEqual(mesh.bodies.map(({ id }) => id), ['f2', 'f4', 'f5', 'f7', 'f9', 'f9.2', 'f9.3', 'f10']);
});
