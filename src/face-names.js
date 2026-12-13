// Persistent face names on face references (docs/TOPOLOGY_NAMING.md, stage 2), the pure part: no OpenCascade, no DOM.
//
// A face reference that was picked on a named face keeps that face's name beside what it stored before:
//   name: { faces: [names of the face], index?, of?, axis?, body? }
// `faces` is the face's name set (topology-names.js nameSet). `index` / `of` / `axis` are there only when several faces of the body
// carried the same set when it was picked (a face cut in two keeps its name on both pieces): it was the `index`-th of those `of`
// faces ordered along world axis `axis` (by their exact centres). `body` is stored where the reference does not name its body
// itself (a sketch placement, a construction plane's support). `full: true` marks a name stored against all of the face's names where
// they differ from the names the release (the version before the face edits) gives it (storedFaceNames); a name without it is the
// release's, and is matched as the release matches it (faceCandidates). `full: 23` marks a name stored against all of the face's names
// where they differ from those version 22 gives it (a pattern's or a Mirror's copy's names); `full: true` is then matched against
// version 22's names.
//
// The references that carry one (namedReferences below):
//   - a placement on a face (sketches and primitives): `placement: { face | frame, name }`;
//   - a construction plane's plane slots (support, Midplane's a and b): `faceNames: { [slot]: name }` beside the slot references,
//     whose shapes construction.js keeps strict;
//   - a face Extrude's faces: `faceRef: { index, center, name, bounds }` (and each extra face's; `bounds`, the box the face
//     covered, tells the pieces of that face, split since, from other faces of the same name);
//   - a face object reference (extrude-options.js faceObject: Extrude From / To Object faces, a Hole's face and To object, a
//     Mirror's plane):
//     `{ kind: 'face', body, index, center, planar, source?, name }`;
//   - a Shell's removed faces (shell.js shellFaceReference): `faces[i]: { index, center, plane?, source?, name }`;
//   - a Thread's cylindrical faces (thread.js): `faces[i]: { body, center, name }`;
//   - a face edit's faces (face-edit.js, Press Pull): `faceRef: { index, center, name, bounds? }` and each extra face's;
//   - a pattern's axis and direction references picked on a body (pattern.js, axis-pick.js patternAxisReference): a face's axis
//     `{ body, face: { center, index, n, axis, name } }` and an edge's line `{ body, edge: { a, m, b, index, n, axis, name } }`, the
//     name of the face or of the edge (an edge name, topology-names.js) beside the guarded index, count and line;
//   - the face-level Modify steps' faces (face-ops.js: Offset Face, Delete Face, Draft, Replace Face, Move Face, Split Face):
//     `faces[i]: { index, center, plane?, source?, name }` (a Move Face of several bodies: `bodyFaces[g].faces[i]`), a Replace Face or
//     Split Face face tool `tool: { kind: 'face', body, index, center, source?, name }`, and a Draft's pull direction picked on a
//     face, `pullName` (with `body`) beside `pull: { frame }`;
//   - a Move's and an Align's references picked on a body (move-refs.js): `name` beside the guarded index, count and `at` (an edge
//     name on an edge, a vertex with `meets`, an edge's midpoint or a circle's centre; a face name without `body` on a face);
//   - a construction plane's, axis's or point's fixed snapshots of a body's edge, vertex or curved face: `refNames: { [slot]: { body,
//     name, meets? } }` beside the strict slot references; an axis's or point's plane slots picked on a face (and the face of a point
//     on a face): `refNames: { [slot]: { body, name } }` (an axis's or point's `faceNames`, written as the version before wrote it, is
//     not read).
//
// The kernel finds the named face on the bodies the step sees (face-names-kernel.js). When it is found and it is no longer where the
// reference's stored values say (its plane, or its index and centre), the step's stored values are brought up to date with the face
// as it is now (the patches below) before the step is built, so every later step and the interface resolve the step exactly as
// before from its stored values, which stay true. A reference whose name is not found is left as it is: today's guard (the stored
// plane, the primitive face, the index and centre) then decides as it always did, and a face that was really removed still gives the
// repairable error.
import { frameOf, isValidPlane, planeFromNormal, samePlane } from './frames.js';
import { INSTANCE_VIEW, earlierNames, hasMarks, mainSets, onlyInstances, priorSets, publicNames, validEdgeName } from './topology-names.js';

const isId = (value) => typeof value === 'string' && value.length > 0;
const FACE_OPS_WITH_FACES = new Set(['offset-face', 'delete-face', 'draft', 'replace-face', 'move-face', 'split-face']);
const isNameSet = (value) => Array.isArray(value) && value.length > 0 && value.every((item) => typeof item === 'string' && item.length > 0 && item.length <= 200);
const isVector = (value) => Array.isArray(value) && value.length === 3 && value.every(Number.isFinite);
const sameSet = (x, y) => x.length === y.length && x.every((value, index) => value === y[index]);
const sorted = (names) => [...new Set(names)].sort();

// A stored face name, checked. `body`: whether it must name its body (true), must not (false), or may (undefined).
export function validFaceName(name, { body } = {}) {
  if (!name || typeof name !== 'object' || Array.isArray(name)) return false;
  if (!isNameSet(name.faces) || !sameSet(name.faces, sorted(name.faces))) return false;
  if (body === true && !isId(name.body)) return false;
  if (body === false && name.body !== undefined) return false;
  if (name.body !== undefined && !isId(name.body)) return false;
  const ordinal = ['index', 'of', 'axis'].filter((key) => name[key] !== undefined);
  if (ordinal.length && ordinal.length !== 3) return false;
  if (ordinal.length && !(Number.isInteger(name.of) && name.of >= 2 && Number.isInteger(name.index) && name.index >= 0 && name.index < name.of && [0, 1, 2].includes(name.axis))) return false;
  if (name.full !== undefined && name.full !== true && name.full !== INSTANCE_VIEW) return false;
  return Object.keys(name).every((key) => ['faces', 'index', 'of', 'axis', 'body', 'full'].includes(key));
}
// The name a reference stores for a face record of the mesh (the record's `name`), with `body` where the reference does not name
// its body itself; undefined for an unnamed face.
// Two face name records (or nulls) the same: the same names and the same order among faces of them.
export const sameFaceName = (x, y) => x === y || (Boolean(x) && Boolean(y) && x.index === y.index && x.of === y.of && x.axis === y.axis && x.faces.length === y.faces.length && x.faces.every((name, at) => name === y.faces[at]));
export const storedFaceName = (name, body = undefined) => (name ? { faces: [...name.faces], ...(name.of ? { index: name.index, of: name.of, axis: name.axis } : {}), ...(body ? { body } : {}), ...(name.full ? { full: name.full } : {}) } : undefined);
export function checkFaceName(name, what = 'face', options = {}) {
  if (name !== undefined && !validFaceName(name, options)) throw new Error(`The ${what} name is not valid.`);
}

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
const along = (items, axis) => [...items].sort((x, y) => x.c[axis] - y.c[axis] || x.c[(axis + 1) % 3] - y.c[(axis + 1) % 3] || x.c[(axis + 2) % 3] - y.c[(axis + 2) % 3]);

