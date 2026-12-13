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

// ---- Nested copies (stage 2d, review): every way two faces of one body could carry the same names -------------------------------
// Each model below holds copies of copies: a pattern's instances inside a body that is then mirrored, patterned or copied again, a
// pattern of a Mirror's image, two patterns of one feature, instances merged with their neighbours. Besides `steps` and `pick` (on a
// copy, never the source), each gives `parts`: the boxes that an edit moves rigidly ({ label, box: [min, max] }, smallest first), so
// that the test can tell where each face and edge went: a point inside part `label` before the edit is carried by the move of the
// part of the same label after it; a part missing after the edit is gone (its items must then be refused).
const span = (x0, x1, y0, y1, z0, z1) => [[Math.min(x0, x1), Math.min(y0, y1), z0], [Math.max(x0, x1), Math.max(y0, y1), z1]];
const BOSS = { y: 3, width: 4, height: 3, length: 4 };
// The bosses of a Features pattern of a boss whose x runs from `x` (4 long), along X: instance k at x + spacing * k (suppressed keys
// left out). -> [{ k, x }]
const instancesAlong = (x, count, spacing, suppressed = []) => Array.from({ length: count }, (_, k) => ({ k, x: x + spacing * k })).filter(({ k }) => !suppressed.includes(`${k},0`));
const bossBox = (x, y = BOSS.y, z = 10) => span(x, x + BOSS.length, y, y + BOSS.width, z, z + BOSS.height);
const mirrorX = ([min, max], plane) => [[2 * plane - max[0], min[1], min[2]], [2 * plane - min[0], max[1], max[2]]];
const shiftY = ([min, max], dy) => [[min[0], min[1] + dy, min[2]], [max[0], max[1] + dy, max[2]]];
const topEdgeOf = (mesh, body, [min, max]) => edgeAt(mesh, body, [(min[0] + max[0]) / 2, min[1], max[2]]);
const topFaceOf = (mesh, body, [min, max]) => faceAt(mesh, body, '+z', [(min[0] + max[0]) / 2, (min[1] + max[1]) / 2, max[2]]);
const bossPattern = (id, objects, count, spacing, suppressed, extra = {}) => ({ id, type: 'pattern', kind: 'rectangular', objectType: 'features', objects, directions: [{ reference: { origin: 'X' }, count, spacing }], ...(suppressed.length ? { suppressed } : {}), ...extra });

