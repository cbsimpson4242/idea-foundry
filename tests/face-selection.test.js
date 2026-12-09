import test from 'node:test';
import assert from 'node:assert/strict';
import { clickSelection, faceKey, facesByKey, resolveSelection } from '../src/face-selection.js';
import { frameOf, planeFromNormal } from '../src/frames.js';

const flat = (body, normal, offset, start = 0) => ({
  body, start, count: 2, normal, plane: { axis: normal[1], sign: normal[0] === '+' ? 1 : -1, offset },
  bounds: { min: [0, 0, offset], max: [10, 10, offset] }, ref: null,
});
const curved = (body, start) => ({ body, start, count: 40, normal: null, plane: null, bounds: { min: [-5, -5, 0], max: [5, 5, 20] }, ref: null });

test('flat faces are keyed by body and plane, so coplanar pieces are one face', () => {
  assert.equal(faceKey(flat('f1', '+z', 20, 0)), faceKey(flat('f1', '+z', 20, 6)));
  assert.notEqual(faceKey(flat('f1', '+z', 20)), faceKey(flat('f2', '+z', 20)));
  assert.notEqual(faceKey(flat('f1', '+z', 20)), faceKey(flat('f1', '-z', 20)));
  assert.notEqual(faceKey(flat('f1', '+z', 20)), faceKey(flat('f1', '+z', 25)));
  assert.equal(faceKey(null), null);
});

test('tilted faces retain distinct selection keys by oriented plane', () => {
  const tilted = (normal, point) => ({ ...flat('f1', '+z', 0), normal: 'free', plane: planeFromNormal(normal, point) });
  const top = tilted([1, 0, 1], [0, 0, 20]);
  const parallel = tilted([1, 0, 1], [0, 0, 25]);
  const side = tilted([1, 0, -1], [0, 0, 20]);
  const opposite = tilted([-1, 0, -1], [0, 0, 20]);
  assert.equal(new Set([top, parallel, side, opposite].map(faceKey)).size, 4);
  assert.deepEqual(resolveSelection([faceKey(side)], [top, parallel, side, opposite]), [side]);
  const { origin, right, up } = frameOf(top.plane);
  const reparameterized = { ...top, start: 90, plane: { origin, right: up, up: right.map((value) => -value) } };
  assert.equal(faceKey(top), faceKey(reparameterized), 'same oriented plane, different in-plane basis');
});

test('curved faces are keyed by body and bounds, not triangle range', () => {
  assert.equal(faceKey(curved('f1', 10)), faceKey(curved('f1', 90)));
  assert.match(faceKey(curved('f1', 10)), /^f1\|curved\|/);
});

test('resolveSelection keeps surviving faces in order and drops vanished ones', () => {
  const faces = [flat('f1', '+z', 20), flat('f1', '-z', 0, 2), curved('f2', 4)];
  const keys = [faceKey(curved('f2', 99)), faceKey(flat('f1', '+z', 20)), faceKey(flat('f9', '+x', 3))];
  assert.deepEqual(resolveSelection(keys, faces), [faces[2], faces[0]]);
});

test('plain click replaces, modifier click toggles, empty click clears', () => {
  assert.deepEqual(clickSelection([], 'a'), ['a']);
  assert.deepEqual(clickSelection(['a', 'b'], 'c'), ['c']);
  assert.deepEqual(clickSelection(['a'], 'b', true), ['a', 'b']);
  assert.deepEqual(clickSelection(['a', 'b'], 'a', true), ['b']);
  assert.deepEqual(clickSelection(['a', 'b'], null), []);
  assert.deepEqual(clickSelection(['a', 'b'], null, true), ['a', 'b']);
});

test('a face list is keyed once and resolved from that map; the first piece of a key wins', () => {
  const piece = (body, index, start) => ({ body, index, center: [index, 0, 0], start, count: 2, bounds: { min: [0, 0, 0], max: [1, 1, 1] } });
  const faces = [piece('b1', 0, 0), piece('b1', 1, 2), piece('b1', 1, 4), piece('b2', 0, 6)];
  const byKey = facesByKey(faces);
  assert.equal(facesByKey(faces), byKey, 'one map per list');
  assert.equal(byKey.size, 3);
  assert.equal(byKey.get(faceKey(faces[2])), faces[1], 'coplanar pieces share a key; the first is the record');
  assert.deepEqual(resolveSelection([faceKey(faces[3]), 'gone', faceKey(faces[0])], faces), [faces[3], faces[0]]);
});
