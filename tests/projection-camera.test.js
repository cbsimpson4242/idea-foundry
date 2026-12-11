import assert from "node:assert/strict";
import { test } from "node:test";
import * as THREE from "three";
import { createProjectionCamera } from "../src/projection-camera.js";
import { createMouseNavigation } from "../src/mouse-navigation.js";

// Pure Three.js: the dual-projection camera, its rays, and Top-view panning with a real
// navigation controller. A cylinder is two coaxial circles, so its wall is invisible in a
// straight-on view exactly when the top and base centres project to the same pixel.
const SIZE = { width: 1136, height: 646 };
const TOP = new THREE.Vector3(10, 10, 25);
const BASE = new THREE.Vector3(10, 10, 0);

function rig(projection) {
  const target = new THREE.Vector3(0, 0, 0);
  const camera = createProjectionCamera(target, { fov: 40 });
  camera.aspect = SIZE.width / SIZE.height;
  camera.up.set(0, 0, 1);
  camera.position.set(0, -1e-4 * 200, 200);
  camera.lookAt(target);
  camera.setProjection(projection);
  camera.near = 0.2; camera.far = 2000;
  camera.updateProjectionMatrix();
  camera.updateMatrixWorld();
  return { camera, target };
}
const screen = (camera, point) => {
  const p = point.clone().project(camera);
  return { x: (p.x + 1) * SIZE.width / 2, y: (1 - p.y) * SIZE.height / 2 };
};
const wall = (camera) => { const a = screen(camera, TOP), b = screen(camera, BASE); return Math.hypot(a.x - b.x, a.y - b.y); };

class Canvas extends EventTarget {
  ownerDocument = { defaultView: new EventTarget() };
  style = { cursor: "" };
  captures = new Set();
  getBoundingClientRect() { return { left: 0, top: 0, width: SIZE.width, height: SIZE.height }; }
  setPointerCapture(id) { this.captures.add(id); }
  hasPointerCapture(id) { return this.captures.has(id); }
  releasePointerCapture(id) { this.captures.delete(id); }
}
const send = (owner, type, properties = {}) => {
  const event = new Event(type, { cancelable: true });
  Object.assign(event, { pointerType: "mouse", pointerId: 1, button: 1, buttons: 4, clientX: 100, clientY: 500, shiftKey: false, ctrlKey: false, deltaMode: 0, ...properties });
  owner.dispatchEvent(event);
};
function pan(camera, target, extra = {}) {
  const element = new Canvas();
  const navigation = createMouseNavigation(element, camera, target, { onChange: () => { camera.updateProjectionMatrix(); camera.updateMatrixWorld(); }, ...extra });
  send(element, "pointerdown");
  send(element, "pointermove", { clientX: 700, clientY: 150 });
  send(element.ownerDocument.defaultView, "pointerup", { buttons: 0 });
  navigation.dispose();
}

test("Top view panned to the middle shows no cylinder side wall only when orthographic", () => {
  const ortho = rig("orthographic");
  pan(ortho.camera, ortho.target);
  assert.ok(wall(ortho.camera) < 0.05, `orthographic wall ${wall(ortho.camera)}px`);
  const persp = rig("perspective");
  pan(persp.camera, persp.target);
  assert.ok(wall(persp.camera) > 3, `perspective shows the wall (${wall(persp.camera)}px): this is the defect`);
});

test("orthographic pan changes screen position only: every depth moves the same pixels", () => {
  const { camera, target } = rig("orthographic");
  const before = [TOP, BASE].map((p) => screen(camera, p));
  pan(camera, target);
  const after = [TOP, BASE].map((p) => screen(camera, p));
  for (const i of [0, 1]) {
    assert.ok(Math.abs(after[i].x - before[i].x - 600) < 1e-6 && Math.abs(after[i].y - before[i].y + 350) < 1e-6, "both heights follow the cursor delta");
  }
});

