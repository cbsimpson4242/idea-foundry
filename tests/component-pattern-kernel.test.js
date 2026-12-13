// Pattern > Components in the engine (instance-kernel.js patternInstances; docs/INSTANCES.md, A2): each instance of the layout places
// the components' bodies again as instances that follow every later edit of their definition; ids and names are keyed by the
// instance, so quantity and suppression rename nothing that remains; moves, Make Independent, Make Definition, Move copies and the
// refusals of A1 apply to them; step reuse, a preview, checkpoints and the geometry cache give what a cold rebuild gives; Bodies and
// Features patterns are unchanged.
import assert from 'node:assert/strict';
import { before, test } from 'node:test';
import { readFile } from 'node:fs/promises';
import { createDocumentEvaluator, evaluateDocument, initializeKernel, stepKey } from '../src/kernel.js';
import { resolveFeatures } from '../src/document.js';
import { readExactBodies, writeExactBodies } from '../src/brep-transfer.js';
import { checkpointOf, entryOf } from '../src/geometry-cache.js';
import { deletionImpact } from '../src/timeline.js';

before(async () => initializeKernel({ wasmBinary: await readFile(new URL(import.meta.resolve('replicad-opencascadejs/wasm'))) }));

const run = (features) => evaluateDocument(resolveFeatures(features));
const box = (id = 'f1', u = 0, rest = {}) => ({ id, type: 'box', operation: 'new', placement: { origin: 'XY' }, u, v: 0, length: 30, width: 20, height: 10, ...rest });
const hole = (id, u, v = 10, rest = {}) => ({ id, type: 'cylinder', operation: 'cut', placement: { origin: 'XY' }, u, v, diameter: 6, height: 30, ...rest });
const move = (id, bodies, t, rest = {}) => ({ id, type: 'move', bodies, t, r: [0, 0, 0], pivot: [0, 0, 0], ...rest });
const place = (id, bodies, t) => ({ id, type: 'instance', of: 'component-1', bodies, transform: { t, r: [0, 0, 0], pivot: [0, 0, 0] } });
const row = (id, bodies, { count = 3, spacing = 50, objectType = 'components', ...rest } = {}) => ({ id, type: 'pattern', kind: 'rectangular', objectType, objects: objectType === 'components' ? ['component-1'] : bodies, ...(objectType === 'components' ? { bodies } : {}), compute: 'identical', suppressed: [], directions: [{ reference: { origin: 'X' }, count, spacing }], ...rest });
const ring = (id, bodies, { count = 4, objectType = 'components', ...rest } = {}) => ({ id, type: 'pattern', kind: 'circular', objectType, objects: objectType === 'components' ? ['component-1'] : bodies, ...(objectType === 'components' ? { bodies } : {}), compute: 'identical', suppressed: [], axis: { vector: [0, 0, 1], point: [-20, -20, 0] }, count, angle: 360, ...rest });
const volume = (mesh, id) => mesh.bodies.find((body) => body.id === id)?.volume;
const bounds = (mesh, id) => {
  const faces = mesh.faces.filter((face) => face.body === id);
  assert.ok(faces.length, `body ${id} is drawn`);
  return [...[0, 1, 2].map((i) => Math.min(...faces.map((f) => f.bounds.min[i]))), ...[0, 1, 2].map((i) => Math.max(...faces.map((f) => f.bounds.max[i])))];
};
const near = (a, b, tolerance, label) => {
  if (Array.isArray(a)) { assert.equal(a.length, b.length, label); a.forEach((v, i) => near(v, b[i], tolerance, `${label}[${i}]`)); return; }
  assert.ok(Math.abs(a - b) <= tolerance, `${label}: ${a} vs ${b}`);
};
const failureOf = (features) => { try { run(features); } catch (error) { return error; } assert.fail('expected the build to fail'); };
const namesOf = (mesh, id) => mesh.faces.filter((face) => face.body === id).map((face) => face.name?.faces?.flat() ?? []).flat();

