#!/usr/bin/env node
// Orchestrates the stage 0 comparison (started by native/scripts/compare.sh; see docs/NATIVE.md). Runs every case and size of
// the chosen profile on every side, one process per side, case and size (so peak memory is that case's), takes medians and
// writes results.json and results.md into the output folder.
import { spawn } from 'node:child_process';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { cpus, totalmem, release } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = fileURLToPath(new URL('.', import.meta.url));

function parseArgs(argv) {
  const args = { profile: 'default', out: resolve(here, '../bench-out'), sides: null, cases: null, threads: cpus().length, binaries: {}, timeoutMs: 60 * 60 * 1000 };
  for (let i = 0; i < argv.length; i++) {
    const key = argv[i];
    const value = () => { const v = argv[++i]; if (v === undefined) throw new Error(`${key} needs a value`); return v; };
    if (key === '--profile') args.profile = value();
    else if (key === '--out') args.out = resolve(value());
    else if (key === '--sides') args.sides = value().split(',').filter(Boolean);
    else if (key === '--cases') args.cases = value().split(',').filter(Boolean);
    else if (key === '--threads') args.threads = Number(value());
    else if (key === '--binary') { const [version, path] = value().split('='); args.binaries[version] = path; }
    else if (key === '--repetitions') args.repetitions = Number(value());
    else throw new Error(`unknown argument ${key}`);
  }
  return args;
}

const args = parseArgs(process.argv.slice(2));
const definition = JSON.parse(await readFile(join(here, 'workloads.json'), 'utf8'));
const profile = definition.profiles[args.profile];
if (!profile) throw new Error(`unknown profile ${args.profile}`);
const repetitions = args.repetitions ?? profile.repetitions;
const versions = Object.keys(args.binaries);
const matched = versions[0], newest = versions[1];

// Every side: how to start one measurement.
const SIDES = {
  'wasm-node': { label: 'WASM Node', command: () => [process.execPath, [join(here, 'wasm-bench.js')]] },
  'wasm-chromium': { label: 'WASM Chromium', command: () => [process.execPath, [join(here, 'chromium-bench.js')]] },
  'native-single': { label: 'Native 1T', command: () => [args.binaries[matched], ['--threads', '1']] },
  'native-parallel': { label: 'Native MT', command: () => [args.binaries[matched], ['--threads', String(args.threads)]] },
  'newest-single': { label: `Native ${newest} 1T`, command: () => [args.binaries[newest], ['--threads', '1']] },
  'newest-parallel': { label: `Native ${newest} MT`, command: () => [args.binaries[newest], ['--threads', String(args.threads)]] },
};
const sides = (args.sides ?? Object.keys(SIDES)).filter((side) => SIDES[side] && (!side.startsWith('newest') || newest) && (!side.startsWith('native') || matched));
const cases = definition.cases.filter((c) => !args.cases || args.cases.includes(c.id));

await mkdir(join(args.out, 'logs'), { recursive: true });

