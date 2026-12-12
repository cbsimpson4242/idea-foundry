// Benchmark (not part of any gate): what the Fillet / Chamfer checks of src/round-check.js cost.
//
//   node tests/round-check-benchmark.js        prints JSON lines
//
// 1. blendOverlap on 300 picked edges (the check before building that compares picked edges across the faces they share): a
//    200 x 200 x 10 plate with 144 holes, every hole rim (288) and its 12 outer edges, as an Auto Fillet would pick them, at a size
//    where nothing overlaps (so every candidate pair is looked at). Median of BENCH_RUNS calls.
// 2. A cold rebuild of a document with many rounds: a 120 x 120 x 10 plate with 36 holes and 36 Fillet / Chamfer steps, one per hole
//    rim; the kernel's timing phases give the time per round step and the part of it the checks take ('round:precheck' before
//    building, 'round:check' after it).
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { makeBox, makeCylinder } from 'replicad';
import { createDocumentEvaluator, evaluateDocument, initializeKernel } from '../src/kernel.js';
import { resolveFeatures } from '../src/document.js';
import { bindEdgeTable, computeEdgeTable } from '../src/edge-table-kernel.js';
import { blendOverlap } from '../src/round-check.js';

await initializeKernel({ wasmBinary: await readFile(fileURLToPath(import.meta.resolve('replicad-opencascadejs/wasm'))) });
const runs = Number(process.env.BENCH_RUNS || 5);
const now = () => performance.now();
const median = (values) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];

{
  let plate = makeBox([0, 0, 0], [200, 200, 10]);
  for (let i = 0; i < 12; i++) {
    for (let j = 0; j < 12; j++) {
      const hole = makeCylinder(3, 20, [10 + i * 16, 10 + j * 16, -5]);
      const next = plate.cut(hole);
      plate.delete(); hole.delete();
      plate = next;
    }
  }
  const bound = bindEdgeTable(computeEdgeTable(plate), plate);
  try {
    const picked = bound.found.filter((item) => item.frame.convex);
    const entries = picked.map((item) => ({ item, setbacks: [item.frame.k, item.frame.k], per: [item.frame.k, item.frame.k] }));
    const times = [];
    for (let run = 0; run < runs; run++) {
      const started = now();
      const found = blendOverlap(entries);
      times.push(now() - started);
      if (found) throw new Error('nothing should overlap at 1 mm');
    }
    console.log(JSON.stringify({ check: 'blendOverlap', edges: entries.length, medianMs: Math.round(median(times) * 10) / 10, ms: times.map((ms) => Math.round(ms * 10) / 10) }));
  } finally { bound.release(); plate.delete(); }
}

{
  const xy = { origin: 'XY' };
  const features = [{ id: 'f1', type: 'box', operation: 'new', placement: xy, u: 0, v: 0, length: 120, width: 120, height: 10 }];
  let serial = 1;
  const id = () => `f${++serial}`;
  for (let i = 0; i < 6; i++) {
    for (let j = 0; j < 6; j++) features.push({ id: id(), type: 'cylinder', operation: 'cut', placement: xy, u: 10 + i * 20, v: 10 + j * 20, diameter: 8, height: 10 });
  }
  const base = evaluateDocument(resolveFeatures(features));
  const rims = base.edges.filter((edge) => edge.curve === 'CIRCLE' && Math.abs(edge.m[2] - 10) < 1e-6);
  rims.forEach((edge, index) => {
    const { a, m, b, d, name } = edge;
    features.push({ id: id(), type: 'round', body: 'f1', edges: [{ a, m, b, d, ...(name ? { name } : {}) }], kind: index % 2 ? 'chamfer' : 'fillet', size: 1 });
  });
  const rounds = features.filter((feature) => feature.type === 'round').map((feature) => feature.id);
  const samples = [];
  for (let run = 0; run < runs; run++) {
    const evaluator = createDocumentEvaluator();
    const mesh = evaluator.evaluate(resolveFeatures(structuredClone(features)), { accepted: true, timing: true });
    const { steps, phases } = mesh.timing;
    samples.push({
      roundSteps: rounds.reduce((sum, key) => sum + (steps[key] ?? 0), 0),
      precheck: phases['round:precheck'] ?? 0,
      check: phases['round:check'] ?? 0,
      total: mesh.timing.totalMs,
    });
  }
  const pick = (key) => Math.round(median(samples.map((sample) => sample[key])) * 10) / 10;
  const per = (key) => Math.round(median(samples.map((sample) => sample[key])) / rounds.length * 100) / 100;
  console.log(JSON.stringify({ rebuild: 'plate with 36 holes, 36 round steps', rounds: rounds.length, totalMs: pick('total'), roundStepsMs: pick('roundSteps'), precheckMs: pick('precheck'), checkMs: pick('check'), perRoundMs: { step: per('roundSteps'), precheck: per('precheck'), check: per('check') } }));
}
