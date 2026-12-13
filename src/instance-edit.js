// Edits picked on an instance (docs/INSTANCES.md, A2): a Fillet, Chamfer, Shell, Thread, Offset Face or Delete Face picked on a
// placement of a component is stored against the definition, so it edits every placement. Pure: no DOM, no kernel.
//
// A pick is mapped from the instance's record to the definition body's own record of the same face or edge, read from the same
// evaluated model (mesh.instances: [{ body, of, step, place }]; `place`, a move { t, r, pivot }, carries the definition body as it is
// now onto the instance). The definition's record is what a pick on the definition stores (its index, exact centre, coordinates and
// persistent names), so the step that is built, previewed, committed, saved and replayed is exactly the one a pick on the definition
// makes, and every instance follows it (instance-kernel.js). The match is checked by geometry, never assumed:
// - a face: the definition's face of the same exact index, whose exact centre carried by `place` is the picked face's centre (and the
//   same face count on both bodies);
// - an edge: the only definition edge whose ends and midpoint carried by `place` are the picked edge's (its ends in either order).
// Anything else (no placement reported, another count, no edge or two edges at the place) is refused with a message naming the
// placement: the pick is never moved onto another face or edge.
import { applyMove } from './move-math.js';
import { instanceIndex } from './instance.js';

// Allow for the rounding of the placement's Euler angles. Translation away from the
// origin must not increase the distance at which a different pick is accepted.
const tolerance = 1e-5; // mm
const close = (a, b) => Array.isArray(a) && Array.isArray(b) && a.length === 3 && b.length === 3 && a.every(Number.isFinite) &&
  b.every(Number.isFinite) && Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) <= tolerance;

// `mesh`: the evaluated model the picks were made on (a session's input mesh); `names(body)`: the name to show for a body (its
// component's). -> { isInstance(body), definitionOf(body), face(record), edge(record, list), body(id), placements(body) }.
export function instanceEdits(mesh, names = (body) => body) {
  const index = instanceIndex(mesh?.instances);
  const stale = (body, what) => ({
    problem: `This ${what} on ${names(body)} could not be matched to the same ${what} of ${names(index.of(body))}, its definition: pick it on ${names(index.of(body))}, or use Make Independent first (Browser, right-click ${names(body)}).`,
  });
  // A face record of an instance -> { record } (the definition's record of that face), or { problem }. Other records are kept.
  function face(record) {
    if (!record || !index.isInstance(record.body)) return { record };
    const entry = index.entry(record.body);
    if (!entry?.place || !Number.isInteger(record.index)) return stale(record.body, 'face');
    const found = (mesh.faces ?? []).filter((item) => item.body === entry.of && item.index === record.index);
    const own = (mesh.faces ?? []).filter((item) => item.body === record.body);
    const theirs = (mesh.faces ?? []).filter((item) => item.body === entry.of);
    const count = (list) => list[0]?.faceCount ?? new Set(list.map((item) => item.index)).size;
    if (!found.length || count(own) !== count(theirs) ||
        (record.faceCount != null && record.faceCount !== count(own)) ||
        !own.some((item) => item.index === record.index && close(item.center, record.center))) return stale(record.body, 'face');
    // Several display pieces of one exact face share its index and exact centre: any one stands for the face.
    const definition = found.find((item) => Array.isArray(item.center) && close(applyMove(entry.place, item.center), record.center));
    return definition ? { record: definition } : stale(record.body, 'face');
  }
  // An edge record of an instance -> { record } (the definition's record in `list`, the list the pick was made in), or { problem }.
  function edge(record, list = mesh?.edges ?? []) {
    if (!record || !index.isInstance(record.body)) return { record };
    const entry = index.entry(record.body);
    if (!entry?.place) return stale(record.body, 'edge');
    const carried = (item) => ['a', 'm', 'b'].map((key) => applyMove(entry.place, item[key] ?? []));
    const matches = list.filter((item) => {
      if (item.body !== entry.of) return false;
      const [a, m, b] = carried(item);
      return close(m, record.m) && ((close(a, record.a) && close(b, record.b)) || (close(a, record.b) && close(b, record.a)));
    });
    return matches.length === 1 ? { record: matches[0] } : stale(record.body, 'edge');
  }
  // A body picked whole (Shell's closed body, Fillet's Browser row): its definition body.
  const body = (id) => (index.isInstance(id) ? index.of(id) : id);
  // How many placements a definition body has (itself and its instances): 1 for an ordinary body.
  const placements = (id) => 1 + index.instancesOf(id).length;
  return { isInstance: index.isInstance, definitionOf: (id) => index.of(id), face, edge, body, placements };
}

// Many records at once: { records } (each mapped, without repeats: an instance's and its definition's pick of one item are one), or
// { problem } for the first that cannot be mapped. `key(record)`: what makes two records the same item.
export function mapRecords(records, map, key) {
  const out = [], seen = new Set();
  for (const record of records) {
    const mapped = map(record);
    if (mapped.problem) return { problem: mapped.problem };
    const id = key(mapped.record);
    if (seen.has(id)) continue;
    seen.add(id);
    out.push(mapped.record);
  }
  return { records: out };
}

// The panel's warning before an edit is committed: "Edits all 3 instances of Bracket" for each definition body the step changes
// (`bodies`) that has instances in `mesh` (one of the models the session knows; the first that reports instances of a body counts),
// grouped by the name shown (`names(body)`: its component's). N counts every placement, the definition included, as Fusion counts
// occurrences. -> the text, or '' when the step changes no placed body.
export function instanceEditWarning(bodies, meshes, names = (body) => body) {
  const indices = meshes.filter(Boolean).map((mesh) => instanceIndex(mesh.instances));
  const counts = new Map();
  for (const id of new Set(bodies.filter(Boolean))) {
    const index = indices.find((item) => item.isDefinition(id));
    if (!index) continue;
    const name = names(id);
    counts.set(name, Math.max(counts.get(name) ?? 0, 1 + index.instancesOf(id).length));
  }
  return [...counts].map(([name, count]) => `Edits all ${count} instances of ${name}`).join(' · ');
}

// The bodies a step changes, for the warning: a Fillet's, Chamfer's, Shell's or face edit's `body`, a Move Face's bodies, a Thread's
// faces' bodies.
export function editedBodies(feature) {
  if (!feature) return [];
  if (feature.type === 'thread') return (feature.faces ?? []).map((face) => face.body);
  if (Array.isArray(feature.bodyFaces)) return feature.bodyFaces.map((group) => group.body);
  return feature.body ? [feature.body] : [];
}

// The face edits that take picks on an instance (A2). The others (Draft, Split Face, Replace Face, Move Face) read a pull direction,
// a tool or a motion in world coordinates, which on a turned or moved placement would mean something else on the definition: a pick
// on an instance is refused there (`placedFaceRefusal`).
export const INSTANCE_FACE_EDITS = new Set(['offset-face', 'delete-face']);
export const placedFaceRefusal = (label, name, definition) =>
  `${label} cannot be picked on ${name}, a placement of ${definition}: its direction or tool is in world coordinates. Pick the faces on ${definition} (every instance follows), or use Make Independent first (Browser, right-click ${name}).`;