test('a Components pattern places each instance as an instance of the definition; later and earlier edits reach every one', () => {
  const mesh = run([box(), row('f2', ['f1'])]);
  assert.deepEqual(mesh.instances.map(({ body, of, step, key }) => [body, of, step, key]), [['f2:1,0:f1', 'f1', 'f2', '1,0'], ['f2:2,0:f1', 'f1', 'f2', '2,0']]);
  assert.deepEqual(mesh.instances[1].place, { t: [100, 0, 0], r: [0, 0, 0], pivot: [0, 0, 0] });
  near(bounds(mesh, 'f2:2,0:f1'), [100, 0, 0, 130, 20, 10], 1e-6, 'instance 2,0');
  // Its faces are named as a pattern copy's, under the instance: never as the definition's or another instance's.
  const names = namesOf(mesh, 'f2:1,0:f1');
  assert.ok(names.length && names.every((name) => name.startsWith('f2#1,0:f1:')), names.join(' '));
  // The layout is reported as any pattern's (handles, suppression labels).
  assert.deepEqual(mesh.patterns.find((item) => item.id === 'f2').instances.map((item) => item.key), ['0,0', '1,0', '2,0']);
  // A hole cut into the definition after the pattern reaches every instance, where it is.
  const edited = run([box(), row('f2', ['f1']), hole('f3', 15)]);
  for (const id of ['f2:1,0:f1', 'f2:2,0:f1']) near(volume(edited, id), volume(edited, 'f1'), 1e-6, id);
  assert.ok(volume(edited, 'f1') < 6000 - 100);
  const holeAt = (id) => edited.faces.find((face) => face.body === id && face.surface === 'CYLINDRE').center;
  near(holeAt('f2:2,0:f1'), holeAt('f1').map((v, i) => v + [100, 0, 0][i]), 1e-6, 'hole centre');
  const earlier = run([box('f1', 0, { length: 40 }), row('f2', ['f1'])]);
  near(volume(earlier, 'f2:2,0:f1'), 8000, 1e-6, 'edited before');
});

test('a circular Components pattern places each instance exactly where a Bodies pattern puts its copy', () => {
  const instances = run([box(), ring('f2', ['f1']), hole('f3', 15)]);
  const copies = run([box(), ring('f2', ['f1'], { objectType: 'bodies' })]);
  for (const key of ['1', '2', '3']) {
    near(bounds(instances, `f2:${key}:f1`), bounds(copies, `f2:${key}:f1`), 1e-6, `instance ${key}`);
    near(volume(instances, `f2:${key}:f1`), volume(instances, 'f1'), 1e-6, `instance ${key} has the hole`);
  }
  assert.equal(copies.instances, undefined, 'a Bodies pattern makes no instances');
});

test('quantity and suppression keep the ids, places and names of the instances that remain', () => {
  const three = run([box(), row('f2', ['f1'])]);
  const five = run([box(), row('f2', ['f1'], { count: 5 })]);
  assert.deepEqual(five.instances.map((item) => item.body), ['f2:1,0:f1', 'f2:2,0:f1', 'f2:3,0:f1', 'f2:4,0:f1']);
  near(bounds(five, 'f2:2,0:f1'), bounds(three, 'f2:2,0:f1'), 1e-9, 'instance 2,0 stayed');
  assert.deepEqual(namesOf(five, 'f2:2,0:f1'), namesOf(three, 'f2:2,0:f1'));
  const suppressed = run([box(), row('f2', ['f1'], { count: 5, suppressed: ['2,0'] })]);
  assert.deepEqual(suppressed.instances.map((item) => item.body), ['f2:1,0:f1', 'f2:3,0:f1', 'f2:4,0:f1']);
  near(bounds(suppressed, 'f2:3,0:f1'), bounds(five, 'f2:3,0:f1'), 1e-9, 'no renumbering');
  // A pattern whose instances are all suppressed places nothing (and reports no instances).
  assert.equal(run([box(), row('f2', ['f1'], { count: 2, suppressed: ['1,0'] })]).instances, undefined);
});

