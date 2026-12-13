// A Move's, an Align's or a construction step's named edge is looked for among the edges of the faces that carry the stored name's face
// names only (topology-names.js facesNamed; reference-names-kernel.js), not among every edge of the body: the kernel then works out the
// exact records of those edges alone. That must find exactly the edge a lookup over every edge finds (resolveEdge by name, and its
// order among edges of the same names), on bodies whose faces carry every kind of name: plain names, copies' and instances' prefixes,
// side, Shell and face edit names, and each of the kernel's marks, with several edges of the same names. Whether the body has names
// in the stored name's view is read from its faces (topology-names.js namedInView): wherever an edge is named in that view, so are
// faces. Pure: no kernel.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { EARLIER_ONLY, INSTANCE_ONLY, JOINED_ONLY, NEW_ONLY, edgeByName, edgeNamesWithPrior, exactlyNamed, facesNamed, nameSet, namedInView, resolveEdge, storedEdgeNames, viewOf } from '../src/topology-names.js';

// A small deterministic generator (the same bodies on every run).
function random(seed) {
  let state = seed >>> 0;
  return () => { state = (state * 1664525 + 1013904223) >>> 0; return state / 2 ** 32; };
}
const ROOTS = ['f1:+n', 'f1:-n', 'f1:+u', 'f1:-u', 'f1:+v', 'f1:-v', 'f2:+n', 'f2:side', 'f3:+n'];
const FORMS = [
  (root) => root,
  (root) => `m1:copy#${root}`,
  (root) => `p1#1,0:${root}`,
  (root) => `m2:copy#p1#2,0:${root}`,
  (root) => `x1:beside:${root}`,
  (root) => `s1:inner:${root}`,
  (root) => `e1:wall:${root}`,
];
const MARKS = ['', '', '', NEW_ONLY, EARLIER_ONLY, `${JOINED_ONLY}${NEW_ONLY}`, `${INSTANCE_ONLY}${JOINED_ONLY}${NEW_ONLY}`];
// A body's faces are variants of a few root name sets (as copies, instances, sides, Shell and face edit faces of a part are variants of
// its faces' names), so names of different faces often meet, or are the same once their prefixes are off.
function body(seed) {
  const next = random(seed);
  const pick = (list) => list[Math.floor(next() * list.length)];
  const roots = Array.from({ length: 3 + Math.floor(next() * 3) }, () => nameSet(Array.from({ length: next() < 0.7 ? 1 : 2 }, () => pick(ROOTS))));
  // One form and one mark for the whole set, now and then a mark of its own for each name.
  const variant = () => { const form = pick(FORMS), mark = pick(MARKS); return pick(roots).map((root) => `${form(root)}${next() < 0.2 ? pick(MARKS) : mark}`); };
  const faceCount = 6 + Math.floor(next() * 10);
  const sets = Array.from({ length: faceCount }, () => (next() < 0.08 ? null : nameSet(next() < 0.25 ? [...variant(), ...variant()] : variant())));
  const edges = [];
  const edgeCount = 10 + Math.floor(next() * 30);
  for (let i = 0; i < edgeCount; i++) {
    const a = Math.floor(next() * faceCount);
    let b = Math.floor(next() * faceCount);
    if (b === a) b = (a + 1) % faceCount;
    // Several edges of one pair of faces now and then (their order then counts).
    const copies = next() < 0.3 ? 2 + Math.floor(next() * 2) : 1;
    for (let k = 0; k < copies; k++) edges.push({ m: [next() * 100, next() * 100, next() * 100], faces: [a, b] });
  }
  return { sets, edges };
}

const NOWHERE = [NaN, NaN, NaN];
const noMatch = () => false;
const lookup = (name, edges, { names, prior, main }) => resolveEdge({ a: NOWHERE, m: NOWHERE, b: NOWHERE, name }, edges, names, noMatch, { prior, main, resolver: { lookups: new Map() } });
const resolve = (name, edges, sets) => lookup(name, edges, edgeNamesWithPrior(edges, sets));
// The same lookup as the kernel makes it (edgeByName), from the parts of the edges it asks for (kept in the body's order), its index
// given in the body's edge list; null for not found, { named: false } for no names in the view. `also`: the reference's other names.
const takes = (only) => (edge) => (only.faces ? edge.faces.some((face) => only.faces.has(face))
  : only.pairs.some(([first, second]) => (first.has(edge.faces[0]) && second.has(edge.faces[1])) || (second.has(edge.faces[0]) && first.has(edge.faces[1]))));
const resolveAmong = (name, edges, sets, faces) => {
  const kept = edges.map((edge, index) => ({ edge, index })).filter(({ edge }) => edge.faces.some((face) => faces.has(face)));
  const found = resolve(name, kept.map(({ edge }) => edge), sets);
  return found && { ...found, index: kept[found.index].index };
};
const parts = [];
const byParts = (name, edges, sets, also = []) => {
  const found = edgeByName(name, sets, (only) => {
    const kept = edges.map((edge, index) => ({ ...edge, index })).filter(takes(only));
    parts.push(only.pairs ? 'pairs' : 'faces');
    return { items: kept, ...edgeNamesWithPrior(kept, sets), resolver: { lookups: new Map() } };
  }, also);
  return found && found.named !== false ? found.part.items[found.at].index : found;
};
// What the lookup over all of the edges gives: resolveEdge by name, except that a name stored with its order among `of` edges where
// another count of edges carries exactly that name now is not found (edgeByName's guard, here without a stored place to tell by).
const wholeIndex = (whole, name, names, prior, main) => {
  const list = viewOf(name, names, prior, main);
  if (!list.some(Boolean)) return 'no names';
  const exact = list.filter((item) => exactlyNamed(name, item)).length;
  if (name.of !== undefined && exact && exact !== name.of) return null;
  return whole?.by === 'name' ? whole.index : null;
};

