// Persistent face names on face references (docs/TOPOLOGY_NAMING.md, stage 2), the OpenCascade part: finding the face a stored
// name means on the bodies a step sees, bringing a step's stored references up to date with it (face-names.js), resolving the
// steps after it again, and naming the side faces of a face Extrude after the source face's neighbours.
import { getOC, makeVertex } from 'replicad';
import { shapeFaces } from './edge-table-kernel.js';
import { namesOf } from './topology-names-kernel.js';
import { INSTANCE_VIEW, besideNames } from './topology-names.js';
import { extrudeOnFaces, faceCandidates, faceNameIndex, facePlane, faceStillStored, insideExtent, namedReferences, pickCandidate, planesAgree, refreshFields, withinSize } from './face-names.js';
import { resolveFeatureStep, resolvePlacement, stepReplacesResolved } from './document.js';
import { resolveSupport } from './construction.js';
import { distance } from './extrude-kernel.js';
import { surfaceAxis } from './display-kernel.js';
import { frameOf, isValidPlane } from './frames.js';

const free = (items) => items.forEach((item) => { try { item?.delete(); } catch { /* already freed */ } });
const tuple = (vector) => { try { return vector.toTuple(); } finally { vector.delete(); } };
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const unit = (a) => { const length = Math.hypot(...a); return a.map((value) => value / length); };
const isVector = (value) => Array.isArray(value) && value.length === 3 && value.every(Number.isFinite);

