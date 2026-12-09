import { GIZMO, arrowParts, guideLine, splitRuns, sweepAngles } from './move-gizmo-layout.js';
import { FACE_GIZMO, handleAxes, pickFaceHandle, pushUsable, taperGrip, tiltAngles, tiltBasis, tiltUsable } from './face-gizmo-layout.js';
import { handleSnapStep } from './drag-snap.js';

const SVG = 'http://www.w3.org/2000/svg';
const ROTATION_SNAP = 5;
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a, b, scale = 1) => a.map((value, axis) => value + b[axis] * scale);
const round = (value, digits) => Math.round(value * 10 ** digits) / 10 ** digits;
const unitOf = (vector) => { const length = Math.hypot(...vector) || 1; return vector.map((value) => value / length); };

// Pointer-ray helpers (same maths as the Move gizmo, here for any axis).
function closestOnAxis(ray, point, axis) {
  const b = dot(axis, ray.direction);
  const w = sub(point, ray.origin);
  const denominator = 1 - b * b;
  if (denominator < 1e-6) return null;
  return (b * dot(ray.direction, w) - dot(axis, w)) / denominator;
}
function intersectPlane(ray, point, normal) {
  const denominator = dot(normal, ray.direction);
  if (Math.abs(denominator) < 1e-3) return null;
  const distance = dot(normal, sub(point, ray.origin)) / denominator;
  return distance <= 0 ? null : add(ray.origin, ray.direction, distance);
}
const angleOf = (centre, point, u, v) => Math.atan2(dot(sub(point, centre), v), dot(sub(point, centre), u)) * 180 / Math.PI;
const angleDelta = (from, to) => {
  let delta = (to - from) % 360;
  if (delta > 180) delta -= 360;
  if (delta <= -180) delta += 360;
  return delta;
};

