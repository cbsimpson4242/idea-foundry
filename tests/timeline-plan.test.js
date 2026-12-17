import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFile, readdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { extrudeBodies, isExtrude } from '../src/extrude.js';
import { multiBodyIds } from '../src/face-ops.js';
import { resolveFeatures, validateFeature } from '../src/document.js';
import { featureReferences, timelinePlan } from '../src/timeline.js';
import { parseProject } from '../src/project.js';
import { deepFreeze } from '../src/immutable.js';

// timelinePlan resolves each step once and takes over the unchanged steps of the plan before it (timeline.js). Its result must be
// exactly that of the plan it replaced, which resolved the whole accepted prefix again for every step: that planner is kept here,
// and both are compared over the project fixtures and over timelines generated from them and from a document with every kind of
// reference (sketches on faces and construction planes, axes, points, holes at points, patterns, mirrors, splits, joints and a
// motion link, moves of sketches), with steps suppressed, rolled back, broken, reordered, deleted, invalid and failed.
const sourceId = (id) => typeof id === 'string' ? id.split(/[:.]/)[0] : null;
function referencePlan(features, position, failures = new Map()) {
  const order = new Map(features.map((feature, index) => [feature.id, index]));
  const active = [];
  const accepted = new Set();
  const states = features.map((feature, index) => {
    if (index >= position) return { status: 'future', error: '' };
    if (feature.timelineSuppressed === true) return { status: 'suppressed', error: '' };
    let error = failures.get(feature.id) ?? '';
    const missing = [...featureReferences(feature)].filter((id) => !accepted.has(id));
    if (!error && missing.some((id) => order.has(id) && order.get(id) >= index)) error = 'A reference points to a later feature in the timeline (circular or forward reference).';
    if (!error && missing.length) {
      // (a Move Face of several bodies and a Press Pull across bodies name every body they change: face-ops.js multiBodyIds)
      const bodies = isExtrude(feature) ? extrudeBodies(feature) : multiBodyIds(feature) ?? feature.targets ?? feature.bodies ?? (feature.body ? [feature.body] : []);
      error = bodies.some((id) => missing.includes(sourceId(id)))
        ? `Body ${missing.join(', ')} no longer exists or is unavailable. Repair its source first.`
        : `Needs repair: source ${missing.join(', ')} no longer exists, is suppressed, or could not be rebuilt.`;
    }
    if (!error) {
      try {
        validateFeature(feature);
        resolveFeatures([...active, feature]);
      } catch (cause) { error = cause instanceof Error ? cause.message : String(cause); }
    }
    if (error) return { status: 'error', error };
    accepted.add(feature.id);
    active.push(feature);
    return { status: 'active', error: '' };
  });
  return { active, states, resolved: resolveFeatures(active) };
}

let compared = 0;
function same(features, position, failures, label) {
  const expected = referencePlan(features, position, failures);
  const actual = timelinePlan(features, position, failures);
  assert.deepEqual(actual.states, expected.states, `${label}: states`);
  assert.equal(actual.active.length, expected.active.length, `${label}: active steps`);
  actual.active.forEach((feature, index) => assert.equal(feature, expected.active[index], `${label}: active step ${index} is the document's own feature`));
  assert.deepEqual(actual.resolved, expected.resolved, `${label}: resolved features`);
  compared++;
  return actual;
}

