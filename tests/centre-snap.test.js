// Centre snap (centre-snap.js): which circle centres the geometry under the pointer offers, which marker a click or a drag takes,
// which flat face a centre places a hole on and the exact centre on that face; for the primitives, the anchor a click takes (a circle
// centre or the support face's centre) and the circle centres a move drag snaps to. Pure records, no kernel, no DOM.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  CENTRE_SNAP_RADIUS, anchorSnap, centreOf, centreOnPlane, centresOfFace, circleEdges, concentricCentres, edgeBoundsFace, faceForCentre, isCircleEdge, nearestCentre,
  nextShownCentres, offeredCentres, snapDraggedToTargets, snappedCentre, uniqueCentres,
} from '../src/centre-snap.js';
import { CENTER_SNAP_PX, footprintCentre } from '../src/face-center.js';
import { planePoint } from '../src/frames.js';

// A Ø30 cylinder at (3, −4), 20 tall on XY, as the kernel reports it: faces 0 wall, 1 bottom, 2 top; edges 0 top rim, 1 seam,
// 2 bottom rim. `faces` is the kernel's adjacency (roundable edges carry it); `adjacency: false` leaves it out.
function cylinderMesh({ adjacency = true } = {}) {
  const rim = (index, z, faces) => ({
    key: `c1|rim${index}`, body: 'c1', index, n: 3, a: [18, -4, z], m: [-12, -4, z], b: [18, -4, z], points: [], sa: true,
    circle: { center: [3, -4, z], axis: [0, 0, 1], radius: 15 }, ...(adjacency ? { faces } : {}),
  });
  return {
    faces: [
      { body: 'c1', index: 0, center: [3, 11, 10], plane: null, axis: { kind: 'cylinder', point: [3, -4, 0], dir: [0, 0, 1] } },
      { body: 'c1', index: 1, center: [3, -4, 0], plane: { axis: 'z', sign: -1, offset: 0 } },
      { body: 'c1', index: 2, center: [3, -4, 20], plane: { axis: 'z', sign: 1, offset: 20 } },
    ],
    selectionEdges: [
      rim(0, 20, [0, 2]),
      { key: 'c1|seam', body: 'c1', index: 1, n: 3, a: [18, -4, 0], m: [18, -4, 10], b: [18, -4, 20], points: [], sa: true, line: true },
      rim(2, 0, [0, 1]),
    ],
  };
}
// An orthographic view looking down −Z: x to the right, y up, 10 px per mm, the origin at (500, 400).
const project = ([x, y]) => ({ x: 500 + x * 10, y: 400 - y * 10, visible: true });
const top = (mesh) => mesh.faces[2];

test('circle edges become centres carrying the Move centre reference', () => {
  const mesh = cylinderMesh();
  assert.deepEqual(circleEdges(mesh).map((edge) => edge.index), [0, 2]);
  assert.equal(isCircleEdge(mesh.selectionEdges[1]), false, 'a straight seam has no centre');
  assert.equal(isCircleEdge({ ...mesh.selectionEdges[0], index: undefined }), false, 'an edge that cannot be referenced offers none');
  const centre = centreOf(mesh.selectionEdges[0]);
  assert.deepEqual(centre.point, [3, -4, 20]);
  assert.equal(centre.key, 'c1|0');
  assert.deepEqual(centre.ref, { kind: 'center', body: 'c1', edge: 0, n: 3, at: [3, -4, 20] });
  // Two circles about one centre (a counterbore) offer it once.
  assert.equal(uniqueCentres([centre, { ...centre, key: 'c1|9' }, centreOf(mesh.selectionEdges[2])]).length, 2);
});

