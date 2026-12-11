import * as THREE from 'three';

// One owner for mouse navigation; left/right input stays available to modeling.
export function createMouseNavigation(element, camera, target, {
  inputLayer = null, pick = () => null, onChange = () => {}, onPivotChange = () => {}, onStart = () => {}, onOrbit = () => {},
} = {}) {
  const view = element.ownerDocument.defaultView;
  const raycaster = new THREE.Raycaster();
  const originalCursor = element.style.cursor;
  let gesture = null;
  let enabled = true;

  const rayAt = (x, y) => {
    const rect = element.getBoundingClientRect();
    camera.updateMatrixWorld();
    const coords = new THREE.Vector2((x - rect.left) / rect.width * 2 - 1, 1 - (y - rect.top) / rect.height * 2);
    // A projection camera (projection-camera.js) starts orthographic rays behind the eye, where it still draws.
    if (camera.castRay) camera.castRay(raycaster, coords); else raycaster.setFromCamera(coords, camera);
    return raycaster;
  };
  const viewPlane = (point) => new THREE.Plane().setFromNormalAndCoplanarPoint(
    camera.getWorldDirection(new THREE.Vector3()), point,
  );
  const anchorAt = (x, y) => {
    const ray = rayAt(x, y);
    return pick(ray)?.clone() || ray.ray.intersectPlane(viewPlane(target), new THREE.Vector3()) || target.clone();
  };
  const modeFor = (event) => event.ctrlKey && event.shiftKey ? 'zoom' : event.shiftKey ? 'orbit' : 'pan';
  const consume = (event) => {
    event.preventDefault();
    event.stopImmediatePropagation();
  };
  const changed = () => {
    camera.lookAt(target);
    camera.updateMatrixWorld();
    onChange();
    if (gesture) onPivotChange(gesture.pivot);
  };
  const zoom = (pivot, delta) => {
    const distance = camera.position.distanceTo(target);
    const factor = THREE.MathUtils.clamp(Math.exp(THREE.MathUtils.clamp(delta, -20, 20)),
      1e-6 / distance, 1e12 / distance);
    camera.position.sub(pivot).multiplyScalar(factor).add(pivot);
    target.sub(pivot).multiplyScalar(factor).add(pivot);
    changed();
  };
  const finish = () => {
    if (!gesture) return;
    const { pointerId } = gesture;
    gesture = null;
    element.style.cursor = originalCursor;
    if (element.hasPointerCapture(pointerId)) element.releasePointerCapture(pointerId);
    onPivotChange(null);
  };
  const down = (event) => {
    if (!enabled || event.pointerType !== 'mouse' || event.button !== 1) return;
    consume(event);
    if (gesture) return;
    onStart();
    gesture = { pointerId: event.pointerId, x: event.clientX, y: event.clientY,
      pivot: anchorAt(event.clientX, event.clientY) };
    element.setPointerCapture(event.pointerId);
    element.style.cursor = modeFor(event) === 'pan' ? 'grabbing' : 'move';
    onPivotChange(gesture.pivot);
  };
  const move = (event) => {
    if (!gesture || gesture.pointerId !== event.pointerId) return;
    // Recover if release happened while the browser was unfocused.
    if (!(event.buttons & 4)) return finish();
    consume(event);
    const { x, y, pivot } = gesture;
    const dx = event.clientX - x, dy = event.clientY - y;
    gesture.x = event.clientX;
    gesture.y = event.clientY;
    if (!dx && !dy) return;
    const mode = modeFor(event);
    element.style.cursor = mode === 'pan' ? 'grabbing' : 'move';
    if (mode === 'zoom') {
      zoom(pivot, dy * 0.01);
    } else if (mode === 'pan') {
      // Use the grabbed surface's perspective depth, not the model centre's.
      const plane = viewPlane(pivot);
      const before = rayAt(x, y).ray.intersectPlane(plane, new THREE.Vector3());
      const after = rayAt(event.clientX, event.clientY).ray.intersectPlane(plane, new THREE.Vector3());
      if (!before || !after) return;
      const translation = before.sub(after);
      camera.position.add(translation);
      target.add(translation);
      changed();
    } else {
      // Turning the model leaves any straight-on (orthographic) view for perspective.
      onOrbit();
      const height = element.getBoundingClientRect().height;
      const up = camera.up.clone().normalize();
      const offset = camera.position.clone().sub(target);
      const polar = Math.acos(THREE.MathUtils.clamp(offset.normalize().dot(up), -1, 1));
      const yaw = new THREE.Quaternion().setFromAxisAngle(up, -2 * Math.PI * dx / height);
      const right = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 0).applyQuaternion(yaw);
      const pitch = THREE.MathUtils.clamp(-2 * Math.PI * dy / height, 1e-4 - polar, Math.PI - 1e-4 - polar);
      const rotation = new THREE.Quaternion().setFromAxisAngle(right, pitch).multiply(yaw);
      // Rotate eye AND look-at point about the frozen pivot, without a press-time snap.
      camera.position.sub(pivot).applyQuaternion(rotation).add(pivot);
      target.sub(pivot).applyQuaternion(rotation).add(pivot);
      changed();
    }
  };
  const up = (event) => {
    if (gesture?.pointerId !== event.pointerId || (event.buttons & 4)) return;
    consume(event);
    finish();
  };
  const cancel = (event) => {
    if (gesture?.pointerId === event.pointerId) finish();
  };
  const wheel = (event) => {
    if (!enabled) return;
    consume(event);
    if (gesture) return;
    onStart();
    const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? element.clientHeight : 1;
    if (event.deltaY) zoom(anchorAt(event.clientX, event.clientY), event.deltaY * unit * 0.0015);
  };
  const auxiliary = (event) => { if (event.button === 1) consume(event); };
  const listeners = [
    [element, 'pointerdown', down], [element, 'pointermove', move],
    [view, 'pointerup', up], [element, 'pointercancel', cancel],
    [element, 'lostpointercapture', cancel], [view, 'blur', finish],
    [element, 'wheel', wheel], [element, 'auxclick', auxiliary],
    [element, 'mousedown', auxiliary],
  ];
  // Sketch SVG hit targets share the same real input owner. Pointer capture still belongs
  // to the canvas, so pan/orbit/zoom continue across both geometry and empty space.
  if (inputLayer) listeners.push(
    [inputLayer, 'pointerdown', down], [inputLayer, 'pointermove', move],
    [inputLayer, 'wheel', wheel], [inputLayer, 'auxclick', auxiliary],
    [inputLayer, 'mousedown', auxiliary],
  );
  const options = { capture: true, passive: false };
  for (const [owner, name, handler] of listeners) owner.addEventListener(name, handler, options);
  return {
    cancel: finish,
    setEnabled(value) { enabled = Boolean(value); if (!enabled) finish(); },
    dispose() {
      finish();
      for (const [owner, name, handler] of listeners) owner.removeEventListener(name, handler, options);
    },
  };
}
