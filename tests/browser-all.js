// Regression gate: run every browser suite one after another, never concurrently, and keep
// going after a failure. Each suite runs in its own process with its output saved to its own
// log. Ends with a per-suite summary and exits non-zero if any suite failed.
//
//   npm run test:browser:all                       # every suite
//   npm run test:browser:all -- shell sketch       # only suites whose name contains a word
//   BROWSER_MODES=development,production npm run test:browser:all   # every suite in both modes
//   BROWSER_LOG_DIR=logs/browser npm run test:browser:all
//   BROWSER_SUITE_TIMEOUT_MINUTES=60 npm run test:browser:all
//   BROWSER_SHARD=2/6 npm run test:browser:all     # only every 6th suite starting at the 2nd (CI shards)
//
// Sharding (tests/browser-shard.js): BROWSER_SHARD="i/n" keeps the suites whose index in SUITES is i-1 modulo n,
// after any name filters. .github/workflows/browser.yml runs the full gate this way on GitHub Actions. The order
// of SUITES therefore decides the shards: keep the slowest suites spread out so no shard runs far longer.
//
// Mode policy: by default every suite runs once, against the production build (dist/ served by
// `vite preview`), and the smoke suite also runs against the Vite dev server, so the dev-server
// path is still exercised in every gate run. BROWSER_MODES (production, development, or
// development,production) applies one mode list to every suite instead. The runners read it
// through tests/browser-modes.js. The production passes need a build, so this script refuses to
// start without one: run `npm run build` first.
//
// tests/browser-gate.test.js (part of `npm test`) fails when a runner or a test:browser:* script
// is neither listed here nor in its commented exclusion list.
import { spawn } from 'node:child_process';
import { createWriteStream, existsSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { ALL_BROWSER_MODES, parseBrowserModes } from './browser-modes.js';
import { parseBrowserShard, shardSuites } from './browser-shard.js';

// name → runner file. Every runner reads its modes from BROWSER_MODES (see the mode policy above).
const SUITES = [
  ['smoke', 'tests/browser-smoke.js'],
  ['select', 'tests/select-browser-runner.js'],
  ['extrude-drag', 'tests/extrude-drag-runner.js'],
  ['adaptive-snap', 'tests/adaptive-snap-runner.js'],
  ['extrude-options', 'tests/extrude-options-runner.js'],
  ['extrude-multi-face', 'tests/extrude-multi-face-runner.js'],
  ['extrude-empty', 'tests/extrude-empty-runner.js'],
  ['ribbon', 'tests/ribbon-browser-runner.js'],
  ['ribbon-toggle', 'tests/ribbon-toggle-browser-runner.js'],
  ['linked-parts', 'tests/linked-parts-browser-runner.js'],
  ['command-access', 'tests/command-access-browser-runner.js'],
  ['keyboard-safety', 'tests/keyboard-safety-browser-runner.js'],
  ['command-flow', 'tests/command-flow-browser-runner.js'],
  ['feedback', 'tests/feedback-browser-runner.js'],
  ['engine-recovery', 'tests/engine-recovery-browser-runner.js'],
  ['solid-create', 'tests/create-browser-runner.js'],
  ['sketch-snap', 'tests/sketch-snap-browser-runner.js'],
  ['sketch-typed', 'tests/sketch-typed-browser-runner.js'],
  ['round', 'tests/round-browser-runner.js'],
  ['instant-preview', 'tests/instant-preview-runner.js'],
  ['sketch', 'tests/sketch-browser-runner.js'],
  ['sketch-tools', 'tests/sketch-tools-browser-runner.js'],
  ['sketch-solver', 'tests/sketch-solver-browser-runner.js'],
  ['pattern', 'tests/pattern-browser-runner.js'],
  ['timeline', 'tests/timeline-browser-runner.js'],
  ['inspect', 'tests/inspect-browser-runner.js'],
  ['analysis', 'tests/solid-analysis-browser-runner.js'],
  ['section-pick', 'tests/section-pick-browser-runner.js'],
  ['section-wait', 'tests/section-wait-browser-runner.js'],
  ['mesh-solid', 'tests/mesh-solid-browser-runner.js'],
  ['section-move', 'tests/section-move-browser-runner.js'],
  ['surface', 'tests/surface-browser-runner.js'],
  ['manufacturing', 'tests/manufacturing-browser-runner.js'],
  ['component-inspect', 'tests/component-inspect-browser-runner.js'],
  ['shell', 'tests/shell-browser-runner.js'],
  ['thread', 'tests/thread-browser-runner.js'],
  ['thread-performance', 'tests/thread-performance-browser.js'],
  ['project', 'tests/project-browser-runner.js'],
  ['recovery', 'tests/recovery-browser-runner.js'],
  ['reload', 'tests/reload-browser-runner.js'],
  ['geometry-cache', 'tests/geometry-cache-browser-runner.js'],
  ['project-store', 'tests/project-store-browser-runner.js'],
  ['document-tabs', 'tests/document-tabs-browser-runner.js'],
  ['command-palette', 'tests/command-palette-browser-runner.js'],
  ['split', 'tests/split-browser-runner.js'],
  ['modify-faces', 'tests/modify-faces-browser-runner.js'],
  ['move-appearance', 'tests/move-appearance-browser-runner.js'],
  ['align-faces', 'tests/align-faces-runner.js'],
  ['browser-panel', 'tests/browser-panel-runner.js'],
  ['move-drag', 'tests/move-drag-runner.js'],
  ['typed-handles', 'tests/typed-handles-runner.js'],
  ['move-gizmo', 'tests/move-gizmo-runner.js'],
  ['face-gizmo', 'tests/face-gizmo-runner.js'],
  ['section-live', 'tests/section-live-browser-runner.js'],
  ['mesh-detail', 'tests/mesh-detail-browser-runner.js'],
  ['construction', 'tests/construction-run.js'],
  ['face-center', 'tests/face-center-runner.js'],
  ['face-edit-regression', 'tests/face-edit-regression-browser-runner.js'],
  ['ortho-views', 'tests/ortho-views-run.js'],
  ['profile-extrude-handle', 'tests/profile-extrude-handle-runner.js'],
  ['profile-selection', 'tests/profile-selection-runner.js'],
  ['kernel-parallel', 'tests/kernel-parallel-browser.js'],
  ['revolve-sweep-loft', 'tests/form-browser-runner.js'],
  ['display-style', 'tests/display-style-browser-runner.js'],
  ['construct-insert', 'tests/construct-insert-runner.js'],
  ['narrow-handles', 'tests/narrow-handles-runner.js'],
  ['assemble', 'tests/assemble-browser-runner.js'],
  ['parameters', 'tests/parameters-browser-runner.js'],
];

// Suites that run in both modes when BROWSER_MODES is unset; every other suite runs in production only.
const BOTH_MODES_BY_DEFAULT = new Set(['smoke']);

let modeOverride = null;
try {
  modeOverride = process.env.BROWSER_MODES?.trim() ? parseBrowserModes(process.env.BROWSER_MODES) : null;
} catch (error) {
  console.error(error.message);
  process.exit(2);
}
const suiteModes = (name) => modeOverride ?? (BOTH_MODES_BY_DEFAULT.has(name) ? [...ALL_BROWSER_MODES] : ['production']);

let shard = null;
try {
  shard = parseBrowserShard(process.env.BROWSER_SHARD);
} catch (error) {
  console.error(error.message);
  process.exit(2);
}

const filters = process.argv.slice(2);
const matched = filters.length ? SUITES.filter(([name]) => filters.some((word) => name.includes(word))) : SUITES;
if (!matched.length) {
  console.error(`No suite matches ${filters.join(', ')}. Suites: ${SUITES.map(([name]) => name).join(', ')}`);
  process.exit(2);
}
const selected = shardSuites(SUITES, matched, shard);
if (shard) {
  console.log(`[browser-all] shard ${shard.index}/${shard.count}: ${selected.length} of ${matched.length} suites: ${selected.map(([name]) => name).join(', ') || '(none)'}`);
  if (!selected.length) process.exit(0);
}
if (selected.some(([name]) => suiteModes(name).includes('production')) && !existsSync('dist/index.html')) {
  console.error('dist/index.html is missing: run `npm run build` first (production passes serve dist/).');
  process.exit(2);
}

const stamp = new Date().toISOString().replace(/[:.]/g, '-');
const logDir = process.env.BROWSER_LOG_DIR || join('.cache', 'browser-all', stamp);
const timeoutMs = Number(process.env.BROWSER_SUITE_TIMEOUT_MINUTES || 45) * 60_000;
await mkdir(logDir, { recursive: true });
console.log(modeOverride
  ? `[browser-all] mode policy: BROWSER_MODES=${modeOverride.join(',')} for every suite`
  : `[browser-all] mode policy: production for every suite; ${[...BOTH_MODES_BY_DEFAULT].join(', ')} also in development (BROWSER_MODES=development,production runs every suite in both)`);

function modeLines(output, mode) {
  return output.split('\n').filter((line) => /\bPASS\b/.test(line) && new RegExp(`\\b${mode}\\b`).test(line)).length;
}

function runSuite(name, file, modes) {
  return new Promise((resolve) => {
    const started = Date.now();
    const logPath = join(logDir, `${name}.log`);
    const log = createWriteStream(logPath);
    let output = '';
    // Own process group so a timeout also stops the runner's Vite server and Chromium.
    const child = spawn(process.execPath, [file], {
      env: { ...process.env, BROWSER_MODES: modes.join(',') },
      stdio: ['ignore', 'pipe', 'pipe'],
      detached: true,
    });
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      try { process.kill(-child.pid, 'SIGKILL'); } catch { /* already gone */ }
    }, timeoutMs);
    const capture = (chunk) => { output += chunk; log.write(chunk); };
    child.stdout.on('data', capture);
    child.stderr.on('data', capture);
    child.on('close', (code, signal) => {
      clearTimeout(timer);
      // Reap anything the runner left behind (a hung preview server, a stray browser).
      try { process.kill(-child.pid, 'SIGKILL'); } catch { /* none left */ }
      const seconds = Math.round((Date.now() - started) / 1000);
      const exit = timedOut ? `timeout ${timeoutMs / 60_000}m` : signal ? `signal ${signal}` : `exit ${code}`;
      // PASS lines per mode; null for a mode the suite was not asked to run and printed nothing for.
      const passes = (mode) => {
        const count = modeLines(output, mode);
        return modes.includes(mode) || count ? count : null;
      };
      log.end(`\n[browser-all] ${name}: ${exit} after ${seconds}s\n`, () => resolve({
        name,
        file,
        modes,
        ok: !timedOut && code === 0,
        exit,
        seconds,
        developmentPasses: passes('development'),
        productionPasses: passes('production'),
        log: logPath,
      }));
    });
  });
}

