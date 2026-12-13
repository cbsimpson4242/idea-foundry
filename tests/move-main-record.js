// Records what the version before Move, Align and construction names (the commit named in the output's `release`) gives for every
// reference shape a Move, an Align, a construction axis, point or plane can store on a body, picked as that version picks them, before
// and after upstream edits that resize the bodies, insert a hole, add edges by a chamfer (so the bodies' edge and face indices shift)
// and reverse a direction. tests/move-main.test.js checks that a later version resolves every one of those references exactly as
// recorded. Not part of the test suite (no `.test.js`):
//
//   RELEASE=<commit> node tests/move-main-record.js <out file>
//
// The model: a block b1 (20 x 10 x 10) and a cylinder c1 (diameter 6, height 10, at x 40), carried 2 mm up by a free Move (m0, so a
// construction pick on them is a fixed snapshot, as on any body no primitive owns), and a small block mb (4 x 4 x 4 at y -20) that
// the Moves and Aligns move. The edits change b1 and c1 before m0. Each case is one step appended to the model: a Move (Rotate about
// an edge, a circular edge or a cylinder's axis; Point to Point and Point to Position from and to vertices, edge midpoints, circle
// centres and face centres), an Align (planes, lines, points and a face's axis), or a construction axis, point or plane on b1 and c1
// (edge snapshots, vertex points, circle snapshots, cylinder surfaces, face planes and points on a face). For each it records the
// stored step and, for the model and each edit, what the build gives: mb's box (a Move or an Align), the resolved line, point or
// plane (a construction step, resolved from the recipe the kernel brought up to date), what was brought up to date, or the step
// that failed and its message.
import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { evaluateDocument, initializeKernel } from '../src/kernel.js';
import { resolveFeatures } from '../src/document.js';
import { applyFaceRefresh, storedFaceName } from '../src/face-names.js';
import { centerRef, edgeLineRef, faceAxisRef, faceCenterRef, faceRefOf, midpointRef, vertexRef } from '../src/move-pick.js';
import { curveFromSamples, edgeReference, surfaceReference, vertexReference } from '../src/construction.js';

const XY = { origin: 'XY' };
const round6 = (value) => Math.round(value * 1e6) / 1e6 + 0;
const point = (p) => p.map(round6);
const near = (p, q) => p.every((value, axis) => Math.abs(value - q[axis]) < 1e-6);
const one = (list, what) => { if (list.length !== 1) throw new Error(`expected one ${what}, found ${list.length}`); return list[0]; };

// The model before each step under test. `edit`: null (as picked), 'resize', 'hole', 'chamfer' or 'reverse'.
export function modelSteps(edit = null, chamferEdge = null) {
  const resize = edit === 'resize', reverse = edit === 'reverse';
  return [
    { id: 'b1', type: 'box', operation: 'new', placement: XY, u: 0, v: 0, length: resize ? 26 : 20, width: resize ? 12 : 10, height: reverse ? -10 : 10 },
    { id: 'c1', type: 'cylinder', operation: 'new', placement: XY, u: resize ? 42 : 40, v: 5, diameter: resize ? 8 : 6, height: reverse ? -10 : 10 },
    ...(edit === 'hole' ? [{ id: 'h0', type: 'cylinder', operation: 'cut', placement: { frame: { axis: 'z', sign: 1, offset: -1 } }, u: 15, v: 5, diameter: 2, height: 12 }] : []),
    ...(edit === 'chamfer' ? [{ id: 'r0', type: 'round', body: 'b1', kind: 'chamfer', size: 1, edges: [chamferEdge] }] : []),
    { id: 'mb', type: 'box', operation: 'new', placement: XY, u: 0, v: -20, length: 4, width: 4, height: 4 },
    { id: 'm0', type: 'move', bodies: ['b1', 'c1'], t: [0, 0, 2], r: [0, 0, 0], pivot: [0, 0, 0] },
  ];
}
export const EDITS = ['resize', 'hole', 'chamfer', 'reverse'];

