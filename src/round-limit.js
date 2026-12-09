// The largest Fillet / Chamfer size that fits, found while a handle is dragged. Pure: no DOM, no kernel.
//
// A size too large for the geometry never shows an error during a drag: the drag holds at the largest size known to work, the
// exact preview of that size stays on screen, and the sizes between it and the smallest refused one are searched in the
// background (bisection on the 0.1 mm grid the drag uses, a bounded number of exact builds, each superseded by anything newer)
// until the gap is one grid step. A size refused is assumed to refuse everything larger, as OpenCascade's blends do (a fillet
// that does not fit does not fit when it grows). What is known holds only for one `key`: the round with the dragged size left
// out (its edges, kind, type and other sizes), so any other change starts afresh. Typed sizes are not held: a typed size the
// kernel refuses shows its error, as before.
//   limit = { key, good, bad, probes }   good: the largest size built (null: none yet); bad: the smallest refused (null: none);
//                                         probes: exact builds the search has asked for
export const LIMIT_RESOLUTION = 0.1;
export const MAX_LIMIT_PROBES = 12;
const EPSILON = 1e-9;

export const createLimit = (key) => ({ key, good: null, bad: null, probes: 0 });
// The limit for `key`: the one known, or a fresh one when the round changed.
export const limitFor = (limit, key) => (limit && limit.key === key ? limit : createLimit(key));

// What an exact build of `size` said: it worked (`ok`) or the kernel refused it. A result that contradicts what is known (a
// success at or above a refused size, a refusal at or below a size that worked) replaces the old knowledge on that side.
export function recordLimit(limit, size, ok, { probe = false } = {}) {
  if (!limit || !(size > 0)) return limit;
  const next = { ...limit, probes: limit.probes + (probe ? 1 : 0) };
  if (ok) {
    next.good = next.good === null ? size : Math.max(next.good, size);
    if (next.bad !== null && next.bad <= next.good + EPSILON) next.bad = null;
  } else {
    next.bad = next.bad === null ? size : Math.min(next.bad, size);
    if (next.good !== null && next.good >= next.bad - EPSILON) next.good = null;
  }
  return next;
}

// Where a drag that wants `wanted` (a positive size) stands: { size, held }. At or above the smallest refused size it is held at
// the largest that worked (`size` null when none has yet); below it the drag is free.
export function heldSize(limit, wanted) {
  if (!limit || limit.bad === null || !(wanted >= limit.bad - EPSILON)) return { size: wanted, held: false };
  return { size: limit.good, held: true };
}

// The next size the background search should build while a drag wants `wanted`, or null when there is nothing to search: the drag
// is not held, the gap between the largest size that worked and the smallest refused one is one grid step or less, or the search
// has used its builds. Sizes are on the LIMIT_RESOLUTION grid, strictly inside the gap.
export function nextLimitProbe(limit, wanted) {
  if (!limit || limit.bad === null || !(wanted >= limit.bad - EPSILON)) return null;
  if (limit.probes >= MAX_LIMIT_PROBES) return null;
  const low = limit.good ?? 0;
  const high = limit.bad;
  const grid = (value) => Number((Math.round(value / LIMIT_RESOLUTION) * LIMIT_RESOLUTION).toFixed(1));
  const lowest = grid(Math.floor(low / LIMIT_RESOLUTION + EPSILON) * LIMIT_RESOLUTION + LIMIT_RESOLUTION);
  const highest = grid(Math.ceil(high / LIMIT_RESOLUTION - EPSILON) * LIMIT_RESOLUTION - LIMIT_RESOLUTION);
  if (lowest > highest + EPSILON || lowest <= low + EPSILON || highest >= high - EPSILON) return null;
  return Math.min(highest, Math.max(lowest, grid((low + high) / 2)));
}

// Is the search over for a drag that wants `wanted`? (Held, and no further size to build.)
export const limitSettled = (limit, wanted) => heldSize(limit, wanted).held && nextLimitProbe(limit, wanted) === null;
