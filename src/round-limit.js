// The largest Fillet / Chamfer size that fits, found while a handle is dragged. Pure: no DOM, no kernel.
//
// A size too large for the geometry never shows an error during a drag: the drag holds at the largest size known to work below
// the size it wants, the exact preview of that size stays on screen, and the sizes between the two are tried in the background
// (on the 0.1 mm grid the drag uses, a bounded number of exact builds, each superseded by anything newer).
//
// A size refused says nothing about the sizes above it. OpenCascade has isolated sizes it cannot blend (a blend boundary passing
// exactly through a vertex), and where it stops at a neighbouring face's far edge the kernel carries on another exact way
// (round-sweep.js), so a refused size can have larger sizes that fit. So the drag is held only at a size it has itself asked for
// and seen refused, and "the largest that fits" is claimed only once every grid size between the size held and the size wanted
// has been built and refused: a failure island never becomes a ceiling. The search first bisects as if refusals were monotonic
// (quick when they are), then tries the untried sizes left in the gap from the bottom up (where an island would hide the true
// limit), every success moving the hold up. When its builds run out first, the hold stays but is not claimed as the largest.
// Some refusals hold for every larger size too, because what they measure only grows with the size: fillets on the two edges of a
// face overlapping across it, a fillet's arc or a section crossing the axis a circular edge turns about, a round's wedge cutting into
// material past the end of a face beside the edge (round-check.js, round-sweep.js word these with the phrases below). Such a refusal
// is a ceiling: the sizes above it need no build.
// What is known holds only for one `key`: the round with the dragged size left out (its edges, kind, type and other sizes), so
// any other change starts afresh. Typed sizes are not held: a typed size the kernel refuses shows its error.
//   limit = { key, ok: [sizes built], refused: [sizes refused], ceiling: the smallest size refused for every larger size too, or null,
//             probes: exact builds the search has asked for }
export const LIMIT_RESOLUTION = 0.1;
export const OVERLAP = 'would overlap';
export const ARC_PAST_AXIS = 'its arc would cross the axis the edge turns about';
export const REACHES_AXIS = 'would reach the axis the edge turns about';
export const CUTS_PAST = 'would cut into the body past the end of a face beside the edge';
// Not a ceiling: whether a fillet's arc comes back into material past a narrow face depends on where that material is.
export const STRAY = 'would run past the face beside the edge and cut into another face of the body';
// Does the kernel's refusal hold for every larger size as well?
export const refusesLarger = (message) => [OVERLAP, ARC_PAST_AXIS, REACHES_AXIS, CUTS_PAST].some((phrase) => String(message ?? '').includes(phrase));
export const MAX_LIMIT_PROBES = 24;
const EPSILON = 1e-9;

export const createLimit = (key) => ({ key, ok: [], refused: [], ceiling: null, probes: 0 });
// The limit for `key`: the one known, or a fresh one when the round changed.
export const limitFor = (limit, key) => (limit && limit.key === key ? limit : createLimit(key));

const same = (a, b) => Math.abs(a - b) <= EPSILON * Math.max(1, Math.abs(a));
const grid = (value) => Number((Math.round(value / LIMIT_RESOLUTION) * LIMIT_RESOLUTION).toFixed(1));

// What an exact build of `size` said: it worked (`ok`) or the kernel refused it (for every larger size too, with `ceiling`). A newer
// answer for the same size replaces the old; a size that worked above a ceiling lifts it (the build is the authority).
export function recordLimit(limit, size, ok, { probe = false, ceiling = false } = {}) {
  if (!limit || !(size > 0)) return limit;
  const without = (list) => list.filter((known) => !same(known, size));
  let top = limit.ceiling ?? null;
  if (ok && top !== null && size >= top - EPSILON) top = null;
  if (!ok && ceiling && (top === null || size < top)) top = size;
  return {
    ...limit,
    ok: ok ? [...without(limit.ok), size] : without(limit.ok),
    refused: ok ? without(limit.refused) : [...without(limit.refused), size],
    ceiling: top,
    probes: limit.probes + (probe ? 1 : 0),
  };
}

const refusedAt = (limit, size) => (limit.ceiling != null && size >= limit.ceiling - EPSILON) || limit.refused.some((known) => same(known, size));
const known = (limit, size) => refusedAt(limit, size) || limit.ok.some((value) => same(value, size));
// The largest size that worked below `wanted`, or null.
const goodBelow = (limit, wanted) => limit.ok.filter((value) => value < wanted - EPSILON).reduce((best, value) => (best === null || value > best ? value : best), null);

// Where a drag that wants `wanted` (a positive size) stands: { size, held }. Held only at a size seen refused, at the largest size
// that worked below it (`size` null while none has); any other size is free (it is built, and may fit).
export function heldSize(limit, wanted) {
  if (!limit || !(wanted > 0) || !refusedAt(limit, wanted)) return { size: wanted, held: false };
  return { size: goodBelow(limit, wanted), held: true };
}

// The grid sizes strictly between the size held and the size wanted that have not been built yet, smallest first.
function untried(limit, wanted) {
  const low = goodBelow(limit, wanted) ?? 0;
  const first = Math.floor(low / LIMIT_RESOLUTION + EPSILON) + 1;
  const top = Math.min(wanted, limit.ceiling ?? Infinity);
  const last = Math.ceil(top / LIMIT_RESOLUTION - EPSILON) - 1;
  const out = [];
  for (let step = first; step <= last; step++) { const size = grid(step * LIMIT_RESOLUTION); if (size > low + EPSILON && size < top - EPSILON && !known(limit, size)) out.push(size); }
  return out;
}

// Has every grid size between the held one and `wanted` been built and refused? Then the size held is the largest that fits up to
// the size wanted.
export const limitVerified = (limit, wanted) => heldSize(limit, wanted).held && untried(limit, wanted).length === 0;

// The next size the background search should build while a drag wants `wanted`, or null when there is nothing to search: the drag is
// not held, every size in the gap has been tried, or the search has used its builds.
export function nextLimitProbe(limit, wanted) {
  if (!heldSize(limit, wanted).held || limit.probes >= MAX_LIMIT_PROBES) return null;
  const open = untried(limit, wanted);
  if (!open.length) return null;
  // Bisect between the size held and the smallest refusal above it while untried sizes lie between them; then the lowest untried.
  const low = goodBelow(limit, wanted) ?? 0;
  const above = limit.refused.filter((value) => value > low + EPSILON).reduce((best, value) => Math.min(best, value), limit.ceiling ?? Infinity);
  const inside = open.filter((size) => size < above - EPSILON);
  if (inside.length > 1) return inside[Math.floor((inside.length - 1) / 2)];
  return inside.length ? inside[0] : open[0];
}

// Is the search over for a drag that wants `wanted`? (Held, and no further size to build.)
export const limitSettled = (limit, wanted) => heldSize(limit, wanted).held && nextLimitProbe(limit, wanted) === null;
