import * as THREE from 'three';

// A small stand-alone WebGL view of one library revision's real tessellated geometry (from the exact worker), used to look at a
// search result or library entry. It owns its own renderer and never touches the modeling viewport.
export function createMiniPreview(host, { width = 240, height = 170 } = {}) {
  const canvas = document.createElement('canvas');
  canvas.className = 'mini-preview';
  canvas.width = width; canvas.height = height;
  canvas.setAttribute('role', 'img');
  canvas.setAttribute('aria-label', 'Preview of the selected library component');
  host.append(canvas);
  let renderer = null;
  try { renderer = new THREE.WebGLRenderer({ canvas, antialias: true }); } catch { /* a context-less browser still gets the metrics */ }
  renderer?.setClearColor(0x252b34);
  renderer?.setSize(width, height, false);
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(35, width / height, 0.01, 1e6);
  scene.add(new THREE.HemisphereLight(0xffffff, 0x445566, 1.4));
  const key = new THREE.DirectionalLight(0xffffff, 1.2); key.position.set(1, -1.5, 2); scene.add(key);
  const material = new THREE.MeshStandardMaterial({ color: 0xa4b7cf, roughness: 0.6, metalness: 0.05 });
  let model = null;
  const clear = () => {
    if (model) { scene.remove(model); model.geometry.dispose(); model = null; }
    canvas.dataset.triangles = '0';
    renderer?.render(scene, camera);
  };
  return {
    canvas,
    show(mesh) {
      clear();
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute('position', new THREE.Float32BufferAttribute(mesh.vertices, 3));
      geometry.setAttribute('normal', new THREE.Float32BufferAttribute(mesh.normals, 3));
      geometry.setIndex(new THREE.Uint32BufferAttribute(mesh.triangles, 1));
      geometry.computeBoundingSphere();
      model = new THREE.Mesh(geometry, material);
      scene.add(model);
      const { center, radius } = geometry.boundingSphere;
      const distance = Math.max(radius, 1e-6) / Math.sin(THREE.MathUtils.degToRad(camera.fov / 2)) * 1.15;
      camera.up.set(0, 0, 1);
      camera.position.set(center.x + distance * 0.6, center.y - distance * 0.75, center.z + distance * 0.55);
      camera.near = distance / 100; camera.far = distance * 10; camera.updateProjectionMatrix();
      camera.lookAt(center);
      canvas.dataset.triangles = String(mesh.triangles.length / 3);
      renderer?.render(scene, camera);
    },
    clear,
    // After the canvas is moved in the DOM, draw the current model again.
    redraw() { renderer?.render(scene, camera); },
    dispose() { clear(); material.dispose(); renderer?.dispose(); canvas.remove(); },
  };
}
