// The browser regression gate (tests/browser-all.js) must not drift from the runners and the package.json scripts:
// every runner and every browser script target is either in its SUITES table or listed below with a reason.
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { test } from 'node:test';
import { browserModes, parseBrowserModes } from './browser-modes.js';
import { parseBrowserShard, shardSuites } from './browser-shard.js';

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
  ['tests/project-open-benchmark.js', 'kernel-only benchmark (bench:project-open) on a project file given by hand'],
  ['tests/kernel-reuse-benchmark.js', 'kernel-only benchmark (bench:kernel-reuse), run by hand with node'],
  ['tests/pattern-preview-benchmark.js', 'benchmark (bench:pattern-preview)'],
  ['tests/pattern-speed-benchmark.js', 'kernel-only benchmark (bench:pattern-speed), run by hand with node'],
  ['tests/primitive-preview-benchmark.js', 'kernel-only benchmark run by hand with node; it has no script'],
  ['tests/interaction-cost-benchmark.js', 'kernel-only benchmark (bench:interaction-cost), run by hand with node on models given by hand'],
  ['tests/interaction-cost-browser.js', 'benchmark (bench:interaction-browser) on models given by hand'],
  // Subsets of a gated suite, for running one scenario by hand.
  ['tests/pattern-feature-pick-runner.js', 'the Features face-pick scenario alone; the gated pattern suite already runs it (test:browser:pattern-feature-pick)'],
  // Diagnostics: they log evidence and do not assert.
  ['tests/pattern-axis-repro-browser.js', 'diagnostic reproduction of the Circular Pattern axis report; logs, does not assert'],
]);

// [name, file] rows of the SUITES table, read from the source so the gate script itself is not run.
function gateSuites() {
  const source = read('tests/browser-all.js');
  const block = source.match(/const SUITES = \[\n([\s\S]*?)\n\];/);
  assert.ok(block, 'tests/browser-all.js has a `const SUITES = [ ... ];` table');
  const rows = block[1].split('\n').map((line) => line.trim()).filter((line) => line && !line.startsWith('//'));
  return rows.map((row) => {
    const match = row.match(/^\['([\w-]+)', '(tests\/[\w.-]+\.js)'\],?$/);
    assert.ok(match, `SUITES row has the form ['name', 'tests/file.js'], : ${row}`);
    return [match[1], match[2]];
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
  assert.deepEqual(duplicate(suites.map(([, file]) => file)), [], 'a runner listed twice');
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

test('BROWSER_SHARD parsing', () => {
  assert.equal(parseBrowserShard(undefined), null);
  assert.equal(parseBrowserShard(''), null);
  assert.equal(parseBrowserShard('  '), null);
  assert.deepEqual(parseBrowserShard('1/6'), { index: 1, count: 6 });
  assert.deepEqual(parseBrowserShard(' 6 / 6 '), { index: 6, count: 6 });
  assert.deepEqual(parseBrowserShard('1/1'), { index: 1, count: 1 });
  for (const bad of ['0/6', '7/6', '1/0', '2', '1/', '/6', 'a/b', '1.5/6', '-1/6', '1/6/2']) {
    assert.throws(() => parseBrowserShard(bad), /BROWSER_SHARD=.*use i\/n/, bad);
  }
});

test('shards split the gate: every suite runs on exactly one shard, round-robin by SUITES index', () => {
  const suites = gateSuites();
  for (const count of [1, 2, 3, 6, 7]) {
    const shards = Array.from({ length: count }, (_, i) => shardSuites(suites, suites, { index: i + 1, count }));
    assert.deepEqual(shards.flat().map(([name]) => name).sort(), suites.map(([name]) => name).sort(), `${count} shards cover every suite once`);
    const sizes = shards.map((shard) => shard.length);
    assert.ok(Math.max(...sizes) - Math.min(...sizes) <= 1, `${count} shards are balanced by count: ${sizes}`);
    shards.forEach((shard, i) => shard.forEach((row) => assert.equal(suites.indexOf(row) % count, i)));
  }
  assert.equal(shardSuites(suites, suites, null), suites, 'no shard keeps every suite');
  // Name filters apply first; the shard still uses each suite's index in the full table.
  const filtered = suites.filter(([name]) => name.includes('extrude'));
  const firstShard = shardSuites(suites, filtered, { index: 1, count: 2 });
  assert.deepEqual(firstShard, filtered.filter((row) => suites.indexOf(row) % 2 === 0));
  assert.deepEqual(shardSuites(suites, [], { index: 1, count: 2 }), []);
});