// The names of a body's face records. `records`: [{ index (in the body's exact face list), center }], `faceSets`: the body's face
// name sets by face index (null entries for unnamed faces). -> a list parallel to `records` of `{ faces, index?, of?, axis? }` or null.
export function faceNameRecords(records, faceSets) {
  if (!faceSets) return records.map(() => null);
  const sets = records.map((record) => (Number.isInteger(record.index) ? faceSets[record.index] ?? null : null));
  const groups = new Map();
  sets.forEach((set, at) => { if (set && isVector(records[at].center)) { const key = set.join('\u0000'); (groups.get(key) ?? groups.set(key, []).get(key)).push(at); } });
  const out = sets.map((set) => (set ? { faces: [...set] } : null));
  for (const members of groups.values()) {
    if (members.length < 2) continue;
    const items = members.map((at) => ({ at, c: records[at].center }));
    const axis = spreadAxis(items.map((item) => item.c));
    along(items, axis).forEach((item, position) => Object.assign(out[item.at], { index: position, of: members.length, axis }));
  }
  return out;
}

// A body's face name sets indexed by name, built once per body shape (face-names-kernel.js keeps one per shape) so that a lookup
// does not walk every face. `sets`: the body's face name sets by face index (null entries for unnamed faces), as the kernel keeps
// them: where they carry marks (topology-names.js, "Two views"), `sets` are their public view and `earlier` the earlier view of the
// faces where it differs, so a name stored by the version before (a face of a shelled body, a side it named otherwise) is still
// found on its face. Where a face has names this version alone gives (JOINED_ONLY), `prior` is the index of the names the version
// before the face edits gave (topology-names.js priorSets), which faceCandidates also asks; where a face has names version 22 did not
// give (INSTANCE_ONLY: a pattern's or a Mirror's copy's), `main` is the index of the names version 22 gave (mainSets).
export function faceNameIndex(sets) {
  const given = priorSets(sets), kept = mainSets(sets);
  return { ...nameIndex(sets), ...(given ? { prior: nameIndex(given) } : {}), ...(kept ? { main: nameIndex(kept) } : {}) };
}
function nameIndex(sets) {
  const marked = sets.some(hasMarks);
  const shown = marked ? sets.map(publicNames) : sets;
  const earlier = marked ? sets.map((set, index) => { const then = earlierNames(set); return then && !(shown[index] && sameSet(then, shown[index])) ? then : null; }) : null;
  const byName = new Map();
  const add = (set, index) => { for (const name of set ?? []) { const list = byName.get(name) ?? byName.set(name, []).get(name); if (!list.includes(index)) list.push(index); } };
  shown.forEach(add);
  earlier?.forEach(add);
  return { sets: shown, earlier, byName };
}

