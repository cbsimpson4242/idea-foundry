import test from 'node:test';
import assert from 'node:assert/strict';
import { extrudePickOf } from '../src/extrude-pick.js';

test('the empty Extrude waits with a Select chip', () => {
  assert.deepEqual(extrudePickOf({ empty: true }), { pick: 'none', text: 'Select' });
  // Empty wins over anything left over from a session that just ended.
  assert.deepEqual(extrudePickOf({ empty: true, faces: 2 }), { pick: 'none', text: 'Select' });
});

test('a profile Extrude counts its profiles, and thin curves', () => {
  assert.deepEqual(extrudePickOf({ profile: { profiles: 1, curves: 0 } }), { pick: 'profiles', text: '1 sketch profile' });
  assert.deepEqual(extrudePickOf({ profile: { profiles: 3, curves: 0 } }), { pick: 'profiles', text: '3 sketch profiles' });
  assert.deepEqual(extrudePickOf({ profile: { profiles: 0, curves: 1 } }), { pick: 'curves', text: '1 sketch curve (thin)' });
  assert.deepEqual(extrudePickOf({ profile: { profiles: 0, curves: 4 } }), { pick: 'curves', text: '4 sketch curves (thin)' });
  assert.deepEqual(extrudePickOf({ profile: { profiles: 2, curves: 1 } }), { pick: 'profiles', text: '2 sketch profiles + 1 sketch curve (thin)' });
});

test('a face Extrude counts its faces', () => {
  assert.deepEqual(extrudePickOf({ faces: 1 }), { pick: 'faces', text: '1 face' });
  assert.deepEqual(extrudePickOf({ faces: 3 }), { pick: 'faces', text: '3 faces' });
});

test('no Extrude open: no pick', () => {
  assert.deepEqual(extrudePickOf(), { pick: null, text: 'Select' });
  assert.deepEqual(extrudePickOf({ faces: 0 }), { pick: null, text: 'Select' });
});
