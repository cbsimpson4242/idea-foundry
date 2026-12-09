import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as THREE from 'three';
import { createMouseNavigation } from '../src/mouse-navigation.js';

// Synthetic DOM lifecycle, real Three.js cameras/rays and a synthetic box surface.
class Canvas extends EventTarget {
  ownerDocument = { defaultView: new EventTarget() };
  style = { cursor: '' };
  clientHeight = 646;
  captures = new Set();
  getBoundingClientRect() { return { left: 64, top: 56, width: 1136, height: this.clientHeight }; }
  setPointerCapture(id) { this.captures.add(id); }
  hasPointerCapture(id) { return this.captures.has(id); }
  releasePointerCapture(id) {
    this.captures.delete(id);
    send(this, 'lostpointercapture', { pointerId: id });
  }
}
function send(owner, type, properties = {}) {
  const event = new Event(type, { cancelable: true });
  Object.assign(event, { pointerType: 'mouse', pointerId: 1, button: 1, buttons: 4,
    clientX: 632, clientY: 379, shiftKey: false, ctrlKey: false, deltaMode: 0, ...properties });
  owner.dispatchEvent(event);
  return event;
}
function fixture(surface = true, callbacks = {}) {
  const element = new Canvas();
  const camera = new THREE.PerspectiveCamera(40, 1136 / 646, 0.01, 10000);
  camera.up.set(0, 0, 1);
  camera.position.set(100, -140, 100);
  const target = new THREE.Vector3(0, 0, 10);
  camera.lookAt(target);
  camera.updateMatrixWorld();
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(40, 30, 20), new THREE.MeshBasicMaterial());
  mesh.position.z = 10;
  mesh.updateMatrixWorld();
  let pivot = null, changes = 0, picks = 0;
  const navigation = createMouseNavigation(element, camera, target, {
    pick(ray) { picks++; return surface ? ray.intersectObject(mesh)[0]?.point : null; },
    onChange() { changes++; },
    onPivotChange(point) { pivot = point?.clone() || null; },
    ...callbacks,
  });
  const snapshot = () => ({ position: camera.position.toArray(), target: target.toArray(), quaternion: camera.quaternion.toArray() });
  const project = (point) => {
    const p = point.clone().project(camera);
    return { x: 64 + (p.x + 1) * 568, y: 56 + (1 - p.y) * 323 };
  };
  const dispose = () => { navigation.dispose(); mesh.geometry.dispose(); mesh.material.dispose(); };
  return { element, camera, target, navigation, snapshot, project, dispose,
    get pivot() { return pivot; }, get changes() { return changes; }, get picks() { return picks; } };
}
const close = (actual, expected, message) => assert.ok(Math.abs(actual - expected) < 1e-8, `${message}: ${actual} != ${expected}`);

test('dimension-handle ownership disables navigation and releases its active pivot', () => {
  const f = fixture();
  try {
    send(f.element, 'pointerdown');
    assert.ok(f.pivot);
    f.navigation.setEnabled(false);
    assert.equal(f.pivot, null);
    assert.equal(f.element.captures.size, 0);
    const before = f.snapshot();
    send(f.element, 'pointerdown');
    send(f.element, 'pointermove', { clientX: 700 });
    send(f.element, 'wheel', { deltaY: -100 });
    assert.deepEqual(f.snapshot(), before);
    f.navigation.setEnabled(true);
    send(f.element, 'wheel', { deltaY: -100 });
    assert.notDeepEqual(f.snapshot(), before);
  } finally { f.dispose(); }
});

test('manual navigation announces takeover before changing the camera', () => {
  let starts = 0;
  const f = fixture(true, { onStart() { starts++; } });
  try {
    const before = f.snapshot();
    send(f.element, 'pointerdown');
    assert.equal(starts, 1);
    assert.deepEqual(f.snapshot(), before);
    send(f.element.ownerDocument.defaultView, 'pointerup', { buttons: 0 });
    send(f.element, 'wheel', { deltaY: -10 });
    assert.equal(starts, 2);
    assert.notDeepEqual(f.snapshot(), before);
  } finally { f.dispose(); }
});

