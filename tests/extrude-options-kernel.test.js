// Exact OCCT results of every Extrude option, checked against hand-computed volumes.
import assert from 'node:assert/strict';
import { before, test } from 'node:test';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { evaluateDocument, initializeKernel } from '../src/kernel.js';
import { createEditor } from '../src/editor.js';
import { resolveFeatures } from '../src/document.js';
import { planeFromNormal } from '../src/frames.js';
import { faceObject } from '../src/extrude-options.js';
import { parseProject } from '../src/project.js';
import { addConstraint, setDimension } from '../src/sketch-solver.js';
import { boxFeature, circleSketch, near, rectangle } from './sketch-fixtures.js';

before(async () => initializeKernel({ wasmBinary: await readFile(fileURLToPath(import.meta.resolve('replicad-opencascadejs/wasm'))) }));

const run = (features) => evaluateDocument(resolveFeatures(features));
const RECT = ['e1+e2+e3+e4'];
const extrude = (sketch, rest = {}) => ({ id: 'x1', type: 'profile-extrude', sketch: sketch.id, profiles: sketch.entities.some((e) => e.kind === 'circle') ? ['e1'] : RECT, operation: 'new', distance: 10, ...rest });
const zRange = (mesh, id) => {
  const faces = mesh.faces.filter((face) => !id || face.body === id);
  return [Math.min(...faces.map((f) => f.bounds.min[2])), Math.max(...faces.map((f) => f.bounds.max[2]))];
};
const RAD = Math.PI / 180;
// Frustum of a square (side a, height h) whose sides lean by `deg` (positive widens): top side a + 2 h tan(deg).
const squareFrustum = (a, h, deg) => { const b = a + 2 * h * Math.tan(deg * RAD); return h / 3 * (a * a + b * b + a * b); };
const coneFrustum = (r, h, deg) => { const s = r + h * Math.tan(deg * RAD); return Math.PI * h / 3 * (r * r + r * s + s * s); };

test('Two Sides extrudes an independent distance each way from the profile plane', () => {
  const sketch = rectangle(20, 10, { id: 'sk' });
  const mesh = run([sketch, extrude(sketch, { direction: 'two', distance: 5, side2: { distance: 3 } })]);
  near(assert, mesh.volume, 200 * 8, 1e-9);
  const [low, high] = zRange(mesh);
  near(assert, low, -3, 1e-9); near(assert, high, 5, 1e-9);
});

test('Symmetric measures half or whole length', () => {
  const sketch = rectangle(20, 10, { id: 'sk' });
  const half = run([sketch, extrude(sketch, { direction: 'symmetric', distance: 4 })]);
  near(assert, half.volume, 200 * 8, 1e-9);
  assert.deepEqual(zRange(half).map((z) => Math.round(z * 1e9) / 1e9), [-4, 4]);
  const whole = run([sketch, extrude(sketch, { direction: 'symmetric', measurement: 'whole', distance: 6 })]);
  near(assert, whole.volume, 200 * 6, 1e-9);
  assert.deepEqual(zRange(whole).map((z) => Math.round(z * 1e9) / 1e9), [-3, 3]);
});

test('Start Offset moves the start along the profile normal, either way', () => {
  const sketch = rectangle(20, 10, { id: 'sk' });
  const up = run([sketch, extrude(sketch, { start: { type: 'offset', offset: 2 }, distance: 5 })]);
  near(assert, up.volume, 1000, 1e-9);
  assert.deepEqual(zRange(up).map((z) => Math.round(z * 1e9) / 1e9), [2, 7]);
  const down = run([sketch, extrude(sketch, { start: { type: 'offset', offset: -2 }, direction: 'symmetric', distance: 1 })]);
  near(assert, down.volume, 400, 1e-9);
  assert.deepEqual(zRange(down).map((z) => Math.round(z * 1e9) / 1e9), [-3, -1]);
});

test('Taper drafts every side face: negative narrows, positive widens (square and circle, exact frustum volumes)', () => {
  const square = rectangle(10, 10, { id: 'sq' });
  near(assert, run([square, extrude(square, { taper: -10 })]).volume, squareFrustum(10, 10, -10), 1e-7);
  near(assert, run([square, extrude(square, { taper: 5 })]).volume, squareFrustum(10, 10, 5), 1e-7);
  near(assert, run([square, extrude(square, { distance: -10, taper: -10 })]).volume, squareFrustum(10, 10, -10), 1e-7);
  const circle = circleSketch(5, [0, 0], { id: 'ci' });
  near(assert, run([circle, extrude(circle, { taper: -10 })]).volume, coneFrustum(5, 10, -10), 1e-7);
  // Two Sides tapers each side by its own angle.
  near(assert, run([square, extrude(square, { direction: 'two', distance: 5, taper: -10, side2: { distance: 3, taper: 20 } })]).volume,
    squareFrustum(10, 5, -10) + squareFrustum(10, 3, 20), 1e-7);
  // Symmetric uses one angle both ways.
  near(assert, run([square, extrude(square, { direction: 'symmetric', distance: 5, taper: -10 })]).volume, 2 * squareFrustum(10, 5, -10), 1e-7);
});

