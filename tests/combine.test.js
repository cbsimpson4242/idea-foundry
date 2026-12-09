import assert from 'node:assert/strict';
import { before, test } from 'node:test';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { initializeKernel, evaluateDocument, createDocumentEvaluator } from '../src/kernel.js';
import { describeFeature, featureEqual, featureName, isEdit, resolveFeatures, validateFeature } from '../src/document.js';
import { glyphFor } from '../src/timeline-icons.js';
import { createEditor } from '../src/editor.js';

before(async () => initializeKernel({ wasmBinary: await readFile(fileURLToPath(import.meta.resolve('replicad-opencascadejs/wasm'))) }));

// Boxes in a row along X, 10 deep and 10 tall unless said otherwise, so every expected
// volume below is an exact product of simple numbers.
const box = (id, u, length, rest = {}) => ({ id, type: 'box', operation: 'new', placement: { origin: 'XY' }, u, v: 0, length, width: 10, height: 10, ...rest });
const A = box('a', 0, 10); // x 0..10
const B = box('b', 5, 10); // x 5..15, overlaps A by 500
const U = box('u', 15, 10); // x 15..25, touches B but not A
const E = box('e', 0, 3); // x 0..3, inside A's end
const C = box('c', 20, 10); // x 20..30, far from A
const G = box('g', 8, 14); // x 8..22, bridges A and C
const FAR = box('far', 100, 5);
const combine = (rest = {}) => ({ id: 'k', type: 'combine', target: 'a', tools: ['b'], operation: 'join', keep: false, ...rest });
const run = (features) => evaluateDocument(resolveFeatures(features));
const volumes = (mesh) => Object.fromEntries(mesh.bodies.map(({ id, volume }) => [id, Math.round(volume * 1e6) / 1e6]));
const ids = (mesh) => mesh.bodies.map(({ id }) => id);

// ---- The feature record -------------------------------------------------------------
test('a combine is validated, compared and described like any feature', () => {
  validateFeature(combine());
  validateFeature(combine({ operation: 'cut', keep: true, tools: ['b', 'e'] }));
  validateFeature(combine({ operation: 'intersect' }));
  assert.throws(() => validateFeature(combine({ target: '' })), /target/);
  assert.throws(() => validateFeature(combine({ target: undefined })), /target/);
  assert.throws(() => validateFeature(combine({ tools: [] })), /at least one tool/);
  assert.throws(() => validateFeature(combine({ tools: undefined })), /at least one tool/);
  assert.throws(() => validateFeature(combine({ tools: ['b', ''] })), /tool/);
  assert.throws(() => validateFeature(combine({ tools: ['a'] })), /target.*tool|distinct/i);
  assert.throws(() => validateFeature(combine({ tools: ['b', 'b'] })), /distinct/i);
  assert.throws(() => validateFeature(combine({ operation: 'new' })), /operation/i);
  assert.throws(() => validateFeature(combine({ operation: 'merge' })), /operation/i);
  assert.throws(() => validateFeature(combine({ keep: 'yes' })), /Keep Tools/);
  assert.throws(() => validateFeature(combine({ keep: undefined })), /Keep Tools/);
  assert.equal(isEdit(combine()), true);
  assert.equal(featureEqual(combine(), combine()), true);
  assert.equal(featureEqual(combine({ tools: ['b', 'e'] }), combine({ tools: ['e', 'b'] })), true, 'the order tools were picked in does not matter');
  assert.equal(featureEqual(combine(), combine({ operation: 'cut' })), false);
  assert.equal(featureEqual(combine(), combine({ keep: true })), false);
  assert.equal(featureEqual(combine(), combine({ target: 'b', tools: ['a'] })), false);
  assert.equal(featureEqual(combine(), combine({ tools: ['b', 'e'] })), false);
  assert.equal(featureEqual(combine(), A), false);
  assert.equal(describeFeature(combine()), 'Combine · Join · 1 tool');
  assert.equal(describeFeature(combine({ operation: 'cut', tools: ['b', 'e'], keep: true })), 'Combine · Cut · 2 tools · Keep Tools');
  assert.equal(describeFeature(combine({ operation: 'intersect' })), 'Combine · Intersect · 1 tool');
  assert.equal(featureName([A, B, combine(), combine({ id: 'k2' })], 'k2'), 'Combine 2');
  assert.equal(glyphFor(combine()), 'combine');
  assert.deepEqual(resolveFeatures([A, B, combine()]).at(-1), combine(), 'a combine has no placement to resolve');
});

