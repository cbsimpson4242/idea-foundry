// A pattern's axis and direction picked on a body store the face's or edge's persistent name beside the guarded index, count and line
// (axis-pick.js patternAxisReference; docs/TOPOLOGY_NAMING.md, docs/PATTERN_CONTRACT.md): the kernel finds the face or edge by its name
// first and brings the stored values up to date (face-names.js namedReferences), so the pattern follows an upstream edit that moves the
// face and changes the body's topology, where the index guard alone refuses; a face or edge that is gone is still refused.
import assert from 'node:assert/strict';
import { before, test } from 'node:test';
import { readFile } from 'node:fs/promises';
import { evaluateDocument, initializeKernel } from '../src/kernel.js';
import { resolveFeatures } from '../src/document.js';
import { patternAxisReference } from '../src/axis-pick.js';
import { edgeLineRef, faceAxisRef } from '../src/move-pick.js';
import { applyFaceRefresh, namedReferences } from '../src/face-names.js';
import { validatePattern } from '../src/pattern.js';
import { projectVersionFor } from '../src/project.js';
import { analyzeSketch } from '../src/sketch-profiles.js';
import { sketchOf } from './sketch-fixtures.js';

before(async () => initializeKernel({ wasmBinary: await readFile(new URL(import.meta.resolve('replicad-opencascadejs/wasm'))) }));

const XY = { origin: 'XY' };
const run = (features) => evaluateDocument(resolveFeatures(features));
const centreOf = (mesh, body) => {
  const faces = mesh.faces.filter((face) => face.body === body);
  return [0, 1, 2].map((axis) => (Math.min(...faces.map((face) => face.bounds.min[axis])) + Math.max(...faces.map((face) => face.bounds.max[axis]))) / 2);
};
const near = (p, q, tolerance = 1e-6) => p.every((value, axis) => Math.abs(value - q[axis]) <= tolerance);

// A hub (cylinder f1 about x = `hub`, optionally with a bore cut through it first: f9) and an arm (box f2, a body of its own), the arm
// patterned four times about the hub's axis, picked on the hub's cylindrical side.
const hub = ({ at = 0, bore = false } = {}) => [
  { id: 'f1', type: 'cylinder', operation: 'new', placement: XY, u: at, v: 0, diameter: 10, height: 10 },
  ...(bore ? [{ id: 'f9', type: 'cylinder', operation: 'cut', placement: { frame: { axis: 'z', sign: 1, offset: -1 } }, u: at, v: 0, diameter: 4, height: 12 }] : []),
  { id: 'f2', type: 'box', operation: 'new', placement: XY, u: 15, v: -2, length: 10, width: 4, height: 4 },
];
function circularOnHub() {
  const mesh = run(hub());
  const side = mesh.faces.find((face) => face.body === 'f1' && face.axis?.kind === 'cylinder');
  const axis = patternAxisReference(faceAxisRef(mesh, side), { face: side }, { named: true });
  return { id: 'f3', type: 'pattern', kind: 'circular', objectType: 'bodies', objects: ['f2'], axis, count: 4, angle: 360 };
}

test('a Circular pattern\'s axis picked on a cylindrical face stores its name and follows it when the hub moves and gains a bore', () => {
  const pattern = circularOnHub();
  assert.deepEqual(pattern.axis.face.name, { faces: ['f1:side'] }, 'the face\'s name, as the release gives it (unmarked)');
  validatePattern(pattern);
  assert.ok(namedReferences(pattern).some((ref) => ref.kind === 'line' && ref.entity === 'face'));
  // Unchanged: nothing is brought up to date, and the instances are where they were.
  const plain = run([...hub(), pattern]);
  assert.equal(plain.faceRefresh?.f3, undefined);
  assert.ok(near(centreOf(plain, 'f3:1:f2'), [0, 20, 2]), 'instance 1 a quarter turn about the hub');
  // The hub moved 3 mm along X and bored first: its side is at another index of a body with more faces, and its axis moved, so the
  // stored index and count alone no longer find it. By its name the pattern turns about the hub's axis where it is now.
  const edited = run([...hub({ at: 3, bore: true }), pattern]);
  assert.ok(!edited.error, edited.error);
  assert.ok(edited.faceRefresh?.f3?.axis, 'the axis reference brought up to date');
  const moved = applyFaceRefresh([pattern], edited.faceRefresh)[0];
  validatePattern(moved);
  assert.ok(near(moved.axis.face.axis.point.slice(0, 2), [3, 0]), 'the stored line is the hub\'s axis now');
  assert.equal(moved.axis.face.n, 4, 'the bored hub\'s face count');
  assert.ok(near(centreOf(edited, 'f3:1:f2'), [3, 17, 2]), `instance 1 about the moved hub: ${centreOf(edited, 'f3:1:f2')}`);
  // The same edit without the name: the index guard refuses (the face moved and the count changed).
  const unnamed = { ...pattern, axis: { ...pattern.axis, face: { ...pattern.axis.face, name: undefined } } };
  assert.throws(() => run([...hub({ at: 3, bore: true }), unnamed]), /no longer exists/);
});

