import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as THREE from 'three';
import { buildScreenIndex, projectPoints, screenTriangles } from '../src/screen-pick.js';
import { geometryFromMesh, raycastTriangles } from '../src/viewport.js';
import { createProjectionCamera } from '../src/projection-camera.js';

const WIDTH = 640;
const HEIGHT = 400;

// A deterministic pseudo-random sequence, so a failure can be replayed.
function random(seed) {
  let state = seed >>> 0;
  return () => { state = (state * 1664525 + 1013904223) >>> 0; return state / 2 ** 32; };
}

// Boxes of different sizes (welded corners, outward winding) and a scatter of loose triangles, some of them large.
function sceneMesh(seed = 7) {
  const next = random(seed);
  const vertices = [];
  const triangles = [];
  const box = (cx, cy, cz, sx, sy, sz) => {
    const base = vertices.length / 3;
    for (const [x, y, z] of [[0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 1, 0], [0, 0, 1], [1, 0, 1], [1, 1, 1], [0, 1, 1]]) vertices.push(cx + x * sx, cy + y * sy, cz + z * sz);
    for (const [a, b, c] of [[0, 2, 1], [0, 3, 2], [4, 5, 6], [4, 6, 7], [0, 1, 5], [0, 5, 4], [1, 2, 6], [1, 6, 5], [2, 3, 7], [2, 7, 6], [3, 0, 4], [3, 4, 7]]) triangles.push(base + a, base + b, base + c);
  };
  box(-20, -20, 0, 40, 40, 10);
  box(-5, -5, 10, 10, 10, 30);
  box(15, -18, 10, 4, 4, 4);
  for (let at = 0; at < 60; at++) {
    const base = vertices.length / 3;
    const size = at % 10 === 0 ? 80 : 6;
    const [x, y, z] = [next() * 60 - 30, next() * 60 - 30, next() * 40];
    for (let corner = 0; corner < 3; corner++) vertices.push(x + (next() - 0.5) * size, y + (next() - 0.5) * size, z + (next() - 0.5) * size);
    triangles.push(base, base + 1, base + 2);
  }
  return { vertices, normals: new Array(vertices.length).fill(0), triangles };
}

function cameraAt(position, projection = 'perspective') {
  const target = new THREE.Vector3(0, 0, 10);
  const camera = createProjectionCamera(target, { fov: 40, near: 0.1, far: 1000 });
  camera.up.set(0, 0, 1);
  camera.aspect = WIDTH / HEIGHT;
  camera.position.set(...position);
  camera.lookAt(target);
  camera.setProjection(projection);
  camera.updateProjectionMatrix();
  camera.updateMatrixWorld();
  return camera;
}

const indexOf = (geometry, camera) => buildScreenIndex(geometry.getAttribute('position').array, geometry.index.array,
  camera.matrixWorldInverse.elements, camera.projectionMatrix.elements, WIDTH, HEIGHT);

const casterAt = (camera, x, y) => {
  const raycaster = new THREE.Raycaster();
  raycaster.setFromCamera(new THREE.Vector2(x / WIDTH * 2 - 1, 1 - y / HEIGHT * 2), camera);
  return raycaster;
};

test('projectPoints gives the numbers Vector3.project and the viewport give, at any offset', () => {
  const camera = cameraAt([60, -90, 70]);
  const points = [[0, 0, 0], [12.5, -3, 8], [-40, 20, 5], [5, 5, 5000]];
  const out = projectPoints([9, 9, 9, ...points.flat()].slice(3), camera.matrixWorldInverse.elements, camera.projectionMatrix.elements, WIDTH, HEIGHT, {}, 2);
  points.forEach((point, at) => {
    const p = new THREE.Vector3(...point).project(camera);
    assert.equal(out.x[at + 2], (p.x + 1) * WIDTH / 2);
    assert.equal(out.y[at + 2], (1 - p.y) * HEIGHT / 2);
    assert.equal(out.visible[at + 2], p.z > -1 && p.z < 1 ? 1 : 0);
  });
  assert.equal(out.visible[3 + 2], 0, 'beyond the far plane is not visible');
});