test('primitives accept Intersect (Box/Cylinder panel); unknown operations are still refused', () => {
  assert.doesNotThrow(() => validateFeature(box('x', 0, 5, { operation: 'intersect' })));
  assert.throws(() => validateFeature(box('x', 0, 5, { operation: 'subtract' })), /operation/i);
});

// ---- Join -----------------------------------------------------------------------------
test('Join fuses only the target and its tools, never an unrelated body that touches them', () => {
  const mesh = run([A, B, U, combine()]);
  assert.deepEqual(ids(mesh), ['a', 'u'], 'the tool is consumed, the unrelated body is untouched and the target keeps its id');
  assert.deepEqual(volumes(mesh), { a: 1500, u: 1000 });
});

test('Keep Tools retains the original tool bodies', () => {
  const mesh = run([A, B, U, combine({ keep: true })]);
  assert.deepEqual(ids(mesh), ['a', 'b', 'u']);
  assert.deepEqual(volumes(mesh), { a: 1500, b: 1000, u: 1000 });
});

test('Join accepts a last tool that bridges an initially disconnected pair, in any order', () => {
  for (const tools of [['c', 'g'], ['g', 'c']]) {
    const mesh = run([A, C, G, U, combine({ tools })]);
    assert.deepEqual(ids(mesh), ['a', 'u'], `tools ${tools}`);
    assert.deepEqual(volumes(mesh), { a: 3000, u: 1000 }, `tools ${tools}`);
  }
});

test('Join refuses a union that is not one connected solid, and consumes nothing', () => {
  assert.throws(() => run([A, C, combine({ tools: ['c'] })]), /OCCT combine failed: .*connected/);
  assert.throws(() => run([A, B, C, combine({ tools: ['b', 'c'] })]), /connected/);
  assert.throws(() => run([A, FAR, combine({ tools: ['far'], keep: true })]), /connected/);
});

test('Join of a tool that lies wholly inside the target still consumes the tool', () => {
  const inner = box('i', 2, 3, { width: 4, height: 4, v: 2 });
  const mesh = run([A, inner, combine({ tools: ['i'] })]);
  assert.deepEqual(volumes(mesh), { a: 1000 });
});

// ---- Cut ------------------------------------------------------------------------------
test('Cut subtracts the union of all tools from the target only', () => {
  const single = run([A, B, U, combine({ operation: 'cut' })]);
  assert.deepEqual(volumes(single), { a: 500, u: 1000 });
  const kept = run([A, B, U, combine({ operation: 'cut', keep: true })]);
  assert.deepEqual(volumes(kept), { a: 500, b: 1000, u: 1000 });
  const several = run([A, B, E, U, combine({ operation: 'cut', tools: ['b', 'e'] })]);
  assert.deepEqual(ids(several), ['a', 'u']);
  assert.deepEqual(volumes(several), { a: 200, u: 1000 });
});

test('Cut that splits the target gives deterministic, collision-safe ids', () => {
  const S = box('s', 0, 30);
  const slab = box('m', 10, 10, { v: -5, width: 20, height: 20 });
  const taken = box('s.2', 100, 5);
  const features = [S, slab, taken, combine({ target: 's', tools: ['m'], operation: 'cut' })];
  const mesh = run(features);
  assert.deepEqual(ids(mesh), ['s', 's.3', 's.2'], 'the first piece keeps the target id; the split skips the id already in use');
  assert.deepEqual(volumes(mesh), { s: 1000, 's.3': 1000, 's.2': 500 });
  assert.deepEqual(run(features).bodies, mesh.bodies, 'replaying gives the same ids');
  const plain = run([S, slab, combine({ target: 's', tools: ['m'], operation: 'cut' })]);
  assert.deepEqual(ids(plain), ['s', 's.2']);
});