test('faces offer the centres of the circles that bound them: by adjacency, else by geometry', () => {
  for (const adjacency of [true, false]) {
    const mesh = cylinderMesh({ adjacency });
    assert.deepEqual(centresOfFace(mesh, top(mesh)).map((centre) => centre.point), [[3, -4, 20]], `top face (adjacency ${adjacency})`);
    assert.deepEqual(centresOfFace(mesh, mesh.faces[1]).map((centre) => centre.point), [[3, -4, 0]], `bottom face (adjacency ${adjacency})`);
    // The wall offers both rims: the hole may go on either cap.
    assert.deepEqual(centresOfFace(mesh, mesh.faces[0]).map((centre) => centre.point), [[3, -4, 20], [3, -4, 0]], `wall (adjacency ${adjacency})`);
  }
  const mesh = cylinderMesh({ adjacency: false });
  // Another body's face, a mesh face, a face with no circle and a parallel plane at another height offer nothing.
  assert.equal(edgeBoundsFace(mesh.selectionEdges[0], { ...top(mesh), body: 'other' }), false);
  assert.equal(edgeBoundsFace(mesh.selectionEdges[0], { ...top(mesh), kind: 'mesh' }), false);
  assert.equal(edgeBoundsFace(mesh.selectionEdges[0], { ...top(mesh), plane: { axis: 'z', sign: 1, offset: 19 } }), false);
  assert.deepEqual(centresOfFace(mesh, null), []);
  // A wall off the circle's axis does not hold it.
  assert.equal(edgeBoundsFace(mesh.selectionEdges[0], { ...mesh.faces[0], axis: { kind: 'cylinder', point: [4, -4, 0], dir: [0, 0, 1] } }), false);
});

test('markers stay while the pointer travels to a centre, and the nearest one within the radius is taken', () => {
  const mesh = cylinderMesh();
  const rim = centreOf(mesh.selectionEdges[0]);
  // Hovering the rim shows its centre; moving over empty space keeps it shown.
  let shown = nextShownCentres([], [rim], { x: 650, y: 440 }, project);
  assert.deepEqual(shown.map((centre) => centre.key), ['c1|0']);
  shown = nextShownCentres(shown, [], { x: 540, y: 440 }, project);
  assert.deepEqual(shown.map((centre) => centre.key), ['c1|0']);
  // Another circle's offer replaces the markers, except the one right under the pointer.
  const bottom = centreOf(mesh.selectionEdges[2]);
  const far = { ...bottom, key: 'c2|0', point: [40, 40, 0] };
  assert.deepEqual(nextShownCentres(shown, [far], { x: 900, y: 0 }, project).map((centre) => centre.key), ['c2|0']);
  assert.deepEqual(nextShownCentres(shown, [far], { x: 532, y: 441 }, project).map((centre) => centre.key), ['c2|0', 'c1|0']);
  // The marker at (530, 440) on screen: taken within the snap radius, not beyond it.
  assert.equal(nearestCentre(shown, { x: 530 + CENTRE_SNAP_RADIUS - 0.5, y: 440 }, project)?.centre.key, 'c1|0');
  assert.equal(nearestCentre(shown, { x: 530 + CENTRE_SNAP_RADIUS + 0.5, y: 440 }, project), null);
  // The nearer of two markers wins; a marker off screen is never taken.
  const pair = [{ ...rim, key: 'a', point: [3, -4, 20] }, { ...rim, key: 'b', point: [3.5, -4, 20] }];
  assert.equal(nearestCentre(pair, { x: 534, y: 440 }, project).centre.key, 'b');
  assert.equal(nearestCentre(pair, { x: 534, y: 440 }, () => ({ x: 534, y: 440, visible: false })), null);
});

