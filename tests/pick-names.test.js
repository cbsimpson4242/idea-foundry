// The name a pick stores finds the picked edge or face by name (docs/TOPOLOGY_NAMING.md, "Which names a reference was stored
// against"): where an item's names differ from those the release (the version before the face edits) gives it, a pick stores all of
// its names marked `full`, matched against all of the names; elsewhere the release's name, matched as the release matches it. And
// after an upstream edit, every stored reference finds the same item (told by its geometry) or none, never another.
import assert from 'node:assert/strict';
import { before, test } from 'node:test';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { createDocumentEvaluator, evaluateDocument, initializeKernel } from '../src/kernel.js';
import { resolveFeatures } from '../src/document.js';
import { exactFaceReference } from '../src/face-reference.js';
import { faceCandidates, faceNameIndex, faceNameRecords, planesAgree, sameFaceName, storedFaceName } from '../src/face-names.js';
import { rectangle } from './sketch-fixtures.js';
import { findNamedFace } from '../src/face-names-kernel.js';
import { readExactBodies } from '../src/brep-transfer.js';
import { edgeNames, mainEdgeNames, mainSets, priorEdgeNames, priorSets, publicNames, refreshEdgeRefs, resolveEdge, sameEdgeName } from '../src/topology-names.js';
import { edgeMatches } from '../src/round.js';
import { canonicalPlane, frameOf } from '../src/frames.js';
import { parseProject } from '../src/project.js';
import { shellFaceReference } from '../src/shell.js';
import { circularBodies, combinedPockets, copyOfPatterned, featuresJoined, laterJoin, mergedInstances, mirrorOfPatterned, mirroredBody, mirroredFeature, patternOfBodyAndCopy, patternOfMirrorJoined, patternOfMirrored, patternOfPatterned, rectangularBodies, threeBlocks, twoPatterns } from './naming-models.js';

before(async () => initializeKernel({ wasmBinary: await readFile(fileURLToPath(import.meta.resolve('replicad-opencascadejs/wasm'))) }));

const XY = { origin: 'XY' };
const run = (features) => evaluateDocument(resolveFeatures(features));
const sameName = (x, y) => JSON.stringify(x ?? null) === JSON.stringify(y ?? null);
// What a pick on an edge record stores (round-ui.js edgeReferenceOf).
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

test('the two blocks: A\'s and B\'s top-front edges are stored against all of their names, in order', () => {
  const mesh = run(blocks());
  assert.deepEqual(mesh.bodies.map((body) => body.id), ['f1'], 'one body');
  const [a, b] = [topFrontEdge(mesh, 4.5), topFrontEdge(mesh, 15.5)];
  // The release names B's edge `f1:+n` and `f1:-v` alone, A's not at all. B's name is the release's (an edge the earlier view names
  // keeps the name it gives, topology-names.js edgeNames): stored unmarked, found among the release's names, where it is alone. A's
  // is, as the names are, the first of two: stored marked, found among all of the names by its order.
  assert.equal(a.priorName, null, 'the release gives A\'s edge no name');
  assert.equal(b.priorName, undefined, 'B\'s name is the release\'s');
  assert.deepEqual(a.name, { faces: [['f1:+n'], ['f1:-v']], index: 0, of: 2, axis: 0, full: true });
  assert.deepEqual(b.name, { faces: [['f1:+n'], ['f1:-v']] });
});

test('a Fillet picked on A\'s top-front edge rounds A\'s edge and follows it by its name', () => {
  const steps = blocks();
  const mesh = run(steps);
  const edge = topFrontEdge(mesh, 4.5);
  const fillet = { id: 'f5', type: 'round', body: 'f1', kind: 'fillet', size: 1, edges: [edgeReferenceOf(edge)] };
  assert.deepEqual(blendSpans(run([...steps, fillet])), [[[0, 0, 14], [9, 1, 15]]], 'A\'s edge, x 0 to 9 at the top of the push');
  const records = mesh.edges.filter((item) => item.body === 'f1');
  assert.equal(refreshEdgeRefs(fillet.edges, records, edgeMatches)[0], fillet.edges[0], 'the re-edit leaves it where it is');
  // An upstream edit that moves A's edge (the push 3 mm higher): its name, the first of two, finds it where it is now.
  assert.deepEqual(blendSpans(run([...blocks({ push: 8 }), fillet])), [[[0, 0, 17], [9, 1, 18]]]);
  // An upstream edit that leaves A's edge where it is (B's half longer) keeps the Fillet on A's edge.
  const wider = blocks().map((step) => (step.id === 'f1' ? { ...step, length: 24 } : step));
  assert.deepEqual(blendSpans(run([...wider, fillet])), [[[0, 0, 14], [9, 1, 15]]]);
});

test('a Fillet picked on B\'s top-front edge follows it by its name', () => {
  const steps = blocks();
  const edge = topFrontEdge(run(steps), 15.5);
  const fillet = { id: 'f5', type: 'round', body: 'f1', kind: 'fillet', size: 1, edges: [edgeReferenceOf(edge)] };
  assert.deepEqual(edge.name, { faces: [['f1:+n'], ['f1:-v']] }, 'the release\'s name, unmarked');
  assert.deepEqual(blendSpans(run([...steps, fillet])), [[[11, 0, 9], [20, 1, 10]]]);
  // The slot 1 mm further right: B's edge now runs from x 12.
  assert.deepEqual(blendSpans(run([...blocks({ slot: 10 }), fillet])), [[[12, 0, 9], [20, 1, 10]]]);
});

