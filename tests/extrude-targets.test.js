import assert from 'node:assert/strict';
import { before, test } from 'node:test';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { initializeKernel, evaluateDocument, createDocumentEvaluator } from '../src/kernel.js';
import { featureEqual, resolveFeatures, validateFeature } from '../src/document.js';
import { participatesIn, targetsText, toggleTarget, validateTargets, withTargets } from '../src/extrude-targets.js';
import { hiddenBodySet } from '../src/component-model.js';
import { PROJECT_VERSION, parseProject, projectVersionFor, serializeProject } from '../src/project.js';
import { createEditor } from '../src/editor.js';
import { analyzeSketch } from '../src/sketch-profiles.js';
import { multi } from './sketch-fixtures.js';

before(async () => initializeKernel({ wasmBinary: await readFile(fileURLToPath(import.meta.resolve('replicad-opencascadejs/wasm'))) }));

const near = (actual, expected, message = '') => assert.ok(Math.abs(actual - expected) <= 1e-3 * Math.max(1, Math.abs(expected)), `${message} ${actual} vs ${expected}`);
const box = (id, rest = {}) => ({ id, type: 'box', operation: 'new', placement: { origin: 'XY' }, u: 0, v: 0, length: 10, width: 10, height: 10, ...rest });
// A: a tall box (hidden in the user's report). B: a box beside it, touching A along x = 10. B's top face (z = 10) pushed up by 5 mm
// makes a prism that also touches A (its side lies on A's side), so the old Join fused A, B and the prism into one body named A.
const A = box('a', { height: 20 });
const B = box('b', { u: 10 });
const TOP_B = { body: 'b', plane: { axis: 'z', sign: 1, offset: 10 }, pivot: [15, 5, 10] };
const extrude = (rest = {}) => ({ id: 'x', type: 'extrude', ...TOP_B, distance: 5, operation: 'join', ...rest });
const run = (features) => evaluateDocument(resolveFeatures(features));
const volumes = (mesh) => Object.fromEntries(mesh.bodies.map((body) => [body.id, Math.round(body.volume * 1000) / 1000]));
const hiddenA = { assembly: { version: 1, components: [{ id: 'root', name: 'Root', parent: null }], owners: [], hiddenBodies: ['a'] } };

// ---- The field ----------------------------------------------------------------------------
test('targets are validated, compared and written only for Join, Cut and Intersect', () => {
  validateFeature(extrude({ targets: ['b'] }));
  validateFeature(extrude({ targets: ['b', 'a'] }));
  assert.throws(() => validateFeature(extrude({ targets: [] })), /at least one body/);
  assert.throws(() => validateFeature(extrude({ targets: ['b', 'b'] })), /same body twice/);
  assert.throws(() => validateFeature(extrude({ targets: [''] })), /invalid body/);
  assert.throws(() => validateFeature(extrude({ targets: 'b' })), /at least one body/);
  assert.throws(() => validateFeature(extrude({ operation: 'new', targets: ['b'] })), /Join, Cut and Intersect/);
  assert.throws(() => validateTargets({ operation: 'new-component', targets: ['b'] }), /Join, Cut and Intersect/);
  assert.equal(featureEqual(extrude({ targets: ['b'] }), extrude({ targets: ['b'] })), true);
  assert.equal(featureEqual(extrude({ targets: ['b'] }), extrude()), false);
  assert.equal(featureEqual(extrude({ targets: ['b', 'a'] }), extrude({ targets: ['a', 'b'] })), false, 'the order names the kept body');
  assert.deepEqual(withTargets(extrude(), ['b']).targets, ['b']);
  assert.equal('targets' in withTargets(extrude({ operation: 'new', targets: ['b'] }), ['b']), false);
  assert.equal('targets' in withTargets(extrude({ targets: ['b'] }), null), false);
  assert.deepEqual(withTargets(extrude(), []).targets, [], 'an emptied list is refused, never read as every body');
  assert.deepEqual(toggleTarget(['b'], 'a'), ['b', 'a']);
  assert.deepEqual(toggleTarget(['b', 'a'], 'b'), ['a']);
  assert.equal(targetsText(null), 'All');
  assert.equal(targetsText(['b']), '1 body');
  assert.equal(targetsText(['b', 'a']), '2 bodies');
  const takes = participatesIn(['a']);
  assert.equal(takes({ id: 'a' }), true);
  assert.equal(takes({ id: 'b', lineage: ['a'] }), true, 'a body merged from or split off a target takes part');
  assert.equal(takes({ id: 'b' }), false);
  assert.equal(participatesIn(null)({ id: 'z' }), true);
  const profile = { id: 'p', type: 'profile-extrude', sketch: 's', profiles: ['k'], operation: 'cut', distance: -5 };
  validateFeature({ ...profile, targets: ['a'] });
  assert.throws(() => validateFeature({ ...profile, operation: 'new', targets: ['a'] }), /Join, Cut and Intersect/);
});

