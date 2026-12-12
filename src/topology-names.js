// Persistent topological names (docs/TOPOLOGY_NAMING.md), the pure part: no OpenCascade, no DOM.
//
// A face name is `<feature id>:<role>`, given by the step that made the face (Box `+u`, Cylinder `side`, Extrude `end`, a fillet's
// `blend:<set>.<edge>`, ...). A face of a body carries a set of names (sorted strings): one in the common case, several where a
// Boolean merged coplanar faces of different steps, none (null) where no naming step made it. Names follow a face through Booleans
// and rounds (topology-names-kernel.js, from OpenCascade's history), so they do not change when an earlier dimension does.
//
// An edge is named by the two name sets of the faces it separates (an unordered pair), stored on a round's edge reference as
//   name: { faces: [[...names of one face], [...names of the other]], index?, of?, axis? }
// `index` / `of` / `axis` are present only when several edges of the body had the same two name sets when it was picked: the
// edge was the `index`-th of those `of` edges ordered along world axis `axis` (0, 1, 2: the axis along which their midpoints spread
// the most). The reference keeps its coordinates (a, m, b) as before; an app that does not know names reads only those.
const sameSet = (x, y) => x.length === y.length && x.every((value, index) => value === y[index]);
const meets = (x, y) => x.some((value) => y.includes(value));
const isNameSet = (value) => Array.isArray(value) && value.length > 0 && value.every((item) => typeof item === 'string' && item.length > 0 && item.length <= 200);

