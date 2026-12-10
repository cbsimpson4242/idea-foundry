// Duration-balanced sharding of the browser gate (tests/browser-shard.js): parsing BROWSER_SHARD, and the
// longest-processing-time split that every CI shard computes on its own.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { assignShards, median, parseBrowserShard, shardSuites, suiteSeconds } from './browser-shard.js';

// Median seconds per suite on GitHub's ubuntu-latest over three gate runs; smoke's 267 s split by its local dev/prod ratio.
const MEASURED = {
  'smoke-dev': 136, 'smoke-prod': 131, 'project-store': 211, pattern: 198, sketch: 136, 'geometry-cache': 95,
  'component-inspect': 94, round: 87, 'solid-create': 87, 'mesh-solid': 81, timeline: 75, 'instant-preview': 72,
  'linked-parts': 60, 'mesh-detail': 57, shell: 55, 'modify-faces': 51, 'move-appearance': 45, 'extrude-drag': 45,
  'extrude-options': 44, 'face-gizmo': 43, manufacturing: 43, 'thread-performance': 40, split: 40, 'sketch-solver': 39,
  thread: 38, recovery: 38, 'move-gizmo': 37, 'command-access': 36, select: 35, 'profile-selection': 34,
  construction: 34, 'document-tabs': 33, reload: 32, 'construct-insert': 31, assemble: 29, inspect: 29,
  'narrow-handles': 28, 'revolve-sweep-loft': 28, 'profile-extrude-handle': 27, 'ortho-views': 26, 'sketch-tools': 25,
  'face-center': 25, 'adaptive-snap': 24, 'browser-panel': 23, 'face-edit-regression': 23, 'typed-handles': 23,
  'move-drag': 23, surface: 22, parameters: 21, 'section-wait': 19, analysis: 18, project: 18, 'section-pick': 16,
  'extrude-multi-face': 16, feedback: 16, 'section-move': 15, 'keyboard-safety': 15, 'section-live': 15,
  'engine-recovery': 15, 'extrude-empty': 14, 'command-flow': 14, 'sketch-typed': 10, 'align-faces': 10,
  'display-style': 8, 'sketch-snap': 6, 'ribbon-toggle': 6, ribbon: 6, 'command-palette': 4, 'kernel-parallel': 4,
};
// Rows in an order unrelated to their durations, as in SUITES.
const ROWS = Object.keys(MEASURED).sort().map((name) => [name, `tests/${name}-runner.js`]);
const names = (rows) => rows.map(([name]) => name);
const allShards = (rows, count, timings) => Array.from({ length: count }, (_, i) => shardSuites(rows, { index: i + 1, count }, timings));

test('BROWSER_SHARD parsing', () => {
  assert.equal(parseBrowserShard(undefined), null);
  assert.equal(parseBrowserShard(''), null);
  assert.equal(parseBrowserShard('  '), null);
  assert.deepEqual(parseBrowserShard('1/6'), { index: 1, count: 6 });
  assert.deepEqual(parseBrowserShard(' 10 / 10 '), { index: 10, count: 10 });
  assert.deepEqual(parseBrowserShard('1/1'), { index: 1, count: 1 });
  for (const bad of ['0/6', '7/6', '1/0', '2', '1/', '/6', 'a/b', '1.5/6', '-1/6', '1/6/2']) {
    assert.throws(() => parseBrowserShard(bad), /BROWSER_SHARD=.*use i\/n/, bad);
  }
});

test('median and the default for suites without a timing', () => {
  assert.equal(median([]), null);
  assert.equal(median([3]), 3);
  assert.equal(median([5, 1, 3]), 3);
  assert.equal(median([4, 1, 3, 2]), 2.5);
  const seconds = suiteSeconds({ a: 10, b: 30, c: 20 });
  assert.equal(seconds('a'), 10);
  assert.equal(seconds('unknown'), 20);
  assert.equal(suiteSeconds({})('anything'), 1, 'no timings: every suite counts the same');
  assert.equal(suiteSeconds({ a: 0, b: 4 })('a'), 0, 'a zero timing is a timing');
});

test('no shard keeps every row; one shard keeps them all in order', () => {
  assert.equal(shardSuites(ROWS, null, MEASURED), ROWS);
  assert.deepEqual(shardSuites(ROWS, { index: 1, count: 1 }, MEASURED), ROWS);
  assert.deepEqual(shardSuites([], { index: 2, count: 3 }, MEASURED), []);
});