// ---- The reported bug ------------------------------------------------------------------------
test('the old Join merges the face body into the first touched body (the reported bug, kept for old documents)', () => {
  // Today's behaviour without a list: B and its prism are fused into A and take A's id. With A hidden, all of B disappears.
  const mesh = run([A, B, extrude()]);
  assert.deepEqual(volumes(mesh), { a: 3500 });
  const ids = mesh.bodies.map((body) => body.id);
  assert.deepEqual([...hiddenBodySet(hiddenA.assembly, ids)], ['a'], 'the joined result is the hidden body');
});

test('a face Extrude Join on a body beside a hidden body keeps its own body, visible, and leaves the hidden one alone', () => {
  // A new face Extrude lists the face's own body (main.js beginExtrude): hidden A does not take part.
  const before = run([A, B]);
  const mesh = run([A, B, extrude({ targets: ['b'] })]);
  assert.deepEqual(mesh.bodies.map((body) => body.id), ['a', 'b'], 'both bodies stay, in their places');
  near(volumes(mesh).b, volumes(before).b + 500, 'B gains the 10 x 10 x 5 prism');
  near(volumes(mesh).a, volumes(before).a, 'A is unchanged');
  assert.deepEqual([...hiddenBodySet(hiddenA.assembly, mesh.bodies.map((body) => body.id))], ['a'], 'only A is hidden: B stays visible');
});

test('adding a body to Objects merges it into the face body, which keeps its id whatever the order', () => {
  for (const targets of [['b', 'a'], ['a', 'b']]) {
    const mesh = run([A, B, extrude({ targets })]);
    assert.deepEqual(volumes(mesh), { b: 3500 }, `targets ${targets}`);
  }
  // A body the prism does not reach is left alone even when listed.
  const far = box('c', { u: 40 });
  const mesh = run([A, B, far, extrude({ targets: ['b', 'c'] })]);
  assert.deepEqual(Object.keys(volumes(mesh)), ['a', 'b', 'c']);
  near(volumes(mesh).b, 1500);
  // No listed body reached: refused with a message naming Objects.
  assert.throws(() => run([A, B, far, extrude({ targets: ['c'] })]), /bodies in Objects/);
});

test('a face Extrude Cut only cuts the bodies in Objects, and is refused when they lose no material', () => {
  // A's top pushed 5 mm into A.
  const cutA = { id: 'p', type: 'extrude', body: 'a', plane: { axis: 'z', sign: 1, offset: 20 }, pivot: [5, 5, 20], distance: -5, operation: 'cut' };
  assert.throws(() => run([A, B, { ...cutA, targets: ['b'] }]), /bodies in Objects/);
  const mesh = run([A, B, { ...cutA, targets: ['a'] }]);
  assert.deepEqual(volumes(mesh), { a: 1500, b: 1000 });
});