test('a pick on A\'s top or B\'s stores all of its names, in order, and follows that top', () => {
  const steps = blocks();
  const mesh = run(steps);
  const tops = mesh.faces.filter((face) => face.normal === '+z' && face.center[2] > 5).sort((x, y) => x.center[0] - y.center[0]);
  assert.deepEqual(tops.map((face) => Math.round(face.center[2])), [15, 10]);
  // As the names are, both tops are `f1:+n` (A's first of two); the release names B's top alone so, A's not at all.
  assert.deepEqual(tops[0].name, { faces: ['f1:+n'], index: 0, of: 2, axis: 0, full: true }, 'A\'s top');
  assert.deepEqual(tops[1].name, { faces: ['f1:+n'], index: 1, of: 2, axis: 0, full: true }, 'B\'s top');
  assert.deepEqual(tops[1].priorName, { faces: ['f1:+n'] }, 'the release\'s name for B\'s top');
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
// rules (its face name index; its edge names and prior edge names, recomputed here from the body's face name sets as the kernel
// computes them for a Fillet), finds that record by its name (never by the coordinates or the guard): or the record carries no name.
// The name is marked `full` exactly where it is not the name the release gives the item, and `full: 23` exactly where it is not the
// name version 22 gives it (a pattern's or a Mirror's copy's names).
function checkPicks(features, what) {
  const evaluator = createDocumentEvaluator();
  let counts = { faces: 0, edges: 0, unnamed: 0, marked: 0, instances: 0 };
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
      const recordsOf = (list) => (list ? faceNameRecords(faces, list.map(publicNames)) : null);
      const views = { all: recordsOf(sets), prior: recordsOf(priorSets(sets)), main: recordsOf(mainSets(sets)) };
      for (const face of faces) {
        if (!face.name) { counts.unnamed++; continue; }
        counts.faces++;
        if (face.name.full) counts.marked++;
        if (face.name.full === 23) counts.instances++;
        // The names the release and version 22 give the face, from the body's names by the kernel's own views (a record carries them as
        // `priorName` / `mainName` where they differ, but for a copy's names alone, which neither gives).
        const at = faces.indexOf(face);
        const own = storedFaceName({ ...face.name, full: undefined });
        assert.deepEqual(own, storedFaceName(views.all[at]), `${what}: ${body.id} face ${face.index}'s name`);
        const release = views.prior ? views.prior[at] : views.all[at], kept = views.main ? views.main[at] : views.all[at];
        if (face.priorName !== undefined) assert.deepEqual(face.priorName, release, `${what}: ${body.id} face ${face.index}'s release name`);
        if (face.mainName !== undefined) assert.deepEqual(face.mainName, kept, `${what}: ${body.id} face ${face.index}'s version 22 name`);
        const mark = !sameFaceName(kept, views.all[at]) ? 23 : !sameFaceName(release, views.all[at]) ? true : undefined;
        assert.equal(face.name.full, mark, `${what}: ${body.id} face ${face.index} is marked where it differs from the release's, and from version 22's`);
        const name = storedFaceName(face.name);
        const candidates = faceCandidates(name, index, (at) => centre.get(at));
        assert.ok(candidates, `${what}: ${body.id} face ${face.index} ${JSON.stringify(name)} finds a face`);
        assert.ok(!candidates.guarded && candidates.faces.length === 1 && candidates.faces[0] === face.index, `${what}: ${body.id} face ${face.index} ${JSON.stringify(name)} is found by its name alone`);
      }
      const named = edgeNames(edges, sets);
      const prior = priorEdgeNames(edges, sets);
      const main = mainEdgeNames(edges, sets);
      edges.forEach((edge, at) => {
        if (!edge.name) { counts.unnamed++; return; }
        counts.edges++;
        if (edge.name.full) counts.marked++;
        if (edge.name.full === 23) counts.instances++;
        const mark = main && !sameEdgeName(main[at] ?? null, named[at]) ? 23 : prior && !sameEdgeName(prior[at] ?? null, named[at]) ? true : undefined;
        assert.equal(edge.name.full, mark, `${what}: ${body.id} edge at ${edge.m} is marked where it differs from the release's, and from version 22's`);
        const found = resolveEdge(edgeReferenceOf(edge), edges, named, edgeMatches, { prior, main });
        assert.deepEqual(found, { index: at, by: 'name' }, `${what}: ${body.id} edge at ${edge.m} ${JSON.stringify(edge.name)}`);
      });
    }
  } finally { evaluator.dispose(); }
  return counts;
}

