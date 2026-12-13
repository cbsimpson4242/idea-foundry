// The browser regression gate (tests/browser-all.js) must not drift from the runners and the package.json scripts:
// every runner and every browser script target is either in its SUITES table or listed below with a reason.
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { test } from 'node:test';
import { ALL_BROWSER_MODES, browserModes, parseBrowserModes } from './browser-modes.js';
import { assignShards, loadBrowserTimings, shardSuites } from './browser-shard.js';

const root = new URL('../', import.meta.url);
const read = (path) => readFileSync(new URL(path, root), 'utf8');

// Browser entry points deliberately left out of the gate. Each needs a reason; remove the entry when the file goes.
const NOT_IN_GATE = new Map([
  // Benchmarks: they measure timings and are run by hand (npm run bench:*), one at a time on an idle host.
  ['tests/primitive-preview-browser.js', 'benchmark (bench:primitive-preview)'],
  ['tests/round-preview-benchmark.js', 'benchmark (bench:round-preview)'],
  ['tests/instant-preview-benchmark.js', 'benchmark (bench:instant-preview)'],
  ['tests/state-cost-benchmark.js', 'benchmark (bench:state-cost)'],
  ['tests/section-live-benchmark.js', 'benchmark (bench:section-live) on a project file given by hand'],
  ['tests/open-cache-benchmark.js', 'benchmark (bench:open-cache) on a project file given by hand'],
  ['tests/geometry-share-benchmark.js', 'benchmark (bench:geometry-share) of a large generated project shared through a project store'],
  ['tests/sketch-drag-reference-benchmark.js', 'benchmark (bench:sketch-drag-reference) of sketch pointer-move time on a 544-line sketch, with and without a Tangent line'],
  ['tests/project-open-benchmark.js', 'kernel-only benchmark (bench:project-open) on a project file given by hand'],
  ['tests/kernel-reuse-benchmark.js', 'kernel-only benchmark (bench:kernel-reuse), run by hand with node'],
  ['tests/step-reuse-benchmark.js', 'kernel-only benchmark (bench:step-reuse), run by hand with node'],
  ['tests/shell-naming-benchmark.js', 'kernel-only benchmark (bench:shell-naming), run by hand with node'],
  ['tests/face-edit-naming-benchmark.js', 'kernel-only benchmark (bench:face-edit-naming), run by hand with node'],
  ['tests/pattern-naming-benchmark.js', 'kernel-only benchmark (bench:pattern-naming), run by hand with node'],
  ['tests/move-names-benchmark.js', 'kernel-only benchmark (bench:move-naming), run by hand with node'],
  ['tests/pattern-preview-benchmark.js', 'benchmark (bench:pattern-preview)'],
  ['tests/pattern-speed-benchmark.js', 'kernel-only benchmark (bench:pattern-speed), run by hand with node'],
  ['tests/pattern-speedup-benchmark.js', 'kernel-only benchmark (bench:pattern-speedup), run by hand with node'],
  ['tests/pattern-import-benchmark.js', 'kernel-only benchmark (bench:pattern-import), run by hand with node'],
  ['tests/primitive-preview-benchmark.js', 'kernel-only benchmark run by hand with node; it has no script'],
  ['tests/naming-rebuild-benchmark.js', 'kernel-only benchmark run by hand with node; it has no script'],
  ['tests/face-names-benchmark.js', 'kernel-only benchmark run by hand with node; it has no script'],
  ['tests/round-check-benchmark.js', 'kernel-only benchmark of the Fillet / Chamfer checks, run by hand with node; it has no script'],
  ['tests/drawing-measure-benchmark.js', 'pure benchmark of resolving drawing dimensions on a large model table, run by hand with node; it has no script'],
  ['tests/interaction-cost-benchmark.js', 'kernel-only benchmark (bench:interaction-cost), run by hand with node on models given by hand'],
  ['tests/interaction-cost-browser.js', 'benchmark (bench:interaction-browser) on models given by hand'],
  // Subsets of a gated suite, for running one scenario by hand.
  ['tests/pattern-feature-pick-runner.js', 'the Features face-pick scenario alone; the gated pattern suite already runs it (test:browser:pattern-feature-pick)'],
  // Diagnostics: they log evidence and do not assert.
  ['tests/pattern-axis-repro-browser.js', 'diagnostic reproduction of the Circular Pattern axis report; logs, does not assert'],
  ['tests/round-limit-survey.js', 'kernel-only survey of Fillet / Chamfer size limits (node tests/round-limit-survey.js); prints a table, does not assert'],
  ['tests/mesh-records-dump.js', 'kernel-only listing of every mesh record\'s names (node tests/mesh-records-dump.js), to compare two builds with diff; does not assert'],
]);

