// A fillet past a narrow face must not cut into geometry it was never meant to reach (src/round-check.js strayFace, applied by
// src/round-sweep.js to the round being edited), against the real kernel. The body is a step seen along y: a 3 mm wide top face at
// z = 30 beside the picked edge (x = 0), a 2 mm drop at x = 3, and a lower ledge at z = 28 out to x = 40. A fillet of radius r on
// the edge has its arc centre at (r, 30 − r); past the 3 mm face it ends at a sharp edge (the cliff edge) as long as its arc stays
// above the ledge at x = 3: 30 − r + √(6r − 9) ≥ 28, that is r ≤ 5 + √12 (8.464 mm). Above that the arc comes back into the ledge.
import assert from 'node:assert/strict';
import { before, test } from 'node:test';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { createDocumentEvaluator, evaluateDocument, initializeKernel } from '../src/kernel.js';
import { resolveFeatures } from '../src/document.js';
import { sketchOf } from './sketch-fixtures.js';

before(async () => initializeKernel({ wasmBinary: await readFile(fileURLToPath(import.meta.resolve('replicad-opencascadejs/wasm'))) }));

const near = (actual, expected, tolerance = 1e-7) => assert.ok(Math.abs(actual - expected) <= tolerance * Math.max(1, Math.abs(expected)), `${actual} vs ${expected}`);
const profile = (points) => sketchOf({ id: 'f1', placement: { origin: 'XZ' }, points: Object.fromEntries(points.map((p, i) => [`p${i}`, p])), lines: Object.fromEntries(points.map((_, i) => [`e${i}`, [`p${i}`, `p${(i + 1) % points.length}`]])) });
const extruded = (points) => [profile(points), { id: 'f2', type: 'profile-extrude', sketch: 'f1', profiles: [points.map((_, i) => `e${i}`).join('+')], operation: 'new', distance: -20 }];
const STEP = extruded([[0, 0], [40, 0], [40, 28], [3, 28], [3, 30], [0, 30]]);
const LIMIT = 5 + Math.sqrt(12);
const edgeOf = (features) => evaluateDocument(resolveFeatures(features)).edges.filter((e) => Math.abs(e.m[0]) < 1e-6 && Math.abs(e.m[2] - 30) < 1e-6).map(({ a, m, b, d }) => ({ a, m, b, d }));
const fillet = (r, edges) => ({ id: 'f9', type: 'round', body: 'f2', kind: 'fillet', size: r, edges });
// An edit of the fillet (its preview and its Apply), as the round session asks for it.
const edit = (features) => createDocumentEvaluator().evaluate(resolveFeatures(features), { preview: true, edited: 'f9' });
// ∫ sqrt(r² − w²) dw from `from` to r.
const segment = (r, from) => { const F = (w) => (w * Math.sqrt(Math.max(0, r * r - w * w)) + r * r * Math.asin(w / r)) / 2; return F(r) - F(from); };
// The corner region over x in [0, 3] above the arc, along the 20 mm extrusion (r ≥ 3, arc clear of the ledge).
const cliffVolume = (r) => 20 * (3 * r - segment(r, r - 3));

test('a fillet past the narrow face ends at a sharp edge while its arc stays clear of the ledge beyond', () => {
  const edges = edgeOf(STEP);
  assert.equal(edges.length, 1);
  const base = evaluateDocument(resolveFeatures(STEP)).volume;
  for (const r of [3.5, 5, 8, 8.4]) {
    const mesh = edit([...STEP, fillet(r, edges)]);
    assert.equal(mesh.bodies.length, 1, `${r}: one body`);
    near(mesh.volume, base - cliffVolume(r), 1e-7);
  }
});

