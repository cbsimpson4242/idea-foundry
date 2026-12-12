// Names the release before the face edits stored resolve as that release resolves them (docs/TOPOLOGY_NAMING.md, "File format"):
// a stored name is matched against a face's names as that release gave them (this version's names without the ones it alone adds,
// JOINED_ONLY in the kernel) by that release's rules, and against all of a face's names for a name this version stored.
//
// The values are what that release gives: tests/fixtures/shell-notch2-main-values.json, made by running
// tests/shell-notch-main-generate.js on a checkout of the release (its `release` field: ac712ae, whose naming is that of f34c6e5, the
// base of the face-edit names), which also wrote the documents tests/fixtures/shell-notch2-main-*.foundry.json as it saves them. The
// six documents tests/fixtures/shell-notch-main-*.foundry.json were saved by the same release (tests/shell-thread-naming.test.js).
import assert from 'node:assert/strict';
import { before, test } from 'node:test';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { evaluateDocument, initializeKernel } from '../src/kernel.js';
import { resolveFeatures } from '../src/document.js';
import { parseProject, serializeProject } from '../src/project.js';
import { notchLonger, notchValues, secondNotch, slotRaised } from './shell-notch-main-generate.js';

before(async () => {
  await initializeKernel({ wasmBinary: await readFile(fileURLToPath(import.meta.resolve('replicad-opencascadejs/wasm'))) });
});

const run = (features) => evaluateDocument(resolveFeatures(features));
const want = JSON.parse(await readFile(new URL('./fixtures/shell-notch2-main-values.json', import.meta.url), 'utf8'));
const document = async (name) => {
  const text = await readFile(new URL(`./fixtures/${name}.foundry.json`, import.meta.url), 'utf8');
  return { text, project: parseProject(text) };
};
const spans = (values) => values.blends?.map((blend) => [blend.min[0], blend.max[0]]);
const savedAgain = ({ text, project }) => serializeProject({ name: project.name, features: project.features, metadata: project.metadata, timelinePosition: project.timelinePosition }, { now: new Date(project.savedAt), app: JSON.parse(text).app });

test('a second notch across G: the Fillets and the sketch that release stored on F, on G and on both resolve as it resolves them', async () => {
  // The block's front is F (x 0 to 25, e1 and the first e5 piece) and G (x 29 to 40); a second notch from x 33 to 36 cuts G into G1 and
  // G2. That release names F, G1 and G2 `f2:side:e5` alike, three faces against the two stored: the stored coordinates decide, so the
  // Fillet on F's top edge stays there (F has not moved), and the one on G's is refused (G's top edge is gone). This version names F
  // after both faces it covers: matched against all of F's names, G1 and G2 would be as many as stored and the Fillet on F would round
  // G1's edge.
  for (const key of ['f', 'g', 'both']) {
    const { project } = await document(`shell-notch-main-${key}`);
    assert.deepEqual(notchValues(secondNotch(project.features)), want[key].notched, `${key}: the second notch`);
  }
  assert.deepEqual(spans(want.f.notched), [[0, 25]], 'that release keeps the Fillet on F');
  assert.match(want.g.notched.message, /no longer exists/, 'and refuses the one on G');
  assert.match(want.both.notched.message, /no longer exists/);
  // The sketch on F (f5, a boss f6 on it) stays where it is: nothing is brought up to date.
  assert.equal(want.f.notched.refresh, null);
});

test('a second notch across G: a face Extrude and an Offset Face that release stored on F stay on F', async () => {
  for (const key of ['extrude', 'offset']) {
    const saved = await document(`shell-notch2-main-${key}`);
    const { features } = saved.project;
    assert.deepEqual(key === 'extrude' ? features[3].faceRef.name : features[3].faces[0].name, { faces: ['f2:side:e5'], index: 0, of: 2, axis: 0 }, `${key}: the name that release stored on F`);
    for (let at = 1; at <= features.length; at++) if (features[at - 1].type !== 'sketch') assert.deepEqual(notchValues(features.slice(0, at)), want[key].steps[features[at - 1].id], `${key}: the model after ${features[at - 1].id}`);
    assert.equal(savedAgain(saved), saved.text, `${key}: saved byte for byte the same`);
    assert.deepEqual(notchValues(secondNotch(features)), want[key].notched, `${key}: the second notch, as that release gives it`);
    assert.equal(want[key].notched.refresh, null, `${key}: that release leaves the face on F`);
  }
});

test('a Fillet that release stored by its order where no Shell and no face edit is: a coplanar box merged into one of the faces', async () => {
  // A slotted block whose top is two faces `f1:+n` (x 0 to 18 and 22 to 40), a box Joined at its back right, lower, and a Fillet on
  // the right front-top edge, stored as the second of two edges of the same names. The box made as tall as the block merges into the
  // right top piece, which then carries `f1:+n` and `f3:+n`: one edge is left with exactly the stored names, the left one, and that
  // release takes it. Every name here is one that release gives: this version gives the same answer, before and after the edit.
  const saved = await document('shell-notch2-main-slot');
  const { features } = saved.project;
  assert.deepEqual(features[3].edges[0].name, want.slot.stored);
  assert.deepEqual(want.slot.stored, { faces: [['f1:+n'], ['f1:-v']], index: 1, of: 2, axis: 0 });
  for (let at = 1; at <= features.length; at++) assert.deepEqual(notchValues(features.slice(0, at)), want.slot.steps[features[at - 1].id], `the model after ${features[at - 1].id}`);
  assert.deepEqual(spans(want.slot.steps.f4), [[22, 40]]);
  assert.equal(savedAgain(saved), saved.text, 'saved byte for byte the same');
  assert.deepEqual(notchValues(slotRaised(features)), want.slot.raised, 'after the box is raised, as that release gives it');
  assert.deepEqual(spans(want.slot.raised), [[0, 18]], 'that release takes the one edge left with exactly the stored names');
});