// Which faces of a body a stored name may be. `index`: the body's faceNameIndex (or its face name sets); `centreOf(index)`: a face's
// exact centre (asked only to order faces of the same names). -> { faces: [face indices], exact, guarded? } or null (no face has the
// name).
//   1. The faces whose name set is the stored one. When the name was stored with its order among `of` faces of the same names: as
//      many faces now give the stored one of them in order along the stored axis; another count (one of them removed, or one more
//      split off) gives them all with `guarded`: the caller then takes one only where today's geometric guard finds it (its exact
//      centre where it was stored), never whichever is left. Without an order: all of them (one, or the pieces of a face split since,
//      which the caller tells apart by the reference's stored point, or sees are one plane).
//   2. Else the faces whose names meet the stored ones (a merged face split again, or two faces merged since), `guarded` as above
//      when the name was stored with an order.
// Where the body has names the version before the face edits (the release) did not give (`prior` in the index), the stored name says
// which names it is matched against: one marked `full` against all of each face's names, any other against the names the release
// gives (the release's own matching of a name it stored). Where the body has names version 22 did not give (`main` in the index), one
// marked `full: true` is matched against the names version 22 gives (its own matching of a name it stored), one marked `full: 23`
// against all of them. Each by these rules alone.
export function faceCandidates(name, index, centreOf) {
  if (!name || !index) return null;
  const built = Array.isArray(index) ? faceNameIndex(index) : index;
  // A marked name was made from the face records' names, which are the public view alone (faceNameRecords): it is matched against
  // those only, never against a face's earlier view (kept for names stored before the Shell and Thread names, which are unmarked).
  if (name.full === INSTANCE_VIEW) return candidatesIn(name, { ...built, earlier: null }, centreOf);
  if (name.full) { const view = built.main ?? built; return candidatesIn(name, { ...view, earlier: null }, centreOf); }
  return candidatesIn(name, built.prior ?? built, centreOf);
}
// The names a pick on each of a body's face records stores: its name (faceNameRecords of the names as they are), marked `full` where
// the release gives the face another name or none (`given`: faceNameRecords of the names the release gives, null where nothing
// differs); where they are the same, the release's name as the release stores it, unmarked. Where they also differ from those version
// 22 gives (`kept`: faceNameRecords of those, null where nothing differs), marked `full: 23` instead. -> a list parallel to `names`.
export function storedFaceNames(names, given, kept = null) {
  if (!given || !names) return names;
  return names.map((name, at) => {
    if (!name) return name;
    if (kept && !sameFaceName(kept[at] ?? null, name)) return { ...name, full: INSTANCE_VIEW };
    return !sameFaceName(given[at] ?? null, name) ? { ...name, full: true } : name;
  });
}
// The names of a body's face records as kernel.js meshBodies puts them on the mesh's face records and drawing-kernel.js on a view's
// model table: `name`, what a pick on the face stores (faceNameRecords of its public names, marked `full` where the release gives the
// face another name or none and `full: 23` where version 22 does: storedFaceNames), `priorName`, the release's name for it, and
// `mainName`, version 22's (null: that version gives none), each only where it differs. On a copy whose every name is version 23's
// (onlyInstances: a Bodies pattern's or a Mirror's New Body copy), neither earlier view names any face: every name is marked `full: 23`
// and the records carry neither `priorName` nor `mainName` (a name stored against those views holds no copy's name, so it matches
// none of a copy's names either way; a many-instance pattern's records stay light).
// `records`: [{ index (in the body's face list), center }], `sets`: the body's face name sets by face index with the kernel's marks
// (null: no names). -> a list parallel to `records` of { name?, priorName?, mainName? }.
// (One of the four places a drawing view's model table and its references depend on the naming scheme: topology-names.js
// edgeRecordNames, faceRecordNames, topology-names.js edgeResolver with resolveEdgeIn, faceRecordIndex. A change to how names are read or
// stored extends these, and the drawing code follows.)
export function faceRecordNames(records, sets) {
  if (!sets) return records.map(() => ({}));
  const names = faceNameRecords(records, sets.map(publicNames));
  const copied = onlyInstances(sets);
  const given = copied ? null : priorSets(sets);
  const prior = given ? faceNameRecords(records, given.map(publicNames)) : null;
  const kept = given ? mainSets(sets) : null;
  const main = kept ? faceNameRecords(records, kept.map(publicNames)) : null;
  const stored = copied ? names.map((name) => name && { ...name, full: INSTANCE_VIEW }) : storedFaceNames(names, prior, main);
  const differs = (list, at) => Boolean(list) && !sameFaceName(list[at] ?? null, names[at] ?? null);
  return names.map((name, at) => ({
    ...(stored[at] ? { name: stored[at] } : {}),
    ...(differs(prior, at) ? { priorName: prior[at] ?? null } : {}),
    ...(differs(main, at) ? { mainName: main[at] ?? null } : {}),
  }));
}
// A body's face records ({ name?, priorName?, mainName? }, by face index: the mesh's, or a view's model table) as a name index for
// faceCandidates: the records' names; where a record has a `priorName`, the release's names as `prior`; where a record has a
// `mainName`, version 22's names as `main` (a record without one has the names it shows in that view). So a stored name is matched
// against the names its mark says, as every face reference is (faceCandidates: `full: 23` all of the names, `full: true` version 22's,
// none the release's), with faceNameIndex's three views. Built once per body. -> the index, or null (no names at all).
// (One of the four places a drawing view's model table and its references depend on the naming scheme: topology-names.js
// edgeRecordNames, faceRecordNames, topology-names.js edgeResolver with resolveEdgeIn, faceRecordIndex. A change to how names are read or
// stored extends these, and the drawing code follows.)
export function faceRecordIndex(records) {
  const shown = records.map((record) => record.name?.faces ?? null);
  const view = (key) => (records.some((record) => record[key] !== undefined) ? records.map((record, at) => (record[key] !== undefined ? record[key]?.faces ?? null : shown[at])) : null);
  const given = view('priorName'), kept = view('mainName');
  if (!shown.some(Boolean) && !given?.some(Boolean) && !kept?.some(Boolean)) return null;
  return { ...nameIndex(shown), ...(given ? { prior: nameIndex(given) } : {}), ...(kept ? { main: nameIndex(kept) } : {}) };
}
function candidatesIn(name, { sets, earlier, byName }, centreOf) {
  const touched = new Set();
  // (byName also holds the earlier view's names: without that view, only faces whose own names meet the stored ones.)
  const meets = (at) => Boolean(earlier) || Boolean(sets[at]?.some((value) => name.faces.includes(value)));
  for (const value of name.faces) for (const at of byName.get(value) ?? []) if (meets(at)) touched.add(at);
  const exact = [], meeting = [];
  const same = (at) => (sets[at] && sameSet(sets[at], name.faces)) || Boolean(earlier?.[at] && sameSet(earlier[at], name.faces));
  [...touched].sort((a, b) => a - b).forEach((at) => (same(at) ? exact : meeting).push(at));
  const ordered = name.of !== undefined;
  if (ordered && exact.length === name.of) {
    const sequence = along(exact.map((at) => ({ index: at, c: centreOf(at) })), name.axis);
    return { faces: [sequence[name.index].index], exact: true };
  }
  const faces = exact.length ? exact : meeting;
  if (!faces.length) return null;
  return { faces, exact: Boolean(exact.length), ...(ordered ? { guarded: true } : {}) };
}

// Of the candidate faces of a name on the reference's own body ([{ index, center, ... }]), the one the reference means, or null when
// it cannot be told (the caller then leaves the reference to today's guard, which gives the repairable error where the face is gone).
// `stored`: { index, center, point? } (index only on the reference's own body; `point`: where on the face it was placed, else its
// stored centre). `guarded`: from faceCandidates. `contains(candidate, point)`: whether the point (taken onto the face's plane) lies
// on that face.
//   - A face still exactly where it was stored (its index and exact centre) is the one.
//   - Guarded: only a face whose exact centre is the stored one.
//   - One candidate: that face (it moved or changed size with an earlier step).
//   - Several (the face was split since it was picked): only the piece on which the stored point lies; never the nearest.
export function pickCandidate(candidates, stored = {}, { guarded = false, contains = null } = {}) {
  const at = (item) => isVector(stored.center) && closeTo(item.center, stored.center);
  const exactly = candidates.filter((item) => item.index === stored.index && at(item));
  if (exactly.length === 1) return exactly[0];
  if (guarded) {
    const placed = candidates.filter(at);
    return placed.length === 1 ? placed[0] : null;
  }
  if (candidates.length === 1) return candidates[0];
  const point = isVector(stored.point) ? stored.point : stored.center;
  if (!isVector(point) || !contains) return null;
  const on = candidates.filter((item) => contains(item, point));
  return on.length === 1 ? on[0] : null;
}