const results = [];
for (const [name, file] of selected) {
  const modes = suiteModes(name);
  console.log(`[browser-all] ${name} (${file}, ${modes.join(',')}) …`);
  const result = await runSuite(name, file, modes);
  results.push(result);
  console.log(`[browser-all] ${name}: ${result.ok ? 'PASS' : 'FAIL'} (${result.exit}, ${result.seconds}s) → ${result.log}`);
}

const pad = (value, width) => String(value).padEnd(width);
const width = Math.max(...results.map((result) => result.name.length), 5);
const shown = (count) => count ?? '-';
console.log(`\n${pad('suite', width)}  result  exit          time   modes                   PASS lines dev/prod  log`);
for (const result of results) {
  console.log(`${pad(result.name, width)}  ${pad(result.ok ? 'PASS' : 'FAIL', 6)}  ${pad(result.exit, 12)}  ${pad(`${result.seconds}s`, 5)}  ${pad(result.modes.join(','), 22)}  ${pad(`${shown(result.developmentPasses)}/${shown(result.productionPasses)}`, 19)}  ${result.log}`);
}
console.log('(- = mode not run)');
const failed = results.filter((result) => !result.ok);
console.log(`\n${results.length - failed.length}/${results.length} suites passed${failed.length ? `; failed: ${failed.map((result) => result.name).join(', ')}` : ''}`);
await writeFile(join(logDir, 'summary.json'), JSON.stringify(results, null, 2));
process.exit(failed.length ? 1 : 0);
