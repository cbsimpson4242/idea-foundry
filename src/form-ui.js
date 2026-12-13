// Create > Revolve, Sweep and Loft (Fusion-style): one command panel with named selection fields (Profile, Axis, Path, Object,
// Profiles), the on-canvas pick layer for sketch profiles, curves and points, a rotation handle for the revolve angle and a
// handle on the sweep path for its distance. The recipes and their rules live in form-features.js and the exact solids in
// form-kernel.js. Like Split Body this module owns its session, the picking and the preview/commit/cancel lifecycle, and talks
// to main.js only through the callbacks it is given.
//
// Picks are made on the model as it was before the step (the editor's input mesh) and on the sketches before it. Releasing a
// handle drag, a pick or a typed value only previews; OK / Enter commits one timeline step and one Undo step; Cancel / Esc
// restores the accepted model.
import { showPanelMessage } from './messages.js';
import { reachableSpot } from './handle-reach.js';
import {
  FORM_LABELS, chainPolylines, describeForm, isForm, pathFraction, pointAtFraction, revolveSpan, sectionKey, validateForm,
} from './form-features.js';
import { bodyObject, faceObject, planeObject } from './extrude-options.js';
import { edgePatternReference } from './pattern-references.js';
import { publishedMarks } from './construction-picks.js';
import { axisCandidateLabel, axisSegment, patternAxisReference, pickAxisCandidate } from './axis-pick.js';
import { edgeLineRef } from './move-pick.js';
import { asLineReference, isParametricBodyReference } from './pattern.js';
import { analyzeSketch, pickProfiles, profilePicked } from './sketch-profiles.js';
import { textKey } from './sketch-text-model.js';
import { curveOf } from './sketch-model.js';
import { curveSamples } from './sketch-geometry.js';
import { frameOf, planePoint } from './frames.js';
import { resolveFeatures } from './document.js';
import { expressionRecorder, fieldNumber } from './expression-field.js';
import { displayName, featuresBefore, geometryFeatures } from './timeline-view.js';

const $ = (id) => document.getElementById(id);
const NS = 'http://www.w3.org/2000/svg';
const svg = (name, attrs = {}) => { const element = document.createElementNS(NS, name); for (const [key, value] of Object.entries(attrs)) element.setAttribute(key, value); return element; };
const sub = (a, b) => a.map((value, axis) => value - b[axis]);
const add = (a, b) => a.map((value, axis) => value + b[axis]);
const scale = (a, s) => a.map((value) => value * s);
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (a) => { const length = Math.hypot(...a); return length > 1e-12 ? scale(a, 1 / length) : null; };
// Numbers or expressions (expression-field.js); the angles are degrees, the sweep distance a fraction.
const number = (text, unit = 'deg') => fieldNumber(text, unit);
const round = (value, digits = 2) => Math.round(value * 10 ** digits) / 10 ** digits;
const AXIS_DIRECTIONS = { X: [1, 0, 0], Y: [0, 1, 0], Z: [0, 0, 1] };
const sameEdge = (a, b) => ['a', 'm', 'b'].every((key) => Math.hypot(...sub(a[key], b[key])) <= 1e-6 * Math.max(1, Math.hypot(...a[key])));

const FIELDS = {
  revolve: ['profile', 'axis'],
  sweep: ['profile', 'path'],
  loft: ['sections'],
};
const PROMPTS = {
  profile: 'Select closed sketch profiles or a planar face',
  axis: 'Select the axis: a sketch line, a straight edge, a circular edge, a cylindrical face, a construction axis or an origin axis',
  path: 'Select the path: connected sketch curves or body edges, in order',
  object: 'Select a plane or flat face through the axis',
  sections: 'Select the loft profiles in order (sketch profiles, planar faces, or a sketch point first or last)',
};

