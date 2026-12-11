// Speed Up Pattern (src/pattern-speedup*.js) and the Combined default of new Features patterns, against the real OCCT kernel: the
// editor is driven in Node with the worker's evaluator, as tests/pattern-speed-benchmark.js does.
import assert from 'node:assert/strict';
import { before, test } from 'node:test';
import { readdir, readFile } from 'node:fs/promises';
import { createDocumentEvaluator, evaluateDocument, initializeKernel, patternBooleanReport, setPatternBooleans } from '../src/kernel.js';
import { resolveFeatures } from '../src/document.js';
import { createEditor } from '../src/editor.js';
import { parseProject, projectVersionFor, serializeProject } from '../src/project.js';
import {
  NEW_PATTERN_BOOLEANS, SLOW_PATTERN_MS, appearanceShifts, bodyDifferences, combinedDocument, combinesBooleans, createStepTimer, reportDifferences,
  slowCandidates, speedupCandidates, speedupRefusal, speedupSummary, speedupVerdict,
} from '../src/pattern-speedup.js';
import { CHECK_CANCELLED, ENGINE_REPLACED, speedUpPatterns } from '../src/pattern-speedup-session.js';
import { patternFromSession } from '../src/pattern-ui.js';

before(async () => initializeKernel({ wasmBinary: await readFile(new URL(import.meta.resolve('replicad-opencascadejs/wasm'))) }));

const box = (id, rest = {}) => ({ id, type: 'box', operation: 'new', placement: { origin: 'XY' }, u: 0, v: 0, length: 100, width: 60, height: 10, ...rest });
const cylinder = (id, rest = {}) => ({ id, type: 'cylinder', operation: 'new', placement: { origin: 'XY' }, u: 0, v: 0, diameter: 100, height: 10, ...rest });
const rect = (id, objects, rest = {}) => ({ id, type: 'pattern', kind: 'rectangular', objectType: 'features', objects, compute: 'identical', suppressed: [], directions: [{ reference: { origin: 'X' }, count: 6, spacing: 15 }, { reference: { origin: 'Y' }, count: 4, spacing: 14 }], ...rest });
const run = (features) => evaluateDocument(resolveFeatures(features));
const close = (a, b, tolerance = 1e-7) => Math.abs(a - b) <= tolerance * Math.max(1, Math.abs(a));

// A plate (f1) with a 10 × 10 pocket (f2) patterned 6 × 4 (f3), one Boolean per instance as every existing step.
const plate = box('f1');
const pocket = box('f2', { operation: 'cut', u: 5, v: 5, length: 10, width: 10, height: 6, lift: 5 });
const pockets = rect('f3', ['f2']);

// The editor of the app, on the worker's evaluator. `calls` counts the evaluations and checks the kernel was asked for.
function harness() {
  const evaluator = createDocumentEvaluator();
  const calls = { evaluate: 0, check: 0, replayed: [] };
  const kernel = {
    evaluate(resolved, options) {
      calls.evaluate++;
      try {
        const mesh = evaluator.evaluate(structuredClone(resolved), { ...options, timing: true });
        calls.replayed.push(Object.keys(mesh?.timing?.steps ?? {}));
        return Promise.resolve(mesh);
      } catch (error) { return Promise.reject(error); }
    },
    patternSpeedup(baseline, candidate, request) {
      calls.check++;
      try { return Promise.resolve(evaluator.patternSpeedup(structuredClone(baseline), structuredClone(candidate), structuredClone(request))); }
      catch (error) { return Promise.reject(error); }
    },
    endSession(id) { evaluator.endSession(id); },
    cancel() {},
  };
  const editor = createEditor(kernel);
  return { editor, kernel, calls, dispose: () => evaluator.dispose() };
}
async function opened(features, metadata = {}) {
  const h = harness();
  const loaded = await h.editor.load({ features, metadata });
  assert.equal(loaded.ok, true, loaded.error);
  return h;
}
const facesAt = (mesh, body, [x, y, z]) => mesh.faces.filter((face) => face.body === body && Math.abs(face.center[0] - x) < 1e-6 && Math.abs(face.center[1] - y) < 1e-6 && Math.abs(face.center[2] - z) < 1e-6);

