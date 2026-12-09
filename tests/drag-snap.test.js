import assert from 'node:assert/strict';
import { test } from 'node:test';
import { HOLD_PIXELS, MAX_FORESHORTENING, SNAP_PIXELS, SNAP_STEPS, handlePerPixel, handleSnapStep, snapDrag, snapFrom, snapLength, snapStep, valuePerPixel } from '../src/drag-snap.js';

// The zoom-adaptive length snapping shared by every handle drag (src/drag-snap.js).

test('the ladder is the 1-2-5 sequence from 0.1 mm to 100 mm', () => {
  assert.deepEqual(SNAP_STEPS, [0.1, 0.2, 0.5, 1, 2, 5, 10, 20, 50, 100]);
  assert.equal(SNAP_PIXELS, 8);
  assert.ok(Object.isFrozen(SNAP_STEPS));
});

test('the step is the smallest rung that spans at least 8 screen pixels', () => {
  // Zoomed in close: 1 mm over 100 px.
  assert.equal(snapStep(0.01), 0.1);
  // Exactly on a threshold the rung itself is taken (0.1 mm at 80 px per mm).
  assert.equal(snapStep(0.1 / 8), 0.1);
  assert.equal(snapStep(0.1 / 8 * 1.001), 0.2);
  // The default view of a small part (about 0.17 mm per pixel): 2 mm.
  assert.equal(snapStep(0.17), 2);
  // Zoomed out on a 100 mm mug about 250 px tall (0.4 mm per pixel): 5 mm, never 81.9-style noise.
  assert.equal(snapStep(0.4), 5);
  assert.equal(snapStep(1), 10);
  assert.equal(snapStep(5), 50);
  // Far beyond the ladder: its coarsest rung.
  assert.equal(snapStep(1000), 100);
  assert.equal(snapStep(Infinity), 100);
  // No information (or an impossible scale): the finest rung.
  assert.equal(snapStep(0), 0.1);
  assert.equal(snapStep(-1), 0.1);
  assert.equal(snapStep(NaN), 0.1);
});

test('every rung spans between 8 and 20 screen pixels when it is chosen', () => {
  for (let exponent = -3; exponent <= 1; exponent += 0.01) {
    const perPixel = 10 ** exponent;
    const step = snapStep(perPixel);
    if (step === SNAP_STEPS.at(-1) || step === SNAP_STEPS[0]) continue;
    const pixels = step / perPixel;
    assert.ok(pixels >= SNAP_PIXELS * (1 - 1e-9) && pixels <= SNAP_PIXELS * 2.5 * (1 + 1e-9), `${step} mm at ${perPixel} mm/px is ${pixels} px`);
  }
});

test('the step grows monotonically as the view zooms out', () => {
  let last = 0;
  for (let exponent = -4; exponent <= 3; exponent += 0.05) {
    const step = snapStep(10 ** exponent);
    assert.ok(step >= last, `${step} after ${last}`);
    last = step;
  }
});

test('a custom pixel span moves the thresholds', () => {
  assert.equal(snapStep(0.17, 4), 1);
  assert.equal(snapStep(0.17, 20), 5);
});

test('snapped values are clean multiples of the step, without floating-point dust', () => {
  assert.equal(snapLength(81.9, 5), 80);
  assert.equal(snapLength(83, 5), 85);
  assert.equal(snapLength(81.94, 0.1), 81.9);
  assert.equal(snapLength(0.3, 0.1), 0.3); // 3 * 0.1 is 0.30000000000000004
  assert.equal(snapLength(0.7, 0.1), 0.7);
  assert.equal(snapLength(12.31, 0.2), 12.4);
  assert.equal(snapLength(12.29, 0.2), 12.2);
  assert.equal(snapLength(1.24, 0.5), 1);
  assert.equal(snapLength(1.26, 0.5), 1.5);
  assert.equal(snapLength(149, 100), 100);
  assert.equal(snapLength(151, 100), 200);
  for (const step of SNAP_STEPS) {
    for (let k = -50; k <= 50; k++) {
      const value = snapLength(k * step + step * 0.3, step);
      assert.equal(String(value), String(Number((k * step).toFixed(1))), `${k} × ${step}`);
    }
  }
});

test('signed lengths snap the same either side of zero, and never to negative zero', () => {
  assert.equal(snapLength(-81.9, 5), -80);
  assert.equal(snapLength(-2.5, 5), -5);
  assert.equal(snapLength(2.5, 5), 5);
  assert.ok(Object.is(snapLength(-0.04, 0.1), 0));
  assert.ok(Object.is(snapLength(-1, 5), 0));
});

test('a step that is not positive, or a value that is not finite, is left alone', () => {
  assert.equal(snapLength(81.937, 0), 81.937);
  assert.equal(snapLength(81.937, -1), 81.937);
  assert.equal(snapLength(81.937, NaN), 81.937);
  assert.ok(Number.isNaN(snapLength(NaN, 1)));
  assert.equal(snapLength(Infinity, 1), Infinity);
});

test('Alt is free: three decimals, no snapping', () => {
  assert.equal(snapDrag(81.93749, 5, true), 81.937);
  assert.equal(snapDrag(81.93749, 5, false), 80);
  assert.equal(snapDrag(81.93749, 5), 80);
  assert.ok(Object.is(snapDrag(-0.0001, 5, true), 0));
});

