import assert from 'node:assert/strict';
import { before, test } from 'node:test';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { initializeKernel, evaluateDocument } from '../src/kernel.js';
import { resolveFeatures } from '../src/document.js';
import { PLANE_NAMES, boxBounds } from '../src/box-params.js';

before(async () => {
  await initializeKernel({ wasmBinary: await readFile(fileURLToPath(import.meta.resolve('replicad-opencascadejs/wasm'))) });
});

let counter = 0;
const box = (placement, rest, operation = 'new') => ({ id: `f${++counter}`, type: 'box', operation, placement, u: 0, v: 0, length: 10, width: 10, height: 10, ...rest });
const cylinder = (placement, rest, operation = 'new') => ({ id: `f${++counter}`, type: 'cylinder', operation, placement, u: 0, v: 0, diameter: 10, height: 10, ...rest });
const run = (features) => evaluateDocument(resolveFeatures(features));
const origin = (name) => ({ origin: name });
const onFace = (feature, normal) => ({ face: { feature: feature.id, normal } });
const extent = (mesh) => [0, 1, 2].map((axis) => {
  const values = mesh.vertices.filter((_, index) => index % 3 === axis);
  return [Math.min(...values), Math.max(...values)];
});
const near = (actual, expected, tolerance = 1e-6) => assert.ok(Math.abs(actual - expected) <= tolerance * Math.max(1, Math.abs(expected)), `${actual} vs ${expected}`);

const boxes = [
  box(origin('XY'), { length: 40, width: 30, height: 20 }),
  box(origin('XY'), { u: 10, v: -5, length: -7.5, width: 12, height: -3 }),
  box(origin('XZ'), { u: 5, v: 2, length: 25, width: 10, height: 15 }),
  box(origin('YZ'), { u: -4, v: 1, length: 8, width: -6, height: 9 }),
];
for (const feature of boxes) {
  test(`OCCT box on ${feature.placement.origin} (${feature.u}, ${feature.v}) ${feature.length} × ${feature.width} × ${feature.height} has exact volume, bounds and tessellation`, () => {
    const mesh = run([feature]);
    near(mesh.volume, Math.abs(feature.length * feature.width * feature.height), 1e-9);
    assert.equal(mesh.triangles.length, 36);
    assert.equal(mesh.normals.length, mesh.vertices.length);
    assert.equal(mesh.faces.length, 6);
    assert.deepEqual(mesh.bodies.map(({ id }) => id), [feature.id]);
    const { min, max } = boxBounds({ ...feature, plane: feature.placement.origin });
    extent(mesh).forEach(([low, high], axis) => { near(low, min[axis], 1e-9); near(high, max[axis], 1e-9); });
    assert.ok(mesh.triangles.every((index) => Number.isInteger(index) && index < mesh.vertices.length / 3));
    assert.deepEqual(mesh.faces.map(({ start, count }) => [start, count]).at(-1), [10, 2], 'face ranges tile the triangles');
  });
}

test('every origin plane places a positive height along its stated normal', () => {
  const expected = { XY: [0, 0, 1], XZ: [0, -1, 0], YZ: [1, 0, 0] };
  for (const plane of PLANE_NAMES) {
    const { min, max } = boxBounds({ plane, u: 0, v: 0, length: 2, width: 3, height: 5 });
    expected[plane].forEach((component, axis) => {
      if (component !== 0) assert.equal(max[axis] - min[axis], 5);
    });
  }
});

test('cylinders are exact on every origin plane, in both height directions', () => {
  for (const [placement, height, axis, direction] of [['XY', 12, 2, 1], ['XY', -12, 2, -1], ['XZ', 12, 1, -1], ['YZ', 12, 0, 1]]) {
    const mesh = run([cylinder(origin(placement), { u: 3, v: 4, diameter: 20, height })]);
    near(mesh.volume, Math.PI * 100 * 12, 1e-3);
    const bounds = extent(mesh);
    const [low, high] = direction > 0 ? [0, 12] : [-12, 0];
    near(bounds[axis][0], low, 1e-6); near(bounds[axis][1], high, 1e-6);
    // Two planar caps are pickable; the curved wall is not.
    const planar = mesh.faces.filter((face) => face.plane);
    assert.deepEqual(planar.map((face) => face.normal).sort(), [axis === 2 ? '+z' : axis === 1 ? '+y' : '+x', axis === 2 ? '-z' : axis === 1 ? '-y' : '-x'].sort());
    assert.ok(mesh.faces.some((face) => face.plane === null), 'the wall is not a flat face');
  }
});