test('a new Features pattern combines its Booleans by default, and gives the solid one Boolean per instance gives', () => {
  assert.equal(NEW_PATTERN_BOOLEANS, 'combined');
  // What the Pattern panel commits for a new Features pattern (pattern-ui.js buildPlainFeature with the session default).
  const fresh = { ...pockets, booleans: NEW_PATTERN_BOOLEANS };
  patternBooleanReport();
  const fast = run([plate, pocket, fresh]);
  assert.equal(patternBooleanReport().f3, 'combined');
  const slow = run([plate, pocket, pockets]);
  assert.ok(close(fast.volume, slow.volume) && close(fast.volume, 100 * 60 * 10 - 24 * 500));
  assert.equal(fast.faces.length, slow.faces.length);
  assert.equal(fast.edges.length, slow.edges.length);
  // It is saved as version 15; the same step without the choice is not.
  assert.equal(projectVersionFor([plate, pocket, fresh]), 15);
  assert.ok(projectVersionFor([plate, pocket, pockets]) < 15);
});

test('a new Features pattern that cannot combine (a Fillet, a new body, mixed Cut and Join) stores no Boolean choice and keeps its file version', () => {
  const fillet = { id: 'f2', type: 'round', body: 'f1', edges: [{ a: [0, 0, 10], m: [50, 0, 10], b: [100, 0, 10], d: [0, Math.SQRT1_2, -Math.SQRT1_2] }], kind: 'fillet', size: 2 };
  const boss = box('f4', { operation: 'join', u: 5, v: 5, length: 4, width: 4, height: 3, lift: 10 });
  const separate = box('f5', { u: 200, length: 5, width: 5, height: 5 });
  // What the Pattern panel commits for a new Features pattern: the session default, with Combined only where it applies.
  const committed = (features, objects) => patternFromSession('f9', {
    kind: 'rectangular', objectType: 'features', objects, suppressed: [], useDir2: false,
    directions: [{ reference: { origin: 'X' }, count: 3, spacing: 15, mode: 'spacing', distribution: 'one-direction' }],
    booleans: NEW_PATTERN_BOOLEANS, combines: combinesBooleans(features, objects),
  });
  for (const [features, objects] of [[[plate, fillet], ['f2']], [[plate, pocket, boss], ['f2', 'f4']], [[plate, separate], ['f5']]]) {
    const step = committed(features, objects);
    assert.equal(step.booleans, undefined, `a pattern of ${objects} stores no Boolean choice`);
    const version = projectVersionFor([...features, step]);
    assert.equal(version, projectVersionFor(features), 'the pattern adds nothing the file version must describe');
    assert.ok(version < 15);
  }
  // A pattern of Cut steps does combine, and is saved as version 15.
  const cut = committed([plate, pocket], ['f2']);
  assert.equal(cut.booleans, 'combined');
  assert.equal(projectVersionFor([plate, pocket, cut]), 15);
  // The pattern that stores no choice builds as it always did.
  const separated = run([plate, separate, committed([plate, separate], ['f5'])]);
  assert.ok(close(separated.volume, 100 * 60 * 10 + 3 * 125));
});

test('old files keep building exactly as before: an absent choice means one Boolean per instance', async () => {
  // Every fixture with a Features pattern, and a document saved before the default changed.
  const saved = serializeProject({ name: 'Pockets', features: [plate, pocket, pockets], timelinePosition: 3 });
  const documents = [{ name: 'saved pockets', text: saved }];
  for (const file of await readdir(new URL('./fixtures/', import.meta.url))) {
    if (!file.endsWith('.foundry.json')) continue;
    const text = await readFile(new URL(`./fixtures/${file}`, import.meta.url), 'utf8');
    if (/"objectType":\s*"features"/.test(text)) documents.push({ name: file, text });
  }
  assert.ok(documents.length >= 2, 'a fixture with a Features pattern');
  for (const { name, text } of documents) {
    const { features } = parseProject(text);
    const patterns = features.filter((feature) => feature.type === 'pattern' && feature.objectType === 'features');
    assert.ok(patterns.length, name);
    assert.ok(patterns.every((feature) => feature.booleans === undefined), `${name}: no choice is added on opening`);
    const asIs = run(features);
    try { setPatternBooleans('per-instance'); assert.deepEqual(run(features), asIs, `${name}: builds exactly as one Boolean per instance`); }
    finally { setPatternBooleans(null); }
    // Opening it in the editor changes nothing either.
    const h = await opened(features);
    try { assert.deepEqual(h.editor.state.features, features, `${name}: opened unchanged`); } finally { h.dispose(); }
  }
  // The fixture's own measured volume (tests/extrude-options-kernel.test.js) still holds.
  const legacy = parseProject(await readFile(new URL('./fixtures/legacy-extrude-v1.foundry.json', import.meta.url), 'utf8'));
  assert.ok(close(run(legacy.features).volume, 8844.424868393831, 1e-12));
});

