// Where the time of an interactive edit goes in the kernel, per stage (npm run bench:interaction-cost [-- label=file ...]): the
// editor driven in Node against the real (single-threaded) kernel, as tests/kernel-reuse-benchmark.js does, on project files and
// STEP files given on the command line (or BENCH_MODELS, comma-separated; each `label=path` or a bare path), falling back to a
// synthetic block, the vented part (tests/instant-preview-models.js) and the projects in tests/fixtures. For each model:
//   open      the document built once with `timing` (cold: no checkpoint) and again unchanged three times (warm: every step comes from
//             a checkpoint, so only the display mesh is put together again, as when OK accepts a settled preview);
//   fillet    an edit session on the body with the most faces: a new Fillet of one convex straight edge (then one concave edge, then
//             one with a variable radius, where the body has such edges), previewed at five sizes the way a paced drag asks for them,
//             then OK; the first preview is cold (the session's input checkpoint is made), the rest warm;
//   pressPull the same with a Press Pull (a `face` edit) of the body's largest flat face, five distances, then OK.
// Each kernel evaluation is split into its stages (kernel.js timing): the replayed steps, tessellation (OpenCascade meshing plus
// replicad's copy of the result out of the WebAssembly heap), volume, face records, edge records, selection edge records,
// checkpoints, the rest of the display-mesh assembly (`meshJoin`: concatenating every body's arrays and copying its records), and
// what is left (`unattributed`). Outside the kernel: the structured copy of the request (`requestClone`, what postMessage copies on
// the main thread) and the reply's trip through a MessageChannel with its three arrays transferred (`replyMs`), the reply's size,
// and the editor's own main-thread work per preview (`editorMs`: wall time less kernel time less the copies).
// BENCH_EXPERIMENTS=1 adds measurements of levers that are not in the product (nothing in src/ changes): meshing a body again
// on the same shape and on a triangulation-free copy, how many of a fillet's faces are unchanged input faces, coarser
// tessellations, replicad's conversion of mesh buffers to plain arrays, and the reply copied without transferring its arrays.
// Run it alone on an idle host (one core). REPEAT=n repeats the warm measurements (default 3). Output: stdout (JSON lines, then a
// table) and BENCH_OUT (default .cache/interaction-cost/results.json). Model paths and labels appear only in that local output.
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { basename, dirname, extname, join } from 'node:path';
import { MessageChannel } from 'node:worker_threads';
import { cast, getOC } from 'replicad';
import * as kernel from '../src/kernel.js';
import { resolveFeatures } from '../src/document.js';
import { createDisplayExchange } from '../src/preview-display.js';
import { createEditor } from '../src/editor.js';
import { parseProject } from '../src/project.js';
import { readSTEP } from '../src/imported-brep.js';
import { readExactBodies } from '../src/brep-transfer.js';
import { ventedModel } from './instant-preview-models.js';

await kernel.initializeKernel({ wasmBinary: await readFile(new URL(import.meta.resolve('replicad-opencascadejs/wasm'))) });
const OUT = process.env.BENCH_OUT || join('.cache', 'interaction-cost', 'results.json');
const REPEAT = Math.max(1, Number(process.env.REPEAT) || 3);
const EXPERIMENTS = Boolean(process.env.BENCH_EXPERIMENTS);
const now = () => performance.now();
const r1 = (value) => (Number.isFinite(value) ? Math.round(value * 10) / 10 : value ?? null);
const median = (values) => { const sorted = values.filter(Number.isFinite).sort((a, b) => a - b); return sorted.length ? sorted[Math.floor(sorted.length / 2)] : null; };
const heapMiB = () => +(getOC().wasmMemory.buffer.byteLength / 1048576).toFixed(1);

