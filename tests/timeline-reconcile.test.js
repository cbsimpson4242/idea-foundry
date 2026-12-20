import assert from 'node:assert/strict';
import { test } from 'node:test';
import { reconcileTiles, tileSignature, tilesToMove } from '../src/timeline-reconcile.js';
import { timelineModel } from '../src/timeline-view.js';

const box = (id, extra = {}) => ({ id, type: 'box', operation: 'new', placement: { origin: 'XY' }, u: 0, v: 0, length: 10, width: 10, height: 10, ...extra });
const tilesOf = (state, owners = []) => timelineModel(state).steps.map((step) => ({ id: step.id, signature: tileSignature(step, owners[step.index] ?? []) }));
const assembly = (count) => Array.from({ length: count }, (_, index) => box(`f${index + 1}`));

test('renaming one step of a 79-step assembly rebuilds only that tile', () => {
  const features = assembly(79);
  const before = tilesOf({ features });
  const after = tilesOf({ features: features.map((feature) => (feature.id === 'f40' ? { ...feature, name: 'Bracket' } : feature)) });
  const plan = reconcileTiles(before, after);
  assert.deepEqual(plan.build, ['f40']);
  assert.equal(plan.keep.length, 78);
  assert.deepEqual(plan.remove, []);
  assert.deepEqual(tilesToMove(before.map((t) => t.id), after.map((t) => t.id)), [], 'nothing moves');
});

test('an unchanged render keeps every tile; the first render builds them all', () => {
  const tiles = tilesOf({ features: assembly(5) });
  assert.deepEqual(reconcileTiles(tiles, tiles), { keep: tiles.map((t) => t.id), build: [], remove: [] });
  assert.deepEqual(reconcileTiles([], tiles).build, tiles.map((t) => t.id));
});

test('status, suppression, the marker and owners rebuild exactly the tiles they change', () => {
  const features = assembly(6);
  const base = tilesOf({ features });
  const suppressed = tilesOf({ features: features.map((feature) => (feature.id === 'f2' ? { ...feature, timelineSuppressed: true } : feature)) });
  assert.deepEqual(reconcileTiles(base, suppressed).build, ['f2']);
  const rolled = tilesOf({ features, timelinePosition: 4 });
  assert.deepEqual(reconcileTiles(base, rolled).build, ['f5', 'f6'], 'a marker move rebuilds the steps that changed side');
  const failed = tilesOf({ features, featureStates: features.map((_, index) => (index === 3 ? { status: 'error', error: 'Box: no room' } : { status: 'active', error: '' })) });
  assert.deepEqual(reconcileTiles(base, failed).build, ['f4']);
  const owned = tilesOf({ features }, [[], [], [{ id: 'c1', name: 'Arm', color: '#f00' }]]);
  assert.deepEqual(reconcileTiles(base, owned).build, ['f3']);
  const renamedOwner = tilesOf({ features }, [[], [], [{ id: 'c1', name: 'Arm 2', color: '#f00' }]]);
  assert.deepEqual(reconcileTiles(owned, renamedOwner).build, ['f3']);
});

test('a reorder keeps every tile and moves the fewest', () => {
  const ids = ['a', 'b', 'c', 'd', 'e', 'f'];
  assert.deepEqual(tilesToMove(ids, ['a', 'c', 'd', 'e', 'f', 'b']), ['b']);
  assert.deepEqual(tilesToMove(ids, ['e', 'a', 'b', 'c', 'd', 'f']), ['e']);
  assert.equal(tilesToMove(ids, [...ids].reverse()).length, 5);
  assert.deepEqual(tilesToMove(ids, ids), []);
  const signature = (id) => ({ id, signature: id });
  const plan = reconcileTiles(ids.map(signature), ['a', 'c', 'b', 'd', 'e', 'f'].map(signature));
  assert.deepEqual(plan.build, []);
});

test('deletes drop tiles and inserts place new ones without moving the rest', () => {
  const signature = (id) => ({ id, signature: id });
  const plan = reconcileTiles(['a', 'b', 'c', 'd'].map(signature), ['a', 'x', 'c', 'd'].map(signature));
  assert.deepEqual(plan, { keep: ['a', 'c', 'd'], build: ['x'], remove: ['b'] });
  assert.deepEqual(tilesToMove(['a', 'c', 'd'], ['a', 'x', 'c', 'd']), ['x']);
});

test('the place of a tile is not part of its signature', () => {
  const [first] = timelineModel({ features: [box('f1')] }).steps;
  assert.equal(tileSignature(first), tileSignature({ ...first, index: 7 }));
  assert.notEqual(tileSignature(first), tileSignature({ ...first, name: 'Bracket', title: 'Bracket — Box' }));
});
