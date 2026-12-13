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
// `full: true` marks a name stored against all of the edges' names where they differ from the names the release (the version before
// the face edits) gives (storedEdgeNames); a name without it is the release's, and is read as the release reads it (resolveEdge).
// `full: 23` marks a name stored against all of the names where they differ from those version 22 gives (the names of pattern and
// Mirror copies); `full: true` is then matched against version 22's names, as version 22 matches it.
const sameSet = (x, y) => x.length === y.length && x.every((value, index) => value === y[index]);
const meets = (x, y) => x.some((value) => y.includes(value));
const isNameSet = (value) => Array.isArray(value) && value.length > 0 && value.every((item) => typeof item === 'string' && item.length > 0 && item.length <= 200);

// A copy's names (Move with Create Copy): each name of the source's faces under the Move that made the copy, `<move id>:copy#<name>`,
// so a copy's faces are never taken for its source's (a reference names the source's faces; docs/TOPOLOGY_NAMING.md). A name version
// 22 gave has one copy prefix at most, as version 22 gives it: a copy of a copy replaces the inner prefix (`f5:copy#f2:end` copied by
// f6 is `f6:copy#f2:end`). Each set is stored as any face's (nameSet: sorted, no repeats): a merged face of a body and its copy
// joined on, [`f1:bottom`, `f3:copy#f1:bottom`], copied again by f5 is [`f5:copy#f1:bottom`] once. `sets`: the source's face name sets
// by face index; `moveId`: the Move's feature id.
// A name version 22 did not give (INSTANCE_ONLY: a pattern's or a Mirror's copy's, below) keeps every prefix it has under the new
// one (`f6:copy#p1#1,0:f2:end`, `f6:copy#f4:copy#p1#1,0:f2:end`), so every face of every nested copy keeps a name set of its own; where
// one of a face's such names would pass 200 characters, the face takes none of them (it keeps the names version 22 gives it).
export const copyNames = (sets, moveId) => sets.map((set) => {
  if (!set) return null;
  const given = [], added = [];
  for (const name of set) {
    if (isInstance(name)) added.push(`${moveId}:copy#${name}`);
    else given.push(`${moveId}:copy#${withoutCopyPrefix(name)}`);
  }
  return nameSet(added.every((name) => fits(unmarked(name))) ? [...given, ...added] : given);
});
// The copy prefix: a feature id (no `:` or `#`) then `:copy#`, at the start of a name only.
const COPY_PREFIX = /^[^#:]+:copy#/;
export const withoutCopyPrefix = (name) => name.replace(COPY_PREFIX, '');
const isCopyName = (name) => COPY_PREFIX.test(name);
// The instance prefix of a pattern's or a Mirror's copy (instanceNames below): a feature id then `#`, the instance's key (no `:` or
// `#`: a pattern's `i` or `i,j`, a Mirror's `1`) and `:`, at the start of a name only.
const INSTANCE_PREFIX = /^[^#:]+#[^#:]+:/;
const isInstanceName = (name) => INSTANCE_PREFIX.test(name);
// A name without all of its copy and instance prefixes (copies of copies of instances nest them: `m1#1:p1#1,0:b2:+n` is `b2:+n`).
const withoutPrefixes = (name) => { let rest = name, last; do { last = rest; rest = rest.replace(COPY_PREFIX, '').replace(INSTANCE_PREFIX, ''); } while (rest !== last); return rest; };
// The longest name kept (a stored name longer than this is not valid, isNameSet).
const fits = (name) => name.length <= 200;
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
// A fourth mark, before JOINED_ONLY (so the name is also of the public view alone, chooses no root while the face has a name the
// version before the face edits gave, and is none of that version's names), for a name version 22 (the version before the names of
// pattern and Mirror copies) did not give the face: every name a pattern's or a Mirror's copy carries (instanceNames), every name of a
// Combined pattern's result (that version left it unnamed), and a name a later step builds from a face that has only such names (a
// face Extrude's side, a Shell's wall or rim, a face edit's wall or piece: that version left those unnamed). A face's names without
// these are exactly the names version 22 gives it (withoutInstances, mainSets), and it chooses no root while the face has a name
// version 22 gave, so a side or wall beside a face version 22 named is named as that version named it.
export const INSTANCE_ONLY = '\u001b';
const INSTANCE = `${INSTANCE_ONLY}${JOINED}`;
const isMark = (character) => character === NEW_ONLY || character === EARLIER_ONLY || character === JOINED_ONLY || character === INSTANCE_ONLY;
const isMarked = (name) => isMark(name.at(-1));
// A name without its marks (one or two at its end).
const unmarked = (name) => { let end = name.length; while (end > 0 && isMark(name[end - 1])) end--; return name.slice(0, end); };
const isJoined = (name) => name.endsWith(JOINED);
const isInstance = (name) => name.endsWith(INSTANCE);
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
// The same, marked INSTANCE_ONLY (names version 22 did not give).
export const instanceOnly = (names, given = []) => { const have = new Set((given ?? []).map(unmarked)); return nameSet((names ?? []).map(unmarked).filter((name) => !have.has(name)).map((name) => `${name}${INSTANCE}`)); };
// Every name of the public view of a face, of that view alone and choosing no root (a face edit's result); a name version 22 did not
// give keeps its mark.
export const joinedNames = (set) => (set ? nameSet(set.filter((name) => !name.endsWith(EARLIER_ONLY)).map((name) => (isInstance(name) ? name : `${unmarked(name)}${JOINED}`))) : null);
// Every name of the public view of a face, marked INSTANCE_ONLY (a Combined pattern's result, which version 22 left unnamed).
export const instanceMarked = (set) => (set ? nameSet(set.filter((name) => !name.endsWith(EARLIER_ONLY)).map((name) => `${unmarked(name)}${INSTANCE}`)) : null);
// The names of a pattern's or a Mirror's copy (kernel.js patternBodies, mirrorBodies, applyRepeatedTool): each name of the source's
// faces (public view) under the instance that made the copy, `<feature id>#<key>:<name>` (`p1#2,0:f2:end`; a Mirror's key is `1`),
// so a copy never carries its source's names, and instance k is named the same whatever the count, the spacing or an upstream edit
// (a suppressed instance takes no key from another). A name keeps every copy or instance prefix it has (a Mirror of a body holding a
// pattern's instances: `m1#1:p1#1,0:b2:+n` beside `m1#1:b2:+n`), so different faces of a copy never share a name set; where one of
// a face's names would pass 200 characters (nesting is bounded by the steps of the timeline), the face takes none (unnamed: a
// reference on it is found by its coordinates or today's guard, never among other faces). Every name is INSTANCE_ONLY: version 22
// left a copy unnamed (and gave a copy's faces fused into a body none of their own). `sets`: the source's face name sets by face index.
export const instanceNames = (sets, featureId, key) => {
  const prefix = `${featureId}#${key}:`;
  return sets.map((set) => {
    if (!set) return null;
    const names = [];
    for (const name of set) {
      if (name.endsWith(EARLIER_ONLY)) continue;
      const named = `${prefix}${unmarked(name)}`;
      if (!fits(named)) return null;
      names.push(`${named}${INSTANCE}`);
    }
    return nameSet(names);
  });
};
// ---- The prior view ----------------------------------------------------------------------------------------------------------
// The names the version before the face edits (the release) gave a face are its names without the JOINED_ONLY ones (with their other
// marks: the two views above are read from them as from any set). A stored name without the `full` mark is matched against these, by
// that version's rules, so a name it stored resolves as it does there (resolveEdge, face-names.js faceCandidates); a name marked
// `full` (stored here where an item's names differ from these) is matched against all of a face's names. -> the set (null: that
// version gave the face none).
const hasJoined = (set) => Boolean(set) && set.some(isJoined);
export const withoutJoined = (set) => (hasJoined(set) ? nameSet(set.filter((name) => !isJoined(name))) : set);
// A body's face name sets (by face index) as that version gave them, or null where they are the same as this version's (no face has a
// JOINED_ONLY name).
export const priorSets = (sets) => (sets?.some(hasJoined) ? sets.map(withoutJoined) : null);
// ---- The view of version 22 -------------------------------------------------------------------------------------------------
// The names version 22 (the version before the names of pattern and Mirror copies) gave a face are its names without the
// INSTANCE_ONLY ones. A stored name marked `full: true` (stored by version 22, or here where an item's names are version 22's) is
// matched against these; one marked `full: 23` against all of a face's names (docs/TOPOLOGY_NAMING.md).
const hasInstance = (set) => Boolean(set) && set.some(isInstance);
export const withoutInstances = (set) => (hasInstance(set) ? nameSet(set.filter((name) => !isInstance(name))) : set);
// Does every face of a body carry only INSTANCE_ONLY names, or none (a pattern's or a Mirror's copy)? Then each view but the public
// one is empty.
export const onlyInstances = (sets) => sets.every((set) => !set || set.every(isInstance));
// A body's face name sets as version 22 gave them, or null where they are this version's (no face has an INSTANCE_ONLY name).
export const mainSets = (sets) => (sets?.some(hasInstance) ? sets.map(withoutInstances) : null);
// Which mark a name a step builds from faces `sets` (a side, a wall, a rim) takes: none where every one has a name the version
// before the face edits gave (it named the new face too), JOINED_ONLY where every one has a name version 22 gave, else INSTANCE_ONLY.
// -> 'given' | 'joined' | 'instance'
export const derivedView = (sets) => (sets.every((set) => publicNames(withoutJoined(set))) ? 'given' : sets.every((set) => publicNames(withoutInstances(set))) ? 'joined' : 'instance');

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
// A name version 22 gave loses its copy prefix (it has one at most), as there; a name it did not give (INSTANCE_ONLY) keeps its copy
// and instance prefixes, so the sides, walls and rims beside two copies of one face in one body are named apart (`f9:beside:p1#1,0:
// b2:+u`, `f9:beside:p1#2,0:b2:+u`). Role prefixes come off either way, so a face pushed again and again keeps names of one length.
const rootOf = (name) => {
  const instance = isInstance(name);
  let root = unmarked(name), last;
  do { last = root; root = (instance ? root : withoutCopyPrefix(root)).replace(BESIDE, '').replace(SHELL, '').replace(FACE_EDIT, ''); } while (root !== last);
  return root;
};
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
  // A JOINED_ONLY name chooses no root while the face has another name (that version chose among those); an INSTANCE_ONLY name none
  // while the face has a name version 22 gave.
  const usable = (name) => !name.endsWith(EARLIER_ONLY);
  const own = set?.some((name) => !isJoined(name) && usable(name)) ? set.filter((name) => !isJoined(name))
    : set?.some((name) => !isInstance(name) && usable(name)) ? set.filter((name) => !isInstance(name)) : set;
  // (Roots from the names with their marks: rootOf keeps a copy's prefixes on a name version 22 did not give.)
  const roots = nameSet((own ?? []).filter((name) => !name.endsWith(EARLIER_ONLY)).map(rootOf));
  if (!roots) return null;
  // A root's step: the step that made the face its prefixes copy.
  const stepOf = (root) => { const bare = withoutPrefixes(root); return bare.slice(0, bare.indexOf(':') < 0 ? bare.length : bare.indexOf(':')); };
  const order = (root) => { const at = rank(stepOf(root)); return Number.isInteger(at) ? at : Infinity; };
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
  // left the side unnamed: the side's name is this version's alone (the prior view, above); beside a face version 22 left unnamed
  // (a copy's), version 22's too.
  const mark = { given: NEW_ONLY, joined: JOINED, instance: INSTANCE }[derivedView([set])];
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
// A pattern's or a Mirror's copy's names are among them (those versions left a copy unnamed).
const isRoleName = (name) => BESIDE.test(name) || SHELL.test(name) || FACE_EDIT.test(name) || isInstanceName(name);
const isNewName = (name) => isCopyName(name) || isRoleName(name);
// One face name as those versions gave it: its copy prefix taken off; null for a side, Shell or face edit name, a pattern's or a
// Mirror's copy's, or a name still under a copy prefix (a copy of a copy of an instance: they gave none of these). The one clean-up of
// a name compared with a plain stored name: byName compares through it (earlierPair), and lookupOf indexes the edges by it.
const earlierName = (name) => { const plain = withoutCopyPrefix(name); return isRoleName(plain) || isCopyName(plain) ? null : plain; };
// A face's names as those versions gave them (null: the face had none).
const earlier = (set) => nameSet(set.map(earlierName).filter(Boolean));
// A face name as it is and as earlierName gives it (where it gives one): the names a stored face name is compared by (facesNamed,
// lookupOf).
const comparedNames = (value) => { const plain = earlierName(value); return plain ? [value, plain] : [value]; };
const earlierPair = (pair) => { const [a, b] = pair.map(earlier); return a && b ? edgePair(a, b) : null; };
// A face's names as its edges are named by (edgeNames): its side names left out when it has a name of its own.
// (A side's name under any number of copy and instance prefixes is a side's name: a copy's face is named as its source's is.)
const edgeFaceNames = (set) => { if (!set) return null; const own = set.filter((name) => !BESIDE.test(withoutPrefixes(name))); return own.length ? own : set; };
// An edge name pair with no such name in it: what every edge name stored by those versions is, and what a pick on faces that are
// neither a copy's nor a side's stores. Such a stored name is resolved as those versions resolved it (resolveEdge).
const plainPair = (pair) => !pair.some((set) => set.some(isNewName));
// The pair of face sets a stored edge name `name` is compared by.
const storedPair = (name) => edgePair(name.faces[0], name.faces[1]);
// How an edge's name with face sets `faces` compares with stored pair `wanted` (`plain`: plainPair(wanted)). A plain stored name (no
// copy or side name in it: every name stored by versions before them) is compared with the names as those versions gave them (copy
// prefixes off, face Extrude side names left out: earlierPair), any other with the names as they are. -> 'exact' (resolveEdge's
// first rule by name: byName, exactlyNamed), 'meeting' (the pairs meet), or null.
function pairMatch(faces, wanted, plain) {
  const seen = plain ? earlierPair(faces) : faces;
  if (!seen) return null;
  return samePair(seen, wanted) ? 'exact' : meetingPair(seen, wanted) ? 'meeting' : null;
}

// The names of one face as stored: sorted, without repeats, or null when it has none.
export function nameSet(names) {
  const list = [...new Set(names ?? [])].filter((name) => typeof name === 'string' && name).sort();
  return list.length ? list : null;
}

// The faces of a body that a lookup of stored edge names `names` (resolveEdge by name) depends on: every face with a name (in any of
// its views: marks off) that is one of the stored names' face names, or is one of them as the versions before copy and role names gave
// it (earlierName), either way round. resolveEdge by name visits only the edges whose name shares a face name with the stored one
// (directly or as earlierName gives it: lookupOf), and each of those has a face among these; the stored order of every edge it visits
// is counted among the edges of its group (viewEdgeNames: the same pair, or the same pair as earlierPair gives it), each of which has a
// face among these too. So the edges with a face among these, named and resolved on their own (in the body's edge order), give the
// same edge as all of the body's edges do (tests/reference-names-subset.test.js). `sets`: the body's face name sets by face index,
// with the kernel's marks. -> a Set of face indices.
export function facesNamed(sets, names) {
  const wanted = wantedNames(names.flatMap((name) => name?.faces ?? []));
  const out = new Set();
  (sets ?? []).forEach((set, index) => { if (namesMeet(set, wanted)) out.add(index); });
  return out;
}
// The face names of `lists` (name sets) and those names as earlier versions gave them (earlierName): what facesNamed compares with.
const wantedNames = (lists) => {
  const wanted = new Set();
  for (const set of lists) for (const value of set) for (const key of comparedNames(value)) wanted.add(key);
  return wanted;
};
// Does a face's name set (with the kernel's marks) hold a name of `wanted`, as it is or as earlierName gives it (marks off)?
const namesMeet = (set, wanted) => Boolean(set?.some((raw) => comparedNames(unmarked(raw)).some((key) => wanted.has(key))));
// The two sets of faces an edge carrying exactly the stored name `name` lies between (its first face set's faces, its second's, as
// facesNamed reads them): every edge resolveEdge by name finds by its exact name, and every edge its stored order is counted among,
// has one face in each (an edge of exactly the name, or of its group, has faces whose names are the stored ones, as they are or as
// earlierName gives them). -> [Set, Set] of face indices.
export function facePairsNamed(sets, name) {
  return name.faces.map((set) => {
    const wanted = wantedNames([set]);
    const out = new Set();
    (sets ?? []).forEach((faces, index) => { if (namesMeet(faces, wanted)) out.add(index); });
    return out;
  });
}
// Is edge name `candidate` (an edge's name, as edgeNamesWithPrior gives it) exactly the stored name `name` (resolveEdge's first rule
// by name: its two face sets, compared as earlier versions gave them for a plain stored name)?
export function exactlyNamed(name, candidate) {
  if (!candidate) return false;
  const wanted = storedPair(name);
  return pairMatch(candidate.faces, wanted, plainPair(wanted)) === 'exact';
}

// Which edge a stored edge name `name` means, by its name alone (resolveEdge without coordinates: its exact name, its stored order
// among edges of the same names, or the one edge whose names meet it; never the clearly nearest of several), read from parts of a
// body's edges rather than all of them (a Move's, an Align's or a construction step's reference, reference-names-kernel.js).
// `sets`: the body's face name sets (with marks); `also`: the other names the same reference stores (a vertex's `meets`), whose
// faces the parts may hold too; `partOf(only)`: the body's edges `only` asks for, named: { items: [{ m, faces }] (in the body's
// edge order), names, prior, main (edgeNamesWithPrior of the items), resolver? }. `only`: { pairs: [[Set, Set]] } (the edges between
// the faces of a name's two face sets: facePairsNamed), then, where that finds no edge of exactly the name, { faces: Set } (every
// edge of the faces of the names: facesNamed). Each part holds every edge the lookup by name depends on, so the edge found is the
// one a lookup over all of the body's edges finds (tests/reference-names-subset.test.js).
// A name stored with its order among `of` edges of the same names, where another count of edges carries those names now (one of them
// gone, or one more split off), is guarded as a face's is (face-names.js faceCandidates): of the edges of exactly the name, only the
// one `exactly(part, at)` says is still exactly where the reference stored it is taken, never whichever the order now gives (without
// `exactly`, none).
// -> { part, at (the edge's position in part.items) }, null (not found), or { named: false } where the body's faces have no name in
// the view the stored name is read against (namedInView).
export function edgeByName(name, sets, partOf, also = [], exactly = null) {
  if (!namedInView(sets, name)) return { named: false };
  const names = [name, ...also.filter(Boolean)];
  const stages = [{ pairs: names.map((item) => facePairsNamed(sets, item)) }, { faces: facesNamed(sets, names) }];
  for (const only of stages) {
    const part = partOf(only);
    if (only.pairs && name.of !== undefined) {
      // (Every edge of exactly the name is in the first part.)
      const list = viewOf(name, part.names, part.prior, part.main);
      const exact = part.items.map((_, at) => at).filter((at) => exactlyNamed(name, list[at]));
      if (exact.length && exact.length !== name.of) {
        const kept = exactly ? exact.filter((at) => exactly(part, at)) : [];
        return kept.length === 1 ? { part, at: kept[0] } : null;
      }
    }
    const match = resolveEdge({ a: NOWHERE, m: NOWHERE, b: NOWHERE, name }, part.items, part.names, () => false, { prior: part.prior, main: part.main, resolver: part.resolver ?? null });
    const byName = match?.by === 'name';
    // The first part settles it only where it finds the edge by its exact name (or its order among those): the edges whose names only
    // meet the stored one, and the order of every edge of the name, are all in the second.
    if (only.pairs && !(byName && exactlyNamed(name, viewOf(name, part.names, part.prior, part.main)[match.index]))) continue;
    return byName ? { part, at: match.index } : null;
  }
  return null;
}
const NOWHERE = [NaN, NaN, NaN];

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
// The names version 22 gave them (edgeNames of its sets, mainSets) come in the same pass, as `main`: the earlier view's names are the
// same in all three (an INSTANCE_ONLY name is of the public view alone). -> { names, prior, main } (prior, main null where they are
// `names`; main is null wherever prior is).
export function edgeNamesWithPrior(edges, sets) {
  if (!sets) return { names: edges.map(() => null), prior: null, main: null };
  if (!sets.some(hasMarks)) return { names: viewEdgeNames(edges, sets), prior: null, main: null };
  // A copy's names alone (every name INSTANCE_ONLY: a pattern's or a Mirror's copy): the earlier views have none, so only the names as
  // they are need working out (one pass where four would give the same).
  if (onlyInstances(sets)) { const none = edges.map(() => null); return { names: viewEdgeNames(edges, sets.map(publicNames)), prior: none, main: none }; }
  const then = viewEdgeNames(edges, sets.map(earlierNames));
  const now = viewEdgeNames(edges, sets.map(publicNames));
  const names = then.map((name, index) => name ?? now[index]);
  const given = priorSets(sets);
  if (!given) return { names, prior: null, main: null };
  const shown = viewEdgeNames(edges, given.map(publicNames));
  const prior = then.map((name, index) => name ?? shown[index]);
  const kept = mainSets(sets);
  if (!kept) return { names, prior, main: null };
  const seen = viewEdgeNames(edges, kept.map(publicNames));
  return { names, prior, main: then.map((name, index) => name ?? seen[index]) };
}
// The names version 22 gave a body's roundable edges (edgeNames of its sets), or null where they are this version's (no face has an
// INSTANCE_ONLY name). A list parallel to `edges`, as edgeNames.
export function mainEdgeNames(edges, sets) {
  const kept = mainSets(sets);
  return kept ? edgeNames(edges, kept) : null;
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
  if (name.full !== undefined && name.full !== true && name.full !== INSTANCE_VIEW) return false;
  return Object.keys(name).every((key) => ['faces', 'index', 'of', 'axis', 'full'].includes(key));
}

// Which of `candidates` (the body's roundable edges: [{ a, m, b }]) a stored edge reference `ref` ({ a, m, b, name? }) is.
// `names`: the candidates' names (edgeNames), or null when the body's faces are not named. `prior`: the names the version before the
// face edits (the release) gave them (priorEdgeNames), or null where they are `names`. `matches(candidate, ref)`: today's exact
// coordinate test (round.js edgeMatches). -> { index, by } or null. `by` says how it was found: 'name' (its two face names, with the
// stored order among edges of the same names), 'name-near' (several edges carry matching names and one is clearly the nearest to
// where the reference was), 'coordinates' (today's exact match of its ends and midpoint). Null: the edge no longer exists (or cannot
// be told apart from another), which the caller reports as before.
//
// The stored name says which names it is matched against (docs/TOPOLOGY_NAMING.md): one marked `full` (stored here, against all of
// an edge's names where they differ from the release's) against `names`; any other (the release's, or stored here where the names
// are the release's) against `prior`, which is the release's own resolution on the names it gives. Each by the same rules, and only
// those; then the coordinates.
// `options` (each optional):
//   prior:    the names the release gives them (priorEdgeNames), or null where they are `names`;
//   main:     the names version 22 gives them (mainEdgeNames), or null where they are `names`: a name marked `full: true` is matched
//             against these, one marked `full: 23` against `names` (viewOf);
//   resolver: edgeResolver of the same records, whose names are indexed by face name, so that only the edges sharing a name with the
//             stored one are looked at (the same result as looking at every edge: the others can neither match nor meet it).
export function resolveEdge(ref, candidates, names, matches, { prior = null, main = null, resolver = null } = {}) {
  if (!ref?.name || !names) return coordinatesOf(ref, candidates, matches);
  const list = viewOf(ref.name, names, prior, main);
  return byName(ref, candidates, list, matches, resolver ? lookupOf(resolver, list) : null) ?? coordinatesOf(ref, candidates, matches);
}
// ---- A body's edge records, as every picker reads them ------------------------------------------------------------------------
// The names of a body's edges as kernel.js meshBodies puts them on the mesh's edge records and drawing-kernel.js on a view's model
// table: `name`, what a pick on the edge stores (edgeNames, marked `full` where the release names the edge otherwise and `full: 23`
// where version 22 does: storedEdgeNames), `priorName`, the release's name for it (null: it gives none), and `mainName`, version 22's
// name for it (null: none), each only where it differs. On a copy whose every name is version 23's (onlyInstances: a Bodies
// pattern's or a Mirror's New Body copy), neither earlier view names any edge: every name is marked `full: 23` and the records carry
// neither `priorName` nor `mainName` (a name stored against those views holds no copy's name, so it matches none of a copy's names
// either way; a many-instance pattern's records stay light). `edges`: [{ m, faces }] (face indices of the body), `sets`: the body's
// face name sets by face index with the kernel's marks (null: no names).
// -> a list parallel to `edges` of { name?, priorName?, mainName? } (names may be shared between items: copy them per record).
// (One of the four places a drawing view's model table and its references depend on the naming scheme: edgeRecordNames,
// face-names.js faceRecordNames, edgeResolver with resolveEdgeIn, face-names.js faceRecordIndex. A change to how names are read or
// stored extends these, and the drawing code follows.)
export function edgeRecordNames(edges, sets) {
  if (!sets) return edges.map(() => ({}));
  const copied = onlyInstances(sets);
  const { names, prior, main } = edgeNamesWithPrior(edges, sets);
  const stored = copied ? names.map((name) => name && { ...name, full: INSTANCE_VIEW }) : storedEdgeNames(names, prior, main);
  const differs = (list, index) => Boolean(list) && !copied && !sameEdgeName(list[index] ?? null, names[index] ?? null);
  return names.map((name, index) => ({
    ...(stored[index] ? { name: stored[index] } : {}),
    ...(differs(prior, index) ? { priorName: prior[index] ?? null } : {}),
    ...(differs(main, index) ? { mainName: main[index] ?? null } : {}),
  }));
}
// A body's edge records ({ a, m, b, name?, priorName?, mainName? }: the mesh's, or a view's model table) made ready to resolve stored
// names on (resolveEdgeIn): the three lists a stored name may be matched against, which its mark chooses (viewOf: all of the edges'
// names, a record's `name`, for `full: 23`; version 22's, a record's `mainName` where it has one, for `full: true`; the release's, a
// record's `priorName` where it has one, for a name without the mark), each indexed by face name when first asked. Build it once per
// body's records and resolve every reference on it: a resolution then costs the edges that share a name with the stored one, not
// every edge of the body.
// (One of the four places a drawing view's model table and its references depend on the naming scheme: edgeRecordNames,
// face-names.js faceRecordNames, edgeResolver with resolveEdgeIn, face-names.js faceRecordIndex. A change to how names are read or
// stored extends these, and the drawing code follows.)
export function edgeResolver(records) {
  const names = records.map((record) => record.name ?? null);
  const view = (key) => (records.some((record) => record[key] !== undefined) ? records.map((record, index) => (record[key] !== undefined ? record[key] : names[index])) : null);
  return { records, names, prior: view('priorName'), main: view('mainName'), lookups: new Map() };
}
// Which edge of the resolver's records a stored edge reference `ref` ({ a, m, b, name? }) is: resolveEdge on them.
export const resolveEdgeIn = (ref, resolver, matches) => resolveEdge(ref, resolver.records, resolver.names, matches, { prior: resolver.prior, main: resolver.main, resolver });
// One list of edge names indexed by each face name in it, as it is and as a plain stored name is compared with it (earlierName, the
// clean-up byName compares through), built once per list. The names are kept whole, with every copy and instance prefix they have
// (a nested copy's `m1#1:p1#1,0:b2:+n` is a key of its own): a stored name that is not plain is compared with them as they are.
function lookupOf(resolver, list) {
  let lookup = resolver.lookups.get(list);
  if (lookup) return lookup;
  lookup = new Map();
  list.forEach((name, index) => {
    if (!name) return;
    for (const set of name.faces) for (const value of set) for (const key of comparedNames(value)) {
      const indices = lookup.get(key) ?? lookup.set(key, []).get(key);
      if (indices.at(-1) !== index) indices.push(index);
    }
  });
  resolver.lookups.set(list, lookup);
  return lookup;
}
// The value of the `full` mark of a name stored against all of the names where they differ from version 22's.
export const INSTANCE_VIEW = 23;
// Which list of names a stored name is matched against: all of them (`full: 23`), version 22's (`full: true`), or the release's.
export const viewOf = (name, names, prior, main) => (name.full === INSTANCE_VIEW ? names : name.full ? main ?? names : prior ?? names);
// Does a body with face name sets `sets` name any face in the view a stored edge name `name` is read against (viewOf over the lists
// edgeNamesWithPrior gives: every view holds the earlier view's names; then `full: 23` the public names, `full: true` version 22's,
// a name without the mark the release's)? Read from the faces alone, without the body's edges.
export function namedInView(sets, name) {
  if (!sets?.some(Boolean)) return false;
  if (!sets.some(hasMarks)) return true;
  if (onlyInstances(sets)) return name.full === INSTANCE_VIEW && sets.some((set) => Boolean(publicNames(set)));
  if (sets.some((set) => Boolean(earlierNames(set)))) return true;
  const given = priorSets(sets);
  const kept = given ? mainSets(sets) : null;
  const view = name.full === INSTANCE_VIEW ? sets : name.full ? kept ?? sets : given ?? sets;
  return view.some((set) => Boolean(publicNames(set)));
}
// The names a pick on each of a body's roundable edges stores: its name (edgeNames), marked `full` where the release gives the edge
// another name or none (`prior`, priorEdgeNames, null where nothing differs), so it is matched against all of the names; where they
// are the same, the release's name as the release stores it, unmarked. -> a list parallel to `names`.
// Where they also differ from those version 22 gives (`main`, mainEdgeNames, null where nothing differs), marked `full: 23` instead.
export function storedEdgeNames(names, prior, main = null) {
  if (!prior) return names;
  return names.map((name, index) => {
    if (!name) return name;
    if (main && !sameEdgeName(main[index] ?? null, name)) return { ...name, full: INSTANCE_VIEW };
    return !sameEdgeName(prior[index] ?? null, name) ? { ...name, full: true } : name;
  });
}
// The rules by name over one list of edge names: -> { index, by }, or null when the name decides nothing and the coordinates do.
function byName(ref, candidates, names, matches, lookup = null) {
  const wanted = storedPair(ref.name);
  // A plain stored name is compared with the candidates' names as earlier versions gave them (pairMatch), so a round saved then is
  // found among the same edges, by the same stored order, as it was then; any other name with the names as they are.
  const plain = plainPair(wanted);
  const exact = [], meeting = [];
  const visit = (index) => {
    const name = names[index];
    if (!name) return;
    const match = pairMatch(name.faces, wanted, plain);
    if (match === 'exact') exact.push(index);
    else if (match === 'meeting') meeting.push(index);
  };
  if (lookup) {
    // Only the edges that share a face name with the stored one (in index order, as the full walk visits them).
    const shared = new Set();
    for (const set of wanted) for (const value of set) for (const index of lookup.get(value) ?? []) shared.add(index);
    [...shared].sort((x, y) => x - y).forEach(visit);
  } else names.forEach((_, index) => visit(index));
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
  return null;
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
// reference that resolves on `records` (the edge records of its body: their `name`, what a pick stores, and `priorName`, the
// release's name where it differs, and `mainName`, version 22's name where it differs) takes the edge's current ends, midpoint,
// handle direction and name. A reference that does not resolve is kept as it is (the kernel then reports it). `matches`: as in
// resolveEdge. Pure.
export function refreshEdgeRefs(refs, records, matches) {
  if (!records?.length) return refs;
  // All of the edges' names (a record's `name`; its `full` mark is not compared), and the names the release gives them where a record
  // says they differ (kernel.js meshBodies), and version 22's names where they differ, so a stored name is matched as the kernel
  // matches it (edgeResolver).
  const resolver = edgeResolver(records);
  return refs.map((ref) => {
    const found = ref.name ? resolveEdgeIn(ref, resolver, matches) : null;
    if (!found) return ref;
    const record = records[found.index];
    // Where it was stored, under the name a pick on it stores or the release's name for it: the reference itself (nothing moved).
    // Otherwise it takes the edge's place and the name a pick on it stores (marked where it is not the release's), so a reference
    // found by its coordinates, or by the release's names, is found by all of the names from then on.
    const same = (p, q) => p.length === q.length && p.every((value, axis) => value === q[axis]);
    const named = (value) => Boolean(value) && JSON.stringify(ref.name) === JSON.stringify(value);
    // (Version 22's name, stored by it marked `full`: `mainName` with the mark.)
    if (same(ref.a, record.a) && same(ref.m, record.m) && same(ref.b, record.b) && (!record.name || named(record.name) || named(record.priorName) || (Boolean(record.mainName) && named({ ...record.mainName, full: true })))) return ref;
    return { ...ref, a: [...record.a], m: [...record.m], b: [...record.b], ...(record.d ? { d: [...record.d] } : {}), ...(record.name ? { name: structuredClone(record.name) } : {}) };
  });
}
