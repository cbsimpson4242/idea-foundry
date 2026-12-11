// Speed Up Pattern on a generated 100-instance circular cut pattern (npm run bench:pattern-speedup): a Ø200 × 20 disc with a
// 2 × 8 slot through its rim patterned 100 times about Z, then a central bore cut so the pattern is not the last step. The
// editor is driven in Node against the real kernel, as the worker runs it. For each run it reports the cold open with the pattern
// applied one Boolean per instance (as every existing step), the Speed Up check (the document is already built: the check builds the
// candidate and compares both exactly), the commit (one Undo step; it reuses the checked build), and a cold open of the converted
// document. COUNT=n changes the quantity; RUNS=n repeats. Output: stdout and BENCH_OUT (default .cache/pattern-speedup/results.json).
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createDocumentEvaluator, initializeKernel } from '../src/kernel.js';
import { createEditor } from '../src/editor.js';
import { speedUpPatterns } from '../src/pattern-speedup-session.js';

await initializeKernel({ wasmBinary: await readFile(new URL(import.meta.resolve('replicad-opencascadejs/wasm'))) });
const COUNT = Number(process.env.COUNT) || 100;
const RUNS = Number(process.env.RUNS) || 1;
const OUT = process.env.BENCH_OUT || join('.cache', 'pattern-speedup');
const round = (value) => Math.round(value);

const features = [
  { id: 'f1', type: 'cylinder', operation: 'new', placement: { origin: 'XY' }, u: 0, v: 0, diameter: 200, height: 20 },
  { id: 'f2', type: 'box', operation: 'cut', placement: { origin: 'XY' }, u: 94, v: -1, length: 8, width: 2, height: 22, lift: -1 },
  { id: 'f3', type: 'pattern', kind: 'circular', objectType: 'features', objects: ['f2'], compute: 'identical', suppressed: [], axis: { origin: 'Z' }, count: COUNT, angle: 360 },
  { id: 'f4', type: 'cylinder', operation: 'cut', placement: { origin: 'XY' }, u: 0, v: 0, diameter: 40, height: 22, lift: -1 },
];
function harness() {
  const evaluator = createDocumentEvaluator();
  const kernel = {
    evaluate(resolved, options) { try { return Promise.resolve(evaluator.evaluate(structuredClone(resolved), options)); } catch (error) { return Promise.reject(error); } },
    patternSpeedup(baseline, candidate, request) { try { return Promise.resolve(evaluator.patternSpeedup(structuredClone(baseline), structuredClone(candidate), structuredClone(request))); } catch (error) { return Promise.reject(error); } },
    endSession(id) { evaluator.endSession(id); },
    cancel() {},
  };
  return { editor: createEditor(kernel), kernel, dispose: () => evaluator.dispose() };
}
const timed = async (run) => { const started = performance.now(); const value = await run(); return { ms: performance.now() - started, value }; };

const results = { startedAt: new Date().toISOString(), node: process.version, count: COUNT, runs: [] };
for (let runIndex = 0; runIndex < RUNS; runIndex++) {
  const before = harness();
  const after = harness();
  try {
    const open = await timed(() => before.editor.load({ features }));
    if (!open.value.ok) throw new Error(open.value.error);
    const volume = before.editor.state.mesh.volume;
    let check = 0;
    const kernel = { ...before.kernel, patternSpeedup: async (...args) => { const answer = await before.kernel.patternSpeedup(...args); check = answer.ms; return answer; } };
    const speedup = await timed(() => speedUpPatterns({ editor: before.editor, kernel, ids: ['f3'] }));
    if (!speedup.value.committed) throw new Error(speedup.value.summary);
    const converted = before.editor.state.features;
    const reopen = await timed(() => after.editor.load({ features: converted }));
    if (!reopen.value.ok) throw new Error(reopen.value.error);
    const row = {
      openOneByOneMs: round(open.ms), speedUpMs: round(speedup.ms), checkMs: round(check), commitMs: round(speedup.ms - check),
      openCombinedMs: round(reopen.ms), volumeOneByOne: volume, volumeCombined: after.editor.state.mesh.volume,
      faces: after.editor.state.mesh.faces.length,
    };
    results.runs.push(row);
    console.log(`run ${runIndex + 1}: open one by one ${row.openOneByOneMs} ms · Speed Up ${row.speedUpMs} ms (check ${row.checkMs}, commit ${row.commitMs}) · open combined ${row.openCombinedMs} ms · volume ${volume.toFixed(6)} → ${row.volumeCombined.toFixed(6)} · ${row.faces} faces`);
  } finally { before.dispose(); after.dispose(); }
}
await mkdir(OUT, { recursive: true });
await writeFile(join(OUT, process.env.BENCH_FILE || 'results.json'), JSON.stringify(results, null, 1));
process.exit(0);
