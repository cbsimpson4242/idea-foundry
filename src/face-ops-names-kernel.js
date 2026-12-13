// Persistent face names through the face edits (docs/TOPOLOGY_NAMING.md): Press Pull (face-edit.js), Offset Face, Delete Face, Draft,
// Replace Face, Move Face and Split Face (face-ops-kernel.js). The version before these left a face-edited body unnamed; now the
// body's faces keep or get names, so a sketch, a Fillet, a Shell or another face edit picked on a face-edited body follows upstream
// edits as it does on any named body.
//
// Every name comes from OpenCascade's own history where the builder has one, and from an exact point of each face only where it has
// none:
//   - the Booleans (BRepAlgoAPI_Fuse / Cut / Common, with or without SimplifyResult, whose merges are part of the history), the
//     splitter that divides space around the body into cells (BRepAlgoAPI_Splitter: every piece of a splitting tool is Modified from
//     it) and the splitter that cuts faces in two (Split Face, a two-sided Draft), and the draft builder (BRepOffsetAPI_DraftAngle):
//     topology-names-kernel.js historyNames, each result face taking the names of every face it came from;
//   - the merge of faces of one surface that follows most of them (ShapeUpgrade_UnifySameDomain, whose history this build does not
//     expose to JavaScript): a face the merge kept as it was keeps its names (identity); every other face before the merge gives its
//     names to the one face after it that a point inside it lies on (exact distances, counted); a point on no face, or on several,
//     gives nothing (unifyNames).
// What a splitting tool stands for is said by the step (the tool's names): an extended neighbour is that neighbour (its names), a
// changed face's new surface (an offset face, a moved copy, a Replace Face target) is the face it changes, a wall built between a
// changed face and a coplanar neighbour it leaves is new (`<id>:wall:<root>&<root>`). A face that cannot be matched with certainty
// stays unnamed; nothing is guessed. Every name of the result is of the public view alone and chooses no root while a face has a name
// that version gave (topology-names.js joinedNames, JOINED_ONLY): the version before left the body unnamed, so edge names and face
// names it stored are read exactly as before, and a face it named that a face-edited face is later joined into is named after as it
// named it.
import { getOC } from 'replicad';
import { shapeFaces } from './edge-table-kernel.js';
import { faceIdentity, historyNames, sameFaceNames } from './topology-names-kernel.js';
import { derivedView, faceEditName, instanceOnly, joinedNames, nameSet, stableRoot } from './topology-names.js';
import { analyticSurface, boxDistance, exactBox, innerPoints, surfaceDistance } from './face-sample-kernel.js';

const free = (items) => items.forEach((item) => { try { item?.delete(); } catch { /* already freed */ } });

// What naming the last face edit cost (tests and tests/face-edit-naming-benchmark.js): exact distance computations, and the
// milliseconds spent naming: in the functions of this module, which the face edits also hand the history walks of their Booleans
// (topology-names-kernel.js namedBoolean's `history`) and the names of a result's one solid to; and `failures`, the naming work that
// failed and left faces unnamed (a naming failure never fails the step: the faces it would have named are left without names).
// `cover` / `coverCells`: of the distances, those Replace Face's coverNames asked, and the cells it named (its bound, COVER_TRIES).
let namingCost = { distances: 0, ms: 0, failures: 0, cover: 0, coverCells: 0 };
export const faceEditNamingCost = () => ({ ...namingCost });
// Starts counting the naming of one face edit.
export function startFaceEditNaming() { namingCost = { distances: 0, ms: 0, failures: 0, cover: 0, coverCells: 0 }; }
// A naming function's failure: counted, and its faces are left unnamed (`fallback`).
const unnamed = (fallback) => { namingCost.failures++; return fallback; };
let depth = 0;
const timed = (work) => (...args) => {
  if (depth++) { try { return work(...args); } finally { depth--; } }
  const started = performance.now();
  try { return work(...args); } finally { depth--; namingCost.ms += performance.now() - started; }
};
// One exact distance tool for a shape, asked for points: -> (p) -> { value } (the distance). `tools`: the list to free afterwards.
function distanceTool(shape, tools) {
  const oc = getOC();
  const tool = new oc.BRepExtrema_DistShapeShape();
  tools.push(tool);
  tool.LoadS1(shape.wrapped);
  return (p) => {
    namingCost.distances++;
    const gp = new oc.gp_Pnt(...p), maker = new oc.BRepBuilderAPI_MakeVertex(gp), vertex = maker.Vertex();
    try {
      tool.LoadS2(vertex);
      if (!tool.Perform() || tool.NbSolution() < 1) return { value: Infinity };
      return { value: tool.InnerSolution() ? 0 : tool.Value() };
    } finally { vertex.delete(); maker.delete(); gp.delete(); }
  };
}

