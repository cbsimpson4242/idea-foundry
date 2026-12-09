// The shared axis picker and the parametric axis references it makes (axis-pick.js, move-pick.js faceAxisRef / edgeLineRef,
// move-refs.js face-axis LineRefs), checked without the kernel: every reference kind of Fusion's axis selector, its chip label, its
// preview segment, how Circular Pattern / Revolve / Move store it, project files and timeline dependencies.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { faceAxisRef, edgeLineRef, pickReference } from '../src/move-pick.js';
import { AXIS_PROMPT, axisCandidateLabel, axisLine, axisSegment, patternAxisReference, pickAxisCandidate } from '../src/axis-pick.js';
import { asLineReference, validatePattern, validatePatternReference } from '../src/pattern.js';
import { geometryOfRef, refGeometry, refLabel, validateRef } from '../src/move-refs.js';
import { validateFeature } from '../src/document.js';
import { parseProject, projectVersionFor, serializeProject } from '../src/project.js';
import { featureReferences, timelinePlan } from '../src/timeline.js';

const near = (a, b, tolerance = 1e-9) => assert.ok(Math.abs(a - b) <= tolerance, `${a} != ${b}`);
const bounds = (min, max) => ({ min, max });
// Face records as the kernel reports them (kernel.js displayBody): index, faceCount, exact centre, bounds and surface axis.
const outerWall = { body: 'f1', index: 0, faceCount: 5, plane: null, center: [0, 0, 25], bounds: bounds([-20, -20, 0], [20, 20, 50]), axis: { kind: 'cylinder', point: [0, 0, 0], dir: [0, 0, 1], xdir: [1, 0, 0], radius: 20 } };
const cone = { body: 'f5', index: 2, faceCount: 3, plane: null, center: [5, 5, 4], bounds: bounds([0, 0, 0], [10, 10, 8]), axis: { kind: 'cone', point: [5, 5, 10], dir: [0, 0, -1] } };
const torus = { body: 'f6', index: 0, faceCount: 1, plane: null, center: [0, 0, 7], bounds: bounds([-12, -12, 4], [12, 12, 10]), axis: { kind: 'torus', point: [0, 0, 7], dir: [0, 0, 1], radius: 9 } };
const sphere = { body: 'f7', index: 0, faceCount: 1, plane: null, center: [0, 0, 0], bounds: bounds([-5, -5, -5], [5, 5, 5]), axis: { kind: 'sphere', point: [0, 0, 0], dir: [0, 0, 1], radius: 5 } };
const flat = { body: 'f1', index: 1, faceCount: 5, plane: { axis: 'z', sign: -1, offset: 0 }, center: [0, 0, 0], bounds: bounds([-20, -20, 0], [20, 20, 0]) };
// Selection edge records (kernel.js selectionEdgeRecords): index, n, sa and the circle of a circular edge.
const rimEdge = { body: 'f1', index: 3, n: 9, sa: true, a: [20, 0, 50], b: [20, 0, 50], m: [-20, 0, 50], points: [20, 0, 50, 0, 20, 50, -20, 0, 50, 0, -20, 50, 20, 0, 50], circle: { center: [0, 0, 50], axis: [0, 0, 1], radius: 20 } };
const arcEdge = { ...rimEdge, index: 4, a: [20, 0, 50], b: [0, 20, 50], m: [14.142, 14.142, 50] };
const straight = { body: 'f8', index: 1, n: 12, sa: true, a: [0, 0, 0], b: [0, 0, 10], m: [0, 0, 5], points: [0, 0, 0, 0, 0, 10], line: true };

test('faceAxisRef: cylindrical, conical and toroidal faces give their axis through the point nearest the face centre', () => {
  const cylinder = faceAxisRef(null, outerWall);
  assert.deepEqual(cylinder, { kind: 'face-axis', body: 'f1', face: 0, n: 5, at: { point: [0, 0, 25], dir: [0, 0, 1] } });
  const conical = faceAxisRef(null, cone);
  assert.deepEqual(conical.at, { point: [5, 5, 4], dir: [0, 0, -1] });
  assert.equal(conical.n, 3);
  assert.equal(faceAxisRef(null, torus).kind, 'face-axis');
  assert.equal(faceAxisRef(null, sphere), null, 'a sphere has no axis');
  assert.equal(faceAxisRef(null, flat), null, 'a flat face has no axis');
  assert.equal(faceAxisRef(null, { ...outerWall, index: null }), null, 'a face without an exact index cannot be referenced');
  // The count comes from the mesh when the record does not carry it.
  assert.equal(faceAxisRef({ faces: [outerWall, { body: 'f1', index: 6 }] }, { ...outerWall, faceCount: undefined }).n, 7);
});