// A Mirror of a patterned body (the review's case): a plate 80 x 10 x 10 (b1, x -40 to 40), a boss on it (b2, x 1 to 5) patterned along
// X (p1, Join), and the plate mirrored as a new body about x = `plane` (m1). In the image the source boss's top is `m1#1:b2:+n` and
// instance k's `m1#1:p1#k,0:b2:+n`. Picks on the image of the source boss.
export const mirrorOfPatterned = ({ count = 3, spacing = 10, suppressed = [], plane = -50 } = {}) => {
  const bosses = instancesAlong(1, count, spacing, suppressed);
  return {
    steps: [block('b1', -40, 0, 80, 10, 10), block('b2', 1, 3, 4, 4, 3, 'join', 10), bossPattern('p1', ['b2'], count, spacing, suppressed),
      { id: 'm1', type: 'mirror', objectType: 'bodies', objects: ['b1'], operation: 'new', plane: { kind: 'plane', ref: { frame: { axis: 'x', sign: 1, offset: plane } } } }],
    parts: [...bosses.map(({ k, x }) => ({ label: `boss${k}`, box: bossBox(x) })), ...bosses.map(({ k, x }) => ({ label: `image${k}`, box: mirrorX(bossBox(x), plane) })),
      { label: 'image', box: mirrorX(span(-40, 40, 0, 10, 0, 10), plane) }],
    copy: 'm1:mirror:b1',
    pick: (mesh) => ({ edge: topEdgeOf(mesh, 'm1:mirror:b1', mirrorX(bossBox(1), plane)), face: topFaceOf(mesh, 'm1:mirror:b1', mirrorX(bossBox(1), plane)) }),
  };
};
// A pattern of a Mirror's image (the review's one-level case): a plate (b1, x -80 to 80), a boss (b2, x 1 to 5), its Mirror about x =
// `plane` joined on (m1), and both patterned along X (p1 of b2 and m1): instance k holds `p1#k,0:b2:*` and `p1#k,0:m1#1:b2:*`. Moving
// the plane across the boss swaps the two bosses of every instance. Picks on instance 1's image boss.
export const patternOfMirrored = ({ count = 3, spacing = 20, suppressed = [], plane = 8 } = {}) => {
  const bosses = instancesAlong(1, count, spacing, suppressed);
  const image = (x) => mirrorX(bossBox(1), plane).map((point) => [point[0] + x - 1, point[1], point[2]]);
  return {
    steps: [block('b1', -80, 0, 160, 10, 10), block('b2', 1, 3, 4, 4, 3, 'join', 10),
      { id: 'm1', type: 'mirror', objectType: 'features', objects: ['b2'], plane: { kind: 'plane', ref: { frame: { axis: 'x', sign: 1, offset: plane } } } },
      bossPattern('p1', ['b2', 'm1'], count, spacing, suppressed)],
    parts: [...bosses.map(({ k, x }) => ({ label: `boss${k}`, box: bossBox(x) })), ...bosses.map(({ k, x }) => ({ label: `image${k}`, box: image(x) }))],
    copy: 'b1',
    pick: (mesh) => ({ edge: topEdgeOf(mesh, 'b1', image(1 + spacing)), face: topFaceOf(mesh, 'b1', image(1 + spacing)) }),
  };
};
// A pattern of a mirrored body: a plate (b1, x 0 to 20) with a boss (b2, x 1 to 5), mirrored about x = `plane` and joined (m1: the
// body holds `b2:*` and `m1#1:b2:*`), then patterned as a body along Y (p2). The copy holds `p2#j,0:b2:*` and `p2#j,0:m1#1:b2:*`. Picks
// on copy 1's image boss.
export const patternOfMirrorJoined = ({ count = 3, spacing = 20, suppressed = [], plane = 0 } = {}) => {
  const copies = Array.from({ length: count }, (_, j) => j).filter((j) => !suppressed.includes(`${j},0`));
  const image = mirrorX(bossBox(1), plane);
  return {
    steps: [block('b1', 0, 0, 20, 10, 10), block('b2', 1, 3, 4, 4, 3, 'join', 10),
      { id: 'm1', type: 'mirror', objectType: 'bodies', objects: ['b1'], operation: 'join', plane: { kind: 'plane', ref: { frame: { axis: 'x', sign: 1, offset: plane } } } },
      { id: 'p2', type: 'pattern', kind: 'rectangular', objectType: 'bodies', objects: ['b1'], directions: [{ reference: { origin: 'Y' }, count, spacing }], ...(suppressed.length ? { suppressed } : {}) }],
    parts: [...copies.flatMap((j) => [{ label: `boss${j}`, box: shiftY(bossBox(1), spacing * j) }, { label: `image${j}`, box: shiftY(image, spacing * j) }]),
      ...copies.map((j) => ({ label: `plate${j}`, box: shiftY(span(Math.min(0, 2 * plane - 20), Math.max(20, 2 * plane), 0, 10, 0, 10), spacing * j) }))],
    copy: 'p2:1,0:b1',
    pick: (mesh) => ({ edge: topEdgeOf(mesh, 'p2:1,0:b1', shiftY(image, spacing)), face: topFaceOf(mesh, 'p2:1,0:b1', shiftY(image, spacing)) }),
  };
};
// A pattern whose source holds a body and its copy: a plate (b1, x 0 to 20) with a boss (b2, x 1 to 5), copied by a Move (f3, `shift`
// along X) and joined back by a bar under both (j1): the body holds `b2:*` and `f3:copy#b2:*`. Then patterned as a body along Y (p2): a
// copy holds `p2#j,0:b2:*` and `p2#j,0:f3:copy#b2:*`. Picks on copy 1's copied boss.
export const patternOfBodyAndCopy = ({ count = 3, spacing = 20, suppressed = [], shift = 22 } = {}) => {
  const copies = Array.from({ length: count }, (_, j) => j).filter((j) => !suppressed.includes(`${j},0`));
  const moved = bossBox(1 + shift);
  const reach = [Math.min(0, shift), Math.max(20, shift + 20)];
  return {
    steps: [block('b1', 0, 0, 20, 10, 10), block('b2', 1, 3, 4, 4, 3, 'join', 10),
      { id: 'f3', type: 'move', bodies: ['b1'], t: [shift, 0, 0], r: [0, 0, 0], pivot: [0, 0, 0], copy: true },
      block('j1', reach[0] + 5, 0, reach[1] - reach[0] - 10, 10, 2, 'join', -2),
      { id: 'p2', type: 'pattern', kind: 'rectangular', objectType: 'bodies', objects: ['b1'], directions: [{ reference: { origin: 'Y' }, count, spacing }], ...(suppressed.length ? { suppressed } : {}) }],
    parts: [...copies.flatMap((j) => [{ label: `boss${j}`, box: shiftY(bossBox(1), spacing * j) }, { label: `copy${j}`, box: shiftY(moved, spacing * j) }]),
      ...copies.map((j) => ({ label: `plate${j}`, box: shiftY(span(reach[0], reach[1], 0, 10, -2, 10), spacing * j) }))],
    copy: 'p2:1,0:b1',
    pick: (mesh) => ({ edge: topEdgeOf(mesh, 'p2:1,0:b1', shiftY(moved, spacing)), face: topFaceOf(mesh, 'p2:1,0:b1', shiftY(moved, spacing)) }),
  };
};
// Move with Create Copy of a patterned body: the plate and boss of mirrorOfPatterned patterned along X (p1), and the plate copied 20
// along Y (f5): the copy holds `f5:copy#b2:*` (as version 22 names a copy) and `f5:copy#p1#k,0:b2:*`. Picks on the copy's instance 1.
export const copyOfPatterned = ({ count = 3, spacing = 10, suppressed = [] } = {}) => {
  const bosses = instancesAlong(1, count, spacing, suppressed);
  return {
    steps: [block('b1', -40, 0, 80, 10, 10), block('b2', 1, 3, 4, 4, 3, 'join', 10), bossPattern('p1', ['b2'], count, spacing, suppressed),
      { id: 'f5', type: 'move', bodies: ['b1'], t: [0, 20, 0], r: [0, 0, 0], pivot: [0, 0, 0], copy: true }],
    parts: [...bosses.map(({ k, x }) => ({ label: `boss${k}`, box: bossBox(x) })), ...bosses.map(({ k, x }) => ({ label: `copy${k}`, box: shiftY(bossBox(x), 20) }))],
    copy: 'f5:copy:b1',
    pick: (mesh) => ({ edge: topEdgeOf(mesh, 'f5:copy:b1', shiftY(bossBox(1 + spacing), 20)), face: topFaceOf(mesh, 'f5:copy:b1', shiftY(bossBox(1 + spacing), 20)) }),
  };
};
// A pattern of a patterned body: the plate and boss of mirrorOfPatterned patterned along X (p1), and the plate patterned as a body
// along Y (p2): a copy holds `p2#1,0:b2:*` and `p2#1,0:p1#k,0:b2:*`. Picks on copy 1's source boss.
export const patternOfPatterned = ({ count = 3, spacing = 10, suppressed = [] } = {}) => {
  const bosses = instancesAlong(1, count, spacing, suppressed);
  return {
    steps: [block('b1', -40, 0, 80, 10, 10), block('b2', 1, 3, 4, 4, 3, 'join', 10), bossPattern('p1', ['b2'], count, spacing, suppressed),
      { id: 'p2', type: 'pattern', kind: 'rectangular', objectType: 'bodies', objects: ['b1'], directions: [{ reference: { origin: 'Y' }, count: 2, spacing: 20 }] }],
    parts: [...bosses.map(({ k, x }) => ({ label: `boss${k}`, box: bossBox(x) })), ...bosses.map(({ k, x }) => ({ label: `copy${k}`, box: shiftY(bossBox(x), 20) }))],
    copy: 'p2:1,0:b1',
    pick: (mesh) => ({ edge: topEdgeOf(mesh, 'p2:1,0:b1', shiftY(bossBox(1), 20)), face: topFaceOf(mesh, 'p2:1,0:b1', shiftY(bossBox(1), 20)) }),
  };
};
// Two patterns of one feature: a plate (b1, x -40 to 40, y 0 to 30), a boss (b2, x 1 to 5, y 3 to 7) patterned along X (p1) and again
// along Y (p2, Combined or one Boolean each): `p1#k,0:b2:*` and `p2#0,j:b2:*` (a Combined result's names are all of the names version
// 22 did not give). Picks on p1's instance 1.
export const twoPatterns = ({ count = 3, spacing = 10, suppressed = [], booleans = 'combined', across = 15 } = {}) => {
  const bosses = instancesAlong(1, count, spacing, suppressed);
  return {
    steps: [block('b1', -40, 0, 80, 30, 10), block('b2', 1, 3, 4, 4, 3, 'join', 10), bossPattern('p1', ['b2'], count, spacing, suppressed),
      { id: 'p2', type: 'pattern', kind: 'rectangular', objectType: 'features', objects: ['b2'], ...(booleans ? { booleans } : {}), directions: [{ reference: { origin: 'Y' }, count: 2, spacing: across }] }],
    parts: [...bosses.map(({ k, x }) => ({ label: `boss${k}`, box: bossBox(x) })), { label: 'across', box: bossBox(1, BOSS.y + across) }],
    copy: 'b1',
    pick: (mesh) => ({ edge: topEdgeOf(mesh, 'b1', bossBox(1 + spacing)), face: topFaceOf(mesh, 'b1', bossBox(1 + spacing)) }),
  };
};
// Instances merged with their neighbours: the plate and boss of mirrorOfPatterned patterned along X 3 apart (p1): the bosses (4 long)
// overlap, so the pattern's tops, fronts and backs merge into one face each, carrying every instance's names. Picks on the merged
// top's edge over instance 2's right side, and the merged top.
export const mergedInstances = ({ count = 3, spacing = 3, suppressed = [] } = {}) => {
  const bosses = instancesAlong(1, count, spacing, suppressed);
  const last = bossBox(1 + spacing * (count - 1));
  return {
    steps: [block('b1', -40, 0, 80, 10, 10), block('b2', 1, 3, 4, 4, 3, 'join', 10), bossPattern('p1', ['b2'], count, spacing, suppressed)],
    parts: bosses.map(({ k, x }) => ({ label: `boss${k}`, box: bossBox(x) })),
    copy: 'b1',
    pick: (mesh) => ({ edge: edgeAt(mesh, 'b1', [last[1][0], 5, 13]), face: faceAt(mesh, 'b1', '+z', mesh.faces.find((face) => face.body === 'b1' && face.normal === '+z' && face.center[2] > 12).center) }),
  };
};