// The naming of one face edit of `shape`, whose faces carry `sets` (by shapeFaces index), for step `featureId`; `rank`: a step's
// position in the timeline (the root a new face is named after, topology-names.js stableRoot). Null when the body has no names:
// then nothing is named and nothing is computed (as before).
export const faceEditNaming = timed(function faceEditNaming(shape, sets, featureId, rank) {
  if (!sets) return null;
  const faces = shapeFaces(shape);
  let find;
  try { find = faceIdentity(faces); } catch (error) { free(faces); throw error; }
  return {
    featureId, rank, sets,
    // The names of a face of `shape` (or a face IsSame one), or null.
    setOf(face) { const index = find(face.wrapped ?? face); return index >= 0 ? sets[index] ?? null : null; },
    // The name a wall between changed face `face` and its coplanar neighbour `other` gets (after both), or null.
    wallSet(face, other) {
      const from = [this.setOf(face), this.setOf(other)];
      const roots = from.map((set) => stableRoot(set, rank));
      if (!roots.every(Boolean)) return null;
      const name = faceEditName(featureId, 'wall', roots);
      return name ? instanceMarkedAfter([name], from) : null;
    },
    // The name of a piece of a face cut in two on side `role` ('front' or 'back') of the tool, or null (also for no role).
    pieceName(set, role) { const root = role ? stableRoot(set, rank) : null; const name = root ? faceEditName(featureId, role, [root]) : null; return name ? instanceMarkedAfter([name], [set])[0] : null; },
    dispose() { free(faces); },
  };
});

// A new face's names after faces `from`: of the names version 22 did not give (INSTANCE_ONLY) where one of those faces has none it
// gave (a pattern's or a Mirror's copy's face: version 22 left the new face unnamed), else as they are (joinedNames marks them later).
const instanceMarkedAfter = (names, from) => (derivedView(from) === 'instance' ? instanceOnly(names) : names);
// Names through a splitter or Boolean `builder`: `inputs` [{ shape, names }] as historyNames takes them, where a single face may stand
// with one set (`{ shape: face, set }`). -> names by face of `result`, or null.
export const builderNames = timed(function builderNames(builder, inputs, result) {
  const list = inputs.filter((input) => input && (input.names || input.set)).map((input) => (input.set ? { shape: input.shape, names: [input.set] } : input));
  if (!list.length) return null;
  try { return historyNames(builder, list, result); } catch { return unnamed(null); }
});
// Names through the draft builder (BRepOffsetAPI_DraftAngle, a BRepBuilderAPI_ModifyShape): as historyNames, and a face its Modified
// list says nothing about (a drafted face is not listed there) takes the names of the face whose ModifiedShape it is. -> names by
// face of `result`, or null.
export const draftNames = timed(function draftNames(drafter, shape, names, result) {
  if (!names) return null;
  const made = shapeFaces(result), own = shapeFaces(shape);
  try {
    const find = faceIdentity(made);
    const out = made.map(() => new Set());
    const add = (wrapped, set) => { const at = find(wrapped); if (at >= 0) for (const name of set) out[at].add(name); return at >= 0; };
    own.forEach((face, index) => {
      const set = names[index];
      if (!set || add(face.wrapped, set) || drafter.IsDeleted(face.wrapped)) return;
      const list = drafter.Modified(face.wrapped);
      let listed = false;
      try { while (list.Size() > 0) { const item = list.First(); try { listed = add(item, set) || listed; } finally { item.delete(); } list.RemoveFirst(); } } finally { list.delete(); }
      if (!listed) { const modified = drafter.ModifiedShape(face.wrapped); try { add(modified, set); } finally { modified.delete(); } }
    });
    const named = out.map((set) => nameSet([...set]));
    return named.some(Boolean) ? named : null;
  } catch { return unnamed(null); } finally { free(made); free(own); }
});
// The names of `to`, a solid of `from` (topology-names-kernel.js sameFaceNames), counted as naming work.
export const solidNames = timed(function solidNames(from, names, to) { return names ? sameFaceNames(from, names, to) : null; });
// The names of the faces of `parts`, shapes made of faces of `whole` (its cells), from `names`, the names of `whole`'s faces. -> a Map
// (part -> names by face of the part, or null); empty (every part unnamed) when naming them fails.
export const partNames = timed(function partNames(whole, names, parts) {
  const out = new Map();
  if (!names) return out;
  let faces = [];
  try {
    faces = shapeFaces(whole);
    const find = faceIdentity(faces);
    for (const part of parts) {
      const own = shapeFaces(part);
      try {
        const list = own.map((face) => { const index = find(face.wrapped); return index >= 0 ? names[index] ?? null : null; });
        out.set(part, list.some(Boolean) ? list : null);
      } finally { free(own); }
    }
    return out;
  } catch { return unnamed(new Map()); } finally { free(faces); }
});

