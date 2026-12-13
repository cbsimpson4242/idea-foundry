// Linked-part reuse on the real kernel (part-reuse.js; docs/INSTANCES.md, A3): a save already inserted is placed again by one instance
// step that lands exactly where a new insertion lands (checked by partCompare, the exact check the app runs before committing), however
// the first insertion was moved or turned; an edited definition, another save or a legacy insertion is not reused. Get Latest and Use
// Save update the shared definition once and every placement follows: the same bodies, renamed bodies, an added and a removed body
// (the instance step rewritten in the same transaction), and refusals that change nothing. Looks, Break Link, Make Independent, the
// bill of materials and the file round trip.
import assert from 'node:assert/strict';
import { before, test } from 'node:test';
import { readFile } from 'node:fs/promises';
import { makeBox, makeCylinder } from 'replicad';
import * as kernel from '../src/kernel.js';
import { resolveFeatures } from '../src/document.js';
import { createEditor } from '../src/editor.js';
import { runAssetAnalysis } from '../src/asset-analysis.js';
import { breakLink, insertFeature, insertionMetadata, linkedParts, planUpdate } from '../src/part-model.js';
import { reuseMetadata, reusePlan, reuseStep } from '../src/part-reuse.js';
import { billOfMaterials } from '../src/bom.js';
import { parseProject, serializeProject } from '../src/project.js';
import { appearanceOf } from '../src/appearance.js';
import { assemblyOf } from '../src/component-model.js';
import { componentForBody } from '../src/components.js';

before(async () => kernel.initializeKernel({ wasmBinary: await readFile(new URL(import.meta.resolve('replicad-opencascadejs/wasm'))) }));

const PART = 'bracketpart0000000001';
const SHA = 'ab'.repeat(32);
const STEEL = { id: 'steel-satin', name: 'Steel - Satin', category: 'Metal', color: '#9ea3a8', roughness: 0.36, metalness: 1, opacity: 1 };
// One save of the part, built by the exact worker's own code: `bodies` [{ name, shape }].
function save(number, bodies) {
  const records = bodies.map((body, index) => ({ id: `b${index}`, shape: body.shape }));
  try {
    const plan = bodies.map((body, index) => ({ id: `b${index}`, name: body.name, component: { name: '', path: [] }, ...(index === 0 ? { appearance: STEEL } : {}) }));
    return JSON.parse(JSON.stringify(runAssetAnalysis(records, { op: 'partGeometry', bodies: plan, project: { id: PART, save: number, name: 'Bracket' }, source: { sha256: SHA }, failed: 0 })));
  } finally { records.forEach((body) => body.shape.delete()); }
}
const plate = (height = 5) => ({ name: 'Plate', shape: makeBox([0, 0, 0], [30, 20, height]) });
const pin = (name = 'Pin') => ({ name, shape: makeCylinder(2, 12, [5, 5, 0], [0, 0, 1]) });
const washer = () => ({ name: 'Washer', shape: makeCylinder(4, 1, [20, 10, 5], [0, 0, 1]) });

