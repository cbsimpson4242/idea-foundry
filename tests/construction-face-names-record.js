// Records what a version gives for construction axes and points picked on a body's faces (their plane slots, and a point on a face)
// as that version's Construct tool saves them, before and after upstream edits that move or turn the faces. The version before the
// names of Move, Align and construction references (the commit in the output's `release`) stored the faces' names of an axis's or a
// point's plane slots (`faceNames`) without reading them: its planes stay where they were picked. tests/construction-face-names.test.js
// checks that a file it saved resolves here exactly as recorded there. Not part of the test suite (no `.test.js`):
//
//   RELEASE=<commit> node tests/construction-face-names-record.js <source root> <out file>
//
// `source root`: the directory whose `src/` builds the models and whose Construct tool (construction-tool.js) makes the steps (a
// checkout of that version, with this checkout's node_modules beside it). The picks are what that version's pickers hand its tool:
// a plane slot's face with the face's name (construction-ui.js planeCandidateFor), a point on a face (construct-scene.js), a vertex and an edge
// snapshot with the names this checkout's pickers give (move-pick.js snapshotName; a tool that does not keep them drops them).
//
// The model: a block b1 (20 x 10 x 10) carried 2 mm up by a free Move (m0, so a pick on its faces is a plane `{ frame }` with the face's
// name, as on any body no primitive owns). The edits change b1 before m0: 'taller' (height 14: the top face moves up), 'hole' (a hole
// inserted: more faces and edges, the planes where they were), 'reverse' (height -10: the block hangs down, its top face at z 2),
// 'narrow' (length 4: the top face shrinks sideways, its plane unchanged).
import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { snapshotName } from '../src/move-pick.js';

const XY = { origin: 'XY' };
const round6 = (value) => Math.round(value * 1e6) / 1e6 + 0;
const one = (list, what) => { if (list.length !== 1) throw new Error(`expected one ${what}, found ${list.length}`); return list[0]; };
const near = (p, q) => p.every((value, axis) => Math.abs(value - q[axis]) < 1e-6);

// The modules of the version under `root` (a path or file URL; default: this checkout).
export async function modulesOf(root = new URL('../', import.meta.url)) {
  const base = root instanceof URL ? root : pathToFileURL(`${String(root).replace(/\/$/, '')}/`);
  const load = (file) => import(new URL(`src/${file}`, base));
  const [kernel, document, faceNames, tool, construction] = await Promise.all(['kernel.js', 'document.js', 'face-names.js', 'construction-tool.js', 'construction.js'].map(load));
  return { kernel, document, faceNames, tool, construction };
}

export const EDITS = ['taller', 'hole', 'reverse', 'narrow'];
// The model before each step under test. `edit`: null (as picked) or one of EDITS.
export function modelSteps(edit = null) {
  return [
    { id: 'b1', type: 'box', operation: 'new', placement: XY, u: 0, v: 0, length: edit === 'narrow' ? 4 : 20, width: 10, height: edit === 'taller' ? 14 : edit === 'reverse' ? -10 : 10 },
    ...(edit === 'hole' ? [{ id: 'h0', type: 'cylinder', operation: 'cut', placement: { frame: { axis: 'z', sign: 1, offset: -1 } }, u: 15, v: 5, diameter: 2, height: 12 }] : []),
    { id: 'm0', type: 'move', bodies: ['b1'], t: [0, 0, 2], r: [0, 0, 0], pivot: [0, 0, 0] },
  ];
}

// The face of b1 whose normal is `normal` ('+z', '-y', '+x') on `mesh`, and the edge at midpoint `m`.
const faceOf = (mesh, normal) => one(mesh.faces.filter((face) => face.body === 'b1' && face.normal === normal && face.plane), `${normal} face of b1`);
const edgeOf = (mesh, m) => one(mesh.edges.filter((edge) => edge.body === 'b1' && near(edge.m, m)), `edge of b1 at ${m}`);

