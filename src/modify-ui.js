// src/modify-ui.js - the face-level Modify commands (Fusion: Offset Face, Draft, Scale, Split Face, Delete, Remove) in one docked
// panel whose rows follow the command. Pure session rules live in modify-session.js, recipes in face-ops.js, the kernel work in
// face-ops-kernel.js. This module owns the panel, the picking, the Offset Face distance handle and the preview/commit/cancel
// lifecycle, and talks to main.js only through the callbacks it is given (like split-ui.js). Function declarations on purpose.
import { showPanelMessage } from './messages.js';
import { createRemembered } from './remembered.js';
import { fieldNumber } from './expression-field.js';
import { describeFaceOp, isFaceOp } from './face-ops.js';
import {
  MODIFY_COMMANDS, clampedDistance, clearField, collapseReason, faceGroupLines, faceRecords, facesByBody, featureOfSession, fieldLabel, invalidReason, isSolidBody, newModifySession, pickBody, pickFace,
  pickPoint, pickPull, pickTool, planeRefOfFace, pullNameOfFace, samePicture, seedSession, sessionFromFeature, toolOfFace,
} from './modify-session.js';
import { createRoundGizmo } from './round-gizmo.js';
import { frameOf } from './frames.js';
import { displayName } from './timeline-view.js';
import { pickMark, publishedMarks } from './construction-picks.js';
import { focusSoon } from './typed-focus.js';
import { INSTANCE_FACE_EDITS, mapRecords, placedFaceRefusal } from './instance-edit.js';
import { bodyLabel, placementEdits } from './instance-edit-ui.js';

const $ = (id) => document.getElementById(id);
const unit = (v) => { const l = Math.hypot(...v) || 1; return v.map((x) => x / l); };