const move = (id, bodies, t, r = [0, 0, 0], pivot = [0, 0, 0]) => ({ id, type: 'move', bodies, t, r, pivot });
const run = (features) => kernel.evaluateDocument(resolveFeatures(features));
const near = (a, b, tolerance, label) => {
  if (Array.isArray(a)) { assert.equal(a.length, b.length, label); a.forEach((v, i) => near(v, b[i], tolerance, `${label}[${i}]`)); return; }
  assert.ok(Math.abs(a - b) <= tolerance, `${label}: ${a} vs ${b}`);
};
// Exact face centres (doubles from the B-rep, not the Float32 display mesh), one per face, in face order.
const centres = (mesh, id) => {
  const seen = new Map();
  for (const face of mesh.faces) if (face.body === id && !seen.has(face.index)) seen.set(face.index, face.center);
  assert.ok(seen.size, `body ${id} has faces`);
  return [...seen].sort((a, b) => a[0] - b[0]).flatMap(([, center]) => center);
};
// The display mesh's box (Float32 vertices: good to about 1e-5 mm).
const boundsOf = (mesh, id) => {
  const faces = mesh.faces.filter((face) => face.body === id);
  assert.ok(faces.length, `body ${id} has faces`);
  return [0, 1, 2].map((i) => Math.min(...faces.map((f) => f.bounds.min[i]))).concat([0, 1, 2].map((i) => Math.max(...faces.map((f) => f.bounds.max[i]))));
};
// An editor on the real evaluator, as bom-kernel.test.js has it.
function editorOf() {
  const evaluator = kernel.createDocumentEvaluator();
  const editor = createEditor({
    evaluate(resolved, options) { try { return Promise.resolve(evaluator.evaluate(structuredClone(resolved), options)); } catch (error) { return Promise.reject(error); } },
    inspect: (resolved, request) => Promise.resolve(evaluator.inspect(structuredClone(resolved), request)),
    endSession(id) { evaluator.endSession(id); },
    cancel() {},
  });
  return { editor, evaluator };
}
// Insert Part as parts-ui.js does it: the import and its component (one Undo step), then the placing Move.
async function insertFirst(editor, doc, placing = null) {
  const feature = { ...insertFeature(doc, { metadata: editor.state.metadata }), name: 'Bracket' };
  const result = await editor.insertFeatures([{ feature }], ([id]) => {
    const ids = doc.bodies.map((_, i) => (i === 0 ? id : `${id}.${i + 1}`));
    return insertionMetadata(editor.state.metadata, doc, { name: 'Bracket', ids, allIds: ids }).metadata;
  });
  assert.ok(result.ok, result.error);
  if (placing) assert.ok((await editor.insertFeatures([{ feature: move('f0', editor.state.mesh.bodies.map((body) => body.id), ...placing) }])).ok);
  return result.ids[0];
}
// Insert Part of a save already in the document, as parts-ui.js addPlacement does it: the plan, the exact check in the analysis
// engine, then one instance step and its component (one Undo step).
async function placeAgain(editor, evaluator, doc, name = 'Bracket (2)') {
  const state = editor.state;
  const found = reusePlan(state, doc);
  if (!found.plan) return found;
  const step = reuseStep(found.plan);
  const answer = evaluator.analyze(resolveFeatures([...state.features, { ...step, id: 'fprobe' }]), { op: 'partCompare', bodies: found.plan.bodies.map((body) => `fprobe:${body}`), geometry: doc.bodies.map((body) => body.brep) });
  let component = null;
  const result = await editor.insertFeatures([{ feature: step }], ([id]) => { const made = reuseMetadata(editor.state.metadata, doc, { id, plan: found.plan, name, allIds: state.mesh.bodies.map((body) => body.id) }); component = made.component; return made.metadata; });
  assert.ok(result.ok, result.error);
  return { ...found, answer, id: result.ids[0], component };
}
// Get Latest / Use Save as parts-ui.js applyUpdate does it: one transaction of the update steps and the rewritten placements.
async function update(editor, doc) {
  const st = editor.state;
  const part = linkedParts(st.features, { bodies: st.mesh.bodies, metadata: st.metadata, position: st.timelinePosition, instances: st.mesh.instances ?? null }).find((item) => item.id === PART);
  const plan = planUpdate(part, doc, { features: st.features, metadata: st.metadata, allIds: st.mesh.bodies.map((body) => body.id) });
  if (!plan.entries.length) return { plan, ok: false };
  const result = await editor.insertFeatures(plan.entries.map(({ after, feature }) => ({ after, feature })), plan.metadataFor, plan.replaceFor);
  return { plan, ok: result.ok, error: result.error, ids: result.ids };
}

