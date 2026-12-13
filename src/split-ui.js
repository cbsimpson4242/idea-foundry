// src/split-ui.js - Modify > Split Body (Fusion-style): pick the body, then the splitting tool, on the canvas or in the Browser.
// Pure session rules live in split-session.js; the kernel work in split-kernel.js. This module owns the panel, the picking and the
// preview/commit/cancel lifecycle, and talks to main.js only through the callbacks it is given. Function declarations on purpose.
import { showPanelMessage } from './messages.js';
import { describeSplit, isSplit, resolveSplit, validateSplit } from './split.js';
import {
  clearBody, clearTool, effectiveExtend, isCurvedFaceTool, pickBody, pickToolAxis, pickToolBody, pickToolFace, pickToolPlane,
  samePicture, seedSession, sessionFromFeature, splitOfSession, toolFaceRecord, toolLabel,
} from './split-session.js';
import { frameOf } from './frames.js';
import { displayName } from './timeline-view.js';
import { pickMark } from './construction-picks.js';

const $ = (id) => document.getElementById(id);

export function createSplitUI({ editor, viewport, changed, canStart, prepare, kernelReady, edgePickPx = 7, formatMm, referenceContext, referenceLines, focusOf }) {
  let session = null;
  const el = {
    panel: $('split-panel'), body: $('split-body'), bodyClear: $('split-body-clear'), tool: $('split-tool'), toolClear: $('split-tool-clear'),
    angleRow: $('split-angle-row'), angle: $('split-angle'), extend: $('split-extend'), extendHint: $('split-extend-hint'),
    note: $('split-note'), ok: $('split-ok'), cancel: $('split-cancel'),
  };
  const isDraft = () => editor.state.draft?.type === 'split';
  const candidate = (id) => splitOfSession(session, id ?? editor.state.draft?.id);
  const reason = () => { try { validateSplit(candidate('x')); return ''; } catch (cause) { return cause instanceof Error ? cause.message : String(cause); } };
  const isValid = () => Boolean(session) && !reason();
  const busy = () => !session || !isDraft() || editor.state.pending || !kernelReady();
  const bodyNameOf = (id) => {
    const index = (session?.inputMesh ?? editor.state.mesh)?.bodies.findIndex((body) => body.id === id) ?? -1;
    return index < 0 ? id : `Body${index + 1}`;
  };

  // Keeps the preview in step with the selection: a valid split previews, an incomplete one shows the model to pick from.
  // Nothing here touches history.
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
    // A re-edit reads its body and tool face from the model as it was before the split, where the stored references were made.
    if (!inputMesh) {
      void editor.inputMesh().then((mesh) => {
        if (session !== started || !mesh) return;
        started.inputMesh = mesh;
        started.inputRevision++;
        if (started.tool?.kind === 'face' && !toolFaceRecord(started)) started.notice = 'The splitting face no longer matches the model before this step: pick it again.';
        changed();
      });
    }
    if (isValid()) void editor.preview(candidate());
    return true;
  }
  // `selection`: selected body ids; `face`: one selected face record (or null). Both only pre-fill the two fields.
  function start({ selection = [], face = null } = {}) {
    if (!canStart()) return false;
    const mesh = editor.state.mesh;
    return begin(null, seedSession({ mesh, selection, face }), mesh);
  }
  function editExisting(index) {
    const feature = editor.state.features[index];
    if (!isSplit(feature) || !canStart()) return false;
    return begin(index, sessionFromFeature(feature), null);
  }
  async function confirm() {
    if (!session || editor.state.pending || !kernelReady()) return false;
    // An incomplete selection says what is missing; a refused result keeps the session open so the pick can be fixed and OK pressed again.
    if (!isValid()) { session.notice = reason(); changed(); return false; }
    if (await editor.apply(candidate())) { session = null; changed(); return true; }
    changed();
    return false;
  }
  function cancel() { session = null; }
  // The editor closed the draft (confirmed, cancelled or replaced): the session ends with it.
  function sync(state) { if (session && state.draft?.type !== 'split') session = null; }

  // ---- Picking ------------------------------------------------------------------------
  // What a click at the pointer would choose for the splitting tool: an exact edge or origin axis, then the nearest of an
  // exact face (flat or curved) of the frozen model, an origin plane or a construction plane.
  function toolCandidate(event) {
    const x = event.clientX, y = event.clientY;
    // A construction axis (drawn over the model) splits along the plane through it at the typed angle.
    const mark = pickMark(x, y, { kinds: ['axis'] });
    if (mark) return { kind: 'axis', ref: { construction: mark.id }, hover: { construction: mark.id } };
    const edges = (session.inputMesh?.edges ?? []).filter((edge) => edge.points?.length === 6);
    const edge = edges.length ? viewport.pickInspectEdge(edges, x, y, edgePickPx) : null;
    if (edge) return { kind: 'axis', ref: referenceContext.edge(edge), hover: { edge } };
    const axis = viewport.pickAxis(x, y);
    if (axis) return { kind: 'axis', ref: { axis }, hover: { axis } };
    const pick = viewport.pickSplitTool(x, y);
    if (!pick) return null;
    if (pick.kind === 'origin') return { kind: 'plane', ref: { origin: pick.name }, hover: { origin: pick.name } };
    if (pick.kind === 'construction') return { kind: 'plane', ref: { construction: pick.id }, hover: { construction: pick.id } };
    return { kind: 'face', face: pick.face, hover: { face: pick.face } };
  }
  function pickAt(event) {
    if (busy()) return false;
    if (session.field === 'body') {
      const id = viewport.pickBody(event.clientX, event.clientY);
      if (!id) return false;
      Object.assign(session, pickBody(session, id));
    } else {
      const found = toolCandidate(event);
      if (!found) return false;
      Object.assign(session, found.kind === 'plane' ? pickToolPlane(session, found.ref) : found.kind === 'axis' ? pickToolAxis(session, found.ref) : pickToolFace(session, found.face));
    }
    session.hover = null;
    afterChange();
    return true;
  }
  // Hover pre-selection on the frozen model (tool field only); returns whether anything changed.
  function pointerMove(event) {
    if (!session) return false;
    const navigating = Boolean(event.buttons & ~1);
    const found = busy() || session.field !== 'tool' || navigating ? null : toolCandidate(event);
    const hover = found ? found.hover : null;
    if (JSON.stringify(hover) === JSON.stringify(session.hover)) return false;
    session.hover = hover;
    return true;
  }
  function pointerLeave() { if (!session?.hover) return false; session.hover = null; return true; }
  // A Browser construction axis row is the splitting tool while that field is active.
  function pickConstructionRow(id, type) {
    if (busy() || session.field !== 'tool' || type !== 'axis') return false;
    Object.assign(session, pickToolAxis(session, { construction: id }));
    afterChange();
    return true;
  }
  // A Browser row: the body to split while that field is active, otherwise the whole body as the splitting tool.
  function pickBodyRow(id) {
    if (busy() || !id) return false;
    if (!(session.inputMesh ?? editor.state.mesh)?.bodies.some((body) => body.id === id)) return false;
    Object.assign(session, session.field === 'body' ? pickBody(session, id) : pickToolBody(session, id));
    afterChange();
    return true;
  }

  // A Browser plane row (an origin plane or a construction plane) is the splitting tool, whichever field was active.
  function pickPlaneRow(ref) {
    if (busy()) return false;
    Object.assign(session, pickToolPlane(session, ref), { field: 'tool' });
    session.hover = null;
    afterChange();
    return true;
  }

  // ---- What the canvas shows ------------------------------------------------------------
  // The model the viewport draws: the OCCT preview while it is for the current body and tool, else the frozen model before the split.
  function visibleMesh(state) {
    const shown = state.previewFeature;
    const candidateFeature = isValid() ? candidate(state.draft.id) : null;
    // While a newer preview is pending the angle may lag by one step, so typing never flashes the undivided model.
    const previewShown = !state.error && Boolean(candidateFeature) && isSplit(shown) && samePicture(shown, candidateFeature) &&
      (state.previewPending || shown.tool?.kind !== 'axis' || shown.tool.angle === candidateFeature.tool.angle);
    return { mesh: previewShown ? state.previewMesh : session.inputMesh ?? state.mesh, previewShown, candidate: candidateFeature };
  }
  const pickMesh = () => session?.inputMesh ?? null;
  const planePicking = () => Boolean(session) && session.field === 'tool';
  const targetBodies = () => (session?.body ? [session.body] : []);
  const toolBodies = () => (session?.tool?.kind === 'body' ? [session.tool.body] : []);
  const faceTint = () => {
    if (!session) return { selected: [], hover: null };
    const chosen = toolFaceRecord(session);
    const hover = session.hover?.face ?? null;
    return { selected: chosen ? [chosen] : [], hover };
  };
  const faceSignature = () => JSON.stringify(['split', session?.inputRevision, faceTint().selected.map((face) => `${face.body}|${face.index}`), faceTint().hover ? `${faceTint().hover.body}|${faceTint().hover.index}` : null]);
  const originHighlight = () => session?.hover?.origin ?? (session?.tool?.kind === 'plane' ? session.tool.ref.origin ?? null : null);
  const constructionStatus = () => ({ hover: session?.hover?.construction ?? null, chosen: session?.tool?.kind === 'plane' ? session.tool.ref.construction ?? null : session?.tool?.kind === 'axis' ? session.tool.axis.construction ?? null : null });
  // Lines for the chosen axis and the hovered edge or axis ([x, y, z, ...] polylines).
  function edgeLines() {
    if (!session) return { selected: [], hover: [] };
    const selected = session.tool?.kind === 'axis' ? [referenceLines(session.tool.axis)].filter(Boolean) : [];
    const hover = session.hover?.edge ? [session.hover.edge.points] : session.hover?.axis ? [referenceLines({ axis: session.hover.axis })].filter(Boolean) : [];
    return { selected, hover };
  }
  // The splitting plane as an amber patch (plane and axis tools only), drawn like a construction plane but not pickable.
  let patchKey = '';
  let patchValue = null;
  function toolPatch(state, mesh) {
    if (!session || !isValid() || !['plane', 'axis'].includes(session.tool?.kind)) return null;
    const feature = candidate('split-tool');
    const key = JSON.stringify([feature, state.draftIndex, state.timelinePosition, mesh?.volume ?? null]);
    if (key === patchKey) return patchValue;
    patchKey = key;
    patchValue = null;
    try {
      const { before, ids } = referenceContext.before(state);
      const { plane } = resolveSplit(feature, { before, ids });
      const { focus, size } = focusOf(mesh);
      const { normal, origin } = frameOf(plane);
      const lift = normal.reduce((sum, component, axis) => sum + component * (focus[axis] - origin[axis]), 0);
      patchValue = { id: '__split-tool', plane, size, state: 'live', center: focus.map((value, axis) => value - normal[axis] * lift), label: 'Splitting tool' };
    } catch { /* an unresolvable plane is simply not drawn; the panel says why */ }
    return patchValue;
  }
  const roleOf = (id) => (session ? (session.body === id ? 'target' : session.tool?.kind === 'body' && session.tool.body === id ? 'tool' : '') : '');
  const prompt = () => (session.field === 'body' ? 'Select the body to split' : 'Select the splitting tool: a plane, axis, face or body');

  // ---- Panel ----------------------------------------------------------------------------
  // What the panel's message line shows for `state` (messages.js routes the editor's error by it, from the state, not the page).
  function panelMessage(state) {
    if (!session) return '';
    return session.notice || (state.error && isDraft() ? state.error : '');
  }
  function render(state, { unavailable = false } = {}) {
    el.panel.hidden = !session;
    if (!session) return;
    const locked = !isDraft() || state.pending || unavailable;
    const flat = session.tool?.kind === 'face' && !isCurvedFaceTool(session.tool);
    el.body.textContent = session.body ? bodyNameOf(session.body) : 'Select';
    el.body.dataset.active = String(session.field === 'body');
    el.body.setAttribute('aria-pressed', String(session.field === 'body'));
    el.body.disabled = locked;
    el.bodyClear.hidden = !session.body;
    el.bodyClear.disabled = locked;
    el.tool.textContent = toolLabel(session.tool, { nameOf: (id) => displayName(state.features, id), bodyName: bodyNameOf });
    el.tool.dataset.active = String(session.field === 'tool');
    el.tool.setAttribute('aria-pressed', String(session.field === 'tool'));
    el.tool.disabled = locked;
    el.toolClear.hidden = !session.tool;
    el.toolClear.disabled = locked;
    el.angleRow.hidden = session.tool?.kind !== 'axis';
    if (document.activeElement !== el.angle && el.angle.value !== session.angle) el.angle.value = session.angle;
    el.angle.readOnly = locked;
    el.angle.setAttribute('aria-invalid', String(session.tool?.kind === 'axis' && !Number.isFinite(Number(session.angle)) || String(session.angle).trim() === ''));
    el.extend.checked = effectiveExtend(session);
    el.extend.disabled = locked || !flat;
    el.extendHint.textContent = !session.tool ? 'Applies to a flat face tool' : flat ? (session.extend ? 'The face is extended to its infinite plane' : 'Only the exact face splits the body')
      : session.tool.kind === 'face' ? 'A curved face is used exactly as picked' : session.tool.kind === 'body' ? 'The whole body boundary splits' : 'A plane always extends';
    showPanelMessage(el.note, panelMessage(state), { command: 'split' });
    el.ok.disabled = locked || !isValid();
  }
  function attachListeners() {
    const live = () => !busy();
    el.body.addEventListener('click', () => { if (live()) { session.field = 'body'; session.notice = ''; changed(); } });
    el.tool.addEventListener('click', () => { if (live()) { session.field = 'tool'; session.notice = ''; changed(); } });
    el.bodyClear.addEventListener('click', () => { if (live()) { Object.assign(session, clearBody(session)); afterChange(); } });
    el.toolClear.addEventListener('click', () => { if (live()) { Object.assign(session, clearTool(session)); afterChange(); } });
    el.angle.addEventListener('input', () => {
      if (!live()) return;
      session.angle = el.angle.value;
      session.notice = '';
      if (session.tool?.kind === 'axis') afterChange(); else changed();
    });
    el.extend.addEventListener('change', () => { if (live()) { session.extend = el.extend.checked; session.notice = ''; afterChange(); } });
    el.ok.addEventListener('click', () => { void confirm().then(changed); });
    // Cancel is command-lifecycle.js's (cancelAll): it also discards the editor draft.
  }
  return {
    panelMessage,
    get active() { return Boolean(session); },
    get session() { return session; },
    start, editExisting, confirm, cancel, sync, pickAt, pointerMove, pointerLeave, pickBodyRow, pickPlaneRow, pickConstructionRow, visibleMesh, pickMesh, planePicking,
    targetBodies, toolBodies, faceTint, faceSignature, originHighlight, constructionStatus, edgeLines, toolPatch, roleOf, prompt, render, attachListeners,
    describe: () => (session && isValid() ? describeSplit(candidate('x'), formatMm) : 'Split · pick the body, then the splitting tool'),
    // Read-only hook text for tests: the draft, the active field and what a click would pick right now.
    dataset: () => {
      if (!session) return null;
      const hover = session.hover;
      const text = !hover ? '' : hover.face ? `face ${hover.face.body}|${hover.face.index}` : hover.origin ? `origin ${hover.origin}` : hover.construction ? `construction ${hover.construction}` : hover.axis ? `axis ${hover.axis}` : 'edge';
      return { draft: candidate(editor.state.draft?.id), field: session.field, hover: text };
    },
  };
}
