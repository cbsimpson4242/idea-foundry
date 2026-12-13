// A pattern's axis or direction whose stored name no longer finds its face or edge on a body that has names takes the strict rule of
// a Move's named reference (kernel.js lineStillStored; docs/TOPOLOGY_NAMING.md, *Pattern axes and directions*): the face or edge at
// the stored index is taken only where it is still exactly as stored, no other is exactly as stored too, and its own name does not
// say it is another one; otherwise the repairable error. Never what the stored index now gives wherever it is (today's index guard
// with an unchanged count), so a lost name never moves a pattern onto another line without a word. A body without names in the view
// the name is read against keeps today's guard, and a reference that stores no name is unchanged. All against the real kernel.
import assert from 'node:assert/strict';
import { before, test } from 'node:test';
import { readFile } from 'node:fs/promises';
import { evaluateDocument, initializeKernel } from '../src/kernel.js';
import { resolveFeatures } from '../src/document.js';
import { patternAxisReference } from '../src/axis-pick.js';
import { edgeLineRef, faceAxisRef } from '../src/move-pick.js';
import { analyzeSketch } from '../src/sketch-profiles.js';
import { sketchOf } from './sketch-fixtures.js';

before(async () => initializeKernel({ wasmBinary: await readFile(new URL(import.meta.resolve('replicad-opencascadejs/wasm'))) }));

const XY = { origin: 'XY' };
const run = (features) => evaluateDocument(resolveFeatures(features));
const GONE = /The (cylindrical, conical or toroidal face|straight edge|circular edge) on f2 that this step references no longer exists\. Edit the step and select it again\./;
const LOST = { faces: ['f2:side:gone'] };

// The D-shaped body of tests/pattern-names.test.js: e1 bottom, e2 an arc bulging along +X about (10, 5), e3 top, e4 left, extruded
// (f2); a box (f3) to pattern. `swapped` makes e2 a line and e1 an arc bulging along -Y, so e1's cylinder takes the index e2's side
// had, with the same count of faces.
function dBody({ swapped = false } = {}) {
  const sketch = swapped
    ? sketchOf({ id: 'f1', points: { p1: [0, 0], p2: [10, 0], p3: [10, 10], p4: [0, 10], d: [5, 0] }, lines: { e4: ['p4', 'p1'], e2: ['p2', 'p3'], e3: ['p3', 'p4'] }, arcs: { e1: ['d', 'p1', 'p2', true] } })
    : sketchOf({ id: 'f1', points: { p1: [0, 0], p2: [10, 0], p3: [10, 10], p4: [0, 10], c: [10, 5] }, lines: { e1: ['p1', 'p2'], e3: ['p3', 'p4'], e4: ['p4', 'p1'] }, arcs: { e2: ['c', 'p2', 'p3', true] } });
  const key = analyzeSketch(sketch).profiles[0].key;
  return [sketch, { id: 'f2', type: 'profile-extrude', sketch: 'f1', profiles: [key], operation: 'new', distance: 5 },
    { id: 'f3', type: 'box', operation: 'new', placement: XY, u: 30, v: 0, length: 4, width: 4, height: 4 }];
}
function axisOnSide(steps) {
  const mesh = run(steps);
  const side = mesh.faces.find((face) => face.body === 'f2' && face.axis?.kind === 'cylinder');
  return { id: 'f4', type: 'pattern', kind: 'circular', objectType: 'bodies', objects: ['f3'], axis: patternAxisReference(faceAxisRef(mesh, side), { face: side }, { named: true }), count: 3, angle: 360 };
}
const withName = (pattern, name) => ({ ...pattern, axis: { ...pattern.axis, face: { ...pattern.axis.face, name } } });

test('a lost face name on a body with names: another face at the stored index is refused, never taken by the index guard', () => {
  const pattern = axisOnSide(dBody());
  const lost = withName(pattern, LOST);
  // e1's cylinder now has the stored index, with the same count: today's guard took it (the pattern would turn about another axis).
  const unnamed = withName(pattern, undefined);
  assert.ok(!run([...dBody({ swapped: true }), unnamed]).error, 'a reference without a name: today\'s guard, unchanged');
  assert.throws(() => run([...dBody({ swapped: true }), lost]), GONE);
});