test('a save already inserted, moved and turned, is placed again where a new insertion lands: exactly the part, one embedded copy', async () => {
  const doc = save(3, [plate(), pin()]);
  const fresh = run([{ ...insertFeature(doc), id: 'f1' }]);
  const { editor, evaluator } = editorOf();
  await insertFirst(editor, doc, [[40, 10, 3], [0, 0, 30], [15, 10, 0]]);
  const placed = await placeAgain(editor, evaluator, doc);
  assert.ok(placed.plan, placed.reason);
  assert.deepEqual(placed.answer, { match: true, order: [0, 1] }, 'every placed body is the part\'s solid at identity, in order');
  const mesh = editor.state.mesh;
  const step = editor.state.features.find((feature) => feature.id === placed.id);
  assert.equal(step.type, 'instance');
  assert.deepEqual(step.bodies, ['f1', 'f1.2']);
  assert.deepEqual(mesh.instances.map((item) => [item.body, item.of]), [[`${placed.id}:f1`, 'f1'], [`${placed.id}:f1.2`, 'f1.2']]);
  // Where a fresh insertion is (the part's origin), not where the first one was moved and turned to.
  near(centres(mesh, `${placed.id}:f1`), centres(fresh, 'f1'), 1e-9, 'Plate');
  near(centres(mesh, `${placed.id}:f1.2`), centres(fresh, 'f1.2'), 1e-9, 'Pin');
  near(boundsOf(mesh, `${placed.id}:f1`), boundsOf(fresh, 'f1'), 1e-5, 'Plate (display)');
  assert.deepEqual(mesh.bodies.filter((body) => body.id.startsWith(placed.id)).map((body) => body.name), ['Plate', 'Pin']);
  // Only one step carries B-rep text.
  assert.equal(editor.state.features.filter((feature) => feature.geometry).length, 1);
  // Its own component, with the part's looks on its bodies.
  const assembly = assemblyOf(editor.state.metadata);
  assert.equal(componentForBody(assembly, `${placed.id}:f1`).name, 'Bracket (2)');
  assert.equal(appearanceOf(editor.state.metadata).bodies[`${placed.id}:f1`], 'steel-satin');
  assert.equal(appearanceOf(editor.state.metadata).bodies.f1, 'steel-satin');
  // One Undo removes it.
  await editor.undo();
  assert.equal(editor.state.mesh.instances, undefined);
});

test('the placement then moves on its own, and every placement follows the definition through later moves of it', async () => {
  const doc = save(3, [plate(), pin()]);
  const { editor, evaluator } = editorOf();
  await insertFirst(editor, doc);
  const placed = await placeAgain(editor, evaluator, doc);
  const ids = [`${placed.id}:f1`, `${placed.id}:f1.2`];
  assert.ok((await editor.insertFeatures([{ feature: move('f0', ids, [0, 50, 0]) }])).ok);
  const before = boundsOf(editor.state.mesh, ids[0]);
  near(before, [0, 50, 0, 30, 70, 5], 1e-5, 'the initial-position Move of the placement');
  assert.ok((await editor.insertFeatures([{ feature: move('f0', ['f1', 'f1.2'], [100, 0, 0], [90, 0, 0]) }])).ok);
  near(boundsOf(editor.state.mesh, ids[0]), before, 1e-5, 'moving the definition leaves its placement where it is');
});