export function createModifyUI({ editor, viewport, changed, canStart, prepare, kernelReady, formatMm, gizmoHost, sketches = () => [], vertexCandidates = () => [] }) {
  let session = null;
  const lastValues = createRemembered();
  let dragStart = null;
  // Offset Face sessions whose Distance has been made ready to type (render): once per session.
  const readied = new WeakSet();
  const el = {
    panel: $('modify-panel'), title: $('modify-title'), note: $('modify-note'), ok: $('modify-ok'),
    distance: $('modify-distance'), angle: $('modify-angle'), angle2: $('modify-angle2'), sides: $('modify-sides'), flip: $('modify-flip'),
    scaleKind: $('modify-scale-kind'), factor: $('modify-factor'), fx: $('modify-fx'), fy: $('modify-fy'), fz: $('modify-fz'),
    extend: $('modify-extend'), sketch: $('modify-sketch'), origin: $('modify-origin'), toolLabel: $('modify-tool-label'),
    dx: $('modify-dx'), dy: $('modify-dy'), dz: $('modify-dz'), turn: $('modify-turn'), turnAxis: $('modify-turn-axis'), faceGroups: $('modify-face-groups'),
  };
  const fieldButtons = Object.fromEntries(['faces', 'bodies', 'pull', 'tool', 'point'].map((field) => [field, $(`modify-${field}`)]));
  const clearButtons = Object.fromEntries(['faces', 'bodies', 'pull', 'tool', 'point'].map((field) => [field, $(`modify-${field}-clear`)]));
  const isDraft = () => isFaceOp(editor.state.draft) && editor.state.draft.type === session?.type;
  const candidate = (id) => featureOfSession(session, id ?? editor.state.draft?.id);
  const reason = () => invalidReason(session);
  const isValid = () => Boolean(session) && !reason();
  const busy = () => !session || !isDraft() || editor.state.pending || !kernelReady();
  const meshOf = () => session?.inputMesh ?? editor.state.mesh;
  const bodyNameOf = (id) => { const index = meshOf()?.bodies.findIndex((body) => body.id === id) ?? -1; return index < 0 ? id : `Body${index + 1}`; };

  function afterChange() {
    const state = editor.state;
    if (!session || !state.draft || state.pending) return;
    if (isValid()) void editor.preview(candidate());
    else editor.discardPreview();
    changed();
  }

  // ---- Lifecycle ----------------------------------------------------------------------
  function begin(index, next, inputMesh) {
    session = next;
    session.inputMesh = inputMesh ?? session.inputMesh;
    prepare();
    const started = session;
    if (!editor.begin(index === null ? candidate() : null, index)) session = null;
    changed();
    if (!session) return false;
    // A re-edit picks its faces on the model as it was before this step, where the stored references were made.
    if (!inputMesh) {
      void editor.inputMesh().then((mesh) => {
        if (session !== started || !mesh) return;
        started.inputMesh = mesh;
        started.inputRevision++;
        if (started.faces.length && faceRecords(started).length !== started.faces.length) started.notice = 'A selected face no longer matches the model before this step: clear the faces and select them again.';
        changed();
      });
    }
    if (isValid()) void editor.preview(candidate());
    return true;
  }
  // `faces`: selected exact face records; `bodies`: selected body ids. Both only pre-fill the fields.
  // The values last committed (remembered-values.js remembers them, remembered.js): Offset Face's distance, Draft's angle, Scale's factor.
  function rememberedTexts(type) {
    const [name, field, unit, test] = { 'offset-face': ['offset-face.distance', 'distance', 'mm', (v) => v !== 0], draft: ['draft.angle', 'angle', 'deg', (v) => v !== 0], scale: ['scale.factor', 'factor', '', (v) => v > 0] }[type] ?? [];
    if (!name) return {};
    const text = lastValues.get(name, '', (value) => typeof value === 'string' && Number.isFinite(fieldNumber(value, unit)) && test(fieldNumber(value, unit)));
    return text ? { [field]: text } : {};
  }
  // A face picked on a placement of a component (docs/INSTANCES.md, A2): Offset Face and Delete Face take the definition's face, so
  // every placement is changed (instance-edit.js); the face edits whose direction, tool or motion is in world coordinates refuse it.
  // -> { record } or { problem }; any other face is kept.
  function definitionFace(type, face, mesh = meshOf()) {
    const edits = placementEdits(mesh);
    if (!face || !edits.isInstance(face.body)) return { record: face };
    if (!INSTANCE_FACE_EDITS.has(type)) return { problem: placedFaceRefusal(MODIFY_COMMANDS[type].label, bodyLabel(face.body), bodyLabel(edits.definitionOf(face.body))) };
    return edits.face(face);
  }
  // A pull direction or a tool picked on a placement would follow that placement, which a step that changes another body cannot.
  const placedReference = (face, what) => {
    const edits = placementEdits(meshOf());
    return face && edits.isInstance(face.body)
      ? `The ${what} cannot be picked on ${bodyLabel(face.body)}, a placement of ${bodyLabel(edits.definitionOf(face.body))}: pick a plane, or a face of a body that is not a placement (or use Make Independent first).`
      : '';
  };
  function start(type, { faces = [], bodies = [] } = {}) {
    if (!canStart()) return false;
    const mesh = editor.state.mesh;
    const mapped = mapRecords(faces, (face) => definitionFace(type, face, mesh), (face) => `${face.body}|${face.index}`);
    const seeded = seedSession(type, { mesh, faces: mapped.problem ? [] : mapped.records, bodies });
    Object.assign(seeded.texts, rememberedTexts(type));
    const started = begin(null, seeded, mesh);
    if (started && mapped.problem && session) { session.notice = mapped.problem; changed(); }
    return started;
  }
  function editExisting(index) {
    const feature = editor.state.features[index];
    if (!isFaceOp(feature) || !canStart()) return false;
    return begin(index, sessionFromFeature(feature), null);
  }
  async function confirm() {
    if (!session || editor.state.pending || !kernelReady()) return false;
    gizmo?.cancelDrag();
    if (!isValid()) { session.notice = reason(); changed(); return false; }
    if (await editor.apply(candidate())) { session = null; changed(); return true; }
    changed();
    return false;
  }
  function cancel() { gizmo?.cancelDrag(); session = null; }
  function sync(state) { if (session && !(isFaceOp(state.draft) && state.draft.type === session.type)) { gizmo?.cancelDrag(); session = null; } }

  // ---- Picking ------------------------------------------------------------------------
  // What a click in the pull-direction or splitting-tool field would choose: an origin or construction plane, or a face of the
  // frozen model (Draft: flat faces only).
  function planeCandidate(event) {
    const pick = viewport.pickSplitTool(event.clientX, event.clientY);
    if (!pick) return null;
    if (pick.kind === 'origin') return { ref: { origin: pick.name }, label: `${pick.name} plane`, hover: { origin: pick.name } };
    if (pick.kind === 'construction') return { ref: { construction: pick.id }, label: 'Construction plane', hover: { construction: pick.id } };
    return { face: pick.face, hover: { face: pick.face } };
  }
  function pointCandidate(event) {
    // A construction point (drawn over the model) first: the scale point then follows it.
    const mark = pickMark(event.clientX, event.clientY, { kinds: ['point'] });
    const marked = mark && publishedMarks().find((item) => item.id === mark.id);
    if (marked) return { point: marked.point, label: displayName(editor.state.features, mark.id), at: { construction: mark.id }, hover: { construction: mark.id } };
    const found = viewport.pickInspectPoint(vertexCandidates(meshOf()), event.clientX, event.clientY, 10);
    return found ? { point: found.point, label: found.origin ? 'Origin' : 'Vertex', hover: { point: found.point } } : null;
  }
  function pickAt(event) {
    if (busy()) return false;
    const field = session.field;
    if (field === 'faces') {
      const picked = viewport.pickInputFace(event.clientX, event.clientY);
      if (!picked) return false;
      const mapped = definitionFace(session.type, picked);
      if (mapped.problem) { session.notice = mapped.problem; changed(); return true; }
      Object.assign(session, pickFace(session, mapped.record));
    } else if (field === 'bodies') {
      const id = viewport.pickBody(event.clientX, event.clientY);
      if (!id) return false;
      Object.assign(session, pickBody(session, id));
    } else if (field === 'pull' || field === 'tool') {
      const found = planeCandidate(event);
      if (!found) return false;
      const placed = placedReference(found.face, field === 'pull' ? 'pull direction' : session.type === 'replace-face' ? 'target' : 'splitting tool');
      if (placed) { session.notice = placed; changed(); return true; }
      if (field === 'pull') {
        if (found.face && !found.face.plane) { session.notice = 'The pull direction needs a flat face, an origin plane or a construction plane.'; changed(); return true; }
        Object.assign(session, pickPull(session, found.ref ?? planeRefOfFace(found.face), found.label ?? 'Flat face', found.ref ? null : pullNameOfFace(found.face)));
      } else {
        Object.assign(session, pickTool(session, found.ref ? { kind: 'plane', ref: found.ref } : toolOfFace(found.face)));
      }
    } else if (field === 'point') {
      const found = pointCandidate(event);
      if (!found) return false;
      Object.assign(session, pickPoint(session, found.point, found.label, found.at));
    }
    session.hover = null;
    afterChange();
    return true;
  }
  function pointerMove(event) {
    if (!session) return false;
    const navigating = Boolean(event.buttons & ~1);
    let hover = null;
    if (!busy() && !navigating) {
      if (session.field === 'faces') { const face = viewport.pickInputFace(event.clientX, event.clientY); hover = face ? { face } : null; }
      else if (session.field === 'pull' || session.field === 'tool') hover = planeCandidate(event)?.hover ?? null;
      else if (session.field === 'point') hover = pointCandidate(event)?.hover ?? null;
    }
    const key = (value) => JSON.stringify(value?.face ? { body: value.face.body, index: value.face.index } : value);
    if (key(hover) === key(session.hover)) return false;
    session.hover = hover;
    return true;
  }
  function pointerLeave() { if (!session?.hover) return false; session.hover = null; return true; }
  function pickBodyRow(id) {
    if (busy() || !id || !meshOf()?.bodies.some((body) => body.id === id)) return false;
    if (!MODIFY_COMMANDS[session.type].fields.includes('bodies')) return false;
    Object.assign(session, pickBody(session, id), { field: 'bodies' });
    afterChange();
    return true;
  }
  // A Browser construction point row is Scale's point while that field is active.
  function pickConstructionRow(id, type) {
    if (busy() || session.field !== 'point' || type !== 'point') return false;
    const mark = publishedMarks().find((item) => item.id === id && item.kind === 'point');
    if (!mark) return false;
    Object.assign(session, pickPoint(session, mark.point, displayName(editor.state.features, id), { construction: id }));
    afterChange();
    return true;
  }
  function pickPlaneRow(ref) {
    if (busy()) return false;
    const label = ref.origin ? `${ref.origin} plane` : 'Construction plane';
    if (session.type === 'draft') Object.assign(session, pickPull(session, ref, label));
    else if (session.type === 'split-face' || session.type === 'replace-face') Object.assign(session, pickTool(session, { kind: 'plane', ref }), { field: 'tool' });
    else return false;
    session.hover = null;
    afterChange();
    return true;
  }

  // ---- What the canvas shows ------------------------------------------------------------
  function visibleMesh(state) {
    const candidateFeature = isValid() ? candidate(state.draft?.id) : null;
    const previewShown = !state.error && Boolean(candidateFeature) && isFaceOp(state.previewFeature) && samePicture(state.previewFeature, candidateFeature);
    return { mesh: previewShown ? state.previewMesh : session.inputMesh ?? state.mesh, previewShown, candidate: candidateFeature };
  }
  const pickMesh = () => session?.inputMesh ?? null;
  const planePicking = () => Boolean(session) && (session.field === 'pull' || session.field === 'tool');
  // The bodies the step changes, for the instance warning (instance-edit-ui.js): the faces' bodies.
  const editedBodies = () => (session ? [...new Set([session.body, ...session.faces.map((face) => face.body)].filter(Boolean))] : []);
  const targetBodies = () => (session ? (session.bodies.length ? session.bodies : session.body && !session.faces.length ? [session.body] : []) : []);
  function faceTint() {
    if (!session) return { selected: [], hover: null };
    const selected = faceRecords(session);
    const tool = session.tool?.kind === 'face' ? (meshOf()?.faces ?? []).find((face) => face.body === session.tool.body && face.index === session.tool.index) : null;
    const pull = session.pull?.frame || session.pull?.face ? (meshOf()?.faces ?? []).find((face) => face.plane && JSON.stringify(planeRefOfFace(face)) === JSON.stringify(session.pull)) : null;
    return { selected: [...selected, ...(tool ? [tool] : []), ...(pull ? [pull] : [])], hover: session.hover?.face ?? null };
  }
  const faceSignature = () => JSON.stringify(['modify', session?.type, session?.inputRevision, faceTint().selected.map((face) => `${face.body}|${face.index}`), session?.hover?.face ? `${session.hover.face.body}|${session.hover.face.index}` : null]);
  const originHighlight = () => session?.hover?.origin ?? session?.pull?.origin ?? (session?.tool?.kind === 'plane' ? session.tool.ref.origin ?? null : null);
  const constructionStatus = () => ({ hover: session?.hover?.construction ?? null, chosen: session?.pull?.construction ?? (session?.tool?.kind === 'plane' ? session.tool.ref.construction ?? null : null) });
  const roleOf = (id) => (session && targetBodies().includes(id) ? 'target' : '');
  const prompt = () => MODIFY_COMMANDS[session.type].prompt[session.field] ?? '';
  const points = () => (session?.type === 'scale' ? [session.point] : []);
  const hoverPoint = () => session?.hover?.point ?? null;

  // ---- Offset Face distance handle ---------------------------------------------------------
  // On the first face, along its outward normal: flat faces at their exact centre, curved ones at the first triangle of the face.
  function handleFrame() {
    if (session?.type !== 'offset-face') return null;
    const [face] = faceRecords(session);
    if (!face) return null;
    if (face.plane) return { anchor: face.center, dir: frameOf(face.plane).normal };
    const mesh = session.inputMesh;
    const corner = (k) => mesh.triangles[face.start * 3 + k];
    const at = [0, 1, 2].map((axis) => [0, 1, 2].reduce((sum, k) => sum + mesh.vertices[corner(k) * 3 + axis], 0) / 3);
    const n = unit([0, 1, 2].map((axis) => [0, 1, 2].reduce((sum, k) => sum + mesh.normals[corner(k) * 3 + axis], 0)));
    return { anchor: at, dir: n };
  }
  // The distance handle snaps as the other length handles do (drag-snap.js's zoom-adaptive step), not pointer-true as Fillet's.
  const gizmo = gizmoHost ? createRoundGizmo(gizmoHost, viewport, {
    snapping: 'adaptive',
    onStart() {
      if (busy() || session.type !== 'offset-face') return false;
      dragStart = Number(session.texts.distance) || 0;
      // The press keeps the focus where it was (the handle takes no focus), and a focused field is not rewritten: let the
      // Distance go, so it follows the drag.
      if (document.activeElement === el.distance) el.distance.blur();
      viewport.setNavigationEnabled(false);
      return true;
    },
    onChange(_id, value) {
      if (!session || dragStart === null) return;
      // The handle stops just short of where a selected face would collapse (a bore at zero radius, a cone at its apex): it
      // never drags through, and the label shows the value it stopped at.
      const next = clampedDistance(session, Math.round(value * 1e4) / 1e4, Number(gizmoHost?.dataset.snapStep) || 0);
      session.texts.distance = formatMm(next);
      session.notice = '';
      if (isValid()) void editor.preview(candidate()); else editor.discardPreview();
      changed();
    },
    onEnd(_id, { cancelled } = {}) {
      dragStart = null;
      viewport.setNavigationEnabled(true);
      changed();
      // Released: the Distance it set is ready to type over, as at the typed handles of the other commands.
      if (!cancelled && session?.type === 'offset-face') { el.distance.focus({ preventScroll: true }); el.distance.select(); }
    },
  }) : null;
  function renderGizmo(locked) {
    if (!gizmo) return;
    const frame = handleFrame();
    const value = Number(session?.texts.distance);
    gizmo.update({ handles: frame ? [{ id: 'd', anchor: frame.anchor, dir: frame.dir, value: Number.isFinite(value) ? value : 0, label: Number.isFinite(value) ? `${formatMm(value)} mm` : '' }] : [], disabled: locked, kind: 'fillet' });
  }

  // ---- Panel ----------------------------------------------------------------------------
  // The lines of a list element, rebuilt only when they change.
  function listLines(list, lines) {
    if (list.dataset.lines === JSON.stringify(lines)) return;
    list.dataset.lines = JSON.stringify(lines);
    list.replaceChildren(...lines.map((line) => { const item = document.createElement('li'); item.textContent = line; return item; }));
  }
  const setValue = (input, text) => { if (document.activeElement !== input && input.value !== text) input.value = text; };
  // What the panel's message line shows for `state` (messages.js routes the editor's error by it, from the state, not the page).
  function panelMessage(state) {
    if (!session) return '';
    // A distance that would collapse a selected face says why (and, for a hole, how to close it) without asking the kernel.
    return session.notice || collapseReason(session, formatMm) || (state.error && isDraft() ? state.error : '');
  }
  function render(state, { unavailable = false } = {}) {
    el.panel.hidden = !session;
    if (!session) { renderGizmo(true); gizmoHost?.setAttribute('hidden', ''); return; }
    const spec = MODIFY_COMMANDS[session.type];
    const locked = !isDraft() || state.pending || unavailable;
    el.panel.dataset.type = session.type;
    el.title.textContent = spec.title;
    el.toolLabel.textContent = session.type === 'replace-face' ? 'Target' : 'Splitting Tool';
    for (const row of el.panel.querySelectorAll('[data-types]')) {
      const types = row.dataset.types.split(' ');
      let shown = types.includes(session.type);
      if (shown && row.dataset.when === 'two') shown = session.sides === 'two';
      if (shown && row.dataset.when === 'uniform') shown = session.scaleKind === 'uniform';
      if (shown && row.dataset.when === 'non-uniform') shown = session.scaleKind === 'non-uniform';
      if (shown && row.dataset.when === 'face-tool') shown = session.tool?.kind === 'face';
      if (shown && row.dataset.when === 'turn') shown = session.turnAxis !== 'none';
      if (shown && row.dataset.when === 'faces') shown = session.faces.length > 0;
      row.hidden = !shown;
    }
    const names = { bodyName: bodyNameOf, nameOf: (id) => displayName(state.features, id) };
    // Move Face: the picked faces by body, with a count each (faces of several bodies move together).
    if (el.faceGroups) listLines(el.faceGroups, session.type === 'move-face' ? faceGroupLines(facesByBody(session), bodyNameOf) : []);
    for (const [field, button] of Object.entries(fieldButtons)) {
      if (!button) continue;
      button.textContent = fieldLabel(session, field, names);
      button.dataset.active = String(session.field === field);
      button.setAttribute('aria-pressed', String(session.field === field));
      button.disabled = locked;
      const clear = clearButtons[field];
      if (clear) { clear.hidden = field === 'point' ? session.pointLabel === 'Origin' : fieldLabel(session, field, names) === 'Select'; clear.disabled = locked; }
    }
    const t = session.texts;
    for (const key of ['distance', 'angle', 'angle2', 'factor', 'fx', 'fy', 'fz', 'dx', 'dy', 'dz', 'turn']) {
      setValue(el[key], t[key]);
      el[key].readOnly = locked || (key === 'distance' && dragStart !== null);
      el[key].setAttribute('aria-invalid', String(!Number.isFinite(Number(t[key])) || String(t[key]).trim() === ''));
    }
    el.sides.value = session.sides;
    el.sides.disabled = locked;
    el.turnAxis.value = session.turnAxis ?? 'none';
    el.turnAxis.disabled = locked;
    el.flip.checked = session.flip;
    el.flip.disabled = locked;
    el.scaleKind.value = session.scaleKind;
    el.scaleKind.disabled = locked;
    el.extend.checked = Boolean(session.extend);
    el.extend.disabled = locked;
    el.origin.disabled = locked;
    // The sketches before this step, for Split Face's sketch tool.
    const options = sketches(state);
    const wanted = JSON.stringify(options);
    if (el.sketch.dataset.options !== wanted) {
      el.sketch.dataset.options = wanted;
      el.sketch.replaceChildren(new Option('—', ''), ...options.map(({ id, name }) => new Option(name, id)));
    }
    el.sketch.value = session.tool?.kind === 'sketch' ? session.tool.sketch : '';
    el.sketch.disabled = locked || !options.length;
    showPanelMessage(el.note, panelMessage(state), { command: state.draft?.type ?? 'modify' });
    el.ok.disabled = locked || !isValid();
    renderGizmo(locked);
    // Offset Face (Press Pull on a face): the moment its handle shows, its Distance is ready to type, once per session, so a
    // number and Enter apply it (typed-focus.js: just after the press that picked the face, unless the user is typing elsewhere).
    if (session.type === 'offset-face' && !locked && handleFrame() && !readied.has(session)) {
      readied.add(session);
      const started = session;
      focusSoon(el.distance, { still: () => session === started });
    }
  }
  function attachListeners() {
    const live = () => !busy();
    for (const [field, button] of Object.entries(fieldButtons)) button?.addEventListener('click', () => { if (live()) { session.field = field; session.notice = ''; session.hover = null; changed(); } });
    for (const [field, button] of Object.entries(clearButtons)) button?.addEventListener('click', () => { if (live()) { Object.assign(session, clearField(session, field)); afterChange(); } });
    for (const key of ['distance', 'angle', 'angle2', 'factor', 'fx', 'fy', 'fz', 'dx', 'dy', 'dz', 'turn']) {
      el[key].addEventListener('input', () => { if (!live()) return; session.texts[key] = el[key].value; session.notice = ''; afterChange(); });
    }
    el.sides.addEventListener('change', () => { if (live()) { session.sides = el.sides.value; afterChange(); } });
    el.turnAxis.addEventListener('change', () => { if (live()) { session.turnAxis = el.turnAxis.value; afterChange(); } });
    el.flip.addEventListener('change', () => { if (live()) { session.flip = el.flip.checked; afterChange(); } });
    el.scaleKind.addEventListener('change', () => { if (live()) { session.scaleKind = el.scaleKind.value; afterChange(); } });
    el.extend.addEventListener('change', () => { if (live()) { session.extend = el.extend.checked; afterChange(); } });
    el.origin.addEventListener('click', () => { if (live()) { Object.assign(session, pickPoint(session, [0, 0, 0], 'Origin')); afterChange(); } });
    el.sketch.addEventListener('change', () => { if (!live()) return; Object.assign(session, { tool: el.sketch.value ? { kind: 'sketch', sketch: el.sketch.value } : null, field: 'tool', notice: '' }); afterChange(); });
    el.ok.addEventListener('click', () => { void confirm().then(changed); });
    // Cancel is command-lifecycle.js's (cancelAll): it also discards the editor draft.
  }
  return {
    panelMessage,
    get active() { return Boolean(session); },
    get session() { return session; },
    get type() { return session?.type ?? null; },
    start, editExisting, confirm, cancel, sync, pickAt, pointerMove, pointerLeave, pickBodyRow, pickPlaneRow, pickConstructionRow, visibleMesh, pickMesh, planePicking,
    targetBodies, editedBodies, faceTint, faceSignature, originHighlight, constructionStatus, roleOf, prompt, render, attachListeners, points, hoverPoint,
    cancelDrag: () => gizmo?.cancelDrag(),
    describe: () => (session && isValid() ? describeFaceOp(candidate('x'), formatMm) : `${MODIFY_COMMANDS[session?.type]?.label ?? 'Modify'} · ${prompt().toLowerCase()}`),
    dataset: () => (session ? { draft: candidate(editor.state.draft?.id), field: session.field, faces: faceRecords(session).map((face) => `${face.body}|${face.index}`), hover: session.hover?.face ? `face ${session.hover.face.body}|${session.hover.face.index}` : session.hover?.origin ? `origin ${session.hover.origin}` : session.hover?.point ? 'point' : '' } : null),
    isSolidBody,
    newSession: newModifySession,
  };
}
