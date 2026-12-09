// What the evaluator's reuse saves (npm run bench:kernel-reuse): the editor driven in Node against the real kernel, with `timing`
// on every evaluation, on the documents of bench:state-cost (a plate with 10 and with 40 steps), a 30-step model with two chained
// Features patterns, and a filleted, shelled model (tests/pad-model.js). For each operation: the steps that came from a checkpoint
// (`cached`), the steps replayed, the kernel time and the wall time; then the WebAssembly heap (the OpenCascade module's memory) and
// the evaluator's own estimate of what it retains. LIMITS='{"retainedCount":0,"rungCount":0}' runs with other bounds; BENCH_ONLY=name
// runs one document. Run it alone on an idle host. Output: stdout and BENCH_OUT (default .cache/kernel-reuse/results.json).
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { getOC } from 'replicad';
import * as kernel from '../src/kernel.js';
import { resolveFeatures } from '../src/document.js';
import { createEditor } from '../src/editor.js';
import { shellFaceReference } from '../src/shell.js';
import { padModel } from './pad-model.js';

await kernel.initializeKernel({ wasmBinary: await readFile(new URL(import.meta.resolve('replicad-opencascadejs/wasm'))) });
const OUT = process.env.BENCH_OUT || join('.cache', 'kernel-reuse');
const limits = process.env.LIMITS ? JSON.parse(process.env.LIMITS) : {};
const only = process.env.BENCH_ONLY?.split(',').map((name) => name.trim()).filter(Boolean) ?? [];
const heapMiB = () => +(getOC().wasmMemory.buffer.byteLength / 1048576).toFixed(1);
const now = () => performance.now();

const plate = { id: 'f1', type: 'box', operation: 'new', placement: { origin: 'XY' }, u: 0, v: 0, length: 200, width: 120, height: 10 };
const holes = (count) => Array.from({ length: count }, (_, i) => ({ id: `f${i + 2}`, type: 'cylinder', operation: 'cut', placement: { origin: 'XY' }, u: 10 + (i % 13) * 6, v: 10 + Math.floor(i / 13) * 15, diameter: 4, height: 12 }));
const pocket = (id, u, v, rest = {}) => ({ id, type: 'cylinder', operation: 'cut', placement: { origin: 'XY' }, u, v, diameter: 3, height: 20, ...rest });
const rectangular = (id, objects, spacing, count = 3) => ({ id, type: 'pattern', kind: 'rectangular', objectType: 'features', objects, directions: [{ reference: { origin: 'X' }, count, spacing }] });
// 30 steps: a block, a source cut, holes, a Features pattern of the source, a second source, a second Features pattern, more holes.
function chainedPatterns() {
  const features = [{ id: 'f1', type: 'box', operation: 'new', placement: { origin: 'XY' }, u: 0, v: 0, length: 160, width: 60, height: 10 }, pocket('c1', 5, 5)];
  for (let i = 0; i < 12; i++) features.push(pocket(`h${i}`, 10 + (i % 12) * 12, 40));
  features.push(rectangular('p1', ['c1'], 10, 4));
  features.push(pocket('c2', 5, 20, { diameter: 2 }));
  features.push(rectangular('p2', ['c2'], 12, 6));
  for (let i = 0; features.length < 30; i++) features.push(pocket(`k${i}`, 12 + i * 10, 50));
  return features;
}
// The filleted pad model with an inside shell of 2 mm and eight holes through its floor.
function filletShell() {
  const run = (features) => kernel.evaluateDocument(resolveFeatures(features));
  const features = padModel(run);
  const mesh = run(features);
  const top = mesh.faces.find((face) => face.plane?.axis === 'z' && face.plane.sign === 1);
  features.push({ id: 's1', type: 'shell', body: 'f1', faces: [shellFaceReference(top)], direction: 'inside', insideThickness: 2, outsideThickness: 0, kind: 'sharp', tangentChain: false });
  const bounds = mesh.bodies.length ? mesh.faces.reduce((box, face) => ({ min: box.min.map((v, i) => Math.min(v, face.bounds.min[i])), max: box.max.map((v, i) => Math.max(v, face.bounds.max[i])) }), { min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity] }) : null;
  const [x0, y0] = bounds.min, [x1, y1] = bounds.max;
  for (let i = 0; i < 8; i++) features.push(pocket(`q${i}`, x0 + (x1 - x0) * (0.3 + 0.05 * i), y0 + (y1 - y0) * 0.5, { diameter: 2, height: 40 }));
  return features;
}
const documents = {
  'plate-10-steps': () => [plate, ...holes(9)],
  'plate-40-steps': () => [plate, ...holes(39)],
  'chained-patterns-30-steps': chainedPatterns,
  'fillet-shell': filletShell,
};

