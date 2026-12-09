import * as THREE from 'three';

// Display layers for reference geometry the viewport draws besides planes (display only: never model triangles, never picked by
// the model ray):
//   marks   construction axes (dashed orange lines, the dashes a constant size on screen) and construction points (a small round
//           marker of constant pixel size); drawn through the bodies like construction planes
//   images  canvases (a textured quad on their plane; Display Through draws them over the bodies) and decals (the triangles of the
//           face they are on, textured with the image wherever its texture coordinates fall inside it)
// The viewport renders `images` with the model and `overlay` (through canvases, marks) in the construction pass.
const COLORS = { normal: 0xe8a23a, live: 0xf2b14a, hover: 0x4da3ff, selected: 0x2f8cff, error: 0xe5534b };
const DASH_PX = 9;
const GAP_PX = 5;
const POINT_PX = 10;

function discTexture() {
  const size = 32;
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const r = Math.hypot(x + 0.5 - size / 2, y + 0.5 - size / 2) / (size / 2);
      const i = (y * size + x) * 4;
      // A light disc with a dark rim: readable on bodies and on the background.
      const inside = r <= 0.62, rim = r > 0.62 && r <= 0.95;
      const value = inside ? 255 : rim ? 40 : 0;
      data[i] = value; data[i + 1] = value; data[i + 2] = value;
      data[i + 3] = r <= 0.95 ? 255 : r <= 1 ? Math.round((1 - (r - 0.95) / 0.05) * 255) : 0;
    }
  }
  const texture = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  texture.needsUpdate = true;
  return texture;
}

const decalVertex = /* glsl */ `
  attribute vec2 decalUv;
  varying vec2 vUv;
  void main() {
    vUv = decalUv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;
const decalFragment = /* glsl */ `
  uniform sampler2D map;
  uniform float opacity;
  varying vec2 vUv;
  void main() {
    if (vUv.x < 0.0 || vUv.x > 1.0 || vUv.y < 0.0 || vUv.y > 1.0) discard;
    vec4 color = texture2D(map, vUv);
    if (color.a * opacity < 0.004) discard;
    gl_FragColor = vec4(color.rgb, color.a * opacity);
    #include <colorspace_fragment>
  }
