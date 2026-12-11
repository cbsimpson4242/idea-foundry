import {
  IMAGE_MIMES, MAX_IMAGE_BYTES, MAX_IMAGE_PIXELS, calibrate, decalTexel, defaultCanvas, defaultDecal, imageCorners, isCanvas, isDecal,
  isDisplayFeature, planeToPixel, planeWorld, pixelToPlane, validateDisplayFeature,
} from './display-features.js';
import { fieldNumber, keepMatchingExpressions } from './expression-field.js';
import { showPanelMessage } from './messages.js';
import { withExpression } from './parameters.js';
import { drawingToSketch, describeCounts, placementMatrix, transformCurve, finishConic, TAU } from './drawing.js';
import { MAX_SVG_BYTES, describeSkipped, parseSvg } from './svg-import.js';
import { DXF_UNITS, MAX_DXF_BYTES, describeDxfSkipped, parseDxf } from './dxf-import.js';
import { surfaceReference } from './construction.js';
import { frameOf, planePoint, samePlane, toPlaneCoordinates } from './frames.js';
import { emptySketch } from './sketch-model.js';
import { resolveFeatures } from './document.js';
import { displayName, geometryFeatures, previewDocument } from './timeline-view.js';
import { pickFile } from './file-io.js';

// Insert ▸ Canvas, Decal, SVG and DXF (Fusion's Solid tab Insert group). Files are read locally in the browser and validated before
// the editor is touched; each insert is one timeline step and one Undo step (an SVG or DXF inserted into the sketch being edited is
// one sketch-draft step, committed with the sketch), and every step re-opens from the timeline (canvases and decals) or with the
// sketch (inserted geometry is ordinary sketch geometry).
//   Canvas: an image on a plane or flat face, positioned with typed values or the on-canvas handles (move, rotate, scale, stretch),
//           Calibrate by two picked points and their real distance. Never geometry: not picked unless Selectable, not exported.
//   Decal:  an image on one flat or cylindrical face, painted on the model only.
//   SVG / DXF: exact sketch curves in the active sketch, or a new sketch on a picked plane or flat face.
const KIND_TITLES = { canvas: 'CANVAS', decal: 'DECAL', svg: 'INSERT SVG', dxf: 'INSERT DXF' };
const PROMPTS = {
  canvas: 'Select a plane or a flat face for the canvas',
  decal: 'Select a flat or cylindrical face for the decal',
  svg: 'Select a plane or a flat face for the new sketch',
  dxf: 'Select a plane or a flat face for the new sketch',
  calibrate: 'Calibrate: click two points on the canvas whose real distance you know',
};
const round = (value, digits = 6) => Math.round(value * 10 ** digits) / 10 ** digits + 0;
// Typed values are numbers or expressions (expression-field.js); a canvas or decal keeps its expressions, and a drag on the canvas
// (which writes plain numbers) drops the ones it overrode.
const numberOf = (text, unit = 'mm') => fieldNumber(text, unit);

