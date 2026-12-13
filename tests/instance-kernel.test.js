// Instances in the engine (instance-kernel.js; docs/INSTANCES.md, A1): an instance step places a definition's bodies again; every
// later edit of the definition reaches each instance, where it is; moves of the definition or of an instance move only that one;
// steps that would change an instance, or remove or split a definition, are refused; Make Independent and Make Definition; step
// reuse, checkpoints and the geometry cache give what a cold rebuild gives.
import assert from 'node:assert/strict';
import { before, test } from 'node:test';
import { readFile } from 'node:fs/promises';
import { createDocumentEvaluator, evaluateDocument, initializeKernel, stepKey } from '../src/kernel.js';
import { resolveFeatures } from '../src/document.js';
import { readExactBodies, writeExactBodies } from '../src/brep-transfer.js';
import { checkpointOf, entryOf } from '../src/geometry-cache.js';
import { faceCenterRef, faceRefOf } from '../src/move-pick.js';
import { deletionImpact } from '../src/timeline.js';

before(async () => initializeKernel({ wasmBinary: await readFile(new URL(import.meta.resolve('replicad-opencascadejs/wasm'))) }));

const run = (features) => evaluateDocument(resolveFeatures(features));
const box = (id = 'f1', u = 0, rest = {}) => ({ id, type: 'box', operation: 'new', placement: { origin: 'XY' }, u, v: 0, length: 30, width: 20, height: 10, ...rest });
const hole = (id, u, v = 10, rest = {}) => ({ id, type: 'cylinder', operation: 'cut', placement: { origin: 'XY' }, u, v, diameter: 6, height: 30, ...rest });
const place = (id, bodies, t, r = [0, 0, 0], pivot = [0, 0, 0]) => ({ id, type: 'instance', of: 'component-1', bodies, transform: { t, r, pivot } });
const move = (id, bodies, t, rest = {}) => ({ id, type: 'move', bodies, t, r: [0, 0, 0], pivot: [0, 0, 0], ...rest });
const volume = (mesh, id) => mesh.bodies.find((body) => body.id === id)?.volume;
const bounds = (mesh, id) => {
  const faces = mesh.faces.filter((face) => face.body === id);
  return { min: [0, 1, 2].map((i) => Math.min(...faces.map((f) => f.bounds.min[i]))), max: [0, 1, 2].map((i) => Math.max(...faces.map((f) => f.bounds.max[i]))) };
};
const near = (a, b, tolerance, label) => {
  if (Array.isArray(a)) { assert.equal(a.length, b.length, label); a.forEach((v, i) => near(v, b[i], tolerance, `${label}[${i}]`)); return; }
  assert.ok(Math.abs(a - b) <= tolerance, `${label}: ${a} vs ${b}`);
};
const shifted = (box3, by) => ({ min: box3.min.map((v, i) => v + by[i]), max: box3.max.map((v, i) => v + by[i]) });
const failureOf = (features) => { try { run(features); } catch (error) { return error; } assert.fail('expected the build to fail'); };

test('an instance is its definition placed again; a later edit of the definition reaches it, where it is', () => {
  const placed = run([box(), place('f2', ['f1'], [50, 0, 0])]);
  assert.deepEqual(placed.instances, [{ body: 'f2:f1', of: 'f1', step: 'f2', place: { t: [50, 0, 0], r: [0, 0, 0], pivot: [0, 0, 0] } }]);
  near(volume(placed, 'f2:f1'), 6000, 1e-6, 'volume');
  near([bounds(placed, 'f2:f1').min, bounds(placed, 'f2:f1').max].flat(), [50, 0, 0, 80, 20, 10], 1e-6, 'placed 50 mm along X');
  // Each face is named as a copy placed by the step: never as the definition's face.
  const names = placed.faces.filter((face) => face.body === 'f2:f1').map((face) => face.name.faces.flat()).flat();
  assert.ok(names.length && names.every((name) => name.startsWith('f2:copy#f1:')), names.join(' '));
  // A hole cut into the definition after the instance step is in the instance too, at the same place on it.
  const edited = run([box(), place('f2', ['f1'], [50, 0, 0]), hole('f3', 15)]);
  near(volume(edited, 'f2:f1'), volume(edited, 'f1'), 1e-6, 'the instance has the hole');
  assert.ok(volume(edited, 'f1') < 6000 - 100);
  const holeFace = (id) => edited.faces.find((face) => face.body === id && face.surface === 'CYLINDRE');
  near(holeFace('f2:f1').center, holeFace('f1').center.map((v, i) => v + [50, 0, 0][i]), 1e-6, 'hole centre');
  // An edit before the instance step reaches it too, as a copy's would.
  const earlier = run([box('f1', 0, { length: 40 }), place('f2', ['f1'], [50, 0, 0])]);
  near(volume(earlier, 'f2:f1'), 8000, 1e-6, 'edited before');
});