test('which steps can be sped up, and the candidate document', () => {
  const join = cylinder('f4', { operation: 'join', u: 30, v: 30, diameter: 6, height: 8, lift: 10 });
  const features = [plate, pocket, pockets, join, rect('f5', ['f2', 'f4']), { ...rect('f6', ['f2']), booleans: 'combined' }, { ...rect('f7', ['f1']), objectType: 'bodies' }, rect('f8', ['f4'])];
  const states = features.map(() => ({ status: 'active', error: '' }));
  assert.equal(speedupRefusal(features, 2, states), '');
  assert.match(speedupRefusal(features, 4, states), /not all Cut or all Join/);
  assert.match(speedupRefusal(features, 5, states), /already combines/);
  assert.match(speedupRefusal(features, 6, states), /Bodies pattern/);
  assert.match(speedupRefusal(features, 0, states), /not a pattern/);
  assert.match(speedupRefusal(features, 2, states.with(2, { status: 'error', error: 'x' })), /repair/);
  assert.match(speedupRefusal(features, 2, states.with(2, { status: 'future', error: '' })), /marker/);
  assert.match(speedupRefusal([...features.slice(0, 2), { ...pockets, timelineSuppressed: true }], 2, states), /suppressed/);
  assert.deepEqual(speedupCandidates(features, states), [2, 7]);
  const next = combinedDocument(features, ['f3', 'f7']);
  assert.equal(next[2].booleans, 'combined');
  assert.equal(next[6], features[6], 'a Bodies pattern is never given the choice');
  assert.equal(next[0], features[0], 'other steps are the same objects');
  assert.equal(features[2].booleans, undefined, 'the document itself is untouched');
});

test('Speed Up Pattern converts a step whose later steps still build, as one Undo step, without building it twice', async () => {
  // A later Join on the plate's bottom face found by its plane (no face number), and a later cut box.
  const before = run([plate, pocket, pockets]);
  const [bottom] = facesAt(before, 'f1', [50, 30, 0]);
  assert.ok(bottom, 'the bottom face');
  const raise = { id: 'f4', type: 'extrude', body: 'f1', plane: bottom.plane, pivot: bottom.center, distance: 2, operation: 'join' };
  const notch = box('f5', { operation: 'cut', u: 90, v: 50, length: 20, width: 20, height: 20, lift: -5 });
  const h = await opened([plate, pocket, pockets, raise, notch]);
  try {
    const volume = h.editor.state.mesh.volume;
    const entry = h.editor.state.documentId;
    const outcome = await speedUpPatterns({ editor: h.editor, kernel: h.kernel, ids: ['f3'] });
    assert.deepEqual(outcome.converted, ['f3'], outcome.summary);
    assert.match(outcome.summary, /Pattern 1 now combines its Booleans/);
    assert.equal(h.editor.state.features[2].booleans, 'combined');
    assert.notEqual(h.editor.state.documentId, entry);
    assert.ok(close(h.editor.state.mesh.volume, volume, 1e-9), 'the same model');
    assert.ok(h.editor.state.featureStates.every((state) => state.status === 'active'));
    // The commit found the checked candidate: it replayed no step.
    assert.deepEqual(h.calls.replayed.at(-1), [], 'the commit reused the checked build');
    // One Undo step back to one Boolean per instance.
    assert.equal(await h.editor.undo(), true);
    assert.equal(h.editor.state.features[2].booleans, undefined);
    assert.equal(h.editor.state.documentId, entry);
    assert.equal(h.editor.state.canUndo, false);
  } finally { h.dispose(); }
});