// Does a step store a name marked `full` (an edge name or a face name of any reference: a round's edges, a placement's, a construction
// plane's, a face Extrude's, a face object's, a Shell's, a Thread's, a face edit's)? The release's validation refuses a stored name
// with a field it does not know, and with it the whole file, so such a file needs project version 22 (project.js). Every object of the
// step is looked at (a name is `{ faces: [...], ..., full: true }` wherever it is stored), except arrays of numbers and typed arrays,
// and a pattern's axis, direction and path references, whose names no released version reads or checks (pattern.js
// validatePatternReference ignores fields it does not know there): such a name needs no version of its own.
export const usesFullNames = (feature) => fullNamesVersion(feature) >= 22;
// The project version a step's marked names need: 23 for a name marked `full: 23` (version 22 refuses that value, as version 21
// refuses `full`), 22 for one marked `full: true`, else 0.
export function fullNamesVersion(feature) {
  let version = 0;
  const seen = (value, depth) => {
    if (!value || typeof value !== 'object' || depth > 12 || ArrayBuffer.isView(value)) return;
    if (Array.isArray(value)) { if (typeof value[0] !== 'number') value.forEach((item) => seen(item, depth + 1)); return; }
    if (Array.isArray(value.faces) && (value.full === true || value.full === INSTANCE_VIEW)) version = Math.max(version, value.full === true ? 22 : 23);
    for (const key in value) if (version < 23) seen(value[key], depth + 1);
  };
  if (feature?.type === 'pattern') {
    const { axis: _axis, directions, path: _path, ...rest } = feature;
    seen(rest, 0);
    seen(Array.isArray(directions) ? directions.map(({ reference: _reference, ...direction }) => direction) : directions, 1);
  } else seen(feature, 0);
  return version;
}

// ---- Planes --------------------------------------------------------------------------------------------------------------
// The plane a flat face lies in, canonical (frames.js): from its exact outward normal and a point of it (its centre).
export const facePlane = (normal, centre) => planeFromNormal(normal, centre);
// Two planes the same for a reference: the same facing, and offsets within 0.1 µm (or a ten-millionth of the offset, far away). A
// plane picked from the display mesh (single-precision vertices) and the same face's exact plane agree to far better than that; an
// upstream change a user makes moves a face by much more.
export const planesAgree = (a, b) => {
  if (!isValidPlane(a) || !isValidPlane(b)) return false;
  return samePlane(a, b, 1e-4 * Math.max(1, ...offsetsOf(a, b).map((offset) => offset / 1000)));
};
const offsetsOf = (...planes) => planes.map((plane) => {
  if (typeof plane === 'string') return 0;
  if (plane.origin) return Math.hypot(...plane.origin);
  return Math.abs(plane.offset ?? 0);
});
const closeTo = (p, q) => isVector(p) && isVector(q) && p.every((value, axis) => Math.abs(value - q[axis]) <= 1e-9 * Math.max(1, Math.abs(value), Math.abs(q[axis])));

