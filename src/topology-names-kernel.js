// Persistent topological names (docs/TOPOLOGY_NAMING.md), the OpenCascade part: which name each face of a body carries.
//
// A body may carry `names: { hash, faces }`: `faces[i]` is the name set (topology-names.js nameSet) of face i of the body's exact
// face list (edge-table-kernel.js shapeFaces: OpenCascade's explorer order), and `hash` the hash (TShape and location) of the very
// shape they were made for. They are used only while the body's shape still has that hash (namesOf): a step that makes a new shape
// without naming its faces (every step not converted yet: face edits, Combine, ...) leaves the old record behind on a shape it
// does not fit, and the body is simply unnamed from there on, which is how every body was before names existed. A clone (checkpoints)
// has the same hash, so it keeps them; a rigid Move changes the location, so movedBody re-keys them (the face order is unchanged).
//
// Names are made:
// - by a Box and a Cylinder for their faces (`+u`/`-u`/`+v`/`-v`/`+n`/`-n` along the plane's right, up and normal; `top`, `bottom`,
//   `side`), and by an Extrude for its tool (`start`, `end`, and `side:<sketch entity id>` for a profile's side faces);
// - through a Boolean (Join, Cut, Intersect) by OpenCascade's history: every face of the result takes the names of every input face
//   it came from (Modified, or the face itself when unchanged), so a face cut in two keeps its name on both pieces and two coplanar
//   faces merged into one carry both names;
// - through a fillet or chamfer the same way, and its blend faces (Generated from each rounded edge) are named
//   `<round id>:blend:<set>.<edge>` after the stored edge they round;
// - by a Shell for its walls and rims, and through it for the faces it keeps (shell-kernel.js shellNames), and through a modeled
//   Thread's Booleans for the faces it does not replace (thread-kernel.js). The version before these left such a body unnamed: the
//   names that reach a body only through one of them are of the public view alone (topology-names.js, "Two views").
import { Compound, CompSolid, Shell, Solid, cast, getOC } from 'replicad';
import { frameOf } from './frames.js';
import { shapeFaces } from './edge-table-kernel.js';
import { nameSet } from './topology-names.js';

const HASH_CODE_MAX = 2147483647;
const free = (items) => items.forEach((item) => { try { item?.delete(); } catch { /* already freed */ } });
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const PARALLEL = 1 - 1e-9;

// The body's face names, or null when it has none or they were made for another shape.
export function namesOf(body) {
  const names = body?.names;
  if (!names || !body.shape) return null;
  try { return names.hash === body.shape.hashCode ? names.faces : null; } catch { return null; }
}
// The record a body stores for `shape` with face names `faces` (undefined when no face has a name: the body stays unnamed).
export function namedRecord(shape, faces) {
  if (!faces || !faces.some(Boolean)) return undefined;
  return { hash: shape.hashCode, faces };
}

// Finds a face of a list by identity (IsSame), through hash buckets: -> (wrapped) -> its index, or -1.
export const faceIdentity = (list) => identity(list);
function identity(list) {
  const oc = getOC();
  const buckets = new Map();
  list.forEach((item, index) => {
    const hash = oc.ReplicadShapeHasher.HashCode(item.wrapped, HASH_CODE_MAX);
    (buckets.get(hash) ?? buckets.set(hash, []).get(hash)).push(index);
  });
  return (wrapped) => {
    const hash = oc.ReplicadShapeHasher.HashCode(wrapped, HASH_CODE_MAX);
    return buckets.get(hash)?.find((index) => list[index].wrapped.IsSame(wrapped)) ?? -1;
  };
}
// Reads (and empties) an OpenCascade list of shapes.
function drain(list, each) {
  try {
    while (list.Size() > 0) { const item = list.First(); each(item); list.RemoveFirst(); }
  } finally { list.delete(); }
}

// The names of the faces of `result` made by `builder` (any OpenCascade BRepBuilderAPI_MakeShape with history: a Boolean, a fillet,
// a chamfer) from `inputs` ([{ shape, names }]: each input shape with its face names, or null). `generated` ([{ shape, name }]):
// sub-shapes whose Generated faces take one more name (a rounded edge and its blend name). -> names by face of `result`, or null
// when no face got one.
export function historyNames(builder, inputs, result, generated = []) {
  if (!inputs.some((input) => input.names) && !generated.length) return null;
  const faces = shapeFaces(result);
  try {
    const find = identity(faces);
    const sets = faces.map(() => new Set());
    const add = (wrapped, names) => { const index = find(wrapped); if (index >= 0) for (const name of names) sets[index].add(name); };
    for (const { shape, names } of inputs) {
      if (!names) continue;
      const own = shapeFaces(shape);
      try {
        own.forEach((face, index) => {
          const given = names[index];
          if (!given) return;
          // Most faces pass through unchanged: a face of the result as it is needs no history query.
          const kept = find(face.wrapped);
          if (kept >= 0) { for (const name of given) sets[kept].add(name); return; }
          if (builder.IsDeleted(face.wrapped)) return;
          drain(builder.Modified(face.wrapped), (item) => add(item, given));
        });
      } finally { free(own); }
    }
    for (const { shape, name } of generated) drain(builder.Generated(shape.wrapped), (item) => add(item, [name]));
    const out = sets.map((set) => nameSet([...set]));
    return out.some(Boolean) ? out : null;
  } finally { free(faces); }
}

