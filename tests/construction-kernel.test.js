import assert from 'node:assert/strict';
import { before, test } from 'node:test';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { initializeKernel, evaluateDocument } from '../src/kernel.js';
import { resolveFeatures } from '../src/document.js';
import { createEditor } from '../src/editor.js';
import { frameOf } from '../src/frames.js';
import { boxEdges } from '../src/construction.js';

// Construction planes against the real OCCT kernel: they are never bodies, and primitives built on
// offset and angled planes are exact solids in the right place.
before(async () => initializeKernel({ wasmBinary: await readFile(fileURLToPath(import.meta.resolve('replicad-opencascadejs/wasm'))) }));

const plane = (id, method, rest) => ({ id, type: 'plane', method, ...rest });
const offset = (id, support, distance) => plane(id, 'offset', { support, distance });
const box = (id, rest = {}) => ({ id, type: 'box', operation: 'new', placement: { origin: 'XY' }, u: 0, v: 0, length: 10, width: 8, height: 6, ...rest });
const cylinder = (id, rest = {}) => ({ id, type: 'cylinder', operation: 'new', placement: { origin: 'XY' }, u: 0, v: 0, diameter: 10, height: 12, ...rest });
const run = (features) => evaluateDocument(resolveFeatures(features));
const extent = (mesh) => [0, 1, 2].map((axis) => {
  const values = mesh.vertices.filter((_, index) => index % 3 === axis);
  return [Math.min(...values), Math.max(...values)];
});
const near = (actual, expected, tolerance = 1e-6) => assert.ok(Math.abs(actual - expected) <= tolerance * Math.max(1, Math.abs(expected)), `${actual} vs ${expected}`);
const real = { evaluate: async (resolved) => evaluateDocument(resolved), cancel() {} };

test('a document of only construction planes evaluates to no mesh and no phantom body', () => {
  assert.equal(run([offset('f1', { origin: 'XY' }, 5)]), null);
  assert.equal(run([offset('f1', { origin: 'XY' }, 5), plane('f2', 'angle', { axis: { axis: 'x' }, angle: 30 }), plane('f3', 'midplane', { a: { origin: 'XY' }, b: { construction: 'f1' } })]), null);
});

test('planes among bodies add no body, no volume and no faces', () => {
  const plain = run([box('f1')]);
  const withPlanes = run([offset('f0', { origin: 'XY' }, 3), box('f1'), plane('f2', 'angle', { axis: { axis: 'x' }, angle: 20 }), offset('f3', { face: { feature: 'f1', normal: '+z' } }, 4)]);
  assert.deepEqual(withPlanes.bodies.map(({ id }) => id), ['f1']);
  near(withPlanes.volume, plain.volume);
  assert.equal(withPlanes.faces.length, plain.faces.length);
  assert.equal(withPlanes.triangles.length, plain.triangles.length);
});

test('a box on an offset plane is the exact solid, lifted by the signed distance', () => {
  for (const distance of [12, -4, 0]) {
    const mesh = run([offset('f1', { origin: 'XY' }, distance), box('f2', { placement: { construction: 'f1' } })]);
    near(mesh.volume, 480, 1e-9);
    const [, , z] = extent(mesh);
    near(z[0], distance, 1e-9);
    near(z[1], distance + 6, 1e-9);
    assert.deepEqual(mesh.bodies.map(({ id }) => id), ['f2']);
  }
});