test('a Circular pattern\'s axis whose face is gone is refused, never moved onto another face', () => {
  const pattern = circularOnHub();
  // The hub made a box: no face carries `f1:side`, and the stored index and count find no cylinder.
  const boxed = hub().map((step) => (step.id === 'f1' ? { id: 'f1', type: 'box', operation: 'new', placement: XY, u: -5, v: -5, length: 10, width: 10, height: 10 } : step));
  assert.throws(() => run([...boxed, pattern]), /no longer exists|axis/);
});

test('a Rectangular pattern\'s direction picked on an edge stores its name and follows it when the block is resized and drilled', () => {
  const block = ({ length = 20, drilled = false } = {}) => [
    { id: 'f1', type: 'box', operation: 'new', placement: XY, u: 0, v: 0, length, width: 10, height: 10 },
    ...(drilled ? [{ id: 'f9', type: 'cylinder', operation: 'cut', placement: { frame: { axis: 'z', sign: 1, offset: -1 } }, u: 5, v: 5, diameter: 2, height: 12 }] : []),
    { id: 'f2', type: 'box', operation: 'new', placement: XY, u: 0, v: 20, length: 4, width: 4, height: 4 },
  ];
  const mesh = run(block());
  const edge = mesh.selectionEdges.find((item) => item.body === 'f1' && item.line && Math.abs(item.m[1]) < 1e-9 && Math.abs(item.m[2]) < 1e-9);
  const reference = patternAxisReference(edgeLineRef(edge), { edge }, { named: true });
  assert.deepEqual(reference.edge.name, { faces: [['f1:-n'], ['f1:-v']] }, 'the edge\'s name');
  const pattern = { id: 'f3', type: 'pattern', kind: 'rectangular', objectType: 'bodies', objects: ['f2'], directions: [{ reference, count: 3, spacing: 10 }] };
  validatePattern(pattern);
  const plain = run([...block(), pattern]);
  assert.equal(plain.faceRefresh?.f3, undefined);
  // The block 6 mm longer and drilled first: the edge's midpoint moved and the body has more edges, so the index and count alone no
  // longer find it; by its name the direction is that edge's, along X, as before.
  const edited = run([...block({ length: 26, drilled: true }), pattern]);
  assert.ok(!edited.error, edited.error);
  assert.ok(edited.faceRefresh?.f3?.directions, 'the direction reference brought up to date');
  const moved = applyFaceRefresh([pattern], edited.faceRefresh)[0];
  validatePattern(moved);
  assert.ok(near(moved.directions[0].reference.edge.m, [13, 0, 0]), 'the stored midpoint is the edge\'s now');
  assert.ok(near(centreOf(edited, 'f3:2,0:f2'), [22, 22, 2]), 'instance 2 two spacings along X');
  const unnamed = { ...pattern, directions: [{ ...pattern.directions[0], reference: { ...reference, edge: { ...reference.edge, name: undefined } } }] };
  assert.throws(() => run([...block({ length: 26, drilled: true }), unnamed]), /no longer exists/);
});

