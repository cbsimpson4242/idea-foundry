import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ARC_PAST_AXIS, CUTS_PAST, LIMIT_RESOLUTION, MAX_LIMIT_PROBES, OVERLAP, REACHES_AXIS, createLimit, heldSize, limitFor, limitSettled, limitVerified, nextLimitProbe, recordLimit, refusesLarger } from '../src/round-limit.js';

// The largest Fillet / Chamfer size that fits, searched for while a drag is held (src/round-limit.js).

// Runs the search the way round-ui.js does against a kernel that accepts a size when `fits(size)`, for a drag that wants `wanted` (built
// first, and refused); returns the sizes it built and where it settled.
// `ceiling(size)`: the refusal holds for every larger size too.
function search(fits, wanted, good = null, ceiling = () => false) {
  let limit = createLimit('k');
  if (good !== null) limit = recordLimit(limit, good, true);
  limit = recordLimit(limit, wanted, fits(wanted), { ceiling: !fits(wanted) && ceiling(wanted) });
  const built = [];
  for (let next = nextLimitProbe(limit, wanted); next !== null; next = nextLimitProbe(limit, wanted)) {
    built.push(next);
    const ok = fits(next);
    limit = recordLimit(limit, next, ok, { probe: true, ceiling: !ok && ceiling(next) });
  }
  return { built, limit, held: heldSize(limit, wanted), verified: limitVerified(limit, wanted) };
}
const upTo = (max) => (size) => size <= max + 1e-9;
const onGrid = (sizes) => sizes.every((size) => Math.abs(size * 10 - Math.round(size * 10)) < 1e-9);

test('the drag is held only at a size it saw refused, at the largest size that worked below it', () => {
  let limit = createLimit('k');
  assert.deepEqual(heldSize(limit, 50), { size: 50, held: false }, 'nothing known: free');
  limit = recordLimit(limit, 3, true);
  limit = recordLimit(limit, 8, false);
  assert.deepEqual(heldSize(limit, 7.9), { size: 7.9, held: false }, 'below the refused size the drag is free');
  assert.deepEqual(heldSize(limit, 8), { size: 3, held: true });
  // A refusal says nothing about larger sizes: they are built, and may fit.
  assert.deepEqual(heldSize(limit, 40), { size: 40, held: false });
  limit = recordLimit(limit, 40, true);
  assert.deepEqual(heldSize(limit, 40), { size: 40, held: false });
  limit = recordLimit(limit, 45, false);
  assert.deepEqual(heldSize(limit, 45), { size: 40, held: true }, 'held at the largest size that worked below it');
  // Refused before anything worked: held, with nothing to show yet.
  assert.deepEqual(heldSize(recordLimit(createLimit('k'), 2, false), 2), { size: null, held: true });
  // Only for the same round: another key starts afresh.
  assert.equal(limitFor(limit, 'k'), limit);
  assert.deepEqual(limitFor(limit, 'other'), createLimit('other'));
});

test('a monotonic limit is found by bisection on the 0.1 mm grid and then verified up to the size wanted', () => {
  // Fits up to 6.37 mm, wanted 6.8 with 2 known to work: settles at 6.3, every size from 6.4 to 6.7 built and refused.
  const { built, limit, held, verified } = search(upTo(6.37), 6.8, 2);
  assert.deepEqual(held, { size: 6.3, held: true });
  assert.equal(verified, true);
  for (const size of [6.4, 6.5, 6.6, 6.7]) assert.ok(built.includes(size), `${size} was tried: ${built}`);
  assert.ok(onGrid(built) && built.every((size) => size > 2 && size < 6.8), `on the grid, inside the gap: ${built}`);
  assert.ok(built.length <= 12, `${built.length} builds: ${built}`);
  assert.equal(limitSettled(limit, 6.8), true);
  assert.equal(nextLimitProbe(limit, 6.8), null);
  // Nothing known to work: the search starts from zero.
  assert.deepEqual(search(upTo(1.25), 1.6).held, { size: 1.2, held: true });
  // Nothing fits at all: the search ends with nothing to hold at (round-ui.js then shows the kernel's reason).
  const none = search(() => false, 0.5);
  assert.deepEqual(none.held, { size: null, held: true });
  assert.deepEqual(none.built.sort(), [0.1, 0.2, 0.3, 0.4]);
  assert.equal(none.verified, true);
  // A gap of one grid step has nothing left to build; nor has a drag that is not held.
  assert.equal(nextLimitProbe(recordLimit(recordLimit(createLimit('k'), 4.2, true), 4.3, false), 4.3), null);
  assert.equal(nextLimitProbe(recordLimit(recordLimit(createLimit('k'), 4, true), 9, false), 8), null, 'wanted is not a refused size');
  // A typed size off the grid as the last good one: the probes are on the grid, strictly inside.
  assert.equal(nextLimitProbe(recordLimit(recordLimit(createLimit('k'), 2.37, true), 2.5, false), 2.5), 2.4);
});

