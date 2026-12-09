// Hole centre snap (hole-centre-snap.js): which circle centres the geometry under the pointer offers, which marker a click or a drag
// takes, which flat face a centre places the hole on, and the exact centre on that face. Pure records, no kernel, no DOM.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  CENTRE_SNAP_RADIUS, centreOf, centresOfFace, circleEdges, edgeBoundsFace, faceForCentre, isCircleEdge, nearestCentre, nextShownCentres, snappedCentre, uniqueCentres,
} from '../src/hole-centre-snap.js';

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