test('a listed body split or merged upstream still resolves through its lineage', () => {
  // A cut splits C in two (c and c.2); listing c makes both pieces take part.
  const C = box('c', { length: 30, height: 10 });
  const slot = box('slot', { u: 10, length: 10, height: 10, operation: 'cut' });
  const split = run([C, slot]);
  assert.deepEqual(split.bodies.map((body) => body.id).sort(), ['c', 'c.2']);
  // A Join of a plate across the two pieces through a profile Extrude that lists `c`: both pieces take part and fuse.
  const s = multi([{ rect: [30, 10, 0, 0] }], { id: 'sk', placement: { frame: { axis: 'z', sign: 1, offset: 10 } } });
  const keys = analyzeSketch(s).profiles.map((profile) => profile.key);
  const plate = { id: 'pl', type: 'profile-extrude', sketch: 'sk', profiles: keys, distance: 5, operation: 'join', targets: ['c'] };
  const mesh = run([C, slot, s, plate]);
  assert.deepEqual(volumes(mesh), { c: 2000 + 1500 });
});

test('a fillet after a targeted Join resolves by name and follows an upstream resize (docs/TOPOLOGY_NAMING.md)', () => {
  // The edge between B's +u side and the prism's end cap, on the body that keeps B's id; B is then made longer or shorter, which
  // moves that edge: the fillet can only find it by its names, never by its stored coordinates.
  const blend = (mesh) => mesh.faces.filter((face) => face.round === 'r1').map((face) => face.center);
  for (const targets of [['b'], ['b', 'a']]) {
    const step = extrude({ targets });
    const mesh = run([A, B, step]);
    // B's +u side also carries the name of the prism side swept beside it (`x:side:b:+u`, face Extrude side names).
    const edges = mesh.edges.filter((edge) => edge.body === 'b' && JSON.stringify(edge.name?.faces) === JSON.stringify([['b:+u', 'x:side:b:+u'], ['x:end']]));
    assert.equal(edges.length, 1, `targets ${targets}: the named edge`);
    const { a, m, b, d, name } = edges[0];
    // The name as it was stored before face Extrude sides were named still finds the edge (its names meet the edge's).
    for (const stored of [name, { faces: [['b:+u'], ['x:end']] }]) {
      const fillet = { id: 'r1', type: 'round', body: 'b', kind: 'fillet', size: 1, edges: [{ a, m, b, d, name: stored }] };
      for (const length of [10, 14, 8]) {
        const [made] = blend(run([A, box('b', { u: 10, length }), step, fillet]));
        assert.ok(made && Math.abs(made[0] - (10 + length)) < 1 && Math.abs(made[2] - 15) < 1, `targets ${targets}, length ${length}: fillet at ${made}`);
      }
    }
  }
});

// ---- Sketch-profile Extrude ---------------------------------------------------------------
const sketchAt = (z, rect = [10, 10, 5, 0]) => multi([{ rect }], { id: 'sk', placement: { frame: { axis: 'z', sign: 1, offset: z } } });
const profileOf = (s, rest) => ({ id: 'ex', type: 'profile-extrude', sketch: s.id, profiles: analyzeSketch(s).profiles.map((profile) => profile.key), distance: 5, operation: 'join', ...rest });

test('a sketch-profile Join and Cut act on their listed bodies only', () => {
  // A 10 x 10 profile at z = 10 straddling A (x 0..10) and B (x 10..20): u 5..15.
  const s = sketchAt(10);
  const join = profileOf(s, { targets: ['b'] });
  const joined = volumes(run([A, B, s, join]));
  // The prism (x 5..15, z 10..15) overlaps A (x 5..10) and touches B's top: only B takes part.
  assert.deepEqual(Object.keys(joined), ['a', 'b']);
  near(joined.a, 2000);
  near(joined.b, 1500, 'the prism also overlaps A; with only B listed it is fused whole into B and A is left as it was');
  // Listing both: the first listed body keeps its id.
  assert.deepEqual(Object.keys(volumes(run([A, B, s, profileOf(s, { targets: ['b', 'a'] })]))), ['b']);
  assert.deepEqual(Object.keys(volumes(run([A, B, s, profileOf(s, { targets: ['a', 'b'] })]))), ['a']);
  // Cut down through both bodies: only the listed one loses material.
  const down = profileOf(s, { operation: 'cut', distance: -5, targets: ['b'] });
  const cut = volumes(run([A, B, s, down]));
  near(cut.a, 2000, 'A is not listed: never cut');
  near(cut.b, 1000 - 250);
  const both = volumes(run([A, B, s, { ...down, targets: ['a', 'b'] }]));
  near(both.a, 2000 - 250);
  near(both.b, 1000 - 250);
});