test('a turned placement, several definition bodies, and a fillet on the definition', () => {
  const features = [box(), box('f2', 40), place('f3', ['f1', 'f2'], [0, 80, 0], [0, 0, 90], [10, 10, 0]), hole('f4', 10), hole('f5', 55)];
  const mesh = run(features);
  assert.deepEqual(mesh.instances.map((item) => [item.body, item.of]), [['f3:f1', 'f1'], ['f3:f2', 'f2']]);
  near(volume(mesh, 'f3:f1'), volume(mesh, 'f1'), 1e-6, 'first body');
  near(volume(mesh, 'f3:f2'), volume(mesh, 'f2'), 1e-6, 'second body');
  const vertical = run([box()]).edges.filter((edge) => edge.a[2] !== edge.b[2]).map(({ a, m, b, d }) => ({ a, m, b, d }));
  const rounded = run([box(), place('f3', ['f1'], [0, 80, 0], [0, 0, 90], [10, 10, 0]), { id: 'f4', type: 'round', body: 'f1', kind: 'fillet', size: 2, edges: vertical }]);
  near(volume(rounded, 'f3:f1'), volume(rounded, 'f1'), 1e-6, 'the fillet reaches the instance');
  assert.equal(rounded.faces.filter((face) => face.body === 'f3:f1').length, rounded.faces.filter((face) => face.body === 'f1').length);
});

test('moving the definition leaves its instances where they are; moving an instance moves only it, and it keeps following', () => {
  const base = [box(), place('f2', ['f1'], [50, 0, 0])];
  const before = bounds(run(base), 'f2:f1');
  const movedDefinition = run([...base, move('f3', ['f1'], [0, 100, 0]), hole('f4', 15, 110)]);
  assert.deepEqual(bounds(movedDefinition, 'f2:f1'), before, 'the instance stayed');
  near(volume(movedDefinition, 'f2:f1'), volume(movedDefinition, 'f1'), 1e-6, 'and got the hole cut into the moved definition');
  const rotated = run([...base, move('f3', ['f1'], [5, 0, 0], { r: [0, 0, 30], pivot: [15, 10, 0] }), hole('f4', 20, 18)]);
  const instance = bounds(rotated, 'f2:f1');
  near([instance.min, instance.max].flat(), [before.min, before.max].flat(), 1e-6, 'unmoved by a turned definition');
  near(volume(rotated, 'f2:f1'), volume(rotated, 'f1'), 1e-6, 'edit after a turn');
  // The instance moved: it alone moves, and a later edit of the definition reaches it at its new place.
  const movedInstance = run([...base, move('f3', ['f2:f1'], [0, 0, 40]), hole('f4', 15)]);
  near([bounds(movedInstance, 'f2:f1').min, bounds(movedInstance, 'f2:f1').max].flat(), [shifted(before, [0, 0, 40]).min, shifted(before, [0, 0, 40]).max].flat(), 1e-6, 'moved up');
  near([bounds(movedInstance, 'f1').min, bounds(movedInstance, 'f1').max].flat(), [0, 0, 0, 30, 20, 10], 1e-6, 'the definition stayed');
  near(volume(movedInstance, 'f2:f1'), volume(movedInstance, 'f1'), 1e-6, 'followed after its move');
  assert.deepEqual(movedInstance.instances[0].place, { t: [50, 0, 40], r: [0, 0, 0], pivot: [0, 0, 0] });
  // Both moved together: still the same relative placement.
  const both = run([...base, move('f3', ['f1', 'f2:f1'], [0, 0, 7], { r: [0, 0, 45], pivot: [3, 4, 0] }), hole('f4', 15)]);
  near(volume(both, 'f2:f1'), volume(both, 'f1'), 1e-6, 'both moved, still following');
});