test('every suite lands on exactly one shard, in SUITES order, for any shard count', () => {
  for (const count of [1, 2, 3, 6, 7, 10, 68, 80]) {
    const shards = allShards(ROWS, count, MEASURED);
    assert.deepEqual(names(shards.flat()).sort(), names(ROWS).sort(), `${count} shards cover every suite once`);
    for (const shard of shards) assert.deepEqual(shard, ROWS.filter((row) => shard.includes(row)), 'SUITES order within a shard');
    if (count >= ROWS.length) assert.ok(shards.every((shard) => shard.length <= 1), 'more shards than suites: at most one each');
  }
});

test('the assignment is deterministic and ties go by SUITES order, then to the lowest shard', () => {
  const first = assignShards(ROWS, 10, MEASURED);
  for (let i = 0; i < 3; i += 1) assert.deepEqual(assignShards(ROWS, 10, { ...MEASURED }), first);
  // Equal durations: the first rows fill the shards in order, the next go to the lowest least-loaded shard.
  const rows = ['a', 'b', 'c', 'd', 'e'].map((name) => [name, `${name}.js`]);
  const equal = Object.fromEntries(rows.map(([name]) => [name, 5]));
  assert.deepEqual(assignShards(rows, 3, equal).map((shard) => names(shard.rows)), [['a', 'd'], ['b', 'e'], ['c']]);
  // Longest first: the long suite gets a shard to itself, the rest share the other.
  const timed = { a: 1, b: 1, c: 10, d: 1, e: 1 };
  assert.deepEqual(assignShards(rows, 2, timed).map((shard) => [names(shard.rows), shard.seconds]), [[['c'], 10], [['a', 'b', 'd', 'e'], 4]]);
});

test('suites missing from the timings count as the median and still run', () => {
  const rows = [...ROWS, ['brand-new', 'tests/brand-new-runner.js']];
  const shards = assignShards(rows, 10, MEASURED);
  const home = shards.find((shard) => shard.rows.some(([name]) => name === 'brand-new'));
  assert.ok(home, 'the new suite is on a shard');
  const expected = home.rows.reduce((sum, [name]) => sum + (MEASURED[name] ?? median(Object.values(MEASURED))), 0);
  assert.equal(home.seconds, expected);
  assert.equal(names(shards.flatMap((shard) => shard.rows)).length, rows.length);
  // With no timings file at all, the split is by count.
  const sizes = assignShards(ROWS, 6, {}).map((shard) => shard.rows.length);
  assert.ok(Math.max(...sizes) - Math.min(...sizes) <= 1, `no timings: balanced by count ${sizes}`);
});

test('name filters: the filtered suites are split among the shards, each exactly once', () => {
  const filtered = ROWS.filter(([name]) => name.includes('extrude'));
  const shards = allShards(filtered, 2, MEASURED);
  assert.deepEqual(names(shards.flat()).sort(), names(filtered).sort());
  assert.ok(shards.every((shard) => shard.length), 'both shards get work');
  const smoke = ROWS.filter(([name]) => name.includes('smoke'));
  assert.deepEqual(allShards(smoke, 2, MEASURED).map(names), [['smoke-dev'], ['smoke-prod']], 'the two smoke passes run on separate shards');
});

test('10 shards on the measured timings are within 10% of the ideal, or the single longest suite', () => {
  const shards = assignShards(ROWS, 10, MEASURED);
  const totals = shards.map((shard) => shard.seconds);
  const total = Object.values(MEASURED).reduce((sum, seconds) => sum + seconds, 0);
  assert.equal(totals.reduce((sum, seconds) => sum + seconds, 0), total);
  const ideal = total / 10;
  const longest = Math.max(...Object.values(MEASURED));
  assert.ok(Math.max(...totals) <= Math.max(ideal * 1.1, longest), `shard totals ${totals} vs ideal ${ideal}`);
  // Far better than the old index-modulo split, whose slowest shard is what the gate waits for.
  const modulo = Array.from({ length: 10 }, (_, i) => ROWS.filter((_, index) => index % 10 === i)
    .reduce((sum, [name]) => sum + MEASURED[name], 0));
  assert.ok(Math.max(...totals) < Math.max(...modulo));
});