const results = { startedAt: new Date().toISOString(), limits, node: process.version, documents: {} };
// CALIBRATE=retain|none (one per process, for a fresh heap): every marker position of a document evaluated in turn, with a rung
// after every step and room for everything (retain) or for nothing beyond the pinned checkpoints (none). The heap difference over
// the retained faces is what one retained face costs.
if (process.env.CALIBRATE) {
  const retain = process.env.CALIBRATE === 'retain';
  for (const [name, make] of Object.entries(documents)) {
    if (only.length && !only.includes(name)) continue;
    const features = make();
    const evaluator = kernel.createDocumentEvaluator(retain ? { rungMs: Infinity, rungSteps: 1, rungMinMs: 0, rungCount: 1e6, retainedCount: 1e6, retainedBytes: Infinity } : { rungCount: 0, retainedCount: 0 });
    const heapBefore = heapMiB();
    const started = now();
    for (let n = features.length; n >= 1; n--) evaluator.evaluate(resolveFeatures(features.slice(0, n)));
    const detail = evaluator.retainedDetail();
    // Unique retained faces: what the estimate charges FACE_BYTES for.
    results.documents[name] = { mode: process.env.CALIBRATE, steps: features.length, ms: Math.round(now() - started), heapBeforeMiB: heapBefore, heapAfterMiB: heapMiB(), checkpoints: detail.checkpoints.length, estimatedMiB: +(detail.bytes / 1048576).toFixed(1), estimatedBy: Object.fromEntries(Object.entries(detail.bytesBy).map(([k, v]) => [k, +(v / 1048576).toFixed(1)])) };
    evaluator.dispose();
    results.documents[name].heapAfterDisposeMiB = heapMiB();
    // Evaluate again after everything was released: no use after free.
    const again = kernel.createDocumentEvaluator();
    again.evaluate(resolveFeatures(features));
    again.dispose();
    console.log(name, JSON.stringify(results.documents[name]));
  }
  await mkdir(OUT, { recursive: true });
  await writeFile(join(OUT, process.env.BENCH_FILE || `calibrate-${process.env.CALIBRATE}.json`), JSON.stringify(results, null, 1));
  process.exit(0);
}
for (const [name, make] of Object.entries(documents)) {
  if (only.length && !only.includes(name)) continue;
  let features;
  try { features = make(); kernel.evaluateDocument(resolveFeatures(features)); } catch (error) { results.documents[name] = { error: error.message }; console.log(`\n== ${name}: ${error.message}`); continue; }
  const record = results.documents[name] = { steps: features.length, heapBeforeMiB: heapMiB(), operations: [] };
  // A cold evaluation, outside any evaluator (the reference every resumed result must equal).
  let started = now();
  const cold = kernel.evaluateDocument(resolveFeatures(features));
  record.coldEvaluationMs = Math.round(now() - started);
  record.triangles = cold.triangles.length / 3;
  const evaluator = kernel.createDocumentEvaluator(limits);
  let last = null;
  const editor = createEditor({
    evaluate(resolved, options) {
      try {
        const mesh = evaluator.evaluate(structuredClone(resolved), { ...options, timing: true });
        const timing = mesh?.mesh?.timing ?? mesh?.timing;
        if (timing) last = { cached: timing.cached, replayed: Object.keys(timing.steps).length, kernelMs: Math.round(timing.totalMs) };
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
    record.operations.push({ op: label, ok, wallMs: Math.round(now() - begun), ...(last ?? { cached: null }) });
  };
  try {
    await op('open', () => editor.load({ features }).then((r) => r.ok));
    record.heapAfterOpenMiB = heapMiB();
    await op('rename step 2', () => editor.renameFeature(1, 'Renamed'));
    await op('undo rename', () => editor.undo());
    for (let i = 1; i <= 3; i++) await op(`marker back ${i}`, () => editor.stepTimeline(-1));
    await op('marker to end', () => editor.setTimelinePosition(features.length));
    // An edit of step 3: open it, three previews, apply; then Undo it.
    const edited = features.findIndex((feature, index) => index >= 2 && feature.type === 'cylinder');
    await op('open step for edit: first preview', async () => editor.begin(null, edited) && editor.preview({ ...editor.state.draft, diameter: (features[edited].diameter ?? 3) + 0.5 }));
    await op('second preview', () => editor.preview({ ...editor.state.draft, diameter: (features[edited].diameter ?? 3) + 0.7 }));
    await op('measure accepted (between previews)', async () => { const t = now(); const answer = evaluator.inspect(resolveFeatures(editor.state.activeFeatures), { op: 'topology' }); last = { cached: null, kernelMs: Math.round(now() - t) }; return Boolean(answer); });
    await op('apply edit', () => editor.apply({ ...editor.state.draft, diameter: (features[edited].diameter ?? 3) + 0.7 }));
    await op('undo early edit', () => editor.undo());
    await op('suppress step 3', () => editor.setFeatureSuppressed(edited, true));
    await op('unsuppress step 3', () => editor.setFeatureSuppressed(edited, false));
    const late = features.length - 4;
    await op(`suppress step ${late + 1}`, () => editor.setFeatureSuppressed(late, true));
    await op(`unsuppress step ${late + 1}`, () => editor.setFeatureSuppressed(late, false));
    await op('delete last step', () => editor.deleteFeature(features.length - 1));
    await op('undo delete', () => editor.undo());
    record.heapAfterMiB = heapMiB();
    if (evaluator.retainedDetail) {
      const detail = evaluator.retainedDetail();
      record.retained = { count: detail.checkpoints.length, rungs: detail.checkpoints.filter((c) => c.rung).length, estimatedMiB: +(detail.bytes / 1048576).toFixed(1), lengths: detail.checkpoints.map((c) => c.length) };
    } else record.retained = evaluator.retained();
  } finally { evaluator.dispose(); }
  console.log(`\n== ${name} (${features.length} steps, cold ${record.coldEvaluationMs} ms, ${record.triangles} triangles)`);
  for (const row of record.operations) console.log(`${row.op.padEnd(36)} ok=${String(row.ok).padEnd(5)} cached=${String(row.cached).padEnd(4)} replayed=${String(row.replayed ?? '').padEnd(4)} kernel=${String(row.kernelMs ?? '').padStart(6)} ms  wall=${String(row.wallMs).padStart(6)} ms`);
  console.log(`heap MiB: before ${record.heapBeforeMiB}, after open ${record.heapAfterOpenMiB}, after all ${record.heapAfterMiB}; retained ${JSON.stringify(record.retained)}`);
}
await mkdir(OUT, { recursive: true });
await writeFile(join(OUT, process.env.BENCH_FILE || 'results.json'), JSON.stringify(results, null, 1));