// ---- Files ------------------------------------------------------------------------------------------
const extensionOf = (name) => String(name ?? '').toLowerCase().replace(/^.*\./, '');
export function fileKind(file) {
  const ext = extensionOf(file?.name), type = String(file?.type ?? '');
  if (ext === 'dxf' || type.includes('dxf')) return 'dxf';
  if (ext === 'svg' || type === 'image/svg+xml') return 'svg';
  if (['png', 'jpg', 'jpeg', 'webp'].includes(ext) || IMAGE_MIMES.includes(type)) return 'image';
  return null;
}
const readAs = (file, how) => new Promise((resolve, reject) => {
  const reader = new FileReader();
  reader.onload = () => resolve(reader.result);
  reader.onerror = () => reject(new Error('The file could not be read.'));
  reader[how](file);
});
const loadImage = (url) => new Promise((resolve, reject) => {
  const image = new Image();
  image.onload = () => resolve(image);
  image.onerror = () => reject(new Error('The picture could not be decoded: it is not a valid PNG, JPEG, WebP or SVG image.'));
  image.src = url;
});
// A picked image as the stored { data, mime, width, height, file }. An SVG picture is rasterised to PNG (at most 2048 px wide).
export async function readImageFile(file) {
  const ext = extensionOf(file.name);
  if (file.size > MAX_IMAGE_BYTES) throw new Error(`The picture is ${Math.round(file.size / 104857.6) / 10} MB; a canvas or decal takes at most ${MAX_IMAGE_BYTES / 1048576} MB.`);
  if (ext === 'svg' || file.type === 'image/svg+xml') {
    const text = await readAs(file, 'readAsText');
    const image = await loadImage(`data:image/svg+xml;charset=utf-8,${encodeURIComponent(text)}`);
    const width = image.naturalWidth || 1024, height = image.naturalHeight || 1024;
    const factor = Math.min(1, 2048 / Math.max(width, height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(width * factor));
    canvas.height = Math.max(1, Math.round(height * factor));
    canvas.getContext('2d').drawImage(image, 0, 0, canvas.width, canvas.height);
    const data = canvas.toDataURL('image/png');
    if (data.length > MAX_IMAGE_BYTES * 4 / 3) throw new Error('The rasterised SVG picture is too large.');
    return { data, mime: 'image/png', width: canvas.width, height: canvas.height, file: file.name.slice(0, 200) };
  }
  const mime = file.type && IMAGE_MIMES.includes(file.type) ? file.type : { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp' }[ext];
  if (!mime) throw new Error('Choose a PNG, JPEG, WebP or SVG picture.');
  const raw = await readAs(file, 'readAsDataURL');
  const data = String(raw).replace(/^data:[^;,]*(;base64)?,/, `data:${mime};base64,`);
  const image = await loadImage(data);
  if (!(image.naturalWidth > 0) || image.naturalWidth > MAX_IMAGE_PIXELS || image.naturalHeight > MAX_IMAGE_PIXELS) throw new Error(`The picture must be 1 to ${MAX_IMAGE_PIXELS} pixels on each side.`);
  return { data, mime, width: image.naturalWidth, height: image.naturalHeight, file: file.name.slice(0, 200) };
}

export function createInsertUI({ editor, viewport, container, kernelReady, changed, canStart, prepare = () => {}, sketchUI = () => null, timeline = () => null, notify = () => {}, formatMm = String }) {
  const $ = (selector) => document.querySelector(selector);
  let session = null;
  let hiddenImages = new Set();
  let selectedId = null;
  let rowsSignature = '';
  let imagesSignature = '';
  let drag = null;
  let lastState = editor.state;

  // ---- Panel --------------------------------------------------------------------------------------
  const panel = document.createElement('section');
  panel.id = 'insert-panel';
  panel.className = 'insert-panel';
  panel.setAttribute('role', 'group');
  panel.hidden = true;
  panel.innerHTML = `<header><span aria-hidden="true">−</span> <span id="insert-title">INSERT</span></header>
    <div class="panel-row" data-row="file"><span class="row-label">File</span><span id="insert-file" class="insert-file">—</span></div>
    <div class="panel-row" data-row="target"><span class="row-label" id="insert-target-label">Plane</span><span class="placement"><button id="insert-target" type="button" aria-labelledby="insert-target-label insert-target" data-active="true">Select</button></span></div>
    <div class="panel-row" data-row="units"><span class="row-label" id="insert-units-label">Units</span><select id="insert-units" aria-labelledby="insert-units-label"></select></div>
    <div class="panel-row insert-layers" data-row="layers"><span class="row-label">Layers</span><span id="insert-layers" class="insert-layer-list"></span></div>
    <div class="panel-row" data-row="u"><span class="row-label" id="insert-u-label">X</span><span class="field"><input id="insert-u" aria-labelledby="insert-u-label" type="number" step="any" inputmode="decimal"><span class="unit">mm</span></span></div>
    <div class="panel-row" data-row="v"><span class="row-label" id="insert-v-label">Y</span><span class="field"><input id="insert-v" aria-labelledby="insert-v-label" type="number" step="any" inputmode="decimal"><span class="unit">mm</span></span></div>
    <div class="panel-row" data-row="angle"><span class="row-label" id="insert-angle-label">Rotation</span><span class="field"><input id="insert-angle" aria-labelledby="insert-angle-label" type="number" step="any" inputmode="decimal"><span class="unit">deg</span></span></div>
    <div class="panel-row" data-row="scale"><span class="row-label" id="insert-scale-label">Scale</span><span class="field"><input id="insert-scale" aria-labelledby="insert-scale-label" type="number" step="any" min="0" inputmode="decimal"><span class="unit">×</span></span></div>
    <div class="panel-row" data-row="scaleY"><span class="row-label" id="insert-scaleY-label">Scale Y</span><span class="field"><input id="insert-scaleY" aria-labelledby="insert-scaleY-label" type="number" step="any" min="0" inputmode="decimal"><span class="unit">×</span></span></div>
    <div class="panel-row" data-row="uniform"><span class="row-label" id="insert-uniform-label">Uniform scale</span><input id="insert-uniform" type="checkbox" aria-labelledby="insert-uniform-label" checked></div>
    <div class="panel-row" data-row="flipH"><span class="row-label" id="insert-flipH-label">Flip horizontal</span><input id="insert-flipH" type="checkbox" aria-labelledby="insert-flipH-label"></div>
    <div class="panel-row" data-row="flipV"><span class="row-label" id="insert-flipV-label">Flip vertical</span><input id="insert-flipV" type="checkbox" aria-labelledby="insert-flipV-label"></div>
    <div class="panel-row" data-row="opacity"><span class="row-label" id="insert-opacity-label">Opacity</span><span class="field"><input id="insert-opacity" aria-labelledby="insert-opacity-label" type="number" min="0" max="100" step="1" inputmode="decimal"><span class="unit">%</span></span></div>
    <div class="panel-row" data-row="through"><span class="row-label" id="insert-through-label">Display Through</span><input id="insert-through" type="checkbox" aria-labelledby="insert-through-label"></div>
    <div class="panel-row" data-row="selectable"><span class="row-label" id="insert-selectable-label">Selectable</span><input id="insert-selectable" type="checkbox" aria-labelledby="insert-selectable-label"></div>
    <div class="panel-row" data-row="renderable"><span class="row-label" id="insert-renderable-label" title="Kept for Fusion's render workspace; this app has none">Renderable</span><input id="insert-renderable" type="checkbox" aria-labelledby="insert-renderable-label"></div>
    <div class="panel-row" data-row="chain"><span class="row-label" id="insert-chain-label" title="A decal covers only the face it is applied to">Chain Faces</span><input id="insert-chain" type="checkbox" aria-labelledby="insert-chain-label" disabled></div>
    <div class="panel-row" data-row="calibrate"><span class="row-label">Calibrate</span><button id="insert-calibrate" type="button" title="Click two points on the canvas, then type their real distance">Calibrate…</button></div>
    <div class="panel-row" data-row="distance"><span class="row-label" id="insert-distance-label">Distance</span><span class="field"><input id="insert-distance" aria-labelledby="insert-distance-label" type="number" step="any" min="0" inputmode="decimal"><span class="unit">mm</span></span><button id="insert-calibrate-apply" type="button">Apply</button></div>
    <p id="insert-summary" class="insert-summary" role="status"></p>
    <p id="insert-note" class="insert-note" role="alert" hidden></p>
    <footer><span class="info" id="insert-info" aria-hidden="true" title="Pick the target, then position with the fields or the handles on the canvas. Enter: OK · Esc: Cancel">i</span>
      <button id="insert-ok" class="primary" type="button" disabled>OK</button><button id="insert-cancel" type="button">Cancel</button></footer>`;
  const host = $('#plane-panel')?.parentElement ?? container;
  host.append(panel);
  const el = Object.fromEntries([...panel.querySelectorAll('[id]')].map((node) => [node.id.replace(/^insert-/, ''), node]));
  const row = (name) => panel.querySelector(`[data-row="${name}"]`);
  // Handles and the SVG / DXF preview are drawn on one overlay.
  const overlay = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  overlay.id = 'insert-overlay';
  overlay.setAttribute('class', 'insert-overlay');
  overlay.setAttribute('hidden', '');
  container.append(overlay);

  // ---- State helpers -------------------------------------------------------------------------------
  const state = () => editor.state;
  const busy = () => !session || state().pending || !kernelReady();
  const resolvedBefore = () => { try { return resolveFeatures(geometryFeatures(state())); } catch { return []; } };
  const resolvedPlane = (ref) => { try { return resolveFeatures([...geometryFeatures(state()), { id: '__insert', type: 'plane', method: 'offset', support: ref, distance: 0 }]).at(-1).plane; } catch { return null; } };
  const sketching = () => sketchUI()?.drawingPlane ?? null;
  const candidate = () => {
    const s = session;
    if (!s?.feature) return null;
    return structuredClone(keepMatchingExpressions(s.feature));
  };
  const previewNow = () => {
    const feature = candidate();
    if (!feature) return;
    try { validateDisplayFeature(feature); } catch (error) { s().notice = error.message; changed(); return; }
    session.notice = '';
    void editor.preview(feature);
  };
  const s = () => session;

  // ---- Lifecycle -------------------------------------------------------------------------------------
  async function start(kind, file = null) {
    if (session || !canStart()) { if (session) notify('Finish the current insert first.', true); return false; }
    prepare();
    session = { kind, phase: 'file', notice: '', feature: null, index: null, drawing: null, placement: { x: 0, y: 0, angle: 0, scale: 1, flipH: false, flipV: false }, layers: null, units: null, plane: null, placementRef: null, calib: null };
    changed();
    try {
      let picked = file;
      if (!picked) {
        const accept = kind === 'svg' ? '.svg,image/svg+xml' : kind === 'dxf' ? '.dxf' : '.png,.jpg,.jpeg,.webp,.svg,image/png,image/jpeg,image/webp,image/svg+xml';
        const extensions = kind === 'svg' ? ['.svg'] : kind === 'dxf' ? ['.dxf'] : ['.png', '.jpg', '.jpeg', '.webp', '.svg'];
        // A plain file input: the File System Access picker's type filter is built for project files.
        const result = await pickFile({ description: KIND_TITLES[kind], extensions, accept }, { document });
        if (result.cancelled) { close(); return false; }
        picked = result.file;
      }
      if (!session) return false;
      session.fileName = picked.name;
      if (kind === 'canvas' || kind === 'decal') {
        if (fileKind(picked) !== 'image' && fileKind(picked) !== 'svg') throw new Error('Choose a PNG, JPEG, WebP or SVG picture.');
        session.image = await readImageFile(picked);
      } else {
        const limit = kind === 'svg' ? MAX_SVG_BYTES : MAX_DXF_BYTES;
        if (picked.size > limit) throw new Error(`The file is too large (${Math.round(picked.size / 1048576)} MB; the limit is ${limit / 1048576} MB).`);
        const text = await picked.text();
        session.drawing = kind === 'svg' ? parseSvg(text) : parseDxf(text);
        if (!session.drawing.curves.length) throw new Error(`The ${kind.toUpperCase()} contains no geometry this app can import. ${kind === 'svg' ? describeSkipped(session.drawing.skipped) : describeDxfSkipped(session.drawing.skipped)}`);
        if (kind === 'dxf') {
          session.units = session.drawing.units?.mm ? String(session.drawing.units.code) : '4';
          session.layers = new Set(session.drawing.layers);
        }
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      close();
      notify(message, true);
      return false;
    }
    if (!session) return false;
    session.phase = 'place';
    // SVG / DXF into the sketch being edited: no plane to pick.
    if ((kind === 'svg' || kind === 'dxf') && sketching()) { session.plane = sketching(); session.intoSketch = true; session.phase = 'edit'; }
    changed();
    return true;
  }
  function editExisting(index, { calibrating = false } = {}) {
    const feature = state().features[index];
    if (!isDisplayFeature(feature) || session || !canStart()) return false;
    prepare();
    session = { kind: feature.type, phase: 'edit', notice: '', feature: structuredClone(feature), index, image: feature.image, fileName: feature.image.file, calib: calibrating ? { points: [] } : null };
    if (!editor.begin(null, index)) { session = null; return false; }
    if (calibrating) session.phase = 'calibrate';
    changed();
    previewNow();
    return true;
  }
  function close() {
    drag = null;
    viewport.setNavigationEnabled(true);
    if (session && state().draft && isDisplayFeature(state().draft)) editor.cancel();
    session = null;
    overlay.setAttribute('hidden', '');
    overlay.replaceChildren();
    changed();
  }
  const cancel = () => { if (!session) return false; close(); return true; };
  async function confirm() {
    if (!session || state().pending) return false;
    if (session.kind === 'svg' || session.kind === 'dxf') return insertDrawing();
    const feature = candidate();
    if (!feature) return false;
    try { validateDisplayFeature(feature); } catch (error) { session.notice = error.message; changed(); return false; }
    if (await editor.apply(feature)) { session = null; overlay.setAttribute('hidden', ''); overlay.replaceChildren(); changed(); return true; }
    session.notice = state().error || 'The insert could not be applied.';
    changed();
    return false;
  }

  // ---- Targets --------------------------------------------------------------------------------------
  // A plane or flat face: an origin plane, construction plane or a face of the model, and where on it the click was.
  function supportAt(event) {
    const pick = viewport.pickSupport(event.clientX, event.clientY);
    if (!pick) return null;
    const ref = pick.kind === 'origin' ? { origin: pick.name } : pick.kind === 'construction' ? { construction: pick.id } : pick.face.ref ? { face: pick.face.ref } : { frame: pick.face.plane };
    const plane = pick.kind === 'face' ? pick.face.plane : resolvedPlane(ref);
    if (!plane) return null;
    const at = viewport.pointOnPlane(event.clientX, event.clientY, plane) ?? [0, 0];
    return { ref, plane, at, face: pick.kind === 'face' ? pick.face : null };
  }
  function chooseSupport(ref, plane, at) {
    const session_ = session;
    if (session_.kind === 'canvas') {
      const id = state().draft?.id;
      const feature = defaultCanvas({ id: 'draft', support: ref, image: session_.image, u: round(at[0], 4), v: round(at[1], 4) });
      startDraft(feature, id);
    } else {
      session_.plane = plane;
      session_.placementRef = ref;
      session_.placement.x = round(at[0], 4);
      session_.placement.y = round(at[1], 4);
      session_.phase = 'edit';
      changed();
    }
  }
  function startDraft(feature) {
    const { id, ...seed } = feature;
    void id;
    if (!editor.begin(seed)) { session.notice = state().error || 'The insert could not start.'; changed(); return; }
    session.feature = { ...feature, id: state().draft.id };
    session.phase = 'edit';
    previewNow();
    changed();
  }
  function chooseDecalFace(event) {
    const face = viewport.pickFace(event.clientX, event.clientY);
    if (!face || face.kind === 'mesh' || !face.body || !Number.isInteger(face.index)) { session.notice = 'Pick a face of a solid body.'; changed(); return true; }
    const point = viewport.pickPoint(event.clientX, event.clientY) ?? face.center;
    let target, u = 0, v = 0;
    if (face.plane) {
      target = { plane: face.ref ? { face: face.ref } : { frame: face.plane }, body: face.body, index: face.index, center: [...face.center] };
      [u, v] = toPlaneCoordinates(face.plane, point);
    } else if (face.axis?.kind === 'cylinder') {
      const cylinder = surfaceReference(face, resolvedBefore());
      if (!cylinder) { session.notice = 'This cylindrical face cannot be used.'; changed(); return true; }
      target = { cylinder, body: face.body, index: face.index, center: [...face.center] };
      const probe = { type: 'decal', target, image: session.image, u: 0, v: 0, angle: 0, scale: [1, 1], flipH: false, flipV: false, opacity: 100, chain: false, id: 'probe' };
      try {
        const resolved = resolveFeatures([...geometryFeatures(state()), probe]).at(-1);
        const { point: base, dir, xdir, radius } = resolved.cylinder;
        const rel = point.map((value, axis) => value - base[axis]);
        const along = rel.reduce((sum, value, axis) => sum + value * dir[axis], 0);
        const radial = rel.map((value, axis) => value - dir[axis] * along);
        const y = [dir[1] * xdir[2] - dir[2] * xdir[1], dir[2] * xdir[0] - dir[0] * xdir[2], dir[0] * xdir[1] - dir[1] * xdir[0]];
        u = Math.atan2(radial.reduce((sum, value, axis) => sum + value * y[axis], 0), radial.reduce((sum, value, axis) => sum + value * xdir[axis], 0)) * radius;
        v = along;
      } catch (error) { session.notice = error.message; changed(); return true; }
    } else {
      session.notice = 'A decal goes on a flat or a cylindrical face; this face is neither.';
      changed();
      return true;
    }
    // Scale the picture to about the face it is on (at most 80 mm wide by default).
    const feature = defaultDecal({ id: 'draft', target, image: session.image, u: round(u, 4), v: round(v, 4) });
    const reach = Math.max(...(face.bounds ? face.bounds.max.map((value, axis) => value - face.bounds.min[axis]) : [40]));
    const width = session.image.width * 0.1;
    const factor = round(Math.min(1, (reach * 0.6) / width), 4) || 1;
    feature.scale = [factor, factor];
    startDraft(feature);
    return true;
  }

  // ---- Pointer ---------------------------------------------------------------------------------------
  function pickAt(event) {
    if (busy() || drag) return false;
    if (session.phase === 'place') {
      if (session.kind === 'decal') return chooseDecalFace(event);
      const support = supportAt(event);
      if (!support) return false;
      chooseSupport(support.ref, support.plane, support.at);
      return true;
    }
    if (session.phase === 'calibrate') {
      const resolved = resolvedFeature();
      if (!resolved?.plane) return false;
      const at = viewport.pointOnPlane(event.clientX, event.clientY, resolved.plane);
      if (!at) return false;
      const pixel = planeToPixel(resolved, at).map((value) => round(value, 3));
      session.calib.points = [...session.calib.points, pixel].slice(-2);
      changed();
      draw();
      return true;
    }
    return false;
  }
  // A Browser origin or construction plane row while the target is being picked.
  function pickPlaneRow(ref) {
    if (busy() || session.phase !== 'place' || session.kind === 'decal') return false;
    const plane = resolvedPlane(ref);
    if (!plane) return false;
    chooseSupport(ref, plane, [0, 0]);
    return true;
  }
  const planePicking = () => Boolean(session && session.phase === 'place' && session.kind !== 'decal');

  // ---- The resolved draft and its handles ----------------------------------------------------------------
  function resolvedFeature() {
    if (!session?.feature) return null;
    const st = state();
    const shown = st.previewFeature?.id === session.feature.id ? st.previewFeature : st.draftResolved;
    return shown && isDisplayFeature(shown) ? { ...shown, ...session.feature, plane: shown.plane, cylinder: shown.cylinder } : null;
  }
  const project = (point) => viewport.project(point);
  function handlesOf(resolved) {
    if (!resolved?.plane || session.phase !== 'edit' || session.kind !== 'canvas') return [];
    const corners = imageCorners(resolved);
    const [tl, tr, br] = corners;
    const mid = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    const centre = [resolved.u, resolved.v];
    const up = mid(tl, tr);
    const away = [up[0] + (up[0] - centre[0]) * 0.25, up[1] + (up[1] - centre[1]) * 0.25];
    return [
      { id: 'move', at: centre, title: 'Drag to move the canvas' },
      { id: 'scale', at: br, title: 'Drag to scale the canvas' },
      { id: 'scaleX', at: mid(tr, br), title: 'Drag to stretch the canvas horizontally' },
      { id: 'scaleY', at: up, title: 'Drag to stretch the canvas vertically' },
      { id: 'rotate', at: away, title: 'Drag to rotate the canvas' },
    ];
  }
  // The SVG / DXF preview: the transformed curves as polylines on the plane.
  function drawingPolylines() {
    const sess = session;
    if (!sess?.drawing || !sess.plane) return [];
    const curves = placedCurves();
    const world = ([u, v]) => planePoint(sess.plane, u, v, 0);
    return curves.slice(0, 4000).map((curve) => {
      if (curve.kind === 'line') return [curve.a, curve.b].map(world);
      if (curve.kind === 'point') return [curve.p, curve.p].map(world);
      if (curve.kind === 'bezier') {
        const [p0, p1, p2, p3] = curve.p;
        return Array.from({ length: 17 }, (_, i) => { const t = i / 16, u = 1 - t; return [0, 1].map((k) => u * u * u * p0[k] + 3 * u * u * t * p1[k] + 3 * u * t * t * p2[k] + t * t * t * p3[k]); }).map(world);
      }
      const steps = Math.max(8, Math.ceil(curve.sweep / TAU * 64));
      return Array.from({ length: steps + 1 }, (_, i) => { const t = curve.sweep * i / steps; return [curve.c[0] + curve.u[0] * Math.cos(t) + curve.v[0] * Math.sin(t), curve.c[1] + curve.u[1] * Math.cos(t) + curve.v[1] * Math.sin(t)]; }).map(world);
    });
  }
  function placedCurves() {
    const sess = session;
    const unitScale = sess.kind === 'dxf' ? (DXF_UNITS[Number(sess.units)]?.[1] ?? 1) : 1;
    const m = placementMatrix({ ...sess.placement, scale: sess.placement.scale * unitScale });
    return sess.drawing.curves.filter((curve) => sess.kind !== 'dxf' || sess.layers.has(curve.layer)).map((curve) => transformCurve(curve, m));
  }
  function draw() {
    if (!session) { overlay.setAttribute('hidden', ''); return; }
    overlay.removeAttribute('hidden');
    const parts = [];
    for (const line of drawingPolylines()) {
      const points = line.map(project);
      if (points.some((p) => !p.visible)) continue;
      parts.push(`<polyline class="insert-preview" points="${points.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ')}" />`);
    }
    const resolved = resolvedFeature();
    if (resolved?.plane) {
      for (const handle of handlesOf(resolved)) {
        const p = project(planeWorld(resolved, handle.at));
        if (!p.visible) continue;
        const shape = handle.id === 'rotate' ? `<circle r="6" />` : handle.id === 'move' ? `<rect x="-6" y="-6" width="12" height="12" />` : `<rect x="-5" y="-5" width="10" height="10" transform="rotate(45)" />`;
        parts.push(`<g class="insert-handle" data-handle="${handle.id}" transform="translate(${p.x.toFixed(1)} ${p.y.toFixed(1)})"><title>${handle.title}</title>${shape}</g>`);
      }
      if (session.phase === 'calibrate') for (const pixel of session.calib?.points ?? []) {
        const p = project(planeWorld(resolved, pixelToPlane(resolved, pixel)));
        if (p.visible) parts.push(`<circle class="insert-calibration" r="5" cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" />`);
      }
    }
    overlay.innerHTML = parts.join('');
  }
  overlay.addEventListener('pointerdown', (event) => {
    const handle = event.target.closest?.('[data-handle]');
    const resolved = resolvedFeature();
    if (!handle || !resolved?.plane || busy() || event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    const start = viewport.pointOnPlane(event.clientX, event.clientY, resolved.plane);
    if (!start) return;
    drag = { id: handle.dataset.handle, pointer: event.pointerId, start, feature: structuredClone(session.feature), plane: resolved.plane };
    overlay.setPointerCapture?.(event.pointerId);
    viewport.setNavigationEnabled(false);
  });
  overlay.addEventListener('pointermove', (event) => {
    if (!drag || event.pointerId !== drag.pointer) return;
    const at = viewport.pointOnPlane(event.clientX, event.clientY, drag.plane);
    if (!at) return;
    const f = structuredClone(drag.feature);
    const c = [f.u, f.v];
    const a = f.angle * Math.PI / 180;
    const local = (p) => { const d = [p[0] - c[0], p[1] - c[1]]; return [d[0] * Math.cos(a) + d[1] * Math.sin(a), -d[0] * Math.sin(a) + d[1] * Math.cos(a)]; };
    if (drag.id === 'move') { f.u = round(drag.feature.u + at[0] - drag.start[0], 4); f.v = round(drag.feature.v + at[1] - drag.start[1], 4); }
    else if (drag.id === 'rotate') {
      const before = Math.atan2(drag.start[1] - c[1], drag.start[0] - c[0]), now = Math.atan2(at[1] - c[1], at[0] - c[0]);
      f.angle = round(drag.feature.angle + (now - before) * 180 / Math.PI, 3);
    } else {
      const p0 = local(drag.start), p1 = local(at);
      const factor = (value, base) => (Math.abs(base) > 1e-9 ? Math.max(1e-3, value / base) : 1);
      if (drag.id === 'scale') { const k = factor(Math.hypot(...p1), Math.hypot(...p0)); f.scale = drag.feature.scale.map((value) => round(value * k, 5)); }
      else if (drag.id === 'scaleX') f.scale = [round(drag.feature.scale[0] * factor(p1[0], p0[0]), 5), drag.feature.scale[1]];
      else f.scale = [drag.feature.scale[0], round(drag.feature.scale[1] * factor(p1[1], p0[1]), 5)];
    }
    session.feature = f;
    previewNow();
    changed();
  });
  const endDrag = (event) => {
    if (!drag || event.pointerId !== drag.pointer) return;
    drag = null;
    viewport.setNavigationEnabled(true);
    changed(); // releasing a handle commits nothing
  };
  overlay.addEventListener('pointerup', endDrag);
  overlay.addEventListener('pointercancel', endDrag);

  // ---- SVG / DXF into a sketch ---------------------------------------------------------------------------
  async function insertDrawing() {
    const sess = session;
    if (!sess.plane) return false;
    const curves = placedCurves();
    if (!curves.length) { sess.notice = 'Nothing to insert: every layer is filtered out.'; changed(); return false; }
    if (sess.intoSketch) {
      const result = sketchUI()?.insertDrawing((sketch) => drawingToSketch(sketch, curves));
      if (!result?.ok) { sess.notice = result?.error ?? 'The geometry could not be added to the sketch.'; changed(); return false; }
      notify(`Inserted ${describeCounts(result.report.entities)} into the sketch.${noteOf()}`);
      session = null; overlay.setAttribute('hidden', ''); overlay.replaceChildren(); changed();
      return true;
    }
    const sketch = { ...emptySketch(sess.placementRef), id: 'draft' };
    const report = drawingToSketch(sketch, curves);
    const { id, ...seed } = sketch;
    void id;
    if (!editor.begin(seed)) { sess.notice = state().error || 'The sketch could not be created.'; changed(); return false; }
    const feature = { ...sketch, id: state().draft.id };
    if (await editor.apply(feature)) {
      notify(`Inserted ${describeCounts(report.entities)} as ${displayName(state().features, feature.id)}.${noteOf()}`);
      session = null; overlay.setAttribute('hidden', ''); overlay.replaceChildren(); changed();
      return true;
    }
    sess.notice = state().error || 'The sketch could not be created.';
    editor.cancel();
    changed();
    return false;
  }
  const noteOf = () => {
    const d = session?.drawing;
    if (!d) return '';
    const skipped = session.kind === 'svg' ? describeSkipped(d.skipped) : describeDxfSkipped(d.skipped);
    return skipped ? ` ${skipped}` : '';
  };

  // ---- Panel rendering ---------------------------------------------------------------------------------
  const setValue = (input, value) => { if (document.activeElement !== input && input.value !== String(value)) input.value = String(value); };
  // What the panel's message line shows for `state` (messages.js routes the editor's error by it, from the state, not the page).
  function panelMessage(st) {
    return session ? session.notice || (st.error && st.draft && isDisplayFeature(st.draft) ? st.error : '') : '';
  }
  function render(st) {
    lastState = st;
    panel.hidden = !session;
    container.dataset.inserting = session ? `${session.kind}:${session.phase}` : '';
    if (!session) { renderBrowser(st); return; }
    const sess = session;
    const image = sess.kind === 'canvas' || sess.kind === 'decal';
    el.title.textContent = sess.index !== null && sess.index !== undefined ? `EDIT ${KIND_TITLES[sess.kind]}` : KIND_TITLES[sess.kind];
    panel.setAttribute('aria-label', el.title.textContent);
    el.file.textContent = sess.fileName ?? '—';
    const show = (name, on) => { row(name).hidden = !on; };
    const f = sess.feature;
    show('target', sess.phase === 'place' || (!sess.intoSketch && !image));
    el['target-label'].textContent = sess.kind === 'decal' ? 'Face' : 'Plane';
    el.target.textContent = sess.phase === 'place' ? 'Select' : sess.intoSketch ? 'Active sketch' : sess.kind === 'decal' ? 'Face' : 'Plane';
    el.target.dataset.active = String(sess.phase === 'place');
    show('units', sess.kind === 'dxf' && sess.phase === 'edit');
    show('layers', sess.kind === 'dxf' && sess.phase === 'edit' && (sess.drawing?.layers.length ?? 0) > 0);
    const placing = sess.phase === 'edit' || sess.phase === 'calibrate';
    for (const name of ['u', 'v', 'angle', 'scale', 'flipH', 'flipV']) show(name, placing);
    show('scaleY', placing && image && !el.uniform.checked);
    show('uniform', placing && image);
    for (const name of ['opacity']) show(name, placing && image);
    for (const name of ['through', 'selectable', 'renderable', 'calibrate']) show(name, placing && sess.kind === 'canvas');
    show('chain', placing && sess.kind === 'decal');
    show('distance', sess.phase === 'calibrate');
    el['scale-label'].textContent = image && !el.uniform.checked ? 'Scale X' : 'Scale';
    if (placing && image && f) {
      const shown = keepMatchingExpressions(f).expressions ?? {};
      setValue(el.u, shown.u ?? round(f.u, 4)); setValue(el.v, shown.v ?? round(f.v, 4)); setValue(el.angle, shown.angle ?? round(f.angle, 4));
      setValue(el.scale, shown['scale.0'] ?? round(f.scale[0], 6)); setValue(el.scaleY, shown['scale.1'] ?? round(f.scale[1], 6));
      el.flipH.checked = f.flipH; el.flipV.checked = f.flipV;
      setValue(el.opacity, shown.opacity ?? round(f.opacity, 2));
      if (isCanvas(f)) { el.through.checked = f.through; el.selectable.checked = f.selectable; el.renderable.checked = f.renderable; }
    } else if (placing) {
      const p = sess.placement;
      setValue(el.u, p.x); setValue(el.v, p.y); setValue(el.angle, p.angle); setValue(el.scale, p.scale);
      el.flipH.checked = p.flipH; el.flipV.checked = p.flipV;
    }
    el['u-label'].textContent = sess.kind === 'decal' && f?.target?.cylinder ? 'Around' : 'X';
    el['v-label'].textContent = sess.kind === 'decal' && f?.target?.cylinder ? 'Along' : 'Y';
    if (sess.kind === 'dxf' && sess.phase === 'edit') {
      const options = Object.entries(DXF_UNITS).map(([code, [name]]) => `<option value="${code}">${name}</option>`).join('');
      if (el.units.dataset.built !== '1') { el.units.innerHTML = options; el.units.dataset.built = '1'; }
      el.units.value = sess.units;
      const key = JSON.stringify([sess.drawing.layers, [...sess.layers]]);
      if (el.layers.dataset.key !== key) {
        el.layers.dataset.key = key;
        el.layers.replaceChildren(...sess.drawing.layers.map((name) => {
          const label = document.createElement('label');
          const box = document.createElement('input');
          box.type = 'checkbox'; box.checked = sess.layers.has(name); box.dataset.layer = name;
          box.addEventListener('change', () => { if (box.checked) session.layers.add(name); else session.layers.delete(name); changed(); });
          label.append(box, document.createTextNode(` ${name}`));
          return label;
        }));
      }
    }
    // What will be imported.
    let summary = '';
    if (sess.drawing && sess.phase === 'edit') {
      const curves = placedCurves();
      const kinds = { line: 0, arc: 0, circle: 0, ellipse: 0, ellipseArc: 0, spline: 0, point: 0 };
      for (const curve of curves) {
        if (curve.kind === 'conic') { const done = finishConic(curve); if (done) kinds[done.kind] += 1; }
        else kinds[curve.kind === 'bezier' ? 'spline' : curve.kind] += 1;
      }
      const skipped = sess.kind === 'svg' ? describeSkipped(sess.drawing.skipped) : describeDxfSkipped(sess.drawing.skipped);
      summary = `${describeCounts(kinds)}${sess.intoSketch ? ' into the active sketch' : ' as a new sketch'}. ${skipped} ${(sess.drawing.warnings ?? []).join(' ')}`.trim();
    } else if (image && sess.image && placing && f) {
      const size = [f.image.width * 0.1 * f.scale[0], f.image.height * 0.1 * f.scale[1]];
      summary = `${sess.image.width} × ${sess.image.height} px · ${formatMm(size[0])} × ${formatMm(size[1])} mm`;
      if (sess.phase === 'calibrate') summary = sess.calib.points.length < 2 ? `${PROMPTS.calibrate} (${sess.calib.points.length} of 2)` : 'Type the real distance between the two points, then Apply.';
    } else if (sess.phase === 'place') summary = PROMPTS[sess.kind];
    else if (sess.phase === 'file') summary = 'Choose a file…';
    el.summary.textContent = summary;
    showPanelMessage(el.note, panelMessage(st), { command: st.draft?.type ?? 'insert' });
    el.ok.disabled = st.pending || !(sess.phase === 'edit' && (sess.drawing ? true : Boolean(f)));
    el['calibrate-apply'].disabled = !(sess.calib?.points.length === 2);
    draw();
    renderBrowser(st);
  }
  // Typed values -> the draft (or the SVG / DXF placement).
  function fieldChanged() {
    const sess = session;
    if (!sess || state().pending) return;
    const image = sess.kind === 'canvas' || sess.kind === 'decal';
    if (image && sess.feature) {
      const f = structuredClone(sess.feature);
      const u = numberOf(el.u.value), v = numberOf(el.v.value), angle = numberOf(el.angle.value, 'deg'), sx = numberOf(el.scale.value, '');
      const sy = el.uniform.checked ? sx : numberOf(el.scaleY.value, '');
      if ([u, v, angle].every(Number.isFinite)) Object.assign(f, { u, v, angle });
      if (sx > 0 && sy > 0) f.scale = el.uniform.checked && Math.abs(f.scale[0] - f.scale[1]) > 1e-12 && document.activeElement === el.scale ? [sx, sx * f.scale[1] / f.scale[0]] : [sx, sy];
      f.flipH = el.flipH.checked; f.flipV = el.flipV.checked;
      const opacity = numberOf(el.opacity.value, '');
      if (Number.isFinite(opacity)) f.opacity = Math.max(0, Math.min(100, opacity));
      if (isCanvas(f)) { f.through = el.through.checked; f.selectable = el.selectable.checked; f.renderable = el.renderable.checked; }
      let typed = f;
      for (const [path, input] of [['u', el.u], ['v', el.v], ['angle', el.angle], ['scale.0', el.scale], ['scale.1', el.uniform.checked ? el.scale : el.scaleY], ['opacity', el.opacity]]) typed = withExpression(typed, path, input.value);
      sess.feature = keepMatchingExpressions(typed);
      previewNow();
    } else if (sess.drawing) {
      const p = sess.placement;
      const x = numberOf(el.u.value), y = numberOf(el.v.value), angle = numberOf(el.angle.value, 'deg'), scale = numberOf(el.scale.value, '');
      if (Number.isFinite(x)) p.x = x; if (Number.isFinite(y)) p.y = y; if (Number.isFinite(angle)) p.angle = angle; if (scale > 0) p.scale = scale;
      p.flipH = el.flipH.checked; p.flipV = el.flipV.checked;
      if (sess.kind === 'dxf') sess.units = el.units.value;
    }
    changed();
  }
  for (const name of ['u', 'v', 'angle', 'scale', 'scaleY', 'opacity']) el[name].addEventListener('input', fieldChanged);
  for (const name of ['flipH', 'flipV', 'through', 'selectable', 'renderable', 'uniform', 'units']) el[name].addEventListener('change', fieldChanged);
  el.ok.addEventListener('click', () => { void confirm(); });
  el.cancel.addEventListener('click', () => { cancel(); });
  el.target.addEventListener('click', () => { if (session && !session.intoSketch && session.phase === 'edit' && session.drawing) { session.phase = 'place'; changed(); } });
  el.calibrate.addEventListener('click', () => { if (!session || busy()) return; session.phase = 'calibrate'; session.calib = { points: [] }; changed(); });
  el['calibrate-apply'].addEventListener('click', () => {
    const sess = session;
    if (!sess?.calib || sess.calib.points.length !== 2) return;
    try { sess.feature = keepMatchingExpressions(calibrate(sess.feature, sess.calib.points, numberOf(el.distance.value))); }
    catch (error) { sess.notice = error.message; changed(); return; }
    sess.phase = 'edit';
    sess.calib = null;
    el.distance.value = '';
    previewNow();
    changed();
  });
  el.distance.addEventListener('keydown', (event) => { if (event.key === 'Enter') { event.preventDefault(); event.stopPropagation(); el['calibrate-apply'].click(); } });

  // ---- Browser: Canvases and Decals folders ----------------------------------------------------------------
  function renderBrowser(st) {
    const items = geometryFeatures(st).filter(isDisplayFeature);
    const rows = items.map(({ id, type }) => [id, type, displayName(st.features, id), hiddenImages.has(id), selectedId === id]);
    const signature = JSON.stringify(rows.map((item) => item.slice(0, 4)));
    for (const node of document.querySelectorAll('.image-row')) node.querySelector('.image-row-name').dataset.selected = String(selectedId === node.dataset.image);
    if (signature === rowsSignature) return;
    rowsSignature = signature;
    document.querySelectorAll('.image-row').forEach((node) => node.remove());
    for (const [folderId, type] of [['#browser-canvases', 'canvas'], ['#browser-decals', 'decal']]) {
      const folder = $(folderId);
      if (!folder) continue;
      const own = rows.filter((item) => item[1] === type);
      folder.hidden = own.length === 0;
      let after = folder;
      for (const [id, , name, hidden, selected] of own) {
        const li = document.createElement('li');
        li.className = 'tree-row depth-2 image-row';
        li.dataset.image = id;
        li.dataset.kind = type;
        const eye = document.createElement('button');
        eye.className = 'eye-button'; eye.type = 'button';
        eye.setAttribute('aria-pressed', String(!hidden));
        eye.setAttribute('aria-label', `${name} visibility`);
        eye.title = `Show or hide ${name}`;
        eye.innerHTML = '<svg class="icon" aria-hidden="true"><use href="#i-eye" /></svg>';
        eye.addEventListener('click', () => { if (hiddenImages.has(id)) hiddenImages.delete(id); else hiddenImages.add(id); imagesSignature = ''; changed(); });
        const button = document.createElement('button');
        button.type = 'button'; button.className = 'image-row-name';
        button.dataset.selected = String(selected);
        button.innerHTML = `<svg class="icon" aria-hidden="true"><use href="#${type === 'canvas' ? 'i-image' : 'i-decal'}" /></svg>`;
        const label = document.createElement('span');
        label.className = 'row-label'; label.textContent = name;
        button.append(label);
        button.title = `${name}: double-click or F2 to rename`;
        button.addEventListener('click', () => { selectedId = selectedId === id ? null : id; rowsSignature = ''; imagesSignature = ''; changed(); });
        const rename = () => renameRow(li, button, id, name);
        button.addEventListener('dblclick', (event) => { event.preventDefault(); rename(); });
        button.addEventListener('keydown', (event) => { if (event.key === 'F2') { event.preventDefault(); event.stopPropagation(); rename(); } });
        const action = (label, text, run) => {
          const b = document.createElement('button');
          b.type = 'button'; b.className = 'folder-action image-action'; b.textContent = text;
          b.setAttribute('aria-label', `${label} ${name}`); b.title = `${label}`;
          b.addEventListener('click', (event) => { event.stopPropagation(); run(); });
          return b;
        };
        const indexOf = () => editor.state.features.findIndex((feature) => feature.id === id);
        const buttons = [action(type === 'canvas' ? 'Edit Canvas' : 'Edit Decal', '✎', () => editExisting(indexOf()))];
        if (type === 'canvas') buttons.push(action('Calibrate', '⇔', () => editExisting(indexOf(), { calibrating: true })));
        buttons.push(action('Delete', '×', () => timeline()?.requestDelete?.(id)));
        li.addEventListener('contextmenu', (event) => { event.preventDefault(); editExisting(indexOf(), { calibrating: type === 'canvas' && event.shiftKey }); });
        li.append(eye, button, ...buttons);
        after.after(li);
        after = li;
      }
    }
  }
  function renameRow(li, button, id, name) {
    const st = editor.state;
    if (st.pending || st.draft) return;
    const index = st.features.findIndex((feature) => feature.id === id);
    const input = document.createElement('input');
    input.className = 'browser-rename';
    input.value = name;
    input.setAttribute('aria-label', `Rename ${name}`);
    button.hidden = true;
    li.append(input);
    input.focus(); input.select();
    let done = false;
    const finish = (commit) => {
      if (done) return;
      done = true;
      const value = input.value.trim();
      input.remove(); button.hidden = false; rowsSignature = '';
      if (commit && value && value !== name) void editor.renameFeature(index, value.slice(0, 160)); else changed();
    };
    input.addEventListener('keydown', (event) => { event.stopPropagation(); if (event.key === 'Enter') { event.preventDefault(); finish(true); } if (event.key === 'Escape') { event.preventDefault(); finish(false); } });
    input.addEventListener('blur', () => finish(true));
  }

  // ---- Viewport images ---------------------------------------------------------------------------------------
  // Canvases and decals of the model on screen (the previewed one live), as viewport items. `mesh` is the displayed mesh (decals
  // paint its face triangles).
  function sync(st, mesh) {
    lastState = st;
    if (session && st.draft && session.feature && !isDisplayFeature(st.draft)) session = null;
    if (session?.feature && !st.draft && session.phase !== 'file') session = null;
    let resolved;
    try { resolved = resolveFeatures(previewDocument(st)); } catch { try { resolved = resolveFeatures(geometryFeatures(st)); } catch { resolved = []; } }
    const live = session?.feature ? resolvedFeature() : null;
    const items = [];
    const faces = mesh?.faces ?? [];
    for (const feature of resolved) {
      if (!isDisplayFeature(feature) || hiddenImages.has(feature.id)) continue;
      const f = live && live.id === feature.id ? live : feature;
      const opacity = f.opacity / 100;
      if (isCanvas(f)) {
        items.push({ id: f.id, kind: 'canvas', url: f.image.data, opacity, through: f.through, state: live?.id === f.id ? 'live' : selectedId === f.id ? 'selected' : 'normal',
          corners: imageCorners(f).map((p) => planeWorld(f, p)) });
        continue;
      }
      const records = faces.filter((face) => face.body === f.target.body && (f.plane ? face.plane && samePlane(face.plane, f.plane, 1e-5)
        : face.axis?.kind === 'cylinder' && Math.abs(face.axis.radius - f.cylinder.radius) <= 1e-6 * Math.max(1, f.cylinder.radius)
          && Math.hypot(...cross3(face.axis.dir, f.cylinder.dir)) <= 1e-7 && Math.hypot(...cross3(face.axis.point.map((v, i) => v - f.cylinder.point[i]), f.cylinder.dir)) <= 1e-5));
      if (!records.length) continue;
      const positions = viewport.faceTriangles(records);
      const uvs = new Float32Array(positions.length / 3 * 2);
      for (let t = 0; t < positions.length / 9; t++) {
        const texels = [0, 1, 2].map((k) => decalTexel(f, [positions[t * 9 + k * 3], positions[t * 9 + k * 3 + 1], positions[t * 9 + k * 3 + 2]]));
        if (f.cylinder) {
          // A triangle across the seam (half a turn from the image centre) keeps its texture coordinates on one side.
          const turn = f.cylinder.radius * TAU / (f.image.width * 0.1 * f.scale[0]);
          const s = texels.map((value) => value[0]);
          if (Math.max(...s) - Math.min(...s) > turn / 2) for (const texel of texels) if (texel[0] < (Math.max(...s) + Math.min(...s)) / 2) texel[0] += turn;
        }
        texels.forEach((value, k) => { uvs[(t * 3 + k) * 2] = value[0]; uvs[(t * 3 + k) * 2 + 1] = value[1]; });
      }
      items.push({ id: f.id, kind: 'decal', url: f.image.data, opacity, positions, uvs });
    }
    const key = JSON.stringify(items.map(({ positions, uvs, url, ...rest }) => ({ ...rest, url: url.length, n: positions?.length ?? 0, first: positions ? Array.from(positions.slice(0, 3)) : null, uv: uvs ? Array.from(uvs.slice(0, 2)) : null }))) + `|${mesh?.vertices?.length ?? 0}`;
    if (key !== imagesSignature) { imagesSignature = key; viewport.setImages(items); }
  }
  const cross3 = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  // The Selectable canvas under the pointer (the nearest), or null.
  function pickCanvas(clientX, clientY) {
    let best = null;
    let resolved;
    try { resolved = resolveFeatures(geometryFeatures(lastState)); } catch { return null; }
    const ray = viewport.ray(clientX, clientY);
    for (const f of resolved) {
      if (!isCanvas(f) || !f.selectable || hiddenImages.has(f.id)) continue;
      const { normal, origin } = frameOf(f.plane);
      const facing = normal.reduce((sum, value, axis) => sum + value * ray.direction[axis], 0);
      if (Math.abs(facing) < 1e-9) continue;
      const t = normal.reduce((sum, value, axis) => sum + value * (origin[axis] - ray.origin[axis]), 0) / facing;
      if (t <= 0) continue;
      const hit = ray.origin.map((value, axis) => value + ray.direction[axis] * t);
      const [px, py] = planeToPixel(f, toPlaneCoordinates(f.plane, hit));
      if (px >= 0 && py >= 0 && px <= f.image.width && py <= f.image.height && (!best || t < best.t)) best = { id: f.id, t };
    }
    return best?.id ?? null;
  }
  function select(id) { selectedId = id; rowsSignature = ''; imagesSignature = ''; }

  // ---- Keys and drops ---------------------------------------------------------------------------------------------
  function key(event) {
    if (!session) return false;
    if (event.key === 'Escape') { event.preventDefault(); if (session.phase === 'calibrate') { session.phase = 'edit'; session.calib = null; changed(); } else cancel(); return true; }
    if (event.key === 'Enter' && !event.target.closest?.('#insert-distance')) { event.preventDefault(); void confirm(); return true; }
    return false;
  }
  // A dropped picture offers Insert Canvas, an SVG Insert SVG and a DXF Insert DXF (STL drops stay with Import Mesh).
  container.addEventListener('drop', (event) => {
    const files = [...(event.dataTransfer?.files ?? [])];
    if (!files.length) return;
    const kinds = files.map(fileKind);
    if (kinds.some((kind) => kind === null)) return; // let the STL import handle (and explain) it
    event.preventDefault();
    event.stopImmediatePropagation();
    container.dataset.stlDrop = '';
    document.querySelector('#stl-drop-overlay')?.setAttribute('hidden', '');
    if (files.length > 1) { notify('Drop one picture, SVG or DXF at a time.', true); return; }
    if (session || !canStart()) { notify('Finish the current command before inserting a file.', true); return; }
    void start(kinds[0] === 'image' ? 'canvas' : kinds[0], files[0]);
  }, true);

  return {
    panelMessage,
    get active() { return Boolean(session); },
    get kind() { return session?.kind ?? null; },
    get phase() { return session?.phase ?? null; },
    get hidden() { return hiddenImages; },
    start, editExisting, cancel, confirm, pickAt, pickPlaneRow, planePicking, render, sync, draw, key, pickCanvas, select,
    resetHidden() { hiddenImages = new Set(); rowsSignature = ''; imagesSignature = ''; },
    prompt: () => (session ? (session.phase === 'calibrate' ? PROMPTS.calibrate : session.phase === 'place' ? PROMPTS[session.kind] : '') : ''),
    dataset: () => (session ? { kind: session.kind, phase: session.phase, feature: session.feature ? { ...session.feature, image: { ...session.feature.image, data: session.feature.image.data.length } } : null, placement: session.placement, calibration: session.calib, intoSketch: Boolean(session.intoSketch) } : null),
  };
}
