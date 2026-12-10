#!/usr/bin/env node
// WebAssembly side of the stage 0 benchmark in Node: the repository's pinned replicad-opencascadejs single-threaded build (the
// module the app's kernel worker loads when it is not cross-origin isolated), running native/bench/workloads.js.
//
//   node native/bench/wasm-bench.js --case holes-combined --size small [--warmup 1] [--repetitions 5] [--workloads file]
//   node native/bench/wasm-bench.js --list
//
// Prints one JSON object (the schema shared with the native bench binary, see docs/NATIVE.md) on stdout.
import { readFile } from 'node:fs/promises';
import { performance } from 'node:perf_hooks';
import { createRequire } from 'node:module';
import { benchCase } from './workloads.js';

const require = createRequire(import.meta.url);

function parseArgs(argv) {
  const args = { warmup: 1, repetitions: 5, workloads: new URL('./workloads.json', import.meta.url) };
  for (let i = 0; i < argv.length; i++) {
    const key = argv[i], value = argv[i + 1];
    if (key === '--list') { args.list = true; continue; }
    if (!key.startsWith('--') || value === undefined) throw new Error(`bad argument ${key}`);
    i++;
    if (key === '--case') args.case = value;
    else if (key === '--size') args.size = value;
    else if (key === '--warmup') args.warmup = Number(value);
    else if (key === '--repetitions') args.repetitions = Number(value);
    else if (key === '--workloads') args.workloads = value;
    else throw new Error(`unknown argument ${key}`);
  }
  return args;
}

const args = parseArgs(process.argv.slice(2));
const definition = JSON.parse(await readFile(args.workloads, 'utf8'));
if (args.list) {
  for (const c of definition.cases) for (const size of Object.keys(c.sizes)) console.log(`${c.id} ${size}`);
  process.exit(0);
}
if (!args.case || !args.size) throw new Error('--case and --size are required');

const packageJson = require('replicad-opencascadejs/package.json');
const { default: init } = await import('replicad-opencascadejs');
const startedInit = performance.now();
const oc = await init({ print: (text) => process.stderr.write(`${text}\n`), printErr: (text) => process.stderr.write(`${text}\n`), wasmBinary: await readFile(new URL(import.meta.resolve('replicad-opencascadejs/wasm'))) });
const initMs = performance.now() - startedInit;

const result = benchCase(oc, definition, args.case, args.size, { warmup: args.warmup, repetitions: args.repetitions, now: () => performance.now() });
const usage = process.resourceUsage();
console.log(JSON.stringify({
  schema: 1,
  side: 'wasm-node',
  case: args.case,
  size: args.size,
  occt: { version: '8.0.1', source: `replicad-opencascadejs ${packageJson.version} (replicad_single.wasm)` },
  execution: { mode: 'single', threads: 1, runtime: `node ${process.versions.node}` },
  warmup: args.warmup,
  repetitions: args.repetitions,
  runs: result.runs,
  metrics: result.metrics,
  memory: { peak_rss_kib: usage.maxRSS, wasm_heap_kib: Math.round(oc.wasmMemory.buffer.byteLength / 1024) },
  init_ms: initMs,
}));
