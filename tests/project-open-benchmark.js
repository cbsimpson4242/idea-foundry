// Opening a project as the editor does (npm run bench:project-open -- <file.foundry.json>): the file parsed, its names settled and
// expressions evaluated (parameters.js), the timeline planned, and the kernel's document evaluator run once with `timing` and
// `accepted` (editor.js load and rebuild), retrying without a failed step exactly as rebuild() does. Reports the slowest steps, the
// whole evaluation and the meshing time, the failed steps, and for every body its exact volume, area, bounding box, face and edge
// counts and a fingerprint of its faces and edges in index order (what face references and per-face appearances point at), so two
// runs (old code and new, or PATTERN_BOOLEANS=sequential) can be compared with `--compare a.json b.json`.
// Output: stdout and BENCH_OUT (default .cache/project-open/results.json). Run it alone on an idle host.
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { measureArea, measureVolume } from 'replicad';
import * as kernel from '../src/kernel.js';
import { parseProject } from '../src/project.js';
import { prepareParameters, settleNames } from '../src/parameters.js';
import { timelinePlan } from '../src/timeline.js';
import { readExactBodies } from '../src/brep-transfer.js';


async function run(file) {
  if (!file) throw new Error('Usage: node tests/project-open-benchmark.js <project.foundry.json> | --compare a.json b.json');
  await kernel.initializeKernel({ wasmBinary: await readFile(new URL(import.meta.resolve('replicad-opencascadejs/wasm'))) });
  // Old code has no switch: it always applies a Features pattern instance by instance.
  if (process.env.PATTERN_BOOLEANS) {
    if (!kernel.setPatternBooleans) throw new Error('This kernel has no PATTERN_BOOLEANS switch.');
    kernel.setPatternBooleans(process.env.PATTERN_BOOLEANS);
  }
  const project = parseProject(await readFile(file, 'utf8'));
  const metadata = settleNames(project.features, project.metadata ?? {}, project.features, project.metadata ?? {});
  const ready = prepareParameters(project.features, metadata);
  const document = ready.features;
  const position = Number.isInteger(project.timelinePosition) ? Math.max(0, Math.min(document.length, project.timelinePosition)) : document.length;
  const failures = new Map(ready.failures);
  const evaluator = kernel.createDocumentEvaluator();
  const started = performance.now();
  let plan, mesh;
  for (;;) {
    plan = timelinePlan(document, position, failures);
    try { mesh = plan.active.length ? evaluator.evaluate(plan.resolved, { timing: true, accepted: true }) : null; break; }
    catch (cause) {
      const id = cause?.featureId;
      if (!id || failures.has(id) || !plan.active.some((feature) => feature.id === id)) throw cause;
      failures.set(id, cause instanceof Error ? cause.message : String(cause));
      console.log(`step ${id} failed (${failures.get(id)}); retrying without it`);
    }
  }
  const wallMs = performance.now() - started;
  const order = new Map(document.map((feature, index) => [feature.id, index + 1]));
  const steps = Object.entries(mesh?.timing?.steps ?? {}).map(([id, ms]) => ({ id, step: order.get(id), type: document[order.get(id) - 1]?.type, ms: Math.round(ms) }));
  const slowest = [...steps].sort((a, b) => b.ms - a.ms).slice(0, 12);
  const failed = document.flatMap((feature, index) => (plan.states[index]?.status === 'error' ? [{ id: feature.id, step: index + 1, error: plan.states[index].error }] : []));
  const written = evaluator.exactBodies(plan.resolved);
  if (!written) throw new Error('The evaluated document is not retained.');
  const bodies = readExactBodies(written.bodies);
  let summary;
  try { summary = bodies.map(describeBody); } finally { bodies.forEach((body) => body.shape?.delete()); }
  evaluator.dispose();
  // What each Features pattern asked to combine did (kernels without the switch report nothing).
  const patternBooleans = kernel.patternBooleanReport?.() ?? {};
  const result = {
    file: process.env.BENCH_LABEL ?? 'project', mode: process.env.PATTERN_BOOLEANS ?? 'default', node: process.version, steps: document.length,
    wallMs: Math.round(wallMs), kernelMs: Math.round(mesh?.timing?.totalMs ?? 0), meshMs: Math.round(mesh?.timing?.phases?.mesh ?? 0),
    stepMs: Math.round(steps.reduce((sum, step) => sum + step.ms, 0)), slowest, failed, patternBooleans, bodies: summary, stepTimes: steps,
  };
  console.log(JSON.stringify({ ...result, bodies: summary.map(({ faces, edges, ...body }) => body), stepTimes: undefined }, null, 1));
  const out = process.env.BENCH_OUT || join('.cache', 'project-open', 'results.json');
  await mkdir(dirname(out), { recursive: true });
  await writeFile(out, JSON.stringify(result));
  console.log(`written ${out}`);
}