test('a taper whose side faces meet before the end is refused, never approximated', () => {
  const square = rectangle(10, 10, { id: 'sq' });
  assert.throws(() => run([square, extrude(square, { taper: -40 })]), /taper|draft/i);
});

test('To Object ends on a parallel construction plane, origin plane or primitive face plane, choosing the side it is on', () => {
  const plane = { id: 'p1', type: 'plane', method: 'offset', support: { origin: 'XY' }, distance: 7 };
  const sketch = rectangle(20, 10, { id: 'sk' });
  near(assert, run([plane, sketch, extrude(sketch, { extent: { type: 'object', object: { kind: 'plane', ref: { construction: 'p1' } } } })]).volume, 1400, 1e-9);
  // From a sketch on the construction plane down to the XY origin plane (the object is below: the side flips by itself).
  const high = rectangle(20, 10, { id: 'hi', placement: { construction: 'p1' } });
  const down = run([plane, high, extrude(high, { extent: { type: 'object', object: { kind: 'plane', ref: { origin: 'XY' } } } })]);
  near(assert, down.volume, 1400, 1e-9);
  assert.deepEqual(zRange(down).map((z) => Math.round(z * 1e9) / 1e9), [0, 7]);
  const box = boxFeature({ id: 'b1', u: 100, v: 0, length: 5, width: 5, height: 12 });
  near(assert, run([box, sketch, extrude(sketch, { extent: { type: 'object', object: { kind: 'plane', ref: { face: { feature: 'b1', normal: '+z' } } } } })]).volume, 300 + 200 * 12, 1e-9);
});

test('To Object on a tilted plane trims the extrusion exactly along that plane', () => {
  const tilted = planeFromNormal([0, -Math.sin(30 * RAD), Math.cos(30 * RAD)], [0, 0, 10]);
  const sketch = rectangle(20, 10, { id: 'sk' });
  const mesh = run([sketch, extrude(sketch, { extent: { type: 'object', object: { kind: 'plane', ref: { frame: tilted } } } })]);
  // z = 10 + y tan 30° over x ∈ [0, 20], y ∈ [0, 10].
  near(assert, mesh.volume, 20 * (100 + 50 * Math.tan(30 * RAD)), 1e-6);
});

test('To Object on an exact flat face of a body uses its plane; on a body or curved face it stops where the column meets it', () => {
  const sketch = rectangle(20, 10, { id: 'sk' });
  const slab = boxFeature({ id: 'b1', u: -5, v: -5, length: 30, width: 20, height: 5, lift: 10 });
  const bottom = run([slab]).faces.find((face) => face.plane && Math.abs(face.bounds.max[2] - 10) < 1e-9 && Math.abs(face.bounds.min[2] - 10) < 1e-9);
  assert.ok(bottom, 'the slab has a flat bottom face at z = 10');
  near(assert, run([slab, sketch, extrude(sketch, { extent: { type: 'object', object: faceObject(bottom) } })]).volume, 3000 + 2000, 1e-9);
  near(assert, run([slab, sketch, extrude(sketch, { extent: { type: 'object', object: { kind: 'body', body: 'b1' } } })]).volume, 3000 + 2000, 1e-9);
  // A cylinder lying along X (axis y = 0, z = 10, radius 5) over a 20 × 6 profile (y ∈ [−3, 3]).
  const narrow = rectangle(20, 6, { id: 'nr', v: -3 });
  const cylinder = { id: 'c1', type: 'cylinder', operation: 'new', placement: { frame: { axis: 'x', sign: 1, offset: -5 } }, u: 0, v: 10, diameter: 10, height: 30 };
  const under = 20 * (60 - (12 + 25 * Math.asin(0.6)));
  const cylinderVolume = Math.PI * 25 * 30;
  near(assert, run([cylinder, narrow, extrude(narrow, { extent: { type: 'object', object: { kind: 'body', body: 'c1' } } })]).volume, cylinderVolume + under, 1e-6);
  const wall = run([cylinder]).faces.find((face) => face.body === 'c1' && !face.plane);
  near(assert, run([cylinder, narrow, extrude(narrow, { extent: { type: 'object', object: faceObject(wall) } })]).volume, cylinderVolume + under, 1e-6);
  // A body that covers only part of the profile cannot be reached by all of it.
  const short = { ...cylinder, placement: { frame: { axis: 'x', sign: 1, offset: 5 } }, height: 10 };
  assert.throws(() => run([short, narrow, extrude(narrow, { extent: { type: 'object', object: { kind: 'body', body: 'c1' } } })]), /does not cover the whole profile/);
  // An object on the wrong side of a Two Sides side is refused.
  assert.throws(() => run([slab, sketch, extrude(sketch, { direction: 'two', distance: 5, side2: { distance: 1, extent: { type: 'object', object: { kind: 'body', body: 'b1' } } } })]), /cannot reach|does not cover|starts inside/);
});

