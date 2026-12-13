import assert from 'node:assert/strict';
import { test } from 'node:test';
import { frameOf, planeFromNormal, planePoint } from '../src/frames.js';
import { coplanar, profileBehindFace, rayPlaneDepth } from '../src/profile-face-depth.js';

// A face Extrude's plain click on a profile over a flat face takes the face when the profile lies on it or behind it
// (src/profile-face-depth.js, extrude-ui.js extrudeFaceFirst). These rays and planes stand in for the viewport's.
const sub = (a, b) => a.map((c, i) => c - b[i]);
const add = (a, b, s = 1) => a.map((c, i) => c + b[i] * s);
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (v) => v.map((c) => c / Math.hypot(...v));
// The pointer's ray at `target`, seen from `angle` degrees off the face's normal, `distance` away. A perspective ray starts at the
// eye; an orthographic one at the back of the clip volume, `far` behind the eye (projection-camera.js castRay).
function rayAt(plane, target, { angle, distance = 2000, projection = 'perspective', far = 10000 }) {
  const { normal, right } = frameOf(plane);
  const radians = angle * Math.PI / 180;
  const toEye = add(normal.map((c) => c * Math.cos(radians)), right, Math.sin(radians));
  const eye = add(target, toEye, distance);
  const direction = unit(sub(target, eye));
  return { origin: projection === 'orthographic' ? add(eye, direction, -far) : eye, direction };
}
// The mesh's hit distance along the ray for the face: the ray met with a triangle of the face whose corners are rounded to 32 bits,
// as the display mesh stores them.
function meshDistance(ray, plane, target, size = 50) {
  const { right, up } = frameOf(plane);
  const corners = [add(add(target, right, -size), up, -size), add(target, right, size), add(target, up, size)].map((p) => p.map(Math.fround));
  const normal = unit(cross(sub(corners[1], corners[0]), sub(corners[2], corners[0])));
  return dot(normal, sub(corners[0], ray.origin)) / dot(normal, ray.direction);
}
// The plane moved-display.js describeFace fits to the 32-bit mesh of a face: through the centroid of its rounded corners, with its
// rounded normal (what a face record carries, and a sketch placed on that face record stores).
function meshPlane(plane, at, size = 50) {
  const { right, up, normal } = frameOf(plane);
  const corners = [add(add(at, right, -size), up, -size), add(add(at, right, size), up, -size), add(add(at, right, size), up, size), add(add(at, right, -size), up, size)].map((p) => p.map(Math.fround));
  const centroid = [0, 1, 2].map((axis) => corners.reduce((sum, p) => sum + p[axis], 0) / corners.length);
  return planeFromNormal(normal.map(Math.fround), centroid);
}
// The rule this replaced: the mesh's distance against the sketch plane's, within 0.001 mm or 1e-6 of the distance.
const oldRule = (ray, faceDistance, sketchPlane) => { const depth = rayPlaneDepth(ray, sketchPlane); return depth === null || faceDistance <= depth + Math.max(1e-3, depth * 1e-6); };

// A tilted face about 10 m from the origin.
const farFace = planeFromNormal(unit([1, 2, 3]), [7000.37, 5000.11, 3000.53]);
const target = planePoint(farFace, 12.345, -6.789);

test('a profile drawn on a far face counts as on it, however steep the view and whichever camera', () => {
  let oldMisses = 0;
  for (const projection of ['perspective', 'orthographic']) {
    for (const angle of [0, 30, 60, 75, 85, 89]) {
      for (const shift of [[0, 0], [0.4, 0.3], [-17.3, 9.1]]) {
        const at = planePoint(farFace, 12.345 + shift[0], -6.789 + shift[1]);
        const ray = rayAt(farFace, at, { angle, projection });
        const faceDistance = meshDistance(ray, farFace, at);
        // The sketch plane is the face's own plane, as Create Sketch on the face stores it.
        assert.equal(profileBehindFace({ ray, facePlane: farFace, faceDistance, sketchPlane: farFace }), true, `${projection} at ${angle} degrees, ${shift}`);
        // The same plane stored with its normal the other way round is still the face's plane.
        const flipped = planeFromNormal(frameOf(farFace).normal.map((c) => -c), at);
        assert.equal(profileBehindFace({ ray, facePlane: farFace, faceDistance, sketchPlane: flipped }), true);
        // A face record's plane is fitted to the mesh; with the face's exact centre it is the exact plane again.
        const recorded = meshPlane(farFace, target);
        assert.equal(profileBehindFace({ ray, facePlane: recorded, faceCenter: target, faceDistance, sketchPlane: farFace }), true, 'the record\'s plane through the exact centre');
        // A sketch placed on the face record stores that fitted plane: still on the face.
        assert.equal(profileBehindFace({ ray, facePlane: recorded, faceCenter: target, faceDistance, sketchPlane: recorded }), true, 'a sketch on the record\'s plane');
        assert.equal(profileBehindFace({ ray, facePlane: farFace, faceDistance, sketchPlane: meshPlane(farFace, planePoint(farFace, 30, 20)) }), true, 'a sketch on a record\'s plane fitted elsewhere on the face');
        if (!oldRule(ray, faceDistance, farFace)) oldMisses++;
      }
    }
  }
  assert.ok(oldMisses > 0, 'the mesh distance alone calls some of these "in front" (the case this guards)');
});

