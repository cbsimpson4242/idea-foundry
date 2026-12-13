// Persistent topological names, the pure part (topology-names.js): how an edge is named from its faces, how a stored reference is
// resolved (name first, coordinates second, otherwise not at all), and how round.js validates and compares the stored name.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { EARLIER_ONLY, INSTANCE_ONLY, JOINED_ONLY, NEW_ONLY, besideNames, copyNames, edgeNames, edgeNamesWithPrior, edgePair, instanceNames, mainEdgeNames, mainSets, nameSet, priorEdgeNames, priorSets, publicNames, refreshEdgeRefs, resolveEdge, stableRoot, storedEdgeNames, validEdgeName, withoutJoined } from '../src/topology-names.js';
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
  assert.ok(validEdgeName({ faces: [['f1:top'], ['f2:+u']], index: 1, of: 2, axis: 0, full: true }), 'stored against all of the names');
  for (const bad of [{ faces: [['a'], ['b']], full: false }, { faces: [['a'], ['b']], full: 1 }, null, [], {}, { faces: [['f1:top']] }, { faces: [['f1:top'], []] }, { faces: [['f1:top'], [3]] }, { faces: [['a'], ['b']], index: 0 },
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

// A front of two faces F and G (`f2:side:e5`; F also covers e1, a name only this version gives it, JOINED_ONLY) under a top `f2:end`,
// as the notched Shell front of tests/shell-notch-main.test.js: the top edges of F (x 0 to 25) and of G (x 29 to 40), and G cut in
// two by a second notch (G1, G2).
const J = (name) => `${name}${JOINED_ONLY}${NEW_ONLY}`;
const N = (name) => `${name}${NEW_ONLY}`;
const I = (name) => `${name}${INSTANCE_ONLY}${JOINED_ONLY}${NEW_ONLY}`;
const front = (pieces) => {
  const sets = [[N('f2:end')], [J('f2:side:e1'), N('f2:side:e5')], ...pieces.map(() => [N('f2:side:e5')])];
  const records = [edge([12.5, 0, 15], [0, 1]), ...pieces.map((x, at) => edge([x, 0, 15], [0, at + 2]))];
  const names = edgeNames(records, sets), prior = priorEdgeNames(records, sets);
  // As the kernel hands them (kernel.js meshBodies): what a pick stores (marked where it is not the release's name), and the release's.
  const stored = storedEdgeNames(names, prior);
  records.forEach((record, at) => { record.name = stored[at]; if (JSON.stringify(prior[at]) !== JSON.stringify(names[at])) record.priorName = prior[at]; });
  return { sets, records, names, prior };
};

test('the prior view: a face\'s names without those only this version gives', () => {
  assert.deepEqual(withoutJoined([J('f2:side:e1'), N('f2:side:e5')]), [N('f2:side:e5')]);
  assert.equal(withoutJoined([J('f1:-v')]), null, 'a face-edited face: that version gave it no name');
  assert.equal(priorSets([['a:x'], [N('b:y')]]), null, 'no such names: the prior view is the names as they are');
  const { names, prior } = front([34.5]);
  assert.deepEqual(names.map((name) => name.faces), [[['f2:end'], ['f2:side:e1', 'f2:side:e5']], [['f2:end'], ['f2:side:e5']]]);
  assert.deepEqual(prior, [0, 1].map((index) => ({ faces: [['f2:end'], ['f2:side:e5']], index, of: 2, axis: 0 })), 'that version\'s names and order');
  // A face Extrude's side beside a face that version left unnamed is this version's alone; beside F, as that version named it.
  assert.deepEqual(besideNames('f9', [J('f1:-v')]), [J('f9:beside:f1:-v')]);
  assert.deepEqual(besideNames('f9', [J('f2:side:e1'), N('f2:side:e5')]), [N('f9:beside:f2:side:e5')]);
});

test('a stored edge name is matched against the release\'s names, or against all of the names where it is marked', () => {
  const stored = (index) => ({ faces: [['f2:end'], ['f2:side:e5']], index, of: 2, axis: 0 });
  const resolve = ({ records, names, prior }, name, at = 0) => resolveEdge(ref(records[at], name), records, names, edgeMatches, { prior });
  // F and G: that version's names find F's and G's top edges by the stored order.
  const one = front([34.5]);
  assert.deepEqual(resolve(one, stored(0)), { index: 0, by: 'name' });
  assert.deepEqual(resolve(one, stored(1), 1), { index: 1, by: 'name' });
  // A second notch: three edges of that version's names against two stored; the one at the stored coordinates (F's), as that version
  // finds it. Matched against the names as they are, G1 and G2 alone would be as many as stored, and F's name would find G1.
  const two = front([31, 38]);
  assert.deepEqual(resolve(two, stored(0)), { index: 0, by: 'name' });
  assert.deepEqual(resolveEdge(ref(two.records[0], stored(0)), two.records, two.names, edgeMatches), { index: 1, by: 'name' }, 'without the prior view');
  // G's edge is gone: nothing at its coordinates, no edge clearly nearest: refused, as that version refuses it.
  assert.equal(resolveEdge({ a: [28, -1, 14], m: [34.5, 0, 15], b: [41, 1, 16], name: stored(1) }, two.records, two.names, edgeMatches, { prior: two.prior }), null);
  // A name stored now, F's names, marked: matched against all of the names, where F's edge alone has them.
  const now = { faces: [['f2:end'], ['f2:side:e1', 'f2:side:e5']] };
  assert.deepEqual(resolveEdge({ ...ref(two.records[0], { ...now, full: true }), m: [99, 0, 15] }, two.records, two.names, edgeMatches, { prior: two.prior }), { index: 0, by: 'name' });
  // The same names unmarked are read as the release reads a name: against its names, where no edge has them; the edges sharing a name
  // (F, G1, G2) have none at the stored coordinates and none clearly nearest, and nothing else is there: not found, as in the release.
  // (Before the marker this was found through the names as they are: a departure from the release, now gone.)
  assert.equal(resolveEdge({ ...ref(two.records[0], now), m: [99, 0, 15] }, two.records, two.names, edgeMatches, { prior: two.prior }), null);
  // A marked name is never read against the release's names, an unmarked one never against all of the names.
  assert.deepEqual(resolveEdge(ref(two.records[0], { ...stored(0), full: true }), two.records, two.names, edgeMatches, { prior: two.prior }), { index: 1, by: 'name' }, 'G1: first of the two edges of those names as they are');
});

test('a re-edited round finds a name that version stored as it did, keeps it where nothing moved, and takes the name as it is now', () => {
  const name = { faces: [['f2:end'], ['f2:side:e5']], index: 0, of: 2, axis: 0 };
  const stored = { ...ref(front([34.5]).records[0]), name };
  assert.equal(refreshEdgeRefs([stored], front([34.5]).records, edgeMatches)[0], stored, 'F\'s edge, where it was stored under that version\'s name');
  // After the second notch that version counts three edges of the name: F's edge is found at its coordinates and the reference takes
  // the name a pick on it stores now (that version, too, would store its own new count there).
  const { records } = front([31, 38]);
  assert.deepEqual(refreshEdgeRefs([stored], records, edgeMatches)[0], { ...stored, name: records[0].name });
  assert.deepEqual(records[0].name, { faces: [['f2:end'], ['f2:side:e1', 'f2:side:e5']], full: true }, 'marked: found by all of the names from then on');
  // F's edge moved: it takes the edge's place and the name a pick on it stores now, never that version's.
  const away = records.map((record, at) => (at === 0 ? { ...moved(record, [0, -4, 3]), name: record.name, priorName: record.priorName } : record));
  const [found] = refreshEdgeRefs([stored], away, edgeMatches);
  assert.deepEqual([found.m, found.name], [away[0].m, records[0].name], 'that version finds F\'s edge as the clearly nearest of its names');
  const picked = { ...ref(records[0]), name: records[0].name };
  const [follows] = refreshEdgeRefs([picked], away, edgeMatches);
  assert.deepEqual(follows.m, away[0].m);
  assert.deepEqual(follows.name, records[0].name, 'a name stored now keeps its names');
});

test('the names, prior names and version 22\'s names of a body\'s edges in one pass are edgeNames, priorEdgeNames and mainEdgeNames', () => {
  const E = (name) => `${name}${EARLIER_ONLY}`;
  // Every kind of face: unmarked, of the public view alone, of the earlier view alone, JOINED_ONLY only (a face-edited face), both.
  const kinds = [
    [['a:+n'], ['a:-v'], ['a:-v'], ['a:+u'], ['b:end']],
    [[N('s:inner:a:+n')], [N('s:inner:a:-v')], ['a:+n', N('s:rim:a:+n')], [E('x:beside:a:+u'), N('x:beside:a:-v')], ['b:end']],
    [[J('a:+n')], [J('a:-v')], [J('a:-v')], [J('a:+u')], [J('b:end')]],
    [[J('a:+n')], ['a:-v'], [J('a:-v'), N('a:+u')], ['a:+u'], [N('b:end'), J('c:+n')]],
    [null, ['a:-v'], [J('a:-v')], null, [E('a:+u')]],
    // A pattern's or a Mirror's copy's names (INSTANCE_ONLY), alone and merged into faces of every other kind.
    [[I('p#1:a:+n')], [I('p#1:a:-v')], [I('p#1:a:-v')], [I('p#1:a:+u')], [I('p#1:b:end')]],
    [['a:+n', I('p#1:a:+n')], [J('a:-v'), I('p#2:a:-v')], [N('s:inner:a:-v'), I('p#1:a:-v')], ['a:+u'], [E('x:beside:a:+u'), I('p#1:b:end')]],
  ];
  const records = [[0, 1], [0, 2], [1, 3], [2, 3], [3, 4], [0, 4], [1, 2], [2, 4]].map((faces, at) => edge([at * 3, at % 2, 5], faces));
  for (const sets of kinds) {
    const { names, prior, main } = edgeNamesWithPrior(records, sets);
    assert.deepEqual(names, edgeNames(records, sets), JSON.stringify(sets));
    assert.deepEqual(prior, priorEdgeNames(records, sets), JSON.stringify(sets));
    assert.deepEqual(main, mainEdgeNames(records, sets), JSON.stringify(sets));
  }
  assert.deepEqual(edgeNamesWithPrior(records, null), { names: records.map(() => null), prior: null, main: null });
});

// ---- Nested copies (docs/TOPOLOGY_NAMING.md, Propagation: patterns and Mirror) -------------------------------------------------
const INSTANCE = `${INSTANCE_ONLY}${JOINED_ONLY}${NEW_ONLY}`;
test('a copy of a body holding copies keeps their prefixes: every face keeps a name set of its own', () => {
  // A plate with a boss and two pattern instances of it (version 22 names the boss, every instance name is INSTANCE_ONLY).
  const body = [['b1:+n'], ['b2:+n'], [`p1#1,0:b2:+n${INSTANCE}`], [`p1#2,0:b2:+n${INSTANCE}`], null];
  const image = instanceNames(body, 'm1', '1');
  assert.deepEqual(image.map(publicNames), [['m1#1:b1:+n'], ['m1#1:b2:+n'], ['m1#1:p1#1,0:b2:+n'], ['m1#1:p1#2,0:b2:+n'], null]);
  assert.ok(image.every((set) => !set || set.every((name) => name.endsWith(INSTANCE))), 'all of them names version 22 did not give');
  assert.equal(mainSets(image).filter(Boolean).length, 0, 'version 22 names none of the image');
  // Again: a pattern of the image.
  assert.deepEqual(instanceNames(image, 'p2', '1,0').map(publicNames)[3], ['p2#1,0:m1#1:p1#2,0:b2:+n']);
  // A Move copy: a name version 22 gave keeps one copy prefix, as there (a copy of a copy replaces it); one it did not give keeps every
  // prefix, so a copy of a body joined to its own copy, or of a copy, tells the halves apart.
  const copied = copyNames([['b2:+n'], ['f4:copy#b2:+n'], [`p1#1,0:b2:+n${INSTANCE}`], [`f4:copy#p1#1,0:b2:+n${INSTANCE}`]], 'f6');
  assert.deepEqual(copied.map(publicNames), [['f6:copy#b2:+n'], ['f6:copy#b2:+n'], ['f6:copy#p1#1,0:b2:+n'], ['f6:copy#f4:copy#p1#1,0:b2:+n']]);
  assert.deepEqual(copied.slice(0, 2), [['f6:copy#b2:+n'], ['f6:copy#b2:+n']], 'version 22\'s copy names, unmarked, as it gives them');
});

test('a nested name that would pass 200 characters leaves the face unnamed among its copy\'s names, never named like another', () => {
  const long = `b1:side:${'e'.repeat(190)}`;
  // The whole set or none: a face with one name too long under the prefix takes none, so it cannot end with the names of another face.
  const named = instanceNames([[long, 'b1:+n'], ['b1:+n']], 'p1', '1,0');
  assert.deepEqual(named.map(publicNames), [null, ['p1#1,0:b1:+n']]);
  // A copy of a face with such a name keeps only the names version 22 gives it (its other names are all or none, as above).
  const shorter = `b1:side:${'e'.repeat(180)}`;
  const deep = `p9#1,0:${shorter}${INSTANCE}`;
  assert.deepEqual(copyNames([['b1:+n', deep]], 'f3').map(publicNames), [['f3:copy#b1:+n']]);
  assert.ok(`p9#1,0:${shorter}`.length <= 200 && `f3:copy#p9#1,0:${shorter}`.length > 200);
});

test('a side, wall or rim beside a copy is named after the copy\'s own name, so two copies\' sides differ; a name version 22 gave as there', () => {
  // A face with only names version 22 did not give: the root keeps its copy and instance prefixes (role prefixes come off).
  assert.equal(stableRoot([`m1#1:p1#1,0:b2:+u${INSTANCE}`]), 'm1#1:p1#1,0:b2:+u');
  assert.equal(stableRoot([`f9:beside:p1#1,0:b2:+u${INSTANCE}`]), 'p1#1,0:b2:+u', 'a side beside a side: one length');
  assert.equal(stableRoot([`f6:copy#p1#1,0:b2:+u${INSTANCE}`]), 'f6:copy#p1#1,0:b2:+u');
  const [one, two] = [besideNames('f9', [`p1#1,0:b2:+u${INSTANCE}`]), besideNames('f9', [`p1#2,0:b2:+u${INSTANCE}`])];
  assert.deepEqual([one, two].map(publicNames), [['f9:beside:p1#1,0:b2:+u'], ['f9:beside:p1#2,0:b2:+u']]);
  // A name version 22 gave: its copy prefix comes off, as version 22 takes it off (and it is the root while the face has one).
  assert.equal(stableRoot(['f4:copy#b2:+u', `p1#1,0:b2:+u${INSTANCE}`]), 'b2:+u');
  assert.deepEqual(besideNames('f9', ['f4:copy#b2:+u']), ['f9:beside:b2:+u']);
  // Roots of several steps: the earliest step among them, read through the prefixes.
  const rank = (id) => ({ b1: 0, b2: 1 })[id];
  assert.equal(stableRoot([`m1#1:b2:+u${INSTANCE}`, `m1#1:p1#1,0:b1:+u${INSTANCE}`], rank), 'm1#1:p1#1,0:b1:+u');
});

test('an edge between nested copies\' faces is named by its faces\' own names: a side name under any prefixes is left out beside another', () => {
  const sets = [[`m1#1:p1#1,0:b2:+n${INSTANCE}`, `m1#1:p1#1,0:f5:beside:b2:+n${INSTANCE}`], [`m1#1:p1#1,0:b2:-v${INSTANCE}`]];
  const [name] = edgeNames([{ m: [0, 0, 0], faces: [0, 1] }], sets);
  assert.deepEqual(name, { faces: [['m1#1:p1#1,0:b2:+n'], ['m1#1:p1#1,0:b2:-v']] });
});
