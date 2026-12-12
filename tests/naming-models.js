// Models for the topology naming tests (tests/pick-names.test.js, tests/stored-view.test.js): blocks of one box, cut apart, one pushed
// (every name of a face-edited body is this version's alone) and joined together again, where a name stored against all of the
// names and the names the release (the version before the face edits) gives differ. The kernel must be initialized by the caller.
import assert from 'node:assert/strict';
import { evaluateDocument } from '../src/kernel.js';
import { resolveFeatures } from '../src/document.js';
import { exactFaceReference } from '../src/face-reference.js';
import { canonicalPlane, frameOf } from '../src/frames.js';

const XY = { origin: 'XY' };
export const run = (features) => evaluateDocument(resolveFeatures(features));
// Press Pull of one flat face, as the interface picks it (tests/face-edit-naming.test.js pressPull).
export function pressPull(id, face, mesh, distance) {
  const pieces = mesh.faces.filter((item) => item.body === face.body && item.index === face.index);
  const min = [0, 1, 2].map((axis) => Math.min(...pieces.map((item) => item.bounds.min[axis])));
  const max = [0, 1, 2].map((axis) => Math.max(...pieces.map((item) => item.bounds.max[axis])));
  const { normal, origin } = frameOf(face.plane);
  const centre = min.map((value, axis) => (value + max[axis]) / 2);
  const lift = normal.reduce((sum, component, axis) => sum + component * (centre[axis] - origin[axis]), 0);
  const pivot = centre.map((value, axis) => Math.round((value - normal[axis] * lift) * 1e4) / 1e4);
  const plane = face.plane.axis ? canonicalPlane({ ...face.plane, offset: Math.round(face.plane.offset * 1e4) / 1e4 }) : face.plane;
  return { id, type: 'face', body: face.body, plane, pivot, faceRef: exactFaceReference({ ...face, bounds: { min, max } }, { named: true }), distance, tilt: [0, 0] };
}
// The top face of the block over x (a point of x inside it), above z 5.
export const topOver = (mesh, x) => {
  const found = mesh.faces.filter((face) => face.normal === '+z' && face.center[2] > 5 && face.bounds.min[0] < x && face.bounds.max[0] > x);
  assert.equal(found.length, 1, `one top over x ${x}`);
  return found[0];
};
const cutAt = (id, u, length) => ({ id, type: 'box', operation: 'cut', placement: { frame: { axis: 'z', sign: 1, offset: -1 } }, u, v: -1, length, width: 12, height: 12 });

// Three blocks: a box `length` x 10 x 10 (f1) cut through at x 6 to 7 (f2) and x 13 to 14 (f3): A (x 0 to 6), B (x 7 to 13) and C
// (x 14 to `length`), each carrying `f1:+n` and `f1:-v`. B's top pushed up 5 (f4); a box joined under all three (f5, x 2 to 18) makes
// them one body. B's top-front edge is, as the names are, the second of three edges of `f1:+n` and `f1:-v`; the release names A's and
// C's alone so.
export const threeBlocks = ({ length = 20 } = {}) => {
  const steps = [{ id: 'f1', type: 'box', operation: 'new', placement: XY, u: 0, v: 0, length, width: 10, height: 10 }, cutAt('f2', 6, 1), cutAt('f3', 13, 1)];
  const cut = run(steps);
  steps.push(pressPull('f4', topOver(cut, 10), cut, 5));
  steps.push({ id: 'f5', type: 'box', operation: 'join', placement: { frame: { axis: 'z', sign: 1, offset: -2 } }, u: 2, v: 2, length: 16, width: 6, height: 2 });
  return steps;
};

// A later join: a box 20 x 10 x 10 (f1) cut through by a slot from x 9 to 11 (f2): A (x 0 to 9, body f1) and B (x 11 to 20, body f1.2).
// A's top pushed up 5 (f3). A box joined under A alone (f4, x 2 to `reach`): A and B stay apart until `reach` passes x 11, when they
// become one body (id f1). A's faces carry this version's names alone; B's are the release's.
export const laterJoin = ({ reach = 7 } = {}) => {
  const steps = [{ id: 'f1', type: 'box', operation: 'new', placement: XY, u: 0, v: 0, length: 20, width: 10, height: 10 }, cutAt('f2', 9, 2)];
  const cut = run(steps);
  steps.push(pressPull('f3', topOver(cut, 4), cut, 5));
  steps.push({ id: 'f4', type: 'box', operation: 'join', placement: { frame: { axis: 'z', sign: 1, offset: -2 } }, u: 2, v: 2, length: reach - 2, width: 6, height: 2 });
  return steps;
};