test('Move with Create Copy and Paste New leave a copy of an instance independent', () => {
  const features = [box(), place('f2', ['f1'], [50, 0, 0]), move('f3', ['f2:f1'], [0, 40, 0], { copy: true }), hole('f4', 15)];
  const mesh = run(features);
  assert.deepEqual(mesh.instances.map((item) => [item.body, item.of, item.step]), [['f2:f1', 'f1', 'f2']]);
  near(volume(mesh, 'f2:f1'), volume(mesh, 'f1'), 1e-6, 'the source instance still follows');
  near(volume(mesh, 'f3:copy:f2:f1'), 6000, 1e-6, 'the independent copy keeps its geometry');
  assert.ok(volume(mesh, 'f1') < 6000);
  const names = mesh.faces.filter((face) => face.body === 'f3:copy:f2:f1').map((face) => face.name.faces.flat()).flat();
  assert.ok(names.length && names.every((name) => name.startsWith('f3:copy#')) && !names.includes('f3:copy#f4:side'), names.join(' '));
  // A Move copy of the definition stays an ordinary copy (decision 2): it does not follow.
  const copied = run([box(), move('f2', ['f1'], [0, 40, 0], { copy: true }), place('f3', ['f1'], [50, 0, 0]), hole('f4', 15)]);
  assert.deepEqual(copied.instances.map((item) => item.body), ['f3:f1']);
  near(volume(copied, 'f2:copy:f1'), 6000, 1e-6, 'the plain copy kept its shape');
});

test('steps that would change an instance are refused; Booleans never reach one', () => {
  const base = [box(), place('f2', ['f1'], [50, 0, 0])];
  const edges = run(base).edges.filter((edge) => edge.body === 'f2:f1' && edge.a[2] !== edge.b[2]).map(({ a, m, b, d }) => ({ a, m, b, d }));
  const fillet = failureOf([...base, { id: 'f3', type: 'round', body: 'f2:f1', kind: 'fillet', size: 2, edges }]);
  assert.match(fillet.message, /Body f2:f1 is an instance: this step cannot change it/);
  assert.equal(fillet.featureId, 'f3');
  const combine = failureOf([...base, box('f3', 100), { id: 'f4', type: 'combine', target: 'f3', tools: ['f2:f1'], operation: 'join', keep: false }]);
  assert.match(combine.message, /is an instance/);
  // A cut placed only on the instance removes nothing: the instance is not one of its bodies.
  const cut = failureOf([...base, hole('f3', 65)]);
  assert.match(cut.message, /does not remove material/);
  // A Join placed only on the instance finds no body to join: the instance is never one.
  assert.match(failureOf([...base, { id: 'f3', type: 'box', operation: 'join', placement: { origin: 'XY' }, u: 70, v: 15, length: 20, width: 10, height: 30 }]).message, /touch or overlap an existing body/);
  // An instance of an instance is refused: place the definition.
  assert.match(failureOf([...base, place('f3', ['f2:f1'], [0, 50, 0])]).message, /is itself an instance/);
  assert.match(failureOf([box(), place('f2', ['f9'], [0, 50, 0])]).message, /Body f9 no longer exists/);
});

test('removing or splitting a definition fails at that step; removing an instance is fine', () => {
  const base = [box(), place('f2', ['f1'], [50, 0, 0])];
  const removed = failureOf([...base, { id: 'f3', type: 'remove', bodies: ['f1'] }]);
  assert.match(removed.message, /removes body f1, the definition of instance f2:f1\. Make an instance the definition first/);
  assert.equal(removed.featureId, 'f3');
  const split = failureOf([...base, { id: 'f3', type: 'box', operation: 'cut', placement: { origin: 'XY' }, u: 10, v: -5, length: 4, width: 40, height: 30 }]);
  assert.match(split.message, /splits body f1, the definition of f2:f1/);
  const consumed = failureOf([...base, box('f3', 20), { id: 'f4', type: 'combine', target: 'f3', tools: ['f1'], operation: 'join', keep: false }]);
  assert.match(consumed.message, /removes body f1/);
  const gone = run([...base, { id: 'f3', type: 'remove', bodies: ['f2:f1'] }]);
  assert.equal(gone.instances, undefined);
  assert.deepEqual(gone.bodies.map((body) => body.id), ['f1']);
});

