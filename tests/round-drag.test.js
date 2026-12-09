import assert from 'node:assert/strict';
import { test } from 'node:test';
import { SNAP_PIXELS } from '../src/drag-snap.js';
import { ROUND_FIRST_SIZE, ROUND_MAX_STEP, ladderPosition, ladderValue, roundDragScale, roundDragValue, roundKindSwitch } from '../src/round-drag.js';

// The Fillet / Chamfer handles' drag rate and the Fillet <-> Chamfer switch through zero (src/round-drag.js).

test('the step is drag-snap\'s, never coarser than 1 mm, and a step never takes less than 8 px', () => {
  assert.equal(ROUND_MAX_STEP, 1);
  assert.equal(ROUND_FIRST_SIZE, 1);
  // Zoomed out on a 300 mm flange (0.9 mm per px): drag-snap would take 10 mm; the round takes 1 mm per 8 px.
  assert.deepEqual(roundDragScale(0.9), { step: 1, rate: 1 / SNAP_PIXELS });
  // Far out (5 mm per px): still 1 mm per 8 px.
  assert.deepEqual(roundDragScale(5), { step: 1, rate: 1 / SNAP_PIXELS });
  // An ordinary view (0.17 mm per px, drag-snap's 2 mm): 1 mm per 8 px.
  assert.deepEqual(roundDragScale(0.17), { step: 1, rate: 1 / SNAP_PIXELS });
  // Zoomed in enough for a finer step: drag-snap's own choice, and the size follows the pointer 1:1.
  assert.deepEqual(roundDragScale(0.05), { step: 0.5, rate: 0.05 });
  assert.deepEqual(roundDragScale(0.01), { step: 0.1, rate: 0.01 });
  // A step kept from the last drag (drag-snap's hold) is capped too.
  assert.equal(roundDragScale(0.9, 10).step, 1);
  // Nothing known about the rate: the finest step, at 8 px.
  assert.deepEqual(roundDragScale(Number.NaN), { step: 0.1, rate: 0.1 / SNAP_PIXELS });
  assert.deepEqual(roundDragScale(Infinity), { step: 1, rate: 1 / SNAP_PIXELS });
  for (const perPixel of [0.001, 0.01, 0.03, 0.1, 0.2, 0.5, 1, 3, 20]) {
    const { step, rate } = roundDragScale(perPixel);
    assert.ok(step <= 1 && step / rate >= SNAP_PIXELS - 1e-9, `${perPixel} mm/px: ${step} mm over ${step / rate} px`);
  }
});

test('the ladder: zero, then 1 mm, then on by the step, the same either side of zero', () => {
  assert.deepEqual([-2.6, -1.4, -0.6, -0.4, 0, 0.4, 0.6, 1.4, 1.6, 2.6].map((position) => ladderValue(position, 1)), [-3, -1, -1, 0, 0, 0, 1, 1, 2, 3]);
  assert.deepEqual([0.04, 0.06, 0.16, 0.26].map((position) => ladderValue(position, 0.1)), [0, 1, 1.1, 1.2]);
  assert.deepEqual([0.3, 0.8, 1.3].map((position) => ladderValue(position, 0.5)), [1, 1.5, 2]);
  assert.ok(Object.is(ladderValue(-0.1, 1), 0), 'no negative zero');
  // Every rung is written without floating-point dust.
  for (let rung = 1; rung < 200; rung++) assert.equal(String(ladderValue(rung * 0.1, 0.1)).length <= 4, true);
  // ladderPosition is its inverse on the rungs; a size below the first rung sits proportionally below it.
  for (const value of [-7, -1, 0, 1, 1.5, 12]) assert.equal(ladderValue(ladderPosition(value, 0.5), 0.5), value);
  assert.equal(ladderPosition(0.5, 0.2), 0.1);
  assert.equal(ladderPosition(Number.NaN, 1), 0);
});

test('a drag from zero starts at 1 mm and a small drag gives a few millimetres at any zoom', () => {
  for (const perPixel of [0.01, 0.05, 0.2, 0.5, 0.9, 2, 10]) {
    const scale = roundDragScale(perPixel);
    const values = [];
    for (let px = 0; px <= 15; px++) values.push(roundDragValue(0, px, scale));
    const moved = values.filter(Boolean);
    assert.equal(moved[0], 1, `${perPixel} mm/px: the first value off zero is 1 mm (${values})`);
    assert.ok(values.at(-1) <= 3, `${perPixel} mm/px: 15 px gives at most a few mm (${values})`);
    assert.ok(values.every((value, index) => !index || value >= values[index - 1]), `${perPixel} mm/px: it only grows (${values})`);
    // Steps after the first are the step, and arrive no faster than one per 8 px.
    const changes = values.map((value, index) => (index && value !== values[index - 1] ? index : null)).filter((index) => index !== null);
    for (let at = 1; at < changes.length; at++) assert.ok(changes[at] - changes[at - 1] >= SNAP_PIXELS - 1, `${perPixel} mm/px: ${values}`);
  }
  // Zoomed out: 1 mm per 8 px from the first millimetre (2 mm at 15 px).
  const out = roundDragScale(0.9);
  assert.deepEqual([3, 5, 11, 13, 15, 40].map((px) => roundDragValue(0, px, out)), [0, 1, 1, 2, 2, 5]);
  // Zoomed in close (0.1 mm step): 1, 1.1, 1.2 ...
  const close = roundDragScale(0.01);
  assert.deepEqual([4, 6, 16, 26].map((px) => roundDragValue(0, px, close)), [0, 1, 1.1, 1.2]);
});

