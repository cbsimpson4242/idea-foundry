// The shared helpers that give a body's edge and face records their names (topology-names.js edgeRecordNames, face-names.js
// faceRecordNames: kernel.js meshBodies for the mesh and drawing-kernel.js for a drawing view's model table), called directly on the
// naming test models' exact bodies, against the mesh's records; and the edge resolver's index (topology-names.js edgeResolver), which
// must find what a walk over every edge finds, for the names of all three readings (unmarked, `full: true`, `full: 23`) and the nested
// copies of patterns and Mirror.
import assert from 'node:assert/strict';
import { before, test } from 'node:test';
import { readFile } from 'node:fs/promises';
import { makeBox } from 'replicad';
import { createDocumentEvaluator, initializeKernel } from '../src/kernel.js';
import { resolveFeatures } from '../src/document.js';
import { readExactBodies } from '../src/brep-transfer.js';
import { namesOf } from '../src/topology-names-kernel.js';
import { edgeRecordNames, edgeResolver, resolveEdge, resolveEdgeIn } from '../src/topology-names.js';
import { faceRecordNames } from '../src/face-names.js';
import { edgeMatches } from '../src/round.js';
import { copyOfPatterned, featuresJoined, laterJoin, mergedInstances, mirrorOfPatterned, mirroredBody, patternOfBodyAndCopy, patternOfMirrorJoined, patternOfMirrored, patternOfPatterned, rectangularBodies, threeBlocks, twoPatterns } from './naming-models.js';

before(async () => initializeKernel({ wasmBinary: await readFile(new URL(import.meta.resolve('replicad-opencascadejs/wasm'))) }));

const XY = { origin: 'XY' };
const imported = () => { const solid = makeBox([0, 0, 0], [10, 10, 10]); const geometry = solid.serialize(); solid.delete(); return { id: 'f9', type: 'import', name: 'Part', geometry: [geometry], source: { format: 'STEP' } }; };
// A Move's copy of a face-edited body (its names carry a copy prefix, and a face edit's names), and a pattern's copies of it and of a
// plain box (a pattern's copies carry their instance's names, version 23's alone).
const offsetCopies = () => {
  const box = { id: 'b1', type: 'box', operation: 'new', placement: XY, u: 0, v: 0, length: 10, width: 10, height: 5 };
  return [...threeBlocks(), { id: 'm1', type: 'move', bodies: ['f1'], t: [0, 100, 0], r: [0, 0, 0], pivot: [0, 0, 0], copy: true }, box,
    { id: 'b3', type: 'pattern', kind: 'rectangular', objectType: 'bodies', objects: ['b1', 'f1'], directions: [{ reference: { origin: 'Y' }, count: 3, spacing: 30 }] }];
};
const MODELS = {
  'three blocks': threeBlocks,
  'three blocks, longer': () => threeBlocks({ length: 40 }),
  'a later join': laterJoin,
  'a later join, joined': () => laterJoin({ reach: 15 }),
  'pattern copies': offsetCopies,
  'an imported body (no names)': () => [imported()],
  // Patterns and Mirror (tests/naming-models.js), with nested copies: each before and after an edit that renumbers or moves instances.
  'a pattern of bodies': () => rectangularBodies().steps,
  'a pattern of bodies, more': () => rectangularBodies({ count: 4, length: 24 }).steps,
  'a features pattern': () => featuresJoined().steps,
  'a features pattern, spaced': () => featuresJoined({ spacing: 12, count: 2 }).steps,
  'a mirrored body': () => mirroredBody().steps,
  'a mirrored body, moved': () => mirroredBody({ offset: 1, length: 12 }).steps,
  'a mirror of a patterned body': () => mirrorOfPatterned().steps,
  'a mirror of a patterned body, more': () => mirrorOfPatterned({ count: 4 }).steps,
  'a pattern of a mirrored feature': () => patternOfMirrored().steps,
  'a pattern of a mirrored feature, suppressed': () => patternOfMirrored({ suppressed: ['1,0'] }).steps,
  'a pattern of a mirrored body': () => patternOfMirrorJoined().steps,
  'a pattern of a mirrored body, fewer': () => patternOfMirrorJoined({ count: 2 }).steps,
  'a pattern of a body and its copy': () => patternOfBodyAndCopy().steps,
  'a pattern of a body and its copy, shifted': () => patternOfBodyAndCopy({ shift: 25 }).steps,
  'a copy of a patterned body': () => copyOfPatterned().steps,
  'a copy of a patterned body, more': () => copyOfPatterned({ count: 4 }).steps,
  'a pattern of a patterned body': () => patternOfPatterned().steps,
  'a pattern of a patterned body, fewer': () => patternOfPatterned({ count: 2 }).steps,
  'two patterns': () => twoPatterns().steps,
  'two patterns, more': () => twoPatterns({ count: 4 }).steps,
  'merged instances': () => mergedInstances().steps,
  'merged instances, apart': () => mergedInstances({ spacing: 6 }).steps,
};
// The pairs (picked on, resolved on) the resolver's index is compared on: each model on itself, and before and after its edit.
const PAIRS = [['three blocks', 'three blocks'], ['three blocks', 'three blocks, longer'], ['a later join', 'a later join'], ['a later join', 'a later join, joined'], ['pattern copies', 'pattern copies'], ['three blocks', 'pattern copies'],
  ...Object.keys(MODELS).slice(Object.keys(MODELS).indexOf('a pattern of bodies')).filter((what) => !what.includes(', '))
    .flatMap((what) => [[what, what], [what, Object.keys(MODELS).find((other) => other.startsWith(`${what}, `))]])];