test('a box and a cylinder on a 30 degree plane keep their exact volume and tilt', () => {
  const tilted = plane('f1', 'angle', { axis: { axis: 'x' }, angle: 30 });
  // Normal (0, -1/2, cos30); the sketch Y axis is world Z projected into the plane: (0, cos30, 1/2).
  const c = Math.cos(Math.PI / 6);
  const boxMesh = run([tilted, box('f2', { placement: { construction: 'f1' } })]);
  near(boxMesh.volume, 480, 1e-9);
  const [x, y, z] = extent(boxMesh);
  [[x, 0, 10], [y, -3, 8 * c], [z, 0, 4 + 6 * c]].forEach(([range, low, high]) => { near(range[0], low, 1e-6); near(range[1], high, 1e-6); });
  const cylinderMesh = run([tilted, cylinder('f2', { placement: { construction: 'f1' } })]);
  near(cylinderMesh.volume, Math.PI * 25 * 12, 5e-3);
  const [cx, cy, cz] = extent(cylinderMesh);
  near(cx[0], -5, 1e-2);
  near(cx[1], 5, 1e-2);
  near(cz[0], -2.5, 1e-2);
  near(cz[1], 12 * c + 2.5, 1e-2);
  assert.ok(cy[0] < -5.9 && cy[1] > 4, 'the cylinder leans toward -Y');
});

test('a body edit moves the plane built on its face and the body built on that plane', () => {
  const doc = (height) => [box('f1', { height }), offset('f2', { face: { feature: 'f1', normal: '+z' } }, 5), box('f3', { placement: { construction: 'f2' }, length: 2, width: 2, height: 3, operation: 'new' })];
  const lowZ = (mesh, id) => {
    const faces = mesh.faces.filter((face) => face.body === id);
    return Math.min(...faces.map((face) => face.bounds.min[2]));
  };
  near(lowZ(run(doc(6)), 'f3'), 11);
  near(lowZ(run(doc(20)), 'f3'), 25);
});

test('small angled supports keep their analytic faces and symbolic edges', () => {
  for (const angle of [0.1, 0.001]) {
    const resolved = resolveFeatures([plane('f1', 'angle', { axis: { axis: 'x' }, angle }), box('f2', { placement: { construction: 'f1' } })]);
    assert.ok(resolved[0].plane.right, `${angle} degrees is not world-aligned`);
    near(frameOf(resolved[0].plane).normal[1], -Math.sin(angle * Math.PI / 180), 1e-9);
    assert.equal(boxEdges(resolved[1]).length, 12, `${angle} degree box retains all symbolic edges`);
    const mesh = evaluateDocument(resolved);
    const top = mesh.faces.find((face) => face.ref?.feature === 'f2' && face.ref.normal === '+n');
    assert.ok(top?.plane.right, `${angle} degree top face keeps its free frame and source reference`);
    const n = frameOf(top.plane).normal;
    // Pickable mesh faces are reconstructed from tessellation normals, not exact analytic axes.
    near(n[1], -Math.sin(angle * Math.PI / 180), 1e-6);
    near(n[2], Math.cos(angle * Math.PI / 180), 1e-6);
  }
});

test('midplane, two-edge, three-point and perpendicular planes carry real bodies', () => {
  const base = box('f1', { length: 40, width: 30, height: 20 });
  const cases = [
    plane('f2', 'midplane', { a: { face: { feature: 'f1', normal: '-x' } }, b: { face: { feature: 'f1', normal: '+x' } } }),
    plane('f2', 'twoEdges', { a: { edge: { feature: 'f1', faces: ['+z', '-y'] } }, b: { edge: { feature: 'f1', faces: ['+z', '+y'] } } }),
    plane('f2', 'threePoints', { points: [{ vertex: { feature: 'f1', faces: ['-x', '-y', '+z'] } }, { vertex: { feature: 'f1', faces: ['+x', '-y', '+z'] } }, { vertex: { feature: 'f1', faces: ['+x', '+y', '-z'] } }] }),
    plane('f2', 'perpendicular', { support: { face: { feature: 'f1', normal: '+z' } }, axis: { edge: { feature: 'f1', faces: ['+z', '+y'] } } }),
  ];
  for (const feature of cases) {
    const mesh = run([base, feature, box('f3', { placement: { construction: 'f2' }, u: -2, v: -2, length: 4, width: 4, height: 4 })]);
    near(mesh.volume, 24000 + 64, 1e-6);
    assert.deepEqual(mesh.bodies.map(({ id }) => id), ['f1', 'f3'], feature.method);
  }
});