// ---- Patterns and Mirror (stage 2d) -----------------------------------------------------------------------------------------------
// Each model is a list of steps and the id of the copy picks are made on (`copy`: a body id; for a Features pattern or a Mirror of a
// feature, the source body the instance went into) with `pick`, which finds on a mesh the edge a Fillet rounds and the face a sketch is
// placed on, both on a copy, never on the source. Options are the upstream edits: the instance count, the spacing (or the angle, or the
// mirror plane's place), the source resized, an upstream step inserted (a hole through the source body away from the picks).
const block = (id, u, v, length, width, height, operation = 'new', offset = 0) => ({ id, type: 'box', operation, placement: offset ? { frame: { axis: 'z', sign: 1, offset } } : XY, u, v, length, width, height });
const hole = (id, u, v) => ({ id, type: 'cylinder', operation: 'cut', placement: { frame: { axis: 'z', sign: 1, offset: -1 } }, u, v, diameter: 2, height: 20 });
const near = (p, q) => p.every((value, axis) => Math.abs(value - q[axis]) < 1e-6);
const one = (list, what) => { assert.equal(list.length, 1, `one ${what}`); return list[0]; };
const edgeAt = (mesh, body, m) => one(mesh.edges.filter((edge) => edge.body === body && near(edge.m, m)), `edge of ${body} at ${m}`);
const faceAt = (mesh, body, normal, center) => one(mesh.faces.filter((face) => face.body === body && face.normal === normal && near(face.center, center)), `face of ${body} at ${center}`);
// A Rectangular pattern of a body: a box 20 x 10 x 10 (b1) three times along X 30 apart. Picks on instance 1 (p1:1,0:b1): its top-front
// edge and its top.
export const rectangularBodies = ({ count = 3, spacing = 30, length = 20, insert = false } = {}) => ({
  steps: [block('b1', 0, 0, length, 10, 10), ...(insert ? [hole('h1', 5, 5)] : []),
    { id: 'p1', type: 'pattern', kind: 'rectangular', objectType: 'bodies', objects: ['b1'], directions: [{ reference: { origin: 'X' }, count, spacing }] }],
  copy: 'p1:1,0:b1',
  pick: (mesh) => ({ edge: edgeAt(mesh, 'p1:1,0:b1', [spacing + length / 2, 0, 10]), face: mesh.faces.find((face) => face.body === 'p1:1,0:b1' && face.normal === '+z') }),
});
// A Features pattern fused into its body: a block 60 x 10 x 10 (b1), a boss 4 x 4 x 3 joined on its top (b2, x 1 to 5), patterned along
// X three times 10 apart. Picks on instance 1's boss (x 11 to 15): its top-front edge and its top.
export const featuresJoined = ({ count = 3, spacing = 10, length = 4, insert = false } = {}) => ({
  steps: [block('b1', 0, 0, 60, 10, 10), ...(insert ? [hole('h1', 55, 5)] : []), block('b2', 1, 3, length, 4, 3, 'join', 10),
    { id: 'p1', type: 'pattern', kind: 'rectangular', objectType: 'features', objects: ['b2'], directions: [{ reference: { origin: 'X' }, count, spacing }] }],
  copy: 'b1',
  pick: (mesh) => ({ edge: edgeAt(mesh, 'b1', [1 + spacing + length / 2, 3, 13]), face: faceAt(mesh, 'b1', '+z', [1 + spacing + length / 2, 5, 13]) }),
});
// A Circular pattern of a body: a box 10 x 10 x 10 (b1, x 20 to 30, y -5 to 5) four times about Z. Picks on instance 1 (p1:1:b1, turned
// a quarter: x -5 to 5, y 20 to 30): its top edge nearest the axis and its top.
export const circularBodies = ({ count = 4, angle = 360, height = 10, insert = false } = {}) => ({
  steps: [block('b1', 20, -5, 10, 10, height), ...(insert ? [hole('h1', 25, 0)] : []),
    { id: 'p1', type: 'pattern', kind: 'circular', objectType: 'bodies', objects: ['b1'], axis: { origin: 'Z' }, count, angle }],
  copy: 'p1:1:b1',
  pick: (mesh) => {
    const turn = (Math.abs(angle) === 360 ? angle / count : angle / (count - 1)) * Math.PI / 180;
    const m = [20 * Math.cos(turn), 20 * Math.sin(turn), height];
    return { edge: one(mesh.edges.filter((edge) => edge.body === 'p1:1:b1' && Math.hypot(edge.m[0] - m[0], edge.m[1] - m[1], edge.m[2] - m[2]) < 1e-6), 'turned edge'), face: mesh.faces.find((face) => face.body === 'p1:1:b1' && face.normal === '+z') };
  },
});
// A Combined Features pattern of a pocket: a block 60 x 10 x 10 (b1), a pocket 4 x 4, 4 deep cut into its top (b2, x 2 to 6), patterned
// along X three times 10 apart with one Boolean (`booleans: 'combined'`). Picks on instance 1's pocket (x 12 to 16): its floor's front
// edge (a concave edge) and its floor.
export const combinedPockets = ({ count = 3, spacing = 10, length = 4, insert = false } = {}) => ({
  steps: [block('b1', 0, 0, 60, 10, 10), ...(insert ? [hole('h1', 55, 5)] : []), block('b2', 2, 3, length, 4, 5, 'cut', 6),
    { id: 'p1', type: 'pattern', kind: 'rectangular', objectType: 'features', booleans: 'combined', objects: ['b2'], directions: [{ reference: { origin: 'X' }, count, spacing }] }],
  copy: 'b1',
  pick: (mesh) => ({ edge: edgeAt(mesh, 'b1', [2 + spacing + length / 2, 3, 6]), face: faceAt(mesh, 'b1', '+z', [2 + spacing + length / 2, 5, 6]) }),
});
// A Mirror of a body as a new body: a box 10 x 10 x 10 (b1, x 5 to 15) mirrored about the plane x = `offset`. Picks on the image
// (m1:mirror:b1): its top-front edge and its top.
export const mirroredBody = ({ offset = 0, length = 10, insert = false } = {}) => ({
  steps: [block('b1', 5, 0, length, 10, 10), ...(insert ? [hole('h1', 7, 5)] : []),
    { id: 'm1', type: 'mirror', objectType: 'bodies', objects: ['b1'], operation: 'new', plane: { kind: 'plane', ref: offset ? { frame: { axis: 'x', sign: 1, offset } } : { origin: 'YZ' } } }],
  copy: 'm1:mirror:b1',
  pick: (mesh) => ({ edge: edgeAt(mesh, 'm1:mirror:b1', [2 * offset - 5 - length / 2, 0, 10]), face: mesh.faces.find((face) => face.body === 'm1:mirror:b1' && face.normal === '+z') }),
});
// A Mirror of a feature: a block 40 x 10 x 10 (b1), a boss 4 x 4 x 3 joined on its top (b2, x 2 to 6), mirrored about the plane
// x = `offset` (its image joins b1). Picks on the image's boss: its top-front edge and its top.
export const mirroredFeature = ({ offset = 20, length = 4, insert = false } = {}) => ({
  steps: [block('b1', 0, 0, 40, 10, 10), ...(insert ? [hole('h1', 20, 5)] : []), block('b2', 2, 3, length, 4, 3, 'join', 10),
    { id: 'm1', type: 'mirror', objectType: 'features', objects: ['b2'], plane: { kind: 'plane', ref: { frame: { axis: 'x', sign: 1, offset } } } }],
  copy: 'b1',
  pick: (mesh) => ({ edge: edgeAt(mesh, 'b1', [2 * offset - 2 - length / 2, 3, 13]), face: faceAt(mesh, 'b1', '+z', [2 * offset - 2 - length / 2, 5, 13]) }),
});