test('middle drag pans the actual grabbed surface under the cursor without rotating or snapping', () => {
  const f = fixture();
  try {
    const before = f.snapshot(), distance = f.camera.position.distanceTo(f.target);
    assert.equal(send(f.element, 'pointerdown').defaultPrevented, true);
    const pivot = f.pivot.clone();
    assert.deepEqual(f.snapshot(), before, 'press must not move the camera');
    send(f.element, 'pointermove', { clientX: 702, clientY: 409 });
    close(f.project(pivot).x, 702, 'grabbed x');
    close(f.project(pivot).y, 409, 'grabbed y');
    close(f.camera.position.distanceTo(f.target), distance, 'pan does not zoom');
    before.quaternion.forEach((v, i) => close(f.snapshot().quaternion[i], v, 'pan does not rotate'));
    send(f.element, 'pointermove', { clientX: 712, clientY: 419 });
    close(f.project(pivot).x, 712, 'continued pan x');
    close(f.project(pivot).y, 419, 'continued pan y');
    assert.equal(f.picks, 1, 'pivot is picked once per gesture');
    send(f.element.ownerDocument.defaultView, 'pointerup', { buttons: 0 });
    assert.equal(f.pivot, null);
    assert.equal(f.element.captures.size, 0);
    assert.equal(f.element.style.cursor, '');
  } finally { f.dispose(); }
});

test('background pan uses the starting cursor plane intersection instead of snapping to the model centre', () => {
  const f = fixture(false);
  try {
    const before = f.snapshot();
    send(f.element, 'pointerdown', { clientX: 150, clientY: 180 });
    const pivot = f.pivot.clone();
    assert.deepEqual(f.snapshot(), before);
    send(f.element, 'pointermove', { clientX: 151, clientY: 182 });
    close(f.project(pivot).x, 151, 'background grab x');
    close(f.project(pivot).y, 182, 'background grab y');
    assert.ok(f.camera.position.distanceTo(new THREE.Vector3(...before.position)) < 2, 'small movement stays small');
  } finally { f.dispose(); }
});

test('Shift middle orbits around a frozen off-centre surface pivot without a press-time jump', () => {
  const f = fixture();
  try {
    const point = f.project(new THREE.Vector3(10, -15, 12));
    const before = f.snapshot();
    send(f.element, 'pointerdown', { clientX: point.x, clientY: point.y, shiftKey: true });
    assert.deepEqual(f.snapshot(), before);
    const pivot = f.pivot.clone(), projected = f.project(pivot);
    const radius = f.camera.position.distanceTo(pivot);
    for (let i = 1; i <= 6; i++) {
      send(f.element, 'pointermove', { clientX: point.x + i * 10, clientY: point.y + i * 3, shiftKey: true });
      close(f.camera.position.distanceTo(pivot), radius, 'orbit radius');
      close(f.project(pivot).x, projected.x, 'pivot screen x');
      close(f.project(pivot).y, projected.y, 'pivot screen y');
    }
    assert.notDeepEqual(f.snapshot().quaternion, before.quaternion);
    assert.equal(f.picks, 1);
    assert.deepEqual(f.pivot.toArray(), pivot.toArray());
  } finally { f.dispose(); }
});

test('Ctrl Shift middle drag zoom takes precedence over orbit and keeps the press anchor fixed', () => {
  const f = fixture();
  try {
    send(f.element, 'pointerdown', { ctrlKey: true, shiftKey: true });
    const pivot = f.pivot.clone(), before = f.snapshot();
    const distance = f.camera.position.distanceTo(f.target);
    send(f.element, 'pointermove', { ctrlKey: true, shiftKey: true, clientX: 650, clientY: 329 });
    assert.ok(f.camera.position.distanceTo(f.target) < distance);
    before.quaternion.forEach((v, i) => close(f.snapshot().quaternion[i], v, 'zoom does not orbit'));
    close(f.project(pivot).x, 632, 'zoom anchor x');
    close(f.project(pivot).y, 379, 'zoom anchor y');
    send(f.element, 'pointermove', { ctrlKey: true, shiftKey: true, clientY: 379 });
    close(f.camera.position.distanceTo(f.target), distance, 'reverse zoom');
  } finally { f.dispose(); }
});

for (const surface of [true, false]) {
  test(`wheel zoom stays cursor-focused on ${surface ? 'a model surface' : 'the background plane'}`, () => {
    const f = fixture(surface);
    try {
      const x = 650, y = 370;
      // Obtain the actual ray hit through an initial press, not a hidden-face oracle.
      send(f.element, 'pointerdown', { clientX: x, clientY: y });
      const pivot = f.pivot.clone();

      send(f.element.ownerDocument.defaultView, 'pointerup', { buttons: 0 });
      const distance = f.camera.position.distanceTo(f.target);
      const before = f.snapshot();
      assert.equal(send(f.element, 'wheel', { clientX: x, clientY: y, deltaY: -100 }).defaultPrevented, true);
      assert.ok(f.camera.position.distanceTo(f.target) < distance);
      close(f.project(pivot).x, x, 'wheel anchor x');
      close(f.project(pivot).y, y, 'wheel anchor y');
      before.quaternion.forEach((v, i) => close(f.snapshot().quaternion[i], v, 'wheel preserves orientation'));
      send(f.element, 'wheel', { clientX: x, clientY: y, deltaY: 100 });
      close(f.camera.position.distanceTo(f.target), distance, 'reverse wheel');
    } finally { f.dispose(); }
  });
}

