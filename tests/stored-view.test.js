// A stored name says which names it was stored against (docs/TOPOLOGY_NAMING.md, "Which names a reference was stored against"):
// a reference picked here on an item whose names differ from those the release (the version before the face edits) gives it is
// stored marked (`full: true`) and matched against all of each item's names; an unmarked one against the names the release gives,
// by the release's own rules. Two models where a name stored here, read as the release's, landed on another item after an upstream
// edit: three blocks joined into one body, and a block joined into another later.
import assert from 'node:assert/strict';
import { before, test } from 'node:test';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { initializeKernel } from '../src/kernel.js';
import { storedFaceName } from '../src/face-names.js';
import { circleSketch } from './sketch-fixtures.js';
import { laterJoin, pressPull, run, threeBlocks, topOver } from './naming-models.js';
import { exactFaceReference } from '../src/face-reference.js';

before(async () => initializeKernel({ wasmBinary: await readFile(fileURLToPath(import.meta.resolve('replicad-opencascadejs/wasm'))) }));

const round6 = (value) => Math.round(value * 1e6) / 1e6 + 0;
// What a pick on an edge record stores (round-ui.js edgeReferenceOf).
const edgeReferenceOf = ({ a, m, b, d, name }) => ({ a, m, b, d, ...(name ? { name: structuredClone(name) } : {}) });
const topFrontEdge = (mesh, x) => {
  const found = mesh.edges.filter((edge) => Math.abs(edge.m[1]) < 1e-9 && edge.m[2] > 5 && Math.min(edge.a[0], edge.b[0]) < x && Math.max(edge.a[0], edge.b[0]) > x);
  assert.equal(found.length, 1, `one top-front edge over x ${x}`);
  return found[0];
};
const blendSpans = (mesh) => mesh.faces.filter((face) => face.name?.faces.some((name) => name.includes(':blend:'))).map((face) => [face.bounds.min, face.bounds.max].map((point) => point.map(round6)));

// ---- A: three blocks (tests/naming-models.js) ----------------------------------------------------------------------------------
test('three blocks: a Fillet on the pushed middle block\'s edge stays on it when the box is made longer', () => {
  const steps = threeBlocks();
  const mesh = run(steps);
  assert.equal(mesh.bodies.length, 1, 'one body');
  const edge = topFrontEdge(mesh, 10);
  assert.equal(edge.m[2], 15, 'B\'s top-front edge, at the top of the push');
  assert.deepEqual(edge.name, { faces: [['f1:+n'], ['f1:-v']], index: 1, of: 3, axis: 0, full: true }, 'stored against all of the names');
  const fillet = { id: 'f6', type: 'round', body: mesh.bodies[0].id, kind: 'fillet', size: 1, edges: [edgeReferenceOf(edge)] };
  assert.deepEqual(blendSpans(run([...steps, fillet])), [[[7, 0, 14], [13, 1, 15]]], 'B\'s edge');
  // The box 40 long: C's edge runs to x 40 now, A's is clearly the nearest to where B's was; B's is still found by its name.
  assert.deepEqual(blendSpans(run([...threeBlocks({ length: 40 }), fillet])), [[[7, 0, 14], [13, 1, 15]]], 'still B\'s edge');
});

// ---- B: a block joined into the other later (tests/naming-models.js) ----------------------------------------------------------
test('a later join: a Fillet on A\'s top-front edge does not move to B\'s when the join reaches B', () => {
  const steps = laterJoin();
  const mesh = run(steps);
  assert.deepEqual(mesh.bodies.map((body) => body.id).sort(), ['f1', 'f1.2'], 'A and B apart');
  const edge = topFrontEdge(mesh, 4);
  assert.equal(edge.body, 'f1');
  assert.deepEqual(edge.name, { faces: [['f1:+n'], ['f1:-v']], full: true });
  const fillet = { id: 'f5', type: 'round', body: 'f1', kind: 'fillet', size: 1, edges: [edgeReferenceOf(edge)] };
  assert.deepEqual(blendSpans(run([...steps, fillet])), [[[0, 0, 14], [9, 1, 15]]], 'A\'s edge');
  const merged = laterJoin({ reach: 15 });
  assert.deepEqual(run(merged).bodies.map((body) => body.id), ['f1'], 'one body now');
  assert.deepEqual(blendSpans(run([...merged, fillet])), [[[0, 0, 14], [9, 1, 15]]], 'still A\'s edge');
});