test('a cylinder wall tangent plane and an along-path plane host bodies at the right place', () => {
  const tangent = run([cylinder('f1', { u: 10, v: 5, diameter: 20, height: 30 }), plane('f2', 'tangent', { cylinder: { feature: 'f1' }, angle: 0 }), box('f3', { placement: { construction: 'f2' }, u: -2, v: -2, length: 4, width: 4, height: 4 })]);
  const f3 = tangent.faces.filter((face) => face.body === 'f3');
  near(Math.min(...f3.map((face) => face.bounds.min[0])), 20, 1e-9);
  const along = run([box('f1', { length: 40, width: 30, height: 20 }), plane('f2', 'path', { path: { edge: { feature: 'f1', faces: ['-y', '-z'] } }, position: 25 }), cylinder('f3', { placement: { construction: 'f2' }, diameter: 6, height: 5 })]);
  const cyl = along.faces.filter((face) => face.body === 'f3');
  near(Math.min(...cyl.map((face) => face.bounds.min[0])), 10, 1e-9);
});

test('editor: a plane is one undo step, plane-only documents have no bodies, previews never touch the mesh', async () => {
  const editor = createEditor(real);
  assert.equal(editor.begin({ type: 'plane', method: 'offset', support: { origin: 'XY' }, distance: 10 }), true);
  assert.equal(editor.state.draft.id, 'f1');
  assert.equal(await editor.preview({ ...editor.state.draft, distance: 25 }), true);
  assert.equal(editor.state.previewMesh, null);
  assert.deepEqual(editor.state.previewFeature.plane, { axis: 'z', sign: 1, offset: 25 });
  assert.equal(editor.state.mesh, null);
  assert.equal(await editor.apply({ ...editor.state.draft, distance: 25 }), true);
  assert.equal(editor.state.features.length, 1);
  assert.equal(editor.state.mesh, null, 'a plane-only document has no mesh');
  assert.equal(editor.state.canUndo, true);
  await editor.undo();
  assert.deepEqual(editor.state.features, []);
  assert.equal(editor.state.canUndo, false);
  await editor.redo();
  assert.equal(editor.state.features[0].distance, 25);
});

test('editor: a plane edit that breaks a dependent is refused atomically, forward and cyclic references too', async () => {
  const editor = createEditor(real);
  const add = async (seed) => { assert.equal(editor.begin(seed), true); return editor.apply(editor.state.draft); };
  assert.equal(await add(box('x', { length: 40, width: 30, height: 20 })), true);
  assert.equal(await add({ type: 'plane', method: 'offset', support: { face: { feature: 'f1', normal: '+z' } }, distance: 5 }), true);
  assert.equal(await add({ type: 'plane', method: 'midplane', a: { origin: 'XY' }, b: { construction: 'f2' } }), true);
  assert.equal(await add(box('x', { placement: { construction: 'f3' }, length: 5, width: 5, height: 5 })), true);
  const history = JSON.stringify(editor.state.features);
  const volume = editor.state.mesh.volume;
  // Re-edit plane 2 so it reads the later plane 3 (forward) and itself (cycle).
  for (const support of [{ construction: 'f3' }, { construction: 'f2' }, { construction: 'f9' }]) {
    assert.equal(editor.begin(null, 1), true);
    assert.equal(await editor.apply({ ...editor.state.draft, support }), false);
    assert.match(editor.state.error, /later|circular|no longer exists/);
    assert.equal(JSON.stringify(editor.state.features), history, 'history is unchanged');
    assert.equal(editor.state.mesh.volume, volume);
    editor.cancel();
  }
  // A good edit moves everything downstream in one step.
  assert.equal(editor.begin(null, 1), true);
  assert.equal(await editor.apply({ ...editor.state.draft, distance: 20 }), true);
  assert.equal(editor.state.features.length, 4);
  assert.equal(editor.state.canUndo, true);
  const faces = editor.state.mesh.faces.filter((face) => face.body === 'f4');
  near(Math.min(...faces.map((face) => face.bounds.min[2])), 20, 1e-9); // plane 3 is midway between z = 0 and the plane at z = 40
  await editor.undo();
  assert.equal(editor.state.features[1].distance, 5);
});

