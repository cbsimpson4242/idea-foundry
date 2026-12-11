// Persistent face names on face references (docs/TOPOLOGY_NAMING.md, stage 2), the OpenCascade part: finding the face a stored
// name means on the bodies a step sees, bringing a step's stored references up to date with it (face-names.js), resolving the
// steps after it again, and naming the side faces of a face Extrude after the source face's neighbours.
import { makeVertex } from 'replicad';
import { shapeFaces } from './edge-table-kernel.js';
import { namesOf } from './topology-names-kernel.js';
import { extrudeOnFaces, faceCandidates, faceNameIndex, facePlane, faceStillStored, namedReferences, pickCandidate, planesAgree, refreshFields } from './face-names.js';
import { isCopyId } from './move-refs.js';
import { resolveFeatureStep, resolvePlacement, stepReplacesResolved } from './document.js';
import { resolveSupport } from './construction.js';
import { distance } from './extrude-kernel.js';

const free = (items) => items.forEach((item) => { try { item?.delete(); } catch { /* already freed */ } });
const tuple = (vector) => { try { return vector.toTuple(); } finally { vector.delete(); } };
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const unit = (a) => { const length = Math.hypot(...a); return a.map((value) => value / length); };
const isVector = (value) => Array.isArray(value) && value.length === 3 && value.every(Number.isFinite);

// What a body's faces are, kept per body shape (the shape never changes under a body record, and a step that changes a body makes a
// new shape), so the names are indexed once per shape rather than once per reference and per rebuild: the name index of its name
// sets, and the exact centre, normal and plane of each face asked about (plain values: nothing to free).
const shapeFacts = new WeakMap();
function factsOf(body) {
  const sets = namesOf(body);
  if (!sets) return null;
  let facts = shapeFacts.get(body.shape);
  if (!facts || facts.sets !== sets) {
    facts = { sets, index: faceNameIndex(sets), info: new Map(), planes: new Map() };
    shapeFacts.set(body.shape, facts);
  }
  return facts;
}
// The facts of faces `indices` of `body` (one walk of its faces for those not yet read). -> items by index (null: no such face).
function faceInfo(body, facts, indices) {
  const missing = indices.filter((index) => !facts.info.has(index));
  if (missing.length) {
    const faces = shapeFaces(body.shape);
    try {
      for (const index of missing) {
        const face = faces[index];
        let item = null;
        if (face) {
          const center = tuple(face.center);
          const planar = face.geomType === 'PLANE';
          const normal = planar ? unit(tuple(face.normalAt())) : null;
          item = { body: body.id, index, center, planar, ...(planar ? { normal, plane: facePlane(normal, center) } : {}) };
        }
        facts.info.set(index, item);
      }
    } finally { free(faces); }
  }
  return indices.map((index) => facts.info.get(index));
}
// Only the planes of faces `indices` of `body` (what a plane reference compares): read from a point of the face and its normal,
// without the face's exact centre (an integral over its area, the costly part of faceInfo). -> { body, index, planar, plane? }.
function facePlanes(body, facts, indices) {
  const missing = indices.filter((index) => !facts.planes.has(index) && !facts.info.has(index));
  if (missing.length) {
    const faces = shapeFaces(body.shape);
    try {
      for (const index of missing) {
        const face = faces[index];
        let item = null;
        if (face) {
          const planar = face.geomType === 'PLANE';
          const point = planar ? tuple(face.pointOnSurface(0.5, 0.5)) : null;
          item = { body: body.id, index, planar, ...(planar ? { plane: facePlane(unit(tuple(face.normalAt(point))), point) } : {}) };
        }
        facts.planes.set(index, item);
      }
    } finally { free(faces); }
  }
  return indices.map((index) => facts.info.get(index) ?? facts.planes.get(index));
}
// Whether `point`, taken onto a flat face's plane (as a Hole's point is), lies on face `item` of `body` (a curved face: the point
// itself). Exact (BRepExtrema), within a micrometre-scale tolerance.
function contains(body, item, point) {
  const target = item.planar ? point.map((value, axis) => value - dot(point.map((v, a) => v - item.center[a]), item.normal) * item.normal[axis]) : point;
  const faces = shapeFaces(body.shape);
  try {
    const face = faces[item.index];
    if (!face) return false;
    const vertex = makeVertex(target);
    try { return distance(vertex, face) <= 1e-6 * Math.max(1, ...target.map(Math.abs)); } finally { vertex.delete(); }
  } catch { return false; } finally { free(faces); }
}

// Does `body` carry on the faces of body `id` that no longer exists under its id? Only a body that `id` went into (its lineage names
// `id`: a Join that kept another body's id, a Combine), never a copy of it (Create Copy keeps the names on the copy and its lineage
// names the source; its id, or one in its lineage, is `<move>:copy:<id>`) nor a sibling body made by the same step (`<step>.2`,
// whose lineage does not name `id`).
const successorOf = (body, id) => (body.lineage ?? []).includes(id) && ![body.id, ...(body.lineage ?? [])].some((other) => isCopyId(other) && other.endsWith(`:copy:${id}`));
// The bodies a reference to body `bodyId` may find its face on: that body while it exists, else the bodies it went into.
function bodiesFor(bodies, bodyId) {
  const own = bodies.find((body) => body.id === bodyId && body.shape);
  return own ? { own, others: [] } : { own: null, others: bodies.filter((body) => body.shape && successorOf(body, bodyId)) };
}