test('counts that match by coincidence give that release\'s answer', async () => {
  // e1 runs to x 20 (that release then names F `f2:side:e1`) and the second notch cuts G in two: G1 and G2 are the two faces named
  // `f2:side:e5`, as many as stored, though neither is F. That release takes the stored order among them: the Fillet stored on F
  // rounds G1's top edge, the one stored on G G2's. This version gives the same, and with e1 longer alone (one face of the stored
  // names left, G), the same as that release too: every Fillet on G's top edge.
  for (const key of ['f', 'g', 'both']) {
    const { project } = await document(`shell-notch-main-${key}`);
    assert.deepEqual(notchValues(secondNotch(notchLonger(project.features))), want[key].longerNotched, `${key}: e1 longer and the second notch`);
    assert.deepEqual(notchValues(notchLonger(project.features)), want[key].longer, `${key}: e1 longer`);
  }
  assert.deepEqual(spans(want.f.longerNotched), [[29, 33]]);
  assert.deepEqual(spans(want.g.longerNotched), [[36, 40]]);
  assert.deepEqual(spans(want.both.longerNotched), [[29, 33], [36, 40]]);
  assert.deepEqual(spans(want.f.longer), [[29, 40]]);
});

test('a Fillet picked now on F stores F\'s names and stays on F after the second notch and after e1 grows', async () => {
  const { project } = await document('shell-notch-main-f');
  const shelled = project.features.slice(0, 3);
  const mesh = run(shelled);
  const top = Math.max(...mesh.edges.map((edge) => edge.m[2]));
  const edge = mesh.edges.find((item) => item.body === 'f2' && Math.abs(item.m[2] - top) < 1e-9 && Math.abs(item.m[1]) < 1e-9 && Math.abs(item.m[0] - 12.5) < 1e-9);
  // F's names here (`f2:side:e1` beside `f2:side:e5`) are not the release's (`f2:side:e5` alone): stored marked.
  assert.deepEqual(edge.name, { faces: [['f2:end'], ['f2:side:e1', 'f2:side:e5']], full: true });
  const fillet = { ...project.features[3], edges: [{ a: edge.a, m: edge.m, b: edge.b, d: edge.d, name: edge.name }] };
  for (const [what, edit] of [['the second notch', secondNotch], ['e1 longer', notchLonger], ['both', (steps) => secondNotch(notchLonger(steps))]]) {
    assert.deepEqual(spans(notchValues(edit([...shelled, fillet]))), [[0, 25]], what);
  }
});

test('names built from a face-edited face (a face Extrude\'s sides, a Shell\'s walls) are this version\'s alone, as that release left them unnamed', async () => {
  // A box (f1) whose back is offset 2 mm (f2: that release left the face-edited box unnamed), its top pushed out as a new body (f3: the
  // sides beside the face-edited faces) and the box shelled closed (f4: walls offset from them). The names are shown as any, but
  // inside the kernel they carry JOINED_ONLY, so the names that release gave (none here) are read back without them.
  const { createDocumentEvaluator } = await import('../src/kernel.js');
  const { exactFaceReference } = await import('../src/face-reference.js');
  const { JOINED_ONLY, NEW_ONLY } = await import('../src/topology-names.js');
  const steps = [{ id: 'f1', type: 'box', operation: 'new', placement: { origin: 'XY' }, u: 0, v: 0, length: 20, width: 10, height: 10 }];
  const back = run(steps).faces.find((face) => JSON.stringify(face.name?.faces) === JSON.stringify(['f1:+v']));
  steps.push({ id: 'f2', type: 'offset-face', body: 'f1', faces: [{ index: back.index, center: back.center, plane: back.plane, name: { faces: ['f1:+v'] } }], distance: 2 });
  const top = run(steps).faces.find((face) => JSON.stringify(face.name?.faces) === JSON.stringify(['f1:+n']));
  steps.push({ id: 'f3', type: 'extrude', body: 'f1', plane: top.plane, pivot: [...top.center], faceRef: exactFaceReference(top, { named: true }), distance: 3, operation: 'new' });
  steps.push({ id: 'f4', type: 'shell', body: 'f1', faces: [], direction: 'inside', insideThickness: 1, outsideThickness: 0, kind: 'sharp', tangentChain: true });
  const evaluator = createDocumentEvaluator();
  try {
    const resolved = resolveFeatures(steps);
    const mesh = evaluator.evaluate(resolved);
    const shown = new Set(mesh.faces.flatMap((face) => face.name?.faces ?? []));
    assert.ok(shown.has('f3:beside:f1:+v') && shown.has('f4:inner:f1:+v'), [...shown].join(', '));
    const kept = evaluator.exactBodies(resolved).bodies.flatMap((item) => item.body.names?.faces ?? []).flat().filter(Boolean);
    const role = kept.filter((name) => /:(beside|inner|outer|rim):/.test(name));
    assert.ok(role.length >= 8, `${role.length} side and wall names`);
    assert.deepEqual(role.filter((name) => !name.endsWith(`${JOINED_ONLY}${NEW_ONLY}`)), [], 'every side and wall name is this version\'s alone');
    // The records say that release gave none of these faces a name.
    assert.ok(mesh.faces.filter((face) => face.name).every((face) => face.priorName === null || face.name.faces.every((name) => name === 'f3:end' || name === 'f3:start')), 'no face but the push\'s own caps had a name in that release');
  } finally { evaluator.dispose(); }
});
