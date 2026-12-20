// Keyed updates for the timeline strip (timeline-ui.js), kept free of the DOM so they can be unit tested. Each tile is keyed by its
// step id and carries a content signature (what its look, tooltip and accessible text are drawn from). A render rebuilds only the
// tiles whose content changed and moves only the tiles that are out of order, so renaming one step of a long assembly replaces one
// tile: the others keep their DOM nodes, the keyboard focus and the strip's scroll position.

// What a tile is drawn from. Its place (index) is not part of it: an index change after a reorder or delete is written in place.
export function tileSignature(step, owners = []) {
  return JSON.stringify([step.title, step.status, step.glyph, step.description, step.suppressed, step.name, step.message, step.error, owners.map(({ id, color, name }) => [id, color, name])]);
}

// Which tiles to keep, build and drop. `previous` and `next` are [{ id, signature }] in strip order.
export function reconcileTiles(previous, next) {
  const before = new Map(previous.map((item) => [item.id, item.signature]));
  const nextIds = new Set(next.map((item) => item.id));
  const keep = [], build = [];
  for (const item of next) (before.get(item.id) === item.signature ? keep : build).push(item.id);
  const remove = previous.filter((item) => !nextIds.has(item.id)).map((item) => item.id);
  return { keep, build, remove };
}

// The fewest tiles to move so that `current` (ids in the strip now) reads as `desired`: every tile outside the longest run that is
// already in order moves. Ids missing from `current` (new tiles) are always placed; ids missing from `desired` are not counted.
export function tilesToMove(current, desired) {
  const at = new Map(current.map((id, index) => [id, index]));
  const sequence = desired.map((id) => at.get(id) ?? -1);
  // Longest increasing subsequence of the present tiles' current positions (patience sorting with back links).
  const tails = [], tailAt = [], back = new Array(sequence.length).fill(-1);
  sequence.forEach((value, index) => {
    if (value < 0) return;
    let lo = 0, hi = tails.length;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (tails[mid] < value) lo = mid + 1; else hi = mid; }
    tails[lo] = value;
    tailAt[lo] = index;
    back[index] = lo > 0 ? tailAt[lo - 1] : -1;
  });
  const stay = new Set();
  for (let index = tails.length ? tailAt[tails.length - 1] : -1; index >= 0; index = back[index]) stay.add(index);
  return desired.filter((id, index) => !stay.has(index));
}
