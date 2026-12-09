import test from 'node:test';
import assert from 'node:assert/strict';
import { emptyAssembly } from '../src/components.js';
import { applyComponentAction, assemblyOf, bodyColorMap, componentRows, createWithBodies, defaultComponentName, descendants, featureBodyIds, featureOwners, hiddenBodySet, meshGroupColor, meshGroupColors, withAssembly } from '../src/component-model.js';
import { filterMeshBodies } from '../src/display-mesh.js';

const bodies = ['f1', 'f2', 'f3', 'f3.2'];
const build = () => {
  let { metadata } = createWithBodies({}, { name: 'Frame', bodies: ['f1'] }, bodies, 'frame');
  ({ metadata } = createWithBodies(metadata, { name: 'Bracket', parent: 'frame', bodies: ['f2'] }, bodies, 'bracket'));
  return metadata;
};

test('component creation and ownership are one metadata value', () => {
  const metadata = build();
  const rows = componentRows(assemblyOf(metadata), bodies);
  assert.deepEqual(rows.map((row) => [row.id, row.depth, row.directBodies, row.bodies]), [
    ['root', 0, ['f3', 'f3.2'], ['f1', 'f2', 'f3', 'f3.2']], ['frame', 1, ['f1'], ['f1', 'f2']], ['bracket', 2, ['f2'], ['f2']],
  ]);
  assert.equal(defaultComponentName(assemblyOf(metadata)), 'Component 3');
  assert.equal(assemblyOf(undefined).components.length, 1);
});

test('hidden ancestors hide descendants and the mesh filter drops their faces, edges and triangles', () => {
  let metadata = build();
  metadata = applyComponentAction(metadata, { type: 'visibility', component: 'frame', hidden: true }, bodies);
  const assembly = assemblyOf(metadata);
  assert.deepEqual([...hiddenBodySet(assembly, bodies)].sort(), ['f1', 'f2']);
  const rows = componentRows(assembly, bodies);
  assert.equal(rows.find((row) => row.id === 'bracket').effectiveHidden, true);
  assert.equal(rows.find((row) => row.id === 'bracket').shown, 0);
  const mesh = {
    vertices: new Float32Array(36), normals: new Float32Array(36), triangles: new Uint32Array([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]),
    faces: [{ body: 'f1', start: 0, count: 1 }, { body: 'f2', start: 1, count: 1 }, { body: 'f3', start: 2, count: 2 }],
    edges: [{ body: 'f1' }, { body: 'f3' }], bodies: [{ id: 'f1', volume: 1 }, { id: 'f2', volume: 2 }, { id: 'f3', volume: 4 }], volume: 7,
  };
  const shown = filterMeshBodies(mesh, hiddenBodySet(assembly, bodies));
  assert.deepEqual([...shown.triangles], [6, 7, 8, 9, 10, 11]);
  assert.deepEqual(shown.faces.map((face) => [face.body, face.start, face.count]), [['f3', 0, 2]]);
  assert.equal(shown.edges.length, 1);
  assert.equal(shown.volume, 4);
  assert.equal(filterMeshBodies(mesh, hiddenBodySet(assembly, bodies)), shown, 'same filter -> same object, so the viewport does not rebuild');
  assert.equal(filterMeshBodies(mesh, new Set()), mesh);
  assert.equal(filterMeshBodies(mesh, new Set(['f1', 'f2', 'f3'])), null, 'nothing visible -> no mesh');
});

test('colours follow the owning component and a multi-owner feature shows each owner', () => {
  const metadata = applyComponentAction(build(), { type: 'color', component: 'frame', color: '#112233' }, bodies);
  const assembly = assemblyOf(metadata);
  assert.equal(bodyColorMap(assembly, bodies).get('f1'), '#112233');
  assert.notEqual(bodyColorMap(assembly, bodies).get('f3'), '#112233');
  const combine = { id: 'f5', type: 'combine', target: 'f1', tools: ['f3'] };
  assert.deepEqual(featureOwners(combine, assembly, bodies).map((owner) => owner.id), ['frame', 'root']);
  assert.deepEqual(featureBodyIds({ id: 'f3', type: 'box' }, bodies), ['f3', 'f3.2']);
  assert.deepEqual([...descendants(assembly, 'frame')].sort(), ['bracket', 'frame']);
});

test('invalid actions throw and leave the metadata alone', () => {
  const metadata = build();
  assert.throws(() => applyComponentAction(metadata, { type: 'reparent', component: 'frame', parent: 'bracket' }, bodies), /cycle|contain/);
  assert.throws(() => applyComponentAction(metadata, { type: 'assign', component: 'frame', bodies: ['missing'] }, bodies));
  assert.throws(() => withAssembly({}, { version: 2 }));
});

test('mesh face group colours are stable and distinct', () => {
  assert.equal(meshGroupColor(1), meshGroupColor(1));
  const colors = new Set(Array.from({ length: 40 }, (_, index) => meshGroupColor(index + 1)));
  assert.equal(colors.size, 40);
  assert.ok([...colors].every((color) => /^#[0-9a-f]{6}$/.test(color)));
  const map = meshGroupColors({ faces: [{ body: 'm', kind: 'mesh', meshGroup: 2 }, { body: 'm', kind: 'mesh', meshGroup: 3 }, { body: 's' }] });
  assert.deepEqual([...map.keys()], ['m|2', 'm|3']);
});