test('a drag continues from the size it starts on, at the same rate, and runs through zero to the other sign', () => {
  const scale = roundDragScale(0.9);
  assert.equal(roundDragValue(3, 0, scale), 3, 'the press itself changes nothing');
  assert.equal(roundDragValue(2.37, 0, scale), 2.37, 'nor does it move a typed size');
  assert.deepEqual([3, 5, 8, 16].map((px) => roundDragValue(3, px, scale)), [3, 4, 4, 5]);
  assert.deepEqual([-8, -16, -24, -32, -40].map((px) => roundDragValue(3, px, scale)), [2, 1, 0, -1, -2]);
  // A chamfer's handle is negative: outwards it grows, inwards it runs through zero into a fillet.
  assert.deepEqual([-8, 8, 16, 24, 32].map((px) => roundDragValue(-2, px, scale)), [-3, -1, 0, 1, 2]);
  // A typed size below 1 mm: one step either way reaches 1 mm or zero.
  assert.deepEqual([5, -5].map((px) => roundDragValue(0.5, px, scale)), [1, 0]);
  // Alt: free values at the same rate, no ladder.
  assert.equal(roundDragValue(0, 10, scale, true), 1.25);
  assert.equal(roundDragValue(1, -12, scale, true), -0.5);
  assert.deepEqual([0, 3, 5].map((px) => roundDragValue(Number.NaN, px, scale)), [0, 0, 1], 'no size yet is zero');
});

test('switching to a chamfer keeps the other size: equal sizes give Equal Distance, different ones Two Distances', () => {
  const fillet = { kind: 'fillet', chamferType: 'two', radiusType: 'constant' };
  const startOf = (session, equal) => ({ ...session, equal });
  assert.deepEqual(roundKindSwitch(fillet, startOf(fillet, true), 'chamfer', 'a'), { kind: 'chamfer', chamferType: 'equal', radiusType: 'constant', follow: true });
  assert.deepEqual(roundKindSwitch(fillet, startOf(fillet, false), 'chamfer', 'a'), { kind: 'chamfer', chamferType: 'two', radiusType: 'constant', follow: false });
  // Handle B dragged: always Two Distances, so B stays under the pointer.
  assert.deepEqual(roundKindSwitch(fillet, startOf(fillet, true), 'chamfer', 'b'), { kind: 'chamfer', chamferType: 'two', radiusType: 'constant', follow: false });
  // A Variable fillet keeps its radius type for the way back.
  const variable = { ...fillet, radiusType: 'variable' };
  assert.deepEqual(roundKindSwitch(variable, startOf(variable, true), 'chamfer', 'a'), { kind: 'chamfer', chamferType: 'equal', radiusType: 'variable', follow: true });
  // Same kind: nothing changes.
  assert.deepEqual(roundKindSwitch(fillet, startOf(fillet, true), 'fillet', 'a'), { kind: 'fillet', chamferType: 'two', radiusType: 'constant', follow: false });
});

test('switching to a fillet: Two Distances keeps both sizes, Equal Distance and Distance and Angle keep A only, and a round trip restores', () => {
  const run = (session, start, path) => path.reduce((now, [kind, dragged]) => {
    const next = roundKindSwitch(now, start, kind, dragged);
    return { kind: next.kind, chamferType: next.chamferType, radiusType: next.radiusType, follows: [...(now.follows ?? []), next.follow] };
  }, session);
  // A Distance and Angle chamfer dragged into a fillet (B follows A) and back is Distance and Angle again.
  const angle = { kind: 'chamfer', chamferType: 'angle', radiusType: 'constant' };
  assert.deepEqual(run(angle, { ...angle, equal: true }, [['fillet', 'a'], ['chamfer', 'a']]), { kind: 'chamfer', chamferType: 'angle', radiusType: 'constant', follows: [true, true] });
  // Two Distances into a fillet keeps both sizes; back it is Two Distances.
  const two = { kind: 'chamfer', chamferType: 'two', radiusType: 'constant' };
  assert.deepEqual(run(two, { ...two, equal: false }, [['fillet', 'a'], ['chamfer', 'a']]), { kind: 'chamfer', chamferType: 'two', radiusType: 'constant', follows: [false, false] });
  // An Equal Distance chamfer: a fillet with B following A, and back Equal Distance.
  const equal = { kind: 'chamfer', chamferType: 'equal', radiusType: 'chord' };
  assert.deepEqual(run(equal, { ...equal, equal: true }, [['fillet', 'a'], ['chamfer', 'a']]), { kind: 'chamfer', chamferType: 'equal', radiusType: 'chord', follows: [true, true] });
  // A fillet whose session chamfer was Distance and Angle gets it back on the next drag past zero.
  const filletAfterAngle = { kind: 'fillet', chamferType: 'angle', radiusType: 'variable' };
  assert.equal(roundKindSwitch(filletAfterAngle, { ...filletAfterAngle, equal: true }, 'chamfer', 'a').chamferType, 'angle');
  // Handle B dragged from Two Distances into a Variable session's fillet: Constant, so B keeps its handle.
  assert.equal(roundKindSwitch({ ...two, radiusType: 'variable' }, { ...two, radiusType: 'variable', equal: false }, 'fillet', 'b').radiusType, 'constant');
  assert.equal(roundKindSwitch({ ...two, radiusType: 'variable' }, { ...two, radiusType: 'variable', equal: false }, 'fillet', 'a').radiusType, 'variable');
});
