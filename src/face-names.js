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
//   - a face Extrude's faces: `faceRef: { index, center, name }` (and each extra face's);
//   - a face object reference (extrude-options.js faceObject: Extrude From / To Object faces, a Hole's face and To object):
//     `{ kind: 'face', body, index, center, planar, source?, name }`.
//
// The kernel finds the named face on the bodies the step sees (face-names-kernel.js). When it is found and it is no longer where the
// reference's stored values say (its plane, or its index and centre), the step's stored values are brought up to date with the face
// as it is now (the patches below) before the step is built, so every later step and the interface resolve the step exactly as
// before from its stored values, which stay true. A reference whose name is not found is left as it is: today's guard (the stored
// plane, the primitive face, the index and centre) then decides as it always did, and a face that was really removed still gives the
// repairable error.
import { isValidPlane, planeFromNormal, samePlane } from './frames.js';

const isId = (value) => typeof value === 'string' && value.length > 0;
const isNameSet = (value) => Array.isArray(value) && value.length > 0 && value.every((item) => typeof item === 'string' && item.length > 0 && item.length <= 200);
const isVector = (value) => Array.isArray(value) && value.length === 3 && value.every(Number.isFinite);
const sameSet = (x, y) => x.length === y.length && x.every((value, index) => value === y[index]);
const meets = (x, y) => x.some((value) => y.includes(value));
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

// Which faces of a body a stored name may be. `faceSets`: the body's face name sets by face index; `centreOf(index)`: a face's
// exact centre (asked only to order faces of the same names). -> { faces: [face indices], exact } or null (no face has the name).
//   1. The faces whose name set is the stored one. One: that face. Several, and as many as when it was picked: the stored one of
//      them in order along the stored axis. Several otherwise: all of them (the caller tells them apart, or sees they are one plane).
//   2. Else the faces whose names meet the stored ones (a merged face split again, or two faces merged since).
export function faceCandidates(name, faceSets, centreOf) {
  if (!name || !faceSets) return null;
  const exact = [], meeting = [];
  faceSets.forEach((set, index) => {
    if (!set) return;
    if (sameSet(set, name.faces)) exact.push(index);
    else if (meets(set, name.faces)) meeting.push(index);
  });
  if (exact.length > 1 && name.of === exact.length) {
    const ordered = along(exact.map((index) => ({ index, c: centreOf(index) })), name.axis);
    return { faces: [ordered[name.index].index], exact: true };
  }
  if (exact.length) return { faces: exact, exact: true };
  return meeting.length ? { faces: meeting, exact: false } : null;
}

// Of several candidate faces ([{ index, center }]), the one a stored guard (`index`, `center`) still names exactly, else the one
// whose centre is clearly the nearest to the stored centre (less than half as far as the next); null when none can be told.
export function pickCandidate(candidates, stored) {
  if (candidates.length === 1) return candidates[0];
  const close = (p, q) => p.every((value, axis) => Math.abs(value - q[axis]) <= 1e-5);
  const exactly = candidates.filter((item) => item.index === stored.index && isVector(stored.center) && close(item.center, stored.center));
  if (exactly.length === 1) return exactly[0];
  if (!isVector(stored.center)) return null;
  const ranked = candidates.map((item) => ({ item, d: Math.hypot(...item.center.map((value, axis) => value - stored.center[axis])) })).sort((x, y) => x.d - y.d);
  return ranked[0].d < 0.5 * ranked[1].d ? ranked[0].item : null;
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
//   { kind: 'face', body, name, stored: { index, center }, flat? }
//                                                         a face reference: compared with its stored index and centre (`flat`: the
//                                                         face must be flat, a face Extrude's)
// and `patch(feature, found)` -> the step with this reference brought up to date with the found face
// (`found`: { body, index, center, plane }).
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
      out.push({ kind: 'face', body: face.body, name: face.faceRef.name, stored: { index: face.faceRef.index, center: face.faceRef.center }, flat: true,
        patch: (step, found) => {
          const moved = movedFace(at ? step.extraFaces[at - 1] : step, found);
          if (!at) return { ...step, ...moved };
          return { ...step, extraFaces: step.extraFaces.map((item, index) => (index === at - 1 ? { ...item, ...moved } : item)) };
        } });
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
    out.push({ kind: 'face', body: object.body, name: object.name, stored: { index: object.index, center: object.center },
      patch: (step, found) => setPath(step, path, { ...path.reduce((value, key) => value[key], step), body: found.body, index: found.index, center: [...found.center] }) });
  }
  return out;
}
// A face Extrude face moved onto the face found: its exact index, centre and plane, and the gizmo pivot carried with the centre and
// put on the plane.
function movedFace(face, found) {
  const shift = found.center.map((value, axis) => value - face.faceRef.center[axis]);
  const pivot = face.pivot.map((value, axis) => value + shift[axis]);
  return { body: found.body, plane: found.plane, pivot: onPlane(pivot, found), faceRef: { index: found.index, center: [...found.center], name: face.faceRef.name } };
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
  return { ...value, [key]: setPath(value[key], rest, leaf) };
}

// Does a found face still match what a face reference stored (so the step stays as it is)? The same body, index and exact centre
// (both OpenCascade's centre of the face: the same bits while the face has not changed); its plane then has not changed either.
export const faceStillStored = (stored, found, body) => found.body === body && found.index === stored.index && closeTo(found.center, stored.center);

// Steps brought up to date by the kernel come back as patches (mesh.faceRefresh: step id -> the fields to replace, recipe fields
// only). Applied to a recipe list, they give the list the kernel built. -> the same array when nothing applies.
export function applyFaceRefresh(features, refresh) {
  if (!refresh || !Object.keys(refresh).length) return features;
  let changed = false;
  const next = features.map((feature) => {
    const patch = feature && Object.hasOwn(refresh, feature.id) ? refresh[feature.id] : null;
    if (!patch) return feature;
    changed = true;
    return { ...feature, ...structuredClone(patch) };
  });
  return changed ? next : features;
}
// The recipe fields a patched step changed (what a patch carries back to the interface).
export function refreshFields(before, after) {
  const fields = {};
  for (const key of Object.keys(after)) if (JSON.stringify(after[key]) !== JSON.stringify(before[key])) fields[key] = structuredClone(after[key]);
  return fields;
}