// ---- a document with every kind of reference ---------------------------------------------------------------------------------
const box = (id, rest = {}) => ({ id, type: 'box', operation: 'new', placement: { origin: 'XY' }, u: 0, v: 0, length: 40, width: 30, height: 20, ...rest });
const cylinder = (id, rest = {}) => ({ id, type: 'cylinder', operation: 'new', placement: { origin: 'XY' }, u: 60, v: 5, diameter: 20, height: 30, ...rest });
const rectangle = (id, placement, w = 10, h = 8) => ({
  id, type: 'sketch', placement, constraints: [], next: 20,
  points: [{ id: 'p1', u: 0, v: 0 }, { id: 'p2', u: w, v: 0 }, { id: 'p3', u: w, v: h }, { id: 'p4', u: 0, v: h }],
  entities: [
    { id: 'e1', kind: 'line', a: 'p1', b: 'p2', construction: false }, { id: 'e2', kind: 'line', a: 'p2', b: 'p3', construction: false },
    { id: 'e3', kind: 'line', a: 'p3', b: 'p4', construction: false }, { id: 'e4', kind: 'line', a: 'p4', b: 'p1', construction: false },
  ],
});
const vertex = (body) => ({ kind: 'vertex', body, edge: 0, end: 'start', n: 12, at: [0, 0, 0] });
const face = (body) => ({ kind: 'face', body, face: 0, n: 6, at: { origin: [0, 0, 0], normal: [0, 0, 1] } });
const snap = (body) => ({ kind: 'snap', point: vertex(body), axis: face(body) });
const joint = (id, c1, b1, c2, b2, rest = {}) => ({ id, type: 'joint', motion: 'revolute', components: [c1, c2], bodies: [b1, b2], bodies1: [b1], origin1: snap(b1), origin2: snap(b2), ...rest });
const move = (id, rest) => ({ id, type: 'move', bodies: [], t: [0, 0, 0], r: [0, 0, 0], pivot: [0, 0, 0], ...rest });

function richDocument() {
  return [
    box('f1'),
    cylinder('f2'),
    box('f3', { placement: { face: { feature: 'f1', normal: '+z' } }, length: 10, width: 10, height: 5, operation: 'join' }),
    { id: 'f4', type: 'plane', method: 'offset', support: { origin: 'XY' }, distance: 12 },
    { id: 'f5', type: 'plane', method: 'offset', support: { construction: 'f4' }, distance: 3 },
    { id: 'f6', type: 'axis', method: 'axisEdge', edge: { edge: { feature: 'f1', faces: ['+x', '+y'] } } },
    { id: 'f7', type: 'point', method: 'pointVertex', vertex: { vertex: { feature: 'f1', faces: ['+x', '+y', '+z'] } } },
    rectangle('f8', { face: { feature: 'f1', normal: '+z' } }),
    rectangle('f9', { construction: 'f5' }, 6, 4),
    { id: 'f10', type: 'profile-extrude', sketch: 'f8', profiles: ['e1+e2+e3+e4'], operation: 'join', distance: 4 },
    move('f11', { sketches: ['f9'], t: [5, 0, 0] }),
    { id: 'f12', type: 'profile-extrude', sketch: 'f9', profiles: ['e1+e2+e3+e4'], operation: 'new', distance: 6 },
    { id: 'f13', type: 'round', body: 'f1', edges: [{ a: [40, 0, 20], m: [40, 15, 20], b: [40, 30, 20] }], kind: 'fillet', size: 1 },
    { id: 'f14', type: 'hole', placement: 'point', face: { kind: 'face', body: 'f1', index: 5, center: [20, 15, 20], planar: true }, point: [20, 15, 20], at: { construction: 'f7' }, holeType: 'simple', tap: 'simple', diameter: 3, extent: 'all' },
    { id: 'f15', type: 'pattern', kind: 'circular', objectType: 'bodies', objects: ['f12'], compute: 'identical', suppressed: [], axis: { construction: 'f6' }, count: 4, angle: 360 },
    { id: 'f16', type: 'mirror', objectType: 'bodies', objects: ['f2'], plane: { kind: 'plane', ref: { construction: 'f4' } }, operation: 'new' },
    { id: 'f17', type: 'split', body: 'f2', tool: { kind: 'plane', ref: { construction: 'f5' } }, extend: true },
    box('f18', { u: 100 }),
    box('f19', { u: 150 }),
    joint('f20', 'a', 'f1', 'b', 'f18', { drive: { rotate: 90 } }),
    joint('f21', 'c', 'f19', 'b', 'f18', { motion: 'slider' }),
    { id: 'f22', type: 'motion-link', joints: ['f20', 'f21'], dofs: ['rotate', 'slide'], values: [360, 10] },
    move('f23', { sketches: ['f8'], r: [0, 0, 30], pivot: [5, 5, 20] }),
    move('f24', { bodies: ['f19'], t: [0, 10, 0] }),
  ];
}