test('edgeLineRef: a circular or arc edge gives the axis through its centre, a straight edge its own line', () => {
  assert.deepEqual(edgeLineRef(rimEdge), { kind: 'edge', body: 'f1', edge: 3, n: 9, at: { point: [0, 0, 50], dir: [0, 0, 1] } });
  assert.deepEqual(edgeLineRef(arcEdge).at, { point: [0, 0, 50], dir: [0, 0, 1] });
  assert.deepEqual(edgeLineRef(straight), { kind: 'edge', body: 'f8', edge: 1, n: 12, at: { point: [0, 0, 5], dir: [0, 0, 10] } });
});

test('face-axis is a line LineRef of move-refs: validation, preview geometry and label', () => {
  const ref = faceAxisRef(null, outerWall);
  assert.equal(geometryOfRef(ref), 'line');
  validateRef(ref, 'line');
  assert.deepEqual(refGeometry(ref), { kind: 'line', point: [0, 0, 25], dir: [0, 0, 1] });
  assert.equal(refLabel(ref, () => 'Body1'), 'Face axis · Body1');
  assert.throws(() => validateRef({ ...ref, face: 5 }, 'line'), /invalid/);
  assert.throws(() => validateRef({ ...ref, at: { point: [0, 0, 0], dir: [0, 0, 0] } }, 'line'), /direction/);
});

// A viewport stand-in that reports one thing under the pointer.
const viewportWith = ({ edge = null, axis = null, face = null } = {}) => ({
  pickInspectEdge: () => edge, pickAxis: () => axis, pickFace: () => face, pickInspectPoint: () => null, pickSupport: () => null,
});
const event = { clientX: 100, clientY: 100 };

test('the shared picker takes each kind of axis: face, circular edge, arc edge, straight edge, origin axis', () => {
  const mesh = { faces: [outerWall], selectionEdges: [rimEdge, straight] };
  const face = pickAxisCandidate(viewportWith({ face: outerWall }), mesh, event);
  assert.equal(face.source, 'face');
  assert.equal(face.ref.kind, 'face-axis');
  const circle = pickAxisCandidate(viewportWith({ edge: rimEdge, face: outerWall }), mesh, event);
  assert.equal(circle.source, 'circle', 'an edge on the pointer wins over the face behind it');
  assert.equal(pickAxisCandidate(viewportWith({ edge: straight }), mesh, event).source, 'line');
  const origin = pickAxisCandidate(viewportWith({ axis: 'z', face: outerWall }), mesh, event);
  assert.deepEqual(origin.ref, { kind: 'axis', axis: 'z' });
  assert.equal(pickAxisCandidate(viewportWith({ face: flat }), mesh, event), null, 'a flat face is not an axis');
  assert.equal(pickAxisCandidate(viewportWith({ face: sphere }), mesh, event), null, 'a sphere is not an axis');
  // A command picking on the model before its step hands its own face picker.
  const frozen = pickAxisCandidate(viewportWith({ face: flat }), mesh, event, { pickFace: () => outerWall });
  assert.equal(frozen.ref.face, 0);
  // Move's point and plane picks are unchanged: a curved face is still no plane.
  assert.equal(pickReference(viewportWith({ face: outerWall }), mesh, event, 'plane'), null);
});