test('a name in a pattern\'s axis needs no file version; a name marked full: 23 elsewhere needs version 23', () => {
  // A hub patterned as a body, and a second pattern about the copy's side: the axis's name is the copy's, marked full: 23.
  const copies = [...hub(), { id: 'f4', type: 'pattern', kind: 'rectangular', objectType: 'bodies', objects: ['f1'], directions: [{ reference: { origin: 'Y' }, count: 2, spacing: 40 }] }];
  const mesh = run(copies);
  const side = mesh.faces.find((face) => face.body === 'f4:1,0:f1' && face.axis?.kind === 'cylinder');
  assert.equal(side.name.full, 23);
  const pattern = { id: 'f5', type: 'pattern', kind: 'circular', objectType: 'bodies', objects: ['f2'], axis: patternAxisReference(faceAxisRef(mesh, side), { face: side }, { named: true }), count: 3, angle: 360 };
  assert.equal(pattern.axis.face.name.full, 23);
  validatePattern(pattern);
  assert.ok(projectVersionFor([...copies, pattern]) < 22, 'no released version reads a name in a pattern\'s references');
  const top = mesh.edges.find((edge) => edge.body === 'f4:1,0:f1' && edge.name);
  assert.equal(top.name.full, 23);
  const fillet = { id: 'f6', type: 'round', body: 'f4:1,0:f1', kind: 'fillet', size: 0.5, edges: [{ a: top.a, m: top.m, b: top.b, d: top.d, name: top.name }] };
  assert.equal(projectVersionFor([...copies, pattern, fillet]), 23);
});

test('an instance keeps its names whatever happens to the others: count, spacing and a suppressed instance', () => {
  const box = { id: 'f1', type: 'box', operation: 'new', placement: XY, u: 0, v: 0, length: 10, width: 10, height: 10 };
  const pattern = (options = {}) => ({ id: 'f2', type: 'pattern', kind: 'rectangular', objectType: 'bodies', objects: ['f1'], directions: [{ reference: { origin: 'X' }, count: options.count ?? 4, spacing: options.spacing ?? 20 }], ...(options.suppressed ? { suppressed: options.suppressed } : {}) });
  const tops = (mesh) => Object.fromEntries(mesh.faces.filter((face) => face.normal === '+z').map((face) => [face.body, face.name.faces]));
  const plain = tops(run([box, pattern()]));
  assert.deepEqual(plain['f2:2,0:f1'], ['f2#2,0:f1:+n']);
  for (const options of [{ count: 3 }, { count: 6 }, { spacing: 25 }, { suppressed: ['1,0'] }]) {
    const now = tops(run([box, pattern(options)]));
    assert.deepEqual(now['f2:2,0:f1'], ['f2#2,0:f1:+n'], JSON.stringify(options));
    if (options.suppressed) assert.equal(now['f2:1,0:f1'], undefined, 'the suppressed instance is not made');
    assert.deepEqual(now.f1, ['f1:+n'], 'the source keeps its own names');
  }
});

// A pattern's axis or direction whose name finds its face or edge, but the face or edge no longer gives a line of the kind picked: the
// step is refused with the repairable error (kernel.js namedLine), never handed to the index guard, which with an unchanged count could
// take another face or edge at the stored index. A D-shaped profile (e1 bottom, e2 an arc bulging along +X about (10, 5), e3 top, e4
// left) extruded as a body: its side `f2:side:e2` is a cylinder and its top edge over e2 an arc; `straight` makes e2 a line (the same id,
// the same number of faces and edges), whose side is flat and whose top edge is straight. `swapped` makes e2 a line and e1 an arc
// bulging along -Y, listed so that the side faces start at e4: e1's cylinder then takes the index e2's side had, with the same count.
function dBody({ straight = false, swapped = false } = {}) {
  const sketch = swapped
    ? sketchOf({ id: 'f1', points: { p1: [0, 0], p2: [10, 0], p3: [10, 10], p4: [0, 10], d: [5, 0] }, lines: { e4: ['p4', 'p1'], e2: ['p2', 'p3'], e3: ['p3', 'p4'] }, arcs: { e1: ['d', 'p1', 'p2', true] } })
    : sketchOf({ id: 'f1', points: { p1: [0, 0], p2: [10, 0], p3: [10, 10], p4: [0, 10], c: [10, 5] },
      lines: { e1: ['p1', 'p2'], e3: ['p3', 'p4'], e4: ['p4', 'p1'], ...(straight ? { e2: ['p2', 'p3'] } : {}) },
      arcs: straight ? {} : { e2: ['c', 'p2', 'p3', true] } });
  const key = analyzeSketch(sketch).profiles[0].key;
  return [sketch, { id: 'f2', type: 'profile-extrude', sketch: 'f1', profiles: [key], operation: 'new', distance: 5 },
    { id: 'f3', type: 'box', operation: 'new', placement: XY, u: 30, v: 0, length: 4, width: 4, height: 4 }];
}

