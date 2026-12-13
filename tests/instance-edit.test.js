// Edits picked on an instance (instance-edit.js; docs/INSTANCES.md, A2), against the real kernel: a face or edge picked on a moved,
// turned or multi-body placement maps onto the definition's own record of it (checked through the placement); the Fillet, Chamfer,
// Shell, Thread, Offset Face and Delete Face built from the mapped picks are exactly those picked on the definition, change every
// placement, save and open unchanged; a pick that cannot be matched (stale or ambiguous) is refused, never moved onto another item.
import assert from 'node:assert/strict';
import { before, test } from 'node:test';
import { readFile } from 'node:fs/promises';
import { evaluateDocument, initializeKernel } from '../src/kernel.js';
import { resolveFeatures, validateFeature } from '../src/document.js';
import { INSTANCE_FACE_EDITS, editedBodies, instanceEditWarning, instanceEdits, mapRecords, placedFaceRefusal } from '../src/instance-edit.js';
import { shellFaceReference } from '../src/shell.js';
import { defaultThread, threadFaceReference } from '../src/thread.js';
import { parseProject, serializeProject } from '../src/project.js';
import { applyMove } from '../src/move-math.js';

before(async () => initializeKernel({ wasmBinary: await readFile(new URL(import.meta.resolve('replicad-opencascadejs/wasm'))) }));

const run = (features) => evaluateDocument(resolveFeatures(features));
const box = (id = 'f1', u = 0, rest = {}) => ({ id, type: 'box', operation: 'new', placement: { origin: 'XY' }, u, v: 0, length: 30, width: 20, height: 10, ...rest });
const rod = (id, u, rest = {}) => ({ id, type: 'cylinder', operation: 'new', placement: { origin: 'XY' }, u, v: 50, diameter: 10, height: 20, ...rest });
const place = (id, bodies, t, r = [0, 0, 0], pivot = [0, 0, 0]) => ({ id, type: 'instance', of: 'component-1', bodies, transform: { t, r, pivot } });
const volume = (mesh, id) => mesh.bodies.find((body) => body.id === id)?.volume;
const near = (a, b, tolerance, label) => assert.ok(Math.abs(a - b) <= tolerance, `${label}: ${a} vs ${b}`);
const edgeRef = ({ a, m, b, d, name }) => ({ a, m, b, d, ...(name ? { name: structuredClone(name) } : {}) });
const names = { f1: 'Bracket', f2: 'Pin', 'f3:f1': 'Bracket:2', 'f3:f2': 'Pin:2', 'f4:f1': 'Bracket:3' };
const label = (body) => names[body] ?? body;

// A turned placement with two definition bodies (a block and a rod), and a second, only moved placement of the block.
const SCENE = [box(), rod('f2', 50), place('f3', ['f1', 'f2'], [0, 120, 5], [10, 0, 90], [15, 10, 0]), place('f4', ['f1'], [-60, 0, 0])];

test('an edge or face picked on a turned or moved placement maps to the definition record of that edge or face', () => {
  const mesh = run(SCENE);
  const edits = instanceEdits(mesh, label);
  for (const instance of ['f3:f1', 'f4:f1', 'f3:f2']) {
    const of = edits.definitionOf(instance);
    const entry = mesh.instances.find((item) => item.body === instance);
    // Every edge of the placement maps onto exactly the definition's edge it is a copy of, in either list the app picks in.
    for (const list of [mesh.edges, mesh.selectionEdges]) {
      for (const record of list.filter((item) => item.body === instance)) {
        const mapped = edits.edge(record, list);
        assert.ok(!mapped.problem, mapped.problem);
        assert.equal(mapped.record.body, of);
        assert.ok(list.includes(mapped.record), 'the definition record itself');
        const carried = applyMove(entry.place, mapped.record.m);
        carried.forEach((value, axis) => near(value, record.m[axis], 1e-6, `${instance} midpoint`));
      }
    }
    for (const record of mesh.faces.filter((item) => item.body === instance)) {
      const mapped = edits.face(record);
      assert.ok(!mapped.problem, mapped.problem);
      assert.equal(mapped.record.body, of);
      assert.equal(mapped.record.index, record.index);
      // The definition's names, not the placement's prefixed ones.
      assert.deepEqual(mapped.record.name, mesh.faces.find((face) => face.body === of && face.index === record.index).name);
    }
  }
  // An ordinary body's records are kept as they are; a body picked whole maps to its definition.
  const own = mesh.edges.find((edge) => edge.body === 'f1');
  assert.equal(edits.edge(own).record, own);
  assert.equal(edits.body('f3:f2'), 'f2');
  assert.equal(edits.body('f1'), 'f1');
  assert.equal(edits.placements('f1'), 3);
  assert.equal(edits.placements('f2'), 2);
});