// ---- The named references of a step ----------------------------------------------------------------------------------------
// Each named face reference of a (resolved or recipe) step, as
//   { kind: 'plane', body, name, ref }                    a plane reference: the kernel compares the face's plane with the plane `ref`
//                                                         resolves to (`slot`: the construction slot, or null for the placement)
//   { kind: 'face', body, name, stored: { index, center, point? }, flat?, position? }
//                                                         a face reference: compared with its stored index and centre (`flat`: the
//                                                         face must be flat, a face Extrude's, whose `position` in [step,
//                                                         ...extraFaces] it is; `point`: a Hole's placed point)
// and `patch(feature, found, resolved)` -> the step with this reference brought up to date with the found face
// (`found`: { body, index, center, plane }; `resolved`: a Map from each reference of the step found to its face, so a patch can see
// where the step's other references are now, not where they were stored).
//   { kind: 'line', entity: 'face' | 'edge', body, name, stored: { index, n, at: { point, dir }, center? | a?, m?, b? } }
//                                                         a pattern's axis or direction picked on a face's axis or an edge: the
//                                                         kernel finds the face (a face reference's rules) or the edge (a round's
//                                                         rules) and the line it gives now, `found`: { body, index, n, at, center? |
//                                                         a?, m?, b? }
//   { kind: 'item', form: 'move' | 'snapshot', entity: 'edge' | 'vertex' | 'face', body, name, meets?, stored }
//                                                         a Move's or an Align's reference on a body (`form: 'move'`, `stored`: the
//                                                         move-refs.js reference) or a construction step's fixed snapshot of a body's
//                                                         edge, vertex or curved face (`form: 'snapshot'`, `stored`: the slot
//                                                         reference): the kernel finds the edge (a round's rules, by name alone), the
//                                                         vertex (the end of the named edge that the `meets` edge shares) or the face
//                                                         (a face reference's rules) on the reference's own body, `found`: { fields }
//                                                         (the reference's index, count, `at` and end now) or { value } (the snapshot
//                                                         now)
export function namedReferences(feature) {
  if (!feature || typeof feature !== 'object') return [];
  const out = [];
  // A pattern's axis (Circular) and directions (Rectangular) picked on a body (axis-pick.js patternAxisReference): the face or edge
  // is found by its name on the reference's body, and the reference's guarded index, count and line (and the face's centre or the
  // edge's ends and midpoint, which an older app reads) brought up to date with it, so today's resolver (move-kernel.js
  // resolveRefGeometry) finds it from them. (A path's body edges store no name.)
  if (feature.type === 'pattern') {
    const paths = feature.kind === 'circular' ? [['axis']] : feature.kind === 'rectangular' && Array.isArray(feature.directions) ? feature.directions.map((_, at) => ['directions', at, 'reference']) : [];
    for (const path of paths) {
      const ref = path.reduce((value, key) => value?.[key], feature);
      if (!ref || typeof ref !== 'object' || typeof ref.body !== 'string') continue;
      const entity = ref.face ? 'face' : ref.edge ? 'edge' : null;
      const topology = ref.face ?? ref.edge;
      if (!entity || !topology?.name || !Number.isInteger(topology.index) || !Number.isInteger(topology.n) || !isVector(topology.axis?.point) || !isVector(topology.axis?.dir)) continue;
      out.push({ kind: 'line', entity, body: ref.body, name: topology.name,
        stored: { index: topology.index, n: topology.n, at: topology.axis, ...(entity === 'face' ? { center: topology.center } : { a: topology.a, m: topology.m, b: topology.b }) },
        patch: (step, found) => {
          const current = path.reduce((value, key) => value[key], step);
          const moved = { ...current[entity], index: found.index, n: found.n, axis: { point: [...found.at.point], dir: [...found.at.dir] },
            ...(entity === 'face' ? { center: [...found.center] } : { a: [...found.a], m: [...found.m], b: [...found.b] }) };
          return setPath(step, path, { ...current, body: found.body, [entity]: moved });
        } });
    }
  }
  // A Move's and an Align's references picked on a body (move-refs.js: Rotate's axis, Point to Point's and Point to Position's points,
  // Align's From and To): the edge (an edge, a vertex with the other edge that ends there, an edge's midpoint, a circle's centre) or
  // the face (a face's plane, centre or axis) is found by its name on the reference's own body, and the reference's index, count and
  // geometry `at` (and a vertex's end) brought up to date with it, so today's resolver (move-kernel.js resolveRefGeometry) finds it.
  if (feature.type === 'move') {
    for (const path of [['axis'], ['from'], ['to'], ['align', 'from'], ['align', 'to']]) {
      const ref = path.reduce((value, key) => value?.[key], feature);
      const entity = MOVE_ENTITIES[ref?.kind];
      if (!entity || !ref.name || typeof ref.body !== 'string' || !Number.isInteger(ref[entity === 'face' ? 'face' : 'edge']) || (entity === 'vertex' && !ref.meets)) continue;
      out.push({ kind: 'item', form: 'move', entity, body: ref.body, name: ref.name, ...(ref.meets ? { meets: ref.meets } : {}), stored: ref,
        patch: (step, found) => setPath(step, path, { ...path.reduce((value, key) => value[key], step), ...found.fields }) });
    }
  }
  // A construction plane's, axis's or point's references picked on a body that no primitive owns are fixed snapshots (construction.js:
  // a straight edge's `segment`, a vertex's `xyz`, a circular edge's `curve`, a curved face's `surface`); a pick on a named edge,
  // vertex or face stores its name beside them in `refNames: { [slot]: { body, name, meets? } }` (the slot references keep their
  // strict one-key shapes). Found by its name on that body, the snapshot is brought up to date with the item as it is now.
  if (CONSTRUCTION_TYPES.has(feature.type) && feature.refNames && typeof feature.refNames === 'object') {
    for (const [slot, entry] of Object.entries(feature.refNames)) {
      const path = slotPath(slot);
      const ref = path.reduce((value, key) => value?.[key], feature);
      const shape = snapshotOf(ref);
      if (!shape || !entry?.name || typeof entry.body !== 'string' || (shape.entity === 'vertex' && !entry.meets)) continue;
      out.push({ kind: 'item', form: 'snapshot', entity: shape.entity, body: entry.body, name: entry.name, ...(entry.meets ? { meets: entry.meets } : {}), stored: ref,
        patch: (step, found) => setPath(step, path, found.value) });
    }
  }
  // A construction axis's or point's plane slots picked on a face (Axis Through Two Planes, Axis Perpendicular to Face at Point, Point
  // Through Three Planes, Point at Edge and Plane) and the face of Axis Perpendicular at Point (`support: { plane, at }`): the face's
  // name is a `refNames` entry of the slot ({ body, name }), and the slot's plane is found and brought up to date as a plane's is. An
  // axis's or point's `faceNames` is never read: the version before these names wrote it for those slots without reading it (nor
  // bringing the planes up to date), so a file it saved keeps its planes where it stored them, as there.
  if ((feature.type === 'axis' || feature.type === 'point') && feature.refNames && typeof feature.refNames === 'object') {
    for (const [slot, entry] of Object.entries(feature.refNames)) {
      const held = feature[slot];
      const face = faceSlotOf(held);
      if (!face || !entry?.name || typeof entry.body !== 'string') continue;
      out.push({ kind: 'plane', body: entry.body, name: { ...entry.name, body: entry.body }, ref: face.plane, slot,
        patch: (step, found) => (face.nested ? { ...step, [slot]: { ...step[slot], plane: { frame: found.plane } } } : { ...step, [slot]: { frame: found.plane } }) });
    }
  }
  const placement = feature.placement;
  if (placement && typeof placement === 'object' && placement.name && placement.name.body) {
    out.push({ kind: 'plane', body: placement.name.body, name: placement.name, ref: placement, slot: null,
      patch: (step, found) => ({ ...step, placement: { frame: found.plane, name: step.placement.name } }) });
  }
  if (feature.type === 'plane' && feature.faceNames && typeof feature.faceNames === 'object') {
    for (const [slot, name] of Object.entries(feature.faceNames)) {
      const ref = feature[slot];
      if (!ref || typeof ref !== 'object' || !name?.body || !(ref.face || ref.frame)) continue;
      out.push({ kind: 'plane', body: name.body, name, ref, slot, patch: (step, found) => ({ ...step, [slot]: { frame: found.plane } }) });
    }
  }
  if (feature.type === 'extrude') {
    const faces = [feature, ...(feature.extraFaces ?? [])];
    faces.forEach((face, at) => {
      if (!face?.faceRef?.name) return;
      out.push({ kind: 'face', body: face.body, name: face.faceRef.name, stored: { index: face.faceRef.index, center: face.faceRef.center, bounds: face.faceRef.bounds, plane: face.plane }, flat: true, position: at,
        patch: (step, found) => {
          const moved = movedFace(at ? step.extraFaces[at - 1] : step, found);
          if (!at) return { ...step, ...moved };
          return { ...step, extraFaces: step.extraFaces.map((item, index) => (index === at - 1 ? { ...item, ...moved } : item)) };
        } });
    });
  }
  // A Shell's removed faces: `faces[i]: { index, center, plane?, source?, name }` on the Shell's own body. Each is found on that body
  // only (the Shell names one body); a face found where another removed face already is (two merged since) is left to today's
  // guard, which reports it, as is a reference whose stored values disagree (shellNameUsable).
  if (feature.type === 'shell' && Array.isArray(feature.faces)) {
    feature.faces.forEach((face, at) => {
      if (!shellNameUsable(face) || typeof feature.body !== 'string') return;
      out.push({ kind: 'face', body: feature.body, name: face.name, stored: { index: face.index, center: face.center },
        patch: (step, found) => {
          if (found.body !== step.body || step.faces.some((other, index) => index !== at && other.index === found.index)) return step;
          return { ...step, faces: step.faces.map((item, index) => (index === at ? { ...item, index: found.index, center: [...found.center], ...(item.plane && found.plane ? { plane: found.plane } : {}) } : item)) };
        } });
    });
  }
  // A face edit (Press Pull: Move of one flat face, or several pushed together): `faceRef: { index, center, name, bounds? }` beside its
  // `body` and `plane`, and each extra face's. Found as a face Extrude's face is (one face of the name, flat), and brought up to date
  // the same way: its body, plane and exact reference, and the gizmo pivot carried with the first face's centre.
  if (feature.type === 'face') {
    [feature, ...(feature.extraFaces ?? [])].forEach((face, at) => {
      if (!face?.faceRef?.name || typeof face.body !== 'string') return;
      out.push({ kind: 'face', body: face.body, name: face.faceRef.name, stored: { index: face.faceRef.index, center: face.faceRef.center, plane: face.plane }, flat: true,
        patch: (step, found) => {
          if (!at) return { ...step, ...movedFace(step, found) };
          const { pivot: _pivot, ...moved } = movedFace({ ...step.extraFaces[at - 1], pivot: found.center }, found);
          return { ...step, extraFaces: step.extraFaces.map((item, index) => (index === at - 1 ? { ...item, ...moved } : item)) };
        } });
    });
  }
  // The face-level Modify steps (face-ops.js): the faces each changes, `faces[i]` (or `bodyFaces[g].faces[i]` of a Move Face of several
  // bodies), `{ index, center, plane?, source?, name }` on the step's body, as a Shell's removed faces; Replace Face's and Split Face's
  // face tool, `tool: { kind: 'face', body, index, center, source?, name }`, on any body; and a Draft's pull direction picked on a face,
  // `pull: { frame }` with its name beside it in `pullName` (a plane reference keeps its strict one-key shape). A face found on
  // another body than the step changes, or where another face of the same group is now (found by its own name, else where it is
  // stored: two merged since), is left to today's guard, which reports it; two faces that swapped places both follow.
  if (FACE_OPS_WITH_FACES.has(feature.type)) {
    const groups = feature.type === 'move-face' && Array.isArray(feature.bodyFaces) ? feature.bodyFaces.map((group, g) => ({ body: group?.body, faces: group?.faces, path: ['bodyFaces', g, 'faces'] }))
      : [{ body: feature.body, faces: feature.faces, path: ['faces'] }];
    for (const group of groups) {
      if (typeof group.body !== 'string' || !Array.isArray(group.faces)) continue;
      const members = [];
      group.faces.forEach((face, at) => {
        if (!shellNameUsable(face)) return;
        members[at] = { kind: 'face', body: group.body, name: face.name, stored: { index: face.index, center: face.center },
          patch: (step, found, resolved = new Map()) => {
            const list = group.path.reduce((value, key) => value?.[key], step);
            // Where another face of the group is now: where its own name finds it on the group's body, else where it is stored.
            const now = (other, index) => { const seen = members[index] && resolved.get(members[index]); return seen && seen.body === group.body ? seen.index : other.index; };
            if (found.body !== group.body || list.some((other, index) => index !== at && now(other, index) === found.index)) return step;
            return setPath(step, group.path, list.map((item, index) => (index === at ? { ...item, index: found.index, center: [...found.center], ...(item.plane && found.plane ? { plane: found.plane } : {}) } : item)));
          } };
        out.push(members[at]);
      });
    }
    const tool = feature.tool;
    if ((feature.type === 'split-face' || feature.type === 'replace-face') && tool?.kind === 'face' && tool.name && typeof tool.body === 'string' && isVector(tool.center)) {
      out.push({ kind: 'face', body: tool.body, name: tool.name, stored: { index: tool.index, center: tool.center },
        patch: (step, found) => ({ ...step, tool: { ...step.tool, body: found.body, index: found.index, center: [...found.center] } }) });
    }
    if (feature.type === 'draft' && feature.pull?.frame && feature.pullName?.body) {
      out.push({ kind: 'plane', body: feature.pullName.body, name: feature.pullName, ref: feature.pull, slot: 'pull',
        patch: (step, found) => ({ ...step, pull: { frame: found.plane } }) });
    }
  }
  // A Thread's cylindrical faces: `faces[i]: { body, center, name }` (no index: a cylinder face is told by its exact centre).
  if (feature.type === 'thread' && Array.isArray(feature.faces)) {
    feature.faces.forEach((face, at) => {
      if (!face?.name || typeof face.body !== 'string') return;
      out.push({ kind: 'face', body: face.body, name: face.name, stored: { center: face.center },
        patch: (step, found) => ({ ...step, faces: step.faces.map((item, index) => (index === at ? { ...item, body: found.body, center: [...found.center] } : item)) }) });
    });
  }
  // Face objects: Extrude's From / To Object faces, a Hole's face and To object, a Mirror's plane.
  const objects = [];
  if (feature.type === 'extrude' || feature.type === 'profile-extrude') {
    objects.push(['start', 'object'], ['extent', 'object']);
    if (feature.side2?.extent) objects.push(['side2', 'extent', 'object']);
  }
  if (feature.type === 'hole') {
    if (feature.placement === 'point') objects.push(['face']);
    if (feature.extent === 'object') objects.push(['object']);
  }
  // A Mirror's plane picked on a flat face (mirror.js; the pick has stored its name since Mirror took face objects).
  if (feature.type === 'mirror') objects.push(['plane']);
  for (const path of objects) {
    const object = path.reduce((value, key) => value?.[key], feature);
    if (object?.kind !== 'face' || !object.name) continue;
    // A Hole placed on a face: where on the face it was placed (its stored point) tells the pieces of a face split since apart.
    const point = feature.type === 'hole' && path[0] === 'face' && isVector(feature.point) ? { point: feature.point } : {};
    out.push({ kind: 'face', body: object.body, name: object.name, stored: { index: object.index, center: object.center, ...point },
      patch: (step, found) => setPath(step, path, { ...path.reduce((value, key) => value[key], step), body: found.body, index: found.index, center: [...found.center] }) });
  }
  return out;
}
// The item a Move's reference kind stands on (move-refs.js EDGE_KINDS, FACE_KINDS).
const MOVE_ENTITIES = { vertex: 'vertex', midpoint: 'edge', center: 'edge', edge: 'edge', 'face-center': 'face', 'face-axis': 'face', face: 'face' };
const CONSTRUCTION_TYPES = new Set(['plane', 'axis', 'point']);
// Where a construction step keeps the reference of a slot: Plane Through Three Points' points are `p0`..`p2` of `points`.
export const slotPath = (slot) => (/^p[0-2]$/.test(slot) ? ['points', Number(slot.slice(1))] : [slot]);
// A construction axis's or point's plane slot picked on a face: { plane: the slot's `{ frame }`, nested } for a plane slot's `{ frame }`
// and a point on a face's `{ plane: { frame }, at }` (`nested`); null for every other reference.
export function faceSlotOf(ref) {
  if (!ref || typeof ref !== 'object' || Array.isArray(ref)) return null;
  if (Object.keys(ref).length === 1 && ref.frame) return { plane: ref, nested: false };
  if (Object.keys(ref).length === 2 && ref.plane && typeof ref.plane === 'object' && Object.keys(ref.plane).length === 1 && ref.plane.frame && Array.isArray(ref.at)) return { plane: ref.plane, nested: true };
  return null;
}
// The body item a construction snapshot stands on: { entity, want } for a straight edge's `segment`, a circular edge's `curve`, a
// vertex's `xyz` and a curved face's `surface`; null for every other reference.
export function snapshotOf(ref) {
  if (!ref || typeof ref !== 'object' || Array.isArray(ref) || Object.keys(ref).length !== 1) return null;
  if (ref.segment) return { entity: 'edge', want: 'line' };
  if (ref.curve) return { entity: 'edge', want: 'circle' };
  if (ref.xyz) return { entity: 'vertex', want: 'point' };
  if (ref.surface) return { entity: 'face', want: ref.surface.kind };
  return null;
}
// A construction step's `refNames` (see namedReferences), checked: each slot holds a snapshot reference, and its entry names that
// snapshot's item on one body (an edge name for an edge or a vertex, with `meets` for a vertex; a face name without `body` for a face);
// or (`faceSlots`: an axis's or point's plane and point-on-a-face slots) a plane picked on a face (faceSlotOf), and its entry names
// that face ({ body, name }, a face name without `body`).
export function validRefNames(feature, slots, faceSlots = new Set()) {
  const names = feature.refNames;
  if (!names || typeof names !== 'object' || Array.isArray(names) || !Object.keys(names).length) return false;
  return Object.entries(names).every(([slot, entry]) => {
    if (!slots.has(slot) || !entry || typeof entry !== 'object' || Array.isArray(entry) || !isId(entry.body)) return false;
    const ref = slotPath(slot).reduce((value, key) => value?.[key], feature);
    if (faceSlots.has(slot)) return Boolean(faceSlotOf(ref)) && Object.keys(entry).every((key) => ['body', 'name'].includes(key)) && validFaceName(entry.name, { body: false });
    const shape = snapshotOf(ref);
    if (!shape) return false;
    if (!Object.keys(entry).every((key) => ['body', 'name', ...(shape.entity === 'vertex' ? ['meets'] : [])].includes(key))) return false;
    if (shape.entity === 'face') return validFaceName(entry.name, { body: false });
    return validEdgeName(entry.name) && (shape.entity !== 'vertex' || validEdgeName(entry.meets));
  });
}
// Is a Shell face reference's name to be looked for? A reference whose stored values contradict each other is treated as corrupt
// and resolved by today's guard only. Its name, index, exact centre and (for a flat face) plane are all read from one face when it
// is picked, so a flat face's centre lies in its plane, and the kernel brings them up to date together (namedReferences). A centre
// off its plane was therefore not written by a pick nor by the kernel (an edited or damaged file): which of the values still means
// the face cannot be known, so the name is not trusted to move the reference, and the guard decides on the stored index and centre,
// which gives the repairable error where they no longer describe a face. Nothing else is decided here: a curved face (no plane) and
// every reference written by a pick use their name. (tests/shell-thread-naming.test.js: a centre moved off its plane is refused; a
// pick on a cylinder's side is found by name.)
export function shellNameUsable(face) {
  if (!face?.name || !isVector(face.center)) return false;
  if (face.plane === undefined) return true;
  if (!isValidPlane(face.plane)) return false;
  const { normal, origin } = frameOf(face.plane);
  const off = face.center.reduce((sum, value, axis) => sum + (value - origin[axis]) * normal[axis], 0);
  return Math.abs(off) <= 1e-4 * Math.max(1, Math.hypot(...face.center));
}
// A face Extrude's faces of one name brought onto the faces that carry the name now. `assigned`: Map(position in [step,
// ...extraFaces] -> the face found for it); positions of the group not in it are dropped (a piece merged back), and `added` faces
// become more extra faces with the same name (the pieces of a face split since: the user chose that face, so every piece of it is
// extruded). The step's own face (position 0) is always assigned when it is in the group. -> the step brought up to date.
export function extrudeOnFaces(step, positions, assigned, added) {
  const faces = [step, ...(step.extraFaces ?? [])];
  const name = faces[positions[0]].faceRef.name;
  const extras = [];
  faces.forEach((face, position) => {
    if (!position) return;
    if (!positions.includes(position)) extras.push(face);
    else if (assigned.has(position)) extras.push({ ...face, ...movedFace(face, assigned.get(position)) });
  });
  for (const found of added) extras.push({ body: found.body, plane: found.plane, pivot: [...found.center], faceRef: { index: found.index, center: [...found.center], name: structuredClone(name), ...boundsOf(found) } });
  const next = assigned.has(0) ? { ...step, ...movedFace(step, assigned.get(0)) } : { ...step };
  if (extras.length) next.extraFaces = extras; else delete next.extraFaces;
  return next;
}
// A face Extrude face moved onto the face found: its exact index, centre and plane, and the gizmo pivot carried with the centre and
// put on the plane.
function movedFace(face, found) {
  const shift = found.center.map((value, axis) => value - face.faceRef.center[axis]);
  const pivot = face.pivot.map((value, axis) => value + shift[axis]);
  return { body: found.body, plane: found.plane, pivot: onPlane(pivot, found), faceRef: { index: found.index, center: [...found.center], name: face.faceRef.name, ...boundsOf(found, face.faceRef) } };
}
// The box a face Extrude face stores: the found face's, else (not measured) what it stored before.
const boundsOf = (found, before = null) => (found.bounds ? { bounds: found.bounds.map((corner) => [...corner]) } : before?.bounds ? { bounds: before.bounds } : {});