test('a profile on a far plane a little in front of the face is in front, and one a little behind is behind', () => {
  for (const projection of ['perspective', 'orthographic']) {
    for (const angle of [0, 45, 70, 85]) {
      const ray = rayAt(farFace, target, { angle, projection });
      const faceDistance = meshDistance(ray, farFace, target);
      const normal = frameOf(farFace).normal;
      const lifted = (by) => planeFromNormal(normal, add(target, normal, by));
      assert.equal(profileBehindFace({ ray, facePlane: farFace, faceDistance, sketchPlane: lifted(0.05) }), false, `${projection} ${angle}: 0.05 mm in front`);
      assert.equal(profileBehindFace({ ray, facePlane: farFace, faceDistance, sketchPlane: lifted(-0.05) }), true, `${projection} ${angle}: 0.05 mm behind`);
      assert.equal(profileBehindFace({ ray, facePlane: farFace, faceDistance, sketchPlane: lifted(40) }), false, `${projection} ${angle}: 40 mm in front`);
    }
  }
});

test('a sketch plane crossing the face is judged where the ray meets each', () => {
  // XY (z = 0) against a face tilted about X through the origin: the ray at y > 0 meets the tilted face first from above.
  const tilted = planeFromNormal(unit([0, -1, 1]), [0, 0, 0]);
  const above = { origin: [0, 10, 100], direction: [0, 0, -1] };
  assert.equal(profileBehindFace({ ray: above, facePlane: tilted, faceDistance: 90, sketchPlane: 'XY' }), true, 'the face (z = 10) is nearer than XY');
  const otherSide = { origin: [0, -10, 100], direction: [0, 0, -1] };
  assert.equal(profileBehindFace({ ray: otherSide, facePlane: tilted, faceDistance: 110, sketchPlane: 'XY' }), false, 'XY is nearer than the face (z = -10)');
  // (A mesh distance that disagrees by a whole millimetre changes nothing: the planes decide.)
  assert.equal(profileBehindFace({ ray: otherSide, facePlane: tilted, faceDistance: 108.5, sketchPlane: 'XY' }), false);
});

test('a sketch plane parallel to the ray, or behind the camera, never takes the click from the face', () => {
  const face = { axis: 'z', sign: 1, offset: 30 };
  const down = { origin: [5, 5, 500], direction: [0, 0, -1] };
  // Parallel to the ray (a sketch on XZ seen edge-on from above).
  assert.equal(rayPlaneDepth(down, 'XZ'), null);
  assert.equal(profileBehindFace({ ray: down, facePlane: face, faceDistance: 470, sketchPlane: 'XZ' }), true);
  assert.equal(profileBehindFace({ ray: { origin: [5, 0, 500], direction: [0, 0, -1] }, facePlane: face, faceDistance: 470, sketchPlane: 'XZ' }), true, 'even with the ray lying in it');
  // Behind the camera (a plane at z = 600 above an eye at z = 500 looking down).
  const behindEye = { axis: 'z', sign: 1, offset: 600 };
  assert.equal(rayPlaneDepth(down, behindEye), null);
  assert.equal(profileBehindFace({ ray: down, facePlane: face, faceDistance: 470, sketchPlane: behindEye }), true);
  // In front of the face, between it and the eye.
  assert.equal(profileBehindFace({ ray: down, facePlane: face, faceDistance: 470, sketchPlane: { axis: 'z', sign: 1, offset: 40 } }), false);
});

test('a face with no plane falls back to the mesh distance', () => {
  const down = { origin: [5, 5, 500], direction: [0, 0, -1] };
  assert.equal(profileBehindFace({ ray: down, facePlane: null, faceDistance: 470, sketchPlane: { axis: 'z', sign: 1, offset: 40 } }), false, 'the plane (460 along) is nearer');
  assert.equal(profileBehindFace({ ray: down, facePlane: null, faceDistance: 470, sketchPlane: { axis: 'z', sign: 1, offset: 30 } }), true, 'on the surface within the tolerance');
  assert.equal(profileBehindFace({ ray: down, facePlane: null, faceDistance: 470, sketchPlane: { axis: 'z', sign: 1, offset: 20 } }), true, 'behind it');
  assert.equal(profileBehindFace({ ray: down, facePlane: null, faceDistance: 470, sketchPlane: null }), true, 'no sketch plane known');
});

test('coplanar ignores orientation and allows the mesh\'s rounding where the planes are', () => {
  assert.equal(coplanar('XY', { axis: 'z', sign: -1, offset: 0 }), true);
  assert.equal(coplanar('XY', { axis: 'z', sign: 1, offset: 2e-3 }), false);
  assert.equal(coplanar('XY', { axis: 'z', sign: 1, offset: 5e-4 }), true);
  assert.equal(coplanar('XY', 'XZ'), false);
  assert.equal(coplanar(farFace, planeFromNormal(frameOf(farFace).normal, target)), true, 'the same far plane through another of its points');
  assert.equal(coplanar(farFace, meshPlane(farFace, target), target), true, 'the far plane and the one fitted to its mesh');
  // Far away the rounding is larger than 0.001 mm, and so is the tolerance; a plane 0.05 mm off is still another plane.
  const far = { axis: 'x', sign: 1, offset: 10000.0004 };
  assert.equal(coplanar(far, { axis: 'x', sign: 1, offset: Math.fround(10000.0004) }, [10000.0004, 5000, 10]), true);
  assert.equal(coplanar(far, { axis: 'x', sign: 1, offset: 10000.0504 }, [10000.0004, 5000, 10]), false);
});
