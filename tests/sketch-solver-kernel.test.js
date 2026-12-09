// Exact OCCT volumes of profiles bounded by splines, ellipse arcs and projected (linked) geometry, and
// projections that follow an upstream change or report a missing source.
import assert from 'node:assert/strict';
import { before, test } from 'node:test';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { evaluateDocument, initializeKernel } from '../src/kernel.js';
import { resolveFeatures } from '../src/document.js';
import { analyzeSketch } from '../src/sketch-profiles.js';
import { createSketchDraft } from '../src/sketch-draft.js';
import { emptySketch } from '../src/sketch-model.js';
import { extrudeOf, near, rectParts, sketchOf } from './sketch-fixtures.js';

before(async () => initializeKernel({ wasmBinary: await readFile(fileURLToPath(import.meta.resolve('replicad-opencascadejs/wasm'))) }));
const run = (features) => evaluateDocument(resolveFeatures(features));

test('a closed spline and a spline closed by a line extrude to their exact areas', () => {
  const d = createSketchDraft(emptySketch({ origin: 'XY' }));
  d.draw('spline', [[0, 0], [20, -3], [24, 12], [4, 15]], false, true, { closed: true });
  const s = { ...d.sketch, id: 'sk' };
  const [profile] = analyzeSketch(s).profiles;
  const mesh = run([s, extrudeOf(s, [profile.key], 3, 'new', 'x')]);
  near(assert, mesh.volume, profile.area * 3, 1e-6);
  assert.ok(mesh.faces.some((f) => !f.plane), 'curved (spline) side faces, not facets');
  const open = sketchOf({ id: 'sk2', points: { a: [0, 0], b: [5, 7], c: [12, 2], z: [14, 0] }, lines: { e2: ['a', 'z'] } });
  open.entities.push({ id: 'e1', kind: 'spline', points: ['a', 'b', 'c', 'z'], tangents: { end: [0, -1] }, construction: false });
  const [region] = analyzeSketch(open).profiles;
  near(assert, run([open, extrudeOf(open, [region.key], 2, 'new', 'x')]).volume, region.area * 2, 1e-6);
});

test('an ellipse crossed by a rectangle: both pieces (ellipse arcs) extrude exactly', () => {
  const parts = rectParts(20, 10);
  const s = sketchOf({ id: 'sk', ...parts, points: { ...parts.points, c: [20, 5], m: [26, 5] } });
  s.entities.push({ id: 'e9', kind: 'ellipse', c: 'c', m: 'm', r: 3, construction: false });
  const a = analyzeSketch(s);
  assert.equal(a.error, null);
  const outside = a.profiles.find((p) => p.contains([24, 5])), inside = a.profiles.find((p) => p.contains([19, 5])), rest = a.profiles.find((p) => p.contains([5, 5]));
  near(assert, run([s, extrudeOf(s, [outside.key], 2, 'new', 'x')]).volume, Math.PI * 18 / 2 * 2, 1e-6);
  near(assert, run([s, extrudeOf(s, [inside.key], 2, 'new', 'x')]).volume, Math.PI * 18 / 2 * 2, 1e-6);
  near(assert, run([s, extrudeOf(s, [rest.key], 2, 'new', 'x')]).volume, (200 - Math.PI * 9) * 2, 1e-6);
});

test('Project a face and a circular edge: exact, follows the source when it changes, and a missing source is an error', () => {
  const box = { id: 'f1', type: 'box', operation: 'new', placement: { origin: 'XY' }, u: 0, v: 0, length: 10, width: 10, height: 10 };
  const top = run([box]).faces.find((f) => f.normal === '+z' && f.center[2] > 9);
  const sketch = { ...emptySketch({ origin: 'XY' }), id: 'f2', projections: [{ id: 'j1', source: { kind: 'face', body: 'f1', index: top.index, center: top.center, normal: '+z' } }] };
  const first = run([box, sketch]);
  const data = first.sketchProjections.f2;
  assert.equal(data.entities.filter((e) => e.projected === 'j1' && e.kind === 'line').length, 4);
  const adopted = { ...sketch, ...data };
  const [square] = analyzeSketch(adopted).profiles;
  near(assert, square.area, 100, 1e-9);
  const extrude = { ...extrudeOf(adopted, [square.key], 5, 'new', 'f3') };
  near(assert, run([box, adopted, extrude]).volume, 1000 + 500, 1e-6);
  // The box grows: the projection follows (found again by its signature), and the extrude rebuilds.
  const longer = { ...box, length: 20 };
  const grown = run([longer, adopted, extrude]);
  near(assert, grown.volume, 2000 + 1000, 1e-6);
  near(assert, analyzeSketch({ ...adopted, ...grown.sketchProjections.f2 }).profiles[0].area, 200, 1e-9);
  // The source is gone: an error on the sketch, never stale geometry.
  const missing = { ...adopted, projections: adopted.projections.map((p) => ({ ...p, source: { ...p.source, body: 'f9' } })) };
  assert.throws(() => run([box, missing, extrude]), (error) => error.featureId === 'f2' && /no longer in the model/.test(error.message));
  // A cylinder's top circle projects to an exact circle.
  const cylinder = { id: 'f1', type: 'cylinder', operation: 'new', placement: { origin: 'XY' }, u: 10, v: 5, diameter: 8, height: 6 };
  const ring = run([cylinder]);
  const rim = ring.selectionEdges.find((e) => Math.abs(e.m[2] - 6) < 1e-9 && e.points.length > 6);
  const onTop = { ...emptySketch({ origin: 'XY' }), id: 'f2', projections: [{ id: 'j1', source: { kind: 'edge', body: 'f1', a: rim.a, m: rim.m, b: rim.b } }] };
  const projectedCircle = run([cylinder, onTop]).sketchProjections.f2;
  const circle = projectedCircle.entities.find((e) => e.kind === 'circle');
  near(assert, circle.r, 4, 1e-9);
  const withCircle = { ...onTop, ...projectedCircle };
  const [disc] = analyzeSketch(withCircle).profiles;
  near(assert, run([cylinder, withCircle, extrudeOf(withCircle, [disc.key], 2, 'cut', 'f3')]).volume, Math.PI * 16 * 4, 1e-6);
});