// The names of `after`, the merge of faces of one surface of `before` (ShapeUpgrade_UnifySameDomain, which hands no history to
// JavaScript), from the names `names` of `before`: a face kept as it was keeps its names; the face a point inside a face before the
// merge lies on (exactly one face of `after` among those the merge made, by its box and surface, then an exact distance) takes that
// face's names.
// -> names by face of `after`, or null.
export const unifyNames = timed(function unifyNames(before, names, after) {
  if (!names) return null;
  const source = shapeFaces(before), made = shapeFaces(after), tools = [];
  try {
    const find = faceIdentity(made);
    const out = made.map(() => new Set());
    const kept = new Set(), moved = [];
    source.forEach((face, index) => {
      const at = find(face.wrapped);
      if (at >= 0) { kept.add(at); for (const name of names[index] ?? []) out[at].add(name); } else if (names[index]) moved.push(index);
    });
    const open = made.flatMap((_, at) => (kept.has(at) ? [] : [at]));
    if (moved.length && open.length) {
      // A face after the merge is asked only when its surface (an analytic plane, cylinder or sphere; any other surface always) passes
      // through the point and its box holds it.
      const boxes = new Map(open.map((at) => [at, exactBox(made[at])]));
      const surfaces = new Map(open.map((at) => [at, analyticSurface(made[at])]));
      const toolOf = new Map();
      const distance = (at, p) => { if (!toolOf.has(at)) toolOf.set(at, distanceTool(made[at], tools)); return toolOf.get(at)(p); };
      for (const index of moved) {
        const own = [];
        let point;
        try { [point] = innerPoints(source[index], distanceTool(source[index], own), 1); } finally { free(own); }
        if (!point) continue;
        const tolerance = 1e-6 * Math.max(1, Math.hypot(...point));
        const on = open.filter((at) => boxes.get(at) && boxDistance(boxes.get(at), point) <= 10 * tolerance && (surfaceDistance(surfaces.get(at), point) ?? 0) <= 10 * tolerance && distance(at, point).value <= tolerance);
        if (on.length === 1) for (const name of names[index]) out[on[0]].add(name);
      }
    }
    const result = out.map((set) => nameSet([...set]));
    return result.some(Boolean) ? result : null;
  } finally { free(tools); free(source); free(made); }
});

// Replace Face: the target's pieces in the divided space carry COVER (never a name, and never left on a face) until each is given
// the names of the replaced faces its cell lies against (coverNames), so a piece that covers one of them carries that one's names only.
export const COVER = '\u001fcover';
// The names of the faces of `cell` (`list`, by face of the cell), with COVER replaced by the names (`sets`, by replaced face) of the
// replaced faces the cell lies against: those of which a point (`samples`: { p, n, at }, `at` the face's index), moved `eps` off the face
// to the cell's side (`side`, 'outside' along the normal or 'inside'), lies in the cell (`within`: the cell's box holds it; then an exact
// distance, counted). With one replaced face no point is asked. A replaced face is asked about with at most COVER_TRIES of its points
// (those the cell's box holds, in order): so a cell costs at most COVER_TRIES exact distances per replaced face, whatever the number of
// points a face is sampled with. A face against the cell is found by its first point there in every case the tests measure (one
// distance per face a piece covers, twelve replaced faces apart, side by side or one face's strips); one that is not found by then
// gives the piece none of its names (fewer names, never another face's). Naming that fails leaves the pieces unnamed (counted). -> the
// names.
export const COVER_TRIES = 3;
export const coverNames = timed(function coverNames(list, cell, { samples, sets, side, eps, within }) {
  if (!list?.some((set) => set?.includes(COVER))) return list;
  const tools = [];
  namingCost.coverCells++;
  const given = (names) => list.map((set) => (set?.includes(COVER) ? nameSet([...set.filter((name) => name !== COVER), ...names]) : set));
  try {
    const against = new Set();
    if (sets.length === 1) against.add(0);
    else {
      const sign = side === 'outside' ? 1 : -1;
      const tries = new Map();
      let distance = null;
      for (const { p, n, at } of samples) {
        if (against.has(at) || (tries.get(at) ?? 0) >= COVER_TRIES) continue;
        const q = p.map((value, axis) => value + sign * n[axis] * eps);
        if (!within(q)) continue;
        tries.set(at, (tries.get(at) ?? 0) + 1);
        distance ??= distanceTool(cell, tools);
        namingCost.cover++;
        if (distance(q).value === 0) against.add(at);
      }
    }
    return given([...against].flatMap((at) => sets[at] ?? []));
  } catch { return unnamed(given([])); } finally { free(tools); }
});

