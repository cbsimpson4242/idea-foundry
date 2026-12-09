import assert from 'node:assert/strict';
import { test } from 'node:test';
import { roundBisector, roundHandleSpecs, roundShowsPair } from '../src/round-handle.js';

// Which Fillet / Chamfer handles a session shows and where (src/round-handle.js).
const near = (a, b) => a.every((value, axis) => Math.abs(value - b[axis]) < 1e-9);
const S = Math.SQRT1_2;

test('the one handle points out of the material along the bisector of the two faces', () => {
  // The top front edge of a box: the top leaves the edge along +y, the front face down (-z). Convex: outwards is (0, -1, +1)/√2.
  assert.ok(near(roundBisector({ u: [[0, 1, 0], [0, 0, -1]], convex: true }), [0, -S, S]));
  // The inside edge of an L: the floor leaves along +y, the wall up (+z), and the empty corner is between them: (0, 1, 1)/√2.
  assert.ok(near(roundBisector({ u: [[0, 1, 0], [0, 0, 1]], convex: false }), [0, S, S]));
  // A 120° convex wedge (a hexagonal prism's edge): still the bisector, still away from the material.
  const u2 = [Math.cos(2 * Math.PI / 3), Math.sin(2 * Math.PI / 3), 0];
  const out = roundBisector({ u: [[1, 0, 0], u2], convex: true });
  assert.ok(near(out, [-Math.cos(Math.PI / 3), -Math.sin(Math.PI / 3), 0]), String(out));
  // No convexity in the frame: the edge record's `d` (into the material) decides; with neither, convex.
  assert.ok(near(roundBisector({ u: [[0, 1, 0], [0, 0, 1]] }, [0, -S, -S]), [0, S, S]));
  assert.ok(near(roundBisector({ u: [[0, 1, 0], [0, 0, -1]] }), [0, -S, S]));
  // No frame: minus `d`; nothing at all: null. Opposite faces have no bisector.
  assert.ok(near(roundBisector(null, [0, S, -S]), [0, -S, S]));
  assert.equal(roundBisector(null), null);
  assert.ok(near(roundBisector({ u: [[1, 0, 0], [-1, 0, 0]], convex: true }, [0, 0, -1]), [0, 0, 1]), 'falls back to d');
});

test('A and B only for two different sizes or a Two Distances chamfer', () => {
  const fillet = { kind: 'fillet', chamferType: 'two', radiusType: 'constant' };
  assert.equal(roundShowsPair(fillet, { a: '2', b: '2' }), false, 'an equal fillet: one handle');
  assert.equal(roundShowsPair(fillet, { a: '2', b: '3.5' }), true, 'two sizes: an elliptical fillet');
  assert.equal(roundShowsPair(fillet, { a: '', b: '' }), false);
  assert.equal(roundShowsPair(fillet, { a: '2', b: '2.0' }, (a, b) => Number(a) === Number(b)), false, 'the caller says what is the same size');
  assert.equal(roundShowsPair({ ...fillet, radiusType: 'variable' }, { a: '2', b: '3' }), false, 'Variable: one handle (start radius)');
  assert.equal(roundShowsPair({ ...fillet, radiusType: 'chord' }, { a: '2', b: '3' }), false);
  assert.equal(roundShowsPair({ kind: 'chamfer', chamferType: 'two', radiusType: 'constant' }, { a: '2', b: '2' }), true, 'Two Distances needs two values');
  assert.equal(roundShowsPair({ kind: 'chamfer', chamferType: 'equal', radiusType: 'constant' }, { a: '2', b: '3' }), false);
  assert.equal(roundShowsPair({ kind: 'chamfer', chamferType: 'angle', radiusType: 'constant' }, { a: '2', b: '3' }), false);
});

test('handle specs: one bisector handle with the signed size, or A and B along each face', () => {
  const edge = { a: [0, 0, 20], m: [20, 0, 20], b: [40, 0, 20] };
  const frame = { u: [[0, 1, 0], [0, 0, -1]], k: 1, convex: true };
  const [one, ...rest] = roundHandleSpecs({ edges: [edge], frames: [frame], kind: 'fillet', sizes: { a: 2.5, b: 2.5 }, pair: false });
  assert.deepEqual(rest, []);
  assert.deepEqual([one.id, one.anchor, one.value, one.size, one.single], ['a', [20, 0, 20], 2.5, 2.5, true]);
  assert.ok(near(one.dir, [0, -S, S]), 'a unit vector: one millimetre of size per millimetre of travel');
  const chamfer = roundHandleSpecs({ edges: [edge], frames: [frame], kind: 'chamfer', sizes: { a: 1.7 }, pair: false })[0];
  assert.equal(chamfer.value, -1.7, 'a chamfer is drawn back past the edge');
  assert.equal(roundHandleSpecs({ edges: [edge], frames: [frame], kind: 'fillet', sizes: { a: Number.NaN }, pair: false })[0].value, 0);
  // A and B along the faces; a fillet's reach is the setback factor k (a 60° wedge: k = cot 30°).
  const wide = { ...frame, k: Math.sqrt(3) };
  const [a, b] = roundHandleSpecs({ edges: [edge], frames: [wide], kind: 'fillet', sizes: { a: 2, b: 3 }, pair: true });
  assert.deepEqual([a.id, a.value, b.id, b.value, a.single], ['a', 2, 'b', 3, false]);
  assert.ok(near(a.dir, [0, Math.sqrt(3), 0]) && near(b.dir, [0, 0, -Math.sqrt(3)]));
  const [ca] = roundHandleSpecs({ edges: [edge], frames: [wide], kind: 'chamfer', sizes: { a: 2, b: 3 }, pair: true });
  assert.ok(near(ca.dir, [0, 1, 0]), 'a chamfer distance is measured along the face as it is');
  // The first edge that has a frame carries the handles; none: no handles.
  const second = { a: [0, 30, 20], m: [0, 15, 20], b: [0, 0, 20] };
  assert.deepEqual(roundHandleSpecs({ edges: [edge, second], frames: [null, frame], kind: 'fillet', sizes: { a: 1 }, pair: false })[0].anchor, [0, 15, 20]);
  assert.deepEqual(roundHandleSpecs({ edges: [edge], frames: [null], kind: 'fillet', sizes: { a: 1 }, pair: false }), []);
});
