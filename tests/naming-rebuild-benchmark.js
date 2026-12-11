// Benchmark: a cold rebuild of an ~80-step part (not part of any gate), for the cost of persistent face names (docs/TOPOLOGY_NAMING.md).
//
//   node tests/naming-rebuild-benchmark.js            prints one JSON line: steps, median and every rebuild time (ms)
//   BENCH_RUNS=9 node tests/naming-rebuild-benchmark.js
//
// The part: a cylinder hub with ribs (boxes) joined around it, holes (cylinders) cut through the ribs, fillets and chamfers on rib
// edges, rim fillets, and a few later boxes. The fillets are picked from the evaluated mesh the way the interface picks them (each
// edge record as the round's edge reference, with whatever the kernel reports for it), so the same script measures the app before
// and after a change. Each rebuild is evaluateDocument (no checkpoints), the slowest path.
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { initializeKernel, evaluateDocument } from '../src/kernel.js';
import { resolveFeatures } from '../src/document.js';

await initializeKernel({ wasmBinary: await readFile(fileURLToPath(import.meta.resolve('replicad-opencascadejs/wasm'))) });

const runs = Number(process.env.BENCH_RUNS || 5);
let serial = 0;
const id = () => `f${++serial}`;
const xy = { origin: 'XY' };
const features = [{ id: id(), type: 'cylinder', operation: 'new', placement: xy, u: 0, v: 0, diameter: 40, height: 30 }];
const hub = features[0].id;
const run = (list) => evaluateDocument(resolveFeatures(list));
const reference = (edge) => { const { a, m, b, d, name } = edge; return { a, m, b, d, ...(name ? { name } : {}) }; };
const RIBS = 12;
for (let i = 0; i < RIBS; i++) {
  const angle = (i / RIBS) * 2 * Math.PI;
  const [c, s] = [Math.cos(angle), Math.sin(angle)];
  // Axis-aligned ribs on a ring: alternately along X and Y so each stays a box.
  const along = i % 2 === 0;
  const centre = [c * 30, s * 30];
  features.push({ id: id(), type: 'box', operation: 'join', placement: xy, u: centre[0] - (along ? 15 : 2), v: centre[1] - (along ? 2 : 15), length: along ? 30 : 4, width: along ? 4 : 30, height: 12 + (i % 3) });
}
for (let i = 0; i < 12; i++) {
  const angle = ((i + 0.5) / 12) * 2 * Math.PI;
  features.push({ id: id(), type: 'cylinder', operation: 'cut', placement: xy, u: Math.cos(angle) * 34, v: Math.sin(angle) * 34, diameter: 3, height: 40 });
}
// Steps the kernel refuses (a rib that does not reach the hub, a hole that misses) are left out.
const settle = () => {
  for (;;) {
    try { return run(features); } catch (error) {
      const at = features.findIndex((feature) => feature.id === error.featureId);
      if (at <= 0) throw error;
      features.splice(at, 1);
    }
  }
};
// Rounds: one per step, each on its own vertical edge of the base part (filleting one vertical edge leaves the others where they
// are), alternating fillet and chamfer.
const base = settle();
const vertical = base.edges.filter((edge) => edge.body === hub && edge.curve === 'LINE' && edge.convex && Math.abs(edge.a[2] - edge.b[2]) > 1);
for (const [index, edge] of vertical.slice(0, 80 - 8 - features.length).entries()) {
  features.push({ id: id(), type: 'round', body: hub, edges: [reference(edge)], kind: index % 2 ? 'chamfer' : 'fillet', size: 0.4 });
}
while (features.length < 80) {
  const k = features.length;
  features.push({ id: id(), type: 'box', operation: 'new', placement: xy, u: 100 + k * 12, v: 0, length: 10, width: 10, height: 10 });
}
settle();

const times = [];
for (let i = 0; i < runs; i++) {
  const started = performance.now();
  const mesh = run(features);
  times.push(Math.round(performance.now() - started));
  if (!mesh) throw new Error('no model');
}
const sorted = [...times].sort((a, b) => a - b);
console.log(JSON.stringify({ steps: features.length, rounds: features.filter((feature) => feature.type === 'round').length, medianMs: sorted[Math.floor(sorted.length / 2)], times }));