// ---- models -----------------------------------------------------------------------------------------------------------------------
const given = [...process.argv.slice(2), ...(process.env.BENCH_MODELS ? process.env.BENCH_MODELS.split(',') : [])].map((arg) => arg.trim()).filter(Boolean);
const block = [{ id: 'f1', type: 'box', operation: 'new', placement: { origin: 'XY' }, u: 0, v: 0, length: 40, width: 30, height: 20 }];
async function loadModel(path) {
  if (/\.(step|stp)$/i.test(path)) {
    const answer = readSTEP(new Uint8Array(await readFile(path)));
    return { features: [{ id: 'f1', type: 'import', name: 'Imported', geometry: [answer.serialized], source: { format: 'STEP', file: 'model.step' } }], metadata: {} };
  }
  const project = parseProject(await readFile(path, 'utf8'));
  return { features: project.features, metadata: project.metadata ?? {}, timelinePosition: project.timelinePosition };
}
const models = [];
if (given.length) {
  given.forEach((arg, index) => {
    const at = arg.indexOf('=');
    const [label, path] = at > 0 ? [arg.slice(0, at), arg.slice(at + 1)] : [`model${index + 1}`, arg];
    models.push({ label, load: () => loadModel(path) });
  });
} else {
  models.push({ label: 'block', load: async () => ({ features: block, metadata: {} }) });
  models.push({ label: 'vented', load: async () => ({ features: ventedModel((list) => kernel.evaluateDocument(resolveFeatures(list))), metadata: {} }) });
  for (const name of ['legacy-sketch-v1', 'pre-assemble-v9', 'linked-parts-v14']) {
    models.push({ label: name, load: () => loadModel(join(dirname(new URL(import.meta.url).pathname), 'fixtures', `${name}.foundry.json`)) });
  }
}

// ---- one kernel evaluation, by stage ----------------------------------------------------------------------------------------------
const MESH_PARTS = ['tessellate', 'volume', 'faces', 'edges', 'selectionEdges'];
function stages(timing) {
  if (!timing) return null;
  const phases = timing.phases ?? {};
  const steps = Object.values(timing.steps ?? {}).reduce((sum, ms) => sum + ms, 0);
  const inMesh = MESH_PARTS.reduce((sum, key) => sum + (phases[key] ?? 0), 0);
  const meshJoin = Math.max(0, (phases.mesh ?? 0) - inMesh);
  const known = steps + (phases.mesh ?? 0) + (phases.checkpoint ?? 0);
  return {
    totalMs: r1(timing.totalMs), cachedSteps: timing.cached, replayedSteps: Object.keys(timing.steps ?? {}).length, stepsMs: r1(steps),
    lastStepMs: r1(Object.values(timing.steps ?? {}).at(-1)),
    ...Object.fromEntries(MESH_PARTS.map((key) => [key, r1(phases[key] ?? 0)])),
    meshJoin: r1(meshJoin), checkpoint: r1(phases.checkpoint ?? 0), unattributed: r1(Math.max(0, timing.totalMs - known)),
    rebuiltBodies: timing.rebuilt?.length ?? 0, triangles: timing.triangles, reusedDisplay: Boolean(timing.reusedDisplay),
    // The evaluator's records of unchanged faces and edges (edge-table-kernel.js createRecordCache): hits and misses by kind.
    ...(timing.records ? { records: timing.records } : {}),
  };
}
// What leaves the worker: three transferred arrays and the records, structured-copied.
function replySize(mesh) {
  if (!mesh) return null;
  const arrays = mesh.vertices.byteLength + mesh.normals.byteLength + mesh.triangles.byteLength;
  const { vertices, normals, triangles, timing, ...rest } = mesh;
  void vertices; void normals; void triangles; void timing;
  return { arrayKiB: Math.round(arrays / 1024), recordKiB: Math.round(JSON.stringify(rest).length / 1024), faces: mesh.faces.length, edges: mesh.edges.length, selectionEdges: mesh.selectionEdges?.length ?? 0, bodies: mesh.bodies.length, vertices: mesh.vertices.length / 3, triangles: mesh.triangles.length / 3 };
}
// The reply's trip through a MessageChannel (serialize on one side, deserialize on the other), arrays transferred or copied.
async function replyTrip(mesh, transfer = true) {
  const { port1, port2 } = new MessageChannel();
  const copy = transfer ? { ...mesh, vertices: mesh.vertices.slice(), normals: mesh.normals.slice(), triangles: mesh.triangles.slice() } : mesh;
  const arrived = new Promise((resolve) => port2.once('message', () => resolve(now())));
  const started = now();
  port1.postMessage(copy, transfer ? [copy.vertices.buffer, copy.normals.buffer, copy.triangles.buffer] : []);
  const ms = (await arrived) - started;
  port1.close(); port2.close();
  return ms;
}

