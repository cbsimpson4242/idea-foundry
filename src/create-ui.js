// Create > Pipe, Hole and Mirror (Fusion-style): one docked command panel with named selection fields (Path; Face / Point, References,
// Sketch Points, Object; Objects, Mirror Plane), the on-canvas pick layer for sketch curves and points, and the handles: the pipe's
// distance along its path, the hole's centre on its face and its depth arrow. The recipes and rules live in pipe.js, hole.js and
// mirror.js and the exact solids in create-kernel.js / kernel.js. Like Revolve, Sweep and Loft (form-ui.js) this module owns its
// session, the picking and the preview/commit/cancel lifecycle, and talks to main.js only through the callbacks it is given.
//
// Picks are made on the model as it was before the step (the editor's input mesh) and on the sketches before it. Releasing a handle
// drag, a pick or a typed value only previews; OK / Enter commits one timeline step and one Undo step; Cancel / Esc restores the
// accepted model.
import { showPanelMessage } from './messages.js';
import { createRemembered } from './remembered.js';
import { expressionRecorder, fieldNumber } from './expression-field.js';
import { reachableSpot } from './handle-reach.js';
import { PIPE_SECTION_LABELS, describePipe, isPipe, normalizePipe, validatePipe } from './pipe.js';
import {
  CLEARANCE_SIZES, DEFAULT_HOLE, HOLE_TYPE_LABELS, centreFromEdges, defaultThreadChoice, describeHole, edgeDistance, isHole, normalizeHole, projectToPlane, validateHole,
} from './hole.js';
import { MIRROR_TYPE_LABELS, describeMirror, isMirror, validateMirror } from './mirror.js';
import { describeRib, isRibOrWeb, normalizeRib, validateRib } from './rib.js';
import { describeBoundaryFill, isBoundaryFill, validateBoundaryFill } from './boundary-fill.js';
import { THREAD_CATALOG, THREAD_TYPES } from './thread.js';
import { chainPolylines, pathFraction, pointAtFraction } from './form-features.js';
import { faceObject, planeObject } from './extrude-options.js';
import { edgePatternReference } from './pattern-references.js';
import { pickMark, publishedMarks } from './construction-picks.js';
import { curveOf } from './sketch-model.js';
import { curveSamples } from './sketch-geometry.js';
import { NAMED_PLANES, frameOf, planePoint } from './frames.js';
import { holeGhost, holePreviewDepth, meshBounds } from './hole-preview.js';
import { handleSnapStep, snapFrom } from './drag-snap.js';
import { CENTRE_EDGE_RADIUS, centreOf, circleEdges, faceForCentre, nearestCentre, nextShownCentres, offeredCentres as centresOffered, snappedCentre, uniqueCentres } from './centre-snap.js';
import { resolveFeatures } from './document.js';
import { displayName, featuresBefore, geometryFeatures, timelinePositionOf } from './timeline-view.js';

const $ = (id) => document.getElementById(id);
const NS = 'http://www.w3.org/2000/svg';
const svg = (name, attrs = {}) => { const element = document.createElementNS(NS, name); for (const [key, value] of Object.entries(attrs)) element.setAttribute(key, value); return element; };
const sub = (a, b) => a.map((value, axis) => value - b[axis]);
const add = (a, b) => a.map((value, axis) => value + b[axis]);
const scale = (a, s) => a.map((value) => value * s);
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
// Numbers or expressions (expression-field.js), in millimetres unless the field is an angle or a fraction.
const number = (text, unit = 'mm') => fieldNumber(text, unit);
const round = (value, digits = 2) => Math.round(value * 10 ** digits) / 10 ** digits;
const flat = (points) => points.flat();
const unflat = (values) => Array.from({ length: values.length / 3 }, (_, i) => values.slice(i * 3, i * 3 + 3));
const sameEdge = (a, b) => ['a', 'm', 'b'].every((key) => Math.hypot(...sub(a[key], b[key])) <= 1e-6 * Math.max(1, Math.hypot(...a[key])));
export const CREATE_KINDS = ['pipe', 'hole', 'mirror', 'rib', 'web', 'boundary-fill'];
const LABELS = { pipe: 'Pipe', hole: 'Hole', mirror: 'Mirror', rib: 'Rib', web: 'Web', 'boundary-fill': 'Boundary Fill' };
const isCreate = (feature) => isPipe(feature) || isHole(feature) || isMirror(feature) || isRibOrWeb(feature) || isBoundaryFill(feature);
// Rib and Web pick sketch curves in the Path field (lines and arcs of one sketch).
const curvesKind = (kind) => kind === 'pipe' || kind === 'rib' || kind === 'web';
const PROMPTS = {
  path: 'Select the path: connected sketch curves or body edges, in order',
  face: 'Click a flat face where the hole goes, or the centre marker of a circular edge',
  // Single Hole once placed: another click on a face moves the hole there (Fusion), the centre handle drags it.
  'face-placed': 'Click to place the hole, or drag its centre',
  ref1: 'Select a straight edge to dimension the hole from',
  ref2: 'Select a second straight edge, crossing the first',
  points: 'Select sketch points, or circle and arc centres, of one sketch',
  object: 'Select a plane or flat face the hole runs to',
  objects: 'Select the bodies to mirror',
  'objects-features': 'Select the features to mirror: timeline features or a face they made',
  plane: 'Select the mirror plane: an origin or construction plane, or a flat face',
  tools: 'Select the tools: bodies (canvas or Browser) and origin or construction planes (Browser)',
};
// Rows each kind shows (the panel hides the rest).
const ROWS = {
  pipe: ['path', 'distance', 'section', 'size', 'hollow', 'thickness', 'operation'],
  hole: ['placement', 'face', 'ref1', 'ref1-distance', 'ref2', 'ref2-distance', 'points', 'extent', 'depth', 'object', 'flip', 'hole-type', 'tap',
    'clearance-standard', 'clearance-size', 'clearance-fit', 'thread-type', 'thread-size', 'thread-designation', 'modeled', 'diameter',
    'cbore-diameter', 'cbore-depth', 'csink-diameter', 'csink-angle', 'drill', 'drill-angle'],
  mirror: ['mirror-type', 'objects', 'plane', 'compute', 'operation'],
  rib: ['path', 'rib-thickness', 'rib-side', 'rib-flip', 'rib-extent', 'rib-depth', 'rib-depth-flip'],
  web: ['path', 'rib-thickness', 'rib-extent', 'rib-depth', 'rib-depth-flip'],
  'boundary-fill': ['tools', 'cells', 'operation'],
};

