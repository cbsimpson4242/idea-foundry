// Step reuse, randomized (tests/step-reuse-fuzz.js): seeded sequences of edits, inserted steps, deletions, suppressions, reorders,
// Undo and Redo on a generated assembly, each result compared with a fresh full rebuild. A failure names its seed and operation;
// FUZZ=<operations> FUZZ_SEED=<seed> npm run bench:step-reuse replays it, and runs longer sequences. In a file of its own: every
// fresh rebuild grows the WebAssembly heap a little, so the run gets its own process.
import assert from 'node:assert/strict';
import { before, test } from 'node:test';
import { readFile } from 'node:fs/promises';
import * as kernel from '../src/kernel.js';
import { resolveFeatures } from '../src/document.js';
import { fuzzSteps } from './step-reuse-fuzz.js';

before(async () => kernel.initializeKernel({ wasmBinary: await readFile(new URL(import.meta.resolve('replicad-opencascadejs/wasm'))) }));

test('randomized: seeded edits, inserts, deletes, suppressions, reorders, Undo and Redo each equal a fresh rebuild', () => {
  for (const seed of [11, 29]) {
    const stats = fuzzSteps({ kernel, resolveFeatures, seed, operations: 80 });
    assert.ok(stats.checked > 60 && stats.reused > 0, `seed ${seed}: ${JSON.stringify(stats)}`);
  }
});