// The mesh and the exact bodies (with their face name sets) of a model.
function evaluated(features) {
  const evaluator = createDocumentEvaluator();
  try {
    const resolved = resolveFeatures(features);
    const mesh = evaluator.evaluate(resolved);
    return { mesh, bodies: readExactBodies(evaluator.exactBodies(resolved).bodies) };
  } finally { evaluator.dispose(); }
}
const cache = new Map();
const modelOf = (what) => cache.get(what) ?? cache.set(what, evaluated(MODELS[what]())).get(what);

test('edgeRecordNames and faceRecordNames give every mesh record its name, prior name and version 22\'s name, named and unnamed bodies and copies alike', () => {
  const seen = { full: 0, prior: 0, unnamed: 0, copies: 0, patterned: 0, main: 0, instance: 0, nested: 0 };
  for (const what of Object.keys(MODELS)) {
    const { mesh, bodies } = modelOf(what);
    for (const body of bodies) {
      const sets = namesOf(body);
      const faces = mesh.faces.filter((face) => face.body === body.id);
      const edges = mesh.edges.filter((edge) => edge.body === body.id);
      const fits = sets && faces[0]?.faceCount === sets.length;
      const faceNames = faceRecordNames(faces.map((face) => ({ index: face.index, center: face.center })), fits ? sets : null);
      const edgeNames = edgeRecordNames(edges.map((edge) => ({ m: edge.m, faces: edge.faces })), fits ? sets : null);
      faces.forEach((face, at) => {
        assert.deepEqual(faceNames[at].name, face.name, `${what}: ${body.id} face ${face.index} name`);
        assert.deepEqual(faceNames[at].priorName, face.priorName, `${what}: ${body.id} face ${face.index} prior name`);
        assert.deepEqual(faceNames[at].mainName, face.mainName, `${what}: ${body.id} face ${face.index} version 22's name`);
      });
      edges.forEach((edge, at) => {
        assert.deepEqual(edgeNames[at].name, edge.name, `${what}: ${body.id} edge ${at} name`);
        assert.deepEqual(edgeNames[at].priorName, edge.priorName, `${what}: ${body.id} edge ${at} prior name`);
        assert.deepEqual(edgeNames[at].mainName, edge.mainName, `${what}: ${body.id} edge ${at} version 22's name`);
        if (edge.name?.full) seen.full++;
        if (edge.name?.full === 23) seen.instance++;
        if (edge.mainName !== undefined) seen.main++;
        if (edge.name?.faces.flat().some((name) => /^[^#:]+#[^#:]+:[^#:]+#[^#:]+:|^[^#:]+:copy#[^#:]+#[^#:]+:/.test(name))) seen.nested++;
        if (edge.priorName !== undefined) seen.prior++;
        if (edge.name?.faces.flat().some((name) => name.includes(':copy#'))) seen.copies++;
      });
      if (body.id.startsWith('b3:')) seen.patterned++;
      if (!sets) { seen.unnamed++; assert.ok(edges.every((edge) => !edge.name) && faces.every((face) => !face.name), `${what}: ${body.id} has no names`); }
    }
  }
  assert.ok(Object.values(seen).every((count) => count > 0), JSON.stringify(seen));
});

test('the edge resolver\'s index finds what a walk over every edge finds: the same edge, the same way, for every stored name', () => {
  let compared = 0;
  const kinds = new Set();
  const names = (what) => modelOf(what).mesh.edges;
  const nested = new Set();
  for (const [from, to] of PAIRS) {
    const stored = names(from).filter((edge) => edge.name);
    const after = modelOf(to).mesh.edges;
    for (const body of new Set(after.map((edge) => edge.body))) {
      const records = after.filter((edge) => edge.body === body);
      const indexed = edgeResolver(records), walked = edgeResolver(records);
      for (const edge of stored) {
        const { full: _mark, ...plain } = edge.name;
        // Its name as stored, under each of the three readings (unmarked: the release's names; `full: true`: version 22's; `full: 23`:
        // all of them), the release's name and version 22's (as that version stores it, marked `full`), and each away from where it was.
        const variants = [edge.name, plain, { ...plain, full: true }, { ...plain, full: 23 }, ...(edge.priorName ? [edge.priorName] : []), ...(edge.mainName ? [{ ...edge.mainName, full: true }] : [])];
        for (const name of variants) for (const shift of [0, 0.5]) {
          const ref = { a: edge.a.map((v) => v + shift), m: edge.m.map((v) => v + shift), b: edge.b.map((v) => v + shift), name };
          const fast = resolveEdgeIn(ref, indexed, edgeMatches);
          const slow = resolveEdge(ref, records, walked.names, edgeMatches, { prior: walked.prior, main: walked.main });
          assert.deepEqual(fast, slow, `${from} -> ${to}, body ${body}: ${JSON.stringify(name)} shifted ${shift}`);
          if (fast) kinds.add(fast.by);
          if (name.faces.flat().some((value) => (value.match(/#/g) ?? []).length > 1)) nested.add(from);
          compared++;
        }
      }
    }
  }
  assert.ok(compared > 1000 && kinds.has('name') && kinds.has('coordinates') && kinds.has('name-near'), `${compared} compared, found by ${[...kinds]}`);
  // Every nested-copy model was compared with names carrying more than one copy or instance prefix.
  for (const what of ['a mirror of a patterned body', 'a pattern of a mirrored feature', 'a pattern of a mirrored body', 'a pattern of a body and its copy', 'a copy of a patterned body', 'a pattern of a patterned body']) assert.ok(nested.has(what), `${what}: nested names compared`);
});