test('a Circular pattern\'s axis whose named face is no longer cylindrical is refused, not left to the index guard', () => {
  const steps = dBody();
  const mesh = run(steps);
  const side = mesh.faces.find((face) => face.body === 'f2' && face.axis?.kind === 'cylinder');
  assert.deepEqual(side.name.faces, ['f2:side:e2']);
  const pattern = { id: 'f4', type: 'pattern', kind: 'circular', objectType: 'bodies', objects: ['f3'], axis: patternAxisReference(faceAxisRef(mesh, side), { face: side }, { named: true }), count: 3, angle: 360 };
  assert.ok(!run([...steps, pattern]).error);
  const flat = dBody({ straight: true });
  const after = run(flat);
  assert.equal(after.faces.filter((face) => face.body === 'f2').length, mesh.faces.filter((face) => face.body === 'f2').length, 'the same face count');
  assert.ok(after.faces.some((face) => face.body === 'f2' && face.name?.faces.includes('f2:side:e2') && !face.axis), 'the name still finds the face, flat now');
  assert.throws(() => run([...flat, pattern]), /The cylindrical, conical or toroidal face on f2 that this step references no longer exists\. Edit the step and select it again\./);
  // e2 made a line and e1 an arc: the stored index and count now find e1's cylinder, which the index guard alone would take (the
  // pattern would turn about another axis); the name finds e2's side, flat, and the step is refused.
  const swapped = dBody({ swapped: true });
  const moved = run(swapped).faces.filter((face) => face.body === 'f2');
  assert.equal(moved.length, mesh.faces.filter((face) => face.body === 'f2').length, 'the same face count');
  assert.equal(moved.find((face) => face.index === side.index)?.axis?.kind, 'cylinder', 'another cylinder at the stored index');
  assert.deepEqual(moved.find((face) => face.index === side.index).name.faces, ['f2:side:e1']);
  const unnamed = { ...pattern, axis: { ...pattern.axis, face: { ...pattern.axis.face, name: undefined } } };
  assert.ok(!run([...swapped, unnamed]).error, 'without the name, the index guard takes e1\'s cylinder (as before names)');
  assert.throws(() => run([...swapped, pattern]), /The cylindrical, conical or toroidal face on f2 that this step references no longer exists\./);
});

test('a pattern\'s direction or axis whose named edge is no longer of the kind picked is refused, not moved onto another line', () => {
  // The top edge over e2: picked circular (a Circular pattern's axis: the arc's axis), and the same edge picked straight once e2 is a
  // line (a Rectangular pattern's direction); each edit turns it into the other kind, with the same count of edges.
  const arcTop = (mesh) => mesh.selectionEdges.find((item) => item.body === 'f2' && !item.line && item.m[2] > 4.9 && item.m[0] > 10);
  const lineTop = (mesh) => mesh.selectionEdges.find((item) => item.body === 'f2' && item.line && item.m[2] > 4.9 && Math.abs(item.m[0] - 10) < 1e-6);
  const curved = run(dBody()), straight = run(dBody({ straight: true }));
  const arc = arcTop(curved), line = lineTop(straight);
  assert.ok(arc?.name && line?.name, 'both edges named');
  assert.deepEqual(arc.name.faces, line.name.faces, 'by the same names');
  const axis = { id: 'f4', type: 'pattern', kind: 'circular', objectType: 'bodies', objects: ['f3'], axis: patternAxisReference(edgeLineRef(arc), { edge: arc }, { named: true }), count: 3, angle: 360 };
  assert.ok(!run([...dBody(), axis]).error, 'the circular edge\'s axis');
  assert.throws(() => run([...dBody({ straight: true }), axis]), /The circular edge on f2 that this step references no longer exists\. Edit the step and select it again\./);
  const direction = { id: 'f4', type: 'pattern', kind: 'rectangular', objectType: 'bodies', objects: ['f3'], directions: [{ reference: patternAxisReference(edgeLineRef(line), { edge: line }, { named: true }), count: 2, spacing: 10 }] };
  assert.ok(!run([...dBody({ straight: true }), direction]).error, 'the straight edge\'s direction');
  assert.throws(() => run([...dBody(), direction]), /The straight edge on f2 that this step references no longer exists\. Edit the step and select it again\./);
});
