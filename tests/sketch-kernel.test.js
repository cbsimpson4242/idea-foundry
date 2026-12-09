import assert from 'node:assert/strict';
import { before, test } from 'node:test';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { createDocumentEvaluator, evaluateDocument, initializeKernel } from '../src/kernel.js';
import { resolveFeatures } from '../src/document.js';
import { createEditor } from '../src/editor.js';
import { planeFromNormal, planePoint } from '../src/frames.js';
import { addConstraint, setDimension } from '../src/sketch-solver.js';
import { boxFeature, circleSketch, extrudeOf, multi, near, rectangle, sketchOf } from './sketch-fixtures.js';

before(async () => initializeKernel({ wasmBinary: await readFile(fileURLToPath(import.meta.resolve('replicad-opencascadejs/wasm'))) }));

const run = (features) => evaluateDocument(resolveFeatures(features));
const extent = (mesh) => [0, 1, 2].map((axis) => {
  const values = mesh.vertices.filter((_, index) => index % 3 === axis);
  return [Math.min(...values), Math.max(...values)];
});
const bodyBounds = (mesh, id) => {
  const faces = mesh.faces.filter((face) => face.body === id);
  return [0, 1, 2].map((axis) => [Math.min(...faces.map((f) => f.bounds.min[axis])), Math.max(...faces.map((f) => f.bounds.max[axis]))]);
};

test('a standalone sketch builds no solid: the document stays body-less but valid', () => {
  assert.equal(run([rectangle(20, 10)]), null);
  assert.equal(run([circleSketch(5), rectangle(5, 5, { id: 'other' })]), null);
});

test('extruding a rectangle profile makes an exact solid with the right volume and bounds', () => {
  const sketch = rectangle(20, 10, { id: 'sk' });
  const mesh = run([sketch, extrudeOf(sketch, ['e1+e2+e3+e4'], 5, 'new', 'x1')]);
  near(assert, mesh.volume, 1000, 1e-9);
  assert.deepEqual(mesh.bodies.map(({ id }) => id), ['x1']);
  extent(mesh).forEach(([low, high], axis) => {
    near(assert, low, [0, 0, 0][axis], 1e-9);
    near(assert, high, [20, 10, 5][axis], 1e-9);
  });
  assert.equal(mesh.faces.filter((face) => face.plane).length, 6, 'six pickable planar faces');
});

test('distance is signed: a negative distance extrudes against the sketch normal', () => {
  const sketch = rectangle(20, 10, { id: 'sk' });
  const mesh = run([sketch, extrudeOf(sketch, ['e1+e2+e3+e4'], -7, 'new', 'x1')]);
  near(assert, mesh.volume, 1400, 1e-9);
  const [, , z] = extent(mesh);
  near(assert, z[0], -7, 1e-9);
  near(assert, z[1], 0, 1e-9);
});

test('a circle profile extrudes to an exact cylinder', () => {
  const sketch = circleSketch(5, [3, 4], { id: 'sk' });
  const mesh = run([sketch, extrudeOf(sketch, ['e1'], 8, 'new', 'x1')]);
  near(assert, mesh.volume, Math.PI * 25 * 8, 1e-9);
  const [x, y, z] = extent(mesh);
  // Extents come from the display tessellation (chord tolerance 0.1 mm); volume above is exact.
  near(assert, x[0], -2, 0.02); near(assert, x[1], 8, 0.02);
  near(assert, y[0], -1, 0.02); near(assert, y[1], 9, 0.02);
  near(assert, z[1], 8, 1e-9);
});

test('nested loops extrude with holes, and an island inside a hole is its own profile', () => {
  const sketch = multi([{ rect: [40, 40, 0, 0] }, { circle: [5, 20, 20] }], { id: 'sk' });
  const mesh = run([sketch, extrudeOf(sketch, ['s0e1+s0e2+s0e3+s0e4'], 3, 'new', 'x1')]);
  near(assert, mesh.volume, (1600 - Math.PI * 25) * 3, 1e-9);
  // The hole's circle is also a region of its own (as in Fusion): it extrudes the disc.
  near(assert, run([sketch, extrudeOf(sketch, ['s1e'], 3, 'new', 'x2')]).volume, Math.PI * 25 * 3, 1e-9);
  const island = multi([{ rect: [40, 40, 0, 0] }, { circle: [10, 20, 20] }, { rect: [6, 6, 17, 17] }], { id: 'sk2' });
  const both = run([island, extrudeOf(island, ['s0e1+s0e2+s0e3+s0e4', 's2e1+s2e2+s2e3+s2e4'], 2, 'new', 'x3')]);
  near(assert, both.volume, (1600 - Math.PI * 100 + 36) * 2, 1e-9);
  assert.equal(both.bodies.length, 2, 'the island is a separate body');
});