test('a primitive can sit on any flat face of an existing box, including its sides', () => {
  const base = box(origin('XY'), { length: 40, width: 30, height: 20 });
  // Each face's outward side along its axis: [axis, face coordinate, direction].
  const faces = { '+z': [2, 20, 1], '-z': [2, 0, -1], '+x': [0, 40, 1], '-x': [0, 0, -1], '+y': [1, 30, 1], '-y': [1, 0, -1] };
  for (const [normal, [axis, coordinate, direction]] of Object.entries(faces)) {
    const second = box(onFace(base, normal), { length: 10, width: 10, height: 5 });
    const mesh = run([base, second]);
    assert.deepEqual(mesh.bodies.map(({ id }) => id), [base.id, second.id], `${normal}: a new body`);
    const own = mesh.faces.filter((face) => face.body === second.id).map((face) => face.bounds);
    const low = Math.min(...own.map((b) => b.min[axis]));
    const high = Math.max(...own.map((b) => b.max[axis]));
    assert.deepEqual(direction > 0 ? [low, high] : [high, low], [coordinate, coordinate + 5 * direction], `${normal}: starts on the face and grows outward`);
    near(mesh.volume, 24000 + 500);
  }
});

test('a box can be built on a cylinder cap and a cylinder on a box face', () => {
  const column = cylinder(origin('XY'), { u: 5, v: 5, diameter: 10, height: 30 });
  const cap = box(onFace(column, '+z'), { u: 0, v: 0, length: 4, width: 4, height: 2 });
  const mesh = run([column, cap]);
  near(mesh.volume, Math.PI * 25 * 30 + 32);
  const slab = box(origin('XY'), { length: 20, width: 20, height: 5 });
  const post = cylinder(onFace(slab, '+z'), { u: 10, v: 10, diameter: 6, height: 8 });
  const stacked = run([slab, post]);
  near(stacked.volume, 2000 + Math.PI * 9 * 8, 1e-4);
  near(extent(stacked)[2][1], 13);
});

test('faces report the feature face they belong to, so dependents can follow', () => {
  const base = box(origin('XY'), { length: 40, width: 30, height: 20 });
  const post = cylinder(onFace(base, '+z'), { u: 20, v: 15, diameter: 10, height: 10 }, 'join');
  const mesh = run([base, post]);
  const refs = mesh.faces.filter((face) => face.ref).map((face) => `${face.ref.feature}:${face.ref.normal}`);
  assert.ok(refs.includes(`${post.id}:+z`), 'the post top is the post feature\'s top');
  assert.ok(refs.includes(`${base.id}:-z`) && refs.includes(`${base.id}:+x`));
  const topOfBase = mesh.faces.filter((face) => face.normal === '+z' && face.plane.offset === 20);
  assert.ok(topOfBase.length && topOfBase.every((face) => face.ref.feature === base.id), 'what is left of the base top still belongs to the base');
});

test('Join fuses touching and overlapping bodies, keeps the first body id and refuses a stray shape', () => {
  const base = box(origin('XY'), { length: 20, width: 20, height: 10 });
  const touching = box(onFace(base, '+z'), { length: 10, width: 10, height: 10 }, 'join');
  const joined = run([base, touching]);
  assert.deepEqual(joined.bodies.map(({ id }) => id), [base.id]);
  near(joined.volume, 4000 + 1000);
  const overlapping = box(origin('XY'), { u: 10, v: 10, length: 20, width: 20, height: 10 }, 'join');
  near(run([base, overlapping]).volume, 4000 + 4000 - 100 * 10);
  // A bridge touching two separate bodies merges all three into the first one.
  const far = box(origin('XY'), { u: 30, v: 0, length: 20, width: 20, height: 10 });
  const bridge = box(origin('XY'), { u: 15, v: 5, length: 20, width: 5, height: 4 }, 'join');
  const merged = run([base, far, bridge]);
  assert.deepEqual(merged.bodies.map(({ id }) => id), [base.id]);
  // Only bodies the new shape itself reaches are fused, not ones that merely touch those.
  const ontoBase = box(onFace(base, '+z'), { u: 0, v: 0, length: 5, width: 5, height: 5 });
  const post = cylinder(onFace(base, '+z'), { u: 15, v: 15, diameter: 4, height: 5 }, 'join');
  assert.deepEqual(run([base, ontoBase, post]).bodies.map(({ id }) => id), [base.id, ontoBase.id]);
  const stray = box(origin('XY'), { u: 100, v: 0 }, 'join');
  assert.throws(() => run([base, stray]), /OCCT box failed: Join needs the new shape to touch or overlap an existing body/);
  assert.throws(() => run([box(origin('XY'), {}, 'join')]), /Join needs an existing body/);
});