// The names of `to`, a shape made of the very faces of `from` (a solid of a compound, or a shape OpenCascade's simplification left
// as it was): face by face, by identity. A face of `to` that is not a face of `from` has no name.
export function sameFaceNames(from, names, to) {
  if (!names) return null;
  if (from.hashCode === to.hashCode) return names;
  const source = shapeFaces(from), target = shapeFaces(to);
  try {
    // The usual case (the one solid of a result, or a shape simplification left as it was): the same faces in the same order.
    if (source.length === target.length && source.every((face, index) => face.wrapped.IsSame(target[index].wrapped))) return names;
    const find = identity(source);
    const out = target.map((face) => { const index = find(face.wrapped); return index >= 0 ? names[index] ?? null : null; });
    return out.some(Boolean) ? out : null;
  } finally { free(source); free(target); }
}

// A Boolean exactly as replicad's fuse / cut / intersect make it (BRepAlgoAPI with its result simplified, OpenCascade's
// SimplifyResult, whose merges are part of the history; `simplify: false` as replicad's { simplify: false } leaves it out), with the
// names of the result's faces. -> { shape, names }
const BOOLEAN = { fuse: 'BRepAlgoAPI_Fuse', cut: 'BRepAlgoAPI_Cut', intersect: 'BRepAlgoAPI_Common' };
// `history` (optional): the function that reads the names from the builder, historyNames by default (a caller may pass one that also
// counts what naming costs, face-ops-names-kernel.js).
export function namedBoolean(kind, left, leftNames, right, rightNames, { simplify = true, history = historyNames } = {}) {
  if (!leftNames && !rightNames) return { shape: kind === 'fuse' ? left.fuse(right, { simplify }) : kind === 'cut' ? left.cut(right, { simplify }) : left.intersect(right, { simplify }), names: null };
  const oc = getOC();
  const builder = new oc[BOOLEAN[kind]](left.wrapped, right.wrapped);
  try {
    builder.Build();
    if (simplify) builder.SimplifyResult(true, true, 0.001);
    const shape = cast(builder.Shape());
    if (!(shape instanceof Shell || shape instanceof Solid || shape instanceof CompSolid || shape instanceof Compound)) {
      shape.delete();
      throw new Error(`Could not ${kind} as a 3d shape`);
    }
    let names = null;
    try { names = history(builder, [{ shape: left, names: leftNames }, { shape: right, names: rightNames }], shape); } catch { names = null; }
    return { shape, names };
  } finally { builder.delete(); }
}

// ---- Names a step gives the faces it makes ------------------------------------------------------------------------------------
const outward = (face) => { const normal = face.normalAt(); try { return normal.toTuple(); } finally { normal.delete(); } };
const signedAxis = (normal, axes) => {
  for (const [key, axis] of axes) {
    const along = dot(normal, axis);
    if (along >= PARALLEL) return `+${key}`;
    if (along <= -PARALLEL) return `-${key}`;
  }
  return null;
};
// Names for a tool's faces from `roleOf(face) -> role | null`, as `<feature id>:<role>`; null when none has a role.
function rolesOf(shape, featureId, roleOf) {
  const faces = shapeFaces(shape);
  try {
    const out = faces.map((face) => { let role = null; try { role = roleOf(face); } catch { role = null; } return role ? [`${featureId}:${role}`] : null; });
    return out.some(Boolean) ? out : null;
  } finally { free(faces); }
}