// ---- generated variants ------------------------------------------------------------------------------------------------------
function random(seed) {
  let state = seed >>> 0;
  return () => { state = (state * 1664525 + 1013904223) >>> 0; return state / 2 ** 32; };
}
const pick = (rand, list) => list[Math.floor(rand() * list.length)];
const MUTATIONS = {
  suppress: (doc, rand) => { const i = Math.floor(rand() * doc.length); doc[i] = { ...doc[i], timelineSuppressed: true }; },
  remove: (doc, rand) => { doc.splice(Math.floor(rand() * doc.length), 1); },
  reorder: (doc, rand) => { const i = Math.floor(rand() * doc.length); const j = Math.floor(rand() * doc.length); [doc[i], doc[j]] = [doc[j], doc[i]]; },
  moveLater: (doc, rand) => { const [item] = doc.splice(Math.floor(rand() * doc.length), 1); doc.splice(Math.floor(rand() * (doc.length + 1)), 0, item); },
  // A step that names a source that never existed, or itself.
  broken: (doc, rand) => { const i = Math.floor(rand() * doc.length); doc[i] = JSON.parse(JSON.stringify(doc[i]).replaceAll(`"${pick(rand, doc).id}"`, '"gone"')); },
  invalid: (doc, rand) => { const i = Math.floor(rand() * doc.length); doc[i] = { ...doc[i], length: -1, distance: Number.NaN, count: 0, diameter: -2 }; },
  duplicateId: (doc, rand) => { const i = Math.floor(rand() * doc.length); doc[i] = { ...doc[i], id: pick(rand, doc).id }; },
  facePlacement: (doc, rand) => { const i = Math.floor(rand() * doc.length); if (doc[i].placement) doc[i] = { ...doc[i], placement: { face: { feature: pick(rand, doc).id, normal: pick(rand, ['+z', '-z', '+x']) } } }; },
};
function variant(base, rand) {
  const doc = [...base];
  const count = Math.floor(rand() * 4);
  for (let n = 0; n < count && doc.length; n++) pick(rand, Object.values(MUTATIONS))(doc, rand);
  return doc;
}
const failuresFor = (doc, rand) => new Map(rand() < 0.3 && doc.length ? [[pick(rand, doc).id, 'The exact kernel could not build this step.']] : []);
const positionFor = (doc, rand) => (rand() < 0.6 ? doc.length : Math.floor(rand() * (doc.length + 2)));

// The project fixtures, and those of the face edits' old-file test (tests/fixtures/face-edits/).
async function fixtures() {
  const found = [];
  for (const folder of ['./fixtures/', './fixtures/face-edits/']) {
    const dir = fileURLToPath(new URL(folder, import.meta.url));
    const names = (await readdir(dir)).filter((name) => name.endsWith('.foundry.json')).sort();
    found.push(...await Promise.all(names.map(async (name) => ({ name, project: parseProject(await readFile(dir + name, 'utf8')) }))));
  }
  return found;
}

test('the rich document plans every step active, so the variants change real references', () => {
  const plan = same(richDocument(), richDocument().length, new Map(), 'rich');
  assert.deepEqual(plan.states.filter((state) => state.status !== 'active'), [], JSON.stringify(plan.states));
  assert.ok(plan.resolved.find((item) => item.id === 'f9').movedBy === 'f11', 'the moved sketch is replaced in the resolved list');
  assert.ok(plan.resolved.find((item) => item.id === 'f21').linkedBy === 'f22', 'the motion link drives its second joint');
});