test('Cut that removes the whole target consumes it, like a primitive Cut', () => {
  const big = box('big', -5, 20, { v: -5, width: 20, height: 20 });
  assert.deepEqual(ids(run([A, big, U, combine({ tools: ['big'], operation: 'cut' })])), ['u']);
  assert.deepEqual(ids(run([A, big, U, combine({ tools: ['big'], operation: 'cut', keep: true })])), ['big', 'u']);
});

test('Cut that removes nothing is refused', () => {
  assert.throws(() => run([A, FAR, combine({ tools: ['far'], operation: 'cut' })]), /Cut does not remove material/);
  const touching = box('t', 10, 5);
  assert.throws(() => run([A, touching, combine({ tools: ['t'], operation: 'cut' })]), /Cut does not remove material/);
});

// ---- Intersect --------------------------------------------------------------------------
test('Intersect keeps only the target volume inside the tools', () => {
  assert.deepEqual(volumes(run([A, B, U, combine({ operation: 'intersect' })])), { a: 500, u: 1000 });
  assert.deepEqual(volumes(run([A, B, U, combine({ operation: 'intersect', keep: true })])), { a: 500, b: 1000, u: 1000 });
});

test('Intersect with several tools keeps every disconnected piece as its own body', () => {
  const mesh = run([A, B, E, U, combine({ operation: 'intersect', tools: ['b', 'e'] })]);
  assert.deepEqual(ids(mesh), ['a', 'a.2', 'u']);
  assert.deepEqual(volumes(mesh), { a: 300, 'a.2': 500, u: 1000 }, 'the leftmost piece keeps the target id');
});

test('Intersect with no overlap is refused instead of committing an empty body', () => {
  assert.throws(() => run([A, FAR, combine({ tools: ['far'], operation: 'intersect' })]), /Intersect.*overlap/);
  const touching = box('t', 10, 5);
  assert.throws(() => run([A, touching, combine({ tools: ['t'], operation: 'intersect' })]), /Intersect.*overlap/);
});

// ---- References -------------------------------------------------------------------------
test('missing, self and duplicate references are refused', () => {
  assert.throws(() => run([A, B, combine({ target: 'zz' })]), /Body zz no longer exists/);
  assert.throws(() => run([A, B, combine({ tools: ['zz'] })]), /Body zz no longer exists/);
  assert.throws(() => run([A, B, combine({ tools: ['b', 'zz', 'yy'] })]), /Bodies zz, yy no longer exist/);
  assert.throws(() => run([A, B, combine({ tools: ['a'] })]), /distinct|target/i);
  assert.throws(() => run([A, B, combine({ tools: ['b', 'b'] })]), /distinct/i);
  assert.throws(() => run([A, B, combine({ tools: [] })]), /at least one tool/);
  assert.throws(() => run([combine()]), /Bodies a, b no longer exist/);
});

test('a consumed tool cannot be used again by a later feature', () => {
  const later = { id: 'm', type: 'move', bodies: ['b'], t: [0, 20, 0], r: [0, 0, 0], pivot: [10, 5, 5] };
  assert.throws(() => run([A, B, combine(), later]), /Body b no longer exists/);
  assert.deepEqual(ids(run([A, B, combine({ keep: true }), later])), ['a', 'b']);
});

// ---- Provenance and metadata --------------------------------------------------------------
test('changed target faces become fixed planes while untouched bodies keep their feature faces', () => {
  const mesh = run([A, B, U, combine({ keep: true })]);
  const flat = (id) => mesh.faces.filter((face) => face.body === id && face.plane);
  assert.ok(flat('a').length >= 5);
  assert.ok(flat('a').every((face) => face.ref === null), 'a combined target is no longer where any primitive built it');
  assert.ok(flat('b').every((face) => face.ref?.feature === 'b'), 'a kept tool is unchanged');
  assert.ok(flat('u').every((face) => face.ref?.feature === 'u'), 'an unrelated body is unchanged');
});