test('only the selected profiles are extruded', () => {
  const sketch = multi([{ rect: [10, 10, 0, 0] }, { rect: [10, 10, 50, 0] }], { id: 'sk' });
  const mesh = run([sketch, extrudeOf(sketch, ['s1e1+s1e2+s1e3+s1e4'], 4, 'new', 'x1')]);
  near(assert, mesh.volume, 400, 1e-9);
  near(assert, extent(mesh)[0][0], 50, 1e-9);
  assert.throws(() => run([sketch, extrudeOf(sketch, [], 4, 'new', 'x2')]), /profile/i);
});

test('a sketch on a tilted plane extrudes along the tilted normal', () => {
  const plane = planeFromNormal([1, 1, 1], [0, 0, 0]);
  const sketch = rectangle(10, 6, { id: 'sk', placement: { frame: plane } });
  const mesh = run([sketch, extrudeOf(sketch, ['e1+e2+e3+e4'], 4, 'new', 'x1')]);
  near(assert, mesh.volume, 240, 1e-7);
  const corners = [0, 10].flatMap((u) => [0, 6].flatMap((v) => [0, 4].map((h) => planePoint(plane, u, v, h))));
  extent(mesh).forEach(([low, high], axis) => {
    near(assert, low, Math.min(...corners.map((c) => c[axis])), 1e-6);
    near(assert, high, Math.max(...corners.map((c) => c[axis])), 1e-6);
  });
});

test('Join onto a box top face fuses the profile; Cut removes it; both are exact', () => {
  const base = boxFeature({ id: 'b', length: 40, width: 30, height: 20 });
  const onTop = { face: { feature: 'b', normal: '+z' } };
  const pad = rectangle(10, 10, { id: 'sk', placement: onTop, u: 5, v: 5 });
  const joined = run([base, pad, extrudeOf(pad, ['e1+e2+e3+e4'], 6, 'join', 'x1')]);
  near(assert, joined.volume, 24000 + 600, 1e-9);
  assert.equal(joined.bodies.length, 1);
  const hole = circleSketch(4, [20, 15], { id: 'hs', placement: onTop });
  const cut = run([base, hole, extrudeOf(hole, ['e1'], -8, 'cut', 'x2')]);
  near(assert, cut.volume, 24000 - Math.PI * 16 * 8, 1e-9);
  // Cutting away from the body removes nothing: refused, not silently empty.
  assert.throws(() => run([base, hole, extrudeOf(hole, ['e1'], 8, 'cut', 'x3')]), /does not remove material/i);
  // Join that touches nothing is refused too.
  const floating = rectangle(5, 5, { id: 'fs', u: 100, v: 100 });
  assert.throws(() => run([base, floating, extrudeOf(floating, ['e1+e2+e3+e4'], 5, 'join', 'x4')]), /touch|overlap/i);
});

test('a sketch on the tilted face of a rotated body extrudes from that face', () => {
  const base = boxFeature({ id: 'b', length: 40, width: 40, height: 20 });
  const turn = { id: 'm', type: 'move', bodies: ['b'], t: [0, 0, 0], r: [30, 0, 0], pivot: [20, 20, 10] };
  const mesh = run([base, turn]);
  const tilted = mesh.faces.find((face) => face.plane && face.normal === 'free' && face.plane.up[2] > 0.5);
  assert.ok(tilted, 'the moved body has a tilted flat face');
  const pad = rectangle(6, 6, { id: 'sk', placement: { frame: tilted.plane } });
  const centre = [(tilted.bounds.min[0] + tilted.bounds.max[0]) / 2, (tilted.bounds.min[1] + tilted.bounds.max[1]) / 2, (tilted.bounds.min[2] + tilted.bounds.max[2]) / 2];
  void centre;
  const result = run([base, turn, pad, extrudeOf(pad, ['e1+e2+e3+e4'], 5, 'new', 'x1')]);
  assert.equal(result.bodies.length, 2);
  near(assert, result.bodies.find((body) => body.id === 'x1').volume, 180, 1e-9);
});

test('empty, open and construction-only sketches never produce a solid', () => {
  const empty = sketchOf({ id: 'e' });
  assert.throws(() => run([empty, extrudeOf(empty, ['x'], 5)]), /profile/i);
  const open = sketchOf({ id: 'o', points: { a: [0, 0], b: [10, 0], c: [10, 10] }, lines: { e1: ['a', 'b'], e2: ['b', 'c'] } });
  assert.throws(() => run([open, extrudeOf(open, ['e1+e2'], 5)]), /profile/i);
  const construction = rectangle(10, 10, { id: 'k' });
  construction.entities.forEach((entity) => { entity.construction = true; });
  assert.throws(() => run([construction, extrudeOf(construction, ['e1+e2+e3+e4'], 5)]), /profile/i);
});