test('a centre places the hole on the flat face its circle bounds, exactly at the circle centre', () => {
  for (const adjacency of [true, false]) {
    const mesh = cylinderMesh({ adjacency });
    const rim = centreOf(mesh.selectionEdges[0]);
    assert.equal(faceForCentre(mesh, rim), top(mesh), 'the top rim bounds the top face');
    assert.equal(faceForCentre(mesh, centreOf(mesh.selectionEdges[2])), mesh.faces[1], 'the bottom rim bounds the bottom face');
    // The face under the pointer is taken when it holds the circle; a face that does not is not.
    assert.equal(faceForCentre(mesh, rim, top(mesh)), top(mesh));
    assert.equal(faceForCentre(mesh, rim, mesh.faces[1]), top(mesh));
  }
  const arc = { body: 'c1', index: 5, n: 6, circle: { center: [0, 0, 7], axis: [1, 0, 0], radius: 2 }, a: [0, 2, 7], m: [0, 0, 9], b: [0, -2, 7], points: [] };
  assert.equal(faceForCentre(cylinderMesh(), centreOf(arc)), null, 'a circle that bounds no flat face places nothing by itself');
  // On a chosen face the centre is projected along its normal: the bottom rim's centre on the top face is on the axis at z = 20.
  const bottom = centreOf(cylinderMesh().selectionEdges[2]);
  assert.deepEqual(snappedCentre(bottom, { origin: [0, 0, 20], normal: [0, 0, 1] }), [3, -4, 20]);
  const tilted = snappedCentre({ point: [1, 2, 3] }, { origin: [0, 0, 0], normal: [0, Math.SQRT1_2, Math.SQRT1_2] });
  assert.ok(Math.abs(tilted[1] + tilted[2] - 0) < 1e-12 && Math.abs(tilted[0] - 1) < 1e-12, `${tilted}`);
});

test('the edge under the pointer offers its own centre, otherwise the face under it offers its circles', () => {
  const mesh = cylinderMesh();
  assert.deepEqual(offeredCentres(mesh, mesh.selectionEdges[2], top(mesh)).map((centre) => centre.key), ['c1|2'], 'an edge wins over the face');
  assert.deepEqual(offeredCentres(mesh, null, top(mesh)).map((centre) => centre.key), ['c1|0']);
  assert.deepEqual(offeredCentres(mesh, mesh.selectionEdges[1], null), [], 'a straight edge offers nothing');
  assert.deepEqual(offeredCentres(mesh, null, null), []);
});

test('a circle centre lands on a support plane along the plane normal, in its own (u, v)', () => {
  const bottom = centreOf(cylinderMesh().selectionEdges[2]);
  // The bottom rim (z = 0) on a face 20 up: the same axis.
  assert.deepEqual(centreOnPlane(bottom, { axis: 'z', sign: 1, offset: 20 }), [3, -4]);
  // Any plane: the plane point at (u, v) is the circle centre moved along the normal only.
  for (const plane of ['XY', 'XZ', 'YZ', { axis: 'x', sign: -1, offset: 7 }, { axis: 'y', sign: 1, offset: -2 }]) {
    const [u, v] = centreOnPlane({ point: [3.25, -4.5, 6.125] }, plane);
    const back = planePoint(plane, u, v, 0);
    const off = back.map((value, axis) => value - [3.25, -4.5, 6.125][axis]);
    const moved = off.filter((value) => Math.abs(value) > 1e-9).length;
    assert.ok(moved <= 1, `${JSON.stringify(plane)}: only the normal coordinate differs (${off})`);
  }
  // Rounded like face-center.js so a typed value reads back exactly.
  assert.deepEqual(centreOnPlane({ point: [33.3 + 1e-12, 21.7 - 1e-12, 0] }, 'XY'), [33.3, 21.7]);
});

