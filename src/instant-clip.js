// The viewport side of instant previews (instant-preview.js): the fragment test that cuts the proxy's regions out of what is drawn,
// and the overlay that draws the proxy's own surface and lines. three.js only; the region maths is instant-preview.js insideRegion,
// which this GLSL mirrors line for line.
//
// Materials are patched once (patchInstantClip) and then cost one uniform test per fragment while no proxy shows. Three kinds:
//   'body'  the model's materials: a fragment is tested only when its vertex carries instantBody = 1 (the proxy's body; the
//           viewport fills that attribute when a proxy starts), so other bodies are never cut.
//   'all'   the model's crease and outline lines: every fragment is tested (lines carry no body).
//   'own'   the proxy's own surface and lines: instantOwn is the region (1-based) a vertex belongs to, which it is not cut by
//           (it lies on that region's boundary); every other region still cuts it, so rounded edges that meet show the body minus
//           all of them.
import * as THREE from 'three';
import { MAX_INSTANT_REGIONS, POLY_WIDTH, REGION_VEC4 } from './instant-preview.js';

const SLOTS = MAX_INSTANT_REGIONS * REGION_VEC4;

// A prism region's polygon edges live in a float texture (instant-preview.js packPolygons), POLY_WIDTH texels a row.
const polyTexture = (data, rows = 1) => {
  const texture = new THREE.DataTexture(data, POLY_WIDTH, rows, THREE.RGBAFormat, THREE.FloatType);
  texture.minFilter = THREE.NearestFilter;
  texture.magFilter = THREE.NearestFilter;
  texture.generateMipmaps = false;
  texture.needsUpdate = true;
  return texture;
};

export function createInstantUniforms() {
  return { instantCount: { value: 0 }, instantData: { value: new Float32Array(SLOTS * 4) }, instantPoly: { value: polyTexture(new Float32Array(POLY_WIDTH * 4)) } };
}

const TAG = { body: 'instantBody', own: 'instantOwn' };

const fragmentPars = (mode) => `
uniform int instantCount;
uniform vec4 instantData[ ${SLOTS} ];
uniform highp sampler2D instantPoly;
varying vec3 vInstantWorld;
${mode === 'all' ? '' : 'varying float vInstantTag;'}
bool instantInPrism( int b, vec3 rel ) {
  vec4 d1 = instantData[ b + 1 ];
  vec4 d2 = instantData[ b + 2 ];
  vec4 d3 = instantData[ b + 3 ];
  vec4 d4 = instantData[ b + 4 ];
  float e = d3.w;
  float z = dot( rel, d1.xyz );
  if ( z < d1.w - e || z > d2.w + e ) return false;
  vec2 p = vec2( dot( rel, d2.xyz ), dot( rel, d3.xyz ) );
  int start = int( d4.x + 0.5 );
  int count = int( d4.y + 0.5 );
  bool inside = false;
  float near = 1e30;
  for ( int k = 0; k < 4096; k ++ ) {
    if ( k >= count ) break;
    int at = start + k;
    vec4 s = texelFetch( instantPoly, ivec2( at % ${POLY_WIDTH}, at / ${POLY_WIDTH} ), 0 );
    if ( ( s.y > p.y ) != ( s.w > p.y ) && p.x < ( s.z - s.x ) * ( p.y - s.y ) / ( s.w - s.y ) + s.x ) inside = !inside;
    vec2 ab = s.zw - s.xy;
    float h = clamp( dot( p - s.xy, ab ) / max( dot( ab, ab ), 1e-20 ), 0.0, 1.0 );
    near = min( near, length( p - s.xy - ab * h ) );
  }
  return inside || near <= e;
}
bool instantInside( int i, vec3 q ) {
  int b = i * ${REGION_VEC4};
  vec4 d0 = instantData[ b ];
  vec4 d6 = instantData[ b + 6 ];
  vec3 rel = q - d0.xyz;
  if ( dot( rel, rel ) > d6.y * d6.y ) return false;
  if ( d0.w > 2.5 ) return instantInPrism( b, rel );
  vec4 d1 = instantData[ b + 1 ];
  vec4 d2 = instantData[ b + 2 ];
  vec4 d3 = instantData[ b + 3 ];
  float t0; float t2; float e0; float e2;
  if ( d0.w < 0.5 ) {
    vec4 d4 = instantData[ b + 4 ];
    vec4 d5 = instantData[ b + 5 ];
    t0 = dot( rel, d2.xyz ); t2 = dot( rel, d3.xyz ); e0 = d2.w; e2 = d3.w;
    if ( dot( d4.xyz, q ) > d4.w || dot( d5.xyz, q ) > d5.w ) return false;
  } else {
    float z = dot( rel, d1.xyz );
    vec3 radial = rel - z * d1.xyz;
    float x = length( radial ) - d1.w;
    t0 = d2.x * x + d2.y * z; t2 = d2.z * x + d2.w * z; e0 = d3.x; e2 = d3.y;
    if ( d0.w > 1.5 ) {
      vec4 d4 = instantData[ b + 4 ];
      vec4 d5 = instantData[ b + 5 ];
      float angle = atan( dot( radial, d5.xyz ), dot( radial, d4.xyz ) );
      if ( angle < 0.0 ) angle += 6.283185307179586;
      if ( angle > d4.w + d5.w && angle < 6.283185307179586 - d5.w ) return false;
    }
  }
  float t1 = 1.0 - t0 - t2;
  if ( t0 < -e0 || t2 < -e2 || t1 < 0.0 ) return false;
  return t1 * t1 >= d6.x * max( t0, 0.0 ) * max( t2, 0.0 );
}
`;