test('chip labels name the reference and its body; the preview segment runs over the picked face', () => {
  const bodyName = (id) => ({ f1: 'Body1', f8: 'Body2' })[id] ?? id;
  const label = (candidate) => axisCandidateLabel(candidate, { bodyName, constructionName: () => 'Axis 1' });
  assert.equal(label({ ref: faceAxisRef(null, outerWall), source: 'face', hover: { face: outerWall } }), 'Cylindrical face · Body1');
  assert.equal(label({ ref: faceAxisRef(null, cone), source: 'face', hover: { face: cone } }), 'Conical face · f5');
  assert.equal(label({ ref: faceAxisRef(null, torus), source: 'face', hover: { face: torus } }), 'Toroidal face · f6');
  assert.equal(label({ ref: edgeLineRef(rimEdge), source: 'circle', hover: { edge: rimEdge } }), 'Circular edge · Body1');
  assert.equal(label({ ref: edgeLineRef(arcEdge), source: 'circle', hover: { edge: arcEdge } }), 'Arc edge · Body1');
  assert.equal(label({ ref: edgeLineRef(straight), source: 'line', hover: { edge: straight } }), 'Straight edge · Body2');
  assert.equal(label({ ref: { kind: 'axis', axis: 'z' }, source: 'origin', hover: { origin: 'z' } }), 'Z axis');
  assert.equal(label({ ref: { kind: 'construction-axis', construction: 'f4', at: { point: [0, 0, 0], dir: [0, 0, 1] } }, source: 'construction', hover: {} }), 'Axis 1');
  const candidate = { ref: faceAxisRef(null, outerWall), source: 'face', hover: { face: outerWall } };
  assert.deepEqual(axisLine(candidate), { point: [0, 0, 25], dir: [0, 0, 1] });
  const [a, b] = axisSegment(candidate, { faces: [outerWall] });
  near(a[0], 0); near(a[1], 0); near(b[0], 0); near(b[1], 0);
  assert.ok(a[2] < 0 && b[2] > 50, 'the line spans the wall and a little beyond');
  const [o, p] = axisSegment({ ref: { kind: 'axis', axis: 'x' }, hover: {} }, { faces: [outerWall] });
  near(o[1], 0); near(p[2], 0); assert.ok(o[0] < -20 && p[0] > 20);
});

test('Circular Pattern stores origin and construction axes in their older shape and body geometry with its guarded topology', () => {
  assert.deepEqual(patternAxisReference({ kind: 'axis', axis: 'z' }), { origin: 'Z' });
  assert.deepEqual(patternAxisReference({ kind: 'construction-axis', construction: 'f4', at: { point: [0, 0, 0], dir: [0, 0, 1] } }), { construction: 'f4' });
  const face = faceAxisRef(null, outerWall);
  // The picked face: the older { body, face: { center } } shape plus index, count and axis, resolved as the face-axis LineRef.
  const storedFace = patternAxisReference(face, { face: outerWall });
  assert.deepEqual(storedFace, { body: 'f1', face: { center: [0, 0, 25], index: 0, n: 5, axis: { point: [0, 0, 25], dir: [0, 0, 1] } } });
  validatePatternReference(storedFace);
  assert.deepEqual(asLineReference(storedFace), face);
  const storedRim = patternAxisReference(edgeLineRef(rimEdge), { edge: rimEdge });
  assert.deepEqual(storedRim.edge, { a: rimEdge.a, m: rimEdge.m, b: rimEdge.b, index: 3, n: 9, axis: { point: [0, 0, 50], dir: [0, 0, 1] } });
  assert.deepEqual(asLineReference({ ...storedRim, reversed: true }), { ...edgeLineRef(rimEdge), reversed: true });
  assert.throws(() => validatePatternReference({ body: 'f1', face: { center: [0, 0, 25], index: 0 } }), /topology/);
  assert.throws(() => validatePatternReference({ body: 'f1', face: { center: [0, 0, 25], index: 5, n: 5, axis: { point: [0, 0, 0], dir: [0, 0, 1] } } }), /topology/);
  // Without the picked record the LineRef itself is stored (also valid).
  assert.deepEqual(patternAxisReference(face), face);
  validatePatternReference(face);
  validatePatternReference({ ...edgeLineRef(rimEdge), reversed: true });
  assert.throws(() => validatePatternReference({ ...face, reversed: 'yes' }), /reversal/);
  assert.throws(() => validatePatternReference({ kind: 'face', body: 'f1', face: 1, n: 5, at: { origin: [0, 0, 0], normal: [0, 0, 1] } }), /axis reference/);
  assert.throws(() => validatePatternReference({ kind: 'vertex', body: 'f1', edge: 1, end: 'start', n: 5, at: [0, 0, 0] }), /axis reference/);
  // Older reference shapes are unchanged.
  for (const ref of [{ origin: 'Z' }, { construction: 'f4' }, { sketch: 's', entity: 'e' }, { body: 'f1', face: { center: [0, 0, 25] } }, { body: 'f1', edge: { a: [1, 0, 0], m: [0, 1, 0], b: [1, 0, 0] } }]) validatePatternReference(ref);
  assert.throws(() => validatePatternReference(null), /reference is required/);
  assert.equal(AXIS_PROMPT, 'Select an axis: a cylindrical face, a circular edge, a straight edge, a construction axis or an origin axis');
});