test('a failure island does not become a ceiling', () => {
  // OpenCascade cannot blend 4.0 and 4.1 exactly (a blend boundary through a vertex), but everything else up to 7.25 fits.
  const fits = (size) => size <= 7.25 + 1e-9 && Math.abs(size - 4) > 1e-9 && Math.abs(size - 4.1) > 1e-9;
  // The drag wants 4.0: held at 3.9, the largest below it (nothing between).
  assert.deepEqual(search(fits, 4, 3).held, { size: 3.9, held: true });
  // The drag wants 9 with only 2 known: the bisection may land on the island, but the gap above it is tried, so the hold reaches 7.2.
  const far = search(fits, 9, 2);
  assert.deepEqual(far.held, { size: 7.2, held: true });
  assert.equal(far.verified, true);
  // The island first, as the old search met it: a refusal at 4.0 does not hold a drag that wants 5 (5 is built, and fits).
  let limit = recordLimit(recordLimit(createLimit('k'), 3, true), 4, false);
  assert.deepEqual(heldSize(limit, 5), { size: 5, held: false });
  limit = recordLimit(limit, 5, true);
  assert.equal(nextLimitProbe(limit, 5), null);
});

test('a fallback that carries on past a refused stretch moves the hold up', () => {
  // Refused from 12.0 to 12.4 (say), fits again from 12.5 to 20: a drag that wants 21 ends at 20, all of 20.1 to 20.9 refused.
  const fits = (size) => size <= 20 + 1e-9 && !(size >= 12 - 1e-9 && size <= 12.4 + 1e-9);
  const { held, verified, built } = search(fits, 21, 11.9);
  assert.deepEqual(held, { size: 20, held: true });
  assert.equal(verified, true);
  assert.ok(built.length <= MAX_LIMIT_PROBES, `${built.length} builds`);
});

test('the search is bounded; a hold it could not verify is not claimed as the largest; newer answers replace older ones', () => {
  let limit = recordLimit(createLimit('k'), 1000, false);
  for (let i = 0; i < MAX_LIMIT_PROBES; i++) limit = recordLimit(limit, nextLimitProbe(limit, 1000), false, { probe: true });
  assert.equal(limit.probes, MAX_LIMIT_PROBES);
  assert.equal(nextLimitProbe(limit, 1000), null, 'no more than MAX_LIMIT_PROBES builds');
  // Fits up to 2 with the drag far out at 40: too many sizes to try them all, so the hold is found but not verified.
  const far = search(upTo(2), 40);
  assert.deepEqual(far.held, { size: 2, held: true });
  assert.equal(far.verified, false);
  assert.equal(limitSettled(far.limit, 40), true);
  assert.equal(far.built.length, MAX_LIMIT_PROBES);
  // A newer answer for the same size replaces the older one.
  let other = recordLimit(recordLimit(createLimit('k'), 3, true), 5, false);
  other = recordLimit(other, 5, true);
  assert.deepEqual([other.ok, other.refused], [[3, 5], []]);
  other = recordLimit(other, 3, false);
  assert.deepEqual([other.ok, other.refused], [[5], [3]]);
  // Sizes that are not sizes change nothing.
  assert.equal(recordLimit(other, 0, true), other);
  assert.equal(recordLimit(other, Number.NaN, false), other);
  assert.equal(LIMIT_RESOLUTION, 0.1);
});

test('a refusal certain for every larger size is a ceiling: a far drag is verified in a few builds, and a build above it lifts it', () => {
  // Fits up to 11.9; every refusal says no larger size fits either (as overlapping fillets or a ball past the axis do).
  const far = search(upTo(11.9), 40, null, () => true);
  assert.deepEqual(far.held, { size: 11.9, held: true });
  assert.equal(far.verified, true, 'nothing between 11.9 and the ceiling at 12 is left untried');
  assert.equal(far.limit.ceiling, 12);
  assert.ok(far.built.length <= 12, `${far.built.length} builds`);
  // Without the ceiling the same drag cannot be verified within its builds.
  assert.equal(search(upTo(11.9), 40).verified, false);
  // Only a refusal can set it, and a size that built above it (the authority) lifts it.
  let limit = recordLimit(createLimit('k'), 8, false, { ceiling: true });
  assert.equal(limit.ceiling, 8);
  assert.deepEqual(heldSize(limit, 30), { size: null, held: true }, 'every size from 8 up is refused');
  limit = recordLimit(limit, 9, true);
  assert.equal(limit.ceiling, null);
  assert.equal(recordLimit(createLimit('k'), 8, true, { ceiling: true }).ceiling, null);
  // The kernel's words for the refusals that are certain.
  for (const phrase of [OVERLAP, ARC_PAST_AXIS, REACHES_AXIS, CUTS_PAST]) assert.ok(refusesLarger(`OCCT round failed: The radius is too large for this edge: the fillet ${phrase}.`));
  for (const other of ['OCCT round failed: The radius is too large for this edge: an edge would be left without its blend.', '', undefined]) assert.equal(refusesLarger(other), false);
});
