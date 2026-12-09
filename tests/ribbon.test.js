import assert from 'node:assert/strict';
import { test } from 'node:test';
import { placePopup } from '../src/ribbon.js';

test('popups sit under their button inside the viewport', () => {
  const view = { width: 1200, height: 1030 };
  const size = { width: 220, height: 300 };
  const normal = placePopup({ left: 400, bottom: 120 }, size, view);
  assert.deepEqual([normal.left, normal.top], [400, 122]);
  assert.equal(normal.maxHeight, 1030 - 122 - 4);
  const edge = placePopup({ left: 1150, bottom: 120 }, size, view);
  assert.equal(edge.left, 1200 - 220 - 4, 'slides left rather than leaving the window');
  const start = placePopup({ left: -30, bottom: 120 }, size, view);
  assert.equal(start.left, 4);
});

test('short windows keep the popup on screen and bound its height', () => {
  const short = placePopup({ left: 10, bottom: 120 }, { width: 200, height: 500 }, { width: 800, height: 300 });
  assert.ok(short.top + short.maxHeight <= 300, 'popup ends inside the window');
  assert.ok(short.maxHeight >= 80);
  const tiny = placePopup({ left: 10, bottom: 500 }, { width: 200, height: 500 }, { width: 800, height: 200 });
  assert.ok(tiny.top < 200 && tiny.top + tiny.maxHeight <= 200 + 4);
});
