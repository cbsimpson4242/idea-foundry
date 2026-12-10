import * as THREE from 'three';
import { gridLevel } from './view-orientation.js';

// Fusion-style viewport references: an infinite-looking floor grid on Z = 0, the three
// origin planes, and the coloured origin axes. These are display aids only; they are
// never part of the OCCT model, its mesh, or its history.

export const DEFAULT_EXTENT = 30;
// Compact Fusion-style origin of a constant size on screen: each plane patch is this many CSS pixels along its edges (the axes
// reach 1.25 times as far, 80 px), whatever the zoom and the model's size. 64 px is about the ViewCube's size: big enough to read
// the three colours and patches at a glance, small enough not to cover a small model near world zero. viewport.js turns it into
// world units at the origin's depth every frame (originExtent).
export const ORIGIN_PIXELS = 64;
const ORIGIN_PLANE_COLOR = 0xe8a23a;
const HIGHLIGHT_COLOR = 0x4da3ff;
const ORIGIN_POINT_COLOR = 0xf4f7fa;
const AXIS_COLORS = { x: 0xe5534b, y: 0x57ab5a, z: 0x4c8dff };

const gridVertex = /* glsl */ `
  varying vec3 vWorld;
  void main() {
    vec4 world = modelMatrix * vec4(position, 1.0);
    vWorld = world.xyz;
    gl_Position = projectionMatrix * viewMatrix * world;
  }
`;

// Three nested decades of lines, anti-aliased with screen-space derivatives. Lines too
// dense for the pixel grid fade out instead of moire-ing, and the whole floor fades with
// distance from the orbit target so it reads as endless without a hard edge.
const gridFragment = /* glsl */ `
  uniform float uScale;
  uniform float uFade;
  uniform vec2 uCenter;
  uniform float uNear;
  uniform float uFar;
  uniform vec3 uColor;
  varying vec3 vWorld;

  float lineAt(vec2 point, float spacing) {
    vec2 coord = point / spacing;
    vec2 width = max(fwidth(coord), vec2(1e-6));
    vec2 distanceToLine = abs(fract(coord - 0.5) - 0.5) / width;
    float line = 1.0 - min(min(distanceToLine.x, distanceToLine.y), 1.0);
    return line * (1.0 - smoothstep(0.25, 0.5, max(width.x, width.y)));
  }

  void main() {
    vec2 point = vWorld.xy;
    float minor = 0.2;
    float major = 0.45;
    float strength = max(max(
      lineAt(point, uScale) * minor * (1.0 - uFade),
      lineAt(point, uScale * 10.0) * mix(major, minor, uFade)),
      lineAt(point, uScale * 100.0) * major * uFade);
    float radius = length(point - uCenter);
    float alpha = strength * (1.0 - smoothstep(uNear, uFar, radius));
    if (alpha < 0.003) discard;
    gl_FragColor = vec4(uColor, alpha);
  }
`;

function planeBasis(right, up, normal) {
  return new THREE.Matrix4().makeBasis(new THREE.Vector3(...right), new THREE.Vector3(...up), new THREE.Vector3(...normal));
}

