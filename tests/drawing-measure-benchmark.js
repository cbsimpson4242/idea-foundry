// Resolution cost of a sheet's dimensions (docs/DRAWINGS.md, "Following the model"): 200 length dimensions on one body of about 5000
// named edges, measured against a new view result each time (as after a model edit: nothing resolved before), so every reference is
// resolved once. Not part of any gate. Run: node tests/drawing-measure-benchmark.js [edges] [dimensions] [runs]
import { EMPTY_DRAWINGS, addAnnotation, addSheet, addView } from '../src/drawing-sheet.js';
import { measureSheet } from '../src/drawing-measure.js';

const [EDGES, DIMENSIONS, RUNS] = [Number(process.argv[2] ?? 5000), Number(process.argv[3] ?? 200), Number(process.argv[4] ?? 15)];
const FACES = Math.ceil(EDGES / 2);
// Each edge between two named faces (a pair no other edge has), a straight unit line along y at x = its index.
const faceName = (i) => [`f1:face${String(i).padStart(5, '0')}`];
const edges = Array.from({ length: EDGES }, (_, i) => {
  const pair = [faceName(i % FACES), faceName((Math.floor(i / FACES) + 1 + i) % FACES)].sort((x, y) => (x[0] < y[0] ? -1 : 1));
  const name = { faces: pair };
  // The table's name under both keys, so the same script measures the code before and after the table took the mesh records' form.
  return { a: [i, 0, 0], m: [i, 0.5, 0], b: [i, 1, 0], k: 'line', name, n: name };
});
const table = { edges, faces: [] };
let { drawings, id } = addSheet(EMPTY_DRAWINGS, { size: 'A0', projection: 'first', now: new Date(2026, 0, 2) });
({ drawings } = addView(drawings, id, { kind: 'base', orientation: 'top', scale: 1, at: [600, 400], bodies: { mode: 'visible' } }));
for (let d = 0; d < DIMENSIONS; d++) {
  const e = Math.floor((d + 0.5) * EDGES / DIMENSIONS);
  const edge = edges[e];
  const ref = { b: 'f1', e, n: edge.name, g: { a: edge.a, m: edge.m, b: edge.b, k: 'line' } };
  ({ drawings } = addAnnotation(drawings, id, { kind: 'length', view: 'v1', refs: [ref], at: [0, -5] }));
}
const sheet = drawings.sheets[0];
const times = [];
let found = 0;
for (let run = 0; run < RUNS; run++) {
  // A new result each run: its model table is indexed afresh and every reference resolved again.
  const result = { curves: [], centres: [], model: { f1: table }, anchor: [EDGES / 2, 0.5], extent: null, skipped: [], missing: [], stats: {} };
  const started = performance.now();
  const measured = measureSheet(sheet, new Map([['v1', { result, state: 'current' }]]));
  times.push(performance.now() - started);
  found = [...measured.values()].filter((item) => item.state === 'ok').length;
}
times.sort((x, y) => x - y);
console.log(`RESOLVE ${DIMENSIONS} dimensions on ${EDGES} edges: median ${times[Math.floor(times.length / 2)].toFixed(1)} ms, min ${times[0].toFixed(1)} ms, max ${times.at(-1).toFixed(1)} ms over ${RUNS} runs; ${found} found`);
