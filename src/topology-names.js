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
// ---- Two views of a body's names --------------------------------------------------------------------------------------------
// A body's face names (topology-names-kernel.js) are kept so that both of these can be read from them:
//   - the names as they are (the public view): what a face record of the mesh shows and a reference picked now stores;
//   - the names the version before the Shell and Thread names (and before the stable side names) gave the same face (the earlier
//     view): what every edge name it stored, and every face name it stored, was made from.
// They differ only where this version names more: the faces a Shell or a modeled Thread makes and every face whose names pass
// through one (that version left the whole body unnamed), and a face Extrude side whose name this version chooses otherwise
// (besideNames). A name that only one view has carries a mark at its end, never shown outside the kernel (the mesh and every
// stored reference get the views): NEW_ONLY for a name of the public view alone, EARLIER_ONLY for a name of the earlier view alone.
// The marks are part of the name string, so they travel through every step that carries names (Booleans, rounds, Moves, copies,
// the B-rep hand-over) exactly as the names do, and a face merged from a marked and an unmarked face keeps both.
export const NEW_ONLY = '\u001d';
export const EARLIER_ONLY = '\u001e';
// A third mark, before NEW_ONLY (a name of the public view alone, then), for a name the version before the face edits did not give
// the face: every name a face edit leaves (that version left a face-edited body unnamed) and the names a Shell face covering several
// kept faces of one surface takes beyond those of the face under a point inside it (that version named it after that face alone,
// shell-kernel.js coveredAlso). Such a name is shown, stored and found as any public name, but it does not choose the root a later
// step names a face after (stableRoot) while the face has a name without it: so where such names join a face that version named
// (a face-edited face merged into it by a Join, or the Shell face), a face Extrude's side, a Shell's wall or rim or a face edit's
// wall beside it is named as that version named it, and a name it stored there finds the same face.
export const JOINED_ONLY = '\u001c';
const JOINED = `${JOINED_ONLY}${NEW_ONLY}`;
const isMark = (character) => character === NEW_ONLY || character === EARLIER_ONLY || character === JOINED_ONLY;
const isMarked = (name) => isMark(name.at(-1));
// A name without its marks (one or two at its end).
const unmarked = (name) => { let end = name.length; while (end > 0 && isMark(name[end - 1])) end--; return name.slice(0, end); };
const isJoined = (name) => name.endsWith(JOINED);
export const hasMarks = (set) => Boolean(set) && set.some(isMarked);
// The public view of one face's names (null: none).
export const publicNames = (set) => (!set ? null : hasMarks(set) ? nameSet(set.filter((name) => !name.endsWith(EARLIER_ONLY)).map(unmarked)) : set);
// The earlier view of one face's names (null: none).
export const earlierNames = (set) => (!set ? null : hasMarks(set) ? nameSet(set.filter((name) => !name.endsWith(NEW_ONLY)).map(unmarked)) : set);
// The names of a face that a step the earlier version did not name through (a Shell, a modeled Thread) carries on: every name of
// the public view, now of that view alone (that version left the face unnamed). A JOINED_ONLY name keeps its mark.
export const newOnly = (set) => (set ? nameSet(set.filter((name) => !name.endsWith(EARLIER_ONLY)).map((name) => (isJoined(name) ? name : `${unmarked(name)}${NEW_ONLY}`))) : null);
// Names of the public view alone that choose no root (JOINED_ONLY), as a set; the names `given` already has are left out.
export const joinedOnly = (names, given = []) => { const have = new Set((given ?? []).map(unmarked)); return nameSet((names ?? []).map(unmarked).filter((name) => !have.has(name)).map((name) => `${name}${JOINED}`)); };
// Every name of the public view of a face, of that view alone and choosing no root (a face edit's result).
export const joinedNames = (set) => (set ? nameSet(set.filter((name) => !name.endsWith(EARLIER_ONLY)).map((name) => `${unmarked(name)}${JOINED}`)) : null);
// ---- The prior view ----------------------------------------------------------------------------------------------------------
// The names the version before the face edits gave a face are its names without the JOINED_ONLY ones (with their other marks: the
// two views above are read from them as from any set). A name that version stored is matched against these, by that version's rules,
// so it resolves as it did then (resolveEdge, face-names.js faceCandidates); a name stored now is matched against all of a face's
// names. -> the set (null: that version gave the face none).
const hasJoined = (set) => Boolean(set) && set.some(isJoined);
export const withoutJoined = (set) => (hasJoined(set) ? nameSet(set.filter((name) => !isJoined(name))) : set);
// A body's face name sets (by face index) as that version gave them, or null where they are the same as this version's (no face has a
// JOINED_ONLY name).
export const priorSets = (sets) => (sets?.some(hasJoined) ? sets.map(withoutJoined) : null);