test('a later join: a sketch on A\'s top is not patched onto B\'s top when the join reaches B', () => {
  const steps = laterJoin();
  const mesh = run(steps);
  const top = topOver(mesh, 4);
  assert.equal(top.center[2], 15);
  assert.deepEqual(top.name, { faces: ['f1:+n'], full: true });
  const sketch = { ...circleSketch(2, [4, 5], { id: 'f5' }), placement: { frame: top.plane, name: storedFaceName(top.name, top.body) } };
  assert.equal(run([...steps, sketch]).faceRefresh, undefined, 'nothing to bring up to date');
  const merged = run([...laterJoin({ reach: 15 }), sketch]);
  assert.equal(merged.faceRefresh?.f5, undefined, 'not moved onto B\'s top (z 10)');
});

// ---- The file ------------------------------------------------------------------------------------------------------------------
test('a file holding a marked name is version 22; without one it is written as before', async () => {
  const { parseProject, projectVersionFor, serializeProject } = await import('../src/project.js');
  const { usesFullNames } = await import('../src/face-names.js');
  const steps = laterJoin();
  const mesh = run(steps);
  const edge = topFrontEdge(mesh, 4);
  const fillet = { id: 'f5', type: 'round', body: 'f1', kind: 'fillet', size: 1, edges: [edgeReferenceOf(edge)] };
  assert.equal(projectVersionFor(steps), 1, 'boxes and a Press Pull of one face');
  const features = [...steps, fillet];
  const text = serializeProject({ name: 'Marked', features, metadata: {}, timelinePosition: features.length });
  assert.equal(JSON.parse(text).version, 22);
  assert.deepEqual(parseProject(text).features.at(-1).edges[0].name, fillet.edges[0].name, 'read back with its mark');
  // A name the release stores (B's edge: the release's names) is written as before.
  const other = { ...fillet, edges: [edgeReferenceOf(mesh.edges.find((item) => item.body === 'f1.2' && Math.abs(item.m[1]) < 1e-9 && item.m[2] === 10))] };
  assert.equal(other.edges[0].name.full, undefined);
  assert.equal(projectVersionFor([...steps, other]), 1);
  // Every place a name is stored: a round's edges and edge sets, a placement, a construction plane's slots, a face Extrude's faces,
  // a face object, a Shell's, a Thread's and a face edit's faces, a Move Face's body groups, a face tool and a Draft's pull.
  const name = { faces: ['a:x'], full: true };
  const places = [
    { type: 'round', edges: [{ name: { faces: [['a:x'], ['b:y']], full: true } }] },
    { type: 'round', edges: [{}], sets: [{ edges: [{ name: { faces: [['a:x'], ['b:y']], full: true } }] }] },
    { type: 'sketch', placement: { frame: {}, name: { ...name, body: 'f1' } } },
    { type: 'plane', faceNames: { support: { ...name, body: 'f1' } } },
    { type: 'extrude', faceRef: { name } }, { type: 'extrude', faceRef: {}, extraFaces: [{ faceRef: { name } }] },
    { type: 'profile-extrude', extent: { object: { kind: 'face', name } } }, { type: 'hole', face: { kind: 'face', name } },
    { type: 'shell', faces: [{ name }] }, { type: 'thread', faces: [{ name }] }, { type: 'offset-face', faces: [{ name }] },
    { type: 'move-face', bodyFaces: [{ body: 'f1', faces: [{ name }] }] }, { type: 'split-face', tool: { kind: 'face', name } },
    { type: 'draft', pullName: { ...name, body: 'f1' } },
  ];
  for (const place of places) assert.ok(usesFullNames(place), JSON.stringify(place));
  assert.ok(!usesFullNames({ type: 'shell', faces: [{ name: { faces: ['a:x'] } }] }), 'an unmarked name');
  // A name marked `full: 23` (a pick on a pattern's or a Mirror's copy) needs version 23 in every one of those places; `full: true`
  // stays 22. A name in a pattern's axis or direction reference needs none (no released version reads it there).
  const { fullNamesVersion } = await import('../src/face-names.js');
  const later = JSON.parse(JSON.stringify(places, (key, value) => (key === 'full' ? 23 : value)));
  for (const place of later) assert.equal(fullNamesVersion(place), 23, JSON.stringify(place));
  for (const place of places) assert.equal(fullNamesVersion(place), 22, JSON.stringify(place));
  const axis = { body: 'f1', face: { center: [0, 0, 0], index: 0, n: 3, axis: { point: [0, 0, 0], dir: [0, 0, 1] }, name: { faces: ['f2#1:f1:side'], full: 23 } } };
  assert.equal(fullNamesVersion({ type: 'pattern', kind: 'circular', axis }), 0);
  assert.equal(fullNamesVersion({ type: 'pattern', kind: 'rectangular', directions: [{ reference: axis, count: 2, spacing: 5 }] }), 0);
});