// [name, file, pinned mode or null] rows of the SUITES table, read from the source so the gate script itself is not run.
function gateSuites() {
  const source = read('tests/browser-all.js');
  const block = source.match(/const SUITES = \[\n([\s\S]*?)\n\];/);
  assert.ok(block, 'tests/browser-all.js has a `const SUITES = [ ... ];` table');
  const rows = block[1].split('\n').map((line) => line.trim()).filter((line) => line && !line.startsWith('//'));
  return rows.map((row) => {
    const match = row.match(/^\['([\w-]+)', '(tests\/[\w.-]+\.js)'(?:, '(\w+)')?\],?$/);
    assert.ok(match, `SUITES row has the form ['name', 'tests/file.js'], or ['name', 'tests/file.js', 'mode'], : ${row}`);
    return [match[1], match[2], match[3] ?? null];
  });
}

const scripts = JSON.parse(read('package.json')).scripts;
const scriptTarget = (command) => command.match(/^node (tests\/[\w.-]+\.js)\b/)?.[1] ?? null;
const testFiles = readdirSync(new URL('tests/', root)).filter((file) => file.endsWith('.js'));

test('every SUITES row names an existing file, and names and files are unique', () => {
  const suites = gateSuites();
  assert.ok(suites.length > 40, 'the SUITES table parsed');
  for (const [name, file] of suites) assert.ok(existsSync(new URL(file, root)), `SUITES '${name}' points at a missing file ${file}`);
  const duplicate = (values) => values.filter((value, index) => values.indexOf(value) !== index);
  assert.deepEqual(duplicate(suites.map(([name]) => name)), [], 'duplicate suite names');
  // A runner may be listed more than once only as rows pinned to different modes (smoke-dev, smoke-prod).
  for (const [name, , pinned] of suites) {
    if (pinned) assert.ok(ALL_BROWSER_MODES.includes(pinned), `SUITES '${name}' is pinned to an unknown mode ${pinned}`);
  }
  for (const file of duplicate(suites.map(([, file]) => file))) {
    const rows = suites.filter(([, other]) => other === file);
    assert.ok(rows.every(([, , pinned]) => pinned), `${file} is listed twice: each of its rows must be pinned to a mode`);
    assert.deepEqual(duplicate(rows.map(([, , pinned]) => pinned)), [], `${file} is pinned twice to the same mode`);
  }
});

test('the smoke suite runs in both modes by default, as one pinned row per mode', () => {
  const smoke = gateSuites().filter(([, file]) => file === 'tests/browser-smoke.js');
  assert.deepEqual(smoke.map(([name, , pinned]) => [name, pinned]), [['smoke-dev', 'development'], ['smoke-prod', 'production']]);
  assert.equal(scriptTarget(scripts['test:browser']), 'tests/browser-smoke.js', 'npm run test:browser still runs smoke in both modes');
});

test('tests/browser-timings.json names only gate suites, with non-negative seconds', () => {
  const names = new Set(gateSuites().map(([name]) => name));
  const timings = loadBrowserTimings();
  assert.ok(Object.keys(timings).length > 40, 'the timings file parsed');
  for (const [name, seconds] of Object.entries(timings)) {
    assert.ok(names.has(name), `browser-timings.json lists ${name}, which is not in SUITES (npm run browser:timings drops it)`);
    assert.ok(Number.isFinite(seconds) && seconds >= 0, `browser-timings.json: ${name} has ${seconds} seconds`);
  }
});

test('every browser runner file is in the gate or explicitly excluded', () => {
  const inGate = new Set(gateSuites().map(([, file]) => file));
  const missing = testFiles.filter((file) => /-runner\.js$|-run\.js$/.test(file)).map((file) => `tests/${file}`)
    .filter((file) => !inGate.has(file) && !NOT_IN_GATE.has(file));
  assert.deepEqual(missing, [], 'add these runners to SUITES in tests/browser-all.js, or to NOT_IN_GATE here with a reason');
});