// The face of `bodies` a stored name means, or null (today's guard then decides, and gives the repairable error where the face is
// gone). `kind`: 'plane' (the face's plane is what counts: several faces of the name all in one plane are that plane) or 'face'
// (one face, told apart by the stored guard `stored`: { index, center, point? }, pickCandidate). The name is looked for on `bodyId`
// while that body exists, and only there; when it no longer exists under its id, on the bodies it went into (successorOf), where
// it must be found on exactly one. -> { body, index, center, planar, normal?, plane? }
export function findNamedFace(bodies, bodyId, name, kind, stored = {}) {
  const look = (body, own) => {
    const facts = factsOf(body);
    const candidates = facts ? faceCandidates(name, facts.index, (index) => faceInfo(body, facts, [index])[0]?.center ?? [0, 0, 0]) : null;
    if (!candidates) return null;
    if (kind === 'plane') {
      if (candidates.guarded) return null; // the stored plane is today's guard
      const planes = facePlanes(body, facts, candidates.faces);
      if (!planes.length || !planes.every((item) => item?.planar && planesAgree(item.plane, planes[0].plane))) return null;
      return planes.length === 1 ? planes[0] : { ...planes[0], several: true };
    }
    const items = faceInfo(body, facts, candidates.faces).filter(Boolean);
    if (!items.length) return null;
    return pickCandidate(items, own ? stored : { ...stored, index: undefined }, { guarded: Boolean(candidates.guarded), contains: (item, point) => contains(body, item, point) });
  };
  const { own, others } = bodiesFor(bodies, bodyId);
  if (own) return look(own, true);
  const found = others.map((body) => look(body, false)).filter(Boolean);
  return found.length === 1 ? found[0] : null;
}
// Every face that carries a stored name (no stored order) on the body of a face Extrude's face (as findNamedFace finds the body):
// the face, or the pieces of a face split since. -> items ordered along the axis their centres spread on, or null.
function namedFaces(bodies, bodyId, name) {
  const look = (body) => {
    const facts = factsOf(body);
    const candidates = facts ? faceCandidates(name, facts.index, () => [0, 0, 0]) : null;
    if (!candidates || candidates.guarded) return null;
    const items = faceInfo(body, facts, candidates.faces);
    return items.every(Boolean) ? items : null;
  };
  const { own, others } = bodiesFor(bodies, bodyId);
  const found = own ? [look(own)].filter(Boolean) : others.map(look).filter(Boolean);
  if (found.length !== 1) return null;
  const items = found[0];
  const spread = [0, 1, 2].map((axis) => Math.max(...items.map((item) => item.center[axis])) - Math.min(...items.map((item) => item.center[axis])));
  const axis = spread.indexOf(Math.max(...spread));
  return [...items].sort((a, b) => a.center[axis] - b.center[axis] || a.index - b.index);
}

// A step's named references brought up to date with the faces they name on `bodies` (the bodies the step sees). `history`: the
// resolved steps before it (to resolve a plane reference as its stored values give it). -> { raw, fields } (the step's recipe with
// its references moved onto their faces, and just the fields that changed), or null when every named reference is still where it
// was stored, or its face is not found (today's guard then decides).
export function refreshStep(feature, bodies, history) {
  let raw = feature;
  while (raw?.movedBy) raw = raw.before;
  const refs = namedReferences(raw);
  if (!refs.length) return null;
  let next = raw;
  // A face Extrude's faces stored without an order are taken by name together: every face that carries the name now.
  const groups = new Map();
  for (const ref of refs) {
    if (ref.position === undefined || ref.name.of !== undefined) continue;
    const key = JSON.stringify([ref.body, ref.name.faces]);
    (groups.get(key) ?? groups.set(key, []).get(key)).push(ref);
  }
  for (const group of groups.values()) {
    let faces = null;
    try { faces = namedFaces(bodies, group[0].body, group[0].name); } catch { faces = null; }
    if (!faces || !faces.every((item) => item.planar)) continue; // not found, or not flat: today's guard reports it
    const assigned = new Map();
    const left = [...faces];
    const take = (test) => { const at = left.findIndex(test); return at < 0 ? null : left.splice(at, 1)[0]; };
    for (const ref of group) { const kept = take((item) => faceStillStored(ref.stored, item, ref.body)); if (kept) assigned.set(ref.position, kept); }
    let moved = false;
    for (const ref of group) {
      if (assigned.has(ref.position) || !left.length) continue;
      const onPoint = isVector(ref.stored.center) ? take((item) => contains(bodies.find((body) => body.id === item.body), item, ref.stored.center)) : null;
      assigned.set(ref.position, onPoint ?? left.shift());
      moved = true;
    }
    if (!moved && !left.length && assigned.size === group.length) continue; // every face where it was stored
    next = extrudeOnFaces(next, group.map((ref) => ref.position), assigned, left);
  }
  for (const ref of refs) {
    if (ref.position !== undefined && ref.name.of === undefined) continue;
    let found = null;
    try { found = findNamedFace(bodies, ref.body, ref.name, ref.kind, ref.stored); } catch { found = null; }
    if (!found) continue;
    if (ref.kind === 'plane') {
      let current = null;
      try { current = ref.slot === null ? resolvePlacement(ref.ref, history) : resolveSupport(ref.ref, { before: history }); } catch { current = null; }
      if (current && planesAgree(current, found.plane)) continue;
    } else {
      if (ref.flat && !found.planar) continue; // a face Extrude's face must be flat: today's guard reports it
      if (faceStillStored(ref.stored, found, ref.body)) continue;
    }
    next = ref.patch(next, found);
  }
  return next === raw ? null : { raw: next, fields: refreshFields(raw, next) };
}