test('an edited fillet whose arc would come back into the ledge past the narrow face is refused with where and how large', () => {
  const edges = edgeOf(STEP);
  assert.ok(LIMIT > 8.4 && LIMIT < 8.5);
  for (const r of [8.5, 10, 12]) {
    assert.throws(() => edit([...STEP, fillet(r, edges)]),
      new RegExp(`The radius is too large for this edge: the fillet would run past the face beside the edge and cut into another face of the body at \\(21\\.5, 10, 28\\): a ${r} mm radius needs ${r} mm of the flat face beside the edge at \\(0, 10, 30\\), but that face is only 3 mm wide there\\. Use a radius of at most 3 mm`));
  }
});

test('a saved model rebuilds as it did: the check applies to the round being edited only', () => {
  const edges = edgeOf(STEP);
  const base = evaluateDocument(resolveFeatures(STEP)).volume;
  // Rebuilt from the document (opening a file, Undo, an upstream edit) the 10 mm fillet still builds, cutting the ledge as before.
  const rebuilt = evaluateDocument(resolveFeatures([...STEP, fillet(10, edges)]));
  assert.equal(rebuilt.bodies.length, 1);
  assert.ok(base - rebuilt.volume > cliffVolume(10) + 1, 'it removes ledge material too');
  // Editing another step does not hold this fillet to the check either.
  const other = createDocumentEvaluator().evaluate(resolveFeatures([...STEP, fillet(10, edges)]), { preview: true, edited: 'f2' });
  near(other.volume, rebuilt.volume, 1e-9);
});

test('faces only beside the edge, their neighbours and the ends change: a plain cliff past a thin wall stays allowed when edited', () => {
  // A 3 mm thin wall standing on a wide base, the fillet on its outer top edge: past the 3 mm top it leaves through the inner wall face
  // (a neighbour of the top), and stays clear of the base (its arc at x = 3 is above z = 0 for any radius that still touches the wall).
  const wall = extruded([[0, 0], [40, 0], [40, 5], [3, 5], [3, 30], [0, 30]]);
  const edges = edgeOf(wall);
  const base = evaluateDocument(resolveFeatures(wall)).volume;
  for (const r of [5, 10]) near(edit([...wall, fillet(r, edges)]).volume, base - cliffVolume(r), 1e-7);
});

test('the valid rounds past a face of tests/round-reach.test.js build the same when edited', () => {
  const box = { id: 'f2', type: 'box', operation: 'new', placement: { origin: 'XY' }, u: 0, v: 0, length: 20, width: 10, height: 30 };
  const disc = { id: 'f2', type: 'cylinder', operation: 'new', placement: { origin: 'XY' }, u: 0, v: 0, diameter: 10, height: 4 };
  const flange = [
    { id: 'f2', type: 'cylinder', operation: 'new', placement: { origin: 'XY' }, u: 0, v: 0, diameter: 100, height: 30 },
    { id: 'f3', type: 'cylinder', operation: 'cut', placement: { origin: 'XY' }, u: 0, v: 0, diameter: 40, height: 12, lift: 18 },
    { id: 'f4', type: 'cylinder', operation: 'cut', placement: { origin: 'XY' }, u: 0, v: 0, diameter: 20, height: 30 },
  ];
  const cases = [
    { features: [box], pick: (m) => m[0] === 0 && m[1] === 0, sizes: [10.5, 15, 20] },
    { features: [disc], pick: (m) => m[2] === 4, sizes: [4.5, 4.9] },
    { features: flange, pick: (m) => Math.abs(m[2] - 30) < 1e-6 && Math.abs(Math.hypot(m[0], m[1]) - 20) < 1e-3, sizes: [12] },
  ];
  for (const { features, pick, sizes } of cases) {
    const edges = evaluateDocument(resolveFeatures(features)).edges.filter((e) => pick(e.m)).map(({ a, m, b, d }) => ({ a, m, b, d }));
    assert.equal(edges.length, 1);
    for (const r of sizes) near(edit([...features, fillet(r, edges)]).volume, evaluateDocument(resolveFeatures([...features, fillet(r, edges)])).volume, 1e-9);
  }
});