test('every triangle a ray meets is among the triangles the screen index lists for its pixel', () => {
  const geometry = geometryFromMesh(sceneMesh());
  const mesh = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }));
  mesh.updateMatrixWorld(true);
  const next = random(11);
  for (const [position, projection] of [[[60, -90, 70], 'perspective'], [[0, -0.01, 200], 'orthographic'], [[10, -12, 18], 'perspective']]) {
    const camera = cameraAt(position, projection);
    const grid = indexOf(geometry, camera);
    let tested = 0;
    for (let probe = 0; probe < 400; probe++) {
      const x = next() * WIDTH;
      const y = next() * HEIGHT;
      const hits = casterAt(camera, x, y).intersectObject(mesh);
      const listed = new Set(screenTriangles(grid, x, y, x, y));
      for (const hit of hits) assert.ok(listed.has(hit.faceIndex), `${projection} ${position}: triangle ${hit.faceIndex} at ${x},${y} is listed`);
      tested += hits.length;
    }
    assert.ok(tested > 50, 'the probes met the model');
  }
  geometry.dispose();
});

test('a camera inside the model (triangles behind it) still lists what a ray meets', () => {
  const geometry = geometryFromMesh(sceneMesh(3));
  const mesh = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }));
  mesh.updateMatrixWorld(true);
  const camera = cameraAt([0, 0, 5]);
  const grid = indexOf(geometry, camera);
  assert.ok(grid.always.length > 0, 'triangles reaching behind the camera are in every query');
  const next = random(5);
  for (let probe = 0; probe < 200; probe++) {
    const x = next() * WIDTH, y = next() * HEIGHT;
    const listed = new Set(screenTriangles(grid, x, y, x, y));
    for (const hit of casterAt(camera, x, y).intersectObject(mesh)) assert.ok(listed.has(hit.faceIndex));
  }
  geometry.dispose();
});

test('screenTriangles is ascending, duplicate-free, and refuses points outside the indexed area', () => {
  const geometry = geometryFromMesh(sceneMesh());
  const grid = indexOf(geometry, cameraAt([60, -90, 70]));
  const list = screenTriangles(grid, 300, 200, 340, 230);
  assert.ok(list.length > 0);
  for (let at = 1; at < list.length; at++) assert.ok(list[at] > list[at - 1]);
  assert.equal(screenTriangles(grid, -100, 10, -100, 10), null);
  assert.equal(screenTriangles(grid, 10, HEIGHT + 100, 10, HEIGHT + 100), null);
  assert.ok(screenTriangles(grid, -4, -4, -4, -4) !== null, 'a few pixels past the edge are still indexed');
  geometry.dispose();
});

test('raycastTriangles over the listed triangles returns exactly what a raycast of the whole model returns', () => {
  const geometry = geometryFromMesh(sceneMesh());
  const sides = [THREE.FrontSide, THREE.DoubleSide, THREE.BackSide];
  const next = random(23);
  for (const side of sides) {
    for (const grouped of [false, true]) {
      const paints = [new THREE.MeshBasicMaterial({ side }), new THREE.MeshBasicMaterial({ side: THREE.DoubleSide })];
      geometry.clearGroups();
      if (grouped) {
        // Runs of materials as the viewport's applySelection makes them: contiguous, ascending, covering every triangle.
        geometry.addGroup(0, 36, 0); geometry.addGroup(36, 36, 1); geometry.addGroup(72, geometry.index.count - 72, 0);
      }
      const mesh = new THREE.Mesh(geometry, grouped ? paints : paints[0]);
      mesh.updateMatrixWorld(true);
      const camera = cameraAt([55, -80, 60]);
      const grid = indexOf(geometry, camera);
      for (let probe = 0; probe < 300; probe++) {
        const x = next() * WIDTH, y = next() * HEIGHT;
        const caster = casterAt(camera, x, y);
        const expected = caster.intersectObject(mesh).map(({ distance, faceIndex, point }) => ({ distance, faceIndex, point: point.toArray() }));
        const actual = raycastTriangles(caster, mesh, screenTriangles(grid, x, y, x, y)).map(({ distance, faceIndex, point }) => ({ distance, faceIndex, point: point.toArray() }));
        assert.deepEqual(actual, expected, `side ${side}, grouped ${grouped}, pixel ${x},${y}`);
      }
    }
  }
  geometry.dispose();
});

test('raycastTriangles refuses groups that overlap, so the caller raycasts as before', () => {
  const geometry = geometryFromMesh(sceneMesh());
  geometry.addGroup(0, 36, 0);
  geometry.addGroup(30, 36, 0);
  const mesh = new THREE.Mesh(geometry, [new THREE.MeshBasicMaterial()]);
  mesh.updateMatrixWorld(true);
  const camera = cameraAt([55, -80, 60]);
  assert.equal(raycastTriangles(casterAt(camera, 320, 200), mesh, [0, 1, 2]), null);
  geometry.dispose();
});