// ---- A face Extrude whose faces carry one name under two marks -----------------------------------------------------------------
test('a face Extrude takes faces of one name stored under different marks apart: each is found by the names its mark says', () => {
  // Two blocks of a box cut through (A, x 0 to 9; B, x 11 to 20), A's top pushed up (its names are this version's alone), a box beside
  // B (f4, x 20 to 26, its side pushed: names this version's alone) and a bar joined under all: B's top and f4's merge into one face,
  // [`f1:+n`, `f4:+n`], which the release names [`f1:+n`]. So the release's [`f1:+n`] is the merged top, and all of the names'
  // [`f1:+n`] is A's top. A face Extrude of both, the merged top stored as the release stores it (unmarked) and A's top marked, must
  // look for each by its own mark: grouped under the first one's, A's top was not found and dropped from the Extrude.
  const XY = { origin: 'XY' };
  const model = (push = 5) => {
    const steps = [{ id: 'f1', type: 'box', operation: 'new', placement: XY, u: 0, v: 0, length: 20, width: 10, height: 10 },
      { id: 'f2', type: 'box', operation: 'cut', placement: { frame: { axis: 'z', sign: 1, offset: -1 } }, u: 9, v: -1, length: 2, width: 12, height: 12 }];
    const cut = run(steps);
    steps.push(pressPull('f3', topOver(cut, 4), cut, push));
    steps.push({ id: 'f4', type: 'box', operation: 'new', placement: XY, u: 20, v: 0, length: 6, width: 10, height: 10 });
    const four = run(steps);
    steps.push(pressPull('f5', four.faces.find((face) => face.body === 'f4' && face.normal === '+x'), four, 1));
    steps.push({ id: 'f6', type: 'box', operation: 'join', placement: { frame: { axis: 'z', sign: 1, offset: -2 } }, u: 2, v: 2, length: 22, width: 6, height: 2 });
    return steps;
  };
  const mesh = run(model());
  const top = (z) => mesh.faces.find((face) => face.normal === '+z' && Math.abs(face.center[2] - z) < 1e-6);
  const [merged, a] = [top(10), top(15)];
  assert.deepEqual([merged.name, merged.priorName, a.name, a.priorName], [{ faces: ['f1:+n', 'f4:+n'], full: true }, { faces: ['f1:+n'] }, { faces: ['f1:+n'], full: true }, null]);
  const ref = (face, name) => ({ ...exactFaceReference(face, { named: true }), name });
  const push = { id: 'f7', type: 'extrude', body: 'f1', plane: merged.plane, pivot: [...merged.center], faceRef: ref(merged, { faces: ['f1:+n'] }), distance: 2, operation: 'new',
    extraFaces: [{ body: 'f1', plane: a.plane, pivot: [...a.center], faceRef: ref(a, { faces: ['f1:+n'], full: true }) }] };
  const tops = (out) => out.faces.filter((face) => face.body.startsWith('f7') && face.normal === '+z').map((face) => round6(face.center[2])).sort((x, y) => x - y);
  const plain = run([...model(), push]);
  assert.deepEqual(tops(plain), [12, 17], 'both faces pushed');
  assert.equal(plain.faceRefresh?.f7, undefined, 'nothing brought up to date');
  // A's top 3 mm higher: its reference follows it; the merged top's stays.
  const higher = run([...model(8), push]);
  assert.deepEqual(tops(higher), [12, 20]);
  assert.equal(higher.faceRefresh.f7.extraFaces[0].faceRef.center[2], 18);
  assert.equal(higher.faceRefresh.f7.faceRef, undefined);
});