test('Cut removes material from every body it reaches and leaves the others alone', () => {
  const slab = box(origin('XY'), { length: 40, width: 40, height: 10 });
  const hole = cylinder(onFace(slab, '+z'), { u: 20, v: 20, diameter: 10, height: -6 }, 'cut');
  const drilled = run([slab, hole]);
  near(drilled.volume, 16000 - Math.PI * 25 * 6, 1e-4);
  assert.deepEqual(drilled.bodies.map(({ id }) => id), [slab.id]);
  const wall = drilled.faces.filter((face) => face.plane && face.plane.offset === 4 && face.normal === '+z');
  assert.ok(wall.length && wall.every((face) => face.ref === null), 'a cut floor is not tied to the cutter');
  // A cutter that reaches two bodies cuts both; one that misses leaves bodies intact.
  const other = box(origin('XY'), { u: 50, v: 0, length: 40, width: 40, height: 10 });
  const wide = box(origin('XY'), { u: 35, v: 10, length: 20, width: 5, height: 10 }, 'cut');
  const both = run([slab, other, wide]);
  near(both.volume, 32000 - 2 * 5 * 5 * 10);
  assert.throws(() => run([slab, box(origin('XY'), { u: 200, v: 0 }, 'cut')]), /Cut does not remove material from any body/);
});

test('a Cut that divides a body yields two bodies; one that consumes it removes it', () => {
  const bar = box(origin('XY'), { length: 30, width: 10, height: 10 });
  const gap = box(origin('XY'), { u: 10, v: -1, length: 4, width: 12, height: 10 }, 'cut');
  const split = run([bar, gap]);
  assert.deepEqual(split.bodies.map(({ id }) => id), [bar.id, `${bar.id}.2`]);
  near(split.volume, 3000 - 400);
  const swallow = box(origin('XY'), { u: -1, v: -1, length: 40, width: 12, height: 12 }, 'cut');
  assert.equal(run([bar, swallow]), null);
});

test('editing an earlier feature carries a body placed on its face along with it', () => {
  const base = box(origin('XY'), { length: 40, width: 30, height: 20 });
  const top = box(onFace(base, '+z'), { length: 10, width: 10, height: 5 });
  assert.equal(extent(run([base, top]))[2][1], 25);
  assert.equal(extent(run([{ ...base, height: 35 }, top]))[2][1], 40);
  assert.throws(() => run([top]), /no longer exists/);
  assert.throws(() => run([base, box({ face: { feature: base.id, normal: '+q' } }, {})]), /no longer exists/);
});

test('reject invalid features before passing them to OCCT', () => {
  const ok = box(origin('XY'), {});
  for (const bad of [{ ...ok, length: 0 }, { ...ok, width: NaN }, { ...ok, height: Infinity }, { ...ok, u: NaN },
    { ...ok, length: '2' }]) {
    assert.throws(() => evaluateDocument([{ ...bad, plane: 'XY' }]), /placement plane and three non-zero finite dimensions/);
  }
  assert.throws(() => evaluateDocument([{ ...ok, plane: 'AB' }]), /placement plane/);
  for (const bad of [{ diameter: 0 }, { diameter: -2 }, { height: 0 }, { diameter: NaN }]) {
    assert.throws(() => evaluateDocument([{ ...cylinder(origin('XY'), bad), plane: 'XY' }]), /Cylinder requires/);
  }
  assert.throws(() => evaluateDocument([{ ...ok, plane: 'XY', operation: 'weld' }]), /Unknown operation/);
  assert.throws(() => evaluateDocument([{ ...ok, plane: 'XY', type: 'wedge' }]), /Unknown primitive/);
});

test('selection topology includes exact cylinder seam and curved endpoints without tessellation vertices', async () => {
  const { vertexRecords } = await import('../src/selection.js');
  const mesh = run([cylinder(origin('XY'), {})]);
  assert.equal(mesh.edges.length, 2, 'only the two rims can be rounded');
  assert.equal(mesh.selectionEdges.length, 3, 'both rims and the cylindrical seam are selectable');
  assert.equal(mesh.selectionEdges.filter(edge => edge.roundable === false).length, 1);
  const vertices = vertexRecords(mesh);
  assert.equal(vertices.length, 2, 'two BRep vertices; circle tessellation samples are not vertices');
  for (const vertex of vertices) assert.ok(mesh.selectionEdges.some(edge => [edge.a, edge.b].some(point => point.every((v, i) => Math.abs(v - vertex.point[i]) < 1e-7))));
});