test('From Object starts on a parallel plane (an offset) or projects the profile onto a tilted plane', () => {
  const plane = { id: 'p1', type: 'plane', method: 'offset', support: { origin: 'XY' }, distance: 4 };
  const sketch = rectangle(20, 10, { id: 'sk' });
  const mesh = run([plane, sketch, extrude(sketch, { start: { type: 'object', object: { kind: 'plane', ref: { construction: 'p1' } } }, distance: 5 })]);
  near(assert, mesh.volume, 1000, 1e-9);
  assert.deepEqual(zRange(mesh).map((z) => Math.round(z * 1e9) / 1e9), [4, 9]);
  const tilted = planeFromNormal([0, -Math.sin(30 * RAD), Math.cos(30 * RAD)], [0, 0, 10]);
  const oblique = run([sketch, extrude(sketch, { start: { type: 'object', object: { kind: 'plane', ref: { frame: tilted } } }, distance: 5 })]);
  near(assert, oblique.volume, 1000, 1e-6);
  const [low, high] = zRange(oblique);
  near(assert, low, 10, 1e-6); near(assert, high, 15 + 10 * Math.tan(30 * RAD), 1e-6);
  assert.throws(() => run([sketch, extrude(sketch, { start: { type: 'object', object: { kind: 'plane', ref: { frame: tilted } } }, distance: 5, taper: 3 })]), /taper needs a start plane parallel/i);
});

test('All goes through every body in its direction (exact extreme) and refuses when none is there', () => {
  const box = boxFeature({ id: 'b1', u: 0, v: 0, length: 20, width: 10, height: 30 });
  const top = { id: 'p1', type: 'plane', method: 'offset', support: { origin: 'XY' }, distance: 30 };
  const hole = circleSketch(2, [10, 5], { id: 'ci', placement: { construction: 'p1' } });
  near(assert, run([box, top, hole, extrude(hole, { operation: 'cut', extent: { type: 'all', flip: true } })]).volume, 6000 - Math.PI * 4 * 30, 1e-9);
  assert.throws(() => run([box, top, hole, extrude(hole, { operation: 'cut', extent: { type: 'all' } })]), /All finds no body/);
  // New Body to All ends at the farthest point of the farthest body (a box elsewhere up to z = 25).
  const far = boxFeature({ id: 'b2', u: 50, v: 0, length: 5, width: 5, height: 20, lift: 5 });
  const sketch = rectangle(20, 10, { id: 'sk' });
  near(assert, run([far, sketch, extrude(sketch, { extent: { type: 'all' } })]).volume, 500 + 200 * 25, 1e-9);
  // ...and through a cylinder's curved top (exact, not its tessellation).
  const cylinder = { id: 'c1', type: 'cylinder', operation: 'new', placement: { frame: { axis: 'x', sign: 1, offset: 100 } }, u: 0, v: 10, diameter: 10, height: 5 };
  near(assert, run([cylinder, sketch, extrude(sketch, { extent: { type: 'all' } })]).volume, Math.PI * 25 * 5 + 200 * 15, 1e-7);
});