const fragmentTest = (mode) => `
if ( instantCount > 0${mode === 'body' ? ' && vInstantTag > 0.5' : ''} ) {
  for ( int i = 0; i < ${MAX_INSTANT_REGIONS}; i ++ ) {
    if ( i >= instantCount ) break;
    ${mode === 'own' ? 'if ( abs( float( i + 1 ) - vInstantTag ) < 0.5 ) continue;' : ''}
    if ( instantInside( i, vInstantWorld ) ) discard;
  }
}
`;

const patched = new WeakSet();

// Adds the region test to a built-in material (any that includes three's clipping chunks), keeping an onBeforeCompile it has.
export function patchInstantClip(material, uniforms, mode = 'body') {
  if (!material || patched.has(material)) return material;
  patched.add(material);
  const previous = material.onBeforeCompile;
  material.onBeforeCompile = (shader, renderer) => {
    previous?.call(material, shader, renderer);
    shader.uniforms.instantCount = uniforms.instantCount;
    shader.uniforms.instantData = uniforms.instantData;
    shader.uniforms.instantPoly = uniforms.instantPoly;
    const tag = TAG[mode];
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\nvarying vec3 vInstantWorld;${tag ? `\nattribute float ${tag};\nvarying float vInstantTag;` : ''}`)
      .replace('#include <project_vertex>', `#include <project_vertex>\nvInstantWorld = ( modelMatrix * vec4( transformed, 1.0 ) ).xyz;${tag ? `\nvInstantTag = ${tag};` : ''}`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <clipping_planes_pars_fragment>', `#include <clipping_planes_pars_fragment>\n${fragmentPars(mode)}`)
      .replace('#include <clipping_planes_fragment>', `#include <clipping_planes_fragment>\n${fragmentTest(mode)}`);
  };
  const key = material.customProgramCacheKey.bind(material);
  material.customProgramCacheKey = () => `${key()}|instant-${mode}`;
  material.needsUpdate = true;
  return material;
}

