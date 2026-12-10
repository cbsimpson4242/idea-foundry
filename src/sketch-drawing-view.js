// The GPU side of finished sketches (sketch-drawing.js builds the buffers): one mesh, one draw call, drawn by the viewport in its
// own last pass without depth testing, so the sketches lie over the model and its references as the SVG layer did. The camera
// moves nothing here: the vertex shader projects the points and widens curves and marks to their CSS pixel sizes on screen, so a
// camera frame costs one draw call and no JavaScript per curve. Never picked (pointer targets stay in the SVG layer).
import * as THREE from 'three';

const vertexShader = /* glsl */`
attribute vec3 other;
attribute vec4 shape;
attribute vec3 dash;
attribute vec4 color;
uniform vec2 resolution; // drawing buffer, device pixels
uniform float pixelRatio;
varying vec4 vColor;
varying vec2 vCorner;
varying float vKind;
varying float vWidth;
varying float vRadius;
varying vec3 vDash;
// A segment end behind the camera is moved along the segment to just in front of it (as three.js LineMaterial does).
void trimSegment(const in vec4 start, inout vec4 end) {
  float a = projectionMatrix[2][2];
  float b = projectionMatrix[3][2];
  float nearEstimate = -0.5 * b / a;
  float alpha = (nearEstimate - start.z) / (end.z - start.z);
  end.xyz = mix(start.xyz, end.xyz, alpha);
}
void main() {
  vColor = color;
  vKind = shape.x;
  vWidth = shape.w;
  vRadius = other.x;
  vCorner = vec2(0.0);
  vDash = vec3(0.0);
  vec4 here = modelViewMatrix * vec4(position, 1.0);
  if (shape.x < 0.5) { gl_Position = projectionMatrix * here; return; }
  vec2 toClip = 2.0 * pixelRatio / resolution;
  if (shape.x > 1.5) {
    // A point mark: a square around the centre, its half size the ring's outer edge plus a pixel for smoothing.
    float halfSize = other.x + 0.5 * shape.w + 1.0;
    vec4 clip = projectionMatrix * here;
    vCorner = shape.yz * halfSize;
    clip.xy += vCorner * toClip * clip.w;
    gl_Position = clip;
    return;
  }
  vec4 there = modelViewMatrix * vec4(other, 1.0);
  if (projectionMatrix[2][3] == -1.0) {
    if (here.z >= 0.0 && there.z < 0.0) trimSegment(there, here);
    else if (there.z >= 0.0 && here.z < 0.0) trimSegment(here, there);
  }
  vec4 clip = projectionMatrix * here;
  vec4 clipOther = projectionMatrix * there;
  vec2 screen = clip.xy / clip.w * resolution;
  vec2 screenOther = clipOther.xy / clipOther.w * resolution;
  vec2 dir = shape.z < 0.5 ? screenOther - screen : screen - screenOther;
  dir = length(dir) > 1e-6 ? normalize(dir) : vec2(1.0, 0.0);
  vec2 normal = vec2(-dir.y, dir.x);
  clip.xy += normal * shape.y * 0.5 * shape.w * toClip * clip.w;
  gl_Position = clip;
  // CSS pixels per world unit at this point's depth: dashes keep their screen length as the view zooms.
  vDash = vec3(dash.x * projectionMatrix[1][1] * 0.5 * resolution.y / pixelRatio / clip.w, dash.y, dash.z);
}`;

const fragmentShader = /* glsl */`
varying vec4 vColor;
varying vec2 vCorner;
varying float vKind;
varying float vWidth;
varying float vRadius;
varying vec3 vDash;
void main() {
  float alpha = vColor.a;
  if (vKind > 1.5) {
    // A ring: the circle of radius vRadius stroked vWidth wide, its edges smoothed over a pixel.
    float cover = clamp(0.5 * vWidth + 0.5 - abs(length(vCorner) - vRadius), 0.0, 1.0);
    if (cover <= 0.0) discard;
    alpha *= cover;
  } else if (vKind > 0.5 && vDash.y > 0.0) {
    if (mod(vDash.x, vDash.y + vDash.z) > vDash.y) discard;
  }
  gl_FragColor = vec4(vColor.rgb, alpha);
}`;

export function createSketchDrawingView() {
  const material = new THREE.ShaderMaterial({
    vertexShader, fragmentShader,
    uniforms: { resolution: { value: new THREE.Vector2(1, 1) }, pixelRatio: { value: 1 } },
    transparent: true, depthTest: false, depthWrite: false, side: THREE.DoubleSide,
  });
  const mesh = new THREE.Mesh(new THREE.BufferGeometry(), material);
  mesh.name = 'sketch-drawing';
  mesh.frustumCulled = false;
  mesh.raycast = () => {};
  mesh.visible = false;
  let shown = false;
  const size = new THREE.Vector2();
  return {
    mesh,
    get shown() { return shown; },
    // `merged`: mergeChunks' arrays, or null for nothing. Replaces the geometry (one upload).
    set(merged) {
      mesh.geometry.dispose();
      const geometry = new THREE.BufferGeometry();
      if (merged) {
        geometry.setAttribute('position', new THREE.BufferAttribute(merged.position, 3));
        geometry.setAttribute('other', new THREE.BufferAttribute(merged.other, 3));
        geometry.setAttribute('shape', new THREE.BufferAttribute(merged.shape, 4));
        geometry.setAttribute('dash', new THREE.BufferAttribute(merged.dash, 3));
        geometry.setAttribute('color', new THREE.BufferAttribute(merged.color, 4, true));
        geometry.setIndex(new THREE.BufferAttribute(merged.index, 1));
      }
      mesh.geometry = geometry;
      shown = Boolean(merged);
    },
    // Before its pass: the canvas size the widths are measured on.
    prepare(renderer) {
      renderer.getDrawingBufferSize(size);
      material.uniforms.resolution.value.copy(size);
      material.uniforms.pixelRatio.value = renderer.getPixelRatio();
    },
    dispose() { mesh.geometry.dispose(); material.dispose(); },
  };
}
