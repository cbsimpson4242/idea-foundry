import assert from 'node:assert/strict';
import { test } from 'node:test';
import { SNAP_PIXELS } from '../src/drag-snap.js';
import { createRemembered } from '../src/remembered.js';
import { ROUND_FIRST_SIZE, roundDragScale, roundDragValue } from '../src/round-drag.js';
import { MIN_ROUND_SIZE } from '../src/round.js';
import { ROUND_START_SIZE, edgeRoom, faceReach, roundStartSize, roundTexts, smallerRoundStart, startedRoundTexts } from '../src/round-start.js';

// The size a new Fillet / Chamfer opens with (src/round-start.js): 1 mm, smaller where a face beside the edge is narrow, never an
// earlier round's size; a re-edit keeps its own sizes.

// A mesh of flat quads, each one face of body 'f1' (index = position), two triangles a quad.
function quads(...faces) {
  const vertices = [];
  const triangles = [];
  const records = faces.map((corners, index) => {
    const base = vertices.length / 3;
    for (const corner of corners) vertices.push(...corner);
    triangles.push(base, base + 1, base + 2, base, base + 2, base + 3);
    return { body: 'f1', index, start: index * 2, count: 2 };
  });
  return { vertices: new Float32Array(vertices), triangles: new Uint32Array(triangles), faces: records };
}
// The top edge of a wall along y (0 to 20) at x = 0, z = 0: the top face runs `top` mm along -x, the side wall `side` mm down -z.
// The edge record is what kernel.js edgeRecords gives: the faces beside it by index and the two directions, in either order.
function wallEdge({ top, side, k = 1, faces = [0, 1], u = [[-1, 0, 0], [0, 0, -1]] }) {
  const mesh = quads(
    [[0, 0, 0], [0, 20, 0], [-top, 20, 0], [-top, 0, 0]],
    [[0, 0, 0], [0, 0, -side], [0, 20, -side], [0, 20, 0]],
  );
  return { mesh, record: { key: 'e', body: 'f1', a: [0, 0, 0], m: [0, 10, 0], b: [0, 20, 0], u, k, faces } };
}

test('a new round starts at 1 mm, the drag\'s first rung, whatever was committed before', () => {
  assert.equal(ROUND_START_SIZE, 1);
  assert.equal(ROUND_START_SIZE, ROUND_FIRST_SIZE, 'the start is a rung of the handle drag');
  // An 18.5 mm fillet committed earlier (the reported case) is in the browser's remembered values: it has no say.
  const storage = new Map();
  const remembered = createRemembered({ storage: { getItem: (key) => storage.get(key) ?? null, setItem: (key, value) => storage.set(key, value) } });
  remembered.set('fillet.size', '18.5');
  remembered.set('chamfer.size', '18.5');
  const { mesh, record } = wallEdge({ top: 30, side: 25 });
  for (const kind of ['fillet', 'chamfer']) {
    const size = roundStartSize([record], mesh, kind);
    assert.equal(size, 1, `a new ${kind} on a wide edge`);
    assert.deepEqual(startedRoundTexts(roundTexts({}, false), { a: false, b: false, end: false }, size), { a: '1', b: '1', end: '1', angle: '45' },
      `A, B and the end radius show 1 mm and a chamfer angle 45° (${kind})`);
  }
  // Nothing picked yet (the command opened with an empty selection): 1 mm.
  assert.equal(roundStartSize([], mesh), 1);
  assert.equal(roundStartSize([], null), 1);
});