test("orthographic view matches the perspective size on the target plane (no jump when switching)", () => {
  const { camera } = rig("perspective");
  const a = screen(camera, new THREE.Vector3(30, 0, 0)).x;
  camera.setProjection("orthographic");
  assert.ok(Math.abs(screen(camera, new THREE.Vector3(30, 0, 0)).x - a) < 1e-6);
  assert.equal(camera.projection, "orthographic");
  camera.setProjection("perspective");
  assert.equal(camera.projection, "perspective");
});

test("orthographic zoom scales about the cursor; rays are parallel and hit the same point", () => {
  const { camera, target } = rig("orthographic");
  const raycaster = new THREE.Raycaster();
  const ndc = (p) => new THREE.Vector2(p.x / SIZE.width * 2 - 1, 1 - p.y / SIZE.height * 2);
  const s = screen(camera, TOP);
  raycaster.setFromCamera(ndc(s), camera);
  const direction = raycaster.ray.direction.clone();
  const plane = new THREE.Plane(new THREE.Vector3(0, 0, 1), -25);
  const hit = raycaster.ray.intersectPlane(plane, new THREE.Vector3());
  assert.ok(hit.distanceTo(TOP) < 1e-6, "ray through the projected point picks that point");
  raycaster.setFromCamera(ndc({ x: 10, y: 10 }), camera);
  assert.ok(raycaster.ray.direction.distanceTo(direction) < 1e-9, "orthographic rays are parallel");
  const element = new Canvas();
  const navigation = createMouseNavigation(element, camera, target, { pick: () => TOP.clone(), onChange: () => { camera.updateProjectionMatrix(); camera.updateMatrixWorld(); } });
  const before = screen(camera, TOP);
  send(element, "wheel", { deltaY: -400, clientX: before.x, clientY: before.y });
  const after = screen(camera, TOP);
  assert.ok(Math.hypot(after.x - before.x, after.y - before.y) < 1e-6, "point under the cursor stays put");
  assert.ok(camera.position.distanceTo(target) < 200, "zoomed in");
  navigation.dispose();
});

test("orbit asks for perspective once, before the camera turns", () => {
  const { camera, target } = rig("orthographic");
  let calls = 0;
  let projectionAtCall = null;
  const onOrbit = () => { calls++; projectionAtCall ??= camera.projection; camera.setProjection("perspective"); };
  const element = new Canvas();
  const navigation = createMouseNavigation(element, camera, target, { onOrbit, onChange: () => { camera.updateProjectionMatrix(); camera.updateMatrixWorld(); } });
  send(element, "pointerdown", { shiftKey: true });
  send(element, "pointermove", { shiftKey: true, clientX: 140, clientY: 520 });
  send(element, "pointermove", { shiftKey: true, clientX: 180, clientY: 540 });
  assert.ok(calls >= 1);
  assert.equal(projectionAtCall, "orthographic");
  assert.equal(camera.projection, "perspective");
  navigation.dispose();
  // pan and zoom never ask for it
  const other = rig("orthographic");
  let asked = 0;
  pan(other.camera, other.target, { onOrbit: () => asked++ });
  assert.equal(asked, 0);
});

test("units per pixel is depth-independent when orthographic and depth-scaled in perspective", () => {
  const o = rig("orthographic");
  const near = o.camera.unitsPerPixel(50, SIZE.height), far = o.camera.unitsPerPixel(400, SIZE.height);
  assert.equal(near, far);
  assert.ok(Math.abs(near - 2 * 200 * Math.tan(THREE.MathUtils.degToRad(20)) / SIZE.height) < 1e-6);
  const p = rig("perspective");
  assert.ok(Math.abs(p.camera.unitsPerPixel(100, SIZE.height) * 2 - p.camera.unitsPerPixel(200, SIZE.height)) < 1e-9);
});

