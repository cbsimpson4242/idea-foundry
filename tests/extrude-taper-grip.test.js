// The canvas taper grip's mapping (profile-extrude-gizmo.js): the side wall follows the grip, so moving it w mm sideways at an
// extrusion length d sets atan((d tan(start) + w) / d), in 0.5° steps (0.01° with Alt) and within ±89°.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { taperFromDrag, MAX_GRIP_TAPER } from '../src/profile-extrude-gizmo.js';
import { MAX_TAPER } from '../src/extrude-options.js';

test('the grip angle follows the side wall', () => {
  assert.equal(taperFromDrag(0, 10, 10), 45);
  assert.equal(taperFromDrag(0, 10, -10), -45);
  assert.equal(taperFromDrag(45, 10, 0), 45);
  assert.equal(taperFromDrag(45, 10, -10), 0);
  // Length sign does not matter (a negative One Side distance).
  assert.equal(taperFromDrag(0, -20, 20), 45);
  // atan(0.1) = 5.7106°: 5.5 in half degrees, 5.71 fine.
  assert.equal(taperFromDrag(0, 10, 1), 5.5);
  assert.equal(taperFromDrag(0, 10, 1, true), 5.71);
});
test('the grip never leaves the taper limit the options allow', () => {
  assert.equal(MAX_GRIP_TAPER, MAX_TAPER);
  assert.equal(taperFromDrag(0, 10, 1e9), MAX_TAPER);
  assert.equal(taperFromDrag(0, 10, -1e9), -MAX_TAPER);
});
