// Persistent face names on face references (docs/TOPOLOGY_NAMING.md, stage 2), the OpenCascade part: finding the face a stored
// name means on the bodies a step sees, bringing a step's stored references up to date with it (face-names.js), resolving the
// steps after it again, and naming the side faces of a face Extrude after the source face's neighbours.
import { makeVertex } from 'replicad';
import { shapeFaces } from './edge-table-kernel.js';
import { namesOf } from './topology-names-kernel.js';
import { faceCandidates, facePlane, faceStillStored, namedReferences, pickCandidate, planesAgree, refreshFields } from './face-names.js';
import { resolveFeatureStep, resolvePlacement, stepReplacesResolved } from './document.js';
import { resolveSupport } from './construction.js';
import { distance } from './extrude-kernel.js';

const free = (items) => items.forEach((item) => { try { item?.delete(); } catch { /* already freed */ } });
const tuple = (vector) => { try { return vector.toTuple(); } finally { vector.delete(); } };
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const unit = (a) => { const length = Math.hypot(...a); return a.map((value) => value / length); };

// What a body's faces are, read only as far as a lookup needs: name sets from the body's names, exact centres, normals and planes
// of the faces asked about. Call release() when done.
function bodyFaces(body) {
  const sets = namesOf(body);
  let faces = null;
  const info = new Map();
  const list = () => (faces ??= shapeFaces(body.shape));
  const read = (index) => {
    if (info.has(index)) return info.get(index);
    const face = list()[index];
    let item = null;
    if (face) {
      const center = tuple(face.center);
      const planar = face.geomType === 'PLANE';
      const normal = planar ? unit(tuple(face.normalAt())) : null;
      item = { body: body.id, index, center, planar, ...(planar ? { normal, plane: facePlane(normal, center) } : {}) };
    }
    info.set(index, item);
    return item;
  };
  return { sets: sets && list().length === sets.length ? sets : null, read, release: () => { if (faces) free(faces); } };
}

// The face of `bodies` a stored name means, or null. `kind`: 'plane' (the face's plane is what counts: several faces of the name
// all in one plane are that plane) or 'face' (one face, told apart by the stored guard `stored`: { index, center } when several
// carry the name). The name is looked for on `bodyId` first, then on the other bodies (a Join or Cut since may have moved the face
// to another body), where it must be found on exactly one. -> { body, index, center, planar, normal?, plane? }
export function findNamedFace(bodies, bodyId, name, kind, stored = {}) {
  const look = (body) => {
    const faces = bodyFaces(body);
    try {
      const candidates = faces.sets ? faceCandidates(name, faces.sets, (index) => faces.read(index).center) : null;
      if (!candidates) return null;
      const items = candidates.faces.map((index) => faces.read(index)).filter(Boolean);
      if (!items.length) return null;
      if (kind === 'plane') {
        if (!items.every((item) => item.planar && planesAgree(item.plane, items[0].plane))) return null;
        return items.length === 1 ? items[0] : { ...items[0], several: true };
      }
      return pickCandidate(items, body.id === bodyId ? stored : {});
    } finally { faces.release(); }
  };
  const own = bodies.find((body) => body.id === bodyId && body.shape);
  const first = own ? look(own) : null;
  if (first) return first;
  const elsewhere = bodies.filter((body) => body !== own && body.shape && namesOf(body)).map(look).filter(Boolean);
  return elsewhere.length === 1 ? elsewhere[0] : null;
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
  for (const ref of refs) {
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
