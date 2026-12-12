import * as THREE from 'three';
import { MATCAP_HIGHLIGHT, STYLE_LOOK, isDisplayStyle } from './display-style.js';
import { createAppearancePaints } from './appearance-view.js';
import { createAnalysisView } from './analysis-view.js';
import { createMouseNavigation } from './mouse-navigation.js';
import { createProjectionCamera } from './projection-camera.js';
import { roundOutlineSegments } from './round-outline.js';
import { creaseSegments } from './crease-edges.js';
import { createInstantOverlay, createInstantUniforms, patchInstantClip } from './instant-clip.js';
import { createReferences, ORIGIN_PIXELS } from './reference-geometry.js';
import { createReferenceLayers } from './reference-layers.js';
import { faceKey } from './face-selection.js';
import { PLANE_NAMES, frameOf, planePoint, samePlane, toPlaneCoordinates } from './frames.js';
import { HOME_DIRECTION, gridLevel, isFaceDirection, normalizeViewDirection, interpolateDirection, sketchViewPose } from './view-orientation.js';
import { frameCounters, tally } from './frame-counters.js';
import { buildScreenIndex, projectPoints, screenTriangles } from './screen-pick.js';
import { chooseSupport, supportPickOptions } from './support-pick.js';
import { bodyPickable, pickableMesh } from './hidden-pick.js';
import { createSketchDrawingView } from './sketch-drawing-view.js';

const DEFAULT_CAMERA = [100, -140, 100];
const VIEW_ANIMATION_MS = 280;
const BODY_COLOR = 0xa4a9b0;
const SELECTED_COLOR = 0x5b91dd;
const TOOL_COLOR = 0xe39a3b; // Combine's tool bodies, against the blue target

function storedEdgeSegments(records) {
  let count = 0;
  for (const edge of records) {
    const n = edge.points?.length ?? 0;
    if (n >= 6) count += (n / 3 - 1) * 6;
  }
  const out = new Float32Array(count);
  let w = 0;
  for (const edge of records) {
    const p = edge.points;
    if (!p || p.length < 6) continue;
    for (let i = 0; i + 5 < p.length; i += 3) {
      out[w++] = p[i]; out[w++] = p[i + 1]; out[w++] = p[i + 2];
      out[w++] = p[i + 3]; out[w++] = p[i + 4]; out[w++] = p[i + 5];
    }
  }
  return out;
}

// The crease lines of a viewport geometry: exactly `new THREE.EdgesGeometry(geometry, thresholdAngle)` (crease-edges.js), which
// is used itself for any input the fast extractor declines.
export function creaseGeometry(geometry, thresholdAngle) {
  const segments = creaseSegments(geometry.getAttribute('position').array, geometry.getIndex()?.array ?? null, thresholdAngle);
  if (!segments) return new THREE.EdgesGeometry(geometry, thresholdAngle);
  const lines = new THREE.BufferGeometry();
  lines.setAttribute('position', new THREE.BufferAttribute(segments, 3));
  return lines;
}

const segmentGeometry = (segments) => {
  const lines = new THREE.BufferGeometry();
  lines.setAttribute('position', new THREE.BufferAttribute(segments, 3));
  return lines;
};

export function geometryFromMesh({ vertices, normals, triangles }) {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geometry.setIndex(new THREE.Uint32BufferAttribute(triangles, 1));
  geometry.computeBoundingSphere();
  geometry.computeBoundingBox();
  return geometry;
}

// Triangle ranges [[start, count], ...] covering face records `pieces` ({ start, count }, in triangles), ascending, with touching
// or overlapping ranges merged: what a tint layer draws (as index groups over the model's own buffers) instead of copied triangles.
export function tintRanges(pieces) {
  const sorted = pieces.filter((piece) => piece.count > 0).map((piece) => [piece.start, piece.count]).sort((a, b) => a[0] - b[0]);
  const out = [];
  for (const [start, count] of sorted) {
    const last = out.at(-1);
    if (last && start <= last[0] + last[1]) last[1] = Math.max(last[1], start + count - last[0]);
    else out.push([start, count]);
  }
  return out;
}

const localRay = new THREE.Ray();
const inverseWorld = new THREE.Matrix4();
const boundsSphere = new THREE.Sphere();
const sphereHit = new THREE.Vector3();
const cornerA = new THREE.Vector3();
const cornerB = new THREE.Vector3();
const cornerC = new THREE.Vector3();
const localHit = new THREE.Vector3();
const worldHit = new THREE.Vector3();
// Three.js' Mesh.raycast (and Raycaster.intersectObject's sort) of `object` restricted to `triangles` (ascending triangle numbers):
// the same bounding-volume early outs, material sides, groups, distances and order, so when `triangles` holds every triangle the
// ray can meet (screen-pick.js) the hits are the ones a raycast over the whole geometry returns, with the fields picking reads.
// -> [{ distance, point, object, faceIndex }] nearest first, or null when the groups overlap or are out of order.
export function raycastTriangles(raycaster, object, triangles) {
  const { geometry: shape, material: paint, matrixWorld } = object;
  const out = [];
  if (paint === undefined) return out;
  if (shape.boundingSphere === null) shape.computeBoundingSphere();
  boundsSphere.copy(shape.boundingSphere).applyMatrix4(matrixWorld);
  localRay.copy(raycaster.ray).recast(raycaster.near);
  if (boundsSphere.containsPoint(localRay.origin) === false) {
    if (localRay.intersectSphere(boundsSphere, sphereHit) === null) return out;
    if (localRay.origin.distanceToSquared(sphereHit) > (raycaster.far - raycaster.near) ** 2) return out;
  }
  inverseWorld.copy(matrixWorld).invert();
  localRay.copy(raycaster.ray).applyMatrix4(inverseWorld);
  if (shape.boundingBox !== null && localRay.intersectsBox(shape.boundingBox) === false) return out;
  const index = shape.index;
  const position = shape.attributes.position;
  const range = shape.drawRange;
  const total = index ? index.count : position.count;
  const groups = Array.isArray(paint) ? shape.groups : null;
  if (groups) for (let at = 1; at < groups.length; at++) if (groups[at].start < groups[at - 1].start + groups[at - 1].count) return null;
  let group = 0;
  for (const triangle of triangles) {
    const j = triangle * 3;
    let start, end, side;
    if (groups) {
      while (group < groups.length && j >= groups[group].start + groups[group].count) group++;
      if (group >= groups.length) break;
      const { start: from, count, materialIndex } = groups[group];
      start = Math.max(from, range.start);
      end = Math.min(total, Math.min(from + count, range.start + range.count));
      side = paint[materialIndex].side;
    } else {
      start = Math.max(0, range.start);
      end = Math.min(total, range.start + range.count);
      side = paint.side;
    }
    if (j < start || j >= end || (j - start) % 3) continue;
    cornerA.fromBufferAttribute(position, index ? index.getX(j) : j);
    cornerB.fromBufferAttribute(position, index ? index.getX(j + 1) : j + 1);
    cornerC.fromBufferAttribute(position, index ? index.getX(j + 2) : j + 2);
    const met = side === THREE.BackSide ? localRay.intersectTriangle(cornerC, cornerB, cornerA, true, localHit)
      : localRay.intersectTriangle(cornerA, cornerB, cornerC, side === THREE.FrontSide, localHit);
    if (met === null) continue;
    worldHit.copy(localHit).applyMatrix4(matrixWorld);
    const distance = raycaster.ray.origin.distanceTo(worldHit);
    if (distance < raycaster.near || distance > raycaster.far) continue;
    out.push({ distance, point: worldHit.clone(), object, faceIndex: triangle });
  }
  return out.sort((a, b) => a.distance - b.distance);
}

// The origin is a compact world-zero reference of a constant size on screen (ORIGIN_PIXELS), like the origin triad of other CAD
// tools: its patch edge in world units is that many pixels at the origin's depth (`unitsPerPixel` there), so it looks the same
// zoomed in or out and on any model; it never follows the model's size.
export function originExtent(unitsPerPixel) {
  return ORIGIN_PIXELS * (Number.isFinite(unitsPerPixel) && unitsPerPixel > 0 ? unitsPerPixel : 0);
}
// While a command waits for a plane (setPlanePicking), the origin patches are larger and follow the zoom: a fixed share of the
// camera distance (about a fifth of the view's height), never smaller than PLANE_PICK_MIN mm, so they stay easy to see and click
// however far out the view is. Never smaller than the compact origin either (`compact`, its extent at that moment).
const PLANE_PICK_SCALE = 0.15;
const PLANE_PICK_MIN = 6;
export function planePickExtent(cameraDistance, compact = 0) {
  return Math.max(PLANE_PICK_MIN, cameraDistance * PLANE_PICK_SCALE, compact);
}