export function createFormUI({ editor, viewport, container, changed, canStart, prepare, kernelReady, formatMm, sketchHidden = () => false }) {
  let session = null;
  let previewing = Promise.resolve(false);
  let serial = 0;
  let drag = null;
  const layer = svg('svg', { id: 'form-layer', 'aria-hidden': 'true' });
  container.append(layer);
  const el = {
    panel: $('form-panel'), title: $('form-title'), info: $('form-info'),
    profile: $('form-profile'), profileClear: $('form-profile-clear'), axis: $('form-axis'), axisClear: $('form-axis-clear'),
    path: $('form-path'), pathClear: $('form-path-clear'), object: $('form-object'), objectClear: $('form-object-clear'), objectBody: $('form-object-body'),
    extent: $('form-extent'), direction: $('form-direction'), angle: $('form-angle'), angle2: $('form-angle2'), angleLabel: $('form-angle-label'),
    distance: $('form-distance'), taper: $('form-taper'), orientation: $('form-orientation'), sweepType: $('form-sweep-type'),
    sections: $('form-sections'), sectionsPick: $('form-sections-pick'), sectionsClear: $('form-sections-clear'), closed: $('form-closed'),
    operation: $('form-operation'), note: $('form-note'), ok: $('form-ok'), cancel: $('form-cancel'),
  };
  const rows = Object.fromEntries([...el.panel.querySelectorAll('[data-form-row]')].map((row) => [row.dataset.formRow, row]));
  const isDraft = () => isForm(editor.state.draft) && editor.state.draft.type === session?.kind;
  const busy = () => !session || !isDraft() || editor.state.pending || !kernelReady();

  // ---- The recipe ------------------------------------------------------------------------
  // The recipe keeps the expressions typed into its fields (expression-field.js).
  function candidate(id = editor.state.draft?.id) {
    const r = expressionRecorder();
    return r.attach(recipe(id, r.num));
  }
  function recipe(id, num) {
    const s = session;
    const feature = { id, type: s.kind };
    if (s.kind !== 'loft') {
      if (s.profile?.face) feature.face = structuredClone(s.profile.face);
      else if (s.profile) { feature.sketch = s.profile.sketch; feature.profiles = [...s.profile.profiles]; }
    }
    if (s.kind === 'revolve') {
      if (s.axis) feature.axis = structuredClone(s.axis);
      feature.angle = num('angle', s.texts.angle, 'deg');
      if (s.texts.extent === 'full') feature.extent = { type: 'full' };
      else if (s.texts.extent === 'object') feature.extent = { type: 'object', object: s.object ? structuredClone(s.object) : null };
      else if (s.texts.direction !== 'one') feature.direction = s.texts.direction;
      if (s.texts.extent === 'angle' && s.texts.direction === 'two') feature.angle2 = num('angle2', s.texts.angle2, 'deg');
    }
    if (s.kind === 'sweep') {
      feature.path = s.path.map((item) => structuredClone(item.ref));
      if (s.texts.orientation === 'parallel') feature.orientation = 'parallel';
      const distance = num('distance', s.texts.distance, '');
      if (distance !== 1) feature.distance = distance;
      const taper = num('taper', s.texts.taper, 'deg');
      if (taper !== 0) feature.taper = taper;
    }
    if (s.kind === 'loft') {
      feature.sections = s.sections.map((section) => structuredClone(section.value));
      if (s.texts.closed) feature.closed = true;
    }
    feature.operation = s.operation;
    return feature;
  }
  const reason = () => { try { validateForm(candidate('x')); return ''; } catch (cause) { return cause instanceof Error ? cause.message : String(cause); } };
  const isValid = () => Boolean(session) && !reason();

  // The sketches and model the command reads: the geometry before the step.
  function sketches() {
    const state = editor.state;
    let resolved = [];
    try { resolved = resolveFeatures(state.draftIndex === null ? geometryFeatures(state) : featuresBefore(state, state.draftIndex)); } catch { resolved = []; }
    return resolved.filter((feature) => feature.type === 'sketch');
  }
  const sketchName = (id) => displayName(editor.state.features, id);
  const inputMesh = () => session?.inputMesh ?? null;

  // ---- Preview ------------------------------------------------------------------------------
  function afterChange() {
    const state = editor.state;
    if (!session || !state.draft || state.pending) { changed(); return; }
    session.notice = '';
    if (isValid()) {
      const token = ++serial;
      const feature = candidate();
      previewing = editor.preview(feature, session.explicitOperation ? undefined : { inferProfileOperation: feature.id }).then((ok) => {
        if (ok && token === serial && session && !session.explicitOperation && editor.state.previewFeature) session.operation = editor.state.previewFeature.operation;
        if (token === serial) changed();
        return ok && token === serial;
      });
    } else { serial++; previewing = Promise.resolve(false); editor.discardPreview(); }
    changed();
  }

  // ---- Lifecycle ----------------------------------------------------------------------------
  const blank = (kind) => ({
    kind, field: FIELDS[kind][0], profile: null, axis: null, axisLabel: '', path: [], object: null, sections: [],
    texts: { angle: '360', angle2: '90', extent: 'angle', direction: 'one', distance: '1', taper: '0', orientation: 'perpendicular', closed: false },
    operation: 'new', explicitOperation: false, inputMesh: null, hover: null, notice: '',
  });
  function begin(index, next) {
    session = next;
    prepare();
    const started = session;
    if (!editor.begin(index === null ? candidate('x') : null, index)) { session = null; changed(); return false; }
    // Picks are made on the model before this step.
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
  // `preselection`: { profile: { sketch, keys }, faces: [face records], curves: [{ sketch, entity }], edges: [edge records] }
  function start(kind, preselection = {}) {
    if (!canStart()) return false;
    const next = blank(kind);
    next.inputMesh = editor.state.mesh;
    const { profile, faces = [], curves = [], edges = [] } = preselection;
    const planar = faces.filter((face) => face.plane && face.kind !== 'mesh');
    if (kind === 'loft') {
      if (profile?.keys?.length) for (const key of profile.keys) next.sections.push(sectionOf({ sketch: profile.sketch, profile: key }));
      for (const face of planar) next.sections.push(sectionOf({ face: faceObject(face) }));
    } else {
      if (profile?.keys?.length) next.profile = { sketch: profile.sketch, profiles: [...profile.keys] };
      else if (planar.length === 1) next.profile = { face: faceObject(planar[0]) };
      if (kind === 'revolve') {
        const line = curves.find((curve) => entityOf(curve)?.kind === 'line');
        const straight = edges.find((edge) => edge.points?.length === 6);
        if (line) setAxis(next, { sketch: line.sketch, entity: line.entity });
        else if (straight) setAxis(next, Number.isInteger(straight.index) && Number.isInteger(straight.n) ? patternAxisReference(edgeLineRef(straight), { edge: straight }) : edgePatternReference(straight), straight.points);
      }
      if (kind === 'sweep') {
        for (const curve of curves) addPath(next, { sketch: curve.sketch, entity: curve.entity });
        for (const edge of edges) addPath(next, edgePatternReference(edge), edge.points);
      }
    }
    // The first empty field is armed; a Loft keeps collecting profiles.
    next.field = kind === 'loft' ? 'sections' : FIELDS[kind].find((field) => (field === 'path' ? !next.path.length : !next[field])) ?? null;
    return begin(null, next);
  }
  function editExisting(index) {
    const feature = editor.state.features[index];
    if (!isForm(feature) || !canStart()) return false;
    const next = blank(feature.type);
    next.explicitOperation = true;
    next.operation = feature.operation;
    if (feature.face) next.profile = { face: structuredClone(feature.face) };
    else if (feature.sketch) next.profile = { sketch: feature.sketch, profiles: [...feature.profiles] };
    if (feature.type === 'revolve') {
      setAxis(next, structuredClone(feature.axis));
      Object.assign(next.texts, {
        angle: feature.expressions?.angle ?? String(feature.angle), angle2: feature.expressions?.angle2 ?? String(feature.angle2 ?? 90), direction: feature.direction ?? 'one',
        extent: feature.extent?.type ?? 'angle',
      });
      if (feature.extent?.type === 'object') next.object = (({ plane, ...rest }) => rest)(structuredClone(feature.extent.object));
    }
    if (feature.type === 'sweep') {
      for (const ref of feature.path) addPath(next, structuredClone(ref));
      Object.assign(next.texts, { orientation: feature.orientation ?? 'perpendicular', distance: feature.expressions?.distance ?? String(feature.distance ?? 1), taper: feature.expressions?.taper ?? String(feature.taper ?? 0) });
    }
    if (feature.type === 'loft') {
      for (const section of feature.sections) next.sections.push(sectionOf(structuredClone(section)));
      next.texts.closed = Boolean(feature.closed);
    }
    next.field = null;
    return begin(index, next);
  }
  async function confirm() {
    if (!session || editor.state.pending || !kernelReady()) return false;
    endDrag();
    if (!isValid()) { session.notice = reason(); changed(); return false; }
    const token = serial;
    const ok = await previewing;
    if (!session || token !== serial) return false;
    if (!ok) { session.notice = editor.state.error || 'The preview was refused: fix the selection or values first.'; changed(); return false; }
    if (await editor.apply(candidate())) { session = null; draw(); changed(); return true; }
    changed();
    return false;
  }
  function cancel() { if (!session) return false; endDrag(); session = null; serial++; draw(); return true; }
  // The editor closed the draft (confirmed, cancelled or replaced): the session ends with it.
  function sync(state) { if (session && !(isForm(state.draft) && state.draft.type === session.kind)) { endDrag(); session = null; draw(); } }

  // ---- Selections ----------------------------------------------------------------------------
  function entityOf(curve) {
    const sketch = sketches().find((item) => item.id === curve.sketch);
    return sketch?.entities.find((entity) => entity.id === curve.entity) ?? null;
  }
  // World polyline of a sketch curve.
  function curveLine(sketchId, entityId) {
    const sketch = sketches().find((item) => item.id === sketchId);
    const entity = sketch?.entities.find((item) => item.id === entityId);
    const curve = sketch && entity && curveOf(sketch, entity);
    return curve ? curveSamples(curve, 64).map(([u, v]) => planePoint(sketch.plane, u, v, 0)) : null;
  }
  const flat = (points) => points.flat();
  const unflat = (values) => Array.from({ length: values.length / 3 }, (_, i) => values.slice(i * 3, i * 3 + 3));
  // World polyline of a stored axis or path reference (body edges are looked up on the model before the step).
  function referenceLine(ref, fallback = null) {
    if (isParametricBodyReference(ref)) ref = asLineReference(ref);
    if (ref.kind) return axisSegment({ ref, hover: {} }, inputMesh()) ?? fallback;
    if (ref.origin) { const d = AXIS_DIRECTIONS[ref.origin]; const reach = 1e3; return [scale(d, -reach), scale(d, reach)]; }
    if (ref.sketch) return curveLine(ref.sketch, ref.entity);
    if (ref.construction) { const mark = publishedMarks().find((item) => item.id === ref.construction && item.kind === 'axis'); return mark ? [mark.a, mark.b] : fallback; }
    const record = (inputMesh()?.selectionEdges ?? inputMesh()?.edges ?? []).find((edge) => edge.body === ref.body && sameEdge(edge, ref.edge));
    return record ? unflat(record.points) : fallback;
  }
  const bodyName = (id) => { const i = ((inputMesh() ?? editor.state.mesh)?.bodies ?? []).findIndex((b) => b.id === id); return i >= 0 ? `Body${i + 1}` : id; };
  function setAxis(s, ref, points = null, label = null) {
    s.axis = ref;
    s.axisLine = points ? unflat(points) : null;
    s.axisLabel = label ?? (ref.origin ? `${ref.origin} axis` : ref.sketch ? 'Sketch line' : ref.construction ? displayName(editor.state.features, ref.construction)
      : ref.face ? `Face axis · ${bodyName(ref.body)}` : `Edge · ${bodyName(ref.body)}`);
    if (isParametricBodyReference(ref) && !points) s.axisLine = referenceLine(ref);
    if (ref.construction && !points) s.axisLine = referenceLine(ref);
  }
  function addPath(s, ref, points = null) {
    const key = JSON.stringify(ref);
    const at = s.path.findIndex((item) => JSON.stringify(item.ref) === key);
    if (at >= 0) { s.path.splice(at, 1); return; }
    s.path.push({ ref, line: points ? unflat(points) : null });
  }
  function restoreLines(s) {
    if (s.axis && !s.axis.origin) s.axisLine = referenceLine(s.axis, s.axisLine);
    for (const item of s.path) item.line = referenceLine(item.ref, item.line);
  }
  function sectionOf(value) {
    let label;
    if (value.face) label = 'Face';
    else if (value.point !== undefined) label = `Point · ${sketchName(value.sketch)}`;
    else label = `Profile · ${sketchName(value.sketch)}`;
    return { value, label };
  }
  function toggleSection(value) {
    const key = JSON.stringify(sectionKey(value));
    const at = session.sections.findIndex((section) => JSON.stringify(sectionKey(section.value)) === key);
    if (at >= 0) session.sections.splice(at, 1);
    else session.sections.push(sectionOf(value));
  }
  // After a pick, the next empty field becomes active, as in Fusion's dialog.
  function advance() {
    const next = FIELDS[session.kind].find((field) => (field === 'path' ? !session.path.length : field === 'sections' ? false : !session[field]));
    if (session.field === 'profile' || session.field === 'axis' || session.field === 'object') session.field = next ?? null;
    if (session.kind === 'revolve' && session.texts.extent === 'object' && !session.object && !next) session.field = 'object';
  }

  // A sketch profile region clicked on the pick layer.
  function pickProfile(sketchId, key) {
    if (busy()) return;
    if (session.kind === 'loft') { if (session.field !== 'sections') return; toggleSection({ sketch: sketchId, profile: key }); afterChange(); return; }
    if (session.field !== 'profile') return;
    const current = session.profile?.sketch === sketchId ? session.profile.profiles : [];
    const keys = current.includes(key) ? current.filter((item) => item !== key) : [...current, key];
    session.profile = keys.length ? { sketch: sketchId, profiles: keys } : null;
    if (session.profile && session.profile.profiles.length === 1 && current.length === 0) advance();
    afterChange();
  }
  function pickCurve(sketchId, entityId) {
    if (busy()) return;
    const ref = { sketch: sketchId, entity: entityId };
    if (session.field === 'axis') {
      if (entityOf(ref)?.kind !== 'line') { session.notice = 'The axis must be a straight line: pick a sketch line, a straight edge or an origin axis.'; changed(); return; }
      setAxis(session, ref);
      session.axisLine = curveLine(sketchId, entityId);
      advance();
      afterChange();
      return;
    }
    if (session.field === 'path') { addPath(session, ref, flat(curveLine(sketchId, entityId) ?? [])); afterChange(); }
  }
  function pickPoint(sketchId, pointId) {
    if (busy() || session.kind !== 'loft' || session.field !== 'sections') return;
    toggleSection({ sketch: sketchId, point: pointId });
    afterChange();
  }
  // What a click on the canvas (not on the pick layer) would choose for the active field.
  function canvasCandidate(event) {
    if (!session?.field) return null;
    const x = event.clientX, y = event.clientY;
    const field = session.field;
    if (field === 'axis') {
      // The shared axis picker (axis-pick.js): a construction axis, a straight or circular edge, an origin axis or a cylindrical,
      // conical or toroidal face of the model before this step, stored parametrically.
      const candidate = pickAxisCandidate(viewport, inputMesh(), event, { pickFace: (px, py) => viewport.pickInputFace(px, py) ?? null });
      return candidate ? { kind: 'axis-ref', candidate, segment: axisSegment(candidate, inputMesh()) } : null;
    }
    if (field === 'path') {
      const edges = inputMesh()?.selectionEdges ?? [];
      const edge = edges.length ? viewport.pickInspectEdge(edges, x, y, 7) : null;
      return edge ? { kind: 'edge', edge } : null;
    }
    if (field === 'object') {
      const pick = viewport.pickSplitTool(x, y);
      if (!pick) return null;
      if (pick.kind === 'origin') return { kind: 'plane', ref: { origin: pick.name } };
      if (pick.kind === 'construction') return { kind: 'plane', ref: { construction: pick.id } };
      return { kind: 'face', face: pick.face };
    }
    const face = viewport.pickInputFace(x, y);
    return face ? { kind: 'face', face } : null;
  }
  function pickAt(event) {
    if (busy()) return false;
    const found = canvasCandidate(event);
    if (!found) return false;
    const field = session.field;
    if (found.kind === 'face' && !found.face.plane && field !== 'object') { session.notice = 'Only a planar face can be a profile.'; changed(); return true; }
    if (found.kind === 'face' && found.face.kind === 'mesh') { session.notice = 'A mesh face cannot be used: pick a face of an exact solid.'; changed(); return true; }
    if (field === 'profile' && found.kind === 'face') { session.profile = { face: faceObject(found.face) }; advance(); }
    else if (field === 'sections' && found.kind === 'face') toggleSection({ face: faceObject(found.face) });
    else if (field === 'axis' && found.kind === 'axis-ref') {
      const label = axisCandidateLabel(found.candidate, { bodyName, constructionName: (id) => displayName(editor.state.features, id) });
      setAxis(session, patternAxisReference(found.candidate.ref, found.candidate.hover), found.segment ? flat(found.segment) : null, label); advance();
    }
    else if (field === 'path' && found.kind === 'edge') addPath(session, edgePatternReference(found.edge), found.edge.points);
    else if (field === 'object' && found.kind === 'plane') { session.object = planeObject(found.ref); session.field = null; }
    else if (field === 'object' && found.kind === 'face') { session.objectFace = faceObject(found.face); session.object = el.objectBody.checked ? bodyObject(found.face.body) : session.objectFace; session.field = null; }
    else return false;
    session.hover = null;
    afterChange();
    return true;
  }
  // A Browser construction axis row is the Revolve axis while that field is active.
  function pickConstructionRow(id, type) {
    if (busy() || session?.field !== 'axis' || type !== 'axis') return false;
    setAxis(session, { construction: id });
    advance();
    afterChange();
    return true;
  }
  // A Browser plane row (origin or construction plane) is the To Object plane while that field is active.
  function pickPlaneRow(ref) {
    if (busy() || session.field !== 'object') return false;
    session.object = planeObject(ref);
    session.field = null;
    afterChange();
    return true;
  }
  function pointerMove(event) {
    if (!session || drag) return false;
    const navigating = Boolean(event.buttons & ~1);
    const found = busy() || navigating ? null : canvasCandidate(event);
    const axisHover = (candidate, segment) => ({ ...(candidate.hover.face ? { face: candidate.hover.face } : {}), ...(candidate.hover.edge ? { edge: candidate.hover.edge } : {}),
      ...(candidate.hover.origin ? { axis: candidate.hover.origin.toUpperCase() } : {}), ...(candidate.hover.construction ? { construction: candidate.hover.construction } : {}), axisRef: candidate.ref, segment });
    const hover = found ? (found.kind === 'axis-ref' ? axisHover(found.candidate, found.segment) : found.kind === 'face' ? { face: found.face } : found.kind === 'edge' ? { edge: found.edge } : { plane: found.ref }) : null;
    const keyOf = (item) => JSON.stringify(item && (item.axisRef ? item.axisRef : item.face ? [item.face.body, item.face.index] : item.edge ? item.edge.key : item));
    if (keyOf(hover) === keyOf(session.hover)) return false;
    session.hover = hover;
    return true;
  }
  function pointerLeave() { if (!session?.hover) return false; session.hover = null; return true; }

  // ---- What the canvas shows ------------------------------------------------------------------
  function visibleMesh(state) {
    const shown = state.previewFeature;
    const previewShown = !state.error && isForm(shown) && shown.type === session.kind && isValid();
    return { mesh: previewShown ? state.previewMesh : inputMesh() ?? state.mesh, previewShown };
  }
  const pickMesh = () => inputMesh();
  const planePicking = () => Boolean(session) && session.field === 'object';
  const faceRecords = () => {
    if (!session) return [];
    const objects = [session.profile?.face, session.object?.kind === 'face' ? session.object : null, ...session.sections.map((section) => section.value.face)].filter(Boolean);
    return objects.map((object) => (inputMesh()?.faces ?? []).find((face) => face.body === object.body && face.index === object.index)).filter(Boolean);
  };
  const faceTint = () => ({ selected: faceRecords(), hover: session?.hover?.face ?? null });
  const faceSignature = () => JSON.stringify(['form', session?.inputMesh?.volume ?? null, faceRecords().map((face) => `${face.body}|${face.index}`), session?.hover?.face ? `${session.hover.face.body}|${session.hover.face.index}` : null]);
  const originHighlight = () => (session?.hover?.plane?.origin ?? (session?.object?.kind === 'plane' ? session.object.ref.origin ?? null : null));
  const constructionStatus = () => ({ hover: session?.hover?.plane?.construction ?? session?.hover?.construction ?? null,
    chosen: session?.object?.kind === 'plane' ? session.object.ref.construction ?? null : session?.axis?.construction ?? null });
  // Lines for the chosen axis and path and the hovered edge or axis ([x, y, z, ...] polylines) for the edge layer.
  function edgeLines() {
    if (!session) return { selected: [], hover: [] };
    const selected = [];
    if (session.axis?.origin) selected.push(flat(referenceLine(session.axis)));
    else if (session.axis && session.axisLine && !session.axis.sketch) selected.push(flat(session.axisLine));
    for (const item of session.path) if (item.line && !item.ref.sketch) selected.push(flat(item.line));
    const hover = session.hover?.edge ? [session.hover.edge.points] : session.hover?.axis ? [flat(referenceLine({ origin: session.hover.axis }))] : [];
    // The axis a hovered face or circular edge gives, drawn as a line.
    if (session.hover?.segment && (session.hover.face || session.hover.edge?.circle)) hover.push(flat(session.hover.segment));
    return { selected, hover };
  }

  // ---- Pick layer and handles -------------------------------------------------------------------
  const project = (point) => viewport.project(point);
  const pathOf = (points, close = false) => {
    const parts = [];
    for (const point of points) { const q = project(point); if (!Number.isFinite(q.x + q.y)) return ''; parts.push(`${parts.length ? 'L' : 'M'}${q.x.toFixed(1)},${q.y.toFixed(1)}`); }
    return parts.join(' ') + (close ? ' Z' : '');
  };
  // The revolve's axis line, profile anchor and frame on the client: { foot, axis, e1, e2, radius } or null.
  function revolveFrame() {
    if (session?.kind !== 'revolve' || !session.axis) return null;
    const line = session.axis.origin ? referenceLine(session.axis) : session.axisLine;
    if (!line || line.length < 2) return null;
    const anchor = profileAnchor();
    if (!anchor) return null;
    const axis = unit(sub(line.at(-1), line[0]));
    if (!axis) return null;
    const foot = add(line[0], scale(axis, dot(sub(anchor, line[0]), axis)));
    const radial = sub(anchor, foot);
    const radius = Math.hypot(...radial);
    if (!(radius > 1e-6)) return null;
    const e1 = scale(radial, 1 / radius);
    return { foot, axis, e1, e2: cross(axis, e1), radius, anchor };
  }
  function profileAnchor() {
    const profile = session.profile;
    if (!profile) return null;
    if (profile.face) return profile.face.center;
    const sketch = sketches().find((item) => item.id === profile.sketch);
    if (!sketch) return null;
    const regions = pickProfiles(analyzeSketch(sketch).profiles, profile.profiles).profiles;
    if (!regions.length) return null;
    const [u, v] = regions.reduce((sum, item) => [sum[0] + item.centroid[0] / regions.length, sum[1] + item.centroid[1] / regions.length], [0, 0]);
    return planePoint(sketch.plane, u, v, 0);
  }
  const onCircle = (frame, degrees) => { const t = degrees * Math.PI / 180; return add(frame.foot, add(scale(frame.e1, frame.radius * Math.cos(t)), scale(frame.e2, frame.radius * Math.sin(t)))); };
  // The revolve handles: side 1 at +angle (One Side, Two Sides, Symmetric), side 2 at −angle2 (Two Sides).
  function revolveHandles() {
    const frame = revolveFrame();
    if (!frame || session.texts.extent !== 'angle') return { frame, handles: [] };
    const angle = number(session.texts.angle), angle2 = number(session.texts.angle2);
    const handles = [];
    if (Number.isFinite(angle)) handles.push({ key: 'angle', degrees: angle, value: angle });
    if (session.texts.direction === 'two' && Number.isFinite(angle2)) handles.push({ key: 'angle2', degrees: -angle2, value: angle2 });
    return { frame, handles };
  }
  function sweepPath() {
    if (session?.kind !== 'sweep' || !session.path.length || session.path.some((item) => !item.line?.length)) return null;
    return chainPolylines(session.path.map((item) => item.line));
  }
  function draw() {
    layer.replaceChildren();
    layer.setAttribute('viewBox', `0 0 ${container.clientWidth} ${container.clientHeight}`);
    if (!session || !isDraft()) return;
    const field = session.field;
    const pickProfiles = field === 'profile' || field === 'sections';
    const pickCurves = field === 'axis' || field === 'path';
    for (const sketch of sketches()) {
      if (sketchHidden(sketch.id)) continue;
      const group = svg('g', { 'data-form-sketch': sketch.id });
      layer.append(group);
      const world = ([u, v]) => planePoint(sketch.plane, u, v, 0);
      const selectedKeys = session.kind === 'loft' ? session.sections.filter((s) => s.value.sketch === sketch.id && s.value.profile).map((s) => s.value.profile) : session.profile?.sketch === sketch.id ? session.profile.profiles : [];
      let analysis = { profiles: [] };
      try { analysis = analyzeSketch(sketch); } catch { /* the sketch reports its own problem */ }
      for (const profile of analysis.profiles) {
        const selected = profilePicked(selectedKeys, profile);
        if (!pickProfiles && !selected) continue;
        const d = [profile.outer, ...profile.holes].map((loop) => pathOf(loop.polygon.map(world), true)).join(' ');
        const path = svg('path', { d, class: 'form-profile', 'fill-rule': 'evenodd', 'data-profile': profile.key, 'data-state': selected ? 'selected' : 'normal' });
        // A Revolve or Sweep profile: a click on a letter of a sketch text picks the whole text (`text:<id>`, as Extrude does), Alt
        // the one letter region. A Loft section is one region.
        const whole = session.kind !== 'loft' && profile.ink === true && profile.text !== undefined;
        if (whole) path.setAttribute('data-text', profile.text);
        const sameTarget = () => (whole ? [...group.querySelectorAll(`path.form-profile[data-text="${CSS.escape(profile.text)}"]`)] : [path]);
        if (pickProfiles) {
          path.setAttribute('data-form-pick', 'profile');
          path.addEventListener('pointerenter', () => { for (const item of sameTarget()) if (item.dataset.state !== 'selected') item.dataset.state = 'hover'; });
          path.addEventListener('pointerleave', () => { for (const item of sameTarget()) if (item.dataset.state === 'hover') item.dataset.state = 'normal'; });
          path.addEventListener('pointerdown', (event) => { if (event.button !== 0) return; event.preventDefault(); event.stopPropagation(); pickProfile(sketch.id, whole && !event.altKey ? textKey(profile.text) : profile.key); });
        }
        group.append(path);
        if (session.kind === 'loft' && selected) labelOrder(group, world(profile.centroid), session.sections.findIndex((s) => s.value.sketch === sketch.id && s.value.profile === profile.key));
      }
      for (const entity of sketch.entities) {
        const ref = { sketch: sketch.id, entity: entity.id };
        const selected = (session.axis && session.axis.sketch === sketch.id && session.axis.entity === entity.id) || session.path.some((item) => item.ref.sketch === sketch.id && item.ref.entity === entity.id);
        if (!pickCurves && !selected) continue;
        if (field === 'axis' && entity.kind !== 'line' && !selected) continue;
        const line = curveLine(sketch.id, entity.id);
        if (!line) continue;
        const d = pathOf(line, entity.kind === 'circle');
        const hit = svg('path', { d, class: 'form-curve', 'data-entity': entity.id, 'data-state': selected ? 'selected' : 'normal' });
        const shown = svg('path', { d, class: 'form-curve-line' });
        if (pickCurves) {
          hit.setAttribute('data-form-pick', 'curve');
          hit.addEventListener('pointerenter', () => { if (!selected) hit.dataset.state = 'hover'; });
          hit.addEventListener('pointerleave', () => { hit.dataset.state = selected ? 'selected' : 'normal'; });
          hit.addEventListener('pointerdown', (event) => { if (event.button !== 0) return; event.preventDefault(); event.stopPropagation(); pickCurve(ref.sketch, ref.entity); });
        }
        group.append(hit, shown);
      }
      if (session.kind === 'loft') {
        for (const point of sketch.points) {
          const order = session.sections.findIndex((s) => s.value.sketch === sketch.id && s.value.point === point.id);
          if (field !== 'sections' && order < 0) continue;
          const q = project(world([point.u, point.v]));
          if (!Number.isFinite(q.x + q.y)) continue;
          const dot = svg('circle', { cx: q.x, cy: q.y, r: 5, class: 'form-point', 'data-point': point.id, 'data-state': order >= 0 ? 'selected' : 'normal' });
          if (field === 'sections') {
            dot.setAttribute('data-form-pick', 'point');
            dot.addEventListener('pointerdown', (event) => { if (event.button !== 0) return; event.preventDefault(); event.stopPropagation(); pickPoint(sketch.id, point.id); });
          }
          group.append(dot);
          if (order >= 0) labelOrder(group, world([point.u, point.v]), order);
        }
      }
    }
    // Faces in a loft show their order too.
    if (session.kind === 'loft') session.sections.forEach((section, order) => { if (section.value.face) labelOrder(layer, section.value.face.center, order); });
    drawHandles();
  }
  function labelOrder(parent, point, order) {
    const q = project(point);
    if (!Number.isFinite(q.x + q.y) || order < 0) return;
    const text = svg('text', { x: q.x + 7, y: q.y - 7, class: 'form-order', 'data-order': String(order + 1) });
    text.textContent = String(order + 1);
    parent.append(text);
  }
  function handle(key, point, label) {
    const at = project(point);
    if (!Number.isFinite(at.x + at.y)) return;
    // A covered point (a panel, the ViewCube; narrow windows) gets its grip beside it, with a leader: see handle-reach.js.
    const q = reachableSpot(at, container, 12);
    if (q.moved) layer.append(svg('line', { x1: at.x, y1: at.y, x2: q.x, y2: q.y, class: 'form-handle-leader' }));
    const hit = svg('circle', { cx: q.x, cy: q.y, r: 12, class: 'form-handle-hit', 'data-form-handle': key, role: 'slider', 'aria-label': label });
    const dot = svg('circle', { cx: q.x, cy: q.y, r: 6, class: 'form-handle', 'data-dragging': String(drag?.key === key) });
    hit.addEventListener('pointerdown', (event) => beginDrag(event, key, hit));
    layer.append(dot, hit);
  }
  function drawHandles() {
    if (session.field && !drag) { /* handles stay usable while a field is armed */ }
    if (session.kind === 'revolve') {
      const { frame, handles } = revolveHandles();
      if (!frame) return;
      const span = session.texts.extent === 'full' ? [0, 360] : (() => { try { return revolveSpan(candidate('x')); } catch { return null; } })();
      if (span && Number.isFinite(span[0] + span[1])) {
        const steps = Math.max(8, Math.ceil(Math.abs(span[1]) / 6));
        const points = Array.from({ length: steps + 1 }, (_, i) => onCircle(frame, span[0] + span[1] * i / steps));
        layer.append(svg('path', { d: pathOf(points), class: 'form-arc', 'data-form-arc': 'revolve' }));
      }
      for (const item of handles) handle(item.key, onCircle(frame, item.degrees), item.key === 'angle' ? 'Drag the revolve angle' : 'Drag the side 2 angle');
      return;
    }
    if (session.kind === 'sweep') {
      const path = sweepPath();
      const fraction = number(session.texts.distance, '');
      if (!path || !Number.isFinite(fraction)) return;
      const covered = [];
      const lengths = [0];
      for (let i = 1; i < path.length; i++) lengths.push(lengths[i - 1] + Math.hypot(...sub(path[i], path[i - 1])));
      const goal = Math.max(0, Math.min(1, fraction)) * lengths.at(-1);
      for (let i = 0; i < path.length && lengths[i] <= goal; i++) covered.push(path[i]);
      const end = pointAtFraction(path, fraction);
      covered.push(end);
      layer.append(svg('path', { d: pathOf(covered), class: 'form-arc', 'data-form-arc': 'sweep' }));
      handle('distance', end, 'Drag the distance along the path');
    }
  }
  function beginDrag(event, key, target) {
    if (event.button !== 0 || busy()) return;
    event.preventDefault();
    event.stopPropagation();
    // The field a handle drives shows the dragged value, so it must not keep the typing focus.
    if (el.panel.contains(document.activeElement)) document.activeElement.blur();
    target.setPointerCapture?.(event.pointerId);
    viewport.setNavigationEnabled(false);
    drag = { key, pointerId: event.pointerId, target, start: session.texts[key === 'distance' ? 'distance' : key], last: null, total: 0 };
    if (key !== 'distance') drag.last = pointerAngle(event);
    const move = (moveEvent) => dragTo(moveEvent);
    const up = () => endDrag();
    drag.listeners = { move, up };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
  }
  // The pointer's angle (degrees) about the axis, in the plane through the profile anchor; null when the view runs along it.
  function pointerAngle(event) {
    const frame = revolveFrame();
    if (!frame) return null;
    const ray = viewport.ray(event.clientX, event.clientY);
    const facing = dot(ray.direction, frame.axis);
    if (Math.abs(facing) < 1e-3) return null;
    const t = dot(sub(frame.foot, ray.origin), frame.axis) / facing;
    const point = add(ray.origin, scale(ray.direction, t));
    const v = sub(point, frame.foot);
    return Math.atan2(dot(v, frame.e2), dot(v, frame.e1)) * 180 / Math.PI;
  }
  function dragTo(event) {
    if (!drag || !session) return;
    if (drag.key === 'distance') {
      const path = sweepPath();
      if (!path) return;
      const rect = container.getBoundingClientRect();
      const px = event.clientX - rect.left, py = event.clientY - rect.top;
      // The nearest point of the projected path to the pointer, as a fraction of its 3D length.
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
      if (String(fraction) === session.texts.distance) return;
      session.texts.distance = String(fraction);
    } else {
      const angle = pointerAngle(event);
      if (angle === null || drag.last === null) { drag.last = angle; return; }
      let delta = angle - drag.last;
      if (delta > 180) delta -= 360;
      if (delta < -180) delta += 360;
      drag.last = angle;
      drag.total += delta;
      const start = number(drag.start);
      // Side 2 turns the other way: dragging it further from side 1 increases its angle.
      let value = drag.key === 'angle2' ? start - drag.total : start + drag.total;
      const limit = session.texts.direction === 'symmetric' ? 180 : 360;
      value = round(Math.max(session.texts.direction === 'one' ? -limit : 0.1, Math.min(limit, value)), 1);
      if (session.texts.direction === 'one' && Math.abs(value) < 0.1) value = value < 0 ? -0.1 : 0.1;
      if (String(value) === session.texts[drag.key]) return;
      session.texts[drag.key] = String(value);
    }
    afterChange();
  }
  function endDrag() {
    if (!drag) return;
    const { target, pointerId, listeners } = drag;
    drag = null;
    try { if (target.hasPointerCapture?.(pointerId)) target.releasePointerCapture(pointerId); } catch { /* already released */ }
    window.removeEventListener('pointermove', listeners.move);
    window.removeEventListener('pointerup', listeners.up);
    window.removeEventListener('pointercancel', listeners.up);
    viewport.setNavigationEnabled(true);
    changed();
  }

  // ---- Panel --------------------------------------------------------------------------------
  function profileLabel() {
    const profile = session.profile;
    if (!profile) return 'Select';
    if (profile.face) return 'Face';
    return `${profile.profiles.length} ${profile.profiles.length === 1 ? 'profile' : 'profiles'}`;
  }
  function objectLabel() {
    const object = session.object;
    if (!object) return 'Select';
    if (object.kind === 'plane') return object.ref.origin ? `${object.ref.origin} plane` : 'Construction plane';
    if (object.kind === 'body') return 'Body';
    return object.planar === false ? 'Curved face' : 'Face';
  }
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
  // What the panel's message line shows for `state` (messages.js routes the editor's error by it, from the state, not the page).
  function panelMessage(state) {
    if (!session) return '';
    const kind = session.kind, t = session.texts;
    // Until every required pick is made the fields say what is missing; after that a refused recipe says why.
    const missing = kind === 'loft' ? session.sections.length < 2 : !session.profile || (kind === 'revolve' ? !session.axis || (t.extent === 'object' && !session.object) : !session.path.length);
    return session.notice || (state.error && isDraft() ? state.error : '') || (!missing ? reason() : '');
  }
  function render(state, { unavailable = false } = {}) {
    el.panel.hidden = !session;
    if (!session) { draw(); return; }
    const kind = session.kind;
    const locked = !isDraft() || state.pending || unavailable;
    el.panel.setAttribute('aria-label', FORM_LABELS[kind]);
    el.panel.dataset.kind = kind;
    el.title.textContent = FORM_LABELS[kind].toUpperCase();
    const show = (name, on) => { if (rows[name]) rows[name].hidden = !on; };
    const t = session.texts;
    show('sweep-type', kind === 'sweep');
    show('profile', kind !== 'loft');
    show('axis', kind === 'revolve');
    show('path', kind === 'sweep');
    show('extent', kind === 'revolve');
    show('object', kind === 'revolve' && t.extent === 'object');
    show('object-body', kind === 'revolve' && t.extent === 'object');
    if (kind === 'revolve') { el.objectBody.checked = session.object?.kind === 'body'; el.objectBody.disabled = locked || !(session.object?.kind === 'body' || session.object?.kind === 'face'); }
    show('direction', kind === 'revolve' && t.extent === 'angle');
    show('angle', kind === 'revolve' && t.extent !== 'full');
    show('angle2', kind === 'revolve' && t.extent === 'angle' && t.direction === 'two');
    show('distance', kind === 'sweep');
    show('taper', kind === 'sweep');
    show('orientation', kind === 'sweep');
    show('sections', kind === 'loft');
    show('closed', kind === 'loft');
    el.angleLabel.textContent = t.extent === 'object' ? 'Direction (±)' : t.direction === 'symmetric' ? 'Angle (each side)' : 'Angle';
    if (kind !== 'loft') chip(el.profile, el.profileClear, profileLabel(), 'profile', locked);
    if (kind === 'revolve') { chip(el.axis, el.axisClear, session.axis ? session.axisLabel : 'Select', 'axis', locked); chip(el.object, el.objectClear, objectLabel(), 'object', locked); }
    if (kind === 'sweep') chip(el.path, el.pathClear, session.path.length ? `${session.path.length} ${session.path.length === 1 ? 'curve' : 'curves'}` : 'Select', 'path', locked);
    if (kind === 'loft') {
      chip(el.sectionsPick, el.sectionsClear, session.sections.length ? `${session.sections.length} selected` : 'Select', 'sections', locked);
      const signature = JSON.stringify([session.sections.map((section) => [section.label, section.value]), locked]);
      if (el.sections.dataset.signature !== signature) {
        el.sections.dataset.signature = signature;
        el.sections.replaceChildren(...session.sections.map((section, index) => {
          const item = document.createElement('li');
          item.dataset.section = String(index);
          const text = document.createElement('span');
          text.textContent = section.label;
          const button = (label, aria, action, disabled) => {
            const b = document.createElement('button');
            b.type = 'button'; b.textContent = label; b.setAttribute('aria-label', `${aria} profile ${index + 1}`); b.title = `${aria} this profile`;
            b.disabled = locked || disabled;
            b.addEventListener('click', () => { if (busy()) return; action(); afterChange(); });
            return b;
          };
          const move = (to) => () => { const [entry] = session.sections.splice(index, 1); session.sections.splice(to, 0, entry); };
          item.append(text,
            button('▲', 'Move up', move(index - 1), index === 0),
            button('▼', 'Move down', move(index + 1), index === session.sections.length - 1),
            button('×', 'Remove', () => session.sections.splice(index, 1), false));
          return item;
        }));
      }
      el.closed.checked = t.closed;
      el.closed.disabled = locked;
    }
    for (const [select, value] of [[el.extent, t.extent], [el.direction, t.direction], [el.orientation, t.orientation], [el.operation, session.operation]]) { if (select.value !== value) select.value = value; select.disabled = locked; }
    el.sweepType.disabled = locked;
    // Join, Cut and Intersect need bodies to act on.
    const hasBodies = (inputMesh()?.bodies.length ?? 0) > 0;
    for (const option of el.operation.options) option.disabled = option.value !== 'new' && !hasBodies;
    for (const [input, key] of [[el.angle, 'angle'], [el.angle2, 'angle2'], [el.distance, 'distance'], [el.taper, 'taper']]) {
      setText(input, t[key]);
      input.readOnly = locked;
      input.setAttribute('aria-invalid', String(!Number.isFinite(number(t[key], key === 'distance' ? '' : 'deg'))));
    }
    showPanelMessage(el.note, panelMessage(state), { command: kind });
    el.info.title = `${PROMPTS[FIELDS[kind][0]]}. Enter: OK · Esc: Cancel`;
    el.ok.disabled = locked || !isValid() || Boolean(state.error) || Boolean(drag);
    el.panel.dataset.formState = JSON.stringify({ field: session.field, texts: t, operation: session.operation, explicit: session.explicitOperation, sections: session.sections.map((section) => section.value), valid: isValid(), reason: reason() });
    draw();
  }
  function attachListeners() {
    const live = () => !busy();
    const arm = (field) => () => { if (!live()) return; session.field = session.field === field ? null : field; session.notice = ''; session.hover = null; changed(); };
    el.profile.addEventListener('click', arm('profile'));
    el.axis.addEventListener('click', arm('axis'));
    el.path.addEventListener('click', arm('path'));
    el.object.addEventListener('click', arm('object'));
    // Whole body: the picked face's body is the object (and unchecking goes back to that face).
    el.objectBody.addEventListener('change', () => {
      if (!session || busy()) return;
      if (el.objectBody.checked && session.object?.kind === 'face') { session.objectFace = session.object; session.object = bodyObject(session.object.body); }
      else if (!el.objectBody.checked && session.object?.kind === 'body') session.object = session.objectFace ?? null;
      afterChange();
    });
    el.sectionsPick.addEventListener('click', arm('sections'));
    const clear = (action) => () => { if (!live()) return; action(); afterChange(); };
    el.profileClear.addEventListener('click', clear(() => { session.profile = null; session.field = 'profile'; }));
    el.axisClear.addEventListener('click', clear(() => { session.axis = null; session.axisLine = null; session.field = 'axis'; }));
    el.pathClear.addEventListener('click', clear(() => { session.path = []; session.field = 'path'; }));
    el.objectClear.addEventListener('click', clear(() => { session.object = null; session.field = 'object'; }));
    el.sectionsClear.addEventListener('click', clear(() => { session.sections = []; session.field = 'sections'; }));
    el.extent.addEventListener('change', () => {
      if (!live()) return;
      const t = session.texts;
      t.extent = el.extent.value;
      if (t.extent !== 'angle') t.direction = 'one';
      if (t.extent === 'angle' && Math.abs(number(t.angle)) >= 360) t.angle = '90';
      // Choosing To Object goes straight to picking it, as Fusion does.
      if (t.extent === 'object' && !session.object) session.field = 'object';
      else if (session.field === 'object') session.field = null;
      afterChange();
    });
    el.direction.addEventListener('change', () => {
      if (!live()) return;
      const t = session.texts;
      t.direction = el.direction.value;
      const angle = number(t.angle);
      if (t.direction !== 'one' && Number.isFinite(angle) && Math.min(t.direction === 'symmetric' ? 180 : 360, Math.abs(angle)) !== angle) t.angle = String(Math.min(t.direction === 'symmetric' ? 180 : 360, Math.abs(angle)));
      if (t.direction === 'two' && number(t.angle) + number(t.angle2) > 360) t.angle2 = String(Math.max(0.1, 360 - number(t.angle)));
      afterChange();
    });
    el.orientation.addEventListener('change', () => { if (live()) { session.texts.orientation = el.orientation.value; afterChange(); } });
    el.closed.addEventListener('change', () => { if (live()) { session.texts.closed = el.closed.checked; afterChange(); } });
    el.operation.addEventListener('change', () => { if (live()) { session.operation = el.operation.value; session.explicitOperation = true; afterChange(); } });
    for (const [input, key] of [[el.angle, 'angle'], [el.angle2, 'angle2'], [el.distance, 'distance'], [el.taper, 'taper']]) {
      input.addEventListener('input', () => { if (live()) { session.texts[key] = input.value; afterChange(); } });
    }
    el.ok.addEventListener('click', () => { void confirm().then(changed); });
    // Cancel is command-lifecycle.js's (cancelAll): it also discards the editor draft.
  }
  return {
    panelMessage,
    get active() { return Boolean(session); },
    get kind() { return session?.kind ?? null; },
    get dragging() { return Boolean(drag); },
    start, editExisting, confirm, cancel, sync, pickAt, pointerMove, pointerLeave, pickPlaneRow, pickConstructionRow, visibleMesh, pickMesh, planePicking,
    faceTint, faceSignature, originHighlight, constructionStatus, edgeLines, render, draw, attachListeners,
    prompt: () => (session?.field ? PROMPTS[session.field] : ''),
    describe: () => {
      if (!session) return '';
      if (isValid()) return describeForm(candidate('x'), formatMm);
      return `${FORM_LABELS[session.kind]} · ${session.field ? PROMPTS[session.field].toLowerCase() : reason()}`;
    },
    dataset: () => (session ? { draft: candidate(), field: session.field, hover: session.hover ? Object.keys(session.hover)[0] : '' } : null),
  };
}