`;

export function createReferenceLayers({ requestRender = () => {} } = {}) {
  const marks = new THREE.Group();
  marks.name = 'construction-marks';
  const images = new THREE.Group();
  images.name = 'reference-images';
  const overlayImages = new THREE.Group();
  overlayImages.name = 'reference-images-through';
  const disc = discTexture();
  const textures = new Map(); // data URL -> { texture, users }
  let markItems = [];
  let imageItems = [];

  const textureFor = (url) => {
    let entry = textures.get(url);
    if (!entry) {
      const texture = new THREE.TextureLoader().load(url, () => requestRender());
      texture.colorSpace = THREE.SRGBColorSpace;
      texture.minFilter = THREE.LinearFilter;
      texture.generateMipmaps = false;
      entry = { texture };
      textures.set(url, entry);
    }
    return entry.texture;
  };
  const clear = (group) => {
    for (const child of [...group.children]) {
      group.remove(child);
      child.geometry?.dispose();
      child.material?.dispose();
    }
  };

  // items: [{ id, kind: 'axis', a, b, state } | { id, kind: 'point', point, state }]
  function setMarks(items) {
    clear(marks);
    markItems = items;
    for (const item of items) {
      const color = COLORS[item.state] ?? COLORS.normal;
      if (item.kind === 'axis') {
        const geometry = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(...item.a), new THREE.Vector3(...item.b)]);
        const line = new THREE.Line(geometry, new THREE.LineDashedMaterial({ color, dashSize: DASH_PX, gapSize: GAP_PX, depthTest: false, depthWrite: false, transparent: true }));
        line.computeLineDistances();
        line.userData.mark = item;
        Object.assign(line, { name: `construction-axis-${item.id}`, frustumCulled: false, renderOrder: 3 });
        line.raycast = () => {};
        marks.add(line);
      } else {
        const geometry = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(...item.point)]);
        const size = item.state === 'hover' || item.state === 'selected' ? POINT_PX + 2 : POINT_PX;
        const points = new THREE.Points(geometry, new THREE.PointsMaterial({ color, size, sizeAttenuation: false, map: disc, transparent: true, alphaTest: 0.05, depthTest: false, depthWrite: false }));
        Object.assign(points, { name: `construction-point-${item.id}`, frustumCulled: false, renderOrder: 4 });
        points.raycast = () => {};
        marks.add(points);
      }
    }
  }

  // items: [{ id, kind: 'canvas', corners: [tl, tr, br, bl], url, opacity, through, state }
  //        | { id, kind: 'decal', url, opacity, positions: Float32Array (x, y, z per vertex), uvs: Float32Array (s, t per vertex) }]
  function setImages(items) {
    clear(images);
    clear(overlayImages);
    imageItems = items;
    for (const item of items) {
      const map = textureFor(item.url);
      if (item.kind === 'canvas') {
        const [tl, tr, br, bl] = item.corners;
        const geometry = new THREE.BufferGeometry();
        geometry.setAttribute('position', new THREE.Float32BufferAttribute([...bl, ...br, ...tr, ...tl], 3));
        geometry.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 1, 0, 1, 1, 0, 1], 2));
        geometry.setIndex([0, 1, 2, 0, 2, 3]);
        const material = new THREE.MeshBasicMaterial({ map, transparent: true, opacity: item.opacity, side: THREE.DoubleSide, depthWrite: false, depthTest: !item.through,
          polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -2 });
        const mesh = new THREE.Mesh(geometry, material);
        Object.assign(mesh, { name: `canvas-${item.id}`, frustumCulled: false, renderOrder: item.through ? 5 : 1 });
        mesh.raycast = () => {};
        (item.through ? overlayImages : images).add(mesh);
        if (item.state === 'selected' || item.state === 'hover' || item.state === 'live') {
          const outline = new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints([tl, tr, br, bl].map((p) => new THREE.Vector3(...p))),
            new THREE.LineBasicMaterial({ color: item.state === 'live' ? COLORS.live : COLORS[item.state], depthTest: false, depthWrite: false, transparent: true }));
          Object.assign(outline, { frustumCulled: false, renderOrder: 6 });
          outline.raycast = () => {};
          overlayImages.add(outline);
        }
      } else {
        const geometry = new THREE.BufferGeometry();
        geometry.setAttribute('position', new THREE.BufferAttribute(item.positions, 3));
        geometry.setAttribute('decalUv', new THREE.BufferAttribute(item.uvs, 2));
        const material = new THREE.ShaderMaterial({ vertexShader: decalVertex, fragmentShader: decalFragment, uniforms: { map: { value: map }, opacity: { value: item.opacity } },
          transparent: true, depthWrite: false, depthTest: true, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4 });
        const mesh = new THREE.Mesh(geometry, material);
        Object.assign(mesh, { name: `decal-${item.id}`, frustumCulled: false, renderOrder: 2 });
        mesh.raycast = () => {};
        images.add(mesh);
      }
    }
    // Textures no item uses any more are released.
    const used = new Set(items.map((item) => item.url));
    for (const [url, entry] of textures) if (!used.has(url)) { entry.texture.dispose(); textures.delete(url); }
  }

  // Dashes keep their pixel length: the dash pattern is scaled by the world size of a pixel at each axis' middle.
  function update(unitsPerPixel) {
    for (const child of marks.children) {
      if (!child.isLine) continue;
      const { a, b } = child.userData.mark;
      const middle = a.map((value, axis) => (value + b[axis]) / 2);
      child.material.scale = 1 / Math.max(unitsPerPixel(middle), 1e-9);
    }
  }

  return {
    marks, images, overlayImages,
    hasOverlay: () => marks.children.length > 0 || overlayImages.children.length > 0,
    hasImages: () => images.children.length > 0,
    setMarks, setImages, update,
    marksState: () => markItems.map(({ id, kind, state, a, b, point }) => ({ id, kind, state, ...(kind === 'axis' ? { a, b } : { point }) })),
    imagesState: () => imageItems.map(({ id, kind, through, opacity, corners, positions }) => ({ id, kind, through: Boolean(through), opacity, ...(corners ? { corners } : { triangles: positions.length / 9 }) })),
    dispose() {
      clear(marks); clear(images); clear(overlayImages);
      disc.dispose();
      for (const entry of textures.values()) entry.texture.dispose();
      textures.clear();
    },
  };
}