test('every test:browser:* and bench:* script target is in the gate or explicitly excluded', () => {
  const inGate = new Set(gateSuites().map(([, file]) => file));
  const missing = [];
  for (const [name, command] of Object.entries(scripts)) {
    if (!/^(test:browser|bench:)/.test(name) || name === 'test:browser:all') continue;
    const file = scriptTarget(command);
    assert.ok(file, `script ${name} runs \`node tests/<file>.js\`: ${command}`);
    assert.ok(existsSync(new URL(file, root)), `script ${name} points at a missing file ${file}`);
    if (!inGate.has(file) && !NOT_IN_GATE.has(file)) missing.push(`${name} → ${file}`);
  }
  assert.deepEqual(missing, [], 'add these scripts\' runners to SUITES in tests/browser-all.js, or to NOT_IN_GATE here with a reason');
  assert.equal(scriptTarget(scripts['test:browser:all']), 'tests/browser-all.js');
});

test('exclusions are current: each excluded file exists and is not also in the gate', () => {
  const inGate = new Set(gateSuites().map(([, file]) => file));
  for (const [file, reason] of NOT_IN_GATE) {
    assert.ok(reason, `${file} needs a reason`);
    assert.ok(existsSync(new URL(file, root)), `NOT_IN_GATE lists a missing file ${file}`);
    assert.ok(!inGate.has(file), `${file} is both in SUITES and in NOT_IN_GATE`);
  }
});

test('every runner in the gate chooses its modes through tests/browser-modes.js', () => {
  const ignoring = gateSuites().map(([, file]) => file).filter((file) => !/from '\.\/browser-modes\.js'/.test(read(file)));
  assert.deepEqual(ignoring, [], 'these runners ignore BROWSER_MODES: import { browserModes } from \'./browser-modes.js\' and use it for the mode list');
});

test('no test helper is orphaned: every tests/*.js is reachable from the gate, a script, a unit test or an exclusion', () => {
  // Static imports, dynamic imports and './file.js' strings (runners that import exercises by table) all count.
  const references = (file) => [...read(`tests/${file}`).matchAll(/['"]\.\/([\w.-]+\.js)['"]/g)].map((match) => match[1]);
  const roots = [
    ...gateSuites().map(([, file]) => file),
    ...Object.values(scripts).map(scriptTarget).filter(Boolean),
    ...NOT_IN_GATE.keys(),
  ].map((path) => path.replace(/^tests\//, ''));
  const reached = new Set();
  const pending = [...roots, ...testFiles.filter((file) => file.endsWith('.test.js'))];
  while (pending.length) {
    const file = pending.pop();
    if (reached.has(file) || !testFiles.includes(file)) continue;
    reached.add(file);
    pending.push(...references(file));
  }
  assert.deepEqual(testFiles.filter((file) => !reached.has(file)), [], 'nothing runs these files: use them from a runner, delete them, or list them in NOT_IN_GATE');
});

test('BROWSER_MODES parsing', () => {
  assert.deepEqual(browserModes({}), ['development', 'production']);
  assert.deepEqual(browserModes({ BROWSER_MODES: '' }), ['development', 'production']);
  assert.deepEqual(browserModes({ BROWSER_MODES: 'production' }), ['production']);
  assert.deepEqual(browserModes({ BROWSER_MODES: 'development' }), ['development']);
  assert.deepEqual(browserModes({ BROWSER_MODES: ' production , development ' }), ['development', 'production']);
  assert.deepEqual(parseBrowserModes('production,production'), ['production']);
  assert.throws(() => parseBrowserModes('prod'), /BROWSER_MODES="prod"/);
  assert.throws(() => parseBrowserModes(','), /BROWSER_MODES/);
  assert.throws(() => browserModes({ BROWSER_MODES: 'installed' }), /BROWSER_MODES/);
});

test('the real gate splits into duration-balanced shards that run every suite exactly once', () => {
  const suites = gateSuites();
  const timings = loadBrowserTimings();
  for (const count of [1, 2, 6, 10]) {
    const shards = Array.from({ length: count }, (_, i) => shardSuites(suites, { index: i + 1, count }, timings));
    assert.deepEqual(shards.flat().map(([name]) => name).sort(), suites.map(([name]) => name).sort(), `${count} shards cover every suite once`);
    shards.forEach((shard) => assert.deepEqual(shard, suites.filter((row) => shard.includes(row)), 'each shard keeps SUITES order'));
  }
  const totals = assignShards(suites, 10, timings).map((shard) => shard.seconds);
  const ideal = totals.reduce((sum, seconds) => sum + seconds, 0) / 10;
  const longest = Math.max(...suites.map(([name]) => timings[name] ?? 0));
  assert.ok(Math.max(...totals) <= Math.max(ideal * 1.1, longest), `10 shards balanced: ${totals.map(Math.round)} vs ideal ${Math.round(ideal)}`);
});