test('the incremental planner equals the prefix-resolving planner on the fixtures and generated timelines', async () => {
  const bases = [...(await fixtures()).map(({ name, project }) => ({ name, features: project.features, position: project.timelinePosition })), { name: 'rich', features: richDocument() }];
  for (const { name, features, position } of bases) {
    same(features, position ?? features.length, new Map(), name);
    for (let at = 0; at <= features.length; at++) same(features, at, new Map(), `${name} rolled back to ${at}`);
    const rand = random(name.length * 7919 + features.length);
    for (let run = 0; run < 150; run++) {
      const doc = variant(features, rand);
      same(doc, positionFor(doc, rand), failuresFor(doc, rand), `${name} variant ${run}`);
    }
  }
  assert.ok(compared > 1000);
});

test('plans that take over the steps of the plan before them equal fresh plans', async () => {
  // Frozen documents as the editor holds them: an edit makes new objects for the steps it changes and shares the rest, so each
  // plan takes over the steps before the first one that differs from the last plan.
  const bases = [...(await fixtures()).map(({ project }) => project.features), richDocument()].map((features) => deepFreeze(features.map((feature) => ({ ...feature }))));
  const rand = random(42);
  for (let run = 0; run < 600; run++) {
    const base = pick(rand, bases);
    let doc = deepFreeze(variant(base, rand));
    const position = positionFor(doc, rand);
    const failures = failuresFor(doc, rand);
    same(doc, position, failures, `run ${run}`);
    same(doc, position, new Map(failures), `run ${run} planned again`);
    // The same document planned again with a different position or failures, then with one step edited.
    same(doc, positionFor(doc, rand), failuresFor(doc, rand), `run ${run} other position`);
    if (doc.length) {
      const at = Math.floor(rand() * doc.length);
      doc = deepFreeze(doc.map((feature, index) => (index === at ? { ...feature, ...(rand() < 0.5 ? { timelineSuppressed: true } : { name: 'edited' }) } : feature)));
      same(doc, position, failures, `run ${run} edited at ${at}`);
      doc = deepFreeze(variant(doc, rand));
      same(doc, positionFor(doc, rand), failures, `run ${run} edited again`);
    }
  }
});

test('a document that is not frozen is planned afresh even when the same objects change between plans', () => {
  const doc = richDocument();
  same(doc, doc.length, new Map(), 'first');
  doc[0].placement = { origin: 'XZ' };
  doc[7].placement = { face: { feature: 'f1', normal: '-z' } };
  same(doc, doc.length, new Map(), 'changed in place');
  doc[3].distance = -5;
  same(doc, doc.length, new Map(), 'an invalid step changed in place');
});

test('a step that fails after replacing earlier entries leaves the accepted steps as they were', () => {
  // The second sketch of the Move cannot be moved: the first was already replaced in the copy the step worked on.
  const doc = deepFreeze([...richDocument().slice(0, 9), move('f30', { sketches: ['f8', 'f1'], t: [1, 0, 0] }), { id: 'f31', type: 'profile-extrude', sketch: 'f8', profiles: ['e1+e2+e3+e4'], operation: 'new', distance: 2 }]);
  const plan = same(doc, doc.length, new Map(), 'failed sketch move');
  assert.equal(plan.states[9].status, 'error');
  assert.equal(plan.resolved.find((item) => item.id === 'f8').movedBy, undefined);
});

test('reference scan ignores bulk mesh buffers and keeps references in other fields', () => {
  const numeric = new Proxy([0, 1, 2], { ownKeys() { assert.fail('enumerated a mesh buffer'); } });
  const mesh = { type: 'mesh', id: 'f5', vertices: numeric, triangles: numeric, targets: ['f2'], placement: { body: 'f3.1' } };
  assert.deepEqual(featureReferences(mesh), new Set(['f2', 'f3']));
  assert.deepEqual(featureReferences({ type: 'other', vertices: [{ feature: 'f1' }] }), new Set(['f1']));
});