// An exception while a named reference is looked for. The step still takes the rule an error calls for (a Move's, an Align's or a
// construction snapshot's reference: the strict rule; any other: today's guard), so the model gives what it would without the name;
// only an exception is reported, never an ordinary outcome (an item gone, a face no longer flat). Warned once per distinct message
// (`where`: the step or the lookup, `ref`: the reference) and counted in `lookupErrors`, which the tests read to fail on an error
// where none is expected (tests/lookup-error-helpers.js).
export const lookupErrors = { count: 0, messages: [] };
const warnedLookups = new Set();
export function reportLookupError(where, ref, error) {
  const what = ref ? `${ref.entity ?? ref.kind ?? 'item'} on ${ref.body ?? 'a body'}` : 'a reference';
  const message = `Named reference lookup (${where}, ${what}): ${error instanceof Error ? error.message : String(error)}`;
  lookupErrors.count++;
  if (lookupErrors.messages.length < 100) lookupErrors.messages.push(message);
  if (warnedLookups.has(message) || warnedLookups.size >= 100) return;
  warnedLookups.add(message);
  console.warn(message);
}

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
// What a Move's or a construction step's reference reads of face `index` of `body` (reference-names-kernel.js): its facts (faceInfo)
// and the axis of its surface of revolution (display-kernel.js surfaceAxis, null for any other surface), kept with the shape's facts,
// so the body's faces are walked once per shape, not once per reference. -> { body, index, center, planar, normal?, plane?, axis,
// count (the body's face count) }, or null (no such face, or a body without names).
export function faceFacts(body, index) {
  const facts = factsOf(body);
  if (!facts) return null;
  const [info] = faceInfo(body, facts, [index]);
  if (!info) return null;
  facts.axes ??= new Map();
  if (!facts.axes.has(index)) {
    const faces = shapeFaces(body.shape);
    try { facts.axes.set(index, faces[index] ? surfaceAxis(faces[index]) : null); } finally { free(faces); }
  }
  return { ...info, axis: facts.axes.get(index), count: facts.sets.length };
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

// Does `body` carry on the faces of body `id` that no longer exists under its id? A body that `id` went into: its lineage names `id`
// (a Join that kept another body's id). A copy never carries them: Create Copy names a copy's faces under the copy's id
// (topology-names.js copyNames), so a copy of `id`, or of a body `id` went into, does not carry `id`'s names. A piece split off `id`
// (`<id>.2`: a Cut or Split cut the body in two, and the piece that kept the id went on into another body) names `id` in its lineage
// too, but it is a sibling of the face's body rather than its continuation: `sibling`, taken only where the reference's stored point
// lies on the face found. (Combine records only its target in a lineage and keeps no face names: its results are unnamed.)
const lineageOf = (body) => [body.id, ...(body.lineage ?? [])];
const successorOf = (body, id) => (body.lineage ?? []).includes(id);
const siblingOf = (body, id) => lineageOf(body).some((other) => other.startsWith(`${id}.`) && /^\d+$/.test(other.slice(id.length + 1)));
// The bodies a reference to body `bodyId` may find its face on: that body while it exists, else the bodies it went into, each with
// whether it is a sibling piece.
function bodiesFor(bodies, bodyId) {
  const own = bodies.find((body) => body.id === bodyId && body.shape);
  if (own) return { own, others: [] };
  return { own: null, others: bodies.filter((body) => body.shape && successorOf(body, bodyId)).map((body) => ({ body, sibling: siblingOf(body, bodyId) })) };
}

// Does `body` have face names in the view a stored face name is read against? The views are faceCandidates' own: `full: 23` all of the
// public names, `full: true` version 22's public names, a name without the mark the release's names together with the earlier view's
// (the names a body had before the Shell and Thread names, kept for unmarked names only). Where it has none, a name that is not found
// says nothing about the face (a step not named yet made the body last, or the release leaves it unnamed): today's guard decides as it
// always did (reference-names-kernel.js).
export function faceNamesInView(body, name) {
  const facts = factsOf(body);
  return facts ? namesInView(facts.index, name) : false;
}
// The names face `index` of `body` carries in the view a stored name `name` is read against (faceCandidates' view: an unmarked name
// also against the earlier view), or null where it carries none there (or the body has no names).
export function faceNamesAt(body, name, index) {
  const facts = factsOf(body);
  if (!facts) return null;
  const built = facts.index;
  const view = name.full === INSTANCE_VIEW ? built : name.full ? built.main ?? built : built.prior ?? built;
  const names = [...(view.sets[index] ?? []), ...(name.full ? [] : view.earlier?.[index] ?? [])];
  return names.length ? names : null;
}
// The same on a body's face name index (face-names.js faceNameIndex).
function namesInView(built, name) {
  if (name.full === INSTANCE_VIEW) return built.sets.some(Boolean);
  if (name.full) return (built.main ?? built).sets.some(Boolean);
  const view = built.prior ?? built;
  return view.sets.some(Boolean) || Boolean(view.earlier?.some(Boolean));
}

// The face of `bodies` a stored name means, or null (today's guard then decides, and gives the repairable error where the face is
// gone). `kind`: 'plane' (the face's plane is what counts: several faces of the name all in one plane are that plane) or 'face'
// (one face, told apart by the stored guard `stored`: { index, center, point? }, pickCandidate). The name is looked for on `bodyId`
// while that body exists, and only there; when it no longer exists under its id, on the bodies it went into (successorOf), where
// it must be found on exactly one. A face reference stores a point (a Hole's point, else the stored centre): found on several, or
// after the body was cut in two (a sibling piece is among those bodies), only the face that point lies on, so a point where the cut
// took the face away finds nothing. A plane reference stores no point: found on one body (never a sibling piece), that face's plane.
// -> { body, index, center, planar, normal?, plane? }
export function findNamedFace(bodies, bodyId, name, kind, stored = {}) {
  const look = (body, own, sibling = false) => {
    const facts = factsOf(body);
    const candidates = facts ? faceCandidates(name, facts.index, (index) => faceInfo(body, facts, [index])[0]?.center ?? [0, 0, 0]) : null;
    if (!candidates) return null;
    if (kind === 'plane') {
      if (candidates.guarded || sibling) return null; // the stored plane is today's guard
      const planes = facePlanes(body, facts, candidates.faces);
      if (!planes.length || !planes.every((item) => item?.planar && planesAgree(item.plane, planes[0].plane))) return null;
      return planes.length === 1 ? planes[0] : { ...planes[0], several: true };
    }
    const items = faceInfo(body, facts, candidates.faces).filter(Boolean);
    if (!items.length) return null;
    const found = pickCandidate(items, own ? stored : { ...stored, index: undefined }, { guarded: Boolean(candidates.guarded), contains: (item, point) => contains(body, item, point) });
    if (found && sibling) {
      const point = isVector(stored.point) ? stored.point : stored.center;
      if (!isVector(point) || !contains(body, found, point)) return null;
    }
    return found;
  };
  const { own, others } = bodiesFor(bodies, bodyId);
  if (own) return look(own, true);
  const found = others.map(({ body, sibling }) => look(body, false, sibling)).filter(Boolean);
  // Found on several of the bodies it went into, or the body was cut in two before it went into another (a sibling piece is among
  // them): only the face the stored point lies on. A point on neither piece (where the cut took the face away) finds nothing.
  // (A plane reference stores no point and never takes a sibling piece: found on one body, it is that face's plane.)
  if (found.length === 1 && (kind === 'plane' || !others.some((other) => other.sibling))) return found[0];
  if (!found.length || kind === 'plane') return null;
  const point = isVector(stored.point) ? stored.point : stored.center;
  const on = isVector(point) ? found.filter((item) => contains(bodies.find((body) => body.id === item.body), item, point)) : [];
  return on.length === 1 ? on[0] : null;
}
// The exact box of faces `indices` of `body`, [[min], [max]] (a face Extrude face's stored `bounds`): from the face's geometry
// (BRepBndLib::AddOptimal, without its triangulation, which replicad's boundingBox would use and widen, and without the shape's
// tolerance), so a piece of a face is never outside the box the face had by more than rounding.
function faceBounds(body, facts, indices) {
  facts.bounds ??= new Map();
  const missing = indices.filter((index) => !facts.bounds.has(index));
  if (missing.length) {
    const oc = getOC();
    const faces = shapeFaces(body.shape);
    try {
      for (const index of missing) {
        const face = faces[index];
        let bounds = null;
        if (face) {
          const box = new oc.Bnd_Box();
          try {
            oc.BRepBndLib.AddOptimal(face.wrapped, box, false, false);
            if (!box.IsVoid()) {
              const low = box.CornerMin(), high = box.CornerMax();
              bounds = [[low.X(), low.Y(), low.Z()], [high.X(), high.Y(), high.Z()]];
              low.delete(); high.delete();
              if (!bounds.flat().every(Number.isFinite)) bounds = null;
            }
          } finally { box.delete(); }
        }
        facts.bounds.set(index, bounds);
      }
    } finally { free(faces); }
  }
  return indices.map((index) => facts.bounds.get(index));
}
// Points of the outline of faces `indices` of `body` (each edge's ends, quarter points and middle, exact): how far apart a face's
// points lie, wherever the face has been moved or turned.
function outlinePoints(body, indices) {
  const faces = shapeFaces(body.shape);
  try {
    return indices.flatMap((index) => {
      const face = faces[index];
      if (!face) return [];
      const edges = face.edges;
      try { return edges.flatMap((edge) => [0, 0.25, 0.5, 0.75, 1].map((t) => tuple(edge.pointAt(t)))); } finally { free(edges); }
    });
  } finally { free(faces); }
}
// Found faces with their exact boxes (measured only where a box is compared or stored).
function measured(bodies, items) {
  return items.map((item) => {
    const body = bodies.find((other) => other.id === item.body);
    const facts = body ? factsOf(body) : null;
    return facts ? { ...item, bounds: faceBounds(body, facts, [item.index])[0] } : item;
  });
}
// Every face that carries a stored name (no stored order) on the body of a face Extrude's face (as findNamedFace finds the body; a
// sibling piece only where `point`, the face's stored centre, lies on one of its faces): the face, or the pieces of a face split
// since. -> items ordered along the axis their centres spread on, or null.
function namedFaces(bodies, bodyId, name, point) {
  const look = (body, sibling = false) => {
    const facts = factsOf(body);
    const candidates = facts ? faceCandidates(name, facts.index, () => [0, 0, 0]) : null;
    if (!candidates || candidates.guarded) return null;
    const items = faceInfo(body, facts, candidates.faces);
    if (!items.every(Boolean)) return null;
    if (sibling && !(isVector(point) && items.some((item) => contains(body, item, point)))) return null;
    return items;
  };
  const { own, others } = bodiesFor(bodies, bodyId);
  const found = own ? [look(own)].filter(Boolean) : others.map(({ body, sibling }) => look(body, sibling)).filter(Boolean);
  if (found.length !== 1) return null;
  const items = found[0];
  const spread = [0, 1, 2].map((axis) => Math.max(...items.map((item) => item.center[axis])) - Math.min(...items.map((item) => item.center[axis])));
  const axis = spread.indexOf(Math.max(...spread));
  return [...items].sort((a, b) => a.center[axis] - b.center[axis] || a.index - b.index);
}

// A step's named references brought up to date with the faces they name on `bodies` (the bodies the step sees). `history`: the
// resolved steps before it (to resolve a plane reference as its stored values give it). -> { raw, fields } (the step's recipe with
// its references moved onto their faces, and just the fields that changed), or null when every named reference is still where it
// was stored, or its face is not found (today's guard then decides). `namedLine(bodies, ref)`: the kernel's finding of a pattern's
// named axis or direction (a `line` reference, face-names.js namedReferences): -> { body, index, n, at, center? | a?, m?, b?, still }
// (`still`: the reference is where it was stored), or null (today's guard decides), or { refused: message } (found by its name, but it
// gives no line of the kind picked). -> also { refused: message } then: the kernel refuses the step with it.
// `namedItem(bodies, ref)`: the kernel's finding of a Move's, an Align's or a construction snapshot's named reference (`kind: 'item'`,
// reference-names-kernel.js): -> { fields | value, still }, null or { refused: message }, as `namedLine`.
export function refreshStep(feature, bodies, history, { namedLine = null, namedItem = null } = {}) {
  let raw = feature;
  while (raw?.movedBy) raw = raw.before;
  const refs = namedReferences(raw);
  if (!refs.length) return null;
  let next = raw;
  // A face Extrude's faces stored without an order are taken by name together: every face that carries the name now. Faces of one
  // name stored under different marks are different groups: each is looked for by the names its own mark says (one stored by the
  // release among the release's names, one marked among all of the names), never by the first one's.
  const groups = new Map();
  for (const ref of refs) {
    if (ref.position === undefined || ref.name.of !== undefined) continue;
    const key = JSON.stringify([ref.body, ref.name.faces, ref.name.full ?? null]);
    (groups.get(key) ?? groups.set(key, []).get(key)).push(ref);
  }
  for (const group of groups.values()) {
    let faces = null;
    try { faces = namedFaces(bodies, group[0].body, group[0].name, group[0].stored.center); } catch { faces = null; }
    if (!faces || !faces.every((item) => item.planar)) continue; // not found, or not flat: today's guard reports it
    // Several faces of the name, or several stored: are they the pieces of the face that was picked? A face fits when it faces as the
    // stored face did and a stored centre lies on it or it lies inside what the stored faces covered (their stored boxes, seen in the
    // face's plane). Every face fits: they are the pieces. Otherwise (an earlier Move or rotation carried them away or turned them,
    // or another face of the same name is there, a sibling body's joined on since) they are the pieces only when they lie in one
    // plane and together within the size of what the stored faces covered (no two points of their outlines further apart than the
    // stored boxes' diagonal), wherever they now are; if not, today's guard decides, which gives the repairable error.
    if (faces.length > 1 || group.length > 1) {
      faces = measured(bodies, faces);
      const region = group.map((ref) => ref.stored.bounds);
      const stored = (item) => group.some((ref) => isVector(ref.stored.center) && contains(bodies.find((body) => body.id === item.body), item, ref.stored.center));
      // (Only a face still facing as the stored face did is compared with the stored boxes and centres: a turned face is not.)
      const facing = isValidPlane(group[0].stored.plane) ? frameOf(group[0].stored.plane).normal : null;
      const same = (item) => facing && isVector(item.normal) && dot(item.normal, facing) > 1 - 1e-9;
      const fits = faces.map((item) => same(item) && (insideExtent([item.bounds], region, group[0].stored.plane) || stored(item)));
      if (!fits.every(Boolean)) {
        const points = faces.flatMap((item) => outlinePoints(bodies.find((body) => body.id === item.body), [item.index]));
        if (!faces.every((item) => planesAgree(item.plane, faces[0].plane)) || !withinSize(points, region)) continue;
      }
    }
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
    const [boxed, extra] = [new Map([...assigned].map(([position, item]) => [position, item.bounds ? item : measured(bodies, [item])[0]])), measured(bodies, left)];
    next = extrudeOnFaces(next, group.map((ref) => ref.position), boxed, extra);
  }
  // Every reference is looked for before any is brought up to date, so a patch can see where the step's other references are now
  // (`resolved`: reference -> the face found for it): two faces of one step that swapped places upstream both follow.
  const resolved = new Map();
  for (const ref of refs) {
    if (ref.position !== undefined && ref.name.of === undefined) continue;
    let found = null;
    try {
      found = ref.kind === 'line' ? namedLine?.(bodies, ref) ?? null : ref.kind === 'item' ? namedItem?.(bodies, ref) ?? null
        : findNamedFace(bodies, ref.body, ref.name, ref.kind, ref.stored);
    } catch (error) {
      reportLookupError(`step ${raw.id}`, ref, error);
      // A Move's, an Align's or a construction snapshot's named reference is never left to today's guard by an error in its lookup
      // (the guard would take whatever the stored index now gives): the repairable error (namedItem itself applies the strict rule).
      // A pattern's named axis or direction likewise (namedLine applies the strict rule to an error inside its own lookup).
      found = ref.kind === 'item' || ref.kind === 'line' ? { refused: `The ${ref.entity} on ${ref.body} that this step references no longer exists. Edit the step and select it again.` } : null;
    }
    if (found) resolved.set(ref, found);
  }
  // A pattern's axis or direction whose name finds its face or edge, which no longer gives a line of the kind picked, or a Move's,
  // an Align's or a construction snapshot's reference whose item is gone or no longer gives what it needs: refused (the kernel's
  // namedLine, namedItem), never left to the index guard.
  for (const found of resolved.values()) if (found.refused) return { refused: found.refused };
  for (let [ref, found] of resolved) {
    if (ref.kind === 'line' || ref.kind === 'item') {
      if (found.still) continue;
    } else if (ref.kind === 'plane') {
      let current = null;
      try { current = ref.slot === null ? resolvePlacement(ref.ref, history) : resolveSupport(ref.ref, { before: history }); } catch { current = null; }
      if (current && planesAgree(current, found.plane)) continue;
    } else {
      if (ref.flat && !found.planar) continue; // a face Extrude's face must be flat: today's guard reports it
      if (faceStillStored(ref.stored, found, ref.body)) continue;
      if (ref.flat) found = measured(bodies, [found])[0];
    }
    next = ref.patch(next, found, resolved);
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
// across that edge, `<feature id>:beside:<one of its names>` (topology-names.js besideNames: of one length however often a face is
// pushed again, and after the name the face had from its own creating step, so a name a later step merges into that face does not
// rename the side; a side of a straight wall only: square to the extrusion and lying over the edge). `names`: the tool's names so
// far (its caps, extrudeNames), completed in place. `face`: the source face (a face of `body`), `direction`: the unit extrusion
// direction, `rank(id)`: a step's position in the timeline.
export function nameFaceExtrudeSides(featureId, tool, names, face, body, direction, rank = undefined) {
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
        const named = besideNames(featureId, across[edges[0]], rank);
        if (named) out[index] = named;
      } catch { /* left unnamed */ }
    });
    return out.some(Boolean) ? out : names;
  } finally { free(bodyFaceList); free(sourceEdges); free(toolFaces); }
}