// A sketch's view (viewport squareOn) on a tilted face, off-centre: square at the plane and orthographic, so a body edge any
// depth behind the plane projects onto the plane point in front of it (no lean towards the middle of the screen), wherever the
// view is panned. In perspective the same pose would lean such a point by many pixels.
test("the sketch view is an orthographic plan view: points behind the plane line up with the plane", async () => {
  const { sketchViewPose } = await import("../src/view-orientation.js");
  const { frameOf, planeFromNormal, planePoint } = await import("../src/frames.js");
  const plane = planeFromNormal([0.5, -0.5, Math.SQRT1_2], [40, -25, 60]);
  const frame = frameOf(plane);
  const pose = sketchViewPose(frame, planePoint(plane, 120, -80), 300);
  assert.equal(pose.projection, "orthographic");
  assert.deepEqual(pose.up, frame.up);
  pose.position.forEach((value, axis) => assert.ok(Math.abs(value - (pose.target[axis] + frame.normal[axis] * 300)) < 1e-9));
  const leanAt = (projection, pan) => {
    const target = new THREE.Vector3(...pose.target).addScaledVector(new THREE.Vector3(...frame.right), pan);
    const camera = createProjectionCamera(target, { fov: 40 });
    camera.aspect = SIZE.width / SIZE.height;
    camera.up.set(...pose.up);
    camera.position.set(...pose.position).addScaledVector(new THREE.Vector3(...frame.right), pan);
    camera.lookAt(target);
    camera.setProjection(projection);
    camera.near = 0.3; camera.far = 3000;
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();
    let worst = 0;
    for (const [u, v] of [[0, 0], [250, 40], [-30, -200]]) {
      const onPlane = new THREE.Vector3(...planePoint(plane, u, v));
      const behind = onPlane.clone().addScaledVector(new THREE.Vector3(...frame.normal), -450);
      const a = screen(camera, onPlane), b = screen(camera, behind);
      worst = Math.max(worst, Math.hypot(a.x - b.x, a.y - b.y));
    }
    return worst;
  };
  for (const pan of [0, 180, -260]) assert.ok(leanAt(pose.projection, pan) < 1e-6, `no lean in the sketch view (pan ${pan})`);
  assert.ok(leanAt("perspective", 0) > 50, "the same pose in perspective leans points behind the plane");
});

// The eye of an orthographic view only sets the zoom: a body standing out of the focus plane past the eye (a tall body seen from
// above, zoomed in close) is still inside the clip volume, and the pointer ray starts behind it, so it is drawn and picked.
// Perspective keeps the usual near plane in front of the eye.
test("an orthographic view draws and picks what lies behind the eye", () => {
  const { camera } = rig("orthographic");
  const above = new THREE.Vector3(10, 10, 500); // 300 mm past the eye, which is 200 mm above the focus plane
  const ndc = above.clone().project(camera);
  assert.ok(ndc.z > -1 && ndc.z < 1, `inside the clip volume (${ndc.z})`);
  const raycaster = new THREE.Raycaster();
  const ray = camera.castRay(raycaster, new THREE.Vector2(ndc.x, ndc.y));
  assert.ok(above.clone().sub(ray.origin).dot(ray.direction) > 0, "the ray starts behind the point");
  const marker = new THREE.Mesh(new THREE.SphereGeometry(1, 8, 8));
  marker.position.copy(above);
  marker.updateMatrixWorld();
  assert.ok(raycaster.intersectObject(marker).length > 0, "the pointer ray meets a body past the eye");
  assert.ok(Math.abs(screen(camera, above).x - screen(camera, new THREE.Vector3(10, 10, 0)).x) < 1e-6, "and draws it in plan");
  const { camera: perspective } = rig("perspective");
  const behind = above.clone().project(perspective);
  assert.ok(!(behind.z > -1 && behind.z < 1), "a perspective view clips what is behind the eye");
  const perspectiveRay = perspective.castRay(new THREE.Raycaster(), new THREE.Vector2(0.1, 0.2));
  assert.ok(perspectiveRay.origin.distanceTo(perspective.position) < 1e-9, "perspective rays start at the eye");
});