test('Intersect keeps only the overlap with the bodies the extrusion reaches, leaves other bodies alone, refuses no overlap', () => {
  const box = boxFeature({ id: 'b1', u: 0, v: 0, length: 20, width: 10, height: 10 });
  const other = boxFeature({ id: 'b2', u: 50, v: 0, length: 2, width: 2, height: 2 });
  const circle = circleSketch(3, [10, 5], { id: 'ci' });
  const mesh = run([box, other, circle, extrude(circle, { operation: 'intersect', distance: 20 })]);
  near(assert, mesh.volume, Math.PI * 9 * 10 + 8, 1e-9);
  assert.deepEqual(mesh.bodies.map(({ id }) => id).sort(), ['b1', 'b2']);
  const away = circleSketch(3, [100, 100], { id: 'aw' });
  assert.throws(() => run([box, away, extrude(away, { operation: 'intersect' })]), /Intersect finds no overlap/);
  // With options too: a tapered intersect.
  const square = rectangle(10, 10, { id: 'sq', u: 5 });
  near(assert, run([box, square, extrude(square, { operation: 'intersect', taper: -10 })]).volume, squareFrustum(10, 10, -10), 1e-7);
});

test('Box and Cylinder Intersect keep only the overlap', () => {
  const box = boxFeature({ id: 'b1', u: 0, v: 0, length: 10, width: 10, height: 10 });
  const cylinder = { id: 'c1', type: 'cylinder', operation: 'intersect', placement: { origin: 'XY' }, u: 5, v: 5, diameter: 10, height: 20 };
  near(assert, run([box, cylinder]).volume, Math.PI * 25 * 10, 1e-9);
  const cube = boxFeature({ id: 'b2', operation: 'intersect', u: 5, v: 5, length: 10, width: 10, height: 5 });
  near(assert, run([box, cube]).volume, 125, 1e-9);
  assert.throws(() => run([box, boxFeature({ id: 'b3', operation: 'intersect', u: 50, v: 50 })]), /Intersect finds no overlap/);
  assert.throws(() => run([boxFeature({ id: 'b3', operation: 'intersect' })]), /Intersect needs an existing body/);
});

test('face Extrude takes the same options', () => {
  const box = boxFeature({ id: 'b1', u: 0, v: 0, length: 10, width: 10, height: 10 });
  const face = { id: 'x1', type: 'extrude', body: 'b1', plane: { axis: 'z', sign: 1, offset: 10 }, pivot: [5, 5, 10] };
  near(assert, run([box, { ...face, operation: 'join', distance: 5, direction: 'two', side2: { distance: 3 } }]).volume, 1500, 1e-9);
  near(assert, run([box, { ...face, operation: 'new', distance: 4, direction: 'symmetric' }]).volume, 1800, 1e-9);
  near(assert, run([box, { ...face, operation: 'intersect', distance: -4 }]).volume, 400, 1e-9);
  near(assert, run([box, { ...face, operation: 'join', distance: 10, taper: -10 }]).volume, 1000 + squareFrustum(10, 10, -10), 1e-7);
  near(assert, run([box, { ...face, operation: 'join', distance: 5, start: { type: 'offset', offset: -2 } }]).volume, 1000 + 300, 1e-9);
  // An offset start that leaves a gap cannot Join (a detached prism is refused, as for any Join).
  assert.throws(() => run([box, { ...face, operation: 'join', distance: 5, start: { type: 'offset', offset: 2 } }]), /Join needs the new shape to touch/);
  const plane = { id: 'p1', type: 'plane', method: 'offset', support: { origin: 'XY' }, distance: 3 };
  near(assert, run([box, plane, { ...face, operation: 'cut', distance: -1, extent: { type: 'object', object: { kind: 'plane', ref: { construction: 'p1' } } } }]).volume, 300, 1e-9);
  const above = boxFeature({ id: 'b2', u: 40, v: 0, length: 5, width: 5, height: 5, lift: 20 });
  near(assert, run([box, above, { ...face, operation: 'new', distance: 1, extent: { type: 'all' } }]).volume, 1000 + 125 + 100 * 15, 1e-9);
});

test('Solid Pattern (Features) replays extrudes that use the new options', () => {
  const box = boxFeature({ id: 'b1', u: 0, v: 0, length: 40, width: 10, height: 10 });
  const circle = circleSketch(2, [5, 5], { id: 'ci' });
  const pattern = (objects) => ({ id: 'pt', type: 'pattern', kind: 'rectangular', objectType: 'features', objects, directions: [{ reference: { origin: 'X' }, count: 3, spacing: 12 }] });
  const twoSides = extrude(circle, { operation: 'cut', direction: 'two', distance: 20, side2: { distance: 5 } });
  near(assert, run([box, circle, twoSides, pattern(['x1'])]).volume, 4000 - 3 * Math.PI * 4 * 10, 1e-9);
  const top = { id: 'p1', type: 'plane', method: 'offset', support: { origin: 'XY' }, distance: 10 };
  const high = circleSketch(2, [5, 5], { id: 'hc', placement: { construction: 'p1' } });
  const blind = extrude(high, { operation: 'cut', distance: -4, taper: -10 });
  near(assert, run([box, top, high, blind, pattern(['x1'])]).volume, 4000 - 3 * coneFrustum(2, 4, -10), 1e-7);
  const intersect = boxFeature({ id: 'b2', u: 100, v: 0, length: 60, width: 10, height: 10 });
  const square = rectangle(2, 2, { id: 'sq', u: 101, v: 4 });
  // Each instance of an Intersect intersects again: the second finds nothing left of the first instance's result, and is refused.
  assert.throws(() => run([intersect, square, extrude(square, { operation: 'intersect', direction: 'symmetric', distance: 20 }), pattern(['x1'])]), /Intersect finds no overlap/);
});

