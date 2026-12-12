// Cost of naming a Shell's faces (docs/TOPOLOGY_NAMING.md, Cost): a plate with a grid of through holes (about 20, 100 and 500 faces)
// shelled Inside with its top removed. For each body: the Shell step's own time (the evaluator's step timing), the part of it spent
// naming the result's faces (shell-kernel.js shellNamingCost: what turning the naming off would save) and the exact distance
// computations the naming made. Median of RUNS evaluations from nothing. Not part of any gate: `node tests/shell-naming-benchmark.js`.
import { readFile } from 'node:fs/promises';
import { createDocumentEvaluator, initializeKernel } from '../src/kernel.js';
import { resolveFeatures } from '../src/document.js';
import { analyzeSketch } from '../src/sketch-profiles.js';
import { shellNamingCost } from '../src/shell-kernel.js';
import { multi } from './sketch-fixtures.js';

await initializeKernel({ wasmBinary: await readFile(new URL(import.meta.resolve('replicad-opencascadejs/wasm'))) });
const RUNS = Number(process.env.RUNS ?? 5);
// A plate `columns` x `rows` holes (pitch 6 mm, diameter 2 mm), 4 mm thick: 6 + columns x rows faces.
export function plate(columns, rows) {
  const shapes = [{ rect: [columns * 6, rows * 6, 0, 0] }];
  for (let i = 0; i < columns; i++) for (let j = 0; j < rows; j++) shapes.push({ circle: [1, 3 + 6 * i, 3 + 6 * j] });
  const sketch = multi(shapes, { id: 'f1' });
  const outer = analyzeSketch(sketch).profiles.find((profile) => profile.holes?.length === columns * rows);
  return [sketch, { id: 'f2', type: 'profile-extrude', sketch: 'f1', profiles: [outer.key], operation: 'new', distance: 4 }];
}
const median = (values) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];

const rows = [];
for (const [columns, count] of [[2, 7], [8, 12], [26, 19]]) {
  const base = plate(columns, count);
  const top = { index: -1 };
  const evaluator = createDocumentEvaluator({ stepReuse: false, rungMs: 0 });
  let mesh;
  try { mesh = evaluator.evaluate(resolveFeatures(base)); } finally { evaluator.dispose(); }
  const face = mesh.faces.find((item) => JSON.stringify(item.name?.faces) === '["f2:end"]');
  Object.assign(top, { index: face.index, center: face.center, plane: face.plane, name: { faces: ['f2:end'] } });
  const shell = { id: 'f3', type: 'shell', body: 'f2', faces: [top], direction: 'inside', insideThickness: 0.5, outsideThickness: 0, kind: 'sharp', tangentChain: false };
  const steps = [], naming = [], distances = [];
  let faces = 0;
  for (let run = 0; run < RUNS; run++) {
    const each = createDocumentEvaluator({ stepReuse: false, rungMs: 0 });
    try {
      const result = each.evaluate(resolveFeatures([...base, shell]), { timing: true });
      const cost = shellNamingCost();
      steps.push(result.timing.steps.f3);
      naming.push(cost.ms);
      distances.push(cost.distances);
      faces = result.faces.filter((item) => item.body === 'f2').length;
    } finally { each.dispose(); }
  }
  const shellMs = median(steps), namingMs = median(naming);
  rows.push({ 'input faces': 6 + columns * count, 'result faces': faces, 'Shell step ms': Math.round(shellMs), 'naming ms': Math.round(namingMs), 'naming share': `${(100 * namingMs / shellMs).toFixed(1)}%`, distances: median(distances) });
}
console.table(rows);