test('a later step that refers to a renumbered face by its number refuses the conversion, and nothing changes', async () => {
  // The left wall of the second pocket (x = 20): its face number in the step as it is, and in the combined step.
  const wallAt = [20, 10, 7.5];
  const [old] = facesAt(run([plate, pocket, pockets]), 'f1', wallAt);
  const [renumbered] = facesAt(run([plate, pocket, { ...pockets, booleans: 'combined' }]), 'f1', wallAt);
  assert.ok(old && renumbered);
  assert.notEqual(old.index, renumbered.index, 'combining renumbers the wall');
  const fill = { id: 'f4', type: 'extrude', body: 'f1', plane: old.plane, pivot: old.center, faceRef: { index: old.index, center: old.center }, distance: 2, operation: 'join' };
  const h = await opened([plate, pocket, pockets, fill]);
  try {
    const document = h.editor.state.features;
    const entry = h.editor.state.documentId;
    const outcome = await speedUpPatterns({ editor: h.editor, kernel: h.kernel, ids: ['f3'] });
    assert.deepEqual(outcome.converted, []);
    assert.equal(outcome.refused.length, 1);
    assert.match(outcome.summary, /^Pattern 1 was left as it is: Extrude 1 would fail: .*no longer matches/);
    assert.equal(h.editor.state.features, document, 'nothing changed');
    assert.equal(h.editor.state.documentId, entry);
    assert.equal(h.editor.state.canUndo, false);
  } finally { h.dispose(); }
});

test('a later reference that would quietly take another edge or face is caught by the exact comparison, and refuses', async () => {
  // A pin patterned about a straight edge of the pocketed plate named by its edge number and the body's edge count (a parametric
  // edge LineRef, as a picked axis is stored): combining keeps the count and renumbers the pocket edges, so the same number
  // would name another edge and swing the pins about another line, without any step failing.
  const model = run([plate, pocket, pockets]);
  const edges = model.edges.filter((edge) => edge.body === 'f1');
  const index = edges.findIndex((edge) => [edge.a, edge.b].every((p) => Math.abs(p[0] - 20) < 1e-9 && Math.abs(p[2] - 10) < 1e-9));
  const combinedEdges = run([plate, pocket, { ...pockets, booleans: 'combined' }]).edges.filter((edge) => edge.body === 'f1');
  assert.ok(index >= 0 && combinedEdges.length === edges.length);
  assert.notDeepEqual(combinedEdges[index].m, edges[index].m, 'combining renumbers that edge');
  const pin = box('f4', { u: 40, v: 80, length: 4, width: 4, height: 4 });
  const pins = { id: 'f5', type: 'pattern', kind: 'circular', objectType: 'bodies', objects: ['f4'], compute: 'identical', suppressed: [], count: 3, angle: 90,
    axis: { kind: 'edge', body: 'f1', edge: index, n: edges.length, at: { point: edges[index].m, dir: [0, 1, 0] } } };
  const h = await opened([plate, pocket, pockets, pin, pins]);
  try {
    assert.ok(h.editor.state.featureStates.every((state) => state.status === 'active'), 'the document builds');
    const outcome = await speedUpPatterns({ editor: h.editor, kernel: h.kernel, ids: ['f3'] });
    assert.deepEqual(outcome.converted, [], outcome.summary);
    assert.match(outcome.summary, /^Pattern 1 was left as it is: Body (f4|f5:\S+): the (volume|bounding box|centre of mass)/);
    assert.equal(h.editor.state.features[2].booleans, undefined);
    assert.equal(h.editor.state.canUndo, false);
  } finally { h.dispose(); }
  // A face appearance on a pocket wall, named by its face number and the body's face count, would colour another wall.
  const [wall] = facesAt(model, 'f1', [20, 10, 7.5]);
  const appearance = { version: 1, custom: [], bodies: {}, components: {}, faces: [{ body: 'f1', index: wall.index, center: wall.center, n: wall.faceCount, appearance: 'plastic-glossy-red' }] };
  const coloured = await opened([plate, pocket, pockets], { appearance });
  try {
    const outcome = await speedUpPatterns({ editor: coloured.editor, kernel: coloured.kernel, ids: ['f3'] });
    assert.deepEqual(outcome.converted, []);
    assert.match(outcome.summary, /A face appearance would move to another face/);
  } finally { coloured.dispose(); }
  // Without the appearance the same document converts.
  const plain = await opened([plate, pocket, pockets]);
  try { assert.deepEqual((await speedUpPatterns({ editor: plain.editor, kernel: plain.kernel, ids: ['f3'] })).converted, ['f3']); } finally { plain.dispose(); }
});

