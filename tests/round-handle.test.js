import assert from 'node:assert/strict';
import { test } from 'node:test';
import { roundBisector, roundEdgeAlong, roundHandleReach, roundHandleSpecs, roundShowsPair } from '../src/round-handle.js';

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
  // B being set on its own (or its typed field opened with Tab) shows A and B on a Constant fillet even while the sizes are equal,
  // so B can be reached; it changes nothing for the other types.
  const same = (a, b) => Number(a) === Number(b);
  assert.equal(roundShowsPair(fillet, { a: '2', b: '2' }, same, true), true, 'B split off: A and B while still equal');
  assert.equal(roundShowsPair({ ...fillet, radiusType: 'variable' }, { a: '2', b: '2' }, same, true), false);
  assert.equal(roundShowsPair({ kind: 'chamfer', chamferType: 'equal', radiusType: 'constant' }, { a: '2', b: '2' }, same, true), false);
});

test('handle specs: one bisector handle with the signed size, or A and B along each face', () => {
  const edge = { a: [0, 0, 20], m: [20, 0, 20], b: [40, 0, 20] };
  const frame = { u: [[0, 1, 0], [0, 0, -1]], k: 1, convex: true };
  const [one, ...rest] = roundHandleSpecs({ edges: [edge], frames: [frame], kind: 'fillet', sizes: { a: 2.5, b: 2.5 }, pair: false });
  assert.deepEqual(rest, []);
  assert.deepEqual([one.id, one.anchor, one.value, one.size, one.single], ['a', [20, 0, 20], 2.5, 2.5, true]);
  assert.ok(near(one.dir, [0, -S, S]), 'a unit vector: one millimetre of size per millimetre of travel');
  assert.ok(near(one.along.map(Math.abs), [1, 0, 0]), 'the edge runs along x');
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

test('the edge direction comes from the two faces of the frame', () => {
  assert.ok(near(roundEdgeAlong({ u: [[0, 1, 0], [0, 0, -1]] }).map(Math.abs), [1, 0, 0]));
  // A 120° wedge along z.
  assert.ok(near(roundEdgeAlong({ u: [[1, 0, 0], [Math.cos(2 * Math.PI / 3), Math.sin(2 * Math.PI / 3), 0]] }).map(Math.abs), [0, 0, 1]));
  assert.equal(roundEdgeAlong(null), null);
  assert.equal(roundEdgeAlong({ u: [[1, 0, 0], [-1, 0, 0]] }), null, 'opposite faces');
});

test('the handle rides far enough out along its line to keep off its own edge on screen', () => {
  const options = { min: 26, clear: 26, max: 80 };
  const offEdge = (line, along, reach) => {
    // The distance of the disc's centre from the edge's line through the anchor.
    const l = Math.hypot(line.x, line.y);
    const a = Math.hypot(along.x, along.y);
    return Math.abs((line.x / l) * reach * (along.y / a) - (line.y / l) * reach * (along.x / a));
  };
  // Square to the edge on screen: the plain offset.
  assert.equal(roundHandleReach({ x: 0, y: -1 }, { x: 1, y: 0 }, options), 26);
  // The case a double-click on a box's top front edge met: the bisector seen about 20° from the edge put the disc 9 px from the
  // edge, inside its 17 px hit disc. Now it moves out along its line until it is `clear` from the edge.
  const line = { x: -0.77, y: -0.64 };
  const along = { x: 0.94, y: 0.34 };
  const reach = roundHandleReach(line, along, options);
  assert.ok(reach > 26 && reach <= 80, String(reach));
  assert.ok(Math.abs(offEdge(line, along, reach) - 26) < 1e-6, String(offEdge(line, along, reach)));
  assert.ok(offEdge(line, along, 26) < 17, 'the old offset lay on the edge');
  // Seen almost along the edge: as far as `max`, no further. Lengths do not matter, only directions.
  assert.equal(roundHandleReach({ x: 1, y: 0.01 }, { x: 1, y: 0 }, options), 80);
  assert.equal(roundHandleReach({ x: 1, y: 0 }, { x: -3, y: 0 }, options), 80);
  assert.equal(roundHandleReach({ x: 0, y: -5 }, { x: 40, y: 0 }, options), 26);
  // No edge direction, or the edge seen end-on: the plain offset.
  assert.equal(roundHandleReach({ x: 0, y: -1 }, null, options), 26);
  assert.equal(roundHandleReach({ x: 0, y: -1 }, { x: 0, y: 0 }, options), 26);
});

test('the handle comes up where the edge was clicked, its frame turned with the edge', async () => {
  const { nearestOnEdge, turnWithTangent, frameAt } = await import('../src/round-handle.js');
  // Seen from above (x right, y down the screen), 10 px per mm.
  const project = ([x, y]) => ({ x: x * 10, y: -y * 10 });
  const straight = [0, 0, 5, 20, 0, 5];
  const hit = nearestOnEdge(straight, project, { x: 63, y: 4 });
  assert.ok(near(hit.point, [6.3, 0, 5]), JSON.stringify(hit));
  assert.ok(near(hit.tangent, [1, 0, 0]));
  assert.ok(near(nearestOnEdge(straight, project, { x: -50, y: 0 }).point, [0, 0, 5]), 'clamped to the ends');
  assert.equal(nearestOnEdge([0, 0, 0], project, { x: 0, y: 0 }), null);
  assert.equal(nearestOnEdge(straight, project, { x: NaN, y: 0 }), null);
  // A quarter circle sampled in three segments: the click picks the nearest one.
  const r = 10;
  const arc = [0, 1, 2, 3].flatMap((i) => [r * Math.cos(i * Math.PI / 6), r * Math.sin(i * Math.PI / 6), 0]);
  const onArc = nearestOnEdge(arc, project, project([0.5, 9.9]));
  assert.ok(Math.abs(onArc.point[1] - 9.5) < 0.6 && onArc.point[0] < 3, JSON.stringify(onArc));
  // Turning by the tangent: a circle's top rim frame at (r, 0) moved to (0, r) turns 90° about z.
  const turned = turnWithTangent([-1, 0, 0], [0, 1, 0], [-1, 0, 0]);
  assert.ok(near(turned, [0, -1, 0]), String(turned));
  assert.ok(near(turnWithTangent([0, 0, -1], [0, 1, 0], [-1, 0, 0]), [0, 0, -1]), 'the axis direction stays');
  assert.ok(near(turnWithTangent([1, 2, 3], [1, 0, 0], [-1, 0, 0]), [1, 2, 3]), 'a tangent of the other sign is the same line');
  const frame = { u: [[-1, 0, 0], [0, 0, -1]], convex: true, k: 1 };
  const moved = frameAt(frame, [-S, 0, -S], [1, 0, 0]);
  assert.ok(near(moved.frame.u[0], [0, 1, 0]) || near(moved.frame.u[0], [0, -1, 0]), JSON.stringify(moved.frame.u));
  assert.equal(moved.frame.convex, true);
});

test('handle specs sit at the clicked point when one is given', async () => {
  const frame = { u: [[0, 1, 0], [0, 0, -1]], convex: true, k: 1 };
  const edges = [{ a: [0, 0, 0], m: [10, 0, 0], b: [20, 0, 0] }, { a: [20, 0, 0], m: [20, 5, 0], b: [20, 10, 0] }];
  const plain = roundHandleSpecs({ edges, frames: [frame, frame], kind: 'fillet', sizes: { a: 1 }, pair: false });
  assert.deepEqual(plain[0].anchor, [10, 0, 0], 'no click: the midpoint of the first edge');
  const placed = roundHandleSpecs({ edges, frames: [frame, frame], kind: 'fillet', sizes: { a: 1 }, pair: false, place: { index: 0, point: [3.7, 0, 0], tangent: [1, 0, 0] } });
  assert.deepEqual(placed[0].anchor, [3.7, 0, 0]);
  assert.ok(near(placed[0].dir, plain[0].dir), 'a straight edge keeps its bisector');
  const second = roundHandleSpecs({ edges, frames: [frame, { u: [[-1, 0, 0], [0, 0, -1]], convex: true, k: 1 }], kind: 'fillet', sizes: { a: 1 }, pair: false, place: { index: 1, point: [20, 7, 0], tangent: [0, 1, 0] } });
  assert.deepEqual(second[0].anchor, [20, 7, 0], 'the clicked edge, not the first');
  const missing = roundHandleSpecs({ edges, frames: [frame, null], kind: 'fillet', sizes: { a: 1 }, pair: false, place: { index: 1, point: [20, 7, 0], tangent: [0, 1, 0] } });
  assert.deepEqual(missing[0].anchor, [10, 0, 0], 'an edge without a frame: back to the first edge');
});