test('a new sketch-profile Extrude infers the shown bodies it reaches as its Objects, never a hidden one', () => {
  const s = sketchAt(10);
  const evaluator = createDocumentEvaluator();
  try {
    const features = resolveFeatures([A, B, s, profileOf(s, { operation: 'new', distance: -5 })]);
    // Down into both bodies: Cut, with both listed in body order.
    let result = evaluator.evaluate(features, { inferProfileOperation: 'ex', inferTargets: { hidden: [] } });
    assert.equal(result.operation, 'cut');
    assert.deepEqual(result.targets, ['a', 'b']);
    // A hidden: only B is cut, and A keeps its volume.
    result = evaluator.evaluate(features, { inferProfileOperation: 'ex', inferTargets: { hidden: ['a'] } });
    assert.equal(result.operation, 'cut');
    assert.deepEqual(result.targets, ['b']);
    near(volumes(result.mesh).a, 2000, 'the hidden body is not cut');
    near(volumes(result.mesh).b, 750);
    // Both hidden: nothing shown is reached, so it is a New Body.
    result = evaluator.evaluate(features, { inferProfileOperation: 'ex', inferTargets: { hidden: ['a', 'b'] } });
    assert.equal(result.operation, 'new');
    assert.deepEqual(result.targets, []);
    // An operation the user chose is kept (keepOperation): Join up from z = 10 lists B alone when A is hidden.
    const up = resolveFeatures([A, B, s, profileOf(s, { operation: 'join', distance: 5 })]);
    result = evaluator.evaluate(up, { inferProfileOperation: 'ex', keepOperation: true, inferTargets: { hidden: ['a'] } });
    assert.equal(result.operation, 'join');
    assert.deepEqual(result.targets, ['b']);
    assert.deepEqual(Object.keys(volumes(result.mesh)), ['a', 'b'], 'hidden A is not merged into the result');
    // Without inferTargets the inference is what it always was.
    result = evaluator.evaluate(features, { inferProfileOperation: 'ex' });
    assert.equal(result.operation, 'cut');
    assert.equal(result.targets, undefined);
  } finally { evaluator.dispose(); }
});

// ---- Old documents ----------------------------------------------------------------------------
test('documents without targets rebuild as before (body ids and volumes)', async () => {
  // Expected values were taken from the kernel before participating bodies existed.
  const project = parseProject(await readFile(fileURLToPath(new URL('./fixtures/legacy-extrude-v1.foundry.json', import.meta.url)), 'utf8'));
  const { features, timelinePosition } = project.document ?? project;
  const mesh = run(features.slice(0, timelinePosition ?? features.length));
  assert.deepEqual(volumes(mesh), { f2: 7344.425, f6: 1500 });
  const linked = parseProject(await readFile(fileURLToPath(new URL('./fixtures/pre-linked-parts-v13.foundry.json', import.meta.url)), 'utf8'));
  const doc = linked.document ?? linked;
  assert.deepEqual(volumes(run(doc.features.slice(0, doc.timelinePosition ?? doc.features.length))), { f1: 1500, f2: 1500 });
  // A Join of a face beside another body, saved without a list: merged as before, under the first touched body's id.
  assert.deepEqual(volumes(run([A, B, extrude()])), { a: 3500 });
});