function run(side, caseId, size) {
  const [command, base] = SIDES[side].command();
  const argv = [...base, '--case', caseId, '--size', size, '--warmup', String(profile.warmup), '--repetitions', String(repetitions)];
  return new Promise((done) => {
    const child = spawn(command, argv, { stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '', stderr = '';
    child.stdout.on('data', (chunk) => { stdout += chunk; });
    child.stderr.on('data', (chunk) => { stderr += chunk; });
    const timer = setTimeout(() => child.kill('SIGKILL'), args.timeoutMs);
    child.on('close', async (code, signal) => {
      clearTimeout(timer);
      await writeFile(join(args.out, 'logs', `${caseId}-${size}-${side}.log`), `$ ${command} ${argv.join(' ')}\n${stderr}\n--- stdout ---\n${stdout}`);
      const line = stdout.trim().split('\n').reverse().find((l) => l.startsWith('{'));
      let result = null;
      try { result = line ? JSON.parse(line) : null; } catch { result = null; }
      if (!result) result = { error: signal ? `killed by ${signal}` : `exit ${code}: ${stderr.trim().split('\n').slice(-3).join(' | ')}` };
      if (code !== 0 && !result.error) result.error = `exit ${code}`;
      done(result);
    });
  });
}

const median = (values) => { const s = [...values].sort((a, b) => a - b), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };

function summarise(result) {
  if (!result || result.error || !result.runs?.length) return { error: result?.error ?? 'no result' };
  const phases = {};
  for (const name of Object.keys(result.runs[0].phases)) phases[name] = median(result.runs.map((r) => r.phases[name] ?? 0));
  return {
    median_ms: median(result.runs.map((r) => r.total)), min_ms: Math.min(...result.runs.map((r) => r.total)), max_ms: Math.max(...result.runs.map((r) => r.total)),
    phases, metrics: result.metrics, peak_rss_kib: result.memory?.peak_rss_kib ?? null, wasm_heap_kib: result.memory?.wasm_heap_kib ?? null,
    threads: result.execution?.threads, occt: result.occt,
  };
}

// Differences of `other` from `reference` beyond the tolerances in workloads.json; [] when equivalent.
function differences(reference, other) {
  const tol = definition.equivalence, out = [];
  if (!reference?.metrics || !other?.metrics) return out;
  const a = reference.metrics, b = other.metrics;
  const rel = (x, y) => Math.abs(x - y) / Math.max(Math.abs(x), Math.abs(y), 1e-300);
  if (rel(a.volume, b.volume) > tol.volume_rel) out.push(`volume ${((b.volume / a.volume - 1) * 100).toPrecision(3)}%`);
  if (rel(a.area, b.area) > tol.area_rel) out.push(`area ${((b.area / a.area - 1) * 100).toPrecision(3)}%`);
  for (const key of ['solids', 'faces', 'edges', 'vertices']) if (a[key] !== b[key]) out.push(`${key} ${a[key]}→${b[key]}`);
  if (a.valid !== b.valid) out.push(`valid ${a.valid}→${b.valid}`);
  if (!b.valid) out.push('invalid shape');
  if (a.mesh && b.mesh && rel(a.mesh.triangles, b.mesh.triangles) > tol.mesh_triangles_rel) out.push(`triangles ${a.mesh.triangles}→${b.mesh.triangles}`);
  return out;
}

const rows = [];
const started = Date.now();
for (const c of cases) {
  for (const size of profile.sizes) {
    if (!c.sizes[size]) continue;
    const row = { case: c.id, size, params: c.sizes[size], sides: {} };
    for (const side of sides) {
      process.stderr.write(`[${new Date().toISOString().slice(11, 19)}] ${c.id} ${size} ${side} ... `);
      const raw = await run(side, c.id, size);
      row.sides[side] = { ...summarise(raw), raw };
      process.stderr.write(row.sides[side].error ? `FAILED (${row.sides[side].error.split('\n')[0]})\n` : `${row.sides[side].median_ms.toFixed(1)} ms\n`);
    }
    // Reference: the WebAssembly build in Node (what the app computes today); else the first side that has a result.
    const referenceSide = ['wasm-node', ...sides].find((side) => row.sides[side]?.metrics);
    row.reference = referenceSide ?? null;
    row.equivalence = {};
    for (const side of sides) {
      if (row.sides[side]?.error) row.equivalence[side] = ['failed'];
      else if (side !== referenceSide) row.equivalence[side] = differences(row.sides[referenceSide], row.sides[side]);
    }
    if (referenceSide && !row.sides[referenceSide].metrics?.valid) row.equivalence[referenceSide] = ['invalid shape'];
    row.equivalent = Object.values(row.equivalence).every((list) => list.length === 0);
    rows.push(row);
  }
}

const environment = {
  date: new Date().toISOString(), cpu: cpus()[0]?.model ?? 'unknown', logical_cpus: cpus().length, memory_gib: Math.round(totalmem() / 2 ** 30),
  kernel: release(), node: process.versions.node, profile: args.profile, warmup: profile.warmup, repetitions,
  native_threads: args.threads, occt_matched: matched ?? null, occt_newest: newest ?? null, sides, wall_s: Math.round((Date.now() - started) / 1000),
};

// ---- Markdown -----------------------------------------------------------------------------------------------------------------
const ms = (s) => (s && !s.error ? (s.median_ms >= 100 ? s.median_ms.toFixed(0) : s.median_ms.toFixed(1)) : s ? 'failed' : '–');
const factor = (a, b) => (a && b && !a.error && !b.error ? `${(a.median_ms / b.median_ms).toFixed(1)}×` : '–');
const mib = (s) => (s && !s.error && s.peak_rss_kib ? Math.round(s.peak_rss_kib / 1024) : '–');
const sizeLabel = (row) => `${row.size} (${Object.entries(row.params).map(([k, v]) => `${k} ${v}`).join(', ')})`;
const threadsOf = (side) => rows.map((r) => r.sides[side]?.threads).find(Boolean);
const lines = [];
lines.push('# Native OCCT versus WebAssembly: stage 0 benchmark', '');
lines.push(`Run ${environment.date} on ${environment.cpu}, ${environment.logical_cpus} logical CPUs, ${environment.memory_gib} GiB; Node ${environment.node}.`);
lines.push(`Profile \`${args.profile}\`: ${profile.warmup} warm-up and ${repetitions} timed repetitions per case and side; medians in milliseconds (total of the measured phases, setup excluded).`);
lines.push(`WebAssembly: OCCT 8.0.1 from replicad-opencascadejs. Native: OCCT ${matched ?? 'n/a'}${newest ? ` (and ${newest} in the last table)` : ''} from conda-forge, dynamically linked. Native MT uses ${threadsOf('native-parallel') ?? args.threads} OCCT threads; WASM Chromium uses ${threadsOf('wasm-chromium') ?? 'min(4, cores)'} (the app's cap).`);
lines.push(`Equivalence is checked against WASM Node: volume and area within ${definition.equivalence.volume_rel} relative, solid, face, edge and vertex counts exact, BRepCheck_Analyzer validity, display triangles within ${definition.equivalence.mesh_triangles_rel * 100}%. ⚠ marks a difference.`, '');
lines.push('| Case | Size | WASM Node | WASM Chromium | Native 1T | Native MT | Node ÷ 1T | Chromium ÷ MT | Node ÷ MT | Peak MiB Node / Chromium / 1T / MT | Equivalence |');
lines.push('| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- | --- |');
for (const r of rows) {
  const s = r.sides;
  const eq = r.equivalent ? 'ok' : `⚠ ${Object.entries(r.equivalence).filter(([, l]) => l.length).map(([side, l]) => `${SIDES[side].label}: ${l.join(', ')}`).join('; ')}`;
  lines.push(`| ${r.case} | ${sizeLabel(r)} | ${ms(s['wasm-node'])} | ${ms(s['wasm-chromium'])} | ${ms(s['native-single'])} | ${ms(s['native-parallel'])} | ${factor(s['wasm-node'], s['native-single'])} | ${factor(s['wasm-chromium'], s['native-parallel'])} | ${factor(s['wasm-node'], s['native-parallel'])} | ${mib(s['wasm-node'])} / ${mib(s['wasm-chromium'])} / ${mib(s['native-single'])} / ${mib(s['native-parallel'])} | ${eq} |`);
}
lines.push('', '## Phases (median ms)', '');
lines.push('| Case | Size | Phase | ' + sides.map((side) => SIDES[side].label).join(' | ') + ' |');
lines.push('| --- | --- | --- | ' + sides.map(() => '---:').join(' | ') + ' |');
for (const r of rows) {
  const names = [...new Set(sides.flatMap((side) => Object.keys(r.sides[side]?.phases ?? {})))];
  for (const name of names) lines.push(`| ${r.case} | ${r.size} | ${name} | ${sides.map((side) => { const v = r.sides[side]?.phases?.[name]; return v === undefined ? '–' : v.toFixed(1); }).join(' | ')} |`);
}
if (newest && sides.includes('newest-single')) {
  lines.push('', `## OCCT ${newest} versus ${matched}, native (median ms)`, '');
  lines.push(`| Case | Size | ${matched} 1T | ${newest} 1T | change | ${matched} MT | ${newest} MT | change | Same result |`);
  lines.push('| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | --- |');
  const change = (a, b) => (a && b && !a.error && !b.error ? `${((b.median_ms / a.median_ms - 1) * 100).toFixed(0)}%` : '–');
  for (const r of rows) {
    const s = r.sides, diff = differences(s['native-single'], s['newest-single']);
    lines.push(`| ${r.case} | ${r.size} | ${ms(s['native-single'])} | ${ms(s['newest-single'])} | ${change(s['native-single'], s['newest-single'])} | ${ms(s['native-parallel'])} | ${ms(s['newest-parallel'])} | ${change(s['native-parallel'], s['newest-parallel'])} | ${diff.length ? `⚠ ${diff.join(', ')}` : 'ok'} |`);
  }
}
const failures = rows.flatMap((r) => sides.filter((side) => r.sides[side]?.error).map((side) => `- ${r.case} ${r.size} ${SIDES[side].label}: ${r.sides[side].error.split('\n')[0]}`));
if (failures.length) lines.push('', '## Failures', '', ...failures);
lines.push('', `Total wall time ${environment.wall_s} s. Per-process logs are in \`logs/\`; raw runs in \`results.json\`.`, '');

const strip = rows.map((r) => ({ ...r, sides: Object.fromEntries(Object.entries(r.sides).map(([k, v]) => [k, { ...v, runs: v.raw?.runs, raw: undefined }])) }));
await writeFile(join(args.out, 'results.json'), JSON.stringify({ schema: 1, environment, equivalence_tolerances: definition.equivalence, rows: strip }, null, 2));
await writeFile(join(args.out, 'results.md'), lines.join('\n'));
process.stderr.write(`wrote ${join(args.out, 'results.md')} and results.json\n`);
if (rows.some((r) => !r.equivalent)) process.stderr.write('note: some cases differ between sides; see the Equivalence column\n');
