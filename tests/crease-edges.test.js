import assert from 'node:assert/strict';
import { before, test } from 'node:test';
import { readFile } from 'node:fs/promises';
import * as THREE from 'three';
import { makeBox, makeCompound } from 'replicad';
import { initializeKernel, evaluateDocument } from '../src/kernel.js';
import { resolveFeatures } from '../src/document.js';
import { defaultThread } from '../src/thread.js';
import { creaseSegments } from '../src/crease-edges.js';
import { creaseGeometry, geometryFromMesh } from '../src/viewport.js';
import { filterMeshBodies } from '../src/display-mesh.js';
import { cubeTriangles } from './asset-fixtures.js';

before(async () => initializeKernel({ wasmBinary: await readFile(new URL(import.meta.resolve('replicad-opencascadejs/wasm'))) }));

// The reference is the installed three.js EdgesGeometry itself, run on the same BufferGeometry the viewport builds.
const reference = (geometry, angle) => { const lines = new THREE.EdgesGeometry(geometry, angle); try { return lines.getAttribute('position').array; } finally { lines.dispose(); } };
const fromArrays = (positions, index) => {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  if (index) geometry.setIndex(new THREE.Uint32BufferAttribute(index, 1));
  return geometry;
};
// Order-free view of a segment list: each undirected segment by its float32 endpoints, with its multiplicity.
const canonical = (array) => {
  const counts = new Map();
  for (let i = 0; i < array.length; i += 6) {
    const a = Array.from(array.subarray(i, i + 3)).join(','), b = Array.from(array.subarray(i + 3, i + 6)).join(',');
    const key = a < b ? `${a}|${b}` : `${b}|${a}`;
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return counts;
};
// Identical bytes in identical order (so the drawn segments, their count and their multiplicities all agree), for several angles.
function same(geometry, angles = [30], label = '') {
  for (const angle of angles) {
    const expected = reference(geometry, angle);
    const actual = creaseSegments(geometry.getAttribute('position').array, geometry.getIndex()?.array ?? null, angle);
    assert.ok(actual instanceof Float32Array, `${label} @${angle}: extractor declined`);
    assert.equal(actual.length, expected.length, `${label} @${angle}: segment count`);
    assert.deepEqual(canonical(actual), canonical(expected), `${label} @${angle}: segment multiset`);
    assert.ok(Buffer.from(actual.buffer, actual.byteOffset, actual.byteLength).equals(Buffer.from(expected.buffer, expected.byteOffset, expected.byteLength)), `${label} @${angle}: byte order`);
  }
  return reference(geometry, angles[0]).length / 6;
}
const meshOf = (features) => evaluateDocument(resolveFeatures(features));
const box = { id: 'f1', type: 'box', operation: 'new', placement: { origin: 'XY' }, u: 0, v: 0, length: 30, width: 20, height: 25 };
const cylinder = { id: 'f1', type: 'cylinder', operation: 'new', placement: { origin: 'XY' }, u: 0, v: 0, diameter: 20, height: 12 };

test('kernel meshes: box, cylinder, fillet and chamfer, shell, pattern, Cut and the viewport geometry', () => {
  const plain = meshOf([box]);
  const vertical = plain.edges.find(edge => edge.m[0] === 0 && edge.m[1] === 0 && edge.a[2] !== edge.b[2]);
  const top = plain.edges.find(edge => edge.a[2] === 25 && edge.b[2] === 25 && edge.m[1] === 20);
  const ref = ({ a, m, b, d }) => ({ a, m, b, d });
  const documents = {
    box: [box],
    cylinder: [cylinder],
    roundedAndChamfered: [box, { id: 'f2', type: 'round', body: 'f1', kind: 'fillet', size: 3, edges: [ref(vertical)] }, { id: 'f3', type: 'round', body: 'f1', kind: 'chamfer', size: 2, edges: [ref(top)] }],
    shell: [box, { id: 'f2', type: 'shell', body: 'f1', faces: [], direction: 'inside', insideThickness: 2, outsideThickness: 0, kind: 'rounded', tangentChain: false }],
    pattern: [{ ...box, id: 'a', length: 4, width: 3, height: 5 }, { id: 'p', type: 'pattern', kind: 'circular', objectType: 'bodies', objects: ['a'], axis: { vector: [0, 0, 1], point: [20, 0, 0] }, count: 5, angle: 360 }],
    cut: [box, { ...cylinder, id: 'f2', operation: 'cut', u: 15, v: 10, diameter: 8, height: 40 }],
  };
  for (const [name, features] of Object.entries(documents)) {
    const geometry = geometryFromMesh(meshOf(features));
    const count = same(geometry, [30, 1, 89.9, 0, 180], name);
    assert.ok(count > 0, name);
    const lines = creaseGeometry(geometry, 30);
    assert.ok(!(lines instanceof THREE.EdgesGeometry), `${name}: the fast path ran`);
    assert.deepEqual(lines.getAttribute('position').array, reference(geometry, 30));
    lines.dispose(); geometry.dispose();
  }
});

test('touching bodies, a hidden body, an imported mesh body and an open surface body', () => {
  // Two boxes share a whole face: their coincident triangles weld across bodies in the merged viewport mesh.
  const touching = meshOf([box, { ...box, id: 'f2', u: 30 }]);
  same(geometryFromMesh(touching), [30, 1], 'touching');
  // Hiding a body keeps the merged vertex array and drops its triangles; the remaining body is extracted alone.
  const hidden = filterMeshBodies(touching, new Set(['f2']));
  assert.ok(hidden.triangles.length < touching.triangles.length && hidden.vertices === touching.vertices);
  same(geometryFromMesh(hidden), [30], 'hidden');
  const triangles = cubeTriangles(10, [50, 0, 0]);
  const vertices = triangles.flat(2);
  const stl = { id: 'f2', type: 'mesh', name: 'Cube', vertices, triangles: Array.from({ length: vertices.length / 3 }, (_, i) => i), groupAngle: 30 };
  same(geometryFromMesh(meshOf([box, stl])), [30], 'mesh body');
  const solid = makeBox([0, 0, 0], [10, 10, 10]), faces = solid.faces, quilt = makeCompound(faces.slice(0, 5).map(face => face.clone()));
  let serialized;
  try { serialized = quilt.serialize(); } finally { quilt.delete(); faces.forEach(face => face.delete()); solid.delete(); }
  const surface = meshOf([{ id: 'f1', type: 'import', name: 'Open quilt', geometry: [serialized], source: { format: 'STEP' } }]);
  assert.ok(surface.bodies.some(body => body.kind === 'surface'));
  same(geometryFromMesh(surface), [30], 'surface');
});

test('a modeled M12 thread mesh', () => {
  const blank = { id: 'f1', type: 'cylinder', operation: 'new', placement: { origin: 'XY' }, u: 0, v: 0, diameter: 14.1421356237, height: 6 };
  const face = meshOf([blank]).faces.find(f => f.cylinder && !f.cylinder.internal);
  const thread = { ...defaultThread(face.cylinder), id: 'f2', faces: [{ body: face.body, center: face.center }], modeled: true, size: '12 mm', designation: 'M12 × 1.75', class: '6g' };
  const geometry = geometryFromMesh(meshOf([blank, thread]));
  assert.ok(geometry.index.count / 3 > 5000);
  same(geometry, [30], 'thread');
});

test('degenerate, duplicated, flipped and non-manifold triangles pair exactly as EdgesGeometry pairs them', () => {
  const p = [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1, 1, 1, 0, 0, -1, 0, 0.00001, 0, 0, 0, 0, -0.00001];
  const cases = {
    // 0 and 6 differ by less than a quantum; 0 and 7 weld through -0: both triangles are degenerate and skipped.
    degenerate: [0, 1, 2, 0, 6, 2, 0, 7, 3, 1, 4, 2],
    // The same edge 0-1 used by three, then four triangles; mixed windings and a repeated same-direction triangle.
    nonManifold: [0, 1, 2, 1, 0, 3, 1, 0, 5, 0, 1, 4, 0, 1, 2, 2, 1, 0, 3, 0, 1],
    // A zero-area triangle whose corners are distinct quanta (colinear): normal (0,0,0) is still paired.
    colinear: [0, 1, 6, 1, 0, 2, 6, 1, 3],
    // Welded corners with different vertex indices: 6 welds to 0 and 7 to 0.
    welded: [6, 1, 2, 1, 0, 3, 7, 2, 3, 2, 1, 4],
  };
  for (const [name, index] of Object.entries(cases)) same(fromArrays(p, index), [30, 0, 1, 90, 180], name);
  same(fromArrays(p.slice(0, 18)), [30, 0], 'unindexed');
  same(fromArrays([], []), [30], 'empty');
});

test('quantum rounding boundaries, negative zero and non-finite positions', () => {
  // Math.round rounds halves up: 0.00005 → 1 but -0.00005 → -0 (welded with 0); 0.00015 and 0.000149999 straddle a boundary.
  const values = [0, -0, 0.00005, -0.00005, 0.00015, 0.000149999, -0.00015, 1e-12, -1e-12, 1234.56785, 1234.56775];
  const p = [];
  for (const x of values) p.push(x, 0, 0, x, 1, 0, x, 0, 1);
  const index = [];
  for (let i = 0; i < values.length; i++) for (let j = 0; j < values.length; j++) if (i !== j) index.push(i * 3, i * 3 + 1, j * 3 + 2);
  same(fromArrays(p, index), [30, 0, 90], 'boundaries');
  const nonFinite = [NaN, 0, 0, 1, 0, 0, 0, 1, 0, NaN, 0, 0, Infinity, 0, 0, 0, 0, 1];
  same(fromArrays(nonFinite, [0, 1, 2, 1, 3, 2, 4, 1, 2, 5, 2, 1, 3, 4, 5]), [30], 'non-finite');
});

test('randomised soups with shared, welded and repeated corners', () => {
  let seed = 7;
  const random = () => ((seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) / 2 ** 32);
  for (let round = 0; round < 40; round++) {
    const vertexCount = 4 + Math.floor(random() * 30);
    const p = [];
    for (let i = 0; i < vertexCount; i++) {
      // A coarse lattice (many exact coincidences) plus a few sub-quantum and boundary offsets.
      for (let k = 0; k < 3; k++) p.push(Math.floor(random() * 3) + [0, 0, 0.00004, -0.00005, 0.00005][Math.floor(random() * 5)]);
    }
    const index = [];
    const triangles = 1 + Math.floor(random() * 60);
    for (let t = 0; t < triangles * 3; t++) index.push(Math.floor(random() * vertexCount));
    same(fromArrays(p, index), [30, 0, 60, 120, 180], `soup ${round}`);
  }
});

test('inputs EdgesGeometry handles by reading outside its arrays are left to EdgesGeometry itself', () => {
  assert.equal(creaseSegments(new Float32Array(9), new Uint32Array([0, 1, 5]), 30), null);
  assert.equal(creaseSegments(new Float32Array(9), new Uint32Array([0, 1]), 30), null);
  const geometry = fromArrays([0, 0, 0, 1, 0, 0, 0, 1, 0], [0, 1, 7]);
  const lines = creaseGeometry(geometry, 30);
  assert.ok(lines instanceof THREE.EdgesGeometry);
  assert.deepEqual(lines.getAttribute('position').array, reference(geometry, 30));
});