test('not reused: an edited definition, another save, a legacy insertion with other names, bodies moved apart, the marker before it', async () => {
  const doc = save(3, [plate(), pin()]);
  {
    const { editor } = editorOf();
    await insertFirst(editor, doc);
    assert.ok((await editor.insertFeatures([{ feature: { id: 'f0', type: 'cylinder', operation: 'cut', placement: { origin: 'XY' }, u: 25, v: 15, diameter: 4, height: 30 } }])).ok);
    const found = reusePlan(editor.state, doc);
    assert.equal(found.plan, null);
    assert.match(found.reason, /^Bracket: its bodies were changed after it was inserted/, 'a cut joins the body into a new one: not the part any more');
  }
  {
    const { editor } = editorOf();
    await insertFirst(editor, doc);
    const found = reusePlan(editor.state, save(4, [plate(6), pin()]));
    assert.deepEqual([found.plan, found.reason, found.saves], [null, null, [3]], 'another save: its own copy');
  }
  {
    // A document from before body names were kept: the names would differ, so it is not reused.
    const { editor } = editorOf();
    const legacy = { ...insertFeature(doc), name: 'Bracket' };
    delete legacy.bodyNames;
    assert.ok((await editor.insertFeatures([{ feature: legacy }])).ok);
    assert.match(reusePlan(editor.state, doc).reason, /other solids or body names/);
  }
  {
    const { editor } = editorOf();
    await insertFirst(editor, doc);
    assert.ok((await editor.insertFeatures([{ feature: move('f0', ['f1.2'], [0, 0, 20]) }])).ok);
    assert.match(reusePlan(editor.state, doc).reason, /placed differently/, 'one body moved on its own: no single placement');
  }
  {
    const { editor } = editorOf();
    await insertFirst(editor, doc);
    await editor.setTimelinePosition(0);
    const found = reusePlan(editor.state, doc);
    assert.equal(found.plan, null);
  }
});

test('Get Latest with the same bodies updates the shared definition once; the placement follows where it is and keeps its looks', async () => {
  const doc = save(3, [plate(), pin()]);
  const { editor, evaluator } = editorOf();
  await insertFirst(editor, doc, [[40, 0, 0]]);
  const placed = await placeAgain(editor, evaluator, doc);
  const id = `${placed.id}:f1`;
  assert.ok((await editor.insertFeatures([{ feature: move('f0', [id, `${placed.id}:f1.2`], [0, 60, 0]) }])).ok);
  const done = await update(editor, save(4, [plate(8), pin()]));
  assert.ok(done.ok, done.error);
  assert.equal(done.plan.entries.length, 1, 'one update step for the definition and its placement');
  assert.equal(done.plan.replaceFor(done.ids).length, 0, 'the instance step is unchanged');
  near(boundsOf(editor.state.mesh, id), [0, 60, 0, 30, 80, 8], 1e-5, 'the placement has the new plate, where it was');
  near(boundsOf(editor.state.mesh, 'f1'), [40, 0, 0, 70, 20, 8], 1e-5, 'the definition too');
  assert.equal(appearanceOf(editor.state.metadata).bodies[id], 'steel-satin');
  assert.equal(editor.state.features.filter((feature) => feature.geometry).length, 2, 'one more embedded copy: the update of the definition only');
  // One Undo restores both.
  await editor.undo();
  near(boundsOf(editor.state.mesh, id), [0, 60, 0, 30, 80, 5], 1e-5, 'Undo');
});

