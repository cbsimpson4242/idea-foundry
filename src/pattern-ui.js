// src/pattern-ui.js — Fusion-style solid-body pattern command (Rectangular / Circular / Path on Path).
// Owned entirely by the frontend; do NOT edit backend modules through this file.
import { showPanelMessage } from './messages.js';
import { isPattern, validatePattern, patternKeys, patternEqual, transformPatternPoint, asLineReference } from './pattern.js';
import { createPatternHandles } from './pattern-handles.js';
import { expressionRecorder, readField } from './expression-field.js';
import { curveOf } from './sketch-model.js';
import { curveSamples } from './sketch-geometry.js';
import { planePoint } from './frames.js';
import { resolveFeatures } from './document.js';
import { displayName, featuresBefore, geometryFeatures, timelinePositionOf } from './timeline-view.js';
import { originPatternReference, edgePatternReference } from './pattern-references.js';
import { AXIS_PROMPT, DIRECTION_PROMPT, axisCandidateLabel, axisSegment, constructionSegment, patternAxisReference, pickAxisCandidate } from './axis-pick.js';
import { NEW_PATTERN_BOOLEANS, combinesBooleans } from './pattern-speedup.js';
import { assemblyOf, componentRows, ownerOf, ROOT } from './component-model.js';
import { componentPatternMetadata, componentPatternSources, componentPatternSummary } from './component-pattern.js';

const $ = id => document.getElementById(id);

// ── Defaults ───────────────────────────────────────────────────────────────────
const DEF_COUNT = 3, DEF_SPACING = 20, DEF_ANGLE = 360, DEF_CIRC_COUNT = 6;
const AXIS_FIELDS = ['axis', 'dir1-ref', 'dir2-ref'];
const PATH_PROMPT = 'Select a path: straight or circular edges, or sketch curves';
const flat = (points) => points.flat();
function defaultDir(origin = 'X') {
  return { reference: originPatternReference(origin), refLabel: `${origin} Axis`, count: DEF_COUNT, spacing: DEF_SPACING, mode: 'spacing', distribution: 'one-direction' };
}

// ── Label helpers ──────────────────────────────────────────────────────────────
export function labelForPatternRef(ref) {
  if (!ref) return 'Select';
  if (ref.kind === 'face-axis') return 'Face axis';
  if (ref.kind === 'edge') return 'Body edge';
  if (ref.kind === 'axis') return `${ref.axis.toUpperCase()} Axis`;
  if (ref.kind === 'construction-axis') return 'Construction axis';
  if (ref.origin) return `${ref.origin} Axis`;
  if (ref.body && ref.edge) return 'Body edge';
  if (ref.body && ref.face) return 'Cyl. face';
  if (ref.sketch && ref.entity) return 'Sketch entity';
  if (ref.vector) return 'Custom axis';
  if (ref.construction) return 'Construction axis';
  return 'Reference';
}

// ── Expressions ────────────────────────────────────────────────────────────────
// The number fields take numbers or expressions (expression-field.js). `session.texts` holds what was typed into a field when it is
// an expression, by field id; the feature stores it under the input it drives (parameters.js paths).
function fieldPath(fieldId, s) {
  const dir = /^pattern-dir([12])-(count|spacing)$/.exec(fieldId);
  if (dir) return `directions.${Number(dir[1]) - 1}.${dir[2]}`;
  return { 'pattern-circ-count': 'count', 'pattern-circ-angle': 'angle', 'pattern-path-count': 'count', 'pattern-path-spacing': 'spacing',
    'pattern-path-start': s.pathStartMode === 'offset' ? 'startOffset' : 'startPercent' }[fieldId] ?? null;
}
const FIELD_UNITS = { 'pattern-circ-angle': 'deg', 'pattern-dir1-spacing': 'mm', 'pattern-dir2-spacing': 'mm', 'pattern-path-spacing': 'mm' };
const fieldUnit = (fieldId, s) => (fieldId === 'pattern-path-start' ? (s.pathStartMode === 'offset' ? 'mm' : '') : FIELD_UNITS[fieldId] ?? '');
function textsOfFeature(feature) {
  const texts = {};
  const ids = feature.kind === 'rectangular' ? ['pattern-dir1-count', 'pattern-dir1-spacing', 'pattern-dir2-count', 'pattern-dir2-spacing']
    : feature.kind === 'circular' ? ['pattern-circ-count', 'pattern-circ-angle'] : ['pattern-path-count', 'pattern-path-spacing', 'pattern-path-start'];
  const s = { pathStartMode: feature.startOffset !== undefined ? 'offset' : 'percent' };
  for (const id of ids) { const text = feature.expressions?.[fieldPath(id, s)]; if (text) texts[id] = text; }
  return texts;
}
// Reads a typed field: remembers an expression, returns its value (NaN while empty or invalid).
function typedValue(s, fieldId, text) {
  const read = readField(text, fieldUnit(fieldId, s));
  s.texts ??= {};
  if (read.expression) s.texts[fieldId] = read.expression; else delete s.texts[fieldId];
  return read.value;
}

// ── Build feature from session ─────────────────────────────────────────────────
function buildFeature(id, s) {
  const r = expressionRecorder();
  for (const [fieldId, text] of Object.entries(s.texts ?? {})) { const path = fieldPath(fieldId, s); if (path) r.note(path, text); }
  return r.attach(buildPlainFeature(id, s));
}
// The step the panel commits for session `s` (exported for tests: tests/pattern-speedup.test.js).
export function patternFromSession(id, s) { return buildPlainFeature(id, s); }
function buildPlainFeature(id, s) {
  const f = { id, type: 'pattern', kind: s.kind, objectType: s.objectType, objects: [...s.objects], compute: 'identical', suppressed: [...s.suppressed] };
  // Features: all the instances that change a body in one Boolean (pattern.js `booleans`), unless the step applies them one by one.
  // Stored only where Combined applies (`s.combines`, createPatternUI syncBooleans), so a pattern that cannot combine keeps its version.
  if (s.objectType === 'features' && s.booleans === 'combined' && s.combines === true) f.booleans = 'combined';
  // Components: the bodies the picked components own at the step (component-pattern.js), what the engine places again.
  if (s.objectType === 'components') f.bodies = [...(s.bodies ?? [])];
  if (s.kind === 'rectangular') {
    const dirs = s.useDir2 ? s.directions : [s.directions[0]];
    f.directions = dirs.map(d => {
      const o = { reference: d.reference, count: d.count, spacing: d.spacing, distribution: d.distribution };
      if (d.mode !== 'spacing') o.mode = d.mode;
      if (d.distribution !== 'one-direction') o.distribution = d.distribution;
      return o;
    });
    // Top-level distribution mirrors dir1 as fallback (parent extends per-direction override)
    const topDist = s.directions[0].distribution;
    if (topDist !== 'one-direction') f.distribution = topDist;
  } else if (s.kind === 'circular') {
    f.axis = s.axis; f.count = s.count; f.angle = s.angle;
    if (s.distribution !== 'one-direction') f.distribution = s.distribution;
  } else {
    f.path = [...s.pathRefs]; f.count = s.pathCount; f.spacing = s.pathSpacing;
    if (s.pathMode !== 'spacing') f.mode = s.pathMode;
    if (s.pathStart !== 0) f[s.pathStartMode === 'offset' ? 'startOffset' : 'startPercent'] = s.pathStart;
    if (s.pathReverse) f.reverse = true;
    if (s.pathOrientation !== 'identical') f.orientation = s.pathOrientation;
    if (s.pathDistribution !== 'one-direction') f.distribution = s.pathDistribution;
  }
  return f;
}

function isValidSession(s) {
  if (!s) return false;
  try { validatePattern(buildFeature('x', s)); return true; } catch { return false; }
}