test('a stored edge name finds the same edge from the parts edgeByName reads as from all of the body\'s edges', () => {
  let compared = 0, foundByName = 0, ordered = 0;
  for (let seed = 1; seed <= 200; seed++) {
    const { sets, edges } = body(seed);
    const all = edgeNamesWithPrior(edges, sets);
    const { names, prior, main } = all;
    const stored = storedEdgeNames(names, prior, main);
    // Every name a pick stores, each also without its mark and with its order changed or dropped (names stored by other versions,
    // or on another model), and one edge's name stored together with another's (a vertex's `name` and `meets`).
    const asked = [];
    for (const name of stored) {
      if (!name) continue;
      asked.push(name);
      const { full: _full, ...plain } = name;
      asked.push(plain);
      if (name.of) {
        const { index: _index, of: _of, axis: _axis, ...unordered } = name;
        asked.push(unordered, { ...name, index: (name.index + 1) % name.of });
      }
    }
    for (const name of asked) {
      const whole = lookup(name, edges, all);
      // Read from the faces alone, a body with an edge named in the stored name's view has names in that view.
      if (viewOf(name, names, prior, main).some(Boolean)) assert.ok(namedInView(sets, name), `seed ${seed}: ${JSON.stringify(name)} has names in its view`);
      const want = wholeIndex(whole, name, names, prior, main);
      const other = asked[(asked.indexOf(name) + 3) % asked.length];
      for (const also of [[], [other]]) {
        const got = byParts(name, edges, sets, also);
        // (No edge named in the view: the lookup by name finds nothing; edgeByName says so, or finds nothing either.)
        if (want === 'no names') assert.ok(got === null || got?.named === false, `seed ${seed}: ${JSON.stringify(name)}: ${JSON.stringify(got)}`);
        else assert.equal(got, want, `seed ${seed}: ${JSON.stringify(name)}${also.length ? ' with another name' : ''}`);
      }
      // The faces of the names alone, as one part, find the same edge as all of the edges too (resolveEdge by name, unguarded).
      const among = resolveAmong(name, edges, sets, facesNamed(sets, [name]));
      if (want !== 'no names') assert.equal(among?.by === 'name' ? among.index : null, whole?.by === 'name' ? whole.index : null);
      compared++;
      if (whole?.by === 'name') foundByName++;
      if (whole?.by === 'name' && name.of) ordered++;
    }
  }
  // (The bodies exercise the cases that matter: names found, among them by their stored order.)
  assert.ok(compared > 1000 && foundByName > 300 && ordered > 30, JSON.stringify({ compared, foundByName, ordered }));
  // (Both parts are asked for: most names are settled by the first, the others by the second.)
  assert.ok(parts.filter((part) => part === 'pairs').length > 1000 && parts.filter((part) => part === 'faces').length > 100, JSON.stringify({ pairs: parts.filter((part) => part === 'pairs').length }));
});

test('facesNamed: a face counts when one of its names, marks off, is a stored face name or that name as earlier versions gave it', () => {
  const sets = [['f1:+n'], [`m1:copy#f1:+n${NEW_ONLY}`], ['f2:+n'], [`x1:beside:f1:+n${NEW_ONLY}`], null, [`f1:+n${EARLIER_ONLY}`]];
  assert.deepEqual([...facesNamed(sets, [{ faces: [['f1:+n'], ['f9:+n']] }])].sort(), [0, 1, 5]);
  assert.deepEqual([...facesNamed(sets, [{ faces: [['m1:copy#f1:+n'], ['f9:+n']] }])].sort(), [0, 1, 5], 'a copy\'s name: also the faces of the name it was copied from');
  assert.deepEqual([...facesNamed(sets, [{ faces: [['x1:beside:f1:+n'], ['f2:+n']] }])].sort(), [2, 3]);
});

test('edgeByName: a name stored with its order, where another count of edges carries it now, is taken only where exactly as stored', () => {
  // Faces 0 (top) and 1 (front); three edges between them when the name was stored, two now (x 2.5 and x 17.5).
  const sets = [['b1:+n'], ['b1:-v'], ['b1:+u']];
  const now = [{ m: [2.5, 0, 0], faces: [0, 1] }, { m: [17.5, 0, 0], faces: [0, 1] }, { m: [20, 5, 0], faces: [0, 2] }];
  const partOf = (only) => { const items = now.filter(takes(only)); return { items, ...edgeNamesWithPrior(items, sets) }; };
  const stored = { faces: [['b1:+n'], ['b1:-v']], index: 2, of: 3, axis: 0 };
  const at = (m) => (part, index) => part.items[index].m[0] === m;
  const found = edgeByName(stored, sets, partOf, [], at(17.5));
  assert.deepEqual(found.part.items[found.at].m, [17.5, 0, 0], 'its own edge, still where it was stored');
  assert.equal(edgeByName(stored, sets, partOf, [], at(10)), null, 'its own edge gone: none, never the one the order now gives');
  assert.equal(edgeByName(stored, sets, partOf), null, 'nothing to tell it by: none');
  // The same count as stored: the order decides, as resolveEdge's.
  const three = [...now.slice(0, 1), { m: [10, 0, 0], faces: [0, 1] }, ...now.slice(1)];
  const byOrder = edgeByName(stored, sets, (only) => { const items = three.filter(takes(only)); return { items, ...edgeNamesWithPrior(items, sets) }; });
  assert.deepEqual(byOrder.part.items[byOrder.at].m, [17.5, 0, 0]);
});
