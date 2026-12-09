import assert from 'node:assert/strict';
import { before, test } from 'node:test';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import * as kernel from '../src/kernel.js';
import { resolveFeatures } from '../src/document.js';
import { createEditor } from '../src/editor.js';
import { edgeReference, vertexReference } from '../src/construction.js';

before(async () => kernel.initializeKernel({ wasmBinary: await readFile(fileURLToPath(import.meta.resolve('replicad-opencascadejs/wasm'))) }));
const plane = (distance = 0) => ({ id: 'f1', type: 'plane', method: 'offset', support: { origin: 'XY' }, distance });
const box = (id, rest = {}) => ({ id, type: 'box', operation: 'new', placement: { construction: 'f1' }, u: 0, v: 0, length: 20, width: 20, height: 10, ...rest });
const combine = (rest = {}) => ({ id: 'f4', type: 'combine', target: 'f2', tools: ['f3'], operation: 'join', keep: false, ...rest });
const run = (session, doc) => session.evaluate(resolveFeatures(doc));
const fresh = doc => kernel.evaluateDocument(resolveFeatures(doc));

test('construction integration: cached plane-only histories remain empty and never invoke primitive builders', () => {
  const session = kernel.createDocumentEvaluator();
  const build = kernel.BUILDERS.box;
  kernel.BUILDERS.box = () => { throw new Error('a plane is not a primitive'); };
  try {
    for (const doc of [[plane()], [plane(20)], [plane(20), { id: 'f2', type: 'plane', method: 'offset', support: { construction: 'f1' }, distance: 5 }], [], [plane()]]) {
      assert.equal(run(session, doc), null);
    }
  } finally { kernel.BUILDERS.box = build; session.dispose(); }
});

test('construction integration: cached primitive previews reuse the prefix across planes and Combine', () => {
  const session = kernel.createDocumentEvaluator();
  const build = kernel.BUILDERS.box;
  const counts = new Map();
  kernel.BUILDERS.box = feature => { counts.set(feature.id, (counts.get(feature.id) ?? 0) + 1); return build(feature); };
  const history = [plane(), box('f2'), box('f3', { u: 10 }), combine(), { id: 'f5', type: 'plane', method: 'offset', support: { construction: 'f1' }, distance: 30 }];
  try {
    run(session, history);
    for (const height of [4, 6, 8]) run(session, [...history, box('f6', { placement: { construction: 'f5' }, height })]);
    assert.equal(counts.get('f2'), 1);
    assert.equal(counts.get('f3'), 1);
    assert.equal(counts.get('f6'), 3);
  } finally { kernel.BUILDERS.box = build; session.dispose(); }
});

test('construction integration: upstream and chained planes invalidate dependent Combine geometry with fresh-replay equivalence', () => {
  const session = kernel.createDocumentEvaluator();
  const doc = (distance, operation = 'join', keep = false) => [plane(distance), box('f2'),
    { id: 'f5', type: 'plane', method: 'offset', support: { construction: 'f1' }, distance: 2 },
    box('f3', { placement: { construction: 'f5' }, u: 10 }), combine({ operation, keep })];
  try {
    for (const program of [doc(0), doc(7), doc(7, 'cut'), doc(7, 'intersect', true), doc(0), [plane()], [], doc(0)]) {
      assert.deepEqual(run(session, program), fresh(program));
    }
    const mutable = doc(5);
    run(session, mutable);
    mutable[0].distance = 12;
    assert.deepEqual(run(session, mutable), fresh(mutable));
  } finally { session.dispose(); }
});

test('construction integration: Combine picking metadata stays fixed while untouched tools retain symbolic ownership', () => {
  const session = kernel.createDocumentEvaluator();
  const doc = [plane(), box('f2'), box('f3', { u: 10 }), combine({ keep: true })];
  try {
    run(session, doc);
    const mesh = run(session, [...doc, { id: 'f5', type: 'plane', method: 'offset', support: { origin: 'XY' }, distance: 40 }]);
    assert.deepEqual(mesh, fresh([...doc, { id: 'f5', type: 'plane', method: 'offset', support: { origin: 'XY' }, distance: 40 }]));
    assert.ok(mesh.faces.filter(f => f.body === 'f2').every(f => f.moved && f.ref === null));
    assert.ok(mesh.faces.filter(f => f.body === 'f3').every(f => !f.moved));
    const edge = mesh.edges.find(e => e.body === 'f2' && e.points.length === 6);
    assert.ok(edge?.moved);
    assert.ok(edgeReference(edge.a, edge.b, resolveFeatures(doc), { moved: edge.moved }).segment);
    const point = [edge.a, edge.b].find(p => p.some(value => Math.abs(value) > 1e-6));
    assert.ok(point, 'choose a non-origin vertex so the origin shortcut cannot mask fixed provenance');
    assert.deepEqual(vertexReference(point, resolveFeatures(doc), { moved: edge.moved }), { xyz: point });
    assert.deepEqual(vertexReference([0, 0, 0], resolveFeatures(doc), { moved: true }), { point: 'origin' });
    // Returned metadata cannot poison cached picking records.
    mesh.faces[0].moved = false;
    mesh.edges[0].moved = false;
    assert.deepEqual(run(session, doc), fresh(doc));
  } finally { session.dispose(); }
});

