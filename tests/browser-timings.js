// Refreshes tests/browser-timings.json, the per-suite seconds that tests/browser-shard.js balances the CI shards
// with, from the summary.json files of downloaded browser-logs-* artifacts (.github/workflows/browser.yml).
//
//   gh run download <run-id> --pattern 'browser-logs-*' --dir /path/to/logs   # one or more runs
//   npm run browser:timings -- /path/to/logs
//
// Every summary.json under the given directories counts. A suite's new timing is the median of its passing runs
// (of all its runs when none passed). Suites not found in the logs keep their timing; entries that no longer name a
// suite in tests/browser-all.js are dropped.
import { readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { BROWSER_TIMINGS_FILE, loadBrowserTimings, median } from './browser-shard.js';

function summaries(path) {
  if (statSync(path).isFile()) return [path];
  return readdirSync(path, { withFileTypes: true }).flatMap((entry) => {
    const child = join(path, entry.name);
    if (entry.isDirectory()) return summaries(child);
    return entry.name === 'summary.json' ? [child] : [];
  });
}

// Suite names of the SUITES table, read from the source so the gate script itself is not run.
function gateSuiteNames() {
  const source = readFileSync(new URL('./browser-all.js', import.meta.url), 'utf8');
  const block = source.match(/const SUITES = \[\n([\s\S]*?)\n\];/);
  if (!block) throw new Error('tests/browser-all.js has no `const SUITES = [ ... ];` table');
  return new Set([...block[1].matchAll(/^\s*\['([\w-]+)',/gm)].map((match) => match[1]));
}

const dirs = process.argv.slice(2);
if (!dirs.length) {
  console.error('Usage: npm run browser:timings -- <dir with browser-logs-*/summary.json> [...]');
  process.exit(2);
}
const files = dirs.flatMap(summaries);
if (!files.length) {
  console.error(`No summary.json under ${dirs.join(', ')}`);
  process.exit(2);
}

const runs = new Map();
for (const file of files) {
  for (const result of JSON.parse(readFileSync(file, 'utf8'))) {
    if (!result?.name || !Number.isFinite(result.seconds)) continue;
    if (!runs.has(result.name)) runs.set(result.name, []);
    runs.get(result.name).push(result);
  }
}

const names = gateSuiteNames();
const timings = loadBrowserTimings();
const changed = [];
for (const [name, results] of runs) {
  if (!names.has(name)) {
    console.log(`[browser-timings] ignoring ${name}: not a suite in tests/browser-all.js`);
    continue;
  }
  const passing = results.filter((result) => result.ok);
  const seconds = median((passing.length ? passing : results).map((result) => result.seconds));
  if (timings[name] !== seconds) changed.push(`${name} ${timings[name] ?? '-'} → ${seconds}`);
  timings[name] = seconds;
}
for (const name of Object.keys(timings).filter((name) => !names.has(name))) {
  changed.push(`${name} ${timings[name]} → (dropped)`);
  delete timings[name];
}
const sorted = Object.fromEntries(Object.entries(timings).sort(([a], [b]) => a.localeCompare(b)));
writeFileSync(BROWSER_TIMINGS_FILE, `${JSON.stringify(sorted, null, 2)}\n`);
console.log(`[browser-timings] ${files.length} summaries, ${runs.size} suites; ${changed.length} changed${changed.length ? `:\n  ${changed.join('\n  ')}` : ''}`);