// After an upstream edit (`after`, the same steps with an earlier one changed), every reference a pick stored on `before` finds the
// same item or none (the repairable error, or today's guard for a face), never another. The same item is told by geometry: `map`
// carries a point of the model before onto the model after (the coordinates the edit moves; straight edges and flat faces only): an
// edge is the one after that lies on the mapped line and holds the mapped midpoint, a face the one after facing the same way whose
// box holds the mapped centre on its plane. Edges are resolved as the kernel resolves a Fillet's (resolveEdge on the body of the
// same id); faces as the kernel resolves a face reference (findNamedFace on the exact bodies).
const close = (p, q, tolerance = 1e-6) => p.every((value, axis) => Math.abs(value - q[axis]) <= tolerance);
const onLine = (point, a, b) => {
  const d = b.map((value, axis) => value - a[axis]), length = Math.hypot(...d);
  const t = d.reduce((sum, value, axis) => sum + value * (point[axis] - a[axis]), 0) / (length * length);
  return close(a.map((value, axis) => value + t * d[axis]), point) ? t : null;
};
function sameEdgeAfter(edge, map, after) {
  const [a, b, m] = [map(edge.a), map(edge.b), map(edge.m)];
  return after.flatMap((other, at) => {
    if (onLine(other.a, a, b) === null || onLine(other.b, a, b) === null) return [];
    const t = onLine(m, other.a, other.b);
    return t !== null && t > 1e-9 && t < 1 - 1e-9 ? [at] : [];
  });
}
// (Faces square to an axis only: `normal` is '+x' ... '-z'.)
const sameFaceAfter = (face, map, after) => {
  const c = map(face.center), axis = 'xyz'.indexOf(face.normal[1]);
  return after.filter((other) => other.normal === face.normal && Math.abs(c[axis] - other.center[axis]) <= 1e-6
    && c.every((value, at) => value >= other.bounds.min[at] - 1e-6 && value <= other.bounds.max[at] + 1e-6));
};
function checkEdit(beforeFeatures, afterFeatures, map, what) {
  const counts = { same: 0, refused: 0 };
  const before = run(beforeFeatures);
  const evaluator = createDocumentEvaluator();
  let bodies = [];
  try {
    const resolved = resolveFeatures(afterFeatures);
    const after = evaluator.evaluate(resolved);
    bodies = readExactBodies(evaluator.exactBodies(resolved).bodies);
    for (const body of new Set(before.edges.map((edge) => edge.body))) {
      const mine = before.edges.filter((edge) => edge.body === body && edge.name);
      const now = bodies.find((item) => item.id === body);
      const records = after.edges.filter((edge) => edge.body === body);
      const sets = now?.names?.faces ?? null;
      for (const edge of mine) {
        // Every edge here is straight (its midpoint on the line of its ends): the geometry below tells the same edge.
        assert.ok(onLine(edge.m, edge.a, edge.b) !== null, `${what}: a straight edge`);
        const found = now && sets ? resolveEdge(edgeReferenceOf(edge), records, edgeNames(records, sets), edgeMatches, { prior: priorEdgeNames(records, sets), main: mainEdgeNames(records, sets) }) : null;
        if (!found) { counts.refused++; continue; }
        const same = sameEdgeAfter(edge, map, records);
        assert.ok(same.length === 1 && same[0] === found.index, `${what}: ${body} edge at ${edge.m} ${JSON.stringify(edge.name)} found ${found.by} at ${records[found.index].m}, the same edge is ${same.map((at) => records[at].m).join(' / ') || 'gone'}`);
        counts.same++;
      }
    }
    for (const face of before.faces.filter((item) => item.name && typeof item.normal === 'string' && Number.isInteger(item.index))) {
      const found = findNamedFace(bodies, face.body, storedFaceName(face.name), 'face', { index: face.index, center: face.center });
      if (!found) { counts.refused++; continue; }
      const record = after.faces.find((item) => item.body === found.body && item.index === found.index);
      const same = sameFaceAfter(face, map, after.faces.filter((item) => item.body === found.body));
      assert.ok(same.length === 1 && same[0] === record, `${what}: ${face.body} face ${face.index} ${JSON.stringify(face.name)} found at ${record?.center}, the same face is ${same.map((item) => item.center).join(' / ') || 'gone'}`);
      counts.same++;
    }
  } finally { bodies.forEach((body) => body.shape?.delete()); evaluator.dispose(); }
  return counts;
}
// A point carried by an edit that moves the coordinate `axis` from `from` to `to` (a face of the model moved along its normal).
const moving = (axis, from, to) => (point) => point.map((value, at) => (at === axis && Math.abs(value - from) < 1e-9 ? to : value));

const fixture = async (path) => parseProject(await readFile(new URL(`./fixtures/${path}.foundry.json`, import.meta.url), 'utf8')).features;

