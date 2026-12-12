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