test('a stale or ambiguous pick on a placement is refused, never moved onto another edge or face', () => {
  const mesh = run(SCENE);
  const edits = instanceEdits(mesh, label);
  const edge = mesh.edges.find((item) => item.body === 'f3:f1');
  // Moved since it was picked (a record of another evaluation): nothing of the definition is there.
  const moved = { ...edge, a: edge.a.map((v) => v + 1), m: edge.m.map((v) => v + 1), b: edge.b.map((v) => v + 1) };
  assert.match(edits.edge(moved).problem, /This edge on Bracket:2 could not be matched to the same edge of Bracket, its definition: pick it on Bracket, or use Make Independent/);
  // Two definition edges at the place (a list with a repeated record): ambiguous.
  const twin = edits.edge(edge).record;
  assert.match(edits.edge(edge, [...mesh.edges, { ...twin, key: 'other' }]).problem, /could not be matched/);
  // A face whose index or centre no longer agrees with the definition's.
  const face = mesh.faces.find((item) => item.body === 'f3:f1');
  assert.match(edits.face({ ...face, center: face.center.map((v) => v + 0.5) }).problem, /This face on Bracket:2 could not be matched/);
  assert.match(edits.face({ ...face, index: 999 }).problem, /could not be matched/);
  // A model that reports no placement for it (an instance report without `place`).
  const unplaced = instanceEdits({ ...mesh, instances: mesh.instances.map((item) => ({ ...item, place: undefined })) }, label);
  assert.match(unplaced.face(face).problem, /could not be matched/);
  // Many at once: the first problem, and the instance's and the definition's pick of one edge are one edge.
  const both = mapRecords([edge, twin], (record) => edits.edge(record), (record) => record.key);
  assert.deepEqual(both.records, [twin]);
  assert.ok(mapRecords([edge, moved], (record) => edits.edge(record), (record) => record.key).problem);
});

test('a fillet and a chamfer picked on a turned placement are the definition\'s and reach every placement', () => {
  const mesh = run(SCENE);
  const edits = instanceEdits(mesh, label);
  const vertical = mesh.edges.filter((edge) => edge.body === 'f3:f1' && Math.abs(edge.a[2] - edge.b[2]) > 8);
  // Turned 10° about X: the placement's "vertical" edges are the definition's vertical edges, whichever way they point now.
  const mapped = mapRecords(vertical, (record) => edits.edge(record), (record) => record.key);
  assert.ok(!mapped.problem, mapped.problem);
  const fromDefinition = mesh.edges.filter((edge) => edge.body === 'f1' && edge.a[2] !== edge.b[2]);
  assert.deepEqual(new Set(mapped.records.map((edge) => edge.key)), new Set(fromDefinition.map((edge) => edge.key)));
  const fillet = { id: 'f5', type: 'round', body: 'f1', kind: 'fillet', size: 2, edges: mapped.records.map(edgeRef) };
  validateFeature(fillet);
  // The same edge references as picks on the definition store.
  const asSet = (list) => new Set(list.map((edge) => JSON.stringify(edge)));
  assert.deepEqual(asSet(fillet.edges), asSet(fromDefinition.map(edgeRef)));
  const rounded = run([...SCENE, fillet]);
  assert.ok(volume(rounded, 'f1') < volume(mesh, 'f1') - 1, 'the definition is rounded');
  for (const id of ['f3:f1', 'f4:f1']) near(volume(rounded, id), volume(rounded, 'f1'), 1e-6, `${id} follows`);
  near(volume(rounded, 'f3:f2'), volume(mesh, 'f3:f2'), 1e-9, 'the other definition body is untouched');
  // A chamfer picked on the moved placement's top edges.
  const top = mesh.edges.filter((edge) => edge.body === 'f4:f1' && edge.a[2] > 9 && edge.b[2] > 9);
  const chamferEdges = mapRecords(top, (record) => edits.edge(record), (record) => record.key);
  const chamfered = run([...SCENE, { id: 'f5', type: 'round', body: 'f1', kind: 'chamfer', size: 1, edges: chamferEdges.records.map(edgeRef) }]);
  for (const id of ['f3:f1', 'f4:f1']) near(volume(chamfered, id), volume(chamfered, 'f1'), 1e-6, `${id} chamfered`);
  assert.equal(chamfered.faces.filter((face) => face.body === 'f3:f1').length, chamfered.faces.filter((face) => face.body === 'f1').length);
});

