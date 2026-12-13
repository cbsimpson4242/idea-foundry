// Modify > Align, Fusion's way: click the From geometry on the part to move, then the To geometry on the target; the part moves so
// the two coincide (align.js). Align opens with From armed: the body the From pick is on becomes the moving object by itself (with
// Objects = Components, its component), and picking From again on another body swaps it. The Moving row is optional: it shows what
// moves, and arming it (or clicking bodies in the Browser) chooses several bodies or components explicitly; From must then be on
// one of them. Bodies selected before Align starts are the objects too. Faces count for From and To: a flat face as its plane, a
// cylindrical, conical or toroidal face as its axis (a hole wall onto a rod's side seats the hole on the rod). Flip and Angle (90°
// steps, or typed) choose among the solutions; the preview is live. OK adds one Move step carrying `align` (one Undo step), which
// re-resolves its references on every rebuild; Esc / Cancel discards.
// main.js (canvas clicks and pointer moves) and keyboard-shortcuts.js (Enter / Esc) route and timeline Edit here while it is active.
import { showPanelMessage } from './messages.js';
import { expressionRecorder, fieldNumber } from './expression-field.js';
import { alignMove, alignOptions, nextAlignAngle } from './align.js';
import { identityMove } from './move-math.js';
import { geometryOfRef, refGeometry, refLabel } from './move-refs.js';
import { pickReference } from './move-pick.js';
import { markersOf } from './move-markers.js';

// The angle field takes a number or an expression (expression-field.js); the move keeps the expression.
const toNumber = (text) => fieldNumber(text, 'deg');