test('a drag from a value off the step lands on the step once it moves, and not before', () => {
  assert.equal(snapFrom(12.3, 0, 5), 12.3);
  assert.equal(snapFrom(12.3, 0.4, 5), 15);
  assert.equal(snapFrom(12.3, -0.4, 5), 10);
  assert.equal(snapFrom(81.9, 3.2, 5), 85);
  assert.equal(snapFrom(12.3, 0.4, 5, true), 12.7);
});

test('value per pixel: along the handle, bounded for a foreshortened one', () => {
  // 4 px per mm along the drag: a quarter millimetre per pixel.
  assert.equal(valuePerPixel({ x: 4, y: 0 }), 0.25);
  assert.equal(valuePerPixel({ x: 3, y: 4 }), 0.2);
  // Square to the view 0.25 mm per pixel; foreshortened to 0.5 px per mm it would be 2 mm per pixel: bounded at 3 × 0.25.
  assert.equal(valuePerPixel({ x: 0.5, y: 0 }, 0.25), 0.25 * MAX_FORESHORTENING);
  assert.equal(valuePerPixel({ x: 2, y: 0 }, 0.25), 0.5);
  // End-on: only the square-to-view bound is left.
  assert.equal(valuePerPixel({ x: 0, y: 0 }, 0.25), 0.25 * MAX_FORESHORTENING);
  assert.equal(valuePerPixel({ x: 0, y: 0 }), Infinity);
  assert.equal(valuePerPixel(null), Infinity);
});

// A stand-in viewport: `mmPerPixel` square to the view at every depth, and a screen vector that shrinks by `facing` (1: square to
// the view, 0: end-on) for directions with a z component.
function fakeViewport(mmPerPixel, facing = 1) {
  return {
    unitsPerPixel: () => mmPerPixel,
    screenVector: (_point, [x, y, z]) => {
      const sideways = Math.hypot(x, y) + Math.abs(z) * facing;
      return { x: sideways / mmPerPixel, y: 0 };
    },
  };
}

test('a handle step follows the pixel size at the handle and the value rate of the handle', () => {
  // A length along an in-view axis at 0.17 mm per pixel: 2 mm.
  assert.equal(handleSnapStep(fakeViewport(0.17), [0, 0, 0], [1, 0, 0]), 2);
  // A diameter grows twice as fast as the handle moves (radial direction halved): 5 mm.
  assert.equal(handleSnapStep(fakeViewport(0.17), [0, 0, 0], [0.5, 0, 0]), 5);
  // Zoomed in: 0.01 mm per pixel gives 0.1 mm.
  assert.equal(handleSnapStep(fakeViewport(0.01), [0, 0, 0], [0, 1, 0]), 0.1);
  // Zoomed out on the mug: 5 mm.
  assert.equal(handleSnapStep(fakeViewport(0.4), [0, 0, 0], [0, 1, 0]), 5);
  // A pattern spacing whose handle moves four times as far as the spacing changes: finer.
  assert.equal(handleSnapStep(fakeViewport(0.17), [0, 0, 0], [4, 0, 0]), 0.5);
});

test('a foreshortened handle steps more coarsely, but never beyond the bound', () => {
  // Square to the view 0.17 mm/px gives 2 mm; at half its length on screen (0.34 mm/px) 5 mm.
  assert.equal(handleSnapStep(fakeViewport(0.17, 0.5), [0, 0, 0], [0, 0, 1]), 5);
  // End-on it would be infinitely coarse: bounded at 3 × 0.17 mm/px, so 5 mm, not 100.
  assert.equal(handleSnapStep(fakeViewport(0.17, 0), [0, 0, 0], [0, 0, 1]), 5);
  // A zero direction falls back to the pixel size at the handle.
  assert.equal(handleSnapStep(fakeViewport(0.17), [0, 0, 0], [0, 0, 0]), 2);
});

test('a handle keeps its previous step while it still spans 6 to 25 px, so drags at one zoom agree', () => {
  assert.deepEqual(HOLD_PIXELS, [6, 25]);
  // 0.17 mm/px: fresh 2 mm (11.8 px). A previous 1 mm spans 5.9 px: too small, so 2 mm. A previous 5 mm spans 29 px: too big.
  assert.equal(snapStep(0.17, SNAP_PIXELS, 1), 2);
  assert.equal(snapStep(0.17, SNAP_PIXELS, 5), 2);
  // Just past the 1 → 2 threshold (0.126 mm/px, fresh 2 mm), a previous 1 mm (7.9 px) is kept.
  assert.equal(snapStep(0.126), 2);
  assert.equal(snapStep(0.126, SNAP_PIXELS, 1), 1);
  // Just short of it the other way (0.124 mm/px, fresh 1 mm), a previous 2 mm (16 px) is kept.
  assert.equal(snapStep(0.124), 1);
  assert.equal(snapStep(0.124, SNAP_PIXELS, 2), 2);
  // Something that is not a rung is ignored.
  assert.equal(snapStep(0.17, SNAP_PIXELS, 3), 2);
  assert.equal(handleSnapStep(fakeViewport(0.126), [0, 0, 0], [1, 0, 0], 1), 1);
  assert.equal(handlePerPixel(fakeViewport(0.25), [0, 0, 0], [2, 0, 0]), 0.125);
});