test('Make Independent: the body stays as it is, keeps its id and names, stops following, and may be edited', () => {
  const base = [box(), place('f2', ['f1'], [50, 0, 0]), hole('f3', 15)];
  const before = run(base);
  const independent = run([...base, { id: 'f4', type: 'make-independent', bodies: ['f2:f1'] }, hole('f5', 5, 5)]);
  assert.equal(independent.instances, undefined);
  near(volume(independent, 'f2:f1'), volume(before, 'f2:f1'), 1e-9, 'kept the first hole only');
  assert.ok(volume(independent, 'f1') < volume(independent, 'f2:f1'));
  assert.deepEqual(independent.faces.filter((f) => f.body === 'f2:f1').map((f) => f.name), before.faces.filter((f) => f.body === 'f2:f1').map((f) => f.name));
  const edges = independent.edges.filter((edge) => edge.body === 'f2:f1' && edge.a[2] !== edge.b[2] && !edge.circle).map(({ a, m, b, d }) => ({ a, m, b, d }));
  const rounded = run([...base, { id: 'f4', type: 'make-independent', bodies: ['f2:f1'] }, { id: 'f5', type: 'round', body: 'f2:f1', kind: 'fillet', size: 1, edges }]);
  assert.ok(volume(rounded, 'f2:f1') < volume(before, 'f2:f1'));
  assert.match(failureOf([box(), { id: 'f2', type: 'make-independent', bodies: ['f1'] }]).message, /Body f1 is not an instance/);
});

test('Make Definition: an instance takes over its definition; the others follow it, nothing moves, the old one may go', () => {
  const base = [box(), place('f2', ['f1'], [50, 0, 0]), place('f3', ['f1'], [0, 50, 0], [0, 0, 90], [15, 10, 0])];
  const before = run(base);
  const features = [...base, { id: 'f4', type: 'instance-definition', bodies: ['f2:f1'] }, { id: 'f5', type: 'remove', bodies: ['f1'] }, hole('f6', 65)];
  const after = run(features);
  assert.deepEqual(after.instances.map((item) => [item.body, item.of]), [['f3:f1', 'f2:f1']]);
  near([bounds(after, 'f3:f1').min, bounds(after, 'f3:f1').max].flat(), [bounds(before, 'f3:f1').min, bounds(before, 'f3:f1').max].flat(), 1e-6, 'f3:f1 stayed');
  near(volume(after, 'f3:f1'), volume(after, 'f2:f1'), 1e-6, 'and follows the new definition');
  assert.ok(volume(after, 'f2:f1') < 6000 - 100);
});

test('step reuse, a preview, checkpoints and the geometry cache give what a cold rebuild gives', async () => {
  const features = [box(), box('f2', 40), place('f3', ['f1'], [0, 50, 0], [0, 0, 30], [15, 10, 0]), place('f4', ['f2'], [0, 60, 0]), hole('f5', 15), move('f6', ['f4:f2'], [0, 0, 20]), hole('f7', 55)];
  const evaluator = createDocumentEvaluator();
  assert.deepStrictEqual(evaluator.evaluate(resolveFeatures(features), { accepted: true }), run(features));
  // An edit of an early step, a preview and its Apply.
  const edited = features.map((feature) => (feature.id === 'f2' ? box('f2', 40, { width: 25 }) : feature));
  assert.deepStrictEqual(evaluator.evaluate(resolveFeatures(edited), { accepted: true }), run(edited));
  const longer = [...edited, hole('f8', 45, 5)];
  evaluator.evaluate(resolveFeatures(longer), { preview: true, session: { id: 's1', before: 'f8' } });
  assert.deepStrictEqual(evaluator.evaluate(resolveFeatures(longer), { accepted: true }), run(longer));
  assert.deepStrictEqual(evaluator.evaluate(resolveFeatures(features), { accepted: true }), run(features));
  evaluator.dispose();
  // An entry of the geometry cache read back, then the next step.
  const writer = createDocumentEvaluator();
  writer.evaluate(resolveFeatures(features), { accepted: true });
  const source = writer.cacheSource(resolveFeatures(features));
  const brep = { write: writeExactBodies, read: readExactBodies };
  let entry;
  try { entry = structuredClone(await entryOf(source, { engine: 'test', brep, pause: async () => {} })); } finally { source.release(); writer.dispose(); }
  assert.equal(entry.keys.length, features.map(stepKey).length);
  const reader = createDocumentEvaluator();
  reader.seedCheckpoint(checkpointOf(entry, brep));
  assert.deepStrictEqual(reader.evaluate(resolveFeatures(features), { accepted: true }), run(features));
  assert.deepStrictEqual(reader.evaluate(resolveFeatures(longer), { accepted: true }), run(longer));
  reader.dispose();
});