test('a re-edit opens with its own stored sizes and expressions', () => {
  assert.deepEqual(roundTexts({ size: 18.5 }, true), { a: '18.5', b: '18.5', end: '18.5', angle: '45' });
  assert.deepEqual(roundTexts({ size: 3, size2: 5 }, true), { a: '3', b: '5', end: '3', angle: '45' });
  assert.deepEqual(roundTexts({ size: 2, endSize: 4 }, true), { a: '2', b: '2', end: '4', angle: '45' });
  assert.deepEqual(roundTexts({ size: 3, angle: 30 }, true), { a: '3', b: '3', end: '3', angle: '30' });
  assert.deepEqual(roundTexts({ size: 2 }, true, { size: 'h / 5' }), { a: 'h / 5', b: 'h / 5', end: 'h / 5', angle: '45' });
  // A new one has no size until it is given the start.
  assert.deepEqual(roundTexts({}, false), { a: '', b: '', end: '', angle: '45' });
});

test('the start leaves B and the end radius alone once they were set on their own', () => {
  const texts = { a: '1', b: '4', end: '3', angle: '30' };
  assert.deepEqual(startedRoundTexts(texts, { b: true, end: true }, 0.6), { a: '0.6', b: '4', end: '3', angle: '30' });
  assert.deepEqual(startedRoundTexts(texts, { b: false, end: true }, 0.6), { a: '0.6', b: '0.6', end: '3', angle: '30' });
});

test('beside a thin wall the start is smaller: 40% of the narrowest face, in tenths of a millimetre', () => {
  // A 1.5 mm wall: 0.6 mm (a round of both its top edges leaves wall between them).
  let { mesh, record } = wallEdge({ top: 1.5, side: 25 });
  assert.equal(roundStartSize([record], mesh), 0.6);
  assert.equal(roundStartSize([record], mesh, 'chamfer'), 0.6);
  // The faces listed the other way round, or the directions: each face still goes with the direction it runs along.
  ({ mesh, record } = wallEdge({ top: 1.5, side: 25, faces: [1, 0] }));
  assert.equal(roundStartSize([record], mesh), 0.6);
  ({ mesh, record } = wallEdge({ top: 1.5, side: 25, u: [[0, 0, -1], [-1, 0, 0]] }));
  assert.equal(roundStartSize([record], mesh), 0.6);
  // A short side wall limits it the same way.
  ({ mesh, record } = wallEdge({ top: 25, side: 2 }));
  assert.equal(roundStartSize([record], mesh), 0.8);
  // A fillet reaches further along the faces of a sharp edge (k > 1, kernel.js setbackFactor); a chamfer's distance does not.
  ({ mesh, record } = wallEdge({ top: 1.5, side: 25, k: 2 }));
  assert.equal(roundStartSize([record], mesh, 'fillet'), 0.3);
  assert.equal(roundStartSize([record], mesh, 'chamfer'), 0.6);
  // 2.5 mm and wider: 1 mm.
  ({ mesh, record } = wallEdge({ top: 2.5, side: 25 }));
  assert.equal(roundStartSize([record], mesh), 1);
  // Never below the smallest round there is.
  ({ mesh, record } = wallEdge({ top: 0.05, side: 25 }));
  assert.equal(roundStartSize([record], mesh), MIN_ROUND_SIZE);
  // The narrowest of several edges decides.
  const wide = wallEdge({ top: 30, side: 25 });
  const thin = wallEdge({ top: 1.5, side: 25 });
  const both = quads(
    [[0, 0, 0], [0, 20, 0], [-30, 20, 0], [-30, 0, 0]], [[0, 0, 0], [0, 0, -25], [0, 20, -25], [0, 20, 0]],
    [[0, 0, 0], [0, 20, 0], [-1.5, 20, 0], [-1.5, 0, 0]], [[0, 0, 0], [0, 0, -25], [0, 20, -25], [0, 20, 0]],
  );
  assert.equal(roundStartSize([wide.record, { ...thin.record, key: 'e2', faces: [2, 3] }], both), 0.6);
});

