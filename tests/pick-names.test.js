// The name a pick stores is one the two-way match finds the picked edge or face by (docs/TOPOLOGY_NAMING.md, "The pick-time check"):
// where a body has names the version before the face edits did not give, a record whose name that match would resolve to another
// edge or face (it decides among the names that version gave, and there another item has exactly the name) carries no name, or the
// name that version gave it where that one finds it, so a reference picked on it is never moved to the other at once.
import assert from 'node:assert/strict';
import { before, test } from 'node:test';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { createDocumentEvaluator, evaluateDocument, initializeKernel } from '../src/kernel.js';
import { resolveFeatures } from '../src/document.js';
import { exactFaceReference } from '../src/face-reference.js';
import { faceCandidates, faceNameIndex, pickCandidate, storedFaceName } from '../src/face-names.js';
import { edgeNames, priorEdgeNames, refreshEdgeRefs, resolveEdge } from '../src/topology-names.js';
import { edgeMatches } from '../src/round.js';
import { canonicalPlane, frameOf } from '../src/frames.js';
import { parseProject } from '../src/project.js';

before(async () => initializeKernel({ wasmBinary: await readFile(fileURLToPath(import.meta.resolve('replicad-opencascadejs/wasm'))) }));

const XY = { origin: 'XY' };
const run = (features) => evaluateDocument(resolveFeatures(features));
const sameName = (x, y) => JSON.stringify(x ?? null) === JSON.stringify(y ?? null);
// What a pick on an edge record stores (main.js edgeReferenceOf).
const edgeReferenceOf = ({ a, m, b, d, name }) => ({ a, m, b, d, ...(name ? { name: structuredClone(name) } : {}) });
// Press Pull of one flat face, as the interface picks it (tests/face-edit-naming.test.js pressPull).
function pressPull(id, face, mesh, distance) {
  const pieces = mesh.faces.filter((item) => item.body === face.body && item.index === face.index);
  const min = [0, 1, 2].map((axis) => Math.min(...pieces.map((item) => item.bounds.min[axis])));
  const max = [0, 1, 2].map((axis) => Math.max(...pieces.map((item) => item.bounds.max[axis])));
  const { normal, origin } = frameOf(face.plane);
  const centre = min.map((value, axis) => (value + max[axis]) / 2);
  const lift = normal.reduce((sum, component, axis) => sum + component * (centre[axis] - origin[axis]), 0);
  const pivot = centre.map((value, axis) => Math.round((value - normal[axis] * lift) * 1e4) / 1e4);
  const plane = face.plane.axis ? canonicalPlane({ ...face.plane, offset: Math.round(face.plane.offset * 1e4) / 1e4 }) : face.plane;
  return { id, type: 'face', body: face.body, plane, pivot, faceRef: exactFaceReference({ ...face, bounds: { min, max } }, { named: true }), distance, tilt: [0, 0] };
}

// Two blocks of one box: a box 20 x 10 x 10 (f1) cut through by a slot from x 9 to 11 (f2), which leaves two bodies, A (x 0 to 9,
// body f1) and B (x 11 to 20, body f1.2), whose faces both carry `f1:+n`, `f1:-v` and the rest; A's top pushed up 5 (f3: every face of
// A has only names the version before the face edits did not give); a block joined under both (f4, x 5 to 15, y 2 to 8, z -2 to 0),
// which makes them one body. A's top-front edge and B's then carry the same two names, `f1:+n` and `f1:-v`: A's only in this version.
const blocks = ({ push = 5, height = 10, slot = 9 } = {}) => {
  const steps = [
    { id: 'f1', type: 'box', operation: 'new', placement: XY, u: 0, v: 0, length: 20, width: 10, height },
    { id: 'f2', type: 'box', operation: 'cut', placement: { frame: { axis: 'z', sign: 1, offset: -1 } }, u: slot, v: -1, length: 2, width: 12, height: height + 2 },
  ];
  const cut = run(steps);
  const top = cut.faces.find((face) => face.body === 'f1' && sameName(face.name?.faces, ['f1:+n']));
  steps.push(pressPull('f3', top, cut, push));
  steps.push({ id: 'f4', type: 'box', operation: 'join', placement: { frame: { axis: 'z', sign: 1, offset: -2 } }, u: 5, v: 2, length: 10, width: 6, height: 2 });
  return steps;
};
const topFrontEdge = (mesh, x) => {
  const found = mesh.edges.filter((edge) => Math.abs(edge.m[1]) < 1e-9 && Math.abs(edge.m[0] - x) < 1e-9 && edge.m[2] > 5);
  assert.equal(found.length, 1, `one top-front edge at x ${x}`);
  return found[0];
};
const blendSpans = (mesh) => mesh.faces.filter((face) => face.name?.faces.some((name) => name.includes(':blend:'))).map((face) => [face.bounds.min, face.bounds.max].map((point) => point.map((value) => Math.round(value * 1e6) / 1e6 + 0)));