// `names` (by face of `shape`) with one more name for some faces of `shape`: `added` [{ face, name }] (a face of `shape`, by identity).
// -> the names, or null (every face unnamed) when naming them fails.
export const withNames = timed(function withNames(shape, names, added) {
  if (!added.some((item) => item.name)) return names;
  let faces = [];
  try {
    faces = shapeFaces(shape);
    const find = faceIdentity(faces);
    const out = names ? [...names] : faces.map(() => null);
    for (const { face, name } of added) {
      const index = name ? find(face.wrapped) : -1;
      if (index >= 0) out[index] = nameSet([...(out[index] ?? []), name]);
    }
    return out.some(Boolean) ? out : null;
  } catch { return unnamed(null); } finally { free(faces); }
});
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const tuple = (vector) => { try { return vector.toTuple(); } finally { vector.delete(); } };
// Which side of a splitting plane (`origin`, unit `normal`) a piece of a face cut by it lies on. The piece lies wholly on one side of
// the plane that cut it, so every point of its outline is on that side or on the plane: the outline point farthest from the plane
// (each edge's ends and middle, exact) tells it. -> 'front' (the side the normal points to), 'back', or null when that cannot be told.
export const planeSide = timed(function planeSide(piece, origin, normal) {
  const edges = piece.edges;
  try {
    let far = 0, size = 1;
    for (const edge of edges) for (const t of [0, 0.5, 1]) {
      const point = tuple(edge.pointAt(t));
      size = Math.max(size, ...point.map(Math.abs));
      const along = dot(point.map((value, axis) => value - origin[axis]), normal);
      if (Math.abs(along) > Math.abs(far)) far = along;
    }
    return far > 1e-7 * size ? 'front' : far < -1e-7 * size ? 'back' : null;
  } catch { return null; } finally { free(edges); }
});
// Which side of a splitting face `tool` a piece of a face cut by it lies on: a point inside the piece, the nearest point of the tool
// to it and the tool's normal there; the point must lie straight along that normal (not past the tool's edge). Exact distances
// (counted). -> 'front', 'back' or null.
export const faceSide = timed(function faceSide(piece, tool) {
  const oc = getOC(), own = [];
  try {
    const [p] = innerPoints(piece, distanceTool(piece, own), 1);
    if (!p) return null;
    const measure = new oc.BRepExtrema_DistShapeShape();
    own.push(measure);
    measure.LoadS1(tool.wrapped);
    namingCost.distances++;
    const gp = new oc.gp_Pnt(...p), maker = new oc.BRepBuilderAPI_MakeVertex(gp), vertex = maker.Vertex();
    let foot = null, value = 0;
    try {
      measure.LoadS2(vertex);
      if (measure.Perform() && measure.NbSolution() >= 1 && !measure.InnerSolution()) {
        value = measure.Value();
        const point = measure.PointOnShape1(1);
        try { foot = [point.X(), point.Y(), point.Z()]; } finally { point.delete(); }
      }
    } finally { vertex.delete(); maker.delete(); gp.delete(); }
    if (!foot || !(value > 0)) return null;
    const n = tuple(tool.normalAt(foot));
    const along = dot(p.map((coordinate, axis) => coordinate - foot[axis]), n);
    if (Math.abs(along) < (1 - 1e-6) * value) return null;
    return along > 0 ? 'front' : 'back';
  } catch { return null; } finally { free(own); }
});

// The names a face edit's result carries: every name of the public view alone (the version before left the body unnamed), choosing
// no root beside a name that version gave (joinedNames).
export const finishedNames = (names) => {
  const out = names ? names.map(joinedNames) : null;
  return out?.some(Boolean) ? out : null;
};
