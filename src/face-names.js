// Persistent face names on face references (docs/TOPOLOGY_NAMING.md, stage 2), the pure part: no OpenCascade, no DOM.
//
// A face reference that was picked on a named face keeps that face's name beside what it stored before:
//   name: { faces: [names of the face], index?, of?, axis?, body? }
// `faces` is the face's name set (topology-names.js nameSet). `index` / `of` / `axis` are there only when several faces of the body
// carried the same set when it was picked (a face cut in two keeps its name on both pieces): it was the `index`-th of those `of`
// faces ordered along world axis `axis` (by their exact centres). `body` is stored where the reference does not name its body
// itself (a sketch placement, a construction plane's support).
//
// The references that carry one (namedReferences below):
//   - a placement on a face (sketches and primitives): `placement: { face | frame, name }`;
//   - a construction plane's plane slots (support, Midplane's a and b): `faceNames: { [slot]: name }` beside the slot references,
//     whose shapes construction.js keeps strict;
//   - a face Extrude's faces: `faceRef: { index, center, name, bounds }` (and each extra face's; `bounds`, the box the face
//     covered, tells the pieces of that face, split since, from other faces of the same name);
//   - a face object reference (extrude-options.js faceObject: Extrude From / To Object faces, a Hole's face and To object):
//     `{ kind: 'face', body, index, center, planar, source?, name }`;
//   - a Shell's removed faces (shell.js shellFaceReference): `faces[i]: { index, center, plane?, source?, name }`;
//   - a Thread's cylindrical faces (thread.js): `faces[i]: { body, center, name }`;
//   - a face edit's faces (face-edit.js, Press Pull): `faceRef: { index, center, name, bounds? }` and each extra face's;
//   - the face-level Modify steps' faces (face-ops.js: Offset Face, Delete Face, Draft, Replace Face, Move Face, Split Face):
//     `faces[i]: { index, center, plane?, source?, name }` (a Move Face of several bodies: `bodyFaces[g].faces[i]`), a Replace Face or
//     Split Face face tool `tool: { kind: 'face', body, index, center, source?, name }`, and a Draft's pull direction picked on a
//     face, `pullName` (with `body`) beside `pull: { frame }`.
//
// The kernel finds the named face on the bodies the step sees (face-names-kernel.js). When it is found and it is no longer where the
// reference's stored values say (its plane, or its index and centre), the step's stored values are brought up to date with the face
// as it is now (the patches below) before the step is built, so every later step and the interface resolve the step exactly as
// before from its stored values, which stay true. A reference whose name is not found is left as it is: today's guard (the stored
// plane, the primitive face, the index and centre) then decides as it always did, and a face that was really removed still gives the
// repairable error.
import { frameOf, isValidPlane, planeFromNormal, samePlane } from './frames.js';
import { earlierNames, hasMarks, priorSets, publicNames } from './topology-names.js';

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
  return Object.keys(name).every((key) => ['faces', 'index', 'of', 'axis', 'body'].includes(key));
}
// The name a reference stores for a face record of the mesh (the record's `name`), with `body` where the reference does not name
// its body itself; undefined for an unnamed face.
// Two face name records (or nulls) the same: the same names and the same order among faces of them.
export const sameFaceName = (x, y) => x === y || (Boolean(x) && Boolean(y) && x.index === y.index && x.of === y.of && x.axis === y.axis && x.faces.length === y.faces.length && x.faces.every((name, at) => name === y.faces[at]));
export const storedFaceName = (name, body = undefined) => (name ? { faces: [...name.faces], ...(name.of ? { index: name.index, of: name.of, axis: name.axis } : {}), ...(body ? { body } : {}) } : undefined);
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
// before the face edits gave (topology-names.js priorSets), which faceCandidates also asks.
export function faceNameIndex(sets) {
  const given = priorSets(sets);
  return { ...nameIndex(sets), ...(given ? { prior: nameIndex(given) } : {}) };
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
// Where the body has names the version before the face edits did not give (`prior` in the index), the name is looked for in two ways,
// each by these rules alone, as resolveEdge does (topology-names.js): (ii) among the names that version gave, which decides when a face
// has exactly the stored names there (a name it stored resolves as it did then); otherwise (i) among all of each face's names, when a
// face has exactly the stored names there (a name this version stored); otherwise (i) when a stored name is one this version alone
// gives here (that version cannot have stored it), else (ii).
export function faceCandidates(name, index, centreOf) {
  if (!name || !index) return null;
  const built = Array.isArray(index) ? faceNameIndex(index) : index;
  if (!built.prior) return candidatesIn(name, built, centreOf);
  const then = candidatesIn(name, built.prior, centreOf);
  if (then?.exact) return then;
  const now = candidatesIn(name, built, centreOf);
  if (now?.exact) return now;
  return name.faces.some((value) => built.byName.has(value) && !built.prior.byName.has(value)) ? now : then;
}
// The names a pick on each of a body's face records stores (docs/TOPOLOGY_NAMING.md, "The pick-time check"): never one that
// faceCandidates, on this body, finds on another face, or finds only by the guard (a face held at its stored centre, which a plane
// reference does not take). Only where the body has names the version before the face edits did not give (`index.prior`) can that
// be: when a record's name is exactly another face's names among those (the match there decides), or this face's alone while the
// name holds an order among several faces of the names as they are (that count is not met there). For such a record (looked up in
// the index, so only those records are looked at) the name is kept when it finds the face alone; else the name that version gave it
// (`given`) when that one does; else the name still when the face is the one the guard or its stored centre takes among several;
// else none (a pick stores what it stored before names). `records`: [{ index, center }], `names` / `given`: faceNameRecords of the
// public names and of the names that version gave, `index`: faceNameIndex of the body's sets. -> a list parallel to `records`, or
// `names` itself where nothing differs.
export function storableFaceNames(records, names, given, index) {
  if (!index?.prior) return names;
  const { prior } = index;
  const centre = new Map(records.map((record) => [record.index, record.center]));
  const candidates = (name) => faceCandidates(name, index, (at) => centre.get(at) ?? [0, 0, 0]);
  const alone = (name, at) => { const found = candidates(name); return Boolean(found) && !found.guarded && found.faces.length === 1 && found.faces[0] === at; };
  const taken = (name, record) => {
    const found = candidates(name);
    const items = found ? found.faces.map((face) => ({ index: face, center: centre.get(face) })) : [];
    return pickCandidate(items, { index: record.index, center: record.center }, { guarded: Boolean(found?.guarded) })?.index === record.index;
  };
  let out = names;
  names.forEach((name, at) => {
    const record = records[at];
    if (!name || !Number.isInteger(record.index)) return;
    // Those names exactly among that version's: on another face, or on this one alone while the name holds an order among several
    // (the face is then found only by the guard).
    const same = (face) => (face !== record.index || name.of !== undefined) && ((prior.sets[face] && sameSet(prior.sets[face], name.faces)) || Boolean(prior.earlier?.[face] && sameSet(prior.earlier[face], name.faces)));
    if (!(prior.byName.get(name.faces[0]) ?? []).some(same)) return;
    const stored = storedFaceName(name);
    if (alone(stored, record.index)) return;
    const then = given?.[at] ? storedFaceName(given[at]) : null;
    const keep = then && alone(then, record.index) ? given[at] : taken(stored, record) ? name : null;
    if (keep === name) return;
    if (out === names) out = [...names];
    out[at] = keep;
  });
  return out;
}
function candidatesIn(name, { sets, earlier, byName }, centreOf) {
  const touched = new Set();
  for (const value of name.faces) for (const at of byName.get(value) ?? []) touched.add(at);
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
export function namedReferences(feature) {
  if (!feature || typeof feature !== 'object') return [];
  const out = [];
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
  // Face objects: Extrude's From / To Object faces, a Hole's face and To object.
  const objects = [];
  if (feature.type === 'extrude' || feature.type === 'profile-extrude') {
    objects.push(['start', 'object'], ['extent', 'object']);
    if (feature.side2?.extent) objects.push(['side2', 'extent', 'object']);
  }
  if (feature.type === 'hole') {
    if (feature.placement === 'point') objects.push(['face']);
    if (feature.extent === 'object') objects.push(['object']);
  }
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
