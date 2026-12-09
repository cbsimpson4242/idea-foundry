import assert from 'node:assert/strict';
import { test } from 'node:test';
import { faceChainKeys, walkAdjacency } from '../src/face-chain.js';
import { faceKey } from '../src/face-selection.js';

// Adjacency fixtures as the kernel's smoothFaceAdjacency gives them: face index -> the indices joined to it by smooth edges.
const graph = (lists) => (index) => lists[index] ?? [];
// A box with its four vertical edges filleted: 0 top, 1 bottom, sides 2-5, fillets 6-9, each fillet between two sides.
const roundedBox = graph({ 2: [6, 9], 3: [6, 7], 4: [7, 8], 5: [8, 9], 6: [2, 3], 7: [3, 4], 8: [4, 5], 9: [5, 2] });

test('a walk takes every face reached through smooth edges, the start first, breadth first', () => {
  assert.deepEqual(walkAdjacency([2], roundedBox), [2, 6, 9, 3, 5, 7, 8, 4]);
  assert.deepEqual(walkAdjacency([7], roundedBox).toSorted((a, b) => a - b), [2, 3, 4, 5, 6, 7, 8, 9], 'from a fillet the same band');
  assert.deepEqual(walkAdjacency([0], roundedBox), [0], 'a face bounded only by sharp edges is a chain of one');
  assert.deepEqual(walkAdjacency([0, 3], roundedBox).slice(0, 2), [0, 3], 'several starts come first, in order');
  assert.deepEqual(walkAdjacency([3, 3], roundedBox).filter((index) => index === 3).length, 1, 'each face once');
});

test('a walk can be capped, as Shell\'s Tangent Chain is', () => {
  assert.deepEqual(walkAdjacency([2], roundedBox, { max: 8 }).length, 8, 'exactly the cap is allowed');
  assert.throws(() => walkAdjacency([2], roundedBox, { max: 7, tooMany: 'Tangent Chain selects too many faces.' }), /Tangent Chain selects too many faces/);
  assert.deepEqual(walkAdjacency([0, 1, 2, 3], graph({}), { max: 2 }), [0, 1, 2, 3], 'the starts alone never exceed the cap');
});

// Mesh face records as kernel.js meshBodies writes them (only the fields faceKey and the mapping read).
const record = (body, index, center, rest = {}) => ({ body, index, center, start: 0, count: 2, plane: null, bounds: { min: [0, 0, 0], max: [1, 1, 1] }, ...rest });

test('kernel face indices map to the keys a click gives, in chain order, each once', () => {
  const faces = [
    record('a', 0, [5, 5, 10]), record('a', 1, [5, 5, 0]), record('a', 2, [5, 0, 5]), record('a', 3, [10, 5, 5]),
    record('b', 2, [25, 0, 5]), // another body with the same index
    record('a', 2, [5, 0, 5], { start: 40 }), // a second piece of face 2: the same key
  ];
  const keys = faceChainKeys(faces, 'a', [2, 3, 1]);
  assert.deepEqual(keys, [faceKey(faces[2]), faceKey(faces[3]), faceKey(faces[1])]);
  assert.equal(keys[0], 'a|face|2|5,0,5', 'the key a click on that face would give');
  assert.deepEqual(faceChainKeys(faces, 'b', [2]), ['b|face|2|25,0,5'], 'only the asked body');
  assert.deepEqual(faceChainKeys(faces, 'a', [9]), [], 'an index with no record gives nothing');
  assert.deepEqual(faceChainKeys([record('m', null, [0, 0, 0], { kind: 'mesh' })], 'm', [0]), [], 'a record without an exact index is never matched');
  assert.deepEqual(faceChainKeys(undefined, 'a', [0]), []);
});