// ---- edits ------------------------------------------------------------------------------------------------------------------------
const edgeRef = ({ a, m, b, d }) => ({ a, m, b, d });
const length3 = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
function roundCandidates(mesh, body) {
  const edges = mesh.edges.filter((edge) => edge.body === body);
  const byLength = (list) => [...list].sort((p, q) => length3(q.a, q.b) - length3(p.a, p.b));
  const convexLines = byLength(edges.filter((edge) => edge.convex && edge.curve === 'LINE'));
  const concave = byLength(edges.filter((edge) => edge.convex === false));
  const out = [];
  if (convexLines.length) out.push({ name: 'fillet-convex', tries: convexLines.slice(0, 4), make: (edge, size) => ({ type: 'round', body, edges: [edgeRef(edge)], kind: 'fillet', size }) });
  if (concave.length) out.push({ name: 'fillet-concave', tries: concave.slice(0, 4), make: (edge, size) => ({ type: 'round', body, edges: [edgeRef(edge)], kind: 'fillet', size }) });
  if (convexLines.length) out.push({ name: 'fillet-variable', tries: convexLines.slice(0, 4), make: (edge, size) => ({ type: 'round', body, edges: [edgeRef(edge)], kind: 'fillet', size, radiusType: 'variable', endSize: size * 2 }) });
  return out;
}
function pressPullCandidate(mesh, body) {
  const flat = mesh.faces.filter((face) => face.body === body && face.plane && face.center);
  const area = (face) => (face.bounds ? [0, 1, 2].map((axis) => Math.max(face.bounds.max[axis] - face.bounds.min[axis], 1e-9)).sort((a, b) => b - a).slice(0, 2).reduce((a, b) => a * b, 1) : 0);
  const sorted = [...flat].sort((a, b) => area(b) - area(a));
  return sorted.length ? { name: 'press-pull', tries: sorted.slice(0, 4), make: (face, distance) => ({ type: 'face', body, plane: face.plane, pivot: face.center, distance, tilt: [0, 0] }) } : null;
}