test('the first click of a primitive takes the nearer of a circle marker and the face centre, never with Alt', () => {
  const mesh = cylinderMesh();
  const plane = { axis: 'z', sign: 1, offset: 30 };
  // A hole whose rim is at (3, −4) shows at (530, 440); the face centre at (10, 0) shows at (600, 400).
  const centres = [centreOf(mesh.selectionEdges[2])];
  const faceCentre = { world: [10, 0, 30], uv: [10, 0] };
  const at = (pointer, extra = {}) => anchorSnap({ pointer, plane, centres, faceCentre, project, ...extra });
  const circle = at({ x: 533, y: 442 });
  assert.equal(circle.kind, 'circle');
  assert.deepEqual(circle.uv, [3, -4], 'exactly on the circle axis, on the support plane');
  assert.equal(circle.centre.key, 'c1|2');
  assert.equal(at({ x: 530 + CENTRE_SNAP_RADIUS + 1, y: 440 }), null, 'beyond the marker radius and far from the face centre');
  const face = at({ x: 600 + CENTER_SNAP_PX - 1, y: 400 });
  assert.equal(face.kind, 'face');
  assert.deepEqual(face.uv, [10, 0]);
  assert.equal(at({ x: 533, y: 442 }, { free: true }), null, 'Alt places freely');
  // Both in range: the nearer wins, either way round.
  const close = { world: [3.8, -4, 30], uv: [3.8, -4] };
  assert.equal(anchorSnap({ pointer: { x: 532, y: 440 }, plane, centres, faceCentre: close, project }).kind, 'circle');
  assert.equal(anchorSnap({ pointer: { x: 537, y: 440 }, plane, centres, faceCentre: close, project }).kind, 'face');
  // No markers and no face centre: nothing to snap to.
  assert.equal(anchorSnap({ pointer: { x: 530, y: 440 }, plane, project }), null);
});

test('a move drag snaps the footprint centre to circle centres about the plane normal', () => {
  const mesh = cylinderMesh();
  // A cross hole (its axis along x) is not about the XY normal: it offers no drag target.
  mesh.selectionEdges.push({ key: 'c1|cross', body: 'c1', index: 7, n: 3, a: [0, 2, 7], m: [0, 0, 9], b: [0, -2, 7], points: [], circle: { center: [0, 0, 7], axis: [1, 0, 0], radius: 2 } });
  const plane = 'XY';
  const concentric = concentricCentres(mesh, plane);
  assert.deepEqual(concentric.map((centre) => centre.point), [[3, -4, 20], [3, -4, 0]], 'both rims, not the cross hole');
  const targets = [
    ...concentricCentres({ selectionEdges: mesh.selectionEdges.slice(2) }, plane).map((centre) => ({ uv: centreOnPlane(centre, plane), centre })),
    { uv: [10, 0], pixels: CENTER_SNAP_PX, face: true },
  ];
  const start = { id: 'c', type: 'cylinder', operation: 'new', placement: { origin: 'XY' }, u: 0, v: 0, diameter: 8, height: 5 };
  const near = { ...start, u: 3.4, v: -3.7 };
  const snapped = snapDraggedToTargets(near, start, plane, targets, project);
  assert.equal(snapped.snapped, true);
  assert.deepEqual([snapped.feature.u, snapped.feature.v], [3, -4]);
  assert.equal(snapped.target.centre.key, 'c1|2');
  // The face centre keeps its own, wider radius; the nearer target wins.
  assert.equal(snapDraggedToTargets({ ...start, u: 10.9, v: 0 }, start, plane, targets, project).target.face, true);
  assert.equal(snapDraggedToTargets({ ...start, u: 3.85, v: -4 }, start, plane, targets, project).snapped, false, '8.5 px from the circle centre');
  // Alt, a pure lift and no targets never snap.
  assert.equal(snapDraggedToTargets(near, start, plane, targets, project, { free: true }).snapped, false);
  const lifted = { ...near, lift: 3 };
  assert.deepEqual(snapDraggedToTargets(lifted, near, plane, targets, project), { feature: lifted, snapped: false });
  assert.equal(snapDraggedToTargets(near, start, plane, [], project).snapped, false);
  // A box snaps by the middle of its footprint.
  const box = { ...start, type: 'box', length: 10, width: 6, u: -1.6, v: -7.2 };
  const slab = snapDraggedToTargets(box, { ...box, u: 0 }, plane, targets, project);
  assert.deepEqual(footprintCentre(slab.feature), [3, -4]);
});