export function createReferences() {
  const group = new THREE.Group();
  group.name = 'viewport-references';

  const gridMaterial = new THREE.ShaderMaterial({
    vertexShader: gridVertex,
    fragmentShader: gridFragment,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    uniforms: {
      uScale: { value: 10 }, uFade: { value: 0 }, uCenter: { value: new THREE.Vector2() },
      uNear: { value: 100 }, uFar: { value: 300 }, uColor: { value: new THREE.Color(0x9fb4c4) },
    },
  });
  const gridGeometry = new THREE.PlaneGeometry(1, 1);
  const grid = new THREE.Mesh(gridGeometry, gridMaterial);
  grid.name = 'floor-grid';
  grid.frustumCulled = false;
  grid.renderOrder = 0;
  group.add(grid);

  // Origin: a compact world-zero reference like Fusion's. Unit-sized amber patches cover
  // the positive quadrant of each coordinate plane, with coloured axes and a small light
  // point at the corner. Scaled together by setExtent() to a constant size on screen; never by model size. Drawn
  // without depth testing so it stays readable through a body that overlaps world zero,
  // and made unpickable so it never intercepts picking or dimension handles.
  const origin = new THREE.Group();
  origin.name = 'origin';
  const noPick = () => {};
  const planeGeometry = new THREE.PlaneGeometry(1, 1).translate(0.5, 0.5, 0);
  const outlineGeometry = new THREE.BufferGeometry().setFromPoints(
    [[0, 0], [1, 0], [1, 1], [0, 1]].map(([x, y]) => new THREE.Vector3(x, y, 0)));
  const fillMaterials = {};
  const outlineMaterials = {};
  const planes = {
    XY: planeBasis([1, 0, 0], [0, 1, 0], [0, 0, 1]),
    XZ: planeBasis([1, 0, 0], [0, 0, 1], [0, -1, 0]),
    YZ: planeBasis([0, 1, 0], [0, 0, 1], [1, 0, 0]),
  };
  for (const [name, basis] of Object.entries(planes)) {
    // One material pair per plane so a hovered/chosen plane can be highlighted alone.
    fillMaterials[name] = new THREE.MeshBasicMaterial({ color: ORIGIN_PLANE_COLOR, transparent: true, opacity: 0.32, side: THREE.DoubleSide, depthWrite: false, depthTest: false });
    outlineMaterials[name] = new THREE.LineBasicMaterial({ color: ORIGIN_PLANE_COLOR, transparent: true, opacity: 0.75, depthWrite: false, depthTest: false });
    for (const object of [new THREE.Mesh(planeGeometry, fillMaterials[name]), new THREE.LineLoop(outlineGeometry, outlineMaterials[name])]) {
      object.name = `origin-plane-${name}${object.isMesh ? '' : '-outline'}`;
      object.matrixAutoUpdate = false;
      object.matrix.copy(basis);
      object.renderOrder = 1;
      object.raycast = noPick;
      origin.add(object);
    }
  }
  const axisGeometries = [];
  const axisMaterials = [];
  for (const [axis, color] of Object.entries(AXIS_COLORS)) {
    const end = new THREE.Vector3(axis === 'x' ? 1.25 : 0, axis === 'y' ? 1.25 : 0, axis === 'z' ? 1.25 : 0);
    const geometry = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), end]);
    const material = new THREE.LineBasicMaterial({ color, depthWrite: false, depthTest: false });
    const line = new THREE.Line(geometry, material);
    line.name = `origin-axis-${axis.toUpperCase()}`;
    line.renderOrder = 2;
    line.raycast = noPick;
    axisGeometries.push(geometry);
    axisMaterials.push(material);
    origin.add(line);
  }
  const pointGeometry = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3()]);
  const pointMaterial = new THREE.PointsMaterial({ color: ORIGIN_POINT_COLOR, size: 4, sizeAttenuation: false, depthWrite: false, depthTest: false });
  const point = new THREE.Points(pointGeometry, pointMaterial);
  point.name = 'origin-point';
  point.renderOrder = 3;
  point.raycast = noPick;
  origin.add(point);
  group.add(origin);

  return {
    group,
    grid,
    origin,
    // Grid and origin (planes + axes) toggle independently.
    setVisible({ grid: showGrid, origin: showOrigin }) {
      grid.visible = Boolean(showGrid);
      origin.visible = Boolean(showOrigin);
    },
    // Fusion-style plane highlight while choosing a Box placement plane.
    setHighlight(name) {
      for (const plane of Object.keys(planes)) {
        const on = plane === name;
        fillMaterials[plane].color.setHex(on ? HIGHLIGHT_COLOR : ORIGIN_PLANE_COLOR);
        fillMaterials[plane].opacity = on ? 0.5 : 0.32;
        outlineMaterials[plane].color.setHex(on ? HIGHLIGHT_COLOR : ORIGIN_PLANE_COLOR);
        outlineMaterials[plane].opacity = on ? 1 : 0.75;
      }
    },
    // Edge length of each origin patch from world zero, in world units (viewport.js keeps it a constant size on screen).
    setExtent(size) {
      origin.scale.setScalar(Math.max(size, 1e-3));
    },
    // Follow the orbit target and zoom so the grid always has usable spacing.
    updateGrid(cameraDistance, target) {
      const { scale, fade } = gridLevel(cameraDistance);
      const uniforms = gridMaterial.uniforms;
      uniforms.uScale.value = scale;
      uniforms.uFade.value = fade;
      uniforms.uCenter.value.set(target.x, target.y);
      uniforms.uNear.value = cameraDistance * 1.2;
      uniforms.uFar.value = cameraDistance * 3.2;
      grid.position.set(target.x, target.y, 0);
      grid.scale.setScalar(cameraDistance * 7);
    },
    dispose() {
      gridGeometry.dispose();
      gridMaterial.dispose();
      planeGeometry.dispose();
      outlineGeometry.dispose();
      Object.values(fillMaterials).forEach((material) => material.dispose());
      Object.values(outlineMaterials).forEach((material) => material.dispose());
      axisGeometries.forEach((geometry) => geometry.dispose());
      axisMaterials.forEach((material) => material.dispose());
      pointGeometry.dispose();
      pointMaterial.dispose();
    },
  };
}