// ---- the run ----------------------------------------------------------------------------------------------------------------------
const results = { startedAt: new Date().toISOString(), node: process.version, repeat: REPEAT, experiments: EXPERIMENTS, models: {} };
for (const model of models) {
  const record = results.models[model.label] = { heapBeforeMiB: heapMiB() };
  console.log(`\n== ${model.label}`);
  let project;
  try { project = await model.load(); } catch (error) { record.error = `could not load: ${error.message}`; console.log(record.error); continue; }
  const evaluator = kernel.createDocumentEvaluator();
  let last = null;
  const exchange = createDisplayExchange();
  const editor = createEditor({
    evaluate(resolved, options, delivery) {
      try {
        const cloneStarted = now();
        const request = structuredClone(resolved);
        const requestClone = now() - cloneStarted;
        const display = exchange(options, delivery?.shown);
        const reply = evaluator.evaluate(request, { ...(display?.options ?? options), timing: true });
        const mesh = display ? display.finish(reply) : reply;
        const shown = mesh?.mesh ?? mesh;
        last = { resolved, requestClone, mesh: shown, reply: reply?.mesh ?? reply, timing: shown?.timing ?? null };
        return Promise.resolve(mesh);
      } catch (error) { last = { resolved, error: error.message }; return Promise.reject(error); }
    },
    inspect: (resolved, request) => Promise.resolve(evaluator.inspect(structuredClone(resolved), request)),
    endSession(id) { evaluator.endSession(id); },
    cancel() {},
  });
  // One editor operation: wall time, the kernel's stages and the copies around it.
  const measure = async (run) => {
    last = null;
    const started = now();
    const ok = await run();
    const wall = now() - started;
    const kernelStages = stages(last?.timing);
    const replyMs = last?.reply ? await replyTrip(last.reply, !last.reply.reusedDisplay) : null;
    const requestClone = last?.requestClone ?? null;
    return { ok: ok === true || ok?.ok === true, wallMs: r1(wall), requestClone: r1(requestClone), replyMs: r1(replyMs),
      editorMs: r1(kernelStages ? wall - kernelStages.totalMs - (requestClone ?? 0) : null), ...(kernelStages ?? {}), ...(last?.error ? { error: last.error } : {}) };
  };
  try {
    // Open: cold, then warm repeats of the identical document (every step from a checkpoint).
    const open = await measure(() => editor.load(project));
    if (!open.ok) throw new Error(`open failed: ${editor.state.error || last?.error || 'unknown'}`);
    const accepted = editor.state.mesh;
    const acceptedResolved = last.resolved;
    record.size = replySize(accepted);
    // The reply's trip with its arrays transferred (as the worker sends it) and copied; and the records alone.
    if (EXPERIMENTS && accepted) {
      const { vertices, normals, triangles, ...records } = accepted;
      record.size.trip = { transferredMs: r1(await replyTrip(accepted)), copiedMs: r1(await replyTrip(accepted, false)), recordsOnlyMs: r1(await replyTrip({ ...records, vertices: new Float32Array(0), normals: new Float32Array(0), triangles: new Uint32Array(0) })), arraysOnlyMs: r1(await replyTrip({ vertices, normals, triangles })) };
    }
    record.steps = project.features.length;
    record.open = { cold: open, warm: [] };
    for (let i = 0; i < REPEAT; i++) {
      last = null;
      const started = now();
      const mesh = evaluator.evaluate(structuredClone(acceptedResolved), { accepted: true, timing: true });
      record.open.warm.push({ wallMs: r1(now() - started), ...stages(mesh?.timing), replyMs: r1(await replyTrip(mesh)) });
    }
    console.log(JSON.stringify({ open: record.open, size: record.size }));
    // The body with the most faces.
    const faceCounts = new Map();
    for (const face of accepted.faces) if (face.kind !== 'mesh' && face.kind !== 'surface') faceCounts.set(face.body, (faceCounts.get(face.body) ?? 0) + 1);
    const body = [...faceCounts].sort((a, b) => b[1] - a[1])[0]?.[0];
    record.editedBody = { faces: faceCounts.get(body) ?? 0, edges: accepted.edges.filter((edge) => edge.body === body).length };
    record.sessions = {};
    const plans = body ? [...roundCandidates(accepted, body), pressPullCandidate(accepted, body)].filter(Boolean) : [];
    const BASE = { 'fillet-convex': 0.3, 'fillet-concave': 0.3, 'fillet-variable': 0.2, 'press-pull': 0.2 };
    for (const plan of plans) {
      let session = null;
      for (const target of plan.tries) {
        const sizes = [1, 2, 3, 4, 5].map((k) => +(BASE[plan.name] * k).toFixed(3));
        const id = `bench-${plan.name}`;
        if (!editor.begin({ id, ...plan.make(target, sizes[0]) })) break;
        const previews = [];
        for (const size of sizes) previews.push(await measure(() => editor.preview({ id, ...plan.make(target, size) })));
        if (!previews[0].ok) { editor.cancel(); continue; }
        const resolvedPreview = last?.resolved;
        const previewMesh = last?.mesh;
        const apply = await measure(() => editor.apply({ id, ...plan.make(target, sizes.at(-1)) }));
        session = { sizes, previews, apply, previewSize: replySize(previewMesh) };
        if (EXPERIMENTS && resolvedPreview) session.experiments = experiments(evaluator, acceptedResolved, resolvedPreview, body, previewMesh, plan.name.startsWith('fillet') ? target : null, sizes[0]);
        if (apply.ok) await editor.undo();
        break;
      }
      record.sessions[plan.name] = session ?? { error: 'no candidate edge or face could be previewed' };
      console.log(JSON.stringify({ [plan.name]: record.sessions[plan.name] }));
    }
    record.heapAfterMiB = heapMiB();
    record.retained = (() => { const detail = evaluator.retainedDetail(); return { checkpoints: detail.checkpoints.length, estimatedMiB: +(detail.bytes / 1048576).toFixed(1) }; })();
  } catch (error) {
    record.error = error.message;
    console.log(`error: ${error.message}`);
  } finally { evaluator.dispose(); }
}