test('a lost face name: the face still exactly where it was stored, but named as another face, is refused (contradicting identity)', () => {
  const pattern = axisOnSide(dBody());
  assert.ok(!run([...dBody(), pattern]).error, 'found by its name');
  // Nothing moved, but no face carries the stored name and the face at the stored index is named f2:side:e2, which says it is not it.
  assert.throws(() => run([...dBody(), withName(pattern, LOST)]), GONE);
  // A name that meets the face's own (a face split or merged since: it carries the stored name among others) is found by name.
  assert.ok(!run([...dBody(), withName(pattern, { faces: ['f2:side:e2', 'f2:side:gone'] })]).error);
});

test('a lost edge name: the edge at the stored index exactly as stored but named as another edge is refused; moved, too', () => {
  const block = (length = 20) => [
    { id: 'f2', type: 'box', operation: 'new', placement: XY, u: 0, v: 0, length, width: 10, height: 10 },
    { id: 'f3', type: 'box', operation: 'new', placement: XY, u: 0, v: 20, length: 4, width: 4, height: 4 },
  ];
  const mesh = run(block());
  const edge = mesh.selectionEdges.find((item) => item.body === 'f2' && item.line && Math.abs(item.m[1]) < 1e-9 && Math.abs(item.m[2]) < 1e-9);
  const reference = patternAxisReference(edgeLineRef(edge), { edge }, { named: true });
  const pattern = (name) => ({ id: 'f4', type: 'pattern', kind: 'rectangular', objectType: 'bodies', objects: ['f3'], directions: [{ reference: { ...reference, edge: { ...reference.edge, name } }, count: 3, spacing: 10 }] });
  assert.ok(!run([...block(), pattern(reference.edge.name)]).error, 'found by its name');
  const lost = { faces: [['f2:-n'], ['f2:gone']] };
  // Exactly as stored, but its faces are f2:-n and f2:-v: only one of the stored faces' names, so it is another edge.
  assert.throws(() => run([...block(), pattern(lost)]), GONE);
  // The block longer: the edge at the stored index has moved (its ends and midpoint), and the count is unchanged.
  const unnamed = pattern(undefined);
  assert.ok(!run([...block(26), unnamed]).error, 'a reference without a name: today\'s guard, unchanged');
  assert.throws(() => run([...block(26), pattern(lost)]), GONE);
});

test('a lost name exactly where it was stored, on a face with no name of its own in the view, is taken as stored', () => {
  // A Features pattern of a boss joined on a block: instance 1's boss side has names only the version 23 view gives, so in the release's
  // view (an unmarked stored name) the body has names and that face has none: the name is lost, the face is still exactly as stored.
  const steps = [
    { id: 'f2', type: 'box', operation: 'new', placement: XY, u: 0, v: 0, length: 60, width: 10, height: 10 },
    { id: 'b2', type: 'cylinder', operation: 'join', placement: { frame: { axis: 'z', sign: 1, offset: 10 } }, u: 5, v: 5, diameter: 4, height: 3 },
    { id: 'p1', type: 'pattern', kind: 'rectangular', objectType: 'features', objects: ['b2'], directions: [{ reference: { origin: 'X' }, count: 2, spacing: 20 }] },
    { id: 'f3', type: 'box', operation: 'new', placement: XY, u: 0, v: 30, length: 4, width: 4, height: 4 },
  ];
  const mesh = run(steps);
  const side = mesh.faces.find((face) => face.body === 'f2' && face.axis?.kind === 'cylinder' && Math.abs(face.center[0] - 25) < 1e-6);
  assert.ok(side, 'instance 1\'s boss side');
  const axis = patternAxisReference(faceAxisRef(mesh, side), { face: side }, { named: true });
  const pattern = { id: 'f4', type: 'pattern', kind: 'circular', objectType: 'bodies', objects: ['f3'], axis: { ...axis, face: { ...axis.face, name: LOST } }, count: 3, angle: 360 };
  const result = run([...steps, pattern]);
  assert.ok(!result.error, result.error);
  assert.equal(result.faceRefresh?.f4, undefined, 'nothing brought up to date: it is where it was stored');
  // The boss moved: the lost name is no longer exactly as stored, so it is refused rather than following the index.
  const moved = steps.map((step) => (step.id === 'b2' ? { ...step, u: 6 } : step));
  assert.throws(() => run([...moved, pattern]), /The cylindrical, conical or toroidal face on f2 that this step references no longer exists/);
});