test('from the palette: every eligible pattern is checked, the ones that pass are committed together, the others are named', async () => {
  // Two pocket patterns on two plates; a later fill refers to a pocket wall of the second by number; a third pattern overlaps
  // itself, so combining would not apply.
  const second = box('f4', { v: 100 });
  const pocket2 = box('f5', { operation: 'cut', u: 5, v: 105, length: 10, width: 10, height: 6, lift: 5 });
  const pockets2 = rect('f6', ['f5'], { directions: [{ reference: { origin: 'X' }, count: 6, spacing: 15 }] });
  const [wall] = facesAt(run([plate, pocket, pockets, second, pocket2, pockets2]), 'f4', [20, 110, 7.5]);
  const [moved] = facesAt(run([plate, pocket, pockets, second, pocket2, { ...pockets2, booleans: 'combined' }]), 'f4', [20, 110, 7.5]);
  assert.notEqual(wall.index, moved.index, 'combining renumbers the wall');
  const fill = { id: 'f7', type: 'extrude', body: 'f4', plane: wall.plane, pivot: wall.center, faceRef: { index: wall.index, center: wall.center }, distance: 2, operation: 'join' };
  const third = box('f8', { v: 200 });
  const slot = box('f9', { operation: 'cut', u: 5, v: 205, length: 10, width: 10, height: 6, lift: 5 });
  const overlapping = rect('f10', ['f9'], { directions: [{ reference: { origin: 'X' }, count: 4, spacing: 6 }] });
  const h = await opened([plate, pocket, pockets, second, pocket2, pockets2, fill, third, slot, overlapping]);
  try {
    const steps = [];
    const outcome = await speedUpPatterns({ editor: h.editor, kernel: h.kernel, onStep: (step) => steps.push(step) });
    assert.deepEqual(steps.map(({ id, done, total }) => [id, done, total]), [['f3', 0, 3], ['f6', 1, 3], ['f10', 2, 3]]);
    assert.deepEqual(outcome.converted, ['f3']);
    assert.deepEqual(outcome.refused.map(({ id }) => id), ['f6', 'f10']);
    assert.match(outcome.summary, /Pattern 1 now combines/);
    assert.match(outcome.summary, /Pattern 2 was left as it is: Extrude 1 would fail/);
    assert.match(outcome.summary, /Pattern 3 was left as it is: Combined Booleans would not apply: instances touch or overlap/);
    assert.deepEqual(h.editor.state.features.map((feature) => feature.booleans), [undefined, undefined, 'combined', undefined, undefined, undefined, undefined, undefined, undefined, undefined]);
    assert.equal(await h.editor.undo(), true);
    assert.equal(h.editor.state.canUndo, false, 'one Undo step');
    // Nothing left to offer: a second run converts nothing and says why.
    await h.editor.redo();
    const again = await speedUpPatterns({ editor: h.editor, kernel: h.kernel });
    assert.deepEqual(again.converted, []);
  } finally { h.dispose(); }
});

test('a step after the timeline marker is checked against the whole document; the marker stays where it is', async () => {
  const notch = box('f4', { operation: 'cut', u: 90, v: 50, length: 20, width: 20, height: 20, lift: -5 });
  const h = await opened([plate, pocket, pockets, notch]);
  try {
    await h.editor.setTimelinePosition(3);
    const outcome = await speedUpPatterns({ editor: h.editor, kernel: h.kernel, ids: ['f3'] });
    assert.deepEqual(outcome.converted, ['f3'], outcome.summary);
    assert.equal(h.editor.state.timelinePosition, 3);
    // A pattern after the marker is not offered.
    await h.editor.setTimelinePosition(2);
    assert.deepEqual(speedupCandidates(h.editor.state.features, h.editor.state.featureStates), []);
  } finally { h.dispose(); }
});

