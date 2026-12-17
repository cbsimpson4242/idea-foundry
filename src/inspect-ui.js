import {
  MODES, MODE_LABELS, bodyEntity, componentEntity, choosePick, createLatestRunner, edgeEntity, emphasize, entityKey, entityLabel, faceEntity, hasMeasurable, loadPrefs,
  mapPreselection, measurementModel, measurementOverlay, modelRows, needsKernel, normalizePrefs, ownerKey, pickProfile, preselectionNotice, requestEntity, savePrefs, selectEntity,
  vertexCandidates, vertexEntity, visibleTopology, withOwner,
} from './inspect.js';
import { LABEL_HEIGHT, LABEL_WIDTH, leaderEnd, placeLabel } from './overlay-layout.js';
import { displayName, geometryFeatures, geometryToken } from './timeline-view.js';
import { publishedMarks } from './construction-picks.js';

const CLICK_PX = 5;
const POINT_PX = 9;
const LOCKED_POINT_PX = 28;
// Edge hover tolerance in screen pixels (Fusion's feel: an edge is caught a few pixels either side of its line).
const EDGE_PX = 7;
// Every Measure session starts with Faces, Edges and Vertices: what is under the pointer is what a click measures.
export const DEFAULT_MODE = 'geometry';
const MAX_SNAP_MARKERS = 600;
const COPIED_MS = 1500;
const escapeText = (text) => String(text).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

// Blocked site data makes even reading `localStorage` throw; Measure then simply forgets its preferences.
const defaultStorage = () => { try { return globalThis.localStorage; } catch { return undefined; } };