test('Shell, Offset Face and Delete Face picked on a placement change the definition and every placement', () => {
  const mesh = run(SCENE);
  const edits = instanceEdits(mesh, label);
  // The placement's face that was the definition's top (+Z before the turn).
  const definitionTop = mesh.faces.find((face) => face.body === 'f1' && face.normal === '+z');
  const top = mesh.faces.find((face) => face.body === 'f3:f1' && face.index === definitionTop.index);
  const picked = edits.face(top);
  assert.equal(picked.record, definitionTop);
  const shell = { id: 'f5', type: 'shell', body: 'f1', faces: [shellFaceReference(picked.record)], direction: 'inside', insideThickness: 2, outsideThickness: 0, kind: 'sharp', tangentChain: true };
  validateFeature(shell);
  assert.deepEqual(shell.faces, [shellFaceReference(definitionTop)], 'exactly the reference a pick on the definition stores');
  const shelled = run([...SCENE, shell]);
  assert.ok(volume(shelled, 'f1') < 6000 / 2);
  for (const id of ['f3:f1', 'f4:f1']) near(volume(shelled, id), volume(shelled, 'f1'), 1e-6, `${id} shelled`);

  const offset = { id: 'f5', type: 'offset-face', body: 'f1', faces: [shellFaceReference(edits.face(mesh.faces.find((face) => face.body === 'f4:f1' && face.index === definitionTop.index)).record)], distance: 3 };
  validateFeature(offset);
  const offsetModel = run([...SCENE, offset]);
  near(volume(offsetModel, 'f1'), 30 * 20 * 13, 1e-6, 'the definition is 3 mm taller');
  for (const id of ['f3:f1', 'f4:f1']) near(volume(offsetModel, id), 30 * 20 * 13, 1e-6, `${id} taller`);

  // Delete Face of a fillet's face picked on the turned placement takes the fillet away on every placement.
  const vertical = mesh.edges.filter((edge) => edge.body === 'f1' && edge.a[2] !== edge.b[2]);
  const filleted = [...SCENE, { id: 'f5', type: 'round', body: 'f1', kind: 'fillet', size: 2, edges: vertical.slice(0, 1).map(edgeRef) }];
  const roundMesh = run(filleted);
  const blend = roundMesh.faces.find((face) => face.body === 'f3:f1' && face.surface === 'CYLINDRE');
  const blendPick = instanceEdits(roundMesh, label).face(blend);
  assert.equal(blendPick.record.body, 'f1');
  const deleted = run([...filleted, { id: 'f6', type: 'delete-face', body: 'f1', faces: [shellFaceReference(blendPick.record)] }]);
  for (const id of ['f1', 'f3:f1', 'f4:f1']) near(volume(deleted, id), 6000, 1e-6, `${id} without the fillet`);
});

test('a thread picked on a placement of a multi-body component threads the definition rod and its placement', () => {
  const mesh = run(SCENE);
  const edits = instanceEdits(mesh, label);
  const side = mesh.faces.find((face) => face.body === 'f3:f2' && face.cylinder);
  const picked = edits.face(side);
  assert.equal(picked.record.body, 'f2');
  const thread = { ...defaultThread(picked.record.cylinder), id: 'f5', faces: [threadFaceReference(picked.record)] };
  validateFeature(thread);
  const threaded = run([...SCENE, thread]);
  const threadsOf = (id) => threaded.cosmeticThreads.filter((item) => item.body === id).length;
  assert.equal(threadsOf('f2'), 1, 'the definition rod is threaded');
  assert.equal(threadsOf('f3:f2'), 1, 'and so is its placement');
  assert.equal(threadsOf('f1') + threadsOf('f3:f1') + threadsOf('f4:f1'), 0);
  assert.deepEqual(editedBodies(thread), ['f2']);
});

test('the step stores only the definition: it saves, opens and replays unchanged, and an instance step still refuses a direct edit', () => {
  const mesh = run(SCENE);
  const edits = instanceEdits(mesh, label);
  const edges = mapRecords(mesh.edges.filter((edge) => edge.body === 'f3:f1').slice(0, 2), (record) => edits.edge(record), (record) => record.key).records;
  const fillet = { id: 'f5', type: 'round', body: 'f1', kind: 'fillet', size: 1.5, edges: edges.map(edgeRef) };
  const features = [...SCENE, fillet];
  assert.ok(!JSON.stringify(fillet).includes('f3:'), 'no placement is named by the step');
  const text = serializeProject({ name: 'Placement edits', features, timelinePosition: features.length }, { now: new Date(0) });
  const opened = parseProject(text);
  assert.deepEqual(opened.features, JSON.parse(JSON.stringify(features)));
  const again = run(opened.features), first = run(features);
  for (const id of ['f1', 'f3:f1', 'f4:f1']) near(volume(again, id), volume(first, id), 1e-9, `${id} replays`);
  // Naming the placement directly (an older app's pick, or a hand-edited file) is still refused with Make Independent offered.
  const direct = { ...fillet, body: 'f3:f1', edges: mesh.edges.filter((edge) => edge.body === 'f3:f1').slice(0, 2).map(edgeRef) };
  assert.throws(() => run([...SCENE, direct]), /instance: this step cannot change it\. Edit the definition \(every instance follows\), or make the instance independent first/);
});

