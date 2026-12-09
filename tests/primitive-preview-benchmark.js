import assert from 'node:assert/strict';
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { initializeKernel, evaluateDocument, createDocumentEvaluator } from '../src/kernel.js';
import { resolveFeatures } from '../src/document.js';

// Run serially on one host: node tests/primitive-preview-benchmark.js.
// Measures exact geometry + picking/display-data generation, not screen latency.
await initializeKernel({ wasmBinary: await readFile(fileURLToPath(import.meta.resolve('replicad-opencascadejs/wasm'))) });
const cylinder = { id: 'f1', type: 'cylinder', operation: 'new', placement: { origin: 'XY' }, u: 0, v: 0, diameter: 50, height: 60 };
const history = [cylinder, { ...cylinder, id: 'f2', operation: 'cut', diameter: 24, height: 70 }];
for (const [height, kind, size] of [[60, 'chamfer', 3], [0, 'fillet', 2]]) {
  const mesh = evaluateDocument(resolveFeatures(history));
  const { a, m, b, d } = mesh.edges.find(edge => Math.abs(edge.m[2] - height) < 1e-5 && Math.hypot(edge.m[0], edge.m[1]) > 20);
  history.push({ id: `f${history.length + 1}`, type: 'round', body: 'f1', kind, size, edges: [{ a, m, b, d }] });
}
const median = values => {
  const sorted = values.slice().sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
};
const results = [];
for (const type of ['box', 'cylinder']) {
  for (const operation of ['new', 'join', 'cut']) {
    const primitive = { ...cylinder, id: 'f5', type, operation, u: operation === 'new' ? 80 : 20, diameter: 20, length: 15, width: 15 };
    const programs = Array.from({ length: 14 }, (_, i) => resolveFeatures([...history, { ...primitive, height: 20 + i }]));
    const session = createDocumentEvaluator();
    const samples = {};
    try {
      for (const [name, evaluate] of [['fresh', evaluateDocument], ['cached', features => session.evaluate(features)]]) {
        samples[name] = programs.map(features => {
          const start = performance.now();
          evaluate(features);
          return performance.now() - start;
        });
      }
      // Check exact output equivalence outside the timed region.
      assert.deepEqual(session.evaluate(programs.at(-1)), evaluateDocument(programs.at(-1)));
      results.push({ type, operation, freshMedianMs: median(samples.fresh.slice(2)), cachedMedianMs: median(samples.cached.slice(2)), samples });
    } finally { session.dispose(); }
  }
}
await mkdir('.cache', { recursive: true });
await writeFile('.cache/primitive-preview-benchmark.json', JSON.stringify({ history, results }, null, 2));
console.table(results.map(({ type, operation, freshMedianMs, cachedMedianMs }) => ({ type, operation, freshMedianMs: freshMedianMs.toFixed(2), cachedMedianMs: cachedMedianMs.toFixed(2), speedup: (freshMedianMs / cachedMedianMs).toFixed(2) })));