// Records of the model as picked: faces by body and (normal or surface), edges by body and midpoint.
const faceAt = (mesh, body, test, what) => one(mesh.faces.filter((face) => face.body === body && test(face)), `${what} of ${body}`);
const edgeAt = (mesh, body, m) => one(mesh.selectionEdges.filter((edge) => edge.body === body && near(edge.m, m)), `edge of ${body} at ${m}`);
const circleOf = (mesh, body, z) => one(mesh.selectionEdges.filter((edge) => edge.body === body && edge.circle && Math.abs(edge.a[2] - z) < 1e-6), `circle of ${body} at z ${z}`);
const top = (face) => face.normal === '+z';
const front = (face) => face.normal === '-y';
const right = (face) => face.normal === '+x';
const side = (face) => face.axis?.kind === 'cylinder';
// (The planes a construction pick stores for a face of a body no primitive owns, and the name it stores beside it: construction-ui.js.)
const framePick = (face) => ({ ref: { frame: face.plane }, name: storedFaceName(face.name, face.body) });

// Every reference shape, picked on `mesh` (the model as picked) as that version picks it. -> [{ id, kind, step }].
export function casesOf(mesh) {
  const b1Top = faceAt(mesh, 'b1', top, 'top'), b1Front = faceAt(mesh, 'b1', front, 'front'), b1Right = faceAt(mesh, 'b1', right, 'right');
  const mbBottom = faceAt(mesh, 'mb', (face) => face.normal === '-z', 'bottom'), mbFront = faceAt(mesh, 'mb', front, 'front');
  const c1Side = faceAt(mesh, 'c1', side, 'side');
  const topFront = edgeAt(mesh, 'b1', [10, 0, 12]), topRight = edgeAt(mesh, 'b1', [20, 5, 12]), frontRight = edgeAt(mesh, 'b1', [20, 0, 7]);
  const mbEdge = edgeAt(mesh, 'mb', [2, -20, 4]);
  const c1Top = circleOf(mesh, 'c1', 12);
  const corner = [20, 0, 12], mbCorner = [0, -20, 0];
  const cornerEdge = topFront, mbCornerEdge = edgeAt(mesh, 'mb', [2, -20, 0]);
  const moving = { bodies: ['mb'], t: [0, 0, 0], r: [0, 0, 0], pivot: [0, 0, 0] };
  const move = (id, extra) => ({ id, type: 'move', ...moving, ...extra });
  const rotate = (id, axis) => move(id, { moveType: 'rotate', axis, angle: 30 });
  const toPoint = (id, from, to) => move(id, { moveType: 'point', from, to });
  const align = (id, from, to) => ({ id, type: 'move', ...moving, align: { from, to } });
  const segment = (edge) => edgeReference(edge.a, edge.b, [], { moved: edge.moved });
  const vertex = (at) => vertexReference(at, [], { moved: true });
  const plane = (id, method, refs, names = {}) => ({ id, type: 'plane', method, ...refs, ...(Object.keys(names).length ? { faceNames: names } : {}) });
  const axis = (id, method, refs, names = {}) => ({ id, type: 'axis', method, ...refs, ...(Object.keys(names).length ? { faceNames: names } : {}) });
  const pointStep = (id, method, refs, names = {}) => ({ id, type: 'point', method, ...refs, ...(Object.keys(names).length ? { faceNames: names } : {}) });
  const top1 = framePick(b1Top), front1 = framePick(b1Front), right1 = framePick(b1Right);
  const surface = surfaceReference(c1Side, []);
  const curve = curveFromSamples(c1Top.points, c1Top.body);
  return [
    // Move: Rotate about a straight edge, a circular edge and a cylinder's axis; Point to Point and Point to Position.
    { id: 'rotEdge', kind: 'move', step: rotate('rotEdge', edgeLineRef(topFront)) },
    { id: 'rotCircle', kind: 'move', step: rotate('rotCircle', edgeLineRef(c1Top)) },
    { id: 'rotFace', kind: 'move', step: rotate('rotFace', faceAxisRef(mesh, c1Side)) },
    { id: 'ptVertex', kind: 'move', step: toPoint('ptVertex', vertexRef(mbCornerEdge, mbCorner), vertexRef(cornerEdge, corner)) },
    { id: 'ptMid', kind: 'move', step: toPoint('ptMid', midpointRef(mbEdge), midpointRef(topRight)) },
    { id: 'ptCenter', kind: 'move', step: toPoint('ptCenter', vertexRef(mbCornerEdge, mbCorner), centerRef(c1Top)) },
    { id: 'ptFace', kind: 'move', step: toPoint('ptFace', faceCenterRef(mesh, mbBottom), faceCenterRef(mesh, b1Top)) },
    { id: 'posVertex', kind: 'move', step: move('posVertex', { moveType: 'position', from: vertexRef(cornerEdge, corner), position: [1, 2, 3] }) },
    // Align: planes, lines, points and a face's axis.
    { id: 'alPlane', kind: 'move', step: align('alPlane', faceRefOf(mesh, mbBottom), faceRefOf(mesh, b1Top)) },
    { id: 'alLine', kind: 'move', step: align('alLine', edgeLineRef(mbEdge), edgeLineRef(frontRight)) },
    { id: 'alPoint', kind: 'move', step: align('alPoint', vertexRef(mbCornerEdge, mbCorner), faceCenterRef(mesh, b1Right)) },
    { id: 'alAxis', kind: 'move', step: align('alAxis', edgeLineRef(mbEdge), faceAxisRef(mesh, c1Side)) },
    { id: 'alFront', kind: 'move', step: align('alFront', faceRefOf(mesh, mbFront), faceRefOf(mesh, b1Front)) },
    // Construction axes.
    { id: 'axEdge', kind: 'axis', step: axis('axEdge', 'axisEdge', { edge: segment(topFront) }) },
    { id: 'axCylinder', kind: 'axis', step: axis('axCylinder', 'axisCylinder', { surface }) },
    { id: 'axNormalAt', kind: 'axis', step: axis('axNormalAt', 'axisNormalAt', { support: { plane: top1.ref, at: [5, 5] } }) },
    { id: 'axTwoPlanes', kind: 'axis', step: axis('axTwoPlanes', 'axisTwoPlanes', { a: top1.ref, b: front1.ref }, { a: top1.name, b: front1.name }) },
    { id: 'axTwoPoints', kind: 'axis', step: axis('axTwoPoints', 'axisTwoPoints', { a: vertex(corner), b: vertex([0, 0, 12]) }) },
    { id: 'axFacePoint', kind: 'axis', step: axis('axFacePoint', 'axisFacePoint', { face: top1.ref, point: vertex(corner) }, { face: top1.name }) },
    // Construction points.
    { id: 'poVertex', kind: 'point', step: pointStep('poVertex', 'pointVertex', { vertex: vertex(corner) }) },
    { id: 'poTwoEdges', kind: 'point', step: pointStep('poTwoEdges', 'pointTwoEdges', { a: segment(topFront), b: segment(frontRight) }) },
    { id: 'poThreePlanes', kind: 'point', step: pointStep('poThreePlanes', 'pointThreePlanes', { a: top1.ref, b: front1.ref, c: right1.ref }, { a: top1.name, b: front1.name, c: right1.name }) },
    { id: 'poCenter', kind: 'point', step: pointStep('poCenter', 'pointCenter', { center: curve }) },
    { id: 'poEdgePlane', kind: 'point', step: pointStep('poEdgePlane', 'pointEdgePlane', { edge: segment(frontRight), plane: top1.ref }, { plane: top1.name }) },
    { id: 'poPathLine', kind: 'point', step: pointStep('poPathLine', 'pointPath', { path: segment(topFront), along: 'fraction', position: 0.25 }) },
    { id: 'poPathCurve', kind: 'point', step: pointStep('poPathCurve', 'pointPath', { path: curve, along: 'fraction', position: 0.25 }) },
    // Construction planes on edges, vertices, a cylinder and a path (and an Offset plane on a face, named before).
    { id: 'plOffset', kind: 'plane', step: plane('plOffset', 'offset', { support: top1.ref, distance: 3 }, { support: top1.name }) },
    { id: 'plAngle', kind: 'plane', step: plane('plAngle', 'angle', { axis: segment(topFront), angle: 30 }) },
    { id: 'plTwoEdges', kind: 'plane', step: plane('plTwoEdges', 'twoEdges', { a: segment(topFront), b: segment(frontRight) }) },
    { id: 'plThreePoints', kind: 'plane', step: plane('plThreePoints', 'threePoints', { points: [vertex(corner), vertex([0, 0, 12]), vertex([20, 10, 12])] }) },
    { id: 'plTangent', kind: 'plane', step: plane('plTangent', 'tangent', { cylinder: surface, angle: 20 }) },
    { id: 'plPerpendicular', kind: 'plane', step: plane('plPerpendicular', 'perpendicular', { support: top1.ref, axis: segment(topFront) }, { support: top1.name }) },
    { id: 'plPathLine', kind: 'plane', step: plane('plPathLine', 'path', { path: segment(topRight), position: 40 }) },
    { id: 'plPathCurve', kind: 'plane', step: plane('plPathCurve', 'path', { path: curve, position: 40 }) },
  ];
}
// The chamfer the 'chamfer' edit inserts upstream: on b1's bottom back edge, as a pick stores it (round-ui.js edgeReferenceOf).
export function chamferEdgeOf(mesh) {
  const edge = one(mesh.edges.filter((item) => item.body === 'b1' && near(item.m, [10, 10, 2])), 'b1 bottom back edge');
  return { a: edge.a, m: edge.m, b: edge.b, d: edge.d, ...(edge.name ? { name: structuredClone(edge.name) } : {}) };
}
// A step without any name it stores (`faceNames`, `name`, `meets`, `refNames`, and `straight` beside an edge's name): what a pick of the
// version before stores where it stores none.
export function withoutNames(step) {
  const strip = (value) => {
    if (Array.isArray(value)) return value.map(strip);
    if (!value || typeof value !== 'object') return value;
    return Object.fromEntries(Object.entries(value).filter(([key]) => !['faceNames', 'name', 'meets', 'refNames', 'straight'].includes(key)).map(([key, item]) => [key, strip(item)]));
  };
  return strip(step);
}