// `onViewChange({ moved })` runs after every frame drawn; `moved` says whether the camera or the canvas size changed since the
// previous one (a frame for a highlight or a new mesh alone does not move anything drawn over the canvas).
export function createViewport(container, onViewChange = () => {}) {
  // A stencil buffer: Section Analysis fills a cut on the GPU while its exact caps are computed (analysis-view.js).
  const renderer = new THREE.WebGLRenderer({ antialias: true, stencil: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.setClearColor(0x0a0a0c);
  renderer.domElement.dataset.displayStyle = 'shaded';
  // Model and viewport references render in separate passes so the triangle counter
  // below keeps meaning "kernel triangles drawn", whatever aids are visible.
  renderer.localClippingEnabled = true;
  renderer.autoClear = false;
  renderer.info.autoReset = false;
  renderer.domElement.setAttribute('aria-label', 'OCCT viewport');
  container.append(renderer.domElement);

  const scene = new THREE.Scene();
  let geometry = null;
  const emptyGeometry = new THREE.BufferGeometry();
  // Offset the model slightly back in depth so the Z = 0 floor and XY plane never
  // z-fight with a box base sitting exactly on them.
  const material = new THREE.MeshStandardMaterial({ color: BODY_COLOR, roughness: 0.7, metalness: 0.05, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 });
  // Selected bodies are drawn blue (Fusion's selection colour) through a second material.
  const selectedMaterial = material.clone();
  selectedMaterial.color.setHex(SELECTED_COLOR);
  const toolMaterial = material.clone();
  const maskedMaterial=material.clone();maskedMaterial.colorWrite=false;maskedMaterial.depthWrite=false;
  toolMaterial.color.setHex(TOOL_COLOR);
  let selectedBodies = new Set();
  let toolBodies = new Set();
  const model = new THREE.Mesh(emptyGeometry, material);
  // Combine picks the bodies before the operation, even when its preview consumes
  // tools or the entire target. This separate raycast mesh is never rendered.
  const bodyPickModel = new THREE.Mesh(emptyGeometry, material);
  // Picking through solids needs back faces too; the lit display keeps normal front-face culling.
  const selectionPickMaterial = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide });
  const selectionPickModel = new THREE.Mesh(emptyGeometry, selectionPickMaterial);
  let bodyPickMesh = null;
  let bodyPickGeometry = null;
  // Hidden bodies (hidden-pick.js): nothing a pick meets belongs to one. The displayed mesh and the body pick mesh are stripped of
  // them, and every record list a picker is handed skips them. `bodyPickSource` is the pick mesh as the command gave it.
  let hiddenBodies = new Set();
  let bodyPickSource = null;
  const pickable = (body) => bodyPickable(hiddenBodies, body);
  model.visible = false;
  scene.add(model);
  // Fusion draws body edges as thin dark lines; they never count as model triangles.
  const edgeMaterial = new THREE.LineBasicMaterial({ color: 0x1b2028 });
  const edges = new THREE.LineSegments(emptyGeometry, edgeMaterial);
  edges.raycast = () => {};
  model.add(edges);
  let edgeGeometry = null;
  // Instant previews (instant-preview.js, instant-clip.js): every model material and the model's lines cut a proxy's regions away,
  // and the proxy's own surface and lines are drawn with the model. `instantMask` is which body the regions cut (the
  // geometry's instantBody attribute, filled for the proxy's body).
  const instantUniforms = createInstantUniforms();
  for (const item of [material, selectedMaterial, toolMaterial, maskedMaterial]) patchInstantClip(item, instantUniforms, 'body');
  patchInstantClip(edgeMaterial, instantUniforms, 'all');
  const instantOverlay = createInstantOverlay({ uniforms: instantUniforms, bodyMaterial: material, lineMaterial: edgeMaterial });
  model.add(instantOverlay.group);
  let instantShown = { proxy: null, geometry: null };
  // The overlay's programs are compiled with the first model, not at the first proxy: a drag's first frame then costs no
  // compile (hundreds of milliseconds on a software renderer, long enough to look like a resting pointer). See warmPrograms.
  let instantWarm = false;
  let instantMask = { geometry: null, body: null };
  // Footprint on a support plane (a rectangle, a circle...): the sketch-style outline
  // while sizing, and the blue base outline during an edit. Drawn in its own pass so it
  // never counts as model.
  const overlay = new THREE.Group();
  overlay.visible = false;
  const MAX_OUTLINE_POINTS = 64;
  const rectLinePositions = new Float32Array(MAX_OUTLINE_POINTS * 3);
  const rectFillPositions = new Float32Array((MAX_OUTLINE_POINTS - 2) * 9);
  const rectLineGeometry = new THREE.BufferGeometry();
  rectLineGeometry.setAttribute('position', new THREE.BufferAttribute(rectLinePositions, 3));
  const rectFillGeometry = new THREE.BufferGeometry();
  rectFillGeometry.setAttribute('position', new THREE.BufferAttribute(rectFillPositions, 3));
  const rectLineMaterial = new THREE.LineBasicMaterial({ color: 0xc9d66b, depthTest: false, depthWrite: false });
  const rectFillMaterial = new THREE.MeshBasicMaterial({ color: 0xc9d66b, transparent: true, opacity: 0.12, side: THREE.DoubleSide, depthTest: false, depthWrite: false });
  const rectLine = new THREE.LineLoop(rectLineGeometry, rectLineMaterial);
  const rectFill = new THREE.Mesh(rectFillGeometry, rectFillMaterial);
  for (const object of [rectFill, rectLine]) { object.frustumCulled = false; object.raycast = () => {}; object.renderOrder = 4; overlay.add(object); }
  // The support face being picked or sketched on: every triangle of that flat face,
  // tinted. Depth-tested against the model so it never shows through nearer geometry.
  const faceHighlightGeometry = new THREE.BufferGeometry();
  const faceHighlightMaterial = new THREE.MeshBasicMaterial({ color: 0x4da3ff, transparent: true, opacity: 0.45, side: THREE.DoubleSide,
    depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
  const faceHighlight = new THREE.Mesh(faceHighlightGeometry, [faceHighlightMaterial]);
  faceHighlight.frustumCulled = false; faceHighlight.raycast = () => {}; faceHighlight.renderOrder = 3; faceHighlight.visible = false;
  overlay.add(faceHighlight);
  let faceShown = false;
  // Idle face selection, Fusion style: a faint tint under the pointer (pre-select) and a
  // stronger blue on selected faces. Same depth rules as the support highlight.
  // A layer draws index ranges of the model's own position and index buffers (see tintFaces); `paint` is its material.
  const tintLayer = (color, opacity, order) => {
    const layerGeometry = new THREE.BufferGeometry();
    const layerMaterial = new THREE.MeshBasicMaterial({ color, transparent: true, opacity, side: THREE.DoubleSide,
      depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
    const mesh = new THREE.Mesh(layerGeometry, [layerMaterial]);
    mesh.paint = layerMaterial;
    mesh.frustumCulled = false; mesh.raycast = () => {}; mesh.renderOrder = order; mesh.visible = false;
    overlay.add(mesh);
    return mesh;
  };
  const selectionLayer = tintLayer(0x2f8cff, 0.5, 2);
  const preselectLayer = tintLayer(0x8cc4ff, 0.28, 3);
  // Inspect > Measure tints exactly the B-rep faces measured or hovered (never their coplanar neighbours).
  const inspectSelectedLayer = tintLayer(0x2f8cff, 0.55, 2);
  const inspectHoverLayer = tintLayer(0x8cc4ff, 0.3, 3);
  scene.add(overlay);
  // A command's ghost (Create > Hole, hole-preview.js holeGhost): the volume the command removes, drawn through the material in
  // Fusion's reddish cut-preview colour (its near side shaded, the circles where its faces meet drawn over it), in its own pass
  // after everything else. The surface is drawn only where the model hides it (depth "greater"): through the cut opening the
  // real hole shows, and below it, inside the material, the ghost. Never picked and never counted as model triangles.
  const ghost = new THREE.Group();
  ghost.visible = false;
  const ghostSurfaceMaterial = new THREE.MeshLambertMaterial({ color: 0xe8553f, emissive: 0x5a140c, transparent: true, opacity: 0.42, depthTest: true, depthFunc: THREE.GreaterDepth, depthWrite: false });
  const ghostLineMaterial = new THREE.LineBasicMaterial({ color: 0xff7a5c, transparent: true, opacity: 0.95, depthTest: false, depthWrite: false });
  const ghostSurface = new THREE.Mesh(new THREE.BufferGeometry(), ghostSurfaceMaterial);
  const ghostLines = new THREE.LineSegments(new THREE.BufferGeometry(), ghostLineMaterial);
  for (const object of [ghostSurface, ghostLines]) { object.frustumCulled = false; object.raycast = () => {}; ghost.add(object); }
  ghostLines.renderOrder = 1;
  let ghostShown = false;
  let ghostKey = '';
  scene.add(ghost);
  // Finished sketches' profiles, curves and point marks (sketch-drawing-view.js, setSketchLines): drawn last, over everything, as the
  // SVG sketch layer above the canvas drew them. Never picked and never counted as model triangles.
  const sketchDrawing = createSketchDrawingView();
  scene.add(sketchDrawing.mesh);
  const analysisMaterials = [material,selectedMaterial,toolMaterial,edgeMaterial,faceHighlightMaterial,selectionLayer.paint,preselectLayer.paint,inspectSelectedLayer.paint,inspectHoverLayer.paint];
  const analyses = createAnalysisView({scene,materials:analysisMaterials,model:()=>({geometry,faces,bodies:shownBodies})});
  const surfaceHit=(caster=raycaster,object=model)=>{tally('raycasts');return analyses.nearest(caster,object);};
  const originalHit=()=>{const hit=surfaceHit();return hit?.object.userData.cap?null:hit;};
  const references = createReferences();
  const shown = { grid: true, origin: true };
  references.setVisible(shown);
  renderer.domElement.dataset.originDrawn = 'true';
  scene.add(references.group);
  // Construction planes: translucent amber patches (reference geometry, never model triangles),
  // drawn in their own pass without depth testing like the origin planes.
  const construction = new THREE.Group();
  construction.name = 'construction-planes';
  construction.visible = false;
  scene.add(construction);
  let constructionItems = [];
  // Construction axes and points, canvases and decals (reference-layers.js): display only, never model triangles.
  const layers = createReferenceLayers({ requestRender: () => render() });
  scene.add(layers.images, layers.overlayImages, layers.marks);
  layers.images.visible = false; layers.overlayImages.visible = false; layers.marks.visible = false;
  const CONSTRUCTION_STYLE = {
    normal: { color: 0xe8a23a, fill: 0.24, line: 0.8 },
    live: { color: 0xf2b14a, fill: 0.42, line: 1 },
    hover: { color: 0x4da3ff, fill: 0.45, line: 1 },
    selected: { color: 0x2f8cff, fill: 0.5, line: 1 },
  };
  const patchCorners = (item) => {
    const { right, up } = frameOf(item.plane);
    const half = item.size / 2;
    return [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([a, b]) => [0, 1, 2].map((axis) => item.center[axis] + right[axis] * a * half + up[axis] * b * half));
  };
  const disposeConstruction = () => {
    for (const child of [...construction.children]) {
      construction.remove(child);
      child.geometry.dispose();
      child.material.dispose();
    }
  };
  const constructionSphere = () => {
    const corners = constructionItems.flatMap(patchCorners);
    if (!corners.length) return null;
    const min = [0, 1, 2].map((axis) => Math.min(...corners.map((corner) => corner[axis])));
    const max = [0, 1, 2].map((axis) => Math.max(...corners.map((corner) => corner[axis])));
    const center = new THREE.Vector3(...min.map((value, axis) => (value + max[axis]) / 2));
    return { center, radius: Math.max(...corners.map((corner) => center.distanceTo(new THREE.Vector3(...corner))), 1) };
  };
  // What the camera frames: the model, or - in a document with only construction planes - the planes.
  const contentSphere = () => geometry?.boundingSphere ?? constructionSphere();
  scene.add(new THREE.HemisphereLight(0xffffff, 0x35404d, 0.8));
  const light = new THREE.DirectionalLight(0xffffff, 3);
  light.position.set(30, -50, 80);
  scene.add(light);
  // A restrained fill retains detail on the away-facing thread flanks without
  // washing out the normal-dependent contrast from the main directional light.
  const fillLight = new THREE.DirectionalLight(0xaac3e4, 0.6);
  fillLight.position.set(-60, 30, 25);
  scene.add(fillLight);

  // The look-at point is also the orthographic focus plane, so it exists before the camera.
  // ViewCube face views switch this same camera to orthographic (see projection-camera.js);
  // orbiting, Home, edges, corners and Fit go back to perspective.
  const target = new THREE.Vector3();
  const camera = createProjectionCamera(target, { fov: 40, near: 0.1, far: 10000 });
  camera.up.set(0, 0, 1);
  camera.position.set(...DEFAULT_CAMERA);
  camera.lookAt(target);
  const raycaster = new THREE.Raycaster();
  // The canvas rectangle and the container's size as of the last layout the ResizeObserver (or a window resize or scroll) reported.
  // Reading them for every ray and every projected point forced a layout each time, often right after the DOM was written.
  let canvasBox = null;
  let viewSize = { width: container.clientWidth, height: container.clientHeight };
  const canvasRect = () => {
    if (!canvasBox) {
      const box = renderer.domElement.getBoundingClientRect();
      canvasBox = { left: box.left, top: box.top, width: box.width, height: box.height };
    }
    return canvasBox;
  };
  const relayout = () => { canvasBox = null; viewSize = { width: container.clientWidth, height: container.clientHeight }; };
  window.addEventListener('resize', relayout);
  window.addEventListener('scroll', relayout, true);
  // Whether Shift is held, for pickSupport (support-pick.js supportPickOptions). Captured on the window before any handler that picks.
  let shiftHeld = false;
  const trackShift = (event) => { shiftHeld = Boolean(event.shiftKey); };
  for (const type of ['pointermove', 'pointerdown', 'pointerup', 'click', 'keydown', 'keyup']) window.addEventListener(type, trackShift, true);
  window.addEventListener('blur', () => { shiftHeld = false; });
  const rayAt = (clientX, clientY) => {
    const rect = canvasRect();
    camera.updateMatrixWorld();
    return camera.castRay(raycaster, new THREE.Vector2((clientX - rect.left) / rect.width * 2 - 1, 1 - (clientY - rect.top) / rect.height * 2));
  };
  // ---- Pick caches. `viewVersion` changes whenever the camera pose or projection or the canvas size differs from the last pick, so
  // projected candidate points and the screen pick index are rebuilt once per view (and per geometry), not once per pointer move.
  const viewElements = new Float64Array(34);
  let viewVersion = 0;
  const currentView = () => {
    camera.updateMatrixWorld();
    const view = camera.matrixWorldInverse.elements;
    const projection = camera.projectionMatrix.elements;
    let changed = viewElements[32] !== viewSize.width || viewElements[33] !== viewSize.height;
    viewElements[32] = viewSize.width;
    viewElements[33] = viewSize.height;
    for (let i = 0; i < 16; i++) {
      if (viewElements[i] !== view[i]) { viewElements[i] = view[i]; changed = true; }
      if (viewElements[16 + i] !== projection[i]) { viewElements[16 + i] = projection[i]; changed = true; }
    }
    if (changed) viewVersion++;
    return viewVersion;
  };
  // Container-pixel projections of a mesh-owned list of points or polylines (`flatOf(item)` -> [x, y, z, ...]), the same numbers
  // `project` gives, cached per list and view. Only lists that never change in place are cached (the displayed mesh's records).
  const projections = new WeakMap();
  const projectedList = (list, flatOf) => {
    const version = currentView();
    let entry = projections.get(list);
    if (entry?.version === version) return entry;
    const starts = new Int32Array(list.length + 1);
    let total = 0;
    for (let at = 0; at < list.length; at++) { starts[at] = total; total += Math.floor(flatOf(list[at]).length / 3); }
    starts[list.length] = total;
    const out = entry?.x?.length >= total ? entry : { x: new Float64Array(total), y: new Float64Array(total), visible: new Uint8Array(total) };
    const view = camera.matrixWorldInverse.elements;
    const projection = camera.projectionMatrix.elements;
    for (let at = 0; at < list.length; at++) projectPoints(flatOf(list[at]), view, projection, viewSize.width, viewSize.height, out, starts[at]);
    entry = { version, starts, x: out.x, y: out.y, visible: out.visible };
    projections.set(list, entry);
    return entry;
  };
  // Screen pick indexes (screen-pick.js) of the displayed geometry and of the body pick mesh, each rebuilt on the first pick after
  // the view or that geometry changes. Indexes of geometries no longer shown are dropped (their buffers reused).
  const pickIndexes = new Map(); // geometry -> { version, width, height, grid }
  const screenIndex = (shape) => {
    const version = currentView();
    const rect = canvasRect();
    const entry = pickIndexes.get(shape);
    if (entry && entry.version === version && entry.width === rect.width && entry.height === rect.height) return entry.grid;
    let spare = entry?.grid ?? null;
    for (const [key, old] of pickIndexes) if (key !== geometry && key !== bodyPickGeometry) { pickIndexes.delete(key); spare ??= old.grid; }
    const grid = buildScreenIndex(shape.getAttribute('position').array, shape.index?.array ?? null, camera.matrixWorldInverse.elements,
      camera.projectionMatrix.elements, rect.width, rect.height, spare);
    tally('pickIndexBuilds');
    pickIndexes.set(shape, { version, width: rect.width, height: rect.height, grid });
    return grid;
  };
  // The triangles of `shape` that a ray through the canvas pixel under (clientX, clientY) can meet, or null when the index cannot
  // say (a point outside the indexed area): the caller raycasts the whole geometry as before.
  const trianglesUnder = (clientX, clientY, shape) => {
    const rect = canvasRect();
    const x = clientX - rect.left;
    const y = clientY - rect.top;
    return screenTriangles(screenIndex(shape), x, y, x, y);
  };
  // Picking through an index answers exactly what a raycast of the whole geometry answers only while no analysis adds caps, section
  // planes or isolation to what a ray meets (analysis-view.js): with one shown, every pick raycasts as before.
  const indexable = (shape) => Boolean(shape) && shape !== emptyGeometry && analyses.quiet();
  // surfaceHit(raycaster, object) for the ray through (clientX, clientY), from the triangles under that pixel: the nearest displayed
  // model surface, or (object = bodyPickModel) the nearest surface of the body pick mesh.
  const surfaceHitAt = (clientX, clientY, object = model) => {
    rayAt(clientX, clientY);
    const triangles = indexable(object.geometry) ? trianglesUnder(clientX, clientY, object.geometry) : null;
    const hits = triangles ? raycastTriangles(raycaster, object, triangles) : null;
    return hits ? hits[0] ?? null : surfaceHit(raycaster, object);
  };
  // `plane` is an origin-plane name or any `{ axis, sign, offset }` flat-face plane.
  const supportPlane = (plane, offset = 0) => {
    const { normal, origin } = frameOf(plane);
    const direction = new THREE.Vector3(...normal);
    return new THREE.Plane(direction, -(direction.dot(new THREE.Vector3(...origin)) + offset));
  };
  const planeCoordinates = (plane, point) => toPlaneCoordinates(plane, point.toArray());
  let faces = [];
  // The displayed mesh's body records (id, kind): a section shown during a draft cuts the solid ones (analysis-view.js).
  let shownBodies = [];
  // Roundable edges of the displayed mesh (see kernel.js), for hover and click picking.
  let edgeRecords = [];
  // Face record containing a model triangle (records are sorted by triangle range).
  const faceAt = (triangle) => {
    let low = 0;
    let high = faces.length - 1;
    while (low <= high) {
      const middle = (low + high) >> 1;
      const face = faces[middle];
      if (triangle < face.start) high = middle - 1;
      else if (triangle >= face.start + face.count) low = middle + 1;
      else return face;
    }
    return null;
  };
  const recordAtHit=hit=>hit.analysisFace?faces.find(f=>f.body===hit.analysisFace.body&&f.index===hit.analysisFace.index):faceAt(hit.faceIndex);
  // Triangle ranges making up each face: a flat face with every coplanar piece of it on
  // the same body (a Cut can split one face into several records), a curved face alone.
  const piecesOf = (face) => (face.plane
    ? faces.filter((other) => other.body === face.body && other.plane && samePlane(other.plane, face.plane))
    : [face]);
  // Geometries a tint layer may still draw from after the viewport let them go (a replaced body pick mesh): disposed as soon as no
  // layer draws from them, so nothing a layer shows loses its buffers.
  const retiredGeometries = new Set();
  const tintSources = () => [faceHighlight, selectionLayer, preselectLayer, inspectSelectedLayer, inspectHoverLayer].filter((layer) => layer.visible).map((layer) => layer.userData.source);
  const release = (old) => {
    if (!old) return;
    if (tintSources().includes(old)) retiredGeometries.add(old);
    else old.dispose();
  };
  const sweepRetired = () => {
    if (!retiredGeometries.size) return;
    const used = tintSources();
    for (const old of retiredGeometries) if (!used.includes(old)) { retiredGeometries.delete(old); old.dispose(); }
  };
  // Shows the triangles of `list` (face records) on `layer`: index groups over `source`'s own position and index buffers, which are
  // already on the GPU for the model, so a hover or selection change copies and uploads nothing. Returns whether it shows; the
  // layer's `userData.changed` says whether what it draws changed (the caller asks for a frame only then).
  const tintFaces = (layer, list, expand = true, source = geometry) => {
    const ranges = source ? tintRanges([...new Set(expand ? list.flatMap(piecesOf) : list)]) : [];
    const key = ranges.length ? ranges.join(';') : '';
    const visible = ranges.length > 0;
    layer.userData.changed = visible !== layer.visible || (visible && (key !== layer.userData.key || source !== layer.userData.source));
    layer.visible = visible;
    if (!visible) { sweepRetired(); return false; }
    if (!layer.userData.changed) return true;
    const shared = layer.geometry;
    if (shared.index !== source.index) shared.setIndex(source.index);
    if (shared.getAttribute('position') !== source.getAttribute('position')) shared.setAttribute('position', source.getAttribute('position'));
    shared.clearGroups();
    for (const [start, count] of ranges) shared.addGroup(start * 3, count * 3, 0);
    layer.userData.key = key;
    layer.userData.source = source;
    sweepRetired();
    return true;
  };
  const tintChanged = (...layers) => layers.some((layer) => layer.userData.changed);
  // A hidden origin cannot be picked: only what is drawn can be chosen. While a command waits for a plane the origin is drawn even
  // when its Browser eye is off (originDrawn), as Fusion shows it for a sketch plane, and hides again when the pick is done.
  const originHit = (ray) => {
    if (!originDrawn()) return null;
    const extent = planePickExtent(camera.position.distanceTo(target), compactOrigin());
    let best = null;
    for (const name of PLANE_NAMES) {
      const point = ray.intersectPlane(supportPlane(name), new THREE.Vector3());
      if (!point) continue;
      const [u, v] = planeCoordinates(name, point);
      if (u < 0 || v < 0 || u > extent || v > extent) continue;
      const distance = point.distanceTo(ray.origin);
      if (!best || distance < best.distance) best = { name, distance };
    }
    return best;
  };
  // Nearest construction patch under the ray (they are drawn through bodies, so only distance orders them).
  const constructionHit = (ray) => {
    let best = null;
    for (const item of constructionItems) {
      if (item.state === 'live') continue; // the plane being made cannot be its own reference
      const { right, up, normal, origin } = frameOf(item.plane);
      const plane = new THREE.Plane(new THREE.Vector3(...normal), -new THREE.Vector3(...normal).dot(new THREE.Vector3(...origin)));
      const point = ray.intersectPlane(plane, new THREE.Vector3());
      if (!point) continue;
      const offset = point.clone().sub(new THREE.Vector3(...item.center));
      const half = item.size / 2;
      if (Math.abs(offset.dot(new THREE.Vector3(...right))) > half || Math.abs(offset.dot(new THREE.Vector3(...up))) > half) continue;
      const distance = point.distanceTo(ray.origin);
      if (!best || distance < best.distance) best = { id: item.id, plane: item.plane, distance };
    }
    return best;
  };
  // Component colours and mesh face-group colours: display-only paint over otherwise plain bodies. Each distinct colour is one
  // cloned material appended after the four fixed ones; selection, tools and analysis masks keep precedence.
  let displayColors = { bodies: new Map(), groups: new Map() };
  const colorMaterials = new Map();
  const colorKinds = [];
  const colorKind = (hex) => {
    if (!colorMaterials.has(hex)) {
      const paint = patchInstantClip(material.clone(), instantUniforms, 'body');
      paint.color.set(hex);
      paint.transparent = material.transparent;
      paint.opacity = material.opacity;
      paint.clippingPlanes = material.clippingPlanes;
      colorMaterials.set(hex, 4 + colorKinds.length);
      colorKinds.push(paint);
      analysisMaterials.push(paint);
    }
    return colorMaterials.get(hex);
  };
  const paintOf = (face) => (face.meshGroup ? displayColors.groups.get(face.body + '|' + face.meshGroup) : undefined) ?? displayColors.bodies.get(face.body);
  // ---- Appearances (appearance.js): per-face and per-body looks, below selection, tools, analysis masks and component colours.
  // Kept apart from the display colours above; each distinct look is one more material in the same list (see appearance-view.js).
  const appearancePaints = createAppearancePaints(renderer);
  let appearances = { bodies: new Map(), faces: new Map() };
  const appearanceKinds = new Map();
  const appearanceKind = (appearance) => {
    const key = `appearance|${appearance.color}|${appearance.roughness}|${appearance.metalness}|${appearance.opacity}`;
    if (!appearanceKinds.has(key)) {
      const paint = patchInstantClip(appearancePaints.make(material, appearance, material.transparent), instantUniforms, 'body');
      appearanceKinds.set(key, 4 + colorKinds.length);
      colorKinds.push(paint);
      analysisMaterials.push(paint);
    }
    return appearanceKinds.get(key);
  };
  const appearanceOf = (face) => appearances.faces.get(face.body + '|' + face.index) ?? appearances.bodies.get(face.body);
  // ---- Display styles (display-style.js): one look for every body instead of the lit view with appearances and colours.
  // A style's material joins the same list as the paints above; selection, tools and analysis masks keep precedence.
  let displayStyle = 'shaded';
  const styleKinds = new Map();
  const matcapTexture = (stops) => {
    const size = 256, canvas = document.createElement('canvas');
    canvas.width = size; canvas.height = size;
    const context = canvas.getContext('2d');
    context.fillStyle = stops.at(-1)[1];
    context.fillRect(0, 0, size, size);
    // Sphere shading: from the highlight, up and to the left, out to the rim of the disc of view-space normals.
    const gradient = context.createRadialGradient(size * MATCAP_HIGHLIGHT.x, size * MATCAP_HIGHLIGHT.y, 0, size / 2, size / 2, size / 2);
    for (const [at, color] of stops) gradient.addColorStop(at, color);
    context.fillStyle = gradient;
    context.fillRect(0, 0, size, size);
    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    return texture;
  };
  const makeStyleMaterial = (id) => {
    const look = STYLE_LOOK[id];
    const offset = { polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 };
    let paint;
    if (look.matcap) paint = new THREE.MeshMatcapMaterial({ matcap: matcapTexture(look.matcap), ...offset });
    else if (look.face !== undefined) paint = new THREE.MeshBasicMaterial({ color: look.face, ...offset });
    else {
      paint = material.clone();
      paint.transparent = true;
      paint.opacity = look.opacity;
      paint.depthWrite = false;
      paint.side = THREE.DoubleSide;
    }
    paint.clippingPlanes = material.clippingPlanes;
    paint.userData.displayStyle = id;
    return patchInstantClip(paint, instantUniforms, 'body');
  };
  const styleKind = (id) => {
    if (!styleKinds.has(id)) {
      const paint = makeStyleMaterial(id);
      styleKinds.set(id, 4 + colorKinds.length);
      colorKinds.push(paint);
      analysisMaterials.push(paint);
    }
    return styleKinds.get(id);
  };
  // Draw each selected body's triangles with the selection material (faces tile the triangles).
  const applySelection = () => {
    if (!geometry) return;
    geometry.clearGroups();
    const painted = displayColors.bodies.size > 0 || displayColors.groups.size > 0;
    const dressed = appearances.bodies.size > 0 || appearances.faces.size > 0;
    const styled = displayStyle !== 'shaded';
    if ((!selectedBodies.size && !toolBodies.size && !analyses.covered().size && !painted && !dressed && !styled) || !faces.length) { model.material = material; return; }
    const total = geometry.index.count;
    // Material 0 is a plain body, 1 a selected one (blue), 2 a Combine tool (orange), 3 an analysis mask, 4+ painted colours.
    const kindOf = (face) => {
      if (analyses.covered().has(face.body+'|'+face.index)) return 3;
      if (selectedBodies.has(face.body)) return 1;
      if (toolBodies.has(face.body)) return 2;
      if (styled) return styleKind(displayStyle);
      const paint = painted ? paintOf(face) : undefined;
      if (paint) return colorKind(paint);
      const look = dressed ? appearanceOf(face) : undefined;
      return look ? appearanceKind(look) : 0;
    };
    let runStart = 0;
    let runKind = kindOf(faces[0]);
    for (const face of faces) {
      const kind = kindOf(face);
      if (kind === runKind) continue;
      geometry.addGroup(runStart * 3, (face.start - runStart) * 3, runKind);
      runStart = face.start;
      runKind = kind;
    }
    geometry.addGroup(runStart * 3, total - runStart * 3, runKind);
    model.material = [material, selectedMaterial, toolMaterial, maskedMaterial, ...colorKinds];
  };
  const project = ([x, y, z]) => {
    const p = new THREE.Vector3(x, y, z).project(camera);
    return { x: (p.x + 1) * viewSize.width / 2, y: (1 - p.y) * viewSize.height / 2, visible: p.z > -1 && p.z < 1 };
  };
  const candidatePoint = (candidate) => candidate.point;
  // Shared by the vertex pickers: screen-nearest candidate within `radius` that the model does not hide. `stable`: the list is the
  // displayed mesh's own (it never changes in place), so its projection is kept for the view.
  const pointsAt = (candidates, clientX, clientY, radius, all = false, through = false, stable = false) => {
    const rect = canvasRect();
    const px = clientX - rect.left;
    const py = clientY - rect.top;
    let near;
    if (stable) {
      const { x, y, visible } = projectedList(candidates, candidatePoint);
      near = [];
      candidates.forEach((candidate, at) => {
        if (!visible[at]) return;
        const distance = Math.hypot(px - x[at], py - y[at]);
        if (distance <= radius) near.push({ ...candidate, screen: { x: x[at], y: y[at], visible: true }, distance });
      });
      near = near.filter(({point,body,origin,analysisPoint})=>pickable(body)&&(origin||analysisPoint||analyses.allows(point,body))).sort((a, b) => a.distance - b.distance);
    } else {
      near = candidates.map((candidate) => ({ ...candidate, screen: project(candidate.point) }))
        .filter(({screen})=>screen.visible)
        .map((candidate) => ({ ...candidate, distance: Math.hypot(px - candidate.screen.x, py - candidate.screen.y) }))
        .filter(({ distance }) => distance <= radius)
        .filter(({point,body,origin,analysisPoint})=>pickable(body)&&(origin||analysisPoint||analyses.allows(point,body)))
        .sort((a, b) => a.distance - b.distance);
    }
    const found = [];
    for (const candidate of near) {
      if (candidate.origin || candidate.analysisPoint || !geometry || through) {
        if (!all) return candidate;
        found.push({ ...candidate, depth: camera.position.distanceTo(new THREE.Vector3(...candidate.point)) });
        continue;
      }
      // The ray through the candidate meets only the triangles under its pixel (the screen pick index), not the whole model.
      const hit = surfaceHitAt(rect.left + candidate.screen.x, rect.top + candidate.screen.y);
      const ray = raycaster.ray;
      const point = new THREE.Vector3(...candidate.point);
      const away = point.clone().sub(ray.origin).dot(ray.direction);
      const margin = Math.max(0.5, camera.position.distanceTo(point) * 0.005);
      if (!hit || hit.distance >= away - margin) {
        if (!all) return candidate;
        found.push({ ...candidate, depth: away });
      }
    }
    return all ? found : null;
  };
  const pointAt = (candidates, clientX, clientY, radius) => pointsAt(candidates, clientX, clientY, radius);
  const recordPoints = (record) => record.points;
  // Shared by the edge pickers: the record whose polyline passes within `radius` pixels of the pointer and is not hidden. `stable` as
  // for pointsAt: the projected polylines of the displayed mesh's records are kept for the view.
  const edgesAt = (records, clientX, clientY, radius, all = false, through = false, stable = false) => {
    if (!records.length) return all ? [] : null; // sketch-only documents have edges to pick but no solid mesh
    const rect = canvasRect();
    const px = clientX - rect.left;
    const py = clientY - rect.top;
    const candidates = [];
    const cached = stable ? projectedList(records, recordPoints) : null;
    const projectAt = cached
      ? (index, start) => ({ x: cached.x[start + index], y: cached.y[start + index], visible: cached.visible[start + index] === 1 })
      : (index, start, points) => project([points[index * 3], points[index * 3 + 1], points[index * 3 + 2]]);
    for (let order = 0; order < records.length; order++) {
      const record = records[order];
      if(!pickable(record.body)||!analyses.bodyAllows(record.body))continue;
      const { points } = record;
      const start = cached ? cached.starts[order] : 0;
      let previous = projectAt(0, start, points);
      for (let at = 3; at < points.length; at += 3) {
        const current = projectAt(at / 3, start, points);
        if (previous.visible && current.visible) {
          const dx = current.x - previous.x;
          const dy = current.y - previous.y;
          const squared = dx * dx + dy * dy;
          const t = squared < 1e-9 ? 0 : Math.max(0, Math.min(1, ((px - previous.x) * dx + (py - previous.y) * dy) / squared));
          const distance = Math.hypot(px - (previous.x + dx * t), py - (previous.y + dy * t));
          if (distance <= radius) {
            const world = [0, 1, 2].map((axis) => points[at - 3 + axis] + (points[at + axis] - points[at - 3 + axis]) * t);
            candidates.push({ record, distance, world, screen: { x: previous.x + dx * t, y: previous.y + dy * t },
              from: points.slice(at - 3, at), to: points.slice(at, at + 3) });
          }
        }
        previous = current;
      }
    }
    candidates.sort((a, b) => a.distance - b.distance);
    const found = [];
    for (const { record, distance, world, screen, from, to } of candidates) {
      if(!analyses.allows(world,record.body))continue;
      // An edge is hidden when the model surface under it is clearly nearer the camera. The distance to
      // the edge is measured along the pointer ray (its closest approach to the edge), not to a point
      // interpolated in screen space, which is off along an obliquely seen edge.
      const hit = geometry ? surfaceHitAt(rect.left + screen.x, rect.top + screen.y) : (rayAt(rect.left + screen.x, rect.top + screen.y), undefined);
      const ray = raycaster.ray;
      const along = ray.direction.dot(new THREE.Vector3(...to).sub(new THREE.Vector3(...from)));
      const edgeVector = new THREE.Vector3(...to).sub(new THREE.Vector3(...from));
      const toOrigin = ray.origin.clone().sub(new THREE.Vector3(...from));
      const denominator = edgeVector.lengthSq() - along * along;
      const onRay = denominator > 1e-9 ? (along * edgeVector.dot(toOrigin) - edgeVector.lengthSq() * ray.direction.dot(toOrigin)) / denominator : NaN;
      const point = new THREE.Vector3(...world);
      const away = Number.isFinite(onRay) && onRay > 0 ? onRay : point.clone().sub(ray.origin).dot(ray.direction);
      const margin = Math.max(0.5, camera.position.distanceTo(point) * 0.005);
      if (through || !hit || hit.distance >= away - margin) {
        if (!all) return record;
        if (!found.some((entry) => entry.record === record)) found.push({ record, depth: away, distance });
      }
    }
    return all ? found : null;
  };
  const edgeAt = (records, clientX, clientY, radius) => edgesAt(records, clientX, clientY, radius);
  let planePicking = false;
  let rectShown = false;
  let outlineKey = '';
  let highlightedPlane = null;
  const originDrawn = () => shown.origin || planePicking;
  // canvas[data-origin-drawn]: whether the origin is drawn now (its eye, or a plane pick showing a hidden origin), for tests.
  const showReferences = () => {
    references.setVisible({ ...shown, origin: originDrawn() });
    renderer.domElement.dataset.originDrawn = String(originDrawn());
  };
  // The compact origin's extent now: ORIGIN_PIXELS at the world origin's depth (a dot product; cheap enough for every frame).
  const originForward = new THREE.Vector3();
  const compactOrigin = () => {
    camera.updateMatrixWorld();
    camera.getWorldDirection(originForward);
    const depth = Math.max(-camera.position.dot(originForward), 1e-6);
    return originExtent(camera.unitsPerPixel(depth, viewSize.height));
  };
  const currentOriginExtent = () => {
    const compact = compactOrigin();
    return planePicking ? planePickExtent(camera.position.distanceTo(target), compact) : compact;
  };
  // Run before every frame (and when plane picking starts or ends), so the origin follows zoom, orbit and resize as it is drawn.
  // canvas[data-origin-extent]: the patch edge length in world units now (rounded to 0.001), for tests.
  const applyOriginSize = () => {
    const extent = currentOriginExtent();
    references.setExtent(extent);
    const text = String(Math.round(extent * 1000) / 1000);
    if (renderer.domElement.dataset.originExtent !== text) renderer.domElement.dataset.originExtent = text;
  };
  const pivotMarker = document.createElement('div');
  pivotMarker.className = 'navigation-pivot';
  pivotMarker.setAttribute('aria-hidden', 'true');
  pivotMarker.hidden = true;
  container.append(pivotMarker);
  let activePivot = null;
  const positionPivot = () => {
    pivotMarker.hidden = !activePivot;
    if (!activePivot) return;
    const p = activePivot.clone().project(camera);
    pivotMarker.style.left = `${(p.x + 1) * viewSize.width / 2}px`;
    pivotMarker.style.top = `${(1 - p.y) * viewSize.height / 2}px`;
    pivotMarker.hidden = p.z < -1 || p.z > 1;
  };
  // No perpetual animation loop: a frame is drawn only when something asked for one. Setters call render(), which asks for a
  // frame at the next animation frame; every request until then is answered by that one frame (draw), which also repositions
  // the overlays (onViewChange) once. What must show at once draws now (drawNow): pointer navigation, the ViewCube animation, a
  // resize (which clears the canvas) and explicit camera jumps. A new mesh is drawn at the end of the task that set it (see
  // setMesh), so canvas[data-triangles] already counts it when the code that showed it returns. Camera facts other code reads
  // (canvas data-camera, data-camera-up, data-projection, data-view-height, the camera matrices and clipping planes) are kept
  // current at every request, without waiting for the frame.
  let frameRequest = 0;
  let flushQueued = false;
  let pendingMeshTiming = null;
  let pendingInstantMs = null;
  let drawnView = -1;
  let disposed = false;
  const cameraData = {};
  const setCameraData = (name, value) => { if (cameraData[name] !== value) { cameraData[name] = value; renderer.domElement.dataset[name] = value; } };
  const viewChanged = () => {
    clipFor(camera.position.distanceTo(target), contentSphere()?.radius || 100);
    camera.updateMatrixWorld();
    setCameraData('camera', JSON.stringify([camera.position.toArray(), target.toArray()]));
    setCameraData('cameraUp', JSON.stringify(camera.up.toArray()));
    setCameraData('projection', camera.projection);
    setCameraData('viewHeight', String(camera.viewHeight()));
  };
  const frame = () => { frameRequest = 0; draw(); };
  // Every program a command and its handle drags draw with is compiled with the first model, not in the middle of a drag. A
  // command shows the model in its draft look (setDraft: the body materials transparent), and a drag adds the instant preview's
  // overlay (instant-clip.js: its surface, lines and tint, which follow the body's look), so the programs of both looks are made,
  // with the overlay. Making a program only starts its compile: its first use (three.js reads its link status and logs then) waits
  // for it to finish, which mid-drag costs hundreds of milliseconds on a software renderer. So each program is also used once here,
  // as soon as it is ready (KHR_parallel_shader_compile tells without waiting) or, without that extension, one per task while the
  // page is otherwise idle.
  function warmPrograms() {
    const looks = [material, selectedMaterial, toolMaterial, ...colorKinds].filter((item) => !item.userData.displayStyle && !appearancePaints.isAppearance(item));
    const saved = looks.map((item) => [item, item.transparent]);
    const shown = instantOverlay.group.visible;
    const programs = new Set();
    // An empty proxy: the overlay's geometry takes the attributes a real one has (three.js makes another program without normals).
    const none = new Float32Array(0);
    if (!shown) instantOverlay.update({ kind: 'warm', count: 0, regions: null, surface: { positions: none, normals: none, own: none }, lines: { positions: none, own: none }, tint: true });
    instantOverlay.group.visible = true;
    // The finished sketches' program too (its first sketch then costs no compile).
    sketchDrawing.mesh.visible = true;
    try {
      for (const draft of [false, true]) {
        for (const item of looks) { item.transparent = draft; item.needsUpdate = true; }
        instantOverlay.sync();
        // Every program of each material: a transparent double-sided one (the tint) is drawn in two passes, back faces first.
        for (const item of renderer.compile(scene, camera)) for (const program of renderer.properties.get(item).programs?.values() ?? []) programs.add(program);
      }
    } catch { /* compiled at first use instead */ }
    sketchDrawing.mesh.visible = false;
    for (const [item, transparent] of saved) { item.transparent = transparent; item.needsUpdate = true; }
    if (!shown) instantOverlay.update(null);
    instantOverlay.sync();
    instantOverlay.group.visible = shown;
    const waiting = [...programs];
    let polls = 0; // a context that is lost never says a program is ready: give up after half a minute
    const finish = () => {
      if (disposed || !waiting.length || ++polls > 600) return;
      const ready = waiting.findIndex((program) => program.isReady());
      if (ready >= 0) {
        const [program] = waiting.splice(ready, 1);
        try { program.getUniforms(); } catch { /* a program three.js has released */ }
      }
      setTimeout(finish, ready >= 0 ? 0 : 50);
    };
    setTimeout(finish, 0);
  }
  const render = () => {
    viewChanged();
    if (!frameRequest && !disposed) frameRequest = requestAnimationFrame(frame);
  };
  const drawNow = () => {
    if (frameRequest) { cancelAnimationFrame(frameRequest); frameRequest = 0; }
    if (!disposed) draw();
  };
  // Draws now if a frame is waiting; nothing otherwise. -> whether it drew
  const flush = () => {
    if (!frameRequest) return false;
    drawNow();
    return true;
  };
  const flushAtTaskEnd = () => {
    if (flushQueued) return;
    flushQueued = true;
    queueMicrotask(() => { flushQueued = false; flush(); });
  };
  const draw = () => {
    const started = frameCounters ? performance.now() : 0;
    clipFor(camera.position.distanceTo(target), contentSphere()?.radius || 100);
    references.updateGrid(camera.position.distanceTo(target), target);
    renderer.info.reset();
    renderer.clear();
    applyOriginSize();
    references.group.visible = false;
    overlay.visible = false;
    model.visible = Boolean(geometry);
    analyses.layer.visible=false;
    layers.images.visible = true;
    renderer.render(scene, camera);
    layers.images.visible = false;
    renderer.domElement.dataset.triangles = String(renderer.info.render.triangles - instantOverlay.triangles);
    model.visible=false;
    analyses.layer.visible=true;
    renderer.render(scene,camera);
    analyses.layer.visible=false;
    model.visible=Boolean(geometry);
    if (shown.grid || originDrawn()) {
      references.group.visible = true;
      model.visible = false;
      renderer.render(scene, camera);
      model.visible = Boolean(geometry);
    }
    if (construction.children.length || layers.hasOverlay()) {
      references.group.visible = false;
      model.visible = false;
      overlay.visible = false;
      construction.visible = true;
      layers.update((point) => camera.unitsPerPixel(Math.max(new THREE.Vector3(...point).sub(camera.position).dot(camera.getWorldDirection(new THREE.Vector3())), 1e-6), viewSize.height));
      layers.overlayImages.visible = true;
      layers.marks.visible = true;
      renderer.render(scene, camera);
      layers.overlayImages.visible = false;
      layers.marks.visible = false;
      construction.visible = false;
      model.visible = Boolean(geometry);
    }
    renderer.domElement.dataset.planes = String(constructionItems.length);
    if (rectShown || faceShown || selectionLayer.visible || preselectLayer.visible || inspectSelectedLayer.visible || inspectHoverLayer.visible) {
      references.group.visible = false;
      model.visible = false;
      overlay.visible = true;
      // The footprint outline keeps its last points when hidden; draw it only when shown.
      rectLine.visible = rectShown;
      const fillVisible = rectFill.visible;
      rectFill.visible = rectFill.visible && rectShown;
      renderer.render(scene, camera);
      rectLine.visible = true;
      rectFill.visible = fillVisible;
      overlay.visible = false;
      model.visible = Boolean(geometry);
    }
    if (ghostShown) {
      references.group.visible = false;
      model.visible = false;
      ghost.visible = true;
      renderer.render(scene, camera);
      ghost.visible = false;
      model.visible = Boolean(geometry);
    }
    if (sketchDrawing.shown) {
      references.group.visible = false;
      model.visible = false;
      sketchDrawing.mesh.visible = true;
      sketchDrawing.prepare(renderer);
      renderer.render(scene, camera);
      sketchDrawing.mesh.visible = false;
      model.visible = Boolean(geometry);
    }
    viewChanged();
    // The canvas size this frame (and the overlays redrawn with it) was laid out for.
    renderer.domElement.dataset.viewSize = `${renderer.domElement.clientWidth}x${renderer.domElement.clientHeight}`;
    positionPivot();
    // `moved`: the camera or the canvas size changed since the last frame, so everything drawn over the canvas must follow.
    const version = currentView();
    const moved = version !== drawnView;
    drawnView = version;
    onViewChange({ moved });
    if (pendingMeshTiming) {
      const { mesh, stamps, interactiveStamp } = pendingMeshTiming;
      pendingMeshTiming = null;
      // `draw` is this frame (everything since the mesh was set, its own frame included).
      stamps.push(performance.now());
      const span = (from, to) => Math.round((stamps[to] - stamps[from]) * 10) / 10;
      renderer.domElement.dataset.setMeshMs = JSON.stringify({ triangles: (mesh?.triangles.length ?? 0) / 3, geometry: span(0, 1), creases: span(1, 2), outline: span(2, 3), lines: span(3, 4), draw: span(4, 5), total: span(0, 5) });
      if (interactiveStamp) renderer.domElement.dataset.viewportMs = String(performance.now() - interactiveStamp);
      else delete renderer.domElement.dataset.viewportMs;
    }
    if (pendingInstantMs !== null) {
      renderer.domElement.dataset.instantMs = String(Math.round((pendingInstantMs + performance.now() - started) * 10) / 10);
      pendingInstantMs = null;
    }
    if (frameCounters) { tally('frames'); tally('frameMs', performance.now() - started); }
    // Test hook: a page that defines window.__drawnFrames (an array) hears of every frame drawn and the section planes it showed.
    if (globalThis.__drawnFrames) globalThis.__drawnFrames.push({ at: performance.now(), planes: analyses.planesKey() });
  };
  const clipFor = (distance, radius) => {
    camera.near = Math.max(distance / 1000, 1e-6);
    // Reach well past the model so the floor grid fades out instead of being clipped.
    camera.far = distance * 6 + radius * 4;
    camera.updateProjectionMatrix();
  };
  const fitPose = (resetDirection) => {
    const { center, radius } = contentSphere();
    const vertical = THREE.MathUtils.degToRad(camera.fov / 2);
    const horizontal = Math.atan(Math.tan(vertical) * camera.aspect);
    const distance = radius / Math.sin(Math.min(vertical, horizontal)) * 1.65;
    const direction = resetDirection ? new THREE.Vector3(...HOME_DIRECTION).normalize()
      : camera.position.clone().sub(target).normalize();
    return { center, radius, distance, direction };
  };
  const fit = (resetDirection = true) => {
    if (!contentSphere()) return render();
    stopAnimation();
    const { center, radius, distance, direction } = fitPose(resetDirection);
    if (resetDirection) camera.setProjection('perspective');
    camera.position.copy(center).addScaledVector(direction, distance);
    target.copy(center);
    clipFor(distance, radius);
    camera.lookAt(target);
    render();
  };

  // Short eased camera move for ViewCube / Home. Runs only while moving, and any
  // orbit/pan/zoom input takes over immediately.
  let animation = null;
  function stopAnimation() {
    if (animation) cancelAnimationFrame(animation.frame);
    animation = null;
  }
  const reducedMotion = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  // `projection` is the projection the view ends in. Leaving a straight-on view switches to
  // perspective at once (identical picture on the target plane); entering one switches when
  // the move lands, and moving between face views never leaves orthographic.
  const animateTo = ({ direction, distance, center, projection = 'perspective' }) => {
    stopAnimation();
    if (projection === 'perspective') camera.setProjection('perspective');
    const offset = camera.position.clone().sub(target);
    const from = { distance: offset.length(), direction: offset.normalize().toArray(), center: target.clone() };
    const to = normalizeViewDirection(direction);
    const place = (t) => {
      const eased = t * t * (3 - 2 * t);
      const here = new THREE.Vector3().lerpVectors(from.center, center, eased);
      const range = from.distance + (distance - from.distance) * eased;
      const [x, y, z] = interpolateDirection(from.direction, to, eased);
      target.copy(here);
      camera.position.set(here.x + x * range, here.y + y * range, here.z + z * range);
      camera.lookAt(target);
      if (t >= 1) camera.setProjection(projection);
      // Each step is already inside an animation frame (or is the whole move, with reduced motion): it draws at once.
      drawNow();
    };
    if (reducedMotion()) { place(1); return; }
    const started = performance.now();
    animation = { frame: 0 };
    const step = (now) => {
      const t = Math.min(1, (now - started) / VIEW_ANIMATION_MS);
      place(t);
      if (t < 1) animation.frame = requestAnimationFrame(step);
      else animation = null;
    };
    animation.frame = requestAnimationFrame(step);
  };
  const navigation = createMouseNavigation(renderer.domElement, camera, target, {
    inputLayer: container.querySelector('#sketch-layer'),
    pick: (caster) => model.visible ? surfaceHit(caster)?.point : null,
    onStart: stopAnimation,
    // Pointer and wheel navigation draws at once, so the model and everything on it follow the mouse within the event.
    onChange: drawNow,
    onOrbit: () => camera.setProjection('perspective'),
    onPivotChange(point) { activePivot = point; positionPivot(); },
  });

  // Contextual ribbon height changes are layout, not a request to re-frame the model.
  // Preserve the sketch support center and the restored pose on either transition.
  let sketchLayout = false;
  // The size last given to the renderer: a layout change the app applied itself (layoutChanged below) is not applied again when
  // the ResizeObserver reports it a moment later.
  let appliedSize = null;
  // `keepPose`: the view keeps its camera (the Browser was widened or hidden); a window resize re-frames the model as before.
  const applySize = (keepPose = false) => {
    relayout();
    const { width, height } = container.getBoundingClientRect();
    if (!width || !height) return;
    if (appliedSize && appliedSize.width === width && appliedSize.height === height) return;
    appliedSize = { width, height };
    renderer.setSize(width, height);
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
    const nextSketchLayout = ['plane', 'draw'].includes(container.dataset.sketchPhase);
    if (keepPose || nextSketchLayout || sketchLayout) render();
    else fit(false);
    sketchLayout = nextSketchLayout;
    // setSize cleared the canvas: the frame is drawn before this one is painted.
    drawNow();
  };
  // While a body is hidden the body pick mesh is a copy without it, whose face records have other triangle ranges than the command's
  // own input model. Picks hand back the input model's own record (`sourceFace`), and tints take the copy's record (`onPickMesh`),
  // so a command never sees the difference. Both are the identity while no body is hidden.
  let pickRanges = null;
  const rangesOf = () => {
    if (pickRanges?.mesh !== bodyPickMesh) {
      const toPick = new Map();
      const toSource = new Map();
      let at = 0;
      for (const face of bodyPickSource.faces) {
        if (!pickable(face.body)) continue;
        const copy = bodyPickMesh.faces[at++];
        toPick.set(face, copy);
        toPick.set(`${face.body}|${face.index}|${face.start}`, copy);
        toSource.set(copy, face);
      }
      pickRanges = { mesh: bodyPickMesh, toPick, toSource };
    }
    return pickRanges;
  };
  const copied = () => Boolean(bodyPickMesh) && bodyPickMesh !== bodyPickSource;
  const sourceFace = (face) => (face && copied() ? rangesOf().toSource.get(face) ?? null : face);
  const onPickMesh = (records) => {
    if (!copied() || !records.length) return records;
    const { toPick, toSource } = rangesOf();
    return records.map((face) => (toSource.has(face) ? face : toPick.get(face) ?? toPick.get(`${face.body}|${face.index}|${face.start}`))).filter(Boolean);
  };
  const applyBodyPickMesh = (source) => {
    bodyPickSource = source;
    const mesh = pickableMesh(source, hiddenBodies);
    if (mesh === bodyPickMesh) return;
    // A tint layer may still show faces of the old pick mesh until its next update (release keeps it until then).
    release(bodyPickGeometry);
    bodyPickMesh = mesh;
    bodyPickGeometry = mesh ? geometryFromMesh(mesh) : null;
    if (bodyPickGeometry) tally('bodyPickBuilds');
    bodyPickModel.geometry = bodyPickGeometry || emptyGeometry;
    bodyPickModel.updateMatrixWorld(true);
  };
  const resize = new ResizeObserver(() => applySize());
  resize.observe(container);
  return {
    // The app changed the view's size itself (the Browser's width, or the Browser hidden or shown): take the new size now, so a
    // click straight after it picks with the new canvas rectangle, and keep the camera where it is.
    layoutChanged() { applySize(true); },
    // Fit and the other explicit camera jumps below draw at once: the overlays on the model move with the camera.
    fit(resetDirection) { fit(resetDirection); drawNow(); },
    // Draws now if a frame is waiting (screenshots, or code that reads what was drawn). -> whether it drew
    flush,
    setAnalyses(value) { analyses.update(value);instantOverlay.sync();applySelection();edges.visible=Boolean(edgeGeometry)&&!analyses.isolated();for(const tint of [faceHighlightMaterial,selectionLayer.paint,preselectLayer.paint,inspectSelectedLayer.paint,inspectHoverLayer.paint])tint.colorWrite=!analyses.isolated(); renderer.domElement.dataset.analysis=JSON.stringify({planes:analyses.planes(),points:analyses.points(),isolated:analyses.isolated(),caps:value?.section?.caps?.faces??[],provisional:analyses.provisional(),filled:analyses.capLook().filled??[],capStyles:analyses.capLook().styles,outlines:analyses.capLook().outlines,manufacturing:(value?.manufacturing??[]).map(i=>({id:i.id,command:i.command,faces:i.result.packets?.length??0})),surface:{covered:[...analyses.covered()],styles:value?.surface?.styles?.map(s=>({id:s.id,command:s.command,params:s.params}))??[],curves:value?.surface?.curveResults?.reduce((n,r)=>n+(r.curves?.length??0),0)??0,vertices:value?.surface?.packets?.reduce((n,p)=>n+p.vertices.length/3,0)??0}}); render(); },
    analysisPoints:()=>analyses.points(),
    bodyVisible:body=>pickable(body)&&analyses.bodyAllows(body),
    bodyPickable:body=>pickable(body),
    pointVisible:point=>analyses.allows(point),
    viewPose() { return {position:camera.position.toArray(),target:target.toArray(),up:camera.up.toArray(),projection:camera.projection}; },
    restoreView(pose) { stopAnimation(); camera.position.set(...pose.position); target.set(...pose.target); camera.up.set(...pose.up); camera.setProjection(pose.projection); camera.lookAt(target); drawNow(); },
    // A sketch's view (sketchViewPose): square at its plane and orthographic, keeping the zoom. Orbiting leaves it for perspective.
    squareOn(plane, center = [0, 0]) {
      stopAnimation();
      const pose = sketchViewPose(frameOf(plane), planePoint(plane, center[0], center[1]), camera.position.distanceTo(target));
      target.set(...pose.target);
      camera.up.set(...pose.up);
      camera.position.set(...pose.position);
      camera.setProjection(pose.projection);
      camera.lookAt(target);
      drawNow();
    },
    // Snap to a standard view direction (ViewCube face/edge/corner) keeping zoom and target.
    orient(direction) {
      animateTo({ direction, distance: camera.position.distanceTo(target), center: target.clone(),
        projection: isFaceDirection(direction) ? 'orthographic' : 'perspective' });
    },
    // Default isometric view framing the model (or the origin when empty).
    home() {
      if (contentSphere()) {
        const { center, radius, distance, direction } = fitPose(true);
        clipFor(distance, radius);
        animateTo({ direction: direction.toArray(), distance, center: center.clone() });
      } else {
        animateTo({ direction: HOME_DIRECTION, distance: Math.hypot(...DEFAULT_CAMERA), center: new THREE.Vector3() });
      }
    },
    setReferencesVisible(next) {
      if (Object.entries(next).every(([key, value]) => shown[key] === value)) return;
      Object.assign(shown, next);
      showReferences();
      render();
    },
    // World -> view rotation (3 x 3, row-major) driving the ViewCube.
    viewRotation() {
      const e = new THREE.Matrix4().makeRotationFromQuaternion(camera.quaternion.clone().invert()).elements;
      return [0, 1, 2].map((row) => [0, 1, 2].map((column) => e[column * 4 + row]));
    },
    setNavigationEnabled(enabled) { navigation.setEnabled(enabled); if (!enabled) stopAnimation(); },
    canvas: renderer.domElement,
    // Client-space pointer -> [u, v] on a support plane (origin-plane name or flat-face
    // plane) lifted `offset` along its normal.
    pointOnPlane(clientX, clientY, plane, offset = 0) {
      const point = rayAt(clientX, clientY).intersectPlane(supportPlane(plane, offset), new THREE.Vector3());
      if (!point) return null;
      point.addScaledVector(new THREE.Vector3(...frameOf(plane).normal), -offset);
      return planeCoordinates(plane, point);
    },
    // What a click would choose as the support: a flat face of a body, a construction patch or the enlarged
    // origin patch, whichever is nearer the camera. A curved face in front yields null.
    // options (support-pick.js): { planesFirst } a patch under the pointer wins over any face; { facesOnly } patches are ignored.
    // Without options, holding Shift puts the patches first (supportPickOptions), so a plane a body covers can still be picked.
    // -> { kind: 'face', face } | { kind: 'construction', id, plane } | { kind: 'origin', name } | null
    pickSupport(clientX, clientY, options = supportPickOptions(shiftHeld)) {
      const hit = geometry ? surfaceHitAt(clientX, clientY) : (rayAt(clientX, clientY), null);
      const ray = raycaster.ray;
      const face = hit && !hit.object.userData.cap && recordAtHit(hit);
      return chooseSupport({ face: face ? { face, distance: hit.distance } : null, origin: originHit(ray), construction: constructionHit(ray) }, options);
    },
    // The world point on the model under the pointer, or null.
    pickPoint(clientX, clientY) {
      if (!geometry) return null;
      const hit = surfaceHitAt(clientX, clientY);
      return hit ? hit.point.toArray() : null;
    },
    // The origin axis ('x' | 'y' | 'z') nearest the pointer within `radius` pixels, while the origin is shown.
    pickAxis(clientX, clientY, radius = 8) {
      if (!shown.origin) return null;
      const rect = canvasRect();
      const px = clientX - rect.left;
      const py = clientY - rect.top;
      const length = currentOriginExtent() * 1.25;
      let best = null;
      [['x', [1, 0, 0]], ['y', [0, 1, 0]], ['z', [0, 0, 1]]].forEach(([axis, direction]) => {
        const from = project([0, 0, 0]);
        const to = project(direction.map((component) => component * length));
        const dx = to.x - from.x;
        const dy = to.y - from.y;
        const squared = dx * dx + dy * dy;
        const t = squared < 1e-9 ? 0 : Math.max(0, Math.min(1, ((px - from.x) * dx + (py - from.y) * dy) / squared));
        const distance = Math.hypot(px - (from.x + dx * t), py - (from.y + dy * t));
        if (distance <= radius && (!best || distance < best.distance)) best = { axis, distance };
      });
      return best ? best.axis : null;
    },
    // The vertex (end of a straight edge, or the origin point) nearest the pointer within `radius`
    // pixels that is not hidden behind the model. -> { point, moved, origin? } | null
    pickVertex(clientX, clientY, radius = 9) {
      const candidates = [];
      for (const record of edgeRecords) {
        if (record.points.length !== 6) continue;
        for (const point of [record.a, record.b]) candidates.push({ point, moved: Boolean(record.moved),body:record.body });
      }
      if (shown.origin) candidates.push({ point: [0, 0, 0], moved: false, origin: true });
      return pointAt(candidates, clientX, clientY, radius);
    },
    // Inspect > Measure: the nearest of `candidates` ([{ point, ... }], any extra fields come back) under the
    // pointer within `radius` pixels and not hidden behind the model; the world origin is added while it is shown.
    pickInspectPoint(candidates, clientX, clientY, radius = 9) {
      return pointAt(shown.origin ? [...candidates, { point: [0, 0, 0], origin: true }] : candidates, clientX, clientY, radius);
    },
    // Construction axes and points: [{ id, kind: 'axis', a, b, state } | { id, kind: 'point', point, state }] (reference-layers.js).
    setConstructionMarks(items) {
      layers.setMarks(items);
      renderer.domElement.dataset.marks = JSON.stringify(layers.marksState());
      render();
    },
    // Canvases and decals: see reference-layers.js for the item shapes.
    setImages(items) {
      layers.setImages(items);
      renderer.domElement.dataset.images = JSON.stringify(layers.imagesState());
      render();
    },
    // World positions (x, y, z per vertex, three vertices per triangle) of the displayed triangles of these face records, for decals.
    faceTriangles(records) {
      if (!geometry) return new Float32Array(0);
      const index = geometry.index.array;
      const position = geometry.getAttribute('position').array;
      const total = records.reduce((sum, record) => sum + record.count, 0);
      const out = new Float32Array(total * 9);
      let at = 0;
      for (const record of records) {
        for (let i = record.start * 3; i < (record.start + record.count) * 3; i++) { out.set(position.subarray(index[i] * 3, index[i] * 3 + 3), at); at += 3; }
      }
      return out;
    },
    // `items`: [{ id, plane, center, size, state: 'normal' | 'live' | 'hover' | 'selected' }]. Each is a
    // square patch of `size` centred on `center` in the plane's own axes. Hidden planes are simply left out.
    setConstruction(items) {
      disposeConstruction();
      constructionItems = items;
      for (const item of items) {
        const style = CONSTRUCTION_STYLE[item.state] ?? CONSTRUCTION_STYLE.normal;
        const corners = patchCorners(item);
        const quad = new THREE.BufferGeometry();
        quad.setAttribute('position', new THREE.Float32BufferAttribute(corners.flat(), 3));
        quad.setIndex([0, 1, 2, 0, 2, 3]);
        const fill = new THREE.Mesh(quad, new THREE.MeshBasicMaterial({ color: style.color, transparent: true, opacity: style.fill, side: THREE.DoubleSide, depthWrite: false, depthTest: false }));
        const outline = new THREE.LineLoop(quad.clone(), new THREE.LineBasicMaterial({ color: style.color, transparent: true, opacity: style.line, depthWrite: false, depthTest: false }));
        outline.geometry.setIndex(null);
        for (const object of [fill, outline]) { object.frustumCulled = false; object.raycast = () => {}; object.renderOrder = 2; object.name = `construction-${item.id}`; construction.add(object); }
      }
      renderer.domElement.dataset.planes = String(constructionItems.length);
      render();
    },
    // Client-space pointer -> world-space ray, for the Move gizmo's drag maths.
    ray(clientX, clientY) {
      const { origin, direction } = rayAt(clientX, clientY);
      return { origin: origin.toArray(), direction: direction.toArray() };
    },
    // World units covered by one screen pixel at `point`: perspective-correct depth, or the
    // same everywhere in an orthographic view.
    unitsPerPixel(point) {
      camera.updateMatrixWorld();
      const forward = camera.getWorldDirection(new THREE.Vector3());
      const depth = Math.max(new THREE.Vector3(...point).sub(camera.position).dot(forward), 1e-6);
      return camera.unitsPerPixel(depth, viewSize.height);
    },
    // Distance along the pointer ray to the nearest displayed solid surface, or null when the ray meets none. Inspect
    // uses it to decide whether a sketch profile lies in front of the model or behind it.
    pickDepth(clientX, clientY) {
      if (!geometry) return null;
      return surfaceHitAt(clientX, clientY)?.distance ?? null;
    },
    // The id of the body under the pointer (any face, flat or curved), or null.
    pickBody(clientX, clientY) {
      if (bodyPickGeometry) {
        const hit = surfaceHitAt(clientX, clientY, bodyPickModel);
        if(hit?.analysisFace)return hit.analysisFace.body;
        return (hit && !hit.object.userData.cap && bodyPickMesh.faces.find((face) => hit.faceIndex >= face.start && hit.faceIndex < face.start + face.count)?.body) ?? null;
      }
      if (!geometry) return null;
      const hit = surfaceHitAt(clientX, clientY);
      return (hit && (hit.object.userData.cap?hit.object.userData.faces.find(f=>hit.faceIndex>=f.start&&hit.faceIndex<f.start+f.count)?.body:recordAtHit(hit)?.body)) ?? null;
    },
    // The model a command picks its input on (its bodies and faces before the command), or null. Hidden bodies are left out.
    setBodyPickMesh: applyBodyPickMesh,
    // The ids of hidden bodies (hidden-pick.js hiddenPickBodies). Set before the mesh that goes with them: setMesh strips them from
    // the displayed mesh, and the body pick mesh is stripped again here.
    setHiddenBodies(ids) {
      const next = new Set(ids ?? []);
      if (next.size === hiddenBodies.size && [...next].every((id) => hiddenBodies.has(id))) return;
      hiddenBodies = next;
      renderer.domElement.dataset.hiddenBodies = [...next].sort().join(',');
      applyBodyPickMesh(bodyPickSource);
    },
    // Body ids drawn as selected; ids the mesh does not contain are simply not drawn.
    setSelectedBodies(ids, tools = []) {
      const next = new Set(ids);
      const nextTools = new Set(tools);
      const same = (a, b) => a.size === b.size && [...a].every((id) => b.has(id));
      if (same(next, selectedBodies) && same(nextTools, toolBodies)) return;
      selectedBodies = next;
      toolBodies = nextTools;
      applySelection();
      render();
    },
    // `bodies`: body id -> '#rrggbb'; `groups`: 'body|group' -> '#rrggbb' (mesh face groups). Either may be empty.
    setDisplayColors(next) {
      const bodies = next?.bodies ?? new Map();
      const groups = next?.groups ?? new Map();
      const same = (a, b) => a.size === b.size && [...a].every(([key, value]) => b.get(key) === value);
      if (same(bodies, displayColors.bodies) && same(groups, displayColors.groups)) return;
      displayColors = { bodies, groups };
      applySelection();
      render();
    },
    // Appearances: { bodies: Map(bodyId -> appearance), faces: Map('body|faceIndex' -> appearance) } (appearance.js resolveAppearances).
    setAppearances(next) {
      const bodies = next?.bodies ?? new Map();
      const faces = next?.faces ?? new Map();
      const key = (map) => JSON.stringify([...map].map(([id, look]) => [id, look.color, look.roughness, look.metalness, look.opacity]));
      if (key(bodies) === key(appearances.bodies) && key(faces) === key(appearances.faces)) return;
      appearances = { bodies, faces };
      renderer.domElement.dataset.appearances = String(bodies.size + faces.size);
      applySelection();
      render();
    },
    setPlanePicking(on) {
      if (planePicking === on) return;
      planePicking = on;
      renderer.domElement.dataset.planePicking = String(on);
      showReferences();
      // The origin's picking size (and its data-origin-extent) follows at once, not only at the next drawn frame.
      applyOriginSize();
      render();
    },
    // Whether the origin is drawn: its Browser eye is on, or a command is waiting for a plane (then it shows for the pick even
    // when the eye is off). A hidden origin cannot be picked.
    originShown: () => originDrawn(),
    highlightPlane(name) {
      if (name === highlightedPlane) return;
      highlightedPlane = name;
      renderer.domElement.dataset.planeHighlight = name ?? '';
      references.setHighlight(name);
      render();
    },
    // Tint every triangle of the flat face (and its coplanar pieces on the same body).
    highlightFace(face) {
      renderer.domElement.dataset.faceHighlight = face ? `${face.body}|${face.index}` : '';
      faceShown = tintFaces(faceHighlight, face ? [face] : []);
      if (tintChanged(faceHighlight)) render();
    },
    // The face record under the pointer (flat or curved), ignoring origin planes and
    // anything behind the nearest model surface. -> face record | null
    pickFace(clientX, clientY) {
      if (!geometry) return null;
      const hit = surfaceHitAt(clientX, clientY);
      return hit && !hit.object.userData.cap ? recordAtHit(hit) : null;
    },
    // pickFace (`input`: pickInputFace) with how far along the pointer's ray the face is met, comparable with planeDepth.
    // -> { face, distance } | null
    faceHit(clientX, clientY, { input = false } = {}) {
      if (input ? !bodyPickGeometry : !geometry) return null;
      const hit = surfaceHitAt(clientX, clientY, input ? bodyPickModel : model);
      if (!hit || hit.object.userData.cap || (input && hit.analysisFace)) return null;
      const face = input ? sourceFace(bodyPickMesh.faces.find((record) => hit.faceIndex >= record.start && hit.faceIndex < record.start + record.count) ?? null) : recordAtHit(hit);
      return face ? { face, distance: hit.distance } : null;
    },
    // How far along the pointer's ray it meets a plane (origin-plane name or flat-face plane), or null when it does not.
    planeDepth(clientX, clientY, plane) {
      const ray = rayAt(clientX, clientY);
      const point = ray.intersectPlane(supportPlane(plane), new THREE.Vector3());
      return point ? point.distanceTo(ray.origin) : null;
    },
    // The roundable edge nearest the pointer within `radius` screen pixels that is not hidden
    // behind the model, or null. -> edge record from the mesh | null
    pickEdge(clientX, clientY, radius = 7) {
      return edgesAt(edgeRecords, clientX, clientY, radius, false, false, true);
    },
    // Inspect > Measure: the same pick over any list of `{ points: [x, y, z, ...] }` edge records. `stable`: the list is never
    // changed in place (as for pickEdges), so its projection is kept while the view stays the same.
    pickInspectEdge(records, clientX, clientY, radius = 7, { stable = false } = {}) {
      return stable ? edgesAt(records, clientX, clientY, radius, false, false, true) : edgeAt(records, clientX, clientY, radius);
    },
    // Selection: every edge record within `radius` pixels, nearest first, with its depth along the pointer ray.
    // Hidden edges are left out unless `through`. `stable`: `records` is a mesh's own list, never changed in place, so its
    // projection is kept until the view changes. -> [{ record, depth }]
    pickEdges(records, clientX, clientY, radius = 7, { through = false, stable = false } = {}) {
      return edgesAt(records, clientX, clientY, radius, true, through, stable);
    },
    // Selection: every candidate point ({ point, body, ...extras }) within `radius` pixels, nearest first; hidden ones
    // are left out unless `through`. The world origin is never offered. `stable` as for pickEdges. -> [{ ...candidate, depth }]
    pickPoints(candidates, clientX, clientY, radius = 9, { through = false, stable = false } = {}) {
      return pointsAt(candidates, clientX, clientY, radius, true, through, stable);
    },
    // Selection: the faces along the pointer ray, nearest first (coplanar pieces of one face count once).
    // -> [{ face, distance }]
    pickFaceStack(clientX, clientY) {
      if (!geometry) return [];
      rayAt(clientX, clientY);
      const seen = new Set();
      const stack = [];
      selectionPickModel.geometry = geometry;
      selectionPickModel.matrixWorld.copy(model.matrixWorld);
      // Every surface along the ray lies among the triangles under the pointer's pixel (the screen pick index).
      const triangles = indexable(geometry) ? trianglesUnder(clientX, clientY, geometry) : null;
      let hits = triangles ? raycastTriangles(raycaster, selectionPickModel, triangles) : null;
      if (!hits) { tally('raycasts'); hits = raycaster.intersectObject(selectionPickModel); }
      for (const hit of hits) {
        if (hit.object.userData.cap) continue;
        const face = recordAtHit(hit);
        if (!face || !pickable(face.body) || !analyses.allows(hit.point.toArray(), face.body)) continue;
        const key = faceKey(face);
        if (seen.has(key)) continue;
        seen.add(key);
        stack.push({ face, distance: hit.distance });
      }
      return stack;
    },
    // Selection: is this world point hidden behind the displayed model from the camera (or behind the camera)?
    pointHidden(point) {
      const screen = project(point);
      if (!screen.visible) return true;
      if (!geometry) return false;
      const rect = canvasRect();
      const hit = surfaceHitAt(rect.left + screen.x, rect.top + screen.y);
      const ray = raycaster.ray;
      if (!hit) return false;
      const world = new THREE.Vector3(...point);
      const away = world.clone().sub(ray.origin).dot(ray.direction);
      return hit.distance < away - Math.max(0.5, camera.position.distanceTo(world) * 0.005);
    },
    cameraDistance(point) { return camera.position.distanceTo(new THREE.Vector3(...point)); },
    // Shell picks exact faces of the model BEFORE the command (the body pick mesh), which its preview no longer contains: the
    // face record under the pointer on that frozen mesh, or null. -> face record of the pick mesh | null
    pickInputFace(clientX, clientY) {
      if (!bodyPickGeometry) return null;
      const hit = surfaceHitAt(clientX, clientY, bodyPickModel);
      if (!hit || hit.object.userData.cap || hit.analysisFace) return null;
      return sourceFace(bodyPickMesh.faces.find((face) => hit.faceIndex >= face.start && hit.faceIndex < face.start + face.count) ?? null);
    },
    // Split Body: what a click would choose as the splitting tool, whichever is nearest the camera: an exact face (flat or
    // curved) of the frozen model BEFORE the split (the body pick mesh), an origin plane, or a construction plane. With Shift held
    // a plane patch under the pointer wins over the face (support-pick.js supportPickOptions).
    // -> { kind: 'face', face } | { kind: 'origin', name } | { kind: 'construction', id } | null
    // Whether Shift is held, so a plane patch under the pointer comes before a face (support-pick.js supportPickOptions).
    patchesFirst: () => shiftHeld,
    pickSplitTool(clientX, clientY) {
      const hit = bodyPickGeometry ? surfaceHitAt(clientX, clientY, bodyPickModel) : (rayAt(clientX, clientY), null);
      const ray = raycaster.ray;
      const origin = originHit(ray);
      const constructed = constructionHit(ray);
      let face = null;
      let faceDistance = Infinity;
      if (bodyPickGeometry) {
        if (hit && !hit.object.userData.cap && !hit.analysisFace) {
          face = sourceFace(bodyPickMesh.faces.find((record) => hit.faceIndex >= record.start && hit.faceIndex < record.start + record.count) ?? null);
          faceDistance = hit.distance;
        }
      }
      const nearest = Math.min(origin?.distance ?? Infinity, constructed?.distance ?? Infinity);
      // Shift puts the patches first, as for pickSupport: a plane inside or behind the body can still be the tool.
      if (face && faceDistance <= nearest + 1e-6 * Math.max(1, nearest) && !(shiftHeld && Number.isFinite(nearest))) return { kind: 'face', face };
      if (constructed && constructed.distance <= (origin?.distance ?? Infinity)) return { kind: 'construction', id: constructed.id };
      return origin ? { kind: 'origin', name: origin.name } : null;
    },
    // Tints exactly these face records of the pick mesh (no coplanar neighbours), selected and pre-selected (one record or a list),
    // drawn where the frozen model's faces were even when the preview has removed them.
    // canvas[data-input-tint]: { selected, preselect } face keys ('body|index') tinted this way, for tests.
    setInputFaceSelection(selected, preselect) {
      const hovered = Array.isArray(preselect) ? preselect : preselect ? [preselect] : [];
      tintFaces(selectionLayer, onPickMesh(selected), false, bodyPickGeometry);
      tintFaces(preselectLayer, onPickMesh(hovered), false, bodyPickGeometry);
      renderer.domElement.dataset.inputTint = JSON.stringify({ selected: selected.map((face) => `${face.body}|${face.index}`), preselect: hovered.map((face) => `${face.body}|${face.index}`) });
      if (tintChanged(selectionLayer, preselectLayer)) render();
    },
    // Idle selection tints: `selected` face records and the pre-selected one (or null).
    setFaceSelection(selected, preselect) {
      tintFaces(selectionLayer, selected);
      tintFaces(preselectLayer, Array.isArray(preselect) ? preselect : preselect ? [preselect] : []);
      if (tintChanged(selectionLayer, preselectLayer)) render();
    },
    // Inspect > Measure tint: the exact face records measured (`selected`) and under the pointer (`hover`).
    setInspectHighlight(selected, hover) {
      tintFaces(inspectSelectedLayer, selected, false);
      tintFaces(inspectHoverLayer, hover ?? [], false);
      const hovered = [...new Set((hover ?? []).map((face) => `${face.body}|${face.index}`))].join(',');
      if (renderer.domElement.dataset.inspectHover !== hovered) renderer.domElement.dataset.inspectHover = hovered;
      if (tintChanged(inspectSelectedLayer, inspectHoverLayer)) render();
    },
    // Minor grid spacing at the current zoom; pointer snapping uses half of it.
    gridStep() { return gridLevel(camera.position.distanceTo(target)).scale / 2; },
    project,
    // Screen pixels moved per world unit when travelling from `point` along `direction`.
    screenVector(point, direction) {
      const step = Math.max(camera.position.distanceTo(target) * 1e-3, 1e-6);
      const start = project(point);
      const end = project(point.map((value, axis) => value + direction[axis] * step));
      return { x: (end.x - start.x) / step, y: (end.y - start.y) / step };
    },
    // `spec`: { plane, points: [[u, v], ...], offset?, style: 'sketch' | 'edit' } or null.
    // The closed outline of a footprint on a support plane lifted `offset` along its normal.
    setOutline(spec) {
      const key = spec ? JSON.stringify([spec.plane, spec.points.slice(0, MAX_OUTLINE_POINTS), spec.offset ?? 0, spec.style ?? 'sketch']) : '';
      if (key === outlineKey) return;
      outlineKey = key;
      rectShown = Boolean(spec);
      if (spec) {
        const { plane, points, offset = 0, style = 'sketch' } = spec;
        const world = points.slice(0, MAX_OUTLINE_POINTS).map(([a, b]) => planePoint(plane, a, b, offset));
        world.forEach((point, index) => rectLinePositions.set(point, index * 3));
        for (let index = 1; index < world.length - 1; index++) {
          rectFillPositions.set(world[0], (index - 1) * 9);
          rectFillPositions.set(world[index], (index - 1) * 9 + 3);
          rectFillPositions.set(world[index + 1], (index - 1) * 9 + 6);
        }
        rectLineGeometry.setDrawRange(0, world.length);
        rectFillGeometry.setDrawRange(0, Math.max(0, world.length - 2) * 3);
        rectLineGeometry.attributes.position.needsUpdate = true;
        rectFillGeometry.attributes.position.needsUpdate = true;
        const color = style === 'edit' ? 0x4da3ff : 0xc9d66b;
        rectLineMaterial.color.setHex(color);
        rectFillMaterial.color.setHex(color);
        rectFillMaterial.opacity = style === 'edit' ? 0 : 0.12;
        rectFill.visible = style !== 'edit';
      }
      render();
    },
    // How bodies are drawn (display-style.js). Display only: picking, selection and analysis are unchanged.
    get displayStyle() { return displayStyle; },
    setDisplayStyle(id) {
      if (!isDisplayStyle(id) || id === displayStyle) return;
      displayStyle = id;
      const look = STYLE_LOOK[id];
      edgeMaterial.color.setHex(look.edge);
      edgeMaterial.depthTest = !look.edgesThrough;
      edgeMaterial.needsUpdate = true;
      edges.renderOrder = look.edgesThrough ? 1 : 0;
      renderer.domElement.dataset.displayStyle = id;
      instantOverlay.sync();
      applySelection();
      render();
    },
    setDraft(draft) {
      if (material.transparent === draft) return;
      for (const item of [material, selectedMaterial, toolMaterial, ...colorKinds]) {
        if (item.userData.displayStyle) continue; // a display style keeps its own opacity
        if (appearancePaints.isAppearance(item)) { appearancePaints.setDraft(item, draft); continue; }
        item.transparent = draft;
        item.opacity = draft ? 0.9 : 1;
        item.needsUpdate = true;
      }
      instantOverlay.sync();
      render();
    },
    // Finished sketches as GPU geometry: `merged` is sketch-drawing.js mergeChunks' arrays (null: none). Called only when what the
    // sketches show changes (content, which are shown, selection, pre-selection, layer mode); camera frames redraw it as it is.
    setSketchLines(merged) {
      sketchDrawing.set(merged);
      renderer.domElement.dataset.sketchVertices = String(merged?.vertices ?? 0);
      render();
    },
    // A command's ghost: `spec` { positions, normals, lines, holes } (hole-preview.js holeGhost) or null. canvas[data-ghost] is
    // { triangles, holes: [{ origin, direction, depth, tip }] } while one shows, else empty.
    setGhost(spec) {
      const key = spec ? JSON.stringify([spec.holes, spec.positions.length, spec.lines.length]) : '';
      if (key === ghostKey && (!spec || ghostSurface.geometry.getAttribute('position')?.array === spec.positions)) return;
      ghostKey = key;
      ghostShown = Boolean(spec);
      for (const object of [ghostSurface, ghostLines]) object.geometry.dispose();
      ghostSurface.geometry = new THREE.BufferGeometry();
      ghostLines.geometry = new THREE.BufferGeometry();
      if (spec) {
        ghostSurface.geometry.setAttribute('position', new THREE.BufferAttribute(spec.positions, 3));
        ghostSurface.geometry.setAttribute('normal', new THREE.BufferAttribute(spec.normals, 3));
        ghostLines.geometry.setAttribute('position', new THREE.BufferAttribute(spec.lines, 3));
      }
      const round = (values) => values.map((value) => Math.round(value * 1000) / 1000);
      renderer.domElement.dataset.ghost = spec ? JSON.stringify({ triangles: spec.positions.length / 9, holes: spec.holes.map((hole) => ({ origin: round(hole.origin), direction: round(hole.direction), depth: Math.round(hole.depth * 1000) / 1000, tip: Math.round(hole.tip * 1000) / 1000 })) }) : '';
      render();
    },
    // The instant preview over the shown mesh (instant-preview.js): `proxy` is { kind, body, count, regions, poly, surface, lines } from
    // a command's provider, or null (a proxy that replaced the mesh itself, face-proxy.js, has only its kind here). Only uniforms and
    // the proxy's small overlay change; the model's geometry stays on the GPU.
    // canvas[data-instant-preview] is the proxy's kind while one shows, else empty.
    setInstantPreview(proxy) {
      const next = proxy && geometry ? proxy : null;
      if (next === instantShown.proxy && geometry === instantShown.geometry) return;
      const started = performance.now();
      instantShown = { proxy: next, geometry };
      if (next && (instantMask.geometry !== geometry || instantMask.body !== next.body)) {
        const mask = geometry.getAttribute('instantBody');
        if (mask) {
          mask.array.fill(0);
          const index = geometry.index.array;
          for (const face of faces) {
            // `body: null` (a Cut tool) cuts every body.
            if (next.body !== null && next.body !== undefined && face.body !== next.body) continue;
            for (let at = face.start * 3; at < (face.start + face.count) * 3; at++) mask.array[index[at]] = 1;
          }
          mask.needsUpdate = true;
        }
        instantMask = { geometry, body: next.body };
      }
      instantOverlay.update(next);
      renderer.domElement.dataset.instantPreview = next ? next.kind : '';
      render();
      // canvas[data-instant-ms]: this update's own time and, once drawn, the frame that showed it (see draw).
      pendingInstantMs = performance.now() - started;
      renderer.domElement.dataset.instantMs = String(Math.round(pendingInstantMs * 10) / 10);
      if (Number.isFinite(next?.buildMs)) renderer.domElement.dataset.instantBuildMs = String(Math.round(next.buildMs * 10) / 10);
    },
    // The camera is the user's: a new or edited body never moves it unless `reframe` is set.
    setMesh(shownMesh, { reframe = false } = {}) {
      const mesh = pickableMesh(shownMesh, hiddenBodies);
      const interactiveStamp = mesh?.interactive ? performance.now() : 0;
      // Where the time of each mesh change goes (benchmarks): canvas[data-set-mesh-ms].
      const stamps = [performance.now()];
      const next = mesh ? geometryFromMesh(mesh) : null;
      // Which vertices an instant preview's regions may cut (setInstantPreview fills it for the proxy's body).
      if (next) next.setAttribute('instantBody', new THREE.BufferAttribute(new Float32Array(mesh.vertices.length / 3), 1));
      stamps.push(performance.now());
      faces = mesh?.faces ?? [];
      shownBodies = mesh?.bodies ?? [];
      edgeRecords = mesh?.edges ?? [];
      faceShown = false;
      for (const layer of [faceHighlight, selectionLayer, preselectLayer, inspectSelectedLayer, inspectHoverLayer]) layer.visible = false;
      model.geometry = next || emptyGeometry;
      model.visible = Boolean(next);
      release(geometry);
      geometry = next;
      analyses.modelChanged();
      // A provisional section filled again from this model hands the model new clipping planes: the instant overlay follows.
      instantOverlay.sync();
      applySelection();
      // Interactive thread previews already carry the ridges in the shaded surface.
      // Crease extraction walks every triangle and is skipped so the preview stays responsive.
      // Other bodies keep the exact edge polylines already stored on the mesh.
      const interactive = Boolean(mesh?.interactive);
      // A Move drag view (move-drag-view.js) brings its crease lines and round outlines, carried with the bodies.
      const dragLines = mesh?.dragLines instanceof Float32Array ? mesh.dragLines : null;
      const nextEdges = next && !interactive ? (dragLines ? segmentGeometry(dragLines) : creaseGeometry(next, 30)) : null;
      stamps.push(performance.now());
      // A fillet blends smoothly into its neighbours and so has no crease to draw: outline the faces
      // fillets and chamfers made, which also marks out the flat face that is left beside them.
      const roundLines = nextEdges ? (mesh.dragOutline instanceof Float32Array ? mesh.dragOutline : roundOutlineSegments(mesh)) : null;
      const threadLines = mesh?.cosmeticThreads?.flatMap(t=>t.segments) ?? [];
      const outline = [...(roundLines ?? []), ...threadLines];
      stamps.push(performance.now());
      renderer.domElement.dataset.roundOutline = String((roundLines?.length ?? 0) / 6);
      renderer.domElement.dataset.threadOutline = String(threadLines.length / 6);
      renderer.domElement.dataset.interactiveMesh = interactive ? '1' : '0';
      if (interactive && next) {
        const pos = next.getAttribute('position').array;
        const src = mesh.vertices;
        const probe = (mesh.probeIndex ?? 0) * 3;
        const same = pos.length === src.length && probe + 2 < pos.length && pos[probe] === src[probe] && pos[probe + 1] === src[probe + 1] && pos[probe + 2] === src[probe + 2];
        renderer.domElement.dataset.meshFidelity = same ? 'buffer' : 'mismatch';
        renderer.domElement.dataset.meshProbe = probe + 2 < pos.length ? `${pos[probe].toFixed(4)},${pos[probe + 1].toFixed(4)},${pos[probe + 2].toFixed(4)}` : '';
        if (Number.isFinite(mesh.radiusSpan)) renderer.domElement.dataset.radiusSpan = String(mesh.radiusSpan);
        if (Number.isFinite(mesh.previewBuildMs)) renderer.domElement.dataset.previewBuildMs = String(mesh.previewBuildMs);
      } else {
        delete renderer.domElement.dataset.meshFidelity;
        delete renderer.domElement.dataset.meshProbe;
        delete renderer.domElement.dataset.radiusSpan;
        delete renderer.domElement.dataset.previewBuildMs;
      }
      let edgeGeometryNext = nextEdges;
      if (nextEdges && outline.length) {
        const creases = nextEdges.getAttribute('position').array;
        const merged = new Float32Array(creases.length + outline.length);
        merged.set(creases, 0);
        merged.set(outline, creases.length);
        nextEdges.setAttribute('position', new THREE.Float32BufferAttribute(merged, 3));
      } else if (interactive) {
        const parts = [];
        const stored = storedEdgeSegments(mesh.selectionEdges?.length ? mesh.selectionEdges : (mesh.edges ?? []));
        if (stored.length) parts.push(stored);
        if (outline.length) parts.push(Float32Array.from(outline));
        if (parts.length) {
          let total = 0;
          for (const part of parts) total += part.length;
          const merged = new Float32Array(total);
          let offset = 0;
          for (const part of parts) { merged.set(part, offset); offset += part.length; }
          edgeGeometryNext = new THREE.BufferGeometry();
          edgeGeometryNext.setAttribute('position', new THREE.BufferAttribute(merged, 3));
        }
      }
      edges.geometry = edgeGeometryNext || emptyGeometry;
      edgeGeometry?.dispose();
      edgeGeometry = edgeGeometryNext || null;
      stamps.push(performance.now());
      if (next && !instantWarm) {
        instantWarm = true;
        warmPrograms();
      }
      if (next && reframe) fit(true);
      else render();
      // The new model is drawn when the task that set it ends (one frame for everything else that task changes too), so
      // canvas[data-triangles] and these timings describe it as soon as that code returns; `draw` is that frame.
      pendingMeshTiming = { mesh, stamps, interactiveStamp };
      flushAtTaskEnd();
    },
    dispose() {
      stopAnimation();
      disposed = true;
      if (frameRequest) cancelAnimationFrame(frameRequest);
      frameRequest = 0;
      window.removeEventListener('resize', relayout);
      window.removeEventListener('scroll', relayout, true);
      analyses.dispose();
      resize.disconnect();
      navigation.dispose();
      pivotMarker.remove();
      sketchDrawing.dispose();
      geometry?.dispose();
      bodyPickGeometry?.dispose();
      emptyGeometry.dispose();
      material.dispose();maskedMaterial.dispose();colorKinds.forEach((paint) => paint.dispose());appearancePaints.dispose();
      selectedMaterial.dispose();
      selectionPickMaterial.dispose();
      toolMaterial.dispose();
      edgeMaterial.dispose();
      edgeGeometry?.dispose();
      instantOverlay.dispose();
      for (const resource of [ghostSurface.geometry, ghostLines.geometry, ghostSurfaceMaterial, ghostLineMaterial]) resource.dispose();
      for (const resource of [rectLineGeometry, rectFillGeometry, rectLineMaterial, rectFillMaterial, faceHighlightGeometry, faceHighlightMaterial,
        selectionLayer.geometry, selectionLayer.paint, preselectLayer.geometry, preselectLayer.paint,
        inspectSelectedLayer.geometry, inspectSelectedLayer.paint, inspectHoverLayer.geometry, inspectHoverLayer.paint]) resource.dispose();
      for (const retired of retiredGeometries) retired.dispose();
      disposeConstruction();
      layers.dispose();
      references.dispose();
      renderer.dispose();
      renderer.domElement.remove();
    },
  };
}
