// Step reuse, randomized (tests/step-reuse-fuzz.js): seeded sequences of edits, inserted steps (severing cuts, Moves of the pieces,
// Create Copy, Bodies patterns, Mirrors, Intersects, Extrudes limited to listed bodies, Fillets and Chamfers, Sketches, Holes and face
// Extrudes on named faces, sketch text, mixed Extrudes of a block's top and a sketch profile and edits of that sketch), deletions,
// suppressions, reorders, Undo and Redo on a generated assembly, each result compared with a fresh full rebuild; an evaluation that
// reports a face refresh is compared again with the patched recipe stored. A new or resized round is evaluated
// as being edited (the stricter round checks) and compared with a fresh rebuild given the same edited set. A failure prints the command that replays exactly
// that run: FUZZ_SEED=<seed> FUZZ_OPERATIONS=<operations> node --test tests/step-reuse-fuzz.test.js (the same model, the same
// sequence). Longer runs: FUZZ=<operations> npm run bench:step-reuse (its own model; it prints its own replay command). In a file of
// its own: every fresh rebuild grows the WebAssembly heap a little, so the run gets its own process.
import assert from 'node:assert/strict';
import { before, test } from 'node:test';
import { readFile } from 'node:fs/promises';
import * as kernel from '../src/kernel.js';
import { resolveFeatures } from '../src/document.js';
import { fuzzSteps } from './step-reuse-fuzz.js';

before(async () => kernel.initializeKernel({ wasmBinary: await readFile(new URL(import.meta.resolve('replicad-opencascadejs/wasm'))) }));

const MODEL = { parts: 3, count: 4, late: 2, patternAfter: [0] };
const SEEDS = process.env.FUZZ_SEED ? [Number(process.env.FUZZ_SEED)] : [11, 29];
const OPERATIONS = Number(process.env.FUZZ_OPERATIONS ?? 70);

// About a minute per seed on a free core; the limit leaves room for a loaded machine without letting a hang pass unnoticed.
test('randomized: seeded edits, inserts, deletes, suppressions, reorders, Undo and Redo each equal a fresh rebuild', { timeout: SEEDS.length * 5 * 60_000 }, () => {
  const kinds = {};
  let edited = 0, refreshed = 0;
  for (const seed of SEEDS) {
    let stats;
    try { stats = fuzzSteps({ kernel, resolveFeatures, seed, operations: OPERATIONS, model: MODEL }); } catch (error) {
      error.message += `\n  replay it: FUZZ_SEED=${seed} FUZZ_OPERATIONS=${error.operation ?? OPERATIONS} node --test tests/step-reuse-fuzz.test.js`;
      throw error;
    }
    console.log(`seed ${seed}: ${JSON.stringify(stats)}`);
    assert.ok(stats.checked > OPERATIONS * 0.7 && stats.reused > 0, `seed ${seed}: ${JSON.stringify(stats)}`);
    for (const [kind, count] of Object.entries(stats.kinds)) kinds[kind] = (kinds[kind] ?? 0) + count;
    edited += stats.edited;
    refreshed += stats.refreshed;
  }
  if (!process.env.FUZZ_SEED) {
    for (const kind of ['sever', 'move-piece', 'copy', 'bodies-pattern', 'mirror', 'intersect', 'extrude-objects', 'round', 'edit-round', 'face-ref', 'move-ref', 'text', 'edit-text', 'mixed-extrude', 'edit-mixed-sketch']) assert.ok(kinds[kind] > 0, `the run made a ${kind}: ${JSON.stringify(kinds)}`);
    assert.ok(edited > 0, 'the run evaluated rounds being edited');
    assert.ok(refreshed > 0, 'the run brought face references up to date');
  }
});

// The same with instances (docs/INSTANCES.md): blocks placed again, instances moved, copied and made independent, among every other
// change; each result equal to a fresh rebuild, refusals included.
test('randomized with instances: every change equals a fresh rebuild', { timeout: 5 * 60_000 }, () => {
  const seed = Number(process.env.FUZZ_INSTANCE_SEED ?? 47);
  let stats;
  try { stats = fuzzSteps({ kernel, resolveFeatures, seed, operations: Number(process.env.FUZZ_OPERATIONS ?? 50), model: { ...MODEL, instances: true } }); } catch (error) {
    error.message += `\n  replay it: FUZZ_INSTANCE_SEED=${seed} FUZZ_OPERATIONS=${error.operation ?? 50} node --test tests/step-reuse-fuzz.test.js`;
    throw error;
  }
  console.log(`instances, seed ${seed}: ${JSON.stringify(stats)}`);
  assert.ok((stats.kinds.instance ?? 0) >= 1, `an instance was placed: ${JSON.stringify(stats.kinds)}`);
});