// ---- File, editor ---------------------------------------------------------------------------
test('targets need file version 18 and survive Save and Open', () => {
  assert.ok(PROJECT_VERSION >= 18);
  assert.ok(projectVersionFor([A, B, extrude()]) < 18, 'a document without lists keeps its older version (17 is multi-body Move Face)');
  // An Import that replaces bodies (asset-features.js) has a `targets` field of its own: it does not need version 18.
  const replacing = { id: 'f2', type: 'import', name: 'Library part', geometry: ['brep'], targets: ['f1'] };
  assert.ok(projectVersionFor([{ ...A, id: 'f1' }, replacing]) < 18, 'only an Extrude\'s targets raise the version');
  const features = [{ ...A, id: 'f1' }, { ...B, id: 'f2' }, extrude({ id: 'f3', body: 'f2', targets: ['f2', 'f1'] })];
  assert.equal(projectVersionFor(features), 18);
  const text = serializeProject({ name: 'Objects', features, timelinePosition: features.length });
  assert.equal(JSON.parse(text).version, 18);
  const opened = parseProject(text);
  const reopened = (opened.document ?? opened).features;
  assert.deepEqual(reopened[2].targets, ['f2', 'f1']);
  assert.deepEqual(volumes(run(reopened)), { f2: 3500 });
  assert.throws(() => parseProject(text.replace('"version":18', `"version":${PROJECT_VERSION + 1}`).replace('"version": 18', `"version": ${PROJECT_VERSION + 1}`)), /newer Idea Foundry/);
});

test('the version-18 fixture opens with its Objects list and keeps the face body visible beside a hidden body', async () => {
  const text = await readFile(fileURLToPath(new URL('./fixtures/extrude-objects-v18.foundry.json', import.meta.url)), 'utf8');
  assert.equal(JSON.parse(text).version, 18);
  const project = parseProject(text);
  const { features, metadata, timelinePosition } = project.document ?? project;
  assert.deepEqual(features[2].targets, ['f2']);
  assert.equal(projectVersionFor(features), 18, 'saved again, it stays version 18');
  const mesh = run(features.slice(0, timelinePosition ?? features.length));
  assert.deepEqual(volumes(mesh), { f1: 2000, f2: 1500 });
  assert.deepEqual([...hiddenBodySet(metadata.assembly, mesh.bodies.map((body) => body.id))], ['f1'], 'only the hidden body is hidden');
  // An app that reads up to version 17 (before Objects) refuses the file rather than dropping the list and merging the bodies.
  assert.ok(JSON.parse(text).version > 17, 'the check that makes this app refuse version 19 makes a version-17 app refuse it');
});

test('Undo, Redo and a timeline re-edit keep targets', async () => {
  const kernel = { evaluate: async (features) => evaluateDocument(features), cancel() {} };
  const editor = createEditor(kernel);
  editor.begin(A); assert.equal(await editor.apply(A), true);
  editor.begin(B); assert.equal(await editor.apply(B), true);
  const [a, b] = editor.state.features.map((feature) => feature.id);
  const step = { type: 'extrude', body: b, plane: TOP_B.plane, pivot: TOP_B.pivot, distance: 5, operation: 'join', targets: [b] };
  assert.equal(editor.begin(step), true);
  assert.equal(await editor.apply({ ...step, id: editor.state.draft.id }), true);
  assert.deepEqual(editor.state.mesh.bodies.map((body) => body.id), [a, b]);
  near(editor.state.mesh.volume, 3500);
  await editor.undo();
  assert.equal(editor.state.features.length, 2);
  await editor.redo();
  assert.deepEqual(editor.state.features[2].targets, [b]);
  // Re-edit: add A to Objects; the result keeps B's id.
  assert.equal(editor.begin(null, 2), true);
  const edited = { ...editor.state.features[2], targets: [b, a] };
  assert.equal(await editor.preview(edited), true);
  assert.deepEqual(editor.state.previewMesh.bodies.map((body) => body.id), [b]);
  assert.equal(await editor.apply(edited), true);
  assert.deepEqual(editor.state.features[2].targets, [b, a]);
  assert.deepEqual(editor.state.mesh.bodies.map((body) => body.id), [b]);
  await editor.undo();
  assert.deepEqual(editor.state.features[2].targets, [b]);
  assert.deepEqual(editor.state.mesh.bodies.map((body) => body.id), [a, b]);
});