// A face Extrude's side face: `<face Extrude id>:beside:<root>`, after the face beside the edge of the source face it was swept
// from. `root` is one name of that face once copy prefixes, earlier side names (`<id>:beside:`) and Shell prefixes (`<id>:inner:`,
// `<id>:outer:`, `<id>:rim:`) are taken off its names, so a side beside an earlier push's side is named after the same face as that
// one: pushing a face again and again gives names of one length.
const BESIDE = /^[^#:]+:beside:/;
// A Shell's faces (shell-kernel.js): `<shell id>:inner:<root>` / `<shell id>:outer:<root>` for a wall offset inside / outside from
// the face `root` names (several roots joined by `&` for a face offset from where faces meet, a rounded corner), `<shell id>:rim:<root>`
// for the face a removed face leaves round the opening.
const SHELL = /^[^#:]+:(?:inner|outer|rim):/;
// A face edit's new faces (face-ops-names-kernel.js): `<step id>:wall:<root>&<root>` for a wall an Offset Face, Move Face or Replace
// Face builds between a changed face and a coplanar neighbour it leaves (after both), `<step id>:front:<root>` / `<step id>:back:<root>`
// for the pieces Split Face (or a two-sided Draft) cuts a face into, on the side of the tool its normal points to or the other side.
const FACE_EDIT = /^[^#:]+:(?:wall|front|back):/;
const rootOf = (name) => { let root = unmarked(name), last; do { last = root; root = withoutCopyPrefix(root).replace(BESIDE, '').replace(SHELL, '').replace(FACE_EDIT, ''); } while (root !== last); return root; };
// The side's name as the version before stable side names chose it: after the first root in sorted order. -> the name, or null
// (the face has no names, or the name would be too long). Kept for the earlier view (besideNames).
export function besideName(featureId, set) {
  const roots = nameSet((set ?? []).map(rootOf));
  const name = roots ? `${featureId}:beside:${roots[0]}` : null;
  return name && name.length <= 200 ? name : null;
}
// The root a face is named after by a step that names faces after it (a face Extrude's side, a Shell's walls and rims): the root of
// the name the face had from its own creating step, which is the earliest step in the timeline among its names' steps (`rank(id)`:
// a step id's position in the timeline, undefined when unknown); among roots of one step, the first in sorted order. A later step
// that merges a face into it (a Join of a coplanar face) adds names of a later step, which do not change the choice, as the first
// in sorted order would. -> the root, or null.
export function stableRoot(set, rank = () => undefined) {
  // A JOINED_ONLY name chooses no root while the face has another name (that version chose among those).
  const own = set?.some((name) => !isJoined(name) && !name.endsWith(EARLIER_ONLY)) ? set.filter((name) => !isJoined(name)) : set;
  const roots = nameSet((publicNames(own) ?? []).map(rootOf));
  if (!roots) return null;
  const order = (root) => { const at = rank(root.slice(0, root.indexOf(':') < 0 ? root.length : root.indexOf(':'))); return Number.isInteger(at) ? at : Infinity; };
  return roots.reduce((best, root) => (order(root) < order(best) ? root : best));
}
// A step id's position in the timeline (`history`: the steps before the one asking), for stableRoot. -> rank(id): the position, or
// undefined.
export function timelineRank(history = []) {
  const order = new Map(history.map((step, index) => [step?.id, index]));
  return (id) => order.get(id);
}
// The names a face Extrude side takes, after the face beside it (its names `set`, as the body carries them): the public view names
// it after stableRoot; where the earlier view named it otherwise (another root first in sorted order, or the face had no names
// then), each view gets its own name, marked (so edge names and face names stored by that version are read as it gave them).
// -> the side's names, or null.
export function besideNames(featureId, set, rank) {
  const root = stableRoot(set, rank);
  const now = root && `${featureId}:beside:${root}`.length <= 200 ? `${featureId}:beside:${root}` : null;
  const then = besideName(featureId, earlierNames(set));
  if (now === then) return now ? [now] : null;
  // Beside a face the version before the face edits left unnamed (its names are all JOINED_ONLY: a face-edited face), that version
  // left the side unnamed: the side's name is this version's alone (the prior view, above).
  const mark = publicNames(withoutJoined(set)) ? NEW_ONLY : JOINED;
  return nameSet([now && `${now}${mark}`, then && `${then}${EARLIER_ONLY}`]);
}
// A Shell face's name: `<shell id>:<role>:<root>` (role `inner`, `outer` or `rim`) after the roots of the faces it comes from, joined
// by `&` (sorted, without repeats, each root's own `&` parts taken apart, so a face offset again does not add to it). -> the name
// (of the public view alone: the version before it left the shelled body unnamed), or null when too long.
export function shellName(featureId, role, roots) {
  const parts = nameSet(roots.flatMap((root) => root.split('&')));
  if (!parts) return null;
  const name = `${featureId}:${role}:${parts.join('&')}`;
  return name.length <= 200 ? `${name}${NEW_ONLY}` : null;
}
// A face edit's new face's name: `<step id>:<role>:<root>` (role `wall`, `front` or `back`), the roots joined as a Shell's are. Of the
// public view alone: the version before it left a face-edited body unnamed. -> the name, or null.
export const faceEditName = shellName;
// Names that versions before stage 2's face names did not give: a copy's (they carried the source's names unchanged), a face
// Extrude side's (they left the sides unnamed), a Shell's (they left the shelled body unnamed) and a face edit's new faces' (they
// left a face-edited body unnamed).
const isRoleName = (name) => BESIDE.test(name) || SHELL.test(name) || FACE_EDIT.test(name);
const isNewName = (name) => isCopyName(name) || isRoleName(name);
// A face's names as those versions gave them: copy prefixes taken off, side, Shell and face edit names left out (null: the face had
// none).
const earlier = (set) => nameSet(set.map(withoutCopyPrefix).filter((name) => !isRoleName(name)));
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
  // Names with marks (see "Two views" above): an edge the earlier view names keeps the name, and the order among edges of its names,
  // that the version before gave it; an edge only the public view names (a face of it is a Shell's, or carries names only through a
  // Shell or a Thread) takes the public view's.
  if (sets.some(hasMarks)) {
    const then = viewEdgeNames(edges, sets.map(earlierNames));
    const now = viewEdgeNames(edges, sets.map(publicNames));
    return then.map((name, index) => name ?? now[index]);
  }
  return viewEdgeNames(edges, sets);
}
// The names the version before the face edits gave a body's roundable edges (edgeNames of its prior sets), or null where they are
// this version's (no face has a JOINED_ONLY name). A list parallel to `edges`, as edgeNames.
export function priorEdgeNames(edges, sets) {
  const prior = priorSets(sets);
  return prior ? edgeNames(edges, prior) : null;
}
// edgeNames and priorEdgeNames of one body together (kernel.js meshBodies, a round's edges): the earlier view's names are the same in
// both (a JOINED_ONLY name is of the public view alone, so the earlier view never has it), so they are made once, and the public view
// of the prior sets only where some face has such a name. -> { names, prior } (prior null where it is `names`).
export function edgeNamesWithPrior(edges, sets) {
  if (!sets) return { names: edges.map(() => null), prior: null };
  if (!sets.some(hasMarks)) return { names: viewEdgeNames(edges, sets), prior: null };
  const then = viewEdgeNames(edges, sets.map(earlierNames));
  const now = viewEdgeNames(edges, sets.map(publicNames));
  const names = then.map((name, index) => name ?? now[index]);
  const given = priorSets(sets);
  if (!given) return { names, prior: null };
  const shown = viewEdgeNames(edges, given.map(publicNames));
  return { names, prior: then.map((name, index) => name ?? shown[index]) };
}
// Two edge names (or nulls) the same, as stored.
export const sameEdgeName = (x, y) => x === y || (Boolean(x) && Boolean(y) && x.index === y.index && x.of === y.of && x.axis === y.axis && samePair(x.faces, y.faces) && sameSet(x.faces[0], y.faces[0]));
function viewEdgeNames(edges, sets) {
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
// `names`: the candidates' names (edgeNames), or null when the body's faces are not named. `prior`: the names the version before the
// face edits gave them (priorEdgeNames), or null where they are `names`. `matches(candidate, ref)`: today's exact coordinate test
// (round.js edgeMatches). -> { index, by } or null. `by` says how it was found: 'name' (its two face names, with the stored order among
// edges of the same names), 'name-near' (several edges carry matching names and one is clearly the nearest to where the reference
// was), 'coordinates' (today's exact match of its ends and midpoint). Null: the edge no longer exists (or cannot be told apart from
// another), which the caller reports as before.
//
// The stored name is matched in two ways, each by the rules below and nothing else (docs/TOPOLOGY_NAMING.md):
//   (ii) against `prior`, the names that version gave: how it found the name, so a name it stored resolves exactly as it did then;
//   (i)  against `names`, all of each edge's names: how a name this version stored (its faces' names now) is found.
// (ii) decides when some edge has exactly the stored names there; otherwise (i) when some edge has them there; otherwise, with no edge
// of exactly the stored names either way, (i) when a stored name is one this version alone gives (it is in `names` and in no edge's
// `prior`: that version cannot have stored it), else (ii).
export function resolveEdge(ref, candidates, names, matches, prior = null) {
  if (!ref?.name || !names) return coordinatesOf(ref, candidates, matches);
  const then = byName(ref, candidates, prior ?? names, matches);
  let chosen = then;
  if (prior && !then.exact) {
    const now = byName(ref, candidates, names, matches);
    if (now.exact || storesNewName(ref.name, names, prior)) chosen = now;
  }
  return chosen.found ?? coordinatesOf(ref, candidates, matches);
}
// The names a pick on each of a body's roundable edges stores (docs/TOPOLOGY_NAMING.md, "The pick-time check"): never one that
// resolveEdge, on this body, finds on another edge. Only where the body has names the version before the face edits did not give
// (`prior`, priorEdgeNames, not null) can an edge's name be found elsewhere: when it is exactly another edge's name among those (the
// match there decides). For such an edge (the prior names indexed once, so only those edges are looked at) the name is kept when
// resolveEdge finds the edge by it, else the name that version gave the edge when that one does, else none: a pick then stores the
// edge's coordinates alone, as on an unnamed edge. `edges`: [{ a, m, b }], `names`: edgeNames, `matches`: as in resolveEdge.
// -> a list parallel to `edges` (null: no name to store), or `names` itself where nothing differs.
export function storableEdgeNames(edges, names, prior, matches) {
  if (!prior) return names;
  // The prior names by their pair as resolveEdge compares a plain stored name (byName: names as the versions before stage 2 gave
  // them) and as it compares any other.
  const raw = new Map(), plain = new Map();
  const add = (map, pair, index) => { if (pair) { const key = pairKey(pair); (map.get(key) ?? map.set(key, []).get(key)).push(index); } };
  prior.forEach((name, index) => { if (name) { add(raw, name.faces, index); add(plain, earlierPair(name.faces), index); } });
  let out = names;
  names.forEach((name, index) => {
    if (!name) return;
    const wanted = edgePair(name.faces[0], name.faces[1]);
    if (!((plainPair(wanted) ? plain : raw).get(pairKey(wanted)) ?? []).some((other) => other !== index)) return;
    const finds = (stored) => resolveEdge({ ...edges[index], name: stored }, edges, names, matches, prior)?.index === index;
    if (finds(name)) return;
    if (out === names) out = [...names];
    out[index] = prior[index] && finds(prior[index]) ? prior[index] : null;
  });
  return out;
}
// Does a stored edge name hold a name that is on some edge's faces in `names` and on none in `prior`?
function storesNewName(name, names, prior) {
  const given = new Set(prior.flatMap((item) => item?.faces.flat() ?? []));
  const shown = new Set(names.flatMap((item) => item?.faces.flat() ?? []));
  return name.faces.flat().some((value) => shown.has(value) && !given.has(value));
}
// The rules by name over one list of edge names: -> { exact (some edge has exactly the stored names), found ({ index, by }, or null
// when the name decides nothing and the coordinates below do) }.
function byName(ref, candidates, names, matches) {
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
  const result = (found) => ({ exact: exact.length > 0, found });
  if (exact.length === 1) return result({ index: exact[0], by: 'name' });
  if (exact.length > 1 && ref.name.of === exact.length) {
    const ordered = along(exact.map((index) => ({ index, m: candidates[index].m })), ref.name.axis);
    return result({ index: ordered[ref.name.index].index, by: 'name' });
  }
  const pool = exact.length ? exact : meeting;
  if (pool.length === 1) return result({ index: pool[0], by: 'name' });
  if (pool.length > 1) {
    const exactly = pool.filter((index) => matches(candidates[index], ref));
    if (exactly.length === 1) return result({ index: exactly[0], by: 'name' });
    const near = nearest(pool, candidates, ref.m);
    if (near !== null) return result({ index: near, by: 'name-near' });
  }
  return result(null);
}
// Today's exact match of a reference's ends and midpoint over all candidates: -> { index, by: 'coordinates' } or null.
function coordinatesOf(ref, candidates, matches) {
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
  // The edges' names as they are: a record's `name` (what a pick stores), or `fullName` where a pick stores another name or none
  // (kernel.js meshBodies, storableEdgeNames), so a stored name is matched as the kernel matches it.
  const names = records.map((record) => (record.fullName !== undefined ? record.fullName : record.name ?? null));
  // The names the version before the face edits gave the edges, where a record says they differ (`priorName`, kernel.js meshBodies).
  const prior = records.some((record) => record.priorName !== undefined) ? records.map((record, index) => (record.priorName !== undefined ? record.priorName : names[index])) : null;
  return refs.map((ref) => {
    const found = ref.name ? resolveEdge(ref, records, names, matches, prior) : null;
    if (!found) return ref;
    const record = records[found.index];
    // Where it was stored, under the same name (the edge's name now, or the one that version gave it): the reference itself (nothing
    // moved). Otherwise it takes the edge's place and its name now, as a pick on it would store.
    const same = (p, q) => p.length === q.length && p.every((value, axis) => value === q[axis]);
    const named = (value) => Boolean(value) && JSON.stringify(ref.name) === JSON.stringify(value);
    if (same(ref.a, record.a) && same(ref.m, record.m) && same(ref.b, record.b) && (!record.name || named(record.name) || named(record.priorName) || named(record.fullName))) return ref;
    return { ...ref, a: [...record.a], m: [...record.m], b: [...record.b], ...(record.d ? { d: [...record.d] } : {}), ...(record.name ? { name: structuredClone(record.name) } : {}) };
  });
}