test('the two blocks: A\'s top-front edge carries B\'s names, which the version before the face edits gave B\'s edge alone', () => {
  const mesh = run(blocks());
  assert.deepEqual(mesh.bodies.map((body) => body.id), ['f1'], 'one body');
  const [a, b] = [topFrontEdge(mesh, 4.5), topFrontEdge(mesh, 15.5)];
  assert.deepEqual(b.name, { faces: [['f1:+n'], ['f1:-v']] });
  assert.equal(a.priorName, null, 'that version gave A\'s edge no name');
  // As the names are, A's edge is the first of two of these names; that name the two-way match finds on B's edge (the names that
  // version gave have it exactly there, and decide), so a pick on A's edge stores no name.
  assert.equal(a.name, undefined, 'a pick on A\'s edge stores no name');
});

test('a Fillet picked on A\'s top-front edge rounds A\'s edge, and the re-edit does not move it to B\'s', () => {
  const steps = blocks();
  const mesh = run(steps);
  const edge = topFrontEdge(mesh, 4.5);
  const fillet = { id: 'f5', type: 'round', body: 'f1', kind: 'fillet', size: 1, edges: [edgeReferenceOf(edge)] };
  assert.deepEqual(blendSpans(run([...steps, fillet])), [[[0, 0, 14], [9, 1, 15]]], 'A\'s edge, x 0 to 9 at the top of the push');
  const records = mesh.edges.filter((item) => item.body === 'f1');
  assert.equal(refreshEdgeRefs(fillet.edges, records, edgeMatches)[0], fillet.edges[0], 'the re-edit leaves it where it is');
  // An upstream edit that moves A's edge (the push 3 mm higher): the Fillet stored by coordinates alone does not find it, and gives
  // the repairable error, as an unnamed edge does (the version before the face edits left A's faces unnamed: the same there). It is
  // never taken to B's edge.
  const higher = blocks({ push: 8 });
  assert.throws(() => run([...higher, fillet]), /An edge this rounding sits on no longer exists/);
  // An upstream edit that leaves A's edge where it is (B's half longer) keeps the Fillet on A's edge.
  const wider = blocks().map((step) => (step.id === 'f1' ? { ...step, length: 24 } : step));
  assert.deepEqual(blendSpans(run([...wider, fillet])), [[[0, 0, 14], [9, 1, 15]]]);
});

test('a Fillet picked on B\'s top-front edge follows it by its name', () => {
  const steps = blocks();
  const edge = topFrontEdge(run(steps), 15.5);
  const fillet = { id: 'f5', type: 'round', body: 'f1', kind: 'fillet', size: 1, edges: [edgeReferenceOf(edge)] };
  assert.deepEqual(edge.name, { faces: [['f1:+n'], ['f1:-v']] });
  assert.deepEqual(blendSpans(run([...steps, fillet])), [[[11, 0, 9], [20, 1, 10]]]);
  // The slot 1 mm further right: B's edge now runs from x 12.
  assert.deepEqual(blendSpans(run([...blocks({ slot: 10 }), fillet])), [[[12, 0, 9], [20, 1, 10]]]);
});