test('fillet provenance of the target and of untouched bodies survives a combine', () => {
  const edgeOf = (features, body, test) => run(features).edges.find((edge) => edge.body === body && test(edge));
  const rounded = (id, body, edge) => ({ id, type: 'round', body, edges: [{ a: edge.a, m: edge.m, b: edge.b, d: edge.d }], kind: 'fillet', size: 1 });
  const left = edgeOf([A], 'a', (edge) => Math.abs(edge.m[0]) < 1e-6 && Math.abs(edge.m[2] - 10) < 1e-6);
  const far = edgeOf([A, B, U], 'u', (edge) => Math.abs(edge.m[0] - 25) < 1e-6 && Math.abs(edge.m[2] - 10) < 1e-6);
  assert.ok(left && far);
  const features = [A, B, U, rounded('r1', 'a', left), rounded('r2', 'u', far), combine({ id: 'k' })];
  const mesh = run(features);
  assert.ok(mesh.faces.some((face) => face.body === 'a' && face.round === 'r1'), 'the target keeps the face its fillet made');
  assert.ok(mesh.faces.some((face) => face.body === 'u' && face.round === 'r2'), 'an unrelated body keeps its own');
});

// ---- Downstream features --------------------------------------------------------------------
test('Move, extrude and round work on a combined body', () => {
  const moved = run([A, B, U, combine(), { id: 'm', type: 'move', bodies: ['a'], t: [0, 20, 0], r: [0, 0, 0], pivot: [7.5, 5, 5] }]);
  assert.deepEqual(volumes(moved), { a: 1500, u: 1000 });
  const bounds = moved.faces.filter((face) => face.body === 'a').map((face) => face.bounds);
  assert.ok(Math.min(...bounds.map(({ min }) => min[1])) > 19.9, 'the combined body moved as one');

  const top = { axis: 'z', sign: 1, offset: 10 };
  const pushed = run([A, B, combine(), { id: 'x', type: 'extrude', body: 'a', plane: top, pivot: [7.5, 5, 10], distance: 5, operation: 'join' }]);
  assert.deepEqual(volumes(pushed), { a: 1500 + 15 * 10 * 5 });

  const joined = run([A, B, combine()]);
  const edge = joined.edges.find((item) => item.body === 'a' && Math.abs(item.m[0] - 15) < 1e-6 && Math.abs(item.m[2] - 10) < 1e-6);
  assert.ok(edge);
  const filleted = run([A, B, combine(), { id: 'r', type: 'round', body: 'a', edges: [{ a: edge.a, m: edge.m, b: edge.b, d: edge.d }], kind: 'fillet', size: 1 }]);
  assert.ok(filleted.volume < joined.volume);
  assert.ok(filleted.faces.some((face) => face.round === 'r'));
});

// ---- Cache vs fresh replay --------------------------------------------------------------------
test('cached evaluation agrees with a fresh replay across combine parameter, reference and upstream edits', () => {
  const session = createDocumentEvaluator();
  const wider = { ...B, length: 12 };
  const programs = [
    [A, B, U],
    [A, B, U, combine()],
    [A, B, U, combine({ operation: 'cut' })],
    [A, B, U, combine({ operation: 'intersect' })],
    [A, B, U, combine({ operation: 'intersect', keep: true })],
    [A, B, E, U, combine({ operation: 'cut', tools: ['b', 'e'] })],
    [A, B, E, U, combine({ operation: 'intersect', tools: ['e', 'b'] })],
    [A, wider, E, U, combine({ operation: 'intersect', tools: ['e', 'b'] })],
    [A, wider, E, U, combine({ tools: ['b', 'e'] })],
    [A, wider, E, U, combine({ target: 'b', tools: ['a'] })],
    [A, wider, U, combine({ operation: 'cut' })],
    [A, B, U],
    [A, B, U, combine({ keep: true }), { id: 'm', type: 'move', bodies: ['b'], t: [0, 30, 0], r: [0, 0, 0], pivot: [10, 5, 5] }],
    [A, B, U, combine({ keep: true })],
  ];
  try {
    for (const features of programs) {
      assert.deepEqual(session.evaluate(resolveFeatures(features)), run(features), JSON.stringify(features.at(-1)));
    }
  } finally { session.dispose(); }
});