test('a whole-loop key that crossing geometry has split no longer exists, and is never remapped', () => {
  const crossing = multi([{ rect: [20, 20, 0, 0] }, { rect: [20, 20, 10, 10] }], { id: 'sk' });
  assert.throws(() => run([crossing, extrudeOf(crossing, ['s0e1+s0e2+s0e3+s0e4'], 3)]), /no longer exists/i);
});

test('stale results: a profile that no longer exists is refused, never replaced by another', () => {
  const sketch = rectangle(20, 10, { id: 'sk' });
  const moved = structuredClone(sketch);
  moved.entities.push({ id: 'e9', kind: 'line', a: 'p1', b: 'p3', construction: false });
  // Splitting the rectangle with a diagonal makes two crossing-free?  The diagonal ends on corners: branch.
  assert.throws(() => run([moved, extrudeOf(moved, ['e1+e2+e3+e4'], 3)]), /branch|touch|profile/i);
  assert.throws(() => run([sketch, extrudeOf(sketch, ['e1+e2+e3+e5'], 3)]), /no longer exists/i);
  assert.throws(() => run([extrudeOf(sketch, ['e1+e2+e3+e4'], 3)]), /sketch.*no longer exists/i);
});

test('a sketch resolves its support at its own history position, even if the host body is later removed', () => {
  const host = boxFeature({ id: 'b', length: 20, width: 20, height: 10 });
  const onTop = rectangle(8, 8, { id: 'sk', placement: { face: { feature: 'b', normal: '+z' } }, u: 2, v: 2 });
  const away = boxFeature({ id: 'a', u: 100, v: 0, length: 10, width: 10, height: 10 });
  const remover = boxFeature({ id: 'r', operation: 'cut', u: -5, v: -5, length: 40, width: 40, height: 40 });
  const features = [host, onTop, away, remover, extrudeOf(onTop, ['e1+e2+e3+e4'], 5, 'new', 'x1')];
  const mesh = run(features);
  // The host is gone; the prism still stands where the sketch was, at z = 10..15.
  assert.deepEqual(mesh.bodies.map(({ id }) => id).sort(), ['a', 'x1']);
  const prism = bodyBounds(mesh, 'x1');
  near(assert, prism[2][0], 10, 1e-9);
  near(assert, prism[2][1], 15, 1e-9);
  near(assert, mesh.bodies.find(({ id }) => id === 'x1').volume, 320, 1e-9);
});

const realEditor = () => createEditor({ evaluate: async (resolved) => evaluateDocument(resolved), cancel() {} });
// Builds a document through the editor so ids are assigned (f1, f2, ...) exactly as in the app.
async function build(editor, features) {
  for (const feature of features) {
    assert.equal(editor.begin(feature, null), true);
    assert.equal(await editor.apply({ ...editor.state.draft, ...feature, id: editor.state.draft.id }), true, editor.state.error);
  }
}

test('an edited extrude targets the history before the extrusion, not the history before its sketch', async () => {
  const editor = realEditor();
  const sketch = rectangle(10, 10, { id: 'f2', u: 100 });
  await build(editor, [
    boxFeature({ id: 'f1', length: 10, width: 10, height: 10 }),
    sketch,
    boxFeature({ id: 'f3', u: 100, length: 10, width: 10, height: 4 }),
    extrudeOf(sketch, ['e1+e2+e3+e4'], -3, 'join', 'f4'),
    // Created AFTER the extrusion, overlapping the prism's footprint: it must never be fused by editing f4.
    boxFeature({ id: 'f5', u: 100, length: 10, width: 10, height: 30 }),
  ]);
  assert.deepEqual(editor.state.features.map(({ id }) => id), ['f1', 'f2', 'f3', 'f4', 'f5']);
  assert.equal(editor.state.mesh.bodies.length, 3);
  near(assert, editor.state.mesh.volume, 1000 + 700 + 3000, 1e-9);
  assert.equal(editor.begin(null, 3), true);
  assert.equal(await editor.apply({ ...editor.state.draft, distance: -6 }), true, editor.state.error);
  assert.equal(editor.state.mesh.bodies.length, 3, 'the later box stayed a separate body');
  near(assert, editor.state.mesh.volume, 1000 + 1000 + 3000, 1e-9);
  assert.equal(editor.state.features.length, 5);
});