test('several bodies and two directions; a rectangular placement shares its definition\'s geometry', () => {
  const features = [box(), box('f2', 0, { v: 30 }), { ...row('f3', ['f1', 'f2']), directions: [{ reference: { origin: 'X' }, count: 2, spacing: 50 }, { reference: { origin: 'Z' }, count: 2, spacing: 40 }] }, hole('f4', 15), hole('f5', 15, 40)];
  const mesh = run(features);
  assert.deepEqual(mesh.instances.map((item) => item.body), ['f3:0,1:f1', 'f3:0,1:f2', 'f3:1,0:f1', 'f3:1,0:f2', 'f3:1,1:f1', 'f3:1,1:f2']);
  near(bounds(mesh, 'f3:1,1:f2'), [50, 30, 40, 80, 50, 50], 1e-6, 'two directions');
  for (const item of mesh.instances) near(volume(mesh, item.body), volume(mesh, item.of), 1e-6, item.body);
});

test('moves: the definition moved leaves the instances; an instance moved moves alone and keeps following', () => {
  const base = [box(), row('f2', ['f1'])];
  const before = bounds(run(base), 'f2:1,0:f1');
  const movedDefinition = run([...base, move('f3', ['f1'], [0, 100, 0]), hole('f4', 15, 110)]);
  near(bounds(movedDefinition, 'f2:1,0:f1'), before, 1e-9, 'the instance stayed');
  near(volume(movedDefinition, 'f2:1,0:f1'), volume(movedDefinition, 'f1'), 1e-6, 'and got the later hole');
  const movedInstance = run([...base, move('f3', ['f2:1,0:f1'], [0, 0, 40]), hole('f4', 15)]);
  near(bounds(movedInstance, 'f2:1,0:f1'), [50, 0, 40, 80, 20, 50], 1e-6, 'moved up');
  near(bounds(movedInstance, 'f2:2,0:f1'), [100, 0, 0, 130, 20, 10], 1e-6, 'the other stayed');
  near(volume(movedInstance, 'f2:1,0:f1'), volume(movedInstance, 'f1'), 1e-6, 'followed after its move');
});

test('Move with Create Copy (and Paste New) of a pattern instance is independent; Make Independent and Make Definition work on one', () => {
  const base = [box(), row('f2', ['f1'])];
  const copied = run([...base, move('f3', ['f2:1,0:f1'], [0, 40, 0], { copy: true }), hole('f4', 15)]);
  assert.ok(!copied.instances.some((item) => item.body === 'f3:copy:f2:1,0:f1'));
  near(volume(copied, 'f3:copy:f2:1,0:f1'), 6000, 1e-6, 'the copy kept its shape');
  near(volume(copied, 'f2:1,0:f1'), volume(copied, 'f1'), 1e-6, 'the pattern instance still follows');
  const independent = run([...base, { id: 'f3', type: 'make-independent', bodies: ['f2:1,0:f1'] }, hole('f4', 15)]);
  assert.deepEqual(independent.instances.map((item) => item.body), ['f2:2,0:f1']);
  near(volume(independent, 'f2:1,0:f1'), 6000, 1e-6, 'independent: no later hole');
  const redefined = run([...base, { id: 'f3', type: 'instance-definition', bodies: ['f2:2,0:f1'] }, { id: 'f4', type: 'remove', bodies: ['f1'] }, hole('f5', 115)]);
  assert.deepEqual(redefined.instances.map((item) => [item.body, item.of]), [['f2:1,0:f1', 'f2:2,0:f1']]);
  near(bounds(redefined, 'f2:1,0:f1'), [50, 0, 0, 80, 20, 10], 1e-6, 'stayed');
  near(volume(redefined, 'f2:1,0:f1'), volume(redefined, 'f2:2,0:f1'), 1e-6, 'follows the new definition');
});

test('a pattern of an instance places its definition again from where that instance is', () => {
  const mesh = run([box(), place('f2', ['f1'], [0, 50, 0]), row('f3', ['f2:f1'], { count: 2 }), hole('f4', 15)]);
  assert.deepEqual(mesh.instances.map((item) => [item.body, item.of]), [['f2:f1', 'f1'], ['f3:1,0:f2:f1', 'f1']]);
  near(bounds(mesh, 'f3:1,0:f2:f1'), [50, 50, 0, 80, 70, 10], 1e-6, 'from the instance');
  near(volume(mesh, 'f3:1,0:f2:f1'), volume(mesh, 'f1'), 1e-6, 'follows the definition');
});

