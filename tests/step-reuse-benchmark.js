// What step reuse saves on a document shaped like a real assembly (npm run bench:step-reuse): tests/assembly-model.js with 40 parts,
// two circular Features patterns and late steps placed on faces of early parts (about 300 steps), driven through the editor in Node
// against the real kernel with `timing` on every evaluation. For each operation: the steps a checkpoint held (`cached`), the steps a
// recorded result served (`reused`), the steps that ran OCCT (`replayed`), the kernel time and the wall time; then the WebAssembly heap
// and the evaluator's estimate of what it retains. Not part of any gate. Run it alone on an idle host.
//
// Environment: PARTS (40), COUNT (instances per pattern, 90), REUSE=off (the evaluator without step reuse, the "before" numbers),
// LIMITS (JSON evaluator limits), BENCH_OUT (default .cache/step-reuse), BENCH_FILE (default results-<reuse>.json).
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { getOC } from 'replicad';
import * as kernel from '../src/kernel.js';
import { resolveFeatures } from '../src/document.js';
import { createEditor } from '../src/editor.js';
import { assemblyModel } from './assembly-model.js';

await kernel.initializeKernel({ wasmBinary: await readFile(new URL(import.meta.resolve('replicad-opencascadejs/wasm'))) });
const OUT = process.env.BENCH_OUT || join('.cache', 'step-reuse');
const reuse = process.env.REUSE !== 'off';
const limits = { ...(process.env.LIMITS ? JSON.parse(process.env.LIMITS) : {}), ...(reuse ? {} : { stepReuse: false }) };
const heapMiB = () => +(getOC().wasmMemory.buffer.byteLength / 1048576).toFixed(1);
const now = () => performance.now();

const features = assemblyModel({ parts: Number(process.env.PARTS ?? 40), count: Number(process.env.COUNT ?? 90) });
const results = { startedAt: new Date().toISOString(), reuse, limits, node: process.version, steps: features.length, operations: [] };
console.log(`${features.length} steps, step reuse ${reuse ? 'on' : 'off'}`);

let started = now();
const cold = kernel.evaluateDocument(resolveFeatures(features));
results.coldEvaluationMs = Math.round(now() - started);
results.bodies = cold.bodies.length;
results.triangles = cold.triangles.length / 3;
console.log(`cold evaluation outside the evaluator: ${results.coldEvaluationMs} ms, ${results.bodies} bodies`);

const evaluator = kernel.createDocumentEvaluator(limits);
let last = null;
const editor = createEditor({
  evaluate(resolved, options) {
    try {
      const mesh = evaluator.evaluate(structuredClone(resolved), { ...options, timing: true });
      const timing = mesh?.mesh?.timing ?? mesh?.timing;
      if (timing) last = { cached: timing.cached, reused: timing.reused ?? 0, replayed: Object.keys(timing.steps).length, kernelMs: Math.round(timing.totalMs) };
      return Promise.resolve(mesh);
    } catch (error) { return Promise.reject(error); }
  },
  inspect: (resolved, request) => Promise.resolve(evaluator.inspect(structuredClone(resolved), request)),
  endSession(id) { evaluator.endSession(id); },
  cancel() {},
});
const op = async (label, run) => {
  last = null;
  const begun = now();
  const ok = await run();
  const row = { op: label, ok, wallMs: Math.round(now() - begun), ...(last ?? { cached: null }) };
  results.operations.push(row);
  console.log(`${row.op.padEnd(40)} ok=${String(row.ok).padEnd(5)} cached=${String(row.cached).padEnd(4)} reused=${String(row.reused ?? '').padEnd(4)} replayed=${String(row.replayed ?? '').padEnd(4)} kernel=${String(row.kernelMs ?? '').padStart(7)} ms  wall=${String(row.wallMs).padStart(7)} ms`);
};
const index = (id) => editor.state.features.findIndex((feature) => feature.id === id);
const draftWith = (changes) => ({ ...editor.state.draft, ...changes });
try {
  await op('open (cold rebuild)', () => editor.load({ features }).then((r) => r.ok));
  results.heapAfterOpenMiB = heapMiB();
  // An early step: the first hole of the first part (step 2).
  const early = index('c0a');
  await op('early edit: first preview', async () => editor.begin(null, early) && editor.preview(draftWith({ diameter: 7 })));
  await op('early edit: second preview', () => editor.preview(draftWith({ diameter: 7.5 })));
  await op('early edit: apply', () => editor.apply(draftWith({ diameter: 7.5 })));
  await op('undo early edit', () => editor.undo());
  await op('redo early edit', () => editor.redo());
  await op('undo early edit again', () => editor.undo());
  await op('early suppress', () => editor.setFeatureSuppressed(early, true));
  await op('early unsuppress', () => editor.setFeatureSuppressed(early, false));
  // An early block that later steps sit on (step 1): its boss, cut, slot and a late step follow its top face.
  const block = index('b0');
  await op('early block height edit: apply', async () => editor.begin(null, block) && editor.apply(draftWith({ height: 12 })));
  await op('undo block edit', () => editor.undo());
  await op('marker back 1', () => editor.stepTimeline(-1));
  await op('marker to end', () => editor.setTimelinePosition(features.length));
  await op('marker to step 20', () => editor.setTimelinePosition(20));
  await op('marker to end again', () => editor.setTimelinePosition(features.length));
  // The worst case: the source of a pattern, which every instance repeats.
  const source = index('s0');
  await op('pattern source edit: apply', async () => editor.begin(null, source) && editor.apply(draftWith({ diameter: 1.4 })));
  await op('undo pattern source edit', () => editor.undo());
  results.heapAfterMiB = heapMiB();
  if (evaluator.retainedDetail) {
    const detail = evaluator.retainedDetail();
    results.retained = { checkpoints: detail.checkpoints.length, estimatedMiB: +(detail.bytes / 1048576).toFixed(1), bytesBy: detail.bytesBy, ...(detail.steps ? { steps: detail.steps } : {}) };
  }
  // The result on screen must be exactly what a cold evaluation of the same document gives.
  const fresh = kernel.evaluateDocument(resolveFeatures(editor.state.activeFeatures));
  const shown = { ...editor.state.mesh };
  delete shown.timing;
  results.equalsCold = JSON.stringify(shown.bodies) === JSON.stringify(fresh.bodies) && shown.faces.length === fresh.faces.length && shown.triangles.length === fresh.triangles.length;
} finally { evaluator.dispose(); }
console.log(`heap MiB: after open ${results.heapAfterOpenMiB}, after all ${results.heapAfterMiB}; retained ${JSON.stringify(results.retained)}; final result equals a cold evaluation: ${results.equalsCold}`);
await mkdir(OUT, { recursive: true });
await writeFile(join(OUT, process.env.BENCH_FILE || `results-${reuse ? 'on' : 'off'}.json`), JSON.stringify(results, null, 1));
