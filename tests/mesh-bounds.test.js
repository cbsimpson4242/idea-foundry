import assert from 'node:assert/strict';
import { test } from 'node:test';
import { bodyBounds, bodyBoundsJson, modelFocus } from '../src/mesh-bounds.js';

const face = (body, min, max) => ({ body, bounds: { min, max } });
const mesh = {
  bodies: [{ id: 'a' }, { id: 'b' }],
  faces: [face('a', [0, 0, 0], [10, 2, 3]), face('b', [-5, 4, 1], [1, 9, 2]), face('a', [2, -1, 0], [4, 1, 8])],
};

// The plain union over the faces, as main.js computed it on every render before.
function naive(source, ids = null) {
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (const record of source?.faces ?? []) {
    if (ids && !ids.includes(record.body)) continue;
    for (let axis = 0; axis < 3; axis++) { min[axis] = Math.min(min[axis], record.bounds.min[axis]); max[axis] = Math.max(max[axis], record.bounds.max[axis]); }
  }
  return { min, max };
}

test('body bounds are the union of their faces, per body or for the whole mesh', () => {
  for (const ids of [null, ['a'], ['b'], ['a', 'b'], ['missing'], []]) assert.deepEqual(bodyBounds(mesh, ids), naive(mesh, ids), JSON.stringify(ids));
  assert.deepEqual(bodyBounds(null), naive(null));
  assert.deepEqual(bodyBounds({ bodies: [], faces: [] }), naive({ faces: [] }));
});

test('bounds come back as fresh arrays, so a caller cannot change the kept ones', () => {
  const first = bodyBounds(mesh, ['a']);
  first.min[0] = 999;
  assert.equal(bodyBounds(mesh, ['a']).min[0], 0);
});

test('model focus and the per-body bounds hook follow the bounds', () => {
  const { min, max } = naive(mesh);
  assert.deepEqual(modelFocus(mesh), { focus: min.map((value, axis) => (value + max[axis]) / 2), size: Math.max(40, Math.hypot(...max.map((value, axis) => value - min[axis])) * 0.9) });
  assert.deepEqual(modelFocus(null), { focus: [0, 0, 0], size: 40 });
  const text = bodyBoundsJson(mesh);
  assert.equal(text, JSON.stringify({ a: naive(mesh, ['a']), b: naive(mesh, ['b']) }));
  assert.equal(bodyBoundsJson(mesh), text);
});