// The resolved steps from `index` on, resolved again (document.js resolveFeatureStep) with step `index` replaced by `raw`: what the
// interface will resolve once it has the brought-up-to-date recipe. `before`: the steps before `index` as step `index` sees them
// (kernel.js historyBefore: a later Move of sketches undone). A sketch moved by a later Move is resolved from its own recipe and
// moved again by that Move. -> { list (the whole resolved list), failures: Map(step id -> message) }; a step that no longer resolves
// keeps its old entry, and is reported as failed when it is reached.
export function reresolveFrom(features, index, raw, before) {
  let working = [...before];
  const ids = new Set(features.map((feature) => feature.id));
  const failures = new Map();
  for (let at = index; at < features.length; at++) {
    let step = at === index ? raw : features[at];
    while (step?.movedBy) step = step.before;
    const target = stepReplacesResolved(step) ? working.slice() : working;
    try {
      resolveFeatureStep(step, target, ids);
      working = target;
    } catch (error) {
      failures.set(step.id, error instanceof Error ? error.message : String(error));
      working.push(features[at]);
    }
  }
  return { list: working, failures };
}

// Names for the side faces of a face Extrude's tool: each side swept from an edge of the source face is named after the body face
// across that edge, `<feature id>:side:<its names joined by |>` (a side of a straight wall only: square to the extrusion and lying
// over the edge). `names`: the tool's names so far (its caps, extrudeNames), completed in place. `face`: the source face (a face of
// `body`), `direction`: the unit extrusion direction.
export function nameFaceExtrudeSides(featureId, tool, names, face, body, direction) {
  const sets = namesOf(body);
  if (!sets) return names;
  const bodyFaceList = shapeFaces(body.shape);
  const sourceEdges = face.edges;
  const toolFaces = shapeFaces(tool);
  try {
    if (bodyFaceList.length !== sets.length) return names;
    const self = bodyFaceList.findIndex((item) => item.wrapped.IsSame(face.wrapped));
    // The body face across each edge of the source face.
    const held = [];
    const owners = new Map();
    bodyFaceList.forEach((item, index) => {
      if (index === self) return;
      for (const edge of item.edges) { held.push(edge); (owners.get(edge.hashCode) ?? owners.set(edge.hashCode, []).get(edge.hashCode)).push({ edge, index }); }
    });
    let across;
    try {
      across = sourceEdges.map((edge) => {
        const found = [...new Set((owners.get(edge.hashCode) ?? []).filter((entry) => entry.edge.isSame(edge)).map((entry) => entry.index))];
        return found.length === 1 ? sets[found[0]] : null;
      });
    } finally { free(held); }
    const centre = tuple(face.center);
    const out = names ? [...names] : toolFaces.map(() => null);
    toolFaces.forEach((side, index) => {
      if (out[index]) return;
      try {
        const point = tuple(side.pointOnSurface(0.5, 0.5));
        const normal = tuple(side.normalAt(point));
        if (Math.abs(dot(normal, direction)) > 1e-9) return;
        const lift = dot(point.map((value, axis) => value - centre[axis]), direction);
        const foot = point.map((value, axis) => value - lift * direction[axis]);
        const vertex = makeVertex(foot);
        let edges;
        try { edges = sourceEdges.flatMap((edge, at) => (distance(vertex, edge) <= 1e-6 * Math.max(1, ...foot.map(Math.abs)) ? [at] : [])); }
        finally { vertex.delete(); }
        if (edges.length !== 1 || !across[edges[0]]) return;
        out[index] = [`${featureId}:side:${across[edges[0]].join('|')}`];
      } catch { /* left unnamed */ }
    });
    return out.some(Boolean) ? out : names;
  } finally { free(bodyFaceList); free(sourceEdges); free(toolFaces); }
}