test('construction integration: cached editor retains a stranded Combine for repair and supports Undo/Redo', async () => {
  const session = kernel.createDocumentEvaluator();
  const editor = createEditor({ evaluate: async doc => session.evaluate(doc), cancel() {} });
  const add = async seed => { assert.equal(editor.begin(seed), true); assert.equal(await editor.apply(editor.state.draft), true); };
  try {
    await add(box('x', { placement: { origin: 'XY' } })); // f1 body
    await add({ ...plane(0), support: { origin: 'XY' } }); // f2 plane
    await add(box('x', { placement: { construction: 'f2' }, u: 10 })); // f3 body
    await add(combine({ target: 'f1', tools: ['f3'] })); // f4 Combine
    const accepted = editor.state;
    assert.equal(editor.begin(null, 1), true);
    const invalid = { ...editor.state.draft, distance: 40 };
    assert.equal(await editor.preview(invalid), true);
    editor.cancel();
    assert.deepEqual(editor.state.features, accepted.features);
    assert.equal(editor.state.mesh, accepted.mesh);
    editor.begin(null, 1);
    assert.equal(await editor.apply(invalid), true);
    assert.equal(editor.state.featureStates[3].status, 'error');
    assert.match(editor.state.featureStates[3].error, /connected|disconnected|touch|solid/i);
    await editor.undo();
    assert.deepEqual(editor.state.features, accepted.features);
    editor.begin(null, 1);
    const valid = { ...editor.state.draft, distance: 2 };
    assert.equal(await editor.preview(valid), true);
    assert.deepEqual(editor.state.previewMesh, fresh(accepted.features.map((f, i) => i === 1 ? valid : f)));
    editor.cancel();
    assert.deepEqual(editor.state.mesh, accepted.mesh);
    assert.equal(editor.begin(null, 1), true);
    assert.equal(await editor.apply({ ...editor.state.draft, distance: 2 }), true);
    assert.equal(await editor.undo(), true);
    assert.deepEqual(editor.state.features, accepted.features);
    assert.equal(await editor.redo(), true);
    assert.equal(editor.state.features[1].distance, 2);
  } finally { session.dispose(); }
});

test('construction integration: dependent all-consuming Cut yields null in cached plane previews, commit and history', async () => {
  const session = kernel.createDocumentEvaluator();
  const editor = createEditor({ evaluate: async doc => session.evaluate(doc), cancel() {} });
  try {
    for (const seed of [box('x', { placement: { origin: 'XY' } }), plane(5), box('x', { placement: { construction: 'f2' }, height: 20 }), combine({ target: 'f1', operation: 'cut' })]) {
      assert.equal(editor.begin(seed), true);
      assert.equal(await editor.apply(editor.state.draft), true);
    }
    assert.ok(editor.state.mesh);
    const accepted = editor.state.mesh;
    editor.begin(null, 1);
    const empty = { ...editor.state.draft, distance: 0 };
    assert.equal(await editor.preview(empty), true);
    assert.equal(editor.state.previewMesh, null);
    assert.equal(editor.state.previewFeature.distance, 0);
    editor.cancel();
    assert.equal(editor.state.mesh, accepted);
    editor.begin(null, 1);
    assert.equal(await editor.apply({ ...editor.state.draft, distance: 0 }), true);
    assert.equal(editor.state.mesh, null);
    assert.equal(await editor.undo(), true);
    assert.ok(editor.state.mesh);
    assert.equal(await editor.redo(), true);
    assert.equal(editor.state.mesh, null);
  } finally { session.dispose(); }
});

test('construction integration: terminal plane previews explicitly retain accepted geometry without worker replay', async () => {
  const session = kernel.createDocumentEvaluator();
  let evaluations = 0;
  const editor = createEditor({ evaluate: async doc => { evaluations++; return session.evaluate(doc); }, cancel() {} });
  try {
    editor.begin(box('x', { placement: { origin: 'XY' } }));
    assert.equal(await editor.apply(editor.state.draft), true);
    const accepted = editor.state.mesh;
    const calls = evaluations;
    editor.begin(plane(5));
    assert.equal(await editor.preview(editor.state.draft), true);
    assert.equal(evaluations, calls, 'reference-only previews do not replay solids');
    assert.ok(editor.state.previewMesh === accepted, 'a successful preview carries its authoritative mesh, including retained geometry');
    assert.equal(editor.state.previewFeature.distance, 5);
    editor.cancel();
    assert.equal(editor.state.mesh, accepted);
    assert.equal(editor.state.previewFeature, null);
  } finally { session.dispose(); }
});