// The steps under test, made with the Construct tool of `modules` from picks on `mesh` (the model as picked). -> [{ id, kind, step }].
export function casesOf(modules, mesh) {
  const { tool: { createConstructionTool }, faceNames: { storedFaceName }, construction: { edgeReference, vertexReference } } = modules;
  const plane = (face) => [{ frame: face.plane }, storedFaceName(face.name, face.body)];
  const top = plane(faceOf(mesh, '+z')), front = plane(faceOf(mesh, '-y')), right = plane(faceOf(mesh, '+x'));
  const corner = [20, 0, 12];
  const vertex = [vertexReference(corner, [], { moved: true })];
  vertex.push(snapshotName(mesh, vertex[0], { body: 'b1' }));
  const frontRight = edgeOf(mesh, [20, 0, 7]);
  const edge = [edgeReference(frontRight.a, frontRight.b, [], { moved: true })];
  edge.push(snapshotName(mesh, edge[0], { edge: frontRight }));
  const make = (id, method, picks) => {
    const tool = createConstructionTool();
    tool.start(method);
    for (const [kind, ref, name] of picks) if (!tool.pick(kind, ref, name)) throw new Error(`${id}: the ${kind} pick was refused`);
    const step = tool.toFeature(id);
    if (!step) throw new Error(`${id}: not complete`);
    return step;
  };
  return [
    { id: 'axTwoPlanes', kind: 'axis', step: make('axTwoPlanes', 'axisTwoPlanes', [['plane', ...top], ['plane', ...front]]) },
    { id: 'axFacePoint', kind: 'axis', step: make('axFacePoint', 'axisFacePoint', [['plane', ...top], ['point', ...vertex]]) },
    { id: 'axNormalAt', kind: 'axis', step: make('axNormalAt', 'axisNormalAt', [['facepoint', { plane: top[0], at: [5, 5] }, top[1]]]) },
    { id: 'poThreePlanes', kind: 'point', step: make('poThreePlanes', 'pointThreePlanes', [['plane', ...top], ['plane', ...front], ['plane', ...right]]) },
    { id: 'poEdgePlane', kind: 'point', step: make('poEdgePlane', 'pointEdgePlane', [['line', ...edge], ['plane', ...top]]) },
  ];
}

// What the build of `features` (ending in the step under test, of `kind`) gives: the resolved line or point (resolved from the recipe
// the kernel brought up to date) and what was brought up to date, or the step that failed and its message.
export function valuesOf(modules, features, kind) {
  const { kernel: { evaluateDocument }, document: { resolveFeatures }, faceNames: { applyFaceRefresh } } = modules;
  const step = features.at(-1);
  const point = (p) => p.map(round6);
  try {
    const mesh = evaluateDocument(resolveFeatures(features));
    if (mesh.error) return { failed: null, message: mesh.error };
    const refresh = mesh.faceRefresh ?? null;
    const resolved = resolveFeatures(applyFaceRefresh(features, refresh ?? {})).find((item) => item.id === step.id);
    if (kind === 'axis') return { line: { point: point(resolved.line.point), dir: point(resolved.line.dir) }, refresh };
    return { xyz: point(resolved.xyz), refresh };
  } catch (error) { return { failed: error.featureId ?? null, message: error.message }; }
}

export async function initialize(modules) {
  await modules.kernel.initializeKernel({ wasmBinary: await readFile(fileURLToPath(import.meta.resolve('replicad-opencascadejs/wasm'))) });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const modules = await modulesOf(process.argv[2] ?? new URL('../', import.meta.url));
  await initialize(modules);
  const mesh = modules.kernel.evaluateDocument(modules.document.resolveFeatures(modelSteps()));
  const out = { release: process.env.RELEASE ?? null, cases: {} };
  for (const { id, kind, step } of casesOf(modules, mesh)) {
    out.cases[id] = { kind, step, results: Object.fromEntries([['model', valuesOf(modules, [...modelSteps(), step], kind)], ...EDITS.map((edit) => [edit, valuesOf(modules, [...modelSteps(edit), step], kind)])]) };
    console.log(id, JSON.stringify(out.cases[id]));
  }
  if (process.argv[3]) await writeFile(process.argv[3], `${JSON.stringify(out)}\n`);
}
