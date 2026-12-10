import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ROUND_DRAG_STEP, ROUND_WHOLE_STEP, roundDragRounding, roundDragValue, roundKindSwitch } from '../src/round-drag.js';

// The Fillet / Chamfer handle's drag mapping (pointer-true, as in Plasticity) and the Fillet <-> Chamfer switch through zero
// (src/round-drag.js).

test('the size follows the pointer 1:1 along the handle, rounded to 0.1 mm, at any zoom', () => {
  assert.equal(ROUND_DRAG_STEP, 0.1);
  assert.equal(ROUND_WHOLE_STEP, 1);
  // Zoomed out (0.9 mm per px): 15 px of travel is 13.5 mm, not a ladder's 2 mm.
  assert.equal(roundDragValue(0, 15, 0.9), 13.5);
  // Zoomed in (0.013 mm per px): 37 px is 0.481 mm, rounded to 0.5.
  assert.equal(roundDragValue(0, 37, 0.013), 0.5);
  // No minimum first value: the first pixel off zero is the first tenth that is reached.
  assert.equal(roundDragValue(0, 1, 0.07), 0.1);
  assert.equal(roundDragValue(0, 1, 0.04), 0, 'less than half a tenth stays zero');
  // Every pixel counts (no rate limit): consecutive pixels at 0.1 mm per px give consecutive tenths.
  const values = [];
  for (let px = 0; px <= 30; px++) values.push(roundDragValue(0, px, 0.1));
  assert.deepEqual(values, values.map((_, px) => Math.round(px) / 10));
  // Off-grid rates land on tidy numbers, never on floating-point dust.
  for (const perPixel of [0.0137, 0.173, 0.3, 0.77, 1.91]) {
    for (let px = -40; px <= 40; px += 3) {
      const value = roundDragValue(0, px, perPixel);
      assert.ok(Math.abs(value - px * perPixel) <= 0.05 + 1e-9, `${px} px at ${perPixel}: ${value}`);
      assert.ok(String(value).replace('-', '').length <= 6 && Math.abs(value * 10 - Math.round(value * 10)) < 1e-9, `tidy: ${value}`);
    }
  }
});

test('a drag continues from the size it starts on and runs through zero to the other sign', () => {
  assert.equal(roundDragValue(3, 0, 0.9), 3, 'the press itself changes nothing');
  assert.equal(roundDragValue(2.37, 0, 0.9), 2.37, 'nor does it move a typed size');
  assert.equal(roundDragValue(2.37, 1, 0.25), 2.6, 'the first move rounds what it reaches');
  assert.deepEqual([-2, -4, -6].map((px) => roundDragValue(3, px, 1)), [1, -1, -3]);
  assert.ok(Object.is(roundDragValue(1, -10, 0.1), 0), 'no negative zero');
  // A chamfer's handle is negative: outwards (more negative) it grows, inwards it runs through zero into a fillet.
  assert.deepEqual([-5, 5, 20, 30].map((px) => roundDragValue(-2, px, 0.2)), [-3, -1, 2, 4]);
  // Halves round away from zero the same either side of it.
  assert.deepEqual([roundDragValue(0, 1, 0.25), roundDragValue(0, -1, 0.25)], [0.3, -0.3]);
  assert.deepEqual([0, 3, 5].map((px) => roundDragValue(Number.NaN, px, 1)), [0, 3, 5], 'no size yet is zero');
  // Nothing known about the rate: the size stays.
  assert.equal(roundDragValue(4, 10, Number.NaN), 4);
  assert.equal(roundDragValue(4, 10, 0), 4);
  assert.equal(roundDragValue(4, 10, Infinity), 4);
});

test('Ctrl snaps to whole millimetres; Alt is free (three decimals)', () => {
  assert.deepEqual(roundDragRounding(), { step: 0.1, decimals: 1 });
  assert.deepEqual(roundDragRounding({ whole: true }), { step: 1, decimals: 0 });
  assert.deepEqual(roundDragRounding({ free: true }), { step: 0.001, decimals: 3 });
  assert.equal(roundDragValue(0, 13, 0.37, { whole: true }), 5, '4.81 mm to 5');
  assert.equal(roundDragValue(0, 13, 0.37), 4.8);
  assert.equal(roundDragValue(0, 13, 0.37, { free: true }), 4.81);
  assert.equal(roundDragValue(0, 7, 0.0731, { free: true }), 0.512);
  assert.equal(roundDragValue(2.37, 3, 0.2, { whole: true }), 3, 'a whole-millimetre drag lands on whole millimetres from a typed size');
  assert.equal(roundDragValue(0.2, -2, 0.2, { whole: true }), 0);
  // Alt wins over Ctrl, as Alt is free everywhere.
  assert.equal(roundDragValue(0, 13, 0.37, { whole: true, free: true }), 4.81);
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

test('follow mode: D grows a fillet outwards, C a chamfer back through the edge, never past zero', async () => {
  const { roundFollowValue } = await import('../src/round-drag.js');
  // 0.05 mm per pixel: 40 px out is 2 mm.
  assert.equal(roundFollowValue(0, 40, 0.05, 'fillet'), 2);
  assert.equal(roundFollowValue(0, -40, 0.05, 'fillet'), 0, 'D back past the edge stops at zero');
  assert.equal(roundFollowValue(0, -40, 0.05, 'chamfer'), -2, 'C grows inwards');
  assert.equal(roundFollowValue(0, 40, 0.05, 'chamfer'), 0, 'C outwards stops at zero');
  // From an existing size, either sign: its magnitude carries over to the key's kind.
  assert.equal(roundFollowValue(3, 0, 0.05, 'chamfer'), -3, 'C on a 3 mm fillet: a 3 mm chamfer before the pointer moves');
  assert.equal(roundFollowValue(-3, 20, 0.05, 'fillet'), 4);
  assert.equal(roundFollowValue(2.37, 0, 0.05, 'fillet'), 2.37, 'no travel keeps a typed size exactly');
  assert.equal(roundFollowValue(0, 43, 0.05, 'fillet', { whole: true }), 2, 'Ctrl: whole millimetres');
  assert.equal(roundFollowValue(0, 43.3, 0.05, 'fillet', { free: true }), 2.165, 'Alt: free');
});

test('follow mode: A turns the chamfer angle with the pointer about the anchor', async () => {
  const { roundFollowAngle } = await import('../src/round-drag.js');
  assert.equal(roundFollowAngle(45, 0), 45);
  assert.equal(roundFollowAngle(45, Math.PI / 12), 60);
  assert.equal(roundFollowAngle(45, -Math.PI / 12), 30);
  assert.equal(roundFollowAngle(45, Math.PI), 89, 'kept below 90°');
  assert.equal(roundFollowAngle(45, -Math.PI), 1, 'kept above 0°');
  assert.equal(roundFollowAngle(45, 0.1), 51, 'whole degrees');
  assert.equal(roundFollowAngle(45, 0.1, { whole: true }), 50, 'Ctrl: 5°');
  assert.equal(roundFollowAngle(45, 0.1, { free: true }), 50.7, 'Alt: 0.1°');
  assert.equal(roundFollowAngle(undefined, 0), 45, 'no angle yet starts at 45°');
});
