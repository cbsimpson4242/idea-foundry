// A Bodies pattern of an imported STEP body (npm run bench:pattern-import): the editor driven in Node against the real kernel, as
// the worker runs it. The source is a detailed body (a Ø120 × 60 cylinder with 24 Ø6 holes and a filleted top rim) written by
// File > Export STEP and read back by Insert > Import STEP (imported-brep.js readSTEP and an import step). For 10 and 50 copies
// (Rectangular, one direction, Quantity 11 and 51, 130 mm apart): the open of the imported body, the preview, the Apply, and opening
// the saved project in a fresh engine, each with the kernel's own timing (`timing`: steps, tessellation, face and edge records,
// carried copies `instanced`, tessellated bodies `rebuilt`). BENCH_ONLY=10|50 runs one case. Run it alone on a quiet host.
// Output: stdout and BENCH_OUT (default .cache/pattern-import/results.json).
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import * as kernel from '../src/kernel.js';
import { resolveFeatures } from '../src/document.js';
import { createEditor } from '../src/editor.js';
import { readSTEP } from '../src/imported-brep.js';
import { stepRequest } from '../src/step-export.js';
import { parseProject, serializeProject } from '../src/project.js';

await kernel.initializeKernel({ wasmBinary: await readFile(new URL(import.meta.resolve('replicad-opencascadejs/wasm'))) });
const OUT = process.env.BENCH_OUT || join('.cache', 'pattern-import');
const only = process.env.BENCH_ONLY?.split(',').map((name) => name.trim()).filter(Boolean) ?? [];
const now = () => performance.now();
const round = (value) => Math.round(value * 10) / 10;

// The detailed body, exported to STEP and imported again: the import step's geometry.
function importedFeature() {
  const run = (list) => kernel.evaluateDocument(resolveFeatures(list));
  const steps = [
    { id: 'f1', type: 'cylinder', operation: 'new', placement: { origin: 'XY' }, u: 0, v: 0, diameter: 120, height: 60 },
    { id: 'f2', type: 'cylinder', operation: 'cut', placement: { origin: 'XY' }, u: 45, v: 0, diameter: 6, height: 70 },
    { id: 'f3', type: 'pattern', kind: 'circular', objectType: 'features', objects: ['f2'], axis: { vector: [0, 0, 1], point: [0, 0, 0] }, count: 24, angle: 360, booleans: 'combined' },
  ];
  const rim = run(steps).edges.filter((e) => e.body === 'f1' && Math.abs(e.m[2] - 60) < 1e-6 && Math.abs(Math.hypot(e.m[0], e.m[1]) - 60) < 1e-6);
  steps.push({ id: 'f4', type: 'round', body: 'f1', edges: rim.map(({ a, m, b, d }) => ({ a, m, b, d })), kind: 'fillet', size: 4 });
  const evaluator = kernel.createDocumentEvaluator();
  try {
    const resolved = resolveFeatures(steps);
    const shown = evaluator.evaluate(resolved, { accepted: true });
    const { request } = stepRequest(shown, { title: 'Source' });
    const bytes = evaluator.evaluate(resolved, { export: request }).step.bytes;
    const read = readSTEP(bytes);
    return { feature: { id: 'f1', type: 'import', name: 'Imported', geometry: [read.serialized], source: { format: 'STEP', file: 'source.step' } }, summary: read.summary, bytes: bytes.length };
  } finally { evaluator.dispose(); }
}

const pattern = (count) => ({ type: 'pattern', kind: 'rectangular', objectType: 'bodies', objects: ['f1'], compute: 'identical', suppressed: [], directions: [{ reference: { origin: 'X' }, count, spacing: 130 }] });
const CASES = [{ name: '10', count: 11 }, { name: '50', count: 51 }];

const { feature, summary, bytes } = importedFeature();
const results = { startedAt: new Date().toISOString(), node: process.version, source: { stepBytes: bytes, faces: summary.faces, edges: summary.edges, volume: summary.volume }, cases: {} };
console.log(`source: STEP ${bytes} bytes, ${summary.faces} faces, ${summary.edges} edges`);
const phasesOf = (timing) => Object.fromEntries(Object.entries(timing?.phases ?? {}).map(([k, v]) => [k, round(v)]));
function harness() {
  const evaluator = kernel.createDocumentEvaluator();
  const state = { last: null };
  const editor = createEditor({
    evaluate(resolved, options) {
      try {
        const started = now();
        const mesh = evaluator.evaluate(structuredClone(resolved), { ...options, timing: true });
        const kernelMs = now() - started;
        const timing = mesh?.timing;
        state.last = { kernelMs: round(kernelMs), steps: Object.fromEntries(Object.entries(timing?.steps ?? {}).map(([k, v]) => [k, round(v)])), phases: phasesOf(timing), instanced: timing?.instanced ?? 0, rebuilt: timing?.rebuilt?.length ?? 0, bodies: mesh?.bodies?.length ?? 0, triangles: timing?.triangles };
        return Promise.resolve(mesh);
      } catch (error) { return Promise.reject(error); }
    },
    endSession(id) { evaluator.endSession(id); },
    cancel() {},
  });
  return { evaluator, editor, state };
}
for (const plan of CASES) {
  if (only.length && !only.includes(plan.name)) continue;
  const record = results.cases[plan.name] = { copies: plan.count - 1, operations: [] };
  const { evaluator, editor, state } = harness();
  let reopened = null;
  const op = async (target, label, run) => {
    target.state.last = null;
    const begun = now();
    const ok = await run();
    record.operations.push({ op: label, ok, wallMs: round(now() - begun), ...(target.state.last ?? {}) });
  };
  try {
    await op({ state }, 'open import', () => editor.load({ features: [feature] }).then((r) => r.ok));
    if (!editor.begin(pattern(plan.count))) throw new Error('begin refused');
    await op({ state }, `preview qty ${plan.count}`, () => editor.preview({ ...pattern(plan.count), id: editor.state.draft.id }));
    await op({ state }, `apply qty ${plan.count}`, () => editor.apply({ ...pattern(plan.count), id: editor.state.draft.id }));
    if (editor.state.error) throw new Error(editor.state.error);
    // The saved project, opened in a fresh engine.
    const saved = parseProject(serializeProject({ name: 'Pattern import', features: editor.state.features, metadata: editor.state.metadata ?? {} }));
    reopened = harness();
    await op(reopened, 'reopen project', () => reopened.editor.load({ features: saved.features, metadata: saved.metadata ?? {} }).then((r) => r.ok));
  } catch (error) { record.error = error.message; }
  finally { evaluator.dispose(); reopened?.evaluator.dispose(); }
  console.log(`\n== ${plan.name} copies${record.error ? ` ERROR ${record.error}` : ''}`);
  for (const row of record.operations) {
    const p = row.phases ?? {};
    console.log(`${row.op.padEnd(16)} ok=${String(row.ok).padEnd(5)} wall=${String(row.wallMs).padStart(8)} kernel=${String(row.kernelMs).padStart(8)} instanced=${String(row.instanced).padStart(3)} rebuilt=${String(row.rebuilt).padStart(3)} tessellate=${p.tessellate ?? 0} faces=${p.faces ?? 0} edges=${p.edges ?? 0} selectionEdges=${p.selectionEdges ?? 0} instances=${p['pattern:instances'] ?? 0} bodies=${row.bodies}`);
  }
}
await mkdir(OUT, { recursive: true });
await writeFile(join(OUT, process.env.BENCH_FILE || 'results.json'), JSON.stringify(results, null, 1));
process.exit(0);