test('a pick on A\'s top stores no name, a pick on B\'s top the name that version gave it, which follows B\'s top', () => {
  const steps = blocks();
  const mesh = run(steps);
  const tops = mesh.faces.filter((face) => face.normal === '+z' && face.center[2] > 5).sort((x, y) => x.center[0] - y.center[0]);
  assert.deepEqual(tops.map((face) => Math.round(face.center[2])), [15, 10]);
  // As the names are, both tops are `f1:+n` (A's first of two); that version named B's top alone. A's name (the first of two) would
  // be found among that version's names, where one face has it: the reference would be held at its stored centre (guarded), never
  // following A's top, and a plane reference would not be found at all. So A's top carries no name; B's the name that version gave it.
  assert.equal(tops[0].name, undefined, 'A\'s top');
  assert.deepEqual(tops[1].name, { faces: ['f1:+n'] }, 'B\'s top');
  // A face Extrude of B's top as a new body follows B's top when the box is made taller (B's top at 12, A's pushed top at 17).
  const push = { id: 'f5', type: 'extrude', body: 'f1', plane: tops[1].plane, pivot: [...tops[1].center], faceRef: exactFaceReference(tops[1], { named: true }), distance: 3, operation: 'new' };
  const taller = run([...blocks({ height: 12 }), push]);
  const pushed = taller.faces.filter((face) => face.body === 'f5');
  assert.ok(pushed.length > 0, 'the push is built');
  assert.equal(Math.round(Math.min(...pushed.map((face) => face.bounds.min[2])) * 1e6) / 1e6, 12, 'on B\'s top');
  assert.ok(taller.faceRefresh?.f5, 'and brought up to date');
});

// ---- The property -------------------------------------------------------------------------------------------------------------
// For every face and edge record a model hands the page, the name a pick on it stores, resolved on the same model by the kernel's own
// rules (its face name index and two-way match; its edge names and prior edge names, recomputed here from the body's face name sets
// as the kernel computes them for a Fillet), finds that record: or the record carries no name.
function checkPicks(features, what) {
  const evaluator = createDocumentEvaluator();
  let counts = { faces: 0, edges: 0, unnamed: 0 };
  try {
    const resolved = resolveFeatures(features);
    const mesh = evaluator.evaluate(resolved);
    const written = evaluator.exactBodies(resolved);
    assert.ok(written, `${what}: the exact bodies`);
    for (const { body } of written.bodies) {
      const sets = body.names?.faces ?? null;
      const faces = mesh.faces.filter((face) => face.body === body.id);
      const edges = mesh.edges.filter((edge) => edge.body === body.id);
      if (!sets) { assert.ok(faces.every((face) => !face.name) && edges.every((edge) => !edge.name), `${what}: ${body.id} has no names`); continue; }
      const index = faceNameIndex(sets);
      const centre = new Map(faces.map((face) => [face.index, face.center]));
      for (const face of faces) {
        if (!face.name) { counts.unnamed++; continue; }
        counts.faces++;
        const name = storedFaceName(face.name);
        const candidates = faceCandidates(name, index, (at) => centre.get(at));
        assert.ok(candidates, `${what}: ${body.id} face ${face.index} ${JSON.stringify(name)} finds a face`);
        const items = candidates.faces.map((at) => ({ index: at, center: centre.get(at) }));
        const found = pickCandidate(items, { index: face.index, center: face.center }, { guarded: Boolean(candidates.guarded) });
        assert.equal(found?.index, face.index, `${what}: ${body.id} face ${face.index} ${JSON.stringify(name)}`);
        assert.ok(!candidates.guarded && candidates.faces.length === 1, `${what}: ${body.id} face ${face.index} ${JSON.stringify(name)} is found by its name alone`);
      }
      const named = edgeNames(edges, sets);
      const prior = priorEdgeNames(edges, sets);
      edges.forEach((edge, at) => {
        if (!edge.name) { counts.unnamed++; return; }
        counts.edges++;
        const found = resolveEdge(edgeReferenceOf(edge), edges, named, edgeMatches, prior);
        assert.equal(found?.index, at, `${what}: ${body.id} edge at ${edge.m} ${JSON.stringify(edge.name)}`);
      });
    }
  } finally { evaluator.dispose(); }
  return counts;
}

const fixture = async (path) => parseProject(await readFile(new URL(`./fixtures/${path}.foundry.json`, import.meta.url), 'utf8')).features;

test('every name a pick stores finds its record: the two blocks', () => {
  const counts = checkPicks(blocks(), 'blocks');
  assert.ok(counts.faces >= 12 && counts.edges >= 20 && counts.unnamed >= 2, JSON.stringify(counts));
});

