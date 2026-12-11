// Sharding for the browser regression gate (tests/browser-all.js), so CI can split the suites across parallel
// runners. BROWSER_SHARD="i/n" (1-based) keeps the i-th of n duration-balanced groups of the selected suites; unset
// (or empty) means every suite.
//
// The groups are built from tests/browser-timings.json (suite name → typical seconds on CI) with the longest-
// processing-time rule: suites are taken longest first (ties in SUITES order) and each goes to the shard with the
// least total so far (ties to the lowest shard). The assignment depends only on the selected suites, their order
// and the timings, so every shard computes the same split and each selected suite runs on exactly one shard. A
// suite missing from the timings file counts as the median of the known timings and still runs. Refresh the file
// from CI logs with `npm run browser:timings -- <dir>` (tests/browser-timings.js).
import { readFileSync } from 'node:fs';

export const BROWSER_TIMINGS_FILE = new URL('./browser-timings.json', import.meta.url);

// 'i/n' → { index: i, count: n }; null when unset. Throws on anything else.
export function parseBrowserShard(value) {
  if (value === undefined || value === null || !String(value).trim()) return null;
  const match = String(value).trim().match(/^(\d+)\s*\/\s*(\d+)$/);
  const index = match ? Number(match[1]) : NaN;
  const count = match ? Number(match[2]) : NaN;
  if (!match || !Number.isSafeInteger(count) || count < 1 || !Number.isSafeInteger(index) || index < 1 || index > count) {
    throw new Error(`BROWSER_SHARD=${JSON.stringify(value)}: use i/n with 1 <= i <= n, for example 2/10`);
  }
  return { index, count };
}

// The committed timings, { name: seconds }. An unreadable file means no timings (every suite then counts the same).
export function loadBrowserTimings(file = BROWSER_TIMINGS_FILE) {
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    return {};
  }
}

export function median(values) {
  const sorted = values.filter((value) => Number.isFinite(value)).sort((a, b) => a - b);
  if (!sorted.length) return null;
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

// name → expected seconds: the timing when known, otherwise the median of the known timings (1 when none are known).
export function suiteSeconds(timings = {}) {
  const fallback = median(Object.values(timings)) ?? 1;
  return (name) => (Number.isFinite(timings[name]) && timings[name] >= 0 ? timings[name] : fallback);
}

// Splits `rows` ([name, ...] rows, in SUITES order) into `count` groups with the longest-processing-time rule.
// Each group keeps SUITES order. Returns [{ rows, seconds }], one per shard.
export function assignShards(rows, count, timings = {}) {
  const seconds = suiteSeconds(timings);
  const shards = Array.from({ length: count }, () => ({ members: [], seconds: 0 }));
  const order = rows.map((row, position) => ({ row, position, seconds: seconds(row[0]) }))
    .sort((a, b) => b.seconds - a.seconds || a.position - b.position);
  for (const item of order) {
    let target = shards[0];
    for (const shard of shards) if (shard.seconds < target.seconds) target = shard;
    target.members.push(item);
    target.seconds += item.seconds;
  }
  return shards.map((shard) => ({
    rows: shard.members.sort((a, b) => a.position - b.position).map((item) => item.row),
    seconds: shard.seconds,
  }));
}

// The rows of `selected` (in SUITES order) that belong to `shard`; every row when shard is null.
export function shardSuites(selected, shard, timings = {}) {
  if (!shard) return selected;
  return assignShards(selected, shard.count, timings)[shard.index - 1].rows;
}
