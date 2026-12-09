import * as THREE from 'three';

// One camera object, two projections. Navigation, picking and the ViewCube all keep the
// same `camera` reference, so switching projection never replaces it: only the projection
// matrix (and the `isPerspectiveCamera` / `isOrthographicCamera` flags Three.js' Raycaster
// reads to build rays) change.
//
// The orthographic view height is fixed by the eye-to-`focus` distance and the vertical
// field of view, i.e. exactly what the perspective camera shows at the focus plane. So
// switching projection does not rescale the picture at the target, and every
// distance/fov-based calculation (Fit framing, zoom about a pivot, grid level) still holds.
export function createProjectionCamera(focus, { fov = 40, near = 0.1, far = 10000 } = {}) {
  const camera = new THREE.PerspectiveCamera(fov, 1, near, far);
  const updatePerspective = THREE.PerspectiveCamera.prototype.updateProjectionMatrix;
  let projection = 'perspective';

  // Half of the visible world height at the focus plane.
  const halfHeight = () => camera.position.distanceTo(focus) * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));

  camera.updateProjectionMatrix = () => {
    if (projection === 'perspective') { updatePerspective.call(camera); return; }
    const top = halfHeight();
    const right = top * camera.aspect;
    camera.projectionMatrix.makeOrthographic(-right, right, top, -top, camera.near, camera.far);
    camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
  };
  Object.defineProperties(camera, {
    projection: { get: () => projection },
  });
  camera.setProjection = (next) => {
    if (next !== 'perspective' && next !== 'orthographic') throw new RangeError(`Unknown projection ${next}`);
    if (next === projection) return;
    projection = next;
    camera.isPerspectiveCamera = next === 'perspective';
    camera.isOrthographicCamera = next === 'orthographic';
    camera.updateProjectionMatrix();
  };
  // World units across the canvas height at the focus plane (the same in both projections).
  camera.viewHeight = () => 2 * halfHeight();
  // World units per screen pixel for something `depth` in front of the eye.
  camera.unitsPerPixel = (depth, pixelHeight) => (projection === 'orthographic'
    ? 2 * halfHeight()
    : 2 * depth * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2))) / Math.max(pixelHeight, 1);
  return camera;
}
