// Sharding for the browser regression gate (tests/browser-all.js), so CI can split the suites across parallel
// runners. BROWSER_SHARD="i/n" (1-based) keeps the suites whose index in SUITES satisfies index % n == i - 1; the
// index is the suite's position in the full SUITES table, so a suite always lands on the same shard whatever name
// filters are given. Unset (or empty) means every suite.

// 'i/n' → { index: i, count: n }; null when unset. Throws on anything else.
export function parseBrowserShard(value) {
  if (value === undefined || value === null || !String(value).trim()) return null;
  const match = String(value).trim().match(/^(\d+)\s*\/\s*(\d+)$/);
  const index = match ? Number(match[1]) : NaN;
  const count = match ? Number(match[2]) : NaN;
  if (!match || !Number.isSafeInteger(count) || count < 1 || !Number.isSafeInteger(index) || index < 1 || index > count) {
    throw new Error(`BROWSER_SHARD=${JSON.stringify(value)}: use i/n with 1 <= i <= n, for example 2/6`);
  }
  return { index, count };
}

// The rows of `selected` (a subset of `suites`, in order) that belong to `shard`; every row when shard is null.
export function shardSuites(suites, selected, shard) {
  if (!shard) return selected;
  return selected.filter((row) => suites.indexOf(row) % shard.count === shard.index - 1);
}