test('a refused combine cannot poison the cache or the accepted prefix', () => {
  const session = createDocumentEvaluator();
  try {
    const accepted = [A, B, C, U];
    const first = session.evaluate(resolveFeatures(accepted));
    assert.throws(() => session.evaluate(resolveFeatures([...accepted, combine({ tools: ['c'] })])), /connected/);
    assert.throws(() => session.evaluate(resolveFeatures([...accepted, combine({ tools: ['zz'] })])), /no longer exists/);
    assert.deepEqual(session.evaluate(resolveFeatures(accepted)), first);
    for (const features of [[...accepted, combine()], [...accepted, combine({ operation: 'cut', keep: true })]]) {
      assert.deepEqual(session.evaluate(resolveFeatures(features)), run(features));
    }
  } finally { session.dispose(); }
});

// ---- Editor ----------------------------------------------------------------------------------
const real = { evaluate: async (resolved) => evaluateDocument(resolved), cancel() {} };
const seedOf = ({ id, ...rest }) => rest;
async function editorWith(...features) {
  const editor = createEditor(real);
  for (const feature of features) {
    assert.equal(editor.begin(seedOf(feature)), true);
    assert.equal(await editor.apply(editor.state.draft), true);
  }
  return editor;
}
const accepted = (editor) => volumes(editor.state.mesh);
const ids3 = ['f1', 'f2', 'f3'];

test('a combine session previews live and commits as one Undo step', async () => {
  const editor = await editorWith(A, B, U);
  const ready = editor.state.features;
  assert.deepEqual(ready.map(({ id }) => id), ids3);
  const request = { type: 'combine', target: 'f1', tools: ['f2'], operation: 'join', keep: false };
  assert.equal(editor.begin(request), true);
  assert.equal(editor.state.draft.id, 'f4');
  assert.equal(await editor.preview({ ...request, id: 'f4' }), true);
  assert.deepEqual(volumes(editor.state.previewMesh), { f1: 1500, f3: 1000 });
  assert.deepEqual(accepted(editor), { f1: 1000, f2: 1000, f3: 1000 }, 'the accepted model is untouched while previewing');
  assert.equal(await editor.preview({ ...request, id: 'f4', operation: 'cut' }), true);
  assert.deepEqual(volumes(editor.state.previewMesh), { f1: 500, f3: 1000 });
  assert.equal(editor.state.features.length, 3);
  assert.equal(editor.state.canUndo, false, 'history is locked while editing');
  assert.equal(await editor.apply({ ...request, id: 'f4', operation: 'cut', keep: true }), true);
  assert.equal(editor.state.features.length, 4);
  assert.deepEqual(accepted(editor), { f1: 500, f2: 1000, f3: 1000 });
  await editor.undo();
  assert.equal(editor.state.features.length, 3);
  assert.deepEqual(accepted(editor), { f1: 1000, f2: 1000, f3: 1000 });
  await editor.redo();
  assert.equal(editor.state.features.length, 4);
  assert.deepEqual(accepted(editor), { f1: 500, f2: 1000, f3: 1000 });
});