const round = (value, digits = 6) => Number(value.toFixed(digits));
const tuple = (point) => { const value = point.toTuple(); point.delete?.(); return value.map((v) => round(v, 5)); };
function describeBody(body) {
  const { shape } = body;
  if (!shape) return { id: body.id, kind: body.kind ?? 'mesh' };
  const box = shape.boundingBox;
  const bounds = box.bounds.map((corner) => corner.map((v) => round(v, 5)));
  box.delete?.();
  const faces = shape.faces, edges = shape.edges;
  try {
    return {
      id: body.id, volume: measureVolume(shape), area: measureArea(shape), bounds, faceCount: faces.length, edgeCount: edges.length,
      threads: body.threads?.length ?? 0, marks: body.marks?.length ?? 0, patterns: (body.patterns ?? []).map((pattern) => pattern.id),
      // In index order: a face's type, centre and area; an edge's type, ends and midpoint.
      faces: faces.map((face) => ({ type: face.geomType, center: tuple(face.center), area: round(measureArea(face), 5) })),
      edges: edges.map((edge) => ({ type: edge.geomType, a: tuple(edge.startPoint), m: tuple(edge.pointAt(0.5)), b: tuple(edge.endPoint) })),
    };
  } finally { faces.forEach((face) => face.delete()); edges.forEach((edge) => edge.delete()); }
}

// Old against new: the body ids, failed steps, and per body volume and area (relative 1e-6), bounds (1e-5), counts, and whether every
// face and edge is the same, at the same index. Returns the exit code (1 when anything differs beyond the tolerances).
function compare(a, b) {
  let differs = false;
  const say = (line) => { differs = true; console.log(line); };
  const ids = (run) => run.bodies.map((body) => body.id).join(',');
  if (ids(a) !== ids(b)) say(`body ids differ:\n  ${ids(a)}\n  ${ids(b)}`);
  if (JSON.stringify(a.failed) !== JSON.stringify(b.failed)) say(`failed steps differ: ${JSON.stringify(a.failed)} / ${JSON.stringify(b.failed)}`);
  const relative = (x, y) => Math.abs(x - y) / Math.max(1, Math.abs(x));
  const near = (p, q, tolerance = 1e-5) => p.every((v, i) => Math.abs(v - q[i]) <= tolerance * Math.max(1, Math.abs(v)));
  let worstVolume = 0, worstArea = 0;
  for (const x of a.bodies) {
    const y = b.bodies.find((body) => body.id === x.id);
    if (!y || !x.faces) continue;
    worstVolume = Math.max(worstVolume, relative(x.volume, y.volume));
    worstArea = Math.max(worstArea, relative(x.area, y.area));
    if (relative(x.volume, y.volume) > 1e-6) say(`${x.id}: volume ${x.volume} / ${y.volume}`);
    if (relative(x.area, y.area) > 1e-6) say(`${x.id}: area ${x.area} / ${y.area}`);
    if (!near(x.bounds.flat(), y.bounds.flat())) say(`${x.id}: bounds ${JSON.stringify(x.bounds)} / ${JSON.stringify(y.bounds)}`);
    if (x.faceCount !== y.faceCount || x.edgeCount !== y.edgeCount) say(`${x.id}: faces ${x.faceCount} / ${y.faceCount}, edges ${x.edgeCount} / ${y.edgeCount}`);
    for (const key of ['threads', 'marks']) if (x[key] !== y[key]) say(`${x.id}: ${key} ${x[key]} / ${y[key]}`);
    if (x.patterns.join() !== y.patterns.join()) say(`${x.id}: patterns ${x.patterns} / ${y.patterns}`);
    const faceMoves = x.faces.flatMap((face, index) => { const other = y.faces[index]; return other && face.type === other.type && near(face.center, other.center) && Math.abs(face.area - other.area) <= 1e-5 * Math.max(1, face.area) ? [] : [index]; });
    const edgeMoves = x.edges.flatMap((edge, index) => { const other = y.edges[index]; return other && edge.type === other.type && near(edge.m, other.m) && ((near(edge.a, other.a) && near(edge.b, other.b)) || (near(edge.a, other.b) && near(edge.b, other.a))) ? [] : [index]; });
    if (faceMoves.length) say(`${x.id}: ${faceMoves.length} of ${x.faces.length} faces differ at their index (first ${faceMoves.slice(0, 5)})`);
    if (edgeMoves.length) say(`${x.id}: ${edgeMoves.length} of ${x.edges.length} edges differ at their index (first ${edgeMoves.slice(0, 5)})`);
  }
  console.log(`bodies ${a.bodies.length} / ${b.bodies.length}; worst relative volume difference ${worstVolume.toExponential(2)}, area ${worstArea.toExponential(2)}`);
  console.log(`kernel ${a.kernelMs} ms / ${b.kernelMs} ms; mesh ${a.meshMs} / ${b.meshMs} ms`);
  for (const step of a.slowest.slice(0, 4)) console.log(`step ${step.step} (${step.type}): ${step.ms} ms / ${b.stepTimes.find((other) => other.id === step.id)?.ms} ms`);
  console.log(differs ? 'DIFFERENT' : 'SAME: every body, face and edge agrees');
  return differs ? 1 : 0;
}

const args = process.argv.slice(2);
if (args[0] === '--compare') process.exitCode = compare(JSON.parse(await readFile(args[1], 'utf8')), JSON.parse(await readFile(args[2], 'utf8')));
else await run(args[0]);