test('the comparison: solids, reports and face appearances, measured exactly', () => {
  const body = (rest = {}) => ({ id: 'b', kind: 'solid', valid: true, volume: 1000, area: 600, center: [5, 5, 5], bounds: [[0, 0, 0], [10, 10, 10]], edges: 12,
    faces: [0, 1, 2, 3, 4, 5].map((i) => ({ type: 'PLANE', center: [i, 0, 0], area: 100 })), ...rest });
  assert.deepEqual(bodyDifferences([body()], [body({ faces: [...body().faces].reverse() })]), [], 'faces in another order are the same faces');
  assert.deepEqual(bodyDifferences([body()], [body({ volume: 1000 * (1 + 5e-7) })]), [], 'within the tolerance');
  assert.match(bodyDifferences([body()], [body({ volume: 1001 })])[0], /volume would change/);
  assert.match(bodyDifferences([body()], [body({ bounds: [[0, 0, 0], [10, 10, 10.01]] })])[0], /bounding box/);
  assert.match(bodyDifferences([body()], [body({ center: [5, 5, 5.01] })])[0], /centre of mass/);
  assert.match(bodyDifferences([body()], [body({ valid: false })])[0], /no longer be a valid solid/);
  assert.match(bodyDifferences([body()], [body(), { ...body(), id: 'c' }])[0], /body count/);
  assert.match(bodyDifferences([body()], [body({ id: 'c' })])[0], /identities/);
  const moved = body({ faces: body().faces.map((face, i) => (i === 5 ? { ...face, center: [5, 1, 0] } : face)) });
  assert.match(bodyDifferences([body()], [moved])[0], /faces would not be the same/);
  assert.deepEqual(reportDifferences({ joints: { j: { frame: [1, 2, 3] } } }, { joints: { j: { frame: [1, 2, 3 + 1e-12] } } }), []);
  assert.equal(reportDifferences({ projections: { s: { points: [[0, 0]] } } }, { projections: { s: { points: [[0, 1]] } } }).length, 1);
  // A face appearance on the face numbered 2 (centre [2, 0, 0]): renumbering the faces moves it, unless its centre still matches.
  const renumbered = body({ faces: [body().faces[2], ...body().faces.filter((_, i) => i !== 2)] });
  const ref = { body: 'b', index: 2, center: [2, 0, 0], n: 6 };
  assert.equal(appearanceShifts([ref], [body()], [renumbered]).length, 1);
  assert.equal(appearanceShifts([ref], [body()], [body()]).length, 0);
  assert.equal(appearanceShifts([{ ...ref, center: [9, 9, 9], n: 7 }], [body()], [renumbered]).length, 0, 'a reference that applies to no face cannot move');
  const verdict = speedupVerdict({ base: { bodies: [body()], reports: {} }, next: { bodies: [renumbered], reports: {} }, combined: { p: 'combined' }, patterns: ['p'], appearances: [ref] });
  assert.equal(verdict.ok, false);
  assert.match(verdict.problems[0].text, /face appearance would move/);
  assert.match(speedupVerdict({ base: { bodies: [] }, next: { bodies: [] }, combined: { p: 'instances touch or overlap each other' }, patterns: ['p'] }).problems[0].text, /would not apply: instances touch/);
  assert.match(speedupSummary({}), /No pattern can be sped up/);
  assert.equal(speedupSummary({ converted: ['Pattern 1', 'Pattern 2', 'Pattern 4'] }), 'Pattern 1, Pattern 2 and Pattern 4 now combine their Booleans: the same solids, built faster.');
});

test('a slow eligible pattern is noticed from the progress of an opening', () => {
  let clock = 0;
  const timer = createStepTimer(() => clock);
  timer.progress({ phase: 'step', featureId: 'f1' }); clock += 10;
  timer.progress({ phase: 'step', featureId: 'f3' }); clock += SLOW_PATTERN_MS + 5;
  timer.progress({ phase: 'step', featureId: 'f4' }); clock += 20;
  timer.progress({ phase: 'display' }); clock += 500;
  const times = timer.finish();
  assert.deepEqual(times, { f1: 10, f3: SLOW_PATTERN_MS + 5, f4: 20 });
  assert.deepEqual(timer.finish(), {}, 'each operation is measured once');
  const notch = box('f4', { operation: 'cut', u: 90, v: 50, length: 20, width: 20, height: 20, lift: -5 });
  const features = [plate, pocket, pockets, notch];
  const states = features.map(() => ({ status: 'active', error: '' }));
  assert.deepEqual(slowCandidates(times, features, states), [{ id: 'f3', index: 2, ms: SLOW_PATTERN_MS + 5 }]);
  assert.deepEqual(slowCandidates({ f3: SLOW_PATTERN_MS - 1 }, features, states), [], 'a quick pattern gives no hint');
  assert.deepEqual(slowCandidates(times, combinedDocument(features, ['f3']), states), [], 'nor does one that already combines');
});