test('every name a pick stores finds its record: the shell notch models', async () => {
  for (const key of ['f', 'g', 'both', 'push', 'faceedit', 'faceedit-push']) {
    const features = await fixture(`shell-notch-main-${key}`);
    for (let at = 1; at <= features.length; at++) if (features[at - 1].type !== 'sketch') checkPicks(features.slice(0, at), `${key} to ${features[at - 1].id}`);
  }
  for (const key of ['extrude', 'offset', 'slot']) checkPicks(await fixture(`shell-notch2-main-${key}`), key);
});

test('every name a pick stores finds its record: the face-edit models', async () => {
  for (const key of ['move', 'shape']) {
    const features = await fixture(`face-edits/face-edits-${key}-main`);
    for (let at = 1; at <= features.length; at++) if (features[at - 1].type !== 'sketch') checkPicks(features.slice(0, at), `${key} to ${features[at - 1].id}`);
  }
});

test('every name a pick stores finds its record: a pattern of a face-edited body', () => {
  // A box whose top is offset 1 mm (Offset Face), patterned as a body three times along X, and the pattern of the block's two halves.
  const box = { id: 'b1', type: 'box', operation: 'new', placement: XY, u: 0, v: 0, length: 10, width: 6, height: 4 };
  const top = run([box]).faces.find((face) => sameName(face.name?.faces, ['b1:+n']));
  const offset = { id: 'b2', type: 'offset-face', body: 'b1', faces: [{ index: top.index, center: top.center, plane: top.plane, name: { faces: ['b1:+n'] } }], distance: 1 };
  const pattern = { id: 'b3', type: 'pattern', kind: 'rectangular', objectType: 'bodies', objects: ['b1'], directions: [{ reference: { origin: 'X' }, count: 3, spacing: 15 }] };
  checkPicks([box, offset, pattern], 'pattern of an offset box');
  const halves = { id: 'b4', type: 'pattern', kind: 'rectangular', objectType: 'bodies', objects: ['f1'], directions: [{ reference: { origin: 'Y' }, count: 2, spacing: 20 }] };
  checkPicks([...blocks(), halves], 'pattern of the two blocks');
});

// ---- A name the release saved, on a body a face edit inserted upstream leaves unnamed there --------------------------------------
test('a Fillet the release stored on a box, with an Offset Face inserted before it: by its name here, by coordinates there', () => {
  // The release (the version before the face edits) stores the Fillet on the box's top-front edge by its name, `f1:+n` and `f1:-v`.
  // An Offset Face of the box's back inserted before the Fillet leaves the box unnamed in that release, which then finds the edge by
  // its stored coordinates alone; here the box keeps its names (this version's alone, marked), so the name finds it: the same edge
  // the coordinates give at that moment, and after a further edit upstream (the box 2 mm taller) the edge where it is now, where that
  // release finds nothing at the stored coordinates and gives the repairable error (docs/TOPOLOGY_NAMING.md, "The prior view").
  const box = (height = 10) => ({ id: 'f1', type: 'box', operation: 'new', placement: XY, u: 0, v: 0, length: 20, width: 10, height });
  const mesh = run([box()]);
  const edge = topFrontEdge(mesh, 10);
  assert.deepEqual(edge.name, { faces: [['f1:+n'], ['f1:-v']] }, 'the name the release stores too');
  const fillet = { id: 'f2', type: 'round', body: 'f1', kind: 'fillet', size: 1, edges: [edgeReferenceOf(edge)] };
  const back = mesh.faces.find((face) => face.normal === '+y');
  // As the interface stores it on a primitive's face: its `source` follows the box (the release does the same).
  const offset = { id: 'f3', type: 'offset-face', body: 'f1', faces: [{ index: back.index, center: back.center, plane: back.plane, source: back.ref }], distance: 2 };
  const inserted = run([box(), offset]);
  const records = inserted.edges.filter((item) => item.body === 'f1');
  const byCoordinates = records.filter((record) => edgeMatches(record, fillet.edges[0]));
  assert.equal(byCoordinates.length, 1);
  assert.equal(refreshEdgeRefs(fillet.edges, records, edgeMatches)[0], fillet.edges[0], 'found where it was stored');
  assert.deepEqual(blendSpans(run([box(), offset, fillet])), [[[0, 0, 9], [20, 1, 10]]], 'the edge the coordinates give');
  assert.deepEqual(blendSpans(run([box(12), offset, fillet])), [[[0, 0, 11], [20, 1, 12]]], 'the edge where it is now');
});