test('cancel and a refused combine leave the accepted history unchanged and retryable', async () => {
  const editor = await editorWith(A, C, G);
  const before = editor.state.features;
  const base = { type: 'combine', target: 'f1', tools: ['f2'], operation: 'join', keep: false };
  assert.equal(editor.begin(base), true);
  assert.equal(await editor.preview({ ...base, id: 'f4' }), false, 'a disconnected Join is refused by the kernel');
  assert.match(editor.state.error, /connected/);
  assert.equal(await editor.apply({ ...base, id: 'f4' }), false);
  assert.match(editor.state.error, /connected/);
  assert.deepEqual(editor.state.features, before);
  assert.ok(editor.state.draft, 'the session stays open so it can be retried');
  assert.equal(await editor.apply({ ...base, id: 'f4', tools: ['f2', 'f3'] }), true);
  assert.equal(editor.state.features.length, 4);
  assert.deepEqual(accepted(editor), { f1: 3000 });
  await editor.undo();
  assert.equal(editor.begin(base), true);
  editor.cancel();
  assert.deepEqual(editor.state.features, before);
  assert.equal(editor.state.draft, null);
});

test('re-editing a combine replays safe changes and keeps broken downstream steps for repair', async () => {
  const editor = await editorWith(A, B, U);
  const make = { type: 'combine', target: 'f1', tools: ['f2'], operation: 'cut', keep: true };
  assert.equal(editor.begin(make), true);
  assert.equal(await editor.apply({ ...make, id: 'f4' }), true);
  const later = { type: 'move', bodies: ['f2'], t: [0, 20, 0], r: [0, 0, 0], pivot: [10, 5, 5] };
  assert.equal(editor.begin(later), true);
  assert.equal(await editor.apply({ ...later, id: 'f5' }), true);
  assert.deepEqual(accepted(editor), { f1: 500, f2: 1000, f3: 1000 });
  const history = editor.state.features;

  // Keep Tools off consumes the body the Move needs: retain it as a repairable error.
  assert.equal(editor.begin(null, 3), true);
  assert.deepEqual(editor.state.draft.tools, ['f2']);
  assert.equal(await editor.apply({ ...editor.state.draft, keep: false }), true);
  assert.equal(editor.state.featureStates[4].status, 'error');
  assert.match(editor.state.featureStates[4].error, /Body f2 no longer exists/);
  assert.deepEqual(accepted(editor), { f1: 500, f3: 1000 });
  await editor.undo();
  assert.deepEqual(editor.state.features, history);
  assert.equal(editor.state.featureStates[4].status, 'active');
  assert.equal(editor.begin(null, 3), true);

  // The operation can change, and the Move still applies to the kept tool.
  assert.equal(await editor.apply({ ...editor.state.draft, operation: 'intersect' }), true);
  assert.deepEqual(accepted(editor), { f1: 500, f2: 1000, f3: 1000 });
  assert.equal(editor.state.features[3].operation, 'intersect');
  await editor.undo();
  assert.equal(editor.state.features[3].operation, 'cut');

  // Re-editing to tools that no longer include the Move's body is also fine with Keep Tools.
  assert.equal(editor.begin(null, 3), true);
  assert.equal(await editor.apply({ ...editor.state.draft }), true, 'an unchanged re-edit is not a history step');
  assert.equal(editor.state.canUndo, true);
});

test('the combine session can read the bodies that existed before it, even when it is re-edited mid-history', async () => {
  const editor = await editorWith(A, B, U);
  const make = { type: 'combine', target: 'f1', tools: ['f2'], operation: 'join', keep: false };
  assert.equal(editor.begin(make), true);
  assert.deepEqual(ids(await editor.inputMesh()), ['f1', 'f2', 'f3'], 'a new session starts from the accepted model');
  assert.equal(await editor.apply({ ...make, id: 'f4' }), true);
  assert.deepEqual(ids(editor.state.mesh), ['f1', 'f3']);
  assert.equal(editor.begin(null, 3), true);
  assert.deepEqual(ids(await editor.inputMesh()), ['f1', 'f2', 'f3'], 'a re-edit restores the model before the combine');
  editor.cancel();
  assert.equal(await editor.inputMesh(), null, 'there is nothing to read without a session');
});