// Does every box of `boxes` ([[min], [max]]) lie inside what the boxes `region` covered, seen in `plane` (each taken onto the plane:
// a face that an earlier step moved along its normal is still inside)? Within 1 µm (the stored box comes from the display mesh).
export function insideExtent(boxes, region, plane) {
  if (!region.length || !region.every(Boolean) || !boxes.every(Boolean) || !isValidPlane(plane)) return false;
  const { right, up } = frameOf(plane);
  const flat = (box) => {
    const corners = [0, 1, 2, 3, 4, 5, 6, 7].map((bits) => [0, 1, 2].map((axis) => box[(bits >> axis) & 1][axis]));
    const u = corners.map((corner) => corner[0] * right[0] + corner[1] * right[1] + corner[2] * right[2]);
    const v = corners.map((corner) => corner[0] * up[0] + corner[1] * up[1] + corner[2] * up[2]);
    return [Math.min(...u), Math.min(...v), Math.max(...u), Math.max(...v)];
  };
  const covered = region.map(flat).reduce((a, b) => [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.max(a[3], b[3])]);
  const tolerance = 1e-3 + 1e-6 * Math.max(...covered.map(Math.abs));
  return boxes.map(flat).every((box) => box[0] >= covered[0] - tolerance && box[1] >= covered[1] - tolerance && box[2] <= covered[2] + tolerance && box[3] <= covered[3] + tolerance);
}
// Do `points` lie within the size of what the boxes `region` covered: no two further apart than the diagonal of their union (with
// insideExtent's tolerance)? Unchanged by a move or a turn of the points: what tells the pieces of a face, carried away together by an
// earlier Move, from faces of the same name elsewhere.
export function withinSize(points, region) {
  if (!points.length || !region.length || !region.every(Boolean)) return false;
  const low = [0, 1, 2].map((axis) => Math.min(...region.map((box) => box[0][axis])));
  const high = [0, 1, 2].map((axis) => Math.max(...region.map((box) => box[1][axis])));
  const diagonal = Math.hypot(...high.map((value, axis) => value - low[axis]));
  const tolerance = 1e-3 + 1e-6 * Math.max(...low.map(Math.abs), ...high.map(Math.abs));
  let widest = 0;
  for (let i = 0; i < points.length; i++) for (let j = i + 1; j < points.length; j++) widest = Math.max(widest, Math.hypot(...points[i].map((value, axis) => value - points[j][axis])));
  return widest <= diagonal + tolerance;
}
function onPlane(point, found) {
  const n = found.normal;
  if (!isVector(n)) return point;
  const lift = (point[0] - found.center[0]) * n[0] + (point[1] - found.center[1]) * n[1] + (point[2] - found.center[2]) * n[2];
  return point.map((value, axis) => value - lift * n[axis]);
}
function setPath(value, path, leaf) {
  if (!path.length) return leaf;
  const [key, ...rest] = path;
  if (Array.isArray(value)) return value.map((item, index) => (index === key ? setPath(item, rest, leaf) : item));
  return { ...value, [key]: setPath(value[key], rest, leaf) };
}