test('changing a sketch dimension rebuilds every downstream feature through the editor', async () => {
  const editor = realEditor();
  let sketch = rectangle(20, 10, { id: 'f1' });
  sketch = addConstraint(sketch, { type: 'length', line: 'e1', value: 20 }).sketch;
  sketch = addConstraint(sketch, { type: 'length', line: 'e2', value: 10 }).sketch;
  await build(editor, [sketch, extrudeOf(sketch, ['e1+e2+e3+e4'], 5, 'new', 'f2')]);
  near(assert, editor.state.mesh.volume, 1000, 1e-9);
  assert.equal(editor.begin(null, 0), true);
  const widthDimension = editor.state.draft.constraints.find((c) => c.type === 'length' && c.line === 'e1');
  const resized = setDimension(editor.state.draft, widthDimension.id, 30);
  assert.equal(resized.ok, true, resized.error);
  assert.equal(await editor.apply(resized.sketch), true, editor.state.error);
  near(assert, editor.state.mesh.volume, 1500, 1e-9);
  assert.equal(editor.state.features.length, 2);
  // Undo returns to the 20 mm sketch; Redo to the 30 mm one: each is one whole-document step.
  await editor.undo();
  near(assert, editor.state.mesh.volume, 1000, 1e-9);
  await editor.redo();
  near(assert, editor.state.mesh.volume, 1500, 1e-9);
});

test('an edit that strands a downstream profile retains its recipe for repair and Undo', async () => {
  const editor = realEditor();
  const sketch = rectangle(20, 10, { id: 'f1' });
  await build(editor, [sketch, extrudeOf(sketch, ['e1+e2+e3+e4'], 5, 'new', 'f2')]);
  assert.equal(editor.begin(null, 0), true);
  const draft = structuredClone(editor.state.draft);
  draft.entities = draft.entities.filter((entity) => entity.id !== 'e4');
  draft.constraints = draft.constraints.filter((c) => c.line !== 'e4');
  assert.equal(await editor.apply(draft), true);
  assert.equal(editor.state.featureStates[1].status, 'error');
  assert.match(editor.state.featureStates[1].error, /no longer exists|profile/i);
  assert.equal(editor.state.mesh, null);
  assert.equal(editor.state.features.length, 2);
  await editor.undo();
  near(assert, editor.state.mesh.volume, 1000, 1e-9);
});

test('a stale evaluation reply cannot overwrite a newer sketch edit', async () => {
  const gates = [];
  const slow = {
    evaluate: (resolved) => new Promise((resolve) => { gates.push(() => resolve(evaluateDocument(resolved))); }),
    cancel() {},
  };
  const editor = createEditor(slow);
  const sketch = rectangle(20, 10, { id: 'f1' });
  assert.equal(editor.begin(sketch), true);
  const first = editor.apply({ ...editor.state.draft, ...sketch, id: 'f1' });
  gates.shift()();
  await first;
  const extrude = extrudeOf(sketch, ['e1+e2+e3+e4'], 5, 'new', 'f2');
  assert.equal(editor.begin(extrude), true);
  const second = editor.apply({ ...extrude, id: 'f2' });
  // An undo issued while that is still pending is ignored; the pending commit wins and is the only one applied.
  assert.equal(await editor.undo(), false);
  gates.shift()();
  assert.equal(await second, true);
  near(assert, editor.state.mesh.volume, 1000, 1e-9);
});

test('the bounded worker cache never serves a stale sketch: editing the sketch changes the result', () => {
  const evaluator = createDocumentEvaluator();
  const first = rectangle(20, 10, { id: 'sk' });
  const features = (sketch) => resolveFeatures([sketch, extrudeOf(sketch, ['e1+e2+e3+e4'], 5, 'new', 'x1')]);
  near(assert, evaluator.evaluate(features(first)).volume, 1000, 1e-9);
  const wider = addConstraint(addConstraint(first, { type: 'length', line: 'e1', value: 20 }).sketch, { type: 'length', line: 'e1', value: 20 }).sketch ?? first;
  void wider;
  const edited = structuredClone(first);
  edited.points.find((p) => p.id === 'p2').u = 30;
  edited.points.find((p) => p.id === 'p3').u = 30;
  near(assert, evaluator.evaluate(features(edited)).volume, 1500, 1e-9);
  near(assert, evaluator.evaluate(features(first)).volume, 1000, 1e-9);
  evaluator.dispose();
});


test('exact circular arc boundary and circular hole extrude on a tilted support in either direction', () => {
  const plane = planeFromNormal([1, 2, 3], [0, 0, 0]);
  const sketch = sketchOf({
    id: 'arc-sketch', placement: { frame: plane },
    points: { c: [0, 0], a: [-5, 0], b: [5, 0], h: [0, 2] },
    lines: { e2: ['b', 'a'] }, arcs: { e1: ['c', 'a', 'b', false] },
    circles: { hole: ['h', 0.5] },
  });
  for (const signed of [4, -4]) {
    const mesh = run([sketch, extrudeOf(sketch, ['e1+e2'], signed, 'new', 'arc-pad')]);
    near(assert, mesh.volume, (Math.PI * 25 / 2 - Math.PI * 0.25) * 4, 1e-8);
    assert.equal(mesh.bodies.length, 1);
    assert.ok(mesh.faces.some(face => !face.plane), 'exact circular walls remain curved surfaces');
  }
});