const cup = [
  { id: 'f1', type: 'cylinder', operation: 'new', placement: { origin: 'XY' }, u: 0, v: 0, diameter: 40, height: 50 },
  { id: 'f2', type: 'shell', body: 'f1', faces: [{ index: 2, center: [0, 0, 50] }], direction: 'inside', insideThickness: 2, outsideThickness: 0, kind: 'sharp', tangentChain: false },
  { id: 'f3', type: 'cylinder', operation: 'new', placement: { origin: 'XY' }, u: 21.4, v: 0, diameter: 3, height: 50 },
];
const pattern = (axis) => ({ id: 'f4', type: 'pattern', kind: 'circular', objectType: 'bodies', objects: ['f3'], compute: 'identical', suppressed: [], axis, count: 25, angle: 360 });

test('a pattern on a face axis saves, reopens identically and needs no new file version', () => {
  const face = patternAxisReference(faceAxisRef(null, outerWall), { face: outerWall });
  const features = [...cup, pattern(face)];
  features.forEach(validateFeature);
  const text = serializeProject({ name: 'Cup', features });
  const reopened = parseProject(text);
  assert.deepEqual(reopened.features, features);
  // The same file version as the same document patterned about the Z axis: the new shape is refused by older apps by itself.
  assert.equal(projectVersionFor(features), projectVersionFor([...cup, pattern({ origin: 'Z' })]));
  assert.equal(JSON.parse(text).version, projectVersionFor([...cup, pattern({ origin: 'Z' })]));
  // An older app's pattern validation (main before this change) still reads the stored shapes by their exact centre or coordinates,
  // so it builds the same pattern while the geometry is unchanged (and refuses, repairably, once the face has moved); a bare
  // LineRef, which the UI does not store for patterns, it refuses by itself.
  const legacy = (r) => { const variants = ['origin', 'vector', 'sketch', 'body', 'construction'].filter((k) => Object.hasOwn(r, k)); if (variants.length !== 1) throw new Error('one source'); if (r.body !== undefined && Boolean(r.edge) === Boolean(r.face)) throw new Error('body'); if (r.edge && !['a', 'm', 'b'].every((k) => Array.isArray(r.edge[k]))) throw new Error('edge'); if (r.face && !Array.isArray(r.face.center)) throw new Error('face'); };
  legacy(face);
  legacy(patternAxisReference(edgeLineRef(rimEdge), { edge: rimEdge }));
  for (const ref of [faceAxisRef(null, outerWall), { ...faceAxisRef(null, outerWall), face: 3 }, edgeLineRef(rimEdge), { ...edgeLineRef(rimEdge), edge: 0 }]) assert.throws(() => legacy(ref));
});

test('a face-axis reference makes the pattern depend on the body\'s feature; a missing body is a repairable error', () => {
  const face = patternAxisReference(faceAxisRef(null, outerWall), { face: outerWall });
  assert.ok(featureReferences(pattern(face)).has('f1'));
  assert.ok(featureReferences(pattern({ ...face, body: 'f9:2:f3' })).has('f9'), 'a pattern copy body depends on its pattern');
  const withoutCup = [cup[2], pattern(face)];
  const plan = timelinePlan(withoutCup, withoutCup.length);
  assert.equal(plan.states[1].status, 'error');
  assert.match(plan.states[1].error, /f1/);
});

test('Revolve validation takes parametric axis LineRefs; Sweep paths still refuse them', () => {
  const revolve = (axis) => ({ id: 'rv', type: 'revolve', sketch: 's', profiles: ['p'], axis, angle: 360, extent: { type: 'full' }, operation: 'new' });
  validateFeature(revolve(faceAxisRef(null, outerWall)));
  validateFeature(revolve(edgeLineRef(rimEdge)));
  validateFeature(revolve(patternAxisReference(faceAxisRef(null, outerWall), { face: outerWall })));
  validateFeature(revolve(patternAxisReference(edgeLineRef(rimEdge), { edge: rimEdge })));
  validateFeature(revolve({ origin: 'Y' }));
  assert.throws(() => validateFeature(revolve({ ...faceAxisRef(null, outerWall), reversed: true })), /cannot be reversed/);
  assert.throws(() => validateFeature({ id: 'sw', type: 'sweep', sketch: 's', profiles: ['p'], path: [edgeLineRef(straight)], operation: 'new' }), /path/);
  // Rectangular Pattern directions and Pattern on Path validate the same shapes (the kernel refuses a face as a direction).
  validatePattern({ id: 'p', type: 'pattern', kind: 'rectangular', objectType: 'bodies', objects: ['a'], directions: [{ reference: edgeLineRef(straight), count: 2, spacing: 5 }] });
});
