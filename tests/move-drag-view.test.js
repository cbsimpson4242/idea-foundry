// The Move drag view (move-drag-view.js): the mesh on screen with the moving bodies carried from one move to another, and its
// crease lines and round outlines carried with them, matching what the viewport would extract from the carried mesh itself.
import assert from 'node:assert/strict';
import { before, test } from 'node:test';
import { readFile } from 'node:fs/promises';
import { evaluateDocument, initializeKernel } from '../src/kernel.js';
import { resolveFeatures } from '../src/document.js';
import { applyMove } from '../src/move-math.js';
import { creaseSegments } from '../src/crease-edges.js';
import { roundOutlineSegments } from '../src/round-outline.js';
import { draggedMesh, relativeMove } from '../src/move-drag-view.js';

before(async () => initializeKernel({ wasmBinary: await readFile(new URL(import.meta.resolve('replicad-opencascadejs/wasm'))) }));

const box = { id: 'f1', type: 'box', operation: 'new', placement: { origin: 'XY' }, u: 0, v: 0, length: 30, width: 20, height: 25 };
const cylinder = { id: 'f2', type: 'cylinder', operation: 'new', placement: { origin: 'XY' }, u: 80, v: 0, diameter: 10, height: 12 };
const ref = ({ a, m, b, d }) => ({ a, m, b, d });
const model = () => {
  const plain = evaluateDocument(resolveFeatures([box]));
  const round = { id: 'f3', type: 'round', body: 'f1', kind: 'fillet', size: 3, edges: plain.edges.filter((edge) => edge.a[2] !== edge.b[2]).map(ref) };
  return evaluateDocument(resolveFeatures([box, round, cylinder]));
};
const from = { t: [5, 0, 0], r: [0, 0, 15], pivot: [15, 10, 12.5] };
const to = { t: [-3, 8, 2], r: [20, 10, -35], pivot: [15, 10, 12.5] };
const inverse = (move, q) => {
  // Undo `move` numerically: p = pivot + R^T (q - pivot - t).
  const { R } = relativeMove(move, { t: [0, 0, 0], r: [0, 0, 0], pivot: [0, 0, 0] });
  return [0, 1, 2].map((axis) => R[axis][0] * q[0] + R[axis][1] * q[1] + R[axis][2] * q[2] + relativeMove(move, { t: [0, 0, 0], r: [0, 0, 0], pivot: [0, 0, 0] }).d[axis]);
};
const close = (a, b, tolerance, label) => a.forEach((value, i) => assert.ok(Math.abs(value - b[i]) <= tolerance, `${label}[${i}]: ${value} vs ${b[i]}`));
const segmentSet = (array) => {
  const out = [];
  for (let i = 0; i < array.length; i += 6) {
    const a = Array.from(array.subarray(i, i + 3), (v) => Math.round(v * 1e3)).join(','), b = Array.from(array.subarray(i + 3, i + 6), (v) => Math.round(v * 1e3)).join(',');
    out.push(a < b ? `${a}|${b}` : `${b}|${a}`);
  }
  return out.sort();
};

test('relativeMove carries points placed by one move to where another places them', () => {
  for (const p of [[0, 0, 0], [1, 2, 3], [-40, 7.5, 12]]) {
    const { R, d } = relativeMove(from, to);
    const q = applyMove(from, p);
    const carried = [0, 1, 2].map((axis) => R[axis][0] * q[0] + R[axis][1] * q[1] + R[axis][2] * q[2] + d[axis]);
    close(carried, applyMove(to, p), 1e-9, 'point');
    close(inverse(from, q), p, 1e-9, 'inverse');
  }
});

test('draggedMesh moves the dragged bodies only, with their normals, edges, creases and round outlines', () => {
  const mesh = model();
  const dragged = draggedMesh(mesh, ['f1'], from, to);
  assert.notEqual(dragged, mesh);
  assert.equal(dragged.triangles, mesh.triangles);
  const { R, d } = relativeMove(from, to);
  const carry = (p) => [0, 1, 2].map((axis) => R[axis][0] * p[0] + R[axis][1] * p[1] + R[axis][2] * p[2] + d[axis]);
  const owner = new Map();
  for (const face of mesh.faces) for (let i = face.start * 3; i < (face.start + face.count) * 3; i++) owner.set(mesh.triangles[i], face.body);
  for (const [index, body] of owner) {
    const p = Array.from(mesh.vertices.subarray(index * 3, index * 3 + 3));
    const q = Array.from(dragged.vertices.subarray(index * 3, index * 3 + 3));
    close(q, body === 'f1' ? carry(p) : p, 1e-3, `vertex ${index} (${body})`);
    const n = Array.from(dragged.normals.subarray(index * 3, index * 3 + 3));
    assert.ok(Math.abs(Math.hypot(...n) - 1) < 1e-3, 'unit normal');
  }
  for (const edge of dragged.edges) {
    const original = mesh.edges.find((item) => item.key === edge.key);
    close(edge.points.slice(0, 3), edge.body === 'f1' ? carry(original.points.slice(0, 3)) : original.points.slice(0, 3), 1e-9, 'edge');
  }
  // The carried crease lines and round outlines are those the viewport would extract from the carried mesh.
  assert.deepEqual(segmentSet(dragged.dragLines), segmentSet(creaseSegments(dragged.vertices, dragged.triangles, 30)));
  assert.deepEqual(segmentSet(dragged.dragOutline), segmentSet(roundOutlineSegments(dragged)));
  assert.ok(dragged.dragOutline.length > 0, 'the fillets are outlined');
  // The same drag again is the same picture (no new upload); no motion is the mesh itself.
  assert.equal(draggedMesh(mesh, ['f1'], from, to), dragged);
  assert.equal(draggedMesh(mesh, ['f1'], from, from), mesh);
});
