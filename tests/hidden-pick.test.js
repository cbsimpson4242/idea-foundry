import test from 'node:test';
import assert from 'node:assert/strict';
import { applyAssemblyAction, emptyAssembly } from '../src/components.js';
import { bodyPickable, hiddenPickBodies, keyBody, pickableMesh, pickableRecords, pickableSelection } from '../src/hidden-pick.js';
import { faceKey } from '../src/face-selection.js';
import { edgeKey } from '../src/round.js';
import { vertexKey } from '../src/selection.js';

// Three one-triangle bodies a, b and c, each with one face and one edge.
function threeBodies() {
  const ids = ['a', 'b', 'c'];
  const vertices = [];
  const triangles = [];
  ids.forEach((id, at) => {
    vertices.push(at * 10, 0, 0, at * 10 + 5, 0, 0, at * 10, 5, 0);
    triangles.push(at * 3, at * 3 + 1, at * 3 + 2);
  });
  return {
    vertices: Float32Array.from(vertices), normals: new Float32Array(vertices.length), triangles: Uint32Array.from(triangles),
    faces: ids.map((body, at) => ({ body, index: 0, start: at, count: 1, center: [at * 10 + 2, 2, 0] })),
    edges: ids.map((body, at) => ({ body, key: `${body}|edge`, points: [at * 10, 0, 0, at * 10 + 5, 0, 0], a: [at * 10, 0, 0], b: [at * 10 + 5, 0, 0] })),
    bodies: ids.map((id) => ({ id, volume: 1 })),
  };
}
const ids = ['a', 'b', 'c'];
const hideBody = (assembly, body) => applyAssemblyAction(assembly, { type: 'bodyVisibility', bodies: [body], hidden: true }, { bodyIds: ids });

test('the hidden set covers bodies hidden by their eye and by a hidden component, across every mesh given', () => {
  const mesh = threeBodies();
  assert.equal(hiddenPickBodies(emptyAssembly(), mesh).size, 0, 'nothing hidden');
  assert.deepEqual([...hiddenPickBodies(hideBody(emptyAssembly(), 'b'), mesh)], ['b']);
  let assembly = applyAssemblyAction(emptyAssembly(), { type: 'create', id: 'c1', name: 'Left' }, { bodyIds: ids });
  assembly = applyAssemblyAction(assembly, { type: 'assign', component: 'c1', bodies: ['c'] }, { bodyIds: ids });
  assembly = applyAssemblyAction(assembly, { type: 'visibility', component: 'c1', hidden: true }, { bodyIds: ids });
  assert.deepEqual([...hiddenPickBodies(assembly, mesh)], ['c'], 'a body in a hidden component');
  // A command's input model may hold a body the accepted one does not (or the other way round): every mesh given counts.
  const accepted = { ...mesh, bodies: mesh.bodies.filter(({ id }) => id !== 'b') };
  const input = { ...mesh, bodies: mesh.bodies.filter(({ id }) => id === 'b') };
  assert.deepEqual([...hiddenPickBodies(hideBody(emptyAssembly(), 'b'), accepted, null, input)].sort(), ['b']);
  assert.equal(hiddenPickBodies(hideBody(emptyAssembly(), 'b'), null).size, 0, 'no mesh, nothing to hide');
});

test('a pick mesh loses the hidden bodies and keeps its own object when none is hidden', () => {
  const mesh = threeBodies();
  assert.equal(pickableMesh(mesh, new Set()), mesh);
  assert.equal(pickableMesh(mesh, new Set(['elsewhere'])), mesh, 'a hidden body that is not in the mesh changes nothing');
  assert.equal(pickableMesh(null, new Set(['a'])), null);
  const picked = pickableMesh(mesh, new Set(['b']));
  assert.notEqual(picked, mesh);
  assert.deepEqual(picked.bodies.map(({ id }) => id), ['a', 'c']);
  assert.deepEqual(picked.faces.map(({ body, start }) => [body, start]), [['a', 0], ['c', 1]], 'triangle ranges follow the triangles kept');
  assert.deepEqual([...picked.triangles], [0, 1, 2, 6, 7, 8], 'the hidden body has no triangle a ray can meet');
  assert.deepEqual(picked.edges.map(({ body }) => body), ['a', 'c']);
  assert.equal(pickableMesh(mesh, new Set(['b'])), picked, 'the same answer for the same mesh and hidden set');
  assert.equal(pickableMesh(mesh, new Set(ids)), null, 'every body hidden: nothing to pick');
  assert.equal(mesh.faces.length, 3, 'the given mesh is never changed');
});

test('record lists (edges, vertices, snaps) skip hidden bodies; records without a body are never hidden', () => {
  const records = [{ body: 'a' }, { body: 'b' }, { origin: true }, { body: null }];
  assert.equal(pickableRecords(records, new Set()), records);
  assert.equal(pickableRecords(records, new Set(['c'])), records);
  assert.deepEqual(pickableRecords(records, new Set(['b'])), [{ body: 'a' }, { origin: true }, { body: null }]);
  assert.equal(bodyPickable(new Set(['b']), 'b'), false);
  assert.equal(bodyPickable(new Set(['b']), 'a'), true);
  assert.equal(bodyPickable(new Set(['b']), undefined), true);
  assert.equal(bodyPickable(null, 'b'), true);
});

test('a selection keeps nothing of a hidden body: not the body, nor its faces, edges or vertices', () => {
  const face = faceKey({ body: 'b.1', index: 2, center: [1, 2, 3] });
  const edge = edgeKey('b.1', [0, 0, 0], [1, 0, 0], [2, 0, 0]);
  const vertex = vertexKey('b.1', [0, 0, 0]);
  assert.equal(keyBody(face), 'b.1');
  assert.equal(keyBody(edge), 'b.1');
  assert.equal(keyBody(vertex), 'b.1');
  assert.equal(keyBody(null), null);
  const kept = { faces: [faceKey({ body: 'a', index: 0, center: [0, 0, 0] })], edges: [edgeKey('a', [0, 0, 0], [1, 0, 0], [2, 0, 0])], vertices: [vertexKey('a', [1, 1, 1])] };
  const selection = { bodies: ['a', 'b.1'], faces: [...kept.faces, face], edges: [...kept.edges, edge], vertices: [vertex, ...kept.vertices] };
  assert.deepEqual(pickableSelection(selection, new Set(['b.1'])), { bodies: ['a'], ...kept });
  assert.equal(pickableSelection(selection, new Set()), selection, 'nothing hidden: the same selection');
  const untouched = pickableSelection(selection, new Set(['c']));
  assert.equal(untouched.faces, selection.faces, 'a list that loses nothing is the same list');
  assert.deepEqual(pickableSelection({ faces: [face] }, new Set(['b.1'])), { faces: [] }, 'missing kinds stay missing');
});