// A Box's six faces by the plane axis their outward normal runs along; a Cylinder's caps (`top`: the end it grows toward) and
// `side`. Other primitives are not named yet.
export function primitiveNames(feature, shape) {
  try {
    const { right, up, normal } = frameOf(feature.plane);
    if (feature.type === 'box') return rolesOf(shape, feature.id, (face) => (face.geomType === 'PLANE' ? signedAxis(outward(face), [['u', right], ['v', up], ['n', normal]]) : null));
    if (feature.type === 'cylinder') {
      const direction = normal.map((value) => value * Math.sign(feature.height || 1));
      return rolesOf(shape, feature.id, (face) => {
        if (face.geomType === 'CYLINDRE') return 'side';
        if (face.geomType !== 'PLANE') return null;
        const along = dot(outward(face), direction);
        return along >= PARALLEL ? 'top' : along <= -PARALLEL ? 'bottom' : null;
      });
    }
  } catch { return null; }
  return null;
}

// An Extrude's tool: its caps by whether they face along the extrusion (`end`) or back (`start`), and each side face by the sketch
// entity it was swept from (`side:<entity id>`): a point in the middle of the side face, taken back onto the profile plane, lies on
// that entity's piece of the profile (lines, arcs and circles; a side of any other curve, or of a tapered or offset wall, is not named).
// `plane`: the profile plane; `sign`: +1 when the extrusion runs along the plane's normal; `segments`: the profile pieces in plane
// coordinates ({ id, kind, from, to, via, center, radius }), or none for a face extrude (only the caps are named).
export function extrudeNames(featureId, shape, plane, sign, segments = []) {
  try {
    const { right, up, normal, origin } = frameOf(plane);
    const direction = normal.map((value) => value * (sign < 0 ? -1 : 1));
    const scale = Math.max(1, ...segments.flatMap((segment) => [segment.from, segment.to, segment.via, segment.center].filter(Boolean).flatMap((point) => point.map(Math.abs))));
    const tolerance = 1e-6 * scale;
    return rolesOf(shape, featureId, (face) => {
      if (face.geomType === 'PLANE') {
        const along = dot(outward(face), direction);
        if (along >= PARALLEL) return 'end';
        if (along <= -PARALLEL) return 'start';
      }
      if (!segments.length) return null;
      const vector = face.pointOnSurface(0.5, 0.5);
      let point;
      try { point = vector.toTuple(); } finally { vector.delete(); }
      // The side's own normal there must be square to the extrusion, or this is no side of a straight prism.
      const n = face.normalAt(point);
      let square;
      try { square = Math.abs(dot(n.toTuple(), direction)) <= 1e-9; } finally { n.delete(); }
      if (!square) return null;
      const offset = point.map((value, axis) => value - origin[axis]);
      const uv = [dot(offset, right), dot(offset, up)];
      const ids = new Set(segments.filter((segment) => onSegment(segment, uv, tolerance)).map((segment) => segment.id));
      return ids.size === 1 ? `side:${[...ids][0]}` : null;
    });
  } catch { return null; }
}
// Does the plane point `p` lie on a profile piece (within `tolerance`)?
function onSegment(segment, p, tolerance) {
  const sub = (a, b) => [a[0] - b[0], a[1] - b[1]];
  const cross = (a, b) => a[0] * b[1] - a[1] * b[0];
  if (segment.kind === 'line') {
    const along = sub(segment.to, segment.from), rel = sub(p, segment.from);
    const length = Math.hypot(...along);
    if (!(length > 0)) return false;
    const t = (rel[0] * along[0] + rel[1] * along[1]) / (length * length);
    return t > 0 && t < 1 && Math.abs(cross(along, rel)) / length <= tolerance;
  }
  if (segment.kind === 'circle') return Math.abs(Math.hypot(...sub(p, segment.center)) - segment.radius) <= tolerance;
  if (segment.kind === 'arc') {
    const circle = circleThrough(segment.from, segment.via, segment.to);
    if (!circle || Math.abs(Math.hypot(...sub(p, circle.center)) - circle.radius) > tolerance) return false;
    // On the arc's side of its chord (the side of its middle point `via`).
    const chord = sub(segment.to, segment.from);
    return Math.sign(cross(chord, sub(p, segment.from))) === Math.sign(cross(chord, sub(segment.via, segment.from)));
  }
  return false;
}
function circleThrough(a, b, c) {
  const d = 2 * (a[0] * (b[1] - c[1]) + b[0] * (c[1] - a[1]) + c[0] * (a[1] - b[1]));
  if (Math.abs(d) < 1e-15) return null;
  const sq = (p) => p[0] * p[0] + p[1] * p[1];
  const center = [(sq(a) * (b[1] - c[1]) + sq(b) * (c[1] - a[1]) + sq(c) * (a[1] - b[1])) / d, (sq(a) * (c[0] - b[0]) + sq(b) * (a[0] - c[0]) + sq(c) * (b[0] - a[0])) / d];
  return { center, radius: Math.hypot(a[0] - center[0], a[1] - center[1]) };
}