test('the face reach and edge room are read from the mesh, and anything missing leaves the 1 mm start', () => {
  const { mesh, record } = wallEdge({ top: 1.5, side: 25 });
  assert.ok(Math.abs(faceReach(mesh, mesh.faces[0], record.m, [-1, 0, 0]) - 1.5) < 1e-6);
  assert.ok(Math.abs(faceReach(mesh, mesh.faces[1], record.m, [0, 0, -1]) - 25) < 1e-6);
  assert.ok(Number.isNaN(faceReach(mesh, null, record.m, [-1, 0, 0])));
  assert.ok(Math.abs(edgeRoom(record, mesh) - 1.5) < 1e-6);
  // Unnormalised directions are made unit first.
  assert.ok(Math.abs(edgeRoom({ ...record, u: [[-3, 0, 0], [0, 0, -2]] }, mesh) - 1.5) < 1e-6);
  for (const broken of [null, { ...record, u: null }, { ...record, faces: [0] }, { ...record, faces: [0, 9] }, { ...record, m: [0, 0] }, { ...record, u: [[0, 0, 0], [0, 0, -1]] }]) {
    assert.equal(edgeRoom(broken, mesh), Infinity);
    assert.equal(roundStartSize([broken], mesh), 1);
  }
  assert.equal(roundStartSize([record], { faces: mesh.faces }), 1, 'no vertices: 1 mm');
});

test('when the kernel refuses the start, smaller starts are tried in turn, then none', () => {
  assert.equal(smallerRoundStart(1), 0.5);
  assert.equal(smallerRoundStart(0.6), 0.5);
  assert.equal(smallerRoundStart(0.5), 0.2);
  assert.equal(smallerRoundStart(0.2), 0.1);
  assert.equal(smallerRoundStart(0.1), null);
  assert.equal(smallerRoundStart(MIN_ROUND_SIZE), null);
  assert.equal(smallerRoundStart(Number.NaN), null);
});

test('a drag from the start size, or from a size between rungs, never jumps on the first move', () => {
  for (const perPixel of [0.01, 0.05, 0.2, 0.9, 5]) {
    const scale = roundDragScale(perPixel);
    // From the 1 mm start: the first pixels either way keep 1 mm; the next rung comes a full step later.
    for (const px of [1, 2, -1, -2]) assert.equal(roundDragValue(ROUND_START_SIZE, px, scale), 1, `${perPixel} mm/px, ${px} px`);
    // From a start made smaller for a thin wall (0.6 mm) or a typed size (2.37 mm): it holds until a rung is reached, and the
    // values only grow with the pointer.
    for (const start of [0.6, 0.3, 2.37]) {
      for (const px of [1, -1]) assert.equal(roundDragValue(start, px, scale), start, `${perPixel} mm/px from ${start}: ${px} px holds`);
      const values = [];
      for (let px = 0; px <= 40; px++) values.push(roundDragValue(start, px, scale));
      assert.ok(values.every((value, index) => !index || value >= values[index - 1]), `${perPixel} mm/px from ${start}: ${values}`);
      assert.ok(values.at(-1) > start, `${perPixel} mm/px from ${start}: it grows (${values})`);
      // After the first rung reached, the next ones come no faster than one per 8 px.
      const changes = values.map((value, index) => (index && value !== values[index - 1] ? index : null)).filter((index) => index !== null);
      for (let at = 1; at < changes.length; at++) assert.ok(changes[at] - changes[at - 1] >= SNAP_PIXELS - 1, `${perPixel} mm/px from ${start}: ${values}`);
      const back = [];
      for (let px = 0; px >= -40; px--) back.push(roundDragValue(start, px, scale));
      assert.ok(back.every((value, index) => !index || value <= back[index - 1]), `${perPixel} mm/px from ${start} back: ${back}`);
    }
  }
  // Zoomed out (1 mm step, 8 px a step): from 0.6 mm the next rung, 1 mm, is 0.4 of a step (3.2 px) away; zero 0.6 of one.
  const out = roundDragScale(0.9);
  assert.deepEqual([1, 3, 4, 8, 12].map((px) => roundDragValue(0.6, px, out)), [0.6, 0.6, 1, 1, 2]);
  assert.deepEqual([-1, -4, -5, -9].map((px) => roundDragValue(0.6, px, out)), [0.6, 0.6, 0, 0]);
});