test('Use Save with renamed, added and removed bodies: the instance step is rewritten in the same transaction', async () => {
  const doc = save(3, [plate(), pin()]);
  const { editor, evaluator } = editorOf();
  await insertFirst(editor, doc);
  const placed = await placeAgain(editor, evaluator, doc);
  const step = () => editor.state.features.find((feature) => feature.id === placed.id);
  // Renamed: matched by position, ids kept, the placement's body takes the new name.
  const renamed = await update(editor, save(4, [plate(), pin('Peg')]));
  assert.ok(renamed.ok, renamed.error);
  assert.deepEqual(step().bodies, ['f1', 'f1.2']);
  assert.equal(editor.state.mesh.bodies.find((body) => body.id === `${placed.id}:f1.2`).name, 'Peg');
  // Added: the step places the new body too, and the placement's component holds it.
  const added = await update(editor, save(5, [plate(), pin('Peg'), washer()]));
  assert.ok(added.ok, added.error);
  const newId = `${added.ids[0]}.3`;
  assert.deepEqual(step().bodies, ['f1', 'f1.2', newId]);
  const assembly = assemblyOf(editor.state.metadata);
  assert.equal(componentForBody(assembly, `${placed.id}:${newId}`).id, placed.component);
  assert.equal(componentForBody(assembly, newId).name, 'Bracket');
  assert.equal(editor.state.mesh.instances.length, 3);
  // Removed: the step no longer names it, and nothing fails.
  const removed = await update(editor, save(6, [plate(), washer()]));
  assert.ok(removed.ok, removed.error);
  assert.deepEqual(step().bodies, ['f1', newId]);
  assert.ok(editor.state.featureStates.every((item) => item.status === 'active'));
  assert.deepEqual(editor.state.mesh.instances.map((item) => item.body).sort(), [`${placed.id}:f1`, `${placed.id}:${newId}`].sort());
  assert.equal(assemblyOf(editor.state.metadata).owners.some((owner) => owner.body === `${placed.id}:f1.2`), false);
  // Undo goes back one update at a time.
  await editor.undo();
  assert.deepEqual(step().bodies, ['f1', 'f1.2', newId]);
});

test('an update a placement cannot follow is refused for that insertion, before anything changes', async () => {
  const doc = save(3, [plate(), pin()]);
  const { editor, evaluator } = editorOf();
  await insertFirst(editor, doc);
  // A placement of only one of its bodies (Paste of a component that holds only the plate, say).
  assert.ok((await editor.insertFeatures([{ feature: { id: 'f0', type: 'instance', of: 'x', bodies: ['f1'], transform: { t: [0, 40, 0], r: [0, 0, 0], pivot: [0, 0, 0] } } }])).ok);
  const features = editor.state.features;
  const done = await update(editor, save(4, [plate(), pin(), washer()]));
  assert.equal(done.ok, false);
  assert.match(done.plan.refused[0].reason, /^save 4 adds bodies and Instance|places only some of its bodies, cannot follow that/);
  assert.equal(editor.state.features, features, 'nothing changed');
  // With the same bodies it follows.
  assert.ok((await update(editor, save(4, [plate(7), pin()]))).ok);
  near(boundsOf(editor.state.mesh, `${features.at(-1).id}:f1`), [0, 40, 0, 30, 60, 7], 1e-5, 'the partial placement follows');
  void evaluator;
});

test('Break Link, Make Independent, the bill of materials and the saved file', async () => {
  const doc = save(3, [plate(), pin()]);
  const { editor, evaluator } = editorOf();
  await insertFirst(editor, doc);
  const placed = await placeAgain(editor, evaluator, doc);
  const st = editor.state;
  // The bill of materials counts the definition and its placement as one item, quantity 2.
  const bom = billOfMaterials({ mesh: st.mesh, features: st.features, metadata: st.metadata });
  assert.deepEqual(bom.rows.map((row) => [row.quantity, row.bodiesPerUnit]), [[2, 2]]);
  // The Linked Parts list: one insertion with one following placement.
  const part = linkedParts(st.features, { bodies: st.mesh.bodies, metadata: st.metadata, instances: st.mesh.instances }).find((item) => item.id === PART);
  assert.equal(part.insertions.length, 1);
  assert.deepEqual(part.insertions[0].placements.map((item) => [item.step, item.state.names, item.state.following.length]), [[placed.id, ['Bracket (2)'], 2]]);
  // The file: an ordinary instance step (version 25), read back the same.
  const text = serializeProject({ name: 'Frame', features: st.features, metadata: st.metadata });
  assert.equal(JSON.parse(text).version, 25);
  assert.deepEqual(parseProject(text).features, JSON.parse(JSON.stringify(st.features)));
  // Break Link unlinks the definition and, through it, the placement; both stay where they are.
  const unlinked = breakLink(st.features, part.insertions[0]);
  const broken = run(unlinked);
  assert.ok(broken.bodies.every((body) => !body.link));
  near(boundsOf(broken, `${placed.id}:f1`), boundsOf(st.mesh, `${placed.id}:f1`), 1e-9, 'kept');
  // Make Independent: the placement no longer follows, so an update that would still reach it (it is later in the timeline) is
  // refused, changing nothing.
  assert.ok((await editor.insertFeatures([{ feature: { id: 'f0', type: 'make-independent', bodies: [`${placed.id}:f1`, `${placed.id}:f1.2`] } }])).ok);
  const features = editor.state.features;
  const refused = await update(editor, save(4, [plate(9), pin()]));
  assert.equal(refused.ok, false);
  assert.match(refused.plan.refused[0].reason, /^Bracket \(2\), placed from it, was made independent: updating it would change that copy too/);
  assert.equal(editor.state.features, features);
});

