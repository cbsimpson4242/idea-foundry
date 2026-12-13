// The Assemble group (Fusion's Solid tab): New Component, Joint (J), As-built Joint (Shift+J), Joint Origin, Rigid Group, Drive Joints,
// Joint Limits and Motion Link in one docked panel whose rows follow the command, plus Ground (Browser), dragging a jointed component
// along its free motion, the joint glyphs and the Browser's Joints folder. Recipes and maths: joint-math.js; panel rules:
// assemble-session.js; which joint moves what: joint-graph.js; the exact solve: joint-kernel.js (in the CAD worker). Every command
// previews through the kernel; OK / Enter is one timeline step (or one re-edit) and one Undo; Esc / Cancel leaves the model as it was.
// main.js (canvas clicks and pointer moves), body-rows.js (Browser rows) and keyboard-shortcuts.js (Enter / Esc) route and timeline Edit here while a command is active.
import { showPanelMessage } from './messages.js';
import { MOTIONS, MOTION_LABELS, clampToLimits, dofsOf, driveValue, isAssemblyFeature, isJoint, isJointOrigin, motionOptions, restDrive } from './joint-math.js';
import { drivingJoint, groundPlan, jointSide2, lockedBy } from './joint-graph.js';
import {
  COMMAND_TITLES, drivenJoint, jointOfSession, jointOriginOfSession, limitFromTexts, limitedJoint, linkOfSession, newSession, numberOf, rigidGroupOfSession, sessionFromFeature,
} from './assemble-session.js';
import { pickPlane, pickSnap } from './joint-pick.js';
import { applyComponentAction, assemblyOf, componentRows, createWithBodies, defaultComponentName } from './component-model.js';
import { featuresBefore } from './timeline-view.js';
import { closestOnAxis, intersectPlane } from './move-math.js';
import { createJointGlyphs } from './assemble-glyphs.js';

const $ = (id) => document.getElementById(id);
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const fmt = (value) => String(Math.round(value * 1e6) / 1e6);
const sourceIndex = (features, id) => features.findIndex((feature) => feature.id === String(id).split(/[:.]/)[0]);

