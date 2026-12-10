import assert from 'node:assert/strict';
import { test } from 'node:test';
import { LIMIT_RESOLUTION, MAX_LIMIT_PROBES, createLimit, heldSize, limitFor, limitSettled, nextLimitProbe, recordLimit } from '../src/round-limit.js';

// The largest Fillet / Chamfer size that fits, searched for while a drag is held (src/round-limit.js).

// Runs the search the way main.js does against a kernel that accepts sizes up to `max`, for a drag that wants `wanted` after
// a first refusal of `refused`; returns the sizes it built and where it settled.
function search(max, refused, wanted = refused, good = null) {
  let limit = createLimit('k');
  if (good !== null) limit = recordLimit(limit, good, true);
  limit = recordLimit(limit, refused, false);
  const built = [];
  for (let next = nextLimitProbe(limit, wanted); next !== null; next = nextLimitProbe(limit, wanted)) {
    built.push(next);
    limit = recordLimit(limit, next, next <= max + 1e-9, { probe: true });
  }
  return { built, limit, held: heldSize(limit, wanted) };
}

test('the drag holds at the largest size that worked once a larger one is refused', () => {
  let limit = createLimit('k');
  assert.deepEqual(heldSize(limit, 50), { size: 50, held: false }, 'nothing known: free');
  limit = recordLimit(limit, 3, true);
  limit = recordLimit(limit, 8, false);
  assert.deepEqual([limit.good, limit.bad], [3, 8]);
  assert.deepEqual(heldSize(limit, 7.9), { size: 7.9, held: false }, 'below the refused size the drag is free');
  assert.deepEqual(heldSize(limit, 8), { size: 3, held: true });
  assert.deepEqual(heldSize(limit, 40), { size: 3, held: true });
  // Refused before anything worked: held, with nothing to show yet.
  assert.deepEqual(heldSize(recordLimit(createLimit('k'), 2, false), 5), { size: null, held: true });
  // Only for the same round: another key starts afresh.
  assert.equal(limitFor(limit, 'k'), limit);
  assert.deepEqual(limitFor(limit, 'other'), createLimit('other'));
});

test('the search bisects on the 0.1 mm grid and settles one step below the first size that does not fit', () => {
  // Fits up to 6.37 mm, first refused at 20 with 2 known to work: settles at 6.3 (6.4 refused), in a handful of builds.
  const { built, limit, held } = search(6.37, 20, 25, 2);
  assert.deepEqual(held, { size: 6.3, held: true });
  assert.deepEqual([limit.good, limit.bad], [6.3, 6.4]);
  assert.ok(built.length <= 8, `${built.length} builds: ${built}`);
  assert.ok(built.every((size) => Math.abs(size * 10 - Math.round(size * 10)) < 1e-9 && size > 2 && size < 20), `on the grid, inside the gap: ${built}`);
  assert.equal(limitSettled(limit, 25), true);
  assert.equal(nextLimitProbe(limit, 25), null);
  // Nothing known to work: the search starts from zero.
  const fresh = search(1.25, 30);
  assert.deepEqual(fresh.held, { size: 1.2, held: true });
  // Nothing fits at all: the search ends with nothing to hold at (main.js then shows the kernel's reason).
  const none = search(0, 5);
  assert.deepEqual(none.held, { size: null, held: true });
  assert.equal(none.limit.bad, LIMIT_RESOLUTION);
  // A gap of one grid step has nothing left to build; nor has a drag that is not held.
  assert.equal(nextLimitProbe(recordLimit(recordLimit(createLimit('k'), 4.2, true), 4.3, false), 9), null);
  assert.equal(nextLimitProbe(recordLimit(recordLimit(createLimit('k'), 4, true), 9, false), 8), null, 'wanted below the refused size');
  // A typed size off the grid as the last good one: the next probe is on the grid, strictly inside.
  assert.equal(nextLimitProbe(recordLimit(recordLimit(createLimit('k'), 2.37, true), 2.5, false), 3), 2.4);
});

test('the search is bounded, and contradicting results replace what was known', () => {
  let limit = recordLimit(createLimit('k'), 1000, false);
  for (let i = 0; i < MAX_LIMIT_PROBES; i++) limit = recordLimit(limit, nextLimitProbe(limit, 1000), true, { probe: true });
  assert.equal(limit.probes, MAX_LIMIT_PROBES);
  assert.equal(nextLimitProbe(limit, 1000), null, 'no more than MAX_LIMIT_PROBES builds');
  // A success at or above the refused size: the refusal no longer stands.
  let other = recordLimit(recordLimit(createLimit('k'), 3, true), 5, false);
  other = recordLimit(other, 6, true);
  assert.deepEqual([other.good, other.bad], [6, null]);
  // A refusal at or below a size that worked: that success no longer stands.
  other = recordLimit(recordLimit(createLimit('k'), 3, true), 2, false);
  assert.deepEqual([other.good, other.bad], [null, 2]);
  // Sizes that are not sizes change nothing.
  assert.equal(recordLimit(other, 0, true), other);
  assert.equal(recordLimit(other, Number.NaN, false), other);
});
