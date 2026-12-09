import assert from 'node:assert/strict';
import { test } from 'node:test';
import { scrollSideways, sidewaysWheelPlan, wheelPixels } from '../src/wheel-scroll.js';

test('wheel deltas convert to pixels by delta mode', () => {
  assert.equal(wheelPixels(120, 0, 500), 120);
  assert.equal(wheelPixels(3, 1, 500), 48);
  assert.equal(wheelPixels(1, 2, 500), 500);
  assert.equal(wheelPixels(-1, 2, 500), -500);
});

const scroller = { scrollWidth: 1000, clientWidth: 400 };
test('plain vertical wheel scrolls the strip sideways, in pixels, line and page modes included', () => {
  assert.deepEqual(sidewaysWheelPlan({ deltaX: 0, deltaY: 100, deltaMode: 0 }, scroller), { native: false, by: 100 });
  assert.deepEqual(sidewaysWheelPlan({ deltaX: 0, deltaY: -3, deltaMode: 1 }, scroller), { native: false, by: -48 });
  assert.deepEqual(sidewaysWheelPlan({ deltaX: 0, deltaY: 1, deltaMode: 2 }, scroller), { native: false, by: 400 });
});

test('native horizontal deltas, zoom gestures and a strip that fits are left alone', () => {
  assert.deepEqual(sidewaysWheelPlan({ deltaX: 90, deltaY: 10, deltaMode: 0 }, scroller), { native: true });
  assert.equal(sidewaysWheelPlan({ deltaX: 0, deltaY: 0, deltaMode: 0 }, scroller), null);
  assert.equal(sidewaysWheelPlan({ ctrlKey: true, deltaX: 0, deltaY: 100, deltaMode: 0 }, scroller), null);
  assert.equal(sidewaysWheelPlan({ metaKey: true, deltaX: 0, deltaY: 100, deltaMode: 0 }, scroller), null);
  assert.equal(sidewaysWheelPlan({ deltaX: 0, deltaY: 100, deltaMode: 0 }, { scrollWidth: 400, clientWidth: 400 }), null);
});

test('scrollSideways moves the strip, clamps at its ends and reports whether it moved', () => {
  const strip = { scrollWidth: 1000, clientWidth: 400, scrollLeft: 0 };
  assert.equal(scrollSideways({ deltaX: 0, deltaY: 100, deltaMode: 0 }, strip), true);
  assert.equal(strip.scrollLeft, 100);
  assert.equal(scrollSideways({ deltaX: 0, deltaY: 5000, deltaMode: 0 }, strip), true);
  assert.equal(strip.scrollLeft, 600, 'clamped at the right end');
  assert.equal(scrollSideways({ deltaX: 0, deltaY: 100, deltaMode: 0 }, strip), false, 'already at the end: the event is not ours');
  assert.equal(scrollSideways({ deltaX: 0, deltaY: -2, deltaMode: 1 }, strip), true);
  assert.equal(strip.scrollLeft, 568);
  assert.equal(scrollSideways({ deltaX: 80, deltaY: 0, deltaMode: 0 }, strip), false, 'a horizontal gesture scrolls natively');
  assert.equal(scrollSideways({ ctrlKey: true, deltaX: 0, deltaY: 100, deltaMode: 0 }, strip), false);
  assert.equal(strip.scrollLeft, 568, 'nothing else moved it');
  strip.scrollLeft = 0;
  assert.equal(scrollSideways({ deltaX: 0, deltaY: -100, deltaMode: 0 }, strip), false, 'already at the start');
});
