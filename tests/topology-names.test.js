// Persistent topological names, the pure part (topology-names.js): how an edge is named from its faces, how a stored reference is
// resolved (name first, coordinates second, otherwise not at all), and how round.js validates and compares the stored name.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { edgeNames, edgePair, nameSet, refreshEdgeRefs, resolveEdge, validEdgeName } from '../src/topology-names.js';
import { edgeMatches, roundEqual, validateRound } from '../src/round.js';

const edge = (m, faces, extra = {}) => ({ a: m.map((value) => value - 1), m, b: m.map((value) => value + 1), faces, ...extra });
const ref = (record, name) => ({ a: record.a, m: record.m, b: record.b, ...(name ? { name } : {}) });
const moved = (record, by) => ({ ...record, a: record.a.map((value, axis) => value + by[axis]), m: record.m.map((value, axis) => value + by[axis]), b: record.b.map((value, axis) => value + by[axis]) });

test('a face name set is sorted without repeats; an edge pair has a fixed order', () => {
  assert.deepEqual(nameSet(['f2:+n', 'f1:top', 'f2:+n']), ['f1:top', 'f2:+n']);
  assert.equal(nameSet([]), null);
  assert.deepEqual(edgePair(['f2:+u'], ['f1:top']), [['f1:top'], ['f2:+u']]);
  assert.equal(edgePair(['f1:top'], null), null);
});

test('edges of the same two faces are told apart by their order along the axis they spread along', () => {
  const faceNames = [['f1:side'], ['f2:+n'], ['f2:+u'], null];
  const edges = [edge([10, 2, 12], [0, 1]), edge([30, 0, 12], [1, 2]), edge([10, -2, 12], [0, 1]), edge([0, 0, 0], [0, 3])];
  const names = edgeNames(edges, faceNames);
  assert.deepEqual(names[0], { faces: [['f1:side'], ['f2:+n']], index: 1, of: 2, axis: 1 });
  assert.deepEqual(names[2], { faces: [['f1:side'], ['f2:+n']], index: 0, of: 2, axis: 1 });
  assert.deepEqual(names[1], { faces: [['f2:+n'], ['f2:+u']] });
  assert.equal(names[3], null, 'an edge of an unnamed face has no name');
  assert.ok(names.every((name) => name === null || validEdgeName(name)));
  assert.deepEqual(edgeNames(edges, null), [null, null, null, null]);
});

test('a reference is found by its name after its edge moved, by its order among same-named edges, or by coordinates', () => {
  const faceNames = [['f1:side'], ['f2:+n'], ['f2:+u']];
  const before = [edge([30, 0, 12], [1, 2]), edge([10, 2, 12], [0, 1]), edge([10, -2, 12], [0, 1])];
  const named = edgeNames(before, faceNames);
  const refs = before.map((record, index) => ref(record, named[index]));
  // The rib grew: every edge moved.
  const after = [moved(before[2], [0, -1, 3]), moved(before[0], [5, 0, 3]), moved(before[1], [0, 1, 3])];
  const names = edgeNames(after, faceNames);
  assert.deepEqual(resolveEdge(refs[0], after, names, edgeMatches), { index: 1, by: 'name' });
  assert.deepEqual(resolveEdge(refs[1], after, names, edgeMatches), { index: 2, by: 'name' });
  assert.deepEqual(resolveEdge(refs[2], after, names, edgeMatches), { index: 0, by: 'name' });
  // Without names (an old file, or a body whose faces lost their names) only the exact coordinates count, as before.
  assert.equal(resolveEdge(ref(before[0]), after, names, edgeMatches), null);
  assert.equal(resolveEdge(refs[0], after, null, edgeMatches), null);
  assert.deepEqual(resolveEdge(ref(before[0]), before, null, edgeMatches), { index: 0, by: 'coordinates' });
});

test('a name that no longer exists falls back to coordinates and otherwise fails; it never jumps to another edge', () => {
  const faceNames = [['f1:side'], ['f2:+v'], ['f2:+n']];
  const junction = edge([9.5, 3, 6], [0, 1]);
  const named = edgeNames([junction], faceNames)[0];
  // The rib no longer meets the cylinder on that side: only other edges are left, nowhere near.
  const after = [edge([30, 0, 12], [1, 2]), edge([0, 0, 20], [0, 2])];
  assert.equal(resolveEdge(ref(junction, named), after, edgeNames(after, faceNames), edgeMatches), null);
  // An edge still exactly where the reference was is taken by its coordinates (a step re-made with another id, say).
  const there = [edge([9.5, 3, 6], [1, 2]), edge([0, 0, 20], [0, 2])];
  assert.deepEqual(resolveEdge(ref(junction, named), there, edgeNames(there, faceNames), edgeMatches), { index: 0, by: 'coordinates' });
});