test('a plane edit that strands a downstream Join keeps its recipe and can be undone', async () => {
  const editor = createEditor(real);
  for (const seed of [box('x'), offset('x', { face: { feature: 'f1', normal: '+z' } }, 0), box('x', { placement: { construction: 'f2' }, operation: 'join', length: 4, width: 4, height: 5 })]) {
    assert.equal(editor.begin(seed), true);
    assert.equal(await editor.apply(editor.state.draft), true);
  }
  const accepted = editor.state;
  assert.equal(editor.begin(null, 1), true);
  const changed = { ...editor.state.draft, distance: 10 };
  assert.equal(await editor.preview(changed), true);
  editor.cancel();
  assert.deepEqual(editor.state.features, accepted.features);
  assert.equal(editor.state.mesh, accepted.mesh);
  editor.begin(null, 1);
  assert.equal(await editor.apply(changed), true);
  assert.equal(editor.state.featureStates[2].status, 'error');
  assert.match(editor.state.featureStates[2].error, /touch|join/i);
  assert.equal(await editor.undo(), true);
  assert.deepEqual(editor.state.features, accepted.features);
  assert.equal(editor.state.featureStates[2].status, 'active');
});

test('cancelled dependent-plane preview cannot replace a newer plane-only session', async () => {
  let release;
  let hold = false;
  const kernel = {
    evaluate(resolved) {
      const mesh = evaluateDocument(resolved);
      if (hold) { hold = false; return new Promise((resolve) => { release = () => resolve(mesh); }); }
      return Promise.resolve(mesh);
    },
    cancel() {}, // Deliver the obsolete real result anyway, to exercise revision fencing.
  };
  const editor = createEditor(kernel);
  for (const seed of [offset('x', { origin: 'XY' }, 10), box('x', { placement: { construction: 'f1' } })]) {
    editor.begin(seed);
    assert.equal(await editor.apply(editor.state.draft), true);
  }
  const acceptedMesh = editor.state.mesh;
  editor.begin(null, 0);
  hold = true;
  const old = editor.preview({ ...editor.state.draft, distance: 40 });
  assert.equal(editor.state.previewPending, true);
  editor.cancel();
  editor.begin(offset('x', { origin: 'XY' }, -5));
  assert.equal(await editor.preview(editor.state.draft), true);
  const fresh = editor.state.previewFeature;
  release();
  assert.equal(await old, false);
  assert.deepEqual(editor.state.previewFeature, fresh);
  assert.equal(editor.state.mesh, acceptedMesh);
  assert.equal(editor.state.previewMesh, acceptedMesh, 'the terminal plane retains accepted geometry even after a stale dependent replay');
  assert.equal(await editor.apply(editor.state.draft), true);
  assert.equal(editor.state.features.at(-1).distance, -5);
});

test('mesh faces and edges say whether their body was moved or edited', () => {
  const mesh = run([box('f1')]);
  assert.ok(mesh.faces.every((face) => face.moved === false));
  assert.ok(mesh.edges.every((edge) => edge.moved === false));
  const moved = run([box('f1'), { id: 'f2', type: 'move', bodies: ['f1'], t: [5, 0, 0], r: [0, 0, 0], pivot: [0, 0, 0] }]);
  assert.ok(moved.faces.every((face) => face.moved === true));
  assert.ok(moved.edges.every((edge) => edge.moved === true));
});
