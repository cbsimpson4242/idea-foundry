// Cost of naming a face edit's faces (docs/TOPOLOGY_NAMING.md, Cost): a plate with a grid of through holes (about 20, 100 and 500
// faces), and each face edit on it: Press Pull of the top, Offset Face, Move Face and Draft of the right side, Delete Face of one
// hole's wall, Replace Face of the top by a plane, Split Face of the top by a plane. For each: the step's own time (the evaluator's
// step timing) on the named plate and on the same plate unnamed (scaled by 1 first: the same geometry, whose names the unconverted
// Scale drops), so the difference is what naming costs; the time spent in face-ops-names-kernel.js's own functions; and the exact
// distance computations the naming made. Median of RUNS evaluations from nothing. Not part of any gate:
// `npm run bench:face-edit-naming` (SIZES=2x7,8x12 for fewer plates, KINDS='Offset Face,Draft' for fewer steps; the engine's memory
// may not last every step on the largest plate in one process: run it a step at a time).
import { readFile } from 'node:fs/promises';
import { createDocumentEvaluator, initializeKernel } from '../src/kernel.js';
import { resolveFeatures } from '../src/document.js';
import { faceEditNamingCost } from '../src/face-ops-names-kernel.js';
import { analyzeSketch } from '../src/sketch-profiles.js';
import { multi } from './sketch-fixtures.js';

await initializeKernel({ wasmBinary: await readFile(new URL(import.meta.resolve('replicad-opencascadejs/wasm'))) });
const RUNS = Number(process.env.RUNS ?? 3);
const SIZES = (process.env.SIZES ?? '2x7,8x12,26x19').split(',').map((size) => size.split('x').map(Number));
// A plate `columns` x `rows` holes (pitch 6 mm, diameter 2 mm), 4 mm thick: 6 + columns x rows faces (as tests/shell-naming-benchmark.js).
function plate(columns, rows) {
  const shapes = [{ rect: [columns * 6, rows * 6, 0, 0] }];
  for (let i = 0; i < columns; i++) for (let j = 0; j < rows; j++) shapes.push({ circle: [1, 3 + 6 * i, 3 + 6 * j] });
  const sketch = multi(shapes, { id: 'f1' });
  const outer = analyzeSketch(sketch).profiles.find((profile) => profile.holes?.length === columns * rows);
  return [sketch, { id: 'f2', type: 'profile-extrude', sketch: 'f1', profiles: [outer.key], operation: 'new', distance: 4 }];
}
const KINDS = process.env.KINDS ? process.env.KINDS.split(',') : null;
const median = (values) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];
const evaluate = (features) => {
  const evaluator = createDocumentEvaluator({ stepReuse: false, rungMs: 0 });
  try { return evaluator.evaluate(resolveFeatures(features), { timing: true }); } finally { evaluator.dispose(); }
};
const reference = (face) => ({ index: face.index, center: face.center, ...(face.plane ? { plane: face.plane } : {}) });
// The face edits of plate `mesh` (faces picked by index and centre, as on an unnamed body; the named plate finds them by the same).
function edits(mesh, columns, rows) {
  const all = allEdits(mesh, columns, rows);
  return KINDS ? Object.fromEntries(Object.entries(all).filter(([kind]) => KINDS.includes(kind))) : all;
}
function allEdits(mesh, columns, rows) {
  const top = mesh.faces.find((face) => face.normal === '+z');
  const right = mesh.faces.find((face) => face.normal === '+x');
  const hole = mesh.faces.find((face) => face.surface === 'CYLINDRE');
  const pivot = [columns * 3, rows * 3, 4];
  return {
    'Press Pull': { id: 'f4', type: 'face', body: 'f2', plane: top.plane, pivot, faceRef: reference(top), distance: 2, tilt: [0, 0] },
    'Offset Face': { id: 'f4', type: 'offset-face', body: 'f2', faces: [reference(right)], distance: 2 },
    'Move Face': { id: 'f4', type: 'move-face', body: 'f2', faces: [reference(right)], translation: [2, 0, 0] },
    Draft: { id: 'f4', type: 'draft', body: 'f2', faces: [reference(right)], pull: { origin: 'XY' }, angle: 3, sides: 'one' },
    'Delete Face': { id: 'f4', type: 'delete-face', body: 'f2', faces: [reference(hole)] },
    'Replace Face': { id: 'f4', type: 'replace-face', body: 'f2', faces: [reference(top)], tool: { kind: 'plane', ref: { frame: { axis: 'z', sign: 1, offset: 6 } } } },
    'Split Face': { id: 'f4', type: 'split-face', body: 'f2', faces: [reference(top)], tool: { kind: 'plane', ref: { frame: { axis: 'x', sign: 1, offset: columns * 3 + 0.5 } } }, extend: true },
  };
}

const rows = [];
for (const [columns, count] of SIZES) {
  const base = plate(columns, count);
  const unnamed = [...base, { id: 'f3', type: 'scale', bodies: ['f2'], point: [0, 0, 0], kind: 'uniform', factor: 1 }];
  const named = base;
  const mesh = evaluate(named);
  // Warm up (the first evaluations of a process are slower).
  for (const step of Object.values(edits(mesh, columns, count))) { evaluate([...named, step]); evaluate([...unnamed, step]); }
  for (const [kind, step] of Object.entries(edits(mesh, columns, count))) {
    const timed = { named: [], unnamed: [], helpers: [], distances: [] };
    let faces = 0;
    for (let run = 0; run < RUNS; run++) {
      const result = evaluate([...named, step]);
      const cost = faceEditNamingCost();
      timed.named.push(result.timing.steps.f4);
      timed.helpers.push(cost.ms);
      timed.distances.push(cost.distances);
      faces = result.faces.filter((item) => item.body === 'f2').length;
      timed.unnamed.push(evaluate([...unnamed, step]).timing.steps.f4);
    }
    const [withNames, without] = [median(timed.named), median(timed.unnamed)];
    rows.push({ body: `${6 + columns * count} faces`, step: kind, 'result faces': faces, 'step ms (named)': Math.round(withNames), 'step ms (unnamed)': Math.round(without),
      'naming ms': Math.round(withNames - without), share: `${(100 * (withNames - without) / without).toFixed(1)}%`, 'helpers ms': Math.round(median(timed.helpers)), distances: median(timed.distances) });
  }
}
console.table(rows);