test('whole-component moves follow added and removed bodies while a lost individual target fails and Undo restores it', async (t) => {
  const { editor, evaluator } = editorOf();
  t.after(() => evaluator.dispose());
  const first = save(3, [plate(), pin()]);
  await insertFirst(editor, first);
  const original = componentForBody(assemblyOf(editor.state.metadata), 'f1').id;
  const shift = async (component, ids, delta) => {
    const feature = { ...move('f0', ids, delta), ...(component ? { components: [component] } : {}) };
    const result = await editor.insertFeatures([{ feature }]);
    assert.ok(result.ok, result.error);
    return result.ids[0];
  };
  const sourceMove = await shift(original, ['f1', 'f1.2'], [40, 0, 0]);
  const placed = await placeAgain(editor, evaluator, first);
  const own = (body) => `${placed.id}:${body}`;
  const placedMove = await shift(placed.component, [own('f1'), own('f1.2')], [0, 60, 0]);
  const added = await update(editor, save(4, [plate(), pin(), washer()]));
  assert.ok(added.ok, added.error);
  const washerId = `${added.ids[0]}.3`;
  const step = (id) => editor.state.features.find((feature) => feature.id === id);
  assert.deepEqual(step(sourceMove).bodies, ['f1', 'f1.2', washerId]);
  assert.deepEqual(step(placedMove).bodies, ['f1', 'f1.2', washerId].map(own));
  const washerBounds = boundsOf(run([{ ...insertFeature(save(4, [washer()])), id: 'f1' }]), 'f1');
  const offset = (x, y) => washerBounds.map((value, i) => value + [x, y, 0][i % 3]);
  near(boundsOf(editor.state.mesh, washerId), offset(40, 0), 1e-4, 'new washer on moved definition');
  near(boundsOf(editor.state.mesh, own(washerId)), offset(0, 60), 1e-4, 'new washer on moved placement');
  const detail = await shift(null, [own('f1.2')], [0, 0, 10]);
  const before = editor.state;
  const removed = await update(editor, save(5, [plate(), washer()]));
  assert.ok(removed.ok, removed.error);
  assert.deepEqual(step(sourceMove).bodies, ['f1', washerId]);
  assert.deepEqual(step(placedMove).bodies, ['f1', washerId].map(own));
  assert.deepEqual(step(detail).bodies, [own('f1.2')]);
  const errors = editor.state.featureStates.filter((state) => state.status === 'error');
  assert.equal(errors.length, 1);
  assert.match(errors[0].error, /no longer exists|missing/i);
  near(boundsOf(editor.state.mesh, own(washerId)), offset(0, 60), 1e-4, 'washer stays on placement');
  assert.ok(await editor.undo());
  assert.deepEqual(editor.state.features, before.features);
  assert.deepEqual(editor.state.metadata, before.metadata);
  assert.ok(editor.state.featureStates.every((state) => state.status === 'active'));
  near(boundsOf(editor.state.mesh, own('f1.2')), boundsOf(before.mesh, own('f1.2')), 1e-5, 'pin restored');
});
