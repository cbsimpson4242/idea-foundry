// Where a many-instance Bodies pattern spends its time (npm run bench:pattern-speed): the editor driven in Node against the real
// kernel, as the worker runs it, on a model with a few other bodies (a base plate and two detailed "driver" bodies: drilled,
// filleted cylinders) and one thin vertical slat. Circular Pattern of the slat about Z, Full 360°, Quantity typed 3 → 35 (and
// 8, 100). For each case: the open (cold build of the model), every preview of the typed values and the Apply, each with the kernel's
// own phases (`timing`: the replayed steps, the pattern's layout / copies / coincidence checks, then per body tessellation, volume,
// face, edge and selection-edge records and the concatenated mesh) and the cost of copying the result to the main thread
// (structuredClone, what postMessage does). RECT=1 / PATH=1 add a rectangular pattern and a pattern on a sketch line; FEATURES=1 a
// Features pattern of a hole in a plate. BENCH_ONLY=word runs the cases whose name contains it. Run it alone on a quiet host.
// Output: stdout and BENCH_OUT (default .cache/pattern-speed/results.json).
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import * as kernel from '../src/kernel.js';
import { resolveFeatures } from '../src/document.js';
import { createEditor } from '../src/editor.js';
import { SLAT, patternSpeedModel } from './pattern-speed-model.js';

await kernel.initializeKernel({ wasmBinary: await readFile(new URL(import.meta.resolve('replicad-opencascadejs/wasm'))) });
const OUT = process.env.BENCH_OUT || join('.cache', 'pattern-speed');
const only = process.env.BENCH_ONLY?.split(',').map((name) => name.trim()).filter(Boolean) ?? [];
const now = () => performance.now();
const round = (value) => Math.round(value * 10) / 10;

const circular = (count) => ({ type: 'pattern', kind: 'circular', objectType: 'bodies', objects: [SLAT], compute: 'identical', suppressed: [], axis: { origin: 'Z' }, count, angle: 360, distribution: 'one-direction' });
const rectangular = (count) => ({ type: 'pattern', kind: 'rectangular', objectType: 'bodies', objects: [SLAT], compute: 'identical', suppressed: [], directions: [{ reference: { origin: 'Y' }, count, spacing: 4 }] });
// A Features pattern of a Ø4 hole through the base plate, in a row along X.
const featuresRow = (count) => ({ type: 'pattern', kind: 'rectangular', objectType: 'features', objects: ['f11'], compute: 'identical', suppressed: [], directions: [{ reference: { origin: 'X' }, count, spacing: 7 }] });
const CASES = [
  { name: 'circular-35', make: circular, typed: [3, 35] },
  { name: 'circular-8', make: circular, typed: [8] },
  { name: 'circular-100', make: circular, typed: [1, 10, 100] },
  ...(process.env.RECT ? [{ name: 'rectangular-35', make: rectangular, typed: [3, 35] }] : []),
  ...(process.env.FEATURES ? [{ name: 'features-35', make: featuresRow, typed: [3, 35], extra: [{ id: 'f11', type: 'cylinder', operation: 'cut', placement: { origin: 'XY' }, u: -200, v: 150, diameter: 4, height: 20 }] }] : []),
];

const results = { startedAt: new Date().toISOString(), node: process.version, cases: {} };
const phasesOf = (timing) => Object.fromEntries(Object.entries(timing?.phases ?? {}).map(([k, v]) => [k, round(v)]));
for (const plan of CASES) {
  if (only.length && !only.some((word) => plan.name.includes(word))) continue;
  const features = [...patternSpeedModel((list) => kernel.evaluateDocument(resolveFeatures(list))), ...(plan.extra ?? [])];
  const evaluator = kernel.createDocumentEvaluator();
  let last = null;
  const editor = createEditor({
    evaluate(resolved, options) {
      try {
        const started = now();
        const mesh = evaluator.evaluate(structuredClone(resolved), { ...options, timing: true });
        const kernelWall = now() - started;
        const t0 = now();
        structuredClone(mesh);
        const transferMs = now() - t0;
        const timing = mesh?.timing;
        last = { kernelMs: round(kernelWall), transferMs: round(transferMs), cached: timing?.cached, steps: Object.fromEntries(Object.entries(timing?.steps ?? {}).map(([k, v]) => [k, round(v)])), phases: phasesOf(timing), rebuilt: timing?.rebuilt?.length ?? 0, triangles: timing?.triangles, faces: mesh?.faces?.length, edges: mesh?.edges?.length, selectionEdges: mesh?.selectionEdges?.length, bodies: mesh?.bodies?.length };
        return Promise.resolve(mesh);
      } catch (error) { return Promise.reject(error); }
    },
    endSession(id) { evaluator.endSession(id); },
    cancel() {},
  });
  const record = results.cases[plan.name] = { operations: [] };
  const op = async (label, run) => {
    last = null;
    const begun = now();
    const ok = await run();
    record.operations.push({ op: label, ok, wallMs: round(now() - begun), ...(last ?? {}) });
  };
  try {
    await op('open', () => editor.load({ features }).then((r) => r.ok));
    if (!editor.begin(plan.make(plan.typed[0]))) throw new Error('begin refused');
    for (const count of plan.typed) await op(`preview qty ${count}`, () => editor.preview({ ...plan.make(count), id: editor.state.draft.id }));
    const final = plan.typed.at(-1);
    await op(`apply qty ${final}`, () => editor.apply({ ...plan.make(final), id: editor.state.draft.id }));
    if (editor.state.error) record.error = editor.state.error;
  } catch (error) { record.error = error.message; }
  finally { evaluator.dispose(); }
  console.log(`\n== ${plan.name}${record.error ? ` ERROR ${record.error}` : ''}`);
  for (const row of record.operations) console.log(`${row.op.padEnd(18)} ok=${String(row.ok).padEnd(5)} wall=${String(row.wallMs).padStart(8)} kernel=${String(row.kernelMs).padStart(8)} transfer=${String(row.transferMs).padStart(6)} cached=${row.cached} rebuilt=${row.rebuilt} tris=${row.triangles} faces=${row.faces} edges=${row.edges}\n    steps=${JSON.stringify(row.steps)}\n    phases=${JSON.stringify(row.phases)}`);
}
await mkdir(OUT, { recursive: true });
await writeFile(join(OUT, process.env.BENCH_FILE || 'results.json'), JSON.stringify(results, null, 1));
process.exit(0);