// Face-edit manipulator, an SVG overlay drawn like the Move gizmo: one push/pull arrow along the face's normal and two tilt arcs,
// about the face's own horizontal (`right`) and vertical (`up`) axes, through the face centre. The arrow reaches as far as a Move
// arrow; the arcs are short arcs with a grip dot on a circle of the Move rings' radius, outside it (inside is move, outside is
// turn). Each takes the colour of the world axis it is drawn in (face-gizmo-layout.js: the arrow its normal's, an arc the axis
// it turns about; white when parallel to none); Extrude's taper grip is amber. Drags are reported relative to the press:
// { type: 'push', distance }, { type: 'tilt', index: 0 | 1, degrees } and { type: 'taper', sideways, fine }. It owns no state.
// `onStart({ type, index })` says whether a drag may begin; `onEnd({ type, index }, { cancelled })` whether it ended with the
// button released (a press without a drag ends too) or was cancelled. `spot(id)` and `obstacles()` tell the typed field
// (gizmo-field.js) where a handle ('push', 'tilt-0', 'tilt-1', 'taper') is drawn and what of the gizmo it keeps clear of;
// `update({ fieldAt: id })` hides the taper grip's own angle label while the field shows that value.
// Picking: the pointer takes the nearest usable handle within a tolerance, highlighted (`data-hover`) before the press; the arrow
// seen end-on and an arc seen edge-on are faded (`data-faded`) and never taken. While a handle is dragged the others are hidden
// and a guide line (the arrow) or the swept wedge (an arc) shows the drag.
// The push snaps to a step chosen at the press from how far a pixel is at the face (drag-snap.js; the host's `data-snap-step`):
// `distance` is the press-relative push on a multiple of it, and the push also carries `raw` (unsnapped), `step` and `free`
// (Alt) so a caller that adds the push to a value of its own (Extrude's distance, a plane's offset) can put that sum on the step
// instead, and a typed 12.3 dragged lands on 15, not 17.3. Tilts snap to 5°; Alt snaps neither.
export function createFaceGizmo(host, viewport, { onStart = () => true, onChange = () => {}, onEnd = () => {} } = {}) {
  const make = (name, attributes = {}, parent = host) => {
    const element = document.createElementNS(SVG, name);
    for (const [key, value] of Object.entries(attributes)) element.setAttribute(key, value);
    parent.append(element);
    return element;
  };
  const handles = {};
  const handle = (id, label, role = 'button', extra = '') => {
    const element = make('g', { class: `gz-handle${extra}`, 'data-handle': id, role, 'aria-label': label });
    handles[id] = element;
    return element;
  };
  // The hit areas are as wide as the Move gizmo's picking tolerance each side, so the area that receives the pointer is the area
  // within which pickFaceHandle takes the handle. Drawn under the handles: the guide line along the dragged arrow and an arc's swept wedge.
  const dragLayer = make('g', { class: 'gz-drag-layer' });
  const guide = make('line', { class: 'gz-guide', hidden: '' }, dragLayer);
  const wedge = make('path', { class: 'gz-wedge', hidden: '' }, dragLayer);
  const centre = make('circle', { class: 'gz-centre', r: 5 });
  const tilts = [['tilt-0', 'Tilt about the face\'s horizontal axis'], ['tilt-1', 'Tilt about the face\'s vertical axis']].map(([id, label]) => {
    const g = handle(id, label);
    return { g, hit: make('path', { class: 'gz-hit', 'stroke-width': GIZMO.tolerance.rotate * 2 }, g), faint: make('path', { class: 'gz-arc-faint' }, g),
      halo: make('path', { class: 'gz-halo' }, g), arc: make('path', { class: 'gz-arc' }, g), dot: make('path', { class: 'gz-shape gz-fill' }, g), core: make('path', { class: 'gz-core' }, g) };
  });
  const pushGroup = handle('push', 'Push or pull the face');
  const push = { hit: make('line', { class: 'gz-hit', 'stroke-width': GIZMO.tolerance.axis * 2 }, pushGroup), halo: make('line', { class: 'gz-halo' }, pushGroup),
    shaft: make('line', { class: 'gz-line' }, pushGroup), head: make('polygon', { class: 'gz-shape' }, pushGroup) };
  // Extrude's taper grip (push-only mode with a `taper`): beside the arrow tip; dragging it sideways reports how far it moved
  // away from the shaft, in model millimetres: { type: 'taper', sideways, fine }.
  const taperGroup = handle('taper', 'Drag extrusion taper angle', 'slider', ' gz-taper');
  const taper = { line: make('line', { class: 'gz-taper-line' }, taperGroup), hit: make('circle', { class: 'gz-hit-dot', r: FACE_GIZMO.taper.hit }, taperGroup),
    dot: make('polygon', { class: 'gz-taper-dot' }, taperGroup), text: make('text', { class: 'gz-taper-text' }, taperGroup) };

  let state = { center: null, frame: null, disabled: false, pushOnly: false, only: null, tiltStart: null, taper: undefined, fieldAt: null };
  let taperSide = { x: -1, y: 0 };
  let drag = null;
  // The step of the last push, kept for the next one while it still suits the zoom (drag-snap.js).
  let lastStep = 0;
  // Where each shown handle is drawn ({ x, y, away }: its outer end and the screen direction off it) and boxes around everything
  // that can be grabbed, in host pixels; what the pointer can take, and the centre on screen. Rebuilt by every update.
  let spots = {};
  let boxes = [];
  let pickable = [];
  let origin = null;
  let hover = null;
  let pointer = null;
  const px = (point) => viewport.project(point);
  const points = (list) => list.map((point) => `${round(point.x, 2)},${round(point.y, 2)}`).join(' ');
  const pathOf = (list, close = false) => `M${points(list).replaceAll(' ', 'L')}${close ? 'Z' : ''}`;
  const setLine = (line, a, b) => { line.setAttribute('x1', round(a.x, 2)); line.setAttribute('y1', round(a.y, 2)); line.setAttribute('x2', round(b.x, 2)); line.setAttribute('y2', round(b.y, 2)); };
  const setAxis = (element, axis) => { if (axis === null || axis === undefined) delete element.dataset.axis; else element.dataset.axis = String(axis); };
  const pickAt = (point) => (point && origin && !state.disabled && state.center && state.frame ? pickFaceHandle(point, origin, pickable) : null);
  function setHover(id) {
    if (hover === id) return;
    if (hover) delete handles[hover].dataset.hover;
    hover = id;
    if (id) handles[id].dataset.hover = 'true';
  }
  const idOf = (type, index) => (type === 'tilt' ? `tilt-${index}` : type);

  function update(next = {}) {
    state = { ...state, ...next };
    const { center, frame, disabled, pushOnly, only, tiltStart } = state;
    host.toggleAttribute('hidden', !center || !frame);
    // Extrude only pushes and pulls: the tilt arcs go away and cannot be pressed. `only` narrows the gizmo further: 'push' keeps
    // the arrow, 'tilt' keeps the first arc (a plane at an angle).
    const keep = pushOnly ? 'push' : only;
    const pushShown = keep !== 'tilt';
    pushGroup.toggleAttribute('hidden', !pushShown);
    tilts.forEach(({ g }, index) => g.toggleAttribute('hidden', keep === 'push' || (keep === 'tilt' && index > 0)));
    host.toggleAttribute('data-disabled', disabled);
    spots = {};
    boxes = [];
    pickable = [];
    origin = null;
    const tapered = Boolean(center && frame) && pushOnly && state.taper !== undefined;
    taperGroup.toggleAttribute('hidden', !tapered);
    if (!tapered) delete host.dataset.taper;
    if (!center || !frame) { setHover(null); guide.toggleAttribute('hidden', true); wedge.toggleAttribute('hidden', true); return; }
    const scale = viewport.unitsPerPixel(center);
    // A point `pixels` along each vector from the centre, at the centre's screen scale.
    const at = (...terms) => terms.reduce((point, [vector, pixels]) => add(point, vector, pixels * scale), center);
    origin = px(center);
    centre.setAttribute('cx', round(origin.x, 2));
    centre.setAttribute('cy', round(origin.y, 2));
    // The camera's line of sight through the centre (eye to centre; an orthographic camera's forward direction).
    const area = host.getBoundingClientRect();
    const view = unitOf(viewport.ray(area.left + origin.x, area.top + origin.y).direction);
    const axes = handleAxes(frame);
    const reach = (list, pad = 8) => { for (const p of list) boxes.push({ left: p.x - pad, top: p.y - pad, width: pad * 2, height: pad * 2 }); };
    const awayFrom = (p) => { const length = Math.hypot(p.x - origin.x, p.y - origin.y); return length > 1e-6 ? { x: (p.x - origin.x) / length, y: (p.y - origin.y) / length } : { x: 1, y: 0 }; };
    reach([origin], 9);
    const dragged = drag ? idOf(drag.type, drag.index) : null;
    // Usable from this view (the handle being dragged always is: the camera does not move during a drag).
    const mark = (g, id, ok) => { g.toggleAttribute('data-faded', !ok && dragged !== id); return ok || dragged === id; };

    // The push arrow, the Move arrow's size.
    const tip = px(at([frame.normal, FACE_GIZMO.arrow]));
    const arrow = arrowParts(origin, tip);
    setAxis(pushGroup, axes.push);
    if (pushShown) {
      const ok = mark(pushGroup, 'push', pushUsable(origin, tip));
      setLine(push.halo, arrow.start, arrow.base);
      setLine(push.shaft, arrow.start, arrow.base);
      setLine(push.hit, ...arrow.grip);
      push.head.setAttribute('points', points(arrow.head));
      spots.push = { x: tip.x, y: tip.y, away: awayFrom(tip) };
      if (ok) {
        pickable.push({ id: 'push', kind: 'push', grip: arrow.grip });
        reach([0.25, 0.5, 0.75, 1].map((f) => ({ x: origin.x + (tip.x - origin.x) * f, y: origin.y + (tip.y - origin.y) * f })), 9);
      }
    }
    if (tapered) {
      const grip = taperGrip(tip, arrow.dir);
      taperSide = grip.side;
      setLine(taper.line, tip, grip.at);
      taper.hit.setAttribute('cx', round(grip.at.x, 2)); taper.hit.setAttribute('cy', round(grip.at.y, 2));
      taper.dot.setAttribute('points', points(grip.diamond));
      taper.text.setAttribute('x', round(grip.at.x, 2)); taper.text.setAttribute('y', round(grip.at.y - 10, 2));
      taper.text.textContent = `${state.taper === '' ? '?' : state.taper}°`;
      // The typed field at the grip shows the angle instead of the label.
      const labelled = state.fieldAt !== 'taper';
      taper.text.toggleAttribute('hidden', !labelled);
      host.dataset.taper = String(state.taper);
      host.dataset.taperSide = JSON.stringify(taperSide);
      host.dataset.taperScale = String(scale);
      spots.taper = { x: grip.at.x, y: grip.at.y, away: grip.side };
      pickable.push({ id: 'taper', kind: 'taper', polygon: grip.diamond });
      reach([grip.at], 13);
      if (labelled) boxes.push({ left: grip.at.x - 14, top: grip.at.y - 22, width: 28, height: 13 });
    }
    tiltBasis(frame).forEach(({ axis, u, v }, index) => {
      const id = `tilt-${index}`;
      const { g, hit, faint, halo, arc, dot: grip, core } = tilts[index];
      setAxis(g, axes.tilt[index]);
      if (g.hasAttribute('hidden')) return;
      // Each arc turns in the plane perpendicular to its axis, through the face centre.
      const onCircle = (degrees, radius = FACE_GIZMO.tilt) => at([u, Math.cos(degrees * Math.PI / 180) * radius], [v, Math.sin(degrees * Math.PI / 180) * radius]);
      const { angles, grip: gripAngle } = tiltAngles(index, index === 0 ? tiltStart : null);
      const sample = angles.map((degrees) => px(onCircle(degrees)));
      const ok = mark(g, id, tiltUsable(axis, view));
      // A faded arc, its plane edge-on, would lie along the arrow: only the part beyond the arrow's reach is drawn, without its
      // grip, the hint of it outside (as a faded Move ring keeps only its outer ends).
      const d = ok ? pathOf(sample) : splitRuns(sample, origin, GIZMO.inner).outer.map((run) => pathOf(run)).join('');
      arc.setAttribute('d', d);
      halo.setAttribute('d', d);
      hit.setAttribute('d', ok ? d : '');
      // The whole circle, faintly, while it is dragged: the pointer may sweep round beyond the arc.
      faint.setAttribute('d', dragged === id ? pathOf(sweepAngles(0, 360, 6).map((degrees) => px(onCircle(degrees)))) : '');
      const where = onCircle(gripAngle);
      const ring = (radius) => Array.from({ length: 16 }, (_, step) => {
        const theta = step / 16 * 2 * Math.PI;
        return px(add(add(where, u, Math.cos(theta) * radius * scale), v, Math.sin(theta) * radius * scale));
      });
      grip.setAttribute('d', ok ? pathOf(ring(FACE_GIZMO.dot), true) : '');
      core.setAttribute('d', ok ? pathOf(ring(FACE_GIZMO.core), true) : '');
      const middle = px(where);
      const away = awayFrom(middle);
      spots[id] = { x: middle.x + away.x * 12, y: middle.y + away.y * 12, away };
      if (!ok) return;
      pickable.push({ id, kind: 'tilt', runs: [sample] });
      reach(sample.filter((_, step) => step % 3 === 0 || step === sample.length - 1), 8);
      reach([middle], 11);
    });

    // While dragging: a guide line through the centre along the arrow, or the wedge an arc has swept from where it was pressed.
    const pushing = drag?.type === 'push';
    guide.toggleAttribute('hidden', !pushing);
    if (pushing) { setLine(guide, ...guideLine(origin, arrow.dir)); setAxis(guide, axes.push); }
    const sweeping = drag?.type === 'tilt' && Number.isFinite(drag.origin);
    wedge.toggleAttribute('hidden', !sweeping);
    if (sweeping) {
      const { u, v } = drag.basis;
      const swept = Math.max(-360, Math.min(360, drag.degrees ?? 0));
      const rim = sweepAngles(drag.origin, drag.origin + swept, 3).map((degrees) => px(at([u, Math.cos(degrees * Math.PI / 180) * FACE_GIZMO.tilt], [v, Math.sin(degrees * Math.PI / 180) * FACE_GIZMO.tilt])));
      wedge.setAttribute('d', pathOf([origin, ...rim], true));
      setAxis(wedge, axes.tilt[drag.index]);
      wedge.dataset.degrees = String(swept);
    }
    // The handle under a resting pointer can change as the gizmo moves (after a drag, or a typed value).
    setHover(drag ? null : pickAt(pointer));
  }

  const snap = (value, step, free) => free ? round(value, 3) : round(Math.round(value / step) * step, 6);
  const local = (event) => { const area = host.getBoundingClientRect(); return { x: event.clientX - area.left, y: event.clientY - area.top }; };
  function press(event) {
    const { center, frame, disabled } = state;
    if (event.button !== 0 || drag || disabled || !center || !frame) return;
    // The nearest usable handle to the press, which is the one highlighted under the pointer, not whichever is drawn on top.
    pointer = local(event);
    const id = pickAt(pointer);
    if (!id) return;
    const element = handles[id];
    const type = id === 'push' ? 'push' : id === 'taper' ? 'taper' : 'tilt';
    const index = type === 'tilt' ? Number(id.split('-')[1]) : 0;
    const ray = viewport.ray(event.clientX, event.clientY);
    const info = { element, type, index, center: [...center], frame, pointerId: event.pointerId };
    if (type === 'push') {
      info.origin = closestOnAxis(ray, info.center, frame.normal);
      info.step = handleSnapStep(viewport, info.center, frame.normal, lastStep);
    } else if (type === 'taper') {
      Object.assign(info, { origin: 0, x: event.clientX, y: event.clientY, side: { ...taperSide }, mmPerPixel: viewport.unitsPerPixel(center) });
    } else {
      const { axis, u, v } = tiltBasis(frame)[index];
      const hit = intersectPlane(ray, info.center, axis);
      info.basis = { axis, u, v };
      info.origin = hit && angleOf(info.center, hit, u, v);
      info.last = info.origin;
      info.total = 0;
      info.degrees = 0;
    }
    if (info.origin === null || !onStart({ type, index })) return;
    event.preventDefault();
    event.stopPropagation();
    drag = info;
    setHover(null);
    element.setPointerCapture(event.pointerId);
    element.dataset.dragging = 'true';
    host.dataset.dragging = 'true';
    if (info.step) { lastStep = info.step; host.dataset.snapStep = String(info.step); }
    if (state.center && state.frame) update();
  }
  function move(event) {
    if (!drag || drag.pointerId !== event.pointerId) return;
    const { type, index, center, frame, origin: start } = drag;
    const free = event.altKey;
    const ray = viewport.ray(event.clientX, event.clientY);
    if (type === 'taper') {
      onChange({ type, sideways: ((event.clientX - drag.x) * drag.side.x + (event.clientY - drag.y) * drag.side.y) * drag.mmPerPixel, fine: free });
    } else if (type === 'push') {
      const here = closestOnAxis(ray, center, frame.normal);
      const { step } = drag;
      if (here !== null) onChange({ type, distance: snap(here - start, step, free), raw: here - start, step, free });
    } else {
      const { axis, u, v } = drag.basis;
      const hit = intersectPlane(ray, center, axis);
      if (!hit) return;
      const angle = angleOf(center, hit, u, v);
      drag.total += angleDelta(drag.last, angle);
      drag.last = angle;
      drag.degrees = snap(drag.total, ROTATION_SNAP, free);
      onChange({ type, index, degrees: drag.degrees });
      // The wedge follows at once, whether or not the caller redraws.
      if (drag && state.center && state.frame) update();
    }
  }
  function release(event) {
    if (!drag || (event && drag.pointerId !== event.pointerId)) return;
    const { element, pointerId, type, index } = drag;
    drag = null;
    if (element.hasPointerCapture(pointerId)) element.releasePointerCapture(pointerId);
    delete element.dataset.dragging;
    delete host.dataset.dragging;
    update();
    onEnd({ type, index }, { cancelled: event?.type !== 'pointerup' });
  }
  // The handles' events reach the host: a press anywhere on a handle's hit area is decided by pickFaceHandle, as is the highlight.
  host.addEventListener('pointerdown', press);
  host.addEventListener('pointermove', (event) => {
    if (drag) { move(event); return; }
    pointer = local(event);
    setHover(pickAt(pointer));
  });
  host.addEventListener('pointerout', (event) => {
    if (drag || (event.relatedTarget && host.contains(event.relatedTarget))) return;
    pointer = null;
    setHover(null);
  });
  for (const name of ['pointerup', 'pointercancel', 'lostpointercapture']) host.addEventListener(name, release);
  return {
    update,
    get dragging() { return Boolean(drag); },
    // The handle being dragged ({ type, index }), or null.
    get dragged() { return drag ? { type: drag.type, index: drag.index } : null; },
    // The handle the pointer would take now (highlighted), or null.
    get hovered() { return hover; },
    // The handle whose own label the typed field stands in for (`update({ fieldAt })`).
    get fieldAt() { return state.fieldAt ?? null; },
    spot: (id) => spots[id] ?? null,
    obstacles: () => boxes,
    cancelDrag() { release(); },
    dispose() { host.replaceChildren(); },
  };
}