const bodyBox = (mesh, body) => {
  const faces = mesh.faces.filter((face) => face.body === body);
  return { min: [0, 1, 2].map((axis) => round6(Math.min(...faces.map((face) => face.bounds.min[axis])))), max: [0, 1, 2].map((axis) => round6(Math.max(...faces.map((face) => face.bounds.max[axis])))) };
};
// What the build of `features` (ending in the step under test, of `kind`) gives.
export function valuesOf(features, kind) {
  const step = features.at(-1);
  try {
    const mesh = evaluateDocument(resolveFeatures(features));
    const refresh = mesh.faceRefresh ?? null;
    if (kind === 'move') return { box: bodyBox(mesh, 'mb'), refresh };
    const resolved = resolveFeatures(applyFaceRefresh(features, refresh ?? {})).find((item) => item.id === step.id);
    if (kind === 'axis') return { line: { point: point(resolved.line.point), dir: point(resolved.line.dir) }, refresh };
    if (kind === 'point') return { xyz: point(resolved.xyz), refresh };
    return { plane: typeof resolved.plane === 'string' ? resolved.plane : JSON.parse(JSON.stringify(resolved.plane, (key, value) => (typeof value === 'number' ? round6(value) : value))), refresh };
  } catch (error) { return { failed: error.featureId ?? null, message: error.message }; }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  await initializeKernel({ wasmBinary: await readFile(fileURLToPath(import.meta.resolve('replicad-opencascadejs/wasm'))) });
  const base = modelSteps();
  const mesh = evaluateDocument(resolveFeatures(base));
  const chamfer = chamferEdgeOf(mesh);
  const out = { release: process.env.RELEASE ?? null, chamfer, cases: {} };
  for (const { id, kind, step } of casesOf(mesh)) {
    // As that version picks it (a construction face pick stores the face's name in `faceNames`), and without any name.
    const variants = { picked: step, unnamed: withoutNames(step) };
    out.cases[id] = { kind, ...Object.fromEntries(Object.entries(variants).map(([label, item]) => [label, {
      step: item,
      results: Object.fromEntries([['model', valuesOf([...base, item], kind)], ...EDITS.map((edit) => [edit, valuesOf([...modelSteps(edit, chamfer), item], kind)])]),
    }])) };
    console.log(id, JSON.stringify(out.cases[id].unnamed.results));
  }
  if (process.argv[2]) await writeFile(process.argv[2], `${JSON.stringify(out)}\n`);
}