test('the warning counts every placement of each definition the step changes', () => {
  const mesh = run(SCENE);
  assert.equal(instanceEditWarning(['f1'], [mesh], label), 'Edits all 3 instances of Bracket');
  assert.equal(instanceEditWarning(['f1', 'f2'], [null, mesh], label), 'Edits all 3 instances of Bracket · Edits all 2 instances of Pin');
  assert.equal(instanceEditWarning(['f3:f1'], [mesh], label), '', 'a placement itself is never the target of a stored edit');
  assert.equal(instanceEditWarning(['f1'], [run([box()])], label), '', 'no instances');
  assert.equal(instanceEditWarning([''], [mesh], label), '');
  // The bodies a step changes.
  assert.deepEqual(editedBodies({ type: 'round', body: 'f1' }), ['f1']);
  assert.deepEqual(editedBodies({ type: 'move-face', bodyFaces: [{ body: 'f1' }, { body: 'f2' }] }), ['f1', 'f2']);
  assert.deepEqual(editedBodies(null), []);
  // Which face edits take picks on a placement, and the refusal of the others.
  assert.deepEqual([...INSTANCE_FACE_EDITS].sort(), ['delete-face', 'offset-face']);
  assert.match(placedFaceRefusal('Draft', 'Bracket:2', 'Bracket'), /^Draft cannot be picked on Bracket:2, a placement of Bracket: its direction or tool is in world coordinates\. Pick the faces on Bracket/);
});

test('a distant placement still rejects a shifted pick and a pick from a different face count', () => {
  const mesh = run([box(), place('f2', ['f1'], [50000, 0, 0])]);
  const edits = instanceEdits(mesh);
  const face = mesh.faces.find((item) => item.body === 'f2:f1');
  const edge = mesh.edges.find((item) => item.body === 'f2:f1');
  const shifted = ([x, y, z]) => [x + 0.01, y, z];
  assert.equal(edits.face(face).record.body, 'f1');
  assert.equal(edits.edge(edge).record.body, 'f1');
  assert.match(edits.face({ ...face, center: shifted(face.center) }).problem, /could not be matched/);
  assert.match(edits.face({ ...face, faceCount: 7 }).problem, /could not be matched/);
  assert.match(edits.edge({ ...edge, a: shifted(edge.a), b: shifted(edge.b), m: shifted(edge.m) }).problem, /could not be matched/);
  const missing = { ...mesh, faces: mesh.faces.map((item) => ({ ...item, center: null })) };
  assert.match(instanceEdits(missing).face({ ...face, center: null }).problem, /could not be matched/);
});

test('a cosmetic thread picked on a patterned rod reaches every placement and preserves pattern face names', () => {
  const features = [rod('f1', 0), { id: 'f2', type: 'pattern', kind: 'rectangular', objectType: 'components',
    objects: ['component-1'], bodies: ['f1'], directions: [{ reference: { origin: 'X' }, count: 3, spacing: 50 }] }];
  const mesh = run(features);
  const side = mesh.faces.find((face) => face.body === 'f2:2,0:f1' && face.cylinder);
  const picked = instanceEdits(mesh).face(side).record;
  assert.equal(picked.body, 'f1');
  const thread = { ...defaultThread(picked.cylinder), id: 'f3', faces: [threadFaceReference(picked)] };
  const result = run([...features, thread]);
  assert.deepEqual(result.cosmeticThreads.map((item) => item.body).sort(), ['f1', 'f2:1,0:f1', 'f2:2,0:f1']);
  assert.equal(instanceEditWarning(editedBodies(thread), [result], () => 'Rod'), 'Edits all 3 instances of Rod');
  const namesOf = (model) => model.faces.filter((face) => face.body.startsWith('f2:')).map((face) => face.name);
  assert.ok(namesOf(mesh).some(Boolean));
  assert.deepEqual(namesOf(result), namesOf(mesh));
});