// ---- experiments (no product code changes) ----------------------------------------------------------------------------------------
function meshFreeCopy(shape) {
  const oc = getOC();
  const identity = new oc.gp_Trsf();
  const copier = new oc.BRepBuilderAPI_Transform(shape.wrapped, identity, true, false);
  try { return cast(copier.Shape()); } finally { copier.delete(); identity.delete(); }
}
function timedRun(run) { const started = now(); const value = run(); return [now() - started, value]; }
function experiments(evaluator, beforeResolved, afterResolved, bodyId, previewMesh, target = null, size = null) {
  const out = {};
  const written = [evaluator.exactBodies(beforeResolved), evaluator.exactBodies(afterResolved)];
  if (!written[0] || !written[1]) return { error: 'the documents are not retained' };
  const before = readExactBodies(written[0].bodies), after = readExactBodies(written[1].bodies);
  try {
    const inBody = (list) => list.find((item) => item.id === bodyId && item.shape);
    const old = inBody(before), now_ = inBody(after);
    if (!old || !now_) return { error: 'the edited body is not in both results' };
    const MESH = { tolerance: 0.1, angularTolerance: 0.2 };
    // 1. Meshing again: the same shape twice (a stored triangulation reused?), and a copy that has none.
    const fresh = meshFreeCopy(now_.shape);
    try {
      const [first] = timedRun(() => fresh.mesh(MESH));
      const [second] = timedRun(() => fresh.mesh(MESH));
      out.remesh = { freshMs: r1(first), sameShapeAgainMs: r1(second) };
      // 2. Raw OpenCascade meshing versus replicad's conversion of the buffers to plain arrays.
      const copy = meshFreeCopy(now_.shape);
      try {
        const oc = getOC();
        const [extractMs, raw] = timedRun(() => oc.ReplicadMeshExtractor.extract(copy.wrapped, MESH.tolerance, MESH.angularTolerance, false));
        const heap = () => oc.wasmMemory.buffer;
        const [typedMs] = timedRun(() => {
          const take = (Type, ptr, size) => new Type(heap(), ptr >>> 0, size).slice();
          return [take(Float32Array, raw.getVerticesPtr(), raw.getVerticesSize()), take(Float32Array, raw.getNormalsPtr(), raw.getNormalsSize()), take(Uint32Array, raw.getTrianglesPtr(), raw.getTrianglesSize())];
        });
        const [arrayMs] = timedRun(() => {
          const take = (Type, ptr, size) => Array.from(new Type(heap(), ptr >>> 0, size));
          return [take(Float32Array, raw.getVerticesPtr(), raw.getVerticesSize()), take(Float32Array, raw.getNormalsPtr(), raw.getNormalsSize()), take(Uint32Array, raw.getTrianglesPtr(), raw.getTrianglesSize())];
        });
        raw.delete();
        out.extract = { occtMeshMs: r1(extractMs), copyOutAsArraysMs: r1(arrayMs), copyOutAsTypedMs: r1(typedMs) };
      } finally { copy.delete(); }
    } finally { fresh.delete(); }
    // 3. Coarser tessellations of the edited body (fresh copies each), against today's.
    out.tessellation = {};
    for (const [name, options] of [['today 0.1/0.2', MESH], ['0.3/0.35', { tolerance: 0.3, angularTolerance: 0.35 }], ['1.0/0.5', { tolerance: 1, angularTolerance: 0.5 }]]) {
      const copy = meshFreeCopy(now_.shape);
      try { const [ms, mesh] = timedRun(() => copy.mesh(options)); out.tessellation[name] = { ms: r1(ms), triangles: mesh.triangles.length / 3 }; }
      finally { copy.delete(); }
    }
    // 4. Faces a fillet leaves unchanged: OpenCascade's fillet run here directly on the body before (shapes read separately never
    // share faces, so the kernel's own two results cannot be compared), its faces matched to the input's (same TShape), and the
    // share of the result's triangles on those faces: what per-face reuse would not have to mesh, describe or send again.
    const records = previewMesh.faces.filter((face) => face.body === bodyId);
    const total = records.reduce((sum, face) => sum + face.count, 0);
    out.otherBodiesTriangleShare = r1(100 * (1 - total / (previewMesh.triangles.length / 3)));
    if (target && size) out.faceReuse = faceReuse(old.shape, target, size);
  } finally { [...before, ...after].forEach((item) => item.shape?.delete()); }
  return out;
}
function faceReuse(shape, target, radius) {
  const oc = getOC();
  const edges = shape.edges;
  let builder = null, result = null;
  const inputFaces = shape.faces;
  try {
    const near = (point) => Math.hypot(point[0] - target.m[0], point[1] - target.m[1], point[2] - target.m[2]);
    const edge = edges.find((item) => { const middle = item.pointAt(0.5); try { return near(middle.toTuple()) < 1e-6; } finally { middle.delete(); } });
    if (!edge) return { error: 'edge not found' };
    builder = new oc.BRepFilletAPI_MakeFillet(shape.wrapped, oc.ChFi3d_FilletShape.ChFi3d_Rational);
    builder.Add(radius, edge.wrapped);
    const [filletMs] = timedRun(() => builder.Build(new oc.Message_ProgressRange()));
    if (!builder.IsDone()) return { error: 'fillet not done' };
    result = cast(builder.Shape());
    const byHash = new Map();
    for (const face of inputFaces) (byHash.get(face.hashCode) ?? byHash.set(face.hashCode, []).get(face.hashCode)).push(face);
    const outFaces = result.faces;
    try {
      const keptHashes = new Set(outFaces.filter((face) => (byHash.get(face.hashCode) ?? []).some((other) => other.isSame(face))).map((face) => face.hashCode));
      const [meshMs, mesh] = timedRun(() => result.mesh({ tolerance: 0.1, angularTolerance: 0.2 }));
      const total = mesh.triangles.length / 3;
      const kept = mesh.faceGroups.filter((group) => keptHashes.has(group.faceId)).reduce((sum, group) => sum + group.count / 3, 0);
      return { before: inputFaces.length, after: outFaces.length, unchangedFaces: keptHashes.size, unchangedTriangleShare: total ? r1((100 * kept) / total) : null, directFilletMs: r1(filletMs), meshMs: r1(meshMs) };
    } finally { outFaces.forEach((face) => face.delete()); }
  } finally { [...edges, ...inputFaces].forEach((item) => item.delete()); builder?.delete(); result?.delete(); }
}