// A copy's names (Move with Create Copy): each name of the source's faces under the copy's body id, `<copy id>#<name>`, so a copy's
// faces are never taken for its source's (a reference names the source's faces; docs/TOPOLOGY_NAMING.md). `sets`: the source's face
// name sets by face index.
export const copyNames = (sets, copyId) => sets.map((set) => (set ? set.map((name) => `${copyId}#${name}`) : null));
// A name without the copy prefixes in front of it (`m:copy:b#b:+n` -> `b:+n`): how the names of a copy were stored before copies
// were prefixed, which an edge reference saved then still finds its edge by.
const COPY_PREFIX = /^(?:[^#]*:copy:[^#]*#)+/;
export const withoutCopyPrefix = (name) => name.replace(COPY_PREFIX, '');

// The names of one face as stored: sorted, without repeats, or null when it has none.
export function nameSet(names) {
  const list = [...new Set(names ?? [])].filter((name) => typeof name === 'string' && name).sort();
  return list.length ? list : null;
}

// The unordered pair of name sets of an edge's two faces, in a fixed order, or null when either face has no name.
export function edgePair(first, second) {
  if (!first || !second) return null;
  return first.join('\u0000') <= second.join('\u0000') ? [first, second] : [second, first];
}
const pairKey = (pair) => pair.map((names) => names.join('\u0001')).join('\u0000');
const samePair = (x, y) => (sameSet(x[0], y[0]) && sameSet(x[1], y[1])) || (sameSet(x[0], y[1]) && sameSet(x[1], y[0]));
const meetingPair = (x, y) => (meets(x[0], y[0]) && meets(x[1], y[1])) || (meets(x[0], y[1]) && meets(x[1], y[0]));

// The axis along which points spread the most (ties: the lower axis).
function spreadAxis(points) {
  let best = 0, widest = -1;
  for (let axis = 0; axis < 3; axis++) {
    const values = points.map((point) => point[axis]);
    const width = Math.max(...values) - Math.min(...values);
    if (width > widest + 1e-9) { widest = width; best = axis; }
  }
  return best;
}
// Edges in order along `axis`, then the other axes (by midpoint).
const along = (items, axis) => [...items].sort((x, y) => x.m[axis] - y.m[axis] || x.m[(axis + 1) % 3] - y.m[(axis + 1) % 3] || x.m[(axis + 2) % 3] - y.m[(axis + 2) % 3]);

// The names of a body's roundable edges. `edges`: [{ m, faces: [i, j] }] (face indices of the body), `faceNames`: the body's face
// names by face index (null entries for unnamed faces). -> a list parallel to `edges` of `{ faces, index?, of?, axis? }` or null.
export function edgeNames(edges, faceNames) {
  if (!faceNames) return edges.map(() => null);
  const pairs = edges.map((edge) => (Array.isArray(edge.faces) && edge.faces.length === 2 ? edgePair(faceNames[edge.faces[0]] ?? null, faceNames[edge.faces[1]] ?? null) : null));
  const groups = new Map();
  pairs.forEach((pair, index) => { if (pair) { const key = pairKey(pair); (groups.get(key) ?? groups.set(key, []).get(key)).push(index); } });
  const out = pairs.map((pair) => (pair ? { faces: pair.map((names) => [...names]) } : null));
  for (const indices of groups.values()) {
    if (indices.length < 2) continue;
    const items = indices.map((index) => ({ index, m: edges[index].m }));
    const axis = spreadAxis(items.map((item) => item.m));
    along(items, axis).forEach((item, at) => Object.assign(out[item.index], { index: at, of: indices.length, axis }));
  }
  return out;
}

// A stored edge name, checked (a round's edge reference may carry one; see round.js validateRound).
export function validEdgeName(name) {
  if (!name || typeof name !== 'object' || Array.isArray(name)) return false;
  if (!Array.isArray(name.faces) || name.faces.length !== 2 || !name.faces.every(isNameSet)) return false;
  const ordinal = ['index', 'of', 'axis'].filter((key) => name[key] !== undefined);
  if (ordinal.length && ordinal.length !== 3) return false;
  if (ordinal.length && !(Number.isInteger(name.of) && name.of >= 2 && Number.isInteger(name.index) && name.index >= 0 && name.index < name.of && [0, 1, 2].includes(name.axis))) return false;
  return Object.keys(name).every((key) => ['faces', 'index', 'of', 'axis'].includes(key));
}

// Which of `candidates` (the body's roundable edges: [{ a, m, b }]) a stored edge reference `ref` ({ a, m, b, name? }) is.
// `names`: the candidates' names (edgeNames), or null when the body's faces are not named. `matches(candidate, ref)`: today's exact
// coordinate test (round.js edgeMatches). -> { index, by } or null. `by` says how
// it was found: 'name' (its two face names, with the stored order among edges of the same names), 'name-near' (several edges carry
// matching names and one is clearly the nearest to where the reference was), 'coordinates' (today's exact match of its ends and
// midpoint). Null: the edge no longer exists (or cannot be told apart from another), which the caller reports as before.
export function resolveEdge(ref, candidates, names, matches) {
  if (ref?.name && names) {
    const wanted = edgePair(ref.name.faces[0], ref.name.faces[1]);
    const exact = [], meeting = [];
    names.forEach((name, index) => {
      if (!name) return;
      if (samePair(name.faces, wanted)) exact.push(index);
      else if (meetingPair(name.faces, wanted)) meeting.push(index);
    });
    // Stored before copies were prefixed: a copy's edges by their names without the prefix.
    if (!exact.length && !meeting.length && !ref.name.faces.flat().some((name) => COPY_PREFIX.test(name))) {
      names.forEach((name, index) => {
        if (!name) return;
        const plain = name.faces.map((set) => nameSet(set.map(withoutCopyPrefix)));
        if (samePair(plain, wanted)) exact.push(index);
        else if (meetingPair(plain, wanted)) meeting.push(index);
      });
    }
    if (exact.length === 1) return { index: exact[0], by: 'name' };
    if (exact.length > 1 && ref.name.of === exact.length) {
      const ordered = along(exact.map((index) => ({ index, m: candidates[index].m })), ref.name.axis);
      return { index: ordered[ref.name.index].index, by: 'name' };
    }
    const pool = exact.length ? exact : meeting;
    if (pool.length === 1) return { index: pool[0], by: 'name' };
    if (pool.length > 1) {
      const exactly = pool.filter((index) => matches(candidates[index], ref));
      if (exactly.length === 1) return { index: exactly[0], by: 'name' };
      const near = nearest(pool, candidates, ref.m);
      if (near !== null) return { index: near, by: 'name-near' };
    }
  }
  const found = [];
  candidates.forEach((candidate, index) => { if (matches(candidate, ref)) found.push(index); });
  return found.length === 1 ? { index: found[0], by: 'coordinates' } : null;
}
// The index in `pool` whose midpoint is nearest `point`, when it is less than half as far as the next nearest; else null.
function nearest(pool, candidates, point) {
  const distance = (index) => Math.hypot(...candidates[index].m.map((value, axis) => value - point[axis]));
  const ranked = pool.map((index) => ({ index, distance: distance(index) })).sort((x, y) => x.distance - y.distance);
  return ranked[0].distance < 0.5 * ranked[1].distance ? ranked[0].index : null;
}

// A round's stored edge references brought up to date with the model before it (a re-edit after an earlier step changed): each
// reference that resolves on `records` (the edge records of its body, with their `name`) takes the edge's current ends, midpoint,
// handle direction and name. A reference that does not resolve is kept as it is (the kernel then reports it). `matches`: as in
// resolveEdge. Pure.
export function refreshEdgeRefs(refs, records, matches) {
  if (!records?.length) return refs;
  const names = records.map((record) => record.name ?? null);
  return refs.map((ref) => {
    const found = ref.name ? resolveEdge(ref, records, names, matches) : null;
    if (!found) return ref;
    const record = records[found.index];
    // Where it was stored, under the same name: the reference itself (nothing moved).
    const same = (p, q) => p.length === q.length && p.every((value, axis) => value === q[axis]);
    if (same(ref.a, record.a) && same(ref.m, record.m) && same(ref.b, record.b) && JSON.stringify(ref.name) === JSON.stringify(record.name ?? ref.name)) return ref;
    return { ...ref, a: [...record.a], m: [...record.m], b: [...record.b], ...(record.d ? { d: [...record.d] } : {}), ...(record.name ? { name: structuredClone(record.name) } : {}) };
  });
}
