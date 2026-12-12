// Which face an earlier thread is on (thread-kernel.js sameThreadFace): the same centre, and a face name in common or the same
// radius. A copy of a threaded body keeps the thread's record with the source's names while its faces take the copy's prefix, so
// names that differ do not make it another wall.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { sameThreadFace } from '../src/thread-kernel.js';

const center = [0, 0, 10];

test('the same wall is found by a shared name, and by its radius when the names differ', () => {
  const thread = { center, radius: 5, faceNames: ['f1:side:e1'] };
  assert.equal(sameThreadFace(thread, { center, radius: 5, faceNames: ['f1:side:e1', 'f2:end'] }), true, 'a name in common');
  assert.equal(sameThreadFace(thread, { center, radius: 5, faceNames: ['f3:copy#f1:side:e1'] }), true, 'a copy: other names, the same wall');
  assert.equal(sameThreadFace(thread, { center, radius: 5 }), true, 'no names on the face: the radius');
  assert.equal(sameThreadFace({ center, radius: 5 }, { center, radius: 5, faceNames: ['f1:side:e1'] }), true, 'no names on the record: the radius');
});

test('a coaxial wall of another radius, or a wall elsewhere, is another face', () => {
  const thread = { center, radius: 5, faceNames: ['f1:side:e1'] };
  assert.equal(sameThreadFace(thread, { center, radius: 10, faceNames: ['f2:side:e1'] }), false, 'a tube: the outside is not the bore');
  assert.equal(sameThreadFace(thread, { center, radius: 10 }), false, 'another radius without names');
  assert.equal(sameThreadFace(thread, { center: [0, 0, 30], radius: 5, faceNames: ['f1:side:e1'] }), false, 'another centre');
});

test('a record without a radius is taken for the same wall at the same centre, as before radii were compared', () => {
  assert.equal(sameThreadFace({ center }, { center, radius: 5 }), true);
});