await mkdir(dirname(OUT), { recursive: true });
await writeFile(OUT, JSON.stringify(results, null, 1));

// ---- table ------------------------------------------------------------------------------------------------------------------------
const COLUMNS = ['totalMs', 'stepsMs', 'tessellate', 'volume', 'faces', 'edges', 'selectionEdges', 'meshJoin', 'checkpoint', 'unattributed', 'requestClone', 'replyMs', 'editorMs', 'wallMs'];
const row = (label, stage) => `${label.padEnd(34)}${COLUMNS.map((key) => String(stage?.[key] ?? '').padStart(key.length + 1)).join('')}`;
const mid = (list) => Object.fromEntries(COLUMNS.map((key) => [key, r1(median(list.map((item) => item?.[key])))]));
console.log(`\n${''.padEnd(34)}${COLUMNS.map((key) => ` ${key}`).join('')}`);
for (const [label, record] of Object.entries(results.models)) {
  if (record.error && !record.open) { console.log(`${label}: ${record.error}`); continue; }
  console.log(`${label} (${record.steps} steps, ${record.size?.bodies} bodies, ${record.size?.faces} faces, ${record.size?.triangles} triangles, edited body ${record.editedBody?.faces} faces)`);
  console.log(row('  open cold', record.open.cold));
  console.log(row('  open warm (median)', mid(record.open.warm)));
  for (const [name, session] of Object.entries(record.sessions ?? {})) {
    if (session.error) { console.log(`  ${name}: ${session.error}`); continue; }
    console.log(row(`  ${name} first preview`, session.previews[0]));
    console.log(row(`  ${name} next previews (median)`, mid(session.previews.slice(1))));
    console.log(row(`  ${name} OK`, session.apply));
    const served = (list) => { let hits = 0, all = 0; for (const preview of list) for (const [kind, count] of Object.entries(preview.records ?? {})) if (count?.hits !== undefined && kind !== 'entries') { hits += count.hits; all += count.hits + count.misses; } return all ? `${Math.round((100 * hits) / all)}% of ${Math.round(all / list.length)}` : 'n/a'; };
    console.log(`    face and edge records served again: first preview ${served(session.previews.slice(0, 1))}, next previews ${served(session.previews.slice(1))}`);
    const failed = session.previews.filter((preview) => !preview.ok).length;
    if (failed) console.log(`    ${failed} of ${session.previews.length} previews failed (${session.previews.find((preview) => !preview.ok)?.error ?? ''})`);
    if (session.experiments) console.log(`    experiments ${JSON.stringify(session.experiments)}`);
  }
}
console.log(`\nwritten ${OUT} (${basename(OUT, extname(OUT))})`);