test('refusals: a missing body; steps that would change a pattern instance; removing the definition; the Booleans of later steps', () => {
  assert.match(failureOf([box(), row('f2', ['f9'])]).message, /Body f9 no longer exists/);
  const base = [box(), row('f2', ['f1'])];
  const edges = run(base).edges.filter((edge) => edge.body === 'f2:1,0:f1' && edge.a[2] !== edge.b[2]).map(({ a, m, b, d }) => ({ a, m, b, d }));
  assert.match(failureOf([...base, { id: 'f3', type: 'round', body: 'f2:1,0:f1', kind: 'fillet', size: 2, edges }]).message, /Body f2:1,0:f1 is an instance/);
  assert.match(failureOf([...base, { id: 'f3', type: 'remove', bodies: ['f1'] }]).message, /removes body f1, the definition of instances f2:1,0:f1, f2:2,0:f1/);
  assert.match(failureOf([...base, hole('f3', 65)]).message, /does not remove material/);
  // A Bodies pattern of a pattern instance is refused as of any instance.
  assert.match(failureOf([...base, row('f3', ['f2:1,0:f1'], { objectType: 'bodies' })]).message, /is an instance/);
  // Too many: at most 1000 instance bodies per step.
  const many = Array.from({ length: 11 }, (_, i) => `b${i}`);
  assert.match(failureOf([...many.map((id, i) => box(id, i * 40)), { ...row('f2', many, { count: 100, spacing: 1000 }) }]).message, /at most 1000 bodies/);
});

test('deleting the pattern step takes the steps that use its instances', () => {
  const features = [box(), row('f2', ['f1']), move('f3', ['f2:1,0:f1'], [0, 0, 40])];
  assert.deepEqual(deletionImpact(features, 1).dependents.map((item) => item.feature.id), ['f3']);
  assert.deepEqual(deletionImpact([box(), row('f2', ['f1']), hole('f3', 15)], 1).dependents, []);
});

test('step reuse, a preview, checkpoints and the geometry cache give what a cold rebuild gives', async () => {
  const features = [box(), box('f2', 0, { v: 40 }), ring('f3', ['f1']), row('f4', ['f2'], { count: 2 }), hole('f5', 15), move('f6', ['f4:1,0:f2'], [0, 0, 20]), hole('f7', 15, 50)];
  const evaluator = createDocumentEvaluator();
  assert.deepStrictEqual(evaluator.evaluate(resolveFeatures(features), { accepted: true }), run(features));
  const edited = features.map((feature) => (feature.id === 'f3' ? ring('f3', ['f1'], { count: 5, suppressed: ['2'] }) : feature));
  assert.deepStrictEqual(evaluator.evaluate(resolveFeatures(edited), { accepted: true }), run(edited));
  const longer = [...edited, hole('f8', 5, 5)];
  evaluator.evaluate(resolveFeatures(longer), { preview: true, session: { id: 's1', before: 'f8' } });
  assert.deepStrictEqual(evaluator.evaluate(resolveFeatures(longer), { accepted: true }), run(longer));
  assert.deepStrictEqual(evaluator.evaluate(resolveFeatures(features), { accepted: true }), run(features));
  evaluator.dispose();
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

test('Bodies and Features patterns are unchanged beside instances', () => {
  const bodies = run([box(), row('f2', ['f1'], { objectType: 'bodies' }), hole('f3', 15)]);
  assert.equal(bodies.instances, undefined);
  near(volume(bodies, 'f2:1,0:f1'), 6000, 1e-6, 'a copy does not follow');
  const features = run([box('f1', 0, { length: 200 }), hole('f2', 15), { id: 'f3', type: 'pattern', kind: 'rectangular', objectType: 'features', objects: ['f2'], compute: 'identical', suppressed: [], directions: [{ reference: { origin: 'X' }, count: 3, spacing: 50 }] }]);
  assert.equal(features.instances, undefined);
  near(volume(features, 'f1'), 40000 - 3 * Math.PI * 9 * 10, 1e-3, 'three holes');
});