// Does a found face still match what a face reference stored (so the step stays as it is)? The same body, index and exact centre
// (both OpenCascade's centre of the face: the same bits while the face has not changed), and the stored plane where there is one.
// A face Extrude's face also stores its plane, which must still be the face's (a turn about the face's own centre keeps the centre).
// (A Thread's cylinder stores no index: its body and exact centre.)
export const faceStillStored = (stored, found, body) => found.body === body && (stored.index === undefined || found.index === stored.index) && closeTo(found.center, stored.center)
  && (!stored.plane || !found.plane || planesAgree(stored.plane, found.plane));

// Steps brought up to date by the kernel come back as patches (mesh.faceRefresh: step id -> the recipe fields to replace, and under
// `$removed` the names of the fields to remove: a face Extrude's `extraFaces` once the pieces of its face are one face again).
// Applied to a recipe list, they give the list the kernel built. -> the same array when nothing applies.
export const REMOVED = '$removed';
export function applyFaceRefresh(features, refresh) {
  if (!refresh || !Object.keys(refresh).length) return features;
  let changed = false;
  const next = features.map((feature) => {
    const patch = feature && Object.hasOwn(refresh, feature.id) ? refresh[feature.id] : null;
    if (!patch) return feature;
    changed = true;
    const { [REMOVED]: removed = [], ...fields } = patch;
    const step = { ...feature, ...structuredClone(fields) };
    for (const key of removed) delete step[key];
    return step;
  });
  return changed ? next : features;
}
// The recipe fields a patched step changed, and those it removed (what a patch carries back to the interface).
export function refreshFields(before, after) {
  const fields = {};
  for (const key of Object.keys(after)) if (JSON.stringify(after[key]) !== JSON.stringify(before[key])) fields[key] = structuredClone(after[key]);
  const removed = Object.keys(before).filter((key) => !Object.hasOwn(after, key));
  if (removed.length) fields[REMOVED] = removed;
  return fields;
}
// Two patches of one step in one evaluation, the later one last: what applying both gives.
export function mergeFaceRefresh(earlier, later) {
  if (!earlier) return later;
  const { [REMOVED]: gone = [], ...kept } = earlier;
  const { [REMOVED]: goneNow = [], ...set } = later;
  const fields = { ...kept, ...set };
  for (const key of goneNow) delete fields[key];
  const removed = [...new Set([...gone.filter((key) => !Object.hasOwn(set, key)), ...goneNow])];
  return removed.length ? { ...fields, [REMOVED]: removed } : fields;
}
