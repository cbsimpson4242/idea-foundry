// Time per pointer move of a sketch drag, as the sketch UI makes it (sketch-ui.js: each move a new draft from where the drag
// began, the handle edit given the move shown before as `previous`), on a grid of about 500 lines with no Tangent, and on the
// same grid with one circle Tangent to a line (the only case dragReference's copy of the sketch is for).
// Run: node tests/sketch-drag-reference-benchmark.js [moves=40] [rounds=3]
import { createSketchDraft } from '../src/sketch-draft.js';
import { emptySketch } from '../src/sketch-model.js';
import { addConstraint, dragReference, solveCount, validateSketch } from '../src/sketch-solver.js';

const moves = Number(process.argv[2] ?? 40), rounds = Number(process.argv[3] ?? 3);

// An N x N grid of squares sharing corners (2 N (N + 1) lines, each Horizontal or Vertical), the bottom row and left column
// dimensioned; with `tangent`, a free line and a circle Tangent to it beside the grid.
function grid(N, tangent) {
  let s = emptySketch({ origin: 'XY' }); s.id = 'bench';
  const id = (i, j) => `p${i}_${j}`;
  for (let i = 0; i <= N; i++) for (let j = 0; j <= N; j++) s.points.push({ id: id(i, j), u: i * 10, v: j * 10 });
  let k = 0;
  for (let i = 0; i <= N; i++) for (let j = 0; j <= N; j++) {
    if (i < N) { const e = `h${i}_${j}`; s.entities.push({ id: e, kind: 'line', a: id(i, j), b: id(i + 1, j), construction: false }); s.constraints.push({ id: `k${k++}`, type: 'horizontal', line: e }); }
    if (j < N) { const e = `v${i}_${j}`; s.entities.push({ id: e, kind: 'line', a: id(i, j), b: id(i, j + 1), construction: false }); s.constraints.push({ id: `k${k++}`, type: 'vertical', line: e }); }
  }
  for (let i = 0; i < N; i++) s.constraints.push({ id: `k${k++}`, type: 'length', line: `h${i}_0`, value: 10 });
  for (let j = 0; j < N; j++) s.constraints.push({ id: `k${k++}`, type: 'length', line: `v0_${j}`, value: 10 });
  s.next = 100000;
  if (tangent) {
    s.points.push({ id: 'ta', u: -60, v: 0 }, { id: 'tb', u: -20, v: 0 }, { id: 'tc', u: -40, v: 5 });
    s.entities.push({ id: 'T', kind: 'line', a: 'ta', b: 'tb', construction: false }, { id: 'K', kind: 'circle', c: 'tc', r: 5, construction: false });
    const r = addConstraint(s, { type: 'tangent', entities: ['T', 'K'] });
    if (!r.ok) throw new Error(r.error);
    s = r.sketch;
  }
  validateSketch(s);
  return s;
}

function run(initial, N) {
  const times = [];
  const solvesBefore = solveCount();
  for (let round = 0; round < rounds; round++) {
    let shown = initial;
    for (let step = 1; step <= moves; step++) {
      const target = [N * 10 + step * 0.35, N * 10 - step * 0.2];
      const started = performance.now();
      const draft = createSketchDraft(initial), r = draft.handle(`h${N - 1}_${N}`, `point:p${N}_${N}`, target, { drag: true, previous: shown });
      if (r.ok) shown = draft.sketch;
      times.push(performance.now() - started);
      if (!r.ok) throw new Error(r.error);
    }
  }
  times.sort((a, b) => a - b);
  return { median: times[Math.floor(times.length / 2)], p90: times[Math.floor(times.length * 0.9)], solves: (solveCount() - solvesBefore) / rounds };
}

const N = 16;
for (const tangent of [false, true]) {
  const s = grid(N, tangent);
  run(s, N); // warm up
  const r = run(s, N);
  // dragReference alone, given a move shown before that moved a point (as every move after the first is).
  const previous = structuredClone(s); previous.points.find((p) => p.id === `p${N}_${N}`).u += 0.5;
  const refTimes = [];
  for (let i = 0; i < 400; i++) { const started = performance.now(); dragReference(s, previous, [`p${N}_${N}`]); refTimes.push(performance.now() - started); }
  refTimes.sort((a, b) => a - b);
  console.log(`${tangent ? 'with a Tangent   ' : 'no Tangent       '} ${s.entities.length} entities, ${s.constraints.length} constraints: median ${r.median.toFixed(2)} ms, p90 ${r.p90.toFixed(2)} ms per pointer move (${moves} moves x ${rounds}), ${r.solves} solves per drag; dragReference alone: median ${refTimes[200].toFixed(3)} ms`);
}