// A kernel whose checks are held until the test lets them go, as a long check in the worker: `release()` lets the next one answer
// from the real evaluator; aborting the signal rejects it as kernel-client.js does (Evaluation cancelled.).
function heldChecks(h) {
  const queue = [];
  const real = h.kernel.patternSpeedup.bind(h.kernel);
  h.kernel.engine = 1;
  h.kernel.patternSpeedup = (baseline, candidate, request, { signal } = {}) => new Promise((resolve, reject) => {
    if (signal?.aborted) { reject(Object.assign(new Error('Evaluation cancelled.'), { cancelled: true })); return; }
    const entry = { answer: () => real(baseline, candidate, request).then(resolve, reject), fail: (error) => reject(error) };
    signal?.addEventListener('abort', () => { queue.splice(queue.indexOf(entry), 1); reject(Object.assign(new Error('Evaluation cancelled.'), { cancelled: true })); }, { once: true });
    queue.push(entry);
  });
  const next = async () => { for (let tries = 0; !queue.length; tries++) { assert.ok(tries < 2000, 'a check was sent'); await new Promise((resolve) => setTimeout(resolve, 5)); } return queue.shift(); };
  return { release: async () => (await next()).answer(), fail: async (error) => (await next()).fail(error), get waiting() { return queue.length; } };
}
// Two plates with a pocket pattern each: two checks.
const twoPlates = [plate, pocket, pockets, box('f4', { v: 100 }), box('f5', { operation: 'cut', u: 5, v: 105, length: 10, width: 10, height: 6, lift: 5 }), rect('f6', ['f5'], { directions: [{ reference: { origin: 'X' }, count: 6, spacing: 15 }] })];

test('Cancel stops the check: nothing is changed, even after a pattern has passed, and the summary says so', async () => {
  const h = await opened(twoPlates);
  const before = h.editor.state;
  const held = heldChecks(h);
  const controller = new AbortController();
  const running = speedUpPatterns({ editor: h.editor, kernel: h.kernel, signal: controller.signal });
  await held.release(); // the first pattern passes
  for (let tries = 0; !held.waiting; tries++) { assert.ok(tries < 2000); await new Promise((resolve) => setTimeout(resolve, 5)); }
  controller.abort(); // during the second
  const outcome = await running;
  assert.equal(outcome.cancelled, true);
  assert.equal(outcome.committed, false);
  assert.equal(outcome.summary, CHECK_CANCELLED);
  assert.equal(h.editor.state.features, before.features, 'the document is untouched');
  assert.equal(h.editor.state.canUndo, false, 'no Undo step');
  assert.equal(h.calls.check, 1, 'only the first check was answered');
  // Cancelled before it starts: nothing is asked of the kernel.
  const early = await speedUpPatterns({ editor: h.editor, kernel: h.kernel, signal: AbortSignal.abort() });
  assert.equal(early.summary, CHECK_CANCELLED);
  assert.equal(held.waiting, 0);
  h.dispose();
});

test('an engine replaced during the check ends it with a note instead of starting it over on the fresh engine', async () => {
  // Replaced while a check runs (kernel-client.js rejects it with `replaced`; a crash or a stop the same way).
  for (const error of [{ replaced: true, message: 'The geometry engine was replaced while it was busy.' }, { crashed: true, message: 'The geometry engine stopped unexpectedly.' }, { cancelled: true, message: 'Evaluation cancelled.' }]) {
    const h = await opened(twoPlates);
    const held = heldChecks(h);
    const running = speedUpPatterns({ editor: h.editor, kernel: h.kernel });
    await held.release();
    await held.fail(Object.assign(new Error(error.message), error));
    const outcome = await running;
    assert.equal(outcome.summary, ENGINE_REPLACED);
    assert.equal(outcome.committed, false, 'the pattern that passed is not committed either');
    assert.equal(held.waiting, 0, 'no check is sent again');
    assert.equal(h.editor.state.canUndo, false);
    h.dispose();
  }
  // Replaced between two checks: the next one is not started on the fresh engine.
  const h = await opened(twoPlates);
  const held = heldChecks(h);
  // The engine is replaced as the second pattern's check is about to start.
  const running = speedUpPatterns({ editor: h.editor, kernel: h.kernel, onStep: ({ done }) => { if (done === 1) h.kernel.engine = 2; } });
  await held.release();
  const outcome = await running;
  assert.equal(outcome.summary, ENGINE_REPLACED);
  assert.equal(held.waiting, 0, 'the second check is never sent');
  assert.equal(h.editor.state.canUndo, false);
  h.dispose();
});