test('every name a pick stores finds its record: the two blocks', () => {
  const counts = checkPicks(blocks(), 'blocks');
  assert.ok(counts.faces >= 12 && counts.edges >= 20 && counts.marked >= 10 && counts.unnamed === 0, JSON.stringify(counts));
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

test('every name a pick stores finds its record: three blocks and a later join, before and after their upstream edits', () => {
  for (const [model, what] of [[threeBlocks(), 'three blocks'], [threeBlocks({ length: 40 }), 'three blocks, 40 long'], [laterJoin(), 'a later join'], [laterJoin({ reach: 15 }), 'a later join, joined']]) {
    const counts = checkPicks(model, what);
    assert.ok(counts.faces > 10 && counts.edges > 20 && counts.marked > 10, `${what}: ${JSON.stringify(counts)}`);
  }
});

test('after an upstream edit every reference a pick stored finds the same face or edge, or none', () => {
  const cases = [
    [threeBlocks(), threeBlocks({ length: 40 }), moving(0, 20, 40), 'three blocks, the box 40 long'],
    [laterJoin(), laterJoin({ reach: 15 }), moving(0, 7, 15), 'a later join, the join reaching B'],
    [blocks(), blocks({ push: 8 }), moving(2, 15, 18), 'two blocks, the push 3 mm higher'],
    [blocks(), blocks().map((step) => (step.id === 'f1' ? { ...step, length: 24 } : step)), moving(0, 20, 24), 'two blocks, B 4 mm longer'],
  ];
  for (const [before, after, map, what] of cases) {
    const counts = checkEdit(before, after, map, what);
    assert.ok(counts.same > 20, `${what}: ${JSON.stringify(counts)}`);
  }
});

// ---- A name the release saved, on a body a face edit inserted upstream leaves unnamed there --------------------------------------
test('a Fillet the release stored on a box, with an Offset Face inserted before it, resolves as the release resolves it', () => {
  // The release (the version before the face edits) stores the Fillet on the box's top-front edge by its name, `f1:+n` and `f1:-v`.
  // An Offset Face of the box's back inserted before the Fillet leaves the box unnamed in the release, which then finds the edge by
  // its stored coordinates alone. A name without the `full` mark is read against the names the release gives, so here too: the edge
  // the coordinates give, and after a further edit upstream (the box 2 mm taller) the repairable error, as in the release. A re-edit
  // of the Fillet that finds the edge takes the name a pick on it stores now (marked), which follows the edge from then on.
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
  assert.deepEqual(blendSpans(run([box(), offset, fillet])), [[[0, 0, 9], [20, 1, 10]]], 'the edge the coordinates give');
  assert.throws(() => run([box(12), offset, fillet]), /An edge this rounding sits on no longer exists/, 'by the release\'s names and coordinates: gone');
  // The re-edit: found by its coordinates where it was stored, it takes the name a pick there stores now.
  const [refreshed] = refreshEdgeRefs(fillet.edges, records, edgeMatches);
  assert.deepEqual(refreshed, { ...fillet.edges[0], name: { faces: [['f1:+n'], ['f1:-v']], full: true } });
  const edited = { ...fillet, edges: [refreshed] };
  assert.deepEqual(blendSpans(run([box(), offset, edited])), [[[0, 0, 9], [20, 1, 10]]]);
  assert.deepEqual(blendSpans(run([box(12), offset, edited])), [[[0, 0, 11], [20, 1, 12]]], 'by its name: the edge where it is now');
});

// ---- Patterns and Mirror (stage 2d) ------------------------------------------------------------------------------------------------
// A pattern's or a Mirror's copy carries its source's names under its instance (`p1#1,0:b1:+n`), of the names version 22 did not give:
// a pick on it stores them marked `full: 23`. For each model (tests/naming-models.js: a Rectangular pattern of a body, a Features
// pattern fused into its body, a Circular pattern, a Combined pattern, a Mirror of a body and of a feature) a Fillet and a sketch are
// picked on a copy (never the source); every record's stored name is found by name (checkPicks); after each upstream edit (the instance
// count up and down, the spacing or the angle or the plane changed, the source resized, a step inserted upstream) every reference picked
// before finds the same item, told by geometry, or none; and the Fillet rounds, and the sketch lies on, the same item of the same copy.
const blendFaces = (mesh) => mesh.faces.filter((face) => face.name?.faces.some((name) => name.includes(':blend:')));
const inside = (point, bounds, tolerance) => point.every((value, axis) => value >= bounds.min[axis] - tolerance && value <= bounds.max[axis] + tolerance);
const planeNormal = (face) => (face.plane ? frameOf(face.plane).normal : null);
// A rigid edit of a copy: `map` carries a point of the model before onto the model after, `turn(direction, point)` a direction at a
// point (identity: an edit that only slides or resizes). Faces are flat faces here, compared by their plane: the face after facing the mapped normal, whose plane
// holds the mapped centre and whose box holds it.
function checkRigidEdit(beforeFeatures, afterFeatures, map, turn, what) {
  const counts = { same: 0, refused: 0 };
  const before = run(beforeFeatures);
  const evaluator = createDocumentEvaluator();
  let bodies = [];
  try {
    const resolved = resolveFeatures(afterFeatures);
    const after = evaluator.evaluate(resolved);
    bodies = readExactBodies(evaluator.exactBodies(resolved).bodies);
    for (const body of new Set(before.edges.map((edge) => edge.body))) {
      const now = bodies.find((item) => item.id === body);
      const records = after.edges.filter((edge) => edge.body === body);
      const sets = now?.names?.faces ?? null;
      for (const edge of before.edges.filter((item) => item.body === body && item.name)) {
        if (onLine(edge.m, edge.a, edge.b) === null) continue; // a curved edge: not told by this geometry
        const found = now && sets ? resolveEdge(edgeReferenceOf(edge), records, edgeNames(records, sets), edgeMatches, { prior: priorEdgeNames(records, sets), main: mainEdgeNames(records, sets) }) : null;
        if (!found) { counts.refused++; continue; }
        const same = sameEdgeAfter(edge, map, records);
        assert.ok(same.length === 1 && same[0] === found.index, `${what}: ${body} edge at ${edge.m} ${JSON.stringify(edge.name)} found ${found.by} at ${records[found.index].m}, the same edge is ${same.map((at) => records[at].m).join(' / ') || 'gone'}`);
        counts.same++;
      }
    }
    for (const face of before.faces.filter((item) => item.name && item.plane && Number.isInteger(item.index))) {
      const found = findNamedFace(bodies, face.body, storedFaceName(face.name), 'face', { index: face.index, center: face.center });
      if (!found) { counts.refused++; continue; }
      const record = after.faces.find((item) => item.body === found.body && item.index === found.index);
      const c = map(face.center), n = turn(planeNormal(face), face.center);
      const same = after.faces.filter((item) => item.body === found.body && item.plane && near(planeNormal(item), n, 1e-6) && Math.abs(planeNormal(item).reduce((sum, value, axis) => sum + value * (c[axis] - item.center[axis]), 0)) <= 1e-6 && inside(c, item.bounds, 1e-6));
      assert.ok(same.length === 1 && same[0] === record, `${what}: ${face.body} face ${face.index} ${JSON.stringify(face.name)} found at ${record?.center}, the same face is ${same.map((item) => item.center).join(' / ') || 'gone'}`);
      counts.same++;
    }
  } finally { bodies.forEach((body) => body.shape?.delete()); evaluator.dispose(); }
  return counts;
}
const near = (p, q, tolerance = 1e-6) => Boolean(p) && Boolean(q) && p.every((value, axis) => Math.abs(value - q[axis]) <= tolerance);
const identity = (point) => point;
const turnZ = (degrees) => (point) => { const a = degrees * Math.PI / 180; return [point[0] * Math.cos(a) - point[1] * Math.sin(a), point[0] * Math.sin(a) + point[1] * Math.cos(a), point[2]]; };
// Points of the copy `of(point)` says (null: not moved) carried by its own rigid motion `move(k)`.
const perCopy = (of, move) => (point) => { const k = of(point); return k === null ? point : move(k)(point); };
const shift = (dx) => (point) => [point[0] + dx, point[1], point[2]];
// A coordinate `axis` at `from` moved to `to`, where `where(point)` holds.
const movingWhere = (axis, from, to, where = () => true) => (point) => (where(point) && Math.abs(point[axis] - from) < 1e-9 ? point.map((value, at) => (at === axis ? to : value)) : point);

function checkPatternModel(model, edits, what) {
  const base = model();
  const mesh = run(base.steps);
  const { edge, face } = base.pick(mesh);
  assert.ok(edge.name?.full === 23 && face.name?.full === 23, `${what}: the copy's edge and face are named with its instance and stored marked full: 23 (${JSON.stringify(edge.name)}, ${JSON.stringify(face.name)})`);
  assert.ok([...edge.name.faces.flat(), ...face.name.faces].every((name) => !name.startsWith('b')), `${what}: never the source's names`);
  const fillet = { id: 'r1', type: 'round', body: edge.body, kind: 'fillet', size: 0.5, edges: [edgeReferenceOf(edge)] };
  const sketch = rectangle(1, 1, { id: 's1', placement: { frame: face.plane, name: storedFaceName(face.name, face.body) } });
  const picked = [...base.steps, fillet, sketch];
  const counts = checkPicks(picked, what);
  assert.ok(counts.instances > 0 && counts.faces > 0 && counts.edges > 0, `${what}: ${JSON.stringify(counts)}`);
  // The Fillet rounds the picked edge of the copy.
  const rounded = blendFaces(run(picked));
  assert.ok(rounded.length === 1 && rounded[0].body === edge.body && inside(edge.m, rounded[0].bounds, 0.6), `${what}: the Fillet rounds the copy's edge`);
  for (const [edit, map, turn, label] of edits) {
    const after = model(edit);
    const result = checkRigidEdit(base.steps, after.steps, map, turn, `${what}, ${label}`);
    assert.ok(result.same > 5, `${what}, ${label}: ${JSON.stringify(result)}`);
    // The Fillet and the sketch picked before the edit, on the model after it: the same edge and the same face of the same copy.
    const built = run([...after.steps, fillet, sketch]);
    const blends = blendFaces(built);
    assert.ok(blends.length === 1 && blends[0].body === edge.body && inside(map(edge.m), blends[0].bounds, 0.6), `${what}, ${label}: the Fillet rounds the same edge (at ${map(edge.m)}): ${blends.map((item) => JSON.stringify(item.bounds)).join(' / ')}`);
    const target = run(after.steps).faces.filter((item) => item.body === face.body && item.plane && near(planeNormal(item), turn(planeNormal(face), face.center)) && inside(map(face.center), item.bounds, 1e-6));
    assert.equal(target.length, 1, `${what}, ${label}: the face after`);
    const frame = (built.faceRefresh?.s1?.placement ?? sketch.placement).frame;
    assert.ok(planesAgree(frame, target[0].plane), `${what}, ${label}: the sketch lies on the same face (${JSON.stringify(frame)}, ${JSON.stringify(target[0].plane)})`);
  }
}

test('patterns and Mirror: a Rectangular pattern of a body, picks on a copy, after count, spacing, resize and an inserted step', () => {
  const copyOf = (step) => (point) => (point[0] > step - 1e-6 ? Math.floor((point[0] + 1e-6) / step) : null);
  checkPatternModel(rectangularBodies, [
    [{ count: 4 }, identity, identity, 'four instances'],
    [{ count: 2 }, identity, identity, 'two instances'],
    [{ spacing: 35 }, perCopy(copyOf(30), (k) => shift(5 * k)), identity, 'spacing 35'],
    [{ length: 24 }, (point) => (Math.abs((point[0] % 30) - 20) < 1e-9 ? shift(4)(point) : point), identity, 'the source 4 mm longer'],
    [{ insert: true }, identity, identity, 'a hole inserted upstream'],
  ], 'rectangular bodies');
});

test('patterns and Mirror: a Features pattern fused into its body, picks on an instance', () => {
  const boss = (step, width = 4) => (point) => (point[2] >= 10 - 1e-9 && point[1] >= 3 - 1e-9 && point[1] <= 7 + 1e-9 ? [1, 2, 3, 4, 5].find((k) => point[0] >= 1 + step * k - 1e-9 && point[0] <= 1 + step * k + width + 1e-9) ?? null : null);
  checkPatternModel(featuresJoined, [
    [{ count: 4 }, identity, identity, 'four instances'],
    [{ count: 2 }, identity, identity, 'two instances'],
    [{ spacing: 12 }, perCopy(boss(10), (k) => shift(2 * k)), identity, 'spacing 12'],
    [{ length: 5 }, (point) => (boss(10)(point) !== null || (point[2] >= 10 - 1e-9 && point[0] <= 5 + 1e-9) ? movingWhere(0, 5 + 10 * (boss(10)(point) ?? 0), 6 + 10 * (boss(10)(point) ?? 0), (p) => p[2] >= 10 - 1e-9)(point) : point), identity, 'the boss 1 mm longer'],
    [{ insert: true }, identity, identity, 'a hole inserted upstream'],
  ], 'features joined');
});

test('patterns and Mirror: a Circular pattern of a body, picks on a copy', () => {
  // Instance k of the copies turned by k times the step about Z: from 90 degrees to 60 or 120 degrees each.
  const copyAt = (point) => { if (Math.hypot(point[0], point[1]) < 1e-6) return null; const k = Math.round(Math.atan2(point[1], point[0]) / (Math.PI / 2)); return k > 0 ? k : k < 0 ? 4 + k : null; };
  checkPatternModel((options = {}) => circularBodies({ count: 3, angle: 180, ...options }), [
    [{ count: 4, angle: 270 }, identity, identity, 'four instances'],
    [{ count: 2, angle: 90 }, identity, identity, 'two instances'],
    [{ angle: 120 }, perCopy(copyAt, (k) => turnZ(-30 * k)), (direction, point) => (copyAt(point) === null ? direction : turnZ(-30 * copyAt(point))(direction)), 'angle 120'],
    [{ height: 12 }, movingWhere(2, 10, 12), identity, 'the source 2 mm taller'],
    [{ insert: true }, identity, identity, 'a hole inserted upstream'],
  ], 'circular bodies');
});

test('patterns and Mirror: a Combined Features pattern, picks on an instance', () => {
  const pocket = (step, width = 4) => (point) => (point[2] >= 6 - 1e-9 && point[2] <= 10 + 1e-9 && point[1] >= 3 - 1e-9 && point[1] <= 7 + 1e-9 ? [1, 2, 3, 4, 5].find((k) => point[0] >= 2 + step * k - 1e-9 && point[0] <= 2 + step * k + width + 1e-9) ?? null : null);
  const mesh = run(combinedPockets().steps);
  assert.ok(mesh.faces.filter((face) => face.body === 'b1').every((face) => !face.name || face.name.full === 23), 'version 22 left the combined body unnamed: every name is of the names it did not give');
  checkPatternModel(combinedPockets, [
    [{ count: 4 }, identity, identity, 'four instances'],
    [{ count: 2 }, identity, identity, 'two instances'],
    [{ spacing: 12 }, perCopy(pocket(10), (k) => shift(2 * k)), identity, 'spacing 12'],
    [{ length: 5 }, (point) => { const k = pocket(10)(point) ?? (point[0] <= 6 + 1e-9 && pocket(10)(point.map((value, axis) => (axis ? value : value + 10))) !== null ? 0 : null); return k === null ? point : movingWhere(0, 6 + 10 * k, 7 + 10 * k)(point); }, identity, 'the pocket 1 mm longer'],
    [{ insert: true }, identity, identity, 'a hole inserted upstream'],
  ], 'combined pockets');
});

test('patterns and Mirror: a Mirror of a body, picks on the image', () => {
  checkPatternModel(mirroredBody, [
    [{ offset: 1 }, (point) => (point[0] < 0 ? shift(2)(point) : point), identity, 'the plane 1 mm along X'],
    [{ length: 12 }, (point) => movingWhere(0, -15, -17)(movingWhere(0, 15, 17)(point)), identity, 'the source 2 mm longer'],
    [{ insert: true }, identity, identity, 'a hole inserted upstream'],
  ], 'mirrored body');
});

test('patterns and Mirror: a Mirror of a feature, picks on the image', () => {
  const image = (point) => point[2] >= 10 - 1e-9 && point[0] >= 20 && point[1] >= 3 - 1e-9 && point[1] <= 7 + 1e-9;
  checkPatternModel(mirroredFeature, [
    [{ offset: 21 }, (point) => (image(point) ? shift(2)(point) : point), identity, 'the plane 1 mm along X'],
    [{ length: 5 }, (point) => movingWhere(0, 34, 33, image)(movingWhere(0, 6, 7, (p) => p[2] >= 10 - 1e-9 && !image(p))(point)), identity, 'the boss 1 mm longer'],
    [{ insert: true }, identity, identity, 'a hole inserted upstream'],
  ], 'mirrored feature');
});

// ---- Nested copies (stage 2d, review) -------------------------------------------------------------------------------------------
// A copy keeps every copy and instance prefix its source's names carry (`m1#1:p1#1,0:b2:+n` beside `m1#1:b2:+n`), so no two faces of a
// body are told apart by their order alone where a pattern, a Mirror or a Move copies a body or a feature that already holds copies.
// For each model (tests/naming-models.js: a Mirror of a patterned body, a pattern of a Mirror's image, a pattern of a mirrored body,
// a pattern of a body joined to its own copy, a Move copy of a patterned body, a pattern of a patterned body, two patterns of one
// feature (Combined and one Boolean each), instances merged with their neighbours): no record carries an order; every record's name
// finds it (checkPicks); a Fillet and a sketch picked on a copy, never the source; and after every edit that reorders or renumbers the
// instances (a direction reversed, the count up and down, an instance suppressed, the spacing changed so that instances merge or come
// apart, a mirror plane or a copy moved across its source) every reference picked before finds the same item (told by geometry: the
// part of the model it lies in, moved as the edit moves that part) or none, the Fillet rounds the same edge (or is refused where it is
// gone) and the sketch lies on the same face.
// A point carried from the parts before an edit to the parts after it: inside a part before (the first whose box holds it), moved as
// that part moved; a part gone after the edit: nowhere (NaN, which no item lies on). A point in no part is not moved.
const partsMap = (before, after) => (point) => {
  const part = before.find(({ box: [min, max] }) => point.every((value, axis) => value >= min[axis] - 1e-6 && value <= max[axis] + 1e-6));
  if (!part) return point;
  const now = after.find((item) => item.label === part.label);
  return now ? point.map((value, axis) => value + now.box[0][axis] - part.box[0][axis]) : point.map(() => NaN);
};
// No name of this stage's view (marked full: 23) carries an order: every face of every copy has a name set of its own. (A name the
// release or version 22 gives keeps the order those versions give it: the release counts a copy's edges with its source's.)
const noOrder = (mesh, what) => {
  for (const item of [...mesh.faces, ...mesh.edges]) if (item.name?.full === 23) assert.equal(item.name.of, undefined, `${what}: ${item.body} ${item.index ?? item.m} ${JSON.stringify(item.name)} has a name of its own`);
};
function checkNestedModel(model, edits, what) {
  const base = model();
  const mesh = run(base.steps);
  noOrder(mesh, what);
  const { edge, face } = base.pick(mesh);
  assert.ok(edge.body === base.copy && face.body === base.copy && edge.name?.full === 23 && face.name?.full === 23, `${what}: picked on the copy, marked full: 23 (${JSON.stringify(edge.name)}, ${JSON.stringify(face.name)})`);
  const fillet = { id: 'r1', type: 'round', body: edge.body, kind: 'fillet', size: 0.5, edges: [edgeReferenceOf(edge)] };
  const sketch = rectangle(1, 1, { id: 's1', placement: { frame: face.plane, name: storedFaceName(face.name, face.body) } });
  const picked = [...base.steps, fillet, sketch];
  const counts = checkPicks(picked, what);
  assert.ok(counts.instances > 0, `${what}: ${JSON.stringify(counts)}`);
  const rounded = blendFaces(run(picked));
  assert.ok(rounded.length === 1 && rounded[0].body === edge.body && inside(edge.m, rounded[0].bounds, 0.6), `${what}: the Fillet rounds the picked edge`);
  // `refusable`: the edit may take the picked edge or face away although its part remains (instances merged: a merged edge keeps the
  // name version 22 gives it, which holds no instance's name; a side covered by a new neighbour): the Fillet is then refused, never
  // moved, and the sketch keeps its stored plane.
  for (const [options, label, { rigid = true, refusable = false } = {}] of edits) {
    const after = model(options);
    const map = partsMap(base.parts, after.parts);
    const afterMesh = run(after.steps);
    noOrder(afterMesh, `${what}, ${label}`);
    checkPicks(after.steps, `${what}, ${label}`);
    if (rigid) {
      const result = checkRigidEdit(base.steps, after.steps, map, identity, `${what}, ${label}`);
      assert.ok(result.same > 5, `${what}, ${label}: ${JSON.stringify(result)}`);
    }
    if (map(edge.m).some(Number.isNaN)) {
      assert.throws(() => run([...after.steps, fillet]), /no longer exists/, `${what}, ${label}: the Fillet's edge is gone`);
      continue;
    }
    let built;
    try { built = run([...after.steps, fillet, sketch]); } catch (error) {
      assert.ok(refusable && /no longer exists/.test(error.message), `${what}, ${label}: ${error.message}`);
      built = run([...after.steps, sketch]);
    }
    const blends = blendFaces(built);
    if (blends.length || !refusable) assert.ok(blends.length === 1 && blends[0].body === edge.body && inside(map(edge.m), blends[0].bounds, 0.6), `${what}, ${label}: the Fillet rounds the same edge (at ${map(edge.m)}): ${blends.map((item) => JSON.stringify(item.bounds)).join(' / ')}`);
    const target = afterMesh.faces.filter((item) => item.body === face.body && item.plane && near(planeNormal(item), planeNormal(face)) && inside(map(face.center), item.bounds, 1e-6));
    assert.equal(target.length, 1, `${what}, ${label}: the face after`);
    const frame = (built.faceRefresh?.s1?.placement ?? sketch.placement).frame;
    assert.ok(planesAgree(frame, target[0].plane), `${what}, ${label}: the sketch lies on the same face (${JSON.stringify(frame)}, ${JSON.stringify(target[0].plane)})`);
  }
}
const REORDERS = [[{ spacing: -10 }, 'the direction reversed'], [{ count: 4 }, 'four instances'], [{ count: 2 }, 'two instances'], [{ suppressed: ['1,0'] }, 'instance 1 suppressed'], [{ spacing: 2.5 }, 'the instances merged', { refusable: true }]];

test('the review\'s recipe: a Fillet and a sketch on the image of the source boss stay on it when the pattern is reversed', () => {
  // A Mirror (m1, new body, x = -50) of a plate holding a boss (b2, x 1 to 5) and its pattern's instances (p1, x 11 to 15 and 21 to
  // 25). The image of the source boss (x -105 to -101) is `m1#1:b2:+n`, the instances' images `m1#1:p1#k,0:b2:+n`: a pick on it stores
  // no order. Reversed (instances at x -9 to -5 and -19 to -15, images at x -95 to -91 and -85 to -81), the Fillet and the sketch stay
  // on the image of the source boss. (Before, all three images were `m1#1:b2:+n`, told apart by their order along X alone: the image
  // of the source boss was the third of three, and reversed the third was instance 2's.)
  const base = mirrorOfPatterned();
  const mesh = run(base.steps);
  const { edge, face } = base.pick(mesh);
  assert.deepEqual(edge.name, { faces: [['m1#1:b2:+n'], ['m1#1:b2:-v']], full: 23 });
  assert.deepEqual(face.name, { faces: ['m1#1:b2:+n'], full: 23 });
  const tops = mesh.faces.filter((item) => item.body === 'm1:mirror:b1' && item.normal === '+z' && item.center[2] > 12).map((item) => item.name.faces[0]).sort();
  assert.deepEqual(tops, ['m1#1:b2:+n', 'm1#1:p1#1,0:b2:+n', 'm1#1:p1#2,0:b2:+n']);
  const fillet = { id: 'r1', type: 'round', body: edge.body, kind: 'fillet', size: 0.5, edges: [edgeReferenceOf(edge)] };
  const sketch = rectangle(1, 1, { id: 's1', placement: { frame: face.plane, name: storedFaceName(face.name, face.body) } });
  const reversed = run([...mirrorOfPatterned({ spacing: -10 }).steps, fillet, sketch]);
  const blends = blendFaces(reversed);
  assert.equal(blends.length, 1);
  assert.ok(blends[0].bounds.min[0] > -105 - 1e-6 && blends[0].bounds.max[0] < -101 + 1e-6, `the image of the source boss: ${JSON.stringify(blends[0].bounds)}`);
  assert.equal(reversed.faceRefresh?.s1, undefined, 'the sketch\'s face did not move');
});

test('nested copies: a Mirror of a patterned body', () => {
  checkNestedModel(mirrorOfPatterned, [...REORDERS, [{ plane: -55 }, 'the plane 5 mm along -X']], 'mirror of a patterned body');
});
test('nested copies: a pattern of a Mirror\'s image, the plane moved across the source', () => {
  checkNestedModel(patternOfMirrored, [[{ plane: -2 }, 'the plane moved across the boss'], [{ spacing: -20 }, 'the direction reversed'], [{ count: 4 }, 'four instances'], [{ count: 2 }, 'two instances'], [{ suppressed: ['2,0'] }, 'instance 2 suppressed']], 'pattern of a mirrored feature');
});
test('nested copies: a pattern of a mirrored body', () => {
  checkNestedModel(patternOfMirrorJoined, [[{ count: 4 }, 'four copies'], [{ count: 2 }, 'two copies'], [{ spacing: -20 }, 'the direction reversed'], [{ suppressed: ['2,0'] }, 'copy 2 suppressed'], [{ plane: 8 }, 'the plane moved across the boss', { rigid: false }]], 'pattern of a mirrored body');
});
test('nested copies: a pattern of a body joined to its own copy', () => {
  checkNestedModel(patternOfBodyAndCopy, [[{ count: 4 }, 'four copies'], [{ count: 2 }, 'two copies'], [{ spacing: -20 }, 'the direction reversed'], [{ suppressed: ['2,0'] }, 'copy 2 suppressed'], [{ shift: -22 }, 'the copy moved across the source', { rigid: false }]], 'pattern of a body and its copy');
});
test('nested copies: a Move copy of a patterned body', () => {
  checkNestedModel(copyOfPatterned, REORDERS.map(([options, label, more]) => [options.suppressed ? { suppressed: ['2,0'] } : options, options.suppressed ? 'instance 2 suppressed' : label, more]), 'copy of a patterned body');
});
test('nested copies: a pattern of a patterned body', () => {
  checkNestedModel(patternOfPatterned, REORDERS, 'pattern of a patterned body');
});
test('nested copies: two patterns of one feature, Combined and one Boolean each', () => {
  const edits = [[{ spacing: -10 }, 'the direction reversed'], [{ count: 4 }, 'four instances'], [{ count: 2 }, 'two instances'], [{ suppressed: ['2,0'] }, 'instance 2 suppressed'], [{ across: 20 }, 'the second pattern\'s spacing']];
  checkNestedModel(twoPatterns, edits, 'two patterns, combined');
  checkNestedModel((options = {}) => twoPatterns({ booleans: null, ...options }), edits, 'two patterns, one Boolean each');
});
test('nested copies: instances merged with their neighbours come apart and merge again', () => {
  checkNestedModel(mergedInstances, [[{ spacing: 10 }, 'the instances apart', { rigid: false }], [{ spacing: 2 }, 'closer'], [{ count: 4 }, 'four instances', { refusable: true }], [{ count: 2 }, 'two instances', { rigid: false }]], 'merged instances');
});

test('nested copies: a Shell of a mirrored patterned body names each wall after its own copy\'s face', () => {
  // The image of mirrorOfPatterned shelled 0.5 mm inside, its bottom removed: the walls offset from the image bosses' sides are
  // `s1:inner:m1#1:b2:+u` and `s1:inner:m1#1:p1#k,0:b2:+u` (their roots keep the copy's prefixes), never the same names told by order.
  for (const options of [{}, { spacing: -10 }]) {
    const { steps } = mirrorOfPatterned(options);
    const mesh = run(steps);
    const bottom = mesh.faces.find((face) => face.body === 'm1:mirror:b1' && face.normal === '-z');
    const shell = { id: 's1', type: 'shell', body: 'm1:mirror:b1', faces: [shellFaceReference(bottom)], direction: 'inside', insideThickness: 0.5, outsideThickness: 0, kind: 'sharp', tangentChain: false };
    const shelled = run([...steps, shell]);
    noOrder(shelled, `shell ${JSON.stringify(options)}`);
    const walls = shelled.faces.filter((face) => face.body === 'm1:mirror:b1' && face.name?.faces.some((name) => name.startsWith('s1:inner:') && name.endsWith(':b2:+u')));
    assert.equal(walls.length, 3, 'one wall inside each boss\'s side');
    assert.deepEqual(walls.map((face) => face.name.faces.find((name) => name.startsWith('s1:inner:'))).sort(), ['s1:inner:m1#1:b2:+u', 's1:inner:m1#1:p1#1,0:b2:+u', 's1:inner:m1#1:p1#2,0:b2:+u']);
    checkPicks([...steps, shell], `shell ${JSON.stringify(options)}`);
  }
});