// `instant` (instant-command.js instantCommand, optional): the Hole's instant preview. `live()` is asked on each drag event of a hole handle:
// true when the event's candidate is drawn at once (hole-preview.js) and the exact build waits for the pointer to rest or let go;
// false, and the exact preview is asked for at once as before. `end()` forgets the proxy and any pending ask.
export function createCreateUI({ editor, viewport, container, changed, canStart, prepare, kernelReady, formatMm, sketchHidden = () => false, instant = null }) {
  let session = null;
  let previewing = Promise.resolve(false);
  let serial = 0;
  let drag = null;
  const layer = svg('svg', { id: 'create-layer', 'aria-hidden': 'true' });
  container.append(layer);
  const el = Object.fromEntries([
    'panel', 'title', 'info', 'note', 'ok', 'cancel', 'mirror-type', 'objects', 'objects-clear', 'plane', 'plane-clear', 'compute', 'placement',
    'face', 'face-clear', 'ref1', 'ref1-clear', 'ref1-distance', 'ref2', 'ref2-clear', 'ref2-distance', 'points', 'points-clear', 'path', 'path-clear',
    'distance', 'section', 'size', 'hollow', 'thickness', 'extent', 'object', 'object-clear', 'flip', 'hole-type', 'tap', 'clearance-size', 'clearance-fit',
    'thread-type', 'thread-size', 'thread-designation', 'modeled', 'cbore-diameter', 'cbore-depth', 'csink-diameter', 'csink-angle', 'diameter', 'depth',
    'drill', 'drill-angle', 'operation', 'tools', 'tools-clear', 'cells', 'rib-thickness', 'rib-side', 'rib-flip', 'rib-extent', 'rib-depth', 'rib-depth-flip',
  ].map((key) => [key, $(`create-${key}`)]));
  const rows = Object.fromEntries([...el.panel.querySelectorAll('[data-create-row]')].map((row) => [row.dataset.createRow, row]));
  const isDraft = () => isCreate(editor.state.draft) && editor.state.draft.type === session?.kind;
  const busy = () => !session || !isDraft() || editor.state.pending || !kernelReady();

  // ---- The recipe ------------------------------------------------------------------------------
  // The recipe keeps the expressions typed into its fields (expression-field.js).
  function candidate(id = editor.state.draft?.id) {
    const r = expressionRecorder();
    return r.attach(recipe(id, r.num));
  }
  function recipe(id, num) {
    const s = session, t = s.texts;
    if (s.kind === 'pipe') {
      const hollow = t.hollow === true;
      return normalizePipe({
        id, type: 'pipe', path: s.path.map((item) => structuredClone(item.ref)), distance: num('distance', t.distance, ''), section: t.section, size: num('size', t.size),
        ...(hollow ? { hollow: true, thickness: num('thickness', t.thickness) } : {}), operation: s.operation,
      });
    }
    if (s.kind === 'boundary-fill') return { id, type: 'boundary-fill', tools: structuredClone(s.tools), cells: s.cells.map((point) => [...point]), operation: s.operation };
    if (s.kind === 'rib' || s.kind === 'web') {
      const curves = s.path.filter((item) => item.ref.sketch);
      return normalizeRib({
        id, type: s.kind, sketch: curves[0]?.ref.sketch ?? '', curves: curves.map((item) => item.ref.entity), thickness: num('thickness', t.ribThickness),
        ...(s.kind === 'rib' ? { thicknessSide: t.ribSide, flip: t.ribSide === 'one' && t.ribFlip === true, depthFlip: t.ribDepthFlip === true } : { flip: t.ribDepthFlip === true }),
        extent: t.ribExtent, ...(t.ribExtent === 'depth' ? { depth: num('depth', t.ribDepth) } : {}),
      });
    }
    if (s.kind === 'mirror') {
      return { id, type: 'mirror', objectType: t.mirrorType, objects: [...s.objects], ...(s.plane ? { plane: structuredClone(s.plane) } : {}), ...(t.mirrorType === 'bodies' ? { operation: s.operation } : {}) };
    }
    const hole = { id, type: 'hole', placement: t.placement };
    if (t.placement === 'point') {
      if (s.face) hole.face = structuredClone(s.face);
      if (s.point) hole.point = [...s.point];
      // A hole at a construction point follows that point (document.js resolves `point` from it).
      if (s.at) hole.at = structuredClone(s.at);
      // A hole at a circle centre follows that circular edge (the kernel resolves its exact centre, create-kernel.js holeAxes).
      else if (s.center) hole.center = structuredClone(s.center);
      const refs = s.at || s.center ? [] : s.refs.filter(Boolean).map((ref, i) => ({ edge: structuredClone(ref.ref), distance: num(`refs.${i}.distance`, ref.text) }));
      if (refs.length) hole.refs = refs;
    } else {
      if (s.sketch) hole.sketch = s.sketch;
      hole.points = [...s.points];
    }
    Object.assign(hole, {
      holeType: t.holeType, tap: t.tap, diameter: num('diameter', t.diameter), clearance: { size: t.clearanceSize, fit: t.clearanceFit },
      thread: { threadType: t.threadType, size: t.threadSize, designation: t.threadDesignation, modeled: t.modeled === true },
      cboreDiameter: num('cboreDiameter', t.cboreDiameter), cboreDepth: num('cboreDepth', t.cboreDepth), csinkDiameter: num('csinkDiameter', t.csinkDiameter), csinkAngle: num('csinkAngle', t.csinkAngle, 'deg'),
      extent: t.extent, depth: num('depth', t.depth), ...(s.object ? { object: structuredClone(s.object) } : {}), drillPoint: t.drill, drillAngle: num('drillAngle', t.drillAngle, 'deg'),
      ...(t.flip ? { flip: true } : {}),
    });
    return normalizeHole(hole);
  }
  // Rib and Web take sketch curves of one sketch only (no body edges).
  const validateCurves = (feature) => {
    if (session.path.some((item) => !item.ref.sketch)) throw new Error(`A ${LABELS[session.kind].toLowerCase()} grows from sketch curves: body edges cannot be used.`);
    if (new Set(session.path.map((item) => item.ref.sketch)).size > 1) throw new Error('Select curves of one sketch.');
    validateRib(feature);
  };
  const validators = { pipe: validatePipe, hole: validateHole, mirror: validateMirror, rib: validateCurves, web: validateCurves, 'boundary-fill': validateBoundaryFill };
  const reason = () => { try { validators[session.kind](candidate('x')); return ''; } catch (cause) { return cause instanceof Error ? cause.message : String(cause); } };
  const isValid = () => Boolean(session) && !reason();

  function sketches() {
    const state = editor.state;
    let resolved = [];
    try { resolved = resolveFeatures(state.draftIndex === null ? geometryFeatures(state) : featuresBefore(state, state.draftIndex)); } catch { resolved = []; }
    return resolved.filter((feature) => feature.type === 'sketch');
  }
  const inputMesh = () => session?.inputMesh ?? null;

  // ---- Preview -----------------------------------------------------------------------------------
  function afterChange() {
    const state = editor.state;
    if (!session || !state.draft || state.pending) { changed(); return; }
    session.notice = '';
    if (isValid()) {
      const token = ++serial;
      const feature = candidate();
      const infer = session.kind === 'pipe' && !session.explicitOperation;
      previewing = editor.preview(feature, infer ? { inferProfileOperation: feature.id } : undefined).then((ok) => {
        if (ok && token === serial && session && infer && editor.state.previewFeature) session.operation = editor.state.previewFeature.operation;
        if (token === serial) changed();
        return ok && token === serial;
      });
    } else { serial++; previewing = Promise.resolve(false); editor.discardPreview(); }
    changed();
  }

  // ---- Lifecycle ---------------------------------------------------------------------------------
  // A Hole's diameter and depth as last committed (remembered-values.js remembers them, remembered.js), else the built-in defaults.
  const lastValues = createRemembered();
  const rememberedSize = (name, fallback) => lastValues.get(name, fallback, (text) => typeof text === 'string' && fieldNumber(text) > 0);
  function blank(kind) {
    const thread = defaultThreadChoice();
    return {
      kind, field: null, path: [], tools: [], cells: [], face: null, faceFrame: null, point: null, center: null, centres: [], refs: [null, null], sketch: null, points: [], object: null, objects: [], plane: null,
      texts: {
        distance: '1', section: 'circular', size: '5', hollow: false, thickness: '0.5',
        placement: 'point', holeType: DEFAULT_HOLE.holeType, tap: DEFAULT_HOLE.tap, diameter: rememberedSize('hole.diameter', String(DEFAULT_HOLE.diameter)), depth: rememberedSize('hole.depth', String(DEFAULT_HOLE.depth)),
        extent: DEFAULT_HOLE.extent, drill: DEFAULT_HOLE.drillPoint, drillAngle: String(DEFAULT_HOLE.drillAngle), flip: false,
        cboreDiameter: String(DEFAULT_HOLE.cboreDiameter), cboreDepth: String(DEFAULT_HOLE.cboreDepth), csinkDiameter: String(DEFAULT_HOLE.csinkDiameter), csinkAngle: String(DEFAULT_HOLE.csinkAngle),
        clearanceSize: 'M5', clearanceFit: 'normal', threadType: thread.threadType, threadSize: thread.size, threadDesignation: thread.designation, modeled: false,
        mirrorType: 'bodies', ribThickness: '2', ribSide: 'symmetric', ribFlip: false, ribExtent: 'next', ribDepth: '10', ribDepthFlip: false,
      },
      operation: 'new', explicitOperation: kind === 'mirror' || kind === 'boundary-fill', inputMesh: null, hover: null, notice: '',
    };
  }
  function firstField(s) {
    if (curvesKind(s.kind)) return s.path.length ? null : 'path';
    if (s.kind === 'boundary-fill') return s.tools.some((tool) => tool.kind === 'body') ? null : 'tools';
    if (s.kind === 'mirror') return !s.objects.length ? 'objects' : !s.plane ? 'plane' : null;
    if (s.texts.placement === 'sketch') return s.points.length ? null : 'points';
    return s.face ? null : 'face';
  }
  function begin(index, next) {
    session = next;
    prepare();
    const started = session;
    if (!editor.begin(index === null ? candidate('x') : null, index)) { session = null; changed(); return false; }
    void editor.inputMesh().then((mesh) => {
      if (session !== started) return;
      started.inputMesh = mesh;
      restoreLines(started);
      changed();
    });
    if (index !== null) restoreLines(session);
    afterChange();
    return true;
  }
  // `preselection`: { faces: [face records], curves: [{ sketch, entity }], edges: [edge records], bodies: [ids] }
  function start(kind, preselection = {}) {
    if (!canStart()) return false;
    const next = blank(kind);
    next.inputMesh = editor.state.mesh;
    const { faces = [], curves = [], edges = [], bodies = [] } = preselection;
    if (curvesKind(kind)) {
      for (const curve of curves) addPath(next, { sketch: curve.sketch, entity: curve.entity });
      for (const edge of edges) addPath(next, edgePatternReference(edge), edge.points);
    }
    if (kind === 'hole') {
      const planar = faces.filter((face) => face.plane && face.kind !== 'mesh' && Number.isInteger(face.index));
      const points = curves.map((curve) => sketchPointOf(curve)).filter(Boolean);
      if (points.length) { next.texts.placement = 'sketch'; next.sketch = points[0].sketch; next.points = [...new Set(points.filter((p) => p.sketch === points[0].sketch).map((p) => p.point))]; }
      else if (planar.length === 1) setFace(next, planar[0], planar[0].center);
    }
    if (kind === 'boundary-fill') next.tools = bodies.map((body) => ({ kind: 'body', body }));
    if (kind === 'mirror') {
      next.objects = [...bodies];
      const planar = faces.filter((face) => face.plane && face.kind !== 'mesh' && Number.isInteger(face.index));
      if (planar.length === 1) next.plane = faceObject(planar[0]);
    }
    next.field = firstField(next);
    // A Single Hole placed on its face keeps Face / Point armed: a click elsewhere moves it (Fusion).
    if (kind === 'hole' && next.texts.placement === 'point' && next.face) next.field = 'face';
    return begin(null, next);
  }
  function editExisting(index) {
    const feature = editor.state.features[index];
    if (!isCreate(feature) || !canStart()) return false;
    const next = blank(feature.type);
    const t = next.texts;
    // A field shows the input's expression when it has one (parameters.js).
    const ex = (path, value) => feature.expressions?.[path] ?? String(value);
    next.explicitOperation = true;
    next.operation = feature.operation ?? 'new';
    if (isPipe(feature)) {
      for (const ref of feature.path) addPath(next, structuredClone(ref));
      Object.assign(t, { distance: ex('distance', feature.distance ?? 1), section: feature.section, size: ex('size', feature.size), hollow: feature.hollow === true, thickness: ex('thickness', feature.thickness ?? 0.5) });
    }
    if (isBoundaryFill(feature)) { next.tools = feature.tools.map(({ plane, ...tool }) => structuredClone(tool)); next.cells = feature.cells.map((point) => [...point]); }
    if (isRibOrWeb(feature)) {
      for (const entity of feature.curves) addPath(next, { sketch: feature.sketch, entity });
      Object.assign(t, { ribThickness: ex('thickness', feature.thickness), ribExtent: feature.extent, ribDepth: ex('depth', feature.depth ?? 10),
        ribSide: feature.thicknessSide ?? 'symmetric', ribFlip: feature.type === 'rib' && feature.flip === true, ribDepthFlip: feature.type === 'rib' ? feature.depthFlip === true : feature.flip === true });
    }
    if (isMirror(feature)) {
      t.mirrorType = feature.objectType;
      next.objects = [...feature.objects];
      next.plane = (({ plane, ...rest }) => rest)(structuredClone(feature.plane));
      next.operation = feature.operation ?? 'new';
    }
    if (isHole(feature)) {
      Object.assign(t, {
        placement: feature.placement, holeType: feature.holeType, tap: feature.tap, extent: feature.extent, flip: feature.flip === true,
        ...(feature.diameter !== undefined ? { diameter: ex('diameter', feature.diameter) } : {}), ...(feature.depth !== undefined ? { depth: ex('depth', feature.depth) } : {}),
        ...(feature.drillPoint ? { drill: feature.drillPoint } : {}), ...(feature.drillAngle !== undefined ? { drillAngle: ex('drillAngle', feature.drillAngle) } : {}),
        ...(feature.cboreDiameter !== undefined ? { cboreDiameter: ex('cboreDiameter', feature.cboreDiameter), cboreDepth: ex('cboreDepth', feature.cboreDepth) } : {}),
        ...(feature.csinkDiameter !== undefined ? { csinkDiameter: ex('csinkDiameter', feature.csinkDiameter), csinkAngle: ex('csinkAngle', feature.csinkAngle) } : {}),
        ...(feature.clearance ? { clearanceSize: feature.clearance.size, clearanceFit: feature.clearance.fit } : {}),
        ...(feature.thread ? { threadType: feature.thread.threadType, threadSize: feature.thread.size, threadDesignation: feature.thread.designation, modeled: feature.thread.modeled } : {}),
      });
      if (feature.placement === 'point') {
        next.face = structuredClone(feature.face);
        next.point = [...feature.point];
        if (feature.at) next.at = structuredClone(feature.at);
        if (feature.center) next.center = structuredClone(feature.center);
        (feature.refs ?? []).forEach((ref, i) => { next.refs[i] = { ref: structuredClone(ref.edge), line: null, text: ex(`refs.${i}.distance`, ref.distance) }; });
      } else { next.sketch = feature.sketch; next.points = [...feature.points]; }
      if (feature.object) next.object = (({ plane, ...rest }) => rest)(structuredClone(feature.object));
    }
    next.field = null;
    return begin(index, next);
  }
  async function confirm() {
    if (!session || editor.state.pending || !kernelReady()) return false;
    endDrag();
    if (!isValid()) { session.notice = reason(); changed(); return false; }
    if (session.kind === 'boundary-fill' && !session.cells.length) { session.notice = 'Choose the cells to fill (tick them in the list).'; changed(); return false; }
    const token = serial;
    const ok = await previewing;
    if (!session || token !== serial) return false;
    if (!ok) { session.notice = editor.state.error || 'The preview was refused: fix the selection or values first.'; changed(); return false; }
    if (await editor.apply(candidate())) { session = null; instant?.end(); draw(); changed(); return true; }
    changed();
    return false;
  }
  function cancel() { if (!session) return false; endDrag(false); session = null; serial++; instant?.end(); draw(); return true; }
  function sync(state) { if (session && !(isCreate(state.draft) && state.draft.type === session.kind)) { endDrag(false); session = null; instant?.end(); draw(); } }

  // ---- Selections --------------------------------------------------------------------------------
  function curveLine(sketchId, entityId) {
    const sketch = sketches().find((item) => item.id === sketchId);
    const entity = sketch?.entities.find((item) => item.id === entityId);
    const curve = sketch && entity && curveOf(sketch, entity);
    return curve ? curveSamples(curve, 64).map(([u, v]) => planePoint(sketch.plane, u, v, 0)) : null;
  }
  function edgeLine(ref, fallback = null) {
    if (ref.sketch) return curveLine(ref.sketch, ref.entity);
    const record = (inputMesh()?.selectionEdges ?? inputMesh()?.edges ?? []).find((edge) => edge.body === ref.body && sameEdge(edge, ref.edge));
    return record ? unflat(record.points) : fallback;
  }
  function addPath(s, ref, points = null) {
    const key = JSON.stringify(ref);
    const at = s.path.findIndex((item) => JSON.stringify(item.ref) === key);
    if (at >= 0) { s.path.splice(at, 1); return; }
    s.path.push({ ref, line: points ? unflat(points) : null });
  }
  // The face record a face object names, on the model before the step.
  const faceRecord = (object) => (object ? (inputMesh()?.faces ?? []).find((face) => face.body === object.body && face.index === object.index) ?? null : null);
  function restoreLines(s) {
    for (const item of s.path) item.line = edgeLine(item.ref, item.line);
    for (const ref of s.refs) if (ref) ref.line = edgeLine(ref.ref, ref.line);
    if (s.face) { const record = faceRecord(s.face); if (record?.plane) s.faceFrame = frameOf(record.plane); }
    // A hole at a circle centre is drawn where that edge's centre is now (an upstream edit may have moved it), under the kernel's
    // guard (create-kernel.js, move-kernel.js): the edge at the index, still at its picked centre or on a body of unchanged topology.
    if (s.center && s.faceFrame) {
      const edge = circleEdges(inputMesh()).find((item) => item.body === s.center.body && item.index === s.center.edge);
      const same = edge && edge.circle.center.every((value, axis) => Math.abs(value - s.center.at[axis]) <= 1e-6 * Math.max(1, Math.abs(value)));
      if (edge && (same || edge.n === s.center.n)) s.point = snappedCentre(centreOf(edge), s.faceFrame);
    }
  }
  function setFace(s, face, at) {
    s.face = faceObject(face);
    s.faceFrame = frameOf(face.plane);
    s.point = projectToPlane(at, s.faceFrame.origin, s.faceFrame.normal).map((value) => round(value, 4));
    s.refs = [null, null];
    s.at = null;
    s.center = null;
  }
  // Single Hole at a circle centre (centre-snap.js): the face already chosen, else the flat face the circle bounds (or the
  // flat face under the pointer) carries the hole; its centre is the circle centre projected onto that face, exactly.
  function setHoleCentre(s, centre, under) {
    if (!s.face) {
      const face = faceForCentre(inputMesh(), centre, under?.plane && under.kind !== 'mesh' ? under : null) ?? (under?.plane && under.kind !== 'mesh' ? under : null);
      if (!face) { s.notice = 'This circle bounds no flat face: pick the flat face the hole goes into first, then its centre.'; return false; }
      setFace(s, face, centre.point);
    }
    s.point = snappedCentre(centre, s.faceFrame);
    s.refs = [null, null];
    s.at = null;
    s.center = structuredClone(centre.ref);
    return true;
  }
  // Single Hole at a construction point: the face under the point (or the face already chosen) carries the hole, the point places it.
  function setHolePoint(s, id, face) {
    const mark = publishedMarks().find((item) => item.id === id && item.kind === 'point');
    if (!mark) return false;
    if (face) setFace(s, face, mark.point);
    if (!s.face) { s.notice = 'Pick the flat face the hole goes into first, then the construction point.'; return false; }
    s.point = projectToPlane(mark.point, s.faceFrame.origin, s.faceFrame.normal).map((value) => round(value, 4));
    s.refs = [null, null];
    s.center = null;
    s.at = { construction: id };
    return true;
  }
  // A sketch selection key { sketch, entity } as a hole point: a point entity's point, or a circle / arc centre.
  function sketchPointOf(curve) {
    const sketch = sketches().find((item) => item.id === curve.sketch);
    const entity = sketch?.entities.find((item) => item.id === curve.entity);
    if (!entity) return null;
    const point = entity.kind === 'point' ? entity.p : entity.kind === 'circle' || entity.kind === 'arc' ? entity.c : null;
    return point ? { sketch: sketch.id, point } : null;
  }
  // The hole's centre now, on its face (with the edge references applied), or null.
  function holeCentre() {
    const s = session;
    if (s?.kind !== 'hole' || s.texts.placement !== 'point' || !s.point || !s.faceFrame) return null;
    const refs = s.refs.filter((ref) => ref?.line?.length >= 2 && Number.isFinite(number(ref.text)));
    if (!refs.length) return projectToPlane(s.point, s.faceFrame.origin, s.faceFrame.normal);
    try { return centreFromEdges(s.point, s.faceFrame, refs.map((ref) => ({ a: ref.line[0], b: ref.line.at(-1) })), refs.map((ref) => number(ref.text))); } catch { return null; }
  }
  // Each hole's centre and direction (into the material unless flipped), for the handles.
  function holeAxes() {
    const s = session;
    if (s?.kind !== 'hole') return [];
    if (s.texts.placement === 'point') {
      const centre = holeCentre();
      if (!centre) return [];
      return [{ origin: centre, direction: scale(s.faceFrame.normal, s.texts.flip ? 1 : -1) }];
    }
    const sketch = sketches().find((item) => item.id === s.sketch);
    if (!sketch) return [];
    const { normal } = frameOf(sketch.plane);
    return s.points.map((id) => sketch.points.find((point) => point.id === id)).filter(Boolean)
      .map((point) => ({ origin: planePoint(sketch.plane, point.u, point.v, 0), direction: scale(normal, s.texts.flip ? 1 : -1) }));
  }
  // ---- Hole preview geometry (hole-preview.js) ------------------------------------------------------
  // The To object's plane { origin, normal } as far as it can be told here: a flat face of the model before the step, an origin
  // plane, or a construction plane before the step; null otherwise (the exact preview still shows the hole).
  function objectPlane(object) {
    if (!object) return null;
    try {
      if (object.kind === 'face') { const record = faceRecord(object); return record?.plane ? frameOf(record.plane) : null; }
      if (object.ref?.origin) return frameOf(NAMED_PLANES[object.ref.origin]);
      if (object.ref?.construction) {
        const state = editor.state;
        const resolved = resolveFeatures(state.draftIndex === null ? geometryFeatures(state) : featuresBefore(state, state.draftIndex));
        const plane = resolved.find((feature) => feature.id === object.ref.construction)?.plane;
        return plane ? frameOf(plane) : null;
      }
    } catch { return null; }
    return null;
  }
  const boundsCache = new WeakMap();
  const boundsOf = (mesh) => { if (!mesh) return null; if (!boundsCache.has(mesh)) boundsCache.set(mesh, meshBounds(mesh)); return boundsCache.get(mesh); };
  let geometryMemo = null;
  // The hole the panel stands for now, drawn: { candidate, axes, depths } (each hole's axis and bore depth), or null while the
  // values are not a valid hole or no hole can be placed yet. Memoised on the candidate and the model it cuts.
  function holeGeometry() {
    if (session?.kind !== 'hole' || !isValid()) return null;
    const feature = candidate();
    const mesh = inputMesh();
    const key = JSON.stringify(feature);
    if (geometryMemo?.key === key && geometryMemo.mesh === mesh && geometryMemo.session === session) return geometryMemo.value;
    const axes = holeAxes();
    const bounds = boundsOf(mesh);
    const plane = feature.extent === 'object' ? objectPlane(session.object) : null;
    const depths = axes.map((axis) => holePreviewDepth(feature, axis, { objectPlane: plane, bounds }));
    const value = axes.length ? { candidate: feature, axes, depths } : null;
    geometryMemo = { key, mesh, session, value, ghost: undefined };
    return value;
  }
  // The ghost of the hole(s) (hole-preview.js holeGhost) for viewport.setGhost, or null.
  function ghost() {
    const value = holeGeometry();
    if (!value) return null;
    if (geometryMemo.ghost === undefined) geometryMemo.ghost = holeGhost(value.candidate, value.axes, value.depths);
    return geometryMemo.ghost;
  }
  // The hole candidate an exact build would be asked for now (instant-previews.js holeCommand), or null.
  const holeCandidate = () => (session?.kind === 'hole' && isDraft() && isValid() ? candidate() : null);

  function setRef(index, edge) {
    const s = session;
    const line = unflat(edge.points);
    const centre = holeCentre() ?? s.point;
    const distance = centre && s.faceFrame ? edgeDistance(centre, { a: line[0], b: line.at(-1) }, s.faceFrame.normal) : 0;
    s.refs[index] = { ref: edgePatternReference(edge), line, text: String(round(Number.isFinite(distance) ? distance : 0, 3)) };
  }
  function toggleObject(id) {
    const s = session;
    s.objects = s.objects.includes(id) ? s.objects.filter((item) => item !== id) : [...s.objects, id];
  }
  function advance() { session.field = firstField(session); }

  function pickCurve(sketchId, entityId) {
    if (busy() || session.field !== 'path') return;
    addPath(session, { sketch: sketchId, entity: entityId }, flat(curveLine(sketchId, entityId) ?? []));
    afterChange();
  }
  function pickPoint(sketchId, pointId) {
    if (busy() || session.field !== 'points') return;
    const s = session;
    if (s.sketch !== sketchId) { s.sketch = sketchId; s.points = []; }
    s.points = s.points.includes(pointId) ? s.points.filter((id) => id !== pointId) : [...s.points, pointId];
    if (!s.points.length) s.sketch = null;
    afterChange();
  }
  // What a click on the canvas (not on the pick layer) would choose for the active field.
  function canvasCandidate(event) {
    if (!session?.field) return null;
    const x = event.clientX, y = event.clientY;
    const field = session.field;
    if (field === 'path' || field === 'ref1' || field === 'ref2') {
      const edges = (inputMesh()?.selectionEdges ?? []).filter((edge) => field === 'path' || edge.points?.length === 6);
      const edge = edges.length ? viewport.pickInspectEdge(edges, x, y, 7) : null;
      return edge ? { kind: 'edge', edge } : null;
    }
    if (field === 'object' || field === 'plane') {
      const pick = viewport.pickSplitTool(x, y);
      if (!pick) return null;
      if (pick.kind === 'origin') return { kind: 'plane', ref: { origin: pick.name } };
      if (pick.kind === 'construction') return { kind: 'plane', ref: { construction: pick.id } };
      return { kind: 'face', face: pick.face };
    }
    if (field === 'tools') {
      const pick = viewport.pickSplitTool(x, y);
      if (pick?.kind === 'origin') return { kind: 'plane', ref: { origin: pick.name } };
      if (pick?.kind === 'construction') return { kind: 'plane', ref: { construction: pick.id } };
      const id = viewport.pickBody(x, y);
      return id ? { kind: 'body', id } : null;
    }
    if (field === 'objects') {
      if (session.texts.mirrorType === 'bodies') { const id = viewport.pickBody(x, y); return id ? { kind: 'body', id } : null; }
      const face = viewport.pickInputFace(x, y);
      const owner = face?.round ?? face?.ref?.feature ?? null;
      return owner ? { kind: 'feature', id: owner, face } : null;
    }
    if (field === 'face') {
      const mark = session.kind === 'hole' ? pickMark(x, y, { kinds: ['point'] }) : null;
      const face = viewport.pickInputFace(x, y);
      if (mark) return { kind: 'cpoint', id: mark.id, face: face?.plane && face.kind !== 'mesh' ? face : null };
      // A circle centre marker within a few pixels wins over the face under it (it floats over the opening or the far wall).
      if (centreSnapping()) {
        const near = nearestCentre(uniqueCentres([...session.centres, ...offeredCentres(x, y, face)]), local(x, y), project);
        if (near) return { kind: 'centre', centre: near.centre, face };
      }
      return face ? { kind: 'face', face } : null;
    }
    return null;
  }
  function pickAt(event) {
    if (busy()) return false;
    const found = canvasCandidate(event);
    if (!found) return false;
    const s = session, field = s.field;
    if (found.kind === 'face' && found.face.kind === 'mesh') { s.notice = 'A mesh face cannot be used: pick a face of an exact solid.'; changed(); return true; }
    if (found.kind === 'face' && !found.face.plane && field !== 'objects') { s.notice = field === 'face' ? 'A hole sits on a flat face.' : 'Pick a plane or a flat face.'; changed(); return true; }
    if (field === 'face' && found.kind === 'cpoint') { if (!setHolePoint(s, found.id, s.face ? null : found.face)) { changed(); return true; } advance(); }
    else if (field === 'face' && found.kind === 'centre') {
      if (!setHoleCentre(s, found.centre, found.face)) { changed(); return true; }
      // Placed at the centre; Face / Point stays armed, as after a face click.
      s.field = 'face';
    }
    else if (field === 'path' && found.kind === 'edge') addPath(s, edgePatternReference(found.edge), found.edge.points);
    else if ((field === 'ref1' || field === 'ref2') && found.kind === 'edge') { setRef(field === 'ref1' ? 0 : 1, found.edge); s.at = null; s.center = null; s.field = null; }
    else if (field === 'face' && found.kind === 'face') {
      const frame = frameOf(found.face.plane);
      const ray = viewport.ray(event.clientX, event.clientY);
      const facing = dot(ray.direction, frame.normal);
      const at = Math.abs(facing) > 1e-9 ? add(ray.origin, scale(ray.direction, dot(sub(frame.origin, ray.origin), frame.normal) / facing)) : found.face.center;
      setFace(s, found.face, at);
      // The hole is placed; Face / Point stays armed so another click moves it (Fusion), until another field is chosen.
      if (s.kind === 'hole') s.field = 'face'; else advance();
    } else if ((field === 'object' || field === 'plane') && found.kind === 'plane') { s[field] = planeObject(found.ref); advance(); }
    else if ((field === 'object' || field === 'plane') && found.kind === 'face') { s[field] = faceObject(found.face); advance(); }
    else if (field === 'tools' && found.kind === 'plane') toggleTool({ kind: 'plane', ref: structuredClone(found.ref) });
    else if (field === 'tools' && found.kind === 'body') toggleTool({ kind: 'body', body: found.id });
    else if (field === 'objects' && (found.kind === 'body' || found.kind === 'feature')) {
      if (found.kind === 'feature' && !canPickFeatureId(found.id)) { s.notice = 'This face belongs to a step that cannot be mirrored as a feature: pick the feature in the timeline.'; changed(); return true; }
      toggleObject(found.id);
    } else return false;
    s.hover = null;
    afterChange();
    return true;
  }
  // A Browser construction point row places a Single Hole on its chosen face.
  function pickConstructionRow(id, type) {
    if (busy() || session?.kind !== 'hole' || session.field !== 'face' || type !== 'point') return false;
    if (!setHolePoint(session, id, null)) { changed(); return true; }
    advance();
    afterChange();
    return true;
  }
  // A Browser plane row (origin or construction plane) while a plane field is armed.
  // Boundary Fill's tools toggle in and out (a change of tools keeps the chosen cells: each is a point that a cell must hold).
  function toggleTool(tool) {
    const key = JSON.stringify(tool.kind === 'body' ? tool.body : tool.ref);
    const at = session.tools.findIndex((item) => JSON.stringify(item.kind === 'body' ? item.body : item.ref) === key);
    session.tools = at >= 0 ? session.tools.filter((_, index) => index !== at) : [...session.tools, tool];
  }
  function pickPlaneRow(ref) {
    if (!busy() && session.kind === 'boundary-fill' && session.field === 'tools') { toggleTool({ kind: 'plane', ref: structuredClone(ref) }); afterChange(); return true; }
    if (busy() || !['plane', 'object'].includes(session.field)) return false;
    session[session.field] = planeObject(ref);
    advance();
    afterChange();
    return true;
  }
  // A Browser body row while Mirror is collecting bodies.
  function pickBody(id) {
    if (!busy() && session.kind === 'boundary-fill' && session.field === 'tools' && id) { toggleTool({ kind: 'body', body: id }); afterChange(); return true; }
    if (busy() || session.kind !== 'mirror' || session.field !== 'objects' || session.texts.mirrorType !== 'bodies' || !id) return false;
    toggleObject(id);
    afterChange();
    return true;
  }
  // Mirror > Features: timeline tiles before this step are pick targets (as in Solid Pattern).
  function canPickFeatureId(id) {
    const index = editor.state.features.findIndex((feature) => feature.id === id);
    return canPickFeature(index);
  }
  function canPickFeature(index) {
    const state = editor.state;
    const feature = state.features[index];
    const status = state.featureStates?.[index]?.status ?? 'active';
    return Boolean(session && session.kind === 'mirror' && session.texts.mirrorType === 'features' && session.field === 'objects' && feature && status === 'active' &&
      index < (state.draftIndex ?? timelinePositionOf(state)) && !['pattern', 'move', 'plane', 'sketch', 'mirror'].includes(feature.type));
  }
  function pickFeature(index) {
    if (!canPickFeature(index) || busy()) return;
    toggleObject(editor.state.features[index].id);
    afterChange();
  }
  const featurePicker = () => (session?.kind === 'mirror' && session.texts.mirrorType === 'features' && session.field === 'objects' ? { canPick: canPickFeature, pick: (index) => { pickFeature(index); changed(); } } : null);
  function pointerMove(event) {
    if (!session || drag) return false;
    const navigating = Boolean(event.buttons & ~1);
    const centresBefore = centresSignature();
    if (!busy() && !navigating && centreSnapping()) showCentresAt(event.clientX, event.clientY);
    const found = busy() || navigating ? null : canvasCandidate(event);
    const hover = found ? (found.kind === 'centre' ? { centre: found.centre.key } : found.kind === 'cpoint' ? { construction: found.id } : found.kind === 'face' ? { face: found.face } : found.kind === 'edge' ? { edge: found.edge } : found.kind === 'plane' ? { plane: found.ref } : found.kind === 'body' ? { body: found.id } : { feature: found.id, face: found.face }) : null;
    const key = (value) => JSON.stringify(value && (value.face ? [value.face.body, value.face.index] : value.edge ? value.edge.key : value));
    if (key(hover) === key(session.hover)) return centresSignature() !== centresBefore;
    session.hover = hover;
    return true;
  }
  function pointerLeave() { if (!session?.hover) return false; session.hover = null; return true; }

  // ---- Hole centre snap (centre-snap.js) ---------------------------------------------------------
  // Markers show while a Single Hole's Face / Point field is armed or its centre handle is dragged.
  const centreSnapping = () => session?.kind === 'hole' && session.texts.placement === 'point' && (session.field === 'face' || drag?.key === 'centre');
  const local = (clientX, clientY) => { const rect = container.getBoundingClientRect(); return { x: clientX - rect.left, y: clientY - rect.top }; };
  const centresSignature = () => (session?.centres ?? []).map((centre) => centre.key).join(',');
  // The centres the geometry under the pointer offers: a circular edge within a few pixels offers its own centre; otherwise the face
  // under the pointer offers those of the circles bounding it (a flat face's round outline or holes, a cylinder's two rims).
  // `face`: the face record already picked there, when the caller has it.
  function offeredCentres(clientX, clientY, face = undefined) {
    const mesh = inputMesh();
    const edges = circleEdges(mesh);
    if (!edges.length) return [];
    const edge = viewport.pickInspectEdge(edges, clientX, clientY, CENTRE_EDGE_RADIUS);
    if (edge) return centresOffered(mesh, edge, null);
    return centresOffered(mesh, null, face === undefined ? viewport.pickInputFace(clientX, clientY) : face);
  }
  function showCentresAt(clientX, clientY) {
    session.centres = nextShownCentres(session.centres, offeredCentres(clientX, clientY), local(clientX, clientY), project);
  }

  // ---- What the canvas shows -----------------------------------------------------------------------
  function visibleMesh(state) {
    const shown = state.previewFeature;
    const previewShown = !state.error && isCreate(shown) && shown.type === session.kind && isValid();
    return { mesh: previewShown ? state.previewMesh : inputMesh() ?? state.mesh, previewShown };
  }
  const pickMesh = () => inputMesh();
  const planePicking = () => Boolean(session) && ['plane', 'object', 'tools'].includes(session.field);
  // The tints are drawn where the faces were before the step (the preview may have changed them). A Single Hole's face is not
  // tinted, nor pre-selected under the pointer once the hole is on it: that tint would lie over the hole's opening and hide it.
  // The centre handle, the opening and the ghost show where the hole is, as in Fusion.
  const holeFace = (face) => Boolean(face && session?.kind === 'hole' && session.texts.placement === 'point' && session.face && face.body === session.face.body && face.index === session.face.index);
  function faceRecords() {
    if (!session) return [];
    const objects = [session.object?.kind === 'face' ? session.object : null, session.plane?.kind === 'face' ? session.plane : null];
    return objects.map(faceRecord).filter(Boolean);
  }
  const hoverFace = () => (session?.hover?.face && !holeFace(session.hover.face) ? session.hover.face : null);
  const faceTint = () => ({ selected: faceRecords(), hover: hoverFace() });
  const faceSignature = () => JSON.stringify(['create', session?.inputMesh?.volume ?? null, faceRecords().map((face) => `${face.body}|${face.index}`), hoverFace() ? `${hoverFace().body}|${hoverFace().index}` : null]);
  const originHighlight = () => session?.hover?.plane?.origin ?? (session?.plane?.kind === 'plane' ? session.plane.ref.origin ?? null : session?.object?.kind === 'plane' ? session.object.ref.origin ?? null : null);
  const constructionStatus = () => ({ hover: session?.hover?.plane?.construction ?? session?.hover?.construction ?? null, chosen: (session?.plane?.kind === 'plane' ? session.plane.ref.construction : null) ?? (session?.object?.kind === 'plane' ? session.object.ref.construction : null) ?? session?.at?.construction ?? null });
  function edgeLines() {
    if (!session) return { selected: [], hover: [] };
    const selected = [];
    for (const item of session.path) if (item.line && !item.ref.sketch) selected.push(flat(item.line));
    for (const ref of session.refs) if (ref?.line) selected.push(flat(ref.line));
    const hover = session.hover?.edge ? [session.hover.edge.points] : [];
    return { selected, hover };
  }
  const selectedBodies = () => (session?.kind === 'mirror' && session.texts.mirrorType === 'bodies' ? [...session.objects, ...(session.hover?.body ? [session.hover.body] : [])] : []);

  // ---- Pick layer and handles ----------------------------------------------------------------------
  const project = (point) => viewport.project(point);
  const pathOf = (points, close = false) => {
    const parts = [];
    for (const point of points) { const q = project(point); if (!Number.isFinite(q.x + q.y)) return ''; parts.push(`${parts.length ? 'L' : 'M'}${q.x.toFixed(1)},${q.y.toFixed(1)}`); }
    return parts.join(' ') + (close ? ' Z' : '');
  };
  const pipePath = () => (session?.kind === 'pipe' && session.path.length && session.path.every((item) => item.line?.length) ? chainPolylines(session.path.map((item) => item.line)) : null);
  function draw() {
    layer.replaceChildren();
    layer.setAttribute('viewBox', `0 0 ${container.clientWidth} ${container.clientHeight}`);
    if (!session || !isDraft()) return;
    const field = session.field;
    for (const sketch of sketches()) {
      if (sketchHidden(sketch.id)) continue;
      const group = svg('g', { 'data-create-sketch': sketch.id });
      layer.append(group);
      const world = ([u, v]) => planePoint(sketch.plane, u, v, 0);
      if (curvesKind(session.kind)) {
        for (const entity of sketch.entities) {
          const selected = session.path.some((item) => item.ref.sketch === sketch.id && item.ref.entity === entity.id);
          if (field !== 'path' && !selected) continue;
          const line = curveLine(sketch.id, entity.id);
          if (!line) continue;
          const d = pathOf(line, entity.kind === 'circle');
          const hit = svg('path', { d, class: 'form-curve', 'data-entity': entity.id, 'data-state': selected ? 'selected' : 'normal' });
          const shownLine = svg('path', { d, class: 'form-curve-line' });
          if (field === 'path') {
            hit.setAttribute('data-create-pick', 'curve');
            hit.addEventListener('pointerenter', () => { if (!selected) hit.dataset.state = 'hover'; });
            hit.addEventListener('pointerleave', () => { hit.dataset.state = selected ? 'selected' : 'normal'; });
            hit.addEventListener('pointerdown', (event) => { if (event.button !== 0) return; event.preventDefault(); event.stopPropagation(); pickCurve(sketch.id, entity.id); });
          }
          group.append(hit, shownLine);
        }
      }
      if (session.kind === 'hole' && session.texts.placement === 'sketch') {
        for (const point of sketch.points) {
          const selected = session.sketch === sketch.id && session.points.includes(point.id);
          if (field !== 'points' && !selected) continue;
          const q = project(world([point.u, point.v]));
          if (!Number.isFinite(q.x + q.y)) continue;
          const dotShape = svg('circle', { cx: q.x, cy: q.y, r: 5, class: 'form-point', 'data-point': point.id, 'data-sketch': sketch.id, 'data-state': selected ? 'selected' : 'normal' });
          if (field === 'points') {
            dotShape.setAttribute('data-create-pick', 'point');
            dotShape.addEventListener('pointerenter', () => { if (!selected) dotShape.dataset.state = 'hover'; });
            dotShape.addEventListener('pointerleave', () => { dotShape.dataset.state = selected ? 'selected' : 'normal'; });
            dotShape.addEventListener('pointerdown', (event) => { if (event.button !== 0) return; event.preventDefault(); event.stopPropagation(); pickPoint(sketch.id, point.id); });
          }
          group.append(dotShape);
        }
      }
    }
    drawCentres();
    drawHandles();
  }
  // The circle centre markers (a dot in a ring, with a cross), drawn over the model so a centre floating over an opening or the far
  // wall of a bore is seen. The one the pointer is on (or a drag snapped to) is highlighted; the one the hole is at is marked chosen.
  function drawCentres() {
    if (!centreSnapping() || !session.centres.length) return;
    const hovered = drag?.key === 'centre' ? drag.snapped : session.hover?.centre ?? null;
    const chosen = session.center ? `${session.center.body}|${session.center.edge}` : null;
    for (const centre of session.centres) {
      const q = project(centre.point);
      if (q.visible === false || !Number.isFinite(q.x + q.y)) continue;
      const state = centre.key === hovered ? (drag ? 'snapped' : 'hover') : centre.key === chosen ? 'chosen' : 'normal';
      const group = svg('g', { class: 'create-centre', 'data-create-centre': centre.key, 'data-state': state, 'data-x': q.x.toFixed(2), 'data-y': q.y.toFixed(2) });
      const arm = 7;
      group.append(
        svg('line', { x1: q.x - arm, y1: q.y, x2: q.x + arm, y2: q.y, class: 'create-centre-cross' }),
        svg('line', { x1: q.x, y1: q.y - arm, x2: q.x, y2: q.y + arm, class: 'create-centre-cross' }),
        svg('circle', { cx: q.x, cy: q.y, r: 4.5, class: 'create-centre-ring' }),
        svg('circle', { cx: q.x, cy: q.y, r: 1.8, class: 'create-centre-dot' }),
      );
      layer.append(group);
    }
  }
  function handle(key, point, label) {
    const at = project(point);
    if (!Number.isFinite(at.x + at.y)) return;
    // A covered point (a panel, the ViewCube; narrow windows) gets its grip beside it, with a leader: see handle-reach.js.
    const q = reachableSpot(at, container, 12);
    if (q.moved) layer.append(svg('line', { x1: at.x, y1: at.y, x2: q.x, y2: q.y, class: 'form-handle-leader' }));
    const hit = svg('circle', { cx: q.x, cy: q.y, r: 12, class: 'form-handle-hit', 'data-create-handle': key, role: 'slider', 'aria-label': label });
    const shape = svg('circle', { cx: q.x, cy: q.y, r: 6, class: 'form-handle', 'data-dragging': String(drag?.key === key) });
    hit.addEventListener('pointerdown', (event) => beginDrag(event, key, hit));
    layer.append(shape, hit);
  }
  // Where each hole handle is drawn, in container pixels ({ x, y, away }: away is its drag direction on screen), and boxes round
  // what the handles draw, for the depth's typed field (gizmo-field.js): rebuilt by every draw.
  let spots = {};
  let boxes = [];
  function drawHandles() {
    spots = {};
    boxes = [];
    if (session.kind === 'pipe') {
      const path = pipePath();
      const fraction = number(session.texts.distance, '');
      if (!path || !Number.isFinite(fraction)) return;
      const lengths = [0];
      for (let i = 1; i < path.length; i++) lengths.push(lengths[i - 1] + Math.hypot(...sub(path[i], path[i - 1])));
      const goal = Math.max(0, Math.min(1, fraction)) * lengths.at(-1);
      const covered = [];
      for (let i = 0; i < path.length && lengths[i] <= goal; i++) covered.push(path[i]);
      const end = pointAtFraction(path, fraction);
      covered.push(end);
      layer.append(svg('path', { d: pathOf(covered), class: 'form-arc', 'data-create-arc': 'pipe' }));
      handle('distance', end, 'Drag the distance along the path');
      return;
    }
    if (session.kind === 'hole') {
      const axes = holeAxes();
      const depth = number(session.texts.depth);
      // The dashed axis stands in for the hole only while there is no ghost of it (the values are not a hole yet).
      const ghosted = Boolean(ghost());
      for (const axis of ghosted ? [] : axes) {
        const length = session.texts.extent === 'distance' && Number.isFinite(depth) ? depth : 10;
        layer.append(svg('path', { d: pathOf([axis.origin, add(axis.origin, scale(axis.direction, length))]), class: 'form-arc', 'data-create-arc': 'hole-axis' }));
      }
      const [first] = axes;
      if (!first) return;
      drawReferenceDimensions(first.origin);
      if (session.texts.placement === 'point') handle('centre', first.origin, 'Drag the hole centre on its face');
      if (session.texts.extent === 'distance' && Number.isFinite(depth)) {
        const tip = add(first.origin, scale(first.direction, depth));
        // The depth handle is an arrow along the hole (Fusion's depth manipulator), its grip at the bore's end.
        const a = project(tip), along = viewport.screenVector(tip, first.direction);
        const length = Math.hypot(along.x, along.y);
        if (Number.isFinite(a.x + a.y) && length > 1e-9) {
          const ux = along.x / length, uy = along.y / length;
          const point = (forward, side) => `${(a.x + ux * forward - uy * side).toFixed(1)},${(a.y + uy * forward + ux * side).toFixed(1)}`;
          layer.append(svg('path', { d: `M${point(8, 0)} L${point(20, 0)}`, class: 'create-depth-shaft' }));
          const arrow = svg('polygon', { points: [point(28, 0), point(16, -6), point(16, 6)].join(' '), class: 'create-depth-arrow', 'data-create-arrow': 'depth' });
          arrow.addEventListener('pointerdown', (event) => beginDrag(event, 'depth', arrow));
          layer.append(arrow);
          spots.depth = { x: a.x + ux * 28, y: a.y + uy * 28, away: { x: ux, y: uy } };
          boxes.push({ left: a.x - 14, top: a.y - 14, width: 28, height: 28 }, { left: a.x + ux * 22 - 8, top: a.y + uy * 22 - 8, width: 16, height: 16 });
        }
        handle('depth', tip, 'Drag the hole depth');
      }
      const c = project(first.origin);
      if (Number.isFinite(c.x + c.y)) boxes.push({ left: c.x - 14, top: c.y - 14, width: 28, height: 28 });
    }
  }
  // A Single Hole's edge references as on-canvas dimensions: a line from the hole centre square to each reference edge, with its
  // distance; clicking the value goes to the panel's distance field.
  function drawReferenceDimensions(centre) {
    const s = session;
    if (s.texts.placement !== 'point' || !s.faceFrame) return;
    s.refs.forEach((ref, index) => {
      if (!ref?.line || ref.line.length < 2) return;
      const n = s.faceFrame.normal;
      const a = projectToPlane(ref.line[0], s.faceFrame.origin, n), b = projectToPlane(ref.line.at(-1), s.faceFrame.origin, n);
      const along = sub(b, a);
      const span = dot(along, along);
      if (span < 1e-12) return;
      const foot = add(a, scale(along, dot(sub(centre, a), along) / span));
      const p = project(centre), q = project(foot);
      if (!Number.isFinite(p.x + p.y + q.x + q.y)) return;
      layer.append(svg('line', { x1: p.x, y1: p.y, x2: q.x, y2: q.y, class: 'create-dimension', 'data-create-dimension': `ref${index + 1}` }));
      const label = svg('text', { x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 - 4, class: 'create-dimension-label', 'data-create-dimension-label': `ref${index + 1}`, 'text-anchor': 'middle' });
      const value = number(ref.text);
      label.textContent = Number.isFinite(value) ? `${formatMm(value)} mm` : ref.text;
      label.addEventListener('pointerdown', (event) => {
        if (event.button !== 0) return;
        event.preventDefault();
        event.stopPropagation();
        const input = el[`ref${index + 1}-distance`];
        input.focus();
        input.select();
      });
      layer.append(label);
    });
  }
  function beginDrag(event, key, target) {
    if (event.button !== 0 || busy()) return;
    event.preventDefault();
    event.stopPropagation();
    if (el.panel.contains(document.activeElement)) document.activeElement.blur();
    target.setPointerCapture?.(event.pointerId);
    viewport.setNavigationEnabled(false);
    drag = { key, pointerId: event.pointerId, target, x: event.clientX, y: event.clientY, depth: number(session.texts.depth), axis: holeAxes()[0] ?? null };
    // The depth's typed field (gizmo-field.js) shows at its arrow from the press on, live while dragging.
    if (key === 'depth') session.fieldHandle = 'depth';
    // The depth arrow snaps to a step chosen at the press from how far a pixel is at its tip (drag-snap.js); Alt is free.
    if (key === 'depth' && drag.axis && Number.isFinite(drag.depth)) {
      drag.step = handleSnapStep(viewport, add(drag.axis.origin, scale(drag.axis.direction, drag.depth)), drag.axis.direction);
      target.dataset.snapStep = String(drag.step);
    }
    const move = (moveEvent) => dragTo(moveEvent);
    const up = () => endDrag();
    drag.listeners = { move, up };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
  }
  function dragTo(event) {
    if (!drag || !session) return;
    const s = session;
    if (drag.key === 'distance') {
      const path = pipePath();
      if (!path) return;
      const rect = container.getBoundingClientRect();
      const px = event.clientX - rect.left, py = event.clientY - rect.top;
      const screen = path.map(project);
      let best = { distance: Infinity, point: path[0] };
      for (let i = 1; i < path.length; i++) {
        const a = screen[i - 1], b = screen[i];
        const dx = b.x - a.x, dy = b.y - a.y, span = dx * dx + dy * dy;
        const t = span > 1e-9 ? Math.max(0, Math.min(1, ((px - a.x) * dx + (py - a.y) * dy) / span)) : 0;
        const distance = Math.hypot(px - (a.x + dx * t), py - (a.y + dy * t));
        if (distance < best.distance) best = { distance, point: add(path[i - 1], scale(sub(path[i], path[i - 1]), t)) };
      }
      const fraction = Math.max(0.01, Math.min(1, round(pathFraction(path, best.point), 3)));
      if (String(fraction) === s.texts.distance) return;
      s.texts.distance = String(fraction);
    } else if (drag.key === 'centre') {
      if (!s.faceFrame) return;
      // A circle centre within a few pixels takes the hole exactly (its marker highlighted); off it the hole follows the pointer.
      showCentresAt(event.clientX, event.clientY);
      const near = nearestCentre(s.centres, local(event.clientX, event.clientY), project);
      drag.snapped = near?.centre.key ?? null;
      let point;
      if (near) point = snappedCentre(near.centre, s.faceFrame);
      else {
        const ray = viewport.ray(event.clientX, event.clientY);
        const facing = dot(ray.direction, s.faceFrame.normal);
        if (Math.abs(facing) < 1e-9) return;
        point = add(ray.origin, scale(ray.direction, dot(sub(s.faceFrame.origin, ray.origin), s.faceFrame.normal) / facing)).map((value) => round(value, 2));
      }
      s.point = point;
      const dimensioned = s.refs.some((ref) => ref?.line);
      // The centre reference is kept only by a hole that edges do not dimension (those dimensions stay what places it).
      s.center = near && !dimensioned ? structuredClone(near.centre.ref) : null;
      if (near && !dimensioned) s.at = null;
      // Dragging a dimensioned hole changes its dimensions, as in Fusion (to the exact centre when it snapped to one).
      for (const ref of s.refs) if (ref?.line) ref.text = String(round(edgeDistance(point, { a: ref.line[0], b: ref.line.at(-1) }, s.faceFrame.normal), near ? 6 : 2));
    } else if (drag.key === 'depth') {
      const axis = drag.axis;
      if (!axis || !Number.isFinite(drag.depth)) return;
      const step = viewport.screenVector(add(axis.origin, scale(axis.direction, drag.depth)), axis.direction);
      const squared = step.x * step.x + step.y * step.y;
      if (squared < 1e-9) return;
      const delta = ((event.clientX - drag.x) * step.x + (event.clientY - drag.y) * step.y) / squared;
      const value = Math.max(0.1, snapFrom(drag.depth, delta, drag.step, event.altKey));
      if (String(value) === s.texts.depth) return;
      s.texts.depth = String(value);
    }
    // A hole drawn at once (hole-preview.js) asks for its exact build when the pointer rests or lets go, not per event.
    if (s.kind === 'hole' && instant?.live()) { drag.deferred = true; s.notice = ''; changed(); return; }
    afterChange();
  }
  // `refresh`: a drag whose exact build was left for later asks for it now (not when the command is going away).
  function endDrag(refresh = true) {
    if (!drag) return;
    const { target, pointerId, listeners, deferred } = drag;
    drag = null;
    if (deferred) { instant?.end(); if (refresh && session) afterChange(); }
    try { if (target.hasPointerCapture?.(pointerId)) target.releasePointerCapture(pointerId); } catch { /* already released */ }
    window.removeEventListener('pointermove', listeners.move);
    window.removeEventListener('pointerup', listeners.up);
    window.removeEventListener('pointercancel', listeners.up);
    viewport.setNavigationEnabled(true);
    changed();
  }

  // ---- Panel ------------------------------------------------------------------------------------
  function chip(button, clear, value, field, locked) {
    const armed = session.field === field;
    button.textContent = armed ? (value === 'Select' ? 'Pick on canvas…' : `${value} · picking…`) : value;
    button.dataset.active = String(armed);
    button.setAttribute('aria-pressed', String(armed));
    button.disabled = locked;
    clear.hidden = value === 'Select';
    clear.disabled = locked;
  }
  const setText = (input, text) => { if (document.activeElement !== input && input.value !== text) input.value = text; };
  const setOptions = (select, values, labels = values) => {
    const signature = JSON.stringify(values);
    if (select.dataset.signature === signature) return;
    select.dataset.signature = signature;
    select.replaceChildren(...values.map((value, index) => new Option(labels[index], value)));
  };
  const planeLabel = (object) => (!object ? 'Select' : object.kind === 'plane' ? (object.ref.origin ? `${object.ref.origin} plane` : 'Construction plane') : 'Face');
  // What the panel's message line shows for `state` (messages.js routes the editor's error by it, from the state, not the page).
  function panelMessage(state) {
    if (!session) return '';
    const missing = Boolean(firstField(session));
    return session.notice || (state.error && isDraft() ? state.error : '') || (!missing ? reason() : '');
  }
  function render(state, { unavailable = false } = {}) {
    el.panel.hidden = !session;
    if (!session) { draw(); return; }
    const s = session, t = s.texts, kind = s.kind;
    const locked = !isDraft() || state.pending || unavailable;
    el.panel.setAttribute('aria-label', LABELS[kind]);
    el.panel.dataset.kind = kind;
    el.title.textContent = LABELS[kind].toUpperCase();
    const point = kind === 'hole' && t.placement === 'point';
    const visible = new Set(ROWS[kind].filter((row) => {
      if (kind === 'pipe') return row !== 'thickness' || t.hollow;
      if (kind === 'rib' || kind === 'web') return (row !== 'rib-flip' || t.ribSide === 'one') && (row !== 'rib-depth' || t.ribExtent === 'depth');
      if (kind === 'mirror') return (row !== 'operation' || t.mirrorType === 'bodies') && (row !== 'compute' || t.mirrorType === 'features');
      if (['face', 'ref1', 'ref2'].includes(row)) return point && (row === 'face' || Boolean(s.face));
      if (row === 'ref1-distance') return point && Boolean(s.refs[0]);
      if (row === 'ref2-distance') return point && Boolean(s.refs[1]);
      if (row === 'points') return !point;
      if (row === 'depth') return t.extent === 'distance';
      if (row === 'object') return t.extent === 'object';
      if (row.startsWith('clearance')) return t.tap === 'clearance';
      if (row.startsWith('thread') || row === 'modeled') return t.tap === 'tapped';
      if (row === 'diameter') return t.tap === 'simple';
      if (row.startsWith('cbore')) return t.holeType === 'counterbore';
      if (row.startsWith('csink')) return t.holeType === 'countersink';
      if (row === 'drill') return t.extent !== 'all';
      if (row === 'drill-angle') return t.extent !== 'all' && t.drill === 'angle';
      return true;
    }));
    for (const [name, row] of Object.entries(rows)) row.hidden = !visible.has(name);
    if (kind === 'boundary-fill') {
      chip(el.tools, el['tools-clear'], s.tools.length ? `${s.tools.length} ${s.tools.length === 1 ? 'tool' : 'tools'}` : 'Select', 'tools', locked);
      renderCells(state, locked);
    }
    if (curvesKind(kind)) chip(el.path, el['path-clear'], s.path.length ? `${s.path.length} ${s.path.length === 1 ? 'curve' : 'curves'}` : 'Select', 'path', locked);
    if (kind === 'rib' || kind === 'web') {
      for (const [key, value] of [['rib-side', t.ribSide], ['rib-extent', t.ribExtent]]) { if (el[key].value !== value) el[key].value = value; el[key].disabled = locked; }
      for (const [key, value] of [['rib-flip', t.ribFlip], ['rib-depth-flip', t.ribDepthFlip]]) { el[key].checked = value === true; el[key].disabled = locked; }
      for (const [key, value] of [['rib-thickness', t.ribThickness], ['rib-depth', t.ribDepth]]) { setText(el[key], value); el[key].readOnly = locked; el[key].setAttribute('aria-invalid', String(!Number.isFinite(number(value)))); }
    }
    if (kind === 'mirror') {
      const what = t.mirrorType === 'features' ? (s.objects.length === 1 ? 'feature' : 'features') : (s.objects.length === 1 ? 'body' : 'bodies');
      chip(el.objects, el['objects-clear'], s.objects.length ? `${s.objects.length} ${what}` : 'Select', 'objects', locked);
      chip(el.plane, el['plane-clear'], planeLabel(s.plane), 'plane', locked);
    }
    if (kind === 'hole') {
      chip(el.face, el['face-clear'], s.face ? (s.at ? `Face · ${displayName(state.features, s.at.construction)}` : s.center ? 'Face · circle centre' : 'Face · point') : 'Select', 'face', locked);
      chip(el.ref1, el['ref1-clear'], s.refs[0] ? 'Edge' : 'Select', 'ref1', locked);
      chip(el.ref2, el['ref2-clear'], s.refs[1] ? 'Edge' : 'Select', 'ref2', locked);
      chip(el.points, el['points-clear'], s.points.length ? `${s.points.length} ${s.points.length === 1 ? 'point' : 'points'} · ${displayName(state.features, s.sketch)}` : 'Select', 'points', locked);
      chip(el.object, el['object-clear'], planeLabel(s.object), 'object', locked);
      setOptions(el['clearance-size'], CLEARANCE_SIZES);
      setOptions(el['thread-type'], THREAD_TYPES);
      const sizes = THREAD_CATALOG.filter((entry) => entry.type === t.threadType);
      setOptions(el['thread-size'], sizes.map((entry) => entry.size));
      const entry = sizes.find((item) => item.size === t.threadSize);
      setOptions(el['thread-designation'], (entry?.designations ?? []).map((item) => item.label));
    }
    const selects = [['mirror-type', t.mirrorType], ['placement', t.placement], ['section', t.section], ['extent', t.extent], ['hole-type', t.holeType], ['tap', t.tap],
      ['clearance-size', t.clearanceSize], ['clearance-fit', t.clearanceFit], ['thread-type', t.threadType], ['thread-size', t.threadSize], ['thread-designation', t.threadDesignation],
      ['drill', t.drill], ['operation', s.operation], ['compute', 'identical']];
    for (const [key, value] of selects) { if (el[key].value !== value) el[key].value = value; el[key].disabled = locked; }
    // Join, Cut and Intersect need bodies to act on; a mirror of bodies is a New Body or joined to its original.
    const hasBodies = (inputMesh()?.bodies.length ?? 0) > 0;
    for (const option of el.operation.options) option.disabled = kind === 'mirror' ? !['new', 'join'].includes(option.value) : option.value !== 'new' && !hasBodies;
    for (const [key, value] of [['hollow', t.hollow], ['flip', t.flip], ['modeled', t.modeled]]) { el[key].checked = value === true; el[key].disabled = locked; }
    const inputs = [['distance', t.distance], ['size', t.size], ['thickness', t.thickness], ['diameter', t.diameter], ['depth', t.depth], ['drill-angle', t.drillAngle],
      ['cbore-diameter', t.cboreDiameter], ['cbore-depth', t.cboreDepth], ['csink-diameter', t.csinkDiameter], ['csink-angle', t.csinkAngle],
      ['ref1-distance', s.refs[0]?.text ?? ''], ['ref2-distance', s.refs[1]?.text ?? '']];
    const unitOf = (key) => (key === 'distance' ? '' : key.endsWith('angle') ? 'deg' : 'mm');
    for (const [key, value] of inputs) { setText(el[key], value); el[key].readOnly = locked; el[key].setAttribute('aria-invalid', String(!Number.isFinite(number(value, unitOf(key))))); }
    showPanelMessage(el.note, panelMessage(state), { command: kind });
    el.info.title = `${prompt() || LABELS[kind]}. Enter: OK · Esc: Cancel`;
    el.ok.disabled = locked || !isValid() || Boolean(state.error) || Boolean(drag) || (kind === 'boundary-fill' && !s.cells.length);
    el.panel.dataset.createState = JSON.stringify({ field: s.field, texts: t, operation: s.operation, objects: s.objects, points: s.points, path: s.path.length, refs: s.refs.map((ref) => ref?.text ?? null), point: s.point, center: s.center, centres: s.centres.map((centre) => centre.point), valid: isValid(), reason: reason() });
    draw();
  }
  // The cells the last preview found between the tools, each with a box to fill it.
  function renderCells(state, locked) {
    const report = state.previewMesh?.boundaryCells?.[state.draft?.id] ?? [];
    const signature = JSON.stringify([report, session.cells, locked]);
    if (el.cells.dataset.signature === signature) return;
    el.cells.dataset.signature = signature;
    if (!report.length) { el.cells.replaceChildren(Object.assign(document.createElement('p'), { className: 'form-note', textContent: session.tools.length ? 'No closed cell between these tools yet.' : 'Select the tools first.' })); return; }
    el.cells.replaceChildren(...report.map((cell, index) => {
      const label = document.createElement('label');
      label.className = 'boundary-cell';
      label.dataset.cell = String(index + 1);
      const box = document.createElement('input');
      box.type = 'checkbox';
      box.checked = cell.chosen;
      box.disabled = locked;
      box.setAttribute('aria-label', `Fill cell ${index + 1}`);
      box.addEventListener('change', () => {
        if (busy()) return;
        // Choosing stores the cell's inside point; unchoosing drops every stored point that lies in this cell's box.
        const [lo, hi] = cell.bounds;
        const within = (p) => p.every((value, axis) => value >= lo[axis] - 1e-6 && value <= hi[axis] + 1e-6);
        session.cells = box.checked ? [...session.cells, [...cell.point]] : session.cells.filter((p) => !within(p));
        afterChange();
      });
      label.append(box, ` Cell ${index + 1} · ${formatMm(cell.volume)} mm³ · (${cell.point.map((value) => formatMm(value)).join(', ')})`);
      return label;
    }));
  }
  function prompt() {
    if (!session?.field) return '';
    if (session.field === 'objects' && session.texts.mirrorType === 'features') return PROMPTS['objects-features'];
    if (session.field === 'face' && session.kind === 'hole' && session.face && session.point) return PROMPTS['face-placed'];
    return PROMPTS[session.field];
  }
  function attachListeners() {
    const live = () => !busy();
    const arm = (field) => () => { if (!live()) return; session.field = session.field === field ? null : field; session.notice = ''; session.hover = null; changed(); };
    for (const field of ['objects', 'plane', 'face', 'ref1', 'ref2', 'points', 'path', 'object', 'tools']) el[field].addEventListener('click', arm(field));
    const clear = (action) => () => { if (!live()) return; action(session); afterChange(); };
    el['objects-clear'].addEventListener('click', clear((s) => { s.objects = []; s.field = 'objects'; }));
    el['plane-clear'].addEventListener('click', clear((s) => { s.plane = null; s.field = 'plane'; }));
    el['face-clear'].addEventListener('click', clear((s) => { s.face = null; s.point = null; s.faceFrame = null; s.refs = [null, null]; s.at = null; s.center = null; s.field = 'face'; }));
    el['ref1-clear'].addEventListener('click', clear((s) => { s.refs[0] = null; s.field = 'ref1'; }));
    el['ref2-clear'].addEventListener('click', clear((s) => { s.refs[1] = null; s.field = 'ref2'; }));
    el['points-clear'].addEventListener('click', clear((s) => { s.points = []; s.sketch = null; s.field = 'points'; }));
    el['path-clear'].addEventListener('click', clear((s) => { s.path = []; s.field = 'path'; }));
    el['object-clear'].addEventListener('click', clear((s) => { s.object = null; s.field = 'object'; }));
    el['tools-clear'].addEventListener('click', clear((s) => { s.tools = []; s.field = 'tools'; }));
    const choose = (key, text, after = () => {}) => el[key].addEventListener('change', () => { if (!live()) return; session.texts[text] = el[key].value; after(session); afterChange(); });
    choose('mirror-type', 'mirrorType', (s) => { s.objects = []; s.field = 'objects'; s.operation = 'new'; });
    choose('placement', 'placement', (s) => { s.field = firstField(s); });
    choose('section', 'section');
    choose('extent', 'extent', (s) => { if (s.texts.extent === 'object' && !s.object) s.field = 'object'; else if (s.field === 'object') s.field = null; });
    choose('hole-type', 'holeType');
    choose('tap', 'tap');
    choose('clearance-size', 'clearanceSize');
    choose('clearance-fit', 'clearanceFit');
    choose('thread-type', 'threadType', (s) => { const entry = THREAD_CATALOG.find((item) => item.type === s.texts.threadType); s.texts.threadSize = entry.size; s.texts.threadDesignation = entry.designations[0].label; });
    choose('thread-size', 'threadSize', (s) => { const entry = THREAD_CATALOG.find((item) => item.type === s.texts.threadType && item.size === s.texts.threadSize); s.texts.threadDesignation = entry.designations[0].label; });
    choose('thread-designation', 'threadDesignation');
    choose('drill', 'drill');
    choose('rib-side', 'ribSide');
    choose('rib-extent', 'ribExtent');
    for (const [key, text] of [['rib-flip', 'ribFlip'], ['rib-depth-flip', 'ribDepthFlip']]) el[key].addEventListener('change', () => { if (live()) { session.texts[text] = el[key].checked; afterChange(); } });
    for (const [key, text] of [['rib-thickness', 'ribThickness'], ['rib-depth', 'ribDepth']]) el[key].addEventListener('input', () => { if (live()) { session.texts[text] = el[key].value; afterChange(); } });
    el.operation.addEventListener('change', () => { if (live()) { session.operation = el.operation.value; session.explicitOperation = true; afterChange(); } });
    for (const [key, text] of [['hollow', 'hollow'], ['flip', 'flip'], ['modeled', 'modeled']]) el[key].addEventListener('change', () => { if (live()) { session.texts[text] = el[key].checked; afterChange(); } });
    for (const [key, text] of [['distance', 'distance'], ['size', 'size'], ['thickness', 'thickness'], ['diameter', 'diameter'], ['depth', 'depth'], ['drill-angle', 'drillAngle'],
      ['cbore-diameter', 'cboreDiameter'], ['cbore-depth', 'cboreDepth'], ['csink-diameter', 'csinkDiameter'], ['csink-angle', 'csinkAngle']]) {
      el[key].addEventListener('input', () => { if (live()) { session.texts[text] = el[key].value; afterChange(); } });
    }
    for (const [key, index] of [['ref1-distance', 0], ['ref2-distance', 1]]) el[key].addEventListener('input', () => { if (live() && session.refs[index]) { session.refs[index].text = el[key].value; afterChange(); } });
    el.ok.addEventListener('click', () => { void confirm().then(changed); });
    // Cancel is command-lifecycle.js's (cancelAll): it also discards the editor draft.
  }
  return {
    panelMessage,
    get active() { return Boolean(session); },
    get kind() { return session?.kind ?? null; },
    get dragging() { return Boolean(drag); },
    start, editExisting, confirm, cancel, sync, pickAt, pointerMove, pointerLeave, pickPlaneRow, pickConstructionRow, pickBody, featurePicker, visibleMesh, pickMesh, planePicking,
    faceTint, faceSignature, originHighlight, constructionStatus, edgeLines, selectedBodies, render, draw, attachListeners, prompt,
    holeGeometry, ghost, holeCandidate,
    // Ask for the exact preview of the current values now (the instant command's pacer, when a drag rests).
    refresh: () => { if (session && isDraft()) afterChange(); },
    // The hole depth's typed field at its arrow (typed-handles.js gizmoFieldView): { gizmo: { spot, obstacles }, session, key, choose, text }.
    gizmoView: () => (session?.kind === 'hole' && isDraft() ? {
      gizmo: { spot: (key) => spots[key] ?? null, obstacles: () => boxes }, session, key: spots[session.fieldHandle] ? session.fieldHandle : null,
      choose: (key) => { session.fieldHandle = key; }, text: session.texts.depth,
    } : null),
    describe: () => {
      if (!session) return '';
      if (isValid()) {
        const feature = candidate('x');
        return isPipe(feature) ? describePipe(feature, formatMm) : isHole(feature) ? describeHole(feature, formatMm) : isRibOrWeb(feature) ? describeRib(feature, formatMm) : isBoundaryFill(feature) ? describeBoundaryFill(feature) : describeMirror(feature);
      }
      return `${LABELS[session.kind]} · ${session.field ? prompt().toLowerCase() : reason()}`;
    },
    dataset: () => (session ? { draft: candidate(), field: session.field, hover: session.hover ? Object.keys(session.hover)[0] : '' } : null),
  };
}
export { PIPE_SECTION_LABELS, HOLE_TYPE_LABELS, MIRROR_TYPE_LABELS };
