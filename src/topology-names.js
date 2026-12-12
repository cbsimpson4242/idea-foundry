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

// A copy's names (Move with Create Copy): each name of the source's faces under the Move that made the copy, `<move id>:copy#<name>`,
// so a copy's faces are never taken for its source's (a reference names the source's faces; docs/TOPOLOGY_NAMING.md). A name has
// one copy prefix at most: a copy of a copy replaces the inner prefix (`f5:copy#f2:end` copied by f6 is `f6:copy#f2:end`), so names
// do not grow with each level. Each set is stored as any face's (nameSet: sorted, no repeats): a merged face of a body and its
// copy joined on, [`f1:bottom`, `f3:copy#f1:bottom`], copied again by f5 is [`f5:copy#f1:bottom`] once. `sets`: the source's face
// name sets by face index; `moveId`: the Move's feature id.
export const copyNames = (sets, moveId) => sets.map((set) => (set ? nameSet(set.map((name) => `${moveId}:copy#${withoutCopyPrefix(name)}`)) : null));
// The copy prefix: a feature id (no `:` or `#`) then `:copy#`, at the start of a name only.
const COPY_PREFIX = /^[^#:]+:copy#/;
export const withoutCopyPrefix = (name) => name.replace(COPY_PREFIX, '');
const isCopyName = (name) => COPY_PREFIX.test(name);
// A face Extrude's side face: `<face Extrude id>:beside:<root>`, after the face beside the edge of the source face it was swept
// from. `root` is one name of that face, the first in order once copy prefixes and earlier side names (`<id>:beside:`) are taken
// off its names, so a side beside an earlier push's side is named after the same face as that one: pushing a face again and again
// gives names of one length. -> the side's name, or null (the face has no names, or the name would be too long).
const BESIDE = /^[^#:]+:beside:/;
const rootOf = (name) => { let root = name, last; do { last = root; root = withoutCopyPrefix(root).replace(BESIDE, ''); } while (root !== last); return root; };
export function besideName(featureId, set) {
  const roots = nameSet((set ?? []).map(rootOf));
  const name = roots ? `${featureId}:beside:${roots[0]}` : null;
  return name && name.length <= 200 ? name : null;
}
// Names that versions before stage 2's face names did not give: a copy's (they carried the source's names unchanged) and a face
// Extrude side's (they left the sides unnamed).
const isNewName = (name) => isCopyName(name) || BESIDE.test(name);
// A face's names as those versions gave them: copy prefixes taken off, side names left out (null: the face had none).
const earlier = (set) => nameSet(set.map(withoutCopyPrefix).filter((name) => !BESIDE.test(name)));
const earlierPair = (pair) => { const [a, b] = pair.map(earlier); return a && b ? edgePair(a, b) : null; };
// A face's names as its edges are named by (edgeNames): its side names left out when it has a name of its own.
const edgeFaceNames = (set) => { if (!set) return null; const own = set.filter((name) => !BESIDE.test(withoutCopyPrefix(name))); return own.length ? own : set; };
// An edge name pair with no such name in it: what every edge name stored by those versions is, and what a pick on faces that are
// neither a copy's nor a side's stores. Such a stored name is resolved as those versions resolved it (resolveEdge).
const plainPair = (pair) => !pair.some((set) => set.some(isNewName));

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
export function edgeNames(edges, sets) {
  if (!sets) return edges.map(() => null);
  // An edge is named by its faces' own names: a face Extrude side's name is left out of a face that has a name of its own (a side
  // merged into a wall of the body is that wall), so every edge earlier versions named has the name they gave it, and a pick stores
  // that name. A face that is only a side keeps its side name.
  const faceNames = sets.map(edgeFaceNames);
  const pairs = edges.map((edge) => (Array.isArray(edge.faces) && edge.faces.length === 2 ? edgePair(faceNames[edge.faces[0]] ?? null, faceNames[edge.faces[1]] ?? null) : null));
  // A plain pair's order is counted among every edge with the same names as earlier versions gave them (copy prefixes off, side
  // names left out), as resolveEdge reads a plain stored name and as those versions counted it; any other pair among edges of the
  // same pair.
  const plainKey = (pair) => { const seen = earlierPair(pair); return seen ? `p\u0002${pairKey(seen)}` : null; };
  const keys = pairs.map((pair) => (!pair ? null : plainPair(pair) ? plainKey(pair) : `c\u0002${pairKey(pair)}`));
  const groups = new Map();
  const add = (key, index) => (groups.get(key) ?? groups.set(key, []).get(key)).push(index);
  pairs.forEach((pair, index) => {
    if (!pair) return;
    add(keys[index], index);
    if (!plainPair(pair)) { const seen = plainKey(pair); if (seen) add(seen, index); }
  });
  const out = pairs.map((pair) => (pair ? { faces: pair.map((names) => [...names]) } : null));
  // Each group sorted once; its own members (those whose key it is) take their place in it.
  for (const [key, members] of groups) {
    if (members.length < 2) continue;
    const items = members.map((member) => ({ index: member, m: edges[member].m }));
    const axis = spreadAxis(items.map((item) => item.m));
    along(items, axis).forEach((item, position) => { if (keys[item.index] === key) Object.assign(out[item.index], { index: position, of: members.length, axis }); });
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
    // A plain stored name (no copy or side name in it: every name stored by versions before them) is compared with the candidates'
    // names as those versions gave them (copy prefixes off, face Extrude side names left out), so a round saved then is found among
    // the same edges, by the same stored order, as it was then; any other name with the names as they are.
    const plain = plainPair(wanted);
    const exact = [], meeting = [];
    names.forEach((name, index) => {
      if (!name) return;
      const faces = plain ? earlierPair(name.faces) : name.faces;
      if (!faces) return;
      if (samePair(faces, wanted)) exact.push(index);
      else if (meetingPair(faces, wanted)) meeting.push(index);
    });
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