export function createAlignUI({ editor, viewport, changed, canStart, canEdit = canStart, prepare = () => {}, formatMm, pickMesh, sketches = () => [], bodyName = (id) => id,
  ownerOf = () => null, componentBodies = () => [], componentName = (id) => id, centreOf = () => [0, 0, 0] }) {
  const $ = (id) => document.getElementById(id);
  const el = {
    panel: $('align-panel'), object: $('align-object'), objects: $('align-objects'), objectsClear: $('align-objects-clear'),
    from: $('align-from'), fromClear: $('align-from-clear'), to: $('align-to'), toClear: $('align-to-clear'),
    flip: $('align-flip'), angle: $('align-angle'), step: $('align-angle-step'), note: $('align-note'), ok: $('align-ok'), cancel: $('align-cancel'),
  };
  let session = null;
  const state = () => editor.state;
  const busy = () => state().pending;
  const owns = (draft) => Boolean(session) && draft?.type === 'move' && draft.id === session.draftId;
  const angleOf = () => toNumber(session.angleText);
  const complete = () => Boolean(session?.from && session?.to);

  // The feature the session stands for: an identity move of the objects until From and To are both picked.
  function candidate(id = session.draftId) {
    const common = { id, type: 'move', bodies: [...session.bodies], ...(session.objectType === 'components' && session.components.length ? { components: [...session.components] } : {}) };
    if (!complete()) return { ...common, ...identityMove(session.pivot) };
    const r = expressionRecorder();
    const angle = r.num('align.angle', session.angleText, 'deg');
    const align = { from: session.from, to: session.to, ...(session.flip ? { flip: true } : {}), ...(Number.isFinite(angle) && angle !== 0 ? { angle } : Number.isFinite(angle) ? {} : { angle }) };
    const move = alignMove(refGeometry(session.from), refGeometry(session.to), { flip: session.flip, angle: Number.isFinite(angle) ? angle : 0 });
    return r.attach({ ...common, ...move, align });
  }
  function preview() {
    if (!session?.draftId || busy()) { changed(); return; }
    session.notice = '';
    let feature;
    try { feature = candidate(); } catch (error) { session.notice = error.message; editor.discardPreview(); changed(); return; }
    void editor.preview(feature);
    changed();
  }
  function ensureDraft() {
    if (session.draftId || !session.bodies.length) return;
    session.pivot = centreOf(session.bodies);
    const initial = { type: 'move', bodies: [...session.bodies], ...identityMove(session.pivot) };
    if (!editor.begin(initial)) { session.notice = 'Finish the current command first.'; return; }
    session.draftId = state().draft.id;
  }
  // The moving objects. `auto`: chosen by the From pick (a later From pick on another body may swap them); explicit otherwise.
  // A From that is no longer on them, or a To that now is, is cleared and its field armed. `refresh: false` leaves the preview
  // to the caller (which changes the references next).
  function setObjects(bodies, components = session.components, { auto = false, refresh = true } = {}) {
    session.bodies = [...new Set(bodies)];
    session.components = [...components];
    session.auto = auto && session.bodies.length > 0;
    if (!session.bodies.length) {
      // The draft id goes first: cancelling redraws, and sync() would otherwise end the whole session on the vanished draft.
      session.from = null; session.to = null;
      if (session.draftId && session.index === null) { session.draftId = null; editor.cancel(); }
      rearm(); if (refresh) changed(); return;
    }
    if (session.from?.body && !session.bodies.includes(session.from.body)) session.from = null;
    if (session.to?.body && session.bodies.includes(session.to.body)) session.to = null;
    if (session.index === null) session.pivot = centreOf(session.bodies);
    rearm();
    ensureDraft();
    if (!refresh) return;
    if (session.draftId) preview(); else changed();
  }
  // With no field armed, arm the first reference still missing.
  function rearm() { if (session.field === null && session.index === null) session.field = !session.from ? 'from' : !session.to ? 'to' : null; }
  // The objects a From pick on `body` makes (its component with Objects = Components): true when they were set.
  function adopt(body) {
    if (session.objectType !== 'components') { setObjects([body], [], { auto: true, refresh: false }); return true; }
    const component = ownerOf(body);
    if (!component) { session.notice = 'This body belongs to no component: choose Bodies under Objects to move it on its own.'; return false; }
    setObjects(componentBodies(component), [component], { auto: true, refresh: false });
    return true;
  }

  function start({ bodies = [], components = [] } = {}) {
    if (!canStart()) return false;
    prepare();
    session = { index: null, objectType: components.length ? 'components' : 'bodies', bodies: [], components: [], auto: false, from: null, to: null, flip: false, angleText: '0',
      field: 'from', notice: '', hover: null, draftId: null, pivot: [0, 0, 0] };
    if (bodies.length) setObjects(bodies, components);
    changed();
    return true;
  }
  function edit(index) {
    const feature = state().features[index];
    if (!feature?.align || !canEdit()) return false;
    prepare();
    session = { index, objectType: feature.components?.length ? 'components' : 'bodies', bodies: [...feature.bodies], components: [...(feature.components ?? [])], auto: false,
      from: feature.align.from, to: feature.align.to, flip: Boolean(feature.align.flip), angleText: feature.expressions?.['align.angle'] ?? formatMm(feature.align.angle ?? 0), field: null, notice: '', hover: null,
      draftId: feature.id, pivot: [...feature.pivot] };
    if (!editor.begin(null, index)) { session = null; return false; }
    changed();
    return true;
  }
  function cancel() {
    if (!session) return false;
    const had = owns(state().draft);
    session = null;
    if (had) editor.cancel();
    changed();
    return true;
  }
  async function confirm() {
    if (!session || busy()) return false;
    if (!complete()) { session.notice = session.from ? 'Select the To geometry: a face, an edge or a point on the target.' : 'Select the From geometry: a face, an edge or a point on the part to move.'; changed(); return false; }
    let feature;
    try { feature = candidate(); } catch (error) { session.notice = error.message; changed(); return false; }
    if (!(await editor.apply(feature))) { if (session) session.notice = state().error || 'The alignment was refused.'; changed(); return false; }
    session = null;
    changed();
    return true;
  }
  function sync(current) { if (session?.draftId && !owns(current.draft) && !current.pending) { session = null; } }

  // ---- Picking -----------------------------------------------------------------------------------------------
  const meshOf = () => pickMesh();
  // An explicit choice of the moving objects (the Moving row on the canvas, or the Browser): toggles the body or its component.
  function toggleBody(id) {
    if (!session || !id || session.index !== null) return;
    session.notice = '';
    if (session.objectType === 'components') {
      const component = ownerOf(id);
      if (!component) { session.notice = 'This body belongs to no component: choose Bodies under Objects.'; changed(); return; }
      const next = session.components.includes(component) ? session.components.filter((item) => item !== component) : [...session.components, component];
      setObjects(next.flatMap((item) => componentBodies(item)), next);
      return;
    }
    setObjects(session.bodies.includes(id) ? session.bodies.filter((item) => item !== id) : [...session.bodies, id]);
  }
  // A pick on a named edge or face stores its persistent name (move-pick.js namedRef), so the Align follows it through upstream edits.
  const pickHere = (event) => pickReference(viewport, meshOf(), event, 'any', { sketches: sketches(), allowOrigin: session.field === 'to', curvedFaces: true, named: true });
  function pickAt(event) {
    if (!session || busy()) return false;
    if (session.field === 'objects') { toggleBody(viewport.pickBody(event.clientX, event.clientY)); return true; }
    if (session.field !== 'from' && session.field !== 'to') return false;
    const found = pickHere(event);
    if (!found) { session.notice = `Pick a face, an edge or a point${session.field === 'to' ? ', or origin geometry' : ' on the part to move'}.`; changed(); return true; }
    const ref = found.ref;
    if (session.field === 'from') {
      if (!ref.body) { session.notice = 'The From geometry must be on the part to move: pick a face, an edge or a point on it.'; changed(); return true; }
      if (!session.bodies.includes(ref.body)) {
        // Objects chosen explicitly (or by the step being edited) stay; an automatic choice follows the new From pick.
        if (session.index !== null || (session.bodies.length && !session.auto)) { session.notice = 'The From geometry must be on one of the moving objects: pick it there, or change Moving.'; changed(); return true; }
        if (!adopt(ref.body)) { changed(); return true; }
      }
      session.from = ref;
      session.field = session.to ? null : 'to';
    } else {
      if (ref.body && session.bodies.includes(ref.body)) { session.notice = 'The To geometry must be on the target, not on the part that moves.'; changed(); return true; }
      session.to = ref;
      session.field = session.from ? null : 'from';
    }
    session.hover = null;
    preview();
    return true;
  }
  function pointerMove(event) {
    if (!session || (session.field !== 'from' && session.field !== 'to') || event.buttons) return false;
    const found = pickHere(event);
    const next = found?.ref ?? null;
    if (JSON.stringify(next) === JSON.stringify(session.hover)) return false;
    session.hover = next;
    return true;
  }
  function pointerLeave() { if (!session?.hover) return false; session.hover = null; return true; }
  // A Browser body row chooses the moving bodies explicitly, whichever field is armed.
  function pickBodyRow(id) { if (session) toggleBody(id); }
  function pickComponent(id) {
    if (!session || session.index !== null) return;
    session.notice = '';
    if (session.objectType !== 'components') { session.objectType = 'components'; session.components = []; }
    const next = session.components.includes(id) ? session.components.filter((item) => item !== id) : [...session.components, id];
    setObjects(next.flatMap((item) => componentBodies(item)), next);
  }
  const arm = (field) => {
    if (!session || busy()) return;
    if (field === 'objects' && session.index !== null) return;
    session.field = session.field === field ? null : field;
    // Done choosing what moves: the first reference still missing is armed next.
    if (field === 'objects' && session.field === null) rearm();
    // Re-picking a reference starts from the model as it was: the old pick is cleared and the objects go back.
    if (field === 'from' && session.field === 'from' && session.from) { session.from = null; preview(); return; }
    if (field === 'to' && session.field === 'to' && session.to) { session.to = null; preview(); return; }
    changed();
  };

  // ---- Panel -------------------------------------------------------------------------------------------------
  // What the panel's message line shows for `state` (messages.js routes the editor's error by it, from the state, not the page).
  function panelMessage(current) {
    return session ? session.notice || (owns(current.draft) && current.error) || '' : '';
  }
  function render(current, { unavailable = false } = {}) {
    el.panel.hidden = !session;
    if (!session) return;
    const locked = busy() || unavailable;
    el.object.value = session.objectType;
    el.object.disabled = locked || session.index !== null;
    const count = session.objectType === 'components' ? session.components.length : session.bodies.length;
    const chip = (button, clear, text, field, has) => {
      if (button.textContent !== text) button.textContent = text;
      button.dataset.active = String(session.field === field);
      button.disabled = locked || (field === 'objects' && session.index !== null);
      clear.hidden = !has || locked || (field === 'objects' && session.index !== null);
    };
    // What moves: one body or component by name (an automatic choice from the From pick, or one chosen), several as a count.
    const one = count === 1 ? (session.objectType === 'components' ? componentName(session.components[0]) : bodyName(session.bodies[0])) : '';
    chip(el.objects, el.objectsClear, count > 1 ? `${count} selected` : count ? one : 'Select', 'objects', count > 0);
    el.objects.dataset.auto = String(Boolean(session.auto));
    chip(el.from, el.fromClear, session.from ? refLabel(session.from, bodyName) : 'Select', 'from', Boolean(session.from));
    chip(el.to, el.toClear, session.to ? refLabel(session.to, bodyName) : 'Select', 'to', Boolean(session.to));
    const options = session.from && session.to ? alignOptions(geometryOfRef(session.from), geometryOfRef(session.to)) : { flip: true, angle: true };
    el.flip.setAttribute('aria-pressed', String(session.flip));
    el.flip.disabled = locked || !options.flip;
    el.step.disabled = locked || !options.angle;
    if (el.angle.value !== session.angleText && (document.activeElement !== el.angle || Number(el.angle.value) !== toNumber(session.angleText))) el.angle.value = session.angleText;
    el.angle.readOnly = locked || !options.angle;
    el.angle.setAttribute('aria-invalid', String(!Number.isFinite(angleOf())));
    el.ok.disabled = locked || !complete() || !owns(current.draft);
    showPanelMessage(el.note, panelMessage(current), { command: 'align' });
  }
  function markers() {
    if (!session) return [];
    return [
      ...(session.from ? markersOf(refGeometry(session.from), 'from', 'From') : []),
      ...(session.to ? markersOf(refGeometry(session.to), 'to', 'To') : []),
      ...(session.hover ? markersOf(refGeometry(session.hover), 'hover') : []),
    ];
  }
  function prompt() {
    if (!session) return '';
    if (session.field === 'objects') return session.objectType === 'components' ? 'Click the components to move together; click one again to leave it out' : 'Click the bodies to move together; click one again to leave it out';
    if (session.field === 'from') return 'Select a face, edge or point on the part to move (From)';
    if (session.field === 'to') return 'Select a face, edge or point on the target (To)';
    return '';
  }
  function attachListeners() {
    // Changing Bodies / Components keeps an automatic choice (the From body, or its component) and clears an explicit one.
    el.object.addEventListener('change', () => {
      if (!session || session.index !== null) return;
      session.objectType = el.object.value;
      session.notice = '';
      const from = session.auto ? session.from : null;
      if (from?.body && adopt(from.body)) { session.from = from; preview(); return; }
      session.field = null;
      setObjects([], []);
    });
    el.objects.addEventListener('click', () => arm('objects'));
    el.objectsClear.addEventListener('click', () => { if (session && session.index === null) { session.field = null; setObjects([], []); } });
    el.from.addEventListener('click', () => arm('from'));
    el.to.addEventListener('click', () => arm('to'));
    el.fromClear.addEventListener('click', () => { if (!session) return; session.from = null; session.field = 'from'; preview(); });
    el.toClear.addEventListener('click', () => { if (!session) return; session.to = null; session.field = 'to'; preview(); });
    el.flip.addEventListener('click', () => { if (!session || busy()) return; session.flip = !session.flip; preview(); });
    el.step.addEventListener('click', () => { if (!session || busy()) return; const angle = angleOf(); session.angleText = formatMm(nextAlignAngle(Number.isFinite(angle) ? angle : 0)); preview(); });
    el.angle.addEventListener('input', () => { if (!session || busy()) return; session.angleText = el.angle.value; preview(); });
    el.ok.addEventListener('click', () => { void confirm(); });
    el.cancel.addEventListener('click', () => cancel());
  }
  return {
    panelMessage,
    get active() { return Boolean(session); },
    get field() { return session?.field ?? null; },
    owns, start, edit, cancel, confirm, sync, pickAt, pointerMove, pointerLeave, pickBodyRow, pickComponent, render, markers, prompt, attachListeners,
    selectedBodies: () => session?.bodies ?? [],
    dataset: () => (session ? { field: session.field ?? '', draft: session.draftId && complete() ? (() => { try { return candidate(); } catch { return null; } })() : null, objects: session.bodies, auto: Boolean(session.auto), hover: session.hover } : null),
  };
}