test('wheel normalizes pixel, line, and page deltas and bounds extreme input', () => {
  const snapshots = [];
  for (const [deltaMode, deltaY] of [[0, -32], [1, -2], [2, -32 / 646]]) {
    const f = fixture();
    try {
      send(f.element, 'wheel', { deltaMode, deltaY });
      snapshots.push(f.snapshot());
      send(f.element, 'wheel', { deltaY: 1e10 });
      assert.ok(f.camera.position.toArray().every(Number.isFinite));
      assert.ok(f.camera.position.distanceTo(f.target) <= 1e12 + 1);
      send(f.element, 'wheel', { deltaY: -1e10 });
      assert.ok(f.camera.position.toArray().every(Number.isFinite));
    } finally { f.dispose(); }
  }
  assert.deepEqual(snapshots[0], snapshots[1]);
  assert.deepEqual(snapshots[1], snapshots[2]);
});

test('left, right, modified left, and non-mouse drags do not navigate or capture', () => {
  const f = fixture();
  try {
    const before = f.snapshot();
    for (const properties of [{ button: 0 }, { button: 2 }, { button: 0, shiftKey: true }, { pointerType: 'touch' }]) {
      assert.equal(send(f.element, 'pointerdown', properties).defaultPrevented, false);
      send(f.element, 'pointermove', { ...properties, clientX: 700, clientY: 400 });
    }
    assert.deepEqual(f.snapshot(), before);
    assert.equal(f.element.captures.size, 0);
    assert.equal(f.changes, 0);
    assert.equal(send(f.element, 'mousedown').defaultPrevented, true, 'prevent middle-button autoscroll');
    assert.equal(send(f.element, 'auxclick').defaultPrevented, true);
    assert.equal(send(f.element, 'auxclick', { button: 2 }).defaultPrevented, false);
  } finally { f.dispose(); }
});

for (const ending of ['pointerup', 'pointercancel', 'lostpointercapture', 'blur', 'missing-button']) {
  test(`${ending} ends navigation, clears pivot/capture, and allows a fresh gesture`, () => {
    const f = fixture();
    try {
      send(f.element, 'pointerdown');
      send(f.element, 'pointermove', { clientX: 642 });
      if (ending === 'blur') send(f.element.ownerDocument.defaultView, 'blur');
      else if (ending === 'pointerup') send(f.element.ownerDocument.defaultView, ending, { buttons: 0 });
      else if (ending === 'missing-button') send(f.element, 'pointermove', { buttons: 0 });
      else send(f.element, ending);
      assert.equal(f.pivot, null);
      assert.equal(f.element.captures.size, 0);
      const before = f.snapshot();
      send(f.element, 'pointermove', { clientX: 700 });
      assert.deepEqual(f.snapshot(), before);
      send(f.element, 'pointerdown');
      send(f.element, 'pointermove', { clientX: 650 });
      assert.notDeepEqual(f.snapshot(), before);
      assert.equal(f.picks, 2);
    } finally { f.dispose(); }
  });
}

test('modifiers can change during a middle drag; unrelated pointers and wheel cannot steal its pivot', () => {
  const f = fixture();
  try {
    send(f.element, 'pointerdown');
    const pivot = f.pivot.clone();
    send(f.element, 'pointermove', { clientX: 650, shiftKey: true });
    const before = f.snapshot();
    send(f.element, 'pointermove', { clientX: 700, pointerId: 2 });
    send(f.element.ownerDocument.defaultView, 'pointerup', { buttons: 0, pointerId: 2 });
    send(f.element, 'wheel', { deltaY: -100 });
    assert.deepEqual(f.snapshot(), before);
    assert.deepEqual(f.pivot.toArray(), pivot.toArray());
    send(f.element, 'pointermove', { clientX: 650, clientY: 350, ctrlKey: true, shiftKey: true });
    assert.ok(f.camera.position.distanceTo(f.target) < new THREE.Vector3(...before.position).distanceTo(new THREE.Vector3(...before.target)));
    assert.equal(f.picks, 1);
  } finally { f.dispose(); }
});

test('dispose releases capture and removes all mouse/window listeners', () => {
  const f = fixture();
  send(f.element, 'pointerdown');
  f.dispose();
  assert.equal(f.pivot, null);
  assert.equal(f.element.captures.size, 0);
  const before = f.snapshot();
  send(f.element, 'pointerdown');
  send(f.element, 'pointermove', { clientX: 700 });
  send(f.element, 'wheel', { deltaY: 100 });
  assert.deepEqual(f.snapshot(), before);
});