test('a document without instance steps has no instance report', () => {
  const mesh = run([box(), move('f2', ['f1'], [0, 40, 0], { copy: true })]);
  assert.equal('instances' in mesh, false);
});

test('a joint moves an instance and leaves its definition; the instance keeps following; deleting the instance step takes its users', () => {
  const base = [box(), box('f2', 100, { length: 20 }), place('f3', ['f1'], [50, 0, 0])];
  const mesh = run(base);
  const snap = (body, center) => { const face = mesh.faces.find((item) => item.body === body && item.center && item.center.every((v, i) => Math.abs(v - center[i]) < 1e-6)); assert.ok(face, `${body} face at ${center}`); return { kind: 'snap', point: faceCenterRef(mesh, face), axis: faceRefOf(mesh, face) }; };
  const joint = { id: 'f4', type: 'joint', motion: 'rigid', components: ['component-2', 'component-3'], bodies: ['f3:f1', 'f2'], bodies1: ['f3:f1'], origin1: snap('f3:f1', [65, 10, 0]), origin2: snap('f2', [110, 10, 10]) };
  const joined = run([...base, joint, hole('f5', 15)]);
  const b = bounds(joined, 'f3:f1');
  near([b.min[2], b.max[2]], [10, 20], 1e-6, 'the instance stands on the other body');
  near([bounds(joined, 'f1').min, bounds(joined, 'f1').max].flat(), [0, 0, 0, 30, 20, 10], 1e-6, 'the definition stayed');
  near(volume(joined, 'f3:f1'), volume(joined, 'f1'), 1e-6, 'and the instance has the hole cut into the definition after the joint');
  // Deleting the instance step takes the steps that use its bodies (the joint, and the cut after it that the joint's motion feeds).
  const features = [...base, joint, hole('f5', 15)];
  assert.deepEqual(deletionImpact(features, 2).dependents.map((item) => item.feature.id), ['f4', 'f5']);
  assert.deepEqual(deletionImpact([...base, hole('f5', 15)], 2).dependents, [], 'a step on the definition alone does not depend on it');
});

test('a Bodies pattern of a definition makes ordinary copies; of an instance it is refused', () => {
  const base = [box(), place('f2', ['f1'], [50, 0, 0])];
  const row = (objects) => ({ id: 'f3', type: 'pattern', kind: 'rectangular', objectType: 'bodies', objects, directions: [{ reference: { origin: 'Y' }, count: 2, spacing: 40 }] });
  const copies = run([...base, row(['f1']), hole('f4', 15)]);
  assert.deepEqual(copies.instances.map((item) => item.body), ['f2:f1'], 'the pattern copy is no instance');
  const copy = copies.bodies.find((body) => body.id.startsWith('f3:'));
  near(copy.volume, 6000, 1e-6, 'and does not follow the later hole');
  near(volume(copies, 'f2:f1'), volume(copies, 'f1'), 1e-6, 'the instance does');
  assert.match(failureOf([...base, row(['f2:f1'])]).message, /Body f2:f1 is an instance/);
});

test('a reference picked on an instance means that instance and survives an edit of the definition', () => {
  // A rigid joint stands the instance on another body by the centre of its bottom face; the definition then gets taller.
  const tall = (height) => [box('f1', 0, { height }), box('f2', 100, { length: 20 }), place('f3', ['f1'], [50, 0, 0])];
  const mesh = run(tall(10));
  const snap = (body, center) => { const face = mesh.faces.find((item) => item.body === body && item.center && item.center.every((v, i) => Math.abs(v - center[i]) < 1e-6)); assert.ok(face, `${body} face at ${center}`); return { kind: 'snap', point: faceCenterRef(mesh, face), axis: faceRefOf(mesh, face) }; };
  const joint = { id: 'f4', type: 'joint', motion: 'rigid', components: ['component-2', 'component-3'], bodies: ['f3:f1', 'f2'], bodies1: ['f3:f1'], origin1: snap('f3:f1', [65, 10, 0]), origin2: snap('f2', [110, 10, 10]) };
  const edited = run([...tall(16), joint]);
  const b = bounds(edited, 'f3:f1');
  near([b.min[2], b.max[2]], [10, 26], 1e-6, 'the taller instance still stands on the other body by its bottom face');
  near([bounds(edited, 'f1').min, bounds(edited, 'f1').max].flat(), [0, 0, 0, 30, 20, 16], 1e-6, 'the definition stayed where it was');
});