// ── Suppress overlay (per-instance checkboxes projected onto canvas) ───────────
function updateSuppressOverlay(host, viewport, container, session, mesh, draftId, afterChange) {
  if (!host) return;
  if (!session || !mesh) { host.replaceChildren(); host.setAttribute('hidden',''); return; }
  const patternData = mesh.patterns?.find(p => p.id === draftId);
  const instances = patternData?.instances?.filter(i => !i.seed) ?? [];
  if (!instances.length) { host.replaceChildren(); host.setAttribute('hidden',''); return; }
  host.removeAttribute('hidden');
  host.setAttribute('viewBox', `0 0 ${container.clientWidth} ${container.clientHeight}`);
  host.replaceChildren();
  const NS = 'http://www.w3.org/2000/svg';
  const el = (tag, attrs) => { const e = document.createElementNS(NS, tag); for (const [k,v] of Object.entries(attrs)) e.setAttribute(k, v); return e; };
  const placed=[];
  for (const inst of instances) {
    const anchor = transformPatternPoint(inst, sourceCentre(session));
    const pt = viewport.project(anchor);
    if (!pt || !pt.visible) continue;
    let x = Math.max(16,Math.min(container.clientWidth-16,Math.round(pt.x))), y = Math.max(30,Math.min(container.clientHeight-70,Math.round(pt.y)));const ax=x,ay=y;for(let n=0;n<100&&placed.some(p=>Math.hypot(p.x-x,p.y-y)<24);n++){x=Math.max(16,Math.min(container.clientWidth-16,ax+(n%5)*26));y=Math.max(30,Math.min(container.clientHeight-70,ay+Math.floor(n/5)*26+26));}placed.push({x,y});if(x!==ax||y!==ay)host.append(el('path',{d:`M${ax},${ay}L${x},${y}`,class:'pattern-leader'}));
    const suppressed = session.suppressed.includes(inst.key);
    const g = el('g', { class: `pattern-inst${suppressed ? ' suppressed' : ''}`, transform: `translate(${x},${y})`, 'aria-label': `Instance ${inst.key}`, role: 'checkbox', 'aria-checked': String(suppressed), tabindex: '0' });
    g.style.cursor = 'pointer';
    g.append(el('circle', { r: 9, class: 'inst-bg' }));
    if (suppressed) g.append(el('path', { d: 'M-4,-4 L4,4 M4,-4 L-4,4', class: 'inst-mark', fill: 'none', stroke: 'currentColor', 'stroke-width': '2', 'stroke-linecap': 'round' }));
    else g.append(el('path', { d: 'M-3,0 L-1,3 L4,-3', class: 'inst-mark', fill: 'none', stroke: 'currentColor', 'stroke-width': '2', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }));
    const key = inst.key;
    const toggle = (ev) => {
      ev.stopPropagation();
      if (!session) return;
      session.suppressed = session.suppressed.includes(key)
        ? session.suppressed.filter(k => k !== key)
        : [...session.suppressed, key];
      afterChange();
    };
    g.addEventListener('click', toggle);
    g.addEventListener('keydown', ev => { if (ev.key === ' ' || ev.key === 'Enter') { ev.preventDefault(); toggle(ev); } });
    host.append(g);
  }
}