// Inspect > Measure. A read-only command: it never selects through the editor, never starts a history step and
// never touches the user's own selection. Picks become references into the accepted document's exact geometry,
// the worker answers about that geometry, and any reply that is no longer current (a newer pick, Clear, Close,
// a changed document) is dropped. Pure rules live in inspect.js; the OCCT queries in inspect-kernel.js.
//
// Options (all supplied by main.js): `viewport`, `container`, `kernel`; `getState()` the accepted editor state;
// `resolveDocument()` its resolved features; `bodyName(state, id)` and `sketchName(state, id)` for labels;
// `sketchHidden(id)` the Browser's real sketch visibility; `changed()` re-render the app; `storage`.
export function createInspectUI({ viewport, container, kernel, getState, resolveDocument, bodyName, sketchName = (state, id) => id, sketchHidden = () => false, components = { ownerOf: () => null, byId: () => null }, changed, storage = defaultStorage(), mass = null }) {
  const $ = (selector) => document.querySelector(selector);
  const panel = $('#measure-panel');
  const layer = $('#measure-layer');
  const label = $('#measure-label');
  const hint = $('#measure-hint');
  const diagnosticsBox = $('#measure-diagnostics');
  const sectionsHost = $('#measure-sections');
  const live = $('#measure-live');
  const modeSelect = $('#measure-mode');
  const precisionSelect = $('#measure-precision');
  const secondarySelect = $('#measure-secondary');
  const deltaSelect = $('#measure-delta');
  const snapsBox = $('#measure-snaps');
  const viewControls = $('#view-controls');

  const topologyRunner = createLatestRunner();
  const measureRunner = createLatestRunner();
  let active = false;
  let prefs = loadPrefs(storage);
  let mode = DEFAULT_MODE; // the selection filter: an optional override that lasts for one session
  let snaps = false;
  let mods = { ctrl: false, shift: false };
  let lock = null; // owner key (one solid or sketch) that Ctrl/Cmd locks hover snapping to
  let selection = [];
  let hover = null;
  let lastPointer = null;
  let focusRowId = null;
  let lastState = null;
  let meshToken = null;
  let docSignature = '';
  let rawTopology = null; // the worker's answer for the accepted document, once it has come
  let view = null; // that answer minus hidden sketches
  let viewSource = null;
  let viewSignature = '';
  let lookups = { edges: new Map(), profiles: new Map() };
  let topologyState = 'idle';
  let topologyProblem = '';
  let result = null; // the worker's answer for the current selection
  let resultState = 'idle';
  let problem = '';
  let notice = '';
  let pendingPreselect = null;
  let model = { sections: [], summary: '' };
  let press = null;
  let copied = null;
  let lastCopied = '';
  let panelSignature = '';
  let liveText = '';
  let highlightSignature = '';
  let highlightMesh = null;
  let wasShown = false;
  let returnFocus = null;
  // Measure opened over an open edit (measure-overlay-ui.js): { verify(topology) } says what is wrong when the worker's model is not
  // the one on screen. Null for an ordinary Measure.
  let temporary = null;

  const meshOf = () => lastState?.mesh ?? null;
  const names = () => ({ body: (id) => bodyName(lastState, id), sketch: (id) => sketchName(lastState, id) });
  // A construction point is measured as the exact point it is (locally, like any vertex).
  const labelOf = (entity) => entity.analysisLabel ?? (entity.construction ? `Construction point · ${displayName(getState().features, entity.construction)}` : entityLabel(entity, names()));
  const constructionPoints = () => publishedMarks().filter((mark) => mark.kind === 'point').map((mark) => ({ point: mark.point, construction: mark.id }));
  const errorText = (error) => (/cancelled/i.test(error.message) ? 'Measurement cancelled; pick again.' : error.stale ? 'That geometry changed; select it again.' : error.message);
  const rowById = (id) => modelRows(model).find((row) => row.id === id) ?? null;

  // ---- The visible part of the worker's topology ---------------------------------------------
  const hiddenSignature = () => [...new Set((rawTopology?.owners ?? []).map((owner) => owner.sketch))].filter((id) => sketchHidden(id)).sort().join(',');
  // Solids the viewport draws: a body of a hidden component is in the accepted document but not on screen, so it is not hovered.
  const drawnSignature = () => (meshOf()?.bodies ?? null)?.map((body) => body.id).join(',') ?? '*';
  function currentView() {
    if (!rawTopology) return null;
    const signature = `${hiddenSignature()}|${drawnSignature()}`;
    if (!view || viewSource !== rawTopology || viewSignature !== signature) {
      const drawn = meshOf()?.bodies ? new Set(meshOf().bodies.map((body) => body.id)) : null;
      const owners = new Set((rawTopology.owners ?? []).map((owner) => owner.body));
      const shown = (body) => !drawn || owners.has(body) || drawn.has(body);
      view = visibleTopology({ ...rawTopology, edges: (rawTopology.edges ?? []).filter((edge) => shown(edge.body)), vertices: (rawTopology.vertices ?? []).filter((vertex) => shown(vertex.body)) }, sketchHidden);
      viewSource = rawTopology;
      viewSignature = signature;
      lookups = {
        edges: new Map(view.edges.map((edge) => [`${edge.body}|${edge.index}`, edge])),
        profiles: new Map(view.profiles.map((profile) => [profile.body, profile])),
      };
    }
    return view;
  }

  // ---- Worker requests --------------------------------------------------------------------
  async function loadTopology() {
    rawTopology = null;
    view = null;
    topologyState = 'loading';
    const outcome = await topologyRunner.run(() => kernel.inspect(resolveDocument(), { op: 'topology' }));
    if (!outcome.current) return;
    if (outcome.error) {
      topologyState = 'error';
      topologyProblem = errorText(outcome.error);
    } else {
      const mismatch = temporary?.verify?.(outcome.value) ?? '';
      if (mismatch) { topologyState = 'error'; topologyProblem = mismatch; changed(); return; }
      rawTopology = outcome.value;
      topologyState = 'ready';
      viewSignature = '';
      applyPreselect();
    }
    changed();
  }
  async function runMeasure() {
    const entities = selection.map(requestEntity);
    resultState = 'busy';
    const outcome = await measureRunner.run(() => kernel.inspect(resolveDocument(), { op: 'measure', entities }));
    if (!outcome.current) return;
    if (outcome.error) {
      result = null;
      resultState = 'error';
      problem = errorText(outcome.error);
      if (outcome.error.stale) selection = [];
    } else {
      result = outcome.value;
      resultState = 'ready';
    }
    changed();
  }
  // A new generation: whatever was in flight can no longer be applied. `notify: false` is for callers already inside a render.
  function selectionChanged({ notify = true } = {}) {
    measureRunner.invalidate();
    result = null;
    resultState = 'idle';
    problem = '';
    notice = '';
    copied = null;
    focusRowId = null;
    if (needsKernel(selection)) void runMeasure();
    if (notify) changed();
  }
  // Existing editor selection (faces, edges, bodies) becomes the first measurement when it maps to exact references.
  function applyPreselect() {
    if (!pendingPreselect) return;
    const request = pendingPreselect;
    pendingPreselect = null;
    const mapped = mapPreselection(request, rawTopology);
    // The filter is never changed here: a preselected body or component is the first selection, and hovering still picks
    // vertices, edges and faces. A pick made while the worker was still answering is never overwritten.
    if (mapped.entities.length && !selection.length) selection = mapped.entities;
    selectionChanged({ notify: false });
    notice = preselectionNotice(mapped);
  }

  // ---- Lifecycle --------------------------------------------------------------------------
  function reset() {
    topologyRunner.invalidate();
    measureRunner.invalidate();
    selection = [];
    hover = null;
    focusRowId = null;
    rawTopology = null;
    view = null;
    topologyState = 'idle';
    topologyProblem = '';
    result = null;
    resultState = 'idle';
    problem = '';
    notice = '';
    copied = null;
    press = null;
    lock = null;
    pendingPreselect = null;
  }
  // Focus goes back to whatever started the command (the ribbon button or the Inspect menu button). A shortcut has no
  // invoker, so focus is left where it is; an invoker that is gone or hidden falls back to the ribbon button.
  function restoreFocus() {
    const target = returnFocus;
    returnFocus = null;
    if (!target) return;
    if (target.isConnected && !target.disabled && target.getClientRects().length) target.focus({ preventScroll: true });
    else $('#tool-measure')?.focus({ preventScroll: true });
  }
  // `preselect`: { faces, edges, bodies, skipped } from the editor's own selection (see mapPreselection). `invoker`: the
  // element that had focus when the command was started (read before a menu closes). `temporary`: see above.
  function start({ preselect = null, invoker = document.activeElement, temporary: over = null } = {}) {
    if (active) return false;
    active = true;
    temporary = over;
    reset();
    mode = DEFAULT_MODE; // a filter chosen by hand in an earlier session does not carry over
    lastState = getState();
    meshToken = lastState.mesh;
    docSignature = geometryToken(lastState);
    pendingPreselect = preselect;
    const origin = invoker instanceof HTMLElement && invoker !== document.body ? invoker : null;
    returnFocus = origin?.closest('#inspect-menu') ? $('#inspect-menu-button') : origin;
    void loadTopology();
    changed();
    panel.focus({ preventScroll: true });
    return true;
  }
  function close() {
    if (!active) return false;
    active = false;
    temporary = null;
    reset();
    changed();
    restoreFocus();
    return true;
  }
  // Called at the start of every app render: a changed document or an unusable kernel ends what was measured.
  function sync(state, { unavailable }) {
    if (!active) return;
    lastState = state;
    const hasSketch = geometryFeatures(state).some((feature) => feature.type === 'sketch');
    if (unavailable || state.draft || state.pending || (!state.mesh && !hasSketch)) {
      active = false;
      temporary = null;
      reset();
      restoreFocus();
      return;
    }
    const signature = geometryToken(state);
    if (state.mesh !== meshToken || signature !== docSignature) {
      reset();
      meshToken = state.mesh;
      docSignature = signature;
      void loadTopology();
      return;
    }
    // Component references are bodies resolved at pick time. A metadata change (rename, reparent, ownership, delete) re-resolves them
    // and asks the worker again; the exact face and edge references of other selections are untouched by metadata alone.
    if (selection.some((entity) => entity.type === 'component')) {
      let removed = 0;
      const refreshed = selection.flatMap((entity) => {
        if (entity.type !== 'component') return [entity];
        const live = components.byId(entity.component);
        if (!live || !live.bodies.length) { removed++; return []; }
        return [componentEntity(live.id, live.bodies, live.name)];
      });
      if (JSON.stringify(refreshed) !== JSON.stringify(selection)) {
        selection = refreshed;
        selectionChanged({ notify: false });
        if (removed) notice = `${removed === 1 ? 'A selected component' : 'Selected components'} no longer own${removed === 1 ? 's' : ''} any solid body, so ${removed === 1 ? 'it was' : 'they were'} removed.`;
      }
    }
    const analysisPoints=viewport.analysisPoints();
    const currentPoints=selection.filter(entity=>!entity.analysis || analysisPoints.some(p=>p.analysis===entity.analysis && JSON.stringify(p.point)===JSON.stringify(entity.point)));
    if(currentPoints.length!==selection.length){selection=currentPoints;selectionChanged({notify:false});}
    if(hover?.analysis&&!analysisPoints.some(p=>p.analysis===hover.analysis&&JSON.stringify(p.point)===JSON.stringify(hover.point)))hover=null;
    // The Browser's eye for a sketch changed: hidden sketches stop being pickable and drop out of the selection.
    if (rawTopology) {
      const keep = selection.filter((entity) => !entity.owner || !sketchHidden(entity.owner.sketch));
      if (keep.length !== selection.length) { selection = keep; selectionChanged({ notify: false }); }
      if (hover?.owner && sketchHidden(hover.owner.sketch)) hover = null;
    }
  }

  // ---- Picking ----------------------------------------------------------------------------
  const modsOf = (event) => ({ ctrl: Boolean(event.ctrlKey || event.metaKey), shift: Boolean(event.shiftKey) });
  function pickAt(event) {
    const visible = currentView();
    const mesh = meshOf();
    const { clientX, clientY } = event;
    const found = {};
    if (mode === 'body') {
      const body = viewport.pickBody(clientX, clientY);
      if (body && (!visible || visible.bodies.includes(body))) found.body = bodyEntity(body);
      return choosePick(found, 'body');
    }
    if (mode === 'component') {
      const body = viewport.pickBody(clientX, clientY);
      const owner = body && (!visible || visible.bodies.includes(body)) ? components.ownerOf(body) : null;
      if (owner) found.component = componentEntity(owner.id, owner.bodies, owner.name);
      return choosePick(found, 'component');
    }
    if (!visible) {
      // The worker has not answered yet: solid faces can already be picked from the displayed mesh.
      const face = mesh ? viewport.pickFace(clientX, clientY) : null;
      return face && Number.isInteger(face.index) ? faceEntity(face) : null;
    }
    const points = [...vertexCandidates(visible, mesh?.faces ?? [], { showSnaps: snaps, shift: mods.shift, lock }),...(!lock ? viewport.analysisPoints():[]),...(!lock ? constructionPoints() : [])];
    const hit = viewport.pickInspectPoint(points, clientX, clientY, lock ? LOCKED_POINT_PX : POINT_PX);
    if (hit && !(lock && hit.origin)) found.vertex = {...withOwner(vertexEntity(hit.point, { body: hit.body ?? null, snap: hit.snap ?? null, origin: Boolean(hit.origin) }), visible.owners),...(hit.analysis?{analysis:hit.analysis,analysisLabel:hit.label+' (analysis point)'}:{}),...(hit.construction?{construction:hit.construction}:{})};
    if (lock) return found.vertex ?? null; // a locked snap set picks only from that set
    // `visible.edges` is kept until the topology or visibility changes, so its screen projection is reused while hovering.
    const edge = viewport.pickInspectEdge(visible.edges, clientX, clientY, EDGE_PX, { stable: true });
    if (edge) found.edge = withOwner(edgeEntity(edge), visible.owners);
    // A face is a solid face or a sketch profile, whichever the pointer ray meets first.
    const solid = mesh ? viewport.pickFace(clientX, clientY) : null;
    const depth = viewport.pickDepth(clientX, clientY);
    const profileHit = visible.profiles.length ? pickProfile(visible.profiles, viewport.ray(clientX, clientY)) : null;
    const profileFirst = profileHit && (depth === null || profileHit.distance <= depth + Math.max(0.5, profileHit.distance * 0.005));
    if (profileFirst) found.face = withOwner(faceEntity({ body: profileHit.profile.body, index: 0, center: profileHit.profile.center }), visible.owners);
    else if (solid && Number.isInteger(solid.index)) found.face = faceEntity(solid);
    return choosePick(found, 'geometry');
  }
  function setHover(next) {
    if ((next ? entityKey(next) : '') === (hover ? entityKey(hover) : '')) return;
    hover = next;
    changed();
  }
  // Ctrl/Cmd locks the snap set to whatever solid or sketch is under the pointer; Shift hides the extra snap points.
  function applyModifiers(next) {
    if (next.ctrl === mods.ctrl && next.shift === mods.shift) return false;
    const pressed = next.ctrl && !mods.ctrl;
    mods = next;
    if (!mods.ctrl) lock = null;
    else if (pressed) lock = hover ? ownerKey(hover) : null;
    return true;
  }
  function modifiersChanged(next) {
    if (!active || !applyModifiers(next)) return;
    if (lastPointer) hover = pickAt(lastPointer);
    if (mods.ctrl && !lock && hover) lock = ownerKey(hover);
    changed();
  }

  // ---- Highlights over the model ------------------------------------------------------------
  const focusRow = () => (focusRowId ? rowById(focusRowId) : null);
  const focusEntities = () => (focusRow()?.show?.entities ?? []).map((index) => selection[index]).filter(Boolean);
  const bodiesOf = (entity) => (entity.type === 'component' ? entity.bodies : entity.type === 'body' ? [entity.body] : []);
  const selectedBodies = () => selection.flatMap(bodiesOf);
  const facesOf = (entity) => (meshOf()?.faces ?? []).filter((face) => (entity.type === 'component' ? entity.bodies.includes(face.body) : face.body === entity.body && (entity.type === 'body' || face.index === entity.index)));
  const isSolidFace = (entity) => (entity.type === 'face' && !entity.owner) || entity.type === 'body' || entity.type === 'component';
  function applyHighlight() {
    const bodyHighlighted = new Set(selectedBodies());
    const selectedFaces = selection.filter(isSolidFace).flatMap(facesOf).filter((face) => !bodyHighlighted.has(face.body));
    const chosen = new Set(selection.map(entityKey));
    const over = [];
    if (hover && isSolidFace(hover) && !chosen.has(entityKey(hover))) over.push(...facesOf(hover));
    for (const entity of focusEntities()) if (isSolidFace(entity)) over.push(...facesOf(entity));
    const signature = JSON.stringify([selectedFaces.map((face) => [face.body, face.index]), over.map((face) => [face.body, face.index])]);
    // Tints are triangles of the displayed mesh: a replaced mesh hides them, so it applies them again.
    if (signature === highlightSignature && meshOf() === highlightMesh) return;
    highlightSignature = signature;
    highlightMesh = meshOf();
    viewport.setInspectHighlight(selectedFaces, over.length ? over : null);
  }

  // ---- Overlay: measured segment, points, sketch regions and label ------------------------------
  const fixed = (value) => value.toFixed(1);
  function polylinePath(flat) {
    let path = '';
    let drawing = false;
    for (let at = 0; at + 2 < flat.length; at += 3) {
      const p = viewport.project([flat[at], flat[at + 1], flat[at + 2]]);
      if (!p.visible) { drawing = false; continue; }
      path += `${drawing ? 'L' : 'M'}${fixed(p.x)},${fixed(p.y)}`;
      drawing = true;
    }
    return path;
  }
  function ringPath(points) {
    const projected = points.map((point) => viewport.project(point));
    if (projected.length < 3 || projected.some((p) => !p.visible)) return '';
    return `M${projected.map((p) => `${fixed(p.x)},${fixed(p.y)}`).join('L')}Z`;
  }
  function profilePath(profile) { return [profile.polygon, ...(profile.holes ?? [])].map(ringPath).join(''); }
  const edgeOf = (entity) => lookups.edges.get(`${entity.body}|${entity.index}`) ?? null;
  const profileOf = (entity) => lookups.profiles.get(entity.body) ?? null;
  function draw() {
    const visible = active ? currentView() : null;
    const shown = active && Boolean(lastState) && (Boolean(meshOf()) || Boolean(visible));
    layer.toggleAttribute('hidden', !shown);
    label.toggleAttribute('hidden', true);
    if (!shown) { layer.replaceChildren(); return; }
    const parts = [];
    const dot = (point, className, radius) => {
      const p = viewport.project(point);
      if (p.visible) parts.push(`<circle class="${className}" cx="${fixed(p.x)}" cy="${fixed(p.y)}" r="${radius}"/>`);
      return p;
    };
    const chosen = new Set(selection.map(entityKey));
    const focused = new Set(focusEntities().map(entityKey));
    // Sketch profiles and edges, drawn here because they are not triangles of the solid mesh.
    const region = (entity, kind) => {
      const profile = entity.type === 'face' && entity.owner?.kind === 'profile' ? profileOf(entity) : null;
      if (profile) { const d = profilePath(profile); if (d) parts.push(`<path class="measure-profile measure-profile-${kind}" d="${d}"/>`); return; }
      const edge = entity.type === 'edge' ? edgeOf(entity) : null;
      if (edge) { const d = polylinePath(edge.points); if (d) parts.push(`<path class="measure-edge measure-edge-${kind}" d="${d}"/>`); }
    };
    if (hover && !chosen.has(entityKey(hover))) region(hover, 'hover');
    for (const entity of selection) region(entity, 'selected');
    for (const entity of focusEntities()) region(entity, 'focus');
    if (visible && mode === 'geometry' && (snaps || lock) && !mods.shift) {
      const markers = vertexCandidates(visible, meshOf()?.faces ?? [], { showSnaps: snaps, shift: false, lock }).filter((candidate) => candidate.snap);
      for (const { point } of markers.slice(0, MAX_SNAP_MARKERS)) dot(point, 'measure-snap', 3.5);
    }
    const overlay = emphasize(measurementOverlay(selection, result, prefs), focusRow());
    for (const axis of overlay.axes) {
      const a = viewport.project(axis.from);
      const b = viewport.project(axis.to);
      if (a.visible && b.visible) parts.push(`<path class="measure-axis measure-axis-${axis.role}" d="M${fixed(a.x)},${fixed(a.y)}L${fixed(b.x)},${fixed(b.y)}"/>`);
    }
    for (const arc of overlay.arcs) {
      const d = polylinePath(arc.flat());
      if (d) parts.push(`<path class="measure-arc" d="${d}"/>`);
    }
    for (const line of overlay.lines) {
      const a = viewport.project(line.from);
      const b = viewport.project(line.to);
      if (a.visible && b.visible) parts.push(`<path class="measure-line measure-line-${line.role}${line.focus ? ' measure-line-focus' : ''}" d="M${fixed(a.x)},${fixed(a.y)}L${fixed(b.x)},${fixed(b.y)}"/>`);
    }
    for (const { point, focus } of overlay.dots) dot(point, focus ? 'measure-dot measure-dot-focus' : 'measure-dot', 5);
    if (hover?.type === 'vertex') dot(hover.point, 'measure-hover-point', 7);
    if (overlay.label) {
      const anchor = viewport.project(overlay.label.at);
      if (anchor.visible) {
        const relative = (element) => {
          if (!element || element.hidden) return null;
          const area = container.getBoundingClientRect();
          const box = element.getBoundingClientRect();
          return { left: box.left - area.left, top: box.top - area.top, width: box.width, height: box.height };
        };
        const spot = placeLabel(anchor, [[14, -LABEL_HEIGHT - 8], [-14 - LABEL_WIDTH, -LABEL_HEIGHT - 8], [14, 12], [-14 - LABEL_WIDTH, 12]],
          container.clientWidth, container.clientHeight, [relative(viewControls), relative(panel)].filter(Boolean));
        const end = leaderEnd(anchor, spot);
        parts.push(`<path class="measure-leader" d="M${fixed(anchor.x)},${fixed(anchor.y)}L${fixed(end.x)},${fixed(end.y)}"/>`);
        label.textContent = overlay.label.text;
        label.style.left = `${spot.left}px`;
        label.style.top = `${spot.top}px`;
        label.removeAttribute('hidden');
      }
    }
    layer.innerHTML = parts.join('');
  }

  // ---- Panel ---------------------------------------------------------------------------------
  function hintText() {
    if (topologyState === 'loading') return { text: 'Reading the exact geometry…', keep: true };
    if (topologyState === 'error') return { text: topologyProblem, tone: 'warn', keep: true };
    if (problem) return { text: problem, tone: 'warn', keep: true };
    if (resultState === 'busy') return { text: 'Measuring…', keep: true };
    if (notice) return { text: notice, tone: 'warn' };
    const visible = currentView();
    if (visible && !hasMeasurable(visible)) return { text: 'Nothing visible to measure: add a body or show a finished sketch.', tone: 'warn' };
    if (!selection.length) return { text: mode === 'body' ? 'Click a body to measure it.' : mode === 'component' ? 'Click a body or a Browser component to measure its component.' : 'Click the vertex, edge, face or sketch profile under the pointer; a Browser row measures a whole body or component.' };
    if (selection.length === 1) return { text: selection[0].type === 'vertex' ? 'Click another point for the distance; three vertices give an angle.' : 'Click a second item for the shortest distance.' };
    if (selection.every((entity) => entity.type === 'vertex') && selection.length < 3) return { text: 'Click a third vertex for the angle at the second.' };
    return { text: 'Click another item to start a new measurement.' };
  }
  // While the pointer is over something, the hint line names what a click would pick ("Edge · Body1", with the component the body
  // belongs to, e.g. a linked part). Progress and errors keep the line; a notice comes back when the pointer leaves.
  function hoverHint(base) {
    if (!hover || base.keep) return base;
    const body = hover.owner || hover.type === 'component' || hover.origin || hover.analysis || hover.construction ? null : hover.body;
    const owner = body ? components.ownerOf(body) : null; // a body directly in the document (Root) needs no component name
    const chosen = selection.some((entity) => entityKey(entity) === entityKey(hover));
    return { text: `${labelOf(hover)}${owner?.name && owner.id !== 'root' ? ` (${owner.name})` : ''} · click to ${chosen ? 'remove it' : 'measure'}`, hover: true };
  }
  function rowElement(row) {
    const line = document.createElement('div');
    line.className = 'measure-row';
    line.setAttribute('role', 'listitem');
    line.dataset.row = row.id;
    line.innerHTML = `<span class="row-label">${escapeText(row.label)}</span>`;
    if (row.kind === 'note' || row.kind === 'text') {
      line.insertAdjacentHTML('beforeend', `<span class="${row.kind === 'note' ? 'measure-note' : 'measure-plain'}">${escapeText(row.text)}</span>`);
      return line;
    }
    const value = document.createElement('button');
    value.type = 'button';
    value.className = 'measure-value';
    value.dataset.row = row.id;
    value.dataset.copy = row.text;
    value.title = row.hint ? `${row.hint}. Click to copy` : 'Click to copy';
    value.setAttribute('aria-label', `${row.label} ${row.text}${row.secondary ? ` (${row.secondary})` : ''}. Click to copy`);
    value.innerHTML = `${escapeText(row.text)}${row.secondary ? `<small>${escapeText(row.secondary)}</small>` : ''}`;
    if (copied?.id === row.id) value.dataset.copied = 'true';
    value.addEventListener('click', () => { void copy(row.id, row.text); });
    // Hovering or keyboard-focusing a value shows what it measures on the model.
    for (const [on, off] of [['pointerenter', 'pointerleave'], ['focus', 'blur']]) {
      value.addEventListener(on, () => setFocusRow(row.id));
      value.addEventListener(off, () => setFocusRow(null));
    }
    line.append(value);
    return line;
  }
  function sectionElement(section) {
    const element = document.createElement('section');
    element.className = 'measure-section';
    element.dataset.section = section.id;
    element.setAttribute('role', 'group');
    element.setAttribute('aria-labelledby', `measure-heading-${section.id}`);
    element.innerHTML = `<h3 id="measure-heading-${section.id}">${escapeText(section.title)}</h3>`;
    if (/^s[1-3]$/.test(section.id)) {
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.className = 'measure-remove';
      remove.setAttribute('aria-label', `Remove Selection ${section.id.slice(1)}`);
      remove.title = 'Remove this selection';
      remove.textContent = '×';
      remove.addEventListener('click', () => {
        selection = selection.filter((_, index) => index !== Number(section.id.slice(1)) - 1);
        selectionChanged();
        panel.focus({ preventScroll: true });
      });
      const header = document.createElement('div');
      header.className = 'measure-section-heading';
      header.append(element.querySelector('h3'), remove);
      element.prepend(header);
    }
    if (section.subtitle) element.insertAdjacentHTML('beforeend', `<p class="section-sub">${escapeText(section.subtitle)}</p>`);
    if (section.note) element.insertAdjacentHTML('beforeend', `<p class="section-note">${escapeText(section.note)}</p>`);
    const list = document.createElement('div');
    list.setAttribute('role', 'list');
    list.append(...section.rows.map(rowElement));
    element.append(list);
    return element;
  }
  function publishState() {
    const texts = Object.fromEntries(modelRows(model).map((row) => [row.id, row.text]));
    const secondary = Object.fromEntries(modelRows(model).filter((row) => row.secondary).map((row) => [row.id, row.secondary]));
    const visible = currentView();
    container.dataset.measure = JSON.stringify({
      active, topology: topologyState, state: resultState, mode, snaps, modifiers: mods, lock, prefs,
      selection: selection.map(labelOf), hover: hover ? labelOf(hover) : null, focus: focusRowId, rows: texts, secondary,
      sections: model.sections.map((section) => section.id), notice,
      diagnostics: (visible?.diagnostics ?? []).map((item) => `${sketchName(lastState, item.sketch)}: ${item.message}`),
      visible: visible ? { bodies: visible.bodies.length, edges: visible.edges.length, vertices: visible.vertices.length, profiles: visible.profiles.length } : null,
    });
    panel.dataset.lastCopied = lastCopied;
  }
  function renderPanel() {
    model = measurementModel(selection, result, prefs, { label: labelOf, mass });
    if (focusRowId && !rowById(focusRowId)) focusRowId = null;
    const note = hintText();
    const visible = currentView();
    const diagnostics = (visible?.diagnostics ?? []).map((item) => `${sketchName(lastState, item.sketch)}: ${item.message}`);
    const signature = JSON.stringify([
      model.sections.map((section) => [section.id, section.title, section.subtitle, section.note, section.pending, section.rows.map((row) => [row.id, row.label, row.kind, row.text, row.secondary, row.hint])]),
      note, mode, prefs, snaps, copied?.id ?? null, topologyState, diagnostics,
    ]);
    publishState();
    const shown = hoverHint(note);
    if (hint.textContent !== shown.text) hint.textContent = shown.text;
    if (shown.tone) hint.dataset.tone = shown.tone; else delete hint.dataset.tone;
    if (shown.hover) hint.dataset.hover = 'true'; else delete hint.dataset.hover;
    if (signature === panelSignature) return;
    panelSignature = signature;
    // Rebuilding the rows must not drop keyboard focus from the value being used (e.g. right after copying it).
    const focusedRow = sectionsHost.contains(document.activeElement) ? document.activeElement.dataset?.row : null;
    diagnosticsBox.replaceChildren(...diagnostics.map((text) => Object.assign(document.createElement('div'), { textContent: text })));
    diagnosticsBox.hidden = !diagnostics.length;
    for (const child of diagnosticsBox.children) child.setAttribute('role', 'listitem');
    sectionsHost.replaceChildren(...model.sections.map(sectionElement));
    if (focusedRow) sectionsHost.querySelector(`button[data-row="${CSS.escape(focusedRow)}"]`)?.focus({ preventScroll: true });
    modeSelect.value = mode;
    precisionSelect.value = String(prefs.precision);
    secondarySelect.value = prefs.secondary;
    deltaSelect.value = prefs.delta;
    snapsBox.checked = snaps;
    snapsBox.disabled = mode === 'body';
    const spoken = [note.text, model.summary].filter(Boolean).join('. ');
    if (spoken !== liveText) { liveText = spoken; live.textContent = spoken; }
  }

  async function copy(id, text) {
    let ok = false;
    try {
      await navigator.clipboard.writeText(text);
      ok = true;
    } catch {
      const area = document.createElement('textarea');
      area.value = text;
      area.setAttribute('readonly', '');
      area.style.cssText = 'position:fixed;opacity:0;pointer-events:none';
      document.body.append(area);
      area.select();
      try { ok = document.execCommand('copy'); } catch { ok = false; }
      area.remove();
    }
    if (!ok) return;
    copied = { id };
    lastCopied = text;
    changed();
    setTimeout(() => { if (copied?.id === id) { copied = null; changed(); } }, COPIED_MS);
  }
  function setFocusRow(id) {
    if ((id ?? null) === focusRowId) return;
    focusRowId = id ?? null;
    publishState();
    applyHighlight();
    draw();
  }

  // The app render calls this after it has placed the mesh; it only mirrors state into the DOM and viewport.
  function render() {
    panel.hidden = !active;
    if (!active) {
      if (wasShown) {
        wasShown = false;
        highlightSignature = '';
        highlightMesh = null;
        panelSignature = '';
        viewport.setInspectHighlight([], null);
        delete container.dataset.measure;
        draw();
      }
      return;
    }
    wasShown = true;
    renderPanel();
    applyHighlight();
    draw();
  }

  // ---- Pointer and keyboard --------------------------------------------------------------------
  function pointerMove(event) {
    if (!active) return;
    lastPointer = { clientX: event.clientX, clientY: event.clientY };
    applyModifiers(modsOf(event));
    if (event.buttons & ~1) { setHover(null); return; } // middle/right drag is navigation, never a pick
    const next = pickAt(event);
    if (mods.ctrl && !lock && next) lock = ownerKey(next);
    setHover(next);
  }
  function pointerDown(event) {
    press = active && event.button === 0 ? { x: event.clientX, y: event.clientY, id: event.pointerId } : null;
  }
  function pointerUp(event) {
    const start = press;
    press = null;
    if (!active || !start || event.button !== 0 || start.id !== event.pointerId || Math.hypot(event.clientX - start.x, event.clientY - start.y) > CLICK_PX) return;
    applyModifiers(modsOf(event));
    const entity = pickAt(event);
    if (!entity) return;
    selection = selectEntity(selection, entity);
    selectionChanged();
  }
  function pointerLeave() {
    press = null;
    lastPointer = null;
    setHover(null);
  }
  function key(event) {
    if (!active) return false;
    if (event.key === 'Escape') { event.preventDefault(); close(); return true; }
    // Over an open edit, Enter never reaches the edit (it would apply it): a focused control of the panel still takes it.
    if (temporary && event.key === 'Enter') {
      if (!(event.target instanceof Element && event.target.closest('#measure-panel button, #measure-panel select, #measure-panel input'))) event.preventDefault();
      return true;
    }
    return false;
  }

  function clear() {
    if (!active) return;
    selection = [];
    selectionChanged();
  }

  // ---- Panel controls --------------------------------------------------------------------------
  const remember = (next) => { prefs = normalizePrefs({ ...prefs, ...next }); savePrefs(storage, prefs); changed(); };
  modeSelect.value = mode;
  precisionSelect.value = String(prefs.precision);
  secondarySelect.value = prefs.secondary;
  deltaSelect.value = prefs.delta;
  $('#measure-close').addEventListener('click', close);
  $('#measure-done').addEventListener('click', close);
  $('#measure-clear').addEventListener('click', clear);
  modeSelect.addEventListener('change', () => { if (MODES.includes(modeSelect.value)) { mode = modeSelect.value; hover = null; lock = null; changed(); } else modeSelect.value = mode; });
  precisionSelect.addEventListener('change', () => remember({ precision: precisionSelect.value === 'all' ? 'all' : Number(precisionSelect.value) }));
  secondarySelect.addEventListener('change', () => remember({ secondary: secondarySelect.value }));
  deltaSelect.addEventListener('change', () => remember({ delta: deltaSelect.value }));
  snapsBox.addEventListener('change', () => { snaps = snapsBox.checked; hover = null; changed(); });
  for (const type of ['keydown', 'keyup']) window.addEventListener(type, (event) => { if (active && ['Control', 'Meta', 'Shift'].includes(event.key)) modifiersChanged(modsOf(event)); });
  window.addEventListener('blur', () => modifiersChanged({ ctrl: false, shift: false }));

  return {
    get active() { return active; },
    get temporary() { return Boolean(temporary); },
    get mode() { return mode; },
    start, close, clear, sync, render, draw, key, selectedBodies,
    // Browser rows reach whole bodies and components whatever the filter (Fusion): a body row picks that body, a component row
    // (a linked or inserted part's too) picks that component, with the same selection rules as a click on the canvas.
    pickBody(id) {
      if (!active || !id) return false;
      const drawn = meshOf()?.bodies;
      const visible = currentView();
      if (drawn && !drawn.some((body) => body.id === id)) { notice = 'That body is hidden; show it to measure it.'; changed(); return true; }
      if (visible && !visible.bodies.includes(id)) { notice = 'That body has no exact geometry to measure.'; changed(); return true; }
      selection = selectEntity(selection, bodyEntity(id));
      selectionChanged();
      return true;
    },
    pickComponent(id) {
      if (!active) return false;
      const live = components.byId(id);
      if (!live || !live.bodies.length) { notice = 'That component owns no solid body to measure.'; changed(); return true; }
      selection = selectEntity(selection, componentEntity(live.id, live.bodies, live.name));
      selectionChanged();
      return true;
    },
    // A Browser construction point row is measured like a click on its marker.
    pickConstructionRow(id) {
      if (!active) return false;
      const mark = publishedMarks().find((item) => item.id === id && item.kind === 'point');
      if (!mark) { notice = 'Only construction points can be measured from the Browser; pick an axis on the canvas by its points.'; changed(); return true; }
      selection = selectEntity(selection, { ...vertexEntity(mark.point), construction: id });
      selectionChanged();
      return true;
    },
    pointerMove, pointerDown, pointerUp, pointerLeave,
    modes: MODES.map((name) => [name, MODE_LABELS[name]]),
  };
}