export function createAssembleUI({
  editor, viewport, container, changed, canStart, prepare = () => {}, kernelReady = () => true, notify = () => {}, displayName = (features, id) => id,
  selectClick = () => {}, getSelection = () => [], editStep = () => {}, deleteStep = () => {}, showSketching = () => false,
}) {
  const el = {
    panel: $('assemble-panel'), title: $('assemble-title'), note: $('assemble-note'), ok: $('assemble-ok'), cancel: $('assemble-cancel'),
    componentType: $('assemble-component-type'), name: $('assemble-name'), parent: $('assemble-parent'), motion: $('assemble-motion'), axis: $('assemble-axis'),
    slide: $('assemble-slide'), mode: $('assemble-origin-mode'), flip: $('assemble-flip'), angle: $('assemble-angle'), ox: $('assemble-ox'), oy: $('assemble-oy'), oz: $('assemble-oz'),
    limitDof: $('assemble-limit-dof'), min: $('assemble-min'), max: $('assemble-max'), rest: $('assemble-rest'), toRest: $('assemble-to-rest'),
    l0: $('assemble-l0'), l1: $('assemble-l1'), dof0: $('assemble-link-dof0'), dof1: $('assemble-link-dof1'), reverse: $('assemble-reverse'),
  };
  const values = [0, 1, 2].map((i) => ({ row: $(`assemble-v${i}-row`), label: $(`assemble-v${i}-label`), input: $(`assemble-v${i}`), unit: $(`assemble-v${i}-unit`) }));
  const FIELDS = ['bodies', 'snap1', 'snap2', 'components', 'position', 'snap', 'face1', 'face2', 'joint', 'joint2'];
  const fieldButtons = Object.fromEntries(FIELDS.map((field) => [field, $(`assemble-${field}`)]));
  const clearButtons = Object.fromEntries(FIELDS.map((field) => [field, $(`assemble-${field}-clear`)]));
  const glyphs = createJointGlyphs(container, viewport, { onPick: (id) => pickJointRow(id), onEdit: (id) => { const index = state().features.findIndex((item) => item.id === id); if (index >= 0) editStep(index); } });
  let session = null;
  let selectedJoint = null;
  let previewing = null;
  const hiddenGlyphs = new Set();
  let glyphsHidden = false;
  let drag = null;
  // The outcome of the last drag (for the status hooks): { joint?, value?, refused?, error? }.
  let lastDrag = null;

  const state = () => editor.state;
  const busy = () => state().pending || !kernelReady();
  const owns = (draft) => Boolean(session?.draftId) && draft?.id === session.draftId && (isAssemblyFeature(draft));
  const assembly = () => assemblyOf(state().metadata);
  const bodyIds = () => state().mesh?.bodies.map((body) => body.id) ?? [];
  const ownerOf = (body) => assembly().owners.find((owner) => owner.body === body)?.component ?? 'root';
  const componentBodies = (id) => (id === 'root' ? [] : componentRows(assembly(), bodyIds()).find((row) => row.id === id)?.bodies ?? []);
  const componentName = (id) => assembly().components.find((component) => component.id === id)?.name ?? id;
  const groundedBodies = (except = null) => new Set(assembly().components.filter((component) => component.grounded && component.id !== except).flatMap((component) => componentBodies(component.id)));
  const nameOf = (id) => displayName(state().features, id);
  const report = (mesh = state().mesh) => mesh?.assembly ?? { joints: [], origins: [] };
  const position = () => session?.index ?? state().timelinePosition;
  function ctx() {
    const features = state().features;
    const at = position();
    return {
      componentBodies: (id) => componentBodies(id).filter((body) => { const source = sourceIndex(features, body); return source >= 0 && source < at; }),
      features: featuresBefore(state(), at), grounded: groundedBodies(), position: featuresBefore(state(), at).length,
      stored: session?.index !== null && session?.index !== undefined ? features[session.index] : null,
      // Body poses of the model the new step is added to (the accepted model at the marker).
      poseOf: (body) => report().poses?.[body] ?? null,
    };
  }

  // ---- The feature the session stands for --------------------------------------------------------------------------------
  function candidate(id = session.draftId ?? 'f0') {
    switch (session.command) {
      case 'joint': case 'as-built': return jointOfSession(session, ctx(), id);
      case 'joint-origin': return jointOriginOfSession(session, id);
      case 'rigid-group': return rigidGroupOfSession(session, ctx(), id);
      case 'link': return linkOfSession(session, ctx(), id);
      case 'drive': return drivenJoint(session, state().features[session.index]);
      case 'limits': return limitedJoint(session, state().features[session.index]);
      default: return null;
    }
  }
  function preview() {
    if (!session) return;
    session.notice = '';
    if (session.command === 'component') { changed(); return; }
    let feature;
    try { feature = candidate(); } catch (error) { session.notice = error.message; if (session.draftId && !busy()) editor.discardPreview(); changed(); return; }
    if (!session.draftId) {
      if (session.command === 'drive' || session.command === 'limits') { changed(); return; }
      if (!editor.begin(feature)) { session.notice = 'Finish the current command first.'; changed(); return; }
      session.draftId = state().draft.id;
      try { feature = candidate(); } catch (error) { session.notice = error.message; changed(); return; }
    }
    previewing = editor.preview(feature);
    changed();
  }

  // ---- Lifecycle -------------------------------------------------------------------------------------------------------------
  function start(command, seed = {}) {
    if (!canStart()) return false;
    const selected = [...getSelection()];
    prepare();
    session = newSession(command, seed);
    if (command === 'component') {
      session.texts.name = defaultComponentName(assembly());
      session.bodies = selected;
      session.componentType = session.bodies.length ? 'bodies' : 'empty';
      session.field = session.componentType === 'bodies' ? 'bodies' : null;
    }
    if ((command === 'drive' || command === 'limits') && (seed.joint ?? selectedJoint)) { const joint = seed.joint ?? selectedJoint; session.joint = null; changed(); setJoint(joint); return true; }
    if ((command === 'as-built' || command === 'rigid-group') && selected.length) {
      for (const body of selected) { const component = ownerOf(body); if (component !== 'root' && !session.components.includes(component)) session.components.push(component); }
      if (command === 'as-built') session.components = session.components.slice(0, 2);
      if (session.components.length >= 2) { session.field = command === 'as-built' && session.motion !== 'rigid' ? 'position' : null; preview(); return true; }
    }
    changed();
    return true;
  }
  function editExisting(index) {
    const feature = state().features[index];
    if (!isAssemblyFeature(feature) || !canStart()) return false;
    prepare();
    session = sessionFromFeature(feature, index);
    if (!editor.begin(null, index)) { session = null; changed(); return false; }
    preview();
    return true;
  }
  // Drive Joints / Joint Limits: open the chosen joint as a re-edit of its drive values or limits.
  function setJoint(id) {
    const features = state().features;
    const index = features.findIndex((item) => item.id === id);
    const joint = features[index];
    if (!isJoint(joint)) { session.notice = 'Select a joint.'; changed(); return; }
    if (session.command === 'drive' || session.command === 'limits') {
      if (!dofsOf(joint.motion, joint).length) { session.notice = `${nameOf(id)} is rigid: it has no motion to ${session.command === 'drive' ? 'drive' : 'limit'}.`; changed(); return; }
      if (index >= state().timelinePosition || joint.timelineSuppressed || state().featureStates[index]?.status !== 'active') { session.notice = `${nameOf(id)} is not in the model here (rolled back, suppressed or broken).`; changed(); return; }
      const locked = lockedBy(state().activeFeatures, joint);
      if (session.command === 'drive' && locked) { session.notice = `${nameOf(id)} is ${locked.kind === 'rigid-group' ? 'locked by' : 'driven by'} ${nameOf(locked.id)}.`; changed(); return; }
      if (session.command === 'drive' && joint.bodies.some((body) => groundedBodies().has(body)) && report().joints.find((item) => item.id === id)?.moved?.some((body) => groundedBodies().has(body))) { session.notice = `${nameOf(id)} would move a grounded component.`; changed(); return; }
      if (session.command === 'drive' && report().joints.find((item) => item.id === id)?.loop) { session.notice = `${nameOf(id)} closes a loop: its value follows the other joints, so it cannot be driven.`; changed(); return; }
      if (session.joint === id && session.draftId === id && owns(state().draft)) { changed(); return; }
      // Clear the draft id before cancelling: the cancel re-renders, and sync() would close a session whose draft has gone.
      if (session.draftId) { session.draftId = null; editor.cancel(); }
      session.joint = id;
      session.index = index;
      dofsOf(joint.motion, joint).forEach((dof, i) => { session.texts[`v${i}`] = fmt(driveValue(joint, dof.key)); });
      session.limits = structuredClone(joint.limits ?? {});
      session.limitDof = dofsOf(joint.motion, joint)[0].key;
      loadLimitTexts();
      session.field = null;
      if (!editor.begin(null, index)) { session.notice = 'Finish the current command first.'; changed(); return; }
      session.draftId = joint.id;
      preview();
      return;
    }
    // Motion Link picks two joints.
    if (session.field === 'joint2') session.joint2 = id; else session.joint = id;
    session.field = session.joint && session.joint2 ? null : session.joint ? 'joint2' : 'joint';
    preview();
  }
  function loadLimitTexts() {
    const limit = session.limits[session.limitDof] ?? {};
    for (const part of ['min', 'max', 'rest']) session.texts[part] = Number.isFinite(limit[part]) ? fmt(limit[part]) : '';
  }
  function cancel() {
    if (!session) return false;
    const had = owns(state().draft);
    session = null;
    previewing = null;
    if (had) editor.cancel();
    changed();
    return true;
  }
  // A step that was active and would now fail: the joint would break it, so the change is refused (never half-applied).
  const brokenBy = () => brokenSteps(session.draftId);
  function brokenSteps(own) {
    const now = state().featureStates ?? [];
    const next = state().previewStates;
    if (!next) return '';
    const features = state().features;
    // A new step is inserted at the marker, so the preview's states after it are one further on.
    const shift = state().draftIndex === null ? state().timelinePosition : Infinity;
    for (let index = 0; index < features.length; index++) {
      if (features[index].id === own) continue;
      const later = next[index >= shift ? index + 1 : index];
      if (now[index]?.status === 'active' && later?.status === 'error') return `${nameOf(features[index].id)} would fail: ${later.error}`;
    }
    return '';
  }
  async function confirm() {
    if (!session || busy()) return false;
    if (session.command === 'component') return createComponent();
    let feature;
    try { feature = candidate(); } catch (error) { session.notice = error.message; changed(); return false; }
    if (!session.draftId) { session.notice = 'Complete the selections first.'; changed(); return false; }
    if (previewing) await previewing;
    if (!session) return false;
    const broken = brokenBy();
    if (broken) { session.notice = `Refused: ${broken}`; changed(); return false; }
    if (!(await editor.apply(feature))) { if (session) session.notice = state().error || 'The joint was refused.'; changed(); return false; }
    if (session?.command === 'joint' || session?.command === 'as-built') selectedJoint = feature.id;
    session = null;
    previewing = null;
    changed();
    return true;
  }
  function createComponent() {
    const name = session.texts.name.trim();
    if (!name) { session.notice = 'Enter a name for the component.'; changed(); return false; }
    if (session.componentType === 'bodies' && !session.bodies.length) { session.notice = 'Select the bodies for the new component.'; changed(); return false; }
    try {
      const { metadata } = createWithBodies(state().metadata, { name, parent: session.parent, bodies: session.componentType === 'bodies' ? session.bodies : [] }, bodyIds());
      if (!editor.setMetadata(metadata)) { session.notice = state().error || 'The component could not be created.'; changed(); return false; }
    } catch (error) { session.notice = error.message; changed(); return false; }
    session = null;
    changed();
    return true;
  }
  function sync(current) {
    if (!session || current.pending) return;
    if (session.draftId && !owns(current.draft)) { session = null; previewing = null; }
  }

  // ---- Picking -------------------------------------------------------------------------------------------------------------
  const pickMesh = () => (state().previewFeature ? state().previewMesh : state().mesh) ?? state().mesh;
  const snapOptions = () => ({ origins: report(pickMesh()).origins.filter((item) => item.id !== session?.draftId), name: nameOf });
  const snapUnder = (event) => pickSnap(viewport, pickMesh(), event, snapOptions());
  function addComponent(component) {
    if (component === 'root') { session.notice = 'This body belongs to no component: make one from it first (Assemble > New Component).'; changed(); return; }
    if (session.components.includes(component)) session.components = session.components.filter((item) => item !== component);
    else if (session.command === 'as-built' && session.components.length >= 2) { session.notice = 'An as-built joint joins two components: clear one first.'; changed(); return; }
    else session.components = [...session.components, component];
    if (session.command === 'as-built' && session.components.length === 2) session.field = session.motion !== 'rigid' && !session.position ? 'position' : null;
    preview();
  }
  function takeSnap(field, snap) {
    if (!snap) { session.notice = 'Pick a vertex, an edge, a circle, a face or a joint origin.'; changed(); return; }
    const component = snap.body ? ownerOf(snap.body) : snap.origin.kind === 'joint-origin' ? ownerOfOrigin(snap.origin.construction) : 'root';
    if (field === 'snap1' && component === 'root') { session.notice = snap.body ? 'The first joint origin must be on a component (it moves): make one from this body first (Assemble > New Component).' : 'The first joint origin must be on a component, not fixed geometry.'; changed(); return; }
    if (field === 'snap2' && session.snap1 && component === session.snap1.component && component !== 'root') { session.notice = 'Pick the second origin on another component.'; changed(); return; }
    session[field] = { ...snap, component };
    session.field = field === 'snap1' ? (session.snap2 ? null : 'snap2') : null;
    session.hover = null;
    preview();
  }
  function ownerOfOrigin(id) {
    const feature = state().features.find((item) => item.id === id && isJointOrigin(item));
    const body = feature?.origin.point?.body ?? feature?.origin.axis?.body;
    return body ? ownerOf(body) : 'root';
  }
  function pickAt(event) {
    if (!session || busy()) return false;
    const field = session.field;
    if (field === 'snap1' || field === 'snap2') { takeSnap(field, snapUnder(event)); return true; }
    if (field === 'position') { const snap = snapUnder(event); if (!snap) { session.notice = 'Pick the joint position: a vertex, an edge, a circle or a face.'; changed(); return true; } session.position = snap; session.field = null; preview(); return true; }
    if (field === 'snap') { const snap = snapUnder(event); if (!snap) { session.notice = 'Pick a vertex, an edge, a circle or a face.'; changed(); return true; } session.snap = snap; session.field = session.mode === 'between' && !session.face1 ? 'face1' : null; preview(); return true; }
    if (field === 'face1' || field === 'face2') {
      const plane = pickPlane(viewport, pickMesh(), event);
      if (!plane) { session.notice = 'Pick a flat face.'; changed(); return true; }
      session[field] = { ref: plane.ref, label: 'Face', point: plane.point };
      session.field = field === 'face1' && !session.face2 ? 'face2' : null;
      preview();
      return true;
    }
    const body = viewport.pickBody(event.clientX, event.clientY);
    if (field === 'components') { if (body) addComponent(ownerOf(body)); return true; }
    if (field === 'bodies') { if (body) pickBodyRow(body); return true; }
    if (field === 'joint' || field === 'joint2') {
      if (!body) return true;
      const found = drivingJoint(state().activeFeatures, componentBodies(ownerOf(body)), { grounded: groundedBodies(), name: nameOf });
      if (found.joint) setJoint(found.joint.id); else { session.notice = found.error; changed(); }
      return true;
    }
    return false;
  }
  function pointerMove(event) {
    if (!session || event.buttons || !['snap1', 'snap2', 'position', 'snap'].includes(session.field)) return false;
    const snap = snapUnder(event);
    const next = snap ? { point: snap.point, dir: snap.dir, label: snap.label } : null;
    if (JSON.stringify(next) === JSON.stringify(session.hover)) return false;
    session.hover = next;
    return true;
  }
  function pointerLeave() { if (!session?.hover) return false; session.hover = null; return true; }
  function pickBodyRow(id) {
    if (!session) return;
    if (session.command === 'component' && session.field === 'bodies') {
      session.bodies = session.bodies.includes(id) ? session.bodies.filter((item) => item !== id) : [...session.bodies, id];
      changed();
      return;
    }
    if (session.field === 'components') addComponent(ownerOf(id));
  }
  function pickComponent(id) {
    if (!session) return false;
    if (session.field === 'components' || ((session.command === 'as-built' || session.command === 'rigid-group') && !session.field)) { session.field = 'components'; addComponent(id); return true; }
    if (session.field === 'joint' || session.field === 'joint2') {
      const found = drivingJoint(state().activeFeatures, componentBodies(id), { grounded: groundedBodies(), name: nameOf });
      if (found.joint) setJoint(found.joint.id); else { session.notice = found.error; changed(); }
      return true;
    }
    return false;
  }
  // A joint row in the Browser or a glyph on the canvas: picks it for Drive / Limits / Motion Link, else selects it.
  function pickJointRow(id) {
    if (session && ['drive', 'limits', 'link'].includes(session.command)) { if (session.command === 'link' && !session.field) session.field = session.joint ? 'joint2' : 'joint'; setJoint(id); return; }
    if (session || busy()) return;
    selectedJoint = selectedJoint === id ? null : id;
    changed();
  }
  const arm = (field) => {
    if (!session || busy()) return;
    session.field = session.field === field ? null : field;
    session.notice = '';
    session.hover = null;
    changed();
  };
  function clearField(field) {
    if (!session || busy()) return;
    if (field === 'components') session.components = [];
    else if (field === 'bodies') session.bodies = [];
    else if (field === 'joint' || field === 'joint2') { session[field] = null; if (session.command !== 'link' && session.draftId) { session.draftId = null; session.index = null; editor.cancel(); } }
    else session[field] = null;
    session.field = field;
    preview();
  }

  // ---- Ground --------------------------------------------------------------------------------------------------------------
  // Ground (Browser): the component never moves by a joint or a drag. Joints that moved it so far keep it where it is: they now
  // move their other side instead (joint-graph.js groundPlan), all in one Undo step with the metadata change.
  async function ground(component, on) {
    if (state().pending || state().draft) { notify('Finish the current command before grounding.', true); return false; }
    let metadata;
    try { metadata = applyComponentAction(state().metadata, { type: 'ground', component, grounded: on }, bodyIds()); } catch (error) { notify(error.message, true); return false; }
    if (!on) return editor.setMetadata(metadata);
    const active = state().activeFeatures;
    const reports = new Map(report().joints.map((item) => [item.id, item]));
    const plan = groundPlan(active, componentBodies(component), { grounded: groundedBodies(component), applied: (id, side) => reports.get(id)?.applied?.[side] ?? null, name: nameOf });
    if (plan.error) { notify(`${componentName(component)} cannot be grounded: ${plan.error}`, true); return false; }
    if (!plan.flips.length) return editor.setMetadata(metadata);
    const flips = new Map(plan.flips.map((flip) => [active[flip.index].id, flip]));
    const document = state().features.map((feature) => {
      const flip = flips.get(feature.id);
      if (!flip) return feature;
      const next = { ...feature, anchor: flip.anchor };
      if (flip.moves === 2) next.moves = 2; else delete next.moves;
      return next;
    });
    const ok = await editor.replaceDocument(document, metadata);
    // One message: the refusal says what was refused; the editor's copy of the same error is dropped (docs/MESSAGES.md).
    if (!ok) { const why = state().error; editor.dismissError?.(); notify(why || `${componentName(component)} could not be grounded.`, true); }
    return ok;
  }
  const isGrounded = (component) => Boolean(assembly().components.find((item) => item.id === component)?.grounded);

  // ---- Dragging a jointed component ---------------------------------------------------------------------------------------
  // A press on a body of a jointed component drives the joint that carries it (joint-graph.js drivingJoint) along its free motion,
  // within its limits; every component jointed to it follows on the rebuild. A press that does not move is a normal click.
  function dragStart(event) {
    if (event.button !== 0 || session || state().draft || busy() || showSketching()) return false;
    const body = viewport.pickBody(event.clientX, event.clientY);
    if (!body) return false;
    const component = ownerOf(body);
    if (component === 'root') return false;
    const features = state().activeFeatures;
    const jointed = features.some((feature) => (isJoint(feature) || feature.type === 'rigid-group') && feature.bodies.includes(body));
    if (!jointed) return false;
    const found = drivingJoint(features, componentBodies(component), { grounded: groundedBodies(), name: nameOf });
    drag = { pointerId: event.pointerId, x: event.clientX, y: event.clientY, event, found, started: false, component };
    lastDrag = { body, component, joint: found.joint?.id ?? null, error: found.error ?? '' };
    return true;
  }
  function dofAxis(feature, frame, key) {
    const axis = feature.axis ?? 'z';
    const planeAxes = { z: ['x', 'y'], x: ['y', 'z'], y: ['z', 'x'] }[axis];
    if (key === 'rotate') return frame[axis];
    if (key === 'slide') return feature.motion === 'pin-slot' ? frame[feature.slide ?? 'x'] : feature.motion === 'planar' ? frame[planeAxes[0]] : frame[axis];
    if (key === 'slide2') return frame[planeAxes[1]];
    return frame.z;
  }
  // Turning and sliding in a plane use the plane through the grabbed point (square to the axis), so the part follows the pointer
  // where it was grabbed; the turn is measured about the axis where it crosses that plane.
  function dragValues(event) {
    const { joint, frame, start, sign, keys, grabbed } = drag;
    const ray = viewport.ray(event.clientX, event.clientY);
    const next = { ...start };
    const px = (event.clientX - drag.x), py = (event.clientY - drag.y);
    if (joint.motion === 'ball') { next.pitch = start.pitch + px * 0.5; next.yaw = start.yaw + py * 0.5; }
    else if (keys.includes('slide2')) {
      const n = dofAxis(joint, frame, 'rotate');
      const a = intersectPlane(drag.ray, grabbed, n), b = intersectPlane(ray, grabbed, n);
      if (a && b) { const d = sub(b, a); next.slide = start.slide + sign * dot(d, dofAxis(joint, frame, 'slide')); next.slide2 = start.slide2 + sign * dot(d, dofAxis(joint, frame, 'slide2')); }
    } else if (keys[0] === 'rotate') {
      const axis = dofAxis(joint, frame, 'rotate');
      const centre = frame.origin.map((value, i) => value + axis[i] * dot(sub(grabbed, frame.origin), axis));
      const a = intersectPlane(drag.ray, grabbed, axis), b = intersectPlane(ray, grabbed, axis);
      let degrees = px * 0.5;
      if (a && b && Math.hypot(...sub(a, centre)) > 1e-6) {
        const u = sub(a, centre), v = sub(b, centre);
        degrees = Math.atan2(dot(axis, cross(u, v)), dot(u, v)) * 180 / Math.PI;
        // Keep turning past half a revolution: accumulate from the previous pointer position.
        const prev = drag.lastDegrees ?? 0;
        while (degrees - prev > 180) degrees -= 360;
        while (degrees - prev < -180) degrees += 360;
        drag.lastDegrees = degrees;
      }
      next.rotate = start.rotate + sign * degrees;
      if (lastDrag) Object.assign(lastDrag, { grabbed, centre, a, b, degrees, sign, axis });
    } else {
      const axis = dofAxis(joint, frame, keys[0]);
      const a = closestOnAxis(drag.ray, frame.origin, axis), b = closestOnAxis(ray, frame.origin, axis);
      const d = a !== null && b !== null ? b - a : (px - py) * viewport.unitsPerPixel(frame.origin);
      next[keys[0]] = start[keys[0]] + sign * d;
    }
    for (const key of Object.keys(next)) next[key] = Math.round(clampToLimits(joint, key, next[key]) * 1e6) / 1e6;
    return next;
  }
  function dragMove(event) {
    if (!drag || event.pointerId !== drag.pointerId) return false;
    if (!drag.started) {
      if (Math.hypot(event.clientX - drag.x, event.clientY - drag.y) <= 5) return true;
      drag.started = true;
      if (!drag.found.joint) { notify(drag.found.error, true); drag.refused = true; lastDrag.refused = true; changed(); return true; }
      const joint = drag.found.joint;
      const index = state().features.findIndex((item) => item.id === joint.id);
      const frame = report().joints.find((item) => item.id === joint.id)?.frame;
      if (!frame || !editor.begin(null, index)) { drag.refused = true; lastDrag.refused = true; lastDrag.error = frame ? 'busy' : 'no frame'; notify(frame ? 'Finish the current command first.' : `${nameOf(joint.id)} has no solved position.`, true); changed(); return true; }
      const all = dofsOf(joint.motion, joint).map((dof) => dof.key);
      const keys = joint.motion === 'planar' ? (event.shiftKey ? ['rotate'] : ['slide', 'slide2']) : ['cylindrical', 'pin-slot'].includes(joint.motion) ? [event.shiftKey ? 'slide' : 'rotate'] : all;
      const ray = viewport.ray(drag.x, drag.y);
      const depth = viewport.pickDepth?.(drag.x, drag.y);
      const grabbed = Number.isFinite(depth) ? ray.origin.map((value, i) => value + ray.direction[i] * depth) : frame.origin;
      Object.assign(drag, { joint, index, frame, keys, grabbed, sign: drag.found.sign, start: Object.fromEntries(all.map((key) => [key, driveValue(joint, key)])), ray });
      viewport.setNavigationEnabled?.(false);
    }
    if (drag.refused) return true;
    const drive = dragValues(event);
    const next = structuredClone(drag.joint);
    delete next.drive;
    for (const [key, value] of Object.entries(drive)) if (value) (next.drive ??= {})[key] = value;
    drag.feature = next;
    lastDrag.value = drive;
    drag.previewing = editor.preview(next);
    changed();
    return true;
  }
  async function dragEnd(event) {
    if (!drag || (event && event.pointerId !== drag.pointerId)) return false;
    const gesture = drag;
    drag = null;
    viewport.setNavigationEnabled?.(true);
    if (!gesture.started) { selectClick(gesture.event); return true; }
    if (gesture.refused || !gesture.feature) { if (state().draft && !gesture.refused) editor.cancel(); changed(); return true; }
    if (gesture.previewing) await gesture.previewing;
    const broken = brokenSteps(gesture.joint.id);
    if (broken) { lastDrag.error = broken; notify(`Refused: ${broken}`, true); editor.cancel(); changed(); return true; }
    if (!(await editor.apply(gesture.feature))) { lastDrag.error = state().error || 'refused'; notify(state().error || 'The joint was refused.', true); if (state().draft) editor.cancel(); }
    selectedJoint = gesture.joint.id;
    changed();
    return true;
  }
  function dragCancel() { if (!drag) return false; const was = drag.started && !drag.refused; drag = null; viewport.setNavigationEnabled?.(true); if (was && state().draft) editor.cancel(); changed(); return true; }

  // ---- Panel ----------------------------------------------------------------------------------------------------------------
  const setValue = (input, text) => { if (input && document.activeElement !== input && input.value !== text) input.value = text; };
  const snapLabel = (snap) => (snap ? `${snap.label ?? 'Selected'}${snap.component && snap.component !== 'root' ? ` · ${componentName(snap.component)}` : ''}` : 'Select');
  function jointForPanel() {
    if (!session) return null;
    if (session.command === 'drive' || session.command === 'limits') return session.index !== null ? state().features[session.index] : null;
    return { motion: session.motion, axis: session.axis, slide: session.slide };
  }
  // What the panel's message line shows for `state` (messages.js routes the editor's error by it, from the state, not the page).
  function panelMessage(current) {
    return session ? session.notice || (owns(current.draft) && current.error) || '' : '';
  }
  function render(current, { unavailable = false } = {}) {
    el.panel.hidden = !session;
    glyphs.update(glyphItems(current), { interactive: !session && !current.draft });
    if (!session) return;
    const locked = busy() || unavailable;
    el.title.textContent = COMMAND_TITLES[session.command];
    el.panel.dataset.command = session.command;
    const joint = jointForPanel();
    const dofs = joint ? dofsOf(joint.motion, joint) : [];
    const options = motionOptions(session.motion);
    const when = new Set([
      session.componentType === 'bodies' ? 'from-bodies' : '', options.axis ? 'axis' : '', options.slide ? 'slide' : '', session.mode === 'between' ? 'between' : '',
      session.motion !== 'rigid' ? 'needs-origin' : '', dofs.length ? 'dofs' : '', session.joint ? 'has-joint' : '',
    ].filter(Boolean));
    for (const row of el.panel.querySelectorAll('[data-types]')) {
      const types = row.dataset.types.split(' ');
      const condition = row.dataset.when;
      row.hidden = !types.includes(session.command) || (condition ? !condition.split(' ').every((item) => when.has(item)) : false);
    }
    const chip = (field, text, has) => {
      const button = fieldButtons[field];
      if (!button) return;
      if (button.textContent !== text) button.textContent = text;
      button.dataset.active = String(session.field === field);
      button.disabled = locked || ((field === 'joint' || field === 'joint2') && session.command !== 'link' && session.index !== null && false);
      if (clearButtons[field]) clearButtons[field].hidden = !has || locked;
    };
    chip('bodies', session.bodies.length ? `${session.bodies.length} selected` : 'Select', session.bodies.length > 0);
    chip('snap1', snapLabel(session.snap1), Boolean(session.snap1));
    chip('snap2', snapLabel(session.snap2), Boolean(session.snap2));
    chip('components', session.components.length ? session.components.map(componentName).join(', ') : 'Select', session.components.length > 0);
    chip('position', session.position ? snapLabel(session.position) : 'Select', Boolean(session.position));
    chip('snap', session.snap ? snapLabel(session.snap) : 'Select', Boolean(session.snap));
    chip('face1', session.face1 ? 'Face' : 'Select', Boolean(session.face1));
    chip('face2', session.face2 ? 'Face' : 'Select', Boolean(session.face2));
    chip('joint', session.joint ? nameOf(session.joint) : 'Select', Boolean(session.joint));
    chip('joint2', session.joint2 ? nameOf(session.joint2) : 'Select', Boolean(session.joint2));
    el.componentType.value = session.componentType;
    setValue(el.name, session.texts.name);
    const parents = assembly().components.map((component) => [component.id, component.name]);
    const key = JSON.stringify(parents);
    if (el.parent.dataset.key !== key) { el.parent.dataset.key = key; el.parent.replaceChildren(...parents.map(([id, name]) => Object.assign(document.createElement('option'), { value: id, textContent: name }))); }
    el.parent.value = session.parent;
    el.motion.value = session.motion;
    el.motion.disabled = locked;
    el.axis.value = session.axis;
    el.slide.value = session.slide;
    el.mode.value = session.mode;
    el.flip.setAttribute('aria-pressed', String(session.flip));
    for (const name of ['angle', 'ox', 'oy', 'oz', 'l0', 'l1']) { setValue(el[name], session.texts[name]); el[name].readOnly = locked; el[name].setAttribute('aria-invalid', String(!Number.isFinite(numberOf(session.texts[name], name === 'angle' ? 'deg' : name.startsWith('o') ? 'mm' : null)))); }
    values.forEach((slot, i) => {
      const dof = dofs[i];
      slot.row.hidden = !dof || !['joint', 'as-built', 'drive'].includes(session.command);
      if (!dof) return;
      slot.label.textContent = dof.label;
      slot.input.setAttribute('aria-label', dof.label);
      slot.unit.textContent = dof.kind === 'angle' ? 'deg' : 'mm';
      setValue(slot.input, session.texts[`v${i}`]);
      slot.input.readOnly = locked || (session.command === 'drive' && !session.joint);
      slot.input.dataset.unit = dof.kind === 'angle' ? 'deg' : 'mm';
      slot.input.setAttribute('aria-invalid', String(!Number.isFinite(numberOf(session.texts[`v${i}`], dof.kind === 'angle' ? 'deg' : 'mm'))));
    });
    // Joint Limits: one motion at a time.
    const limitKey = JSON.stringify(dofs.map((dof) => dof.key));
    if (el.limitDof.dataset.key !== limitKey) { el.limitDof.dataset.key = limitKey; el.limitDof.replaceChildren(...dofs.map((dof) => Object.assign(document.createElement('option'), { value: dof.key, textContent: dof.label }))); }
    if (session.limitDof) el.limitDof.value = session.limitDof;
    for (const part of ['min', 'max', 'rest']) { setValue(el[part], session.texts[part]); el[part].readOnly = locked || !session.joint; }
    el.toRest.disabled = locked || !session.joint;
    // Motion Link: each joint's linked motion.
    const linkJoints = [session.joint, session.joint2].map((id) => state().features.find((item) => item.id === id));
    [el.dof0, el.dof1].forEach((select, i) => {
      const list = linkJoints[i] && isJoint(linkJoints[i]) ? dofsOf(linkJoints[i].motion, linkJoints[i]) : [];
      const k = JSON.stringify(list.map((dof) => dof.key));
      if (select.dataset.key !== k) { select.dataset.key = k; select.replaceChildren(...list.map((dof) => Object.assign(document.createElement('option'), { value: dof.key, textContent: dof.label }))); }
      if (session.linkDofs[i]) select.value = session.linkDofs[i];
      select.disabled = locked || !list.length;
    });
    el.reverse.checked = session.reverse;
    el.ok.disabled = locked || (session.command !== 'component' && !owns(current.draft));
    showPanelMessage(el.note, panelMessage(current), { command: session.command });
  }
  function markers() {
    if (!session) return [];
    const of = (snap, role, label) => {
      if (!snap?.point) return [];
      const reach = 10;
      return [{ point: snap.point, role, label }, ...(snap.dir ? [{ line: { a: snap.point, b: snap.point.map((value, i) => value + snap.dir[i] * reach) }, role }] : [])];
    };
    return [...of(session.snap1, 'from', '1'), ...of(session.snap2, 'to', '2'), ...of(session.position, 'to', ''), ...of(session.snap, 'to', ''), ...of(session.hover, 'hover')];
  }
  function glyphItems(current) {
    if (glyphsHidden || showSketching()) return [];
    const mesh = current.previewFeature && isAssemblyFeature(current.previewFeature) ? current.previewMesh : current.mesh;
    const assemblyReport = mesh?.assembly;
    if (!assemblyReport) return [];
    const features = current.features;
    const items = [];
    for (const item of assemblyReport.joints) {
      if (hiddenGlyphs.has(item.id) || !item.frame) continue;
      const feature = features.find((candidateFeature) => candidateFeature.id === item.id) ?? current.previewFeature;
      if (!feature || !isJoint(feature)) continue;
      const axes = ['revolute', 'slider', 'cylindrical'].includes(feature.motion) ? [item.frame[feature.axis ?? 'z']] : feature.motion === 'pin-slot' ? [item.frame[feature.axis ?? 'z'], item.frame[feature.slide ?? 'x']] : feature.motion === 'planar' ? [item.frame[feature.axis ?? 'z']] : [];
      items.push({ id: item.id, kind: 'joint', motion: feature.motion, frame: item.frame, axes, loop: item.loop, selected: item.id === selectedJoint || item.id === session?.joint || item.id === session?.joint2, title: `${displayName(features, item.id)} · ${MOTION_LABELS[feature.motion]}` });
    }
    for (const item of assemblyReport.origins) if (!hiddenGlyphs.has(item.id) && item.frame) items.push({ id: item.id, kind: 'origin', frame: item.frame, selected: item.id === selectedJoint });
    return items;
  }
  function prompt() {
    if (!session) return '';
    const what = {
      bodies: 'Select bodies for the new component', snap1: 'Select a joint origin on the component that moves (snap to a point, edge, circle or face)', snap2: 'Select a joint origin on the second component',
      components: session.command === 'as-built' ? 'Select the two components (already in place)' : 'Select the components to lock together', position: 'Select the joint position (snap to a point, edge, circle or face)',
      snap: 'Select where the joint origin snaps', face1: 'Select the first flat face', face2: 'Select the second flat face', joint: session.command === 'link' ? 'Select the first joint (Browser, glyph or component)' : 'Select a joint (Browser, glyph or a jointed component)', joint2: 'Select the second joint',
    }[session.field];
    return what ?? '';
  }
  function key(event) {
    if (!session) return false;
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); cancel(); return true; }
    if (event.key === 'Enter' && !event.repeat && !(event.target instanceof HTMLElement && event.target.closest('select, textarea, button'))) { event.preventDefault(); event.stopPropagation(); void confirm(); return true; }
    return false;
  }
  function attachListeners() {
    for (const [field, button] of Object.entries(fieldButtons)) button?.addEventListener('click', () => { if ((field === 'joint' || field === 'joint2') && session?.command === 'drive' && session.joint) return; arm(field); });
    for (const [field, button] of Object.entries(clearButtons)) button?.addEventListener('click', () => clearField(field));
    const live = () => Boolean(session) && !busy();
    el.componentType.addEventListener('change', () => { if (!live()) return; session.componentType = el.componentType.value; session.field = session.componentType === 'bodies' ? 'bodies' : null; changed(); });
    el.name.addEventListener('input', () => { if (session) session.texts.name = el.name.value; });
    el.parent.addEventListener('change', () => { if (session) session.parent = el.parent.value; });
    el.motion.addEventListener('change', () => {
      if (!live()) return;
      session.motion = el.motion.value;
      for (let i = 0; i < 3; i++) session.texts[`v${i}`] = '0';
      session.limits = {};
      if (session.command === 'as-built' && session.motion !== 'rigid' && !session.position && session.components.length === 2) session.field = 'position';
      preview();
    });
    el.axis.addEventListener('change', () => { if (!live()) return; session.axis = el.axis.value; if (session.slide === session.axis) session.slide = ['x', 'y', 'z'].find((axis) => axis !== session.axis); preview(); });
    el.slide.addEventListener('change', () => { if (live()) { session.slide = el.slide.value; preview(); } });
    el.mode.addEventListener('change', () => { if (!live()) return; session.mode = el.mode.value; if (session.mode === 'between' && !session.face1) session.field = 'face1'; preview(); });
    el.flip.addEventListener('click', () => { if (live()) { session.flip = !session.flip; preview(); } });
    for (const name of ['angle', 'ox', 'oy', 'oz', 'l0', 'l1']) el[name].addEventListener('input', () => { if (!live()) return; session.texts[name] = el[name].value; preview(); });
    values.forEach((slot, i) => slot.input.addEventListener('input', () => { if (!live()) return; session.texts[`v${i}`] = slot.input.value; preview(); }));
    el.limitDof.addEventListener('change', () => { if (!live()) return; session.limitDof = el.limitDof.value; loadLimitTexts(); changed(); });
    for (const part of ['min', 'max', 'rest']) el[part].addEventListener('input', () => {
      if (!live() || !session.limitDof) return;
      session.texts[part] = el[part].value;
      try { session.limits[session.limitDof] = limitFromTexts(session.texts, ((joint) => { const dof = joint ? dofsOf(joint.motion, joint).find((item) => item.key === session.limitDof) : null; return dof ? (dof.kind === 'angle' ? 'deg' : 'mm') : null; })(state().features.find((item) => item.id === session.joint))); } catch (error) { session.notice = error.message; changed(); return; }
      preview();
    });
    el.toRest.addEventListener('click', () => {
      if (!live() || session.index === null) return;
      const joint = { ...state().features[session.index], limits: session.limits };
      const rest = restDrive(joint);
      dofsOf(joint.motion, joint).forEach((dof, i) => { session.texts[`v${i}`] = fmt(rest[dof.key]); });
      preview();
    });
    el.dof0.addEventListener('change', () => { if (live()) { session.linkDofs[0] = el.dof0.value; preview(); } });
    el.dof1.addEventListener('change', () => { if (live()) { session.linkDofs[1] = el.dof1.value; preview(); } });
    el.reverse.addEventListener('change', () => { if (live()) { session.reverse = el.reverse.checked; preview(); } });
    el.ok.addEventListener('click', () => { void confirm(); });
    el.cancel.addEventListener('click', () => cancel());
  }
  return {
    panelMessage,
    get active() { return Boolean(session); },
    get command() { return session?.command ?? null; },
    get field() { return session?.field ?? null; },
    get selectedJoint() { return selectedJoint; },
    get dragging() { return Boolean(drag?.started); },
    get lastDrag() { return lastDrag; },
    owns, start, editExisting, cancel, confirm, sync, pickAt, pointerMove, pointerLeave, pickBodyRow, pickComponent, pickJointRow, render, markers, prompt, key, attachListeners,
    ground, isGrounded, dragStart, dragMove, dragEnd, dragCancel, glyphItems,
    redraw: () => glyphs.draw(),
    setGlyphHidden(id, hidden) { if (hidden) hiddenGlyphs.add(id); else hiddenGlyphs.delete(id); changed(); },
    isGlyphHidden: (id) => hiddenGlyphs.has(id),
    setAllGlyphsHidden(hidden) { glyphsHidden = hidden; changed(); },
    get allGlyphsHidden() { return glyphsHidden; },
    selectedBodies: () => (session?.command === 'component' ? session.bodies : session ? [...new Set(session.components.flatMap(componentBodies))] : selectedJoint ? [] : []),
    selectJoint(id) { selectedJoint = id; changed(); },
    snaps: () => (session ? Object.fromEntries(['snap1', 'snap2', 'position', 'snap'].filter((key) => session[key]).map((key) => [key, { origin: session[key].origin, point: session[key].point, label: session[key].label }])) : null),
    dataset: () => (session ? { command: session.command, field: session.field ?? '', draft: (() => { try { return session.command === 'component' ? null : candidate(); } catch { return null; } })() } : null),
    deleteStep, editStep, jointSide2,
  };
}