const realEditor = () => createEditor({ evaluate: async (resolved) => evaluateDocument(resolved), cancel() {} });
async function build(editor, features) {
  for (const feature of features) {
    assert.equal(editor.begin(feature, null), true);
    assert.equal(await editor.apply({ ...editor.state.draft, ...feature, id: editor.state.draft.id }), true, editor.state.error);
  }
}

test('editing the source sketch rebuilds an extrude with options; re-edit, Undo/Redo and refusals keep the recipe', async () => {
  const editor = realEditor();
  let sketch = rectangle(20, 10, { id: 'f1' });
  sketch = addConstraint(sketch, { type: 'length', line: 'e1', value: 20 }).sketch;
  const options = { direction: 'two', distance: 5, side2: { distance: 3, taper: 10 }, taper: -10 };
  await build(editor, [sketch, { type: 'profile-extrude', sketch: 'f1', profiles: RECT, operation: 'new', ...options }]);
  // A tapered w × 10 rectangle: integrate the exact section (w + 2zt)(10 + 2zt), t = tan(taper).
  const exact = (w, h, deg) => { const t = Math.tan(deg * RAD); return w * 10 * h + (w + 10) * t * h * h + 4 * t * t * h * h * h / 3; };
  near(assert, editor.state.mesh.volume, exact(20, 5, -10) + exact(20, 3, 10), 1e-7);
  assert.equal(editor.begin(null, 0), true);
  const dimension = editor.state.draft.constraints.find((c) => c.type === 'length' && c.line === 'e1');
  const resized = setDimension(editor.state.draft, dimension.id, 30);
  assert.equal(resized.ok, true, resized.error);
  assert.equal(await editor.apply(resized.sketch), true, editor.state.error);
  near(assert, editor.state.mesh.volume, exact(30, 5, -10) + exact(30, 3, 10), 1e-7);
  // Re-edit: the stored feature still carries every option.
  const stored = editor.state.features[1];
  assert.deepEqual({ direction: stored.direction, distance: stored.distance, side2: stored.side2, taper: stored.taper }, options);
  // A refused edit (the taper collapses side 1) leaves the accepted model and recipe untouched.
  assert.equal(editor.begin(null, 1), true);
  assert.equal(await editor.apply({ ...stored, taper: -60 }), false);
  assert.match(editor.state.error, /taper|draft/i);
  editor.cancel();
  near(assert, editor.state.mesh.volume, exact(30, 5, -10) + exact(30, 3, 10), 1e-7);
  // A real option change is a new Undo step, not a no-op.
  assert.equal(editor.begin(null, 1), true);
  assert.equal(await editor.apply({ ...stored, direction: 'symmetric', side2: undefined, taper: undefined }), true, editor.state.error);
  near(assert, editor.state.mesh.volume, 300 * 10, 1e-9);
  await editor.undo();
  near(assert, editor.state.mesh.volume, exact(30, 5, -10) + exact(30, 3, 10), 1e-7);
  await editor.redo();
  near(assert, editor.state.mesh.volume, 3000, 1e-9);
});

test('a project saved before the options existed rebuilds to the same exact volume as on the base commit', async () => {
  const text = await readFile(new URL('./fixtures/legacy-extrude-v1.foundry.json', import.meta.url), 'utf8');
  const project = parseProject(text);
  const mesh = run(project.features);
  // 8844.424868393831 was measured from this file on the untouched base commit (b9d311a); 9900 − 336π by hand.
  near(assert, mesh.volume, 8844.424868393831, 1e-12);
  near(assert, mesh.volume, 9900 - 336 * Math.PI, 1e-9);
  assert.deepEqual(mesh.bodies.map(({ id }) => id), ['f2', 'f6']);
});