function sourceCentre(s) {
 if(s.sourcePoint)return s.sourcePoint;
 const mesh=s.inputMesh,ids=s.objectType==='components'?(s.bodies??[]):s.objects,faces=mesh?.faces?.filter(f=>ids.includes(f.body))??[];
 if(!faces.length)return [0,0,0];return [0,1,2].map(i=>(Math.min(...faces.map(f=>f.bounds.min[i]))+Math.max(...faces.map(f=>f.bounds.max[i])))/2);
}
// ── Exported factory ───────────────────────────────────────────────────────────
export function createPatternUI({ editor, viewport, container, changed, kernel = null }) {
  let session = null;
  const isActive = () => Boolean(session);
  const isDraft = () => editor.state.draft?.type === 'pattern';
  const overlayHost = document.getElementById('pattern-gizmo');
  const handleHost=document.createElementNS('http://www.w3.org/2000/svg','svg');handleHost.id='pattern-handles';container.append(handleHost);
  const handles=createPatternHandles({host:handleHost,viewport,container,change(key,value){if(!session)return;if(session.texts)delete session.texts[key.startsWith('dir')?`pattern-dir${Number(key.slice(3))+1}-spacing`:key==='angle'?'pattern-circ-angle':'pattern-path-spacing'];if(key.startsWith('dir'))session.directions[Number(key.slice(3))].spacing=value;else if(key==='angle')session.angle=Math.max(-360,Math.min(360,value));else session.pathSpacing=Math.max(.01,value);afterChange();}});

  // ── Build/validate ───────────────────────────────────────────────────────────
  // Combined is offered only for a pattern of Cut steps or of Join steps (pattern-speedup.js combinesBooleans). The default also gives
  // way to the kernel's verdict on the shown preview (mesh.patternBooleans: instances that touch, say): a new pattern then stores one
  // Boolean per instance, as the kernel applies them, until its objects change. A choice made in the row (or an existing step's) stays.
  const syncBooleans = () => {
    if (!session) return;
    if (session.fallback && session.fallback.objects !== JSON.stringify(session.objects)) {
      session.fallback = null;
      if (!session.booleansChosen) session.booleans = NEW_PATTERN_BOOLEANS;
    }
    session.combines = session.objectType === 'features' && combinesBooleans(editor.state.features, session.objects);
  };
  const noteBooleans = (state) => {
    const s = session;
    if (!s || s.booleansChosen || s.booleans !== 'combined' || !s.combines || !isDraft() || !state.previewFeature) return;
    const why = state.previewMesh?.patternBooleans?.[state.draft.id];
    if (!why || why === 'combined' || !patternEqual(state.previewFeature, candidate())) return;
    s.booleans = 'per-instance';
    s.fallback = { objects: JSON.stringify(s.objects), reason: why };
    if (isValid()) void editor.preview(candidate());
  };
  const candidate = (id) => { syncBooleans(); return buildFeature(id ?? editor.state.draft?.id, session); };
  const isValid = () => isValidSession(session);
  const visibleMesh=()=>session?(editor.state.previewFeature&&isValid()&&patternEqual(editor.state.previewFeature,candidate())&&!editor.state.error?editor.state.previewMesh:session.inputMesh):editor.state.mesh;
  const afterChange = () => {
    if (!session || !editor.state.draft || editor.state.pending) return;
    try{const f=buildFeature(editor.state.draft.id,session),validCount=n=>Number.isInteger(n)&&n>0&&n<=100;if(f.kind==='rectangular'?f.directions.every(d=>validCount(d.count))&&f.directions.reduce((n,d)=>n*d.count,1)<=100:validCount(f.count)){const keys=patternKeys(f);session.suppressed=session.suppressed.filter(k=>keys.includes(k));}}catch{}
    session.notice='';session.sourcePoint=null;
    if(session.objectType==='components')syncComponents();
    if(session.objectType==='features'){try{const f=resolveFeatures(geometryFeatures(editor.state)).find(f=>session.objects.includes(f.id));if(f&&['box','cylinder'].includes(f.type))session.sourcePoint=planePoint(f.plane,f.u+(f.length??0)/2,f.v+(f.width??0)/2,f.height/2);}catch{}}
    if (isValid()) void editor.preview(candidate());
    else if (editor.discardPreview) editor.discardPreview();
    changed?.();
    changed?.();renderPanel(editor.state, { unavailable: false });
  };

  // ── Components (Object Type = Components; component-pattern.js) ─────────────
  // The picked components' bodies at the step, from the model before it. An existing step keeps the bodies it stored while its
  // components are the ones it had (they may own other bodies later in the timeline); picking others reads them again.
  const assembly = () => assemblyOf(editor.state.metadata);
  const componentName = (id) => assembly().components.find((item) => item.id === id)?.name ?? id;
  function syncComponents() {
    const s = session;
    if (s.storedComponents && s.storedComponents.objects === JSON.stringify(s.objects)) { s.bodies = [...s.storedComponents.bodies]; return; }
    if (s.inputPending || !s.objects.length) { s.bodies = []; return; }
    const ids = (s.inputMesh?.bodies ?? []).map((body) => body.id);
    const rows = new Map(componentRows(assembly(), ids).map((row) => [row.id, row]));
    const kinds = new Map((s.inputMesh?.bodies ?? []).map((body) => [body.id, body.kind]));
    const found = componentPatternSources({ components: s.objects, assembly: assembly(), rows, kinds, patternId: editor.state.draft?.id ?? null });
    if (found.problem) { s.bodies = []; s.notice = found.problem; return; }
    s.bodies = found.bodies;
  }
  // A Browser row or a body on the canvas picks (or, picked again, drops) its component.
  function pickComponent(id) {
    if (!session || session.objectType !== 'components' || session.field !== 'objects' || editor.state.pending) return false;
    if (!id || id === ROOT) { session.notice = 'That body is in no component: Pattern > Components places components. Pattern its bodies instead, or put them in a component.'; changed?.(); renderPanel(editor.state, { unavailable: false }); return true; }
    session.objects = session.objects.includes(id) ? session.objects.filter((other) => other !== id) : [...session.objects, id];
    afterChange();
    return true;
  }
  const pickComponentOfBody = (body) => pickComponent(ownerOf(assembly(), body)?.id ?? ROOT);
  // The bodies shown as picked (the Browser, the canvas): a Components pattern's are its components' bodies; otherwise Objects, as before.
  const selectedBodies = () => (!session ? [] : session.objectType === 'components' ? [...(session.bodies ?? [])] : session.objects);

  // ── Axis and direction references ───────────────────────────────────────────
  // Picks are made on the model before this step (the frozen input mesh), so a face or edge index is the one the kernel resolves.
  const arm = (field) => { session.field = field; session.hover = null; session.featureHover = null; session.notice = ''; changed?.(); renderPanel(editor.state, { unavailable: false }); };
  const inputMesh = () => session?.inputMesh ?? editor.state.mesh;
  const bodyName = (id) => { const i = (inputMesh()?.bodies ?? []).findIndex((b) => b.id === id); return i >= 0 ? `Body${i + 1}` : id; };
  const constructionName = (id) => displayName(editor.state.features, id);
  // ── Feature picks on the canvas (Object Type = Features) ─────────────────────
  // As in Fusion, a click on any face of the model selects the feature that made it: a hole's wall, counterbore or drill point, a
  // cut's wall and floor, a boss's faces. The kernel decides it on exact geometry (kernel.js faceFeature), asked about the model
  // before this step; answers (and the faces of each feature) are kept per input model, so hovering costs one exact replay at most.
  let lookup = { mesh: null, faces: new Map(), features: new Map() };
  const lookupNow = () => { const mesh = inputMesh(); if (lookup.mesh !== mesh) lookup = { mesh, faces: new Map(), features: new Map() }; return lookup; };
  const faceKey = (face) => `${face.body}|${face.index}`;
  const stepsBefore = () => resolveFeatures(featuresBefore(editor.state, editor.state.draftIndex ?? Infinity));
  const featureName = (id) => displayName(editor.state.features, id);
  const ask = (query) => (kernel?.faceFeature ? kernel.faceFeature(stepsBefore(), query) : Promise.reject(new Error('the geometry engine cannot answer')));
  // `{ answer }` once known, else `{ promise }` (a failed question is forgotten, so the next hover asks again).
  function faceLookup(face) {
    const cache = lookupNow(), key = faceKey(face);
    if (!cache.faces.has(key)) {
      const promise = ask({ body: face.body, face: face.index, n: face.faceCount, center: face.center })
        .then((answer) => { if (lookup === cache) { cache.faces.set(key, { answer }); if (answer.feature) cache.features.set(answer.feature, answer.faces); } return answer; })
        .catch((error) => { if (lookup === cache) cache.faces.delete(key); return { reason: 'error', message: error instanceof Error ? error.message : String(error) }; });
      cache.faces.set(key, { promise });
    }
    return cache.faces.get(key);
  }
  // The faces of each selected feature (asked once per feature, e.g. after a timeline pick), as face records of the input model.
  function featureFaces(id) {
    const cache = lookupNow();
    if (!cache.features.has(id)) {
      cache.features.set(id, null);
      void ask({ feature: id }).then((answer) => { if (lookup === cache) { cache.features.set(id, answer.faces ?? []); changed?.(); } }, () => { if (lookup === cache) cache.features.delete(id); });
    }
    const mesh = inputMesh();
    return (cache.features.get(id) ?? []).map((ref) => mesh?.faces?.find((f) => f.body === ref.body && f.index === ref.index)).filter(Boolean);
  }
  // Why a face's feature cannot be an object here, or why the face has no single feature.
  function featureDiagnostic(answer) {
    if (answer.reason === 'error') return `The feature of this face could not be found: ${answer.message}`;
    if (answer.feature) {
      const f = editor.state.features.find((item) => item.id === answer.feature), name = featureName(answer.feature);
      if (f?.type === 'pattern') return `${name} made this face. A pattern cannot be repeated as a feature: select the feature it repeats in the timeline, or pattern the bodies.`;
      if (f?.type === 'move') return `${name} made this face (a copy). A Move is not a modeling operation to pattern: pattern the bodies instead.`;
      return `${name} made this face, but it cannot be patterned here. Select the intended feature in the timeline.`;
    }
    if (answer.reason === 'several') return `This face was made by more than one feature (${answer.features.map(featureName).join(', ')}). Select the intended feature in the timeline.`;
    if (answer.reason === 'stale') return 'The model changed under the pointer. Click the face again.';
    return 'No single feature made this face. Select the intended feature in the timeline.';
  }
  // Fusion's Features pick: the clicked face's feature is added (or, picked again, removed).
  async function pickFeatureFace(face) {
    const owned = session, entry = faceLookup(face);
    let answer = entry.answer;
    if (!answer) { session.finding = true; changed?.(); answer = await entry.promise; if (session !== owned) return; session.finding = false; }
    if (session.field !== 'objects' || session.objectType !== 'features') { changed?.(); return; }
    const index = answer.feature ? editor.state.features.findIndex((f) => f.id === answer.feature) : -1;
    if (index >= 0 && canPickFeature(index)) { pickFeature(index); return; }
    session.notice = featureDiagnostic(answer);
    changed?.(); renderPanel(editor.state, { unavailable: false });
  }
  // Hover in Objects with Object Type = Features: the face under the pointer and, once known, its feature (whose faces are tinted).
  function featureHoverAt(event) {
    const face = viewport.pickInputFace(event.clientX, event.clientY);
    const key = face ? faceKey(face) : null;
    if (key === (session.featureHover?.key ?? null)) return false;
    if (!face) { session.featureHover = null; return true; }
    const hover = { key, face, answer: null }, entry = faceLookup(face);
    session.featureHover = hover;
    if (entry.answer) hover.answer = entry.answer;
    else void entry.promise.then((answer) => { if (session?.featureHover === hover) { hover.answer = answer; changed?.(); } });
    return true;
  }
  const featurePicking = () => Boolean(session) && session.field === 'objects' && session.objectType === 'features';
  const axisCandidateAt = (event) => pickAxisCandidate(viewport, inputMesh(), event, { pickFace: (x, y) => viewport.pickInputFace(x, y) ?? null });
  function applyAxisCandidate(candidate, field) {
    if (field !== 'axis' && ['face', 'circle'].includes(candidate.source)) { session.notice = `A direction must be straight. ${DIRECTION_PROMPT}.`; session.hover = null; changed?.(); return; }
    const reference = patternAxisReference(candidate.ref, candidate.hover, { named: true }), label = axisCandidateLabel(candidate, { bodyName, constructionName });
    if (field === 'axis') { session.axis = reference; session.axisLabel = label; }
    else { const n = field === 'dir1-ref' ? 0 : 1; session.directions[n].reference = reference; session.directions[n].refLabel = label; }
    session.hover = null;
    afterChange();
  }
  // The chip label of a stored reference, named as the Browser names bodies and the timeline names features.
  function refLabel(stored, fallback) {
    if (!stored) return 'Select';
    const ref = asLineReference(stored), mesh = inputMesh();
    if (ref.kind === 'face-axis') { const face = mesh?.faces?.find((f) => f.body === ref.body && f.index === ref.face); return axisCandidateLabel({ ref, source: 'face', hover: { face } }, { bodyName }); }
    if (ref.kind === 'edge') { const edge = (mesh?.selectionEdges?.length ? mesh.selectionEdges : mesh?.edges ?? []).find((e) => e.body === ref.body && e.index === ref.edge); return edge ? axisCandidateLabel({ ref, source: edge.circle ? 'circle' : 'line', hover: { edge } }, { bodyName }) : `Edge · ${bodyName(ref.body)}`; }
    if (ref.kind === 'axis') return `${ref.axis.toUpperCase()} axis`;
    // The chip says what kind of reference it is; the axis's own name is in the chip's tooltip.
    if (ref.kind === 'construction-axis' || ref.construction) return 'Construction axis';
    if (ref.origin) return `${ref.origin} axis`;
    if (ref.sketch) { const entity = editor.state.features.find((f) => f.id === ref.sketch)?.entities?.find((e) => e.id === ref.entity); return `Sketch ${entity?.kind ?? 'curve'} · ${constructionName(ref.sketch)}`; }
    if (ref.body && ref.edge) return `Body edge · ${bodyName(ref.body)}`;
    if (ref.body && ref.face) return `Cylindrical face · ${bodyName(ref.body)}`;
    return fallback ?? labelForPatternRef(ref);
  }
  // The reference field whose emptiness is all that keeps the pattern from being valid: { field, prompt } or null.
  function missingReference() {
    if (!session) return null;
    let field = null, prompt = '';
    if (!session.objects.length) { field = 'objects'; prompt = session.objectType === 'components' ? 'Select the components to pattern' : 'Select the bodies or features to pattern'; }
    else if (session.kind === 'circular' && !session.axis) { field = 'axis'; prompt = AXIS_PROMPT; }
    else if (session.kind === 'rectangular') { const n = session.directions.slice(0, session.useDir2 ? 2 : 1).findIndex((d) => !d.reference); if (n >= 0) { field = `dir${n + 1}-ref`; prompt = DIRECTION_PROMPT; } }
    else if (session.kind === 'path' && !session.pathRefs.length) { field = 'path'; prompt = PATH_PROMPT; }
    if (!field) return null;
    // Only when filling that field would make the rest valid (a bad quantity still disables OK and says so).
    const filled = { ...session, objects: session.objects.length ? session.objects : ['probe'], bodies: session.bodies?.length ? session.bodies : ['probe'], axis: session.axis ?? originPatternReference('Z'), directions: session.directions.map((d, i) => ({ ...d, reference: d.reference ?? originPatternReference(i ? 'Y' : 'X') })), pathRefs: session.pathRefs.length ? session.pathRefs : [{ sketch: 'probe', entity: 'probe' }] };
    try { validatePattern(buildFeature('x', filled)); return { field, prompt }; } catch { return null; }
  }
  // Hover in an Axis or Direction field: what a click would pick, highlighted, with the axis it gives drawn as a line.
  function pointerMove(event) {
    if (!session) return false;
    const before = JSON.stringify(session.hover?.candidate?.ref ?? null);
    session.hover = null;
    if (AXIS_FIELDS.includes(session.field) && !editor.state.pending && !event.buttons) {
      const candidate = axisCandidateAt(event);
      if (candidate) session.hover = { candidate, segment: axisSegment(candidate, inputMesh()), label: axisCandidateLabel(candidate, { bodyName, constructionName }) };
    }
    let featureChanged = false;
    if (featurePicking() && !session.inputPending && !editor.state.pending && !event.buttons) featureChanged = featureHoverAt(event);
    else if (session.featureHover) { session.featureHover = null; featureChanged = true; }
    return featureChanged || JSON.stringify(session.hover?.candidate?.ref ?? null) !== before;
  }
  function pointerLeave() { if (!session?.hover && !session?.featureHover) return false; session.hover = null; session.featureHover = null; return true; }
  // The chosen axis line: the preview's own rotation axis (the kernel's exact answer) when the pattern previews, else from the reference.
  function chosenSegments() {
    if (!session) return [];
    const mesh = inputMesh(), segments = [];
    const lineOf = (ref) => {
      if (!ref) return null;
      ref = asLineReference(ref);
      if (ref.kind) return axisSegment({ ref, hover: {} }, mesh);
      if (ref.origin) return axisSegment({ ref: { kind: 'axis', axis: ref.origin.toLowerCase() }, hover: {} }, mesh);
      if (ref.construction) return constructionSegment(ref.construction);
      return null;
    };
    if (session.kind === 'circular') {
      const rotation = visibleMesh()?.patterns?.find((p) => p.id === editor.state.draft?.id)?.instances?.find((i) => !i.seed)?.rotation;
      const exact = rotation && isValid() ? axisSegment({ ref: { kind: 'edge', at: { point: rotation.point, dir: rotation.axis } }, hover: {} }, mesh) : null;
      const line = exact ?? lineOf(session.axis);
      if (line) segments.push(line);
    } else if (session.kind === 'rectangular') {
      for (const d of session.directions.slice(0, session.useDir2 ? 2 : 1)) { const line = asLineReference(d.reference)?.kind ? lineOf(d.reference) : null; if (line) segments.push(line); }
    }
    return segments;
  }
  function edgeLines() {
    if (!session) return { selected: [], hover: [] };
    const hover = [];
    if (session.hover?.candidate?.hover?.edge) hover.push(session.hover.candidate.hover.edge.points);
    if (session.hover?.segment) hover.push(flat(session.hover.segment));
    return { selected: chosenSegments().map(flat), hover };
  }
  const chosenFaces = () => {
    if (!session) return [];
    const refs = session.kind === 'circular' ? [session.axis] : session.kind === 'rectangular' ? session.directions.map((d) => d.reference) : [];
    return refs.map(asLineReference).filter((ref) => ref?.kind === 'face-axis').map((ref) => inputMesh()?.faces?.find((f) => f.body === ref.body && f.index === ref.face)).filter(Boolean);
  };
  // Features mode: the faces of the selected features, and of the feature a click would pick (the face itself while it is asked).
  const objectFaces = () => (session?.objectType === 'features' && !session.inputPending ? session.objects.flatMap(featureFaces) : []);
  const hoverFaces = () => {
    if (session?.hover?.candidate?.hover?.face) return [session.hover.candidate.hover.face];
    const hover = session?.featureHover;
    if (!hover) return [];
    if (hover.answer?.feature) { const faces = featureFaces(hover.answer.feature); return faces.length ? faces : [hover.face]; }
    return [hover.face];
  };
  const faceTint = () => ({ selected: [...chosenFaces(), ...objectFaces()], hover: hoverFaces() });
  const faceSignature = () => JSON.stringify(['pattern', faceTint().selected.map((f) => [f.body, f.index]), hoverFaces().map((f) => [f.body, f.index]), Boolean(session?.inputMesh)]);
  // What the armed field wants (or, while hovering in an axis field, what a click would take).
  function prompt() {
    if (!session) return '';
    if (session.hover) return `${session.field === 'axis' ? 'Axis' : 'Direction'}: ${session.hover.label}`;
    if (session.featureHover) {
      const { answer } = session.featureHover;
      if (!answer) return 'Feature: finding the feature that made this face…';
      if (!answer.feature) return featureDiagnostic(answer);
      const index = editor.state.features.findIndex((f) => f.id === answer.feature);
      if (!canPickFeature(index)) return featureDiagnostic(answer);
      return `Feature: ${featureName(answer.feature)} (click to ${session.objects.includes(answer.feature) ? 'remove' : 'select'})`;
    }
    if (session.field === 'objects' && session.objectType === 'features') return 'select features: click a face of each, or its step in the timeline';
    if (session.field === 'objects' && session.objectType === 'components') return 'select components: click a body of each, or its Browser row';
    if (session.field === 'axis') return session.axis ? `Axis: ${refLabel(session.axis, session.axisLabel)} (click to replace)` : AXIS_PROMPT.toLowerCase();
    if (session.field?.startsWith('dir')) return DIRECTION_PROMPT.toLowerCase();
    if (session.field === 'path') return PATH_PROMPT.toLowerCase();
    return 'select objects and references';
  }
  // Read-only test hook: the armed field, what a click would pick and the axis lines drawn.
  const dataset = () => (session ? { field: session.field, hover: session.hover ? { ref: session.hover.candidate.ref, label: session.hover.label, segment: session.hover.segment } : null, axisLabel: session.kind === 'circular' ? refLabel(session.axis, session.axisLabel) : null, lines: chosenSegments(),
    objectType: session.objectType, objects: [...session.objects], bodies: [...(session.bodies ?? [])], finding: Boolean(session.finding),
    featureHover: session.featureHover ? { face: session.featureHover.key, feature: session.featureHover.answer?.feature ?? null, reason: session.featureHover.answer?.reason ?? null, faces: hoverFaces().map(faceKey) } : null,
    objectFaces: objectFaces().map(faceKey) } : null);

  // ── Start / edit commands ────────────────────────────────────────────────────
  function start(kind = 'rectangular', selected = []) {
    const state = editor.state;
    const sel = selected.length ? [...selected] : [];
    session = {
      objectType: 'bodies', objects: sel, kind,
      field: sel.length ? (kind === 'rectangular' ? 'dir1-ref' : kind === 'circular' ? 'axis' : 'path') : 'objects',
      directions: [defaultDir('X'), defaultDir('Y')], useDir2: false,
      axis: originPatternReference('Z'), axisLabel: 'Z Axis', count: DEF_CIRC_COUNT, angle: DEF_ANGLE, distribution: 'one-direction',
      pathRefs: [], pathLabels: [], pathCount: DEF_COUNT, pathSpacing: DEF_SPACING,
      pathMode: 'spacing', pathStart: 0, pathStartMode:'percent', pathReverse: false, pathOrientation: 'identical', pathDistribution: 'one-direction',
      suppressed: [], inputMesh: state.mesh,
      // A new Features pattern combines its Booleans (the same solid, built faster); the Booleans row can still choose one per
      // instance. A combined step is saved as file version 15. Existing steps keep their own choice (editExisting).
      booleans: NEW_PATTERN_BOOLEANS,
    };
    // Seed a minimal valid draft so the editor has a draft id
    const seed = { type: 'pattern', kind, objectType: 'bodies', objects: sel, compute: 'identical', suppressed: [],
      ...(kind === 'rectangular' ? { directions: [{ reference: originPatternReference('X'), count: DEF_COUNT, spacing: DEF_SPACING }] }
        : kind === 'circular' ? { axis: originPatternReference('Z'), count: DEF_CIRC_COUNT, angle: DEF_ANGLE }
        : { path: [], count: DEF_COUNT, spacing: DEF_SPACING }) };
    if (!editor.begin(seed)) { session = null; return false; }
    if (isValid()) void editor.preview(candidate());
    return true;
  }

  function editExisting(index) {
    const state = editor.state;
    const feature = state.features[index];
    if (!feature || !isPattern(feature)) return false;
    session = {
      objectType: feature.objectType, objects: [...feature.objects], kind: feature.kind,
      field: 'objects',
      // Components: the step as it was (its components are kept or removed against it) and the bodies it stored.
      ...(feature.objectType === 'components' ? { previous: feature, bodies: [...feature.bodies], storedComponents: { objects: JSON.stringify(feature.objects), bodies: [...feature.bodies] } } : {}),
      directions: feature.kind === 'rectangular'
        ? feature.directions.map(d => ({ reference: d.reference, refLabel: labelForPatternRef(d.reference), count: d.count, spacing: d.spacing, mode: d.mode ?? 'spacing', distribution: d.distribution ?? feature.distribution ?? 'one-direction' }))
        : [defaultDir('X'), defaultDir('Y')],
      useDir2: feature.kind === 'rectangular' && feature.directions.length > 1,
      axis: feature.kind === 'circular' ? feature.axis : null,
      axisLabel: feature.kind === 'circular' ? labelForPatternRef(feature.axis) : 'Select',
      count: feature.kind !== 'rectangular' ? feature.count : DEF_CIRC_COUNT,
      angle: feature.kind === 'circular' ? feature.angle : DEF_ANGLE,
      distribution: feature.distribution ?? 'one-direction',
      pathRefs: feature.kind === 'path' ? [...feature.path] : [],
      pathLabels: feature.kind === 'path' ? feature.path.map(labelForPatternRef) : [],
      pathCount: feature.kind === 'path' ? feature.count : DEF_COUNT,
      pathSpacing: feature.kind === 'path' ? feature.spacing : DEF_SPACING,
      pathMode: feature.kind === 'path' ? (feature.mode ?? 'spacing') : 'spacing',
      pathStart: feature.kind === 'path' ? (feature.startPercent ?? feature.startOffset ?? 0) : 0,
      pathStartMode:feature.startOffset!==undefined?'offset':'percent',
      pathReverse: feature.kind === 'path' ? (feature.reverse ?? false) : false,
      pathOrientation: feature.kind === 'path' ? (feature.orientation ?? 'identical') : 'identical',
      pathDistribution: feature.kind === 'path' ? (feature.distribution ?? 'one-direction') : 'one-direction',
      suppressed: [...(feature.suppressed ?? [])],
      // An existing step keeps its own choice: changing it renumbers the faces later steps may refer to.
      booleans: feature.booleans ?? 'per-instance', booleansChosen: true,
      texts: textsOfFeature(feature),
      // The model before this step arrives below; until then face indices of the shown model are not the step's input.
      inputMesh: state.mesh, inputPending: true,
    };
    if(session.directions.length===1)session.directions.push(defaultDir('Y'));
    if (!editor.begin(null, index)) { session = null; return false; }
    const owned=session;void editor.inputMesh().then(mesh=>{if(session!==owned)return;session.inputMesh=mesh;session.inputPending=false;afterChange();});
    void editor.preview(candidate());
    return true;
  }

  // ── Canvas pick routing ──────────────────────────────────────────────────────
  // Returns true if pick was consumed; called from main.js canvas pointerdown.
  function pickAt(event) {
    if (!session || editor.state.pending) return false;
    const { field } = session;

    if (field === 'objects') {
      const id = viewport.pickBody(event.clientX, event.clientY);
      if (session.objectType === 'features') {
        const face = session.inputPending ? null : viewport.pickInputFace(event.clientX, event.clientY);
        if (!face) return session.inputPending;
        void pickFeatureFace(face);
        return true;
      }
      if (session.objectType === 'components') return id ? pickComponentOfBody(id) : false;
      if (!id) return false;
      const already = session.objects.includes(id);
      session.objects = already ? session.objects.filter(o => o !== id) : [...session.objects, id];
      afterChange(); return true;
    }
    // Axis and Direction fields take what the shared axis picker finds under the pointer (axis-pick.js); the field stays armed, so
    // the next click replaces the reference and a click on a body never falls through to Objects.
    if (AXIS_FIELDS.includes(field)) {
      const candidate = axisCandidateAt(event);
      if (!candidate) return false;
      applyAxisCandidate(candidate, field);
      return true;
    }
    if (field === 'path') {
      const edge = viewport.pickEdge(event.clientX, event.clientY, 8);
      if (edge) {
        session.pathRefs = [...session.pathRefs, edgePatternReference(edge)];
        session.pathLabels = [...session.pathLabels, 'Body edge'];
        afterChange(); return true;
      }
      return false;
    }
    return false;
  }

  // A construction axis (on the canvas or its Browser row) as the circular axis or a rectangular direction.
  function pickConstructionAxis(id, field = session?.field) {
    if (!session || editor.state.pending || !['axis','dir1-ref','dir2-ref'].includes(field)) return false;
    const reference = { construction: id };
    if (field === 'axis') { session.axis = reference; session.axisLabel = 'Construction axis'; }
    else { const n = field === 'dir1-ref' ? 0 : 1; session.directions[n].reference = reference; session.directions[n].refLabel = 'Construction axis'; }
    session.hover = null;
    afterChange();
    return true;
  }
  const pickConstructionRow = (id, type) => type === 'axis' && pickConstructionAxis(id);
  // Called when user picks an origin axis from the X/Y/Z quick-buttons in panel.
  function pickOriginAxis(axis, field) {
    if (!session || editor.state.pending) return;
    if (field === 'dir1-ref') { session.directions[0].reference = originPatternReference(axis); session.directions[0].refLabel = `${axis} Axis`; }
    else if (field === 'dir2-ref') { session.directions[1].reference = originPatternReference(axis); session.directions[1].refLabel = `${axis} Axis`; }
    else if (field === 'axis') { session.axis = originPatternReference(axis); session.axisLabel = `${axis} Axis`; }
    afterChange();
  }

  // ── Cancel / confirm ─────────────────────────────────────────────────────────
  function cancel() {
    if (!session) return;
    handles.end();session = null;
    editor.cancel();handleHost.replaceChildren();handleHost.setAttribute('hidden','');
    if (overlayHost) { overlayHost.replaceChildren(); overlayHost.setAttribute('hidden',''); }
  }
  async function confirm() {
    if (!session || !editor.state.draft || editor.state.pending) return false;
    if (!isValid()) {
      // OK without an axis (or direction, or path) says what to select and arms that field, as Fusion does.
      const missing = missingReference();
      if (missing) { session.field = missing.field; session.notice = missing.prompt; changed?.(); renderPanel(editor.state, { unavailable: false }); }
      return false;
    }
    const feature = candidate();
    // A Components pattern commits the components of its instances with the step, as one Undo step (component-pattern.js).
    let options;
    if (feature.objectType === 'components') {
      try { options = { metadata: componentPatternMetadata(editor.state.metadata, feature, session.previous ?? null) }; }
      catch (error) { session.notice = `The components of the pattern could not be made: ${error instanceof Error ? error.message : String(error)}`; changed?.(); renderPanel(editor.state, { unavailable: false }); return false; }
    }
    const applied = await editor.apply(feature, options);
    if (applied) { handles.end();session = null;handleHost.replaceChildren();handleHost.setAttribute('hidden',''); if (overlayHost) { overlayHost.replaceChildren(); overlayHost.setAttribute('hidden',''); } }
    return Boolean(applied);
  }

  // ── Keyboard ─────────────────────────────────────────────────────────────────
  // True for the keys Pattern uses (Esc, Enter, a checkbox's Space). Any other key is left to keyboard-shortcuts.js, which lets through only
  // the view keys and the radial menu key, so no other command starts while Pattern is open.
  function key(event) {
    if (!session) return false;
    if (event.key === 'Escape') { event.preventDefault(); cancel(); return true; }
    if(event.target.closest?.('[role=checkbox]')&&['Enter',' '].includes(event.key))return true;
    if (event.key === 'Enter' && editor.state.draft && !editor.state.pending) { event.preventDefault(); void confirm(); return true; }
    return event.key === 'Enter';
  }

  // ── Panel rendering ──────────────────────────────────────────────────────────
  // A number field shows its expression when it has one.
  function setVal(id, v, locked) { const e = $(id); if (!e) return; const shown = session?.texts?.[id] ?? v; if (document.activeElement !== e) e.value = shown; e.disabled = locked; }
  function setChk(id, v, locked) { const e = $(id); if (!e) return; e.checked = v; e.disabled = locked; }
  function setTxt(id, v, locked) { const e = $(id); if (!e) return; e.textContent = v; e.disabled = locked; }
  function setAP(id, v, locked) { const e = $(id); if (!e) return; e.setAttribute('aria-pressed', String(v)); e.disabled = locked; }
  function setDA(id, v) { const e = $(id); if (!e) return; e.dataset.active = String(v); }

  // What the panel's message line shows for `state` (messages.js routes the editor's error by it, from the state, not the page).
  function panelMessage(state) {
    if (!session) return '';
    const pattering = isDraft();
    const missing = missingReference();
    let err = state.error && pattering ? state.error : session.notice ?? '';
    if (!err && missing) err = missing.prompt;
    if (!err && !isValid()) { try { validatePattern(candidate()); } catch (e) { err = e.message; } }
    return err;
  }
  function renderPanel(state, { unavailable }) {
    const panelEl = $('pattern-panel');
    if (!panelEl) return;
    const pattering = Boolean(session) && isDraft();
    panelEl.hidden = !session;
    if (!session) { handles.draw([]);updateSuppressOverlay(overlayHost, viewport, container, null, null, null); return; }
    noteBooleans(state);
    syncBooleans();
    const s = session;
    const locked = !pattering || state.pending || unavailable;

    // Title & kind
    $('pattern-title').textContent = s.kind === 'circular' ? 'CIRCULAR PATTERN' : s.kind === 'path' ? 'PATTERN ON PATH' : 'RECTANGULAR PATTERN';
    panelEl.dataset.kind = s.kind;
    document.querySelectorAll('[data-pattern-kind]').forEach(b => { b.setAttribute('aria-pressed', String(b.dataset.patternKind === s.kind)); b.disabled = locked || state.draftIndex!==null; });

    // Object type
    setVal('pattern-object-type', s.objectType, locked);
    setVal('pattern-booleans', s.combines ? s.booleans : 'per-instance', locked);
    const booleansRow = $('pattern-booleans')?.closest('.panel-row'); if (booleansRow) booleansRow.hidden = s.objectType !== 'features';
    const combinedOption = $('pattern-booleans')?.querySelector('option[value="combined"]');
    if (combinedOption) {
      combinedOption.disabled = !s.combines;
      combinedOption.title = !s.combines ? 'Combined applies only to a pattern of Cut steps or of Join steps.' : s.fallback && s.booleans !== 'combined' ? `Combined does not apply here (${s.fallback.reason}), so the instances are applied one by one.` : '';
    }

    // Objects field
    const objLabel = s.objects.length ? `${s.objects.length} selected` : 'Select';
    setTxt('pattern-objects', objLabel, locked);
    setDA('pattern-objects', s.field === 'objects');
    setAP('pattern-objects', s.field === 'objects', locked);
    const objClear = $('pattern-objects-clear'); if (objClear) { objClear.hidden = !s.objects.length; objClear.disabled = locked; }

    let chips=$('pattern-object-chips');if(!chips){chips=document.createElement('div');chips.id='pattern-object-chips';chips.className='pattern-suppress-list';$('pattern-objects').closest('.panel-row').after(chips);}
 const chipName=id=>s.objectType==='features'?featureName(id):s.objectType==='components'?componentName(id):bodyName(id);const chipSig=JSON.stringify([s.objectType,s.objects.map(chipName)]);if(chips.dataset.sig!==chipSig){chips.dataset.sig=chipSig;chips.replaceChildren(...s.objects.map(id=>{const b=document.createElement('button');b.type='button';b.textContent=chipName(id)+' ×';b.dataset.object=id;b.setAttribute('aria-label','Remove pattern object '+chipName(id));b.addEventListener('click',()=>{if(!session)return;session.objects=session.objects.filter(v=>v!==id);afterChange();});return b;}));}
 let pathChips=$('pattern-path-chips');if(!pathChips){pathChips=document.createElement('div');pathChips.id='pattern-path-chips';pathChips.className='pattern-suppress-list';$('pattern-path-ref').closest('.panel-row').after(pathChips);}pathChips.hidden=s.kind!=='path';
 const pathSig=JSON.stringify(s.pathRefs);if(pathChips.dataset.sig!==pathSig){pathChips.dataset.sig=pathSig;pathChips.replaceChildren(...s.pathRefs.map((ref,i)=>{const b=document.createElement('button');b.type='button';b.textContent=(i+1)+': '+labelForPatternRef(ref)+' ×';b.setAttribute('aria-label','Remove path segment '+(i+1));b.addEventListener('click',()=>{if(!session)return;session.pathRefs.splice(i,1);afterChange();});return b;}));}
    // Kind-specific rows — show/hide via CSS data-kind selector
    // Rectangular
    if (s.kind === 'rectangular') {
      renderDirRows(1, s.directions[0], s.field, locked);
      setAP('pattern-use-dir2', s.useDir2, locked);
      const dir2rows = $('pattern-dir2-rows'); if (dir2rows) dir2rows.hidden = !s.useDir2;
      if (s.useDir2) renderDirRows(2, s.directions[1], s.field, locked);
    }
    // Circular
    if (s.kind === 'circular') {
      setTxt('pattern-axis-ref', refLabel(s.axis, s.axisLabel), locked); $('pattern-axis-ref')?.setAttribute('title', s.axis ? `Axis: ${s.axis.construction ? constructionName(s.axis.construction) : refLabel(s.axis, s.axisLabel)}` : AXIS_PROMPT); setDA('pattern-axis-ref', s.field === 'axis'); setAP('pattern-axis-ref', s.field === 'axis', locked);
      const axisClear = $('pattern-axis-clear'); if (axisClear) { axisClear.hidden = !s.axis; axisClear.disabled = locked; }
      setVal('pattern-circ-count', s.count, locked);
      setVal('pattern-circ-angle', s.angle, locked);setVal('pattern-circ-sweep',Math.abs(s.angle)===360?'full':'partial',locked);
      setVal('pattern-circ-dist', s.distribution, locked);
    }
    // Path
    if (s.kind === 'path') {
      const pathLabel = s.pathRefs.length ? `${s.pathRefs.length} seg.` : 'Select edges';
      setTxt('pattern-path-ref', pathLabel, locked); setDA('pattern-path-ref', s.field === 'path'); setAP('pattern-path-ref', s.field === 'path', locked);
      const pathClear = $('pattern-path-clear'); if (pathClear) { pathClear.hidden = !s.pathRefs.length; pathClear.disabled = locked; }
      setVal('pattern-path-count', s.pathCount, locked);
      setVal('pattern-path-spacing', s.pathSpacing, locked);
      setVal('pattern-path-mode', s.pathMode, locked);
      setVal('pattern-path-start', s.pathStart, locked);{ const start = $('pattern-path-start'); if (start) start.dataset.unit = s.pathStartMode === 'offset' ? 'mm' : ''; }setVal('pattern-path-start-mode',s.pathStartMode,locked);
      setVal('pattern-path-orientation', s.pathOrientation, locked);
      setAP('pattern-path-reverse', s.pathReverse, locked);
      setVal('pattern-path-dist', s.pathDistribution, locked);
    }

    // Suppression list in panel
    const mesh = visibleMesh();
    const draftId = state.draft?.id;
    const patData = mesh?.patterns?.find(p => p.id === draftId);
    const nonseed = (patData?.instances ?? []).filter(i => !i.seed);
    const supSec = $('pattern-suppress-section'); if (supSec) supSec.hidden = !nonseed.length;
    const supList = $('pattern-suppress-list');
    if (supList && nonseed.length) {
      const sig = JSON.stringify(nonseed.map(i => [i.key, s.suppressed.includes(i.key)]));
      if (supList.dataset.sig !== sig) {
        supList.dataset.sig = sig;
        supList.replaceChildren(...nonseed.map(inst => {
          const lbl = document.createElement('label'); lbl.className = 'suppress-item';
          const cb = document.createElement('input'); cb.type = 'checkbox'; cb.checked = !s.suppressed.includes(inst.key);
          cb.setAttribute('aria-label', `Include instance ${inst.key}`); cb.disabled = locked;
          cb.addEventListener('change', () => {
            if (!session || locked) return;
            const key = inst.key;
            session.suppressed = cb.checked ? session.suppressed.filter(k => k !== key) : [...session.suppressed, key];
            afterChange();
          });
          const sp = document.createElement('span'); sp.textContent = `${inst.key}`; lbl.append(cb, sp); return lbl;
        }));
      }
    }

    // Symmetric note
    const hasSym = (s.kind === 'rectangular' && s.directions.some(d => d.distribution === 'symmetric'))
               || (s.kind==='circular' && s.distribution==='symmetric') || (s.kind==='path' && s.pathDistribution==='symmetric');
    const symNote = $('pattern-sym-note'); if (symNote) { symNote.hidden = !hasSym; }
    // Components: what the step makes (instances that follow the definition, not copies).
    const componentNote = $('pattern-component-note');
    if (componentNote) {
      let text = '';
      if (s.objectType === 'components' && s.objects.length && s.bodies?.length) { try { text = componentPatternSummary(candidate(), componentName); } catch { text = ''; } }
      componentNote.textContent = text; componentNote.hidden = !text;
    }

    // Error note
    const missing = missingReference();
    const noteEl = $('pattern-note'); if (noteEl) showPanelMessage(noteEl, panelMessage(state), { command: 'pattern' });
    // OK stays available when only a reference is missing: pressing it says what to select and arms that field.
    $('pattern-ok').disabled = locked || !(isValid() || missing);

    // Canvas overlay
    updateSuppressOverlay(overlayHost, viewport, container, s, mesh, draftId, afterChange);draw();
  }

  function renderDirRows(n, dir, field, locked) {
    const p = `pattern-dir${n}`;
    setTxt(`${p}-ref`, refLabel(dir.reference, dir.refLabel), locked); setDA(`${p}-ref`, field === `dir${n}-ref`); setAP(`${p}-ref`, field === `dir${n}-ref`, locked);
    const clr = $(`${p}-clear`); if (clr) { clr.hidden = !dir.reference; clr.disabled = locked; }
    setVal(`${p}-count`, dir.count, locked);
    setVal(`${p}-spacing`, dir.spacing, locked);
    setVal(`${p}-mode`, dir.mode, locked);
    setVal(`${p}-dist`, dir.distribution, locked);
  }

  // ── Attach listeners (called once after DOM ready) ───────────────────────────
  function attachListeners() {
    // Kind toggle
    document.querySelectorAll('[data-pattern-kind]').forEach(btn => btn.addEventListener('click', () => {
      if (!session || editor.state.pending) return;
      const newKind = btn.dataset.patternKind;
      if (session.kind === newKind) return;
      session.kind = newKind;session.suppressed=[];session.featureHover=null;session.field=session.objects.length?(newKind==='circular'?'axis':newKind==='path'?'path':'dir1-ref'):'objects';
      afterChange();
      changed?.();renderPanel(editor.state, { unavailable: false });
    }));

    // Object type
    // Bodies and features are different objects: changing the type empties Objects and arms it. Features mode asks the engine now
    // what each step made, so the first face under the pointer answers at once.
    const ot = $('pattern-object-type'); if (ot) ot.addEventListener('change', () => { if (!session || editor.state.pending) return; session.objectType = ot.value; session.objects = []; session.bodies = []; session.storedComponents = null; session.field='objects';session.featureHover=null; if (session.objectType === 'features') void ask({ op: 'prepare' }).catch(() => {}); afterChange(); });
    const bo = $('pattern-booleans'); if (bo) bo.addEventListener('change', () => { if (!session || editor.state.pending) return; session.booleans = bo.value; session.booleansChosen = true; afterChange(); });

    // Objects
    const objBtn = $('pattern-objects'); if (objBtn) objBtn.addEventListener('click', () => { if (!session || editor.state.pending) return; arm('objects'); });
    const objClr = $('pattern-objects-clear'); if (objClr) objClr.addEventListener('click', () => { if (!session || editor.state.pending) return; session.objects = []; session.bodies = []; afterChange(); });

    // Dir rows
    for (const n of [1, 2]) {
      const p = `pattern-dir${n}`;
      const refBtn = $(p+'-ref'); if (refBtn) refBtn.addEventListener('click', () => { if (!session || editor.state.pending) return; arm(`dir${n}-ref`); });
      const clr = $(p+'-clear'); if (clr) clr.addEventListener('click', () => { if (!session || editor.state.pending) return; session.directions[n-1].reference = null; session.directions[n-1].refLabel = 'Select'; session.field = `dir${n}-ref`; afterChange(); });
      const countI = $(p+'-count'); if (countI) countI.addEventListener('input', () => { if (!session || editor.state.pending) return; session.directions[n-1].count = typedValue(session, p+'-count', countI.value); afterChange(); });
      const spacI = $(p+'-spacing'); if (spacI) spacI.addEventListener('input', () => { if (!session || editor.state.pending) return; session.directions[n-1].spacing = typedValue(session, p+'-spacing', spacI.value); afterChange(); });
      const modeS = $(p+'-mode'); if (modeS) modeS.addEventListener('change', () => { if (!session || editor.state.pending) return; session.directions[n-1].mode = modeS.value; afterChange(); });
      const distS = $(p+'-dist'); if (distS) distS.addEventListener('change', () => { if (!session || editor.state.pending) return; session.directions[n-1].distribution = distS.value; afterChange(); });
    }
    const ud2 = $('pattern-use-dir2'); if (ud2) ud2.addEventListener('click', () => { if (!session || editor.state.pending) return; session.useDir2 = !session.useDir2; afterChange(); });

    $('pattern-circ-sweep')?.addEventListener('change',e=>{if(!session)return;session.angle=e.target.value==='full'?360:Math.abs(session.angle)===360?180:session.angle;afterChange();});
    // Circular
    // A selection field's button arms that field (clicking it again keeps it armed: it never falls back to Objects).
    const axisBtn = $('pattern-axis-ref'); if (axisBtn) axisBtn.addEventListener('click', () => { if (!session || editor.state.pending) return; arm('axis'); });
    const axisClear = $('pattern-axis-clear'); if (axisClear) axisClear.addEventListener('click', () => { if (!session || editor.state.pending) return; session.axis = null; session.axisLabel = 'Select'; session.field = 'axis'; afterChange(); });
    const cc = $('pattern-circ-count'); if (cc) cc.addEventListener('input', () => { if (!session || editor.state.pending) return; session.count = typedValue(session, 'pattern-circ-count', cc.value); afterChange(); });
    const ca = $('pattern-circ-angle'); if (ca) ca.addEventListener('input', () => { if (!session || editor.state.pending) return; session.angle = typedValue(session, 'pattern-circ-angle', ca.value); afterChange(); });
    const cd = $('pattern-circ-dist'); if (cd) cd.addEventListener('change', () => { if (!session || editor.state.pending) return; session.distribution = cd.value; afterChange(); });

    $('pattern-path-start-mode')?.addEventListener('change',e=>{if(!session)return;session.pathStartMode=e.target.value;afterChange();});
    // Path
    const pathBtn = $('pattern-path-ref'); if (pathBtn) pathBtn.addEventListener('click', () => { if (!session || editor.state.pending) return; arm('path'); });
    const pathClr = $('pattern-path-clear'); if (pathClr) pathClr.addEventListener('click', () => { if (!session || editor.state.pending) return; session.pathRefs = []; session.pathLabels = []; session.field = 'path'; afterChange(); });
    const pc = $('pattern-path-count'); if (pc) pc.addEventListener('input', () => { if (!session || editor.state.pending) return; session.pathCount=typedValue(session, 'pattern-path-count', pc.value); afterChange(); });
    const ps = $('pattern-path-spacing'); if (ps) ps.addEventListener('input', () => { if (!session || editor.state.pending) return; session.pathSpacing=typedValue(session, 'pattern-path-spacing', ps.value); afterChange(); });
    const pm = $('pattern-path-mode'); if (pm) pm.addEventListener('change', () => { if (!session || editor.state.pending) return; session.pathMode = pm.value; afterChange(); });
    const pst = $('pattern-path-start'); if (pst) pst.addEventListener('input', () => { if (!session || editor.state.pending) return; session.pathStart=typedValue(session, 'pattern-path-start', pst.value); afterChange(); });
    const po = $('pattern-path-orientation'); if (po) po.addEventListener('change', () => { if (!session || editor.state.pending) return; session.pathOrientation = po.value; afterChange(); });
    const pr = $('pattern-path-reverse'); if (pr) pr.addEventListener('click', () => { if (!session || editor.state.pending) return; session.pathReverse = !session.pathReverse; afterChange(); });
    const pd = $('pattern-path-dist'); if (pd) pd.addEventListener('change', () => { if (!session || editor.state.pending) return; session.pathDistribution = pd.value; afterChange(); });

    // OK / Cancel
    const okBtn = $('pattern-ok'); if (okBtn) okBtn.addEventListener('click', () => void confirm());
    const cancelBtn = $('pattern-cancel'); if (cancelBtn) cancelBtn.addEventListener('click', cancel);

    // Origin axis quick-picks (X/Y/Z buttons embedded in direction rows)
    document.querySelectorAll('[data-origin-axis]').forEach(btn => {
      btn.addEventListener('click', () => {
        if (!session || editor.state.pending) return;
        const axis = btn.dataset.originAxis;
        const dirField = btn.dataset.dirField;
        if (dirField) pickOriginAxis(axis, dirField);
      });
    });
  }

  function canPickFeature(index) {
 const f=editor.state.features[index];const status=editor.state.featureStates?.[index]?.status??'active';return Boolean(session&&session.objectType==='features'&&session.field==='objects'&&f&&status==='active'&&index<(editor.state.draftIndex??timelinePositionOf(editor.state))&&!['pattern','move','plane','sketch'].includes(f.type));
 }
 // A selected Objects feature: its timeline step shows pressed.
 function featurePicked(index){const id=editor.state.features[index]?.id;return Boolean(session&&session.objectType==='features'&&id&&session.objects.includes(id));}
 function pickFeature(index){if(!canPickFeature(index))return;const id=editor.state.features[index].id;session.objects=session.objects.includes(id)?session.objects.filter(v=>v!==id):[...session.objects,id];afterChange();}
 function pickBody(id){if(!id||!session||session.field!=='objects')return;if(session.objectType==='components'){pickComponentOfBody(id);return;}if(session.objectType==='features'){const i=editor.state.features.findIndex(f=>f.id===id);pickFeature(i);return;}session.objects=session.objects.includes(id)?session.objects.filter(v=>v!==id):[...session.objects,id];afterChange();}
 function pickSketch(sketchId,entityId){if(!session)return;const ref={sketch:sketchId,entity:entityId};if(session.field==='path'){session.pathRefs.push(ref);session.pathLabels.push('Sketch entity');}else if(session.field==='axis'){session.axis=ref;session.axisLabel='Sketch entity';}else if(session.field.startsWith('dir')){const n=session.field==='dir1-ref'?0:1;session.directions[n].reference=ref;session.directions[n].refLabel='Sketch entity';}else return;session.hover=null;afterChange();}
 function draw(){
 if(!session||!editor.state.draft){handles.draw([]);return;}
 const mesh=visibleMesh(),inst=mesh?.patterns?.find(p=>p.id===editor.state.draft.id)?.instances??[],seed=sourceCentre(session),items=[];
 if(session.kind==='rectangular')for(let n=0;n<(session.useDir2?2:1);n++){
  const d=session.directions[n],sample=inst.find(i=>i.key===(n===0?'1,0':'0,1'));if(!sample)continue;
  const step=d.mode==='extent'?d.spacing/(d.count-1):d.spacing;if(!step)continue;const dir=sample.translation.map(v=>v/step),factor=d.mode==='extent'?1:d.count-1,point=seed.map((v,i)=>v+dir[i]*d.spacing*factor),vector=viewport.screenVector(point,dir.map(v=>v*factor));items.push({key:'dir'+n,label:'Distance '+(n+1),point,vector,value:d.spacing});
 }else if(session.kind==='circular'){
 const sample=inst.find(i=>!i.seed);if(sample){const rot=sample.rotation,point=transformPatternPoint({rotation:{...rot,degrees:session.angle},translation:[0,0,0]},seed);let other=transformPatternPoint({rotation:{...rot,degrees:session.angle+1},translation:[0,0,0]},seed),a=viewport.project(point),b=viewport.project(other);items.push({key:'angle',label:'Angle',point,value:session.angle,vector:{x:b.x-a.x,y:b.y-a.y}});}
 }else{const sample=inst.filter(i=>!i.seed).at(-1);if(sample){const point=transformPatternPoint(sample,seed),t=sample.tangent??[1,0,0],factor=session.pathMode==='extent'?1:session.pathCount-1;items.push({key:'path',label:'Distance',point,value:session.pathSpacing,vector:viewport.screenVector(point,t.map(v=>v*factor))});}}
 handles.draw(items);updateSuppressOverlay(overlayHost,viewport,container,session,mesh,editor.state.draft.id,afterChange);
 }
  return { panelMessage, get active() { return isActive(); }, get isDraft() { return isDraft(); }, get session() { return session; },
           start, editExisting, visibleMesh, draw, pickSketch, pickBody, pickComponent, selectedBodies, canPickFeature, featurePicked, pickFeature, pickAt, pickOriginAxis, pickConstructionRow, cancel, confirm, key, render: renderPanel, attachListeners,
           pointerMove, pointerLeave, edgeLines, faceTint, faceSignature, dataset, prompt };
}
