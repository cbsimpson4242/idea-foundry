// Extrude's participating bodies, Fusion's "Objects To Join / Objects To Cut / Objects To Intersect": an optional field of a
// face Extrude (`extrude`) and a sketch-profile Extrude (`profile-extrude`),
//
//   targets   absent        every body the tool reaches takes part (documents made before the list existed rebuild unchanged)
//             [bodyId, …]   only these bodies take part, in the user's order; Join, Cut and Intersect only
//
// The list is stored in the feature, so a rebuild never depends on which bodies are shown. A body takes part when its id is
// listed or when its `lineage` (the ids it was split from or merged with upstream) names a listed id, as Pattern targets resolve.
// A Join with a list keeps the id of the face's own body (a face Extrude) or of the first listed body it fuses with, so that
// body's name, colour, visibility and Browser place stay. Pure data and validation, no DOM or kernel.
export const TARGET_OPERATIONS = ['join', 'cut', 'intersect'];
export const MAX_TARGETS = 1000;
// Only an Extrude's `targets` (other steps, such as a linked part's insertions, have a `targets` field of their own).
export const usesTargets = (feature) => (feature?.type === 'extrude' || feature?.type === 'profile-extrude') && feature.targets !== undefined;

export function validateTargets(feature) {
  const { targets } = feature;
  if (targets === undefined) return;
  if (!Array.isArray(targets) || !targets.length) throw new Error('Select at least one body in Objects.');
  if (targets.length > MAX_TARGETS) throw new Error(`Objects takes at most ${MAX_TARGETS} bodies.`);
  if (targets.some((id) => typeof id !== 'string' || !id)) throw new Error('Objects lists an invalid body.');
  if (new Set(targets).size !== targets.length) throw new Error('Objects lists the same body twice.');
  if (!TARGET_OPERATIONS.includes(feature.operation)) throw new Error('Objects only apply to Join, Cut and Intersect.');
}

export const targetsEqual = (a, b) => JSON.stringify(a?.targets ?? null) === JSON.stringify(b?.targets ?? null);

// Does `body` ({ id, lineage? }) take part with this list? Without a list every body does.
export const participatesIn = (targets) => (targets
  ? (body) => targets.includes(body.id) || targets.some((id) => (body.lineage ?? []).includes(id))
  : () => true);

// The feature with `targets` set for an operation that takes them, and without the field for one that does not (New Body, New
// Component) or when there is no list (null). An empty list stays: it is refused (no body takes part), never read as every body.
export function withTargets(feature, targets) {
  const { targets: _old, ...rest } = feature;
  return Array.isArray(targets) && TARGET_OPERATIONS.includes(feature.operation) ? { ...rest, targets: [...targets] } : rest;
}

// A body clicked in the Objects field: added at the end, or removed when listed.
export const toggleTarget = (targets, id) => (targets.includes(id) ? targets.filter((other) => other !== id) : [...targets, id]);

// What the Objects row says: the number of participating bodies ('All' for a list-less step made before the list existed).
export const targetsText = (targets) => (targets ? `${targets.length} ${targets.length === 1 ? 'body' : 'bodies'}` : 'All');