test('merged faces: a name shared with a face counts when no edge has exactly the stored names', () => {
  // When picked, the rib's top and the cylinder's top were one face (both names); after a resize they are two faces.
  const picked = { faces: [['f1:top', 'f2:+n'], ['f2:+u']] };
  const after = [edge([30, 0, 16], [0, 2]), edge([10, 0, 20], [1, 3])];
  const names = edgeNames(after, [['f2:+n'], ['f1:top'], ['f2:+u'], ['f1:side']]);
  assert.deepEqual(resolveEdge({ a: [0, 0, 0], m: [30, 0, 12], b: [0, 0, 0], name: picked }, after, names, edgeMatches), { index: 0, by: 'name' });
  // Several candidates: the clearly nearest one is taken; two equally near ones are not told apart.
  const two = [edge([30, 0, 16], [0, 2]), edge([5, 0, 20], [1, 2])];
  const twoNames = edgeNames(two, [['f2:+n'], ['f1:top'], ['f2:+u']]);
  assert.deepEqual(resolveEdge({ a: [0, 0, 0], m: [28, 0, 14], b: [0, 0, 0], name: picked }, two, twoNames, edgeMatches), { index: 0, by: 'name-near' });
  assert.equal(resolveEdge({ a: [0, 0, 0], m: [17.5, 0, 18], b: [0, 0, 0], name: picked }, two, twoNames, edgeMatches), null);
});

test('a stored order applies only while the number of same-named edges is unchanged', () => {
  const faceNames = [['f1:side'], ['f2:+n']];
  const before = [edge([10, 2, 12], [0, 1]), edge([10, -2, 12], [0, 1])];
  const named = edgeNames(before, faceNames);
  const three = [...before, edge([10, 0, 12], [0, 1])];
  // Three now: the order does not say which; the exact coordinates still do.
  assert.deepEqual(resolveEdge(ref(before[0], named[0]), three, edgeNames(three, faceNames), edgeMatches), { index: 0, by: 'name' });
  // Moved as well: only a clearly nearest one is taken, never one of two about as near.
  const shifted = three.map((record) => moved(record, [0, 0, 1]));
  assert.deepEqual(resolveEdge(ref(before[0], named[0]), shifted, edgeNames(shifted, faceNames), edgeMatches), { index: 0, by: 'name-near' });
  const crowded = [...before, edge([10, 1.8, 12], [0, 1])].map((record) => moved(record, [0, 0, 1]));
  assert.equal(resolveEdge(ref(before[0], named[0]), crowded, edgeNames(crowded, faceNames), edgeMatches), null);
});

test('stored names are validated', () => {
  assert.ok(validEdgeName({ faces: [['f1:top'], ['f2:+u']] }));
  assert.ok(validEdgeName({ faces: [['f1:top'], ['f2:+u']], index: 1, of: 2, axis: 0 }));
  for (const bad of [null, [], {}, { faces: [['f1:top']] }, { faces: [['f1:top'], []] }, { faces: [['f1:top'], [3]] }, { faces: [['a'], ['b']], index: 0 },
    { faces: [['a'], ['b']], index: 2, of: 2, axis: 0 }, { faces: [['a'], ['b']], index: 0, of: 2, axis: 3 }, { faces: [['a'], ['b']], extra: 1 }]) {
    assert.equal(validEdgeName(bad), false, JSON.stringify(bad));
  }
  const round = { id: 'f3', type: 'round', body: 'f1', kind: 'fillet', size: 1, edges: [{ a: [0, 0, 0], m: [1, 0, 0], b: [2, 0, 0], name: { faces: [['f1:top'], ['f2:+u']] } }] };
  assert.doesNotThrow(() => validateRound(round));
  assert.throws(() => validateRound({ ...round, edges: [{ ...round.edges[0], name: { faces: 'x' } }] }), /not valid/);
  assert.throws(() => validateRound({ ...round, sets: [{ size: 2, edges: [{ ...round.edges[0], name: { faces: [] } }] }] }), /not valid/);
  // A round without names stays valid, and two rounds that differ only in a name are different.
  assert.doesNotThrow(() => validateRound({ ...round, edges: [{ a: [0, 0, 0], m: [1, 0, 0], b: [2, 0, 0] }] }));
  assert.equal(roundEqual(round, structuredClone(round)), true);
  assert.equal(roundEqual(round, { ...round, edges: [{ ...round.edges[0], name: undefined }] }), false);
});

test('a re-edited round takes its edges\' current positions where their names find them', () => {
  const faceNames = [['f1:side'], ['f2:+v'], ['f2:+n']];
  const records = [edge([12, 3, 6], [0, 1], { d: [0, 1, 0] }), edge([30, 0, 12], [1, 2])];
  const names = edgeNames(records, faceNames);
  records.forEach((record, index) => { record.name = names[index]; });
  const stale = { a: [8.5, 2, 5], m: [9.5, 3, 6], b: [10.5, 4, 7], d: [1, 0, 0], name: { faces: [['f1:side'], ['f2:+v']] } };
  const old = { a: [0, 0, 0], m: [1, 1, 1], b: [2, 2, 2] };
  const [fresh, kept] = refreshEdgeRefs([stale, old], records, edgeMatches);
  assert.deepEqual(fresh, { a: records[0].a, m: records[0].m, b: records[0].b, d: [0, 1, 0], name: names[0] });
  assert.equal(kept, old, 'a reference without a name is left as it is');
  // An edge still where it was stored, under the same name, keeps its very reference (a re-edit after no change is no change).
  const here = { a: [...records[1].a], m: [...records[1].m], b: [...records[1].b], name: structuredClone(names[1]) };
  assert.equal(refreshEdgeRefs([here], records, edgeMatches)[0], here);
});