// The proxy's own surface and lines, as children of the model (drawn in the model pass, depth-tested with it).
export function createInstantOverlay({ uniforms, bodyMaterial, lineMaterial }) {
  const group = new THREE.Group();
  group.visible = false;
  const surfaceMaterial = patchInstantClip(bodyMaterial.clone(), uniforms, 'own');
  const edgeMaterial = patchInstantClip(lineMaterial.clone(), uniforms, 'own');
  const surface = new THREE.Mesh(new THREE.BufferGeometry(), surfaceMaterial);
  const lines = new THREE.LineSegments(new THREE.BufferGeometry(), edgeMaterial);
  // `proxy.tint`: the new faces tinted as the command tints its own faces on the exact preview (the viewport's selection blue).
  const tintMaterial = patchInstantClip(new THREE.MeshBasicMaterial({ color: 0x2f8cff, transparent: true, opacity: 0.5, side: THREE.DoubleSide,
    depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }), uniforms, 'own');
  const tint = new THREE.Mesh(surface.geometry, tintMaterial);
  tint.renderOrder = 2;
  for (const object of [surface, lines, tint]) { object.frustumCulled = false; object.raycast = () => {}; group.add(object); }
  let triangles = 0;
  // The overlay looks like the body it belongs to: colour, draft transparency, analysis clipping and line style follow.
  const sync = () => {
    // A program changes only with transparency or depth testing; everything else is a uniform.
    const recompile = surfaceMaterial.transparent !== bodyMaterial.transparent || edgeMaterial.depthTest !== lineMaterial.depthTest;
    surfaceMaterial.color.copy(bodyMaterial.color);
    tintMaterial.clippingPlanes = bodyMaterial.clippingPlanes;
    for (const key of ['transparent', 'opacity', 'roughness', 'metalness', 'polygonOffset', 'polygonOffsetFactor', 'polygonOffsetUnits']) surfaceMaterial[key] = bodyMaterial[key];
    surfaceMaterial.clippingPlanes = bodyMaterial.clippingPlanes;
    edgeMaterial.color.copy(lineMaterial.color);
    edgeMaterial.depthTest = lineMaterial.depthTest;
    edgeMaterial.clippingPlanes = lineMaterial.clippingPlanes;
    if (recompile) { surfaceMaterial.needsUpdate = true; edgeMaterial.needsUpdate = true; }
  };
  const replace = (object, attributes) => {
    object.geometry.dispose();
    const geometry = new THREE.BufferGeometry();
    for (const [name, array, size] of attributes) geometry.setAttribute(name, new THREE.BufferAttribute(array, size));
    object.geometry = geometry;
  };
  return {
    group,
    get triangles() { return group.visible ? triangles : 0; },
    sync,
    // proxy: { count, regions, poly, surface: { positions, normals, own }, lines: { positions, own } } or null. A proxy that only
    // replaces the mesh (face-proxy.js) has no regions, surface or lines: nothing is cut and nothing drawn over the model.
    update(proxy) {
      if (!proxy) {
        uniforms.instantCount.value = 0;
        group.visible = false;
        triangles = 0;
        return;
      }
      const data = uniforms.instantData.value;
      data.fill(0);
      if (proxy.regions) data.set(proxy.regions.subarray(0, Math.min(proxy.regions.length, data.length)));
      uniforms.instantCount.value = proxy.regions ? Math.min(proxy.count ?? 0, MAX_INSTANT_REGIONS) : 0;
      if (proxy.poly?.length) {
        const rows = Math.max(1, Math.ceil(proxy.poly.length / 4 / POLY_WIDTH));
        const texels = new Float32Array(rows * POLY_WIDTH * 4);
        texels.set(proxy.poly);
        uniforms.instantPoly.value.dispose();
        uniforms.instantPoly.value = polyTexture(texels, rows);
      }
      const empty = new Float32Array(0);
      replace(surface, [['position', proxy.surface?.positions ?? empty, 3], ['normal', proxy.surface?.normals ?? empty, 3], ['instantOwn', proxy.surface?.own ?? empty, 1]]);
      replace(lines, [['position', proxy.lines?.positions ?? empty, 3], ['instantOwn', proxy.lines?.own ?? empty, 1]]);
      tint.geometry = surface.geometry;
      tint.visible = Boolean(proxy.tint);
      triangles = ((proxy.surface?.positions.length ?? 0) / 9) * (tint.visible ? 2 : 1);
      sync();
      group.visible = true;
    },
    dispose() { surface.geometry.dispose(); lines.geometry.dispose(); surfaceMaterial.dispose(); edgeMaterial.dispose(); tintMaterial.dispose(); uniforms.instantPoly.value.dispose(); },
  };
}
